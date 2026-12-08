'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Bot,
  ListFilter,
  Pause,
  Play,
  Search,
  Sparkles,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import type { StarFlowCatalog, StarFlowRepo } from '@/lib/digest/types';
import { isRoboticsProject, projectCategory, ROBOTICS_PROJECT_CATEGORY } from '@/lib/digest/project-catalog';
import { TranslatedBody } from '@/lib/digest/useChromeTranslator';
import { useMarqueeLane } from '@/components/ui/useMarqueeLane';

interface StarFlowCanvasProps {
  catalog: StarFlowCatalog;
  categories?: ReadonlyMap<string, StarFlowRepo[]>;
  category: string | null;
  onCategoryChange: (name: string | null) => void;
  updatedAtByRepo?: Record<string, string>;
  onRemoveRepo?: (fullName: string) => Promise<void>;
}

const REPO_STAMP_FMT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export function formatRepoUpdateStamp(iso: string | undefined): string {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  return REPO_STAMP_FMT.format(dt).replace(', ', ' ');
}

const LANE_SPEEDS = [0.42, 0.55, 0.48, 0.62, 0.51];
const MIN_CARDS_PER_CYCLE = 7;
const MAX_CARDS_PER_LANE = 16;

function matchingProjects(repos: StarFlowRepo[], search: string): StarFlowRepo[] {
  const query = search.trim().toLowerCase();
  if (!query) return repos;
  return repos.filter((repo) =>
    [repo.fullName, repo.description, repo.summary, repo.language, repo.category]
      .some((value) => value?.toLowerCase().includes(query))
  );
}

