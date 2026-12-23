import { setTimeout as delay } from 'node:timers/promises';
import { beijingDay, beijingWindowUtcMs, decodeEntities } from '../digest/html-xml';
import { describeNetworkError, fetchUrlBuffer, isMockedGlobalFetch } from '../digest/net-fetch';
import { normalizeTwitterKey } from './defaults';
import {
  appendTwitterSyncLog,
  getTwitterRollingWindow,
  getTwitterRoutineSyncDays,
  getTwitterSyncState,
  initializeTwitterStreamStore,
  isTwitterInitialSyncDue,
  isTwitterSyncCancelRequested,
  mergeAccountTweets,
  mutateTwitterStreamStore,
  resolveTwitterRetentionMonths,
  tweetBeijingDay,
  tweetStorageKey,
  updateTwitterSyncState,
} from './store';
import type {
  AccountSyncResult,
  TwitterAccountConfig,
  TwitterArticleCard,
  TwitterExternalLink,
  TwitterMediaItem,
  TwitterQuotedTweet,
  TwitterSyncDateScope,
  TwitterTweetItem,
} from './types';

const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const TWITTER_EPOCH_MS = BigInt(1288834974657);
const JINA_FREE_INTERVAL_MS = 3200;
const JINA_AUTH_INTERVAL_MS = 250;
const SYNDICATION_COOLDOWN_MS = 15 * 60 * 1000;
const MAX_SYNDICATION_TWEETS_PER_ACCOUNT = 60;
const HYDRATE_CONCURRENCY = 5;
const BATCH_SYNC_CONCURRENCY = 8;
const BATCH_FLUSH_SIZE = 25;
const BATCH_FLUSH_INTERVAL_MS = 4500;
const AUTO_SYNC_COOLDOWN_MS = 20 * 60 * 1000;
const X_DIRECT_SHELL_TRIP_THRESHOLD = 3;
const JINA_FREE_SHELL_TRIP_THRESHOLD = 5;

interface TwitterBatchCircuit {
  xDirectConsecutiveShellHits: number;
  xDirectShellTripped: boolean;
  jinaFreeConsecutiveShellHits: number;
  jinaFreeShellTripped: boolean;
  jinaAuthFailed?: string;
  jinaAbortController: AbortController;
  syndicationRateLimited: boolean;
}

function createBatchCircuit(): TwitterBatchCircuit {
  return {
    xDirectConsecutiveShellHits: 0,
    xDirectShellTripped: false,
    jinaFreeConsecutiveShellHits: 0,
    jinaFreeShellTripped: false,
    jinaAbortController: new AbortController(),
    syndicationRateLimited: false,
  };
}

function abortBatchJinaQueue(circuit?: TwitterBatchCircuit): void {
  if (!circuit) return;
  if (!circuit.jinaAbortController.signal.aborted) {
    circuit.jinaAbortController.abort();
  }
  const now = Date.now();
  if (g.__twitterLastJinaRequestMs && g.__twitterLastJinaRequestMs > now) {
    g.__twitterLastJinaRequestMs = now;
  }
}

/**
 * Detects X.com's logged-out JS shell (`entry-client-logged-out` / `JavaScript is not available`)
 * or rendered unauthenticated login wall (`Title: X` + `Log in or sign up for X` / `onboarding/web?mode=login`)
 * that contains neither Relay SSR JSON nor rendered `<article>` / `/status/<id>` posts.
 */
export function isXLoggedOutJsShell(html: string): boolean {
  if (!html || html.length > 80_000) return false;
  if (html.includes('kind:"Result.Ok"') || html.includes('data-rendered="true"')) return false;
  if (/<article[\s>]/i.test(html) || /\/status\/\d{15,20}\b/.test(html)) return false;
  const hasLoggedOutEntry = /entry-client-logged-out/i.test(html);
  const hasJsUnavailable = /JavaScript is not available/i.test(html);
  const hasMinimalXTitle = /<title>\s*X\s*<\/title>/i.test(html) || /^Title:\s*X\s*$/m.test(html);
  const hasRenderedLoginWall =
    /(?:x|twitter)\.com\/i\/(?:jf\/onboarding\/web\?mode=(?:login|signup)|flow\/login)/i.test(html) ||
    /Log in or sign up for X|Sign in to X|Don[’']t miss what[’']s happening/i.test(html);
  return (
    hasLoggedOutEntry ||
    (hasJsUnavailable && hasMinimalXTitle) ||
    (hasJsUnavailable && /x\.com|twitter\.com|twimg\.com/i.test(html)) ||
    (hasMinimalXTitle && hasRenderedLoginWall)
  );
}

const g = globalThis as unknown as {
  __twitterLastJinaRequestMs?: number;
  __twitterSyndicationCooldownUntil?: number;
};

export interface ExtractedProfilePatch {
  handle?: string;
  displayName?: string;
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
}

export interface DiscoveredTimelinePost {
  authorHandle: string;
  tweetId: string;
  isPinned: boolean;
  isRepost: boolean;
  fallbackText: string;
  createdTimestamp: number;
}

export function snowflakeToTimestampMs(idStr: string): number {
  try {
    const clean = String(idStr || '').trim();
    if (!/^\d{15,20}$/.test(clean)) return 0;
    const ms = Number((BigInt(clean) >> BigInt(22)) + TWITTER_EPOCH_MS);
    if (!Number.isFinite(ms) || ms < 1288834974657 || ms > 4102444800000) return 0;
    return ms;
  } catch {
    return 0;
  }
}

export function computeSyndicationToken(idStr: string): string {
  const num = Number(idStr);
  if (!Number.isFinite(num) || num <= 0) return '4';
  const token = ((num / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '');
  return token || '4';
}

function safeHttpLink(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!/^https?:\/\//i.test(trimmed)) return undefined;
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return undefined;
    return u.toString();
  } catch {
    return undefined;
  }
}

function cleanTweetText(raw: string): string {
  return decodeEntities(String(raw || ''))
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function parseTimestampMs(rawDate: unknown, fallbackId?: string): number {
  if (typeof rawDate === 'number' && Number.isFinite(rawDate)) {
    return rawDate > 1e12 ? rawDate : Math.round(rawDate * 1000);
  }
  if (typeof rawDate === 'string' && rawDate.trim()) {
    const parsed = Date.parse(rawDate.trim());
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  if (fallbackId) {
    const sf = snowflakeToTimestampMs(fallbackId);
    if (sf > 0) return sf;
  }
  return Date.now();
}

/* ============================================================================
 * HTML & Payload Parsers (Pure & Unit-Testable)
 * ============================================================================ */

function stripHtmlToPlain(html: string): string {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(?:p|div|li|h[1-6])>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/window\.__xClientTextFormatters\?\.run\([^)]*\);?/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Extracts chronological timeline post stubs from Jina Reader HTML of `https://x.com/<handle>`.
 */
export function parseJinaProfileHtml(
  html: string,
  expectedHandle: string
): DiscoveredTimelinePost[] {
  const results: DiscoveredTimelinePost[] = [];
  const seenIds = new Set<string>();
  const expectedKey = normalizeTwitterKey(expectedHandle);

  const articles = html.match(/<article[\s\S]*?<\/article>/gi) || [];

  for (let idx = 0; idx < articles.length; idx += 1) {
    const block = articles[idx];
    const linkMatches = [
      ...block.matchAll(
        /href="(?:https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com)?\/([A-Za-z0-9_]{1,20})\/status\/(\d{15,20})(?:[/?#"]|$)/gi
      ),
    ];
    const uniqLinks: Array<{ user: string; id: string }> = [];
    const blockSeen = new Set<string>();
    for (const m of linkMatches) {
      const user = m[1];
      const id = m[2];
      const k = `${user.toLowerCase()}/${id}`;
      if (blockSeen.has(k)) continue;
      blockSeen.add(k);
      uniqLinks.push({ user, id });
    }
    if (uniqLinks.length === 0) continue;

    const primary = uniqLinks[0];
    if (seenIds.has(primary.id)) continue;
    seenIds.add(primary.id);

    const headSnippet = stripHtmlToPlain(block.slice(0, 1200));
    const isPinned = idx === 0 && /\bPinned\b/i.test(headSnippet.slice(0, 140));
    const isRepost =
      primary.user.toLowerCase() !== expectedKey ||
      /\breposted\b/i.test(headSnippet.slice(0, 140));

    const plainAll = stripHtmlToPlain(block);
    // Trim leading author header noise for fallback text
    const fallbackText = plainAll
      .replace(/^Pinned\s+/i, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 800);

    results.push({
      authorHandle: primary.user,
      tweetId: primary.id,
      isPinned,
      isRepost,
      fallbackText,
      createdTimestamp: snowflakeToTimestampMs(primary.id) || Date.now(),
    });
  }

  // Fallback sweep if X HTML layout ever omits <article> wrappers
  if (results.length === 0) {
    const allOwnMatches = [
      ...html.matchAll(
        /(?:https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com)?\/([A-Za-z0-9_]{1,20})\/status\/(\d{15,20})\b/gi
      ),
    ];
    for (const m of allOwnMatches) {
      const user = m[1];
      const id = m[2];
      if (user.toLowerCase() !== expectedKey || seenIds.has(id)) continue;
      seenIds.add(id);
      results.push({
        authorHandle: user,
        tweetId: id,
        isPinned: false,
        isRepost: false,
        fallbackText: '',
        createdTimestamp: snowflakeToTimestampMs(id) || Date.now(),
      });
      if (results.length >= 30) break;
    }
  }

  return results;
}

const JINA_MD_TIMESTAMP_LABEL_RE =
  /^(?:\d+\s*[smhd]|just now|now|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\s+\d{1,2}(?:,\s*\d{4})?|\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d+\s*(?:秒|分钟|小时|天)前?|\d{1,2}月\d{1,2}日)$/i;

function cleanJinaMarkdownSnippet(raw: string): string {
  return decodeEntities(
    raw
      .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\s+/g, ' ')
  )
    .trim()
    .slice(0, 800);
}

/**
 * Extracts chronological timeline post stubs from Jina Reader Markdown of `https://x.com/<handle>`
 * (works with both `X-Target-Selector: article` and plain Markdown fallback, ignoring empty-label
 * quoted-tweet links `[](...)` and media sub-links `/photo/1`, `/video/1`).
 */
export function parseJinaProfileMarkdown(
  markdown: string,
  expectedHandle: string
): DiscoveredTimelinePost[] {
  const results: DiscoveredTimelinePost[] = [];
  const seenIds = new Set<string>();
  const expectedKey = normalizeTwitterKey(expectedHandle);

  const linkRe =
    /\[([^\]\n]{0,40})\]\(https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]{1,20})\/status\/(\d{15,20})(?:[?#][^)\s]*)?\)/gi;

  const primaryMatches: Array<{
    index: number;
    endIndex: number;
    label: string;
    user: string;
    id: string;
  }> = [];

  for (const m of markdown.matchAll(linkRe)) {
    const label = (m[1] || '').trim();
    if (!label || !JINA_MD_TIMESTAMP_LABEL_RE.test(label)) continue;
    const idx = m.index ?? 0;
    primaryMatches.push({
      index: idx,
      endIndex: idx + m[0].length,
      label,
      user: m[2],
      id: m[3],
    });
  }

  for (let idx = 0; idx < primaryMatches.length; idx += 1) {
    const cur = primaryMatches[idx];
    if (seenIds.has(cur.id)) continue;
    seenIds.add(cur.id);

    const prevEnd = idx > 0 ? primaryMatches[idx - 1].endIndex : 0;
    const beforeStart = Math.max(prevEnd, cur.index - 280);
    const before = markdown.slice(beforeStart, cur.index);

    const nextStart =
      idx + 1 < primaryMatches.length
        ? Math.max(cur.endIndex, primaryMatches[idx + 1].index - 220)
        : Math.min(markdown.length, cur.endIndex + 1000);
    const bodyChunk = markdown.slice(cur.endIndex, nextStart);

    const isPinned = idx === 0 && /(?:^|\n)\s*(?:\*\s+)?Pinned\b/i.test(before);
    const isRepost =
      cur.user.toLowerCase() !== expectedKey || /\breposted\b/i.test(before);

    results.push({
      authorHandle: cur.user,
      tweetId: cur.id,
      isPinned,
      isRepost,
      fallbackText: cleanJinaMarkdownSnippet(bodyChunk),
      createdTimestamp: snowflakeToTimestampMs(cur.id) || Date.now(),
    });
  }

  // Fallback sweep if X changes timestamp wording so own-account status URLs are still captured
  if (results.length === 0) {
    const ownRe =
      /https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]{1,20})\/status\/(\d{15,20})(?:[/?#)\s]|$)/gi;
    for (const m of markdown.matchAll(ownRe)) {
      const user = m[1];
      const id = m[2];
      if (user.toLowerCase() !== expectedKey || seenIds.has(id)) continue;
      seenIds.add(id);
      results.push({
        authorHandle: user,
        tweetId: id,
        isPinned: false,
        isRepost: false,
        fallbackText: '',
        createdTimestamp: snowflakeToTimestampMs(id) || Date.now(),
      });
      if (results.length >= 30) break;
    }
  }

  return results;
}

function extractFxMedia(rawMedia: unknown): TwitterMediaItem[] {
  if (!rawMedia || typeof rawMedia !== 'object') return [];
  const mediaObj = rawMedia as Record<string, unknown>;
  const list = Array.isArray(mediaObj.all)
    ? mediaObj.all
    : [
        ...(Array.isArray(mediaObj.photos) ? mediaObj.photos : []),
        ...(Array.isArray(mediaObj.videos) ? mediaObj.videos : []),
      ];

  const items: TwitterMediaItem[] = [];
  const seen = new Set<string>();

  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const rawType = String(rec.type || '').toLowerCase();
    const isVideo = rawType === 'video' || rawType === 'gif' || rawType === 'animated_gif';

    let url = safeHttpLink(rec.url);
    if (isVideo && Array.isArray(rec.variants)) {
      const mp4Variants = (rec.variants as Array<Record<string, unknown>>)
        .filter((v) => String(v?.content_type || '').includes('mp4') && safeHttpLink(v?.url))
        .sort((a, b) => (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0));
      // Pick crisp 720p/1080p MP4 (prefer highest <= 3Mbps if multiple, else best)
      const balanced =
        mp4Variants.find((v) => (Number(v.bitrate) || 0) <= 3_000_000 && (Number(v.bitrate) || 0) >= 600_000) ||
        mp4Variants[0];
      if (balanced?.url) url = safeHttpLink(balanced.url) || url;
    }
    const thumb = safeHttpLink(rec.thumbnail_url);
    const key = url || thumb;
    if (!key || seen.has(key)) continue;
    seen.add(key);

    items.push({
      type: rawType === 'gif' || rawType === 'animated_gif' ? 'gif' : isVideo ? 'video' : 'photo',
      url: url || thumb!,
      thumbnailUrl: thumb,
      width: Number.isFinite(Number(rec.width)) ? Number(rec.width) : undefined,
      height: Number.isFinite(Number(rec.height)) ? Number(rec.height) : undefined,
      durationSec: Number.isFinite(Number(rec.duration)) ? Number(rec.duration) : undefined,
      altText: typeof rec.altText === 'string' && rec.altText.trim() ? rec.altText.trim() : undefined,
    });
  }

  return items;
}

