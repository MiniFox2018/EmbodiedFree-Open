import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export type LockResult<T> = { ran: true; value: T } | { ran: false };

export interface ProcessLockOptions {
  /** Maximum lock age in milliseconds before a seemingly live PID/host lock is treated as stale. */
  staleMs?: number;
}

const DEFAULT_WRITE_LOCK_STALE_MS = 60_000;
const ACTIVE_OWNERS_KEY = Symbol.for('embodiedfree.processLock.activeOwners');
const CURRENT_HOST = os.hostname().trim();

function getActiveOwners(): Set<string> {
  const globalStore = globalThis as Record<PropertyKey, unknown>;
  let owners = globalStore[ACTIVE_OWNERS_KEY] as Set<string> | undefined;
  if (!owners) {
    owners = new Set<string>();
    globalStore[ACTIVE_OWNERS_KEY] = owners;
  }
  return owners;
}

function errorCode(err: unknown): string | undefined {
  return (err as NodeJS.ErrnoException).code;
}

function ownerAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return errorCode(err) !== 'ESRCH';
  }
}

async function removeEmptyDirectory(dir: string): Promise<void> {
  try {
    await fs.rmdir(dir);
  } catch (err) {
    if (!['ENOENT', 'EEXIST', 'ENOTEMPTY', 'EPERM'].includes(errorCode(err) || '')) throw err;
  }
}

async function isRecoverableOwner(ownerPath: string, owner: string, staleMs?: number): Promise<boolean> {
  const match = /^([1-9]\d*)-[a-f0-9-]{36}$/.exec(owner);
  if (!match) return false;
  if (getActiveOwners().has(owner)) return false;

  const pid = Number(match[1]);
  if (!ownerAlive(pid)) return true;

  let ownerHost = '';
  let mtimeMs = Number.NaN;
  try {
    const handle = await fs.open(ownerPath, 'r');
    try {
      const [stat, content] = await Promise.all([handle.stat(), handle.readFile('utf8')]);
      mtimeMs = stat.mtimeMs;
      ownerHost = content.split('\n')[0]?.trim() || '';
    } finally {
      await handle.close();
    }
  } catch (err) {
    if (errorCode(err) === 'ENOENT') return true;
    throw err;
  }

  // Same PID on the same host/container without an active in-process handle means
  // the lock was orphaned before a restart (e.g. Docker container restarting as PID 1).
  if (pid === process.pid && (!ownerHost || ownerHost === CURRENT_HOST)) {
    return true;
  }

  if (
    staleMs !== undefined &&
    Number.isFinite(staleMs) &&
    staleMs >= 0 &&
    Number.isFinite(mtimeMs) &&
    Date.now() - mtimeMs >= staleMs
  ) {
    return true;
  }

  return false;
}

async function recoverLock(lock: string, staleMs?: number): Promise<boolean> {
  let entries: string[];
  try {
    entries = await fs.readdir(lock);
  } catch (err) {
    if (errorCode(err) === 'ENOENT') return true;
    if (errorCode(err) !== 'ENOTDIR') throw err;
    // Older schedulers used a PID file. An empty freshly created file can still have a live owner.
    try {
      const handle = await fs.open(lock, 'r');
      try {
        const stat = await handle.stat();
        if (!stat.isFile()) return false;
        const pid = Number((await handle.readFile('utf8')).split('\n')[0]);
        const ageMs = Date.now() - stat.mtimeMs;
        const expired = staleMs !== undefined && Number.isFinite(staleMs) && ageMs >= staleMs;
        const live = Number.isSafeInteger(pid) && pid > 0 ? ownerAlive(pid) && !expired : ageMs < 60_000;
        if (live) return false;
        // unlink cannot remove a replacement directory acquired by a newer worker.
        await fs.unlink(lock);
      } finally {
        await handle.close();
      }
    } catch (legacyError) {
      if (!['ENOENT', 'EISDIR', 'EPERM'].includes(errorCode(legacyError) || '')) throw legacyError;
    }
    return true;
  }
  if (entries.length) {
    if (entries.length !== 1) return false;
    const owner = entries[0];
    const ownerPath = path.join(lock, owner);
    if (!(await isRecoverableOwner(ownerPath, owner, staleMs))) return false;
    await fs.rm(ownerPath, { force: true });
  }
  await removeEmptyDirectory(lock);
  return true;
}

/** Atomic publication of a populated directory makes the owner visible from the first instant. */
export async function tryWithProcessLock<T>(
  lock: string,
  fn: () => Promise<T>,
  options?: ProcessLockOptions
): Promise<LockResult<T>> {
  const dir = path.dirname(lock);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const owner = `${process.pid}-${randomUUID()}`;
  const candidate = path.join(dir, owner);
  const activeOwners = getActiveOwners();
  await fs.mkdir(candidate, { mode: 0o700 });
  let acquired = false;
  activeOwners.add(owner);
  try {
    await fs.writeFile(path.join(candidate, owner), `${CURRENT_HOST}\n`);
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await fs.rename(candidate, lock);
        acquired = true;
        break;
      } catch (err) {
        if (!['EEXIST', 'ENOTEMPTY', 'ENOTDIR', 'EPERM'].includes(errorCode(err) || '')) throw err;
        if (attempt > 0 || !(await recoverLock(lock, options?.staleMs))) return { ran: false };
      }
    }
    return { ran: true, value: await fn() };
  } finally {
    try {
      if (acquired) {
        await fs.unlink(path.join(lock, owner)).catch((err) => {
          if (errorCode(err) !== 'ENOENT') throw err;
        });
        await removeEmptyDirectory(lock);
      } else {
        await fs.rm(candidate, { recursive: true, force: true });
      }
    } finally {
      activeOwners.delete(owner);
    }
  }
}

export async function withProcessWriteLock<T>(
  lock: string,
  fn: () => Promise<T>,
  options?: ProcessLockOptions
): Promise<T> {
  const staleMs = options?.staleMs ?? DEFAULT_WRITE_LOCK_STALE_MS;
  const deadline = Date.now() + 10_000;
  for (;;) {
    const result = await tryWithProcessLock(lock, fn, { staleMs });
    if (result.ran) return result.value;
    if (Date.now() >= deadline) throw new Error('文件正在被其他操作写入，请稍后重试');
    await delay(15);
  }
}
