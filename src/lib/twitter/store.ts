import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { writeFileAtomic } from '@/lib/atomic-fs';
import { getExposedDataDir, getIntelDataRoot, getTwitterDataDir } from '@/lib/data-paths';
import { NgramIndex } from '@/lib/ngram-index';
import { withProcessWriteLock } from '@/lib/process-lock';
import { isEmbodiedMatch } from '../digest/embodied-match';
import { beijingDay, beijingDayFromMs, shiftDay } from '../digest/html-xml';
import {
  buildDefaultTwitterAccountConfigs,
  normalizeTwitterKey,
} from './defaults';
import type {
  TwitterAccountConfig,
  TwitterAccountSummary,
  TwitterDayBucket,
  TwitterFilterCounts,
  TwitterMonthSummary,
  TwitterSearchHit,
  TwitterSourceEngine,
  TwitterStreamFilter,
  TwitterStreamPayload,
  TwitterStreamSort,
  TwitterStreamSchedule,
  TwitterStreamStore,
  TwitterSyncLogEntry,
  TwitterSyncRuntimeState,
  TwitterTweetItem,
} from './types';

const STORE_FILENAME = 'twitter-stream.json';
const TWEET_SHARD_RE = /^tweets-(\d{4}-\d{2})\.json$/;
const STORE_VERSION = 2;
const MAX_TWEETS_PER_ACCOUNT = 800;
const MAX_SYNC_LOG_ENTRIES = 30;
/** Retains natural calendar months by default: current month + previous 2 months (3 months ≈ 90 days). Older months are auto-pruned on rollover. */
export const DEFAULT_TWITTER_RETENTION_MONTHS = 3;
export const TWITTER_RETENTION_MONTHS = DEFAULT_TWITTER_RETENTION_MONTHS;

export function resolveTwitterRetentionMonths(): number {
  const envVal = Number(process.env.TWITTER_RETENTION_MONTHS);
  if (Number.isFinite(envVal) && envVal >= 1) {
    return Math.min(12, Math.floor(envVal));
  }
  return DEFAULT_TWITTER_RETENTION_MONTHS;
}
/** Routine sync covers today + full previous day so yesterday's timeline is always backfilled completely. */
export const TWITTER_ROUTINE_SYNC_LOOKBACK_DAYS = 1;
export const DEFAULT_AUTO_INTERVAL_MINUTES = 240; // every 4 hours
export const ALLOWED_INTERVAL_MINUTES = [60, 120, 240, 360, 720, 1440] as const;

const ZH_WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;
const WEEKDAY_CACHE = new Map<string, string>();

export function beijingDayFromTimestamp(tsMs: number): string {
  if (!Number.isFinite(tsMs) || tsMs <= 0) return '';
  return beijingDayFromMs(tsMs);
}

interface TweetDerivedCache {
  day?: string;
  externalUrls?: string[];
  embodied?: boolean;
  codeOrPaper?: boolean;
  hasLinks?: boolean;
  hasMedia?: boolean;
  hasVideo?: boolean;
  signalScore?: number;
  haystack?: string;
  textNorm?: string;
  articleTitleNorm?: string;
}

const tweetDerivedMap = new WeakMap<object, TweetDerivedCache>();

function getTweetDerived(tweet: Pick<TwitterTweetItem, 'createdTimestamp' | 'createdAt'>): TweetDerivedCache {
  let entry = tweetDerivedMap.get(tweet);
  if (!entry) {
    entry = {};
    tweetDerivedMap.set(tweet, entry);
  }
  return entry;
}

const storeAccountIndexMap = new WeakMap<Record<string, TwitterTweetItem>, Map<string, Set<string>>>();

interface TwitterSearchIndexEntry {
  todayDay: string;
  accountCount: number;
  items: Array<{ tweet: TwitterTweetItem; day: string }>;
  ngram: NgramIndex;
}

const storeSearchIndexMap = new WeakMap<Record<string, TwitterTweetItem>, TwitterSearchIndexEntry>();

interface TwitterSliceCacheEntry {
  filterCounts: TwitterFilterCounts;
  byFilter: Map<TwitterStreamFilter, TwitterTweetItem[]>;
  sortedByKey: Map<string, TwitterTweetItem[]>;
}

interface TwitterWindowSnapshot {
  todayDay: string;
  accountCount: number;
  inWindowTweets: Array<{ tweet: TwitterTweetItem; day: string; month: string }>;
  accountWindowCounts: Map<string, number>;
  accountMonthCountsByMonth: Map<string, Map<string, number>>;
  accountDayCountsByDay: Map<string, Map<string, number>>;
  monthUniqueCounts: Map<string, number>;
  accountNewest: Map<string, string>;
  todayUniqueIds: Set<string>;
  todayAccountSet: Set<string>;
  windowUniqueIds: Set<string>;
  newestGlobalAt?: string;
  globalDayTweetCounts: Map<string, number>;
  globalDayAccountCounts: Map<string, number>;
  globalMonthTweetCounts: Map<string, number>;
  globalMonthAccountCounts: Map<string, number>;
  allUnique: TwitterTweetItem[];
  byMonthUnique: Map<string, TwitterTweetItem[]>;
  byDayUnique: Map<string, TwitterTweetItem[]>;
  unfilteredSlices: Map<string, TwitterSliceCacheEntry>;
}

const storeWindowSnapshotMap = new WeakMap<Record<string, TwitterTweetItem>, TwitterWindowSnapshot>();

function invalidateStoreDerivedCaches(tweetsByKey: Record<string, TwitterTweetItem>): void {
  storeSearchIndexMap.delete(tweetsByKey);
  storeWindowSnapshotMap.delete(tweetsByKey);
}

function getOrBuildAccountIndex(
  tweetsByKey: Record<string, TwitterTweetItem>
): Map<string, Set<string>> {
  let byAccount = storeAccountIndexMap.get(tweetsByKey);
  if (!byAccount) {
    byAccount = new Map<string, Set<string>>();
    for (const [k, item] of Object.entries(tweetsByKey)) {
      let set = byAccount.get(item.accountHandle);
      if (!set) {
        set = new Set<string>();
        byAccount.set(item.accountHandle, set);
      }
      set.add(k);
    }
    storeAccountIndexMap.set(tweetsByKey, byAccount);
  }
  return byAccount;
}

export function tweetBeijingDay(tweet: Pick<TwitterTweetItem, 'createdTimestamp' | 'createdAt'>): string {
  const cached = getTweetDerived(tweet);
  if (cached.day !== undefined) return cached.day;
  let day = '';
  if (Number.isFinite(tweet.createdTimestamp) && tweet.createdTimestamp > 0) {
    day = beijingDayFromTimestamp(tweet.createdTimestamp);
  } else {
    const parsed = Date.parse(tweet.createdAt || '');
    day = Number.isFinite(parsed) ? beijingDayFromTimestamp(parsed) : '';
  }
  cached.day = day;
  return day;
}

export function weekdayZhFromDay(day: string): string {
  const hit = WEEKDAY_CACHE.get(day);
  if (hit !== undefined) return hit;
  const [y, m, d] = day.split('-').map(Number);
  if (!y || !m || !d) return '';
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const label = ZH_WEEKDAYS[dow] || '';
  if (WEEKDAY_CACHE.size < 256) WEEKDAY_CACHE.set(day, label);
  return label;
}

export function shiftMonth(month: string, deltaMonths: number): string {
  const [y, m] = month.split('-').map(Number);
  if (!y || !m) return month;
  const dt = new Date(Date.UTC(y, m - 1 + deltaMonths, 1));
  const ny = dt.getUTCFullYear();
  const nm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  return `${ny}-${nm}`;
}

export function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number);
  if (!y || !m) return 30;
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function listMonthDays(month: string): string[] {
  const count = daysInMonth(month);
  const out: string[] = [];
  for (let d = 1; d <= count; d += 1) {
    out.push(`${month}-${String(d).padStart(2, '0')}`);
  }
  return out;
}

export function formatMonthLabelZh(month: string): { label: string; shortLabel: string } {
  const [y, m] = month.split('-').map(Number);
  if (!y || !m) return { label: month, shortLabel: month };
  return { label: `${y}年${m}月`, shortLabel: `${m}月` };
}

/**
 * Computes the natural-month retention window anchored at `todayDay` (Beijing UTC+8):
 * retains `resolveTwitterRetentionMonths()` calendar months (default 3: current month + previous 2 months ≈ 90 days),
 * e.g. on 2026-11-28 keeps `[2026-09-01 .. 2026-11-28]` covering `['2026-09', '2026-10', '2026-11']`.
 */
export function getTwitterRollingWindow(todayDay = beijingDay()): {
  todayDay: string;
  minDay: string;
  currentMonth: string;
  months: string[];
  nextPruneDay: string;
  days: string[];
} {
  const retentionMonths = resolveTwitterRetentionMonths();
  const currentMonth = todayDay.slice(0, 7);
  const months: string[] = [];
  for (let delta = -(retentionMonths - 1); delta <= 0; delta += 1) {
    months.push(shiftMonth(currentMonth, delta));
  }
  const minDay = `${months[0]}-01`;
  const nextPruneDay = `${shiftMonth(currentMonth, 1)}-01`;
  const days: string[] = [];
  for (const m of months) {
    for (const d of listMonthDays(m)) {
      if (d <= todayDay) days.push(d);
    }
  }
  return { todayDay, minDay, currentMonth, months, nextPruneDay, days };
}

