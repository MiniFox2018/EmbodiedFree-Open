import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  ChannelSourceStatus,
  RssEntryItem,
  RssFeedSourceConfig,
  RssRunMeta,
  RssScope,
} from '../types';
import { distinctRssEntries, isLegacyOpenAlexDate, rssArticleKey } from '../rss-entries';
import { getPreprintStatus, PREPRINT_STATUS_LABELS } from '@/lib/academic-taxonomy';
import {
  beijingDay,
  beijingWindowUtcMs,
  cleanText,
  decodeEntities,
  formatBeijingDateTime,
  isEmbodiedMatch,
  mdEscapeText,
  mdSafeLink,
  parseFeedDocument,
  parseHtmlTree,
  parseLooseDate,
  safeFetchJson,
  safeFetchText,
  safeUrl,
  shiftDay,
  smartCut,
  stripTags,
  titleKey,
  urlKey,
  type ParsedFeed,
  type ParsedFeedItem,
} from '../html-xml';
import {
  extractBestImageFromHtml,
  extractFirstImageFromMarkdown,
  htmlToReadableMarkdown,
  isRichFullTextContent,
  MAX_RSS_BODY_CHARS,
  normalizeReadableImageUrl,
  normalizeWechatAccountName,
} from '../html-markdown';
import {
  DEFAULT_RSS_SOURCES,
  getRssDirectorySourceId,
  publicRssLocation,
  publicRssSource,
  sanitizePublicRssError,
} from '../data/sources-catalog';
import {
  parseAnthropicSitemapFeed,
  parseErnieResearchFeed,
  collectArxivTopicFeed,
  parseArxivAtomApiFeed,
  parseCrossrefWorksFeed,
  parseGitHubOrgReposFeed,
  parseLatePostOfficialFeed,
  parseOpenAlexWorksFeed,
} from '../academic-feeds';
import { collectCatalogPaperItems, newsPublicationDate } from './news';
import { resolveGitHubToken } from '../github-auth';
import { isXRssOriginUrl } from '../rss-x-retirement';
import { isSafeExternalUrlSync } from '../net-fetch';
import {
  getRssStore,
  peekRssStore,
  hasOwn,
  isCollectionDay,
  mutateRssStore,
  pickDisplayDay,
  pruneEditionsMap,
  pruneSeenKeys,
  sortDatesDesc,
  type RssChannelStore,
} from '../store';

const LOCAL_FEEDS_ROOT = path.resolve(process.cwd(), 'feeds');

const RSS_CATEGORY_ORDER: RssFeedSourceConfig['category'][] = [
  '顶刊',
  '顶会',
  '综述',
  '论文',
  '实验室',
  '灵巧触觉',
  '数据集',
  '开源工程',
  '阅读',
  '产业媒体',
  '报告',
  '视频',
  '播客',
];

const RSS_INCREMENTAL_LOOKBACK_DAYS = 3;
const RSS_ACADEMIC_LOOKBACK_DAYS = 14;

function isAcademicCategory(cat: string): boolean {
  return (
    cat === '顶刊' ||
    cat === '顶会' ||
    cat === '综述' ||
    cat === '实验室' ||
    cat === '灵巧触觉' ||
    cat === '数据集' ||
    cat === '开源工程' ||
    cat === '论文'
  );
}

export function isGeneralAiVenueText(nameAndLocation: string): boolean {
  return /ernie\.baidu\.com|nature\s+machine\s+intelligence|natmachintell|2522-5839|subjects\/machine-learning|bair\.berkeley\.edu|deepmind\.google|1939-1412|transactions\s+on\s+haptics|haptics|blogs\.nvidia\.com|orgs\/nvlabs|developer\.nvidia\.com\/blog\/feed\/?$|openai\.com|anthropic\.com|youtube\.com\/feeds\/videos\.xml|metr\.org|simonwillison\.net|orgs\/qwenlm|qwenlm\.github\.io|orgs\/deepseek-ai|orgs\/tencent-hunyuan|orgs\/bytedance-seed|orgs\/mit-han-lab|orgs\/zai-org|orgs\/thudm|orgs\/sii-nex|orgs\/black-forest-labs|orgs\/xai-org|orgs\/runwayml|runwayml\.com|orgs\/meituan-longcat|orgs\/liquid4all|machinelearning\.apple\.com|apple\.com\/newsroom|developer\.apple\.com|blog\.google|developers\.googleblog\.com|research\.google|huggingface\.co\/blog|orgs\/huggingface|orgs\/google-deepmind|github\.blog|engineering\.fb\.com|about\.fb\.com\/news|microsoft\.ai|blogs\.microsoft\.com|microsoft\.com\/en-us\/research|orgs\/microsoft|pytorch\.org|together\.ai|ollama\.com|redwoodresearch\.org|blog\.ml\.cmu\.edu|artificial-intelligence2|blog\.cloudflare\.com|databricks\.com|samaltman\.com|lilianweng\.github\.io|cursor\.com|langchain\.com|blog\.langchain\.com|allenai\.org|orgs\/allenai|amazon\.science|epochai\.substack\.com|arcprize\.org|sierra\.ai|linear\.app|answer\.ai|mistral\.ai|orgs\/mistralai|lmsys\.org|orgs\/lm-sys|vllm\.ai|modal\.com|cognition\.com|aisi\.gov\.uk|thinkingmachines\.ai|waymo\.com|orgs\/hao-ai-lab|orgs\/nousresearch|orgs\/alibaba|orgs\/qwenaudio|orgs\/fireredteam|repos\/anthropics\/claude-code|repos\/openai\/codex|repos\/vllm-project\/vllm|repos\/sgl-project\/sglang|repos\/langchain-ai\/langchain|repos\/run-llama\/llama_index|repos\/browser-use\/browser-use|orgs\/openai|orgs\/inclusionai|orgs\/openbmb|orgs\/xiaomimimo|orgs\/internlm|orgs\/flagopen|orgs\/moonshotai|orgs\/minimax-ai|orgs\/stepfun-ai/i.test(
    nameAndLocation
  );
}

export function isGeneralAiVenueRequiringEmbodiedFilter(source: RssFeedSourceConfig): boolean {
  return isGeneralAiVenueText(`${source.name} ${source.location}`);
}

const MACRO_REPORT_OFFTOPIC_RE =
  /\b(?:beauty\s+companies|welcoming\s+borders|luxury\s+fashion|celebrities|wine\s+producers|most\s+democratic\s+countries|school\s+funding)\b/i;

const LAB_ADMIN_NOISE_RE =
  /\b(?:in\s+memoriam|staff\s+spotlight|symposium\s+schedule|commencement\s+ceremony|alumni\s+reunion)\b/i;

const INVESTIGATIVE_AI_EMBODIED_RE =
  /具身|机器人|物理\s*AI|人工智能|大模型|基座模型|世界模型|多模态|智能体|算力|芯片|半导体|数据中心|开源模型|强化学习|推理|微调|千问|混元|豆包|平头哥|宇树|智元|\b(?:ai|artificial\s+intelligence|llm|llms|gpt|claude|gemini|qwen|deepseek|hunyuan|openai|anthropic|deepmind|xai|mistral|cursor|langchain|agent|agents|agentic|embodied|robot|robots|robotics|humanoid|bipedal|quadruped|optimus|figure\s*ai|unitree|agibot|physical\s+intelligence|vla|world\s+model|gpu|gpus|tpu|npu|chip|chips|semiconductor|semiconductors|nvidia|tsmc|broadcom|amd|arm|asic|hbm|nvlink|datacenter|data\s+center|compute|inference|pretraining|foundation\s+model)\b/i;

const INVESTIGATIVE_BUSINESS_NOISE_RE =
  /外卖大战|电商下沉|即时零售|茶饮|咖啡大战|短剧|漫剧|洗发水|餐饮闭店|景区门票|演唱会|选秀|时尚奢品|\b(?:crypto\s+memecoin|celebrity\s+gossip|box\s+office|fast\s+fashion|food\s+delivery\s+war)\b/i;

export function isInvestigativeAiEmbodiedArticle(title: string, summary = ''): boolean {
  const combined = `${title || ''} ${(summary || '').slice(0, 600)}`;
  if (
    INVESTIGATIVE_BUSINESS_NOISE_RE.test(title || '') &&
    !/具身|机器人|\b(?:robot|robotics|humanoid|embodied)\b/i.test(title || '')
  ) {
    return false;
  }
  return INVESTIGATIVE_AI_EMBODIED_RE.test(combined);
}

