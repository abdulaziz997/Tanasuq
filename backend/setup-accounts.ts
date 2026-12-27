/**
 * Local setup command: creates an admin and two demo users from different agencies with random passwords.
 * Passwords are shown once in the terminal only, and only their hashes are stored. For local trials only.
 *
 * npm run setup:accounts            creates the accounts if they do not exist
 * npm run setup:accounts -- --reset regenerates passwords for the existing demo accounts
 */
import { createAccounts, generatePassword } from './auth.js';
import { loadEnvFile } from './config.js';
import { createRepository, openDatabase, readSeedFiles } from './db.js';
import { storagePaths } from './deploy.js';
import { DATA_DIR } from './paths.js';

loadEnvFile();
const { dbPath } = storagePaths();
const reset = process.argv.includes('--reset');

const seed = readSeedFiles(DATA_DIR);
const { db } = await openDatabase(dbPath, seed);
const repo = createRepository(db, seed);
const accounts = createAccounts(db);

const DEMO = [
  { username: 'admin', display_name: 'مسؤول التنسيق', role: 'admin' as const, agency: null },
  { username: 'water.user', display_name: 'ممثل جهة المياه', role: 'user' as const, agency: 'جهة المياه' },
  { username: 'lighting.user', display_name: 'ممثل جهة الإنارة', role: 'user' as const, agency: 'جهة الإنارة' },
];

const created: { username: string; password: string; role: string; agency: string }[] = [];
for (const d of DEMO) {
  const agency = d.agency ? repo.agencyByName(d.agency) : null;
  if (d.agency && !agency) {
    console.error(`الجهة «${d.agency}» غير موجودة في البيانات؛ تخطّي ${d.username}.`);
    continue;
  }
  const existing = accounts.rawByUsername(d.username);
  const password = generatePassword();
  if (existing) {
    if (!reset) continue;
    await accounts.setPassword(existing.user_id, password);
  } else {
    await accounts.create({ username: d.username, display_name: d.display_name, password, role: d.role, agency_id: agency?.agency_id ?? null });
  }
  created.push({ username: d.username, password, role: d.role === 'admin' ? 'مسؤول' : 'مستخدم جهة', agency: d.agency ?? 'كل الجهات' });
}
db.close();

if (created.length === 0) {
  console.log('حسابات العرض موجودة مسبقًا. لإعادة توليد كلمات المرور: npm run setup:accounts -- --reset');
} else {
  console.log('\nحسابات العرض للاستخدام المحلي فقط (تظهر كلمات المرور هذه المرة فقط، احفظها الآن):\n');
  for (const c of created) console.log(`  ${c.username.padEnd(15)} ${c.password}   ${c.role} — ${c.agency}`);
  console.log('\nغيّر كلمة المرور من صفحة «حسابي» بعد الدخول. هذه النسخة ليست جاهزة للنشر العام.\n');
}
