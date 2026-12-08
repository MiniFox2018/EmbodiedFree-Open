import type {
  ChannelSourceStatus,
  NewsEdition,
  NewsItem,
  NewsLink,
  NewsSourceRun,
} from '../types';
import {
  beijingDay,
  cleanText,
  decodeNextFlightStream,
  extractJsonValueAt,
  formatOnBeijingDay,
  isEmbodiedMatch,
  mdEscapeText,
  mdSafeLink,
  parseFeedDocument,
  parseLooseDate,
  safeFetchJson,
  safeFetchText,
  safeUrl,
  shiftDay,
  titleKey,
  urlKey,
  xmlFind,
  xmlFindAll,
  xmlText,
  parseXmlTree,
  type ParsedFeed,
} from '../html-xml';
import { NEWS_SOURCES } from '../data/sources-catalog';
import {
  getNewsStore,
  peekNewsStore,
  togglePausedChannelSource,
  hasOwn,
  isCollectionDay,
  mutateNewsStore,
  pickDisplayDay,
  pruneEditionsMap,
  sortDatesDesc,
} from '../store';

const FEEDS: Record<string, string> = {
  tc: 'https://techcrunch.com/category/robotics/feed/',
  robohub: 'https://robohub.org/feed/',
  e27: 'https://roboticsandautomationnews.com/feed/',
};

const HN_FEEDS = [
  'https://hnrss.org/frontpage',
  'https://news.ycombinator.com/rss',
];

const VISUAL_CAPITALIST_FEED = 'https://www.visualcapitalist.com/feed/';
const BUILT_IN_NEWS_FEEDS = new Set([...Object.values(FEEDS), ...HN_FEEDS, VISUAL_CAPITALIST_FEED]);

function mkItem(partial: Omit<NewsItem, 'source_name' | 'embodied'>): NewsItem {
  const sourceName =
    NEWS_SOURCES.find((s) => s.id === partial.source)?.name || partial.source;
  const embodied = isEmbodiedMatch(partial.title, partial.summary, sourceName);
  return {
    ...partial,
    source_name: sourceName,
    embodied,
  };
}

function mkRunResult(
  sourceId: string,
  items: NewsItem[],
  detail = '',
  limited = false
): { run: NewsSourceRun; items: NewsItem[] } {
  const def = NEWS_SOURCES.find((s) => s.id === sourceId);
  const state: NewsSourceRun['state'] =
    items.length > 0 ? (limited ? 'limited' : 'ok') : limited ? 'limited' : 'empty';
  return {
    run: {
      id: sourceId,
      name: def?.name || sourceId,
      url: def?.url || '',
      rule: def?.rule || '',
      state,
      detail: detail || (items.length > 0 ? `采集到 ${items.length} 条` : '目标当日暂无公开条目'),
      count: items.length,
    },
    items,
  };
}

/* ---------------- 1. Generic RSS Feeds (tc, robohub, ars, e27, hn) ---------------- */

const MEDIA_LOOKBACK_DAYS = 7;

function isMediaSection(section: NewsItem['section']): boolean {
  return section === 'report' || section === 'video' || section === 'podcast';
}

const ROLLING_ROBOTICS_SOURCES = new Set(['e27', 'tc', 'robohub']);

export function newsPublicationDate(item: Pick<NewsItem, 'published_at' | 'when'>): Date | null {
  const legacy = item.when?.split(/\s+·\s+/)[0]?.trim();
  return parseLooseDate(item.published_at) ||
    (/^\d{4}-\d{2}-\d{2}\b/.test(legacy || '') ? parseLooseDate(legacy) : null);
}

/** URLs already stored on an earlier day, so a later check can fill gaps without repeating them. */
function earlierNewsUrls(
  editions: Record<string, NewsEdition | undefined> | undefined,
  sourceId: string,
  day: string
): Set<string> {
  const urls = new Set<string>();
  for (const [editionDay, edition] of Object.entries(editions || {})) {
    if (editionDay >= day) continue;
    for (const item of edition?.items || []) {
      if (item?.source === sourceId && item.url) urls.add(urlKey(item.url));
    }
  }
  return urls;
}

interface PublicPodcastEpisode {
  eid?: string;
  pid?: string;
  title?: string;
  description?: string;
  pubDate?: string;
  isPrivateMedia?: boolean;
}