export function normalizeFxTwitterProfile(rawUser: unknown): ExtractedProfilePatch | null {
  if (!rawUser || typeof rawUser !== 'object') return null;
  const u = rawUser as Record<string, unknown>;
  const handle = typeof u.screen_name === 'string' ? u.screen_name.trim() : '';
  if (!handle) return null;

  const websiteObj = u.website && typeof u.website === 'object' ? (u.website as Record<string, unknown>) : null;
  const verificationObj =
    u.verification && typeof u.verification === 'object' ? (u.verification as Record<string, unknown>) : null;

  return {
    handle,
    displayName: typeof u.name === 'string' && u.name.trim() ? u.name.trim() : handle,
    bio: typeof u.description === 'string' ? u.description.trim() : undefined,
    avatarUrl: safeHttpLink(u.avatar_url),
    bannerUrl: safeHttpLink(u.banner_url),
    website: safeHttpLink(websiteObj?.url) || safeHttpLink(u.website),
    location: typeof u.location === 'string' && u.location.trim() ? u.location.trim() : undefined,
    followers: Number.isFinite(Number(u.followers)) ? Number(u.followers) : undefined,
    following: Number.isFinite(Number(u.following)) ? Number(u.following) : undefined,
    tweetsCount: Number.isFinite(Number(u.tweets)) ? Number(u.tweets) : undefined,
    verified: Boolean(verificationObj?.verified ?? u.verified),
    verificationType:
      typeof verificationObj?.type === 'string' && verificationObj.type ? verificationObj.type : undefined,
  };
}

export function normalizeFxTwitterTweet(
  rawPayload: unknown,
  accountKey: string,
  meta?: { isPinned?: boolean; isRepost?: boolean; repostedByHandle?: string }
): { tweet: TwitterTweetItem; authorProfile: ExtractedProfilePatch | null } | null {
  if (!rawPayload || typeof rawPayload !== 'object') return null;
  const root = rawPayload as Record<string, unknown>;
  const t = (root.tweet && typeof root.tweet === 'object' ? root.tweet : root) as Record<string, unknown>;

  const id = String(t.id || '').trim();
  if (!/^\d{15,20}$/.test(id)) return null;

  const authorProfile = normalizeFxTwitterProfile(t.author);
  const authorHandle = authorProfile?.handle || accountKey;
  const authorName = authorProfile?.displayName || authorHandle;

  const createdTimestamp = parseTimestampMs(
    t.created_timestamp ?? t.created_at,
    id
  );
  const createdAt = new Date(createdTimestamp).toISOString();

  // Extract X Article metadata when tweet wraps a long-form X Article
  let article: TwitterArticleCard | undefined;
  if (t.article && typeof t.article === 'object') {
    const art = t.article as Record<string, unknown>;
    const artTitle = typeof art.title === 'string' ? art.title.trim() : '';
    const preview = typeof art.preview_text === 'string' ? art.preview_text.trim() : undefined;
    const coverMedia =
      art.cover_media && typeof art.cover_media === 'object'
        ? (art.cover_media as Record<string, unknown>)
        : null;
    const coverInfo =
      coverMedia?.media_info && typeof coverMedia.media_info === 'object'
        ? (coverMedia.media_info as Record<string, unknown>)
        : null;
    const coverUrl = safeHttpLink(coverInfo?.original_img_url) || safeHttpLink(coverMedia?.url);
    if (artTitle) {
      article = {
        title: artTitle,
        previewText: preview,
        coverUrl,
        url: safeHttpLink(t.text) || `https://x.com/${authorHandle}/status/${id}`,
      };
    }
  }

  let text = cleanTweetText(typeof t.text === 'string' ? t.text : '');
  if (article && (!text || /^https?:\/\/(?:x|twitter)\.com\/i\/article\//i.test(text))) {
    text = article.previewText ? `${article.title}\n\n${article.previewText}` : article.title;
  }

  // Extract external links from facets
  const externalLinks: TwitterExternalLink[] = [];
  const rawText = t.raw_text && typeof t.raw_text === 'object' ? (t.raw_text as Record<string, unknown>) : null;
  if (rawText && Array.isArray(rawText.facets)) {
    const seenUrls = new Set<string>();
    for (const facet of rawText.facets as Array<Record<string, unknown>>) {
      if (facet?.type !== 'url') continue;
      const replacement = safeHttpLink(facet.replacement || facet.original);
      if (!replacement || seenUrls.has(replacement)) continue;
      if (/^https?:\/\/(?:www\.)?(?:x|twitter)\.com\/[^/]+\/status\//i.test(replacement)) continue;
      seenUrls.add(replacement);
      externalLinks.push({
        url: replacement,
        display: typeof facet.display === 'string' && facet.display ? facet.display : replacement,
      });
    }
  }

  // Extract nested quote tweet
  let quote: TwitterQuotedTweet | undefined;
  if (t.quote && typeof t.quote === 'object') {
    const q = t.quote as Record<string, unknown>;
    const qId = String(q.id || '').trim();
    const qAuthor = normalizeFxTwitterProfile(q.author);
    if (qId && qAuthor) {
      const qTs = parseTimestampMs(q.created_timestamp ?? q.created_at, qId);
      const qMedia = extractFxMedia(q.media);
      let qText = cleanTweetText(typeof q.text === 'string' ? q.text : '');
      if (!qText && q.article && typeof q.article === 'object') {
        qText = String((q.article as Record<string, unknown>).title || '').trim();
      }
      quote = {
        id: qId,
        url: safeHttpLink(q.url) || `https://x.com/${qAuthor.handle}/status/${qId}`,
        authorHandle: qAuthor.handle || 'unknown',
        authorName: qAuthor.displayName || qAuthor.handle || 'unknown',
        authorAvatar: qAuthor.avatarUrl,
        text: qText,
        createdAt: new Date(qTs).toISOString(),
        media: qMedia.length > 0 ? qMedia : undefined,
      };
    }
  }

  const media = extractFxMedia(t.media);
  const isRepost =
    meta?.isRepost ?? (authorHandle.toLowerCase() !== normalizeTwitterKey(accountKey));

  const rawConversationId =
    typeof t.conversation_id === 'string' && /^\d{15,20}$/.test(t.conversation_id.trim())
      ? t.conversation_id.trim()
      : undefined;

  const tweet: TwitterTweetItem = {
    id,
    conversationId: rawConversationId,
    accountHandle: normalizeTwitterKey(accountKey),
    authorHandle,
    authorName,
    authorAvatar: authorProfile?.avatarUrl,
    authorVerified: authorProfile?.verified,
    url: safeHttpLink(t.url) || `https://x.com/${authorHandle}/status/${id}`,
    text,
    createdAt,
    createdTimestamp,
    isPinned: meta?.isPinned,
    isRepost,
    repostedByHandle: isRepost ? meta?.repostedByHandle || accountKey : undefined,
    isReply: Boolean(t.replying_to),
    replyingTo: typeof t.replying_to === 'string' ? t.replying_to : undefined,
    isNoteTweet: Boolean(t.is_note_tweet),
    lang: typeof t.lang === 'string' ? t.lang : undefined,
    likes: Number(t.likes) || 0,
    retweets: Number(t.retweets) || 0,
    replies: Number(t.replies) || 0,
    quotes: Number.isFinite(Number(t.quotes)) ? Number(t.quotes) : undefined,
    bookmarks: Number.isFinite(Number(t.bookmarks)) ? Number(t.bookmarks) : undefined,
    views: Number.isFinite(Number(t.views)) ? Number(t.views) : undefined,
    media,
    quote,
    article,
    externalLinks: externalLinks.length > 0 ? externalLinks : undefined,
    sourceEngine: 'jina-fxtwitter',
    fetchedAt: new Date().toISOString(),
  };

  return { tweet, authorProfile };
}

export function normalizeSyndicationCdnTweet(
  raw: unknown,
  accountKey: string,
  meta?: { isPinned?: boolean; isRepost?: boolean; repostedByHandle?: string }
): TwitterTweetItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const t = raw as Record<string, unknown>;
  const id = String(t.id_str || t.id || '').trim();
  if (!/^\d{15,20}$/.test(id)) return null;

  const user = (t.user && typeof t.user === 'object' ? t.user : {}) as Record<string, unknown>;
  const authorHandle = String(user.screen_name || accountKey).trim();
  const authorName = String(user.name || authorHandle).trim();
  const createdTimestamp = parseTimestampMs(t.created_at, id);

  const media: TwitterMediaItem[] = [];
  if (Array.isArray(t.photos)) {
    for (const p of t.photos as Array<Record<string, unknown>>) {
      const url = safeHttpLink(p?.url);
      if (url) {
        media.push({
          type: 'photo',
          url,
          width: Number.isFinite(Number(p.width)) ? Number(p.width) : undefined,
          height: Number.isFinite(Number(p.height)) ? Number(p.height) : undefined,
        });
      }
    }
  }
  if (t.video && typeof t.video === 'object') {
    const v = t.video as Record<string, unknown>;
    const poster = safeHttpLink(v.poster);
    const variants = Array.isArray(v.variants) ? (v.variants as Array<Record<string, unknown>>) : [];
    const mp4 = variants.find((item) => String(item?.type || '').includes('mp4') && safeHttpLink(item?.src));
    const url = safeHttpLink(mp4?.src) || poster;
    if (url) {
      media.push({
        type: 'video',
        url,
        thumbnailUrl: poster,
        durationSec: Number.isFinite(Number(v.durationMs)) ? Number(v.durationMs) / 1000 : undefined,
      });
    }
  }

  const isRepost =
    meta?.isRepost ?? (authorHandle.toLowerCase() !== normalizeTwitterKey(accountKey));
  const rawConversationId =
    typeof t.conversation_id_str === 'string' && /^\d{15,20}$/.test(t.conversation_id_str.trim())
      ? t.conversation_id_str.trim()
      : undefined;

  return {
    id,
    conversationId: rawConversationId,
    accountHandle: normalizeTwitterKey(accountKey),
    authorHandle,
    authorName,
    authorAvatar: safeHttpLink(user.profile_image_url_https),
    authorVerified: Boolean(user.is_blue_verified || user.verified),
    url: `https://x.com/${authorHandle}/status/${id}`,
    text: cleanTweetText(String(t.text || '')),
    createdAt: new Date(createdTimestamp).toISOString(),
    createdTimestamp,
    isPinned: meta?.isPinned,
    isRepost,
    repostedByHandle: isRepost ? meta?.repostedByHandle || accountKey : undefined,
    isReply: Boolean(t.in_reply_to_screen_name || t.in_reply_to_status_id_str),
    replyingTo: typeof t.in_reply_to_screen_name === 'string' ? t.in_reply_to_screen_name : undefined,
    lang: typeof t.lang === 'string' ? t.lang : undefined,
    likes: Number(t.favorite_count) || 0,
    retweets: Number(t.retweet_count) || 0,
    replies: Number(t.conversation_count || t.reply_count) || 0,
    media,
    sourceEngine: 'jina-syndication-cdn',
    fetchedAt: new Date().toISOString(),
  };
}

/**
 * Parses Twitter's official embed timeline HTML (`syndication.twitter.com/srv/timeline-profile/screen-name/<handle>`).
 */
export function parseSyndicationProfileHtml(
  html: string,
  accountKey: string,
  maxItems = MAX_SYNDICATION_TWEETS_PER_ACCOUNT
): { tweets: TwitterTweetItem[]; authorProfile: ExtractedProfilePatch | null } {
  const match = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (!match) return { tweets: [], authorProfile: null };

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(match[1]) as Record<string, unknown>;
  } catch {
    return { tweets: [], authorProfile: null };
  }

  const props = parsed.props as Record<string, unknown> | undefined;
  const pageProps = props?.pageProps as Record<string, unknown> | undefined;
  const timeline = pageProps?.timeline as Record<string, unknown> | undefined;
  const entries = Array.isArray(timeline?.entries) ? (timeline.entries as Array<Record<string, unknown>>) : [];

  const tweets: TwitterTweetItem[] = [];
  let authorProfile: ExtractedProfilePatch | null = null;
  const normAccount = normalizeTwitterKey(accountKey);

  for (const entry of entries) {
    if (entry?.type !== 'tweet') continue;
    const content = entry.content as Record<string, unknown> | undefined;
    const rawTweet = content?.tweet as Record<string, unknown> | undefined;
    if (!rawTweet) continue;

    const id = String(rawTweet.id_str || rawTweet.id || '').trim();
    if (!/^\d{15,20}$/.test(id)) continue;

    const user = (rawTweet.user && typeof rawTweet.user === 'object'
      ? rawTweet.user
      : {}) as Record<string, unknown>;
    const authorHandle = String(user.screen_name || accountKey).trim();
    const authorName = String(user.name || authorHandle).trim();

    if (!authorProfile && authorHandle.toLowerCase() === normAccount) {
      const avatarRaw = typeof user.profile_image_url_https === 'string'
        ? user.profile_image_url_https.replace('_normal.', '_200x200.')
        : undefined;
      authorProfile = {
        handle: authorHandle,
        displayName: authorName,
        avatarUrl: safeHttpLink(avatarRaw),
        verified: Boolean(user.is_blue_verified || user.verified),
        followers: Number.isFinite(Number(user.followers_count)) ? Number(user.followers_count) : undefined,
      };
    }

    const createdTimestamp = parseTimestampMs(rawTweet.created_at, id);

    // Expand t.co links using entities.urls and strip trailing media t.co links
    let text = String(rawTweet.full_text || rawTweet.text || '');
    const entities = rawTweet.entities as Record<string, unknown> | undefined;
    const externalLinks: TwitterExternalLink[] = [];
    if (Array.isArray(entities?.urls)) {
      for (const u of entities.urls as Array<Record<string, unknown>>) {
        const shortUrl = typeof u.url === 'string' ? u.url : '';
        const expanded = safeHttpLink(u.expanded_url);
        const display = typeof u.display_url === 'string' ? u.display_url : expanded || '';
        if (shortUrl && expanded) {
          text = text.replaceAll(shortUrl, expanded);
          if (!/^https?:\/\/(?:www\.)?(?:x|twitter)\.com\/[^/]+\/status\//i.test(expanded)) {
            externalLinks.push({ url: expanded, display });
          }
        }
      }
    }

    const extEntities = rawTweet.extended_entities as Record<string, unknown> | undefined;
    const rawMediaList = Array.isArray(extEntities?.media)
      ? (extEntities.media as Array<Record<string, unknown>>)
      : Array.isArray(entities?.media)
        ? (entities.media as Array<Record<string, unknown>>)
        : [];
    const media: TwitterMediaItem[] = [];
    for (const m of rawMediaList) {
      const shortMediaUrl = typeof m.url === 'string' ? m.url : '';
      if (shortMediaUrl) text = text.replaceAll(shortMediaUrl, '');
      const mType = String(m.type || '').toLowerCase();
      const poster = safeHttpLink(m.media_url_https);
      if (mType === 'video' || mType === 'animated_gif') {
        const videoInfo = m.video_info as Record<string, unknown> | undefined;
        const variants = Array.isArray(videoInfo?.variants)
          ? (videoInfo.variants as Array<Record<string, unknown>>)
          : [];
        const mp4 = variants
          .filter((v) => String(v?.content_type || '').includes('mp4') && safeHttpLink(v?.url))
          .sort((a, b) => (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0))[0];
        const url = safeHttpLink(mp4?.url) || poster;
        if (url) {
          media.push({
            type: mType === 'animated_gif' ? 'gif' : 'video',
            url,
            thumbnailUrl: poster,
            durationSec: Number.isFinite(Number(videoInfo?.duration_millis))
              ? Number(videoInfo?.duration_millis) / 1000
              : undefined,
          });
        }
      } else if (poster) {
        media.push({ type: 'photo', url: poster });
      }
    }

    let quote: TwitterQuotedTweet | undefined;
    if (rawTweet.quoted_status && typeof rawTweet.quoted_status === 'object') {
      const qs = rawTweet.quoted_status as Record<string, unknown>;
      const qId = String(qs.id_str || qs.id || '').trim();
      const qUser = (qs.user && typeof qs.user === 'object' ? qs.user : {}) as Record<string, unknown>;
      const qHandle = String(qUser.screen_name || '').trim();
      if (qId && qHandle) {
        quote = {
          id: qId,
          url: `https://x.com/${qHandle}/status/${qId}`,
          authorHandle: qHandle,
          authorName: String(qUser.name || qHandle),
          authorAvatar: safeHttpLink(qUser.profile_image_url_https),
          text: cleanTweetText(String(qs.full_text || qs.text || '')),
          createdAt: new Date(parseTimestampMs(qs.created_at, qId)).toISOString(),
        };
      }
    }

    const cleanedText = cleanTweetText(text);
    // Skip tweets whose syndication text is only a bare t.co or x.com/i/article pointer with no media/quote
    if (!cleanedText && media.length === 0 && !quote) continue;

    const isRepost = authorHandle.toLowerCase() !== normAccount;
    const rawConversationId =
      typeof rawTweet.conversation_id_str === 'string' &&
      /^\d{15,20}$/.test(rawTweet.conversation_id_str.trim())
        ? rawTweet.conversation_id_str.trim()
        : undefined;
    tweets.push({
      id,
      conversationId: rawConversationId,
      accountHandle: normAccount,
      authorHandle,
      authorName,
      authorAvatar: safeHttpLink(
        typeof user.profile_image_url_https === 'string'
          ? user.profile_image_url_https.replace('_normal.', '_200x200.')
          : undefined
      ),
      authorVerified: Boolean(user.is_blue_verified || user.verified),
      url: `https://x.com/${authorHandle}/status/${id}`,
      text: cleanedText,
      createdAt: new Date(createdTimestamp).toISOString(),
      createdTimestamp,
      isRepost,
      repostedByHandle: isRepost ? accountKey : undefined,
      isReply: Boolean(rawTweet.in_reply_to_screen_name),
      replyingTo:
        typeof rawTweet.in_reply_to_screen_name === 'string'
          ? rawTweet.in_reply_to_screen_name
          : undefined,
      lang: typeof rawTweet.lang === 'string' ? rawTweet.lang : undefined,
      likes: Number(rawTweet.favorite_count) || 0,
      retweets: Number(rawTweet.retweet_count) || 0,
      replies: Number(rawTweet.reply_count) || 0,
      quotes: Number.isFinite(Number(rawTweet.quote_count)) ? Number(rawTweet.quote_count) : undefined,
      media,
      quote,
      externalLinks: externalLinks.length > 0 ? externalLinks : undefined,
      sourceEngine: 'twitter-syndication',
      fetchedAt: new Date().toISOString(),
    });
  }

  tweets.sort((a, b) => b.createdTimestamp - a.createdTimestamp);
  return {
    tweets: tweets.slice(0, maxItems),
    authorProfile,
  };
}

