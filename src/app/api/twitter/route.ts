import { NextRequest, NextResponse } from 'next/server';
import { readJsonObject, verifyWriteRequest } from '@/lib/api-request';
import {
  syncAllTwitterAccounts,
  syncSingleTwitterAccount,
} from '@/lib/twitter/collector';
import {
  buildDefaultTwitterAccountConfigs,
  isValidTwitterHandle,
  normalizeTwitterKey,
  parseTwitterAccountsInput,
} from '@/lib/twitter/defaults';
import {
  ensureTwitterSchedulerStarted,
  isValidTwitterInterval,
  updateTwitterSchedule,
} from '@/lib/twitter/scheduler';
import {
  generateTwitterDigestBrief,
} from '@/lib/twitter/digest-brief';
import {
  buildTwitterStreamPayload,
  getTwitterSyncState,
  mutateTwitterStreamStore,
  peekTwitterStreamStore,
  requestStopTwitterSync,
} from '@/lib/twitter/store';
import type {
  AccountSyncResult,
  TwitterAccountConfig,
  TwitterStreamFilter,
  TwitterStreamSort,
  TwitterStreamStore,
  TwitterSyncDateScope,
} from '@/lib/twitter/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const VALID_FILTERS = new Set<TwitterStreamFilter>([
  'all',
  'embodied',
  'code_paper',
  'links',
  'media',
  'video',
  'article',
  'highlights',
]);

const VALID_SORTS = new Set<TwitterStreamSort>([
  'latest',
  'bookmarks',
  'signal',
  'likes',
  'views',
]);

function parseFilterParam(raw: unknown): TwitterStreamFilter {
  if (typeof raw === 'string' && VALID_FILTERS.has(raw as TwitterStreamFilter)) {
    return raw as TwitterStreamFilter;
  }
  return 'all';
}

function parseSortParam(raw: unknown): TwitterStreamSort {
  if (typeof raw === 'string' && VALID_SORTS.has(raw as TwitterStreamSort)) {
    return raw as TwitterStreamSort;
  }
  return 'latest';
}