function MarqueeLane({
  repos,
  speed,
  paused,
  updatedAtByRepo,
  reverse,
}: {
  repos: StarFlowRepo[];
  speed: number;
  paused: boolean;
  updatedAtByRepo: Record<string, string>;
  reverse?: boolean;
}) {
  const laneSlice = useMemo(() => repos.slice(0, MAX_CARDS_PER_LANE), [repos]);
  const { trackRef, hoverRef, repeated } = useMarqueeLane(laneSlice, {
    maxCards: MAX_CARDS_PER_LANE,
    minCardsPerCycle: MIN_CARDS_PER_CYCLE,
    speed,
    paused,
    reverse,
  });

  return (
    <div
      className="relative overflow-hidden py-1"
      onMouseEnter={() => {
        hoverRef.current = true;
      }}
      onMouseLeave={() => {
        hoverRef.current = false;
      }}
    >
      <div
        ref={trackRef}
        className="flex w-max gap-2.5 will-change-transform"
      >
        {repeated.map((repo, idx) => {
          const updatedStamp = formatRepoUpdateStamp(
            updatedAtByRepo[repo.fullName.toLowerCase()]
          );
          const embodied = isRoboticsProject(repo);

          return (
            <a
              key={`${repo.fullName}-${idx}`}
              href={`https://github.com/${repo.fullName}`}
              target="_blank"
              rel="noopener noreferrer"
              className="brutalist-shadow-sm group flex w-72 shrink-0 flex-col justify-between rounded-2xl border-2 border-slate-800 bg-slate-950 p-3 text-slate-100 transition hover:-translate-y-0.5 hover:border-[#007F83]"
            >
              <div>
                <div className="mb-1 flex items-center justify-between gap-1.5">
                  <span className="truncate font-mono text-xs font-black group-hover:text-[#007F83]">
                    {repo.fullName}
                  </span>
                  <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-[#FF5A26]" />
                </div>
                <p className="line-clamp-2 text-[11px] leading-snug text-slate-300">
                  <TranslatedBody text={repo.summary || repo.description || 'GitHub 开源仓库'} />
                </p>
              </div>

              <div className="mt-2 flex items-center justify-between gap-1.5 font-mono text-[10px]">
                <div className="flex min-w-0 items-center gap-1 overflow-hidden">
                  {repo.language && (
                    <span className="max-w-[76px] truncate whitespace-nowrap rounded-full bg-slate-900 px-1.5 py-0.5 font-bold text-slate-300">
                      {repo.language}
                    </span>
                  )}
                  {embodied && (
                    <span className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-full bg-[#FF5A26] px-1.5 py-0.5 font-bold text-white">
                      <Bot className="h-2.5 w-2.5 shrink-0" />
                      具身
                    </span>
                  )}
                  {updatedStamp && (
                    <span
                      title={`最近更新 ${updatedStamp}`}
                      className="shrink-0 whitespace-nowrap rounded-full bg-[#FFB800] px-1.5 py-0.5 font-black text-[#1C1F26]"
                    >
                      更新 {updatedStamp.slice(0, 5)}
                    </span>
                  )}
                </div>
                {typeof repo.stars === 'number' && (
                  <span className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap font-bold text-[#007F83]">
                    <Star className="h-3 w-3 shrink-0" />
                    {repo.stars >= 1000
                      ? `${(repo.stars / 1000).toFixed(1)}k`
                      : repo.stars}
                  </span>
                )}
              </div>
            </a>
          );
        })}
      </div>
    </div>
  );
}

export function StarFlowCanvas({
  catalog,
  categories,
  category,
  onCategoryChange,
  updatedAtByRepo = {},
  onRemoveRepo,
}: StarFlowCanvasProps) {
  const [paused, setPaused] = useState(false);
  const [speedMul, setSpeedMul] = useState<number>(1);
  const [sortBy, setSortBy] = useState<'groups' | 'stars' | 'name'>('groups');
  const [search, setSearch] = useState('');
  const [legacyRoboticsOnly, setLegacyRoboticsOnly] = useState(false);
  const [showAllModal, setShowAllModal] = useState(false);
  const [modalSearch, setModalSearch] = useState('');
  const [removingRepo, setRemovingRepo] = useState<string | null>(null);
  const hasMultipleCategories = Boolean(categories && categories.size > 1);
  const onlyEmbodied = hasMultipleCategories
    ? category === ROBOTICS_PROJECT_CATEGORY
    : legacyRoboticsOnly;
  const canFilterRobotics = !categories || (hasMultipleCategories && categories.has(ROBOTICS_PROJECT_CATEGORY));
  const toggleRobotics = () => {
    if (categories) onCategoryChange(onlyEmbodied ? null : ROBOTICS_PROJECT_CATEGORY);
    else setLegacyRoboticsOnly((selected) => !selected);
  };

  // Default to paused when OS prefers-reduced-motion is active, while keeping manual Play/Pause toggle consistent
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (mq.matches) setPaused(true);
    const onChange = (ev: MediaQueryListEvent) => {
      setPaused(ev.matches);
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Close modal on Escape
  useEffect(() => {
    if (!showAllModal) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setShowAllModal(false);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showAllModal]);

  const repoByName = useMemo(() => {
    const m = new Map<string, StarFlowRepo>();
    for (const r of catalog.repos) {
      m.set(r.fullName.toLowerCase(), r);
    }
    return m;
  }, [catalog.repos]);

  const scopedRepos = useMemo(() => {
    if (categories && category) return categories.get(category) || [];
    return legacyRoboticsOnly && !categories ? catalog.repos.filter(isRoboticsProject) : catalog.repos;
  }, [catalog.repos, categories, category, legacyRoboticsOnly]);
  const filteredRepos = useMemo(() => {
    const matches = matchingProjects(scopedRepos, search);
    if (sortBy === 'stars') return [...matches].sort((a, b) => (b.stars || 0) - (a.stars || 0));
    if (sortBy === 'name') return [...matches].sort((a, b) => a.fullName.localeCompare(b.fullName));
    return matches;
  }, [scopedRepos, search, sortBy]);
  const modalFilteredRepos = useMemo(
    () => matchingProjects(scopedRepos, modalSearch),
    [scopedRepos, modalSearch]
  );
  const showGrid = Boolean(search.trim() || (categories && category));

  // Build adaptive marquee lanes from groups (or sorted flat list when filtered/sorted)
  const lanes = useMemo(() => {
    if (showGrid) return [];
    const laneCount =
      filteredRepos.length <= 4 ? 1 : filteredRepos.length <= 12 ? 2 : 4;
    if (
      onlyEmbodied ||
      sortBy !== 'groups' ||
      !catalog.groups.length
    ) {
      const chunks: StarFlowRepo[][] = Array.from(
        { length: laneCount },
        () => []
      );
      filteredRepos.forEach((r, i) => {
        chunks[i % laneCount].push(r);
      });
      return chunks.filter((c) => c.length > 0);
    }

    const groupChunks: StarFlowRepo[][] = Array.from(
      { length: laneCount },
      () => []
    );
    const used = new Set<string>();
    catalog.groups.forEach((grp, idx) => {
      const laneIdx = idx % laneCount;
      for (const name of grp) {
        const found = repoByName.get(name.toLowerCase());
        if (found && !used.has(found.fullName.toLowerCase())) {
          used.add(found.fullName.toLowerCase());
          groupChunks[laneIdx].push(found);
        }
      }
    });
    // Append any remaining repos not in groups
    let extraIdx = 0;
    for (const r of catalog.repos) {
      if (!used.has(r.fullName.toLowerCase())) {
        groupChunks[extraIdx % laneCount].push(r);
        extraIdx++;
      }
    }
    return groupChunks.filter((c) => c.length > 0);
  }, [
    catalog.groups,
    catalog.repos,
    filteredRepos,
    onlyEmbodied,
    repoByName,
    showGrid,
    sortBy,
  ]);

  const effectivePaused = paused || showAllModal;
  const categorySelect = hasMultipleCategories && categories && (
    <select
      aria-label="项目分类"
      value={category || ''}
      onChange={(event) => onCategoryChange(event.target.value || null)}
      className="max-w-full rounded-xl border-2 border-slate-800 bg-slate-950 px-2.5 py-1 text-[11px] font-bold text-slate-200 outline-none focus:border-[#007F83]"
    >
      <option value="">全部分类（{catalog.repos.length}）</option>
      {[...categories].map(([name, repos]) => (
        <option key={name} value={name}>{name}（{repos.length}）</option>
      ))}
    </select>
  );

  return (
    <div className="brutalist-shadow rounded-2xl border-2 border-slate-800 bg-slate-900 p-4">
      {/* Header Controls */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5 border-b-2 border-slate-800 pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-[#1C1F26] bg-[#FFB800] px-2.5 py-0.5 text-xs font-black text-[#1C1F26]">
            <Sparkles className="h-3.5 w-3.5" />
            {categories && category ? category : '项目瀑布流'} ({filteredRepos.length})
          </span>
          <span className="font-mono text-[10px] text-slate-400">
            本地清单 · 更新于{' '}
            {catalog.updatedAt.slice(0, 10)}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {categorySelect}
          {!showGrid && (
            <>
              <button
                type="button"
                onClick={() => setPaused((p) => !p)}
                className="te-keycap inline-flex items-center gap-1 rounded-xl border-2 border-slate-800 bg-slate-950 px-2.5 py-1 text-[11px] font-bold text-slate-200 hover:border-[#007F83]"
              >
                {paused ? (
                  <Play className="h-3 w-3 text-[#007F83]" />
                ) : (
                  <Pause className="h-3 w-3 text-[#FF5A26]" />
                )}
                {paused ? '继续' : '暂停'}
              </button>

              <button
                type="button"
                onClick={() =>
                  setSpeedMul((s) => (s === 1 ? 1.8 : s === 1.8 ? 0.6 : 1))
                }
                className="rounded-xl border-2 border-slate-800 bg-slate-950 px-2.5 py-1 font-mono text-[11px] font-bold text-slate-300 hover:border-[#007F83]"
              >
                速度 {speedMul}x
              </button>
            </>
          )}

          {canFilterRobotics && <button
            type="button"
            onClick={toggleRobotics}
            aria-pressed={onlyEmbodied}
            className={`rounded-xl border-2 px-2.5 py-1 text-[11px] font-extrabold transition ${
              onlyEmbodied
                ? 'border-[#1C1F26] bg-[#FF5A26] text-white'
                : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-[#FF5A26]'
            }`}
          >
            🤖 仅具身
          </button>}

          <select
            aria-label="项目排序"
            value={sortBy}
            onChange={(e) =>
              setSortBy(e.target.value as 'groups' | 'stars' | 'name')
            }
            className="rounded-xl border-2 border-slate-800 bg-slate-950 px-2.5 py-1 text-[11px] font-bold text-slate-200 outline-none focus:border-[#007F83]"
          >
            <option value="groups">{showGrid ? '按收录顺序' : '按分类排列'}</option>
            <option value="stars">按星标数降序</option>
            <option value="name">按名称 A–Z</option>
          </select>

          <button
            type="button"
            onClick={() => {
              setModalSearch(search);
              setShowAllModal(true);
            }}
            className="inline-flex items-center gap-1 rounded-xl border-2 border-slate-800 bg-slate-950 px-2.5 py-1 text-[11px] font-bold text-[#007F83] hover:border-[#007F83]"
          >
            <ListFilter className="h-3 w-3" />
            浏览清单
          </button>
        </div>
      </div>

      {/* Inline Search */}
      <div className="relative mb-3">
        <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
        <input
          type="text"
          placeholder="搜索项目名称、摘要或语言…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-full rounded-xl border-2 border-slate-800 bg-slate-950 py-1.5 pr-3 pl-8 text-xs text-slate-100 outline-none focus:border-[#007F83]"
        />
      </div>

      {/* Waterfall Lanes */}
      {filteredRepos.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-800 p-6 text-center text-xs text-slate-400">
          当前筛选下没有匹配的仓库。
        </div>
      ) : showGrid ? (
        // When typing search, show instant clean responsive grid for fast scanning
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {(search.trim() ? filteredRepos.slice(0, 24) : filteredRepos).map((repo) => (
            <a
              key={repo.fullName}
              href={`https://github.com/${repo.fullName}`}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-xl border border-slate-800 bg-slate-950 p-3 hover:border-[#007F83]"
            >
              <div className="flex items-center justify-between gap-2 font-mono text-xs font-black text-slate-100">
                <span className="truncate">{repo.fullName}</span>
                <span className="text-[#007F83]">★ {repo.stars ?? '—'}</span>
              </div>
              <p className="mt-1 line-clamp-2 text-[11px] text-slate-300">
                <TranslatedBody text={repo.summary || repo.description || ''} />
              </p>
              {repo.category && !category && (
                <p className="mt-1 text-[10px] text-slate-400">{projectCategory(repo)}</p>
              )}
              {formatRepoUpdateStamp(updatedAtByRepo[repo.fullName.toLowerCase()]) && (
                <p className="mt-1.5 font-mono text-[10px] font-bold text-[#8F5300] dark:text-[#FFB800]">
                  最近更新 {formatRepoUpdateStamp(updatedAtByRepo[repo.fullName.toLowerCase()])}
                </p>
              )}
            </a>
          ))}
        </div>
      ) : (
        <div className="space-y-2">
          {lanes.map((laneRepos, idx) => (
            <MarqueeLane
              key={idx}
              repos={laneRepos}
              speed={LANE_SPEEDS[idx % LANE_SPEEDS.length] * speedMul}
              paused={effectivePaused}
              updatedAtByRepo={updatedAtByRepo}
              reverse={idx % 2 === 1}
            />
          ))}
        </div>
      )}

      {/* Full Catalog Drawer Modal with Real-Time Keyword Search Input */}
      {showAllModal && (
        <div
          className="no-translate fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm"
          onClick={() => setShowAllModal(false)}
          role="dialog"
          aria-modal="true"
          aria-label="收录仓库"
        >
          <div
            className="brutalist-shadow flex max-h-[85vh] w-full max-w-4xl flex-col rounded-2xl border-2 border-[#1C1F26] bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-3 border-b-2 border-slate-800 px-5 py-3.5">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-black text-slate-100">
                    {category || '全部收录仓库'} ({modalFilteredRepos.length} / {scopedRepos.length})
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    点击仓库名称打开 GitHub。
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {canFilterRobotics && <button
                    type="button"
                    onClick={toggleRobotics}
                    aria-pressed={onlyEmbodied}
                    className={`rounded-xl border-2 px-2.5 py-1 text-[11px] font-extrabold transition ${
                      onlyEmbodied
                        ? 'border-[#1C1F26] bg-[#FF5A26] text-white'
                        : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-[#FF5A26]'
                    }`}
                  >
                    🤖 仅具身
                  </button>}
                  <button
                    type="button"
                    aria-label="关闭项目清单"
                    onClick={() => setShowAllModal(false)}
                    className="rounded-full border border-slate-800 p-1.5 text-slate-300 hover:text-[#FF5A26]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
              {categorySelect}

              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  autoFocus
                  placeholder="搜索仓库名称、摘要或语言…"
                  value={modalSearch}
                  onChange={(e) => setModalSearch(e.target.value)}
                  className="w-full rounded-xl border-2 border-slate-800 bg-slate-950 py-1.5 pr-8 pl-8 text-xs text-slate-100 outline-none focus:border-[#007F83]"
                />
                {modalSearch && (
                  <button
                    type="button"
                    onClick={() => setModalSearch('')}
                    className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:text-slate-100"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div className="overflow-y-auto p-4">
              {modalFilteredRepos.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-800 p-10 text-center text-xs font-bold text-slate-400">
                  未找到与“{modalSearch}”匹配的仓库。
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {modalFilteredRepos.map((r) => (
                    <div
                      key={r.fullName}
                      className="rounded-xl border border-slate-800 bg-slate-950 p-3 transition hover:border-[#007F83]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <a
                          href={`https://github.com/${r.fullName}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="truncate font-mono text-xs font-black text-slate-100 hover:text-[#007F83]"
                        >
                          {r.fullName}
                        </a>
                        <div className="flex shrink-0 items-center gap-1.5 font-mono text-[10px]">
                          {r.language && (
                            <span className="text-slate-400">{r.language}</span>
                          )}
                          {typeof r.stars === 'number' && (
                            <span className="font-bold text-[#007F83]">
                              ★ {r.stars}
                            </span>
                          )}
                          {onRemoveRepo && (
                            <button
                              type="button"
                              disabled={removingRepo === r.fullName}
                              onClick={async () => {
                                if (!window.confirm(`确定从具身开源雷达中移除监控仓库「${r.fullName}」吗？`)) {
                                  return;
                                }
                                setRemovingRepo(r.fullName);
                                try {
                                  await onRemoveRepo(r.fullName);
                                } catch (err) {
                                  window.alert(
                                    err instanceof Error ? err.message : '移除仓库失败，请检查管理员权限后重试'
                                  );
                                } finally {
                                  setRemovingRepo(null);
                                }
                              }}
                              title={`移除监控 ${r.fullName}`}
                              className="rounded p-0.5 text-slate-500 transition hover:bg-[#FF5A26]/15 hover:text-[#FF5A26] disabled:opacity-40"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      </div>
                      <p className="mt-1 line-clamp-2 text-[11px] text-slate-300">
                        <TranslatedBody text={r.summary || r.description || ''} />
                      </p>
                      {r.category && !category && (
                        <p className="mt-1 text-[10px] text-slate-400">{projectCategory(r)}</p>
                      )}
                      {formatRepoUpdateStamp(updatedAtByRepo[r.fullName.toLowerCase()]) && (
                        <p className="mt-1.5 font-mono text-[10px] font-bold text-[#8F5300] dark:text-[#FFB800]">
                          最近更新 {formatRepoUpdateStamp(updatedAtByRepo[r.fullName.toLowerCase()])}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
