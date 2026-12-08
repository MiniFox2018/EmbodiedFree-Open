import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { getFrontierDataDir, getIntelDataRoot } from '@/lib/data-paths';
import { withProcessWriteLock } from '@/lib/process-lock';
import {
  getSupabaseAdminClient,
  getSupabaseClient,
  isSupabaseAvailable,
  supabaseAdmin,
} from '@/lib/supabase';
import type { CuratedItem } from '@/lib/types';
import { normalizeCuratedUrl } from '@/lib/url-normalize';
export { normalizeCuratedUrl } from '@/lib/url-normalize';
import { isRetiredXRssCopy } from './rss-x-retirement';
import { withStoreLock } from './store';
import type { UnifiedSourceItem } from './types';

function getCustomCuratedPath(): string {
  return path.join(getFrontierDataDir(), 'curated-custom.json');
}
const STARTUP_SOURCE_PREFIX = 'dh-startup-';
const RETIRED_SKILLS_SOURCE_ID = 'dh-skills-';
const RETIRED_MISC_SOURCE_ID = 'dh-misc-';

function isRetiredDigestItem(rawSourceId: unknown, rawItemId: unknown): boolean {
  const sourceId = typeof rawSourceId === 'string' ? rawSourceId.trim() : '';
  const itemId = typeof rawItemId === 'string' ? rawItemId.trim() : '';
  return (
    isRetiredXRssCopy(sourceId, itemId) ||
    sourceId.startsWith(RETIRED_SKILLS_SOURCE_ID) ||
    itemId.startsWith(RETIRED_SKILLS_SOURCE_ID) ||
    sourceId.startsWith(RETIRED_MISC_SOURCE_ID) ||
    itemId.startsWith(RETIRED_MISC_SOURCE_ID) ||
    sourceId.startsWith(STARTUP_SOURCE_PREFIX) ||
    itemId.startsWith(STARTUP_SOURCE_PREFIX)
  );
}

/** Deterministic valid UUID v4-formatted hash from an arbitrary string key */
export function deterministicUuid(key: string): string {
  const hash = crypto.createHash('sha256').update(key).digest('hex');
  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    '4' + hash.slice(13, 16),
    'a' + hash.slice(17, 20),
    hash.slice(20, 32),
  ].join('-');
}

function isReadOnlyFsError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  return code === 'EROFS' || code === 'EACCES' || code === 'EPERM';
}

function sanitizeHttpUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const u = new URL(trimmed);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : '';
  } catch {
    return '';
  }
}

/* ============================================================================
 * Local Fallback Store for Manually Ingested / Custom Curated Items
 * ============================================================================ */

type CustomCuratedCacheEntry = {
  fullPath: string;
  ino: number;
  mtimeMs: number;
  size: number;
  items: CuratedItem[];
};

const customCacheGlobal = globalThis as unknown as {
  __customCuratedReadCache?: CustomCuratedCacheEntry;
};

async function writeLocalCustomCuratedItems(items: CuratedItem[]): Promise<void> {
  const customPath = getCustomCuratedPath();
  const tmp = `${customPath}.${process.pid}.${Date.now()}.${crypto.randomUUID().slice(0, 8)}.tmp`;
  try {
    await fs.mkdir(path.dirname(customPath), { recursive: true });
    await fs.writeFile(tmp, JSON.stringify(items, null, 2), 'utf-8');
    await fs.rename(tmp, customPath);
    customCacheGlobal.__customCuratedReadCache = undefined;
  } catch (err) {
    await fs.unlink(tmp).catch(() => {});
    throw err;
  }
}

