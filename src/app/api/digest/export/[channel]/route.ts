import { NextRequest, NextResponse } from 'next/server';
import { readJsonObject, verifySameOriginJsonRequest } from '@/lib/api-request';
import { CHANNEL_ORDER } from '@/lib/digest/data/sources-catalog';
import { exportChannelMarkdown, exportRssEntries } from '@/lib/digest/hub';
import { isValidDay } from '@/lib/digest/store';
import type { DigestChannelId } from '@/lib/digest/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_PICKS_LIMIT = 500;
const INDEX_BASED_CHANNELS = new Set<DigestChannelId>(['rss']);

function parseChannel(raw: string): DigestChannelId | null {
  return CHANNEL_ORDER.includes(raw as DigestChannelId)
    ? (raw as DigestChannelId)
    : null;
}

function normalizePicksInput(
  channel: DigestChannelId,
  rawPicks: unknown[]
): string[] {
  const isIndexChannel = INDEX_BASED_CHANNELS.has(channel);
  const seen = new Set<string>();
  const normalized: string[] = [];

  for (const item of rawPicks) {
    if (typeof item !== 'string' && typeof item !== 'number') continue;
    const str = String(item).trim();
    if (!str || str.length > 200) continue;

    if (isIndexChannel) {
      const n = Number(str);
      if (!Number.isInteger(n) || n < 0) continue;
      const canon = String(n);
      if (seen.has(canon)) continue;
      seen.add(canon);
      normalized.push(canon);
    } else {
      if (seen.has(str)) continue;
      seen.add(str);
      normalized.push(str);
    }

    if (normalized.length >= MAX_PICKS_LIMIT) break;
  }

  return normalized;
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ channel: string }> }
) {
  try {
    const { channel: rawChannel } = await context.params;
    const channel = parseChannel(rawChannel);
    if (!channel) {
      return NextResponse.json({ error: `未知频道: ${rawChannel}` }, { status: 404 });
    }
    const rawDay = req.nextUrl.searchParams.get('day');
    const day = isValidDay(rawDay) ? rawDay : null;
    const format = req.nextUrl.searchParams.get('format');
    const { filename, markdown } = await exportChannelMarkdown(channel, day);

    if (format === 'json') {
      return NextResponse.json({ filename, markdown });
    }

    return new NextResponse(markdown, {
      status: 200,
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '导出 Markdown 失败' },
      { status: 500 }
    );
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ channel: string }> }
) {
  const guardError = verifySameOriginJsonRequest(req);
  if (guardError) return guardError;

  try {
    const { channel: rawChannel } = await context.params;
    const channel = parseChannel(rawChannel);
    if (!channel) {
      return NextResponse.json({ error: `未知频道: ${rawChannel}` }, { status: 404 });
    }
    const body = await readJsonObject(req);
    if (!body) {
      return NextResponse.json({ error: '请求体必须是有效的 JSON 对象' }, { status: 400 });
    }
    if (body.picks !== undefined && !Array.isArray(body.picks)) {
      return NextResponse.json({ error: 'picks 参数必须是数组' }, { status: 400 });
    }

    const day = isValidDay(body.day) ? body.day : null;
    const picks = Array.isArray(body.picks)
      ? normalizePicksInput(channel, body.picks)
      : undefined;
    const entryIds = body.entryIds;
    const scope = body.scope;
    if (entryIds !== undefined && (
      channel !== 'rss' || !day || (scope !== 'day' && scope !== 'recent') ||
      !Array.isArray(entryIds) || entryIds.length > 10_000 ||
      entryIds.some((id) => !Number.isSafeInteger(id) || id <= 0)
    )) {
      return NextResponse.json({ error: 'RSS 导出需要有效的期次、范围和条目 ID' }, { status: 400 });
    }
    const { filename, markdown } = Array.isArray(entryIds) && day && (scope === 'day' || scope === 'recent')
      ? await exportRssEntries(day, scope, entryIds)
      : await exportChannelMarkdown(channel, day, picks);

    if (body.format === 'json' || req.nextUrl.searchParams.get('format') === 'json') {
      return NextResponse.json({ filename, markdown });
    }

    return new NextResponse(markdown, {
      status: 200,
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '导出所选 Markdown 失败' },
      { status: 500 }
    );
  }
}
