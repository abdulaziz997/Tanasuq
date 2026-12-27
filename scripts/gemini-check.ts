/**
 * Checks the Gemini connection from the server: lists the Flash models available to your key and sends a short test request
 * with the model set in GEMINI_MODEL (or the automatically selected one). Never prints the key.
 * Usage: npm run ai:check
 */
import { loadEnvFile } from '../backend/config.js';
import { createGeminiClient, geminiConfigFromEnv, pickFlashModel } from '../backend/ai/gemini.js';

loadEnvFile();
const config = geminiConfigFromEnv();
if (!config) {
  console.log('لا يوجد GEMINI_API_KEY في ملف .env. المساعد سيعمل في «وضع العرض». لم يُرسل أي طلب.');
  process.exit(0);
}
const client = createGeminiClient(config);
try {
  const flash = await client.listFlashModels();
  console.log(`نماذج Flash المتاحة لهذا المفتاح (${flash.length}):`);
  for (const m of flash) console.log(`  - ${m}`);
  console.log(`الاختيار التلقائي: ${pickFlashModel(flash) ?? 'لا يوجد'}`);
  if (config.model && !flash.includes(config.model)) console.log(`تنبيه: GEMINI_MODEL=${config.model} غير موجود في القائمة.`);
  const started = Date.now();
  const { text, model } = await client.generateJson({
    system: 'أجب بالعربية في JSON فقط.',
    prompt: 'اكتب كلمة «جاهز» في الحقل status.',
    schema: { type: 'object', properties: { status: { type: 'string' } }, required: ['status'] },
    timeoutMs: 25_000,
  });
  console.log(`اتصال حقيقي ناجح بالنموذج ${model} خلال ${Date.now() - started} ms. الرد: ${text}`);
} catch (e) {
  console.log(`فشل الاتصال: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
}
