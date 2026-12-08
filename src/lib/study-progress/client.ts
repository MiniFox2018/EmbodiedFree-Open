'use client';

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import {
  createDefaultStudyProgress,
  sanitizeStudyNodeId,
  sanitizeStudyNodeList,
  type StudyProgressData,
  type StudyProgressDelta,
} from './types';

export const COMPLETED_NODES_STORAGE_KEY = 'embodiedfree_completed_nodes_v1';
export const VERIFIED_LABS_STORAGE_KEY = 'embodiedfree_verified_labs_v1';

const SYNC_DEBOUNCE_MS = 350;
const MAX_SYNC_RETRIES = 5;
const MAX_SYNC_BACKOFF_MS = 30_000;

interface ClientStudyProgressSnapshot {
  state: StudyProgressData;
  hydrated: boolean;
  persisted: boolean;
}

const SERVER_SNAPSHOT: ClientStudyProgressSnapshot = {
  state: createDefaultStudyProgress('1970-01-01T00:00:00.000Z'),
  hydrated: false,
  persisted: false,
};

let snapshot: ClientStudyProgressSnapshot = SERVER_SNAPSHOT;
const listeners = new Set<() => void>();
let initialized = false;
let initialRead: AbortController | undefined;
let syncTimer: ReturnType<typeof setTimeout> | null = null;
let flushing = false;
let legacyProgress: Pick<StudyProgressDelta, 'initialCompleted' | 'initialVerifiedLabs'> | null = null;
let needsInitialUpload = false;
let consecutiveSyncFailures = 0;

let pendingSetCompleted: string[] | null = null;
const pendingAddCompleted = new Set<string>();
const pendingRemoveCompleted = new Set<string>();
let pendingSetVerifiedLabs: string[] | null = null;
const pendingAddVerifiedLabs = new Set<string>();
const pendingRemoveVerifiedLabs = new Set<string>();

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

function readLocalArray(key: string): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return sanitizeStudyNodeList(parsed);
  } catch {
    return [];
  }
}

function writeLocalCache(state: StudyProgressData): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(COMPLETED_NODES_STORAGE_KEY, JSON.stringify(state.completedNodes));
    window.localStorage.setItem(VERIFIED_LABS_STORAGE_KEY, JSON.stringify(state.verifiedLabs));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

function applyPendingOnServerState(serverState: StudyProgressData): StudyProgressData {
  const completed = new Set<string>(
    pendingSetCompleted !== null ? pendingSetCompleted : serverState.completedNodes
  );
  for (const id of pendingAddCompleted) completed.add(id);
  for (const id of pendingRemoveCompleted) completed.delete(id);

  const labs = new Set<string>(
    pendingSetVerifiedLabs !== null ? pendingSetVerifiedLabs : serverState.verifiedLabs
  );
  for (const id of pendingAddVerifiedLabs) labs.add(id);
  for (const id of pendingRemoveVerifiedLabs) labs.delete(id);

  return {
    version: 1,
    updatedAt: serverState.updatedAt,
    completedNodes: sanitizeStudyNodeList(Array.from(completed)),
    verifiedLabs: sanitizeStudyNodeList(Array.from(labs)),
  };
}

function buildPendingPayload(): StudyProgressDelta | null {
  const payload: StudyProgressDelta = {};
  let hasChanges = false;
  if (pendingSetCompleted !== null) {
    payload.setCompleted = [...pendingSetCompleted];
    hasChanges = true;
  }
  if (pendingAddCompleted.size > 0) {
    payload.addCompleted = Array.from(pendingAddCompleted);
    hasChanges = true;
  }
  if (pendingRemoveCompleted.size > 0) {
    payload.removeCompleted = Array.from(pendingRemoveCompleted);
    hasChanges = true;
  }
  if (pendingSetVerifiedLabs !== null) {
    payload.setVerifiedLabs = [...pendingSetVerifiedLabs];
    hasChanges = true;
  }
  if (pendingAddVerifiedLabs.size > 0) {
    payload.addVerifiedLabs = Array.from(pendingAddVerifiedLabs);
    hasChanges = true;
  }
  if (pendingRemoveVerifiedLabs.size > 0) {
    payload.removeVerifiedLabs = Array.from(pendingRemoveVerifiedLabs);
    hasChanges = true;
  }
  if (!hasChanges && !needsInitialUpload) return null;
  // The server uses this snapshot only while initializing an empty store.
  return { ...legacyProgress, ...payload };
}

function requeueDelta(sent: StudyProgressDelta): void {
  if (sent.setCompleted && pendingSetCompleted === null) {
    pendingSetCompleted = sent.setCompleted;
  }
  for (const id of sent.addCompleted || []) {
    if (!pendingRemoveCompleted.has(id)) pendingAddCompleted.add(id);
  }
  for (const id of sent.removeCompleted || []) {
    if (!pendingAddCompleted.has(id)) pendingRemoveCompleted.add(id);
  }
  if (sent.setVerifiedLabs && pendingSetVerifiedLabs === null) {
    pendingSetVerifiedLabs = sent.setVerifiedLabs;
  }
  for (const id of sent.addVerifiedLabs || []) {
    if (!pendingRemoveVerifiedLabs.has(id)) pendingAddVerifiedLabs.add(id);
  }
  for (const id of sent.removeVerifiedLabs || []) {
    if (!pendingAddVerifiedLabs.has(id)) pendingRemoveVerifiedLabs.add(id);
  }
}

