import { NextRequest, NextResponse } from 'next/server';
import {
  isAuthorizedAdminRead,
  readJsonObject,
  verifyWriteRequest,
} from '@/lib/api-request';
import {
  applyStudyProgressDelta,
  getStudyProgressWithMeta,
} from '@/lib/study-progress/store';
import {
  createDefaultStudyProgress,
  type StudyProgressDelta,
} from '@/lib/study-progress/types';

export const dynamic = 'force-dynamic';

const MAX_IDS_PER_REQUEST = 1000;

function extractIds(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw
    .filter((item): item is string => typeof item === 'string')
    .slice(0, MAX_IDS_PER_REQUEST);
}

export async function GET(request: NextRequest) {
  if (!isAuthorizedAdminRead(request)) {
    return NextResponse.json(
      { ok: true, persisted: false, initialized: false, state: createDefaultStudyProgress() },
      { status: 200, headers: { 'Cache-Control': 'private, no-store' } }
    );
  }

  try {
    const { state, existsOnDisk } = await getStudyProgressWithMeta();
    return NextResponse.json(
      { ok: true, persisted: true, initialized: existsOnDisk, state },
      { status: 200, headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : '读取学习进度失败';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const denied = verifyWriteRequest(request);
  if (denied) return denied;

  const body = await readJsonObject(request, 256 * 1024);
  if (!body) {
    return NextResponse.json({ ok: false, error: '请求体必须为合法 JSON 对象' }, { status: 400 });
  }

  const action = typeof body.action === 'string' ? body.action.trim() : 'sync_batch';
  const delta: StudyProgressDelta = {};

  if (action === 'sync_batch') {
    delta.initialCompleted = extractIds(body.initialCompleted);
    delta.initialVerifiedLabs = extractIds(body.initialVerifiedLabs);
    delta.setCompleted = extractIds(body.setCompleted);
    delta.addCompleted = extractIds(body.addCompleted);
    delta.removeCompleted = extractIds(body.removeCompleted);
    delta.setVerifiedLabs = extractIds(body.setVerifiedLabs);
    delta.addVerifiedLabs = extractIds(body.addVerifiedLabs);
    delta.removeVerifiedLabs = extractIds(body.removeVerifiedLabs);
  } else if (action === 'replace') {
    delta.setCompleted = extractIds(body.completedNodes);
    delta.setVerifiedLabs = extractIds(body.verifiedLabs);
  } else {
    return NextResponse.json({ ok: false, error: `不支持的操作: ${action}` }, { status: 400 });
  }

  try {
    const state = await applyStudyProgressDelta(delta);
    return NextResponse.json(
      { ok: true, persisted: true, initialized: true, state },
      { status: 200, headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : '保存学习进度失败';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