async function readNewsFeed(feedUrl: string): Promise<ParsedFeed> {
  const raw = await safeFetchText(feedUrl, {
    timeoutMs: 25_000,
    trustProxyDns: BUILT_IN_NEWS_FEEDS.has(feedUrl),
  });
  const program = /^https:\/\/www\.xiaoyuzhoufm\.com\/podcast\/([a-f0-9]{24})$/i.exec(feedUrl);
  if (program) {
    const serialized = raw.match(/<script\b[^>]*\bid=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i)?.[1];
    if (!serialized) throw new Error('节目页没有返回公开单集列表');
    const response = JSON.parse(serialized) as {
      props?: { pageProps?: { podcast?: { pid?: string; title?: string; episodes?: PublicPodcastEpisode[] } } };
    };
    const podcast = response.props?.pageProps?.podcast;
    if (podcast?.pid !== program[1] || !Array.isArray(podcast.episodes)) {
      throw new Error('节目页未返回对应节目的公开单集列表');
    }
    const items = podcast.episodes.flatMap((episode) => {
      if (!episode || episode.pid !== program[1] || episode.isPrivateMedia ||
          typeof episode.eid !== 'string' || !/^[a-f0-9]{24}$/i.test(episode.eid) ||
          typeof episode.title !== 'string' || typeof episode.pubDate !== 'string' ||
          !parseLooseDate(episode.pubDate)) return [];
      const url = `https://www.xiaoyuzhoufm.com/episode/${episode.eid}`;
      return [{
        url,
        guid: url,
        title: episode.title,
        publishedRaw: episode.pubDate,
        summaryRaw: typeof episode.description === 'string' ? episode.description : '',
        contentHtml: '',
        categories: [],
        image: '',
      }];
    });
    return { format: 'json', title: podcast.title || '', items };
  }

  const parsed = parseFeedDocument(raw, feedUrl);
  if (parsed.format === 'unknown') throw new Error('上游未返回可识别的订阅格式');
  return parsed;
}

async function collectRssFeedSource(
  sourceId: string,
  feedUrl: string,
  day: string,
  section: NewsItem['section'] = 'tech',
  seenUrls?: Set<string>
): Promise<{ run: NewsSourceRun; items: NewsItem[] }> {
  let readUrl = feedUrl;
  let parsed: ParsedFeed;
  try {
    parsed = await readNewsFeed(readUrl);
  } catch (err) {
    if (sourceId !== 'visual-capitalist') throw err;
    readUrl = VISUAL_CAPITALIST_FEED;
    parsed = await readNewsFeed(readUrl);
  }
  const items: NewsItem[] = [];
  const dates: string[] = [];
  let undated = 0;

  for (let i = 0; i < parsed.items.length; i++) {
    const row = parsed.items[i];
    if (!row.publishedRaw) {
      undated++;
      continue;
    }
    const dt = parseLooseDate(row.publishedRaw);
    if (!dt) {
      undated++;
      continue;
    }
    const itemDay = beijingDay(dt);
    dates.push(itemDay);
    const allowRecentRoboticsWindow =
      ROLLING_ROBOTICS_SOURCES.has(sourceId) &&
      itemDay >= shiftDay(day, -3) &&
      itemDay <= day;
    const inMediaWindow =
      isMediaSection(section) &&
      itemDay >= shiftDay(day, -MEDIA_LOOKBACK_DAYS) &&
      itemDay <= day;
    const when =
      formatOnBeijingDay(row.publishedRaw, day) ||
      (allowRecentRoboticsWindow || inMediaWindow ? formatOnBeijingDay(row.publishedRaw, itemDay) : '');
    if (!when) continue;

    const bodyText = row.contentHtml || row.summaryRaw;

    const title = cleanText(row.title, 250);
    const url = safeUrl(row.url);
    if (!title || !url) continue;
    if (seenUrls?.has(urlKey(url))) continue;

    items.push(
      mkItem({
        key: `${sourceId}:${urlKey(url)}`,
        source: sourceId,
        section,
        title,
        url,
        summary: cleanText(bodyText, 1000),
        note: '',
        when,
        published_at: dt.toISOString(),
        rank: i + 1,
        score: 0,
        source_url: readUrl,
        links: [],
      })
    );
  }

  const minDate = dates.length > 0 ? [...dates].sort()[0] : '';
  const truncated = Boolean(minDate && minDate > day);
  if (truncated) {
    return mkRunResult(sourceId, items, `订阅仅保留最新条目，最早可见日期 ${minDate}。`, true);
  }
  const detail =
    undated > 0 && items.length === 0
      ? `跳过 ${undated} 条无可用日期记录。`
      : isMediaSection(section)
        ? `近 ${MEDIA_LOOKBACK_DAYS} 日收录 ${items.length} 条。`
        : `按发布时间收录该日 ${items.length} 条。`;
  return mkRunResult(sourceId, items, detail, undated > 0 && items.length === 0);
}

async function collectHn(day: string) {
  try {
    return await collectRssFeedSource('hn', HN_FEEDS[0], day);
  } catch {
    const res = await collectRssFeedSource('hn', HN_FEEDS[1], day);
    res.run.detail = `hnrss 不可用，改用官方订阅。${res.run.detail}`;
    return res;
  }
}

/* ---------------- 2. Papers with Code ---------------- */

interface PwcRow {
  id?: string | number;
  paper_id?: string;
  arxiv_id?: string;
  title?: string;
  abstract?: string;
  tldr?: string;
  published?: string;
  date_published?: string;
  url_abs?: string;
  source_url?: string;
  authors?: string[];
  repository?: { url?: string };
}

