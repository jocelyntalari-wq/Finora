import { createHmac, randomInt } from 'node:crypto';
import nodemailer from 'nodemailer';
import { Router } from 'express';
import { getDb, logAudit, uuid } from '../db.js';
import { createUserAccount, getJwtSecret, hashPassword, requireAuth, signToken, verifyPassword, type AuthenticatedRequest } from '../auth.js';
import { createDemoWorkspace } from '../demoSeed.js';
import type { FinancialCategory, LanguageCode } from '../../shared/types.js';

export const authRouter = Router();

const VALID_CATEGORIES: FinancialCategory[] = ['Student', 'Entrepreneur', 'Employee', 'Household'];
const VALID_LANGS: LanguageCode[] = ['en', 'te', 'hi'];

authRouter.post('/auth/register', (req, res) => {
  try {
    const { email, password, fullName, preferredLanguage, financialCategory } = req.body || {};
    if (!email || typeof email !== 'string' || !isAccountEmail(email.trim())) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (!password || typeof password !== 'string' || password.length < 6 || password.length > 1024) {
      res.status(400).json({ error: 'Password must be at least 6 characters long.' });
      return;
    }
    if (!fullName || typeof fullName !== 'string' || fullName.trim().length < 2) {
      res.status(400).json({ error: 'Please enter your full name.' });
      return;
    }

    const lang: LanguageCode = VALID_LANGS.includes(preferredLanguage) ? preferredLanguage : 'en';
    const cat: FinancialCategory = VALID_CATEGORIES.includes(financialCategory) ? financialCategory : 'Employee';

    const { userId, token } = createUserAccount({
      email,
      password,
      fullName,
      preferredLanguage: lang,
      financialCategory: cat,
    });

    res.status(201).json({ token, userId, message: 'Account created successfully.' });
  } catch (err: unknown) {
    if (err instanceof Error && err.message === 'EMAIL_EXISTS') {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }
    res.status(500).json({ error: 'Unable to create account right now. Please try again.' });
  }
});

authRouter.post('/auth/login', (req, res) => {
  const { email, password } = req.body || {};
  if (typeof email !== 'string' || typeof password !== 'string' || !email || !password || password.length > 1024) {
    res.status(400).json({ error: 'Email and password are required.' });
    return;
  }

  const db = getDb();
  const user = db
    .prepare('SELECT user_id, email, password_hash, role, full_name FROM users WHERE email = ?')
    .get(String(email).trim().toLowerCase()) as
    | { user_id: string; email: string; password_hash: string; role: string; full_name: string }
    | undefined;

  if (!user || user.role === 'demo' || user.email === 'demo@finora.in' || !verifyPassword(String(password), user.password_hash)) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }

  const token = signToken({ userId: user.user_id, email: user.email, role: user.role });
  logAudit(db, user.user_id, 'USER_LOGIN', 'user', user.user_id);
  res.json({ token, userId: user.user_id, fullName: user.full_name });
});

authRouter.post('/auth/demo', (req, res) => {
  try {
    const requestedCat = VALID_CATEGORIES.includes(req.body?.category)
      ? (req.body.category as FinancialCategory)
      : 'Employee';
    const { userId, token } = createDemoWorkspace(requestedCat);
    res.json({ token, userId, isDemo: true });
  } catch {
    res.status(500).json({ error: 'Could not initialize demo workspace.' });
  }
});

authRouter.post('/auth/logout', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  if (req.auth!.sessionId && req.auth!.expiresAt) {
    db.prepare('DELETE FROM revoked_sessions WHERE expires_at <= unixepoch()').run();
    db.prepare('INSERT OR IGNORE INTO revoked_sessions (session_id, expires_at) VALUES (?, ?)')
      .run(req.auth!.sessionId, req.auth!.expiresAt);
  }
  logAudit(db, req.auth!.userId, 'USER_LOGOUT', 'user', req.auth!.userId);
  res.json({ message: 'Logged out successfully.' });
});

function isAccountEmail(email: string): boolean {
  return email.length <= 254 && /^[^\s<>,;@]+@[^\s<>,;@]+\.[^\s<>,;@]+$/.test(email);
}

function resetTokenHash(email: string, token: string): string {
  return createHmac('sha256', getJwtSecret()).update(JSON.stringify(['password-reset', email, token])).digest('hex');
}

function recoverySmtpSettings() {
  const brevoLogin = process.env.BREVO_SMTP_LOGIN?.trim();
  const brevoKey = process.env.BREVO_SMTP_KEY?.trim();
  if (brevoLogin || brevoKey) {
    if (!brevoLogin || !brevoKey) return null;
    return {
      host: 'smtp-relay.brevo.com',
      port: 587,
      secure: false,
      auth: { user: brevoLogin, pass: brevoKey },
    };
  }

  const smtpUrl = process.env.FINORA_SMTP_URL;
  if (!smtpUrl) return null;
  try {
    const smtp = new URL(smtpUrl);
    if (!smtp.hostname || !['smtp:', 'smtps:'].includes(smtp.protocol)) return null;
    return {
      host: smtp.hostname,
      port: Number(smtp.port) || (smtp.protocol === 'smtps:' ? 465 : 587),
      secure: smtp.protocol === 'smtps:',
      auth: smtp.username ? {
        user: decodeURIComponent(smtp.username),
        pass: decodeURIComponent(smtp.password),
      } : undefined,
    };
  } catch {
    return null;
  }
}

