import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { writeFileAtomic } from '@/lib/atomic-fs';
import { getIntelDataRoot } from '@/lib/data-paths';
import { DEFAULT_DIGEST_RETENTION_DAYS } from '@/lib/digest/store';
import { withProcessWriteLock } from '@/lib/process-lock';
import { resolveTwitterRetentionMonths } from '@/lib/twitter/store';
import {
  createDefaultReadState,
  sanitizeReadKey,
  sanitizeReadingPreferences,
  type ReadStateData,
  type ReadStateSyncDelta,
} from './types';

const READ_STATE_FILENAME = 'read-state.json';
const MAX_READ_ITEMS = 50_000;
const MAX_UNREAD_OVERRIDES = 10_000;
const DAY_MS = 24 * 60 * 60 * 1000;

interface ReadStateCacheEntry {
  filePath: string;
  signature: string;
  data: ReadStateData;
}

const g = globalThis as unknown as {
  __readStateQueue?: Promise<unknown>;
  __readStateCache?: ReadStateCacheEntry;
};

function getReadStatePath(): string {
  return path.join(getIntelDataRoot(), READ_STATE_FILENAME);
}

function getReadStateLockPath(): string {
  return path.join(getIntelDataRoot(), '.locks', 'read-state.lock');
}

export function resolveReadStateRetentionDays(): number {
  const envDigest = Number(process.env.DIGEST_RETENTION_DAYS);
  const digestDays =
    Number.isFinite(envDigest) && envDigest > 0
      ? Math.floor(envDigest)
      : DEFAULT_DIGEST_RETENTION_DAYS;
  const twitterDays = resolveTwitterRetentionMonths() * 31;
  // Keep a small 7-day buffer beyond the longest active archive window
  return Math.max(digestDays, twitterDays, 90) + 7;
}

function resolveReadStateRetentionMs(): number {
  return resolveReadStateRetentionDays() * DAY_MS;
}

function withReadStateLock<T>(fn: () => Promise<T>): Promise<T> {
  const locked = () => withProcessWriteLock(getReadStateLockPath(), fn);
  const prev = g.__readStateQueue ?? Promise.resolve();
  const next = prev.then(locked, locked);
  g.__readStateQueue = next.catch(() => {});
  return next;
}

function isMissingFile(err: unknown): boolean {
  return (err as NodeJS.ErrnoException)?.code === 'ENOENT';
}

function pruneTimestampMap(
  map: Record<string, number>,
  cutoffMs: number,
  maxEntries: number
): Record<string, number> {
  const kept: Array<[string, number]> = [];
  for (const [rawKey, rawTs] of Object.entries(map)) {
    const key = sanitizeReadKey(rawKey);
    const ts = Number(rawTs);
    if (!key || !Number.isFinite(ts) || ts <= 0 || ts < cutoffMs) continue;
    kept.push([key, Math.floor(ts)]);
  }
  if (kept.length > maxEntries) {
    kept.sort((a, b) => b[1] - a[1]);
    kept.length = maxEntries;
  }
  const out: Record<string, number> = Object.create(null);
  for (const [k, ts] of kept) {
    out[k] = ts;
  }
  return out;
}

function normalizeReadState(raw: unknown, nowMs = Date.now()): ReadStateData {
  const base = createDefaultReadState(new Date(nowMs).toISOString());
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return base;
  }
  const obj = raw as Record<string, unknown>;
  const cutoffMs = nowMs - resolveReadStateRetentionMs();
  const rawReadItems =
    obj.readItems && typeof obj.readItems === 'object' && !Array.isArray(obj.readItems)
      ? (obj.readItems as Record<string, number>)
      : {};
  const rawOverrides =
    obj.unreadOverrides && typeof obj.unreadOverrides === 'object' && !Array.isArray(obj.unreadOverrides)
      ? (obj.unreadOverrides as Record<string, number>)
      : {};
  const rawWatermark = Number(obj.twitterWatermarkTs);
  const twitterWatermarkTs =
    Number.isFinite(rawWatermark) && rawWatermark > 0 ? Math.floor(rawWatermark) : 0;

  return {
    version: 1,
    updatedAt: typeof obj.updatedAt === 'string' && obj.updatedAt ? obj.updatedAt : base.updatedAt,
    preferences: sanitizeReadingPreferences(obj.preferences, base.preferences),
    readItems: pruneTimestampMap(rawReadItems, cutoffMs, MAX_READ_ITEMS),
    twitterWatermarkTs,
    unreadOverrides: pruneTimestampMap(rawOverrides, cutoffMs, MAX_UNREAD_OVERRIDES),
  };
}

