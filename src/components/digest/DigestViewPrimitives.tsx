'use client';

import React from 'react';
import { CheckSquare, Square } from 'lucide-react';
import {
  inferTechDomain,
  scoreEmbodiedSpotlight,
} from '@/lib/digest/embodied-match';
import { stripMarkdownSyntax } from '@/lib/robotics-glossary';
import type { SpotlightItem } from './EmbodiedSpotlightPanel';

/**
 * Strips academic metadata prefixes (`期刊/会议：...`, `作者：...`) from RSS/TodayHub
 * spotlight summaries so cards display clean readable body text.
 */
export function cleanHighlightSummary(raw: string): string {
  return stripMarkdownSyntax(raw || '')
    .replace(
      /^(?:(?:期刊\/会议|期刊|备注\/录用|机构|作者|PDF|GitHub|主页)：[^\n]+?)(?:\s{2,}|\n)/i,
      ''
    )
    .replace(
      /(?:期刊\/会议|期刊|备注\/录用|机构|作者|PDF|GitHub|主页)：[^·\n]+(?:\s*·\s*)?/g,
      ''
    )
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Shared Embodied AI spotlight ranker & mapper across all Digest views.
 */
export function buildSpotlightItems<T>(
  items: readonly T[],
  config: {
    filter: (item: T) => boolean;
    scoreArgs: (item: T) => [title: string, text: string, meta: string];
    toSpotlight: (item: T, idx: number, domain: ReturnType<typeof inferTechDomain>) => SpotlightItem;
    maxItems?: number;
    coreScoreThreshold?: number;
    coreMinCount?: number;
  }
): SpotlightItem[] {
  const ranked = items
    .filter(config.filter)
    .map((item, idx) => {
      const [title, text, meta] = config.scoreArgs(item);
      return {
        item,
        idx,
        title,
        text,
        score: scoreEmbodiedSpotlight(title, text, meta),
      };
    })
    .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.idx - b.idx));

  let selected = ranked;
  if (config.coreScoreThreshold !== undefined && config.coreMinCount !== undefined) {
    const core = ranked.filter((e) => e.score >= config.coreScoreThreshold!);
    if (core.length >= config.coreMinCount) selected = core;
  }
  if (config.maxItems !== undefined) {
    selected = selected.slice(0, config.maxItems);
  }

  return selected.map(({ item, idx, title, text }) =>
    config.toSpotlight(item, idx, inferTechDomain(title, text))
  );
}

export function DigestEmptyState({ children }: { children: React.ReactNode }) {
  return (
    <div className="brutalist-shadow rounded-2xl border-2 border-dashed border-slate-800 bg-slate-900 p-10 text-center text-xs font-bold text-slate-400">
      {children}
    </div>
  );
}

export function DigestPickCheckbox({
  pickMode,
  picked,
  onToggle,
}: {
  pickMode: boolean;
  picked: boolean;
  onToggle: () => void;
}) {
  if (!pickMode) return null;
  return (
    <button type="button" onClick={onToggle} className="shrink-0">
      {picked ? (
        <CheckSquare className="h-4 w-4 text-[#FF5A26]" />
      ) : (
        <Square className="h-4 w-4 text-slate-400" />
      )}
    </button>
  );
}
