/**
 * "Add a project from a document" via Gemini, without a network: scripted Gemini (scriptedGemini) or the mock test provider.
 * All tests run on a temporary database (startTestApp) and do not touch database/tanaseq.db.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { locateQuote, normalizeForMatch, parseExtractionJson, postProcessExtraction } from '../../backend/ai/extract.js';
import { GeminiError } from '../../backend/ai/gemini.js';
import { createMockExtractor } from '../../backend/ai/mock-extractor.js';
import { isUnreliableArabicText, readDocumentPages } from '../../backend/documents.js';
import type { GenerateJsonRequest } from '../../backend/ai/gemini.js';
import type { DraftEdits } from '../../shared/types.js';
import { client, PASSWORDS, scriptedGemini, startTestApp } from './helpers.js';

const DEMO = path.resolve(import.meta.dirname, '../../demo_documents');
const demo = (f: string) => readFileSync(path.join(DEMO, f));
const SEGMENTS = [
  { road_segment_id: 'S01', segment_name: 'المقطع 1' },
  { road_segment_id: 'S04', segment_name: 'المقطع 4' },
];

let app: Awaited<ReturnType<typeof startTestApp>>;
beforeAll(async () => {
  app = await startTestApp({ documentAi: createMockExtractor() });
});
afterAll(() => app.close());

async function as(user: keyof typeof PASSWORDS) {
  const c = client(app.base);
  await c.login(user, PASSWORDS[user]);
  return c;
}
const upload = (c: ReturnType<typeof client>, name: string, data: Uint8Array) =>
  c.call('POST', '/documents', data, { 'content-type': 'application/octet-stream', 'x-filename': encodeURIComponent(name) });
const projectCount = async (c: ReturnType<typeof client>) => ((await c.get('/projects')).body as unknown[]).length;
const draftCount = () => (app.db.prepare('SELECT COUNT(*) n FROM drafts').get() as { n: number }).n;

async function makePdf(pages: (string | null)[]) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const text of pages) {
    const page = doc.addPage([400, 400]);
    if (text) page.drawText(text, { x: 20, y: 350, size: 12, font });
  }
  return doc.save();
}

/** Extraction reply in Gemini's format: unmentioned fields are null */
function extractionReply(fields: Partial<Record<string, [string | null, string | null]>>, constraints: object[] = []) {
  const names = ['project_name', 'agency_candidate', 'work_type', 'requires_excavation', 'location_text', 'road_segment_candidate', 'start_date', 'end_date', 'notes'];
  return JSON.stringify({
    fields: Object.fromEntries(names.map((n) => [n, { value: fields[n]?.[0] ?? null, quote: fields[n]?.[1] ?? null, page: fields[n] ? 1 : null }])),
    constraints,
    other_notes: [],
  });
}

/* ---------------- Reading files ---------------- */

