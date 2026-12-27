import { Bot, FileText, Lightbulb, MapPinned, MessageSquare, MessageSquarePlus, Wand2 } from 'lucide-react';
import { memo, useState, type FormEvent, type ReactNode } from 'react';
import { dayOf } from '../../../shared/dates';
import { EXCAVATION_LABELS, REVIEW_LABELS, WORK_TYPE_LABELS, type AlertView } from '../../../shared/types';
import { api, errorText } from '../api';
import { href } from '../router';
import { useSession } from '../session';
import { EvidenceTimeline } from './EvidenceTimeline';
import { BidiText, Button, fmtDateTime, inputClass, Ltr, ReviewBadge, StatusBadge } from './ui';
import { isRtl, T } from '../i18n';

export interface AlertActions {
  onTrySolution: (projectId: string, alert: AlertView) => void;
  onAsk: (alert: AlertView) => void;
  onChanged: (alert: AlertView) => void;
}

/** Compact, scannable alert row; selecting it opens the details (beside it on large screens, below it on mobile). */
export const AlertRow = memo(function AlertRow({ alert, selected, onSelect, children }: { alert: AlertView; selected: boolean; onSelect: (key: string) => void; children?: ReactNode }) {
  return (
    <article
      id={`alert-${alert.key}`}
      data-testid="alert-card"
      data-key={alert.key}
      data-selected={selected}
      className={`lift relative scroll-mt-24 overflow-hidden rounded-[var(--radius-lg)] border border-s-4 bg-surface shadow-sm ${alert.priority === 'high' ? 'border-s-high-line' : 'border-s-medium-line'} ${selected ? 'border-accent bg-surface-hover ring-2 ring-accent/25' : 'border-line hover:border-line-strong'}`}
    >
      <button type="button" onClick={() => onSelect(alert.key)} aria-expanded={selected} aria-controls={`alert-detail-${alert.key}`} className="block w-full px-4 py-3.5 text-start">
        <span className="flex flex-wrap items-center gap-1.5">
          <StatusBadge status={alert.priority} />
          <ReviewBadge status={alert.review_status} />
          {alert.notes.length ? (
            <span className="inline-flex items-center gap-1 text-[14px] text-muted">
              <MessageSquare aria-hidden className="size-3.5" />
              {alert.notes.length}
            </span>
          ) : null}
        </span>
        <span className="mt-1.5 block text-[16px] leading-snug font-bold text-ink">{alert.title}</span>
        {/* When details open below the row (mobile), the reason is not repeated */}
        {selected && children ? null : (
          <span className="mt-0.5 line-clamp-2 block text-[14px] text-body">
            <BidiText text={alert.summary} />
          </span>
        )}
        <span className="mt-1 block text-[14px] text-muted">
          <bdi>{alert.segment_name}</bdi> — <Ltr>{alert.project_ids.join(' / ')}</Ltr>
        </span>
      </button>
      {children}
    </article>
  );
});

function ProjectChip({ p }: { p: AlertView['projects'][number] }) {
  const days = dayOf(p.end_date) - dayOf(p.start_date) + 1;
  return (
    <a href={href('/projects/view', { id: p.project_id })} className="block rounded-[var(--radius-md)] border border-line bg-paper p-3 transition-colors duration-150 hover:border-accent">
      <span className="block font-semibold text-ink">
        <Ltr>{p.project_id}</Ltr> <bdi>{p.project_name}</bdi>
      </span>
      <span className="block text-[14px] text-muted">
        <bdi>{p.agency}</bdi>
        {T.common.listSep}
        {WORK_TYPE_LABELS[p.work_type]}
      </span>
      <span className="mt-1 block text-[14px]">
        <Ltr>{p.start_date}</Ltr> {isRtl() ? '←' : '→'} <Ltr>{p.end_date}</Ltr> <span className="text-muted">{T.common.daysParen(days)}</span>
      </span>
    </a>
  );
}