async function collectPwc(day: string) {
  const [recent, trending] = await Promise.all([
    safeFetchJson<PwcRow[]>('https://paperswithcode.co/api/v1/papers/recent?limit=20', {
      timeoutMs: 20000,
      retries: 2,
    }),
    safeFetchJson<PwcRow[]>('https://paperswithcode.co/api/v1/papers/trending?limit=20', {
      timeoutMs: 20000,
      retries: 2,
    }),
  ]);
  const live = day === beijingDay();
  const cutoff = shiftDay(day, -13);
  const items: NewsItem[] = [];

  for (const [label, rows, keep] of [
    ['最新', recent, false] as const,
    ['热门', trending, live] as const,
  ]) {
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      const pub = row.published || row.date_published || '';
      const publishedAt = parseLooseDate(pub);
      if (!publishedAt || beijingDay(publishedAt) < cutoff || beijingDay(publishedAt) > day) continue;
      let when = pub ? formatOnBeijingDay(String(pub), day) : '';
      if (!when) {
        if (!keep) continue;
        when = pub ? `${String(pub).slice(0, 10)} · 论文发布日` : '热门榜';
      }
      const aid = String(row.arxiv_id || '');
      const m = aid.match(/^(\d{4}\.\d{4,5})(?:v\d+)?$/);
      const url =
        safeUrl(row.url_abs || row.source_url) ||
        (m ? `https://arxiv.org/abs/${m[1]}` : '');
      const title = cleanText(row.title, 250);
      if (!title || !url) continue;
      const links: NewsLink[] = safeUrl(row.repository?.url)
        ? [{ label: '代码', url: safeUrl(row.repository!.url) }]
        : [];
      const authors = (row.authors || []).slice(0, 5).map((a) => cleanText(a, 45)).filter(Boolean);
      const note =
        label +
        (authors.length > 0
          ? ` · 作者：${authors.join('、')}${(row.authors?.length || 0) > 5 ? ' 等' : ''}`
          : '');
      const pid = String(row.id || row.paper_id || '');
      items.push(
        mkItem({
          key: `pwc:${label}:${m ? m[1] : pid || titleKey(title).slice(0, 48)}`,
          source: 'pwc',
          section: 'papers',
          title,
          url,
          summary: cleanText(row.abstract || row.tldr, 3000),
          note,
          when,
          published_at: publishedAt.toISOString(),
          rank: items.length + 1,
          score: 0,
          source_url: pid ? `https://paperswithcode.co/paper/${pid}` : '',
          links,
        })
      );
    }
  }
  return mkRunResult('pwc', items, 'recent 与 trending 各 20 条，匹配日期/当日热门榜保留。');
}

/* ---------------- 6. alphaXiv + arXiv API Enrichment ---------------- */

async function fetchArxivMeta(ids: string[]): Promise<
  Record<string, { title: string; summary: string; published: string; authors: string[] }>
> {
  const uniqueBase = Array.from(
    new Set(
      ids
        .map((id) => id.match(/^(\d{4}\.\d{4,5})(?:v\d+)?$/)?.[1])
        .filter((x): x is string => Boolean(x))
    )
  );
  const out: Record<string, { title: string; summary: string; published: string; authors: string[] }> = {};
  for (let i = 0; i < uniqueBase.length; i += 50) {
    const chunk = uniqueBase.slice(i, i + 50);
    try {
      const rawXml = await safeFetchText(
        `https://export.arxiv.org/api/query?id_list=${chunk.join(',')}&max_results=${chunk.length}`,
        {
          timeoutMs: 25000,
          trustProxyDns: true,
          headers: {
            'User-Agent': 'EmbodiedFree/0.9 (https://embodiedfree.org; mailto:open@embodiedfree.org)',
          },
        }
      );
      const tree = parseXmlTree(rawXml);
      const feed = tree.children.find((c) => c.localTag === 'feed') || tree;
      for (const entry of xmlFindAll(feed, 'entry')) {
        const title = cleanText(xmlText(entry, 'title'), 250);
        if (!title || title.toLowerCase() === 'error') continue;
        const idStr = xmlText(entry, 'id');
        const hit = idStr.match(/(\d{4}\.\d{4,5})/);
        if (!hit) continue;
        const authors = xmlFindAll(entry, 'author')
          .map((a) => cleanText(xmlText(a, 'name'), 48))
          .filter(Boolean);
        out[hit[1]] = {
          title,
          summary: cleanText(xmlText(entry, 'summary'), 3000),
          published: xmlText(entry, 'published'),
          authors,
        };
      }
    } catch {
      break;
    }
  }
  return out;
}

interface AlphaV3Paper {
  universal_paper_id?: string;
  paperId?: string;
  title?: string;
  abstract?: string;
  feed_description?: string;
  paper_summary?: { summary?: string; feedDescription?: string };
  publication_date?: string;
  first_publication_date?: string;
  github_url?: string | null;
  topics?: string[];
  organization_info?: Array<{ name?: string }>;
  authors?: Array<{ full_name?: string; name?: string }>;
  full_authors?: Array<{ full_name?: string; name?: string }>;
  metrics?: { public_total_votes?: number; total_votes?: number };
}