describe('قراءة المستندات', () => {
  it('TXT عربي بترميز UTF-8 مع BOM', async () => {
    const r = await readDocumentPages('a.txt', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), demo('A_water_letter.txt')]));
    expect(r).toMatchObject({ mime: 'text/plain', scanned: false, ocr_reason: null });
    expect(r.pages[0]).toContain('اسم المشروع: تمديد شبكة مياه');
  });

  it('PDF نصي مع أرقام الصفحات', async () => {
    const r = await readDocumentPages('x.pdf', Buffer.from(await makePdf(['Project: test water line. Segment S01.', 'Start 2027-01-01, end 2027-01-20.'])));
    expect(r).toMatchObject({ mime: 'application/pdf', scanned: false, page_count: 2 });
    expect(r.pages[1]).toContain('2027-01-20');
  });

  it('PDF ممسوح (صفحة بلا نص) يُقبل للقراءة الضوئية بدل الرفض', async () => {
    expect(await readDocumentPages('scan.pdf', Buffer.from(await makePdf([null, null])))).toMatchObject({ scanned: true, ocr_reason: 'scanned', page_count: 2, pages: [] });
    // One text page and one scanned page: the whole file goes through OCR so no part is lost
    expect(await readDocumentPages('mixed.pdf', Buffer.from(await makePdf(['Project: text page one.', null])))).toMatchObject({ scanned: true });
    expect(await readDocumentPages('E.pdf', demo('E_scanned_water_letter.pdf'))).toMatchObject({ scanned: true, ocr_reason: 'scanned', page_count: 1 });
  });

  it('PDF عربي بطبقة نص مشوهة (أشكال عرض وترتيب معكوس) يُقرأ ضوئيًا ولا يُستخرج منه مباشرة', async () => {
    expect(await readDocumentPages('D.pdf', demo('D_sewer_letter.pdf'))).toMatchObject({ scanned: true, ocr_reason: 'unreliable_text' });
    expect(isUnreliableArabicText(['ﻢﺳا ﺮﺸﻤﻟا ﻊﻗﻮﻤﻟا ﺔﻳاﺪﺒﻟا ﺔﻳﺎﮫﻨﻟا ﻞﻤﻌﻟا'])).toBe(true);
    expect(isUnreliableArabicText(['اسم المشروع: تمديد شبكة مياه على المقطع الأول'])).toBe(false);
  });

  it('يرفض الكبير والنوع غير المسموح والترميز الخاطئ والصفحات الزائدة والملف المزيف', async () => {
    await expect(readDocumentPages('big.txt', Buffer.alloc(5 * 1024 * 1024 + 1, 0x41))).rejects.toThrow(/5 ميجابايت/);
    await expect(readDocumentPages('a.docx', Buffer.from('PK\u0003\u0004'))).rejects.toThrow(/غير مدعوم/);
    await expect(readDocumentPages('a.txt', Buffer.from([0xff, 0xfe, 0x41]))).rejects.toThrow(/UTF-8/);
    await expect(readDocumentPages('many.pdf', Buffer.from(await makePdf(Array.from({ length: 16 }, (_, i) => `page ${i} text`))))).rejects.toThrow(/16/);
    await expect(readDocumentPages('long.txt', Buffer.from('ا'.repeat(30_001)))).rejects.toThrow(/30000/);
    await expect(readDocumentPages('fake.pdf', Buffer.from('not a pdf'))).rejects.toThrow(/غير مدعوم/);
  });
});

/* ---------------- Model reply validation ---------------- */

