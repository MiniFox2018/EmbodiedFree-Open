import { NextRequest, NextResponse } from 'next/server';
import {
  consumeSlidingWindowRateLimit,
  extractClientIp,
  isAuthorizedAdminRead,
  isAuthorizedReaderRead,
  readJsonObject,
  verifySameOriginJsonRequest,
} from '@/lib/api-request';
import { fetchUrlBuffer } from '@/lib/digest/net-fetch';
import { rectifyRoboticsTranslation } from '@/lib/robotics-glossary';

export const runtime = 'nodejs';

declare global {
  // eslint-disable-next-line no-var
  var __digestTranslateCache: Map<string, string> | undefined;
  // eslint-disable-next-line no-var
  var __digestGtxCooldownUntil: number | undefined;
  // eslint-disable-next-line no-var
  var __digestTranslateRateBuckets: Map<string, number[]> | undefined;
}

const MAX_BATCH_ITEMS = 40;
const MAX_ITEM_CHARS = 8000;
const MAX_TOTAL_CHARS = 48_000;
const MAX_CACHE_ENTRIES = 5000;
const DELIM = '\n⟪#⟫\n';
const GTX_COOLDOWN_MS = 10 * 60 * 1000; // Skip blocked GTX for 10 min after a timeout
const TRANSLATE_WINDOW_MS = 60_000;

function takeTranslateRateSlot(req: NextRequest): number {
  const maxPerMin = Math.max(
    5,
    Number(process.env.TRANSLATE_RATE_LIMIT_PER_MIN || 30) || 30
  );
  if (!globalThis.__digestTranslateRateBuckets) {
    globalThis.__digestTranslateRateBuckets = new Map<string, number[]>();
  }
  return consumeSlidingWindowRateLimit(
    globalThis.__digestTranslateRateBuckets,
    extractClientIp(req),
    maxPerMin,
    TRANSLATE_WINDOW_MS,
    2000
  );
}

function getTranslateCache(): Map<string, string> {
  if (!globalThis.__digestTranslateCache) {
    globalThis.__digestTranslateCache = new Map<string, string>();
  }
  return globalThis.__digestTranslateCache;
}

function getCacheEntry(cache: Map<string, string>, key: string): string | null {
  const val = cache.get(key);
  if (val === undefined) return null;
  // Refresh LRU insertion order on cache hit
  cache.delete(key);
  cache.set(key, val);
  return val;
}

function setCacheEntry(cache: Map<string, string>, key: string, val: string) {
  if (cache.has(key)) {
    cache.delete(key);
  } else if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, val);
}

/**
 * Splits long academic abstracts (> 350 chars) at sentence boundaries so MyMemory's
 * 500-byte per-query ceiling never truncates the second half of an abstract.
 */
function splitLongTextIntoSentences(text: string, maxChunkLen = 350): string[] {
  const clean = text.trim();
  if (clean.length <= maxChunkLen) return [clean];

  const sentences = clean.split(/(?<=[.?!;])\s+/);
  const chunks: string[] = [];
  let current = '';

  for (const rawSent of sentences) {
    const sent = rawSent.trim();
    if (!sent) continue;
    if (sent.length > maxChunkLen) {
      if (current) {
        chunks.push(current);
        current = '';
      }
      const chars = Array.from(sent);
      for (let pos = 0; pos < chars.length; pos += maxChunkLen) {
        chunks.push(chars.slice(pos, pos + maxChunkLen).join(''));
      }
      continue;
    }
    if (current && current.length + 1 + sent.length > maxChunkLen) {
      chunks.push(current);
      current = sent;
    } else {
      current = current ? `${current} ${sent}` : sent;
    }
  }
  if (current) chunks.push(current);
  return chunks.length > 0 ? chunks : [clean.slice(0, maxChunkLen)];
}

/**
 * Tier 1: DeepSeek JSON batch translation (direct Mainland China connectivity when DEEPSEEK_API_KEY is set).
 */
