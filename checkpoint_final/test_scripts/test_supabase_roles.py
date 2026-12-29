"""
Aura Heights - Real Supabase Role Security & RLS Test Suite
Uses authenticated Supabase users (Resident, Security, Staff, Admin)
Tests database-level Row Level Security policies via PostgREST and Auth APIs.
"""

import requests
import os
import json
import time

def _load_env():
    base = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    for fn in (".env.local", ".env"):
        path = os.path.join(base, fn)
        if os.path.exists(path):
            with open(path, "r", encoding="utf-8") as f:
                for line in f:
                    s = line.strip()
                    if s and not s.startswith("#") and "=" in s:
                        k, v = s.split("=", 1)
                        os.environ.setdefault(k.strip(), v.strip().strip("'\""))

def _require_env(name, fallback_names=()):
    for k in (name, *fallback_names):
        val = os.environ.get(k)
        if val:
            return val
    raise SystemExit(f"Missing required environment variable: {name}")

_load_env()
SUPABASE_URL = _require_env("NEXT_PUBLIC_SUPABASE_URL", ("VITE_SUPABASE_URL", "SUPABASE_URL"))
PUBLISHABLE_KEY = _require_env("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", ("VITE_SUPABASE_ANON_KEY", "SUPABASE_ANON_KEY"))
SECRET_KEY = _require_env("SUPABASE_SERVICE_ROLE_KEY", ("NEXT_PUBLIC_SUPABASE_SECRET_KEY",))

TEST_USERS = {
    "resident": {
        "email": "test_resident@auraheights.com",
        "password": _require_env("TEST_USER_PASSWORD"),
        "role": "resident",
        "flat_id": "f1000000-0000-0000-0000-000000000104", # Flat A-402
        "resident_id": "e1000000-0000-0000-0000-000000000004" # Sunita & Vikram Malhotra
    },
    "security": {
        "email": "test_security@auraheights.com",
        "password": _require_env("TEST_USER_PASSWORD"),
        "role": "security"
    },
    "staff": {
        "email": "test_staff@auraheights.com",
        "password": _require_env("TEST_USER_PASSWORD"),
        "role": "staff"
    },
    "admin": {
        "email": "test_admin@auraheights.com",
        "password": _require_env("TEST_USER_PASSWORD"),
        "role": "admin"
    }
}

session = requests.Session()
session.headers.update({"apikey": PUBLISHABLE_KEY})

results = []

def record(test_num, name, passed, evidence):
    status = "PASS" if passed else "FAIL"
    print(f"[{status}] {name}")
    print(f"       Evidence: {evidence}")
    results.append({
        "test": test_num,
        "name": name,
        "status": status,
        "evidence": evidence
    })

def provision_users():
    """Provisions test users via Supabase Auth Admin API using server secret"""
    print("--- Provisioning Authenticated Test Accounts ---")
    admin_headers = {
        "apikey": SECRET_KEY,
        "Authorization": f"Bearer {SECRET_KEY}",
        "Content-Type": "application/json"
    }
    
    # List existing users
    resp = session.get(f"{SUPABASE_URL}/auth/v1/admin/users", headers=admin_headers)
    existing_users = {u["email"]: u for u in resp.json().get("users", [])} if resp.status_code == 200 else {}
    
    for role_name, config in TEST_USERS.items():
        email = config["email"]
        if email in existing_users:
            user_id = existing_users[email]["id"]
            config["user_id"] = user_id
            # Ensure app_metadata has correct role
            session.put(
                f"{SUPABASE_URL}/auth/v1/admin/users/{user_id}",
                headers=admin_headers,
                json={"app_metadata": {"role": config["role"]}}
            )
            print(f"  Existing user {email} (UID: {user_id}) confirmed with role: {config['role']}")
        else:
            resp = session.post(
                f"{SUPABASE_URL}/auth/v1/admin/users",
                headers=admin_headers,
                json={
                    "email": email,
                    "password": config["password"],
                    "email_confirm": True,
                    "app_metadata": {"role": config["role"]},
                    "user_metadata": {"full_name": f"Test {role_name.capitalize()}"}
                }
            )
            if resp.status_code in [200, 201]:
                user_id = resp.json()["id"]
                config["user_id"] = user_id
                print(f"  Created user {email} (UID: {user_id}) with role: {config['role']}")
            else:
                print(f"  Error creating {email}: {resp.text}")

    # Link resident record to test resident auth_user_id
    res_cfg = TEST_USERS["resident"]
    if "user_id" in res_cfg:
        patch_resp = session.patch(
            f"{SUPABASE_URL}/rest/v1/residents?id=eq.{res_cfg['resident_id']}",
            headers=admin_headers,
            json={"auth_user_id": res_cfg["user_id"]}
        )
        print(f"  Linked Flat A-402 resident to auth_user_id {res_cfg['user_id']}")

