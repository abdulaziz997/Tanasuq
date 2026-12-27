import { Download, Eye, FileUp, FolderKanban, MapPinned, Pencil, Plus, RotateCcw, Trash2, Upload, X } from 'lucide-react';
import { useRef, useState, type ChangeEvent, type MouseEvent, type ReactNode } from 'react';
import { dayOf } from '../../../shared/dates';
import { CONSTRAINT_LABELS, EXCAVATION_LABELS, WORK_TYPE_LABELS, WORK_TYPES, type AlertView, type ImportRowError, type VisibleProject } from '../../../shared/types';
import { api, ApiRequestError, downloadCsv, errorText } from '../api';
import { ProjectForm } from '../components/ProjectForm';
import { Button, closeDialogFrom, Dialog, EmptyState, FilterSelect, inputClass, Ltr, Notice, PageHeader, SkeletonRows, StatusBadge } from '../components/ui';
import { useLoad, useMediaQuery } from '../hooks';
import { clearQuery, confirmLeave, href, navigate, useQueryState } from '../router';
import { useSession } from '../session';
import { T } from '../i18n';

const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

type Modal =
  { kind: 'form'; project: VisibleProject | null } | { kind: 'delete'; project: VisibleProject } | { kind: 'import-errors'; message: string; rows: ImportRowError[] } | { kind: 'reset' } | null;

function TableSkeleton() {
  return (
    <SkeletonRows label={T.projects.loading} />
  );
}

