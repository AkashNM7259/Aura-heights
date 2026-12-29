# Supabase Auth & Database Security Audit Report — Aura Heights Residences

**Project Directory:** `C:\Users\akash\Downloads\DBMS`  
**Audit Date:** 2026-12-22  
**Audit Mode:** **Strict READ-ONLY** (zero `INSERT`, `UPDATE`, `DELETE`, `DROP`, `TRUNCATE`, or `ALTER` executed; zero migrations applied; zero Auth users/roles modified; zero API keys, passwords, tokens, or resident PII printed).  
**Reference:** `P0_SECURITY_REMEDIATION_REPORT.md`

> **Important:** All SQL statements in Section 6 are **proposed remediation guidance only** and have **NOT** been applied to the live database. No issue below is marked fixed unless verified live.

---

## 1. Current Configuration Summary

### A. Supabase Authentication (Verified Live & Statically)
- **Live Auth Users:** `4` total, `4/4` email confirmed.
- **`app_metadata.role` Distribution:** `{'admin': 1, 'resident': 1, 'security': 1, 'staff': 1}`.
- **Untrusted `user_metadata.role` Usage:** `0` users have a `role` key in `user_metadata`.
- **Frontend Auth Integration (`js/supabase-client.js`, `js/app.js`, `js/state.js`):**
  - Sign-in uses `supabase.auth.signInWithPassword()` (`js/supabase-client.js:132-144`).
  - Sign-up uses `supabase.auth.signUp()` (`js/supabase-client.js:146-168`).
  - Session persistence enabled (`persistSession: true`, `autoRefreshToken: true`, `detectSessionInUrl: true`).
  - Session restoration runs via `await App.restoreAuthSession()` calling `supabase.auth.getSession()` (`js/app.js:103-116`).
  - Auth state changes monitored via `onAuthStateChange()` (`js/app.js:35-46`).
  - Logout calls `supabase.auth.signOut()` and clears in-memory & local cached state (`js/app.js:133-141`).
  - Role resolution reads **strictly** from `user.app_metadata.role` (`js/supabase-client.js:97-104`), defaulting to least-privilege `'resident'`.
  - No privileged `/api/supabase/*` proxy remains in `server.py` or `js/supabase-client.js`.

### B. Live PostgREST Schema Inventory (Verified via OpenAPI)
- **Exposed Tables/Views (`13`):**
  `amenity_bookings`, `audit_transactions`, `blocks`, `complaints`, `defaulters_dashboard_view`, `flats`, `maintenance_bills`, `maintenance_staff`, `payments`, `residents`, `staff_shifts`, `vehicles`, `visitor_logs`.
- **Exposed RPC Functions (`3`):**
  `/rpc/generate_monthly_maintenance_bills`, `/rpc/get_user_role`, `/rpc/rls_auto_enable`.

### C. Live `anon` Key Read Matrix (Verified via Direct Read-Only GET)
| Relation | Type | HTTP | Rows Returned to `anon` | Assessment |
|----------|------|------|-------------------------|------------|
| `residents` | Table | 200 | 0 | Protected |
| `vehicles` | Table | 200 | 0 | Protected |
| `maintenance_bills` | Table | 200 | 0 | Protected |
| `payments` | Table | 200 | 0 | Protected |
| `audit_transactions` | Table | 200 | 0 | Protected |
| `maintenance_staff` | Table | 200 | 0 | Default-deny (0 policies in SQL) |
| `staff_shifts` | Table | 200 | 0 | Default-deny (0 policies in SQL) |
| `complaints` | Table | 200 | 0 | Protected |
| `visitor_logs` | Table | 200 | 0 | Protected |
| `blocks` | Table | 200 | 4 | Exposed (`USING (true)`) |
| `flats` | Table | 200 | 5 (limit 5) | Exposed (`USING (true)`) |
| `amenity_bookings` | Table | 200 | 5 (limit 5) | Exposed (`USING (true)`) |
| **`defaulters_dashboard_view`** | **View** | **200** | **5 (limit 5)** | **CRITICAL RLS Bypass** |

