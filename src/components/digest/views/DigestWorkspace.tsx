'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  AlertCircle,
  Check,
  CheckSquare,
  Copy,
  Download,
  Languages,
  Loader2,
  Play,
  Plus,
  RefreshCw,
} from 'lucide-react';
import type {
  ChannelResponse,
  DigestChannelId,
  GhTrendReport,
  NewsEdition,
  RssEntryItem,
  RssScope,
  StarFlowCatalog,
  StarsReport,
} from '@/lib/digest/types';
import { fetchAdminJson } from '@/lib/admin-client';
import { IS_STATIC_DEMO } from '@/lib/static-demo-mode';
import { distinctRssEntries } from '@/lib/digest/rss-entries';
import { TranslationScope, useChromeTranslator } from '@/lib/digest/useChromeTranslator';
import { ReadingToolbarControls } from '@/components/reading/ReadingControls';
import { useReadState, useSessionReadKeepAlive } from '@/lib/read-state/client';
import {
  ghTrendReadKey,
  newsReadKey,
  rssReadKey,
} from '@/lib/read-state/keys';
import { DigestSideRails } from '../DigestSideRails';
import { PickerBar } from '../PickerBar';
import type { DigestReadingBridge } from '../useDigestReading';

const DigestChannelSkeleton = () => (
  <div className="brutalist-shadow rounded-2xl border-2 border-slate-800 bg-slate-900 p-8 text-center font-mono text-xs text-slate-400">
    <Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin text-[#007F83]" />
    正在加载频道视图...
  </div>
);

const RssSourceDialog = dynamic(
  () => import('../RssSourceDialog').then((m) => m.RssSourceDialog),
  { ssr: false }
);
const RssDigestView = dynamic(
  () => import('./RssDigestView').then((m) => m.RssDigestView),
  { loading: DigestChannelSkeleton }
);
const NewsDigestView = dynamic(
  () => import('./NewsDigestView').then((m) => m.NewsDigestView),
  { loading: DigestChannelSkeleton }
);
const GhTrendDigestView = dynamic(
  () => import('./GhTrendDigestView').then((m) => m.GhTrendDigestView),
  { loading: DigestChannelSkeleton }
);
const StarsAndFlowView = dynamic(
  () => import('./StarsAndFlowView').then((m) => m.StarsAndFlowView),
  { loading: DigestChannelSkeleton }
);

interface DigestWorkspaceProps {
  channel: DigestChannelId;
  initialDay?: string | null;
  onDayChange?: (day: string | null) => void;
  initialSourceFilter?: { key: string; name?: string } | null;
  onSourceFilterChange?: (source: { key: string; name?: string } | null) => void;
  trackerEnabled?: boolean;
}

export function DigestWorkspace({
  channel,
  initialDay,
  onDayChange,
  initialSourceFilter,
  onSourceFilterChange,
  trackerEnabled = true,
}: DigestWorkspaceProps) {
  const [state, setState] = useState<ChannelResponse | null>(null);
  const [selectedDay, setSelectedDay] = useState<string | null>(
    initialDay || null
  );
  const [rssScope, setRssScope] = useState<RssScope>(initialSourceFilter?.key && !initialDay ? 'recent' : 'day');
  const [loading, setLoading] = useState(true);
  const [collecting, setCollecting] = useState(false);
  const [copiedMd, setCopiedMd] = useState(false);
  const [errorBanner, setErrorBanner] = useState('');

  // Picker state ("选择下载")
  const [pickMode, setPickMode] = useState(false);
  const [pickedKeys, setPickedKeys] = useState<Set<string>>(new Set());
  const [visibleKeys, setVisibleKeys] = useState<string[]>([]);
  const [downloadingPicks, setDownloadingPicks] = useState(false);

  // Add RSS modal & WeChat Full-Text Bridge modal
  const [rssDialogOpen, setRssDialogOpen] = useState(false);

  // Generation counter + AbortController to eliminate stale channel response races
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const requestSeqRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);

  const translator = useChromeTranslator();
  const exportsVisibleItems = channel === 'rss' || channel === 'stars';

  // Unified cross-browser reading state for 01 Frontier channels
  const {
    preferences: readPrefs,
    persisted: readStatePersisted,
    retentionDays: readStateRetentionDays,
    isRead: isDigestItemRead,
    markRead: markDigestItemsRead,
    updatePreferences: updateReadPrefs,
  } = useReadState();
  const [visibleUnreadKeys, setVisibleUnreadKeys] = useState<string[]>([]);
  const digestReadingScopeKey = `${channel}|${state?.day || selectedDay || ''}|${rssScope}|${initialSourceFilter?.key || ''}`;
  const {
    sessionReadKeys,
    sessionReadCount,
    pinReadKeys,
    unpinReadKeys,
    clearSessionPins,
  } = useSessionReadKeepAlive(digestReadingScopeKey, readPrefs.onlyUnread);

  const readingBridge = useMemo<DigestReadingBridge>(
    () => ({
      sessionReadKeys,
      pinReadKeys,
      unpinReadKeys,
      onSyncVisibleUnreadKeys: setVisibleUnreadKeys,
    }),
    [sessionReadKeys, pinReadKeys, unpinReadKeys]
  );

  const handleMarkVisibleDigestRead = useCallback(() => {
    if (visibleUnreadKeys.length === 0) return;
    markDigestItemsRead(visibleUnreadKeys);
    clearSessionPins();
  }, [visibleUnreadKeys, markDigestItemsRead, clearSessionPins]);

  const loadChannel = useCallback(
    async (day?: string | null, silent = false) => {
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;
      const seq = ++requestSeqRef.current;

      if (!silent) setLoading(true);
      try {
        const params = new URLSearchParams();
        if (day) params.set('day', day);
        if (channel === 'rss') params.set('view', rssScope);
        const res = await fetch(`/api/digest/channel/${channel}?${params}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        const json = (await res.json()) as ChannelResponse & { error?: string };
        if (controller.signal.aborted || seq !== requestSeqRef.current) {
          return;
        }
        if (!res.ok || json.error) {
          throw new Error(json.error || '加载频道失败');
        }
        setState(json);
        setErrorBanner('');
      } catch (err) {
        if (controller.signal.aborted || seq !== requestSeqRef.current) {
          return;
        }
        if (err instanceof Error && err.name === 'AbortError') {
          return;
        }
        setErrorBanner(err instanceof Error ? err.message : '加载频道失败');
      } finally {
        if (!silent && seq === requestSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [channel, rssScope]
  );

  // Sync external initialDay prop into local selectedDay
  useEffect(() => {
    setSelectedDay(initialDay || null);
    if (initialDay) setRssScope('day');
  }, [initialDay]);

  // Compute exact per-source item counts & unread counts for the currently loaded report/scope
  // so the right-rail source roster always displays counts matching what clicking reveals.
  const { sourceItemCounts, sourceUnreadCounts, totalItemCount } = useMemo(() => {
    if (!state || state.channel !== channel || !state.report) {
      return {
        sourceItemCounts: undefined as Record<string, number> | undefined,
        sourceUnreadCounts: undefined as Record<string, number> | undefined,
        totalItemCount: undefined as number | undefined,
      };
    }
    const counts: Record<string, number> = {};
    const unreads: Record<string, number> = {};
    switch (channel) {
      case 'rss': {
        const items = distinctRssEntries(
          ((state.report as { items?: RssEntryItem[] })?.items) || []
        );
        for (const it of items) {
          const k = String(it.source_id);
          counts[k] = (counts[k] || 0) + 1;
          if (!isDigestItemRead(rssReadKey(it))) {
            unreads[k] = (unreads[k] || 0) + 1;
          }
        }
        return { sourceItemCounts: counts, sourceUnreadCounts: unreads, totalItemCount: items.length };
      }
      case 'news': {
        const items = (state.report as NewsEdition)?.items || [];
        for (const it of items) {
          counts[it.source] = (counts[it.source] || 0) + 1;
          if (!isDigestItemRead(newsReadKey(it))) {
            unreads[it.source] = (unreads[it.source] || 0) + 1;
          }
        }
        return { sourceItemCounts: counts, sourceUnreadCounts: unreads, totalItemCount: items.length };
      }
      case 'ghtrend': {
        const rep = state.report as GhTrendReport;
        const tsRows = rep.trendshift || [];
        const ghRows = rep.github || [];
        counts.trendshift = tsRows.length;
        counts.github = ghRows.length;
        unreads.trendshift = tsRows.filter((r) => !isDigestItemRead(ghTrendReadKey(r))).length;
        unreads.github = ghRows.filter((r) => !isDigestItemRead(ghTrendReadKey(r))).length;
        const uniq = new Set(
          [...tsRows, ...ghRows].map((r) => r.name.toLowerCase())
        );
        return { sourceItemCounts: counts, sourceUnreadCounts: unreads, totalItemCount: uniq.size };
      }
      default:
        return { sourceItemCounts: undefined, sourceUnreadCounts: undefined, totalItemCount: undefined };
    }
  }, [state, channel, isDigestItemRead]);

  const handleSelectSource = useCallback(
    (next: { key: string; name?: string } | null) => {
      onSourceFilterChange?.(next);
      // In RSS single-day mode without a locked archive date, auto-expand to 14-day view
      // if the clicked source has 0 entries on today's single day while recent entries exist.
      if (
        channel === 'rss' &&
        next?.key &&
        !selectedDay &&
        rssScope === 'day' &&
        Number(state?.extras?.recentCount || 0) > 0
      ) {
        const matched = state?.sources?.find(
          (src) =>
            src.rssKey === next.key ||
            src.directorySourceId === next.key ||
            src.id === next.key
        );
        const dayHits = matched ? (sourceItemCounts?.[matched.id] || 0) : 0;
        if (dayHits === 0) {
          setRssScope('recent');
        }
      }
    },
    [channel, onSourceFilterChange, rssScope, selectedDay, sourceItemCounts, state?.extras?.recentCount, state?.sources]
  );

  // Single authoritative fetch effect when channel or selectedDay changes
  useEffect(() => {
    setPickMode(false);
    setPickedKeys(new Set());
    setVisibleKeys([]);
    setState((prev) => (prev && prev.channel === channel ? prev : null));
    void loadChannel(selectedDay, false);

    return () => {
      abortControllerRef.current?.abort();
    };
  }, [channel, selectedDay, loadChannel]);

  // Exit multi-select pickMode cleanly on Escape
  useEffect(() => {
    if (!pickMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPickMode(false);
        setPickedKeys(new Set());
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pickMode]);

  // Visibility-aware non-overlapping status poll while channel is actively running
  useEffect(() => {
    if (!state?.running) return;
    const controller = new AbortController();
    let inFlight = false;
    const checkStatus = () => {
      if (inFlight || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) {
        return;
      }
      inFlight = true;
      void fetch(`/api/digest/channel/${channel}?view=status`, {
        cache: 'no-store',
        signal: controller.signal,
      })
        .then(async (res) => {
          if (!res.ok || controller.signal.aborted) return;
          const { running } = (await res.json()) as { running: boolean };
          if (!running && !controller.signal.aborted) {
            clearInterval(id);
            await loadChannel(selectedDay, true);
          }
        })
        .catch(() => {})
        .finally(() => {
          inFlight = false;
        });
    };
    const id = setInterval(checkStatus, 2500);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') checkStatus();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      controller.abort();
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [state?.running, channel, selectedDay, loadChannel]);

  const handleSelectDay = useCallback(
    (day: string) => {
      setPickedKeys(new Set());
      setSelectedDay(day);
      setRssScope('day');
      onDayChange?.(day);
    },
    [onDayChange]
  );

  const postAction = useCallback(
    async (
      payload: Record<string, unknown>,
      options?: { includeSelectedDay?: boolean }
    ) => {
      const bodyPayload =
        options?.includeSelectedDay && selectedDay
          ? { ...payload, day: selectedDay }
          : payload;
      const view = channel === 'rss' ? `?view=${rssScope}` : '';
      const res = await fetchAdminJson(`/api/digest/channel/${channel}${view}`, bodyPayload);
      const json = (await res.json()) as {
        ok?: boolean;
        state?: ChannelResponse;
        error?: string;
      };
      if (!res.ok || json.error) {
        throw new Error(json.error || '执行操作失败');
      }
      if (mounted.current && json.state && json.state.channel === channel) {
        // Bump generation seq so any older GET response in flight won't overwrite fresh POST state
        requestSeqRef.current += 1;
        abortControllerRef.current?.abort();
        setState(json.state);
        setLoading(false);
      }
    },
    [channel, selectedDay, rssScope]
  );

  const handleCollect = async () => {
    setCollecting(true);
    setErrorBanner('');
    // Manual collection ALWAYS targets today's latest edition — never pass an archive day!
    setSelectedDay(null);
    onDayChange?.(null);
    try {
      await postAction({ action: 'collect' }, { includeSelectedDay: false });
      if (mounted.current) await loadChannel(null, true);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : '采集失败');
    } finally {
      setCollecting(false);
    }
  };

  const requestMarkdown = async (keys: string[]) => {
    const res = await fetch(`/api/digest/export/${channel}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        day: state?.day,
        ...(channel === 'rss' ? { scope: rssScope, entryIds: keys.map(Number) } : { picks: keys }),
        format: 'json',
      }),
    });
    const json = (await res.json()) as { filename?: string; markdown?: string; error?: string };
    if (!res.ok || typeof json.markdown !== 'string') throw new Error(json.error || '导出失败');
    return { filename: json.filename, markdown: json.markdown };
  };

  const handleCopyMarkdown = async () => {
    try {
      const md = exportsVisibleItems ? (await requestMarkdown(visibleKeys)).markdown : state?.markdown;
      if (!md) return;
      await navigator.clipboard.writeText(md);
      setCopiedMd(true);
      setTimeout(() => setCopiedMd(false), 1800);
    } catch {
      setErrorBanner('无法写入剪贴板，请使用「导出 .md」下载文件');
    }
  };

  const handleDownload = async (keys: string[]) => {
    if (keys.length === 0) return;
    setDownloadingPicks(true);
    setErrorBanner('');
    try {
      const { filename, markdown } = await requestMarkdown(keys);
      const blob = new Blob([markdown], {
        type: 'text/markdown;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || `${channel}-picked.md`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : '导出失败');
    } finally {
      setDownloadingPicks(false);
    }
  };

  const togglePick = useCallback((key: string) => {
    setPickedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  if ((loading && !state) || (state && state.channel !== channel)) {
    return (
      <div className="brutalist-shadow rounded-2xl border-2 border-slate-800 bg-slate-900 p-10 text-center">
        <Loader2 className="mx-auto mb-2 h-6 w-6 animate-spin text-[#007F83]" />
        <p className="text-xs font-bold text-slate-300">正在加载频道数据...</p>
      </div>
    );
  }

  if (!state) {
    return (
      <div className="brutalist-shadow rounded-2xl border-2 border-[#FF5A26] bg-slate-900 p-6 text-center text-xs font-bold text-[#FF5A26]">
        {errorBanner || '频道加载失败'}
      </div>
    );
  }

  const meta = state.meta;
  const isBusy = collecting || state.running;
  const loadedRssScope = state.extras?.rssScope === 'recent' ? 'recent' : 'day';
  const changingRange = loading || (selectedDay !== null && state.day !== selectedDay) ||
    (channel === 'rss' && loadedRssScope !== rssScope);
  const dynamicAbout = (() => {
    if (channel === 'rss' && Array.isArray(state.sources) && state.sources.length > 0) {
      const total = state.sources.length;
      const enabledCount = state.sources.filter((s) => s.state !== 'paused').length;
      return meta.about.replace(/^\d+\s*([个路席])/, (_, unit: string) =>
        enabledCount === total
          ? `${total} ${unit}`
          : `启用 ${enabledCount}/${total} ${unit}`
      );
    }
    return meta.about;
  })();

  return (
    <TranslationScope value={translator}>
    <div className="space-y-4 pb-16">
      {/* Unified Channel Toolbar (.no-translate protects chrome controls) */}
      <div className="no-translate brutalist-shadow rounded-2xl border-2 border-slate-800 bg-slate-900 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-black text-slate-100">{meta.name}</h2>
              {channel !== 'stars' && (
                <span className="rounded-full border-2 border-[#1C1F26] bg-[#FFB800] px-2.5 py-0.5 font-mono text-[10px] font-black text-[#1C1F26]">
                  期次 {state.day}
                </span>
              )}
              {isBusy && (
                <span className="inline-flex items-center gap-1 rounded-full border border-[#007F83] bg-[#007F83]/15 px-2.5 py-0.5 font-mono text-[10px] font-bold text-[#007F83]">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  实时采集中...
                </span>
              )}
            </div>
            <p className="mt-1 text-xs font-medium text-slate-300">{dynamicAbout}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Dual-Engine Translator Pill (Chrome Local AI + Server Batch Fallback) */}
            <button
              type="button"
              onClick={() => void translator.toggle()}
              title={
                translator.busy
                  ? '正在翻译英文标题与摘要，点击可立即取消并恢复原文'
                  : translator.errorMsg
                  ? translator.errorMsg
                  : '标题保留英文并在下面加上中文；摘要和正文改为中文。来源名、日期和标签不翻译，导出的 Markdown 仍是原文。'
              }
              className={`inline-flex items-center gap-1.5 rounded-full border-2 px-3 py-1.5 text-xs font-extrabold transition ${
                translator.enabled || translator.busy
                  ? 'border-[#1C1F26] bg-[#E1F3F0] text-[#1C1F26]'
                  : translator.errorMsg
                  ? 'border-[#FF5A26] bg-slate-950 text-[#FF5A26]'
                  : 'border-slate-800 bg-slate-950 text-slate-200 hover:border-[#007F83]'
              }`}
            >
              <Languages className="h-3.5 w-3.5 text-[#007F83]" />
              {translator.status === 'downloading'
                ? `下载语言包 ${translator.progress}%`
                : translator.busy
                ? '翻译中 (点此取消)...'
                : translator.enabled
                ? '译文：已开启'
                : '译文：原文'}
            </button>

            {channel === 'rss' && !IS_STATIC_DEMO && (
              <button
                type="button"
                onClick={() => setRssDialogOpen(true)}
                className="te-keycap inline-flex items-center gap-1 rounded-full border-2 border-[#1C1F26] bg-[#FFB800] px-3 py-1.5 text-xs font-extrabold text-[#1C1F26] transition hover:bg-[#FF5A26] hover:text-white"
              >
                <Plus className="h-3.5 w-3.5" />
                添加订阅
              </button>
            )}

            <button
              type="button"
              disabled={changingRange || (exportsVisibleItems && visibleKeys.length === 0 && !pickMode)}
              onClick={() => {
                setPickMode((v) => !v);
                if (pickMode) setPickedKeys(new Set());
              }}
              className={`inline-flex items-center gap-1 rounded-full border-2 px-3 py-1.5 text-xs font-extrabold transition ${
                pickMode
                  ? 'border-[#1C1F26] bg-[#FF5A26] text-white'
                  : 'border-slate-800 bg-slate-950 text-slate-200 hover:border-[#007F83]'
              }`}
            >
              <CheckSquare className="h-3.5 w-3.5" />
              {pickMode ? '取消选择' : '选择下载'}
            </button>

            {(exportsVisibleItems ? visibleKeys.length > 0 : state.markdown) && (
              <>
                <button
                  type="button"
                  disabled={changingRange}
                  onClick={() => void handleCopyMarkdown()}
                  className="inline-flex items-center gap-1 rounded-full border-2 border-slate-800 bg-slate-950 px-3 py-1.5 text-xs font-bold text-slate-200 transition hover:border-[#007F83] hover:text-[#007F83]"
                >
                  {copiedMd ? (
                    <Check className="h-3.5 w-3.5 text-[#007F83]" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copiedMd ? '已复制 MD' : '复制 Markdown'}
                </button>
                {exportsVisibleItems || IS_STATIC_DEMO ? (
                  <button
                    type="button"
                    disabled={changingRange || downloadingPicks}
                    onClick={() =>
                      void (exportsVisibleItems
                        ? handleDownload(visibleKeys)
                        : (() => {
                            if (!state.markdown) return;
                            const blob = new Blob([state.markdown], {
                              type: 'text/markdown;charset=utf-8',
                            });
                            const url = URL.createObjectURL(blob);
                            const a = document.createElement('a');
                            a.href = url;
                            a.download = `${channel}-digest-${state.day}.md`;
                            document.body.appendChild(a);
                            a.click();
                            a.remove();
                            URL.revokeObjectURL(url);
                          })())
                    }
                    className="inline-flex items-center gap-1 rounded-full border-2 border-slate-800 bg-slate-950 px-3 py-1.5 text-xs font-bold text-slate-200 transition hover:border-[#007F83] disabled:opacity-45"
                  >
                    <Download className="h-3.5 w-3.5" />
                    导出 .md
                  </button>
                ) : !changingRange && (
                  <a
                    href={`/api/digest/export/${channel}?day=${encodeURIComponent(state.day)}`}
                    download
                    className="inline-flex items-center gap-1 rounded-full border-2 border-slate-800 bg-slate-950 px-3 py-1.5 text-xs font-bold text-slate-200 transition hover:border-[#007F83] hover:text-[#007F83]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    导出 .md
                  </a>
                )}
              </>
            )}

            {!IS_STATIC_DEMO && (
              <>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleCollect()}
                  className="te-keycap inline-flex items-center gap-1.5 rounded-full border-2 border-[#1C1F26] bg-[#007F83] px-3.5 py-1.5 text-xs font-extrabold text-white transition hover:bg-[#FF5A26] disabled:opacity-45"
                >
                  {isBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Play className="h-3.5 w-3.5" />
                  )}
                  {meta.actionLabel}
                </button>

                <button
                  type="button"
                  onClick={() => void loadChannel(selectedDay, false)}
                  title="重新读取本页缓存"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full border-2 border-slate-800 bg-slate-950 text-slate-300 hover:border-[#007F83]"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </button>
              </>
            )}
          </div>
        </div>

        {channel !== 'stars' && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-3">
            <span className="font-mono text-[11px] font-bold text-slate-400">
              阅读进度：{visibleUnreadKeys.length > 0 ? `当前筛选剩余 ${visibleUnreadKeys.length} 条未读` : '当前筛选已全部读完'}
            </span>
            <ReadingToolbarControls
              unreadCount={visibleUnreadKeys.length}
              sessionReadCount={sessionReadCount}
              preferences={readPrefs}
              persisted={readStatePersisted}
              retentionDays={readStateRetentionDays}
              markAllLabel="本页标为已读"
              onUpdatePreferences={updateReadPrefs}
              onMarkAllRead={handleMarkVisibleDigestRead}
              onClearSessionPins={clearSessionPins}
            />
          </div>
        )}

        {(state.notice || state.problem || errorBanner || translator.errorMsg) && (
          <div className="mt-3 space-y-1.5">
            {state.notice && (
              <div className="rounded-xl border border-[#1C1F26]/25 bg-[#E1F3F0] px-3 py-2 text-xs font-bold text-[#1C1F26]">
                {state.notice}
              </div>
            )}
            {(state.problem || errorBanner || translator.errorMsg) && (
              <div className="flex items-start gap-2 rounded-xl border-2 border-[#FF5A26] bg-[#FF5A26]/10 px-3 py-2 text-xs font-bold text-[#FF5A26]">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{errorBanner || state.problem || translator.errorMsg}</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Main Content + Side Rails */}
      <div className={channel === 'stars' ? '' : 'grid grid-cols-1 gap-4 xl:grid-cols-12'}>
        <div className={channel === 'stars' ? 'min-w-0' : 'min-w-0 xl:col-span-8'} aria-busy={changingRange}>
          {channel === 'rss' && (
            <RssDigestView
              report={state.report as { day: string; items: RssEntryItem[] } | null}
              scope={loadedRssScope}
              dayCount={Number(state.extras?.dayCount || 0)}
              recentCount={Number(state.extras?.recentCount || 0)}
              onScopeChange={setRssScope}
              sources={state.sources}
              sourceFilter={initialSourceFilter}
              onSourceFilterChange={handleSelectSource}
              pickMode={pickMode}
              pickedKeys={pickedKeys}
              onTogglePick={togglePick}
              onSyncVisibleKeys={setVisibleKeys}
              reading={readingBridge}
              onSaveEntryFullText={
                IS_STATIC_DEMO
                  ? undefined
                  : async ({ day: entryDay, entryId, content, format }) => {
                      setErrorBanner('');
                      await postAction(
                        { action: 'save_entry_body', entryDay, entryId, content, format },
                        { includeSelectedDay: true }
                      );
                    }
              }
            />
          )}
          {channel === 'news' && (
            <NewsDigestView
              report={state.report as NewsEdition | null}
              sourceTotal={state.sources?.length}
              sourceFilter={initialSourceFilter}
              onSourceFilterChange={handleSelectSource}
              pickMode={pickMode}
              pickedKeys={pickedKeys}
              onTogglePick={togglePick}
              onSyncVisibleKeys={setVisibleKeys}
              reading={readingBridge}
            />
          )}
          {channel === 'ghtrend' && (
            <GhTrendDigestView
              report={state.report as GhTrendReport | null}
              notice={state.notice}
              sourceFilter={initialSourceFilter}
              onSourceFilterChange={handleSelectSource}
              pickMode={pickMode}
              pickedKeys={pickedKeys}
              onTogglePick={togglePick}
              onSyncVisibleKeys={setVisibleKeys}
              reading={readingBridge}
            />
          )}
          {channel === 'stars' && (
            <StarsAndFlowView
              report={state.report as StarsReport | null}
              extras={
                state.extras as {
                  groups?: { name: string; items: never[] }[];
                  updatedAtByRepo?: Record<string, string>;
                  catalog?: StarFlowCatalog;
                }
              }
              pickMode={pickMode}
              pickedKeys={pickedKeys}
              onTogglePick={togglePick}
              onSyncVisibleKeys={setVisibleKeys}
              onAddRepo={
                IS_STATIC_DEMO
                  ? undefined
                  : async (payload) => {
                      setErrorBanner('');
                      await postAction({ action: 'add_repo', ...payload });
                    }
              }
              onRemoveRepo={
                IS_STATIC_DEMO
                  ? undefined
                  : async (repo) => {
                      setErrorBanner('');
                      await postAction({ action: 'remove_repo', repo });
                    }
              }
            />
          )}
        </div>

        {channel !== 'stars' && (
          <aside className="no-translate xl:col-span-4 xl:sticky xl:top-24 xl:max-h-[calc(100vh-7rem)] xl:self-start xl:overflow-y-auto xl:pr-1">
            <DigestSideRails
              meta={meta}
              activeDay={state.day}
              todayDay={state.today}
              dates={state.dates}
              sources={state.sources}
              onSelectDay={handleSelectDay}
              selectedSourceKey={initialSourceFilter?.key || null}
              onSelectSource={handleSelectSource}
              sourceItemCounts={sourceItemCounts}
              sourceUnreadCounts={sourceUnreadCounts}
              totalItemCount={totalItemCount}
              countScopeLabel={channel === 'rss' && loadedRssScope === 'recent' ? '近14日' : '本期'}
              onToggleSource={
                IS_STATIC_DEMO
                  ? undefined
                  : async (sourceId, enabled) => {
                      setErrorBanner('');
                      try {
                        await postAction(
                          { action: 'toggle_source', sourceId, enabled },
                          { includeSelectedDay: true }
                        );
                      } catch (err) {
                        const msg =
                          err instanceof Error ? err.message : '切换信源状态失败';
                        setErrorBanner(msg);
                        throw err;
                      }
                    }
              }
              onDeleteSource={
                IS_STATIC_DEMO
                  ? undefined
                  : async (sourceId) => {
                      setErrorBanner('');
                      try {
                        await postAction(
                          { action: 'delete_source', sourceId },
                          { includeSelectedDay: true }
                        );
                      } catch (err) {
                        const msg =
                          err instanceof Error ? err.message : '删除自定义订阅源失败';
                        setErrorBanner(msg);
                        throw err;
                      }
                    }
              }
            />
          </aside>
        )}
      </div>

      {/* Picker Sticky Dock (Union selection across filtered categories) */}
      <PickerBar
        active={pickMode && !changingRange}
        selectedCount={pickedKeys.size}
        totalVisibleCount={visibleKeys.length}
        downloading={downloadingPicks}
        onSelectAll={() =>
          setPickedKeys((prev) => new Set([...prev, ...visibleKeys]))
        }
        onClear={() => setPickedKeys(new Set())}
        onDownloadSelected={() => void handleDownload([...pickedKeys])}
        onExit={() => {
          setPickMode(false);
          setPickedKeys(new Set());
        }}
      />

      {/* Custom RSS Add Modal */}
      {channel === 'rss' && rssDialogOpen && (
        <RssSourceDialog
          open={rssDialogOpen}
          onClose={() => setRssDialogOpen(false)}
          onSubmit={(payload) =>
            postAction(
              { action: 'add_source', ...payload },
              { includeSelectedDay: true }
            )
          }
        />
      )}
    </div>
    </TranslationScope>
  );
}
