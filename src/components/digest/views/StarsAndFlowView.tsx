'use client';

import React, { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Bot,
  CheckSquare,
  FolderGit2,
  GitCommit,
  Loader2,
  Plus,
  Square,
  Tag,
  X,
} from 'lucide-react';
import {
  type StarFlowCatalog,
  type StarRepoChange,
  type StarsReport,
} from '@/lib/digest/types';
import {
  inferTechDomain,
  isEmbodiedMatch,
  scoreEmbodiedSpotlight,
} from '@/lib/digest/embodied-match';
import { groupCatalogProjects, ROBOTICS_PROJECT_CATEGORY } from '@/lib/digest/project-catalog';
import { BilingualTitle, TranslatedBody } from '@/lib/digest/useChromeTranslator';
import { EmbodiedSpotlightPanel } from '../EmbodiedSpotlightPanel';
import { formatRepoUpdateStamp, StarFlowCanvas } from './StarFlowCanvas';

interface StarsGroup {
  name: string;
  items: StarRepoChange[];
}

interface StarsAndFlowViewProps {
  report: StarsReport | null;
  extras?: {
    groups?: StarsGroup[];
    updatedAtByRepo?: Record<string, string>;
    catalog?: StarFlowCatalog;
  };
  pickMode: boolean;
  pickedKeys: Set<string>;
  onTogglePick: (key: string) => void;
  onSyncVisibleKeys: (keys: string[]) => void;
  onAddRepo?: (payload: { repo: string; summary?: string }) => Promise<void>;
  onRemoveRepo?: (fullName: string) => Promise<void>;
}

function isStarChangeEmbodied(change: StarRepoChange): boolean {
  const evText = change.events
    .map((ev) => `${ev.title} ${ev.points.join(' ')}`)
    .join(' ');
  return isEmbodiedMatch(change.repo.name, evText);
}

