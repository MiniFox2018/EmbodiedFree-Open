import { normalizeCuratedUrl } from '../url-normalize';
import type { RssEntryItem } from './types';

export function isFullTextRssEntry(entry: RssEntryItem): boolean {
  return Boolean(entry.full_text && (entry.body || '').trim().length >= 300);
}

export function estimateReadingStats(text: string): {
  chars: number;
  minutes: number;
  images: number;
} {
  const raw = (text || '').trim();
  if (!raw) return { chars: 0, minutes: 0, images: 0 };
  const images = (raw.match(/!\[[^\]]*\]\(https?:\/\/[^)\s]+\)/gi) || []).length;
  const plain = raw
    .replace(/!\[[^\]]*\]\([^)]+\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[#>*`_~|-]+/g, ' ')
    .trim();
  const cjk = (plain.match(/[\u4e00-\u9fff]/g) || []).length;
  const words = (plain.replace(/[\u4e00-\u9fff]/g, ' ').match(/[A-Za-z0-9]+/g) || []).length;
  const chars = cjk + words;
  const minutes = chars > 0 ? Math.max(1, Math.round(chars / 360 + images * 0.15)) : 0;
  return { chars, minutes, images };
}

export function rssArticleKey(url: string): string {
  const arxivId = (url || '').trim().match(
    /^https?:\/\/(?:(?:www\.|export\.)?arxiv\.org\/(?:abs|pdf|html)\/|(?:www\.)?alphaxiv\.org\/(?:abs|pdf)\/|(?:www\.)?huggingface\.co\/papers\/|(?:www\.)?doi\.org\/10\.48550\/arxiv\.)(\d{4}\.\d{4,5})(?:v\d+)?(?:\.pdf)?(?:[/?#]|$)/i
  )?.[1];
  return arxivId ? `arxiv:${arxivId}` : normalizeCuratedUrl(url);
}

export function isLegacyOpenAlexDate(
  entry: Pick<RssEntryItem, 'published' | 'publishedFromFeed'>,
  feedUrl?: string
): boolean {
  return Boolean(
    entry.published && !entry.publishedFromFeed && (
      /^https:\/\/api\.openalex\.org\/works(?:[/?]|$)/i.test(feedUrl || '') ||
      /^https:\/\/api\.crossref\.org\/journals\/(?:1941-0468|2377-3766|1556-4967)\/works(?:[/?]|$)/i.test(feedUrl || '')
    )
  );
}

export function distinctRssEntries(entries: RssEntryItem[]): RssEntryItem[] {
  const seen = new Set<string>();
  return entries.filter((entry) => {
    const key = rssArticleKey(entry.url) || String(entry.id);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
