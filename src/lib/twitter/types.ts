export type TwitterSourceEngine =
  | 'x-api-v2'
  | 'x-ssr-direct'
  | 'jina-fxtwitter'
  | 'jina-syndication-cdn'
  | 'jina-html'
  | 'twitter-syndication';

export type TwitterAccountSyncStatus = 'idle' | 'ok' | 'partial' | 'error';

/**
 * - `'recent'` (default, also accepts legacy `'today'`): syncs today + full previous day
 *   (`[yesterday, today]` in Beijing time) so yesterday's timeline is always backfilled completely.
 * - `'window'`: backfills the full retained natural-month window (default 3 natural months ≈ 90 days).
 */
export type TwitterSyncDateScope = 'recent' | 'today' | 'window';

export interface TwitterMonthSummary {
  /** Beijing calendar month YYYY-MM */
  month: string;
  /** Full Chinese label e.g. 2026年11月 */
  label: string;
  /** Short Chinese label e.g. 11月 */
  shortLabel: string;
  isCurrentMonth: boolean;
  tweetCount: number;
  accountCount: number;
}

export interface TwitterDayBucket {
  /** Beijing calendar date YYYY-MM-DD */
  day: string;
  /** Chinese weekday e.g. 周一..周日 */
  weekday: string;
  /** Display label e.g. 今天 / 昨天 / MM-DD */
  label: string;
  /** MM-DD */
  shortDate: string;
  /** Calendar day of month 1..31 */
  dayOfMonth: number;
  isToday: boolean;
  isFuture: boolean;
  isLastWeekSameDay: boolean;
  tweetCount: number;
  accountCount: number;
}

export interface TwitterWindowMeta {
  todayDay: string;
  minDay: string;
  /** Active Beijing date YYYY-MM-DD, YYYY-MM (whole month), or 'all' (all retained months) */
  activeDay: string;
  /** Active Beijing calendar month YYYY-MM displayed in the monthly calendar */
  activeMonth: string;
  /** Current Beijing calendar month YYYY-MM */
  currentMonth: string;
  /** Number of natural calendar months retained (default 3 = current + previous 2 months ≈ 90 days) */
  retentionMonths: number;
  /** Next month 1st day YYYY-MM-DD when the oldest retained month will expire */
  nextPruneDay: string;
  /** Retained natural months ordered oldest -> newest (e.g. [prevMonth, currentMonth]) */
  months: TwitterMonthSummary[];
  /** Number of retained days from minDay through todayDay (kept for backwards compatibility) */
  retentionDays: number;
  /** Full calendar days of `activeMonth` (1st..last day; future days have `isFuture: true`) */
  days: TwitterDayBucket[];
  /** Latest 8 days `[today - 7d .. today]` for the compact 7-day quick strip (even across month boundaries) */
  recentDays: TwitterDayBucket[];
}

export interface TwitterMediaItem {
  type: 'photo' | 'video' | 'gif';
  url: string;
  thumbnailUrl?: string;
  width?: number;
  height?: number;
  durationSec?: number;
  altText?: string;
}

export interface TwitterQuotedTweet {
  id: string;
  url: string;
  authorHandle: string;
  authorName: string;
  authorAvatar?: string;
  text: string;
  createdAt: string;
  media?: TwitterMediaItem[];
}

export interface TwitterExternalLink {
  url: string;
  display: string;
}

export interface TwitterArticleCard {
  title: string;
  previewText?: string;
  coverUrl?: string;
  url?: string;
}

export interface TwitterTweetItem {
  /** Tweet snowflake ID */
  id: string;
  /** Canonical lowercase handle of the tracked account whose timeline contains this post */
  accountHandle: string;
  /** Actual author screen_name (preserves casing) */
  authorHandle: string;
  authorName: string;
  authorAvatar?: string;
  authorVerified?: boolean;
  url: string;
  text: string;
  /** ISO-8601 UTC timestamp */
  createdAt: string;
  /** Unix timestamp in milliseconds */
  createdTimestamp: number;
  /** Conversation root tweet ID for grouping multi-post threads */
  conversationId?: string;
  isPinned?: boolean;
  isRepost?: boolean;
  repostedByHandle?: string;
  isReply?: boolean;
  replyingTo?: string;
  isNoteTweet?: boolean;
  lang?: string;
  likes: number;
  retweets: number;
  replies: number;
  quotes?: number;
  bookmarks?: number;
  views?: number;
  media: TwitterMediaItem[];
  quote?: TwitterQuotedTweet;
  article?: TwitterArticleCard;
  externalLinks?: TwitterExternalLink[];
  sourceEngine: TwitterSourceEngine;
  fetchedAt: string;
}