async function readDiskState(): Promise<{
  state: ReadStateData;
  existsOnDisk: boolean;
  corruptRaw?: Buffer;
}> {
  const filePath = getReadStatePath();
  try {
    const st = await fs.stat(filePath);
    const sig = `${st.ino}:${st.mtimeMs}:${st.size}`;
    if (g.__readStateCache?.filePath === filePath && g.__readStateCache.signature === sig) {
      return { state: structuredClone(g.__readStateCache.data), existsOnDisk: true };
    }
    const rawBuf = await fs.readFile(filePath);
    try {
      const parsed: unknown = JSON.parse(rawBuf.toString('utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { state: createDefaultReadState(), existsOnDisk: true, corruptRaw: rawBuf };
      }
      const normalized = normalizeReadState(parsed);
      g.__readStateCache = {
        filePath,
        signature: sig,
        data: structuredClone(normalized),
      };
      return { state: normalized, existsOnDisk: true };
    } catch {
      return { state: createDefaultReadState(), existsOnDisk: true, corruptRaw: rawBuf };
    }
  } catch (err) {
    if (isMissingFile(err)) {
      return { state: createDefaultReadState(), existsOnDisk: false };
    }
    throw err;
  }
}

export async function getReadStateWithMeta(): Promise<{
  state: ReadStateData;
  existsOnDisk: boolean;
}> {
  const { state, existsOnDisk } = await readDiskState();
  return { state, existsOnDisk };
}

export async function getReadState(): Promise<ReadStateData> {
  const { state } = await readDiskState();
  return state;
}

export async function applyReadStateDelta(delta: ReadStateSyncDelta): Promise<ReadStateData> {
  return withReadStateLock(async () => {
    const filePath = getReadStatePath();
    const { state, corruptRaw } = await readDiskState();
    const nowMs = Date.now();

    if (delta.preferences) {
      state.preferences = sanitizeReadingPreferences(delta.preferences, state.preferences);
    }

    if (
      typeof delta.migrateWatermarkTs === 'number' &&
      Number.isFinite(delta.migrateWatermarkTs) &&
      delta.migrateWatermarkTs > state.twitterWatermarkTs
    ) {
      state.twitterWatermarkTs = Math.floor(delta.migrateWatermarkTs);
    }

    if (Array.isArray(delta.markRead)) {
      for (const rawKey of delta.markRead) {
        const key = sanitizeReadKey(rawKey);
        if (!key) continue;
        state.readItems[key] = nowMs;
        delete state.unreadOverrides[key];
      }
    }

    if (Array.isArray(delta.markUnread)) {
      for (const rawKey of delta.markUnread) {
        const key = sanitizeReadKey(rawKey);
        if (!key) continue;
        delete state.readItems[key];
        if (state.twitterWatermarkTs > 0 && key.startsWith('tw:')) {
          state.unreadOverrides[key] = nowMs;
        }
      }
    }

    const cutoffMs = nowMs - resolveReadStateRetentionMs();
    const next: ReadStateData = {
      version: 1,
      updatedAt: new Date(nowMs).toISOString(),
      preferences: state.preferences,
      readItems: pruneTimestampMap(state.readItems, cutoffMs, MAX_READ_ITEMS),
      twitterWatermarkTs: state.twitterWatermarkTs,
      unreadOverrides: pruneTimestampMap(state.unreadOverrides, cutoffMs, MAX_UNREAD_OVERRIDES),
    };

    if (corruptRaw) {
      await fs.writeFile(`${filePath}.corrupt.${randomUUID()}`, corruptRaw, { flag: 'wx' }).catch(() => {});
    }

    await writeFileAtomic(filePath, JSON.stringify(next));
    try {
      const st = await fs.stat(filePath);
      g.__readStateCache = {
        filePath,
        signature: `${st.ino}:${st.mtimeMs}:${st.size}`,
        data: structuredClone(next),
      };
    } catch {
      g.__readStateCache = undefined;
    }

    return next;
  });
}