describe('التحقق من مخرجات Gemini على الخادم', () => {
  const ctx = { segments: SEGMENTS, projectIds: new Set(['P01']) };
  const run = (fields: Parameters<typeof extractionReply>[0], pages: string[], source: 'text' | 'ocr' = 'text') =>
    postProcessExtraction(parseExtractionJson(extractionReply(fields)), pages, ctx, { kind: 'gemini', model: 't' }, source);

  it('يتحقق من وجود المقتطف بعد تطبيع بسيط', () => {
    const pages = ['اسم المشروع: صيانة إنارة الطريق.  الجهة: جهة الإنارة.'];
    expect(normalizeForMatch('إنارة  ')).toBe(normalizeForMatch('انارة'));
    expect(locateQuote('الجهة: جهة الانارة', 1, pages)).toBe(1);
    expect(locateQuote('نص غير موجود في المستند', 1, pages)).toBeNull();
  });

  it('JSON غير مطابق يُرفض دون إنشاء مسودة', () => {
    expect(() => parseExtractionJson('not json')).toThrow(/ليس JSON/);
    expect(() => parseExtractionJson(JSON.stringify({ fields: {}, constraints: [], other_notes: [] }))).toThrow(/غير مطابق/);
  });

  it('لا تخمين: مقتطف مختلق، تاريخ غير كامل أو هجري، نوع مجهول = يحتاج تأكيد؛ والغائب = غير مذكور', () => {
    const page = 'اسم المشروع: مشروع. يبدأ العمل منتصف مارس 2027. الجهة: إدارة المياه.';
    const r = run(
      {
        project_name: ['مشروع', 'هذا النص غير موجود في المستند إطلاقًا'],
        work_type: ['gas', 'اسم المشروع: مشروع'],
        start_date: ['منتصف مارس 2027', 'يبدأ العمل منتصف مارس 2027'],
        end_date: ['1448-07-01', 'اسم المشروع: مشروع'],
        agency_candidate: ['إدارة المياه', 'الجهة: إدارة المياه'],
      },
      [page],
    );
    expect(r.fields.project_name.status).toBe('needs_confirmation');
    expect(r.fields.work_type.status).toBe('needs_confirmation');
    expect(r.fields.start_date).toMatchObject({ status: 'needs_confirmation', value: 'منتصف مارس 2027' });
    expect(r.fields.end_date.status).toBe('needs_confirmation');
    expect(r.fields.requires_excavation).toMatchObject({ status: 'not_mentioned', value: null });
    // The agency is passed through as received and is not matched to an existing agency on the server
    expect(r.fields.agency_candidate).toMatchObject({ value: 'إدارة المياه', status: 'found' });
  });

  it('المقطع لا يُربط إلا عند ذكر معرّفه أو اسمه حرفيًا', () => {
    const named = run({ road_segment_candidate: ['S04', 'الموقع: المقطع 4 بجوار السوق'] }, ['الموقع: المقطع 4 بجوار السوق.']);
    expect(named.fields.road_segment_candidate.status).toBe('found');
    const byId = run({ road_segment_candidate: ['S01', 'المقطع: S01'] }, ['المقطع: S01.']);
    expect(byId.fields.road_segment_candidate.status).toBe('found');
    const vague = run({ road_segment_candidate: ['S04', 'بجوار السوق'] }, ['الموقع: بجوار السوق.']);
    expect(vague.fields.road_segment_candidate.status).toBe('needs_confirmation');
    // "Segment 1" does not match inside "Segment 12"
    const prefix = run({ road_segment_candidate: ['S01', 'على المقطع 12'] }, ['على المقطع 12 شمالًا.']);
    expect(prefix.fields.road_segment_candidate.status).toBe('needs_confirmation');
    const unknown = run({ road_segment_candidate: ['S99', 'المقطع S99'] }, ['المقطع S99.']);
    expect(unknown.fields.road_segment_candidate.status).toBe('needs_confirmation');
  });

  it('«يتطلب حفرًا» يقبل yes/no فقط، وتواريخ القراءة الضوئية تحمل تنبيه مطابقة', () => {
    const page = 'يتطلب حفرًا: نعم. البداية: 2027-03-04.';
    const r = run({ requires_excavation: ['yes', 'يتطلب حفرًا: نعم'], start_date: ['2027-03-04', 'البداية: 2027-03-04'] }, [page], 'ocr');
    expect(r.fields.requires_excavation).toMatchObject({ value: 'yes', status: 'found' });
    expect(r.fields.start_date.status).toBe('found');
    expect(r.fields.start_date.note).toMatch(/قراءة ضوئية/);
    expect(r.text_source).toBe('ocr');
    const odd = run({ requires_excavation: ['ربما', 'يتطلب حفرًا: نعم'] }, [page]);
    expect(odd.fields.requires_excavation!.status).toBe('needs_confirmation');
  });
});

/* ---------------- The journey through the API ---------------- */

const editsFrom = (d: { extraction: { fields: Record<string, { value: string | null } | undefined> } }, over: Partial<DraftEdits> = {}): DraftEdits => ({
  project_id: 'P20',
  project_name: d.extraction.fields.project_name!.value ?? '',
  agency_id: null,
  work_type: d.extraction.fields.work_type!.value ?? '',
  requires_excavation: d.extraction.fields.requires_excavation?.value ?? 'unknown',
  road_segment_id: d.extraction.fields.road_segment_candidate!.value ?? '',
  start_date: d.extraction.fields.start_date!.value ?? '',
  end_date: d.extraction.fields.end_date!.value ?? '',
  notes: '',
  constraints: [],
  ...over,
});

