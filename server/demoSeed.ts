import type { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import { createUserAccount } from './auth.js';
import { getDb, uuid } from './db.js';
import type { FinancialCategory } from '../shared/types.js';

export function createDemoWorkspace(category: FinancialCategory): { userId: string; token: string } {
  const account = createUserAccount({
    email: `demo-${uuid()}@demo.finora.invalid`,
    password: randomBytes(32).toString('hex'),
    fullName: 'Aarav Sharma (Demo)',
    financialCategory: category,
    role: 'demo',
  });
  try {
    populateRichSampleData(getDb(), account.userId, category);
    return account;
  } catch (error) {
    getDb().prepare('DELETE FROM users WHERE user_id = ?').run(account.userId);
    throw error;
  }
}

export function populateRichSampleData(
  db: DatabaseSync,
  userId: string,
  category: FinancialCategory,
  fullName = 'Aarav Sharma (Demo)'
): void {
  const today = new Date();
  const y = today.getFullYear();
  const m = String(today.getMonth() + 1).padStart(2, '0');
  const prevMDate = new Date(y, today.getMonth() - 1, 1);
  const py = prevMDate.getFullYear();
  const pm = String(prevMDate.getMonth() + 1).padStart(2, '0');

  db.exec('BEGIN');
  try {
    db.prepare(
      `UPDATE user_profiles SET financial_category = ?, occupation = ?, onboarding_completed = 1 WHERE user_id = ?`
    ).run(
      category,
      category === 'Student'
        ? 'B.Tech Student'
        : category === 'Entrepreneur'
        ? 'Studio Founder'
        : category === 'Household'
        ? 'Family Finance Lead'
        : 'Software Engineer',
      userId
    );

    const txStmt = db.prepare(
      `INSERT INTO transactions
       (transaction_id, user_id, title, amount, transaction_type, category_id, transaction_date, payment_method, description, notes, source, classification_status, suggested_category_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    const sampleTxs: Array<[string, string, string, string, string, string, string, string, string]> = [
      ['Monthly Salary Credit', '85000.00', 'Income', 'cat-salary', `${y}-${m}-01`, 'Bank Transfer', 'Employer payroll NEFT', 'manual', 'accepted'],
      ['Previous Month Salary', '82000.00', 'Income', 'cat-salary', `${py}-${pm}-01`, 'Bank Transfer', 'Employer payroll NEFT', 'manual', 'accepted'],
      ['Apartment Rent', '18500.00', 'Expense', 'cat-rent', `${y}-${m}-03`, 'UPI', 'Monthly flat rent', 'manual', 'accepted'],
      ['Previous Month Rent', '18500.00', 'Expense', 'cat-rent', `${py}-${pm}-03`, 'UPI', 'Monthly flat rent', 'manual', 'accepted'],
      ['BigBasket Groceries', '4650.00', 'Expense', 'cat-food', `${y}-${m}-05`, 'UPI', 'Weekly fresh groceries', 'manual', 'accepted'],
      ['Swiggy Dinner Order', '620.00', 'Expense', 'cat-food', `${y}-${m}-08`, 'UPI', 'Unclassified card item', 'statement', 'pending'],
      ['ACT Fibernet Broadband', '1178.00', 'Expense', 'cat-bills', `${y}-${m}-09`, 'NetBanking', 'Monthly fiber internet', 'manual', 'accepted'],
      ['Metro & Uber Commute', '1450.00', 'Expense', 'cat-travel', `${y}-${m}-11`, 'UPI', 'Office commute', 'statement', 'pending'],
      ['Nifty 50 Index SIP', '12000.00', 'Investment Contribution', 'cat-savings', `${y}-${m}-12`, 'Auto-Debit', 'Monthly SIP', 'manual', 'accepted'],
      ['Amazon Electronics Refund', '1299.00', 'Refund', 'cat-shopping', `${y}-${m}-14`, 'Card', 'Returned headset refund', 'manual', 'accepted'],
      ['Self Savings Transfer', '10000.00', 'Internal Transfer', 'cat-savings', `${y}-${m}-15`, 'Bank Transfer', 'Moved to savings account', 'manual', 'accepted'],
      ['Apollo Pharmacy', '780.00', 'Expense', 'cat-medical', `${py}-${pm}-18`, 'UPI', 'Vitamins and medicines', 'manual', 'accepted'],
    ];

    for (const [title, amount, tType, catId, dt, method, desc, src, clsStatus] of sampleTxs) {
      txStmt.run(
        uuid(),
        userId,
        title,
        amount,
        tType,
        clsStatus === 'pending' ? null : catId,
        dt,
        method,
        desc,
        'Sample demo record',
        src,
        clsStatus,
        catId
      );
    }

    // Budgets
    const lastDay = new Date(y, today.getMonth() + 1, 0).getDate();
    const startDt = `${y}-${m}-01`;
    const endDt = `${y}-${m}-${String(lastDay).padStart(2, '0')}`;
    const bStmt = db.prepare(
      `INSERT INTO budgets (budget_id, user_id, category_id, budget_name, budget_amount, start_date, end_date, alert_threshold, rollover_enabled, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 'active')`
    );
    bStmt.run(uuid(), userId, 'cat-food', 'Food & Dining', '9000.00', startDt, endDt, 80);
    bStmt.run(uuid(), userId, 'cat-rent', 'Rent & Housing', '20000.00', startDt, endDt, 90);
    bStmt.run(uuid(), userId, 'cat-travel', 'Transport & Travel', '4000.00', startDt, endDt, 80);
    bStmt.run(uuid(), userId, 'cat-bills', 'Bills & Utilities', '3500.00', startDt, endDt, 85);

    // Emergency fund
    db.prepare(`UPDATE emergency_funds SET target_amount = '180000.00', current_amount = '95000.00' WHERE user_id = ?`).run(
      userId
    );

    // Goals
    const gStmt = db.prepare(
      `INSERT INTO goals (goal_id, user_id, goal_name, target_amount, saved_amount, target_date, priority, status, description)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?)`
    );
    gStmt.run(uuid(), userId, 'Home Downpayment Fund', '500000.00', '165000.00', `${y + 2}-03-31`, 'high', 'Long-term housing goal');
    gStmt.run(uuid(), userId, 'Laptop Upgrade', '95000.00', '52000.00', `${y + 1}-01-15`, 'medium', 'Workstation replacement');

    // Wishlist
    db.prepare(
      `INSERT INTO wishlist (wishlist_id, user_id, item_name, description, price, priority, target_date, status)
       VALUES (?, ?, 'Ergonomic Office Chair', 'Mesh chair for WFH setup', '18500.00', 'medium', ?, 'wanted')`
    ).run(uuid(), userId, `${y}-12-30`);

    // Bills
    const billStmt = db.prepare(
      `INSERT INTO bills (bill_id, user_id, bill_name, bill_category, amount, due_date, frequency, status, reminder_enabled, is_essential)
       VALUES (?, ?, ?, ?, ?, ?, 'monthly', ?, 1, ?)`
    );
    billStmt.run(uuid(), userId, 'BESCOM Electricity', 'Utilities', '1850.00', `${y}-${m}-28`, 'Upcoming', 1);
    billStmt.run(uuid(), userId, 'Jio Fiber + Mobile', 'Internet', '999.00', `${y}-${m}-25`, 'Due Today', 1);
    billStmt.run(uuid(), userId, 'OTT Bundle', 'Subscriptions', '499.00', `${y}-${m}-27`, 'Upcoming', 0);

    // Loan
    const loanId = uuid();
    db.prepare(
      `INSERT INTO loans (loan_id, user_id, loan_name, loan_type, principal_amount, interest_rate, emi_amount, payment_frequency, outstanding_balance, start_date, status)
       VALUES (?, ?, 'Education Loan (SBI)', 'Education', '400000.00', '8.50', '8200.00', 'monthly', '245000.00', '${py}-01-01', 'active')`
    ).run(loanId, userId);

    // Assets & Liabilities
    const aStmt = db.prepare(
      `INSERT INTO assets (asset_id, user_id, asset_name, asset_type, recorded_value, valuation_date) VALUES (?, ?, ?, ?, ?, ?)`
    );
    aStmt.run(uuid(), userId, 'HDFC Savings Account', 'Bank Balance', '112000.00', `${y}-${m}-15`);
    aStmt.run(uuid(), userId, 'Emergency Fixed Deposit', 'Fixed Deposit', '95000.00', `${y}-${m}-15`);
    aStmt.run(uuid(), userId, 'Nifty 50 Index Fund', 'Investment', '185000.00', `${y}-${m}-15`);
    aStmt.run(uuid(), userId, 'Digital Gold Holdings', 'Gold', '42000.00', `${y}-${m}-15`);

    db.prepare(
      `INSERT INTO liabilities (liability_id, user_id, liability_name, liability_type, outstanding_amount, recorded_date)
       VALUES (?, ?, 'SBI Education Loan', 'Loan', '245000.00', ?)`
    ).run(uuid(), userId, `${y}-${m}-15`);

    // Investments
    const invStmt = db.prepare(
      `INSERT INTO investments (investment_id, user_id, instrument_name, investment_type, invested_amount, current_value, units, purchase_date, is_simulated_quote)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`
    );
    invStmt.run(uuid(), userId, 'UTI Nifty 50 Index Direct', 'Mutual Fund', '150000.00', '185000.00', '1120.5', `${py}-04-10`);
    invStmt.run(uuid(), userId, 'Public Provident Fund (PPF)', 'PPF', '75000.00', '81400.00', '1', `${py}-04-01`);

    // Savings challenge
    db.prepare(
      `INSERT INTO savings_challenges (challenge_id, user_id, challenge_name, challenge_type, target_amount, saved_amount, duration_days, start_date, status)
       VALUES (?, ?, '30-Day No Impulse Shopping', 'No Unnecessary Shopping', '15000.00', '6500.00', 30, ?, 'active')`
    ).run(uuid(), userId, `${y}-${m}-01`);

    // Calendar events
    db.prepare(
      `INSERT INTO calendar_events (event_id, user_id, title, event_type, amount, event_date, notes)
       VALUES (?, ?, 'Salary Credit Day', 'Income', '85000.00', ?, 'Expected monthly payroll')`
    ).run(uuid(), userId, `${y}-${m}-01`);

    // Household
    const hhId = uuid();
    const ownerMemberId = uuid();
    const spouseMemberId = uuid();
    db.prepare(`INSERT INTO households (household_id, owner_user_id, household_name) VALUES (?, ?, 'Sharma Family Household')`).run(
      hhId,
      userId
    );
    db.prepare(
      `INSERT INTO household_members (member_id, household_id, user_id, member_name, member_email, role, permission_level, invitation_status)
       VALUES (?, ?, ?, ?, ?, 'owner', 'admin', 'accepted')`
    ).run(ownerMemberId, hhId, userId, fullName, 'demo@finora.in');
    db.prepare(
      `INSERT INTO household_members (member_id, household_id, user_id, member_name, member_email, role, permission_level, invitation_status)
       VALUES (?, ?, NULL, 'Priya Sharma', 'priya@finora.in', 'member', 'editor', 'accepted')`
    ).run(spouseMemberId, hhId);

    const shExpId = uuid();
    db.prepare(
      `INSERT INTO shared_expenses (shared_expense_id, household_id, paid_by_member_id, title, total_amount, split_method, expense_date)
       VALUES (?, ?, ?, 'Monthly Groceries & Utilities', '6400.00', 'equal', ?)`
    ).run(shExpId, hhId, ownerMemberId, `${y}-${m}-06`);
    db.prepare(
      `INSERT INTO shared_expense_splits (split_id, shared_expense_id, member_id, share_amount) VALUES (?, ?, ?, '3200.00')`
    ).run(uuid(), shExpId, ownerMemberId);
    db.prepare(
      `INSERT INTO shared_expense_splits (split_id, shared_expense_id, member_id, share_amount) VALUES (?, ?, ?, '3200.00')`
    ).run(uuid(), shExpId, spouseMemberId);

    // Smart alert
    db.prepare(
      `INSERT INTO alerts (alert_id, user_id, alert_type, alert_message, severity)
       VALUES (?, ?, 'upcoming_bill', 'Jio Fiber + Mobile (₹999.00) is due today. Please confirm payment once paid.', 'warning')`
    ).run(uuid(), userId);

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
