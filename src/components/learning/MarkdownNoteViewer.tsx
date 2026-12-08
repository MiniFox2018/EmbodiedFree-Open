'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { ListTree } from 'lucide-react';
import 'katex/dist/katex.min.css';
import type { LearningNode } from '@/lib/types';
import { slugifyHeading } from '@/lib/markdown-utils';
import { LectureMarkdownBlocks } from './LectureMarkdownBlocks';
import {
  type HeadingBlock,
  parseMarkdownBlocks,
  renderInline,
} from './markdown-core';

export { renderInline, slugifyHeading };

export type MarkdownNoteLinkTarget = Pick<
  LearningNode,
  'node_id' | 'title' | 'note_track' | 'note_file'
>;

export interface MarkdownNoteViewerProps {
  markdown: string;
  nodes?: readonly MarkdownNoteLinkTarget[];
  currentNode?: MarkdownNoteLinkTarget | null;
  onSelectNode?: (nodeId: string, headingAnchor?: string) => void;
  onLabVerified?: () => void;
  scrollToHeading?: string | null;
  hideLeadingH1?: boolean;
}

export function MarkdownNoteViewer({
  markdown,
  nodes,
  currentNode,
  onSelectNode,
  onLabVerified,
  scrollToHeading,
  hideLeadingH1,
}: MarkdownNoteViewerProps) {
  const blocks = useMemo(() => parseMarkdownBlocks(markdown), [markdown]);
  const h2Headings = useMemo(
    () => blocks.filter((b): b is HeadingBlock => b.type === 'h2'),
    [blocks]
  );
  const allHeadings = useMemo(
    () =>
      blocks.filter(
        (b): b is HeadingBlock =>
          b.type === 'h1' || b.type === 'h2' || b.type === 'h3' || b.type === 'h4'
      ),
    [blocks]
  );

  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [tocExpanded, setTocExpanded] = useState(false);

  useEffect(() => {
    setTocExpanded(false);
  }, [currentNode?.node_id]);

  function scrollToSection(id: string) {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setHighlightedId(id);
    }
  }

  useEffect(() => {
    const resolveAndScroll = (rawInput: string | null | undefined) => {
      if (!rawInput) return;
      const rawTarget = rawInput.replace(/^#/, '').trim();
      if (!rawTarget) return;

      const targetSlug = slugifyHeading(rawTarget);
      const compactSlug = targetSlug.replace(/-/g, '');
      const lowerRaw = rawTarget.toLowerCase();

      const matched =
        allHeadings.find((h) => h.id === rawTarget) ||
        allHeadings.find((h) => h.id === targetSlug) ||
        allHeadings.find((h) => h.id.replace(/-/g, '') === compactSlug) ||
        allHeadings.find((h) => h.text.toLowerCase() === lowerRaw) ||
        allHeadings.find((h) => h.text.toLowerCase().includes(lowerRaw));

      const targetId = matched ? matched.id : rawTarget;
      const el = document.getElementById(targetId);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        setHighlightedId(targetId);
      }
    };

    let timer: number | undefined;
    if (scrollToHeading) {
      timer = window.setTimeout(() => resolveAndScroll(scrollToHeading), 60);
    }

    const onCustomScroll = (evt: Event) => {
      const detail = (
        evt as CustomEvent<{ heading?: string; headingAnchor?: string }>
      ).detail;
      resolveAndScroll(detail?.headingAnchor || detail?.heading || scrollToHeading);
    };
    window.addEventListener('embodied:scroll-heading', onCustomScroll);

    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      window.removeEventListener('embodied:scroll-heading', onCustomScroll);
    };
  }, [scrollToHeading, allHeadings]);

  useEffect(() => {
    if (!highlightedId) return;
    const clearTimer = window.setTimeout(() => {
      setHighlightedId(null);
    }, 2600);
    return () => window.clearTimeout(clearTimer);
  }, [highlightedId]);

  return (
    <div className="space-y-5">
      {h2Headings.length > 0 && (
        <div className="rounded-xl border border-slate-800 bg-slate-950/70 px-3.5 py-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-mono text-xs font-extrabold text-slate-200">
              <ListTree className="h-3.5 w-3.5 text-[#007F83]" />
              <span>本章目录 ({h2Headings.length} 节)</span>
            </div>
            {h2Headings.length > 4 && (
              <button
                type="button"
                onClick={() => setTocExpanded((prev) => !prev)}
                className="rounded-full border border-slate-700 bg-slate-900 px-2.5 py-0.5 font-mono text-[11px] font-bold text-[#8F5300] transition hover:bg-slate-800 dark:text-[#FFB800]"
              >
                {tocExpanded ? '收起目录 ▲' : `展开全部 ${h2Headings.length} 节 ▼`}
              </button>
            )}
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {(tocExpanded ? h2Headings : h2Headings.slice(0, 4)).map((h) => (
              <a
                key={h.id}
                href={`#${h.id}`}
                onClick={(e) => {
                  e.preventDefault();
                  scrollToSection(h.id);
                }}
                className="rounded-full border border-slate-800 bg-slate-900 px-2.5 py-0.5 text-left font-mono text-xs font-bold text-slate-200 transition hover:border-[#FFB800] hover:bg-[#FFB800] hover:text-[#1C1F26]"
              >
                {renderInline(h.text, undefined, undefined, currentNode)}
              </a>
            ))}
          </div>
        </div>
      )}

      <LectureMarkdownBlocks
        blocks={blocks}
        nodes={nodes}
        currentNode={currentNode}
        hideLeadingH1={hideLeadingH1}
        onSelectNode={onSelectNode}
        onLabVerified={onLabVerified}
        highlightedId={highlightedId}
      />
    </div>
  );
}
