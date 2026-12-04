import { Router } from 'express';
import { getSpendingSetup, saveSpendingSetup } from '../spendingSetup.js';
import { Decimal } from 'decimal.js';
import { getDb, logAudit, uuid } from '../db.js';
import { requireAuth, type AuthenticatedRequest } from '../auth.js';
import {
  calculateHealthScore,
  calculateIndianTaxEstimate,
  calculateNetWorth,
  calculateSavingsSummary,
  toDecimal,
} from '../../shared/finance.js';
import {
  answerFinorabotQuestion,
  generateBehaviourAndPredictions,
  getUserFinancialContext,
  runWhatIfSimulation,
} from '../aiService.js';

export const advancedRouter = Router();

// --- ANALYTICS (DASH-01, SAFE-01, SCORE-01, REPORT-01) ---
advancedRouter.get('/analytics/overview', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const { startDate, endDate } = req.query;
  const ctx = getUserFinancialContext(db, req.auth!.userId);

  const filteredTx = ctx.transactions.filter((t) => {
    if (typeof startDate === 'string' && startDate && t.transaction_date < startDate) return false;
    if (typeof endDate === 'string' && endDate && t.transaction_date > endDate) return false;
    return true;
  });

  const savings = calculateSavingsSummary(filteredTx);
  const netWorth = calculateNetWorth(ctx.assets, ctx.liabilities);
  const safeToSpend = getSpendingSetup(db, req.auth!.userId, ctx);
  const insights = generateBehaviourAndPredictions(db, req.auth!.userId);
  const healthScore = calculateHealthScore({
    transactions: ctx.transactions,
    budgets: ctx.budgets,
    emergencyFund: ctx.emergencyFund,
    goals: ctx.goals,
    loans: ctx.loans,
    avgMonthlyEssential: insights.survival.avgMonthlyEssential,
  });

  // Spending by category for charts
  const catTotals = new Map<string, Decimal>();
  for (const t of filteredTx) {
    if (t.transaction_type === 'Expense') {
      const name = t.category_name || 'Other';
      catTotals.set(name, (catTotals.get(name) || new Decimal(0)).plus(toDecimal(t.amount)));
    }
  }
  const spendingByCategory = Array.from(catTotals.entries())
    .map(([category, amount]) => ({ category, amount: Number(amount.toFixed(2)) }))
    .sort((a, b) => b.amount - a.amount);

  // Monthly cashflow trend
  const monthMap = new Map<string, { income: Decimal; expenses: Decimal }>();
  for (const t of filteredTx) {
    const m = t.transaction_date.slice(0, 7);
    if (!monthMap.has(m)) monthMap.set(m, { income: new Decimal(0), expenses: new Decimal(0) });
    const entry = monthMap.get(m)!;
    if (t.transaction_type === 'Income') entry.income = entry.income.plus(toDecimal(t.amount));
    if (t.transaction_type === 'Expense') entry.expenses = entry.expenses.plus(toDecimal(t.amount));
    if (t.transaction_type === 'Refund') {
      entry.expenses = Decimal.max(new Decimal(0), entry.expenses.minus(toDecimal(t.amount)));
    }
  }
  const cashflowTrend = Array.from(monthMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, v]) => ({
      month,
      income: Number(v.income.toFixed(2)),
      expenses: Number(v.expenses.toFixed(2)),
      savings: Number(v.income.minus(v.expenses).toFixed(2)),
    }));

  res.json({
    savings,
    netWorth,
    safeToSpend,
    healthScore,
    insights,
    spendingByCategory,
    cashflowTrend,
    counts: {
      transactions: filteredTx.length,
      pendingCategorisation: ctx.transactions.filter((t) => t.classification_status === 'pending' || !t.category_id).length,
      upcomingBills: ctx.bills.filter((b) => b.status !== 'Paid').length,
      activeGoals: ctx.goals.filter((g) => g.status === 'active').length,
    },
  });
});

advancedRouter.get('/analytics/safe-to-spend', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const userId = req.auth!.userId;
  res.json(getSpendingSetup(db,userId,getUserFinancialContext(db,userId)));
});
advancedRouter.put('/analytics/safe-to-spend/setup', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const userId = req.auth!.userId;
  const result = saveSpendingSetup(db,userId,getUserFinancialContext(db,userId),req.body);
  if (result.data) { res.json(result.data); return; }
  res.status(result.status || 400).json({error:result.error});
});

