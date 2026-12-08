'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  PauseCircle,
  PlayCircle,
  Radio,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ChannelDateMeta,
  ChannelMeta,
  ChannelSourceStatus,
} from '@/lib/digest/types';

interface DigestSideRailsProps {
  meta: ChannelMeta;
  activeDay: string;
  todayDay?: string;
  dates: ChannelDateMeta[];
  sources: ChannelSourceStatus[];
  onSelectDay: (day: string) => void;
  selectedSourceKey?: string | null;
  onSelectSource?: (source: { key: string; name: string } | null) => void;
  sourceItemCounts?: Record<string, number>;
  sourceUnreadCounts?: Record<string, number>;
  totalItemCount?: number;
  countScopeLabel?: string;
  onToggleSource?: (sourceId: string, enabled: boolean) => Promise<void>;
  onDeleteSource?: (sourceId: string) => Promise<void>;
  showDates?: boolean;
  showSources?: boolean;
}

const AMBER_BADGE_CLS =
  'border-[#FFB800] bg-[#FFB800]/25 text-[#1C1F26] dark:border-[#FFD147] dark:bg-[#FFD147]/20 dark:text-[#FFD147]';

const STATE_BADGE_CLASS: Record<string, string> = {
  ok: 'border-[#007F83] bg-[#007F83]/15 text-[#007F83]',
  updates: 'border-[#007F83] bg-[#007F83]/15 text-[#007F83]',
  unchanged: 'border-slate-700 bg-slate-950 text-slate-300',
  baseline: AMBER_BADGE_CLS,
  empty: 'border-slate-700 bg-slate-950 text-slate-400',
  retained: AMBER_BADGE_CLS,
  cached: AMBER_BADGE_CLS,
  limited: 'border-[#FF5A26] bg-[#FF5A26]/15 text-[#FF5A26]',
  partial: 'border-[#FF5A26] bg-[#FF5A26]/15 text-[#FF5A26]',
  unavailable: 'border-[#FF5A26] bg-[#FF5A26]/15 text-[#FF5A26]',
  error: 'border-[#FF5A26] bg-[#FF5A26]/15 text-[#FF5A26]',
  paused: 'border-slate-700 bg-slate-950 text-slate-500',
  waiting: 'border-slate-700 bg-slate-950 text-slate-400',
};

function getCanonicalSourceKey(src: ChannelSourceStatus): string {
  return src.rssKey || src.id;
}

function matchesSelectedSource(
  src: ChannelSourceStatus,
  selectedKey?: string | null
): boolean {
  if (!selectedKey) return false;
  return (
    src.id === selectedKey ||
    src.rssKey === selectedKey ||
    src.directorySourceId === selectedKey
  );
}