async function flushPendingSync(useKeepalive = false): Promise<void> {
  if (typeof window === 'undefined') return;
  if (syncTimer) {
    clearTimeout(syncTimer);
    syncTimer = null;
  }
  if (flushing && !useKeepalive) return;

  const payload = buildPendingPayload();
  if (!payload) return;

  initialRead?.abort();
  pendingSetCompleted = null;
  for (const id of payload.addCompleted || []) pendingAddCompleted.delete(id);
  for (const id of payload.removeCompleted || []) pendingRemoveCompleted.delete(id);
  pendingSetVerifiedLabs = null;
  for (const id of payload.addVerifiedLabs || []) pendingAddVerifiedLabs.delete(id);
  for (const id of payload.removeVerifiedLabs || []) pendingRemoveVerifiedLabs.delete(id);

  flushing = true;
  try {
    const res = await fetch('/api/study/progress', {
      method: 'POST',
      credentials: 'same-origin',
      keepalive: useKeepalive,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'sync_batch', ...payload }),
    });
    if (res.ok) {
      const json = (await res.json()) as {
        ok?: boolean;
        persisted?: boolean;
        state?: StudyProgressData;
      };
      if (json.ok && json.state) {
        legacyProgress = null;
        needsInitialUpload = false;
        consecutiveSyncFailures = 0;
        const merged = applyPendingOnServerState(json.state);
        snapshot = {
          state: merged,
          hydrated: true,
          persisted: Boolean(json.persisted),
        };
        writeLocalCache(merged);
        emit();
      } else {
        consecutiveSyncFailures += 1;
        requeueDelta(payload);
      }
    } else if (res.status === 401 || res.status === 403) {
      needsInitialUpload = false;
      consecutiveSyncFailures = 0;
      if (snapshot.persisted) {
        snapshot = { ...snapshot, persisted: false };
        emit();
      }
    } else {
      consecutiveSyncFailures += 1;
      requeueDelta(payload);
    }
  } catch {
    consecutiveSyncFailures += 1;
    requeueDelta(payload);
  } finally {
    flushing = false;
    if (!useKeepalive && buildPendingPayload()) {
      if (consecutiveSyncFailures === 0) {
        scheduleSync();
      } else if (consecutiveSyncFailures <= MAX_SYNC_RETRIES) {
        const delayMs = Math.min(
          MAX_SYNC_BACKOFF_MS,
          SYNC_DEBOUNCE_MS * 2 ** (consecutiveSyncFailures - 1)
        );
        scheduleSync(delayMs);
      }
    }
  }
}

function scheduleSync(delayMs = SYNC_DEBOUNCE_MS): void {
  if (typeof window === 'undefined') return;
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    void flushPendingSync(false);
  }, delayMs);
}

function ensureInitialized(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  const localState: StudyProgressData = {
    version: 1,
    updatedAt: new Date().toISOString(),
    completedNodes: readLocalArray(COMPLETED_NODES_STORAGE_KEY),
    verifiedLabs: readLocalArray(VERIFIED_LABS_STORAGE_KEY),
  };
  if (localState.completedNodes.length || localState.verifiedLabs.length) {
    legacyProgress = {
      initialCompleted: localState.completedNodes,
      initialVerifiedLabs: localState.verifiedLabs,
    };
  }

  snapshot = {
    state: localState,
    hydrated: true,
    persisted: false,
  };
  writeLocalCache(localState);
  emit();

  const controller = new AbortController();
  initialRead = controller;
  void (async () => {
    try {
      const res = await fetch('/api/study/progress', {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!res.ok) return;
      const json = (await res.json()) as {
        ok?: boolean;
        persisted?: boolean;
        initialized?: boolean;
        state?: StudyProgressData;
      };
      if (controller.signal.aborted || !json.ok || !json.state) return;

      const serverPersisted = Boolean(json.persisted);
      const serverInitialized = json.initialized !== false;

      needsInitialUpload = serverPersisted && !serverInitialized && legacyProgress !== null;
      if (serverPersisted && serverInitialized) {
        legacyProgress = null;
      }
      const merged = serverPersisted && serverInitialized
        ? applyPendingOnServerState(json.state)
        : snapshot.state;

      snapshot = {
        state: merged,
        hydrated: true,
        persisted: serverPersisted,
      };
      writeLocalCache(merged);
      emit();

      if (serverPersisted && buildPendingPayload()) {
        scheduleSync();
      }
    } catch {
      // Keep localStorage mode silently
    } finally {
      initialRead = undefined;
    }
  })();

  const flushOnLeave = () => {
    if (buildPendingPayload()) {
      void flushPendingSync(true);
    }
  };
  window.addEventListener('pagehide', flushOnLeave);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushOnLeave();
  });

  window.addEventListener('online', () => {
    consecutiveSyncFailures = 0;
    if (buildPendingPayload()) scheduleSync();
  });

  window.addEventListener('storage', (ev) => {
    if (ev.key !== COMPLETED_NODES_STORAGE_KEY && ev.key !== VERIFIED_LABS_STORAGE_KEY) return;
    const nextState: StudyProgressData = {
      version: 1,
      updatedAt: new Date().toISOString(),
      completedNodes: readLocalArray(COMPLETED_NODES_STORAGE_KEY),
      verifiedLabs: readLocalArray(VERIFIED_LABS_STORAGE_KEY),
    };
    snapshot = { ...snapshot, state: nextState, hydrated: true };
    emit();
  });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): ClientStudyProgressSnapshot {
  return snapshot;
}

