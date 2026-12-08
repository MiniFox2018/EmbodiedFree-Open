import { NextRequest, NextResponse } from 'next/server';
import { peekTwitterStreamStore, searchTwitterArchive } from '@/lib/twitter/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const q = (searchParams.get('q') || '').trim();
    const rawLimit = Number(searchParams.get('limit') || '10');
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(40, Math.round(rawLimit))) : 10;

    if (!q) {
      return NextResponse.json(
        { ok: true, results: [] },
        { status: 200, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const store = await peekTwitterStreamStore();
    const results = searchTwitterArchive(store, q, limit);

    return NextResponse.json(
      { ok: true, results },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '搜索推特归档失败' },
      { status: 500 }
    );
  }
}
