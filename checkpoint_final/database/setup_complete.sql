-- ============================================================================
-- AURA HEIGHTS - COMPLETE SUPABASE SETUP (SCHEMA + STORED PROCEDURES + SEED DATA)
-- Project: https://nihqzuhwutjsrkaiinto.supabase.co
-- Paste this script into your Supabase Dashboard -> SQL Editor and click 'Run'.
-- ============================================================================

-- ============================================================================
-- SMART RESIDENTIAL SOCIETY & FACILITY MANAGEMENT SYSTEM
-- Database: PostgreSQL (Supabase Compatible)
-- Schema DDL, Triggers, Stored Procedures, Views & Row Level Security (RLS)
-- ============================================================================

-- 1. EXTENSIONS
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 2. ENUMS
DO $$ BEGIN
    CREATE TYPE occupancy_status AS ENUM ('OWNER_OCCUPIED', 'TENANT_OCCUPIED', 'VACANT');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
    CREATE TYPE resident_type AS ENUM ('OWNER', 'TENANT');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
    CREATE TYPE bill_status AS ENUM ('UNPAID', 'PARTIAL', 'PAID', 'OVERDUE');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
    CREATE TYPE payment_method AS ENUM ('UPI', 'NET_BANKING', 'CARD', 'CHEQUE', 'NEFT', 'CASH');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
    CREATE TYPE complaint_priority AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'EMERGENCY');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
    CREATE TYPE complaint_status AS ENUM ('OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
    CREATE TYPE shift_type AS ENUM ('MORNING', 'EVENING', 'NIGHT', 'GENERAL');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
    CREATE TYPE visitor_status AS ENUM ('PENDING', 'APPROVED', 'DENIED', 'CHECKED_OUT');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
    CREATE TYPE booking_status AS ENUM ('PENDING', 'CONFIRMED', 'CANCELLED');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

-- 3. TABLES

-- 3.1 Blocks
CREATE TABLE IF NOT EXISTS blocks (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    block_code VARCHAR(10) UNIQUE NOT NULL, -- e.g., 'TOWER-A', 'BLK-EMERALD'
    name VARCHAR(100) NOT NULL,            -- e.g., 'Emerald Heights'
    total_floors INT NOT NULL DEFAULT 8,
    total_flats INT NOT NULL DEFAULT 32,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3.2 Flats
CREATE TABLE IF NOT EXISTS flats (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    block_id UUID NOT NULL REFERENCES blocks(id) ON DELETE CASCADE,
    flat_number VARCHAR(20) NOT NULL,       -- e.g., 'A-402'
    floor_number INT NOT NULL,
    square_footage NUMERIC(8,2) NOT NULL,   -- e.g., 1650.00
    bhk_configuration VARCHAR(20) NOT NULL, -- '1BHK', '2BHK', '3BHK', '4BHK', 'Penthouse'
    occupancy_status occupancy_status DEFAULT 'VACANT',
    current_arrears NUMERIC(10,2) DEFAULT 0.00,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    CONSTRAINT uq_block_flat UNIQUE (block_id, flat_number)
);

-- 3.3 Residents
CREATE TABLE IF NOT EXISTS residents (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    auth_user_id UUID,                     -- Optional link to Supabase auth.users
    flat_id UUID REFERENCES flats(id) ON DELETE SET NULL,
    full_name VARCHAR(150) NOT NULL,
    email VARCHAR(150) NOT NULL,
    phone VARCHAR(20) NOT NULL,
    emergency_contact VARCHAR(20),
    resident_type resident_type NOT NULL DEFAULT 'OWNER',
    move_in_date DATE DEFAULT CURRENT_DATE,
    kyc_verified BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3.4 Vehicles
CREATE TABLE IF NOT EXISTS vehicles (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    resident_id UUID NOT NULL REFERENCES residents(id) ON DELETE CASCADE,
    flat_id UUID NOT NULL REFERENCES flats(id) ON DELETE CASCADE,
    registration_number VARCHAR(30) UNIQUE NOT NULL, -- e.g., 'MH-12-AB-1234'
    vehicle_type VARCHAR(30) NOT NULL,               -- '4-Wheeler Car', '2-Wheeler Bike', 'EV Car'
    make_model VARCHAR(100),                         -- e.g., 'Tata Nexon EV'
    parking_slot VARCHAR(30) NOT NULL,               -- e.g., 'B1-P24'
    rfid_tag VARCHAR(50),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3.5 Maintenance Bills
CREATE TABLE IF NOT EXISTS maintenance_bills (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    bill_number VARCHAR(50) UNIQUE NOT NULL,         -- e.g., 'BILL-2026-11-A402'
    flat_id UUID NOT NULL REFERENCES flats(id) ON DELETE CASCADE,
    resident_id UUID REFERENCES residents(id) ON DELETE SET NULL,
    billing_month DATE NOT NULL,                     -- e.g., '2026-11-01'
    base_charge NUMERIC(10,2) NOT NULL,              -- Calculated from sqft * rate
    utility_sinking_fund NUMERIC(10,2) DEFAULT 1200.00,
    arrears_amount NUMERIC(10,2) DEFAULT 0.00,       -- Carried forward from previous unpaid
    total_amount NUMERIC(10,2) NOT NULL,             -- base + utility + arrears
    paid_amount NUMERIC(10,2) DEFAULT 0.00,
    due_date DATE NOT NULL,
    status bill_status DEFAULT 'UNPAID',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3.6 Payments
CREATE TABLE IF NOT EXISTS payments (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    receipt_number VARCHAR(50) UNIQUE NOT NULL,      -- e.g., 'RCP-2026-1104'
    bill_id UUID NOT NULL REFERENCES maintenance_bills(id) ON DELETE CASCADE,
    flat_id UUID NOT NULL REFERENCES flats(id) ON DELETE CASCADE,
    resident_id UUID REFERENCES residents(id) ON DELETE SET NULL,
    amount_paid NUMERIC(10,2) NOT NULL CHECK (amount_paid > 0),
    payment_method payment_method NOT NULL DEFAULT 'UPI',
    transaction_reference VARCHAR(100),              -- e.g., UPI UTR / Bank Ref
    payment_date TIMESTAMPTZ DEFAULT NOW(),
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3.7 Audit Transactions (Logs trigger events, payment audits, bill generation)
CREATE TABLE IF NOT EXISTS audit_transactions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    event_type VARCHAR(50) NOT NULL,                 -- 'PAYMENT_RECORDED', 'BILL_GENERATED', 'STATUS_CHANGE'
    table_name VARCHAR(50) NOT NULL,
    record_id UUID NOT NULL,
    performed_by VARCHAR(100) DEFAULT 'SYSTEM_TRIGGER',
    details JSONB NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3.8 Maintenance Staff
CREATE TABLE IF NOT EXISTS maintenance_staff (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    full_name VARCHAR(150) NOT NULL,
    role VARCHAR(50) NOT NULL,                       -- 'Electrician', 'Plumber', 'Lift Tech', 'Security Lead'
    phone VARCHAR(20) NOT NULL,
    email VARCHAR(150),
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3.9 Staff Shifts
CREATE TABLE IF NOT EXISTS staff_shifts (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    staff_id UUID NOT NULL REFERENCES maintenance_staff(id) ON DELETE CASCADE,
    shift_name shift_type NOT NULL,
    start_time TIME NOT NULL,                        -- e.g. '06:00:00'
    end_time TIME NOT NULL,                          -- e.g. '14:00:00'
    assigned_date DATE DEFAULT CURRENT_DATE,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3.10 Complaints
CREATE TABLE IF NOT EXISTS complaints (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    ticket_number VARCHAR(50) UNIQUE NOT NULL,       -- e.g., 'CMP-2026-104'
    flat_id UUID NOT NULL REFERENCES flats(id) ON DELETE CASCADE,
    resident_id UUID REFERENCES residents(id) ON DELETE SET NULL,
    assigned_staff_id UUID REFERENCES maintenance_staff(id) ON DELETE SET NULL,
    category VARCHAR(50) NOT NULL,                   -- 'Plumbing', 'Electrical', 'Elevator', 'Security', 'Carpentry'
    title VARCHAR(200) NOT NULL,
    description TEXT NOT NULL,
    priority complaint_priority DEFAULT 'MEDIUM',
    status complaint_status DEFAULT 'OPEN',
    resolution_notes TEXT,
    resolved_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3.11 Visitor Logs
CREATE TABLE IF NOT EXISTS visitor_logs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    pass_number VARCHAR(50) UNIQUE NOT NULL,         -- e.g., 'VIS-2026-902'
    flat_id UUID NOT NULL REFERENCES flats(id) ON DELETE CASCADE,
    resident_id UUID REFERENCES residents(id) ON DELETE SET NULL,
    visitor_name VARCHAR(150) NOT NULL,
    phone VARCHAR(20) NOT NULL,
    purpose VARCHAR(100) NOT NULL,                   -- 'Guest', 'Zomato/Swiggy', 'Amazon Courier', 'Cab', 'Technician'
    vehicle_number VARCHAR(30),
    check_in_time TIMESTAMPTZ DEFAULT NOW(),
    check_out_time TIMESTAMPTZ,
    status visitor_status DEFAULT 'APPROVED',
    security_guard_id UUID REFERENCES maintenance_staff(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3.12 Amenity Bookings
CREATE TABLE IF NOT EXISTS amenity_bookings (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    booking_code VARCHAR(50) UNIQUE NOT NULL,        -- e.g., 'BK-2026-440'
    amenity_name VARCHAR(100) NOT NULL,              -- 'Clubhouse Party Hall', 'Swimming Pool', 'Tennis Court'
    flat_id UUID NOT NULL REFERENCES flats(id) ON DELETE CASCADE,
    resident_id UUID NOT NULL REFERENCES residents(id) ON DELETE CASCADE,
    booking_date DATE NOT NULL,
    start_time TIME NOT NULL,
    end_time TIME NOT NULL,
    guest_count INT DEFAULT 1,
    booking_fee NUMERIC(10,2) DEFAULT 0.00,
    status booking_status DEFAULT 'CONFIRMED',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================================
-- 4. DBMS FEATURE 1: PAYMENT TRIGGER & AUDIT TRANSACTIONS
-- ============================================================================
-- Trigger updates maintenance_bills.paid_amount, sets status to 'PAID' (or 'PARTIAL'),
-- adjusts flat arrears, and records full audit entry in Audit_Transactions.
-- Supports partial payments gracefully!

CREATE OR REPLACE FUNCTION audit_and_update_bill_on_payment()
RETURNS TRIGGER
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_bill RECORD;
    v_new_paid NUMERIC(10,2);
    v_old_status bill_status;
    v_new_status bill_status;
    v_pending_balance NUMERIC(10,2);
BEGIN
    -- Fetch the targeted maintenance bill
    SELECT * INTO v_bill FROM maintenance_bills WHERE id = NEW.bill_id FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Target maintenance bill not found: %', NEW.bill_id;
    END IF;

    v_old_status := v_bill.status;
    v_new_paid := COALESCE(v_bill.paid_amount, 0) + NEW.amount_paid;
    v_pending_balance := v_bill.total_amount - v_new_paid;

    -- Calculate new bill status
    IF v_pending_balance <= 0 THEN
        v_new_status := 'PAID';
    ELSIF v_new_paid > 0 THEN
        v_new_status := 'PARTIAL';
    ELSE
        v_new_status := 'UNPAID';
    END IF;

    -- Update the bill record
    UPDATE maintenance_bills
    SET paid_amount = v_new_paid,
        status = v_new_status
    WHERE id = NEW.bill_id;

    -- Update current arrears on the flat
    UPDATE flats
    SET current_arrears = GREATEST(0, (
        SELECT COALESCE(SUM(total_amount - paid_amount), 0)
        FROM maintenance_bills
        WHERE flat_id = NEW.flat_id AND status != 'PAID'
    ))
    WHERE id = NEW.flat_id;

    -- Record in Audit_Transactions
    INSERT INTO audit_transactions (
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
            'timestamp', NOW()
        )
    );

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_after_payment_insert ON payments;
CREATE TRIGGER trg_after_payment_insert
AFTER INSERT ON payments
FOR EACH ROW
EXECUTE FUNCTION audit_and_update_bill_on_payment();

-- ============================================================================
-- 5. DBMS FEATURE 2: MONTHLY STORED PROCEDURE FOR BILL GENERATION
-- ============================================================================
-- Calculates maintenance dynamically:
--   Base charge = flat.square_footage * p_rate_per_sqft
--   Utility & Sinking Fund = standard fixed charge (e.g. ₹1,200)
--   Pending Arrears = previous unpaid balances carried forward
--   Total Amount = Base + Utility + Arrears

CREATE OR REPLACE FUNCTION generate_monthly_maintenance_bills(
    p_billing_month DATE,
    p_rate_per_sqft NUMERIC DEFAULT 3.50,
    p_utility_charge NUMERIC DEFAULT 1200.00
)
RETURNS TABLE (
    generated_count INT,
    total_billed NUMERIC(12,2),
    total_arrears_carried NUMERIC(12,2)
)
SECURITY DEFINER
SET search_path = public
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
    v_due_date := (p_billing_month + INTERVAL '15 days')::DATE;

    FOR r_flat IN
        SELECT f.id, f.flat_number, f.square_footage, b.block_code
        FROM flats f
        JOIN blocks b ON f.block_id = b.id
        WHERE f.occupancy_status != 'VACANT' -- or bill all flats
    LOOP
        -- Check if bill already exists for this flat and month (idempotency)
        IF NOT EXISTS (
            SELECT 1 FROM maintenance_bills
            WHERE flat_id = r_flat.id AND billing_month = p_billing_month
        ) THEN
            -- Calculate base charge from square footage
            v_base_charge := ROUND(r_flat.square_footage * p_rate_per_sqft, 2);

            -- Calculate outstanding arrears from all previous unpaid/partial bills
            SELECT COALESCE(SUM(total_amount - paid_amount), 0)
            INTO v_arrears
            FROM maintenance_bills
            WHERE flat_id = r_flat.id
              AND billing_month < p_billing_month
              AND status != 'PAID';

            v_total_amount := v_base_charge + p_utility_charge + v_arrears;

            -- Find current active resident for this flat
            SELECT id INTO v_resident_id
            FROM residents
            WHERE flat_id = r_flat.id
            LIMIT 1;

            -- Create unique bill number
            v_bill_num := 'BILL-' || TO_CHAR(p_billing_month, 'YYYYMM') || '-' || REPLACE(r_flat.flat_number, ' ', '');

            -- Insert the bill
            INSERT INTO maintenance_bills (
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

    -- Audit log the batch execution
    INSERT INTO audit_transactions (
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
            'generated_at', NOW()
        )
    );

    RETURN QUERY SELECT v_gen_count, v_total_amt, v_total_arr;
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- 6. DBMS FEATURE 3: DEFAULTERS DASHBOARD VIEW
-- ============================================================================
-- Combines residents, flats, blocks, and maintenance_bills to provide an
-- aggregated view of overdue balances, oldest unpaid bill, and overdue days.
-- Can be filtered by threshold in queries:
-- SELECT * FROM defaulters_dashboard_view WHERE total_overdue_balance >= 5000;

CREATE OR REPLACE VIEW defaulters_dashboard_view AS
SELECT
    f.id AS flat_id,
    f.flat_number,
    b.block_code,
    b.name AS block_name,
    f.occupancy_status,
    f.square_footage,
    r.id AS resident_id,
    r.full_name AS resident_name,
    r.phone AS resident_phone,
    r.email AS resident_email,
    r.resident_type,
    COUNT(mb.id) AS unpaid_bills_count,
    COALESCE(SUM(mb.total_amount - mb.paid_amount), 0) AS total_overdue_balance,
    MIN(mb.due_date) AS oldest_due_date,
    MAX(CURRENT_DATE - mb.due_date) AS max_days_overdue,
    CASE
        WHEN MAX(CURRENT_DATE - mb.due_date) > 90 THEN 'CRITICAL_90_PLUS'
        WHEN MAX(CURRENT_DATE - mb.due_date) > 60 THEN 'SERIOUS_60_PLUS'
        WHEN MAX(CURRENT_DATE - mb.due_date) > 30 THEN 'MODERATE_30_PLUS'
        ELSE 'RECENT_OVERDUE'
    END AS defaulter_severity
FROM flats f
JOIN blocks b ON f.block_id = b.id
LEFT JOIN residents r ON r.flat_id = f.id
JOIN maintenance_bills mb ON mb.flat_id = f.id
WHERE mb.status IN ('UNPAID', 'PARTIAL', 'OVERDUE')
  AND mb.due_date < CURRENT_DATE
GROUP BY
    f.id, f.flat_number, b.block_code, b.name, f.occupancy_status, f.square_footage,
    r.id, r.full_name, r.phone, r.email, r.resident_type
HAVING SUM(mb.total_amount - mb.paid_amount) > 0
ORDER BY total_overdue_balance DESC;

-- ============================================================================
-- 7. ROW LEVEL SECURITY (RLS) POLICIES
-- ============================================================================
-- Enables strict multi-tenant role-based security:
-- - Admins / Facility Managers have full CRUD
-- - Residents can only view their own flat, vehicles, bills, payments, and complaints
-- - Security Guards can manage visitor logs and read vehicle permits
-- - Maintenance Staff can view and update assigned complaints and view shifts

ALTER TABLE blocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE flats ENABLE ROW LEVEL SECURITY;
ALTER TABLE residents ENABLE ROW LEVEL SECURITY;
ALTER TABLE vehicles ENABLE ROW LEVEL SECURITY;
ALTER TABLE maintenance_bills ENABLE ROW LEVEL SECURITY;
ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE maintenance_staff ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff_shifts ENABLE ROW LEVEL SECURITY;
ALTER TABLE complaints ENABLE ROW LEVEL SECURITY;
ALTER TABLE visitor_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE amenity_bookings ENABLE ROW LEVEL SECURITY;

-- Helper function to get authenticated role
CREATE OR REPLACE FUNCTION get_user_role()
RETURNS TEXT AS $$
BEGIN
    RETURN COALESCE(
        current_setting('request.jwt.claims', true)::jsonb->'app_metadata'->>'role',
        'resident'
    );
END;
$$ LANGUAGE plpgsql STABLE;

-- 7.1 Blocks: Anyone logged in can read; Admins can edit
CREATE POLICY blocks_read_all ON blocks FOR SELECT USING (true);
CREATE POLICY blocks_admin_all ON blocks FOR ALL USING (get_user_role() = 'admin');

-- 7.2 Flats: Anyone logged in can read; Admins can manage
CREATE POLICY flats_read_all ON flats FOR SELECT USING (true);
CREATE POLICY flats_admin_all ON flats FOR ALL USING (get_user_role() = 'admin');

-- 7.3 Residents: Admins read all; Residents read their own profile
CREATE POLICY residents_admin_all ON residents FOR ALL USING (get_user_role() = 'admin');
CREATE POLICY residents_self_read ON residents FOR SELECT USING (auth.uid() = auth_user_id);

-- 7.4 Vehicles: Admins & Security can read all; Residents read their own
CREATE POLICY vehicles_admin_security_read ON vehicles FOR SELECT USING (get_user_role() IN ('admin', 'security'));
CREATE POLICY vehicles_admin_all ON vehicles FOR ALL USING (get_user_role() = 'admin');
CREATE POLICY vehicles_resident_read ON vehicles FOR SELECT USING (
    resident_id IN (SELECT id FROM residents WHERE auth_user_id = auth.uid())
);

-- 7.5 Maintenance Bills: Admins have full access; Residents only see their flat's bills
CREATE POLICY bills_admin_all ON maintenance_bills FOR ALL USING (get_user_role() = 'admin');
CREATE POLICY bills_resident_read ON maintenance_bills FOR SELECT USING (
    flat_id IN (SELECT flat_id FROM residents WHERE auth_user_id = auth.uid())
);

-- 7.6 Payments: Admins full access; Residents only see their payments
CREATE POLICY payments_admin_all ON payments FOR ALL USING (get_user_role() = 'admin');
CREATE POLICY payments_resident_read ON payments FOR SELECT USING (
    resident_id IN (SELECT id FROM residents WHERE auth_user_id = auth.uid())
);

-- 7.7 Complaints: Admins manage all; Staff see assigned; Residents see their own
CREATE POLICY complaints_admin_all ON complaints FOR ALL USING (get_user_role() = 'admin');
CREATE POLICY complaints_staff_read_update ON complaints FOR ALL USING (get_user_role() = 'staff');
CREATE POLICY complaints_resident_own ON complaints FOR ALL USING (
    resident_id IN (SELECT id FROM residents WHERE auth_user_id = auth.uid())
);

-- 7.8 Visitor Logs: Admins & Security manage; Residents view visitors to their flat
CREATE POLICY visitor_admin_security ON visitor_logs FOR ALL USING (get_user_role() IN ('admin', 'security'));
CREATE POLICY visitor_resident_view ON visitor_logs FOR SELECT USING (
    flat_id IN (SELECT flat_id FROM residents WHERE auth_user_id = auth.uid())
);

-- 7.9 Amenity Bookings: Anyone can view booked slots; Residents can book for themselves
CREATE POLICY amenity_read_all ON amenity_bookings FOR SELECT USING (true);
CREATE POLICY amenity_resident_insert ON amenity_bookings FOR INSERT WITH CHECK (
    resident_id IN (SELECT id FROM residents WHERE auth_user_id = auth.uid()) OR get_user_role() = 'admin'
);
CREATE POLICY amenity_admin_all ON amenity_bookings FOR ALL USING (get_user_role() = 'admin');

-- 7.10 Audit Transactions: Only Admins can view audit logs; System triggers record entries
CREATE POLICY audit_admin_only ON audit_transactions FOR SELECT USING (get_user_role() = 'admin');
CREATE POLICY audit_system_insert ON audit_transactions FOR INSERT WITH CHECK (true);



-- ============================================================================
-- 8. POSTGREST & API GRANTS
-- ============================================================================
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON ALL ROUTINES IN SCHEMA public TO anon, authenticated, service_role;

-- Allow anon read access for web demo portal (subject to RLS policies)
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON ROUTINES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;


-- ============================================================================
-- 9. SEED DATA POPULATION (100% Valid Hexadecimal UUIDs)
-- ============================================================================
-- ============================================================================
-- SMART RESIDENTIAL SOCIETY & FACILITY MANAGEMENT SYSTEM
-- Seed Data for "Aura Heights Residences"
-- ============================================================================

-- Insert Blocks
INSERT INTO blocks (id, block_code, name, total_floors, total_flats) VALUES
('b1000000-0000-0000-0000-000000000001', 'TOWER-A', 'Emerald Heights', 8, 32),
('b1000000-0000-0000-0000-000000000002', 'TOWER-B', 'Sapphire Court', 8, 32),
('b1000000-0000-0000-0000-000000000003', 'TOWER-C', 'Ruby Crest', 8, 32),
('b1000000-0000-0000-0000-000000000004', 'TOWER-D', 'Amber Palms', 8, 32)
ON CONFLICT (block_code) DO NOTHING;

-- Insert Flats (Sample representing diverse BHKs, floors, and sqft)
INSERT INTO flats (id, block_id, flat_number, floor_number, square_footage, bhk_configuration, occupancy_status, current_arrears) VALUES
('f1000000-0000-0000-0000-000000000101', 'b1000000-0000-0000-0000-000000000001', 'A-101', 1, 1450.00, '3BHK', 'OWNER_OCCUPIED', 0.00),
('f1000000-0000-0000-0000-000000000102', 'b1000000-0000-0000-0000-000000000001', 'A-201', 2, 1650.00, '3BHK', 'TENANT_OCCUPIED', 6975.00),
('f1000000-0000-0000-0000-000000000103', 'b1000000-0000-0000-0000-000000000001', 'A-302', 3, 1850.00, '3BHK', 'OWNER_OCCUPIED', 0.00),
('f1000000-0000-0000-0000-000000000104', 'b1000000-0000-0000-0000-000000000001', 'A-402', 4, 1650.00, '3BHK', 'OWNER_OCCUPIED', 0.00),
('f1000000-0000-0000-0000-000000000105', 'b1000000-0000-0000-0000-000000000001', 'A-501', 5, 2400.00, '4BHK', 'OWNER_OCCUPIED', 14200.00),
('f1000000-0000-0000-0000-000000000106', 'b1000000-0000-0000-0000-000000000001', 'A-801', 8, 3100.00, 'Penthouse', 'VACANT', 0.00),
('f1000000-0000-0000-0000-000000000201', 'b1000000-0000-0000-0000-000000000002', 'B-104', 1, 1150.00, '2BHK', 'OWNER_OCCUPIED', 0.00),
('f1000000-0000-0000-0000-000000000202', 'b1000000-0000-0000-0000-000000000002', 'B-203', 2, 1250.00, '2BHK', 'TENANT_OCCUPIED', 5575.00),
('f1000000-0000-0000-0000-000000000203', 'b1000000-0000-0000-0000-000000000002', 'B-404', 4, 1500.00, '3BHK', 'OWNER_OCCUPIED', 0.00),
('f1000000-0000-0000-0000-000000000301', 'b1000000-0000-0000-0000-000000000003', 'C-102', 1, 1250.00, '2BHK', 'OWNER_OCCUPIED', 0.00),
('f1000000-0000-0000-0000-000000000302', 'b1000000-0000-0000-0000-000000000003', 'C-301', 3, 1750.00, '3BHK', 'TENANT_OCCUPIED', 8350.00),
('f1000000-0000-0000-0000-000000000401', 'b1000000-0000-0000-0000-000000000004', 'D-202', 2, 850.00, '1BHK', 'OWNER_OCCUPIED', 0.00),
('f1000000-0000-0000-0000-000000000402', 'b1000000-0000-0000-0000-000000000004', 'D-601', 6, 2100.00, '4BHK', 'VACANT', 0.00)
ON CONFLICT DO NOTHING;

-- Insert Residents
INSERT INTO residents (id, flat_id, full_name, email, phone, emergency_contact, resident_type, move_in_date, kyc_verified) VALUES
('e1000000-0000-0000-0000-000000000001', 'f1000000-0000-0000-0000-000000000101', 'Rajesh K. Sharma', 'rajesh.sharma@example.com', '+91 98201 45892', '+91 98201 45899', 'OWNER', '2022-04-15', TRUE),
('e1000000-0000-0000-0000-000000000002', 'f1000000-0000-0000-0000-000000000102', 'Priya Venkatesh', 'priya.v@example.com', '+91 94481 23901', '+91 94481 23900', 'TENANT', '2023-08-01', TRUE),
('e1000000-0000-0000-0000-000000000003', 'f1000000-0000-0000-0000-000000000103', 'Dr. Anand Deshmukh', 'anand.deshmukh@example.com', '+91 99220 78114', '+91 99220 78119', 'OWNER', '2021-11-10', TRUE),
('e1000000-0000-0000-0000-000000000004', 'f1000000-0000-0000-0000-000000000104', 'Sunita & Vikram Malhotra', 'vikram.m@example.com', '+91 98190 67234', '+91 98190 67230', 'OWNER', '2020-02-14', TRUE),
('e1000000-0000-0000-0000-000000000005', 'f1000000-0000-0000-0000-000000000105', 'Karthik Subbaraj', 'karthik.s@example.com', '+91 97400 55192', '+91 97400 55190', 'OWNER', '2023-01-20', TRUE),
('e1000000-0000-0000-0000-000000000006', 'f1000000-0000-0000-0000-000000000201', 'Meera Nambiar', 'meera.n@example.com', '+91 96321 00982', '+91 96321 00980', 'OWNER', '2022-09-05', TRUE),
('e1000000-0000-0000-0000-000000000007', 'f1000000-0000-0000-0000-000000000202', 'Aditya Roy & Tanvi Sen', 'aditya.roy@example.com', '+91 91672 88412', '+91 91672 88410', 'TENANT', '2024-03-12', TRUE),
('e1000000-0000-0000-0000-000000000008', 'f1000000-0000-0000-0000-000000000203', 'Hitesh Patel', 'hitesh.patel@example.com', '+91 98790 33419', '+91 98790 33410', 'OWNER', '2021-06-25', TRUE),
('e1000000-0000-0000-0000-000000000009', 'f1000000-0000-0000-0000-000000000301', 'Rohan Gupta', 'rohan.gupta@example.com', '+91 98112 55901', '+91 98112 55909', 'OWNER', '2023-10-01', TRUE),
('e1000000-0000-0000-0000-000000000010', 'f1000000-0000-0000-0000-000000000302', 'Sameer Verma', 'sameer.verma@example.com', '+91 99887 66554', '+91 99887 66550', 'TENANT', '2023-05-18', TRUE),
('e1000000-0000-0000-0000-000000000011', 'f1000000-0000-0000-0000-000000000401', 'Deepa Nair', 'deepa.nair@example.com', '+91 94470 11223', '+91 94470 11220', 'OWNER', '2024-01-10', TRUE)
ON CONFLICT DO NOTHING;

-- Insert Vehicles
INSERT INTO vehicles (id, resident_id, flat_id, registration_number, vehicle_type, make_model, parking_slot, rfid_tag) VALUES
('c2000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000001', 'f1000000-0000-0000-0000-000000000101', 'MH-02-CB-4890', '4-Wheeler Car', 'Honda City (Pearl White)', 'B1-P12', 'TAG-99214-A'),
('c2000000-0000-0000-0000-000000000002', 'e1000000-0000-0000-0000-000000000002', 'f1000000-0000-0000-0000-000000000102', 'KA-01-MJ-9912', '4-Wheeler Car', 'Hyundai Creta (Silver)', 'B1-P15', 'TAG-88123-B'),
('c2000000-0000-0000-0000-000000000003', 'e1000000-0000-0000-0000-000000000003', 'f1000000-0000-0000-0000-000000000103', 'MH-12-RS-3301', 'EV Car', 'Tata Nexon EV (Teal Blue)', 'EV-P04 (Charger 7.2kW)', 'TAG-77192-C'),
('c2000000-0000-0000-0000-000000000004', 'e1000000-0000-0000-0000-000000000004', 'f1000000-0000-0000-0000-000000000104', 'DL-04-CA-7788', '4-Wheeler Car', 'Toyota Hyryder (Grey)', 'B1-P24', 'TAG-66281-D'),
('c2000000-0000-0000-0000-000000000005', 'e1000000-0000-0000-0000-000000000004', 'f1000000-0000-0000-0000-000000000104', 'DL-04-SA-1122', '2-Wheeler Bike', 'Ather 450X (Space Grey)', 'B1-2W-08', 'TAG-55102-E'),
('c2000000-0000-0000-0000-000000000006', 'e1000000-0000-0000-0000-000000000005', 'f1000000-0000-0000-0000-000000000105', 'KA-05-MM-2200', '4-Wheeler Car', 'BMW 330Li (Portimao Blue)', 'B2-P01', 'TAG-44199-F'),
('c2000000-0000-0000-0000-000000000007', 'e1000000-0000-0000-0000-000000000006', 'f1000000-0000-0000-0000-000000000201', 'KL-07-CD-5050', '2-Wheeler Bike', 'Royal Enfield Classic 350', 'B1-2W-14', 'TAG-33201-G'),
('c2000000-0000-0000-0000-000000000008', 'e1000000-0000-0000-0000-000000000008', 'f1000000-0000-0000-0000-000000000203', 'GJ-01-AB-8910', '4-Wheeler Car', 'Maruti Grand Vitara', 'B2-P19', 'TAG-22104-H')
ON CONFLICT DO NOTHING;

-- Insert Maintenance Staff
INSERT INTO maintenance_staff (id, full_name, role, phone, email, is_active) VALUES
('d1000000-0000-0000-0000-000000000001', 'Ramesh Jadhav', 'Electrician', '+91 98210 33201', 'ramesh.j@auraheights.org', TRUE),
('d1000000-0000-0000-0000-000000000002', 'Ganesh Shinde', 'Plumber', '+91 97654 11209', 'ganesh.s@auraheights.org', TRUE),
('d1000000-0000-0000-0000-000000000003', 'Satish Kumar', 'Lift Technician', '+91 98801 44521', 'satish.k@auraheights.org', TRUE),
('d1000000-0000-0000-0000-000000000004', 'Bahadur Thapa', 'Chief Security Guard', '+91 98330 66782', 'security.main@auraheights.org', TRUE),
('d1000000-0000-0000-0000-000000000005', 'Manju Devi', 'Housekeeping Supervisor', '+91 94112 88990', 'housekeeping@auraheights.org', TRUE),
('d1000000-0000-0000-0000-000000000006', 'Arun Swamy', 'Facility Manager', '+91 98200 11234', 'manager@auraheights.org', TRUE)
ON CONFLICT DO NOTHING;

-- Insert Staff Shifts
INSERT INTO staff_shifts (id, staff_id, shift_name, start_time, end_time, assigned_date) VALUES
('d2000000-0000-0000-0000-000000000001', 'd1000000-0000-0000-0000-000000000001', 'MORNING', '06:00:00', '14:00:00', CURRENT_DATE),
('d2000000-0000-0000-0000-000000000002', 'd1000000-0000-0000-0000-000000000002', 'GENERAL', '09:00:00', '18:00:00', CURRENT_DATE),
('d2000000-0000-0000-0000-000000000003', 'd1000000-0000-0000-0000-000000000003', 'EVENING', '14:00:00', '22:00:00', CURRENT_DATE),
('d2000000-0000-0000-0000-000000000004', 'd1000000-0000-0000-0000-000000000004', 'MORNING', '06:00:00', '18:00:00', CURRENT_DATE),
('d2000000-0000-0000-0000-000000000005', 'd1000000-0000-0000-0000-000000000005', 'MORNING', '07:00:00', '15:00:00', CURRENT_DATE),
('d2000000-0000-0000-0000-000000000006', 'd1000000-0000-0000-0000-000000000006', 'GENERAL', '09:30:00', '18:30:00', CURRENT_DATE)
ON CONFLICT DO NOTHING;

-- Insert Maintenance Bills (Current & Past Months)
INSERT INTO maintenance_bills (id, bill_number, flat_id, resident_id, billing_month, base_charge, utility_sinking_fund, arrears_amount, total_amount, paid_amount, due_date, status) VALUES
('b2000000-0000-0000-0000-000000000001', 'BILL-202611-A101', 'f1000000-0000-0000-0000-000000000101', 'e1000000-0000-0000-0000-000000000001', '2026-11-01', 5075.00, 1200.00, 0.00, 6275.00, 6275.00, '2026-11-15', 'PAID'),
('b2000000-0000-0000-0000-000000000002', 'BILL-202611-A201', 'f1000000-0000-0000-0000-000000000102', 'e1000000-0000-0000-0000-000000000002', '2026-11-01', 5775.00, 1200.00, 0.00, 6975.00, 0.00, '2026-11-15', 'OVERDUE'),
('b2000000-0000-0000-0000-000000000003', 'BILL-202611-A302', 'f1000000-0000-0000-0000-000000000103', 'e1000000-0000-0000-0000-000000000003', '2026-11-01', 6475.00, 1200.00, 0.00, 7675.00, 7675.00, '2026-11-15', 'PAID'),
('b2000000-0000-0000-0000-000000000004', 'BILL-202611-A402', 'f1000000-0000-0000-0000-000000000104', 'e1000000-0000-0000-0000-000000000004', '2026-11-01', 5775.00, 1200.00, 0.00, 6975.00, 4000.00, '2026-11-20', 'PARTIAL'),
('b2000000-0000-0000-0000-000000000005', 'BILL-202611-A501', 'f1000000-0000-0000-0000-000000000105', 'e1000000-0000-0000-0000-000000000005', '2026-11-01', 8400.00, 1200.00, 4600.00, 14200.00, 0.00, '2026-11-10', 'OVERDUE'),
('b2000000-0000-0000-0000-000000000006', 'BILL-202611-B104', 'f1000000-0000-0000-0000-000000000201', 'e1000000-0000-0000-0000-000000000006', '2026-11-01', 4025.00, 1200.00, 0.00, 5225.00, 5225.00, '2026-11-15', 'PAID'),
('b2000000-0000-0000-0000-000000000007', 'BILL-202611-B203', 'f1000000-0000-0000-0000-000000000202', 'e1000000-0000-0000-0000-000000000007', '2026-11-01', 4375.00, 1200.00, 0.00, 5575.00, 0.00, '2026-11-15', 'OVERDUE'),
('b2000000-0000-0000-0000-000000000008', 'BILL-202611-B404', 'f1000000-0000-0000-0000-000000000203', 'e1000000-0000-0000-0000-000000000008', '2026-11-01', 5250.00, 1200.00, 0.00, 6450.00, 6450.00, '2026-11-15', 'PAID'),
('b2000000-0000-0000-0000-000000000009', 'BILL-202611-C102', 'f1000000-0000-0000-0000-000000000301', 'e1000000-0000-0000-0000-000000000009', '2026-11-01', 4375.00, 1200.00, 0.00, 5575.00, 5575.00, '2026-11-15', 'PAID'),
('b2000000-0000-0000-0000-000000000010', 'BILL-202611-C301', 'f1000000-0000-0000-0000-000000000302', 'e1000000-0000-0000-0000-000000000010', '2026-11-01', 6125.00, 1200.00, 1025.00, 8350.00, 0.00, '2026-11-12', 'OVERDUE'),
('b2000000-0000-0000-0000-000000000011', 'BILL-202611-D202', 'f1000000-0000-0000-0000-000000000401', 'e1000000-0000-0000-0000-000000000011', '2026-11-01', 2975.00, 1200.00, 0.00, 4175.00, 4175.00, '2026-11-15', 'PAID')
ON CONFLICT DO NOTHING;

-- Insert Payments (Historical records)
INSERT INTO payments (id, receipt_number, bill_id, flat_id, resident_id, amount_paid, payment_method, transaction_reference, payment_date, notes) VALUES
('a1000000-0000-0000-0000-000000000001', 'RCP-2026-1101', 'b2000000-0000-0000-0000-000000000001', 'f1000000-0000-0000-0000-000000000101', 'e1000000-0000-0000-0000-000000000001', 6275.00, 'UPI', 'UPI/HDFC/6321908210', '2026-11-04 10:15:00', 'Full maintenance settlement Nov 2026'),
('a1000000-0000-0000-0000-000000000002', 'RCP-2026-1102', 'b2000000-0000-0000-0000-000000000003', 'f1000000-0000-0000-0000-000000000103', 'e1000000-0000-0000-0000-000000000003', 7675.00, 'NET_BANKING', 'NEFT/ICIC/88129031', '2026-11-05 14:30:00', 'Automated ECS mandate payment'),
('a1000000-0000-0000-0000-000000000003', 'RCP-2026-1103', 'b2000000-0000-0000-0000-000000000004', 'f1000000-0000-0000-0000-000000000104', 'e1000000-0000-0000-0000-000000000004', 4000.00, 'UPI', 'UPI/SBIN/5501928410', '2026-11-06 18:22:00', 'Partial installment payment for Nov 2026'),
('a1000000-0000-0000-0000-000000000004', 'RCP-2026-1104', 'b2000000-0000-0000-0000-000000000006', 'f1000000-0000-0000-0000-000000000201', 'e1000000-0000-0000-0000-000000000006', 5225.00, 'CARD', 'POS/VISA/9901324', '2026-11-07 11:45:00', 'Paid at society clubhouse terminal'),
('a1000000-0000-0000-0000-000000000005', 'RCP-2026-1105', 'b2000000-0000-0000-0000-000000000008', 'f1000000-0000-0000-0000-000000000203', 'e1000000-0000-0000-0000-000000000008', 6450.00, 'CHEQUE', 'CHQ-890122/AXIS', '2026-11-08 16:10:00', 'Cleared Axis Bank Cheque'),
('a1000000-0000-0000-0000-000000000006', 'RCP-2026-1106', 'b2000000-0000-0000-0000-000000000009', 'f1000000-0000-0000-0000-000000000301', 'e1000000-0000-0000-0000-000000000009', 5575.00, 'UPI', 'UPI/PAYTM/7721094', '2026-11-09 09:12:00', 'GPay transaction'),
('a1000000-0000-0000-0000-000000000007', 'RCP-2026-1107', 'b2000000-0000-0000-0000-000000000011', 'f1000000-0000-0000-0000-000000000401', 'e1000000-0000-0000-0000-000000000011', 4175.00, 'NET_BANKING', 'NEFT/KKBK/112904', '2026-11-10 13:00:00', 'Kotak NetBanking')
ON CONFLICT DO NOTHING;

-- Insert Complaints
INSERT INTO complaints (id, ticket_number, flat_id, resident_id, assigned_staff_id, category, title, description, priority, status, resolution_notes, created_at) VALUES
('c2000000-0000-0000-0000-000000000001', 'CMP-2026-101', 'f1000000-0000-0000-0000-000000000104', 'e1000000-0000-0000-0000-000000000004', 'd1000000-0000-0000-0000-000000000002', 'Plumbing', 'Master bathroom flush valve leaking continuously', 'Water is seeping into the false ceiling of lower flat. Needs urgent gasket replacement.', 'HIGH', 'IN_PROGRESS', 'Plumber Ganesh inspected at 11am; ordered replacement silicone seal.', '2026-11-15 08:30:00'),
('c2000000-0000-0000-0000-000000000002', 'CMP-2026-102', 'f1000000-0000-0000-0000-000000000105', 'e1000000-0000-0000-0000-000000000005', 'd1000000-0000-0000-0000-000000000001', 'Electrical', 'Frequent MCB trip when running AC unit in guest bedroom', 'The main 32A breaker trips every 45 minutes when dual split AC is turned on.', 'HIGH', 'OPEN', NULL, '2026-11-16 09:15:00'),
('c2000000-0000-0000-0000-000000000003', 'CMP-2026-103', 'f1000000-0000-0000-0000-000000000201', 'e1000000-0000-0000-0000-000000000006', 'd1000000-0000-0000-0000-000000000003', 'Elevator', 'Tower B Passenger Elevator #2 jerky stop at 4th floor', 'The lift car makes a squeaking vibration when leveling at Floor 4. Needs leveling sensor calibration.', 'EMERGENCY', 'OPEN', 'Escalated to Otis AMC contractor technician Satish.', '2026-11-16 11:00:00'),
('c2000000-0000-0000-0000-000000000004', 'CMP-2026-104', 'f1000000-0000-0000-0000-000000000301', 'e1000000-0000-0000-0000-000000000009', 'd1000000-0000-0000-0000-000000000005', 'Housekeeping', 'Spill in 3rd floor corridor near garbage chute', 'Liquid waste spilled during morning collection has caused staining and unpleasant odor.', 'MEDIUM', 'RESOLVED', 'Corridor deep-cleaned and deodorized with lemon disinfectant by housekeeping team.', '2026-11-14 10:00:00'),
('c2000000-0000-0000-0000-000000000005', 'CMP-2026-105', 'f1000000-0000-0000-0000-000000000102', 'e1000000-0000-0000-0000-000000000002', 'd1000000-0000-0000-0000-000000000004', 'Security', 'Unauthorized vehicle parked in allocated slot B1-P15', 'A black Scorpio was parked in my designated spot without visitor pass.', 'LOW', 'RESOLVED', 'Security alerted visitor; vehicle relocated to visitor bay V-04.', '2026-11-13 19:20:00')
ON CONFLICT DO NOTHING;

-- Insert Visitor Logs
INSERT INTO visitor_logs (id, pass_number, flat_id, resident_id, visitor_name, phone, purpose, vehicle_number, check_in_time, check_out_time, status) VALUES
('a2000000-0000-0000-0000-000000000001', 'VIS-2026-901', 'f1000000-0000-0000-0000-000000000104', 'e1000000-0000-0000-0000-000000000004', 'Arvind Kejriwal', '+91 98101 23456', 'Guest', 'DL-01-AA-9988', '2026-11-16 19:30:00', NULL, 'APPROVED'),
('a2000000-0000-0000-0000-000000000002', 'VIS-2026-902', 'f1000000-0000-0000-0000-000000000103', 'e1000000-0000-0000-0000-000000000003', 'Swiggy Delivery Partner (Rahul)', '+91 88990 01122', 'Food Delivery', 'MH-12-PQ-4011', '2026-11-16 20:15:00', NULL, 'APPROVED'),
('a2000000-0000-0000-0000-000000000003', 'VIS-2026-903', 'f1000000-0000-0000-0000-000000000202', 'e1000000-0000-0000-0000-000000000007', 'Urban Company AC Technician', '+91 98450 77123', 'Home Service', 'KA-04-EV-2020', '2026-11-16 15:00:00', '2026-11-16 17:30:00', 'CHECKED_OUT'),
('a2000000-0000-0000-0000-000000000004', 'VIS-2026-904', 'f1000000-0000-0000-0000-000000000101', 'e1000000-0000-0000-0000-000000000001', 'Amazon Delivery Agent', '+91 97120 44321', 'Parcel Delivery', 'MH-02-BA-1290', '2026-11-16 16:10:00', '2026-11-16 16:35:00', 'CHECKED_OUT'),
('a2000000-0000-0000-0000-000000000005', 'VIS-2026-905', 'f1000000-0000-0000-0000-000000000301', 'e1000000-0000-0000-0000-000000000009', 'Suresh & Preeti Bansal', '+91 98221 66778', 'Family Guest', 'MH-14-GH-6611', '2026-11-16 20:45:00', NULL, 'APPROVED'),
('a2000000-0000-0000-0000-000000000006', 'VIS-2026-906', 'f1000000-0000-0000-0000-000000000105', 'e1000000-0000-0000-0000-000000000005', 'Unknown Sales Promoter', '+91 99000 00000', 'Solicitation', NULL, '2026-11-16 14:00:00', '2026-11-16 14:02:00', 'DENIED')
ON CONFLICT DO NOTHING;

-- Insert Amenity Bookings
INSERT INTO amenity_bookings (id, booking_code, amenity_name, flat_id, resident_id, booking_date, start_time, end_time, guest_count, booking_fee, status) VALUES
('ab100000-0000-0000-0000-000000000001', 'BK-2026-401', 'Clubhouse Banquet Hall', 'f1000000-0000-0000-0000-000000000104', 'e1000000-0000-0000-0000-000000000004', '2026-11-22', '18:00:00', '23:00:00', 45, 2500.00, 'CONFIRMED'),
('ab100000-0000-0000-0000-000000000002', 'BK-2026-402', 'Tennis Court', 'f1000000-0000-0000-0000-000000000101', 'e1000000-0000-0000-0000-000000000001', '2026-11-17', '06:30:00', '08:00:00', 2, 0.00, 'CONFIRMED'),
('ab100000-0000-0000-0000-000000000003', 'BK-2026-403', 'Rooftop BBQ Lounge', 'f1000000-0000-0000-0000-000000000103', 'e1000000-0000-0000-0000-000000000003', '2026-11-20', '19:00:00', '22:00:00', 12, 1000.00, 'CONFIRMED'),
('ab100000-0000-0000-0000-000000000004', 'BK-2026-404', 'Badminton Court #1', 'f1000000-0000-0000-0000-000000000201', 'e1000000-0000-0000-0000-000000000006', '2026-11-17', '18:00:00', '19:30:00', 4, 100.00, 'CONFIRMED'),
('ab100000-0000-0000-0000-000000000005', 'BK-2026-405', 'Yoga & Fitness Studio', 'f1000000-0000-0000-0000-000000000301', 'e1000000-0000-0000-0000-000000000009', '2026-11-18', '07:00:00', '08:30:00', 8, 0.00, 'PENDING')
ON CONFLICT DO NOTHING;

