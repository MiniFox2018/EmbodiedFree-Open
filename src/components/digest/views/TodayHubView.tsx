'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Database,
  Download,
  FolderOpen,
  Github,
  Loader2,
  Play,
  Power,
  RefreshCw,
  Save,
  Sparkles,
} from 'lucide-react';
import { fetchAdminJson } from '@/lib/admin-client';
import { IS_STATIC_DEMO, PUBLIC_GITHUB_REPO_URL } from '@/lib/static-demo-mode';
import type { BridgedEmbodiedItem, DigestChannelId, HubTodayPayload } from '@/lib/digest/types';
import { CHANNELS_META, FRONTIER_CHANNEL_ORDER } from '@/lib/digest/channels-meta';
import { cleanHighlightSummary } from '../DigestViewPrimitives';

interface TodayHubViewProps {
  onOpenChannel: (
    channel: DigestChannelId,
    day?: string | null,
    source?: { key: string; name?: string }
  ) => void;
}

function interleaveHighlightsByChannel(items: BridgedEmbodiedItem[]): BridgedEmbodiedItem[] {
  const buckets = new Map<DigestChannelId, BridgedEmbodiedItem[]>();
  for (const item of items) {
    const arr = buckets.get(item.channel) || [];
    arr.push(item);
    buckets.set(item.channel, arr);
  }
  const channelOrder: DigestChannelId[] = ['rss', 'news', 'ghtrend', 'stars'];
  const lead: BridgedEmbodiedItem[] = [];
  const leadIds = new Set<string>();
  for (let round = 0; round < 2; round++) {
    for (const ch of channelOrder) {
      const candidate = buckets.get(ch)?.[round];
      if (candidate && !leadIds.has(candidate.id)) {
        leadIds.add(candidate.id);
        lead.push(candidate);
      }
    }
  }
  return [...lead, ...items.filter((item) => !leadIds.has(item.id))];
}