export function DigestSideRails({
  meta,
  activeDay,
  todayDay,
  dates,
  sources,
  onSelectDay,
  selectedSourceKey,
  onSelectSource,
  sourceItemCounts,
  sourceUnreadCounts,
  totalItemCount,
  countScopeLabel = '本期',
  onToggleSource,
  onDeleteSource,
  showDates = true,
  showSources = true,
}: DigestSideRailsProps) {
  const [showAllDates, setShowAllDates] = useState(false);
  const [showAllSources, setShowAllSources] = useState(false);
  const [sourceSearch, setSourceSearch] = useState('');
  const [sourceListTab, setSourceListTab] = useState<'all' | 'hasItems' | 'error'>('all');
  const [expandedDetailIds, setExpandedDetailIds] = useState<Set<string>>(
    new Set()
  );
  // Error / unavailable sources start expanded by default, but users can click to collapse them
  const [collapsedErrorIds, setCollapsedErrorIds] = useState<Set<string>>(
    new Set()
  );
  const [busySourceId, setBusySourceId] = useState<string | null>(null);
  const [railError, setRailError] = useState('');

  const getCurrentCount = (src: ChannelSourceStatus): number => {
    if (sourceItemCounts && Object.prototype.hasOwnProperty.call(sourceItemCounts, src.id)) {
      return sourceItemCounts[src.id] || 0;
    }
    return 0;
  };

  const sourcesWithItemsCount = useMemo(
    () => sources.filter((src) => (sourceItemCounts?.[src.id] || 0) > 0).length,
    [sources, sourceItemCounts]
  );

  const errorSourcesCount = useMemo(
    () =>
      sources.filter(
        (src) =>
          src.state === 'error' ||
          src.state === 'unavailable' ||
          src.state === 'partial' ||
          src.state === 'limited'
      ).length,
    [sources]
  );

  const effectiveSourceTab =
    sourceListTab === 'error' && errorSourcesCount === 0 ? 'all' : sourceListTab;

  const sortedSources = useMemo(() => {
    const q = sourceSearch.trim().toLowerCase();
    const isErrorState = (state: string) =>
      state === 'error' || state === 'unavailable' || state === 'partial' || state === 'limited';

    const filtered = sources.filter((src) => {
      if (effectiveSourceTab === 'hasItems' && (sourceItemCounts?.[src.id] || 0) === 0) {
        return false;
      }
      if (effectiveSourceTab === 'error' && !isErrorState(src.state)) {
        return false;
      }
      if (q) {
        const hay = `${src.name} ${src.category || ''} ${src.rule || ''} ${src.id}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    // Keep natural catalog order for small channels (<= 6 sources) unless viewing error tab;
    // for large channels (RSS 51 / News 17), bubble active sources with items to the top like TwitterStreamView.
    if (sources.length <= 6 && effectiveSourceTab !== 'error') {
      return filtered;
    }

    const stateRank = (state: string) =>
      state === 'error' || state === 'unavailable'
        ? 0
        : state === 'partial' || state === 'limited'
        ? 1
        : state === 'paused'
        ? 3
        : 2;

    return filtered
      .map((src, idx) => ({
        src,
        idx,
        cnt: sourceItemCounts?.[src.id] || 0,
        r: stateRank(src.state),
      }))
      .sort((a, b) => {
        if (effectiveSourceTab === 'error') {
          return a.r !== b.r ? a.r - b.r : a.idx - b.idx;
        }
        if (b.cnt !== a.cnt) return b.cnt - a.cnt;
        if (a.r !== b.r) return a.r - b.r;
        return a.idx - b.idx;
      })
      .map((x) => x.src);
  }, [sources, sourceSearch, effectiveSourceTab, sourceItemCounts]);

  const visibleDates = showAllDates ? dates : dates.slice(0, 6);
  const defaultVisibleLimit = sources.length > 6 ? 12 : sources.length;
  const visibleSources = useMemo(() => {
    if (showAllSources || sourceSearch.trim() || sortedSources.length <= defaultVisibleLimit) {
      return sortedSources;
    }
    const sliced = sortedSources.slice(0, defaultVisibleLimit);
    if (
      selectedSourceKey &&
      !sliced.some((src) => matchesSelectedSource(src, selectedSourceKey))
    ) {
      const selectedObj = sortedSources.find((src) =>
        matchesSelectedSource(src, selectedSourceKey)
      );
      if (selectedObj) return [selectedObj, ...sliced.slice(0, defaultVisibleLimit - 1)];
    }
    return sliced;
  }, [sortedSources, showAllSources, sourceSearch, defaultVisibleLimit, selectedSourceKey]);

  const enabledCount = sources.filter((s) => s.enabled).length;
  const canFilterBySource = Boolean(onSelectSource);

  const toggleDetail = (id: string, isErrorLike: boolean) => {
    if (isErrorLike) {
      setCollapsedErrorIds((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
    } else {
      setExpandedDetailIds((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
    }
  };

  return (
    <div className="space-y-4">
      {railError && (
        <div className="flex items-start gap-2 rounded-xl border-2 border-[#FF5A26] bg-[#FF5A26]/10 px-3 py-2 text-xs font-bold text-[#FF5A26]">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{railError}</span>
        </div>
      )}

      {/* 1. 往期日报 (Archive Rail) */}
      {showDates && (
      <section className="brutalist-shadow rounded-2xl border-2 border-slate-800 bg-slate-900 p-4">
        <div className="mb-2.5 flex items-center justify-between border-b-2 border-slate-800 pb-2">
          <div className="flex items-center gap-1.5 text-xs font-extrabold text-slate-100">
            <CalendarDays className="h-3.5 w-3.5 text-[#FF5A26]" />
            往期日报 ({dates.length})
          </div>
          <span className="font-mono text-[10px] text-slate-400">
            当前 {activeDay}
          </span>
        </div>

        {dates.length === 0 ? (
          <p className="py-2 text-xs text-slate-400">
            尚无历史档案，点击“{meta.actionLabel}”生成首期。
          </p>
        ) : (
          <div className="space-y-1.5">
            {visibleDates.map((d) => {
              const active = d.day === activeDay;
              return (
                <button
                  key={d.day}
                  type="button"
                  onClick={() => onSelectDay(d.day)}
                  className={`flex w-full items-center justify-between rounded-xl border-2 px-3 py-1.5 text-left transition ${
                    active
                      ? 'border-[#1C1F26] bg-[#007F83] text-white'
                      : 'border-slate-800 bg-slate-950 text-slate-200 hover:border-[#007F83]'
                  }`}
                >
                  <span className="font-mono text-xs font-bold">{d.day}</span>
                  <span
                    className={`font-mono text-[11px] font-bold ${
                      active ? 'text-[#E1F3F0]' : 'text-slate-400'
                    }`}
                  >
                    {typeof d.count === 'number'
                      ? `${d.count} 条`
                      : d.note || '已存档'}
                  </span>
                </button>
              );
            })}
            {dates.length > 6 && (
              <button
                type="button"
                onClick={() => setShowAllDates((v) => !v)}
                className="w-full rounded-xl border border-dashed border-slate-800 py-1.5 text-[11px] font-bold text-[#007F83] transition hover:border-[#007F83]"
              >
                {showAllDates
                  ? '收起往期日报 ▴'
                  : `更多日报 (共 ${dates.length} 期) ▾`}
              </button>
            )}
          </div>
        )}
      </section>
      )}

      {/* 2. 采集信源 (Interactive Sources Roster) */}
      {showSources && (
      <section className="brutalist-shadow rounded-2xl border-2 border-slate-800 bg-slate-900 p-4">
        <div className="mb-2.5 flex items-center justify-between border-b-2 border-slate-800 pb-2">
          <div className="flex items-center gap-1.5 text-xs font-extrabold text-slate-100">
            <Radio className="h-3.5 w-3.5 text-[#007F83]" />
            采集信源 ({sortedSources.length}
            {sortedSources.length !== sources.length ? `/${sources.length}` : ''})
          </div>
          <span className="font-mono text-[10px] font-bold text-slate-400">
            启用 {enabledCount}/{sources.length}
          </span>
        </div>

        {canFilterBySource && (
          <p className="mb-2 text-[10px] font-bold text-slate-400">
            点击任意信源即可只看该信源的情报内容，再次点击或点「全部信源」恢复。
          </p>
        )}
        {todayDay && activeDay && activeDay !== todayDay && (
          <p className="mb-2 rounded-lg border border-[#FFB800]/50 bg-[#FFB800]/10 px-2.5 py-1 text-[10px] font-bold text-[#8F5300] dark:text-[#FFD147]">
            当前浏览往期 {activeDay}：条目数为该期实际收录，信源状态为最新巡检结果。
          </p>
        )}

        {/* Quick Search + Activity Filter Pills for larger source lists */}
        {sources.length > 6 && (
          <div className="mb-2.5 space-y-2">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#007F83]" />
              <input
                type="text"
                value={sourceSearch}
                onChange={(e) => setSourceSearch(e.target.value)}
                placeholder={`筛选 ${sources.length} 个信源名称或分类...`}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 py-1.5 pr-7 pl-8 font-mono text-[11px] font-bold text-slate-100 placeholder:text-slate-500 focus:border-[#007F83] focus:outline-none"
              />
              {sourceSearch && (
                <button
                  type="button"
                  onClick={() => setSourceSearch('')}
                  aria-label="清空信源搜索"
                  className="absolute top-1/2 right-2 -translate-y-1/2 text-slate-400 hover:text-slate-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1 font-mono text-[10px] font-bold">
              <button
                type="button"
                onClick={() => setSourceListTab('all')}
                className={`rounded-lg border px-2 py-0.5 transition ${
                  effectiveSourceTab === 'all'
                    ? 'border-[#1C1F26] bg-[#FFB800] text-[#1C1F26]'
                    : 'border-slate-800 bg-slate-950 text-slate-400 hover:border-[#007F83]'
                }`}
              >
                全部 ({sources.length})
              </button>
              <button
                type="button"
                onClick={() => setSourceListTab('hasItems')}
                className={`rounded-lg border px-2 py-0.5 transition ${
                  effectiveSourceTab === 'hasItems'
                    ? 'border-[#1C1F26] bg-[#007F83] text-white'
                    : 'border-slate-800 bg-slate-950 text-slate-400 hover:border-[#007F83]'
                }`}
              >
                {countScopeLabel}有内容 ({sourcesWithItemsCount})
              </button>
              {errorSourcesCount > 0 && (
                <button
                  type="button"
                  onClick={() => setSourceListTab('error')}
                  className={`rounded-lg border px-2 py-0.5 transition ${
                    effectiveSourceTab === 'error'
                      ? 'border-[#1C1F26] bg-[#FF5A26] text-white'
                      : 'border-slate-800 bg-slate-950 text-[#FF5A26] hover:border-[#FF5A26]'
                  }`}
                >
                  异常 ({errorSourcesCount})
                </button>
              )}
            </div>
          </div>
        )}

        <div className="space-y-2">
          {/* Aggregate "All Sources" Reset Item */}
          {canFilterBySource && (
            <button
              type="button"
              onClick={() => onSelectSource?.(null)}
              aria-pressed={!selectedSourceKey}
              className={`flex w-full items-center justify-between rounded-xl border-2 px-3 py-2 text-left text-xs font-extrabold transition ${
                !selectedSourceKey
                  ? 'brutalist-shadow-sm border-[#1C1F26] bg-[#007F83] text-white'
                  : 'border-slate-800 bg-slate-950 text-slate-200 hover:border-[#007F83]'
              }`}
            >
              <span className="truncate">📡 全部信源（{countScopeLabel}全部情报）</span>
              {typeof totalItemCount === 'number' && (
                <span className="shrink-0 font-mono text-[11px] font-black">
                  {totalItemCount} 条
                </span>
              )}
            </button>
          )}

          {visibleSources.map((src) => {
            const isErrorLike =
              src.state === 'error' || src.state === 'unavailable';
            const isDetailOpen = isErrorLike
              ? !collapsedErrorIds.has(src.id)
              : expandedDetailIds.has(src.id);
            const badgeCls =
              STATE_BADGE_CLASS[src.state] ||
              'border-slate-700 bg-slate-950 text-slate-300';
            const disablePause =
              src.enabled && enabledCount <= meta.minEnabled;
            const isSourceBusy = busySourceId === src.id;
            const isSelected = matchesSelectedSource(src, selectedSourceKey);
            const canonicalKey = getCanonicalSourceKey(src);
            const currentCount = getCurrentCount(src);
            const hasHttpUrl = /^https?:\/\//i.test(src.url);

            return (
              <div
                key={src.id}
                data-source-key={canonicalKey}
                className={`rounded-xl border-2 p-2.5 transition ${
                  isSelected
                    ? 'brutalist-shadow-sm border-[#007F83] bg-[#007F83]/15'
                    : 'border-slate-800 bg-slate-950 hover:border-[#007F83]'
                } ${!src.enabled ? 'opacity-70' : ''}`}
              >
                <div className="flex items-start justify-between gap-2">
                  {canFilterBySource ? (
                    <button
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() =>
                        onSelectSource?.(
                          isSelected ? null : { key: canonicalKey, name: src.name }
                        )
                      }
                      title={
                        isSelected
                          ? `正在查看「${src.name}」，点击恢复全部信源`
                          : `点击只看「${src.name}」的情报内容`
                      }
                      className="group min-w-0 flex-1 text-left"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`truncate text-xs font-extrabold transition ${
                            isSelected
                              ? 'text-[#007F83]'
                              : 'text-slate-100 group-hover:text-[#007F83]'
                          }`}
                        >
                          {src.name}
                        </span>
                        {isSelected && (
                          <span className="shrink-0 rounded-full border border-[#1C1F26] bg-[#007F83] px-1.5 py-0 font-mono text-[9px] font-black text-white">
                            查看中
                          </span>
                        )}
                        {src.category && (
                          <span className="shrink-0 rounded bg-slate-900 px-1.5 py-0.5 text-[9px] font-bold text-slate-400">
                            {src.category}
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-[10px] font-bold">
                        {sourceItemCounts && (
                          <span
                            className={`rounded px-1.5 py-0.5 ${
                              currentCount > 0
                                ? 'bg-[#007F83]/20 text-[#007F83]'
                                : 'bg-slate-900 text-slate-500'
                            }`}
                          >
                            {countScopeLabel} {currentCount} 条
                          </span>
                        )}
                        {sourceUnreadCounts && (sourceUnreadCounts[src.id] || 0) > 0 && (
                          <span className="rounded bg-[#FF5A26]/15 px-1.5 py-0.5 text-[#FF5A26]">
                            未读 {sourceUnreadCounts[src.id]}
                          </span>
                        )}
                        {meta.id === 'rss' &&
                          currentCount === 0 &&
                          typeof src.count === 'number' &&
                          src.count > 0 && (
                            <span className="text-slate-400">累计 {src.count}</span>
                          )}
                        <span
                          className={`rounded-full border px-1.5 py-0 font-mono text-[9px] font-bold ${badgeCls}`}
                        >
                          {src.stateLabel}
                        </span>
                      </div>
                      <p className="mt-1 line-clamp-1 text-[10px] text-slate-400">
                        {src.rule}
                      </p>
                    </button>
                  ) : (
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        {hasHttpUrl ? (
                          <a
                            href={src.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="truncate text-xs font-extrabold text-slate-100 hover:text-[#007F83]"
                          >
                            {src.name}
                          </a>
                        ) : (
                          <span className="truncate text-xs font-extrabold text-slate-100">
                            {src.name}
                          </span>
                        )}
                        {src.category && (
                          <span className="shrink-0 rounded bg-slate-900 px-1.5 py-0.5 text-[9px] font-bold text-slate-400">
                            {src.category}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 line-clamp-1 text-[10px] text-slate-400">
                        {src.rule}
                      </p>
                    </div>
                  )}

                  <div className="flex shrink-0 items-center gap-0.5">
                    {!canFilterBySource && (
                      <span
                        className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold ${badgeCls}`}
                      >
                        {src.stateLabel}
                      </span>
                    )}

                    {canFilterBySource && hasHttpUrl && (
                      <a
                        href={src.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={`打开 ${src.name} 原站`}
                        className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-900 hover:text-[#007F83]"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}

                    {meta.supportsToggle && onToggleSource && (
                      <button
                        type="button"
                        disabled={disablePause || isSourceBusy}
                        title={
                          disablePause
                            ? `至少保留 ${meta.minEnabled} 个活跃信源`
                            : src.enabled
                            ? '暂停采集'
                            : '恢复采集'
                        }
                        onClick={async () => {
                          setBusySourceId(src.id);
                          setRailError('');
                          try {
                            await onToggleSource(src.id, !src.enabled);
                          } catch (err) {
                            setRailError(
                              err instanceof Error
                                ? err.message
                                : '切换信源状态失败'
                            );
                          } finally {
                            setBusySourceId(null);
                          }
                        }}
                        className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-900 hover:text-[#007F83] disabled:opacity-35"
                      >
                        {src.enabled ? (
                          <PauseCircle className="h-3.5 w-3.5" />
                        ) : (
                          <PlayCircle className="h-3.5 w-3.5 text-[#FF5A26]" />
                        )}
                      </button>
                    )}

                    {src.removable && onDeleteSource && (
                      <button
                        type="button"
                        disabled={isSourceBusy}
                        title="移除自定义源"
                        onClick={async () => {
                          setBusySourceId(src.id);
                          setRailError('');
                          try {
                            await onDeleteSource(src.id);
                          } catch (err) {
                            setRailError(
                              err instanceof Error
                                ? err.message
                                : '移除自定义源失败'
                            );
                          } finally {
                            setBusySourceId(null);
                          }
                        }}
                        className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-900 hover:text-[#FF5A26] disabled:opacity-35"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {src.detail && (
                  <div className="mt-1">
                    <button
                      type="button"
                      aria-expanded={isDetailOpen}
                      onClick={() => toggleDetail(src.id, isErrorLike)}
                      className={`inline-flex items-center gap-0.5 text-[10px] font-bold hover:text-[#007F83] ${
                        isErrorLike ? 'text-[#FF5A26]' : 'text-slate-400'
                      }`}
                    >
                      {isDetailOpen ? (
                        <ChevronDown className="h-3 w-3" />
                      ) : (
                        <ChevronRight className="h-3 w-3" />
                      )}
                      {isErrorLike ? '未采集原因' : '采集说明'}
                      {typeof src.count === 'number'
                        ? ` · ${src.count} 条`
                        : ''}
                    </button>
                    {isDetailOpen && (
                      <p
                        className={`mt-1 break-all rounded-lg border p-2 font-mono text-[10px] leading-relaxed ${
                          isErrorLike
                            ? 'border-[#FF5A26]/40 bg-[#FF5A26]/10 text-slate-200'
                            : 'border-slate-800 bg-slate-900 text-slate-300'
                        }`}
                      >
                        {src.detail}
                      </p>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {sortedSources.length === 0 && (
            <div className="rounded-xl border border-slate-800 bg-slate-950 py-4 text-center font-mono text-[11px] font-bold text-slate-400">
              当前筛选下暂无匹配信源
            </div>
          )}

          {!sourceSearch.trim() && sortedSources.length > defaultVisibleLimit && (
            <button
              type="button"
              onClick={() => setShowAllSources((v) => !v)}
              className="w-full rounded-xl border border-dashed border-slate-800 py-1.5 text-[11px] font-bold text-[#007F83] transition hover:border-[#007F83]"
            >
              {showAllSources
                ? '收起信源列表 ▴'
                : `查看全部 ${sortedSources.length} 个信源（还有 ${sortedSources.length - visibleSources.length} 个）▾`}
            </button>
          )}
        </div>
      </section>
      )}
    </div>
  );
}