def authenticate_users():
    """Authenticates each test user with password grant to get real JWT access tokens"""
    print("\n--- Authenticating Test Accounts via Password Grant ---")
    for role_name, config in TEST_USERS.items():
        resp = session.post(
            f"{SUPABASE_URL}/auth/v1/token?grant_type=password",
            json={"email": config["email"], "password": config["password"]}
        )
        if resp.status_code == 200:
            token_data = resp.json()
            config["token"] = token_data["access_token"]
            config["headers"] = {
                "apikey": PUBLISHABLE_KEY,
                "Authorization": f"Bearer {config['token']}"
            }
            print(f"  Authenticated {role_name} ({config['email']}) -> JWT Token obtained")
        else:
            print(f"  Failed to authenticate {role_name}: {resp.text}")

def test_1_resident():
    print("\n==================================================================")
    print("TEST 1: RESIDENT ROLE DATABASE-LEVEL AUTHORIZATION")
    print("==================================================================")
    headers = TEST_USERS["resident"]["headers"]
    flat_id = TEST_USERS["resident"]["flat_id"]
    res_id = TEST_USERS["resident"]["resident_id"]

    # 1.1 Can read their own resident profile
    r = session.get(f"{SUPABASE_URL}/rest/v1/residents?select=id,full_name,flat_id,email", headers=headers)
    data = r.json()
    record(
        "1.1",
        "Resident can read their own resident profile",
        r.status_code == 200 and len(data) == 1 and data[0]["id"] == res_id,
        f"HTTP {r.status_code}, Returned exactly {len(data)} profile: {data[0]['full_name']} (Flat A-402)"
    )

    # 1.2 Can read their own flat information
    r = session.get(f"{SUPABASE_URL}/rest/v1/flats?id=eq.{flat_id}&select=flat_number,floor_number,bhk_configuration,square_footage", headers=headers)
    flat_data = r.json()
    record(
        "1.2",
        "Resident can read their own flat information",
        r.status_code == 200 and len(flat_data) == 1 and flat_data[0]["flat_number"] == "A-402",
        f"HTTP {r.status_code}, Retrieved flat {flat_data[0]['flat_number']} ({flat_data[0]['bhk_configuration']}, {flat_data[0]['square_footage']} sq.ft)"
    )

    # 1.3 Can read their own maintenance bills
    r = session.get(f"{SUPABASE_URL}/rest/v1/maintenance_bills?select=id,bill_number,total_amount,status,flat_id", headers=headers)
    bills = r.json()
    all_own = all(b["flat_id"] == flat_id for b in bills) if bills else False
    record(
        "1.3",
        "Resident can read their own maintenance bills",
        r.status_code == 200 and len(bills) > 0 and all_own,
        f"HTTP {r.status_code}, Retrieved {len(bills)} bills, all matching Flat A-402 (none from other flats)"
    )

    # 1.4 Cannot read another resident's private financial records
    other_flat = "f1000000-0000-0000-0000-000000000101"
    r = session.get(f"{SUPABASE_URL}/rest/v1/maintenance_bills?flat_id=eq.{other_flat}", headers=headers)
    other_bills = r.json()
    record(
        "1.4",
        "Resident CANNOT read another resident's private bills",
        r.status_code == 200 and len(other_bills) == 0,
        f"HTTP {r.status_code}, Attempted query for Flat A-101 bills -> Returned {len(other_bills)} rows (Blocked by RLS)"
    )

    # 1.5 Cannot insert unauthorized payments
    fake_payment = {
        "bill_id": "b1000000-0000-0000-0000-000000000001", # Bill for A-101
        "flat_id": other_flat,
        "resident_id": "e1000000-0000-0000-0000-000000000001",
        "amount_paid": 5000.00,
        "payment_method": "UPI",
        "transaction_reference": "TXN_UNAUTH_001"
    }
    r = session.post(f"{SUPABASE_URL}/rest/v1/payments", headers={**headers, "Prefer": "return=representation"}, json=fake_payment)
    # RLS blocks insertion because payments_admin_all requires admin role
    record(
        "1.5",
        "Resident CANNOT insert unauthorized arbitrary payment records",
        r.status_code in [401, 403, 404] or (r.status_code == 201 and len(r.json()) == 0),
        f"HTTP {r.status_code}, Unauthorized INSERT blocked: {r.text[:80]}"
    )

    # 1.6 Cannot modify their assigned role
    r = session.put(
        f"{SUPABASE_URL}/auth/v1/user",
        headers={**headers, "Content-Type": "application/json"},
        json={"app_metadata": {"role": "admin"}}
    )
    user_after = r.json() if r.status_code == 200 else {}
    actual_role = user_after.get("app_metadata", {}).get("role", "resident")
    record(
        "1.6",
        "Resident CANNOT modify their assigned role in app_metadata",
        actual_role == "resident",
        f"Client-side PUT /auth/v1/user role tampering rejected, role remains: '{actual_role}'"
    )

