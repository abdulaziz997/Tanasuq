import bcrypt from 'bcryptjs';
import type Database from 'better-sqlite3';
import type { NextFunction, Request, Response } from 'express';
import session from 'express-session';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { Account, CurrentUser, Role } from '../shared/types.js';
import { L } from '../shared/i18n.js';

export const BCRYPT_COST = 10;
export const SESSION_MAX_AGE_MS = 8 * 60 * 60 * 1000;

declare module 'express-session' {
  interface SessionData {
    userId?: number;
    epoch?: number;
    csrf?: string;
  }
}

/** The current account as loaded from the database on every protected request */
export interface Actor extends CurrentUser {
  session_epoch: number;
  /** AI rate-limit key: per session for the shared demo accounts */
  limit_key?: string;
}

declare module 'express-serve-static-core' {
  interface Request {
    actor?: Actor;
  }
}

/** SQLite session store compatible with express-session (sessions table in the same database). */
export class SqliteSessionStore extends session.Store {
  private stmts;
  constructor(db: Database.Database) {
    super();
    this.stmts = {
      get: db.prepare('SELECT sess, expires FROM sessions WHERE sid = ?'),
      set: db.prepare('INSERT INTO sessions (sid, sess, expires) VALUES (?, ?, ?) ON CONFLICT(sid) DO UPDATE SET sess=excluded.sess, expires=excluded.expires'),
      destroy: db.prepare('DELETE FROM sessions WHERE sid = ?'),
      touch: db.prepare('UPDATE sessions SET expires = ? WHERE sid = ?'),
      prune: db.prepare('DELETE FROM sessions WHERE expires < ?'),
    };
  }
  private expiry(sess: session.SessionData) {
    const e = sess.cookie?.expires;
    return e ? new Date(e).getTime() : Date.now() + SESSION_MAX_AGE_MS;
  }
  get(sid: string, cb: (err: unknown, sess?: session.SessionData | null) => void) {
    try {
      const row = this.stmts.get.get(sid) as { sess: string; expires: number } | undefined;
      if (!row || row.expires < Date.now()) return cb(null, null);
      cb(null, JSON.parse(row.sess) as session.SessionData);
    } catch (e) {
      cb(e);
    }
  }
  set(sid: string, sess: session.SessionData, cb?: (err?: unknown) => void) {
    try {
      this.stmts.set.run(sid, JSON.stringify(sess), this.expiry(sess));
      if (Math.random() < 0.05) this.stmts.prune.run(Date.now());
      cb?.();
    } catch (e) {
      cb?.(e);
    }
  }
  destroy(sid: string, cb?: (err?: unknown) => void) {
    try {
      this.stmts.destroy.run(sid);
      cb?.();
    } catch (e) {
      cb?.(e);
    }
  }
  touch(sid: string, sess: session.SessionData, cb?: () => void) {
    this.stmts.touch.run(this.expiry(sess), sid);
    cb?.();
  }
}

export function sessionMiddleware(db: Database.Database, secret: string, secure = process.env.TANASEQ_COOKIE_SECURE === '1') {
  return session({
    name: 'tanaseq.sid',
    secret,
    store: new SqliteSessionStore(db),
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      // secure=true requires HTTPS; it stays false for local HTTP so sign-in does not fail
      secure,
      maxAge: SESSION_MAX_AGE_MS,
    },
  });
}

/* ---------------- Passwords ---------------- */

export const hashPassword = (plain: string) => bcrypt.hash(plain, BCRYPT_COST);
export const verifyPassword = (plain: string, hash: string) => bcrypt.compare(plain, hash);

export function validateNewPassword(pw: unknown): string | null {
  if (typeof pw !== 'string' || pw.length < 10) return L('كلمة المرور يجب أن تكون 10 أحرف على الأقل.', 'Password must be at least 10 characters.');
  if (pw.length > 128) return L('كلمة المرور أطول من 128 حرفًا.', 'Password is longer than 128 characters.');
  if (!/[A-Za-z؀-ۿ]/.test(pw) || !/\d/.test(pw)) return L('استخدم حروفًا وأرقامًا معًا.', 'Use both letters and digits.');
  return null;
}

/** Random password for demo accounts (shown only once) */
export function generatePassword(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const bytes = randomBytes(14);
  let out = '';
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return out.slice(0, 7) + '-' + out.slice(7);
}

/* ---------------- Accounts ---------------- */

/** Names reserved for the public demo accounts (see deploy.ts) */
export const isDemoUsername = (username: string) => /^demo\.(admin|agency)$/i.test(username);

const USER_SELECT = `SELECT u.user_id, u.username, u.display_name, u.role, u.agency_id, a.name AS agency_name,
  u.active, u.session_epoch, u.created_at, u.updated_at, u.password_hash
  FROM users u LEFT JOIN agencies a ON a.agency_id = u.agency_id`;

interface UserRow {
  user_id: number;
  username: string;
  display_name: string;
  role: Role;
  agency_id: number | null;
  agency_name: string | null;
  active: number;
  session_epoch: number;
  created_at: string;
  updated_at: string;
  password_hash: string;
}

