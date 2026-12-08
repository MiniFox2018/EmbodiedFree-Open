import { isEmbodiedMatch } from '@/lib/digest/embodied-match';
import { NgramIndex } from '@/lib/ngram-index';
import { normalizeTwitterKey } from './defaults';
import type {
  TwitterAccountSummary,
  TwitterDayBucket,
  TwitterFilterCounts,
  TwitterMonthSummary,
  TwitterSearchHit,
  TwitterStreamFilter,
  TwitterStreamPayload,
  TwitterStreamSort,
  TwitterStreamStore,
  TwitterTweetItem,
} from './types';
import type { TwitterDigestBriefResult } from './digest-brief';

export interface StaticTwitterStoreBundle extends TwitterStreamStore {
  snapshotDay: string;
}

const BEIJING_OFFSET_MS = 8 * 3600 * 1000;
const ZH_WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function beijingDayFromMs(tsMs: number): string {
  if (!Number.isFinite(tsMs) || tsMs <= 0) return '';
  const d = new Date(tsMs + BEIJING_OFFSET_MS);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

function shiftDay(day: string, deltaDays: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + deltaDays));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

function tweetBeijingDay(tweet: Pick<TwitterTweetItem, 'createdTimestamp' | 'createdAt'>): string {
  const ts =
    typeof tweet.createdTimestamp === 'number' && tweet.createdTimestamp > 0
      ? tweet.createdTimestamp
      : Date.parse(tweet.createdAt || '');
  return beijingDayFromMs(ts);
}

function listMonthDays(month: string): string[] {
  const [y, m] = month.split('-').map(Number);
  if (!y || !m) return [];
  const totalDays = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const out: string[] = [];
  for (let d = 1; d <= totalDays; d++) {
    out.push(`${y}-${pad2(m)}-${pad2(d)}`);
  }
  return out;
}

function weekdayZh(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  return ZH_WEEKDAYS[dt.getUTCDay()] || '';
}

function formatMonthLabelZh(month: string): { label: string; shortLabel: string } {
  const [y, m] = month.split('-');
  const mNum = Number(m);
  return {
    label: `${y} 年 ${mNum} 月`,
    shortLabel: `${mNum}月`,
  };
}

function getRollingWindow(todayDay: string) {
  const [y, m] = todayDay.split('-').map(Number);
  const months: string[] = [];
  for (let offset = 2; offset >= 0; offset--) {
    const dt = new Date(Date.UTC(y, m - 1 - offset, 1));
    months.push(`${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}`);
  }
  const minDay = `${months[0]}-01`;
  const nextMonthDt = new Date(Date.UTC(y, m, 1));
  const nextPruneDay = `${nextMonthDt.getUTCFullYear()}-${pad2(nextMonthDt.getUTCMonth() + 1)}-01`;
  const days: string[] = [];
  let cursor = minDay;
  while (cursor <= todayDay) {
    days.push(cursor);
    cursor = shiftDay(cursor, 1);
  }
  return {
    todayDay,
    minDay,
    currentMonth: todayDay.slice(0, 7),
    months,
    nextPruneDay,
    days,
  };
}

const INTERNAL_HOSTS = new Set([
  'x.com',
  'www.x.com',
  'twitter.com',
  'www.twitter.com',
  't.co',
  'pic.twitter.com',
  'pic.x.com',
]);

const CODE_PAPER_HOST_RE =
  /(?:^|\.)(?:github\.com|arxiv\.org|huggingface\.co|hf\.co|openreview\.net|paperswithcode\.com|zenodo\.org|colab\.research\.google\.com|kaggle\.com|pypi\.org|npmjs\.com|gitlab\.com|modelscope\.cn)$/i;

const CODE_PAPER_TEXT_RE =
  /\b(?:arxiv[:.\s]?\d{4}\.\d{4,5}|github\.com\/[\w.-]+\/[\w.-]+|huggingface\.co\/[\w.-]+|open[- ]?source(?:d)?\s+(?:code|weights|model|dataset|checkpoint|repo)|release(?:d|ing)?\s+(?:the\s+)?(?:code|weights|checkpoint|dataset|paper)|technical\s+report|whitepaper)\b|开源(?:代码|权重|模型|数据集)|技术报告|论文链接|arXiv/i;

const INLINE_URL_RE = /https?:\/\/[^\s<>()]+/gi;

