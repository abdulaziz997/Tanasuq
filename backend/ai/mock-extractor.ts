import { L } from '../../shared/i18n.js';
import { ExtractionError, type JsonModel } from './extract.js';

/**
 * Deterministic mock test provider, enabled only via TANASEQ_AI_MOCK=1 for browser tests.
 * It is not AI: it reads "field: value" lines from the document text and does not read scanned files.
 * The UI clearly labels the provider as a mock, and it is not used in normal operation.
 */
export function createMockExtractor(): JsonModel {
  return {
    kind: 'mock',
    model: 'mock-test-provider',
    async generateJson(req) {
      if (req.files?.length) {
        throw new ExtractionError(L('مزوّد الاختبار الوهمي لا يقرأ الملفات الممسوحة ضوئيًا.', 'The mock test provider cannot read scanned files.'), 422);
      }
      return { text: JSON.stringify(mockExtract(req.prompt)), model: 'mock-test-provider' };
    },
  };
}

const LABELS: Record<string, string> = {
  project_name: 'اسم المشروع',
  agency_candidate: 'الجهة',
  work_type: 'نوع العمل',
  requires_excavation: 'يتطلب حفرًا',
  location_text: 'الموقع',
  road_segment_candidate: 'المقطع',
  start_date: 'البداية',
  end_date: 'النهاية',
};
const TYPE_WORDS: Record<string, string> = { مياه: 'water', صرف: 'sewer', كهرباء: 'electricity', اتصالات: 'telecom', إنارة: 'lighting', سفلتة: 'asphalt' };
const YES_NO: Record<string, string> = { نعم: 'yes', لا: 'no' };

function mockExtract(prompt: string) {
  const doc = /<document>\n([\s\S]*)\n<\/document>/.exec(prompt)?.[1] ?? '';
  const pages = [...doc.matchAll(/<page n="\d+">\n([\s\S]*?)\n<\/page>/g)].map((m) => m[1] ?? '');
  const fields: Record<string, { value: string | null; quote: string | null; page: number | null }> = {};
  const find = (label: string) => {
    for (let i = 0; i < pages.length; i++) {
      const m = new RegExp(`${label}:\\s*([^.\\n]+)`).exec(pages[i]!);
      if (m) return { value: m[1]!.trim(), quote: m[0].trim(), page: i + 1 };
    }
    return null;
  };
  for (const [key, label] of Object.entries(LABELS)) fields[key] = find(label) ?? { value: null, quote: null, page: null };
  const wt = fields.work_type!;
  if (wt.value) wt.value = TYPE_WORDS[wt.value] ?? wt.value;
  if (!wt.value && fields.project_name?.value) {
    for (const [word, type] of Object.entries(TYPE_WORDS)) {
      if (fields.project_name.value.includes(word)) {
        fields.work_type = { value: type, quote: fields.project_name.quote, page: fields.project_name.page };
        break;
      }
    }
  }
  const ex = fields.requires_excavation!;
  if (ex.value) ex.value = YES_NO[ex.value] ?? ex.value;
  const all = pages.join('\n');
  const constraints: object[] = [];
  const pageOf = (q: string) => pages.findIndex((p) => p.includes(q)) + 1 || null;
  const fixed = /موعد التنفيذ ثابت[^.]*/.exec(all);
  if (fixed) constraints.push({ type: 'fixed_schedule', date_value: null, depends_on_project_id: null, quote: fixed[0], page: pageOf(fixed[0]) });
  const latest = /موعد أقصاه (\d{4}-\d{2}-\d{2})/.exec(all);
  if (latest) constraints.push({ type: 'latest_finish', date_value: latest[1], depends_on_project_id: null, quote: latest[0], page: pageOf(latest[0]) });
  const dep = /بعد اكتمال مشروع [^.]*?(P\d+)/.exec(all);
  if (dep) constraints.push({ type: 'depends_on', date_value: null, depends_on_project_id: dep[1], quote: dep[0], page: pageOf(dep[0]) });
  const notes = /جميع المعلومات افتراضية[^.]*/.exec(all);
  fields.notes = notes ? { value: notes[0], quote: notes[0], page: pageOf(notes[0]) } : { value: null, quote: null, page: null };
  return { fields, constraints, other_notes: [] };
}