/**
 * Computes the Beijing calendar days covered by routine sync:
 * `[yesterdayDay, todayDay]` (`[shiftDay(todayDay, -1), todayDay]`), so syncing today
 * always collects today's timeline AND backfills any late-day tweets missed on the previous day.
 */
export function getTwitterRoutineSyncDays(todayDay = beijingDay()): {
  todayDay: string;
  yesterdayDay: string;
  days: [string, string];
} {
  const yesterdayDay = shiftDay(todayDay, -TWITTER_ROUTINE_SYNC_LOOKBACK_DAYS);
  return {
    todayDay,
    yesterdayDay,
    days: [yesterdayDay, todayDay],
  };
}

/**
 * Permanently prunes all tweets older than the first day of the oldest retained month
 * (e.g. on 2026-12-01, everything before 2026-11-01 — all of October — is automatically deleted).
 */
export function pruneExpiredTwitterTweets(
  store: TwitterStreamStore,
  todayDay = beijingDay()
): number {
  const { minDay } = getTwitterRollingWindow(todayDay);
  const byAccount = storeAccountIndexMap.get(store.tweetsByKey);
  let removed = 0;
  for (const [key, item] of Object.entries(store.tweetsByKey)) {
    const day = tweetBeijingDay(item);
    if (!day || day < minDay || day > todayDay) {
      delete store.tweetsByKey[key];
      byAccount?.get(item.accountHandle)?.delete(key);
      removed += 1;
    }
  }
  if (removed > 0) invalidateStoreDerivedCaches(store.tweetsByKey);
  return removed;
}

const ENGINE_RICHNESS_RANK: Record<TwitterSourceEngine, number> = {
  'x-api-v2': 5,
  'x-ssr-direct': 5,
  'jina-fxtwitter': 4,
  'twitter-syndication': 3,
  'jina-syndication-cdn': 2,
  'jina-html': 1,
};

interface TwitterReadCacheEntry {
  fullPath: string;
  todayDay: string;
  signature: string;
  deadlinePersisted: boolean;
  data: TwitterStreamStore;
  corruptManifest?: Buffer;
  recoveredMonths?: string[];
}

interface TwitterShardCacheEntry {
  serialized: string;
  ino: number;
  mtimeMs: number;
  size: number;
}

const g = globalThis as unknown as {
  __twitterMutex?: Promise<unknown>;
  __twitterReadCache?: TwitterReadCacheEntry;
  __twitterShardJsonCache?: Map<string, TwitterShardCacheEntry>;
  __twitterSyncState?: TwitterSyncRuntimeState;
};

function getDataDir(): string {
  return getTwitterDataDir();
}

function getStorePath(): string {
  return path.join(getDataDir(), STORE_FILENAME);
}

function getTweetShardPath(dataDir: string, month: string): string {
  return path.join(dataDir, `tweets-${month}.json`);
}

function getShardJsonCache(): Map<string, TwitterShardCacheEntry> {
  if (!g.__twitterShardJsonCache) {
    g.__twitterShardJsonCache = new Map();
  }
  return g.__twitterShardJsonCache;
}