function getServerSnapshot(): ClientStudyProgressSnapshot {
  return SERVER_SNAPSHOT;
}

export function toggleStudyNodeCompleted(rawNodeId: string): boolean {
  ensureInitialized();
  const id = sanitizeStudyNodeId(rawNodeId);
  if (!id) return false;
  const exists = snapshot.state.completedNodes.includes(id);
  const nextList = exists
    ? snapshot.state.completedNodes.filter((x) => x !== id)
    : [...snapshot.state.completedNodes, id];

  if (exists) {
    pendingRemoveCompleted.add(id);
    pendingAddCompleted.delete(id);
  } else {
    pendingAddCompleted.add(id);
    pendingRemoveCompleted.delete(id);
  }

  const nextState: StudyProgressData = {
    ...snapshot.state,
    updatedAt: new Date().toISOString(),
    completedNodes: nextList,
  };
  snapshot = { ...snapshot, state: nextState };
  writeLocalCache(nextState);
  emit();
  consecutiveSyncFailures = 0;
  scheduleSync();
  return !exists;
}

export function setStudyCompletedNodes(rawIds: readonly string[]): void {
  ensureInitialized();
  const cleaned = sanitizeStudyNodeList(rawIds);
  const same =
    cleaned.length === snapshot.state.completedNodes.length &&
    cleaned.every((id, idx) => snapshot.state.completedNodes[idx] === id);
  if (same) return;

  pendingSetCompleted = cleaned;
  pendingAddCompleted.clear();
  pendingRemoveCompleted.clear();

  const nextState: StudyProgressData = {
    ...snapshot.state,
    updatedAt: new Date().toISOString(),
    completedNodes: cleaned,
  };
  snapshot = { ...snapshot, state: nextState };
  writeLocalCache(nextState);
  emit();
  consecutiveSyncFailures = 0;
  scheduleSync();
}

export function markStudyLabVerified(rawNodeId: string): boolean {
  ensureInitialized();
  const id = sanitizeStudyNodeId(rawNodeId);
  if (!id) return false;
  if (snapshot.state.verifiedLabs.includes(id)) return false;

  const nextList = [...snapshot.state.verifiedLabs, id];
  pendingAddVerifiedLabs.add(id);
  pendingRemoveVerifiedLabs.delete(id);

  const nextState: StudyProgressData = {
    ...snapshot.state,
    updatedAt: new Date().toISOString(),
    verifiedLabs: nextList,
  };
  snapshot = { ...snapshot, state: nextState };
  writeLocalCache(nextState);
  emit();
  consecutiveSyncFailures = 0;
  scheduleSync();
  return true;
}

export function setStudyVerifiedLabs(rawIds: readonly string[]): void {
  ensureInitialized();
  const cleaned = sanitizeStudyNodeList(rawIds);
  const same =
    cleaned.length === snapshot.state.verifiedLabs.length &&
    cleaned.every((id, idx) => snapshot.state.verifiedLabs[idx] === id);
  if (same) return;

  pendingSetVerifiedLabs = cleaned;
  pendingAddVerifiedLabs.clear();
  pendingRemoveVerifiedLabs.clear();

  const nextState: StudyProgressData = {
    ...snapshot.state,
    updatedAt: new Date().toISOString(),
    verifiedLabs: cleaned,
  };
  snapshot = { ...snapshot, state: nextState };
  writeLocalCache(nextState);
  emit();
  consecutiveSyncFailures = 0;
  scheduleSync();
}

export function useStudyProgress() {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  useEffect(() => {
    ensureInitialized();
  }, []);

  const toggleCompletedNode = useCallback((nodeId: string) => toggleStudyNodeCompleted(nodeId), []);
  const setCompletedNodes = useCallback((ids: readonly string[]) => setStudyCompletedNodes(ids), []);
  const markLabVerified = useCallback((nodeId: string) => markStudyLabVerified(nodeId), []);
  const setVerifiedLabs = useCallback((ids: readonly string[]) => setStudyVerifiedLabs(ids), []);

  return {
    completedNodes: snap.state.completedNodes,
    verifiedLabs: snap.state.verifiedLabs,
    hydrated: snap.hydrated,
    persisted: snap.persisted,
    toggleCompletedNode,
    setCompletedNodes,
    markLabVerified,
    setVerifiedLabs,
  };
}
