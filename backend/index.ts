import { rmSync } from 'node:fs';
import path from 'node:path';
import { geminiExtractor } from './ai/extract.js';
import { createGeminiClient, geminiConfigFromEnv } from './ai/gemini.js';
import { createMockExtractor } from './ai/mock-extractor.js';
import { createApp } from './app.js';
import { createAccounts } from './auth.js';
import { loadEnvFile, loadSessionSecret } from './config.js';
import { createRepository, openDatabase, readSeedFiles } from './db.js';
import { isDemoMode, isPublicMode, storagePaths, syncDemoAccounts } from './deploy.js';
import { CLIENT_DIST, DATA_DIR, PROJECT_ROOT } from './paths.js';

loadEnvFile();

// محليًا: هذا الجهاز فقط. في النشر العام (TANASEQ_PUBLIC=1): كل العناوين والمنفذ PORT الذي تحدده Railway
const publicMode = isPublicMode();
const demo = isDemoMode();
const HOST = publicMode ? '0.0.0.0' : '127.0.0.1';
// محليًا متغير خاص بالمشروع حتى لا يتعارض مع PORT العام الذي تضبطه أدوات أخرى
const PORT = Number(process.env.TANASEQ_PORT ?? (publicMode ? process.env.PORT : undefined) ?? 3001);

// TANASEQ_DB يُستخدم في الاختبارات فقط لقاعدة معزولة عن بيانات العرض
const { dbPath, privateDir } = storagePaths();
if (process.env.TANASEQ_FRESH_DB === '1' && process.env.TANASEQ_DB) {
  for (const suffix of ['', '-wal', '-shm']) rmSync(dbPath + suffix, { force: true });
}

const seed = readSeedFiles(DATA_DIR);
const { db, backupPath, applied } = await openDatabase(dbPath, seed);
if (backupPath) console.log(`نسخة احتياطية قبل الترحيل: ${path.relative(PROJECT_ROOT, backupPath)}`);
if (applied.length) console.log(`طُبّقت migrations: ${applied.join('، ')}`);

// Gemini من الخادم فقط: مساعد التنسيق وتحليل المستندات. دون مفتاح: وضع العرض، والتحليل غير متاح
// النسخة العامة لا تنشئ عميل Gemini أصلًا، حتى لو وُجد المفتاح، فلا طلبات ولا تكلفة
const geminiConfig = publicMode ? null : geminiConfigFromEnv();
const gemini = geminiConfig ? createGeminiClient(geminiConfig) : null;
// مزوّد الاختبار الوهمي لتحليل المستندات لا يعمل إلا بطلب صريح (اختبارات المتصفح)، وتَسِمه الواجهة
const mock = process.env.TANASEQ_AI_MOCK === '1' ? createMockExtractor() : null;
const documentAi = mock ?? (gemini ? geminiExtractor(gemini) : null);

const repo = createRepository(db, seed);
await syncDemoAccounts(createAccounts(db), repo, demo);

const app = createApp({
  repo,
  publicMode,
  demo,
  sessionSecret: loadSessionSecret(privateDir),
  privateDir,
  gemini: () => gemini,
  documentAi: () => documentAi,
  clientDist: CLIENT_DIST,
});

const accounts = db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number };
const server = app.listen(PORT, HOST, () => {
  console.log(`تناسق يعمل على http://${HOST}:${PORT}  (قاعدة البيانات: ${path.relative(PROJECT_ROOT, dbPath)})`);
  if (publicMode) console.log('Public mode: Gemini is off; the assistant uses labelled demo replies and no AI requests are sent.');
  else if (mock) console.log('تحليل المستندات: مزوّد اختبار وهمي (TANASEQ_AI_MOCK=1)');
  else console.log(`تحليل المستندات: ${gemini ? 'عبر Gemini' : 'غير متاح (لا يوجد GEMINI_API_KEY)'}`);
  if (publicMode) return;
  if (!gemini) console.log('مساعد التنسيق: وضع العرض (لا يوجد GEMINI_API_KEY في .env)');
  else
    void gemini.resolveModel().then(
      (m) => console.log(`مساعد التنسيق: المساعد متصل — Gemini (${m})`),
      (e: Error) => console.log(`مساعد التنسيق: تعذّر التحقق من Gemini (${e.message}). سيعمل وضع العرض عند التعذّر.`),
    );
  if (accounts.n === 0) console.log('لا توجد حسابات بعد. أنشئ حسابات العرض بالأمر: npm run setup:accounts');
});

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 2000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