function isMissingFile(err: unknown): boolean {
  return (err as NodeJS.ErrnoException)?.code === 'ENOENT';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

async function computeTwitterStoreSignature(dataDir: string, months: string[]): Promise<string> {
  const files = [getStorePath(), ...months.map((month) => getTweetShardPath(dataDir, month))];
  const parts = await Promise.all(files.map(async (file) => {
    try {
      const st = await fs.stat(file);
      return `${st.ino}:${st.ctimeMs}:${st.mtimeMs}:${st.size}`;
    } catch (err) {
      if (isMissingFile(err)) return 'missing';
      throw err;
    }
  }));
  return parts.join('|');
}

export function tweetStorageKey(accountHandle: string, tweetId: string): string {
  return `${normalizeTwitterKey(accountHandle)}:${String(tweetId).trim()}`;
}

function isValidDeadline(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

export function isTwitterInitialSyncDue(account: TwitterAccountConfig, now = Date.now()): boolean {
  return account.enabled && account.pendingInitialSync === true &&
    !(Date.parse(account.initialSyncRetryAt || '') > now);
}

export function defaultTwitterSchedule(nowMs = Date.now()): TwitterStreamSchedule {
  return {
    enabled: true,
    intervalMinutes: DEFAULT_AUTO_INTERVAL_MINUTES,
    nextAutoRunAt: new Date(nowMs + DEFAULT_AUTO_INTERVAL_MINUTES * 60_000).toISOString(),
  };
}

export function defaultTwitterStreamStore(): TwitterStreamStore {
  return {
    version: STORE_VERSION,
    accounts: buildDefaultTwitterAccountConfigs(),
    tweetsByKey: {},
    schedule: defaultTwitterSchedule(),
    syncLog: [],
  };
}

export function getTwitterSyncState(): TwitterSyncRuntimeState {
  if (!g.__twitterSyncState) {
    g.__twitterSyncState = {
      running: false,
      cancelRequested: false,
      scope: 'idle',
      completedCount: 0,
      totalCount: 0,
      newTweetsSoFar: 0,
      todayNewTweetsSoFar: 0,
      yesterdayNewTweetsSoFar: 0,
    };
  }
  return { ...g.__twitterSyncState };
}

export function updateTwitterSyncState(
  patch: Partial<TwitterSyncRuntimeState>
): TwitterSyncRuntimeState {
  const prev = getTwitterSyncState();
  const next: TwitterSyncRuntimeState = { ...prev, ...patch };
  g.__twitterSyncState = next;
  return { ...next };
}

export function requestStopTwitterSync(): TwitterSyncRuntimeState {
  const prev = getTwitterSyncState();
  if (!prev.running) return prev;
  return updateTwitterSyncState({ cancelRequested: true });
}

export function isTwitterSyncCancelRequested(): boolean {
  return Boolean(g.__twitterSyncState?.cancelRequested);
}

export async function withTwitterStoreLock<T>(fn: () => Promise<T>): Promise<T> {
  const previous = g.__twitterMutex ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = previous.then(() => current);
  g.__twitterMutex = chained;
  await previous;
  try {
    return await fn();
  } finally {
    release();
    if (g.__twitterMutex === chained) {
      g.__twitterMutex = undefined;
    }
  }
}

function normalizeStore(raw: unknown): TwitterStreamStore {
  const fallback = defaultTwitterStreamStore();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return fallback;
  }
  const obj = raw as Partial<TwitterStreamStore>;
  const accounts: TwitterAccountConfig[] = [];
  const seenKeys = new Set<string>();

  if (Array.isArray(obj.accounts)) {
    for (const acc of obj.accounts) {
      if (!acc || typeof acc !== 'object') continue;
      const handle = String(acc.handle || acc.key || '').trim().replace(/^@+/, '');
      const key = normalizeTwitterKey(acc.key || handle);
      if (!key || seenKeys.has(key)) continue;
      seenKeys.add(key);
      const lastSyncStatus = acc.lastSyncStatus || 'idle';
      const savedAttempt = typeof acc.lastAttemptedAt === 'string' ? acc.lastAttemptedAt : undefined;
      const savedSync = typeof acc.lastSyncedAt === 'string' ? acc.lastSyncedAt : undefined;
      // Older stores recorded failed attempts in lastSyncedAt.
      const legacyFailed = !savedAttempt && (lastSyncStatus === 'error' || lastSyncStatus === 'partial');
      accounts.push({
        ...acc,
        key,
        handle: handle || key,
        displayName: String(acc.displayName || handle || key).trim(),
        enabled: acc.enabled !== false,
        addedAt: typeof acc.addedAt === 'string' && acc.addedAt ? acc.addedAt : new Date().toISOString(),
        pendingInitialSync: acc.pendingInitialSync === true || undefined,
        initialSyncRetryAt: isValidDeadline(acc.initialSyncRetryAt) ? acc.initialSyncRetryAt : undefined,
        lastAttemptedAt: savedAttempt || savedSync,
        lastSyncedAt: legacyFailed ? undefined : savedSync,
        lastSyncStatus,
      });
    }
  } else {
    accounts.push(...fallback.accounts);
  }

  const tweetsByKey: Record<string, TwitterTweetItem> = {};
  if (obj.tweetsByKey && typeof obj.tweetsByKey === 'object' && !Array.isArray(obj.tweetsByKey)) {
    for (const [k, item] of Object.entries(obj.tweetsByKey)) {
      if (!item || typeof item !== 'object' || !item.id) continue;
      const accountHandle = normalizeTwitterKey(item.accountHandle || k.split(':')[0] || item.authorHandle);
      if (!accountHandle) continue;
      const canonicalKey = tweetStorageKey(accountHandle, item.id);
      tweetsByKey[canonicalKey] = {
        ...item,
        id: String(item.id),
        conversationId: item.conversationId ? String(item.conversationId) : undefined,
        accountHandle,
        authorHandle: String(item.authorHandle || accountHandle),
        authorName: String(item.authorName || item.authorHandle || accountHandle),
        url: String(item.url || `https://x.com/${item.authorHandle || accountHandle}/status/${item.id}`),
        text: String(item.text || ''),
        createdAt: String(item.createdAt || new Date(item.createdTimestamp || Date.now()).toISOString()),
        createdTimestamp: Number.isFinite(Number(item.createdTimestamp))
          ? Number(item.createdTimestamp)
          : Date.parse(String(item.createdAt || '')) || 0,
        likes: Number(item.likes) || 0,
        retweets: Number(item.retweets) || 0,
        replies: Number(item.replies) || 0,
        media: Array.isArray(item.media) ? item.media : [],
        sourceEngine: item.sourceEngine || 'jina-fxtwitter',
        fetchedAt: String(item.fetchedAt || new Date().toISOString()),
      };
    }
  }

  const rawSched = obj.schedule;
  const intervalMinutes =
    rawSched &&
    typeof rawSched.intervalMinutes === 'number' &&
    Number.isFinite(rawSched.intervalMinutes) &&
    rawSched.intervalMinutes >= 30 &&
    rawSched.intervalMinutes <= 1440
      ? Math.round(rawSched.intervalMinutes)
      : DEFAULT_AUTO_INTERVAL_MINUTES;

  const lastAutoRunAt = isValidDeadline(rawSched?.lastAutoRunAt) ? rawSched.lastAutoRunAt : undefined;
  const deadlineBase = lastAutoRunAt ? Date.parse(lastAutoRunAt) : Date.now();
  const schedule: TwitterStreamSchedule = {
    enabled: rawSched ? rawSched.enabled !== false : true,
    intervalMinutes,
    lastAutoRunAt,
    nextAutoRunAt: isValidDeadline(rawSched?.nextAutoRunAt)
      ? rawSched.nextAutoRunAt
      : new Date(deadlineBase + intervalMinutes * 60_000).toISOString(),
  };

  const syncLog: TwitterSyncLogEntry[] = Array.isArray(obj.syncLog)
    ? obj.syncLog.slice(0, MAX_SYNC_LOG_ENTRIES)
    : [];

  return {
    version: STORE_VERSION,
    accounts,
    tweetsByKey,
    schedule,
    lastFullSyncAt: typeof obj.lastFullSyncAt === 'string' ? obj.lastFullSyncAt : undefined,
    syncLog,
  };
}

async function readTwitterStore(retryChangedManifest = true): Promise<TwitterReadCacheEntry> {
  const dataDir = getDataDir();
  const fullPath = getStorePath();
  const todayDay = beijingDay();
  const { months } = getTwitterRollingWindow(todayDay);
  const signature = await computeTwitterStoreSignature(dataDir, months);
  const hit = g.__twitterReadCache;
  if (hit?.deadlinePersisted && hit.fullPath === fullPath && hit.todayDay === todayDay && hit.signature === signature) {
    return hit;
  }

  let manifest: Record<string, unknown> | undefined;
  let manifestBytes: Buffer | undefined;
  let corruptManifest: Buffer | undefined;
  try {
    const raw = await fs.readFile(fullPath);
    manifestBytes = raw;
    try {
      const parsed: unknown = JSON.parse(raw.toString('utf8'));
      if (isRecord(parsed)) manifest = parsed;
      else corruptManifest = raw;
    } catch {
      corruptManifest = raw;
    }
  } catch (err) {
    if (!isMissingFile(err)) throw err;
  }

  // Load v1 inline tweets first. Retained shards are discoverable even without a manifest.
  const merged = Object.assign(Object.create(null), manifest?.tweetsByKey);
  const listedMonths = Array.isArray(manifest?.shardMonths) ? new Set(manifest.shardMonths) : null;
  const foundMonths: string[] = [];
  for (const month of months) {
    const expected = listedMonths?.has(month);
    if (manifest?.shardMonthsComplete === true && listedMonths && !expected) continue;
    const shardPath = getTweetShardPath(dataDir, month);
    let raw: string;
    try {
      raw = await fs.readFile(shardPath, 'utf8');
    } catch (err) {
      if (isMissingFile(err)) {
        if (!expected) continue;
        if (retryChangedManifest) {
          const current = await fs.readFile(fullPath).catch((error: unknown) => {
            if (isMissingFile(error)) return undefined;
            throw error;
          });
          // A reader might hold the previous manifest while the writer removes retired shards.
          if (!current || !manifestBytes?.equals(current)) return readTwitterStore(false);
        }
      }
      throw new Error(`无法读取推特归档分片 tweets-${month}.json`, { cause: err });
    }
    try {
      const shard: unknown = JSON.parse(raw);
      if (!isRecord(shard) || !isRecord(shard.tweetsByKey) ||
          (shard.month !== undefined && shard.month !== month) ||
          Object.values(shard.tweetsByKey).some((item) => !isRecord(item) || !item.id ||
            !(Number(item.createdTimestamp) > 0 || Number.isFinite(Date.parse(String(item.createdAt)))))) {
        throw new Error('invalid tweetsByKey or month');
      }
      Object.assign(merged, shard.tweetsByKey);
    } catch (err) {
      throw new Error(`推特归档分片 tweets-${month}.json 损坏`, { cause: err });
    }
    foundMonths.push(month);
    try {
      const st = await fs.stat(shardPath);
      getShardJsonCache().set(shardPath, {
        serialized: raw,
        ino: st.ino,
        mtimeMs: st.mtimeMs,
        size: st.size,
      });
    } catch {
      getShardJsonCache().delete(shardPath);
    }
  }

  const data = normalizeStore({ ...manifest, tweetsByKey: merged });
  pruneExpiredTwitterTweets(data, todayDay);
  if (!manifest) {
    // Keep archived custom accounts visible. Their former subscription settings are unknown.
    const keys = new Set(data.accounts.map((account) => account.key));
    for (const tweet of Object.values(data.tweetsByKey)) {
      const key = tweet.accountHandle;
      if (keys.has(key)) continue;
      keys.add(key);
      data.accounts.push({ key, handle: key, displayName: key, enabled: false, addedAt: tweet.fetchedAt });
    }
  }
  const entry = {
    fullPath, todayDay, signature, data, corruptManifest,
    recoveredMonths: manifest ? undefined : foundMonths,
    deadlinePersisted: isRecord(manifest?.schedule) && isValidDeadline(manifest.schedule.nextAutoRunAt),
  };
  g.__twitterReadCache = entry;
  return entry;
}

export async function peekTwitterStreamStore(): Promise<TwitterStreamStore> {
  return (await readTwitterStore()).data;
}

export async function getTwitterStreamStore(): Promise<TwitterStreamStore> {
  return structuredClone((await readTwitterStore()).data);
}

async function writeTwitterManifest(store: TwitterStreamStore, shardMonths: string[], corruptManifest?: Buffer): Promise<void> {
  const target = getStorePath();
  if (corruptManifest) {
    await fs.writeFile(`${target}.corrupt.${randomUUID()}`, corruptManifest, { flag: 'wx' });
  }
  await writeFileAtomic(target, JSON.stringify({
    version: STORE_VERSION,
    sharded: true,
    shardMonths,
    shardMonthsComplete: true,
    accounts: store.accounts,
    schedule: store.schedule,
    lastFullSyncAt: store.lastFullSyncAt,
    syncLog: store.syncLog,
  }));
}

async function writeTwitterStoreAtomic(store: TwitterStreamStore, corruptManifest?: Buffer): Promise<void> {
  const todayDay = beijingDay();
  pruneExpiredTwitterTweets(store, todayDay);
  const { months: retainedMonths } = getTwitterRollingWindow(todayDay);
  const dataDir = getDataDir();
  await fs.mkdir(dataDir, { recursive: true });

  // Group tweets by Beijing calendar month so unchanged months skip disk I/O completely
  const byMonth = new Map<string, Record<string, TwitterTweetItem>>();
  for (const m of retainedMonths) {
    byMonth.set(m, {});
  }
  for (const [k, item] of Object.entries(store.tweetsByKey)) {
    const day = tweetBeijingDay(item);
    const month = day.slice(0, 7);
    const bucket = byMonth.get(month);
    if (bucket) bucket[k] = item;
  }

  const shardCache = getShardJsonCache();
  const activeShardMonths: string[] = [];

  for (const [month, monthTweets] of byMonth.entries()) {
    const shardPath = getTweetShardPath(dataDir, month);
    const hasTweets = Object.keys(monthTweets).length > 0;
    if (hasTweets) {
      activeShardMonths.push(month);
      const serialized = JSON.stringify({
        version: STORE_VERSION,
        month,
        tweetsByKey: monthTweets,
      });
      const cached = shardCache.get(shardPath);
      let diskMatches = false;
      if (cached && cached.serialized === serialized) {
        try {
          const st = await fs.stat(shardPath);
          diskMatches =
            st.ino === cached.ino &&
            st.mtimeMs === cached.mtimeMs &&
            st.size === cached.size;
        } catch {
          diskMatches = false;
        }
      }
      if (!diskMatches) {
        await writeFileAtomic(shardPath, serialized);
        try {
          const st = await fs.stat(shardPath);
          shardCache.set(shardPath, {
            serialized,
            ino: st.ino,
            mtimeMs: st.mtimeMs,
            size: st.size,
          });
        } catch {
          shardCache.delete(shardPath);
        }
      }
    }
  }

  // The old manifest must still be readable if committing the new one fails.
  await writeTwitterManifest(store, activeShardMonths, corruptManifest);
  const activeMonths = new Set(activeShardMonths);
  try {
    const existingFiles = await fs.readdir(dataDir);
    for (const name of existingFiles) {
      const m = name.match(TWEET_SHARD_RE);
      if (m && !activeMonths.has(m[1])) {
        const stalePath = path.join(dataDir, name);
        shardCache.delete(stalePath);
        await fs.unlink(stalePath).catch(() => {});
      }
    }
  } catch {
    // ignore readdir failure
  }

  try {
    const signature = await computeTwitterStoreSignature(dataDir, retainedMonths);
    g.__twitterReadCache = {
      fullPath: getStorePath(),
      todayDay,
      signature,
      deadlinePersisted: isValidDeadline(store.schedule.nextAutoRunAt),
      data: structuredClone(store),
    };
  } catch {
    g.__twitterReadCache = undefined;
  }
}

export async function initializeTwitterStreamStore(): Promise<TwitterStreamStore> {
  return withTwitterStoreLock(async () => {
    const entry = await readTwitterStore();
    const store = structuredClone(entry.data);
    if (!entry.deadlinePersisted) {
      if (entry.recoveredMonths) {
        // A replacement manifest needs only metadata. Leave the recovered shard files byte-for-byte intact.
        await writeTwitterManifest(store, entry.recoveredMonths, entry.corruptManifest);
      } else {
        await writeTwitterStoreAtomic(store);
      }
    }
    return store;
  });
}

export async function mutateTwitterStreamStore<T>(
  mutator: (store: TwitterStreamStore) => T | Promise<T>
): Promise<T> {
  return withTwitterStoreLock(() =>
    withProcessWriteLock(
      path.join(getIntelDataRoot(), '.locks', 'twitter-store.lock'),
      async () => {
        const entry = await readTwitterStore();
        const store = structuredClone(entry.data);
        const result = await mutator(store);
        await writeTwitterStoreAtomic(store, entry.corruptManifest);
        return result;
      }
    )
  );
}

/**
 * Merges incoming tweets for a single account into `store.tweetsByKey`,
 * preserving richer payloads (e.g., FxTwitter full note-tweets/media/quotes/views
 * over truncated syndication/HTML payloads) while updating live metrics and pinned state.
 */
export function mergeAccountTweets(
  store: TwitterStreamStore,
  accountKey: string,
  incoming: TwitterTweetItem[],
  options?: {
    clearUnseenPinned?: boolean;
    onlyDay?: string;
    allowedDays?: Iterable<string>;
    todayDay?: string;
    skipGlobalPrune?: boolean;
  }
): {
  newCount: number;
  newByDay: Record<string, number>;
  totalForAccount: number;
  newestTweetAt?: string;
} {
  const normKey = normalizeTwitterKey(accountKey);
  const todayDay = options?.todayDay || beijingDay();
  const { minDay } = getTwitterRollingWindow(todayDay);
  const allowedDaySet = options?.allowedDays
    ? new Set(options.allowedDays)
    : options?.onlyDay
      ? new Set([options.onlyDay])
      : null;

  // Filter incoming strictly to the retained natural-month window (and optional allowed day set e.g. [yesterday, today])
  const acceptedIncoming = incoming.filter((t) => {
    const d = tweetBeijingDay(t);
    if (!d || d < minDay || d > todayDay) return false;
    if (allowedDaySet && !allowedDaySet.has(d)) return false;
    return true;
  });

  const byAccount = getOrBuildAccountIndex(store.tweetsByKey);
  let accountKeys = byAccount.get(normKey);
  if (!accountKeys) {
    accountKeys = new Set<string>();
    byAccount.set(normKey, accountKeys);
  }

  const incomingPinnedIds = new Set(
    acceptedIncoming.filter((t) => t.isPinned).map((t) => t.id)
  );

  if (options?.clearUnseenPinned && acceptedIncoming.length > 0) {
    for (const k of accountKeys) {
      const item = store.tweetsByKey[k];
      if (!item) {
        accountKeys.delete(k);
        continue;
      }
      if (item.isPinned && !incomingPinnedIds.has(item.id)) {
        item.isPinned = false;
      }
    }
  }

  let newCount = 0;
  const newByDay: Record<string, number> = {};

  for (const rawItem of acceptedIncoming) {
    const item: TwitterTweetItem = { ...rawItem, accountHandle: normKey };
    const storageKey = tweetStorageKey(normKey, item.id);
    const existing = store.tweetsByKey[storageKey];
    if (!existing) {
      store.tweetsByKey[storageKey] = item;
      accountKeys.add(storageKey);
      newCount += 1;
      const itemDay = tweetBeijingDay(item);
      if (itemDay) {
        newByDay[itemDay] = (newByDay[itemDay] || 0) + 1;
      }
      continue;
    }

    const existingRank = ENGINE_RICHNESS_RANK[existing.sourceEngine] ?? 1;
    const incomingRank = ENGINE_RICHNESS_RANK[item.sourceEngine] ?? 1;
    const incomingTruncatesNote =
      Boolean(existing.isNoteTweet) &&
      (!item.isNoteTweet || item.text.length < existing.text.length);
    const incomingUpgradesNote =
      Boolean(item.isNoteTweet) &&
      !existing.isNoteTweet &&
      item.text.length >= existing.text.length;
    const preferIncomingBody =
      incomingUpgradesNote ||
      (!incomingTruncatesNote && incomingRank > existingRank) ||
      (incomingRank === existingRank &&
        (Boolean(item.isNoteTweet) && !existing.isNoteTweet
          ? true
          : incomingTruncatesNote
            ? false
            : item.text.length >= existing.text.length)) ||
      (item.text.length > existing.text.length + 20 && !existing.isNoteTweet);

    const base = preferIncomingBody ? item : existing;
    const secondary = preferIncomingBody ? existing : item;

    store.tweetsByKey[storageKey] = {
      ...secondary,
      ...base,
      accountHandle: normKey,
      text: base.text || secondary.text,
      isNoteTweet: Boolean(base.isNoteTweet),
      authorAvatar: item.authorAvatar || existing.authorAvatar,
      authorName: item.authorName || existing.authorName,
      authorVerified: item.authorVerified ?? existing.authorVerified,
      isPinned: item.isPinned !== undefined ? item.isPinned : existing.isPinned,
      isRepost: item.isRepost ?? existing.isRepost,
      repostedByHandle: item.repostedByHandle || existing.repostedByHandle,
      isReply: base.isReply ?? secondary.isReply,
      replyingTo: base.replyingTo || secondary.replyingTo,
      conversationId: base.conversationId || secondary.conversationId,
      media: base.media.length > 0 ? base.media : secondary.media,
      quote: base.quote || secondary.quote,
      article: base.article || secondary.article,
      externalLinks:
        base.externalLinks && base.externalLinks.length > 0
          ? base.externalLinks
          : secondary.externalLinks,
      likes: Math.max(existing.likes || 0, item.likes || 0),
      retweets: Math.max(existing.retweets || 0, item.retweets || 0),
      replies: Math.max(existing.replies || 0, item.replies || 0),
      quotes:
        item.quotes !== undefined || existing.quotes !== undefined
          ? Math.max(existing.quotes || 0, item.quotes || 0)
          : undefined,
      bookmarks:
        item.bookmarks !== undefined || existing.bookmarks !== undefined
          ? Math.max(existing.bookmarks || 0, item.bookmarks || 0)
          : undefined,
      views:
        item.views !== undefined || existing.views !== undefined
          ? Math.max(existing.views || 0, item.views || 0)
          : undefined,
      fetchedAt: item.fetchedAt,
    };
    accountKeys.add(storageKey);
  }

  // Enforce natural-month retention deletion (drops anything older than minDay, including old pinned tweets)
  if (!options?.skipGlobalPrune) {
    pruneExpiredTwitterTweets(store, todayDay);
  }

  // Enforce per-account cap within the retained window in O(accountTweets) instead of O(totalTweets)
  const accountEntries: Array<[string, TwitterTweetItem]> = [];
  for (const k of accountKeys) {
    const item = store.tweetsByKey[k];
    if (!item || item.accountHandle !== normKey) {
      accountKeys.delete(k);
      continue;
    }
    if (options?.skipGlobalPrune) {
      const d = tweetBeijingDay(item);
      if (!d || d < minDay || d > todayDay) {
        delete store.tweetsByKey[k];
        accountKeys.delete(k);
        continue;
      }
    }
    accountEntries.push([k, item]);
  }
  accountEntries.sort((a, b) => b[1].createdTimestamp - a[1].createdTimestamp);

  if (accountEntries.length > MAX_TWEETS_PER_ACCOUNT) {
    for (let i = MAX_TWEETS_PER_ACCOUNT; i < accountEntries.length; i++) {
      const dropKey = accountEntries[i][0];
      delete store.tweetsByKey[dropKey];
      accountKeys.delete(dropKey);
    }
    accountEntries.length = MAX_TWEETS_PER_ACCOUNT;
  }

  invalidateStoreDerivedCaches(store.tweetsByKey);

  return {
    newCount,
    newByDay,
    totalForAccount: accountEntries.length,
    newestTweetAt: accountEntries[0]?.[1].createdAt,
  };
}

export function appendTwitterSyncLog(
  store: TwitterStreamStore,
  entry: TwitterSyncLogEntry
): void {
  store.syncLog = [entry, ...(store.syncLog || [])].slice(0, MAX_SYNC_LOG_ENTRIES);
}

/* ============================================================================
 * High-Signal Classification, Ranking & Multi-Term Archive Search
 * ============================================================================ */

const INTERNAL_TWITTER_HOSTS = new Set([
  'x.com',
  'www.x.com',
  'mobile.x.com',
  'twitter.com',
  'www.twitter.com',
  'mobile.twitter.com',
  't.co',
  'pic.twitter.com',
  'pic.x.com',
]);

const CODE_PAPER_HOST_RE =
  /(?:^|\.)(?:github\.com|arxiv\.org|huggingface\.co|hf\.co|openreview\.net|paperswithcode\.com|zenodo\.org|colab\.research\.google\.com|kaggle\.com|pypi\.org|npmjs\.com|gitlab\.com|modelscope\.cn)$/i;

const CODE_PAPER_TEXT_RE =
  /\b(?:arxiv[:.\s]?\d{4}\.\d{4,5}|github\.com\/[\w.-]+\/[\w.-]+|huggingface\.co\/[\w.-]+|open[- ]?source(?:d)?\s+(?:code|weights|model|dataset|checkpoint|repo)|release(?:d|ing)?\s+(?:the\s+)?(?:code|weights|checkpoint|dataset|paper)|technical\s+report|whitepaper)\b|开源(?:代码|权重|模型|数据集)|技术报告|论文链接|arXiv/i;

const INLINE_URL_RE = /https?:\/\/[^\s<>()]+/gi;

const TWITTER_QUERY_SYNONYMS: ReadonlyArray<readonly string[]> = [
  ['pi0', 'π0', 'openpi'],
  ['sim2real', 'sim-to-real'],
  ['so101', 'so-101'],
  ['so100', 'so-100'],
  ['ros2', 'ros 2'],
  ['gr00t', 'groot'],
  ['vla', 'vision-language-action'],
  ['humanoid', '人形机器人', '人形'],
  ['embodied', '具身'],
  ['dexterous', '灵巧手'],
  ['teleop', 'teleoperation', '遥操作'],
];

const TWITTER_SYNONYM_MAP = (() => {
  const m = new Map<string, string[]>();
  for (const group of TWITTER_QUERY_SYNONYMS) {
    const normGroup = group.map((g) => g.normalize('NFKC').toLowerCase());
    for (const term of normGroup) {
      m.set(term, normGroup);
    }
  }
  return m;
})();

export function extractTweetExternalUrls(tweet: TwitterTweetItem): string[] {
  const cached = getTweetDerived(tweet);
  if (cached.externalUrls !== undefined) return cached.externalUrls;

  const urls: string[] = [];
  const seen = new Set<string>();
  const push = (raw: string | undefined) => {
    if (!raw) return;
    const cleaned = raw.trim().replace(/[.,;:!?)\]"'»]+$/, '');
    if (!/^https?:\/\//i.test(cleaned)) return;
    try {
      const u = new URL(cleaned);
      const host = u.hostname.toLowerCase();
      if (INTERNAL_TWITTER_HOSTS.has(host)) return;
      const href = u.toString();
      if (seen.has(href)) return;
      seen.add(href);
      urls.push(href);
    } catch {
      // ignore malformed url
    }
  };

  for (const link of tweet.externalLinks || []) {
    push(link.url);
  }
  const textCombined = tweet.quote?.text
    ? `${tweet.text || ''}\n${tweet.quote.text}`
    : tweet.text || '';
  if (textCombined.includes('http')) {
    for (const match of textCombined.match(INLINE_URL_RE) || []) {
      push(match);
    }
  }
  cached.externalUrls = urls;
  return urls;
}

export function isTweetEmbodied(tweet: TwitterTweetItem): boolean {
  const cached = getTweetDerived(tweet);
  if (cached.embodied !== undefined) return cached.embodied;
  const nlIdx = tweet.text.indexOf('\n');
  const headline = tweet.article?.title || (nlIdx === -1 ? tweet.text : tweet.text.slice(0, nlIdx));
  const body =
    !tweet.quote?.text && !tweet.article?.previewText && (!tweet.externalLinks || tweet.externalLinks.length === 0)
      ? tweet.text
      : [
          tweet.text,
          tweet.quote?.text || '',
          tweet.article?.previewText || '',
          ...(tweet.externalLinks || []).map((l) => `${l.display || ''} ${l.url}`),
        ]
          .filter(Boolean)
          .join('\n');
  const res = isEmbodiedMatch(headline, body);
  cached.embodied = res;
  return res;
}

export function isTweetCodeOrPaper(tweet: TwitterTweetItem): boolean {
  const cached = getTweetDerived(tweet);
  if (cached.codeOrPaper !== undefined) return cached.codeOrPaper;
  const urls = extractTweetExternalUrls(tweet);
  let matched = false;
  for (const href of urls) {
    try {
      const host = new URL(href).hostname.toLowerCase();
      if (CODE_PAPER_HOST_RE.test(host)) {
        matched = true;
        break;
      }
    } catch {
      // ignore
    }
  }
  if (!matched) {
    const combined = `${tweet.text || ''}\n${tweet.quote?.text || ''}\n${tweet.article?.title || ''}`;
    matched = CODE_PAPER_TEXT_RE.test(combined);
  }
  cached.codeOrPaper = matched;
  return matched;
}

export function isTweetHasLinks(tweet: TwitterTweetItem): boolean {
  const cached = getTweetDerived(tweet);
  if (cached.hasLinks !== undefined) return cached.hasLinks;
  const res = Boolean(tweet.article) || extractTweetExternalUrls(tweet).length > 0;
  cached.hasLinks = res;
  return res;
}

export function isTweetHasMedia(tweet: TwitterTweetItem): boolean {
  const cached = getTweetDerived(tweet);
  if (cached.hasMedia !== undefined) return cached.hasMedia;
  const res = Boolean(
    (tweet.media && tweet.media.length > 0) ||
      (tweet.quote?.media && tweet.quote.media.length > 0)
  );
  cached.hasMedia = res;
  return res;
}

export function isTweetHasVideo(tweet: TwitterTweetItem): boolean {
  const cached = getTweetDerived(tweet);
  if (cached.hasVideo !== undefined) return cached.hasVideo;
  const hasVid = (list?: TwitterTweetItem['media']) =>
    Boolean(list?.some((m) => m.type === 'video' || m.type === 'gif'));
  const res = hasVid(tweet.media) || hasVid(tweet.quote?.media);
  cached.hasVideo = res;
  return res;
}

export function isTweetHighlight(tweet: TwitterTweetItem): boolean {
  return Boolean(tweet.isPinned || tweet.isNoteTweet || tweet.quote || tweet.article);
}

/**
 * Dampened bookmark-to-like signal score: promotes technical guides, repos, papers,
 * and bookmark-dense posts while filtering out pure high-like low-bookmark viral noise.
 */
export function computeTweetSignalScore(tweet: TwitterTweetItem): number {
  const cached = getTweetDerived(tweet);
  if (cached.signalScore !== undefined) return cached.signalScore;

  const likes = Math.max(0, tweet.likes || 0);
  const bookmarks = Math.max(0, tweet.bookmarks || 0);
  const retweets = Math.max(0, tweet.retweets || 0);

  let score =
    bookmarks > 0
      ? (bookmarks / (likes + 15)) * Math.log10(bookmarks + 10) * 100
      : Math.log10(retweets * 2 + likes + 1) * 4;

  if (isTweetCodeOrPaper(tweet)) score += 18;
  if (tweet.article || tweet.isNoteTweet) score += 12;
  if (isTweetEmbodied(tweet)) score += 10;
  if (tweet.isRepost) score *= 0.9;

  const rounded = Math.round(score * 100) / 100;
  cached.signalScore = rounded;
  return rounded;
}

function parseTwitterSearchQuery(rawQuery: string): {
  includes: string[][];
  excludes: string[][];
  rawTerms: string[];
} {
  const normalized = (rawQuery || '').normalize('NFKC').trim().toLowerCase();
  if (!normalized) return { includes: [], excludes: [], rawTerms: [] };

  const tokens: string[] = [];
  const tokenRe = /-?"([^"]+)"|(\S+)/g;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(normalized)) !== null) {
    const raw = match[0];
    const quoted = match[1];
    if (quoted !== undefined) {
      tokens.push(raw.startsWith('-') ? `-${quoted.trim()}` : quoted.trim());
    } else if (match[2]) {
      tokens.push(match[2].trim());
    }
  }

  const includes: string[][] = [];
  const excludes: string[][] = [];
  const rawTerms: string[] = [];

  for (const tok of tokens) {
    if (!tok) continue;
    if (tok.startsWith('-') && tok.length > 1) {
      const term = tok.slice(1).trim();
      if (!term) continue;
      excludes.push(TWITTER_SYNONYM_MAP.get(term) || [term]);
    } else {
      const term = tok.replace(/^@/, '');
      if (!term) continue;
      rawTerms.push(term);
      includes.push(TWITTER_SYNONYM_MAP.get(term) || [term]);
    }
  }

  return { includes, excludes, rawTerms };
}