export function ProjectsPage() {
  const { isAdmin, user, dataVersion, bumpData, flash, ai } = useSession();
  const load = useLoad(() => Promise.all([api.projects(), api.segments(), api.agencies(), api.alerts()]), dataVersion);
  const [projects, segments, agencies, alerts] = load.data ?? [[], [], [], []];
  const [scopeParam, setScope] = useQueryState('scope');
  const scope = scopeParam || (isAdmin ? 'all' : 'mine');
  const [agency, setAgency] = useQueryState('agency');
  const [type, setType] = useQueryState('type');
  const [segment, setSegment] = useQueryState('segment');
  const [query, setQuery] = useQueryState('q');
  const [newParam] = useQueryState('new');
  const [selectedId, setSelected] = useQueryState('selected');
  const wide = useMediaQuery('(min-width: 1280px)');
  const [modal, setModal] = useState<Modal>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // The "Add project" link from the dashboard (?new=1) opens the form directly
  const formOpen = modal?.kind === 'form' || (newParam === '1' && Boolean(load.data));
  const formProject = modal?.kind === 'form' ? modal.project : null;
  const closeForm = () => {
    setModal(null);
    if (newParam) clearQuery(['new']);
  };

  const alertCounts = new Map<string, number>();
  for (const c of alerts) for (const id of c.project_ids) alertCounts.set(id, (alertCounts.get(id) ?? 0) + 1);
  const segmentNames = new Map(segments.map((s) => [s.road_segment_id, s.segment_name]));

  const q = query.trim().toLowerCase();
  const inScope = projects.filter((p) => scope === 'all' || p.editable);
  const visible = inScope.filter(
    (p) =>
      (!agency || String(p.agency_id) === agency) &&
      (!type || p.work_type === type) &&
      (!segment || p.road_segment_id === segment) &&
      (!q || `${p.project_id} ${p.project_name}`.toLowerCase().includes(q)),
  );
  const filtered = Boolean(agency || type || segment || q);
  const preview = projects.find((p) => p.project_id === selectedId) ?? null;
  const toggleRow = (id: string) => setSelected(id === selectedId ? '' : id);
  // Clicking anywhere in the row opens the preview, except links and buttons inside it
  const onRowClick = (e: MouseEvent<HTMLTableRowElement>, id: string) => {
    if ((e.target as HTMLElement).closest('a, button, input, select')) return;
    toggleRow(id);
  };
  // With the side preview open, action icons are hidden (available inside the preview) to keep the table readable
  const sidePreview = wide && preview !== null;
  const previewPanel = preview ? (
    <ProjectPreview
      p={preview}
      segmentName={segmentNames.get(preview.road_segment_id) ?? preview.road_segment_id}
      alerts={alerts.filter((a) => a.project_ids.includes(preview.project_id))}
      onClose={() => setSelected('')}
      onDelete={() => setModal({ kind: 'delete', project: preview })}
      onEdit={() => {
        if (!wide) setSelected('');
        setModal({ kind: 'form', project: preview });
      }}
    />
  ) : null;

  async function run(label: string, fn: () => Promise<void>) {
    if (busy) return;
    setBusy(label);
    try {
      await fn();
    } catch (err) {
      setModal(null);
      flash({ kind: 'error', text: errorText(err) });
    } finally {
      setBusy(null);
    }
  }

  async function handleImport(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || busy) return;
    if (file.size > MAX_IMPORT_BYTES) return flash({ kind: 'error', text: T.projects.tooBig });
    setBusy('import');
    try {
      const res = await api.importProjects(await file.text());
      bumpData();
      flash({
        kind: 'success',
        text: T.projects.imported(res.imported, file.name),
      });
    } catch (err) {
      if (err instanceof ApiRequestError && err.rows?.length)
        setModal({
          kind: 'import-errors',
          message: err.message,
          rows: err.rows,
        });
      else
        flash({
          kind: 'error',
          text: T.projects.rejected(errorText(err, T.projects.readFailed)),
        });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={isAdmin ? T.projects.title : T.projects.myTitle}
        description={isAdmin ? T.projects.descAdmin : T.projects.descAgency(user.agency_name ?? '')}
        actions={
          <>
            <Button variant="primary" onClick={() => setModal({ kind: 'form', project: null })}>
              <Plus aria-hidden className="size-4" />
              {T.common.addProject}
            </Button>
            <Button onClick={() => navigate('/projects/import-document')} title={ai.enabled ? undefined : T.projects.aiUnavailable}>
              <FileUp aria-hidden className="size-4" />
              {T.projects.fromDoc}
            </Button>
          </>
        }
      />

      <div className="no-print flex flex-col gap-3 rounded-[var(--radius-xl)] border border-line bg-surface p-4 shadow-sm md:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {!isAdmin ? (
            <div role="radiogroup" aria-label={T.projects.scope} className="inline-flex w-fit rounded-[var(--radius-md)] border border-line p-0.5">
              {(
                [
                  ['mine', T.projects.scopeMine],
                  ['all', T.projects.scopeAll],
                ] as const
              ).map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  role="radio"
                  aria-checked={scope === v}
                  onClick={() => setScope(v === (isAdmin ? 'all' : 'mine') ? '' : v)}
                  className="min-h-9 rounded-[10px] px-3 text-[14px] font-semibold text-muted transition-colors duration-150 aria-checked:bg-accent aria-checked:text-white"
                >
                  {label}
                </button>
              ))}
            </div>
          ) : (
            <span />
          )}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" busy={busy === 'import'} onClick={() => fileRef.current?.click()}>
              <Upload aria-hidden className="size-4" />
              {T.projects.importCsv}
            </Button>
            <input ref={fileRef} type="file" accept=".csv,text/csv" className="sr-only" tabIndex={-1} aria-label={T.projects.csvFile} onChange={handleImport} />
            <Button size="sm" busy={busy === 'export'} onClick={() => void run('export', () => downloadCsv('/api/projects/export.csv', 'tanaseq-projects.csv'))}>
              <Download aria-hidden className="size-4" />
              {T.projects.exportCsv}
            </Button>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <label className="col-span-2 flex min-w-0 flex-col gap-1.5 text-[14px] font-semibold text-ink lg:col-span-1">
            {T.projects.searchLabel}
            <input type="search" className={`${inputClass} font-normal`} value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          <FilterSelect label={T.common.agency} value={agency} onChange={setAgency} options={agencies.map((a) => [String(a.agency_id), a.name])} />
          <FilterSelect label={T.projects.projectType} value={type} onChange={setType} options={WORK_TYPES.map((t) => [t, WORK_TYPE_LABELS[t]])} />
          <FilterSelect label={T.common.segment} value={segment} onChange={setSegment} options={segments.map((s) => [s.road_segment_id, `${s.segment_name} (${s.road_segment_id})`])} />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-[14px] text-muted">
          <p aria-live="polite" data-testid="result-count">
            {T.projects.count(visible.length, inScope.length)}
          </p>
          {filtered ? (
            <Button size="sm" variant="ghost" onClick={() => clearQuery(['agency', 'type', 'segment', 'q'])}>
              {T.common.clearFilters}
            </Button>
          ) : null}
        </div>
      </div>

      {load.error ? <Notice kind="error">{load.error}</Notice> : null}
      {!load.data && !load.error ? (
        <TableSkeleton />
      ) : projects.length === 0 ? (
        <EmptyState title={T.projects.emptyTitle}>{T.projects.emptyBody}</EmptyState>
      ) : visible.length === 0 ? (
        <EmptyState title={T.projects.noMatch}>{T.projects.noMatchBody}</EmptyState>
      ) : (
        <div className={`grid items-start gap-4 ${wide && preview ? 'grid-cols-[minmax(0,1fr)_340px]' : ''}`}>
          <div className="relative max-h-[min(74dvh,880px)] overflow-auto overscroll-contain rounded-[var(--radius-xl)] border border-line bg-surface shadow-sm">
            <table className="data-table w-full min-w-[820px] text-[16px]" data-testid="projects-table">
              <caption className="sr-only">{T.projects.list}</caption>
              <thead className="text-[15px]">
                <tr>
                  {[T.projects.colId, T.common.project, T.common.agency, T.projects.colType, T.common.segment, T.projects.colPeriod, T.projects.colAlerts].map((h) => (
                    <th key={h} scope="col" className="px-3 py-3.5 text-start text-[15px] font-bold whitespace-nowrap first:ps-5">
                      {h}
                    </th>
                  ))}
                  {sidePreview ? null : (
                    <th scope="col" className="px-3 py-3 text-start">
                      <span className="sr-only">{T.common.actions}</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {visible.map((p) => {
                  const count = alertCounts.get(p.project_id) ?? 0;
                  return (
                    <tr
                      key={p.project_id}
                      onClick={(e) => onRowClick(e, p.project_id)}
                      data-selected={p.project_id === selectedId}
                      className={`cursor-pointer border-t border-line-soft align-top transition-colors duration-150 ${p.project_id === selectedId ? '!bg-action-bg' : ''}`}
                    >
                      <td className="px-3 py-4 ps-5 font-semibold text-ink">
                        <button
                          type="button"
                          onClick={() => toggleRow(p.project_id)}
                          aria-pressed={p.project_id === selectedId}
                          aria-label={T.projects.preview(p.project_id)}
                          className="inline-flex min-h-8 items-center gap-1.5 rounded-md px-1 hover:text-action-strong"
                        >
                          <Ltr>{p.project_id}</Ltr>
                          <Eye aria-hidden className={`size-4 ${p.project_id === selectedId ? 'text-action' : 'text-muted'}`} />
                        </button>
                      </td>
                      <td className="max-w-[260px] min-w-[170px] px-3 py-4">
                        <a
                          href={href('/projects/view', { id: p.project_id })}
                          className="font-semibold text-ink underline decoration-line underline-offset-4 hover:text-action-strong hover:decoration-accent"
                        >
                          <bdi>{p.project_name}</bdi>
                        </a>
                        {p.constraint_types.length ? (
                          <span className="mt-1 flex flex-wrap gap-1">
                            {p.constraint_types.map((t, i) => (
                              <span key={i} className="rounded-full border border-ink/20 px-2 text-[14px] text-ink">
                                {CONSTRAINT_LABELS[t]}
                              </span>
                            ))}
                          </span>
                        ) : null}
                      </td>
                      <td className="px-3 py-4 whitespace-nowrap"><bdi>{p.agency}</bdi></td>
                      <td className="px-3 py-4 whitespace-nowrap">
                        {WORK_TYPE_LABELS[p.work_type]}
                        <span className={`mt-0.5 block text-[15px] ${p.requires_excavation === 'unknown' ? 'font-semibold text-confirm' : 'text-muted'}`}>
                          {T.projects.dig} {EXCAVATION_LABELS[p.requires_excavation]}
                        </span>
                      </td>
                      <td className="px-3 py-4 whitespace-nowrap">{segmentNames.get(p.road_segment_id) ?? p.road_segment_id}</td>
                      <td className="px-3 py-4 whitespace-nowrap">
                        {/* Start and end on two labelled lines so they are not read as one date */}
                        <span className="grid grid-cols-[auto_auto] justify-start gap-x-2 gap-y-1.5">
                          <span className="text-[14px] text-muted">{T.common.from}</span>
                          <Ltr className="font-semibold text-ink">{p.start_date}</Ltr>
                          <span className="text-[14px] text-muted">{T.common.to}</span>
                          <Ltr>{p.end_date}</Ltr>
                        </span>
                      </td>
                      <td className="px-3 py-4">
                        {count ? (
                          <a
                            href={href('/alerts', { project: p.project_id })}
                            className="inline-flex min-h-8 min-w-8 items-center justify-center rounded-full bg-high-bg px-2 font-semibold text-high hover:ring-2 hover:ring-high/30"
                            aria-label={T.projects.alertsFor(count, p.project_id)}
                          >
                            {count}
                          </a>
                        ) : (
                          <span className="text-muted">{p.editable || isAdmin ? '0' : '—'}</span>
                        )}
                      </td>
                      {sidePreview ? null : (
                        <td className="px-2 py-3">
                          <div className="flex gap-1">
                            <IconLink label={T.projects.showOnMap(p.project_id)} to={href('/', { project: p.project_id, segment: p.road_segment_id })}>
                              <MapPinned aria-hidden className="size-4" />
                            </IconLink>
                            <IconLink label={T.projects.pageOf(p.project_id)} to={href('/projects/view', { id: p.project_id })}>
                              <FolderKanban aria-hidden className="size-4" />
                            </IconLink>
                            {p.editable ? (
                              <>
                                <IconButton label={T.projects.editId(p.project_id)} onClick={() => setModal({ kind: 'form', project: p })}>
                                  <Pencil aria-hidden className="size-4" />
                                </IconButton>
                                <IconButton label={T.projects.deleteId(p.project_id)} danger onClick={() => setModal({ kind: 'delete', project: p })}>
                                  <Trash2 aria-hidden className="size-4" />
                                </IconButton>
                              </>
                            ) : null}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {wide && previewPanel ? <div className="sticky top-[84px]">{previewPanel}</div> : null}
        </div>
      )}
      {/* On smaller screens: the preview is a sliding side panel */}
      <Dialog drawer open={!wide && preview !== null} onClose={() => setSelected('')} title={T.projects.previewTitle}>
        {!wide ? previewPanel : null}
      </Dialog>

      <details className="rounded-[var(--radius-lg)] border border-line bg-surface p-4 text-[14px] text-muted">
        <summary className="cursor-pointer font-semibold text-ink">{T.projects.csvHelp}</summary>
        <p className="mt-2">
          {T.projects.csvHelp1}
          {isAdmin ? '' : T.projects.csvOwn} {T.projects.csvCols}
        </p>
        <p className="mt-1">
          <Ltr>project_id, project_name, agency, work_type, road_segment_id, start_date, end_date, notes, requires_excavation</Ltr>
        </p>
        <p className="mt-1">{T.projects.csvLast}</p>
        {isAdmin ? (
          <div className="mt-3">
            <Button variant="danger" size="sm" onClick={() => setModal({ kind: 'reset' })}>
              <RotateCcw aria-hidden className="size-4" />
              {T.projects.reset}
            </Button>
          </div>
        ) : null}
      </details>

      <Dialog open={formOpen} onClose={closeForm} canClose={confirmLeave} title={formProject ? T.projects.editTitle(formProject.project_id) : T.common.addProject} wide>
        {formOpen ? (
          <ProjectForm
            key={formProject?.project_id ?? 'new'}
            initial={formProject}
            segments={segments}
            agencies={agencies}
            onSaved={(id, created) => {
              closeForm();
              bumpData();
              flash({
                kind: 'success',
                text: created ? T.projects.added(id) : T.projects.saved(id),
              });
            }}
          />
        ) : null}
      </Dialog>

      <Dialog
        open={modal?.kind === 'delete'}
        onClose={() => setModal(null)}
        title={T.projects.deleteTitle}
        footer={
          modal?.kind === 'delete' ? (
            <>
              <Button onClick={(e) => closeDialogFrom(e.currentTarget)}>{T.common.cancel}</Button>
              <Button
                variant="danger-solid"
                busy={busy === 'delete'}
                onClick={() =>
                  void run('delete', async () => {
                    const id = modal.project.project_id;
                    await api.deleteProject(id);
                    setModal(null);
                    bumpData();
                    flash({ kind: 'success', text: T.projects.deleted(id) });
                  })
                }
              >
                {T.projects.deleteBtn}
              </Button>
            </>
          ) : null
        }
      >
        {modal?.kind === 'delete' ? (
          <p>
            {T.projects.deleteWarnA} <Ltr className="font-semibold">{modal.project.project_id}</Ltr> «<bdi>{modal.project.project_name}</bdi>» {T.projects.deleteWarnB}
          </p>
        ) : null}
      </Dialog>

      <Dialog
        open={modal?.kind === 'reset'}
        onClose={() => setModal(null)}
        title={T.projects.reset}
        footer={
          <>
            <Button onClick={(e) => closeDialogFrom(e.currentTarget)}>{T.common.cancel}</Button>
            <Button
              variant="danger-solid"
              busy={busy === 'reset'}
              onClick={() =>
                void run('reset', async () => {
                  const r = await api.resetDemo();
                  setModal(null);
                  bumpData();
                  flash({
                    kind: 'success',
                    text: T.projects.restored(r.imported),
                  });
                })
              }
            >
              {T.projects.resetBtn}
            </Button>
          </>
        }
      >
        <p>{T.projects.resetWarn(projects.length)}</p>
      </Dialog>

      <Dialog open={modal?.kind === 'import-errors'} onClose={() => setModal(null)} title={T.projects.importRejected} wide>
        {modal?.kind === 'import-errors' ? (
          <div className="flex flex-col gap-3">
            <Notice kind="error">{modal.message}</Notice>
            <p className="text-[14px] text-muted">{T.projects.fixRows}</p>
            <ul className="divide-y divide-line-soft rounded-[var(--radius-md)] border border-line" data-testid="import-errors">
              {modal.rows.map((r) => (
                <li key={r.row} className="px-4 py-2.5 text-[14px]">
                  <p className="font-semibold text-ink">
                    {T.projects.row(r.row)}
                    {r.project_id ? (
                      <>
                        {' '}
                        — <Ltr>{r.project_id}</Ltr>
                      </>
                    ) : null}
                  </p>
                  <ul className="mt-1 list-disc ps-5">
                    {r.messages.map((m, i) => (
                      <li key={i}>{m}</li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}

function IconButton({ label, onClick, danger = false, children }: { label: string; onClick: () => void; danger?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={`inline-flex size-10 items-center justify-center rounded-[var(--radius-md)] ${danger ? 'text-high hover:bg-high-bg' : 'text-ink hover:bg-action-bg hover:text-action-strong'}`}
    >
      {children}
    </button>
  );
}

function IconLink({ label, to, children }: { label: string; to: string; children: ReactNode }) {
  return (
    <a href={to} aria-label={label} title={label} className="inline-flex size-10 items-center justify-center rounded-[var(--radius-md)] text-ink hover:bg-action-bg hover:text-action-strong">
      {children}
    </a>
  );
}

/** Compact preview of the selected project: location, duration, related alerts and quick links. */
function ProjectPreview({
  p,
  segmentName,
  alerts,
  onClose,
  onEdit,
  onDelete,
}: {
  p: VisibleProject;
  segmentName: string;
  alerts: AlertView[];
  onClose: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const days = dayOf(p.end_date) - dayOf(p.start_date) + 1;
  return (
    <aside
      aria-labelledby="preview-title"
      data-testid="project-preview"
      className="flex flex-col gap-4 rounded-[var(--radius-xl)] border border-line bg-surface p-4 shadow-sm md:p-5 motion-safe:animate-[fade-in_180ms_ease-out]"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[14px] text-muted">
            <Ltr className="font-semibold text-ink">{p.project_id}</Ltr> — <bdi>{p.agency}</bdi>
          </p>
          <h2 id="preview-title" className="text-[18px] font-bold">
            <bdi>{p.project_name}</bdi>
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={T.projects.closePreview}
          className="hidden size-10 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-line-soft hover:text-ink xl:inline-flex"
        >
          <X aria-hidden className="size-5" />
        </button>
      </div>
      {p.constraint_types.length ? (
        <p className="flex flex-wrap gap-1">
          {p.constraint_types.map((t, i) => (
            <span key={i} className="rounded-full border border-ink/20 px-2 text-[14px] text-ink">
              {CONSTRAINT_LABELS[t]}
            </span>
          ))}
        </p>
      ) : null}
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[15px]">
        <dt className="text-muted">{T.projects.location}</dt>
        <dd>
          {segmentName} <Ltr className="text-muted">({p.road_segment_id})</Ltr>
        </dd>
        <dt className="text-muted">{T.common.type}</dt>
        <dd>{WORK_TYPE_LABELS[p.work_type]}</dd>
        <dt className="text-muted">{T.common.requiresDig}</dt>
        <dd className={p.requires_excavation === 'unknown' ? 'font-semibold text-confirm' : ''}>{EXCAVATION_LABELS[p.requires_excavation]}</dd>
        <dt className="text-muted">{T.common.start}</dt>
        <dd>
          <Ltr>{p.start_date}</Ltr>
        </dd>
        <dt className="text-muted">{T.common.end}</dt>
        <dd>
          <Ltr>{p.end_date}</Ltr> <span className="text-muted">{T.common.daysParen(days)}</span>
        </dd>
      </dl>
      <section>
        <h3 className="mb-1.5 text-[15px] font-bold">{T.projects.linkedAlerts(alerts.length)}</h3>
        {alerts.length ? (
          <ul className="flex flex-col gap-1.5">
            {alerts.map((a) => (
              <li key={a.key}>
                <a href={href('/alerts', { key: a.key })} className="flex items-center gap-2 rounded-[var(--radius-md)] border border-line p-2.5 transition-colors duration-150 hover:border-accent">
                  <StatusBadge status={a.priority} />
                  <span className="text-[15px] font-semibold text-ink">{a.title}</span>
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[15px] text-muted">{T.common.noAlertsForProject}</p>
        )}
      </section>
      <div className="flex flex-wrap gap-2">
        <a
          href={href('/', {
            project: p.project_id,
            segment: p.road_segment_id,
          })}
          className="inline-flex min-h-11 items-center gap-2 rounded-[var(--radius-md)] bg-action px-3 text-[15px] font-semibold text-white hover:bg-action-strong lg:min-h-10"
        >
          <MapPinned aria-hidden className="size-4" />
          {T.common.onMap}
        </a>
        <a
          href={href('/projects/view', { id: p.project_id })}
          className="inline-flex min-h-11 items-center gap-2 rounded-[var(--radius-md)] border border-line-strong bg-surface px-3 text-[15px] font-semibold text-ink hover:border-accent lg:min-h-10"
        >
          <FolderKanban aria-hidden className="size-4" />
          {T.common.projectPage}
        </a>
        {p.editable ? (
          <>
            <Button variant="ghost" onClick={onEdit}>
              <Pencil aria-hidden className="size-4" />
              {T.common.edit}
            </Button>
            <Button variant="ghost" className="!text-high hover:!bg-high-bg" onClick={onDelete}>
              <Trash2 aria-hidden className="size-4" />
              {T.common.delete}
            </Button>
          </>
        ) : null}
      </div>
    </aside>
  );
}
