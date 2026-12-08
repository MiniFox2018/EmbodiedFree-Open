import { NextRequest, NextResponse } from 'next/server';
import { isAuthorizedAdminRead, readJsonObject, verifyWriteRequest } from '@/lib/api-request';
import { CHANNEL_ORDER } from '@/lib/digest/data/sources-catalog';
import {
  ensureSchedulerStarted,
  getChannelActivity,
  getChannelState,
  handleChannelAction,
} from '@/lib/digest/hub';
import { isValidDay } from '@/lib/digest/store';
import type { DigestChannelId } from '@/lib/digest/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

function parseChannel(raw: string): DigestChannelId | null {
  return CHANNEL_ORDER.includes(raw as DigestChannelId)
    ? (raw as DigestChannelId)
    : null;
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ channel: string }> }
) {
  try {
    ensureSchedulerStarted();
    const { channel: rawChannel } = await context.params;
    const channel = parseChannel(rawChannel);
    if (!channel) {
      return NextResponse.json({ error: `未知频道: ${rawChannel}` }, { status: 404 });
    }
    const rawDay = req.nextUrl.searchParams.get('day');
    const day = isValidDay(rawDay) ? rawDay : null;
    const view = req.nextUrl.searchParams.get('view');
    const scope = view === 'day' || view === 'recent' ? view : undefined;
    const includePrivateRssDetails = channel === 'rss' && isAuthorizedAdminRead(req);
    const state = view === 'status'
      ? getChannelActivity(channel, includePrivateRssDetails)
      : await getChannelState(channel, day, scope, includePrivateRssDetails);
    if (req.nextUrl.searchParams.get('statsOnly') === '1') {
      const report =
        'report' in state && state.report && typeof state.report === 'object'
          ? (state.report as { day?: string; events?: unknown[] })
          : null;
      return NextResponse.json(
        {
          ok: true,
          channel,
          day: report?.day || day || '',
          eventCount: Array.isArray(report?.events) ? report.events.length : 0,
        },
        { status: 200, headers: { 'Cache-Control': 'no-store' } }
      );
    }
    return NextResponse.json(state, {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '读取频道数据失败' },
      { status: 500 }
    );
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ channel: string }> }
) {
  const authErr = verifyWriteRequest(req);
  if (authErr) return authErr;

  try {
    ensureSchedulerStarted();
    const { channel: rawChannel } = await context.params;
    const channel = parseChannel(rawChannel);
    if (!channel) {
      return NextResponse.json({ error: `未知频道: ${rawChannel}` }, { status: 404 });
    }
    const body = await readJsonObject(req);
    if (!body) {
      return NextResponse.json({ error: '请求体必须是有效的 JSON 对象' }, { status: 400 });
    }
    if (body.day !== undefined && body.day !== null && body.day !== '' && !isValidDay(body.day)) {
      return NextResponse.json(
        { error: 'day 参数必须是合法的 YYYY-MM-DD 日期' },
        { status: 400 }
      );
    }
    const result = await handleChannelAction(channel, body);
    const queryDay = req.nextUrl.searchParams.get('day');
    const day = isValidDay(body.day)
      ? body.day
      : isValidDay(queryDay)
      ? queryDay
      : null;
    const view = req.nextUrl.searchParams.get('view');
    const scope = view === 'day' || view === 'recent' ? view : undefined;
    const state = await getChannelState(channel, day, scope, true);
    return NextResponse.json({ ok: true, result, state });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '频道操作失败';
    const status = msg.includes('正在采集中') ? 409 : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}
