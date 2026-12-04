import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

let dbInstance: DatabaseSync | null = null;

export function getDbPath(): string {
  return process.env.FINORA_DB_PATH || path.join(process.cwd(), 'data', 'finora.db');
}

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;

  const dbPath = getDbPath();
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }

  initSchema(db);
  seedDefaultCategories(db);
  dbInstance = db;
  return db;
}

export function closeDb(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

export function uuid(): string {
  return crypto.randomUUID();
}

function initSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      user_id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      preferred_language TEXT NOT NULL DEFAULT 'en',
      currency TEXT NOT NULL DEFAULT 'INR',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS revoked_sessions (
      session_id TEXT PRIMARY KEY,
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS password_resets (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL,
      failed_attempts INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS user_profiles (
      profile_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL UNIQUE REFERENCES users(user_id) ON DELETE CASCADE,
      financial_category TEXT NOT NULL DEFAULT 'Employee',
      occupation TEXT NOT NULL DEFAULT '',
      income_frequency TEXT NOT NULL DEFAULT 'monthly',
      onboarding_completed INTEGER NOT NULL DEFAULT 0,
      theme TEXT NOT NULL DEFAULT 'light',
      notifications_enabled INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS categories (
      category_id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(user_id) ON DELETE CASCADE,
      category_name TEXT NOT NULL,
      category_type TEXT NOT NULL DEFAULT 'expense',
      financial_category TEXT NOT NULL DEFAULT 'All',
      icon TEXT NOT NULL DEFAULT 'tag',
      is_default INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS statement_imports (
      statement_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
      file_name TEXT NOT NULL,
      file_format TEXT NOT NULL,
      file_size INTEGER NOT NULL,
      storage_path TEXT NOT NULL,
      processing_status TEXT NOT NULL DEFAULT 'parsed',
      total_rows INTEGER NOT NULL DEFAULT 0,
      confirmed_rows INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS statement_rows (
      row_id TEXT PRIMARY KEY,
      statement_id TEXT NOT NULL REFERENCES statement_imports(statement_id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
      raw_json TEXT NOT NULL,
      transaction_date TEXT NOT NULL,
      description TEXT NOT NULL,
      debit TEXT NOT NULL DEFAULT '0',
      credit TEXT NOT NULL DEFAULT '0',
      amount TEXT NOT NULL,
      reference_number TEXT,
      balance TEXT,
      suggested_type TEXT NOT NULL,
      suggested_category_id TEXT,
      confidence TEXT NOT NULL DEFAULT 'medium',
      is_duplicate_candidate INTEGER NOT NULL DEFAULT 0,
      needs_review INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending'
    );

    CREATE TABLE IF NOT EXISTS documents (
      document_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
      document_name TEXT NOT NULL,
      document_type TEXT NOT NULL,
      storage_path TEXT NOT NULL,
      mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
      file_size INTEGER NOT NULL DEFAULT 0,
      processing_status TEXT NOT NULL DEFAULT 'stored',
      extracted_json TEXT,
      uploaded_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS transactions (
      transaction_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      amount TEXT NOT NULL,
      transaction_type TEXT NOT NULL,
      category_id TEXT REFERENCES categories(category_id) ON DELETE SET NULL,
      transaction_date TEXT NOT NULL,
      payment_method TEXT NOT NULL DEFAULT 'UPI',
      description TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'manual',
      import_reference TEXT,
      classification_status TEXT NOT NULL DEFAULT 'manual',
      suggested_category_id TEXT,
      receipt_document_id TEXT REFERENCES documents(document_id) ON DELETE SET NULL,
      is_deleted INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_tx_user_date ON transactions(user_id, transaction_date);
    CREATE INDEX IF NOT EXISTS idx_tx_user_cat ON transactions(user_id, category_id);

    CREATE TABLE IF NOT EXISTS merchant_category_rules (
      rule_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
      merchant_key TEXT NOT NULL,
      category_id TEXT NOT NULL REFERENCES categories(category_id) ON DELETE CASCADE,
      transaction_type TEXT NOT NULL,
      hit_count INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, merchant_key, transaction_type)
    );

    CREATE TABLE IF NOT EXISTS categorisation_history (
      history_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
      transaction_id TEXT NOT NULL REFERENCES transactions(transaction_id) ON DELETE CASCADE,
      previous_category_id TEXT,
      new_category_id TEXT,
      previous_status TEXT NOT NULL,
      new_status TEXT NOT NULL,
      action_type TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS budgets (
      budget_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
      category_id TEXT NOT NULL REFERENCES categories(category_id) ON DELETE CASCADE,
      budget_name TEXT NOT NULL,
      budget_amount TEXT NOT NULL,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      alert_threshold INTEGER NOT NULL DEFAULT 80,
      rollover_enabled INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active'
    );

    CREATE TABLE IF NOT EXISTS goals (
      goal_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
      goal_name TEXT NOT NULL,
      target_amount TEXT NOT NULL,
      saved_amount TEXT NOT NULL DEFAULT '0',
      target_date TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT 'medium',
      status TEXT NOT NULL DEFAULT 'active',
      description TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS goal_contributions (
      contribution_id TEXT PRIMARY KEY,
      goal_id TEXT NOT NULL REFERENCES goals(goal_id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
      entry_type TEXT NOT NULL DEFAULT 'contribution',
      amount TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS wishlist (
      wishlist_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
      item_name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      price TEXT NOT NULL,
      image_path TEXT,
      priority TEXT NOT NULL DEFAULT 'medium',
      target_date TEXT,
      status TEXT NOT NULL DEFAULT 'wanted',
      converted_goal_id TEXT
    );

    CREATE TABLE IF NOT EXISTS emergency_funds (
      emergency_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL UNIQUE REFERENCES users(user_id) ON DELETE CASCADE,
      target_amount TEXT NOT NULL DEFAULT '150000',
      current_amount TEXT NOT NULL DEFAULT '0',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS emergency_transactions (
      entry_id TEXT PRIMARY KEY,
      emergency_id TEXT NOT NULL REFERENCES emergency_funds(emergency_id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
      entry_type TEXT NOT NULL,
      amount TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS bills (
      bill_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
      bill_name TEXT NOT NULL,
      bill_category TEXT NOT NULL DEFAULT 'Utilities',
      amount TEXT NOT NULL,
      due_date TEXT NOT NULL,
      frequency TEXT NOT NULL DEFAULT 'monthly',
      status TEXT NOT NULL DEFAULT 'Upcoming',
      reminder_enabled INTEGER NOT NULL DEFAULT 1,
      is_essential INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS loans (
      loan_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
      loan_name TEXT NOT NULL,
      loan_type TEXT NOT NULL,
      principal_amount TEXT NOT NULL,
      interest_rate TEXT NOT NULL,
      emi_amount TEXT NOT NULL,
      payment_frequency TEXT NOT NULL DEFAULT 'monthly',
      outstanding_balance TEXT NOT NULL,
      start_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active'
    );

    CREATE TABLE IF NOT EXISTS loan_payments (
      payment_id TEXT PRIMARY KEY,
      loan_id TEXT NOT NULL REFERENCES loans(loan_id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
      amount TEXT NOT NULL,
      principal_component TEXT NOT NULL,
      interest_component TEXT NOT NULL,
      payment_date TEXT NOT NULL,
      reference TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS assets (
      asset_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
      asset_name TEXT NOT NULL,
      asset_type TEXT NOT NULL,
      recorded_value TEXT NOT NULL,
      valuation_date TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS liabilities (
      liability_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
      liability_name TEXT NOT NULL,
      liability_type TEXT NOT NULL,
      outstanding_amount TEXT NOT NULL,
      recorded_date TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS net_worth_history (
      snapshot_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
      snapshot_date TEXT NOT NULL,
      total_assets TEXT NOT NULL,
      total_liabilities TEXT NOT NULL,
      net_worth TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS investments (
      investment_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
      instrument_name TEXT NOT NULL,
      investment_type TEXT NOT NULL,
      invested_amount TEXT NOT NULL,
      current_value TEXT NOT NULL,
      units TEXT NOT NULL DEFAULT '1',
      purchase_date TEXT NOT NULL,
      is_simulated_quote INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS households (
      household_id TEXT PRIMARY KEY,
      owner_user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
      household_name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS household_members (
      member_id TEXT PRIMARY KEY,
      household_id TEXT NOT NULL REFERENCES households(household_id) ON DELETE CASCADE,
      user_id TEXT REFERENCES users(user_id) ON DELETE SET NULL,
      member_name TEXT NOT NULL,
      member_email TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'member',
      permission_level TEXT NOT NULL DEFAULT 'viewer',
      invitation_status TEXT NOT NULL DEFAULT 'pending'
    );

    CREATE TABLE IF NOT EXISTS shared_expenses (
      shared_expense_id TEXT PRIMARY KEY,
      household_id TEXT NOT NULL REFERENCES households(household_id) ON DELETE CASCADE,
      paid_by_member_id TEXT NOT NULL REFERENCES household_members(member_id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      total_amount TEXT NOT NULL,
      split_method TEXT NOT NULL DEFAULT 'equal',
      expense_date TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS shared_expense_splits (
      split_id TEXT PRIMARY KEY,
      shared_expense_id TEXT NOT NULL REFERENCES shared_expenses(shared_expense_id) ON DELETE CASCADE,
      member_id TEXT NOT NULL REFERENCES household_members(member_id) ON DELETE CASCADE,
      share_amount TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS expense_settlements (
      settlement_id TEXT PRIMARY KEY,
      household_id TEXT NOT NULL REFERENCES households(household_id) ON DELETE CASCADE,
      payer_member_id TEXT NOT NULL REFERENCES household_members(member_id) ON DELETE CASCADE,
      receiver_member_id TEXT NOT NULL REFERENCES household_members(member_id) ON DELETE CASCADE,
      amount TEXT NOT NULL,
      settlement_status TEXT NOT NULL DEFAULT 'settled',
      settled_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS alerts (
      alert_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
      alert_type TEXT NOT NULL,
      alert_message TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'info',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      read_status INTEGER NOT NULL DEFAULT 0,
      dismissed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS calendar_events (
      event_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      event_type TEXT NOT NULL,
      amount TEXT NOT NULL DEFAULT '0',
      event_date TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS savings_challenges (
      challenge_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
      challenge_name TEXT NOT NULL,
      challenge_type TEXT NOT NULL,
      target_amount TEXT NOT NULL,
      saved_amount TEXT NOT NULL DEFAULT '0',
      duration_days INTEGER NOT NULL DEFAULT 30,
      start_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active'
    );

    CREATE TABLE IF NOT EXISTS challenge_contributions (
      contribution_id TEXT PRIMARY KEY,
      challenge_id TEXT NOT NULL REFERENCES savings_challenges(challenge_id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
      amount TEXT NOT NULL,
      contributed_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS learning_progress (
      progress_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
      lesson_id TEXT NOT NULL,
      completed INTEGER NOT NULL DEFAULT 0,
      quiz_score INTEGER,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, lesson_id)
    );

    CREATE TABLE IF NOT EXISTS ai_conversations (
      message_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      metadata_json TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tax_records (
      tax_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
      financial_year TEXT NOT NULL,
      regime TEXT NOT NULL,
      gross_income TEXT NOT NULL,
      deduction_80c TEXT NOT NULL DEFAULT '0',
      deduction_80d TEXT NOT NULL DEFAULT '0',
      hra_exemption TEXT NOT NULL DEFAULT '0',
      estimated_tax TEXT NOT NULL,
      rule_version TEXT NOT NULL,
      assumptions_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_events (
      audit_id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(user_id) ON DELETE SET NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      details_json TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  const resetColumns = db.prepare('PRAGMA table_info(password_resets)').all();
  if (!resetColumns.some((column) => column.name === 'failed_attempts')) {
    db.exec('ALTER TABLE password_resets ADD COLUMN failed_attempts INTEGER NOT NULL DEFAULT 0');
  }
}

function seedDefaultCategories(db: DatabaseSync): void {
  const defaults: Array<[string, string, string, string, string]> = [
    ['cat-food', 'Food', 'expense', 'All', 'utensils'],
    ['cat-rent', 'Rent', 'expense', 'All', 'home'],
    ['cat-shopping', 'Shopping', 'expense', 'All', 'shopping-bag'],
    ['cat-travel', 'Travel', 'expense', 'All', 'car'],
    ['cat-bills', 'Bills', 'expense', 'All', 'receipt'],
    ['cat-emi', 'EMI', 'expense', 'All', 'landmark'],
    ['cat-education', 'Education', 'expense', 'Student', 'graduation-cap'],
    ['cat-medical', 'Medical', 'expense', 'All', 'heart-pulse'],
    ['cat-entertainment', 'Entertainment', 'expense', 'All', 'film'],
    ['cat-savings', 'Savings', 'both', 'All', 'piggy-bank'],
    ['cat-salary', 'Salary & Bonus', 'income', 'Employee', 'briefcase'],
    ['cat-pocket-money', 'Pocket Money & Stipend', 'income', 'Student', 'wallet'],
    ['cat-business-rev', 'Business Revenue', 'income', 'Entrepreneur', 'trending-up'],
    ['cat-business-exp', 'Business Expenses', 'expense', 'Entrepreneur', 'building-2'],
    ['cat-groceries', 'Groceries & Household', 'expense', 'Household', 'shopping-cart'],
    ['cat-freelance-inc', 'Freelance Income', 'income', 'Entrepreneur', 'laptop'],
    ['cat-client-pay', 'Client Payments', 'income', 'Entrepreneur', 'indian-rupee'],
    ['cat-consulting-inc', 'Consulting Income', 'income', 'Entrepreneur', 'briefcase'],
    ['cat-product-sales', 'Product Sales', 'income', 'Entrepreneur', 'package'],
    ['cat-service-rev', 'Service Revenue', 'income', 'Entrepreneur', 'wrench'],
    ['cat-utilities', 'Utilities', 'expense', 'All', 'zap'],
    ['cat-office-rent', 'Office Rent', 'expense', 'Entrepreneur', 'building'],
    ['cat-software-sub', 'Software & Subscriptions', 'expense', 'Entrepreneur', 'cloud'],
    ['cat-marketing', 'Marketing & Advertising', 'expense', 'Entrepreneur', 'megaphone'],
    ['cat-equipment', 'Equipment', 'expense', 'Entrepreneur', 'monitor'],
    ['cat-salaries-exp', 'Salaries', 'expense', 'Entrepreneur', 'users'],
    ['cat-contractor-pay', 'Contractor Payments', 'expense', 'Entrepreneur', 'user-check'],
    ['cat-business-travel', 'Business Travel', 'expense', 'Entrepreneur', 'plane'],
    ['cat-taxes', 'Taxes', 'expense', 'Entrepreneur', 'file-text'],
    ['cat-other', 'Other', 'both', 'All', 'tag'],
  ];

  const stmt = db.prepare(
    `INSERT OR IGNORE INTO categories (category_id, user_id, category_name, category_type, financial_category, icon, is_default)
     VALUES (?, NULL, ?, ?, ?, ?, 1)`
  );
  for (const [id, name, cType, finCat, icon] of defaults) {
    stmt.run(id, name, cType, finCat, icon);
  }
}

export function logAudit(
  db: DatabaseSync,
  userId: string | null,
  action: string,
  entityType: string,
  entityId: string | null,
  details?: Record<string, unknown>
): void {
  db.prepare(
    `INSERT INTO audit_events (audit_id, user_id, action, entity_type, entity_id, details_json)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(uuid(), userId, action, entityType, entityId, details ? JSON.stringify(details) : null);
}