const SYNONYMS: ReadonlyArray<readonly string[]> = [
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

const SYNONYM_MAP = (() => {
  const m = new Map<string, string[]>();
  for (const g of SYNONYMS) {
    const norm = g.map((x) => x.normalize('NFKC').toLowerCase());
    for (const t of norm) m.set(t, norm);
  }
  return m;
})();

function extractExternalUrls(tweet: TwitterTweetItem): string[] {
  const urls: string[] = [];
  const seen = new Set<string>();
  const push = (raw?: string) => {
    if (!raw) return;
    const cleaned = raw.trim().replace(/[.,;:!?)\]"'»]+$/, '');
    if (!/^https?:\/\//i.test(cleaned)) return;
    try {
      const u = new URL(cleaned);
      if (INTERNAL_HOSTS.has(u.hostname.toLowerCase())) return;
      const href = u.toString();
      if (!seen.has(href)) {
        seen.add(href);
        urls.push(href);
      }
    } catch {
      // ignore
    }
  };
  for (const l of tweet.externalLinks || []) push(l.url);
  const combined = tweet.quote?.text ? `${tweet.text || ''}\n${tweet.quote.text}` : tweet.text || '';
  if (combined.includes('http')) {
    for (const m of combined.match(INLINE_URL_RE) || []) push(m);
  }
  return urls;
}

function isTweetEmbodied(tweet: TwitterTweetItem): boolean {
  const nlIdx = (tweet.text || '').indexOf('\n');
  const headline = tweet.article?.title || (nlIdx === -1 ? tweet.text : tweet.text.slice(0, nlIdx));
  const body = [
    tweet.text,
    tweet.quote?.text || '',
    tweet.article?.previewText || '',
    ...(tweet.externalLinks || []).map((l) => `${l.display || ''} ${l.url}`),
  ]
    .filter(Boolean)
    .join('\n');
  return isEmbodiedMatch(headline, body);
}

function isTweetCodeOrPaper(tweet: TwitterTweetItem): boolean {
  for (const href of extractExternalUrls(tweet)) {
    try {
      if (CODE_PAPER_HOST_RE.test(new URL(href).hostname.toLowerCase())) return true;
    } catch {
      // ignore
    }
  }
  return CODE_PAPER_TEXT_RE.test(`${tweet.text || ''}\n${tweet.quote?.text || ''}\n${tweet.article?.title || ''}`);
}

function isTweetHasLinks(tweet: TwitterTweetItem): boolean {
  return Boolean(tweet.article) || extractExternalUrls(tweet).length > 0;
}

function isTweetHasMedia(tweet: TwitterTweetItem): boolean {
  return Boolean((tweet.media && tweet.media.length > 0) || (tweet.quote?.media && tweet.quote.media.length > 0));
}

function isTweetHasVideo(tweet: TwitterTweetItem): boolean {
  const hasVid = (list?: TwitterTweetItem['media']) => Boolean(list?.some((m) => m.type === 'video' || m.type === 'gif'));
  return hasVid(tweet.media) || hasVid(tweet.quote?.media);
}

function isTweetHighlight(tweet: TwitterTweetItem): boolean {
  return Boolean(tweet.isPinned || tweet.isNoteTweet || tweet.quote || tweet.article);
}

function computeSignalScore(tweet: TwitterTweetItem): number {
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
  return Math.round(score * 100) / 100;
}

function parseQuery(rawQuery: string) {
  const normalized = (rawQuery || '').normalize('NFKC').trim().toLowerCase();
  if (!normalized) return { includes: [] as string[][], excludes: [] as string[][] };
  const tokens: string[] = [];
  const re = /-?"([^"]+)"|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(normalized)) !== null) {
    if (m[1] !== undefined) tokens.push(m[0].startsWith('-') ? `-${m[1].trim()}` : m[1].trim());
    else if (m[2]) tokens.push(m[2].trim());
  }
  const includes: string[][] = [];
  const excludes: string[][] = [];
  for (const tok of tokens) {
    if (!tok) continue;
    if (tok.startsWith('-') && tok.length > 1) {
      const t = tok.slice(1).trim();
      if (t) excludes.push(SYNONYM_MAP.get(t) || [t]);
    } else {
      const t = tok.replace(/^@/, '');
      if (t) includes.push(SYNONYM_MAP.get(t) || [t]);
    }
  }
  return { includes, excludes };
}