/* ============================================================================
 * Direct X.com SSR Relay JSON Parser (1 HTTP Request = Full Profile + Tweets)
 * ============================================================================ */

export function extractXRelayJsonPayloads(html: string): Array<Record<string, unknown>> {
  const results: Array<Record<string, unknown>> = [];
  const marker = 'kind:"Result.Ok",value:"';
  let pos = 0;

  while ((pos = html.indexOf(marker, pos)) !== -1) {
    let i = pos + marker.length;
    let escaped = false;
    while (i < html.length) {
      const ch = html[i];
      if (escaped) {
        escaped = false;
        i += 1;
        continue;
      }
      if (ch === '\\') {
        escaped = true;
        i += 1;
        continue;
      }
      if (ch === '"') break;
      i += 1;
    }

    if (i > pos + marker.length && i < html.length) {
      const rawLiteral = html.slice(pos + marker.length, i);
      try {
        const unescaped = JSON.parse(`"${rawLiteral}"`) as string;
        const parsed = JSON.parse(unescaped) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          results.push(parsed as Record<string, unknown>);
        }
      } catch {
        // Ignore non-JSON Result.Ok values
      }
    }
    pos = i + 1;
  }

  return results;
}

function normalizeXRelayUser(rawUser: unknown): ExtractedProfilePatch | null {
  if (!rawUser || typeof rawUser !== 'object') return null;
  const u = rawUser as Record<string, unknown>;
  if (u.__typename === 'UserUnavailable') return null;

  const core = (u.core && typeof u.core === 'object' ? u.core : {}) as Record<string, unknown>;
  const legacy = (u.legacy && typeof u.legacy === 'object' ? u.legacy : {}) as Record<string, unknown>;
  const handle = String(core.screen_name || legacy.screen_name || '').trim();
  if (!handle) return null;

  const avatarObj = (u.avatar && typeof u.avatar === 'object' ? u.avatar : {}) as Record<string, unknown>;
  const bannerObj = (u.banner && typeof u.banner === 'object' ? u.banner : {}) as Record<string, unknown>;
  const bioObj = (u.profile_bio && typeof u.profile_bio === 'object' ? u.profile_bio : {}) as Record<string, unknown>;
  const bioEntities = (bioObj.entities && typeof bioObj.entities === 'object' ? bioObj.entities : {}) as Record<string, unknown>;
  const bioUrlGroup = (bioEntities.url && typeof bioEntities.url === 'object' ? bioEntities.url : {}) as Record<string, unknown>;
  const bioUrls = Array.isArray(bioUrlGroup.urls) ? (bioUrlGroup.urls as Array<Record<string, unknown>>) : [];
  const website = safeHttpLink(bioUrls[0]?.expanded_url) || safeHttpLink(bioUrls[0]?.url);

  const locObj = (u.location && typeof u.location === 'object' ? u.location : {}) as Record<string, unknown>;
  const relCounts = (u.relationship_counts && typeof u.relationship_counts === 'object'
    ? u.relationship_counts
    : {}) as Record<string, unknown>;
  const tweetCounts = (u.tweet_counts && typeof u.tweet_counts === 'object'
    ? u.tweet_counts
    : {}) as Record<string, unknown>;
  const verification = (u.verification && typeof u.verification === 'object'
    ? u.verification
    : {}) as Record<string, unknown>;

  const rawAvatar = typeof avatarObj.image_url === 'string'
    ? avatarObj.image_url.replace('_normal.', '_200x200.')
    : typeof legacy.profile_image_url_https === 'string'
      ? legacy.profile_image_url_https.replace('_normal.', '_200x200.')
      : undefined;

  return {
    handle,
    displayName: String(core.name || legacy.name || handle).trim(),
    bio: typeof bioObj.description === 'string' ? bioObj.description.trim() : undefined,
    avatarUrl: safeHttpLink(rawAvatar),
    bannerUrl: safeHttpLink(bannerObj.image_url),
    website,
    location: typeof locObj.location === 'string' && locObj.location.trim() ? locObj.location.trim() : undefined,
    followers: Number.isFinite(Number(relCounts.followers)) ? Number(relCounts.followers) : undefined,
    following: Number.isFinite(Number(relCounts.following)) ? Number(relCounts.following) : undefined,
    tweetsCount: Number.isFinite(Number(tweetCounts.tweets)) ? Number(tweetCounts.tweets) : undefined,
    verified: Boolean(verification.is_blue_verified || verification.verified || verification.verified_type),
    verificationType:
      typeof verification.verified_type === 'string' && verification.verified_type
        ? verification.verified_type
        : undefined,
  };
}

function extractXRelayMedia(rawMediaList: unknown): {
  media: TwitterMediaItem[];
  shortUrlsToStrip: string[];
} {
  if (!Array.isArray(rawMediaList)) return { media: [], shortUrlsToStrip: [] };
  const media: TwitterMediaItem[] = [];
  const shortUrlsToStrip: string[] = [];
  const seen = new Set<string>();

  for (const item of rawMediaList) {
    if (!item || typeof item !== 'object') continue;
    const m = item as Record<string, unknown>;
    if (typeof m.url === 'string' && m.url) shortUrlsToStrip.push(m.url);
    const mType = String(m.type || '').toLowerCase();
    const poster = safeHttpLink(m.media_url_https);
    const origInfo = (m.original_info && typeof m.original_info === 'object'
      ? m.original_info
      : {}) as Record<string, unknown>;
    const width = Number.isFinite(Number(origInfo.width)) ? Number(origInfo.width) : undefined;
    const height = Number.isFinite(Number(origInfo.height)) ? Number(origInfo.height) : undefined;
    const altText =
      typeof m.ext_alt_text === 'string' && m.ext_alt_text.trim()
        ? m.ext_alt_text.trim()
        : undefined;

    if (mType === 'video' || mType === 'animated_gif') {
      const videoInfo = (m.video_info && typeof m.video_info === 'object'
        ? m.video_info
        : {}) as Record<string, unknown>;
      const variants = Array.isArray(videoInfo.variants)
        ? (videoInfo.variants as Array<Record<string, unknown>>)
        : [];
      const mp4s = variants
        .filter((v) => String(v?.content_type || '').includes('mp4') && safeHttpLink(v?.url))
        .sort((a, b) => (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0));
      const balanced =
        mp4s.find((v) => (Number(v.bitrate) || 0) <= 3_000_000 && (Number(v.bitrate) || 0) >= 600_000) ||
        mp4s[0];
      const url = safeHttpLink(balanced?.url) || poster;
      if (url && !seen.has(url)) {
        seen.add(url);
        media.push({
          type: mType === 'animated_gif' ? 'gif' : 'video',
          url,
          thumbnailUrl: poster,
          width,
          height,
          durationSec: Number.isFinite(Number(videoInfo.duration_millis))
            ? Number(videoInfo.duration_millis) / 1000
            : undefined,
          altText,
        });
      }
    } else if (poster && !seen.has(poster)) {
      seen.add(poster);
      media.push({
        type: 'photo',
        url: poster,
        width,
        height,
        altText,
      });
    }
  }

  return { media, shortUrlsToStrip };
}

