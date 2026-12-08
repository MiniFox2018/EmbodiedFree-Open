export interface ReadingPreferences {
  /** Only display unread items in timelines (synced with toolbar toggle and persisted). */
  onlyUnread: boolean;
  /** Auto-play videos muted when in viewport / hover preview; when off, requires click. */
  autoPlayVideo: boolean;
  /** Visually dim already-read items so unread items stand out cleanly. */
  dimReadItems: boolean;
  /** Automatically mark an item read once it scrolls past the top of the viewport. */
  markReadOnScroll: boolean;
  /** Automatically mark an item read after hovering on it briefly. */
  markReadOnHover: boolean;
  /** Immediately mark an item read once it enters the viewport. */
  markReadOnView: boolean;
}

export interface ReadStateData {
  version: 1;
  updatedAt: string;
  preferences: ReadingPreferences;
  /** Canonical item key -> read timestamp (epoch ms). */
  readItems: Record<string, number>;
  /** Legacy/bulk Twitter watermark (epoch ms); tweets with createdTimestamp <= watermark are read unless overridden. */
  twitterWatermarkTs: number;
  /** Canonical item keys explicitly marked back to unread even if <= twitterWatermarkTs. */
  unreadOverrides: Record<string, number>;
}

export interface ReadStateSyncDelta {
  preferences?: Partial<ReadingPreferences>;
  markRead?: string[];
  markUnread?: string[];
  migrateWatermarkTs?: number;
}

export const DEFAULT_READING_PREFERENCES: ReadingPreferences = {
  onlyUnread: false,
  autoPlayVideo: false,
  dimReadItems: true,
  markReadOnScroll: false,
  markReadOnHover: false,
  markReadOnView: false,
};

export function createDefaultReadState(nowIso = new Date().toISOString()): ReadStateData {
  return {
    version: 1,
    updatedAt: nowIso,
    preferences: { ...DEFAULT_READING_PREFERENCES },
    readItems: {},
    twitterWatermarkTs: 0,
    unreadOverrides: {},
  };
}

export function sanitizeReadingPreferences(
  raw: unknown,
  base: ReadingPreferences = DEFAULT_READING_PREFERENCES
): ReadingPreferences {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...base };
  }
  const obj = raw as Record<string, unknown>;
  return {
    onlyUnread: typeof obj.onlyUnread === 'boolean' ? obj.onlyUnread : base.onlyUnread,
    autoPlayVideo: typeof obj.autoPlayVideo === 'boolean' ? obj.autoPlayVideo : base.autoPlayVideo,
    dimReadItems: typeof obj.dimReadItems === 'boolean' ? obj.dimReadItems : base.dimReadItems,
    markReadOnScroll:
      typeof obj.markReadOnScroll === 'boolean' ? obj.markReadOnScroll : base.markReadOnScroll,
    markReadOnHover:
      typeof obj.markReadOnHover === 'boolean' ? obj.markReadOnHover : base.markReadOnHover,
    markReadOnView:
      typeof obj.markReadOnView === 'boolean' ? obj.markReadOnView : base.markReadOnView,
  };
}

export function sanitizeReadKey(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.trim().replace(/[\r\n\0]/g, '');
  if (!cleaned || cleaned.length > 240) return '';
  return cleaned;
}

export function isItemReadInState(
  state: Pick<ReadStateData, 'readItems' | 'twitterWatermarkTs' | 'unreadOverrides'>,
  key: string,
  itemTimestampMs?: number
): boolean {
  if (!key) return false;
  if (Object.prototype.hasOwnProperty.call(state.readItems, key)) {
    return true;
  }
  if (Object.prototype.hasOwnProperty.call(state.unreadOverrides, key)) {
    return false;
  }
  if (
    key.startsWith('tw:') &&
    state.twitterWatermarkTs > 0 &&
    typeof itemTimestampMs === 'number' &&
    Number.isFinite(itemTimestampMs) &&
    itemTimestampMs > 0 &&
    itemTimestampMs <= state.twitterWatermarkTs
  ) {
    return true;
  }
  return false;
}
