'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react';
import {
  DEFAULT_READING_PREFERENCES,
  createDefaultReadState,
  isItemReadInState,
  sanitizeReadKey,
  sanitizeReadingPreferences,
  type ReadStateData,
  type ReadStateSyncDelta,
  type ReadingPreferences,
} from './types';

const READ_STATE_STORAGE_KEY = 'embodiedfree_read_state_v1';
const LEGACY_TWITTER_WATERMARK_KEY = 'embodiedfree_twitter_read_watermark_v1';
const SYNC_DEBOUNCE_MS = 450;
const MAX_BATCH_KEYS = 1500;
const SCROLL_DWELL_MS = 160;
const VIEW_DWELL_MS = 220;
const HOVER_DWELL_MS = 450;

const DEFAULT_RETENTION_DAYS = 100;

interface ClientReadStoreSnapshot {
  state: ReadStateData;
  hydrated: boolean;
  persisted: boolean;
  retentionDays: number;
}

const SERVER_SNAPSHOT: ClientReadStoreSnapshot = {
  state: createDefaultReadState('1970-01-01T00:00:00.000Z'),
  hydrated: false,
  persisted: false,
  retentionDays: DEFAULT_RETENTION_DAYS,
};

let snapshot: ClientReadStoreSnapshot = SERVER_SNAPSHOT;
const listeners = new Set<() => void>();
let initialized = false;
let initialRead: AbortController | undefined;
let syncTimer: ReturnType<typeof setTimeout> | null = null;
let flushing = false;
let pendingPrefs: Partial<ReadingPreferences> | null = null;
const pendingMarkRead = new Set<string>();
const pendingMarkUnread = new Set<string>();
let pendingMigrateWatermarkTs = 0;

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

function writeLocalCache(state: ReadStateData): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(READ_STATE_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore quota or storage restriction errors
  }
}

function readLocalCache(): ReadStateData | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(READ_STATE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ReadStateData> | null;
    if (!parsed || typeof parsed !== 'object') return null;
    const base = createDefaultReadState();
    return {
      version: 1,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : base.updatedAt,
      preferences: sanitizeReadingPreferences(parsed.preferences, base.preferences),
      readItems:
        parsed.readItems && typeof parsed.readItems === 'object' && !Array.isArray(parsed.readItems)
          ? { ...parsed.readItems }
          : {},
      twitterWatermarkTs:
        typeof parsed.twitterWatermarkTs === 'number' && parsed.twitterWatermarkTs > 0
          ? parsed.twitterWatermarkTs
          : 0,
      unreadOverrides:
        parsed.unreadOverrides &&
        typeof parsed.unreadOverrides === 'object' &&
        !Array.isArray(parsed.unreadOverrides)
          ? { ...parsed.unreadOverrides }
          : {},
    };
  } catch {
    return null;
  }
}

function readLegacyWatermark(): number {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = window.localStorage.getItem(LEGACY_TWITTER_WATERMARK_KEY);
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as { lastReadTs?: unknown } | null;
    const ts = Number(parsed?.lastReadTs);
    return Number.isFinite(ts) && ts > 0 ? Math.floor(ts) : 0;
  } catch {
    return 0;
  }
}

function applyPendingOnServerState(serverState: ReadStateData): ReadStateData {
  const readItems: Record<string, number> = { ...serverState.readItems };
  const unreadOverrides: Record<string, number> = { ...serverState.unreadOverrides };
  const effectiveWatermarkTs = Math.max(serverState.twitterWatermarkTs, pendingMigrateWatermarkTs);

  // Overlay only active unsent mutations made in this tab so server deletions (mark-unread
  // or 97-day pruning from another browser) are never resurrected by stale localStorage cache.
  const nowMs = Date.now();
  for (const k of pendingMarkRead) {
    readItems[k] = nowMs;
    delete unreadOverrides[k];
  }
  for (const k of pendingMarkUnread) {
    delete readItems[k];
    if (effectiveWatermarkTs > 0 && k.startsWith('tw:')) {
      unreadOverrides[k] = nowMs;
    }
  }

  const preferences = pendingPrefs
    ? sanitizeReadingPreferences(pendingPrefs, serverState.preferences)
    : serverState.preferences;

  return {
    version: 1,
    updatedAt: serverState.updatedAt,
    preferences,
    readItems,
    twitterWatermarkTs: effectiveWatermarkTs,
    unreadOverrides,
  };
}