authRouter.post('/auth/request-password-reset', async (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  if (!isAccountEmail(email)) {
    res.status(400).json({ error: 'Enter a valid email address.' });
    return;
  }

  const smtp = recoverySmtpSettings();
  const sender = process.env.FINORA_RESET_FROM?.trim();
  if (!smtp || !sender) {
    res.status(503).json({ error: 'Password recovery email is unavailable. Contact your FINORA administrator.' });
    return;
  }

  const db = getDb();
  const user = db.prepare(
    "SELECT user_id FROM users WHERE email = ? AND role = 'user' AND password_hash <> '' AND email <> 'demo@finora.in'"
  ).get(email) as { user_id: string } | undefined;

  const recent = user && db.prepare('SELECT 1 FROM password_resets WHERE user_id = ? AND expires_at > unixepoch() + 840')
    .get(user.user_id);
  if (user && !recent) {
    const token = String(randomInt(1_000_000)).padStart(6, '0');
    const hash = resetTokenHash(email, token);
    db.prepare('DELETE FROM password_resets WHERE user_id = ? OR expires_at <= unixepoch()').run(user.user_id);
    db.prepare('INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES (?, ?, unixepoch() + 900)')
      .run(hash, user.user_id);
    try {
      const transport = nodemailer.createTransport({
        ...smtp,
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 15000,
        requireTLS: true,
      });
      await transport.sendMail({
        from: sender,
        to: email,
        subject: 'FINORA password reset code',
        text: `Enter this code in FINORA to reset your password. It expires in 15 minutes.\n\n${token}`,
      });
    } catch {
      db.prepare('DELETE FROM password_resets WHERE token_hash = ?').run(hash);
      console.error('[FINORA] Password recovery email delivery failed.');
    }
  }
  res.json({ message: 'If an account matches that email, a reset code will be sent.' });
});

authRouter.post('/auth/reset-password', (req, res) => {
  const { token, newPassword } = req.body || {};
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  if (!isAccountEmail(email) || typeof token !== 'string' || !/^\d{6}$/.test(token) ||
      typeof newPassword !== 'string' || newPassword.length < 6 || newPassword.length > 1024) {
    res.status(400).json({ error: 'Enter a valid reset code and a password between 6 and 1024 characters.' });
    return;
  }

  const db = getDb();
  const hash = resetTokenHash(email, token);

  db.exec('BEGIN IMMEDIATE');
  try {
    const reset = db.prepare(
      'DELETE FROM password_resets WHERE token_hash = ? AND expires_at > unixepoch() AND failed_attempts < 5 RETURNING user_id'
    ).get(hash) as { user_id: string } | undefined;
    if (!reset) {
      db.prepare(
        `UPDATE password_resets SET failed_attempts = failed_attempts + 1
         WHERE user_id = (SELECT user_id FROM users WHERE email = ?)
           AND expires_at > unixepoch() AND failed_attempts < 5`
      ).run(email);
      db.exec('COMMIT');
      res.status(400).json({ error: 'This reset code is invalid or has expired.' });
      return;
    }
    db.prepare('UPDATE users SET password_hash = ? WHERE user_id = ?').run(hashPassword(newPassword), reset.user_id);
    db.prepare('DELETE FROM password_resets WHERE user_id = ?').run(reset.user_id);
    logAudit(db, reset.user_id, 'PASSWORD_RESET', 'user', reset.user_id);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  res.json({ message: 'Password updated successfully. You can now log in.' });
});

authRouter.get('/profile', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const profile = db
    .prepare(
      `SELECT u.user_id, u.email, u.full_name, u.preferred_language, u.currency, u.created_at,
              p.financial_category, p.occupation, p.income_frequency, p.onboarding_completed, p.theme, p.notifications_enabled
       FROM users u
       JOIN user_profiles p ON u.user_id = p.user_id
       WHERE u.user_id = ?`
    )
    .get(req.auth!.userId) as Record<string, unknown> | undefined;

  if (!profile) {
    res.status(404).json({ error: 'Profile not found.' });
    return;
  }

  res.json({
    ...profile,
    onboarding_completed: Boolean(profile.onboarding_completed),
    notifications_enabled: Boolean(profile.notifications_enabled),
  });
});