advancedRouter.get('/analytics/health-score', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const ctx = getUserFinancialContext(db, req.auth!.userId);
  const insights = generateBehaviourAndPredictions(db, req.auth!.userId);
  res.json(
    calculateHealthScore({
      transactions: ctx.transactions,
      budgets: ctx.budgets,
      emergencyFund: ctx.emergencyFund,
      goals: ctx.goals,
      loans: ctx.loans,
      avgMonthlyEssential: insights.survival.avgMonthlyEssential,
    })
  );
});

advancedRouter.get('/analytics/net-worth', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const ctx = getUserFinancialContext(db, req.auth!.userId);
  res.json(calculateNetWorth(ctx.assets, ctx.liabilities));
});

advancedRouter.get('/analytics/reports', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const ctx = getUserFinancialContext(db, req.auth!.userId);
  const savings = calculateSavingsSummary(ctx.transactions);
  const netWorth = calculateNetWorth(ctx.assets, ctx.liabilities);
  res.json({
    generatedAt: new Date().toISOString(),
    savings,
    netWorth,
    transactions: ctx.transactions,
    budgets: ctx.budgets,
    goals: ctx.goals,
    loans: ctx.loans,
  });
});

// --- HOUSEHOLD MANAGEMENT (HOUSE-01) ---
const householdPermissions = new Set(['viewer', 'editor', 'admin']);
const invitations = new Set(['pending', 'accepted', 'declined']);

function assertHouseholdAccess(db: ReturnType<typeof getDb>, householdId: string, userId: string) {
  const hh = db.prepare('SELECT * FROM households WHERE household_id = ?').get(householdId) as
    | { household_id: string; owner_user_id: string; household_name: string }
    | undefined;
  if (!hh) return null;
  if (hh.owner_user_id === userId) {
    return { household: hh, role: 'owner', permission_level: 'admin' };
  }
  const member = db
    .prepare("SELECT * FROM household_members WHERE household_id = ? AND user_id = ? AND invitation_status = 'accepted'")
    .get(householdId, userId) as { role: string; permission_level: string } | undefined;
  if (!member) return null;
  return { household: hh, role: member.role, permission_level: member.permission_level };
}

advancedRouter.get('/households', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const households = db
    .prepare(
      `SELECT DISTINCT h.*, COALESCE(m.role, 'owner') as role, COALESCE(m.permission_level, 'admin') as permission_level
       FROM households h
       LEFT JOIN household_members m ON h.household_id = m.household_id AND m.user_id = ? AND m.invitation_status = 'accepted'
       WHERE h.owner_user_id = ? OR m.user_id = ?`
    )
    .all(req.auth!.userId, req.auth!.userId, req.auth!.userId) as Array<Record<string, unknown>>;

  const enriched = households.map((h) => {
    const members = db.prepare('SELECT * FROM household_members WHERE household_id = ?').all(String(h.household_id));
    return { ...h, members };
  });
  res.json(enriched);
});

advancedRouter.post('/households', requireAuth, (req: AuthenticatedRequest, res) => {
  const { household_name } = req.body || {};
  if (!household_name || !String(household_name).trim()) {
    res.status(400).json({ error: 'Household name is required.' });
    return;
  }
  const db = getDb();
  const user = db.prepare('SELECT full_name, email FROM users WHERE user_id = ?').get(req.auth!.userId) as {
    full_name: string;
    email: string;
  };

  const hhId = uuid();
  db.exec('BEGIN');
  try {
    db.prepare(`INSERT INTO households (household_id, owner_user_id, household_name) VALUES (?, ?, ?)`).run(
      hhId,
      req.auth!.userId,
      String(household_name).trim()
    );
    db.prepare(
      `INSERT INTO household_members (member_id, household_id, user_id, member_name, member_email, role, permission_level, invitation_status)
       VALUES (?, ?, ?, ?, ?, 'owner', 'admin', 'accepted')`
    ).run(uuid(), hhId, req.auth!.userId, user.full_name, user.email);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }

  res.status(201).json({ household_id: hhId });
});

