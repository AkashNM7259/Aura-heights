import concurrent.futures
import datetime
import http.server
import json
import mimetypes
import os
import posixpath
import re
import urllib.error
import urllib.parse
import urllib.request

PORT = int(os.environ.get("PORT", "3000"))
BIND_HOST = os.environ.get("BIND_HOST", "127.0.0.1")
DIRECTORY = os.path.realpath(os.path.dirname(os.path.abspath(__file__)))
MAX_BODY_BYTES = 65536


def _load_env_file(filename):
    path = os.path.join(DIRECTORY, filename)
    if not os.path.exists(path):
        return
    with open(path, "r", encoding="utf-8") as f:
        for line in f:
            s = line.strip()
            if s and not s.startswith("#") and "=" in s:
                k, v = s.split("=", 1)
                k = k.strip()
                if k:
                    os.environ.setdefault(k, v.strip().strip("'\""))


_load_env_file(".env.local")
_load_env_file(".env")

SUPABASE_URL = (
    os.environ.get("NEXT_PUBLIC_SUPABASE_URL")
    or os.environ.get("VITE_SUPABASE_URL")
    or ""
).rstrip("/")
SUPABASE_DB_KEY = (
    os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
    or os.environ.get("SUPABASE_SECRET_KEY")
    or ""
).strip()

# Local-only DBMS bridge: disabled automatically on public cloud hosts (e.g. Render)
# unless explicitly opted in. Never exposes credentials to the browser.
IS_PUBLIC_HOST = bool(os.environ.get("RENDER")) and os.environ.get("ALLOW_BACKEND_DB_ON_HOST") != "1"
DB_ENABLED = bool(SUPABASE_URL and SUPABASE_DB_KEY and not IS_PUBLIC_HOST)

# Strict allowlist of publicly servable frontend files and directories
ALLOWED_EXACT_PATHS = {"/index.html", "/favicon.ico"}
ALLOWED_DIR_PREFIXES = ("/css/", "/js/", "/images/", "/public/assets/")
ALLOWED_EXTENSIONS = {
    ".html", ".css", ".js", ".png", ".jpg", ".jpeg", ".webp",
    ".svg", ".ico", ".woff", ".woff2", ".ttf"
}

# Explicit allowlist of database tables synced for this DBMS mini project
SYNC_TABLES = (
    "blocks",
    "flats",
    "residents",
    "vehicles",
    "maintenance_bills",
    "payments",
    "audit_transactions",
    "maintenance_staff",
    "staff_shifts",
    "complaints",
    "visitor_logs",
    "amenity_bookings",
)

# Canonical PostgreSQL ENUM values matching supabase/schema.sql
PAYMENT_METHODS = {"UPI", "NET_BANKING", "CARD", "CHEQUE", "NEFT", "CASH"}
COMPLAINT_PRIORITIES = {"LOW", "MEDIUM", "HIGH", "EMERGENCY"}
COMPLAINT_STATUSES = {"OPEN", "IN_PROGRESS", "RESOLVED", "CLOSED"}
VISITOR_CREATE_STATUSES = {"PENDING", "APPROVED", "DENIED"}
RESIDENT_TYPES = {"OWNER", "TENANT"}
SHIFT_TYPES = {"MORNING", "EVENING", "NIGHT", "GENERAL"}

UUID_RE = re.compile(
    r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
)
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
TIME_RE = re.compile(r"^\d{2}:\d{2}(:\d{2})?$")
LOCAL_ORIGIN_RE = re.compile(r"^https?://(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$", re.IGNORECASE)


def _supabase_headers(prefer="return=representation"):
    return {
        "apikey": SUPABASE_DB_KEY,
        "Authorization": f"Bearer {SUPABASE_DB_KEY}",
        "Content-Type": "application/json",
        "Accept": "application/json",
        "Prefer": prefer,
    }


