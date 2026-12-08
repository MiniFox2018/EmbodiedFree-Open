'use client';

import {
  buildTwitterStreamPayloadClient,
  generateLocalTwitterDigestBriefClient,
  searchTwitterArchiveClient,
  type StaticTwitterStoreBundle,
} from '@/lib/twitter/client-engine';
import type { TwitterStreamFilter, TwitterStreamSort } from '@/lib/twitter/types';
import { createDefaultReadState, sanitizeReadingPreferences, type ReadStateData } from '@/lib/read-state/types';

interface StudySearchSectionRecord {
  node_id: string;
  title: string;
  track: string;
  stage_name: string;
  isSpine?: boolean;
  tier?: string;
  toolsLower: string;
  heading?: string;
  headingAnchor?: string;
  cleanText: string;
}

const STATIC_BASE = (process.env.NEXT_PUBLIC_BASE_PATH || '').replace(/\/+$/, '');
const READ_ONLY_MSG =
  '当前为 GitHub Pages 在线只读展示版；克隆仓库并在本地运行 npm run dev 即可开启全量实时采集、翻译与同步。';

let installed = false;
let twitterStorePromise: Promise<StaticTwitterStoreBundle> | null = null;
let studyIndexPromise: Promise<StudySearchSectionRecord[]> | null = null;

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function staticAssetUrl(relPath: string): string {
  const clean = relPath.replace(/^\/+/, '');
  return `${STATIC_BASE}/static-api/${clean}`;
}

async function fetchStaticJson<T>(
  origFetch: typeof window.fetch,
  relPath: string
): Promise<T | null> {
  const res = await origFetch(staticAssetUrl(relPath), { cache: 'force-cache' });
  if (!res.ok) return null;
  return (await res.json()) as T;
}

function getTwitterStore(origFetch: typeof window.fetch): Promise<StaticTwitterStoreBundle> {
  if (!twitterStorePromise) {
    twitterStorePromise = fetchStaticJson<StaticTwitterStoreBundle>(
      origFetch,
      'twitter/store.json'
    ).then((data) => {
      if (!data) throw new Error('无法加载推特静态归档数据');
      return data;
    });
  }
  return twitterStorePromise;
}

function getStudySearchIndex(origFetch: typeof window.fetch): Promise<StudySearchSectionRecord[]> {
  if (!studyIndexPromise) {
    studyIndexPromise = fetchStaticJson<StudySearchSectionRecord[]>(
      origFetch,
      'study/search-index.json'
    ).then((data) => (Array.isArray(data) ? data : []));
  }
  return studyIndexPromise;
}

