import { Bot, CircleAlert, ListChecks, Send, Sparkles } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, errorText, type AssistantAnswer, type AssistantStatus } from '../api';
import { href } from '../router';
import { useSession } from '../session';
import { BidiText, Button, Ltr, Notice } from './ui';
import { T } from '../i18n';

export const MAX_QUESTION = 500;

/** Starter questions in the UI language (built at render time) */
const contextStarters = () => [
  { label: T.assistant.sExplain, text: T.assistant.sExplainQ },
  { label: T.assistant.sCompare, text: T.assistant.sCompareQ },
  { label: T.assistant.sSteps, text: T.assistant.sStepsQ },
];
const generalStarters = () => [
  { label: T.assistant.sSummary, text: T.assistant.sSummaryQ },
  { label: T.assistant.sWhere, text: T.assistant.sWhereQ },
];

/** Assistant connection state: "assistant connected" or "demo mode" */
export function AssistantStatusBadge({ status }: { status: AssistantStatus }) {
  const live = status.mode === 'gemini';
  return (
    <span
      data-testid="assistant-status"
      data-mode={status.mode}
      title={status.reason ?? undefined}
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[14px] font-semibold ${live ? 'border-clear/40 bg-clear-bg text-clear' : 'border-medium/40 bg-medium-bg text-medium'}`}
    >
      <span aria-hidden className={`size-2 rounded-full ${live ? 'bg-clear' : 'bg-medium'}`} />
      {status.label}
      {live && status.model ? <Ltr className="font-normal opacity-80">({status.model})</Ltr> : null}
    </span>
  );
}

/** Assistant reply: summary, points, steps and the IDs of the projects it relies on */
export function AssistantAnswerView({ answer, showOptions = true }: { answer: AssistantAnswer; showOptions?: boolean }) {
  return (
    <div className="flex flex-col gap-2.5" data-testid="assistant-reply" data-source={answer.source}>
      {answer.notice ? (
        <Notice kind="warning">
          <span className="flex items-start gap-1.5">
            <CircleAlert aria-hidden className="mt-1 size-4 shrink-0" />
            {answer.notice}
          </span>
        </Notice>
      ) : null}
      <div className="rounded-2xl rounded-se-sm border border-line bg-surface px-4 py-3 text-[15px] leading-relaxed text-body">
        <p className="mb-1.5 flex flex-wrap items-center gap-2 text-[13px] text-muted">
          <Bot aria-hidden className="size-4" />
          {answer.source === 'gemini' ? (
            <>
              {T.assistant.fromGemini} <Ltr>({answer.model})</Ltr>
            </>
          ) : (
            T.assistant.demoReply
          )}
        </p>
        <p className="font-semibold text-ink">
          <BidiText text={answer.summary} />
        </p>
        {answer.points.length ? (
          <ul className="mt-2 flex list-disc flex-col gap-1 ps-5">
            {answer.points.map((p, i) => (
              <li key={i}>
                <BidiText text={p} />
              </li>
            ))}
          </ul>
        ) : null}
        {answer.steps.length ? (
          <>
            <p className="mt-3 flex items-center gap-1.5 font-semibold text-ink">
              <ListChecks aria-hidden className="size-4 text-action" />
              {T.assistant.steps}
            </p>
            <ol className="mt-1 flex list-decimal flex-col gap-1 ps-5">
              {answer.steps.map((s, i) => (
                <li key={i}>
                  <BidiText text={s} />
                </li>
              ))}
            </ol>
          </>
        ) : null}
        {answer.project_ids.length ? (
          <p className="mt-3 flex flex-wrap items-center gap-1.5 text-[14px] text-muted" data-testid="assistant-sources">
            {T.assistant.basedOn}
            {answer.project_ids.map((id) => (
              <a key={id} href={href('/projects/view', { id })} className="rounded-full border border-line bg-paper px-2 font-semibold text-ink hover:border-accent">
                <Ltr>{id}</Ltr>
              </a>
            ))}
          </p>
        ) : null}
      </div>
      {showOptions && answer.options.length ? (
        <div className="rounded-[var(--radius-md)] border border-line bg-paper p-3 text-[14px]" data-testid="assistant-options">
          <p className="font-semibold text-ink">{T.assistant.computedOptions}</p>
          <ol className="mt-1 flex list-decimal flex-col gap-1 ps-5">
            {answer.options.map((o, i) => (
              <li key={i}>
                <Ltr className="font-semibold">{o.project_after.project_id}</Ltr>: <Ltr>{o.project_after.start_date}</Ltr> – <Ltr>{o.project_after.end_date}</Ltr> {T.assistant.delay(o.delay_days)} — {o.outcome_label}
              </li>
            ))}
          </ol>
        </div>
      ) : null}
    </div>
  );
}

type Turn = { role: 'user'; text: string } | { role: 'assistant'; answer: AssistantAnswer } | { role: 'error'; text: string };

export function AssistantPanel({ context }: { context?: { alert_key?: string | null; project_id?: string | null } }) {
  const { ai } = useSession();
  const [status, setStatus] = useState<AssistantStatus>(ai.assistant);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const hasContext = Boolean(context?.alert_key || context?.project_id);

  useEffect(() => {
    let alive = true;
    api.assistantStatus().then(
      (s) => alive && setStatus(s),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, []);

  async function send(message: string) {
    const m = message.trim();
    if (!m || busy || m.length > MAX_QUESTION) return;
    setTurns((t) => [...t, { role: 'user', text: m }]);
    setText('');
    setBusy(true);
    try {
      const answer = await api.askAssistant({ question: m, alert_key: context?.alert_key ?? null, project_id: context?.project_id ?? null });
      setTurns((t) => [...t, { role: 'assistant', answer }]);
      setStatus(await api.assistantStatus());
    } catch (e) {
      setTurns((t) => [...t, { role: 'error', text: errorText(e, T.common.assistantUnreachable) }]);
    } finally {
      setBusy(false);
      requestAnimationFrame(() => endRef.current?.scrollIntoView({ block: 'end' }));
    }
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void send(text);
  };
  const starters = hasContext ? contextStarters() : generalStarters();
  const over = text.length > MAX_QUESTION;

  return (
    <div className="flex min-h-full flex-col gap-3" data-testid="assistant">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <AssistantStatusBadge status={status} />
        {context?.alert_key || context?.project_id ? (
          <p className="text-[14px] text-muted">
            {T.assistant.context}{' '}
            {context.alert_key ? (
              <>
                {T.assistant.contextAlert} <Ltr>{context.alert_key.split('|').slice(0, 2).join(' / ')}</Ltr>
              </>
            ) : null}
            {context.project_id && !context.alert_key ? (
              <>
                {T.assistant.contextProject} <Ltr>{context.project_id}</Ltr>
              </>
            ) : null}
          </p>
        ) : null}
      </div>
      {status.mode === 'demo' ? <p className="text-[14px] text-muted">{status.reason ? `${status.reason} ` : ''}
          {T.assistant.demoNote}</p> : null}

      <div className="flex flex-1 flex-col gap-3" aria-live="polite">
        {turns.length === 0 ? (
          <div className="rounded-[var(--radius-lg)] border border-line bg-paper/60 p-4">
            <p className="flex items-center gap-2 text-[17px] font-bold text-ink">
              <Bot aria-hidden className="size-5 text-action" />
              {hasContext ? T.assistant.askAlert : T.assistant.askGeneral}
            </p>
            <p className="mt-1 text-[14px] text-muted">
              {T.assistant.intro} {T.assistant.answersInLang}
            </p>
          </div>
        ) : null}
        {turns.map((t, i) =>
          t.role === 'user' ? (
            <div key={i} className="max-w-[85%] self-start rounded-2xl rounded-ss-sm bg-charcoal px-4 py-2.5 text-[15px] text-white">
              {t.text}
            </div>
          ) : t.role === 'error' ? (
            <Notice key={i} kind="error">
              {t.text}
            </Notice>
          ) : (
            <AssistantAnswerView key={i} answer={t.answer} />
          ),
        )}
        {busy ? (
          <p role="status" className="flex items-center gap-2 text-[14px] text-muted">
            <Sparkles aria-hidden className="size-4 animate-pulse text-action" />
            {status.mode === 'demo' ? T.assistant.readingDemo : T.assistant.reading}
          </p>
        ) : null}
        <div ref={endRef} />
      </div>

      <div className="sticky bottom-0 flex flex-col gap-2 border-t border-line bg-surface pt-3 pb-4 md:pb-6">
        <div className="flex flex-wrap gap-2">
          {starters.map((s) => (
            <Button key={s.label} size="sm" disabled={busy} onClick={() => void send(s.text)}>
              {s.label}
            </Button>
          ))}
        </div>
        <form onSubmit={submit} className="flex items-end gap-2">
          <label className="sr-only" htmlFor="assistant-input">
            {T.assistant.yourQuestion}
          </label>
          <textarea
            id="assistant-input"
            rows={2}
            value={text}
            aria-invalid={over}
            aria-describedby="assistant-count"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void send(text);
              }
            }}
            placeholder={hasContext ? T.assistant.phAlert : T.assistant.phGeneral}
            className="min-h-11 flex-1 resize-none rounded-[10px] border border-line-strong/80 bg-field px-3 py-2 text-[15px] aria-[invalid=true]:border-high"
          />
          <Button type="submit" variant="primary" busy={busy} disabled={over || !text.trim()} aria-label={T.assistant.send}>
            <Send aria-hidden className="size-4 rtl:-scale-x-100" />
          </Button>
        </form>
        <p id="assistant-count" className={`text-[13px] ${over ? 'font-semibold text-high' : 'text-muted'}`}>
          {(status.mode === 'demo' ? T.assistant.counterDemo : T.assistant.counter)(text.length, MAX_QUESTION)}
        </p>
      </div>
    </div>
  );
}