async function collectAlpha(day: string) {
  const live = day === beijingDay();
  const v3Urls = [
    'https://api.alphaxiv.org/papers/v3/feed?pageNum=0&pageSize=25&sort=Hot&interval=3%20Days',
    'https://api.alphaxiv.org/papers/v3/feed?pageNum=0&pageSize=25&sort=Hot&interval=7%20Days',
  ];

  let v3Papers: AlphaV3Paper[] = [];
  for (const endpoint of v3Urls) {
    try {
      const res = await safeFetchJson<{ papers?: AlphaV3Paper[] }>(endpoint, {
        timeoutMs: 18000,
        retries: 1,
      });
      if (Array.isArray(res.papers) && res.papers.length > 0) {
        v3Papers = res.papers;
        break;
      }
    } catch {
      // try next interval or HTML fallback
    }
  }

  if (v3Papers.length > 0) {
    const seenIds = new Set<string>();
    const items: NewsItem[] = [];
    for (const p of v3Papers) {
      const rawId = String(p.universal_paper_id || p.paperId || '').trim();
      const baseId = rawId.replace(/v\d+$/, '');
      const title = cleanText(p.title, 250);
      if (!baseId || !title || seenIds.has(baseId)) continue;
      seenIds.add(baseId);

      const pub = String(p.publication_date || p.first_publication_date || '');
      let when = pub ? formatOnBeijingDay(pub, day) : '';
      if (!when) {
        if (!live) continue;
        when = pub ? `${pub.slice(0, 10)} · 论文发布日` : 'alphaXiv 热榜';
      }

      const authors = (p.authors || p.full_authors || [])
        .map((a) => cleanText(a.full_name || a.name, 48))
        .filter(Boolean)
        .slice(0, 4);
      const orgs = (p.organization_info || [])
        .map((o) => cleanText(o.name, 40))
        .filter(Boolean)
        .slice(0, 2);
      const votes = Number(p.metrics?.public_total_votes ?? p.metrics?.total_votes ?? 0);
      const noteParts = ['alphaXiv Hot'];
      if (orgs.length > 0) noteParts.push(orgs.join(' / '));
      if (authors.length > 0) noteParts.push(`作者：${authors.join('、')}`);

      const summary = cleanText(
        p.paper_summary?.summary || p.feed_description || p.abstract,
        3000
      );
      const links: NewsLink[] = [{ label: 'arXiv 原文', url: `https://arxiv.org/abs/${baseId}` }];
      const codeUrl = safeUrl(p.github_url);
      if (codeUrl) links.unshift({ label: '代码', url: codeUrl });

      items.push(
        mkItem({
          key: `paper:${baseId}`,
          source: 'alpha',
          section: 'papers',
          title,
          url: `https://www.alphaxiv.org/abs/${rawId || baseId}`,
          summary,
          note: noteParts.join(' · '),
          when,
          published_at: parseLooseDate(pub)?.toISOString(),
          rank: items.length + 1,
          score: votes,
          source_url: '',
          links,
        })
      );
    }

    return mkRunResult('alpha', items, `alphaXiv Hot Feed 收录 ${items.length} 篇热门论文。`);
  }

  // Fallback: scrape homepage /abs/<id> and enrich via arXiv API
  const seen = new Map<string, Set<string>>();
  const html = await safeFetchText('https://www.alphaxiv.org/', { timeoutMs: 14000, retries: 1 });
  for (const hit of html.matchAll(/\/abs\/(\d{4}\.\d{4,5})/g)) {
    const set = seen.get(hit[1]) || new Set<string>();
    set.add('alphaXiv 首页');
    seen.set(hit[1], set);
    if (seen.size >= 30) break;
  }

  const feedRows = [...seen.entries()].map(([id, feeds]) => ({ id, feeds: [...feeds] }));
  if (feedRows.length === 0) {
    return mkRunResult('alpha', [], '未从 alphaXiv 获取到公开论文 ID。', true);
  }

  const meta = await fetchArxivMeta(feedRows.map((r) => r.id));
  if (Object.keys(meta).length === 0) {
    return mkRunResult('alpha', [], 'alphaXiv 返回了论文 ID，暂时无法核对 arXiv 元数据。', true);
  }
  const items: NewsItem[] = [];

  for (const row of feedRows) {
    const baseId = row.id.replace(/v\d+$/, '');
    const info = meta[baseId];
    if (!info) continue;
    let when = formatOnBeijingDay(info.published, day);
    if (!when) {
      if (!live) continue;
      when = info.published ? `${info.published.slice(0, 10)} · 论文发布日` : '当日热榜';
    }
    const authors = info.authors.slice(0, 4);
    const note =
      row.feeds.join(' · ') + (authors.length > 0 ? ` · 作者：${authors.join('、')}` : '');
    items.push(
      mkItem({
        key: `paper:${baseId}`,
        source: 'alpha',
        section: 'papers',
        title: info.title,
        url: `https://www.alphaxiv.org/abs/${row.id}`,
        summary: info.summary,
        note,
        when,
        published_at: parseLooseDate(info.published)?.toISOString(),
        rank: items.length + 1,
        score: 0,
        source_url: '',
        links: [{ label: 'arXiv 原文', url: `https://arxiv.org/abs/${baseId}` }],
      })
    );
  }

  return mkRunResult('alpha', items, 'alphaXiv 公开榜结合 arXiv API 元数据收录。');
}

