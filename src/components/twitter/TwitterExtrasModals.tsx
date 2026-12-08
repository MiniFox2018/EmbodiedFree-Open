'use client';

import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  NotebookPen,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react';
import type { TwitterDigestBriefResult } from '@/lib/twitter/digest-brief';
import type { TwitterTweetItem } from '@/lib/twitter/types';

/* ============================================================================
 * Pure Client Helpers: Link Capsules, Thread Grouping, Batch Markdown Export
 * ============================================================================ */

export interface ExternalLinkBadge {
  url: string;
  label: string;
  kind: 'github' | 'arxiv' | 'huggingface' | 'web';
}

const SKIP_LINK_HOSTS = new Set([
  'x.com',
  'www.x.com',
  'mobile.x.com',
  'twitter.com',
  'www.twitter.com',
  'mobile.twitter.com',
  't.co',
  'pic.twitter.com',
  'pic.x.com',
]);

const URL_EXTRACT_RE = /https?:\/\/[^\s<>()]+/gi;

export function extractExternalLinkBadges(tweet: TwitterTweetItem): ExternalLinkBadge[] {
  const badges: ExternalLinkBadge[] = [];
  const seen = new Set<string>();

  const pushUrl = (rawUrl: string | undefined) => {
    if (!rawUrl) return;
    const clean = rawUrl.trim().replace(/[.,;:!?)\]"'»]+$/, '');
    if (!/^https?:\/\//i.test(clean)) return;
    try {
      const u = new URL(clean);
      const host = u.hostname.toLowerCase();
      if (SKIP_LINK_HOSTS.has(host)) return;
      const href = u.toString();
      if (seen.has(href)) return;
      seen.add(href);

      const cleanHost = host.replace(/^www\./, '');
      const segments = u.pathname.split('/').filter(Boolean);

      if (cleanHost === 'github.com') {
        const slug = segments.slice(0, 2).join('/');
        badges.push({
          url: href,
          kind: 'github',
          label: slug ? `GitHub · ${slug}` : 'GitHub',
        });
      } else if (cleanHost === 'arxiv.org' || cleanHost.endsWith('.arxiv.org')) {
        const paperId = segments[1] || segments[0] || '';
        badges.push({
          url: href,
          kind: 'arxiv',
          label: paperId ? `arXiv · ${paperId.replace(/\.pdf$/i, '')}` : 'arXiv 论文',
        });
      } else if (cleanHost === 'huggingface.co' || cleanHost === 'hf.co') {
        const slug = segments.slice(0, 2).join('/');
        badges.push({
          url: href,
          kind: 'huggingface',
          label: slug ? `HF · ${slug}` : 'HuggingFace',
        });
      } else {
        const pathTail = segments.length > 0 ? `/${segments[0]}` : '';
        const label = `${cleanHost}${pathTail}`.slice(0, 34);
        badges.push({
          url: href,
          kind: 'web',
          label,
        });
      }
    } catch {
      // ignore invalid URL
    }
  };

  for (const link of tweet.externalLinks || []) {
    pushUrl(link.url);
  }
  for (const m of (tweet.text || '').match(URL_EXTRACT_RE) || []) {
    pushUrl(m);
  }

  return badges.slice(0, 4);
}

export type TweetDisplayGroup =
  | { kind: 'single'; id: string; lead: TwitterTweetItem; tweets: [TwitterTweetItem] }
  | { kind: 'thread'; id: string; lead: TwitterTweetItem; tweets: TwitterTweetItem[] };

/**
 * Collapses same-author self-threads (matching conversationId or non-repost tweets
 * within 15 minutes when conversationId does not explicitly conflict) into an expandable
 * thread card across ALL sort modes, preserving the active sort ranking by emitting each
 * thread at the position of its highest-ranked post and ordering posts inside chronologically
 * (oldest -> newest) for natural 1/N -> N/N reading.
 */
export function groupConsecutiveSelfThreads(
  tweets: TwitterTweetItem[],
  enableGrouping = true
): TweetDisplayGroup[] {
  if (!enableGrouping || tweets.length <= 1) {
    return tweets.map((t) => ({ kind: 'single', id: `${t.accountHandle}:${t.id}`, lead: t, tweets: [t] }));
  }

  const SELF_THREAD_GAP_MS = 15 * 60 * 1000;
  const byAuthor = new Map<string, TwitterTweetItem[]>();
  for (const t of tweets) {
    if (t.isPinned || t.isRepost) continue;
    const key = `${t.accountHandle.toLowerCase()}::${t.authorHandle.toLowerCase()}`;
    const list = byAuthor.get(key);
    if (list) list.push(t);
    else byAuthor.set(key, [t]);
  }

  // Build chronological clusters per author and map each tweet key -> cluster object
  const tweetKeyToCluster = new Map<string, TwitterTweetItem[]>();
  for (const authorTweets of byAuthor.values()) {
    if (authorTweets.length < 2) continue;
    const chronological = [...authorTweets].sort(
      (a, b) => a.createdTimestamp - b.createdTimestamp || a.id.localeCompare(b.id)
    );
    let i = 0;
    while (i < chronological.length) {
      const cluster: TwitterTweetItem[] = [chronological[i]];
      let j = i + 1;
      while (j < chronological.length) {
        const prev = cluster[cluster.length - 1];
        const next = chronological[j];
        const sameConv = Boolean(
          prev.conversationId && next.conversationId && prev.conversationId === next.conversationId
        );
        const distinctConv = Boolean(
          prev.conversationId && next.conversationId && prev.conversationId !== next.conversationId
        );
        const closeInTime =
          Math.abs(next.createdTimestamp - prev.createdTimestamp) <= SELF_THREAD_GAP_MS;

        if (!sameConv && (distinctConv || !closeInTime)) break;
        cluster.push(next);
        j += 1;
      }
      if (cluster.length >= 2) {
        for (const item of cluster) {
          tweetKeyToCluster.set(`${item.accountHandle}:${item.id}`, cluster);
        }
      }
      i = j;
    }
  }

  // Emit groups in the exact input sort order so highest-ranked tweet anchors thread placement
  const groups: TweetDisplayGroup[] = [];
  const emittedClusters = new Set<TwitterTweetItem[]>();
  for (const t of tweets) {
    const tKey = `${t.accountHandle}:${t.id}`;
    const cluster = tweetKeyToCluster.get(tKey);
    if (cluster) {
      if (emittedClusters.has(cluster)) continue;
      emittedClusters.add(cluster);
      groups.push({
        kind: 'thread',
        id: `thread:${cluster[0].accountHandle}:${cluster[0].id}`,
        lead: cluster[0],
        tweets: cluster,
      });
    } else {
      groups.push({
        kind: 'single',
        id: tKey,
        lead: t,
        tweets: [t],
      });
    }
  }

  return groups;
}

export function buildBatchExportMarkdown(
  tweets: TwitterTweetItem[],
  scopeLabel: string
): string {
  const nowStr = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const lines: string[] = [
    `# X 推文精选合集（${tweets.length} 条）`,
    '',
    `> 来源范围：${scopeLabel} · 整理时间：${nowStr} UTC`,
    '',
  ];

  tweets.forEach((t, idx) => {
    const titleHead = t.article?.title
      ? `## ${idx + 1}. @${t.authorHandle} — ${t.article.title}`
      : `## ${idx + 1}. @${t.authorHandle}（${t.authorName}）`;
    const stats = [
      t.bookmarks ? `🔖 ${t.bookmarks}` : null,
      `❤️ ${t.likes}`,
      `🔁 ${t.retweets}`,
      t.views ? `👁️ ${t.views}` : null,
    ]
      .filter(Boolean)
      .join(' · ');

    lines.push(titleHead);
    lines.push(`- **时间**：${t.createdAt.slice(0, 16).replace('T', ' ')} UTC · **原推**：[查看原文](${t.url}) · ${stats}`);
    lines.push('');
    if (t.text) {
      lines.push(t.text.trim());
      lines.push('');
    }
    if (t.quote?.text) {
      lines.push(`> 引用 **@${t.quote.authorHandle}**：${t.quote.text.replace(/\n+/g, ' ').trim()} ([引用原文](${t.quote.url}))`);
      lines.push('');
    }
    const badges = extractExternalLinkBadges(t);
    if (badges.length > 0) {
      lines.push(`- **相关链接**：${badges.map((b) => `[${b.label}](${b.url})`).join(' · ')}`);
      lines.push('');
    }
    lines.push('---');
    lines.push('');
  });

  return lines.join('\n').trim() + '\n';
}

/* ============================================================================
 * Image Lightbox Modal
 * ============================================================================ */

export function TwitterImageLightboxModal({
  images,
  index,
  tweetUrl,
  onChangeIndex,
  onClose,
}: {
  images: Array<{ url: string; alt?: string }>;
  index: number;
  tweetUrl: string;
  onChangeIndex: (nextIndex: number) => void;
  onClose: () => void;
}) {
  const safeIdx = Math.max(0, Math.min(images.length - 1, index));
  const current = images[safeIdx];

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowLeft' && images.length > 1) {
        e.preventDefault();
        onChangeIndex((safeIdx - 1 + images.length) % images.length);
      } else if (e.key === 'ArrowRight' && images.length > 1) {
        e.preventDefault();
        onChangeIndex((safeIdx + 1) % images.length);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [images.length, safeIdx, onChangeIndex, onClose]);

  if (!current) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="推文图片大图预览"
      className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#1C1F26]/90 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      {/* Top Action Bar */}
      <div
        className="mb-3 flex w-full max-w-5xl items-center justify-between gap-3 rounded-2xl border-2 border-slate-700 bg-slate-900/95 px-4 py-2 text-xs font-extrabold text-slate-100"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 font-mono">
          <span className="rounded-full bg-[#007F83] px-2.5 py-0.5 text-[11px] font-black text-white">
            {safeIdx + 1} / {images.length}
          </span>
          {current.alt && (
            <span className="max-w-md truncate text-slate-300">{current.alt}</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <a
            href={current.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-950 px-2.5 py-1 font-mono text-[11px] font-bold text-slate-200 hover:border-[#007F83] hover:text-[#007F83]"
          >
            原图 <ExternalLink className="h-3 w-3" />
          </a>
          <a
            href={tweetUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-950 px-2.5 py-1 font-mono text-[11px] font-bold text-slate-200 hover:border-[#FF5A26] hover:text-[#FF5A26]"
          >
            原推 <ArrowUpRight className="h-3 w-3" />
          </a>
          <button
            type="button"
            aria-label="关闭大图预览"
            onClick={onClose}
            className="te-keycap rounded-full border-2 border-[#1C1F26] bg-[#FF5A26] p-1.5 text-white hover:bg-[#FFB800] hover:text-[#1C1F26]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Main Image Stage */}
      <div
        className="relative flex max-h-[82vh] w-full max-w-5xl items-center justify-center"
        onClick={(e) => e.stopPropagation()}
      >
        {images.length > 1 && (
          <button
            type="button"
            aria-label="上一张图片"
            onClick={() => onChangeIndex((safeIdx - 1 + images.length) % images.length)}
            className="te-keycap absolute left-2 z-10 rounded-full border-2 border-[#1C1F26] bg-slate-900/90 p-2 text-slate-100 hover:bg-[#FFB800] hover:text-[#1C1F26]"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
        )}

        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={current.url}
          alt={current.alt || '推文高清大图'}
          referrerPolicy="no-referrer"
          className="max-h-[80vh] max-w-full rounded-2xl border-2 border-slate-700 bg-black object-contain shadow-2xl"
        />

        {images.length > 1 && (
          <button
            type="button"
            aria-label="下一张图片"
            onClick={() => onChangeIndex((safeIdx + 1) % images.length)}
            className="te-keycap absolute right-2 z-10 rounded-full border-2 border-[#1C1F26] bg-slate-900/90 p-2 text-slate-100 hover:bg-[#FFB800] hover:text-[#1C1F26]"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        )}
      </div>

      {images.length > 1 && (
        <p className="mt-2 font-mono text-[11px] font-bold text-slate-300">
          ← / → 切换图片 · Esc 关闭
        </p>
      )}
    </div>
  );
}

/* ============================================================================
 * On-Demand Hotspot Digest Brief Modal
 * ============================================================================ */

export function TwitterDigestBriefModal({
  open,
  loading,
  brief,
  error,
  onClose,
  onRegenerate,
}: {
  open: boolean;
  loading: boolean;
  brief: TwitterDigestBriefResult | null;
  error: string;
  onClose: () => void;
  onRegenerate: (forceLocal?: boolean) => void;
}) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleCopy = async () => {
    if (!brief) return;
    try {
      await navigator.clipboard.writeText(brief.markdown);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleDownload = () => {
    if (!brief) return;
    const blob = new Blob([brief.markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${brief.title.replace(/[^\w\u4e00-\u9fff.-]+/g, '_')}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="X 当期热点简报"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1C1F26]/70 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="brutalist-shadow-lg flex max-h-[86vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border-2 border-slate-800 bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="h-1.5 w-full bg-gradient-to-r from-[#FF5A26] via-[#FFB800] to-[#007F83]" />

        {/* Modal Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-slate-800 bg-slate-950 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-[#FFB800]" />
            <h2 className="text-sm font-black text-slate-100">
              {brief ? brief.title : '正在生成 X 热点简报...'}
            </h2>
            {brief && (
              <span className="rounded-full border border-[#007F83]/50 bg-[#007F83]/15 px-2 py-0.5 font-mono text-[10px] font-black text-[#007F83]">
                {brief.engine === 'gemini'
                  ? 'Gemini 提炼'
                  : brief.engine === 'deepseek'
                    ? 'DeepSeek 提炼'
                    : '本地高信号聚类'}
              </span>
            )}
          </div>
          <button
            type="button"
            aria-label="关闭简报弹窗"
            onClick={onClose}
            className="te-keycap rounded-full border-2 border-slate-800 bg-slate-900 p-1.5 text-slate-200 hover:bg-[#FF5A26] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {loading ? (
            <div className="py-12 text-center">
              <Loader2 className="mx-auto mb-3 h-7 w-7 animate-spin text-[#007F83]" />
              <p className="font-mono text-xs font-extrabold text-slate-300">
                正在按收藏密度、具身相关度与论文开源信号汇总当期热点...
              </p>
            </div>
          ) : error ? (
            <div className="rounded-2xl border-2 border-[#FF5A26] bg-[#FF5A26]/10 p-4 text-xs font-extrabold text-[#FF5A26]">
              <div className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            </div>
          ) : brief ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] font-bold text-slate-400">
                <span className="rounded-full border border-slate-700 bg-slate-950 px-2.5 py-0.5 text-slate-200">
                  范围：{brief.scopeLabel}
                </span>
                <span className="rounded-full border border-[#007F83]/40 bg-[#007F83]/15 px-2.5 py-0.5 text-[#007F83]">
                  精选 {brief.selectedCount} / {brief.sourceCount} 条
                </span>
                <span className="rounded-full border border-slate-700 bg-slate-950 px-2.5 py-0.5 text-slate-300">
                  🦾 具身 {brief.embodiedCount} · 💻 开源/论文 {brief.codePaperCount}
                </span>
              </div>

              <pre className="whitespace-pre-wrap break-words rounded-2xl border-2 border-slate-800 bg-slate-950 p-4 font-mono text-xs leading-relaxed text-slate-200">
                {brief.markdown}
              </pre>
            </div>
          ) : null}
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t-2 border-slate-800 bg-slate-950 px-5 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={loading}
              onClick={() => onRegenerate(false)}
              className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-[11px] font-extrabold text-slate-200 transition hover:border-[#007F83] hover:text-[#007F83] disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
              重新生成
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => onRegenerate(true)}
              title="不调用外部 LLM，直接按高信号规则极速聚类"
              className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-[11px] font-bold text-slate-400 transition hover:border-[#007F83] hover:text-slate-100 disabled:opacity-50"
            >
              <FileText className="h-3 w-3" />
              本地规则版
            </button>
          </div>

          {brief && !loading && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="inline-flex items-center gap-1 rounded-full border-2 border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-extrabold text-slate-200 transition hover:border-[#007F83] hover:text-[#007F83]"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-[#007F83]" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? '已复制' : '复制 Markdown'}
              </button>
              <button
                type="button"
                onClick={handleDownload}
                className="inline-flex items-center gap-1 rounded-full border-2 border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-extrabold text-slate-200 transition hover:border-[#007F83] hover:text-[#007F83]"
              >
                <Download className="h-3.5 w-3.5" />
                下载 .md
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
