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

// Locally: this device only. In public deployment (TANASEQ_PUBLIC=1): all addresses and the PORT set by Railway
const publicMode = isPublicMode();
const demo = isDemoMode();
const HOST = publicMode ? '0.0.0.0' : '127.0.0.1';
// Locally, a project-specific variable avoids clashing with a generic PORT set by other tools
const PORT = Number(process.env.TANASEQ_PORT ?? (publicMode ? process.env.PORT : undefined) ?? 3001);

// TANASEQ_DB is used in tests only, for a database isolated from the demo data
const { dbPath, privateDir } = storagePaths();
if (process.env.TANASEQ_FRESH_DB === '1' && process.env.TANASEQ_DB) {
  for (const suffix of ['', '-wal', '-shm']) rmSync(dbPath + suffix, { force: true });
}

const seed = readSeedFiles(DATA_DIR);
const { db, backupPath, applied } = await openDatabase(dbPath, seed);
if (backupPath) console.log(`نسخة احتياطية قبل الترحيل: ${path.relative(PROJECT_ROOT, backupPath)}`);
if (applied.length) console.log(`طُبّقت migrations: ${applied.join('، ')}`);

// Gemini from the server only: coordination assistant and document analysis. Without a key: demo mode, and analysis is unavailable
// The public version never creates a Gemini client, even if the key exists, so there are no requests or costs
const geminiConfig = publicMode ? null : geminiConfigFromEnv();
const gemini = geminiConfig ? createGeminiClient(geminiConfig) : null;
// The mock test provider for document analysis runs only on explicit request (browser tests) and is labelled in the UI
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
