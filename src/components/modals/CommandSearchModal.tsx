'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  AtSign,
  BookOpen,
  Compass,
  GitBranch,
  Loader2,
  Search,
  X,
  Zap,
} from 'lucide-react';
import { CHANNELS_META } from '@/lib/digest/channels-meta';
import type { UnifiedSourceItem } from '@/lib/digest/types';
import type { TwitterSearchHit } from '@/lib/twitter/types';
import { matchLearningNodeQuery } from '@/lib/learning-helpers';
import {
  CuratedItem,
  LearningNode,
} from '@/lib/types';

interface StudySearchResultItem {
  node_id: string;
  title: string;
  track?: string;
  stage_name: string;
  heading?: string;
  headingAnchor?: string;
  snippet: string;
}

interface CommandSearchModalProps {
  open: boolean;
  onClose: () => void;
  items: CuratedItem[];
  sources: UnifiedSourceItem[];
  learningNodes: LearningNode[];
  onSelectItem: (item: CuratedItem) => void;
  onSelectSource: (source: UnifiedSourceItem) => void;
  onSelectNode: (
    nodeId: string,
    heading?: string,
    headingAnchor?: string
  ) => void;
  onSelectTwitterTweet?: (hit: { accountHandle: string; day: string; tweetId: string }) => void;
}

type SearchHit =
  | {
      kind: 'item';
      id: string;
      title: string;
      subtitle: string;
      score?: number;
      item: CuratedItem;
    }
  | {
      kind: 'source';
      id: string;
      title: string;
      subtitle: string;
      score?: number;
      source: UnifiedSourceItem;
    }
  | {
      kind: 'node';
      id: string;
      title: string;
      subtitle: string;
      score?: number;
      node: LearningNode;
    }
  | {
      kind: 'note_section';
      id: string;
      title: string;
      heading?: string;
      headingAnchor?: string;
      subtitle: string;
      snippet: string;
      score?: number;
      nodeId: string;
    }
  | {
      kind: 'twitter_tweet';
      id: string;
      title: string;
      subtitle: string;
      snippet: string;
      badge?: string;
      score?: number;
      accountHandle: string;
      day: string;
      tweetId: string;
    };

/**
 * Scores a candidate record against a normalized lowercase query `q` so exact
 * title/name matches outrank incidental substring matches in long summaries.
 */
