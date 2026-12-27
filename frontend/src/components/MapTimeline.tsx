import { CalendarDays, ChevronDown, ChevronUp, Pause, Play, X } from 'lucide-react';
import { useEffect, useEffectEvent, useId, useState, type CSSProperties, type PointerEvent } from 'react';
import { fromDayNumber, toDayNumber } from '../../../shared/dates';
import { T } from '../i18n';

const STEP_DAYS = 2;
const STEP_MS = 90;

/** Arabic plural forms for projects and alerts */
export const projectsWord = (n: number) => T.timeline.activeProjects(n);
export const alertsWord = (n: number) => T.timeline.alerts(n);

export interface MonthInfo {
  /** YYYY-MM */
  key: string;
  label: string;
  start: number;
  end: number;
}

/** Arabic month name with the year, e.g. January 2027 */
export function monthLabel(key: string) {
  const [y, m] = key.split('-').map(Number);
  return `${T.timeline.months()[(m ?? 1) - 1]} ${y}`;
}

/** Month bounds (YYYY-MM) in days */
export function monthBounds(key: string) {
  const [y, m] = key.split('-').map(Number) as [number, number];
  const start = toDayNumber(`${key}-01`)!;
  const end = Math.round(Date.UTC(y, m, 1) / 86_400_000) - 1;
  return { start, end };
}

/** All months the range spans, including a partial first month */
function monthList(min: number, max: number): MonthInfo[] {
  const out: MonthInfo[] = [];
  const d = new Date(fromDayNumber(min) + 'T00:00:00Z');
  d.setUTCDate(1);
  for (;;) {
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    const { start, end } = monthBounds(key);
    if (start > max) break;
    out.push({ key, label: T.timeline.monthsShort()[d.getUTCMonth()]!, start, end });
    d.setUTCMonth(d.getUTCMonth() + 1);
  }
  return out;
}

const monthOfDay = (day: number) => fromDayNumber(day).slice(0, 7);

/**
 * Map timeline: selecting a day or month shows only the projects active in it and their alerts.
 * LTR axis (oldest left). Collapses to a thin bar; "All periods" clears the filter.
 */
