'use client';

import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';

interface FoldableTextProps {
  text: string;
  className?: string;
  maxLines?: number;
}

const resizeCallbacks = new WeakMap<Element, () => void>();
let sharedResizeObserver: ResizeObserver | null = null;

function observeFoldableElement(el: Element, cb: () => void): () => void {
  if (typeof ResizeObserver === 'undefined') return () => {};
  if (!sharedResizeObserver) {
    sharedResizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        resizeCallbacks.get(entry.target)?.();
      }
    });
  }
  resizeCallbacks.set(el, cb);
  sharedResizeObserver.observe(el);
  return () => {
    resizeCallbacks.delete(el);
    sharedResizeObserver?.unobserve(el);
  };
}

/**
 * 6-line folding mirroring DigestHub's `.bias-fold` + height measurement:
 * only shows "展开正文 / 收起正文" when rendered content actually exceeds `maxLines`.
 */
export function FoldableText({
  text,
  className = '',
  maxLines = 6,
}: FoldableTextProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);

  useEffect(() => {
    setExpanded(false);
  }, [text]);

  useEffect(() => {
    const el = ref.current;
    if (!el || expanded) return;

    const measure = () => {
      if (!ref.current) return;
      const isOver = ref.current.scrollHeight > ref.current.clientHeight + 3;
      setOverflows((prev) => (prev === isOver ? prev : isOver));
    };

    measure();
    return observeFoldableElement(el, measure);
  }, [text, expanded, maxLines]);

  if (!text.trim()) return null;

  return (
    <div>
      <div
        ref={ref}
        style={
          expanded
            ? undefined
            : {
                display: '-webkit-box',
                WebkitLineClamp: maxLines,
                WebkitBoxOrient: 'vertical',
                overflow: 'hidden',
              }
        }
        className={`whitespace-pre-line break-words ${className}`}
      >
        {text}
      </div>
      {(overflows || expanded) && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="mt-1.5 inline-flex items-center gap-1 rounded-full border border-slate-800 bg-slate-950 px-2.5 py-0.5 text-[11px] font-bold text-[#007F83] transition hover:bg-[#007F83] hover:text-white"
        >
          {expanded ? (
            <>
              <span>收起正文</span>
              <ChevronUp className="h-3 w-3" />
            </>
          ) : (
            <>
              <span>展开正文</span>
              <ChevronDown className="h-3 w-3" />
            </>
          )}
        </button>
      )}
    </div>
  );
}