export function StarsAndFlowView({
  report,
  extras,
  pickMode,
  pickedKeys,
  onTogglePick,
  onSyncVisibleKeys,
  onAddRepo,
  onRemoveRepo,
}: StarsAndFlowViewProps) {
  const [selectedList, setSelectedList] = useState<string>('全部更新');
  const [addOpen, setAddOpen] = useState(false);
  const [repoInput, setRepoInput] = useState('');
  const [summaryInput, setSummaryInput] = useState('');
  const [addingRepo, setAddingRepo] = useState(false);
  const [repoActionMsg, setRepoActionMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  async function handleAddSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!onAddRepo || !repoInput.trim()) return;
    setAddingRepo(true);
    setRepoActionMsg(null);
    try {
      await onAddRepo({
        repo: repoInput.trim(),
        summary: summaryInput.trim() || undefined,
      });
      setRepoActionMsg({ kind: 'ok', text: `已将 ${repoInput.trim()} 加入具身开源监控雷达` });
      setRepoInput('');
      setSummaryInput('');
      setAddOpen(false);
    } catch (err) {
      setRepoActionMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : '添加监控仓库失败',
      });
    } finally {
      setAddingRepo(false);
    }
  }

  async function handleRemoveRepo(fullName: string) {
    if (!onRemoveRepo) return;
    setRepoActionMsg(null);
    try {
      await onRemoveRepo(fullName);
      setRepoActionMsg({ kind: 'ok', text: `已从具身开源雷达移除 ${fullName}` });
    } catch (err) {
      setRepoActionMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : `移除 ${fullName} 失败`,
      });
      throw err;
    }
  }

  const groups = useMemo(() => extras?.groups || [], [extras?.groups]);
  const repos = extras?.catalog?.repos;
  const catalogByName = useMemo(() => {
    const map = new Map<string, NonNullable<typeof repos>[number]>();
    for (const r of repos || []) {
      map.set(r.fullName.toLowerCase(), r);
    }
    return map;
  }, [repos]);
  const categories = useMemo(
    () => (repos?.some((repo) => repo.category) ? groupCatalogProjects(repos) : undefined),
    [repos]
  );
  const listNames = useMemo(
    () => ['全部更新', ...(categories ? [...categories.keys()] : groups.map((g) => g.name))],
    [categories, groups]
  );
  const activeList = listNames.includes(selectedList) ? selectedList : '全部更新';

  const visibleGroups = useMemo(() => {
    if (activeList === '全部更新') return groups;
    return groups.filter((g) => g.name === activeList);
  }, [groups, activeList]);

  React.useEffect(() => {
    const names = visibleGroups.flatMap((g) => g.items.map((it) => it.repo.name));
    onSyncVisibleKeys(Array.from(new Set(names)));
  }, [visibleGroups, onSyncVisibleKeys]);

  const spotlight = useMemo(() => {
    const changes = Object.values(report?.changes || {});
    return changes
      .filter((change) =>
        categories
          ? change.repo.lists.includes(ROBOTICS_PROJECT_CATEGORY)
          : isStarChangeEmbodied(change)
      )
      .map((change) => {
        const latestEvent = change.events[0];
        const summary =
          latestEvent?.points?.slice(0, 2).join(' · ') || latestEvent?.title || '';
        return {
          change,
          summary,
          score: scoreEmbodiedSpotlight(change.repo.name, summary, '开源项目'),
          updatedMs: change.updatedAt ? Date.parse(change.updatedAt) || 0 : 0,
        };
      })
      .sort((a, b) =>
        b.updatedMs !== a.updatedMs ? b.updatedMs - a.updatedMs : b.score - a.score
      )
      .map(({ change, summary }) => ({
        key: `stars-spot-${change.repo.id}`,
        title: change.events[0]?.title
          ? `${change.repo.name} · ${change.events[0].title}`
          : change.repo.name,
        url: change.repo.url,
        source: change.repo.name.split('/')[0] || 'GitHub',
        tag: change.updatedAt ? formatRepoUpdateStamp(change.updatedAt) : '开源项目',
        domain: inferTechDomain(change.repo.name, summary),
        summary,
      }));
  }, [report?.changes, categories]);

  const onlyRoboticsCategory = activeList === ROBOTICS_PROJECT_CATEGORY;

  const changeCount = activeList === '全部更新'
    ? Object.keys(report?.changes || {}).length
    : visibleGroups.reduce((sum, group) => sum + group.items.length, 0);

  return (
    <div className="space-y-4">
      <EmbodiedSpotlightPanel
        items={spotlight}
        onlyEmbodied={onlyRoboticsCategory}
        onToggleOnlyEmbodied={
          listNames.includes(ROBOTICS_PROJECT_CATEGORY)
            ? () =>
                setSelectedList((prev) =>
                  prev === ROBOTICS_PROJECT_CATEGORY ? '全部更新' : ROBOTICS_PROJECT_CATEGORY
                )
            : undefined
        }
        emptyLabel="当前项目库暂无具身智能与机器人仓库更新记录"
      />

      {/* 1. StarFlow Multi-Lane Waterfall */}
      {extras?.catalog && (
        <StarFlowCanvas
          catalog={extras.catalog}
          categories={categories}
          category={activeList === '全部更新' ? null : activeList}
          onCategoryChange={(name) => setSelectedList(name || '全部更新')}
          updatedAtByRepo={extras.updatedAtByRepo || {}}
          onRemoveRepo={onRemoveRepo ? handleRemoveRepo : undefined}
        />
      )}

      {/* Custom Robotics Repo Radar Manager */}
      {onAddRepo && (
        <div className="brutalist-shadow-sm rounded-2xl border-2 border-slate-800 bg-slate-900 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1 rounded-full border border-[#1C1F26] bg-[#FF5A26] px-2.5 py-0.5 font-mono text-[10px] font-black text-white">
                <Bot className="h-3 w-3" />
                具身开源雷达
              </span>
              <span className="font-medium text-slate-300">
                专注跟踪 MuJoCo、IsaacLab、Genesis、ManiSkill、LeRobot、OpenPi 等核心具身智能与机器人开源仓库动态。
              </span>
            </div>
            <button
              type="button"
              onClick={() => setAddOpen((v) => !v)}
              className="te-keycap inline-flex items-center gap-1 rounded-full border-2 border-[#1C1F26] bg-[#007F83] px-3 py-1 font-mono text-[11px] font-black text-white transition hover:bg-[#FFB800] hover:text-[#1C1F26]"
            >
              {addOpen ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
              {addOpen ? '收起' : '添加监控仓库'}
            </button>
          </div>

          {addOpen && (
            <form
              onSubmit={(e) => void handleAddSubmit(e)}
              className="mt-3 grid grid-cols-1 gap-2 border-t border-slate-800 pt-3 sm:grid-cols-[1fr_1.4fr_auto]"
            >
              <input
                type="text"
                required
                value={repoInput}
                onChange={(e) => setRepoInput(e.target.value)}
                placeholder="owner/repo 或 https://github.com/..."
                className="rounded-xl border-2 border-slate-800 bg-slate-950 px-3 py-1.5 font-mono text-xs font-bold text-slate-100 outline-none focus:border-[#007F83]"
              />
              <input
                type="text"
                value={summaryInput}
                onChange={(e) => setSummaryInput(e.target.value)}
                placeholder="可选：中文简介（留空自动读取 GitHub 简介）"
                className="rounded-xl border-2 border-slate-800 bg-slate-950 px-3 py-1.5 text-xs font-bold text-slate-100 outline-none focus:border-[#007F83]"
              />
              <button
                type="submit"
                disabled={addingRepo || !repoInput.trim()}
                className="te-keycap inline-flex items-center justify-center gap-1.5 rounded-xl border-2 border-[#1C1F26] bg-[#FFB800] px-4 py-1.5 font-mono text-xs font-black text-[#1C1F26] hover:bg-[#007F83] hover:text-white disabled:opacity-45"
              >
                {addingRepo ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                加入监控
              </button>
            </form>
          )}

          {repoActionMsg && (
            <div
              className={`mt-2.5 flex items-center justify-between rounded-xl border px-3 py-1.5 text-xs font-bold ${
                repoActionMsg.kind === 'ok'
                  ? 'border-[#007F83] bg-[#007F83]/15 text-[#007F83]'
                  : 'border-[#FF5A26] bg-[#FF5A26]/10 text-[#FF5A26]'
              }`}
            >
              <span>{repoActionMsg.text}</span>
              <button type="button" onClick={() => setRepoActionMsg(null)}>
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      {!report || Object.keys(report.changes || {}).length === 0 ? (
        <div className="brutalist-shadow rounded-2xl border-2 border-dashed border-slate-800 bg-slate-900 p-8 text-center text-xs font-bold text-slate-400">
          还没有仓库更新记录。点击「立即检查」后，会记下每个仓库当前的最新一次 Release 或提交；之后只覆盖有新更新的仓库。
        </div>
      ) : (
        <div className="space-y-4">
          <div className="brutalist-shadow-sm flex flex-wrap items-center justify-between gap-2 rounded-2xl border-2 border-slate-800 bg-slate-900 p-3.5">
            <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
              <span className="font-bold text-slate-200">
                已查 {report.checked ?? 0}/{report.tracked ?? 0} 仓库
              </span>
              <span className="font-bold text-[#007F83]">
                {changeCount} 条最新更新
              </span>
              {(report.pending?.length || 0) > 0 && (
                <span className="font-bold text-[#8F5300] dark:text-[#FFB800]">
                  {report.pending.length} 个待补查
                </span>
              )}
            </div>

            {!categories && groups.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {listNames.map((ln) => (
                  <button
                    key={ln}
                    type="button"
                    onClick={() => setSelectedList(ln)}
                    className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold transition ${
                      activeList === ln
                        ? 'border-[#1C1F26] bg-[#007F83] text-white'
                        : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-[#007F83]'
                    }`}
                  >
                    {ln}
                  </button>
                ))}
              </div>
            )}
          </div>

          {visibleGroups.length === 0 ? (
            <div className="brutalist-shadow rounded-2xl border-2 border-slate-800 bg-slate-900 p-8 text-center text-xs font-bold text-slate-400">
              这个分类下还没有最新更新记录。
            </div>
          ) : (
            visibleGroups.map((grp) => (
              <section key={grp.name} className="space-y-2.5">
                <div className="flex items-center gap-2 px-1">
                  <FolderGit2 className="h-4 w-4 text-[#007F83]" />
                  <h3 className="text-xs font-black text-slate-200">
                    {grp.name} ({grp.items.length})
                  </h3>
                </div>

                <div className="space-y-3">
                  {grp.items.map((change) => {
                    const picked = pickedKeys.has(change.repo.name);
                    const embodied = categories
                      ? change.repo.lists.includes(ROBOTICS_PROJECT_CATEGORY)
                      : isStarChangeEmbodied(change);
                    return (
                      <article
                        key={`${grp.name}-${change.repo.id}`}
                        className={`brutalist-shadow rounded-2xl border-2 p-4 transition ${
                          picked
                            ? 'border-[#007F83] bg-slate-900'
                            : 'border-slate-800 bg-slate-900 hover:border-[#007F83]'
                        }`}
                      >
                        <div className="flex items-start gap-3">
                          {pickMode && (
                            <button
                              type="button"
                              onClick={() => onTogglePick(change.repo.name)}
                              className="mt-1 shrink-0"
                            >
                              {picked ? (
                                <CheckSquare className="h-4 w-4 text-[#FF5A26]" />
                              ) : (
                                <Square className="h-4 w-4 text-slate-400" />
                              )}
                            </button>
                          )}

                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <a
                                  href={change.repo.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1.5 font-mono text-sm font-black text-slate-100 hover:text-[#007F83]"
                                >
                                  <span>{change.repo.name}</span>
                                  <ArrowUpRight className="h-3.5 w-3.5 text-[#FF5A26]" />
                                </a>
                                {change.updatedAt && (
                                  <span className="rounded-full bg-[#FFB800] px-2 py-0.5 font-mono text-[10px] font-black text-[#1C1F26]">
                                    最近更新 {formatRepoUpdateStamp(change.updatedAt)}
                                  </span>
                                )}
                                {embodied && (
                                  <span className="inline-flex items-center gap-1 rounded-full border border-[#1C1F26] bg-[#FF5A26] px-2 py-0.5 text-[10px] font-extrabold text-white">
                                    <Bot className="h-3 w-3" />
                                    具身 AI
                                  </span>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-1.5">
                                {change.repo.lists.length > 0 && (
                                  <div className="flex flex-wrap gap-1">
                                    {change.repo.lists.map((l) => (
                                      <span
                                        key={l}
                                        className="rounded-full border border-slate-800 bg-slate-950 px-2 py-0.5 text-[10px] text-slate-400"
                                      >
                                        {l}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </div>

                            <div className="mt-2.5 space-y-2">
                              {change.events.map((ev, eIdx) => (
                                <div
                                  key={eIdx}
                                  className="rounded-xl border border-slate-800 bg-slate-950 p-3"
                                >
                                  <div className="mb-1 flex flex-wrap items-center gap-2">
                                    <span
                                      className={`inline-flex items-center gap-1 rounded-full border border-[#1C1F26] px-2 py-0.5 text-[10px] font-black ${
                                        ev.kind === 'Release'
                                          ? 'bg-[#FFB800] text-[#1C1F26]'
                                          : 'bg-[#E1F3F0] text-[#1C1F26]'
                                      }`}
                                    >
                                      {ev.kind === 'Release' ? (
                                        <Tag className="h-2.5 w-2.5" />
                                      ) : (
                                        <GitCommit className="h-2.5 w-2.5" />
                                      )}
                                      {ev.kind}
                                    </span>
                                    <BilingualTitle
                                      text={ev.title}
                                      className="text-xs font-extrabold text-slate-100"
                                    />
                                  </div>

                                  {ev.points.length > 0 && (
                                    <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-xs text-slate-300">
                                      {ev.points.map((pt, pIdx) => (
                                        <li key={pIdx}>
                                          <TranslatedBody text={pt} />
                                        </li>
                                      ))}
                                    </ul>
                                  )}

                                  {ev.sources.length > 0 && (
                                    <div className="mt-2 flex flex-wrap gap-1.5">
                                      {ev.sources.map(([lbl, u]) => (
                                        <a
                                          key={`${lbl}-${u}`}
                                          href={u}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="inline-flex items-center gap-1 rounded-full border border-slate-800 bg-slate-900 px-2.5 py-0.5 text-[10px] font-bold text-[#007F83] hover:bg-[#007F83] hover:text-white"
                                        >
                                          {lbl}
                                          <ArrowUpRight className="h-3 w-3" />
                                        </a>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            ))
          )}
        </div>
      )}
    </div>
  );
}