export async function getLocalCustomCuratedItems(): Promise<CuratedItem[]> {
  return withStoreLock('curated-custom', async () => {
    const customPath = getCustomCuratedPath();
    try {
      const st = await fs.stat(customPath);
      const hit = customCacheGlobal.__customCuratedReadCache;
      if (
        hit &&
        hit.fullPath === customPath &&
        hit.ino === st.ino &&
        hit.mtimeMs === st.mtimeMs &&
        hit.size === st.size
      ) {
        return hit.items.map((x) => ({ ...x }));
      }

      const raw = await fs.readFile(customPath, 'utf-8');
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const retained = (parsed as Array<CuratedItem & { comment_count?: unknown }>)
        .filter((item) => !isRetiredDigestItem(item?.source_id, item?.item_id));
      let finalStat = st;
      if (retained.length !== parsed.length) {
        await writeLocalCustomCuratedItems(retained).catch((err) => {
          if (!isReadOnlyFsError(err)) console.warn('[DigestHub] 清理本地精选历史失败', err);
        });
        finalStat = await fs.stat(customPath).catch(() => st);
      }
      const cleaned = retained
        .filter((x) => x && typeof x === 'object' && !String(x.item_id || '').startsWith('dh-'))
        .map(({ comment_count: _legacyCommentCount, ...item }) => item);
      customCacheGlobal.__customCuratedReadCache = {
        fullPath: customPath,
        ino: finalStat.ino,
        mtimeMs: finalStat.mtimeMs,
        size: finalStat.size,
        items: cleaned,
      };
      return cleaned.map((x) => ({ ...x }));
    } catch {
      customCacheGlobal.__customCuratedReadCache = undefined;
      return [];
    }
  });
}

export async function saveLocalCustomCuratedItem(item: CuratedItem): Promise<CuratedItem | null> {
  return withStoreLock('curated-custom', () =>
    withProcessWriteLock(path.join(getIntelDataRoot(), '.locks', 'curated-custom.lock'), async () => {
    let current: CuratedItem[] = [];
    try {
      const raw = await fs.readFile(getCustomCuratedPath(), 'utf-8');
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        throw new Error('本地投稿数据格式错误，已停止写入以保留原文件');
      }
      current = parsed.filter((entry) => !isRetiredDigestItem(entry?.source_id, entry?.item_id));
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      if (isReadOnlyFsError(err)) return null;
      if (code === 'ENOENT') {
        current = [];
      } else {
        throw err;
      }
    }

    const normTarget = normalizeCuratedUrl(item.direct_url);
    const previous = current.find(entry => entry.item_id === item.item_id || normalizeCuratedUrl(entry.direct_url) === normTarget);
    const saved = previous ? {
      ...item, item_id: previous.item_id, is_pinned: previous.is_pinned,
      published_at: previous.published_at, upvote_count: previous.upvote_count,
    } : item;
    const filtered = current.filter(
      (x) =>
        x.item_id !== item.item_id &&
        x.direct_url !== item.direct_url &&
        (!normTarget || normalizeCuratedUrl(x.direct_url) !== normTarget)
    );
    const next = [saved, ...filtered].slice(0, 300);

    try {
      await writeLocalCustomCuratedItems(next);
      return saved;
    } catch (err) {
      // Tolerate Serverless read-only rootfs (EROFS/EACCES) so cloud Supabase sync still succeeds
      if (isReadOnlyFsError(err)) {
        return null;
      }
      throw err;
    }
    })
  );
}

/* ============================================================================
 * Progressive Supabase Dual-Mode Sync
 * ============================================================================ */

