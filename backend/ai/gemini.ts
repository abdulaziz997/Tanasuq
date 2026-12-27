/**
 * Server-only Gemini client (Google's official @google/genai package).
 * The key is read from GEMINI_API_KEY in the server environment and is never sent to the browser.
 * The model name comes from GEMINI_MODEL; if empty, a Flash model available to the key is picked from the model list.
 */
import { ApiError, GoogleGenAI, ThinkingLevel } from '@google/genai';
import { L } from '../../shared/i18n.js';

export interface GeminiConfig {
  apiKey: string;
  /** The model set in .env, or null for automatic selection */
  model: string | null;
}

export function geminiConfigFromEnv(env = process.env): GeminiConfig | null {
  const apiKey = env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return { apiKey, model: env.GEMINI_MODEL?.trim() || null };
}

/** Classified Gemini error: the kind determines the UI message and the fallback to demo mode */
export class GeminiError extends Error {
  constructor(
    readonly kind: 'rate_limit' | 'unavailable' | 'timeout' | 'auth' | 'model' | 'bad_response' | 'network',
    message: string,
    readonly retryAfterMs: number | null = null,
    /** HTTP status from Gemini, if any (for diagnostics and trying a fallback) */
    readonly httpStatus: number | null = null,
  ) {
    super(message);
  }
}

export interface GeminiClient {
  readonly configuredModel: string | null;
  listFlashModels(): Promise<string[]>;
  resolveModel(): Promise<string>;
  generateJson(req: GenerateJsonRequest): Promise<{ text: string; model: string }>;
}

/** Structured JSON request. files: attachments (such as a scanned PDF) sent directly from the server to Gemini */
export interface GenerateJsonRequest {
  system: string;
  prompt: string;
  schema: object;
  timeoutMs: number;
  files?: { mimeType: string; data: Buffer }[];
  maxOutputTokens?: number;
  /** Low thinking for transcription and extraction tasks: faster and uses fewer output tokens */
  lowThinking?: boolean;
}

