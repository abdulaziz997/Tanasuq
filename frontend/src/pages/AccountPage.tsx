import { useState, type FormEvent } from 'react';
import { api, ApiRequestError, errorText } from '../api';
import { Button, Field, inputClass, Ltr, Notice, PageHeader, Section } from '../components/ui';
import { useSession } from '../session';
import { T } from '../i18n';

export function AccountPage() {
  const { user, isAdmin, logout } = useSession();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErrors({});
    setError(null);
    if (next !== confirm) {
      setErrors({ confirm: T.account.mismatch });
      return;
    }
    setBusy(true);
    try {
      await api.changePassword(current, next);
      // Changing the password invalidates all sessions; send the user back to sign-in
      await logout().catch(() => undefined);
    } catch (err) {
      setError(errorText(err));
      if (err instanceof ApiRequestError && err.fields) setErrors(err.fields);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex max-w-2xl flex-col gap-5">
      <PageHeader title={T.account.title} />
      <Section title={T.account.info}>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-[15px]">
          <dt className="text-muted">{T.common.name}</dt>
          <dd><bdi>{user.display_name}</bdi></dd>
          <dt className="text-muted">{T.common.username}</dt>
          <dd>
            <Ltr>{user.username}</Ltr>
          </dd>
          <dt className="text-muted">{T.common.role}</dt>
          <dd>{isAdmin ? T.account.roleAdmin : T.common.agencyUser}</dd>
          <dt className="text-muted"><bdi>{T.common.agency}</bdi></dt>
          <dd>{user.agency_name ?? T.common.allAgencies}</dd>
        </dl>
      </Section>
      <Section title={T.account.change}>
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          {error ? <Notice kind="error">{error}</Notice> : null}
          <Field label={T.account.current} error={errors.current_password}>
            {(a) => <input {...a} type="password" dir="ltr" autoComplete="current-password" className={`${inputClass} text-start`} value={current} onChange={(e) => setCurrent(e.target.value)} />}
          </Field>
          <Field label={T.account.new} error={errors.new_password} hint={T.account.newHint}>
            {(a) => <input {...a} type="password" dir="ltr" autoComplete="new-password" className={`${inputClass} text-start`} value={next} onChange={(e) => setNext(e.target.value)} />}
          </Field>
          <Field label={T.account.confirm} error={errors.confirm}>
            {(a) => <input {...a} type="password" dir="ltr" autoComplete="new-password" className={`${inputClass} text-start`} value={confirm} onChange={(e) => setConfirm(e.target.value)} />}
          </Field>
          <p className="text-[14px] text-muted">{T.account.note}</p>
          <div>
            <Button type="submit" variant="primary" busy={busy}>
              {T.account.change}
            </Button>
          </div>
        </form>
      </Section>
    </div>
  );
}
