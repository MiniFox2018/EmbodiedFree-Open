'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Compass,
  Layers,
  Loader2,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import { CHANNELS_META, FRONTIER_CHANNEL_ORDER } from '@/lib/digest/channels-meta';
import type { FeedSubView } from '@/lib/digest/types';
import {
  MATRIX_LAYER_OPTIONS,
  PLATFORM_META,
} from '@/lib/constants';
import { matchLearningNodeQuery } from '@/lib/learning-helpers';
import {
  getNodeTrackFilter,
  LearningNode,
  LearningTrackFilter,
  matchesLearningTrackFilter,
  MatrixLayer,
  NavMode,
  SourceDirectoryItem,
  SourcePlatform,
  SPINE_PHASE_NAMES,
} from '@/lib/types';

interface LeftFilterSidebarProps {
  activeMode: NavMode;
  selectedLayer: MatrixLayer | 'all';
  onSelectLayer: (layer: MatrixLayer | 'all') => void;
  selectedPlatforms: SourcePlatform[];
  onTogglePlatform: (platform: SourcePlatform) => void;
  onResetFilters: () => void;
  sources: SourceDirectoryItem[];
  sourcesCount?: number;
  // Learning mode props
  learningNodes: LearningNode[];
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string | null) => void;
  onJumpToNodeSection?: (
    nodeId: string,
    heading?: string,
    headingAnchor?: string
  ) => void;
  completedNodeIds: string[];
  trackFilter: LearningTrackFilter;
  onSelectTrackFilter: (track: LearningTrackFilter) => void;
  // DigestHub feed sub-view props
  feedSubView: FeedSubView;
  onSelectFeedSubView: (sub: FeedSubView) => void;
}

const TRACK_LABELS: Record<LearningTrackFilter, string> = {
  spine: '🎯 具身通关主干道 (42 讲)',
  embodied: '🤖 具身核心专卷 Stage 1–6 (16 讲)',
  all: '🗂️ 全库总览 (281 讲)',
  python: '🐍 Python 底座 (18 讲)',
  cpp: '⚙️ C++ 底座 (27 讲)',
  cs: '🖥️ CS 系统底座 (47 讲)',
  ds: '📊 数据科学底座 (12 讲)',
  ai: '🧠 AI 与数学底座 (92 讲)',
  'llm-base': '🔤 LLM 原理 (9 讲)',
  'llm-eng': '🛠️ LLM 工程 (19 讲)',
  agent: '🕸️ Agentic 模式 (41 讲)',
};

const SHORT_TRACK_TAG: Record<Exclude<LearningTrackFilter, 'all' | 'spine'>, string> = {
  embodied: '具身核心',
  python: 'Python',
  cpp: 'C++',
  cs: 'CS系统',
  ds: '数据科学',
  ai: 'AI与数学',
  'llm-base': 'LLM原理',
  'llm-eng': 'LLM工程',
  agent: 'Agentic',
};