*(Note: `GET /rest/v1/` with the `anon` key did not return HTTP 200, so `anon` OpenAPI RPC enumeration was not exposed.)*

### D. `residents.auth_user_id` Linking (Verified Live — No PII)
- **Column exists:** `True` (`residents.auth_user_id UUID`).
- **Total residents:** `12` (`1` linked, `11` unlinked).
- **Duplicate Auth links:** `0`.
- **Dangling Auth links:** `0`.
- **Linked flat:** `A-402`.
- **Unlinked flats (`11`):** `A-101`, `A-201`, `A-302`, `A-501`, `B-104`, `B-203`, `B-404`, `C-102`, `C-301`, `D-202`, and `1` resident with `NULL` / `UNKNOWN` `flat_id`.
- **Constraints missing in SQL (`supabase/schema.sql`, `supabase/setup_complete.sql`):** No `REFERENCES auth.users(id)` FK constraint and no `UNIQUE` constraint on `auth_user_id`.

---

## 2. Issues Found (Severity-Ranked)

### Critical

| ID | Issue | Exact Location / DB Object | Verification |
|----|-------|----------------------------|--------------|
| **C-01** | **`defaulters_dashboard_view` bypasses RLS for unauthenticated `anon` users.** Created without `WITH (security_invoker = true)` in PostgreSQL 15, it runs with view-owner privileges and exposes overdue financial balances and resident records to any unauthenticated caller. | `defaulters_dashboard_view` (`supabase/schema.sql:461-493`, `supabase/setup_complete.sql`) | **Live verified:** `ANON GET defaulters_dashboard_view` → `HTTP 200`, `5` rows returned. |
| **C-02** | **`generate_monthly_maintenance_bills()` is `SECURITY DEFINER` with NO role check and granted to `anon` / `authenticated`.** Any caller permitted to execute the RPC can generate billing batches across the entire society, bypassing RLS. | `generate_monthly_maintenance_bills` (`supabase/setup_complete.sql:343-352, 596-604`) | **Static SQL + live OpenAPI verified** (`/rpc/generate_monthly_maintenance_bills` exposed). |
| **C-03** | **Excessive PostgreSQL grants (`GRANT ALL`) to `anon` and `authenticated`.** Grants full table, sequence, and routine privileges (including future defaults via `ALTER DEFAULT PRIVILEGES`) to `anon` and `authenticated`. | `supabase/setup_complete.sql:596-604` | **Static SQL verified.** |
| **C-04** | **Trigger + seed double-counting corrupted `7` live bills (including masking `A-402` as `PAID`), plus `1` duplicate-payment overpayment (`15×` total).** `8` live bills have `paid_amount > total_amount`; `7` have `bill.paid_amount != SUM(payments.amount_paid)` (exact 2× seed bug). `BILL-202611-B203` was paid twice (`₹42,252.00 × 2 = ₹84,504.00` on a `₹5,575.00` bill) with the same `transaction_reference`. | `maintenance_bills`, `payments`, `audit_and_update_bill_on_payment()` (`supabase/seed.sql:78-95`, `supabase/setup_complete.sql:247-315`) | **Live read-only verified** (details in Section 5). |

### High

