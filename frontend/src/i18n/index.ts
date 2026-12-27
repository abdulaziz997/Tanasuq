import { useSyncExternalStore } from 'react';
import { isLang, setLangResolver, type Lang } from '../../../shared/i18n';
import { ar, type Dict } from './ar';
import { en } from './en';

/**
 * UI language: Arabic by default; the choice is saved in this browser (kept across refresh, sign-in and sign-out).
 * Changing the language remounts the UI and refetches server data in the new language.
 */
const KEY = 'tanaseq-lang';
const dicts: Record<Lang, Dict> = { ar, en };
const listeners = new Set<() => void>();

function read(): Lang {
  try {
    const v = localStorage.getItem(KEY);
    return isLang(v) ? v : 'ar';
  } catch {
    return 'ar';
  }
}

let current: Lang = typeof window === 'undefined' ? 'ar' : read();
setLangResolver(() => current);

function apply(l: Lang) {
  const root = document.documentElement;
  root.lang = l;
  root.dir = l === 'ar' ? 'rtl' : 'ltr';
  document.title = dicts[l].brand.docTitle;
}

/** Before first paint: page direction, language and title */
export function initLocale() {
  apply(current);
}

export const getLocale = (): Lang => current;
export const isRtl = () => current === 'ar';

export function setLocale(l: Lang) {
  if (l === current) return;
  current = l;
  try {
    localStorage.setItem(KEY, l);
  } catch {
    /* Storage unavailable: the choice lasts for this visit only */
  }
  apply(l);
  for (const fn of listeners) fn();
}

export function useLocale(): Lang {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => current,
  );
}

/**
 * UI strings in the current language: T.section.key
 * Read at render time; changing the language remounts the app so they are read again.
 */
export const T: Dict = new Proxy({} as Dict, {
  get: (_t, k) => (dicts[current] as unknown as Record<string | symbol, unknown>)[k],
});

/** Date and time formatting in the UI language (Latin digits in both languages) */
export const dateLocale = () => (current === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB');
