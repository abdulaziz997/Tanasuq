import { CalendarRange, CircleAlert, Droplet, ExternalLink, FileText, FolderKanban, Lamp, Lightbulb, ListChecks, MapPin, RadioTower, Route, TriangleAlert, Wand2, Waves, X, Zap } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { dayOf } from '../../../shared/dates';
import { EXCAVATION_LABELS, WORK_TYPE_LABELS, type AlertView, type RoadSegment, type VisibleProject, type WorkType } from '../../../shared/types';
import { href } from '../router';
import { useSession } from '../session';
import { EvidenceTimeline } from './EvidenceTimeline';
import { BidiText, Button, Ltr, ReviewBadge, StatusBadge } from './ui';
import { T } from '../i18n';

export type Selection = { kind: 'alert'; alert: AlertView } | { kind: 'project'; project: VisibleProject } | { kind: 'segment'; segment: RoadSegment };

/** Icon and circular color per work type (as in the reference): burnt orange for roads, teal for water */
const WORK_ICON: Record<WorkType, { Icon: typeof Route; cls: string }> = {
  asphalt: { Icon: Route, cls: 'bg-accent text-white' },
  water: { Icon: Droplet, cls: 'bg-[#0F6E68] text-white' },
  sewer: { Icon: Waves, cls: 'bg-[#5B6B3A] text-white' },
  electricity: { Icon: Zap, cls: 'bg-[#B7791F] text-white' },
  telecom: { Icon: RadioTower, cls: 'bg-[#5C4636] text-white' },
  lighting: { Icon: Lamp, cls: 'bg-[#8A5300] text-white' },
};

export function WorkTypeIcon({ type }: { type: WorkType }) {
  const { Icon, cls } = WORK_ICON[type];
  return (
    <span aria-hidden className={`flex size-10 shrink-0 items-center justify-center rounded-full shadow-sm ring-2 ring-surface ${cls}`}>
      <Icon className="size-[18px]" />
    </span>
  );
}

type MiniProject = { project_id: string; project_name: string; agency: string; work_type: VisibleProject['work_type']; start_date: string; end_date: string };

function ProjectMini({ p, onSelect }: { p: MiniProject; onSelect?: () => void }) {
  const days = dayOf(p.end_date) - dayOf(p.start_date) + 1;
  const body = (
    <span className="flex items-start gap-3">
      <WorkTypeIcon type={p.work_type} />
      <span className="min-w-0 flex-1">
      <span className="block font-semibold text-ink">
        <Ltr>{p.project_id}</Ltr> <bdi>{p.project_name}</bdi>
      </span>
      <span className="block text-[14px] text-muted">
        <bdi>{p.agency}</bdi>
        {T.common.listSep}
        {WORK_TYPE_LABELS[p.work_type]}
      </span>
      <span className="mt-1 grid grid-cols-[auto_1fr] gap-x-2 text-[14px]">
        <span className="text-muted">{T.common.start}</span>
        <Ltr>{p.start_date}</Ltr>
        <span className="text-muted">{T.common.end}</span>
        <span>
          <Ltr>{p.end_date}</Ltr> <span className="text-muted">{T.common.daysParen(days)}</span>
        </span>
      </span>
      </span>
    </span>
  );
  return onSelect ? (
    <button
      type="button"
      onClick={onSelect}
      className="block w-full rounded-[var(--radius-md)] border border-line bg-surface p-3 text-start shadow-sm transition-[border-color,background-color,transform] duration-150 hover:border-accent hover:bg-surface-hover focus-visible:border-accent active:scale-[0.99]"
    >
      {body}
    </button>
  ) : (
    <div className="rounded-[var(--radius-md)] border border-line bg-surface p-3 shadow-sm">{body}</div>
  );
}

function AlertLink({ a, onClick }: { a: AlertView; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-2 rounded-[var(--radius-md)] border border-line p-2.5 text-start transition-colors duration-150 hover:border-accent hover:bg-surface-hover"
    >
      <StatusBadge status={a.priority} />
      <span className="text-[15px] font-semibold text-ink">{a.title}</span>
    </button>
  );
}

