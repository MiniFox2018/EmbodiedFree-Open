import React from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Clock,
  Compass,
  Home,
  Layers,
  Sparkles,
  Zap,
} from 'lucide-react';
import {
  estimateNoteReadingStats,
  LEGACY_LEARNING_NODE_MAP,
  STUDY_TRACK_META,
} from '@/lib/learning-helpers';
import { parseAcademicSummaryBlock } from '@/lib/robotics-glossary';
import {
  SEED_CURATED_ITEMS,
  SEED_LEARNING_NODES,
} from '@/lib/seed-data';
import { getStudyNoteContentServer } from '@/lib/study-notes';
import {
  getNodeTrackFilter,
  LearningNode,
  STUDY_TRACK_DIRS,
  StudyTrack,
} from '@/lib/types';
import {
  ServerMarkdownNoteView,
} from '@/components/learning/ServerMarkdownNoteView';
import type { MarkdownNoteLinkTarget } from '@/components/learning/markdown-core';
import {
  StandaloneCompleteButton,
  StandaloneLabBadge,
  StandaloneThemeButton,
  StandaloneWorkflowActions,
} from '@/components/learning/StandaloneLearnActions';
import { ServerSubmoduleResourceMatrix } from '@/components/learning/ServerSubmoduleResourceMatrix';

interface LearnPageProps {
  params: Promise<{ nodeId: string }>;
}

const noteLinkTargets: MarkdownNoteLinkTarget[] = SEED_LEARNING_NODES.map(
  ({ node_id, title, note_track, note_file }) => ({ node_id, title, note_track, note_file })
);

const SITE_BASE_URL = (
  process.env.NEXT_PUBLIC_SITE_URL || 'https://embodiedfree.org'
).replace(/\/+$/, '');

const DIFFICULTY_META: Record<
  LearningNode['difficulty'],
  { label: string; badgeCls: string }
> = {
  Beginner: {
    label: '基础底座',
    badgeCls: 'bg-[#FFB800] text-[#1C1F26]',
  },
  Intermediate: {
    label: '工程进阶',
    badgeCls: 'bg-[#007F83] text-white',
  },
  Advanced: {
    label: '前沿攻坚',
    badgeCls: 'bg-[#FF5A26] text-white',
  },
};

export function generateStaticParams() {
  return SEED_LEARNING_NODES.map((n) => ({
    nodeId: n.node_id,
  }));
}

export async function generateMetadata({
  params,
}: LearnPageProps): Promise<Metadata> {
  const { nodeId } = await params;
  const effectiveNodeId = Object.prototype.hasOwnProperty.call(
    LEGACY_LEARNING_NODE_MAP,
    nodeId
  )
    ? LEGACY_LEARNING_NODE_MAP[nodeId]
    : nodeId;
  const node = SEED_LEARNING_NODES.find((n) => n.node_id === effectiveNodeId);

  if (!node) {
    return {
      title: '未找到讲义章节 — 具身自由 EmbodiedFree',
    };
  }

  const track = node.note_track || 'embodied-core';
  const trackInfo = STUDY_TRACK_META[track];
  const pageTitle = `${node.title} | ${trackInfo.shortName} — 具身自由 EmbodiedFree`;
  const canonicalUrl = `${SITE_BASE_URL}/learn/${encodeURIComponent(node.node_id)}`;

  return {
    title: pageTitle,
    description: node.summary,
    keywords: [
      ...node.key_tools,
      node.category,
      trackInfo.shortName,
      '具身智能',
      'Embodied AI',
      'EmbodiedFree',
    ],
    alternates: {
      canonical: canonicalUrl,
    },
    openGraph: {
      title: pageTitle,
      description: node.summary,
      url: canonicalUrl,
      siteName: '具身自由 EmbodiedFree',
      locale: 'zh_CN',
      type: 'article',
      tags: node.key_tools,
    },
    twitter: {
      card: 'summary_large_image',
      title: pageTitle,
      description: node.summary,
    },
  };
}

