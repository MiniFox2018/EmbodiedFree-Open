import type {
  GhTrendRepo,
  MiscReport,
  NewsItem,
  RssEntryItem,
  SkillCandidate,
  StartupEvent,
} from '@/lib/digest/types';
import type { TwitterTweetItem } from '@/lib/twitter/types';

function compactToken(raw: string, maxLen = 180): string {
  const cleaned = String(raw || '').trim().replace(/[\r\n\0]/g, '');
  if (cleaned.length <= maxLen) return cleaned;
  // Deterministic FNV-1a suffix keeps overly long URLs bounded and collision-resistant
  let h = 0x811c9dc5;
  for (let i = 0; i < cleaned.length; i += 1) {
    h ^= cleaned.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  const hash = (h >>> 0).toString(16).padStart(8, '0');
  return `${cleaned.slice(0, maxLen - 10)}~${hash}`;
}

export function twitterReadKey(tweet: Pick<TwitterTweetItem, 'accountHandle' | 'id'>): string {
  return compactToken(`tw:${String(tweet.accountHandle || '').toLowerCase()}:${tweet.id}`);
}

export function rssReadKey(item: Pick<RssEntryItem, 'id' | 'source_id' | 'url' | 'title'>): string {
  const ident = item.url?.trim() || item.title?.trim() || String(item.id);
  return compactToken(`rss:${item.source_id}:${ident}`);
}

export function newsReadKey(item: Pick<NewsItem, 'key' | 'url' | 'title'>): string {
  return compactToken(`news:${item.key || item.url || item.title}`);
}

export function ghTrendReadKey(repo: Pick<GhTrendRepo, 'name' | 'url'>): string {
  return compactToken(`gh:${(repo.name || repo.url || '').toLowerCase()}`);
}

export function startupReadKey(ev: Pick<StartupEvent, 'source_key' | 'entry'>): string {
  const ident = ev.entry?.key || ev.entry?.url || ev.entry?.title || '';
  return compactToken(`startup:${ev.source_key}:${ident}`);
}

export function otherJobReadKey(item: { id: string; accountId: string; url?: string; title?: string }): string {
  const ident = item.url?.trim() || item.id || item.title?.trim() || '';
  return compactToken(`jobs-other:${item.accountId}:${ident}`);
}

export function skillsReadKey(item: Pick<SkillCandidate, 'source' | 'url' | 'name'>): string {
  return compactToken(`skills:${item.source}:${item.url || item.name}`);
}

export function miscReadKey(
  day: string,
  section: 'bias' | 'mingju' | 'book' | 'paper',
  ident?: string | number
): string {
  const suffix = ident !== undefined && ident !== '' ? `:${ident}` : '';
  return compactToken(`misc:${day}:${section}${suffix}`);
}

export function extractMiscSectionKeys(report: MiscReport | null | undefined): {
  bias?: string;
  mingju: string[];
  book?: string;
  paper?: string;
} {
  if (!report?.sections) return { mingju: [] };
  const s = report.sections;
  const day = report.day || '';
  return {
    bias: s.bias ? miscReadKey(day, 'bias', s.bias.url || s.bias.title) : undefined,
    mingju: (s.mingju || []).map((q, idx) => miscReadKey(day, 'mingju', q.url || idx)),
    book: s.book ? miscReadKey(day, 'book', s.book.url || s.book.title) : undefined,
    paper: s.paper ? miscReadKey(day, 'paper', s.paper.url || s.paper.title_en || s.paper.title_zh) : undefined,
  };
}