advancedRouter.post('/households/:id/members', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const access = assertHouseholdAccess(db, req.params.id, req.auth!.userId);
  if (!access || access.permission_level !== 'admin') {
    res.status(403).json({ error: 'Only household owners or admins can invite members.' });
    return;
  }

  const { member_name, member_email, permission_level } = req.body || {};
  if (permission_level !== undefined && !householdPermissions.has(permission_level)) {
    res.status(400).json({ error: 'Invalid household permission.' });
    return;
  }
  if (typeof member_name !== 'string' || !member_name.trim() ||
      typeof member_email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(member_email.trim())) {
    res.status(400).json({ error: 'Enter a member name and valid email address.' });
    return;
  }

  const normalizedEmail = member_email.trim().toLowerCase();
  const linkedUser = db.prepare("SELECT user_id FROM users WHERE email = ? AND role = 'user'").get(normalizedEmail) as
    | { user_id: string }
    | undefined;
  const existing = db.prepare(
    'SELECT member_id, user_id, role FROM household_members WHERE household_id = ? AND member_email = ?'
  ).get(req.params.id, normalizedEmail) as { member_id: string; user_id: string | null; role: string } | undefined;

  if (existing) {
    if (existing.role === 'owner' || existing.user_id) {
      res.status(409).json({ error: 'This person already belongs to the household.' });
      return;
    }
    if (linkedUser) {
      db.prepare(
        "UPDATE household_members SET user_id = ?, invitation_status = 'accepted' WHERE member_id = ?"
      ).run(linkedUser.user_id, existing.member_id);
    }
    res.json({ member_id: existing.member_id, invitation_status: linkedUser ? 'accepted' : 'pending' });
    return;
  }

  const memberId = uuid();
  db.prepare(
    `INSERT INTO household_members (member_id, household_id, user_id, member_name, member_email, role, permission_level, invitation_status)
     VALUES (?, ?, ?, ?, ?, 'member', ?, ?)`
  ).run(
    memberId,
    req.params.id,
    linkedUser?.user_id || null,
    String(member_name).trim(),
    normalizedEmail,
    permission_level || 'viewer',
    linkedUser ? 'accepted' : 'pending'
  );

  res.status(201).json({ member_id: memberId, invitation_status: linkedUser ? 'accepted' : 'pending' });
});

advancedRouter.put('/households/:id/members/:memberId', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const access = assertHouseholdAccess(db, req.params.id, req.auth!.userId);
  if (!access || access.permission_level !== 'admin') {
    res.status(403).json({ error: 'Insufficient permissions to modify household member roles.' });
    return;
  }
  const { permission_level, invitation_status } = req.body || {};
  if ((permission_level !== undefined && !householdPermissions.has(permission_level)) ||
      (invitation_status !== undefined && !invitations.has(invitation_status))) {
    res.status(400).json({ error: 'Invalid household permission or invitation status.' });
    return;
  }
  db.prepare(
    `UPDATE household_members
     SET permission_level = COALESCE(?, permission_level),
         invitation_status = COALESCE(?, invitation_status)
     WHERE member_id = ? AND household_id = ?`
  ).run(permission_level || null, invitation_status || null, req.params.memberId, req.params.id);
  res.json({ message: 'Member updated.' });
});

advancedRouter.get('/households/:id/expenses', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const access = assertHouseholdAccess(db, req.params.id, req.auth!.userId);
  if (!access) {
    res.status(403).json({ error: 'You do not have access to this household.' });
    return;
  }

  const members = db.prepare('SELECT * FROM household_members WHERE household_id = ?').all(req.params.id) as Array<{
    member_id: string;
    member_name: string;
  }>;
  const expenses = db
    .prepare(
      `SELECT se.*, hm.member_name as paid_by_name
       FROM shared_expenses se
       JOIN household_members hm ON se.paid_by_member_id = hm.member_id AND hm.household_id = se.household_id
       WHERE se.household_id = ?
       ORDER BY se.expense_date DESC`
    )
    .all(req.params.id) as Array<Record<string, unknown>>;

  const splits = db
    .prepare(
      `SELECT s.*, hm.member_name
       FROM shared_expense_splits s
       JOIN household_members hm ON s.member_id = hm.member_id
       WHERE s.shared_expense_id IN (SELECT shared_expense_id FROM shared_expenses WHERE household_id = ?)`
    )
    .all(req.params.id) as Array<{ shared_expense_id: string; member_id: string; member_name: string; share_amount: string }>;

  const settlements = db
    .prepare(
      `SELECT es.*, p.member_name as payer_name, r.member_name as receiver_name
       FROM expense_settlements es
       JOIN household_members p ON es.payer_member_id = p.member_id AND p.household_id = es.household_id
       JOIN household_members r ON es.receiver_member_id = r.member_id AND r.household_id = es.household_id
       WHERE es.household_id = ?
       ORDER BY es.settled_at DESC`
    )
    .all(req.params.id) as Array<{ payer_member_id: string; receiver_member_id: string; amount: string }>;

  // Compute net member balances (+ means owed money, - means owes money)
  const balances = new Map<string, Decimal>();
  for (const m of members) balances.set(m.member_id, new Decimal(0));

  for (const e of expenses) {
    const paidBy = String(e.paid_by_member_id);
    balances.set(paidBy, (balances.get(paidBy) || new Decimal(0)).plus(toDecimal(String(e.total_amount))));
  }
  for (const s of splits) {
    balances.set(s.member_id, (balances.get(s.member_id) || new Decimal(0)).minus(toDecimal(s.share_amount)));
  }
  for (const st of settlements) {
    balances.set(st.payer_member_id, (balances.get(st.payer_member_id) || new Decimal(0)).plus(toDecimal(st.amount)));
    balances.set(
      st.receiver_member_id,
      (balances.get(st.receiver_member_id) || new Decimal(0)).minus(toDecimal(st.amount))
    );
  }

  const memberBalances = members.map((m) => ({
    member_id: m.member_id,
    member_name: m.member_name,
    net_balance: (balances.get(m.member_id) || new Decimal(0)).toFixed(2),
  }));

  res.json({
    expenses: expenses.map((e) => ({
      ...e,
      splits: splits.filter((s) => s.shared_expense_id === e.shared_expense_id),
    })),
    settlements,
    memberBalances,
  });
});