function buildTweetSearchHaystack(tweet: TwitterTweetItem): string {
  const cached = getTweetDerived(tweet);
  if (cached.haystack !== undefined) return cached.haystack;
  const hay = [
    tweet.text,
    tweet.authorHandle,
    tweet.authorName,
    tweet.accountHandle,
    tweet.quote?.text || '',
    tweet.quote?.authorHandle || '',
    tweet.quote?.authorName || '',
    tweet.article?.title || '',
    tweet.article?.previewText || '',
    ...(tweet.externalLinks || []).map((l) => `${l.display || ''} ${l.url}`),
  ]
    .join(' ')
    .normalize('NFKC')
    .toLowerCase();
  cached.haystack = hay;
  return hay;
}

function matchesParsedTwitterQuery(
  tweet: TwitterTweetItem,
  parsed: { includes: string[][]; excludes: string[][] }
): boolean {
  if (parsed.includes.length === 0 && parsed.excludes.length === 0) return true;
  const hay = buildTweetSearchHaystack(tweet);
  for (const group of parsed.includes) {
    if (!group.some((variant) => hay.includes(variant))) return false;
  }
  for (const group of parsed.excludes) {
    if (group.some((variant) => hay.includes(variant))) return false;
  }
  return true;
}

export function matchesTwitterQuery(tweet: TwitterTweetItem, rawQuery: string): boolean {
  const parsed = parseTwitterSearchQuery(rawQuery);
  return matchesParsedTwitterQuery(tweet, parsed);
}

