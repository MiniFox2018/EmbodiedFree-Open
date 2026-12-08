'use client';

import React, { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Bot,
  CheckSquare,
  Filter,
  Flame,
  GitFork,
  Search,
  Square,
  Star,
  X,
} from 'lucide-react';
import type { GhTrendRepo, GhTrendReport } from '@/lib/digest/types';
import { isEmbodiedMatch } from '@/lib/digest/embodied-match';
import { TranslatedBody } from '@/lib/digest/useChromeTranslator';
import { buildSpotlightItems } from '../DigestViewPrimitives';
import { EmbodiedSpotlightPanel } from '../EmbodiedSpotlightPanel';
import {
  ReadStatusDotButton,
  readCardDimClass,
} from '@/components/reading/ReadingControls';
import { ghTrendReadKey } from '@/lib/read-state/keys';
import { useDigestViewReading, type DigestReadingBridge } from '../useDigestReading';

interface GhTrendDigestViewProps {
  report: GhTrendReport | null;
  notice?: string;
  sourceFilter?: { key: string; name?: string } | null;
  onSourceFilterChange?: (source: { key: string; name?: string } | null) => void;
  pickMode: boolean;
  pickedKeys: Set<string>;
  onTogglePick: (key: string) => void;
  onSyncVisibleKeys: (keys: string[]) => void;
  reading?: DigestReadingBridge;
}

type BoardTab = 'all' | 'both' | 'trendshift' | 'github';

const GHTREND_SOURCE_LABELS: Record<string, string> = {
  trendshift: 'Trendshift Today',
  github: 'GitHub Trending',
};

function isGhTrendRepoEmbodied(repo: GhTrendRepo): boolean {
  return isEmbodiedMatch(repo.name, repo.description);
}

