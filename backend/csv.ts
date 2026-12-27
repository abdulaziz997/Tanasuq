import Papa from 'papaparse';
import { PROJECT_FIELDS } from '../shared/validation.js';
import type { Conflict, Project, RoadSegment } from '../shared/types.js';
import { L } from '../shared/i18n.js';

export const SEGMENT_FIELDS = ['road_segment_id', 'segment_name', 'start_lat', 'start_lon', 'end_lat', 'end_lon'] as const;

export interface ParsedCsv {
  /** Each record with its row number in the file (header row = 1) */
  records: { row: number; values: Record<string, string> }[];
  /** General structure errors, such as missing columns */
  fatal: string | null;
  rowErrors: { row: number; message: string }[];
}

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** Parses CSV with headers and checks that the required columns exist. */
export function parseCsv(text: string, requiredColumns: readonly string[], optionalColumns: readonly string[] = []): ParsedCsv {
  const result = Papa.parse<Record<string, string>>(stripBom(text), {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: (h) => h.trim(),
  });

  const headers = result.meta.fields ?? [];
  const missing = requiredColumns.filter((c) => !headers.includes(c));
  if (headers.length === 0) {
    return { records: [], fatal: L('الملف فارغ أو لا يحتوي صف عناوين.', 'The file is empty or has no header row.'), rowErrors: [] };
  }
  if (missing.length > 0) {
    return { records: [], fatal: L(`أعمدة مطلوبة غير موجودة: ${missing.join('، ')}.`, `Missing required columns: ${missing.join(', ')}.`), rowErrors: [] };
  }
  const unknown = headers.filter((h) => !requiredColumns.includes(h) && !optionalColumns.includes(h));
  if (unknown.length > 0) {
    return { records: [], fatal: L(`أعمدة غير معروفة في الملف: ${unknown.join('، ')}.`, `Unknown columns in the file: ${unknown.join(', ')}.`), rowErrors: [] };
  }

  const rowErrors = result.errors
    .filter((e) => e.row !== undefined)
    .map((e) => ({
      row: (e.row ?? 0) + 2,
      message: e.code === 'TooFewFields' || e.code === 'TooManyFields' ? L('عدد الحقول في الصف لا يطابق عدد الأعمدة.', 'The number of fields in the row does not match the columns.') : L('صيغة CSV غير صحيحة في هذا الصف.', 'Invalid CSV in this row.'),
    }));

  const records = result.data.map((values, index) => ({ row: index + 2, values }));
  return { records, fatal: null, rowErrors };
}

const BOM = '﻿';

export function projectsToCsv(projects: readonly Project[]): string {
  return BOM + Papa.unparse({ fields: [...PROJECT_FIELDS], data: projects.map((p) => PROJECT_FIELDS.map((f) => p[f])) }, { newline: '\r\n' });
}

export function conflictsToCsv(conflicts: readonly Conflict[]): string {
  const fields = [
    'project_a',
    'project_b',
    'rule',
    'rule_label',
    'priority',
    'road_segment_id',
    'segment_name',
    'agency_a',
    'agency_b',
    'start_a',
    'end_a',
    'start_b',
    'end_b',
    'overlap_days',
    'gap_days',
    'title',
    'explanation',
    'suggestion',
  ];
  const data = conflicts.map((c) => {
    const [a, b] = c.projects;
    return [
      a.project_id,
      b.project_id,
      c.rule,
      c.rule_label,
      c.priority,
      c.road_segment_id,
      c.segment_name,
      a.agency,
      b.agency,
      a.start_date,
      a.end_date,
      b.start_date,
      b.end_date,
      c.overlap_days ?? '',
      c.gap_days ?? '',
      c.title,
      c.explanation,
      c.suggestion,
    ];
  });
  return BOM + Papa.unparse({ fields, data }, { newline: '\r\n' });
}

export function parseSegmentRecord(values: Record<string, string>): { segment?: RoadSegment; errors: string[] } {
  const errors: string[] = [];
  const id = (values.road_segment_id ?? '').trim();
  const name = (values.segment_name ?? '').trim();
  if (!id) errors.push(L('معرّف المقطع مطلوب.', 'Segment ID is required.'));
  if (!name) errors.push(L('اسم المقطع مطلوب.', 'Segment name is required.'));
  const num = (key: string, min: number, max: number) => {
    const raw = (values[key] ?? '').trim();
    const n = Number(raw);
    if (raw === '' || !Number.isFinite(n) || n < min || n > max) {
      errors.push(L(`القيمة ${key} ليست إحداثية صالحة.`, `${key} is not a valid coordinate.`));
      return 0;
    }
    return n;
  };
  const segment: RoadSegment = {
    road_segment_id: id,
    segment_name: name,
    start_lat: num('start_lat', -90, 90),
    start_lon: num('start_lon', -180, 180),
    end_lat: num('end_lat', -90, 90),
    end_lon: num('end_lon', -180, 180),
  };
  return errors.length ? { errors } : { segment, errors };
}
