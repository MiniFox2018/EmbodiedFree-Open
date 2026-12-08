import fs from 'node:fs/promises';
import path from 'node:path';
import { isReadOnlyFsError, writeFileAtomic } from '@/lib/atomic-fs';
import { withProcessWriteLock } from '@/lib/process-lock';
import {
  type DigestChannelId,
  type GhTrendReport,
  NewsEdition,
  RssEntryItem,
  RssFeedSourceConfig,
  RssRunMeta,
  StarFlowCatalog,
  StarsReport,
} from './types';
import { getFrontierDataDir, getIntelDataRoot } from '@/lib/data-paths';
import {
  DEFAULT_RSS_SOURCES,
  publicRssLocation,
  NEWS_MOVED_PAUSED_IDS,
  NEWS_SOURCES,
} from './data/sources-catalog';
import starflowSeedJson from './data/starflow-seed.json';
import {
  groupCatalogProjects,
  isRetiredNonRoboticsCategory,
  projectCategory,
} from './project-catalog';
import { beijingDay, shiftDay } from './html-xml';
import { unwrapArchivedImageLinks } from './html-markdown';
import {
  isRetiredLabRssSource,
  RETIRED_LAB_RSS_IDS,
  RETIRED_OSS_RSS_IDS,
  RETIRED_MEDIA_RSS_IDS,
  RETIRED_REPORT_RSS_IDS,
  RETIRED_TACTILE_RSS_IDS,
} from './rss-lab-retirement';
import { isRetiredXRssSource } from './rss-x-retirement';

/* ============================================================================
 * Safe Property & Date Guards (Prototype-Pollution & Sort-Hijack Defense)
 * ============================================================================ */

export async function readForDisplay<T>(read: () => Promise<T>, fallback: () => T): Promise<T> {
  try {
    return await read();
  } catch (error) {
    console.warn('[DigestHub] 读取失败，使用展示用默认数据:', read.name, error);
    return fallback();
  }
}

export function hasOwn<T extends object>(
  obj: T | null | undefined,
  key: PropertyKey
): boolean {
  return Boolean(obj && Object.prototype.hasOwnProperty.call(obj, key));
}

export function isValidDay(day: unknown): day is string {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    return false;
  }
  const [y, m, d] = day.split('-').map(Number);
  if (y < 1970 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) {
    return false;
  }
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

/* ============================================================================
 * Per-Channel Atomic File Store (data/frontier/*.json)
 * ============================================================================ */

function getDataDir(): string {
  return getFrontierDataDir();
}

const g = globalThis as unknown as {
  __digestMutexMap?: Map<string, Promise<unknown>>;
  __digestRunning?: Partial<Record<DigestChannelId, boolean>>;
  __digestLastError?: Partial<Record<DigestChannelId, string>>;
  __digestReadCache?: Map<string, DigestReadCacheEntry>;
};

type DigestReadCacheEntry = {
  fullPath: string;
  ino: number;
  mtimeMs: number;
  size: number;
  data: unknown;
  reconciled?: boolean;
};

const reconciledRssFiles = new WeakSet<DigestReadCacheEntry>();

function getDigestReadCache(): Map<string, DigestReadCacheEntry> {
  if (!g.__digestReadCache) {
    g.__digestReadCache = new Map();
  }
  return g.__digestReadCache;
}

function getMutexMap(): Map<string, Promise<unknown>> {
  if (!g.__digestMutexMap) {
    g.__digestMutexMap = new Map<string, Promise<unknown>>();
  }
  return g.__digestMutexMap;
}

export async function withStoreLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const mutexMap = getMutexMap();
  const previous = mutexMap.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = previous.then(() => current);
  mutexMap.set(key, chained);
  await previous;
  try {
    return await fn();
  } finally {
    release();
    if (mutexMap.get(key) === chained) {
      mutexMap.delete(key);
    }
  }
}

async function ensureDir(dir: string) {
  await fs.mkdir(dir, { recursive: true });
}

export function getDigestStoresRevisionSignature(): string {
  const cache = getDigestReadCache();
  const dir = getDataDir();
  const files = [
    'rss.json',
    'news.json',
    'ghtrend.json',
    'stars.json',
  ];
  return `${dir}|${files
    .map((f) => {
      const e = cache.get(f);
      return e && e.fullPath === path.join(dir, f) ? `${f}:${e.ino}:${e.mtimeMs}:${e.size}` : `${f}:none`;
    })
    .join(',')}`;
}

async function peekReconciledCache<T>(
  filename: string,
  requireReconciled = true
): Promise<{ hit: true; data: T } | { hit: false }> {
  const fullPath = path.join(getDataDir(), filename);
  const cache = getDigestReadCache();
  const entry = cache.get(filename);
  if (!entry || entry.fullPath !== fullPath) return { hit: false };
  if (
    requireReconciled &&
    (filename === 'rss.json' ? !reconciledRssFiles.has(entry) : !entry.reconciled)
  ) {
    return { hit: false };
  }
  try {
    const st = await fs.stat(fullPath);
    if (entry.ino === st.ino && entry.mtimeMs === st.mtimeMs && entry.size === st.size) {
      return { hit: true, data: entry.data as T };
    }
  } catch {
    // Fall through to full locked read
  }
  return { hit: false };
}

function cloneStoreData<T>(data: T): T {
  return structuredClone(data);
}

async function readJsonFile<T>(filename: string, fallback: () => T): Promise<T> {
  const fullPath = path.join(getDataDir(), filename);
  const cache = getDigestReadCache();
  let stat: { ino: number; mtimeMs: number; size: number };
  try {
    const fileStat = await fs.stat(fullPath);
    stat = { ino: fileStat.ino, mtimeMs: fileStat.mtimeMs, size: fileStat.size };
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      cache.delete(filename);
      return fallback();
    }
    throw err;
  }

  const hit = cache.get(filename);
  if (
    hit &&
    hit.fullPath === fullPath &&
    hit.ino === stat.ino &&
    hit.mtimeMs === stat.mtimeMs &&
    hit.size === stat.size
  ) {
    return cloneStoreData(hit.data) as T;
  }

  let raw: string;
  try {
    raw = await fs.readFile(fullPath, 'utf-8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      cache.delete(filename);
      return fallback();
    }
    throw err;
  }

  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new SyntaxError('Store JSON root must be an object');
    }
    cache.set(filename, { fullPath, ...stat, data: parsed });
    return cloneStoreData(parsed) as T;
  } catch {
    cache.delete(filename);
    const backupPath = `${fullPath}.corrupt.${Date.now()}`;
    try {
      await fs.rename(fullPath, backupPath);
    } catch {
      // Best-effort backup; ignore on read-only or locked filesystems
    }
    return fallback();
  }
}

