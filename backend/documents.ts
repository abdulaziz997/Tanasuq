import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { extractText, getDocumentProxy } from 'unpdf';
import type { ConstraintInput, DraftEdits, DraftView, ExtractionResult, Project } from '../shared/types.js';
import { hasErrors, normalizeProjectInput, toProject } from '../shared/validation.js';
import type { Actor } from './auth.js';
import { AssistantRateLimitError } from './ai/coordinator.js';
import { AiUnavailableError, extractFields, ocrScannedPdf, type JsonModel } from './ai/extract.js';
import { analyzeConflicts, diffConflicts } from './conflict-engine.js';
import { validateConstraintInput } from './constraints.js';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from './db.js';
import { isAdmin, ownsAgency, type Services } from './services.js';
import { L } from '../shared/i18n.js';

export const MAX_DOC_BYTES = 5 * 1024 * 1024;
export const MAX_DOC_PAGES = 15;
export const MAX_DOC_CHARS = 30_000;

export class UnsupportedDocumentError extends Error {}

interface DocRow {
  document_id: string;
  agency_id: number | null;
  uploaded_by: number;
  filename: string;
  mime: string;
  size_bytes: number;
  page_count: number;
  char_count: number;
  stored_name: string;
}

/** Page text shorter than this (excluding whitespace) means the page is a scanned image */
const MIN_PAGE_TEXT = 10;

export interface ReadDocument {
  mime: string;
  /** Page text; empty for a scanned file until OCR runs during analysis */
  pages: string[];
  page_count: number;
  /** The PDF is read by OCR via Gemini during analysis instead of using its text layer */
  scanned: boolean;
  /** Reason: pages without text (scanned), or an unreliable garbled Arabic text layer (presentation forms in reversed order) */
  ocr_reason: 'scanned' | 'unreliable_text' | null;
}

/**
 * Garbled Arabic text layer: many Arabic PDFs store letters as presentation forms (U+FB50–U+FEFF)
 * in reversed visual order, so the text comes out backwards (e.g. 2027-03-04 becomes 04-03-2027). We never extract from it directly.
 */
export function isUnreliableArabicText(pages: string[]): boolean {
  const all = pages.join('');
  const forms = (all.match(/[\uFB50-\uFDFF\uFE70-\uFEFF]/g) ?? []).length;
  const base = (all.match(/[\u0600-\u06FF]/g) ?? []).length;
  return forms >= 20 && forms / (forms + base) >= 0.15;
}