| ID | Issue | Exact Location / DB Object | Verification |
|----|-------|----------------------------|--------------|
| **H-01** | **`audit_transactions` allows unrestricted inserts (`WITH CHECK (true)`).** Even though `audit_and_update_bill_on_payment()` and `generate_monthly_maintenance_bills()` are already `SECURITY DEFINER` in `setup_complete.sql`, policy `audit_system_insert` lets any user forge audit rows. | `audit_transactions.audit_system_insert` (`supabase/setup_complete.sql:588`) | **Static SQL verified.** |
| **H-02** | **Maintenance staff RLS policy allows `ALL` actions (including `DELETE`) on ALL complaints.** Not restricted to `assigned_staff_id` or to `SELECT`/`UPDATE`. | `complaints.complaints_staff_read_update` (`supabase/schema.sql:555`, `supabase/setup_complete.sql`) | **Static SQL verified.** |
| **H-03** | **Missing `UNIQUE (flat_id, billing_month)` constraint on `maintenance_bills`.** Idempotency relies only on an unlocked PL/pgSQL `IF NOT EXISTS` check. Live DB already has `7` bills for `A-402 @ 2026-11-01`. | `maintenance_bills` (`supabase/schema.sql:117-130`) | **Live read-only + static SQL verified.** |
| **H-04** | **Payment trigger lacks overpayment & `flat_id` consistency guards, and `payments` lacks a `status` column.** Does not verify `NEW.flat_id = v_bill.flat_id`, allows `paid_amount > total_amount`, and cannot distinguish failed/pending/verified payments. | `payments`, `audit_and_update_bill_on_payment()` (`supabase/setup_complete.sql:247-315`) | **Static SQL + live data verified** (`BILL-202611-B203` accepted `₹84,504`). |
| **H-05** | **Resident portal still hardcodes `'f104'` instead of resolving the signed-in user's `residents.flat_id`.** After Supabase sync replaces local IDs with UUIDs, Resident Dashboard shows empty bills/complaints/visitors/amenities even for linked Flat `A-402`. | `js/state.js:178`, `js/app.js:796` | **Static JS verified.** |
| **H-06** | **40 leftover `TEST` / `QA` / `INT` / `2027-01` records remain in the live database.** Pollutes analytics, visitor logs, complaints, bills, payments, and amenity bookings. | `visitor_logs`, `complaints`, `maintenance_bills`, `payments`, `amenity_bookings` | **Live read-only verified** (Section 5). |

### Medium

| ID | Issue | Exact Location / DB Object | Verification |
|----|-------|----------------------------|--------------|
| **M-01** | **`maintenance_staff` and `staff_shifts` have RLS enabled with ZERO policies defined in SQL.** Non-service-role authenticated users (including Admin!) cannot read/write staff or shifts via PostgREST unless extra undocumented policies exist in the live DB. | `maintenance_staff`, `staff_shifts` (`supabase/schema.sql`, `supabase/setup_complete.sql`) | **Static SQL + live anon check verified.** |
| **M-02** | **Unauthenticated `anon` read policies (`USING (true)`) on `blocks`, `flats`, and `amenity_bookings`.** Exposes flat metadata and resident amenity bookings publicly to `anon`. | `blocks_read_all`, `flats_read_all`, `amenity_read_all` (`supabase/setup_complete.sql`) | **Live verified** (`4`, `5`, `5` rows returned to `anon`). |
| **M-03** | **Frontend route guards and fallbacks fail-open to `'admin'` for unexpected/unset roles.** While `getRoleFromUser()` safely returns `'resident'`, `App.renderSidebar()` (`js/app.js:458`), `App.handleTopbarAction()` (`js/app.js:526`), and `App.navigateTo()` (`js/app.js:546-573`) default to Admin paths if an unexpected role string ever reaches them. | `js/app.js:458, 526, 546-573` | **Static JS verified.** |
| **M-04** | **SQL source drift between `supabase/schema.sql` and `supabase/setup_complete.sql`.** `schema.sql` omits `SECURITY DEFINER`, `audit_system_insert`, and `GRANT ALL`, making it impossible to know which file matches production without inspecting live DB. | `supabase/schema.sql` vs `supabase/setup_complete.sql` | **Static SQL diff verified.** |
| **M-05** | **`/rpc/rls_auto_enable` is exposed in the live PostgREST schema.** Review whether this function should be executable via the Data API. | Public schema RPC `/rpc/rls_auto_enable` | **Live OpenAPI verified.** |
| **M-06** | **Missing `residents.auth_user_id` FK (`REFERENCES auth.users(id)`) and `UNIQUE` constraint.** Allows unverified/duplicate Auth links if written carelessly. | `residents` (`supabase/schema.sql:92-104`) | **Static SQL verified.** |
| **M-07** | **11 of 12 resident records are unlinked to Supabase Auth users** (including `1` resident with `NULL` `flat_id`). Only Flat `A-402` can use resident RLS policies end-to-end. | `residents` table | **Live read-only verified.** |
| **M-08** | **Missing password-reset flow & automatic signup-to-resident linking.** `js/supabase-client.js` has no `resetPasswordForEmail()` helper, and `signUp()` stores `flat_number` / `resident_type` in `user_metadata` only (no onboarding/admin-approval workflow links `residents.auth_user_id`). | `js/supabase-client.js`, `js/app.js` | **Static JS verified.** |

