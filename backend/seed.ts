import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { RoadSegment } from '../shared/types.js';
import { normalizeProjectInput, REQUIRED_CSV_FIELDS, validateProjectFields, hasErrors } from '../shared/validation.js';
import type { Excavation } from '../shared/types.js';
import { parseCsv, parseSegmentRecord, SEGMENT_FIELDS } from './csv.js';

export interface SeedFiles {
  projectsCsv: string;
  segmentsCsv: string;
}

/** Project table columns in version 1 (before the agencies table) */
export const PROJECT_FIELDS_V1 = REQUIRED_CSV_FIELDS;

export function readSeedFiles(dataDir: string): SeedFiles {
  return {
    projectsCsv: readFileSync(path.join(dataDir, 'projects.csv'), 'utf8'),
    segmentsCsv: readFileSync(path.join(dataDir, 'road_segments.csv'), 'utf8'),
  };
}

export function parseSeedSegments(csv: string): RoadSegment[] {
  const parsed = parseCsv(csv, SEGMENT_FIELDS);
  if (parsed.fatal) throw new Error(`ملف المقاطع غير صالح: ${parsed.fatal}`);
  const seen = new Set<string>();
  return parsed.records.map(({ row, values }) => {
    const { segment, errors } = parseSegmentRecord(values);
    if (!segment) throw new Error(`ملف المقاطع، الصف ${row}: ${errors.join(' ')}`);
    if (seen.has(segment.road_segment_id)) throw new Error(`ملف المقاطع، الصف ${row}: معرّف مكرر.`);
    seen.add(segment.road_segment_id);
    return segment;
  });
}

/** Initial projects in version 1 format (agency name as text). */
export function parseSeedProjects(csv: string) {
  const parsed = parseCsv(csv, REQUIRED_CSV_FIELDS);
  if (parsed.fatal) throw new Error(`ملف المشاريع غير صالح: ${parsed.fatal}`);
  return parsed.records.map(({ row, values }) => {
    const draft = normalizeProjectInput(values);
    const errors = validateProjectFields(draft);
    if (hasErrors(errors)) throw new Error(`ملف المشاريع، الصف ${row}: ${Object.values(errors).join(' ')}`);
    return draft;
  });
}

/**
 * "Requires excavation" values for the known demo projects only, following the documented demo scenario:
 * water, sewer, electricity and telecom require excavation; asphalting does not, and neither does lighting maintenance P02.
 * Applied only to a row matching the original demo data (ID, name and type), so user data is never guessed.
 */
export const DEMO_EXCAVATION: Record<string, { project_name: string; legacy_name?: string; work_type: string; value: Excavation }> = {
  P01: { project_name: 'تمديد شبكة مياه', legacy_name: 'تمديد مياه تجريبي', work_type: 'water', value: 'yes' },
  P02: { project_name: 'صيانة إنارة الطريق', legacy_name: 'صيانة إنارة تجريبية', work_type: 'lighting', value: 'no' },
  P03: { project_name: 'سفلتة الطريق', legacy_name: 'سفلتة تجريبية', work_type: 'asphalt', value: 'no' },
  P04: { project_name: 'تمديد كابلات اتصالات', legacy_name: 'تمديد اتصالات تجريبي', work_type: 'telecom', value: 'yes' },
  P05: { project_name: 'تمديد خط صرف صحي', legacy_name: 'تمديد صرف تجريبي', work_type: 'sewer', value: 'yes' },
  P06: { project_name: 'تمديد كابل كهرباء', legacy_name: 'تمديد كهرباء تجريبي', work_type: 'electricity', value: 'yes' },
  P07: { project_name: 'مياه المقطع الرابع', work_type: 'water', value: 'yes' },
  P08: { project_name: 'كهرباء المقطع الخامس', work_type: 'electricity', value: 'yes' },
  P09: { project_name: 'أعمال اتصالات صيفية', legacy_name: 'اتصالات صيفية تجريبية', work_type: 'telecom', value: 'yes' },
  P10: { project_name: 'أعمال صرف صحي لاحقة', legacy_name: 'صرف تجريبي متأخر', work_type: 'sewer', value: 'yes' },
  P11: { project_name: 'حفر مياه قبل السفلتة', work_type: 'water', value: 'yes' },
  P12: { project_name: 'سفلتة بعد الحفر', work_type: 'asphalt', value: 'no' },
};

export function demoExcavationFor(p: { project_id: string; project_name: string; work_type: string }): Excavation {
  const d = DEMO_EXCAVATION[p.project_id];
  return d && (d.project_name === p.project_name || d.legacy_name === p.project_name) && d.work_type === p.work_type ? d.value : 'unknown';
}

/**
 * Old demo names (with the Arabic suffix for "demo") and their natural replacements.
 * Migration 4 uses them to update exactly matching rows only; anything the user edited stays as is.
 */
export const DEMO_RENAMES = {
  agencies: [
    ['جهة المياه التجريبية', 'جهة المياه'],
    ['جهة الإنارة التجريبية', 'جهة الإنارة'],
    ['جهة الطرق التجريبية', 'جهة الطرق'],
    ['جهة الاتصالات التجريبية', 'جهة الاتصالات'],
    ['جهة الصرف التجريبية', 'جهة الصرف الصحي'],
    ['جهة الكهرباء التجريبية', 'جهة الكهرباء'],
  ],
  segments: [1, 2, 3, 4, 5, 6].map((i) => [`S0${i}`, `المقطع التجريبي ${i}`, `المقطع ${i}`]),
  projects: Object.entries(DEMO_EXCAVATION).flatMap(([id, d]) => (d.legacy_name ? [[id, d.legacy_name, d.project_name]] : [])),
  users: [
    ['admin', 'مسؤول التنسيق (تجريبي)', 'مسؤول التنسيق'],
    ['water.user', 'ممثل جهة المياه (تجريبي)', 'ممثل جهة المياه'],
    ['lighting.user', 'ممثل جهة الإنارة (تجريبي)', 'ممثل جهة الإنارة'],
  ],
} as const satisfies Record<string, readonly (readonly string[])[]>;
