import { useEffect, useEffectEvent, useState, useSyncExternalStore } from 'react';
import { errorText } from './api';

/**
 * يجلب بيانات عند تغيّر key (مثل dataVersion) ويعيدها مع حالة الخطأ.
 * أثناء إعادة الجلب تبقى البيانات السابقة ظاهرة؛ لا setState متزامن داخل effect.
 */
export function useLoad<T>(fn: () => Promise<T>, key: string | number) {
  const [state, setState] = useState<{ data?: T; error?: string; key?: string }>({});
  const [nonce, setNonce] = useState(0);
  const run = useEffectEvent(fn);
  const fullKey = `${key}#${nonce}`;

  useEffect(() => {
    let active = true;
    run().then(
      (data) => active && setState({ data, key: fullKey }),
      (e: unknown) => active && setState((s) => ({ data: s.data, error: errorText(e), key: fullKey })),
    );
    return () => {
      active = false;
    };
  }, [fullKey]);

  return {
    data: state.data,
    error: state.error,
    loading: state.key !== fullKey,
    reload: () => setNonce((n) => n + 1),
  };
}

const mqSubscribers = new Map<string, (cb: () => void) => () => void>();
/** حالة استعلام وسائط (مثل عرض سطح المكتب) متزامنة مع تغيّر حجم النافذة. */
export function useMediaQuery(query: string) {
  let subscribe = mqSubscribers.get(query);
  if (!subscribe) {
    subscribe = (cb) => {
      const mq = window.matchMedia?.(query);
      mq?.addEventListener('change', cb);
      return () => mq?.removeEventListener('change', cb);
    };
    mqSubscribers.set(query, subscribe);
  }
  return useSyncExternalStore(subscribe, () => window.matchMedia?.(query).matches ?? true);
}
