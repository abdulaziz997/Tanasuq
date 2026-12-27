import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Finds the project root (the directory containing package.json) by walking up from this file's location. */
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
/** Private directory for uploaded documents and the session secret; outside dist and never served as public files */
export const PRIVATE_DIR = path.join(DATA_DIR, 'private');
