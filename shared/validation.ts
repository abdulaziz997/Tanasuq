import { L } from './i18n.js';
import { toDayNumber } from './dates.js';
import { EXCAVATION_VALUES, WORK_TYPES, type Excavation, type Project, type WorkType } from './types.js';

export const PROJECT_FIELDS = [
  'project_id',
  'project_name',
  'agency',
  'work_type',
  'road_segment_id',
  'start_date',
  'end_date',
  'notes',
  'requires_excavation',
] as const;

/** Required CSV columns; requires_excavation is optional for compatibility with older files */
export const REQUIRED_CSV_FIELDS = PROJECT_FIELDS.filter((f) => f !== 'requires_excavation');

const EXCAVATION_ALIASES: Record<string, Excavation> = {
  yes: 'yes',
  no: 'no',
  unknown: 'unknown',
  نعم: 'yes',
  لا: 'no',
  'غير محدد': 'unknown',
};

/** Normalizes the excavation value; empty means "not specified". Returns null for unrecognized values. */
export function parseExcavation(value: string): Excavation | null {
  const v = value.trim().toLowerCase();
  if (!v) return 'unknown';
  return EXCAVATION_ALIASES[v] ?? null;
}

export type ProjectField = (typeof PROJECT_FIELDS)[number];
export type FieldErrors = Partial<Record<ProjectField, string>>;
export type ProjectDraft = Record<ProjectField, string>;

const ID_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;
const MAX_TEXT = 200;
const MAX_NOTES = 1000;

export function isWorkType(value: unknown): value is WorkType {
  return typeof value === 'string' && (WORK_TYPES as readonly string[]).includes(value);
}

/** Converts any input to trimmed strings for all project fields. */
export function normalizeProjectInput(raw: Record<string, unknown>): ProjectDraft {
  const out = {} as ProjectDraft;
  for (const field of PROJECT_FIELDS) {
    const value = raw[field];
    out[field] = typeof value === 'string' ? value.trim() : value == null ? '' : String(value).trim();
  }
  return out;
}

export function validateDateRange(start: string, end: string): Pick<FieldErrors, 'start_date' | 'end_date'> {
  const errors: Pick<FieldErrors, 'start_date' | 'end_date'> = {};
  const s = start ? toDayNumber(start) : null;
  const e = end ? toDayNumber(end) : null;
  if (!start) errors.start_date = L('تاريخ البداية مطلوب.', 'Start date is required.');
  else if (s === null) errors.start_date = L('تاريخ البداية غير صالح. استخدم YYYY-MM-DD بتاريخ موجود فعلًا.', 'Invalid start date. Use a real date in YYYY-MM-DD.');
  if (!end) errors.end_date = L('تاريخ النهاية مطلوب.', 'End date is required.');
  else if (e === null) errors.end_date = L('تاريخ النهاية غير صالح. استخدم YYYY-MM-DD بتاريخ موجود فعلًا.', 'Invalid end date. Use a real date in YYYY-MM-DD.');
  if (s !== null && e !== null && e < s) errors.end_date = L('تاريخ النهاية يسبق تاريخ البداية.', 'End date is before the start date.');
  return errors;
}

/** Validation that needs no database. The server checks segment existence and duplicate IDs. */
export function validateProjectFields(input: ProjectDraft): FieldErrors {
  const errors: FieldErrors = {};
  if (!input.project_id) errors.project_id = L('معرّف المشروع مطلوب.', 'Project ID is required.');
  else if (!ID_PATTERN.test(input.project_id))
    errors.project_id = L('استخدم أحرفًا لاتينية أو أرقامًا أو - أو _ فقط، بحد أقصى 32 حرفًا.', 'Use Latin letters, digits, - or _ only (max 32 characters).');

  if (!input.project_name) errors.project_name = L('اسم المشروع مطلوب.', 'Project name is required.');
  else if (input.project_name.length > MAX_TEXT) errors.project_name = L(`اسم المشروع أطول من ${MAX_TEXT} حرف.`, `Project name is longer than ${MAX_TEXT} characters.`);

  if (!input.agency) errors.agency = L('اسم الجهة مطلوب.', 'Agency name is required.');
  else if (input.agency.length > MAX_TEXT) errors.agency = L(`اسم الجهة أطول من ${MAX_TEXT} حرف.`, `Agency name is longer than ${MAX_TEXT} characters.`);

  if (!input.work_type) errors.work_type = L('نوع العمل مطلوب.', 'Work type is required.');
  else if (!isWorkType(input.work_type)) errors.work_type = L(`نوع العمل يجب أن يكون أحد: ${WORK_TYPES.join('، ')}.`, `Work type must be one of: ${WORK_TYPES.join(', ')}.`);

  if (!input.road_segment_id) errors.road_segment_id = L('مقطع الطريق مطلوب.', 'Road segment is required.');

  Object.assign(errors, validateDateRange(input.start_date, input.end_date));

  if (input.notes.length > MAX_NOTES) errors.notes = L(`الملاحظات أطول من ${MAX_NOTES} حرف.`, `Notes are longer than ${MAX_NOTES} characters.`);
  if (parseExcavation(input.requires_excavation) === null) {
    errors.requires_excavation = L(`قيمة الحفر يجب أن تكون: ${EXCAVATION_VALUES.join('، ')} (أو نعم/لا/غير محدد).`, `Excavation must be one of: ${EXCAVATION_VALUES.join(', ')}.`);
  }
  return errors;
}

export function hasErrors(errors: object): boolean {
  return Object.keys(errors).length > 0;
}

export function toProject(input: ProjectDraft): Omit<Project, 'agency_id'> {
  return { ...input, work_type: input.work_type as WorkType, requires_excavation: parseExcavation(input.requires_excavation) ?? 'unknown' };
}