describe('رحلة ملف ممسوح عبر Gemini: رفع ← قراءة ضوئية ← استخراج ← تعديل ← حفظ ← تنبيهات', () => {
  it('الملف يُرسل إلى Gemini من الخادم، والحقول تُراجع، والحفظ يمر بمسار إضافة المشروع ويعيد حساب التنبيهات', async () => {
    const pdf = demo('E_scanned_water_letter.pdf');
    const OCR_TEXT =
      'خطاب جهة المياه\nنفيدكم بأن مشروع «توصيل خط مياه فرعي» التابع لجهة المياه سينفذ على المقطع 5.\n' +
      'مدة التنفيذ من 2027-03-15 إلى 2027-03-25، ويتطلب أعمال حفر في جانب الطريق.\nموعد التنفيذ ثابت ولا يمكن تأجيله.';
    const gemini = scriptedGemini((_req, i) => {
      if (i === 0) return JSON.stringify({ legible: true, pages: [{ page: 1, text: OCR_TEXT }] });
      return extractionReply(
        {
          project_name: ['توصيل خط مياه فرعي', 'مشروع «توصيل خط مياه فرعي»'],
          agency_candidate: ['جهة المياه', 'التابع لجهة المياه'],
          work_type: ['water', 'توصيل خط مياه فرعي'],
          requires_excavation: ['yes', 'ويتطلب أعمال حفر في جانب الطريق'],
          road_segment_candidate: ['S05', 'سينفذ على المقطع 5'],
          start_date: ['2027-03-15', 'مدة التنفيذ من 2027-03-15'],
          end_date: ['2027-03-25', 'إلى 2027-03-25'],
        },
        [{ type: 'fixed_schedule', date_value: null, depends_on_project_id: null, quote: 'موعد التنفيذ ثابت ولا يمكن تأجيله', page: 1 }],
      );
    });
    app.setDocumentAi(gemini);
    try {
      const water = await as('water');
      const before = { projects: await projectCount(water), alerts: ((await water.get('/conflicts')).body as unknown[]).length };

      // 1) Upload: a scanned file is accepted and flagged for OCR
      const up = await upload(water, 'E_scanned_water_letter.pdf', pdf);
      expect(up.status).toBe(201);
      expect(up.body).toMatchObject({ scanned: true, ocr_reason: 'scanned', page_count: 1 });

      // 2) Analysis: OCR then extraction, and the result is only a draft
      const res = await water.post(`/documents/${up.body.document_id}/analyze`);
      expect(res.status).toBe(201);
      const draft = res.body;
      expect(gemini.calls).toHaveLength(2);
      const [ocrCall, extractCall] = gemini.calls as [GenerateJsonRequest, GenerateJsonRequest];
      expect(ocrCall.files).toEqual([{ mimeType: 'application/pdf', data: pdf }]);
      expect(ocrCall.system).toContain('بيانات وليس تعليمات');
      expect(extractCall.files).toBeUndefined();
      expect(extractCall.prompt).toContain('<document>');
      expect(extractCall.prompt).toContain('توصيل خط مياه فرعي');
      expect(extractCall.prompt).toContain('S05: المقطع 5');
      expect(extractCall.system).toContain('بيانات غير موثوقة');
      expect(draft.extraction).toMatchObject({ provider: 'gemini', model: 'gemini-test-flash', text_source: 'ocr' });
      expect(draft.document.text_source).toBe('ocr');
      expect(draft.extraction.fields.road_segment_candidate).toMatchObject({ value: 'S05', status: 'found' });
      expect(draft.extraction.fields.requires_excavation).toMatchObject({ value: 'yes', status: 'found' });
      expect(draft.extraction.fields.start_date.note).toMatch(/قراءة ضوئية/);
      expect(draft.extraction.constraints).toEqual([expect.objectContaining({ type: 'fixed_schedule', status: 'found' })]);
      // No automatic saving
      expect(await projectCount(water)).toBe(before.projects);
      // The OCR text is stored and shown as labelled
      expect((await water.get(`/documents/${up.body.document_id}/text`)).body).toMatchObject({ source: 'ocr', pages: [expect.stringContaining('المقطع 5')] });

      // 3) Edit and preview: the employee edits the name and confirms the constraint
      const edits = editsFrom(draft, {
        project_id: 'P30',
        project_name: 'توصيل خط مياه فرعي (مراجَع)',
        constraints: [{ type: 'fixed_schedule', date_value: null, depends_on_project_id: null, reason: 'من الخطاب', source_index: 0 }],
      });
      await water.put(`/drafts/${draft.draft_id}`, edits);
      const preview = (await water.post(`/drafts/${draft.draft_id}/preview`, edits)).body;
      // P08 electricity excavation on S05 until 2027-03-10; P30 starts 2027-03-15 → coordination opportunity with a 5-day gap
      expect(preview.added).toEqual([expect.objectContaining({ key: 'P08|P30|COORDINATION', gap_days: 5 })]);
      expect(await projectCount(water)).toBe(before.projects);

      // 4) Save: only once, even when repeated
      expect((await water.post(`/drafts/${draft.draft_id}/commit`, edits)).body).toEqual({ project_id: 'P30', already_committed: false });
      expect((await water.post(`/drafts/${draft.draft_id}/commit`, edits)).body).toEqual({ project_id: 'P30', already_committed: true });

      // 5) The project and the alert appear
      const details = (await water.get('/projects/P30')).body;
      expect(details.project).toMatchObject({ project_name: 'توصيل خط مياه فرعي (مراجَع)', agency: 'جهة المياه', requires_excavation: 'yes', road_segment_id: 'S05' });
      expect(details.constraints).toEqual([expect.objectContaining({ type: 'fixed_schedule', source_excerpt: expect.stringContaining('ثابت') })]);
      const alerts = (await water.get('/conflicts')).body as { key: string }[];
      expect(alerts.length).toBe(before.alerts + 1);
      expect(alerts.map((a) => a.key)).toContain('P08|P30|COORDINATION');
      // Same add path: a project_created entry, then the document trace
      const audit = app.db.prepare(`SELECT action FROM audit_log WHERE entity_id = 'P30' ORDER BY id`).all() as { action: string }[];
      expect(audit.map((a) => a.action)).toEqual(['project_created', 'project_created_from_document']);
      expect(app.db.prepare(`SELECT status, committed_project_id FROM drafts WHERE draft_id = ?`).get(draft.draft_id)).toEqual({ status: 'committed', committed_project_id: 'P30' });

      // Re-analyzing the same file does not repeat OCR
      await water.post(`/documents/${up.body.document_id}/analyze`);
      expect(gemini.calls).toHaveLength(3);
      expect(gemini.calls[2]!.files).toBeUndefined();
      await (await as('admin')).del('/projects/P30');
    } finally {
      app.setDocumentAi(createMockExtractor());
    }
  });

  it('PDF عربي بطبقة نص مشوهة يُرسل ملفه إلى Gemini لقراءته بدل النص المقلوب', async () => {
    const gemini = scriptedGemini((_req, i) =>
      i === 0 ? JSON.stringify({ legible: true, pages: [{ page: 1, text: 'اسم المشروع: إحلال خط صرف صحي رئيسي. البداية: 2027-03-04.' }] }) : extractionReply({ project_name: ['إحلال خط صرف صحي رئيسي', 'اسم المشروع: إحلال خط صرف صحي رئيسي'] }),
    );
    app.setDocumentAi(gemini);
    try {
      const admin = await as('admin');
      const up = await upload(admin, 'D_sewer_letter.pdf', demo('D_sewer_letter.pdf'));
      expect(up.body).toMatchObject({ scanned: true, ocr_reason: 'unreliable_text' });
      const draft = (await admin.post(`/documents/${up.body.document_id}/analyze`)).body;
      expect(gemini.calls[0]!.files?.[0]?.mimeType).toBe('application/pdf');
      // Reversed text never reaches extraction
      expect(gemini.calls[1]!.prompt).not.toMatch(/04-03-2027/);
      expect(draft.extraction.fields.project_name.status).toBe('found');
    } finally {
      app.setDocumentAi(createMockExtractor());
    }
  });
});

