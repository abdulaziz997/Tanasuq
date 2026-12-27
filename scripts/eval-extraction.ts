/**
 * Limited live measurement of field extraction from the demo documents via Gemini (key from .env on this machine).
 * Uses real Gemini quota; not part of npm test. Writes to no database and never prints the key.
 *
 *   npm run eval:extraction
 *
 * The sample is only 5 synthetic documents (3 TXT, a PDF with a garbled Arabic text layer, and a scanned PDF):
 * the result indicates integration behavior and is not a general accuracy rate.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { extractFields, geminiExtractor, ocrScannedPdf } from '../backend/ai/extract.js';
import { createGeminiClient, geminiConfigFromEnv } from '../backend/ai/gemini.js';
import { loadEnvFile } from '../backend/config.js';
import { readDocumentPages } from '../backend/documents.js';
import { PROJECT_ROOT } from '../backend/paths.js';

loadEnvFile();
const config = geminiConfigFromEnv();
if (!config) {
  console.log('Gemini غير مضبوط: أضف GEMINI_API_KEY في .env ثم أعد التشغيل. لم يُرسل أي طلب.');
  process.exit(0);
}
const model = geminiExtractor(createGeminiClient(config));

const dir = path.join(PROJECT_ROOT, 'demo_documents');
const expected = JSON.parse(readFileSync(path.join(dir, 'expected.json'), 'utf8')) as {
  documents: Record<string, { fields: Record<string, string | null>; constraints: { type: string; date_value: string | null; depends_on_project_id: string | null }[] }>;
};
const segments = Array.from({ length: 6 }, (_, i) => ({ road_segment_id: `S0${i + 1}`, segment_name: `المقطع ${i + 1}` }));
const projectIds = new Set(Array.from({ length: 12 }, (_, i) => `P${String(i + 1).padStart(2, '0')}`));

let fieldsTotal = 0;
let fieldsOk = 0;
let sourcesTotal = 0;
let sourcesOk = 0;
let consTotal = 0;
let consOk = 0;
let failed = 0;
for (const [file, exp] of Object.entries(expected.documents)) {
  const started = Date.now();
  try {
    const buf = readFileSync(path.join(dir, file));
    const doc = await readDocumentPages(file, buf);
    const pages = doc.scanned ? await ocrScannedPdf(model, buf, doc.page_count) : doc.pages;
    const r = await extractFields(model, pages, { segments, projectIds }, doc.scanned ? 'ocr' : 'text');
    console.log(`— ${file} (${doc.scanned ? `قراءة ضوئية: ${doc.ocr_reason}` : 'نص'}، ${r.model}، ${Math.round((Date.now() - started) / 1000)} ث)`);
    for (const [k, want] of Object.entries(exp.fields)) {
      const got = (r.fields as Record<string, { value: string | null; status: string } | undefined>)[k];
      // The value accepted for filling: only one whose quote was found; an unconfirmed one counts as empty
      const filled = got?.status === 'found' ? got.value : null;
      const ok = (filled ?? null) === want;
      fieldsTotal++;
      if (ok) fieldsOk++;
      if (got?.value !== null && got?.value !== undefined) {
        sourcesTotal++;
        if (got.status === 'found') sourcesOk++;
      }
      console.log(`  ${ok ? '✓' : '✗'} ${k}: متوقع=${want ?? 'فارغ'} يُعبّأ=${filled ?? 'فارغ'} (${got?.status ?? '—'}${got?.status === 'needs_confirmation' ? `: ${got.value}` : ''})`);
    }
    for (const want of exp.constraints) {
      consTotal++;
      const hit = r.constraints.find((c) => c.type === want.type && c.date_value === want.date_value && c.depends_on_project_id === want.depends_on_project_id);
      if (hit) consOk++;
      console.log(`  ${hit ? '✓' : '✗'} قيد ${want.type}${want.date_value ? ' ' + want.date_value : ''}${want.depends_on_project_id ? ' ' + want.depends_on_project_id : ''}`);
    }
    const extra = r.constraints.filter((c) => !exp.constraints.some((w) => w.type === c.type));
    if (extra.length) console.log(`  ! قيود إضافية غير متوقعة: ${extra.map((c) => c.type).join('، ')}`);
  } catch (e) {
    failed++;
    console.log(`— ${file}: فشل (${e instanceof Error ? e.message : String(e)})`);
  }
}
console.log(`\nعدد المستندات: ${Object.keys(expected.documents).length}، فشل: ${failed}`);
console.log(`مطابقة الحقول المعبأة: ${fieldsOk}/${fieldsTotal}`);
console.log(`مقتطفات موجودة فعلًا في النص (للقيم غير الفارغة): ${sourcesOk}/${sourcesTotal}`);
console.log(`القيود المتوقعة: ${consOk}/${consTotal}`);
console.log('ملاحظة: عينة صغيرة جدًا؛ لا تُعامل كنسبة دقة عامة.');
