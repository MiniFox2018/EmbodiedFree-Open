'use client';

import { useCallback, useContext, useEffect, useSyncExternalStore } from 'react';
import { FoldableText } from '@/components/digest/FoldableText';
import {
  TranslationContext,
  shouldSkipText,
  type TranslationEngine,
} from './translation-engine';

const NOOP_UNSUBSCRIBE = () => {};

export function useLiveTranslation(text: string): string | null {
  const ctx = useContext(TranslationContext);
  const trimmed = text.trim();
  const enabled = Boolean(ctx?.enabled);
  const skip = !enabled || shouldSkipText(trimmed);
  const watch = ctx?.watch;
  const subscribeFn = ctx?.subscribe;
  const lookup = ctx?.lookup;

  useEffect(() => {
    if (!skip) return watch?.(trimmed);
  }, [skip, watch, trimmed]);

  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (skip || !subscribeFn) return NOOP_UNSUBSCRIBE;
      return subscribeFn(trimmed, onStoreChange);
    },
    [skip, subscribeFn, trimmed]
  );

  const getSnapshot = useCallback(() => {
    if (skip || !lookup) return null;
    const zh = lookup(trimmed);
    if (!zh || zh.trim() === trimmed) return null;
    return zh.trim();
  }, [skip, lookup, trimmed]);

  return useSyncExternalStore(subscribe, getSnapshot, () => null);
}

export function TranslationScope({
  value,
  children,
}: {
  value: TranslationEngine;
  children: React.ReactNode;
}) {
  return <TranslationContext.Provider value={value}>{children}</TranslationContext.Provider>;
}

/** Keeps the English title and adds the Chinese line under it. */
export function BilingualTitle({
  text,
  className = '',
}: {
  text: string;
  className?: string;
}) {
  const zh = useLiveTranslation(text);
  return (
    <span className="min-w-0">
      <span className={`block ${className}`}>{text}</span>
      {zh && (
        <span className="mt-0.5 block text-[12px] font-semibold leading-snug text-[#007F83]">
          {zh}
        </span>
      )}
    </span>
  );
}

/** Shows the Chinese abstract or body while translation is on. */
export function TranslatedBody({
  text,
  className = '',
  maxLines,
}: {
  text: string;
  className?: string;
  maxLines?: number;
}) {
  const zh = useLiveTranslation(text);
  const shown = zh || text;
  if (maxLines === undefined) {
    return <span className={className}>{shown}</span>;
  }
  return <FoldableText text={shown} className={className} maxLines={maxLines} />;
}
