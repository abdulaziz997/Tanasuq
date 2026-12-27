import { localized } from './i18n.js';

export const WORK_TYPES = ['asphalt', 'water', 'sewer', 'electricity', 'telecom', 'lighting'] as const;
export type WorkType = (typeof WORK_TYPES)[number];

/** Excavation types in this prototype. lighting is not one of them. */
/** Type names in the current UI/request language */
export const WORK_TYPE_LABELS: Record<WorkType, string> = localized(
  { asphalt: 'سفلتة', water: 'مياه', sewer: 'صرف صحي', electricity: 'كهرباء', telecom: 'اتصالات', lighting: 'إنارة' },
  { asphalt: 'Asphalt', water: 'Water', sewer: 'Sewer', electricity: 'Electricity', telecom: 'Telecom', lighting: 'Lighting' },
);

export interface RoadSegment {
  road_segment_id: string;
  segment_name: string;
  start_lat: number;
  start_lon: number;
  end_lat: number;
  end_lon: number;
}

export const EXCAVATION_VALUES = ['yes', 'no', 'unknown'] as const;
export type Excavation = (typeof EXCAVATION_VALUES)[number];
export const EXCAVATION_LABELS: Record<Excavation, string> = localized({ yes: 'نعم', no: 'لا', unknown: 'غير محدد' }, { yes: 'Yes', no: 'No', unknown: 'Not specified' });

/** Public coordination summary: only the fields that may be shared between agencies */
export interface ProjectSummary {
  project_id: string;
  project_name: string;
  agency: string;
  agency_id: number;
  work_type: WorkType;
  /** Work nature: does it require excavation? Separate from the project type */
  requires_excavation: Excavation;
  road_segment_id: string;
  start_date: string;
  end_date: string;
}

/** The full project with internal notes (for its agency or an admin) */
export interface Project extends ProjectSummary {
  notes: string;
}

/** Project summary as the user sees it: notes present only if authorized */
export interface VisibleProject extends ProjectSummary {
  notes?: string;
  editable: boolean;
  /** Confirmed constraint types (public coordination summary) */
  constraint_types: ConstraintType[];
}

export interface Agency {
  agency_id: number;
  name: string;
}

export type Role = 'admin' | 'user';

export interface CurrentUser {
  user_id: number;
  username: string;
  display_name: string;
  role: Role;
  agency_id: number | null;
  agency_name: string | null;
  /** A public demo account shared between visitors */
  demo?: true;
}

export interface Account extends CurrentUser {
  active: boolean;
  created_at: string;
  updated_at: string;
}

export const CONSTRAINT_TYPES = ['fixed_schedule', 'earliest_start', 'latest_finish', 'depends_on'] as const;
export type ConstraintType = (typeof CONSTRAINT_TYPES)[number];

export const CONSTRAINT_LABELS: Record<ConstraintType, string> = localized(
  { fixed_schedule: 'موعد ثابت', earliest_start: 'لا يبدأ قبل', latest_finish: 'ينتهي في موعد أقصاه', depends_on: 'يبدأ بعد انتهاء مشروع' },
  { fixed_schedule: 'Fixed schedule', earliest_start: 'No start before', latest_finish: 'Finish no later than', depends_on: 'Starts after project ends' },
);

/** Shared structured form for coordination (without the private original text) */
export interface ConstraintSummary {
  constraint_id: number;
  project_id: string;
  type: ConstraintType;
  date_value: string | null;
  depends_on_project_id: string | null;
}

/** The full constraint with its reason and source (for the project's agency or an admin) */
export interface ConstraintDetail extends ConstraintSummary {
  reason: string;
  source_document_id: string | null;
  source_excerpt: string | null;
  source_page: number | null;
  created_at: string;
}

export interface ConstraintInput {
  type: ConstraintType;
  date_value: string | null;
  depends_on_project_id: string | null;
  reason: string;
}

export interface ConstraintViolation {
  project_id: string;
  type: ConstraintType;
  message: string;
}

export type ReviewStatus = 'new' | 'in_review' | 'coordinated';
export const REVIEW_LABELS: Record<ReviewStatus, string> = localized(
  { new: 'جديد', in_review: 'قيد المراجعة', coordinated: 'تم التنسيق' },
  { new: 'New', in_review: 'In review', coordinated: 'Coordinated' },
);

export interface AlertNote {
  note_id: number;
  author: string;
  agency_name: string | null;
  text: string;
  created_at: string;
}

export interface AuditEntry {
  id: number;
  at: string;
  actor_name: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  changes: Record<string, { before?: unknown; after?: unknown }>;
}

export type RuleCode = 'SIMULTANEOUS' | 'REWORK_RISK' | 'COORDINATION';
export type Priority = 'high' | 'medium';

export const RULE_ORDER: readonly RuleCode[] = ['SIMULTANEOUS', 'REWORK_RISK', 'COORDINATION'];

export const RULE_LABELS: Record<RuleCode, string> = localized(
  { SIMULTANEOUS: 'تداخل زمني', REWORK_RISK: 'احتمال إعادة الحفر بعد السفلتة', COORDINATION: 'فرصة تنسيق أعمال الحفر' },
  { SIMULTANEOUS: 'Schedule overlap', REWORK_RISK: 'Re-excavation risk after asphalt', COORDINATION: 'Excavation coordination opportunity' },
);

export const RULE_PRIORITY: Record<RuleCode, Priority> = {
  SIMULTANEOUS: 'high',
  REWORK_RISK: 'high',
  COORDINATION: 'medium',
};

export const PRIORITY_LABELS: Record<Priority, string> = localized({ high: 'أولوية عالية', medium: 'أولوية متوسطة' }, { high: 'High priority', medium: 'Medium priority' });

