import 'leaflet/dist/leaflet.css';
import L, { type LatLngBoundsExpression, type LatLngTuple } from 'leaflet';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { AttributionControl, MapContainer, Marker, Polyline, TileLayer, Tooltip, useMap, useMapEvents, ZoomControl } from 'react-leaflet';
import type { AlertView, RoadSegment } from '../../../shared/types';
import { T } from '../i18n';

/** idle: لا أعمال نشطة على المقطع في اليوم المختار من الشريط الزمني */
export type MapStatus = 'high' | 'medium' | 'clear' | 'idle';
/** مرحلة الأعمال على المقطع في اليوم المرجعي: قائمة (خط متصل) أو مخططة لاحقًا (خط متقطع) */
export type MapPhase = 'active' | 'planned' | 'none';
export interface SegmentSummary {
  segment: RoadSegment;
  projectCount: number;
  status: MapStatus;
  alertCount: number;
  phase?: MapPhase;
  /** خارج الفلتر الحالي: يبقى ظاهرًا بوضوح منخفض */
  muted?: boolean;
}

/** ألوان الخطوط على الخلفية الفاتحة: أحمر للتعارض العالي، برتقالي كهرماني لفرص التنسيق، أخضر للآمن */
export const LINE_COLORS = { high: '#D3312B', medium: '#D58A00', clear: '#087A59', idle: '#9A9184' } as const;
const phaseText = (p: MapPhase) => ({ active: T.map.phaseActive, planned: T.map.phasePlanned, none: T.map.phaseNone })[p];
const DEFAULT_PADDING: FitPadding = { topLeft: [28, 28], bottomRight: [28, 28] };
const toPoints = (g: string): LatLngTuple[] => {
  const [a, b, c, d] = g.split(',').map(Number);
  return [
    [a!, b!],
    [c!, d!],
  ];
};
/** يعيد حساب حجم الخريطة عند تغيّر إطارها (مثل توسيع الشريط الجانبي) دون انتظار تغيير حجم النافذة */
function AutoResize() {
  const map = useMap();
  useEffect(() => {
    const el = map.getContainer();
    const ro = new ResizeObserver(() => map.invalidateSize({ pan: false }));
    ro.observe(el);
    return () => ro.disconnect();
  }, [map]);
  return null;
}

/** نقرة على خلفية الخريطة (لا على مسار أو علامة): تُغلق لوحة التفاصيل */
function BackgroundClick({ onClick }: { onClick: () => void }) {
  useMapEvents({ click: onClick });
  return null;
}

const statusText = (s: MapStatus) => ({ high: T.map.statusHigh, medium: T.map.statusMedium, clear: T.map.statusClear, idle: T.map.statusIdle })[s];

export interface FitPadding {
  /** حشوة الحواف [يسار/أعلى] و[يمين/أسفل] بإحداثيات الخريطة (LTR) لترك مساحة للوحات */
  topLeft: [number, number];
  bottomRight: [number, number];
}

function FitTo({ bounds, padding }: { bounds: LatLngBoundsExpression; padding: FitPadding }) {
  const map = useMap();
  const firstRef = useRef(true);
  useEffect(() => {
    const first = firstRef.current;
    firstRef.current = false;
    const opts = { paddingTopLeft: padding.topLeft, paddingBottomRight: padding.bottomRight, maxZoom: 15 };
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (first || reduce) map.fitBounds(bounds, { ...opts, animate: false });
    else map.flyToBounds(bounds, { ...opts, duration: 0.55, easeLinearity: 0.35 });
    return () => {
      // إيقاف أي حركة جارية عند التنقل؛ قد تكون الخريطة أُزيلت فعلًا
      try {
        map.stop();
      } catch {
        /* أُزيلت */
      }
    };
  }, [map, bounds, padding]);
  return null;
}

// رمز تحذير مثلث للتعارض العالي، ورمز التقاء مسارين لفرصة التنسيق (الشكل لا اللون وحده)
const PIN_GLYPH = {
  high: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M10.3 3.9 2.2 18a2 2 0 0 0 1.7 3h16.2a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9.5v4.5"/><path d="M12 17.5h.01"/></svg>',
  medium: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h5c3 0 3 6 6 6h5"/><path d="M4 18h5c3 0 3-6 6-6"/><path d="m17 9 3 3-3 3"/></svg>',
} as const;
const pinIcon = (priority: 'high' | 'medium', selected: boolean, dimmed: boolean) =>
  L.divIcon({
    className: '',
    html: `<span class="alert-pin is-${priority}${selected ? ' is-selected' : ''}${dimmed ? ' is-dimmed' : ''}" aria-hidden="true">${PIN_GLYPH[priority]}</span>`,
    iconSize: [42, 42],
    iconAnchor: [21, 21],
  });

