import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** يبحث عن جذر المشروع (المجلد الذي فيه package.json) صعودًا من موقع هذا الملف. */
function findProjectRoot(): string {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (;;) {
    if (existsSync(path.join(dir, 'package.json'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) throw new Error('تعذر العثور على جذر المشروع.');
    dir = parent;
  }
}

export const PROJECT_ROOT = findProjectRoot();
export const DATA_DIR = path.join(PROJECT_ROOT, 'database');
export const DEFAULT_DB_PATH = path.join(DATA_DIR, 'tanaseq.db');
export const CLIENT_DIST = path.join(PROJECT_ROOT, 'dist', 'client');
/** مجلد خاص للمستندات المرفوعة وسر الجلسات؛ خارج dist ولا يُقدَّم كملفات عامة */
export const PRIVATE_DIR = path.join(DATA_DIR, 'private');
