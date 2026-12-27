import { Bot, FlaskConical, Search } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import type { AlertView, ScheduleChange, ScheduleOptionsResult, VisibleProject } from '../../../shared/types';
import { validateDateRange } from '../../../shared/validation';
import { api, errorText, type AssistantAnswer } from '../api';
import { AssistantAnswerView } from './AssistantPanel';
import { ScheduleChangeCard } from './ScheduleChangeCard';
import { BidiText, Button, Field, inputClass, LoadingBlock, Ltr, Notice, StatusBadge } from './ui';
import { T } from '../i18n';

/** "Try a solution" panel: deterministic alternatives within a delay window, or a manual schedule simulation. Nothing is saved automatically. */
export function OptionsPanel({ projects, initialProjectId, alert }: { projects: VisibleProject[]; initialProjectId?: string | null; alert?: AlertView }) {
  const editable = projects.filter((p) => p.editable);
  const startId = initialProjectId && editable.some((p) => p.project_id === initialProjectId) ? initialProjectId : null;
  const [projectId, setProjectId] = useState(startId ?? editable[0]?.project_id ?? '');
  const [maxDelay, setMaxDelay] = useState(30);
  const [result, setResult] = useState<ScheduleOptionsResult | null>(null);
  const [manual, setManual] = useState<ScheduleChange | null>(null);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [busy, setBusy] = useState<'options' | 'manual' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [manualErrors, setManualErrors] = useState<{ start_date?: string; end_date?: string }>({});
  // The assistant explains the computed alternatives (Gemini or demo mode) and changes nothing
  const [explain, setExplain] = useState<{ busy: boolean; answer: AssistantAnswer | null; error: string | null }>({ busy: false, answer: null, error: null });

  async function explainOptions() {
    if (!result || explain.busy) return;
    setExplain({ busy: true, answer: null, error: null });
    try {
      const answer = await api.askAssistant({
        question: T.options.explainQ,
        alert_key: alert?.key ?? null,
        project_id: result.project_id,
        max_delay: maxDelay,
      });
      setExplain({ busy: false, answer, error: null });
    } catch (e) {
      setExplain({ busy: false, answer: null, error: errorText(e, T.common.assistantUnreachable) });
    }
  }

  const project = projects.find((p) => p.project_id === projectId);
  const autoLoading = Boolean(startId) && projectId === startId && !result && !error;

  // When opened from an alert: search directly in its context instead of starting from scratch
  useEffect(() => {
    if (!startId) return;
    let active = true;
    api.options(startId, 30).then(
      (r) => active && setResult(r),
      (e: unknown) => active && setError(errorText(e)),
    );
    return () => {
      active = false;
    };
  }, [startId]);

  async function findOptions(e?: FormEvent) {
    e?.preventDefault();
    if (!projectId) return;
    setBusy('options');
    setError(null);
    setManual(null);
    try {
      setResult(await api.options(projectId, maxDelay));
    } catch (err) {
      setResult(null);
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  async function simulate(e: FormEvent) {
    e.preventDefault();
    const errs = validateDateRange(start, end);
    setManualErrors(errs);
    if (Object.keys(errs).length || !projectId) return;
    setBusy('manual');
    setError(null);
    try {
      setManual(await api.simulate(projectId, start, end));
    } catch (err) {
      setManual(null);
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  if (editable.length === 0) {
    return <Notice kind="info">{T.options.noOwned}</Notice>;
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {alert ? (
        <div className="rounded-[var(--radius-md)] border border-line bg-paper p-3 text-[14px]" data-testid="options-context">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={alert.priority} />
            <span className="font-semibold text-ink">{alert.title}</span>
          </div>
          <ul className="mt-1 flex flex-col gap-0.5 text-muted">
            {alert.projects.map((p) => (
              <li key={p.project_id}>
                <Ltr className="font-semibold text-ink">{p.project_id}</Ltr> <bdi>{p.agency}</bdi>: {T.options.projectRange} <Ltr>{p.start_date}</Ltr> {T.common.to} <Ltr>{p.end_date}</Ltr>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <form onSubmit={findOptions} className="grid items-end gap-3 sm:grid-cols-[1fr_9rem_auto]">
        <Field label={T.options.projectToMove}>
          {(a) => (
            <select
              {...a}
              className={inputClass}
              value={projectId}
              onChange={(e) => {
                setProjectId(e.target.value);
                setResult(null);
                setManual(null);
              }}
            >
              {editable.map((p) => (
                <option key={p.project_id} value={p.project_id}>
                  {p.project_id}: <bdi>{p.project_name}</bdi>
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label={T.options.maxDelay} hint={T.options.maxDelayHint}>
          {(a) => (
            <input
              {...a}
              type="number"
              min={1}
              max={90}
              className={inputClass}
              value={maxDelay}
              onChange={(e) => setMaxDelay(Math.min(90, Math.max(1, Number(e.target.value) || 1)))}
            />
          )}
        </Field>
        <Button type="submit" variant="primary" busy={busy === 'options'}>
          <Search aria-hidden className="size-4" />
          {T.options.find}
        </Button>
      </form>
      {project ? (
        <p className="text-[14px] text-muted">
          <BidiText text={T.options.current(project.start_date, project.end_date, maxDelay)} />
        </p>
      ) : null}

      {error ? <Notice kind="error">{error}</Notice> : null}
      {autoLoading ? <LoadingBlock className="h-32" label={T.options.computing} /> : null}

      {result ? (
        <div className="flex flex-col gap-3" data-testid="options-result">
          <p className="text-[14px] text-body">
            <BidiText text={T.options.baseline(result.project_id, result.baseline.related_high, result.baseline.related_overlap_days)} />
          </p>
          {result.message ? <Notice kind="info">{result.message}</Notice> : null}
          {result.options.length ? (
            <div className="flex flex-col gap-2 rounded-[var(--radius-md)] border border-line bg-paper p-3" data-testid="options-explain">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[14px] text-muted">{T.options.explainNote}</p>
                <Button size="sm" busy={explain.busy} onClick={() => void explainOptions()}>
                  <Bot aria-hidden className="size-4" />
                  {T.options.explain}
                </Button>
              </div>
              {explain.error ? <Notice kind="error">{explain.error}</Notice> : null}
              {explain.answer ? <AssistantAnswerView answer={explain.answer} showOptions={false} /> : null}
            </div>
          ) : null}
          {result.options.map((o, i) => (
            <ScheduleChangeCard key={o.scenario_id} change={o} rank={i + 1} onApplied={() => void findOptions()} />
          ))}
          {result.excluded.length ? (
            <details className="text-[14px] text-muted">
              <summary className="cursor-pointer font-semibold text-ink">{T.options.excluded}</summary>
              <ul className="mt-1 list-disc ps-5">
                {result.excluded.map((x) => (
                  <li key={x.reason}>
                    {x.reason}: {x.count}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      ) : null}

      <details className="rounded-xl border border-line bg-paper p-3">
        <summary className="cursor-pointer text-[14px] font-semibold text-ink">
          <FlaskConical aria-hidden className="me-1 inline size-4" />
          {T.options.manual}
        </summary>
        <form onSubmit={simulate} noValidate className="mt-3 grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]">
          <Field label={T.options.proposedStart} error={manualErrors.start_date}>
            {(a) => <input {...a} type="date" className={inputClass} value={start} onChange={(e) => setStart(e.target.value)} />}
          </Field>
          <Field label={T.options.proposedEnd} error={manualErrors.end_date}>
            {(a) => <input {...a} type="date" className={inputClass} value={end} onChange={(e) => setEnd(e.target.value)} />}
          </Field>
          <Button type="submit" busy={busy === 'manual'}>
            {T.options.run}
          </Button>
        </form>
        {manual ? (
          <div className="mt-3">
            <ScheduleChangeCard change={manual} />
          </div>
        ) : null}
      </details>
    </div>
  );
}