/** Orders text Flash models: newest first, stable before preview, excluding lite/image/tts/live/omni */
export function rankFlashModels(names: string[]): string[] {
  const candidates = names
    .map((n) => n.replace(/^models\//, ''))
    .filter((n) => /flash/i.test(n) && !/lite|image|tts|live|audio|embedding|omni|thinking-exp|8b/i.test(n));
  const version = (n: string) => Number(/gemini-(\d+(?:\.\d+)?)/.exec(n)?.[1] ?? 0);
  const unstable = (n: string) => (/preview|exp|latest/i.test(n) ? 1 : 0);
  return candidates.sort((a, b) => version(b) - version(a) || unstable(a) - unstable(b) || a.length - b.length);
}

export function pickFlashModel(names: string[]): string | null {
  return rankFlashModels(names)[0] ?? null;
}

/** Maximum number of models tried per request when the service is overloaded (503) or a model is missing */
const MAX_MODEL_TRIES = 3;

function retryAfter(e: ApiError): number | null {
  // Gemini's 429 message may include a retryDelay such as "37s"
  const m = /retryDelay"?\s*:\s*"?(\d+(?:\.\d+)?)s/.exec(e.message);
  return m ? Math.ceil(Number(m[1]) * 1000) : null;
}

export function classifyGeminiError(e: unknown): GeminiError {
  if (e instanceof GeminiError) return e;
  if (e instanceof ApiError) {
    if (e.status === 429) return new GeminiError('rate_limit', L('تجاوزت حد الطلبات المجاني لـGemini مؤقتًا.', 'The free Gemini request limit was reached for now.'), retryAfter(e));
    if (e.status === 401 || e.status === 403) return new GeminiError('auth', L('مفتاح Gemini غير صالح أو لا يملك الصلاحية.', 'The Gemini key is invalid or lacks permission.'));
    if (e.status === 404) return new GeminiError('model', L('النموذج المحدد في GEMINI_MODEL غير متاح لهذا المفتاح.', 'The GEMINI_MODEL model is not available for this key.'));
    if (e.status === 400) return new GeminiError('bad_response', L('رفض Gemini الطلب.', 'Gemini rejected the request.'), null, 400);
    if (e.status === 504) return new GeminiError('timeout', L('انتهت مهلة المعالجة لدى Gemini.', 'Gemini ran out of time processing the request.'), null, 504);
    if (e.status >= 500) return new GeminiError('unavailable', L('خدمة Gemini غير متاحة مؤقتًا.', 'Gemini is temporarily unavailable.'), null, e.status);
    return new GeminiError('unavailable', L(`خطأ من Gemini (${e.status}).`, `Gemini error (${e.status}).`));
  }
  if (e instanceof Error && (e.name === 'AbortError' || /aborted|timeout/i.test(e.message))) return new GeminiError('timeout', L('انتهت مهلة الاتصال بـGemini.', 'The Gemini request timed out.'));
  return new GeminiError('network', L('تعذّر الاتصال بخدمة Gemini.', 'Could not reach Gemini.'));
}

export function createGeminiClient(config: GeminiConfig): GeminiClient {
  // No automatic retries inside the package: we control attempts and timeouts ourselves
  const ai = new GoogleGenAI({ apiKey: config.apiKey, httpOptions: { retryOptions: { attempts: 1 } } });
  let resolved: string | null = config.model;
  let ranked: string[] | null = null;

  async function listFlashModels() {
    const names: string[] = [];
    const pager = await ai.models.list({ config: { pageSize: 100 } });
    for await (const m of pager) {
      if (m.name && (m.supportedActions ?? []).includes('generateContent')) names.push(m.name.replace(/^models\//, ''));
    }
    return names.filter((n) => /flash/i.test(n));
  }

  async function fallbacks(exclude: Set<string>) {
    try {
      ranked ??= rankFlashModels(await listFlashModels());
    } catch {
      ranked = [];
    }
    return ranked.filter((m) => !exclude.has(m));
  }

  async function callModel(model: string, req: GenerateJsonRequest, timeoutMs: number) {
    const { system, prompt, schema } = req;
    const fileParts = (req.files ?? []).map((f) => ({ inlineData: { mimeType: f.mimeType, data: f.data.toString('base64') } }));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await ai.models.generateContent({
        model,
        contents: [{ role: 'user', parts: [...fileParts, { text: prompt }] }],
        config: {
          systemInstruction: system,
          responseMimeType: 'application/json',
          responseJsonSchema: schema,
          temperature: 0.2,
          maxOutputTokens: req.maxOutputTokens ?? 4096,
          // 2.5 models: disabling thinking cuts latency and saves output tokens for the reply itself; 3 and later: low level on request
          ...(/2\.5/.test(model)
            ? { thinkingConfig: { thinkingBudget: 0 } }
            : req.lowThinking && /gemini-(?:[3-9]|\d{2,})/.test(model)
              ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
              : {}),
          abortSignal: controller.signal,
          httpOptions: { timeout: timeoutMs },
        },
      });
      const finish = String(res.candidates?.[0]?.finishReason ?? '');
      if (finish === 'MAX_TOKENS') throw new GeminiError('bad_response', L('انقطع رد Gemini قبل اكتماله.', 'The Gemini reply was cut off before it finished.'));
      if (/SAFETY|RECITATION|PROHIBITED|BLOCKLIST|SPII/.test(finish)) throw new GeminiError('bad_response', L('امتنع Gemini عن معالجة هذا المحتوى.', 'Gemini declined to process this content.'));
      const text = res.text;
      if (!text) throw new GeminiError('bad_response', L('رد Gemini فارغ.', 'Gemini returned an empty reply.'));
      return text;
    } catch (e) {
      const err = classifyGeminiError(e);
      // Server-only diagnostic log: the model, error kind and Google's short message (never contains the key)
      const detail = e instanceof ApiError ? ` ${e.status} ${String(e.message).replace(/\s+/g, ' ').slice(0, 160)}` : '';
      console.warn(`Gemini (${model}): ${err.kind}${detail}`);
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    configuredModel: config.model,
    listFlashModels,
    async resolveModel() {
      if (resolved) return resolved;
      try {
        const picked = pickFlashModel(await listFlashModels());
        if (!picked) throw new GeminiError('model', L('لا يوجد نموذج Flash متاح لهذا المفتاح.', 'No Flash model is available for this key.'));
        resolved = picked;
        return picked;
      } catch (e) {
        throw classifyGeminiError(e);
      }
    },
    async generateJson(req) {
      const deadline = Date.now() + req.timeoutMs;
      const tried = new Set<string>();
      let model = await this.resolveModel();
      let current = req;
      // Per-attempt limit so a slow model cannot use up the whole timeout, leaving time for a fallback model
      const perAttempt = Math.max(30_000, Math.floor(req.timeoutMs / 2));
      for (;;) {
        tried.add(model);
        const left = deadline - Date.now();
        if (left < 2_000) throw new GeminiError('timeout', L('انتهت مهلة الاتصال بـGemini.', 'The Gemini request timed out.'));
        try {
          const text = await callModel(model, current, Math.min(left, perAttempt));
          // Stick with the model that succeeded to avoid retrying an overloaded one on every request
          if (model !== resolved) console.log(`مساعد التنسيق: انتقل إلى ${model} لأن ${resolved} غير متاح مؤقتًا.`);
          resolved = model;
          return { text, model };
        } catch (e) {
          const err = e as GeminiError;
          // If the model rejects the thinking config, retry the same model once without it
          if (err.httpStatus === 400 && current.lowThinking) {
            current = { ...current, lowThinking: false };
            tried.delete(model);
            continue;
          }
          const retryable = err.kind === 'unavailable' || err.kind === 'model' || err.kind === 'timeout';
          if (!retryable || tried.size >= MAX_MODEL_TRIES) throw err;
          const next = (await fallbacks(tried))[0];
          if (!next) throw err;
          model = next;
        }
      }
    },
  };
}