async function translateBatchViaDeepSeek(
  texts: string[],
  apiKey: string
): Promise<string[] | null> {
  const res = await fetchUrlBuffer('https://api.deepseek.com/chat/completions', {
    method: 'POST',
    timeoutMs: 11000,
    maxBytes: 768 * 1024,
    trustProxyDns: true,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: 'deepseek-chat',
      temperature: 0.1,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content:
            '你是机器人学顶刊（IEEE T-RO / IJRR / Science Robotics）与具身智能顶会（RSS / CoRL / ICRA）专业学术编译专家。请将输入的 JSON 数组 items 逐条准确精译为学术级简体中文：严格遵循领域术语规范（Manipulation译为操作而非操纵、Proprioception译为本体感受、Teleoperation译为遥操作、Ground Truth译为真值、Whole-Body Control译为全身控制、Action Chunking译为动作分块，保留 VLA、Sim-to-Real、MPC、WBC、SLAM、SE(3)、DoF、GelSight、MuJoCo、ROS 2 等核心缩写与模型名），严格返回 {"translations": ["译文1", ...]}，数组长度必须与输入完全一致。',
        },
        {
          role: 'user',
          content: JSON.stringify({ items: texts }),
        },
      ],
    }),
  });
  if (res.status < 200 || res.status >= 300) return null;
  const payload = JSON.parse(res.body.toString('utf8')) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const rawContent = payload.choices?.[0]?.message?.content;
  if (!rawContent) return null;
  const cleanedJson = rawContent
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const data = JSON.parse(cleanedJson) as { translations?: unknown };
  if (
    Array.isArray(data.translations) &&
    data.translations.length === texts.length &&
    data.translations.every((x) => typeof x === 'string')
  ) {
    return (data.translations as string[]).map((zh, idx) =>
      rectifyRoboticsTranslation(zh, texts[idx])
    );
  }
  return null;
}

/**
 * Tier 2: Single-request batched Google GTX translation with 10-minute cooldown circuit breaker
 * so blocked networks don't pay a 2.2s timeout penalty on every batch.
 */