function normalizeXRelayTweetNode(
  rawNode: unknown,
  accountKey: string,
  meta: { isPinned: boolean; fallbackProfile: ExtractedProfilePatch | null }
): TwitterTweetItem | null {
  if (!rawNode || typeof rawNode !== 'object') return null;
  const wrapper = rawNode as Record<string, unknown>;
  const tr = (wrapper.tweet && typeof wrapper.tweet === 'object'
    ? wrapper.tweet
    : wrapper) as Record<string, unknown>;

  if (tr.__typename === 'TweetTombstone' || tr.__typename === 'TweetUnavailable') return null;
  const id = String(tr.rest_id || '').trim();
  if (!/^\d{15,20}$/.test(id)) return null;

  const coreObj = (tr.core && typeof tr.core === 'object' ? tr.core : {}) as Record<string, unknown>;
  const userResults = (coreObj.user_results && typeof coreObj.user_results === 'object'
    ? coreObj.user_results
    : {}) as Record<string, unknown>;
  const authorProfile = normalizeXRelayUser(userResults.result) || meta.fallbackProfile;
  const authorHandle = authorProfile?.handle || accountKey;
  const authorName = authorProfile?.displayName || authorHandle;

  const details = (tr.details && typeof tr.details === 'object' ? tr.details : {}) as Record<string, unknown>;
  const legacy = (tr.legacy && typeof tr.legacy === 'object' ? tr.legacy : {}) as Record<string, unknown>;
  const counts = (tr.counts && typeof tr.counts === 'object' ? tr.counts : {}) as Record<string, unknown>;
  const viewsObj = (tr.views && typeof tr.views === 'object' ? tr.views : {}) as Record<string, unknown>;

  const createdTimestamp = parseTimestampMs(
    details.created_at_ms ?? legacy.created_at,
    id
  );

  // Full text: prefer NoteTweet when present, else details.full_text
  const noteObj = (tr.note_tweet && typeof tr.note_tweet === 'object'
    ? tr.note_tweet
    : null) as Record<string, unknown> | null;
  const noteResults = (noteObj?.note_tweet_results && typeof noteObj.note_tweet_results === 'object'
    ? noteObj.note_tweet_results
    : null) as Record<string, unknown> | null;
  const noteInner = (noteResults?.result && typeof noteResults.result === 'object'
    ? noteResults.result
    : null) as Record<string, unknown> | null;
  const noteText = typeof noteInner?.text === 'string' && noteInner.text.trim() ? noteInner.text : '';
  const isNoteTweet = Boolean(noteText);

  let rawText = noteText || String(details.full_text || legacy.full_text || '');

  // Expand t.co URLs from url_entities & note_tweet entity_set.urls
  const externalLinks: TwitterExternalLink[] = [];
  const seenLinkUrls = new Set<string>();
  const urlEntitySources: Array<Record<string, unknown>> = [];
  if (Array.isArray(tr.url_entities)) {
    urlEntitySources.push(...(tr.url_entities as Array<Record<string, unknown>>));
  }
  const noteEntitySet = (noteInner?.entity_set && typeof noteInner.entity_set === 'object'
    ? noteInner.entity_set
    : null) as Record<string, unknown> | null;
  if (Array.isArray(noteEntitySet?.urls)) {
    urlEntitySources.push(...(noteEntitySet.urls as Array<Record<string, unknown>>));
  }

  for (const u of urlEntitySources) {
    const shortUrl = typeof u.url === 'string' ? u.url : '';
    const expanded = safeHttpLink(u.expanded_url);
    const display = typeof u.display_url === 'string' && u.display_url ? u.display_url : expanded || '';
    if (shortUrl && expanded) {
      rawText = rawText.replaceAll(shortUrl, expanded);
      if (
        !seenLinkUrls.has(expanded) &&
        !/^https?:\/\/(?:www\.)?(?:x|twitter)\.com\/[^/]+\/status\//i.test(expanded)
      ) {
        seenLinkUrls.add(expanded);
        externalLinks.push({ url: expanded, display });
      }
    }
  }

  // Extract media_entities2 and strip media shortlinks from text
  const { media, shortUrlsToStrip } = extractXRelayMedia(tr.media_entities2);
  for (const su of shortUrlsToStrip) {
    rawText = rawText.replaceAll(su, '');
  }
  // Also strip trailing bare t.co links pointing to attached media/quotes
  if (media.length > 0 || tr.quoted_tweet_results) {
    rawText = rawText.replace(/\s*https:\/\/t\.co\/[A-Za-z0-9]+$/g, '');
  }

  // Extract X Article when present
  let article: TwitterArticleCard | undefined;
  const artWrap = (tr.article && typeof tr.article === 'object'
    ? tr.article
    : null) as Record<string, unknown> | null;
  const artResWrap = (artWrap?.article_results && typeof artWrap.article_results === 'object'
    ? artWrap.article_results
    : null) as Record<string, unknown> | null;
  const artInner = (artResWrap?.result && typeof artResWrap.result === 'object'
    ? artResWrap.result
    : null) as Record<string, unknown> | null;
  if (artInner) {
    const artTitle = typeof artInner.title === 'string' ? artInner.title.trim() : '';
    const artPreview = typeof artInner.preview_text === 'string' ? artInner.preview_text.trim() : undefined;
    const coverWrap = (artInner.cover_media_results && typeof artInner.cover_media_results === 'object'
      ? artInner.cover_media_results
      : null) as Record<string, unknown> | null;
    const coverRes = (coverWrap?.result && typeof coverWrap.result === 'object'
      ? coverWrap.result
      : null) as Record<string, unknown> | null;
    const coverInfo = (coverRes?.media_info && typeof coverRes.media_info === 'object'
      ? coverRes.media_info
      : null) as Record<string, unknown> | null;
    const coverUrl = safeHttpLink(coverInfo?.original_img_url);
    const artId = typeof artInner.rest_id === 'string' ? artInner.rest_id : '';
    if (artTitle) {
      article = {
        title: artTitle,
        previewText: artPreview,
        coverUrl,
        url: artId ? `https://x.com/i/article/${artId}` : `https://x.com/${authorHandle}/status/${id}`,
      };
    }
  }

  let text = cleanTweetText(rawText);
  if (article && (!text || /^https?:\/\/(?:x|twitter)\.com\/i\/article\//i.test(text))) {
    text = article.previewText ? `${article.title}\n\n${article.previewText}` : article.title;
  }

  // Extract nested quoted tweet
  let quote: TwitterQuotedTweet | undefined;
  const quoteWrap = (tr.quoted_tweet_results && typeof tr.quoted_tweet_results === 'object'
    ? tr.quoted_tweet_results
    : null) as Record<string, unknown> | null;
  if (quoteWrap?.result) {
    const qRaw = quoteWrap.result as Record<string, unknown>;
    const qt = (qRaw.tweet && typeof qRaw.tweet === 'object' ? qRaw.tweet : qRaw) as Record<string, unknown>;
    const qId = String(qt.rest_id || '').trim();
    const qCore = (qt.core && typeof qt.core === 'object' ? qt.core : {}) as Record<string, unknown>;
    const qUserWrap = (qCore.user_results && typeof qCore.user_results === 'object'
      ? qCore.user_results
      : {}) as Record<string, unknown>;
    const qAuthor = normalizeXRelayUser(qUserWrap.result);
    if (qId && qAuthor) {
      const qDetails = (qt.details && typeof qt.details === 'object' ? qt.details : {}) as Record<string, unknown>;
      const qNote = (qt.note_tweet && typeof qt.note_tweet === 'object'
        ? ((qt.note_tweet as Record<string, unknown>).note_tweet_results as Record<string, unknown> | undefined)?.result
        : null) as Record<string, unknown> | null;
      const qMediaExtracted = extractXRelayMedia(qt.media_entities2);
      let qText = String(qNote?.text || qDetails.full_text || '');
      if (Array.isArray(qt.url_entities)) {
        for (const qu of qt.url_entities as Array<Record<string, unknown>>) {
          const sUrl = typeof qu.url === 'string' ? qu.url : '';
          const eUrl = safeHttpLink(qu.expanded_url);
          if (sUrl && eUrl) qText = qText.replaceAll(sUrl, eUrl);
        }
      }
      for (const su of qMediaExtracted.shortUrlsToStrip) qText = qText.replaceAll(su, '');
      if (qMediaExtracted.media.length > 0) {
        qText = qText.replace(/\s*https:\/\/t\.co\/[A-Za-z0-9]+$/g, '');
      }
      const qTs = parseTimestampMs(qDetails.created_at_ms, qId);
      quote = {
        id: qId,
        url: `https://x.com/${qAuthor.handle}/status/${qId}`,
        authorHandle: qAuthor.handle || 'unknown',
        authorName: qAuthor.displayName || qAuthor.handle || 'unknown',
        authorAvatar: qAuthor.avatarUrl,
        text: cleanTweetText(qText),
        createdAt: new Date(qTs).toISOString(),
        media: qMediaExtracted.media.length > 0 ? qMediaExtracted.media : undefined,
      };
    }
  }

  const normAccount = normalizeTwitterKey(accountKey);
  const isRepost = authorHandle.toLowerCase() !== normAccount;
  const viewsNum = Number(viewsObj.count);
  const rawConvCandidate =
    details.conversation_id_str ?? legacy.conversation_id_str ?? tr.conversation_id_str;
  const conversationId =
    typeof rawConvCandidate === 'string' && /^\d{15,20}$/.test(rawConvCandidate.trim())
      ? rawConvCandidate.trim()
      : undefined;
  const rawReplyingTo =
    typeof details.in_reply_to_screen_name === 'string' && details.in_reply_to_screen_name.trim()
      ? details.in_reply_to_screen_name.trim()
      : typeof legacy.in_reply_to_screen_name === 'string' && legacy.in_reply_to_screen_name.trim()
        ? legacy.in_reply_to_screen_name.trim()
        : undefined;
  const isReply = Boolean(
    rawReplyingTo || details.in_reply_to_status_id_str || legacy.in_reply_to_status_id_str
  );

  return {
    id,
    conversationId,
    accountHandle: normAccount,
    authorHandle,
    authorName,
    authorAvatar: authorProfile?.avatarUrl,
    authorVerified: authorProfile?.verified,
    url: `https://x.com/${authorHandle}/status/${id}`,
    text,
    createdAt: new Date(createdTimestamp).toISOString(),
    createdTimestamp,
    isPinned: meta.isPinned,
    isRepost,
    repostedByHandle: isRepost ? meta.fallbackProfile?.handle || accountKey : undefined,
    isReply: isReply || undefined,
    replyingTo: rawReplyingTo,
    isNoteTweet,
    lang: typeof legacy.lang === 'string' ? legacy.lang : undefined,
    likes: Number(counts.favorite_count) || 0,
    retweets: Number(counts.retweet_count) || 0,
    replies: Number(counts.reply_count) || 0,
    quotes: Number.isFinite(Number(counts.quote_count)) ? Number(counts.quote_count) : undefined,
    bookmarks: Number.isFinite(Number(counts.bookmark_count)) ? Number(counts.bookmark_count) : undefined,
    views: Number.isFinite(viewsNum) && viewsNum > 0 ? viewsNum : undefined,
    media,
    quote,
    article,
    externalLinks: externalLinks.length > 0 ? externalLinks : undefined,
    sourceEngine: 'x-ssr-direct',
    fetchedAt: new Date().toISOString(),
  };
}

/**
 * Parses direct public SSR HTML from `https://x.com/<handle>`, extracting
 * complete user profile metadata + chronological tweets (including NoteTweets,
 * X Articles, HD videos, photos, quotes, and views) in a single HTTP round-trip.
 */
export function parseXDirectSsrHtml(
  html: string,
  accountKey: string
): {
  tweets: TwitterTweetItem[];
  profile: ExtractedProfilePatch | null;
  unavailableReason?: string;
} {
  const payloads = extractXRelayJsonPayloads(html);
  let profile: ExtractedProfilePatch | null = null;
  let unavailableReason: string | undefined;
  const tweets: TwitterTweetItem[] = [];
  const seenIds = new Set<string>();

  for (const payload of payloads) {
    const data = payload.data as Record<string, unknown> | undefined;
    const userResWrap = data?.user_result_by_screen_name as Record<string, unknown> | undefined;
    const userRes = userResWrap?.result as Record<string, unknown> | undefined;
    if (!userRes) continue;

    if (userRes.__typename === 'UserUnavailable') {
      unavailableReason = String(userRes.message || userRes.reason || '账号不可访问或已停用');
      continue;
    }

    const privacy = userRes.privacy as Record<string, unknown> | undefined;
    if (privacy?.protected === true) {
      unavailableReason = '该账号已开启私密保护（Protected）';
    }

    const extracted = normalizeXRelayUser(userRes);
    if (extracted) {
      profile = {
        ...(profile || {}),
        ...Object.fromEntries(
          Object.entries(extracted).filter(([, v]) => v !== undefined)
        ),
      };
    }
  }

  for (const payload of payloads) {
    const data = payload.data as Record<string, unknown> | undefined;
    const userResWrap = data?.user_result_by_screen_name as Record<string, unknown> | undefined;
    const userRes = userResWrap?.result as Record<string, unknown> | undefined;
    const timelineWrap = userRes?.profile_user_originals_timeline as Record<string, unknown> | undefined;
    const timeline = timelineWrap?.timeline as Record<string, unknown> | undefined;
    const instructions = Array.isArray(timeline?.instructions)
      ? (timeline.instructions as Array<Record<string, unknown>>)
      : [];

    for (const inst of instructions) {
      if (inst.__typename === 'TimelinePinEntry' && inst.entry && typeof inst.entry === 'object') {
        const entry = inst.entry as Record<string, unknown>;
        const content = entry.content as Record<string, unknown> | undefined;
        const inner = content?.content as Record<string, unknown> | undefined;
        const trWrap = (inner?.tweet_results || inner?.tweet_result) as Record<string, unknown> | undefined;
        const parsed = normalizeXRelayTweetNode(trWrap?.result, accountKey, {
          isPinned: true,
          fallbackProfile: profile,
        });
        if (parsed && !seenIds.has(parsed.id)) {
          seenIds.add(parsed.id);
          tweets.push(parsed);
        }
      }

      if (inst.__typename === 'TimelineAddEntries' && Array.isArray(inst.entries)) {
        for (const rawEntry of inst.entries as Array<Record<string, unknown>>) {
          const content = rawEntry?.content as Record<string, unknown> | undefined;
          const inner = (content?.content || content?.itemContent) as Record<string, unknown> | undefined;
          const trWrap = (inner?.tweet_results || inner?.tweet_result) as Record<string, unknown> | undefined;
          if (trWrap?.result) {
            const parsed = normalizeXRelayTweetNode(trWrap.result, accountKey, {
              isPinned: false,
              fallbackProfile: profile,
            });
            if (parsed && !seenIds.has(parsed.id)) {
              seenIds.add(parsed.id);
              tweets.push(parsed);
            }
            continue;
          }

          // Also unwrap TimelineTimelineModule items (e.g. self-threads posted across yesterday/today)
          if (Array.isArray(content?.items)) {
            for (const modEntry of content.items as Array<Record<string, unknown>>) {
              const itemObj = modEntry?.item as Record<string, unknown> | undefined;
              const modInner = (itemObj?.content || itemObj?.itemContent) as
                | Record<string, unknown>
                | undefined;
              const modTrWrap = (modInner?.tweet_results || modInner?.tweet_result) as
                | Record<string, unknown>
                | undefined;
              if (!modTrWrap?.result) continue;
              const parsed = normalizeXRelayTweetNode(modTrWrap.result, accountKey, {
                isPinned: false,
                fallbackProfile: profile,
              });
              if (parsed && !seenIds.has(parsed.id)) {
                seenIds.add(parsed.id);
                tweets.push(parsed);
              }
            }
          }
        }
      }
    }
  }

  return { tweets, profile, unavailableReason };
}

async function fetchViaXDirectSsr(
  handle: string,
  accountKey: string
): Promise<{
  tweets: TwitterTweetItem[];
  profile: ExtractedProfilePatch | null;
  unavailableReason?: string;
  rateLimited?: boolean;
  loggedOutShell?: boolean;
  error?: string;
}> {
  const url = `https://x.com/${encodeURIComponent(handle)}`;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const res = await fetchUrlBuffer(url, {
        timeoutMs: 16_000,
        maxBytes: 4 * 1024 * 1024,
        trustProxyDns: true,
        headers: {
          'User-Agent': BROWSER_UA,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
        },
      });

      if (res.status === 429) {
        if (attempt === 0) {
          await delay(1800);
          continue;
        }
        return { tweets: [], profile: null, rateLimited: true, error: 'X 直连限流 (HTTP 429)' };
      }

      if (res.status === 404) {
        return {
          tweets: [],
          profile: null,
          unavailableReason: `账号 @${handle} 不存在`,
          error: `账号 @${handle} 不存在`,
        };
      }

      if (!res.ok) {
        return { tweets: [], profile: null, error: `X 直连 HTTP ${res.status}` };
      }

      const html = res.body.toString('utf8');
      if (isXLoggedOutJsShell(html)) {
        return {
          tweets: [],
          profile: null,
          loggedOutShell: true,
          error: 'X 直连返回未登录 JS 空壳',
        };
      }

      const parsed = parseXDirectSsrHtml(html, accountKey);
      const hasKnownPosts =
        parsed.profile?.tweetsCount === undefined || parsed.profile.tweetsCount > 0;

      // X's SSR streamer occasionally omits the 3rd Relay chunk (timeline) on a slow query (~2%).
      // Retry once immediately (~1.5s); if still empty, surface an error so Tier 2/3 fallback rescues it.
      if (parsed.tweets.length === 0 && !parsed.unavailableReason && hasKnownPosts) {
        if (attempt === 0) {
          await delay(600);
          continue;
        }
        return {
          tweets: [],
          profile: parsed.profile,
          error: 'X 直连暂未流式返回时间线',
        };
      }

      return {
        tweets: parsed.tweets,
        profile: parsed.profile,
        unavailableReason: parsed.unavailableReason,
      };
    } catch (err) {
      if (attempt === 0) {
        if (!isMockedGlobalFetch()) await delay(900);
        continue;
      }
      return { tweets: [], profile: null, error: describeNetworkError(err, 16_000) };
    }
  }
  return { tweets: [], profile: null, error: 'X 直连超时' };
}