export interface ConflictProject {
  project_id: string;
  project_name: string;
  agency: string;
  agency_id: number;
  work_type: WorkType;
  requires_excavation: Excavation;
  start_date: string;
  end_date: string;
}

export interface Conflict {
  /** Stable key: the sorted pair of IDs, then the rule code */
  key: string;
  rule: RuleCode;
  rule_label: string;
  priority: Priority;
  /** The two project IDs in alphabetical order */
  project_ids: [string, string];
  road_segment_id: string;
  segment_name: string;
  /** The two projects in chronological order (earliest start first) */
  projects: [ConflictProject, ConflictProject];
  overlap_days: number | null;
  gap_days: number | null;
  /** For an overlap: first and last shared day */
  overlap_start: string | null;
  overlap_end: string | null;
  /** Human-readable title, e.g. "Water and lighting overlap for 6 days" */
  title: string;
  /** Short summary sentence */
  summary: string;
  /** Detailed evidence */
  explanation: string;
  /** Suggested action sentence */
  suggestion: string;
  /** Alert basis fingerprint: the segment and both sides' dates */
  fingerprint: string;
}

/** The alert as displayed: with follow-up status and notes */
export interface AlertView extends Conflict {
  review_status: ReviewStatus;
  /** Returned to review because its basis changed after a previous decision */
  review_reset: boolean;
  notes: AlertNote[];
  can_change_status: boolean;
  can_add_note: boolean;
}

export interface DependentCheck {
  project_id: string;
  ok: boolean;
  message: string;
}

export type ChangeOutcome = 'resolves' | 'reduces' | 'window_exit' | 'none';

/** A case that needs data completion: an excavation rule may apply but the work nature is not specified */
export interface DataGap {
  key: string;
  rule: 'REWORK_RISK' | 'COORDINATION';
  project_ids: [string, string];
  missing: string[];
  road_segment_id: string;
  message: string;
}

export interface ScheduleChange {
  scenario_id: string;
  outcome: ChangeOutcome;
  outcome_label: string;
  /** Rework alerts that disappeared only by leaving the 90-day window while the wrong order remains */
  window_exits: Conflict[];
  data_revision: number;
  project_before: ProjectSummary;
  project_after: ProjectSummary;
  delay_days: number;
  duration_days: number;
  added: Conflict[];
  removed: Conflict[];
  persisting: PersistingConflict[];
  /** Coordination opportunities related to the project after the change (not a harm) */
  coordination_after: Conflict[];
  related_high_before: number;
  related_high_after: number;
  related_overlap_before: number;
  related_overlap_after: number;
  violations: ConstraintViolation[];
  dependents: DependentCheck[];
  /** Confirmed constraints the schedule was checked against (for the project and those depending on it) */
  checked_constraints: { project_id: string; type: ConstraintType; date_value: string | null; depends_on_project_id: string | null }[];
  /** Changes hidden because they do not concern the user's agency */
  hidden_changes: number;
}

export interface ScheduleOptionsResult {
  project_id: string;
  window: { min_delay: number; max_delay: number };
  baseline: { related_high: number; related_overlap_days: number };
  options: ScheduleChange[];
  excluded: { reason: string; count: number }[];
  message: string | null;
}

export interface FieldEvidence<T = string> {
  value: T | null;
  quote: string | null;
  page: number | null;
  status: 'found' | 'needs_confirmation' | 'not_mentioned';
  note: string | null;
}

export interface ProposedConstraint {
  type: ConstraintType;
  date_value: string | null;
  depends_on_project_id: string | null;
  quote: string | null;
  page: number | null;
  status: 'found' | 'needs_confirmation';
  note: string | null;
}

export interface ExtractionResult {
  fields: {
    project_name: FieldEvidence;
    agency_candidate: FieldEvidence;
    work_type: FieldEvidence<WorkType>;
    /** "Requires excavation" as explicitly stated; absent in drafts older than Gemini support */
    requires_excavation?: FieldEvidence<Excavation>;
    location_text: FieldEvidence;
    road_segment_candidate: FieldEvidence;
    start_date: FieldEvidence;
    end_date: FieldEvidence;
    notes: FieldEvidence;
  };
  constraints: ProposedConstraint[];
  other_notes: { text: string; quote: string | null; page: number | null }[];
  model: string;
  provider: 'gemini' | 'mock';
  /** Text source: PDF/TXT text layer, or OCR of a scanned file via Gemini */
  text_source?: 'text' | 'ocr';
}

export interface DraftView {
  draft_id: string;
  document: { document_id: string; filename: string; page_count: number; char_count: number; text_source?: 'text' | 'ocr' | 'pending_ocr' };
  status: 'draft' | 'committed' | 'discarded';
  extraction: ExtractionResult;
  edited: DraftEdits | null;
  committed_project_id: string | null;
  agency_mismatch: boolean;
}

export interface DraftEdits {
  project_id: string;
  project_name: string;
  agency_id: number | null;
  work_type: string;
  requires_excavation?: string;
  road_segment_id: string;
  start_date: string;
  end_date: string;
  notes: string;
  /** Proposed constraints the user confirmed (by index), with their edits */
  constraints: (ConstraintInput & { source_index: number | null })[];
}

export interface PersistingConflict {
  key: string;
  before: Conflict;
  after: Conflict;
  details_changed: boolean;
}

export interface ImportRowError {
  /** Row number in the file; row 1 is the header row */
  row: number;
  project_id: string | null;
  messages: string[];
}

export interface ApiError {
  error: string;
  fields?: Record<string, string>;
  rows?: ImportRowError[];
}
