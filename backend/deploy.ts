/**
 * إعدادات النشر العام (Railway): مكان التخزين الدائم، وحسابا العرض، وحدود الطلبات، وترويسات الأمان.
 * كلها غير مفعّلة في التشغيل المحلي: الحدود والكوكي الآمنة بـTANASEQ_PUBLIC=1، والدخول السريع بـTANASEQ_DEMO=1.
 */
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import path from 'node:path';
import { L } from '../shared/i18n.js';
import type { Role } from '../shared/types.js';
import { generatePassword, isDemoUsername, type Accounts } from './auth.js';
import type { Repository } from './db.js';
import { langMiddleware } from './i18n.js';
import { DEFAULT_DB_PATH, PRIVATE_DIR, PROJECT_ROOT } from './paths.js';

type Env = Record<string, string | undefined>;

export const isPublicMode = (env: Env = process.env) => env.TANASEQ_PUBLIC === '1';
export const isDemoMode = (env: Env = process.env) => env.TANASEQ_DEMO === '1';

/** مكان القاعدة والملفات الخاصة. في النشر العام يلزم مجلد دائم، وإلا ضاعت البيانات مع كل نشر. */
export function storagePaths(env: Env = process.env) {
  const root = env.TANASEQ_DATA_DIR || env.RAILWAY_VOLUME_MOUNT_PATH;
  if (isPublicMode(env) && !root && !env.TANASEQ_DB) {
    throw new Error('No persistent storage: attach a Railway volume (mount path /data) or set TANASEQ_DATA_DIR.');
  }
  return {
    dbPath: env.TANASEQ_DB ? path.resolve(PROJECT_ROOT, env.TANASEQ_DB) : root ? path.resolve(root, 'tanaseq.db') : DEFAULT_DB_PATH,
    privateDir: env.TANASEQ_PRIVATE_DIR ? path.resolve(PROJECT_ROOT, env.TANASEQ_PRIVATE_DIR) : root ? path.resolve(root, 'private') : PRIVATE_DIR,
  };
}

/* ---------------- حسابا العرض ---------------- */

export const DEMO_ACCOUNTS = {
  admin: { username: 'demo.admin', display_name: 'Demo Admin', role: 'admin', agency: null },
  user: { username: 'demo.agency', display_name: 'Demo Agency User', role: 'user', agency: 'جهة المياه' },
} as const satisfies Record<Role, { username: string; display_name: string; role: Role; agency: string | null }>;

/**
 * ينشئ حسابي العرض عند تفعيل الدخول السريع ويعطّلهما (وجلساتهما) عند إيقافه.
 * كلمة المرور عشوائية ولا تُعرض ولا تُسجَّل، فالدخول إليهما من زر العرض فقط.
 */
export async function syncDemoAccounts(accounts: Accounts, repo: Repository, enabled: boolean) {
  for (const d of Object.values(DEMO_ACCOUNTS)) {
    const existing = accounts.rawByUsername(d.username);
    if (!enabled) {
      if (existing?.active) accounts.setActive(existing.user_id, false);
      continue;
    }
    const agency_id = d.agency ? repo.findOrCreateAgency(d.agency).agency_id : null;
    if (!existing) {
      await accounts.create({ username: d.username, display_name: d.display_name, password: generatePassword(), role: d.role, agency_id });
      continue;
    }
    if (!existing.active) accounts.setActive(existing.user_id, true);
    if (existing.role !== d.role || existing.agency_id !== agency_id) accounts.update({ user_id: existing.user_id, display_name: d.display_name, role: d.role, agency_id });
  }
}

/** أقصى عدد مشاريع يصل إليه زوار العرض (كشف التعارض يقارن المشاريع ببعضها) */
export const DEMO_MAX_PROJECTS = 200;

/** يمنع حسابي العرض المشتركين من تغيير الحسابات وكلمات المرور */
export function blockDemo(req: Request, res: Response, next: NextFunction) {
  if (req.actor && isDemoUsername(req.actor.username)) {
    return res.status(403).json({ error: L('إدارة الحسابات وكلمات المرور موقوفة في العرض العام.', 'Account and password changes are disabled in the public demo.') });
  }
  next();
}

/* ---------------- حدود الطلبات ---------------- */

/** عنوان الزائر: خلف وسيط Railway يصل في X-Real-IP، ومحليًا من الاتصال نفسه */
export const clientIp = (req: Request, publicMode: boolean) => (publicMode && req.get('x-real-ip')) || req.ip || req.socket.remoteAddress || 'local';

const MIN = 60_000;
const HOUR = 60 * MIN;

/** عدّاد بنافذة زمنية في الذاكرة؛ يكفي لأن الخدمة نسخة واحدة (القرص الدائم لا يدعم أكثر) */
function limit(max: number, windowMs: number, key: (req: Request) => string): RequestHandler {
  const hits = new Map<string, { count: number; until: number }>();
  return (req, res, next) => {
    const now = Date.now();
    if (hits.size > 5000) for (const [k, v] of hits) if (v.until <= now) hits.delete(k);
    const k = key(req);
    let h = hits.get(k);
    if (!h || h.until <= now) hits.set(k, (h = { count: 0, until: now + windowMs }));
    if (++h.count <= max) return next();
    res.setHeader('Retry-After', String(Math.ceil((h.until - now) / 1000)));
    langMiddleware(req, res, () => res.status(429).json({ error: L('طلبات كثيرة. انتظر قليلًا ثم حاول مجددًا.', 'Too many requests. Wait a little and try again.') }));
  };
}

/** حدود النشر العام، كل حد لكل زائر. */
export function publicLimits() {
  const ip = (req: Request) => clientIp(req, true);
  const isWrite = (req: Request) => !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
  const writes = limit(60, MIN, ip);
  return {
    general: [limit(300, MIN, ip), ((req, res, next) => (isWrite(req) ? writes(req, res, next) : next())) as RequestHandler],
    signIn: [limit(30, 15 * MIN, ip)],
    assistant: [limit(30, 15 * MIN, ip)],
    bulk: [limit(10, HOUR, ip)],
  };
}

/* ---------------- ترويسات الأمان ---------------- */

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://tile.openstreetmap.org",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

export const securityHeaders: RequestHandler = (_req, res, next) => {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  // خادم الخرائط OpenStreetMap يحتاج أصل الموقع في Referer
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
};
