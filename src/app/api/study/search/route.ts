import { NextRequest, NextResponse } from 'next/server';
import { getStudySearchIndex, searchStudyNotes } from '@/lib/study-search-index';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  if (
    process.env.ALLOW_STATIC_DUMP === '1' &&
    req.nextUrl.searchParams.get('dump') === '1'
  ) {
    const index = await getStudySearchIndex();
    const compact = index.map((sec) => ({
      node_id: sec.node_id,
      title: sec.title,
      track: sec.track,
      stage_name: sec.stage_name,
      ...(sec.isSpine ? { isSpine: true } : {}),
      ...(sec.tier ? { tier: sec.tier } : {}),
      toolsLower: sec.toolsLower,
      ...(sec.heading ? { heading: sec.heading } : {}),
      ...(sec.headingAnchor ? { headingAnchor: sec.headingAnchor } : {}),
      cleanText: sec.cleanText.slice(0, 1200),
    }));
    return NextResponse.json(compact);
  }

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
