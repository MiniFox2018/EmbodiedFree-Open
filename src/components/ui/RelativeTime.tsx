'use client';

import React, { useEffect, useState } from 'react';
import { formatRelativeTime } from '@/lib/constants';

interface RelativeTimeProps {
  isoDate: string;
  className?: string;
}

/**
 * Renders a deterministic date string during SSR/hydration and upgrades to
 * live relative time ("3h前") after mount, preventing React hydration mismatches.
 */
export function RelativeTime({ isoDate, className }: RelativeTimeProps) {
  const fallback = isoDate ? isoDate.slice(0, 10) : '日期待核对';
  const [label, setLabel] = useState<string>(fallback);

  useEffect(() => {
    setLabel(formatRelativeTime(isoDate));
  }, [isoDate]);

  return (
    <time dateTime={isoDate || undefined} className={className} suppressHydrationWarning>
      {label}
    </time>
  );
}
