import {
  type BridgedEmbodiedItem,
  DigestChannelId,
  HubBotSummary,
  HubTodayPayload,
  RssScope,
  UnifiedSourceItem,
} from './types';
import {
  CHANNEL_ORDER,
  CHANNELS_META,
  DEFAULT_RSS_SOURCES,
  GHTREND_SOURCES,
  NEWS_SOURCES,
  PROJECT_LIBRARY_SOURCES,
  buildAllUnifiedSources,
  getRssDirectoryKey,
  sanitizePublicRssError,
} from './data/sources-catalog';
import { extractExtraLinksFromAcademicText } from './academic-feeds';
import {
  FRONTIER_AI_SOURCE_RE,
  inferAcademicTierAndTag,
  inferEmbodiedNodeIds,
  isGenuineSurveyTitle,
} from '@/lib/academic-taxonomy';
import { isFrontierAiFirstHandMatch, scoreEmbodiedSpotlight } from './embodied-match';
import { isRetiredXRssSource } from './rss-x-retirement';
import { isRoboticsProject } from './project-catalog';
import { distinctRssEntries, isLegacyOpenAlexDate, rssArticleKey } from './rss-entries';
import {
  beijingClockHM,
  beijingDay,
  inferTechDomain,
  isEmbodiedMatch,
  parseLooseDate,
  shiftDay,
} from './html-xml';
import {
  readForDisplay,
  defaultHubGlobal,
  defaultRssStore,
  defaultNewsStore,
  defaultGhTrendStore,
  defaultStarsStore,
  getChannelLastError,
  getDigestStoresRevisionSignature,
  getGhTrendStore,
  getHubGlobal,
  getNewsStore,
  getRssStore,
  getStarsStore,
  peekGhTrendStore,
  peekNewsStore,
  peekRssStore,
  peekStarsStore,
  readStarsSnapshot,
  hasOwn,
  isChannelRunning,
  isCollectionDay,
  isValidDay,
  mutateHubGlobal,
  setChannelRunning,
  setGlobalSchedule,
  sortDatesDesc,
  type GhTrendChannelStore,
  type NewsChannelStore,
  type RssChannelStore,
  type StarsChannelStore,
} from './store';
import {
  addCustomRssSource,
  buildRssMarkdown,
  deleteRssSource,
  getRssChannelView,
  isGeneralAiVenueText,
  recentRssEntries,
  runRssCollection,
  saveRssEntryFullText,
  toggleRssSource,
  updateRssSource,
} from './collectors/rss';
import {
  buildNewsMarkdown,
  getNewsChannelView,
  newsPublicationDate,
  runNewsCollection,
  toggleNewsSource,
} from './collectors/news';
import {
  buildGhTrendMarkdown,
  getGhTrendChannelView,
  runGhTrendCollection,
} from './collectors/ghtrend';
import {
  addProjectLibraryRepo,
  buildStarsMarkdown,
  getStarsChannelView,
  removeProjectLibraryRepo,
  runStarsCollection,
} from './collectors/stars';
import { getExposedDataDir } from '@/lib/data-paths';
import { withSchedulerLock } from '@/lib/scheduler-lock';
import { isSupabaseAvailable, isSupabaseConfigured } from '@/lib/supabase';
import {
  syncCuratedItemToSupabase,
  syncSourcesToSupabase,
} from './supabase-sync';
import type { AcademicTier, CuratedItem, MatrixLayer, SourcePlatform } from '@/lib/types';

/* ============================================================================
 * Channel Operations Dispatcher
 * ============================================================================ */

export function getChannelActivity(channel: DigestChannelId, includePrivateRssDetails = false) {
  const running = isChannelRunning(channel);
  const problem = running ? '' : getChannelLastError(channel);
  return {
    running,
    problem:
      problem && channel === 'rss' && !includePrivateRssDetails
        ? sanitizePublicRssError(problem)
        : problem,
  };
}

export async function getChannelState(
  channel: DigestChannelId,
  requestedDay?: string | null,
  rssScope?: RssScope,
  includePrivateRssDetails = false
) {
  ensureSchedulerStarted();
  const safeDay = isValidDay(requestedDay) ? requestedDay : null;
  const meta = CHANNELS_META[channel];
  const activity = getChannelActivity(channel, includePrivateRssDetails);

  let payload;
  switch (channel) {
    case 'rss':
      payload = await getRssChannelView(safeDay, rssScope, includePrivateRssDetails);
      break;
    case 'news':
      payload = await getNewsChannelView(safeDay);
      break;
    case 'ghtrend':
      payload = await getGhTrendChannelView(safeDay);
      break;
    case 'stars':
      payload = await getStarsChannelView(safeDay);
      break;
  }

  return {
    channel,
    meta,
    ...activity,
    ...payload,
  };
}

export async function triggerChannelCollection(
  channel: DigestChannelId,
  options: { manual?: boolean; targetDay?: string; sourceIds?: number[] } = {}
): Promise<unknown> {
  if (options.targetDay !== undefined && !isCollectionDay(options.targetDay)) {
    throw new Error('采集日期不能晚于北京时间今天，且必须为 YYYY-MM-DD');
  }
  if (isChannelRunning(channel)) {
    throw new Error(`${CHANNELS_META[channel].name} 正在采集中，请稍候`);
  }

  setChannelRunning(channel, true);
  try {
    let outcome: unknown;
    switch (channel) {
      case 'rss':
        outcome = await runRssCollection({ manual: options.manual ?? true, targetDay: options.targetDay, sourceIds: options.sourceIds });
        break;
      case 'news':
        outcome = await runNewsCollection({ targetDay: options.targetDay, automatic: !options.manual });
        break;
      case 'ghtrend':
        outcome = await runGhTrendCollection({ targetDay: options.targetDay, trigger: options.manual ? 'manual' : 'schedule' });
        break;
      case 'stars':
        outcome = await runStarsCollection({ targetDay: options.targetDay });
        break;
    }

    // Progressive Supabase Dual-Mode: sync embodied highlights if Supabase is configured
    if (isSupabaseAvailable()) {
      const embodied = await getBridgedEmbodiedCuratedItems();
      await Promise.all(
        embodied
          .filter(item => item.source_id !== 'dh-stars-stars')
          .slice(0, 18)
          .map((item) =>
            syncCuratedItemToSupabase(item, {
              persistLocalCustom: false,
            })
          )
      ).catch(() => {});
    }

    setChannelRunning(channel, false, '');
    return outcome;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    setChannelRunning(channel, false, msg);
    throw err;
  }
}

const MAX_EXPORT_PICKS = 500;

function sanitizePickedStrings(pickedKeys?: string[]): string[] | undefined {
  if (!pickedKeys) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of pickedKeys) {
    const clean = String(raw ?? '').trim();
    if (!clean || clean.length > 200 || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= MAX_EXPORT_PICKS) break;
  }
  return out;
}

function sanitizePickedNonNegIndices(pickedKeys?: string[]): number[] | undefined {
  if (!pickedKeys) return undefined;
  const seen = new Set<number>();
  const out: number[] = [];
  for (const raw of pickedKeys) {
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 0 || seen.has(n)) continue;
    seen.add(n);
    out.push(n);
    if (out.length >= MAX_EXPORT_PICKS) break;
  }
  return out;
}

function pickValidEdition<V>(
  map: Record<string, V>,
  validDay: string | null,
  fallbackDay: string
): V | undefined {
  if (validDay) {
    return hasOwn(map, validDay) ? map[validDay] : undefined;
  }
  const latest = sortDatesDesc(Object.keys(map))[0] || fallbackDay;
  return hasOwn(map, latest) ? map[latest] : undefined;
}