export interface TwitterAccountConfig {
  /** Canonical lowercase key for storage and lookup */
  key: string;
  /** Display screen_name preserving official casing, e.g. DrJimFan */
  handle: string;
  displayName: string;
  note?: string;
  category?: string;
  bio?: string;
  avatarUrl?: string;
  bannerUrl?: string;
  website?: string;
  location?: string;
  followers?: number;
  following?: number;
  tweetsCount?: number;
  verified?: boolean;
  verificationType?: string;
  enabled: boolean;
  addedAt: string;
  pendingInitialSync?: boolean;
  initialSyncRetryAt?: string;
  lastAttemptedAt?: string;
  /** Most recent successful timeline check. */
  lastSyncedAt?: string;
  lastSyncStatus?: TwitterAccountSyncStatus;
  lastSyncStrategy?: string;
  lastError?: string;
  lastNewCount?: number;
  newestTweetAt?: string;
}

export interface TwitterStreamSchedule {
  enabled: boolean;
  /** Auto-sync interval in minutes (60 - 1440) */
  intervalMinutes: number;
  lastAutoRunAt?: string;
  nextAutoRunAt?: string;
}

export interface TwitterSyncLogEntry {
  at: string;
  scope: 'all' | 'single' | 'auto' | 'add';
  targetHandle?: string;
  accountsSynced: number;
  accountsFailed: number;
  newTweets: number;
  totalTweets: number;
  note?: string;
}

export interface TwitterStreamStore {
  version: number;
  accounts: TwitterAccountConfig[];
  /** Keyed by `${accountKey}:${tweetId}` */
  tweetsByKey: Record<string, TwitterTweetItem>;
  schedule: TwitterStreamSchedule;
  lastFullSyncAt?: string;
  syncLog: TwitterSyncLogEntry[];
}

export interface TwitterSyncRuntimeState {
  running: boolean;
  cancelRequested?: boolean;
  scope: 'idle' | 'all' | 'single' | 'auto' | 'add';
  startedAt?: string;
  currentHandle?: string;
  completedCount: number;
  totalCount: number;
  newTweetsSoFar: number;
  todayNewTweetsSoFar?: number;
  yesterdayNewTweetsSoFar?: number;
  lastFinishedAt?: string;
  lastError?: string;
}

export interface TwitterAccountSummary extends TwitterAccountConfig {
  /** Stored tweets within the full retained window (default 3 natural months ≈ 90 days) */
  tweetCount: number;
  /** Stored tweets within the currently displayed calendar month (`window.activeMonth`) */
  monthTweetCount: number;
  /** Stored tweets matching `activeDay` (single day, whole month, or all retained months) */
  dayTweetCount: number;
}

export type TwitterStreamFilter =
  | 'all'
  | 'embodied'
  | 'code_paper'
  | 'links'
  | 'media'
  | 'video'
  | 'article'
  | 'highlights';

export type TwitterStreamSort = 'latest' | 'bookmarks' | 'signal' | 'likes' | 'views';

export interface TwitterFilterCounts {
  all: number;
  embodied: number;
  code_paper: number;
  links: number;
  media: number;
  video: number;
  article: number;
  highlights: number;
}

export interface TwitterSearchHit {
  id: string;
  accountHandle: string;
  authorHandle: string;
  authorName: string;
  day: string;
  createdAt: string;
  createdTimestamp: number;
  url: string;
  snippet: string;
  likes: number;
  bookmarks: number;
  views?: number;
  hasMedia: boolean;
  isEmbodied: boolean;
  hasCodeOrPaper: boolean;
  score: number;
}

export interface TwitterStreamPayload {
  accounts: TwitterAccountSummary[];
  tweets: TwitterTweetItem[];
  nextOffset: number | null;
  window: TwitterWindowMeta;
  filterCounts: TwitterFilterCounts;
  stats: {
    totalAccounts: number;
    enabledAccounts: number;
    connectedAccounts: number;
    failedAccounts: number;
    partialAccounts: number;
    retryableAccounts: number;
    accountsWithTweets: number;
    unsyncedAccounts: number;
    totalTweets: number;
    activeMonthTweets: number;
    totalMatchingTweets: number;
    todayDay: string;
    todayTweets: number;
    todayActiveAccounts: number;
    newestTweetAt?: string;
    lastFullSyncAt?: string;
    dataDir?: string;
    shardedStorage?: boolean;
    hasOfficialApiKey: boolean;
    hasJinaApiKey: boolean;
  };
  schedule: TwitterStreamSchedule;
  syncState: TwitterSyncRuntimeState;
  syncLog: TwitterSyncLogEntry[];
}

export interface AccountSyncResult {
  key: string;
  handle: string;
  ok: boolean;
  status: TwitterAccountSyncStatus;
  strategy: string;
  fetchedCount: number;
  newCount: number;
  newByDay?: Record<string, number>;
  todayNewCount?: number;
  yesterdayNewCount?: number;
  totalStoredCount: number;
  newestTweetAt?: string;
  error?: string;
}
