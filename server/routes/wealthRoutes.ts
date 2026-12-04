import { Router } from 'express';
import { Decimal } from 'decimal.js';
import { getDb, logAudit, uuid } from '../db.js';
import { requireAuth, type AuthenticatedRequest } from '../auth.js';
import { calculateNetWorth, splitLoanPayment, toDecimal } from '../../shared/finance.js';
import type { Asset, Liability, Loan } from '../../shared/types.js';

export const wealthRouter = Router();

// --- BILLS & SUBSCRIPTIONS (BILL-01) ---
wealthRouter.get('/bills', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const bills = db.prepare('SELECT * FROM bills WHERE user_id = ? ORDER BY due_date ASC').all(req.auth!.userId);
  res.json(
    bills.map((b: Record<string, unknown>) => ({
      ...b,
      reminder_enabled: Boolean(b.reminder_enabled),
      is_essential: Boolean(b.is_essential),
    }))
  );
});

wealthRouter.post('/bills', requireAuth, (req: AuthenticatedRequest, res) => {
  const { bill_name, bill_category, amount, due_date, frequency, status, reminder_enabled, is_essential } =
    req.body || {};
  if (!bill_name || !amount || !due_date || toDecimal(amount).lte(0)) {
    res.status(400).json({ error: 'Bill name, positive amount, and due date are required.' });
    return;
  }
  const db = getDb();
  const id = uuid();
  db.prepare(
    `INSERT INTO bills (bill_id, user_id, bill_name, bill_category, amount, due_date, frequency, status, reminder_enabled, is_essential)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    req.auth!.userId,
    String(bill_name).trim(),
    bill_category || 'Utilities',
    toDecimal(amount).toFixed(2),
    due_date,
    frequency || 'monthly',
    status || 'Upcoming',
    reminder_enabled === false ? 0 : 1,
    is_essential === false ? 0 : 1
  );
  res.status(201).json({ bill_id: id });
});

wealthRouter.put('/bills/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const { bill_name, amount, due_date, frequency, status, reminder_enabled } = req.body || {};
  const db = getDb();
  const r = db
    .prepare(
      `UPDATE bills
       SET bill_name = COALESCE(?, bill_name),
           amount = COALESCE(?, amount),
           due_date = COALESCE(?, due_date),
           frequency = COALESCE(?, frequency),
           status = COALESCE(?, status),
           reminder_enabled = COALESCE(?, reminder_enabled)
       WHERE bill_id = ? AND user_id = ?`
    )
    .run(
      bill_name || null,
      amount !== undefined ? toDecimal(amount).toFixed(2) : null,
      due_date || null,
      frequency || null,
      status || null,
      reminder_enabled !== undefined ? (reminder_enabled ? 1 : 0) : null,
      req.params.id,
      req.auth!.userId
    );
  if (r.changes === 0) {
    res.status(404).json({ error: 'Bill not found.' });
    return;
  }
  res.json({ message: 'Bill updated.' });
});

wealthRouter.delete('/bills/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  db.prepare('DELETE FROM bills WHERE bill_id = ? AND user_id = ?').run(req.params.id, req.auth!.userId);
  res.json({ message: 'Bill deleted.' });
});

// --- LOANS & DEBT (LOAN-01) ---
wealthRouter.get('/loans', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const loans = db.prepare('SELECT * FROM loans WHERE user_id = ? ORDER BY start_date DESC').all(req.auth!.userId);
  res.json(loans);
});

wealthRouter.post('/loans', requireAuth, (req: AuthenticatedRequest, res) => {
  const { loan_name, loan_type, principal_amount, interest_rate, emi_amount, payment_frequency, start_date } =
    req.body || {};
  if (!loan_name || toDecimal(principal_amount).lte(0)) {
    res.status(400).json({ error: 'Loan name and positive principal amount are required.' });
    return;
  }
  const db = getDb();
  const id = uuid();
  const principal = toDecimal(principal_amount).toFixed(2);
  db.prepare(
    `INSERT INTO loans (loan_id, user_id, loan_name, loan_type, principal_amount, interest_rate, emi_amount, payment_frequency, outstanding_balance, start_date, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')`
  ).run(
    id,
    req.auth!.userId,
    String(loan_name).trim(),
    loan_type || 'Personal',
    principal,
    toDecimal(interest_rate || 0).toFixed(2),
    toDecimal(emi_amount || 0).toFixed(2),
    payment_frequency || 'monthly',
    principal,
    start_date || new Date().toISOString().slice(0, 10)
  );
  res.status(201).json({ loan_id: id });
});

wealthRouter.get('/loans/:id/payments', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const payments = db
    .prepare('SELECT * FROM loan_payments WHERE loan_id = ? AND user_id = ? ORDER BY payment_date DESC')
    .all(req.params.id, req.auth!.userId);
  res.json(payments);
});

