import { SEED_CURATED_ITEMS } from './seed-data';
import { normalizeCuratedUrl } from './url-normalize';

export { normalizeCuratedUrl };

const seedByUrl = new Map(SEED_CURATED_ITEMS.map(item => [normalizeCuratedUrl(item.direct_url), item]));

export function findCuratedSeed(url: string) {
  return seedByUrl.get(normalizeCuratedUrl(url));
}