function buildHaystack(tweet: TwitterTweetItem): string {
  return [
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
}

function matchesQuery(tweet: TwitterTweetItem, parsed: { includes: string[][]; excludes: string[][] }): boolean {
  if (parsed.includes.length === 0 && parsed.excludes.length === 0) return true;
  const hay = buildHaystack(tweet);
  for (const g of parsed.includes) {
    if (!g.some((v) => hay.includes(v))) return false;
  }
  for (const g of parsed.excludes) {
    if (g.some((v) => hay.includes(v))) return false;
  }
  return true;
}

export function buildTwitterStreamPayloadClient(
  store: StaticTwitterStoreBundle,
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
  }
): TwitterStreamPayload {
  const todayDay = store.snapshotDay || '2026-12-08';
  const {
    minDay,
    currentMonth,
    months: retainedMonths,
    nextPruneDay,
    days: windowDayList,
  } = getRollingWindow(todayDay);
  const windowDaySet = new Set(windowDayList);
  const retainedMonthSet = new Set(retainedMonths);
  const yesterdayDay = shiftDay(todayDay, -1);
  const lastWeekSameDay = shiftDay(todayDay, -7);

  const rawDay = (options?.day || '').trim();
  const rawMonth = (options?.month || '').trim();

  let activeDay: string;
  let activeMonth: string;
  if (rawDay === 'all') {
    activeDay = 'all';
    activeMonth = rawMonth && retainedMonthSet.has(rawMonth) ? rawMonth : currentMonth;
  } else if (rawDay && retainedMonthSet.has(rawDay)) {
    activeDay = rawDay;
    activeMonth = rawDay;
  } else if (rawDay && windowDaySet.has(rawDay)) {
    activeDay = rawDay;
    activeMonth = rawDay.slice(0, 7);
  } else if (rawMonth && retainedMonthSet.has(rawMonth)) {
    activeMonth = rawMonth;
    activeDay = rawMonth === currentMonth ? todayDay : rawMonth;
  } else {
    activeMonth = currentMonth;
    activeDay = todayDay;
  }

  const matchesSel = (d: string) =>
    activeDay === 'all' ? true : activeDay.length === 7 ? d.slice(0, 7) === activeDay : d === activeDay;

  const accountKeys = new Set(store.accounts.map((a) => a.key));
  const filterAccount = options?.account ? normalizeTwitterKey(options.account) : '';
  const filterCategory = (options?.category || '').trim();
  const categoryKeys = filterCategory
    ? new Set(store.accounts.filter((a) => (a.category || '自定义关注') === filterCategory).map((a) => a.key))
    : null;

  const inWindow: Array<{ tweet: TwitterTweetItem; day: string; month: string }> = [];
  const accountWinCnt = new Map<string, number>();
  const accountMonCnt = new Map<string, number>();
  const accountDayCnt = new Map<string, number>();
  const accountNewest = new Map<string, string>();
  const todayIds = new Set<string>();
  const todayAccs = new Set<string>();
  const winIds = new Set<string>();
  const monthUniqueIds = new Map<string, Set<string>>();
  let newestGlobalAt: string | undefined;
  let newestGlobalTs = 0;

  for (const t of Object.values(store.tweetsByKey || {})) {
    if (!accountKeys.has(t.accountHandle)) continue;
    const d = tweetBeijingDay(t);
    if (!d || d < minDay || d > todayDay) continue;
    const m = d.slice(0, 7);
    inWindow.push({ tweet: t, day: d, month: m });
    const k = t.accountHandle;
    accountWinCnt.set(k, (accountWinCnt.get(k) || 0) + 1);
    if (m === activeMonth) accountMonCnt.set(k, (accountMonCnt.get(k) || 0) + 1);
    if (matchesSel(d)) accountDayCnt.set(k, (accountDayCnt.get(k) || 0) + 1);
    if (!accountNewest.get(k) || t.createdAt > accountNewest.get(k)!) accountNewest.set(k, t.createdAt);
    winIds.add(t.id);
    if (d === todayDay) {
      todayIds.add(t.id);
      todayAccs.add(k);
    }
    if (!monthUniqueIds.has(m)) monthUniqueIds.set(m, new Set());
    monthUniqueIds.get(m)!.add(t.id);
    if (t.createdTimestamp > newestGlobalTs) {
      newestGlobalTs = t.createdTimestamp;
      newestGlobalAt = t.createdAt;
    }
  }

  const accounts: TwitterAccountSummary[] = store.accounts.map((acc) => ({
    ...acc,
    tweetCount: accountWinCnt.get(acc.key) || 0,
    monthTweetCount: accountMonCnt.get(acc.key) || 0,
    dayTweetCount: activeDay === 'all' ? accountWinCnt.get(acc.key) || 0 : accountDayCnt.get(acc.key) || 0,
    newestTweetAt: accountNewest.get(acc.key),
  }));

  const activeMonthDayList = listMonthDays(activeMonth);
  const recent8DayList: string[] = [];
  for (let off = -7; off <= 0; off++) {
    const d = shiftDay(todayDay, off);
    if (d >= minDay) recent8DayList.push(d);
  }

  const dayTweetSets = new Map<string, Set<string>>();
  const dayAccSets = new Map<string, Set<string>>();
  const monTweetSets = new Map<string, Set<string>>();
  const monAccSets = new Map<string, Set<string>>();
  for (const { tweet: t, day, month } of inWindow) {
    if (filterAccount && t.accountHandle !== filterAccount) continue;
    if (!filterAccount && categoryKeys && !categoryKeys.has(t.accountHandle)) continue;
    if (!dayTweetSets.has(day)) {
      dayTweetSets.set(day, new Set());
      dayAccSets.set(day, new Set());
    }
    dayTweetSets.get(day)!.add(t.id);
    dayAccSets.get(day)!.add(t.accountHandle);
    if (!monTweetSets.has(month)) {
      monTweetSets.set(month, new Set());
      monAccSets.set(month, new Set());
    }
    monTweetSets.get(month)!.add(t.id);
    monAccSets.get(month)!.add(t.accountHandle);
  }

  const buildDayBucket = (d: string): TwitterDayBucket => {
    const isToday = d === todayDay;
    const isFuture = d > todayDay;
    const shortDate = d.slice(5);
    return {
      day: d,
      weekday: weekdayZh(d),
      label: isToday ? '今天' : d === yesterdayDay ? '昨天' : shortDate,
      shortDate,
      dayOfMonth: Number(d.slice(8, 10)),
      isToday,
      isFuture,
      isLastWeekSameDay: d === lastWeekSameDay,
      tweetCount: isFuture ? 0 : dayTweetSets.get(d)?.size || 0,
      accountCount: isFuture ? 0 : dayAccSets.get(d)?.size || 0,
    };
  };

  const dayBuckets = activeMonthDayList.map(buildDayBucket);
  const recentDayBuckets = recent8DayList.map(buildDayBucket);
  const monthSummaries: TwitterMonthSummary[] = retainedMonths.map((m) => {
    const { label, shortLabel } = formatMonthLabelZh(m);
    return {
      month: m,
      label,
      shortLabel,
      isCurrentMonth: m === currentMonth,
      tweetCount: monTweetSets.get(m)?.size || 0,
      accountCount: monAccSets.get(m)?.size || 0,
    };
  });

  let baseList: TwitterTweetItem[];
  if (filterAccount) {
    baseList = inWindow
      .filter(({ tweet, day }) => tweet.accountHandle === filterAccount && matchesSel(day))
      .map(({ tweet }) => tweet);
  } else {
    const byId = new Map<string, TwitterTweetItem>();
    for (const { tweet: t, day } of inWindow) {
      if (!matchesSel(day)) continue;
      if (categoryKeys && !categoryKeys.has(t.accountHandle)) continue;
      const prev = byId.get(t.id);
      if (!prev || (prev.isRepost && !t.isRepost)) byId.set(t.id, t);
    }
    baseList = Array.from(byId.values());
  }

  const rawQuery = (options?.query || '').trim();
  if (rawQuery) {
    const parsed = parseQuery(rawQuery);
    baseList = baseList.filter((t) => matchesQuery(t, parsed));
  }

  const activeFilter: TwitterStreamFilter = options?.mediaOnly ? 'media' : options?.filter || 'all';
  const filterCounts: TwitterFilterCounts = {
    all: baseList.length,
    embodied: 0,
    code_paper: 0,
    links: 0,
    media: 0,
    video: 0,
    article: 0,
    highlights: 0,
  };

  const filtered: TwitterTweetItem[] = [];
  for (const t of baseList) {
    const emb = isTweetEmbodied(t);
    const cp = isTweetCodeOrPaper(t);
    const lnk = isTweetHasLinks(t);
    const med = isTweetHasMedia(t);
    const vid = isTweetHasVideo(t);
    const art = Boolean(t.article);
    const hi = isTweetHighlight(t);
    if (emb) filterCounts.embodied++;
    if (cp) filterCounts.code_paper++;
    if (lnk) filterCounts.links++;
    if (med) filterCounts.media++;
    if (vid) filterCounts.video++;
    if (art) filterCounts.article++;
    if (hi) filterCounts.highlights++;
    const ok =
      activeFilter === 'all' ||
      (activeFilter === 'embodied' && emb) ||
      (activeFilter === 'code_paper' && cp) ||
      (activeFilter === 'links' && lnk) ||
      (activeFilter === 'media' && med) ||
      (activeFilter === 'video' && vid) ||
      (activeFilter === 'article' && art) ||
      (activeFilter === 'highlights' && hi);
    if (ok) filtered.push(t);
  }

  const sortMode: TwitterStreamSort = options?.sort || 'latest';
  filtered.sort((a, b) => {
    let p = 0;
    if (sortMode === 'bookmarks') p = (b.bookmarks || 0) - (a.bookmarks || 0) || b.likes - a.likes;
    else if (sortMode === 'signal') p = computeSignalScore(b) - computeSignalScore(a) || (b.bookmarks || 0) - (a.bookmarks || 0);
    else if (sortMode === 'likes') p = b.likes - a.likes;
    else if (sortMode === 'views') p = (b.views || 0) - (a.views || 0) || b.likes - a.likes;
    else if (filterAccount) p = Number(Boolean(b.isPinned)) - Number(Boolean(a.isPinned));
    return p || b.createdTimestamp - a.createdTimestamp || (b.id > a.id ? 1 : b.id < a.id ? -1 : 0);
  });

  const limit = Math.max(1, Math.min(800, Math.floor(Number(options?.limit ?? 500) || 500)));
  const offset = Math.max(0, Math.floor(Number(options?.offset ?? 0) || 0));
  const tweets = filtered.slice(offset, offset + limit);
  const nextOffset = offset + tweets.length < filtered.length ? offset + tweets.length : null;
  const enabledAccounts = accounts.filter((a) => a.enabled);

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
      connectedAccounts: accounts.filter((a) => a.lastSyncStatus === 'ok' || a.lastSyncStatus === 'partial').length,
      failedAccounts: 0,
      partialAccounts: 0,
      retryableAccounts: 0,
      accountsWithTweets: accounts.filter((a) => a.tweetCount > 0).length,
      unsyncedAccounts: 0,
      totalTweets: winIds.size,
      activeMonthTweets: monthUniqueIds.get(activeMonth)?.size || 0,
      totalMatchingTweets: filtered.length,
      todayDay,
      todayTweets: todayIds.size,
      todayActiveAccounts: todayAccs.size,
      newestTweetAt: newestGlobalAt,
      lastFullSyncAt: store.lastFullSyncAt,
      dataDir: 'data/ (GitHub Pages Read-Only Snapshot)',
      hasOfficialApiKey: false,
      hasJinaApiKey: false,
      shardedStorage: true,
    },
    schedule: store.schedule,
    syncState: {
      running: false,
      scope: 'idle',
      completedCount: 0,
      totalCount: 0,
      newTweetsSoFar: 0,
    },
    syncLog: store.syncLog || [],
  };
}