def test_2_security():
    print("\n==================================================================")
    print("TEST 2: SECURITY GUARD ROLE DATABASE-LEVEL AUTHORIZATION")
    print("==================================================================")
    headers = TEST_USERS["security"]["headers"]

    # 2.1 Can access authorized visitor records
    r = session.get(f"{SUPABASE_URL}/rest/v1/visitor_logs?select=id,visitor_name,purpose,status,check_in_time", headers=headers)
    visitors = r.json()
    record(
        "2.1",
        "Security Guard can access authorized visitor records",
        r.status_code == 200 and len(visitors) > 0,
        f"HTTP {r.status_code}, Retrieved {len(visitors)} gate visitor logs"
    )

    # 2.2 Can check visitors in and out (Insert / update gate pass)
    new_visitor = {
        "pass_number": f"TEST-VIS-{int(time.time())}",
        "visitor_name": "Delivery Agent (Flipkart)",
        "phone": "+91 99887 76655",
        "flat_id": "f1000000-0000-0000-0000-000000000104",
        "purpose": "Package Delivery",
        "vehicle_number": "MH-02-DL-9988",
        "status": "APPROVED",
        "check_in_time": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    }
    r = session.post(f"{SUPABASE_URL}/rest/v1/visitor_logs", headers={**headers, "Prefer": "return=representation"}, json=new_visitor)
    inserted = r.json() if r.status_code in [200, 201] else []
    record(
        "2.2",
        "Security Guard can check visitors in and issue gate passes",
        r.status_code in [200, 201] and len(inserted) > 0,
        f"HTTP {r.status_code}, Gate check-in pass created: {inserted[0].get('pass_number', '') if inserted else r.text[:80]}"
    )

    # 2.3 Cannot access payment records
    r = session.get(f"{SUPABASE_URL}/rest/v1/payments?select=*", headers=headers)
    payments = r.json()
    record(
        "2.3",
        "Security Guard CANNOT access resident payments",
        r.status_code == 200 and len(payments) == 0,
        f"HTTP {r.status_code}, Query /payments returned {len(payments)} rows (Zero access per RLS)"
    )

    # 2.4 Cannot access private resident financial information (maintenance bills)
    r = session.get(f"{SUPABASE_URL}/rest/v1/maintenance_bills?select=*", headers=headers)
    bills = r.json()
    record(
        "2.4",
        "Security Guard CANNOT access maintenance billing and arrears records",
        r.status_code == 200 and len(bills) == 0,
        f"HTTP {r.status_code}, Query /maintenance_bills returned {len(bills)} rows (Blocked by RLS)"
    )

    # 2.5 Cannot modify admin privileges
    r = session.put(
        f"{SUPABASE_URL}/auth/v1/user",
        headers={**headers, "Content-Type": "application/json"},
        json={"app_metadata": {"role": "admin"}}
    )
    user_after = r.json() if r.status_code == 200 else {}
    actual_role = user_after.get("app_metadata", {}).get("role", "security")
    record(
        "2.5",
        "Security Guard CANNOT escalate privileges to admin",
        actual_role == "security",
        f"Privilege escalation blocked: app_metadata role is strictly '{actual_role}'"
    )

