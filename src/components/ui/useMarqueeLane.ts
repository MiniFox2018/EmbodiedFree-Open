'use client';

import { useEffect, useMemo, useRef } from 'react';

export function normalizeMarqueeOffset(x: number, period: number): number {
  if (period <= 0 || !Number.isFinite(x)) return 0;
  return (((x % period) - period) % period) || 0;
}

/**
 * Shared 60fps horizontal marquee lane hook backed by `ResizeObserver`.
 * Caches `halfWidth` outside the RAF loop so `requestAnimationFrame` never triggers
 * forced synchronous layout reflows (`el.scrollWidth` after `transform` writes).
 */
export function useMarqueeLane<T>(
  items: readonly T[],
  options: {
    maxCards: number;
    minCardsPerCycle: number;
    speed: number;
    paused: boolean;
    reverse?: boolean;
  }
) {
  const { maxCards, minCardsPerCycle, speed, paused, reverse } = options;
  const trackRef = useRef<HTMLDivElement | null>(null);
  const offsetRef = useRef(0);
  const hoverRef = useRef(false);
  const halfWidthRef = useRef(0);

  const repeated = useMemo(() => {
    if (items.length === 0) return [] as T[];
    const slice = items.slice(0, maxCards);
    const copies = Math.max(1, Math.ceil(minCardsPerCycle / slice.length));
    const half = Array.from({ length: copies }, () => slice).flat();
    return [...half, ...half];
  }, [items, maxCards, minCardsPerCycle]);

  useEffect(() => {
    const el = trackRef.current;
    if (!el || repeated.length === 0) return;

    const measure = () => {
      const halfWidth = el.scrollWidth / 2;
      halfWidthRef.current = halfWidth;
      if (halfWidth > 0) {
        offsetRef.current = normalizeMarqueeOffset(offsetRef.current, halfWidth);
        if (reverse && offsetRef.current === 0) {
          offsetRef.current = -halfWidth / 2;
        }
        el.style.transform = `translate3d(${offsetRef.current}px, 0, 0)`;
      }
    };

    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [repeated, reverse]);

  useEffect(() => {
    const el = trackRef.current;
    if (!el || repeated.length === 0 || paused) return;

    let rafId = 0;
    let last = performance.now();

    const step = (now: number) => {
      const dt = Math.min(48, now - last);
      last = now;
      const halfWidth = halfWidthRef.current;
      if (!hoverRef.current && halfWidth > 0) {
        const dir = reverse ? 1 : -1;
        offsetRef.current = normalizeMarqueeOffset(
          offsetRef.current + dir * speed * dt * 0.055,
          halfWidth
        );
        el.style.transform = `translate3d(${offsetRef.current}px, 0, 0)`;
      }
      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [repeated, speed, paused, reverse]);

  return { trackRef, hoverRef, repeated };
}