export async function exportChannelMarkdown(
  channel: DigestChannelId,
  day?: string | null,
  pickedKeys?: string[]
): Promise<{ filename: string; markdown: string }> {
  const validDay = isValidDay(day) ? day : null;
  const targetDay = validDay || beijingDay();
  const cleanPickedStrings = sanitizePickedStrings(pickedKeys);

  switch (channel) {
    case 'rss': {
      const store = await getRssStore();
      const d = validDay || sortDatesDesc(Object.keys(store.editions))[0] || targetDay;
      const entries = hasOwn(store.editions, d) ? store.editions[d] || [] : [];
      const indices = sanitizePickedNonNegIndices(cleanPickedStrings);
      return {
        filename: `rss-digest-${d}.md`,
        markdown: buildRssMarkdown(d, indices ? entries : distinctRssEntries(entries), store.sources, indices),
      };
    }
    case 'news': {
      const store = await getNewsStore();
      const edition = pickValidEdition(store.editions, validDay, targetDay);
      if (!edition) return { filename: `news-digest-${targetDay}.md`, markdown: `# 科技新闻与媒体日报 · ${targetDay}\n\n暂无本期记录。\n` };
      return {
        filename: `news-digest-${edition.day}.md`,
        markdown: buildNewsMarkdown(edition, cleanPickedStrings),
      };
    }
    case 'ghtrend': {
      const store = await getGhTrendStore();
      const report = pickValidEdition(store.reports, validDay, targetDay);
      if (!report) return { filename: `ghtrend-digest-${targetDay}.md`, markdown: `# GitHub 趋势双榜日报 · ${targetDay}\n\n暂无本期记录。\n` };
      return {
        filename: `ghtrend-digest-${report.date}.md`,
        markdown: buildGhTrendMarkdown(report, cleanPickedStrings),
      };
    }
    case 'stars': {
      const store = await getStarsStore();
      const report = readStarsSnapshot(store);
      if (!report) return { filename: 'stars-latest.md', markdown: '# 开源项目最新更新\n\n还没有仓库更新记录。\n' };
      return {
        filename: 'stars-latest.md',
        markdown: buildStarsMarkdown(report, cleanPickedStrings),
      };
    }
  }
}

export async function exportRssEntries(day: string, scope: RssScope, entryIds: number[]) {
  const store = await getRssStore();
  const entries = scope === 'recent' ? recentRssEntries(store.editions, day) : store.editions[day] || [];
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const selected = [...new Set(entryIds)].flatMap((id) => {
    const entry = byId.get(id);
    return entry ? [entry] : [];
  });
  return {
    filename: scope === 'recent' ? `rss-recent-${day}.md` : `rss-digest-${day}.md`,
    markdown: buildRssMarkdown(day, selected, store.sources, undefined, scope),
  };
}

export async function handleChannelAction(
  channel: DigestChannelId,
  body: Record<string, unknown>
): Promise<unknown> {
  if (body.day !== undefined && body.day !== null && body.day !== '' && !isValidDay(body.day)) {
    throw new Error('day 参数必须是合法的 YYYY-MM-DD 日期');
  }
  const targetDay = isValidDay(body.day) ? body.day : undefined;
  const action = String(body.action || '');
  switch (action) {
    case 'collect': {
      const { sourceIds } = body;
      if (sourceIds !== undefined && (channel !== 'rss' || !Array.isArray(sourceIds) || !sourceIds.length ||
        sourceIds.some((id) => !Number.isSafeInteger(id) || id < 1))) {
        throw new Error('按信源检查仅支持 RSS，sourceIds 必须为非空的正整数列表');
      }
      return triggerChannelCollection(channel, {
        manual: true,
        targetDay,
        sourceIds,
      });
    }
    case 'toggle_source': {
      const sourceId = String(body.sourceId || '');
      const enabled = Boolean(body.enabled);
      if (channel === 'rss') await toggleRssSource(Number(sourceId), enabled);
      else if (channel === 'news') await toggleNewsSource(sourceId, enabled);
      else throw new Error(`${CHANNELS_META[channel].name} 不支持单独暂停数据源`);
      return { ok: true };
    }
    case 'add_source': {
      if (channel !== 'rss') throw new Error('仅 RSS 频道支持添加自定义订阅');
      const created = await addCustomRssSource({
        kind: body.kind === 'file' ? 'file' : 'url',
        location: String(body.location || ''),
        name: typeof body.name === 'string' ? body.name : undefined,
        category: body.category as never,
      });
      if (isSupabaseConfigured) {
        const rss = await getRssStore();
        syncSourcesToSupabase(buildAllUnifiedSources({ rssSources: rss.sources })).catch(() => {});
      }
      return { created };
    }
    case 'delete_source': {
      if (channel !== 'rss') throw new Error('仅 RSS 频道支持移除自定义订阅');
      await deleteRssSource(Number(body.sourceId));
      return { ok: true };
    }
    case 'update_source': {
      if (channel !== 'rss') throw new Error('仅 RSS 频道支持编辑订阅源');
      const sourceId = Number(body.sourceId);
      if (!Number.isSafeInteger(sourceId) || sourceId < 1) {
        throw new Error('无效的订阅源 ID');
      }
      const updated = await updateRssSource({
        sourceId,
        location: typeof body.location === 'string' ? body.location : undefined,
        name: typeof body.name === 'string' ? body.name : undefined,
        category: body.category as never,
        limited: typeof body.limited === 'boolean' ? body.limited : undefined,
        resetToDefault: body.resetToDefault === true,
      });
      return { updated };
    }
    case 'save_entry_body': {
      if (channel !== 'rss') throw new Error('仅 RSS 频道支持保存站内文章全文');
      const entryId = Number(body.entryId);
      if (!Number.isSafeInteger(entryId) || entryId < 1) {
        throw new Error('无效的文章条目 ID');
      }
      const format =
        body.format === 'html' || body.format === 'markdown' || body.format === 'plain'
          ? body.format
          : 'html';
      const entryDay = isValidDay(body.entryDay) ? body.entryDay : targetDay;
      const entry = await saveRssEntryFullText({
        day: entryDay,
        entryId,
        content: String(body.content || ''),
        format,
      });
      return { entry };
    }
    case 'add_repo': {
      if (channel !== 'stars') throw new Error('仅开源项目库频道支持添加监控仓库');
      const created = await addProjectLibraryRepo({
        repo: String(body.repo || ''),
        summary: typeof body.summary === 'string' ? body.summary : undefined,
        category: typeof body.category === 'string' ? body.category : undefined,
      });
      return { created };
    }
    case 'remove_repo': {
      if (channel !== 'stars') throw new Error('仅开源项目库频道支持移除监控仓库');
      const res = await removeProjectLibraryRepo(String(body.repo || ''));
      return { ok: true, ...res };
    }
    default:
      throw new Error(`未知操作: ${action}`);
  }
}

/* ============================================================================
 * Cross-Channel Embodied AI Spotlight Bridge (Feeds 01 前沿情报 + Today Hub)
 * ============================================================================ */

export interface PreloadedChannelStores {
  rss?: RssChannelStore;
  news?: NewsChannelStore;
  ghtrend?: GhTrendChannelStore;
  stars?: StarsChannelStore;
}

const TIER_RANK: Record<AcademicTier, number> = {
  survey: 60,
  top_journal: 55,
  top_conf: 50,
  tactile_dexterous: 45,
  dataset_benchmark: 45,
  lab_blog: 40,
  open_code: 25,
  frontier_ai: 20,
};