async function translatePackedViaGtx(texts: string[]): Promise<Array<string | null> | null> {
  if (
    globalThis.__digestGtxCooldownUntil &&
    Date.now() < globalThis.__digestGtxCooldownUntil
  ) {
    return null;
  }

  const partsByItem = texts.map((text) => splitLongTextIntoSentences(text, 1200));
  const parts = partsByItem.flat();
  const out: Array<string | null> = [];
  let i = 0;
  while (i < parts.length) {
    const group: string[] = [];
    let len = 0;
    while (i < parts.length && (group.length === 0 || len + parts[i].length < 2200)) {
      group.push(parts[i]);
      len += parts[i].length + DELIM.length;
      i++;
    }
    const joined = group.join(DELIM);
    const endpoint =
      'https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=zh-CN&dt=t&q=' +
      encodeURIComponent(joined);
    try {
      const res = await fetchUrlBuffer(endpoint, {
        timeoutMs: 2000,
        maxBytes: 256 * 1024,
        trustProxyDns: true,
        headers: { Accept: 'application/json,text/plain,*/*' },
      });
      if (res.status < 200 || res.status >= 300) {
        globalThis.__digestGtxCooldownUntil = Date.now() + GTX_COOLDOWN_MS;
        break;
      }
      const parsed = JSON.parse(res.body.toString('utf8')) as unknown;
      if (!Array.isArray(parsed) || !Array.isArray(parsed[0])) {
        out.push(...group.map(() => null));
        continue;
      }
      const translatedParts: string[] = [];
      for (const seg of parsed[0]) {
        if (Array.isArray(seg) && typeof seg[0] === 'string') {
          translatedParts.push(seg[0]);
        }
      }
      const split = translatedParts.join('').split(/\s*⟪\s*#\s*⟫\s*/);
      out.push(...(split.length === group.length ? split.map((text) => text.trim()) : group.map(() => null)));
    } catch {
      globalThis.__digestGtxCooldownUntil = Date.now() + GTX_COOLDOWN_MS;
      break;
    }
  }
  let offset = 0;
  return partsByItem.map((item, index) => {
    const translated = out.slice(offset, offset + item.length);
    offset += item.length;
    return translated.length === item.length && translated.every(Boolean)
      ? rectifyRoboticsTranslation(translated.join(' '), texts[index])
      : null;
  });
}

/**
 * Tier 3: MyMemory REST JSON API with full-abstract sentence chunking & reassembly
 * + robotics terminology post-processing.
 */
async function translateViaMyMemory(texts: string[]): Promise<Array<string | null>> {
  const DELIM_MM = ' ||| ';

  // Expand each input text into 1..N sentence chunks <= 350 chars so long abstracts translate in full
  interface SegmentRef {
    parentIdx: number;
    partIdx: number;
    text: string;
  }
  const segments: SegmentRef[] = [];
  const partCounts: number[] = new Array(texts.length).fill(0);

  texts.forEach((txt, parentIdx) => {
    const parts = splitLongTextIntoSentences(txt, 350);
    partCounts[parentIdx] = parts.length;
    parts.forEach((p, partIdx) => {
      segments.push({ parentIdx, partIdx, text: p });
    });
  });

  const segResults: Array<string | null> = new Array(segments.length).fill(null);

  // Pack short segments up to 360 chars per request to minimize HTTP round-trips
  const packs: Array<{ segIndices: number[]; query: string }> = [];
  let curSegIndices: number[] = [];
  let curParts: string[] = [];
  let curLen = 0;

  for (let sIdx = 0; sIdx < segments.length; sIdx++) {
    const piece = segments[sIdx].text;
    if (curParts.length > 0 && curLen + piece.length + DELIM_MM.length > 360) {
      packs.push({ segIndices: curSegIndices, query: curParts.join(DELIM_MM) });
      curSegIndices = [];
      curParts = [];
      curLen = 0;
    }
    curSegIndices.push(sIdx);
    curParts.push(piece);
    curLen += piece.length + DELIM_MM.length;
  }
  if (curParts.length > 0) {
    packs.push({ segIndices: curSegIndices, query: curParts.join(DELIM_MM) });
  }

  let abortedEarly = false;
  let cursor = 0;
  const concurrency = Math.min(5, packs.length);

  const workers = Array.from({ length: concurrency }, async () => {
    while (cursor < packs.length && !abortedEarly) {
      const pack = packs[cursor++];
      try {
        const url =
          'https://api.mymemory.translated.net/get?langpair=en|zh-CN&de=open@embodiedfree.org&q=' +
          encodeURIComponent(pack.query);
        const res = await fetchUrlBuffer(url, {
          timeoutMs: 4200,
          maxBytes: 128 * 1024,
          trustProxyDns: true,
          headers: { Accept: 'application/json' },
        });
        if (res.status === 429 || res.status === 403) {
          abortedEarly = true;
          return;
        }
        if (res.status < 200 || res.status >= 300) {
          continue;
        }
        const data = JSON.parse(res.body.toString('utf8')) as {
          responseStatus?: number;
          responseData?: { translatedText?: string };
        };
        const tr = data.responseData?.translatedText?.trim();
        if (!tr || data.responseStatus === 429 || tr.includes('MYMEMORY WARNING')) {
          if (data.responseStatus === 429 || tr?.includes('MYMEMORY WARNING')) {
            abortedEarly = true;
            return;
          }
          continue;
        }
        if (pack.segIndices.length === 1) {
          segResults[pack.segIndices[0]] = tr;
        } else {
          const split = tr.split(/\s*\|\|\|\s*/);
          if (split.length === pack.segIndices.length) {
            pack.segIndices.forEach((segIdx, k) => {
              if (split[k]?.trim()) segResults[segIdx] = split[k].trim();
            });
          }
        }
      } catch {
        // Allow other concurrent packs to finish on transient single-pack errors
        continue;
      }
    }
  });

  await Promise.all(workers);

  // Reassemble multi-sentence academic abstracts cleanly
  const parentParts: string[][] = texts.map((_, idx) =>
    new Array<string>(partCounts[idx]).fill('')
  );
  segments.forEach((seg, sIdx) => {
    const val = segResults[sIdx];
    if (val) {
      parentParts[seg.parentIdx][seg.partIdx] = val;
    }
  });

  return texts.map((orig, pIdx) => {
    const parts = parentParts[pIdx].filter(Boolean);
    if (parts.length === 0 || parts.length !== partCounts[pIdx]) return null;
    return rectifyRoboticsTranslation(parts.join(''), orig);
  });
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const guardError = verifySameOriginJsonRequest(req);
  if (guardError) return guardError;

  const body = await readJsonObject(req, 256 * 1024);
  if (!body) {
    return NextResponse.json(
      { ok: false, error: '请求体必须为合法 JSON 对象' },
      { status: 400 }
    );
  }

  const rawTexts = body.texts;
  if (
    !Array.isArray(rawTexts) ||
    rawTexts.length === 0 ||
    !rawTexts.every((item) => typeof item === 'string')
  ) {
    return NextResponse.json(
      { ok: false, error: 'texts 必须为非空字符串数组' },
      { status: 400 }
    );
  }

  const normalized: string[] = rawTexts.map((item) => item.trim());
  if (
    normalized.length > MAX_BATCH_ITEMS ||
    normalized.some((item) => item.length > MAX_ITEM_CHARS) ||
    normalized.reduce((sum, item) => sum + item.length, 0) > MAX_TOTAL_CHARS
  ) {
    return NextResponse.json({ ok: false, error: '翻译请求文本过长' }, { status: 400 });
  }

  const cache = getTranslateCache();
  const results: Array<string | null> = normalized.map((t) =>
    t ? getCacheEntry(cache, t) : ''
  );

  const missingIndices: number[] = [];
  for (let i = 0; i < normalized.length; i++) {
    if (results[i] === null && normalized[i]) {
      missingIndices.push(i);
    }
  }

  if (missingIndices.length === 0) {
    return NextResponse.json({
      ok: true,
      provider: 'cache',
      translations: results.map((r) => r ?? ''),
    });
  }

  const retryAfter = takeTranslateRateSlot(req);
  if (retryAfter) {
    return NextResponse.json(
      { ok: false, error: '翻译请求过于频繁，请稍后再试' },
      { status: 429, headers: { 'Retry-After': String(retryAfter) } }
    );
  }

  const missingStrings = missingIndices.map((i) => normalized[i]);
  let providerUsed = 'none';

  // 1. Try DeepSeek first if key configured AND caller is authorized (admin/reader/local console
  // or explicit ALLOW_PUBLIC_LLM_TRANSLATE=1) to prevent unauthenticated paid-LLM spend amplification.
  const deepseekKey = process.env.DEEPSEEK_API_KEY?.trim();
  const allowPaidLlm =
    process.env.ALLOW_PUBLIC_LLM_TRANSLATE === '1' ||
    isAuthorizedAdminRead(req) ||
    isAuthorizedReaderRead(req);
  if (deepseekKey && allowPaidLlm) {
    try {
      const llmOut = await translateBatchViaDeepSeek(missingStrings, deepseekKey);
      if (llmOut) {
        missingIndices.forEach((origIdx, k) => {
          const zh = llmOut[k]?.trim();
          if (zh) {
            results[origIdx] = zh;
            setCacheEntry(cache, normalized[origIdx], zh);
          }
        });
        if (llmOut.some((value) => value.trim())) providerUsed = 'deepseek';
      }
    } catch {
      // Fall through
    }
  }

  // 2. Try packed GTX (with 10-min cooldown circuit breaker after timeout)
  if (providerUsed === 'none') {
    const gtxOut = await translatePackedViaGtx(missingStrings);
    if (gtxOut) {
      missingIndices.forEach((origIdx, k) => {
        const zh = gtxOut[k]?.trim();
        if (zh) {
          results[origIdx] = zh;
          setCacheEntry(cache, normalized[origIdx], zh);
        }
      });
      if (gtxOut.some((value) => value?.trim())) providerUsed = 'gtx';
    }
  }

  // 3. Try MyMemory REST JSON API (full-abstract sentence chunking + terminology rectifier)
  if (providerUsed === 'none') {
    try {
      const mmOut = await translateViaMyMemory(missingStrings);
      let hits = 0;
      missingIndices.forEach((origIdx, k) => {
        const zh = mmOut[k]?.trim();
        if (zh) {
          results[origIdx] = zh;
          setCacheEntry(cache, normalized[origIdx], zh);
          hits++;
        }
      });
      if (hits > 0) {
        providerUsed = 'mymemory';
      }
    } catch {
      // Fall through
    }
  }

  if (!results.some(Boolean)) {
    return NextResponse.json(
      {
        ok: false,
        error: '当前网络无法连接在线翻译服务（且浏览器未内置离线翻译模型）',
      },
      { status: 502 }
    );
  }

  return NextResponse.json({
    ok: true,
    provider: providerUsed === 'none' ? 'cache' : providerUsed,
    partial: results.some((result) => result === null),
    translations: results,
  });
}
