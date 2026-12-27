import { ArrowRight, FileText, MapPinned, Pencil, Wand2 } from 'lucide-react';
import { useState } from 'react';
import { dayOf } from '../../../shared/dates';
import { EXCAVATION_LABELS, WORK_TYPE_LABELS, type AlertView } from '../../../shared/types';
import { api } from '../api';
import { OptionsPanel } from '../components/OptionsPanel';
import { ProjectDetails } from '../components/ProjectDetails';
import { ProjectForm } from '../components/ProjectForm';
import { BidiText, Button, Dialog, EmptyState, fmtDateTime, Ltr, Notice, ReviewBadge, Section, StatusBadge } from '../components/ui';
import { useLoad } from '../hooks';
import { AUDIT_ACTIONS, FIELD_LABELS, formatValue } from '../labels';
import { confirmLeave, href, useRoute } from '../router';
import { useSession } from '../session';
import { T } from '../i18n';

/** Project page: data, location, schedule, constraints, alerts, documents and log, each according to permissions. */
export function ProjectViewPage() {
  const { params } = useRoute();
  const id = params.get('id') ?? '';
  const { dataVersion, bumpData, flash } = useSession();
  const load = useLoad(() => Promise.all([api.project(id), api.projectActivity(id), api.projects(), api.segments(), api.agencies()]), `${id}-${dataVersion}`);
  const [modal, setModal] = useState<'edit' | 'options' | null>(null);
  const [docText, setDocText] = useState<{ filename: string; pages: string[] } | null>(null);

  if (load.error && !load.data) {
    return (
      <div className="flex flex-col gap-3">
        <BackLink />
        <Notice kind="error">{load.error}</Notice>
      </div>
    );
  }
  if (!load.data) return <PageSkeleton />;
  const [details, activity, projects, segments, agencies] = load.data;
  const p = details.project;
  const segment = segments.find((s) => s.road_segment_id === p.road_segment_id);
  const duration = dayOf(p.end_date) - dayOf(p.start_date) + 1;
  const firstAlert: AlertView | undefined = activity.alerts[0];

  return (
    <div className="flex flex-col gap-5" data-testid="project-page">
      <BackLink />
      <header className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div className="min-w-0">
          <p className="text-[15px] text-on-canvas-muted">
            <Ltr className="font-semibold text-on-canvas">{p.project_id}</Ltr> — <bdi>{p.agency}</bdi>
          </p>
          <h1 tabIndex={-1} className="font-heading text-[28px] leading-[1.35] font-bold text-on-canvas outline-none lg:text-[34px]">
            <bdi>{p.project_name}</bdi>
          </h1>
        </div>
        <div className="no-print flex flex-wrap gap-2">
          {p.editable && activity.alerts.length ? (
            <Button variant="primary" onClick={() => setModal('options')}>
              <Wand2 aria-hidden className="size-4" />
              {T.common.trySolution}
            </Button>
          ) : null}
          {p.editable ? (
            <Button onClick={() => setModal('edit')}>
              <Pencil aria-hidden className="size-4" />
              {T.common.edit}
            </Button>
          ) : null}
        </div>
      </header>

      {!p.editable ? <Notice kind="info">{T.view.readOnly}</Notice> : null}

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Section title={T.view.data}>
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-[15px]">
            <dt className="text-muted">{T.view.type}</dt>
            <dd>{WORK_TYPE_LABELS[p.work_type]}</dd>
            <dt className="text-muted">{T.common.requiresDig}</dt>
            <dd className={p.requires_excavation === 'unknown' ? 'font-semibold text-confirm' : ''}>
              {EXCAVATION_LABELS[p.requires_excavation]}
              {p.requires_excavation === 'unknown' ? <span className="block text-[14px] font-normal">{T.view.digNeeded}</span> : null}
            </dd>
            <dt className="text-muted">{T.common.start}</dt>
            <dd>
              <Ltr>{p.start_date}</Ltr>
            </dd>
            <dt className="text-muted">{T.common.end}</dt>
            <dd>
              <Ltr>{p.end_date}</Ltr>
            </dd>
            <dt className="text-muted">{T.common.duration}</dt>
            <dd>{T.view.durationDays(duration)}</dd>
            {p.notes !== undefined ? (
              <>
                <dt className="text-muted">{T.common.internalNotes}</dt>
                <dd className="whitespace-pre-wrap">{p.notes || '—'}</dd>
              </>
            ) : null}
          </dl>
        </Section>

        <Section title={T.view.location}>
          <p className="text-[15px]">
            {segment?.segment_name ?? p.road_segment_id} <Ltr className="text-muted">({p.road_segment_id})</Ltr>
          </p>
          {segment ? (
            <p className="mt-1 text-[14px] text-muted">
              {T.view.lineA} <Ltr>{`${segment.start_lat}, ${segment.start_lon}`}</Ltr> {T.view.lineB} <Ltr>{`${segment.end_lat}, ${segment.end_lon}`}</Ltr>
              {T.view.lineC}
            </p>
          ) : null}
          <a href={href('/', { segment: p.road_segment_id })} className="mt-3 inline-flex min-h-9 items-center gap-2 rounded-lg border border-line px-3 text-[14px] font-semibold hover:border-accent">
            <MapPinned aria-hidden className="size-4" />
            {T.common.showOnMap}
          </a>
        </Section>
      </div>

      <Section title={T.view.constraints}>
        <ProjectDetails projectId={p.project_id} projects={projects} showSummary={false} />
      </Section>

      <Section title={T.view.alerts(activity.alerts.length)} actions={activity.alerts.length ? <a href={href('/alerts', { project: p.project_id })} className="text-[14px] font-semibold text-action-strong underline">{T.view.inAlerts}</a> : undefined}>
        {activity.gaps.length ? (
          <div className="mb-3">
            <Notice kind="warning">
              {activity.gaps.map((g) => (
                <p key={g.key}>
                  <BidiText text={g.message} />
                </p>
              ))}
            </Notice>
          </div>
        ) : null}
        {activity.alerts.length === 0 ? (
          <p className="text-[14px] text-muted">{T.common.noAlertsForProject}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {activity.alerts.map((a) => (
              <li key={a.key}>
                <a href={href('/alerts', { key: a.key })} className="flex flex-wrap items-center gap-2 rounded-[var(--radius-md)] border border-line p-3 hover:border-accent">
                  <StatusBadge status={a.priority} />
                  <ReviewBadge status={a.review_status} />
                  <span className="font-semibold text-ink">{a.title}</span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {activity.documents !== null ? (
        <Section title={T.view.documents}>
          {activity.documents.length === 0 ? (
            <p className="text-[14px] text-muted">{T.view.noDoc}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {activity.documents.map((d) => (
                <li key={d.document_id}>
                  <button
                    type="button"
                    className="inline-flex items-center gap-2 text-[15px] font-semibold text-action-strong underline"
                    onClick={() => void api.documentText(d.document_id).then((t) => setDocText({ filename: t.filename, pages: t.pages }), () => flash({ kind: 'error', text: T.view.docFailed }))}
                  >
                    <FileText aria-hidden className="size-4" />
                    <Ltr>{d.filename}</Ltr>
                  </button>{' '}
                  <span className="text-[14px] text-muted">{T.view.pagesAt(d.page_count, fmtDateTime(d.created_at))}</span>
                </li>
              ))}
            </ul>
          )}
        </Section>
      ) : null}

      {activity.audit !== null ? (
        <Section title={T.view.log}>
          {activity.audit.length === 0 ? (
            <EmptyState title={T.view.noLog} />
          ) : (
            <ol className="flex flex-col divide-y divide-line-soft">
              {activity.audit.map((r) => (
                <li key={r.id} className="py-2 text-[14px]">
                  <details>
                    <summary className="flex cursor-pointer flex-wrap items-baseline justify-between gap-2">
                      <span>
                        <span className="font-semibold text-ink">{AUDIT_ACTIONS[r.action] ?? r.action}</span> <span className="text-muted">— {r.actor_name}</span>
                      </span>
                      <span className="text-[14px] text-muted">{fmtDateTime(r.at)}</span>
                    </summary>
                    <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[14px]">
                      {Object.entries(r.changes).map(([k, v]) => (
                        <div key={k} className="contents">
                          <dt className="text-muted">{FIELD_LABELS[k] ?? k}</dt>
                          <dd>
                            {v.before !== undefined ? (
                              <>
                                {T.view.before} {formatValue(v.before)} —{' '}
                              </>
                            ) : null}
                            {T.view.after} {formatValue(v.after)}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </details>
                </li>
              ))}
            </ol>
          )}
        </Section>
      ) : null}

      <Dialog open={modal === 'edit'} onClose={() => setModal(null)} canClose={confirmLeave} title={T.view.editTitle(p.project_id)} wide>
        {modal === 'edit' ? (
          <ProjectForm
            initial={p}
            segments={segments}
            agencies={agencies}
            onSaved={() => {
              setModal(null);
              bumpData();
              flash({ kind: 'success', text: T.view.saved(p.project_id) });
            }}
          />
        ) : null}
      </Dialog>
      <Dialog drawer open={modal === 'options'} onClose={() => { setModal(null); bumpData(); }} title={T.common.trySolution} description={T.view.optionsDesc}>
        {modal === 'options' ? <OptionsPanel projects={projects} initialProjectId={p.project_id} alert={firstAlert} /> : null}
      </Dialog>
      <Dialog drawer open={docText !== null} onClose={() => setDocText(null)} title={docText?.filename ?? ''} description={T.common.privateDoc}>
        {docText ? (
          <div className="flex flex-col gap-3">
            {docText.pages.map((t, i) => (
              <section key={i} className="rounded-[var(--radius-md)] border border-line-soft p-3">
                <p className="mb-1 text-[13px] font-semibold text-muted">{T.common.page(i + 1)}</p>
                <p className="text-[14px] whitespace-pre-wrap">{t}</p>
              </section>
            ))}
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}

function BackLink() {
  // Going back through browser history keeps the projects page filters; otherwise a direct link
  return (
    <a
      href={href('/projects')}
      onClick={(e) => {
        if (window.history.length > 1) {
          e.preventDefault();
          window.history.back();
        }
      }}
      className="no-print inline-flex w-fit items-center gap-1.5 text-[15px] font-semibold text-action hover:text-action-strong"
    >
      <ArrowRight aria-hidden className="size-4 ltr:-scale-x-100" />
      {T.common.back}
    </a>
  );
}

function PageSkeleton() {
  return (
    <div role="status" aria-label={T.view.loading} className="flex flex-col gap-4">
      <div className="h-8 w-64 animate-pulse rounded bg-line" />
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="h-48 animate-pulse rounded-[var(--radius-lg)] border border-line bg-surface" />
        <div className="h-48 animate-pulse rounded-[var(--radius-lg)] border border-line bg-surface" />
      </div>
      <div className="h-40 animate-pulse rounded-[var(--radius-lg)] border border-line bg-surface" />
    </div>
  );
}