export async function GET(req: NextRequest) {
  try {
    await ensureTwitterSchedulerStarted();
    const store = await peekTwitterStreamStore();
    const { searchParams } = new URL(req.url);
    const account = searchParams.get('account') || undefined;
    const category = searchParams.get('category') || undefined;
    const day = searchParams.get('day') || undefined;
    const month = searchParams.get('month') || undefined;
    const query = searchParams.get('q') || undefined;
    const mediaOnly = searchParams.get('mediaOnly') === '1' || searchParams.get('mediaOnly') === 'true';
    const filter = parseFilterParam(searchParams.get('filter'));
    const sort = parseSortParam(searchParams.get('sort'));
    const rawOffset = Number(searchParams.get('offset') || '0');
    const offset = Number.isSafeInteger(rawOffset) && rawOffset > 0 ? rawOffset : 0;
    const rawLimit = Number(searchParams.get('limit') || '500');
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(800, Math.round(rawLimit))) : 500;

    const payload = buildTwitterStreamPayload(store, {
      account,
      category,
      day,
      month,
      query,
      mediaOnly,
      filter,
      sort,
      offset,
      limit,
    });
    return NextResponse.json(payload, {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '读取推特信息流失败' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const authErr = verifyWriteRequest(req);
  if (authErr) return authErr;

  try {
    await ensureTwitterSchedulerStarted();
    const body = await readJsonObject(req);
    if (!body) {
      return NextResponse.json({ error: '请求体必须是有效的 JSON 对象' }, { status: 400 });
    }

    const action = String(body.action || '').trim();
    const viewOpts = {
      day: typeof body.day === 'string' && body.day.trim() ? body.day.trim() : undefined,
      account:
        typeof body.viewAccount === 'string' && body.viewAccount.trim()
          ? body.viewAccount.trim()
          : undefined,
      category:
        typeof body.viewCategory === 'string' && body.viewCategory.trim()
          ? body.viewCategory.trim()
          : undefined,
    };

    const viewPayload = (store: TwitterStreamStore) =>
      body.includePayload === false ? undefined : buildTwitterStreamPayload(store, viewOpts);

    if (action === 'stop_sync') {
      const syncState = requestStopTwitterSync();
      const store = await peekTwitterStreamStore();
      return NextResponse.json({
        ok: true,
        syncState,
        payload: viewPayload(store),
      });
    }

    if (action === 'sync_all') {
      const forceFresh = body.forceFresh !== false;
      const runAsync = body.async === true;
      const onlyUnsynced = body.onlyUnsynced === true;
      const onlyFailed = body.onlyFailed === true;
      const dateScope: TwitterSyncDateScope = body.dateScope === 'window' ? 'window' : 'recent';
      const category = typeof body.category === 'string' && body.category.trim() ? body.category.trim() : undefined;
      const rawMax = Number(body.maxAccounts);
      const maxAccounts = Number.isFinite(rawMax) && rawMax > 0 ? Math.min(500, Math.round(rawMax)) : undefined;

      if (getTwitterSyncState().running) {
        const store = await peekTwitterStreamStore();
        return NextResponse.json({
          ok: true,
          alreadyRunning: true,
          payload: viewPayload(store),
        });
      }

      if (runAsync) {
        void syncAllTwitterAccounts({
          forceFresh,
          scope: 'all',
          dateScope,
          onlyUnsynced,
          onlyFailed,
          category,
          maxAccounts,
        }).catch((err) => {
          console.warn('[TwitterStream] 后台同步异常:', err);
        });
        await new Promise((r) => setTimeout(r, 40));
        const store = await peekTwitterStreamStore();
        return NextResponse.json({
          ok: true,
          started: true,
          payload: viewPayload(store),
        });
      }

      const summary = await syncAllTwitterAccounts({
        forceFresh,
        scope: 'all',
        dateScope,
        onlyUnsynced,
        onlyFailed,
        category,
        maxAccounts,
      });
      const store = await peekTwitterStreamStore();
      return NextResponse.json({
        ok: true,
        summary,
        payload: viewPayload(store),
      });
    }

    if (action === 'generate_digest') {
      const store = await peekTwitterStreamStore();
      const brief = await generateTwitterDigestBrief(store, {
        day: typeof body.day === 'string' && body.day.trim() ? body.day.trim() : undefined,
        month: typeof body.month === 'string' && body.month.trim() ? body.month.trim() : undefined,
        account: typeof body.account === 'string' && body.account.trim() ? body.account.trim() : undefined,
        category: typeof body.category === 'string' && body.category.trim() ? body.category.trim() : undefined,
        query: typeof body.query === 'string' && body.query.trim() ? body.query.trim() : undefined,
        filter: parseFilterParam(body.filter),
        maxTweets: Number.isFinite(Number(body.maxTweets)) ? Number(body.maxTweets) : undefined,
        forceLocal: body.forceLocal === true,
      });
      return NextResponse.json({
        ok: true,
        brief,
      });
    }

    if (action === 'sync_account') {
      const rawHandle = String(body.handle || '').trim();
      if (!isValidTwitterHandle(rawHandle)) {
        return NextResponse.json(
          { error: '请提供有效的推特用户名（1-15位字母、数字或下划线）' },
          { status: 400 }
        );
      }
      const forceFresh = body.forceFresh !== false;
      const dateScope: TwitterSyncDateScope = body.dateScope === 'window' ? 'window' : 'recent';
      const result = await syncSingleTwitterAccount(rawHandle, {
        forceFresh,
        recordLog: true,
        scope: 'single',
        dateScope,
      });
      const store = await peekTwitterStreamStore();
      return NextResponse.json({
        ok: result.ok,
        result,
        payload: viewPayload(store),
      });
    }

    if (action === 'add_accounts') {
      const rawInput = String(body.input || body.handle || '').trim();
      const category = typeof body.category === 'string' && body.category.trim()
        ? body.category.trim().slice(0, 32)
        : '自定义关注';
      const syncNow = body.syncNow !== false;

      const parsed = parseTwitterAccountsInput(rawInput);
      if (parsed.length === 0) {
        return NextResponse.json(
          { error: '未识别到有效的推特账号。支持 @handle、handle 或 https://x.com/handle（可批量粘贴）' },
          { status: 400 }
        );
      }
      if (parsed.length > 500) {
        return NextResponse.json(
          { error: '单次最多添加 500 个推特账号' },
          { status: 400 }
        );
      }

      const nowIso = new Date().toISOString();
      const { added, skipped } = await mutateTwitterStreamStore((store) => {
        const existingKeys = new Set(store.accounts.map((a) => a.key));
        const newlyAdded: TwitterAccountConfig[] = [];
        const skippedHandles: string[] = [];

        for (const item of parsed) {
          if (existingKeys.has(item.key)) {
            skippedHandles.push(item.handle);
            continue;
          }
          existingKeys.add(item.key);
          const acc: TwitterAccountConfig = {
            key: item.key,
            handle: item.handle,
            displayName: item.displayName || item.handle,
            category,
            enabled: true,
            addedAt: nowIso,
            pendingInitialSync: syncNow || undefined,
            lastSyncStatus: 'idle',
          };
          store.accounts.push(acc);
          newlyAdded.push(acc);
        }

        return { added: newlyAdded, skipped: skippedHandles };
      });

      let syncResults: AccountSyncResult[] = [];
      let asyncSyncStarted = false;
      const shouldSync = syncNow && added.length > 0;
      const syncQueued = shouldSync && getTwitterSyncState().running;
      if (shouldSync && !syncQueued) {
        const job = syncAllTwitterAccounts({ scope: 'add', keys: added.map((account) => account.key) });
        if (added.length <= 3) {
          syncResults = (await job).results;
        } else {
          asyncSyncStarted = true;
          void job.catch((err) => console.warn('[TwitterStream] 新增账号补齐失败:', err));
        }
      }

      const store = await peekTwitterStreamStore();
      return NextResponse.json({
        ok: true,
        added: added.map((a) => a.handle),
        skipped,
        syncResults,
        asyncSyncStarted,
        syncQueued,
        payload: viewPayload(store),
      });
    }

    if (action === 'remove_account') {
      const rawHandle = String(body.handle || '').trim();
      const key = normalizeTwitterKey(rawHandle);
      if (!key) {
        return NextResponse.json({ error: '缺少要移除的账号 handle' }, { status: 400 });
      }
      const purgeTweets = body.purgeTweets !== false;

      const removed = await mutateTwitterStreamStore((store) => {
        const beforeLen = store.accounts.length;
        store.accounts = store.accounts.filter((a) => a.key !== key);
        if (purgeTweets) {
          for (const [k, tweet] of Object.entries(store.tweetsByKey)) {
            if (tweet.accountHandle === key) {
              delete store.tweetsByKey[k];
            }
          }
        }
        return store.accounts.length < beforeLen;
      });

      if (!removed) {
        return NextResponse.json({ error: `未找到账号 @${rawHandle}` }, { status: 404 });
      }
      const store = await peekTwitterStreamStore();
      return NextResponse.json({
        ok: true,
        removed: key,
        payload: viewPayload(store),
      });
    }

    if (action === 'toggle_account') {
      const rawHandle = String(body.handle || '').trim();
      const key = normalizeTwitterKey(rawHandle);
      if (!key || typeof body.enabled !== 'boolean') {
        return NextResponse.json({ error: '需要提供 handle 和布尔值 enabled' }, { status: 400 });
      }

      const updated = await mutateTwitterStreamStore((store) => {
        const acc = store.accounts.find((a) => a.key === key);
        if (!acc) return false;
        acc.enabled = body.enabled as boolean;
        return true;
      });

      if (!updated) {
        return NextResponse.json({ error: `未找到账号 @${rawHandle}` }, { status: 404 });
      }
      const store = await peekTwitterStreamStore();
      return NextResponse.json({
        ok: true,
        payload: viewPayload(store),
      });
    }

    if (action === 'update_schedule') {
      const enabled = typeof body.enabled === 'boolean' ? body.enabled : undefined;
      const intervalMinutes =
        body.intervalMinutes !== undefined ? Number(body.intervalMinutes) : undefined;
      if (intervalMinutes !== undefined && !isValidTwitterInterval(intervalMinutes)) {
        return NextResponse.json(
          { error: '自动同步周期仅支持 60 / 120 / 240 / 360 / 720 / 1440 分钟' },
          { status: 400 }
        );
      }
      if (enabled === undefined && intervalMinutes === undefined) {
        return NextResponse.json(
          { error: '请至少提供 enabled 或 intervalMinutes' },
          { status: 400 }
        );
      }
      await updateTwitterSchedule({ enabled, intervalMinutes });
      const store = await peekTwitterStreamStore();
      return NextResponse.json({
        ok: true,
        payload: viewPayload(store),
      });
    }

    if (action === 'reset_defaults') {
      const defaults = buildDefaultTwitterAccountConfigs();
      const restoredCount = await mutateTwitterStreamStore((store) => {
        const existing = new Set(store.accounts.map((a) => a.key));
        let addedCount = 0;
        for (const seed of defaults) {
          if (!existing.has(seed.key)) {
            store.accounts.push(seed);
            addedCount += 1;
          }
        }
        return addedCount;
      });
      const store = await peekTwitterStreamStore();
      return NextResponse.json({
        ok: true,
        restoredCount,
        payload: viewPayload(store),
      });
    }

    return NextResponse.json({ error: `不支持的动作: ${action}` }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '推特信息流操作失败' },
      { status: 500 }
    );
  }
}
