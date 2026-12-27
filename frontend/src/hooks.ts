import { useEffect, useEffectEvent, useState, useSyncExternalStore } from 'react';
import { errorText } from './api';

/**
 * Fetches data when key changes (such as dataVersion) and returns it with the error state.
 * Previous data stays visible while refetching; no synchronous setState inside the effect.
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
/** Media query state (e.g. desktop width), kept in sync with window resizing. */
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