/** Reads PDF or TXT. Scanned files are accepted and flagged for OCR. Encrypted, oversized and unsupported files are rejected with a clear message. */
export async function readDocumentPages(filename: string, buf: Buffer): Promise<ReadDocument> {
  if (buf.length === 0) throw new UnsupportedDocumentError(L('الملف فارغ.', 'The file is empty.'));
  if (buf.length > MAX_DOC_BYTES) throw new UnsupportedDocumentError(L('حجم الملف أكبر من 5 ميجابايت.', 'The file is larger than 5 MB.'));
  const isPdf = buf.subarray(0, 5).toString('latin1') === '%PDF-';
  const lower = filename.toLowerCase();
  let pages: string[];
  let mime: string;
  if (isPdf) {
    mime = 'application/pdf';
    let pdf;
    try {
      pdf = await getDocumentProxy(new Uint8Array(buf));
    } catch (e) {
      if (e instanceof Error && /password/i.test(e.name + e.message)) {
        throw new UnsupportedDocumentError(L('الملف محمي بكلمة مرور أو مشفّر. ارفع نسخة غير مشفرة.', 'The file is password-protected or encrypted. Upload an unencrypted copy.'));
      }
      throw new UnsupportedDocumentError(L('تعذّرت قراءة ملف PDF. تأكد أنه ملف سليم.', 'Could not read the PDF. Make sure the file is valid.'));
    }
    if (pdf.numPages > MAX_DOC_PAGES) throw new UnsupportedDocumentError(L(`عدد صفحات الملف ${pdf.numPages} أكبر من الحد (${MAX_DOC_PAGES} صفحة).`, `The file has ${pdf.numPages} pages, more than the limit (${MAX_DOC_PAGES}).`));
    const { text } = await extractText(pdf, { mergePages: false });
    pages = (text as string[]).map((t) => t.replace(/\s+\n/g, '\n').trim());
    // One page without text is enough to treat the file as scanned: OCR covers every page, so no part is lost
    if (pages.some((p) => p.replace(/\s/g, '').length < MIN_PAGE_TEXT)) {
      return { mime, pages: [], page_count: pdf.numPages, scanned: true, ocr_reason: 'scanned' };
    }
    if (isUnreliableArabicText(pages)) {
      return { mime, pages: [], page_count: pdf.numPages, scanned: true, ocr_reason: 'unreliable_text' };
    }
  } else if (lower.endsWith('.txt')) {
    mime = 'text/plain';
    if (buf.includes(0)) throw new UnsupportedDocumentError(L('الملف ليس نصًا صالحًا.', 'The file is not valid text.'));
    let text: string;
    try {
      // TextDecoder strips the BOM by default (ignoreBOM=false)
      text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
    } catch {
      throw new UnsupportedDocumentError(L('ترميز الملف ليس UTF-8. احفظه بترميز UTF-8 ثم أعد الرفع.', 'The file is not UTF-8. Save it as UTF-8 and upload again.'));
    }
    pages = text.split('\f').map((t) => t.trim());
    if (pages.length > MAX_DOC_PAGES) throw new UnsupportedDocumentError(L(`عدد صفحات الملف أكبر من الحد (${MAX_DOC_PAGES}).`, `The file has more pages than the limit (${MAX_DOC_PAGES}).`));
    if (!text.trim()) throw new UnsupportedDocumentError(L('الملف فارغ.', 'The file is empty.'));
  } else {
    throw new UnsupportedDocumentError(L('نوع الملف غير مدعوم. المقبول: PDF (نصي أو ممسوح ضوئيًا) أو TXT.', 'Unsupported file type. Accepted: PDF (text or scanned) or TXT.'));
  }
  const chars = pages.reduce((s, p) => s + p.length, 0);
  if (chars > MAX_DOC_CHARS) throw new UnsupportedDocumentError(L(`نص الملف ${chars} حرفًا، أكبر من الحد (${MAX_DOC_CHARS}).`, `The file text is ${chars} characters, more than the limit (${MAX_DOC_CHARS}).`));
  return { mime, pages, page_count: pages.length, scanned: false, ocr_reason: null };
}

/** Page text file stored next to the document: sourced from the file text, from OCR, or still awaiting OCR */
interface StoredPages {
  pages: string[];
  source: 'text' | 'ocr' | 'pending_ocr';
}