/** Alert details: reason, both projects, timeline, suggested action, buttons, then evidence and follow-up. */
export function AlertDetail({ alert, actions, compact = false }: { alert: AlertView; actions: AlertActions; compact?: boolean }) {
  const { isAdmin, user } = useSession();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [a, b] = alert.projects;
  const own = alert.projects.filter((p) => isAdmin || p.agency_id === user.agency_id);
  const target = own.at(-1);

  async function setStatus(status: string) {
    setBusy('status');
    setError(null);
    try {
      actions.onChanged(await api.setAlertStatus(alert.key, status));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  }
  async function addNote(e: FormEvent) {
    e.preventDefault();
    if (!note.trim() || busy) return;
    setBusy('note');
    setError(null);
    try {
      actions.onChanged(await api.addAlertNote(alert.key, note));
      setNote('');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section id={`alert-detail-${alert.key}`} data-testid="alert-detail" aria-label={T.alert.detailAria(alert.title)} className="flex flex-col gap-4 motion-safe:animate-[fade-in_180ms_ease-out]">
      {!compact ? (
        <header className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <StatusBadge status={alert.priority} />
            <ReviewBadge status={alert.review_status} />
          </div>
          <h2 className="font-heading text-[27px] leading-[1.4] font-bold">{alert.title}</h2>
          <p className="text-[14px] text-muted">
            <bdi>{alert.segment_name}</bdi> <Ltr>({alert.road_segment_id})</Ltr>
          </p>
        </header>
      ) : null}
      <div>
        <h3 className="text-[16px] font-bold">{T.common.conflictCause}</h3>
        <p className="mt-1 text-[15px] leading-relaxed">
          <BidiText text={alert.summary} />
        </p>
      </div>
      {alert.review_reset ? (
        <p className="rounded-[var(--radius-md)] bg-confirm-bg px-3 py-2 text-[14px] text-confirm">{T.alert.reset}</p>
      ) : null}
      <div className="grid gap-2 sm:grid-cols-2">
        <ProjectChip p={a} />
        <ProjectChip p={b} />
      </div>
      <div>
        <h3 className="mb-1.5 text-[16px] font-bold">{T.common.timeline}</h3>
        <EvidenceTimeline conflict={alert} compact={compact} />
      </div>
      <div className="rounded-[var(--radius-md)] border border-accent/30 bg-action-bg p-3">
        <h3 className="flex items-center gap-1.5 text-[15px] font-bold text-action-strong">
          <Lightbulb aria-hidden className="size-4" />
          {T.common.suggestedAction}
        </h3>
        <p className="mt-1 text-[15px] leading-relaxed">
          <BidiText text={alert.suggestion} />
        </p>
      </div>
      <div className="no-print flex flex-wrap gap-2">
        {target ? (
          <Button variant="primary" onClick={() => actions.onTrySolution(target.project_id, alert)}>
            <Wand2 aria-hidden className="size-4" />
            {T.common.trySolution}
          </Button>
        ) : null}
        <a
          href={href('/', { segment: alert.road_segment_id, key: alert.key })}
          className="inline-flex min-h-11 items-center gap-2 rounded-[var(--radius-md)] border border-line-strong bg-surface px-3 text-[15px] font-semibold text-ink hover:border-accent hover:text-action-strong lg:min-h-10"
        >
          <MapPinned aria-hidden className="size-4" />
          {T.common.showOnMap}
        </a>
        <a
          href={href('/report', { key: alert.key })}
          target="_blank"
          rel="noopener"
          className="inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-[15px] font-semibold text-ink hover:bg-line-soft lg:min-h-10"
        >
          <FileText aria-hidden className="size-4" />
          {T.common.report}
        </a>
        <Button variant="ghost" onClick={() => actions.onAsk(alert)}>
          <Bot aria-hidden className="size-4" />
          {T.alert.askAssistant}
        </Button>
      </div>

      <details className="rounded-[var(--radius-md)] border border-line-soft">
        <summary className="flex min-h-11 cursor-pointer items-center px-3 text-[14px] font-semibold text-ink hover:bg-paper">{T.common.evidence}</summary>
        <div className="flex flex-col gap-1 px-3 pb-3 text-[14px]">
          <p className="leading-relaxed">
            <BidiText text={alert.explanation} />
          </p>
          <p className="text-muted">
            {T.panel.excavationList} <Ltr>{a.project_id}</Ltr> {EXCAVATION_LABELS[a.requires_excavation]}
            {T.common.listSep}
            <Ltr>{b.project_id}</Ltr> {EXCAVATION_LABELS[b.requires_excavation]}. {T.alert.notAutomatic}
          </p>
        </div>
      </details>

      <div className="flex flex-col gap-2 border-t border-line-soft pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[15px] font-bold">{T.alert.followUp}</h3>
          {alert.can_change_status ? (
            <label className="flex items-center gap-2 text-[14px]">
              {T.common.reviewStatus}
              <select className={`${inputClass} min-h-9 w-auto py-0 lg:min-h-9`} value={alert.review_status} disabled={busy === 'status'} onChange={(e) => void setStatus(e.target.value)}>
                <option value="new">{REVIEW_LABELS.new}</option>
                <option value="in_review">{REVIEW_LABELS.in_review}</option>
                <option value="coordinated">{REVIEW_LABELS.coordinated}</option>
              </select>
            </label>
          ) : (
            <span className="text-[14px] text-muted">{T.alert.statusForAdmin}</span>
          )}
        </div>
        <p className="text-[14px] text-muted">{T.alert.statusNote}</p>
        {alert.notes.length ? (
          <ul className="flex flex-col gap-2">
            {alert.notes.map((n) => (
              <li key={n.note_id} className="rounded-[var(--radius-md)] bg-paper px-3 py-2 text-[14px]">
                <p className="text-[14px] text-muted">
                  <bdi>{n.author}</bdi>
                  {n.agency_name ? ` — ${n.agency_name}` : ''}
                  {T.common.listSep}
                  {fmtDateTime(n.created_at)}
                </p>
                <p className="whitespace-pre-wrap">{n.text}</p>
              </li>
            ))}
          </ul>
        ) : null}
        {alert.can_add_note ? (
          <form onSubmit={addNote} className="no-print flex items-end gap-2">
            <label className="sr-only" htmlFor={`note-${alert.key}`}>
              {T.alert.note}
            </label>
            <textarea
              id={`note-${alert.key}`}
              rows={1}
              maxLength={1000}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={T.alert.notePlaceholder}
              className="min-h-10 flex-1 resize-y rounded-lg border border-line bg-surface px-3 py-2 text-[14px]"
            />
            <Button type="submit" size="sm" busy={busy === 'note'} disabled={!note.trim()}>
              <MessageSquarePlus aria-hidden className="size-4" />
              {T.common.add}
            </Button>
          </form>
        ) : null}
        {error ? <p className="text-[14px] text-high">{error}</p> : null}
      </div>
    </section>
  );
}