wealthRouter.post('/loans/:id/payments', requireAuth, (req: AuthenticatedRequest, res) => {
  const { amount, payment_date, reference } = req.body || {};
  const payAmt = toDecimal(amount);
  if (payAmt.lte(0)) {
    res.status(400).json({ error: 'Payment amount must be greater than zero.' });
    return;
  }

  const db = getDb();
  const loan = db
    .prepare('SELECT * FROM loans WHERE loan_id = ? AND user_id = ?')
    .get(req.params.id, req.auth!.userId) as Loan | undefined;

  if (!loan) {
    res.status(404).json({ error: 'Loan not found.' });
    return;
  }

  const split = splitLoanPayment(loan.outstanding_balance, loan.interest_rate, payAmt.toFixed(2));
  const nextStatus = toDecimal(split.newBalance).lte(0) ? 'closed' : 'active';
  const payDate = payment_date || new Date().toISOString().slice(0, 10);

  db.exec('BEGIN');
  try {
    db.prepare(
      `INSERT INTO loan_payments (payment_id, loan_id, user_id, amount, principal_component, interest_component, payment_date, reference)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      uuid(),
      loan.loan_id,
      req.auth!.userId,
      payAmt.toFixed(2),
      split.principalComponent,
      split.interestComponent,
      payDate,
      reference || ''
    );

    db.prepare(`UPDATE loans SET outstanding_balance = ?, status = ? WHERE loan_id = ? AND user_id = ?`).run(
      split.newBalance,
      nextStatus,
      loan.loan_id,
      req.auth!.userId
    );
    logAudit(db, req.auth!.userId, 'LOAN_PAYMENT_RECORDED', 'loan', loan.loan_id, split);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }

  res.status(201).json({
    loan_id: loan.loan_id,
    outstanding_balance: split.newBalance,
    principal_component: split.principalComponent,
    interest_component: split.interestComponent,
    status: nextStatus,
  });
});

wealthRouter.delete('/loans/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  db.prepare('DELETE FROM loans WHERE loan_id = ? AND user_id = ?').run(req.params.id, req.auth!.userId);
  res.json({ message: 'Loan deleted.' });
});

// --- NET WORTH: ASSETS & LIABILITIES (WEALTH-01) ---
wealthRouter.get('/wealth', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const assets = db.prepare('SELECT * FROM assets WHERE user_id = ? ORDER BY valuation_date DESC').all(req.auth!.userId) as unknown as Asset[];
  const liabilities = db
    .prepare('SELECT * FROM liabilities WHERE user_id = ? ORDER BY recorded_date DESC')
    .all(req.auth!.userId) as unknown as Liability[];
  const history = db
    .prepare('SELECT * FROM net_worth_history WHERE user_id = ? ORDER BY snapshot_date ASC')
    .all(req.auth!.userId);
  const summary = calculateNetWorth(assets, liabilities);
  res.json({ assets, liabilities, history, summary });
});

wealthRouter.post('/wealth/assets', requireAuth, (req: AuthenticatedRequest, res) => {
  const { asset_name, asset_type, recorded_value, valuation_date } = req.body || {};
  if (!asset_name || toDecimal(recorded_value).lt(0)) {
    res.status(400).json({ error: 'Asset name and valid non-negative value are required.' });
    return;
  }
  const db = getDb();
  const id = uuid();
  db.prepare(
    `INSERT INTO assets (asset_id, user_id, asset_name, asset_type, recorded_value, valuation_date)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    req.auth!.userId,
    String(asset_name).trim(),
    asset_type || 'Bank Balance',
    toDecimal(recorded_value).toFixed(2),
    valuation_date || new Date().toISOString().slice(0, 10)
  );
  res.status(201).json({ asset_id: id });
});

wealthRouter.delete('/wealth/assets/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  db.prepare('DELETE FROM assets WHERE asset_id = ? AND user_id = ?').run(req.params.id, req.auth!.userId);
  res.json({ message: 'Asset deleted.' });
});

