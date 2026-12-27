import { Printer } from 'lucide-react';
import { CONSTRAINT_LABELS, PRIORITY_LABELS, REVIEW_LABELS, WORK_TYPE_LABELS, type ConstraintDetail, type ConstraintSummary } from '../../../shared/types';
import { api } from '../api';
import { EvidenceTimeline } from '../components/EvidenceTimeline';
import { BrandLogo } from '../components/Brand';
import { BidiText, Button, fmtDateTime, LoadingBlock, Ltr, Notice } from '../components/ui';
import { useLoad } from '../hooks';
import { useRoute } from '../router';
import { T } from '../i18n';

const eventText = (k: string): string => ({ status: T.report.evStatus, reset: T.report.evReset, resolved: T.report.evResolved, reappeared: T.report.evReappeared } as Record<string, string>)[k] ?? k;

/** Coordination report to print or save as PDF from the browser; real data under the same session permissions. */
export function ReportPage() {
  const { params } = useRoute();
  const key = params.get('key') ?? '';
  const load = useLoad(() => api.report(key), key);

  if (load.error) return <div className="p-6"><Notice kind="error">{load.error}</Notice></div>;
  if (!load.data) return <div className="p-6"><LoadingBlock /></div>;
  const { alert, projects, history, applied_scenarios, generated_at, generated_by } = load.data;

  return (
    <div className="mx-auto my-6 max-w-[210mm] rounded-[var(--radius-xl)] border border-line bg-surface px-6 py-8 shadow-md print:m-0 print:rounded-none print:border-0 print:p-0 print:shadow-none md:px-10" data-testid="report">
      <div className="no-print mb-6 flex items-center justify-between gap-2">
        <a href="#/alerts" className="text-[14px] font-semibold text-action-strong underline">
          {T.report.back}
        </a>
        <Button variant="primary" onClick={() => window.print()}>
          <Printer aria-hidden className="size-4" />
          {T.report.print}
        </Button>
      </div>

      <header className="flex items-start justify-between gap-4 border-b-2 border-ink pb-3">
        <div>
          <h1 tabIndex={-1} className="text-[24px] font-bold outline-none">
            {T.report.title(alert.title)}
          </h1>
          <p className="text-[14px] text-muted">
            {T.report.prepared(fmtDateTime(generated_at), generated_by)}
          </p>
        </div>
        <BrandLogo tagline={false} />
      </header>

      <section className="avoid-break mt-5">
        <h2 className="text-[17px] font-bold">{T.report.problem}</h2>
        <p className="mt-1 text-[14px]">
          {PRIORITY_LABELS[alert.priority]} — <bdi>{alert.segment_name}</bdi> (<Ltr>{alert.road_segment_id}</Ltr>). {T.report.followStatus} {REVIEW_LABELS[alert.review_status]}.
        </p>
        <p className="mt-1 text-[14px]">
          <BidiText text={alert.explanation} />
        </p>
        <p className="mt-1 text-[14px] font-semibold">
          {T.report.suggested} <BidiText text={alert.suggestion} />
        </p>
        <div className="mt-3">
          <EvidenceTimeline conflict={alert} />
        </div>
      </section>

      <section className="avoid-break mt-5">
        <h2 className="text-[17px] font-bold">{T.report.projects}</h2>
        <table className="mt-2 w-full border-collapse text-[14px]">
          <thead>
            <tr className="border-b border-line text-muted">
              <th className="py-1.5 text-start">{T.common.project}</th>
              <th className="py-1.5 text-start"><bdi>{T.common.agency}</bdi></th>
              <th className="py-1.5 text-start">{T.common.type}</th>
              <th className="py-1.5 text-start">{T.common.start}</th>
              <th className="py-1.5 text-start">{T.common.end}</th>
              <th className="py-1.5 text-start">{T.report.confirmed}</th>
            </tr>
          </thead>
          <tbody>
            {projects.map(({ project: p, constraints }) => (
              <tr key={p.project_id} className="border-b border-line-soft align-top">
                <td className="py-1.5">
                  <Ltr className="font-semibold">{p.project_id}</Ltr> <bdi>{p.project_name}</bdi>
                  {p.notes ? <p className="text-muted">{p.notes}</p> : null}
                </td>
                <td className="py-1.5">
                  <bdi>{p.agency}</bdi>
                </td>
                <td className="py-1.5">{p.work_type ? WORK_TYPE_LABELS[p.work_type] : ''}</td>
                <td className="py-1.5">
                  <Ltr>{p.start_date}</Ltr>
                </td>
                <td className="py-1.5">
                  <Ltr>{p.end_date}</Ltr>
                </td>
                <td className="py-1.5">
                  {constraints.length === 0
                    ? '—'
                    : constraints.map((c: ConstraintDetail | ConstraintSummary) => (
                        <p key={c.constraint_id}>
                          {CONSTRAINT_LABELS[c.type]} {c.date_value ? <Ltr>{c.date_value}</Ltr> : null}
                          {c.depends_on_project_id ? <Ltr>{c.depends_on_project_id}</Ltr> : null}
                        </p>
                      ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="avoid-break mt-5">
        <h2 className="text-[17px] font-bold">{T.report.scenario}</h2>
        {applied_scenarios.length === 0 ? (
          <p className="mt-1 text-[14px] text-muted">{T.report.noScenario}</p>
        ) : (
          <table className="mt-2 w-full border-collapse text-[14px]">
            <thead>
              <tr className="border-b border-line text-muted">
                <th className="py-1.5 text-start">{T.report.scenarioCol}</th>
                <th className="py-1.5 text-start">{T.common.project}</th>
                <th className="py-1.5 text-start">{T.report.newStart}</th>
                <th className="py-1.5 text-start">{T.report.newEnd}</th>
                <th className="py-1.5 text-start">{T.report.savedOn}</th>
              </tr>
            </thead>
            <tbody>
              {applied_scenarios.map((s) => (
                <tr key={s.scenario_id} className="border-b border-line-soft">
                  <td className="py-1.5"><Ltr>{s.scenario_id}</Ltr></td>
                  <td className="py-1.5"><Ltr>{s.project_id}</Ltr></td>
                  <td className="py-1.5"><Ltr>{s.start_date}</Ltr></td>
                  <td className="py-1.5"><Ltr>{s.end_date}</Ltr></td>
                  <td className="py-1.5">{fmtDateTime(s.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="avoid-break mt-5">
        <h2 className="text-[17px] font-bold">{T.report.notes}</h2>
        {alert.notes.length === 0 && history.length === 0 ? <p className="mt-1 text-[14px] text-muted">{T.report.noNotes}</p> : null}
        <ul className="mt-1 flex flex-col gap-1 text-[14px]">
          {alert.notes.map((n) => (
            <li key={n.note_id}>
              <span className="font-semibold"><bdi>{n.author}</bdi></span>
              {n.agency_name ? ` (${n.agency_name})` : ''}: {n.text} <span className="text-muted">— {fmtDateTime(n.created_at)}</span>
            </li>
          ))}
          {history.map((h, i) => (
            <li key={i} className="text-muted">
              {eventText(h.event)}: {REVIEW_LABELS[h.status as keyof typeof REVIEW_LABELS] ?? h.status} — {fmtDateTime(h.at)}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
