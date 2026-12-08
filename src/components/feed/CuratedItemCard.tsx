'use client';

import React, { useMemo, useState } from 'react';
import {
  ArrowUp,
  ArrowUpRight,
  BookOpenCheck,
  Box,
  Building2,
  Code2,
  FileText,
  Globe,
  Languages,
  Loader2,
  Play,
  Sparkles,
  Users,
} from 'lucide-react';
import { resolveItemVenueBadge } from '@/lib/academic-taxonomy';
import { getTechDomainBadgeClass, PLATFORM_META } from '@/lib/constants';
import {
  extractKeyRoboticsTerms,
  isPredominantlyEnglish,
  parseAcademicSummaryBlock,
  trimToCompleteSentence,
} from '@/lib/robotics-glossary';
import { CuratedItem } from '@/lib/types';
import { AtomicStarburst } from '../ui/GoogieEmblems';
import { RelativeTime } from '../ui/RelativeTime';
import { WeChatQrPopover } from './WeChatQrPopover';

interface CuratedItemCardProps {
  item: CuratedItem;
  isFocused?: boolean;
  hasUpvoted: boolean;
  onToggleUpvote: (itemId: string) => void;
  onSelectSource: (item: CuratedItem) => void;
  onClickNodeBadge?: (nodeId: string) => void;
  bilingualMode?: boolean;
  translatedTitle?: string;
  translatedAbstract?: string;
  onCacheTranslations?: (entries: Record<string, string>) => void;
}

function isSafeHttpUrl(url: string | undefined | null): url is string {
  return typeof url === 'string' && /^https?:\/\//i.test(url.trim());
}

