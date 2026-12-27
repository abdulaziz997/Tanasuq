import { Check, ChevronDown, ChevronLeft, CircleAlert, CircleHelp, FolderKanban, Layers, Map as MapIcon, Plus, TriangleAlert, X } from 'lucide-react';
import { Component, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { dayOf, fromDayNumber, toDayNumber } from '../../../shared/dates';
import type { AlertView, VisibleProject } from '../../../shared/types';
import { api } from '../api';
import { MapDetailPanel, type Selection } from '../components/MapDetailPanel';
import { MapTimeline, monthBounds } from '../components/MapTimeline';
import { OptionsPanel } from '../components/OptionsPanel';
import { LINE_COLORS, type FitPadding, type MapPhase, type SegmentSummary } from '../components/SegmentMap';
import { Dialog, Ltr, Notice, ReviewBadge, StatusBadge } from '../components/ui';
import { useLoad } from '../hooks';
import { useBoolPref } from '../prefs';
import { clearQuery, href, navigate, replaceQuery, useQueryState, useRoute } from '../router';
import { useSession } from '../session';
import { isRtl, T } from '../i18n';

const SegmentMap = lazy(() => import('../components/SegmentMap'));

const DESKTOP = '(min-width: 1024px)';
function subscribeDesktop(cb: () => void) {
  const mq = window.matchMedia?.(DESKTOP);
  mq?.addEventListener('change', cb);
  return () => mq?.removeEventListener('change', cb);
}
const isDesktopNow = () => window.matchMedia?.(DESKTOP).matches ?? true;
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/** Details panel width on desktop (between 400 and 440) */
const PANEL_W = 420;

/** Map padding (LTR): the left side holds the floating details panel; on desktop the indicator column is outside the map frame */
function fitPaddingFor(desktop: boolean, detail: boolean, rtl: boolean): FitPadding {
  const p = fitPaddingRtl(desktop, detail);
  // In English the sides are swapped: the right layer moves left and the details panel moves right
  return rtl ? p : { topLeft: [p.bottomRight[0], p.topLeft[1]], bottomRight: [p.topLeft[0], p.bottomRight[1]] };
}

function fitPaddingRtl(desktop: boolean, detail: boolean): FitPadding {
  // The bottom leaves room for the timeline, and the right for the zoom buttons
  if (desktop) return { topLeft: [detail ? PANEL_W + 64 : 80, 72], bottomRight: [400, 140] };
  const h = window.innerHeight || 800;
  return detail ? { topLeft: [24, 32], bottomRight: [24, Math.round(h * 0.64) + 64] } : { topLeft: [24, 170], bottomRight: [24, 150] };
}

/** Display period: a day or a month (from/to in ISO format) */
interface Period {
  from: string;
  to: string;
}
const overlaps = (p: { start_date: string; end_date: string }, per: Period) => p.start_date <= per.to && p.end_date >= per.from;
const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Indicator card filters: bound to the URL (?filter=) and applied to both the map and the list */
type MapFilter = 'high' | 'coordination' | 'affected';
const filterLabel = (f: MapFilter) => ({ high: T.dash.fHigh, coordination: T.dash.fCoord, affected: T.dash.fAffected })[f];
const isFilter = (v: string): v is MapFilter => v === 'high' || v === 'coordination' || v === 'affected';
const matchesFilter = (a: AlertView, f: MapFilter | null) => !f || f === 'affected' || (f === 'high' ? a.priority === 'high' : a.rule === 'COORDINATION');

class MapBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? <p className="p-6 text-on-canvas-muted">{T.dash.mapFailed}</p> : this.props.children;
  }
}

/** Phase of the segment's works in the reference period (selected or today): ongoing or planned */
function phaseOf(all: VisibleProject[], per: Period): MapPhase {
  if (all.some((p) => overlaps(p, per))) return 'active';
  return all.some((p) => p.start_date > per.to) ? 'planned' : 'none';
}

