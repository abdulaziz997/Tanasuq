import { localized } from './i18n.js';

export const WORK_TYPES = ['asphalt', 'water', 'sewer', 'electricity', 'telecom', 'lighting'] as const;
export type WorkType = (typeof WORK_TYPES)[number];

/** أنواع الحفر في هذه التجربة. lighting ليس منها. */
/** أسماء الأنواع بلغة الواجهة/الطلب الحالية */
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

/** ملخص التنسيق العام: الحقول المسموح مشاركتها بين الجهات فقط */
export interface ProjectSummary {
  project_id: string;
  project_name: string;
  agency: string;
  agency_id: number;
  work_type: WorkType;
  /** طبيعة العمل: هل يتطلب حفرًا؟ منفصل عن نوع المشروع */
  requires_excavation: Excavation;
  road_segment_id: string;
  start_date: string;
  end_date: string;
}

/** المشروع كاملًا مع الملاحظات الداخلية (لجهته أو للأدمن) */
export interface Project extends ProjectSummary {
  notes: string;
}

/** ملخص المشروع كما يراه المستخدم: notes موجودة فقط إن كان مخوّلًا */
export interface VisibleProject extends ProjectSummary {
  notes?: string;
  editable: boolean;
  /** أنواع القيود المؤكدة (ملخص عام للتنسيق) */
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
  /** حساب عرض عام مشترك بين الزوار */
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

/** الشكل المنظّم المشترك للتنسيق (دون النص الأصلي الخاص) */
export interface ConstraintSummary {
  constraint_id: number;
  project_id: string;
  type: ConstraintType;
  date_value: string | null;
  depends_on_project_id: string | null;
}

/** القيد كاملًا مع السبب والمصدر (لجهة المشروع أو للأدمن) */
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
  /** مفتاح ثابت: معرّفا الزوج مرتبين ثم رمز القاعدة */
  key: string;
  rule: RuleCode;
  rule_label: string;
  priority: Priority;
  /** معرّفا المشروعين مرتبين أبجديًا */
  project_ids: [string, string];
  road_segment_id: string;
  segment_name: string;
  /** المشروعان مرتبين زمنيًا (الأسبق بداية أولًا) */
  projects: [ConflictProject, ConflictProject];
  overlap_days: number | null;
  gap_days: number | null;
  /** للتداخل: أول وآخر يوم مشترك */
  overlap_start: string | null;
  overlap_end: string | null;
  /** عنوان إنساني مثل «تداخل المياه والإنارة لمدة 6 أيام» */
  title: string;
  /** جملة ملخص قصيرة */
  summary: string;
  /** الدليل المفصل */
  explanation: string;
  /** جملة الإجراء المقترح */
  suggestion: string;
  /** بصمة أساس التنبيه: المقطع وتواريخ الطرفين */
  fingerprint: string;
}

/** التنبيه كما يُعرض: مع حالة المتابعة والملاحظات */
export interface AlertView extends Conflict {
  review_status: ReviewStatus;
  /** أعيد للمراجعة لأن أساسه تغيّر بعد قرار سابق */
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

/** حالة تحتاج استكمال بيانات: قاعدة حفر قد تنطبق لكن طبيعة العمل غير محددة */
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
  /** تنبيهات إعادة حفر اختفت فقط لتجاوز نافذة 90 يومًا مع بقاء الترتيب الخاطئ */
  window_exits: Conflict[];
  data_revision: number;
  project_before: ProjectSummary;
  project_after: ProjectSummary;
  delay_days: number;
  duration_days: number;
  added: Conflict[];
  removed: Conflict[];
  persisting: PersistingConflict[];
  /** فرص التنسيق المتعلقة بالمشروع بعد التغيير (ليست ضررًا) */
  coordination_after: Conflict[];
  related_high_before: number;
  related_high_after: number;
  related_overlap_before: number;
  related_overlap_after: number;
  violations: ConstraintViolation[];
  dependents: DependentCheck[];
  /** القيود المؤكدة التي فُحص الموعد مقابلها (للمشروع ولمن يعتمد عليه) */
  checked_constraints: { project_id: string; type: ConstraintType; date_value: string | null; depends_on_project_id: string | null }[];
  /** تغيّرات حُجبت لأنها لا تخص جهة المستخدم */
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
    /** «يتطلب حفرًا» كما ذُكر صراحة؛ غائب في مسودات أقدم من دعم Gemini */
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
  /** مصدر النص: طبقة نص PDF/TXT، أو قراءة ضوئية لملف ممسوح عبر Gemini */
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
  /** القيود المقترحة التي أكدها المستخدم (بالفهرس) مع تعديلاته */
  constraints: (ConstraintInput & { source_index: number | null })[];
}

export interface PersistingConflict {
  key: string;
  before: Conflict;
  after: Conflict;
  details_changed: boolean;
}

export interface ImportRowError {
  /** رقم الصف في الملف، والصف 1 هو صف العناوين */
  row: number;
  project_id: string | null;
  messages: string[];
}

export interface ApiError {
  error: string;
  fields?: Record<string, string>;
  rows?: ImportRowError[];
}