/* ============================================================================
 * Outbound Network Fetchers (Hardened via net-fetch + macOS/ENV Proxy Support)
 * ============================================================================ */

export async function waitForJinaSlot(signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return;
  const hasKey = Boolean((process.env.JINA_API_KEY || '').trim());
  const minGap = hasKey ? JINA_AUTH_INTERVAL_MS : JINA_FREE_INTERVAL_MS;
  const now = Date.now();
  const last = g.__twitterLastJinaRequestMs || 0;
  const scheduledAt = last <= 0 ? now : Math.max(now, last + minGap);
  g.__twitterLastJinaRequestMs = scheduledAt;
  const waitMs = Math.max(0, scheduledAt - now);
  if (waitMs > 0) {
    try {
      await delay(waitMs, undefined, signal ? { signal } : undefined);
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      throw err;
    }
  }
}

async function fetchJsonSafe(
  url: string,
  options?: { headers?: Record<string, string>; timeoutMs?: number }
): Promise<{ status: number; ok: boolean; data: unknown }> {
  const res = await fetchUrlBuffer(url, {
    timeoutMs: options?.timeoutMs ?? 15_000,
    maxBytes: 4 * 1024 * 1024,
    trustProxyDns: true,
    headers: {
      'User-Agent': BROWSER_UA,
      Accept: 'application/json',
      ...(options?.headers || {}),
    },
  });
  let data: unknown = null;
  try {
    data = JSON.parse(res.body.toString('utf8'));
  } catch {
    data = null;
  }
  return { status: res.status, ok: res.ok && data !== null, data };
}

export async function fetchFxTwitterProfile(handle: string): Promise<{
  profile: ExtractedProfilePatch | null;
  notFound: boolean;
  error?: string;
}> {
  try {
    const res = await fetchJsonSafe(
      `https://api.fxtwitter.com/${encodeURIComponent(handle)}`,
      { timeoutMs: 12_000 }
    );
    if (res.status === 404) {
      return { profile: null, notFound: true, error: `第三方资料源未找到 @${handle}` };
    }
    if (!res.ok || !res.data || typeof res.data !== 'object') {
      return { profile: null, notFound: false, error: `Profile HTTP ${res.status}` };
    }
    const obj = res.data as Record<string, unknown>;
    if (obj.code === 404) {
      return { profile: null, notFound: true, error: `第三方资料源未找到 @${handle}` };
    }
    return {
      profile: normalizeFxTwitterProfile(obj.user),
      notFound: false,
    };
  } catch (err) {
    return { profile: null, notFound: false, error: describeNetworkError(err, 12_000) };
  }
}

async function fetchViaOfficialXApiV2(
  handle: string,
  accountKey: string,
  bearerToken: string,
  startTimeIso?: string
): Promise<{ tweets: TwitterTweetItem[]; profile: ExtractedProfilePatch | null; error?: string }> {
  const authHeaders = { Authorization: `Bearer ${bearerToken}` };
  try {
    const userRes = await fetchJsonSafe(
      `https://api.x.com/2/users/by/username/${encodeURIComponent(handle)}?user.fields=name,username,description,profile_image_url,public_metrics,verified,verified_type,url,location`,
      { headers: authHeaders, timeoutMs: 12_000 }
    );
    if (!userRes.ok || !userRes.data || typeof userRes.data !== 'object') {
      return { tweets: [], profile: null, error: `X API v2 user HTTP ${userRes.status}` };
    }
    const userData = (userRes.data as Record<string, unknown>).data as Record<string, unknown> | undefined;
    const userId = typeof userData?.id === 'string' ? userData.id : '';
    if (!userId) {
      return { tweets: [], profile: null, error: 'X API v2 未返回用户 ID' };
    }

    const metrics = (userData?.public_metrics || {}) as Record<string, unknown>;
    const profile: ExtractedProfilePatch = {
      handle: String(userData?.username || handle),
      displayName: String(userData?.name || handle),
      bio: typeof userData?.description === 'string' ? userData.description : undefined,
      avatarUrl: safeHttpLink(
        typeof userData?.profile_image_url === 'string'
          ? userData.profile_image_url.replace('_normal.', '_200x200.')
          : undefined
      ),
      website: safeHttpLink(userData?.url),
      location: typeof userData?.location === 'string' ? userData.location : undefined,
      followers: Number.isFinite(Number(metrics.followers_count)) ? Number(metrics.followers_count) : undefined,
      following: Number.isFinite(Number(metrics.following_count)) ? Number(metrics.following_count) : undefined,
      tweetsCount: Number.isFinite(Number(metrics.tweet_count)) ? Number(metrics.tweet_count) : undefined,
      verified: Boolean(userData?.verified || userData?.verified_type),
    };

    const tweets: TwitterTweetItem[] = [];
    const seenIds = new Set<string>();
    let paginationToken: string | undefined;

    for (let page = 0; page < 3; page += 1) {
      const qs = new URLSearchParams({
        max_results: '100',
        exclude: 'replies',
        'tweet.fields': 'created_at,public_metrics,lang,note_tweet,entities,attachments',
        expansions: 'attachments.media_keys',
        'media.fields': 'url,preview_image_url,type,width,height,alt_text',
      });
      if (startTimeIso) {
        qs.set('start_time', startTimeIso);
      }
      if (paginationToken) {
        qs.set('pagination_token', paginationToken);
      }

      const tweetsRes = await fetchJsonSafe(
        `https://api.x.com/2/users/${encodeURIComponent(userId)}/tweets?${qs.toString()}`,
        { headers: authHeaders, timeoutMs: 15_000 }
      );
      if (!tweetsRes.ok || !tweetsRes.data || typeof tweetsRes.data !== 'object') {
        if (page === 0) {
          return { tweets: [], profile, error: `X API v2 tweets HTTP ${tweetsRes.status}` };
        }
        break;
      }

      const body = tweetsRes.data as Record<string, unknown>;
      const rows = Array.isArray(body.data) ? (body.data as Array<Record<string, unknown>>) : [];
      const includes = (body.includes || {}) as Record<string, unknown>;
      const mediaMap = new Map<string, TwitterMediaItem>();
      if (Array.isArray(includes.media)) {
        for (const m of includes.media as Array<Record<string, unknown>>) {
          const key = typeof m.media_key === 'string' ? m.media_key : '';
          if (!key) continue;
          const mType = String(m.type || 'photo').toLowerCase();
          const url = safeHttpLink(m.url) || safeHttpLink(m.preview_image_url);
          if (!url) continue;
          mediaMap.set(key, {
            type: mType === 'video' ? 'video' : mType === 'animated_gif' ? 'gif' : 'photo',
            url,
            thumbnailUrl: safeHttpLink(m.preview_image_url),
            width: Number.isFinite(Number(m.width)) ? Number(m.width) : undefined,
            height: Number.isFinite(Number(m.height)) ? Number(m.height) : undefined,
            altText: typeof m.alt_text === 'string' ? m.alt_text : undefined,
          });
        }
      }

      for (const row of rows) {
        const id = String(row.id || '').trim();
        if (!/^\d{15,20}$/.test(id) || seenIds.has(id)) continue;
        seenIds.add(id);
        const noteTweet = row.note_tweet as Record<string, unknown> | undefined;
        const rawText = String(noteTweet?.text || row.text || '');
        const pm = (row.public_metrics || {}) as Record<string, unknown>;
        const attachments = row.attachments as Record<string, unknown> | undefined;
        const mKeys = Array.isArray(attachments?.media_keys) ? (attachments.media_keys as string[]) : [];
        const media = mKeys.map((k) => mediaMap.get(k)).filter((x): x is TwitterMediaItem => Boolean(x));
        const ts = parseTimestampMs(row.created_at, id);

        const rawConvId =
          typeof row.conversation_id === 'string' && /^\d{15,20}$/.test(row.conversation_id.trim())
            ? row.conversation_id.trim()
            : undefined;
        tweets.push({
          id,
          conversationId: rawConvId,
          accountHandle: normalizeTwitterKey(accountKey),
          authorHandle: profile.handle || handle,
          authorName: profile.displayName || handle,
          authorAvatar: profile.avatarUrl,
          authorVerified: profile.verified,
          url: `https://x.com/${profile.handle || handle}/status/${id}`,
          text: cleanTweetText(rawText),
          createdAt: new Date(ts).toISOString(),
          createdTimestamp: ts,
          isNoteTweet: Boolean(noteTweet?.text),
          lang: typeof row.lang === 'string' ? row.lang : undefined,
          likes: Number(pm.like_count) || 0,
          retweets: Number(pm.retweet_count) || 0,
          replies: Number(pm.reply_count) || 0,
          quotes: Number.isFinite(Number(pm.quote_count)) ? Number(pm.quote_count) : undefined,
          bookmarks: Number.isFinite(Number(pm.bookmark_count)) ? Number(pm.bookmark_count) : undefined,
          views: Number.isFinite(Number(pm.impression_count)) ? Number(pm.impression_count) : undefined,
          media,
          sourceEngine: 'x-api-v2',
          fetchedAt: new Date().toISOString(),
        });
      }

      const metaObj = (body.meta || {}) as Record<string, unknown>;
      paginationToken =
        typeof metaObj.next_token === 'string' && metaObj.next_token.trim()
          ? metaObj.next_token.trim()
          : undefined;
      if (!paginationToken || rows.length === 0) break;
    }

    return { tweets, profile };
  } catch (err) {
    return { tweets: [], profile: null, error: describeNetworkError(err, 15_000) };
  }
}