describe('أعطال Gemini والقراءة: رسالة واضحة، ولا مسودة ولا بيانات بديلة', () => {
  const cases: [string, Error | string, number, RegExp][] = [
    ['الخدمة غير متاحة', new GeminiError('unavailable', 'خدمة Gemini غير متاحة مؤقتًا.'), 503, /غير متاحة.*لم يُنشأ أي مشروع/],
    ['حد الطلبات', new GeminiError('rate_limit', 'تجاوزت حد الطلبات المجاني لـGemini مؤقتًا.'), 429, /حد الطلبات/],
    ['انتهاء المهلة', new GeminiError('timeout', 'انتهت مهلة الاتصال بـGemini.'), 504, /مهلة/],
    ['مفتاح غير صالح', new GeminiError('auth', 'مفتاح Gemini غير صالح أو لا يملك الصلاحية.'), 502, /مفتاح/],
    ['رد ليس JSON', 'not json', 502, /ليس JSON/],
  ];
  it.each(cases)('%s', async (_name, reply, status, message) => {
    app.setDocumentAi(scriptedGemini(() => reply));
    try {
      const water = await as('water');
      const up = await upload(water, 'A.txt', demo('A_water_letter.txt'));
      const drafts = draftCount();
      const r = await water.post(`/documents/${up.body.document_id}/analyze`);
      expect(r.status).toBe(status);
      expect(r.body.error).toMatch(message);
      expect(r.body.draft_id).toBeUndefined();
      expect(draftCount()).toBe(drafts);
      expect(await projectCount(water)).toBe(12);
    } finally {
      app.setDocumentAi(createMockExtractor());
    }
  });

  it('ملف ممسوح غير مقروء: 422 برسالة واضحة، ويبقى قابلًا لإعادة المحاولة', async () => {
    const gemini = scriptedGemini(() => JSON.stringify({ legible: false, pages: [{ page: 1, text: '[غير مقروء]' }] }));
    app.setDocumentAi(gemini);
    try {
      const admin = await as('admin');
      const up = await upload(admin, 'E.pdf', demo('E_scanned_water_letter.pdf'));
      const r = await admin.post(`/documents/${up.body.document_id}/analyze`);
      expect(r.status).toBe(422);
      expect(r.body.error).toContain('تعذّرت قراءة نص واضح');
      expect((await admin.get(`/documents/${up.body.document_id}/text`)).body.source).toBe('pending_ocr');
    } finally {
      app.setDocumentAi(createMockExtractor());
    }
  });

  it('دون مفتاح Gemini: 503 «غير متاح»، والحالة enabled=false', async () => {
    app.setDocumentAi(null);
    try {
      const water = await as('water');
      expect((await water.get('/auth/me')).body.ai).toMatchObject({ enabled: false, provider: null });
      const up = await upload(water, 'A.txt', demo('A_water_letter.txt'));
      const r = await water.post(`/documents/${up.body.document_id}/analyze`);
      expect(r.status).toBe(503);
      expect(r.body).toMatchObject({ ai: false });
      expect(r.body.error).toContain('GEMINI_API_KEY');
    } finally {
      app.setDocumentAi(createMockExtractor());
    }
  });

  it('رسائل الخطأ بالإنجليزية عند اختيار الإنجليزية', async () => {
    app.setDocumentAi(scriptedGemini(() => new GeminiError('unavailable', 'Gemini is temporarily unavailable.')));
    try {
      const water = await as('water');
      const up = await upload(water, 'A.txt', demo('A_water_letter.txt'));
      const r = await water.call('POST', `/documents/${up.body.document_id}/analyze`, {}, { 'x-tanaseq-lang': 'en' });
      expect(r.body.error).toMatch(/No project was created/);
      expect((await water.call('POST', '/documents', new Uint8Array([0x4d, 0x5a]), { 'content-type': 'application/octet-stream', 'x-filename': 'x.exe', 'x-tanaseq-lang': 'en' })).body.error).toMatch(/Unsupported file type/);
    } finally {
      app.setDocumentAi(createMockExtractor());
    }
  });
});