function canonicalHighlightKey(rawUrl: string): string {
  return rssArticleKey(rawUrl) || rawUrl.trim();
}

function headlineDedupeKey(title: string): string {
  const stripped = (title || '')
    .replace(/^【[^】]{1,20}】\s*/, '')
    .replace(/[^\u4e00-\u9fa5a-z0-9]/gi, '')
    .toLowerCase();
  return stripped.length >= 12 ? stripped : '';
}

function inferBridgedPlatformAndLayer(
  channel: DigestChannelId,
  url: string,
  sourceName: string,
  domain: CuratedItem['tech_domain'],
  academicTier?: AcademicTier
): { platform: SourcePlatform; layerType: MatrixLayer } {
  const lowUrl = url.toLowerCase();
  const lowSrc = sourceName.toLowerCase();

  let platform: SourcePlatform = 'Official_Site';
  if (channel === 'ghtrend' || channel === 'stars' || lowUrl.includes('github.com')) {
    platform = 'GitHub';
  } else if (
    lowUrl.includes('arxiv.org') ||
    lowUrl.includes('alphaxiv.org') ||
    lowUrl.includes('huggingface.co/papers')
  ) {
    platform = 'arXiv';
  } else if (
    lowUrl.includes('mp.weixin.qq.com') ||
    /机器人大讲堂|具身元点|工业机器人|机器人robot|强少来了|阿真/.test(lowSrc)
  ) {
    platform = 'WeChat_MP';
  } else if (
    lowUrl.includes('youtube.com') ||
    lowUrl.includes('youtu.be') ||
    lowUrl.includes('bilibili.com') ||
    /视频|咖啡馆|玄离/.test(lowSrc)
  ) {
    platform = 'Video_Channel';
  } else if (
    lowUrl.includes('ycombinator') ||
    lowUrl.includes('indiehackers') ||
    lowUrl.includes('eleduck')
  ) {
    platform = 'Community';
  }

  let layerType: MatrixLayer = 'academic_open';
  const isOemRepo = /unitreerobotics|agibottech|galaxea-ai/.test(lowUrl);
  const isAcademicAuthority =
    academicTier === 'top_journal' ||
    academicTier === 'top_conf' ||
    academicTier === 'survey' ||
    academicTier === 'lab_blog' ||
    academicTier === 'tactile_dexterous' ||
    academicTier === 'dataset_benchmark' ||
    platform === 'arXiv' ||
    /openalex\.org|doi\.org|science\.org|nature\.com|ieeexplore\.ieee\.org/.test(lowUrl);

  if (isOemRepo) {
    layerType = 'industry_oem';
  } else if (isAcademicAuthority) {
    layerType = 'academic_open';
  } else if (
    /therobotreport|techcrunch|roboticsandautomationnews/.test(`${lowUrl} ${lowSrc}`) ||
    domain === '产业与商业化'
  ) {
    layerType = 'industry_oem';
  } else if (
    platform === 'WeChat_MP' ||
    platform === 'Video_Channel' ||
    platform === 'Community' ||
    /访谈|播客|周刊/.test(lowSrc)
  ) {
    layerType = 'social_geek';
  }

  return { platform, layerType };
}

