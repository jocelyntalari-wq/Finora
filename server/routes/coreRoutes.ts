import { Router } from 'express';
import { Decimal } from 'decimal.js';
import { getDb, logAudit, uuid } from '../db.js';
import { requireAuth, type AuthenticatedRequest } from '../auth.js';
import { recordMerchantLearning } from '../statementParser.js';
import { calculateBudgetMetrics, calculateGoalProgress, formatINR, toDecimal } from '../../shared/finance.js';
import type { Budget, Goal, Transaction, TransactionType } from '../../shared/types.js';

export const coreRouter = Router();

const VALID_TX_TYPES: TransactionType[] = [
  'Income',
  'Expense',
  'Internal Transfer',
  'Refund',
  'Loan Received',
  'Loan Repayment',
  'Savings Contribution',
  'Investment Contribution',
];

function validateAmount(val: unknown): string | null {
  try {
    const d = new Decimal(String(val));
    if (!d.isFinite() || d.lte(0)) return null;
    return d.toFixed(2);
  } catch {
    return null;
  }
}

function evaluateSmartAlerts(db: ReturnType<typeof getDb>, userId: string, tx: {
  transaction_id: string;
  title: string;
  amount: string;
  transaction_type: string;
  category_id: string | null;
  transaction_date: string;
}) {
  // 1. Check possible duplicate payment (same date + amount + expense)
  const dupCount = db
    .prepare(
      `SELECT COUNT(*) as cnt FROM transactions
       WHERE user_id = ? AND is_deleted = 0 AND transaction_date = ? AND amount = ? AND transaction_id != ?`
    )
    .get(userId, tx.transaction_date, tx.amount, tx.transaction_id) as { cnt: number };

  if (dupCount.cnt > 0) {
    db.prepare(
      `INSERT INTO alerts (alert_id, user_id, alert_type, alert_message, severity)
       VALUES (?, ?, 'possible_duplicate', ?, 'warning')`
    ).run(
      uuid(),
      userId,
      `Possible duplicate entry detected for "${tx.title}" (${formatINR(tx.amount)} on ${tx.transaction_date}). Please review.`
    );
  }

  // 2. Check budget threshold violation
  if (tx.transaction_type === 'Expense' && tx.category_id) {
    const budgets = db
      .prepare(
        `SELECT b.*, c.category_name FROM budgets b
         LEFT JOIN categories c ON b.category_id = c.category_id AND (c.is_default = 1 OR c.user_id = b.user_id)
         WHERE b.user_id = ? AND b.category_id = ? AND b.status = 'active'`
      )
      .all(userId, tx.category_id) as unknown as Budget[];

    const userTxs = db
      .prepare('SELECT * FROM transactions WHERE user_id = ? AND is_deleted = 0')
      .all(userId) as unknown as Transaction[];

    for (const b of budgets) {
      const m = calculateBudgetMetrics(b, userTxs);
      if (m.exceededThreshold) {
        db.prepare(
          `INSERT INTO alerts (alert_id, user_id, alert_type, alert_message, severity)
           VALUES (?, ?, 'budget_threshold', ?, ?)`
        ).run(
          uuid(),
          userId,
          `Budget "${b.budget_name}" reached ${m.percentUsed}% (${formatINR(m.spent)} of ${formatINR(b.budget_amount)}).`,
          m.percentUsed >= 100 ? 'critical' : 'warning'
        );
      }
    }
  }
}

// --- TRANSACTIONS (TRANS-01) ---
coreRouter.get('/transactions', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const { startDate, endDate, type, categoryId, search } = req.query;
  let sql = `SELECT t.*, c.category_name
             FROM transactions t
             LEFT JOIN categories c ON t.category_id = c.category_id AND (c.is_default = 1 OR c.user_id = t.user_id)
             WHERE t.user_id = ? AND t.is_deleted = 0`;
  const params: (string | number)[] = [req.auth!.userId];

  if (typeof startDate === 'string' && startDate) {
    sql += ' AND t.transaction_date >= ?';
    params.push(startDate);
  }
  if (typeof endDate === 'string' && endDate) {
    sql += ' AND t.transaction_date <= ?';
    params.push(endDate);
  }
  if (typeof type === 'string' && type) {
    sql += ' AND t.transaction_type = ?';
    params.push(type);
  }
  if (typeof categoryId === 'string' && categoryId) {
    sql += ' AND t.category_id = ?';
    params.push(categoryId);
  }
  if (typeof search === 'string' && search.trim()) {
    sql += ' AND (LOWER(t.title) LIKE ? OR LOWER(t.description) LIKE ?)';
    const q = `%${search.trim().toLowerCase()}%`;
    params.push(q, q);
  }

  sql += ' ORDER BY t.transaction_date DESC, t.created_at DESC';
  const rows = db.prepare(sql).all(...params).map((r: Record<string, unknown>) => ({
    ...r,
    is_deleted: Boolean(r.is_deleted),
  }));
  res.json(rows);
});

