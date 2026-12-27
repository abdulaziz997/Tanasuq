import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { CurrentUser } from '../../shared/types';
import { api, ApiRequestError, setCsrfToken, setUnauthorizedHandler, type AiStatus } from './api';
import { T } from './i18n';

export type Flash = { kind: 'success' | 'error'; text: string } | null;

interface SessionValue {
  user: CurrentUser;
  ai: AiStatus;
  isAdmin: boolean;
  logout: () => Promise<void>;
  /** In-app notice after saving or importing */
  flash: (f: Flash) => void;
  /** Incremented after every save so pages refetch instead of relying on stale results */
  dataVersion: number;
  bumpData: () => void;
}

const SessionContext = createContext<SessionValue | null>(null);
/** Notice message in a separate context: read by the shell only */
const FlashContext = createContext<Flash>(null);
export const useFlashMessage = () => useContext(FlashContext);

export function useSession(): SessionValue {
  const v = useContext(SessionContext);
  if (!v) throw new Error('useSession خارج SessionProvider');
  return v;
}

type State =
  | { status: 'loading' }
  | { status: 'anonymous'; error?: string }
  | { status: 'ready'; user: CurrentUser; ai: AiStatus };

export function useSessionLoader() {
  const [state, setState] = useState<State>({ status: 'loading' });

  useEffect(() => {
    let active = true;
    setUnauthorizedHandler(() => setState({ status: 'anonymous', error: T.app.sessionEnded }));
    api.me().then(
      (r) => {
        if (!active) return;
        setCsrfToken(r.csrfToken);
        setState({ status: 'ready', user: r.user, ai: r.ai });
      },
      (e: unknown) => {
        if (!active) return;
        setState({ status: 'anonymous', ...(e instanceof ApiRequestError && e.status === 0 ? { error: e.message } : {}) });
      },
    );
    return () => {
      active = false;
      setUnauthorizedHandler(null);
    };
  }, []);

  const signedIn = useCallback(async () => {
    const r = await api.me();
    setCsrfToken(r.csrfToken);
    setState({ status: 'ready', user: r.user, ai: r.ai });
  }, []);

  const signedOut = useCallback((error?: string) => setState({ status: 'anonymous', ...(error ? { error } : {}) }), []);
  return { state, signedIn, signedOut };
}

export function SessionProvider({
  user,
  ai,
  onSignedOut,
  children,
}: {
  user: CurrentUser;
  ai: AiStatus;
  onSignedOut: (error?: string) => void;
  children: ReactNode;
}) {
  const [flashMsg, setFlash] = useState<Flash>(null);
  const [dataVersion, setDataVersion] = useState(0);

  useEffect(() => {
    if (!flashMsg || flashMsg.kind === 'error') return;
    const t = setTimeout(() => setFlash(null), 6000);
    return () => clearTimeout(t);
  }, [flashMsg]);

  const value = useMemo<SessionValue>(
    () => ({
      user,
      ai,
      isAdmin: user.role === 'admin',
      logout: async () => {
        try {
          await api.logout();
        } finally {
          setCsrfToken('');
          onSignedOut();
        }
      },
      flash: setFlash,
      dataVersion,
      bumpData: () => setDataVersion((v) => v + 1),
    }),
    [user, ai, onSignedOut, dataVersion],
  );
  return (
    <SessionContext.Provider value={value}>
      <FlashContext.Provider value={flashMsg}>{children}</FlashContext.Provider>
    </SessionContext.Provider>
  );
}
