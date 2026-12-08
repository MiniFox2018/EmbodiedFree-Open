'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  AtSign,
  BadgeCheck,
  Bookmark,
  CalendarDays,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Film,
  FolderOpen,
  GitBranch,
  Globe,
  Heart,
  History,
  Keyboard,
  Languages,
  Link2,
  Loader2,
  MapPin,
  MessageCircle,
  NotebookPen,
  Pause,
  Pin,
  Play,
  Plus,
  RefreshCw,
  Repeat2,
  RotateCcw,
  Search,
  Sparkles,
  Square,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { fetchAdminJson } from '@/lib/admin-client';
import { IS_STATIC_DEMO } from '@/lib/static-demo-mode';
import {
  TranslationScope,
  useChromeTranslator,
  useLiveTranslation,
} from '@/lib/digest/useChromeTranslator';
import {
  ReadStatusDotButton,
  ReadingToolbarControls,
  readCardDimClass,
} from '@/components/reading/ReadingControls';
import {
  encodeReadKeysAttr,
  useAutoMarkRead,
  useReadState,
  useSessionReadKeepAlive,
} from '@/lib/read-state/client';
import { twitterReadKey } from '@/lib/read-state/keys';
import type { TwitterDigestBriefResult } from '@/lib/twitter/digest-brief';
import type {
  TwitterAccountSummary,
  TwitterMediaItem,
  TwitterStreamFilter,
  TwitterStreamPayload,
  TwitterStreamSort,
  TwitterTweetItem,
} from '@/lib/twitter/types';
import {
  buildBatchExportMarkdown,
  extractExternalLinkBadges,
  groupConsecutiveSelfThreads,
  TwitterDigestBriefModal,
  TwitterImageLightboxModal,
  type TweetDisplayGroup,
} from './TwitterExtrasModals';

interface TwitterStreamViewProps {
  initialAccount?: string | null;
  onAccountChange?: (account: string | null) => void;
  initialDay?: string | null;
  onDayChange?: (day: string | null) => void;
  initialTweetId?: string | null;
}

interface TwitterViewFilters {
  account: string | null;
  category: string;
  day: string | null;
  query: string;
  filter: TwitterStreamFilter;
  sort: TwitterStreamSort;
}

const INITIAL_TWEET_COUNT = 40;
const TWITTER_PREFS_STORAGE_KEY = 'embodiedfree_twitter_prefs_v1';
const VALID_STREAM_FILTERS = new Set<TwitterStreamFilter>([
  'all',
  'embodied',
  'code_paper',
  'links',
  'media',
  'video',
  'article',
  'highlights',
]);
const VALID_STREAM_SORTS = new Set<TwitterStreamSort>([
  'latest',
  'bookmarks',
  'signal',
  'likes',
  'views',
]);
const WEEKDAY_HEADERS_MON_FIRST = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'] as const;

function calendarHeatClasses(count: number, maxCount: number): { cell: string; badge: string } {
  if (count <= 0) {
    return {
      cell: 'border-slate-800/60 bg-slate-900/40 text-slate-500 hover:border-slate-700 hover:text-slate-300',
      badge: 'bg-slate-800/60 text-slate-500',
    };
  }
  const ratio = count / Math.max(1, maxCount);
  if (ratio >= 0.72) {
    return {
      cell: 'border-[#007F83] bg-[#007F83]/20 text-slate-100 hover:border-[#FFB800]',
      badge: 'bg-[#FFB800] text-[#1C1F26]',
    };
  }
  if (ratio >= 0.42) {
    return {
      cell: 'border-[#007F83]/70 bg-[#007F83]/12 text-slate-100 hover:border-[#007F83]',
      badge: 'bg-[#007F83]/25 text-[#007F83]',
    };
  }
  if (ratio >= 0.16) {
    return {
      cell: 'border-[#007F83]/40 bg-[#007F83]/5 text-slate-200 hover:border-[#007F83]',
      badge: 'bg-[#007F83]/15 text-[#007F83]',
    };
  }
  return {
    cell: 'border-slate-800 bg-slate-900 text-slate-200 hover:border-[#007F83]',
    badge: 'bg-[#007F83]/15 text-[#007F83]',
  };
}

function mondayColumnFromDay(day: string): number {
  const [y, m, d] = day.split('-').map(Number);
  if (!y || !m || !d) return 0;
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun..6=Sat
  return (dow + 6) % 7;
}

function formatMonthDayZh(day?: string): string {
  if (!day) return '下月1日';
  const [, m, d] = day.split('-').map(Number);
  if (!m || !d) return day;
  return `${m}月${d}日`;
}

function postTwitterAction(body: Record<string, unknown>) {
  return fetchAdminJson('/api/twitter', { ...body, includePayload: false });
}

const INTERVAL_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 60, label: '每 1 小时' },
  { value: 120, label: '每 2 小时' },
  { value: 240, label: '每 4 小时' },
  { value: 360, label: '每 6 小时' },
  { value: 720, label: '每 12 小时' },
  { value: 1440, label: '每天一次' },
];

const BJ_DATETIME_FMT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const BJ_SHORT_DATE_FMT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  month: '2-digit',
  day: '2-digit',
});

function formatBeijingDateTime(iso?: string): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso.slice(0, 16);
  return BJ_DATETIME_FMT.format(dt).replace(', ', ' ');
}

function formatBeijingShortDate(iso?: string): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '—';
  const now = new Date();
  const year = dt.getUTCFullYear();
  const shortMd = BJ_SHORT_DATE_FMT.format(dt);
  return year === now.getUTCFullYear() ? shortMd : `${year}-${shortMd}`;
}

function formatRelativeAge(tsMs: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - tsMs) / 1000));
  if (diffSec < 60) return '刚刚';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins} 分钟前`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} 天前`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months} 个月前`;
  return `${Math.floor(months / 12)} 年前`;
}

function formatCompactNum(num?: number): string {
  if (num === undefined || num === null || !Number.isFinite(num)) return '0';
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return String(num);
}

function engineBadgeLabel(engine: TwitterTweetItem['sourceEngine']): string {
  switch (engine) {
    case 'x-api-v2':
      return 'X API v2';
    case 'x-ssr-direct':
      return 'X 极速直连';
    case 'jina-fxtwitter':
      return '实时直连';
    case 'jina-syndication-cdn':
      return '实时 CDN';
    case 'jina-html':
      return '实时快照';
    case 'twitter-syndication':
      return '官方同步';
    default:
      return 'X 同步';
  }
}

function AccountAvatar({
  src,
  name,
  handle,
  size = 'md',
}: {
  src?: string;
  name: string;
  handle: string;
  size?: 'sm' | 'md' | 'lg';
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [src]);
  const dim =
    size === 'sm' ? 'h-7 w-7 text-[11px]' : size === 'lg' ? 'h-12 w-12 text-base' : 'h-9 w-9 text-xs';
  const initials = (name || handle || 'X')
    .replace(/^@+/, '')
    .trim()
    .slice(0, 2)
    .toUpperCase();

  if (!src || failed) {
    return (
      <span
        className={`inline-flex shrink-0 items-center justify-center rounded-full border-2 border-[#1C1F26] bg-[#007F83] font-mono font-black text-white ${dim}`}
      >
        {initials}
      </span>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={name || handle}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`shrink-0 rounded-full border-2 border-[#1C1F26] bg-slate-800 object-cover ${dim}`}
    />
  );
}