async function discoverLiveTimelineViaJina(
  handle: string,
  forceFresh: boolean,
  shouldSkip?: () => { loggedOutShell?: boolean; authFailed?: boolean; error: string } | null,
  signal?: AbortSignal
): Promise<{
  posts: DiscoveredTimelinePost[];
  loggedOutShell?: boolean;
  authFailed?: boolean;
  error?: string;
}> {
  const jinaKey = (process.env.JINA_API_KEY || '').trim();
  const targetUrl = `https://r.jina.ai/https://x.com/${encodeURIComponent(handle)}`;
  let usePlainMarkdownFallback = false;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const preSkip = shouldSkip?.();
    if (preSkip) return { posts: [], ...preSkip };
    await waitForJinaSlot(signal);
    const postSkip = shouldSkip?.();
    if (postSkip) return { posts: [], ...postSkip };
    const headers: Record<string, string> = {
      'User-Agent': BROWSER_UA,
      Accept: 'text/plain, text/markdown, text/html, */*',
      'X-Timeout': '25',
    };
    if (!usePlainMarkdownFallback) {
      headers['X-Target-Selector'] = 'article';
    }
    if (jinaKey) {
      headers.Authorization = `Bearer ${jinaKey}`;
    }
    if (forceFresh && attempt === 0) {
      headers['X-No-Cache'] = 'true';
    } else {
      headers['X-Cache-Tolerance'] = '600';
    }

    try {
      const res = await fetchUrlBuffer(targetUrl, {
        timeoutMs: 28_000,
        maxBytes: 6 * 1024 * 1024,
        trustProxyDns: true,
        headers,
      });

      if (res.status === 401 || res.status === 402 || res.status === 403) {
        return {
          posts: [],
          authFailed: true,
          error: `Jina 鉴权或额度受限 (HTTP ${res.status})`,
        };
      }

      // Some X profiles render list items without `<article>` wrappers, causing Jina
      // `X-Target-Selector: article` to reply HTTP 422. Fall back once to plain Markdown.
      if (res.status === 422 && !usePlainMarkdownFallback && attempt === 0) {
        usePlainMarkdownFallback = true;
        continue;
      }

      if ((res.status === 429 || res.status >= 500) && attempt === 0) {
        if (!isMockedGlobalFetch()) await delay(3500);
        continue;
      }

      if (!res.ok) {
        return { posts: [], error: `实时时间线源 HTTP ${res.status}` };
      }

      const bodyText = res.body.toString('utf8');
      const looksHtml =
        /<article[\s>]/i.test(bodyText) ||
        /href="(?:https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com)?\/[A-Za-z0-9_]{1,20}\/status\/\d{15,20}/i.test(
          bodyText
        );
      const posts = looksHtml
        ? parseJinaProfileHtml(bodyText, handle)
        : parseJinaProfileMarkdown(bodyText, handle);
      if (posts.length === 0) {
        if (isXLoggedOutJsShell(bodyText)) {
          return {
            posts: [],
            loggedOutShell: true,
            error: jinaKey
              ? 'Jina 浏览器渲染仍返回未登录空壳'
              : '免费 Jina 返回未渲染空壳（需 JINA_API_KEY）',
          };
        }
        return { posts: [], error: '实时时间线未检出公开推文链接' };
      }
      return { posts };
    } catch (err) {
      if (attempt === 0) {
        await delay(2000);
        continue;
      }
      return { posts: [], error: describeNetworkError(err, 28_000) };
    }
  }

  return { posts: [], error: '实时时间线拉取超时' };
}

async function hydrateDiscoveredPost(
  post: DiscoveredTimelinePost,
  accountKey: string,
  accountDisplayHandle: string
): Promise<{ tweet: TwitterTweetItem | null; authorProfile: ExtractedProfilePatch | null }> {
  const meta = {
    isPinned: post.isPinned,
    isRepost: post.isRepost,
    repostedByHandle: post.isRepost ? accountDisplayHandle : undefined,
  };

  // Primary: FxTwitter full structured JSON (supports long note tweets, X articles, videos, quotes, views)
  try {
    const fxRes = await fetchJsonSafe(
      `https://api.fxtwitter.com/${encodeURIComponent(post.authorHandle)}/status/${encodeURIComponent(post.tweetId)}`,
      { timeoutMs: 14_000 }
    );
    if (fxRes.ok && fxRes.data) {
      const normalized = normalizeFxTwitterTweet(fxRes.data, accountKey, meta);
      if (normalized) return normalized;
    }
  } catch {
    // Fall through to Twitter syndication CDN
  }

  // Secondary: Official Twitter CDN single-tweet endpoint
  try {
    const token = computeSyndicationToken(post.tweetId);
    const cdnRes = await fetchJsonSafe(
      `https://cdn.syndication.twimg.com/tweet-result?id=${encodeURIComponent(post.tweetId)}&token=${encodeURIComponent(token)}`,
      { timeoutMs: 12_000 }
    );
    if (cdnRes.ok && cdnRes.data) {
      const cdnTweet = normalizeSyndicationCdnTweet(cdnRes.data, accountKey, meta);
      if (cdnTweet) return { tweet: cdnTweet, authorProfile: null };
    }
  } catch {
    // Fall through to HTML stub fallback
  }

  // Tertiary: Direct parsed HTML stub + Snowflake timestamp (guarantees zero data loss)
  if (post.fallbackText) {
    const ts = post.createdTimestamp || Date.now();
    return {
      tweet: {
        id: post.tweetId,
        accountHandle: normalizeTwitterKey(accountKey),
        authorHandle: post.authorHandle,
        authorName: post.authorHandle,
        url: `https://x.com/${post.authorHandle}/status/${post.tweetId}`,
        text: post.fallbackText,
        createdAt: new Date(ts).toISOString(),
        createdTimestamp: ts,
        isPinned: post.isPinned,
        isRepost: post.isRepost,
        repostedByHandle: meta.repostedByHandle,
        likes: 0,
        retweets: 0,
        replies: 0,
        media: [],
        sourceEngine: 'jina-html',
        fetchedAt: new Date().toISOString(),
      },
      authorProfile: null,
    };
  }

  return { tweet: null, authorProfile: null };
}

async function fetchSyndicationBackfill(
  handle: string,
  accountKey: string
): Promise<{ tweets: TwitterTweetItem[]; profile: ExtractedProfilePatch | null; rateLimited: boolean; error?: string }> {
  const now = Date.now();
  if (g.__twitterSyndicationCooldownUntil && now < g.__twitterSyndicationCooldownUntil) {
    return { tweets: [], profile: null, rateLimited: true, error: 'Syndication 冷却中' };
  }

  try {
    const res = await fetchUrlBuffer(
      `https://syndication.twitter.com/srv/timeline-profile/screen-name/${encodeURIComponent(handle)}`,
      {
        timeoutMs: 15_000,
        maxBytes: 6 * 1024 * 1024,
        trustProxyDns: true,
        headers: {
          'User-Agent': BROWSER_UA,
          Accept: 'text/html,application/xhtml+xml,*/*',
        },
      }
    );

    if (res.status === 429) {
      g.__twitterSyndicationCooldownUntil = Date.now() + SYNDICATION_COOLDOWN_MS;
      return { tweets: [], profile: null, rateLimited: true, error: 'Syndication HTTP 429' };
    }

    if (!res.ok) {
      return { tweets: [], profile: null, rateLimited: false, error: `Syndication HTTP ${res.status}` };
    }

    const html = res.body.toString('utf8');
    const parsed = parseSyndicationProfileHtml(html, accountKey, MAX_SYNDICATION_TWEETS_PER_ACCOUNT);
    return { tweets: parsed.tweets, profile: parsed.authorProfile, rateLimited: false };
  } catch (err) {
    return {
      tweets: [],
      profile: null,
      rateLimited: false,
      error: describeNetworkError(err, 15_000),
    };
  }
}

async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let cursor = 0;
  async function next() {
    while (cursor < items.length) {
      const idx = cursor++;
      out[idx] = await worker(items[idx]);
    }
  }
  const workers = Array.from({ length: Math.min(limit, items.length) }, () => next());
  await Promise.all(workers);
  return out;
}

function applyProfilePatch(acc: TwitterAccountConfig, patch: ExtractedProfilePatch | null): void {
  if (!patch) return;
  if (patch.handle) acc.handle = patch.handle;
  if (patch.displayName) acc.displayName = patch.displayName;
  if (patch.bio !== undefined) acc.bio = patch.bio;
  if (patch.avatarUrl) acc.avatarUrl = patch.avatarUrl;
  if (patch.bannerUrl) acc.bannerUrl = patch.bannerUrl;
  if (patch.website) acc.website = patch.website;
  if (patch.location) acc.location = patch.location;
  if (patch.followers !== undefined) acc.followers = patch.followers;
  if (patch.following !== undefined) acc.following = patch.following;
  if (patch.tweetsCount !== undefined) acc.tweetsCount = patch.tweetsCount;
  if (patch.verified !== undefined) acc.verified = patch.verified;
  if (patch.verificationType) acc.verificationType = patch.verificationType;
}

/* ============================================================================
 * Public Sync Orchestrators
 * ============================================================================ */

export function resolveTwitterSyncScope(
  dateScope: TwitterSyncDateScope = 'recent',
  todayDay = beijingDay()
): {
  dateScope: 'recent' | 'window';
  todayDay: string;
  yesterdayDay: string;
  minDay: string;
  allowedDays?: [string, string];
  earliestDay: string;
} {
  const { minDay } = getTwitterRollingWindow(todayDay);
  const { yesterdayDay, days } = getTwitterRoutineSyncDays(todayDay);
  if (dateScope === 'window') {
    return {
      dateScope: 'window',
      todayDay,
      yesterdayDay,
      minDay,
      earliestDay: minDay,
    };
  }
  return {
    dateScope: 'recent',
    todayDay,
    yesterdayDay,
    minDay,
    allowedDays: days,
    earliestDay: yesterdayDay,
  };
}

const INITIAL_SYNC_RETRY_DELAY_MS = 30 * 60_000;

interface AccountFetchOutcome {
  key: string;
  accountAddedAt: string;
  handle: string;
  unavailable: boolean;
  ok: boolean;
  status: 'ok' | 'partial' | 'error';
  strategy: string;
  tweets: TwitterTweetItem[];
  profilePatch: ExtractedProfilePatch | null;
  sawLiveChronological: boolean;
  todayDay: string;
  yesterdayDay: string;
  allowedDays?: [string, string];
  nowIso: string;
  error?: string;
}