function canUseCategory(db: ReturnType<typeof getDb>, userId: string, categoryId: unknown): boolean {
  if (categoryId === undefined || categoryId === null || categoryId === '') return true;
  return typeof categoryId === 'string' && Boolean(db.prepare(
    'SELECT 1 FROM categories WHERE category_id = ? AND (is_default = 1 OR user_id = ?)'
  ).get(categoryId, userId));
}

coreRouter.post('/transactions', requireAuth, (req: AuthenticatedRequest, res) => {
  const {
    title,
    amount,
    transaction_type,
    category_id,
    transaction_date,
    payment_method,
    description,
    notes,
    source,
    receipt_document_id,
  } = req.body || {};

  if (!title || typeof title !== 'string' || !title.trim()) {
    res.status(400).json({ error: 'Transaction title is required.' });
    return;
  }
  const validAmt = validateAmount(amount);
  if (!validAmt) {
    res.status(400).json({ error: 'Please enter a valid positive financial amount.' });
    return;
  }
  if (!VALID_TX_TYPES.includes(transaction_type)) {
    res.status(400).json({ error: 'Invalid transaction type.' });
    return;
  }

  const txId = uuid();
  const txDate = transaction_date || new Date().toISOString().slice(0, 10);
  const db = getDb();
  if (!canUseCategory(db, req.auth!.userId, category_id)) {
    res.status(400).json({ error: 'Choose an available category.' });
    return;
  }
  if (receipt_document_id && (typeof receipt_document_id !== 'string' || !db.prepare(
    "SELECT 1 FROM documents WHERE document_id = ? AND user_id = ? AND document_type = 'Receipt'"
  ).get(receipt_document_id, req.auth!.userId))) {
    res.status(400).json({ error: 'Choose a receipt from your document vault.' });
    return;
  }


  db.prepare(
    `INSERT INTO transactions
     (transaction_id, user_id, title, amount, transaction_type, category_id, transaction_date, payment_method, description, notes, source, classification_status, suggested_category_id, receipt_document_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    txId,
    req.auth!.userId,
    title.trim(),
    validAmt,
    transaction_type,
    category_id || null,
    txDate,
    payment_method || 'UPI',
    description || '',
    notes || '',
    source || 'manual',
    category_id ? 'manual' : 'pending',
    category_id || 'cat-other',
    receipt_document_id || null
  );

  evaluateSmartAlerts(db, req.auth!.userId, {
    transaction_id: txId,
    title: title.trim(),
    amount: validAmt,
    transaction_type,
    category_id: category_id || null,
    transaction_date: txDate,
  });

  logAudit(db, req.auth!.userId, 'TX_CREATED', 'transaction', txId, { amount: validAmt, transaction_type });
  const created = db.prepare('SELECT * FROM transactions WHERE transaction_id = ?').get(txId);
  res.status(201).json(created);
});

coreRouter.get('/transactions/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM transactions WHERE transaction_id = ? AND user_id = ? AND is_deleted = 0')
    .get(req.params.id, req.auth!.userId);
  if (!row) {
    res.status(404).json({ error: 'Transaction not found.' });
    return;
  }
  res.json(row);
});

coreRouter.put('/transactions/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const existing = db
    .prepare('SELECT * FROM transactions WHERE transaction_id = ? AND user_id = ? AND is_deleted = 0')
    .get(req.params.id, req.auth!.userId) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Transaction not found.' });
    return;
  }

  const { title, amount, transaction_type, category_id, transaction_date, payment_method, description, notes } =
    req.body || {};
  let validAmt = existing.amount as string;
  if (amount !== undefined) {
    const parsed = validateAmount(amount);
    if (!parsed) {
      res.status(400).json({ error: 'Please enter a valid positive financial amount.' });
      return;
    }
    validAmt = parsed;
  }
  if (transaction_type && !VALID_TX_TYPES.includes(transaction_type)) {
    res.status(400).json({ error: 'Invalid transaction type.' });
    return;
  }

  if (!canUseCategory(db, req.auth!.userId, category_id)) {
    res.status(400).json({ error: 'Choose an available category.' });
    return;
  }
  db.prepare(
    `UPDATE transactions
     SET title = COALESCE(?, title),
         amount = ?,
         transaction_type = COALESCE(?, transaction_type),
         category_id = ?,
         transaction_date = COALESCE(?, transaction_date),
         payment_method = COALESCE(?, payment_method),
         description = COALESCE(?, description),
         notes = COALESCE(?, notes),
         updated_at = datetime('now')
     WHERE transaction_id = ? AND user_id = ?`
  ).run(
    title ? String(title).trim() : null,
    validAmt,
    transaction_type || null,
    category_id !== undefined ? category_id : existing.category_id,
    transaction_date || null,
    payment_method || null,
    description !== undefined ? String(description) : null,
    notes !== undefined ? String(notes) : null,
    req.params.id,
    req.auth!.userId
  );

  logAudit(db, req.auth!.userId, 'TX_UPDATED', 'transaction', req.params.id);
  const updated = db.prepare('SELECT * FROM transactions WHERE transaction_id = ?').get(req.params.id);
  res.json(updated);
});

coreRouter.delete('/transactions/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const result = db
    .prepare(`UPDATE transactions SET is_deleted = 1, updated_at = datetime('now') WHERE transaction_id = ? AND user_id = ? AND is_deleted = 0`)
    .run(req.params.id, req.auth!.userId);
  if (result.changes === 0) {
    res.status(404).json({ error: 'Transaction not found.' });
    return;
  }
  logAudit(db, req.auth!.userId, 'TX_DELETED', 'transaction', req.params.id);
  res.json({ message: 'Transaction deleted and excluded from financial totals.' });
});

// --- CATEGORISATION (CAT-01) ---
coreRouter.get('/categorisation/queue', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT t.*, sc.category_name as suggested_category_name
       FROM transactions t
       LEFT JOIN categories sc ON t.suggested_category_id = sc.category_id AND (sc.is_default = 1 OR sc.user_id = t.user_id)
       WHERE t.user_id = ? AND t.is_deleted = 0 AND (t.classification_status = 'pending' OR (t.source = 'manual' AND t.classification_status = 'manual' AND t.category_id IS NULL))
       ORDER BY t.transaction_date DESC`
    )
    .all(req.auth!.userId);
  res.json(rows);
});