export async function collectEmbodiedHighlights(
  dayOrStores?: string | null | PreloadedChannelStores,
  preloadedStores?: PreloadedChannelStores
): Promise<BridgedEmbodiedItem[]> {
  let requestedDay: string | null = null;
  let stores: PreloadedChannelStores | undefined = preloadedStores;
  if (dayOrStores && typeof dayOrStores === 'object') {
    stores = dayOrStores;
  } else if (isValidDay(dayOrStores)) {
    requestedDay = dayOrStores;
  }

  const isRollingCurated = requestedDay === null;
  const out: BridgedEmbodiedItem[] = [];
  const byCanonicalKey = new Map<string, BridgedEmbodiedItem>();
  const seenHeadlines = new Set<string>();

  const pushOrMerge = (candidate: BridgedEmbodiedItem) => {
    const cKey = canonicalHighlightKey(candidate.url);
    const existing = byCanonicalKey.get(cKey);
    if (existing) {
      if (candidate.extraLinks) {
        existing.extraLinks = {
          ...candidate.extraLinks,
          ...existing.extraLinks,
        };
      }
      const prevRank = existing.academicTier ? TIER_RANK[existing.academicTier] || 0 : 0;
      const nextRank = candidate.academicTier ? TIER_RANK[candidate.academicTier] || 0 : 0;
      if (nextRank > prevRank) {
        existing.academicTier = candidate.academicTier;
        if (candidate.venueTag) existing.venueTag = candidate.venueTag;
      } else if (!existing.venueTag && candidate.venueTag) {
        existing.venueTag = candidate.venueTag;
      }
      if (candidate.isSurvey) existing.isSurvey = true;
      if ((candidate.summary?.length || 0) > (existing.summary?.length || 0) + 60) {
        existing.summary = candidate.summary;
      }
      return;
    }

    const hKey = !cKey.startsWith('arxiv:') ? headlineDedupeKey(candidate.title) : '';
    if (hKey && seenHeadlines.has(hKey)) return;
    if (hKey) seenHeadlines.add(hKey);

    byCanonicalKey.set(cKey, candidate);
    out.push(candidate);
  };

  const [rss, news, ghtrend, stars] = await Promise.all([
    stores?.rss ? Promise.resolve(stores.rss) : readForDisplay(peekRssStore, defaultRssStore),
    stores?.news ? Promise.resolve(stores.news) : readForDisplay(peekNewsStore, defaultNewsStore),
    stores?.ghtrend ? Promise.resolve(stores.ghtrend) : readForDisplay(peekGhTrendStore, defaultGhTrendStore),
    stores?.stars ? Promise.resolve(stores.stars) : readForDisplay(peekStarsStore, defaultStarsStore),
  ]);

  const resolveSingleDay = <V>(map: Record<string, V>, isNonEmpty?: (v: V) => boolean): string | undefined => {
    if (requestedDay && hasOwn(map, requestedDay)) {
      const candidate = map[requestedDay];
      if (!isNonEmpty || isNonEmpty(candidate)) {
        return requestedDay;
      }
    }
    return sortDatesDesc(Object.keys(map))[0];
  };

  const allKnownDays = sortDatesDesc([
    beijingDay(),
    ...Object.keys(rss.editions),
    ...Object.keys(news.editions),
    ...Object.keys(ghtrend.reports),
  ]);
  const anchorDay = allKnownDays[0] || beijingDay();
  const cutoff90d = shiftDay(anchorDay, -89);
  const cutoff30d = shiftDay(anchorDay, -29);
  const cutoff7d = shiftDay(anchorDay, -6);
  const cutoff3d = shiftDay(anchorDay, -2);

  // 1. RSS Channel (90d surveys / 30d journals, conferences, labs, releases & core podcasts / 7d industry RSS)
  const rssDays = isRollingCurated
    ? sortDatesDesc(Object.keys(rss.editions)).filter((d) => d >= cutoff90d)
    : [resolveSingleDay(rss.editions, (arr) => Array.isArray(arr) && arr.length > 0)].filter(
        (d): d is string => Boolean(d)
      );

  const rssSourceMetaById = new Map<number, string>();
  const rssUrlById = new Map<number, string>();
  const rssDirectoryKeyById = new Map<number, string>();
  const retiredRssIds = new Set<number>();
  for (const def of DEFAULT_RSS_SOURCES) {
    rssSourceMetaById.set(def.id, `${def.name} ${def.location}`);
    rssUrlById.set(def.id, def.location);
  }
  for (const src of rss.sources || []) {
    if (isRetiredXRssSource(src)) {
      retiredRssIds.add(src.id);
      continue;
    }
    rssSourceMetaById.set(src.id, `${src.name} ${src.location}`);
    rssUrlById.set(src.id, src.location);
    rssDirectoryKeyById.set(src.id, getRssDirectoryKey(src));
  }

  const frontierAiCountBySource = new Map<number, number>();

  for (const rssDay of rssDays) {
    if (!hasOwn(rss.editions, rssDay)) continue;
    for (const entry of rss.editions[rssDay] || []) {
      if (retiredRssIds.has(entry.source_id)) continue;
      const isAcademicCat =
        entry.category === '顶刊' ||
        entry.category === '顶会' ||
        entry.category === '综述' ||
        entry.category === '实验室' ||
        entry.category === '灵巧触觉' ||
        entry.category === '数据集' ||
        entry.category === '开源工程' ||
        entry.category === '论文';
      const isLongRetentionSource =
        isAcademicCat || [16, 17, 26, 28].includes(entry.source_id);

      const sourceMetaStr = rssSourceMetaById.get(entry.source_id) || '';
      const fullSourceMeta = `${entry.source} ${sourceMetaStr} ${entry.url}`;
      const requiresStrictFilter =
        isGeneralAiVenueText(fullSourceMeta) ||
        /berkele|deepmind|ti:dataset|数据集与\s*benchmark/i.test(fullSourceMeta);

      // Drop PRM / non-survey false hits from arXiv keyword survey streams
      if (
        entry.category === '综述' &&
        entry.url.includes('arxiv.org') &&
        !isGenuineSurveyTitle(entry.title)
      ) {
        continue;
      }

      let matchedEmbodied = false;
      if (isRollingCurated && entry.category === '实验室') {
        matchedEmbodied = requiresStrictFilter
          ? isEmbodiedMatch(entry.title, `${entry.summary} ${entry.body || ''}`, '')
          : entry.embodied !== false;
      } else {
        matchedEmbodied = isEmbodiedMatch(
          entry.title,
          `${entry.summary} ${entry.body || ''}`,
          requiresStrictFilter ? '' : entry.source
        );
      }

      let matchedFrontierAi = false;
      if (!matchedEmbodied && isRollingCurated && rssDay >= cutoff30d) {
        const isFirstHandFrontierSource = FRONTIER_AI_SOURCE_RE.test(fullSourceMeta);
        const usedForSource = frontierAiCountBySource.get(entry.source_id) || 0;
        if (
          isFirstHandFrontierSource &&
          usedForSource < 3 &&
          isFrontierAiFirstHandMatch(
            entry.title,
            `${entry.summary} ${entry.body}`,
            fullSourceMeta
          )
        ) {
          matchedFrontierAi = true;
          frontierAiCountBySource.set(entry.source_id, usedForSource + 1);
        }
      }

      if (!matchedEmbodied && !matchedFrontierAi) {
        continue;
      }

      if (isRollingCurated && matchedEmbodied) {
        const minDay =
          entry.category === '综述'
            ? cutoff90d
            : isLongRetentionSource
            ? cutoff30d
            : cutoff7d;
        if (rssDay < minDay) continue;
      }

      const links = extractExtraLinksFromAcademicText(
        entry.url,
        `${entry.summary} ${entry.body}`
      );
      const acad = inferAcademicTierAndTag(
        entry.source,
        entry.title,
        `${entry.summary} ${entry.body}`,
        entry.url,
        entry.category
      );

      let resolvedTier = acad.tier;
      let resolvedVenueTag = acad.venueTag;
      if (matchedFrontierAi) {
        resolvedTier = 'frontier_ai';
        if (resolvedVenueTag && !/^🧠|^📚/.test(resolvedVenueTag)) {
          resolvedVenueTag = `🧠 ${resolvedVenueTag.replace(/^[^\s]+\s*/, '')}`;
        } else if (!resolvedVenueTag) {
          resolvedVenueTag = '🧠 基座与AI一手';
        }
      } else if (matchedEmbodied && resolvedTier === 'frontier_ai') {
        resolvedTier = entry.category === '开源工程' ? 'open_code' : 'lab_blog';
        if (resolvedVenueTag) {
          resolvedVenueTag = resolvedVenueTag.replace(/^🧠/, '🏛️');
        }
      }

      const domain = matchedFrontierAi
        ? entry.category === '报告'
          ? '产业与商业化'
          : inferTechDomain(entry.title, `${entry.summary} ${entry.body}`)
        : inferTechDomain(entry.title, `${entry.summary} ${entry.body}`);
      const { platform, layerType } = inferBridgedPlatformAndLayer(
        'rss',
        entry.url,
        entry.source,
        domain,
        resolvedTier
      );

      pushOrMerge({
        id: `dh-rss-${entry.id}`,
        channel: 'rss',
        channelName: isAcademicCat ? `RSS · ${entry.category}` : 'RSS 订阅',
        sourceId: rssDirectoryKeyById.get(entry.source_id) ?? String(entry.source_id),
        sourceName: entry.source,
        title: entry.title,
        url: entry.url,
        summary: entry.summary,
        publishedAt: isLegacyOpenAlexDate(entry, rssUrlById.get(entry.source_id)) ? '' : entry.published,
        domain,
        platform,
        layerType,
        extraLinks: Object.keys(links).length > 0 ? links : undefined,
        academicTier: resolvedTier,
        venueTag: resolvedVenueTag,
        isSurvey: acad.isSurvey,
      });
    }
  }

  // 2. News Channel (7d for robotics/AI papers & dedicated robotics outlets, 3d for general tech news)
  const newsDays = isRollingCurated
    ? sortDatesDesc(Object.keys(news.editions)).filter((d) => d >= cutoff7d)
    : [resolveSingleDay(news.editions, (ed) => Boolean(ed?.items?.length))].filter(
        (d): d is string => Boolean(d)
      );

  for (const newsDay of newsDays) {
    if (!hasOwn(news.editions, newsDay)) continue;
    for (const item of news.editions[newsDay]?.items || []) {
      if (!NEWS_SOURCES.some((source) => source.id === item.source)) continue;

      const isTcRoboticsFeed =
        item.source === 'tc' && Boolean(item.source_url?.includes('/category/robotics'));
      const isLongNewsSource =
        item.section === 'papers' ||
        item.source === 'e27' ||
        item.source === 'robohub' ||
        isTcRoboticsFeed;
      if (isRollingCurated && !isLongNewsSource && newsDay < cutoff3d) {
        continue;
      }

      if (!isEmbodiedMatch(item.title, item.summary, item.source_name)) {
        continue;
      }

      const extracted = extractExtraLinksFromAcademicText(
        item.url,
        `${item.note} ${item.summary}`
      );
      for (const l of item.links || []) {
        if (!extracted.github && /github\.com\//i.test(l.url)) {
          extracted.github = l.url;
        } else if (
          !extracted.paper &&
          (/arxiv\.org\/(?:abs|pdf)\//i.test(l.url) || /pdf|论文|原文/i.test(l.label))
        ) {
          extracted.paper = l.url;
        } else if (!extracted.project && /project/i.test(l.label)) {
          extracted.project = l.url;
        }
      }
      if (item.section === 'papers' && !extracted.paper) {
        extracted.paper = item.url;
      }

      const acad = inferAcademicTierAndTag(
        item.source_name,
        item.title,
        `${item.note} ${item.summary}`,
        item.url
      );
      const domain = inferTechDomain(item.title, item.summary);
      const { platform, layerType } = inferBridgedPlatformAndLayer(
        'news',
        item.url,
        item.source_name,
        domain,
        acad.tier
      );

      pushOrMerge({
        id: `dh-news-${item.key}`,
        channel: 'news',
        channelName: acad.isSurvey
          ? '权威综述'
          : item.section === 'papers'
          ? '前沿论文'
          : '新闻快讯',
        sourceId: item.source,
        sourceName: item.source_name,
        title: item.title,
        url: item.url,
        summary: item.summary || item.note,
        publishedAt: newsPublicationDate(item)?.toISOString() || '',
        domain,
        platform,
        layerType,
        extraLinks: Object.keys(extracted).length > 0 ? extracted : undefined,
        academicTier: acad.tier,
        venueTag: acad.venueTag,
        isSurvey: acad.isSurvey,
      });
    }
  }

  // 3. GhTrend Channel (7d rolling window in curated mode)
  const ghDays = isRollingCurated
    ? sortDatesDesc(Object.keys(ghtrend.reports)).filter((d) => d >= cutoff7d)
    : [
        resolveSingleDay(
          ghtrend.reports,
          (r) => Boolean((r?.trendshift?.length || 0) + (r?.github?.length || 0) > 0)
        ),
      ].filter((d): d is string => Boolean(d));

  for (const ghDay of ghDays) {
    if (!hasOwn(ghtrend.reports, ghDay)) continue;
    const rep = ghtrend.reports[ghDay];
    for (const r of [...(rep?.trendshift || []), ...(rep?.github || [])]) {
      if (!isEmbodiedMatch(r.name, r.description)) continue;
      const domain = inferTechDomain(r.name, r.description);
      const { platform, layerType } = inferBridgedPlatformAndLayer(
        'ghtrend',
        r.url,
        r.name,
        domain,
        'open_code'
      );
      pushOrMerge({
        id: `dh-gh-${r.name}`,
        channel: 'ghtrend',
        channelName: 'GitHub 趋势',
        sourceId: r.trendshift_rank ? 'trendshift' : 'github',
        sourceName: r.trendshift_rank
          ? `Trendshift #${r.trendshift_rank}`
          : `GitHub #${r.github_rank || ''}`,
        title: r.name,
        url: r.url,
        summary: r.description || `GitHub 热门开源项目（${r.language || '多语言'}）`,
        publishedAt: `${ghDay}T09:15:00+08:00`,
        domain,
        platform,
        layerType,
        extraLinks: { github: r.url },
        academicTier: 'open_code',
      });
    }
  }

  // 4. Stars Channel: only the current update of each repo, and only when that update is inside the window
  const starsSnapshot = readStarsSnapshot(stars);
  const starProjects = new Map(stars.catalog.repos.map((repo) => [repo.fullName.toLowerCase(), repo]));
  for (const change of Object.values(starsSnapshot?.changes || {})) {
    const updatedAt = change.updatedAt || (starsSnapshot?.day ? `${starsSnapshot.day}T09:30:00+08:00` : '');
    const updatedDay = updatedAt ? beijingDay(new Date(updatedAt)) : '';
    if (!updatedDay) continue;
    if (isRollingCurated ? updatedDay < cutoff7d : updatedDay !== requestedDay) continue;
    const project = starProjects.get(change.repo.name.toLowerCase());
    const robotics = project?.category
      ? isRoboticsProject(project)
      : isEmbodiedMatch(change.repo.name, change.events.map((event) => event.title).join(' '));
    if (!robotics) continue;
    const domain = inferTechDomain(change.repo.name, '');
    const { platform, layerType } = inferBridgedPlatformAndLayer(
      'stars',
      change.repo.url,
      change.repo.name,
      domain,
      'open_code'
    );
    pushOrMerge({
      id: `dh-stars-${change.repo.id}`,
      channel: 'stars',
      channelName: '开源项目更新',
      sourceId: 'stars',
      sourceName: '开源项目库',
      title: `${change.repo.name} · ${change.events[0]?.title || '更新'}`,
      url: change.repo.url,
      summary:
        change.events
          .flatMap((e) => e.points)
          .slice(0, 2)
          .join(' · ') || '开源仓库更新',
      publishedAt: updatedAt,
      domain,
      platform,
      layerType,
      extraLinks: { github: change.repo.url },
      academicTier: 'open_code',
    });
  }

  return out;
}

const bridgedCacheGlobal = globalThis as unknown as {
  __digestBridgedCache?: { signature: string; items: CuratedItem[] };
};

export async function getBridgedEmbodiedCuratedItems(
  preloadedStores?: PreloadedChannelStores
): Promise<CuratedItem[]> {
  if (!preloadedStores) {
    // Prime store caches cleanly via zero-clone peek helpers before checking revision signature
    const [rss, news, ghtrend, stars] = await Promise.all([
      readForDisplay(peekRssStore, defaultRssStore),
      readForDisplay(peekNewsStore, defaultNewsStore),
      readForDisplay(peekGhTrendStore, defaultGhTrendStore),
      readForDisplay(peekStarsStore, defaultStarsStore),
    ]);
    const signature = `${beijingDay()}|${getDigestStoresRevisionSignature()}`;
    const hit = bridgedCacheGlobal.__digestBridgedCache;
    if (hit && hit.signature === signature) {
      return hit.items.map((x) => ({ ...x }));
    }
    const computed = await computeBridgedEmbodiedCuratedItems({
      rss,
      news,
      ghtrend,
      stars,
    });
    bridgedCacheGlobal.__digestBridgedCache = { signature, items: computed };
    return computed.map((x) => ({ ...x }));
  }

  return computeBridgedEmbodiedCuratedItems(preloadedStores);
}

async function computeBridgedEmbodiedCuratedItems(
  preloadedStores?: PreloadedChannelStores
): Promise<CuratedItem[]> {
  const highlights = await collectEmbodiedHighlights(null, preloadedStores);

  // Rank authoritative surveys, top journals, top conferences, labs, tactile & datasets above generic news mentions
  const priorityScore = (h: BridgedEmbodiedItem): number => {
    if (h.isSurvey || h.academicTier === 'survey') return 50;
    if (h.academicTier === 'top_journal') return 45;
    if (h.academicTier === 'top_conf') return 42;
    if (h.academicTier === 'tactile_dexterous' || h.academicTier === 'dataset_benchmark') return 40;
    if (h.academicTier === 'lab_blog') return 38;
    if (h.extraLinks?.github && h.extraLinks?.paper) return 35;
    if (h.extraLinks?.paper && h.academicTier !== 'frontier_ai') return 30;
    if (h.channel === 'ghtrend' || h.channel === 'stars') return 25;
    if (h.academicTier === 'frontier_ai') return 22;
    return 10;
  };

  const sorted = [...highlights].sort((a, b) => {
    const diff = priorityScore(b) - priorityScore(a);
    if (diff !== 0) return diff;
    return (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0);
  });

  return sorted.map((h) => {
    const fallbackMeta = inferBridgedPlatformAndLayer(
      h.channel,
      h.url,
      h.sourceName,
      h.domain,
      h.academicTier
    );
    const isPaperStyleTier =
      h.academicTier === 'top_journal' ||
      h.academicTier === 'top_conf' ||
      h.academicTier === 'tactile_dexterous' ||
      h.academicTier === 'dataset_benchmark';
    return {
      item_id: h.id,
      title: h.title,
      tldr_summary: h.summary || `${h.channelName} · ${h.sourceName}`,
      source_id: `dh-${h.channel}-${h.sourceId}`,
      source_name:
        h.academicTier === 'top_journal' ||
        h.academicTier === 'top_conf' ||
        h.academicTier === 'survey' ||
        h.academicTier === 'lab_blog' ||
        h.academicTier === 'tactile_dexterous' ||
        h.academicTier === 'dataset_benchmark' ||
        h.academicTier === 'frontier_ai'
          ? h.sourceName
          : `${h.sourceName} (${h.channelName})`,
      platform: h.platform || fallbackMeta.platform,
      layer_type: h.layerType || fallbackMeta.layerType,
      tech_domain: h.domain,
      content_format: h.isSurvey
        ? '综述Survey'
        : h.extraLinks?.github && !h.extraLinks?.paper
        ? 'GitHub代码'
        : h.extraLinks?.paper || isPaperStyleTier
        ? '论文+Project'
        : '深度长文',
      direct_url: h.url,
      extra_links: h.extraLinks || {},
      is_pinned: false,
      node_ids: inferEmbodiedNodeIds(h.title, h.summary),
      upvote_count:
        h.academicTier === 'top_journal' || h.academicTier === 'top_conf' || h.isSurvey
          ? 8
          : h.extraLinks?.paper || h.extraLinks?.github
          ? 4
          : 1,
      published_at: h.publishedAt,
      academic_tier:
        h.academicTier ||
        (h.extraLinks?.github ? 'open_code' : undefined),
      venue_tag: h.venueTag,
    };
  });
}

/* ============================================================================
 * Today Hub Overview
 * ============================================================================ */

const todayHubGlobal = globalThis as unknown as {
  __todayHubCache?: { sig: string; payload: HubTodayPayload };
};

export async function getTodayHubSummary(): Promise<HubTodayPayload> {
  ensureSchedulerStarted();
  const today = beijingDay();
  const [global, rss, news, ghtrend, stars] = await Promise.all([
    readForDisplay(getHubGlobal, defaultHubGlobal),
    readForDisplay(peekRssStore, defaultRssStore),
    readForDisplay(peekNewsStore, defaultNewsStore),
    readForDisplay(peekGhTrendStore, defaultGhTrendStore),
    readForDisplay(peekStarsStore, defaultStarsStore),
  ]);
  const activitySig = CHANNEL_ORDER.map((ch) => {
    const act = getChannelActivity(ch);
    return `${ch}:${act.running ? 1 : 0}:${act.problem}`;
  }).join('|');
  const cacheSig = `${today}|${getDigestStoresRevisionSignature()}|${activitySig}|${global.paused ? 1 : 0}|${global.schedule}|${getExposedDataDir()}|${isSupabaseConfigured ? 1 : 0}`;
  const hit = todayHubGlobal.__todayHubCache;
  if (hit && hit.sig === cacheSig) {
    return { ...hit.payload, nowTime: beijingClockHM() };
  }
  const rawHighlights = await collectEmbodiedHighlights(today, {
    rss,
    news,
    ghtrend,
    stars,
  });
  const scoredHighlights = rawHighlights.map((item) => ({
    item,
    score: scoreEmbodiedSpotlight(item.title, item.summary, `${item.channelName} ${item.sourceName}`),
  }));
  const coreRssCount = scoredHighlights.filter(
    (entry) => entry.item.channel === 'rss' && entry.score >= 30
  ).length;
  const embodiedHighlights = scoredHighlights
    .filter((entry) => entry.item.channel !== 'rss' || coreRssCount < 8 || entry.score >= 30)
    .sort((a, b) =>
      b.score !== a.score
        ? b.score - a.score
        : (Date.parse(b.item.publishedAt) || 0) - (Date.parse(a.item.publishedAt) || 0)
    )
    .map((entry) => entry.item);

  const bots: HubBotSummary[] = [];

  // RSS
  {
    const latestDay = sortDatesDesc(Object.keys(rss.editions))[0] || '';
    const hasTodayEdition = hasOwn(rss.editions, today);
    const todayEntries = hasTodayEdition ? distinctRssEntries(rss.editions[today] || []) : [];
    const archiveEntries = !hasTodayEdition && latestDay && hasOwn(rss.editions, latestDay)
      ? distinctRssEntries(rss.editions[latestDay] || [])
      : [];
    const active = rss.sources.filter((s) => s.enabled);
    const failed = active.filter((s) => s.status === 'error').length;
    const cats = [...new Set(todayEntries.map((e) => e.category))];
    const todayRuns = rss.runs.filter((run) => run.day === today);
    const fullCheckSucceeded = todayRuns.some((run) => !run.sourceIds && (run.succeeded ?? (run.failed === 0 ? 1 : 0)) > 0);
    const rssCheckedToday = fullCheckSucceeded || (todayEntries.length > 0 && !todayRuns.some((run) => run.sourceIds));
    const rssPartial = Boolean(rssCheckedToday && failed > 0);
    const countRssEmbodied = (list: typeof todayEntries) =>
      list.filter((e) => isEmbodiedMatch(e.title, `${e.summary} ${e.body || ''}`, e.source)).length;
    bots.push({
      key: 'rss',
      name: CHANNELS_META.rss.name,
      shortName: CHANNELS_META.rss.shortName,
      about: CHANNELS_META.rss.about,
      busy: isChannelRunning('rss'),
      paused: global.paused,
      ready: Boolean(rssCheckedToday && failed === 0),
      partial: rssPartial,
      todayDay: today,
      latestDay,
      error:
        getChannelActivity('rss').problem ||
        (rssPartial
          ? `今日部分完成：${failed} 路订阅源采集异常`
          : rssCheckedToday
          ? ''
          : latestDay
          ? `最近一期 ${latestDay}`
          : '今天尚未检查'),
      sections: cats,
      itemCount: todayEntries.length,
      embodiedCount: countRssEmbodied(todayEntries),
      ...(hasTodayEdition
        ? {}
        : {
            archiveItemCount: archiveEntries.length,
            archiveEmbodiedCount: countRssEmbodied(archiveEntries),
          }),
      sourceTotal: rss.sources.length,
      sourceOk: active.filter((s) => s.status === 'ok' || s.status === 'baseline').length,
      sourceFailed: failed,
    });
  }

  // News
  {
    const latestDay = sortDatesDesc(Object.keys(news.editions))[0] || '';
    const todayEd = hasOwn(news.editions, today) ? news.editions[today] : undefined;
    const archiveEd = !todayEd && latestDay && hasOwn(news.editions, latestDay) ? news.editions[latestDay] : undefined;
    const ed = todayEd || archiveEd;
    const newsPaused = new Set(news.paused || []);
    const activeNewsSrcs = ed ? ed.sources.filter((s) => !newsPaused.has(s.id)) : [];
    const okCount = activeNewsSrcs.filter((s) => s.state === 'ok' || s.state === 'empty').length;
    const errCount = activeNewsSrcs.filter((s) => ['unavailable', 'retained', 'limited'].includes(s.state)).length;
    const todayActiveSrcs = todayEd ? todayEd.sources.filter((s) => !newsPaused.has(s.id)) : [];
    const todayOkCount = todayActiveSrcs.filter((s) => s.state === 'ok' || s.state === 'empty').length;
    const todayErrCount = todayActiveSrcs.filter((s) => ['unavailable', 'retained', 'limited'].includes(s.state)).length;
    const newsPartial = Boolean(todayEd && todayOkCount > 0 && todayErrCount > 0);
    const countNewsEmbodied = (edition: typeof todayEd) =>
      edition?.items.filter(
        (it) =>
          NEWS_SOURCES.some((source) => source.id === it.source) &&
          isEmbodiedMatch(it.title, it.summary, it.source_name)
      ).length ?? 0;
    bots.push({
      key: 'news',
      name: CHANNELS_META.news.name,
      shortName: CHANNELS_META.news.shortName,
      about: CHANNELS_META.news.about,
      busy: isChannelRunning('news'),
      paused: global.paused,
      ready: Boolean(todayEd && todayErrCount === 0 && (todayOkCount > 0 || todayActiveSrcs.length === 0)),
      partial: newsPartial,
      todayDay: today,
      latestDay,
      error:
        getChannelLastError('news') ||
        (newsPartial
          ? `今日部分完成：${todayErrCount} 路新闻源采集异常`
          : todayEd
          ? ''
          : '今天尚未采集'),
      sections: todayEd
        ? (
            [
              ['tech', '科技要闻'],
              ['report', '报告'],
              ['video', '视频'],
              ['podcast', '播客'],
              ['papers', '论文'],
              ['hot', '热榜'],
            ] as const
          )
            .filter(([key]) => todayEd.items.some((it) => it.section === key))
            .map(([, label]) => label)
        : [],
      itemCount: todayEd?.items.length ?? 0,
      embodiedCount: countNewsEmbodied(todayEd),
      ...(todayEd
        ? {}
        : {
            archiveItemCount: archiveEd?.items.length ?? 0,
            archiveEmbodiedCount: countNewsEmbodied(archiveEd),
          }),
      sourceTotal: NEWS_SOURCES.length,
      sourceOk: okCount,
      sourceFailed: errCount,
    });
  }

  // GhTrend
  {
    const latestDay = sortDatesDesc(Object.keys(ghtrend.reports))[0] || '';
    const todayRep = hasOwn(ghtrend.reports, today) ? ghtrend.reports[today] : undefined;
    const archiveRep = !todayRep && latestDay && hasOwn(ghtrend.reports, latestDay) ? ghtrend.reports[latestDay] : undefined;
    const todayFailedAttempt = !todayRep
      ? [...(ghtrend.attempts || [])]
          .reverse()
          .find((a) => a.date === today && a.status === 'error') || null
      : null;
    const rep = todayRep || archiveRep;
    const todayGhOk = todayRep
      ? (todayRep.sources?.trendshift?.status === 'ok' ? 1 : 0) +
        (todayRep.sources?.github?.status === 'ok' ? 1 : 0)
      : 0;
    const todayGhErr = todayRep
      ? (todayRep.sources?.trendshift?.status === 'error' ? 1 : 0) +
        (todayRep.sources?.github?.status === 'error' ? 1 : 0)
      : 0;
    const ghPartial = Boolean(todayRep && todayGhOk > 0 && todayGhErr > 0);
    const summarizeGh = (r: typeof todayRep) => {
      const m = new Map<string, boolean>();
      for (const repo of [...(r?.trendshift || []), ...(r?.github || [])]) {
        const key = repo.name.toLowerCase();
        m.set(key, Boolean(isEmbodiedMatch(repo.name, repo.description) || m.get(key)));
      }
      return { total: m.size, embodied: [...m.values()].filter(Boolean).length };
    };
    const todayGhStats = summarizeGh(todayRep);
    const archiveGhStats = summarizeGh(archiveRep);
    bots.push({
      key: 'ghtrend',
      name: CHANNELS_META.ghtrend.name,
      shortName: CHANNELS_META.ghtrend.shortName,
      about: CHANNELS_META.ghtrend.about,
      busy: isChannelRunning('ghtrend'),
      paused: global.paused,
      ready: Boolean(todayRep && todayGhOk > 0 && todayGhErr === 0),
      partial: ghPartial,
      todayDay: today,
      latestDay,
      error:
        getChannelLastError('ghtrend') ||
        (ghPartial
          ? `今日部分完成：${todayGhErr} 路榜单采集失败`
          : todayRep
          ? ''
          : todayFailedAttempt
          ? `今天采集失败：${todayFailedAttempt.error || '双榜均未能读取'}`
          : '今天尚未采集'),
      sections: todayRep
        ? ['Trendshift Today', ...(todayRep.github ? ['GitHub Trending', '双榜交集'] : [])]
        : [],
      itemCount: todayGhStats.total,
      embodiedCount: todayGhStats.embodied,
      ...(todayRep
        ? {}
        : {
            archiveItemCount: archiveGhStats.total,
            archiveEmbodiedCount: archiveGhStats.embodied,
          }),
      sourceTotal: GHTREND_SOURCES.length,
      sourceOk: rep ? (rep.sources.trendshift.status === 'ok' ? 1 : 0) + (rep.sources.github.status === 'ok' ? 1 : 0) : 0,
      sourceFailed: todayFailedAttempt
        ? GHTREND_SOURCES.length
        : rep
        ? (rep.sources.trendshift.status === 'error' ? 1 : 0) + (rep.sources.github.status === 'error' ? 1 : 0)
        : 0,
    });
  }

  // Stars
  {
    const rep = readStarsSnapshot(stars);
    const checkedToday = rep?.day === today;
    const cleanErr = stars.lastError && stars.lastError !== 'null' ? stars.lastError : '';
    const starsErr = getChannelLastError('stars') || cleanErr;
    const updates = Object.values(rep?.changes || {}).filter((change) => {
      const updatedAt = parseLooseDate(change.updatedAt);
      return updatedAt && beijingDay(updatedAt) === rep?.day;
    });
    const projects = new Map(stars.catalog.repos.map((repo) => [repo.fullName.toLowerCase(), repo]));
    const embodiedUpdatesCount = updates.filter((change) => {
      const project = projects.get(change.repo.name.toLowerCase());
      return project?.category
        ? isRoboticsProject(project)
        : isEmbodiedMatch(change.repo.name, change.events[0]?.title);
    }).length;
    bots.push({
      key: 'stars',
      name: CHANNELS_META.stars.name,
      shortName: CHANNELS_META.stars.shortName,
      about: CHANNELS_META.stars.about,
      busy: isChannelRunning('stars'),
      paused: global.paused,
      ready: Boolean(checkedToday && !starsErr),
      partial: false,
      todayDay: today,
      latestDay: rep?.day || '',
      error: starsErr || (checkedToday ? '' : rep?.day ? `最近检查 ${rep.day}` : '今天尚未检查'),
      sections: rep ? ['最新更新'] : ['瀑布流'],
      itemCount: checkedToday ? updates.length : 0,
      embodiedCount: checkedToday ? embodiedUpdatesCount : 0,
      ...(checkedToday
        ? {}
        : {
            archiveItemCount: updates.length,
            archiveEmbodiedCount: embodiedUpdatesCount,
          }),
      sourceTotal: PROJECT_LIBRARY_SOURCES.length,
      sourceOk: rep && !starsErr ? PROJECT_LIBRARY_SOURCES.length : 0,
      sourceFailed: starsErr ? PROJECT_LIBRARY_SOURCES.length : 0,
    });
  }

  // Keep canonical sidebar channel order
  bots.sort((a, b) => CHANNEL_ORDER.indexOf(a.key) - CHANNEL_ORDER.indexOf(b.key));

  const payload: HubTodayPayload = {
    day: today,
    nowTime: beijingClockHM(),
    paused: global.paused,
    schedule: global.schedule,
    supabaseConfigured: isSupabaseConfigured,
    dataDir: getExposedDataDir(),
    bots,
    embodiedHighlights,
  };
  todayHubGlobal.__todayHubCache = { sig: cacheSig, payload };
  return payload;
}

export async function setGlobalAutoPaused(paused: boolean): Promise<HubTodayPayload> {
  await mutateHubGlobal((draft) => {
    draft.paused = paused;
  });
  return getTodayHubSummary();
}

const schedGlobal = globalThis as unknown as {
  __digestSchedulerTimer?: ReturnType<typeof setInterval>;
  __digestSchedulerTicking?: boolean;
  __digestScheduledAttempt?: Record<string, string>; // "day:channel" -> "count:lastAtMs"
};

export async function setGlobalCollectionSchedule(time: string): Promise<HubTodayPayload> {
  await setGlobalSchedule(time);
  schedGlobal.__digestScheduledAttempt = {};
  return getTodayHubSummary();
}

export async function getAllUnifiedDirectorySources(includePrivateRssDetails = false): Promise<{
  sources: UnifiedSourceItem[];
  supabaseConfigured: boolean;
}> {
  const [rss, news, ghtrend, stars] = await Promise.all([
    readForDisplay(peekRssStore, defaultRssStore),
    readForDisplay(peekNewsStore, defaultNewsStore),
    readForDisplay(peekGhTrendStore, defaultGhTrendStore),
    readForDisplay(peekStarsStore, defaultStarsStore),
  ]);

  const base = buildAllUnifiedSources({
    rssSources: rss.sources,
    includePrivateRssDetails,
  });

  // Enrich live status per channel
  const newsPaused = new Set(news.paused);

  const latestNewsDay = sortDatesDesc(Object.keys(news.editions))[0] || '';
  const latestGhDay = sortDatesDesc(Object.keys(ghtrend.reports))[0] || '';
  const latestStars = readStarsSnapshot(stars);

  const latestNews = latestNewsDay && hasOwn(news.editions, latestNewsDay) ? news.editions[latestNewsDay] : undefined;
  const latestGh = latestGhDay && hasOwn(ghtrend.reports, latestGhDay) ? ghtrend.reports[latestGhDay] : undefined;
  const enriched = base.map((item) => {
    if (item.origin !== 'digesthub' || !item.channel || !item.sourceKey) return item;
    if (item.channel === 'news') {
      const run = latestNews?.sources.find((s) => s.id === item.sourceKey);
      const isPaused = newsPaused.has(item.sourceKey);
      const state = isPaused ? 'paused' : run?.state || 'waiting';
      return {
        ...item,
        enabled: !isPaused,
        healthState: state as UnifiedSourceItem['healthState'],
        healthLabel: CHANNELS_META.news.statusWords[state] || (state === 'waiting' ? '等待首次采集' : state),
        healthDetail: run?.detail || '',
        lastCount: run?.count ?? 0,
      };
    }
    if (item.channel === 'ghtrend') {
      const repSrc =
        item.sourceKey === 'trendshift' ? latestGh?.sources.trendshift : latestGh?.sources.github;
      const state = repSrc ? (repSrc.status === 'ok' ? 'ok' : 'partial') : 'waiting';
      return {
        ...item,
        healthState: state as UnifiedSourceItem['healthState'],
        healthLabel: CHANNELS_META.ghtrend.statusWords[state] || state,
        healthDetail: repSrc?.error || '',
        lastCount: repSrc?.count ?? 0,
      };
    }
    if (item.channel === 'stars') {
      const cleanErr = stars.lastError && stars.lastError !== 'null' ? stars.lastError : '';
      const runtimeErr = getChannelLastError('stars') || cleanErr;
      const todayStr = beijingDay();
      const state = item.sourceKey === 'library' ? 'ok' : runtimeErr ? 'error' : latestStars ? 'ok' : 'waiting';
      const detail = item.sourceKey === 'library'
        ? '本地项目清单'
        : runtimeErr ||
        (latestStars && latestStars.day !== todayStr
          ? `最近检查 ${latestStars.day}`
          : latestStars
          ? `最近检查 ${latestStars.day}`
          : '');
      return {
        ...item,
        healthState: state as UnifiedSourceItem['healthState'],
        healthLabel: CHANNELS_META.stars.statusWords[state] || state,
        healthDetail: detail,
      };
    }
    return item;
  });

  return {
    sources: enriched,
    supabaseConfigured: isSupabaseConfigured,
  };
}

/* ============================================================================
 * Beijing-time scheduler (60s ticker, one process at a time via data/.locks)
 * ============================================================================ */

export async function runScheduledCollectionTick(options?: {
  today?: string;
  nowHM?: string;
  nowMs?: number;
}): Promise<DigestChannelId[]> {
  if (schedGlobal.__digestSchedulerTicking) return [];
  schedGlobal.__digestSchedulerTicking = true;
  if (!schedGlobal.__digestScheduledAttempt) schedGlobal.__digestScheduledAttempt = {};
  const started: DigestChannelId[] = [];
  try {
    const hub = await readForDisplay(getHubGlobal, defaultHubGlobal);
    if (hub.paused) return [];
    const today = options?.today || beijingDay();
    const nowHM = options?.nowHM || beijingClockHM();
    const nowMs = options?.nowMs ?? Date.now();

    for (const k of Object.keys(schedGlobal.__digestScheduledAttempt)) {
      if (!k.startsWith(`${today}:`)) {
        delete schedGlobal.__digestScheduledAttempt[k];
      }
    }

    if (nowHM < hub.schedule) return [];

    const dueChannels = CHANNEL_ORDER.filter((ch) => {
      if (isChannelRunning(ch)) return false;
      const prevMeta = schedGlobal.__digestScheduledAttempt?.[`${today}:${ch}`];
      const [cntStr, lastMsStr] = (prevMeta || '0:0').split(':');
      const cnt = Number(cntStr);
      const lastMs = Number(lastMsStr);
      return cnt < 4 && !(lastMs > 0 && nowMs - lastMs < 30 * 60 * 1000);
    });

    if (dueChannels.length === 0) return [];

    const jobs: Promise<unknown>[] = [];
    try {
      const summary = await getTodayHubSummary();
      for (const ch of dueChannels) {
        const key = `${today}:${ch}`;
        const prevMeta = schedGlobal.__digestScheduledAttempt[key];
        const [cntStr] = (prevMeta || '0:0').split(':');
        const cnt = Number(cntStr);

        // Check if already collected today
        const bot = summary.bots.find((b) => b.key === ch);
        if (bot?.ready && bot.sourceFailed === 0) continue;

        schedGlobal.__digestScheduledAttempt[key] = `${cnt + 1}:${nowMs}`;
        started.push(ch);
        jobs.push(
          triggerChannelCollection(ch, { manual: false, targetDay: today }).catch((err) => {
            console.warn(`[DigestHub] 定时采集 ${ch} 失败:`, err);
          })
        );
      }
      return started;
    } finally {
      if (jobs.length > 0) {
        await Promise.allSettled(jobs);
      }
    }
  } catch {
    // background tick resilient
    return [];
  } finally {
    schedGlobal.__digestSchedulerTicking = false;
  }
}

export function ensureSchedulerStarted(): void {
  if (schedGlobal.__digestSchedulerTimer) return;
  if (!schedGlobal.__digestScheduledAttempt) schedGlobal.__digestScheduledAttempt = {};

  schedGlobal.__digestSchedulerTimer = setInterval(() => {
    void withSchedulerLock('digest', () =>
      runScheduledCollectionTick()
    ).catch((err) => console.warn('[DigestHub] 自动采集调度失败:', err));
  }, 60 * 1000);
  schedGlobal.__digestSchedulerTimer.unref?.();
}
