import { KeyRound, Plus, UserCheck, UserX } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { Account } from '../../../shared/types';
import { api, ApiRequestError, errorText } from '../api';
import { Button, Dialog, Field, inputClass, Ltr, Notice, PageHeader, SkeletonRows } from '../components/ui';
import { useLoad } from '../hooks';
import { useSession } from '../session';
import { T } from '../i18n';

/** The temporary password is shown only once, in this dialog */
function TempPassword({ username, password }: { username: string; password: string }) {
  return (
    <div className="flex flex-col gap-2">
      <Notice kind="warning">{T.accounts.copyNow}</Notice>
      <p className="text-[14px]">
        {T.accounts.usernameLabel} <Ltr className="font-semibold">{username}</Ltr>
      </p>
      <p className="rounded-lg bg-paper px-3 py-2 text-[18px] font-semibold" data-testid="temp-password">
        <Ltr>{password}</Ltr>
      </p>
    </div>
  );
}

export function AccountsPage() {
  const { user, flash } = useSession();
  const [nonce, setNonce] = useState(0);
  const load = useLoad(() => Promise.all([api.accounts(), api.agencies()]), nonce);
  const [accounts, agencies] = load.data ?? [[], []];
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ username: '', display_name: '', role: 'user', agency_id: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [shown, setShown] = useState<{ username: string; password: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy('create');
    setErrors({});
    setError(null);
    try {
      const r = await api.createAccount({ ...form, agency_id: form.role === 'user' && form.agency_id ? Number(form.agency_id) : null });
      setCreating(false);
      setShown({ username: r.account.username, password: r.temporary_password });
      setForm({ username: '', display_name: '', role: 'user', agency_id: '' });
      setNonce((n) => n + 1);
    } catch (err) {
      setError(errorText(err));
      if (err instanceof ApiRequestError && err.fields) setErrors(err.fields);
    } finally {
      setBusy(null);
    }
  }

  async function toggle(a: Account) {
    setBusy(`t${a.user_id}`);
    try {
      await api.updateAccount(a.user_id, { active: !a.active });
      flash({ kind: 'success', text: a.active ? T.accounts.disabled(a.username) : T.accounts.enabled(a.username) });
      setNonce((n) => n + 1);
    } catch (err) {
      flash({ kind: 'error', text: errorText(err) });
    } finally {
      setBusy(null);
    }
  }

  async function resetPw(a: Account) {
    setBusy(`p${a.user_id}`);
    try {
      const r = await api.resetPassword(a.user_id);
      setShown({ username: a.username, password: r.temporary_password });
    } catch (err) {
      flash({ kind: 'error', text: errorText(err) });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={T.accounts.title}
        description={T.accounts.desc}
        actions={
          <Button variant="primary" onClick={() => setCreating(true)}>
            <Plus aria-hidden className="size-4" />
            {T.accounts.new}
          </Button>
        }
      />
      {load.error ? <Notice kind="error">{load.error}</Notice> : null}
      {!load.data ? (
        <SkeletonRows rows={4} label={T.accounts.loading} />
      ) : (
        <div className="relative max-h-[min(74dvh,880px)] overflow-auto rounded-[var(--radius-xl)] border border-line bg-surface shadow-sm">
          <table className="data-table w-full min-w-[720px] text-[15px]" data-testid="accounts-table">
            <caption className="sr-only">{T.accounts.title}</caption>
            <thead className="text-[15px]">
              <tr>
                {[T.common.name, T.common.username, T.common.role, T.common.agency, T.common.status, ''].map((h, i) => (
                  <th key={i} scope="col" className="px-3 py-3.5 text-start font-bold first:ps-5">
                    {h || <span className="sr-only">{T.common.actions}</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {accounts.map((a) => (
                <tr key={a.user_id} className="border-t border-line-soft">
                  <td className="px-3 py-3.5 ps-5 font-semibold text-ink"><bdi>{a.display_name}</bdi></td>
                  <td className="px-3 py-3">
                    <Ltr>{a.username}</Ltr>
                  </td>
                  <td className="px-3 py-3">{a.role === 'admin' ? T.common.admin : T.common.agencyUser}</td>
                  <td className="px-3 py-3">
                    <bdi>{a.agency_name ?? T.common.allAgencies}</bdi>
                  </td>
                  <td className="px-3 py-3">
                    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[14px] font-semibold ${a.active ? 'bg-clear-bg text-clear' : 'bg-paper text-muted'}`}>{a.active ? T.accounts.active : T.accounts.inactive}</span>
                  </td>
                  <td className="px-2 py-2">
                    <div className="flex flex-wrap gap-1">
                      <Button size="sm" variant="ghost" busy={busy === `p${a.user_id}`} onClick={() => void resetPw(a)}>
                        <KeyRound aria-hidden className="size-4" />
                        {T.accounts.tempPassword}
                      </Button>
                      {a.user_id !== user.user_id ? (
                        <Button size="sm" variant={a.active ? 'danger' : 'secondary'} busy={busy === `t${a.user_id}`} onClick={() => void toggle(a)}>
                          {a.active ? <UserX aria-hidden className="size-4" /> : <UserCheck aria-hidden className="size-4" />}
                          {a.active ? T.accounts.disable : T.accounts.enable}
                        </Button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Dialog open={creating} onClose={() => setCreating(false)} title={T.accounts.new}>
        <form onSubmit={create} noValidate className="flex flex-col gap-4">
          {error ? <Notice kind="error">{error}</Notice> : null}
          <Field label={T.accounts.displayName} error={errors.display_name}>
            {(a) => <input {...a} className={inputClass} value={form.display_name} onChange={(e) => setForm({ ...form, display_name: e.target.value })} />}
          </Field>
          <Field label={T.common.username} error={errors.username} hint={T.accounts.usernameHint}>
            {(a) => <input {...a} dir="ltr" className={`${inputClass} text-start`} value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} />}
          </Field>
          <Field label={T.common.role} error={errors.role}>
            {(a) => (
              <select {...a} className={inputClass} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                <option value="user">{T.common.agencyUser}</option>
                <option value="admin">{T.common.admin}</option>
              </select>
            )}
          </Field>
          {form.role === 'user' ? (
            <Field label={T.common.agency} error={errors.agency_id}>
              {(a) => (
                <select {...a} className={inputClass} value={form.agency_id} onChange={(e) => setForm({ ...form, agency_id: e.target.value })}>
                  <option value="">{T.common.chooseAgency}</option>
                  {agencies.map((ag) => (
                    <option key={ag.agency_id} value={ag.agency_id}>
                      {ag.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          ) : null}
          <p className="text-[14px] text-muted">{T.accounts.tempNote}</p>
          <div className="flex justify-end gap-2">
            <Button type="submit" variant="primary" busy={busy === 'create'}>
              {T.accounts.create}
            </Button>
          </div>
        </form>
      </Dialog>

      <Dialog open={shown !== null} onClose={() => setShown(null)} title={T.accounts.tempPassword}>
        {shown ? <TempPassword username={shown.username} password={shown.password} /> : null}
      </Dialog>
    </div>
  );
}
