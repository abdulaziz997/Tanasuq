import { CircleHelp, Download } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { REVIEW_LABELS, RULE_LABELS, RULE_ORDER, type AlertView } from '../../../shared/types';
import { api, downloadCsv, errorText } from '../api';
import { AlertDetail, AlertRow, type AlertActions } from '../components/AlertCard';
import { OptionsPanel } from '../components/OptionsPanel';
import { BidiText, Button, Dialog, EmptyState, FilterSelect, inputClass, LoadingBlock, Ltr, Notice, PageHeader } from '../components/ui';

const AssistantPanel = lazy(() =>
  import('../components/AssistantPanel').then((m) => ({
    default: m.AssistantPanel,
  })),
);
import { useLoad, useMediaQuery } from '../hooks';
import { clearQuery, href, useQueryState, useRoute } from '../router';
import { useSession } from '../session';
import { T } from '../i18n';

function AlertsSkeleton() {
  return (
    <div role="status" aria-label={T.alerts.loading} className="flex flex-col gap-3">
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex h-28 flex-col justify-center gap-2.5 rounded-[var(--radius-lg)] border border-line bg-surface px-5"><span className="skeleton h-4 w-24" /><span className="skeleton h-5 w-3/4" /><span className="skeleton h-3.5 w-1/2" /></div>
      ))}
    </div>
  );
}