coreRouter.get('/categorisation/skipped', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT t.*, sc.category_name as suggested_category_name
       FROM transactions t
       LEFT JOIN categories sc ON t.suggested_category_id = sc.category_id AND (sc.is_default = 1 OR sc.user_id = t.user_id)
       WHERE t.user_id = ? AND t.is_deleted = 0 AND t.classification_status = 'skipped'
       ORDER BY t.transaction_date DESC`
    )
    .all(req.auth!.userId);
  res.json(rows);
});

coreRouter.put('/transactions/:id/category', requireAuth, (req: AuthenticatedRequest, res) => {
  const { category_id, action } = req.body || {};
  const db = getDb();
  const tx = db
    .prepare('SELECT * FROM transactions WHERE transaction_id = ? AND user_id = ? AND is_deleted = 0')
    .get(req.params.id, req.auth!.userId) as Transaction | undefined;

  if (!tx) {
    res.status(404).json({ error: 'Transaction not found.' });
    return;
  }

  const newStatus = action === 'skip' ? 'skipped' : action === 'accept' ? 'accepted' : 'manual';
  if (!canUseCategory(db, req.auth!.userId, category_id)) {
    res.status(400).json({ error: 'Choose an available category.' });
    return;
  }
  const nextCatId = action === 'skip' ? tx.category_id : category_id || tx.suggested_category_id || 'cat-other';

  db.exec('BEGIN');
  try {
    db.prepare(
      `INSERT INTO categorisation_history
       (history_id, user_id, transaction_id, previous_category_id, new_category_id, previous_status, new_status, action_type)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      uuid(),
      req.auth!.userId,
      tx.transaction_id,
      tx.category_id,
      nextCatId,
      tx.classification_status,
      newStatus,
      action || 'assign'
    );

    db.prepare(
      `UPDATE transactions SET category_id = ?, classification_status = ?, updated_at = datetime('now')
       WHERE transaction_id = ? AND user_id = ?`
    ).run(nextCatId, newStatus, tx.transaction_id, req.auth!.userId);

    if (action !== 'skip' && nextCatId) {
      recordMerchantLearning(db, req.auth!.userId, `${tx.title} ${tx.description}`, tx.transaction_type, nextCatId);
    }

    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }

  res.json({ transaction_id: tx.transaction_id, category_id: nextCatId, classification_status: newStatus });
});