export function MapTimeline({
  minDay,
  maxDay,
  value,
  month,
  onChange,
  onMonth,
  activeProjects,
  activeAlerts,
  periods,
  collapsed,
  onCollapsedChange,
}: {
  minDay: number;
  maxDay: number;
  value: number | null;
  month: string | null;
  onChange: (day: number | null) => void;
  onMonth: (month: string | null) => void;
  activeProjects: number;
  activeAlerts: number;
  periods: { start_date: string; end_date: string }[];
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
}) {
  const [playing, setPlaying] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  const tipId = useId();
  const span = Math.max(1, maxDay - minDay);
  const months = monthList(minDay, maxDay);
  const monthInfo = month ? months.find((m) => m.key === month) ?? null : null;
  const pos = value ?? monthInfo?.start ?? null;

  // Playback steps through the days and stops automatically at the end
  const tick = useEffectEvent(() => {
    const next = (pos ?? minDay - STEP_DAYS) + STEP_DAYS;
    if (next >= maxDay) {
      onChange(maxDay);
      setPlaying(false);
    } else onChange(next);
  });
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(tick, STEP_MS);
    return () => clearInterval(id);
  }, [playing]);

  const pctOf = (d: number) => ((Math.min(maxDay, Math.max(minDay, d)) - minDay) / span) * 100;
  const pct = pos === null ? 0 : pctOf(pos);
  const iso = value === null ? null : fromDayNumber(value);
  const filtered = value !== null || month !== null;

  // Tooltip: the month under the pointer and the number of projects active in it
  const countIn = (key: string) => {
    const { start, end } = monthBounds(key);
    const a = fromDayNumber(start);
    const b = fromDayNumber(end);
    return periods.filter((p) => p.start_date <= b && p.end_date >= a).length;
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    setHover(Math.round(minDay + f * span));
  };
  const tipDay = hover ?? (playing ? null : pos);
  const tipMonth = tipDay === null ? null : monthOfDay(tipDay);
  const tipCount = tipMonth ? countIn(tipMonth) : 0;

  const summary = iso ? (
    <span className="leading-snug">
      <bdi dir="ltr" className="font-bold text-ink" data-testid="timeline-date">
        {iso}
      </bdi>
      <span className="text-muted">
        {' '}
        — {projectsWord(activeProjects)}
        {T.timeline.sep}
        {alertsWord(activeAlerts)}
      </span>
    </span>
  ) : month ? (
    <span className="leading-snug">
      <span className="font-bold text-ink" data-testid="timeline-month">
        {monthLabel(month)}
      </span>
      <span className="text-muted">
        {' '}
        — {projectsWord(activeProjects)}
        {T.timeline.sep}
        {alertsWord(activeAlerts)}
      </span>
    </span>
  ) : (
    <span className="truncate text-body">{collapsed ? T.timeline.allPeriods : T.timeline.allPeriodsHint}</span>
  );

  const range = (
    <div
      dir="ltr"
      className="relative min-w-0 flex-1"
      onPointerMove={onMove}
      onPointerLeave={() => setHover(null)}
    >
      {monthInfo ? (
        <span
          aria-hidden
          className="pointer-events-none absolute top-1/2 h-[11px] -translate-y-1/2 rounded-full bg-accent/25 ring-1 ring-accent/40"
          style={{ left: `${pctOf(monthInfo.start)}%`, width: `${Math.max(1.5, pctOf(monthInfo.end) - pctOf(monthInfo.start))}%` }}
        />
      ) : null}
      <input
        type="range"
        min={minDay}
        max={maxDay}
        step={1}
        value={pos ?? minDay}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label={T.timeline.rangeAria}
        aria-valuetext={iso ?? (month ? monthLabel(month) : T.timeline.allPeriods)}
        aria-describedby={tipId}
        data-testid="timeline-range"
        className={`timeline-range relative block w-full ${filtered ? '' : 'is-idle'} ${collapsed ? 'is-thin' : ''}`}
        style={{ '--pct': `${pct}%` } as CSSProperties}
      />
      {tipMonth ? (
        <span
          id={tipId}
          role="tooltip"
          dir="rtl"
          className={`pointer-events-none absolute bottom-full z-10 mb-1.5 -translate-x-1/2 rounded-lg bg-charcoal px-2.5 py-1 text-[13px] whitespace-nowrap text-white shadow-md transition-opacity duration-150 ${hover === null ? 'opacity-0 group-focus-within/tl:opacity-100' : 'opacity-100'}`}
          style={{ left: `${pctOf(tipDay!)}%` }}
          data-testid="timeline-tooltip"
        >
          {monthLabel(tipMonth)} — {T.timeline.projectsIn(tipCount)}
        </span>
      ) : (
        <span id={tipId} className="sr-only" />
      )}
    </div>
  );

  const reset = filtered ? (
    <button
      type="button"
      onClick={() => {
        setPlaying(false);
        onChange(null);
      }}
      className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-[10px] border border-line px-2 text-[14px] font-semibold text-ink hover:border-accent"
    >
      <X aria-hidden className="size-4" />
      {T.timeline.allPeriods}
    </button>
  ) : null;

  if (collapsed) {
    return (
      <section
        aria-label={T.timeline.aria}
        data-testid="map-timeline"
        data-collapsed="true"
        className="group/tl pointer-events-auto flex w-full items-center gap-2.5 rounded-full border border-line bg-surface/95 py-1 ps-1.5 pe-4 text-[14px] text-body shadow-md backdrop-blur motion-safe:animate-[fade-in_200ms_ease-out]"
      >
        <button
          type="button"
          onClick={() => onCollapsedChange(false)}
          aria-expanded={false}
          aria-label={T.timeline.expand}
          title={T.timeline.expand}
          className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-paper text-ink hover:bg-surface-2"
        >
          <ChevronUp aria-hidden className="size-4" />
        </button>
        <p className="flex min-w-0 shrink items-center gap-1.5 max-sm:max-w-[40%]" aria-live="polite">
          <CalendarDays aria-hidden className="size-4 shrink-0 text-accent" />
          <span className="truncate">{summary}</span>
        </p>
        {range}
        {filtered ? (
          <button
            type="button"
            onClick={() => onChange(null)}
            aria-label={T.timeline.allPeriods}
            title={T.timeline.allPeriods}
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-full text-muted hover:bg-paper hover:text-ink"
          >
            <X aria-hidden className="size-4" />
          </button>
        ) : null}
      </section>
    );
  }

  return (
    <section
      aria-label={T.timeline.aria}
      data-testid="map-timeline"
      data-collapsed="false"
      className="group/tl @container pointer-events-auto flex w-full flex-col gap-1.5 rounded-[var(--radius-lg)] border border-line bg-surface/95 px-4 pt-2.5 pb-2 text-body shadow-lg backdrop-blur motion-safe:animate-[fade-in_200ms_ease-out]"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="flex min-w-0 items-center gap-1.5 text-[14px]" aria-live="polite">
          <CalendarDays aria-hidden className="size-4 shrink-0 text-accent" />
          {summary}
        </p>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setPlaying((p) => !p)}
            aria-label={playing ? T.timeline.pause : T.timeline.play}
            aria-pressed={playing}
            className="inline-flex size-9 items-center justify-center rounded-[10px] bg-accent text-white transition-transform duration-150 hover:bg-action active:scale-95"
          >
            {playing ? <Pause aria-hidden className="size-4" /> : <Play aria-hidden className="size-4" />}
          </button>
          {reset}
          <button
            type="button"
            onClick={() => {
              setPlaying(false);
              onCollapsedChange(true);
            }}
            aria-expanded
            aria-label={T.timeline.collapse}
            title={T.timeline.collapse}
            className="inline-flex size-9 items-center justify-center rounded-[10px] text-muted hover:bg-paper hover:text-ink"
          >
            <ChevronDown aria-hidden className="size-4" />
          </button>
        </div>
      </div>
      <div className="pt-1">{range}</div>
      {/* Months: clicking a month shows only the projects active in it; clicking again clears it */}
      <div dir="ltr" className="relative h-8" role="group" aria-label={T.timeline.pickMonth}>
        {months.map((m, i) => {
          const on = m.key === month;
          const mid = (pctOf(m.start) + pctOf(m.end)) / 2;
          return (
            <button
              key={m.key}
              type="button"
              onClick={() => {
                setPlaying(false);
                onMonth(on ? null : m.key);
              }}
              aria-pressed={on}
              aria-label={`${monthLabel(m.key)}${T.timeline.sep}${T.timeline.projectsIn(countIn(m.key))}`}
              title={`${monthLabel(m.key)} — ${T.timeline.projectsIn(countIn(m.key))}`}
              className={`absolute top-0 -translate-x-1/2 rounded-md px-1.5 py-1 text-[12px] leading-none whitespace-nowrap transition-colors duration-150 ${
                on ? 'bg-accent font-bold text-white' : 'text-muted hover:bg-paper hover:text-ink'
              } ${i % 2 && !on ? '@max-xl:hidden' : ''}`}
              style={{ left: `${mid}%` }}
            >
              {m.label}
            </button>
          );
        })}
      </div>
    </section>
  );
}
