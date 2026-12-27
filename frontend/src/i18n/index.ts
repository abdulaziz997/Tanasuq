import { useSyncExternalStore } from 'react';
import { isLang, setLangResolver, type Lang } from '../../../shared/i18n';
import { ar, type Dict } from './ar';
import { en } from './en';

/**
 * لغة الواجهة: العربية افتراضيًا، والاختيار محفوظ في هذا المتصفح (يبقى بعد التحديث والدخول والخروج).
 * تغيير اللغة يعيد تركيب الواجهة ويجلب البيانات من الخادم باللغة الجديدة.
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

/** قبل أول رسم: اتجاه الصفحة ولغتها وعنوانها */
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
    /* التخزين غير متاح: يبقى الاختيار لهذه الزيارة فقط */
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
 * نصوص الواجهة باللغة الحالية: T.section.key
 * تُقرأ وقت الرسم؛ تغيير اللغة يعيد تركيب التطبيق فتُقرأ من جديد.
 */
export const T: Dict = new Proxy({} as Dict, {
  get: (_t, k) => (dicts[current] as unknown as Record<string | symbol, unknown>)[k],
});

/** تنسيق التاريخ والوقت بلغة الواجهة (أرقام لاتينية في اللغتين) */
export const dateLocale = () => (current === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB');
