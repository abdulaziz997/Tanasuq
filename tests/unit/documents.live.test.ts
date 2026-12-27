/**
 * Optional live test: the full "add a project from a document" journey with real Gemini on a temporary database.
 * Not part of the regular npm test (it uses Gemini quota). To run:
 *   PowerShell:  $env:TANASEQ_LIVE_GEMINI='1'; npx vitest run tests/unit/documents.live.test.ts
 * Reads the key from .env on the server without printing it, and does not touch database/tanaseq.db.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createGeminiClient, geminiConfigFromEnv } from '../../backend/ai/gemini.js';
import { loadEnvFile } from '../../backend/config.js';
import type { DraftEdits } from '../../shared/types.js';
import { client, PASSWORDS, startTestApp } from './helpers.js';

loadEnvFile();
const config = geminiConfigFromEnv();
const LIVE = process.env.TANASEQ_LIVE_GEMINI === '1' && config !== null;

describe.skipIf(!LIVE)('Gemini حي: ملف ممسوح ← استخراج ← تعديل ← حفظ ← تنبيه', () => {
  it('الرحلة كاملة على قاعدة مؤقتة', { timeout: 600_000 }, async () => {
    const app = await startTestApp({ gemini: createGeminiClient(config!) });
    try {
      const water = client(app.base);
      await water.login('water', PASSWORDS.water);
      const before = ((await water.get('/conflicts')).body as unknown[]).length;
      const pdf = readFileSync(path.resolve(import.meta.dirname, '../../demo_documents/E_scanned_water_letter.pdf'));
      const up = await water.call('POST', '/documents', pdf, { 'content-type': 'application/octet-stream', 'x-filename': 'E_scanned_water_letter.pdf' });
      expect(up.body).toMatchObject({ scanned: true });

      // Gemini may be busy: up to 3 analysis attempts (the file is not uploaded again)
      let res = await water.post(`/documents/${up.body.document_id}/analyze`);
      for (let i = 0; i < 2 && res.status >= 500; i++) {
        console.log(`محاولة ${i + 2}: ${res.status} ${res.body.error}`);
        await new Promise((r) => setTimeout(r, 15_000));
        res = await water.post(`/documents/${up.body.document_id}/analyze`);
      }
      expect(res.status, String(res.body.error)).toBe(201);
      const d = res.body;
      const f = d.extraction.fields;
      console.log('النموذج:', d.extraction.model, '| المصدر:', d.extraction.text_source);
      for (const k of Object.keys(f)) console.log(`  ${k}: ${f[k].value} (${f[k].status})`);
      expect(d.extraction.provider).toBe('gemini');
      expect(d.extraction.text_source).toBe('ocr');
      expect(f.start_date).toMatchObject({ value: '2027-03-15', status: 'found' });
      expect(f.road_segment_candidate).toMatchObject({ value: 'S05', status: 'found' });
      expect(((await water.get('/projects')).body as unknown[]).length).toBe(12);

      // The employee edits, then saves through the add-project path
      const edits: DraftEdits = {
        project_id: 'P40',
        project_name: `${f.project_name.value} (مراجَع)`,
        agency_id: null,
        work_type: f.work_type.value,
        requires_excavation: f.requires_excavation?.value ?? 'unknown',
        road_segment_id: f.road_segment_candidate.value,
        start_date: f.start_date.value,
        end_date: f.end_date.value,
        notes: '',
        constraints: [],
      };
      const commit = await water.post(`/drafts/${d.draft_id}/commit`, edits);
      expect(commit.body).toEqual({ project_id: 'P40', already_committed: false });
      const alerts = (await water.get('/conflicts')).body as { key: string; title: string }[];
      console.log('التنبيهات بعد الحفظ:', alerts.map((a) => `${a.key} — ${a.title}`).join(' | '));
      expect(alerts.length).toBe(before + 1);
      expect(alerts.map((a) => a.key)).toContain('P08|P40|COORDINATION');
    } finally {
      await app.close();
    }
  });
});