advancedRouter.post('/households/:id/expenses', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const access = assertHouseholdAccess(db, req.params.id, req.auth!.userId);
  if (access?.permission_level !== 'editor' && access?.permission_level !== 'admin') {
    res.status(403).json({ error: 'You need editor or admin permission to record shared expenses.' });
    return;
  }

  const { title, total_amount, paid_by_member_id, split_method, expense_date } = req.body || {};
  const totalDec = toDecimal(total_amount);
  if (!title || totalDec.lte(0) || !paid_by_member_id) {
    res.status(400).json({ error: 'Title, positive amount, and paying member are required.' });
    return;
  }

  const members = db.prepare('SELECT member_id FROM household_members WHERE household_id = ?').all(req.params.id) as Array<{
    member_id: string;
  }>;
  if (!members.some((member) => member.member_id === paid_by_member_id)) {
    res.status(400).json({ error: 'The paying member must belong to this household.' });
    return;
  }

  const expId = uuid();
  const equalShare = totalDec.div(members.length);

  db.exec('BEGIN');
  try {
    db.prepare(
      `INSERT INTO shared_expenses (shared_expense_id, household_id, paid_by_member_id, title, total_amount, split_method, expense_date)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      expId,
      req.params.id,
      paid_by_member_id,
      String(title).trim(),
      totalDec.toFixed(2),
      split_method || 'equal',
      expense_date || new Date().toISOString().slice(0, 10)
    );

    let allocated = new Decimal(0);
    members.forEach((m, idx) => {
      const share =
        idx === members.length - 1
          ? totalDec.minus(allocated)
          : new Decimal(equalShare.toFixed(2));
      allocated = allocated.plus(share);
      db.prepare(
        `INSERT INTO shared_expense_splits (split_id, shared_expense_id, member_id, share_amount)
         VALUES (?, ?, ?, ?)`
      ).run(uuid(), expId, m.member_id, share.toFixed(2));
    });
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }

  res.status(201).json({ shared_expense_id: expId });
});

advancedRouter.post('/households/:id/settlements', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const access = assertHouseholdAccess(db, req.params.id, req.auth!.userId);
  if (access?.permission_level !== 'editor' && access?.permission_level !== 'admin') {
    res.status(403).json({ error: 'Insufficient permissions to record settlement.' });
    return;
  }
  const { payer_member_id, receiver_member_id, amount } = req.body || {};
  const amt = toDecimal(amount);
  if (!payer_member_id || !receiver_member_id || amt.lte(0)) {
    res.status(400).json({ error: 'Payer, receiver, and positive settlement amount are required.' });
    return;
  }
  const member = db.prepare('SELECT 1 FROM household_members WHERE household_id = ? AND member_id = ?');
  if (payer_member_id === receiver_member_id ||
      !member.get(req.params.id, payer_member_id) || !member.get(req.params.id, receiver_member_id)) {
    res.status(400).json({ error: 'Choose two different members of this household.' });
    return;
  }
  const id = uuid();
  db.prepare(
    `INSERT INTO expense_settlements (settlement_id, household_id, payer_member_id, receiver_member_id, amount, settlement_status)
     VALUES (?, ?, ?, ?, ?, 'settled')`
  ).run(id, req.params.id, payer_member_id, receiver_member_id, amt.toFixed(2));
  logAudit(db, req.auth!.userId, 'HOUSEHOLD_SETTLEMENT', 'household', req.params.id, { amount: amt.toFixed(2) });
  res.status(201).json({ settlement_id: id });
});

// --- SMART ALERTS (ALERT-01) ---
advancedRouter.get('/alerts', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM alerts WHERE user_id = ? AND dismissed_at IS NULL ORDER BY created_at DESC')
    .all(req.auth!.userId);
  res.json(rows.map((r: Record<string, unknown>) => ({ ...r, read_status: Boolean(r.read_status) })));
});

advancedRouter.put('/alerts/:id/read', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  db.prepare('UPDATE alerts SET read_status = 1 WHERE alert_id = ? AND user_id = ?').run(req.params.id, req.auth!.userId);
  res.json({ message: 'Alert marked read.' });
});

advancedRouter.put('/alerts/:id/dismiss', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  db.prepare(`UPDATE alerts SET dismissed_at = datetime('now') WHERE alert_id = ? AND user_id = ?`).run(
    req.params.id,
    req.auth!.userId
  );
  res.json({ message: 'Alert dismissed.' });
});

// --- SAVINGS CHALLENGES (SAVE-01) ---
advancedRouter.get('/challenges', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  res.json(db.prepare('SELECT * FROM savings_challenges WHERE user_id = ? ORDER BY start_date DESC').all(req.auth!.userId));
});

advancedRouter.post('/challenges', requireAuth, (req: AuthenticatedRequest, res) => {
  const { challenge_name, challenge_type, target_amount, duration_days } = req.body || {};
  if (!challenge_name || toDecimal(target_amount).lte(0)) {
    res.status(400).json({ error: 'Challenge name and positive target amount are required.' });
    return;
  }
  const db = getDb();
  const id = uuid();
  db.prepare(
    `INSERT INTO savings_challenges (challenge_id, user_id, challenge_name, challenge_type, target_amount, saved_amount, duration_days, start_date, status)
     VALUES (?, ?, ?, ?, ?, '0.00', ?, ?, 'active')`
  ).run(
    id,
    req.auth!.userId,
    String(challenge_name).trim(),
    challenge_type || 'Custom Target',
    toDecimal(target_amount).toFixed(2),
    Number(duration_days) || 30,
    new Date().toISOString().slice(0, 10)
  );
  res.status(201).json({ challenge_id: id });
});

advancedRouter.post('/challenges/:id/contribute', requireAuth, (req: AuthenticatedRequest, res) => {
  const amt = toDecimal(req.body?.amount);
  if (amt.lte(0)) {
    res.status(400).json({ error: 'Contribution amount must be positive.' });
    return;
  }
  const db = getDb();
  const ch = db
    .prepare('SELECT * FROM savings_challenges WHERE challenge_id = ? AND user_id = ?')
    .get(req.params.id, req.auth!.userId) as { challenge_id: string; saved_amount: string; target_amount: string } | undefined;
  if (!ch) {
    res.status(404).json({ error: 'Challenge not found.' });
    return;
  }
  const nextSaved = toDecimal(ch.saved_amount).plus(amt);
  const status = nextSaved.gte(toDecimal(ch.target_amount)) ? 'completed' : 'active';
  db.exec('BEGIN');
  try {
    db.prepare(`INSERT INTO challenge_contributions (contribution_id, challenge_id, user_id, amount) VALUES (?, ?, ?, ?)`).run(
      uuid(),
      ch.challenge_id,
      req.auth!.userId,
      amt.toFixed(2)
    );
    db.prepare('UPDATE savings_challenges SET saved_amount = ?, status = ? WHERE challenge_id = ?').run(
      nextSaved.toFixed(2),
      status,
      ch.challenge_id
    );
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  res.json({ saved_amount: nextSaved.toFixed(2), status });
});

// --- LEARNING PROGRESS (LEARN-01) ---
advancedRouter.get('/learning', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const rows = db.prepare('SELECT * FROM learning_progress WHERE user_id = ?').all(req.auth!.userId);
  res.json(rows.map((r: Record<string, unknown>) => ({ ...r, completed: Boolean(r.completed) })));
});

advancedRouter.post('/learning/progress', requireAuth, (req: AuthenticatedRequest, res) => {
  const { lesson_id, completed, quiz_score } = req.body || {};
  if (!lesson_id) {
    res.status(400).json({ error: 'Lesson ID is required.' });
    return;
  }
  const db = getDb();
  db.prepare(
    `INSERT INTO learning_progress (progress_id, user_id, lesson_id, completed, quiz_score, updated_at)
     VALUES (?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(user_id, lesson_id) DO UPDATE SET
       completed = excluded.completed,
       quiz_score = COALESCE(excluded.quiz_score, learning_progress.quiz_score),
       updated_at = datetime('now')`
  ).run(uuid(), req.auth!.userId, String(lesson_id), completed ? 1 : 0, quiz_score ?? null);
  res.json({ message: 'Learning progress saved.' });
});

// --- TAX PLANNER (TAX-01) ---
advancedRouter.get('/tax', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const rows = db.prepare('SELECT * FROM tax_records WHERE user_id = ? ORDER BY created_at DESC').all(req.auth!.userId);
  res.json(rows);
});

advancedRouter.post('/tax/calculate', requireAuth, (req: AuthenticatedRequest, res) => {
  const { financial_year, regime, gross_income, deduction_80c, deduction_80d, hra_exemption, is_salaried } =
    req.body || {};
  if (toDecimal(gross_income).lt(0)) {
    res.status(400).json({ error: 'Valid gross annual income is required.' });
    return;
  }
  const result = calculateIndianTaxEstimate({
    annualIncome: String(gross_income || 0),
    regime: regime === 'old' ? 'old' : 'new',
    deduction80C: String(deduction_80c || 0),
    deduction80D: String(deduction_80d || 0),
    hraExemption: String(hra_exemption || 0),
    isSalaried: is_salaried !== false,
  });

  const db = getDb();
  const id = uuid();
  db.prepare(
    `INSERT INTO tax_records (tax_id, user_id, financial_year, regime, gross_income, deduction_80c, deduction_80d, hra_exemption, estimated_tax, rule_version, assumptions_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    req.auth!.userId,
    financial_year || 'FY 2025-26',
    regime === 'old' ? 'old' : 'new',
    result.grossIncome,
    toDecimal(deduction_80c || 0).toFixed(2),
    toDecimal(deduction_80d || 0).toFixed(2),
    toDecimal(hra_exemption || 0).toFixed(2),
    result.estimatedTax,
    result.ruleVersion,
    JSON.stringify(result.assumptions)
  );

  res.status(201).json({ tax_id: id, ...result });
});

// --- AI ASSISTANT & SIMULATOR (AI-01, SIM-01) ---
advancedRouter.get('/ai/history', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  res.json(
    db
      .prepare('SELECT * FROM ai_conversations WHERE user_id = ? ORDER BY created_at ASC')
      .all(req.auth!.userId)
  );
});

advancedRouter.post('/ai/chat', requireAuth, async (req: AuthenticatedRequest, res) => {
  const { question } = req.body || {};
  if (!question || !String(question).trim()) {
    res.status(400).json({ error: 'Please enter a question for FINORABOT.' });
    return;
  }

  const db = getDb();
  const qText = String(question).trim();
  const reply = await answerFinorabotQuestion(db, req.auth!.userId, qText);

  db.prepare(
    `INSERT INTO ai_conversations (message_id, user_id, role, content, metadata_json) VALUES (?, ?, 'user', ?, NULL)`
  ).run(uuid(), req.auth!.userId, qText);

  const botMsgId = uuid();
  db.prepare(
    `INSERT INTO ai_conversations (message_id, user_id, role, content, metadata_json) VALUES (?, ?, 'assistant', ?, ?)`
  ).run(botMsgId, req.auth!.userId, reply.answer, JSON.stringify({ mode: reply.mode, verifiedFacts: reply.verifiedFacts }));

  res.json({ message_id: botMsgId, ...reply });
});

advancedRouter.post('/ai/insights', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  res.json(generateBehaviourAndPredictions(db, req.auth!.userId));
});

advancedRouter.post('/ai/simulate', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const result = runWhatIfSimulation(db, req.auth!.userId, {
    scenarioType: req.body?.scenarioType || 'Salary Increase',
    monthlyIncomeDelta: String(req.body?.monthlyIncomeDelta || 0),
    monthlyExpenseDelta: String(req.body?.monthlyExpenseDelta || 0),
    oneTimeCost: String(req.body?.oneTimeCost || 0),
    newLoanPrincipal: String(req.body?.newLoanPrincipal || 0),
    newLoanMonthlyEmi: String(req.body?.newLoanMonthlyEmi || 0),
    monthsHorizon: Number(req.body?.monthsHorizon) || 12,
  });
  res.json(result);
});
