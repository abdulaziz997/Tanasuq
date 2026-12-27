import { useSyncExternalStore } from 'react';

/** Light mode is the default; dark is an optional toggle saved in the user's browser only. */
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

/** Called before first paint to avoid a flash of the wrong theme */
export function initTheme() {
  apply(current);
}

export function setTheme(t: Theme) {
  current = t;
  try {
    localStorage.setItem(KEY, t);
  } catch {
    /* Storage unavailable: the choice lasts for this session only */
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