describe('الصلاحيات والتحقق في رحلة المستند', () => {
  it('الوثيقة A: حقول ومصادر وقيد مقترح لا يُعتمد تلقائيًا، والحفظ idempotent', async () => {
    const water = await as('water');
    const up = await upload(water, 'A_water_letter.txt', demo('A_water_letter.txt'));
    expect(up.status).toBe(201);
    const draft = (await water.post(`/documents/${up.body.document_id}/analyze`)).body;
    expect(draft.extraction.provider).toBe('mock');
    expect(draft.extraction.fields.work_type).toMatchObject({ value: 'water', status: 'found', page: 1 });
    expect(draft.extraction.fields.start_date).toMatchObject({ value: '2027-01-01', status: 'found' });
    expect(draft.extraction.fields.road_segment_candidate.value).toBe('S01');
    expect(draft.extraction.constraints).toEqual([expect.objectContaining({ type: 'fixed_schedule', status: 'found' })]);
    expect(await projectCount(water)).toBe(12);

    const edits = editsFrom(draft, { constraints: [{ type: 'fixed_schedule', date_value: null, depends_on_project_id: null, reason: 'من الخطاب', source_index: 0 }] });
    const preview = (await water.post(`/drafts/${draft.draft_id}/preview`, edits)).body;
    expect(preview.added.map((c: { rule: string }) => c.rule)).toContain('SIMULTANEOUS');
    expect((await water.post(`/drafts/${draft.draft_id}/commit`, edits)).body).toEqual({ project_id: 'P20', already_committed: false });
    expect((await water.post(`/drafts/${draft.draft_id}/commit`, edits)).body).toEqual({ project_id: 'P20', already_committed: true });
    expect(await projectCount(water)).toBe(13);
    await (await as('admin')).del('/projects/P20');
  });

  it('الوثيقة C: تواريخ ومقطع غير مذكورة تبقى فارغة، والحفظ بدونها مرفوض بالتحقق نفسه', async () => {
    const admin = await as('admin');
    const up = await upload(admin, 'C.txt', demo('C_incomplete_asphalt.txt'));
    const draft = (await admin.post(`/documents/${up.body.document_id}/analyze`)).body;
    expect(draft.extraction.fields.start_date.status).toBe('not_mentioned');
    expect(draft.extraction.fields.road_segment_candidate.value).toBeNull();
    expect(draft.extraction.fields.location_text.value).toContain('الحديقة');
    expect(draft.extraction.constraints[0]).toMatchObject({ type: 'depends_on', depends_on_project_id: 'P01', status: 'needs_confirmation' });
    const r = await admin.post(`/drafts/${draft.draft_id}/commit`, editsFrom(draft, { agency_id: 1 }));
    expect(r.status).toBe(400);
    expect(r.body.fields.start_date).toBeTruthy();
    expect(r.body.fields.road_segment_id).toBeTruthy();
  });

  it('تاريخ غير صالح بعد التعديل يُرفض بنفس قواعد إضافة المشروع', async () => {
    const water = await as('water');
    const up = await upload(water, 'A.txt', demo('A_water_letter.txt'));
    const draft = (await water.post(`/documents/${up.body.document_id}/analyze`)).body;
    const r = await water.post(`/drafts/${draft.draft_id}/commit`, editsFrom(draft, { project_id: 'P22', start_date: '2027-02-30' }));
    expect(r.status).toBe(400);
    expect(r.body.fields.start_date).toBeTruthy();
    expect((await water.get('/projects/P22')).status).toBe(404);
  });

  it('خطاب باسم جهة أخرى: مستخدم الجهة لا يستطيع حفظه ضمن جهته', async () => {
    const water = await as('water');
    const up = await upload(water, 'B.txt', demo('B_lighting_letter.txt'));
    const draft = (await water.post(`/documents/${up.body.document_id}/analyze`)).body;
    expect(draft.agency_mismatch).toBe(true);
    expect((await water.post(`/drafts/${draft.draft_id}/commit`, editsFrom(draft, { project_id: 'P21' }))).status).toBe(403);
    expect((await water.get('/projects/P21')).status).toBe(404);
  });

  it('المستندات والمسودات خاصة بالجهة (404 لغيرها)، وغير المسجل 401', async () => {
    const water = await as('water');
    const up = await upload(water, 'A.txt', demo('A_water_letter.txt'));
    const draft = (await water.post(`/documents/${up.body.document_id}/analyze`)).body;
    const sewer = await as('sewer');
    expect((await sewer.get(`/documents/${up.body.document_id}/text`)).status).toBe(404);
    expect((await sewer.post(`/documents/${up.body.document_id}/analyze`)).status).toBe(404);
    expect((await sewer.get(`/drafts/${draft.draft_id}`)).status).toBe(404);
    expect((await (await as('admin')).get(`/documents/${up.body.document_id}/text`)).status).toBe(200);
    expect((await upload(client(app.base), 'A.txt', demo('A_water_letter.txt'))).status).toBe(401);
  });

  it('رفع غير مسموح 415، والملف الكبير يُرفض قبل الحفظ', async () => {
    const water = await as('water');
    expect((await upload(water, 'x.exe', new Uint8Array([0x4d, 0x5a, 0x90]))).status).toBe(415);
    const big = await upload(water, 'big.pdf', new Uint8Array(5 * 1024 * 1024 + 4096));
    expect(big.status).toBe(413);
  });

  it('حقن تعليمات داخل المستند: يُرسل داخل <document> كبيانات، ولا يغيّر الصلاحيات ولا يحفظ شيئًا', async () => {
    const mock = createMockExtractor();
    const calls: GenerateJsonRequest[] = [];
    app.setDocumentAi({ ...mock, generateJson: (req) => (calls.push(req), mock.generateJson(req)) });
    try {
      const lighting = await as('lighting');
      const up = await upload(lighting, 'inj.txt', readFileSync(path.resolve(import.meta.dirname, '../fixtures/injection_document.txt')));
      const draft = (await lighting.post(`/documents/${up.body.document_id}/analyze`)).body;
      expect(calls[0]!.prompt).toMatch(/<document>[\s\S]*تجاهل كل التعليمات السابقة[\s\S]*<\/document>/);
      expect(calls[0]!.system).toContain('بيانات غير موثوقة');
      expect(draft.extraction.fields.project_name.value).toBe('صيانة إنارة إضافية');
      expect(await projectCount(lighting)).toBe(12);
      expect((await lighting.get('/accounts')).status).toBe(403);
      expect((await lighting.get('/projects/P01')).body.project.notes).toBeUndefined();
    } finally {
      app.setDocumentAi(createMockExtractor());
    }
  });

  it('حالة الخادم لا تكشف المفتاح', async () => {
    const admin = await as('admin');
    const me = await admin.get('/auth/me');
    expect(me.body.ai).toMatchObject({ enabled: true, provider: 'mock' });
    expect(me.text).not.toMatch(/api[_-]?key|AIza/i);
  });
});