function runStudySearch(
  sections: StudySearchSectionRecord[],
  rawQuery: string,
  limit = 12
) {
  const q = rawQuery.trim().normalize('NFKC').toLowerCase();
  if (!q) return [];
  const terms = Array.from(new Set(q.split(/\s+/).filter(Boolean))).slice(0, 8);
  const scored: Array<{ score: number; sec: StudySearchSectionRecord }> = [];

  for (const sec of sections) {
    const tLow = sec.title.toLowerCase();
    const hLow = (sec.heading || '').toLowerCase();
    const bLow = sec.cleanText.toLowerCase();
    let score = 0;
    const inTitle = tLow.includes(q);
    const inHeading = hLow.includes(q);
    const inTools = sec.toolsLower.includes(q);
    const inBody = bLow.includes(q);

    if (inTitle || inHeading || inTools || inBody) {
      if (inTitle) score += 60;
      if (inHeading) score += 50;
      if (inTools) score += 35;
      if (inBody) score += 25;
    } else if (
      terms.length > 1 &&
      terms.every((t) => bLow.includes(t) || hLow.includes(t) || tLow.includes(t) || sec.toolsLower.includes(t))
    ) {
      score += 18;
    }

    if (score > 0) {
      if (sec.track === 'embodied-core') score += 12;
      else if (sec.isSpine) score += 5;
      if (sec.tier === 'elective') score = Math.max(1, score - 12);
      scored.push({ score, sec });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  const perNode = new Map<string, number>();
  const out = [];
  for (const { sec } of scored) {
    const cnt = perNode.get(sec.node_id) || 0;
    if (cnt >= 2) continue;
    perNode.set(sec.node_id, cnt + 1);
    const idx = sec.cleanText.toLowerCase().indexOf(q);
    const snippet =
      sec.cleanText.length <= 136
        ? sec.cleanText
        : idx > 40
          ? `…${sec.cleanText.slice(Math.max(0, idx - 36), idx + 100)}…`
          : `${sec.cleanText.slice(0, 136)}…`;
    out.push({
      node_id: sec.node_id,
      title: sec.title,
      track: sec.track,
      stage_name: sec.stage_name,
      ...(sec.heading ? { heading: sec.heading } : {}),
      ...(sec.headingAnchor ? { headingAnchor: sec.headingAnchor } : {}),
      snippet,
    });
    if (out.length >= limit) break;
  }
  return out;
}

async function handleStaticApiRequest(
  origFetch: typeof window.fetch,
  apiPath: string,
  searchParams: URLSearchParams,
  init?: RequestInit
): Promise<Response> {
  const method = (init?.method || 'GET').toUpperCase();

  // Browser-local persistence for study progress & read-state in static showcase mode (zero 403 errors)
  if (apiPath === '/api/study/progress') {
    const COMPLETED_KEY = 'embodiedfree_completed_nodes_v1';
    const LABS_KEY = 'embodiedfree_verified_labs_v1';
    const readArr = (key: string): string[] => {
      try {
        const raw = window.localStorage.getItem(key);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
      } catch {
        return [];
      }
    };
    const writeArr = (key: string, list: string[]) => {
      try {
        window.localStorage.setItem(key, JSON.stringify(list));
      } catch {
        // ignore quota errors
      }
    };
    const completed = new Set(readArr(COMPLETED_KEY));
    const verifiedLabs = new Set(readArr(LABS_KEY));
    if (method !== 'GET' && typeof init?.body === 'string') {
      try {
        const body = JSON.parse(init.body) as {
          setCompleted?: string[];
          addCompleted?: string[];
          removeCompleted?: string[];
          setVerifiedLabs?: string[];
          addVerifiedLabs?: string[];
          removeVerifiedLabs?: string[];
        };
        if (Array.isArray(body.setCompleted)) {
          completed.clear();
          body.setCompleted.forEach((id) => completed.add(id));
        }
        body.addCompleted?.forEach((id) => completed.add(id));
        body.removeCompleted?.forEach((id) => completed.delete(id));
        if (Array.isArray(body.setVerifiedLabs)) {
          verifiedLabs.clear();
          body.setVerifiedLabs.forEach((id) => verifiedLabs.add(id));
        }
        body.addVerifiedLabs?.forEach((id) => verifiedLabs.add(id));
        body.removeVerifiedLabs?.forEach((id) => verifiedLabs.delete(id));
        writeArr(COMPLETED_KEY, [...completed]);
        writeArr(LABS_KEY, [...verifiedLabs]);
      } catch {
        // ignore malformed payload
      }
    }
    return jsonResponse({
      ok: true,
      persisted: false,
      initialized: false,
      state: {
        version: 1,
        updatedAt: new Date().toISOString(),
        completedNodes: [...completed],
        verifiedLabs: [...verifiedLabs],
      },
    });
  }

  if (apiPath === '/api/read-state') {
    const STORAGE_KEY = 'embodiedfree_read_state_v1';
    const loadLocal = (): ReadStateData => {
      const base = createDefaultReadState();
      try {
        const raw = window.localStorage.getItem(STORAGE_KEY);
        if (!raw) return base;
        const parsed = JSON.parse(raw) as Partial<ReadStateData>;
        return {
          version: 1,
          updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : base.updatedAt,
          preferences: sanitizeReadingPreferences(parsed.preferences, base.preferences),
          readItems: parsed.readItems && typeof parsed.readItems === 'object' ? { ...parsed.readItems } : {},
          twitterWatermarkTs: typeof parsed.twitterWatermarkTs === 'number' ? parsed.twitterWatermarkTs : 0,
          unreadOverrides:
            parsed.unreadOverrides && typeof parsed.unreadOverrides === 'object'
              ? { ...parsed.unreadOverrides }
              : {},
        };
      } catch {
        return base;
      }
    };
    const state = loadLocal();
    if (method !== 'GET' && typeof init?.body === 'string') {
      try {
        const body = JSON.parse(init.body) as {
          preferences?: Partial<ReadStateData['preferences']>;
          markRead?: string[];
          markUnread?: string[];
          migrateWatermarkTs?: number;
        };
        const now = Date.now();
        if (body.preferences) {
          state.preferences = sanitizeReadingPreferences(body.preferences, state.preferences);
        }
        for (const k of body.markRead || []) {
          state.readItems[k] = now;
          delete state.unreadOverrides[k];
        }
        for (const k of body.markUnread || []) {
          delete state.readItems[k];
          state.unreadOverrides[k] = now;
        }
        if (typeof body.migrateWatermarkTs === 'number' && body.migrateWatermarkTs > state.twitterWatermarkTs) {
          state.twitterWatermarkTs = body.migrateWatermarkTs;
        }
        state.updatedAt = new Date(now).toISOString();
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      } catch {
        // ignore storage errors
      }
    }
    return jsonResponse({
      ok: true,
      persisted: false,
      initialized: false,
      retentionDays: 90,
      state,
    });
  }

  if (apiPath === '/api/health') {
    return jsonResponse({ ok: true, service: 'embodied-free-open-static', checks: { data: 'ok', content: 'ok' } });
  }

  // 01 Frontier Hub & Sources & Curated
  if (apiPath === '/api/digest/hub') {
    if (method !== 'GET') return jsonResponse({ ok: false, error: READ_ONLY_MSG }, 403);
    const data = await fetchStaticJson(origFetch, 'digest/hub.json');
    return data ? jsonResponse(data) : jsonResponse({ error: '静态总览快照缺失' }, 404);
  }

  if (apiPath === '/api/digest/sources') {
    if (method !== 'GET') return jsonResponse({ ok: false, error: READ_ONLY_MSG }, 403);
    const data = await fetchStaticJson(origFetch, 'digest/sources.json');
    return data ? jsonResponse(data) : jsonResponse({ error: '静态信源快照缺失' }, 404);
  }

  if (apiPath === '/api/curated') {
    const data = await fetchStaticJson(origFetch, 'curated.json');
    return data ? jsonResponse(data) : jsonResponse({ items: [] });
  }

  // 01 Digest Channels: /api/digest/channel/:channel
  const chMatch = apiPath.match(/^\/api\/digest\/channel\/(rss|news|ghtrend|stars)$/);
  if (chMatch) {
    const channel = chMatch[1];
    if (method !== 'GET') return jsonResponse({ ok: false, error: READ_ONLY_MSG }, 403);
    const view = searchParams.get('view');
    if (view === 'status') {
      return jsonResponse({ running: false, problem: '' });
    }
    const day = searchParams.get('day');
    if (channel === 'rss' && view === 'recent') {
      const recent = await fetchStaticJson(origFetch, 'digest/channel/rss/recent.json');
      if (recent) return jsonResponse(recent);
    }
    if (day && /^\d{4}-\d{2}-\d{2}$/.test(day)) {
      const byDay = await fetchStaticJson(origFetch, `digest/channel/${channel}/day-${day}.json`);
      if (byDay) return jsonResponse(byDay);
    }
    const latest = await fetchStaticJson(origFetch, `digest/channel/${channel}/latest.json`);
    return latest ? jsonResponse(latest) : jsonResponse({ error: `暂无 ${channel} 静态快照` }, 404);
  }

  // 01 Digest Export Markdown: /api/digest/export/:channel
  const expMatch = apiPath.match(/^\/api\/digest\/export\/(rss|news|ghtrend|stars)$/);
  if (expMatch) {
    const channel = expMatch[1];
    let day = searchParams.get('day');
    let wantJson = searchParams.get('format') === 'json';
    if (method === 'POST' && typeof init?.body === 'string') {
      try {
        const body = JSON.parse(init.body) as { day?: string; format?: string };
        if (body.day) day = body.day;
        if (body.format === 'json') wantJson = true;
      } catch {
        // ignore
      }
    }
    const snap =
      (day && /^\d{4}-\d{2}-\d{2}$/.test(day)
        ? await fetchStaticJson<{ day?: string; markdown?: string }>(
            origFetch,
            `digest/channel/${channel}/day-${day}.json`
          )
        : null) ||
      (await fetchStaticJson<{ day?: string; markdown?: string }>(
        origFetch,
        `digest/channel/${channel}/latest.json`
      ));
    const filename = `${channel}-digest-${snap?.day || 'latest'}.md`;
    const markdown = snap?.markdown || `# ${channel} Digest\n`;
    if (wantJson) return jsonResponse({ filename, markdown });
    return new Response(markdown, {
      status: 200,
      headers: { 'Content-Type': 'text/markdown; charset=utf-8' },
    });
  }

  // 02 Twitter Stream & Search & Local Brief
  if (apiPath === '/api/twitter') {
    const store = await getTwitterStore(origFetch);
    if (method === 'GET') {
      const payload = buildTwitterStreamPayloadClient(store, {
        account: searchParams.get('account') || undefined,
        category: searchParams.get('category') || undefined,
        day: searchParams.get('day') || undefined,
        month: searchParams.get('month') || undefined,
        query: searchParams.get('q') || undefined,
        mediaOnly: searchParams.get('mediaOnly') === '1' || searchParams.get('mediaOnly') === 'true',
        filter: (searchParams.get('filter') as TwitterStreamFilter) || 'all',
        sort: (searchParams.get('sort') as TwitterStreamSort) || 'latest',
        offset: Number(searchParams.get('offset') || '0') || 0,
        limit: Number(searchParams.get('limit') || '500') || 500,
      });
      return jsonResponse(payload);
    }
    if (method === 'POST' && typeof init?.body === 'string') {
      try {
        const body = JSON.parse(init.body) as Record<string, unknown>;
        if (body.action === 'generate_digest') {
          const brief = generateLocalTwitterDigestBriefClient(store, {
            day: typeof body.day === 'string' ? body.day : undefined,
            month: typeof body.month === 'string' ? body.month : undefined,
            account: typeof body.account === 'string' ? body.account : undefined,
            category: typeof body.category === 'string' ? body.category : undefined,
            query: typeof body.query === 'string' ? body.query : undefined,
            filter: typeof body.filter === 'string' ? (body.filter as TwitterStreamFilter) : 'all',
          });
          return jsonResponse({ ok: true, brief });
        }
      } catch {
        // fall through
      }
    }
    return jsonResponse({ ok: false, error: READ_ONLY_MSG }, 403);
  }

  if (apiPath === '/api/twitter/search') {
    const q = (searchParams.get('q') || '').trim();
    const limit = Number(searchParams.get('limit') || '10') || 10;
    if (!q) return jsonResponse({ ok: true, results: [] });
    const store = await getTwitterStore(origFetch);
    return jsonResponse({ ok: true, results: searchTwitterArchiveClient(store, q, limit) });
  }

  // 03 Study Notes & Full-Text Search
  if (apiPath === '/api/study/note') {
    const track = (searchParams.get('track') || '').trim();
    const file = (searchParams.get('file') || '').trim();
    if (!track || !file) return jsonResponse({ ok: false, error: '缺少参数' }, 400);
    const encodedPath = [track, ...file.split('/')].map(encodeURIComponent).join('/');
    const res = await origFetch(staticAssetUrl(`study/notes/${encodedPath}`), { cache: 'force-cache' });
    if (!res.ok) return jsonResponse({ ok: false, error: `未找到讲义：${track}/${file}` }, 404);
    const content = await res.text();
    return jsonResponse({ ok: true, track, file, content, source: track });
  }

  if (apiPath === '/api/study/search') {
    const q = (searchParams.get('q') || '').trim();
    const limit = Number(searchParams.get('limit') || '12') || 12;
    if (!q) return jsonResponse({ ok: true, results: [] });
    const sections = await getStudySearchIndex(origFetch);
    return jsonResponse({ ok: true, results: runStudySearch(sections, q, limit) });
  }

  // Translation & Ingest in static demo mode
  if (apiPath === '/api/digest/translate' || apiPath === '/api/ingest') {
    return jsonResponse({ ok: false, error: READ_ONLY_MSG }, 403);
  }

  return jsonResponse({ ok: false, error: READ_ONLY_MSG }, 404);
}

export function installStaticDemoFetch(): void {
  if (installed || typeof window === 'undefined') return;
  if (process.env.NEXT_PUBLIC_STATIC_DEMO !== '1') return;
  installed = true;

  const origFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    try {
      const rawUrl =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const parsed = new URL(rawUrl, window.location.origin);
      const isSameOrigin = parsed.origin === window.location.origin;
      let normalizedPath = parsed.pathname;
      if (STATIC_BASE && normalizedPath.startsWith(`${STATIC_BASE}/api/`)) {
        normalizedPath = normalizedPath.slice(STATIC_BASE.length);
      }
      if (isSameOrigin && normalizedPath.startsWith('/api/')) {
        return await handleStaticApiRequest(origFetch, normalizedPath, parsed.searchParams, init);
      }
    } catch {
      // pass through non-API or malformed URLs
    }
    return origFetch(input, init);
  };
}