function buildPendingPayload(): ReadStateSyncDelta | null {
  const payload: ReadStateSyncDelta = {};
  let hasChanges = false;
  if (pendingPrefs && Object.keys(pendingPrefs).length > 0) {
    payload.preferences = { ...pendingPrefs };
    hasChanges = true;
  }
  if (pendingMarkRead.size > 0) {
    payload.markRead = Array.from(pendingMarkRead).slice(0, MAX_BATCH_KEYS);
    hasChanges = true;
  }
  if (pendingMarkUnread.size > 0) {
    payload.markUnread = Array.from(pendingMarkUnread).slice(0, MAX_BATCH_KEYS);
    hasChanges = true;
  }
  if (pendingMigrateWatermarkTs > 0) {
    payload.migrateWatermarkTs = pendingMigrateWatermarkTs;
    hasChanges = true;
  }
  return hasChanges ? payload : null;
}

function queueLocalStateForBootstrap(localState: ReadStateData): void {
  for (const rawKey of Object.keys(localState.readItems)) {
    const key = sanitizeReadKey(rawKey);
    if (key && !pendingMarkUnread.has(key)) {
      pendingMarkRead.add(key);
    }
  }
  for (const rawKey of Object.keys(localState.unreadOverrides)) {
    const key = sanitizeReadKey(rawKey);
    if (key && !pendingMarkRead.has(key)) {
      pendingMarkUnread.add(key);
    }
  }
  if (localState.twitterWatermarkTs > pendingMigrateWatermarkTs) {
    pendingMigrateWatermarkTs = localState.twitterWatermarkTs;
  }
  const diffPrefs: Partial<ReadingPreferences> = {};
  for (const k of Object.keys(DEFAULT_READING_PREFERENCES) as Array<keyof ReadingPreferences>) {
    if (
      localState.preferences[k] !== DEFAULT_READING_PREFERENCES[k] &&
      pendingPrefs?.[k] === undefined
    ) {
      diffPrefs[k] = localState.preferences[k];
    }
  }
  if (Object.keys(diffPrefs).length > 0) {
    pendingPrefs = { ...diffPrefs, ...(pendingPrefs || {}) };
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

  // The write returns a full snapshot. A pending initial read may predate this change.
  initialRead?.abort();
  const sentPrefs = payload.preferences;
  const sentRead = payload.markRead || [];
  const sentUnread = payload.markUnread || [];
  const sentWatermark = payload.migrateWatermarkTs || 0;

  pendingPrefs = null;
  for (const k of sentRead) pendingMarkRead.delete(k);
  for (const k of sentUnread) pendingMarkUnread.delete(k);
  if (sentWatermark > 0 && pendingMigrateWatermarkTs === sentWatermark) {
    pendingMigrateWatermarkTs = 0;
  }

  flushing = true;
  try {
    const res = await fetch('/api/read-state', {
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
        retentionDays?: number;
        state?: ReadStateData;
      };
      if (json.ok && json.state) {
        const merged = applyPendingOnServerState(json.state);
        const retentionDays =
          typeof json.retentionDays === 'number' && Number.isFinite(json.retentionDays) && json.retentionDays > 0
            ? Math.floor(json.retentionDays)
            : snapshot.retentionDays;
        snapshot = {
          state: merged,
          hydrated: true,
          persisted: Boolean(json.persisted),
          retentionDays,
        };
        writeLocalCache(merged);
        emit();
      }
    } else if (res.status === 401 || res.status === 403) {
      // Anonymous reader on token-protected instance: stay seamlessly in localStorage mode
      if (snapshot.persisted) {
        snapshot = { ...snapshot, persisted: false };
        emit();
      }
    } else {
      // Transient server error: re-queue unsent changes
      if (sentPrefs) pendingPrefs = { ...sentPrefs, ...(pendingPrefs || {}) };
      for (const k of sentRead) {
        if (!pendingMarkUnread.has(k)) pendingMarkRead.add(k);
      }
      for (const k of sentUnread) {
        if (!pendingMarkRead.has(k)) pendingMarkUnread.add(k);
      }
      if (sentWatermark > pendingMigrateWatermarkTs) {
        pendingMigrateWatermarkTs = sentWatermark;
      }
    }
  } catch {
    if (sentPrefs) pendingPrefs = { ...sentPrefs, ...(pendingPrefs || {}) };
    for (const k of sentRead) {
      if (!pendingMarkUnread.has(k)) pendingMarkRead.add(k);
    }
    for (const k of sentUnread) {
      if (!pendingMarkRead.has(k)) pendingMarkUnread.add(k);
    }
    if (sentWatermark > pendingMigrateWatermarkTs) {
      pendingMigrateWatermarkTs = sentWatermark;
    }
  } finally {
    flushing = false;
    if (!useKeepalive && buildPendingPayload()) {
      scheduleSync();
    }
  }
}

function scheduleSync(): void {
  if (typeof window === 'undefined') return;
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    void flushPendingSync(false);
  }, SYNC_DEBOUNCE_MS);
}

