import { NextRequest, NextResponse } from 'next/server';
import {
  isAuthorizedAdminRead,
  readJsonObject,
  verifyWriteRequest,
} from '@/lib/api-request';
import {
  applyReadStateDelta,
  getReadStateWithMeta,
  resolveReadStateRetentionDays,
} from '@/lib/read-state/store';
import {
  createDefaultReadState,
  type ReadStateSyncDelta,
  type ReadingPreferences,
} from '@/lib/read-state/types';

export const dynamic = 'force-dynamic';

const MAX_KEYS_PER_REQUEST = 2000;

function extractKeys(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw
    .filter((item): item is string => typeof item === 'string')
    .slice(0, MAX_KEYS_PER_REQUEST);
}

function extractPreferencesPatch(raw: unknown): Partial<ReadingPreferences> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const patch: Partial<ReadingPreferences> = {};
  if (typeof obj.onlyUnread === 'boolean') patch.onlyUnread = obj.onlyUnread;
  if (typeof obj.autoPlayVideo === 'boolean') patch.autoPlayVideo = obj.autoPlayVideo;
  if (typeof obj.dimReadItems === 'boolean') patch.dimReadItems = obj.dimReadItems;
  if (typeof obj.markReadOnScroll === 'boolean') patch.markReadOnScroll = obj.markReadOnScroll;
  if (typeof obj.markReadOnHover === 'boolean') patch.markReadOnHover = obj.markReadOnHover;
  if (typeof obj.markReadOnView === 'boolean') patch.markReadOnView = obj.markReadOnView;
  return Object.keys(patch).length > 0 ? patch : undefined;
}

export async function GET(request: NextRequest) {
  const retentionDays = resolveReadStateRetentionDays();
  if (!isAuthorizedAdminRead(request)) {
    return NextResponse.json(
      { ok: true, persisted: false, initialized: false, retentionDays, state: createDefaultReadState() },
      { status: 200, headers: { 'Cache-Control': 'private, no-store' } }
    );
  }

  try {
    const { state, existsOnDisk } = await getReadStateWithMeta();
    return NextResponse.json(
      { ok: true, persisted: true, initialized: existsOnDisk, retentionDays, state },
      { status: 200, headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : '读取已读状态失败';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const denied = verifyWriteRequest(request);
  if (denied) return denied;

  const body = await readJsonObject(request, 512 * 1024);
  if (!body) {
    return NextResponse.json({ ok: false, error: '请求体必须为合法 JSON 对象' }, { status: 400 });
  }

  const action = typeof body.action === 'string' ? body.action.trim() : 'sync_batch';
  const delta: ReadStateSyncDelta = {};

  if (action === 'patch_prefs') {
    delta.preferences = extractPreferencesPatch(body.preferences);
  } else if (action === 'mark_read') {
    delta.markRead = extractKeys(body.keys);
  } else if (action === 'mark_unread') {
    delta.markUnread = extractKeys(body.keys);
  } else if (action === 'sync_batch') {
    delta.preferences = extractPreferencesPatch(body.preferences);
    delta.markRead = extractKeys(body.markRead);
    delta.markUnread = extractKeys(body.markUnread);
    if (
      typeof body.migrateWatermarkTs === 'number' &&
      Number.isFinite(body.migrateWatermarkTs) &&
      body.migrateWatermarkTs > 0
    ) {
      delta.migrateWatermarkTs = body.migrateWatermarkTs;
    }
  } else {
    return NextResponse.json({ ok: false, error: `不支持的操作: ${action}` }, { status: 400 });
  }

  try {
    const state = await applyReadStateDelta(delta);
    return NextResponse.json(
      {
        ok: true,
        persisted: true,
        initialized: true,
        retentionDays: resolveReadStateRetentionDays(),
        state,
      },
      { status: 200, headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : '保存已读状态失败';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