coreRouter.post('/categorisation/undo', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const last = db
    .prepare(
      `SELECT h.* FROM categorisation_history h JOIN transactions t ON t.transaction_id = h.transaction_id AND t.user_id = h.user_id WHERE h.user_id = ? AND t.is_deleted = 0 ORDER BY h.created_at DESC, h.rowid DESC LIMIT 1`
    )
    .get(req.auth!.userId) as
    | {
        history_id: string;
        transaction_id: string;
        previous_category_id: string | null;
        previous_status: string;
      }
    | undefined;

  if (!last) {
    res.status(404).json({ error: 'Nothing to undo.' });
    return;
  }

  db.exec('BEGIN');
  try {
    db.prepare(
      `UPDATE transactions SET category_id = ?, classification_status = ?, updated_at = datetime('now')
       WHERE transaction_id = ? AND user_id = ?`
    ).run(last.previous_category_id, last.previous_status, last.transaction_id, req.auth!.userId);

    db.prepare('DELETE FROM categorisation_history WHERE history_id = ?').run(last.history_id);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }

  res.json({ message: 'Previous category restored.', transaction_id: last.transaction_id });
});

// --- BUDGETS (BUD-01) ---
coreRouter.get('/budgets', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const budgets = db
    .prepare(
      `SELECT b.*, c.category_name FROM budgets b
       LEFT JOIN categories c ON b.category_id = c.category_id AND (c.is_default = 1 OR c.user_id = b.user_id)
       WHERE b.user_id = ? ORDER BY b.start_date DESC`
    )
    .all(req.auth!.userId) as unknown as Budget[];

  const txs = db
    .prepare('SELECT * FROM transactions WHERE user_id = ? AND is_deleted = 0')
    .all(req.auth!.userId) as unknown as Transaction[];

  const enriched = budgets.map((b) => {
    const metrics = calculateBudgetMetrics(b, txs);
    return {
      ...b,
      rollover_enabled: Boolean(b.rollover_enabled),
      spent_amount: metrics.spent,
      remaining_amount: metrics.remaining,
      percent_used: metrics.percentUsed,
      exceeded_threshold: metrics.exceededThreshold,
    };
  });
  res.json(enriched);
});

coreRouter.post('/budgets', requireAuth, (req: AuthenticatedRequest, res) => {
  const { category_id, budget_name, budget_amount, start_date, end_date, alert_threshold, rollover_enabled } =
    req.body || {};
  const validAmt = validateAmount(budget_amount);
  if (!category_id || !budget_name || !validAmt || !start_date || !end_date) {
    res.status(400).json({ error: 'Budget name, category, valid amount, start date, and end date are required.' });
    return;
  }
  const db = getDb();
  const id = uuid();
  if (!canUseCategory(db, req.auth!.userId, category_id)) {
    res.status(400).json({ error: 'Choose an available category.' });
    return;
  }
  db.prepare(
    `INSERT INTO budgets (budget_id, user_id, category_id, budget_name, budget_amount, start_date, end_date, alert_threshold, rollover_enabled, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')`
  ).run(
    id,
    req.auth!.userId,
    category_id,
    String(budget_name).trim(),
    validAmt,
    start_date,
    end_date,
    Number(alert_threshold) || 80,
    rollover_enabled ? 1 : 0
  );
  res.status(201).json({ budget_id: id });
});

