'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Award,
  ChevronDown,
  ChevronRight,
  Compass,
  Database,
  FileCode2,
  Loader2,
  PauseCircle,
  Play,
  PlayCircle,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import {
  ACADEMIC_LENS_OPTIONS,
  findDigestSource,
  getEquivalentSourceIds,
  matchesSourceAcademicLens,
} from '@/lib/academic-taxonomy';
import { fetchAdminJson } from '@/lib/admin-client';
import { IS_STATIC_DEMO } from '@/lib/static-demo-mode';
import {
  MATRIX_LAYER_OPTIONS,
  PLATFORM_META,
  SIGNAL_META,
} from '@/lib/constants';
import {
  buildAllUnifiedSources,
  CHANNELS_META,
  CHANNEL_ORDER,
} from '@/lib/digest/data/sources-catalog';
import type { DigestChannelId, UnifiedSourceItem } from '@/lib/digest/types';
import type {
  AcademicLensFilter,
  MatrixLayer,
  SourcePlatform,
} from '@/lib/types';
import { RssSourceDialog } from '@/components/digest/RssSourceDialog';

interface DigestSourcesPanelProps {
  selectedLayer?: MatrixLayer | 'all';
  selectedPlatforms?: SourcePlatform[];
  onOpenDigestChannel?: (channel: DigestChannelId, source?: UnifiedSourceItem) => void;
  onSourcesLoaded?: (sources: UnifiedSourceItem[]) => void;
}

type MatrixChannelTab = 'all' | DigestChannelId | 'core';

const AMBER_BADGE_CLS =
  'border-[#FFB800] bg-[#FFB800]/25 text-[#1C1F26] dark:border-[#FFD147] dark:bg-[#FFD147]/20 dark:text-[#FFD147]';