export async function syncCuratedItemToSupabase(
  item: CuratedItem,
  options?: {
    persistLocalCustom?: boolean;
  }
): Promise<{ synced: boolean; localItem: CuratedItem | null; item: CuratedItem; error?: string }> {
  // Persist locally when writable (manual ingests only; auto-bridged DigestHub items stay in rolling channel stores)
  const localItem = options?.persistLocalCustom === false ? null : await saveLocalCustomCuratedItem(item);
  item = localItem ?? item;

  const client = supabaseAdmin || getSupabaseAdminClient();
  if (!client) {
    if (isSupabaseAvailable()) {
      return {
        synced: false,
        localItem,
        item,
        error: '写入 Supabase 需要配置服务端 SUPABASE_SERVICE_ROLE_KEY',
      };
    }
    return { synced: false, localItem, item };
  }

  try {
    const normUrl = normalizeCuratedUrl(item.direct_url);
    const uuid = normUrl
      ? deterministicUuid(`url:${normUrl}`)
      : /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(item.item_id)
      ? item.item_id
      : deterministicUuid(`item:${item.item_id}`);

    const sourceUuid =
      item.source_id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(item.source_id)
        ? item.source_id
        : null;

    const buildPayload = (contentFormat: CuratedItem['content_format']) => ({
      item_id: uuid,
      title: item.title.slice(0, 255),
      tldr_summary: item.tldr_summary,
      source_id: sourceUuid,
      source_name_snapshot: item.source_name.slice(0, 120),
      platform_snapshot: item.platform,
      layer_type: item.layer_type,
      tech_domain: item.tech_domain,
      content_format: contentFormat,
      direct_url: item.direct_url,
      extra_links: item.extra_links ?? {},
      is_pinned: Boolean(item.is_pinned),
      node_ids: item.node_ids ?? [],
      upvote_count: item.upvote_count,
      ext_metadata: {
        raw_source_id: item.source_id || '',
        raw_item_id: item.item_id || uuid,
        raw_content_format: item.content_format,
        academic_tier: item.academic_tier || undefined,
        venue_tag: item.venue_tag || undefined,
      },
      published_at: item.published_at || new Date().toISOString(),
    });

    const persist = async (format: CuratedItem['content_format']) => {
      const payload = buildPayload(format);
      const inserted = await client.from('curated_items')
        .upsert(payload, { onConflict: 'item_id', ignoreDuplicates: true }).select('item_id');
      if (inserted.data?.length) return null;
      if (inserted.error && inserted.error.code !== '23505') return inserted.error;
      const { upvote_count, published_at, is_pinned, item_id, ...editable } = payload;
      const matchCol = inserted.error?.code === '23505' ? 'direct_url' : 'item_id';
      const matchVal = matchCol === 'direct_url' ? payload.direct_url : item_id;
      const sel = client.from('curated_items').update(editable).eq(matchCol, matchVal)
        .select('upvote_count,published_at,is_pinned');
      const updated = await (typeof sel.maybeSingle === 'function' ? sel.maybeSingle() : sel.single());
      if (updated.data) item = { ...item, ...updated.data };
      return updated.error;
    };
    let error = await persist(item.content_format);
    if (error && item.content_format === '综述Survey') error = await persist('论文+Project');

    if (error) {
      return { synced: false, localItem, item, error: error.message };
    }
    return { synced: true, localItem, item };
  } catch (err) {
    return { synced: false, localItem, item, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function syncSourcesToSupabase(
  sources: UnifiedSourceItem[]
): Promise<{ synced: boolean; count: number; error?: string }> {
  const client = supabaseAdmin || getSupabaseAdminClient();
  if (!client) {
    if (isSupabaseAvailable()) {
      return { synced: false, count: 0, error: '同步信源目录需要配置 SUPABASE_SERVICE_ROLE_KEY' };
    }
    return { synced: false, count: 0 };
  }

  try {
    // Preserve existing source_id UUIDs (e.g. rows seeded by supabase/schema.sql) to prevent 23505 on idx_sources_directory_name
    const existingIdByName = new Map<string, string>();
    const { data: existingRows } = await client
      .from('sources_directory')
      .select('source_id, name');
    if (Array.isArray(existingRows)) {
      for (const r of existingRows as Array<{ source_id?: string; name?: string }>) {
        if (r.name && r.source_id) {
          existingIdByName.set(r.name.trim().toLowerCase(), r.source_id);
        }
      }
    }

    const usedNames = new Set<string>();
    const rows = sources.map((s) => {
      let safeName = s.name.trim().slice(0, 110) || s.source_id;
      if (usedNames.has(safeName.toLowerCase())) {
        safeName = `${safeName.slice(0, 95)} (${s.source_id})`.slice(0, 120);
      }
      usedNames.add(safeName.toLowerCase());

      const existingId = existingIdByName.get(safeName.toLowerCase());
      const resolvedUuid =
        existingId ||
        (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s.source_id)
          ? s.source_id
          : deterministicUuid(`src:${s.source_id}`));

      return {
        source_id: resolvedUuid,
        name: safeName,
        layer_type: s.layer_type,
        platform: s.platform,
        url: s.url,
        rss_or_api: s.rss_or_api || null,
        signal_rating: s.signal_rating,
        tags: s.tags ?? [],
        brief_intro: s.brief_intro,
        ext_metadata: {
          raw_source_id: s.source_id,
          origin: s.origin,
          channel: s.channel,
          sourceKey: s.sourceKey,
          category: s.category,
          rule: s.rule,
          enabled: s.enabled ?? true,
          limited: Boolean(s.limited),
        },
      };
    });

    const { error } = await client
      .from('sources_directory')
      .upsert(rows, { onConflict: 'source_id' });

    if (error) {
      return { synced: false, count: 0, error: error.message };
    }
    return { synced: true, count: rows.length };
  } catch (err) {
    return { synced: false, count: 0, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function readSupabaseCuratedItems(limit = 60): Promise<CuratedItem[]> {
  const localCustom = await getLocalCustomCuratedItems();
  // Strictly use public anon client for reader queries so PostgreSQL RLS policies remain enforced
  const client = getSupabaseClient();
  if (!client) return localCustom;

  try {
    const query = client
      .from('curated_items')
      .select('*')
      .order('published_at', { ascending: false })
      .limit(limit);
    const { data, error } =
      typeof query.abortSignal === 'function'
        ? await query.abortSignal(AbortSignal.timeout(8_000))
        : await query;

    if (error || !Array.isArray(data)) {
      return localCustom;
    }

    const remote: CuratedItem[] = data.filter(row =>
      row.ext_metadata?.raw_source_id !== 'dh-stars-stars' &&
      !String(row.ext_metadata?.raw_item_id || '').startsWith('dh-stars-') &&
      !isRetiredDigestItem(row.ext_metadata?.raw_source_id, row.ext_metadata?.raw_item_id)
    ).map((row: Record<string, unknown>) => {
      const extMeta =
        row.ext_metadata && typeof row.ext_metadata === 'object' && !Array.isArray(row.ext_metadata)
          ? (row.ext_metadata as Record<string, unknown>)
          : {};
      const restoredSourceId =
        (typeof extMeta.raw_source_id === 'string' && extMeta.raw_source_id.trim()) ||
        (typeof row.source_id === 'string' && row.source_id.trim()) ||
        'src-supabase';

      const restoredFormat =
        (typeof extMeta.raw_content_format === 'string' &&
          extMeta.raw_content_format === '综述Survey')
          ? '综述Survey'
          : (row.content_format as CuratedItem['content_format']) || '深度长文';

      const rawExtra =
        row.extra_links && typeof row.extra_links === 'object' && !Array.isArray(row.extra_links)
          ? (row.extra_links as Record<string, unknown>)
          : {};
      const safeExtra: CuratedItem['extra_links'] = {};
      if (sanitizeHttpUrl(rawExtra.github)) safeExtra.github = sanitizeHttpUrl(rawExtra.github);
      if (sanitizeHttpUrl(rawExtra.paper)) safeExtra.paper = sanitizeHttpUrl(rawExtra.paper);
      if (sanitizeHttpUrl(rawExtra.project)) safeExtra.project = sanitizeHttpUrl(rawExtra.project);
      if (sanitizeHttpUrl(rawExtra.video)) safeExtra.video = sanitizeHttpUrl(rawExtra.video);
      if (sanitizeHttpUrl(rawExtra.models)) safeExtra.models = sanitizeHttpUrl(rawExtra.models);

      return {
        item_id: String(row.item_id || ''),
        title: String(row.title || ''),
        tldr_summary: String(row.tldr_summary || ''),
        source_id: restoredSourceId,
        source_name: String(row.source_name_snapshot || 'Supabase'),
        platform: (row.platform_snapshot as CuratedItem['platform']) || 'Community',
        layer_type: (row.layer_type as CuratedItem['layer_type']) || 'academic_open',
        tech_domain: (row.tech_domain as CuratedItem['tech_domain']) || '开源工程与工具',
        content_format: restoredFormat,
        direct_url: sanitizeHttpUrl(row.direct_url),
        extra_links: safeExtra,
        is_pinned: Boolean(row.is_pinned),
        node_ids: Array.isArray(row.node_ids) ? (row.node_ids as string[]) : [],
        upvote_count: Number(row.upvote_count || 0),
        published_at: String(row.published_at || new Date().toISOString()),
        academic_tier:
          typeof extMeta.academic_tier === 'string'
            ? (extMeta.academic_tier as CuratedItem['academic_tier'])
            : undefined,
        venue_tag:
          typeof extMeta.venue_tag === 'string' ? extMeta.venue_tag : undefined,
      };
    });

    const seenUrls = new Set(remote.map((r) => normalizeCuratedUrl(r.direct_url) || r.direct_url));
    return [
      ...remote,
      ...localCustom.filter((l) => {
        const key = normalizeCuratedUrl(l.direct_url) || l.direct_url;
        return !seenUrls.has(key);
      }),
    ];
  } catch {
    return localCustom;
  }
}
