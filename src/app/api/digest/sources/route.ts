import { NextRequest, NextResponse } from 'next/server';
import { isAuthorizedAdminRead, readJsonObject, verifyWriteRequest } from '@/lib/api-request';
import {
  ensureSchedulerStarted,
  getAllUnifiedDirectorySources,
} from '@/lib/digest/hub';
import { syncSourcesToSupabase } from '@/lib/digest/supabase-sync';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    ensureSchedulerStarted();
    const { sources, supabaseConfigured } = await getAllUnifiedDirectorySources(isAuthorizedAdminRead(req));

    return NextResponse.json(
      {
        sources,
        supabaseConfigured,
        total: sources.length,
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '加载信源矩阵失败' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const authErr = verifyWriteRequest(req);
  if (authErr) return authErr;

  try {
    ensureSchedulerStarted();
    const body = await readJsonObject(req);
    if (!body) {
      return NextResponse.json({ error: '请求体必须是有效的 JSON 对象' }, { status: 400 });
    }

    const action = String(body.action || '');
    if (action !== 'sync') {
      return NextResponse.json({ error: `不支持的动作: ${action}` }, { status: 400 });
    }

    const { sources, supabaseConfigured } = await getAllUnifiedDirectorySources();
    const syncOutcome = supabaseConfigured
      ? await syncSourcesToSupabase(sources)
      : { synced: false, count: 0, error: '当前未配置 Supabase 环境变量' };

    return NextResponse.json(
      {
        ok: true,
        sources,
        supabaseConfigured,
        syncOutcome,
        total: sources.length,
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '同步信源矩阵失败' },
      { status: 500 }
    );
  }
}
