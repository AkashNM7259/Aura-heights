/**
 * State Management & Reactive Local Store
 * Matches the Supabase schema and provides instant reactive updates.
 */

const STORAGE_KEY = 'aura_residence_db_v1';

const INITIAL_DATA = {
  blocks: [
    { id: 'b1', block_code: 'TOWER-A', name: 'Emerald Heights', total_floors: 8, total_flats: 32 },
    { id: 'b2', block_code: 'TOWER-B', name: 'Sapphire Court', total_floors: 8, total_flats: 32 },
    { id: 'b3', block_code: 'TOWER-C', name: 'Ruby Crest', total_floors: 8, total_flats: 32 },
    { id: 'b4', block_code: 'TOWER-D', name: 'Amber Palms', total_floors: 8, total_flats: 32 }
  ],
  flats: [
    { id: 'f101', block_id: 'b1', flat_number: 'A-101', floor_number: 1, square_footage: 1450, bhk_configuration: '3BHK', occupancy_status: 'OWNER_OCCUPIED', current_arrears: 0.00 },
    { id: 'f102', block_id: 'b1', flat_number: 'A-201', floor_number: 2, square_footage: 1650, bhk_configuration: '3BHK', occupancy_status: 'TENANT_OCCUPIED', current_arrears: 6975.00 },
    { id: 'f103', block_id: 'b1', flat_number: 'A-302', floor_number: 3, square_footage: 1850, bhk_configuration: '3BHK', occupancy_status: 'OWNER_OCCUPIED', current_arrears: 0.00 },
    { id: 'f104', block_id: 'b1', flat_number: 'A-402', floor_number: 4, square_footage: 1650, bhk_configuration: '3BHK', occupancy_status: 'OWNER_OCCUPIED', current_arrears: 2975.00 },
    { id: 'f105', block_id: 'b1', flat_number: 'A-501', floor_number: 5, square_footage: 2400, bhk_configuration: '4BHK', occupancy_status: 'OWNER_OCCUPIED', current_arrears: 14200.00 },
    { id: 'f106', block_id: 'b1', flat_number: 'A-801', floor_number: 8, square_footage: 3100, bhk_configuration: 'Penthouse', occupancy_status: 'VACANT', current_arrears: 0.00 },
    { id: 'f201', block_id: 'b2', flat_number: 'B-104', floor_number: 1, square_footage: 1150, bhk_configuration: '2BHK', occupancy_status: 'OWNER_OCCUPIED', current_arrears: 0.00 },
    { id: 'f202', block_id: 'b2', flat_number: 'B-203', floor_number: 2, square_footage: 1250, bhk_configuration: '2BHK', occupancy_status: 'TENANT_OCCUPIED', current_arrears: 5575.00 },
    { id: 'f203', block_id: 'b2', flat_number: 'B-404', floor_number: 4, square_footage: 1500, bhk_configuration: '3BHK', occupancy_status: 'OWNER_OCCUPIED', current_arrears: 0.00 },
    { id: 'f301', block_id: 'b3', flat_number: 'C-102', floor_number: 1, square_footage: 1250, bhk_configuration: '2BHK', occupancy_status: 'OWNER_OCCUPIED', current_arrears: 0.00 },
    { id: 'f302', block_id: 'b3', flat_number: 'C-301', floor_number: 3, square_footage: 1750, bhk_configuration: '3BHK', occupancy_status: 'TENANT_OCCUPIED', current_arrears: 8350.00 },
    { id: 'f401', block_id: 'b4', flat_number: 'D-202', floor_number: 2, square_footage: 850, bhk_configuration: '1BHK', occupancy_status: 'OWNER_OCCUPIED', current_arrears: 0.00 },
    { id: 'f402', block_id: 'b4', flat_number: 'D-601', floor_number: 6, square_footage: 2100, bhk_configuration: '4BHK', occupancy_status: 'VACANT', current_arrears: 0.00 }
  ],
  residents: [
    { id: 'r1', flat_id: 'f101', full_name: 'Rajesh K. Sharma', email: 'rajesh.sharma@example.com', phone: '+91 98201 45892', emergency_contact: '+91 98201 45899', resident_type: 'OWNER', move_in_date: '2022-04-15', kyc_verified: true },
    { id: 'r2', flat_id: 'f102', full_name: 'Priya Venkatesh', email: 'priya.v@example.com', phone: '+91 94481 23901', emergency_contact: '+91 94481 23900', resident_type: 'TENANT', move_in_date: '2023-08-01', kyc_verified: true },
    { id: 'r3', flat_id: 'f103', full_name: 'Dr. Anand Deshmukh', email: 'anand.deshmukh@example.com', phone: '+91 99220 78114', emergency_contact: '+91 99220 78119', resident_type: 'OWNER', move_in_date: '2021-11-10', kyc_verified: true },
    { id: 'r4', flat_id: 'f104', full_name: 'Sunita & Vikram Malhotra', email: 'vikram.m@example.com', phone: '+91 98190 67234', emergency_contact: '+91 98190 67230', resident_type: 'OWNER', move_in_date: '2020-02-14', kyc_verified: true },
    { id: 'r5', flat_id: 'f105', full_name: 'Karthik Subbaraj', email: 'karthik.s@example.com', phone: '+91 97400 55192', emergency_contact: '+91 97400 55190', resident_type: 'OWNER', move_in_date: '2023-01-20', kyc_verified: true },
    { id: 'r6', flat_id: 'f201', full_name: 'Meera Nambiar', email: 'meera.n@example.com', phone: '+91 96321 00982', emergency_contact: '+91 96321 00980', resident_type: 'OWNER', move_in_date: '2022-09-05', kyc_verified: true },
    { id: 'r7', flat_id: 'f202', full_name: 'Aditya Roy & Tanvi Sen', email: 'aditya.roy@example.com', phone: '+91 91672 88412', emergency_contact: '+91 91672 88410', resident_type: 'TENANT', move_in_date: '2024-03-12', kyc_verified: true },
    { id: 'r8', flat_id: 'f203', full_name: 'Hitesh Patel', email: 'hitesh.patel@example.com', phone: '+91 98790 33419', emergency_contact: '+91 98790 33410', resident_type: 'OWNER', move_in_date: '2021-06-25', kyc_verified: true },
    { id: 'r9', flat_id: 'f301', full_name: 'Rohan Gupta', email: 'rohan.gupta@example.com', phone: '+91 98112 55901', emergency_contact: '+91 98112 55909', resident_type: 'OWNER', move_in_date: '2023-10-01', kyc_verified: true },
    { id: 'r10', flat_id: 'f302', full_name: 'Sameer Verma', email: 'sameer.verma@example.com', phone: '+91 99887 66554', emergency_contact: '+91 99887 66550', resident_type: 'TENANT', move_in_date: '2023-05-18', kyc_verified: true },
    { id: 'r11', flat_id: 'f401', full_name: 'Deepa Nair', email: 'deepa.nair@example.com', phone: '+91 94470 11223', emergency_contact: '+91 94470 11220', resident_type: 'OWNER', move_in_date: '2024-01-10', kyc_verified: true }
  ],
  vehicles: [
    { id: 'v1', resident_id: 'r1', flat_id: 'f101', registration_number: 'MH-02-CB-4890', vehicle_type: '4-Wheeler Car', make_model: 'Honda City (Pearl White)', parking_slot: 'B1-P12', rfid_tag: 'TAG-99214-A' },
    { id: 'v2', resident_id: 'r2', flat_id: 'f102', registration_number: 'KA-01-MJ-9912', vehicle_type: '4-Wheeler Car', make_model: 'Hyundai Creta (Silver)', parking_slot: 'B1-P15', rfid_tag: 'TAG-88123-B' },
    { id: 'v3', resident_id: 'r3', flat_id: 'f103', registration_number: 'MH-12-RS-3301', vehicle_type: 'EV Car', make_model: 'Tata Nexon EV (Teal)', parking_slot: 'EV-P04 (7.2kW)', rfid_tag: 'TAG-77192-C' },
    { id: 'v4', resident_id: 'r4', flat_id: 'f104', registration_number: 'DL-04-CA-7788', vehicle_type: '4-Wheeler Car', make_model: 'Toyota Hyryder (Grey)', parking_slot: 'B1-P24', rfid_tag: 'TAG-66281-D' },
    { id: 'v5', resident_id: 'r4', flat_id: 'f104', registration_number: 'DL-04-SA-1122', vehicle_type: '2-Wheeler Bike', make_model: 'Ather 450X (Space Grey)', parking_slot: 'B1-2W-08', rfid_tag: 'TAG-55102-E' },
    { id: 'v6', resident_id: 'r5', flat_id: 'f105', registration_number: 'KA-05-MM-2200', vehicle_type: '4-Wheeler Car', make_model: 'BMW 330Li (Portimao)', parking_slot: 'B2-P01', rfid_tag: 'TAG-44199-F' },
    { id: 'v7', resident_id: 'r6', flat_id: 'f201', registration_number: 'KL-07-CD-5050', vehicle_type: '2-Wheeler Bike', make_model: 'Royal Enfield Classic 350', parking_slot: 'B1-2W-14', rfid_tag: 'TAG-33201-G' },
    { id: 'v8', resident_id: 'r8', flat_id: 'f203', registration_number: 'GJ-01-AB-8910', vehicle_type: '4-Wheeler Car', make_model: 'Maruti Grand Vitara', parking_slot: 'B2-P19', rfid_tag: 'TAG-22104-H' }
  ],
  maintenance_bills: [
    { id: 'mb1', bill_number: 'BILL-202611-A101', flat_id: 'f101', resident_id: 'r1', billing_month: '2026-11-01', base_charge: 5075.00, utility_sinking_fund: 1200.00, arrears_amount: 0.00, total_amount: 6275.00, paid_amount: 6275.00, due_date: '2026-11-15', status: 'PAID' },
    { id: 'mb2', bill_number: 'BILL-202611-A201', flat_id: 'f102', resident_id: 'r2', billing_month: '2026-11-01', base_charge: 5775.00, utility_sinking_fund: 1200.00, arrears_amount: 0.00, total_amount: 6975.00, paid_amount: 0.00, due_date: '2026-11-15', status: 'OVERDUE' },
    { id: 'mb3', bill_number: 'BILL-202611-A302', flat_id: 'f103', resident_id: 'r3', billing_month: '2026-11-01', base_charge: 6475.00, utility_sinking_fund: 1200.00, arrears_amount: 0.00, total_amount: 7675.00, paid_amount: 7675.00, due_date: '2026-11-15', status: 'PAID' },
    { id: 'mb4', bill_number: 'BILL-202611-A402', flat_id: 'f104', resident_id: 'r4', billing_month: '2026-11-01', base_charge: 5775.00, utility_sinking_fund: 1200.00, arrears_amount: 0.00, total_amount: 6975.00, paid_amount: 4000.00, due_date: '2026-11-20', status: 'PARTIAL' },
    { id: 'mb5', bill_number: 'BILL-202611-A501', flat_id: 'f105', resident_id: 'r5', billing_month: '2026-11-01', base_charge: 8400.00, utility_sinking_fund: 1200.00, arrears_amount: 4600.00, total_amount: 14200.00, paid_amount: 0.00, due_date: '2026-11-10', status: 'OVERDUE' },
    { id: 'mb6', bill_number: 'BILL-202611-B104', flat_id: 'f201', resident_id: 'r6', billing_month: '2026-11-01', base_charge: 4025.00, utility_sinking_fund: 1200.00, arrears_amount: 0.00, total_amount: 5225.00, paid_amount: 5225.00, due_date: '2026-11-15', status: 'PAID' },
    { id: 'mb7', bill_number: 'BILL-202611-B203', flat_id: 'f202', resident_id: 'r7', billing_month: '2026-11-01', base_charge: 4375.00, utility_sinking_fund: 1200.00, arrears_amount: 0.00, total_amount: 5575.00, paid_amount: 0.00, due_date: '2026-11-15', status: 'OVERDUE' },
    { id: 'mb8', bill_number: 'BILL-202611-B404', flat_id: 'f203', resident_id: 'r8', billing_month: '2026-11-01', base_charge: 5250.00, utility_sinking_fund: 1200.00, arrears_amount: 0.00, total_amount: 6450.00, paid_amount: 6450.00, due_date: '2026-11-15', status: 'PAID' },
    { id: 'mb9', bill_number: 'BILL-202611-C102', flat_id: 'f301', resident_id: 'r9', billing_month: '2026-11-01', base_charge: 4375.00, utility_sinking_fund: 1200.00, arrears_amount: 0.00, total_amount: 5575.00, paid_amount: 5575.00, due_date: '2026-11-15', status: 'PAID' },
    { id: 'mb10', bill_number: 'BILL-202611-C301', flat_id: 'f302', resident_id: 'r10', billing_month: '2026-11-01', base_charge: 6125.00, utility_sinking_fund: 1200.00, arrears_amount: 1025.00, total_amount: 8350.00, paid_amount: 0.00, due_date: '2026-11-12', status: 'OVERDUE' },
    { id: 'mb11', bill_number: 'BILL-202611-D202', flat_id: 'f401', resident_id: 'r11', billing_month: '2026-11-01', base_charge: 2975.00, utility_sinking_fund: 1200.00, arrears_amount: 0.00, total_amount: 4175.00, paid_amount: 4175.00, due_date: '2026-11-15', status: 'PAID' }
  ],
  payments: [
    { id: 'p1', receipt_number: 'RCP-2026-1101', bill_id: 'mb1', flat_id: 'f101', resident_id: 'r1', amount_paid: 6275.00, payment_method: 'UPI', transaction_reference: 'UPI/HDFC/6321908210', payment_date: '2026-11-04 10:15:00', notes: 'Full maintenance settlement Nov 2026' },
    { id: 'p2', receipt_number: 'RCP-2026-1102', bill_id: 'mb3', flat_id: 'f103', resident_id: 'r3', amount_paid: 7675.00, payment_method: 'NET_BANKING', transaction_reference: 'NEFT/ICIC/88129031', payment_date: '2026-11-05 14:30:00', notes: 'Automated ECS mandate payment' },
    { id: 'p3', receipt_number: 'RCP-2026-1103', bill_id: 'mb4', flat_id: 'f104', resident_id: 'r4', amount_paid: 4000.00, payment_method: 'UPI', transaction_reference: 'UPI/SBIN/5501928410', payment_date: '2026-11-06 18:22:00', notes: 'Partial installment payment for Nov 2026' },
    { id: 'p4', receipt_number: 'RCP-2026-1104', bill_id: 'mb6', flat_id: 'f201', resident_id: 'r6', amount_paid: 5225.00, payment_method: 'CARD', transaction_reference: 'POS/VISA/9901324', payment_date: '2026-11-07 11:45:00', notes: 'Paid at society clubhouse terminal' },
    { id: 'p5', receipt_number: 'RCP-2026-1105', bill_id: 'mb8', flat_id: 'f203', resident_id: 'r8', amount_paid: 6450.00, payment_method: 'CHEQUE', transaction_reference: 'CHQ-890122/AXIS', payment_date: '2026-11-08 16:10:00', notes: 'Cleared Axis Bank Cheque' },
    { id: 'p6', receipt_number: 'RCP-2026-1106', bill_id: 'mb9', flat_id: 'f301', resident_id: 'r9', amount_paid: 5575.00, payment_method: 'UPI', transaction_reference: 'UPI/PAYTM/7721094', payment_date: '2026-11-09 09:12:00', notes: 'GPay transaction' },
    { id: 'p7', receipt_number: 'RCP-2026-1107', bill_id: 'mb11', flat_id: 'f401', resident_id: 'r11', amount_paid: 4175.00, payment_method: 'NET_BANKING', transaction_reference: 'NEFT/KKBK/112904', payment_date: '2026-11-10 13:00:00', notes: 'Kotak NetBanking' }
  ],
  audit_transactions: [
    {
      id: 'aud1',
      event_type: 'PAYMENT_RECORDED',
      table_name: 'payments',
      record_id: 'p3',
      performed_by: 'trg_after_payment_insert',
      created_at: '2026-11-06 18:22:05',
      details: {
        receipt_number: 'RCP-2026-1103',
        amount_paid: 4000.00,
        old_status: 'UNPAID',
        new_status: 'PARTIAL',
        total_amount: 6975.00,
        remaining_balance: 2975.00,
        payment_method: 'UPI'
      }
    },
    {
      id: 'aud2',
      event_type: 'PAYMENT_RECORDED',
      table_name: 'payments',
      record_id: 'p1',
      performed_by: 'trg_after_payment_insert',
      created_at: '2026-11-04 10:15:02',
      details: {
        receipt_number: 'RCP-2026-1101',
        amount_paid: 6275.00,
        old_status: 'UNPAID',
        new_status: 'PAID',
        total_amount: 6275.00,
        remaining_balance: 0.00,
        payment_method: 'UPI'
      }
    },
    {
      id: 'aud3',
      event_type: 'BILL_GENERATED',
      table_name: 'maintenance_bills',
      record_id: 'batch-2026-11',
      performed_by: 'generate_monthly_maintenance_bills',
      created_at: '2026-11-01 00:05:00',
      details: {
        billing_month: '2026-11-01',
        rate_per_sqft: 3.50,
        bills_created: 11,
        total_amount_billed: 77350.00,
        arrears_carried_over: 5625.00
      }
    }
  ],
  maintenance_staff: [
    { id: 's1', full_name: 'Ramesh Jadhav', role: 'Electrician', phone: '+91 98210 33201', email: 'ramesh.j@auraheights.org', is_active: true },
    { id: 's2', full_name: 'Ganesh Shinde', role: 'Plumber', phone: '+91 97654 11209', email: 'ganesh.s@auraheights.org', is_active: true },
    { id: 's3', full_name: 'Satish Kumar', role: 'Lift Technician', phone: '+91 98801 44521', email: 'satish.k@auraheights.org', is_active: true },
    { id: 's4', full_name: 'Bahadur Thapa', role: 'Chief Security Guard', phone: '+91 98330 66782', email: 'security.main@auraheights.org', is_active: true },
    { id: 's5', full_name: 'Manju Devi', role: 'Housekeeping Supervisor', phone: '+91 94112 88990', email: 'housekeeping@auraheights.org', is_active: true },
    { id: 's6', full_name: 'Arun Swamy', role: 'Facility Manager', phone: '+91 98200 11234', email: 'manager@auraheights.org', is_active: true }
  ],
  staff_shifts: [
    { id: 'ss1', staff_id: 's1', shift_name: 'MORNING', start_time: '06:00', end_time: '14:00', assigned_date: '2026-11-16' },
    { id: 'ss2', staff_id: 's2', shift_name: 'GENERAL', start_time: '09:00', end_time: '18:00', assigned_date: '2026-11-16' },
    { id: 'ss3', staff_id: 's3', shift_name: 'EVENING', start_time: '14:00', end_time: '22:00', assigned_date: '2026-11-16' },
    { id: 'ss4', staff_id: 's4', shift_name: 'MORNING', start_time: '06:00', end_time: '18:00', assigned_date: '2026-11-16' },
    { id: 'ss5', staff_id: 's5', shift_name: 'MORNING', start_time: '07:00', end_time: '15:00', assigned_date: '2026-11-16' },
    { id: 'ss6', staff_id: 's6', shift_name: 'GENERAL', start_time: '09:30', end_time: '18:30', assigned_date: '2026-11-16' }
  ],
  complaints: [
    { id: 'c1', ticket_number: 'CMP-2026-101', flat_id: 'f104', resident_id: 'r4', assigned_staff_id: 's2', category: 'Plumbing', title: 'Master bathroom flush valve leaking continuously', description: 'Water is seeping into the false ceiling of lower flat. Needs urgent gasket replacement.', priority: 'HIGH', status: 'IN_PROGRESS', resolution_notes: 'Plumber Ganesh inspected at 11am; ordered replacement silicone seal.', created_at: '2026-11-15 08:30:00' },
    { id: 'c2', ticket_number: 'CMP-2026-102', flat_id: 'f105', resident_id: 'r5', assigned_staff_id: 's1', category: 'Electrical', title: 'Frequent MCB trip when running AC unit in bedroom', description: 'The main 32A breaker trips every 45 minutes when dual split AC is turned on.', priority: 'HIGH', status: 'OPEN', resolution_notes: '', created_at: '2026-11-16 09:15:00' },
    { id: 'c3', ticket_number: 'CMP-2026-103', flat_id: 'f201', resident_id: 'r6', assigned_staff_id: 's3', category: 'Elevator', title: 'Tower B Passenger Lift #2 jerky stop at 4th floor', description: 'The lift car makes a squeaking vibration when leveling at Floor 4. Needs leveling sensor calibration.', priority: 'EMERGENCY', status: 'OPEN', resolution_notes: 'Escalated to Otis AMC contractor technician Satish.', created_at: '2026-11-16 11:00:00' },
    { id: 'c4', ticket_number: 'CMP-2026-104', flat_id: 'f301', resident_id: 'r9', assigned_staff_id: 's5', category: 'Housekeeping', title: 'Spill in 3rd floor corridor near garbage chute', description: 'Liquid waste spilled during morning collection has caused staining and unpleasant odor.', priority: 'MEDIUM', status: 'RESOLVED', resolution_notes: 'Corridor deep-cleaned and deodorized with lemon disinfectant by housekeeping team.', created_at: '2026-11-14 10:00:00' },
    { id: 'c5', ticket_number: 'CMP-2026-105', flat_id: 'f102', resident_id: 'r2', assigned_staff_id: 's4', category: 'Security', title: 'Unauthorized vehicle parked in allocated slot B1-P15', description: 'A black Scorpio was parked in my designated spot without visitor pass.', priority: 'LOW', status: 'RESOLVED', resolution_notes: 'Security alerted visitor; vehicle relocated to visitor bay V-04.', created_at: '2026-11-13 19:20:00' }
  ],
  visitor_logs: [
    { id: 'vl1', pass_number: 'VIS-2026-901', flat_id: 'f104', resident_id: 'r4', visitor_name: 'Arvind Sharma', phone: '+91 98101 23456', purpose: 'Guest', vehicle_number: 'DL-01-AA-9988', check_in_time: '2026-11-16 19:30:00', check_out_time: null, status: 'APPROVED' },
    { id: 'vl2', pass_number: 'VIS-2026-902', flat_id: 'f103', resident_id: 'r3', visitor_name: 'Swiggy Partner (Rahul M.)', phone: '+91 88990 01122', purpose: 'Food Delivery', vehicle_number: 'MH-12-PQ-4011', check_in_time: '2026-11-16 20:15:00', check_out_time: null, status: 'APPROVED' },
    { id: 'vl3', pass_number: 'VIS-2026-903', flat_id: 'f202', resident_id: 'r7', visitor_name: 'Urban Company AC Tech', phone: '+91 98450 77123', purpose: 'Home Service', vehicle_number: 'KA-04-EV-2020', check_in_time: '2026-11-16 15:00:00', check_out_time: '2026-11-16 17:30:00', status: 'CHECKED_OUT' },
    { id: 'vl4', pass_number: 'VIS-2026-904', flat_id: 'f101', resident_id: 'r1', visitor_name: 'Amazon Delivery Courier', phone: '+91 97120 44321', purpose: 'Parcel Delivery', vehicle_number: 'MH-02-BA-1290', check_in_time: '2026-11-16 16:10:00', check_out_time: '2026-11-16 16:35:00', status: 'CHECKED_OUT' },
    { id: 'vl5', pass_number: 'VIS-2026-905', flat_id: 'f301', resident_id: 'r9', visitor_name: 'Suresh & Preeti Bansal', phone: '+91 98221 66778', purpose: 'Family Guest', vehicle_number: 'MH-14-GH-6611', check_in_time: '2026-11-16 20:45:00', check_out_time: null, status: 'APPROVED' },
    { id: 'vl6', pass_number: 'VIS-2026-906', flat_id: 'f105', resident_id: 'r5', visitor_name: 'Unknown Solar Promoter', phone: '+91 99000 00000', purpose: 'Solicitation', vehicle_number: '', check_in_time: '2026-11-16 14:00:00', check_out_time: '2026-11-16 14:02:00', status: 'DENIED' }
  ],
  amenity_bookings: [
    { id: 'ab1', booking_code: 'BK-2026-401', amenity_name: 'Clubhouse Banquet Hall', flat_id: 'f104', resident_id: 'r4', booking_date: '2026-11-22', start_time: '18:00', end_time: '23:00', guest_count: 45, booking_fee: 2500.00, status: 'CONFIRMED' },
    { id: 'ab2', booking_code: 'BK-2026-402', amenity_name: 'Tennis Court', flat_id: 'f101', resident_id: 'r1', booking_date: '2026-11-17', start_time: '06:30', end_time: '08:00', guest_count: 2, booking_fee: 0.00, status: 'CONFIRMED' },
    { id: 'ab3', booking_code: 'BK-2026-403', amenity_name: 'Rooftop BBQ Lounge', flat_id: 'f103', resident_id: 'r3', booking_date: '2026-11-20', start_time: '19:00', end_time: '22:00', guest_count: 12, booking_fee: 1000.00, status: 'CONFIRMED' },
    { id: 'ab4', booking_code: 'BK-2026-404', amenity_name: 'Badminton Court #1', flat_id: 'f201', resident_id: 'r6', booking_date: '2026-11-17', start_time: '18:00', end_time: '19:30', guest_count: 4, booking_fee: 100.00, status: 'CONFIRMED' },
    { id: 'ab5', booking_code: 'BK-2026-405', amenity_name: 'Yoga & Fitness Studio', flat_id: 'f301', resident_id: 'r9', booking_date: '2026-11-18', start_time: '07:00', end_time: '08:30', guest_count: 8, booking_fee: 0.00, status: 'PENDING' }
  ],
  amenities_catalog: [
    { id: 'am1', name: 'Clubhouse Banquet Hall', class: 'banquet', capacity: 150, fee: 2500, feeUnit: 'per 5-hr slot', hours: '10:00 - 23:00', description: 'Air-conditioned banquet venue equipped with premium AV system and catering pantry.' },
    { id: 'am2', name: 'Infinity Swimming Pool', class: 'pool', capacity: 25, fee: 0, feeUnit: 'Free for residents', hours: '06:00 - 21:00', description: 'Temperature-controlled lap pool and kids paddling pool with certified lifeguard on duty.' },
    { id: 'am3', name: 'Tennis Court', class: 'tennis', capacity: 4, fee: 0, feeUnit: 'Free (booking req)', hours: '06:00 - 22:00', description: 'Floodlit ITF-spec synthetic surface tennis court with complimentary ball machine.' },
    { id: 'am4', name: 'Rooftop BBQ Lounge', class: 'bbq', capacity: 30, fee: 1000, feeUnit: 'per evening slot', hours: '18:00 - 23:00', description: 'Scenic rooftop deck with Weber gas grills, prep counter, and ambient twilight lighting.' },
    { id: 'am5', name: 'Badminton Court #1', class: 'badminton', capacity: 4, fee: 100, feeUnit: 'for evening lights', hours: '06:00 - 22:00', description: 'Indoor wooden sprung floor court with tournament grade BWF-certified LED lighting.' },
    { id: 'am6', name: 'Yoga & Fitness Studio', class: 'gym', capacity: 20, fee: 0, feeUnit: 'Free for residents', hours: '05:30 - 22:00', description: 'Equipped with sound system, mirrored walls, yoga mats, resistance bands, and kettlebells.' }
  ]
};