### Low

| ID | Issue | Exact Location / DB Object | Verification |
|----|-------|----------------------------|--------------|
| **L-01** | **No explicit `CREATE INDEX` statements** for foreign keys (`flat_id`, `resident_id`, `bill_id`, `assigned_staff_id`, `auth_user_id`) or frequent filter columns (`billing_month`, `status`, `due_date`). | `supabase/schema.sql`, `supabase/setup_complete.sql` | **Static SQL verified.** |
| **L-02** | **Duplicate `transaction_reference` allowed** in `payments` (live DB has two receipts sharing short placeholder ref `'uh'`). | `payments` (`supabase/schema.sql:133-146`) | **Live read-only verified.** |
| **L-03** | **4 of 9 complaints have `assigned_staff_id IS NULL`.** Once staff RLS is scoped to assigned tickets, unassigned complaints must be triaged by Admin. | `complaints` | **Live read-only verified.** |
| **L-04** | **`get_user_role()` falls back to `'resident'` even for unauthenticated `anon` requests** when `request.jwt.claims` is empty/missing. Better to check `auth.role() = 'authenticated'` explicitly in policies and return `NULL` when unauthenticated. | `get_user_role()` (`supabase/setup_complete.sql`) | **Static SQL verified.** |

---

## 3. Role Enforcement Consistency Matrix

| Role | Live Auth User (`app_metadata.role`) | Frontend Route Guard (`js/app.js`) | Database RLS Enforcement (`setup_complete.sql`) | Gap Found |
|------|--------------------------------------|-------------------------------------|-------------------------------------------------|-----------|
| `admin` | 1 (confirmed) | Full access | Full access on all tables **except** `maintenance_staff` & `staff_shifts` (0 policies) | Missing staff/shift policies (`M-01`) |
| `resident` | 1 (confirmed, linked to `A-402`) | Resident dashboard, bills, complaints, visitors, amenities | Scoped via `auth_user_id = auth.uid()` on residents/vehicles/bills/payments/complaints/visitors | Hardcoded `'f104'` in UI (`H-05`); 11/12 unlinked (`M-07`); `defaulters_dashboard_view` leaks all flats (`C-01`) |
| `security` | 1 (confirmed) | Security desk, visitors, vehicles | `vehicles` read + `visitor_logs` all; no financial access | Cannot read `maintenance_staff`/`staff_shifts` for guard shift roster (`M-01`) |
| `staff` | 1 (confirmed) | Maintenance desk, complaints | `complaints` `FOR ALL` (unscoped!); no financial access; no shift/staff read policy | Overly broad `complaints` policy (`H-02`); missing staff/shift policies (`M-01`) |

---

## 4. Database Relationship & Constraint Audit

- All expected foreign keys exist between `blocks → flats → residents → vehicles / maintenance_bills → payments / complaints / visitor_logs / amenity_bookings`, and `maintenance_staff → staff_shifts / complaints / visitor_logs`.
- **Missing relationships/constraints:**
  - `residents.auth_user_id` → missing `REFERENCES auth.users(id) ON DELETE SET NULL` and `UNIQUE`.
  - `maintenance_bills` → missing `UNIQUE (flat_id, billing_month)`.
  - `payments` → missing `status` enum/column and optional unique partial index on non-null verified `transaction_reference`.
  - `audit_transactions` → `record_id` is generic `UUID` (expected for polymorphic audit log, no FK needed).