coreRouter.put('/budgets/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const { budget_name, budget_amount, alert_threshold, status, start_date, end_date } = req.body || {};
  let validAmt: string | null = null;
  if (budget_amount !== undefined) {
    validAmt = validateAmount(budget_amount);
    if (!validAmt) {
      res.status(400).json({ error: 'Invalid budget amount.' });
      return;
    }
  }
  const r = db
    .prepare(
      `UPDATE budgets
       SET budget_name = COALESCE(?, budget_name),
           budget_amount = COALESCE(?, budget_amount),
           alert_threshold = COALESCE(?, alert_threshold),
           status = COALESCE(?, status),
           start_date = COALESCE(?, start_date),
           end_date = COALESCE(?, end_date)
       WHERE budget_id = ? AND user_id = ?`
    )
    .run(
      budget_name || null,
      validAmt,
      alert_threshold !== undefined ? Number(alert_threshold) : null,
      status || null,
      start_date || null,
      end_date || null,
      req.params.id,
      req.auth!.userId
    );
  if (r.changes === 0) {
    res.status(404).json({ error: 'Budget not found.' });
    return;
  }
  res.json({ message: 'Budget updated.' });
});

coreRouter.delete('/budgets/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const r = db.prepare('DELETE FROM budgets WHERE budget_id = ? AND user_id = ?').run(req.params.id, req.auth!.userId);
  if (r.changes === 0) {
    res.status(404).json({ error: 'Budget not found.' });
    return;
  }
  res.json({ message: 'Budget deleted.' });
});

// --- GOALS (GOAL-01) ---
coreRouter.get('/goals', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const goals = db
    .prepare('SELECT * FROM goals WHERE user_id = ? ORDER BY created_at DESC')
    .all(req.auth!.userId) as unknown as Goal[];
  const contributions = db
    .prepare('SELECT * FROM goal_contributions WHERE user_id = ? ORDER BY created_at DESC')
    .all(req.auth!.userId) as Array<{ goal_id: string }>;

  res.json(
    goals.map((g) => ({
      ...g,
      progress_percent: calculateGoalProgress(g.saved_amount, g.target_amount),
      history: contributions.filter((c) => c.goal_id === g.goal_id),
    }))
  );
});

coreRouter.post('/goals', requireAuth, (req: AuthenticatedRequest, res) => {
  const { goal_name, target_amount, saved_amount, target_date, priority, description } = req.body || {};
  const validTarget = validateAmount(target_amount);
  if (!goal_name || !validTarget || !target_date) {
    res.status(400).json({ error: 'Goal name, valid target amount, and target date are required.' });
    return;
  }
  const initSaved = saved_amount ? toDecimal(saved_amount).toFixed(2) : '0.00';
  const id = uuid();
  const db = getDb();
  db.prepare(
    `INSERT INTO goals (goal_id, user_id, goal_name, target_amount, saved_amount, target_date, priority, status, description)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?)`
  ).run(id, req.auth!.userId, String(goal_name).trim(), validTarget, initSaved, target_date, priority || 'medium', description || '');
  res.status(201).json({ goal_id: id });
});

coreRouter.put('/goals/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const { goal_name, target_amount, target_date, priority, status, description } = req.body || {};
  const db = getDb();
  const r = db
    .prepare(
      `UPDATE goals
       SET goal_name = COALESCE(?, goal_name),
           target_amount = COALESCE(?, target_amount),
           target_date = COALESCE(?, target_date),
           priority = COALESCE(?, priority),
           status = COALESCE(?, status),
           description = COALESCE(?, description)
       WHERE goal_id = ? AND user_id = ?`
    )
    .run(
      goal_name || null,
      target_amount ? validateAmount(target_amount) : null,
      target_date || null,
      priority || null,
      status || null,
      description !== undefined ? String(description) : null,
      req.params.id,
      req.auth!.userId
    );
  if (r.changes === 0) {
    res.status(404).json({ error: 'Goal not found.' });
    return;
  }
  res.json({ message: 'Goal updated.' });
});

