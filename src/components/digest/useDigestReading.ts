'use client';

import { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  useAutoMarkRead,
  useReadState,
  type useSessionReadKeepAlive,
} from '@/lib/read-state/client';

export interface DigestReadingBridge {
  sessionReadKeys: ReturnType<typeof useSessionReadKeepAlive>['sessionReadKeys'];
  pinReadKeys: ReturnType<typeof useSessionReadKeepAlive>['pinReadKeys'];
  unpinReadKeys: ReturnType<typeof useSessionReadKeepAlive>['unpinReadKeys'];
  onSyncVisibleUnreadKeys: (keys: string[]) => void;
}

/**
 * Shared hook connecting any 01 Frontier channel view to the unified cross-browser
 * reading state (`data/read-state.json`), Folo-style auto-mark-read observers, and
 * anti-jump `onlyUnread` filtering.
 */
export function useDigestViewReading<T>({
  items,
  getKey,
  bridge,
  watchKey,
}: {
  items: readonly T[];
  getKey: (item: T) => string;
  bridge?: DigestReadingBridge;
  watchKey: string;
}) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const { preferences, isRead, markRead, markUnread } = useReadState();
  const onlyUnread = preferences.onlyUnread;

  const markKeysRead = useCallback(
    (keys: readonly string[]) => {
      const changed = markRead(keys);
      if (changed > 0) bridge?.pinReadKeys(keys);
    },
    [markRead, bridge]
  );

  const toggleKeyRead = useCallback(
    (key: string, currentlyRead: boolean) => {
      if (currentlyRead) {
        markUnread([key]);
        bridge?.unpinReadKeys([key]);
      } else {
        markKeysRead([key]);
      }
    },
    [markUnread, bridge, markKeysRead]
  );

  const unreadKeys = useMemo(() => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const item of items) {
      const k = getKey(item);
      if (k && !seen.has(k) && !isRead(k)) {
        seen.add(k);
        out.push(k);
      }
    }
    return out;
  }, [items, getKey, isRead]);

  const unreadKeysSig = useMemo(() => unreadKeys.join('\u001f'), [unreadKeys]);
  const onSyncRef = useRef(bridge?.onSyncVisibleUnreadKeys);
  onSyncRef.current = bridge?.onSyncVisibleUnreadKeys;

  useEffect(() => {
    onSyncRef.current?.(unreadKeys);
  }, [unreadKeysSig, unreadKeys]);

  const displayItems = useMemo(() => {
    if (!onlyUnread) return items;
    const pinned = bridge?.sessionReadKeys;
    return items.filter((item) => {
      const k = getKey(item);
      return !isRead(k) || Boolean(pinned?.has(k));
    });
  }, [items, onlyUnread, bridge?.sessionReadKeys, getKey, isRead]);

  const { getHoverProps } = useAutoMarkRead({
    containerRef: listRef,
    markReadOnScroll: preferences.markReadOnScroll,
    markReadOnView: preferences.markReadOnView,
    markReadOnHover: preferences.markReadOnHover,
    onMarkRead: markKeysRead,
    watchSignature: `${watchKey}:${displayItems.length}`,
  });

  return {
    listRef,
    preferences,
    onlyUnread,
    isRead,
    unreadCount: unreadKeys.length,
    displayItems,
    markKeysRead,
    toggleKeyRead,
    getHoverProps,
  };
}