function ensureInitialized(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  // 1. Immediate hydration from localStorage (0ms) + one-time legacy watermark migration
  const local = readLocalCache() || createDefaultReadState();
  const legacyWatermark = readLegacyWatermark();
  if (legacyWatermark > local.twitterWatermarkTs) {
    local.twitterWatermarkTs = legacyWatermark;
    pendingMigrateWatermarkTs = legacyWatermark;
  }
  snapshot = {
    state: local,
    hydrated: true,
    persisted: false,
    retentionDays: snapshot.retentionDays,
  };
  writeLocalCache(local);
  emit();

  // 2. Fetch cross-browser state from data/read-state.json
  const controller = new AbortController();
  initialRead = controller;
  void (async () => {
    try {
      const res = await fetch('/api/read-state', {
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
        retentionDays?: number;
        state?: ReadStateData;
      };
      if (controller.signal.aborted || !json.ok || !json.state) return;

      const serverPersisted = Boolean(json.persisted);
      const serverInitialized = json.initialized !== false;
      const retentionDays =
        typeof json.retentionDays === 'number' && Number.isFinite(json.retentionDays) && json.retentionDays > 0
          ? Math.floor(json.retentionDays)
          : snapshot.retentionDays;

      let merged: ReadStateData;
      if (serverPersisted && !serverInitialized) {
        // Disk read-state.json does not exist yet: keep localStorage read markers intact
        // and bootstrap them to disk instead of wiping local progress with an empty state.
        queueLocalStateForBootstrap(snapshot.state);
        merged = snapshot.state;
      } else {
        merged = serverPersisted ? applyPendingOnServerState(json.state) : snapshot.state;
      }

      snapshot = {
        state: merged,
        hydrated: true,
        persisted: serverPersisted,
        retentionDays,
      };
      writeLocalCache(merged);
      emit();

      if (serverPersisted && buildPendingPayload()) {
        scheduleSync();
      }
    } catch {
      // Keep localStorage cache silently
    } finally {
      initialRead = undefined;
    }
  })();

  // 3. Flush pending deltas on tab hide / unload so scrolled items are never lost
  const flushOnLeave = () => {
    if (buildPendingPayload()) {
      void flushPendingSync(true);
    }
  };
  window.addEventListener('pagehide', flushOnLeave);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushOnLeave();
  });

  // 4. Cross-tab sync on the same browser
  window.addEventListener('storage', (ev) => {
    if (ev.key !== READ_STATE_STORAGE_KEY || !ev.newValue) return;
    const remote = readLocalCache();
    if (!remote) return;
    snapshot = {
      ...snapshot,
      state: remote,
      hydrated: true,
    };
    emit();
  });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): ClientReadStoreSnapshot {
  return snapshot;
}

function getServerSnapshot(): ClientReadStoreSnapshot {
  return SERVER_SNAPSHOT;
}