coreRouter.delete('/goals/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const r = db.prepare('DELETE FROM goals WHERE goal_id = ? AND user_id = ?').run(req.params.id, req.auth!.userId);
  if (r.changes === 0) {
    res.status(404).json({ error: 'Goal not found.' });
    return;
  }
  res.json({ message: 'Goal deleted.' });
});

coreRouter.post('/goals/:id/contributions', requireAuth, (req: AuthenticatedRequest, res) => {
  const { amount, entry_type, note } = req.body || {};
  const validAmt = validateAmount(amount);
  if (!validAmt) {
    res.status(400).json({ error: 'Valid positive amount is required.' });
    return;
  }
  const db = getDb();
  const goal = db
    .prepare('SELECT * FROM goals WHERE goal_id = ? AND user_id = ?')
    .get(req.params.id, req.auth!.userId) as Goal | undefined;
  if (!goal) {
    res.status(404).json({ error: 'Goal not found.' });
    return;
  }

  const isWithdrawal = entry_type === 'withdrawal';
  const current = toDecimal(goal.saved_amount);
  const delta = toDecimal(validAmt);
  const nextSaved = isWithdrawal ? Decimal.max(new Decimal(0), current.minus(delta)) : current.plus(delta);
  const nextStatus = nextSaved.gte(toDecimal(goal.target_amount)) ? 'completed' : goal.status;

  db.exec('BEGIN');
  try {
    db.prepare(
      `INSERT INTO goal_contributions (contribution_id, goal_id, user_id, entry_type, amount, note)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(uuid(), goal.goal_id, req.auth!.userId, isWithdrawal ? 'withdrawal' : 'contribution', validAmt, note || '');

    db.prepare(`UPDATE goals SET saved_amount = ?, status = ? WHERE goal_id = ? AND user_id = ?`).run(
      nextSaved.toFixed(2),
      nextStatus,
      goal.goal_id,
      req.auth!.userId
    );
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }

  res.json({
    goal_id: goal.goal_id,
    saved_amount: nextSaved.toFixed(2),
    progress_percent: calculateGoalProgress(nextSaved.toFixed(2), goal.target_amount),
    status: nextStatus,
  });
});

// --- WISHLIST (WISH-01) ---
coreRouter.get('/wishlist', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  res.json(db.prepare('SELECT * FROM wishlist WHERE user_id = ?').all(req.auth!.userId));
});

coreRouter.post('/wishlist', requireAuth, (req: AuthenticatedRequest, res) => {
  const { item_name, description, price, priority, target_date } = req.body || {};
  const validPrice = validateAmount(price);
  if (!item_name || !validPrice) {
    res.status(400).json({ error: 'Item name and valid price are required.' });
    return;
  }
  const db = getDb();
  const id = uuid();
  db.prepare(
    `INSERT INTO wishlist (wishlist_id, user_id, item_name, description, price, priority, target_date, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'wanted')`
  ).run(id, req.auth!.userId, String(item_name).trim(), description || '', validPrice, priority || 'medium', target_date || null);
  res.status(201).json({ wishlist_id: id });
});

coreRouter.put('/wishlist/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const { item_name, description, price, priority, target_date, status } = req.body || {};
  const db = getDb();
  const r = db
    .prepare(
      `UPDATE wishlist
       SET item_name = COALESCE(?, item_name),
           description = COALESCE(?, description),
           price = COALESCE(?, price),
           priority = COALESCE(?, priority),
           target_date = COALESCE(?, target_date),
           status = COALESCE(?, status)
       WHERE wishlist_id = ? AND user_id = ?`
    )
    .run(
      item_name || null,
      description !== undefined ? String(description) : null,
      price ? validateAmount(price) : null,
      priority || null,
      target_date || null,
      status || null,
      req.params.id,
      req.auth!.userId
    );
  if (r.changes === 0) {
    res.status(404).json({ error: 'Wishlist item not found.' });
    return;
  }
  res.json({ message: 'Wishlist item updated.' });
});

coreRouter.delete('/wishlist/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  db.prepare('DELETE FROM wishlist WHERE wishlist_id = ? AND user_id = ?').run(req.params.id, req.auth!.userId);
  res.json({ message: 'Wishlist item deleted.' });
});

coreRouter.post('/wishlist/:id/convert', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const item = db
    .prepare('SELECT * FROM wishlist WHERE wishlist_id = ? AND user_id = ?')
    .get(req.params.id, req.auth!.userId) as
    | { wishlist_id: string; item_name: string; description: string; price: string; priority: string; target_date: string | null }
    | undefined;

  if (!item) {
    res.status(404).json({ error: 'Wishlist item not found.' });
    return;
  }

  const goalId = uuid();
  const fallbackDate = new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10);
  db.exec('BEGIN');
  try {
    db.prepare(
      `INSERT INTO goals (goal_id, user_id, goal_name, target_amount, saved_amount, target_date, priority, status, description)
       VALUES (?, ?, ?, ?, '0.00', ?, ?, 'active', ?)`
    ).run(goalId, req.auth!.userId, item.item_name, item.price, item.target_date || fallbackDate, item.priority, item.description);

    db.prepare(`UPDATE wishlist SET status = 'converted_to_goal', converted_goal_id = ? WHERE wishlist_id = ?`).run(
      goalId,
      item.wishlist_id
    );
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }

  res.status(201).json({ goal_id: goalId, message: 'Wishlist item converted into a financial goal.' });
});

// --- EMERGENCY FUND (EMG-01) ---
coreRouter.get('/emergency', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  let fund = db.prepare('SELECT * FROM emergency_funds WHERE user_id = ?').get(req.auth!.userId) as
    | { emergency_id: string; target_amount: string; current_amount: string }
    | undefined;
  if (!fund) {
    const eid = uuid();
    db.prepare(`INSERT INTO emergency_funds (emergency_id, user_id, target_amount, current_amount) VALUES (?, ?, '150000.00', '0.00')`).run(
      eid,
      req.auth!.userId
    );
    fund = { emergency_id: eid, target_amount: '150000.00', current_amount: '0.00' };
  }
  const history = db
    .prepare('SELECT * FROM emergency_transactions WHERE user_id = ? ORDER BY created_at DESC')
    .all(req.auth!.userId);
  res.json({ ...fund, history });
});

coreRouter.put('/emergency', requireAuth, (req: AuthenticatedRequest, res) => {
  const validTarget = validateAmount(req.body?.target_amount);
  if (!validTarget) {
    res.status(400).json({ error: 'Valid positive emergency fund target is required.' });
    return;
  }
  const db = getDb();
  db.prepare(`UPDATE emergency_funds SET target_amount = ?, updated_at = datetime('now') WHERE user_id = ?`).run(
    validTarget,
    req.auth!.userId
  );
  res.json({ target_amount: validTarget });
});

coreRouter.post('/emergency/entry', requireAuth, (req: AuthenticatedRequest, res) => {
  const { amount, entry_type, note } = req.body || {};
  const validAmt = validateAmount(amount);
  if (!validAmt) {
    res.status(400).json({ error: 'Valid positive amount is required.' });
    return;
  }
  const db = getDb();
  const fund = db.prepare('SELECT * FROM emergency_funds WHERE user_id = ?').get(req.auth!.userId) as
    | { emergency_id: string; current_amount: string }
    | undefined;
  if (!fund) {
    res.status(404).json({ error: 'Emergency fund record not found.' });
    return;
  }

  const isWithdraw = entry_type === 'withdrawal';
  const nextAmt = isWithdraw
    ? Decimal.max(new Decimal(0), toDecimal(fund.current_amount).minus(toDecimal(validAmt)))
    : toDecimal(fund.current_amount).plus(toDecimal(validAmt));

  db.exec('BEGIN');
  try {
    db.prepare(
      `INSERT INTO emergency_transactions (entry_id, emergency_id, user_id, entry_type, amount, note)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(uuid(), fund.emergency_id, req.auth!.userId, isWithdraw ? 'withdrawal' : 'contribution', validAmt, note || '');
    db.prepare(`UPDATE emergency_funds SET current_amount = ?, updated_at = datetime('now') WHERE emergency_id = ?`).run(
      nextAmt.toFixed(2),
      fund.emergency_id
    );
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  res.json({ current_amount: nextAmt.toFixed(2) });
});