async function writeJsonAtomic(filename: string, data: unknown): Promise<void> {
  const dataDir = getDataDir();
  const target = path.join(dataDir, filename);
  await writeFileAtomic(target, JSON.stringify(data));
  try {
    const fileStat = await fs.stat(target);
    const cacheEntry = {
      fullPath: target,
      ino: fileStat.ino,
      mtimeMs: fileStat.mtimeMs,
      size: fileStat.size,
      data: cloneStoreData(data),
      reconciled: true,
    };
    getDigestReadCache().set(filename, cacheEntry);
    if (filename === 'rss.json') {
      reconciledRssFiles.add(cacheEntry);
    }
  } catch {
    getDigestReadCache().delete(filename);
  }
}

/**
 * Shared idempotent pause/enable helper for channel stores with a `paused: string[]` list.
 * Guarantees at least one valid source remains enabled and pausing an already-paused source is idempotent.
 */
export async function togglePausedChannelSource<S extends { paused: string[] }>(
  mutateStore: (fn: (draft: S) => void) => Promise<S>,
  validIds: readonly string[],
  sourceId: string,
  enabled: boolean,
  notFoundMessage: string,
  minOneMessage = '至少保留一个启用的信源'
): Promise<void> {
  if (!validIds.includes(sourceId)) {
    throw new Error(notFoundMessage);
  }
  await mutateStore((draft) => {
    const paused = new Set(draft.paused);
    if (enabled) {
      paused.delete(sourceId);
    } else {
      paused.add(sourceId);
      if (paused.size >= validIds.length) {
        throw new Error(minOneMessage);
      }
    }
    draft.paused = [...paused];
  });
}

/* ============================================================================
 * Bounded Retention Pruning Helpers
 * ============================================================================ */

export const DEFAULT_DIGEST_RETENTION_DAYS = 90;

function resolveRetentionDays(explicitDays?: number): number {
  if (explicitDays !== undefined && Number.isFinite(explicitDays) && explicitDays > 0) {
    return Math.floor(explicitDays);
  }
  const envVal = Number(process.env.DIGEST_RETENTION_DAYS);
  if (Number.isFinite(envVal) && envVal > 0) {
    return Math.floor(envVal);
  }
  return DEFAULT_DIGEST_RETENTION_DAYS;
}

/**
 * Prunes a day-keyed map (`editions` / `reports` / `attempts`) in place:
 * - Strips any invalid non-`YYYY-MM-DD` keys immediately.
 * - Retains at most `retentionDays` (default `DIGEST_RETENTION_DAYS` or 90) recent days.
 */
export function pruneEditionsMap<V>(
  editions: Record<string, V>,
  retentionDays?: number
): Record<string, V> {
  if (!editions || typeof editions !== 'object') return editions;
  const days = resolveRetentionDays(retentionDays);
  const allKeys = Object.keys(editions);
  const validSorted = sortDatesDesc(allKeys);
  const anchorDay = beijingDay();
  const cutoffDay = shiftDay(anchorDay, -(days - 1));
  const keepSet = new Set(validSorted.filter((d) => d >= cutoffDay && d <= anchorDay).slice(0, days));

  for (const k of allKeys) {
    if (!keepSet.has(k)) {
      delete editions[k];
    }
  }
  return editions;
}

/**
 * Caps `seenKeys` (`key -> day`) at `maxKeys` (default 10000), keeping newest days first.
 */
export function pruneSeenKeys(
  seenKeys: Record<string, string>,
  maxKeys = 10000
): Record<string, string> {
  if (!seenKeys || typeof seenKeys !== 'object') return seenKeys;
  const limit = Number.isFinite(maxKeys) && maxKeys > 0 ? Math.floor(maxKeys) : 10000;
  const entries = Object.entries(seenKeys);
  if (entries.length <= limit) return seenKeys;

  const indexed = entries.map(([k, v], idx) => ({
    key: k,
    day: isValidDay(v) ? v : '',
    idx,
  }));
  indexed.sort((a, b) => {
    if (a.day !== b.day) return a.day > b.day ? -1 : 1;
    return b.idx - a.idx;
  });

  const keepSet = new Set(indexed.slice(0, limit).map((x) => x.key));
  for (const [k] of entries) {
    if (!keepSet.has(k)) {
      delete seenKeys[k];
    }
  }
  return seenKeys;
}

/* ============================================================================
 * Store Data Shapes
 * ============================================================================ */

export const DEFAULT_HUB_SCHEDULE = '08:00';

const CLOCK_HM_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export function isValidClockHM(value: unknown): value is string {
  return typeof value === 'string' && CLOCK_HM_RE.test(value);
}

export interface HubGlobalStore {
  paused: boolean;
  schedule: string;
}

export interface RssChannelStore {
  sources: RssFeedSourceConfig[];
  nextSourceId: number;
  nextEntryId: number;
  seenKeys: Record<string, string>; // key -> day
  editions: Record<string, RssEntryItem[]>; // day -> entries
  runs: RssRunMeta[];
  purifiedV071?: boolean;
  resumedCatalogPauses?: boolean;
}

export interface NewsChannelStore {
  paused: string[];
  editions: Record<string, NewsEdition>;
  attempts: Record<string, { at: string; detail: string; automatic: boolean }[]>;
  purifiedV071?: boolean;
  mediaPauseSeeded?: boolean;
  mediaResumed?: boolean;
}

export interface GhTrendChannelStore {
  reports: Record<string, GhTrendReport>;
  attempts: { date: string; at: string; trigger: string; status: string; error: string }[];
}

export interface StarsChannelStore {
  bundledCatalogUpdatedAt?: string;
  removedProjects?: string[];
  publicRepoIds?: string[];
  unavailableProjects?: string[];
  repoStates: Record<
    string,
    {
      name: string;
      branch: string;
      head: string;
      lastReleaseAt: string;
      seenReleaseIds: string[];
      checkedAt: string;
    }
  >;
  /** One current update per repository. A newer check overwrites that repository's record. */
  latest: StarsReport | null;
  /** Legacy daily archives. Collapsed into `latest` and then removed. */
  reports?: Record<string, StarsReport>;
  catalog: StarFlowCatalog;
  lastError: string | null;
}

/* ============================================================================
 * Default Initializers
 * ============================================================================ */

export function defaultHubGlobal(): HubGlobalStore {
  return {
    paused: false,
    schedule: DEFAULT_HUB_SCHEDULE,
  };
}

