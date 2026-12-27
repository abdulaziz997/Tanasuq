import express, { type NextFunction, type Request, type Response } from 'express';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { ApiError, DraftEdits } from '../shared/types.js';
import { AssistantRateLimitError, createAssistant } from './ai/coordinator.js';
import { AiUnavailableError, ExtractionError, geminiExtractor, type JsonModel } from './ai/extract.js';
import { GeminiError, type GeminiClient } from './ai/gemini.js';
import {
  createAccounts,
  createLoginLimiter,
  csrfProtection,
  generatePassword,
  isDemoUsername,
  newCsrfToken,
  requireAdmin,
  requireAuth,
  sessionMiddleware,
  toCurrentUser,
  validateNewPassword,
  verifyPassword,
} from './auth.js';
import { blockDemo, clientIp, DEMO_ACCOUNTS, DEMO_MAX_PROJECTS, publicLimits, securityHeaders } from './deploy.js';
import { conflictsToCsv, projectsToCsv } from './csv.js';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError, type Repository } from './db.js';
import { createDocumentsService, MAX_DOC_BYTES, UnsupportedDocumentError } from './documents.js';
import { langMiddleware } from './i18n.js';
import { createServices } from './services.js';
import { L } from '../shared/i18n.js';

export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

export interface AppOptions {
  repo: Repository;
  sessionSecret: string;
  privateDir: string;
  /** Gemini client for the coordination assistant and document analysis; null means demo mode and no document analysis */
  gemini?: () => GeminiClient | null;
  /** Document analysis model; Gemini itself by default. Replaced with a labelled mock provider in browser tests only */
  documentAi?: () => JsonModel | null;
  clientDist?: string;
  /** Public deployment behind an HTTPS proxy: secure cookies, rate limits and security headers */
  publicMode?: boolean;
  /** Quick sign-in buttons for the two demo accounts */
  demo?: boolean;
}

function sendError(res: Response, status: number, body: ApiError & Record<string, unknown>) {
  res.status(status).json(body);
}

function sendCsv(res: Response, filename: string, body: string) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(body);
}

type Handler = (req: Request, res: Response) => unknown;
/** Forwards errors from async handlers to the error handler */
const wrap = (fn: Handler) => (req: Request, res: Response, next: NextFunction) => {
  Promise.resolve(fn(req, res)).catch(next);
};

