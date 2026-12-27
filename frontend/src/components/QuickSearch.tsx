import { FileText, FolderKanban, LayoutDashboard, Search, TriangleAlert } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { WORK_TYPE_LABELS, type AlertView, type VisibleProject } from '../../../shared/types';
import { api } from '../api';
import { navigate } from '../router';
import { useNavItems } from './Shell';
import { Dialog, Ltr } from './ui';
import { T } from '../i18n';

interface Result {
  id: string;
  group: 'pages' | 'projects' | 'alerts';
  title: string;
  subtitle?: string;
  Icon: typeof Search;
  go: () => void;
}

const norm = (s: string) =>
  s
    .normalize('NFKC')
    .replace(/[إأآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .toLowerCase();

/** Quick search (Ctrl/⌘+K): the pages, projects and alerts the account may access. */
export function QuickSearch({ open, onClose }: { open: boolean; onClose: () => void }) {
  const nav = useNavItems();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [data, setData] = useState<{ projects: VisibleProject[]; alerts: AlertView[] } | null>(null);
  const [error, setError] = useState(false);
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  // Data is fetched only when the search opens
  useEffect(() => {
    if (!open) return;
    let alive = true;
    Promise.all([api.projects(), api.alerts()]).then(
      ([projects, alerts]) => alive && setData({ projects, alerts }),
      () => alive && setError(true),
    );
    const t = setTimeout(() => inputRef.current?.focus(), 20);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [open]);

  const results = useMemo<Result[]>(() => {
    const q = norm(query.trim());
    const match = (...parts: string[]) => !q || norm(parts.join(' ')).includes(q);
    const pages: Result[] = nav
      .filter((n) => match(n.label))
      .map((n) => ({ id: `page:${n.path}`, group: 'pages', title: n.label, Icon: n.Icon ?? LayoutDashboard, go: () => navigate(n.path) }));
    const projects: Result[] = (data?.projects ?? [])
      .filter((p) => q && match(p.project_id, p.project_name, p.agency, WORK_TYPE_LABELS[p.work_type], p.road_segment_id))
      .slice(0, 6)
      .map((p) => ({
        id: `project:${p.project_id}`,
        group: 'projects',
        title: `${p.project_id} — ${p.project_name}`,
        subtitle: `${p.agency}${T.common.listSep}${WORK_TYPE_LABELS[p.work_type]}`,
        Icon: FolderKanban,
        go: () => navigate('/', { project: p.project_id, segment: p.road_segment_id }),
      }));
    const alerts: Result[] = (data?.alerts ?? [])
      .filter((a) => match(a.title, a.project_ids.join(' '), a.segment_name, q === norm(T.search.conflictWord) ? a.title : ''))
      .slice(0, 6)
      .map((a) => ({
        id: `alert:${a.key}`,
        group: 'alerts',
        title: a.title,
        subtitle: `${a.segment_name} — ${a.project_ids.join(' / ')}`,
        Icon: a.priority === 'high' ? TriangleAlert : FileText,
        go: () => navigate('/', { key: a.key, segment: a.road_segment_id }),
      }));
    // Searching by project ID (e.g. P02) ranks the project above alerts
    const idQuery = /^[a-z]\d+$/i.test(query.trim());
    return (idQuery ? [...projects, ...alerts, ...pages] : [...alerts, ...projects, ...pages]).slice(0, 16);
  }, [query, data, nav]);

  const choose = (r: Result | undefined) => {
    if (!r) return;
    onClose();
    setQuery('');
    r.go();
  };

  function onKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => Math.min(i + 1, results.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      choose(results[Math.min(active, results.length - 1)]);
    }
  }

  let lastGroup = '';
  return (
    <Dialog open={open} onClose={onClose} title={T.search.title} wide>
      <div className="flex flex-col gap-3" data-testid="quick-search">
        <div className="flex items-center gap-2 rounded-[var(--radius-md)] border-2 border-accent/60 bg-surface px-3 focus-within:border-accent">
          <Search aria-hidden className="size-5 text-accent" />
          <input
            ref={inputRef}
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={results[active] ? `qs-${active}` : undefined}
            aria-label={T.search.aria}
            placeholder={T.search.placeholder}
            className="min-h-12 flex-1 bg-transparent text-[16px] outline-none"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={onKey}
          />
          <kbd className="hidden rounded border border-line px-1.5 text-[13px] text-muted sm:inline">Esc</kbd>
        </div>
        {error ? <p className="text-[14px] text-high">{T.search.loadFailed}</p> : null}
        <ul id={listId} role="listbox" aria-label={T.search.results} className="flex max-h-[55dvh] flex-col overflow-y-auto">
          {results.length === 0 ? (
            <li className="px-3 py-6 text-center text-[14px] text-muted">
              {T.search.noResultsA(query)} <Ltr>P02</Ltr> {T.search.noResultsB}
            </li>
          ) : (
            results.map((r, i) => {
              const header = r.group !== lastGroup ? { pages: T.search.gPages, projects: T.search.gProjects, alerts: T.search.gAlerts }[r.group] : null;
              lastGroup = r.group;
              return (
                <li key={r.id} role="presentation">
                  {header ? <p className="px-3 pt-3 pb-1 text-[13px] font-semibold text-muted">{header}</p> : null}
                  <div
                    id={`qs-${i}`}
                    role="option"
                    aria-selected={i === active}
                    onMouseEnter={() => setActive(i)}
                    onClick={() => choose(r)}
                    className="flex cursor-pointer items-center gap-3 rounded-[var(--radius-md)] px-3 py-2.5 transition-colors duration-150 aria-selected:bg-action-bg aria-selected:text-ink aria-selected:ring-1 aria-selected:ring-accent/40"
                  >
                    <r.Icon aria-hidden className="size-4 shrink-0 text-accent" />
                    <span className="min-w-0">
                      <span className="block truncate text-[15px] font-semibold">{r.title}</span>
                      {r.subtitle ? <span className="block truncate text-[14px] opacity-75">{r.subtitle}</span> : null}
                    </span>
                  </div>
                </li>
              );
            })
          )}
        </ul>
        <p className="text-[13px] text-muted">{T.search.help}</p>
      </div>
    </Dialog>
  );
}