export function markItemsRead(rawKeys: readonly string[]): number {
  ensureInitialized();
  const keys = rawKeys.map(sanitizeReadKey).filter(Boolean);
  if (keys.length === 0) return 0;

  const nowMs = Date.now();
  let changed = 0;
  let nextReadItems: Record<string, number> | null = null;
  let nextOverrides: Record<string, number> | null = null;

  for (const key of keys) {
    const alreadyRead = Object.prototype.hasOwnProperty.call(snapshot.state.readItems, key);
    const hasOverride = Object.prototype.hasOwnProperty.call(snapshot.state.unreadOverrides, key);
    if (!alreadyRead || hasOverride) {
      if (!nextReadItems) nextReadItems = { ...snapshot.state.readItems };
      nextReadItems[key] = nowMs;
      if (hasOverride) {
        if (!nextOverrides) nextOverrides = { ...snapshot.state.unreadOverrides };
        delete nextOverrides[key];
      }
      pendingMarkRead.add(key);
      pendingMarkUnread.delete(key);
      changed += 1;
    }
  }

  if (changed === 0 || !nextReadItems) return 0;

  const nextState: ReadStateData = {
    ...snapshot.state,
    updatedAt: new Date(nowMs).toISOString(),
    readItems: nextReadItems,
    unreadOverrides: nextOverrides ?? snapshot.state.unreadOverrides,
  };
  snapshot = { ...snapshot, state: nextState };
  writeLocalCache(nextState);
  emit();
  scheduleSync();
  return changed;
}

export function markItemsUnread(rawKeys: readonly string[]): number {
  ensureInitialized();
  const keys = rawKeys.map(sanitizeReadKey).filter(Boolean);
  if (keys.length === 0) return 0;

  const nowMs = Date.now();
  let changed = 0;
  let nextReadItems: Record<string, number> | null = null;
  let nextOverrides: Record<string, number> | null = null;

  for (const key of keys) {
    const hasRead = Object.prototype.hasOwnProperty.call(snapshot.state.readItems, key);
    const needsOverride = snapshot.state.twitterWatermarkTs > 0 && key.startsWith('tw:');
    const hasOverride = Object.prototype.hasOwnProperty.call(snapshot.state.unreadOverrides, key);
    if (hasRead || (needsOverride && !hasOverride)) {
      if (hasRead) {
        if (!nextReadItems) nextReadItems = { ...snapshot.state.readItems };
        delete nextReadItems[key];
      }
      if (needsOverride && !hasOverride) {
        if (!nextOverrides) nextOverrides = { ...snapshot.state.unreadOverrides };
        nextOverrides[key] = nowMs;
      }
      pendingMarkUnread.add(key);
      pendingMarkRead.delete(key);
      changed += 1;
    }
  }

  if (changed === 0) return 0;

  const nextState: ReadStateData = {
    ...snapshot.state,
    updatedAt: new Date(nowMs).toISOString(),
    readItems: nextReadItems ?? snapshot.state.readItems,
    unreadOverrides: nextOverrides ?? snapshot.state.unreadOverrides,
  };
  snapshot = { ...snapshot, state: nextState };
  writeLocalCache(nextState);
  emit();
  scheduleSync();
  return changed;
}

export function updateReadingPreferences(patch: Partial<ReadingPreferences>): void {
  ensureInitialized();
  const nextPrefs = sanitizeReadingPreferences(patch, snapshot.state.preferences);
  const changed = (Object.keys(nextPrefs) as Array<keyof ReadingPreferences>).some(
    (k) => nextPrefs[k] !== snapshot.state.preferences[k]
  );
  if (!changed) return;

  const nextState: ReadStateData = {
    ...snapshot.state,
    updatedAt: new Date().toISOString(),
    preferences: nextPrefs,
  };
  snapshot = { ...snapshot, state: nextState };
  pendingPrefs = { ...(pendingPrefs || {}), ...patch };
  writeLocalCache(nextState);
  emit();
  scheduleSync();
}

