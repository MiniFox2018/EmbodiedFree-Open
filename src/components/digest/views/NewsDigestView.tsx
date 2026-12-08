'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Bot,
  CheckSquare,
  Filter,
  Lightbulb,
  Search,
  Square,
  X,
} from 'lucide-react';
import type { NewsEdition, NewsItem } from '@/lib/digest/types';
import { isEmbodiedMatch } from '@/lib/digest/embodied-match';
import { BilingualTitle, TranslatedBody } from '@/lib/digest/useChromeTranslator';
import { buildSpotlightItems, DigestEmptyState } from '../DigestViewPrimitives';
import { EmbodiedSpotlightPanel } from '../EmbodiedSpotlightPanel';
import {
  ReadStatusDotButton,
  readCardDimClass,
} from '@/components/reading/ReadingControls';
import { newsReadKey } from '@/lib/read-state/keys';
import { useDigestViewReading, type DigestReadingBridge } from '../useDigestReading';

interface NewsDigestViewProps {
  report: NewsEdition | null;
  sourceTotal?: number;
  sourceFilter?: { key: string; name?: string } | null;
  onSourceFilterChange?: (source: { key: string; name?: string } | null) => void;
  pickMode: boolean;
  pickedKeys: Set<string>;
  onTogglePick: (key: string) => void;
  onSyncVisibleKeys: (keys: string[]) => void;
  reading?: DigestReadingBridge;
}

const SECTIONS = [
  ['all', '全部'],
  ['tech', '科技要闻'],
  ['report', '报告'],
  ['video', '视频'],
  ['podcast', '播客'],
] as const;

const SEC_LABELS: Record<string, string> = {
  tech: '科技要闻',
  report: '报告',
  video: '视频',
  podcast: '播客',
  papers: '论文',
  hot: '热榜',
};

function isNewsItemEmbodied(item: NewsItem): boolean {
  return isEmbodiedMatch(item.title, item.summary, item.source_name);
}