export function TodayHubView({ onOpenChannel }: TodayHubViewProps) {
  const [data, setData] = useState<HubTodayPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState(false);
  const [scheduleInput, setScheduleInput] = useState('');
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [scheduleNotice, setScheduleNotice] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedDataDir, setCopiedDataDir] = useState(false);
  const [openingDataDir, setOpeningDataDir] = useState(false);
  const [highlightChannel, setHighlightChannel] = useState<'all' | DigestChannelId>('all');
  const [highlightsCollapsed, setHighlightsCollapsed] = useState(false);
  const [highlightLimit, setHighlightLimit] = useState(6);
  const [error, setError] = useState('');

  const hubSeqRef = React.useRef(0);
  const inFlightPollRef = React.useRef(false);

  const fetchHub = useCallback(async (silent = false) => {
    if (silent && inFlightPollRef.current) return;
    const seq = ++hubSeqRef.current;
    if (silent) inFlightPollRef.current = true;
    else setLoading(true);
    try {
      const res = await fetch('/api/digest/hub', { cache: 'no-store' });
      const json = (await res.json()) as HubTodayPayload & { error?: string };
      if (seq !== hubSeqRef.current) return;
      if (!res.ok || json.error) throw new Error(json.error || '加载今日总览失败');
      setData(json);
      setError('');
    } catch (err) {
      if (seq === hubSeqRef.current) {
        setError(err instanceof Error ? err.message : '加载失败');
      }
    } finally {
      if (silent) inFlightPollRef.current = false;
      else if (seq === hubSeqRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchHub(false);
  }, [fetchHub]);

  useEffect(() => {
    if (data?.schedule) setScheduleInput(data.schedule);
  }, [data?.schedule]);

  // Visibility-aware non-overlapping poll while any channel is actively running
  const anyBusy = Boolean(data?.bots.some((b) => b.busy));
  useEffect(() => {
    if (!anyBusy) return;
    const tick = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void fetchHub(true);
    };
    const id = setInterval(tick, 3000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void fetchHub(true);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [anyBusy, fetchHub]);

  const handlePowerToggle = async () => {
    if (!data) return;
    hubSeqRef.current += 1;
    setActing(true);
    setScheduleNotice('');
    try {
      const res = await fetchAdminJson('/api/digest/hub', {
        action: 'power',
        paused: !data.paused,
      });
      const json = (await res.json()) as { summary?: HubTodayPayload; error?: string };
      if (!res.ok || json.error) throw new Error(json.error || '切换失败');
      hubSeqRef.current += 1;
      if (json.summary) setData(json.summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : '切换失败');
    } finally {
      setActing(false);
    }
  };

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data || !scheduleInput || scheduleInput === data.schedule) return;
    hubSeqRef.current += 1;
    setSavingSchedule(true);
    setError('');
    setScheduleNotice('');
    try {
      const res = await fetchAdminJson('/api/digest/hub', {
        action: 'schedule',
        time: scheduleInput,
      });
      const json = (await res.json()) as { summary?: HubTodayPayload; error?: string };
      if (!res.ok || json.error) throw new Error(json.error || '保存统一采集时间失败');
      hubSeqRef.current += 1;
      if (json.summary) setData(json.summary);
      setScheduleNotice(`已保存统一采集时间：每日 ${scheduleInput}（北京时间）`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存统一采集时间失败');
    } finally {
      setSavingSchedule(false);
    }
  };

  const handleRunAll = async () => {
    hubSeqRef.current += 1;
    setActing(true);
    try {
      const res = await fetchAdminJson('/api/digest/hub', { action: 'run_all' });
      const json = (await res.json()) as { summary?: HubTodayPayload; error?: string };
      if (!res.ok || json.error) throw new Error(json.error || '触发失败');
      hubSeqRef.current += 1;
      if (json.summary) setData(json.summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : '一键采集启动失败');
    } finally {
      setActing(false);
    }
  };

  const handleRunOne = async (channel: DigestChannelId) => {
    hubSeqRef.current += 1;
    setActing(true);
    try {
      const res = await fetchAdminJson('/api/digest/hub', {
        action: 'run_channel',
        channel,
        async: true,
      });
      const json = (await res.json()) as { summary?: HubTodayPayload; error?: string };
      if (!res.ok || json.error) throw new Error(json.error || '采集启动失败');
      hubSeqRef.current += 1;
      if (json.summary) setData(json.summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : '启动采集失败');
    } finally {
      setActing(false);
    }
  };

  const handleCopyDataDir = async () => {
    const dir = data?.dataDir?.trim();
    if (!dir) return;
    try {
      await navigator.clipboard.writeText(dir);
      setCopiedDataDir(true);
      setTimeout(() => setCopiedDataDir(false), 1800);
    } catch {
      setError('无法写入剪贴板，请手动选中复制上方存储路径');
    }
  };

  const handleOpenDataDir = async () => {
    setOpeningDataDir(true);
    setError('');
    try {
      const res = await fetchAdminJson('/api/digest/hub', { action: 'open_data_dir' });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || json.error) throw new Error(json.error || '打开目录失败');
    } catch (err) {
      setError(err instanceof Error ? err.message : '打开本地目录失败');
    } finally {
      setOpeningDataDir(false);
    }
  };

  const handleCopyMarkdown = async (channel: DigestChannelId, day: string) => {
    try {
      const res = await fetch(
        `/api/digest/export/${channel}?day=${encodeURIComponent(day)}&format=json`
      );
      const json = (await res.json()) as { markdown?: string };
      if (json.markdown) {
        await navigator.clipboard.writeText(json.markdown);
        setCopiedId(channel);
        setTimeout(() => setCopiedId(null), 1800);
      }
    } catch {
      // ignore clipboard errors
    }
  };

  const handleDownloadMarkdown = async (channel: DigestChannelId, day: string) => {
    try {
      const res = await fetch(
        `/api/digest/export/${channel}?day=${encodeURIComponent(day)}&format=json`
      );
      const json = (await res.json()) as { filename?: string; markdown?: string };
      if (!json.markdown) return;
      const blob = new Blob([json.markdown], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = json.filename || `${channel}-digest-${day}.md`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      // ignore download errors
    }
  };

  if (loading && !data) {
    return (
      <div className="brutalist-shadow rounded-2xl border-2 border-slate-800 bg-slate-900 p-8 text-center">
        <Loader2 className="mx-auto mb-2 h-6 w-6 animate-spin text-[#007F83]" />
        <p className="text-xs font-bold text-slate-300">正在汇总 4 路具身前沿情报频道与今日状态...</p>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="brutalist-shadow rounded-2xl border-2 border-[#FF5A26] bg-slate-900 p-6 text-center text-xs font-bold text-[#FF5A26]">
        {error || '无法读取今日总览'}
      </div>
    );
  }

  const frontierSet = new Set<DigestChannelId>(FRONTIER_CHANNEL_ORDER);
  const bots = data.bots.filter((b) => frontierSet.has(b.key));
  const readyCount = bots.filter((b) => b.ready && !b.partial).length;
  const partialCount = bots.filter((b) => b.partial).length;
  const totalItems = bots.reduce((sum, b) => sum + b.itemCount, 0);
  const totalEmbodied = bots.reduce((sum, b) => sum + b.embodiedCount, 0);

  const frontierHighlights = data.embodiedHighlights.filter((item) => frontierSet.has(item.channel));
  const highlightChannelCounts = new Map<DigestChannelId, number>();
  for (const item of frontierHighlights) {
    highlightChannelCounts.set(item.channel, (highlightChannelCounts.get(item.channel) || 0) + 1);
  }
  const activeHighlightChannels = FRONTIER_CHANNEL_ORDER.filter((ch) => (highlightChannelCounts.get(ch) || 0) > 0);
  const effectiveHighlightChannel =
    highlightChannel === 'all' || (highlightChannelCounts.get(highlightChannel) || 0) > 0
      ? highlightChannel
      : 'all';
  const highlights =
    effectiveHighlightChannel === 'all'
      ? interleaveHighlightsByChannel(frontierHighlights)
      : frontierHighlights.filter((item) => item.channel === effectiveHighlightChannel);
  const visibleHighlights = highlights.slice(0, highlightLimit);

  return (
    <div className="space-y-4">
      {/* Top Hero Control Deck */}
      <div className="brutalist-shadow rounded-2xl border-2 border-slate-800 bg-slate-900 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full border-2 border-[#1C1F26] bg-[#FFB800] px-2.5 py-0.5 font-mono text-[11px] font-black text-[#1C1F26]">
                TODAY HUB · {data.day}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border border-slate-800 bg-slate-950 px-2.5 py-0.5 font-mono text-[11px] font-bold text-[#007F83]">
                <Clock className="h-3 w-3" />
                北京时间 {data.nowTime}
              </span>
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold ${
                  IS_STATIC_DEMO
                    ? 'border-[#007F83] bg-[#007F83]/15 text-[#007F83]'
                    : data.supabaseConfigured
                    ? 'border-[#007F83] bg-[#007F83]/15 text-[#007F83]'
                    : 'border-slate-700 bg-slate-950 text-slate-300'
                }`}
              >
                {IS_STATIC_DEMO ? (
                  <>
                    <Sparkles className="h-3 w-3" />
                    GitHub Pages 在线交互展示版
                  </>
                ) : (
                  <>
                    <Database className="h-3 w-3" />
                    {data.supabaseConfigured ? 'Local + Supabase 双写就绪' : '本地原子存储模式 (data/)'}
                  </>
                )}
              </span>
            </div>
            <h2 className="mt-2 text-base font-black text-slate-100">
              今日完整就绪 {readyCount}/{bots.length} 路
              {partialCount > 0 ? `（${partialCount} 路部分异常）` : ''} · 今日各频道共 {totalItems} 条 · 具身 {totalEmbodied} 条
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {IS_STATIC_DEMO ? (
              <a
                href={PUBLIC_GITHUB_REPO_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="te-keycap inline-flex items-center gap-1.5 rounded-full border-2 border-[#1C1F26] bg-[#007F83] px-3.5 py-1.5 text-xs font-extrabold text-white transition hover:bg-[#FF5A26]"
              >
                <Github className="h-3.5 w-3.5" />
                克隆仓库开启实时采集
                <ArrowUpRight className="h-3.5 w-3.5" />
              </a>
            ) : (
              <>
                <button
                  type="button"
                  disabled={acting}
                  onClick={handlePowerToggle}
                  className={`te-keycap inline-flex items-center gap-1.5 rounded-full border-2 border-[#1C1F26] px-3 py-1.5 text-xs font-extrabold transition ${
                    data.paused
                      ? 'bg-slate-950 text-[#FF5A26]'
                      : 'bg-[#E1F3F0] text-[#1C1F26] hover:bg-[#FFB800]'
                  }`}
                >
                  <Power className="h-3.5 w-3.5" />
                  {data.paused ? '自动定时：已全局暂停 (点此恢复)' : '自动定时：全开巡检中'}
                </button>

                <button
                  type="button"
                  disabled={acting}
                  onClick={handleRunAll}
                  className="te-keycap inline-flex items-center gap-1.5 rounded-full border-2 border-[#1C1F26] bg-[#007F83] px-3.5 py-1.5 text-xs font-extrabold text-white transition hover:bg-[#FF5A26]"
                >
                  {anyBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Play className="h-3.5 w-3.5" />
                  )}
                  一键全部采集
                </button>

                <button
                  type="button"
                  onClick={() => void fetchHub(false)}
                  title="刷新总览状态"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full border-2 border-slate-800 bg-slate-950 text-slate-200 transition hover:border-[#007F83] hover:text-[#007F83]"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </button>
              </>
            )}
          </div>
        </div>

        {/* Showcase Summary Strip (Static Demo) OR Unified Daily Collection Schedule + Local Dir Bar (Local Mode) */}
        {IS_STATIC_DEMO ? (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t-2 border-slate-800 pt-3 text-xs">
            <p className="font-medium text-slate-300">
              📡 垂直聚焦具身智能与机器人方向：聚合 <strong className="text-slate-100">33 路</strong> 学术顶刊/顶会/开源雷达、<strong className="text-slate-100">139 位</strong> 机器人学者推特流与 <strong className="text-slate-100">281 讲</strong> 体系课程（支持全文检索、往期回溯、Markdown 导出与浏览器 Pyodide 实验）。
            </p>
          </div>
        ) : (
          <>
        {/* Unified Daily Collection Schedule Bar */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t-2 border-slate-800 pt-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 font-extrabold text-slate-100">
              <Clock className="h-3.5 w-3.5 text-[#007F83]" />
              每日统一采集时间（北京时间）
            </span>
            <span className="rounded-full border border-[#1C1F26] bg-[#E1F3F0] px-2 py-0.5 font-mono text-[11px] font-black text-[#1C1F26]">
              {data.schedule}
            </span>
            <span className="text-[11px] font-medium text-slate-400">
              {data.paused
                ? '自动定时已暂停，开启后 01 具身前沿 4 路频道按此时间统一巡检'
                : data.nowTime >= data.schedule
                ? `今日 ${data.schedule} 定时已到达，01 具身前沿 4 路频道统一巡检`
                : `01 具身前沿 4 路频道将在今日 ${data.schedule} 统一自动采集`}
            </span>
          </div>

          <form onSubmit={handleSaveSchedule} className="flex items-center gap-2">
            <input
              type="time"
              aria-label="每日统一采集时间（北京时间）"
              value={scheduleInput}
              onChange={(e) => {
                setScheduleInput(e.target.value);
                setScheduleNotice('');
              }}
              className="rounded-xl border-2 border-slate-800 bg-slate-950 px-2.5 py-1.5 font-mono text-xs font-bold text-slate-100 outline-none focus:border-[#007F83]"
            />
            <button
              type="submit"
              disabled={savingSchedule || !scheduleInput || scheduleInput === data.schedule}
              className="te-keycap inline-flex shrink-0 items-center gap-1 rounded-xl border-2 border-[#1C1F26] bg-[#FFB800] px-3 py-1.5 text-xs font-extrabold text-[#1C1F26] transition hover:bg-[#FF5A26] hover:text-white disabled:opacity-45"
            >
              {savingSchedule ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              保存时间
            </button>
          </form>
        </div>

        {/* Live Local Data Directory Bar (dynamically follows project location, for read-only external agents) */}
        {data.dataDir && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/70 pt-2.5">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-xs">
              <span className="inline-flex shrink-0 items-center gap-1.5 font-extrabold text-slate-100">
                <FolderOpen className="h-3.5 w-3.5 text-[#007F83]" />
                本地数据目录
              </span>
              <code
                title={data.dataDir}
                className="max-w-full truncate rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-0.5 font-mono text-[11px] font-bold text-[#007F83] select-all"
              >
                {data.dataDir}
              </code>
              <span className="hidden text-[10px] font-medium text-slate-400 xl:inline">
                随项目位置自动更新 · 含 frontier/ 与 twitter/，供外部 Agent 只读挂载
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleCopyDataDir()}
                className="inline-flex items-center gap-1 rounded-full border-2 border-slate-800 bg-slate-950 px-2.5 py-1 text-[11px] font-extrabold text-slate-200 transition hover:border-[#007F83] hover:text-[#007F83]"
              >
                {copiedDataDir ? (
                  <Check className="h-3 w-3 text-[#007F83]" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
                {copiedDataDir ? '已复制路径' : '复制路径'}
              </button>
              {data.dataDir !== 'data/' && (
                <button
                  type="button"
                  disabled={openingDataDir}
                  onClick={() => void handleOpenDataDir()}
                  className="inline-flex items-center gap-1 rounded-full border-2 border-slate-800 bg-slate-950 px-2.5 py-1 text-[11px] font-extrabold text-slate-200 transition hover:border-[#007F83] hover:text-[#007F83] disabled:opacity-50"
                >
                  {openingDataDir ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <FolderOpen className="h-3 w-3 text-[#FF5A26]" />
                  )}
                  打开目录
                </button>
              )}
            </div>
          </div>
        )}
          </>
        )}

        {scheduleNotice && (
          <div className="mt-3 rounded-xl border border-[#1C1F26]/25 bg-[#E1F3F0] px-3 py-2 text-xs font-bold text-[#1C1F26]">
            {scheduleNotice}
          </div>
        )}

        {error && (
          <div className="mt-3 rounded-xl border-2 border-[#FF5A26] bg-[#FF5A26]/10 px-3 py-2 text-xs font-bold text-[#FF5A26]">
            {error}
          </div>
        )}
      </div>

      {/* Cross-Channel Embodied Highlights */}
      {frontierHighlights.length === 0 ? (
        <section className="brutalist-shadow-sm flex flex-wrap items-center justify-between gap-2 rounded-2xl border-2 border-slate-800/70 bg-slate-900 px-4 py-2.5">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg border border-slate-700 bg-slate-950 text-[#007F83]">
              <Bot className="h-3.5 w-3.5" />
            </span>
            <span className="text-xs font-black text-slate-100">跨频道具身热点</span>
            <span className="rounded-full border border-slate-700/70 bg-slate-950 px-2 py-0.5 font-mono text-[10px] font-bold text-slate-400">
              0 条
            </span>
          </div>
          <span className="text-[11px] font-medium text-slate-400">
            今日各频道暂未检出高相关具身智能 / 机器人热点
          </span>
        </section>
      ) : (
        <section className="brutalist-shadow overflow-hidden rounded-2xl border-2 border-slate-800 bg-slate-900">
          <div className="h-1 w-full bg-gradient-to-r from-[#FF5A26] via-[#FFB800] to-[#007F83]" />

          <div className="border-b border-slate-800/35 bg-slate-800/35 px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-xl border-2 border-[#1C1F26] bg-[#FF5A26] text-white">
                  <Bot className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-xs font-black tracking-wide text-slate-100">
                      跨频道具身热点
                    </h3>
                    <span className="rounded-full border border-[#007F83]/40 bg-[#007F83]/15 px-2 py-0.5 font-mono text-[10px] font-extrabold text-[#007F83]">
                      {frontierHighlights.length} 条精选
                    </span>
                  </div>
                  <p className="mt-0.5 hidden text-[11px] font-medium text-slate-400 sm:block">
                    聚合全频道高相关具身智能与机器人动态，按核心相关性与时效提纯排序
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setHighlightsCollapsed((v) => !v)}
                aria-expanded={!highlightsCollapsed}
                className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-950 px-2.5 py-1 text-[11px] font-bold text-slate-300 transition hover:border-[#007F83] hover:text-[#007F83]"
              >
                {highlightsCollapsed ? (
                  <>
                    展开
                    <ChevronDown className="h-3 w-3" />
                  </>
                ) : (
                  <>
                    收起
                    <ChevronUp className="h-3 w-3" />
                  </>
                )}
              </button>
            </div>

            {!highlightsCollapsed && activeHighlightChannels.length > 1 && (
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setHighlightChannel('all');
                    setHighlightLimit(6);
                  }}
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold transition ${
                    effectiveHighlightChannel === 'all'
                      ? 'border-[#1C1F26] bg-[#007F83] text-white'
                      : 'border-slate-700 bg-slate-950 text-slate-300 hover:border-[#007F83]'
                  }`}
                >
                  全部频道 ({frontierHighlights.length})
                </button>
                {activeHighlightChannels.map((ch) => (
                  <button
                    key={ch}
                    type="button"
                    onClick={() => {
                      setHighlightChannel(ch);
                      setHighlightLimit(6);
                    }}
                    className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold transition ${
                      effectiveHighlightChannel === ch
                        ? 'border-[#1C1F26] bg-[#007F83] text-white'
                        : 'border-slate-700 bg-slate-950 text-slate-300 hover:border-[#007F83]'
                    }`}
                  >
                    {CHANNELS_META[ch].shortName} ({highlightChannelCounts.get(ch) || 0})
                  </button>
                ))}
              </div>
            )}
          </div>

          {!highlightsCollapsed && (
            <div className="p-3.5">
              <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                {visibleHighlights.map((item) => {
                  const cleanSummary = cleanHighlightSummary(item.summary);
                  const showSummary =
                    Boolean(cleanSummary) &&
                    cleanSummary.toLowerCase() !== item.title.trim().toLowerCase();
                  return (
                    <div
                      key={item.id}
                      className="group flex flex-col justify-between rounded-xl border border-slate-700/60 bg-slate-950 p-3 transition hover:border-[#007F83] hover:bg-slate-900"
                    >
                      <div>
                        <div className="mb-1.5 flex items-center justify-between gap-2">
                          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onOpenChannel(item.channel)}
                              title={`进入 ${CHANNELS_META[item.channel].name}`}
                              className="shrink-0 rounded-md border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[10px] font-extrabold text-slate-200 transition hover:border-[#007F83] hover:bg-[#007F83] hover:text-white"
                            >
                              {CHANNELS_META[item.channel].shortName}
                            </button>
                            <span className="shrink-0 rounded-md border border-[#007F83]/35 bg-[#007F83]/10 px-1.5 py-0.5 text-[10px] font-extrabold text-[#007F83]">
                              {item.domain}
                            </span>
                            {item.channel !== 'stars' && item.sourceId ? (
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenChannel(item.channel, null, {
                                    key: item.sourceId,
                                    name: item.sourceName,
                                  })
                                }
                                title={`只看「${item.sourceName}」的情报`}
                                className="truncate rounded px-1 py-0.5 font-mono text-[10px] font-semibold text-slate-400 transition hover:bg-[#007F83]/15 hover:text-[#007F83]"
                              >
                                {item.sourceName}
                              </button>
                            ) : (
                              <span className="truncate font-mono text-[10px] font-semibold text-slate-400">
                                {item.sourceName}
                              </span>
                            )}
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            <ArrowUpRight
                              className="h-3.5 w-3.5 shrink-0 text-slate-400 transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[#FF5A26]"
                              aria-hidden="true"
                            />
                          </div>
                        </div>

                        <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="line-clamp-2 text-[13px] font-extrabold leading-snug text-slate-100 transition hover:text-[#007F83]"
                        >
                          {item.title}
                        </a>

                        {showSummary && (
                          <p className="mt-1 line-clamp-1 text-[11px] leading-relaxed text-slate-400">
                            {cleanSummary}
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {highlights.length > 6 && (
                <div className="mt-3 flex items-center justify-between border-t border-slate-800/35 pt-2.5">
                  <span className="font-mono text-[10px] font-semibold text-slate-400">
                    已显示 {visibleHighlights.length} / {highlights.length} 条
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setHighlightLimit((limit) =>
                        limit < highlights.length ? Math.min(highlights.length, limit + 8) : 6
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-950 px-3 py-1 text-[11px] font-bold text-slate-200 transition hover:border-[#007F83] hover:text-[#007F83]"
                  >
                    {highlightLimit < highlights.length
                      ? `展开更多 (${highlights.length - visibleHighlights.length})`
                      : '收起至前 6 条'}
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Channel Status Overview */}
      <div className="space-y-3">
        {bots.map((bot) => {
          const effectiveDay =
            bot.ready || bot.partial ? bot.todayDay : bot.latestDay || data.day;

          return (
            <div
              key={bot.key}
              className="brutalist-shadow rounded-2xl border-2 border-slate-800 bg-slate-900 p-4 transition hover:border-[#007F83]"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="mb-1.5 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenChannel(bot.key, effectiveDay)}
                      className="text-sm font-black text-slate-100 hover:text-[#007F83]"
                    >
                      {bot.name}
                    </button>

                    {bot.busy ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-[#FFB800] bg-[#FFB800]/25 px-2 py-0.5 font-mono text-[10px] font-bold text-[#1C1F26] dark:border-[#FFD147] dark:bg-[#FFD147]/20 dark:text-[#FFD147]">
                        <Loader2 className="h-3 w-3 animate-spin" />
                        采集中
                      </span>
                    ) : bot.ready && !bot.partial ? (
                      <span className="rounded-full border border-[#007F83] bg-[#007F83]/15 px-2 py-0.5 font-mono text-[10px] font-bold text-[#007F83]">
                        今日已就绪 · {bot.todayDay}
                      </span>
                    ) : bot.partial ? (
                      <span className="rounded-full border border-[#FFB800] bg-[#FFB800]/25 px-2 py-0.5 font-mono text-[10px] font-bold text-[#1C1F26] dark:border-[#FFD147] dark:bg-[#FFD147]/20 dark:text-[#FFD147]">
                        今日部分异常 · {bot.todayDay}
                      </span>
                    ) : bot.latestDay ? (
                      <span className="rounded-full border border-[#FFB800] bg-[#FFB800]/25 px-2 py-0.5 font-mono text-[10px] font-bold text-[#1C1F26] dark:border-[#FFD147] dark:bg-[#FFD147]/20 dark:text-[#FFD147]">
                        最近存档 {bot.latestDay}
                      </span>
                    ) : (
                      <span className="rounded-full border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-[10px] font-bold text-slate-400">
                        未生成期次
                      </span>
                    )}

                    {bot.embodiedCount > 0 && (
                      <span className="rounded-full border border-[#1C1F26] bg-[#FF5A26] px-2 py-0.5 font-mono text-[10px] font-bold text-white">
                        🤖 今日具身 {bot.embodiedCount} 条
                      </span>
                    )}
                  </div>

                  <p className="text-xs font-medium text-slate-300">{bot.about}</p>

                  <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
                    <span className="font-mono font-bold text-slate-200">
                      今日条目: {bot.itemCount}
                      {typeof bot.archiveItemCount === 'number' && bot.latestDay && bot.latestDay !== bot.todayDay && (
                        <span className="ml-1.5 font-normal text-slate-400">
                          (最近存档 {bot.archiveItemCount} 条)
                        </span>
                      )}
                    </span>
                    <span className="text-slate-600">|</span>
                    <span className="font-mono text-slate-300">
                      信源: {bot.sourceOk}/{bot.sourceTotal} 正常
                      {bot.sourceFailed > 0 && (
                        <span className="ml-1 font-bold text-[#FF5A26]">
                          ({bot.sourceFailed} 异常)
                        </span>
                      )}
                    </span>
                    {bot.sections.map((sec) => (
                      <span
                        key={sec}
                        className="rounded-full border border-slate-800 bg-slate-950 px-2 py-0.5 font-mono text-[10px] text-slate-300"
                      >
                        {sec}
                      </span>
                    ))}
                  </div>

                  {bot.error && (
                    <p className="mt-2 rounded-lg border border-[#FF5A26] bg-[#FF5A26]/10 px-2.5 py-1 text-[11px] font-bold text-[#FF5A26]">
                      最近状态提示: {bot.error}
                    </p>
                  )}
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  {!IS_STATIC_DEMO && (
                    <button
                      type="button"
                      disabled={bot.busy || acting}
                      onClick={() => void handleRunOne(bot.key)}
                      className="te-keycap inline-flex items-center gap-1 rounded-xl border-2 border-slate-800 bg-slate-950 px-2.5 py-1.5 text-[11px] font-bold text-slate-200 transition hover:border-[#007F83] hover:text-[#007F83] disabled:opacity-45"
                    >
                      <Play className="h-3 w-3" />
                      {CHANNELS_META[bot.key].actionLabel}
                    </button>
                  )}

                  {effectiveDay && (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleCopyMarkdown(bot.key, effectiveDay)}
                        title="复制本期 Markdown"
                        className="inline-flex items-center gap-1 rounded-xl border-2 border-slate-800 bg-slate-950 px-2.5 py-1.5 text-[11px] font-bold text-slate-300 transition hover:border-[#007F83] hover:text-[#007F83]"
                      >
                        {copiedId === bot.key ? (
                          <Check className="h-3 w-3 text-[#007F83]" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                        MD
                      </button>
                      {IS_STATIC_DEMO ? (
                        <button
                          type="button"
                          onClick={() => void handleDownloadMarkdown(bot.key, effectiveDay)}
                          title="下载本期 Markdown 文件"
                          className="inline-flex items-center gap-1 rounded-xl border-2 border-slate-800 bg-slate-950 px-2.5 py-1.5 text-[11px] font-bold text-slate-300 transition hover:border-[#007F83] hover:text-[#007F83]"
                        >
                          <Download className="h-3 w-3" />
                        </button>
                      ) : (
                        <a
                          href={`/api/digest/export/${bot.key}?day=${encodeURIComponent(effectiveDay)}`}
                          download
                          title="下载本期 Markdown 文件"
                          className="inline-flex items-center gap-1 rounded-xl border-2 border-slate-800 bg-slate-950 px-2.5 py-1.5 text-[11px] font-bold text-slate-300 transition hover:border-[#007F83] hover:text-[#007F83]"
                        >
                          <Download className="h-3 w-3" />
                        </a>
                      )}
                    </>
                  )}

                  <button
                    type="button"
                    onClick={() => onOpenChannel(bot.key, effectiveDay)}
                    className="te-keycap inline-flex items-center gap-1 rounded-xl border-2 border-[#1C1F26] bg-[#FFB800] px-3 py-1.5 text-[11px] font-extrabold text-[#1C1F26] transition hover:bg-[#007F83] hover:text-white"
                  >
                    进入频道
                    <ArrowRight className="h-3 w-3" />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