function getOrBuildSearchIndex(
  store: TwitterStreamStore,
  todayDay: string
): TwitterSearchIndexEntry {
  const cached = storeSearchIndexMap.get(store.tweetsByKey);
  if (cached && cached.todayDay === todayDay && cached.accountCount === store.accounts.length) {
    return cached;
  }
  const { minDay } = getTwitterRollingWindow(todayDay);
  const accountKeysSet = new Set(store.accounts.map((a) => a.key));
  const uniqueById = new Map<string, { tweet: TwitterTweetItem; day: string }>();

  for (const t of Object.values(store.tweetsByKey)) {
    if (!accountKeysSet.has(t.accountHandle)) continue;
    const d = tweetBeijingDay(t);
    if (!d || d < minDay || d > todayDay) continue;
    const prev = uniqueById.get(t.id);
    if (!prev || (prev.tweet.isRepost && !t.isRepost)) {
      uniqueById.set(t.id, { tweet: t, day: d });
    }
  }

  const items = Array.from(uniqueById.values());
  const ngram = new NgramIndex(items.length);
  for (let i = 0; i < items.length; i++) {
    ngram.addDocument(i, buildTweetSearchHaystack(items[i].tweet));
  }
  const entry: TwitterSearchIndexEntry = {
    todayDay,
    accountCount: store.accounts.length,
    items,
    ngram,
  };
  storeSearchIndexMap.set(store.tweetsByKey, entry);
  return entry;
}

