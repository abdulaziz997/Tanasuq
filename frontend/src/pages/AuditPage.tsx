import { useState } from 'react';
import { api } from '../api';
import { EmptyState, FilterSelect, fmtDateTime, Ltr, Notice, PageHeader, SkeletonRows } from '../components/ui';
import { useLoad } from '../hooks';
import { AUDIT_ACTIONS, FIELD_LABELS, formatValue, systemText } from '../labels';
import { useSession } from '../session';
import { T } from '../i18n';

export function AuditPage() {
  const { isAdmin, dataVersion } = useSession();
  const load = useLoad(() => api.audit(300), dataVersion);
  const [action, setAction] = useState('');
  const rows = (load.data ?? []).filter((r) => !action || r.action === action);
  const actions = [...new Set((load.data ?? []).map((r) => r.action))];

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={T.audit.title}
        description={isAdmin ? T.audit.descAdmin : T.audit.descAgency}
      />
      <div className="max-w-xs rounded-[var(--radius-xl)] border border-line bg-surface p-4 shadow-sm">
        <FilterSelect label={T.audit.action} value={action} onChange={setAction} options={actions.map((a) => [a, AUDIT_ACTIONS[a] ?? a])} />
      </div>
      {load.error ? <Notice kind="error">{load.error}</Notice> : null}
      {!load.data ? (
        <SkeletonRows rows={5} label={T.audit.loading} />
      ) : rows.length === 0 ? (
        <EmptyState title={T.audit.empty} />
      ) : (
        <ol className="flex flex-col gap-2" data-testid="audit-list">
          {rows.map((r) => (
            <li key={r.id} className="rounded-[var(--radius-lg)] border border-line border-s-4 border-s-line-strong bg-surface px-4 py-3.5 text-[15px] shadow-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p>
                  <span className="font-semibold text-ink">{AUDIT_ACTIONS[r.action] ?? r.action}</span>
                  {r.entity_id ? (
                    <>
                      {' '}
                      <Ltr className="text-muted">{r.entity_id}</Ltr>
                    </>
                  ) : null}
                  <span className="text-muted"> — {r.actor_name ? systemText(r.actor_name) : null}</span>
                </p>
                <time className="text-[14px] text-muted" dateTime={r.at}>
                  {fmtDateTime(r.at)}
                </time>
              </div>
              {Object.keys(r.changes).length ? (
                <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[14px]">
                  {Object.entries(r.changes).map(([k, v]) => (
                    <div key={k} className="contents">
                      <dt className="text-muted">{FIELD_LABELS[k] ?? k}</dt>
                      <dd>
                        {v.before !== undefined ? (
                          <>
                            <span className="text-muted line-through decoration-muted/50">{formatValue(v.before)}</span>
                            {' ← '}
                          </>
                        ) : null}
                        <span>{formatValue(v.after)}</span>
                      </dd>
                    </div>
                  ))}
                </dl>
              ) : null}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
