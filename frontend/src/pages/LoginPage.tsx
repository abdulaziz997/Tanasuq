import { Building2, LogIn, ShieldCheck } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { api, errorText, setCsrfToken } from '../api';
import { BrandLogo } from '../components/Brand';
import { LanguageToggle } from '../components/Shell';
import { Button, Field, inputClass, Notice } from '../components/ui';
import { T } from '../i18n';

/** Connected paths drawing that expands from the logo mark; expressive, not a real map */
function RoutesIllustration() {
  return (
    <svg viewBox="0 0 360 240" className="h-auto w-full max-w-[420px]" aria-hidden fill="none">
      <g strokeLinecap="round" strokeWidth="5">
        <path d="M10 60h90c34 0 46 24 60 60s26 60 60 60h130" stroke="#E34B0A" />
        <path d="M10 180h90c34 0 46-24 60-60" stroke="#F1EBDD" opacity="0.9" />
        <path d="M160 120c14-36 26-60 60-60h130" stroke="#F1EBDD" opacity="0.4" />
        <path d="M220 180c20 0 30-14 40-30" stroke="#D58A00" opacity="0.9" />
      </g>
      <g strokeDasharray="2 10" strokeLinecap="round" strokeWidth="2" stroke="#F1EBDD" opacity="0.3">
        <path d="M10 120h340" />
      </g>
      <circle cx="160" cy="120" r="11" fill="#F1EBDD" />
      <circle cx="160" cy="120" r="20" stroke="#E34B0A" strokeOpacity="0.35" strokeWidth="2" />
      <circle cx="260" cy="150" r="7" fill="#D58A00" />
      <circle cx="100" cy="60" r="5" fill="#E34B0A" />
      <circle cx="100" cy="180" r="5" fill="#F1EBDD" />
    </svg>
  );
}

export function LoginPage({ onSignedIn, initialError }: { onSignedIn: () => Promise<void>; initialError?: string | undefined }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(initialError ?? null);
  const [busy, setBusy] = useState<'form' | 'admin' | 'user' | null>(null);
  // null until the server responds: is quick sign-in enabled?
  const [demo, setDemo] = useState<boolean | null>(null);
  useEffect(() => {
    let active = true;
    api.loginOptions().then(
      (r) => active && setDemo(r.demo),
      () => active && setDemo(false),
    );
    return () => {
      active = false;
    };
  }, []);

  async function tryDemo(role: 'admin' | 'user') {
    setBusy(role);
    setError(null);
    try {
      const r = await api.demoLogin(role);
      setCsrfToken(r.csrfToken);
      await onSignedIn();
    } catch (err) {
      setError(errorText(err, T.login.failed));
    } finally {
      setBusy(null);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!username.trim() || !password) {
      setError(T.login.missing);
      return;
    }
    setBusy('form');
    setError(null);
    try {
      const r = await api.login(username.trim(), password);
      setCsrfToken(r.csrfToken);
      await onSignedIn();
    } catch (err) {
      setError(errorText(err, T.login.failed));
      setPassword('');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <section className="flex flex-col justify-between gap-8 bg-charcoal px-6 py-8 text-white md:px-12 md:py-12">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <BrandLogo size="lg" tone="dark" />
          </div>
          <LanguageToggle onDark />
        </div>
        <div className="hidden justify-center md:flex">
          <RoutesIllustration />
        </div>
        <div className="max-w-[46ch]">
          <h1 className="font-heading text-[32px] leading-[1.35] font-bold text-white md:text-[42px]">
            {T.login.hero}
          </h1>
          <p className="mt-3 text-[16px] leading-relaxed text-white/75">
            {T.login.heroBody}
          </p>
        </div>
      </section>

      <section className="flex items-center justify-center bg-canvas px-4 py-10 md:px-12">
        <form onSubmit={submit} noValidate className="w-full max-w-[440px] rounded-[var(--radius-xl)] border border-line bg-surface p-6 shadow-md motion-safe:animate-page-in md:p-9" aria-labelledby="login-title">
          <h2 id="login-title" className="font-heading text-[30px] font-bold">
            {T.login.title}
          </h2>
          <p className="mt-1 text-[15px] text-muted">{T.login.subtitle}</p>
          <div className="mt-6 flex flex-col gap-4">
            {error ? <Notice kind="error">{error}</Notice> : null}
            <Field label={T.login.username}>
              {(a) => (
                <input {...a} name="username" dir="ltr" autoComplete="username" className={`${inputClass} text-start`} value={username} onChange={(e) => setUsername(e.target.value)} />
              )}
            </Field>
            <Field label={T.login.password}>
              {(a) => (
                <input
                  {...a}
                  name="password"
                  type="password"
                  dir="ltr"
                  autoComplete="current-password"
                  className={`${inputClass} text-start`}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              )}
            </Field>
            <Button type="submit" variant="primary" busy={busy === 'form'} disabled={busy !== null} className="mt-2 min-h-12 w-full text-[16px]">
              <LogIn aria-hidden className="size-4" />
              {T.login.submit}
            </Button>
            {demo ? (
              <div className="flex flex-col gap-3 border-t border-line pt-4" data-testid="demo-login">
                <p className="text-[14px] leading-relaxed text-muted">{T.login.demoNote}</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  <Button busy={busy === 'admin'} disabled={busy !== null} onClick={() => void tryDemo('admin')}>
                    <ShieldCheck aria-hidden className="size-4" />
                    {T.login.tryAdmin}
                  </Button>
                  <Button busy={busy === 'user'} disabled={busy !== null} onClick={() => void tryDemo('user')}>
                    <Building2 aria-hidden className="size-4" />
                    {T.login.tryAgency}
                  </Button>
                </div>
              </div>
            ) : null}
            {demo === false ? <p className="text-[14px] leading-relaxed text-muted">
              {T.login.firstRunA}{' '}
              <bdi dir="ltr" className="ltr font-semibold">
                npm run setup:accounts
              </bdi>
              {T.login.firstRunB}
            </p> : null}
          </div>
        </form>
      </section>
    </div>
  );
}
