# Aura Heights Residences
### Smart Residential Society & Facility Management System (DBMS Capstone Project)

Aura Heights Residences is a full-featured, multi-tenant residential society and facility management system architected with PostgreSQL (Supabase Cloud) and a modern, responsive Single-Page Application (SPA) frontend.

---

## 🌟 Key Highlights & Architecture

* **Database Engine:** PostgreSQL 15 on Supabase Cloud with Row Level Security (RLS), ACID-compliant Triggers, Stored Procedures, Views, and Check Constraints.
* **Frontend:** Pure HTML5, Modern Vanilla JavaScript (ES6+), and CSS3 with Liquid Glassmorphism & Aurora Gradients (`css/aurora-glass.css`). Zero heavy framework dependencies.
* **Four Dedicated Role Portals:**
  1. **Admin / Facility Manager (`/admin/dashboard`):** Complete society oversight, financial ledgers, maintenance billing, complaints triage, and staff scheduling.
  2. **Resident Portal (`/resident/dashboard`):** Private dashboard for Flat A-402 with personal dues tracking, payment receipts, complaint lodging, and visitor pre-approval.
  3. **Security Guard Gate Desk (`/security/dashboard`):** 24/7 Gate 1 digital register with instant visitor check-in, departure checkout timestamps, and vehicle parking checks.
  4. **Maintenance Staff Desk (`/maintenance/dashboard`):** Work order management, status updates (`IN_PROGRESS` / `RESOLVED`), and shift schedules.
* **Security & Access Control:** Strict multi-tenant isolation enforced at the database engine level via PostgreSQL Row Level Security (RLS) policies. Role switcher in the UI never grants unauthorized database privileges.

---

## 🏛️ Core DBMS Concepts & Implemented Features

This project was engineered to demonstrate core Database Management System (DBMS) principles:

### 1. Automated Payment Settlement Trigger (`audit_and_update_bill_on_payment`)
* **Trigger Type:** `AFTER INSERT ON payments FOR EACH ROW`
* **Automated Status Recalculation:** When a payment is recorded against a maintenance bill, this trigger automatically calculates the cumulative `paid_amount`.
* **Partial Payment Support:** If payment settles part of the bill, the status transitions to `PARTIAL`. When the total amount is met, the status transitions to `PAID`.
* **Flat Arrears Synchronization:** Automatically recalculates `flats.current_arrears` dynamically.
* **Immutable Audit Trail:** Automatically writes an audit row to `audit_transactions` recording the old status, new status, receipt number, amount paid, and timestamp.

### 2. Monthly Maintenance Billing Stored Procedure (`generate_monthly_maintenance_bills`)
* **Signature:** `generate_monthly_maintenance_bills(p_billing_month DATE, p_rate_per_sqft NUMERIC, p_utility_charge NUMERIC)`
* **Dynamic Fee Calculation:**
  $$\text{Total Bill} = (\text{Square Footage} \times \text{Rate per sq.ft}) + \text{Utility Charge} + \text{Carried Arrears}$$
* **Arrears Roll-Forward:** Automatically queries previous unpaid or partial bills and rolls outstanding balances forward into the new bill.
* **Strict Idempotency:** Includes `NOT EXISTS` checks to ensure re-running the procedure for the same month creates **0 duplicate bills**.

### 3. Defaulters Relational Analytics View (`defaulters_dashboard_view`)
* Aggregates `flats`, `blocks`, `residents`, and overdue `maintenance_bills`.
* Computes total overdue balance, oldest due date, and days overdue.
* Classifies arrears aging into severity tiers:
  * `CRITICAL_90_PLUS` (> 90 days overdue)
  * `SERIOUS_60_PLUS` (> 60 days overdue)
  * `MODERATE_30_PLUS` (> 30 days overdue)
  * `RECENT_OVERDUE` (<= 30 days overdue)

### 4. Row Level Security (RLS) & Multi-Tenant Isolation
* **Blocks & Flats:** Publicly readable by authenticated members; writable only by Admins.
* **Residents:** Admins manage all; residents can only read their own profile (`auth.uid() = auth_user_id`).
* **Maintenance Bills & Payments:** Admins manage all; residents can only read records belonging to their flat. Security and maintenance staff have **zero access** to financial records.
* **Visitor Logs:** Admins and Security Guards manage entries; residents can view visitors to their flat.
* **Complaints:** Residents lodge their own; staff see and update assigned tickets; admins manage all.

---

## 🚀 Quick Setup & Local Execution

### Prerequisites
* Python 3.8+ (for local web server and automated testing)
* Any modern web browser (Edge, Chrome, Firefox)

### 1. Start the Application
Open a terminal in the project directory and run:

```powershell
# Using Python's built-in web server
python server.py
# Or: python -m http.server 3000
```