export function createApp(opts: AppOptions) {
  const { repo } = opts;
  const db = repo.db;
  const services = createServices(repo);
  const accounts = createAccounts(db);
  const publicMode = opts.publicMode ?? false;
  // The public version never contacts any AI service, even if the key is set on the server
  const gemini = () => (publicMode ? null : (opts.gemini?.() ?? null));
  const documentAi = () => {
    if (publicMode) return null;
    if (opts.documentAi) return opts.documentAi();
    const g = gemini();
    return g ? geminiExtractor(g) : null;
  };
  const documents = createDocumentsService(services, { privateDir: opts.privateDir, extractor: documentAi });
  const assistant = createAssistant({ services, gemini, off: publicMode });
  const limiter = createLoginLimiter();

  const app = express();
  app.disable('x-powered-by');
  // Exactly one proxy (Railway) in front of the server in the public deployment
  app.set('trust proxy', publicMode ? 1 : false);
  if (publicMode) app.use(securityHeaders);
  const limits = publicMode ? publicLimits() : { general: [], signIn: [], assistant: [], bulk: [] };

  const api = express.Router();
  api.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });
  // Readiness check for hosting: no session and no data
  api.get('/health', (_req, res) => {
    db.prepare('SELECT 1').get();
    res.json({ ok: true });
  });
  // Limits run before body parsing so a rejected request is never read
  api.use(...limits.general, (_req, _res, next) => next());
  api.post(['/auth/login', '/auth/demo'], ...limits.signIn, (_req, _res, next) => next());
  api.post('/assistant/ask', ...limits.assistant, (_req, _res, next) => next());
  // No file uploads in the public version, because analysis is disabled there
  if (publicMode) {
    api.post('/documents', (req, res) => langMiddleware(req, res, () => sendError(res, 503, { error: L('تحليل المستندات موقوف في النسخة العامة.', 'Document analysis is turned off in the public version.') })));
  }
  api.post(['/reset', '/projects/import'], ...limits.bulk, (_req, _res, next) => next());
  // Document uploads are size-limited raw bodies; all other requests are JSON
  api.post('/documents', express.raw({ type: () => true, limit: MAX_DOC_BYTES + 1024 }));
  api.use(express.json({ limit: '3mb' }));
  api.use(publicMode ? sessionMiddleware(db, opts.sessionSecret, true) : sessionMiddleware(db, opts.sessionSecret));
  // Request language (set after body and session parsing so its context is not lost in stream callbacks)
  api.use(langMiddleware);

  // Mutating requests must be JSON (except uploads), which blocks cross-site HTML forms
  api.use((req, res, next) => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && req.path !== '/documents' && req.method !== 'DELETE' && !req.is('application/json')) {
      return sendError(res, 415, { error: L('نوع المحتوى يجب أن يكون application/json.', 'Content-Type must be application/json.') });
    }
    next();
  });

  /* ---------- Authentication ---------- */
  /** Opens a new session for the account; shared by password sign-in and quick sign-in */
  async function startSession(req: Request, res: Response, row: NonNullable<ReturnType<typeof accounts.raw>>) {
    await new Promise<void>((resolve, reject) => req.session.regenerate((e) => (e ? reject(e) : resolve())));
    req.session.userId = row.user_id;
    req.session.epoch = row.session_epoch;
    req.session.csrf = newCsrfToken();
    const user = toCurrentUser(row);
    services.audit({ ...user, session_epoch: row.session_epoch }, 'login', 'user', row.username, [row.agency_id]);
    res.json({ user, csrfToken: req.session.csrf });
  }

  api.post(
    '/auth/login',
    wrap(async (req, res) => {
      const username = typeof req.body?.username === 'string' ? req.body.username.trim().slice(0, 64) : '';
      const password = typeof req.body?.password === 'string' ? req.body.password.slice(0, 128) : '';
      const ip = clientIp(req, publicMode);
      if (limiter.blocked(ip, username)) {
        return sendError(res, 429, { error: L('محاولات كثيرة. انتظر 15 دقيقة ثم حاول مجددًا.', 'Too many attempts. Wait 15 minutes and try again.') });
      }
      const row = username ? accounts.rawByUsername(username) : null;
      // Always verify to keep response time uniform; the error message is generic
      const ok = await verifyPassword(password, row?.password_hash ?? '$2b$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinv');
      if (!row || !ok || row.active !== 1) {
        limiter.fail(ip, username);
        return sendError(res, 401, { error: L('اسم الدخول أو كلمة المرور غير صحيحة.', 'Incorrect username or password.') });
      }
      limiter.reset(ip, username);
      await startSession(req, res, row);
    }),
  );

  api.get('/auth/options', (_req, res) => res.json({ demo: opts.demo === true }));
  // Quick sign-in: the server picks the demo account, and no password ever reaches the browser
  api.post(
    '/auth/demo',
    wrap(async (req, res) => {
      const role = req.body?.role === 'admin' || req.body?.role === 'user' ? (req.body.role as 'admin' | 'user') : null;
      const row = opts.demo && role ? accounts.rawByUsername(DEMO_ACCOUNTS[role].username) : null;
      if (!row || row.active !== 1) return sendError(res, 404, { error: L('الدخول السريع غير متاح.', 'Quick login is not available.') });
      await startSession(req, res, row);
    }),
  );

  const auth = requireAuth(accounts);
  const PUBLIC_PATHS = new Set(['/auth/login', '/auth/demo', '/auth/options']);
  api.use((req, res, next) => (PUBLIC_PATHS.has(req.path) ? next() : auth(req, res, next)));
  api.use((req, res, next) => (PUBLIC_PATHS.has(req.path) ? next() : csrfProtection(req, res, next)));

  api.get('/auth/me', (req, res) => {
    req.session.csrf ??= newCsrfToken();
    res.json({ user: toCurrentUser(req.actor!), csrfToken: req.session.csrf, ai: aiStatus() });
  });

  api.post('/auth/logout', (req, res) => {
    req.session.destroy(() => {
      res.clearCookie('tanaseq.sid');
      res.status(204).end();
    });
  });

  api.post(
    '/auth/password',
    blockDemo,
    wrap(async (req, res) => {
      const row = accounts.raw(req.actor!.user_id)!;
      const current = typeof req.body?.current_password === 'string' ? req.body.current_password : '';
      if (!(await verifyPassword(current, row.password_hash))) {
        return sendError(res, 400, { error: L('كلمة المرور الحالية غير صحيحة.', 'Current password is incorrect.'), fields: { current_password: L('كلمة المرور الحالية غير صحيحة.', 'Current password is incorrect.') } });
      }
      const problem = validateNewPassword(req.body?.new_password);
      if (problem) return sendError(res, 400, { error: problem, fields: { new_password: problem } });
      await accounts.setPassword(row.user_id, req.body.new_password);
      services.audit(req.actor!, 'password_changed', 'user', String(row.user_id), [row.agency_id]);
      // Changing the password invalidates all sessions, including the current one
      req.session.destroy(() => res.json({ ok: true, relogin: true }));
    }),
  );

  /* ---------- Accounts (admin only) ---------- */
  // Demo visitors see only the two demo accounts, not other account names
  api.get('/accounts', requireAdmin, (req, res) => res.json(accounts.list().filter((a) => !req.actor!.demo || isDemoUsername(a.username))));
  api.post(
    '/accounts',
    requireAdmin,
    blockDemo,
    wrap(async (req, res) => {
      const b = req.body ?? {};
      const fields: Record<string, string> = {};
      const username = typeof b.username === 'string' ? b.username.trim() : '';
      const display_name = typeof b.display_name === 'string' ? b.display_name.trim() : '';
      const role = b.role === 'admin' ? 'admin' : b.role === 'user' ? 'user' : null;
      const agency_id = b.agency_id === null || b.agency_id === undefined || b.agency_id === '' ? null : Number(b.agency_id);
      if (!/^[A-Za-z0-9._-]{3,32}$/.test(username)) fields.username = L('اسم الدخول 3–32 حرفًا لاتينيًا أو أرقامًا أو . _ -', 'Username must be 3–32 Latin letters, digits or . _ -');
      else if (isDemoUsername(username) || accounts.rawByUsername(username)) fields.username = L('اسم الدخول مستخدم.', 'Username is already taken.');
      if (!display_name || display_name.length > 80) fields.display_name = L('الاسم مطلوب (حتى 80 حرفًا).', 'Name is required (up to 80 characters).');
      if (!role) fields.role = L('اختر الدور.', 'Choose a role.');
      if (role === 'user' && (agency_id === null || !repo.agencyById(agency_id))) fields.agency_id = L('اختر جهة المستخدم.', 'Choose the user\'s agency.');
      if (Object.keys(fields).length) return sendError(res, 400, { error: L('تحقق من الحقول المعلّمة.', 'Check the highlighted fields.'), fields });
      const password = generatePassword();
      const id = await accounts.create({ username, display_name, password, role: role!, agency_id: role === 'admin' ? null : agency_id });
      services.audit(req.actor!, 'account_created', 'user', String(id), [agency_id], { username: { after: username }, role: { after: role } });
      // The temporary password is shown only once, in this response, and is never logged
      res.status(201).json({ account: accounts.get(id), temporary_password: password });
    }),
  );
  api.put(
    '/accounts/:id',
    requireAdmin,
    blockDemo,
    wrap(async (req, res) => {
      const id = Number(req.params.id);
      const acc = accounts.get(id);
      if (!acc) return sendError(res, 404, { error: L('الحساب غير موجود.', 'Account not found.') });
      const b = req.body ?? {};
      if (typeof b.active === 'boolean' && b.active !== acc.active) {
        if (!b.active && acc.role === 'admin' && accounts.activeAdminCount() <= 1) {
          return sendError(res, 409, { error: L('لا يمكن تعطيل آخر مسؤول فعّال.', 'You cannot disable the last active administrator.') });
        }
        accounts.setActive(id, b.active);
        services.audit(req.actor!, b.active ? 'account_enabled' : 'account_disabled', 'user', String(id), [acc.agency_id]);
      }
      if (b.role !== undefined || b.agency_id !== undefined || b.display_name !== undefined) {
        const role = b.role === 'admin' || b.role === 'user' ? b.role : acc.role;
        const agency_id = role === 'admin' ? null : b.agency_id !== undefined ? Number(b.agency_id) : acc.agency_id;
        if (acc.role === 'admin' && role !== 'admin' && acc.active && accounts.activeAdminCount() <= 1) {
          return sendError(res, 409, { error: L('لا يمكن إزالة صلاحية آخر مسؤول فعّال.', 'You cannot remove the last active administrator.') });
        }
        if (role === 'user' && (!agency_id || !repo.agencyById(agency_id))) {
          return sendError(res, 400, { error: L('اختر جهة المستخدم.', 'Choose the user\'s agency.'), fields: { agency_id: L('اختر جهة موجودة.', 'Choose an existing agency.') } });
        }
        const display_name = typeof b.display_name === 'string' && b.display_name.trim() ? b.display_name.trim().slice(0, 80) : acc.display_name;
        accounts.update({ user_id: id, display_name, role, agency_id });
        services.audit(req.actor!, 'account_updated', 'user', String(id), [acc.agency_id, agency_id], {
          role: { before: acc.role, after: role },
          agency_id: { before: acc.agency_id, after: agency_id },
        });
      }
      res.json(accounts.get(id));
    }),
  );
  api.post(
    '/accounts/:id/reset-password',
    requireAdmin,
    blockDemo,
    wrap(async (req, res) => {
      const id = Number(req.params.id);
      const acc = accounts.get(id);
      if (!acc) return sendError(res, 404, { error: L('الحساب غير موجود.', 'Account not found.') });
      const password = generatePassword();
      await accounts.setPassword(id, password);
      services.audit(req.actor!, 'password_reset', 'user', String(id), [acc.agency_id]);
      res.json({ temporary_password: password });
    }),
  );

  /* ---------- Reference data ---------- */
  api.get('/segments', (_req, res) => res.json(services.listSegments()));
  api.get('/agencies', (_req, res) => res.json(services.listAgencies()));
  api.get('/dashboard', (req, res) => res.json(services.dashboard(req.actor!)));
  api.get('/meta', (_req, res) => res.json({ data_revision: services.revision(), ai: aiStatus() }));

  /* ---------- Projects ---------- */
  // Cap on the number of projects public demo visitors can add
  const demoCapacity = (req: Request, res: Response, next: NextFunction) => {
    if (!req.actor!.demo) return next();
    const adding = typeof req.body?.csv === 'string' ? req.body.csv.trim().split('\n').length - 1 : 1;
    if (repo.listProjects().length + adding <= DEMO_MAX_PROJECTS) return next();
    sendError(res, 409, { error: L(`العرض العام محدود بـ${DEMO_MAX_PROJECTS} مشروع. يمكن للمسؤول استعادة بيانات العرض.`, `The public demo is limited to ${DEMO_MAX_PROJECTS} projects. The admin can restore the demo data.`) });
  };
  api.get('/projects', (req, res) => res.json(services.listProjects(req.actor!)));
  api.get('/projects/export.csv', (req, res) => sendCsv(res, 'tanaseq-projects.csv', projectsToCsv(services.exportProjects(req.actor!))));
  api.get('/projects/:id', (req, res) => res.json(services.getProjectDetails(req.actor!, String(req.params.id))));
  api.get('/projects/:id/activity', (req, res) => res.json(services.projectActivity(req.actor!, String(req.params.id))));
  api.get('/data-gaps', (req, res) => res.json(services.listDataGaps(req.actor!)));
  api.post('/projects/preview', (req, res) => {
    const id = typeof req.query.existing === 'string' && req.query.existing ? req.query.existing : null;
    res.json(services.previewProject(req.actor!, req.body ?? {}, id));
  });
  api.post('/projects', demoCapacity, (req, res) => res.status(201).json(services.createProject(req.actor!, req.body ?? {})));
  api.put('/projects/:id', (req, res) => res.json(services.updateProject(req.actor!, String(req.params.id), req.body ?? {})));
  api.delete('/projects/:id', (req, res) => {
    services.deleteProject(req.actor!, String(req.params.id));
    res.status(204).end();
  });
  api.post('/projects/import', demoCapacity, (req, res) => {
    const csv = req.body?.csv;
    if (typeof csv !== 'string') return sendError(res, 400, { error: L('أرسل محتوى الملف نصًا في الحقل csv.', 'Send the file content as text in the csv field.') });
    if (Buffer.byteLength(csv, 'utf8') > MAX_IMPORT_BYTES) return sendError(res, 413, { error: L('حجم الملف أكبر من 2 ميجابايت.', 'The file is larger than 2 MB.') });
    res.status(201).json(services.importCsv(req.actor!, csv));
  });
  api.post('/reset', requireAdmin, (req, res) => {
    if (req.body?.confirm !== true) return sendError(res, 400, { error: L('إعادة الضبط تحتاج تأكيدًا صريحًا.', 'Reset requires explicit confirmation.') });
    res.json({ imported: services.resetDemo(req.actor!) });
  });

  /* ---------- Constraints ---------- */
  api.post('/projects/:id/constraints', (req, res) => res.status(201).json(services.addConstraint(req.actor!, String(req.params.id), req.body ?? {})));
  api.delete('/constraints/:id', express.json(), (req, res) => {
    services.removeConstraint(req.actor!, Number(req.params.id), req.body?.reason ?? req.query.reason);
    res.status(204).end();
  });

  /* ---------- Alerts and follow-up ---------- */
  api.get('/conflicts', (req, res) => res.json(services.listAlerts(req.actor!)));
  api.get('/conflicts/export.csv', (req, res) => sendCsv(res, 'tanaseq-conflicts.csv', conflictsToCsv(services.listAlerts(req.actor!))));
  api.get('/alerts/:key', (req, res) => res.json(services.getAlert(req.actor!, String(req.params.key))));
  api.put('/alerts/:key/status', (req, res) => res.json(services.setReviewStatus(req.actor!, String(req.params.key), req.body?.status)));
  api.post('/alerts/:key/notes', (req, res) => res.status(201).json(services.addAlertNote(req.actor!, String(req.params.key), req.body?.text)));
  api.get('/alerts/:key/report', (req, res) => res.json(services.report(req.actor!, String(req.params.key))));

  /* ---------- Simulation and alternatives ---------- */
  api.post('/simulate', (req, res) => {
    const { projectId, startDate, endDate, scenarioConstraints } = req.body ?? {};
    if (typeof projectId !== 'string' || typeof startDate !== 'string' || typeof endDate !== 'string') {
      return sendError(res, 400, { error: L('أرسل projectId وstartDate وendDate.', 'Send projectId, startDate and endDate.') });
    }
    res.json(services.simulate(req.actor!, projectId, startDate.trim(), endDate.trim(), Array.isArray(scenarioConstraints) ? scenarioConstraints : []));
  });
  api.get('/projects/:id/options', (req, res) => res.json(services.findOptions(req.actor!, String(req.params.id), req.query.max_delay)));
  api.post('/scenarios/:id/apply', (req, res) => res.json(services.applyScenario(req.actor!, String(req.params.id))));

  /* ---------- Audit log ---------- */
  api.get('/audit', (req, res) => res.json(services.listAudit(req.actor!, Math.min(Number(req.query.limit) || 100, 500))));

  /* ---------- Documents and drafts ---------- */
  api.post(
    '/documents',
    wrap(async (req, res) => {
      const filename = decodeURIComponent(String(req.get('x-filename') ?? 'document'));
      if (!Buffer.isBuffer(req.body)) return sendError(res, 400, { error: L('أرسل الملف في جسم الطلب.', 'Send the file in the request body.') });
      res.status(201).json(await documents.upload(req.actor!, filename, req.body));
    }),
  );
  api.get('/documents/:id/text', (req, res) => res.json(documents.getDocumentText(req.actor!, String(req.params.id))));
  api.post('/documents/:id/analyze', wrap(async (req, res) => res.status(201).json(await documents.analyze(req.actor!, String(req.params.id)))));
  api.get('/drafts', (req, res) => res.json(documents.listDrafts(req.actor!)));
  api.get('/drafts/:id', (req, res) => res.json(documents.getDraft(req.actor!, String(req.params.id))));
  api.put('/drafts/:id', (req, res) => res.json(documents.saveDraft(req.actor!, String(req.params.id), req.body as DraftEdits)));
  api.post('/drafts/:id/preview', (req, res) => res.json(documents.preview(req.actor!, String(req.params.id), req.body as DraftEdits)));
  api.post('/drafts/:id/commit', demoCapacity, (req, res) => res.json(documents.commit(req.actor!, String(req.params.id), req.body as DraftEdits)));
  api.delete('/drafts/:id', (req, res) => {
    documents.discard(req.actor!, String(req.params.id));
    res.status(204).end();
  });

  /* ---------- Coordination assistant ---------- */
  // enabled/provider: document analysis via Gemini; assistant: coordination assistant via Gemini or demo mode
  function aiStatus() {
    const p = documentAi();
    const base = p ? { enabled: true, provider: p.kind, model: p.model } : { enabled: false, provider: null, model: null };
    return { ...base, ...(publicMode ? { off: true } : {}), assistant: assistant.status() };
  }
  api.get('/assistant/status', (_req, res) => res.json(assistant.status()));
  api.post(
    '/assistant/ask',
    wrap(async (req, res) => {
      res.json(await assistant.ask(req.actor!, req.body ?? {}));
    }),
  );

  api.use((_req, res) => sendError(res, 404, { error: L('المسار غير موجود.', 'Route not found.') }));

  api.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(err);
    if (err instanceof ValidationError) {
      return sendError(res, 400, { error: err.message, ...(err.fields ? { fields: err.fields } : {}), ...(err.rows ? { rows: err.rows } : {}) });
    }
    if (err instanceof UnsupportedDocumentError) return sendError(res, 415, { error: err.message });
    if (err instanceof ForbiddenError) return sendError(res, 403, { error: err.message });
    if (err instanceof NotFoundError) return sendError(res, 404, { error: err.message });
    if (err instanceof ConflictError) {
      return sendError(res, 409, {
        error: err.message,
        ...(err.fields ? { fields: err.fields } : {}),
        ...(err.details && typeof err.details === 'object' ? (err.details as Record<string, unknown>) : {}),
      });
    }
    if (err instanceof AiUnavailableError) return sendError(res, 503, { error: err.message, ai: false });
    if (err instanceof ExtractionError) return sendError(res, err.status, { error: err.message });
    if (err instanceof GeminiError) {
      // A clear generic message without internal details or keys
      const status = { rate_limit: 429, timeout: 504, unavailable: 503, network: 503, auth: 502, model: 502, bad_response: 502 }[err.kind];
      const tail = L(' لم يُنشأ أي مشروع. أعد المحاولة لاحقًا أو أضف المشروع يدويًا.', ' No project was created. Try again later or add the project manually.');
      return sendError(res, status, { error: err.message + tail });
    }
    if (err instanceof AssistantRateLimitError) return sendError(res, 429, { error: err.message });
    const e = err as { status?: number; type?: string };
    if (e.type === 'entity.too.large') return sendError(res, 413, { error: L('حجم الطلب أكبر من المسموح.', 'The request is larger than allowed.') });
    if (e.status === 400 && e.type === 'entity.parse.failed') return sendError(res, 400, { error: L('صيغة الطلب غير صحيحة.', 'Malformed request.') });
    console.error(err instanceof Error ? err.message : err);
    return sendError(res, 500, { error: L('حدث خطأ غير متوقع في الخادم. أعد المحاولة.', 'An unexpected server error occurred. Try again.') });
  });

  app.use('/api', api);

  if (opts.clientDist && existsSync(path.join(opts.clientDist, 'index.html'))) {
    const dist = opts.clientDist;
    app.use(express.static(dist, { index: 'index.html' }));
    app.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  }
  return app;
}
