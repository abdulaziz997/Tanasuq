import { CircleCheck, CircleHelp, CircleMinus, CornerDownLeft, Eye, FileText, RotateCcw, Save, Sparkles, Upload } from 'lucide-react';
import { useState, type ChangeEvent, type ReactNode } from 'react';
import { isValidIsoDate } from '../../../shared/dates';
import {
  CONSTRAINT_LABELS,
  EXCAVATION_LABELS,
  WORK_TYPE_LABELS,
  WORK_TYPES,
  type Conflict,
  type DraftEdits,
  type DraftView,
  type FieldEvidence,
  type VisibleProject,
} from '../../../shared/types';
import { api, ApiRequestError, errorText, type UploadedDocument } from '../api';
import { BidiText, Button, Dialog, inputClass, LoadingBlock, Ltr, Notice, PageHeader, Section, StatusBadge } from '../components/ui';
import { useLoad } from '../hooks';
import { href, navigate, useRoute } from '../router';
import { useSession } from '../session';
import { isRtl, T } from '../i18n';

const MAX_BYTES = 5 * 1024 * 1024;

function EvidenceBadge({ status }: { status: FieldEvidence['status'] }) {
  const map = {
    found: { cls: 'bg-clear-bg text-clear', label: T.doc.found, Icon: CircleCheck },
    needs_confirmation: { cls: 'bg-confirm-bg text-confirm', label: T.doc.needsConfirm, Icon: CircleHelp },
    not_mentioned: { cls: 'bg-line-soft text-muted', label: T.doc.notMentioned, Icon: CircleMinus },
  }[status];
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[13px] font-semibold ${map.cls}`}>
      <map.Icon aria-hidden className="size-3.5" />
      {map.label}
    </span>
  );
}

function Source({ ev, onUse }: { ev: FieldEvidence<string> | undefined; onUse?: (() => void) | undefined }) {
  if (!ev) return <p className="text-[14px] text-muted">{T.doc.manual}</p>;
  return (
    <div className="flex flex-col items-start gap-1">
      <EvidenceBadge status={ev.status} />
      {ev.status === 'needs_confirmation' && ev.value ? (
        <p className="text-[14px] text-ink">
          <bdi>
            <BidiText text={ev.value} />
          </bdi>
        </p>
      ) : null}
      {ev.quote ? (
        <blockquote className="border-s-2 border-line ps-2 text-[14px] text-body">
          <bdi>
            «<BidiText text={ev.quote} />»
          </bdi>
          {ev.page ? <span className="text-muted">{T.doc.pageAbbr(ev.page)}</span> : null}
        </blockquote>
      ) : null}
      {ev.note ? <p className="text-[13px] text-confirm">{ev.note}</p> : null}
      {onUse ? (
        <button type="button" onClick={onUse} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-[13px] font-semibold text-action-strong hover:bg-paper" data-testid="use-value">
          <CornerDownLeft aria-hidden className="size-3.5 rtl:-scale-x-100" />
          {T.doc.useValue}
        </button>
      ) : null}
    </div>
  );
}

/** Review row: the field and its source side by side on desktop, stacked on mobile */
function ReviewRow({
  label,
  error,
  ev,
  onUse,
  children,
}: {
  label: string;
  error?: string | undefined;
  ev?: FieldEvidence<string>;
  /** Shows the "Use this value" button for a value that needs confirmation and is valid for the field */
  onUse?: (() => void) | undefined;
  children: (id: string) => ReactNode;
}) {
  const id = `f-${label}`;
  const missing = ev && ev.status !== 'found';
  return (
    <div className={`grid gap-3 border-b border-line-soft py-3 md:grid-cols-2 ${missing ? 'bg-confirm-bg/40' : ''} -mx-4 px-4 md:-mx-5 md:px-5`}>
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={id} className="text-[14px] font-semibold text-ink">
          {label}
        </label>
        {children(id)}
        {error ? <p className="text-[14px] text-high">{error}</p> : null}
      </div>
      <div className="min-w-0">
        <p className="mb-1 text-[13px] font-semibold text-muted md:hidden">{T.doc.source}</p>
        <Source ev={ev} onUse={onUse} />
      </div>
    </div>
  );
}

function nextProjectId(projects: VisibleProject[]): string {
  const nums = projects.map((p) => /^P(\d+)$/.exec(p.project_id)?.[1]).filter(Boolean).map(Number);
  const n = (nums.length ? Math.max(...nums) : 0) + 1;
  return `P${String(n).padStart(2, '0')}`;
}

function initialEdits(d: DraftView, projects: VisibleProject[], agencyId: number | null): DraftEdits {
  if (d.edited) return d.edited;
  const f = d.extraction.fields;
  // Only values whose quote was found in the text are filled automatically; unclear ones stay empty for the employee to complete
  const ok = (ev: FieldEvidence | undefined) => (ev?.status === 'found' ? (ev.value ?? '') : '');
  const excavation = ok(f.requires_excavation as FieldEvidence | undefined);
  return {
    project_id: nextProjectId(projects),
    project_name: ok(f.project_name),
    agency_id: agencyId,
    work_type: ok(f.work_type as FieldEvidence),
    requires_excavation: excavation === 'yes' || excavation === 'no' ? excavation : 'unknown',
    road_segment_id: ok(f.road_segment_candidate),
    start_date: ok(f.start_date),
    end_date: ok(f.end_date),
    notes: ok(f.notes),
    constraints: [],
  };
}

export function ImportDocumentPage() {
  const { ai, isAdmin, user, bumpData, flash } = useSession();
  const { params } = useRoute();
  const draftId = params.get('draft');
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={T.doc.title}
        description={ai.off ? undefined : T.doc.desc}
      />
      {draftId ? (
        <DraftReview key={draftId} draftId={draftId} isAdmin={isAdmin} agencyId={user.agency_id} onDone={(id) => {
          bumpData();
          flash({ kind: 'success', text: T.doc.added(id) });
          navigate('/projects');
        }} />
      ) : (
        <UploadStep aiEnabled={ai.enabled} aiOff={ai.off === true} aiMock={ai.provider === 'mock'} isAdmin={isAdmin} />
      )}
    </div>
  );
}

function UploadStep({ aiEnabled, aiOff, aiMock, isAdmin }: { aiEnabled: boolean; aiOff: boolean; aiMock: boolean; isAdmin: boolean }) {
  const drafts = useLoad(() => api.drafts(), 'drafts');
  const [file, setFile] = useState<File | null>(null);
  // The uploaded document: if analysis fails, it can be re-analyzed without uploading the file again
  const [uploaded, setUploaded] = useState<UploadedDocument | null>(null);
  const [stage, setStage] = useState<'idle' | 'uploading' | 'reading' | 'analyzing'>('idle');
  const [error, setError] = useState<string | null>(null);

  function pick(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0] ?? null;
    setError(null);
    setUploaded(null);
    if (f && f.size > MAX_BYTES) {
      setError(T.doc.tooBig);
      setFile(null);
      return;
    }
    setFile(f);
  }

  async function analyze() {
    if (!file) return;
    setError(null);
    let doc = uploaded;
    try {
      if (!doc) {
        setStage('uploading');
        doc = await api.uploadDocument(file);
        setUploaded(doc);
      }
      // The server runs OCR on a scanned file and then extracts, all in the same request
      setStage(doc.scanned ? 'reading' : 'analyzing');
      const draft = await api.analyzeDocument(doc.document_id);
      navigate('/projects/import-document', { draft: draft.draft_id });
    } catch (e) {
      setError(doc ? `${errorText(e)} ${T.doc.failedKept}` : errorText(e));
      setStage('idle');
    }
  }
  const stageText = { uploading: T.doc.uploading, reading: T.doc.reading, analyzing: T.doc.analyzing, idle: uploaded ? T.doc.retry : T.doc.upload }[stage];

  return (
    <>
      {!aiEnabled ? (
        <div className="rounded-[var(--radius-lg)] border border-line bg-surface p-4 shadow-sm" data-testid="document-ai-unavailable">
          <p className="font-display text-[17px] font-bold text-ink">{aiOff ? T.doc.offTitle : T.doc.unavailable}</p>
          <p className="mt-1 text-[14px] text-muted">{aiOff ? T.doc.offBody : T.doc.unavailableBody}</p>
          <a href={href('/projects', { new: '1' })} className="mt-3 inline-flex min-h-10 items-center gap-2 rounded-lg bg-action px-4 text-[15px] font-semibold text-white hover:bg-action-strong">
            {T.doc.manualAdd}
          </a>
          {isAdmin && !aiOff ? (
            <details className="mt-4 text-[14px] text-muted">
              <summary className="cursor-pointer font-semibold text-ink">{T.doc.techHelp}</summary>
              <p className="mt-1">{T.doc.techBody}</p>
            </details>
          ) : null}
        </div>
      ) : aiMock ? (
        <Notice kind="warning">{T.doc.mock}</Notice>
      ) : null}

      {aiEnabled ? (
      <Section title={T.doc.step1}>
        <div className="flex flex-col gap-4">
          <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-line bg-paper px-6 py-10 text-center hover:border-action">
            <Upload aria-hidden className="size-7 text-action" />
            <span className="font-display text-[17px] font-semibold text-ink">{file ? file.name : T.doc.pick}</span>
            <span className="text-[14px] text-muted">{T.doc.limits}</span>
            <input type="file" accept=".pdf,.txt,application/pdf,text/plain" className="sr-only" onChange={pick} aria-label={T.doc.fileAria} />
          </label>
          <Notice kind="info">
            {T.doc.privacy}
          </Notice>
          {uploaded?.scanned ? (
            <Notice kind="info">
              <span data-testid="document-ocr-note">{uploaded.ocr_reason === 'unreliable_text' ? T.doc.unreliableNote : T.doc.scannedNote}</span>
            </Notice>
          ) : null}
          {error ? (
            <div data-testid="document-error">
              <Notice kind="error">{error}</Notice>
            </div>
          ) : null}
          <div aria-live="polite">
            <Button variant="primary" disabled={!file || !aiEnabled} busy={stage !== 'idle'} onClick={() => void analyze()} data-testid="document-analyze">
              {uploaded && stage === 'idle' ? <RotateCcw aria-hidden className="size-4" /> : <Sparkles aria-hidden className="size-4" />}
              {stageText}
            </Button>
          </div>
        </div>
      </Section>
      ) : null}

      {drafts.data && drafts.data.length ? (
        <Section title={T.doc.drafts}>
          <ul className="flex flex-col gap-2">
            {drafts.data.map((d) => (
              <li key={d.draft_id}>
                <button type="button" className="inline-flex items-center gap-2 text-[15px] font-semibold text-action-strong underline" onClick={() => navigate('/projects/import-document', { draft: d.draft_id })}>
                  <FileText aria-hidden className="size-4" />
                  {d.filename}
                </button>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </>
  );
}

function DraftReview({ draftId, isAdmin, agencyId, onDone }: { draftId: string; isAdmin: boolean; agencyId: number | null; onDone: (projectId: string) => void }) {
  const load = useLoad(() => Promise.all([api.draft(draftId), api.projects(), api.segments(), api.agencies()]), draftId);
  if (load.error) return <Notice kind="error">{load.error}</Notice>;
  if (!load.data) return <LoadingBlock label={T.doc.loadingDraft} />;
  const [draft, projects, segments, agencies] = load.data;
  return <DraftForm draft={draft} projects={projects} segments={segments} agencies={agencies} isAdmin={isAdmin} agencyId={agencyId} onDone={onDone} />;
}

function DraftForm({
  draft,
  projects,
  segments,
  agencies,
  isAdmin,
  agencyId,
  onDone,
}: {
  draft: DraftView;
  projects: VisibleProject[];
  segments: { road_segment_id: string; segment_name: string }[];
  agencies: { agency_id: number; name: string }[];
  isAdmin: boolean;
  agencyId: number | null;
  onDone: (projectId: string) => void;
}) {
  const f = draft.extraction.fields;
  // The agency is preselected only on an exact match with an existing agency and a quote found in the text
  const matchedAgency = f.agency_candidate.status === 'found' ? (agencies.find((a) => a.name === f.agency_candidate.value?.trim())?.agency_id ?? null) : null;
  const ocr = draft.extraction.text_source === 'ocr';
  const excavationEv = f.requires_excavation as FieldEvidence | undefined;
  /** "Use this value" button only for an unconfirmed value that is valid for the field */
  const usable = (ev: FieldEvidence | undefined, valid: (v: string) => boolean, k: keyof DraftEdits) =>
    ev && ev.status === 'needs_confirmation' && ev.value && valid(ev.value) && edits[k] !== ev.value ? () => set(k)(ev.value!) : undefined;
  const anyText = () => true;
  const [edits, setEdits] = useState<DraftEdits>(() => initialEdits(draft, projects, isAdmin ? matchedAgency : agencyId));
  const [accepted, setAccepted] = useState<Record<number, boolean>>(() =>
    Object.fromEntries((draft.edited?.constraints ?? []).filter((c) => c.source_index !== null).map((c) => [c.source_index!, true])),
  );
  const [consEdits, setConsEdits] = useState(() => draft.extraction.constraints.map((c) => ({ date_value: c.date_value ?? '', depends_on_project_id: c.depends_on_project_id ?? '' })));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<Conflict[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [showText, setShowText] = useState(false);
  const docText = useLoad(() => (showText ? api.documentText(draft.document.document_id) : Promise.resolve(null)), `${draft.document.document_id}-${showText}`);

  const set = (k: keyof DraftEdits) => (v: string) => {
    setEdits((e) => ({ ...e, [k]: k === 'agency_id' ? (v ? Number(v) : null) : v }));
    setPreview(null);
  };
  const payload = (): DraftEdits => ({
    ...edits,
    constraints: draft.extraction.constraints
      .map((c, i) => ({ c, i }))
      .filter(({ i }) => accepted[i])
      .map(({ c, i }) => ({
        type: c.type,
        date_value: consEdits[i]!.date_value || null,
        depends_on_project_id: consEdits[i]!.depends_on_project_id || null,
        reason: T.doc.extractedFrom(draft.document.filename, c.page ?? null),
        source_index: i,
      })),
  });

  async function act(kind: 'save' | 'preview' | 'commit') {
    setBusy(kind);
    setError(null);
    setErrors({});
    try {
      if (kind === 'save') {
        await api.saveDraft(draft.draft_id, payload());
        setError(null);
        setPreview(null);
      } else if (kind === 'preview') {
        setPreview((await api.previewDraft(draft.draft_id, payload())).added);
      } else {
        const r = await api.commitDraft(draft.draft_id, payload());
        onDone(r.project_id);
      }
    } catch (e) {
      setError(errorText(e));
      if (e instanceof ApiRequestError && e.fields) setErrors(e.fields);
    } finally {
      setBusy(null);
    }
  }

  // Missing required fields: shown before saving, and the server refuses to save without them
  const missing = [
    !edits.project_id.trim() && T.doc.projectId,
    !edits.project_name.trim() && T.doc.projectName,
    isAdmin && !edits.agency_id && T.common.agency,
    !edits.work_type && T.doc.workType,
    !edits.road_segment_id && T.doc.segmentExplicit.replace(/\s*\(.*\)$/, ''),
    !edits.start_date && T.doc.start,
    !edits.end_date && T.doc.end,
  ].filter((x): x is string => Boolean(x));

  if (draft.status !== 'draft') {
    return (
      <Notice kind="info">
        {T.doc.draftDone(draft.status === 'committed' ? (draft.committed_project_id ?? '') : null)}
      </Notice>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface px-4 py-3">
        <p className="text-[14px]">
          <FileText aria-hidden className="me-1 inline size-4 text-muted" />
          <Ltr className="font-semibold">{draft.document.filename}</Ltr>
          {T.doc.docInfo(draft.document.page_count, draft.document.char_count)}{' '}
          <span className="text-muted">
            {T.doc.extractedVia} {draft.extraction.provider === 'mock' ? T.doc.mockProvider : <Ltr>{draft.extraction.model}</Ltr>}
            {T.doc.noProject}
          </span>
        </p>
        <Button size="sm" variant="ghost" onClick={() => setShowText(true)}>
          <Eye aria-hidden className="size-4" />
          {T.doc.docText}
        </Button>
      </div>

      {draft.agency_mismatch ? (
        <Notice kind="error">
          {T.doc.otherAgency(String(f.agency_candidate.value ?? ''))}
        </Notice>
      ) : null}

      {ocr ? (
        <div data-testid="draft-ocr-notice">
          <Notice kind="warning">{T.doc.ocrNotice}</Notice>
        </div>
      ) : null}

      <Section title={T.doc.step2}>
        <div className="hidden grid-cols-2 gap-3 pb-2 text-[13px] font-semibold text-muted md:grid">
          <span>{T.doc.fieldCol}</span>
          <span>{T.doc.sourceCol}</span>
        </div>
        <ReviewRow label={T.doc.projectId} error={errors.project_id}>
          {(id) => <input id={id} dir="ltr" className={`${inputClass} text-start`} value={edits.project_id} onChange={(e) => set('project_id')(e.target.value)} />}
        </ReviewRow>
        <ReviewRow label={T.doc.projectName} error={errors.project_name} ev={f.project_name} onUse={usable(f.project_name, anyText, 'project_name')}>
          {(id) => <input id={id} className={inputClass} value={edits.project_name} onChange={(e) => set('project_name')(e.target.value)} />}
        </ReviewRow>
        <ReviewRow label={T.common.agency} error={errors.agency_id ?? errors.agency} ev={f.agency_candidate}>
          {(id) =>
            isAdmin ? (
              <select id={id} className={inputClass} value={edits.agency_id ?? ''} onChange={(e) => set('agency_id')(e.target.value)}>
                <option value="">{T.common.chooseAgency}</option>
                {agencies.map((a) => (
                  <option key={a.agency_id} value={a.agency_id}>
                    {a.name}
                  </option>
                ))}
              </select>
            ) : (
              <input id={id} className={inputClass} readOnly value={agencies.find((a) => a.agency_id === agencyId)?.name ?? ''} />
            )
          }
        </ReviewRow>
        <ReviewRow
          label={T.doc.workType}
          error={errors.work_type}
          ev={f.work_type as FieldEvidence}
          onUse={usable(f.work_type as FieldEvidence, (v) => (WORK_TYPES as readonly string[]).includes(v), 'work_type')}
        >
          {(id) => (
            <select id={id} className={inputClass} value={edits.work_type} onChange={(e) => set('work_type')(e.target.value)}>
              <option value="">{T.common.chooseType}</option>
              {WORK_TYPES.map((t) => (
                <option key={t} value={t}>
                  {WORK_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
          )}
        </ReviewRow>
        <ReviewRow label={T.doc.excavation} error={errors.requires_excavation} ev={excavationEv} onUse={usable(excavationEv, (v) => v === 'yes' || v === 'no', 'requires_excavation')}>
          {(id) => (
            <select id={id} className={inputClass} value={edits.requires_excavation ?? 'unknown'} onChange={(e) => set('requires_excavation')(e.target.value)}>
              {(['unknown', 'yes', 'no'] as const).map((v) => (
                <option key={v} value={v}>
                  {EXCAVATION_LABELS[v]}
                </option>
              ))}
            </select>
          )}
        </ReviewRow>
        <ReviewRow label={T.doc.locationText} ev={f.location_text}>
          {(id) => <input id={id} className={inputClass} readOnly value={f.location_text.value ?? ''} />}
        </ReviewRow>
        <ReviewRow
          label={T.doc.segmentExplicit}
          error={errors.road_segment_id}
          ev={f.road_segment_candidate}
          onUse={usable(f.road_segment_candidate, (v) => segments.some((s) => s.road_segment_id === v), 'road_segment_id')}
        >
          {(id) => (
            <select id={id} className={inputClass} value={edits.road_segment_id} onChange={(e) => set('road_segment_id')(e.target.value)}>
              <option value="">{T.common.chooseSegment}</option>
              {segments.map((s) => (
                <option key={s.road_segment_id} value={s.road_segment_id}>
                  <bdi>{s.segment_name}</bdi> ({s.road_segment_id})
                </option>
              ))}
            </select>
          )}
        </ReviewRow>
        <ReviewRow label={T.doc.start} error={errors.start_date} ev={f.start_date} onUse={usable(f.start_date, isValidIsoDate, 'start_date')}>
          {(id) => <input id={id} type="date" className={inputClass} value={edits.start_date} onChange={(e) => set('start_date')(e.target.value)} />}
        </ReviewRow>
        <ReviewRow label={T.doc.end} error={errors.end_date} ev={f.end_date} onUse={usable(f.end_date, isValidIsoDate, 'end_date')}>
          {(id) => <input id={id} type="date" className={inputClass} value={edits.end_date} onChange={(e) => set('end_date')(e.target.value)} />}
        </ReviewRow>
        <ReviewRow label={T.common.internalNotes} ev={f.notes} onUse={usable(f.notes, anyText, 'notes')}>
          {(id) => <textarea id={id} rows={2} className={`${inputClass} py-2`} value={edits.notes} onChange={(e) => set('notes')(e.target.value)} />}
        </ReviewRow>
        <p className="mt-3 text-[14px] text-muted">{T.doc.foundNote}</p>
      </Section>

      <Section title={T.doc.step3}>
        {draft.extraction.constraints.length === 0 ? (
          <p className="text-[14px] text-muted">{T.doc.noConstraints}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {draft.extraction.constraints.map((c, i) => (
              <li key={i} className="rounded-xl border border-dashed border-confirm/50 p-3" data-testid="draft-constraint">
                <div className="grid gap-3 md:grid-cols-2">
                  <div className="flex flex-col gap-2">
                    <label className="flex items-center gap-2 text-[15px] font-semibold text-ink">
                      <input type="checkbox" className="size-5" checked={Boolean(accepted[i])} onChange={(e) => setAccepted((a) => ({ ...a, [i]: e.target.checked }))} />
                      {T.doc.confirm} {CONSTRAINT_LABELS[c.type]}
                    </label>
                    {c.type === 'earliest_start' || c.type === 'latest_finish' ? (
                      <input
                        type="date"
                        aria-label={T.doc.constraintDate}
                        className={inputClass}
                        value={consEdits[i]!.date_value}
                        onChange={(e) => setConsEdits((x) => x.map((v, j) => (j === i ? { ...v, date_value: e.target.value } : v)))}
                      />
                    ) : null}
                    {c.type === 'depends_on' ? (
                      <select
                        aria-label={T.doc.prevProject}
                        className={inputClass}
                        value={consEdits[i]!.depends_on_project_id}
                        onChange={(e) => setConsEdits((x) => x.map((v, j) => (j === i ? { ...v, depends_on_project_id: e.target.value } : v)))}
                      >
                        <option value="">{T.common.choosePrevProject}</option>
                        {projects.map((p) => (
                          <option key={p.project_id} value={p.project_id}>
                            {p.project_id}: <bdi>{p.project_name}</bdi>
                          </option>
                        ))}
                      </select>
                    ) : null}
                    {Object.entries(errors)
                      .filter(([k]) => k.startsWith('constraints.'))
                      .map(([k, v]) => (
                        <p key={k} className="text-[14px] text-high">
                          {v}
                        </p>
                      ))}
                  </div>
                  <Source ev={{ value: c.type, quote: c.quote, page: c.page, status: c.status, note: c.note }} />
                </div>
              </li>
            ))}
          </ul>
        )}
        {draft.extraction.other_notes.length ? (
          <div className="mt-4">
            <p className="text-[14px] font-semibold text-ink">{T.doc.otherConditions}</p>
            <ul className="mt-1 list-disc ps-5 text-[14px]">
              {draft.extraction.other_notes.map((n, i) => (
                <li key={i}>
                  <BidiText text={n.text} />
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </Section>

      <Section title={T.doc.step4}>
        <div className="flex flex-col gap-3">
          {missing.length ? (
            <div data-testid="draft-missing">
              <Notice kind="warning">{T.doc.missing(missing.join(isRtl() ? '، ' : ', '))}</Notice>
            </div>
          ) : null}
          {error ? <Notice kind="error">{error}</Notice> : null}
          {preview ? (
            <div data-testid="draft-preview" className="rounded-xl bg-paper p-3 text-[14px]">
              {preview.length === 0 ? (
                <p>{T.doc.noNewAlerts}</p>
              ) : (
                <ul className="flex flex-col gap-1.5">
                  {preview.map((c) => (
                    <li key={c.key} className="flex flex-wrap items-center gap-2">
                      <StatusBadge status={c.priority} />
                      {c.title} (<Ltr>{c.project_ids.join(' / ')}</Ltr>)
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-2 text-[13px] text-muted">{T.doc.coordNote}</p>
            </div>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button busy={busy === 'save'} onClick={() => void act('save')}>
              <Save aria-hidden className="size-4" />
              {T.doc.saveDraft}
            </Button>
            <Button busy={busy === 'preview'} onClick={() => void act('preview')}>
              <Eye aria-hidden className="size-4" />
              {T.doc.previewAlerts}
            </Button>
            <Button variant="primary" busy={busy === 'commit'} disabled={draft.agency_mismatch} onClick={() => void act('commit')}>
              {T.doc.saveProject}
            </Button>
          </div>
          <p className="text-[13px] text-muted">{T.doc.finalNote}</p>
        </div>
      </Section>

      <Dialog drawer open={showText} onClose={() => setShowText(false)} title={ocr ? T.doc.docTextOcr : T.doc.docText} description={T.common.privateDoc}>
        {docText.data ? (
          <div className="flex flex-col gap-3">
            {docText.data.pages.map((p, i) => (
              <section key={i} className="rounded-lg border border-line-soft p-3">
                <p className="mb-1 text-[13px] font-semibold text-muted">{T.common.page(i + 1)}</p>
                <p className="text-[14px] whitespace-pre-wrap">{p}</p>
              </section>
            ))}
          </div>
        ) : docText.error ? (
          <Notice kind="error">{docText.error}</Notice>
        ) : (
          <LoadingBlock />
        )}
      </Dialog>
    </div>
  );
}
