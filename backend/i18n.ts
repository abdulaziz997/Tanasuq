import { AsyncLocalStorage } from 'node:async_hooks';
import type { NextFunction, Request, Response } from 'express';
import { isLang, setLangResolver, type Lang } from '../shared/i18n.js';

/**
 * لغة الطلب: الواجهة ترسلها في X-Tanaseq-Lang. تُحفظ في سياق غير متزامن خاص بالطلب
 * فتُبنى نصوص التنبيهات والأخطاء وردود المساعد بلغة الواجهة دون تمرير اللغة في كل دالة.
 * دون الترويسة (أو خارج طلب، مثل الاختبارات والأوامر) تكون العربية.
 */
const store = new AsyncLocalStorage<Lang>();
setLangResolver(() => store.getStore() ?? 'ar');

export function langMiddleware(req: Request, _res: Response, next: NextFunction) {
  const h = req.get('x-tanaseq-lang');
  store.run(isLang(h) ? h : 'ar', next);
}

/** تشغيل دالة بلغة محددة (للاختبارات والأوامر) */
export const withLang = <T>(lang: Lang, fn: () => T): T => store.run(lang, fn);