/**
 * Details panel above the map. Alert order: title and status, reason, both projects, timeline,
 * suggested action, then buttons; secondary details sit in collapsible sections. Text never shrinks; the panel scrolls.
 */
export function MapDetailPanel({
  selection,
  closing = false,
  projects,
  alerts,
  segments,
  onClose,
  onSelectAlert,
  onSelectProject,
  onTrySolution,
}: {
  selection: Selection;
  /** Exit animation before the panel is removed */
  closing?: boolean;
  projects: VisibleProject[];
  alerts: AlertView[];
  segments: RoadSegment[];
  onClose: () => void;
  onSelectAlert: (a: AlertView) => void;
  onSelectProject: (p: VisibleProject) => void;
  onTrySolution: (projectId: string, alert?: AlertView) => void;
}) {
  const { isAdmin, user } = useSession();
  const titleRef = useRef<HTMLHeadingElement>(null);
  // Content key: selecting another alert swaps the content with a short animation without closing the panel
  const contentKey =
    selection.kind === 'alert' ? `a:${selection.alert.key}` : selection.kind === 'project' ? `p:${selection.project.project_id}` : `s:${selection.segment.road_segment_id}`;
  // Focus moves to the panel title when it opens or its content changes, so screen readers announce it and Tab works inside it
  useEffect(() => {
    titleRef.current?.focus({ preventScroll: true });
  }, [contentKey]);
  const headIcon =
    selection.kind === 'alert' ? (
      selection.alert.priority === 'high' ? (
        <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-high-bg text-high-line">
          <TriangleAlert aria-hidden className="size-6" />
        </span>
      ) : (
        <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-medium-bg text-medium">
          <CircleAlert aria-hidden className="size-6" />
        </span>
      )
    ) : selection.kind === 'project' ? (
      <WorkTypeIcon type={selection.project.work_type} />
    ) : (
      <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-paper text-accent">
        <MapPin aria-hidden className="size-6" />
      </span>
    );
  const segName = (id: string) => segments.find((s) => s.road_segment_id === id)?.segment_name ?? id;
  const projById = (id: string) => projects.find((p) => p.project_id === id);

  let title: string;
  let badges: ReactNode;
  let content: ReactNode;
  // Actions are pinned to the bottom of the panel and stay visible while scrolling
  let actions: ReactNode = null;
  if (selection.kind === 'alert') {
    const a = selection.alert;
    title = a.title;
    badges = (
      <>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <StatusBadge status={a.priority} />
          <ReviewBadge status={a.review_status} />
        </div>
        <p className="mt-2 flex items-center gap-1.5 text-[14px] text-muted">
          <MapPin aria-hidden className="size-4 shrink-0 text-accent" />
          <bdi>{a.segment_name}</bdi> <Ltr>({a.road_segment_id})</Ltr>
        </p>
      </>
    );
    const own = a.projects.filter((p) => isAdmin || p.agency_id === user.agency_id);
    const target = own.at(-1);
    actions = (
      <>
        {target ? (
          <Button variant="primary" onClick={() => onTrySolution(target.project_id, a)}>
            <Wand2 aria-hidden className="size-4" />
            {T.common.trySolution}
          </Button>
        ) : null}
        <a
          href={href('/alerts', { key: a.key })}
          className="inline-flex min-h-11 items-center gap-2 rounded-[var(--radius-md)] border border-line-strong bg-surface px-3 text-[15px] font-semibold text-ink hover:border-accent lg:min-h-10"
        >
          <ExternalLink aria-hidden className="size-4" />
          {T.common.alertCard}
        </a>
        <a
          href={href('/report', { key: a.key })}
          target="_blank"
          rel="noopener"
          className="inline-flex min-h-11 items-center gap-2 rounded-[var(--radius-md)] px-3 text-[15px] font-semibold text-ink hover:bg-line-soft lg:min-h-10"
        >
          <FileText aria-hidden className="size-4" />
          {T.common.report}
        </a>
      </>
    );
    content = (
      <>
        <section aria-label={T.common.conflictCause}>
          <h3 className="flex items-center gap-2 text-[16px] font-bold">
            <FileText aria-hidden className="size-4 text-subtle" />
            {T.common.conflictCause}
          </h3>
          <p className="mt-1 text-[15px] leading-relaxed">
            <BidiText text={a.summary} />
          </p>
        </section>
        <section aria-label={T.panel.conflicting} className="flex flex-col gap-2">
          <h3 className="flex items-center gap-2 text-[16px] font-bold">
            <FolderKanban aria-hidden className="size-4 text-subtle" />
            {T.panel.conflicting}
          </h3>
          {a.projects.map((p) => {
            const full = projById(p.project_id);
            return <ProjectMini key={p.project_id} p={p} onSelect={full ? () => onSelectProject(full) : undefined} />;
          })}
        </section>
        <section aria-label={T.common.timeline}>
          <h3 className="mb-2 flex items-center gap-2 text-[16px] font-bold">
            <CalendarRange aria-hidden className="size-4 text-subtle" />
            {T.common.timeline}
          </h3>
          <EvidenceTimeline conflict={a} compact />
        </section>
        <section className="is-boxed rounded-[var(--radius-md)] border border-accent/30 bg-action-bg p-3.5">
          <h3 className="flex items-center gap-1.5 text-[16px] font-bold text-action-strong">
            <Lightbulb aria-hidden className="size-4" />
            {T.common.suggestedAction}
          </h3>
          <p className="mt-1 text-[15px] leading-relaxed">
            <BidiText text={a.suggestion} />
          </p>
        </section>
        <details className="is-boxed rounded-[var(--radius-md)] border border-line">
          <summary className="flex min-h-11 cursor-pointer items-center gap-2 px-3 text-[15px] font-semibold text-ink">
            <ListChecks aria-hidden className="size-4 text-subtle" />
            {T.common.evidence}
          </summary>
          <div className="flex flex-col gap-2 px-3 pb-3 text-[14px]">
            <p className="flex items-center gap-1.5 text-muted">
              <MapPin aria-hidden className="size-4" />
              <bdi>{a.segment_name}</bdi> <Ltr>({a.road_segment_id})</Ltr>
            </p>
            <p className="leading-relaxed">
              <BidiText text={a.explanation} />
            </p>
            <p className="text-muted">
              {T.panel.excavationList} {a.projects.map((p) => `${p.project_id} ${EXCAVATION_LABELS[p.requires_excavation]}`).join(T.common.listSep)}
            </p>
          </div>
        </details>
      </>
    );
  } else if (selection.kind === 'project') {
    const p = selection.project;
    title = p.project_name;
    const related = alerts.filter((x) => x.project_ids.includes(p.project_id));
    actions = (
      <>
        {p.editable && related.length ? (
          <Button variant="primary" onClick={() => onTrySolution(p.project_id, related[0])}>
            <Wand2 aria-hidden className="size-4" />
            {T.common.trySolution}
          </Button>
        ) : null}
        <a
          href={href('/projects/view', { id: p.project_id })}
          className="inline-flex min-h-11 items-center gap-2 rounded-[var(--radius-md)] border border-line-strong bg-surface px-3 text-[15px] font-semibold text-ink hover:border-accent lg:min-h-10"
        >
          <FolderKanban aria-hidden className="size-4" />
          {T.common.projectPage}
        </a>
      </>
    );
    badges = (
      <p className="mt-1 text-[14px] text-muted">
        <Ltr className="font-semibold text-ink">{p.project_id}</Ltr> — <bdi>{p.agency}</bdi>
      </p>
    );
    content = (
      <>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[15px]">
          <dt className="text-muted">{T.common.type}</dt>
          <dd>{WORK_TYPE_LABELS[p.work_type]}</dd>
          <dt className="text-muted">{T.common.requiresDig}</dt>
          <dd>{EXCAVATION_LABELS[p.requires_excavation]}</dd>
          <dt className="text-muted">{T.common.segment}</dt>
          <dd>
            {segName(p.road_segment_id)} <Ltr className="text-muted">({p.road_segment_id})</Ltr>
          </dd>
          <dt className="text-muted">{T.common.start}</dt>
          <dd>
            <Ltr>{p.start_date}</Ltr>
          </dd>
          <dt className="text-muted">{T.common.end}</dt>
          <dd>
            <Ltr>{p.end_date}</Ltr>
          </dd>
        </dl>
        <section>
          <h3 className="mb-1.5 text-[15px] font-bold">{T.panel.projectAlerts(related.length)}</h3>
          {related.length === 0 ? (
            <p className="text-[15px] text-muted">{T.common.noAlertsForProject}</p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {related.map((x) => (
                <li key={x.key}>
                  <AlertLink a={x} onClick={() => onSelectAlert(x)} />
                </li>
              ))}
            </ul>
          )}
        </section>
      </>
    );
  } else {
    const s = selection.segment;
    title = s.segment_name;
    const list = projects.filter((p) => p.road_segment_id === s.road_segment_id);
    const segAlerts = alerts.filter((a) => a.road_segment_id === s.road_segment_id);
    badges = (
      <p className="mt-1 text-[14px] text-muted">
        <Ltr>{s.road_segment_id}</Ltr> — {T.panel.approxLocation}
      </p>
    );
    content = (
      <>
        <section>
          <h3 className="mb-1.5 text-[15px] font-bold">{T.panel.segmentAlerts(segAlerts.length)}</h3>
          {segAlerts.length === 0 ? (
            <p className="text-[15px] text-muted">{T.panel.noSegmentAlerts}</p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {segAlerts.map((x) => (
                <li key={x.key}>
                  <AlertLink a={x} onClick={() => onSelectAlert(x)} />
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="flex flex-col gap-2">
          <h3 className="text-[15px] font-bold">{T.panel.segmentProjects(list.length)}</h3>
          {list.length === 0 ? <p className="text-[15px] text-muted">{T.panel.noSegmentProjects}</p> : list.map((p) => <ProjectMini key={p.project_id} p={p} onSelect={() => onSelectProject(p)} />)}
        </section>
      </>
    );
  }

  return (
    <aside
      aria-labelledby="detail-title"
      data-testid="detail-panel"
      data-closing={closing || undefined}
      className="detail-panel pointer-events-auto flex max-h-full w-full flex-col overflow-hidden rounded-[var(--radius-xl)] border border-line bg-surface text-body shadow-lg max-lg:rounded-b-none max-lg:border-b-0"
    >
      {/* Bottom sheet handle on mobile */}
      <span aria-hidden className="mx-auto mt-2 block h-1.5 w-11 shrink-0 rounded-full bg-line-strong lg:hidden" />
      <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4 max-lg:pt-2">
        <div key={contentKey} className="detail-swap flex min-w-0 items-start gap-3">
          {headIcon}
          <div className="min-w-0">
          <h2 ref={titleRef} id="detail-title" tabIndex={-1} className="font-heading text-[22px] leading-[1.35] font-bold [overflow-wrap:anywhere] [text-wrap:balance] outline-none lg:text-[24px]">
            {title}
          </h2>
          {badges}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={T.panel.close}
          title={T.panel.closeEsc}
          className="inline-flex size-10 shrink-0 items-center justify-center rounded-[var(--radius-md)] border border-line bg-surface text-ink transition-[background-color,transform] duration-150 hover:bg-paper active:scale-95"
        >
          <X aria-hidden className="size-5" />
        </button>
      </div>
      <div key={contentKey} className="detail-sections detail-swap flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-5 py-4">
        {content}
      </div>
      {actions ? (
        <div data-testid="detail-actions" className="flex shrink-0 flex-wrap gap-2 border-t border-line bg-paper/70 px-5 py-3">
          {actions}
        </div>
      ) : null}
    </aside>
  );
}
