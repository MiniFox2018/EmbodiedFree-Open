import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { writeFileAtomic } from '@/lib/atomic-fs';
import { getIntelDataRoot } from '@/lib/data-paths';
import { withProcessWriteLock } from '@/lib/process-lock';
import {
  createDefaultStudyProgress,
  sanitizeStudyNodeId,
  sanitizeStudyNodeList,
  type StudyProgressData,
  type StudyProgressDelta,
} from './types';

const STUDY_PROGRESS_FILENAME = 'study-progress.json';

interface StudyProgressCacheEntry {
  filePath: string;
  signature: string;
  data: StudyProgressData;
}

const g = globalThis as unknown as {
  __studyProgressQueue?: Promise<unknown>;
  __studyProgressCache?: StudyProgressCacheEntry;
};

function getStudyProgressPath(): string {
  return path.join(getIntelDataRoot(), STUDY_PROGRESS_FILENAME);
}

function getStudyProgressLockPath(): string {
  return path.join(getIntelDataRoot(), '.locks', 'study-progress.lock');
}

function withStudyProgressLock<T>(fn: () => Promise<T>): Promise<T> {
  const locked = () => withProcessWriteLock(getStudyProgressLockPath(), fn);
  const prev = g.__studyProgressQueue ?? Promise.resolve();
  const next = prev.then(locked, locked);
  g.__studyProgressQueue = next.catch(() => {});
  return next;
}

function isMissingFile(err: unknown): boolean {
  return (err as NodeJS.ErrnoException)?.code === 'ENOENT';
}

function normalizeStudyProgress(raw: unknown, nowIso = new Date().toISOString()): StudyProgressData {
  const base = createDefaultStudyProgress(nowIso);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return base;
  }
  const obj = raw as Record<string, unknown>;
  return {
    version: 1,
    updatedAt: typeof obj.updatedAt === 'string' && obj.updatedAt ? obj.updatedAt : base.updatedAt,
    completedNodes: sanitizeStudyNodeList(obj.completedNodes),
    verifiedLabs: sanitizeStudyNodeList(obj.verifiedLabs),
  };
}

async function readDiskStudyProgress(): Promise<{
  state: StudyProgressData;
  existsOnDisk: boolean;
  corruptRaw?: Buffer;
}> {
  const filePath = getStudyProgressPath();
  try {
    const st = await fs.stat(filePath);
    const sig = `${st.ino}:${st.mtimeMs}:${st.size}`;
    if (g.__studyProgressCache?.filePath === filePath && g.__studyProgressCache.signature === sig) {
      return { state: structuredClone(g.__studyProgressCache.data), existsOnDisk: true };
    }
    const rawBuf = await fs.readFile(filePath);
    try {
      const parsed: unknown = JSON.parse(rawBuf.toString('utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { state: createDefaultStudyProgress(), existsOnDisk: true, corruptRaw: rawBuf };
      }
      const normalized = normalizeStudyProgress(parsed);
      g.__studyProgressCache = {
        filePath,
        signature: sig,
        data: structuredClone(normalized),
      };
      return { state: normalized, existsOnDisk: true };
    } catch {
      return { state: createDefaultStudyProgress(), existsOnDisk: true, corruptRaw: rawBuf };
    }
  } catch (err) {
    if (isMissingFile(err)) {
      return { state: createDefaultStudyProgress(), existsOnDisk: false };
    }
    throw err;
  }
}

export async function getStudyProgressWithMeta(): Promise<{
  state: StudyProgressData;
  existsOnDisk: boolean;
}> {
  const { state, existsOnDisk } = await readDiskStudyProgress();
  return { state, existsOnDisk };
}

export async function getStudyProgress(): Promise<StudyProgressData> {
  const { state } = await readDiskStudyProgress();
  return state;
}

export async function applyStudyProgressDelta(
  delta: StudyProgressDelta
): Promise<StudyProgressData> {
  return withStudyProgressLock(async () => {
    const filePath = getStudyProgressPath();
    const { state, existsOnDisk, corruptRaw } = await readDiskStudyProgress();
    const nowIso = new Date().toISOString();

    const completedSet = new Set<string>(
      Array.isArray(delta.setCompleted)
        ? sanitizeStudyNodeList(delta.setCompleted)
        : existsOnDisk ? state.completedNodes : sanitizeStudyNodeList(delta.initialCompleted)
    );
    if (Array.isArray(delta.addCompleted)) {
      for (const rawId of delta.addCompleted) {
        const id = sanitizeStudyNodeId(rawId);
        if (id) completedSet.add(id);
      }
    }
    if (Array.isArray(delta.removeCompleted)) {
      for (const rawId of delta.removeCompleted) {
        const id = sanitizeStudyNodeId(rawId);
        if (id) completedSet.delete(id);
      }
    }

    const labSet = new Set<string>(
      Array.isArray(delta.setVerifiedLabs)
        ? sanitizeStudyNodeList(delta.setVerifiedLabs)
        : existsOnDisk ? state.verifiedLabs : sanitizeStudyNodeList(delta.initialVerifiedLabs)
    );
    if (Array.isArray(delta.addVerifiedLabs)) {
      for (const rawId of delta.addVerifiedLabs) {
        const id = sanitizeStudyNodeId(rawId);
        if (id) labSet.add(id);
      }
    }
    if (Array.isArray(delta.removeVerifiedLabs)) {
      for (const rawId of delta.removeVerifiedLabs) {
        const id = sanitizeStudyNodeId(rawId);
        if (id) labSet.delete(id);
      }
    }

    const next: StudyProgressData = {
      version: 1,
      updatedAt: nowIso,
      completedNodes: sanitizeStudyNodeList(Array.from(completedSet)),
      verifiedLabs: sanitizeStudyNodeList(Array.from(labSet)),
    };

    if (corruptRaw) {
      await fs
        .writeFile(`${filePath}.corrupt.${randomUUID()}`, corruptRaw, { flag: 'wx' })
        .catch(() => {});
    }

    await writeFileAtomic(filePath, JSON.stringify(next, null, 2));
    try {
      const st = await fs.stat(filePath);
      g.__studyProgressCache = {
        filePath,
        signature: `${st.ino}:${st.mtimeMs}:${st.size}`,
        data: structuredClone(next),
      };
    } catch {
      g.__studyProgressCache = undefined;
    }

    return next;
  });
}