function summarize(
  segments: { road_segment_id: string }[],
  projects: VisibleProject[],
  allProjects: VisibleProject[],
  alerts: AlertView[],
  dated: boolean,
  per: Period,
  focusSegs: Set<string> | null,
) {
  return segments.map((segment) => {
    const id = segment.road_segment_id;
    const mine = alerts.filter((a) => a.road_segment_id === id);
    const projectCount = projects.filter((p) => p.road_segment_id === id).length;
    return {
      segment,
      projectCount,
      alertCount: mine.length,
      status: mine.some((a) => a.priority === 'high') ? 'high' : mine.length ? 'medium' : dated && projectCount === 0 ? 'idle' : 'clear',
      phase: phaseOf(
        allProjects.filter((p) => p.road_segment_id === id),
        per,
      ),
      muted: focusSegs ? !focusSegs.has(id) : false,
    } as SegmentSummary;
  });
}

const kpiShell =
  'lift flex min-h-[54px] min-w-0 items-center gap-2.5 rounded-[var(--radius-md)] border px-3 py-2 text-start shadow-md active:scale-[0.98]';

/** Indicator card: either a link (projects) or a filter button with a clear active state */
function Kpi({
  id,
  label,
  value,
  Icon,
  tone,
  link,
  active = false,
  onToggle,
}: {
  /** Stable test ID that does not change with the language */
  id: string;
  label: string;
  value: number;
  Icon: typeof Layers;
  tone: string;
  link?: string;
  active?: boolean;
  onToggle?: () => void;
}) {
  // On mobile a compact row (icon, label, number) so it does not cover the map; on desktop a card with a large number
  const body = (
    <>
      <span className={`flex size-8 shrink-0 items-center justify-center rounded-lg ${active ? 'bg-accent text-white' : tone}`}>
        {active ? <Check aria-hidden className="size-4" strokeWidth={2.6} /> : <Icon aria-hidden className="size-4" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className={`line-clamp-2 block text-[13px] leading-tight font-medium lg:text-[14px] ${active ? 'text-action-strong' : 'text-muted'}`}>{label}</span>
        <span className="font-display mt-0.5 block text-[22px] leading-none font-bold text-ink lg:text-[24px]">{value}</span>
      </span>
    </>
  );
  if (link) {
    return (
      <a href={link} data-testid={`kpi-${id}`} title={T.dash.openProjects(label)} className={`${kpiShell} border-line bg-surface hover:border-line-strong`}>
        {body}
      </a>
    );
  }
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={active}
      data-testid={`kpi-${id}`}
      title={active ? T.dash.clearFilter(label) : T.dash.onlyFilter(label)}
      className={`${kpiShell} ${active ? 'border-accent bg-action-bg ring-2 ring-accent/40' : 'border-line bg-surface hover:border-line-strong'}`}
    >
      {body}
    </button>
  );
}

function LegendLine({ color, dashed = false, children }: { color: string; dashed?: boolean; children: ReactNode }) {
  return (
    <li className="flex items-center gap-2.5">
      <svg aria-hidden width="30" height="10" viewBox="0 0 30 10" className="shrink-0">
        <line x1="2" y1="5" x2="28" y2="5" stroke="#FFFAF0" strokeWidth="9" strokeLinecap={dashed ? 'butt' : 'round'} strokeDasharray={dashed ? '7 4' : undefined} />
        <line x1="2" y1="5" x2="28" y2="5" stroke={color} strokeWidth="5" strokeLinecap={dashed ? 'butt' : 'round'} strokeDasharray={dashed ? '7 4' : undefined} />
      </svg>
      {children}
    </li>
  );
}

