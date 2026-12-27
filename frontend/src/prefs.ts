import { useCallback, useState } from 'react';

/** تفضيلات واجهة صغيرة تُحفظ في متصفح المستخدم فقط (طي الشريط الزمني، توسيع الشريط الجانبي...). */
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
    /* التخزين غير متاح: يبقى الاختيار لهذه الزيارة فقط */
  }
}

/** حالة منطقية محفوظة؛ القيمة الافتراضية تُستخدم إن لم يختر المستخدم بعد */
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