Open your browser to:
**[http://localhost:3000](http://localhost:3000)**

### 2. Database Configuration (Supabase Cloud)
The application connects to Supabase via standard public Anonymous API credentials.
* **Setup SQL:** Open the Supabase SQL Editor and execute [`supabase/setup_complete.sql`](supabase/setup_complete.sql).
* **Credentials:** Configured in `.env` or set dynamically in the UI via the topbar status badge.
* **Offline Demo Mode:** If Supabase credentials are not configured, the application automatically runs in demo mode with pre-seeded data in localStorage.

> [!IMPORTANT]
> **Secret Hygiene Notice:** Only the public Anonymous API Key (`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`) is used by the frontend. The `service-role` key and database passwords are **never** bundled or exposed in client-side code.

---

## 🎯 Step-by-Step Demonstration Walkthrough (For Evaluation)

Follow these steps for the final college evaluation:

### Step 1: Landing Page & Modern Aesthetic
* Open `http://localhost:3000/`.
* Showcase the landing page with the smooth pastel aurora mesh, Plus Jakarta Sans typography, and features overview.
* Click **"Enter Dashboard"** in the top navigation bar.

### Step 2: Admin / Manager Overview (`/admin/dashboard`)
* View real-time society KPIs (Monthly Billed, Total Collections, Outstanding Dues, 85% Occupancy).
* Review the **Collection Trends & Forecast** area chart and **Occupancy Breakdown** donut chart.
* Inspect the **Defaulters Needing Attention** widget to show overdue balance aging.

### Step 3: Resident Portal Demonstration (`/resident/dashboard`)
* Switch the topbar perspective selector to **"Resident (Flat A-402)"**.
* Notice that the view transitions to Sunita & Vikram Malhotra's portal.
* Verify that the resident only sees Flat A-402 maintenance bills (`₹2,975.00`), vehicles, and complaints.
* Click **"+ Lodge Complaint"** to create a test service request.

### Step 4: Security Guard Gate Desk (`/security/dashboard`)
* Switch the perspective selector to **"Security Guard"**.
* Notice that the topbar quick action dynamically changes to **`+ Check-In Visitor`** (financial buttons are hidden).
* Review the 4 liquid glass KPI cards (`Today's Visitors`, `Active Inside Society`, `Checked Out Today`, `Denied / Flagged`).
* In the **Active Visitors Currently Inside Society** table, click **"Check Out"** on any visitor to record the departure checkout timestamp.

### Step 5: Maintenance Staff Desk (`/maintenance/dashboard`)
* Switch the perspective selector to **"Maintenance Staff"**.
* Review the work order queue for technician Ganesh Shinde.
* Click **"Update Status"** to advance a ticket from `OPEN` to `IN_PROGRESS` or `RESOLVED`.

### Step 6: Payment Settlement & Trigger Recalculation
* Switch back to **"Admin / Manager"**.
* Click **"+ Record Payment"**.
* Select an unpaid bill, enter a partial payment amount (e.g. ₹2,000), and submit.
* Verify that the bill status updates to `PARTIAL`, arrears on the flat decrease, and an entry is logged in `audit_transactions`.
* Pay the remaining balance and verify the bill status transitions to `PAID`.

### Step 7: Automated QA Test Execution
Run the automated test suites from the command line:

```powershell
# Run the complete 24-test QA test suite
python scripts/run_full_qa_suite.py

# Run the 7-test deep financial and monthly billing integrity suite
python scripts/test_deep_integrity.py
```

Both suites should exit with **100% PASS (0 Failed)**.

---

## 📁 Checkpoint Directory Structure

All stable deliverables, screenshots, schemas, and test suites are preserved in [`checkpoint_final/`](checkpoint_final/):

```
c:\Users\akash\Downloads\DBMS\checkpoint_final\
├── README.md                      # Complete project documentation
├── database\
│   ├── setup_complete.sql         # Full DDL, Triggers, Procedures, Views, and Seed Data
│   ├── schema.sql                 # Pure schema definitions
│   └── seed.sql                   # Initial seed dataset
├── screenshots\
│   ├── admin_dashboard.png        # Admin / Manager full dashboard capture
│   ├── resident_dashboard.png     # Resident portal (Flat A-402) capture
│   ├── security_dashboard.png     # Security Guard Gate Desk capture
│   └── maintenance_dashboard.png  # Maintenance Staff work order capture
├── qa_reports\
│   ├── qa_summary.md              # High-level executive QA summary
│   ├── qa_audit_results.json      # Machine-readable 24-test audit results
│   └── integrity_audit_results.json # Machine-readable 7-test financial integrity results
└── test_scripts\
    ├── run_full_qa_suite.py       # Full regression test script
    ├── test_deep_integrity.py     # Payment constraints & billing idempotency script
    ├── test_supabase_roles.py     # Role-based RLS authorization script
    └── capture_screenshots.py     # Headless screenshot automation script
```

---

## 🛡️ License & Academic Integrity
Developed as a capstone Database Management Systems project. All rights reserved.