async function fetchAccountSyncData(
  targetAccount: TwitterAccountConfig,
  existingTweetsByKey: Record<string, TwitterTweetItem>,
  options?: {
    forceFresh?: boolean;
    batchMode?: boolean;
    dateScope?: TwitterSyncDateScope;
    todayDay?: string;
    existingCountForAccount?: number;
    circuit?: TwitterBatchCircuit;
  }
): Promise<AccountFetchOutcome> {
  const key = targetAccount.key;
  const handle = targetAccount.handle;
  const resolvedScope = resolveTwitterSyncScope(options?.dateScope || 'recent', options?.todayDay);
  const { todayDay, yesterdayDay, minDay, allowedDays, earliestDay } = resolvedScope;
  const allowedDaySet = allowedDays ? new Set<string>(allowedDays) : null;
  const startTimeIso = new Date(beijingWindowUtcMs(earliestDay).startMs).toISOString();

  const matchesScope = (t: Pick<TwitterTweetItem, 'createdTimestamp' | 'createdAt'>): boolean => {
    const d = tweetBeijingDay(t);
    if (!d || d < minDay || d > todayDay) return false;
    return allowedDaySet ? allowedDaySet.has(d) : true;
  };

  const existingCountForAccount =
    typeof options?.existingCountForAccount === 'number'
      ? options.existingCountForAccount
      : Object.values(existingTweetsByKey).filter((t) => t.accountHandle === key).length;
  const forceFresh = options?.forceFresh !== false;
  const batchMode = options?.batchMode === true;

  const collectedTweets: TwitterTweetItem[] = [];
  const seenCollectedIds = new Set<string>();
  const pushInScope = (candidates: TwitterTweetItem[]): number => {
    let added = 0;
    for (const t of candidates) {
      if (!matchesScope(t) || seenCollectedIds.has(t.id)) continue;
      seenCollectedIds.add(t.id);
      collectedTweets.push(t);
      added += 1;
    }
    return added;
  };

  let profilePatch: ExtractedProfilePatch | null = null;
  const strategiesUsed: string[] = [];
  const errors: string[] = [];
  let sawLiveChronological = false;
  let accountUnavailable = false;
  let droppedHydrationCount = 0;
  let sawLoggedOutShell = false;
  let sawSyndicationRateLimit = false;
  const circuit = options?.circuit;
  const jinaKey = (process.env.JINA_API_KEY || '').trim();

  // Tier 0: Official X API v2 if bearer token is configured
  const xBearerToken = (process.env.X_BEARER_TOKEN || process.env.TWITTER_BEARER_TOKEN || '').trim();
  if (xBearerToken) {
    const official = await fetchViaOfficialXApiV2(handle, key, xBearerToken, startTimeIso);
    if (official.profile) profilePatch = official.profile;
    if (!official.error && (official.tweets.length > 0 || official.profile)) {
      pushInScope(official.tweets);
      strategiesUsed.push('x-api-v2');
      sawLiveChronological = true;
    } else if (official.error) {
      errors.push(official.error);
    }
  }

  // Tier 1 (FAST PATH): Direct X.com SSR Relay JSON (1 HTTP GET = full profile + chronological tweets + media + quotes + X articles!)
  if (!sawLiveChronological) {
    if (circuit?.xDirectShellTripped) {
      sawLoggedOutShell = true;
      errors.push('X 直连返回未登录 JS 空壳');
    } else {
      const direct = await fetchViaXDirectSsr(handle, key);
      if (direct.profile) {
        profilePatch = { ...(profilePatch || {}), ...direct.profile };
      }
      if (direct.unavailableReason) {
        accountUnavailable = true;
        errors.push(direct.unavailableReason);
      }
      if (direct.tweets.length > 0) {
        if (circuit) {
          circuit.xDirectConsecutiveShellHits = 0;
        }
        pushInScope(direct.tweets);
        strategiesUsed.push('x-ssr-direct');
        sawLiveChronological = true;

        // For ultra-prolific accounts whose single SSR page did not even reach before earliestDay
        // (e.g. >= 15 tweets posted across yesterday+today), opportunistically supplement via Syndication
        // when not on cooldown so earlier yesterday tweets are not clipped off the bottom of page 1.
        const nonPinnedDirect = direct.tweets.filter((t) => !t.isPinned);
        const oldestNonPinnedDay = nonPinnedDirect.reduce<string>((oldest, t) => {
          const d = tweetBeijingDay(t);
          if (!d) return oldest;
          return !oldest || d < oldest ? d : oldest;
        }, '');
        if (
          nonPinnedDirect.length >= 15 &&
          Boolean(oldestNonPinnedDay) &&
          oldestNonPinnedDay >= earliestDay
        ) {
          const synSup = await fetchSyndicationBackfill(handle, key);
          if (synSup.tweets.length > 0 && pushInScope(synSup.tweets) > 0) {
            strategiesUsed.push('twitter-syndication');
          }
        }
      } else {
        if (direct.loggedOutShell) {
          sawLoggedOutShell = true;
          if (circuit) {
            circuit.xDirectConsecutiveShellHits += 1;
            if (circuit.xDirectConsecutiveShellHits >= X_DIRECT_SHELL_TRIP_THRESHOLD) {
              circuit.xDirectShellTripped = true;
            }
          }
        }
        if (direct.error) {
          errors.push(direct.error);
        }
      }
    }
  }

  // Tier 2 (FALLBACK): Jina Reader HTML + FxTwitter/CDN hydration ONLY if Direct X SSR failed on a valid account
  const hasResolvedEmptyProfile = Boolean(profilePatch && profilePatch.tweetsCount === 0);
  if (!sawLiveChronological && !accountUnavailable && !hasResolvedEmptyProfile) {
    const shouldTryJina = !batchMode || !profilePatch || errors.length > 0;
    if (shouldTryJina) {
      if (circuit?.jinaAuthFailed) {
        errors.push(circuit.jinaAuthFailed);
      } else if (!jinaKey && circuit?.jinaFreeShellTripped) {
        sawLoggedOutShell = true;
        errors.push('免费 Jina 返回未渲染空壳（需 JINA_API_KEY）');
      } else {
        const discovered = await discoverLiveTimelineViaJina(
          handle,
          forceFresh,
          () => {
            if (circuit?.jinaAuthFailed) {
              return { authFailed: true, error: circuit.jinaAuthFailed };
            }
            if (!jinaKey && circuit?.jinaFreeShellTripped) {
              return { loggedOutShell: true, error: '免费 Jina 返回未渲染空壳（需 JINA_API_KEY）' };
            }
            return null;
          },
          circuit?.jinaAbortController.signal
        );
        if (discovered.posts.length > 0) {
          if (circuit) {
            circuit.jinaFreeConsecutiveShellHits = 0;
          }
          // Filter discovered posts by Snowflake date BEFORE hydrating via FxTwitter!
          const inScopePosts = discovered.posts.filter((p) =>
            matchesScope({ createdTimestamp: p.createdTimestamp, createdAt: '' })
          );
          const nowMs = Date.now();
          const REHYDRATE_TTL_MS = 12 * 60 * 60 * 1000;
          const toHydrate: DiscoveredTimelinePost[] = [];

          for (let idx = 0; idx < inScopePosts.length; idx += 1) {
            const post = inScopePosts[idx];
            const existing = existingTweetsByKey[tweetStorageKey(key, post.tweetId)];
            const recentlyHydrated =
              existing &&
              (existing.sourceEngine === 'jina-fxtwitter' || existing.sourceEngine === 'x-ssr-direct') &&
              nowMs - (Date.parse(existing.fetchedAt) || 0) < REHYDRATE_TTL_MS;

            if (recentlyHydrated && idx > 1 && existing.authorAvatar) {
              pushInScope([
                {
                  ...existing,
                  isPinned: post.isPinned,
                  fetchedAt: new Date(nowMs).toISOString(),
                },
              ]);
            } else {
              toHydrate.push(post);
            }
          }

          const hydrated = await runWithConcurrency(
            toHydrate,
            HYDRATE_CONCURRENCY,
            (post) => hydrateDiscoveredPost(post, key, handle)
          );
          for (const h of hydrated) {
            if (h.tweet) {
              pushInScope([h.tweet]);
            } else {
              droppedHydrationCount += 1;
            }
            if (
              !profilePatch &&
              h.authorProfile &&
              h.authorProfile.handle?.toLowerCase() === key
            ) {
              profilePatch = h.authorProfile;
            }
          }
          strategiesUsed.push('live-chronological');
          sawLiveChronological = true;
        } else {
          if (discovered.authFailed && circuit && discovered.error) {
            circuit.jinaAuthFailed = discovered.error;
            abortBatchJinaQueue(circuit);
          }
          if (discovered.loggedOutShell) {
            sawLoggedOutShell = true;
            if (!jinaKey && circuit) {
              circuit.jinaFreeConsecutiveShellHits += 1;
              if (circuit.jinaFreeConsecutiveShellHits >= JINA_FREE_SHELL_TRIP_THRESHOLD) {
                circuit.jinaFreeShellTripped = true;
                abortBatchJinaQueue(circuit);
              }
            }
          }
          if (discovered.error) {
            errors.push(discovered.error);
          }
        }
      }
    }
  }

  // Tier 3 (SECONDARY FALLBACK): Official Twitter Syndication ONLY when live chronological failed
  if (!sawLiveChronological && !accountUnavailable && !hasResolvedEmptyProfile) {
    if (circuit?.syndicationRateLimited) {
      sawSyndicationRateLimit = true;
    } else {
      const syn = await fetchSyndicationBackfill(handle, key);
      if (syn.tweets.length > 0) {
        pushInScope(syn.tweets);
        strategiesUsed.push('twitter-syndication');
        sawLiveChronological = true;
      } else if (syn.rateLimited) {
        sawSyndicationRateLimit = true;
        if (circuit) circuit.syndicationRateLimited = true;
      } else if (syn.error) {
        errors.push(syn.error);
      }
      if (!profilePatch && syn.profile) {
        profilePatch = syn.profile;
      }
    }
  }

  // Profile enrichment via FxTwitter ONLY when needed; skip redundant lookups for already-populated accounts
  // when live timelines failed, and never treat a third-party 404 as proof that an established account is banned.
  const hasStoredProfile = Boolean(
    targetAccount.avatarUrl && targetAccount.followers !== undefined
  );
  const hasStoredHistory =
    existingCountForAccount > 0 ||
    Boolean(targetAccount.lastSyncedAt) ||
    Boolean(targetAccount.avatarUrl) ||
    targetAccount.followers !== undefined;
  const needsProfileEnrichment =
    !accountUnavailable &&
    !hasStoredProfile &&
    (!profilePatch || !profilePatch.avatarUrl || profilePatch.followers === undefined);

  if (needsProfileEnrichment) {
    const profRes = await fetchFxTwitterProfile(handle);
    if (profRes.profile) {
      profilePatch = { ...(profilePatch || {}), ...profRes.profile };
    } else if (
      profRes.notFound &&
      !sawLiveChronological &&
      !hasResolvedEmptyProfile &&
      !hasStoredHistory &&
      !sawLoggedOutShell
    ) {
      accountUnavailable = true;
      if (profRes.error) errors.push(profRes.error);
    }
  }

  const nowIso = new Date().toISOString();
  const strategy = strategiesUsed.join('+') || 'none';
  if (droppedHydrationCount > 0) {
    errors.push(`${droppedHydrationCount} 条推文未能补全正文已跳过`);
  }
  // An account that connected cleanly via live timeline (with 0 dropped tweets) is OK;
  // if any discovered in-scope tweets failed both hydration endpoints and had no fallback text,
  // mark the sync as 'partial' so the loss is surfaced transparently instead of hidden behind green OK.
  const baseOk = !accountUnavailable && (sawLiveChronological || hasResolvedEmptyProfile);
  const ok = baseOk && droppedHydrationCount === 0;
  const status: 'ok' | 'partial' | 'error' = ok
    ? 'ok'
    : (baseOk || existingCountForAccount > 0 || (profilePatch && !accountUnavailable))
      ? 'partial'
      : 'error';
  let errorText: string | undefined;
  if (!ok) {
    if (!accountUnavailable && sawLoggedOutShell && !sawLiveChronological) {
      if (!xBearerToken && !jinaKey) {
        errorText = `X 已关闭未登录时间线（直连与免费 Jina 均返回 JS 空壳${
          sawSyndicationRateLimit ? '，Syndication 限流 429' : ''
        }）；请在 .env.local 配置 X_BEARER_TOKEN 或 JINA_API_KEY`;
      } else if (circuit?.jinaAuthFailed) {
        errorText = `X 直连返回未登录空壳，且 ${circuit.jinaAuthFailed}；请检查 JINA_API_KEY 或配置 X_BEARER_TOKEN`;
      } else if (!xBearerToken) {
        errorText = `X 直连返回未登录空壳，Jina 浏览器通道未检出公开推文${
          sawSyndicationRateLimit ? '（Syndication 限流 429）' : ''
        }；建议配置官方 X_BEARER_TOKEN`;
      }
    }
    if (!errorText) {
      const uniqueErrors = Array.from(new Set(errors.filter(Boolean)));
      errorText = uniqueErrors.join('；') || '暂未能连接到该账号时间线';
    }
  }

  return {
    key,
    accountAddedAt: targetAccount.addedAt,
    unavailable: accountUnavailable,
    handle: profilePatch?.handle || handle,
    ok,
    status,
    strategy,
    tweets: collectedTweets,
    profilePatch,
    sawLiveChronological,
    todayDay,
    yesterdayDay,
    allowedDays,
    nowIso,
    error: errorText,
  };
}

function applyAccountFetchToStore(
  store: { accounts: TwitterAccountConfig[]; tweetsByKey: Record<string, TwitterTweetItem> } & Parameters<typeof mergeAccountTweets>[0],
  outcome: AccountFetchOutcome,
  skipGlobalPrune = false
): AccountSyncResult {
  const acc = store.accounts.find((a) => a.key === outcome.key && a.addedAt === outcome.accountAddedAt);
  if (!acc) {
    return {
      key: outcome.key,
      handle: outcome.handle,
      ok: false,
      status: 'error',
      strategy: outcome.strategy,
      fetchedCount: outcome.tweets.length,
      newCount: 0,
      newByDay: {},
      todayNewCount: 0,
      yesterdayNewCount: 0,
      totalStoredCount: 0,
      error: outcome.error,
    };
  }

  applyProfilePatch(acc, outcome.profilePatch);
  const mergeResult = mergeAccountTweets(store, outcome.key, outcome.tweets, {
    clearUnseenPinned: outcome.sawLiveChronological && !outcome.allowedDays,
    allowedDays: outcome.allowedDays,
    todayDay: outcome.todayDay,
    skipGlobalPrune,
  });

  if (acc.pendingInitialSync && !outcome.allowedDays) {
    if (outcome.ok || outcome.unavailable) {
      delete acc.pendingInitialSync;
      delete acc.initialSyncRetryAt;
    } else {
      acc.initialSyncRetryAt = new Date(Date.now() + INITIAL_SYNC_RETRY_DELAY_MS).toISOString();
    }
  }
  acc.lastAttemptedAt = outcome.nowIso;
  if (outcome.ok) acc.lastSyncedAt = outcome.nowIso;
  acc.lastSyncStatus = outcome.status;
  acc.lastSyncStrategy = outcome.strategy;
  acc.lastError = outcome.error;
  acc.lastNewCount = mergeResult.newCount;
  acc.newestTweetAt = mergeResult.newestTweetAt;

  const todayNewCount = mergeResult.newByDay[outcome.todayDay] || 0;
  const yesterdayNewCount = mergeResult.newByDay[outcome.yesterdayDay] || 0;

  return {
    key: outcome.key,
    handle: acc.handle,
    ok: outcome.ok,
    status: outcome.status,
    strategy: outcome.strategy,
    fetchedCount: outcome.tweets.length,
    newCount: mergeResult.newCount,
    newByDay: mergeResult.newByDay,
    todayNewCount,
    yesterdayNewCount,
    totalStoredCount: mergeResult.totalForAccount,
    newestTweetAt: mergeResult.newestTweetAt,
    error: outcome.error,
  };
}

