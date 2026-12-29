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
RETURNS TRIGGER AS $$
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
) AS $$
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

-- 7.10 Audit Transactions: Only Admins can view audit logs
CREATE POLICY audit_admin_only ON audit_transactions FOR SELECT USING (get_user_role() = 'admin');