---

## 5. Live Data Integrity Audit Results (Read-Only — Counts & Safe IDs Only)

### A. Duplicate Monthly Bills (`(flat_id, billing_month)`)
- **Groups found:** `1`
  - **Flat `A-402` @ `2026-11-01` (`7` bills):**
    `BILL-202611-A402`, `BILL-INT-1795526423`, `BILL-QA-1795524585`, `BILL-QA-1795525666`, `BILL-TEST-DEBUG`, `BILL-QA-1795526026`, `BILL-QA-1795526347`.

### B. Overpaid Bills (`paid_amount > total_amount`) — `8` Total
| Bill Number | Flat | Total (₹) | `bill.paid_amount` (₹) | `SUM(payments)` (₹) | Status | Root Cause |
|-------------|------|-----------|------------------------|---------------------|--------|------------|
| `BILL-202611-A101` | A-101 | 6,275.00 | 12,550.00 | 6,275.00 | `PAID` | Seed double-count (2×) |
| `BILL-202611-A302` | A-302 | 7,675.00 | 15,350.00 | 7,675.00 | `PAID` | Seed double-count (2×) |
| `BILL-202611-A402` | A-402 | 6,975.00 | 8,000.00 | 4,000.00 | `PAID` | Seed double-count (2×; **masks `PARTIAL` ₹2,975 due!**) |
| `BILL-202611-B104` | B-104 | 5,225.00 | 10,450.00 | 5,225.00 | `PAID` | Seed double-count (2×) |
| `BILL-202611-B203` | B-203 | 5,575.00 | 84,504.00 | 84,504.00 | `PAID` | Duplicate payment (`₹42,252 × 2`) + no overpayment guard |
| `BILL-202611-B404` | B-404 | 6,450.00 | 12,900.00 | 6,450.00 | `PAID` | Seed double-count (2×) |
| `BILL-202611-C102` | C-102 | 5,575.00 | 11,150.00 | 5,575.00 | `PAID` | Seed double-count (2×) |
| `BILL-202611-D202` | D-202 | 4,175.00 | 8,350.00 | 4,175.00 | `PAID` | Seed double-count (2×) |

### C. Payments Potentially Counted Twice
- **Bill vs. Payment Drift (`bill.paid_amount != SUM(payments.amount_paid)`):** `7` bills (all rows in table above except `BILL-202611-B203`, confirming `seed.sql` pre-set `paid_amount` before inserting payment rows that fired `trg_after_payment_insert`).
- **Duplicate `transaction_reference` in `payments`:** `1` pair (`BILL-202611-B203`, `amount_paid=42252.00`, receipts `RCP-2026-7216` & `RCP-2026-8289`).
- **Same `(bill_id, amount_paid)` appearing >1× in `payments`:** Same `1` pair (`RCP-2026-7216`, `RCP-2026-8289`).
- **Status vs. stored `paid_amount` mismatch:** `0` (statuses match the inflated `paid_amount` column).

### D. Existing `TEST` / `QA` / `INT` / `2027-01` Records (`40` Total)
- **`visitor_logs` (`7`):** `TEST-VIS-1795513538`, `TEST-VIS-1795513656`, `TEST-VIS-1795523926`, `VIS-QA-1795524594`, `VIS-QA-1795525682`, `VIS-QA-1795526035`, `VIS-QA-1795526364`.
- **`complaints` (`4`):** `CMP-QA-1795524594`, `CMP-QA-1795525685`, `CMP-QA-1795526035`, `CMP-QA-1795526370`.
- **`maintenance_bills` (`6`):** `BILL-INT-1795526423`, `BILL-QA-1795524585`, `BILL-QA-1795525666`, `BILL-QA-1795526026`, `BILL-QA-1795526347`, `BILL-TEST-DEBUG`.
- **`payments` (`8`):** `RCP-INT-DUP-1795526432`, `RCP-INT-FULL-1795526439`, `RCP-QA-F-1795526029`, `RCP-QA-F-1795526351`, `RCP-QA-P-1795526026`, `RCP-QA-P-1795526348`, `RCP-TEST-1795524735`, `RCP-TEST-1795525365`.
- **`amenity_bookings` (`4`):** `BK-QA-1795524596`, `BK-QA-1795525687`, `BK-QA-1795526037`, `BK-QA-1795526371`.
- **`2027-01` billing batch from `INT-06` (`11`):** `BILL-202701-A-101`, `BILL-202701-A-201`, `BILL-202701-A-302`, `BILL-202701-A-402`, `BILL-202701-A-501`, `BILL-202701-B-104`, `BILL-202701-B-203`, `BILL-202701-B-404`, `BILL-202701-C-102`, `BILL-202701-C-301`, `BILL-202701-D-202`.
- **`audit_transactions`:** `35` total (`PAYMENT_RECORDED`: `19`, `BILL_GENERATED`: `16`).

