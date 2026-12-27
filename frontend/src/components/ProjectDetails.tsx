import { Plus, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { CONSTRAINT_LABELS, CONSTRAINT_TYPES, WORK_TYPE_LABELS, type ConstraintDetail, type ConstraintSummary, type ConstraintType, type VisibleProject } from '../../../shared/types';
import { api, ApiRequestError, errorText } from '../api';
import { useLoad } from '../hooks';
import { useSession } from '../session';
import { BidiText, Button, Field, inputClass, LoadingBlock, Ltr, Notice } from './ui';
import { T } from '../i18n';

const isDetailed = (c: ConstraintDetail | ConstraintSummary): c is ConstraintDetail => 'reason' in c;

function describe(c: ConstraintSummary) {
  return (
    <>
      {CONSTRAINT_LABELS[c.type]}
      {c.date_value ? (
        <>
          {' '}
          <Ltr>{c.date_value}</Ltr>
        </>
      ) : null}
      {c.depends_on_project_id ? (
        <>
          {' '}
          <Ltr>{c.depends_on_project_id}</Ltr>
        </>
      ) : null}
    </>
  );
}

/** Project details and confirmed constraints. The original text and reason are visible to the project's agency and admins only. */
export function ProjectDetails({ projectId, projects, showSummary = true }: { projectId: string; projects: VisibleProject[]; showSummary?: boolean }) {
  const { flash, bumpData, dataVersion } = useSession();
  const [nonce, setNonce] = useState(0);
  const load = useLoad(() => api.project(projectId), `${projectId}-${dataVersion}-${nonce}`);
  const [type, setType] = useState<ConstraintType>('fixed_schedule');
  const [dateValue, setDateValue] = useState('');
  const [dependsOn, setDependsOn] = useState('');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removeReason, setRemoveReason] = useState<Record<number, string>>({});

  if (load.error) return <Notice kind="error">{load.error}</Notice>;
  if (!load.data) return <LoadingBlock />;
  const { project: p, constraints, constraints_detailed, dependents, violations } = load.data;

  async function add(e: FormEvent) {
    e.preventDefault();
    setBusy('add');
    setError(null);
    setErrors({});
    try {
      await api.addConstraint(projectId, { type, date_value: dateValue || null, depends_on_project_id: dependsOn || null, reason });
      setReason('');
      setDateValue('');
      setDependsOn('');
      flash({ kind: 'success', text: T.details.confirmed(CONSTRAINT_LABELS[type], projectId) });
      bumpData();
      setNonce((n) => n + 1);
    } catch (err) {
      setError(errorText(err));
      if (err instanceof ApiRequestError && err.fields) setErrors(err.fields);
    } finally {
      setBusy(null);
    }
  }

  async function remove(id: number) {
    setBusy(`rm${id}`);
    setError(null);
    try {
      await api.removeConstraint(id, removeReason[id] ?? '');
      flash({ kind: 'success', text: T.details.removed });
      bumpData();
      setNonce((n) => n + 1);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-col gap-4" data-testid="project-details">
      {showSummary ? (
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[14px]">
        <dt className="text-muted">{T.details.id}</dt>
        <dd>
          <Ltr className="font-semibold">{p.project_id}</Ltr>
        </dd>
        <dt className="text-muted"><bdi>{T.common.agency}</bdi></dt>
        <dd><bdi>{p.agency}</bdi></dd>
        <dt className="text-muted">{T.common.type}</dt>
        <dd>{WORK_TYPE_LABELS[p.work_type]}</dd>
        <dt className="text-muted">{T.common.segment}</dt>
        <dd>
          <Ltr>{p.road_segment_id}</Ltr>
        </dd>
        <dt className="text-muted">{T.details.schedule}</dt>
        <dd>
          <Ltr>{p.start_date}</Ltr> {T.common.to} <Ltr>{p.end_date}</Ltr>
        </dd>
        {p.notes !== undefined ? (
          <>
            <dt className="text-muted">{T.common.internalNotes}</dt>
            <dd className="whitespace-pre-wrap">{p.notes || '—'}</dd>
          </>
        ) : null}
      </dl>
      ) : null}
      {showSummary && p.notes === undefined ? <p className="text-[14px] text-muted">{T.details.summaryOnly}</p> : null}

      <div>
        {showSummary ? <h3 className="text-[16px] font-bold">{T.details.confirmedTitle}</h3> : null}
        {constraints.length === 0 ? (
          <p className="mt-1 text-[14px] text-muted">{T.details.none}</p>
        ) : (
          <ul className="mt-2 flex flex-col gap-2">
            {constraints.map((c) => (
              <li key={c.constraint_id} className="rounded-lg border border-line-soft p-3 text-[14px]" data-testid="constraint">
                <p className="font-semibold text-ink">{describe(c)}</p>
                {isDetailed(c) ? (
                  <>
                    {c.reason ? <p className="text-muted">
                        {T.details.reason} {c.reason}
                      </p> : null}
                    {c.source_excerpt ? (
                      <blockquote className="mt-1 border-s-2 border-line ps-2 text-[14px] text-muted">
                        «{c.source_excerpt}»{c.source_page ? T.details.pageAbbr(c.source_page) : ''}
                      </blockquote>
                    ) : null}
                    {p.editable ? (
                      <div className="mt-2 flex flex-wrap items-end gap-2">
                        <label className="flex min-w-0 flex-1 flex-col gap-1 text-[14px]">
                          {T.details.changeReason}
                          <input
                            className={`${inputClass} min-h-9 lg:min-h-9`}
                            value={removeReason[c.constraint_id] ?? ''}
                            onChange={(e) => setRemoveReason((r) => ({ ...r, [c.constraint_id]: e.target.value }))}
                          />
                        </label>
                        <Button size="sm" variant="danger" busy={busy === `rm${c.constraint_id}`} disabled={(removeReason[c.constraint_id] ?? '').trim().length < 3} onClick={() => void remove(c.constraint_id)}>
                          <Trash2 aria-hidden className="size-4" />
                          {T.details.deleteConstraint}
                        </Button>
                      </div>
                    ) : null}
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {!constraints_detailed && constraints.length ? <p className="mt-1 text-[14px] text-muted">{T.details.structuredOnly}</p> : null}
        {dependents.length ? (
          <p className="mt-2 text-[14px] text-muted">
            {T.details.dependents}{' '}
            {dependents.map((d) => (
              <Ltr key={d.constraint_id} className="me-1 font-semibold">
                {d.project_id}
              </Ltr>
            ))}
          </p>
        ) : null}
        {violations.length ? (
          <div className="mt-2">
            <Notice kind="warning">
              <ul className="list-disc ps-5">
                {violations.map((v, i) => (
                  <li key={i}>
                    <BidiText text={v.message} />
                  </li>
                ))}
              </ul>
            </Notice>
          </div>
        ) : null}
      </div>

      {p.editable ? (
        <form onSubmit={add} noValidate className="flex flex-col gap-3 rounded-xl border border-line bg-paper p-3">
          <p className="font-semibold text-ink">{T.details.addConstraint}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={T.details.constraintType} error={errors.type}>
              {(a) => (
                <select {...a} className={inputClass} value={type} onChange={(e) => setType(e.target.value as ConstraintType)}>
                  {CONSTRAINT_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {CONSTRAINT_LABELS[t]}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            {type === 'earliest_start' || type === 'latest_finish' ? (
              <Field label={T.details.date} error={errors.date_value}>
                {(a) => <input {...a} type="date" className={inputClass} value={dateValue} onChange={(e) => setDateValue(e.target.value)} />}
              </Field>
            ) : null}
            {type === 'depends_on' ? (
              <Field label={T.details.prevProject} error={errors.depends_on_project_id}>
                {(a) => (
                  <select {...a} className={inputClass} value={dependsOn} onChange={(e) => setDependsOn(e.target.value)}>
                    <option value="">{T.details.chooseProject}</option>
                    {projects
                      .filter((x) => x.project_id !== projectId)
                      .map((x) => (
                        <option key={x.project_id} value={x.project_id}>
                          {x.project_id}: <bdi>{x.project_name}</bdi>
                        </option>
                      ))}
                  </select>
                )}
              </Field>
            ) : null}
            <div className="sm:col-span-2">
              <Field label={T.details.reasonRef}>
                {(a) => <input {...a} className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} />}
              </Field>
            </div>
          </div>
          {error ? <Notice kind="error">{error}</Notice> : null}
          <div>
            <Button type="submit" variant="primary" size="sm" busy={busy === 'add'}>
              <Plus aria-hidden className="size-4" />
              {T.details.confirm}
            </Button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
