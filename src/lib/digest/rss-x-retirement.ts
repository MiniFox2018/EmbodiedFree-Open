import type { RssFeedSourceConfig } from './types';

export function isXRssOriginUrl(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') &&
      /(?:^|\.)(?:x\.com|twitter\.com|teapawt\.org)\.?$/i.test(url.hostname);
  } catch {
    return false;
  }
}

export function isRetiredXRssSource(source: Pick<RssFeedSourceConfig, 'key' | 'location'>): boolean {
  return Boolean(source.key?.startsWith('rss-x-')) || isXRssOriginUrl(source.location);
}

const retiredXCardIds = new Set([
  'item-jimfan-groot-notes',
  'item-x-figure-helix-vla',
  'item-x-pi05-open-world',
  'item-x-tesla-optimus-hand-loco',
  'item-x-remicadene-smolvla',
]);

export function isRetiredXRssCopy(rawSourceId: unknown, rawItemId: unknown): boolean {
  const sourceId = typeof rawSourceId === 'string' ? rawSourceId.trim() : '';
  const itemId = typeof rawItemId === 'string' ? rawItemId.trim() : '';
  return retiredXCardIds.has(itemId) ||
    sourceId.startsWith('dh-rss-x-') ||
    itemId.startsWith('dh-rss-x-') ||
    (itemId.startsWith('dh-rss-') && (
      sourceId.startsWith('src-x-') || sourceId === 'src-jim-fan'
    ));
}
