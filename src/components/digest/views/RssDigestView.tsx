'use client';

import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  ArrowUpRight,
  BookOpen,
  Bot,
  CheckSquare,
  FileText,
  Filter,
  Search,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import type { ChannelSourceStatus, RssEntryItem, RssScope } from '@/lib/digest/types';
import {
  distinctRssEntries,
  estimateReadingStats,
  isFullTextRssEntry,
  isLegacyOpenAlexDate,
} from '@/lib/digest/rss-entries';
import { getPreprintStatus, PREPRINT_STATUS_LABELS } from '@/lib/academic-taxonomy';
import {
  isEmbodiedMatch,
} from '@/lib/digest/embodied-match';
import { buildSpotlightItems, cleanHighlightSummary } from '../DigestViewPrimitives';
import { stripMarkdownSyntax } from '@/lib/robotics-glossary';
import { BilingualTitle, TranslatedBody } from '@/lib/digest/useChromeTranslator';
import { EmbodiedSpotlightPanel } from '../EmbodiedSpotlightPanel';
import {
  ReadStatusDotButton,
  readCardDimClass,
} from '@/components/reading/ReadingControls';
import { rssReadKey } from '@/lib/read-state/keys';
import { useDigestViewReading, type DigestReadingBridge } from '../useDigestReading';

const RssArticleReaderDrawer = dynamic(
  () =>
    import('../RssArticleReaderDrawer').then((m) => m.RssArticleReaderDrawer),
  { ssr: false }
);

interface RssReportPayload {
  day: string;
  items: RssEntryItem[];
}

interface RssDigestViewProps {
  report: RssReportPayload | null;
  scope: RssScope;
  dayCount: number;
  recentCount: number;
  onScopeChange: (scope: RssScope) => void;
  sources?: ChannelSourceStatus[];
  sourceFilter?: { key: string; name?: string } | null;
  onSourceFilterChange?: (source: { key: string; name?: string } | null) => void;
  pickMode: boolean;
  pickedKeys: Set<string>;
  onTogglePick: (key: string) => void;
  onSyncVisibleKeys: (keys: string[]) => void;
  reading?: DigestReadingBridge;
  onSaveEntryFullText?: (payload: {
    day: string;
    entryId: number;
    content: string;
    format: 'html' | 'markdown' | 'plain';
  }) => Promise<RssEntryItem | void>;
  onOpenWechatBridge?: () => void;
}

const CATEGORIES = ['全部', '顶刊', '顶会', '综述', '论文', '灵巧触觉', '数据集', '产业媒体'] as const;

const RSS_BJ_DATE_FORMAT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function formatRssPublished(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const normalized = trimmed
    .replace(/(\.\d{3})\d+/, '$1')
    .replace(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}(?::\d{2})?)$/, '$1T$2+08:00');
  const dt = new Date(normalized);
  if (Number.isNaN(dt.getTime())) return trimmed.slice(0, 24);
  return RSS_BJ_DATE_FORMAT.format(dt).replace(', ', ' ');
}

function isRssEntryEmbodied(item: RssEntryItem): boolean {
  return isEmbodiedMatch(item.title, `${item.summary} ${item.body || ''}`, item.source);
}

