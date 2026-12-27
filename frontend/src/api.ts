import type {
  Account,
  Agency,
  AlertView,
  ApiError,
  AuditEntry,
  ConstraintDetail,
  ConstraintInput,
  ConstraintSummary,
  ConstraintViolation,
  CurrentUser,
  DataGap,
  DraftEdits,
  DraftView,
  ImportRowError,
  Conflict,
  Project,
  RoadSegment,
  ScheduleChange,
  ScheduleOptionsResult,
  VisibleProject,
} from '../../shared/types';
import { getLocale, T } from './i18n';

export class ApiRequestError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly fields?: Record<string, string>,
    public readonly rows?: ImportRowError[],
    public readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}


let csrfToken = '';
let onUnauthorized: (() => void) | null = null;
export const setCsrfToken = (t: string) => (csrfToken = t);
export const setUnauthorizedHandler = (fn: (() => void) | null) => (onUnauthorized = fn);

async function request<T>(url: string, init: RequestInit & { raw?: boolean } = {}): Promise<T> {
  const method = init.method ?? 'GET';
  const headers: Record<string, string> = { ...(init.headers as Record<string, string>) };
  if (init.body && !init.raw) headers['Content-Type'] = 'application/json';
  if (method !== 'GET') headers['X-CSRF-Token'] = csrfToken;
  // UI language: the server uses it for alert text, errors and assistant replies
  headers['X-Tanaseq-Lang'] = getLocale();
  let res: Response;
  try {
    res = await fetch(url, { ...init, headers, cache: 'no-store', credentials: 'same-origin' });
  } catch {
    throw new ApiRequestError(T.app.networkError, 0);
  }
  if (res.status === 204) return undefined as T;
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const err = (body ?? {}) as ApiError & Record<string, unknown>;
    if (res.status === 401 && !url.endsWith('/auth/login')) onUnauthorized?.();
    const { error, fields, rows, ...extra } = err;
    throw new ApiRequestError(error ?? T.app.requestFailed(res.status), res.status, fields, rows, extra);
  }
  return body as T;
}

const json = (method: string, body?: unknown): RequestInit => ({ method, body: JSON.stringify(body ?? {}) });

export interface AssistantStatus {
  mode: 'gemini' | 'demo';
  label: string;
  model: string | null;
  reason: string | null;
}

/** enabled/provider: document analysis (deferred); assistant: coordination assistant */
export interface UploadedDocument {
  document_id: string;
  filename: string;
  page_count: number;
  char_count: number;
  /** Read by OCR via Gemini during analysis */
  scanned: boolean;
  ocr_reason: 'scanned' | 'unreliable_text' | null;
}

export interface AiStatus {
  enabled: boolean;
  provider: 'gemini' | 'mock' | null;
  /** Intentionally disabled in the public version */
  off?: boolean;
  model: string | null;
  assistant: AssistantStatus;
}

export interface AssistantAnswer {
  source: 'gemini' | 'demo';
  model: string | null;
  notice: string | null;
  summary: string;
  points: string[];
  steps: string[];
  project_ids: string[];
  options: ScheduleChange[];
  context: { alert_key: string | null; project_id: string | null };
}

export interface Dashboard {
  scope: 'all' | 'agency';
  projects: number;
  high_alerts: number;
  coordination: number;
  affected_projects: number;
  review_queue: AlertView[];
  recent: AuditEntry[];
  violations: ConstraintViolation[];
  data_gaps: number;
}

export interface ProjectDetails {
  project: VisibleProject;
  constraints: (ConstraintDetail | ConstraintSummary)[];
  constraints_detailed: boolean;
  dependents: ConstraintSummary[];
  violations: ConstraintViolation[];
}

export interface ProjectActivity {
  alerts: AlertView[];
  audit: AuditEntry[] | null;
  documents: { document_id: string; filename: string; page_count: number; created_at: string }[] | null;
  gaps: DataGap[];
}

export interface ReportData {
  alert: AlertView;
  projects: { project: Partial<Project> & { project_id: string }; constraints: (ConstraintDetail | ConstraintSummary)[]; constraints_detailed: boolean }[];
  history: { status: string; event: string; at: string }[];
  applied_scenarios: { scenario_id: string; project_id: string; start_date: string; end_date: string; created_at: string }[];
  generated_at: string;
  generated_by: string;
}