export function AlertsPage() {
  const { isAdmin, dataVersion, flash, bumpData } = useSession();
  const { params } = useRoute();
  const focusKey = params.get('key');
  const [, setKey] = useQueryState('key');
  const desktop = useMediaQuery('(min-width: 1024px)');
  const load = useLoad(() => Promise.all([api.alerts(), api.projects(), api.segments(), api.dataGaps()]), dataVersion);
  const [overrides, setOverrides] = useState<{
    v: number;
    m: Record<string, AlertView>;
  }>({ v: dataVersion, m: {} });
  const [rule, setRule] = useQueryState('rule');
  const [status, setStatus] = useQueryState('status');
  const [segment, setSegment] = useQueryState('segment');
  const [project] = useQueryState('project');
  const [query, setQuery] = useQueryState('q');
  const [drawer, setDrawer] = useState<{ kind: 'options'; projectId: string; alert: AlertView } | { kind: 'assistant'; alert: AlertView } | null>(null);

  const [list, projects, segments, gaps] = load.data ?? [[], [], [], []];
  const merged = useMemo(() => list.map((a) => (overrides.v === dataVersion ? overrides.m[a.key] : undefined) ?? a), [list, overrides, dataVersion]);
  const q = query.trim().toLowerCase();
  const visible = merged.filter(
    (a) =>
      (!rule || a.rule === rule) &&
      (!status || a.review_status === status) &&
      (!segment || a.road_segment_id === segment) &&
      (!project || a.project_ids.includes(project)) &&
      (!q || `${a.title} ${a.project_ids.join(' ')} ${a.projects.map((p) => `${p.project_name} ${p.agency}`).join(' ')}`.toLowerCase().includes(q)),
  );
  const filtered = Boolean(rule || status || segment || project || q);
  // On large screens an alert is always displayed (the first if none is selected) instead of an empty area
  const selectedKey = visible.some((a) => a.key === focusKey) ? focusKey : desktop ? (visible[0]?.key ?? null) : null;
  const selected = visible.find((a) => a.key === selectedKey) ?? null;
  const onSelect = useCallback((key: string) => setKey(!desktop && key === focusKey ? '' : key), [desktop, focusKey, setKey]);

  useEffect(() => {
    if (!focusKey || !load.data) return;
    document.getElementById(`alert-${focusKey}`)?.scrollIntoView({ block: 'nearest' });
  }, [focusKey, load.data]);

  const actions = useMemo<AlertActions>(
    () => ({
      onTrySolution: (projectId, alert) => setDrawer({ kind: 'options', projectId, alert }),
      onAsk: (alert) => setDrawer({ kind: 'assistant', alert }),
      onChanged: (a) =>
        setOverrides((o) => ({
          v: dataVersion,
          m: { ...(o.v === dataVersion ? o.m : {}), [a.key]: a },
        })),
    }),
    [dataVersion],
  );

  const closeDrawer = useCallback(() => {
    setDrawer(null);
    bumpData();
  }, [bumpData]);

  const high = merged.filter((a) => a.priority === 'high').length;
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={isAdmin ? T.alerts.title : T.alerts.myTitle}
        description={
          isAdmin
            ? T.alerts.descAdmin(merged.length, high)
            : T.alerts.descAgency(merged.length, high)
        }
        actions={
          <Button onClick={() => void downloadCsv('/api/conflicts/export.csv', 'tanaseq-conflicts.csv').catch((e: unknown) => flash({ kind: 'error', text: errorText(e) }))}>
            <Download aria-hidden className="size-4" />
            {T.alerts.csv}
          </Button>
        }
      />

      {gaps.length ? (
        <Notice kind="warning">
          <p className="flex items-center gap-1.5 font-semibold">
            <CircleHelp aria-hidden className="size-4" />
            {T.alerts.gaps(gaps.length)}
          </p>
          <ul className="mt-1 list-disc ps-5">
            {gaps.map((g) => (
              <li key={g.key}>
                <BidiText text={g.message} />{' '}
                {g.missing.map((id) => (
                  <a key={id} className="font-semibold underline" href={href('/projects/view', { id })}>
                    {T.alerts.specify} <Ltr>{id}</Ltr>
                  </a>
                ))}
              </li>
            ))}
          </ul>
        </Notice>
      ) : null}

      <div className="no-print grid grid-cols-2 gap-3 rounded-[var(--radius-xl)] border border-line bg-surface p-4 shadow-sm md:p-5 lg:grid-cols-4">
        <label className="col-span-2 flex min-w-0 flex-col gap-1.5 text-[14px] font-semibold text-ink lg:col-span-1">
          {T.common.search}
          <input className={`${inputClass} font-normal`} type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={T.alerts.searchPh} />
        </label>
        <FilterSelect label={T.common.type} value={rule} onChange={setRule} options={RULE_ORDER.map((r) => [r, RULE_LABELS[r]])} />
        <FilterSelect
          label={T.common.reviewStatus}
          value={status}
          onChange={setStatus}
          options={[
            ['new', REVIEW_LABELS.new],
            ['in_review', REVIEW_LABELS.in_review],
            ['coordinated', REVIEW_LABELS.coordinated],
          ]}
        />
        <FilterSelect label={T.common.segment} value={segment} onChange={setSegment} options={segments.map((s) => [s.road_segment_id, s.segment_name])} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[15px] text-on-canvas-muted">
        <p aria-live="polite">
          {T.alerts.showing(visible.length, merged.length)}
          {project ? (
            <>
              {' '}
              {T.alerts.forProject} <Ltr className="font-semibold text-on-canvas">{project}</Ltr>
            </>
          ) : null}
          {visible.length < merged.length ? T.alerts.hiddenByFilters : '.'}
        </p>
        {filtered ? (
          <Button size="sm" variant="ghost" onClick={() => clearQuery(['rule', 'status', 'segment', 'project', 'q', 'key'])}>
            {T.common.clearFilters}
          </Button>
        ) : null}
      </div>

      {load.error ? <Notice kind="error">{load.error}</Notice> : null}
      {!load.data && !load.error ? (
        <AlertsSkeleton />
      ) : merged.length === 0 ? (
        <EmptyState title={T.alerts.none}>{T.alerts.noneBody}</EmptyState>
      ) : visible.length === 0 ? (
        <EmptyState title={T.alerts.noneFiltered}>{T.alerts.noneFilteredBody}</EmptyState>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <div className="flex flex-col gap-2" aria-label={T.alerts.list} role="list">
            {visible.map((a) => (
              <div role="listitem" key={a.key}>
                <AlertRow alert={a} selected={a.key === selectedKey} onSelect={onSelect}>
                  {!desktop && a.key === selectedKey ? (
                    <div className="border-t border-line-soft px-4 pt-3 pb-4">
                      <AlertDetail alert={a} actions={actions} compact />
                    </div>
                  ) : null}
                </AlertRow>
              </div>
            ))}
          </div>
          {desktop && selected ? (
            <div className="sticky top-[88px] max-h-[calc(100dvh-108px)] overflow-y-auto overscroll-contain rounded-[var(--radius-xl)] border border-line bg-surface p-5 shadow-sm lg:p-6">
              <AlertDetail key={selected.key} alert={selected} actions={actions} />
            </div>
          ) : null}
        </div>
      )}

      <Dialog drawer open={drawer?.kind === 'options'} onClose={closeDrawer} title={T.common.trySolution} description={T.common.tryDrawerDesc}>
        {drawer?.kind === 'options' ? <OptionsPanel projects={projects} initialProjectId={drawer.projectId} alert={drawer.alert} /> : null}
      </Dialog>
      <Dialog drawer open={drawer?.kind === 'assistant'} onClose={closeDrawer} title={T.common.assistant} description={drawer?.kind === 'assistant' ? drawer.alert.title : undefined}>
        {drawer?.kind === 'assistant' ? (
          <Suspense fallback={<LoadingBlock />}>
            <AssistantPanel
              context={{
                alert_key: drawer.alert.key,
                project_id: drawer.alert.projects.at(-1)?.project_id ?? null,
              }}
            />
          </Suspense>
        ) : null}
      </Dialog>
    </div>
  );
}
