import { AsyncLocalStorage } from 'node:async_hooks';
import type { NextFunction, Request, Response } from 'express';
import { isLang, setLangResolver, type Lang } from '../shared/i18n.js';

/**
 * Request language: the UI sends it in X-Tanaseq-Lang. It is kept in a per-request async context,
 * so alert text, errors and assistant replies use the UI language without passing it to every function.
 * Without the header (or outside a request, as in tests and commands) it defaults to Arabic.
 */
const store = new AsyncLocalStorage<Lang>();
setLangResolver(() => store.getStore() ?? 'ar');

export function langMiddleware(req: Request, _res: Response, next: NextFunction) {
  const h = req.get('x-tanaseq-lang');
  store.run(isLang(h) ? h : 'ar', next);
}

/** Runs a function in a specific language (for tests and commands) */
export const withLang = <T>(lang: Lang, fn: () => T): T => store.run(lang, fn);