export function RssDigestView({
  report,
  scope,
  dayCount,
  recentCount,
  onScopeChange,
  sources,
  sourceFilter,
  onSourceFilterChange,
  pickMode,
  pickedKeys,
  onTogglePick,
  onSyncVisibleKeys,
  reading,
  onSaveEntryFullText,
  onOpenWechatBridge,
}: RssDigestViewProps) {
  const [category, setCategory] = useState<string>('全部');
  const [fullFilter, setFullFilter] = useState<'all' | 'full' | 'summary'>('all');
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [onlyEmbodied, setOnlyEmbodied] = useState(false);
  const [activeReaderId, setActiveReaderId] = useState<number | null>(null);
  const incomingSource = sourceFilter && sources?.find((source) =>
    source.rssKey === sourceFilter.key ||
    source.directorySourceId === sourceFilter.key ||
    source.id === sourceFilter.key
  );
  const localSourceId = incomingSource ? Number(incomingSource.id) : null;
  const rawItems = useMemo(() => report?.items || [], [report]);
  const activeSourceLabel = incomingSource?.name || sourceFilter?.name || sourceFilter?.key || '';
  const sourceById = useMemo(() => new Map(sources?.map((source) => [Number(source.id), source])), [sources]);

  useEffect(() => {
    if (sourceFilter?.key) setCategory('全部');
  }, [sourceFilter?.key]);

  const { spotlight, matchedEmbodiedCount } = useMemo(() => {
    const matched = distinctRssEntries(
      rawItems.filter(
        (it) => (!sourceFilter || it.source_id === localSourceId) && isRssEntryEmbodied(it)
      )
    );
    return {
      matchedEmbodiedCount: matched.length,
      spotlight: buildSpotlightItems(matched, {
        filter: () => true,
        scoreArgs: (it) => [it.title, it.summary, `${it.source} ${it.category}`],
        coreScoreThreshold: 30,
        coreMinCount: 6,
        maxItems: 16,
        toSpotlight: (it, idx, domain) => ({
          key: `rss-spot-${it.id}-${idx}`,
          title: it.title,
          url: it.url,
          source: it.source,
          tag: it.category,
          domain,
          summary: cleanHighlightSummary(it.summary),
        }),
      }),
    };
  }, [rawItems, localSourceId, sourceFilter]);

  const filtered = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return distinctRssEntries(rawItems.filter((item) => {
        if (sourceFilter && item.source_id !== localSourceId) return false;
        if (onlyEmbodied && !isRssEntryEmbodied(item)) return false;
        if (category !== '全部' && item.category !== category) return false;
        if (fullFilter === 'full' && !isFullTextRssEntry(item)) return false;
        if (fullFilter === 'summary' && isFullTextRssEntry(item)) return false;
        if (q) {
          const hay = `${item.title} ${item.summary} ${item.source} ${item.body}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      }));
  }, [rawItems, localSourceId, sourceFilter, onlyEmbodied, category, fullFilter, deferredSearch]);

  useEffect(() => {
    onSyncVisibleKeys(filtered.map((item) => String(item.id)));
  }, [filtered, onSyncVisibleKeys]);

  const catCounts = useMemo(() => {
    const base = distinctRssEntries(
      sourceFilter ? rawItems.filter((item) => item.source_id === localSourceId) : rawItems
    );
    const counts: Record<string, number> = { 全部: base.length };
    for (const entry of base) {
      counts[entry.category] = (counts[entry.category] || 0) + 1;
    }
    return counts;
  }, [rawItems, localSourceId, sourceFilter]);

  const embodiedIdSet = useMemo(() => {
    const set = new Set<number>();
    for (const item of filtered) {
      if (isRssEntryEmbodied(item)) set.add(item.id);
    }
    return set;
  }, [filtered]);

  const {
    listRef,
    preferences: readPrefs,
    onlyUnread,
    isRead,
    displayItems: unreadAwareItems,
    markKeysRead,
    toggleKeyRead,
    getHoverProps,
  } = useDigestViewReading({
    items: filtered,
    getKey: rssReadKey,
    bridge: reading,
    watchKey: `rss:${report?.day || ''}:${scope}:${category}:${fullFilter}:${localSourceId ?? ''}:${onlyEmbodied}:${deferredSearch}`,
  });

  const [visibleLimit, setVisibleLimit] = useState(60);
  useEffect(() => {
    setVisibleLimit(60);
  }, [scope, category, fullFilter, search, localSourceId, onlyEmbodied, report?.day, onlyUnread]);

  const displayedItems = useMemo(
    () => unreadAwareItems.slice(0, visibleLimit),
    [unreadAwareItems, visibleLimit]
  );

  const activeReaderIdx = useMemo(() => {
    if (activeReaderId === null) return -1;
    return unreadAwareItems.findIndex((it) => it.id === activeReaderId);
  }, [activeReaderId, unreadAwareItems]);

  const activeReaderEntry = useMemo(() => {
    if (activeReaderId === null) return null;
    return (
      unreadAwareItems.find((it) => it.id === activeReaderId) ||
      rawItems.find((it) => it.id === activeReaderId) ||
      null
    );
  }, [activeReaderId, unreadAwareItems, rawItems]);

  const openReaderForItem = (item: RssEntryItem) => {
    setActiveReaderId(item.id);
    markKeysRead([rssReadKey(item)]);
  };

  return (
    <div className="space-y-4">
      <EmbodiedSpotlightPanel
        items={spotlight}
        totalMatchedCount={matchedEmbodiedCount}
        onlyEmbodied={onlyEmbodied}
        onToggleOnlyEmbodied={() => setOnlyEmbodied((v) => !v)}
      />

      {/* Filter Bar */}
      <div className="brutalist-shadow-sm flex flex-col gap-2.5 rounded-2xl border-2 border-slate-800 bg-slate-900 p-3.5">
        {/* Time Scope & Per-Source Active Banner */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => onScopeChange('day')}
              aria-pressed={scope === 'day'}
              className={`rounded-full border-2 px-3 py-1 text-xs font-extrabold transition ${
                scope === 'day'
                  ? 'border-[#1C1F26] bg-[#FFB800] text-[#1C1F26]'
                  : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-[#FFB800]'
              }`}
            >
              📅 本期单日 {report?.day} ({dayCount})
            </button>
            {recentCount > 0 && (
              <button
                type="button"
                onClick={() => onScopeChange('recent')}
                aria-pressed={scope === 'recent'}
                className={`rounded-full border-2 px-3 py-1 text-xs font-extrabold transition ${
                  scope === 'recent'
                    ? 'border-[#1C1F26] bg-[#007F83] text-white'
                    : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-[#007F83]'
                }`}
              >
                🗂️ 近 14 日（截至 {report?.day}） · {recentCount} 篇
              </button>
            )}
          </div>

          {sourceFilter && (
            <div className="inline-flex items-center gap-1.5 rounded-full border-2 border-[#1C1F26] bg-[#007F83] px-3 py-1 text-xs font-extrabold text-white">
              <Filter className="h-3.5 w-3.5 text-[#FFB800]" />
              <span>当前信源：{activeSourceLabel} ({filtered.length} 篇)</span>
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
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {CATEGORIES.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setCategory(c)}
                className={`rounded-full border-2 px-3 py-1 text-xs font-extrabold transition ${
                  category === c
                    ? 'border-[#1C1F26] bg-[#007F83] text-white'
                    : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-[#007F83]'
                }`}
              >
                {c === '顶会' ? '顶会线索' : c} ({catCounts[c] || 0})
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            {(
              [
                ['all', '全部正文模式'],
                ['full', '站内全文'],
                ['summary', '仅摘要'],
              ] as const
            ).map(([val, lbl]) => (
              <button
                key={val}
                type="button"
                onClick={() => setFullFilter(val)}
                className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold transition ${
                  fullFilter === val
                    ? 'border-[#1C1F26] bg-[#FFB800] text-[#1C1F26]'
                    : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            placeholder="过滤标题、摘要、订阅源或全文关键字..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-xl border-2 border-slate-800 bg-slate-950 py-1.5 pr-3 pl-8 text-xs text-slate-100 outline-none focus:border-[#007F83]"
          />
        </div>
      </div>

      {/* Entries */}
      {unreadAwareItems.length === 0 ? (
        <div className="brutalist-shadow space-y-3 rounded-2xl border-2 border-dashed border-slate-800 bg-slate-900 p-8 text-center text-xs font-bold text-slate-400">
          <p>
            {onlyUnread && filtered.length > 0
              ? `当前筛选共 ${filtered.length} 篇均已读完，可关闭上方「仅看未读」查看全部。`
              : sourceFilter
                ? `「${activeSourceLabel}」在当前筛选范围暂无新收录条目，可切换至近 14 日查看、刷新采集或返回全部订阅源。`
                : rawItems.length === 0 ? '当前期次暂无收录条目。' : '当前筛选条件下暂无匹配条目。'}
          </p>
          {sourceFilter && (
            <div className="flex flex-wrap items-center justify-center gap-2">
              {scope === 'day' && recentCount > 0 && (
                <button
                  type="button"
                  onClick={() => onScopeChange('recent')}
                  className="te-keycap rounded-full border-2 border-[#1C1F26] bg-[#007F83] px-3.5 py-1 text-xs font-extrabold text-white transition hover:bg-[#FFB800] hover:text-[#1C1F26]"
                >
                  查看「{activeSourceLabel}」近 14 日
                </button>
              )}
              <button
                type="button"
                onClick={() => onSourceFilterChange?.(null)}
                className="rounded-full border-2 border-slate-800 bg-slate-950 px-3.5 py-1 text-xs font-extrabold text-slate-200 transition hover:border-[#007F83]"
              >
                返回全部信源
              </button>
            </div>
          )}
        </div>
      ) : (
        <div ref={listRef} className="space-y-3">
        {displayedItems.map((item) => {
          const pickKey = String(item.id);
          const picked = pickedKeys.has(pickKey);
          const readKey = rssReadKey(item);
          const itemRead = isRead(readKey);
          const source = sourceById.get(item.source_id);
          const legacyDate = isLegacyOpenAlexDate(item, source?.url);
          const publication = getPreprintStatus(item.url, `${item.body}\n${item.body_note}\n${item.summary}`);
          const safeHref = /^https?:\/\//i.test(item.url || '') ? item.url : '';
          const safeImage = /^https?:\/\//i.test(item.image || '') ? item.image : '';

          return (
            <article
              key={item.id}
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
                    aria-label={`选择 ${item.title}`}
                    aria-pressed={picked}
                    onClick={() => onTogglePick(pickKey)}
                    className="mt-1 shrink-0 text-[#007F83]"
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
                    <span className="rounded-full border border-[#1C1F26] bg-[#E1F3F0] px-2 py-0.5 text-[10px] font-extrabold text-[#1C1F26]">
                      {publication ? PREPRINT_STATUS_LABELS[publication] : item.category}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        onSourceFilterChange?.(localSourceId === item.source_id
                          ? null
                          : { key: source?.rssKey || String(item.source_id), name: item.source });
                      }}
                      title="筛选该订阅源"
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-bold transition ${
                        localSourceId === item.source_id
                          ? 'border-[#007F83] bg-[#007F83] text-white'
                          : 'border-slate-800 bg-slate-950 text-slate-200 hover:border-[#007F83]'
                      }`}
                    >
                      {item.source}
                    </button>
                    {embodiedIdSet.has(item.id) && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-[#1C1F26] bg-[#FF5A26] px-2 py-0.5 text-[10px] font-extrabold text-white">
                        <Bot className="h-3 w-3" />
                        具身 AI
                      </span>
                    )}
                    {isFullTextRssEntry(item) ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-[#007F83] bg-[#007F83]/15 px-2 py-0.5 font-mono text-[10px] font-bold text-[#007F83]">
                        <Sparkles className="h-2.5 w-2.5" />
                        站内全文
                      </span>
                    ) : item.body && item.body.length > (item.summary || '').length + 40 ? (
                      <span className="rounded-full border border-[#007F83] bg-[#007F83]/15 px-2 py-0.5 font-mono text-[10px] font-bold text-[#007F83]">
                        正文摘录
                      </span>
                    ) : item.limited || /mp\.weixin\.qq\.com/i.test(item.url || '') ? (
                      <span className="rounded-full border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-[10px] text-slate-400">
                        仅摘要订阅
                      </span>
                    ) : null}
                    <div className="ml-auto flex items-center gap-1.5">
                      {item.published && (
                        <span className="font-mono text-[10px] text-slate-400">
                          {legacyDate ? '缓存日期待核对 · ' : ''}{formatRssPublished(item.published)}
                        </span>
                      )}
                      <ReadStatusDotButton
                        isRead={itemRead}
                        onToggle={() => toggleKeyRead(readKey, itemRead)}
                        size="xs"
                      />
                    </div>
                  </div>

                  {safeHref ? (
                    <a
                      href={safeHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => markKeysRead([readKey])}
                      className="group inline-flex items-start gap-1.5 text-sm font-black text-slate-100 hover:text-[#007F83]"
                    >
                      <BilingualTitle text={item.title} />
                      <ArrowUpRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#FF5A26]" />
                    </a>
                  ) : (
                    <div className="text-sm font-black text-slate-100">
                      <BilingualTitle text={item.title} />
                    </div>
                  )}

                  {safeImage && (
                    <div className="my-2.5 overflow-hidden rounded-xl border-2 border-slate-800 bg-slate-950">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={safeImage.replace(/^http:\/\/(mmbiz\.(?:qpic|qlogo)\.cn)/i, 'https://$1')}
                        alt={item.title}
                        referrerPolicy="no-referrer"
                        loading="lazy"
                        className="max-h-56 w-full object-cover"
                      />
                    </div>
                  )}

                  {item.summary && (
                    <TranslatedBody
                      text={stripMarkdownSyntax(item.summary)}
                      maxLines={6}
                      className="mt-2 text-xs leading-relaxed text-slate-200"
                    />
                  )}

                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openReaderForItem(item)}
                      className={`inline-flex items-center gap-1.5 rounded-xl border-2 px-3 py-1 text-xs font-extrabold transition ${
                        isFullTextRssEntry(item)
                          ? 'border-[#1C1F26] bg-[#007F83] text-white hover:bg-[#FF5A26]'
                          : 'border-slate-700 bg-slate-950 text-[#007F83] hover:border-[#007F83]'
                      }`}
                    >
                      {isFullTextRssEntry(item) ? (() => {
                        const st = estimateReadingStats(item.body);
                        return (
                          <>
                            <BookOpen className="h-3.5 w-3.5" />
                            站内阅读全文（{st.chars.toLocaleString()} 字{st.images > 0 ? ` · ${st.images} 图` : ''}）
                          </>
                        );
                      })() : (
                        <>
                          <FileText className="h-3.5 w-3.5" />
                          站内阅读 / 导入全文
                        </>
                      )}
                    </button>
                  </div>

                  {item.body_note && (
                    <p className="mt-1.5 font-mono text-[10px] text-slate-400">
                      正文说明: {item.body_note}
                    </p>
                  )}
                </div>
              </div>
            </article>
          );
        })}
        {unreadAwareItems.length > visibleLimit && (
          <div className="pt-2 text-center">
            <button
              type="button"
              onClick={() => setVisibleLimit((prev) => prev + 60)}
              className="te-keycap rounded-full border-2 border-[#1C1F26] bg-[#FFB800] px-5 py-2 font-mono text-xs font-black text-[#1C1F26] transition hover:bg-[#007F83] hover:text-white"
            >
              展开更多订阅条目（已显示 {displayedItems.length} / {unreadAwareItems.length} 篇） ↓
            </button>
          </div>
        )}
        </div>
      )}

      {activeReaderEntry && (
        <RssArticleReaderDrawer
          entry={activeReaderEntry}
          onClose={() => setActiveReaderId(null)}
          hasPrev={activeReaderIdx > 0}
          hasNext={activeReaderIdx >= 0 && activeReaderIdx < unreadAwareItems.length - 1}
          onPrev={() => {
            if (activeReaderIdx > 0) {
              openReaderForItem(unreadAwareItems[activeReaderIdx - 1]);
            }
          }}
          onNext={() => {
            if (activeReaderIdx >= 0 && activeReaderIdx < unreadAwareItems.length - 1) {
              openReaderForItem(unreadAwareItems[activeReaderIdx + 1]);
            }
          }}
          formatPublished={formatRssPublished}
          onSaveFullText={async (payload) => {
            if (!onSaveEntryFullText) {
              throw new Error('当前视图未绑定保存全文接口');
            }
            return onSaveEntryFullText(payload);
          }}
          onOpenWechatBridge={onOpenWechatBridge}
        />
      )}
    </div>
  );
}