export function createAccounts(db: Database.Database) {
  const stmts = {
    byId: db.prepare(`${USER_SELECT} WHERE u.user_id = ?`),
    byUsername: db.prepare(`${USER_SELECT} WHERE u.username = ?`),
    list: db.prepare(`${USER_SELECT} ORDER BY u.role, u.username`),
    insert: db.prepare(
      `INSERT INTO users (username, display_name, password_hash, role, agency_id) VALUES (@username, @display_name, @password_hash, @role, @agency_id)`,
    ),
    setActive: db.prepare(
      `UPDATE users SET active = ?, session_epoch = session_epoch + 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE user_id = ?`,
    ),
    setPassword: db.prepare(
      `UPDATE users SET password_hash = ?, session_epoch = session_epoch + 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE user_id = ?`,
    ),
    update: db.prepare(
      `UPDATE users SET display_name=@display_name, role=@role, agency_id=@agency_id, session_epoch = session_epoch + 1,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE user_id=@user_id`,
    ),
    activeAdmins: db.prepare(`SELECT COUNT(*) AS n FROM users WHERE role='admin' AND active=1`),
  };

  const toAccount = (r: UserRow): Account => ({
    user_id: r.user_id,
    username: r.username,
    display_name: r.display_name,
    role: r.role,
    agency_id: r.agency_id,
    agency_name: r.agency_name,
    active: r.active === 1,
    created_at: r.created_at,
    updated_at: r.updated_at,
  });

  return {
    raw: (id: number) => (stmts.byId.get(id) as UserRow | undefined) ?? null,
    rawByUsername: (u: string) => (stmts.byUsername.get(u.trim()) as UserRow | undefined) ?? null,
    get: (id: number) => {
      const r = stmts.byId.get(id) as UserRow | undefined;
      return r ? toAccount(r) : null;
    },
    list: () => (stmts.list.all() as UserRow[]).map(toAccount),
    activeAdminCount: () => (stmts.activeAdmins.get() as { n: number }).n,
    async create(input: { username: string; display_name: string; password: string; role: Role; agency_id: number | null }) {
      const info = stmts.insert.run({ ...input, password_hash: await hashPassword(input.password) });
      return Number(info.lastInsertRowid);
    },
    setActive: (id: number, active: boolean) => stmts.setActive.run(active ? 1 : 0, id),
    async setPassword(id: number, password: string) {
      stmts.setPassword.run(await hashPassword(password), id);
    },
    update: (u: { user_id: number; display_name: string; role: Role; agency_id: number | null }) => stmts.update.run(u),
  };
}

export type Accounts = ReturnType<typeof createAccounts>;

/* ---------------- Sign-in attempt limiter ---------------- */

export function createLoginLimiter({ max = 5, windowMs = 15 * 60 * 1000 } = {}) {
  const attempts = new Map<string, { count: number; first: number }>();
  const key = (ip: string, username: string) => `${ip}|${username.toLowerCase()}`;
  return {
    blocked(ip: string, username: string) {
      const a = attempts.get(key(ip, username));
      if (!a) return false;
      if (Date.now() - a.first > windowMs) {
        attempts.delete(key(ip, username));
        return false;
      }
      return a.count >= max;
    },
    fail(ip: string, username: string) {
      const k = key(ip, username);
      const a = attempts.get(k);
      if (!a || Date.now() - a.first > windowMs) attempts.set(k, { count: 1, first: Date.now() });
      else a.count++;
    },
    reset(ip: string, username: string) {
      attempts.delete(key(ip, username));
    },
  };
}

/* ---------------- Middleware ---------------- */

/** Loads the account from the database on every protected request; the session does not carry the role or agency. */
export function requireAuth(accounts: Accounts) {
  return (req: Request, res: Response, next: NextFunction) => {
    const userId = req.session?.userId;
    if (!userId) return res.status(401).json({ error: L('سجّل الدخول للمتابعة.', 'Sign in to continue.') });
    const row = accounts.raw(userId);
    if (!row || row.active !== 1 || row.session_epoch !== req.session.epoch) {
      return req.session.destroy(() => res.status(401).json({ error: L('انتهت الجلسة. سجّل الدخول مرة أخرى.', 'Your session has ended. Sign in again.') }));
    }
    req.actor = {
      user_id: row.user_id,
      username: row.username,
      display_name: row.display_name,
      role: row.role,
      agency_id: row.agency_id,
      agency_name: row.agency_name,
      session_epoch: row.session_epoch,
      ...(isDemoUsername(row.username) ? { demo: true as const, limit_key: req.sessionID } : {}),
    };
    next();
  };
}

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (req.actor?.role !== 'admin') return res.status(403).json({ error: L('هذه العملية متاحة للمسؤول فقط.', 'This action is for administrators only.') });
  next();
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF protection using the synchronizer token pattern: mutating requests need an X-CSRF-Token header
 * matching the token stored in the session.
 */
export function csrfProtection(req: Request, res: Response, next: NextFunction) {
  if (SAFE_METHODS.has(req.method)) return next();
  const expected = req.session?.csrf;
  const got = req.get('x-csrf-token');
  if (!expected || !got || got.length !== expected.length || !timingSafeEqual(Buffer.from(got), Buffer.from(expected))) {
    return res.status(403).json({ error: L('رمز الحماية غير صالح. أعد تحميل الصفحة ثم حاول مجددًا.', 'Invalid security token. Reload the page and try again.') });
  }
  next();
}

export const newCsrfToken = () => randomBytes(24).toString('base64url');

export function toCurrentUser(a: Actor): CurrentUser {
  return {
    user_id: a.user_id,
    username: a.username,
    display_name: a.display_name,
    role: a.role,
    agency_id: a.agency_id,
    agency_name: a.agency_name,
    ...(isDemoUsername(a.username) ? { demo: true as const } : {}),
  };
}