export async function syncSingleTwitterAccount(
  rawHandleOrKey: string,
  options?: {
    forceFresh?: boolean;
    recordLog?: boolean;
    scope?: 'single' | 'add' | 'all' | 'auto';
    dateScope?: TwitterSyncDateScope;
  }
): Promise<AccountSyncResult> {
  const key = normalizeTwitterKey(rawHandleOrKey);
  const storeSnapshot = await initializeTwitterStreamStore();
  const targetAccount = storeSnapshot.accounts.find((a) => a.key === key);
  if (!targetAccount) {
    return {
      key,
      handle: rawHandleOrKey,
      ok: false,
      status: 'error',
      strategy: 'none',
      fetchedCount: 0,
      newCount: 0,
      newByDay: {},
      todayNewCount: 0,
      yesterdayNewCount: 0,
      totalStoredCount: 0,
      error: `未找到监听账号 @${rawHandleOrKey}`,
    };
  }

  const resolvedDateScope: TwitterSyncDateScope =
    options?.dateScope || (options?.scope === 'add' ? 'window' : 'recent');
  const outcome = await fetchAccountSyncData(targetAccount, storeSnapshot.tweetsByKey, {
    forceFresh: options?.forceFresh,
    batchMode: false,
    dateScope: resolvedDateScope,
  });

  return mutateTwitterStreamStore((store) => {
    const res = applyAccountFetchToStore(store, outcome);
    if (options?.recordLog) {
      const totalUnique = new Set(Object.values(store.tweetsByKey).map((t) => t.id)).size;
      const retentionMonths = resolveTwitterRetentionMonths();
      const scopeDesc =
        resolvedDateScope === 'window'
          ? `补齐近 ${retentionMonths} 月归档`
          : `同步今日(${outcome.todayDay})+补全昨日(${outcome.yesterdayDay})`;
      appendTwitterSyncLog(store, {
        at: outcome.nowIso,
        scope: options.scope || 'single',
        targetHandle: res.handle,
        accountsSynced: res.ok ? 1 : 0,
        accountsFailed: res.ok ? 0 : 1,
        newTweets: res.newCount,
        totalTweets: totalUnique,
        note: res.ok ? `${scopeDesc} · ${res.strategy}` : res.error,
      });
    }
    return res;
  });
}

export async function syncAllTwitterAccounts(options?: {
  forceFresh?: boolean;
  scope?: 'all' | 'auto' | 'add';
  dateScope?: TwitterSyncDateScope;
  onlyUnsynced?: boolean;
  onlyFailed?: boolean;
  category?: string;
  maxAccounts?: number;
  keys?: string[];
}): Promise<{
  alreadyRunning: boolean;
  cancelled?: boolean;
  results: AccountSyncResult[];
  newTweets: number;
  todayNewTweets: number;
  yesterdayNewTweets: number;
  syncedCount: number;
  failedCount: number;
}> {
  const currentState = getTwitterSyncState();
  if (currentState.running) {
    return {
      alreadyRunning: true,
      results: [],
      newTweets: 0,
      todayNewTweets: 0,
      yesterdayNewTweets: 0,
      syncedCount: 0,
      failedCount: 0,
    };
  }

  const scope = options?.scope || 'all';
  updateTwitterSyncState({
    running: true,
    cancelRequested: false,
    scope,
    startedAt: new Date().toISOString(),
    currentHandle: undefined,
    completedCount: 0,
    totalCount: 0,
    newTweetsSoFar: 0,
    todayNewTweetsSoFar: 0,
    yesterdayNewTweetsSoFar: 0,
    lastError: undefined,
  });

  try {
    const resolvedScope = resolveTwitterSyncScope(options?.dateScope || (scope === 'add' ? 'window' : 'recent'));
    const { dateScope, todayDay, yesterdayDay } = resolvedScope;
    const initialStore = await initializeTwitterStreamStore();
    const enabledAccounts = initialStore.accounts.filter((a) => a.enabled);
    let targetAccounts = scope === 'add'
      ? enabledAccounts.filter((account) => isTwitterInitialSyncDue(account))
      : enabledAccounts;
    if (options?.keys) {
      const keySet = new Set(options.keys.map((k) => normalizeTwitterKey(k)));
      targetAccounts = targetAccounts.filter((a) => keySet.has(a.key));
    }
    if (options?.category && options.category.trim()) {
      const cat = options.category.trim();
      targetAccounts = targetAccounts.filter((a) => (a.category || '自定义关注') === cat);
    }
    if (options?.onlyUnsynced) {
      targetAccounts = targetAccounts.filter((a) => !a.lastSyncedAt);
    }
    if (options?.onlyFailed) {
      targetAccounts = targetAccounts.filter(
        (a) => a.lastSyncStatus === 'error' || a.lastSyncStatus === 'partial'
      );
    }
    if (
      scope === 'auto' &&
      !options?.forceFresh &&
      !options?.onlyUnsynced &&
      !options?.onlyFailed &&
      !options?.keys
    ) {
      const nowMs = Date.now();
      targetAccounts = targetAccounts.filter((a) => {
        if (a.lastSyncStatus !== 'ok' || !a.lastSyncedAt) return true;
        const lastMs = Date.parse(a.lastSyncedAt);
        if (!Number.isFinite(lastMs)) return true;
        return nowMs - lastMs >= AUTO_SYNC_COOLDOWN_MS;
      });
    }

    // Give accounts awaiting their first success priority and rotate older attempts first.
    targetAccounts = [...targetAccounts].sort((a, b) =>
      Number(Boolean(a.lastSyncedAt)) - Number(Boolean(b.lastSyncedAt)) ||
      (Date.parse(a.lastAttemptedAt || '') || 0) - (Date.parse(b.lastAttemptedAt || '') || 0)
    );

    if (options?.maxAccounts && options.maxAccounts > 0) {
      targetAccounts = targetAccounts.slice(0, Math.round(options.maxAccounts));
    }

    updateTwitterSyncState({
      currentHandle: targetAccounts[0]?.handle,
      totalCount: targetAccounts.length,
    });

    const results: AccountSyncResult[] = [];
    const successfulAccounts = new Map<string, string>();
    const pendingBuffer: AccountFetchOutcome[] = [];
    let newTweets = 0;
    let todayNewTweets = 0;
    let yesterdayNewTweets = 0;
    let syncedCount = 0;
    let failedCount = 0;
    let cancelled = false;
    let lastFlushMs = Date.now();
    let flushPromise: Promise<void> | undefined;

    const flushPending = (force = false): Promise<void> => {
      if (flushPromise) return flushPromise;
      if (pendingBuffer.length === 0 || (!force && pendingBuffer.length < BATCH_FLUSH_SIZE &&
          Date.now() - lastFlushMs < BATCH_FLUSH_INTERVAL_MS)) return Promise.resolve();

      const batch = pendingBuffer.slice();
      flushPromise = (async () => {
        const applied = await mutateTwitterStreamStore((store) =>
          batch.map((outcome) => applyAccountFetchToStore(store, outcome, true))
        );
        // Only acknowledge this prefix after its archive and metadata have been written.
        pendingBuffer.splice(0, batch.length);
        for (const [i, res] of applied.entries()) {
          results.push(res);
          newTweets += res.newCount;
          todayNewTweets += res.todayNewCount ?? 0;
          yesterdayNewTweets += res.yesterdayNewCount ?? 0;
          if (res.ok) {
            syncedCount += 1;
            successfulAccounts.set(res.key, batch[i].accountAddedAt);
          } else {
            failedCount += 1;
          }
        }
        updateTwitterSyncState({
          completedCount: results.length,
          newTweetsSoFar: newTweets,
          todayNewTweetsSoFar: todayNewTweets,
          yesterdayNewTweetsSoFar: yesterdayNewTweets,
        });
        lastFlushMs = Date.now();
        flushPromise = undefined;
      })();
      // A rejected flush stays latched so every worker stops at its next checkpoint.
      return flushPromise;
    };

    const existingCountByHandle = new Map<string, number>();
    for (const t of Object.values(initialStore.tweetsByKey)) {
      existingCountByHandle.set(
        t.accountHandle,
        (existingCountByHandle.get(t.accountHandle) || 0) + 1
      );
    }

    let cursor = 0;
    const workerCount = Math.min(BATCH_SYNC_CONCURRENCY, Math.max(1, targetAccounts.length));
    const batchCircuit = createBatchCircuit();

    async function worker(): Promise<void> {
      while (cursor < targetAccounts.length) {
        if (isTwitterSyncCancelRequested()) {
          cancelled = true;
          return;
        }
        const acc = targetAccounts[cursor++];
        updateTwitterSyncState({ currentHandle: acc.handle });

        const outcome = await fetchAccountSyncData(acc, initialStore.tweetsByKey, {
          forceFresh: options?.forceFresh ?? scope !== 'auto',
          batchMode: true,
          dateScope,
          todayDay,
          existingCountForAccount: existingCountByHandle.get(acc.key) || 0,
          circuit: batchCircuit,
        });

        pendingBuffer.push(outcome);
        await flushPending(false);
      }
    }

    const workers = await Promise.allSettled(Array.from({ length: workerCount }, () => worker()));
    await flushPending(true);
    const failure = workers.find((result) => result.status === 'rejected');
    if (failure) throw failure.reason;

    const finishedMs = Date.now();
    const finishedIso = new Date(finishedMs).toISOString();
    const hasPendingInitialSync = await mutateTwitterStreamStore((store) => {
      cancelled ||= isTwitterSyncCancelRequested();
      const currentEnabled = store.accounts.filter((account) => account.enabled);
      const completeFullSync = scope !== 'add' && !cancelled &&
        !options?.category?.trim() && !options?.onlyUnsynced && !options?.onlyFailed && !options?.keys && !options?.maxAccounts &&
        currentEnabled.length > 0 && currentEnabled.every(
          (account) => successfulAccounts.get(account.key) === account.addedAt
        );
      if (completeFullSync) store.lastFullSyncAt = finishedIso;
      if (scope === 'auto' && results.length > 0) store.schedule.lastAutoRunAt = finishedIso;
      // An automatic attempt consumes the due slot even if it was interrupted.
      const automaticSlotDue = scope === 'auto' &&
        !(Date.parse(store.schedule.nextAutoRunAt || '') > finishedMs);
      if (completeFullSync || automaticSlotDue) {
        store.schedule.nextAutoRunAt = new Date(finishedMs + store.schedule.intervalMinutes * 60_000).toISOString();
      }
      if (cancelled && scope === 'add') {
        const stopped = new Map(targetAccounts.map((account) => [account.key, account.addedAt]));
        for (const account of store.accounts) {
          if (stopped.get(account.key) === account.addedAt) {
            delete account.pendingInitialSync;
            delete account.initialSyncRetryAt;
          }
        }
      }

      const totalUnique = new Set(Object.values(store.tweetsByKey).map((t) => t.id)).size;
      const retentionMonths = resolveTwitterRetentionMonths();
      const scopeTagBase =
        dateScope === 'window'
          ? `近 ${retentionMonths} 月归档窗`
          : `今日(${todayDay})+补全昨日(${yesterdayDay})`;
      const scopeTag = options?.onlyFailed ? `失败重试 · ${scopeTagBase}` : scopeTagBase;
      const deltaSummary =
        dateScope === 'window'
          ? `新增 +${newTweets}`
          : `新增 +${newTweets}（今日 +${todayNewTweets} / 补全昨日 +${yesterdayNewTweets}）`;
      const completedLabel = failedCount === 0 ? '同步完成' : syncedCount > 0 ? '部分完成' : '同步失败';
      const circuitHint =
        !cancelled && batchCircuit.jinaAuthFailed && failedCount > 0
          ? ` · ${batchCircuit.jinaAuthFailed}`
          : !cancelled &&
              failedCount > syncedCount &&
              (batchCircuit.xDirectShellTripped || batchCircuit.jinaFreeShellTripped)
            ? ' · X 未登录空壳熔断（需配置 X_BEARER_TOKEN 或 JINA_API_KEY）'
            : '';
      appendTwitterSyncLog(store, {
        at: finishedIso,
        scope,
        accountsSynced: syncedCount,
        accountsFailed: failedCount,
        newTweets,
        totalTweets: totalUnique,
        note: cancelled
          ? `已手动停止（${scopeTag} · 完成 ${syncedCount + failedCount}/${targetAccounts.length}）`
          : `${scopeTag}${completedLabel}（连通 ${syncedCount}/${targetAccounts.length}，${deltaSummary}${circuitHint}）`,
      });
      return store.accounts.some((account) => isTwitterInitialSyncDue(account));
    });

    updateTwitterSyncState({
      running: false,
      cancelRequested: false,
      scope: 'idle',
      currentHandle: undefined,
      completedCount: results.length,
      totalCount: targetAccounts.length,
      newTweetsSoFar: newTweets,
      todayNewTweetsSoFar: todayNewTweets,
      yesterdayNewTweetsSoFar: yesterdayNewTweets,
      lastFinishedAt: finishedIso,
    });

    if (hasPendingInitialSync && !cancelled) {
      const followUp = syncAllTwitterAccounts({ scope: 'add' }).catch((err) => {
        console.warn('[TwitterStream] 新增账号补齐失败:', err);
      });
      if (scope === 'auto') {
        await followUp;
      } else {
        void followUp;
      }
    }

    return {
      alreadyRunning: false,
      cancelled,
      results,
      newTweets,
      todayNewTweets,
      yesterdayNewTweets,
      syncedCount,
      failedCount,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    updateTwitterSyncState({
      running: false,
      cancelRequested: false,
      scope: 'idle',
      currentHandle: undefined,
      lastError: errMsg,
    });
    throw err;
  }
}
