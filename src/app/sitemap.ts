import fs from 'node:fs';
import path from 'node:path';
import type { MetadataRoute } from 'next';
import { SEED_LEARNING_NODES } from '@/lib/seed-data';

export const dynamic = 'force-dynamic';

const CONTENT_DIR = path.join(process.cwd(), 'content');

function getLectureMtime(track: string | undefined, file: string | undefined, fallback: Date): Date {
  if (!track || !file) return fallback;
  try {
    const abs = path.join(CONTENT_DIR, track, file);
    return fs.statSync(abs).mtime;
  } catch {
    return fallback;
  }
}

export default function sitemap(): MetadataRoute.Sitemap {
  if ((process.env.EMBODIED_READER_TOKEN || '').trim()) {
    return [];
  }

  const siteBaseUrl = (
    process.env.NEXT_PUBLIC_SITE_URL || 'https://embodiedfree.org'
  ).replace(/\/+$/, '');
  const now = new Date();

  const homeEntry: MetadataRoute.Sitemap[number] = {
    url: siteBaseUrl,
    lastModified: now,
    changeFrequency: 'daily',
    priority: 1.0,
  };

  const learnEntries: MetadataRoute.Sitemap = SEED_LEARNING_NODES.map(
    (node) => ({
      url: `${siteBaseUrl}/learn/${encodeURIComponent(node.node_id)}`,
      lastModified: getLectureMtime(node.note_track, node.note_file, now),
      changeFrequency: 'weekly',
      priority: node.note_track === 'embodied-core' ? 0.9 : 0.8,
    })
  );

  return [homeEntry, ...learnEntries];
}
