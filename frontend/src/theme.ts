import { useSyncExternalStore } from 'react';

/** الوضع الفاتح هو الافتراضي؛ الداكن تبديل اختياري يُحفظ في متصفح المستخدم فقط. */
export type Theme = 'light' | 'dark';
const KEY = 'tanaseq-theme';
const listeners = new Set<() => void>();

function read(): Theme {
  try {
    return localStorage.getItem(KEY) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

let current: Theme = typeof window === 'undefined' ? 'light' : read();

function apply(t: Theme) {
  const root = document.documentElement;
  if (t === 'dark') root.setAttribute('data-theme', 'dark');
  else root.removeAttribute('data-theme');
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#191816');
}

/** يُستدعى قبل أول رسم لتفادي وميض الوضع الخاطئ */
export function initTheme() {
  apply(current);
}

export function setTheme(t: Theme) {
  current = t;
  try {
    localStorage.setItem(KEY, t);
  } catch {
    /* التخزين غير متاح: يبقى الاختيار لهذه الجلسة فقط */
  }
  apply(t);
  for (const l of listeners) l();
}

export function useTheme() {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => current,
  );
}