/* ---------------- 6b. arXiv cs.RO Daily Submissions & Robotics Surveys ---------------- */

const EMBODIED_PRIORITY_RE =
  /\b(?:vla|vision-language-action|humanoid|biped|quadruped|legged|dexterous|tactile|loco-manipulation|manipulation|locomotion|whole-body|diffusion\s*policy|imitation|sim-to-real|sim2real|teleoperation|world\s*model|slam|3d\s*scene\s*graph|ros\s*2|mujoco|isaac)\b/i;

function parseArxivQueryEntries(xmlRaw: string) {
  const tree = parseXmlTree(xmlRaw);
  const feedNode = xmlFind(tree, 'feed') || tree;
  return xmlFindAll(feedNode, 'entry')
    .map((entry) => {
      const rawId = xmlText(entry, 'id').trim();
      const m = rawId.match(/arxiv\.org\/abs\/([^?\s#]+)/i);
      const arxivId = m ? m[1].replace(/v\d+$/, '') : '';
      const title = cleanText(xmlText(entry, 'title'), 260);
      const summary = cleanText(xmlText(entry, 'summary'), 2600);
      const comment = cleanText(xmlText(entry, 'comment'), 200);
      const published = xmlText(entry, 'published').trim() || xmlText(entry, 'updated').trim();
      const authors = xmlFindAll(entry, 'author')
        .map((a) => cleanText(xmlText(a, 'name'), 50))
        .filter(Boolean);
      const ghMatch = `${comment} ${summary}`.match(
        /https?:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+/i
      );
      const githubUrl = ghMatch ? safeUrl(ghMatch[0].replace(/[.,;)]+$/, '')) : '';
      return { arxivId, title, summary, comment, published, authors, githubUrl };
    })
    .filter((e) => Boolean(e.arxivId && e.title && !/^error$/i.test(e.title)));
}

async function collectArxivRo(day: string) {
  const live = day === beijingDay();
  const queryUrl =
    'https://export.arxiv.org/api/query?search_query=cat:cs.RO&sortBy=submittedDate&sortOrder=descending&max_results=35';
  let entries: ReturnType<typeof parseArxivQueryEntries> = [];
  let apiError: unknown = null;
  try {
    entries = parseArxivQueryEntries(
      await safeFetchText(queryUrl, {
        timeoutMs: 25000,
        retries: 1,
        trustProxyDns: true,
        headers: {
          'User-Agent': 'EmbodiedFree/0.9 (https://embodiedfree.org; mailto:open@embodiedfree.org)',
        },
      })
    );
  } catch (err) {
    apiError = err;
    if (!live) throw err;
  }

  if (entries.length === 0 && live) {
    try {
      const rssRaw = await safeFetchText('https://rss.arxiv.org/rss/cs.RO', {
        timeoutMs: 18000,
        retries: 1,
        trustProxyDns: true,
      });
      const parsed = parseFeedDocument(rssRaw, 'https://rss.arxiv.org/rss/cs.RO');
      entries = parsed.items
        .map((it) => {
          const m = it.url.match(/arxiv\.org\/abs\/([^?\s#]+)/i);
          const arxivId = m ? m[1].replace(/v\d+$/, '') : '';
          const summary = cleanText(it.summaryRaw || it.contentHtml, 2400);
          const ghMatch = summary.match(
            /https?:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+/i
          );
          return {
            arxivId,
            title: cleanText(it.title, 260),
            summary,
            comment: '',
            published: it.publishedRaw,
            authors: [] as string[],
            githubUrl: ghMatch ? safeUrl(ghMatch[0].replace(/[.,;)]+$/, '')) : '',
          };
        })
        .filter((e) => Boolean(e.arxivId && e.title));
    } catch (rssErr) {
      if (apiError) throw apiError;
      throw rssErr;
    }
    if (entries.length === 0 && apiError) {
      throw apiError;
    }
  }

  // Score entries so VLA / Humanoid / Dexterous / Open-Source Code papers surface first
  const scored = entries
    .filter((e) => {
      const published = parseLooseDate(e.published);
      return published && (live ? beijingDay(published) <= day : beijingDay(published) === day);
    })
    .map((e, idx) => {
      let priority = 0;
      if (e.githubUrl) priority += 30;
      if (EMBODIED_PRIORITY_RE.test(`${e.title} ${e.summary}`)) priority += 20;
      if (/\b(?:RSS|CoRL|ICRA|IROS|Humanoids|CVPR|NeurIPS|ICLR)\b/i.test(e.comment)) {
        priority += 25;
      }
      return { e, idx, priority };
    })
    .sort((a, b) => (b.priority !== a.priority ? b.priority - a.priority : a.idx - b.idx));

  const items: NewsItem[] = [];
  for (const { e, priority } of scored.slice(0, 20)) {
    const links: NewsLink[] = [
      { label: 'PDF 全文', url: `https://arxiv.org/pdf/${e.arxivId}` },
    ];
    if (e.githubUrl) {
      links.unshift({ label: 'GitHub 代码', url: e.githubUrl });
    }
    const noteParts = ['arXiv cs.RO'];
    if (e.comment) noteParts.push(`备注：${e.comment}`);
    if (e.authors.length > 0) {
      noteParts.push(`作者：${e.authors.slice(0, 4).join('、')}`);
    }
    const item = mkItem({
      key: `arxiv-ro:${e.arxivId}`,
      source: 'arxiv-ro',
      section: 'papers',
      title: e.title,
      url: `https://arxiv.org/abs/${e.arxivId}`,
      summary: e.summary,
      note: noteParts.join(' · '),
      when: e.published ? `${e.published.slice(0, 10)} · cs.RO 新投` : '发布日期未知',
      published_at: parseLooseDate(e.published)?.toISOString(),
      rank: items.length + 1,
      score: priority,
      source_url: 'https://arxiv.org/list/cs.RO/recent',
      links,
    });
    item.embodied = true;
    items.push(item);
  }

  return mkRunResult('arxiv-ro', items, `arXiv cs.RO 最新精选收录 ${items.length} 篇机器人论文。`);
}

interface HfDailyPaperRow {
  publishedAt?: string;
  title?: string;
  paper?: {
    id?: string;
    title?: string;
    summary?: string;
    publishedAt?: string;
    upvotes?: number;
    githubRepo?: string | null;
    projectPage?: string | null;
    authors?: Array<{ name?: string }>;
  };
}

async function collectHfPapers(day: string) {
  const live = day === beijingDay();
  try {
    const hfUrl = live
      ? 'https://huggingface.co/api/daily_papers?limit=40'
      : `https://huggingface.co/api/daily_papers?date=${encodeURIComponent(day)}&limit=40`;
    const rows = await safeFetchJson<HfDailyPaperRow[]>(hfUrl, {
      timeoutMs: 25_000,
      retries: 1,
      trustProxyDns: true,
    });
    if (Array.isArray(rows) && rows.length > 0) {
      const scored = rows
        .map((r, idx) => {
          const p = r.paper || {};
          const arxivId = String(p.id || '').trim().replace(/v\d+$/, '');
          const title = cleanText(p.title || r.title || '', 260);
          const summary = cleanText(p.summary || '', 2600);
          const upvotes = Number(p.upvotes || 0);
          const githubUrl = safeUrl(p.githubRepo || '');
          const projectUrl = safeUrl(p.projectPage || '');
          const authors = (p.authors || [])
            .map((a) => cleanText(a.name || '', 48))
            .filter(Boolean);
          const published = String(p.publishedAt || '');
          const isEmb = isEmbodiedMatch(title, summary, '');
          const priority = (isEmb ? 100 : 0) + (githubUrl ? 25 : 0) + Math.min(upvotes, 80);
          return { arxivId, title, summary, upvotes, githubUrl, projectUrl, authors, published, isEmb, priority, idx };
        })
        .filter((x) => Boolean(x.arxivId && x.title))
        .sort((a, b) => (b.priority !== a.priority ? b.priority - a.priority : a.idx - b.idx));

      const items: NewsItem[] = [];
      for (const e of scored.slice(0, 20)) {
        const links: NewsLink[] = [
          { label: 'arXiv PDF', url: `https://arxiv.org/pdf/${e.arxivId}` },
        ];
        if (e.projectUrl) links.unshift({ label: 'Project', url: e.projectUrl });
        if (e.githubUrl) links.unshift({ label: 'GitHub 代码', url: e.githubUrl });
        const noteParts = [e.isEmb ? '🤗 HF 具身热文' : '🤗 HF Daily Papers'];
        if (e.upvotes > 0) noteParts.push(`👍 ${e.upvotes}`);
        if (e.authors.length > 0) noteParts.push(`作者：${e.authors.slice(0, 4).join('、')}`);
        const item = mkItem({
          key: `hf-papers:${e.arxivId}`,
          source: 'hf-papers',
          section: 'papers',
          title: e.title,
          url: `https://arxiv.org/abs/${e.arxivId}`,
          summary: e.summary,
          note: noteParts.join(' · '),
          when: e.published ? `${e.published.slice(0, 10)} · HF 热榜` : '发布日期未知 · HF Papers',
          published_at: parseLooseDate(e.published)?.toISOString(),
          rank: items.length + 1,
          score: e.upvotes,
          source_url: 'https://huggingface.co/papers',
          links,
        });
        item.embodied = e.isEmb;
        items.push(item);
      }

      if (items.length > 0) {
        const embCnt = items.filter((x) => x.embodied).length;
        return mkRunResult(
          'hf-papers',
          items,
          `Hugging Face Daily Papers 收录 ${items.length} 篇（含具身与机器人热文 ${embCnt} 篇）。`
        );
      }
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Hugging Face Daily Papers 暂时读不到（${message}）`);
  }

  return mkRunResult('hf-papers', [], 'Hugging Face Daily Papers 这次没有返回论文。');
}

/* ---------------- Orchestrator & Snapshot Retention ---------------- */

const CATALOG_PAPER_COLLECTORS: Record<string, (day: string) => Promise<{ run: NewsSourceRun; items: NewsItem[] }>> = {
  'rss-arxiv-ro': collectArxivRo,
  'rss-hf-papers': collectHfPapers,
  'rss-pwc': collectPwc,
  'rss-alphaxiv': collectAlpha,
};

export async function collectCatalogPaperItems(sourceKey: string, day: string): Promise<NewsItem[]> {
  const collect = CATALOG_PAPER_COLLECTORS[sourceKey];
  if (!collect) throw new Error(`未知论文信源: ${sourceKey}`);
  const { run, items } = await collect(day);
  if (run.state === 'limited' || run.state === 'unavailable') {
    throw new Error(run.detail);
  }
  return items;
}

async function collectOneNewsSource(sourceId: string, day: string, seenUrls?: Set<string>) {
  switch (sourceId) {
    case 'tc':
    case 'robohub':
    case 'ars':
    case 'e27':
      return collectRssFeedSource(sourceId, FEEDS[sourceId], day, 'tech', seenUrls);
    case 'hn':
      return collectHn(day);
    default: {
      const feed = FEEDS[sourceId];
      const section = NEWS_SOURCES.find((source) => source.id === sourceId)?.section;
      if (feed && section) return collectRssFeedSource(sourceId, feed, day, section, seenUrls);
      throw new Error(`未知 NewsBot 信源: ${sourceId}`);
    }
  }
}

export async function runNewsCollection(options: { targetDay?: string; automatic?: boolean } = {}): Promise<{
  day: string;
  count: number;
  failed: number;
}> {
  if (options.targetDay !== undefined && !isCollectionDay(options.targetDay)) {
    throw new Error('采集日期必须为 YYYY-MM-DD 且不能晚于北京时间今天');
  }
  const day = options.targetDay || beijingDay();
  const store = await getNewsStore();
  const pausedSet = new Set(store.paused);
  const previousEdition = hasOwn(store.editions, day) ? store.editions[day] : undefined;
  const nowIso = new Date().toISOString();

  const settled = await Promise.all(
    NEWS_SOURCES.map(async (def) => {
      if (pausedSet.has(def.id)) {
        return {
          id: def.id,
          ok: true,
          run: {
            id: def.id,
            name: def.name,
            url: def.url,
            rule: def.rule,
            state: 'paused' as const,
            detail: '已在信源页暂停。',
            count: 0,
          },
          items: [] as NewsItem[],
        };
      }

      try {
        const seenUrls = isMediaSection(def.section) || ROLLING_ROBOTICS_SOURCES.has(def.id)
          ? earlierNewsUrls(store.editions, def.id, day)
          : undefined;
        const res = await collectOneNewsSource(def.id, day, seenUrls);
        return { id: def.id, ok: res.run.state !== 'limited', ...res };
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        // Snapshot retention rule: never overwrite non-empty today's items from same source on transient failure
        const priorItems = (previousEdition?.items || []).filter((it) => it.source === def.id);
        if (priorItems.length > 0) {
          return {
            id: def.id,
            ok: false,
            run: {
              id: def.id,
              name: def.name,
              url: def.url,
              rule: def.rule,
              state: 'retained' as const,
              detail: `本次读取失败（${errMsg}），沿用当日已保存的 ${priorItems.length} 条。`,
              count: priorItems.length,
            },
            items: priorItems,
          };
        }
        return {
          id: def.id,
          ok: false,
          run: {
            id: def.id,
            name: def.name,
            url: def.url,
            rule: def.rule,
            state: 'unavailable' as const,
            detail: errMsg,
            count: 0,
          },
          items: [] as NewsItem[],
        };
      }
    })
  );

  const failed = settled.filter((p) => !p.ok).length;
  let count = 0;
  await mutateNewsStore((draft) => {
    const prev = hasOwn(draft.editions, day) ? draft.editions[day] : undefined;
    const allowedSourceIds = new Set(NEWS_SOURCES.map((s) => s.id));
    const itemsByKey = new Map<string, NewsItem>();
    for (const item of [...(prev?.items || []), ...settled.flatMap((part) => part.items)]) {
      if (!allowedSourceIds.has(item.source)) continue;
      if (!isEmbodiedMatch(item.title, item.summary, item.source_name)) continue;
      itemsByKey.set(`${item.source}:${urlKey(item.url) || item.key}`, { ...item, embodied: true });
    }
    const items = [...itemsByKey.values()];
    count = items.length;
    draft.editions[day] = { day, generated_at: nowIso, items, sources: settled.map((s) => s.run) };
    const dayAttempts = hasOwn(draft.attempts, day) ? draft.attempts[day] || [] : [];
    dayAttempts.push({
      at: nowIso,
      detail: `${count} 条 · ${failed} 失败`,
      automatic: Boolean(options.automatic),
    });
    draft.attempts[day] = dayAttempts.slice(-12);
    pruneEditionsMap(draft.editions);
    pruneEditionsMap(draft.attempts);
  });

  return { day, count, failed };
}

export async function toggleNewsSource(sourceId: string, enabled: boolean): Promise<void> {
  await togglePausedChannelSource(
    mutateNewsStore,
    NEWS_SOURCES.map((s) => s.id),
    sourceId,
    enabled,
    '未找到该新闻信源',
    '至少保留一个启用的新闻信源'
  );
}

export function buildNewsMarkdown(edition: NewsEdition, pickedKeys?: string[]): string {
  const pickedSet = pickedKeys
    ? new Set(
        [...new Set(pickedKeys.map((k) => String(k).trim()).filter(Boolean))].slice(0, 500)
      )
    : null;
  const items = pickedSet
    ? edition.items.filter((it) => pickedSet.has(it.key))
    : edition.items;

  const lines = [`# 科技新闻与媒体日报 · ${edition.day}`, ''];
  if (pickedSet) {
    lines.push(`- 从本期 ${edition.items.length} 条中选出 ${items.length} 条`, '');
  } else {
    const okCount = edition.sources.filter((s) => s.state === 'ok' || s.state === 'retained').length;
    lines.push(`- 收录 ${items.length} 条 · ${okCount} / ${edition.sources.length} 个信源`, '');
  }

  const embodied = items.filter((i) => i.embodied);
  if (embodied.length > 0) {
    lines.push('## ✦ 具身智能与人形机器人', '');
    for (const it of embodied) {
      lines.push(`- ${mdSafeLink(it.title, it.url)}（${mdEscapeText(it.source_name)}）`);
    }
    lines.push('');
  }

  const sectionNames: Array<[NewsItem['section'], string]> = [
    ['tech', '科技要闻'],
    ['report', '报告'],
    ['video', '视频'],
    ['podcast', '播客'],
    ['papers', '前沿论文精读'],
    ['hot', '社交热榜'],
  ];

  for (const [sec, heading] of sectionNames) {
    const rows = items.filter((i) => i.section === sec);
    if (rows.length === 0) continue;
    lines.push(`## ${heading}`, '');
    for (const it of rows) {
      lines.push(`### ${mdSafeLink(it.title, it.url)}`, '');
      const meta = [it.source_name, it.when, it.note].filter(Boolean).join(' · ');
      if (meta) lines.push(`- ${mdEscapeText(meta)}`);
      if (it.summary) lines.push('', it.summary);
      if (it.links.length > 0) {
        lines.push('- 相关链接 · ' + it.links.map((l) => mdSafeLink(l.label, l.url)).join(' · '));
      }
      lines.push('');
    }
  }

  return lines.join('\n').trim() + '\n';
}

export async function getNewsChannelView(requestedDay?: string | null) {
  const store = await peekNewsStore();
  const today = beijingDay();
  const dateKeys = sortDatesDesc(Object.keys(store.editions));
  const day = pickDisplayDay(dateKeys, requestedDay);
  const rawEdition = hasOwn(store.editions, day) ? store.editions[day] || null : null;
  const allowedSourceIds = new Set(NEWS_SOURCES.map((s) => s.id));
  const edition: NewsEdition | null = rawEdition
    ? {
        ...rawEdition,
        items: rawEdition.items
          .filter(
            (it) =>
              allowedSourceIds.has(it.source) &&
              isEmbodiedMatch(it.title, it.summary, it.source_name)
          )
          .map((it) => ({ ...it, embodied: true })),
        sources: rawEdition.sources.filter((s) => allowedSourceIds.has(s.id)),
      }
    : null;
  const pausedSet = new Set(store.paused);

  const runById = new Map((edition?.sources || []).map((s) => [s.id, s]));
  const sources: ChannelSourceStatus[] = NEWS_SOURCES.map((def) => {
    const run = runById.get(def.id);
    const isPaused = pausedSet.has(def.id);
    const state = isPaused ? 'paused' : run?.state || 'waiting';
    const labelMap: Record<string, string> = {
      ok: '已采集',
      empty: '无当日条目',
      limited: '待核对',
      unavailable: '未采集',
      retained: '沿用本期',
      paused: '已暂停',
      waiting: '等待首次采集',
    };
    return {
      id: def.id,
      name: def.name,
      url: def.url,
      rule: def.rule,
      category:
        def.section === 'report'
          ? '报告'
          : def.section === 'video'
          ? '视频'
          : def.section === 'podcast'
          ? '播客'
          : '快讯',
      enabled: !isPaused,
      state,
      stateLabel: labelMap[state] || state,
      detail: run?.detail || '',
      count: run?.count ?? 0,
    };
  });

  const dates = dateKeys.map((d) => ({
    day: d,
    count: store.editions[d]?.items.length ?? 0,
  }));

  let notice = '';
  if (!edition) {
    notice = `尚未采集该日科技新闻与媒体，可点击「立即采集」并发抓取全部 ${NEWS_SOURCES.length} 路公开信源。`;
  }

  return {
    today,
    day,
    dates,
    sources,
    notice,
    report: edition,
    markdown: edition ? buildNewsMarkdown(edition) : '',
  };
}
