'use client';

import {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

export type TranslatorStatus = 'ready' | 'cloud' | 'downloading';

interface BrowserTranslatorInstance {
  translate(input: string): Promise<string>;
  destroy?: () => void;
}

interface BrowserTranslatorAPI {
  availability(opts: {
    sourceLanguage: string;
    targetLanguage: string;
  }): Promise<string>;
  create(opts: {
    sourceLanguage: string;
    targetLanguage: string;
    monitor?: (m: EventTarget) => void;
  }): Promise<BrowserTranslatorInstance>;
}

export interface TranslationEngine {
  status: TranslatorStatus;
  enabled: boolean;
  progress: number;
  busy: boolean;
  errorMsg: string;
  tick: number;
  toggle: () => void;
  lookup: (text: string) => string | null;
  watch: (text: string) => (() => void) | undefined;
  subscribe?: (text: string, listener: () => void) => () => void;
}

const STORAGE_KEY = 'digest.tr.en-zh.v1';
const CHROME_CREATE_TIMEOUT_MS = 2200;
const CHROME_ITEM_TIMEOUT_MS = 1800;
const CLOUD_BATCH_SIZE = 32;
const CLOUD_BATCH_CHARS = 12_000;
const MAX_RATE_LIMIT_RETRIES = 2;

export const TranslationContext = createContext<TranslationEngine | null>(null);

function getTranslatorApi(): BrowserTranslatorAPI | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { Translator?: BrowserTranslatorAPI };
  return w.Translator && typeof w.Translator.availability === 'function'
    ? w.Translator
    : null;
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(new Error(`${label} timeout after ${ms}ms`));
    }, ms);
    promise.then(
      (val) => {
        window.clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        window.clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function getRetryDelayMs(retryAfter: string | null, now: number): number {
  if (!retryAfter?.trim()) return 5000;
  const seconds = Number(retryAfter);
  const delay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - now;
  return Number.isFinite(delay) ? Math.max(100, Math.min(delay, 2_147_483_647)) : 5000;
}

export function shouldSkipText(text: string): boolean {
  const s = text.trim();
  if (!s || s.length < 3) return true;
  if (!/[A-Za-z]{2,}/.test(s)) return true;
  const zhCount = (s.match(/[\u4e00-\u9fff]/g) || []).length;
  if (zhCount > 0 && zhCount >= s.length * 0.45) return true;
  if (/^https?:\/\//i.test(s)) return true;
  if (/^[a-z0-9._-]+\/[a-z0-9._-]+$/i.test(s)) return true;
  if (/^\d{4}-\d{2}-\d{2}/.test(s) && s.length < 20) return true;
  return false;
}

export function useChromeTranslator() {
  const [status, setStatus] = useState<TranslatorStatus>('ready');
  const [enabled, setEnabled] = useState(false);
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const tickRef = useRef(0);

  const translatorRef = useRef<BrowserTranslatorInstance | null>(null);
  const forceCloudFallbackRef = useRef(false);
  const cacheRef = useRef(new Map<string, string>());
  const textListenersRef = useRef(new Map<string, Set<() => void>>());
  const pendingRef = useRef(new Set<string>());
  const watchingRef = useRef(new Map<string, number>());
  const inFlightRef = useRef(new Set<string>());
  const flushTimerRef = useRef<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const enabledRef = useRef(false);
  const nextCloudAttemptRef = useRef(0);
  const rateLimitRetriesRef = useRef(0);

  const notifyTexts = useCallback((texts: Iterable<string>) => {
    tickRef.current += 1;
    const map = textListenersRef.current;
    for (const t of texts) {
      const subs = map.get(t);
      if (subs) {
        subs.forEach((fn) => fn());
      }
    }
  }, []);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY) === '1';
      enabledRef.current = saved;
      setEnabled(saved);
    } catch {
      // The switch remains usable without local storage.
    }
    return () => {
      if (flushTimerRef.current !== null) window.clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
      abortRef.current?.abort();
      abortRef.current = null;
      pendingRef.current.clear();
      inFlightRef.current.clear();
      translatorRef.current?.destroy?.();
      translatorRef.current = null;
    };
  }, []);

  const tryGetLocalTranslator = useCallback(async (signal: AbortSignal): Promise<BrowserTranslatorInstance | null> => {
    if (forceCloudFallbackRef.current) return null;
    if (translatorRef.current) return translatorRef.current;
    const api = getTranslatorApi();
    if (!api) {
      forceCloudFallbackRef.current = true;
      return null;
    }
    const languages = { sourceLanguage: 'en', targetLanguage: 'zh-Hans' };
    let inst: BrowserTranslatorInstance | null = null;
    try {
      const available = await withTimeout(api.availability(languages), 1500, 'Translator.availability');
      if (signal.aborted) return null;
      if (available !== 'available') {
        forceCloudFallbackRef.current = true;
        return null;
      }
      let timedOut = false;
      const createPromise = api.create({
        ...languages,
        monitor(monitor) {
          monitor.addEventListener('downloadprogress', (event) => {
            const { loaded, total } = event as ProgressEvent;
            if (signal.aborted || timedOut || typeof loaded !== 'number') return;
            setStatus('downloading');
            setProgress(Math.min(100, Math.round((total ? loaded / total : loaded) * 100)));
          });
        },
      });
      createPromise
        .then((lateInst) => {
          if (timedOut || signal.aborted) lateInst?.destroy?.();
        })
        .catch(() => {});
      try {
        inst = await withTimeout(createPromise, CHROME_CREATE_TIMEOUT_MS, 'Translator.create');
      } catch (createErr) {
        timedOut = true;
        throw createErr;
      }
      if (!signal.aborted) await withTimeout(inst.translate('Hello'), CHROME_ITEM_TIMEOUT_MS, 'Translator.translate');
      if (signal.aborted) {
        inst.destroy?.();
        return null;
      }
      translatorRef.current = inst;
      setStatus('ready');
      return inst;
    } catch {
      inst?.destroy?.();
      if (!signal.aborted) forceCloudFallbackRef.current = true;
      return null;
    }
  }, []);

  const flush = useCallback(async () => {
    if (!enabledRef.current || abortRef.current || pendingRef.current.size === 0) return;
    const controller = new AbortController();
    abortRef.current = controller;
    const signal = controller.signal;
    setBusy(true);
    setErrorMsg('');
    let failure = '';

    try {
      const local = await tryGetLocalTranslator(signal);
      while (!signal.aborted && pendingRef.current.size > 0) {
        const batch = [...pendingRef.current];
        pendingRef.current.clear();
        inFlightRef.current = new Set(batch);

        if (local && !forceCloudFallbackRef.current) {
          let index = 0;
          const updatedLocal: string[] = [];
          async function translateLocally() {
            while (index < batch.length && !signal.aborted && !forceCloudFallbackRef.current) {
              const text = batch[index++];
              if (!watchingRef.current.has(text)) {
                inFlightRef.current.delete(text);
                continue;
              }
              try {
                const zh = await withTimeout(local!.translate(text), CHROME_ITEM_TIMEOUT_MS, 'translate');
                if (!signal.aborted && zh?.trim()) {
                  cacheRef.current.set(text, zh.trim());
                  inFlightRef.current.delete(text);
                  updatedLocal.push(text);
                }
              } catch {
                if (!signal.aborted) forceCloudFallbackRef.current = true;
              }
            }
          }
          await Promise.all(Array.from({ length: Math.min(6, batch.length) }, translateLocally));
          if (signal.aborted) return;
          if (updatedLocal.length > 0) notifyTexts(updatedLocal);
        }

        const remaining = batch.filter((text) => {
          if (!watchingRef.current.has(text) || cacheRef.current.has(text)) {
            inFlightRef.current.delete(text);
            return false;
          }
          return true;
        });
        if (remaining.length > 0) setStatus('cloud');
        let offset = 0;
        while (offset < remaining.length && !signal.aborted) {
          const texts: string[] = [];
          let characters = 0;
          while (offset < remaining.length && texts.length < CLOUD_BATCH_SIZE) {
            const text = remaining[offset];
            if (!watchingRef.current.has(text)) {
              inFlightRef.current.delete(text);
              offset++;
              continue;
            }
            if (texts.length && characters + text.length > CLOUD_BATCH_CHARS) break;
            texts.push(text);
            characters += text.length;
            offset++;
          }
          if (texts.length === 0) continue;

          try {
            const response = await fetch('/api/digest/translate', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ texts }),
              signal,
            });
            const result = (await response.json().catch(() => null)) as {
              ok?: boolean;
              translations?: Array<string | null>;
              error?: string;
            } | null;
            if (signal.aborted) return;
            if (response.status === 429) {
              const now = Date.now();
              nextCloudAttemptRef.current = now + getRetryDelayMs(response.headers.get('retry-after'), now);
              failure = result?.error || '翻译请求过于频繁，请稍后再试';
              if (rateLimitRetriesRef.current < MAX_RATE_LIMIT_RETRIES) {
                rateLimitRetriesRef.current++;
                for (const text of [...texts, ...remaining.slice(offset)]) {
                  inFlightRef.current.delete(text);
                  if (watchingRef.current.has(text)) pendingRef.current.add(text);
                }
              } else {
                pendingRef.current.clear();
              }
              return;
            }
            rateLimitRetriesRef.current = 0;
            nextCloudAttemptRef.current = 0;
            if (response.status === 403) {
              for (const text of [...texts, ...remaining.slice(offset)]) inFlightRef.current.delete(text);
              pendingRef.current.clear();
              failure = result?.error || '当前展示模式仅支持 Chrome 内置本地翻译';
              return;
            }
            if (!response.ok || !result?.ok || !Array.isArray(result.translations)) {
              for (const text of texts) inFlightRef.current.delete(text);
              failure = result?.error || '翻译服务暂时不可用';
              continue;
            }
            const updatedCloud: string[] = [];
            texts.forEach((text, index) => {
              inFlightRef.current.delete(text);
              const zh = result.translations?.[index]?.trim();
              if (zh) {
                cacheRef.current.set(text, zh);
                updatedCloud.push(text);
              } else {
                failure = '部分内容暂未翻译';
              }
            });
            if (updatedCloud.length > 0) notifyTexts(updatedCloud);
          } catch {
            for (const text of texts) inFlightRef.current.delete(text);
            if (!signal.aborted) failure = '翻译服务暂时不可用';
          }
        }
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        inFlightRef.current.clear();
        setBusy(false);
        if (failure) setErrorMsg(failure + '，相关内容已保留原文。');
        if (
          !signal.aborted &&
          enabledRef.current &&
          pendingRef.current.size > 0 &&
          flushTimerRef.current === null
        ) {
          const delayMs = Math.max(failure ? 120 : 80, nextCloudAttemptRef.current - Date.now());
          flushTimerRef.current = window.setTimeout(() => {
            flushTimerRef.current = null;
            void flush();
          }, delayMs);
        }
      }
    }
  }, [tryGetLocalTranslator, notifyTexts]);

  const watch = useCallback((text: string) => {
    const trimmed = text.trim();
    if (!enabledRef.current || shouldSkipText(trimmed) || cacheRef.current.has(trimmed)) return;
    const watching = watchingRef.current;
    watching.set(trimmed, (watching.get(trimmed) || 0) + 1);
    if (!inFlightRef.current.has(trimmed)) {
      pendingRef.current.add(trimmed);
      if (flushTimerRef.current === null && !abortRef.current) {
        flushTimerRef.current = window.setTimeout(() => {
          flushTimerRef.current = null;
          void flush();
        }, Math.max(80, nextCloudAttemptRef.current - Date.now()));
      }
    }
    return () => {
      const count = watching.get(trimmed) || 0;
      if (count <= 1) {
        watching.delete(trimmed);
        pendingRef.current.delete(trimmed);
      } else {
        watching.set(trimmed, count - 1);
      }
    };
  }, [flush]);

  const toggle = useCallback(() => {
    const next = !enabledRef.current;
    enabledRef.current = next;
    rateLimitRetriesRef.current = 0;
    if (!next) {
      abortRef.current?.abort();
      abortRef.current = null;
      if (flushTimerRef.current !== null) window.clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
      pendingRef.current.clear();
      inFlightRef.current.clear();
      setBusy(false);
      setStatus(forceCloudFallbackRef.current ? 'cloud' : 'ready');
    }
    setErrorMsg('');
    setEnabled(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next ? '1' : '0');
    } catch {
      // Ignore storage failure.
    }
  }, []);

  const subscribe = useCallback((text: string, listener: () => void) => {
    const trimmed = text.trim();
    if (!trimmed) return () => {};
    let set = textListenersRef.current.get(trimmed);
    if (!set) {
      set = new Set();
      textListenersRef.current.set(trimmed, set);
    }
    set.add(listener);
    return () => {
      const cur = textListenersRef.current.get(trimmed);
      if (!cur) return;
      cur.delete(listener);
      if (cur.size === 0) textListenersRef.current.delete(trimmed);
    };
  }, []);

  const lookup = useCallback((text: string) => cacheRef.current.get(text.trim()) ?? null, []);
  return useMemo<TranslationEngine>(
    () => ({
      status,
      enabled,
      progress,
      busy,
      errorMsg,
      tick: tickRef.current,
      toggle,
      lookup,
      watch,
      subscribe,
    }),
    [status, enabled, progress, busy, errorMsg, toggle, lookup, watch, subscribe]
  );
}
