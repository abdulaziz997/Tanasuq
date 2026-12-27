import { useCallback, useState } from 'react';

/** Small UI preferences saved in the user's browser only (timeline collapse, sidebar expansion...). */
export function readPref(key: string): string | null {
  try {
    return localStorage.getItem(`tanaseq-${key}`);
  } catch {
    return null;
  }
}

export function writePref(key: string, value: string) {
  try {
    localStorage.setItem(`tanaseq-${key}`, value);
  } catch {
    /* Storage unavailable: the choice lasts for this visit only */
  }
}

/** Persisted boolean state; the default is used until the user makes a choice */
export function useBoolPref(key: string, fallback: () => boolean): [boolean, (v: boolean) => void] {
  const [value, setValue] = useState(() => {
    const saved = readPref(key);
    return saved === null ? fallback() : saved === '1';
  });
  const set = useCallback(
    (v: boolean) => {
      setValue(v);
      writePref(key, v ? '1' : '0');
    },
    [key],
  );
  return [value, set];
}
