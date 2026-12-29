-- ============================================================================
-- AURA HEIGHTS RESIDENCES
-- Migration: 001_database_security_remediation.sql
-- Purpose: Remediate Critical & High-Priority RLS, Grants, View, and
--          SECURITY DEFINER Function findings from SUPABASE_SECURITY_AUDIT_REPORT.md
--
-- STATUS: PREPARED FOR REVIEW ONLY — DO NOT EXECUTE AUTOMATICALLY
--
-- SAFETY GUARANTEES:
--   - Does NOT execute DELETE, TRUNCATE, or modify existing live data rows.
--   - Does NOT create, delete, or alter Supabase Auth users or app_metadata.
--   - Constraints that fail against currently dirty live rows are kept
--     commented out in Section 7 (Phase B) until data cleanup is approved.
--   - Idempotent where supported (CREATE OR REPLACE, DROP IF EXISTS,
--     CREATE INDEX IF NOT EXISTS).
--
-- RECOMMENDED EXECUTION:
--   1. Take a full Supabase database backup / snapshot first.
--   2. Inspect live policies & grants with Section 8 pre-check queries.
--   3. Execute in Supabase SQL Editor inside a transaction (BEGIN; ... COMMIT;)
--      after reviewing all unresolved assumptions in DATABASE_SECURITY_REVIEW.md.
-- ============================================================================

-- ============================================================================
-- SECTION 1: HARDEN ROLE HELPER FUNCTION (Audit ID: L-04)
-- ============================================================================
-- Previously returned 'resident' when JWT claims were missing/empty (including
-- unauthenticated anon calls). Now returns NULL when unauthenticated, and reads
-- strictly from trusted server-controlled app_metadata.role.

CREATE OR REPLACE FUNCTION public.get_user_role()
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_claims JSONB;
    v_role TEXT;
BEGIN
    IF auth.uid() IS NULL THEN
        RETURN NULL;
    END IF;

    v_claims := NULLIF(current_setting('request.jwt.claims', true), '')::jsonb;
    IF v_claims IS NULL THEN
        RETURN NULL;
    END IF;

    v_role := NULLIF(LOWER(TRIM(v_claims->'app_metadata'->>'role')), '');
    IF v_role = 'maintenance' THEN
        v_role := 'staff';
    END IF;

    RETURN v_role;
END;
$$;

REVOKE ALL ON FUNCTION public.get_user_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_user_role() TO authenticated, service_role;


-- ============================================================================
-- SECTION 2: HARDEN defaulters_dashboard_view (Audit ID: C-01)
-- ============================================================================
-- PostgreSQL 15 defaults views to view-owner permissions, bypassing RLS on
-- maintenance_bills and residents. Setting security_invoker = true ensures the
-- caller's RLS policies apply (anon sees 0 rows; resident sees only their flat;
-- security/staff see 0 rows; admin sees all overdue flats).

ALTER VIEW public.defaulters_dashboard_view SET (security_invoker = true);

REVOKE ALL ON TABLE public.defaulters_dashboard_view FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.defaulters_dashboard_view TO authenticated, service_role;


-- ============================================================================
-- SECTION 3: LEAST-PRIVILEGE GRANTS (Audit ID: C-03)
-- ============================================================================
-- Removes the excessive GRANT ALL ON ALL TABLES/SEQUENCES/ROUTINES TO anon
-- and authenticated introduced in setup_complete.sql:596-604.
-- Note: RLS remains the row-level enforcement boundary for authenticated users.

-- 3.1 Strip all default/public/anon privileges in schema public
REVOKE ALL ON SCHEMA public FROM anon;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon;
REVOKE ALL ON ALL ROUTINES IN SCHEMA public FROM PUBLIC, anon;

-- 3.2 Strip broad ALL grants from authenticated before re-granting least privilege
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM authenticated;
REVOKE ALL ON ALL ROUTINES IN SCHEMA public FROM authenticated;

-- 3.3 Stop future objects from automatically granting ALL to anon/authenticated
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON ROUTINES FROM PUBLIC, anon, authenticated;

-- 3.4 Schema usage (service_role retains full admin access)
GRANT USAGE ON SCHEMA public TO authenticated, service_role;

-- 3.5 Explicit table privileges for authenticated (every row still gated by RLS)
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.blocks TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.flats TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.residents TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.vehicles TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.maintenance_bills TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.payments TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.maintenance_staff TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.staff_shifts TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.complaints TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.visitor_logs TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.amenity_bookings TO authenticated;