export const CuratedItemCard = React.memo(function CuratedItemCard({
  item,
  isFocused = false,
  hasUpvoted,
  onToggleUpvote,
  onSelectSource,
  onClickNodeBadge,
  bilingualMode = false,
  translatedTitle,
  translatedAbstract,
  onCacheTranslations,
}: CuratedItemCardProps) {
  const platformMeta = PLATFORM_META[item.platform];
  const domainClass = getTechDomainBadgeClass(item.tech_domain);
  const venueBadge = resolveItemVenueBadge(item);
  const safeDirectUrl = isSafeHttpUrl(item.direct_url)
    ? item.direct_url.trim()
    : null;

  const parsedSummary = useMemo(
    () => parseAcademicSummaryBlock(item.tldr_summary),
    [item.tldr_summary]
  );

  const [expandLongAbstract, setExpandLongAbstract] = useState<boolean>(false);

  const { excerpt: conciseAbstract, hasMore: hasLongerAbstract } = useMemo(
    () => trimToCompleteSentence(parsedSummary.cleanAbstract, 680),
    [parsedSummary.cleanAbstract]
  );

  const displayEnAbstract = expandLongAbstract
    ? parsedSummary.cleanAbstract
    : conciseAbstract;

  const enTitleNeeded = useMemo(
    () => isPredominantlyEnglish(item.title),
    [item.title]
  );
  const enAbstractNeeded = useMemo(
    () => isPredominantlyEnglish(conciseAbstract),
    [conciseAbstract]
  );
  const isEnglishAcademic = enTitleNeeded || enAbstractNeeded;

  const glossaryChips = useMemo(
    () =>
      isEnglishAcademic
        ? extractKeyRoboticsTerms(item.title, parsedSummary.cleanAbstract, 4)
        : [],
    [isEnglishAcademic, item.title, parsedSummary.cleanAbstract]
  );

  const [localZhTitle, setLocalZhTitle] = useState<string>('');
  const [localZhAbstract, setLocalZhAbstract] = useState<string>('');
  const [localShowZh, setLocalShowZh] = useState<boolean | null>(null);
  const [showEnOriginalToo, setShowEnOriginalToo] = useState<boolean>(false);
  const [translating, setTranslating] = useState<boolean>(false);
  const [translateErr, setTranslateErr] = useState<string>('');

  const effectiveZhTitle = translatedTitle || localZhTitle;
  const effectiveZhAbstract = translatedAbstract || localZhAbstract;
  const showZhActive =
    localShowZh !== null
      ? localShowZh
      : Boolean(bilingualMode && (effectiveZhTitle || effectiveZhAbstract));

  async function handleToggleCardTranslate() {
    if (showZhActive) {
      setLocalShowZh(false);
      return;
    }
    if (effectiveZhTitle || effectiveZhAbstract) {
      setLocalShowZh(true);
      return;
    }

    const toSend: string[] = [];
    if (enTitleNeeded) toSend.push(item.title);
    if (enAbstractNeeded) toSend.push(conciseAbstract);
    if (toSend.length === 0) return;

    setTranslating(true);
    setTranslateErr('');
    try {
      const res = await fetch('/api/digest/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ texts: toSend }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        translations?: string[];
        error?: string;
      };
      if (!res.ok || !json.ok || !Array.isArray(json.translations)) {
        throw new Error(json.error || '学术摘要翻译暂时不可用');
      }

      const newEntries: Record<string, string> = {};
      let cursor = 0;
      if (enTitleNeeded) {
        const t = json.translations[cursor++] || '';
        if (t) {
          setLocalZhTitle(t);
          newEntries[item.title] = t;
        }
      }
      if (enAbstractNeeded) {
        const a = json.translations[cursor++] || '';
        if (a) {
          setLocalZhAbstract(a);
          newEntries[conciseAbstract] = a;
        }
      }
      if (Object.keys(newEntries).length > 0) {
        onCacheTranslations?.(newEntries);
      }
      setLocalShowZh(true);
    } catch (err) {
      setTranslateErr(err instanceof Error ? err.message : '翻译失败');
    } finally {
      setTranslating(false);
    }
  }

  const hops: {
    key: string;
    label: string;
    url: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [];

  if (isSafeHttpUrl(item.extra_links.github)) {
    hops.push({
      key: 'github',
      label: '💻 代码',
      url: item.extra_links.github.trim(),
      icon: Code2,
    });
  }
  if (isSafeHttpUrl(item.extra_links.paper)) {
    hops.push({
      key: 'paper',
      label: '📄 论文',
      url: item.extra_links.paper.trim(),
      icon: FileText,
    });
  }
  if (isSafeHttpUrl(item.extra_links.project)) {
    hops.push({
      key: 'project',
      label: '🌐 主页',
      url: item.extra_links.project.trim(),
      icon: Globe,
    });
  }
  if (isSafeHttpUrl(item.extra_links.models)) {
    hops.push({
      key: 'models',
      label: '🧠 权重/数据',
      url: item.extra_links.models.trim(),
      icon: Box,
    });
  }
  if (isSafeHttpUrl(item.extra_links.video)) {
    hops.push({
      key: 'video',
      label: '🎬 真机视频',
      url: item.extra_links.video.trim(),
      icon: Play,
    });
  }

  const hasStructuredMeta = Boolean(
    parsedSummary.institution ||
      parsedSummary.acceptanceNote ||
      parsedSummary.authors ||
      parsedSummary.citations
  );

  return (
    <article
      id={`curated-item-${item.item_id}`}
      className={`group scroll-mt-24 rounded-2xl border-2 border-slate-800 bg-slate-900 p-5 transition-all ${
        isFocused ? 'brutalist-shadow-lg ring-2 ring-[#FF5A26]' : 'brutalist-shadow'
      }`}
    >
      {/* Googie Pill Header Row */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b-2 border-slate-800 pb-2.5">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {venueBadge && (
            <span className={`px-2.5 py-0.5 font-mono text-xs ${venueBadge.badgeClass}`}>
              {venueBadge.label}
            </span>
          )}
          <span className={`px-2.5 py-0.5 font-mono text-xs ${platformMeta.badgeClass}`}>
            {platformMeta.label}
          </span>
          <button
            type="button"
            onClick={() => onSelectSource(item)}
            className="font-mono text-xs font-extrabold text-slate-100 underline decoration-[#007F83] decoration-2 underline-offset-4 transition hover:text-[#007F83]"
            title="打开来源频道或原站"
          >
            {item.source_name}
          </button>
          <AtomicStarburst className="h-3 w-3 text-[#FFB800]" />
          <RelativeTime
            isoDate={item.published_at}
            className="font-mono text-xs font-bold text-slate-400"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className={`px-2.5 py-0.5 font-mono text-xs ${domainClass}`}>
            {item.tech_domain}
          </span>
          <span
            className={`rounded-full border px-2.5 py-0.5 font-mono text-xs font-bold ${
              item.content_format === '综述Survey'
                ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-200'
                : 'border-slate-800 bg-slate-950 text-slate-200'
            }`}
          >
            {item.content_format === '综述Survey' ? '📚 综述Survey' : item.content_format}
          </span>
        </div>
      </div>

      {/* Headline (+ Bilingual Chinese Subtitle when translated) */}
      <div className="mb-3">
        <h3 className="text-lg font-extrabold leading-snug text-slate-100 sm:text-xl">
          {safeDirectUrl ? (
            <a
              href={safeDirectUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-start gap-1.5 transition hover:text-[#007F83]"
            >
              <span>{item.title}</span>
              <ArrowUpRight className="mt-1 h-4 w-4 shrink-0 text-[#FF5A26] transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
            </a>
          ) : (
            <span>{item.title}</span>
          )}
        </h3>
        {showZhActive && effectiveZhTitle && (
          <div className="mt-1.5 flex items-start gap-1.5 rounded-xl border border-[#FFB800]/45 bg-[#FFB800]/15 px-3 py-1.5 text-sm font-extrabold text-[#8F5300] dark:text-[#FFD147] sm:text-[15px]">
            <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#B45309] dark:text-[#FFB800]" />
            <span>{effectiveZhTitle}</span>
          </div>
        )}
      </div>

      {/* Structured Academic Metadata Strip (Institution / Acceptance / Authors / Citations) */}
      {hasStructuredMeta && (
        <div className="mb-3 flex flex-wrap items-center gap-1.5 text-[11px]">
          {parsedSummary.institution && (
            <span className="inline-flex items-center gap-1 rounded-full border border-violet-500/40 bg-violet-500/15 px-2.5 py-0.5 font-mono font-bold text-violet-800 dark:text-violet-200">
              <Building2 className="h-3 w-3 text-violet-700 dark:text-violet-300" />
              <span>{parsedSummary.institution}</span>
            </span>
          )}
          {parsedSummary.acceptanceNote && (
            <span className="inline-flex items-center gap-1 rounded-full border border-[#007F83]/60 bg-[#007F83]/20 px-2.5 py-0.5 font-mono font-bold text-emerald-200">
              <BookOpenCheck className="h-3 w-3 text-emerald-300" />
              <span>{parsedSummary.acceptanceNote}</span>
            </span>
          )}
          {parsedSummary.authors && (
            <span className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-950 px-2.5 py-0.5 font-mono text-slate-300">
              <Users className="h-3 w-3 text-slate-400" />
              <span className="max-w-[340px] truncate">{parsedSummary.authors}</span>
            </span>
          )}
          {typeof parsedSummary.citations === 'number' && parsedSummary.citations > 0 && (
            <span className="rounded-full border border-[#FFB800]/50 bg-[#FFB800]/15 px-2 py-0.5 font-mono font-bold text-[#8F5300] dark:text-[#FFD147]">
              被引 {parsedSummary.citations}
            </span>
          )}
        </div>
      )}

      {/* Rounded Academic Abstract / TL;DR Callout Bubble with One-Click Bilingual Toggle */}
      <div className="mb-3.5 rounded-2xl border-2 border-slate-800 border-l-8 border-l-[#FF5A26] bg-slate-800 px-4 py-3">
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 font-mono text-xs font-extrabold uppercase tracking-wider text-slate-100">
          <span className="inline-flex items-center gap-1 rounded-full border border-[#1C1F26] bg-[#FFB800] px-2 py-0.5 text-[11px] font-black text-[#1C1F26]">
            {showZhActive && effectiveZhAbstract
              ? '✦ BILINGUAL_ABSTRACT // 学术中文精译'
              : '✦ SPEC_SUMMARY // 核心提要'}
          </span>

          {isEnglishAcademic && (
            <div className="flex flex-wrap items-center gap-1.5">
              {showZhActive && effectiveZhAbstract && (
                <button
                  type="button"
                  onClick={() => setShowEnOriginalToo((v) => !v)}
                  className="rounded-full border border-slate-700 bg-slate-900 px-2.5 py-0.5 font-mono text-[10px] font-bold text-slate-300 transition hover:border-[#007F83] hover:bg-[#007F83] hover:text-white"
                >
                  {showEnOriginalToo ? '收起英文原摘' : '对照英文原摘'}
                </button>
              )}
              <button
                type="button"
                disabled={translating}
                onClick={() => void handleToggleCardTranslate()}
                className={`te-keycap inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-extrabold transition ${
                  showZhActive
                    ? 'border-[#1C1F26] bg-[#007F83] text-white hover:bg-[#FF5A26] hover:text-white'
                    : 'border-slate-700 bg-slate-950 text-[#8F5300] hover:border-[#FFB800] hover:bg-[#FFB800] hover:text-[#1C1F26] dark:text-[#FFD147]'
                } disabled:opacity-50`}
                title="使用具身智能术语对齐引擎将英文标题与摘要精译为中文"
              >
                {translating ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Languages className="h-3 w-3" />
                )}
                <span>
                  {translating
                    ? '术语精译中...'
                    : showZhActive
                    ? '切换纯英文'
                    : '🌐 中英双语精译'}
                </span>
              </button>
            </div>
          )}
        </div>

        {translateErr && (
          <p className="mb-1.5 text-xs font-bold text-[#FF5A26]">{translateErr}</p>
        )}

        {showZhActive && effectiveZhAbstract ? (
          <div className="space-y-2">
            <p className="text-sm font-medium leading-relaxed text-slate-100 sm:text-[15px]">
              {effectiveZhAbstract}
            </p>
            {showEnOriginalToo && (
              <p className="border-t border-slate-700/80 pt-2 text-xs leading-relaxed text-slate-300">
                {parsedSummary.cleanAbstract}
              </p>
            )}
          </div>
        ) : (
          <div>
            <p className="text-sm font-medium leading-relaxed text-slate-200 sm:text-[15px]">
              {displayEnAbstract}
            </p>
            {hasLongerAbstract && (
              <button
                type="button"
                onClick={() => setExpandLongAbstract((v) => !v)}
                className="mt-1.5 font-mono text-xs font-bold text-[#007F83] hover:underline"
              >
                {expandLongAbstract ? '▲ 收起长摘要' : '▼ 展开完整英文长摘'}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Bilingual Core Robotics Terminology Glossary Chips */}
      {glossaryChips.length > 0 && (
        <div className="mb-3.5 flex flex-wrap items-center gap-1.5">
          <span className="font-mono text-[11px] font-extrabold text-slate-400">
            🔑 术语速览:
          </span>
          {glossaryChips.map((chip) => (
            <span
              key={chip.en}
              className="rounded-full border border-slate-700/90 bg-slate-950 px-2.5 py-0.5 font-mono text-[11px] font-bold text-slate-200"
            >
              <span className="text-[#007F83]">{chip.en}</span>
              <span className="mx-1 text-slate-500">·</span>
              <span>{chip.zh}</span>
            </span>
          ))}
        </div>
      )}

      {/* Optional Tech Tree Node links */}
      {item.node_ids.length > 0 && onClickNodeBadge && (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs font-extrabold uppercase text-slate-400">
            ✦ 学习节点:
          </span>
          {item.node_ids.map((nid) => (
            <button
              key={nid}
              type="button"
              onClick={() => onClickNodeBadge(nid)}
              className="te-keycap rounded-full border-2 border-slate-800 bg-[#FFB800] px-3 py-0.5 font-mono text-xs font-black text-[#1C1F26] transition hover:bg-[#007F83] hover:text-white"
              title="点击跳转到学习门户对应前置节点"
            >
              {nid}
            </button>
          ))}
        </div>
      )}

      {/* Footer: Multi-hop Capsules + Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t-2 border-slate-800 pt-3.5">
        <div className="flex flex-wrap items-center gap-2">
          {hops.length > 0 ? (
            hops.map((hop) => (
              <a
                key={hop.key}
                href={hop.url}
                target="_blank"
                rel="noopener noreferrer"
                className="te-keycap inline-flex items-center gap-1 rounded-full border-2 border-slate-800 bg-slate-950 px-3 py-1 font-mono text-xs font-bold text-slate-100 transition hover:bg-[#FFB800] hover:text-[#1C1F26]"
              >
                <span>{hop.label}</span>
                <ArrowUpRight className="h-3.5 w-3.5" />
              </a>
            ))
          ) : safeDirectUrl ? (
            <a
              href={safeDirectUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="te-keycap inline-flex items-center gap-1 rounded-full border-2 border-slate-800 bg-slate-950 px-3 py-1 font-mono text-xs font-bold text-slate-100 transition hover:bg-[#FFB800] hover:text-[#1C1F26]"
            >
              <span>🔗 直达原出处</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </a>
          ) : null}

          {item.platform === 'WeChat_MP' && safeDirectUrl && (
            <WeChatQrPopover
              url={safeDirectUrl}
              sourceName={item.source_name}
              title={item.title}
            />
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onToggleUpvote(item.item_id)}
            className={`te-keycap inline-flex items-center gap-1 rounded-full border-2 border-slate-800 px-3 py-1 font-mono text-xs font-black transition ${
              hasUpvoted
                ? 'bg-[#FF5A26] text-white'
                : 'bg-slate-950 text-slate-100 hover:bg-[#FFB800] hover:text-[#1C1F26]'
            }`}
            title="硬核点赞"
          >
            <ArrowUp className="h-3.5 w-3.5" />
            <span>{item.upvote_count}</span>
          </button>
        </div>
      </div>
    </article>
  );
});