/** Renders tweet text with clickable URLs, @mentions, and #hashtags */
function RichTweetText({ text }: { text: string }) {
  const tokens = useMemo(() => {
    const parts: Array<{ type: 'text' | 'url' | 'mention' | 'hashtag'; value: string }> = [];
    const re = /(https?:\/\/[^\s<>()]+)|(@[A-Za-z0-9_]{1,15})|(#[A-Za-z0-9_\u4e00-\u9fff]+)/g;
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      if (m.index > last) {
        parts.push({ type: 'text', value: text.slice(last, m.index) });
      }
      if (m[1]) {
        const cleanUrl = m[1].replace(/[.,!?;:)\]]+$/, '');
        const trailing = m[1].slice(cleanUrl.length);
        parts.push({ type: 'url', value: cleanUrl });
        if (trailing) parts.push({ type: 'text', value: trailing });
      } else if (m[2]) {
        parts.push({ type: 'mention', value: m[2] });
      } else if (m[3]) {
        parts.push({ type: 'hashtag', value: m[3] });
      }
      last = m.index + m[0].length;
    }
    if (last < text.length) {
      parts.push({ type: 'text', value: text.slice(last) });
    }
    return parts;
  }, [text]);

  return (
    <p className="whitespace-pre-wrap break-words text-[14px] leading-relaxed text-slate-100">
      {tokens.map((tok, idx) => {
        if (tok.type === 'url') {
          const display = tok.value.replace(/^https?:\/\/(?:www\.)?/i, '').slice(0, 52);
          return (
            <a
              key={idx}
              href={tok.value}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-[#007F83] underline decoration-[#007F83]/45 underline-offset-2 hover:text-[#FF5A26]"
            >
              {display}
              {tok.value.replace(/^https?:\/\/(?:www\.)?/i, '').length > 52 ? '…' : ''}
            </a>
          );
        }
        if (tok.type === 'mention') {
          const handle = tok.value.slice(1);
          return (
            <a
              key={idx}
              href={`https://x.com/${handle}`}
              target="_blank"
              rel="noopener noreferrer"
              className="font-bold text-[#007F83] hover:text-[#FF5A26] hover:underline"
            >
              {tok.value}
            </a>
          );
        }
        if (tok.type === 'hashtag') {
          const tag = tok.value.slice(1);
          return (
            <a
              key={idx}
              href={`https://x.com/hashtag/${encodeURIComponent(tag)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-[#007F83] hover:text-[#FF5A26] hover:underline"
            >
              {tok.value}
            </a>
          );
        }
        return <React.Fragment key={idx}>{tok.value}</React.Fragment>;
      })}
    </p>
  );
}

function AutoPlayTweetVideo({
  item,
  tweetUrl,
  autoPlay,
  onInteract,
}: {
  item: TwitterMediaItem;
  tweetUrl: string;
  autoPlay: boolean;
  onInteract?: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const programmaticPlayRef = useRef(false);
  const [manualPlay, setManualPlay] = useState(false);
  const [videoError, setVideoError] = useState(false);

  useEffect(() => {
    setManualPlay(false);
    setVideoError(false);
    programmaticPlayRef.current = false;
  }, [item.url]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !autoPlay || videoError) return;
    if (typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries[0]?.isIntersecting;
        if (visible) {
          if (el.paused) {
            programmaticPlayRef.current = true;
            void el.play().catch(() => {
              programmaticPlayRef.current = false;
            });
          }
        } else {
          programmaticPlayRef.current = false;
          if (!el.paused) el.pause();
        }
      },
      { threshold: 0.45 }
    );
    observer.observe(el);
    return () => {
      observer.disconnect();
      programmaticPlayRef.current = false;
      if (!el.paused) el.pause();
    };
  }, [autoPlay, item.url, videoError]);

  if (videoError) {
    return (
      <button
        type="button"
        onClick={() => {
          onInteract?.();
          window.open(tweetUrl, '_blank', 'noopener,noreferrer');
        }}
        className="group relative block w-full text-left"
      >
        {item.thumbnailUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={item.thumbnailUrl}
            alt={item.altText || '推文视频封面'}
            referrerPolicy="no-referrer"
            loading="lazy"
            className="max-h-[360px] w-full object-cover transition group-hover:opacity-90"
          />
        ) : (
          <div className="flex h-44 w-full items-center justify-center bg-slate-900">
            <Film className="h-8 w-8 text-[#007F83]" />
          </div>
        )}
        <div className="absolute inset-0 flex items-center justify-center bg-black/30 transition group-hover:bg-black/40">
          <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-[#1C1F26] bg-[#1C1F26]/90 px-3.5 py-1.5 font-mono text-xs font-black text-white shadow-[2px_2px_0px_#FF5A26]">
            <ExternalLink className="h-3.5 w-3.5" />
            在 X 原推观看视频
          </span>
        </div>
      </button>
    );
  }

  if (autoPlay || manualPlay) {
    return (
      <video
        ref={videoRef}
        src={item.url}
        poster={item.thumbnailUrl}
        controls
        muted={autoPlay && !manualPlay}
        autoPlay={manualPlay}
        playsInline
        loop={item.type === 'gif' || autoPlay}
        preload="metadata"
        onPlay={() => {
          if (programmaticPlayRef.current) {
            programmaticPlayRef.current = false;
            return;
          }
          onInteract?.();
        }}
        onVolumeChange={(e) => {
          if (!e.currentTarget.muted) {
            onInteract?.();
          }
        }}
        onError={() => {
          programmaticPlayRef.current = false;
          setVideoError(true);
        }}
        className="max-h-[420px] w-full bg-black object-contain"
      />
    );
  }

  return (
    <button
      type="button"
      onClick={() => {
        setManualPlay(true);
        onInteract?.();
      }}
      className="group relative block w-full text-left"
    >
      {item.thumbnailUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={item.thumbnailUrl}
          alt={item.altText || '推文视频封面'}
          referrerPolicy="no-referrer"
          loading="lazy"
          className="max-h-[360px] w-full object-cover transition group-hover:opacity-90"
        />
      ) : (
        <div className="flex h-44 w-full items-center justify-center bg-slate-900">
          <Film className="h-8 w-8 text-[#007F83]" />
        </div>
      )}
      <div className="absolute inset-0 flex items-center justify-center bg-black/25 transition group-hover:bg-black/35">
        <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-[#1C1F26] bg-[#FF5A26] px-3.5 py-1.5 font-mono text-xs font-black text-white shadow-[2px_2px_0px_#1C1F26]">
          <Play className="h-3.5 w-3.5 fill-current" />
          {item.type === 'gif'
            ? '播放 GIF'
            : item.durationSec
              ? `播放视频 · ${Math.round(item.durationSec)}s`
              : '播放视频'}
        </span>
      </div>
    </button>
  );
}

function TweetMediaGallery({
  media,
  tweetUrl,
  autoPlayVideo,
  onInteract,
  onOpenLightbox,
}: {
  media: TwitterMediaItem[];
  tweetUrl: string;
  autoPlayVideo?: boolean;
  onInteract?: () => void;
  onOpenLightbox?: (images: Array<{ url: string; alt?: string }>, index: number, tweetUrl: string) => void;
}) {
  const photoEntries = useMemo(
    () =>
      (media || [])
        .slice(0, 4)
        .filter((m) => m.type === 'photo')
        .map((m) => ({ url: m.url, alt: m.altText })),
    [media]
  );

  if (!media || media.length === 0) return null;

  const gridCols = media.length === 1 ? 'grid-cols-1' : 'grid-cols-2';
  let photoCursor = -1;

  return (
    <div className={`mt-3 grid gap-2 ${gridCols}`}>
      {media.slice(0, 4).map((item, idx) => {
        if (item.type === 'video' || item.type === 'gif') {
          const isMp4 = /\.mp4(?:$|\?)/i.test(item.url);
          return (
            <div
              key={`${item.url}-${idx}`}
              className="relative overflow-hidden rounded-xl border-2 border-slate-800 bg-slate-950"
            >
              {isMp4 ? (
                <AutoPlayTweetVideo
                  item={item}
                  tweetUrl={tweetUrl}
                  autoPlay={Boolean(autoPlayVideo)}
                  onInteract={onInteract}
                />
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    onInteract?.();
                    window.open(tweetUrl, '_blank', 'noopener,noreferrer');
                  }}
                  className="group relative block w-full text-left"
                >
                  {item.thumbnailUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={item.thumbnailUrl}
                      alt={item.altText || '推文视频封面'}
                      referrerPolicy="no-referrer"
                      loading="lazy"
                      className="max-h-[360px] w-full object-cover transition group-hover:opacity-90"
                    />
                  ) : (
                    <div className="flex h-44 w-full items-center justify-center bg-slate-900">
                      <Film className="h-8 w-8 text-[#007F83]" />
                    </div>
                  )}
                  <div className="absolute inset-0 flex items-center justify-center bg-black/25 transition group-hover:bg-black/35">
                    <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-[#1C1F26] bg-[#FF5A26] px-3.5 py-1.5 font-mono text-xs font-black text-white shadow-[2px_2px_0px_#1C1F26]">
                      <Play className="h-3.5 w-3.5 fill-current" />
                      {item.type === 'gif'
                        ? '播放 GIF'
                        : item.durationSec
                          ? `播放视频 · ${Math.round(item.durationSec)}s`
                          : '播放视频'}
                    </span>
                  </div>
                </button>
              )}
            </div>
          );
        }

        photoCursor += 1;
        const currentPhotoIdx = photoCursor;
        if (onOpenLightbox) {
          return (
            <button
              key={`${item.url}-${idx}`}
              type="button"
              onClick={() => {
                onInteract?.();
                onOpenLightbox(photoEntries, currentPhotoIdx, tweetUrl);
              }}
              title="点击查看大图"
              className="group relative block w-full overflow-hidden rounded-xl border-2 border-slate-800 bg-slate-950 text-left focus:border-[#007F83] focus:outline-none"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={item.url}
                alt={item.altText || '推文图片'}
                referrerPolicy="no-referrer"
                loading="lazy"
                className={`w-full object-cover transition duration-200 group-hover:scale-[1.01] ${
                  media.length === 1 ? 'max-h-[420px]' : 'h-48'
                }`}
              />
              <span className="pointer-events-none absolute bottom-2 right-2 rounded-full border border-[#1C1F26] bg-[#1C1F26]/75 px-2 py-0.5 font-mono text-[10px] font-bold text-white opacity-0 transition group-hover:opacity-100">
                点击放大
              </span>
            </button>
          );
        }

        return (
          <a
            key={`${item.url}-${idx}`}
            href={item.url}
            target="_blank"
            rel="noopener noreferrer"
            className="group block overflow-hidden rounded-xl border-2 border-slate-800 bg-slate-950"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={item.url}
              alt={item.altText || '推文图片'}
              referrerPolicy="no-referrer"
              loading="lazy"
              className={`w-full object-cover transition duration-200 group-hover:scale-[1.01] ${
                media.length === 1 ? 'max-h-[420px]' : 'h-48'
              }`}
            />
          </a>
        );
      })}
    </div>
  );
}

function TweetTranslation({ text, label, className }: { text: string; label?: string; className: string }) {
  const translation = useLiveTranslation(text);
  if (!translation) return null;
  return (
    <div className={className}>
      {label && (
        <div className="mb-0.5 font-mono text-[10px] font-black text-[#007F83]">{label}</div>
      )}
      <span className="whitespace-pre-wrap break-words">{translation}</span>
    </div>
  );
}

function formatSingleTweetForNote(tweet: TwitterTweetItem, heading?: string): string {
  const parts: string[] = [];
  if (heading) parts.push(heading);
  if (tweet.article?.title) {
    parts.push(`**${tweet.article.title}**`);
    if (tweet.article.previewText) parts.push(tweet.article.previewText.trim());
  }
  if (tweet.text && (!tweet.article?.previewText || tweet.text.trim() !== tweet.article.previewText.trim())) {
    parts.push(tweet.text.trim());
  }
  if (tweet.quote?.text) {
    parts.push(
      `> 引用 **@${tweet.quote.authorHandle}**：${tweet.quote.text.trim()}${
        tweet.quote.url ? ` ([引用原文](${tweet.quote.url}))` : ''
      }`
    );
  }
  const links = extractExternalLinkBadges(tweet);
  if (links.length > 0) {
    parts.push(`相关链接：${links.map((l) => `[${l.label}](${l.url})`).join(' · ')}`);
  }
  return parts.filter(Boolean).join('\n\n');
}

function collectImagesFromTweets(tweets: TwitterTweetItem[]): Array<{ url: string; alt?: string }> {
  const seen = new Set<string>();
  const images: Array<{ url: string; alt?: string }> = [];
  const pushImg = (rawUrl?: string, alt?: string) => {
    const url = (rawUrl || '').trim();
    if (!url || !/^https?:\/\//i.test(url) || seen.has(url)) return;
    seen.add(url);
    images.push({ url, alt });
  };
  for (const t of tweets) {
    if (t.article?.coverUrl) pushImg(t.article.coverUrl, t.article.title);
    for (const m of t.media || []) {
      if (m.type === 'photo') pushImg(m.url, m.altText || `@${t.authorHandle} 配图`);
      else if (m.thumbnailUrl) pushImg(m.thumbnailUrl, m.altText || `@${t.authorHandle} 视频封面`);
    }
    for (const qm of t.quote?.media || []) {
      if (qm.type === 'photo') pushImg(qm.url, qm.altText || `@${t.quote?.authorHandle || t.authorHandle} 引用配图`);
      else if (qm.thumbnailUrl) pushImg(qm.thumbnailUrl, qm.altText || '引用视频封面');
    }
  }
  return images;
}

function buildQuickCapturePayloadForTweet(
  tweet: TwitterTweetItem,
  threadTweets?: TwitterTweetItem[]
) {
  const isThread = Boolean(threadTweets && threadTweets.length > 1);
  const allTweets = isThread && threadTweets ? threadTweets : [tweet];
  const lead = allTweets[0] || tweet;

  const fullContent = isThread
    ? allTweets
        .map((item, idx) =>
          formatSingleTweetForNote(
            item,
            `### 串推 ${idx + 1}/${allTweets.length} · ${formatBeijingDateTime(item.createdAt)} ([原推](${item.url}))`
          )
        )
        .join('\n\n---\n\n')
    : formatSingleTweetForNote(tweet);

  const images = collectImagesFromTweets(allTweets);
  const baseTitle = lead.article?.title
    ? lead.article.title
    : `@${lead.authorHandle}: ${(lead.text || '').replace(/\s+/g, ' ').slice(0, 56)}`;

  return {
    title: isThread ? `${baseTitle}（串推 ${allTweets.length} 条）` : baseTitle,
    url: lead.article?.url || lead.url,
    summary: (lead.article?.previewText || lead.text || '').slice(0, 400),
    fullContent,
    images: images.length > 0 ? images : undefined,
    sourceLabel: isThread
      ? `02 推特串推 · @${lead.authorHandle} (${allTweets.length} 条)`
      : `02 推特 · @${tweet.authorHandle}`,
    suggestedTags: ['推特精选', ...(isThread ? ['串推'] : []), lead.authorHandle],
    defaultTarget: 'note' as const,
    defaultGroup: '具身智能',
  };
}

function TweetCard({
  tweet,
  translatorEnabled,
  onSelectAccount,
  onOpenLightbox,
  isFocused,
  isUnread,
  dimReadItems,
  autoPlayVideo,
  onToggleRead,
  onMarkRead,
  hoverProps,
  readKeysAttr,
  selectMode,
  isSelected,
  onToggleSelect,
  threadPositionLabel,
  embeddedInThread,
  captureThreadTweets,
}: {
  tweet: TwitterTweetItem;
  translatorEnabled: boolean;
  onSelectAccount: (accountKey: string) => void;
  onOpenLightbox?: (images: Array<{ url: string; alt?: string }>, index: number, tweetUrl: string) => void;
  isFocused?: boolean;
  isUnread?: boolean;
  dimReadItems?: boolean;
  autoPlayVideo?: boolean;
  onToggleRead?: () => void;
  onMarkRead?: () => void;
  hoverProps?: { onMouseEnter?: () => void; onMouseLeave?: () => void };
  readKeysAttr?: string;
  selectMode?: boolean;
  isSelected?: boolean;
  onToggleSelect?: (tweet: TwitterTweetItem) => void;
  threadPositionLabel?: string;
  embeddedInThread?: boolean;
  captureThreadTweets?: TwitterTweetItem[];
}) {
  const [textExpanded, setTextExpanded] = useState(false);
  const externalBadges = useMemo(() => extractExternalLinkBadges(tweet), [tweet]);
  const isLongBody = useMemo(() => {
    if (!tweet.text || tweet.article) return false;
    const lineCount = tweet.text.split('\n').length;
    return tweet.text.length > 420 || lineCount > 8;
  }, [tweet.text, tweet.article]);
  const isRead = isUnread === false;
  const dimCls = embeddedInThread ? '' : readCardDimClass(isRead, Boolean(dimReadItems));

  return (
    <article
      data-tweet-id={tweet.id}
      data-read-keys={embeddedInThread ? undefined : readKeysAttr}
      data-read-unread={embeddedInThread ? undefined : isUnread ? '1' : '0'}
      onMouseEnter={embeddedInThread ? undefined : hoverProps?.onMouseEnter}
      onMouseLeave={embeddedInThread ? undefined : hoverProps?.onMouseLeave}
      className={
        embeddedInThread
          ? `rounded-xl border border-slate-800/80 bg-slate-950/70 p-3.5 transition ${
              isFocused ? 'border-[#FFB800] ring-2 ring-[#FFB800]/60' : 'hover:border-[#007F83]/60'
            }`
          : `brutalist-shadow-sm rounded-2xl border-2 bg-slate-900 p-4 transition ${
              isFocused
                ? 'border-[#FFB800] ring-2 ring-[#FFB800]/60'
                : isSelected
                  ? 'border-[#007F83] ring-2 ring-[#007F83]/45'
                  : 'border-slate-800 hover:border-[#007F83]'
            } ${dimCls}`
      }
    >
      {/* Context header: Pinned / Repost / Thread / Unread */}
      {(tweet.isPinned || tweet.isRepost || threadPositionLabel || isUnread) && (
        <div className="mb-2 flex flex-wrap items-center gap-2 font-mono text-[11px] font-extrabold text-slate-400">
          {isUnread && !embeddedInThread && (
            <span className="inline-flex items-center gap-1 rounded-full border border-[#007F83]/60 bg-[#007F83]/15 px-2 py-0.5 text-[10px] font-black text-[#007F83]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#FF5A26]" />
              NEW
            </span>
          )}
          {threadPositionLabel && (
            <span className="inline-flex items-center gap-1 rounded-full border border-[#007F83]/50 bg-[#007F83]/15 px-2 py-0.5 text-[10px] font-black text-[#007F83]">
              🧵 {threadPositionLabel}
            </span>
          )}
          {tweet.isPinned && (
            <span className="inline-flex items-center gap-1 rounded-full border border-[#FFB800]/60 bg-[#FFB800]/15 px-2 py-0.5 text-[#D97706] dark:text-[#FFD147]">
              <Pin className="h-3 w-3" />
              置顶推文
            </span>
          )}
          {tweet.isRepost && (
            <span className="inline-flex items-center gap-1 rounded-full border border-[#007F83]/40 bg-[#007F83]/10 px-2 py-0.5 text-[#007F83]">
              <Repeat2 className="h-3 w-3" />@{tweet.repostedByHandle || tweet.accountHandle} 转推
            </span>
          )}
        </div>
      )}

      {/* Author Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          {selectMode && onToggleSelect && (
            <button
              type="button"
              role="checkbox"
              aria-checked={Boolean(isSelected)}
              aria-label={`选择 @${tweet.authorHandle} 的推文`}
              onClick={() => onToggleSelect(tweet)}
              className={`mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border-2 transition ${
                isSelected
                  ? 'border-[#1C1F26] bg-[#007F83] text-white'
                  : 'border-slate-700 bg-slate-950 text-transparent hover:border-[#007F83]'
              }`}
            >
              <Check className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => onSelectAccount(tweet.accountHandle)}
            className="group flex min-w-0 items-center gap-2.5 text-left"
          >
            <AccountAvatar
              src={tweet.authorAvatar}
              name={tweet.authorName}
              handle={tweet.authorHandle}
              size={embeddedInThread ? 'sm' : 'md'}
            />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="truncate text-sm font-black text-slate-100 group-hover:text-[#007F83]">
                  {tweet.authorName}
                </span>
                {tweet.authorVerified && (
                  <BadgeCheck className="h-4 w-4 shrink-0 text-[#007F83]" />
                )}
                <span className="truncate font-mono text-xs font-bold text-slate-400">
                  @{tweet.authorHandle}
                </span>
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[11px] font-semibold text-slate-400">
                <span>{formatBeijingDateTime(tweet.createdAt)}</span>
                <span>·</span>
                <span className="text-[#007F83]">{formatRelativeAge(tweet.createdTimestamp)}</span>
                {tweet.isNoteTweet && (
                  <span className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0 text-[10px] font-bold text-slate-300">
                    长推
                  </span>
                )}
                {tweet.article && (
                  <span className="inline-flex items-center gap-0.5 rounded border border-[#FF5A26]/40 bg-[#FF5A26]/10 px-1.5 py-0 text-[10px] font-bold text-[#FF5A26]">
                    <FileText className="h-2.5 w-2.5" />X 长文
                  </span>
                )}
              </div>
            </div>
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {!embeddedInThread && onToggleRead && (
            <ReadStatusDotButton isRead={isRead} onToggle={onToggleRead} />
          )}
          <a
            href={tweet.url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => onMarkRead?.()}
            title="在 X / Twitter 查看原推文"
            className="inline-flex shrink-0 items-center gap-1 rounded-full border border-slate-700 bg-slate-950 px-2.5 py-1 font-mono text-[11px] font-extrabold text-slate-300 transition hover:border-[#007F83] hover:text-[#007F83]"
          >
            原推
            <ArrowUpRight className="h-3 w-3" />
          </a>
        </div>
      </div>

      {/* Article Banner Card when wrapping an X Article */}
      {tweet.article && (
        <a
          href={tweet.article.url || tweet.url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => onMarkRead?.()}
          className="mt-3 block overflow-hidden rounded-xl border-2 border-[#007F83]/50 bg-slate-950 transition hover:border-[#FF5A26]"
        >
          {tweet.article.coverUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={tweet.article.coverUrl}
              alt={tweet.article.title}
              referrerPolicy="no-referrer"
              loading="lazy"
              className="max-h-56 w-full object-cover"
            />
          )}
          <div className="p-3">
            <div className="flex items-center gap-1.5 font-mono text-[10px] font-black uppercase text-[#FF5A26]">
              <FileText className="h-3 w-3" />
              <span>X ARTICLE // 专栏长文</span>
            </div>
            <div className="mt-1 text-sm font-black text-slate-100">
              {tweet.article.title}
            </div>
            {tweet.article.previewText && (
              <p className="mt-1 line-clamp-3 text-xs leading-relaxed text-slate-300">
                {tweet.article.previewText}
              </p>
            )}
          </div>
        </a>
      )}

      {/* Main Tweet Body (with graceful folding for long NoteTweets) */}
      {tweet.text && !tweet.article && (
        <div className="mt-3 space-y-2">
          <div className="relative">
            <div
              className={
                isLongBody && !textExpanded
                  ? 'max-h-[215px] overflow-hidden'
                  : undefined
              }
            >
              <RichTweetText text={tweet.text} />
            </div>
            {isLongBody && !textExpanded && (
              <div className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-slate-900 via-slate-900/75 to-transparent" />
            )}
          </div>
          {isLongBody && (
            <button
              type="button"
              onClick={() => {
                setTextExpanded((v) => !v);
                onMarkRead?.();
              }}
              className="inline-flex items-center gap-1 rounded-full border border-[#007F83]/50 bg-[#007F83]/10 px-2.5 py-0.5 font-mono text-[11px] font-extrabold text-[#007F83] transition hover:bg-[#007F83] hover:text-white"
            >
              {textExpanded ? (
                <>
                  收起长文 <ChevronUp className="h-3 w-3" />
                </>
              ) : (
                <>
                  展开全文（共 {tweet.text.length} 字） <ChevronDown className="h-3 w-3" />
                </>
              )}
            </button>
          )}
          {translatorEnabled && (
            <TweetTranslation
              text={tweet.text}
              label="中文译文"
              className="rounded-xl border border-[#007F83]/35 bg-slate-800/45 px-3 py-2 text-[13px] leading-relaxed text-slate-200"
            />
          )}
        </div>
      )}

      {tweet.article && translatorEnabled && tweet.text && (
        <TweetTranslation
          text={tweet.text}
          label="长文导读译文"
          className="mt-2.5 rounded-xl border border-[#007F83]/35 bg-slate-800/45 px-3 py-2 text-[13px] leading-relaxed text-slate-200"
        />
      )}

      {/* External Link Capsules (GitHub / arXiv / HuggingFace / Domain) */}
      {externalBadges.length > 0 && (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {externalBadges.map((badge) => {
            const pillStyle =
              badge.kind === 'github'
                ? 'border-[#1C1F26] bg-[#1C1F26] text-white hover:bg-[#007F83]'
                : badge.kind === 'arxiv'
                  ? 'border-[#FF5A26]/60 bg-[#FF5A26]/12 text-[#FF5A26] hover:bg-[#FF5A26] hover:text-white'
                  : badge.kind === 'huggingface'
                    ? 'border-[#FFB800]/70 bg-[#FFB800]/18 text-[#8F5300] dark:text-[#FFD147] hover:bg-[#FFB800] hover:text-[#1C1F26]'
                    : 'border-[#007F83]/45 bg-[#007F83]/10 text-[#007F83] hover:bg-[#007F83] hover:text-white';
            return (
              <a
                key={badge.url}
                href={badge.url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => onMarkRead?.()}
                title={badge.url}
                className={`inline-flex max-w-full items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-black transition ${pillStyle}`}
              >
                {badge.kind === 'github' ? (
                  <GitBranch className="h-3 w-3 shrink-0" />
                ) : badge.kind === 'arxiv' ? (
                  <FileText className="h-3 w-3 shrink-0" />
                ) : (
                  <Link2 className="h-3 w-3 shrink-0" />
                )}
                <span className="truncate">{badge.label}</span>
                <ArrowUpRight className="h-2.5 w-2.5 shrink-0 opacity-80" />
              </a>
            );
          })}
        </div>
      )}

      {/* Media Gallery */}
      <TweetMediaGallery
        media={tweet.media}
        tweetUrl={tweet.url}
        autoPlayVideo={autoPlayVideo}
        onInteract={onMarkRead}
        onOpenLightbox={onOpenLightbox}
      />

      {/* Quoted Tweet Card */}
      {tweet.quote && (
        <div className="mt-3 rounded-xl border-2 border-slate-800 bg-slate-950 p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <AccountAvatar
                src={tweet.quote.authorAvatar}
                name={tweet.quote.authorName}
                handle={tweet.quote.authorHandle}
                size="sm"
              />
              <span className="truncate text-xs font-black text-slate-100">
                {tweet.quote.authorName}
              </span>
              <span className="truncate font-mono text-[11px] font-bold text-slate-400">
                @{tweet.quote.authorHandle}
              </span>
              <span className="shrink-0 font-mono text-[10px] text-slate-500">
                · {formatBeijingShortDate(tweet.quote.createdAt)}
              </span>
            </div>
            <a
              href={tweet.quote.url}
              target="_blank"
              rel="noopener noreferrer"
              className="shrink-0 font-mono text-[10px] font-bold text-[#007F83] hover:text-[#FF5A26]"
            >
              引用原文 ↗
            </a>
          </div>
          {tweet.quote.text && (
            <div className="mt-2 space-y-1.5">
              <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-slate-200">
                {tweet.quote.text}
              </p>
              {translatorEnabled && (
                <TweetTranslation
                  text={tweet.quote.text}
                  className="rounded-lg border border-[#007F83]/25 bg-slate-900/70 px-2.5 py-1.5 text-xs leading-relaxed text-[#007F83]"
                />
              )}
            </div>
          )}
          {tweet.quote.media && tweet.quote.media.length > 0 && (
            <TweetMediaGallery
              media={tweet.quote.media}
              tweetUrl={tweet.quote.url}
              onOpenLightbox={onOpenLightbox}
            />
          )}
        </div>
      )}

      {/* Footer Metrics */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/40 pt-2.5 font-mono text-[11px] font-bold text-slate-400">
        <div className="flex flex-wrap items-center gap-3.5">
          <span className="inline-flex items-center gap-1" title="回复数">
            <MessageCircle className="h-3.5 w-3.5 text-slate-500" />
            {formatCompactNum(tweet.replies)}
          </span>
          <span className="inline-flex items-center gap-1" title="转推数">
            <Repeat2 className="h-3.5 w-3.5 text-[#007F83]" />
            {formatCompactNum(tweet.retweets)}
          </span>
          <span className="inline-flex items-center gap-1" title="点赞数">
            <Heart className="h-3.5 w-3.5 text-[#FF5A26]" />
            {formatCompactNum(tweet.likes)}
          </span>
          {tweet.bookmarks !== undefined && tweet.bookmarks > 0 && (
            <span className="inline-flex items-center gap-1" title="收藏数">
              <Bookmark className="h-3.5 w-3.5 text-[#FFB800]" />
              {formatCompactNum(tweet.bookmarks)}
            </span>
          )}
          {tweet.views !== undefined && tweet.views > 0 && (
            <span className="inline-flex items-center gap-1" title="浏览量">
              <Eye className="h-3.5 w-3.5 text-slate-500" />
              {formatCompactNum(tweet.views)}
            </span>
          )}
        </div>

        <span className="rounded-full border border-slate-800 bg-slate-950 px-2 py-0.5 text-[10px] font-bold text-slate-400">
          {engineBadgeLabel(tweet.sourceEngine)}
        </span>
      </div>
    </article>
  );
}

function ThreadGroupCard({
  group,
  translatorEnabled,
  onSelectAccount,
  onOpenLightbox,
  focusedTweetId,
  isUnread,
  dimReadItems,
  autoPlayVideo,
  onToggleRead,
  onMarkRead,
  hoverProps,
  readKeysAttr,
  selectMode,
  selectedTweetIds,
  onToggleSelect,
}: {
  group: Extract<TweetDisplayGroup, { kind: 'thread' }>;
  translatorEnabled: boolean;
  onSelectAccount: (accountKey: string) => void;
  onOpenLightbox?: (images: Array<{ url: string; alt?: string }>, index: number, tweetUrl: string) => void;
  focusedTweetId: string | null;
  isUnread: boolean;
  dimReadItems: boolean;
  autoPlayVideo: boolean;
  onToggleRead: () => void;
  onMarkRead: () => void;
  hoverProps?: { onMouseEnter?: () => void; onMouseLeave?: () => void };
  readKeysAttr: string;
  selectMode: boolean;
  selectedTweetIds: Set<string>;
  onToggleSelect: (tweet: TwitterTweetItem) => void;
}) {
  const containsFocusedChild = Boolean(
    focusedTweetId && group.tweets.slice(1).some((t) => t.id === focusedTweetId)
  );
  const [expanded, setExpanded] = useState(containsFocusedChild);

  useEffect(() => {
    if (containsFocusedChild) setExpanded(true);
  }, [containsFocusedChild]);

  const lead = group.tweets[0];
  const rest = group.tweets.slice(1);
  const isRead = !isUnread;

  return (
    <div
      data-read-keys={readKeysAttr}
      data-read-unread={isUnread ? '1' : '0'}
      onMouseEnter={hoverProps?.onMouseEnter}
      onMouseLeave={hoverProps?.onMouseLeave}
      className={`brutalist-shadow-sm rounded-2xl border-2 border-[#007F83]/65 bg-slate-900 p-3.5 space-y-2.5 transition ${readCardDimClass(isRead, dimReadItems)}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 font-mono text-[11px] font-black">
        <span className="inline-flex items-center gap-1.5 text-[#007F83]">
          {isUnread && (
            <span className="inline-flex items-center gap-1 rounded-full border border-[#007F83]/60 bg-[#007F83]/15 px-2 py-0.5 text-[10px] font-black text-[#007F83]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#FF5A26]" />
              NEW
            </span>
          )}
          <span>🧵 同作者连续串推 · @{lead.authorHandle}（共 {group.tweets.length} 条）</span>
        </span>
        <div className="flex items-center gap-1.5">
          <ReadStatusDotButton isRead={isRead} onToggle={onToggleRead} size="xs" />
          <button
            type="button"
            onClick={() => {
              setExpanded((v) => !v);
              onMarkRead();
            }}
            className="inline-flex items-center gap-1 rounded-full border border-[#007F83]/50 bg-[#007F83]/15 px-2.5 py-0.5 text-[10px] font-black text-[#007F83] transition hover:bg-[#007F83] hover:text-white"
          >
            {expanded ? (
              <>
                收起其余 {rest.length} 条 <ChevronUp className="h-3 w-3" />
              </>
            ) : (
              <>
                展开串推其余 {rest.length} 条 <ChevronDown className="h-3 w-3" />
              </>
            )}
          </button>
        </div>
      </div>

      <TweetCard
        tweet={lead}
        translatorEnabled={translatorEnabled}
        onSelectAccount={onSelectAccount}
        onOpenLightbox={onOpenLightbox}
        isFocused={focusedTweetId === lead.id}
        isUnread={isUnread}
        autoPlayVideo={autoPlayVideo}
        onMarkRead={onMarkRead}
        selectMode={selectMode}
        isSelected={selectedTweetIds.has(lead.id)}
        onToggleSelect={onToggleSelect}
        threadPositionLabel={`1 / ${group.tweets.length}`}
        embeddedInThread
        captureThreadTweets={group.tweets}
      />

      {expanded && (
        <div className="ml-3 space-y-2.5 border-l-2 border-dashed border-[#007F83]/55 pl-3.5">
          {rest.map((item, idx) => (
            <TweetCard
              key={`${item.accountHandle}:${item.id}`}
              tweet={item}
              translatorEnabled={translatorEnabled}
              onSelectAccount={onSelectAccount}
              onOpenLightbox={onOpenLightbox}
              isFocused={focusedTweetId === item.id}
              autoPlayVideo={autoPlayVideo}
              onMarkRead={onMarkRead}
              selectMode={selectMode}
              isSelected={selectedTweetIds.has(item.id)}
              onToggleSelect={onToggleSelect}
              threadPositionLabel={`${idx + 2} / ${group.tweets.length}`}
              embeddedInThread
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function TwitterStreamView({
  initialAccount,
  onAccountChange,
  initialDay,
  onDayChange,
  initialTweetId,
}: TwitterStreamViewProps) {
  const [loadedView, setLoadedView] = useState<{
    filters: TwitterViewFilters;
    payload: TwitterStreamPayload;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorBanner, setErrorBanner] = useState('');
  const [toastMsg, setToastMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const [selectedAccount, setSelectedAccount] = useState<string | null>(
    initialAccount ? initialAccount.toLowerCase() : null
  );
  const [selectedDay, setSelectedDay] = useState<string | null>(initialDay || null);
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [accountStatusFilter, setAccountStatusFilter] = useState<'all' | 'activeDay' | 'window'>('all');
  const [accountSearch, setAccountSearch] = useState('');
  const [accountListLimit, setAccountListLimit] = useState(40);
  const [searchQuery, setSearchQuery] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [streamFilter, setStreamFilter] = useState<TwitterStreamFilter>('all');
  const [sortBy, setSortBy] = useState<TwitterStreamSort>('latest');
  const [visibleLimit, setVisibleLimit] = useState(INITIAL_TWEET_COUNT);

  // Sync URL popstate prop updates into local state
  useEffect(() => {
    setSelectedAccount(initialAccount ? initialAccount.toLowerCase() : null);
  }, [initialAccount]);

  useEffect(() => {
    setSelectedDay(initialDay || null);
  }, [initialDay]);

  // Add account state
  const [addInput, setAddInput] = useState('');
  const [batchMode, setBatchMode] = useState(false);
  const [addingAccounts, setAddingAccounts] = useState(false);
  const [syncingHandles, setSyncingHandles] = useState<Record<string, boolean>>({});
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [showSyncLog, setShowSyncLog] = useState(false);
  const [copiedDataDir, setCopiedDataDir] = useState(false);
  const [openingDataDir, setOpeningDataDir] = useState(false);

  const translator = useChromeTranslator();
  const mountedRef = useRef(true);
  const streamFilters = useMemo<TwitterViewFilters>(() => ({
    account: selectedAccount, category: selectedCategory, day: selectedDay,
    query: appliedQuery, filter: streamFilter, sort: sortBy,
  }), [selectedAccount, selectedCategory, selectedDay, appliedQuery, streamFilter, sortBy]);
  const payload = loadedView?.payload ?? null;
  const currentPayload = loadedView?.filters === streamFilters ? payload : null;
  const loadedViewRef = useRef(loadedView);
  loadedViewRef.current = loadedView;
  const streamViewRef = useRef({ filters: streamFilters, limit: visibleLimit });
  const streamRequestRef = useRef<AbortController | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      streamRequestRef.current?.abort();
      streamRequestRef.current = null;
    };
  }, []);

  const showToast = useCallback((kind: 'ok' | 'err', text: string) => {
    if (!mountedRef.current) return;
    setToastMsg({ kind, text });
    setTimeout(() => {
      if (mountedRef.current) {
        setToastMsg((prev) => (prev?.text === text ? null : prev));
      }
    }, 5500);
  }, []);

  const loadStream = useCallback(async (options?: { silent?: boolean; poll?: boolean; append?: boolean }) => {
    if (!mountedRef.current || (options?.poll && streamRequestRef.current)) return;
    streamRequestRef.current?.abort();
    const controller = new AbortController();
    streamRequestRef.current = controller;
    if (!options?.silent) setLoading(true);
    const view = streamViewRef.current;
    const { filters, limit } = view;
    try {
      const params = new URLSearchParams({ filter: filters.filter, sort: filters.sort });
      if (filters.query) params.set('q', filters.query);
      if (filters.day) params.set('day', filters.day);
      if (filters.account) params.set('account', filters.account);
      else if (filters.category !== 'all') params.set('category', filters.category);

      async function fetchPage(offset: number, count: number) {
        params.set('offset', String(offset));
        params.set('limit', String(count));
        const response = await fetch(`/api/twitter?${params}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        const page = (await response.json()) as TwitterStreamPayload & { error?: string };
        if (!response.ok) throw new Error(page.error || `HTTP ${response.status}`);
        controller.signal.throwIfAborted();
        return page;
      }

      const existingView =
        options?.append && !options?.poll && loadedViewRef.current?.filters === filters
          ? loadedViewRef.current.payload
          : null;

      let basePayload: TwitterStreamPayload;
      let tweets: Map<string, TwitterTweetItem>;
      let offset: number | null;
      if (existingView) {
        tweets = new Map(existingView.tweets.map((tweet) => [tweet.id, tweet]));
        offset = existingView.nextOffset;
        basePayload = existingView;
      } else {
        basePayload = await fetchPage(0, limit);
        tweets = new Map(basePayload.tweets.map((tweet) => [tweet.id, tweet]));
        offset = basePayload.nextOffset;
      }

      // Read the visible prefix again when polling to keep the newest posts in range.
      while (tweets.size < limit && offset != null) {
        const page = await fetchPage(offset, limit - tweets.size);
        for (const tweet of page.tweets) tweets.set(tweet.id, tweet);
        offset = page.nextOffset;
        basePayload = page;
      }
      if (streamRequestRef.current !== controller || streamViewRef.current !== view) return;
      const nextLoaded = { filters, payload: { ...basePayload, tweets: [...tweets.values()], nextOffset: offset } };
      loadedViewRef.current = nextLoaded;
      setLoadedView(nextLoaded);
      setErrorBanner('');
    } catch (err) {
      if (streamRequestRef.current === controller && streamViewRef.current === view) {
        setErrorBanner(err instanceof Error ? err.message : '加载推特信息流失败');
      }
    } finally {
      if (streamRequestRef.current === controller) {
        streamRequestRef.current = null;
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const nextQuery = searchQuery.trim();
    if (nextQuery === appliedQuery) return;
    const timer = setTimeout(() => {
      setVisibleLimit(INITIAL_TWEET_COUNT);
      setAppliedQuery(nextQuery);
    }, 160);
    return () => clearTimeout(timer);
  }, [searchQuery, appliedQuery]);

  useEffect(() => {
    const expanding = streamViewRef.current.filters === streamFilters &&
      streamViewRef.current.limit < visibleLimit;
    streamViewRef.current = { filters: streamFilters, limit: visibleLimit };
    void loadStream({ silent: expanding, append: expanding });
  }, [loadStream, streamFilters, visibleLimit]);

  const [mobileRosterOpen, setMobileRosterOpen] = useState(false);
  const [calendarView, setCalendarView] = useState<'month' | '7d'>('month');
  const [prefsHydrated, setPrefsHydrated] = useState(false);

  // Unified cross-browser reading state & Folo-style preferences
  const {
    preferences: readPrefs,
    persisted: readStatePersisted,
    retentionDays: readStateRetentionDays,
    isRead: isItemRead,
    markRead: markItemsRead,
    markUnread: markItemsUnread,
    updatePreferences: updateReadPrefs,
  } = useReadState();
  const onlyUnread = readPrefs.onlyUnread;
  const tweetStreamListRef = useRef<HTMLDivElement | null>(null);

  // Reading UX state: focus/keyboard nav, multi-select, lightbox, digest brief
  const [focusedTweetId, setFocusedTweetId] = useState<string | null>(initialTweetId || null);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedTweetMap, setSelectedTweetMap] = useState<Record<string, TwitterTweetItem>>({});
  const [lightboxState, setLightboxState] = useState<{
    images: Array<{ url: string; alt?: string }>;
    index: number;
    tweetUrl: string;
  } | null>(null);
  const [digestModalOpen, setDigestModalOpen] = useState(false);
  const [digestLoading, setDigestLoading] = useState(false);
  const [digestBrief, setDigestBrief] = useState<TwitterDigestBriefResult | null>(null);
  const [digestError, setDigestError] = useState('');

  // Hydrate saved user preferences & read watermark after mount (hydration-safe)
  useEffect(() => {
    try {
      const rawPrefs = window.localStorage.getItem(TWITTER_PREFS_STORAGE_KEY);
      if (rawPrefs) {
        const parsed = JSON.parse(rawPrefs) as {
          calendarView?: unknown;
          sortBy?: unknown;
          streamFilter?: unknown;
        };
        if (parsed.calendarView === 'month' || parsed.calendarView === '7d') {
          setCalendarView(parsed.calendarView);
        }
        if (typeof parsed.sortBy === 'string' && VALID_STREAM_SORTS.has(parsed.sortBy as TwitterStreamSort)) {
          setSortBy(parsed.sortBy as TwitterStreamSort);
        }
        if (
          typeof parsed.streamFilter === 'string' &&
          VALID_STREAM_FILTERS.has(parsed.streamFilter as TwitterStreamFilter) &&
          !initialTweetId
        ) {
          setStreamFilter(parsed.streamFilter as TwitterStreamFilter);
        }
      }
    } catch {
      // ignore localStorage errors
    } finally {
      setPrefsHydrated(true);
    }
  }, [initialTweetId]);

  useEffect(() => {
    if (!prefsHydrated) return;
    try {
      window.localStorage.setItem(
        TWITTER_PREFS_STORAGE_KEY,
        JSON.stringify({ calendarView, sortBy, streamFilter })
      );
    } catch {
      // ignore storage quota errors
    }
  }, [prefsHydrated, calendarView, sortBy, streamFilter]);

  useEffect(() => {
    if (!initialTweetId) return;
    setFocusedTweetId(initialTweetId);
    setStreamFilter('all');
  }, [initialTweetId]);

  // While polling, skip hidden-tab ticks and allow slow requests to finish cleanly.
  const isBatchSyncRunning = Boolean(payload?.syncState?.running);
  useEffect(() => {
    if (!isBatchSyncRunning) return;
    const tick = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void loadStream({ silent: true, poll: true });
    };
    const timer = setInterval(tick, 1500);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void loadStream({ silent: true, poll: true });
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [isBatchSyncRunning, loadStream]);

  const handleSelectAccount = useCallback(
    (key: string | null) => {
      setSelectedAccount(key);
      setVisibleLimit(INITIAL_TWEET_COUNT);
      onAccountChange?.(key);
    },
    [onAccountChange]
  );

  const handleSelectDay = useCallback(
    (day: string) => {
      const todayDay = payload?.window?.todayDay;
      const next = todayDay && day === todayDay ? null : day;
      setSelectedDay(next);
      setVisibleLimit(INITIAL_TWEET_COUNT);
      onDayChange?.(next);
    },
    [onDayChange, payload?.window?.todayDay]
  );

  const handleSyncAll = useCallback(
    async (opts?: {
      onlyUnsynced?: boolean;
      onlyFailed?: boolean;
      category?: string;
      maxAccounts?: number;
      dateScope?: 'recent' | 'today' | 'window';
      label?: string;
    }) => {
      try {
        const effectiveScope = opts?.dateScope || 'recent';
        const res = await postTwitterAction({
          action: 'sync_all',
          async: true,
          forceFresh: true,
          dateScope: effectiveScope,
          ...(opts?.onlyUnsynced ? { onlyUnsynced: true } : {}),
          ...(opts?.onlyFailed ? { onlyFailed: true } : {}),
          ...(opts?.category ? { category: opts.category } : {}),
          ...(opts?.maxAccounts ? { maxAccounts: opts.maxAccounts } : {}),
        });
        const json = (await res.json()) as {
          ok?: boolean;
          alreadyRunning?: boolean;
          error?: string;
        };
        if (!res.ok) {
          throw new Error(json.error || `HTTP ${res.status}`);
        }
        void loadStream({ silent: true });
        const retentionMonths = payload?.window?.retentionMonths || 3;
        const retentionShort = retentionMonths === 3 ? '近三月' : retentionMonths === 2 ? '近两月' : `近 ${retentionMonths} 月`;
        showToast(
          'ok',
          json.alreadyRunning
            ? '同步任务已在后台运行中，正在实时刷新进度...'
            : effectiveScope === 'window'
              ? `已启动${opts?.label || `${retentionShort}推文补齐`}（跨月自动清理更早月份）`
              : `已启动${opts?.label || '今昨推文同步'}（同步今日最新并补全昨日完整时间线，自动保留${retentionShort}）`
        );
      } catch (err) {
        showToast('err', err instanceof Error ? err.message : '启动同步失败');
      }
    },
    [loadStream, payload?.window?.retentionMonths, showToast]
  );

  const handleStopSync = useCallback(async () => {
    try {
      const res = await postTwitterAction({
        action: 'stop_sync',
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      void loadStream({ silent: true });
      showToast('ok', '已请求停止同步：当前账号完成后自动停下，已拉取推文全部保留');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : '停止同步失败');
    }
  }, [loadStream, showToast]);

  const handleSyncSingle = useCallback(
    async (acc: TwitterAccountSummary, dateScope: 'recent' | 'today' | 'window' = 'recent') => {
      setSyncingHandles((prev) => ({ ...prev, [acc.key]: true }));
      try {
        const res = await postTwitterAction({
          action: 'sync_account',
          handle: acc.handle,
          forceFresh: true,
          dateScope,
        });
        const json = (await res.json()) as {
          ok?: boolean;
          result?: {
            ok: boolean;
            newCount: number;
            todayNewCount?: number;
            yesterdayNewCount?: number;
            totalStoredCount: number;
            error?: string;
          };
          error?: string;
        };
        if (!res.ok) {
          throw new Error(json.error || `HTTP ${res.status}`);
        }
        void loadStream({ silent: true });
        if (json.result?.ok) {
          const retentionMonths = payload?.window?.retentionMonths || 3;
          const retentionShort = retentionMonths === 3 ? '近三月' : retentionMonths === 2 ? '近两月' : `近 ${retentionMonths} 月`;
          const scopeLabel = dateScope === 'window' ? retentionShort : '今昨两天';
          const todayNew = json.result.todayNewCount ?? 0;
          const yesterdayNew = json.result.yesterdayNewCount ?? 0;
          const deltaDetail =
            dateScope !== 'window' && yesterdayNew > 0
              ? todayNew > 0
                ? `新增 ${json.result.newCount} 条（今日 +${todayNew}、补全昨日 +${yesterdayNew}，留存 ${json.result.totalStoredCount} 条）`
                : `补全昨日 ${yesterdayNew} 条（留存 ${json.result.totalStoredCount} 条）`
              : `新增 ${json.result.newCount} 条（留存 ${json.result.totalStoredCount} 条）`;
          showToast(
            'ok',
            json.result.newCount > 0
              ? `@${acc.handle} ${scopeLabel}同步完成：${deltaDetail}`
              : `@${acc.handle} 已检查${scopeLabel}完整时间线：暂无新增（留存 ${json.result.totalStoredCount} 条）`
          );
        } else {
          showToast(
            'err',
            `@${acc.handle} 同步提示：${json.result?.error || '暂未发现新推文'}`
          );
        }
      } catch (err) {
        showToast('err', err instanceof Error ? err.message : `同步 @${acc.handle} 失败`);
      } finally {
        if (mountedRef.current) {
          setSyncingHandles((prev) => {
            const next = { ...prev };
            delete next[acc.key];
            return next;
          });
        }
      }
    },
    [loadStream, payload?.window?.retentionMonths, showToast]
  );

  const handleAddAccounts = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const raw = addInput.trim();
      if (!raw) return;
      setAddingAccounts(true);
      const submittedView = streamViewRef.current;
      try {
        const res = await postTwitterAction({
          action: 'add_accounts',
          input: raw,
          syncNow: true,
        });
        const json = (await res.json()) as {
          ok?: boolean;
          added?: string[];
          skipped?: string[];
          syncResults?: Array<{ handle: string; ok: boolean; totalStoredCount: number; error?: string }>;
          asyncSyncStarted?: boolean;
          syncQueued?: boolean;
          error?: string;
        };
        if (!res.ok) {
          throw new Error(json.error || `HTTP ${res.status}`);
        }
        if (!mountedRef.current) return;
        void loadStream({ silent: true });
        setAddInput('');
        const addedList = json.added || [];
        const skippedList = json.skipped || [];
        const retentionMonths = payload?.window?.retentionMonths || 3;
        const retentionShort = retentionMonths === 3 ? '近三月' : retentionMonths === 2 ? '近两月' : `近 ${retentionMonths} 月`;
        if (addedList.length === 0 && skippedList.length > 0) {
          showToast('ok', `账号 ${skippedList.map((h) => `@${h}`).join('、')} 已在监听列表中`);
        } else if (json.syncQueued) {
          showToast('ok', `已添加 ${addedList.length} 个账号，当前同步结束后将补齐${retentionShort}`);
        } else if (json.asyncSyncStarted) {
          showToast(
            'ok',
            `已添加 ${addedList.length} 个账号，后台正在拉取${retentionShort}推文...`
          );
        } else {
          const syncedCount = (json.syncResults || []).filter((r) => r.ok).length;
          const totalLoaded = (json.syncResults || []).reduce((s, r) => s + r.totalStoredCount, 0);
          showToast(
            'ok',
            `已添加 ${addedList.map((h) => `@${h}`).join('、')}（连通 ${syncedCount}/${addedList.length}，留存 ${totalLoaded} 条）`
          );
          if (addedList.length === 1 && streamViewRef.current === submittedView) {
            handleSelectAccount(addedList[0].toLowerCase());
          }
        }
      } catch (err) {
        showToast('err', err instanceof Error ? err.message : '添加推特账号失败');
      } finally {
        if (mountedRef.current) setAddingAccounts(false);
      }
    },
    [addInput, handleSelectAccount, loadStream, payload?.window?.retentionMonths, showToast]
  );

  const handleToggleAccount = useCallback(
    async (acc: TwitterAccountSummary) => {
      try {
        const res = await postTwitterAction({
          action: 'toggle_account',
          handle: acc.handle,
          enabled: !acc.enabled,
        });
        const json = (await res.json()) as { error?: string };
        if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
        void loadStream({ silent: true });
      } catch (err) {
        showToast('err', err instanceof Error ? err.message : '更新账号状态失败');
      }
    },
    [loadStream, showToast]
  );

  const handleRemoveAccount = useCallback(
    async (acc: TwitterAccountSummary) => {
      try {
        const res = await postTwitterAction({
          action: 'remove_account',
          handle: acc.handle,
          purgeTweets: true,
        });
        const json = (await res.json()) as { error?: string };
        if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
        void loadStream({ silent: true });
        if (mountedRef.current && streamViewRef.current.filters.account === acc.key) {
          handleSelectAccount(null);
        }
        showToast('ok', `已移除监听账号 @${acc.handle}`);
      } catch (err) {
        showToast('err', err instanceof Error ? err.message : '移除账号失败');
      }
    },
    [handleSelectAccount, loadStream, showToast]
  );

  const handleUpdateSchedule = useCallback(
    async (patch: { enabled?: boolean; intervalMinutes?: number }) => {
      setSavingSchedule(true);
      try {
        const res = await postTwitterAction({
          action: 'update_schedule',
          ...patch,
        });
        const json = (await res.json()) as { error?: string };
        if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
        void loadStream({ silent: true });
        showToast('ok', '自动续拉周期已保存（每次同步今日并补全昨日）');
      } catch (err) {
        showToast('err', err instanceof Error ? err.message : '更新自动同步配置失败');
      } finally {
        if (mountedRef.current) setSavingSchedule(false);
      }
    },
    [loadStream, showToast]
  );

  const handleCopyDataDir = useCallback(async () => {
    const dir = payload?.stats?.dataDir?.trim();
    if (!dir) return;
    try {
      await navigator.clipboard.writeText(dir);
      setCopiedDataDir(true);
      setTimeout(() => {
        if (mountedRef.current) setCopiedDataDir(false);
      }, 1800);
      showToast('ok', `已复制本地数据目录：${dir}`);
    } catch {
      showToast('err', '无法写入剪贴板，请手动复制路径');
    }
  }, [payload?.stats?.dataDir, showToast]);

  const handleOpenDataDir = useCallback(async () => {
    setOpeningDataDir(true);
    try {
      const res = await fetchAdminJson('/api/digest/hub', { action: 'open_data_dir' });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || json.error) throw new Error(json.error || '打开目录失败');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : '打开本地目录失败');
    } finally {
      if (mountedRef.current) setOpeningDataDir(false);
    }
  }, [showToast]);

  const handleResetDefaults = useCallback(async () => {
    try {
      const res = await postTwitterAction({
        action: 'reset_defaults',
      });
      const json = (await res.json()) as {
        restoredCount?: number;
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      void loadStream({ silent: true });
      showToast(
        'ok',
        json.restoredCount
          ? `已补全 ${json.restoredCount} 个默认关注账号`
          : '全部默认关注账号均已在列表中'
      );
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : '恢复默认账号失败');
    }
  }, [loadStream, showToast]);

  const activeAccountObj = useMemo(() => {
    if (!selectedAccount || !payload) return null;
    return payload.accounts.find((a) => a.key === selectedAccount) || null;
  }, [payload, selectedAccount]);

  const categoryCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const acc of payload?.accounts || []) {
      const cat = acc.category || '自定义关注';
      map.set(cat, (map.get(cat) || 0) + 1);
    }
    return Array.from(map.entries());
  }, [payload]);

  const filteredAccounts = useMemo(() => {
    const all = payload?.accounts || [];
    const q = accountSearch.trim().toLowerCase();
    const list = all.filter((acc) => {
      if (selectedCategory !== 'all' && (acc.category || '自定义关注') !== selectedCategory) {
        return false;
      }
      if (accountStatusFilter === 'activeDay' && acc.dayTweetCount === 0) return false;
      if (accountStatusFilter === 'window' && acc.tweetCount === 0) return false;
      if (q) {
        const hay = `${acc.displayName} @${acc.handle} ${acc.note || ''} ${acc.category || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    // Bubble accounts that posted on the selected day to the top for rapid browsing
    return [...list].sort((a, b) => {
      if (b.dayTweetCount !== a.dayTweetCount) return b.dayTweetCount - a.dayTweetCount;
      if (b.tweetCount !== a.tweetCount) return b.tweetCount - a.tweetCount;
      return 0;
    });
  }, [payload, selectedCategory, accountStatusFilter, accountSearch]);

  const visibleAccounts = filteredAccounts.slice(0, accountListLimit);

  const visibleTweets = useMemo(() => currentPayload?.tweets ?? [], [currentPayload?.tweets]);
  const filterCounts = currentPayload?.filterCounts;
  const stats = payload?.stats;
  const accounts = payload?.accounts || [];
  const totalMatchingTweets = currentPayload?.stats.totalMatchingTweets ?? 0;
  const syncState = payload?.syncState;
  const schedule = payload?.schedule;
  const windowMeta = payload?.window;
  const activeDay = currentPayload?.window.activeDay || selectedDay || windowMeta?.todayDay || '';
  const activeDayBucket = useMemo(
    () => windowMeta?.days.find((d) => d.day === activeDay) || null,
    [windowMeta, activeDay]
  );
  const todayBucket = useMemo(
    () =>
      windowMeta?.recentDays?.find((d) => d.isToday) ||
      windowMeta?.days.find((d) => d.isToday) ||
      null,
    [windowMeta]
  );
  const yesterdayBucket = useMemo(() => {
    const src = windowMeta?.recentDays?.length ? windowMeta.recentDays : windowMeta?.days;
    if (!src || src.length < 2) return null;
    const todayIdx = src.findIndex((d) => d.isToday);
    if (todayIdx > 0) return src[todayIdx - 1] || null;
    return src[src.length - 2] || null;
  }, [windowMeta]);
  const monthSummaries = useMemo(() => windowMeta?.months || [], [windowMeta]);
  const activeMonth = windowMeta?.activeMonth || windowMeta?.currentMonth || '';
  const activeMonthSummary = useMemo(
    () =>
      monthSummaries.find((m) => m.month === activeMonth) ||
      monthSummaries[monthSummaries.length - 1] ||
      null,
    [monthSummaries, activeMonth]
  );
  const oldestMonthSummary = monthSummaries[0] || null;
  const isWholeMonthSelected = Boolean(activeMonth && activeDay === activeMonth);
  const activeMonthScopedTweetCount = useMemo(
    () =>
      activeMonthSummary
        ? activeMonthSummary.tweetCount
        : windowMeta
          ? windowMeta.days.reduce((sum, d) => sum + d.tweetCount, 0)
          : (stats?.activeMonthTweets ?? stats?.totalTweets ?? 0),
    [activeMonthSummary, windowMeta, stats?.activeMonthTweets, stats?.totalTweets]
  );
  const activeDayAccountCount = useMemo(
    () =>
      accounts.filter((acc) => {
        if (selectedCategory !== 'all' && (acc.category || '自定义关注') !== selectedCategory) {
          return false;
        }
        return acc.dayTweetCount > 0;
      }).length,
    [accounts, selectedCategory]
  );
  const recent8Buckets = useMemo(
    () =>
      windowMeta?.recentDays?.length
        ? windowMeta.recentDays
        : windowMeta?.days
          ? windowMeta.days.filter((d) => !d.isFuture).slice(-8)
          : [],
    [windowMeta]
  );
  const maxMonthDayCount = useMemo(() => {
    const counts = (windowMeta?.days || []).filter((d) => !d.isFuture).map((d) => d.tweetCount);
    return Math.max(1, ...counts);
  }, [windowMeta?.days]);
  const maxRecentDayCount = useMemo(() => {
    const counts = recent8Buckets.map((d) => d.tweetCount);
    return Math.max(1, ...counts);
  }, [recent8Buckets]);
  const calendarLeadingBlanks = useMemo(
    () => (windowMeta?.days?.[0] ? mondayColumnFromDay(windowMeta.days[0].day) : 0),
    [windowMeta]
  );
  const retentionMonthsCount = windowMeta?.retentionMonths || 3;
  const retentionShortLabel =
    retentionMonthsCount === 3
      ? '近三月'
      : retentionMonthsCount === 2
        ? '近两月'
        : `近 ${retentionMonthsCount} 月`;
  const retentionHeaderBadge =
    retentionMonthsCount === 3
      ? '近 3 个自然月 · 约 90 天'
      : `近 ${retentionMonthsCount} 个自然月`;
  const activeSelectionShortLabel =
    activeDay === 'all'
      ? retentionShortLabel
      : isWholeMonthSelected
        ? activeMonthSummary?.shortLabel || '本月'
        : activeDayBucket?.label || '当日';
  const activeDayDisplayLabel =
    activeDay === 'all'
      ? `${retentionShortLabel}全部`
      : isWholeMonthSelected
        ? `${activeMonthSummary?.label || activeMonth} 全部`
        : activeDayBucket
          ? activeDayBucket.isToday
            ? `今天 · ${activeDayBucket.weekday} (${activeDayBucket.shortDate})`
            : activeDayBucket.label === '昨天'
              ? `昨天 · ${activeDayBucket.weekday} (${activeDayBucket.shortDate})`
              : `${activeDayBucket.shortDate} · ${activeDayBucket.weekday}`
          : activeDay || '今日';

  // Item-level read/unread computations with anti-jump session keep-alive
  const readingScopeKey = `${activeDay}|${selectedAccount || ''}|${selectedCategory}|${streamFilter}|${sortBy}|${appliedQuery}`;
  const {
    sessionReadKeys,
    sessionReadCount,
    pinReadKeys,
    unpinReadKeys,
    clearSessionPins,
  } = useSessionReadKeepAlive(readingScopeKey, onlyUnread);

  const isTweetRead = useCallback(
    (tweet: TwitterTweetItem) => isItemRead(twitterReadKey(tweet), tweet.createdTimestamp),
    [isItemRead]
  );

  const markTweetKeysRead = useCallback(
    (keys: readonly string[]) => {
      const changed = markItemsRead(keys);
      if (changed > 0) pinReadKeys(keys);
    },
    [markItemsRead, pinReadKeys]
  );

  const toggleTweetKeysRead = useCallback(
    (keys: readonly string[], currentlyRead: boolean) => {
      if (currentlyRead) {
        markItemsUnread(keys);
        unpinReadKeys(keys);
      } else {
        markTweetKeysRead(keys);
      }
    },
    [markItemsUnread, unpinReadKeys, markTweetKeysRead]
  );

  const unreadTweetsInView = useMemo(
    () => visibleTweets.filter((t) => !isTweetRead(t)),
    [visibleTweets, isTweetRead]
  );
  const unreadTweetCount = unreadTweetsInView.length;

  const effectiveTweets = useMemo(() => {
    if (!onlyUnread) return visibleTweets;
    return visibleTweets.filter((t) => {
      if (initialTweetId && t.id === initialTweetId) return true;
      const key = twitterReadKey(t);
      return !isTweetRead(t) || sessionReadKeys.has(key);
    });
  }, [visibleTweets, onlyUnread, initialTweetId, isTweetRead, sessionReadKeys]);

  const displayGroups = useMemo(
    () => groupConsecutiveSelfThreads(effectiveTweets, true),
    [effectiveTweets]
  );

  const { getHoverProps } = useAutoMarkRead({
    containerRef: tweetStreamListRef,
    markReadOnScroll: readPrefs.markReadOnScroll,
    markReadOnView: readPrefs.markReadOnView,
    markReadOnHover: readPrefs.markReadOnHover,
    onMarkRead: markTweetKeysRead,
    watchSignature: `${readingScopeKey}:${displayGroups.length}`,
  });

  const handleMarkAllRead = useCallback(() => {
    const keys = unreadTweetsInView.map((t) => twitterReadKey(t));
    if (keys.length === 0) return;
    markItemsRead(keys);
    clearSessionPins();
    showToast('ok', `已将当前视图 ${keys.length} 条未读推文标为已读（不影响其他账号与日期）`);
  }, [unreadTweetsInView, markItemsRead, clearSessionPins, showToast]);

  // Multi-select helpers
  const selectedTweetIds = useMemo(
    () => new Set(Object.keys(selectedTweetMap)),
    [selectedTweetMap]
  );
  const selectedTweetsList = useMemo(
    () => Object.values(selectedTweetMap).sort((a, b) => b.createdTimestamp - a.createdTimestamp),
    [selectedTweetMap]
  );

  const handleToggleSelectTweet = useCallback((tweet: TwitterTweetItem) => {
    setSelectedTweetMap((prev) => {
      if (prev[tweet.id]) {
        const next = { ...prev };
        delete next[tweet.id];
        return next;
      }
      return { ...prev, [tweet.id]: tweet };
    });
  }, []);

  const handleSelectAllVisible = useCallback(() => {
    setSelectedTweetMap((prev) => {
      const next = { ...prev };
      for (const t of effectiveTweets) {
        next[t.id] = t;
      }
      return next;
    });
  }, [effectiveTweets]);

  const handleClearSelection = useCallback(() => {
    setSelectedTweetMap({});
    setSelectMode(false);
  }, []);

  const handleCopyBatchMarkdown = useCallback(async () => {
    if (selectedTweetsList.length === 0) return;
    const md = buildBatchExportMarkdown(selectedTweetsList, activeDayDisplayLabel);
    try {
      await navigator.clipboard.writeText(md);
      showToast('ok', `已复制 ${selectedTweetsList.length} 条精选推文的 Markdown`);
    } catch {
      showToast('err', '写入剪贴板失败，请改用下载 .md');
    }
  }, [selectedTweetsList, activeDayDisplayLabel, showToast]);

  const handleDownloadBatchMarkdown = useCallback(() => {
    if (selectedTweetsList.length === 0) return;
    const md = buildBatchExportMarkdown(selectedTweetsList, activeDayDisplayLabel);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `X推文精选_${activeDay || 'stream'}_${selectedTweetsList.length}条.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('ok', `已导出 ${selectedTweetsList.length} 条精选推文为 Markdown 文件`);
  }, [selectedTweetsList, activeDayDisplayLabel, activeDay, showToast]);

  const digestSeqRef = useRef(0);

  // On-demand hotspot digest briefing
  const handleGenerateDigest = useCallback(
    async (forceLocal = false) => {
      const seq = ++digestSeqRef.current;
      setDigestModalOpen(true);
      setDigestLoading(true);
      setDigestError('');
      try {
        const res = await postTwitterAction({
          action: 'generate_digest',
          day: selectedDay || activeDay || undefined,
          account: selectedAccount || undefined,
          category: !selectedAccount && selectedCategory !== 'all' ? selectedCategory : undefined,
          query: appliedQuery || undefined,
          filter: streamFilter,
          forceLocal,
        });
        const json = (await res.json()) as {
          ok?: boolean;
          brief?: TwitterDigestBriefResult;
          error?: string;
        };
        if (seq !== digestSeqRef.current) return;
        if (!res.ok || !json.brief) {
          throw new Error(json.error || `HTTP ${res.status}`);
        }
        if (mountedRef.current) {
          setDigestBrief(json.brief);
        }
      } catch (err) {
        if (mountedRef.current && seq === digestSeqRef.current) {
          setDigestError(err instanceof Error ? err.message : '生成热点简报失败');
        }
      } finally {
        if (mountedRef.current && seq === digestSeqRef.current) setDigestLoading(false);
      }
    },
    [selectedDay, activeDay, selectedAccount, selectedCategory, appliedQuery, streamFilter]
  );

  const handleOpenLightbox = useCallback(
    (images: Array<{ url: string; alt?: string }>, index: number, tweetUrl: string) => {
      setLightboxState({ images, index, tweetUrl });
    },
    []
  );

  // Scroll deep-linked tweet (from Cmd+K search) into view once rendered
  useEffect(() => {
    if (!initialTweetId || loading) return;
    const el = document.querySelector(`[data-tweet-id="${CSS.escape(initialTweetId)}"]`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [initialTweetId, loading, effectiveTweets]);

  // Keyboard stream navigation: J / K (next/prev), O (open original), S (quick capture), T (translate)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (lightboxState || digestModalOpen) return;
      if (document.querySelector('dialog[open]')) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      const key = e.key.toLowerCase();
      if (key === 't') {
        e.preventDefault();
        void translator.toggle();
        return;
      }

      if (displayGroups.length === 0) return;

      if (key === 'j' || key === 'k') {
        e.preventDefault();
        const leadIds = displayGroups.map((g) => g.lead.id);
        const curIdx = focusedTweetId ? leadIds.indexOf(focusedTweetId) : -1;
        const nextIdx =
          key === 'j'
            ? curIdx < 0
              ? 0
              : Math.min(leadIds.length - 1, curIdx + 1)
            : curIdx <= 0
              ? 0
              : curIdx - 1;
        const nextId = leadIds[nextIdx];
        if (nextId) {
          setFocusedTweetId(nextId);
          const el = document.querySelector(`[data-tweet-id="${CSS.escape(nextId)}"]`);
          el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        return;
      }

      const activeTweet =
        (focusedTweetId
          ? effectiveTweets.find((t) => t.id === focusedTweetId)
          : displayGroups[0]?.lead) || null;
      if (!activeTweet) return;

      if (key === 'o') {
        e.preventDefault();
        markTweetKeysRead([twitterReadKey(activeTweet)]);
        window.open(activeTweet.url, '_blank', 'noopener,noreferrer');
      } else if (key === 'm') {
        e.preventDefault();
        const group = displayGroups.find((g) => g.lead.id === activeTweet.id);
        const targetTweets = group?.kind === 'thread' ? group.tweets : [activeTweet];
        const targetKeys = targetTweets.map((t) => twitterReadKey(t));
        const currentlyRead = targetTweets.every((t) => isTweetRead(t));
        toggleTweetKeysRead(targetKeys, currentlyRead);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [displayGroups, effectiveTweets, focusedTweetId, lightboxState, digestModalOpen, translator, isTweetRead, markTweetKeysRead, toggleTweetKeysRead]);

  return (
    <TranslationScope value={translator}>
      <div className="space-y-4">
        {/* Top Command Header */}
        <section className="brutalist-shadow overflow-hidden rounded-2xl border-2 border-slate-800 bg-slate-900">
          <div className="h-1.5 w-full bg-gradient-to-r from-[#FF5A26] via-[#FFB800] to-[#007F83]" />
          <div className="space-y-3 p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl border-2 border-[#1C1F26] bg-[#007F83] text-white shadow-[2px_2px_0px_#1C1F26]">
                    <AtSign className="h-4 w-4" />
                  </span>
                  <h1 className="text-base font-black tracking-tight text-slate-100 sm:text-lg">
                    推特信息流
                  </h1>
                  <span className="rounded-full border border-[#007F83]/45 bg-[#007F83]/15 px-2.5 py-0.5 font-mono text-[10px] font-black uppercase text-[#007F83]">
                    X SIGNAL STREAM · 按自然月归档（{retentionHeaderBadge}）
                  </span>
                </div>
                <p className="text-xs font-medium text-slate-400">
                  按自然月归档展示（保留近 {retentionMonthsCount} 个自然月，跨月自动清理更早月份）：每次同步抓取今日最新动态并补全前一天完整时间线；可切换月份或点击下方月历任意日期查看当天全部动态。
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleGenerateDigest(false)}
                  title="汇总当前时间范围与筛选条件下的高信号具身热点，支持复制或下载 Markdown"
                  className="te-keycap inline-flex items-center gap-1.5 rounded-full border-2 border-[#1C1F26] bg-[#007F83] px-3 py-1.5 text-xs font-black text-white transition hover:bg-[#FFB800] hover:text-[#1C1F26]"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  生成热点简报
                </button>

                <button
                  type="button"
                  onClick={() => void translator.toggle()}
                  className={`inline-flex items-center gap-1.5 rounded-full border-2 px-3 py-1.5 text-xs font-extrabold transition ${
                    translator.enabled || translator.busy
                      ? 'border-[#1C1F26] bg-[#E1F3F0] text-[#1C1F26]'
                      : 'border-slate-800 bg-slate-950 text-slate-200 hover:border-[#007F83]'
                  }`}
                >
                  <Languages className="h-3.5 w-3.5 text-[#007F83]" />
                  {translator.busy
                    ? '翻译中...'
                    : translator.enabled
                      ? '中文译文：已开启'
                      : '中文译文：原文'}
                </button>

                {!IS_STATIC_DEMO &&
                  !isBatchSyncRunning &&
                  (stats?.retryableAccounts ??
                    (stats?.failedAccounts ?? 0) + (stats?.partialAccounts ?? 0)) > 0 &&
                  (() => {
                    const errCnt = stats?.failedAccounts ?? 0;
                    const partCnt = stats?.partialAccounts ?? 0;
                    const retryCnt = stats?.retryableAccounts ?? errCnt + partCnt;
                    const btnText =
                      errCnt > 0 && partCnt > 0
                        ? `重试异常 (${errCnt} 失败 · ${partCnt} 部分)`
                        : errCnt > 0
                          ? `重试失败 (${errCnt})`
                          : `重试不完整 (${partCnt})`;
                    return (
                      <button
                        type="button"
                        title={`共 ${retryCnt} 个需重试账号：${errCnt} 个同步失败，${partCnt} 个部分完成`}
                        onClick={() =>
                          void handleSyncAll({
                            onlyFailed: true,
                            dateScope: 'recent',
                            category: selectedCategory !== 'all' ? selectedCategory : undefined,
                            label: `重试异常/不完整账号 (${retryCnt})`,
                          })
                        }
                        className="te-keycap inline-flex items-center gap-1.5 rounded-full border-2 border-[#1C1F26] bg-slate-950 px-3 py-1.5 text-xs font-black text-[#FF5A26] transition hover:bg-[#FF5A26] hover:text-white"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        {btnText}
                      </button>
                    );
                  })()}

                {!IS_STATIC_DEMO && !isBatchSyncRunning && (stats?.unsyncedAccounts ?? 0) > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      void handleSyncAll({
                        onlyUnsynced: true,
                        dateScope: 'window',
                        category: selectedCategory !== 'all' ? selectedCategory : undefined,
                        label: `补齐未同步账号${retentionShortLabel} (${stats?.unsyncedAccounts})`,
                      })
                    }
                    className="te-keycap inline-flex items-center gap-1.5 rounded-full border-2 border-[#1C1F26] bg-[#FFB800] px-3.5 py-1.5 text-xs font-black text-[#1C1F26] transition hover:bg-[#007F83] hover:text-white"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    补齐未同步 ({stats?.unsyncedAccounts})
                  </button>
                )}

                {!IS_STATIC_DEMO &&
                  (isBatchSyncRunning ? (
                    <button
                      type="button"
                      disabled={Boolean(syncState?.cancelRequested)}
                      onClick={() => void handleStopSync()}
                      className="te-keycap inline-flex items-center gap-1.5 rounded-full border-2 border-[#1C1F26] bg-slate-950 px-3.5 py-1.5 text-xs font-black text-[#FF5A26] transition hover:bg-[#FF5A26] hover:text-white disabled:opacity-60"
                    >
                      <Square className="h-3 w-3 fill-current" />
                      {syncState?.cancelRequested ? '正在停止...' : '停止同步'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        void handleSyncAll({
                          dateScope: 'recent',
                          category: selectedCategory !== 'all' ? selectedCategory : undefined,
                          label:
                            selectedCategory !== 'all'
                              ? `「${selectedCategory}」今昨推文同步`
                              : `今日 (${todayBucket?.weekday || '今天'}) + 补全昨日 (${yesterdayBucket?.shortDate || '昨天'}) 全部账号同步`,
                        })
                      }
                      title={`同步今日 (${todayBucket?.weekday || '今天'}) 最新动态，并完整补全前一天 (${yesterdayBucket?.shortDate || '昨天'}) 时间线`}
                      className="te-keycap inline-flex items-center gap-1.5 rounded-full border-2 border-[#1C1F26] bg-[#FF5A26] px-4 py-1.5 text-xs font-black text-white transition hover:bg-[#FFB800] hover:text-[#1C1F26]"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      {selectedCategory !== 'all'
                        ? `同步「${selectedCategory}」今昨`
                        : `同步今日 + 补全昨日`}
                    </button>
                  ))}
              </div>
            </div>

            {/* Stats + Auto-Sync Schedule Strip */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border-2 border-slate-800 bg-slate-950 px-3.5 py-2.5">
              <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] font-extrabold">
                <span className="inline-flex items-center gap-1 rounded-full border border-[#007F83]/40 bg-[#007F83]/15 px-2.5 py-0.5 text-[#007F83]">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  今日 ({todayBucket?.weekday || '今天'})：{stats?.todayTweets ?? 0} 条 ·{' '}
                  {stats?.todayActiveAccounts ?? 0}/{stats?.totalAccounts ?? 0} 账号活跃
                </span>
                <span className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-900 px-2.5 py-0.5 text-slate-200">
                  <Sparkles className="h-3 w-3 text-[#FFB800]" />
                  {activeMonthSummary ? `${activeMonthSummary.label}留存` : '本月留存'}：{stats?.activeMonthTweets ?? stats?.totalTweets ?? 0} 条
                  {(stats?.totalTweets ?? 0) > (stats?.activeMonthTweets ?? 0) && (
                    <span className="text-slate-400">· {retentionShortLabel}共 {stats?.totalTweets} 条</span>
                  )}
                </span>
                {stats?.newestTweetAt && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-900 px-2.5 py-0.5 text-slate-300">
                    <Clock className="h-3 w-3 text-[#007F83]" />
                    最新动态：{formatBeijingDateTime(stats.newestTweetAt)}
                  </span>
                )}
                {!IS_STATIC_DEMO && stats?.dataDir && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-900 px-2 py-0.5 text-slate-300">
                    <button
                      type="button"
                      onClick={() => void handleCopyDataDir()}
                      title={`当前数据目录（自动跟随项目位置）：${stats.dataDir}\n点击复制路径`}
                      className="inline-flex items-center gap-1 hover:text-[#007F83]"
                    >
                      {copiedDataDir ? (
                        <Check className="h-3 w-3 text-[#007F83]" />
                      ) : (
                        <Copy className="h-3 w-3 text-[#007F83]" />
                      )}
                      <span>{copiedDataDir ? '已复制目录' : '复制数据目录'}</span>
                    </button>
                    {stats.dataDir !== 'data/' && (
                      <>
                        <span className="text-slate-600">·</span>
                        <button
                          type="button"
                          disabled={openingDataDir}
                          onClick={() => void handleOpenDataDir()}
                          title={`在文件管理器中打开 ${stats.dataDir}`}
                          className="inline-flex items-center gap-0.5 hover:text-[#FF5A26] disabled:opacity-50"
                        >
                          <FolderOpen className="h-3 w-3 text-[#FF5A26]" />
                          <span>打开</span>
                        </button>
                      </>
                    )}
                  </span>
                )}
              </div>

              {/* Automatic continuous sync schedule (local mode) OR Showcase hint (static demo) */}
              {IS_STATIC_DEMO ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#007F83]/40 bg-[#007F83]/10 px-2.5 py-0.5 font-mono text-[10px] font-bold text-[#007F83]">
                  在线展示快照 · 支持生成简报 / 多选导出 / 视频直放
                </span>
              ) : (
                schedule && (
                <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] font-bold text-slate-300">
                  <button
                    type="button"
                    disabled={savingSchedule}
                    onClick={() => void handleUpdateSchedule({ enabled: !schedule.enabled })}
                    title="定时自动同步今日动态并补全前一天完整时间线"
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-extrabold transition ${
                      schedule.enabled
                        ? 'border-[#007F83] bg-[#007F83] text-white'
                        : 'border-slate-700 bg-slate-900 text-slate-400 hover:border-[#007F83]'
                    }`}
                  >
                    <span
                      className={`h-2 w-2 rounded-full ${
                        schedule.enabled ? 'bg-[#FFB800]' : 'bg-slate-500'
                      }`}
                    />
                    {schedule.enabled ? '自动续拉今昨：开' : '自动续拉今昨：关'}
                  </button>

                  <select
                    aria-label="自动同步频率"
                    disabled={savingSchedule}
                    value={schedule.intervalMinutes}
                    onChange={(e) =>
                      void handleUpdateSchedule({ intervalMinutes: Number(e.target.value) })
                    }
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-[11px] font-bold text-slate-200 focus:border-[#007F83] focus:outline-none"
                  >
                    {INTERVAL_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>

                  {schedule.enabled && schedule.nextAutoRunAt && (
                    <span className="hidden text-[10px] text-slate-400 xl:inline">
                      下次：{formatBeijingDateTime(schedule.nextAutoRunAt)}
                    </span>
                  )}
                </div>
                )
              )}
            </div>

            {/* Natural-Month Calendar Bar (Current Month + Previous Month Switcher + Compact 7-Day Toggle) */}
            {windowMeta && windowMeta.days.length > 0 && (
              <div className="rounded-xl border-2 border-slate-800 bg-slate-950 p-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] font-extrabold text-slate-200">
                    <span className="inline-flex items-center gap-1.5 text-[#007F83]">
                      <CalendarDays className="h-3.5 w-3.5" />
                      按月份筛选
                    </span>
                    <div
                      role="group"
                      aria-label="切换自然月份"
                      className="inline-flex items-center gap-1"
                    >
                      {monthSummaries.map((m, idx) => {
                        const isActiveMonthTab = activeMonth === m.month && calendarView === 'month';
                        const monthsAgo = monthSummaries.length - 1 - idx;
                        const monthBadge =
                          m.isCurrentMonth || monthsAgo === 0
                            ? '本月'
                            : monthsAgo === 1
                              ? '上月'
                              : monthsAgo === 2
                                ? '前月'
                                : `前${monthsAgo}月`;
                        return (
                          <button
                            key={m.month}
                            type="button"
                            data-month={m.month}
                            onClick={() => {
                              setCalendarView('month');
                              handleSelectDay(m.month);
                            }}
                            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-extrabold transition ${
                              isActiveMonthTab
                                ? 'border-[#1C1F26] bg-[#007F83] text-white'
                                : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-[#007F83] hover:text-[#007F83]'
                            }`}
                          >
                            <span>{m.label}</span>
                            <span
                              className={`rounded px-1 text-[9px] font-black ${
                                isActiveMonthTab
                                  ? 'bg-[#1C1F26]/25 text-white'
                                  : m.isCurrentMonth
                                    ? 'bg-[#FF5A26]/15 text-[#FF5A26]'
                                    : 'bg-slate-800 text-slate-400'
                              }`}
                            >
                              {monthBadge}
                            </span>
                            <span className={isActiveMonthTab ? 'text-white/90' : 'text-slate-400'}>
                              ({m.tweetCount})
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    {activeAccountObj && (
                      <span className="rounded-full border border-[#FFB800]/50 bg-[#FFB800]/20 px-2 py-0.5 text-[10px] font-extrabold text-[#8F5300] dark:text-[#FFD147]">
                        当前账号：@{activeAccountObj.handle}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] font-bold">
                    {oldestMonthSummary && (
                      <span className="hidden text-slate-400 xl:inline">
                        保留近 {retentionMonthsCount} 个自然月 · {formatMonthDayZh(windowMeta.nextPruneDay)}自动清理{' '}
                        {oldestMonthSummary.shortLabel}
                      </span>
                    )}
                    {todayBucket && activeDay !== todayBucket.day && (
                      <button
                        type="button"
                        onClick={() => handleSelectDay(todayBucket.day)}
                        className="rounded-full border border-[#FF5A26]/60 bg-[#FF5A26]/10 px-2.5 py-0.5 font-mono text-[10px] font-extrabold text-[#FF5A26] transition hover:bg-[#FF5A26] hover:text-white"
                      >
                        回到今天
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setCalendarView((v) => (v === 'month' ? '7d' : 'month'))}
                      className="rounded-full border border-slate-700 bg-slate-900 px-2.5 py-0.5 font-mono text-[10px] font-extrabold text-slate-300 transition hover:border-[#007F83] hover:text-[#007F83]"
                    >
                      {calendarView === 'month' ? '精简近 7 天 ▴' : '展开整月日历 ▾'}
                    </button>
                    {activeMonth && (
                      <button
                        type="button"
                        onClick={() => {
                          setCalendarView('month');
                          handleSelectDay(activeMonth);
                        }}
                        className={`rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-extrabold transition ${
                          isWholeMonthSelected
                            ? 'border-[#1C1F26] bg-[#007F83] text-white'
                            : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-[#007F83]'
                        }`}
                      >
                        {activeMonthSummary?.shortLabel || '本月'}全部 ({activeMonthScopedTweetCount})
                      </button>
                    )}
                  </div>
                </div>

                {calendarView === 'month' ? (
                  <div>
                    <div className="mb-1 grid grid-cols-7 gap-1 text-center font-mono text-[10px] font-black text-slate-400 sm:gap-1.5">
                      {WEEKDAY_HEADERS_MON_FIRST.map((wd) => (
                        <div key={wd} className="py-0.5">
                          {wd}
                        </div>
                      ))}
                    </div>
                    <div
                      role="tablist"
                      aria-label={`${activeMonthSummary?.label || activeMonth} 按日期切换推特消息流`}
                      className="grid grid-cols-7 gap-1 sm:gap-1.5"
                    >
                      {Array.from({ length: calendarLeadingBlanks }).map((_, idx) => (
                        <div
                          key={`blank-${idx}`}
                          aria-hidden="true"
                          className="rounded-lg border border-dashed border-slate-800/40 bg-slate-900/20"
                        />
                      ))}
                      {windowMeta.days.map((bucket) => {
                        const isSelected = activeDay === bucket.day;
                        const isYesterday = bucket.label === '昨天';
                        const heat = calendarHeatClasses(bucket.tweetCount, maxMonthDayCount);
                        return (
                          <button
                            key={bucket.day}
                            type="button"
                            role="tab"
                            disabled={bucket.isFuture}
                            aria-selected={isSelected}
                            data-day={bucket.day}
                            title={
                              bucket.isFuture
                                ? `${bucket.day} ${bucket.weekday} · 尚未到来`
                                : `${bucket.day} ${bucket.weekday} · ${bucket.tweetCount} 条推文`
                            }
                            onClick={() => {
                              if (!bucket.isFuture) handleSelectDay(bucket.day);
                            }}
                            className={`group relative flex flex-col items-center justify-center gap-0.5 rounded-lg border-2 px-1 py-1.5 text-center transition xl:flex-row xl:justify-between xl:px-2 xl:py-1.5 ${
                              bucket.isFuture
                                ? 'cursor-not-allowed border-dashed border-slate-800/40 bg-slate-900/20 text-slate-600 opacity-50'
                                : isSelected
                                  ? 'brutalist-shadow-sm border-[#1C1F26] bg-[#007F83] text-white'
                                  : bucket.isToday
                                    ? 'border-[#FF5A26]/75 bg-slate-900 text-slate-100 hover:border-[#007F83]'
                                    : heat.cell
                            }`}
                          >
                            <div className="flex shrink-0 items-center gap-1 whitespace-nowrap">
                              <span className="whitespace-nowrap font-mono text-[10px] font-black tracking-tight sm:text-[11px]">
                                {bucket.shortDate}
                              </span>
                              {bucket.isToday && (
                                <span
                                  className={`shrink-0 rounded px-1 py-0 font-mono text-[9px] font-black ${
                                    isSelected
                                      ? 'bg-[#FFB800] text-[#1C1F26]'
                                      : 'bg-[#FF5A26] text-white'
                                  }`}
                                >
                                  今
                                </span>
                              )}
                              {isYesterday && (
                                <span
                                  className={`hidden shrink-0 rounded px-1 py-0 font-mono text-[9px] font-black 2xl:inline ${
                                    isSelected
                                      ? 'bg-white/20 text-white'
                                      : 'bg-slate-800 text-slate-300'
                                  }`}
                                >
                                  昨
                                </span>
                              )}
                            </div>
                            <span
                              className={`shrink-0 whitespace-nowrap rounded-full px-1.5 py-0.5 font-mono text-[9px] font-black sm:text-[10px] ${
                                bucket.isFuture
                                  ? 'text-slate-600'
                                  : isSelected
                                    ? 'bg-[#1C1F26]/25 text-white'
                                    : heat.badge
                              }`}
                            >
                              {bucket.isFuture ? (
                                '—'
                              ) : (
                                <>
                                  {bucket.tweetCount}
                                  <span className="hidden sm:inline"> 条</span>
                                </>
                              )}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div
                    role="tablist"
                    aria-label="近 7 天快捷切换推特消息流"
                    className="grid grid-cols-4 gap-1.5 sm:grid-cols-8"
                  >
                    {recent8Buckets.map((bucket) => {
                      const isSelected = activeDay === bucket.day;
                      const heat = calendarHeatClasses(bucket.tweetCount, maxRecentDayCount);
                      return (
                        <button
                          key={bucket.day}
                          type="button"
                          role="tab"
                          aria-selected={isSelected}
                          data-day={bucket.day}
                          title={`${bucket.day} ${bucket.weekday} · ${bucket.tweetCount} 条推文`}
                          onClick={() => handleSelectDay(bucket.day)}
                          className={`group relative flex flex-col items-center justify-between rounded-xl border-2 px-2 py-2 text-center transition ${
                            isSelected
                              ? 'brutalist-shadow-sm border-[#1C1F26] bg-[#007F83] text-white'
                              : bucket.isToday
                                ? 'border-[#FF5A26]/70 bg-slate-900 text-slate-100 hover:border-[#007F83]'
                                : heat.cell
                          }`}
                        >
                          <div className="flex items-center gap-1">
                            <span className="text-xs font-black tracking-tight">
                              {bucket.isLastWeekSameDay ? `上${bucket.weekday}` : bucket.weekday}
                            </span>
                            {bucket.isToday && (
                              <span
                                className={`rounded px-1 py-0.2 font-mono text-[9px] font-black ${
                                  isSelected
                                    ? 'bg-[#FFB800] text-[#1C1F26]'
                                    : 'bg-[#FF5A26] text-white'
                                }`}
                              >
                                今
                              </span>
                            )}
                          </div>
                          <span
                            className={`mt-0.5 font-mono text-[10px] font-bold ${
                              isSelected ? 'text-white/85' : 'text-slate-400'
                            }`}
                          >
                            {bucket.shortDate}
                          </span>
                          <span
                            className={`mt-1 rounded-full px-1.5 py-0.5 font-mono text-[10px] font-black ${
                              isSelected ? 'bg-[#1C1F26]/25 text-white' : heat.badge
                            }`}
                          >
                            {bucket.tweetCount} 条
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Live Batch Progress Bar */}
            {isBatchSyncRunning && syncState && (
              <div className="rounded-xl border-2 border-[#007F83] bg-slate-800/60 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs font-extrabold text-slate-100">
                  <span className="inline-flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin text-[#007F83]" />
                    {syncState.scope === 'add' ? '正在补齐新增账号' : '正在实时同步'}{' '}
                    {syncState.currentHandle ? `@${syncState.currentHandle}` : '...'}
                  </span>
                  <span className="text-[#007F83]">
                    {syncState.completedCount} / {syncState.totalCount} · 本轮新增 +
                    {syncState.newTweetsSoFar} 条
                    {(syncState.yesterdayNewTweetsSoFar ?? 0) > 0
                      ? `（今日 +${syncState.todayNewTweetsSoFar ?? 0} · 补全昨日 +${syncState.yesterdayNewTweetsSoFar}）`
                      : ''}
                  </span>
                </div>
                <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full border border-slate-700 bg-slate-950">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#007F83] via-[#FFB800] to-[#FF5A26] transition-all duration-300"
                    style={{
                      width: `${Math.max(
                        6,
                        Math.round(
                          ((syncState.completedCount || 0) / Math.max(1, syncState.totalCount || 1)) *
                            100
                        )
                      )}%`,
                    }}
                  />
                </div>
              </div>
            )}

            {/* Toast / Error Banners */}
            {toastMsg && (
              <div
                className={`flex items-center justify-between gap-2 rounded-xl border-2 px-3.5 py-2 text-xs font-extrabold ${
                  toastMsg.kind === 'ok'
                    ? 'border-[#007F83] bg-[#007F83]/15 text-slate-100'
                    : 'border-[#FF5A26] bg-[#FF5A26]/15 text-[#FF5A26]'
                }`}
              >
                <span className="flex items-center gap-1.5">
                  {toastMsg.kind === 'ok' ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-[#007F83]" />
                  ) : (
                    <AlertCircle className="h-4 w-4 shrink-0 text-[#FF5A26]" />
                  )}
                  {toastMsg.text}
                </span>
                <button
                  type="button"
                  aria-label="关闭提示"
                  onClick={() => setToastMsg(null)}
                  className="opacity-70 hover:opacity-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {(errorBanner || translator.errorMsg) && (
              <div role="status" className="flex items-center gap-2 rounded-xl border-2 border-[#FF5A26] bg-[#FF5A26]/10 px-3.5 py-2 text-xs font-extrabold text-[#FF5A26]">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{errorBanner || translator.errorMsg}</span>
              </div>
            )}
          </div>
        </section>

        {/* Main 2-Column Layout: Left Account Roster + Right Live Stream */}
        <div className="grid grid-cols-1 gap-5 md:grid-cols-[270px_minmax(0,1fr)] lg:grid-cols-[300px_minmax(0,1fr)]">
          {/* Mobile Watchlist Collapse Bar (prevents 2800px account list from burying tweets on <md screens) */}
          <div className="md:hidden">
            <button
              type="button"
              aria-expanded={mobileRosterOpen}
              onClick={() => setMobileRosterOpen((v) => !v)}
              className="te-keycap flex w-full items-center justify-between rounded-2xl border-2 border-slate-800 bg-slate-900 px-4 py-2.5 font-mono text-xs font-extrabold text-slate-100"
            >
              <span>
                📡 监听账号管理与筛选 ({accounts.length} 席{selectedAccount ? ` · 当前 @${selectedAccount}` : ''})
              </span>
              <span className="rounded-full border border-[#1C1F26] bg-[#FFB800] px-2.5 py-0.5 text-[11px] font-black text-[#1C1F26]">
                {mobileRosterOpen ? '收起列表 ▴' : '展开管理 ▾'}
              </span>
            </button>
          </div>

          {/* Left Rail: Add Accounts + Watchlist */}
          <aside className={`${mobileRosterOpen ? 'block' : 'hidden'} space-y-4 md:sticky md:top-24 md:block md:max-h-[calc(100vh-7rem)] md:self-start md:overflow-y-auto md:pr-1`}>
            {/* Add Account Box (local mode only) */}
            {!IS_STATIC_DEMO && (
            <form
              onSubmit={(e) => void handleAddAccounts(e)}
              className="brutalist-shadow rounded-2xl border-2 border-slate-800 bg-slate-900 p-3.5"
            >
              <div className="mb-2 flex items-center justify-between">
                <h2 className="flex items-center gap-1.5 font-mono text-xs font-black uppercase text-slate-100">
                  <Plus className="h-3.5 w-3.5 text-[#FF5A26]" />
                  <span>添加推特账号</span>
                </h2>
                <button
                  type="button"
                  onClick={() => setBatchMode((v) => !v)}
                  className="font-mono text-[10px] font-bold text-[#007F83] hover:text-[#FF5A26]"
                >
                  {batchMode ? '单行输入' : '批量粘贴'}
                </button>
              </div>

              {batchMode ? (
                <textarea
                  rows={3}
                  value={addInput}
                  onChange={(e) => setAddInput(e.target.value)}
                  placeholder={'粘贴多个账号或主页链接，每行一个：\n@karpathy\nhttps://x.com/ylecun'}
                  className="w-full rounded-xl border-2 border-slate-800 bg-slate-950 px-3 py-2 font-mono text-xs font-bold text-slate-100 placeholder:text-slate-500 focus:border-[#007F83] focus:outline-none"
                />
              ) : (
                <input
                  type="text"
                  value={addInput}
                  onChange={(e) => setAddInput(e.target.value)}
                  placeholder="输入 @handle 或 x.com/handle"
                  className="w-full rounded-xl border-2 border-slate-800 bg-slate-950 px-3 py-2 font-mono text-xs font-bold text-slate-100 placeholder:text-slate-500 focus:border-[#007F83] focus:outline-none"
                />
              )}

              <button
                type="submit"
                disabled={addingAccounts || !addInput.trim()}
                className="te-keycap mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-xl border-2 border-[#1C1F26] bg-[#007F83] px-3 py-1.5 text-xs font-black text-white transition hover:bg-[#FFB800] hover:text-[#1C1F26] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {addingAccounts ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    正在验证并拉取推文...
                  </>
                ) : (
                  <>
                    <Plus className="h-3.5 w-3.5" />
                    添加并立即同步
                  </>
                )}
              </button>
            </form>
            )}

            {/* Watchlist Roster */}
            <div className="brutalist-shadow rounded-2xl border-2 border-slate-800 bg-slate-900 p-3.5">
              <div className="mb-2.5 flex items-center justify-between border-b-2 border-slate-800 pb-2">
                <h2 className="flex items-center gap-1.5 font-mono text-xs font-black uppercase text-slate-100">
                  <Users className="h-3.5 w-3.5 text-[#007F83]" />
                  <span>
                    监听账号 ({filteredAccounts.length}
                    {filteredAccounts.length !== accounts.length ? `/${accounts.length}` : ''})
                  </span>
                </h2>
                {!IS_STATIC_DEMO && (
                  <button
                    type="button"
                    onClick={() => void handleResetDefaults()}
                    title="补全默认关注清单中缺失的账号"
                    className="inline-flex items-center gap-1 font-mono text-[10px] font-bold text-slate-400 hover:text-[#007F83]"
                  >
                    <RotateCcw className="h-3 w-3" />
                    补全名单
                  </button>
                )}
              </div>

              {/* Account Quick Search */}
              <div className="relative mb-2">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#007F83]" />
                <input
                  type="text"
                  value={accountSearch}
                  onChange={(e) => {
                    setAccountSearch(e.target.value);
                    setAccountListLimit(40);
                  }}
                  placeholder={`筛选 ${accounts.length} 个账号名或 @handle...`}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 py-1.5 pl-8 pr-7 font-mono text-[11px] font-bold text-slate-100 placeholder:text-slate-500 focus:border-[#007F83] focus:outline-none"
                />
                {accountSearch && (
                  <button
                    type="button"
                    onClick={() => setAccountSearch('')}
                    className="absolute right-2 top-1.5 text-slate-400 hover:text-slate-100"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {/* Category Filter Chips */}
              {categoryCounts.length > 1 && (
                <div className="mb-2 flex flex-wrap gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedCategory('all');
                      handleSelectAccount(null);
                      setAccountListLimit(40);
                    }}
                    className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-extrabold transition ${
                      selectedCategory === 'all'
                        ? 'border-[#1C1F26] bg-[#007F83] text-white'
                        : 'border-slate-700 bg-slate-950 text-slate-300 hover:border-[#007F83]'
                    }`}
                  >
                    全部 {accounts.length}
                  </button>
                  {categoryCounts.map(([cat, count]) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => {
                        setSelectedCategory(cat);
                        handleSelectAccount(null);
                        setAccountListLimit(40);
                      }}
                      className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-extrabold transition ${
                        selectedCategory === cat
                          ? 'border-[#1C1F26] bg-[#007F83] text-white'
                          : 'border-slate-700 bg-slate-950 text-slate-300 hover:border-[#007F83]'
                      }`}
                    >
                      {cat} {count}
                    </button>
                  ))}
                </div>
              )}

              {/* Day Activity / Retained Window quick toggle */}
              <div className="mb-2.5 flex flex-wrap items-center gap-1 font-mono text-[10px] font-bold">
                {(
                  [
                    ['all', `全部 (${accounts.length})`],
                    [
                      'activeDay',
                      `${activeDay === 'all' ? '有动态' : `${activeSelectionShortLabel}有动态`} (${activeDayAccountCount})`,
                    ],
                    ['window', `${retentionShortLabel} (${stats?.accountsWithTweets ?? 0})`],
                  ] as const
                ).map(([st, label]) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => {
                      setAccountStatusFilter(st);
                      setAccountListLimit(40);
                    }}
                    className={`rounded-lg border px-1.5 py-0.5 transition ${
                      accountStatusFilter === st
                        ? 'border-[#1C1F26] bg-[#FFB800] text-[#1C1F26]'
                        : 'border-slate-800 bg-slate-950 text-slate-400 hover:border-[#007F83]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="space-y-1.5">
                {/* All Accounts aggregate item */}
                <button
                  type="button"
                  onClick={() => handleSelectAccount(null)}
                  className={`flex w-full items-center justify-between rounded-xl border-2 px-3 py-2 text-left text-xs font-extrabold transition ${
                    selectedAccount === null
                      ? 'brutalist-shadow-sm border-[#1C1F26] bg-[#007F83] text-white'
                      : 'border-slate-800 bg-slate-950 text-slate-200 hover:border-[#007F83]'
                  }`}
                >
                  <span className="truncate">
                    {selectedCategory === 'all'
                      ? `📡 ${activeDay === 'all' ? `${retentionShortLabel}全部消息` : isWholeMonthSelected ? `${activeMonthSummary?.label || activeMonth} 全部消息` : `${activeDayBucket?.isToday ? `今天 (${activeDayBucket.weekday})` : activeDayBucket?.label || activeDay} 全部消息`}`
                      : `📡 ${selectedCategory} · ${activeDay === 'all' ? retentionShortLabel : isWholeMonthSelected ? activeMonthSummary?.shortLabel || activeMonth : activeDayBucket?.label || activeDay}`}
                  </span>
                  <span className="shrink-0 font-mono text-[11px] font-black">
                    {`${stats?.totalMatchingTweets ?? 0} 条`}
                  </span>
                </button>

                {visibleAccounts.map((acc) => {
                  const isActive = selectedAccount === acc.key;
                  const isSyncingThis =
                    Boolean(syncingHandles[acc.key]) ||
                    (isBatchSyncRunning &&
                      syncState?.currentHandle?.toLowerCase() === acc.key);
                  const statusDotClass = !acc.enabled
                    ? 'bg-slate-500'
                    : acc.lastSyncStatus === 'ok'
                      ? 'bg-emerald-500'
                      : acc.lastSyncStatus === 'partial'
                        ? 'bg-amber-400'
                        : acc.lastSyncStatus === 'error'
                          ? 'bg-[#FF5A26]'
                          : 'bg-slate-400';

                  return (
                    <div
                      key={acc.key}
                      className={`rounded-xl border-2 p-2.5 transition ${
                        isActive
                          ? 'brutalist-shadow-sm border-[#1C1F26] bg-slate-800'
                          : 'border-slate-800 bg-slate-950 hover:border-[#007F83]'
                      } ${!acc.enabled ? 'opacity-65' : ''}`}
                    >
                      <div className="flex items-start gap-2">
                        <button
                          type="button"
                          onClick={() => handleSelectAccount(acc.key)}
                          className="flex min-w-0 flex-1 items-start gap-2 text-left"
                        >
                          <div className="relative">
                            <AccountAvatar
                              src={acc.avatarUrl}
                              name={acc.displayName}
                              handle={acc.handle}
                              size="sm"
                            />
                            <span
                              title={
                                !acc.enabled
                                  ? '已暂停自动同步'
                                  : acc.pendingInitialSync
                                    ? `等待补齐${retentionShortLabel}`
                                    : acc.lastSyncStatus === 'ok'
                                      ? '已连通真实推文'
                                      : acc.lastError || '待同步'
                              }
                              className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border border-slate-900 ${statusDotClass}`}
                            />
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1">
                              <span className="truncate text-xs font-black text-slate-100">
                                {acc.displayName}
                              </span>
                              {acc.verified && (
                                <BadgeCheck className="h-3.5 w-3.5 shrink-0 text-[#007F83]" />
                              )}
                            </div>
                            <div className="truncate font-mono text-[10px] font-bold text-slate-400">
                              @{acc.handle}
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-[10px] font-bold text-slate-400">
                              {activeDay !== 'all' && !isWholeMonthSelected ? (
                                <>
                                  <span
                                    className={`rounded px-1.5 py-0.5 ${
                                      acc.dayTweetCount > 0
                                        ? 'bg-[#007F83]/20 text-[#007F83]'
                                        : 'bg-slate-900 text-slate-500'
                                    }`}
                                  >
                                    {activeDayBucket?.label || '当日'} {acc.dayTweetCount} 条
                                  </span>
                                  {acc.monthTweetCount > 0 && (
                                    <span className="text-slate-400">
                                      {activeMonthSummary?.shortLabel || '本月'} {acc.monthTweetCount}
                                    </span>
                                  )}
                                </>
                              ) : isWholeMonthSelected ? (
                                <span
                                  className={`rounded px-1.5 py-0.5 ${
                                    acc.monthTweetCount > 0
                                      ? 'bg-[#007F83]/20 text-[#007F83]'
                                      : 'bg-slate-900 text-slate-500'
                                  }`}
                                >
                                  {activeMonthSummary?.shortLabel || '本月'} {acc.monthTweetCount} 条
                                </span>
                              ) : (
                                <span
                                  className={`rounded px-1.5 py-0.5 ${
                                    acc.tweetCount > 0
                                      ? 'bg-[#007F83]/20 text-[#007F83]'
                                      : 'bg-slate-900 text-slate-500'
                                  }`}
                                >
                                  {retentionShortLabel} {acc.tweetCount} 条
                                </span>
                              )}
                              {acc.followers !== undefined && acc.followers > 0 && (
                                <span>· {formatCompactNum(acc.followers)} 粉</span>
                              )}
                            </div>
                          </div>
                        </button>

                        {/* Compact per-account controls (local mode only) */}
                        {!IS_STATIC_DEMO && (
                        <div className="flex shrink-0 flex-col items-end gap-1">
                          <button
                            type="button"
                            disabled={isSyncingThis}
                            onClick={() => void handleSyncSingle(acc)}
                            title={`立即同步 @${acc.handle}（今日 + 补全昨日）`}
                            className="rounded-lg border border-slate-700 bg-slate-900 p-1 text-slate-300 transition hover:border-[#007F83] hover:text-[#007F83] disabled:opacity-50"
                          >
                            <RefreshCw
                              className={`h-3 w-3 ${isSyncingThis ? 'animate-spin text-[#007F83]' : ''}`}
                            />
                          </button>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => void handleToggleAccount(acc)}
                              title={acc.enabled ? '暂停自动同步' : '恢复自动同步'}
                              className="rounded-md p-0.5 text-slate-400 hover:text-[#FFB800]"
                            >
                              {acc.enabled ? (
                                <Pause className="h-3 w-3" />
                              ) : (
                                <Play className="h-3 w-3" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleRemoveAccount(acc)}
                              title={`移除 @${acc.handle}`}
                              className="rounded-md p-0.5 text-slate-400 hover:text-[#FF5A26]"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                        )}
                      </div>
                    </div>
                  );
                })}

                {filteredAccounts.length > accountListLimit && (
                  <button
                    type="button"
                    onClick={() => setAccountListLimit((n) => n + 50)}
                    className="w-full rounded-xl border-2 border-slate-800 bg-slate-950 py-2 font-mono text-[11px] font-extrabold text-[#007F83] transition hover:border-[#007F83] hover:bg-slate-800"
                  >
                    展开更多账号（还有 {filteredAccounts.length - accountListLimit} 个）
                  </button>
                )}

                {filteredAccounts.length === 0 && (
                  <div className="rounded-xl border border-slate-800 bg-slate-950 py-5 text-center font-mono text-[11px] font-bold text-slate-400">
                    当前筛选下暂无账号
                  </div>
                )}
              </div>
            </div>

            {/* Collapsible Sync History */}
            {payload && payload.syncLog.length > 0 && (
              <div className="rounded-2xl border-2 border-slate-800 bg-slate-900 p-3">
                <button
                  type="button"
                  onClick={() => setShowSyncLog((v) => !v)}
                  className="flex w-full items-center justify-between font-mono text-[11px] font-extrabold text-slate-300"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <History className="h-3.5 w-3.5 text-[#007F83]" />
                    最近同步记录 ({payload.syncLog.length})
                  </span>
                  <span>{showSyncLog ? '▲' : '▼'}</span>
                </button>
                {showSyncLog && (
                  <div className="mt-2.5 space-y-1.5 border-t border-slate-800 pt-2 font-mono text-[10px] text-slate-400">
                    {payload.syncLog.slice(0, 8).map((log, idx) => (
                      <div key={`${log.at}-${idx}`} className="rounded-lg bg-slate-950 p-2">
                        <div className="flex items-center justify-between text-slate-300">
                          <span>
                            {log.scope === 'auto'
                              ? '自动续拉'
                              : log.scope === 'single' || log.scope === 'add'
                                ? `@${log.targetHandle}`
                                : '全量同步'}
                          </span>
                          <span>{formatBeijingDateTime(log.at)}</span>
                        </div>
                        <div className="mt-0.5 text-slate-400">
                          成功 {log.accountsSynced} · 新增 +{log.newTweets} · 库共 {log.totalTweets} 条
                        </div>
                        {log.note && (
                          <div className="mt-0.5 break-words text-[9px] text-slate-500">
                            {log.note}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </aside>

          {/* Right Main Column: Account Detail Banner + Search/Filter + Real-Time Feed */}
          <section className="min-w-0 space-y-4">
            {/* Selected Account Profile Banner */}
            {activeAccountObj && (
              <div className="brutalist-shadow overflow-hidden rounded-2xl border-2 border-slate-800 bg-slate-900">
                <div className="h-1.5 w-full bg-gradient-to-r from-[#007F83] via-[#FFB800] to-[#FF5A26]" />
                <div className="p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-3">
                      <AccountAvatar
                        src={activeAccountObj.avatarUrl}
                        name={activeAccountObj.displayName}
                        handle={activeAccountObj.handle}
                        size="lg"
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h2 className="text-base font-black text-slate-100">
                            {activeAccountObj.displayName}
                          </h2>
                          {activeAccountObj.verified && (
                            <BadgeCheck className="h-4 w-4 text-[#007F83]" />
                          )}
                          <span className="font-mono text-xs font-bold text-slate-400">
                            @{activeAccountObj.handle}
                          </span>
                        </div>
                        {(activeAccountObj.bio || activeAccountObj.note) && (
                          <p className="mt-1 text-xs leading-relaxed text-slate-300">
                            {activeAccountObj.bio || activeAccountObj.note}
                          </p>
                        )}
                        <div className="mt-2 flex flex-wrap items-center gap-3 font-mono text-[11px] font-bold text-slate-400">
                          {activeAccountObj.followers !== undefined && (
                            <span>
                              <strong className="text-slate-100">
                                {formatCompactNum(activeAccountObj.followers)}
                              </strong>{' '}
                              粉丝
                            </span>
                          )}
                          {activeAccountObj.tweetsCount !== undefined && (
                            <span>
                              <strong className="text-slate-100">
                                {formatCompactNum(activeAccountObj.tweetsCount)}
                              </strong>{' '}
                              原站总帖
                            </span>
                          )}
                          {activeDay !== 'all' && !isWholeMonthSelected && (
                            <span>
                              {activeDayBucket?.label || '当日'}{' '}
                              <strong className="text-[#007F83]">
                                {activeAccountObj.dayTweetCount}
                              </strong>{' '}
                              条
                            </span>
                          )}
                          <span>
                            {activeMonthSummary?.shortLabel || '本月'}留存{' '}
                            <strong className="text-[#007F83]">
                              {activeAccountObj.monthTweetCount}
                            </strong>{' '}
                            条
                          </span>
                          {activeAccountObj.location && (
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="h-3 w-3" />
                              {activeAccountObj.location}
                            </span>
                          )}
                          {activeAccountObj.website && (
                            <a
                              href={activeAccountObj.website}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[#007F83] hover:text-[#FF5A26]"
                            >
                              <Globe className="h-3 w-3" />
                              {activeAccountObj.website.replace(/^https?:\/\/(?:www\.)?/i, '').slice(0, 32)}
                            </a>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      {!isWholeMonthSelected &&
                        activeDay !== 'all' &&
                        activeAccountObj.dayTweetCount === 0 &&
                        activeAccountObj.monthTweetCount > 0 &&
                        activeMonth && (
                          <button
                            type="button"
                            onClick={() => handleSelectDay(activeMonth)}
                            className="te-keycap inline-flex items-center gap-1 rounded-full border-2 border-[#1C1F26] bg-[#FFB800] px-3 py-1 text-xs font-extrabold text-[#1C1F26] transition hover:bg-[#007F83] hover:text-white"
                          >
                            看{activeMonthSummary?.shortLabel || '本月'} ({activeAccountObj.monthTweetCount})
                          </button>
                        )}
                      {!IS_STATIC_DEMO && (
                        <button
                          type="button"
                          disabled={Boolean(syncingHandles[activeAccountObj.key])}
                          onClick={() => void handleSyncSingle(activeAccountObj, 'recent')}
                          title="同步今日最新动态并补全前一天完整时间线"
                          className="te-keycap inline-flex items-center gap-1.5 rounded-full border-2 border-[#1C1F26] bg-[#007F83] px-3 py-1 text-xs font-extrabold text-white transition hover:bg-[#FFB800] hover:text-[#1C1F26] disabled:opacity-60"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${
                              syncingHandles[activeAccountObj.key] ? 'animate-spin' : ''
                            }`}
                          />
                          同步今昨
                        </button>
                      )}
                      <a
                        href={`https://x.com/${activeAccountObj.handle}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-full border-2 border-slate-800 bg-slate-950 px-3 py-1 font-mono text-xs font-extrabold text-slate-200 hover:border-[#007F83] hover:text-[#007F83]"
                      >
                        X 主页
                        <ExternalLink className="h-3 w-3" />
                      </a>
                      <button
                        type="button"
                        onClick={() => handleSelectAccount(null)}
                        className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs font-bold text-slate-400 hover:text-slate-100"
                      >
                        返回全部
                      </button>
                    </div>
                  </div>

                  {activeAccountObj.lastError && (
                    <div className="mt-2.5 rounded-xl border border-[#FF5A26]/50 bg-[#FF5A26]/10 px-3 py-1.5 font-mono text-[11px] font-bold text-[#FF5A26]">
                      最近同步说明：{activeAccountObj.lastError}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Search & High-Signal Filter Toolbar */}
            <div className="brutalist-shadow-sm space-y-2.5 rounded-2xl border-2 border-slate-800 bg-slate-900 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[220px] flex-1">
                  <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#007F83]" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={`在「${activeDayDisplayLabel}」中搜索（多词空格 AND、-排除词、外链域名、@账号或 π0/sim2real）...`}
                    className="w-full rounded-full border-2 border-slate-800 bg-slate-950 py-1.5 pl-9 pr-8 text-xs font-bold text-slate-100 placeholder:text-slate-500 focus:border-[#007F83] focus:outline-none"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-100"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>

                <select
                  aria-label="推文排序方式"
                  value={sortBy}
                  onChange={(e) => {
                    setSortBy(e.target.value as TwitterStreamSort);
                    setVisibleLimit(INITIAL_TWEET_COUNT);
                  }}
                  className="rounded-full border-2 border-slate-800 bg-slate-950 px-3 py-1.5 font-mono text-[11px] font-extrabold text-slate-200 focus:border-[#007F83] focus:outline-none"
                >
                  <option value="latest">按时间最新</option>
                  <option value="bookmarks">🔖 按收藏热度</option>
                  <option value="signal">⚡ 按干货信号</option>
                  <option value="likes">❤️ 按点赞热度</option>
                  <option value="views">👁️ 按浏览量</option>
                </select>
              </div>

              {/* 8 Signal Filter Pills with Live Counts */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      ['all', '全部', filterCounts?.all],
                      ['embodied', '🦾 具身专场', filterCounts?.embodied],
                      ['code_paper', '💻 论文·GitHub', filterCounts?.code_paper],
                      ['links', '🔗 含外链', filterCounts?.links],
                      ['media', '🖼️ 图·视频', filterCounts?.media],
                      ['video', '🎬 视频', filterCounts?.video],
                      ['article', '📄 X长文', filterCounts?.article],
                      ['highlights', '✨ 精华', filterCounts?.highlights],
                    ] as Array<[TwitterStreamFilter, string, number | undefined]>
                  ).map(([key, label, count]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        setStreamFilter(key);
                        setVisibleLimit(INITIAL_TWEET_COUNT);
                      }}
                      className={`inline-flex items-center gap-1 rounded-full border-2 px-2.5 py-1 text-[11px] font-extrabold transition ${
                        streamFilter === key
                          ? 'border-[#1C1F26] bg-[#007F83] text-white'
                          : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-[#007F83]'
                      }`}
                    >
                      <span>{label}</span>
                      {count !== undefined && (
                        <span
                          className={`rounded-full px-1.5 py-0 font-mono text-[10px] font-black ${
                            streamFilter === key
                              ? 'bg-[#1C1F26]/25 text-white'
                              : 'bg-slate-800 text-slate-400'
                          }`}
                        >
                          {count}
                        </span>
                      )}
                    </button>
                  ))}
                </div>

                {/* Reading Controls (Folo-style) & Batch Selection Controls */}
                <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] font-extrabold">
                  <ReadingToolbarControls
                    unreadCount={unreadTweetCount}
                    sessionReadCount={sessionReadCount}
                    preferences={readPrefs}
                    persisted={readStatePersisted}
                    retentionDays={readStateRetentionDays}
                    showVideoOption
                    markAllLabel="当前列表已读"
                    onUpdatePreferences={updateReadPrefs}
                    onMarkAllRead={handleMarkAllRead}
                    onClearSessionPins={clearSessionPins}
                  />

                  <button
                    type="button"
                    onClick={() => {
                      setSelectMode((v) => !v);
                    }}
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 transition ${
                      selectMode || selectedTweetsList.length > 0
                        ? 'border-[#1C1F26] bg-[#FFB800] text-[#1C1F26]'
                        : 'border-slate-700 bg-slate-950 text-slate-300 hover:border-[#007F83]'
                    }`}
                  >
                    <CheckSquare className="h-3.5 w-3.5" />
                    <span>
                      {selectedTweetsList.length > 0
                        ? `已选 ${selectedTweetsList.length} 条`
                        : selectMode
                          ? '退出勾选'
                          : '批量勾选'}
                    </span>
                  </button>
                </div>
              </div>
            </div>

            {/* Feed Cards / Loading / Empty State */}
            {loading ? (
              <div className="brutalist-shadow rounded-2xl border-2 border-slate-800 bg-slate-900 p-10 text-center">
                <Loader2 className="mx-auto mb-2.5 h-6 w-6 animate-spin text-[#007F83]" />
                <p className="font-mono text-xs font-extrabold text-slate-300">
                  正在读取 {activeDayDisplayLabel} 的推文流与账号状态...
                </p>
              </div>
            ) : !currentPayload && errorBanner ? null : effectiveTweets.length === 0 ? (
              <div className="brutalist-shadow rounded-2xl border-2 border-slate-800 bg-slate-900 p-10 text-center">
                <AtSign className="mx-auto mb-3 h-8 w-8 text-[#007F83]" />
                <h3 className="text-sm font-black text-slate-100">
                  {onlyUnread && visibleTweets.length > 0
                    ? `${activeDayDisplayLabel} 的推文已全部读完`
                    : activeAccountObj && activeDay !== 'all' && activeAccountObj.dayTweetCount === 0
                      ? `@${activeAccountObj.handle} 在 ${activeDayDisplayLabel} 暂无推文`
                      : activeAccountObj && activeAccountObj.tweetCount === 0
                        ? `@${activeAccountObj.handle} ${retentionShortLabel}暂无留存推文`
                        : searchQuery || streamFilter !== 'all'
                          ? `${activeDayDisplayLabel} 下没有符合筛选条件的推文`
                          : `${activeDayDisplayLabel} 暂无推文记录`}
                </h3>
                <p className="mt-1 text-xs font-medium text-slate-400">
                  {onlyUnread && visibleTweets.length > 0
                    ? `当前视图共有 ${visibleTweets.length} 条推文均已标记为已读，可关闭「仅看未读」浏览全部。`
                    : activeAccountObj &&
                        activeDay !== 'all' &&
                        activeAccountObj.dayTweetCount === 0 &&
                        activeAccountObj.tweetCount > 0
                      ? `该账号${retentionShortLabel}共有 ${activeAccountObj.tweetCount} 条推文，可一键查看${activeAccountObj.monthTweetCount > 0 ? `${activeMonthSummary?.label || '本月'}全部` : `${retentionShortLabel}全部`}动态或同步今日并补全昨日。`
                      : activeAccountObj
                        ? `点击下方按钮可立即同步 @${activeAccountObj.handle} 今日动态并补全昨日，或回补${retentionShortLabel}推文。`
                        : searchQuery || streamFilter !== 'all'
                          ? '可以尝试清空搜索词或切换回「全部」查看当前范围所有已同步推文。'
                          : '可以点击上方月历切换月份或日期，或点击下方按钮同步今日并补全昨日推文。'}
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  {onlyUnread && visibleTweets.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => updateReadPrefs({ onlyUnread: false })}
                      className="te-keycap inline-flex items-center gap-1.5 rounded-full border-2 border-[#1C1F26] bg-[#007F83] px-4 py-1.5 text-xs font-black text-white"
                    >
                      显示全部 {visibleTweets.length} 条推文
                    </button>
                  ) : activeAccountObj &&
                  activeDay !== 'all' &&
                  activeAccountObj.dayTweetCount === 0 &&
                  activeAccountObj.tweetCount > 0 ? (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          handleSelectDay(
                            activeAccountObj.monthTweetCount > 0 && activeMonth ? activeMonth : 'all'
                          )
                        }
                        className="te-keycap inline-flex items-center gap-1.5 rounded-full border-2 border-[#1C1F26] bg-[#007F83] px-4 py-1.5 text-xs font-black text-white"
                      >
                        {activeAccountObj.monthTweetCount > 0
                          ? `查看 @${activeAccountObj.handle} ${activeMonthSummary?.shortLabel || '本月'}全部 (${activeAccountObj.monthTweetCount})`
                          : `查看 @${activeAccountObj.handle} ${retentionShortLabel}全部 (${activeAccountObj.tweetCount})`}
                      </button>
                      {!IS_STATIC_DEMO && (
                        <button
                          type="button"
                          disabled={Boolean(syncingHandles[activeAccountObj.key])}
                          onClick={() => void handleSyncSingle(activeAccountObj, 'recent')}
                          className="rounded-full border-2 border-slate-800 bg-slate-950 px-3.5 py-1.5 text-xs font-extrabold text-slate-200 hover:border-[#007F83]"
                        >
                          同步今日 + 补全昨日
                        </button>
                      )}
                    </>
                  ) : activeAccountObj ? (
                    <>
                      {!IS_STATIC_DEMO && (
                        <>
                          <button
                            type="button"
                            disabled={Boolean(syncingHandles[activeAccountObj.key])}
                            onClick={() => void handleSyncSingle(activeAccountObj, 'recent')}
                            className="te-keycap inline-flex items-center gap-1.5 rounded-full border-2 border-[#1C1F26] bg-[#FF5A26] px-4 py-1.5 text-xs font-black text-white"
                          >
                            <RefreshCw
                              className={`h-3.5 w-3.5 ${
                                syncingHandles[activeAccountObj.key] ? 'animate-spin' : ''
                              }`}
                            />
                            同步今日 + 补全昨日
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(syncingHandles[activeAccountObj.key])}
                            onClick={() => void handleSyncSingle(activeAccountObj, 'window')}
                            className="rounded-full border-2 border-slate-800 bg-slate-950 px-3.5 py-1.5 text-xs font-extrabold text-slate-200 hover:border-[#007F83]"
                          >
                            回补{retentionShortLabel}推文
                          </button>
                        </>
                      )}
                      {IS_STATIC_DEMO && (
                        <button
                          type="button"
                          onClick={() => handleSelectAccount(null)}
                          className="rounded-full border-2 border-slate-800 bg-slate-950 px-3.5 py-1.5 text-xs font-extrabold text-slate-200 hover:border-[#007F83]"
                        >
                          返回全部账号动态
                        </button>
                      )}
                    </>
                  ) : searchQuery || streamFilter !== 'all' ? (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setStreamFilter('all');
                      }}
                      className="rounded-full border-2 border-slate-800 bg-slate-950 px-3.5 py-1.5 text-xs font-extrabold text-slate-200 hover:border-[#007F83]"
                    >
                      重置筛选条件
                    </button>
                  ) : (
                    <>
                      {!IS_STATIC_DEMO && (
                        <button
                          type="button"
                          disabled={isBatchSyncRunning}
                          onClick={() =>
                            void handleSyncAll({
                              dateScope: 'recent',
                              label: `今日 (${todayBucket?.weekday || '今天'}) + 补全昨日 (${yesterdayBucket?.shortDate || '昨天'}) 推文同步`,
                            })
                          }
                          className="te-keycap inline-flex items-center gap-1.5 rounded-full border-2 border-[#1C1F26] bg-[#FF5A26] px-4 py-1.5 text-xs font-black text-white"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${isBatchSyncRunning ? 'animate-spin' : ''}`}
                          />
                          立即同步今日 + 补全昨日
                        </button>
                      )}
                      {!isWholeMonthSelected && activeMonth && activeMonthScopedTweetCount > 0 ? (
                        <button
                          type="button"
                          onClick={() => handleSelectDay(activeMonth)}
                          className="rounded-full border-2 border-slate-800 bg-slate-950 px-3.5 py-1.5 text-xs font-extrabold text-slate-200 hover:border-[#007F83]"
                        >
                          查看{activeMonthSummary?.label || '本月'}全部 ({activeMonthScopedTweetCount})
                        </button>
                      ) : (
                        windowMeta?.currentMonth &&
                        activeMonth !== windowMeta.currentMonth && (
                          <button
                            type="button"
                            onClick={() => handleSelectDay(windowMeta.currentMonth)}
                            className="rounded-full border-2 border-slate-800 bg-slate-950 px-3.5 py-1.5 text-xs font-extrabold text-slate-200 hover:border-[#007F83]"
                          >
                            切换到本月全部
                          </button>
                        )
                      )}
                    </>
                  )}
                </div>
              </div>
            ) : (
              <div ref={tweetStreamListRef} className="space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2 px-1 font-mono text-[11px] font-bold text-slate-400">
                  <span>
                    <strong className="text-[#007F83]">{activeDayDisplayLabel}</strong> · 当前显示{' '}
                    {effectiveTweets.length} / {totalMatchingTweets} 条真实推文
                    {unreadTweetCount > 0 ? ` · ${unreadTweetCount} 条未读` : ' · 已全部读完'}
                    {activeAccountObj ? ` · @${activeAccountObj.handle}` : ' · 全部账号合并流'}
                  </span>
                  <span className="hidden items-center gap-1.5 lg:inline-flex">
                    <Keyboard className="h-3.5 w-3.5 text-[#007F83]" />
                    <span>J/K 切换 · M 已读 · O 原推 · S 速记 · T 翻译</span>
                  </span>
                </div>

                {displayGroups.map((group) => {
                  if (group.kind === 'thread') {
                    const groupKeys = group.tweets.map((t) => twitterReadKey(t));
                    const groupUnread = group.tweets.some((t) => !isTweetRead(t));
                    return (
                      <ThreadGroupCard
                        key={group.id}
                        group={group}
                        translatorEnabled={translator.enabled}
                        onSelectAccount={(k) => handleSelectAccount(k)}
                        onOpenLightbox={handleOpenLightbox}
                        focusedTweetId={focusedTweetId}
                        isUnread={groupUnread}
                        dimReadItems={readPrefs.dimReadItems}
                        autoPlayVideo={readPrefs.autoPlayVideo}
                        onToggleRead={() => toggleTweetKeysRead(groupKeys, !groupUnread)}
                        onMarkRead={() => markTweetKeysRead(groupKeys)}
                        hoverProps={getHoverProps(groupKeys, groupUnread)}
                        readKeysAttr={encodeReadKeysAttr(groupKeys)}
                        selectMode={selectMode}
                        selectedTweetIds={selectedTweetIds}
                        onToggleSelect={handleToggleSelectTweet}
                      />
                    );
                  }
                  const leadKey = twitterReadKey(group.lead);
                  const leadUnread = !isTweetRead(group.lead);
                  return (
                    <TweetCard
                      key={group.id}
                      tweet={group.lead}
                      translatorEnabled={translator.enabled}
                      onSelectAccount={(k) => handleSelectAccount(k)}
                      onOpenLightbox={handleOpenLightbox}
                      isFocused={focusedTweetId === group.lead.id}
                      isUnread={leadUnread}
                      dimReadItems={readPrefs.dimReadItems}
                      autoPlayVideo={readPrefs.autoPlayVideo}
                      onToggleRead={() => toggleTweetKeysRead([leadKey], !leadUnread)}
                      onMarkRead={() => markTweetKeysRead([leadKey])}
                      hoverProps={getHoverProps([leadKey], leadUnread)}
                      readKeysAttr={encodeReadKeysAttr([leadKey])}
                      selectMode={selectMode}
                      isSelected={selectedTweetIds.has(group.lead.id)}
                      onToggleSelect={handleToggleSelectTweet}
                    />
                  );
                })}

                {currentPayload?.nextOffset != null && (
                  <div className="pt-2 text-center">
                    <button
                      type="button"
                      onClick={() => setVisibleLimit((v) => v + 30)}
                      className="te-keycap inline-flex items-center gap-1.5 rounded-full border-2 border-[#1C1F26] bg-slate-900 px-5 py-2 text-xs font-black text-slate-100 transition hover:bg-[#FFB800] hover:text-[#1C1F26]"
                    >
                      加载更多推文（剩余 {Math.max(0, totalMatchingTweets - visibleTweets.length)} 条）
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>

        {/* Floating Multi-Select Export & Knowledge Capture Dock */}
        {(selectMode || selectedTweetsList.length > 0) && (
          <div className="sticky bottom-4 z-30 mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-2.5 rounded-2xl border-2 border-[#1C1F26] bg-slate-900/95 px-4 py-2.5 backdrop-blur brutalist-shadow-lg">
            <div className="flex items-center gap-2 font-mono text-xs font-black text-slate-100">
              <span className="rounded-full bg-[#FFB800] px-2.5 py-0.5 text-[#1C1F26]">
                已选 {selectedTweetsList.length} 条
              </span>
              <button
                type="button"
                onClick={handleSelectAllVisible}
                className="text-[11px] font-bold text-[#007F83] hover:text-[#FF5A26]"
              >
                全选当前 ({effectiveTweets.length})
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={selectedTweetsList.length === 0}
                onClick={() => void handleCopyBatchMarkdown()}
                className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-950 px-3 py-1 text-xs font-extrabold text-slate-200 hover:border-[#007F83] disabled:opacity-40"
              >
                <Copy className="h-3.5 w-3.5" />
                复制 MD
              </button>
              <button
                type="button"
                disabled={selectedTweetsList.length === 0}
                onClick={handleDownloadBatchMarkdown}
                className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-950 px-3 py-1 text-xs font-extrabold text-slate-200 hover:border-[#007F83] disabled:opacity-40"
              >
                <Download className="h-3.5 w-3.5" />
                导出 .md
              </button>
              <button
                type="button"
                onClick={handleClearSelection}
                className="rounded-full border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs font-bold text-slate-400 hover:text-slate-100"
              >
                清空
              </button>
            </div>
          </div>
        )}

        {/* Image Lightbox Modal */}
        {lightboxState && (
          <TwitterImageLightboxModal
            images={lightboxState.images}
            index={lightboxState.index}
            tweetUrl={lightboxState.tweetUrl}
            onChangeIndex={(nextIndex) =>
              setLightboxState((prev) => (prev ? { ...prev, index: nextIndex } : null))
            }
            onClose={() => setLightboxState(null)}
          />
        )}

        {/* On-Demand Hotspot Digest Brief Modal */}
        <TwitterDigestBriefModal
          open={digestModalOpen}
          loading={digestLoading}
          brief={digestBrief}
          error={digestError}
          onClose={() => setDigestModalOpen(false)}
          onRegenerate={(forceLocal) => void handleGenerateDigest(Boolean(forceLocal))}
        />
      </div>
    </TranslationScope>
  );
}
