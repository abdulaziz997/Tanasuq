import { useCallback, useSyncExternalStore } from 'react';
import { T } from './i18n';

/**
 * موجّه hash داخلي: تنقل دون إعادة تحميل، وروابط مباشرة، والرجوع/التقدم من المتصفح.
 * حالة الفلاتر تُحفظ في query الرابط نفسه، فتبقى عند الرجوع من تفاصيل مشروع.
 */
export interface Route {
  path: string;
  params: URLSearchParams;
  /** مفتاح ثابت للرابط الكامل (للمقارنة والحركة) */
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

/* ---------- حماية التعديلات غير المحفوظة ---------- */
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
// الروابط الداخلية تمر عبر التأكيد قبل الانتقال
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

/** يحدّث معامل query في الرابط الحالي دون إضافة خطوة للسجل (للفلاتر والبحث) */
function replaceParam(key: string, value: string) {
  const r = read();
  const p = new URLSearchParams(r.params);
  if (value) p.set(key, value);
  else p.delete(key);
  const qs = p.toString();
  history.replaceState(history.state, '', `#${qs ? `${r.path}?${qs}` : r.path}`);
  notify();
}

/** حالة مرتبطة بالرابط: تبقى عند التنقل للتفاصيل ثم الرجوع */
export function useQueryState(key: string): [string, (v: string) => void] {
  const route = useRoute();
  const value = route.params.get(key) ?? '';
  const set = useCallback((v: string) => replaceParam(key, v), [key]);
  return [value, set];
}

/** يحدّث عدة معاملات معًا دون خطوة جديدة في السجل؛ القيمة الفارغة تحذف المعامل */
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