/** Workspace: a light map with filterable indicators, a review list and a details panel, all linked through one state in the URL. */
export function DashboardPage() {
  const { isAdmin, user, dataVersion, bumpData } = useSession();
  const { params } = useRoute();
  const segmentId = params.get('segment');
  const alertKey = params.get('key');
  const projectId = params.get('project');
  const desktop = useSyncExternalStore(subscribeDesktop, isDesktopNow);
  // The user's list preference; on small screens it starts collapsed so it does not cover the map
  const [queuePref, setQueuePref] = useState(isDesktopNow);
  const [timelineCollapsed, setTimelineCollapsed] = useBoolPref('timeline-collapsed', () => !isDesktopNow());
  const [legendOpen, setLegendOpen] = useBoolPref('legend-open', () => (window.innerHeight || 900) >= 1000);
  const [options, setOptions] = useState<{
    projectId: string;
    alert?: AlertView;
  } | null>(null);
  const load = useLoad(() => Promise.all([api.dashboard(), api.segments(), api.projects(), api.alerts()]), dataVersion);
  const [dash, segments, projects, alerts] = load.data ?? [null, [], [], []];

  // Indicator card filter
  const [filterParam] = useQueryState('filter');
  const filter: MapFilter | null = isFilter(filterParam) ? filterParam : null;
  const toggleFilter = useCallback((f: MapFilter) => replaceQuery({ filter: filter === f ? null : f }), [filter]);

  // Timeline: a day (?date=) or a month (?month=) shows only the projects active in it and their alerts
  const [dateParam] = useQueryState('date');
  const [monthParam] = useQueryState('month');
  const range = useMemo(() => {
    if (!projects.length) return null;
    let min = Infinity;
    let max = -Infinity;
    for (const p of projects) {
      min = Math.min(min, dayOf(p.start_date));
      max = Math.max(max, dayOf(p.end_date));
    }
    return { min, max };
  }, [projects]);
  const rawDay = dateParam ? toDayNumber(dateParam) : null;
  const day = range && rawDay !== null ? Math.min(range.max, Math.max(range.min, rawDay)) : null;
  const iso = day === null ? null : fromDayNumber(day);
  const month = !iso && /^\d{4}-\d{2}$/.test(monthParam) ? monthParam : null;
  const period = useMemo<Period | null>(() => {
    if (iso) return { from: iso, to: iso };
    if (month) {
      const b = monthBounds(month);
      return { from: fromDayNumber(b.start), to: fromDayNumber(b.end) };
    }
    return null;
  }, [iso, month]);
  const activeProjects = useMemo(() => (period ? projects.filter((p) => overlaps(p, period)) : projects), [projects, period]);
  const activeAlerts = useMemo(() => (period ? alerts.filter((a) => a.projects.some((p) => overlaps(p, period))) : alerts), [alerts, period]);
  const shownAlerts = useMemo(() => activeAlerts.filter((a) => matchesFilter(a, filter)), [activeAlerts, filter]);
  // Filter segments: those of the matching alerts, or of the affected projects
  const filterSegs = useMemo(() => {
    if (!filter) return null;
    if (filter !== 'affected') return new Set(shownAlerts.map((a) => a.road_segment_id));
    const ids = new Set(activeAlerts.flatMap((a) => a.project_ids));
    return new Set(projects.filter((p) => ids.has(p.project_id)).map((p) => p.road_segment_id));
  }, [filter, shownAlerts, activeAlerts, projects]);
  const refPeriod = useMemo(() => period ?? { from: todayIso(), to: todayIso() }, [period]);
  const summaries = useMemo(
    () => summarize(segments, activeProjects, projects, shownAlerts, period !== null, refPeriod, filterSegs),
    [segments, activeProjects, projects, shownAlerts, period, refPeriod, filterSegs],
  );
  const setDay = useCallback((d: number | null) => replaceQuery({ date: d === null ? null : fromDayNumber(d), month: null }), []);
  const setMonth = useCallback((m: string | null) => replaceQuery({ month: m, date: null }), []);

  const selection: Selection | null = useMemo(() => {
    if (alertKey) {
      const a = alerts.find((x) => x.key === alertKey);
      if (a) return { kind: 'alert', alert: a };
    }
    if (projectId) {
      const p = projects.find((x) => x.project_id === projectId);
      if (p) return { kind: 'project', project: p };
    }
    if (segmentId) {
      const s = segments.find((x) => x.road_segment_id === segmentId);
      if (s) return { kind: 'segment', segment: s };
    }
    return null;
  }, [alertKey, projectId, segmentId, alerts, projects, segments]);

  const selId = selection ? `${selection.kind}-${alertKey ?? projectId ?? segmentId}` : null;
  const [peekFor, setPeekFor] = useState<string | null>(null);
  // On mobile the list collapses when details open (the panel covers the screen); on desktop it stays as the user left it
  const queueOpen = selId && !desktop ? peekFor === selId : queuePref;
  const toggleQueue = () => {
    if (selId && !desktop) setPeekFor(queueOpen ? null : selId);
    else setQueuePref(!queueOpen);
  };
  const hasDetail = selId !== null;
  const rtl = isRtl();
  const fitPadding = useMemo(() => fitPaddingFor(desktop, hasDetail, rtl), [desktop, hasDetail, rtl]);
  const fitIds = useMemo(() => (filterSegs && !hasDetail ? [...filterSegs] : null), [filterSegs, hasDetail]);

  const highlighted = selection?.kind === 'project' ? selection.project.road_segment_id : null;
  const selectedSegment = selection?.kind === 'alert' ? selection.alert.road_segment_id : selection?.kind === 'segment' ? selection.segment.road_segment_id : null;
  const focusSegment = selectedSegment ?? highlighted;

  // Selection keeps the period and filter; if the item is not active in the period, the timeline moves to its first active day
  const keepView = useCallback(
    (dates: { start_date: string; end_date: string }[]) => {
      const f = filter ? { filter } : {};
      if (!period) return f;
      if (dates.some((d) => overlaps(d, period))) return { ...f, ...(iso ? { date: iso } : { month }) };
      return { ...f, date: dates.map((d) => d.start_date).sort()[0]! };
    },
    [period, iso, month, filter],
  );
  const selectAlert = useCallback((a: AlertView) => navigate('/', { key: a.key, segment: a.road_segment_id, ...keepView(a.projects) }), [keepView]);
  const selectProject = useCallback((p: VisibleProject) => navigate('/', { project: p.project_id, segment: p.road_segment_id, ...keepView([p]) }), [keepView]);
  const selectSegment = useCallback(
    (id: string) => navigate('/', { segment: id, ...(filter ? { filter } : {}), ...(iso ? { date: iso } : month ? { month } : {}) }),
    [iso, month, filter],
  );
  const selectAlertKey = useCallback(
    (key: string, seg: string) => {
      const a = alerts.find((x) => x.key === key);
      navigate('/', { key, segment: seg, ...(a ? keepView(a.projects) : {}) });
    },
    [alerts, keepView],
  );

  // Close the panel with a short exit animation, then clear the selection from the URL; the map returns to its normal state
  const selIdRef = useRef(selId);
  useEffect(() => {
    selIdRef.current = selId;
  }, [selId]);
  const [closingId, setClosingId] = useState<string | null>(null);
  const close = useCallback(() => {
    const id = selIdRef.current;
    if (!id) return;
    const panel = document.querySelector('[data-testid="detail-panel"]');
    const hadFocus = Boolean(panel?.contains(document.activeElement));
    const key = new URLSearchParams(window.location.hash.split('?')[1] ?? '').get('key');
    const finish = () => {
      if (selIdRef.current === id) clearQuery(['segment', 'key', 'project']);
      setClosingId(null);
      // Return focus to the alert card in the list (or the page title) for keyboard users
      if (hadFocus) {
        const card = key ? document.querySelector<HTMLElement>(`[data-queue-key="${CSS.escape(key)}"]`) : null;
        (card ?? document.querySelector<HTMLElement>('#map-title'))?.focus({ preventScroll: true });
      }
    };
    if (reducedMotion()) return finish();
    setClosingId(id);
    window.setTimeout(finish, 200);
  }, []);
  const closing = closingId !== null && closingId === selId;

  // Esc closes the panel (unless another dialog is open, which handles it)
  useEffect(() => {
    if (!selId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selId, close]);

  // Keep the selected card visible inside the scrolling list
  useEffect(() => {
    if (!alertKey) return;
    document.querySelector(`[data-queue-key="${CSS.escape(alertKey)}"]`)?.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
  }, [alertKey, queueOpen]);

  if (load.error && !load.data) {
    return (
      <div className="p-6">
        <Notice kind="error">{load.error}</Notice>
      </div>
    );
  }

  const queue = dash ? dash.review_queue.filter((a) => matchesFilter(a, filter)) : [];

  return (
    <div className="relative h-[calc(100dvh-4rem)] overflow-hidden bg-canvas" data-testid="map-workspace" data-filter={filter ?? ''}>
      <h1 id="map-title" tabIndex={-1} className="sr-only">
        {T.shell.navMap}
      </h1>
      {/* Bottom layer: the map fills the whole area below the top bar; everything else floats above it */}
      <div className="absolute inset-0 overflow-hidden" data-panel={hasDetail && desktop ? 'true' : 'false'}>
        {load.data ? (
          <MapBoundary>
            <Suspense fallback={<div className="skeleton h-full !rounded-none" aria-hidden />}>
              <SegmentMap
                workspace
                zoomPosition={rtl ? (desktop ? 'topleft' : 'bottomleft') : desktop ? 'topright' : 'bottomright'}
                attributionPosition={rtl ? 'bottomleft' : 'bottomright'}
                className="h-[calc(100dvh-4rem)]"
                summaries={summaries}
                alerts={shownAlerts}
                selected={selectedSegment}
                selectedKey={alertKey}
                highlighted={highlighted}
                onSelect={selectSegment}
                onSelectAlert={selectAlertKey}
                fitPadding={fitPadding}
                fitIds={fitIds}
                onBackgroundClick={close}
              />
            </Suspense>
          </MapBoundary>
        ) : (
          <div role="status" aria-label={T.dash.loadingMap} className="skeleton h-full !rounded-none" />
        )}
      </div>

      {/* Floating layer to the right of the map: indicators, review list, then map legend. The wrapper does not capture the mouse,
          so the map can still be dragged and zoomed in the gaps between cards */}
      <div
        data-testid="map-overlay"
        className="pointer-events-none absolute inset-y-0 start-0 z-[600] flex w-full max-w-[360px] flex-col gap-3 p-3 pb-20 lg:w-[364px] lg:max-w-none lg:p-4 lg:pb-4"
      >
        {selId && !desktop ? null : (
          <section aria-labelledby="board-title" className="shrink-0">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h2
                id="board-title"
                data-user-text
                title={isAdmin ? T.dash.boardAll : T.dash.boardAgency(user.agency_name ?? '')}
                className="pointer-events-auto flex min-w-0 items-center gap-1.5 truncate rounded-full border border-line bg-surface/95 px-3 py-1.5 text-[14px] font-bold text-ink shadow-md backdrop-blur"
              >
                <MapIcon aria-hidden className="size-4 shrink-0 text-accent" />
                {isAdmin ? T.dash.boardAll : T.dash.boardAgency(user.agency_name ?? '')}
              </h2>
              <a
                href={href('/projects', { new: '1' })}
                className="pointer-events-auto inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-[var(--radius-md)] bg-action px-3 text-[14px] font-semibold text-white shadow-md transition-transform duration-150 hover:bg-action-strong active:scale-[0.97]"
              >
                <Plus aria-hidden className="size-4" />
                {T.common.addProject}
              </a>
            </div>
            {dash ? (
              <div className="pointer-events-auto grid grid-cols-2 gap-2" role="group" aria-label={T.dash.kpiGroup}>
                <Kpi id="projects" label={isAdmin ? T.dash.kpiProjects : T.dash.kpiMyProjects} value={dash.projects} Icon={FolderKanban} tone="bg-paper text-ink" link={href('/projects')} />
                <Kpi id="high" label={T.dash.kpiHigh} value={dash.high_alerts} Icon={TriangleAlert} tone="bg-high-bg text-high" active={filter === 'high'} onToggle={() => toggleFilter('high')} />
                <Kpi id="coordination" label={T.dash.kpiCoord} value={dash.coordination} Icon={CircleAlert} tone="bg-medium-bg text-medium" active={filter === 'coordination'} onToggle={() => toggleFilter('coordination')} />
                <Kpi id="affected" label={T.dash.kpiAffected} value={dash.affected_projects} Icon={Layers} tone="bg-action-bg text-action-strong" active={filter === 'affected'} onToggle={() => toggleFilter('affected')} />
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2" role="status" aria-label={T.dash.loadingKpis}>
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="skeleton h-[54px]" />
                ))}
              </div>
            )}
            <div aria-live="polite">
              {filter ? (
                <p className="pointer-events-auto mt-2 flex items-center justify-between gap-2 rounded-[var(--radius-md)] border border-accent/40 bg-surface px-3 py-1.5 text-[14px] text-body shadow-md" data-testid="map-filter">
                  <span className="min-w-0 truncate">
                    {T.dash.showingOnMap} <strong className="text-ink">{filterLabel(filter)}</strong>
                  </span>
                  <button type="button" onClick={() => replaceQuery({ filter: null })} className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 font-semibold text-action-strong hover:bg-action-bg">
                    <X aria-hidden className="size-3.5" />
                    {T.common.cancel}
                  </button>
                </p>
              ) : null}
            </div>
            {dash && !filter && (dash.violations.length || dash.data_gaps) ? (
              <a href={href('/alerts')} className="pointer-events-auto mt-2 flex items-center gap-2 rounded-[var(--radius-md)] border border-medium-line/40 bg-medium-bg px-3 py-2 text-[14px] text-medium shadow-md hover:border-medium-line">
                <CircleHelp aria-hidden className="size-4 shrink-0" />
                {dash.violations.length ? T.dash.violations(dash.violations.length) : ''}
                {dash.data_gaps ? T.dash.dataGaps(dash.data_gaps) : ''}
              </a>
            ) : null}
          </section>
        )}

        {dash ? (
          <section
            aria-labelledby="queue-title"
            data-testid="review-queue-card"
            data-open={queueOpen}
            className={`pointer-events-auto flex min-h-0 shrink flex-col overflow-hidden border border-line bg-surface/97 text-body shadow-lg backdrop-blur transition-[border-radius] duration-200 ${queueOpen ? 'mt-1 rounded-[var(--radius-xl)]' : 'mt-1 self-start rounded-full'}`}
          >
            <button
              type="button"
              onClick={toggleQueue}
              aria-expanded={queueOpen}
              aria-controls="review-queue-list"
              aria-label={queueOpen ? T.dash.queueCollapse : T.dash.queueExpand(queue.length)}
              className={`flex min-h-11 shrink-0 items-center justify-between gap-2 text-start transition-colors duration-150 hover:bg-surface-hover ${queueOpen ? 'border-b border-line-soft px-4 py-3' : 'px-4 py-2'}`}
            >
              <h2 id="queue-title" className={`flex items-center gap-2 font-bold ${queueOpen ? 'text-[17px] lg:text-[19px]' : 'text-[15px]'}`}>
                {T.dash.queueTitle}
                <span className="inline-flex min-w-7 items-center justify-center rounded-full bg-action px-2 text-[14px] leading-6 text-white">{queue.length}</span>
              </h2>
              <ChevronDown aria-hidden className={`size-4 text-muted transition-transform duration-200 ${queueOpen ? 'rotate-180' : ''}`} />
            </button>
            {/* Smooth collapse/expand by animating grid rows; collapsed content is out of the focus order */}
            <div
              id="review-queue-list"
              inert={!queueOpen}
              className={`grid min-h-0 transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none ${queueOpen ? 'grid-rows-[minmax(0,1fr)]' : 'grid-rows-[0fr]'}`}
            >
              <div className="flex min-h-0 flex-col overflow-hidden">
                {queue.length === 0 ? (
                  <p className="px-4 py-3 text-[14px] text-muted">{filter ? T.dash.noneFiltered(filterLabel(filter)) : T.dash.noneQueued}</p>
                ) : (
                  // Three cards at most, then internal scrolling
                  <ul className="flex max-h-[346px] min-h-0 scroll-py-3 flex-col gap-2 overflow-y-auto overscroll-contain p-3" data-testid="review-queue">
                    {queue.map((a) => {
                      const on = a.key === alertKey;
                      const related = !on && focusSegment === a.road_segment_id;
                      const high = a.priority === 'high';
                      return (
                        <li key={a.key} className="shrink-0">
                          <button
                            type="button"
                            data-queue-key={a.key}
                            onClick={() => selectAlert(a)}
                            aria-pressed={on}
                            className={`flex w-full items-center gap-3 rounded-[var(--radius-md)] border px-3 py-2.5 text-start transition-[border-color,background-color,box-shadow,transform] duration-150 active:scale-[0.985] ${
                              on
                                ? 'border-accent bg-action-bg shadow-[0_0_0_2px_rgb(200_90_36/0.4)]'
                                : related
                                  ? 'border-accent/60 bg-surface-hover'
                                  : high
                                    ? 'border-high-line/25 bg-high-bg/45 hover:border-high-line/60 hover:shadow-md'
                                    : 'border-line hover:border-line-strong hover:bg-surface-hover hover:shadow-md'
                            }`}
                          >
                            <span className={`flex size-9 shrink-0 items-center justify-center rounded-lg ${high ? 'bg-high-line text-white' : 'bg-medium-line text-white'}`}>
                              {high ? <TriangleAlert aria-hidden className="size-[18px]" /> : <CircleAlert aria-hidden className="size-[18px]" />}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="line-clamp-2 block text-[15px] leading-snug font-semibold text-ink" title={a.title}>
                                {a.title}
                              </span>
                              <span className="mt-0.5 block truncate text-[14px] text-muted" data-user-text title={a.segment_name}>
                                <bdi>{a.segment_name}</bdi> — <Ltr>{a.project_ids.join(' / ')}</Ltr>
                              </span>
                              <span className="mt-1 flex flex-wrap items-center gap-1.5">
                                <StatusBadge status={a.priority} />
                                <ReviewBadge status={a.review_status} />
                              </span>
                            </span>
                            <ChevronLeft aria-hidden className={`size-4 shrink-0 transition-transform duration-150 ltr:-scale-x-100 ${on ? 'text-accent' : 'text-subtle'}`} />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          </section>
        ) : (
          <div className="skeleton h-40 shrink-0 lg:h-64" aria-hidden />
        )}

        {/* Map legend: collapsible; color combined with line style and icon, not color alone */}
        <section aria-labelledby="legend-title" className={`pointer-events-auto mt-auto hidden shrink-0 overflow-hidden border border-line bg-surface/97 shadow-lg backdrop-blur transition-[border-radius] duration-200 max-lg:mb-16 sm:block ${legendOpen ? 'rounded-[var(--radius-xl)]' : 'self-start rounded-full'}`}>
          <button
            type="button"
            onClick={() => setLegendOpen(!legendOpen)}
            aria-expanded={legendOpen}
            aria-controls="legend-body"
            className={`flex min-h-10 items-center justify-between gap-3 px-4 py-2 text-start hover:bg-surface-hover ${legendOpen ? 'w-full' : ''}`}
          >
            <h2 id="legend-title" className="text-[15px] font-bold">
              {T.dash.legendTitle}
            </h2>
            <ChevronDown aria-hidden className={`size-4 text-muted transition-transform duration-200 ${legendOpen ? 'rotate-180' : ''}`} />
          </button>
          <div id="legend-body" inert={!legendOpen} className={`grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none ${legendOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}>
            <div className="overflow-hidden">
              <ul aria-label={T.dash.legendColors} className="grid grid-cols-2 gap-x-3 gap-y-1.5 px-4 pb-3 text-[14px] text-body">
                <LegendLine color={LINE_COLORS.high}>{T.dash.legHigh}</LegendLine>
                <LegendLine color={LINE_COLORS.medium}>{T.dash.legCoord}</LegendLine>
                <LegendLine color={LINE_COLORS.clear}>{T.dash.legClear}</LegendLine>
                {period ? <LegendLine color={LINE_COLORS.idle}>{T.dash.legIdle}</LegendLine> : null}
                <LegendLine color="#5E4B3C">{T.dash.legActive}</LegendLine>
                <LegendLine color="#5E4B3C" dashed>
                  {T.dash.legPlanned}
                </LegendLine>
                <li className="col-span-2 text-[13px] text-muted">{T.dash.legNote}</li>
              </ul>
            </div>
          </div>
        </section>
      </div>

      {/* Details panel: cream, floating over the map from the left on desktop, and a bottom sheet on mobile */}
      {selection ? (
        <div
          className="pointer-events-none absolute inset-x-0 bottom-14 z-[1010] flex h-[64dvh] items-end px-2 lg:inset-x-auto lg:end-4 lg:top-4 lg:bottom-7 lg:h-auto lg:items-start lg:px-0"
          style={desktop ? { width: PANEL_W } : undefined}
        >
          {/* The panel stays open when another alert is selected; only its content changes */}
          <MapDetailPanel
            selection={selection}
            closing={closing}
            projects={projects}
            alerts={alerts}
            segments={segments}
            onClose={close}
            onSelectAlert={selectAlert}
            onSelectProject={selectProject}
            onTrySolution={(pid, alert) => setOptions({ projectId: pid, ...(alert ? { alert } : {}) })}
          />
        </div>
      ) : null}

      {/* Timeline: at the bottom of the map between the right layer and the details panel; hidden on mobile when details are open */}
      {range && !(selId && !desktop) ? (
        <div
          className={`pointer-events-none absolute inset-x-3 bottom-[68px] z-[650] flex justify-center transition-[inset] duration-200 ease-out motion-reduce:transition-none lg:start-[380px] lg:bottom-7 ${
            selId ? 'max-xl:hidden lg:end-[452px]' : 'lg:end-4'
          }`}
        >
          <div className={`flex w-full ${timelineCollapsed ? 'max-w-[560px]' : ''}`}>
            <MapTimeline
              minDay={range.min}
              maxDay={range.max}
              value={day}
              month={month}
              onChange={setDay}
              onMonth={setMonth}
              activeProjects={activeProjects.length}
              activeAlerts={shownAlerts.length}
              periods={projects}
              collapsed={timelineCollapsed}
              onCollapsedChange={setTimelineCollapsed}
            />
          </div>
        </div>
      ) : null}

      <Dialog
        drawer
        open={options !== null}
        onClose={() => {
          setOptions(null);
          bumpData();
        }}
        title={T.common.trySolution}
        description={T.common.tryDrawerDesc}
      >
        {options ? <OptionsPanel projects={projects} initialProjectId={options.projectId} {...(options.alert ? { alert: options.alert } : {})} /> : null}
      </Dialog>
    </div>
  );
}