export function searchTwitterArchiveClient(
  store: StaticTwitterStoreBundle,
  rawQuery: string,
  limit = 10
): TwitterSearchHit[] {
  const q = (rawQuery || '').trim();
  if (!q) return [];
  const parsed = parseQuery(q);
  if (parsed.includes.length === 0 && parsed.excludes.length === 0) return [];

  const uniqueById = new Map<string, { tweet: TwitterTweetItem; day: string }>();
  for (const t of Object.values(store.tweetsByKey || {})) {
    const d = tweetBeijingDay(t);
    if (!d) continue;
    const prev = uniqueById.get(t.id);
    if (!prev || (prev.tweet.isRepost && !t.isRepost)) uniqueById.set(t.id, { tweet: t, day: d });
  }

  const items = Array.from(uniqueById.values());
  const ngram = new NgramIndex(items.length);
  for (let i = 0; i < items.length; i++) ngram.addDocument(i, buildHaystack(items[i].tweet));
  const candidateIds = parsed.includes.length > 0 ? ngram.candidatesForSynonymGroups(parsed.includes) : null;

  const scored: Array<{ tweet: TwitterTweetItem; day: string; score: number; emb: boolean; cp: boolean }> = [];
  const total = candidateIds ? candidateIds.length : items.length;
  for (let i = 0; i < total; i++) {
    const { tweet, day } = items[candidateIds ? candidateIds[i] : i];
    if (!matchesQuery(tweet, parsed)) continue;
    let score = 10;
    const authorNorm = tweet.authorHandle.toLowerCase();
    const textNorm = (tweet.text || '').normalize('NFKC').toLowerCase();
    for (const g of parsed.includes) {
      if (g.some((v) => authorNorm.includes(v))) score += 32;
      if (g.some((v) => textNorm.includes(v))) score += 12;
    }
    score += Math.min(25, Math.log10((tweet.bookmarks || 0) * 2 + (tweet.likes || 0) + 1) * 6);
    const emb = isTweetEmbodied(tweet);
    const cp = isTweetCodeOrPaper(tweet);
    if (emb) score += 6;
    if (cp) score += 6;
    scored.push({ tweet, day, score, emb, cp });
  }
  scored.sort((a, b) => b.score - a.score || b.tweet.createdTimestamp - a.tweet.createdTimestamp);
  return scored.slice(0, Math.max(1, Math.min(40, limit))).map(({ tweet, day, score, emb, cp }) => {
    const flat = ((tweet.article?.title ? `${tweet.article.title} — ` : '') + (tweet.text || '')).replace(/\s+/g, ' ').trim();
    return {
      id: tweet.id,
      accountHandle: tweet.accountHandle,
      authorHandle: tweet.authorHandle,
      authorName: tweet.authorName,
      day,
      createdAt: tweet.createdAt,
      createdTimestamp: tweet.createdTimestamp,
      url: tweet.url,
      snippet: flat.length > 150 ? `${flat.slice(0, 150)}…` : flat,
      likes: tweet.likes,
      bookmarks: tweet.bookmarks || 0,
      views: tweet.views,
      hasMedia: isTweetHasMedia(tweet),
      isEmbodied: emb,
      hasCodeOrPaper: cp,
      score,
    };
  });
}

