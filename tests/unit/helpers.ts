import type { GeminiClient } from '../../backend/ai/gemini.js';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { dayOf, fromDayNumber } from '../../shared/dates.js';
import type { Excavation, Project, RoadSegment, WorkType } from '../../shared/types.js';
import { parseCsv, parseSegmentRecord, SEGMENT_FIELDS } from '../../backend/csv.js';
import { createAccounts } from '../../backend/auth.js';
import { createApp } from '../../backend/app.js';
import { createRepository, openDatabase, readSeedFiles } from '../../backend/db.js';
import { syncDemoAccounts } from '../../backend/deploy.js';
import { demoExcavationFor, parseSeedProjects } from '../../backend/seed.js';
import type { JsonModel } from '../../backend/ai/extract.js';
import type { GenerateJsonRequest } from '../../backend/ai/gemini.js';

export const DATA_DIR = path.resolve(import.meta.dirname, '../../database');
export const seed = readSeedFiles(DATA_DIR);

export const expected = JSON.parse(readFileSync(path.join(DATA_DIR, 'expected_alerts.json'), 'utf8')) as {
  project_count: number;
  road_segment_count: number;
  alert_count: number;
  alerts: { project_ids: [string, string]; rule: string; overlap_days?: number; gap_days?: number }[];
};

/** A stable agency ID derived from its name, for pure tests */
const agencyIds = new Map<string, number>();
export const agencyIdOf = (name: string) => {
  if (!agencyIds.has(name)) agencyIds.set(name, agencyIds.size + 1);
  return agencyIds.get(name)!;
};

export function seedProjects(): Project[] {
  return parseSeedProjects(seed.projectsCsv).map((d) => ({ ...d, agency_id: agencyIdOf(d.agency), work_type: d.work_type as WorkType, requires_excavation: demoExcavationFor(d) }));
}

export function seedSegments(): RoadSegment[] {
  return parseCsv(seed.segmentsCsv, SEGMENT_FIELDS).records.map((r) => parseSegmentRecord(r.values).segment!);
}

/** Adds days to an ISO date programmatically to avoid manual counting errors */
export const addDays = (iso: string, n: number) => fromDayNumber(dayOf(iso) + n);

export function mk(
  id: string,
  work_type: WorkType,
  start_date: string,
  end_date: string,
  opts: { agency?: string; segment?: string; excavation?: Excavation } = {},
): Project {
  const agency = opts.agency ?? `جهة ${id}`;
  return {
    project_id: id,
    project_name: `مشروع ${id}`,
    agency,
    agency_id: agencyIdOf(agency),
    work_type,
    requires_excavation: opts.excavation ?? (['water', 'sewer', 'electricity', 'telecom'].includes(work_type) ? 'yes' : 'no'),
    road_segment_id: opts.segment ?? 'S01',
    start_date,
    end_date,
    notes: '',
  };
}

export function tempDir(prefix = 'tanaseq-test-') {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

export const PASSWORDS = { admin: 'Admin-pass-123', water: 'Water-pass-123', lighting: 'Light-pass-123', sewer: 'Sewer-pass-123' };

/** Scripted Gemini model for tests: returns a reply (or an error) per request and records requests, without a network */
export function scriptedGemini(reply: (req: GenerateJsonRequest, index: number) => string | Error | Promise<string | Error>): JsonModel & { calls: GenerateJsonRequest[] } {
  const calls: GenerateJsonRequest[] = [];
  return {
    kind: 'gemini',
    model: 'gemini-test-flash',
    calls,
    async generateJson(req) {
      calls.push(req);
      const r = await reply(req, calls.length - 1);
      if (r instanceof Error) throw r;
      return { text: r, model: 'gemini-test-flash' };
    },
  };
}

/** Runs the app on a temporary database with known accounts */
export async function startTestApp(opts: { documentAi?: JsonModel | null; gemini?: GeminiClient | null; publicMode?: boolean; demo?: boolean } = {}) {
  const tmp = tempDir('tanaseq-api-');
  const { db } = await openDatabase(path.join(tmp.dir, 'api.db'), seed);
  const repo = createRepository(db, seed);
  const accounts = createAccounts(db);
  const agency = (name: string) => repo.agencyByName(name)!.agency_id;
  await accounts.create({ username: 'admin', display_name: 'مسؤول', password: PASSWORDS.admin, role: 'admin', agency_id: null });
  await accounts.create({ username: 'water', display_name: 'ممثل المياه', password: PASSWORDS.water, role: 'user', agency_id: agency('جهة المياه') });
  await accounts.create({ username: 'lighting', display_name: 'ممثل الإنارة', password: PASSWORDS.lighting, role: 'user', agency_id: agency('جهة الإنارة') });
  await accounts.create({ username: 'sewer', display_name: 'ممثل الصرف', password: PASSWORDS.sewer, role: 'user', agency_id: agency('جهة الصرف الصحي') });
  await syncDemoAccounts(accounts, repo, opts.demo ?? false);
  let documentAi = opts.documentAi ?? null;
  const gemini = opts.gemini ?? null;
  const app = createApp({
    repo,
    sessionSecret: 'x'.repeat(40),
    privateDir: path.join(tmp.dir, 'private'),
    gemini: () => gemini,
    publicMode: opts.publicMode ?? false,
    demo: opts.demo ?? false,
    // If no document model is given, Gemini itself is used (as in production)
    ...(opts.documentAi !== undefined ? { documentAi: () => documentAi } : {}),
  });
  const server: Server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  return {
    base,
    db,
    repo,
    accounts,
    setDocumentAi: (m: JsonModel | null) => (documentAi = m),
    async close() {
      await new Promise((r) => server.close(r));
      db.close();
      tmp.cleanup();
    },
  };
}

/** Simple HTTP client that keeps the cookie and CSRF token */
export function client(base: string) {
  let cookie = '';
  let csrf = '';
  async function call(method: string, url: string, body?: unknown, extra: Record<string, string> = {}) {
    const headers: Record<string, string> = { ...extra };
    if (cookie) headers.cookie = cookie;
    if (csrf && method !== 'GET') headers['x-csrf-token'] = csrf;
    let payload: BodyInit | undefined;
    if (body instanceof Uint8Array) payload = body as unknown as BodyInit;
    else if (body !== undefined) {
      headers['content-type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const res = await fetch(base + url, { method, headers, body: payload });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0]!;
    const text = await res.text();
    let json: unknown;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = text;
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- test responses are dynamic
    return { status: res.status, body: json as any, text };
  }
  return {
    call,
    get: (url: string) => call('GET', url),
    post: (url: string, body?: unknown, extra?: Record<string, string>) => call('POST', url, body ?? {}, extra),
    put: (url: string, body?: unknown) => call('PUT', url, body ?? {}),
    del: (url: string, body?: unknown) => call('DELETE', url, body),
    async login(username: string, password: string) {
      const r = await call('POST', '/auth/login', { username, password });
      if (r.status === 200) csrf = r.body.csrfToken;
      return r;
    },
    async demo(role: string, headers?: Record<string, string>) {
      const r = await call('POST', '/auth/demo', { role }, headers);
      if (r.status === 200) csrf = r.body.csrfToken;
      return r;
    },
    setCsrf: (v: string) => (csrf = v),
    get cookie() {
      return cookie;
    },
    set cookieValue(v: string) {
      cookie = v;
    },
  };
}
