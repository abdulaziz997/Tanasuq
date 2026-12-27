import { Eye } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import {
  EXCAVATION_LABELS,
  EXCAVATION_VALUES,
  WORK_TYPE_LABELS,
  WORK_TYPES,
  type Agency,
  type Conflict,
  type ConstraintViolation,
  type RoadSegment,
  type VisibleProject,
} from '../../../shared/types';
import { hasErrors, normalizeProjectInput, validateProjectFields, type FieldErrors } from '../../../shared/validation';
import { api, ApiRequestError, errorText } from '../api';
import { confirmLeave, setUnsaved } from '../router';
import { useSession } from '../session';
import { BidiText, Button, closeDialogFrom, Field, inputClass, Ltr, Notice } from './ui';
import { T } from '../i18n';

interface Draft {
  project_id: string;
  project_name: string;
  agency_id: string;
  agency_new: string;
  work_type: string;
  requires_excavation: string;
  road_segment_id: string;
  start_date: string;
  end_date: string;
  notes: string;
}

export const PROJECT_FORM_GUARD = 'project-form';

export function ProjectForm({
  initial,
  segments,
  agencies,
  onSaved,
}: {
  initial: VisibleProject | null;
  segments: RoadSegment[];
  agencies: Agency[];
  onSaved: (projectId: string, created: boolean) => void;
}) {
  const { isAdmin, user } = useSession();
  const editing = initial !== null;
  const [initialDraft] = useState<Draft>(() => ({
    project_id: initial?.project_id ?? '',
    project_name: initial?.project_name ?? '',
    agency_id: String(initial?.agency_id ?? (isAdmin ? '' : (user.agency_id ?? ''))),
    agency_new: '',
    work_type: initial?.work_type ?? '',
    requires_excavation: initial?.requires_excavation ?? 'unknown',
    road_segment_id: initial?.road_segment_id ?? '',
    start_date: initial?.start_date ?? '',
    end_date: initial?.end_date ?? '',
    notes: initial?.notes ?? '',
  }));
  const [d, setD] = useState<Draft>(initialDraft);
  const [errors, setErrors] = useState<FieldErrors & { agency_id?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [violations, setViolations] = useState<ConstraintViolation[]>([]);
  const [preview, setPreview] = useState<{ added: Conflict[]; removed: Conflict[]; violations: ConstraintViolation[] } | null>(null);
  const [busy, setBusy] = useState<'save' | 'preview' | null>(null);
  const dirty = JSON.stringify(d) !== JSON.stringify(initialDraft);

  // Unsaved changes are protected during navigation
  useEffect(() => {
    setUnsaved(PROJECT_FORM_GUARD, dirty);
    return () => setUnsaved(PROJECT_FORM_GUARD, false);
  }, [dirty]);

  const set = (field: keyof Draft) => (value: string) => {
    setD((x) => ({ ...x, [field]: value }));
    setPreview(null);
    setErrors((e) => {
      if (!(field in e)) return e;
      const next = { ...e };
      delete next[field as keyof typeof next];
      return next;
    });
  };

  const agencyName = d.agency_id === '__new' ? d.agency_new.trim() : (agencies.find((a) => String(a.agency_id) === d.agency_id)?.name ?? '');
  const body = (): Record<string, unknown> => ({
    project_id: d.project_id,
    project_name: d.project_name,
    work_type: d.work_type,
    requires_excavation: d.requires_excavation,
    road_segment_id: d.road_segment_id,
    start_date: d.start_date,
    end_date: d.end_date,
    notes: d.notes,
    ...(isAdmin ? (d.agency_id === '__new' ? { agency: d.agency_new.trim() } : { agency_id: d.agency_id ? Number(d.agency_id) : null }) : {}),
  });

  function validateLocal(): boolean {
    const found: FieldErrors & { agency_id?: string } = validateProjectFields(normalizeProjectInput({ ...body(), agency: agencyName || (isAdmin ? '' : user.agency_name) }));
    if (found.agency) {
      found.agency_id = found.agency;
      delete found.agency;
    }
    setErrors(found);
    if (hasErrors(found)) setFormError(T.common.checkFields);
    return !hasErrors(found);
  }

  async function runPreview() {
    setFormError(null);
    if (!validateLocal()) return;
    setBusy('preview');
    try {
      setPreview(await api.previewProject(body(), editing ? initial.project_id : null));
    } catch (e) {
      setFormError(errorText(e));
    } finally {
      setBusy(null);
    }
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setFormError(null);
    setViolations([]);
    if (!validateLocal()) return;
    setBusy('save');
    try {
      if (editing) await api.updateProject(initial.project_id, body());
      else await api.createProject(body());
      setUnsaved(PROJECT_FORM_GUARD, false);
      onSaved(d.project_id, !editing);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        setFormError(err.message);
        if (err.fields) setErrors(err.fields as FieldErrors);
        if (Array.isArray(err.extra.violations)) setViolations(err.extra.violations as ConstraintViolation[]);
      } else setFormError(T.form.saveFailed);
    } finally {
      setBusy(null);
    }
  }

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-4" aria-label={editing ? T.form.editAria : T.form.addAria}>
      {formError ? <Notice kind="error">{formError}</Notice> : null}
      {violations.length ? (
        <Notice kind="error">
          <ul className="list-disc ps-5">
            {violations.map((v, i) => (
              <li key={i}>
                <BidiText text={v.message} />
              </li>
            ))}
          </ul>
        </Notice>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={T.form.id} error={errors.project_id} hint={editing ? T.form.idFixed : T.form.idExample}>
          {(a) => <input {...a} dir="ltr" name="project_id" className={`${inputClass} text-start`} value={d.project_id} readOnly={editing} onChange={(e) => set('project_id')(e.target.value)} autoComplete="off" />}
        </Field>
        <Field label={T.form.type} error={errors.work_type}>
          {(a) => (
            <select {...a} name="work_type" className={inputClass} value={d.work_type} onChange={(e) => set('work_type')(e.target.value)}>
              <option value="">{T.common.chooseType}</option>
              {WORK_TYPES.map((t) => (
                <option key={t} value={t}>
                  {WORK_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
          )}
        </Field>
        <div className="sm:col-span-2">
          <Field label={T.form.name} error={errors.project_name}>
            {(a) => <input {...a} name="project_name" className={inputClass} value={d.project_name} onChange={(e) => set('project_name')(e.target.value)} />}
          </Field>
        </div>
        <Field label={T.form.dig} error={errors.requires_excavation} hint={T.form.digHint}>
          {(a) => (
            <select {...a} name="requires_excavation" className={inputClass} value={d.requires_excavation} onChange={(e) => set('requires_excavation')(e.target.value)}>
              {EXCAVATION_VALUES.map((v) => (
                <option key={v} value={v}>
                  {EXCAVATION_LABELS[v]}
                </option>
              ))}
            </select>
          )}
        </Field>
        {isAdmin ? (
          <Field label={T.form.owner} error={errors.agency_id}>
            {(a) => (
              <select {...a} name="agency_id" className={inputClass} value={d.agency_id} onChange={(e) => set('agency_id')(e.target.value)}>
                <option value="">{T.common.chooseAgency}</option>
                {agencies.map((ag) => (
                  <option key={ag.agency_id} value={ag.agency_id}>
                    {ag.name}
                  </option>
                ))}
                <option value="__new">{T.form.newAgency}</option>
              </select>
            )}
          </Field>
        ) : (
          <Field label={T.form.owner} hint={T.form.ownerFixed}>
            {(a) => <input {...a} className={inputClass} value={user.agency_name ?? ''} readOnly />}
          </Field>
        )}
        {isAdmin && d.agency_id === '__new' ? (
          <Field label={T.form.newAgencyName} error={errors.agency_id}>
            {(a) => <input {...a} className={inputClass} value={d.agency_new} onChange={(e) => set('agency_new')(e.target.value)} />}
          </Field>
        ) : null}
        <Field label={T.form.segment} error={errors.road_segment_id}>
          {(a) => (
            <select {...a} name="road_segment_id" className={inputClass} value={d.road_segment_id} onChange={(e) => set('road_segment_id')(e.target.value)}>
              <option value="">{T.common.chooseSegment}</option>
              {segments.map((s) => (
                <option key={s.road_segment_id} value={s.road_segment_id}>
                  <bdi>{s.segment_name}</bdi> ({s.road_segment_id})
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label={T.form.start} error={errors.start_date}>
          {(a) => <input {...a} type="date" name="start_date" className={inputClass} value={d.start_date} onChange={(e) => set('start_date')(e.target.value)} />}
        </Field>
        <Field label={T.form.end} error={errors.end_date}>
          {(a) => <input {...a} type="date" name="end_date" className={inputClass} value={d.end_date} onChange={(e) => set('end_date')(e.target.value)} />}
        </Field>
        <div className="sm:col-span-2">
          <Field label={T.form.notes} error={errors.notes} hint={T.form.notesHint}>
            {(a) => <textarea {...a} name="notes" rows={2} className={`${inputClass} py-2`} value={d.notes} onChange={(e) => set('notes')(e.target.value)} />}
          </Field>
        </div>
      </div>

      {preview ? (
        <div className="rounded-[var(--radius-md)] border border-line bg-paper p-3 text-[14px]" data-testid="project-preview">
          <p className="font-semibold text-ink">{T.form.preview}</p>
          {preview.added.length + preview.removed.length + preview.violations.length === 0 ? <p className="text-muted">{T.form.noChange}</p> : null}
          <ul className="mt-1 flex flex-col gap-1">
            {preview.added.map((c) => (
              <li key={c.key} className={c.priority === 'high' ? 'text-high' : 'text-medium'}>
                {T.form.newAlert} {c.title} (<Ltr>{c.project_ids.join(' / ')}</Ltr>)
              </li>
            ))}
            {preview.removed.map((c) => (
              <li key={c.key} className="text-clear">
                {T.form.clears} {c.title}
              </li>
            ))}
            {preview.violations.map((v, i) => (
              <li key={i} className="text-high">
                {T.form.violates} <BidiText text={v.message} />
              </li>
            ))}
          </ul>
          <p className="mt-1 text-[13px] text-muted">{T.form.previewNote}</p>
        </div>
      ) : null}

      <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-4">
        <Button
          onClick={(e) => {
            const el = e.currentTarget;
            if (confirmLeave()) closeDialogFrom(el);
          }}
        >
          {T.common.cancel}
        </Button>
        <Button busy={busy === 'preview'} disabled={busy === 'save'} onClick={() => void runPreview()}>
          <Eye aria-hidden className="size-4" />
          {T.form.previewBtn}
        </Button>
        <Button type="submit" variant="primary" busy={busy === 'save'}>
          {editing ? T.form.saveEdits : T.form.addBtn}
        </Button>
      </div>
    </form>
  );
}