export function searchTwitterArchive(
  store: TwitterStreamStore,
  rawQuery: string,
  limit = 10,
  todayDay = beijingDay()
): TwitterSearchHit[] {
  const trimmed = (rawQuery || '').trim();
  if (!trimmed) return [];
  const parsed = parseTwitterSearchQuery(trimmed);
  if (parsed.includes.length === 0 && parsed.excludes.length === 0) return [];

  const idxEntry = getOrBuildSearchIndex(store, todayDay);
  const candidateIds =
    parsed.includes.length > 0
      ? idxEntry.ngram.candidatesForSynonymGroups(parsed.includes)
      : null;

  const scored: Array<{ tweet: TwitterTweetItem; day: string; score: number; embodied: boolean; codePaper: boolean }> = [];
  const totalIter = candidateIds ? candidateIds.length : idxEntry.items.length;

  for (let ci = 0; ci < totalIter; ci++) {
    const { tweet, day } = idxEntry.items[candidateIds ? candidateIds[ci] : ci];
    if (!matchesParsedTwitterQuery(tweet, parsed)) continue;

    const derived = getTweetDerived(tweet);
    let score = 10;
    const authorNorm = tweet.authorHandle.toLowerCase();
    if (derived.articleTitleNorm === undefined) {
      derived.articleTitleNorm = tweet.article?.title
        ? tweet.article.title.normalize('NFKC').toLowerCase()
        : '';
    }
    if (derived.textNorm === undefined) {
      derived.textNorm = tweet.text ? tweet.text.normalize('NFKC').toLowerCase() : '';
    }
    const articleTitleNorm = derived.articleTitleNorm;
    const textNorm = derived.textNorm;

    for (const group of parsed.includes) {
      if (group.some((v) => authorNorm === v || authorNorm.includes(v))) score += 32;
      if (articleTitleNorm && group.some((v) => articleTitleNorm.includes(v))) score += 24;
      if (group.some((v) => textNorm.includes(v))) score += 12;
    }
    score += Math.min(25, Math.log10((tweet.bookmarks || 0) * 2 + (tweet.likes || 0) + 1) * 6);
    const embodied = isTweetEmbodied(tweet);
    const codePaper = isTweetCodeOrPaper(tweet);
    if (embodied) score += 6;
    if (codePaper) score += 6;

    scored.push({ tweet, day, score, embodied, codePaper });
  }

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      b.tweet.createdTimestamp - a.tweet.createdTimestamp ||
      (b.tweet.id > a.tweet.id ? 1 : b.tweet.id < a.tweet.id ? -1 : 0)
  );

  const topK = scored.slice(0, Math.max(1, Math.min(40, limit)));
  return topK.map(({ tweet, day, score, embodied, codePaper }) => {
    const sourceText =
      (tweet.article?.title ? `${tweet.article.title} — ` : '') +
      (tweet.text || tweet.quote?.text || '');
    const flat = sourceText.replace(/\s+/g, ' ').trim();
    const flatLower = flat.normalize('NFKC').toLowerCase();
    let matchIdx = -1;
    for (const group of parsed.includes) {
      for (const v of group) {
        const idx = flatLower.indexOf(v);
        if (idx >= 0 && (matchIdx === -1 || idx < matchIdx)) {
          matchIdx = idx;
        }
      }
    }
    let snippet: string;
    if (matchIdx > 45) {
      const start = Math.max(0, matchIdx - 32);
      snippet = `…${flat.slice(start, start + 140)}${flat.length > start + 140 ? '…' : ''}`;
    } else {
      snippet = flat.length > 150 ? `${flat.slice(0, 150)}…` : flat;
    }

    return {
      id: tweet.id,
      accountHandle: tweet.accountHandle,
      authorHandle: tweet.authorHandle,
      authorName: tweet.authorName,
      day,
      createdAt: tweet.createdAt,
      createdTimestamp: tweet.createdTimestamp,
      url: tweet.url,
      snippet,
      likes: tweet.likes,
      bookmarks: tweet.bookmarks || 0,
      views: tweet.views,
      hasMedia: isTweetHasMedia(tweet),
      isEmbodied: embodied,
      hasCodeOrPaper: codePaper,
      score,
    };
  });
}