export function NewsDigestView({
  report,
  sourceTotal,
  sourceFilter,
  onSourceFilterChange,
  pickMode,
  pickedKeys,
  onTogglePick,
  onSyncVisibleKeys,
  reading,
}: NewsDigestViewProps) {
  const [section, setSection] = useState<'all' | 'tech' | 'report' | 'video' | 'podcast' | 'papers' | 'hot'>('all');
  const [search, setSearch] = useState('');
  const [onlyEmbodied, setOnlyEmbodied] = useState(false);
  const localSourceKey = sourceFilter?.key || null;

  useEffect(() => {
    if (localSourceKey) setSection('all');
  }, [localSourceKey]);

  const items = useMemo(() => report?.items || [], [report]);

  const activeSourceLabel = useMemo(() => {
    if (!localSourceKey) return '';
    if (sourceFilter?.name && sourceFilter.key === localSourceKey) {
      return sourceFilter.name;
    }
    return (
      report?.sources?.find((s) => s.id === localSourceKey)?.name ||
      items.find((it) => it.source === localSourceKey)?.source_name ||
      localSourceKey
    );
  }, [localSourceKey, sourceFilter, report?.sources, items]);

  const spotlight = useMemo(
    () =>
      buildSpotlightItems(items, {
        filter: (it) => (!localSourceKey || it.source === localSourceKey) && isNewsItemEmbodied(it),
        scoreArgs: (it) => [it.title, it.summary, `${it.source_name} ${SEC_LABELS[it.section] || it.section}`],
        toSpotlight: (it, _idx, domain) => ({
          key: `news-spot-${it.key}`,
          title: it.title,
          url: it.url,
          source: it.source_name || it.source,
          tag: SEC_LABELS[it.section] || it.section,
          domain,
          summary: it.summary || it.note,
        }),
      }),
    [items, localSourceKey]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (localSourceKey && item.source !== localSourceKey) return false;
      if (onlyEmbodied && !isNewsItemEmbodied(item)) return false;
      if (section !== 'all' && item.section !== section) return false;
      if (q) {
        const hay = `${item.title} ${item.summary} ${item.note} ${item.source_name}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, localSourceKey, onlyEmbodied, section, search]);

  React.useEffect(() => {
    onSyncVisibleKeys(filtered.map((f) => f.key));
  }, [filtered, onSyncVisibleKeys]);

  const {
    listRef,
    preferences: readPrefs,
    onlyUnread,
    isRead,
    displayItems,
    markKeysRead,
    toggleKeyRead,
    getHoverProps,
  } = useDigestViewReading({
    items: filtered,
    getKey: newsReadKey,
    bridge: reading,
    watchKey: `news:${report?.day || ''}:${localSourceKey || ''}:${onlyEmbodied}:${section}:${search}`,
  });

  const secCounts = useMemo(() => {
    const sourceItems = localSourceKey ? items.filter((item) => item.source === localSourceKey) : items;
    const c: Record<string, number> = { all: sourceItems.length, tech: 0, report: 0, video: 0, podcast: 0, papers: 0, hot: 0 };
    for (const it of sourceItems) c[it.section] = (c[it.section] || 0) + 1;
    return c;
  }, [items, localSourceKey]);

  if (!report || items.length === 0) {
    return (
      <DigestEmptyState>
        本期尚无科技新闻与媒体内容，请点击右上角「立即采集」
        {typeof sourceTotal === 'number' && sourceTotal > 0
          ? `并发抓取 ${sourceTotal} 路公开信源。`
          : '并发抓取公开信源。'}
      </DigestEmptyState>
    );
  }

  const visibleSections = [
    ...SECTIONS,
    ...((secCounts.papers || 0) > 0 || section === 'papers' ? [['papers', '论文'] as const] : []),
    ...((secCounts.hot || 0) > 0 || section === 'hot' ? [['hot', '热榜'] as const] : []),
  ];

  return (
    <div className="space-y-4">
      <EmbodiedSpotlightPanel
        items={spotlight}
        onlyEmbodied={onlyEmbodied}
        onToggleOnlyEmbodied={() => setOnlyEmbodied((v) => !v)}
      />

      {/* Tabs + Search */}
      <div className="brutalist-shadow-sm flex flex-col gap-2.5 rounded-2xl border-2 border-slate-800 bg-slate-900 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {visibleSections.map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setSection(key)}
                className={`rounded-full border-2 px-3 py-1 text-xs font-extrabold transition ${
                  section === key
                    ? 'border-[#1C1F26] bg-[#007F83] text-white'
                    : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-[#007F83]'
                }`}
              >
                {label} ({secCounts[key] || 0})
              </button>
            ))}
          </div>

          {localSourceKey && (
            <div className="inline-flex items-center gap-1.5 rounded-full border-2 border-[#1C1F26] bg-[#007F83] px-3 py-1 text-xs font-extrabold text-white">
              <Filter className="h-3.5 w-3.5 text-[#FFB800]" />
              <span>当前信源：{activeSourceLabel} ({filtered.length} 条)</span>
              <button
                type="button"
                onClick={() => onSourceFilterChange?.(null)}
                className="ml-1 rounded-full bg-[#1C1F26]/25 p-0.5 text-white hover:bg-[#FF5A26]"
                title="清除单信源筛选"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            placeholder="搜索要闻、报告、视频、播客..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-xl border-2 border-slate-800 bg-slate-950 py-1.5 pr-3 pl-8 text-xs text-slate-100 outline-none focus:border-[#007F83]"
          />
        </div>
      </div>

      {/* News Feed */}
      {displayItems.length === 0 ? (
        <div className="brutalist-shadow space-y-3 rounded-2xl border-2 border-dashed border-slate-800 bg-slate-900 p-8 text-center text-xs font-bold text-slate-400">
          <p>
            {onlyUnread && filtered.length > 0
              ? `当前筛选共 ${filtered.length} 条均已读完，可关闭上方「仅看未读」查看全部。`
              : localSourceKey
                ? `「${activeSourceLabel}」在本期暂无收录条目，可切换其他日期或返回全部信源。`
                : '当前筛选条件下暂无匹配新闻条目。'}
          </p>
          {localSourceKey && (
            <button
              type="button"
              onClick={() => onSourceFilterChange?.(null)}
              className="rounded-full border-2 border-slate-800 bg-slate-950 px-3.5 py-1 text-xs font-extrabold text-slate-200 transition hover:border-[#007F83]"
            >
              返回全部信源
            </button>
          )}
        </div>
      ) : (
      <div ref={listRef} className="space-y-3">
        {displayItems.map((item) => {
          const picked = pickedKeys.has(item.key);
          const readKey = newsReadKey(item);
          const itemRead = isRead(readKey);
          return (
            <article
              key={item.key}
              data-read-keys={readKey}
              data-read-unread={itemRead ? '0' : '1'}
              {...getHoverProps([readKey], !itemRead)}
              className={`brutalist-shadow rounded-2xl border-2 p-4 transition ${
                picked
                  ? 'border-[#007F83] bg-slate-900'
                  : 'border-slate-800 bg-slate-900 hover:border-[#007F83]'
              } ${readCardDimClass(itemRead, readPrefs.dimReadItems)}`}
            >
              <div className="flex items-start gap-3">
                {pickMode && (
                  <button
                    type="button"
                    onClick={() => onTogglePick(item.key)}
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
                  <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                    <span className="rounded-full border border-[#1C1F26] bg-[#FFB800] px-2 py-0.5 text-[10px] font-black text-[#1C1F26]">
                      {SEC_LABELS[item.section] || item.section}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onSourceFilterChange?.(localSourceKey === item.source
                          ? null
                          : { key: item.source, name: item.source_name })
                      }
                      title="点击只看该信源条目"
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-bold transition ${
                        localSourceKey === item.source
                          ? 'border-[#007F83] bg-[#007F83] text-white'
                          : 'border-slate-800 bg-slate-950 text-slate-200 hover:border-[#007F83]'
                      }`}
                    >
                      {item.source_name || item.source}
                    </button>
                    {isNewsItemEmbodied(item) && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-[#1C1F26] bg-[#FF5A26] px-2 py-0.5 text-[10px] font-extrabold text-white">
                        <Bot className="h-3 w-3" />
                        具身 AI
                      </span>
                    )}
                    <div className="ml-auto flex items-center gap-1.5">
                      {item.when && (
                        <span className="font-mono text-[10px] text-slate-400">
                          {item.when}
                        </span>
                      )}
                      <ReadStatusDotButton
                        isRead={itemRead}
                        onToggle={() => toggleKeyRead(readKey, itemRead)}
                        size="xs"
                      />
                    </div>
                  </div>

                  <a
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => markKeysRead([readKey])}
                    className="inline-flex items-start gap-1.5 text-sm font-black text-slate-100 hover:text-[#007F83]"
                  >
                    <BilingualTitle text={item.title} />
                    <ArrowUpRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#FF5A26]" />
                  </a>

                  {item.summary && (
                    <TranslatedBody
                      text={item.summary}
                      maxLines={6}
                      className="mt-2 text-xs leading-relaxed text-slate-200"
                    />
                  )}

                  {item.note && (
                    <div className="mt-2.5 flex items-start gap-1.5 rounded-xl border border-[#1C1F26]/25 bg-[#E1F3F0] px-3 py-2 text-[11px] font-bold text-[#1C1F26]">
                      <Lightbulb className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#FF5A26]" />
                      <TranslatedBody text={item.note} />
                    </div>
                  )}

                  {item.links && item.links.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {item.links.map((lk) => (
                        <a
                          key={`${lk.label}-${lk.url}`}
                          href={lk.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-full border border-slate-800 bg-slate-950 px-2.5 py-0.5 text-[11px] font-bold text-[#007F83] hover:bg-[#007F83] hover:text-white"
                        >
                          <span>{lk.label}</span>
                          <ArrowUpRight className="h-3 w-3" />
                        </a>
                      ))}
                    </div>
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
}
