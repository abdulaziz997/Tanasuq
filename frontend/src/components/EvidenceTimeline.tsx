import { useId } from 'react';
import { dayOf, fromDayNumber } from '../../../shared/dates';
import { WORK_TYPE_LABELS, type Conflict } from '../../../shared/types';
import { BidiText } from './ui';
import { isRtl, T } from '../i18n';

const daysWord = (n: number) => T.common.days(n);

const STEPS = [1, 2, 5, 7, 10, 14, 30, 60, 90];
const FULL_W = 640;
const PAD_L = 92; // Label column (left, because the axis is LTR)
const PAD_R = 16;
const ROW_H = 30;
const TOP = 26;

/**
 * Unified time scale: day d starts at x(d) and ends at x(d+1), so both start and end are inclusive.
 * Bars, ticks and overlap shading all come from this function.
 */
export function makeScale(minDay: number, maxDay: number, width = FULL_W) {
  const total = maxDay - minDay + 1;
  const plot = width - PAD_L - PAD_R;
  return { total, x: (day: number) => PAD_L + ((day - minDay) / total) * plot };
}

/**
 * SVG time evidence: the drawing area is explicitly LTR (oldest left, newest right) while the page stays RTL.
 * Prints in black and white without relying on CSS backgrounds: SVG fills, borders and labels.
 */
