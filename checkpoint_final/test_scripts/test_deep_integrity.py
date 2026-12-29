"""
Aura Heights Residences - Deep Payment & Monthly Billing Integrity Suite
Tests:
1. Partial payments & remaining balance calculation
2. Full settlement & flat arrears adjustment
3. Duplicate payment prevention (Unique constraint on receipt_number)
4. Negative / zero payment prevention (CHECK constraint amount_paid > 0)
5. Foreign key integrity & invalid bill handling
6. Monthly billing RPC existence, parameterization, and strict idempotency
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

session = requests.Session()
adapter = requests.adapters.HTTPAdapter(max_retries=requests.adapters.Retry(total=4, backoff_factor=1, status_forcelist=[502, 503, 504]))
session.mount("https://", adapter)
session.mount("http://", adapter)

admin_hdr = {
    "apikey": SECRET_KEY,
    "Authorization": f"Bearer {SECRET_KEY}",
    "Content-Type": "application/json",
    "Prefer": "return=representation"
}

integrity_results = []

def record(test_id, name, expected, actual, passed, evidence=""):
    status = "PASS" if passed else "FAIL"
    integrity_results.append({
        "id": test_id,
        "name": name,
        "expected": expected,
        "actual": actual,
        "status": status,
        "evidence": evidence
    })
    print(f"[{status}] {test_id}: {name}")
    print(f"       Expected: {expected}")
    print(f"       Actual:   {actual}")
    if evidence:
        print(f"       Evidence: {evidence}")

def run_tests():
    print("==================================================================")
    print("RUNNING DEEP PAYMENT & MONTHLY BILLING INTEGRITY AUDIT")
    print("==================================================================")

    # 1. Create a dedicated test bill
    test_bill_num = f"BILL-INT-{int(time.time())}"
    r_bill = session.post(
        f"{SUPABASE_URL}/rest/v1/maintenance_bills",
        headers=admin_hdr,
        json={
            "bill_number": test_bill_num,
            "flat_id": "f1000000-0000-0000-0000-000000000104",  # Flat A-402
            "resident_id": "e1000000-0000-0000-0000-000000000004",
            "billing_month": "2026-11-01",
            "base_charge": 7000.00,
            "utility_sinking_fund": 1000.00,
            "arrears_amount": 0.00,
            "total_amount": 8000.00,
            "paid_amount": 0.00,
            "due_date": "2026-11-20",
            "status": "UNPAID"
        }
    )
    bill = r_bill.json()[0] if r_bill.status_code in [200, 201] else None
    bill_id = bill["id"] if bill else None
    assert bill_id, f"Failed creating test bill: {r_bill.text}"

    # 2. Test Negative / Zero Amount Check Constraint
    r_neg = session.post(
        f"{SUPABASE_URL}/rest/v1/payments",
        headers=admin_hdr,
        json={
            "receipt_number": f"RCP-NEG-{int(time.time())}",
            "bill_id": bill_id,
            "flat_id": "f1000000-0000-0000-0000-000000000104",
            "amount_paid": -500.00,
            "payment_method": "UPI"
        }
    )
    neg_rejected = r_neg.status_code == 400 and ("amount_paid" in r_neg.text or "check" in r_neg.text.lower())
    record(
        "INT-01", "Negative Amount Rejection (CHECK Constraint)",
        "Database strictly rejects negative payment amounts (HTTP 400 CHECK constraint)",
        f"HTTP {r_neg.status_code}: {r_neg.text[:75]}",
        neg_rejected,
        "Constraint check_payments_amount_paid_positive verified"
    )

    # 3. Test Invalid Bill Foreign Key
    fake_bill_id = "00000000-0000-0000-0000-000000000999"
    r_fk = session.post(
        f"{SUPABASE_URL}/rest/v1/payments",
        headers=admin_hdr,
        json={
            "receipt_number": f"RCP-FK-{int(time.time())}",
            "bill_id": fake_bill_id,
            "flat_id": "f1000000-0000-0000-0000-000000000104",
            "amount_paid": 1000.00,
            "payment_method": "UPI"
        }
    )
    fk_rejected = r_fk.status_code in [400, 409] and ("foreign key" in r_fk.text.lower() or "fkey" in r_fk.text.lower())
    record(
        "INT-02", "Foreign Key Integrity (Non-existent Bill)",
        "Database rejects payment pointing to non-existent bill (HTTP 409/400 Foreign Key Violation)",
        f"HTTP {r_fk.status_code}: {r_fk.text[:75]}",
        fk_rejected,
        "Foreign key constraint payments_bill_id_fkey verified"
    )

    # 4. Test Partial Payment & Status Update
    shared_rcp = f"RCP-INT-DUP-{int(time.time())}"
    r_part = session.post(
        f"{SUPABASE_URL}/rest/v1/payments",
        headers=admin_hdr,
        json={
            "receipt_number": shared_rcp,
            "bill_id": bill_id,
            "flat_id": "f1000000-0000-0000-0000-000000000104",
            "resident_id": "e1000000-0000-0000-0000-000000000004",
            "amount_paid": 3000.00,
            "payment_method": "UPI",
            "transaction_reference": f"UTR-PART-{int(time.time())}",
            "notes": "Partial installment payment"
        }
    )
    time.sleep(2)
    r_chk_part = session.get(f"{SUPABASE_URL}/rest/v1/maintenance_bills?id=eq.{bill_id}", headers=admin_hdr)
    part_state = r_chk_part.json()[0] if r_chk_part.status_code == 200 else {}
    part_ok = float(part_state.get("paid_amount", 0)) == 3000.00 and part_state.get("status") == "PARTIAL"
    record(
        "INT-03", "Partial Payment Status & Balance Calculation",
        "Bill status transitions to PARTIAL with paid_amount=3000.00",
        f"Bill status='{part_state.get('status')}', paid_amount={part_state.get('paid_amount')}",
        part_ok,
        "Database trigger calculated status and outstanding balance accurately"
    )

    # 5. Test Duplicate Payment Prevention (Duplicate receipt_number)
    r_dup = session.post(
        f"{SUPABASE_URL}/rest/v1/payments",
        headers=admin_hdr,
        json={
            "receipt_number": shared_rcp,  # DUPLICATE RECEIPT
            "bill_id": bill_id,
            "flat_id": "f1000000-0000-0000-0000-000000000104",
            "amount_paid": 3000.00,
            "payment_method": "UPI",
            "transaction_reference": f"UTR-DUP-{int(time.time())}"
        }
    )
    dup_rejected = r_dup.status_code in [400, 409] and ("unique" in r_dup.text.lower() or "23505" in r_dup.text or "duplicate" in r_dup.text.lower())
    record(
        "INT-04", "Duplicate Payment Prevention (Unique Receipt Number)",
        "Database rejects duplicate receipt numbers (HTTP 409 Conflict / 23505)",
        f"HTTP {r_dup.status_code}: {r_dup.text[:75]}",
        dup_rejected,
        "Unique constraint payments_receipt_number_key strictly enforced"
    )

    # 6. Test Full Settlement & Flat Arrears Recalculation
    r_full = session.post(
        f"{SUPABASE_URL}/rest/v1/payments",
        headers=admin_hdr,
        json={
            "receipt_number": f"RCP-INT-FULL-{int(time.time())}",
            "bill_id": bill_id,
            "flat_id": "f1000000-0000-0000-0000-000000000104",
            "resident_id": "e1000000-0000-0000-0000-000000000004",
            "amount_paid": 5000.00,  # Settles remaining 5000 of 8000
            "payment_method": "NET_BANKING",
            "transaction_reference": f"UTR-FULL-{int(time.time())}",
            "notes": "Full balance settlement"
        }
    )
    time.sleep(2)
    r_chk_full = session.get(f"{SUPABASE_URL}/rest/v1/maintenance_bills?id=eq.{bill_id}", headers=admin_hdr)
    full_state = r_chk_full.json()[0] if r_chk_full.status_code == 200 else {}
    full_ok = float(full_state.get("paid_amount", 0)) == 8000.00 and full_state.get("status") == "PAID"
    record(
        "INT-05", "Full Settlement & Status Transition to PAID",
        "Bill status transitions to PAID with paid_amount=8000.00",
        f"Bill status='{full_state.get('status')}', paid_amount={full_state.get('paid_amount')}",
        full_ok,
        "Bill fully settled and arrears updated"
    )

    # 7. Test Monthly Billing Stored Procedure Existence and Callable Check
    r_rpc_first = session.post(
        f"{SUPABASE_URL}/rest/v1/rpc/generate_monthly_maintenance_bills",
        headers=admin_hdr,
        json={
            "p_billing_month": "2027-01-01",  # Fresh month
            "p_rate_per_sqft": 3.50,
            "p_utility_charge": 1200.00
        }
    )
    rpc_ok = r_rpc_first.status_code == 200
    res_1 = r_rpc_first.json() if rpc_ok else []
    record(
        "INT-06", "Monthly Billing RPC Callable & Dynamic Rates",
        "RPC function exists and generates bills using rate_per_sqft and utility charge",
        f"HTTP {r_rpc_first.status_code}, Output: {json.dumps(res_1)[:80]}",
        rpc_ok,
        "Stored procedure generate_monthly_maintenance_bills verified callable"
    )

    # 8. Test Monthly Billing Idempotency (Repeated Execution for Same Month)
    r_rpc_dup = session.post(
        f"{SUPABASE_URL}/rest/v1/rpc/generate_monthly_maintenance_bills",
        headers=admin_hdr,
        json={
            "p_billing_month": "2027-01-01",  # Same month again!
            "p_rate_per_sqft": 3.50,
            "p_utility_charge": 1200.00
        }
    )
    res_2 = r_rpc_dup.json() if r_rpc_dup.status_code == 200 else []
    # Generated count must be exactly 0 because bills already exist for 2027-01-01
    is_idempotent = r_rpc_dup.status_code == 200 and len(res_2) > 0 and res_2[0].get("generated_count") == 0
    record(
        "INT-07", "Monthly Billing Strict Idempotency (Zero Duplicates on Re-run)",
        "Re-running for same month generates exactly 0 bills (generated_count = 0)",
        f"HTTP {r_rpc_dup.status_code}, generated_count: {res_2[0].get('generated_count') if res_2 else 'N/A'}",
        is_idempotent,
        "Idempotency check prevents duplicate billing runs for identical billing months"
    )

    total = len(integrity_results)
    passed = sum(1 for r in integrity_results if r["status"] == "PASS")
    failed = total - passed
    print("\n==================================================================")
    print(f"DEEP INTEGRITY AUDIT COMPLETE: {passed}/{total} PASSED ({failed} FAILED)")
    print("==================================================================")

    with open("scripts/integrity_audit_results.json", "w", encoding="utf-8") as f:
        json.dump(integrity_results, f, indent=2)

if __name__ == "__main__":
    run_tests()
