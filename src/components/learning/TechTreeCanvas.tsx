'use client';

import { indexLearningResources } from '@/lib/resource-index';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Bookmark,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Circle,
  Clock,
  Compass,
  Download,
  ExternalLink,
  FileCode2,
  FlaskConical,
  Layers,
  Link2,
  Loader2,
  Map as MapIcon,
  Megaphone,
  RotateCcw,
  Sparkles,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import {
  estimateNoteReadingStats,
  sanitizeCompletedNodeIds,
  STUDY_TRACK_META,
} from '@/lib/learning-helpers';
import {
  CuratedItem,
  getNodeTrackFilter,
  LearningNode,
  LearningTrackFilter,
  matchesLearningTrackFilter,
  SPINE_PHASE_NAMES,
} from '@/lib/types';
import { useStudyProgress } from '@/lib/study-progress/client';
import { MarkdownNoteViewer } from './MarkdownNoteViewer';
import { SubmoduleResourceMatrix } from './SubmoduleResourceMatrix';

const CuratedItemCard = dynamic(
  () => import('../feed/CuratedItemCard').then((m) => m.CuratedItemCard),
  { ssr: false }
);

export { estimateNoteReadingStats, STUDY_TRACK_META as TRACK_META };

const NOTE_SCROLL_STORAGE_KEY = 'embodiedfree_note_scroll_v1';

/** Module-level client cache for visited Markdown lecture notes (zero-flash instant switch). */
const clientNoteCache = new Map<string, string>();

interface SavedScrollRecord {
  offset: number;
  ratio: number;
  updatedAt: number;
}

type ReaderTabId = 'lecture' | 'resources' | 'related';

export interface TechTreeCanvasProps {
  nodes: LearningNode[];
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string | null, headingAnchor?: string) => void;
  spineDetourFromNodeId?: string | null;
  onReturnToSpine?: () => void;
  trackFilter: LearningTrackFilter;
  onSelectTrackFilter: (track: LearningTrackFilter) => void;
  completedNodeIds: string[];
  onToggleComplete: (nodeId: string) => void;
  onSetCompletedNodeIds?: (ids: string[]) => void;
  scrollToHeading?: string | null;
  allItems: CuratedItem[];
  upvotedItemIds: string[];
  onToggleUpvote: (itemId: string) => void;
  onSelectSource: (item: CuratedItem) => void;
}

const DIFFICULTY_BADGE: Record<
  LearningNode['difficulty'],
  { label: string; cls: string }
> = {
  Beginner: {
    label: '基础底座',
    cls: 'rounded-full border border-[#1C1F26] bg-[#FFB800] text-[#1C1F26] font-extrabold',
  },
  Intermediate: {
    label: '工程进阶',
    cls: 'rounded-full border border-[#1C1F26] bg-[#007F83] text-white font-extrabold',
  },
  Advanced: {
    label: '前沿攻坚',
    cls: 'rounded-full border border-[#1C1F26] bg-[#FF5A26] text-white font-extrabold',
  },
};

const ALL_DOMAINS_META: ReadonlyArray<{
  id: Exclude<LearningTrackFilter, 'all' | 'spine'>;
  label: string;
  subtitle: string;
}> = [
  {
    id: 'embodied',
    label: '🤖 具身核心专卷 (Stage 1–6)',
    subtitle: '机电执行器 · 李群运动学 · 动力学控制 · SLAM规划 · MuJoCo/Isaac · RL/VLA/SO-101',
  },
  {
    id: 'python',
    label: '🐍 Python 具身编排底座',
    subtitle: '对象模型 · 异步并发 · NumPy 张量 · 实验防泄漏与工程化',
  },
  {
    id: 'cpp',
    label: '⚙️ C++ 实时系统与现代特性',
    subtitle: 'RAII 内存生命周期 · 模板零开销抽象 · C++20 无锁并发与 1kHz 伺服',
  },
  {
    id: 'cs',
    label: '🖥️ CS 系统、Linux 与 Docker 容器',
    subtitle: '计算机素养 · OS/算法/GPU 异构计算 · 机载 Linux 运维 · Docker 与二进制分析',
  },
  {
    id: 'ds',
    label: '📊 数据科学与实验评估',
    subtitle: '问题建模 · 统计检验 · 防泄漏清洗与云边数据生命周期',
  },
  {
    id: 'ai',
    label: '🧠 AI 与数学全景底座',
    subtitle: '线性代数/优化/贝叶斯 · 统计学习 · 扩散流匹配 · 深度强化学习 · 三维感知',
  },
  {
    id: 'llm-base',
    label: '🔤 LLM 原理基础',
    subtitle: 'Tokenizer · 缩放注意力 · Transformer 骨干 · 预训练对齐与 LoRA 数学',
  },
  {
    id: 'llm-eng',
    label: '🛠️ LLM 工程与推理部署',
    subtitle: 'PEFT 微调 · 混合精度与 INT4 量化 · vLLM 实时推理 · 安全护栏',
  },
  {
    id: 'agent',
    label: '🕸️ Agentic 智能体与具身 Harness',
    subtitle: '21 大核心设计模式 · MCP 协议 · 动作空间流形 · 异常恢复状态机',
  },
];

