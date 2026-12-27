import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { PROJECT_ROOT } from './paths.js';

/**
 * يحمّل متغيرات .env من جذر المشروع إن وُجد (دون مكتبة إضافية).
 * المتغيرات المضبوطة مسبقًا في البيئة لها الأولوية. لا يطبع أي قيمة.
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

/** سر الجلسات: من SESSION_SECRET أو ملف خاص يُنشأ مرة واحدة حتى تبقى الجلسات بعد إعادة التشغيل */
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
