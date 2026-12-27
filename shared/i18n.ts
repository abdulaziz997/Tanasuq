/**
 * نواة اللغة المشتركة بين الخادم والواجهة.
 * العربية هي الافتراضية. الخادم يحدد اللغة لكل طلب (AsyncLocalStorage)، والواجهة من اختيار المستخدم.
 * The language resolver is injected: the server reads it per request, the client from the user's choice.
 */
export type Lang = 'ar' | 'en';
export const isLang = (v: unknown): v is Lang => v === 'ar' || v === 'en';

let resolver: () => Lang = () => 'ar';

export function setLangResolver(fn: () => Lang) {
  resolver = fn;
}

export const currentLang = (): Lang => resolver();

/** نص بلغتين يُختار حسب اللغة الحالية */
export const L = (ar: string, en: string): string => (resolver() === 'en' ? en : ar);

/**
 * سجل ثابت بلغتين يتصرف كسجل عادي (قراءة المفاتيح وObject.entries)،
 * وتتبدل قيمه حسب اللغة الحالية.
 */
export function localized<K extends string>(ar: Record<K, string>, en: Record<K, string>): Record<K, string> {
  const pick = () => (resolver() === 'en' ? en : ar);
  return new Proxy(ar, {
    get: (_t, key) => (pick() as Record<string | symbol, string>)[key],
    ownKeys: () => Reflect.ownKeys(ar),
    getOwnPropertyDescriptor: (_t, key) => {
      const d = Reflect.getOwnPropertyDescriptor(ar, key);
      return d ? { ...d, value: (pick() as Record<string | symbol, string>)[key] } : undefined;
    },
  });
}

/** الأيام بصيغة اللغة: «6 أيام» / «6 days» */
export function daysText(n: number, lang: Lang = resolver()): string {
  if (lang === 'en') return n === 1 ? '1 day' : `${n} days`;
  if (n === 1) return 'يوم واحد';
  if (n === 2) return 'يومان';
  if (n >= 3 && n <= 10) return `${n} أيام`;
  return `${n} يومًا`;
}