def _supabase_request(method, endpoint, body=None, timeout=15):
    """Performs a server-side request to Supabase PostgREST using env credentials."""
    url = f"{SUPABASE_URL}/rest/v1/{endpoint}"
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(
        url,
        data=data,
        method=method,
        headers=_supabase_headers(),
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8")
            parsed = json.loads(raw) if raw else None
            return resp.status, parsed
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", errors="replace")
        try:
            err_json = json.loads(raw)
            msg = err_json.get("message") or err_json.get("error") or err_json.get("hint") or f"HTTP {e.code}"
        except Exception:
            msg = f"Supabase returned HTTP {e.code}"
        return e.code, {"error": msg}
    except urllib.error.URLError:
        return 502, {"error": "Unable to reach Supabase database host."}
    except Exception:
        return 500, {"error": "Internal database bridge error."}


def _is_uuid(val):
    return isinstance(val, str) and bool(UUID_RE.match(val.strip()))


def _clean_str(val, field, max_len=200, required=True):
    if val is None:
        if required:
            raise ValueError(f"Missing required field: {field}")
        return None
    s = str(val).strip()
    if required and not s:
        raise ValueError(f"Field '{field}' cannot be empty.")
    if len(s) > max_len:
        raise ValueError(f"Field '{field}' exceeds max length ({max_len}).")
    return s if s else None


def _clean_float(val, field, min_val=0.0, max_val=None, strict_min=False):
    try:
        num = float(val)
    except (TypeError, ValueError):
        raise ValueError(f"Field '{field}' must be a valid number.")
    if num != num or num in (float("inf"), float("-inf")):
        raise ValueError(f"Field '{field}' must be a finite number.")
    if strict_min and num <= min_val:
        raise ValueError(f"Field '{field}' must be greater than {min_val}.")
    if not strict_min and num < min_val:
        raise ValueError(f"Field '{field}' must be at least {min_val}.")
    if max_val is not None and num > max_val:
        raise ValueError(f"Field '{field}' exceeds allowed maximum ({max_val}).")
    return round(num, 2)


def _clean_int(val, field, min_val=0, max_val=10000):
    try:
        num = int(val)
    except (TypeError, ValueError):
        raise ValueError(f"Field '{field}' must be a valid integer.")
    if num < min_val or num > max_val:
        raise ValueError(f"Field '{field}' must be between {min_val} and {max_val}.")
    return num


def _clean_enum(val, field, allowed):
    s = _clean_str(val, field, max_len=40, required=True).upper()
    if s not in allowed:
        raise ValueError(f"Invalid value for '{field}'. Allowed: {', '.join(sorted(allowed))}.")
    return s


def _clean_uuid(val, field, required=True):
    if val is None or str(val).strip() == "":
        if required:
            raise ValueError(f"Field '{field}' must be a valid UUID.")
        return None
    s = str(val).strip()
    if not _is_uuid(s):
        raise ValueError(f"Field '{field}' must be a valid UUID.")
    return s


def _clean_date(val, field, required=True):
    s = _clean_str(val, field, max_len=10, required=required)
    if s is None:
        return None
    if not DATE_RE.match(s):
        raise ValueError(f"Field '{field}' must use YYYY-MM-DD format.")
    try:
        datetime.date.fromisoformat(s)
    except ValueError:
        raise ValueError(f"Field '{field}' is not a valid calendar date.")
    return s


def _clean_time(val, field):
    s = _clean_str(val, field, max_len=8, required=True)
    if not TIME_RE.match(s):
        raise ValueError(f"Field '{field}' must use HH:MM or HH:MM:SS format.")
    return s if len(s) == 8 else f"{s}:00"


def resolve_public_file(raw_path):
    """
    Validates the requested URL path against the strict public asset allowlist.
    Returns (absolute_file_path, error_status) — error_status is None when allowed.
    """
    parsed = urllib.parse.urlsplit(raw_path)
    decoded = parsed.path
    for _ in range(3):
        next_decoded = urllib.parse.unquote(decoded)
        if next_decoded == decoded:
            break
        decoded = next_decoded

    if "\\" in decoded or "\x00" in decoded or ".." in decoded.split("/"):
        return None, 403

    normalized = posixpath.normpath(decoded)
    if not normalized.startswith("/"):
        normalized = "/" + normalized

    if normalized == "/":
        normalized = "/index.html"

    segments = [seg for seg in normalized.split("/") if seg]
    if any(seg.startswith(".") for seg in segments):
        return None, 403

    is_exact = normalized in ALLOWED_EXACT_PATHS
    is_under_allowed_dir = any(normalized.startswith(prefix) for prefix in ALLOWED_DIR_PREFIXES)
    ext = os.path.splitext(normalized)[1].lower()

    if not (is_exact or (is_under_allowed_dir and ext in ALLOWED_EXTENSIONS)):
        return None, 403

    rel_path = normalized.lstrip("/").replace("/", os.sep)
    candidate = os.path.realpath(os.path.join(DIRECTORY, rel_path))
    if os.path.commonpath([DIRECTORY, candidate]) != DIRECTORY:
        return None, 403

    if os.path.isdir(candidate):
        return None, 403

    if not os.path.isfile(candidate):
        return None, 404

    return candidate, None


class AuraHeightsHandler(http.server.BaseHTTPRequestHandler):
    server_version = "AuraHeightsDBMS/1.1"

    def _add_security_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        self.send_header("Cache-Control", "no-cache, no-store, must-revalidate")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")

    def _send_json(self, status, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self._add_security_headers()
        self.end_headers()
        self.wfile.write(body)

    def _send_error_json(self, status, message):
        self._send_json(status, {"error": message})

    def _is_blocked_proxy_path(self, path):
        clean = urllib.parse.urlsplit(path).path
        return clean == "/api/supabase" or clean.startswith("/api/supabase/")

    def _check_local_origin(self):
        origin = self.headers.get("Origin")
        if origin and not LOCAL_ORIGIN_RE.match(origin.strip()):
            self._send_error_json(403, "Cross-origin database requests are blocked.")
            return False
        return True

    def _require_db_enabled(self):
        if not DB_ENABLED:
            self._send_error_json(
                503,
                "Backend Supabase DB connection is not configured or disabled on this host."
            )
            return False
        return True

    def _read_json_body(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            raise ValueError("Invalid Content-Length header.")
        if length < 0 or length > MAX_BODY_BYTES:
            raise OverflowError("Request payload too large.")
        if length == 0:
            return {}
        raw = self.rfile.read(length)
        try:
            data = json.loads(raw.decode("utf-8"))
        except Exception:
            raise ValueError("Invalid JSON request body.")
        if not isinstance(data, dict):
            raise ValueError("JSON request body must be an object.")
        return data

    def _handle_db_sync(self):
        if not self._require_db_enabled():
            return
        results = {}
        errors = {}

        def fetch_table(table):
            status, data = _supabase_request("GET", f"{table}?select=*&order=created_at.desc")
            return table, status, data

        with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
            for table, status, data in pool.map(fetch_table, SYNC_TABLES):
                if 200 <= status < 300 and isinstance(data, list):
                    results[table] = data
                else:
                    errors[table] = data.get("error") if isinstance(data, dict) else f"HTTP {status}"

        if len(errors) == len(SYNC_TABLES):
            self._send_json(502, {"connected": False, "error": "Failed to fetch tables from Supabase.", "details": errors})
            return

        self._send_json(200, {
            "connected": True,
            "synced_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
            "data": results,
            "partial_errors": errors or None,
        })

    def _handle_db_defaulters(self, query_str):
        if not self._require_db_enabled():
            return
        params = urllib.parse.parse_qs(query_str)
        endpoint = "defaulters_dashboard_view?select=*"
        if "threshold" in params and params["threshold"]:
            try:
                threshold = _clean_float(params["threshold"][0], "threshold", min_val=0.0)
            except ValueError as err:
                self._send_error_json(400, str(err))
                return
            endpoint += f"&total_overdue_balance=gte.{threshold}"
        status, data = _supabase_request("GET", endpoint)
        if 200 <= status < 300:
            self._send_json(200, data)
        else:
            self._send_error_json(status, data.get("error", "Failed to load defaulters view."))

    def _handle_create_payment(self, body):
        bill_id = _clean_uuid(body.get("bill_id"), "bill_id")
        flat_id = _clean_uuid(body.get("flat_id"), "flat_id")
        resident_id = _clean_uuid(body.get("resident_id"), "resident_id", required=False)
        amount_paid = _clean_float(body.get("amount_paid"), "amount_paid", min_val=0.0, max_val=10_000_000.0, strict_min=True)
        payment_method = _clean_enum(body.get("payment_method"), "payment_method", PAYMENT_METHODS)
        receipt_number = _clean_str(body.get("receipt_number"), "receipt_number", max_len=50)
        tx_ref = _clean_str(body.get("transaction_reference"), "transaction_reference", max_len=100, required=False)
        notes = _clean_str(body.get("notes"), "notes", max_len=500, required=False) or "Maintenance payment"

        # Server-side integrity check: prevent overpayment and mismatched flat/bill pairs
        b_status, b_data = _supabase_request(
            "GET",
            f"maintenance_bills?id=eq.{bill_id}&select=id,flat_id,resident_id,total_amount,paid_amount,status,bill_number"
        )
        if not (200 <= b_status < 300) or not isinstance(b_data, list) or not b_data:
            self._send_error_json(404, "Target maintenance bill not found in Supabase.")
            return
        bill = b_data[0]
        if str(bill.get("flat_id")) != flat_id:
            self._send_error_json(400, "Bill does not belong to the specified flat.")
            return
        total_amt = float(bill.get("total_amount") or 0)
        paid_amt = float(bill.get("paid_amount") or 0)
        remaining = round(max(0.0, total_amt - paid_amt), 2)
        if bill.get("status") == "PAID" or remaining <= 0:
            self._send_error_json(409, f"Bill {bill.get('bill_number')} is already fully paid.")
            return
        if amount_paid > remaining + 0.01:
            self._send_error_json(400, f"Payment amount exceeds remaining balance ({remaining:.2f}).")
            return

        payload = {
            "receipt_number": receipt_number,
            "bill_id": bill_id,
            "flat_id": flat_id,
            "resident_id": resident_id or bill.get("resident_id"),
            "amount_paid": amount_paid,
            "payment_method": payment_method,
            "transaction_reference": tx_ref,
            "notes": notes,
        }
        status, data = _supabase_request("POST", "payments", payload)
        self._send_json(status, data)

    def _handle_generate_bills(self, body):
        billing_month = _clean_date(body.get("p_billing_month"), "p_billing_month")
        if not billing_month.endswith("-01"):
            raise ValueError("Field 'p_billing_month' must be the first day of the month (YYYY-MM-01).")
        rate = _clean_float(body.get("p_rate_per_sqft", 3.5), "p_rate_per_sqft", min_val=0.0, max_val=1000.0, strict_min=True)
        utility = _clean_float(body.get("p_utility_charge", 1200.0), "p_utility_charge", min_val=0.0, max_val=100000.0)
        status, data = _supabase_request(
            "POST",
            "rpc/generate_monthly_maintenance_bills",
            {
                "p_billing_month": billing_month,
                "p_rate_per_sqft": rate,
                "p_utility_charge": utility,
            },
        )
        self._send_json(status, data)

    def _handle_create_complaint(self, body):
        payload = {
            "ticket_number": _clean_str(body.get("ticket_number"), "ticket_number", max_len=50),
            "flat_id": _clean_uuid(body.get("flat_id"), "flat_id"),
            "resident_id": _clean_uuid(body.get("resident_id"), "resident_id", required=False),
            "assigned_staff_id": None,
            "category": _clean_str(body.get("category"), "category", max_len=50),
            "title": _clean_str(body.get("title"), "title", max_len=200),
            "description": _clean_str(body.get("description"), "description", max_len=2000),
            "priority": _clean_enum(body.get("priority", "MEDIUM"), "priority", COMPLAINT_PRIORITIES),
            "status": "OPEN",
            "resolution_notes": "",
        }
        status, data = _supabase_request("POST", "complaints", payload)
        self._send_json(status, data)

    def _handle_update_complaint(self, complaint_id, body):
        cid = _clean_uuid(complaint_id, "id")
        new_status = _clean_enum(body.get("status"), "status", COMPLAINT_STATUSES)
        payload = {
            "status": new_status,
            "assigned_staff_id": _clean_uuid(body.get("assigned_staff_id"), "assigned_staff_id", required=False),
            "resolution_notes": _clean_str(body.get("resolution_notes"), "resolution_notes", max_len=2000, required=False) or "",
        }
        if new_status in ("RESOLVED", "CLOSED"):
            payload["resolved_at"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
        status, data = _supabase_request("PATCH", f"complaints?id=eq.{cid}", payload)
        self._send_json(status, data)

    def _handle_create_visitor(self, body):
        vis_status = _clean_enum(body.get("status", "APPROVED"), "status", VISITOR_CREATE_STATUSES)
        payload = {
            "pass_number": _clean_str(body.get("pass_number"), "pass_number", max_len=50),
            "flat_id": _clean_uuid(body.get("flat_id"), "flat_id"),
            "resident_id": _clean_uuid(body.get("resident_id"), "resident_id", required=False),
            "visitor_name": _clean_str(body.get("visitor_name"), "visitor_name", max_len=150),
            "phone": _clean_str(body.get("phone"), "phone", max_len=20),
            "purpose": _clean_str(body.get("purpose"), "purpose", max_len=100),
            "vehicle_number": _clean_str(body.get("vehicle_number"), "vehicle_number", max_len=30, required=False),
            "status": vis_status,
        }
        status, data = _supabase_request("POST", "visitor_logs", payload)
        self._send_json(status, data)

    def _handle_checkout_visitor(self, visitor_id):
        vid = _clean_uuid(visitor_id, "id")
        payload = {
            "check_out_time": datetime.datetime.now(datetime.timezone.utc).isoformat(),
            "status": "CHECKED_OUT",
        }
        status, data = _supabase_request("PATCH", f"visitor_logs?id=eq.{vid}", payload)
        self._send_json(status, data)

    def _handle_create_booking(self, body):
        start_time = _clean_time(body.get("start_time"), "start_time")
        end_time = _clean_time(body.get("end_time"), "end_time")
        if end_time <= start_time:
            raise ValueError("End time must be after start time.")
        payload = {
            "booking_code": _clean_str(body.get("booking_code"), "booking_code", max_len=50),
            "amenity_name": _clean_str(body.get("amenity_name"), "amenity_name", max_len=100),
            "flat_id": _clean_uuid(body.get("flat_id"), "flat_id"),
            "resident_id": _clean_uuid(body.get("resident_id"), "resident_id"),
            "booking_date": _clean_date(body.get("booking_date"), "booking_date"),
            "start_time": start_time,
            "end_time": end_time,
            "guest_count": _clean_int(body.get("guest_count", 1), "guest_count", min_val=1, max_val=500),
            "booking_fee": _clean_float(body.get("booking_fee", 0.0), "booking_fee", min_val=0.0, max_val=500000.0),
            "status": "CONFIRMED",
        }
        status, data = _supabase_request("POST", "amenity_bookings", payload)
        self._send_json(status, data)

    def _handle_create_resident(self, body):
        flat_id = _clean_uuid(body.get("flat_id"), "flat_id")
        res_type = _clean_enum(body.get("resident_type", "OWNER"), "resident_type", RESIDENT_TYPES)
        move_in = _clean_date(body.get("move_in_date"), "move_in_date", required=False) or datetime.date.today().isoformat()
        payload = {
            "flat_id": flat_id,
            "full_name": _clean_str(body.get("full_name"), "full_name", max_len=150),
            "email": _clean_str(body.get("email"), "email", max_len=150),
            "phone": _clean_str(body.get("phone"), "phone", max_len=20),
            "emergency_contact": _clean_str(body.get("emergency_contact"), "emergency_contact", max_len=20, required=False),
            "resident_type": res_type,
            "move_in_date": move_in,
            "kyc_verified": bool(body.get("kyc_verified", True)),
        }
        status, data = _supabase_request("POST", "residents", payload)
        if 200 <= status < 300:
            next_occ = "OWNER_OCCUPIED" if res_type == "OWNER" else "TENANT_OCCUPIED"
            f_status, _ = _supabase_request("PATCH", f"flats?id=eq.{flat_id}", {"occupancy_status": next_occ})
            if not (200 <= f_status < 300):
                self._send_json(status, {
                    "warning": "Resident created, but flat occupancy status could not be updated.",
                    "records": data,
                })
                return
        self._send_json(status, data)

    def _handle_create_vehicle(self, body):
        payload = {
            "resident_id": _clean_uuid(body.get("resident_id"), "resident_id"),
            "flat_id": _clean_uuid(body.get("flat_id"), "flat_id"),
            "registration_number": _clean_str(body.get("registration_number"), "registration_number", max_len=30).upper(),
            "vehicle_type": _clean_str(body.get("vehicle_type"), "vehicle_type", max_len=30),
            "make_model": _clean_str(body.get("make_model"), "make_model", max_len=100, required=False),
            "parking_slot": _clean_str(body.get("parking_slot"), "parking_slot", max_len=30),
            "rfid_tag": _clean_str(body.get("rfid_tag"), "rfid_tag", max_len=50, required=False),
        }
        status, data = _supabase_request("POST", "vehicles", payload)
        self._send_json(status, data)

    def _handle_create_shift(self, body):
        payload = {
            "staff_id": _clean_uuid(body.get("staff_id"), "staff_id"),
            "shift_name": _clean_enum(body.get("shift_name"), "shift_name", SHIFT_TYPES),
            "start_time": _clean_time(body.get("start_time"), "start_time"),
            "end_time": _clean_time(body.get("end_time"), "end_time"),
        }
        status, data = _supabase_request("POST", "staff_shifts", payload)
        self._send_json(status, data)

    def _handle_update_shift(self, shift_id, body):
        sid = _clean_uuid(shift_id, "id")
        payload = {
            "shift_name": _clean_enum(body.get("shift_name"), "shift_name", SHIFT_TYPES),
            "start_time": _clean_time(body.get("start_time"), "start_time"),
            "end_time": _clean_time(body.get("end_time"), "end_time"),
        }
        status, data = _supabase_request("PATCH", f"staff_shifts?id=eq.{sid}", payload)
        self._send_json(status, data)

    def do_OPTIONS(self):
        if self._is_blocked_proxy_path(self.path):
            self._send_error_json(403, "Direct server-side Supabase proxy endpoints are disabled.")
            return
        self.send_response(204)
        self._add_security_headers()
        self.end_headers()

    def do_GET(self, head_only=False):
        parsed = urllib.parse.urlsplit(self.path)
        clean_path = parsed.path

        if clean_path == "/api/status":
            self._send_json(200, {
                "status": "online",
                "auth_mode": "backend_db_bridge" if DB_ENABLED else "local_only",
                "supabase_configured": bool(SUPABASE_URL),
                "db_connected": DB_ENABLED,
                "proxy_enabled": False,
            })
            return

        if self._is_blocked_proxy_path(clean_path):
            self._send_error_json(
                403,
                "Arbitrary Supabase proxy endpoints are disabled. Use allowlisted /api/db/* endpoints."
            )
            return

        if clean_path == "/api/db/sync" and not head_only:
            self._handle_db_sync()
            return

        if clean_path == "/api/db/defaulters" and not head_only:
            self._handle_db_defaulters(parsed.query)
            return

        if clean_path.startswith("/api/db/"):
            self._send_error_json(404, "Unknown database endpoint.")
            return

        file_path, err_status = resolve_public_file(self.path)
        if err_status is not None:
            msg = "Forbidden" if err_status == 403 else "Not Found"
            self._send_error_json(err_status, msg)
            return

        content_type, _ = mimetypes.guess_type(file_path)
        if not content_type:
            content_type = "application/octet-stream"
        if content_type.startswith("text/") or content_type in ("application/javascript", "application/json"):
            content_type += "; charset=utf-8"

        try:
            file_size = os.path.getsize(file_path)
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(file_size))
            self._add_security_headers()
            self.end_headers()
            if not head_only:
                with open(file_path, "rb") as f:
                    while True:
                        chunk = f.read(65536)
                        if not chunk:
                            break
                        self.wfile.write(chunk)
        except OSError:
            self._send_error_json(500, "Failed to read asset")

    def do_HEAD(self):
        self.do_GET(head_only=True)

    def do_POST(self):
        clean_path = urllib.parse.urlsplit(self.path).path
        if self._is_blocked_proxy_path(clean_path):
            self._send_error_json(
                403,
                "Arbitrary Supabase proxy endpoints are disabled. Use allowlisted /api/db/* endpoints."
            )
            return

        if not clean_path.startswith("/api/db/"):
            self._send_error_json(405, "Method Not Allowed")
            return

        if not self._check_local_origin() or not self._require_db_enabled():
            return

        try:
            body = self._read_json_body()
            if clean_path == "/api/db/payments":
                self._handle_create_payment(body)
            elif clean_path == "/api/db/billing/generate":
                self._handle_generate_bills(body)
            elif clean_path == "/api/db/complaints":
                self._handle_create_complaint(body)
            elif clean_path == "/api/db/visitors":
                self._handle_create_visitor(body)
            elif clean_path == "/api/db/bookings":
                self._handle_create_booking(body)
            elif clean_path == "/api/db/residents":
                self._handle_create_resident(body)
            elif clean_path == "/api/db/vehicles":
                self._handle_create_vehicle(body)
            elif clean_path == "/api/db/shifts":
                self._handle_create_shift(body)
            else:
                self._send_error_json(404, "Unknown database endpoint.")
        except OverflowError as err:
            self._send_error_json(413, str(err))
        except ValueError as err:
            self._send_error_json(400, str(err))

    def do_PATCH(self):
        clean_path = urllib.parse.urlsplit(self.path).path
        if self._is_blocked_proxy_path(clean_path):
            self._send_error_json(403, "Arbitrary Supabase proxy endpoints are disabled.")
            return

        if not clean_path.startswith("/api/db/"):
            self._send_error_json(405, "Method Not Allowed")
            return

        if not self._check_local_origin() or not self._require_db_enabled():
            return

        try:
            body = self._read_json_body()
            m_comp = re.match(r"^/api/db/complaints/([^/]+)$", clean_path)
            m_vis = re.match(r"^/api/db/visitors/([^/]+)/checkout$", clean_path)
            m_shift = re.match(r"^/api/db/shifts/([^/]+)$", clean_path)

            if m_comp:
                self._handle_update_complaint(m_comp.group(1), body)
            elif m_vis:
                self._handle_checkout_visitor(m_vis.group(1))
            elif m_shift:
                self._handle_update_shift(m_shift.group(1), body)
            else:
                self._send_error_json(404, "Unknown database endpoint.")
        except OverflowError as err:
            self._send_error_json(413, str(err))
        except ValueError as err:
            self._send_error_json(400, str(err))

    def do_PUT(self):
        self._send_error_json(403 if self._is_blocked_proxy_path(self.path) else 405, "Method Not Allowed")

    def do_DELETE(self):
        self._send_error_json(403 if self._is_blocked_proxy_path(self.path) else 405, "Method Not Allowed")

    def log_message(self, format_str, *args):
        # Never log query strings or headers that might carry sensitive data
        path = urllib.parse.urlsplit(self.path).path
        print(f"[{self.log_date_time_string()}] {self.command} {path} -> {args[1] if len(args) > 1 else '-'}")


if __name__ == "__main__":
    httpd = http.server.ThreadingHTTPServer((BIND_HOST, PORT), AuraHeightsHandler)
    print(f"Aura Heights server running on http://{BIND_HOST}:{PORT}")
    print(f"Supabase backend DB bridge: {'CONNECTED' if DB_ENABLED else 'DISABLED'} (configured={bool(SUPABASE_URL)}, proxy=disabled)")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()
