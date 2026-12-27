import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { PROJECT_ROOT } from './paths.js';

/**
 * Loads .env variables from the project root if present (no extra library).
 * Variables already set in the environment take precedence. Never prints any value.
 */
export function loadEnvFile(file = path.join(PROJECT_ROOT, '.env')) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m || line.trim().startsWith('#')) continue;
    const key = m[1]!;
    let value = m[2]!;
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    if (process.env[key] === undefined && value !== '') process.env[key] = value;
  }
}

/** Session secret: from SESSION_SECRET, or a private file created once so sessions survive restarts */
export function loadSessionSecret(privateDir: string): string {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 32) return process.env.SESSION_SECRET;
  if (process.env.SESSION_SECRET && process.env.TANASEQ_PUBLIC === '1') throw new Error('SESSION_SECRET must be at least 32 characters.');
  mkdirSync(privateDir, { recursive: true });
  const file = path.join(privateDir, 'session-secret');
  if (existsSync(file)) return readFileSync(file, 'utf8').trim();
  const secret = randomBytes(48).toString('base64url');
  writeFileSync(file, secret, { mode: 0o600 });
  return secret;
}