export function EvidenceTimeline({ conflict, compact = false }: { conflict: Conflict; compact?: boolean }) {
  // In narrow panels: smaller width and larger font so text stays readable after scaling
  const W = compact ? 360 : FULL_W;
  const fs = (n: number) => (compact ? n + 2 : n);
  const uid = useId().replace(/:/g, '');
  const [a, b] = conflict.projects;
  const rows = [a, b].map((p) => ({ p, s: dayOf(p.start_date), e: dayOf(p.end_date) }));
  const min = Math.min(rows[0]!.s, rows[1]!.s);
  const max = Math.max(rows[0]!.e, rows[1]!.e);
  const { total, x } = makeScale(min, max, W);
  const step = STEPS.find((s) => total / s <= (compact ? 4 : 6)) ?? 120;
  const ticks: number[] = [];
  for (let d = min; d <= max + 1; d += step) ticks.push(d);
  if (ticks.at(-1)! < max + 1 && x(max + 1) - x(ticks.at(-1)!) > (compact ? 60 : 40)) ticks.push(max + 1);

  const high = conflict.priority === 'high';
  const isOverlap = conflict.overlap_start !== null && conflict.overlap_end !== null;
  const plotBottom = TOP + rows.length * ROW_H + 4;
  const H = plotBottom + 34;
  const accent = high ? '#B42318' : '#B45309';
  const summary = isOverlap
    ? T.evidence.overlapSummary(daysWord(conflict.overlap_days ?? 0), conflict.overlap_start!, conflict.overlap_end!)
    : T.evidence.gapSummary(daysWord(conflict.gap_days ?? 0), a.project_id, b.project_id);

  const [first, second] = rows[0]!.s <= rows[1]!.s ? [rows[0]!, rows[1]!] : [rows[1]!, rows[0]!];
  const marker = isOverlap
    ? { x1: x(dayOf(conflict.overlap_start!)), x2: x(dayOf(conflict.overlap_end!) + 1), label: T.evidence.overlap(daysWord(conflict.overlap_days ?? 0)) }
    : { x1: x(first.e + 1), x2: x(second.s), label: T.evidence.gap(daysWord(conflict.gap_days ?? 0)) };

  return (
    <figure className="avoid-break rounded-[var(--radius-md)] border border-line bg-surface p-3" aria-label={T.evidence.figure(summary)} data-testid="timeline">
      <figcaption className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[14px]">
        <span className="font-semibold" style={{ color: accent }}>
          <BidiText text={summary} />
        </span>
        <span className="text-muted">{T.evidence.axis}</span>
      </figcaption>
      <div dir="ltr" className="w-full">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="block h-auto w-full"
          role="img"
          aria-hidden
          data-min-day={min}
          data-total={total}
          data-plot-left={PAD_L}
          data-plot-right={W - PAD_R}
          style={{ fontFamily: 'var(--font-sans)' }}
        >
          <defs>
            <pattern id={`hatch-${uid}`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="6" height="6" fill="var(--color-surface)" />
              <line x1="0" y1="0" x2="0" y2="6" stroke={accent} strokeWidth="3" />
            </pattern>
          </defs>

          {/* Ticks */}
          {ticks.map((d) => (
            <g key={d} data-tick-day={d}>
              <line x1={x(d)} x2={x(d)} y1={TOP - 6} y2={plotBottom} stroke="#D6D0C6" strokeWidth="1" />
              <text x={x(d)} y={plotBottom + 14} fontSize={fs(11)} fill="#626262" textAnchor="middle">
                {fromDayNumber(d).slice(5)}
              </text>
            </g>
          ))}

          {/* Bars */}
          {rows.map(({ p, s, e }, i) => {
            const y = TOP + i * ROW_H;
            return (
              <g key={p.project_id} data-bar={p.project_id} data-x1={x(s)} data-x2={x(e + 1)}>
                <text x={8} y={y + 15} fontSize={fs(12)} fontWeight="700" fill="#171717">
                  {p.project_id}
                </text>
                <text x={PAD_L - 8} y={y + 15} fontSize={fs(11)} fill="#626262" textAnchor={isRtl() ? 'start' : 'end'} direction={isRtl() ? 'rtl' : 'ltr'}>
                  {WORK_TYPE_LABELS[p.work_type]}
                </text>
                <rect x={x(s)} y={y + 2} width={x(e + 1) - x(s)} height={ROW_H - 10} rx="3" fill={i === 0 ? '#3F3F46' : '#A8A29E'} stroke="#171717" strokeWidth="1.2" />
              </g>
            );
          })}

          {/* Overlap or gap */}
          {isOverlap ? (
            <g data-overlay="overlap" data-x1={marker.x1} data-x2={marker.x2}>
              <rect x={marker.x1} y={TOP - 4} width={Math.max(marker.x2 - marker.x1, 2)} height={rows.length * ROW_H} fill={`url(#hatch-${uid})`} fillOpacity="0.85" stroke={accent} strokeWidth="2" />
              <text x={(marker.x1 + marker.x2) / 2} y={TOP - 10} fontSize={fs(11)} fontWeight="700" fill={accent} textAnchor="middle" direction="rtl">
                {marker.label}
              </text>
            </g>
          ) : (
            <g data-overlay="gap" data-x1={marker.x1} data-x2={marker.x2}>
              <line x1={marker.x1} x2={Math.max(marker.x2, marker.x1 + 2)} y1={TOP + ROW_H - 4} y2={TOP + ROW_H - 4} stroke={accent} strokeWidth="2" strokeDasharray="5 4" />
              <text x={(marker.x1 + marker.x2) / 2} y={TOP - 10} fontSize={fs(11)} fontWeight="700" fill={accent} textAnchor="middle" direction="rtl">
                {marker.label}
              </text>
            </g>
          )}
        </svg>
      </div>
      {/* Start and end under separate labels so the dates are not reversed */}
      <table className={`mt-2 w-full ${compact ? 'text-[14px]' : 'text-[14px]'}`}>
        <thead>
          <tr className="text-muted">
            <th className="py-1 text-start font-semibold">{T.common.project}</th>
            <th className="py-1 text-start font-semibold">{T.common.start}</th>
            <th className="py-1 text-start font-semibold">{T.common.end}</th>
            <th className="py-1 text-start font-semibold">{T.common.duration}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ p, s, e }) => (
            <tr key={p.project_id} className="border-t border-line-soft">
              <td className="py-1">
                <bdi dir="ltr" className="ltr font-semibold">
                  {p.project_id}
                </bdi>{' '}
                {WORK_TYPE_LABELS[p.work_type]}
              </td>
              <td className="py-1">
                <bdi dir="ltr" className="ltr">
                  {p.start_date}
                </bdi>
              </td>
              <td className="py-1">
                <bdi dir="ltr" className="ltr">
                  {p.end_date}
                </bdi>
              </td>
              <td className="py-1">{daysWord(e - s + 1)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