function normalizeHubGlobal(raw: unknown): { store: HubGlobalStore; migrated: boolean } {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const paused = Boolean(obj.paused);
  let schedule = isValidClockHM(obj.schedule) ? obj.schedule : '';
  if (!schedule && obj.schedules && typeof obj.schedules === 'object') {
    const legacyTimes = Object.values(obj.schedules as Record<string, unknown>)
      .filter(isValidClockHM)
      .sort();
    if (legacyTimes.length > 0) {
      schedule = legacyTimes[0];
    }
  }
  if (!schedule) {
    schedule = DEFAULT_HUB_SCHEDULE;
  }
  const migrated =
    !isValidClockHM(obj.schedule) ||
    'schedules' in obj ||
    typeof obj.paused !== 'boolean';
  return {
    store: { paused, schedule },
    migrated,
  };
}

export function defaultRssStore(): RssChannelStore {
  return {
    sources: DEFAULT_RSS_SOURCES.map((s) => ({ ...s })),
    nextSourceId: Math.max(...DEFAULT_RSS_SOURCES.map((s) => s.id), 0) + 1,
    nextEntryId: 1,
    seenKeys: {},
    editions: {},
    runs: [],
    purifiedV071: true,
  };
}

function purgeRetiredXRssData(store: RssChannelStore): boolean {
  if (!Array.isArray(store.sources)) return false;
  const retiredSourceIds = new Set(store.sources.filter(isRetiredXRssSource).map((source) => source.id));
  if (retiredSourceIds.size === 0) return false;
  store.sources = store.sources.filter((source) => !retiredSourceIds.has(source.id));

  for (const [day, items] of Object.entries(store.editions ?? {})) {
    if (!Array.isArray(items)) continue;
    const retained = items.filter((item) => !retiredSourceIds.has(item?.source_id));
    if (retained.length === items.length) continue;
    if (retained.length) store.editions[day] = retained;
    else delete store.editions[day];
  }

  for (const key of Object.keys(store.seenKeys ?? {})) {
    const match = key.match(/^(\d+):/);
    if (match && retiredSourceIds.has(Number(match[1]))) {
      delete store.seenKeys[key];
    }
  }

  if (Array.isArray(store.runs)) {
    store.runs = store.runs.filter((run) => {
      if (!run?.sourceIds) return true;
      const retained = run.sourceIds.filter((id) => !retiredSourceIds.has(id));
      if (retained.length === run.sourceIds.length) return true;
      if (retained.length === 0) return false;
      run.sourceIds = retained;
      return true;
    });
  }

  return true;
}

function purgeRetiredLabRssData(store: RssChannelStore): boolean {
  if (!Array.isArray(store.sources)) return false;
  const retiredSourceIds = new Set<number>([
    ...RETIRED_LAB_RSS_IDS,
    ...RETIRED_OSS_RSS_IDS,
    ...RETIRED_TACTILE_RSS_IDS,
    ...RETIRED_REPORT_RSS_IDS,
    ...RETIRED_MEDIA_RSS_IDS,
  ]);
  for (const source of store.sources) {
    if (isRetiredLabRssSource(source)) retiredSourceIds.add(source.id);
  }
  const before = store.sources.length;
  store.sources = store.sources.filter((source) => !isRetiredLabRssSource(source));
  let dirty = store.sources.length !== before;

  for (const [day, items] of Object.entries(store.editions ?? {})) {
    if (!Array.isArray(items)) continue;
    const retained = items.filter(
      (item) => item && !retiredSourceIds.has(item.source_id) && item.category !== '实验室' && item.category !== '开源工程'
    );
    if (retained.length === items.length) continue;
    dirty = true;
    if (retained.length) store.editions[day] = retained;
    else delete store.editions[day];
  }

  for (const key of Object.keys(store.seenKeys ?? {})) {
    const match = key.match(/^(\d+)(?:::|:)/);
    if (match && retiredSourceIds.has(Number(match[1]))) {
      delete store.seenKeys[key];
      dirty = true;
    }
  }

  if (Array.isArray(store.runs)) {
    store.runs = store.runs.filter((run) => {
      if (!run?.sourceIds) return true;
      const retained = run.sourceIds.filter((id) => !retiredSourceIds.has(id));
      if (retained.length === run.sourceIds.length) return true;
      dirty = true;
      if (retained.length === 0) return false;
      run.sourceIds = retained;
      return true;
    });
  }

  if (reconcileOversizedRssRuns(store)) {
    dirty = true;
  }

  return dirty;
}

function reconcileOversizedRssRuns(store: RssChannelStore): boolean {
  let dirty = false;
  // A full-catalog run from before sources were removed can still say "1 failed"
  // after that source is gone. Keep the count only when it still matches a live error.
  const liveErrors = store.sources.filter(
    (source) => source.enabled && source.status === 'error'
  ).length;
  if (Array.isArray(store.runs)) {
    for (const run of store.runs) {
      if (!run || run.sourceIds) continue;
      if ((run.succeeded ?? 0) > store.sources.length && (run.failed ?? 0) > liveErrors) {
        run.failed = liveErrors;
        dirty = true;
      }
    }
  }
  return dirty;
}