export function useReadState() {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  useEffect(() => {
    ensureInitialized();
  }, []);

  const isRead = useCallback(
    (key: string, itemTimestampMs?: number) => isItemReadInState(snap.state, key, itemTimestampMs),
    [snap.state]
  );

  const toggleRead = useCallback(
    (keys: readonly string[], currentlyRead: boolean) => {
      if (currentlyRead) {
        markItemsUnread(keys);
      } else {
        markItemsRead(keys);
      }
    },
    []
  );

  return {
    state: snap.state,
    preferences: snap.state.preferences,
    hydrated: snap.hydrated,
    persisted: snap.persisted,
    retentionDays: snap.retentionDays,
    isRead,
    markRead: markItemsRead,
    markUnread: markItemsUnread,
    toggleRead,
    updatePreferences: updateReadingPreferences,
  };
}

/**
 * Keeps items marked read *during this view session* visible (softly dimmed) while `onlyUnread`
 * is active, preventing jarring DOM jumps during scroll-to-mark-read. Switching view scope,
 * toggling `onlyUnread`, or clicking "隐藏刚读完" flushes them cleanly.
 */
export function useSessionReadKeepAlive(scopeKey: string, onlyUnread: boolean) {
  const [sessionReadKeys, setSessionReadKeys] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    setSessionReadKeys(new Set());
  }, [scopeKey, onlyUnread]);

  const pinReadKeys = useCallback(
    (keys: readonly string[]) => {
      if (!onlyUnread || keys.length === 0) return;
      setSessionReadKeys((prev) => {
        let added = false;
        for (const k of keys) {
          if (k && !prev.has(k)) {
            added = true;
            break;
          }
        }
        if (!added) return prev;
        const next = new Set(prev);
        for (const k of keys) {
          if (k) next.add(k);
        }
        return next;
      });
    },
    [onlyUnread]
  );

  const unpinReadKeys = useCallback((keys: readonly string[]) => {
    if (keys.length === 0) return;
    setSessionReadKeys((prev) => {
      if (prev.size === 0) return prev;
      let removed = false;
      for (const k of keys) {
        if (prev.has(k)) {
          removed = true;
          break;
        }
      }
      if (!removed) return prev;
      const next = new Set(prev);
      for (const k of keys) next.delete(k);
      return next;
    });
  }, []);

  const clearSessionPins = useCallback(() => {
    setSessionReadKeys(new Set());
  }, []);

  return {
    sessionReadKeys,
    sessionReadCount: sessionReadKeys.size,
    pinReadKeys,
    unpinReadKeys,
    clearSessionPins,
  };
}