const State = {
  data: null,
  listeners: [],
  currentRole: 'admin',
  currentUserFlat: 'f104',
  currentResidentId: 'r4',
  isAuthenticated: false,
  authenticatedUser: null,

  init() {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored) {
        this.data = JSON.parse(stored);
      } else {
        this.data = JSON.parse(JSON.stringify(INITIAL_DATA));
        this.save();
      }
      const savedRole = localStorage.getItem('aura_current_role');
      if (savedRole && ['admin', 'resident', 'security', 'staff'].includes(savedRole.toLowerCase())) {
        this.currentRole = savedRole.toLowerCase();
      }
    } catch (e) {
      console.warn('LocalStorage error, using memory state:', e);
      this.data = JSON.parse(JSON.stringify(INITIAL_DATA));
    }
  },

  save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.data));
    } catch (e) {
      console.warn('Save failed:', e);
    }
    this.notify();
  },

  reset() {
    this.data = JSON.parse(JSON.stringify(INITIAL_DATA));
    this.save();
  },

  subscribe(callback) {
    this.listeners.push(callback);
    return () => {
      this.listeners = this.listeners.filter(cb => cb !== callback);
    };
  },

  notify() {
    this.listeners.forEach(cb => {
      try { cb(this.data); } catch (e) { console.error('Listener error:', e); }
    });
  },

  setRole(role) {
    const allowed = ['admin', 'resident', 'security', 'staff'];
    const r = String(role || 'admin').toLowerCase();
    if (!allowed.includes(r)) return;
    this.currentRole = r;
    try {
      localStorage.setItem('aura_current_role', r);
    } catch (e) {}
    this.notify();
  },

  setAuth(user, role) {
    const trustedRole = (role || 'resident').toLowerCase();
    this.isAuthenticated = true;
    this.currentRole = trustedRole;
    this.authenticatedUser = user ? { ...user, role: trustedRole } : null;
    this.notify();
  },

  clearAuth() {
    this.isAuthenticated = false;
    this.authenticatedUser = null;
    this.currentRole = 'resident';
    this.currentUserFlat = null;
    this.currentResidentId = null;
    try {
      localStorage.removeItem('aura_current_role');
      localStorage.removeItem('aura_auth_state');
      localStorage.removeItem(STORAGE_KEY);
    } catch (e) {}
    this.data = this.emptyData();
    this.notify();
  },

  // Entity Getters with Relationships
  getBlocks() {
    return this.data.blocks;
  },

  getFlats() {
    return this.data.flats.map(flat => {
      const block = this.data.blocks.find(b => b.id === flat.block_id);
      const resident = this.data.residents.find(r => r.flat_id === flat.id);
      return { ...flat, block, resident };
    });
  },

  getResidents() {
    return this.data.residents.map(resident => {
      const flat = this.data.flats.find(f => f.id === resident.flat_id);
      const block = flat ? this.data.blocks.find(b => b.id === flat.block_id) : null;
      const vehicles = this.data.vehicles.filter(v => v.resident_id === resident.id);
      return { ...resident, flat, block, vehicles };
    });
  },

  getVehicles() {
    return this.data.vehicles.map(v => {
      const resident = this.data.residents.find(r => r.id === v.resident_id);
      const flat = this.data.flats.find(f => f.id === v.flat_id);
      return { ...v, resident, flat };
    });
  },

  getMaintenanceBills() {
    return this.data.maintenance_bills.map(bill => {
      const flat = this.data.flats.find(f => f.id === bill.flat_id);
      const block = flat ? this.data.blocks.find(b => b.id === flat.block_id) : null;
      const resident = this.data.residents.find(r => r.id === bill.resident_id);
      return { ...bill, flat, block, resident };
    });
  },

  getPayments() {
    return this.data.payments.map(p => {
      const bill = this.data.maintenance_bills.find(b => b.id === p.bill_id);
      const flat = this.data.flats.find(f => f.id === p.flat_id);
      const resident = this.data.residents.find(r => r.id === p.resident_id);
      return { ...p, bill, flat, resident };
    });
  },

  getComplaints() {
    return this.data.complaints.map(c => {
      const flat = this.data.flats.find(f => f.id === c.flat_id);
      const resident = this.data.residents.find(r => r.id === c.resident_id);
      const staff = this.data.maintenance_staff.find(s => s.id === c.assigned_staff_id);
      return { ...c, flat, resident, staff };
    });
  },

  getStaff() {
    return this.data.maintenance_staff.map(s => {
      const shift = this.data.staff_shifts.find(ss => ss.staff_id === s.id);
      const assignedComplaints = this.data.complaints.filter(c => c.assigned_staff_id === s.id && c.status !== 'RESOLVED' && c.status !== 'CLOSED');
      return { ...s, shift, activeTaskCount: assignedComplaints.length };
    });
  },

  getVisitorLogs() {
    return this.data.visitor_logs.map(v => {
      const flat = this.data.flats.find(f => f.id === v.flat_id);
      const resident = this.data.residents.find(r => r.id === v.resident_id);
      return { ...v, flat, resident };
    });
  },

  getAmenityBookings() {
    return this.data.amenity_bookings.map(ab => {
      const flat = this.data.flats.find(f => f.id === ab.flat_id);
      const resident = this.data.residents.find(r => r.id === ab.resident_id);
      return { ...ab, flat, resident };
    });
  },

  getAuditLogs() {
    return [...this.data.audit_transactions].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  }
};

State.init();
