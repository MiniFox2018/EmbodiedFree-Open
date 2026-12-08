import { NextResponse } from 'next/server';
import { getCuratedFeedPayload } from '@/lib/curated-loader';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const payload = await getCuratedFeedPayload();
    return NextResponse.json(payload, {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '加载情报索引失败' },
      { status: 500 }
    );
  }
}
