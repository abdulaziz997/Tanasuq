/** Creates the test accounts in the isolated E2E database set by TANASEQ_DB. Not for use on demo data. */
import path from 'node:path';
import { createAccounts } from '../../backend/auth.js';
import { createRepository, openDatabase, readSeedFiles } from '../../backend/db.js';
import { DATA_DIR, PROJECT_ROOT } from '../../backend/paths.js';
import { E2E_ACCOUNTS } from './accounts.js';

const target = process.env.TANASEQ_DB;
if (!target || !target.startsWith('test-results/')) throw new Error('TANASEQ_DB يجب أن يشير إلى قاعدة داخل test-results/.');
const seed = readSeedFiles(DATA_DIR);
const { db } = await openDatabase(path.resolve(PROJECT_ROOT, target), seed);
const repo = createRepository(db, seed);
const accounts = createAccounts(db);
for (const a of Object.values(E2E_ACCOUNTS)) {
  if (accounts.rawByUsername(a.username)) continue;
  await accounts.create({ username: a.username, display_name: a.display_name, password: a.password, role: a.role, agency_id: a.agency ? repo.agencyByName(a.agency)!.agency_id : null });
}
db.close();