// Official origin / lighter mirror fallbacks when third-party aggregators (e.g. FeedBurner) or primary APIs fail
const RSS_FALLBACK_LOCATIONS: Record<string, string[]> = {
  'https://feeds.feedburner.com/ruanyifeng': ['https://www.ruanyifeng.com/blog/atom.xml'],
  'https://feeds.feedburner.com/visualcapitalist': ['https://www.visualcapitalist.com/feed/'],
  'https://feeds.feedburner.com/InformationIsBeautiful': ['https://informationisbeautiful.net/feed/'],
  'https://api.openalex.org/works?filter=primary_location.source.issn:2470-9476&sort=publication_date:desc&per-page=20': [
    'https://www.science.org/action/showFeed?type=etoc&feed=rss&jc=scirobotics',
  ],
  'https://api.openalex.org/works?filter=primary_location.source.issn:1552-3098&sort=publication_date:desc&per-page=20': [
    'https://api.crossref.org/journals/1552-3098/works?rows=20&sort=published&order=desc',
  ],
  'https://api.openalex.org/works?filter=primary_location.source.issn:0278-3649&sort=publication_date:desc&per-page=20': [
    'https://api.crossref.org/journals/0278-3649/works?rows=20&sort=published&order=desc',
  ],
  'https://api.openalex.org/works?filter=primary_location.source.issn:2377-3766&sort=publication_date:desc&per-page=25': [
    'https://api.crossref.org/journals/2377-3766/works?rows=25&sort=published&order=desc',
  ],
  'https://api.openalex.org/works?filter=primary_location.source.issn:2377-3766&sort=publication_date:desc&per-page=35': [
    'https://api.crossref.org/journals/2377-3766/works?rows=35&sort=published&order=desc',
  ],
  'https://api.openalex.org/works?filter=primary_location.source.issn:2377-3766&sort=publication_date:desc&per-page=40': [
    'https://api.crossref.org/journals/2377-3766/works?rows=40&sort=published&order=desc',
  ],
  'https://api.openalex.org/works?filter=primary_location.source.issn:2522-5839&sort=publication_date:desc&per-page=25': [
    'https://www.nature.com/natmachintell.rss',
  ],
  'https://api.openalex.org/works?filter=primary_location.source.issn:2573-5144&sort=publication_date:desc&per-page=15': [
    'https://api.crossref.org/journals/2573-5144/works?rows=15&sort=published&order=desc',
  ],
  'https://api.openalex.org/works?filter=primary_location.source.issn:1935-8253&sort=publication_date:desc&per-page=15': [
    'https://api.crossref.org/journals/1935-8253/works?rows=15&sort=published&order=desc',
  ],
  'https://api.openalex.org/works?filter=primary_location.source.issn:1939-1412&sort=publication_date:desc&per-page=20': [
    'https://api.crossref.org/journals/1939-1412/works?rows=20&sort=published&order=desc',
  ],
  'https://api.openalex.org/works?filter=primary_location.source.issn:2169-5172&sort=publication_date:desc&per-page=20': [
    'https://api.crossref.org/journals/2169-5172/works?rows=20&sort=published&order=desc',
  ],
  'https://api.openalex.org/works?filter=primary_location.source.issn:1556-4967&sort=publication_date:desc&per-page=20': [
    'https://api.crossref.org/journals/1556-4967/works?rows=20&sort=published&order=desc',
  ],
  'https://developer.nvidia.com/blog/tag/robotics/feed/': [
    'https://blogs.nvidia.com/blog/category/robotics/feed/',
  ],
  'https://developer.nvidia.com/blog/feed/': [
    'https://api.github.com/orgs/NVlabs/repos?sort=pushed&per_page=15',
    'https://blogs.nvidia.com/feed/',
  ],
  'https://api.github.com/orgs/NVlabs/repos?sort=pushed&per_page=15': [
    'https://blogs.nvidia.com/feed/',
  ],
  'https://blogs.microsoft.com/feed/': [
    'https://api.github.com/orgs/microsoft/repos?sort=pushed&per_page=15',
  ],
  'https://microsoft.ai/feed/': [
    'https://blogs.microsoft.com/feed/',
    'https://api.github.com/orgs/microsoft/repos?sort=pushed&per_page=15',
  ],
  'https://www.microsoft.com/en-us/research/feed/': [
    'https://blogs.microsoft.com/feed/',
    'https://api.github.com/orgs/microsoft/repos?sort=pushed&per_page=15',
  ],
  'https://github.com/google-deepmind/mujoco/releases.atom': [
    'https://github.com/google-deepmind/mujoco_menagerie/commits/main.atom',
  ],
  'https://github.com/Physical-Intelligence/openpi/releases.atom': [
    'https://api.github.com/orgs/Physical-Intelligence/repos?sort=pushed&per_page=15',
  ],
  'https://api.github.com/orgs/Physical-Intelligence/repos?sort=pushed&per_page=15': [
    'https://github.com/Physical-Intelligence/openpi/commits/main.atom',
  ],
  'https://api.github.com/orgs/QwenLM/repos?sort=pushed&per_page=15': [
    'https://qwenlm.github.io/blog/index.xml',
  ],
  'https://runwayml.com/sitemap.xml': [
    'https://api.github.com/orgs/runwayml/repos?sort=pushed&per_page=15',
  ],
  'https://www.anthropic.com/sitemap.xml': [
    'https://raw.githubusercontent.com/Olshansk/rss-feeds/main/feeds/feed_anthropic_news.xml',
  ],
  'https://api.github.com/orgs/zai-org/repos?sort=pushed&per_page=15': [
    'https://api.github.com/orgs/THUDM/repos?sort=pushed&per_page=15',
  ],
  'https://developers.googleblog.com/feeds/posts/default': [
    'https://developers.googleblog.com/rss/',
  ],
  'https://www.langchain.com/blog/rss.xml': [
    'https://blog.langchain.com/rss.xml',
    'https://www.langchain.com/sitemap.xml',
  ],
  'https://allenai.org/rss.xml': [
    'https://api.github.com/orgs/allenai/repos?sort=pushed&per_page=15',
  ],
  'https://mistral.ai/sitemap-0.xml': [
    'https://api.github.com/orgs/mistralai/repos?sort=pushed&per_page=15',
  ],
  'https://lmsys.org/sitemap.xml': [
    'https://api.github.com/orgs/lm-sys/repos?sort=pushed&per_page=15',
  ],
  'https://blog.vllm.ai/sitemap.xml': [
    'https://api.github.com/repos/vllm-project/vllm/releases?per_page=15',
  ],
  'https://cognition.com/sitemap.xml': [
    'https://cognition.ai/sitemap.xml',
  ],
  'https://api.github.com/orgs/google-deepmind/repos?sort=pushed&per_page=15': [
    'https://github.com/google-deepmind/mujoco/releases.atom',
  ],
};

function getFeedCandidateUrls(primaryUrl: string, allowGitHubApiFallback = true): string[] {
  const candidates = [primaryUrl];
  const staticFallbacks = RSS_FALLBACK_LOCATIONS[primaryUrl] || [];
  for (const fb of staticFallbacks) {
    if (!candidates.includes(fb)) candidates.push(fb);
  }
  const ghReleaseMatch = primaryUrl.match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)\/releases\.atom(?:\?.*)?$/i);
  if (ghReleaseMatch && allowGitHubApiFallback) {
    const apiFallback = `https://api.github.com/repos/${ghReleaseMatch[1]}/${ghReleaseMatch[2]}/releases?per_page=15`;
    if (!candidates.includes(apiFallback)) candidates.push(apiFallback);
  }
  const ghApiReleaseMatch = primaryUrl.match(/^https:\/\/api\.github\.com\/repos\/([^/]+)\/([^/]+)\/releases(?:\?.*)?$/i);
  if (ghApiReleaseMatch) {
    const atomFallback = `https://github.com/${ghApiReleaseMatch[1]}/${ghApiReleaseMatch[2]}/releases.atom`;
    if (!candidates.includes(atomFallback)) candidates.push(atomFallback);
  }
  return candidates;
}

const BARE_VERSION_RELEASE_TITLE_RE =
  /^(?:Release|(?:[a-z0-9_]+[-_])?v?\d+\.\d+(?:\.\d+)?(?:[-+][\w.-]+)?)$/i;

export function formatGitHubReleaseTitle(rawTitle: string, repoSlug: string): string {
  const clean = cleanText(rawTitle, 240);
  if (!repoSlug || !clean) return clean;
  const normTitle = clean.toLowerCase().replace(/[-_.\s]+/g, '');
  const normRepo = repoSlug.toLowerCase().replace(/[-_.\s]+/g, '');
  if (normRepo && normTitle.includes(normRepo)) {
    return clean;
  }
  if (!BARE_VERSION_RELEASE_TITLE_RE.test(clean)) {
    return clean;
  }
  return cleanText(`${repoSlug} ${clean}`, 240);
}

