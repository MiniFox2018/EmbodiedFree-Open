import path from 'node:path';
import { getIntelDataRoot } from './data-paths';
import { tryWithProcessLock, type LockResult, type ProcessLockOptions } from './process-lock';

export type SchedulerLockResult<T> = LockResult<T>;

export const SCHEDULER_LOCK_STALE_MS = 6 * 60 * 60 * 1000;

export async function withSchedulerLock<T>(
  name: string,
  fn: () => Promise<T>,
  options?: ProcessLockOptions
): Promise<SchedulerLockResult<T>> {
  if (!/^[a-z0-9-]{1,32}$/.test(name)) throw new Error('invalid scheduler lock name');
  const staleMs = options?.staleMs ?? SCHEDULER_LOCK_STALE_MS;
  return tryWithProcessLock(path.join(getIntelDataRoot(), '.locks', name + '.lock'), fn, { staleMs });
}