const STATUS_CLS: Record<string, string> = {
  ok: 'border-[#007F83] bg-[#007F83]/15 text-[#007F83]',
  updates: 'border-[#007F83] bg-[#007F83]/15 text-[#007F83]',
  baseline: AMBER_BADGE_CLS,
  unchanged: 'border-slate-700 bg-slate-950 text-slate-300',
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

function isHttpUrl(url: string | undefined | null): url is string {
  return typeof url === 'string' && /^https?:\/\//i.test(url.trim());
}

export function DigestSourcesPanel({
  selectedLayer = 'all',
  selectedPlatforms = [],
  onOpenDigestChannel,
  onSourcesLoaded,
}: DigestSourcesPanelProps) {
  const [sources, setSources] = useState<UnifiedSourceItem[]>(() =>
    buildAllUnifiedSources()
  );
  const [supabaseConfigured, setSupabaseConfigured] = useState(false);
  const [loading, setLoading] = useState(true);
  const [channelTab, setChannelTab] = useState<MatrixChannelTab>('all');
  const [academicLens, setAcademicLens] = useState<AcademicLensFilter>('all');
  const [dedupeMirrors, setDedupeMirrors] = useState(true);
  const [search, setSearch] = useState('');
  const [expandedDetails, setExpandedDetails] = useState<Set<string>>(new Set());
  const [rssModalOpen, setRssModalOpen] = useState(false);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const loadUnifiedSources = useCallback(async () => {
    setLoading(true);
    try {
      const srcRes = await fetch('/api/digest/sources', { cache: 'no-store' });
      const srcJson = (await srcRes.json()) as {
        sources?: UnifiedSourceItem[];
        supabaseConfigured?: boolean;
        error?: string;
      };
      if (!srcRes.ok || srcJson.error) {
        throw new Error(srcJson.error || '加载信源矩阵失败');
      }
      if (srcJson.sources) {
        setSources(srcJson.sources);
        onSourcesLoaded?.(srcJson.sources);
      }
      setSupabaseConfigured(Boolean(srcJson.supabaseConfigured));
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载信源失败');
    } finally {
      setLoading(false);
    }
  }, [onSourcesLoaded]);

  const handleSyncSupabase = useCallback(async () => {
    setActionBusy('sync:supabase');
    setError('');
    setNotice('');
    try {
      const res = await fetchAdminJson('/api/digest/sources', {
        action: 'sync',
      });
      const json = (await res.json()) as {
        ok?: boolean;
        sources?: UnifiedSourceItem[];
        supabaseConfigured?: boolean;
        syncOutcome?: { synced: boolean; count: number; error?: string };
        synced?: boolean;
        count?: number;
        error?: string;
      };
      if (!res.ok || (json.error && !json.syncOutcome)) {
        throw new Error(json.error || '同步至 Supabase 失败');
      }
      if (json.sources) {
        setSources(json.sources);
        onSourcesLoaded?.(json.sources);
      }
      if (typeof json.supabaseConfigured === 'boolean') {
        setSupabaseConfigured(json.supabaseConfigured);
      }
      const outcome =
        json.syncOutcome ??
        (typeof json.synced === 'boolean'
          ? {
              synced: json.synced,
              count: json.count ?? 0,
              error: json.error,
            }
          : undefined);
      if (outcome) {
        setNotice(
          outcome.synced
            ? `已同步 ${outcome.count} 个信源至 Supabase sources_directory。`
            : `Supabase 同步提示: ${outcome.error || '未生效'}`
        );
      } else {
        setNotice('已同步信源目录至 Supabase sources_directory。');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '同步至 Supabase 失败');
    } finally {
      setActionBusy(null);
    }
  }, [onSourcesLoaded]);

  useEffect(() => {
    void loadUnifiedSources();
  }, [loadUnifiedSources]);

  const mirroredCoreIds = useMemo(() => {
    const liveDigestById = new Map(
      sources
        .filter((s) => s.origin === 'digesthub')
        .map((s) => [s.source_id, s])
    );
    const set = new Set<string>();
    for (const s of sources) {
      if (s.origin !== 'embodiedfree') continue;
      // A live feed can replace a directory card only on the same platform.
      const eq = getEquivalentSourceIds(s.source_id);
      for (const aliasId of eq) {
        const liveMatch = aliasId !== s.source_id ? liveDigestById.get(aliasId) : undefined;
        if (liveMatch && liveMatch.platform === s.platform) {
          set.add(s.source_id);
          break;
        }
      }
    }
    return set;
  }, [sources]);

  const counts = useMemo(() => {
    const c: Record<string, number> = {
      all: dedupeMirrors ? sources.length - mirroredCoreIds.size : sources.length,
      core: 0,
    };
    for (const ch of CHANNEL_ORDER) c[ch] = 0;
    for (const s of sources) {
      if (s.origin === 'embodiedfree') c.core++;
      else if (s.channel) c[s.channel] = (c[s.channel] || 0) + 1;
    }
    return c;
  }, [sources, dedupeMirrors, mirroredCoreIds]);

  const sourcePool = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sources.filter((s) => {
      if (
        channelTab === 'all' &&
        dedupeMirrors &&
        mirroredCoreIds.has(s.source_id)
      ) {
        return false;
      }
      if (selectedLayer !== 'all' && s.layer_type !== selectedLayer) return false;
      if (
        selectedPlatforms.length > 0 &&
        !selectedPlatforms.includes(s.platform)
      ) {
        return false;
      }
      if (channelTab === 'core' && s.origin !== 'embodiedfree') return false;
      if (
        channelTab !== 'all' &&
        channelTab !== 'core' &&
        s.channel !== channelTab
      ) {
        return false;
      }
      if (q) {
        const hay = `${s.name} ${s.brief_intro} ${s.url} ${s.category || ''} ${s.venue_tag || ''} ${s.tags.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    sources,
    selectedLayer,
    selectedPlatforms,
    channelTab,
    dedupeMirrors,
    mirroredCoreIds,
    search,
  ]);

  const lensCounts = useMemo(() => Object.fromEntries(
    ACADEMIC_LENS_OPTIONS.map(({ value }) => [
      value, sourcePool.filter((source) => matchesSourceAcademicLens(source, value)).length,
    ])
  ), [sourcePool]);
  const filtered = useMemo(
    () => sourcePool.filter((source) => matchesSourceAcademicLens(source, academicLens)),
    [sourcePool, academicLens]
  );

  const runChannelAction = async (
    channel: DigestChannelId,
    payload: Record<string, unknown>,
    busyKey: string
  ) => {
    setActionBusy(busyKey);
    setError('');
    setNotice('');
    try {
      const res = await fetchAdminJson(`/api/digest/channel/${channel}`, payload);
      const json = (await res.json()) as { error?: string };
      if (!res.ok || json.error) {
        throw new Error(json.error || '操作失败');
      }
      await loadUnifiedSources();
      if (payload.action === 'collect') {
        setNotice(`已触发 ${CHANNELS_META[channel].name} 检查与采集。`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '操作失败';
      setError(msg);
      throw err;
    } finally {
      setActionBusy(null);
    }
  };

  const toggleDetail = (id: string) => {
    setExpandedDetails((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectedDigestMeta =
    channelTab !== 'all' &&
    channelTab !== 'core'
      ? CHANNELS_META[channelTab]
      : null;

  const linkedDigestSourceMap = useMemo(() => {
    const map = new Map<string, UnifiedSourceItem | undefined>();
    for (const s of sources) {
      if (s.origin === 'embodiedfree') {
        map.set(s.source_id, findDigestSource(sources, s.source_id));
      }
    }
    return map;
  }, [sources]);

  return (
    <div className="space-y-4">
      {/* Header Banner */}
      <div className="brutalist-shadow rounded-2xl border-2 border-slate-800 bg-slate-900 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="rounded-full border-2 border-[#1C1F26] bg-[#FFB800] p-1.5 text-[#1C1F26]">
              <Compass className="h-4 w-4" />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-sm font-black text-slate-100">
                  全网融合信源矩阵（匹配 {filtered.length} / {sourcePool.length} 项
                  {channelTab === 'all' && dedupeMirrors && mirroredCoreIds.size > 0
                    ? ` · 含 ${sources.length} 总席位`
                    : ''}）
                </h1>
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold ${
                    IS_STATIC_DEMO || supabaseConfigured
                      ? 'border-[#007F83] bg-[#007F83]/15 text-[#007F83]'
                      : 'border-slate-700 bg-slate-950 text-slate-300'
                  }`}
                >
                  <Database className="h-3 w-3" />
                  {IS_STATIC_DEMO
                    ? '在线交互展示快照'
                    : supabaseConfigured
                    ? 'Supabase Sync Ready'
                    : 'Local Mode (data/)'}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-slate-300">
                全量覆盖机器人顶刊 (Science Robotics / T-RO / IJRR / RA-L)、具身顶会 (RSS / CoRL / ICRA / IROS / Humanoids)、权威综述 (Annual Review / FnT) 与 4 路具身自动采集引擎
              </p>
            </div>
          </div>

          {!IS_STATIC_DEMO && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setRssModalOpen(true)}
                className="te-keycap inline-flex items-center gap-1 rounded-full border-2 border-[#1C1F26] bg-[#FFB800] px-3 py-1.5 text-xs font-extrabold text-[#1C1F26] transition hover:bg-[#FF5A26] hover:text-white"
              >
                <Plus className="h-3.5 w-3.5" />
                添加 RSS 订阅
              </button>

              {supabaseConfigured && (
                <button
                  type="button"
                  disabled={actionBusy === 'sync:supabase'}
                  onClick={() => void handleSyncSupabase()}
                  className="inline-flex items-center gap-1 rounded-full border-2 border-[#007F83] bg-[#007F83]/15 px-3 py-1.5 text-xs font-extrabold text-[#007F83] transition hover:bg-[#007F83] hover:text-white disabled:opacity-50"
                >
                  {actionBusy === 'sync:supabase' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Database className="h-3.5 w-3.5" />
                  )}
                  同步至 Supabase
                </button>
              )}

              <button
                type="button"
                onClick={() => void loadUnifiedSources()}
                title="刷新信源状态"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full border-2 border-slate-800 bg-slate-950 text-slate-200 hover:border-[#007F83]"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          )}
        </div>

        {/* Channel Filter Tabs */}
        <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t-2 border-slate-800 pt-3">
          <button
            type="button"
            onClick={() => setChannelTab('all')}
            className={`rounded-full border-2 px-3 py-1 text-xs font-extrabold transition ${
              channelTab === 'all'
                ? 'border-[#1C1F26] bg-[#007F83] text-white'
                : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-[#007F83]'
            }`}
          >
            全部 ({counts.all})
          </button>

          {CHANNEL_ORDER.map((ch) => (
            <button
              key={ch}
              type="button"
              onClick={() => setChannelTab(ch)}
              className={`rounded-full border-2 px-3 py-1 text-xs font-extrabold transition ${
                channelTab === ch
                  ? 'border-[#1C1F26] bg-[#007F83] text-white'
                  : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-[#007F83]'
              }`}
            >
              {CHANNELS_META[ch].shortName} ({counts[ch] || 0})
            </button>
          ))}

          <button
            type="button"
            onClick={() => setChannelTab('core')}
            className={`rounded-full border-2 px-3 py-1 text-xs font-extrabold transition ${
              channelTab === 'core'
                ? 'border-[#1C1F26] bg-[#FF5A26] text-white'
                : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-[#FF5A26]'
            }`}
          >
            🤖 具身核心与顶刊顶会库 ({counts.core})
          </button>

          {channelTab === 'all' && mirroredCoreIds.size > 0 && (
            <button
              type="button"
              onClick={() => setDedupeMirrors((v) => !v)}
              title="切换是否隐藏与实时 RSS 采集流同源映射的静态镜像卡片"
              className={`ml-auto rounded-full border px-2.5 py-1 font-mono text-[11px] font-bold transition ${
                dedupeMirrors
                  ? 'border-[#007F83] bg-[#007F83]/15 text-emerald-300 hover:bg-[#007F83]/25'
                  : 'border-slate-700 bg-slate-950 text-slate-400 hover:text-slate-200'
              }`}
            >
              {dedupeMirrors
                ? `🔗 已合并 ${mirroredCoreIds.size} 同名镜像`
                : `展开全部 ${sources.length} 原始席位`}
            </button>
          )}
        </div>

        {/* Academic Tier & Survey Quick Filter Pills */}
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-950/70 px-2.5 py-2">
          <span className="mr-1 font-mono text-[10px] font-extrabold uppercase text-slate-400">
            ✦ 学术与体裁快筛:
          </span>
          {ACADEMIC_LENS_OPTIONS.map((opt) => {
            const active = academicLens === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => setAcademicLens(opt.value)}
                title={opt.desc}
                className={`te-keycap rounded-full border-2 px-2.5 py-0.5 text-xs font-extrabold transition ${
                  active
                    ? opt.activeClass
                    : 'border-slate-800 bg-slate-900 text-slate-300 hover:border-[#FFB800] hover:text-slate-100'
                }`}
              >
                {opt.value === 'all' ? '全部类型' : opt.label} ({lensCounts[opt.value]})
              </button>
            );
          })}
        </div>

        {/* Search Input */}
        <div className="relative mt-2.5">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            placeholder="搜索信源名称、URL、分类分组或采集规则..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-xl border-2 border-slate-800 bg-slate-950 py-1.5 pr-3 pl-8 text-xs text-slate-100 outline-none focus:border-[#007F83]"
          />
        </div>

        {/* Channel-Specific Inline Collect Bar */}
        {selectedDigestMeta && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border-2 border-[#1C1F26]/25 bg-[#E1F3F0] px-3.5 py-2.5 text-[#1C1F26]">
            <div className="min-w-0">
              <div className="text-xs font-black">{selectedDigestMeta.name}</div>
              <div className="text-[11px] font-bold text-[#4A5360]">
                {selectedDigestMeta.about}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {!IS_STATIC_DEMO && (
                <button
                  type="button"
                  disabled={actionBusy === `collect:${selectedDigestMeta.id}`}
                  onClick={() =>
                    void runChannelAction(
                      selectedDigestMeta.id,
                      { action: 'collect' },
                      `collect:${selectedDigestMeta.id}`
                    ).catch(() => {})
                  }
                  className="te-keycap inline-flex items-center gap-1 rounded-full border-2 border-[#1C1F26] bg-[#007F83] px-3 py-1 text-xs font-extrabold text-white hover:bg-[#FF5A26] disabled:opacity-50"
                >
                  {actionBusy === `collect:${selectedDigestMeta.id}` ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Play className="h-3.5 w-3.5" />
                  )}
                  {selectedDigestMeta.actionLabel}
                </button>
              )}

              {onOpenDigestChannel && (
                <button
                  type="button"
                  onClick={() => onOpenDigestChannel(selectedDigestMeta.id)}
                  className="inline-flex items-center gap-1 rounded-full border-2 border-[#1C1F26] bg-white px-3 py-1 text-xs font-extrabold text-[#1C1F26] hover:bg-[#FFB800]"
                >
                  看频道情报
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        {(notice || error) && (
          <div className="mt-2.5 space-y-1">
            {notice && (
              <div className="rounded-xl border border-[#007F83] bg-[#007F83]/15 px-3 py-2 text-xs font-bold text-[#007F83]">
                {notice}
              </div>
            )}
            {error && (
              <div className="rounded-xl border border-[#FF5A26] bg-[#FF5A26]/10 px-3 py-2 text-xs font-bold text-[#FF5A26]">
                {error}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Unified Sources Grid */}
      {filtered.length === 0 ? (
        <div className="brutalist-shadow rounded-2xl border-2 border-dashed border-slate-800 bg-slate-900 p-10 text-center text-xs font-bold text-slate-400">
          当前筛选条件下暂无匹配信源，请尝试清除关键词或左侧筛选器。
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {filtered.map((src) => {
            const layerMeta = MATRIX_LAYER_OPTIONS.find(
              (l) => l.value === src.layer_type
            );
            const platformMeta = PLATFORM_META[src.platform];
            const signalMeta = SIGNAL_META[src.signal_rating];
            const hasHttpUrl = isHttpUrl(src.url);
            if (src.origin === 'embodiedfree') {
              const linkedSource = linkedDigestSourceMap.get(src.source_id);
              const linkedChannel = linkedSource?.channel;

              return (
                <div
                  key={src.source_id}
                  className="brutalist-shadow flex flex-col justify-between rounded-2xl border-2 border-slate-800 bg-slate-900 p-4 transition hover:-translate-x-px hover:-translate-y-px"
                >
                  <div>
                    <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 border-b-2 border-slate-800 pb-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {src.venue_tag && (
                          <span className="rounded-full border border-[#1C1F26] bg-emerald-400 px-2.5 py-0.5 font-mono text-[10px] font-extrabold text-[#1C1F26]">
                            {src.venue_tag}
                          </span>
                        )}
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 font-mono text-[10px] ${signalMeta.badgeClass}`}
                        >
                          <Award className="h-3 w-3" />
                          {signalMeta.label}
                        </span>
                        <span
                          className={`px-2 py-0.5 font-mono text-[10px] ${platformMeta.badgeClass}`}
                        >
                          {platformMeta.label}
                        </span>
                      </div>
                      {layerMeta && (
                        <span
                          className={`px-2 py-0.5 text-[10px] ${layerMeta.badgeClass}`}
                        >
                          {layerMeta.emoji} {layerMeta.shortLabel}
                        </span>
                      )}
                    </div>

                    <div className="mb-1.5 flex items-start justify-between gap-2">
                      {linkedChannel && linkedSource && onOpenDigestChannel ? (
                        <button
                          type="button"
                          onClick={() => onOpenDigestChannel(linkedChannel, linkedSource)}
                          title={`查看「${src.name}」收录的情报`}
                          className="group inline-flex items-center gap-1.5 text-left text-sm font-extrabold text-slate-100 transition hover:text-[#007F83]"
                        >
                          <span>{src.name}</span>
                          <ArrowRight className="h-3.5 w-3.5 text-[#007F83] transition group-hover:translate-x-0.5" />
                        </button>
                      ) : hasHttpUrl ? (
                        <a
                          href={src.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="group inline-flex items-center gap-1.5 text-sm font-extrabold text-slate-100 transition hover:text-[#007F83]"
                        >
                          <span>{src.name}</span>
                          <ArrowUpRight className="h-3.5 w-3.5 text-[#FF5A26]" />
                        </a>
                      ) : (
                        <span className="text-sm font-extrabold text-slate-100">
                          {src.name}
                        </span>
                      )}
                      {src.rss_or_api && (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#1C1F26] bg-[#007F83] px-2 py-0.5 font-mono text-[9px] font-bold text-white">
                          <Radio className="h-2.5 w-2.5 text-[#FFB800]" />
                          API
                        </span>
                      )}
                    </div>

                    <p className="mb-3 text-xs font-medium leading-relaxed text-slate-200">
                      {src.brief_intro}
                    </p>

                    <div className="mb-3 flex flex-wrap gap-1.5">
                      {src.tags.map((tag) => (
                        <span
                          key={tag}
                          className="rounded-full border border-slate-800 bg-slate-950 px-2.5 py-0.5 font-mono text-[10px] font-bold text-slate-300"
                        >
                          #{tag}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t-2 border-slate-800 pt-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {linkedChannel && linkedSource && onOpenDigestChannel && (
                        <button
                          type="button"
                          onClick={() => onOpenDigestChannel(linkedChannel, linkedSource)}
                          className="te-keycap inline-flex items-center gap-1.5 rounded-full border-2 border-[#1C1F26] bg-[#FFB800] px-3 py-1.5 text-xs font-extrabold text-[#1C1F26] transition hover:bg-[#FF5A26] hover:text-white"
                        >
                          <span>查看来源频道</span>
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      )}

                    </div>

                    {hasHttpUrl && (
                      <a
                        href={src.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="te-keycap inline-flex items-center gap-1 rounded-full border-2 border-slate-800 bg-slate-950 px-3 py-1.5 text-xs font-bold text-slate-100 transition hover:bg-[#007F83] hover:text-white"
                      >
                        <span>直达源站</span>
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </a>
                    )}
                  </div>
                </div>
              );
            }

            // DigestHub Source Card
            const ch = src.channel!;
            const chMeta = CHANNELS_META[ch];
            const stCls =
              STATUS_CLS[src.healthState || 'waiting'] ||
              'border-slate-700 bg-slate-950 text-slate-300';
            const expanded = expandedDetails.has(src.source_id);
            const isToggling = actionBusy === `toggle:${src.source_id}`;

            return (
              <div
                key={src.source_id}
                className="brutalist-shadow flex min-w-0 flex-col justify-between overflow-hidden rounded-2xl border-2 border-slate-800 bg-slate-900 p-4 transition hover:border-[#007F83]"
              >
                <div className="min-w-0">
                  <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 border-b-2 border-slate-800 pb-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-full border border-[#1C1F26] bg-[#E1F3F0] px-2 py-0.5 text-[10px] font-black text-[#1C1F26]">
                        {chMeta.shortName}
                      </span>
                      {src.venue_tag ? (
                        <span
                          className={`rounded-full border border-[#1C1F26] px-2 py-0.5 font-mono text-[10px] font-extrabold text-[#1C1F26] ${
                            src.venue_tag.startsWith('🧠')
                              ? 'bg-indigo-400'
                              : 'bg-[#FFB800]'
                          }`}
                        >
                          {src.venue_tag}
                        </span>
                      ) : (
                        src.category && (
                          <span className="rounded-full border border-slate-800 bg-slate-950 px-2 py-0.5 text-[10px] font-bold text-slate-300">
                            {src.category}
                          </span>
                        )
                      )}
                      <span
                        className={`px-2 py-0.5 font-mono text-[10px] ${platformMeta.badgeClass}`}
                      >
                        {platformMeta.label}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <span
                        className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold ${stCls}`}
                      >
                        {src.healthLabel || '已接入'}
                      </span>

                      {!IS_STATIC_DEMO && chMeta.supportsToggle && src.sourceKey && (
                        <button
                          type="button"
                          disabled={isToggling}
                          title={src.enabled ? '暂停采集此源' : '恢复采集此源'}
                          onClick={() =>
                            void runChannelAction(
                              ch,
                              {
                                action: 'toggle_source',
                                sourceId: src.sourceKey,
                                enabled: !src.enabled,
                              },
                              `toggle:${src.source_id}`
                            ).catch(() => {})
                          }
                          className="rounded-lg p-1 text-slate-300 hover:bg-slate-950 hover:text-[#007F83] disabled:opacity-40"
                        >
                          {src.enabled ? (
                            <PauseCircle className="h-4 w-4" />
                          ) : (
                            <PlayCircle className="h-4 w-4 text-[#FF5A26]" />
                          )}
                        </button>
                      )}

                      {!IS_STATIC_DEMO && src.removable && src.sourceKey && (
                        <button
                          type="button"
                          title="移除自定义订阅"
                          onClick={() =>
                            void runChannelAction(
                              ch,
                              {
                                action: 'delete_source',
                                sourceId: src.sourceKey,
                              },
                              `del:${src.source_id}`
                            ).catch(() => {})
                          }
                          className="rounded-lg p-1 text-slate-400 hover:bg-slate-950 hover:text-[#FF5A26]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="mb-1.5 flex items-start justify-between gap-2">
                    {onOpenDigestChannel ? (
                      <button
                        type="button"
                        onClick={() => onOpenDigestChannel(ch, src)}
                        title={`查看「${src.name}」收录的情报`}
                        className="group inline-flex items-center gap-1.5 text-left text-sm font-extrabold text-slate-100 transition hover:text-[#007F83]"
                      >
                        <span>{src.name}</span>
                        <ArrowRight className="h-3.5 w-3.5 text-[#007F83] transition group-hover:translate-x-0.5" />
                      </button>
                    ) : hasHttpUrl ? (
                      <a
                        href={src.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-sm font-extrabold text-slate-100 hover:text-[#007F83]"
                      >
                        <span>{src.name}</span>
                        <ArrowUpRight className="h-3.5 w-3.5 text-[#FF5A26]" />
                      </a>
                    ) : (
                      <span className="text-sm font-extrabold text-slate-100">
                        {src.name}
                      </span>
                    )}
                    {typeof src.lastCount === 'number' && src.lastCount > 0 && (
                      <span className="shrink-0 font-mono text-[10px] font-bold text-[#007F83]">
                        {ch === 'rss' ? '累计' : '本次'} {src.lastCount} 条
                      </span>
                    )}
                  </div>

                  <p className="mb-2.5 break-all text-xs font-medium leading-relaxed text-slate-300">
                    {src.brief_intro}
                  </p>

                  {src.healthDetail && (
                    <div className="mb-2.5">
                      <button
                        type="button"
                        onClick={() => toggleDetail(src.source_id)}
                        className="inline-flex items-center gap-0.5 text-[11px] font-bold text-slate-400 hover:text-[#007F83]"
                      >
                        {expanded ? (
                          <ChevronDown className="h-3 w-3" />
                        ) : (
                          <ChevronRight className="h-3 w-3" />
                        )}
                        采集说明与状态详情
                      </button>
                      {expanded && (
                        <p className="mt-1 break-all rounded-xl border border-slate-800 bg-slate-950 p-2 font-mono text-[10px] text-slate-300">
                          {src.healthDetail}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t-2 border-slate-800 pt-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {onOpenDigestChannel ? (
                      <button
                        type="button"
                        onClick={() => onOpenDigestChannel(ch, src)}
                        className="te-keycap inline-flex items-center gap-1 rounded-full border-2 border-[#1C1F26] bg-[#FFB800] px-3 py-1 text-xs font-extrabold text-[#1C1F26] transition hover:bg-[#007F83] hover:text-white"
                      >
                        <span>
                          {ch !== 'stars' && src.sourceKey
                            ? (ch === 'rss' ? '看本源近 14 日' : '看本源情报')
                            : `看「${chMeta.shortName}」情报`}
                        </span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    ) : (
                      <span className="font-mono text-[10px] text-slate-400">
                        {src.rule}
                      </span>
                    )}
                  </div>

                  {hasHttpUrl ? (
                    <a
                      href={src.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="te-keycap inline-flex items-center gap-1 rounded-full border-2 border-slate-800 bg-slate-950 px-3 py-1 text-xs font-bold text-slate-100 transition hover:bg-[#007F83] hover:text-white"
                    >
                      <span>{src.rss_or_api === src.url ? '打开订阅入口' : '直达源站'}</span>
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </a>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full border border-slate-800 bg-slate-950 px-2.5 py-1 font-mono text-[10px] font-bold text-slate-400">
                      <FileCode2 className="h-3 w-3 text-[#007F83]" />
                      <span>本地 Feed</span>
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <RssSourceDialog
        open={rssModalOpen}
        onClose={() => setRssModalOpen(false)}
        onSubmit={async (payload) => {
          await runChannelAction(
            'rss',
            { action: 'add_source', ...payload },
            'add:rss'
          );
          setNotice(
            '已验证并添加自定义 RSS 订阅，点击「立即检查」即可建立首次基线并抓取更新。'
          );
        }}
      />
    </div>
  );
}