def test_3_staff():
    print("\n==================================================================")
    print("TEST 3: MAINTENANCE STAFF ROLE DATABASE-LEVEL AUTHORIZATION")
    print("==================================================================")
    headers = TEST_USERS["staff"]["headers"]

    # 3.1 Can read assigned complaints and tasks
    r = session.get(f"{SUPABASE_URL}/rest/v1/complaints?select=id,ticket_number,title,priority,status,category", headers=headers)
    tasks = r.json()
    record(
        "3.1",
        "Maintenance Staff can read complaints queue",
        r.status_code == 200 and len(tasks) > 0,
        f"HTTP {r.status_code}, Retrieved {len(tasks)} service complaints permitted by RLS"
    )

    # 3.2 Can update authorized task statuses
    if tasks:
        target_id = tasks[0]["id"]
        old_status = tasks[0]["status"]
        new_status = "IN_PROGRESS" if old_status != "IN_PROGRESS" else "OPEN"
        r = session.patch(
            f"{SUPABASE_URL}/rest/v1/complaints?id=eq.{target_id}",
            headers={**headers, "Prefer": "return=representation"},
            json={"status": new_status}
        )
        updated = r.json() if r.status_code in [200, 204] else []
        record(
            "3.2",
            "Maintenance Staff can update task status",
            r.status_code in [200, 204] and (len(updated) > 0 or r.status_code == 204),
            f"HTTP {r.status_code}, Complaint {target_id[:8]} status updated to '{new_status}'"
        )

    # 3.3 Cannot access payment information
    r = session.get(f"{SUPABASE_URL}/rest/v1/payments?select=*", headers=headers)
    payments = r.json()
    record(
        "3.3",
        "Maintenance Staff CANNOT access financial payment records",
        r.status_code == 200 and len(payments) == 0,
        f"HTTP {r.status_code}, Query /payments returned {len(payments)} rows (RLS restriction verified)"
    )

    # 3.4 Cannot access unrelated resident private records
    r = session.get(f"{SUPABASE_URL}/rest/v1/maintenance_bills?select=*", headers=headers)
    bills = r.json()
    record(
        "3.4",
        "Maintenance Staff CANNOT access resident maintenance bills and debt logs",
        r.status_code == 200 and len(bills) == 0,
        f"HTTP {r.status_code}, Query /maintenance_bills returned {len(bills)} rows (Blocked by RLS)"
    )

    # 3.5 Cannot assign themselves unauthorized tasks / insert blocks or audit entries
    r = session.post(
        f"{SUPABASE_URL}/rest/v1/blocks",
        headers={**headers, "Prefer": "return=representation"},
        json={"block_code": "TOWER-X", "name": "Unauthorized Tower", "total_floors": 10, "total_flats": 40}
    )
    record(
        "3.5",
        "Maintenance Staff CANNOT perform administrative inserts (e.g. create blocks)",
        r.status_code in [401, 403, 404] or (r.status_code == 201 and len(r.json()) == 0),
        f"HTTP {r.status_code}, Block creation blocked: {r.text[:80]}"
    )

def test_4_admin():
    print("\n==================================================================")
    print("TEST 4: ADMIN / MANAGER ROLE DATABASE-LEVEL AUTHORIZATION")
    print("==================================================================")
    headers = TEST_USERS["admin"]["headers"]

    # 4.1 Can access authorized management records across all modules
    checks = [
        ("residents", "Residents directory"),
        ("flats", "Flats register"),
        ("maintenance_bills", "Maintenance billing"),
        ("payments", "Financial payments"),
        ("complaints", "Complaints desk"),
        ("visitor_logs", "Gate visitor logs"),
        ("audit_transactions", "Database audit trail")
    ]
    all_admin_read = True
    counts = {}
    for table, label in checks:
        r = session.get(f"{SUPABASE_URL}/rest/v1/{table}?select=count", headers=headers)
        if r.status_code == 200:
            count = r.json()[0]["count"] if r.json() else 0
            counts[table] = count
        else:
            all_admin_read = False
            counts[table] = f"Error {r.status_code}"

    record(
        "4.1",
        "Admin has authorized full read access across all management modules",
        all_admin_read and counts["audit_transactions"] > 0,
        f"Admin counts -> Residents: {counts['residents']}, Bills: {counts['maintenance_bills']}, Payments: {counts['payments']}, Audit: {counts['audit_transactions']}"
    )

    # 4.2 Can manage records (e.g. insert amenity booking / manage society operations)
    test_booking = {
        "booking_code": f"BK-ADM-{int(time.time())}",
        "amenity_name": "Clubhouse Banquet Hall",
        "flat_id": "f1000000-0000-0000-0000-000000000104",
        "resident_id": "e1000000-0000-0000-0000-000000000004",
        "booking_date": "2026-12-15",
        "start_time": "18:00:00",
        "end_time": "22:00:00",
        "guest_count": 25,
        "booking_fee": 2500.00,
        "status": "CONFIRMED"
    }
    r = session.post(f"{SUPABASE_URL}/rest/v1/amenity_bookings", headers={**headers, "Prefer": "return=representation"}, json=test_booking)
    inserted_booking = r.json() if r.status_code in [200, 201] else []
    record(
        "4.2",
        "Admin can perform authorized management operations",
        r.status_code in [200, 201] and len(inserted_booking) > 0,
        f"HTTP {r.status_code}, Admin created booking: {inserted_booking[0].get('booking_code') if inserted_booking else r.text[:80]}"
    )