export function generateLocalTwitterDigestBriefClient(
  store: StaticTwitterStoreBundle,
  opts: {
    day?: string;
    month?: string;
    account?: string;
    category?: string;
    query?: string;
    filter?: TwitterStreamFilter;
  }
): TwitterDigestBriefResult {
  const payload = buildTwitterStreamPayloadClient(store, {
    ...opts,
    sort: 'signal',
    limit: 20,
  });
  const top = payload.tweets.slice(0, 12);
  const scopeLabel = opts.account
    ? `@${opts.account}`
    : opts.day || payload.window.activeDay;
  const lines = [
    `# 具身智能 X 高信号热点简报 · ${scopeLabel}`,
    '',
    `> 共筛选 ${payload.stats.totalMatchingTweets} 条匹配推文，按收藏/开源信号精选 Top ${top.length} 条。`,
    '',
  ];
  for (const t of top) {
    const snippet = (t.article?.title || t.text || '').replace(/\s+/g, ' ').slice(0, 180);
    lines.push(`- **@${t.authorHandle}** (${t.authorName}) · 🔖 ${t.bookmarks || 0} · ❤️ ${t.likes} — ${snippet} ([原推](${t.url}))`);
  }
  const embodiedCount = top.filter((t) => isTweetEmbodied(t)).length;
  const codePaperCount = top.filter((t) => isTweetCodeOrPaper(t)).length;
  return {
    title: `具身智能 X 热点简报 · ${scopeLabel}`,
    scopeLabel,
    generatedAt: new Date().toISOString(),
    engine: 'local',
    sourceCount: payload.stats.totalMatchingTweets,
    selectedCount: top.length,
    embodiedCount,
    codePaperCount,
    markdown: lines.join('\n') + '\n',
    suggestedTags: ['具身智能', '推特简报', scopeLabel],
  };
}