export function GhTrendDigestView({
  report,
  notice,
  sourceFilter,
  onSourceFilterChange,
  pickMode,
  pickedKeys,
  onTogglePick,
  onSyncVisibleKeys,
  reading,
}: GhTrendDigestViewProps) {
  const [localBoard, setLocalBoard] = useState<BoardTab>('all');
  const [lang, setLang] = useState<string>('全部');
  const [search, setSearch] = useState('');
  const [onlyEmbodied, setOnlyEmbodied] = useState(false);

  const activeSourceKey =
    sourceFilter?.key === 'trendshift' || sourceFilter?.key === 'github'
      ? sourceFilter.key
      : null;
  const board: BoardTab = activeSourceKey || localBoard;
  const activeSourceLabel = activeSourceKey
    ? GHTREND_SOURCE_LABELS[activeSourceKey] || sourceFilter?.name || activeSourceKey
    : '';

  const handleBoardChange = (next: BoardTab) => {
    setLocalBoard(next);
    if (next === 'trendshift' || next === 'github') {
      onSourceFilterChange?.({ key: next, name: GHTREND_SOURCE_LABELS[next] });
    } else if (activeSourceKey) {
      onSourceFilterChange?.(null);
    }
  };

  const boardsList = useMemo(() => {
    if (!report) return [];
    const out: {
      boardKey: 'both' | 'trendshift' | 'github';
      title: string;
      rows: GhTrendRepo[];
    }[] = [];
    if (report.both && report.both.length > 0 && (board === 'all' || board === 'both')) {
      out.push({ boardKey: 'both', title: '🔥 双榜交集 (Trendshift ∩ GitHub)', rows: report.both });
    }
    if (board === 'all' || board === 'trendshift') {
      out.push({ boardKey: 'trendshift', title: '📈 Trendshift Daily', rows: report.trendshift || [] });
    }
    if (report.github && (board === 'all' || board === 'github')) {
      out.push({ boardKey: 'github', title: '🐙 GitHub Trending Daily', rows: report.github });
    }
    return out;
  }, [report, board]);

  const allRepos = useMemo(() => {
    if (!report) return [];
    if (activeSourceKey === 'trendshift') return report.trendshift || [];
    if (activeSourceKey === 'github') return report.github || [];
    return [
      ...(report.both || []),
      ...(report.trendshift || []),
      ...(report.github || []),
    ];
  }, [report, activeSourceKey]);

  const languages = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of allRepos) {
      const l = r.language || '未标注';
      counts.set(l, (counts.get(l) || 0) + 1);
    }
    return ['全部', ...[...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map((e) => e[0])];
  }, [allRepos]);

  const spotlight = useMemo(() => {
    const seen = new Set<string>();
    return buildSpotlightItems(allRepos, {
      filter: (r) => {
        if (!isGhTrendRepoEmbodied(r)) return false;
        const k = r.name.toLowerCase();
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      },
      scoreArgs: (r) => [r.name, r.description, 'GitHub 趋势'],
      toSpotlight: (r, _idx, domain) => ({
        key: `gh-spot-${r.name}`,
        title: r.name,
        url: r.url,
        source: r.language || 'GitHub',
        tag: `★ ${r.stars ?? '—'}`,
        domain,
        summary: r.description,
      }),
    });
  }, [allRepos]);

  const visibleEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    const keys: string[] = [];
    const sections = boardsList.map((b) => {
      const filtered = b.rows
        .map((repo, idx) => ({ repo, idx, pickKey: `${b.boardKey}:${idx}` }))
        .filter(({ repo }) => {
          if (onlyEmbodied && !isGhTrendRepoEmbodied(repo)) return false;
          if (lang !== '全部' && (repo.language || '未标注') !== lang) return false;
          if (q) {
            const hay = `${repo.name} ${repo.description} ${repo.language}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        });
      for (const f of filtered) keys.push(f.pickKey);
      return { ...b, filtered };
    });
    return { sections, keys };
  }, [boardsList, onlyEmbodied, lang, search]);

  React.useEffect(() => {
    onSyncVisibleKeys(visibleEntries.keys);
  }, [visibleEntries.keys, onSyncVisibleKeys]);

  const flatFilteredRepos = useMemo(
    () => visibleEntries.sections.flatMap((s) => s.filtered.map((f) => f.repo)),
    [visibleEntries.sections]
  );

  const {
    listRef,
    preferences: readPrefs,
    onlyUnread,
    isRead,
    markKeysRead,
    toggleKeyRead,
    getHoverProps,
  } = useDigestViewReading({
    items: flatFilteredRepos,
    getKey: ghTrendReadKey,
    bridge: reading,
    watchKey: `gh:${report?.source_date || ''}:${board}:${lang}:${onlyEmbodied}:${search}`,
  });

  if (!report) {
    const isFailure = Boolean(notice && notice.includes('失败'));
    return (
      <div
        className={`brutalist-shadow rounded-2xl border-2 p-10 text-center text-xs font-bold ${
          isFailure
            ? 'border-[#FF5A26] bg-[#FF5A26]/10 text-[#FF5A26]'
            : 'border-dashed border-slate-800 bg-slate-900 text-slate-400'
        }`}
      >
        {notice ||
          '尚未采集 GitHub 趋势双榜，点击右上角「立即采集」同步 Trendshift 与 GitHub Trending Daily。'}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <EmbodiedSpotlightPanel
        items={spotlight}
        onlyEmbodied={onlyEmbodied}
        onToggleOnlyEmbodied={() => setOnlyEmbodied((v) => !v)}
      />

      {/* Board + Language Filter Bar */}
      <div className="brutalist-shadow-sm space-y-2.5 rounded-2xl border-2 border-slate-800 bg-slate-900 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['all', `全部榜单`],
                ['both', `双榜交集 (${report.both?.length || 0})`],
                ['trendshift', `Trendshift (${report.trendshift?.length || 0})`],
                ['github', `GitHub Trending (${report.github?.length ?? '待核对'})`],
              ] as [BoardTab, string][]
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => handleBoardChange(k)}
                className={`rounded-full border-2 px-3 py-1 text-xs font-extrabold transition ${
                  board === k
                    ? 'border-[#1C1F26] bg-[#007F83] text-white'
                    : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-[#007F83]'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeSourceKey && (
              <div className="inline-flex items-center gap-1.5 rounded-full border-2 border-[#1C1F26] bg-[#007F83] px-3 py-1 text-xs font-extrabold text-white">
                <Filter className="h-3.5 w-3.5 text-[#FFB800]" />
                <span>当前信源：{activeSourceLabel} ({visibleEntries.keys.length} 条)</span>
                <button
                  type="button"
                  onClick={() => handleBoardChange('all')}
                  className="ml-1 rounded-full bg-[#1C1F26]/25 p-0.5 text-white hover:bg-[#FF5A26]"
                  title="清除单信源筛选"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            )}
            <span className="font-mono text-[11px] font-bold text-slate-400">
              数据源日期: {report.source_date}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {languages.map((l) => (
            <button
              key={l}
              type="button"
              onClick={() => setLang(l)}
              className={`rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-bold transition ${
                lang === l
                  ? 'border-[#1C1F26] bg-[#FFB800] text-[#1C1F26]'
                  : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
              }`}
            >
              {l}
            </button>
          ))}
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            placeholder="过滤仓库名、描述或技术栈..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-xl border-2 border-slate-800 bg-slate-950 py-1.5 pr-3 pl-8 text-xs text-slate-100 outline-none focus:border-[#007F83]"
          />
        </div>
      </div>

      {/* Sections */}
      <div ref={listRef} className="space-y-4">
      {visibleEntries.sections.map((sec) => {
        const displayRows = onlyUnread
          ? sec.filtered.filter(({ repo }) => {
              const rk = ghTrendReadKey(repo);
              return !isRead(rk) || Boolean(reading?.sessionReadKeys.has(rk));
            })
          : sec.filtered;
        return (
        <div key={sec.boardKey} className="space-y-2.5">
          <div className="flex items-center justify-between px-1">
            <h3 className="text-xs font-black tracking-wide text-slate-200">
              {sec.title} · {displayRows.length} 条
            </h3>
          </div>

          {displayRows.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900 p-5 text-center text-xs text-slate-400">
              {onlyUnread && sec.filtered.length > 0
                ? `该板块 ${sec.filtered.length} 条仓库均已读完`
                : '该板块在当前筛选条件下无匹配仓库'}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {displayRows.map(({ repo, pickKey }) => {
                const picked = pickedKeys.has(pickKey);
                const readKey = ghTrendReadKey(repo);
                const itemRead = isRead(readKey);
                const gained =
                  sec.boardKey === 'github'
                    ? repo.github_stars_today
                    : repo.stars_gained;

                return (
                  <article
                    key={pickKey}
                    data-read-keys={readKey}
                    data-read-unread={itemRead ? '0' : '1'}
                    {...getHoverProps([readKey], !itemRead)}
                    className={`brutalist-shadow flex flex-col justify-between rounded-2xl border-2 p-4 transition ${
                      picked
                        ? 'border-[#007F83] bg-slate-900'
                        : 'border-slate-800 bg-slate-900 hover:border-[#007F83]'
                    } ${readCardDimClass(itemRead, readPrefs.dimReadItems)}`}
                  >
                    <div>
                      <div className="mb-2 flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2">
                          {pickMode && (
                            <button
                              type="button"
                              onClick={() => onTogglePick(pickKey)}
                              className="shrink-0"
                            >
                              {picked ? (
                                <CheckSquare className="h-4 w-4 text-[#FF5A26]" />
                              ) : (
                                <Square className="h-4 w-4 text-slate-400" />
                              )}
                            </button>
                          )}
                          {repo.trendshift_rank && (
                            <span className="rounded-full border border-[#1C1F26] bg-[#FFB800] px-2 py-0.5 font-mono text-[10px] font-black text-[#1C1F26]">
                              TS #{repo.trendshift_rank}
                            </span>
                          )}
                          {repo.github_rank && (
                            <span className="rounded-full border border-[#1C1F26] bg-[#E1F3F0] px-2 py-0.5 font-mono text-[10px] font-black text-[#1C1F26]">
                              GH #{repo.github_rank}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5">
                          {isGhTrendRepoEmbodied(repo) && (
                            <span className="inline-flex items-center gap-0.5 rounded-full border border-[#1C1F26] bg-[#FF5A26] px-2 py-0.5 text-[10px] font-extrabold text-white">
                              <Bot className="h-3 w-3" />
                              具身 AI
                            </span>
                          )}
                          <span className="rounded-full border border-slate-800 bg-slate-950 px-2 py-0.5 font-mono text-[10px] font-bold text-slate-300">
                            {repo.language || '未标注'}
                          </span>
                          <ReadStatusDotButton
                            isRead={itemRead}
                            onToggle={() => toggleKeyRead(readKey, itemRead)}
                            size="xs"
                          />
                        </div>
                      </div>

                      <a
                        href={repo.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => markKeysRead([readKey])}
                        className="inline-flex items-center gap-1.5 text-sm font-black text-slate-100 hover:text-[#007F83]"
                      >
                        <span>{repo.name}</span>
                        <ArrowUpRight className="h-3.5 w-3.5 text-[#FF5A26]" />
                      </a>

                      {repo.description && (
                        <TranslatedBody
                          text={repo.description}
                          maxLines={4}
                          className="mt-1.5 text-xs leading-relaxed text-slate-300"
                        />
                      )}
                    </div>

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-2.5 font-mono text-[11px] font-bold">
                      <div className="flex items-center gap-3 text-slate-300">
                        {typeof gained === 'number' && (
                          <span className="inline-flex items-center gap-1 text-[#FF5A26]">
                            <Flame className="h-3.5 w-3.5" />+{gained.toLocaleString()}
                          </span>
                        )}
                        {typeof repo.stars === 'number' && (
                          <span className="inline-flex items-center gap-1 text-[#007F83]">
                            <Star className="h-3.5 w-3.5" />
                            {repo.stars.toLocaleString()}
                          </span>
                        )}
                        {typeof repo.forks === 'number' && (
                          <span className="inline-flex items-center gap-1 text-slate-400">
                            <GitFork className="h-3 w-3" />
                            {repo.forks.toLocaleString()}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5">
                        {repo.trendshift_url && (
                          <a
                            href={repo.trendshift_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[10px] font-bold text-[#007F83] hover:underline"
                          >
                            Trendshift ↗
                          </a>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
        );
      })}
      </div>
    </div>
  );
}
