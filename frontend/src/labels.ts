import { currentLang, localized } from '../../shared/i18n';

/** Audit action names in both languages (the key is fixed in the database) */
export const AUDIT_ACTIONS: Record<string, string> = localized(
  {
    login: 'تسجيل دخول',
    project_created: 'إضافة مشروع',
    project_updated: 'تعديل مشروع',
    project_deleted: 'حذف مشروع',
    projects_imported: 'استيراد مشاريع',
    project_created_from_document: 'إضافة مشروع من مستند',
    demo_reset: 'إعادة بيانات العرض الأصلية',
    constraint_confirmed: 'تأكيد قيد',
    constraint_removed: 'تعديل قيد (حذف)',
    constraint_removed_by_cascade: 'حذف قيد تابع لمشروع محذوف',
    alert_status_changed: 'تغيير حالة متابعة',
    alert_note_added: 'ملاحظة تنسيق',
    alert_cleared: 'لم يعد التنبيه قائمًا',
    schedule_applied: 'حفظ موعد من سيناريو',
    document_uploaded: 'رفع مستند',
    document_analyzed: 'تحليل مستند',
    account_created: 'إنشاء حساب',
    account_updated: 'تعديل حساب',
    account_enabled: 'تفعيل حساب',
    account_disabled: 'تعطيل حساب',
    password_changed: 'تغيير كلمة المرور',
    password_reset: 'إعادة تعيين كلمة المرور',
  },
  {
    login: 'Sign-in',
    project_created: 'Project added',
    project_updated: 'Project edited',
    project_deleted: 'Project deleted',
    projects_imported: 'Projects imported',
    project_created_from_document: 'Project added from a document',
    demo_reset: 'Demo data restored',
    constraint_confirmed: 'Constraint confirmed',
    constraint_removed: 'Constraint changed (deleted)',
    constraint_removed_by_cascade: 'Constraint deleted with its project',
    alert_status_changed: 'Follow-up status changed',
    alert_note_added: 'Coordination note',
    alert_cleared: 'Alert no longer active',
    schedule_applied: 'Schedule saved from a scenario',
    document_uploaded: 'Document uploaded',
    document_analyzed: 'Document analysed',
    account_created: 'Account created',
    account_updated: 'Account edited',
    account_enabled: 'Account enabled',
    account_disabled: 'Account disabled',
    password_changed: 'Password changed',
    password_reset: 'Password reset',
  },
);

/** Field names in the audit log */
export const FIELD_LABELS: Record<string, string> = localized(
  {
    project_name: 'الاسم',
    agency: 'الجهة',
    work_type: 'النوع',
    road_segment_id: 'المقطع',
    start_date: 'البداية',
    end_date: 'النهاية',
    notes: 'الملاحظات',
    status: 'الحالة',
    note: 'الملاحظة',
    type: 'النوع',
    date_value: 'التاريخ',
    depends_on: 'يعتمد على',
    reason: 'السبب',
    project_id: 'المشروع',
    project_ids: 'المشاريع',
    scenario_id: 'السيناريو',
    constraints: 'القيود',
    role: 'الدور',
    agency_id: 'الجهة',
    username: 'اسم الدخول',
    filename: 'الملف',
    pages: 'الصفحات',
    provider: 'المزوّد',
    projects: 'المشاريع',
    draft_id: 'المسودة',
    new_agencies: 'جهات جديدة',
    requires_excavation: 'يتطلب حفرًا',
  },
  {
    project_name: 'Name',
    agency: 'Agency',
    work_type: 'Type',
    road_segment_id: 'Segment',
    start_date: 'Start',
    end_date: 'End',
    notes: 'Notes',
    status: 'Status',
    note: 'Note',
    type: 'Type',
    date_value: 'Date',
    depends_on: 'Depends on',
    reason: 'Reason',
    project_id: 'Project',
    project_ids: 'Projects',
    scenario_id: 'Scenario',
    constraints: 'Constraints',
    role: 'Role',
    agency_id: 'Agency',
    username: 'Username',
    filename: 'File',
    pages: 'Pages',
    provider: 'Provider',
    projects: 'Projects',
    draft_id: 'Draft',
    new_agencies: 'New agencies',
    requires_excavation: 'Requires excavation',
  },
);

export const REVIEW_STATUS_TEXT: Record<string, string> = localized(
  { new: 'جديد', in_review: 'قيد المراجعة', coordinated: 'تم التنسيق' },
  { new: 'New', in_review: 'In review', coordinated: 'Coordinated' },
);

const EXCAVATION_TEXT: Record<string, string> = localized({ yes: 'نعم', no: 'لا', unknown: 'غير محدد' }, { yes: 'Yes', no: 'No', unknown: 'Not specified' });

/** Values the system itself wrote to the log in Arabic (not user data), shown translated */
const SYSTEM_VALUES_EN: Record<string, string> = { 'لم يعد التنبيه قائمًا': 'No longer active', النظام: 'System' };

export const systemText = (v: string) => (currentLang() === 'en' ? (SYSTEM_VALUES_EN[v] ?? v) : v);

export const formatValue = (v: unknown): string => {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'string' && EXCAVATION_TEXT[v]) return EXCAVATION_TEXT[v];
  if (Array.isArray(v)) return v.join(currentLang() === 'en' ? ', ' : '، ');
  if (typeof v === 'string' && REVIEW_STATUS_TEXT[v]) return REVIEW_STATUS_TEXT[v];
  return typeof v === 'string' ? systemText(v) : String(v);
};