-- audit_transactions is strictly immutable/read-only for authenticated admins;
-- only SECURITY DEFINER triggers/functions write audit rows.
GRANT SELECT ON TABLE public.audit_transactions TO authenticated;

-- Sequences (if any exist now or are added later)
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated, service_role;

-- Explicit routine grants are applied in Sections 1 & 4 below.


-- ============================================================================
-- SECTION 4: HARDEN SECURITY DEFINER FUNCTIONS (Audit IDs: C-02, H-04)
-- ============================================================================

-- 4.1 Monthly billing stored procedure: enforce admin/service_role check +
--     input validation + hardened search_path while preserving signature/logic.
CREATE OR REPLACE FUNCTION public.generate_monthly_maintenance_bills(
    p_billing_month DATE,
    p_rate_per_sqft NUMERIC DEFAULT 3.50,
    p_utility_charge NUMERIC DEFAULT 1200.00
)
RETURNS TABLE (
    generated_count INT,
    total_billed NUMERIC(12,2),
    total_arrears_carried NUMERIC(12,2)
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    r_flat RECORD;
    v_base_charge NUMERIC(10,2);
    v_arrears NUMERIC(10,2);
    v_total_amount NUMERIC(10,2);
    v_bill_num VARCHAR(50);
    v_due_date DATE;
    v_gen_count INT := 0;
    v_total_amt NUMERIC(12,2) := 0;
    v_total_arr NUMERIC(12,2) := 0;
    v_resident_id UUID;
BEGIN
    -- Explicit authorization guard (defense in depth alongside EXECUTE grants)
    IF COALESCE(auth.role(), '') != 'service_role'
       AND COALESCE(public.get_user_role(), '') != 'admin' THEN
        RAISE EXCEPTION 'Forbidden: admin role required to generate monthly maintenance bills'
            USING ERRCODE = '42501';
    END IF;

    -- Input validation
    IF p_billing_month IS NULL THEN
        RAISE EXCEPTION 'p_billing_month cannot be NULL' USING ERRCODE = '22004';
    END IF;
    IF p_rate_per_sqft IS NULL OR p_rate_per_sqft < 0 THEN
        RAISE EXCEPTION 'p_rate_per_sqft must be >= 0' USING ERRCODE = '22023';
    END IF;
    IF p_utility_charge IS NULL OR p_utility_charge < 0 THEN
        RAISE EXCEPTION 'p_utility_charge must be >= 0' USING ERRCODE = '22023';
    END IF;

    v_due_date := (p_billing_month + INTERVAL '15 days')::DATE;

    FOR r_flat IN
        SELECT f.id, f.flat_number, f.square_footage, b.block_code
        FROM public.flats f
        JOIN public.blocks b ON f.block_id = b.id
        WHERE f.occupancy_status != 'VACANT'
    LOOP
        -- Check if bill already exists for this flat and month (idempotency)
        IF NOT EXISTS (
            SELECT 1 FROM public.maintenance_bills
            WHERE flat_id = r_flat.id AND billing_month = p_billing_month
        ) THEN
            v_base_charge := ROUND(r_flat.square_footage * p_rate_per_sqft, 2);

            SELECT COALESCE(SUM(total_amount - paid_amount), 0)
            INTO v_arrears
            FROM public.maintenance_bills
            WHERE flat_id = r_flat.id
              AND billing_month < p_billing_month
              AND status != 'PAID';

            v_total_amount := v_base_charge + p_utility_charge + v_arrears;

            SELECT id INTO v_resident_id
            FROM public.residents
            WHERE flat_id = r_flat.id
            LIMIT 1;

            v_bill_num := 'BILL-' || TO_CHAR(p_billing_month, 'YYYYMM') || '-' || REPLACE(r_flat.flat_number, ' ', '');

            INSERT INTO public.maintenance_bills (
                bill_number,
                flat_id,
                resident_id,
                billing_month,
                base_charge,
                utility_sinking_fund,
                arrears_amount,
                total_amount,
                paid_amount,
                due_date,
                status
            ) VALUES (
                v_bill_num,
                r_flat.id,
                v_resident_id,
                p_billing_month,
                v_base_charge,
                p_utility_charge,
                v_arrears,
                v_total_amount,
                0.00,
                v_due_date,
                'UNPAID'
            );

            v_gen_count := v_gen_count + 1;
            v_total_amt := v_total_amt + v_total_amount;
            v_total_arr := v_total_arr + v_arrears;
        END IF;
    END LOOP;

    -- Immutable audit log of batch execution
    INSERT INTO public.audit_transactions (
        event_type,
        table_name,
        record_id,
        performed_by,
        details
    ) VALUES (
        'BILL_GENERATED',
        'maintenance_bills',
        uuid_generate_v4(),
        'generate_monthly_maintenance_bills',
        jsonb_build_object(
            'billing_month', p_billing_month,
            'rate_per_sqft', p_rate_per_sqft,
            'utility_charge', p_utility_charge,
            'bills_created', v_gen_count,
            'total_amount_billed', v_total_amt,
            'arrears_carried_over', v_total_arr,
            'actor_uid', auth.uid(),
            'generated_at', NOW()
        )
    );

    RETURN QUERY SELECT v_gen_count, v_total_amt, v_total_arr;
END;
$$;

REVOKE ALL ON FUNCTION public.generate_monthly_maintenance_bills(DATE, NUMERIC, NUMERIC) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.generate_monthly_maintenance_bills(DATE, NUMERIC, NUMERIC) TO authenticated, service_role;


-- 4.2 Payment trigger function: enforce flat_id consistency, prevent double-paying
--     already PAID bills, and reject overpayments on NEW inserts (existing rows untouched).
--     NOTE: Trigger functions should not be directly callable via PostgREST RPC.
CREATE OR REPLACE FUNCTION public.audit_and_update_bill_on_payment()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_bill RECORD;
    v_new_paid NUMERIC(10,2);
    v_old_status public.bill_status;
    v_new_status public.bill_status;
    v_pending_balance NUMERIC(10,2);
BEGIN
    SELECT * INTO v_bill
    FROM public.maintenance_bills
    WHERE id = NEW.bill_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Target maintenance bill not found: %', NEW.bill_id
            USING ERRCODE = '23503';
    END IF;

    -- Consistency check: payment flat_id must match targeted bill flat_id
    IF NEW.flat_id IS DISTINCT FROM v_bill.flat_id THEN
        RAISE EXCEPTION 'Payment flat_id (%) does not match bill flat_id (%)',
            NEW.flat_id, v_bill.flat_id
            USING ERRCODE = '22000';
    END IF;

    -- Prevent duplicate settlement of an already PAID bill
    IF v_bill.status = 'PAID' THEN
        RAISE EXCEPTION 'Bill % is already fully settled (PAID)', v_bill.bill_number
            USING ERRCODE = '22000';
    END IF;

    v_old_status := v_bill.status;
    v_new_paid := COALESCE(v_bill.paid_amount, 0) + NEW.amount_paid;

    -- Overpayment guard (prevents exceeding total bill amount on future inserts)
    IF v_new_paid > v_bill.total_amount THEN
        RAISE EXCEPTION 'Payment of % exceeds remaining balance % on bill %',
            NEW.amount_paid,
            GREATEST(0, v_bill.total_amount - COALESCE(v_bill.paid_amount, 0)),
            v_bill.bill_number
            USING ERRCODE = '22003';
    END IF;

    v_pending_balance := v_bill.total_amount - v_new_paid;

    IF v_pending_balance <= 0 THEN
        v_new_status := 'PAID';
    ELSIF v_new_paid > 0 THEN
        v_new_status := 'PARTIAL';
    ELSE
        v_new_status := 'UNPAID';
    END IF;

    UPDATE public.maintenance_bills
    SET paid_amount = v_new_paid,
        status = v_new_status
    WHERE id = NEW.bill_id;

    UPDATE public.flats
    SET current_arrears = GREATEST(0, (
        SELECT COALESCE(SUM(total_amount - paid_amount), 0)
        FROM public.maintenance_bills
        WHERE flat_id = NEW.flat_id AND status != 'PAID'
    ))
    WHERE id = NEW.flat_id;

    INSERT INTO public.audit_transactions (
        event_type,
        table_name,
        record_id,
        performed_by,
        details
    ) VALUES (
        'PAYMENT_RECORDED',
        'payments',
        NEW.id,
        'trg_after_payment_insert',
        jsonb_build_object(
            'receipt_number', NEW.receipt_number,
            'bill_id', NEW.bill_id,
            'amount_paid', NEW.amount_paid,
            'payment_method', NEW.payment_method,
            'old_status', v_old_status,
            'new_status', v_new_status,
            'total_amount', v_bill.total_amount,
            'new_total_paid', v_new_paid,
            'remaining_balance', GREATEST(0, v_pending_balance),
            'transaction_reference', NEW.transaction_reference,
            'actor_uid', auth.uid(),
            'timestamp', NOW()
        )
    );

    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.audit_and_update_bill_on_payment() FROM PUBLIC, anon, authenticated;

-- 4.3 Review /rpc/rls_auto_enable (Audit ID: M-05)
-- Uncomment ONLY after verifying via Section 8 whether rls_auto_enable is a
-- Supabase event-trigger helper that should not be callable over Data API:
-- REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated;


-- ============================================================================
-- SECTION 5: ROW LEVEL SECURITY POLICIES (Audit IDs: H-01, H-02, M-01, M-02)
-- ============================================================================

-- Re-assert RLS is enabled on every public table
ALTER TABLE public.blocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.flats ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.residents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.maintenance_bills ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.maintenance_staff ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_shifts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.complaints ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.visitor_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.amenity_bookings ENABLE ROW LEVEL SECURITY;

-- 5.1 blocks (M-02: authenticated read only; admin full access)
DROP POLICY IF EXISTS blocks_read_all ON public.blocks;
DROP POLICY IF EXISTS blocks_read_auth ON public.blocks;
DROP POLICY IF EXISTS blocks_admin_all ON public.blocks;
CREATE POLICY blocks_read_auth ON public.blocks
    FOR SELECT TO authenticated
    USING (true);
CREATE POLICY blocks_admin_all ON public.blocks
    FOR ALL TO authenticated
    USING (public.get_user_role() = 'admin')
    WITH CHECK (public.get_user_role() = 'admin');

-- 5.2 flats (M-02: authenticated read only; admin full access)
DROP POLICY IF EXISTS flats_read_all ON public.flats;
DROP POLICY IF EXISTS flats_read_auth ON public.flats;
DROP POLICY IF EXISTS flats_admin_all ON public.flats;
CREATE POLICY flats_read_auth ON public.flats
    FOR SELECT TO authenticated
    USING (true);
CREATE POLICY flats_admin_all ON public.flats
    FOR ALL TO authenticated
    USING (public.get_user_role() = 'admin')
    WITH CHECK (public.get_user_role() = 'admin');

-- 5.3 residents (admin full; resident reads own record only)
DROP POLICY IF EXISTS residents_admin_all ON public.residents;
DROP POLICY IF EXISTS residents_self_read ON public.residents;
CREATE POLICY residents_admin_all ON public.residents
    FOR ALL TO authenticated
    USING (public.get_user_role() = 'admin')
    WITH CHECK (public.get_user_role() = 'admin');
CREATE POLICY residents_self_read ON public.residents
    FOR SELECT TO authenticated
    USING (auth.uid() = auth_user_id);

-- 5.4 vehicles (admin full; security reads all; resident reads own)
DROP POLICY IF EXISTS vehicles_admin_security_read ON public.vehicles;
DROP POLICY IF EXISTS vehicles_admin_all ON public.vehicles;
DROP POLICY IF EXISTS vehicles_resident_read ON public.vehicles;
CREATE POLICY vehicles_admin_all ON public.vehicles
    FOR ALL TO authenticated
    USING (public.get_user_role() = 'admin')
    WITH CHECK (public.get_user_role() = 'admin');
CREATE POLICY vehicles_admin_security_read ON public.vehicles
    FOR SELECT TO authenticated
    USING (public.get_user_role() IN ('admin', 'security'));
CREATE POLICY vehicles_resident_read ON public.vehicles
    FOR SELECT TO authenticated
    USING (
        resident_id IN (
            SELECT id FROM public.residents WHERE auth_user_id = auth.uid()
        )
    );

-- 5.5 maintenance_bills (admin full; resident reads own flat's bills; no access for security/staff)
DROP POLICY IF EXISTS bills_admin_all ON public.maintenance_bills;
DROP POLICY IF EXISTS bills_resident_read ON public.maintenance_bills;
CREATE POLICY bills_admin_all ON public.maintenance_bills
    FOR ALL TO authenticated
    USING (public.get_user_role() = 'admin')
    WITH CHECK (public.get_user_role() = 'admin');
CREATE POLICY bills_resident_read ON public.maintenance_bills
    FOR SELECT TO authenticated
    USING (
        flat_id IN (
            SELECT flat_id FROM public.residents
            WHERE auth_user_id = auth.uid() AND flat_id IS NOT NULL
        )
    );

-- 5.6 payments (admin full; resident reads own payments; no access for security/staff)
DROP POLICY IF EXISTS payments_admin_all ON public.payments;
DROP POLICY IF EXISTS payments_resident_read ON public.payments;
CREATE POLICY payments_admin_all ON public.payments
    FOR ALL TO authenticated
    USING (public.get_user_role() = 'admin')
    WITH CHECK (public.get_user_role() = 'admin');
CREATE POLICY payments_resident_read ON public.payments
    FOR SELECT TO authenticated
    USING (
        resident_id IN (
            SELECT id FROM public.residents WHERE auth_user_id = auth.uid()
        )
    );

-- 5.7 audit_transactions (H-01: remove forged INSERT WITH CHECK (true); admin SELECT only)
DROP POLICY IF EXISTS audit_system_insert ON public.audit_transactions;
DROP POLICY IF EXISTS audit_admin_only ON public.audit_transactions;
CREATE POLICY audit_admin_only ON public.audit_transactions
    FOR SELECT TO authenticated
    USING (public.get_user_role() = 'admin');

-- 5.8 maintenance_staff (M-01: add missing policies — admin full; security & staff read)
DROP POLICY IF EXISTS staff_admin_all ON public.maintenance_staff;
DROP POLICY IF EXISTS staff_ops_read ON public.maintenance_staff;
CREATE POLICY staff_admin_all ON public.maintenance_staff
    FOR ALL TO authenticated
    USING (public.get_user_role() = 'admin')
    WITH CHECK (public.get_user_role() = 'admin');
CREATE POLICY staff_ops_read ON public.maintenance_staff
    FOR SELECT TO authenticated
    USING (public.get_user_role() IN ('admin', 'security', 'staff'));

-- 5.9 staff_shifts (M-01: add missing policies — admin full; security & staff read)
DROP POLICY IF EXISTS shifts_admin_all ON public.staff_shifts;
DROP POLICY IF EXISTS shifts_ops_read ON public.staff_shifts;
CREATE POLICY shifts_admin_all ON public.staff_shifts
    FOR ALL TO authenticated
    USING (public.get_user_role() = 'admin')
    WITH CHECK (public.get_user_role() = 'admin');
CREATE POLICY shifts_ops_read ON public.staff_shifts
    FOR SELECT TO authenticated
    USING (public.get_user_role() IN ('admin', 'security', 'staff'));

-- 5.10 complaints (H-02: restrict staff to SELECT/UPDATE assigned tickets only — no DELETE/INSERT;
--      restrict residents to SELECT/INSERT own tickets — no arbitrary DELETE/reassignment)
--      ASSUMPTION: staff Auth user email matches maintenance_staff.email (lower-cased).
--      See DATABASE_SECURITY_REVIEW.md for recommended auth_user_id column upgrade.
DROP POLICY IF EXISTS complaints_admin_all ON public.complaints;
DROP POLICY IF EXISTS complaints_staff_read_update ON public.complaints;
DROP POLICY IF EXISTS complaints_staff_select ON public.complaints;
DROP POLICY IF EXISTS complaints_staff_update ON public.complaints;
DROP POLICY IF EXISTS complaints_resident_own ON public.complaints;
DROP POLICY IF EXISTS complaints_resident_select ON public.complaints;
DROP POLICY IF EXISTS complaints_resident_insert ON public.complaints;

CREATE POLICY complaints_admin_all ON public.complaints
    FOR ALL TO authenticated
    USING (public.get_user_role() = 'admin')
    WITH CHECK (public.get_user_role() = 'admin');

CREATE POLICY complaints_staff_select ON public.complaints
    FOR SELECT TO authenticated
    USING (
        public.get_user_role() = 'staff'
        AND assigned_staff_id IN (
            SELECT id FROM public.maintenance_staff
            WHERE LOWER(email) = LOWER(COALESCE(auth.jwt()->>'email', ''))
        )
    );

CREATE POLICY complaints_staff_update ON public.complaints
    FOR UPDATE TO authenticated
    USING (
        public.get_user_role() = 'staff'
        AND assigned_staff_id IN (
            SELECT id FROM public.maintenance_staff
            WHERE LOWER(email) = LOWER(COALESCE(auth.jwt()->>'email', ''))
        )
    )
    WITH CHECK (
        public.get_user_role() = 'staff'
        AND assigned_staff_id IN (
            SELECT id FROM public.maintenance_staff
            WHERE LOWER(email) = LOWER(COALESCE(auth.jwt()->>'email', ''))
        )
    );

CREATE POLICY complaints_resident_select ON public.complaints
    FOR SELECT TO authenticated
    USING (
        resident_id IN (
            SELECT id FROM public.residents WHERE auth_user_id = auth.uid()
        )
    );

CREATE POLICY complaints_resident_insert ON public.complaints
    FOR INSERT TO authenticated
    WITH CHECK (
        resident_id IN (
            SELECT id FROM public.residents
            WHERE auth_user_id = auth.uid()
              AND flat_id = complaints.flat_id
        )
    );

-- 5.11 visitor_logs (admin & security manage; resident reads own flat's visitors)
--      NOTE: Resident pre-approval INSERT is NOT granted in the existing schema;
--      see unresolved assumption in DATABASE_SECURITY_REVIEW.md.
DROP POLICY IF EXISTS visitor_admin_security ON public.visitor_logs;
DROP POLICY IF EXISTS visitor_resident_view ON public.visitor_logs;
CREATE POLICY visitor_admin_security ON public.visitor_logs
    FOR ALL TO authenticated
    USING (public.get_user_role() IN ('admin', 'security'))
    WITH CHECK (public.get_user_role() IN ('admin', 'security'));
CREATE POLICY visitor_resident_view ON public.visitor_logs
    FOR SELECT TO authenticated
    USING (
        flat_id IN (
            SELECT flat_id FROM public.residents
            WHERE auth_user_id = auth.uid() AND flat_id IS NOT NULL
        )
    );

-- 5.12 amenity_bookings (M-02: authenticated read slot availability; resident inserts own; admin full)
DROP POLICY IF EXISTS amenity_read_all ON public.amenity_bookings;
DROP POLICY IF EXISTS amenity_read_auth ON public.amenity_bookings;
DROP POLICY IF EXISTS amenity_resident_insert ON public.amenity_bookings;
DROP POLICY IF EXISTS amenity_admin_all ON public.amenity_bookings;
CREATE POLICY amenity_read_auth ON public.amenity_bookings
    FOR SELECT TO authenticated
    USING (true);
CREATE POLICY amenity_resident_insert ON public.amenity_bookings
    FOR INSERT TO authenticated
    WITH CHECK (
        public.get_user_role() = 'admin'
        OR resident_id IN (
            SELECT id FROM public.residents
            WHERE auth_user_id = auth.uid()
              AND flat_id = amenity_bookings.flat_id
        )
    );
CREATE POLICY amenity_admin_all ON public.amenity_bookings
    FOR ALL TO authenticated
    USING (public.get_user_role() = 'admin')
    WITH CHECK (public.get_user_role() = 'admin');


-- ============================================================================
-- SECTION 6: NON-DESTRUCTIVE PERFORMANCE INDEXES (Audit ID: L-01)
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_flats_block_id ON public.flats(block_id);
CREATE INDEX IF NOT EXISTS idx_residents_flat_id ON public.residents(flat_id);
CREATE INDEX IF NOT EXISTS idx_residents_auth_user_id ON public.residents(auth_user_id) WHERE auth_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_bills_flat_status_due ON public.maintenance_bills(flat_id, status, due_date);
CREATE INDEX IF NOT EXISTS idx_payments_bill_id ON public.payments(bill_id);
CREATE INDEX IF NOT EXISTS idx_complaints_assigned_status ON public.complaints(assigned_staff_id, status);
CREATE INDEX IF NOT EXISTS idx_visitors_flat_id ON public.visitor_logs(flat_id);
CREATE INDEX IF NOT EXISTS idx_bookings_flat_date ON public.amenity_bookings(flat_id, booking_date);


-- ============================================================================
-- SECTION 7: DEFERRED PHASE B CONSTRAINTS (COMMENTED OUT — DO NOT RUN YET!)
-- ============================================================================
-- Run these ONLY AFTER reviewing and cleaning up the duplicate bills,
-- overpaid bills, and test records listed in SUPABASE_SECURITY_AUDIT_REPORT.md.
--
-- -- 7.1 Audit ID H-03: Enforce one bill per flat per billing month
-- -- Pre-check (must return 0 rows):
-- --   SELECT flat_id, billing_month, COUNT(*) FROM public.maintenance_bills
-- --   GROUP BY flat_id, billing_month HAVING COUNT(*) > 1;
-- ALTER TABLE public.maintenance_bills
--     ADD CONSTRAINT uq_bills_flat_month UNIQUE (flat_id, billing_month);
--
-- -- 7.2 Audit ID M-06: Link residents.auth_user_id to auth.users with uniqueness
-- -- Pre-check (must return 0 rows):
-- --   SELECT auth_user_id, COUNT(*) FROM public.residents
-- --   WHERE auth_user_id IS NOT NULL GROUP BY auth_user_id HAVING COUNT(*) > 1;
-- ALTER TABLE public.residents
--     ADD CONSTRAINT residents_auth_user_id_fkey
--     FOREIGN KEY (auth_user_id) REFERENCES auth.users(id) ON DELETE SET NULL;
-- CREATE UNIQUE INDEX IF NOT EXISTS uq_residents_auth_user_id
--     ON public.residents(auth_user_id) WHERE auth_user_id IS NOT NULL;
--
-- -- 7.3 Audit ID H-04 / L-02: Optional payment verification status & unique txn ref
-- -- CREATE TYPE public.payment_status AS ENUM ('PENDING', 'VERIFIED', 'FAILED');
-- -- ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS status public.payment_status NOT NULL DEFAULT 'VERIFIED';
-- -- CREATE UNIQUE INDEX IF NOT EXISTS uq_payments_txn_ref
-- --     ON public.payments(transaction_reference) WHERE transaction_reference IS NOT NULL;


-- ============================================================================
-- SECTION 8: READ-ONLY VERIFICATION QUERIES (Safe to run before & after)
-- ============================================================================

-- 8.1 Confirm defaulters_dashboard_view has security_invoker = true
-- SELECT c.relname AS view_name, c.reloptions
-- FROM pg_class c
-- JOIN pg_namespace n ON n.oid = c.relnamespace
-- WHERE n.nspname = 'public' AND c.relname = 'defaulters_dashboard_view';

-- 8.2 Confirm RLS is enabled on all 12 public tables
-- SELECT tablename, rowsecurity
-- FROM pg_tables
-- WHERE schemaname = 'public'
-- ORDER BY tablename;

-- 8.3 Inspect all active RLS policies
-- SELECT tablename, policyname, roles, cmd, qual, with_check
-- FROM pg_policies
-- WHERE schemaname = 'public'
-- ORDER BY tablename, policyname;

-- 8.4 Confirm anon has ZERO table/view privileges in public schema (must return 0 rows)
-- SELECT table_name, privilege_type
-- FROM information_schema.role_table_grants
-- WHERE table_schema = 'public' AND grantee = 'anon'
-- ORDER BY table_name, privilege_type;

-- 8.5 Confirm routine execute privileges & SECURITY DEFINER search_path
-- SELECT p.proname,
--        pg_get_function_identity_arguments(p.oid) AS args,
--        p.prosecdef AS is_security_definer,
--        p.proconfig AS config,
--        has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_can_exec,
--        has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_can_exec
-- FROM pg_proc p
-- JOIN pg_namespace n ON n.oid = p.pronamespace
-- WHERE n.nspname = 'public'
-- ORDER BY p.proname;

-- 8.6 Confirm audit_transactions is SELECT-only for authenticated (no INSERT/UPDATE/DELETE)
-- SELECT grantee, privilege_type
-- FROM information_schema.role_table_grants
-- WHERE table_schema = 'public'
--   AND table_name = 'audit_transactions'
--   AND grantee IN ('anon', 'authenticated')
-- ORDER BY grantee, privilege_type;

-- 8.7 Pre-check duplicates before ever enabling Phase B (Section 7.1)
-- SELECT f.flat_number, mb.billing_month, COUNT(*) AS cnt, ARRAY_AGG(mb.bill_number ORDER BY mb.bill_number) AS bills
-- FROM public.maintenance_bills mb
-- JOIN public.flats f ON f.id = mb.flat_id
-- GROUP BY f.flat_number, mb.billing_month
-- HAVING COUNT(*) > 1;
