import {
  ensureSchedulerStarted,
  getBridgedEmbodiedCuratedItems,
} from '@/lib/digest/hub';
import {
  normalizeCuratedUrl,
  readSupabaseCuratedItems,
} from '@/lib/digest/supabase-sync';
import { findCuratedSeed } from '@/lib/curated-identity';
import { SEED_CURATED_ITEMS } from '@/lib/seed-data';
import type { CuratedItem } from '@/lib/types';

export interface CuratedFeedPayload {
  items: CuratedItem[];
  counts: {
    customAndRemote: number;
    bridged: number;
    total: number;
  };
}

/**
 * Loads the unified curated feed payload (user-ingested + pinned core +
 * live DigestHub bridged embodied highlights + remaining seed items).
 * Shared by both SSR HomePage and GET /api/curated to prevent count flicker.
 */
export async function getCuratedFeedPayload(): Promise<CuratedFeedPayload> {
  ensureSchedulerStarted();
  const [customAndRemote, bridged] = await Promise.all([
    readSupabaseCuratedItems(80),
    getBridgedEmbodiedCuratedItems(),
  ]);

  const seen = new Set<string>();
  const merged: CuratedItem[] = [];

  const pushUnique = (item: CuratedItem) => {
    const key = normalizeCuratedUrl(item.direct_url) || item.item_id;
    if (seen.has(key)) return;
    seen.add(key);
    const seed = findCuratedSeed(item.direct_url);
    merged.push(
      seed
        ? {
            ...item,
            ...seed,
            extra_links: { ...item.extra_links, ...seed.extra_links },
            upvote_count: Math.max(seed.upvote_count || 0, item.upvote_count || 0),
          }
        : item
    );
  };

  // 1. User ingested & Supabase remote items first
  for (const item of customAndRemote) pushUnique(item);
  // 2. Pinned core EmbodiedFree seed items first
  for (const item of SEED_CURATED_ITEMS) {
    if (item.is_pinned) pushUnique(item);
  }
  // 3. Live bridged embodied AI highlights from DigestHub 7 channels
  for (const item of bridged) pushUnique(item);
  // 4. Remaining core seed items
  for (const item of SEED_CURATED_ITEMS) pushUnique(item);

  return {
    items: merged,
    counts: {
      customAndRemote: customAndRemote.length,
      bridged: bridged.length,
      total: merged.length,
    },
  };
}