export const api = {
  me: () => request<{ user: CurrentUser; csrfToken: string; ai: AiStatus }>('/api/auth/me'),
  loginOptions: () => request<{ demo: boolean }>('/api/auth/options'),
  demoLogin: (role: 'admin' | 'user') => request<{ user: CurrentUser; csrfToken: string }>('/api/auth/demo', json('POST', { role })),
  login: (username: string, password: string) => request<{ user: CurrentUser; csrfToken: string }>('/api/auth/login', json('POST', { username, password })),
  logout: () => request<void>('/api/auth/logout', json('POST')),
  changePassword: (current_password: string, new_password: string) =>
    request<{ ok: true; relogin: boolean }>('/api/auth/password', json('POST', { current_password, new_password })),

  dashboard: () => request<Dashboard>('/api/dashboard'),
  segments: () => request<RoadSegment[]>('/api/segments'),
  agencies: () => request<Agency[]>('/api/agencies'),

  projects: () => request<VisibleProject[]>('/api/projects'),
  project: (id: string) => request<ProjectDetails>(`/api/projects/${encodeURIComponent(id)}`),
  projectActivity: (id: string) => request<ProjectActivity>(`/api/projects/${encodeURIComponent(id)}/activity`),
  dataGaps: () => request<DataGap[]>('/api/data-gaps'),
  previewProject: (p: Record<string, unknown>, existing: string | null) =>
    request<{ added: Conflict[]; removed: Conflict[]; violations: ConstraintViolation[] }>(
      `/api/projects/preview${existing ? `?existing=${encodeURIComponent(existing)}` : ''}`,
      json('POST', p),
    ),
  createProject: (p: Record<string, unknown>) => request<Project>('/api/projects', json('POST', p)),
  updateProject: (id: string, p: Record<string, unknown>) => request<Project>(`/api/projects/${encodeURIComponent(id)}`, json('PUT', p)),
  deleteProject: (id: string) => request<void>(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  importProjects: (csv: string) => request<{ imported: number }>('/api/projects/import', json('POST', { csv })),
  resetDemo: () => request<{ imported: number }>('/api/reset', json('POST', { confirm: true })),
  addConstraint: (projectId: string, c: Partial<ConstraintInput>) =>
    request<{ constraint_id: number; violations: ConstraintViolation[] }>(`/api/projects/${encodeURIComponent(projectId)}/constraints`, json('POST', c)),
  removeConstraint: (id: number, reason: string) => request<void>(`/api/constraints/${id}`, json('DELETE', { reason })),

  alerts: () => request<AlertView[]>('/api/conflicts'),
  alert: (key: string) => request<AlertView>(`/api/alerts/${encodeURIComponent(key)}`),
  setAlertStatus: (key: string, status: string) => request<AlertView>(`/api/alerts/${encodeURIComponent(key)}/status`, json('PUT', { status })),
  addAlertNote: (key: string, text: string) => request<AlertView>(`/api/alerts/${encodeURIComponent(key)}/notes`, json('POST', { text })),
  report: (key: string) => request<ReportData>(`/api/alerts/${encodeURIComponent(key)}/report`),

  simulate: (projectId: string, startDate: string, endDate: string) =>
    request<ScheduleChange>('/api/simulate', json('POST', { projectId, startDate, endDate })),
  options: (projectId: string, maxDelay: number) =>
    request<ScheduleOptionsResult>(`/api/projects/${encodeURIComponent(projectId)}/options?max_delay=${maxDelay}`),
  applyScenario: (id: string) => request<{ project: Project; data_revision: number }>(`/api/scenarios/${encodeURIComponent(id)}/apply`, json('POST')),

  audit: (limit = 100) => request<AuditEntry[]>(`/api/audit?limit=${limit}`),

  accounts: () => request<Account[]>('/api/accounts'),
  createAccount: (a: Record<string, unknown>) => request<{ account: Account; temporary_password: string }>('/api/accounts', json('POST', a)),
  updateAccount: (id: number, a: Record<string, unknown>) => request<Account>(`/api/accounts/${id}`, json('PUT', a)),
  resetPassword: (id: number) => request<{ temporary_password: string }>(`/api/accounts/${id}/reset-password`, json('POST')),

  uploadDocument: (file: File) =>
    file.arrayBuffer().then((buf) =>
      request<UploadedDocument>('/api/documents', {
        method: 'POST',
        body: buf,
        raw: true,
        headers: { 'Content-Type': 'application/octet-stream', 'X-Filename': encodeURIComponent(file.name) },
      }),
    ),
  documentText: (id: string) =>
    request<{ document_id: string; filename: string; pages: string[]; source: 'text' | 'ocr' | 'pending_ocr' }>(`/api/documents/${encodeURIComponent(id)}/text`),
  analyzeDocument: (id: string) => request<DraftView>(`/api/documents/${encodeURIComponent(id)}/analyze`, json('POST')),
  drafts: () => request<{ draft_id: string; filename: string }[]>('/api/drafts'),
  draft: (id: string) => request<DraftView>(`/api/drafts/${encodeURIComponent(id)}`),
  saveDraft: (id: string, edits: DraftEdits) => request<DraftView>(`/api/drafts/${encodeURIComponent(id)}`, json('PUT', edits)),
  previewDraft: (id: string, edits: DraftEdits) => request<{ project_id: string; added: Conflict[] }>(`/api/drafts/${encodeURIComponent(id)}/preview`, json('POST', edits)),
  commitDraft: (id: string, edits: DraftEdits) =>
    request<{ project_id: string; already_committed: boolean }>(`/api/drafts/${encodeURIComponent(id)}/commit`, json('POST', edits)),
  discardDraft: (id: string) => request<void>(`/api/drafts/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  assistantStatus: () => request<AssistantStatus>('/api/assistant/status'),
  askAssistant: (body: { question: string; alert_key?: string | null; project_id?: string | null; max_delay?: number }) =>
    request<AssistantAnswer>('/api/assistant/ask', json('POST', body)),
};

/** Downloads a CSV file from the server and saves it under the given name. */
export async function downloadCsv(url: string, filename: string): Promise<void> {
  let res: Response;
  try {
    res = await fetch(url, { cache: 'no-store', credentials: 'same-origin', headers: { 'X-Tanaseq-Lang': getLocale() } });
  } catch {
    throw new ApiRequestError(T.app.networkError, 0);
  }
  if (!res.ok) throw new ApiRequestError(T.app.downloadFailed(res.status), res.status);
  const blob = await res.blob();
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

export const errorText = (e: unknown, fallback: string = T.app.unexpected) => (e instanceof ApiRequestError ? e.message : fallback);
