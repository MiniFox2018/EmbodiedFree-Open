import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getIntelDataRoot } from './data-paths';

export const ADMIN_SESSION_SECONDS = 30 * 24 * 60 * 60;
const SESSION_VALUE = /^(\d{13})\.[a-f0-9]{64}$/;

function sessionFile(token: string, value: string): string | null {
  const match = SESSION_VALUE.exec(value);
  if (!match) return null;
  // Only the keyed fingerprint goes on disk; a read-only data mount never exposes the cookie.
  const fingerprint = crypto.createHmac('sha256', token).update(value).digest('hex');
  return path.join(getIntelDataRoot(), '.sessions', `${match[1]}-${fingerprint}`);
}

export async function issueAdminSession(token: string): Promise<string> {
  const expiresAt = Date.now() + ADMIN_SESSION_SECONDS * 1000;
  const value = `${expiresAt}.${crypto.randomBytes(32).toString('hex')}`;
  const file = sessionFile(token, value)!;
  const dir = path.dirname(file);
  await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
  const entries = await fs.promises.readdir(dir);
  const now = Date.now();
  for (const name of entries) {
    const match = /^(\d{13})-[a-f0-9]{64}$/.exec(name);
    if (match && Number(match[1]) <= now) {
      await fs.promises.rm(path.join(dir, name), { force: true });
    }
  }
  await fs.promises.writeFile(file, '', { flag: 'wx', mode: 0o600 });
  return value;
}

export function isActiveAdminSession(token: string, value: string): boolean {
  const match = SESSION_VALUE.exec(value);
  if (!match || Number(match[1]) <= Date.now()) return false;
  const file = sessionFile(token, value);
  return file !== null && fs.existsSync(file);
}

export async function revokeAdminSession(token: string, value: string): Promise<void> {
  const file = sessionFile(token, value);
  if (file) await fs.promises.rm(file, { force: true });
}