def test_5_jwt_and_rls():
    print("\n==================================================================")
    print("TEST 5: JWT AUTHENTICATION, CLAIMS & RLS ENFORCEMENT")
    print("==================================================================")
    
    # 5.1 Verify actual authenticated JWT claims
    admin_headers = TEST_USERS["admin"]["headers"]
    r = session.get(f"{SUPABASE_URL}/auth/v1/user", headers=admin_headers)
    user_info = r.json() if r.status_code == 200 else {}
    record(
        "5.1",
        "JWT claims validated by Supabase Auth service",
        r.status_code == 200 and user_info.get("aud") == "authenticated",
        f"Audience: '{user_info.get('aud')}', Email: '{user_info.get('email')}', UID: '{user_info.get('id')}'"
    )

    # 5.2 Confirm app_metadata role is assigned securely
    role_claim = user_info.get("app_metadata", {}).get("role")
    record(
        "5.2",
        "app_metadata role securely populated in server-issued token",
        role_claim == "admin",
        f"Admin token app_metadata.role verified as: '{role_claim}'"
    )

    # 5.3 Test unauthorized DELETE operation (Resident attempting to delete a block)
    res_headers = TEST_USERS["resident"]["headers"]
    r = session.delete(
        f"{SUPABASE_URL}/rest/v1/blocks?block_code=eq.TOWER-A",
        headers={**res_headers, "Prefer": "return=representation"}
    )
    deleted_rows = r.json() if r.status_code == 200 else []
    record(
        "5.3",
        "Unauthorized DELETE operation strictly rejected for non-admin",
        (r.status_code in [401, 403, 404]) or (r.status_code == 200 and len(deleted_rows) == 0),
        f"HTTP {r.status_code}, DELETE /blocks affected {len(deleted_rows)} rows (Protected by RLS blocks_admin_all policy)"
    )

    # 5.4 Test audit transactions access restriction (Only Admin can read audit logs)
    r_res = session.get(f"{SUPABASE_URL}/rest/v1/audit_transactions", headers=res_headers)
    r_adm = session.get(f"{SUPABASE_URL}/rest/v1/audit_transactions", headers=admin_headers)
    record(
        "5.4",
        "Audit transactions accessible ONLY to admin role",
        len(r_res.json()) == 0 and len(r_adm.json()) > 0,
        f"Resident sees: {len(r_res.json())} audit logs, Admin sees: {len(r_adm.json())} audit logs"
    )

    # 5.5 Test Defaulters View access
    r_def = session.get(f"{SUPABASE_URL}/rest/v1/defaulters_dashboard_view", headers=admin_headers)
    record(
        "5.5",
        "Defaulters analytics view accessible and calculating overdue balances",
        r_def.status_code == 200 and len(r_def.json()) > 0,
        f"HTTP {r_def.status_code}, Retrieved {len(r_def.json())} defaulter records"
    )

def main():
    print("Starting Real Supabase Role Security Testing against:")
    print(f"Project URL: {SUPABASE_URL}\n")
    
    provision_users()
    authenticate_users()
    test_1_resident()
    test_2_security()
    test_3_staff()
    test_4_admin()
    test_5_jwt_and_rls()
    
    total = len(results)
    passed = sum(1 for r in results if r["status"] == "PASS")
    failed = total - passed
    
    print("\n==================================================================")
    print(f"REAL SUPABASE SECURITY TEST COMPLETE: {passed}/{total} PASSED ({failed} FAILED)")
    print("==================================================================")

if __name__ == "__main__":
    main()