export default async function LearnNodeStandalonePage({
  params,
}: LearnPageProps) {
  const { nodeId } = await params;
  if (Object.prototype.hasOwnProperty.call(LEGACY_LEARNING_NODE_MAP, nodeId)) {
    redirect(`/learn/${LEGACY_LEARNING_NODE_MAP[nodeId]}`);
  }

  const nodeIndex = SEED_LEARNING_NODES.findIndex((n) => n.node_id === nodeId);
  if (nodeIndex === -1) {
    notFound();
  }

  const node = SEED_LEARNING_NODES[nodeIndex];
  const track: StudyTrack = node.note_track || 'embodied-core';
  const trackInfo = STUDY_TRACK_META[track];
  const trackFilter = getNodeTrackFilter(node);
  const contentDir = STUDY_TRACK_DIRS[track];

  // Spine-aware or domain-scoped sequential navigation (never blindly crosses unrelated domains!)
  const sequentialList =
    typeof node.spine_order === 'number'
      ? SEED_LEARNING_NODES.filter(
          (n) => typeof n.spine_order === 'number'
        ).sort((a, b) => (a.spine_order ?? 999) - (b.spine_order ?? 999))
      : SEED_LEARNING_NODES.filter((n) => getNodeTrackFilter(n) === trackFilter);
  const seqIdx = sequentialList.findIndex((n) => n.node_id === node.node_id);
  const prevNode = seqIdx > 0 ? sequentialList[seqIdx - 1] : null;
  const nextNode =
    seqIdx !== -1 && seqIdx < sequentialList.length - 1
      ? sequentialList[seqIdx + 1]
      : null;

  const noteResult = node.note_file
    ? await getStudyNoteContentServer(track, node.note_file)
    : { ok: false as const, error: '当前节点暂未关联本地讲义文件' };

  const stats = noteResult.ok
    ? estimateNoteReadingStats(noteResult.content)
    : null;

  const mountedItems = SEED_CURATED_ITEMS.filter((it) =>
    it.node_ids.includes(node.node_id)
  );

  const parentNodes = SEED_LEARNING_NODES.filter((n) =>
    node.parent_ids.includes(n.node_id)
  );
  const childNodes = SEED_LEARNING_NODES.filter((n) =>
    n.parent_ids.includes(node.node_id)
  );

  const interactiveConsoleHref =
    typeof node.spine_order === 'number'
      ? `/?mode=learning&node=${encodeURIComponent(node.node_id)}`
      : `/?mode=learning&track=${encodeURIComponent(
          trackFilter
        )}&node=${encodeURIComponent(node.node_id)}`;

  const diffMeta = DIFFICULTY_META[node.difficulty];
  const resourceEntryCount =
    node.resource_groups?.reduce(
      (sum, g) =>
        sum +
        g.items.length +
        (g.tables?.reduce((tSum, t) => tSum + t.rows.length, 0) ?? 0),
      0
    ) ?? 0;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-200">
      {/* Sticky Top Googie Navigation Header */}
      <header className="sticky top-0 z-30 border-b-2 border-slate-800 bg-slate-900/95 backdrop-blur">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              href="/"
              className="te-keycap inline-flex items-center gap-1.5 rounded-full border-2 border-slate-800 bg-slate-950 px-3.5 py-1.5 font-mono text-xs font-extrabold text-slate-100 transition hover:bg-[#FFB800] hover:text-[#1C1F26]"
            >
              <Home className="h-3.5 w-3.5 text-[#007F83]" />
              <span>返回控制台主页</span>
            </Link>

            <span className="hidden font-mono text-xs font-black text-slate-400 sm:inline">
              /
            </span>
            <span className="hidden rounded-full border border-[#1C1F26] bg-[#007F83] px-3 py-0.5 font-mono text-xs font-extrabold text-white sm:inline-flex">
              {trackInfo.shortName}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <StandaloneThemeButton />
            <Link
              href={interactiveConsoleHref}
              className="te-keycap inline-flex items-center gap-1.5 rounded-full border-2 border-[#1C1F26] bg-[#FF5A26] px-4 py-1.5 font-mono text-xs font-black text-white transition hover:bg-[#FFB800] hover:text-[#1C1F26]"
            >
              <Zap className="h-3.5 w-3.5 fill-current" />
              <span>在交互式科技树中打开</span>
            </Link>
          </div>
        </div>
      </header>

      {/* Main Googie Lecture Sheet */}
      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-10">
        <article className="brutalist-shadow-lg rounded-3xl border-2 border-slate-800 bg-slate-900 p-6 sm:p-10">
          {/* Chapter Specification Header */}
          <div className="border-b-2 border-slate-800 pb-6">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b-2 border-slate-800 pb-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="-skew-x-6 rounded-md border-2 border-[#1C1F26] bg-[#007F83] px-3 py-1 font-mono text-xs font-black uppercase text-white">
                  <span className="inline-block skew-x-6">
                    ✦ {node.node_id.toUpperCase()}
                  </span>
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-slate-800 bg-slate-800 px-3 py-1 font-mono text-xs font-extrabold text-slate-100">
                  <Layers className="h-3.5 w-3.5 text-[#007F83]" />
                  <span>{node.stage_name}</span>
                </span>
                <span
                  className={`rounded-full border-2 border-[#1C1F26] px-3 py-1 font-mono text-xs font-black ${diffMeta.badgeCls}`}
                >
                  {diffMeta.label}
                </span>
                {typeof node.spine_order === 'number' && (
                  <span className="rounded-full border-2 border-[#1C1F26] bg-[#FF5A26] px-3 py-1 font-mono text-xs font-black text-white">
                    🎯 通关主干道 #{node.spine_order}/42
                  </span>
                )}
                {node.tier === 'elective' && (
                  <span className="rounded-full border border-slate-700 bg-slate-950 px-3 py-1 font-mono text-xs font-bold text-slate-300">
                    拓展备查
                  </span>
                )}
                <StandaloneLabBadge nodeId={node.node_id} />
                {stats && (
                  <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-slate-800 bg-slate-950 px-3 py-1 font-mono text-xs font-extrabold text-[#007F83]">
                    <Clock className="h-3.5 w-3.5 text-[#FF5A26]" />
                    <span>
                      约 {stats.minutes} 分钟
                      {stats.codeLabCount > 0
                        ? ` · 含 ${stats.codeLabCount} 个代码实验`
                        : '精读'}
                    </span>
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 font-mono text-xs font-bold text-slate-400">
                <BookOpen className="h-3.5 w-3.5 text-[#007F83]" />
                <span>
                  第 {nodeIndex + 1} / {SEED_LEARNING_NODES.length} 篇原创讲义
                </span>
                <StandaloneWorkflowActions
                  nodeId={node.node_id}
                  title={node.title}
                  summary={node.summary}
                  category={node.category}
                  compact
                />
              </div>
            </div>

            <h1 className="text-2xl font-extrabold tracking-tight text-slate-100 sm:text-3xl">
              {node.title}
            </h1>

            {/* Engineering Abstract */}
            <div className="brutalist-shadow-sm mt-4 rounded-2xl border-2 border-slate-800 border-l-8 border-l-[#FF5A26] bg-slate-800 p-4 text-sm font-medium leading-relaxed text-slate-100 sm:text-[15px]">
              <span className="mr-2 inline-flex items-center gap-1 rounded-full border border-[#1C1F26] bg-[#FFB800] px-2.5 py-0.5 font-mono text-xs font-black uppercase text-[#1C1F26]">
                ✦ ENGINEERING_ABSTRACT // 工程摘要
              </span>
              {node.summary}
            </div>

            {/* Key Tools & Track Reference */}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs font-extrabold uppercase text-slate-400">
                TOOL_STACK:
              </span>
              {node.key_tools.map((tool) => (
                <span
                  key={tool}
                  className="rounded-full border border-[#1C1F26] bg-[#007F83] px-3 py-0.5 font-mono text-xs font-bold text-white"
                >
                  {tool}
                </span>
              ))}
              {node.note_file && (
                <span className="rounded-full border-2 border-slate-800 bg-slate-950 px-3 py-0.5 font-mono text-xs font-bold text-slate-300">
                  📄 content/{contentDir}/{node.note_file}
                </span>
              )}
              {trackInfo.sourceUrl && (
                <a
                  href={trackInfo.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="te-keycap inline-flex items-center gap-1 rounded-full border-2 border-[#1C1F26] bg-[#FFB800] px-3 py-0.5 font-mono text-xs font-black text-[#1C1F26]"
                >
                  <span>参考规范: {trackInfo.docLabel}</span>
                  <ArrowUpRight className="h-3 w-3" />
                </a>
              )}
              {resourceEntryCount > 0 && (
                <a
                  href="#chapter-resources"
                  className="te-keycap inline-flex items-center gap-1 rounded-full border-2 border-[#1C1F26] bg-[#007F83] px-3 py-0.5 font-mono text-xs font-black text-white transition hover:bg-[#FFB800] hover:text-[#1C1F26]"
                >
                  <Compass className="h-3.5 w-3.5" />
                  <span>🧭 配套名校公开课与实验硬件库 ({resourceEntryCount}) ↓</span>
                </a>
              )}
            </div>

            {/* Prerequisite & Downstream Node Links */}
            {(parentNodes.length > 0 || childNodes.length > 0) && (
              <details className="group mt-4 rounded-2xl border-2 border-slate-800 bg-slate-800/70 px-4 py-2.5">
                <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 font-mono text-xs font-extrabold text-slate-100">
                  <span>
                    🔗 前置依赖讲义 ({parentNodes.length}) · 解锁后置讲义 ({childNodes.length})
                  </span>
                  <span className="rounded-full border border-slate-700 bg-slate-950 px-2.5 py-0.5 text-[11px] font-extrabold text-[#8F5300] dark:text-[#FFB800]">
                    点击展开拓扑 ▾
                  </span>
                </summary>
                <div className="mt-3 grid grid-cols-1 gap-4 border-t border-slate-700/70 pt-3 md:grid-cols-2">
                  {parentNodes.length > 0 && (
                    <div className="space-y-2">
                      <div className="font-mono text-xs font-extrabold uppercase text-slate-100">
                        ← PREREQUISITES // 前置依赖讲义 ({parentNodes.length}):
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {parentNodes.map((p) => (
                          <Link
                            key={p.node_id}
                            href={`/learn/${p.node_id}`}
                            className="te-keycap inline-flex items-center gap-1.5 rounded-full border-2 border-slate-800 bg-slate-900 px-3 py-1 font-mono text-xs font-bold text-slate-100 transition hover:bg-[#FFB800] hover:text-[#1C1F26]"
                          >
                            <span className="rounded-full bg-[#1C1F26] px-2 py-0.5 text-[11px] font-black text-[#FFB800]">
                              {p.node_id}
                            </span>
                            <span className="max-w-[200px] truncate">
                              {p.title}
                            </span>
                          </Link>
                        ))}
                      </div>
                    </div>
                  )}

                  {childNodes.length > 0 && (
                    <div className="space-y-2">
                      <div className="font-mono text-xs font-extrabold uppercase text-slate-100">
                        UNLOCKS_NEXT → // 解锁后置讲义 ({childNodes.length}):
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {childNodes.map((c) => (
                          <Link
                            key={c.node_id}
                            href={`/learn/${c.node_id}`}
                            className="group/item te-keycap inline-flex items-center gap-1.5 rounded-full border-2 border-slate-800 bg-slate-900 px-3 py-1 font-mono text-xs font-bold text-slate-100 transition hover:bg-[#007F83] hover:text-white"
                          >
                            <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#FF5A26] group-hover/item:text-[#FFB800]" />
                            <span className="rounded-full bg-[#007F83] px-2 py-0.5 text-[11px] font-black text-white group-hover/item:bg-[#FFB800] group-hover/item:text-[#1C1F26]">
                              {c.node_id}
                            </span>
                            <span className="max-w-[200px] truncate">
                              {c.title}
                            </span>
                          </Link>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </details>
            )}
          </div>

          {/* Full Markdown Lecture Body First! (RSC KaTeX & AST + inline Pyodide sandbox island) */}
          <div className="pt-6">
            {noteResult.ok ? (
              <ServerMarkdownNoteView
                markdown={noteResult.content}
                nodes={noteLinkTargets}
                currentNode={noteLinkTargets[nodeIndex]}
                hideLeadingH1
              />
            ) : (
              <div className="rounded-2xl border-2 border-[#1C1F26] bg-[#FFB800] px-4 py-3 font-mono text-sm font-bold text-[#1C1F26]">
                {noteResult.error}
              </div>
            )}
          </div>

          {node.resource_groups && node.resource_groups.length > 0 && (
            <section id="chapter-resources" className="mt-8 scroll-mt-24 border-t-2 border-slate-800 pt-4">
              <ServerSubmoduleResourceMatrix
                nodeId={node.node_id}
                groups={node.resource_groups}
              />
            </section>
          )}

          {mountedItems.length > 0 && (
            <section className="mt-8 space-y-4 border-t-2 border-slate-800 pt-6">
              <div className="space-y-2.5">
                <div className="inline-flex items-center gap-2 rounded-full border-2 border-[#1C1F26] bg-[#007F83] px-3.5 py-1 font-mono text-xs font-black text-white">
                  <BookOpen className="h-3.5 w-3.5 text-[#FFB800]" />
                  <span>本章关联必读论文与开源仓库 ({mountedItems.length})</span>
                </div>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {mountedItems.map((it) => (
                    <a
                      key={it.item_id}
                      href={it.direct_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="brutalist-shadow-sm flex flex-col justify-between rounded-2xl border-2 border-slate-800 bg-slate-950 p-4 transition hover:border-[#007F83]"
                    >
                      <div>
                        <div className="mb-1.5 flex items-center justify-between gap-2 font-mono text-[11px] font-bold text-[#007F83]">
                          <span>{it.source_name}</span>
                          <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
                        </div>
                        <div className="text-sm font-extrabold leading-snug text-slate-100">
                          {it.title}
                        </div>
                        <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-slate-300">
                          {parseAcademicSummaryBlock(it.tldr_summary)
                            .cleanAbstract || it.tldr_summary}
                        </p>
                      </div>
                    </a>
                  ))}
                </div>
              </div>
            </section>
          )}

          {/* Prev / Next Chapter Navigation Footer */}
          <nav
            aria-label="章节前后导航"
            className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t-2 border-slate-800 pt-5"
          >
            <div>
              {prevNode ? (
                <Link
                  href={`/learn/${prevNode.node_id}`}
                  className="te-keycap inline-flex items-center gap-2 rounded-full border-2 border-slate-800 bg-slate-950 px-4 py-2 font-mono text-xs font-black text-slate-100 transition hover:bg-[#FFB800] hover:text-[#1C1F26]"
                >
                  <ArrowLeft className="h-4 w-4 shrink-0" />
                  <span className="max-w-[260px] truncate">
                    {typeof node.spine_order === 'number'
                      ? `主干上一讲 (#${prevNode.spine_order})：${prevNode.title}`
                      : `上一章：${prevNode.title}`}
                  </span>
                </Link>
              ) : (
                <span />
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <StandaloneCompleteButton nodeId={node.node_id} />
              <StandaloneWorkflowActions
                nodeId={node.node_id}
                title={node.title}
                summary={node.summary}
                category={node.category}
              />

              {nextNode && (
                <Link
                  href={`/learn/${nextNode.node_id}`}
                  className="te-keycap inline-flex items-center gap-2 rounded-full border-2 border-[#1C1F26] bg-[#FF5A26] px-4 py-2 font-mono text-xs font-black text-white transition hover:bg-[#007F83]"
                >
                  <span className="max-w-[260px] truncate">
                    {typeof node.spine_order === 'number'
                      ? `主干下一讲 (#${nextNode.spine_order})：${nextNode.title}`
                      : `下一章：${nextNode.title}`}
                  </span>
                  <ArrowRight className="h-4 w-4 shrink-0" />
                </Link>
              )}
            </div>
          </nav>
        </article>
      </main>
    </div>
  );
}