function parseDataReadKeys(el: Element): string[] {
  const raw = el.getAttribute('data-read-keys');
  if (!raw) return [];
  return raw
    .split('\u001f')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function encodeReadKeysAttr(keys: readonly string[]): string {
  return keys.filter(Boolean).join('\u001f');
}

/**
 * Shared Folo-style auto-mark-read controller for any scrollable list container.
 * Observes elements carrying `data-read-keys` (with `data-read-unread="1"` for unread items):
 * - `markReadOnScroll`: marks read once an item enters the viewport and scrolls out above the top edge.
 * - `markReadOnView`: marks read shortly after an item enters the viewport.
 * - `markReadOnHover`: returns lightweight hover props with anti-accidental dwell delay.
 */
export function useAutoMarkRead({
  containerRef,
  markReadOnScroll,
  markReadOnView,
  markReadOnHover,
  onMarkRead,
  watchSignature,
}: {
  containerRef: RefObject<HTMLElement | null>;
  markReadOnScroll: boolean;
  markReadOnView: boolean;
  markReadOnHover: boolean;
  onMarkRead: (keys: readonly string[]) => void;
  watchSignature: string | number;
}) {
  const onMarkReadRef = useRef(onMarkRead);
  onMarkReadRef.current = onMarkRead;

  useEffect(() => {
    const root = containerRef.current;
    if (!root || (!markReadOnScroll && !markReadOnView)) return;
    if (typeof IntersectionObserver === 'undefined') return;

    const enteredAt = new WeakMap<Element, number>();
    const viewTimers = new Map<Element, ReturnType<typeof setTimeout>>();

    const observer = new IntersectionObserver(
      (entries) => {
        const now = Date.now();
        const scrollReadyKeys: string[] = [];

        for (const entry of entries) {
          const el = entry.target;
          if (el.getAttribute('data-read-unread') !== '1') {
            const t = viewTimers.get(el);
            if (t) {
              clearTimeout(t);
              viewTimers.delete(el);
            }
            continue;
          }

          if (entry.isIntersecting) {
            if (!enteredAt.has(el)) {
              enteredAt.set(el, now);
            }
            if (markReadOnView && !viewTimers.has(el)) {
              const keys = parseDataReadKeys(el);
              if (keys.length > 0) {
                const timer = setTimeout(() => {
                  viewTimers.delete(el);
                  if (el.getAttribute('data-read-unread') === '1') {
                    onMarkReadRef.current(keys);
                  }
                }, VIEW_DWELL_MS);
                viewTimers.set(el, timer);
              }
            }
          } else {
            const t = viewTimers.get(el);
            if (t) {
              clearTimeout(t);
              viewTimers.delete(el);
            }
            if (markReadOnScroll) {
              const firstSeen = enteredAt.get(el);
              // Only mark read when scrolling DOWN past the card (card leaves above top edge)
              if (
                firstSeen !== undefined &&
                now - firstSeen >= SCROLL_DWELL_MS &&
                entry.boundingClientRect.top < 0 &&
                entry.boundingClientRect.bottom <= 96
              ) {
                enteredAt.delete(el);
                const keys = parseDataReadKeys(el);
                if (keys.length > 0) {
                  scrollReadyKeys.push(...keys);
                }
              }
            }
          }
        }

        if (scrollReadyKeys.length > 0) {
          onMarkReadRef.current(scrollReadyKeys);
        }
      },
      {
        threshold: [0, 0.2],
        rootMargin: '-48px 0px 0px 0px',
      }
    );

    const observed = new Set<Element>();
    const syncTargets = () => {
      const nodes = root.querySelectorAll('[data-read-keys][data-read-unread="1"]');
      const current = new Set<Element>();
      nodes.forEach((node) => {
        current.add(node);
        if (!observed.has(node)) {
          observed.add(node);
          observer.observe(node);
        }
      });
      for (const prev of Array.from(observed)) {
        if (!current.has(prev)) {
          observer.unobserve(prev);
          observed.delete(prev);
          const t = viewTimers.get(prev);
          if (t) {
            clearTimeout(t);
            viewTimers.delete(prev);
          }
        }
      }
    };

    syncTargets();
    const mutationObserver =
      typeof MutationObserver !== 'undefined'
        ? new MutationObserver(() => syncTargets())
        : null;
    mutationObserver?.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-read-unread', 'data-read-keys'],
    });

    return () => {
      mutationObserver?.disconnect();
      observer.disconnect();
      for (const t of viewTimers.values()) clearTimeout(t);
      viewTimers.clear();
    };
  }, [containerRef, markReadOnScroll, markReadOnView, watchSignature]);

  // Hover-to-mark-read with anti-accidental dwell delay
  const hoverTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  useEffect(() => {
    const timers = hoverTimersRef.current;
    return () => {
      for (const t of timers.values()) clearTimeout(t);
      timers.clear();
    };
  }, []);

  const getHoverProps = useCallback(
    (keys: readonly string[], isUnread: boolean) => {
      if (!markReadOnHover || !isUnread || keys.length === 0) return {};
      const id = keys[0];
      return {
        onMouseEnter: () => {
          const existing = hoverTimersRef.current.get(id);
          if (existing) clearTimeout(existing);
          const timer = setTimeout(() => {
            hoverTimersRef.current.delete(id);
            onMarkReadRef.current(keys);
          }, HOVER_DWELL_MS);
          hoverTimersRef.current.set(id, timer);
        },
        onMouseLeave: () => {
          const existing = hoverTimersRef.current.get(id);
          if (existing) {
            clearTimeout(existing);
            hoverTimersRef.current.delete(id);
          }
        },
      };
    },
    [markReadOnHover]
  );

  return useMemo(() => ({ getHoverProps }), [getHoverProps]);
}
