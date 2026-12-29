# Database Security Remediation Review — Aura Heights Residences

**Project Directory:** `C:\Users\akash\Downloads\DBMS`  
**Migration Prepared:** [`supabase/migrations/001_database_security_remediation.sql`](supabase/migrations/001_database_security_remediation.sql)  
**Source Audit:** [`SUPABASE_SECURITY_AUDIT_REPORT.md`](SUPABASE_SECURITY_AUDIT_REPORT.md)  
**Date:** 2026-12-22  
**Execution Status:** **PREPARED ONLY — NOT EXECUTED.** No live Supabase data, schema, records, or Auth users were modified.

---

## 1. Summary of Proposed Changes

| Audit ID | Severity | Object(s) | Change Summary | Legitimate Functionality Preserved |
|----------|----------|-----------|----------------|------------------------------------|
| **C-01** | Critical | `defaulters_dashboard_view` | `SET (security_invoker = true)`; revoke `anon` access; grant `SELECT` to `authenticated` & `service_role`. | Admins still view all overdue flats; residents see only their own flat's overdue data; `anon`, `security`, and `staff` see `0` rows. |
| **C-02** | Critical | `generate_monthly_maintenance_bills(DATE, NUMERIC, NUMERIC)` | Keep `SECURITY DEFINER`, harden `SET search_path = public, pg_temp`, add internal `admin` / `service_role` check (`SQLSTATE 42501`), add input validation, log `actor_uid`, revoke `EXECUTE` from `PUBLIC`/`anon`. | Admins and automated server jobs keep full billing functionality with exact same signature and return shape. |
| **C-03** | Critical | `public` schema tables, sequences, routines, default privileges | Revoke `GRANT ALL` from `PUBLIC`, `anon`, and `authenticated`; revoke future `ALTER DEFAULT PRIVILEGES`; grant explicit minimal privileges (`audit_transactions` is `SELECT`-only for `authenticated`). | All legitimate authenticated CRUD continues under RLS; `anon` loses direct database access. |
| **H-01** | High | `audit_transactions` | Drop `audit_system_insert` (`WITH CHECK (true)`); keep `audit_admin_only` (`SELECT` for `admin`). | Trigger (`audit_and_update_bill_on_payment`) and RPC (`generate_monthly_maintenance_bills`) still insert audit logs because both are `SECURITY DEFINER`. |
| **H-02** | High | `complaints` | Replace `complaints_staff_read_update` (`FOR ALL`) with scoped `SELECT` and `UPDATE` policies (`assigned_staff_id` matches caller's `maintenance_staff.email`, **no `INSERT`/`DELETE`**). Split `complaints_resident_own` into `SELECT` + `INSERT` (matching own `resident_id` and `flat_id`, **no `DELETE`**). | Admin retains full CRUD; staff can view/update their assigned tickets; residents can lodge and track their own tickets. |
| **H-04** | High | `audit_and_update_bill_on_payment()` | Add `NEW.flat_id = v_bill.flat_id` check, block payments on already-`PAID` bills, reject overpayments (`v_new_paid > v_bill.total_amount`), harden `SET search_path = public, pg_temp`, revoke direct RPC `EXECUTE` from `PUBLIC`/`anon`/`authenticated`. | Partial and full payments continue triggering status updates, arrears recalculation, and audit logging. Existing live rows are untouched. |
| **M-01** | Medium | `maintenance_staff`, `staff_shifts` | Add missing RLS policies: `admin` `FOR ALL`; `SELECT` for `admin`, `security`, and `staff`. | Fixes default-deny lockout for Admin, Security Guard shift roster, and Maintenance Staff schedule views. |
| **M-02** | Medium | `blocks`, `flats`, `amenity_bookings` | Replace `USING (true)` (exposed to `anon`) with `TO authenticated USING (true)` for `SELECT`; tighten `amenity_resident_insert` to verify `flat_id` matches caller's resident record. | Logged-in users still see blocks, flats, and booked amenity slots; `anon` sees nothing. |
| **L-01** | Low | 8 indexes across core tables | Add non-destructive `CREATE INDEX IF NOT EXISTS` statements for FKs and hot filters. | Improves RLS subquery and dashboard query performance without changing behavior. |
| **L-04** | Low | `get_user_role()` | Return `NULL` instead of `'resident'` when `auth.uid() IS NULL`; normalize `'maintenance'` → `'staff'`; revoke `EXECUTE` from `PUBLIC`/`anon`. | Prevents unauthenticated requests from impersonating `'resident'` role metadata. |

### Intentionally Deferred (Commented Out in Section 7 — Phase B)
These are **not** executed in `001` because they would fail on existing dirty live data or require policy approval:
- **`H-03`:** `UNIQUE (flat_id, billing_month)` on `maintenance_bills` — blocked until the `7` duplicate bills on `A-402 @ 2026-11-01` are cleaned up.
- **`M-06`:** `residents.auth_user_id` FK (`REFERENCES auth.users(id)`) and partial `UNIQUE INDEX` — ready once reviewed/backed up.
- **`H-04` / `L-02`:** `payments.status` enum column (`PENDING`/`VERIFIED`/`FAILED`) and unique partial index on `transaction_reference` — blocked until duplicate `transaction_reference = 'uh'` is resolved.
- **`M-05`:** `REVOKE EXECUTE ON FUNCTION public.rls_auto_enable()` — left commented out until you confirm whether Supabase platform automation relies on it.

---

## 2. Detailed Permission Change Rationale

| Grantee | Before (`setup_complete.sql`) | After (`001_database_security_remediation.sql`) | Why |
|---------|-------------------------------|-------------------------------------------------|-----|
| `PUBLIC` | Implicit `EXECUTE` on routines | Revoked on schema objects & default privileges | Prevents unintended unauthenticated RPC execution. |
| `anon` | `GRANT ALL` on all tables, sequences, routines + `USING (true)` on 3 tables + RLS bypass on `defaulters_dashboard_view` | **No** schema usage, **no** table/view/sequence/routine grants | App requires Supabase Auth login; public landing page does not query DB. |
| `authenticated` | `GRANT ALL` on all tables (including `audit_transactions`!), sequences, routines | Explicit table grants (`audit_transactions` is **`SELECT`-only**); `EXECUTE` only on `get_user_role()` and `generate_monthly_maintenance_bills()` (internally gated to `admin`) | Least privilege: even if an RLS policy were misconfigured later, `audit_transactions` cannot be forged and trigger functions cannot be called directly. |
| `service_role` | Full access | Full access (unchanged) | Preserves backend admin scripts, migrations, and Supabase Dashboard operations. |

---

## 3. Unresolved Assumptions (MUST Review Before Running)

1. **Staff Email Matching (`complaints_staff_select` / `complaints_staff_update`):**
   - `maintenance_staff` currently has **no `auth_user_id` column**. The proposed policy matches `LOWER(maintenance_staff.email) = LOWER(auth.jwt()->>'email')`.
   - **Action to verify:** Confirm that the live `staff` Auth user's email matches a row in `maintenance_staff.email`! If it uses a different test email (e.g., `test_staff@auraheights.com`), that user will see `0` assigned complaints until either:
     - (a) the email matches, **or**
     - (b) you add `maintenance_staff.auth_user_id UUID REFERENCES auth.users(id)` and link it.
   - **Also note:** `4/9` live complaints are currently `assigned_staff_id IS NULL`. Admins see and triage them; assigned staff see only their own.
2. **Resident Pre-Approval of Visitors (`visitor_logs`):**
   - Existing SQL gives `residents` **`SELECT` only** on `visitor_logs` (no `INSERT`). `001` preserves that exact policy.
   - **Question:** If residents should be allowed to pre-approve visitors directly from the Resident Portal (creating `PENDING` rows), add a dedicated `INSERT` policy (`WITH CHECK (status = 'PENDING' AND flat_id IN (...))`).
3. **Resident Viewing Technician Name on Complaints (`maintenance_staff`):**
   - `staff_ops_read` restricts `maintenance_staff` `SELECT` to `admin`, `security`, and `staff` (protecting staff phone/email from residents).
   - **Question:** If the Resident Portal needs to display an assigned technician's name, expose a minimal `public` view (name + trade role only, no phone/email) or handle in UI gracefully.
4. **Resident Paying Bills Directly vs. Admin Recording Payments (`payments`):**
   - Existing SQL restricts `payments` writes to `admin` only (`payments_admin_all`). `001` preserves that.
   - **Question:** If residents should eventually pay bills themselves, payments must go through a verified server/Edge Function payment gateway webhook (never letting residents directly `INSERT` arbitrary `"paid"` rows!).
5. **Security Guard Access to Resident Contact Details (`residents`):**
   - Existing SQL restricts `residents` `SELECT` to `admin` and self (`auth.uid() = auth_user_id`). `001` preserves that.
   - **Question:** If Gate Desk needs resident names/phone numbers for visitor verification, create a column-scoped lookup view or RPC for `security` role rather than exposing full `residents` table rows.
6. **Live Database Policy Drift:**
   - The live database may contain policies/grants applied outside `supabase/setup_complete.sql`. Run Section 8 pre-check queries **before** executing `001` so you know the exact live baseline (for example, whether `/rpc/rls_auto_enable` is an active event trigger).
7. **Frontend `H-05` Dependency:**
   - Even after `001` is applied, the Resident Portal UI still filters by hardcoded `'f104'` (`js/state.js:178`, `js/app.js:796`) until the separate frontend fix updates it to resolve `residents.flat_id` for the signed-in user.

---

## 4. Recommended Verification Plan (After Manual Execution)

1. **SQL Verification Queries (Read-Only):** Run Section 8.1–8.7 in [`001_database_security_remediation.sql`](supabase/migrations/001_database_security_remediation.sql) and verify:
   - `defaulters_dashboard_view` shows `reloptions = {security_invoker=true}`.
   - All `12` tables have `rowsecurity = true`.
   - Query `8.4` (`anon` table/view grants) returns **`0` rows**.
   - `audit_transactions` grants for `authenticated` contain **`SELECT` only**.
   - `generate_monthly_maintenance_bills` shows `anon_can_exec = false`, `auth_can_exec = true`, `is_security_definer = true`, and `config` includes `search_path=public, pg_temp`.
   - `audit_and_update_bill_on_payment` shows `anon_can_exec = false`, `auth_can_exec = false`.
2. **Negative `anon` Test (Read-Only GET):** Confirm `ANON GET` on `blocks`, `flats`, `amenity_bookings`, and `defaulters_dashboard_view` now returns **`HTTP 401`/`403`** (permission denied) instead of rows.
3. **Four-Role Authenticated Smoke Test (Non-Destructive First):**
   - `admin`: can read all tables, `defaulters_dashboard_view`, `audit_transactions`, `maintenance_staff`, `staff_shifts`.
   - `resident` (`A-402`): reads only own profile, flat `A-402` bills/payments/vehicles/visitors/complaints; `audit_transactions` returns `0` rows; `defaulters_dashboard_view` returns only `A-402` rows (if overdue); calling `generate_monthly_maintenance_bills` returns `42501` Forbidden.
   - `security`: reads `vehicles`, `visitor_logs`, `maintenance_staff`, `staff_shifts`; `maintenance_bills`, `payments`, and `defaulters_dashboard_view` return `0` rows.
   - `staff`: reads `maintenance_staff`, `staff_shifts`, and only assigned `complaints`; `maintenance_bills`, `payments`, and `defaulters_dashboard_view` return `0` rows; `DELETE` on `complaints` fails/affects `0` rows.
4. **Follow-Up Cleanup (Separate Approved Step):**
   - Back up live DB, delete `40` leftover `TEST`/`QA`/`INT`/`2027-01` rows, resolve duplicate `BILL-202611-B203` payment (`RCP-2026-7216` / `RCP-2026-8289`), recalculate the `7` seed-doubled bills (fixing `A-402` back to `PARTIAL` ₹2,975 due), and then uncomment/apply Section 7 (Phase B constraints).
   - Sync `supabase/schema.sql`, `supabase/setup_complete.sql`, and `supabase/seed.sql` (seed bills at `paid_amount = 0.00, status = 'UNPAID'`) so fresh installs match production.