wealthRouter.post('/wealth/liabilities', requireAuth, (req: AuthenticatedRequest, res) => {
  const { liability_name, liability_type, outstanding_amount, recorded_date } = req.body || {};
  if (!liability_name || toDecimal(outstanding_amount).lt(0)) {
    res.status(400).json({ error: 'Liability name and valid amount are required.' });
    return;
  }
  const db = getDb();
  const id = uuid();
  db.prepare(
    `INSERT INTO liabilities (liability_id, user_id, liability_name, liability_type, outstanding_amount, recorded_date)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    req.auth!.userId,
    String(liability_name).trim(),
    liability_type || 'Loan',
    toDecimal(outstanding_amount).toFixed(2),
    recorded_date || new Date().toISOString().slice(0, 10)
  );
  res.status(201).json({ liability_id: id });
});

wealthRouter.delete('/wealth/liabilities/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  db.prepare('DELETE FROM liabilities WHERE liability_id = ? AND user_id = ?').run(req.params.id, req.auth!.userId);
  res.json({ message: 'Liability deleted.' });
});

wealthRouter.post('/wealth/snapshot', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const assets = db.prepare('SELECT * FROM assets WHERE user_id = ?').all(req.auth!.userId) as unknown as Asset[];
  const liabilities = db
    .prepare('SELECT * FROM liabilities WHERE user_id = ?')
    .all(req.auth!.userId) as unknown as Liability[];
  const summary = calculateNetWorth(assets, liabilities);
  const id = uuid();
  const date = new Date().toISOString().slice(0, 10);
  db.prepare(
    `INSERT INTO net_worth_history (snapshot_id, user_id, snapshot_date, total_assets, total_liabilities, net_worth)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(id, req.auth!.userId, date, summary.totalAssets, summary.totalLiabilities, summary.netWorth);
  res.status(201).json({ snapshot_id: id, snapshot_date: date, ...summary });
});

// --- INVESTMENTS (INV-01) ---
wealthRouter.get('/investments', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM investments WHERE user_id = ? ORDER BY purchase_date DESC')
    .all(req.auth!.userId) as Array<Record<string, unknown>>;

  let totalInvested = new Decimal(0);
  let totalCurrent = new Decimal(0);

  const items = rows.map((r) => {
    const inv = toDecimal(r.invested_amount as string);
    const cur = toDecimal(r.current_value as string);
    totalInvested = totalInvested.plus(inv);
    totalCurrent = totalCurrent.plus(cur);
    const pnl = cur.minus(inv);
    const pnlPct = inv.gt(0) ? Number(pnl.div(inv).times(100).toFixed(2)) : 0;
    return {
      ...r,
      is_simulated_quote: Boolean(r.is_simulated_quote),
      profit_loss: pnl.toFixed(2),
      profit_loss_percent: pnlPct,
    };
  });

  const totalPnl = totalCurrent.minus(totalInvested);
  res.json({
    items,
    summary: {
      totalInvested: totalInvested.toFixed(2),
      totalCurrent: totalCurrent.toFixed(2),
      totalProfitLoss: totalPnl.toFixed(2),
      totalProfitLossPercent: totalInvested.gt(0) ? Number(totalPnl.div(totalInvested).times(100).toFixed(2)) : 0,
      dataSourceNote: 'Values reflect your manually recorded holdings (live market feed not connected).',
    },
  });
});

wealthRouter.post('/investments', requireAuth, (req: AuthenticatedRequest, res) => {
  const { instrument_name, investment_type, invested_amount, current_value, units, purchase_date } = req.body || {};
  if (!instrument_name || toDecimal(invested_amount).lte(0)) {
    res.status(400).json({ error: 'Instrument name and positive invested amount are required.' });
    return;
  }
  const db = getDb();
  const id = uuid();
  db.prepare(
    `INSERT INTO investments (investment_id, user_id, instrument_name, investment_type, invested_amount, current_value, units, purchase_date, is_simulated_quote)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`
  ).run(
    id,
    req.auth!.userId,
    String(instrument_name).trim(),
    investment_type || 'Mutual Fund',
    toDecimal(invested_amount).toFixed(2),
    toDecimal(current_value || invested_amount).toFixed(2),
    String(units || '1'),
    purchase_date || new Date().toISOString().slice(0, 10)
  );
  res.status(201).json({ investment_id: id });
});

wealthRouter.delete('/investments/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  db.prepare('DELETE FROM investments WHERE investment_id = ? AND user_id = ?').run(req.params.id, req.auth!.userId);
  res.json({ message: 'Investment removed.' });
});

// --- FINANCIAL CALENDAR (CAL-01) ---
wealthRouter.get('/calendar', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const customEvents = db
    .prepare(`SELECT *, 'custom' as source FROM calendar_events WHERE user_id = ? ORDER BY event_date ASC`)
    .all(req.auth!.userId) as Array<Record<string, unknown>>;

  const bills = db
    .prepare(`SELECT bill_id as event_id, bill_name as title, 'Bill' as event_type, amount, due_date as event_date, status as notes, 'bill' as source FROM bills WHERE user_id = ?`)
    .all(req.auth!.userId) as Array<Record<string, unknown>>;

  const goals = db
    .prepare(`SELECT goal_id as event_id, goal_name as title, 'Goal Deadline' as event_type, target_amount as amount, target_date as event_date, status as notes, 'goal' as source FROM goals WHERE user_id = ?`)
    .all(req.auth!.userId) as Array<Record<string, unknown>>;

  const combined = [...customEvents, ...bills, ...goals].sort((a, b) =>
    String(a.event_date).localeCompare(String(b.event_date))
  );
  res.json(combined);
});

wealthRouter.post('/calendar', requireAuth, (req: AuthenticatedRequest, res) => {
  const { title, event_type, amount, event_date, notes } = req.body || {};
  if (!title || !event_date) {
    res.status(400).json({ error: 'Event title and date are required.' });
    return;
  }
  const db = getDb();
  const id = uuid();
  db.prepare(
    `INSERT INTO calendar_events (event_id, user_id, title, event_type, amount, event_date, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(id, req.auth!.userId, String(title).trim(), event_type || 'Reminder', toDecimal(amount || 0).toFixed(2), event_date, notes || '');
  res.status(201).json({ event_id: id });
});

wealthRouter.delete('/calendar/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  db.prepare('DELETE FROM calendar_events WHERE event_id = ? AND user_id = ?').run(req.params.id, req.auth!.userId);
  res.json({ message: 'Calendar event deleted.' });
});