function scoreQueryFields(
  q: string,
  fields: Array<{ text?: string | null; weight: number }>
): number {
  if (!q) return 1;
  let score = 0;
  for (const { text, weight } of fields) {
    if (!text) continue;
    const norm = text.toLowerCase();
    if (norm === q) {
      score = Math.max(score, weight * 4);
    } else if (norm.startsWith(q)) {
      score += weight * 2.5;
    } else if (norm.includes(q)) {
      const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const wordMatch = new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`).test(norm);
      score += wordMatch ? weight * 1.5 : weight;
    }
  }
  return score;
}

export function CommandSearchModal({
  open,
  onClose,
  items,
  sources,
  learningNodes,
  onSelectItem,
  onSelectSource,
  onSelectNode,
  onSelectTwitterTweet,
}: CommandSearchModalProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [studyResults, setStudyResults] = useState<StudySearchResultItem[]>([]);
  const [twitterResults, setTwitterResults] = useState<TwitterSearchHit[]>([]);
  const [studySearching, setStudySearching] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;
    setQuery('');
    setActiveIndex(0);
    setStudyResults([]);
    setTwitterResults([]);
    setStudySearching(false);
    if (!dialog.open) {
      dialog.showModal();
    }
    const t = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => {
      window.clearTimeout(t);
      if (dialog.open) {
        dialog.close();
      }
    };
  }, [open]);

  // Debounced full-text lecture section + 02 twitter archive search
  useEffect(() => {
    if (!open) return;
    const q = query.trim();
    if (q.length < 2 && !/[\u4e00-\u9fff]/.test(q)) {
      setStudyResults([]);
      setTwitterResults([]);
      setStudySearching(false);
      return;
    }

    const controller = new AbortController();
    setStudySearching(true);

    const timer = setTimeout(async () => {
      try {
        const [studyRes, twRes] = await Promise.all([
          fetch(`/api/study/search?q=${encodeURIComponent(q)}&limit=10`, {
            signal: controller.signal,
            cache: 'no-store',
          }).catch(() => null),
          fetch(`/api/twitter/search?q=${encodeURIComponent(q)}&limit=6`, {
            signal: controller.signal,
            cache: 'no-store',
          }).catch(() => null),
        ]);

        if (studyRes?.ok) {
          const json = (await studyRes.json()) as {
            ok?: boolean;
            results?: StudySearchResultItem[];
          };
          if (!controller.signal.aborted) {
            setStudyResults(Array.isArray(json?.results) ? json.results : []);
          }
        } else if (!controller.signal.aborted) {
          setStudyResults([]);
        }

        if (twRes?.ok) {
          const tjson = (await twRes.json()) as {
            ok?: boolean;
            results?: TwitterSearchHit[];
          };
          if (!controller.signal.aborted) {
            setTwitterResults(Array.isArray(tjson?.results) ? tjson.results : []);
          }
        } else if (!controller.signal.aborted) {
          setTwitterResults([]);
        }
      } catch {
        if (!controller.signal.aborted) {
          setStudyResults([]);
          setTwitterResults([]);
        }
      } finally {
        if (!controller.signal.aborted) {
          setStudySearching(false);
        }
      }
    }, 180);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, query]);

  const hits = useMemo<SearchHit[]>(() => {
    // Zero background overhead when closed
    if (!open) return [];

    const q = query.trim().toLowerCase();
    const itemHits: SearchHit[] = [];
    const sourceHits: SearchHit[] = [];
    const noteSectionHits: SearchHit[] = [];
    const nodeHits: SearchHit[] = [];

    for (const item of items) {
      const score = scoreQueryFields(q, [
        { text: item.title, weight: 30 },
        { text: item.source_name, weight: 25 },
        { text: item.tech_domain, weight: 10 },
        { text: item.tldr_summary, weight: 6 },
      ]);
      if (score > 0) {
        itemHits.push({
          kind: 'item',
          id: item.item_id,
          title: item.title,
          subtitle: `${item.source_name} · ${item.tech_domain}`,
          score,
          item,
        });
      }
    }

    for (const src of sources) {
      const score = scoreQueryFields(q, [
        { text: src.name, weight: 35 },
        { text: src.tags.join(' '), weight: 18 },
        { text: src.url, weight: 15 },
        { text: src.category, weight: 12 },
        { text: src.brief_intro, weight: 8 },
      ]);
      if (score > 0) {
        const channelLabel =
          src.origin === 'digesthub' && src.channel
            ? CHANNELS_META[src.channel]?.shortName || src.channel
            : '具身核心源';
        sourceHits.push({
          kind: 'source',
          id: src.source_id,
          title: src.name,
          subtitle: `${channelLabel} · ${src.signal_rating} 级 · ${src.tags.slice(0, 3).join(' / ')}`,
          score,
          source: src,
        });
      }
    }

    if ((q.length >= 2 || /[\u4e00-\u9fff]/.test(q)) && studyResults.length > 0) {
      studyResults.forEach((sr, idx) => {
        const score = scoreQueryFields(q, [
          { text: sr.heading, weight: 30 },
          { text: sr.title, weight: 24 },
          { text: sr.snippet, weight: 8 },
        ]);
        noteSectionHits.push({
          kind: 'note_section',
          id: `${sr.node_id}-${sr.headingAnchor || sr.heading || idx}`,
          title: sr.title,
          heading: sr.heading,
          headingAnchor: sr.headingAnchor,
          subtitle: sr.heading
            ? `${sr.stage_name} · ${sr.heading}`
            : sr.stage_name,
          snippet: sr.snippet,
          score: Math.max(score, 12),
          nodeId: sr.node_id,
        });
      });
    }

    for (const node of learningNodes) {
      const nodeMatch = matchLearningNodeQuery(node, q);
      if (nodeMatch.matched) {
        const score = Math.max(
          scoreQueryFields(q, [
            { text: node.title, weight: 30 },
            { text: node.key_tools.join(' '), weight: 18 },
            { text: nodeMatch.matchedLabel, weight: 16 },
            { text: node.summary, weight: 8 },
          ]),
          8
        );
        nodeHits.push({
          kind: 'node',
          id: node.node_id,
          title: node.title,
          subtitle: nodeMatch.matchedLabel
            ? `${node.stage_name} · 命中资源: ${nodeMatch.matchedLabel}`
            : `${node.stage_name} · ${node.key_tools.join(', ')}`,
          score,
          node,
        });
      }
    }

    const twitterHits: SearchHit[] = [];
    for (const tr of twitterResults) {
      const statBits = [
        tr.day,
        tr.bookmarks ? `🔖 ${tr.bookmarks}` : null,
        `❤️ ${tr.likes}`,
      ]
        .filter(Boolean)
        .join(' · ');
      const badge = tr.isEmbodied
        ? '🦾 具身'
        : tr.hasCodeOrPaper
          ? '💻 开源·论文'
          : undefined;
      twitterHits.push({
        kind: 'twitter_tweet',
        id: tr.id,
        title: `@${tr.authorHandle} · ${tr.authorName}`,
        subtitle: `02 推特归档 · ${statBits}`,
        snippet: tr.snippet,
        badge,
        score: 26 + Math.min(20, Math.log10((tr.bookmarks || 0) + tr.likes + 1) * 5),
        accountHandle: tr.accountHandle,
        day: tr.day,
        tweetId: tr.id,
      });
    }

    if (q) {
      const byScoreDesc = (a: SearchHit, b: SearchHit) => (b.score ?? 0) - (a.score ?? 0);
      twitterHits.sort(byScoreDesc);
      noteSectionHits.sort(byScoreDesc);
      itemHits.sort(byScoreDesc);
      sourceHits.sort(byScoreDesc);
      nodeHits.sort(byScoreDesc);
    }

    // Reserve top hits per active bucket first, then fill remaining cap globally by score
    const primary = [
      ...twitterHits.slice(0, 5),
      ...sourceHits.slice(0, 5),
      ...itemHits.slice(0, 5),
      ...noteSectionHits.slice(0, 5),
      ...nodeHits.slice(0, 4),
    ];
    const maxCap = 24;
    if (primary.length >= maxCap) return primary.slice(0, maxCap);

    const pickedKeys = new Set(primary.map((h) => `${h.kind}:${h.id}`));
    const overflowPool = [
      ...twitterHits.slice(5),
      ...sourceHits.slice(5),
      ...itemHits.slice(5),
      ...noteSectionHits.slice(5),
      ...nodeHits.slice(4),
    ].filter((h) => !pickedKeys.has(`${h.kind}:${h.id}`));

    if (q) {
      overflowPool.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
    }

    return [...primary, ...overflowPool].slice(0, maxCap);
  }, [open, query, items, sources, studyResults, twitterResults, learningNodes]);

  const resultsContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, studyResults, twitterResults]);

  useEffect(() => {
    const container = resultsContainerRef.current;
    if (!container) return;
    const activeEl = container.querySelector<HTMLElement>('[data-active-hit="true"]');
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, hits]);

  function activateHit(hit: SearchHit) {
    if (hit.kind === 'item') {
      onSelectItem(hit.item);
    } else if (hit.kind === 'source') {
      onSelectSource(hit.source);
    } else if (hit.kind === 'note_section') {
      onSelectNode(hit.nodeId, hit.heading, hit.headingAnchor);
    } else if (hit.kind === 'node') {
      onSelectNode(hit.node.node_id);
    } else if (hit.kind === 'twitter_tweet') {
      onSelectTwitterTweet?.({
        accountHandle: hit.accountHandle,
        day: hit.day,
        tweetId: hit.tweetId,
      });
    }
    onClose();
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (hits.length > 0 ? (prev + 1) % hits.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) =>
        hits.length > 0 ? (prev - 1 + hits.length) % hits.length : 0
      );
    } else if (e.key === 'Enter' && hits[activeIndex]) {
      e.preventDefault();
      activateHit(hits[activeIndex]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  }

  if (!open) return null;

  const effectiveNodeCount = learningNodes.length || 281;
  const effectiveSourceCount = sources.length || 118;

  return (
    <dialog
      ref={dialogRef}
      className="mx-auto mt-16 mb-auto w-full max-w-2xl overflow-visible border-none bg-transparent px-4 py-0 backdrop:bg-[#1C1F26]/55 backdrop:backdrop-blur-sm sm:mt-20"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onKeyDown={handleKeyDown}
      aria-label="全局快速搜索"
    >
      <div
        className="brutalist-shadow-lg w-full max-w-2xl overflow-hidden rounded-3xl border-2 border-slate-800 bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Search Input Bar */}
        <div className="flex items-center gap-3 border-b-2 border-slate-800 bg-slate-950 px-5 py-3.5 transition-colors focus-within:border-[#007F83]">
          {studySearching ? (
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#007F83]" />
          ) : (
            <Search className="h-4 w-4 shrink-0 text-[#007F83]" />
          )}
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`搜索 01 前沿情报、02 推特流、${effectiveNodeCount} 篇具身讲义或 ${effectiveSourceCount} 席权威信源...`}
            className="w-full bg-transparent text-sm font-bold text-slate-100 placeholder:text-slate-500 focus:outline-none"
          />
          <button
            type="button"
            aria-label="关闭全局搜索"
            onClick={onClose}
            className="te-keycap rounded-full border-2 border-slate-800 bg-slate-900 p-1.5 text-slate-200 hover:bg-[#FF5A26] hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Results */}
        <div ref={resultsContainerRef} className="max-h-[440px] space-y-1 overflow-y-auto p-2.5">
          {hits.length === 0 ? (
            <div className="py-10 text-center text-xs font-bold text-slate-400">
              未找到匹配结果，换个关键词（如{' '}
              <span className="font-mono text-[#007F83]">Isaac</span>、
              <span className="font-mono text-[#007F83]">π0</span>、
              <span className="font-mono text-[#007F83]">雅可比</span>、
              <span className="font-mono text-[#007F83]">LeRobot</span>）试试
            </div>
          ) : (
            hits.map((hit, idx) => {
              const isSelected = idx === activeIndex;
              const iconColor = isSelected ? 'text-[#1C1F26]' : 'text-[#007F83]';
              return (
                <button
                  key={`${hit.kind}-${hit.id}`}
                  type="button"
                  data-active-hit={isSelected ? 'true' : undefined}
                  onClick={() => activateHit(hit)}
                  onMouseEnter={() => setActiveIndex(idx)}
                  className={`flex w-full items-center justify-between gap-3 rounded-2xl px-3.5 py-2.5 text-left transition ${
                    isSelected
                      ? 'bg-[#FFB800] text-[#1C1F26]'
                      : 'text-slate-200 hover:bg-slate-800'
                  }`}
                >
                  <div className="flex min-w-0 items-start gap-2.5">
                    <span className="mt-0.5 shrink-0">
                      {hit.kind === 'item' && (
                        <Zap className={`h-4 w-4 ${iconColor}`} />
                      )}
                      {hit.kind === 'source' && (
                        <Compass className={`h-4 w-4 ${iconColor}`} />
                      )}
                      {hit.kind === 'note_section' && (
                        <BookOpen className={`h-4 w-4 ${iconColor}`} />
                      )}
                      {hit.kind === 'node' && (
                        <GitBranch className={`h-4 w-4 ${iconColor}`} />
                      )}
                      {hit.kind === 'twitter_tweet' && (
                        <AtSign className={`h-4 w-4 ${iconColor}`} />
                      )}
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`truncate text-xs font-extrabold ${
                            isSelected ? 'text-[#1C1F26]' : 'text-slate-100'
                          }`}
                        >
                          {hit.title}
                        </span>
                        {hit.kind === 'note_section' &&
                          hit.heading && (
                          <span
                            className={`max-w-[260px] truncate rounded-full border px-2 py-0.5 font-mono text-[10px] font-black ${
                              isSelected
                                ? 'border-[#1C1F26] bg-[#FAF5E8] text-[#1C1F26]'
                                : 'border-[#007F83]/60 bg-[#007F83]/15 text-[#007F83]'
                            }`}
                          >
                            {hit.heading}
                          </span>
                        )}
                        {hit.kind === 'twitter_tweet' &&
                          hit.badge && (
                          <span
                            className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-black ${
                              isSelected
                                ? 'border-[#1C1F26] bg-[#FAF5E8] text-[#1C1F26]'
                                : 'border-[#007F83]/60 bg-[#007F83]/15 text-[#007F83]'
                            }`}
                          >
                            {hit.badge}
                          </span>
                        )}
                      </div>
                      <div
                        className={`truncate font-mono text-[10px] font-bold ${
                          isSelected ? 'text-[#1C1F26]/80' : 'text-slate-400'
                        }`}
                      >
                        {hit.subtitle}
                      </div>
                      {(hit.kind === 'note_section' ||
                        hit.kind === 'twitter_tweet') &&
                        hit.snippet && (
                        <p
                          className={`mt-0.5 line-clamp-2 text-[11px] leading-snug ${
                            isSelected ? 'text-[#1C1F26]/90' : 'text-slate-300'
                          }`}
                        >
                          {hit.snippet}
                        </p>
                      )}
                    </div>
                  </div>
                  <ArrowRight
                    className={`h-3.5 w-3.5 shrink-0 ${
                      isSelected ? 'text-[#1C1F26]' : 'text-slate-400'
                    }`}
                  />
                </button>
              );
            })
          )}
        </div>

        {/* Footer Hints */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t-2 border-slate-800 bg-slate-950 px-5 py-2.5 font-mono text-[10px] font-bold text-slate-400">
          <span>↑↓ 选择 · Enter 打开讲义、情报原文或信源</span>
          <span>
            覆盖 01 前沿 + 02 推特流 + {effectiveSourceCount} 席信源 + {effectiveNodeCount} 篇讲义 · Esc 关闭
          </span>
        </div>
      </div>
    </dialog>
  );
}
