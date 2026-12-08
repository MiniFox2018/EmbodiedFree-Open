import { withSchedulerLock } from '@/lib/scheduler-lock';
import { syncAllTwitterAccounts } from './collector';
import {
  ALLOWED_INTERVAL_MINUTES,
  getTwitterSyncState,
  initializeTwitterStreamStore,
  isTwitterInitialSyncDue,
  mutateTwitterStreamStore,
} from './store';
import type { TwitterStreamSchedule } from './types';

const SCHEDULER_TICK_MS = 60_000;

const g = globalThis as unknown as {
  __twitterSchedulerTimer?: ReturnType<typeof setInterval>;
  __twitterSchedulerStartup?: Promise<void>;
};

async function runTwitterSchedulerTick(): Promise<void> {
  try {
    await withSchedulerLock('twitter', async () => {
      if (getTwitterSyncState().running) return;
      const store = await initializeTwitterStreamStore();
      if (store.accounts.some((account) => isTwitterInitialSyncDue(account))) {
        await syncAllTwitterAccounts({ scope: 'add' });
        return;
      }
      if (!store.schedule.enabled) return;
      if (store.accounts.every((a) => !a.enabled)) return;

      const nowMs = Date.now();
      const nextMs = store.schedule.nextAutoRunAt
        ? Date.parse(store.schedule.nextAutoRunAt)
        : 0;

      if (!Number.isFinite(nextMs) || nowMs < nextMs) {
        return;
      }

      await syncAllTwitterAccounts({
        forceFresh: false,
        scope: 'auto',
        dateScope: 'recent',
      });
    });
  } catch (err) {
    console.warn('[TwitterStream] 自动定时同步失败:', err);
  }
}

export async function ensureTwitterSchedulerStarted(): Promise<void> {
  if (g.__twitterSchedulerTimer || process.env.NODE_ENV === 'test') return;

  g.__twitterSchedulerStartup ??= (async () => {
    try {
      await initializeTwitterStreamStore();
    } catch (err) {
      console.warn('[TwitterStream] 初始化自动同步计划失败:', err);
    }
    const timer = setInterval(runTwitterSchedulerTick, SCHEDULER_TICK_MS);
    timer.unref?.();
    g.__twitterSchedulerTimer = timer;
  })().finally(() => {
    delete g.__twitterSchedulerStartup;
  });
  await g.__twitterSchedulerStartup;
}

export function isValidTwitterInterval(minutes: unknown): minutes is number {
  return (
    typeof minutes === 'number' &&
    Number.isInteger(minutes) &&
    (ALLOWED_INTERVAL_MINUTES as readonly number[]).includes(minutes)
  );
}

export async function updateTwitterSchedule(patch: {
  enabled?: boolean;
  intervalMinutes?: number;
}): Promise<TwitterStreamSchedule> {
  return mutateTwitterStreamStore((store) => {
    if (typeof patch.enabled === 'boolean') {
      store.schedule.enabled = patch.enabled;
    }
    if (patch.intervalMinutes !== undefined && isValidTwitterInterval(patch.intervalMinutes)) {
      store.schedule.intervalMinutes = patch.intervalMinutes;
    }
    store.schedule.nextAutoRunAt = new Date(
      Date.now() + store.schedule.intervalMinutes * 60_000
    ).toISOString();
    return { ...store.schedule };
  });
}