authRouter.put('/profile', requireAuth, (req: AuthenticatedRequest, res) => {
  const { full_name, occupation, income_frequency, onboarding_completed, theme, currency, notifications_enabled } =
    req.body || {};
  const db = getDb();

  if (full_name && typeof full_name === 'string') {
    db.prepare('UPDATE users SET full_name = ? WHERE user_id = ?').run(full_name.trim(), req.auth!.userId);
  }
  if (currency && typeof currency === 'string') {
    db.prepare('UPDATE users SET currency = ? WHERE user_id = ?').run(currency.trim().toUpperCase(), req.auth!.userId);
  }

  db.prepare(
    `UPDATE user_profiles
     SET occupation = COALESCE(?, occupation),
         income_frequency = COALESCE(?, income_frequency),
         onboarding_completed = COALESCE(?, onboarding_completed),
         theme = COALESCE(?, theme),
         notifications_enabled = COALESCE(?, notifications_enabled),
         updated_at = datetime('now')
     WHERE user_id = ?`
  ).run(
    occupation !== undefined ? String(occupation) : null,
    income_frequency !== undefined ? String(income_frequency) : null,
    onboarding_completed !== undefined ? (onboarding_completed ? 1 : 0) : null,
    theme !== undefined ? String(theme) : null,
    notifications_enabled !== undefined ? (notifications_enabled ? 1 : 0) : null,
    req.auth!.userId
  );

  res.json({ message: 'Profile updated successfully.' });
});

authRouter.put('/profile/category', requireAuth, (req: AuthenticatedRequest, res) => {
  const { financial_category } = req.body || {};
  if (!VALID_CATEGORIES.includes(financial_category)) {
    res.status(400).json({ error: 'Invalid financial category.' });
    return;
  }
  const db = getDb();
  // SRS 4.3: Changing category must not delete existing transactions or financial records.
  db.prepare(
    `UPDATE user_profiles SET financial_category = ?, updated_at = datetime('now') WHERE user_id = ?`
  ).run(financial_category, req.auth!.userId);
  logAudit(db, req.auth!.userId, 'CATEGORY_CHANGED', 'user_profile', req.auth!.userId, { financial_category });
  res.json({ financial_category, message: 'Category updated without altering your financial records.' });
});

authRouter.put('/profile/language', requireAuth, (req: AuthenticatedRequest, res) => {
  const { preferred_language } = req.body || {};
  if (!VALID_LANGS.includes(preferred_language)) {
    res.status(400).json({ error: 'Supported languages are English (en), Telugu (te), and Hindi (hi).' });
    return;
  }
  const db = getDb();
  db.prepare('UPDATE users SET preferred_language = ? WHERE user_id = ?').run(preferred_language, req.auth!.userId);
  res.json({ preferred_language });
});

authRouter.get('/profile/export', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const uid = req.auth!.userId;
  const exportData = {
    exportedAt: new Date().toISOString(),
    user: db.prepare('SELECT user_id, email, full_name, preferred_language, currency, created_at FROM users WHERE user_id = ?').get(uid),
    profile: db.prepare('SELECT * FROM user_profiles WHERE user_id = ?').get(uid),
    transactions: db.prepare('SELECT * FROM transactions WHERE user_id = ? AND is_deleted = 0').all(uid),
    budgets: db.prepare('SELECT * FROM budgets WHERE user_id = ?').all(uid),
    goals: db.prepare('SELECT * FROM goals WHERE user_id = ?').all(uid),
    bills: db.prepare('SELECT * FROM bills WHERE user_id = ?').all(uid),
    loans: db.prepare('SELECT * FROM loans WHERE user_id = ?').all(uid),
    assets: db.prepare('SELECT * FROM assets WHERE user_id = ?').all(uid),
    liabilities: db.prepare('SELECT * FROM liabilities WHERE user_id = ?').all(uid),
    investments: db.prepare('SELECT * FROM investments WHERE user_id = ?').all(uid),
  };
  res.setHeader('Content-Disposition', 'attachment; filename="finora-data-export.json"');
  res.json(exportData);
});

authRouter.delete('/profile', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  db.prepare('DELETE FROM users WHERE user_id = ?').run(req.auth!.userId);
  res.json({ message: 'Your FINORA account and financial records have been permanently deleted.' });
});

authRouter.get('/categories', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const cats = db
    .prepare('SELECT * FROM categories WHERE is_default = 1 OR user_id = ? ORDER BY is_default DESC, category_name ASC')
    .all(req.auth!.userId);
  res.json(cats);
});

authRouter.post('/categories', requireAuth, (req: AuthenticatedRequest, res) => {
  const { category_name, category_type, financial_category, icon } = req.body || {};
  if (!category_name || typeof category_name !== 'string') {
    res.status(400).json({ error: 'Category name is required.' });
    return;
  }
  const db = getDb();
  const id = uuid();
  db.prepare(
    `INSERT INTO categories (category_id, user_id, category_name, category_type, financial_category, icon, is_default)
     VALUES (?, ?, ?, ?, ?, ?, 0)`
  ).run(id, req.auth!.userId, category_name.trim(), category_type || 'expense', financial_category || 'All', icon || 'tag');
  res.status(201).json({ category_id: id, category_name: category_name.trim() });
});
