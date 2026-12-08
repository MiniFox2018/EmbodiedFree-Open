'use client';

import React, { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { Check, Copy, Cpu, ListTree, Play } from 'lucide-react';
import { markStudyLabVerified } from '@/lib/study-progress/client';
import { slugifyHeading as slugifyClientHeading } from '@/lib/markdown-utils';

const PyodideRunner = dynamic(
  () => import('./PyodideRunner').then((m) => m.PyodideRunner),
  { ssr: false }
);

export interface LectureTocItem {
  id: string;
  label: React.ReactNode;
}

export interface LectureHeadingMeta {
  id: string;
  text: string;
}

export function LectureTocIsland({
  items,
  allHeadings,
}: {
  items: LectureTocItem[];
  allHeadings: LectureHeadingMeta[];
}) {
  const [tocExpanded, setTocExpanded] = useState(false);
  const highlightTimerRef = useRef<number | null>(null);
  const highlightedElRef = useRef<HTMLElement | null>(null);

  function highlightAndScrollTo(targetId: string) {
    const el = document.getElementById(targetId);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (highlightedElRef.current && highlightedElRef.current !== el) {
      highlightedElRef.current.removeAttribute('data-lecture-highlight');
    }
    el.setAttribute('data-lecture-highlight', 'true');
    highlightedElRef.current = el;
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      el.removeAttribute('data-lecture-highlight');
      if (highlightedElRef.current === el) {
        highlightedElRef.current = null;
      }
      highlightTimerRef.current = null;
    }, 2600);
  }

  useEffect(() => {
    const resolveHash = () => {
      const rawHash = window.location.hash.replace(/^#/, '').trim();
      if (!rawHash) return;
      let decoded = rawHash;
      try {
        decoded = decodeURIComponent(rawHash);
      } catch {
        decoded = rawHash;
      }
      const targetSlug = slugifyClientHeading(decoded);
      const compactSlug = targetSlug.replace(/-/g, '');
      const lowerRaw = decoded.toLowerCase();

      const matched =
        allHeadings.find((h) => h.id === decoded) ||
        allHeadings.find((h) => h.id === targetSlug) ||
        allHeadings.find((h) => h.id.replace(/-/g, '') === compactSlug) ||
        allHeadings.find((h) => h.text.toLowerCase() === lowerRaw) ||
        allHeadings.find((h) => h.text.toLowerCase().includes(lowerRaw));

      highlightAndScrollTo(matched ? matched.id : decoded);
    };

    const initialTimer = window.setTimeout(resolveHash, 60);
    window.addEventListener('hashchange', resolveHash);
    return () => {
      window.clearTimeout(initialTimer);
      window.removeEventListener('hashchange', resolveHash);
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
      if (highlightedElRef.current) {
        highlightedElRef.current.removeAttribute('data-lecture-highlight');
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allHeadings]);

  if (items.length === 0) return null;

  const visibleItems = tocExpanded ? items : items.slice(0, 4);

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950/70 px-3.5 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-mono text-xs font-extrabold text-slate-200">
          <ListTree className="h-3.5 w-3.5 text-[#007F83]" />
          <span>本章目录 ({items.length} 节)</span>
        </div>
        {items.length > 4 && (
          <button
            type="button"
            onClick={() => setTocExpanded((prev) => !prev)}
            className="rounded-full border border-slate-700 bg-slate-900 px-2.5 py-0.5 font-mono text-[11px] font-bold text-[#8F5300] transition hover:bg-slate-800 dark:text-[#FFB800]"
          >
            {tocExpanded ? '收起目录 ▲' : `展开全部 ${items.length} 节 ▼`}
          </button>
        )}
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {visibleItems.map((h) => (
          <a
            key={h.id}
            href={`#${h.id}`}
            onClick={(e) => {
              e.preventDefault();
              window.history.replaceState(null, '', `#${h.id}`);
              highlightAndScrollTo(h.id);
            }}
            className="rounded-full border border-slate-800 bg-slate-900 px-2.5 py-0.5 text-left font-mono text-xs font-bold text-slate-200 transition hover:border-[#FFB800] hover:bg-[#FFB800] hover:text-[#1C1F26]"
          >
            {h.label}
          </a>
        ))}
      </div>
    </div>
  );
}

export function LectureCodeBlockIsland({
  lang,
  code,
  highlightedCode,
  isPython,
  canRunInBrowser,
  nativeBadge,
  labNodeId,
  onLabVerified,
}: {
  lang: string;
  code: string;
  highlightedCode: React.ReactNode;
  isPython: boolean;
  canRunInBrowser: boolean;
  nativeBadge: { shortText: string; tooltip: string } | null;
  labNodeId?: string;
  onLabVerified?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [sandboxOpen, setSandboxOpen] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="brutalist-shadow my-5 overflow-hidden rounded-2xl border-2 border-[#1C1F26] bg-[#161B26] text-[#FAF5E8]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-[#1C1F26] bg-[#21293A] px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#FF5A26]" />
            <span className="h-2.5 w-2.5 rounded-full bg-[#FFB800]" />
            <span className="h-2.5 w-2.5 rounded-full bg-[#38B5B0]" />
          </span>
          <span className="rounded-full border border-[#1C1F26] bg-[#FFB800] px-2.5 py-0.5 font-mono text-xs font-black uppercase text-[#1C1F26]">
            ✦ CODE // {lang}
          </span>
          {isPython && nativeBadge && (
            <span
              title={nativeBadge.tooltip}
              className="inline-flex items-center gap-1 rounded-full border border-white/20 bg-[#161B26] px-2.5 py-0.5 font-mono text-[11px] font-bold text-[#FAF5E8]/75"
            >
              <Cpu className="h-3 w-3 text-[#FF5A26]" />
              <span>{nativeBadge.shortText}</span>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canRunInBrowser && (
            <button
              type="button"
              onClick={() => setSandboxOpen((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 rounded-full border border-[#1C1F26] px-3 py-1 font-mono text-xs font-black transition ${
                sandboxOpen
                  ? 'bg-[#FF5A26] text-white'
                  : 'bg-[#38B5B0] text-[#11141B] hover:bg-[#FFB800]'
              }`}
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              <span>{sandboxOpen ? '收起沙箱' : '▶ 在线运行'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#FFB800] bg-[#161B26] px-3 py-1 font-mono text-xs font-bold text-[#FFB800] transition hover:bg-[#FFB800] hover:text-[#1C1F26]"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5" />
                <span>已复制</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                <span>复制代码</span>
              </>
            )}
          </button>
        </div>
      </div>

      <pre className="overflow-x-auto p-4 font-mono text-[13px] leading-6 text-[#FAF5E8] sm:text-[13.5px]">
        <code>{highlightedCode}</code>
      </pre>

      {canRunInBrowser && sandboxOpen && (
        <PyodideRunner
          initialCode={code}
          autoRunOnMount
          onClose={() => setSandboxOpen(false)}
          onRunSuccess={() => {
            if (labNodeId) markStudyLabVerified(labNodeId);
            onLabVerified?.();
          }}
        />
      )}
    </div>
  );
}
