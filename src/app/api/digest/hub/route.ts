import { NextRequest, NextResponse } from 'next/server';
import {
  isLoopbackConsoleRequest,
  readJsonObject,
  verifyWriteRequest,
} from '@/lib/api-request';
import { getIntelDataRoot, openIntelDataDirInOs } from '@/lib/data-paths';
import { CHANNEL_ORDER } from '@/lib/digest/data/sources-catalog';
import {
  ensureSchedulerStarted,
  getTodayHubSummary,
  setGlobalAutoPaused,
  setGlobalCollectionSchedule,
  triggerChannelCollection,
} from '@/lib/digest/hub';
import { isCollectionDay, isValidClockHM, isValidDay } from '@/lib/digest/store';
import type { DigestChannelId } from '@/lib/digest/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET() {
  try {
    ensureSchedulerStarted();
    const summary = await getTodayHubSummary();
    return NextResponse.json(summary, {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '获取今日总览失败' },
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

    if (action === 'open_data_dir') {
      if (
        !isLoopbackConsoleRequest(req, {
          allowSingleLoopbackForward: false,
          requireNoAdminToken: true,
        })
      ) {
        return NextResponse.json(
          { error: '仅本机访问模式支持直接打开本地文件夹' },
          { status: 403 }
        );
      }
      try {
        const { dir } = await openIntelDataDirInOs();
        return NextResponse.json({ ok: true, dataDir: dir });
      } catch (err) {
        return NextResponse.json(
          {
            ok: false,
            error: err instanceof Error ? err.message : '无法打开本地数据目录',
            dataDir: getIntelDataRoot(),
          },
          { status: 500 }
        );
      }
    }

    if (action === 'power') {
      if (typeof body.paused !== 'boolean') {
        return NextResponse.json({ error: 'paused 必须是布尔值' }, { status: 400 });
      }
      const summary = await setGlobalAutoPaused(body.paused);
      return NextResponse.json({ ok: true, summary });
    }

    if (action === 'schedule') {
      if (!isValidClockHM(body.time)) {
        return NextResponse.json(
          { error: '时间格式必须为 HH:MM（24小时制）' },
          { status: 400 }
        );
      }
      const summary = await setGlobalCollectionSchedule(body.time);
      return NextResponse.json({ ok: true, summary });
    }

    if (body.day !== undefined && body.day !== null && body.day !== '' && !isCollectionDay(body.day)) {
      return NextResponse.json(
        { error: '采集日期必须为 YYYY-MM-DD 且不能晚于北京时间今天' },
        { status: 400 }
      );
    }
    const targetDay = isValidDay(body.day) ? body.day : undefined;

    if (action === 'run_all') {
      for (const ch of CHANNEL_ORDER) {
        void triggerChannelCollection(ch, { manual: true, targetDay }).catch(() => {});
      }
      const summary = await getTodayHubSummary();
      return NextResponse.json({ ok: true, started: CHANNEL_ORDER, summary });
    }

    if (action === 'run_channel') {
      const ch = String(body.channel || '') as DigestChannelId;
      if (!CHANNEL_ORDER.includes(ch)) {
        return NextResponse.json({ error: `未知频道: ${ch}` }, { status: 400 });
      }
      if (body.async === true) {
        void triggerChannelCollection(ch, { manual: true, targetDay }).catch(() => {});
        const summary = await getTodayHubSummary();
        return NextResponse.json({ ok: true, started: [ch], summary });
      }
      const outcome = await triggerChannelCollection(ch, { manual: true, targetDay });
      const summary = await getTodayHubSummary();
      return NextResponse.json({ ok: true, outcome, summary });
    }

    return NextResponse.json({ error: `不支持的动作: ${action}` }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '执行总览指令失败' },
      { status: 500 }
    );
  }
}