function readScrollMap(): Record<string, SavedScrollRecord> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(NOTE_SCROLL_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function TechTreeCanvas({
  nodes,
  selectedNodeId,
  onSelectNode,
  spineDetourFromNodeId,
  onReturnToSpine,
  trackFilter,
  onSelectTrackFilter,
  completedNodeIds,
  onToggleComplete,
  onSetCompletedNodeIds,
  scrollToHeading,
  allItems,
  upvotedItemIds,
  onToggleUpvote,
  onSelectSource,
}: TechTreeCanvasProps) {
  const [loadedNote, setLoadedNote] = useState<{ key: string; markdown: string } | null>(null);
  const [noteLoading, setNoteLoading] = useState(false);
  const [noteError, setNoteError] = useState<string | null>(null);
  const [roadmapOpen, setRoadmapOpen] = useState(false);
  const [readerTab, setReaderTab] = useState<ReaderTabId>('lecture');
  const [topologyDetailsOpen, setTopologyDetailsOpen] = useState(false);
  const [expandedAllDomains, setExpandedAllDomains] = useState<
    Record<string, boolean>
  >({ embodied: true });
  const [copiedStandaloneUrl, setCopiedStandaloneUrl] = useState(false);
  const [resumeRecord, setResumeRecord] = useState<SavedScrollRecord | null>(
    null
  );
  const [localCompletedOverride, setLocalCompletedOverride] = useState<
    string[] | null
  >(null);
  const {
    verifiedLabs: verifiedLabIds,
    persisted: studyProgressPersisted,
    markLabVerified: handleMarkLabVerified,
    setVerifiedLabs: setSyncedVerifiedLabs,
  } = useStudyProgress();
  const [progressNotice, setProgressNotice] = useState<string | null>(null);

  const readerSectionRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Sync local override whenever parent state updates
  useEffect(() => {
    setLocalCompletedOverride(null);
  }, [completedNodeIds]);

  const effectiveCompletedIds = localCompletedOverride ?? completedNodeIds;

  const handleToggleNode = useCallback(
    (nodeId: string) => {
      if (localCompletedOverride !== null) {
        const next = localCompletedOverride.includes(nodeId)
          ? localCompletedOverride.filter((id) => id !== nodeId)
          : [...localCompletedOverride, nodeId];
        setLocalCompletedOverride(next);
        if (onSetCompletedNodeIds) {
          onSetCompletedNodeIds(next);
          return;
        }
      }
      onToggleComplete(nodeId);
    },
    [localCompletedOverride, onSetCompletedNodeIds, onToggleComplete]
  );

  const selectedNode = selectedNodeId
    ? nodes.find((n) => n.node_id === selectedNodeId) ?? null
    : null;
  const lectureKey = selectedNode?.note_file
    ? `${selectedNode.note_track || 'embodied-core'}:${selectedNode.note_file}`
    : null;
  const noteMarkdown = loadedNote && loadedNote.key === lectureKey ? loadedNote.markdown : null;
  const pendingReaderTabRef = useRef<ReaderTabId | null>(null);

  // Always default to "📖 讲义正文" when switching chapters or deep-linking to a heading
  useEffect(() => {
    if (pendingReaderTabRef.current) {
      setReaderTab(pendingReaderTabRef.current);
      pendingReaderTabRef.current = null;
    } else {
      setReaderTab('lecture');
    }
    setTopologyDetailsOpen(false);
  }, [selectedNode?.node_id, scrollToHeading]);

  // Fetch project-local study Markdown lecture note (with instant client Map cache)
  useEffect(() => {
    const file = selectedNode?.note_file;
    if (!file) {
      setLoadedNote(null);
      setNoteError(null);
      setNoteLoading(false);
      return;
    }

    const track = selectedNode.note_track || 'embodied-core';
    const cacheKey = `${track}:${file}`;
    const cached = clientNoteCache.get(cacheKey);
    if (cached !== undefined) {
      setLoadedNote({ key: cacheKey, markdown: cached });
      setNoteError(null);
      setNoteLoading(false);
      return;
    }

    const controller = new AbortController();
    setNoteLoading(true);
    setNoteError(null);

    fetch(
      `/api/study/note?track=${encodeURIComponent(track)}&file=${encodeURIComponent(file)}`,
      { signal: controller.signal }
    )
      .then((res) => res.json())
      .then((data) => {
        if (controller.signal.aborted) return;
        if (data.ok && typeof data.content === 'string') {
          clientNoteCache.set(cacheKey, data.content);
          setLoadedNote({ key: cacheKey, markdown: data.content });
        } else {
          setLoadedNote(null);
          setNoteError(data.error || '加载章节讲义失败');
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setLoadedNote(null);
          setNoteError('网络异常，无法读取章节讲义');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setNoteLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [selectedNode?.note_file, selectedNode?.note_track]);

  // Load saved scroll position when opening a chapter
  useEffect(() => {
    if (!selectedNode?.node_id || scrollToHeading) {
      setResumeRecord(null);
      return;
    }
    const map = readScrollMap();
    const rec = map[selectedNode.node_id];
    if (rec && rec.offset > 320 && rec.ratio >= 5) {
      setResumeRecord(rec);
    } else {
      setResumeRecord(null);
    }
  }, [selectedNode?.node_id, scrollToHeading]);

  // Automatically remember reading scroll offset per chapter (debounced to avoid 60-120Hz localStorage writes)
  useEffect(() => {
    const nodeId = selectedNode?.node_id;
    if (!nodeId || !noteMarkdown || noteLoading || readerTab !== 'lecture') {
      return;
    }

    let rafId: number | null = null;
    let persistTimer: number | null = null;
    let pendingEntry: { offset: number; ratio: number; updatedAt: number } | null = null;

    const flushPendingScroll = () => {
      if (!pendingEntry) return;
      const entry = pendingEntry;
      pendingEntry = null;
      try {
        const map = readScrollMap();
        map[nodeId] = entry;
        localStorage.setItem(NOTE_SCROLL_STORAGE_KEY, JSON.stringify(map));
      } catch {
        // Ignore storage quota errors
      }
    };

    function onScroll() {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        const el = readerSectionRef.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        const readerTop = window.scrollY + rect.top;
        const offset = Math.round(window.scrollY - readerTop);
        const scrollable = Math.max(
          1,
          el.offsetHeight - window.innerHeight * 0.6
        );

        if (offset > 320) {
          const ratio = Math.min(
            99,
            Math.max(5, Math.round((offset / scrollable) * 100))
          );
          pendingEntry = { offset, ratio, updatedAt: Date.now() };
          if (persistTimer !== null) window.clearTimeout(persistTimer);
          persistTimer = window.setTimeout(() => {
            persistTimer = null;
            flushPendingScroll();
          }, 350);
        }
      });
    }

    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (persistTimer !== null) window.clearTimeout(persistTimer);
      flushPendingScroll();
    };
  }, [selectedNode?.node_id, noteMarkdown, noteLoading, readerTab]);

  const readingStats = useMemo(
    () => (noteMarkdown ? estimateNoteReadingStats(noteMarkdown) : null),
    [noteMarkdown]
  );

  const filteredNodes = useMemo(() => {
    const list = nodes.filter((n) => matchesLearningTrackFilter(n, trackFilter));
    if (trackFilter === 'spine') {
      list.sort((a, b) => (a.spine_order ?? 999) - (b.spine_order ?? 999));
    }
    return list;
  }, [nodes, trackFilter]);

  const stages = useMemo(() => {
    if (trackFilter === 'spine') {
      return Array.from(
        filteredNodes.reduce((map, node) => {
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
      filteredNodes.reduce((map, node) => {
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
  }, [filteredNodes, trackFilter]);

  // Sequential navigation (Prev / Next chapter in current filtered list or global list)
  const { prevNode, nextNode } = useMemo(() => {
    if (!selectedNode) return { prevNode: null, nextNode: null };
    const list = filteredNodes.some((n) => n.node_id === selectedNode.node_id)
      ? filteredNodes
      : nodes;
    const idx = list.findIndex((n) => n.node_id === selectedNode.node_id);
    if (idx === -1) return { prevNode: null, nextNode: null };
    return {
      prevNode: idx > 0 ? list[idx - 1] : null,
      nextNode: idx < list.length - 1 ? list[idx + 1] : null,
    };
  }, [selectedNode, filteredNodes, nodes]);

  const byNode = useMemo(() => indexLearningResources(allItems), [allItems]);
  const mountedItems = useMemo(() => {
    return selectedNode
      ? byNode.get(selectedNode.node_id) ?? []
      : allItems.filter((item) => item.node_ids.length > 0);
  }, [selectedNode, allItems, byNode]);

  const parentNodes = useMemo(() => {
    return selectedNode
      ? nodes.filter((n) => selectedNode.parent_ids.includes(n.node_id))
      : [];
  }, [selectedNode, nodes]);

  const childNodes = useMemo(() => {
    return selectedNode
      ? nodes.filter((n) => n.parent_ids.includes(selectedNode.node_id))
      : [];
  }, [selectedNode, nodes]);

  const counts = useMemo(() => {
    const map: Record<LearningTrackFilter, number> = {
      spine: 0,
      embodied: 0,
      python: 0,
      cpp: 0,
      cs: 0,
      ds: 0,
      ai: 0,
      'llm-base': 0,
      'llm-eng': 0,
      agent: 0,
      all: nodes.length,
    };
    for (const n of nodes) {
      map[getNodeTrackFilter(n)]++;
      if (typeof n.spine_order === 'number') {
        map.spine++;
      }
    }
    return map;
  }, [nodes]);

  const spineCompletedCount = useMemo(() => {
    return nodes.filter(
      (n) =>
        typeof n.spine_order === 'number' &&
        effectiveCompletedIds.includes(n.node_id)
    ).length;
  }, [nodes, effectiveCompletedIds]);

  const resourceEntryCount = useMemo(() => {
    if (!selectedNode?.resource_groups?.length) return 0;
    return selectedNode.resource_groups.reduce(
      (sum, g) =>
        sum +
        g.items.length +
        (g.tables?.reduce((tSum, t) => tSum + t.rows.length, 0) ?? 0),
      0
    );
  }, [selectedNode]);

  const hasResourceGroups = Boolean(
    selectedNode?.resource_groups && selectedNode.resource_groups.length > 0
  );
  const relatedItemCount = mountedItems.length;
  const spineDetourOriginNode = useMemo(
    () =>
      spineDetourFromNodeId
        ? (nodes.find((n) => n.node_id === spineDetourFromNodeId) ?? null)
        : null,
    [spineDetourFromNodeId, nodes]
  );

  function scrollToReader() {
    setTimeout(() => {
      readerSectionRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      });
    }, 40);
  }

  function handleSelectFromRoadmap(nodeId: string) {
    onSelectNode(nodeId);
    setRoadmapOpen(false);
    scrollToReader();
  }

  function handleJumpToEntryPoint(nodeId: string) {
    if (trackFilter !== 'spine') {
      onSelectTrackFilter('spine');
    }
    onSelectNode(nodeId);
    setRoadmapOpen(false);
    scrollToReader();
  }

  function handleResumeReading() {
    const el = readerSectionRef.current;
    if (!el || !resumeRecord) return;
    const readerTop = window.scrollY + el.getBoundingClientRect().top;
    const scrollable = Math.max(
      1,
      el.offsetHeight - window.innerHeight * 0.6
    );
    const dynamicOffset =
      el.offsetHeight > 400 && resumeRecord.ratio > 0
        ? Math.round((resumeRecord.ratio / 100) * scrollable)
        : resumeRecord.offset;
    window.scrollTo({
      top: readerTop + dynamicOffset,
      behavior: 'smooth',
    });
    setResumeRecord(null);
  }

  async function handleCopyStandaloneUrl() {
    if (!selectedNode) return;
    try {
      const url = `${window.location.origin}/learn/${selectedNode.node_id}`;
      await navigator.clipboard.writeText(url);
      setCopiedStandaloneUrl(true);
      setTimeout(() => setCopiedStandaloneUrl(false), 1800);
    } catch {
      setCopiedStandaloneUrl(false);
    }
  }

  function handleExportProgress() {
    const payload = {
      schema: 'embodiedfree.learning_progress.v1',
      version: '1.1.0',
      exported_at: new Date().toISOString(),
      completed_count: effectiveCompletedIds.length,
      total_nodes: nodes.length,
      completed_node_ids: effectiveCompletedIds,
      verified_lab_ids: verifiedLabIds,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const dateTag = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `embodiedfree-progress-${dateTag}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setProgressNotice(`已导出 ${effectiveCompletedIds.length} 节通关与 ${verifiedLabIds.length} 枚实验徽章 JSON`);
    setTimeout(() => setProgressNotice(null), 3000);
  }

  function handleImportProgressFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}'));
        const rawList = Array.isArray(parsed)
          ? parsed
          : Array.isArray(parsed?.completed_node_ids)
            ? parsed.completed_node_ids
            : Array.isArray(parsed?.completedNodeIds)
              ? parsed.completedNodeIds
              : null;

        if (!rawList) {
          setProgressNotice('导入失败：JSON 中未找到 completed_node_ids 数组');
          setTimeout(() => setProgressNotice(null), 3500);
          return;
        }

        const sanitized = sanitizeCompletedNodeIds(rawList, nodes);
        setLocalCompletedOverride(sanitized);
        if (onSetCompletedNodeIds) {
          onSetCompletedNodeIds(sanitized);
        }
        const rawLabs = Array.isArray(parsed?.verified_lab_ids)
          ? parsed.verified_lab_ids
          : Array.isArray(parsed?.verifiedLabs)
            ? parsed.verifiedLabs
            : null;
        if (rawLabs) {
          const sanitizedLabs = sanitizeCompletedNodeIds(rawLabs, nodes);
          setSyncedVerifiedLabs(sanitizedLabs);
        }
        setProgressNotice(
          `✓ 已导入并迁移同步 ${sanitized.length} / ${nodes.length} 节通关进度`
        );
        setTimeout(() => setProgressNotice(null), 3500);
      } catch {
        setProgressNotice('导入失败：请选择合法的通关进度 JSON 文件');
        setTimeout(() => setProgressNotice(null), 3500);
      }
    };
    reader.readAsText(file);
  }

  const showRoadmap = roadmapOpen || !selectedNode;

  const foundationTrackButtons: ReadonlyArray<{
    id: LearningTrackFilter;
    label: string;
    count: number;
  }> = [
    { id: 'python', label: '🐍 Python', count: counts.python },
    { id: 'cpp', label: '⚙️ C++', count: counts.cpp },
    { id: 'cs', label: '🖥️ CS 系统', count: counts.cs },
    { id: 'ds', label: '📊 数据科学', count: counts.ds },
    { id: 'ai', label: '🧠 AI 与数学', count: counts.ai },
    { id: 'llm-base', label: '🔤 LLM 原理', count: counts['llm-base'] },
    { id: 'llm-eng', label: '🛠️ LLM 工程', count: counts['llm-eng'] },
    { id: 'agent', label: '🕸️ Agentic', count: counts.agent },
    { id: 'all', label: '🗂️ 全库总览', count: counts.all },
  ];

  function renderRoadmapNodeCard(node: LearningNode) {
    const isSelected = selectedNodeId === node.node_id;
    const isCompleted = effectiveCompletedIds.includes(node.node_id);
    const diffMeta = DIFFICULTY_BADGE[node.difficulty];
    const mountedCount = byNode.get(node.node_id)?.length ?? 0;

    const isPrereqOfSelected =
      selectedNode?.parent_ids.includes(node.node_id) ?? false;
    const isChildOfSelected =
      selectedNode !== null && node.parent_ids.includes(selectedNode.node_id);

    return (
      <div
        key={node.node_id}
        role="button"
        tabIndex={0}
        onClick={() => handleSelectFromRoadmap(node.node_id)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handleSelectFromRoadmap(node.node_id);
          }
        }}
        className={`brutalist-shadow cursor-pointer rounded-2xl border-2 border-slate-800 p-4 transition-all focus:outline-none focus:ring-2 focus:ring-[#FFB800] ${
          isSelected
            ? 'bg-[#007F83] text-white'
            : isPrereqOfSelected
              ? 'bg-[#FFB800] text-[#1C1F26]'
              : isChildOfSelected
                ? 'bg-slate-900 ring-2 ring-[#FF5A26]'
                : 'bg-slate-900 hover:bg-slate-950'
        }`}
      >
        <div className="mb-2 flex items-start justify-between gap-2 border-b border-current/20 pb-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {typeof node.spine_order === 'number' && (
              <span className="rounded-full border border-[#1C1F26] bg-[#FF5A26] px-2 py-0.5 font-mono text-[11px] font-black text-white">
                #{String(node.spine_order).padStart(2, '0')}
              </span>
            )}
            <span className="rounded-full border border-[#1C1F26] bg-[#1C1F26] px-2.5 py-0.5 font-mono text-xs font-black text-[#FFB800]">
              {node.node_id}
            </span>
            <span
              className={`px-2 py-0.5 font-mono text-[11px] ${
                isSelected
                  ? 'rounded-full border border-[#1C1F26] bg-white font-bold text-[#1C1F26]'
                  : diffMeta.cls
              }`}
            >
              {diffMeta.label}
            </span>
            {node.tier === 'elective' && (
              <span className="rounded-full border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-[11px] font-bold text-slate-300">
                拓展备查
              </span>
            )}
            {isPrereqOfSelected && (
              <span className="rounded-full border border-[#1C1F26] bg-[#FF5A26] px-2 py-0.5 font-mono text-[11px] font-black text-white">
                ← 前置依赖
              </span>
            )}
            {isChildOfSelected && (
              <span className="rounded-full border border-[#1C1F26] bg-[#FF5A26] px-2 py-0.5 font-mono text-[11px] font-black text-white">
                解锁后置 →
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleToggleNode(node.node_id);
            }}
            className={`inline-flex shrink-0 items-center gap-1 rounded-full border-2 border-[#1C1F26] px-2.5 py-0.5 font-mono text-xs font-black transition ${
              isCompleted
                ? 'bg-[#FFB800] text-[#1C1F26]'
                : 'bg-white text-[#1C1F26] hover:bg-[#FFB800]'
            }`}
            title="点击切换通关打卡状态"
          >
            {isCompleted ? (
              <>
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>已通</span>
              </>
            ) : (
              <>
                <Circle className="h-3.5 w-3.5" />
                <span>打卡</span>
              </>
            )}
          </button>
        </div>

        <h3
          className={`mb-1.5 text-base font-extrabold leading-snug ${
            isSelected
              ? 'text-white'
              : isPrereqOfSelected
                ? 'text-[#1C1F26]'
                : 'text-slate-100'
          }`}
        >
          {node.title}
        </h3>
        <p
          className={`mb-2.5 line-clamp-2 text-xs font-medium leading-relaxed ${
            isSelected
              ? 'text-white/90'
              : isPrereqOfSelected
                ? 'text-[#2D2A26]'
                : 'text-slate-300'
          }`}
        >
          {node.summary}
        </p>

        {node.parent_ids.length > 0 &&
          (trackFilter === 'spine' || trackFilter === 'embodied') && (
            <div className="mb-2 flex flex-wrap items-center gap-1 font-mono text-[11px]">
              <span className="opacity-75">← 先修:</span>
              {node.parent_ids.slice(0, 4).map((pid) => (
                <span
                  key={pid}
                  className={`rounded border px-1.5 py-0.5 ${
                    isPrereqOfSelected
                      ? 'border-[#1C1F26]/30 bg-[#FAF5E8] text-[#1C1F26]'
                      : 'border-slate-700/80 bg-slate-950/80 text-[#8F5300] dark:text-[#FFB800]'
                  }`}
                >
                  {pid}
                </span>
              ))}
              {node.parent_ids.length > 4 && (
                <span className="opacity-75">+{node.parent_ids.length - 4}</span>
              )}
            </div>
          )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1">
            {node.key_tools.slice(0, 3).map((tool) => (
              <span
                key={tool}
                className="inline-flex items-center gap-1 rounded-full border border-[#1C1F26] bg-white px-2 py-0.5 font-mono text-[11px] font-bold text-[#1C1F26]"
              >
                <Wrench className="h-2.5 w-2.5 text-[#007F83]" />
                {tool}
              </span>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            {node.resource_groups && node.resource_groups.length > 0 && (
              <span
                className={`font-mono text-[11px] font-black ${
                  isSelected
                    ? 'text-[#FFD147]'
                    : isPrereqOfSelected
                      ? 'text-[#1C1F26]'
                      : 'text-[#8F5300] dark:text-[#FFB800]'
                }`}
              >
                [{node.resource_groups.length}类资源]
              </span>
            )}
            {mountedCount > 0 && (
              <span className="font-mono text-[11px] font-black">
                [{mountedCount}情报]
              </span>
            )}
            <span className="inline-flex items-center gap-1 rounded-full border border-[#1C1F26] bg-[#FFB800] px-2.5 py-0.5 font-mono text-[11px] font-black text-[#1C1F26]">
              <FileCode2 className="h-3 w-3" />
              <span>精读 →</span>
            </span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Compact Dual-Layer Macro Curriculum Navigation Bar */}
      <div className="brutalist-shadow rounded-2xl border-2 border-slate-800 bg-slate-900 p-3.5 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="-skew-x-6 rounded-md border-2 border-[#1C1F26] bg-[#007F83] px-2.5 py-0.5 font-mono text-[11px] font-black text-white shadow-[2px_2px_0px_#1C1F26]">
              <span className="inline-block skew-x-6">✦ SPACE_MANUAL</span>
            </span>
            <h1 className="text-base font-extrabold tracking-tight text-slate-100 sm:text-lg">
              具身学习门户
            </h1>
            <span className="font-mono text-xs font-bold text-slate-400">
              主干必修{' '}
              <strong className="text-[#8F5300] dark:text-[#FFB800]">
                {spineCompletedCount}/{counts.spine}
              </strong>{' '}
              · 全库已通{' '}
              <strong className="text-[#FF5A26]">
                {effectiveCompletedIds.length}/{nodes.length}
              </strong>
              {studyProgressPersisted && (
                <span
                  title="通关记录与 Pyodide 实验徽章已跨浏览器持久化至本地 data/study-progress.json（永久保存，不随 100 天已读窗口过期）"
                  className="ml-2 inline-flex items-center rounded-full border border-[#007F83]/45 bg-[#007F83]/15 px-2 py-0.5 text-[10px] font-black text-[#007F83]"
                >
                  跨浏览器持久化
                </span>
              )}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {progressNotice && (
              <span className="rounded-full border-2 border-[#1C1F26] bg-[#FFB800] px-2.5 py-0.5 font-mono text-[11px] font-black text-[#1C1F26]">
                {progressNotice}
              </span>
            )}

            <button
              type="button"
              onClick={handleExportProgress}
              title="将当前通关打卡进度导出为本地 JSON 备份"
              className="te-keycap inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-950 px-2.5 py-1 font-mono text-[11px] font-extrabold text-slate-200 transition hover:bg-[#FFB800] hover:text-[#1C1F26]"
            >
              <Download className="h-3 w-3 text-[#007F83]" />
              <span>导出</span>
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title="从本地 JSON 文件恢复通关打卡进度（兼容旧版节点自动迁移）"
              className="te-keycap inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-950 px-2.5 py-1 font-mono text-[11px] font-extrabold text-slate-200 transition hover:bg-[#FFB800] hover:text-[#1C1F26]"
            >
              <Upload className="h-3 w-3 text-[#FF5A26]" />
              <span>导入</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleImportProgressFile}
              className="hidden"
            />

            <button
              type="button"
              onClick={() => setRoadmapOpen((prev) => !prev)}
              className={`te-keycap inline-flex items-center gap-1.5 rounded-full border-2 border-[#1C1F26] px-3 py-1 font-mono text-xs font-extrabold transition ${
                showRoadmap
                  ? 'bg-[#007F83] text-white'
                  : 'bg-[#FFB800] text-[#1C1F26] hover:bg-[#FF5A26] hover:text-white'
              }`}
            >
              <MapIcon className="h-3.5 w-3.5" />
              <span>
                {showRoadmap
                  ? '收起星图'
                  : `展开星图 (${filteredNodes.length} 节)`}
              </span>
              {showRoadmap ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </div>

        {/* Layer 1: 主线推荐区 (42-Lecture Spine + 6-Stage 16-Lecture Embodied Core + 3 Onboarding Entry Shortcuts) */}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-[11px] font-black uppercase text-[#8F5300] dark:text-[#FFB800]">
              主线推荐
            </span>
            <button
              type="button"
              onClick={() => onSelectTrackFilter('spine')}
              className={`te-keycap rounded-full border-2 px-3 py-1 font-mono text-xs font-extrabold transition ${
                trackFilter === 'spine'
                  ? 'border-[#1C1F26] bg-[#FF5A26] text-white'
                  : 'border-slate-800 bg-slate-950 text-slate-100 hover:bg-[#FFB800] hover:text-[#1C1F26]'
              }`}
            >
              🎯 具身通关主干道 (42 讲必修脊椎) [{counts.spine}]
            </button>
            <button
              type="button"
              onClick={() => onSelectTrackFilter('embodied')}
              className={`te-keycap rounded-full border-2 px-3 py-1 font-mono text-xs font-extrabold transition ${
                trackFilter === 'embodied'
                  ? 'border-[#1C1F26] bg-[#FF5A26] text-white'
                  : 'border-slate-800 bg-slate-950 text-slate-100 hover:bg-[#FFB800] hover:text-[#1C1F26]'
              }`}
            >
              🤖 具身核心专卷 (6 阶 16 讲) [{counts.embodied}]
            </button>
          </div>

          {trackFilter === 'spine' && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-[11px] font-bold text-slate-400">
                入学起点:
              </span>
              <button
                type="button"
                onClick={() => handleJumpToEntryPoint('py-01')}
                className={`rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-bold transition ${
                  selectedNode?.node_id === 'py-01'
                    ? 'border-[#1C1F26] bg-[#FFB800] text-[#1C1F26]'
                    : 'border-slate-700 bg-slate-950 text-slate-200 hover:border-[#FFB800] hover:text-[#8F5300] dark:hover:text-[#FFB800]'
                }`}
                title="从 Phase 0 第 #01 讲（Python 与具身运行模型）循序渐进全栈通关"
              >
                🌱 零基础起步 (#01)
              </button>
              <button
                type="button"
                onClick={() => handleJumpToEntryPoint('emb-01')}
                className={`rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-bold transition ${
                  selectedNode?.node_id === 'emb-01'
                    ? 'border-[#1C1F26] bg-[#FFB800] text-[#1C1F26]'
                    : 'border-slate-700 bg-slate-950 text-slate-200 hover:border-[#FFB800] hover:text-[#8F5300] dark:hover:text-[#FFB800]'
                }`}
                title="已有编程/AI基础，直奔 Phase 2 第 #20 讲（具身导论、机电执行器与控制仿真）"
              >
                💻 软件/AI转具身 (#20)
              </button>
              <button
                type="button"
                onClick={() => handleJumpToEntryPoint('ai-perc-10')}
                className={`rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-bold transition ${
                  selectedNode?.node_id === 'ai-perc-10'
                    ? 'border-[#1C1F26] bg-[#FFB800] text-[#1C1F26]'
                    : 'border-slate-700 bg-slate-950 text-slate-200 hover:border-[#FFB800] hover:text-[#8F5300] dark:hover:text-[#FFB800]'
                }`}
                title="已有机械/控制基础，免修经典力学与PID，直达 Phase 3 第 #33–#42 讲（三维感知 → VLM/LoRA → ACT/Diffusion → π₀ VLA → SO-101 毕业实战）"
              >
                🦾 机械/控制补VLA (#33)
              </button>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1 font-mono text-[11px] font-bold text-[#007F83] dark:text-[#FFB800]">
                <a
                  href={STUDY_TRACK_META['embodied-core'].sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-0.5 underline-offset-2 hover:underline"
                >
                  FreeRobotics M0–M6 路线
                  <ArrowUpRight aria-hidden="true" className="h-3 w-3 shrink-0" />
                </a>
                <a
                  href="https://freerobotics.vercel.app/start"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-0.5 underline-offset-2 hover:underline"
                >
                  FreeRobotics 起点自测
                  <ArrowUpRight aria-hidden="true" className="h-3 w-3 shrink-0" />
                </a>
              </div>
            </div>
          )}
        </div>

        {/* Layer 2: 底座专题百科区（按需深潜） */}
        <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-slate-800/80 pt-2">
          <span className="font-mono text-[11px] font-bold text-slate-400">
            底座专题百科:
          </span>
          {foundationTrackButtons.map((btn) => {
            const active = trackFilter === btn.id;
            return (
              <button
                key={btn.id}
                type="button"
                onClick={() => onSelectTrackFilter(btn.id)}
                className={`rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-bold transition ${
                  active
                    ? 'border-[#1C1F26] bg-[#007F83] text-white'
                    : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-600 hover:bg-slate-800 hover:text-slate-100'
                }`}
              >
                {btn.label} [{btn.count}]
              </button>
            );
          })}
        </div>
      </div>

      {/* Collapsible ORBIT_TOPOLOGY Interactive Tech Tree Roadmap */}
      {showRoadmap && (
        <div className="bg-tactical-grid brutalist-shadow relative space-y-4 rounded-3xl border-2 border-slate-800 bg-slate-800 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-slate-800 pb-3">
            <div className="flex flex-wrap items-center gap-2 font-mono text-xs font-extrabold tracking-wider text-slate-100">
              <span className="rounded-full bg-[#007F83] px-3 py-0.5 text-white">
                ✦ ORBIT_TOPOLOGY
              </span>
              <span>
                {trackFilter === 'all'
                  ? '全库 9 大领域折叠聚合星图（点击领域按需展开，告别千卡倾倒）'
                  : trackFilter === 'spine'
                    ? '具身智能 42 讲通关主干道 · 四阶递进依赖路线图'
                    : '阶段进阶依赖路线图（点击任意节点立即打开讲义）'}
              </span>
            </div>
            {selectedNode && (
              <button
                type="button"
                onClick={() => setRoadmapOpen(false)}
                className="te-keycap inline-flex items-center gap-1 rounded-full border-2 border-[#1C1F26] bg-[#FFB800] px-3.5 py-1 font-mono text-xs font-black text-[#1C1F26]"
              >
                <span>返回阅读：{selectedNode.node_id}</span>
                <ChevronUp className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {trackFilter === 'all' ? (
            <div className="space-y-3">
              {ALL_DOMAINS_META.map((domain) => {
                const domainNodes = nodes.filter(
                  (n) => getNodeTrackFilter(n) === domain.id
                );
                const doneCount = domainNodes.filter((n) =>
                  effectiveCompletedIds.includes(n.node_id)
                ).length;
                const pct =
                  domainNodes.length > 0
                    ? Math.round((doneCount / domainNodes.length) * 100)
                    : 0;
                const electiveCount = domainNodes.filter(
                  (n) => n.tier === 'elective'
                ).length;
                const isOpen = !!expandedAllDomains[domain.id];

                return (
                  <div
                    key={domain.id}
                    className="overflow-hidden rounded-2xl border-2 border-slate-700 bg-slate-900"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedAllDomains((prev) => ({
                          ...prev,
                          [domain.id]: !prev[domain.id],
                        }))
                      }
                      className="flex w-full flex-wrap items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-slate-800/70"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {isOpen ? (
                            <ChevronDown className="h-4 w-4 shrink-0 text-[#FFB800]" />
                          ) : (
                            <ChevronRight className="h-4 w-4 shrink-0 text-[#FFB800]" />
                          )}
                          <span className="font-mono text-sm font-extrabold text-slate-100">
                            {domain.label}
                          </span>
                          <span className="rounded-full bg-slate-800 px-2 py-0.5 font-mono text-[11px] font-bold text-[#007F83]">
                            {domainNodes.length} 讲
                          </span>
                          {electiveCount > 0 && (
                            <span className="rounded-full border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-[10px] font-bold text-slate-400">
                              含 {electiveCount} 节拓展备查
                            </span>
                          )}
                        </div>
                        <p className="mt-1 pl-6 text-xs text-slate-400">
                          {domain.subtitle}
                        </p>
                      </div>

                      <div className="flex items-center gap-3">
                        <div className="w-28 sm:w-36">
                          <div className="mb-1 flex justify-between font-mono text-[11px] font-bold text-slate-300">
                            <span>
                              {doneCount}/{domainNodes.length}
                            </span>
                            <span className="text-[#8F5300] dark:text-[#FFB800]">{pct}%</span>
                          </div>
                          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-950">
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-[#007F83] to-[#FF5A26]"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                        <span className="rounded-full border border-[#1C1F26] bg-[#FFB800] px-2.5 py-0.5 font-mono text-[11px] font-black text-[#1C1F26]">
                          {isOpen ? '收起' : '展开'}
                        </span>
                      </div>
                    </button>

                    {isOpen && (
                      <div className="grid grid-cols-1 gap-3.5 border-t-2 border-slate-800 bg-slate-950/50 p-4 md:grid-cols-2">
                        {domainNodes.map((node) => renderRoadmapNodeCard(node))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            stages.map((stage, idx) => {
              const stageDone = stage.nodes.filter((n) =>
                effectiveCompletedIds.includes(n.node_id)
              ).length;
              const stagePct =
                stage.nodes.length > 0
                  ? Math.round((stageDone / stage.nodes.length) * 100)
                  : 0;

              return (
                <div key={stage.order} className="space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="brutalist-shadow-sm inline-flex items-center gap-2 rounded-full border-2 border-[#1C1F26] bg-[#007F83] px-4 py-1 font-mono text-xs font-extrabold text-white">
                      <Layers className="h-3.5 w-3.5 shrink-0 text-[#FFB800]" />
                      <span>{stage.name}</span>
                    </div>

                    <div className="flex items-center gap-2.5 rounded-full border-2 border-slate-800 bg-slate-900 px-3 py-1">
                      <div className="h-2 w-20 overflow-hidden rounded-full bg-slate-950">
                        <div
                          className="h-full rounded-full bg-[#FFB800]"
                          style={{ width: `${stagePct}%` }}
                        />
                      </div>
                      <span className="font-mono text-xs font-extrabold text-slate-100">
                        {stageDone}/{stage.nodes.length} ({stagePct}%)
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    {stage.nodes.map((node) => renderRoadmapNodeCard(node))}
                  </div>

                  {idx < stages.length - 1 && (
                    <div className="flex justify-center py-0.5">
                      <span className="rounded-full border-2 border-[#1C1F26] bg-[#FFB800] px-3 py-0.5 font-mono text-xs font-black text-[#1C1F26]">
                        ✦ ▼ 进阶下一阶段
                      </span>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Primary Body-First Tabbed Googie Manual Sheet */}
      <div ref={readerSectionRef} className="scroll-mt-24">
        {selectedNode ? (
          <div className="brutalist-shadow-lg rounded-3xl border-2 border-slate-800 bg-slate-900 p-5 sm:p-8">
            {/* Compact Chapter Specification Header */}
            <div>
              {trackFilter === 'spine' &&
                spineDetourOriginNode &&
                typeof selectedNode.spine_order !== 'number' &&
                onReturnToSpine && (
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border-2 border-[#1C1F26] bg-[#007F83] px-3.5 py-2 text-white">
                    <div className="flex flex-wrap items-center gap-2 font-mono text-xs font-extrabold">
                      <Compass className="h-3.5 w-3.5 shrink-0 text-[#FFB800]" />
                      <span>
                        支线先修查阅中 · 您来自主干道 #{spineDetourOriginNode.spine_order}/42《{spineDetourOriginNode.title}》
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onReturnToSpine();
                        scrollToReader();
                      }}
                      className="te-keycap inline-flex items-center gap-1 rounded-full border-2 border-[#1C1F26] bg-[#FFB800] px-3 py-0.5 font-mono text-xs font-black text-[#1C1F26] transition hover:bg-[#FF5A26] hover:text-white"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>↩ 返回主干道继续</span>
                    </button>
                  </div>
                )}

              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="-skew-x-6 rounded-md border-2 border-[#1C1F26] bg-[#007F83] px-2.5 py-0.5 font-mono text-xs font-black uppercase text-white">
                    <span className="inline-block skew-x-6">
                      ✦ {selectedNode.node_id.toUpperCase()}
                    </span>
                  </span>
                  <span className="rounded-full border border-slate-700 bg-slate-800 px-2.5 py-0.5 font-mono text-xs font-bold text-slate-100">
                    {selectedNode.stage_name}
                  </span>
                  <span className="rounded-full border border-[#1C1F26] bg-[#FFB800] px-2.5 py-0.5 font-mono text-xs font-black text-[#1C1F26]">
                    {DIFFICULTY_BADGE[selectedNode.difficulty].label}
                  </span>
                  {typeof selectedNode.spine_order === 'number' && (
                    <span className="rounded-full border border-[#1C1F26] bg-[#FF5A26] px-2.5 py-0.5 font-mono text-[11px] font-black text-white">
                      🎯 主干道 #{selectedNode.spine_order}/42
                    </span>
                  )}
                  {selectedNode.tier === 'elective' && (
                    <span className="rounded-full border border-slate-700 bg-slate-950 px-2.5 py-0.5 font-mono text-[11px] font-bold text-slate-300">
                      拓展备查
                    </span>
                  )}
                  {verifiedLabIds.includes(selectedNode.node_id) && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-[#1C1F26] bg-[#007F83] px-2.5 py-0.5 font-mono text-[11px] font-black text-white">
                      <FlaskConical className="h-3 w-3 text-[#FFB800]" />
                      <span>🧪 实验已核验</span>
                    </span>
                  )}
                  {readingStats && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-slate-800 bg-slate-950 px-2.5 py-0.5 font-mono text-xs font-extrabold text-[#007F83]">
                      <Clock className="h-3 w-3 text-[#FF5A26]" />
                      <span>
                        约 {readingStats.minutes} 分钟
                        {readingStats.codeLabCount > 0
                          ? ` · ${readingStats.codeLabCount} 实验`
                          : ''}
                      </span>
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <Link
                    href={`/learn/${selectedNode.node_id}`}
                    className="te-keycap inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-950 px-2.5 py-1 font-mono text-xs font-bold text-[#007F83] transition hover:bg-[#FFB800] hover:text-[#1C1F26]"
                    title="打开可独立分享与检索的静态讲义单页"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>独立页</span>
                  </Link>

                  <button
                    type="button"
                    onClick={handleCopyStandaloneUrl}
                    className="te-keycap inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-950 px-2.5 py-1 font-mono text-xs font-bold text-slate-200 transition hover:bg-[#FFB800] hover:text-[#1C1F26]"
                    title="复制本章独立讲义页分享链接"
                  >
                    {copiedStandaloneUrl ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-[#007F83]" />
                        <span>已复制</span>
                      </>
                    ) : (
                      <>
                        <Link2 className="h-3.5 w-3.5" />
                        <span>分享</span>
                      </>
                    )}
                  </button>

                  {prevNode && (
                    <button
                      type="button"
                      onClick={() => onSelectNode(prevNode.node_id)}
                      className="te-keycap inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-950 px-2.5 py-1 font-mono text-xs font-bold text-slate-100 transition hover:bg-[#FFB800] hover:text-[#1C1F26]"
                      title={`上一章：${prevNode.title}`}
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      <span>上一章</span>
                    </button>
                  )}
                  {nextNode && (
                    <button
                      type="button"
                      onClick={() => onSelectNode(nextNode.node_id)}
                      className="te-keycap inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-950 px-2.5 py-1 font-mono text-xs font-bold text-slate-100 transition hover:bg-[#FFB800] hover:text-[#1C1F26]"
                      title={`下一章：${nextNode.title}`}
                    >
                      <span>下一章</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleToggleNode(selectedNode.node_id)}
                    className={`te-keycap inline-flex items-center gap-1 rounded-full border-2 border-[#1C1F26] px-3 py-1 font-mono text-xs font-black transition ${
                      effectiveCompletedIds.includes(selectedNode.node_id)
                        ? 'bg-[#007F83] text-white'
                        : 'bg-[#FF5A26] text-white hover:bg-[#FFB800] hover:text-[#1C1F26]'
                    }`}
                  >
                    {effectiveCompletedIds.includes(selectedNode.node_id) ? (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>已通关</span>
                      </>
                    ) : (
                      <>
                        <Circle className="h-3.5 w-3.5" />
                        <span>标记通关</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {resumeRecord &&
                !noteLoading &&
                noteMarkdown &&
                readerTab === 'lecture' && (
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border-2 border-[#1C1F26] bg-[#FFB800] px-3.5 py-1.5 text-[#1C1F26]">
                    <div className="flex items-center gap-2 font-mono text-xs font-extrabold">
                      <Bookmark className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        自动记忆：您上次已阅读至本章约 {resumeRecord.ratio}% 位置
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleResumeReading}
                        className="inline-flex items-center gap-1 rounded-full border border-[#1C1F26] bg-[#1C1F26] px-2.5 py-0.5 font-mono text-xs font-black text-[#FFB800] transition hover:bg-[#007F83] hover:text-white"
                      >
                        <span>一键续读 ↓</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setResumeRecord(null)}
                        aria-label="忽略续读提示"
                        className="rounded-full p-0.5 hover:bg-black/10"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}

              <h2 className="text-xl font-extrabold tracking-tight text-slate-100 sm:text-2xl">
                {selectedNode.title}
              </h2>

              {/* Compact Chapter Summary + 1-Line Expandable Prerequisites/Tools Strip */}
              <div className="mt-2.5 rounded-xl border border-slate-800 border-l-4 border-l-[#FF5A26] bg-slate-800/75 px-3.5 py-2.5 text-xs leading-relaxed text-slate-200 sm:text-sm">
                <div className="line-clamp-2 sm:line-clamp-none">
                  <span className="mr-2 inline-block rounded bg-[#FFB800] px-1.5 py-0.5 font-mono text-[10px] font-black uppercase text-[#1C1F26]">
                    摘要
                  </span>
                  {selectedNode.summary}
                </div>

                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-700/70 pt-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {selectedNode.key_tools.slice(0, 4).map((tool) => (
                      <span
                        key={tool}
                        className="rounded-full bg-[#007F83]/85 px-2 py-0.5 font-mono text-[11px] font-bold text-white"
                      >
                        {tool}
                      </span>
                    ))}
                    {selectedNode.note_file &&
                      (() => {
                        const track =
                          selectedNode.note_track || 'embodied-core';
                        const trackMeta = STUDY_TRACK_META[track];
                        return (
                          <span className="hidden rounded-full border border-slate-700 bg-slate-950 px-2.5 py-0.5 font-mono text-[11px] text-slate-300 xl:inline-block">
                            📄 {trackMeta.dir}/{selectedNode.note_file}
                          </span>
                        );
                      })()}
                  </div>

                  {(parentNodes.length > 0 || childNodes.length > 0) && (
                    <button
                      type="button"
                      onClick={() => setTopologyDetailsOpen((prev) => !prev)}
                      className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-950 px-2.5 py-0.5 font-mono text-[11px] font-bold text-[#8F5300] transition hover:bg-slate-900 dark:text-[#FFB800]"
                    >
                      <span>
                        前置依赖 ({parentNodes.length}) · 解锁后置 (
                        {childNodes.length})
                      </span>
                      {topologyDetailsOpen ? (
                        <ChevronUp className="h-3 w-3" />
                      ) : (
                        <ChevronDown className="h-3 w-3" />
                      )}
                    </button>
                  )}
                </div>

                {topologyDetailsOpen &&
                  (parentNodes.length > 0 || childNodes.length > 0) && (
                    <div className="mt-2.5 grid grid-cols-1 gap-3 border-t border-slate-700/70 pt-2.5 md:grid-cols-2">
                      {parentNodes.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="font-mono text-[11px] font-extrabold text-slate-100">
                            ← 前置依赖节点 ({parentNodes.length}):
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {parentNodes.map((p) => {
                              const done = effectiveCompletedIds.includes(
                                p.node_id
                              );
                              return (
                                <button
                                  key={p.node_id}
                                  type="button"
                                  onClick={() => onSelectNode(p.node_id)}
                                  className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-900 px-2.5 py-0.5 text-left font-mono text-[11px] font-bold text-slate-100 transition hover:bg-[#FFB800] hover:text-[#1C1F26]"
                                >
                                  {done ? (
                                    <CheckCircle2 className="h-3 w-3 shrink-0 text-[#007F83]" />
                                  ) : (
                                    <Circle className="h-3 w-3 shrink-0 text-slate-400" />
                                  )}
                                  <span className="rounded bg-[#1C1F26] px-1.5 text-[10px] font-black text-[#FFB800]">
                                    {p.node_id}
                                  </span>
                                  <span className="max-w-[170px] truncate">
                                    {p.title}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {childNodes.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="font-mono text-[11px] font-extrabold text-slate-100">
                            解锁后置节点 → ({childNodes.length}):
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {childNodes.map((c) => {
                              const done = effectiveCompletedIds.includes(
                                c.node_id
                              );
                              return (
                                <button
                                  key={c.node_id}
                                  type="button"
                                  onClick={() => onSelectNode(c.node_id)}
                                  className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-900 px-2.5 py-0.5 text-left font-mono text-[11px] font-bold text-slate-100 transition hover:bg-[#007F83] hover:text-white"
                                >
                                  {done ? (
                                    <CheckCircle2 className="h-3 w-3 shrink-0 text-[#007F83]" />
                                  ) : (
                                    <Sparkles className="h-3 w-3 shrink-0 text-[#FF5A26]" />
                                  )}
                                  <span className="rounded bg-[#007F83] px-1.5 text-[10px] font-black text-white">
                                    {c.node_id}
                                  </span>
                                  <span className="max-w-[170px] truncate">
                                    {c.title}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
              </div>

              {/* Parallel Workspace View Tab Bar (Body-First Default!) */}
              <div
                role="tablist"
                aria-label="章节工作区视图切换"
                onKeyDown={(e) => {
                  const order: ReaderTabId[] = [
                    'lecture',
                    'resources',
                    'related',
                  ];
                  const curIdx = order.indexOf(readerTab);
                  if (e.key === 'ArrowRight') {
                    e.preventDefault();
                    setReaderTab(order[(curIdx + 1) % order.length]);
                  } else if (e.key === 'ArrowLeft') {
                    e.preventDefault();
                    setReaderTab(
                      order[(curIdx - 1 + order.length) % order.length]
                    );
                  }
                }}
                className="mt-3.5 flex flex-wrap items-center gap-2 border-b-2 border-slate-800 pb-3"
              >
                <button
                  id="reader-tab-lecture"
                  type="button"
                  role="tab"
                  aria-selected={readerTab === 'lecture'}
                  aria-controls="reader-panel-lecture"
                  onClick={() => setReaderTab('lecture')}
                  className={`te-keycap inline-flex items-center gap-1.5 rounded-full border-2 px-4 py-1.5 font-mono text-xs font-extrabold transition ${
                    readerTab === 'lecture'
                      ? 'border-[#1C1F26] bg-[#FF5A26] text-white'
                      : 'border-slate-800 bg-slate-950 text-slate-200 hover:bg-[#FFB800] hover:text-[#1C1F26]'
                  }`}
                >
                  <span>📖 讲义正文</span>
                </button>

                <button
                  id="reader-tab-resources"
                  type="button"
                  role="tab"
                  aria-selected={readerTab === 'resources'}
                  aria-controls="reader-panel-resources"
                  onClick={() => setReaderTab('resources')}
                  className={`te-keycap inline-flex items-center gap-1.5 rounded-full border-2 px-4 py-1.5 font-mono text-xs font-extrabold transition ${
                    readerTab === 'resources'
                      ? 'border-[#1C1F26] bg-[#007F83] text-white'
                      : hasResourceGroups
                        ? 'border-slate-800 bg-slate-950 text-slate-200 hover:bg-[#FFB800] hover:text-[#1C1F26]'
                        : 'border-slate-800 bg-slate-950/70 text-slate-400 opacity-75 hover:opacity-100'
                  }`}
                >
                  <span>🧭 配套名校公开课与实验硬件库</span>
                  {hasResourceGroups && (
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-black ${
                        readerTab === 'resources'
                          ? 'bg-[#FFB800] text-[#1C1F26]'
                          : 'bg-[#007F83] text-white'
                      }`}
                    >
                      {resourceEntryCount}
                    </span>
                  )}
                </button>

                <button
                  id="reader-tab-related"
                  type="button"
                  role="tab"
                  aria-selected={readerTab === 'related'}
                  aria-controls="reader-panel-related"
                  onClick={() => setReaderTab('related')}
                  className={`te-keycap inline-flex items-center gap-1.5 rounded-full border-2 px-4 py-1.5 font-mono text-xs font-extrabold transition ${
                    readerTab === 'related'
                      ? 'border-[#1C1F26] bg-[#007F83] text-white'
                      : relatedItemCount > 0
                        ? 'border-slate-800 bg-slate-950 text-slate-200 hover:bg-[#FFB800] hover:text-[#1C1F26]'
                        : 'border-slate-800 bg-slate-950/70 text-slate-400 opacity-80 hover:opacity-100'
                  }`}
                >
                  <span>⚡ 关联情报与开源仓库</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-black ${
                      readerTab === 'related'
                        ? 'bg-[#FFB800] text-[#1C1F26]'
                        : 'bg-slate-800 text-slate-200'
                    }`}
                  >
                    {relatedItemCount}
                  </span>
                </button>
              </div>
            </div>

            {/* Tab Panel 1: 📖 讲义正文 (Default Active!) */}
            {readerTab === 'lecture' && (
              <div
                id="reader-panel-lecture"
                role="tabpanel"
                aria-labelledby="reader-tab-lecture"
                className="pt-4"
              >
                {noteLoading ? (
                  <div className="flex items-center justify-center gap-2.5 py-16 font-mono text-sm font-bold text-slate-400">
                    <Loader2 className="h-5 w-5 animate-spin text-[#007F83]" />
                    <span>
                      正在读取 {selectedNode.note_file} 太空档案讲义...
                    </span>
                  </div>
                ) : noteError ? (
                  <div className="rounded-2xl border-2 border-[#1C1F26] bg-[#FFB800] px-4 py-3 font-mono text-sm font-bold text-[#1C1F26]">
                    {noteError}
                  </div>
                ) : noteMarkdown ? (
                  <MarkdownNoteViewer
                    markdown={noteMarkdown}
                    nodes={nodes}
                    currentNode={selectedNode}
                    scrollToHeading={scrollToHeading}
                    onLabVerified={() =>
                      handleMarkLabVerified(selectedNode.node_id)
                    }
                    onSelectNode={(nid, anchor) => {
                      onSelectNode(nid, anchor);
                      if (!anchor) scrollToReader();
                    }}
                  />
                ) : null}
              </div>
            )}

            {/* Tab Panel 2: 🧭 配套名校公开课与实验硬件库 */}
            {readerTab === 'resources' && (
              <div
                id="reader-panel-resources"
                role="tabpanel"
                aria-labelledby="reader-tab-resources"
                className="pt-2"
              >
                {hasResourceGroups ? (
                  <SubmoduleResourceMatrix
                    nodeId={selectedNode.node_id}
                    groups={selectedNode.resource_groups}
                  />
                ) : (
                  <div className="mt-3 rounded-2xl border-2 border-dashed border-slate-800 bg-slate-950 p-6 text-center">
                    <Compass className="mx-auto mb-2 h-6 w-6 text-[#007F83]" />
                    <p className="text-sm font-extrabold text-slate-100">
                      本章为前置理论/编程专题讲义，核心概念与可执行代码实验已全部内嵌于「📖 讲义正文」
                    </p>
                    <p className="mt-1 text-xs text-slate-400">
                      需要查阅浏览器 3D 硬件实验台、名校机器人公开课或 SO-101 BOM 清单？可前往具身核心专卷（emb-01 至 emb-16）查看。
                    </p>
                    <div className="mt-4 flex flex-wrap justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => setReaderTab('lecture')}
                        className="te-keycap rounded-full border-2 border-[#1C1F26] bg-[#FFB800] px-4 py-1.5 font-mono text-xs font-black text-[#1C1F26]"
                      >
                        返回阅读讲义正文
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          pendingReaderTabRef.current = 'resources';
                          onSelectNode('emb-01');
                          setReaderTab('resources');
                        }}
                        className="te-keycap rounded-full border-2 border-[#1C1F26] bg-[#007F83] px-4 py-1.5 font-mono text-xs font-black text-white"
                      >
                        前往 emb-01 3D 硬件实验台 →
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Tab Panel 3: ⚡ 关联情报与开源仓库 */}
            {readerTab === 'related' && (
              <div
                id="reader-panel-related"
                role="tabpanel"
                aria-labelledby="reader-tab-related"
                className="space-y-5 pt-4"
              >
                {mountedItems.length > 0 ? (
                  <div className="space-y-3">
                    <div className="inline-flex items-center gap-2 rounded-full border-2 border-[#1C1F26] bg-[#007F83] px-3.5 py-1 font-mono text-xs font-black text-white">
                      <BookOpen className="h-3.5 w-3.5 text-[#FFB800]" />
                      <span>
                        挂载在本章的必读开源仓库与论文 ({mountedItems.length})
                      </span>
                    </div>
                    {mountedItems.map((item) => (
                      <CuratedItemCard
                        key={item.item_id}
                        item={item}
                        hasUpvoted={upvotedItemIds.includes(item.item_id)}
                        onToggleUpvote={onToggleUpvote}
                        onSelectSource={onSelectSource}
                        onClickNodeBadge={(nid) => {
                          onSelectNode(nid);
                          scrollToReader();
                        }}
                      />
                    ))}
                  </div>
                ) : (
                  <div className="rounded-2xl border-2 border-dashed border-slate-800 bg-slate-950 p-6 text-center">
                    <BookOpen className="mx-auto mb-2 h-6 w-6 text-slate-500" />
                    <p className="text-sm font-bold text-slate-200">
                      当前章节暂无挂载的关联开源仓库与论文
                    </p>
                    <p className="mt-1 text-xs text-slate-400">
                      具身前沿论文与开源仓库重点挂载于 Stage 1–6 核心章节（emb-01..16），可前往「01 前沿情报」按学习节点徽章跳转。
                    </p>
                  </div>
                )}
              </div>
            )}

            {/* Reader Footer Navigation & Completion Action */}
            <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t-2 border-slate-800 pt-5">
              <div>
                {prevNode && (
                  <button
                    type="button"
                    onClick={() => {
                      onSelectNode(prevNode.node_id);
                      scrollToReader();
                    }}
                    className="te-keycap inline-flex items-center gap-2 rounded-full border-2 border-slate-800 bg-slate-950 px-4 py-2 font-mono text-xs font-black text-slate-100 transition hover:bg-[#FFB800] hover:text-[#1C1F26]"
                  >
                    <ArrowLeft className="h-4 w-4" />
                    <span className="max-w-[240px] truncate">
                      上一节：{prevNode.title}
                    </span>
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => handleToggleNode(selectedNode.node_id)}
                  className={`te-keycap inline-flex items-center gap-1.5 rounded-full border-2 border-[#1C1F26] px-4 py-2 font-mono text-xs font-black transition ${
                    effectiveCompletedIds.includes(selectedNode.node_id)
                      ? 'bg-[#007F83] text-white'
                      : 'bg-[#FFB800] text-[#1C1F26]'
                  }`}
                >
                  {effectiveCompletedIds.includes(selectedNode.node_id) ? (
                    <>
                      <CheckCircle2 className="h-4 w-4" />
                      <span>已打卡通关</span>
                    </>
                  ) : (
                    <>
                      <Circle className="h-4 w-4" />
                      <span>学完打卡</span>
                    </>
                  )}
                </button>

                {nextNode && (
                  <button
                    type="button"
                    onClick={() => {
                      onSelectNode(nextNode.node_id);
                      scrollToReader();
                    }}
                    className="te-keycap inline-flex items-center gap-2 rounded-full border-2 border-[#1C1F26] bg-[#FF5A26] px-4 py-2 font-mono text-xs font-black text-white transition hover:bg-[#007F83]"
                  >
                    <span className="max-w-[240px] truncate">
                      下一节：{nextNode.title}
                    </span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
