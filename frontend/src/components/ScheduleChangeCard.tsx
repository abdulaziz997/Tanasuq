import { CircleCheck, CircleMinus, Save, ShieldCheck, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { CONSTRAINT_LABELS, type ChangeOutcome, type Conflict, type ScheduleChange } from '../../../shared/types';
import { api, errorText } from '../api';
import { useSession } from '../session';
import { BidiText, Button, Ltr, Notice } from './ui';
import { T } from '../i18n';

const daysWord = (n: number) => (n === 0 ? T.schedule.none : T.common.days(n));

const OUTCOME_STYLE: Record<ChangeOutcome, { cls: string; Icon: typeof CircleCheck }> = {
  resolves: { cls: 'bg-clear-bg text-clear border-clear/30', Icon: CircleCheck },
  reduces: { cls: 'bg-medium-bg text-medium border-medium-line/40', Icon: CircleMinus },
  window_exit: { cls: 'bg-high-bg text-high border-high/30', Icon: TriangleAlert },
  none: { cls: 'bg-line-soft text-muted border-line', Icon: CircleMinus },
};

function ConflictLine({ c, prefix, tone }: { c: Conflict; prefix: string; tone: string }) {
  return (
    <li className={`flex items-start gap-2 ${tone}`}>
      <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-current" />
      <span>
        {prefix}: {c.title} (<Ltr>{c.project_ids.join(' / ')}</Ltr>)
      </span>
    </li>
  );
}

/**
 * Scenario card: numbers come directly from the server. Saving is an explicit button that changes the project schedule,
 * and the server checks scenario freshness, permission and constraints before saving.
 */
export function ScheduleChangeCard({ change, rank, onApplied }: { change: ScheduleChange; rank?: number; onApplied?: () => void }) {
  const { flash, bumpData } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [applied, setApplied] = useState(false);
  const before = change.project_before;
  const after = change.project_after;
  const id = after.project_id;
  const blocked = change.violations.length > 0;
  const unchanged = after.start_date === before.start_date && after.end_date === before.end_date;
  const style = OUTCOME_STYLE[change.outcome];
  const involves = (c: Conflict) => c.project_ids.includes(id);
  const otherPersisting = change.persisting.filter((p) => !involves(p.after));
  const ownPersisting = change.persisting.filter((p) => involves(p.after));

  async function apply() {
    setBusy(true);
    setError(null);
    try {
      await api.applyScenario(change.scenario_id);
      setApplied(true);
      bumpData();
      flash({ kind: 'success', text: T.schedule.saved(id, after.start_date, after.end_date) });
      onApplied?.();
    } catch (e) {
      setError(errorText(e, T.common.saveFailed));
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="min-w-0 rounded-[var(--radius-lg)] border border-line bg-surface p-4 shadow-sm" data-testid="schedule-change" data-scenario={change.scenario_id} data-outcome={change.outcome}>
      <header className="flex flex-wrap items-start justify-between gap-2">
        <p className="font-display text-[17px] font-bold text-ink">{rank ? T.schedule.option(rank) : T.schedule.scenario}</p>
        <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[14px] font-semibold ${style.cls}`} data-testid="outcome">
          <style.Icon aria-hidden className="size-3.5" />
          {change.outcome_label}
        </span>
      </header>

      <table className="mt-3 w-full text-[14px]">
        <thead>
          <tr className="text-[13px] text-muted">
            <th className="pb-1 text-start font-semibold">
              <Ltr>{id}</Ltr>
            </th>
            <th className="pb-1 text-start font-semibold">{T.common.start}</th>
            <th className="pb-1 text-start font-semibold">{T.common.end}</th>
          </tr>
        </thead>
        <tbody>
          <tr className="border-t border-line-soft">
            <td className="py-1.5 text-muted">{T.schedule.current}</td>
            <td className="py-1.5">
              <Ltr>{before.start_date}</Ltr>
            </td>
            <td className="py-1.5">
              <Ltr>{before.end_date}</Ltr>
            </td>
          </tr>
          <tr className="border-t border-line-soft font-semibold text-ink">
            <td className="py-1.5">{T.schedule.proposed}</td>
            <td className="py-1.5">
              <Ltr>{after.start_date}</Ltr>
            </td>
            <td className="py-1.5">
              <Ltr>{after.end_date}</Ltr>
            </td>
          </tr>
        </tbody>
      </table>

      <dl className="mt-3 grid grid-cols-2 gap-2 text-[14px] sm:grid-cols-4">
        <div className="rounded-[var(--radius-md)] bg-paper px-3 py-2">
          <dt className="text-[13px] text-muted">{T.schedule.projectDuration}</dt>
          <dd className="font-semibold">{daysWord(change.duration_days)}</dd>
        </div>
        <div className="rounded-[var(--radius-md)] bg-paper px-3 py-2">
          <dt className="text-[13px] text-muted">{T.schedule.delay}</dt>
          <dd className="font-semibold">{change.delay_days > 0 ? daysWord(change.delay_days) : change.delay_days === 0 ? T.schedule.noDelay : T.schedule.earlier(daysWord(-change.delay_days))}</dd>
        </div>
        <div className="col-span-2 rounded-[var(--radius-md)] bg-paper px-3 py-2">
          <dt className="text-[13px] text-muted">{T.schedule.overlapDays}</dt>
          <dd className="font-semibold" data-testid="overlap-delta">
            {T.schedule.before} {daysWord(change.related_overlap_before)} — {T.schedule.after} {daysWord(change.related_overlap_after)}
          </dd>
        </div>
        <div className="col-span-2 rounded-[var(--radius-md)] bg-paper px-3 py-2 sm:col-span-4">
          <dt className="text-[13px] text-muted">{T.schedule.highAlerts}</dt>
          <dd className="font-semibold">
            {T.schedule.before} {change.related_high_before} — {T.schedule.after} {change.related_high_after}
            {change.coordination_after.length ? <span className="font-normal text-muted">{T.schedule.coordAfter(change.coordination_after.length)}</span> : null}
          </dd>
        </div>
      </dl>

      <section className="mt-3" aria-label={T.schedule.impact}>
        <h4 className="text-[14px] font-semibold text-ink">{T.schedule.impact}</h4>
        <ul className="mt-1 flex flex-col gap-1 text-[14px]">
          {change.removed.filter(involves).map((c) => (
            <ConflictLine key={c.key} c={c} prefix={T.schedule.clears} tone="text-clear" />
          ))}
          {change.window_exits.map((c) => (
            <ConflictLine key={`w${c.key}`} c={c} prefix={T.schedule.windowExit} tone="text-high" />
          ))}
          {change.added.map((c) => (
            <ConflictLine key={c.key} c={c} prefix={T.schedule.newOne} tone={c.priority === 'high' ? 'text-high' : 'text-medium'} />
          ))}
          {ownPersisting.map((p) => (
            <li key={p.key} className="flex items-start gap-2 text-body">
              <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-muted" />
              <span>
                {T.schedule.persists} {p.after.title}
                {p.details_changed ? <span className="text-medium">{T.schedule.changed}</span> : null}
              </span>
            </li>
          ))}
          {change.removed.filter(involves).length + change.added.length + ownPersisting.length + change.window_exits.length === 0 ? (
            <li className="text-muted">{T.schedule.noChange}</li>
          ) : null}
        </ul>
      </section>

      <section className="mt-3 text-[14px]" aria-label={T.schedule.checked}>
        <h4 className="flex items-center gap-1.5 font-semibold text-ink">
          <ShieldCheck aria-hidden className="size-4 text-clear" />
          {T.schedule.checked}
        </h4>
        {change.checked_constraints.length === 0 ? (
          <p className="text-muted">{T.schedule.noConstraints}</p>
        ) : (
          <ul className="mt-1 list-disc ps-5">
            {change.checked_constraints.map((c, i) => (
              <li key={i}>
                <Ltr>{c.project_id}</Ltr>: {CONSTRAINT_LABELS[c.type]} {c.date_value ? <Ltr>{c.date_value}</Ltr> : null}
                {c.depends_on_project_id ? <Ltr>{c.depends_on_project_id}</Ltr> : null}
              </li>
            ))}
          </ul>
        )}
        {change.dependents.map((d) => (
          <p key={d.project_id} className={d.ok ? 'text-clear' : 'text-high'}>
            <BidiText text={d.message} />
          </p>
        ))}
      </section>

      {otherPersisting.length || change.hidden_changes ? (
        <details className="mt-3 text-[14px] text-muted">
          <summary className="cursor-pointer font-semibold">{T.schedule.otherPersisting(otherPersisting.length)}</summary>
          <ul className="mt-1 list-disc ps-5">
            {otherPersisting.map((p) => (
              <li key={p.key}>{p.after.title}</li>
            ))}
            {change.hidden_changes ? <li>
                {T.schedule.hidden} {change.hidden_changes}
              </li> : null}
          </ul>
        </details>
      ) : null}

      {blocked ? (
        <div className="mt-3">
          <Notice kind="error">
            <p className="font-semibold">{T.schedule.violates}</p>
            <ul className="mt-1 list-disc ps-5">
              {change.violations.map((v, i) => (
                <li key={i}>
                  <BidiText text={v.message} />
                </li>
              ))}
            </ul>
          </Notice>
        </div>
      ) : null}
      {error ? (
        <div className="mt-3">
          <Notice kind="error">{error}</Notice>
        </div>
      ) : null}

      <footer className="mt-3 flex flex-col gap-2 border-t border-line-soft pt-3">
        <p className="text-[13px] text-muted">{T.schedule.simNote}</p>
        {applied ? (
          <span className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-clear">
            <CircleCheck aria-hidden className="size-4" /> {T.schedule.savedOk}
          </span>
        ) : (
          <Button variant="primary" busy={busy} disabled={blocked || unchanged} onClick={() => void apply()} className="self-start whitespace-normal">
            <Save aria-hidden className="size-4 shrink-0" />
            <span>
              {T.schedule.applyA} <Ltr>{id}</Ltr> {T.schedule.applyB} <Ltr>{after.start_date}</Ltr> – <Ltr>{after.end_date}</Ltr>
            </span>
          </Button>
        )}
      </footer>
    </article>
  );
}