---

## 6. Recommended SQL Changes (**PROPOSED ONLY — NOT APPLIED**)

Review and test these statements in a staging branch or transaction before executing manually in Supabase SQL Editor.

```sql
-- 1. C-01: Enforce caller RLS on defaulters_dashboard_view (PostgreSQL 15)
ALTER VIEW public.defaulters_dashboard_view SET (security_invoker = true);

-- 2. C-03 & C-02: Tighten overly broad anon/authenticated grants
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon;
REVOKE ALL ON ALL ROUTINES IN SCHEMA public FROM anon;
REVOKE EXECUTE ON FUNCTION public.generate_monthly_maintenance_bills(DATE, NUMERIC, NUMERIC) FROM anon;
REVOKE EXECUTE ON FUNCTION public.generate_monthly_maintenance_bills(DATE, NUMERIC, NUMERIC) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.generate_monthly_maintenance_bills(DATE, NUMERIC, NUMERIC) TO authenticated, service_role;

-- 3. L-04: Return NULL instead of 'resident' when unauthenticated
CREATE OR REPLACE FUNCTION public.get_user_role()
RETURNS TEXT AS $$
BEGIN
    IF auth.uid() IS NULL THEN
        RETURN NULL;
    END IF;
    RETURN current_setting('request.jwt.claims', true)::jsonb->'app_metadata'->>'role';
END;
$$ LANGUAGE plpgsql STABLE;

-- 4. C-02: Add admin-only guard inside generate_monthly_maintenance_bills (keep existing body)
-- Add at top of BEGIN block:
-- IF COALESCE(public.get_user_role(), '') != 'admin' AND auth.role() != 'service_role' THEN
--     RAISE EXCEPTION 'Forbidden: admin role required to generate monthly bills' USING ERRCODE = '42501';
-- END IF;

-- 5. H-01: Remove forged audit insert policy (trigger is already SECURITY DEFINER)
DROP POLICY IF EXISTS audit_system_insert ON public.audit_transactions;

-- 6. M-01: Add RLS policies for maintenance_staff and staff_shifts
CREATE POLICY staff_admin_all ON public.maintenance_staff
  FOR ALL USING (public.get_user_role() = 'admin');
CREATE POLICY staff_authenticated_read ON public.maintenance_staff
  FOR SELECT USING (public.get_user_role() IN ('admin', 'security', 'staff'));

CREATE POLICY shifts_admin_all ON public.staff_shifts
  FOR ALL USING (public.get_user_role() = 'admin');
CREATE POLICY shifts_authenticated_read ON public.staff_shifts
  FOR SELECT USING (public.get_user_role() IN ('admin', 'security', 'staff'));

-- 7. H-02: Restrict staff access on complaints (no DELETE, read/update only assigned)
DROP POLICY IF EXISTS complaints_staff_read_update ON public.complaints;
CREATE POLICY complaints_staff_select ON public.complaints
  FOR SELECT USING (
    public.get_user_role() = 'staff'
    AND assigned_staff_id IN (
      SELECT id FROM public.maintenance_staff WHERE email = auth.jwt()->>'email'
    )
  );
CREATE POLICY complaints_staff_update ON public.complaints
  FOR UPDATE USING (
    public.get_user_role() = 'staff'
    AND assigned_staff_id IN (
      SELECT id FROM public.maintenance_staff WHERE email = auth.jwt()->>'email'
    )
  );

-- 8. M-02: Restrict blocks, flats, amenity_bookings reads to authenticated users
DROP POLICY IF EXISTS blocks_read_all ON public.blocks;
CREATE POLICY blocks_read_auth ON public.blocks
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS flats_read_all ON public.flats;
CREATE POLICY flats_read_auth ON public.flats
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS amenity_read_all ON public.amenity_bookings;
CREATE POLICY amenity_read_auth ON public.amenity_bookings
  FOR SELECT TO authenticated USING (true);

-- 9. M-06 & H-03: Add missing integrity constraints (ONLY AFTER cleaning duplicates!)
ALTER TABLE public.residents
  ADD CONSTRAINT residents_auth_user_id_fkey
  FOREIGN KEY (auth_user_id) REFERENCES auth.users(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_residents_auth_user_id
  ON public.residents(auth_user_id) WHERE auth_user_id IS NOT NULL;

ALTER TABLE public.maintenance_bills
  ADD CONSTRAINT uq_bills_flat_month UNIQUE (flat_id, billing_month);

-- 10. L-01: Recommended indexes for FK and query performance
CREATE INDEX IF NOT EXISTS idx_flats_block_id ON public.flats(block_id);
CREATE INDEX IF NOT EXISTS idx_residents_flat_id ON public.residents(flat_id);
CREATE INDEX IF NOT EXISTS idx_bills_flat_status_due ON public.maintenance_bills(flat_id, status, due_date);
CREATE INDEX IF NOT EXISTS idx_payments_bill_id ON public.payments(bill_id);
CREATE INDEX IF NOT EXISTS idx_complaints_assigned_status ON public.complaints(assigned_staff_id, status);
CREATE INDEX IF NOT EXISTS idx_visitors_flat_id ON public.visitor_logs(flat_id);
```