export function LeftFilterSidebar({
  activeMode,
  selectedLayer,
  onSelectLayer,
  selectedPlatforms,
  onTogglePlatform,
  onResetFilters,
  sources,
  sourcesCount,
  learningNodes,
  selectedNodeId,
  onSelectNode,
  onJumpToNodeSection,
  completedNodeIds,
  trackFilter,
  onSelectTrackFilter,
  feedSubView,
  onSelectFeedSubView,
}: LeftFilterSidebarProps) {
  const [nodeSearch, setNodeSearch] = useState('');
  const [collapsedStages, setCollapsedStages] = useState<Record<number, boolean>>(
    {}
  );
  const [mobileTreeOpen, setMobileTreeOpen] = useState(false);
  const [sectionHits, setSectionHits] = useState<
    Array<{
      node_id: string;
      title: string;
      heading?: string;
      headingAnchor?: string;
      snippet: string;
    }>
  >([]);
  const [sectionSearching, setSectionSearching] = useState(false);

  // Full-text lecture section search inside LeftFilterSidebar when in learning mode
  useEffect(() => {
    if (activeMode !== 'learning') return;
    const q = nodeSearch.trim();
    if (q.length < 2 && !/[\u4e00-\u9fff]/.test(q)) {
      setSectionHits([]);
      setSectionSearching(false);
      return;
    }

    const controller = new AbortController();
    setSectionSearching(true);
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/study/search?q=${encodeURIComponent(q)}&limit=6`,
          { signal: controller.signal, cache: 'no-store' }
        );
        if (!res.ok) {
          if (!controller.signal.aborted) setSectionHits([]);
          return;
        }
        const json = (await res.json()) as {
          ok?: boolean;
          results?: Array<{
            node_id: string;
            title: string;
            heading?: string;
            headingAnchor?: string;
            snippet: string;
          }>;
        };
        if (!controller.signal.aborted) {
          setSectionHits(Array.isArray(json?.results) ? json.results : []);
        }
      } catch {
        if (!controller.signal.aborted) setSectionHits([]);
      } finally {
        if (!controller.signal.aborted) setSectionSearching(false);
      }
    }, 200);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [activeMode, nodeSearch]);

  const hasActiveFilters = selectedLayer !== 'all' || selectedPlatforms.length > 0;

  const {
    currentTrackNodes,
    inTrackMatchedNodes,
    otherTrackMatchedNodes,
  } = useMemo(() => {
    const baseInTrack = learningNodes.filter((n) =>
      matchesLearningTrackFilter(n, trackFilter)
    );
    if (trackFilter === 'spine') {
      baseInTrack.sort(
        (a, b) => (a.spine_order ?? 999) - (b.spine_order ?? 999)
      );
    }

    const q = nodeSearch.trim().toLowerCase();
    if (!q) {
      return {
        currentTrackNodes: baseInTrack,
        inTrackMatchedNodes: baseInTrack,
        otherTrackMatchedNodes: [] as LearningNode[],
      };
    }

    const inTrack: LearningNode[] = [];
    const otherTrack: LearningNode[] = [];
    for (const n of learningNodes) {
      if (!matchLearningNodeQuery(n, q).matched) continue;
      if (matchesLearningTrackFilter(n, trackFilter)) {
        inTrack.push(n);
      } else {
        otherTrack.push(n);
      }
    }

    if (trackFilter === 'spine') {
      inTrack.sort((a, b) => (a.spine_order ?? 999) - (b.spine_order ?? 999));
    }

    return {
      currentTrackNodes: baseInTrack,
      inTrackMatchedNodes: inTrack,
      otherTrackMatchedNodes: otherTrack,
    };
  }, [learningNodes, nodeSearch, trackFilter]);

  const stages = useMemo(() => {
    if (trackFilter === 'spine') {
      return Array.from(
        inTrackMatchedNodes.reduce((map, node) => {
          const phase = node.spine_phase ?? 2;
          if (!map.has(phase)) {
            map.set(phase, {
              order: phase,
              name: SPINE_PHASE_NAMES[phase],
              nodes: [] as LearningNode[],
            });
          }
          map.get(phase)!.nodes.push(node);
          return map;
        }, new Map<number, { order: number; name: string; nodes: LearningNode[] }>())
      )
        .map(([, v]) => v)
        .sort((a, b) => a.order - b.order);
    }

    return Array.from(
      inTrackMatchedNodes.reduce((map, node) => {
        if (!map.has(node.stage_order)) {
          map.set(node.stage_order, {
            order: node.stage_order,
            name: node.stage_name,
            nodes: [] as LearningNode[],
          });
        }
        map.get(node.stage_order)!.nodes.push(node);
        return map;
      }, new Map<number, { order: number; name: string; nodes: LearningNode[] }>())
    )
      .map(([, v]) => v)
      .sort((a, b) => a.order - b.order);
  }, [inTrackMatchedNodes, trackFilter]);

  const validCompletedCount = useMemo(() => {
    const validIds = new Set(learningNodes.map((n) => n.node_id));
    return completedNodeIds.filter((id) => validIds.has(id)).length;
  }, [completedNodeIds, learningNodes]);

  // Learning mode: Googie Atomic Directory Sidebar
  if (activeMode === 'learning') {
    const currentTrackCompletedCount = currentTrackNodes.filter((n) =>
      completedNodeIds.includes(n.node_id)
    ).length;

    const primaryDone =
      trackFilter === 'all' ? validCompletedCount : currentTrackCompletedCount;
    const primaryTotal =
      trackFilter === 'all' ? learningNodes.length : currentTrackNodes.length;
    const primaryUnit =
      trackFilter === 'spine'
        ? 'SPINE'
        : trackFilter === 'all'
          ? 'NODES'
          : 'LECTURES';
    const progressPct =
      primaryTotal > 0
        ? Math.min(100, Math.round((primaryDone / primaryTotal) * 100))
        : 0;

    const totalSearchHits =
      inTrackMatchedNodes.length + otherTrackMatchedNodes.length;
    const selectedNodeObj = selectedNodeId
      ? learningNodes.find((n) => n.node_id === selectedNodeId)
      : null;

    const toggleStageCollapse = (order: number) => {
      setCollapsedStages((prev) => ({
        ...prev,
        [order]: !prev[order],
      }));
    };

    return (
      <aside className="space-y-3 lg:space-y-4">
        {/* Googie Progress Dial Card (Context-Aware Denominator: 42 Spine / Current Track / 281 All) */}
        <div className="brutalist-shadow rounded-2xl border-2 border-slate-800 bg-slate-900 p-3.5 sm:p-4">
          <div className="flex items-center justify-between border-b-2 border-slate-800 pb-2">
            <span className="rounded-full bg-[#007F83] px-2.5 py-0.5 font-mono text-[10px] font-extrabold uppercase text-white">
              ✦ FLIGHT LOG // {trackFilter === 'spine' ? '主干通关进度' : '本卷学习进度'}
            </span>
            <span className="font-mono text-xs font-extrabold text-[#FF5A26]">
              {progressPct}% DONE
            </span>
          </div>

          <div className="mt-2.5 flex flex-wrap items-baseline justify-between gap-2">
            <div className="font-display text-2xl tracking-tight text-slate-100">
              {primaryDone} / {primaryTotal}{' '}
              <span className="font-mono text-xs font-bold uppercase text-slate-400">
                {primaryUnit}
              </span>
            </div>
            {trackFilter !== 'all' && (
              <span className="font-mono text-[11px] font-bold text-slate-400">
                全库累计 {validCompletedCount}/{learningNodes.length}
              </span>
            )}
          </div>

          <div className="mt-2 h-3.5 w-full overflow-hidden rounded-full border-2 border-slate-800 bg-slate-950">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#007F83] via-[#FFB800] to-[#FF5A26] transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>

          {/* Current Track Pill */}
          <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border-2 border-slate-800 bg-slate-800 px-3 py-2">
            <div className="min-w-0">
              <div className="font-mono text-xs font-extrabold leading-snug text-slate-100">
                {nodeSearch.trim()
                  ? `🔍 全库匹配 (${totalSearchHits} 章${sectionHits.length > 0 ? ` + ${sectionHits.length} 小节` : ''})`
                  : TRACK_LABELS[trackFilter]}
              </div>
              <div className="font-mono text-[11px] font-bold text-slate-400">
                {nodeSearch.trim()
                  ? `当前视图 ${inTrackMatchedNodes.length} · 其他专题 ${otherTrackMatchedNodes.length}`
                  : `本卷已通 ${currentTrackCompletedCount}/${currentTrackNodes.length} 节`}
              </div>
            </div>
            {trackFilter !== 'spine' && !nodeSearch.trim() ? (
              <button
                type="button"
                onClick={() => onSelectTrackFilter('spine')}
                className="te-keycap shrink-0 rounded-full border-2 border-[#1C1F26] bg-[#FF5A26] px-2.5 py-1 font-mono text-[11px] font-extrabold text-white"
              >
                🎯 主干道
              </button>
            ) : trackFilter === 'spine' && !nodeSearch.trim() ? (
              <button
                type="button"
                onClick={() => onSelectTrackFilter('all')}
                className="te-keycap shrink-0 rounded-full border-2 border-[#1C1F26] bg-[#FFB800] px-2.5 py-1 font-mono text-[11px] font-extrabold text-[#1C1F26]"
              >
                全库 ({learningNodes.length})
              </button>
            ) : null}
          </div>

          {/* Search Input */}
          <div className="relative mt-3">
            {sectionSearching ? (
              <Loader2 className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 animate-spin text-[#007F83]" />
            ) : (
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#007F83]" />
            )}
            <input
              type="text"
              value={nodeSearch}
              onChange={(e) => {
                setNodeSearch(e.target.value);
                if (e.target.value.trim()) setMobileTreeOpen(true);
              }}
              placeholder="搜全库章节 / 正文公式 / 硬件..."
              className="w-full rounded-full border-2 border-slate-800 bg-slate-950 py-2 pl-9 pr-8 font-mono text-xs font-bold text-slate-100 placeholder:text-slate-400 focus:border-[#007F83] focus:bg-slate-800 focus:outline-none"
            />
            {nodeSearch && (
              <button
                type="button"
                onClick={() => setNodeSearch('')}
                className="absolute right-2.5 top-2 p-0.5 text-slate-400 hover:text-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          {/* Mobile (<lg) One-Tap Chapter Directory Toggle so Lecture Body Stays Above the Fold */}
          <button
            type="button"
            onClick={() => setMobileTreeOpen((prev) => !prev)}
            className="mt-2.5 flex w-full items-center justify-between gap-2 rounded-xl border-2 border-[#1C1F26] bg-[#FFB800] px-3 py-1.5 font-mono text-xs font-black text-[#1C1F26] lg:hidden"
          >
            <span className="truncate">
              {mobileTreeOpen
                ? '▲ 收起章节目录，直奔讲义正文'
                : `📂 展开本卷目录 (${currentTrackNodes.length} 讲)${selectedNodeObj ? ` · 当前 ${selectedNodeObj.node_id}` : ''}`}
            </span>
            {mobileTreeOpen ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0 rotate-180" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 shrink-0" />
            )}
          </button>
        </div>

        {/* Googie Rounded Chapter Tree List (Collapsed on <lg by default unless toggled or searching) */}
        <div
          className={`brutalist-shadow max-h-[calc(100vh-330px)] space-y-3 overflow-y-auto rounded-2xl border-2 border-slate-800 bg-slate-800 p-3.5 ${
            mobileTreeOpen || nodeSearch.trim() ? 'block' : 'hidden lg:block'
          }`}
        >
          {nodeSearch.trim() && sectionHits.length > 0 && (
            <div className="space-y-1.5 border-b-2 border-dashed border-slate-700 pb-3">
              <div className="flex items-center justify-between rounded-xl border-2 border-[#1C1F26] bg-[#007F83] px-3 py-1.5 font-mono text-[11px] font-black text-white">
                <span className="inline-flex items-center gap-1">
                  <BookOpen className="h-3.5 w-3.5 text-[#FFB800]" />
                  <span>正文与公式小节直达 ({sectionHits.length})</span>
                </span>
                <span className="text-[10px] text-[#FFB800]">滚屏高亮</span>
              </div>
              {sectionHits.map((sh, idx) => (
                <button
                  key={`${sh.node_id}-${sh.headingAnchor || idx}`}
                  type="button"
                  onClick={() => {
                    if (onJumpToNodeSection) {
                      onJumpToNodeSection(
                        sh.node_id,
                        sh.heading,
                        sh.headingAnchor
                      );
                    } else {
                      onSelectNode(sh.node_id);
                    }
                    setMobileTreeOpen(false);
                  }}
                  className="brutalist-shadow-sm block w-full rounded-xl border-2 border-slate-800 bg-slate-900 p-2.5 text-left transition hover:bg-[#FFB800] hover:text-[#1C1F26]"
                >
                  <div className="flex items-center gap-1.5 font-mono text-[10px] font-black text-[#007F83]">
                    <span className="rounded bg-[#1C1F26] px-1.5 py-0.5 text-[#FFB800]">
                      {sh.node_id}
                    </span>
                    {sh.heading && (
                      <span className="truncate">{sh.heading}</span>
                    )}
                  </div>
                  <div className="mt-1 line-clamp-1 text-xs font-extrabold text-slate-100">
                    {sh.title}
                  </div>
                  <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-slate-300">
                    {sh.snippet}
                  </p>
                </button>
              ))}
            </div>
          )}

          {stages.length === 0 &&
          otherTrackMatchedNodes.length === 0 &&
          sectionHits.length === 0 ? (
            learningNodes.length === 0 ? (
              <div className="flex items-center justify-center gap-2 rounded-xl border-2 border-slate-800 bg-slate-900 py-6 font-mono text-xs font-bold text-slate-300">
                <Loader2 className="h-4 w-4 animate-spin text-[#007F83]" />
                <span>正在载入 281 讲课程目录...</span>
              </div>
            ) : (
              <div className="rounded-xl border-2 border-slate-800 bg-slate-900 py-6 text-center font-mono text-xs font-bold text-slate-400">
                未找到匹配的章节档案
              </div>
            )
          ) : (
            <>
              {stages.map((stage) => {
                const isCollapsed =
                  !nodeSearch.trim() && !!collapsedStages[stage.order];
                const doneInStage = stage.nodes.filter((n) =>
                  completedNodeIds.includes(n.node_id)
                ).length;

                return (
                  <div key={stage.order} className="space-y-2">
                    <button
                      type="button"
                      onClick={() => toggleStageCollapse(stage.order)}
                      className="flex w-full items-start justify-between gap-2 rounded-xl border-2 border-[#1C1F26] bg-[#007F83] px-3 py-2 text-left font-mono text-xs font-extrabold text-white shadow-[2px_2px_0px_#1C1F26]"
                    >
                      <span className="flex min-w-0 items-start gap-1.5">
                        {isCollapsed ? (
                          <ChevronRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#FFB800]" />
                        ) : (
                          <ChevronDown className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#FFB800]" />
                        )}
                        <span className="break-words leading-snug">
                          {stage.name}
                        </span>
                      </span>
                      <span className="shrink-0 rounded-full bg-[#FFB800] px-2 py-0.5 font-mono text-[10px] font-black text-[#1C1F26]">
                        {doneInStage}/{stage.nodes.length}
                      </span>
                    </button>

                    {!isCollapsed && (
                      <div className="space-y-2">
                        {stage.nodes.map((node, nodeIdx) => {
                          const isSelected = selectedNodeId === node.node_id;
                          const isDone = completedNodeIds.includes(
                            node.node_id
                          );
                          const idxLabel =
                            trackFilter === 'spine' &&
                            typeof node.spine_order === 'number'
                              ? `#${String(node.spine_order).padStart(2, '0')}`
                              : String(nodeIdx + 1).padStart(2, '0');
                          return (
                            <button
                              key={node.node_id}
                              type="button"
                              onClick={() => {
                                onSelectNode(node.node_id);
                                setMobileTreeOpen(false);
                              }}
                              className={`brutalist-shadow-sm flex w-full items-start gap-2 rounded-xl border-2 border-slate-800 p-2.5 text-left text-[13px] font-bold transition-all ${
                                isSelected
                                  ? 'bg-[#FF5A26] text-white'
                                  : 'bg-slate-900 text-slate-100 hover:bg-[#FFB800] hover:text-[#1C1F26]'
                              }`}
                            >
                              {isDone ? (
                                <CheckCircle2
                                  className={`mt-0.5 h-4 w-4 shrink-0 ${
                                    isSelected
                                      ? 'text-[#FFB800]'
                                      : 'text-[#007F83]'
                                  }`}
                                />
                              ) : (
                                <Circle
                                  className={`mt-0.5 h-4 w-4 shrink-0 ${
                                    isSelected
                                      ? 'text-white/80'
                                      : 'text-slate-400'
                                  }`}
                                />
                              )}
                              <div className="min-w-0 flex-1">
                                <span className="line-clamp-2 leading-snug">
                                  <span className="mr-1 font-mono text-xs opacity-85">
                                    [{idxLabel}]
                                  </span>
                                  {node.title}
                                </span>
                                {node.tier === 'elective' && (
                                  <span
                                    className={`mt-1 inline-block rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                                      isSelected
                                        ? 'border-white/40 bg-black/20 text-white'
                                        : 'border-slate-700 bg-slate-950 text-slate-400'
                                    }`}
                                  >
                                    拓展备查
                                  </span>
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}

              {otherTrackMatchedNodes.length > 0 && (
                <div className="space-y-2 border-t-2 border-dashed border-slate-700 pt-3">
                  <div className="flex items-center justify-between gap-2 rounded-xl border-2 border-[#1C1F26] bg-[#FFB800] px-3 py-1.5 font-mono text-xs font-black text-[#1C1F26]">
                    <span>🌐 其他专题库匹配 ({otherTrackMatchedNodes.length})</span>
                    <span className="text-[10px]">点击直跳</span>
                  </div>
                  <div className="space-y-1.5">
                    {otherTrackMatchedNodes.map((node) => {
                      const isSelected = selectedNodeId === node.node_id;
                      const isDone = completedNodeIds.includes(node.node_id);
                      const trackKey = getNodeTrackFilter(node);
                      return (
                        <button
                          key={node.node_id}
                          type="button"
                          onClick={() => {
                            onSelectNode(node.node_id);
                            setMobileTreeOpen(false);
                          }}
                          className={`brutalist-shadow-sm flex w-full items-start gap-2 rounded-xl border-2 border-slate-800 p-2.5 text-left text-xs font-bold transition-all ${
                            isSelected
                              ? 'bg-[#FF5A26] text-white'
                              : 'bg-slate-900 text-slate-100 hover:bg-[#FFB800] hover:text-[#1C1F26]'
                          }`}
                        >
                          {isDone ? (
                            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#007F83]" />
                          ) : (
                            <Circle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                          )}
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-1">
                              <span className="rounded bg-[#007F83] px-1.5 py-0.5 font-mono text-[10px] font-black text-white">
                                {SHORT_TRACK_TAG[trackKey]}
                              </span>
                              {node.tier === 'elective' && (
                                <span className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                                  拓展备查
                                </span>
                              )}
                            </div>
                            <div className="line-clamp-2 leading-snug">
                              {node.title}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </aside>
    );
  }

  const platformsToShow: SourcePlatform[] = [
    'GitHub',
    'Official_Site',
    'WeChat_MP',
    'arXiv',
    'Zhihu',
    'Video_Channel',
    'Community',
  ];

  const isSourcesView = feedSubView === 'sources';
  const effectiveSourcesCount = sources.length > 0 ? sources.length : (sourcesCount ?? 0);

  return (
    <aside className="space-y-4">
      {/* Intelligence Channel Navigation (hidden on <lg when mobile sub-deck is shown) */}
      <div
        className={`brutalist-shadow rounded-2xl border-2 border-slate-800 bg-slate-900 p-4 ${
          isSourcesView ? 'hidden lg:block' : ''
        }`}
      >
        <div className="mb-3 flex items-center justify-between border-b-2 border-slate-800 pb-2">
          <h2 className="flex items-center gap-1.5 font-mono text-xs font-extrabold uppercase text-slate-100">
            <Compass className="h-3.5 w-3.5 text-[#FF5A26]" />
            <span>情报频道</span>
          </h2>
        </div>

        <div className="grid grid-cols-1 gap-1.5">
          {(
            [
              ['today', '🧭 今日总览 (4路总控)'],
              ...FRONTIER_CHANNEL_ORDER.map((ch) => [ch, CHANNELS_META[ch].name] as const),
            ] as [FeedSubView, string][]
          ).map(([sub, label]) => {
            const active = feedSubView === sub;
            return (
              <button
                key={sub}
                type="button"
                onClick={() => onSelectFeedSubView(sub)}
                aria-current={active ? 'page' : undefined}
                className={`flex w-full items-center justify-between rounded-xl border-2 px-3 py-1.5 text-left text-xs font-extrabold transition ${
                  active
                    ? 'brutalist-shadow-sm border-[#1C1F26] bg-[#007F83] text-white'
                    : 'border-slate-800 bg-slate-950 text-slate-200 hover:border-[#007F83] hover:text-[#007F83]'
                }`}
              >
                <span className="truncate">{label}</span>
                {active && <span className="font-mono text-[10px]">●</span>}
              </button>
            );
          })}
        </div>

        {/* Source Matrix nested as the directory/management view of Frontline Intelligence */}
        <div className="mt-2.5 border-t border-slate-800/40 pt-2.5">
          <button
            type="button"
            onClick={() => onSelectFeedSubView('sources')}
            aria-current={isSourcesView ? 'page' : undefined}
            className={`flex w-full items-center justify-between rounded-xl border-2 px-3 py-1.5 text-left text-xs font-extrabold transition ${
              isSourcesView
                ? 'brutalist-shadow-sm border-[#1C1F26] bg-[#007F83] text-white'
                : 'border-slate-800 bg-slate-950 text-slate-200 hover:border-[#007F83] hover:text-[#007F83]'
            }`}
          >
            <span className="truncate">🛰️ 信源矩阵</span>
            <span
              className={`font-mono text-[10px] font-black ${
                isSourcesView ? 'text-[#E1F3F0]' : 'text-slate-400'
              }`}
            >
              {isSourcesView ? '●' : `[${effectiveSourcesCount}]`}
            </span>
          </button>
        </div>
      </div>

      {/* Matrix Layer & Platform Filters (shown when browsing 信源矩阵) */}
      {isSourcesView && (
        <>
          {/* 1. Matrix Layer (Single-Select) */}
          <div className="brutalist-shadow rounded-2xl border-2 border-slate-800 bg-slate-900 p-4">
            <div className="mb-3 flex items-center justify-between border-b-2 border-slate-800 pb-2">
              <h2 className="flex items-center gap-1.5 font-mono text-xs font-extrabold uppercase text-slate-100">
                <Layers className="h-3.5 w-3.5 text-[#007F83]" />
                <span>01 // 矩阵层级</span>
              </h2>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={onResetFilters}
                  className="inline-flex items-center gap-1 rounded-full border border-[#1C1F26] bg-[#FFB800] px-2.5 py-0.5 font-mono text-[11px] font-extrabold text-[#1C1F26]"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>重置</span>
                </button>
              )}
            </div>

            <div className="space-y-2">
              <button
                type="button"
                onClick={() => onSelectLayer('all')}
                className={`flex w-full items-center justify-between rounded-xl border-2 border-slate-800 px-3 py-2 text-xs font-bold transition ${
                  selectedLayer === 'all'
                    ? 'brutalist-shadow-sm bg-[#007F83] text-white'
                    : 'bg-slate-950 text-slate-100 hover:bg-[#FFB800] hover:text-[#1C1F26]'
                }`}
              >
                <span>全部席位 (ALL)</span>
                <span className="font-mono text-xs font-black">[{effectiveSourcesCount}]</span>
              </button>

              {MATRIX_LAYER_OPTIONS.map((layer) => {
                const isSelected = selectedLayer === layer.value;
                const count = sources.filter((source) => source.layer_type === layer.value).length;

                return (
                  <button
                    key={layer.value}
                    type="button"
                    onClick={() => onSelectLayer(layer.value)}
                    className={`flex w-full items-center justify-between rounded-xl border-2 border-slate-800 px-3 py-2 text-xs font-bold transition ${
                      isSelected
                        ? 'brutalist-shadow-sm bg-[#007F83] text-white'
                        : 'bg-slate-950 text-slate-100 hover:bg-[#FFB800] hover:text-[#1C1F26]'
                    }`}
                  >
                    <span>{layer.label}</span>
                    <span className="font-mono text-xs font-black">[{count}]</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Source platforms */}
          <div className="brutalist-shadow rounded-2xl border-2 border-slate-800 bg-slate-900 p-4">
            <div className="mb-3 flex items-center justify-between border-b-2 border-slate-800 pb-2">
              <h2 className="font-mono text-xs font-extrabold uppercase text-slate-100">
                02 // 渠道来源
              </h2>
              {selectedPlatforms.length > 0 && (
                <span className="rounded-full bg-[#007F83] px-2.5 py-0.5 font-mono text-[10px] font-black text-white">
                  {selectedPlatforms.length} 项
                </span>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {platformsToShow.map((platform) => {
                const active = selectedPlatforms.includes(platform);
                const meta = PLATFORM_META[platform];
                const count = sources.filter((source) => source.platform === platform).length;
                return (
                  <button
                    key={platform}
                    type="button"
                    onClick={() => onTogglePlatform(platform)}
                    className={`te-keycap rounded-full border-2 border-slate-800 px-3 py-1 font-mono text-xs font-bold transition ${
                      active
                        ? 'bg-[#007F83] text-white'
                        : 'bg-slate-950 text-slate-100 hover:bg-[#FFB800] hover:text-[#1C1F26]'
                    }`}
                  >
                    {meta.shortLabel}{' '}
                    <span className="text-[10px] opacity-80">[{count}]</span>
                  </button>
                );
              })}
            </div>
            <p className="mt-3 border-t border-slate-800/60 pt-2.5 text-[11px] font-medium leading-relaxed text-slate-400">
              在右侧面板顶部选择频道，可按关键字搜索信源。
            </p>
          </div>
        </>
      )}
    </aside>
  );
}