/**
 * خريطة العرض: خط تقريبي مستقيم بين بداية المقطع ونهايته (لا يمثل مسار الشارع الفعلي).
 * الكشف يعتمد على تطابق معرّف المقطع، لا على الهندسة.
 */
function SegmentMap({
  summaries,
  alerts = [],
  selected,
  selectedKey = null,
  highlighted = null,
  onSelect,
  onSelectAlert,
  workspace = false,
  zoomPosition = 'topleft',
  className = 'h-[300px] md:h-[420px]',
  fitPadding = DEFAULT_PADDING,
  fitIds = null,
  onBackgroundClick,
  attributionPosition,
}: {
  summaries: SegmentSummary[];
  alerts?: AlertView[];
  selected: string | null;
  selectedKey?: string | null;
  highlighted?: string | null;
  onSelect: (id: string) => void;
  onSelectAlert?: (key: string, segmentId: string) => void;
  /** خريطة مساحة العمل الكاملة: تكبير بعجلة الفأرة ودون إطار */
  workspace?: boolean;
  zoomPosition?: 'topleft' | 'topright' | 'bottomleft' | 'bottomright';
  className?: string;
  fitPadding?: FitPadding;
  /** مقاطع الفلتر الحالي: الخريطة تنتقل إليها إن لم يكن هناك تحديد */
  fitIds?: string[] | null;
  onBackgroundClick?: () => void;
  attributionPosition?: 'bottomleft' | 'bottomright';
}) {
  const [tilesFailed, setTilesFailed] = useState(false);
  // الحدود تعتمد على الهندسة فقط: تغيّر التاريخ أو الحالات لا يحرّك الخريطة
  const geom = (s: RoadSegment) => `${s.start_lat},${s.start_lon},${s.end_lat},${s.end_lon}`;
  const allKey = summaries.map(({ segment }) => geom(segment)).join(';');
  const all = useMemo<LatLngBoundsExpression>(() => {
    const pts = allKey ? allKey.split(';').flatMap((g) => toPoints(g)) : [];
    return pts.length ? pts : [[27.5, 41.68], [27.55, 41.7]];
  }, [allKey]);
  const focusId = selected ?? highlighted;
  const focusSeg = summaries.find((x) => x.segment.road_segment_id === focusId)?.segment;
  const focusKey = focusSeg ? geom(focusSeg) : '';
  const fitKey = fitIds?.length
    ? summaries
        .filter((x) => fitIds.includes(x.segment.road_segment_id))
        .map((x) => geom(x.segment))
        .join(';')
    : '';
  const focus = useMemo<LatLngBoundsExpression>(
    () => (focusKey ? toPoints(focusKey) : fitKey ? fitKey.split(';').flatMap((g) => toPoints(g)) : all),
    [focusKey, fitKey, all],
  );
  const segById = useMemo(() => new Map(summaries.map((s) => [s.segment.road_segment_id, s.segment])), [summaries]);
  // دبوس واحد لكل مقطع فيه تنبيه (أعلى أولوية)، في منتصف الخط التقريبي
  const pins = useMemo(() => {
    const bySeg = new Map<string, AlertView>();
    for (const a of alerts) {
      const prev = bySeg.get(a.road_segment_id);
      if (!prev || (prev.priority !== 'high' && a.priority === 'high')) bySeg.set(a.road_segment_id, a);
    }
    return [...bySeg.values()].flatMap((a) => {
      const s = segById.get(a.road_segment_id);
      return s ? [{ alert: a, pos: [(s.start_lat + s.end_lat) / 2, (s.start_lon + s.end_lon) / 2] as LatLngTuple }] : [];
    });
  }, [alerts, segById]);

  return (
    <div className="relative h-full">
      {/* Leaflet يبقى LTR هندسيًا؛ لا نقلب الخريطة */}
      <div dir="ltr" className={`overflow-hidden ${workspace ? '' : 'rounded-[var(--radius-lg)] border border-line'} bg-canvas-2 ${className}`}>
        <MapContainer bounds={all} scrollWheelZoom={workspace} className={`map-tiles h-full w-full ${workspace ? 'map-workspace' : ''}`} zoomControl={false} attributionControl={false}>
          {/* في مساحة العمل: حقوق الخريطة أسفل اليسار تحت الشريط الزمني، بعيدًا عن الطبقة اليمنى */}
          <AttributionControl position={attributionPosition ?? 'bottomright'} prefix='<a href="https://leafletjs.com">Leaflet</a>' />
          <ZoomControl key={zoomPosition} position={zoomPosition} zoomInTitle={T.map.zoomIn} zoomOutTitle={T.map.zoomOut} />
          <FitTo bounds={focus} padding={fitPadding} />
          <AutoResize />
          {onBackgroundClick ? <BackgroundClick onClick={onBackgroundClick} /> : null}
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
            url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
            maxZoom={19}
            eventHandlers={{ tileerror: () => setTilesFailed(true) }}
          />
          {summaries.map(({ segment: s, status, projectCount, alertCount, phase = 'active', muted = false }) => {
            const isSel = s.road_segment_id === selected;
            const isHi = s.road_segment_id === highlighted;
            const idle = status === 'idle';
            const dim = (Boolean(focusId) && !isSel && !isHi) || idle || muted;
            const color = LINE_COLORS[status];
            const pos: LatLngTuple[] = [
              [s.start_lat, s.start_lon],
              [s.end_lat, s.end_lon],
            ];
            return (
              <Polyline
                key={`${s.road_segment_id}-${isSel || isHi}-${dim}-${status}`}
                positions={pos}
                bubblingMouseEvents={false}
                // هالة عريضة شفافة: منطقة نقر واسعة وإبراز للمقطع المحدد
                pathOptions={{ color, weight: isSel || isHi ? 34 : 24, opacity: dim ? 0.04 : isSel || isHi ? 0.3 : 0.16, lineCap: 'round' }}
                eventHandlers={{ click: () => onSelect(s.road_segment_id) }}
              >
                <Tooltip sticky>
                  <strong><bdi>{s.segment_name}</bdi></strong>
                  <br />
                  {T.map.projectsCount(projectCount)} — {statusText(status)}
                  {alertCount ? T.map.alertsCount(alertCount) : ''}
                  <br />
                  {phaseText(phase)}{phase === 'planned' ? T.map.dashedLine : phase === 'active' ? T.map.solidLine : ''}
                  <br />
                  <small>{T.map.approxLine}</small>
                </Tooltip>
              </Polyline>
            );
          })}
          {summaries.flatMap(({ segment: s, status, phase = 'active', muted = false }) => {
            const isSel = s.road_segment_id === selected || s.road_segment_id === highlighted;
            const dim = (Boolean(focusId) && !isSel) || status === 'idle' || muted;
            const pos: LatLngTuple[] = [
              [s.start_lat, s.start_lon],
              [s.end_lat, s.end_lon],
            ];
            const w = isSel ? 10 : 8;
            const dash = phase === 'planned' ? '16 10' : undefined;
            return [
              // حافة فاتحة تفصل الخط عن الشوارع تحته
              <Polyline
                key={`case-${s.road_segment_id}-${isSel}-${dim}-${phase}-${status}`}
                positions={pos}
                interactive={false}
                pathOptions={{ color: isSel ? '#191715' : '#FFFAF0', weight: w + 4, opacity: dim ? 0.18 : 0.95, lineCap: phase === 'planned' ? 'butt' : 'round', ...(dash ? { dashArray: dash } : {}) }}
              />,
              // خط سميك: متصل للأعمال القائمة ومتقطع للمخططة
              <Polyline
                key={`core-${s.road_segment_id}-${isSel}-${dim}-${phase}-${status}`}
                positions={pos}
                interactive={false}
                pathOptions={{ color: LINE_COLORS[status], weight: w, opacity: dim ? 0.28 : 1, lineCap: phase === 'planned' ? 'butt' : 'round', ...(dash ? { dashArray: dash } : {}) }}
              />,
            ];
          })}
          {onSelectAlert
            ? pins.map(({ alert, pos }) => (
                <Marker
                  key={`${alert.key}-${alert.key === selectedKey}-${Boolean(focusId) && alert.road_segment_id !== focusId}`}
                  position={pos}
                  icon={pinIcon(alert.priority, alert.key === selectedKey, Boolean(focusId) && alert.road_segment_id !== focusId)}
                  zIndexOffset={alert.key === selectedKey ? 1000 : 0}
                  title={alert.title}
                  alt={alert.title}
                  keyboard
                  eventHandlers={{ click: () => onSelectAlert(alert.key, alert.road_segment_id) }}
                />
              ))
            : null}
        </MapContainer>
      </div>
      {tilesFailed ? (
        <p role="status" className={`mt-2 text-[14px] text-medium ${workspace ? 'absolute start-3 top-3 z-[500] rounded-lg border border-medium-line/40 bg-medium-bg px-3 py-1.5 shadow-md' : ''}`}>
          {T.map.tilesFailed}
        </p>
      ) : null}
    </div>
  );
}

export default memo(SegmentMap);