export function buildTwitterStreamPayload(
  store: TwitterStreamStore,
  options?: {
    account?: string;
    category?: string;
    day?: string;
    month?: string;
    query?: string;
    mediaOnly?: boolean;
    filter?: TwitterStreamFilter;
    sort?: TwitterStreamSort;
    limit?: number;
    offset?: number;
    todayDay?: string;
  }
): TwitterStreamPayload {
  const {
    todayDay,
    minDay,
    currentMonth,
    months: retainedMonths,
    nextPruneDay,
    days: windowDayList,
  } = getTwitterRollingWindow(options?.todayDay);
  const windowDaySet = new Set(windowDayList);
  const retainedMonthSet = new Set(retainedMonths);
  const yesterdayDay = shiftDay(todayDay, -1);
  const lastWeekSameDay = shiftDay(todayDay, -7);

  const rawDayParam = (options?.day || '').trim();
  const rawMonthParam = (options?.month || '').trim();

  let activeDay: string;
  let activeMonth: string;

  if (rawDayParam === 'all') {
    activeDay = 'all';
    activeMonth = rawMonthParam && retainedMonthSet.has(rawMonthParam) ? rawMonthParam : currentMonth;
  } else if (rawDayParam && retainedMonthSet.has(rawDayParam)) {
    activeDay = rawDayParam;
    activeMonth = rawDayParam;
  } else if (rawDayParam && windowDaySet.has(rawDayParam)) {
    activeDay = rawDayParam;
    activeMonth = rawDayParam.slice(0, 7);
  } else if (rawMonthParam && retainedMonthSet.has(rawMonthParam)) {
    activeMonth = rawMonthParam;
    activeDay = rawMonthParam === currentMonth ? todayDay : rawMonthParam;
  } else {
    activeMonth = currentMonth;
    activeDay = todayDay;
  }

  const matchesActiveSelection = (day: string): boolean => {
    if (activeDay === 'all') return true;
    if (activeDay.length === 7) return day.slice(0, 7) === activeDay;
    return day === activeDay;
  };

  const accountKeysSet = new Set(store.accounts.map((a) => a.key));
  const filterAccount = options?.account ? normalizeTwitterKey(options.account) : '';
  const filterCategory = (options?.category || '').trim();
  const categoryKeysSet = filterCategory
    ? new Set(
        store.accounts
          .filter((a) => (a.category || '自定义关注') === filterCategory)
          .map((a) => a.key)
      )
    : null;

  let snapshot = storeWindowSnapshotMap.get(store.tweetsByKey);
  if (
    !snapshot ||
    snapshot.todayDay !== todayDay ||
    snapshot.accountCount !== store.accounts.length
  ) {
    const inWindowTweets: Array<{ tweet: TwitterTweetItem; day: string; month: string }> = [];
    const accountWindowCounts = new Map<string, number>();
    const accountMonthCountsByMonth = new Map<string, Map<string, number>>();
    const accountDayCountsByDay = new Map<string, Map<string, number>>();
    const monthUniqueSets = new Map<string, Set<string>>();
    const dayTweetSetsAll = new Map<string, Set<string>>();
    const dayAccountSetsAll = new Map<string, Set<string>>();
    const monthAccountSetsAll = new Map<string, Set<string>>();
    const allById = new Map<string, TwitterTweetItem>();
    const byMonthIdMap = new Map<string, Map<string, TwitterTweetItem>>();
    const byDayIdMap = new Map<string, Map<string, TwitterTweetItem>>();
    const accountNewest = new Map<string, string>();
    const todayUniqueIds = new Set<string>();
    const todayAccountSet = new Set<string>();
    const windowUniqueIds = new Set<string>();
    let newestGlobalAt: string | undefined;
    let newestGlobalTs = 0;

    for (const t of Object.values(store.tweetsByKey)) {
      if (!accountKeysSet.has(t.accountHandle)) continue;
      const d = tweetBeijingDay(t);
      if (!d || d < minDay || d > todayDay) continue;
      const m = d.slice(0, 7);
      inWindowTweets.push({ tweet: t, day: d, month: m });

      const k = t.accountHandle;
      accountWindowCounts.set(k, (accountWindowCounts.get(k) || 0) + 1);

      let am = accountMonthCountsByMonth.get(m);
      if (!am) {
        am = new Map();
        accountMonthCountsByMonth.set(m, am);
      }
      am.set(k, (am.get(k) || 0) + 1);

      let ad = accountDayCountsByDay.get(d);
      if (!ad) {
        ad = new Map();
        accountDayCountsByDay.set(d, ad);
      }
      ad.set(k, (ad.get(k) || 0) + 1);

      let mus = monthUniqueSets.get(m);
      if (!mus) {
        mus = new Set();
        monthUniqueSets.set(m, mus);
      }
      mus.add(t.id);

      let dts = dayTweetSetsAll.get(d);
      if (!dts) {
        dts = new Set();
        dayTweetSetsAll.set(d, dts);
      }
      dts.add(t.id);

      let das = dayAccountSetsAll.get(d);
      if (!das) {
        das = new Set();
        dayAccountSetsAll.set(d, das);
      }
      das.add(k);

      let mas = monthAccountSetsAll.get(m);
      if (!mas) {
        mas = new Set();
        monthAccountSetsAll.set(m, mas);
      }
      mas.add(k);

      const prevAll = allById.get(t.id);
      if (!prevAll || (prevAll.isRepost && !t.isRepost)) allById.set(t.id, t);

      let bm = byMonthIdMap.get(m);
      if (!bm) {
        bm = new Map();
        byMonthIdMap.set(m, bm);
      }
      const prevM = bm.get(t.id);
      if (!prevM || (prevM.isRepost && !t.isRepost)) bm.set(t.id, t);

      let bd = byDayIdMap.get(d);
      if (!bd) {
        bd = new Map();
        byDayIdMap.set(d, bd);
      }
      const prevD = bd.get(t.id);
      if (!prevD || (prevD.isRepost && !t.isRepost)) bd.set(t.id, t);

      const prevNewest = accountNewest.get(k);
      if (!prevNewest || t.createdAt > prevNewest) {
        accountNewest.set(k, t.createdAt);
      }
      windowUniqueIds.add(t.id);
      if (d === todayDay) {
        todayUniqueIds.add(t.id);
        todayAccountSet.add(k);
      }
      if (t.createdTimestamp > newestGlobalTs) {
        newestGlobalTs = t.createdTimestamp;
        newestGlobalAt = t.createdAt;
      }
    }

    const monthUniqueCounts = new Map<string, number>();
    const globalMonthTweetCounts = new Map<string, number>();
    for (const [m, s] of monthUniqueSets) {
      monthUniqueCounts.set(m, s.size);
      globalMonthTweetCounts.set(m, s.size);
    }
    const globalDayTweetCounts = new Map<string, number>();
    for (const [d, s] of dayTweetSetsAll) globalDayTweetCounts.set(d, s.size);
    const globalDayAccountCounts = new Map<string, number>();
    for (const [d, s] of dayAccountSetsAll) globalDayAccountCounts.set(d, s.size);
    const globalMonthAccountCounts = new Map<string, number>();
    for (const [m, s] of monthAccountSetsAll) globalMonthAccountCounts.set(m, s.size);

    const byMonthUnique = new Map<string, TwitterTweetItem[]>();
    for (const [m, map] of byMonthIdMap) byMonthUnique.set(m, Array.from(map.values()));
    const byDayUnique = new Map<string, TwitterTweetItem[]>();
    for (const [d, map] of byDayIdMap) byDayUnique.set(d, Array.from(map.values()));

    snapshot = {
      todayDay,
      accountCount: store.accounts.length,
      inWindowTweets,
      accountWindowCounts,
      accountMonthCountsByMonth,
      accountDayCountsByDay,
      monthUniqueCounts,
      accountNewest,
      todayUniqueIds,
      todayAccountSet,
      windowUniqueIds,
      newestGlobalAt,
      globalDayTweetCounts,
      globalDayAccountCounts,
      globalMonthTweetCounts,
      globalMonthAccountCounts,
      allUnique: Array.from(allById.values()),
      byMonthUnique,
      byDayUnique,
      unfilteredSlices: new Map(),
    };
    storeWindowSnapshotMap.set(store.tweetsByKey, snapshot);
  }

  const {
    inWindowTweets,
    accountWindowCounts,
    accountNewest,
    todayUniqueIds,
    todayAccountSet,
    windowUniqueIds,
    newestGlobalAt,
  } = snapshot;

  const accountMonthCounts = snapshot.accountMonthCountsByMonth.get(activeMonth) || new Map<string, number>();
  const accountDayCounts =
    activeDay === 'all'
      ? accountWindowCounts
      : activeDay.length === 7
        ? snapshot.accountMonthCountsByMonth.get(activeDay) || new Map<string, number>()
        : snapshot.accountDayCountsByDay.get(activeDay) || new Map<string, number>();
  const activeMonthTweetCount = snapshot.monthUniqueCounts.get(activeMonth) || 0;

  const accounts: TwitterAccountSummary[] = store.accounts.map((acc) => ({
    ...acc,
    tweetCount: accountWindowCounts.get(acc.key) || 0,
    monthTweetCount: accountMonthCounts.get(acc.key) || 0,
    dayTweetCount: accountDayCounts.get(acc.key) || 0,
    newestTweetAt: accountNewest.get(acc.key),
  }));

  // Compute per-month & per-day buckets (using precomputed global maps when unfiltered, or scoped maps when filtered)
  const activeMonthDayList = listMonthDays(activeMonth);
  const recent8DayList: string[] = [];
  for (let offset = -7; offset <= 0; offset += 1) {
    const d = shiftDay(todayDay, offset);
    if (d >= minDay) recent8DayList.push(d);
  }

  let dayTweetCountLookup: Map<string, number>;
  let dayAccountCountLookup: Map<string, number>;
  let monthTweetCountLookup: Map<string, number>;
  let monthAccountCountLookup: Map<string, number>;

  if (!filterAccount && !categoryKeysSet) {
    dayTweetCountLookup = snapshot.globalDayTweetCounts;
    dayAccountCountLookup = snapshot.globalDayAccountCounts;
    monthTweetCountLookup = snapshot.globalMonthTweetCounts;
    monthAccountCountLookup = snapshot.globalMonthAccountCounts;
  } else {
    const dayTweetSets = new Map<string, Set<string>>();
    const dayAccountSets = new Map<string, Set<string>>();
    for (const d of [...activeMonthDayList, ...recent8DayList]) {
      if (!dayTweetSets.has(d)) {
        dayTweetSets.set(d, new Set());
        dayAccountSets.set(d, new Set());
      }
    }
    const monthTweetSets = new Map<string, Set<string>>();
    const monthAccountSets = new Map<string, Set<string>>();
    for (const m of retainedMonths) {
      monthTweetSets.set(m, new Set());
      monthAccountSets.set(m, new Set());
    }
    for (const { tweet: t, day, month } of inWindowTweets) {
      if (filterAccount && t.accountHandle !== filterAccount) continue;
      if (!filterAccount && categoryKeysSet && !categoryKeysSet.has(t.accountHandle)) continue;
      dayTweetSets.get(day)?.add(t.id);
      dayAccountSets.get(day)?.add(t.accountHandle);
      monthTweetSets.get(month)?.add(t.id);
      monthAccountSets.get(month)?.add(t.accountHandle);
    }
    dayTweetCountLookup = new Map(Array.from(dayTweetSets, ([k, s]) => [k, s.size]));
    dayAccountCountLookup = new Map(Array.from(dayAccountSets, ([k, s]) => [k, s.size]));
    monthTweetCountLookup = new Map(Array.from(monthTweetSets, ([k, s]) => [k, s.size]));
    monthAccountCountLookup = new Map(Array.from(monthAccountSets, ([k, s]) => [k, s.size]));
  }

  const buildDayBucket = (d: string): TwitterDayBucket => {
    const weekday = weekdayZhFromDay(d);
    const isToday = d === todayDay;
    const isFuture = d > todayDay;
    const isLastWeekSameDay = d === lastWeekSameDay;
    const shortDate = d.slice(5);
    const label = isToday ? '今天' : d === yesterdayDay ? '昨天' : shortDate;
    return {
      day: d,
      weekday,
      label,
      shortDate,
      dayOfMonth: Number(d.slice(8, 10)),
      isToday,
      isFuture,
      isLastWeekSameDay,
      tweetCount: isFuture ? 0 : (dayTweetCountLookup.get(d) || 0),
      accountCount: isFuture ? 0 : (dayAccountCountLookup.get(d) || 0),
    };
  };

  const dayBuckets: TwitterDayBucket[] = activeMonthDayList.map(buildDayBucket);
  const recentDayBuckets: TwitterDayBucket[] = recent8DayList.map(buildDayBucket);
  const monthSummaries: TwitterMonthSummary[] = retainedMonths.map((m) => {
    const { label, shortLabel } = formatMonthLabelZh(m);
    return {
      month: m,
      label,
      shortLabel,
      isCurrentMonth: m === currentMonth,
      tweetCount: monthTweetCountLookup.get(m) || 0,
      accountCount: monthAccountCountLookup.get(m) || 0,
    };
  });

  const rawQuery = (options?.query || '').trim();
  const activeFilter: TwitterStreamFilter = options?.mediaOnly
    ? 'media'
    : options?.filter || 'all';
  const rawLimit = Number(options?.limit ?? 500);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.max(1, Math.min(800, Math.floor(rawLimit))) : 500;
  const rawOffset = Number(options?.offset ?? 0);
  const offset = Number.isFinite(rawOffset) && rawOffset > 0 ? Math.floor(rawOffset) : 0;
  const sortMode: TwitterStreamSort = options?.sort || 'latest';

  const compareTweets = (a: TwitterTweetItem, b: TwitterTweetItem): number => {
    let priority = 0;
    if (sortMode === 'bookmarks') {
      priority = (b.bookmarks || 0) - (a.bookmarks || 0) || b.likes - a.likes;
    } else if (sortMode === 'signal') {
      priority =
        computeTweetSignalScore(b) - computeTweetSignalScore(a) ||
        (b.bookmarks || 0) - (a.bookmarks || 0);
    } else if (sortMode === 'likes') {
      priority = b.likes - a.likes;
    } else if (sortMode === 'views') {
      priority = (b.views || 0) - (a.views || 0) || b.likes - a.likes;
    } else if (filterAccount) {
      priority = Number(Boolean(b.isPinned)) - Number(Boolean(a.isPinned));
    }
    return (
      priority ||
      b.createdTimestamp - a.createdTimestamp ||
      (b.id > a.id ? 1 : b.id < a.id ? -1 : 0)
    );
  };

  let filterCounts: TwitterFilterCounts;
  let filtered: TwitterTweetItem[];

  if (!filterAccount && !categoryKeysSet && !rawQuery) {
    let sliceCache = snapshot.unfilteredSlices.get(activeDay);
    if (!sliceCache) {
      const baseList =
        activeDay === 'all'
          ? snapshot.allUnique
          : activeDay.length === 7
            ? snapshot.byMonthUnique.get(activeDay) || []
            : snapshot.byDayUnique.get(activeDay) || [];

      const counts: TwitterFilterCounts = {
        all: baseList.length,
        embodied: 0,
        code_paper: 0,
        links: 0,
        media: 0,
        video: 0,
        article: 0,
        highlights: 0,
      };
      const embodiedArr: TwitterTweetItem[] = [];
      const codePaperArr: TwitterTweetItem[] = [];
      const linksArr: TwitterTweetItem[] = [];
      const mediaArr: TwitterTweetItem[] = [];
      const videoArr: TwitterTweetItem[] = [];
      const articleArr: TwitterTweetItem[] = [];
      const highlightsArr: TwitterTweetItem[] = [];

      for (const t of baseList) {
        if (isTweetEmbodied(t)) { counts.embodied += 1; embodiedArr.push(t); }
        if (isTweetCodeOrPaper(t)) { counts.code_paper += 1; codePaperArr.push(t); }
        if (isTweetHasLinks(t)) { counts.links += 1; linksArr.push(t); }
        if (isTweetHasMedia(t)) { counts.media += 1; mediaArr.push(t); }
        if (isTweetHasVideo(t)) { counts.video += 1; videoArr.push(t); }
        if (t.article) { counts.article += 1; articleArr.push(t); }
        if (isTweetHighlight(t)) { counts.highlights += 1; highlightsArr.push(t); }
      }

      sliceCache = {
        filterCounts: counts,
        byFilter: new Map<TwitterStreamFilter, TwitterTweetItem[]>([
          ['all', baseList],
          ['embodied', embodiedArr],
          ['code_paper', codePaperArr],
          ['links', linksArr],
          ['media', mediaArr],
          ['video', videoArr],
          ['article', articleArr],
          ['highlights', highlightsArr],
        ]),
        sortedByKey: new Map(),
      };
      snapshot.unfilteredSlices.set(activeDay, sliceCache);
    }

    filterCounts = { ...sliceCache.filterCounts };
    const sortKey = `${activeFilter}:${sortMode}`;
    let sorted = sliceCache.sortedByKey.get(sortKey);
    if (!sorted) {
      const source = sliceCache.byFilter.get(activeFilter) || [];
      sorted = source.slice().sort(compareTweets);
      sliceCache.sortedByKey.set(sortKey, sorted);
    }
    filtered = sorted;
  } else {
    let baseList: TwitterTweetItem[];
    if (filterAccount) {
      baseList = inWindowTweets
        .filter(({ tweet, day }) => tweet.accountHandle === filterAccount && matchesActiveSelection(day))
        .map(({ tweet }) => tweet);
    } else {
      const byId = new Map<string, TwitterTweetItem>();
      for (const { tweet: t, day } of inWindowTweets) {
        if (!matchesActiveSelection(day)) continue;
        if (categoryKeysSet && !categoryKeysSet.has(t.accountHandle)) continue;
        const existing = byId.get(t.id);
        if (!existing) {
          byId.set(t.id, t);
        } else if (existing.isRepost && !t.isRepost) {
          byId.set(t.id, t);
        }
      }
      baseList = Array.from(byId.values());
    }

    if (rawQuery) {
      const parsedQuery = parseTwitterSearchQuery(rawQuery);
      baseList = baseList.filter((t) => matchesParsedTwitterQuery(t, parsedQuery));
    }

    filterCounts = {
      all: baseList.length,
      embodied: 0,
      code_paper: 0,
      links: 0,
      media: 0,
      video: 0,
      article: 0,
      highlights: 0,
    };

    filtered = [];
    for (const t of baseList) {
      const emb = isTweetEmbodied(t);
      const cp = isTweetCodeOrPaper(t);
      const lnk = isTweetHasLinks(t);
      const med = isTweetHasMedia(t);
      const vid = isTweetHasVideo(t);
      const art = Boolean(t.article);
      const hi = isTweetHighlight(t);

      if (emb) filterCounts.embodied += 1;
      if (cp) filterCounts.code_paper += 1;
      if (lnk) filterCounts.links += 1;
      if (med) filterCounts.media += 1;
      if (vid) filterCounts.video += 1;
      if (art) filterCounts.article += 1;
      if (hi) filterCounts.highlights += 1;

      let include = true;
      switch (activeFilter) {
        case 'embodied': include = emb; break;
        case 'code_paper': include = cp; break;
        case 'links': include = lnk; break;
        case 'media': include = med; break;
        case 'video': include = vid; break;
        case 'article': include = art; break;
        case 'highlights': include = hi; break;
        default: include = true;
      }
      if (include) filtered.push(t);
    }

    filtered.sort(compareTweets);
  }

  const tweets = filtered.slice(offset, offset + limit);
  const nextOffset = offset + tweets.length < filtered.length ? offset + tweets.length : null;

  const enabledAccounts = accounts.filter((a) => a.enabled);
  const unsyncedAccounts = enabledAccounts.filter((a) => !a.lastSyncedAt).length;
  const failedAccounts = enabledAccounts.filter((a) => a.lastSyncStatus === 'error').length;
  const partialAccounts = enabledAccounts.filter((a) => a.lastSyncStatus === 'partial').length;
  const retryableAccounts = failedAccounts + partialAccounts;

  return {
    accounts,
    tweets,
    nextOffset,
    filterCounts,
    window: {
      todayDay,
      minDay,
      activeDay,
      activeMonth,
      currentMonth,
      retentionMonths: retainedMonths.length,
      nextPruneDay,
      months: monthSummaries,
      retentionDays: windowDayList.length,
      days: dayBuckets,
      recentDays: recentDayBuckets,
    },
    stats: {
      totalAccounts: accounts.length,
      enabledAccounts: enabledAccounts.length,
      connectedAccounts: accounts.filter(
        (a) => a.lastSyncStatus === 'ok' || a.lastSyncStatus === 'partial'
      ).length,
      failedAccounts,
      partialAccounts,
      retryableAccounts,
      accountsWithTweets: accounts.filter((a) => a.tweetCount > 0).length,
      unsyncedAccounts,
      totalTweets: windowUniqueIds.size,
      activeMonthTweets: activeMonthTweetCount,
      totalMatchingTweets: filtered.length,
      todayDay,
      todayTweets: todayUniqueIds.size,
      todayActiveAccounts: todayAccountSet.size,
      newestTweetAt: newestGlobalAt,
      lastFullSyncAt: store.lastFullSyncAt,
      dataDir: getExposedDataDir(),
      hasOfficialApiKey: Boolean(
        (process.env.X_BEARER_TOKEN || process.env.TWITTER_BEARER_TOKEN || '').trim()
      ),
      hasJinaApiKey: Boolean((process.env.JINA_API_KEY || '').trim()),
      shardedStorage: true,
    },
    schedule: store.schedule,
    syncState: getTwitterSyncState(),
    syncLog: store.syncLog,
  };
}
