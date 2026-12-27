import { useCallback, useSyncExternalStore } from 'react';
import { T } from './i18n';

/**
 * Internal hash router: navigation without reloads, direct links, and browser back/forward.
 * Filter state is kept in the URL query itself, so it survives returning from a project's details.
 */
export interface Route {
  path: string;
  params: URLSearchParams;
  /** Stable key for the full URL (for comparison and animation) */
  key: string;
}

function read(): Route {
  const raw = window.location.hash.replace(/^#/, '') || '/';
  const [path, query = ''] = raw.split('?');
  return { path: path || '/', params: new URLSearchParams(query), key: raw };
}

let current = read();
const listeners = new Set<() => void>();
const notify = () => {
  current = read();
  for (const l of listeners) l();
};
window.addEventListener('hashchange', notify);

/* ---------- Unsaved changes protection ---------- */
const dirty = new Set<string>();
export function setUnsaved(id: string, isDirty: boolean) {
  if (isDirty) dirty.add(id);
  else dirty.delete(id);
}
export const hasUnsaved = () => dirty.size > 0;
export function confirmLeave(): boolean {
  if (!hasUnsaved()) return true;
  const ok = window.confirm(T.app.unsaved);
  if (ok) dirty.clear();
  return ok;
}
window.addEventListener('beforeunload', (e) => {
  if (hasUnsaved()) e.preventDefault();
});
// Internal links go through confirmation before navigating
document.addEventListener(
  'click',
  (e) => {
    const a = (e.target as Element | null)?.closest?.('a[href^="#"]');
    if (a && !a.hasAttribute('target') && !confirmLeave()) {
      e.preventDefault();
      e.stopPropagation();
    }
  },
  true,
);

export function useRoute(): Route {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => current,
  );
}

const build = (path: string, params?: Record<string, string | null | undefined>) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params ?? {})) if (v) q.set(k, v);
  const qs = q.toString();
  return qs ? `${path}?${qs}` : path;
};

export function navigate(path: string, params?: Record<string, string | null | undefined>) {
  if (!confirmLeave()) return;
  window.location.hash = build(path, params);
}

export const href = (path: string, params?: Record<string, string | null | undefined>) => `#${build(path, params)}`;

/** Updates a query parameter in the current URL without adding a history entry (for filters and search) */
function replaceParam(key: string, value: string) {
  const r = read();
  const p = new URLSearchParams(r.params);
  if (value) p.set(key, value);
  else p.delete(key);
  const qs = p.toString();
  history.replaceState(history.state, '', `#${qs ? `${r.path}?${qs}` : r.path}`);
  notify();
}

/** URL-bound state: survives navigating to details and back */
export function useQueryState(key: string): [string, (v: string) => void] {
  const route = useRoute();
  const value = route.params.get(key) ?? '';
  const set = useCallback((v: string) => replaceParam(key, v), [key]);
  return [value, set];
}

/** Updates several parameters at once without a new history entry; an empty value removes the parameter */
export function replaceQuery(updates: Record<string, string | null | undefined>) {
  const r = read();
  const p = new URLSearchParams(r.params);
  for (const [k, v] of Object.entries(updates)) {
    if (v) p.set(k, v);
    else p.delete(k);
  }
  const qs = p.toString();
  history.replaceState(history.state, '', `#${qs ? `${r.path}?${qs}` : r.path}`);
  notify();
}

export function clearQuery(keys: string[]) {
  const r = read();
  const p = new URLSearchParams(r.params);
  for (const k of keys) p.delete(k);
  const qs = p.toString();
  history.replaceState(history.state, '', `#${qs ? `${r.path}?${qs}` : r.path}`);
  notify();
}
