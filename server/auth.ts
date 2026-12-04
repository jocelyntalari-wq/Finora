import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { Request, Response, NextFunction } from 'express';
import { getDb, logAudit, uuid } from './db.js';
import type { FinancialCategory, LanguageCode } from '../shared/types.js';

const developmentSecret = crypto.randomBytes(32).toString('hex');

export function getJwtSecret(): string {
  const configured = process.env.FINORA_JWT_SECRET;
  if (configured && Buffer.byteLength(configured) >= 32 && configured !== 'finora-local-dev-secret-change-in-production') {
    return configured;
  }
  if (configured || process.env.NODE_ENV === 'production') {
    throw new Error('Set FINORA_JWT_SECRET to a randomly generated secret of at least 32 bytes.');
  }
  return developmentSecret;
}

function passwordVersion(passwordHash: string): string {
  return crypto.createHmac('sha256', getJwtSecret()).update(passwordHash).digest('hex');
}

export interface AuthPayload {
  userId: string;
  email: string;
  role: string;
  passwordVersion?: string;
  sessionId?: string;
  expiresAt?: number;
}

export interface AuthenticatedRequest extends Request<Record<string, string>> {
  auth?: AuthPayload;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export function signToken(payload: AuthPayload): string {
  const account = getDb().prepare('SELECT password_hash FROM users WHERE user_id = ?')
    .get(payload.userId) as { password_hash: string };
  return jwt.sign(
    { ...payload, passwordVersion: passwordVersion(account.password_hash) },
    getJwtSecret(),
    { algorithm: 'HS256', expiresIn: payload.role === 'demo' ? '2h' : '7d', jwtid: uuid() }
  );
}

export function verifyToken(token: string): AuthPayload | null {
  try {
    const claims = jwt.verify(token, getJwtSecret(), { algorithms: ['HS256'] });
    if (typeof claims === 'string' || typeof claims.userId !== 'string' || typeof claims.jti !== 'string' ||
        typeof claims.exp !== 'number' || typeof claims.passwordVersion !== 'string') return null;
    return { ...claims, sessionId: claims.jti, expiresAt: claims.exp } as AuthPayload;
  } catch {
    return null;
  }
}

async function verifySupabaseToken(token: string): Promise<{ id: string; email: string; fullName: string } | null> {
  const supabaseUrl = process.env.VITE_SUPABASE_URL || 'https://atoqzeatmqxwlamtsxba.supabase.co';
  const supabaseKey = process.env.VITE_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_6LGZeoKCNVeIHyCkM75VNw_zo-Bs-pL';
  try {
    const res = await fetch(`${supabaseUrl}/auth/v1/user`, {
      signal: AbortSignal.timeout(5000),
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: supabaseKey,
      },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { id?: string; email?: string; user_metadata?: { full_name?: string } };
    if (!data.id || !data.email) return null;
    return {
      id: data.id,
      email: data.email.toLowerCase(),
      fullName: data.user_metadata?.full_name || data.email.split('@')[0] || 'FINORA User',
    };
  } catch {
    return null;
  }
}

export async function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
  const header = req.headers.authorization;
  const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;

  if (!token) {
    res.status(401).json({ error: 'Authentication required. Please log in to continue.' });
    return;
  }

  const payload = verifyToken(token);
  const db = getDb();

  if (!payload) {
    const sbUser = await verifySupabaseToken(token);
    if (!sbUser) {
      res.status(401).json({ error: 'Your session has expired or is invalid. Please log in again.' });
      return;
    }

    const existing = db.prepare('SELECT user_id, role FROM users WHERE user_id = ?').get(sbUser.id) as
      | { user_id: string; role: string }
      | undefined;

    if (!existing) {
      const localAccount = db.prepare('SELECT 1 FROM users WHERE email = ?').get(sbUser.email);
      if (localAccount) {
        res.status(409).json({ error: 'This email already has a FINORA account. Sign in with your FINORA password or use password recovery.' });
        return;
      }
      db.exec('BEGIN');
      try {
        db.prepare(
          `INSERT INTO users (user_id, email, password_hash, full_name, role, preferred_language, currency)
           VALUES (?, ?, '', ?, 'user', 'en', 'INR')`
        ).run(sbUser.id, sbUser.email, sbUser.fullName);
        db.prepare(
          `INSERT INTO user_profiles (profile_id, user_id, financial_category, occupation, income_frequency, onboarding_completed, theme)
           VALUES (?, ?, 'Employee', '', 'monthly', 0, 'light')`
        ).run(uuid(), sbUser.id);
        db.prepare(
          `INSERT INTO emergency_funds (emergency_id, user_id, target_amount, current_amount)
           VALUES (?, ?, '150000.00', '0.00')`
        ).run(uuid(), sbUser.id);
        db.exec('COMMIT');
      } catch (err) {
        console.error('PROFILE CREATION ERROR:', err);
        db.exec('ROLLBACK');
        res.status(500).json({ error: 'Failed to initialize user profile.' });
        return;
      }
    }

    req.auth = { userId: sbUser.id, email: sbUser.email, role: existing?.role || 'user' };
    next();
    return;
  }

  const exists = db.prepare('SELECT email, role, password_hash FROM users WHERE user_id = ?').get(payload.userId) as
    | { email: string; role: string; password_hash: string }
    | undefined;
  const revoked = db.prepare('SELECT 1 FROM revoked_sessions WHERE session_id = ?').get(payload.sessionId!);
  if (!exists || revoked || exists.email === 'demo@finora.in' ||
      payload.passwordVersion !== passwordVersion(exists.password_hash)) {
    res.status(401).json({ error: 'Your session has expired or is invalid. Please log in again.' });
    return;
  }

  req.auth = { ...payload, email: exists.email, role: exists.role };
  next();
}

export function createUserAccount(params: {
  email: string;
  password: string;
  fullName: string;
  preferredLanguage?: LanguageCode;
  financialCategory?: FinancialCategory;
  role?: 'user' | 'demo';
}): { userId: string; token: string } {
  const db = getDb();
  const normalizedEmail = params.email.trim().toLowerCase();
  const existing = db.prepare('SELECT user_id FROM users WHERE email = ?').get(normalizedEmail);
  if (existing) {
    throw new Error('EMAIL_EXISTS');
  }

  const userId = uuid();
  const profileId = uuid();
  const emergencyId = uuid();
  const passwordHash = hashPassword(params.password);
  const lang = params.preferredLanguage || 'en';
  const finCat = params.financialCategory || 'Employee';
  const role = params.role || 'user';

  db.exec('BEGIN');
  try {
    db.prepare(
      `INSERT INTO users (user_id, email, password_hash, full_name, role, preferred_language, currency)
       VALUES (?, ?, ?, ?, ?, ?, 'INR')`
    ).run(userId, normalizedEmail, passwordHash, params.fullName.trim(), role, lang);

    db.prepare(
      `INSERT INTO user_profiles (profile_id, user_id, financial_category, occupation, income_frequency, onboarding_completed, theme)
       VALUES (?, ?, ?, '', 'monthly', 0, 'light')`
    ).run(profileId, userId, finCat);

    db.prepare(
      `INSERT INTO emergency_funds (emergency_id, user_id, target_amount, current_amount)
       VALUES (?, ?, '150000.00', '0.00')`
    ).run(emergencyId, userId);

    logAudit(db, userId, 'USER_REGISTERED', 'user', userId, { email: normalizedEmail });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  const token = signToken({ userId, email: normalizedEmail, role });
  return { userId, token };
}
