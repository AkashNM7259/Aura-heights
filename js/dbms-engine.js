/**
 * High-Fidelity DBMS Simulation Engine
 * Executes PostgreSQL Triggers, Stored Procedures, and Analytical Views
 * exactly matching the schema.sql logic.
 */

const DBMSEngine = {
  /**
   * DBMS FEATURE 1: PAYMENT TRIGGER SIMULATION (trg_after_payment_insert)
   * Automatically updates maintenance_bills.paid_amount, sets status to 'PAID' or 'PARTIAL',
   * adjusts flat arrears, and inserts an audit log into audit_transactions.
   * Fully supports partial payments!
   */
  recordPayment({ billId, amountPaid, paymentMethod, transactionRef, notes }) {
    const bill = State.data.maintenance_bills.find(b => b.id === billId);
    if (!bill) {
      throw new Error(`Target maintenance bill not found: ${billId}`);
    }

    const flat = State.data.flats.find(f => f.id === bill.flat_id);
    const amount = parseFloat(amountPaid);
    if (isNaN(amount) || amount <= 0) {
      throw new Error('Payment amount must be greater than zero');
    }

    const oldStatus = bill.status;
    const oldPaid = parseFloat(bill.paid_amount || 0);
    const newPaid = oldPaid + amount;
    const remainingBalance = bill.total_amount - newPaid;

    // Determine new bill status
    let newStatus = 'PARTIAL';
    if (remainingBalance <= 0) {
      newStatus = 'PAID';
    }

    // 1. Update the bill
    bill.paid_amount = newPaid;
    bill.status = newStatus;

    // 2. Generate Receipt ID
    const receiptNum = `RCP-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;

    // 3. Create Payment record
    const paymentRecord = {
      id: 'p_' + Date.now(),
      receipt_number: receiptNum,
      bill_id: bill.id,
      flat_id: bill.flat_id,
      resident_id: bill.resident_id,
      amount_paid: amount,
      payment_method: paymentMethod || 'UPI',
      transaction_reference: transactionRef || `TXN/${Date.now()}`,
      payment_date: new Date().toISOString().replace('T', ' ').substring(0, 19),
      notes: notes || 'Maintenance payment'
    };
    State.data.payments.unshift(paymentRecord);

    // 4. Update flat arrears
    if (flat) {
      const allUnpaidBills = State.data.maintenance_bills.filter(b => b.flat_id === flat.id && b.status !== 'PAID');
      const totalOutstanding = allUnpaidBills.reduce((sum, b) => sum + (b.total_amount - (b.paid_amount || 0)), 0);
      flat.current_arrears = Math.max(0, totalOutstanding);
    }

    // 5. Automated Trigger inserts into Audit_Transactions
    const auditRecord = {
      id: 'aud_' + Date.now(),
      event_type: 'PAYMENT_RECORDED',
      table_name: 'payments',
      record_id: paymentRecord.id,
      performed_by: 'trg_after_payment_insert',
      created_at: new Date().toISOString().replace('T', ' ').substring(0, 19),
      details: {
        receipt_number: receiptNum,
        bill_number: bill.bill_number,
        flat_number: flat ? flat.flat_number : 'N/A',
        amount_paid: amount,
        payment_method: paymentMethod,
        old_status: oldStatus,
        new_status: newStatus,
        total_amount: bill.total_amount,
        new_total_paid: newPaid,
        remaining_balance: Math.max(0, remainingBalance),
        transaction_reference: paymentRecord.transaction_reference,
        execution_note: newStatus === 'PAID'
          ? 'Bill fully settled. Status updated to PAID.'
          : `Partial payment recorded. Outstanding balance: ₹${remainingBalance.toLocaleString('en-IN')}`
      }
    };
    State.data.audit_transactions.unshift(auditRecord);

    State.save();

    return {
      payment: paymentRecord,
      bill,
      audit: auditRecord,
      isFullyPaid: newStatus === 'PAID',
      remainingBalance: Math.max(0, remainingBalance)
    };
  },

  /**
   * DBMS FEATURE 2: MONTHLY STORED PROCEDURE (generate_monthly_maintenance_bills)
   * Dynamically calculates bills:
   *   Base charge = Flat sq.ft * ratePerSqft
   *   Utility charge = fixed (₹1,200)
   *   Arrears = sum of previous unpaid balances
   *   Total = Base + Utility + Arrears
   */
  generateMonthlyBills({ billingMonth, ratePerSqft = 3.50, utilityCharge = 1200.00 }) {
    let generatedCount = 0;
    let totalBilled = 0;
    let totalArrearsCarried = 0;

    const [year, month] = billingMonth.split('-');
    const dueDateStr = `${year}-${month}-15`;

    State.data.flats.forEach(flat => {
      // Check if bill already exists for this flat and month
      const exists = State.data.maintenance_bills.some(
        b => b.flat_id === flat.id && b.billing_month.startsWith(`${year}-${month}`)
      );

      if (!exists && flat.occupancy_status !== 'VACANT') {
        const baseCharge = Math.round(flat.square_footage * ratePerSqft);
        
        // Calculate prior arrears
        const priorBills = State.data.maintenance_bills.filter(
          b => b.flat_id === flat.id && b.billing_month < `${billingMonth}-01` && b.status !== 'PAID'
        );
        const arrears = priorBills.reduce((sum, b) => sum + (b.total_amount - (b.paid_amount || 0)), 0);

        const totalAmount = baseCharge + utilityCharge + arrears;
        const resident = State.data.residents.find(r => r.flat_id === flat.id);

        const newBill = {
          id: 'mb_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
          bill_number: `BILL-${year}${month}-${flat.flat_number.replace('-', '')}`,
          flat_id: flat.id,
          resident_id: resident ? resident.id : null,
          billing_month: `${billingMonth}-01`,
          base_charge: baseCharge,
          utility_sinking_fund: utilityCharge,
          arrears_amount: arrears,
          total_amount: totalAmount,
          paid_amount: 0.00,
          due_date: dueDateStr,
          status: 'UNPAID'
        };

        State.data.maintenance_bills.unshift(newBill);

        generatedCount++;
        totalBilled += totalAmount;
        totalArrearsCarried += arrears;
      }
    });

    // Record procedure execution in Audit_Transactions
    const auditRecord = {
      id: 'aud_' + Date.now(),
      event_type: 'BILL_GENERATED',
      table_name: 'maintenance_bills',
      record_id: 'batch_' + billingMonth,
      performed_by: 'generate_monthly_maintenance_bills',
      created_at: new Date().toISOString().replace('T', ' ').substring(0, 19),
      details: {
        billing_month: `${billingMonth}-01`,
        rate_per_sqft: ratePerSqft,
        utility_charge: utilityCharge,
        bills_created: generatedCount,
        total_amount_billed: totalBilled,
        arrears_carried_over: totalArrearsCarried,
        timestamp: new Date().toISOString()
      }
    };
    State.data.audit_transactions.unshift(auditRecord);

    State.save();

    return {
      generatedCount,
      totalBilled,
      totalArrearsCarried
    };
  },

  /**
   * DBMS FEATURE 3: DEFAULTERS DASHBOARD VIEW (Defaulters_Dashboard_View)
   * Combines residents, flats, and maintenance bills to show overdue balances
   * above a configurable threshold.
   */
  getDefaultersView(threshold = 5000) {
    const today = new Date();
    const defaultersMap = new Map();

    State.data.maintenance_bills.forEach(bill => {
      const isOverdue = bill.status === 'OVERDUE' || 
        ((bill.status === 'UNPAID' || bill.status === 'PARTIAL') && new Date(bill.due_date) < today);

      if (isOverdue) {
        const flat = State.data.flats.find(f => f.id === bill.flat_id);
        const resident = State.data.residents.find(r => r.flat_id === bill.flat_id);
        const block = flat ? State.data.blocks.find(b => b.id === flat.block_id) : null;
        const pending = bill.total_amount - (bill.paid_amount || 0);

        if (!defaultersMap.has(bill.flat_id)) {
          defaultersMap.set(bill.flat_id, {
            flat_id: bill.flat_id,
            flat_number: flat ? flat.flat_number : 'Unknown',
            block_code: block ? block.block_code : '',
            block_name: block ? block.name : '',
            square_footage: flat ? flat.square_footage : 0,
            occupancy_status: flat ? flat.occupancy_status : '',
            resident_id: resident ? resident.id : null,
            resident_name: resident ? resident.full_name : 'Vacant / Unassigned',
            resident_phone: resident ? resident.phone : '-',
            resident_email: resident ? resident.email : '-',
            resident_type: resident ? resident.resident_type : 'N/A',
            unpaid_bills_count: 0,
            total_overdue_balance: 0,
            oldest_due_date: bill.due_date,
            max_days_overdue: 0
          });
        }

        const entry = defaultersMap.get(bill.flat_id);
        entry.unpaid_bills_count += 1;
        entry.total_overdue_balance += pending;

        if (new Date(bill.due_date) < new Date(entry.oldest_due_date)) {
          entry.oldest_due_date = bill.due_date;
        }

        const diffDays = Math.max(0, Math.floor((today - new Date(bill.due_date)) / (1000 * 60 * 60 * 24)));
        if (diffDays > entry.max_days_overdue) {
          entry.max_days_overdue = diffDays;
        }
      }
    });

    const results = [];
    for (const entry of defaultersMap.values()) {
      if (entry.total_overdue_balance >= threshold) {
        // Calculate severity level
        let severity = 'RECENT_OVERDUE';
        if (entry.max_days_overdue > 90) severity = 'CRITICAL_90_PLUS';
        else if (entry.max_days_overdue > 60) severity = 'SERIOUS_60_PLUS';
        else if (entry.max_days_overdue > 30) severity = 'MODERATE_30_PLUS';

        entry.defaulter_severity = severity;
        results.push(entry);
      }
    }

    return results.sort((a, b) => b.total_overdue_balance - a.total_overdue_balance);
  }
};