*(Also update `audit_and_update_bill_on_payment()` to assert `NEW.flat_id = v_bill.flat_id` and reject `v_new_paid > v_bill.total_amount`, add a `payment_status` column to `payments`, and change `supabase/seed.sql` so seeded bills start at `paid_amount = 0.00, status = 'UNPAID'` before payment inserts.)*

---

## 7. Manual Actions Required

1. **Rotate the previously exposed Supabase secret/service-role key** (Supabase Dashboard → Project Settings → API) and update `.env` / `.env.local` (still required from `P0_SECURITY_REMEDIATION_REPORT.md`).
2. **Back up the live database** before cleaning up data or applying SQL changes.
3. **Clean up live test & corrupted records:**
   - Remove the `40` `TEST`/`QA`/`INT`/`2027-01` records identified in Section 5D (after verifying none are intended for demo).
   - Remove the duplicate payment (`RCP-2026-8289` or confirm with user) on `BILL-202611-B203`.
   - Recalculate `maintenance_bills.paid_amount`, `maintenance_bills.status`, and `flats.current_arrears` from verified `payments` rows so the `7` seed-doubled bills (especially `A-402`) match actual payments.
4. **Apply the reviewed SQL security & constraint changes** from Section 6 in Supabase SQL Editor, then re-sync `supabase/schema.sql` and `supabase/setup_complete.sql` so there is a single source of truth.
5. **Review `/rpc/rls_auto_enable`** in Supabase Dashboard → Database → Functions and revoke public execute if unneeded.
6. **Link remaining `11` resident profiles** (or create dedicated Auth accounts per demo resident) and assign `flat_id` to the `1` resident with `NULL` `flat_id`.
7. **Fix remaining frontend gaps** in a separate approved pass: resolve `State.currentUserFlat` from the signed-in user's `residents` record (`H-05`), make frontend route guards fail-closed (`M-03`), and add password-reset UX (`M-08`).
