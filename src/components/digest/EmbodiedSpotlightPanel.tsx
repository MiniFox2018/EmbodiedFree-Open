'use client';

import React, { useState } from 'react';
import { ArrowUpRight, Bot, ChevronDown, ChevronUp, Filter } from 'lucide-react';
import { BilingualTitle, TranslatedBody } from '@/lib/digest/useChromeTranslator';

export interface SpotlightItem {
  key: string;
  title: string;
  url: string;
  source: string;
  tag?: string;
  domain?: string;
  summary?: string;
}

interface EmbodiedSpotlightPanelProps {
  items: SpotlightItem[];
  onlyEmbodied?: boolean;
  onToggleOnlyEmbodied?: () => void;
  totalMatchedCount?: number;
  emptyLabel?: string;
  defaultVisibleCount?: number;
}

export function EmbodiedSpotlightPanel({
  items,
  onlyEmbodied = false,
  onToggleOnlyEmbodied,
  totalMatchedCount,
  emptyLabel = '本期未检出高相关具身智能 / 机器人条目',
  defaultVisibleCount = 4,
}: EmbodiedSpotlightPanelProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [visibleCount, setVisibleCount] = useState(defaultVisibleCount);

  if (items.length === 0) {
    return (
      <section className="brutalist-shadow-sm flex flex-wrap items-center justify-between gap-2 rounded-2xl border-2 border-slate-800/70 bg-slate-900 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg border border-slate-700 bg-slate-950 text-[#007F83]">
            <Bot className="h-3.5 w-3.5" />
          </span>
          <span className="text-xs font-black text-slate-100">具身与机器人专场</span>
          <span className="rounded-full border border-slate-700/70 bg-slate-950 px-2 py-0.5 font-mono text-[10px] font-bold text-slate-400">
            0 条
          </span>
        </div>
        <span className="text-[11px] font-medium text-slate-400">{emptyLabel}</span>
      </section>
    );
  }

  const shownItems = items.slice(0, visibleCount);
  const matchBadgeCount = totalMatchedCount ?? items.length;
  const canExpand = items.length > defaultVisibleCount;
  const isExpanded = visibleCount >= items.length;

  return (
    <section className="brutalist-shadow overflow-hidden rounded-2xl border-2 border-slate-800 bg-slate-900">
      <div className="h-1 w-full bg-gradient-to-r from-[#FF5A26] via-[#FFB800] to-[#007F83]" />

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-800/35 bg-slate-800/35 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-xl border-2 border-[#1C1F26] bg-[#FF5A26] text-white">
            <Bot className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-xs font-black tracking-wide text-slate-100">
                具身与机器人专场
              </h3>
              <span className="rounded-full border border-[#007F83]/40 bg-[#007F83]/15 px-2 py-0.5 font-mono text-[10px] font-extrabold text-[#007F83]">
                {matchBadgeCount} 条高相关
              </span>
            </div>
            <p className="mt-0.5 hidden text-[11px] font-medium text-slate-400 sm:block">
              聚焦 VLA、人形/四足、灵巧操作、物理仿真与真机情报，已过滤泛科技与自动驾驶噪音
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {onToggleOnlyEmbodied && (
            <button
              type="button"
              onClick={onToggleOnlyEmbodied}
              aria-pressed={onlyEmbodied}
              className={`te-keycap inline-flex items-center gap-1 rounded-full border-2 px-3 py-1 text-[11px] font-extrabold transition ${
                onlyEmbodied
                  ? 'border-[#1C1F26] bg-[#FF5A26] text-white'
                  : 'border-slate-800 bg-slate-950 text-slate-200 hover:border-[#007F83] hover:text-[#007F83]'
              }`}
            >
              <Filter className="h-3 w-3" />
              {onlyEmbodied ? '显示全部' : '只看具身'}
            </button>
          )}

          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            aria-expanded={!collapsed}
            className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-950 px-2.5 py-1 text-[11px] font-bold text-slate-300 transition hover:border-[#007F83] hover:text-[#007F83]"
          >
            {collapsed ? (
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
      </div>

      {/* Editorial Grid */}
      {!collapsed && (
        <div className="p-3.5">
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {shownItems.map((item) => {
              const showSummary =
                Boolean(item.summary) &&
                item.summary!.trim().toLowerCase() !== item.title.trim().toLowerCase();
              return (
                <a
                  key={item.key}
                  href={item.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group flex flex-col justify-between rounded-xl border border-slate-700/60 bg-slate-950 p-3 transition hover:border-[#007F83] hover:bg-slate-900"
                >
                  <div>
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        {item.domain && (
                          <span className="shrink-0 rounded-md border border-[#007F83]/35 bg-[#007F83]/10 px-1.5 py-0.5 text-[10px] font-extrabold text-[#007F83]">
                            {item.domain}
                          </span>
                        )}
                        <span className="truncate font-mono text-[10px] font-semibold text-slate-400">
                          {item.source}
                          {item.tag ? ` · ${item.tag}` : ''}
                        </span>
                      </div>
                      <ArrowUpRight
                        className="h-3.5 w-3.5 shrink-0 text-slate-400 transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[#FF5A26]"
                        aria-hidden="true"
                      />
                    </div>

                    <BilingualTitle
                      text={item.title}
                      className="line-clamp-2 text-[13px] font-extrabold leading-snug text-slate-100 transition group-hover:text-[#007F83]"
                    />

                    {showSummary && (
                      <p className="mt-1 line-clamp-1 text-[11px] leading-relaxed text-slate-400">
                        <TranslatedBody text={item.summary!} />
                      </p>
                    )}
                  </div>
                </a>
              );
            })}
          </div>

          {canExpand && (
            <div className="mt-3 flex items-center justify-between border-t border-slate-800/35 pt-2.5">
              <span className="font-mono text-[10px] font-semibold text-slate-400">
                已显示 {shownItems.length} / {items.length} 条精选
              </span>
              <button
                type="button"
                onClick={() =>
                  setVisibleCount((n) =>
                    n < items.length ? Math.min(items.length, n + 6) : defaultVisibleCount
                  )
                }
                className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-950 px-3 py-1 text-[11px] font-bold text-slate-200 transition hover:border-[#007F83] hover:text-[#007F83]"
              >
                {isExpanded ? '收起至前 4 条' : `展开更多 (${items.length - shownItems.length})`}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
