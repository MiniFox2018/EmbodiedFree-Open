import React, { Suspense } from 'react';
import { ConsoleClient } from '@/components/ConsoleClient';
import { getCuratedFeedPayload } from '@/lib/curated-loader';
import { buildAllUnifiedSources } from '@/lib/digest/data/sources-catalog';
import { getAllUnifiedDirectorySources } from '@/lib/digest/hub';
import { SEED_LEARNING_NODES } from '@/lib/seed-data';

export const dynamic = 'force-dynamic';

const DEFAULT_UNIFIED_SOURCES_COUNT = buildAllUnifiedSources().length;

type HomePageProps = {
  searchParams: Promise<{
    mode?: string | string[];
    channel?: string | string[];
    node?: string | string[];
    track?: string | string[];
  }>;
};

export default async function HomePage({ searchParams }: HomePageProps) {
  const params = await searchParams;
  const mode = Array.isArray(params.mode) ? params.mode[0] : params.mode;
  const channel = Array.isArray(params.channel) ? params.channel[0] : params.channel;
  const node = Array.isArray(params.node) ? params.node[0] : params.node;
  const track = Array.isArray(params.track) ? params.track[0] : params.track;
  const needsSources = mode === 'sources' || channel === 'sources';
  const needsLearningData = Boolean(mode === 'learning' || node || track);

  const [curated, sourcesPayload] = await Promise.all([
    needsLearningData
      ? getCuratedFeedPayload().catch((error) => {
          console.warn('[Home] 情报索引不可用', error);
          return null;
        })
      : Promise.resolve(null),
    needsSources
      ? getAllUnifiedDirectorySources().catch((error) => {
          console.warn('[Home] 目录不可用', error);
          return null;
        })
      : Promise.resolve(null),
  ]);

  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-slate-950 font-mono text-xs font-extrabold text-[#007F83]">
          ✦ LAUNCHING EMBODIEDFREE ATOMIC PORTAL...
        </div>
      }
    >
      <ConsoleClient
        initialCurated={curated ? { items: curated.items } : undefined}
        initialUnifiedSources={sourcesPayload?.sources}
        initialLearningNodes={needsLearningData ? SEED_LEARNING_NODES : undefined}
        initialSourcesCount={sourcesPayload?.sources.length ?? DEFAULT_UNIFIED_SOURCES_COUNT}
      />
    </Suspense>
  );
}
