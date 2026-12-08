import { NextRequest, NextResponse } from 'next/server';
import { searchStudyNotes } from '@/lib/study-search-index';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams.get('q') ?? '';
  const rawLimit = Number(req.nextUrl.searchParams.get('limit') ?? '20');
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(50, Math.floor(rawLimit)) : 20;

  try {
    const results = await searchStudyNotes(q, limit);
    return NextResponse.json(
      { ok: true, results },
      {
        headers: {
          'Cache-Control': 'public, max-age=60, stale-while-revalidate=600',
        },
      }
    );
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : '讲义全文检索索引构建失败',
        results: [],
      },
      { status: 500 }
    );
  }
}