function parseGitHubReleasesFeed(rawText: string, apiUrl: string): ParsedFeed | null {
  const repoMatch = apiUrl.match(/^https:\/\/api\.github\.com\/repos\/([^/]+)\/([^/?#]+)\/releases/i);
  if (!repoMatch) {
    return null;
  }
  const repoSlug = repoMatch[2];
  const data = JSON.parse(rawText) as unknown;
  if (!Array.isArray(data)) return null;
  const items: ParsedFeedItem[] = data
    .filter((row): row is Record<string, unknown> => Boolean(row && typeof row === 'object'))
    .map((rel) => {
      const htmlUrl = safeUrl(typeof rel.html_url === 'string' ? rel.html_url : '');
      const tag = typeof rel.tag_name === 'string' ? rel.tag_name.trim() : '';
      const rawTitle = typeof rel.name === 'string' && rel.name.trim() ? rel.name : tag || 'Release';
      const body = typeof rel.body === 'string' ? rel.body : '';
      const pub =
        (typeof rel.published_at === 'string' && rel.published_at) ||
        (typeof rel.created_at === 'string' && rel.created_at) ||
        '';
      return {
        guid: htmlUrl || String(rel.id || tag || rawTitle),
        title: formatGitHubReleaseTitle(rawTitle, repoSlug),
        url: htmlUrl,
        summaryRaw: body,
        contentHtml: body,
        publishedRaw: pub,
        categories: tag ? [tag] : [],
        image: '',
      };
    });
  return { format: 'json', title: `${repoSlug} Releases`, items };
}

function sortFeedItemsByDateDesc(items: ParsedFeedItem[]): ParsedFeedItem[] {
  const withDates = items.map((item, idx) => ({
    item,
    idx,
    ts: parseLooseDate(item.publishedRaw)?.getTime() ?? null,
  }));
  if (!withDates.some((x) => x.ts !== null)) {
    return items;
  }
  return withDates
    .sort((a, b) => {
      if (a.ts !== null && b.ts !== null) {
        return b.ts !== a.ts ? b.ts - a.ts : a.idx - b.idx;
      }
      if (a.ts !== null) return -1;
      if (b.ts !== null) return 1;
      return a.idx - b.idx;
    })
    .map((x) => x.item);
}

// Both forms were persisted in seenKeys before WeChat signatures and share parameters were ignored.
function normalizeWechatUrlKey(key: string): string {
  return key
    .replace(/^(mp:[^:]+:[^:]+:[^:]+):.*$/, '$1')
    .replace(/^(mp\.weixin\.qq\.com\/s\/[^/?#]+)\/?(?:[?#].*)?$/, '$1');
}

function canonicalRssUrl(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'mp.weixin.qq.com') {
      const biz = parsed.searchParams.get('__biz') || '';
      const mid = parsed.searchParams.get('mid') || '';
      const idx = parsed.searchParams.get('idx') || '';
      const sn = parsed.searchParams.get('sn') || '';
      if (biz && mid) {
        return normalizeWechatUrlKey(`mp:${biz}:${mid}:${idx}:${sn}`);
      }
    }
  } catch {
    // fallback to urlKey
  }
  return normalizeWechatUrlKey(urlKey(trimmed));
}

/** An identified article wins. Only one linkless legacy entry may match by title. */
function findArchivedArticle<T>(
  entries: T[],
  articleKey: string,
  keyOf: (entry: T) => string,
  matchesLegacyEntry: (entry: T) => boolean
): T | undefined {
  let legacy: T | undefined;
  let legacyCount = 0;
  for (const entry of entries) {
    const key = keyOf(entry);
    if (key) {
      if (key === articleKey) return entry;
    } else if (matchesLegacyEntry(entry)) {
      legacy = entry;
      legacyCount++;
    }
  }
  return legacyCount === 1 ? legacy : undefined;
}

function buildSourceSeenIndex(
  seenKeys: Record<string, string>,
  editions: Record<string, RssEntryItem[]>,
  targetDay: string
): Map<number, Set<string>> {
  const index = new Map<number, Set<string>>();
  const addToken = (sourceId: number, token: string) => {
    const clean = token.trim();
    if (!clean) return;
    let bucket = index.get(sourceId);
    if (!bucket) {
      bucket = new Set<string>();
      index.set(sourceId, bucket);
    }
    bucket.add(clean);
    if (/^https?:\/\//i.test(clean)) {
      const canon = canonicalRssUrl(clean);
      if (canon) bucket.add(`canon:${canon}`);
    }
  };

  for (const key of Object.keys(seenKeys)) {
    const m = key.match(/^(\d+)(::id:|::url:|::title:|:urlkey:|:)(.*)$/);
    if (!m) continue;
    const sourceId = Number(m[1]);
    const kind = m[2];
    const value = m[3];
    if (!Number.isFinite(sourceId) || !value) continue;
    if (kind === ':urlkey:') {
      addToken(sourceId, `canon:${normalizeWechatUrlKey(value)}`);
    } else {
      addToken(sourceId, value);
    }
  }

  for (const [day, list] of Object.entries(editions)) {
    if (day === targetDay) continue;
    for (const entry of list || []) {
      if (entry.url) addToken(entry.source_id, entry.url);
    }
  }

  return index;
}

function isRssItemSeen(
  seenBucket: Set<string> | undefined,
  item: { guid: string; url: string; title: string }
): boolean {
  if (!seenBucket) return false;
  if (item.guid && seenBucket.has(item.guid.trim())) return true;
  if (item.url) {
    const cleanUrl = item.url.trim();
    if (seenBucket.has(cleanUrl)) return true;
    const canon = canonicalRssUrl(cleanUrl);
    if (canon && seenBucket.has(`canon:${canon}`)) return true;
  }
  if (item.guid && /^https?:\/\//i.test(item.guid)) {
    const canonGuid = canonicalRssUrl(item.guid);
    if (canonGuid && seenBucket.has(`canon:${canonGuid}`)) return true;
  }
  const primary = item.guid || item.url || item.title;
  return Boolean(primary && seenBucket.has(primary.trim()));
}

function recordSeenKeysForItem(
  out: string[],
  sourceId: number,
  item: { guid: string; url: string; title: string }
): void {
  const primary = (item.guid || item.url || item.title || '').trim();
  if (primary) {
    out.push(`${sourceId}:${primary}`);
  }
  if (item.url) {
    const canon = canonicalRssUrl(item.url);
    if (canon && canon !== primary) {
      out.push(`${sourceId}:urlkey:${canon}`);
    }
  }
}

async function resolveBilibiliCover(url: string): Promise<string> {
  const m = url.match(/bilibili\.com\/video\/(BV[0-9A-Za-z]+)/i);
  if (!m) return '';
  try {
    const data = await safeFetchJson<{ code?: number; data?: { pic?: string } }>(
      `https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(m[1])}`,
      { timeoutMs: 8000, retries: 0 }
    );
    const pic = data?.data?.pic;
    if (typeof pic === 'string' && pic.startsWith('http')) {
      return pic.replace(/^http:\/\//i, 'https://');
    }
  } catch {
    // non-fatal
  }
  return '';
}

async function fetchFullArticleText(
  url: string,
  fallbackSummary: string
): Promise<{ body: string; note: string; fullText: boolean; image?: string; pageTitle?: string }> {
  if (!isSafeExternalUrlSync(url)) {
    return {
      body: fallbackSummary,
      note: '原文地址受安全策略限制，展示订阅摘要。',
      fullText: false,
    };
  }
  try {
    const html = await safeFetchText(url, { timeoutMs: 11000, retries: 0, maxBytes: 2_500_000 });
    if (
      /wappoc_appmsgcaptcha|当前环境异常.*完成验证|secitptpage/i.test(html) &&
      !html.includes('id="js_content"')
    ) {
      return {
        body: fallbackSummary,
        note: '微信原文受平台验证保护，已保留订阅提要，可点击原文链接阅读。',
        fullText: false,
      };
    }
    const tree = parseHtmlTree(html);

    // Extract og:image if feed didn't supply one
    const ogImgMeta = tree.first(
      'meta',
      (n) => n.attr('property').toLowerCase() === 'og:image' || n.attr('name').toLowerCase() === 'twitter:image'
    );
    const ogImage = safeUrl(ogImgMeta?.attr('content') || '', url);

    const h1Node = tree.first('h1');
    const ogTitleMeta = tree.first(
      'meta',
      (n) => n.attr('property').toLowerCase() === 'og:title' || n.attr('name').toLowerCase() === 'twitter:title'
    );
    const titleTagNode = tree.first('title');
    const rawPageTitle = cleanText(
      h1Node?.text(300) || ogTitleMeta?.attr('content') || titleTagNode?.text(300) || '',
      240
    ).replace(/[ \t]{0,6}[\\|–—-][ \t]{0,6}(?:Anthropic|OpenAI|Qwen|Cursor|World\s+Labs|Runway|Google(?:\s+AI)?|Mistral(?:\s+AI)?|LMSYS(?:\s+Org)?|vLLM(?:\s+Blog)?|Modal(?:\s+Blog)?|Cognition|AI\s+Security\s+Institute|Thinking\s+Machines(?:\s+Lab)?|Waymo|LangChain)[ \t]{0,6}$/i, '').trim();
    const pageTitle = rawPageTitle.length >= 6 ? rawPageTitle : undefined;

    const lower = html.toLowerCase();
    const looksPaywalled =
      lower.includes('subscribe to read') ||
      lower.includes('this post is for paid subscribers') ||
      lower.includes('members-only story');

    const articleNode = tree.first('article') || tree.first('main');
    const paragraphs: string[] = [];
    const targetNode = articleNode || tree;
    for (const p of targetNode.all('p')) {
      const txt = cleanText(p.text(4000), 1500);
      if (txt.length >= 24) {
        paragraphs.push(txt);
      }
      if (paragraphs.join('\n').length > 7500) break;
    }

    const joined = paragraphs.join('\n\n').trim();
    if (joined.length >= Math.max(220, fallbackSummary.length + 60)) {
      return {
        body: joined.slice(0, MAX_RSS_BODY_CHARS),
        note: looksPaywalled ? '原文含付费墙提示，已保留公开可读部分。' : '',
        fullText: true,
        image: ogImage,
        pageTitle,
      };
    }

    const ogDesc = tree.first(
      'meta',
      (n) => n.attr('property').toLowerCase() === 'og:description' || n.attr('name').toLowerCase() === 'description'
    );
    const desc = cleanText(ogDesc?.attr('content') || '', 620);
    return {
      body: desc.length > fallbackSummary.length ? desc : fallbackSummary || desc,
      note: looksPaywalled
        ? '原文为付费或登录可见内容，保留订阅摘要。'
        : articleNode
        ? ''
        : '页面正文较少或需浏览器渲染，已保留订阅摘要。',
      fullText: false,
      image: ogImage,
      pageTitle,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    return {
      body: fallbackSummary,
      note: msg ? `未能抓全原文（${msg}），展示订阅摘要。` : '展示订阅摘要。',
      fullText: false,
    };
  }
}

function isArxivFeedSource(source: Pick<RssFeedSourceConfig, 'location' | 'key'>): boolean {
  if (source.key === 'rss-arxiv-ro') return true;
  try {
    const host = new URL(source.location).hostname.toLowerCase();
    return host === 'export.arxiv.org' || host === 'rss.arxiv.org';
  } catch {
    return false;
  }
}

/** Paper collectors label dates as `YYYY-MM-DD · …`, which Date.parse cannot read. */
async function readFeedUrl(
  url: string,
  hasFallback = false,
  allowBuiltInTrust = true
): Promise<{ text: string; baseUrl: string }> {
  let isGitHubApi = false;
  let isPoliteAcademicApi = false;
  let isArxivApi = false;
  try {
    const host = new URL(url).hostname.toLowerCase();
    isGitHubApi = host === 'api.github.com';
    isPoliteAcademicApi = host === 'api.openalex.org' || host === 'api.crossref.org';
    isArxivApi = host === 'export.arxiv.org';
  } catch {
    isGitHubApi = false;
  }
  const extraHeaders: Record<string, string> = {};
  if (isGitHubApi && allowBuiltInTrust) {
    const token = await resolveGitHubToken(false);
    if (token) {
      extraHeaders.Authorization = `Bearer ${token}`;
    }
  } else if (isPoliteAcademicApi || isArxivApi) {
    extraHeaders['User-Agent'] = 'EmbodiedFree/0.9 (https://embodiedfree.org; mailto:open@embodiedfree.org)';
  }
  const text = await safeFetchText(url, {
    timeoutMs: isArxivApi ? 28000 : hasFallback ? 12000 : 20000,
    retries: isArxivApi || hasFallback ? 1 : 2,
    maxBytes: 6 * 1024 * 1024,
    headers: extraHeaders,
    trustProxyDns: allowBuiltInTrust,
    accept: isGitHubApi
      ? 'application/vnd.github+json'
      : isPoliteAcademicApi
      ? 'application/json'
      : 'application/rss+xml, application/atom+xml, application/xml, text/xml, application/json;q=0.9, */*;q=0.7',
  });
  return { text, baseUrl: url };
}

async function readAndParseFeed(source: RssFeedSourceConfig): Promise<ParsedFeed> {
  if (source.kind === 'file') {
    const safeTarget = path.resolve(LOCAL_FEEDS_ROOT, source.location);
    if (!safeTarget.startsWith(LOCAL_FEEDS_ROOT + path.sep)) {
      throw new Error('本地订阅路径越界');
    }
    const [realRoot, realTarget] = await Promise.all([
      fs.realpath(LOCAL_FEEDS_ROOT).catch(() => LOCAL_FEEDS_ROOT),
      fs.realpath(safeTarget),
    ]);
    if (!realTarget.startsWith(realRoot + path.sep)) {
      throw new Error('本地订阅路径越界');
    }
    const st = await fs.stat(realTarget);
    if (!st.isFile() || st.size > 6 * 1024 * 1024) {
      throw new Error('本地订阅文件无效或超过 6MB 上限');
    }
    const text = await fs.readFile(realTarget, 'utf-8');
    const parsed = parseFeedDocument(text);
    if (parsed.format === 'unknown') {
      throw new Error('无法识别的订阅格式（非 RSS / Atom / JSON Feed）');
    }
    return parsed;
  }

  // Only grant built-in trust (GITHUB_TOKEN forwarding + trustProxyDns) to unmodified built-in default URLs.
  // Any user-edited or bridge-overridden URL (customOverride === true or mutated default location) is untrusted.
  const defaultDef = DEFAULT_RSS_SOURCES.find((def) => def.key === source.key);
  const allowGitHubAuth =
    source.removable === false &&
    !source.customOverride &&
    (!defaultDef || defaultDef.location === source.location);
  const candidates = getFeedCandidateUrls(source.location, allowGitHubAuth);
  const errors: string[] = [];
  let firstValidEmpty: ParsedFeed | null = null;

  for (let i = 0; i < candidates.length; i++) {
    const url = candidates[i];
    const hasRemainingFallback = i < candidates.length - 1;
    try {
      const { text, baseUrl } = await readFeedUrl(url, candidates.length > 1, allowGitHubAuth);
      const parseCandidate = (): ParsedFeed => {
        const ghOrgParsed = parseGitHubOrgReposFeed(text, url);
        if (ghOrgParsed) return ghOrgParsed;
        const ghParsed = parseGitHubReleasesFeed(text, url);
        if (ghParsed) return ghParsed;
        const oaParsed = parseOpenAlexWorksFeed(text, url);
        if (oaParsed) return oaParsed;
        const crParsed = parseCrossrefWorksFeed(text, url);
        if (crParsed) return crParsed;
        const arxivParsed = parseArxivAtomApiFeed(text, url);
        if (arxivParsed) return arxivParsed;
        const anthropicParsed = parseAnthropicSitemapFeed(text, url);
        if (anthropicParsed) return anthropicParsed;
        const ernieParsed = parseErnieResearchFeed(text, url);
        if (ernieParsed) return ernieParsed;
        const latepostParsed = parseLatePostOfficialFeed(text, url);
        if (latepostParsed) return latepostParsed;
        const parsed = parseFeedDocument(text, baseUrl);
        if (parsed.format === 'unknown') {
          throw new Error('无法识别的订阅格式（非 RSS / Atom / JSON Feed）');
        }
        const atomRepoMatch = url.match(/^https:\/\/github\.com\/[^/]+\/([^/?#]+)\/releases\.atom/i);
        if (atomRepoMatch) {
          const repoSlug = atomRepoMatch[1];
          parsed.items = parsed.items.map((it) => ({
            ...it,
            title: formatGitHubReleaseTitle(it.title, repoSlug),
          }));
        }
        return parsed;
      };

      const parsed = parseCandidate();
      if (parsed.items.length === 0 && hasRemainingFallback) {
        if (!firstValidEmpty) firstValidEmpty = parsed;
        continue;
      }
      return parsed;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(candidates.length > 1 && url !== source.location ? `备用源(${url}) ${msg}` : msg);
    }
  }

  if (firstValidEmpty) {
    return firstValidEmpty;
  }

  throw new Error(errors.join('；'));
}

export async function runRssCollection(options: { manual?: boolean; targetDay?: string; sourceIds?: number[] } = {}): Promise<{
  day: string;
  added: number;
  failed: number;
  baseline: boolean;
}> {
  if (options.targetDay !== undefined && !isCollectionDay(options.targetDay)) {
    throw new Error('采集日期必须为 YYYY-MM-DD 且不能晚于北京时间今天');
  }
  const day = options.targetDay || beijingDay();
  const initialStore = await getRssStore();
  const seenIndex = buildSourceSeenIndex(initialStore.seenKeys, initialStore.editions, day);
  const { startMs, endMs } = beijingWindowUtcMs(day);
  const minPublishedMs = startMs - RSS_INCREMENTAL_LOOKBACK_DAYS * 24 * 3600 * 1000;
  const maxPublishedMs = endMs - 1;
  const requestedSources = options.sourceIds && new Set(options.sourceIds);
  const enabledSources = initialStore.sources.filter((s) => s.enabled && (!requestedSources || requestedSources.has(s.id)));
  if (requestedSources && (!requestedSources.size || enabledSources.length !== requestedSources.size)) {
    throw new Error('所选 RSS 信源不存在或已暂停');
  }
  const nowIso = new Date().toISOString();

  // Index summary-only archived entries so upgrading a source (e.g. Wechat-Scholar -> WeWe-RSS)
  // enriches existing entries in-place with full structured Markdown instead of duplicating them.
  const summaryOnlyBySource = new Map<
    number,
    Array<{ day: string; id: number; canonUrl: string; normTitle: string }>
  >();
  for (const [edDay, list] of Object.entries(initialStore.editions || {})) {
    if (!Array.isArray(list)) continue;
    for (const entry of list) {
      if (!entry) continue;
      if (entry.full_text && (entry.body || '').length >= 300) continue;
      let bucket = summaryOnlyBySource.get(entry.source_id);
      if (!bucket) {
        bucket = [];
        summaryOnlyBySource.set(entry.source_id, bucket);
      }
      bucket.push({
        day: edDay,
        id: entry.id,
        canonUrl: entry.url ? canonicalRssUrl(entry.url) : '',
        normTitle: titleKey(entry.title || ''),
      });
    }
  }

  // Regular feeds run in parallel. Queries to arXiv share a serial queue.
  const results: Array<{
    sourceId: number;
    ok: boolean;
    error: string;
    isBaseline: boolean;
    seenKeysAdded: string[];
    newEntries: Omit<RssEntryItem, 'id'>[];
    upgradedEntries: Array<{
      day: string;
      id: number;
      url: string;
      body: string;
      body_format: 'markdown';
      summary: string;
      image: string;
      embodied: boolean;
    }>;
  }> = [];

  const regularQueue: RssFeedSourceConfig[] = [];
  const arxivQueue: RssFeedSourceConfig[] = [];
  for (const source of enabledSources) {
    if (isArxivFeedSource(source)) {
      arxivQueue.push(source);
    } else {
      regularQueue.push(source);
    }
  }
  let arxivRateLimited = false;
  const checkFeedQueue = async (
    queue: RssFeedSourceConfig[],
    lane: 'regular' | 'arxiv' = 'regular'
  ) => {
    const isArxiv = lane === 'arxiv';
    while (queue.length > 0) {
      const source = queue.shift();
      if (!source) break;
      const useContentOnly = isGeneralAiVenueRequiringEmbodiedFilter(source);

      let sourceSeenBucket = seenIndex.get(source.id);
      if (!sourceSeenBucket) {
        sourceSeenBucket = new Set<string>();
        seenIndex.set(source.id, sourceSeenBucket);
      }
      const sourceHasSeen =
        sourceSeenBucket.size > 0 ||
        Object.keys(initialStore.seenKeys).some((k) => k.startsWith(`${source.id}:`));

      try {
        // cs.RO also has an official RSS fallback that doesn't use the search API.
        if (isArxiv && arxivRateLimited && source.key !== 'rss-arxiv-ro') {
          throw new Error('arXiv API 已限流（HTTP 429），本轮暂缓检查此订阅');
        }
        if (
          source.key === 'rss-arxiv-ro' ||
          source.key === 'rss-hf-papers' ||
          source.key === 'rss-pwc' ||
          source.key === 'rss-alphaxiv'
        ) {
          const paperItems = await collectCatalogPaperItems(source.key, day);
          const newSeenKeys: string[] = [];
          const builtEntries: Omit<RssEntryItem, 'id'>[] = [];
          for (const item of paperItems) {
            const publishedAt = newsPublicationDate(item);
            if (!publishedAt || beijingDay(publishedAt) > day) continue;
            const seenProbe = { guid: item.url, url: item.url, title: item.title };
            if (isRssItemSeen(sourceSeenBucket, seenProbe)) continue;
            const prevLen = newSeenKeys.length;
            recordSeenKeysForItem(newSeenKeys, source.id, seenProbe);
            for (let si = prevLen; si < newSeenKeys.length; si++) {
              const tail = newSeenKeys[si].slice(`${source.id}:`.length);
              if (tail) sourceSeenBucket.add(tail);
            }
            const linkNote = item.links.map((link) => `${link.label}：${link.url}`).join('\n');
            const summary = [item.summary, item.note, linkNote].filter(Boolean).join('\n\n');
            builtEntries.push({
              day,
              source_id: source.id,
              source: source.name,
              category: source.category,
              limited: false,
              title: item.title,
              url: item.url,
              summary: summary || item.title,
              published: publishedAt.toISOString(),
              publishedFromFeed: true,
              body: '',
              body_note: item.note,
              image: '',
              full_text: false,
              embodied: item.embodied,
            });
          }
          results.push({
            sourceId: source.id,
            ok: true,
            error: '',
            isBaseline: !sourceHasSeen,
            seenKeysAdded: newSeenKeys,
            newEntries: builtEntries,
            upgradedEntries: [],
          });
          continue;
        }
        let parsed: ParsedFeed;
        if (isArxiv && source.removable === false && day === beijingDay()) {
          try {
            parsed = await collectArxivTopicFeed(source.location, shiftDay(day, -RSS_ACADEMIC_LOOKBACK_DAYS));
          } catch (err) {
            try {
              parsed = await readAndParseFeed(source);
            } catch (fallbackErr) {
              const detail = err instanceof Error ? err.message : String(err);
              const fallback = fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr);
              throw new Error(`官方元数据 ${detail}；查询接口 ${fallback}`);
            }
          }
        } else {
          parsed = await readAndParseFeed(source);
        }
        const items = sortFeedItemsByDateDesc(parsed.items);
        const freshCandidates: typeof items = [];
        const newSeenKeys: string[] = [];
        const upgradedEntries: (typeof results)[number]['upgradedEntries'] = [];
        const upgradedTargetIds = new Set<number>();
        const sourceSummaryTargets = summaryOnlyBySource.get(source.id) || [];

        const intraFeedSeen = new Set<string>(sourceSeenBucket);
        for (const item of items.slice(0, 60)) {
          if (!isRssItemSeen(intraFeedSeen, item)) {
            const probeKeys: string[] = [];
            recordSeenKeysForItem(probeKeys, source.id, item);
            for (const pk of probeKeys) {
              const tail = pk.slice(`${source.id}:`.length);
              if (tail) intraFeedSeen.add(tail);
            }
            freshCandidates.push(item);
          } else if (sourceSummaryTargets.length > 0) {
            const rawHtml = item.contentHtml || item.summaryRaw;
            const plain = stripTags(rawHtml);
            const md = htmlToReadableMarkdown(rawHtml, item.url, MAX_RSS_BODY_CHARS);
            if (isRichFullTextContent(md, plain)) {
              const itemCanon = item.url ? canonicalRssUrl(item.url) : '';
              const itemNormTitle = titleKey(item.title || '');
              const match = findArchivedArticle(
                sourceSummaryTargets.filter(target => !upgradedTargetIds.has(target.id)),
                itemCanon,
                target => target.canonUrl,
                target => itemNormTitle.length >= 6 && target.normTitle === itemNormTitle
              );
              if (match) {
                upgradedTargetIds.add(match.id);
                const img =
                  normalizeReadableImageUrl(item.image, item.url) ||
                  extractFirstImageFromMarkdown(md) ||
                  extractBestImageFromHtml(rawHtml, item.url);
                const summary = smartCut(plain, 620);
                upgradedEntries.push({
                  day: match.day,
                  id: match.id,
                  url: item.url,
                  body: md.slice(0, MAX_RSS_BODY_CHARS),
                  body_format: 'markdown',
                  summary,
                  image: img,
                  embodied: isEmbodiedMatch(
                    item.title,
                    `${summary} ${plain}`,
                    useContentOnly ? '' : source.name
                  ),
                });
              }
            }
          }
        }

        const isAcademic = isAcademicCategory(source.category);
        const isRssHubMirror = /rsshub/i.test(source.location);
        const isMacroReportFeed = /visualcapitalist|mckinsey\.com/i.test(source.location);
        const isInvestigativeTechFeed = /theinformation\.com|bloomberg\.com|fortune\.com|latepost/i.test(
          source.location
        );
        const isPrimaryDeepResearchFeed =
          isInvestigativeTechFeed || /semianalysis\.com/i.test(source.location);
        const isHighVolumeAgentFeed = /agentusecases\.ai/i.test(source.location);
        const sourceMinPublishedMs = isAcademic
          ? startMs - RSS_ACADEMIC_LOOKBACK_DAYS * 24 * 3600 * 1000
          : minPublishedMs;
        const isBaseline = !sourceHasSeen;

        const domainFilteredCandidates = freshCandidates.filter((it) => {
          const publishedAt = parseLooseDate(it.publishedRaw);
          if (publishedAt && publishedAt.getTime() > maxPublishedMs) return false;
          if (isMacroReportFeed && MACRO_REPORT_OFFTOPIC_RE.test(it.title)) return false;
          if (source.category === '实验室' && LAB_ADMIN_NOISE_RE.test(it.title)) return false;
          if (
            isInvestigativeTechFeed &&
            !isInvestigativeAiEmbodiedArticle(it.title, stripTags(it.contentHtml || it.summaryRaw))
          ) {
            return false;
          }
          return true;
        });

        let toCollect: typeof items = [];
        const deferredToday = new Set<(typeof items)[number]>();

        if (isBaseline) {
          // Record baseline for all items; for academic/first-hand investigative streams or manual first check include immediate recent papers/articles
          const todayMatches = domainFilteredCandidates.filter((it) => {
            const d = parseLooseDate(it.publishedRaw);
            return d && beijingDay(d) === day;
          });
          if (todayMatches.length > 0) {
            toCollect = todayMatches.slice(0, isAcademic ? 6 : isHighVolumeAgentFeed ? 3 : 5);
            for (const item of todayMatches.slice(toCollect.length)) deferredToday.add(item);
          } else {
            const baselineCandidates = source.recentBaseline
              ? domainFilteredCandidates.filter((item) => {
                  const published = parseLooseDate(item.publishedRaw)?.getTime();
                  return published !== undefined && published >= sourceMinPublishedMs && published <= maxPublishedMs;
                })
              : domainFilteredCandidates;
            if (isAcademic || isPrimaryDeepResearchFeed) {
              toCollect = baselineCandidates.slice(0, isAcademic ? 4 : 3);
            } else if (options.manual) {
              toCollect = baselineCandidates.slice(0, 2);
            }
          }
        } else {
          // Incremental new items published within the recent window (prevents historical backlog dumps)
          const feedHasDates = items.some((it) => parseLooseDate(it.publishedRaw) !== null);
          const recentFresh = domainFilteredCandidates.filter((it) => {
            const d = parseLooseDate(it.publishedRaw);
            if (!d) {
              // Never ingest undated items from public RSSHub mirrors (prevents multi-month video backlog dumps)
              if (isRssHubMirror) return false;
              return !feedHasDates;
            }
            const ms = d.getTime();
            return ms >= sourceMinPublishedMs && ms <= maxPublishedMs;
          });
          const incrementalCap = isHighVolumeAgentFeed
            ? 3
            : isMacroReportFeed
            ? 4
            : isAcademic
            ? 20
            : feedHasDates
            ? 12
            : 3;
          toCollect = recentFresh.slice(0, incrementalCap);
        }

        for (const item of isBaseline ? freshCandidates : toCollect) {
          if (deferredToday.has(item)) continue;
          const published = parseLooseDate(item.publishedRaw);
          if (!published || published.getTime() <= maxPublishedMs) recordSeenKeysForItem(newSeenKeys, source.id, item);
        }

        const builtEntries: Omit<RssEntryItem, 'id'>[] = [];
        for (const item of toCollect) {
          const rawFeedHtml = item.contentHtml || item.summaryRaw;
          const fallbackPlain = stripTags(rawFeedHtml);
          const richMarkdown = htmlToReadableMarkdown(rawFeedHtml, item.url, MAX_RSS_BODY_CHARS);
          const feedHasRichFullText = isRichFullTextContent(richMarkdown, fallbackPlain);
          const excerpt = smartCut(fallbackPlain, 620);
          let body = feedHasRichFullText ? richMarkdown : fallbackPlain;
          let bodyFormat: 'markdown' | 'plain' | undefined = feedHasRichFullText ? 'markdown' : undefined;
          let bodyNote =
            feedHasRichFullText
              ? ''
              : source.limited
                ? '该订阅设为受限/摘要模式，仅展示提要，可点击查看原文。'
                : '';
          let fullText = feedHasRichFullText || (!source.limited && body.length > 650);
          let cover =
            normalizeReadableImageUrl(item.image, item.url) ||
            (feedHasRichFullText
              ? extractFirstImageFromMarkdown(richMarkdown) || extractBestImageFromHtml(rawFeedHtml, item.url)
              : '');

          if (!cover && item.url.includes('bilibili.com/video/')) {
            cover = await resolveBilibiliCover(item.url);
          }

          const isSitemapBackedFeed = /sitemap(?:-\d+)?\.xml/i.test(source.location);
          const skipPublisherScrape =
            feedHasRichFullText ||
            (isAcademic &&
              !isSitemapBackedFeed &&
              (body.length >= 160 ||
                /doi\.org\/|arxiv\.org\/|science\.org\/|nature\.com\/|ieeexplore\.ieee\.org/i.test(item.url)));

          let resolvedTitle = item.title;
          if (!source.limited && !skipPublisherScrape && item.url && (isSitemapBackedFeed || excerpt.length < 480)) {
            const full = await fetchFullArticleText(item.url, fallbackPlain);
            if (full.body.length > body.length || isSitemapBackedFeed) {
              body = full.body || body;
              bodyFormat = undefined;
            }
            if (full.note) bodyNote = full.note;
            fullText = full.fullText;
            if (!cover && full.image) cover = full.image;
            if (isSitemapBackedFeed && full.pageTitle) resolvedTitle = full.pageTitle;
          } else if (!source.limited && (body.length > 480 || (isAcademic && body.length >= 200))) {
            fullText = true;
          }

          const finalSummary = smartCut(feedHasRichFullText ? fallbackPlain : body || excerpt, 620);
          const d = parseLooseDate(item.publishedRaw);
          const rawDate = typeof item.publishedRaw === 'string' ? item.publishedRaw.trim() : '';
          const pubStr = d ? (/^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : d.toISOString()) : '';

          const embodied = isEmbodiedMatch(
            resolvedTitle,
            `${finalSummary} ${fallbackPlain || body}`,
            useContentOnly ? '' : source.name
          );

          builtEntries.push({
            day,
            source_id: source.id,
            source: source.name,
            category: source.category,
            limited: feedHasRichFullText ? false : source.limited,
            title: decodeEntities(resolvedTitle),
            url: item.url && item.url !== source.location ? item.url : publicRssLocation(source),
            summary: finalSummary || decodeEntities(resolvedTitle),
            published: pubStr,
            ...(pubStr ? { publishedFromFeed: true } : {}),
            body: body.slice(0, MAX_RSS_BODY_CHARS),
            ...(bodyFormat ? { body_format: bodyFormat } : {}),
            body_note: bodyNote,
            image: cover,
            full_text: fullText,
            embodied,
          });
        }

        results.push({
          sourceId: source.id,
          ok: true,
          error: '',
          isBaseline,
          seenKeysAdded: newSeenKeys,
          newEntries: builtEntries,
          upgradedEntries,
        });
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        if (isArxiv && /\bHTTP 429\b/.test(error)) arxivRateLimited = true;
        results.push({
          sourceId: source.id,
          ok: false,
          error,
          isBaseline: false,
          seenKeysAdded: [],
          newEntries: [],
          upgradedEntries: [],
        });
      }
    }
  };

  await Promise.all([
    ...Array.from({ length: Math.min(6, regularQueue.length) }, () => checkFeedQueue(regularQueue, 'regular')),
    checkFeedQueue(arxivQueue, 'arxiv'),
  ]);

  let totalAdded = 0;
  let totalFailed = 0;
  let anyBaseline = false;

  await mutateRssStore((draft) => {
    const existingForDay = hasOwn(draft.editions, day) ? draft.editions[day] || [] : [];
    const seenUrlsToday = new Set(existingForDay.map((e) => `${e.source_id}:${e.url}`));

    for (const res of results) {
      const src = draft.sources.find((s) => s.id === res.sourceId);
      if (!src) continue;
      if (!src.enabled) {
        src.status = 'paused';
        continue;
      }
      src.last_checked = nowIso;

      if (!res.ok) {
        totalFailed++;
        src.status = 'error';
        src.last_error = res.error;
        continue;
      }

      if (res.isBaseline) anyBaseline = true;
      src.status = res.isBaseline && res.newEntries.length === 0 ? 'baseline' : 'ok';
      src.last_error = '';

      for (const k of res.seenKeysAdded) {
        draft.seenKeys[k] = day;
      }

      for (const up of res.upgradedEntries) {
        const edList = hasOwn(draft.editions, up.day) ? draft.editions[up.day] : undefined;
        const target = edList?.find((e) => e.id === up.id);
        if (target && !(target.full_text && (target.body || '').length >= 300)) {
          if (!target.url) target.url = up.url;
          target.body = up.body;
          target.body_format = up.body_format;
          if (up.summary) target.summary = up.summary;
          if (!target.image && up.image) target.image = up.image;
          target.full_text = true;
          target.limited = false;
          target.body_note = '';
          if (up.embodied) target.embodied = true;
        }
      }

      for (const entryData of res.newEntries) {
        if (seenUrlsToday.has(`${entryData.source_id}:${entryData.url}`)) continue;
        seenUrlsToday.add(`${entryData.source_id}:${entryData.url}`);
        const newItem: RssEntryItem = {
          id: draft.nextEntryId++,
          ...entryData,
        };
        existingForDay.push(newItem);
        src.entry_count = (src.entry_count || 0) + 1;
        totalAdded++;
      }
    }

    if (existingForDay.length > 0 || !hasOwn(draft.editions, day)) {
      draft.editions[day] = existingForDay;
    }

    pruneEditionsMap(draft.editions);
    pruneSeenKeys(draft.seenKeys, 10000);

    const runMeta: RssRunMeta = {
      id: `run-${Date.now()}`,
      time: nowIso,
      day,
      ...(requestedSources ? { sourceIds: [...requestedSources] } : {}),
      added: totalAdded,
      succeeded: results.filter(result => result.ok).length,
      failed: totalFailed,
      baseline: anyBaseline && totalAdded === 0,
    };
    draft.runs = [runMeta, ...draft.runs].slice(0, 60);
  });

  return {
    day,
    added: totalAdded,
    failed: totalFailed,
    baseline: anyBaseline && totalAdded === 0,
  };
}

function validateRssFeedUrl(location: string): string {
  const url = safeUrl(location);
  if (!url) throw new Error('订阅地址必须以 http:// 或 https:// 开头');
  if (isXRssOriginUrl(url)) throw new Error('RSS 的 X 账号订阅已下线');
  if (!isSafeExternalUrlSync(url)) {
    throw new Error('安全策略拦截：请先在「公众号全文」配置信任的桥接地址，或使用公开 HTTP(S) 地址');
  }
  return url;
}

export async function addCustomRssSource(input: {
  kind: 'url' | 'file';
  location: string;
  name?: string;
  category?: RssFeedSourceConfig['category'];
}): Promise<RssFeedSourceConfig> {
  const location = input.location.trim();
  // Persist new project-relative entries in the same form as paths relative to feeds/.
  const loc = input.kind === 'file' ? location.replace(/^(?:\.\/)?feeds\//, '') : location;
  if (!loc) throw new Error('请填写订阅地址或文件名');
  if (input.kind === 'url') {
    validateRssFeedUrl(loc);
  }
  const cat = RSS_CATEGORY_ORDER.includes(input.category as RssFeedSourceConfig['category'])
    ? (input.category as RssFeedSourceConfig['category'])
    : '阅读';

  // Probe the feed once so we auto-discover title if omitted and reject broken URLs early
  let discoveredName = (input.name || '').trim();
  const tempSource: RssFeedSourceConfig = {
    id: 0,
    key: 'probe',
    kind: input.kind,
    location: loc,
    name: discoveredName || loc,
    category: cat,
    enabled: true,
    limited: false,
    removable: true,
    status: 'waiting',
    last_checked: '',
    last_error: '',
    entry_count: 0,
  };
  const parsed = await readAndParseFeed(tempSource);
  if (!discoveredName) {
    discoveredName = parsed.title || (input.kind === 'file' ? path.basename(loc) : new URL(loc).hostname);
  }

  let created!: RssFeedSourceConfig;
  const filePath = input.kind === 'file' ? path.resolve(LOCAL_FEEDS_ROOT, loc) : null;
  await mutateRssStore((draft) => {
    if (draft.sources.some((source) =>
      source.location === loc ||
      (filePath !== null && source.kind === 'file' &&
        path.resolve(LOCAL_FEEDS_ROOT, source.location) === filePath)
    )) {
      throw new Error('该订阅源已经存在');
    }
    const id = draft.nextSourceId++;
    created = {
      id,
      key: `rss-custom-${id}`,
      kind: input.kind,
      location: loc,
      name: discoveredName,
      category: cat,
      enabled: true,
      limited: false,
      removable: true,
      status: 'waiting',
      last_checked: '',
      last_error: '',
      entry_count: 0,
    };
    draft.sources.push(created);
  });

  return created;
}

export async function toggleRssSource(
  sourceId: number,
  enabled: boolean
): Promise<void> {
  await mutateRssStore((draft) => {
    const src = draft.sources.find((s) => s.id === sourceId);
    if (!src) throw new Error('未找到该 RSS 订阅源');
    if (!enabled) {
      const remaining = draft.sources.filter((s) => s.enabled && s.id !== sourceId);
      if (remaining.length === 0) {
        throw new Error('至少保留一个启用的 RSS 订阅源');
      }
      src.status = 'paused';
    } else {
      src.status = src.last_error ? 'error' : src.last_checked ? 'ok' : 'waiting';
    }
    src.enabled = enabled;
  });
}

export async function deleteRssSource(sourceId: number): Promise<void> {
  await mutateRssStore((draft) => {
    const idx = draft.sources.findIndex((s) => s.id === sourceId);
    if (idx === -1) throw new Error('未找到该 RSS 订阅源');
    if (draft.sources[idx].removable === false) {
      throw new Error('内置核心订阅源不可删除，可通过暂停开关停用');
    }
    if (draft.sources.length <= 1) {
      throw new Error('至少保留一个订阅源');
    }
    draft.sources.splice(idx, 1);
  });
}

function editRssSource(sources: RssFeedSourceConfig[], target: RssFeedSourceConfig, patch: {
  location?: string;
  name?: string;
  category?: RssFeedSourceConfig['category'];
  limited?: boolean;
}) {
  const locationChanged = patch.location !== undefined && patch.location !== target.location;
  if (locationChanged && sources.some(s => s.id !== target.id && s.location === patch.location)) {
    throw new Error('该订阅地址已被其他信源使用');
  }
  if (patch.location !== undefined) target.location = patch.location;
  if (patch.name?.trim()) target.name = cleanText(patch.name.trim(), 120);
  if (patch.category && RSS_CATEGORY_ORDER.includes(patch.category)) target.category = patch.category;
  if (typeof patch.limited === 'boolean') target.limited = patch.limited;
  else if (locationChanged) target.limited = false;
  if (!target.removable) target.customOverride = true;
  if (locationChanged) {
    target.status = target.enabled ? 'waiting' : 'paused';
    target.last_error = '';
  }
}

export async function updateRssSource(input: {
  sourceId: number;
  location?: string;
  name?: string;
  category?: RssFeedSourceConfig['category'];
  limited?: boolean;
  resetToDefault?: boolean;
}): Promise<RssFeedSourceConfig> {
  const store = await getRssStore();
  const current = store.sources.find((s) => s.id === input.sourceId);
  if (!current) throw new Error('未找到该 RSS 订阅源');

  if (input.resetToDefault) {
    const def = DEFAULT_RSS_SOURCES.find(
      (d) => d.key === current.key || d.id === current.id
    );
    if (!def) throw new Error('该订阅源没有内置默认配置');
    let updated!: RssFeedSourceConfig;
    await mutateRssStore((draft) => {
      const target = draft.sources.find((s) => s.id === input.sourceId);
      if (!target) throw new Error('未找到该 RSS 订阅源');
      target.location = def.location;
      target.limited = def.limited;
      target.customOverride = false;
      target.status = target.enabled ? 'waiting' : 'paused';
      target.last_error = '';
      updated = { ...target };
    });
    return updated;
  }

  const location = input.location?.trim() || undefined;
  if (location) {
    if (current.kind === 'url') validateRssFeedUrl(location);
    if (location !== current.location) await readAndParseFeed({ ...current, location, removable: true });
  }

  let updated!: RssFeedSourceConfig;
  await mutateRssStore((draft) => {
    const target = draft.sources.find((s) => s.id === input.sourceId);
    if (!target) throw new Error('未找到该 RSS 订阅源');
    editRssSource(draft.sources, target, { ...input, location });
    updated = { ...target };
  });

  return updated;
}

export async function saveRssEntryFullText(input: {
  day?: string;
  entryId: number;
  content: string;
  format?: 'html' | 'markdown' | 'plain';
}): Promise<RssEntryItem> {
  const raw = String(input.content || '').trim();
  if (raw.length < 20) {
    throw new Error('正文内容过短（至少 20 字），请粘贴完整的文章内容');
  }
  if (raw.length > 500_000) {
    throw new Error('正文内容超过单篇 500KB 上限');
  }

  let updatedEntry: RssEntryItem | null = null;
  await mutateRssStore((draft) => {
    const candidateDays =
      input.day && hasOwn(draft.editions, input.day)
        ? [input.day, ...Object.keys(draft.editions).filter((d) => d !== input.day)]
        : sortDatesDesc(Object.keys(draft.editions));

    for (const d of candidateDays) {
      const list = draft.editions[d];
      if (!Array.isArray(list)) continue;
      const found = list.find((e) => e.id === input.entryId);
      if (!found) continue;

      const md =
        input.format === 'plain'
          ? raw.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, MAX_RSS_BODY_CHARS)
          : htmlToReadableMarkdown(raw, found.url || undefined, MAX_RSS_BODY_CHARS);
      if (md.length < 20) {
        throw new Error('未能从内容中提取出有效正文文本');
      }
      const plain = stripTags(raw);
      const summaryText = smartCut(plain || md.replace(/!\[[^\]]*\]\([^)]+\)/g, ''), 620);
      const img = extractFirstImageFromMarkdown(md) || extractBestImageFromHtml(raw, found.url || undefined);

      found.body = md;
      found.body_format = 'markdown';
      if (summaryText.length > (found.summary || '').length) {
        found.summary = summaryText;
      }
      if (!found.image && img) {
        found.image = img;
      }
      found.full_text = true;
      found.limited = false;
      found.body_note = '已保存站内全文';
      if (isEmbodiedMatch(found.title, `${found.summary} ${plain}`, found.source)) {
        found.embodied = true;
      }
      updatedEntry = { ...found };
      break;
    }
  });

  if (!updatedEntry) {
    throw new Error('未找到对应的订阅文章条目');
  }
  return updatedEntry;
}

export async function upsertWechatClippedArticle(input: {
  url: string;
  title: string;
  accountName?: string;
  publishedAt?: string;
  coverImage?: string;
  contentHtml: string;
}): Promise<{
  mode: 'upgraded' | 'created';
  entry: RssEntryItem;
  sourceName: string;
  charCount: number;
  imageCount: number;
}> {
  const cleanUrl = safeUrl(input.url || '');
  if (!cleanUrl) {
    throw new Error('无效的微信文章链接');
  }
  const parsedUrl = new URL(cleanUrl);
  if (parsedUrl.hostname.toLowerCase() !== 'mp.weixin.qq.com') {
    throw new Error('仅支持同步 mp.weixin.qq.com 微信公众号文章');
  }

  const rawHtml = String(input.contentHtml || '').trim();
  if (rawHtml.length < 40) {
    throw new Error('文章正文内容过短，未检测到有效正文');
  }
  if (rawHtml.length > 900_000) {
    throw new Error('文章正文超过 900KB 上限');
  }

  const md = htmlToReadableMarkdown(rawHtml, cleanUrl, MAX_RSS_BODY_CHARS);
  const plain = stripTags(rawHtml);
  if (plain.length < 40 && md.length < 40) {
    throw new Error('未能从页面中提取出有效正文文本');
  }

  const cleanTitle = cleanText(input.title || '', 240) || smartCut(plain, 48) || '微信公众号文章';
  const cleanAccount = cleanText(input.accountName || '', 80);
  const summary = smartCut(plain || md.replace(/!\[[^\]]*\]\([^)]+\)/g, ''), 620);
  const cover =
    normalizeReadableImageUrl(input.coverImage) ||
    extractFirstImageFromMarkdown(md) ||
    extractBestImageFromHtml(rawHtml, cleanUrl);
  const imageCount = (md.match(/!\[[^\]]*\]\(https?:\/\/[^)\s]+\)/gi) || []).length;
  const charCount = plain.replace(/\s+/g, '').length;

  const targetCanon = canonicalRssUrl(cleanUrl);
  const targetNormTitle = titleKey(cleanTitle);
  const normAccount = normalizeWechatAccountName(cleanAccount);

  const parsedPub = parseLooseDate(input.publishedAt);
  const pubStr = parsedPub ? parsedPub.toISOString() : new Date().toISOString();
  const today = beijingDay();

  let resultMode: 'upgraded' | 'created' = 'created';
  let savedEntry: RssEntryItem | null = null;
  let resolvedSourceName = cleanAccount || '微信公众号剪藏';

  await mutateRssStore((draft) => {
    const archived = sortDatesDesc(Object.keys(draft.editions))
      .flatMap(day => draft.editions[day] || [])
      .filter(Boolean);
    const found = findArchivedArticle(
      archived,
      targetCanon,
      entry => canonicalRssUrl(entry.url),
      entry => !entry.full_text && Boolean(normAccount) && targetNormTitle.length >= 8 &&
        titleKey(entry.title) === targetNormTitle && normalizeWechatAccountName(entry.source) === normAccount
    );
    if (found) {
      if (!found.url) found.url = cleanUrl;
      found.body = md;
      found.body_format = 'markdown';
      if (summary.length >= (found.summary || '').length) {
        found.summary = summary;
      }
      if (!found.image && cover) {
        found.image = cover;
      }
      found.full_text = true;
      found.limited = false;
      found.body_note = '浏览器扩展已自动同步完整图文';
      if (isEmbodiedMatch(found.title, `${found.summary} ${plain}`, found.source)) {
        found.embodied = true;
      }
      resultMode = 'upgraded';
      savedEntry = { ...found };
      resolvedSourceName = found.source;
      return;
    }

    // 2. Otherwise match an existing WeChat source by account name, or fall back to a dedicated virtual clipper source
    let matchedSource = normAccount
      ? draft.sources.find((s) => {
          const sNorm = normalizeWechatAccountName(s.name);
          return (
            sNorm.length >= 2 &&
            (sNorm === normAccount || sNorm.includes(normAccount) || normAccount.includes(sNorm))
          );
        })
      : undefined;

    if (!matchedSource) {
      matchedSource = draft.sources.find((s) => s.key === 'rss-wechat-clipper');
    }
    if (!matchedSource) {
      const id = draft.nextSourceId++;
      matchedSource = {
        id,
        key: 'rss-wechat-clipper',
        kind: 'url',
        location: 'https://mp.weixin.qq.com/',
        name: '微信公众号全文剪藏',
        category: '阅读',
        enabled: false,
        limited: false,
        removable: true,
        status: 'paused',
        last_checked: '',
        last_error: '',
        entry_count: 0,
      };
      draft.sources.push(matchedSource);
    }

    resolvedSourceName = cleanAccount || matchedSource.name;
    const newItem: RssEntryItem = {
      id: draft.nextEntryId++,
      day: today,
      source_id: matchedSource.id,
      source: resolvedSourceName,
      category: matchedSource.category || '阅读',
      limited: false,
      title: cleanTitle,
      url: cleanUrl,
      summary: summary || cleanTitle,
      published: pubStr,
      publishedFromFeed: true,
      body: md,
      body_format: 'markdown',
      body_note: '浏览器扩展已自动同步完整图文',
      image: cover,
      full_text: true,
      embodied: isEmbodiedMatch(cleanTitle, `${summary} ${plain}`, resolvedSourceName),
    };

    const todayList = hasOwn(draft.editions, today) ? draft.editions[today] || [] : [];
    todayList.unshift(newItem);
    draft.editions[today] = todayList;
    matchedSource.entry_count = (matchedSource.entry_count || 0) + 1;
    if (targetCanon) {
      draft.seenKeys[`${matchedSource.id}:urlkey:${targetCanon}`] = today;
    }
    resultMode = 'created';
    savedEntry = { ...newItem };
  });

  if (!savedEntry) {
    throw new Error('保存公众号文章失败');
  }
  return {
    mode: resultMode,
    entry: savedEntry,
    sourceName: resolvedSourceName,
    charCount,
    imageCount,
  };
}

export async function applyWechatBridgeFeeds(
  feeds: Array<{
    name: string;
    feedUrl: string;
    matchSourceId?: number | null;
    category?: RssFeedSourceConfig['category'];
  }>
): Promise<{ upgraded: number; added: number; sourceIds: number[] }> {
  if (!Array.isArray(feeds) || feeds.length === 0) {
    throw new Error('请至少选择一个要接入的公众号订阅源');
  }
  if (feeds.length > 40) {
    throw new Error('单次最多批量接入 40 个订阅源');
  }

  const prepared = feeds.map(item => {
    const feedUrl = validateRssFeedUrl(item.feedUrl.trim());
    const name = item.name?.trim();
    return {
      feedUrl,
      name: name && safeUrl(name) !== feedUrl ? cleanText(name, 120) : new URL(feedUrl).hostname,
      matchSourceId: item.matchSourceId,
      category: item.category,
    };
  });
  let upgraded = 0;
  let added = 0;
  const sourceIds = new Set<number>();
  await mutateRssStore(draft => {
    const sourcesByUrl = new Map(draft.sources.filter(s => s.kind === 'url').map(s => [safeUrl(s.location), s]));
    for (const { feedUrl, name, category, matchSourceId } of prepared) {
      const byUrl = sourcesByUrl.get(feedUrl);
      const target = matchSourceId == null ? byUrl : draft.sources.find(s => s.id === matchSourceId);
      if (matchSourceId != null && !target) throw new Error('未找到匹配的 RSS 订阅源');
      if (byUrl && target !== byUrl) throw new Error('该订阅地址已被其他信源使用');
      if (target) {
        if (target.kind !== 'url') throw new Error('请选择 URL 类型的订阅源');
        if (!byUrl && sourceIds.has(target.id)) throw new Error('同一信源不能同时接入两个订阅地址');
        if (!byUrl || target.limited || !target.enabled) {
          const locationChanged = !byUrl;
          sourcesByUrl.delete(safeUrl(target.location));
          editRssSource(draft.sources, target, { location: feedUrl, limited: false });
          if (!target.enabled) {
            target.enabled = true;
            target.status = target.last_error ? 'error' : !locationChanged && target.last_checked ? 'ok' : 'waiting';
          }
          sourcesByUrl.set(feedUrl, target);
          upgraded++;
        }
        sourceIds.add(target.id);
        continue;
      }

      const id = draft.nextSourceId++;
      const source: RssFeedSourceConfig = {
        id,
        key: `rss-custom-${id}`,
        kind: 'url',
        location: feedUrl,
        name,
        category: category && RSS_CATEGORY_ORDER.includes(category) ? category : '阅读',
        enabled: true,
        limited: false,
        removable: true,
        recentBaseline: true,
        status: 'waiting',
        last_checked: '',
        last_error: '',
        entry_count: 0,
      };
      draft.sources.push(source);
      sourcesByUrl.set(feedUrl, source);
      added++;
      sourceIds.add(id);
    }
  });

  return {
    upgraded,
    added,
    sourceIds: [...sourceIds],
  };
}

export function buildRssMarkdown(
  day: string,
  entries: RssEntryItem[],
  sources: RssFeedSourceConfig[],
  pickedIndices?: number[],
  scope: RssScope = 'day'
): string {
  const total = entries.length;
  const selected =
    pickedIndices !== undefined
      ? [
          ...new Set(
            pickedIndices.filter(
              (i) => Number.isInteger(i) && i >= 0 && i < entries.length
            )
          ),
        ]
          .slice(0, 500)
          .map((i) => entries[i])
          .filter(Boolean)
      : entries;

  const lines: string[] = [scope === 'recent' ? `# RSS 近 14 日 · 截至 ${day}` : `# RSS 日报 · ${day}`, ''];
  if (pickedIndices !== undefined) {
    lines.push(`- 从本期 ${total} 篇中选出 ${selected.length} 篇`, '');
  } else {
    const activeSources = sources.filter((s) => s.enabled).length;
    lines.push(`- 收录 ${selected.length} 篇 · ${activeSources} 个启用订阅源`, '');
  }

  if (selected.length === 0) {
    lines.push('本期暂无收录条目。', '');
    return lines.join('\n');
  }

  const embodied = selected.filter((e) => e.embodied);
  if (embodied.length > 0) {
    lines.push('## ✦ 具身智能与人形机器人', '');
    for (const item of embodied) {
      lines.push(`- [${item.category}] ${mdSafeLink(item.title, item.url)}（${mdEscapeText(item.source)}）`);
    }
    lines.push('');
  }

  const byCategory = new Map<string, RssEntryItem[]>();
  for (const cat of RSS_CATEGORY_ORDER) {
    byCategory.set(cat, []);
  }
  for (const item of selected) {
    const bucket = byCategory.get(item.category) || [];
    bucket.push(item);
    byCategory.set(item.category, bucket);
  }

  for (const [cat, rows] of byCategory.entries()) {
    if (rows.length === 0) continue;
    lines.push(`## ${cat}`, '');
    for (const item of rows) {
      const parsedPub = item.published ? parseLooseDate(item.published) : null;
      const formattedPub = /^\d{4}-\d{2}-\d{2}$/.test(item.published)
        ? item.published
        : parsedPub
        ? formatBeijingDateTime(parsedPub)
        : item.published
        ? item.published.slice(0, 16)
        : '';
      lines.push(`### ${mdSafeLink(item.title, item.url)}`, '');
      lines.push(`- 来源 · ${mdEscapeText(item.source)}${formattedPub ? ` · ${formattedPub}` : ''}`);
      if (isLegacyOpenAlexDate(item, sources.find((source) => source.id === item.source_id)?.location)) {
        lines.push('- 缓存日期待核对');
      }
      const publication = getPreprintStatus(item.url, `${item.body}\n${item.body_note}\n${item.summary}`);
      if (publication) lines.push(`- 发表状态 · ${PREPRINT_STATUS_LABELS[publication]}`);
      if (item.body_note) {
        lines.push(`- 备注 · ${mdEscapeText(item.body_note)}`);
      }
      const prose = (item.body || item.summary || '').trim();
      if (prose) {
        lines.push('', prose);
      }
      lines.push('');
    }
  }

  return lines.join('\n').trim() + '\n';
}

export function recentRssEntries(editions: RssChannelStore['editions'], day: string): RssEntryItem[] {
  const cutoff = shiftDay(day, -13);
  const entries = sortDatesDesc(Object.keys(editions))
    .filter((date) => date >= cutoff && date <= day)
    .flatMap((date) => editions[date] || []);
  const seen = new Set<string>();
  return entries.filter((entry) => {
    const key = `${entry.source_id}:${rssArticleKey(entry.url) || entry.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).sort((a, b) =>
    ((parseLooseDate(b.published)?.getTime() ?? 0) - (parseLooseDate(a.published)?.getTime() ?? 0)) ||
    b.day.localeCompare(a.day)
  );
}

export async function getRssChannelView(
  requestedDay?: string | null,
  scope?: RssScope,
  includePrivateRssDetails = false
) {
  const store: RssChannelStore = await peekRssStore();
  const today = beijingDay();
  const dateKeys = sortDatesDesc(Object.keys(store.editions));
  const day = pickDisplayDay(dateKeys, requestedDay);
  const items = hasOwn(store.editions, day) ? store.editions[day] || [] : [];

  const dates = dateKeys.map((d) => ({
    day: d,
    count: distinctRssEntries(store.editions[d] || []).length,
  }));

  const visibleConfigs = includePrivateRssDetails ? store.sources : store.sources.map(publicRssSource);
  const sources: ChannelSourceStatus[] = visibleConfigs.map((s, index) => ({
    id: String(s.id),
    directorySourceId: getRssDirectorySourceId(s),
    rssKey: s.key,
    name: s.name,
    url: s.location,
    rule: s.limited
      ? '受限摘要订阅，仅展示提要'
      : 'RSS/Atom 全文抓取与 620 字摘录',
    category: s.category,
    limited: s.limited,
    enabled: s.enabled,
    removable: s.removable,
    state: !s.enabled ? 'paused' : s.status,
    stateLabel: !s.enabled
      ? '已暂停'
      : s.status === 'ok'
      ? '已检查'
      : s.status === 'baseline'
      ? '已建立基线'
      : s.status === 'error'
      ? '未采集'
      : '等待首次检查',
    detail: s.last_error || '',
    count: s.entry_count,
    lastCheckedAt: s.last_checked,
  }));

  const enabledCount = store.sources.filter((s) => s.enabled).length;
  const failedCount = store.sources.filter(
    (s) => s.enabled && (s.status === 'error' || (s.status as string) === 'unavailable')
  ).length;
  const latestRun = store.runs[0] || null;
  const lastRun =
    latestRun?.error && !includePrivateRssDetails
      ? { ...latestRun, error: sanitizePublicRssError(latestRun.error) }
      : latestRun;
  const runForDay = store.runs.find((r) => r.day === day) || null;
  let notice = '';
  if (runForDay?.failed) {
    notice = `${items.length ? `本期收录 ${items.length} 条。` : ''}有 ${runForDay.failed} 个源未采集，可在信源面板查看原因。`;
  } else if (items.length === 0 && dates.length === 0) {
    notice = '尚未采集本地 RSS 期次，点击右上角「立即检查」开始建立基线并收录今日条目。';
  } else if (items.length === 0 && day === today) {
    notice = runForDay
      ? runForDay.sourceIds
        ? `已检查本批 ${runForDay.sourceIds.length} 路订阅，暂无新增条目。`
        : `今日已完成检查，${enabledCount} 路订阅暂无新增条目。`
      : '今日尚未检查本地 RSS 订阅，点击右上角「立即检查」或查看右侧往期日报。';
  }

  const recentItems = recentRssEntries(store.editions, scope ? day : dateKeys[0] || today);

  return {
    today,
    day,
    dates,
    sources,
    lastRun,
    failedCount,
    notice,
    report: {
      day,
      items: scope === 'recent' ? recentItems : items,
      ...(scope ? {} : { sources: visibleConfigs }),
      last: lastRun,
    },
    extras: scope
      ? { rssScope: scope, dayCount: distinctRssEntries(items).length, recentCount: distinctRssEntries(recentItems).length }
      : { recentItems },
    markdown: !scope && items.length > 0 ? buildRssMarkdown(day, items, store.sources) : '',
  };
}