/** Migrate saved RSS sources and archives to the current built-in catalog. */
export function reconcileRssStoreDefaults(store: RssChannelStore): boolean {
  if (!store || !Array.isArray(store.sources)) return false;
  let dirty = purgeRetiredXRssData(store);
  if (purgeRetiredLabRssData(store)) dirty = true;

  // 1. Always migrate legacy dead monperrus.net IROS CGI feed (id=31) if present
  const irosDef = DEFAULT_RSS_SOURCES.find((d) => d.id === 31);
  if (irosDef) {
    const legacyIros = store.sources.find(
      (s) =>
        (s.id === 31 || s.key === 'rss-31' || s.key === 'src-31') &&
        s.location.includes('monperrus.net')
    );
    if (legacyIros) {
      legacyIros.location = irosDef.location;
      legacyIros.name = irosDef.name;
      legacyIros.category = irosDef.category;
      legacyIros.limited = irosDef.limited;
      legacyIros.key = irosDef.key;
      if (legacyIros.status === 'error') {
        legacyIros.status = legacyIros.enabled ? 'waiting' : 'paused';
        legacyIros.last_error = '';
      }
      dirty = true;
    }
  }

  // 1b. Always retire legacy aggregator `rss-1` (AI资讯日报 / CloudFlare-AI-Insight-Daily / hex2077.dev)
  // in favor of OpenAI's official first-hand blog RSS and purge stale aggregated cards/seenKeys
  const openaiDef = DEFAULT_RSS_SOURCES.find((d) => d.id === 1);
  if (openaiDef) {
    const legacyAgg = store.sources.find(
      (s) =>
        !s.removable &&
        (s.id === 1 || s.key === 'rss-1' || s.key === 'src-1') &&
        (/CloudFlare-AI-Insight-Daily|hex2077\.dev/i.test(s.location) || s.name === 'AI资讯日报')
    );
    if (legacyAgg) {
      legacyAgg.key = openaiDef.key;
      legacyAgg.name = openaiDef.name;
      legacyAgg.category = openaiDef.category;
      legacyAgg.location = openaiDef.location;
      legacyAgg.limited = openaiDef.limited;
      legacyAgg.enabled = true;
      legacyAgg.status = 'waiting';
      legacyAgg.last_checked = '';
      legacyAgg.last_error = '';
      legacyAgg.entry_count = 0;
      dirty = true;
    }
  }

  // 1c. Retire legacy wechat2rss.bestblogs.dev secondary proxies (`rss-2` 强少来了, `rss-13` 阿真Irene)
  // in favor of Robbyant (Ant LingBot) & ByteDance-Seed official first-hand streams and purge stale entries
  const migratedBestblogsIds = new Set<number>();
  for (const targetId of [2, 13]) {
    const firstPartyDef = DEFAULT_RSS_SOURCES.find((d) => d.id === targetId);
    if (!firstPartyDef) continue;
    const legacyBestblogsProxy = store.sources.find(
      (s) =>
        !s.removable &&
        (s.id === targetId || s.key === `rss-${targetId}` || s.key === `src-${targetId}`) &&
        (/bestblogs\.dev/i.test(s.location) || s.name === '强少来了' || s.name === '阿真Irene')
    );
    if (legacyBestblogsProxy) {
      migratedBestblogsIds.add(legacyBestblogsProxy.id);
      legacyBestblogsProxy.key = firstPartyDef.key;
      legacyBestblogsProxy.name = firstPartyDef.name;
      legacyBestblogsProxy.category = firstPartyDef.category;
      legacyBestblogsProxy.location = firstPartyDef.location;
      legacyBestblogsProxy.limited = firstPartyDef.limited;
      legacyBestblogsProxy.enabled = true;
      legacyBestblogsProxy.status = 'waiting';
      legacyBestblogsProxy.last_checked = '';
      legacyBestblogsProxy.last_error = '';
      legacyBestblogsProxy.entry_count = 0;
      dirty = true;
    }
  }

  if (store.seenKeys && typeof store.seenKeys === 'object') {
    for (const k of Object.keys(store.seenKeys)) {
      const idPrefixMatch = k.match(/^(\d+)(?:::|:)/);
      const keySourceId = idPrefixMatch ? Number(idPrefixMatch[1]) : -1;
      if (
        /^(?:1::|1:).*(?:hex2077\.dev|CloudFlare-AI-Insight-Daily)/i.test(k) ||
        /bestblogs\.dev/i.test(k) ||
        migratedBestblogsIds.has(keySourceId)
      ) {
        delete store.seenKeys[k];
        dirty = true;
      }
    }
  }

  if (store.editions && typeof store.editions === 'object') {
    const privateLocations = new Set(store.sources.filter(s => s.location && !publicRssLocation(s)).map(s => s.location));
    const defsByKey = new Map(DEFAULT_RSS_SOURCES.map(def => [def.key, def]));
    const defById = new Map(store.sources.filter(source => !source.removable).map(source => [
      source.id, source.key ? defsByKey.get(source.key.replace(/^src-/, 'rss-')) : undefined,
    ]));
    for (const d of Object.keys(store.editions)) {
      const arr = store.editions[d];
      if (!Array.isArray(arr)) continue;
      const filtered = arr.filter((it) => {
        if (!it) return false;
        if (
          it.source === 'AI资讯日报' ||
          it.source === '强少来了' ||
          it.source === '阿真Irene' ||
          /hex2077\.dev|CloudFlare-AI-Insight-Daily|bestblogs\.dev/i.test(
            `${it.url || ''} ${it.image || ''}`
          )
        ) {
          return false;
        }
        // Purge org-meta READMEs (.github), GitHub Pages shells, domain homepages & routine language SDK wrappers
        const ghRepoMatch = (it.url || '').match(/^https:\/\/github\.com\/([^/]+)\/([^/?#]+)\/?$/i);
        if (ghRepoMatch) {
          const orgPart = ghRepoMatch[1].toLowerCase();
          const repoPart = ghRepoMatch[2].toLowerCase();
          if (
            repoPart === '.github' ||
            repoPart === orgPart ||
            /\.github\.io$/i.test(repoPart) ||
            /^[a-z0-9-]+(?:\.ai|\.com|\.org|\.io|\.dev|\.cn)$/i.test(repoPart) ||
            /^(?:openai|anthropic|mistral|groq)[-_](?:python|node|java|go|ruby|dotnet|rust|php|swift|kotlin)(?:[-_]?sdk)?$/i.test(
              repoPart
            )
          ) {
            return false;
          }
        }
        return true;
      });
      if (filtered.length !== arr.length) {
        store.editions[d] = filtered;
        dirty = true;
      }

      // Normalize source name/category & bare GitHub release titles on surviving entries
      for (const it of store.editions[d]) {
        // Older entries used the subscription address when the publisher omitted an article link.
        if (privateLocations.has(it.url)) {
          it.url = '';
          dirty = true;
        }
        if (privateLocations.has(it.source)) {
          it.source = '自定义订阅';
          dirty = true;
        }
        for (const field of ['body', 'image', 'summary', 'body_note'] as const) {
          const cleaned = unwrapArchivedImageLinks(it[field]);
          if (cleaned !== it[field]) {
            it[field] = cleaned;
            dirty = true;
          }
        }
        const def = defById.get(it.source_id);
        if (def) {
          if (it.source !== def.name) {
            it.source = def.name;
            dirty = true;
          }
          if (it.category !== def.category) {
            it.category = def.category;
            dirty = true;
          }
          const relMatch = def.location.match(
            /(?:api\.github\.com\/repos|github\.com)\/[^/]+\/([^/?#]+)\/releases/i
          );
          if (relMatch && it.title) {
            const repoSlug = relMatch[1];
            const normTitle = it.title.toLowerCase().replace(/[-_.\s]+/g, '');
            const normRepo = repoSlug.toLowerCase().replace(/[-_.\s]+/g, '');
            const isBareVersion =
              /^(?:Release|(?:[a-z0-9_]+[-_])?v?\d+\.\d+(?:\.\d+)?(?:[-+][\w.-]+)?)$/i.test(
                it.title.trim()
              );
            if (normRepo && !normTitle.includes(normRepo) && isBareVersion) {
              it.title = `${repoSlug} ${it.title}`.trim();
              dirty = true;
            }
          }
        }
      }
    }
  }

  // 2. Append & upgrade built-in streams only onto real full catalogs
  // (avoids mutating small synthetic 1-4 source unit-test fixtures)
  const nonRemovableCount = store.sources.filter((s) => !s.removable).length;
  if (nonRemovableCount < 25) {
    return dirty;
  }

  const applyOneTimeNoisePurification = !store.purifiedV071;
  const usedIds = new Set<number>(store.sources.map((s) => s.id));

  const defaultKeys = new Set(DEFAULT_RSS_SOURCES.map(def => def.key));
  for (const source of store.sources) {
    if (source.removable && defaultKeys.has(source.key)) {
      source.key = `rss-custom-${source.id}`;
      dirty = true;
    }
  }
  for (const def of DEFAULT_RSS_SOURCES) {
    const existing = store.sources.find(
      (s) =>
        !s.removable && (s.key === def.key || s.key === `src-${def.id}`)
    );
    if (existing) {
      if (!existing.removable) {
        if (existing.key !== def.key) {
          existing.key = def.key;
          dirty = true;
        }
        if (existing.name !== def.name) {
          existing.name = def.name;
          dirty = true;
        }
        if (existing.category !== def.category) {
          existing.category = def.category;
          dirty = true;
        }
        if (!existing.customOverride) {
          if (existing.location !== def.location) {
            existing.location = def.location;
            dirty = true;
          }
          if (def.limited && !existing.limited) {
            existing.limited = true;
            dirty = true;
          }
        }
        if (existing.recentBaseline !== def.recentBaseline) {
          existing.recentBaseline = def.recentBaseline;
          dirty = true;
        }
        if (applyOneTimeNoisePurification && !def.enabled && existing.enabled) {
          existing.enabled = false;
          existing.status = 'paused';
          dirty = true;
        }
      }
      continue;
    }

    let assignedId = def.id;
    while (usedIds.has(assignedId)) {
      assignedId++;
    }
    usedIds.add(assignedId);
    store.sources.push({
      ...def,
      id: assignedId,
      key: def.key,
    });
    dirty = true;
  }

  if (applyOneTimeNoisePurification) {
    store.purifiedV071 = true;
    dirty = true;
  }

  if (!store.resumedCatalogPauses) {
    const defsByKey = new Map(DEFAULT_RSS_SOURCES.map((def) => [def.key, def]));
    for (const source of store.sources) {
      if (source.removable || source.enabled) continue;
      const def = defsByKey.get(source.key);
      if (!def?.enabled) continue;
      source.enabled = true;
      if (source.status === 'paused') {
        source.status = 'waiting';
        source.last_error = '';
      }
      dirty = true;
    }
    store.resumedCatalogPauses = true;
    dirty = true;
  }

  // Sync entry_count & 'ok' status for built-in sources that already have surviving entries in editions
  if (store.editions && typeof store.editions === 'object') {
    const countsById = new Map<number, number>();
    for (const arr of Object.values(store.editions)) {
      if (!Array.isArray(arr)) continue;
      for (const it of arr) {
        if (it && typeof it.source_id === 'number') {
          countsById.set(it.source_id, (countsById.get(it.source_id) || 0) + 1);
        }
      }
    }
    for (const s of store.sources) {
      const persistedCount = countsById.get(s.id) || 0;
      if (persistedCount > 0) {
        if ((s.entry_count || 0) < persistedCount) {
          s.entry_count = persistedCount;
          dirty = true;
        }
        if (s.enabled && s.status === 'waiting') {
          s.status = 'ok';
          dirty = true;
        }
      }
    }
  }

  const maxId = store.sources.reduce((acc, s) => Math.max(acc, s.id || 0), 0);
  const minNext = Math.max(maxId + 1, DEFAULT_RSS_SOURCES.length + 1);
  if (!Number.isFinite(store.nextSourceId) || store.nextSourceId < minNext) {
    store.nextSourceId = minNext;
    dirty = true;
  }

  return dirty;
}

export function defaultNewsStore(): NewsChannelStore {
  return {
    paused: [],
    editions: {},
    attempts: {},
    purifiedV071: true,
  };
}

export function reconcileNewsStoreDefaults(store: NewsChannelStore): boolean {
  if (!store || typeof store !== 'object') return false;
  let dirty = false;
  const validIds = new Set(NEWS_SOURCES.map((s) => s.id));

  if (Array.isArray(store.paused)) {
    const cleaned = store.paused.filter((id) => validIds.has(id));
    if (cleaned.length !== store.paused.length) {
      store.paused = cleaned;
      dirty = true;
    }
  } else {
    store.paused = [];
    dirty = true;
  }

  if (!store.mediaResumed) {
    const resume = new Set<string>(NEWS_MOVED_PAUSED_IDS);
    const nextPaused = store.paused.filter((id) => !resume.has(id));
    if (nextPaused.length !== store.paused.length) store.paused = nextPaused;
    store.mediaResumed = true;
    dirty = true;
  }

  // Strip legacy removed sources (e.g. 'tia' Tech in Asia, 'cnbc' CNBC Tech) and
  // non-embodied general-site noise from pre-vertical TechCrunch / Ars Technica runs
  if (store.editions && typeof store.editions === 'object') {
    const defById = new Map(NEWS_SOURCES.map((s) => [s.id, s]));
    const editionDays = Object.keys(store.editions);
    for (const d of editionDays) {
      const ed = store.editions[d];
      if (!ed) continue;
      if (Array.isArray(ed.sources)) {
        const nextSrc = ed.sources.filter((s) => validIds.has(s.id));
        if (nextSrc.length !== ed.sources.length) {
          ed.sources = nextSrc;
          dirty = true;
        }
        for (const s of ed.sources) {
          const def = defById.get(s.id);
          if (def && (s.name !== def.name || s.url !== def.url)) {
            s.name = def.name;
            s.url = def.url;
            s.rule = def.rule;
            dirty = true;
          }
        }
      }
      if (Array.isArray(ed.items)) {
        const nextItems = ed.items.filter((it) => {
          if (!validIds.has(it.source)) return false;
          if (
            !it.embodied &&
            (it.source_url === 'https://techcrunch.com/feed/' ||
              it.source_url === 'https://feeds.arstechnica.com/arstechnica/index')
          ) {
            return false;
          }
          return true;
        });
        if (nextItems.length !== ed.items.length) {
          ed.items = nextItems;
          dirty = true;
        }
      }
    }
    if (!store.purifiedV071 && editionDays.length >= 5) {
      store.purifiedV071 = true;
      dirty = true;
    }
  }

  return dirty;
}

export function defaultGhTrendStore(): GhTrendChannelStore {
  return {
    reports: {},
    attempts: [],
  };
}

const BUNDLED_PROJECT_SNAPSHOT = starflowSeedJson.snapshot;
const LEGACY_BUNDLED_PROJECT_UPDATED_AT = '2026-11-21T04:50:34Z';

// Membership of the catalogs shipped before removals were recorded explicitly.
const LEGACY_PROJECT_INTRODUCTIONS = new Map([
  ['google-deepmind/mujoco_menagerie', '2026-11-21T11:15:28Z'],
  ['genesis-embodied-ai/genesis-world', '2026-11-21T11:15:28Z'],
  ['isaac-sim/isaaclab', '2026-11-21T11:15:28Z'],
  ['physical-intelligence/openpi', '2026-11-21T11:15:28Z'],
  ['huggingface/lerobot', '2026-11-21T04:50:34Z'],
  ['mithi/robotics-coursework', '2026-11-21T04:50:34Z'],
  ['mathworks-robotics/awesome-matlab-robotics', '2026-11-21T04:50:34Z'],
  ['xbotics-embodied-ai-club/xbotics-embodied-guide', '2026-11-21T04:50:34Z'],
  ['haosulab/maniskill', '2026-12-08T04:00:00Z'],
  ['ob-f/openbot', '2026-12-01T03:20:00Z'],
]);

function projectCatalogGroups(repos: StarFlowCatalog['repos']): string[][] {
  return [...groupCatalogProjects(repos).values()].map((group) => group.map((repo) => repo.fullName));
}

export function defaultStarsStore(): StarsChannelStore {
  const repos = BUNDLED_PROJECT_SNAPSHOT.repos.map((repo) => ({ ...repo }));
  return {
    bundledCatalogUpdatedAt: BUNDLED_PROJECT_SNAPSHOT.updatedAt,
    removedProjects: [],
    repoStates: {},
    latest: null,
    catalog: {
      updatedAt: BUNDLED_PROJECT_SNAPSHOT.updatedAt,
      source: 'local',
      repos,
      groups: projectCatalogGroups(repos),
      error: null,
    },
    lastError: null,
  };
}

/** Fold old daily project reports into one latest-update snapshot and drop the archive. */
export function collapseStarsHistory(
  store: StarsChannelStore & { account?: string }
): boolean {
  let dirty = false;
  if (store.account) {
    delete store.account;
    dirty = true;
  }
  const reports = store.reports;
  if (reports && typeof reports === 'object') {
    if (!store.latest) {
      const days = Object.keys(reports)
        .filter((day) => /^\d{4}-\d{2}-\d{2}$/.test(day))
        .sort();
      if (days.length > 0) {
        const changes: Record<string, StarsReport['changes'][string]> = {};
        for (const day of days) {
          const report = reports[day];
          for (const [id, change] of Object.entries(report?.changes || {})) {
            if (!change?.repo?.id || change.repo.id !== id) continue;
            changes[id] = {
              ...change,
              updatedAt: change.updatedAt || report.until || `${day}T12:00:00+08:00`,
            };
          }
        }
        const newest = reports[days[days.length - 1]];
        store.latest = {
          day: newest?.day || days[days.length - 1],
          timezone: newest?.timezone || 'Asia/Shanghai',
          since: newest?.since || '',
          until: newest?.until || '',
          baseline: false,
          tracked: newest?.tracked || 0,
          checked: newest?.checked || 0,
          lists: [
            ...new Set(
              Object.values(changes).flatMap((change) => change.repo.lists || [])
            ),
          ],
          pending: [],
          changes,
        };
      }
    }
    delete store.reports;
    dirty = true;
  }
  if (store.latest === undefined) {
    store.latest = null;
    dirty = true;
  }
  return dirty;
}

export function readStarsSnapshot(
  store: StarsChannelStore & { reports?: Record<string, StarsReport> }
): StarsReport | null {
  if (store.latest) return store.latest;
  if (!store.reports) return null;
  const scratch: StarsChannelStore = { ...store, latest: null, reports: store.reports };
  collapseStarsHistory(scratch);
  return scratch.latest;
}

/* ============================================================================
 * Typed Store Read / Mutate API
 * ============================================================================ */

export async function getHubGlobal(): Promise<HubGlobalStore> {
  return withStoreLock('hub-global', async () => {
    const raw = await readJsonFile<unknown>('hub-global.json', defaultHubGlobal);
    const { store, migrated } = normalizeHubGlobal(raw);
    if (migrated) {
      try {
        await writeJsonAtomic('hub-global.json', store);
      } catch (err) {
        if (!isReadOnlyFsError(err)) throw err;
      }
    }
    return store;
  });
}

function withDigestFileLock<T>(lockName: string, write: () => Promise<T>): Promise<T> {
  return withProcessWriteLock(path.join(getIntelDataRoot(), '.locks', `${lockName}.lock`), write);
}

export async function mutateHubGlobal(
  mutator: (draft: HubGlobalStore) => HubGlobalStore | void | Promise<HubGlobalStore | void>
): Promise<HubGlobalStore> {
  return withStoreLock('hub-global', () =>
    withDigestFileLock('hub-global', async () => {
      const raw = await readJsonFile<unknown>('hub-global.json', defaultHubGlobal);
      const { store: current } = normalizeHubGlobal(raw);
      const updated = (await mutator(current)) ?? current;
      const { store: clean } = normalizeHubGlobal(updated);
      await writeJsonAtomic('hub-global.json', clean);
      return clean;
    })
  );
}

async function getChannelFile<T>(channel: DigestChannelId, fallback: () => T): Promise<T> {
  return withStoreLock(`channel-${channel}`, () =>
    readJsonFile(`${channel}.json`, fallback)
  );
}

async function mutateChannelFile<T>(
  channel: DigestChannelId,
  fallback: () => T,
  mutator: (draft: T) => T | void | Promise<T | void>
): Promise<T> {
  return withStoreLock(`channel-${channel}`, () =>
    withDigestFileLock(`channel-${channel}`, async () => {
      const current = await readJsonFile(`${channel}.json`, fallback);
      const next = (await mutator(current)) ?? current;
      await writeJsonAtomic(`${channel}.json`, next);
      return next;
    })
  );
}

function isCacheReconciled(channel: DigestChannelId): boolean {
  return Boolean(getDigestReadCache().get(`${channel}.json`)?.reconciled);
}

function markCacheReconciled<T>(channel: DigestChannelId, store: T): void {
  const hit = getDigestReadCache().get(`${channel}.json`);
  if (hit) {
    hit.data = cloneStoreData(store);
    hit.reconciled = true;
  }
}

function withRssFileLock<T>(write: () => Promise<T>): Promise<T> {
  return withProcessWriteLock(path.join(getIntelDataRoot(), '.locks', 'rss-store.lock'), write);
}

export const getRssStore = (): Promise<RssChannelStore> =>
  withStoreLock('channel-rss', async () => {
    const filename = 'rss.json';
    let store = await readJsonFile(filename, defaultRssStore);
    const initialCache = getDigestReadCache().get(filename);
    if (initialCache && reconciledRssFiles.has(initialCache)) return store;
    if (reconcileRssStoreDefaults(store)) {
      try {
        store = await withRssFileLock(async () => {
          const latest = await readJsonFile(filename, defaultRssStore);
          if (reconcileRssStoreDefaults(latest)) await writeJsonAtomic(filename, latest);
          return latest;
        });
      } catch (err) {
        if (isReadOnlyFsError(err)) return store;
        throw err;
      }
    }
    const cached = getDigestReadCache().get(filename);
    if (cached) reconciledRssFiles.add(cached);
    return store;
  });

export const mutateRssStore = (
  fn: (s: RssChannelStore) => RssChannelStore | void | Promise<RssChannelStore | void>
) =>
  withStoreLock('channel-rss', () => withRssFileLock(async () => {
    const draft = await readJsonFile('rss.json', defaultRssStore);
    reconcileRssStoreDefaults(draft);
    const updated = (await fn(draft)) ?? draft;
    purgeRetiredXRssData(updated);
    reconcileOversizedRssRuns(updated);
    await writeJsonAtomic('rss.json', updated);
    return updated;
  }));

function getReconciledChannelStore<T>(
  channel: DigestChannelId,
  fallback: () => T,
  reconcile: (store: T) => boolean
): Promise<T> {
  return withStoreLock(`channel-${channel}`, async () => {
    const filename = `${channel}.json`;
    const store = await readJsonFile(filename, fallback);
    if (isCacheReconciled(channel)) return store;
    if (reconcile(store)) {
      try {
        await writeJsonAtomic(filename, store);
      } catch (err) {
        if (isReadOnlyFsError(err)) return store;
        throw err;
      }
    } else {
      markCacheReconciled(channel, store);
    }
    return store;
  });
}

export const getNewsStore = () =>
  getReconciledChannelStore('news', defaultNewsStore, reconcileNewsStoreDefaults);
export const mutateNewsStore = (fn: (s: NewsChannelStore) => NewsChannelStore | void | Promise<NewsChannelStore | void>) =>
  mutateChannelFile('news', defaultNewsStore, async (draft) => {
    reconcileNewsStoreDefaults(draft);
    return (await fn(draft)) ?? draft;
  });

export const getGhTrendStore = () => getChannelFile('ghtrend', defaultGhTrendStore);
export const mutateGhTrendStore = (fn: (s: GhTrendChannelStore) => GhTrendChannelStore | void | Promise<GhTrendChannelStore | void>) =>
  mutateChannelFile('ghtrend', defaultGhTrendStore, fn);

function needsBundledProjectCatalog(store: StarsChannelStore): boolean {
  const applied = store.bundledCatalogUpdatedAt;
  return applied
    ? Date.parse(applied) < Date.parse(BUNDLED_PROJECT_SNAPSHOT.updatedAt)
    : store.catalog?.updatedAt === LEGACY_BUNDLED_PROJECT_UPDATED_AT;
}

function applyCatalogCategoriesToUpdates(store: StarsChannelStore): void {
  if (!store.latest || !store.catalog.repos.some((repo) => repo.category)) return;
  const reposByName = new Map(store.catalog.repos.map((repo) => [repo.fullName.toLowerCase(), repo]));
  const changes = Object.fromEntries(Object.entries(store.latest.changes || {}).map(([id, change]) => {
    const project = reposByName.get(change.repo.name.toLowerCase());
    return [id, project ? {
      ...change,
      repo: { ...change.repo, name: project.fullName, lists: [projectCategory(project)] },
    } : change];
  }));
  const used = new Set(Object.values(changes).flatMap((change) => change.repo.lists));
  const ordered = [...groupCatalogProjects(store.catalog.repos).keys(), ...used];
  store.latest = { ...store.latest, changes, lists: [...new Set(ordered)].filter((name) => used.has(name)) };
}

function pruneStaleStarChangesForCatalog(store: StarsChannelStore): void {
  const validNames = new Set(store.catalog.repos.map((r) => r.fullName.toLowerCase()));
  const removedIds = new Set<string>();
  for (const [id, st] of Object.entries(store.repoStates || {})) {
    if (st?.name && !validNames.has(st.name.toLowerCase())) {
      removedIds.add(id);
      delete store.repoStates[id];
    }
  }
  if (Array.isArray(store.publicRepoIds) && removedIds.size > 0) {
    store.publicRepoIds = store.publicRepoIds.filter((id) => !removedIds.has(id));
  }
  if (Array.isArray(store.unavailableProjects)) {
    store.unavailableProjects = store.unavailableProjects.filter((name) =>
      validNames.has(name.toLowerCase())
    );
  }
  if (store.latest && store.latest.changes) {
    const keptChanges: StarsReport['changes'] = {};
    for (const [id, ch] of Object.entries(store.latest.changes)) {
      if (!ch?.repo?.name) continue;
      if (validNames.has(ch.repo.name.toLowerCase())) {
        keptChanges[id] = ch;
      }
    }
    const usedLists = new Set(Object.values(keptChanges).flatMap((c) => c.repo.lists || []));
    const ordered = [...groupCatalogProjects(store.catalog.repos).keys(), ...usedLists];
    store.latest = {
      ...store.latest,
      tracked: visibleProjectCatalog(store).repos.length,
      checked: Object.keys(keptChanges).length,
      changes: keptChanges,
      lists: [...new Set(ordered)].filter((l) => usedLists.has(l)),
      pending: (store.latest.pending || []).filter((name) => validNames.has(name.toLowerCase())),
    };
  }
}

function useLocalProjectCatalog(store: StarsChannelStore & { account?: string }): StarsChannelStore {
  if (!Array.isArray(store.removedProjects)) {
    const appliedVersion = Date.parse(store.bundledCatalogUpdatedAt || '');
    const savedNames = new Set((store.catalog?.repos || []).map(repo => repo.fullName.toLowerCase()));
    store.removedProjects = store.catalog?.source === 'local'
      ? [...LEGACY_PROJECT_INTRODUCTIONS]
          .filter(([name, introduced]) => Date.parse(introduced) <= appliedVersion && !savedNames.has(name))
          .map(([name]) => name)
      : [];
  }
  if (store.catalog?.source !== 'local') {
    store.catalog = defaultStarsStore().catalog;
    store.bundledCatalogUpdatedAt = BUNDLED_PROJECT_SNAPSHOT.updatedAt;
    store.lastError = null;
  } else if (needsBundledProjectCatalog(store)) {
    const existing = new Map(store.catalog.repos.map((repo) => [repo.fullName.toLowerCase(), repo]));
    const excluded = new Set(store.removedProjects);
    const repos = BUNDLED_PROJECT_SNAPSHOT.repos.filter(repo => !excluded.has(repo.fullName.toLowerCase())).map((repo) => {
      const name = repo.fullName.toLowerCase();
      const saved = existing.get(name);
      existing.delete(name);
      return {
        ...repo,
        description: saved?.description || repo.description,
        summary: saved?.summary || repo.summary,
        ...(typeof saved?.stars === 'number' && saved.stars > (repo.stars || 0)
          ? { stars: saved.stars }
          : {}),
      };
    });
    // Retain user-added custom robotics repos while pruning retired non-robotics categories.
    const retainedExtras = [...existing.values()].filter(
      (repo) => !isRetiredNonRoboticsCategory(repo.category)
    );
    const merged = [...repos, ...retainedExtras];
    store.catalog = {
      ...store.catalog,
      updatedAt: BUNDLED_PROJECT_SNAPSHOT.updatedAt,
      repos: merged,
      groups: projectCatalogGroups(merged),
    };
    store.bundledCatalogUpdatedAt = BUNDLED_PROJECT_SNAPSHOT.updatedAt;
    pruneStaleStarChangesForCatalog(store);
  }
  collapseStarsHistory(store);
  applyCatalogCategoriesToUpdates(store);
  return store;
}

function hideUnavailableStarChanges(store: StarsChannelStore): StarsChannelStore {
  if (!Array.isArray(store.publicRepoIds) || !store.latest) return store;
  const publicIds = new Set(store.publicRepoIds);
  const publicNames = new Set(
    [...publicIds]
      .map((id) => store.repoStates[id]?.name)
      .filter((name): name is string => Boolean(name))
  );
  const changes = Object.fromEntries(
    Object.entries(store.latest.changes || {}).filter(
      ([id, change]) => publicIds.has(id) && change?.repo?.id === id
    )
  );
  const visibleLists = new Set(
    Object.values(changes).flatMap((change) => change.repo.lists || [])
  );
  const visibleTracked =
    Array.isArray(store.unavailableProjects) && store.unavailableProjects.length > 0
      ? Math.min(store.latest.tracked, visibleProjectCatalog(store).repos.length)
      : store.latest.tracked;
  store.latest = {
    ...store.latest,
    tracked: visibleTracked,
    changes,
    pending: (store.latest.pending || []).filter((name) => publicNames.has(name)),
    lists: (store.latest.lists || []).filter((name) => visibleLists.has(name)),
  };
  delete store.latest.account;
  return store;
}

export function visibleProjectCatalog(store: StarsChannelStore): StarFlowCatalog {
  const hidden = new Set(store.unavailableProjects?.map((name) => name.toLowerCase()));
  const repos = store.catalog.repos.filter((repo) => !hidden.has(repo.fullName.toLowerCase()));
  const names = new Set(repos.map((repo) => repo.fullName.toLowerCase()));
  return {
    ...store.catalog,
    repos,
    groups: store.catalog.groups
      .map((group) => group.filter((name) => names.has(name.toLowerCase())))
      .filter((group) => group.length > 0),
  };
}

export const getStarsStore = (): Promise<StarsChannelStore> =>
  withStoreLock('channel-stars', async () => {
    const loaded = await readJsonFile('stars.json', defaultStarsStore);
    if (isCacheReconciled('stars') && !needsBundledProjectCatalog(loaded)) {
      return hideUnavailableStarChanges(loaded);
    }
    const needsSave =
      loaded.catalog?.source !== 'local' ||
      needsBundledProjectCatalog(loaded) ||
      Boolean(loaded.reports) ||
      Boolean((loaded as { account?: string }).account) ||
      loaded.latest === undefined;
    const store = useLocalProjectCatalog(loaded);
    if (needsSave) {
      try {
        await writeJsonAtomic('stars.json', store);
      } catch (err) {
        if (!isReadOnlyFsError(err)) throw err;
      }
    } else {
      markCacheReconciled('stars', store);
    }
    return hideUnavailableStarChanges(store);
  });
export const mutateStarsStore = (fn: (s: StarsChannelStore) => StarsChannelStore | void | Promise<StarsChannelStore | void>) =>
  mutateChannelFile('stars', defaultStarsStore, async (draft) => {
    useLocalProjectCatalog(draft);
    return useLocalProjectCatalog((await fn(draft)) ?? draft);
  });

/* ============================================================================
 * Zero-Clone Read-Only Snapshot Helpers (Hot-Path SSR & Poll Optimization)
 * ============================================================================ */

export async function peekRssStore(): Promise<RssChannelStore> {
  const cached = await peekReconciledCache<RssChannelStore>('rss.json', true);
  return cached.hit ? cached.data : getRssStore();
}

export async function peekNewsStore(): Promise<NewsChannelStore> {
  const cached = await peekReconciledCache<NewsChannelStore>('news.json', true);
  return cached.hit ? cached.data : getNewsStore();
}

export async function peekGhTrendStore(): Promise<GhTrendChannelStore> {
  const cached = await peekReconciledCache<GhTrendChannelStore>('ghtrend.json', false);
  return cached.hit ? cached.data : getGhTrendStore();
}

export async function peekStarsStore(): Promise<StarsChannelStore> {
  const cached = await peekReconciledCache<StarsChannelStore>('stars.json', true);
  if (cached.hit && !needsBundledProjectCatalog(cached.data)) {
    return Array.isArray(cached.data.publicRepoIds) && cached.data.latest
      ? hideUnavailableStarChanges({ ...cached.data, latest: { ...cached.data.latest } })
      : cached.data;
  }
  return getStarsStore();
}

export async function setGlobalSchedule(hm: string): Promise<string> {
  if (!isValidClockHM(hm)) {
    throw new Error('时间格式必须为 HH:MM（24小时制）');
  }
  await mutateHubGlobal((draft) => {
    draft.schedule = hm;
  });
  return hm;
}

export function isCollectionDay(day: unknown): day is string {
  return isValidDay(day) && day <= beijingDay();
}

export function sortDatesDesc(keys: string[]): string[] {
  return [...keys]
    .filter((k) => isValidDay(k))
    .sort((a, b) => (a > b ? -1 : a < b ? 1 : 0));
}

export function pickDisplayDay(dates: string[], requestedDay?: string | null): string {
  const validDates = sortDatesDesc(dates);
  if (isValidDay(requestedDay)) {
    return requestedDay;
  }
  const today = beijingDay();
  if (validDates.includes(today)) return today;
  return validDates[0] || today;
}

/* ============================================================================
 * Runtime Busy Tracker (Shared across Hub & Channel Endpoints)
 * ============================================================================ */

export function isChannelRunning(channel: DigestChannelId): boolean {
  return Boolean(g.__digestRunning?.[channel]);
}

export function setChannelRunning(channel: DigestChannelId, running: boolean, error = ''): void {
  if (!g.__digestRunning) g.__digestRunning = {};
  if (!g.__digestLastError) g.__digestLastError = {};
  g.__digestRunning[channel] = running;
  if (!running) {
    g.__digestLastError[channel] = error;
  }
}

export function getChannelLastError(channel: DigestChannelId): string {
  return g.__digestLastError?.[channel] || '';
}