export function createDocumentsService(services: Services, opts: { privateDir: string; extractor: () => JsonModel | null }) {
  // One analysis in flight per user, plus a per-minute limit (protects the Gemini quota)
  const inFlight = new Set<number | string>();
  const recent = new Map<number | string, number[]>();
  const MAX_ANALYSES_PER_MINUTE = 20;
  function acquire(userId: number | string) {
    if (inFlight.has(userId)) throw new AssistantRateLimitError(L('تحليل سابق ما زال قيد التنفيذ. انتظر حتى ينتهي.', 'A previous analysis is still running. Wait for it to finish.'));
    const now = Date.now();
    const list = (recent.get(userId) ?? []).filter((t) => now - t < 60_000);
    if (list.length >= MAX_ANALYSES_PER_MINUTE) throw new AssistantRateLimitError(L('تجاوزت حد التحليلات في الدقيقة. انتظر قليلًا.', 'You reached the per-minute analysis limit. Wait a little.'));
    recent.set(userId, [...list, now]);
    inFlight.add(userId);
    return () => inFlight.delete(userId);
  }
  const db = services.repo.db;
  const dir = path.join(opts.privateDir, 'documents');
  mkdirSync(dir, { recursive: true });
  const stmts = {
    insertDoc: db.prepare(
      `INSERT INTO documents (document_id, agency_id, uploaded_by, filename, mime, size_bytes, page_count, char_count, stored_name)
       VALUES (@document_id, @agency_id, @uploaded_by, @filename, @mime, @size_bytes, @page_count, @char_count, @stored_name)`,
    ),
    getDoc: db.prepare('SELECT * FROM documents WHERE document_id = ?'),
    setDocAgency: db.prepare('UPDATE documents SET agency_id = ? WHERE document_id = ?'),
    setDocChars: db.prepare('UPDATE documents SET char_count = ? WHERE document_id = ?'),
    insertDraft: db.prepare(
      'INSERT INTO drafts (draft_id, document_id, agency_id, created_by, status, extraction_json) VALUES (?, ?, ?, ?, ?, ?)',
    ),
    getDraft: db.prepare('SELECT * FROM drafts WHERE draft_id = ?'),
    listDrafts: db.prepare(`SELECT d.*, doc.filename FROM drafts d JOIN documents doc ON doc.document_id = d.document_id WHERE d.status = 'draft' ORDER BY d.created_at DESC`),
    saveEdits: db.prepare(`UPDATE drafts SET edited_json = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE draft_id = ? AND status = 'draft'`),
    commitDraft: db.prepare(`UPDATE drafts SET status='committed', committed_project_id=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE draft_id=? AND status='draft'`),
    discardDraft: db.prepare(`UPDATE drafts SET status='discarded', updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE draft_id=? AND status='draft'`),
  };

  const canSeeDoc = (actor: Actor, doc: DocRow) => (doc.agency_id === null ? isAdmin(actor) || doc.uploaded_by === actor.user_id : ownsAgency(actor, doc.agency_id));

  function requireDoc(actor: Actor, id: string): DocRow {
    const doc = stmts.getDoc.get(id) as DocRow | undefined;
    // 404 so the existence of another agency's document is not revealed
    if (!doc || !canSeeDoc(actor, doc)) throw new NotFoundError(L('المستند غير موجود.', 'Document not found.'));
    return doc;
  }
  const pagesFile = (doc: DocRow) => path.join(dir, `${doc.stored_name}.pages.json`);
  function pagesOf(doc: DocRow): StoredPages {
    const data = JSON.parse(readFileSync(pagesFile(doc), 'utf8')) as string[] | StoredPages;
    // Older files: an array of texts from the file's text layer
    return Array.isArray(data) ? { pages: data, source: 'text' } : data;
  }

  interface DraftRow {
    draft_id: string;
    document_id: string;
    agency_id: number | null;
    created_by: number;
    status: DraftView['status'];
    extraction_json: string;
    edited_json: string | null;
    committed_project_id: string | null;
  }
  function requireDraft(actor: Actor, id: string): DraftRow {
    const d = stmts.getDraft.get(id) as DraftRow | undefined;
    if (!d) throw new NotFoundError(L('المسودة غير موجودة.', 'Draft not found.'));
    const visible = d.agency_id === null ? isAdmin(actor) || d.created_by === actor.user_id : ownsAgency(actor, d.agency_id);
    if (!visible) throw new NotFoundError(L('المسودة غير موجودة.', 'Draft not found.'));
    return d;
  }

  function view(actor: Actor, d: DraftRow): DraftView {
    const doc = requireDoc(actor, d.document_id);
    const extraction = JSON.parse(d.extraction_json) as ExtractionResult;
    const candidate = extraction.fields.agency_candidate;
    const mismatch =
      !isAdmin(actor) && candidate.status === 'found' && candidate.value !== null && candidate.value.trim() !== (actor.agency_name ?? '').trim();
    return {
      draft_id: d.draft_id,
      document: { document_id: doc.document_id, filename: doc.filename, page_count: doc.page_count, char_count: doc.char_count, text_source: pagesOf(doc).source },
      status: d.status,
      extraction,
      edited: d.edited_json ? (JSON.parse(d.edited_json) as DraftEdits) : null,
      committed_project_id: d.committed_project_id,
      agency_mismatch: mismatch,
    };
  }

  /** Validates draft edits and returns the project and constraints ready to save (writes nothing) */
  function prepare(actor: Actor, d: DraftRow, edits: DraftEdits) {
    const extraction = JSON.parse(d.extraction_json) as ExtractionResult;
    let agencyId: number;
    if (isAdmin(actor)) {
      if (!edits.agency_id || !services.repo.agencyById(edits.agency_id)) throw new ValidationError(L('اختر الجهة المالكة.', 'Choose the owning agency.'), { agency_id: L('اختر جهة موجودة.', 'Choose an existing agency.') });
      agencyId = edits.agency_id;
    } else {
      if (edits.agency_id !== null && edits.agency_id !== undefined && edits.agency_id !== actor.agency_id) {
        throw new ForbiddenError(L('لا يمكن إسناد المشروع إلى جهة أخرى.', 'You cannot assign the project to another agency.'));
      }
      const cand = extraction.fields.agency_candidate;
      if (cand.status === 'found' && cand.value && cand.value.trim() !== actor.agency_name) {
        throw new ForbiddenError(L(`المستند باسم «${cand.value}» وليس جهتك. لا يمكن إنشاؤه ضمن جهتك؛ اطلب من المسؤول مراجعته.`, `The document names «${cand.value}», not your agency. It cannot be created under your agency; ask an administrator to review it.`));
      }
      agencyId = actor.agency_id!;
    }
    const agency = services.repo.agencyById(agencyId)!;
    const draft = normalizeProjectInput({ ...edits, agency: agency.name });
    const errors = services.repo.checkDraft(draft);
    if (hasErrors(errors)) throw new ValidationError(L('أكمل الحقول الناقصة أو صحّحها قبل الحفظ.', 'Complete or correct the missing fields before saving.'), errors);
    const project: Project = { ...toProject(draft), agency_id: agencyId, agency: agency.name };
    // What is sent to the add-project path (same validation, permissions and recalculation)
    const body = {
      project_id: project.project_id,
      project_name: project.project_name,
      agency_id: agencyId,
      work_type: project.work_type,
      requires_excavation: project.requires_excavation,
      road_segment_id: project.road_segment_id,
      start_date: project.start_date,
      end_date: project.end_date,
      notes: project.notes,
    };
    const all = services.repo.listProjects();
    const withNew = [...all.filter((p) => p.project_id !== project.project_id), project];
    const constraints: (ConstraintInput & { source_excerpt: string | null; source_page: number | null })[] = [];
    const errorsC: Record<string, string> = {};
    (edits.constraints ?? []).forEach((c, i) => {
      const { value, errors: e } = validateConstraintInput(project.project_id, c, withNew, services.allConstraintSummaries());
      if (!value) Object.entries(e).forEach(([k, v]) => (errorsC[`constraints.${i}.${k}`] = v));
      else {
        const src = c.source_index !== null && c.source_index !== undefined ? extraction.constraints[c.source_index] : undefined;
        constraints.push({ ...value, source_excerpt: src?.quote ?? null, source_page: src?.page ?? null });
      }
    });
    if (hasErrors(errorsC)) throw new ValidationError(L('تحقق من القيود المؤكدة.', 'Check the confirmed constraints.'), errorsC);
    return { project, constraints, withNew, body };
  }

  return {
    async upload(actor: Actor, filename: string, buf: Buffer) {
      const safeName = path.basename(filename || 'document').slice(0, 120);
      const { mime, pages, page_count, scanned, ocr_reason } = await readDocumentPages(safeName, buf);
      const id = randomUUID();
      const stored = randomUUID();
      // Private path outside dist and any public directory; access goes through the API after an agency check
      writeFileSync(path.join(dir, `${stored}.bin`), buf);
      const storedPages: StoredPages = { pages, source: scanned ? 'pending_ocr' : 'text' };
      writeFileSync(path.join(dir, `${stored}.pages.json`), JSON.stringify(storedPages));
      stmts.insertDoc.run({
        document_id: id,
        agency_id: isAdmin(actor) ? null : actor.agency_id,
        uploaded_by: actor.user_id,
        filename: safeName,
        mime,
        size_bytes: buf.length,
        page_count,
        char_count: pages.reduce((s, p) => s + p.length, 0),
        stored_name: stored,
      });
      services.audit(actor, 'document_uploaded', 'document', id, [actor.agency_id], {
        filename: { after: safeName },
        pages: { after: page_count },
        ...(ocr_reason ? { read_mode: { after: ocr_reason } } : {}),
      });
      return { document_id: id, filename: safeName, page_count, char_count: pages.reduce((s, p) => s + p.length, 0), scanned, ocr_reason };
    },

    getDocumentText(actor: Actor, id: string) {
      const doc = requireDoc(actor, id);
      const { pages, source } = pagesOf(doc);
      return { document_id: doc.document_id, filename: doc.filename, pages, source };
    },

    /**
     * Real analysis via Gemini from the server: OCR for a scanned file (once), then field extraction.
     * Creates a review draft only, never a project. On any failure, no draft is created and no substitute data is shown.
     */
    async analyze(actor: Actor, documentId: string): Promise<DraftView> {
      const model = opts.extractor();
      if (!model) throw new AiUnavailableError();
      const doc = requireDoc(actor, documentId);
      const release = acquire(actor.limit_key ?? actor.user_id);
      try {
        let { pages, source } = pagesOf(doc);
        if (source === 'pending_ocr') {
          const pdf = readFileSync(path.join(dir, `${doc.stored_name}.bin`));
          pages = await ocrScannedPdf(model, pdf, doc.page_count);
          source = 'ocr';
          writeFileSync(pagesFile(doc), JSON.stringify({ pages, source } satisfies StoredPages));
          stmts.setDocChars.run(pages.reduce((s, p) => s + p.length, 0), doc.document_id);
        }
        const extraction = await extractFields(
          model,
          pages,
          {
            segments: services.repo.listSegments(),
            projectIds: new Set(services.repo.listProjects().map((p) => p.project_id)),
          },
          source,
        );
        const draftId = randomUUID();
        stmts.insertDraft.run(draftId, doc.document_id, doc.agency_id, actor.user_id, 'draft', JSON.stringify(extraction));
        services.audit(actor, 'document_analyzed', 'draft', draftId, [doc.agency_id], {
          provider: { after: `${extraction.provider}:${extraction.model}` },
          text_source: { after: source },
        });
        return view(actor, stmts.getDraft.get(draftId) as DraftRow);
      } finally {
        release();
      }
    },

    getDraft: (actor: Actor, id: string) => view(actor, requireDraft(actor, id)),
    listDrafts: (actor: Actor) =>
      (stmts.listDrafts.all() as (DraftRow & { filename: string })[])
        .filter((d) => (d.agency_id === null ? isAdmin(actor) || d.created_by === actor.user_id : ownsAgency(actor, d.agency_id)))
        .map((d) => ({ draft_id: d.draft_id, filename: d.filename })),

    saveDraft(actor: Actor, id: string, edits: DraftEdits) {
      const d = requireDraft(actor, id);
      if (d.status !== 'draft') throw new ConflictError(L('المسودة محفوظة أو ملغاة مسبقًا.', 'The draft was already saved or discarded.'));
      stmts.saveEdits.run(JSON.stringify(edits), id);
      return view(actor, requireDraft(actor, id));
    },

    /** Previews the alerts the project would add before saving (does not block saving) */
    preview(actor: Actor, id: string, edits: DraftEdits) {
      const d = requireDraft(actor, id);
      const { project, withNew } = prepare(actor, d, edits);
      const segments = services.repo.listSegments();
      const before = analyzeConflicts(services.repo.listProjects(), segments);
      const after = analyzeConflicts(withNew, segments);
      const { added } = diffConflicts(before, after);
      return { project_id: project.project_id, added: added.filter((c) => c.project_ids.includes(project.project_id)) };
    },

    /** Final save: idempotent; repeating the request does not duplicate the project. */
    commit(actor: Actor, id: string, edits: DraftEdits) {
      const d = requireDraft(actor, id);
      if (d.status === 'committed') return { project_id: d.committed_project_id!, already_committed: true };
      if (d.status !== 'draft') throw new ConflictError(L('المسودة ملغاة.', 'The draft was discarded.'));
      const { project, constraints, body } = prepare(actor, d, edits);
      // Same add-project path: agency permission, validation, duplicate prevention, audit log and alert recalculation.
      // Marking the draft and writing the confirmed constraints happen inside the same insert transaction.
      services.createProject(actor, body, {
        within: (created) => {
          const info = stmts.commitDraft.run(created.project_id, id);
          if (info.changes !== 1) throw new ConflictError(L('حُفظت هذه المسودة مسبقًا.', 'This draft was already saved.'));
          for (const c of constraints) {
            services.repo.insertConstraint(created.project_id, { ...c, source_document_id: d.document_id }, actor.user_id);
          }
          stmts.saveEdits.run(JSON.stringify(edits), id);
          stmts.setDocAgency.run(created.agency_id, d.document_id);
          services.audit(actor, 'project_created_from_document', 'project', created.project_id, [created.agency_id], {
            constraints: { after: constraints.map((c) => c.type) },
            draft_id: { after: id },
            document_id: { after: d.document_id },
          });
        },
      });
      return { project_id: project.project_id, already_committed: false };
    },

    discard(actor: Actor, id: string) {
      requireDraft(actor, id);
      stmts.discardDraft.run(id);
    },
  };
}
