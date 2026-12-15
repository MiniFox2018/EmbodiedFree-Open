import { isGenuineSurveyTitle } from '@/lib/academic-taxonomy';
import {
  cleanText,
  parseHtmlTree,
  parseLooseDate,
  parseXmlTree,
  safeUrl,
  safeFetchText,
  xmlFind,
  xmlFindAll,
  xmlText,
  type ParsedFeed,
  type ParsedFeedItem,
} from './html-xml';

/* ============================================================================
 * Academic JSON & Enriched Atom Feed Parsers (OpenAlex, Crossref, arXiv API)
 * Verified HTTP 200 (< 2s) in direct Mainland China & global networks.
 * ============================================================================ */

/**
 * Reconstructs a clean English abstract from OpenAlex `abstract_inverted_index`.
 */
export function reconstructOpenAlexAbstract(
  inverted: Record<string, number[]> | null | undefined
): string {
  if (!inverted || typeof inverted !== 'object' || Array.isArray(inverted)) {
    return '';
  }
  let maxPos = -1;
  for (const positions of Object.values(inverted)) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      if (Number.isInteger(pos) && pos >= 0 && pos < 10000 && pos > maxPos) {
        maxPos = pos;
      }
    }
  }
  if (maxPos < 0) return '';

  const words = new Array<string>(maxPos + 1).fill('');
  for (const [token, positions] of Object.entries(inverted)) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      if (Number.isInteger(pos) && pos >= 0 && pos <= maxPos) {
        words[pos] = token;
      }
    }
  }

  return words
    .filter(Boolean)
    .join(' ')
    .replace(/\s+([,.;:!?%)])/g, '$1')
    .replace(/([(])\s+/g, '$1')
    .replace(/^abstract[:\s-]*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

interface OpenAlexWorkRow {
  id?: string;
  doi?: string | null;
  title?: string | null;
  display_name?: string | null;
  publication_date?: string | null;
  cited_by_count?: number | null;
  type?: string | null;
  open_access?: {
    oa_url?: string | null;
  } | null;
  primary_location?: {
    landing_page_url?: string | null;
    pdf_url?: string | null;
    source?: {
      display_name?: string | null;
    } | null;
  } | null;
  authorships?: Array<{
    author?: { display_name?: string | null } | null;
    institutions?: Array<{ display_name?: string | null }> | null;
  }> | null;
  abstract_inverted_index?: Record<string, number[]> | null;
}

export function parseOpenAlexWorksFeed(
  rawText: string,
  apiUrl: string
): ParsedFeed | null {
  if (!/^https:\/\/api\.openalex\.org\/works/i.test(apiUrl)) {
    return null;
  }
  const parsed = JSON.parse(rawText) as { results?: OpenAlexWorkRow[] } | null;
  if (!parsed || !Array.isArray(parsed.results)) {
    return null;
  }

  const items: ParsedFeedItem[] = [];
  for (const work of parsed.results) {
    const rawTitle = cleanText(work.title || work.display_name || '', 300);
    if (!rawTitle) continue;
    // Skip editorial mastheads / errata / front-matter noise
    if (/^(?:front\s+matter|table\s+of\s+contents|erratum|corrigendum|issue\s+information|editorial\s+board)\b/i.test(rawTitle)) {
      continue;
    }

    const doiUrl = safeUrl(work.doi || '');
    const landingUrl = safeUrl(work.primary_location?.landing_page_url || '');
    const oaUrl = safeUrl(
      work.open_access?.oa_url || work.primary_location?.pdf_url || ''
    );
    const primaryUrl = doiUrl || landingUrl || oaUrl || safeUrl(work.id || '');
    if (!primaryUrl) continue;

    const venue = cleanText(
      work.primary_location?.source?.display_name || '',
      100
    );
    const authors = (work.authorships || [])
      .map((a) => cleanText(a.author?.display_name || '', 60))
      .filter(Boolean)
      .slice(0, 5);
    const institutions = Array.from(
      new Set(
        (work.authorships || [])
          .flatMap((a) => a.institutions || [])
          .map((inst) => cleanText(inst?.display_name || '', 80))
          .filter(Boolean)
      )
    ).slice(0, 2);

    const abstractText = reconstructOpenAlexAbstract(
      work.abstract_inverted_index
    );

    const metaParts: string[] = [];
    if (venue) metaParts.push(`期刊/会议：${venue}`);
    if (institutions.length > 0) metaParts.push(`机构：${institutions.join(' / ')}`);
    if (authors.length > 0) {
      metaParts.push(
        `作者：${authors.join(', ')}${(work.authorships?.length || 0) > 5 ? ' et al.' : ''}`
      );
    }
    if (typeof work.cited_by_count === 'number' && work.cited_by_count > 0) {
      metaParts.push(`被引：${work.cited_by_count}`);
    }
    if (oaUrl && oaUrl !== primaryUrl) {
      metaParts.push(`OA PDF：${oaUrl}`);
    }

    const headerLine = metaParts.join(' · ');
    const fullText = [headerLine, abstractText].filter(Boolean).join('\n\n');
    const publishedRaw = (work.publication_date || '').trim();

    items.push({
      guid: work.id || doiUrl || primaryUrl,
      title: rawTitle,
      url: primaryUrl,
      summaryRaw: fullText || rawTitle,
      contentHtml: fullText || rawTitle,
      publishedRaw,
      categories: venue ? [venue] : [],
      image: '',
    });
  }

  return {
    format: 'json',
    title: items[0]?.categories[0] || 'OpenAlex Academic Stream',
    items,
  };
}

interface CrossrefWorkRow {
  DOI?: string;
  URL?: string;
  title?: string[];
  abstract?: string;
  'container-title'?: string[];
  author?: Array<{ given?: string; family?: string }>;
  created?: { 'date-time'?: string };
  published?: { 'date-parts'?: number[][] };
  'published-online'?: { 'date-parts'?: number[][] };
}

function crossrefExactDate(parts?: number[]): string {
  if (!parts || parts.length < 3) return '';
  return `${parts[0]}-${String(parts[1]).padStart(2, '0')}-${String(parts[2]).padStart(2, '0')}`;
}

export function parseCrossrefWorksFeed(
  rawText: string,
  apiUrl: string
): ParsedFeed | null {
  if (!/^https:\/\/api\.crossref\.org\//i.test(apiUrl)) {
    return null;
  }
  const parsed = JSON.parse(rawText) as {
    message?: { items?: CrossrefWorkRow[] };
  } | null;
  const rows = parsed?.message?.items;
  if (!Array.isArray(rows)) return null;

  const items: ParsedFeedItem[] = [];
  for (const row of rows) {
    const rawTitle = cleanText(row.title?.[0] || '', 300);
    if (!rawTitle) continue;
    if (/^(?:front\s+matter|table\s+of\s+contents|erratum|corrigendum|guest\s+editorial)\b/i.test(rawTitle)) {
      continue;
    }

    const doiUrl = row.DOI
      ? `https://doi.org/${row.DOI.replace(/^https?:\/\/doi\.org\//i, '')}`
      : safeUrl(row.URL || '');
    if (!doiUrl) continue;

    const venue = cleanText(row['container-title']?.[0] || '', 100);
    const authors = (row.author || [])
      .map((a) => cleanText(`${a.given || ''} ${a.family || ''}`.trim(), 60))
      .filter(Boolean)
      .slice(0, 5);
    const rawAbs = cleanText(
      (row.abstract || '').replace(/<\/?jats:[^>]+>/gi, ' '),
      2500
    );

    const pubFromParts =
      crossrefExactDate(row['published-online']?.['date-parts']?.[0]) ||
      crossrefExactDate(row.published?.['date-parts']?.[0]);
    const createdIso = row.created?.['date-time'] || '';
    const publishedRaw = pubFromParts || createdIso;

    const meta = [
      venue ? `期刊：${venue}` : '',
      authors.length > 0 ? `作者：${authors.join(', ')}` : '',
      !pubFromParts && createdIso ? '日期采用 Crossref DOI 登记时间' : '',
    ]
      .filter(Boolean)
      .join(' · ');
    const fullText = [meta, rawAbs].filter(Boolean).join('\n\n');

    items.push({
      guid: doiUrl,
      title: rawTitle,
      url: doiUrl,
      summaryRaw: fullText || rawTitle,
      contentHtml: fullText || rawTitle,
      publishedRaw,
      registeredRaw: createdIso,
      categories: venue ? [venue] : [],
      image: '',
    });
  }

  return {
    format: 'json',
    title: items[0]?.categories[0] || 'Crossref Academic Stream',
    items,
  };
}

interface ArxivArticle {
  absUrl: string;
  title: string;
  abstractText: string;
  comment: string;
  journalRef: string;
  published: string;
  authors: string[];
}

function createArxivFeed(articles: ArxivArticle[], apiUrl: string): ParsedFeed {
  const isSurveyStreamQuery = /ti:survey/i.test(apiUrl);
  const isRssConfQuery = /\bco:RSS\b/i.test(apiUrl);
  const isDatasetQuery = /\bti:dataset\b/i.test(apiUrl);
  const items: ParsedFeedItem[] = [];

  for (const article of articles) {
    const { absUrl, title, abstractText, comment, journalRef, published, authors } = article;
    const pdfUrl = absUrl.startsWith('https://arxiv.org/abs/')
      ? absUrl.replace('/abs/', '/pdf/')
      : '';
    if (!title || !absUrl || /^error$/i.test(title)) continue;
    if (isSurveyStreamQuery && !isGenuineSurveyTitle(title)) continue;

    // Prevent wireless RSS (Received Signal Strength) false hits on RSS conference query
    if (
      isRssConfQuery &&
      !/Robotics:\s*Science\s+and\s+Systems|\bRSS\s*20\d{2}\b|\bRSS\s+Workshop\b/i.test(
        `${comment} ${journalRef} ${abstractText}`
      ) &&
      /\breceived\s+signal\s+strength|\brssi\b/i.test(`${title} ${abstractText}`)
    ) {
      continue;
    }

    // Prevent pure highway autonomous-driving datasets from polluting embodied dataset stream
    if (
      isDatasetQuery &&
      /\b(?:autonomous\s+driving|critical\s+driving|extrem\w*drive|highway\s+driving|lane[- ](?:keeping|change|detection)|traffic\s+(?:sign|light|flow))\b/i.test(
        `${title} ${abstractText}`
      ) &&
      !/\b(?:embodied|manipulation|mobile\s*manipulat|humanoid|quadruped|legged|biped|dexterous|gripper|tactile|robot\s*arm)\b/i.test(
        `${title} ${abstractText}`
      )
    ) {
      continue;
    }
    const ghMatch = `${comment} ${abstractText}`.match(
      /https?:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+/i
    );
    const ghUrl = ghMatch ? ghMatch[0].replace(/[.,;)]+$/, '') : '';

    const metaParts: string[] = [];
    if (comment) metaParts.push(`备注：${comment}`);
    if (journalRef) metaParts.push(`出处：${journalRef}`);
    if (authors.length > 0) {
      metaParts.push(
        `作者：${authors.slice(0, 5).join(', ')}${authors.length > 5 ? ' et al.' : ''}`
      );
    }
    if (pdfUrl) metaParts.push(`PDF：${pdfUrl}`);
    if (ghUrl) metaParts.push(`GitHub：${ghUrl}`);

    const header = metaParts.join(' · ');
    const fullText = [header, abstractText].filter(Boolean).join('\n\n');

    items.push({
      guid: absUrl,
      title,
      url: absUrl,
      summaryRaw: fullText || title,
      contentHtml: fullText || title,
      publishedRaw: published,
      categories: comment ? [comment] : [],
      image: '',
    });
  }

  return {
    format: 'atom',
    title: 'arXiv Academic Query Stream',
    items,
  };
}


/** Parses the Atom search response with author notes and the true submission date. */
export function parseArxivAtomApiFeed(rawText: string, apiUrl: string): ParsedFeed | null {
  if (!/^https?:\/\/export\.arxiv\.org\/api\/query/i.test(apiUrl)) return null;
  const tree = parseXmlTree(rawText);
  const feed = xmlFind(tree, 'feed');
  const articles = xmlFindAll(feed || tree, 'entry').map((entry) => {
    const rawId = xmlText(entry, 'id').trim();
    const key = rawId.match(/arxiv\.org\/abs\/([^?\s#]+)/i)?.[1]?.replace(/v\d+$/, '');
    return {
      absUrl: key ? `https://arxiv.org/abs/${key}` : safeUrl(rawId),
      title: cleanText(xmlText(entry, 'title'), 300),
      abstractText: cleanText(xmlText(entry, 'summary'), 2800),
      comment: cleanText(xmlText(entry, 'comment'), 240),
      journalRef: cleanText(xmlText(entry, 'journal_ref'), 180),
      published: xmlText(entry, 'published').trim() || xmlText(entry, 'updated').trim(),
      authors: xmlFindAll(entry, 'author').map((author) => cleanText(xmlText(author, 'name'), 60)).filter(Boolean),
    };
  });
  return createArxivFeed(articles, apiUrl);
}

const ARXIV_OAI_URL = 'https://oaipmh.arxiv.org/oai';

async function loadRecentRoboticsMetadata(fromDay: string): Promise<ArxivArticle[]> {
  const articles = new Map<string, ArxivArticle>();
  let params = new URLSearchParams({ verb: 'ListRecords', metadataPrefix: 'arXiv', set: 'cs:cs:RO', from: fromDay });

  for (let page = 0; page < 4; page++) {
    const raw = await safeFetchText(`${ARXIV_OAI_URL}?${params}`, {
      timeoutMs: 30_000,
      retries: 1,
      trustProxyDns: true,
      accept: 'text/xml, application/xml',
    });
    const root = xmlFind(parseXmlTree(raw), 'OAI-PMH');
    const error = xmlFind(root, 'error');
    if (error?.attrs.code === 'noRecordsMatch' && page === 0) return [];
    if (error) throw new Error(`arXiv 元数据接口返回 ${error.attrs.code || '未知错误'}`);

    const list = xmlFind(root, 'ListRecords');
    if (!list) throw new Error('arXiv 元数据响应缺少 ListRecords');
    let activeRecords = 0;
    let validInPage = 0;
    for (const record of xmlFindAll(list, 'record')) {
      if (xmlFind(record, 'header')?.attrs.status === 'deleted') continue;
      activeRecords++;
      const metadata = xmlFind(xmlFind(record, 'metadata'), 'arXiv');
      const id = xmlText(metadata, 'id').trim();
      const published = xmlText(metadata, 'created').trim();
      const title = cleanText(xmlText(metadata, 'title'), 300);
      if (!/^(?:[a-z-]+\/)?\d+(?:\.\d+)?$/i.test(id) || !/^\d{4}-\d{2}-\d{2}$/.test(published) || !title) {
        continue;
      }
      validInPage++;
      const absUrl = `https://arxiv.org/abs/${id}`;
      const authors = xmlFindAll(xmlFind(metadata, 'authors'), 'author').map((author) =>
        cleanText([xmlText(author, 'forenames'), xmlText(author, 'keyname')].filter(Boolean).join(' '), 60)
      ).filter(Boolean);
      articles.set(id, {
        absUrl,
        title,
        published,
        authors,
        abstractText: cleanText(xmlText(metadata, 'abstract'), 2800),
        comment: cleanText(xmlText(metadata, 'comments'), 240),
        journalRef: cleanText(xmlText(metadata, 'journal-ref'), 180),
      });
    }
    if (activeRecords > 0 && validInPage === 0) {
      throw new Error('arXiv 元数据记录缺少有效的论文编号、标题或发布日期');
    }
    const next = xmlText(list, 'resumptionToken');
    if (!next) break;
    params = new URLSearchParams({ verb: 'ListRecords', resumptionToken: next });
  }
  return [...articles.values()].sort((a, b) =>
    b.published.localeCompare(a.published) || b.absUrl.localeCompare(a.absUrl)
  );
}

const arxivGlobal = globalThis as typeof globalThis & {
  __digestRoboticsMetadata?: {
    fromDay: string;
    expiresAt: number;
    articles: Promise<ArxivArticle[]>;
  };
};

/** Read the category once, then apply each built-in feed's title or author-comment search locally. */
export async function collectArxivTopicFeed(apiUrl: string, fromDay: string): Promise<ParsedFeed> {
  let cached = arxivGlobal.__digestRoboticsMetadata;
  if (!cached || cached.fromDay !== fromDay || cached.expiresAt <= Date.now()) {
    const current = {
      fromDay,
      expiresAt: Date.now() + 15 * 60_000,
      articles: loadRecentRoboticsMetadata(fromDay),
    };
    void current.articles.catch(() => { current.expiresAt = Date.now() + 60_000; });
    arxivGlobal.__digestRoboticsMetadata = cached = current;
  }

  const query = new URL(apiUrl).searchParams.get('search_query') || '';
  const terms = [...query.matchAll(/\b(co|ti):([a-z][a-z0-9-]*)/gi)].map(([, field, term]) => ({
    field,
    pattern: new RegExp(`\\b${term.split('-').join('[-\\s]+')}${/^(?:survey|review|roadmap|tutorial|overview|dataset|benchmark|bench)$/i.test(term) ? 's?' : ''}\\b`, 'i'),
  }));
  if (!terms.length) throw new Error('arXiv 专题缺少标题或作者备注搜索条件');
  const articles = (await cached.articles).filter((article) =>
    terms.some(({ field, pattern }) => pattern.test(field === 'ti' ? article.title : article.comment))
  );
  const limit = Number(new URL(apiUrl).searchParams.get('max_results')) || 25;
  const feed = createArxivFeed(articles, apiUrl);
  return { ...feed, items: feed.items.slice(0, limit) };
}

/**
 * Parses GitHub Organization repository listing JSON (`https://api.github.com/orgs/<org>/repos?...`)
 * so robotics hardware & lab organizations (Unitree, OpenDriveLab, AgibotTech, Physical-Intelligence)
 * stream new & updated open-source repositories directly into RSS & Curated feeds.
 */
export function parseGitHubOrgReposFeed(
  rawText: string,
  apiUrl: string
): ParsedFeed | null {
  if (!/^https:\/\/api\.github\.com\/(?:orgs|users)\/[^/]+\/repos(?:[?#]|$)/i.test(apiUrl)) {
    return null;
  }
  const rows = JSON.parse(rawText) as unknown;
  if (!Array.isArray(rows)) return null;

  const items: ParsedFeedItem[] = [];
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object') continue;
    const repo = raw as Record<string, unknown>;
    if (repo.fork === true || repo.archived === true || repo.private === true) continue;

    const fullName = typeof repo.full_name === 'string' ? repo.full_name.trim() : '';
    const htmlUrl = safeUrl(typeof repo.html_url === 'string' ? repo.html_url : '');
    if (!fullName || !htmlUrl) continue;

    const [orgPart = '', repoPart = ''] = fullName.split('/');
    const lowerRepo = repoPart.toLowerCase();
    // Skip org profile READMEs (.github), GitHub Pages website shells, and pure domain homepages
    if (
      lowerRepo === '.github' ||
      lowerRepo === orgPart.toLowerCase() ||
      /\.github\.io$/i.test(lowerRepo) ||
      /^[a-z0-9-]+(?:\.ai|\.com|\.org|\.io|\.dev|\.cn)$/i.test(lowerRepo)
    ) {
      continue;
    }
    // Skip routine multi-language REST SDK wrapper bumps on general vendor orgs
    if (
      /^(?:openai|anthropic|mistral|groq)[-_](?:python|node|java|go|ruby|dotnet|rust|php|swift|kotlin)(?:[-_]?sdk)?$/i.test(
        lowerRepo
      )
    ) {
      continue;
    }

    const desc = cleanText(typeof repo.description === 'string' ? repo.description : '', 600);
    const lang = cleanText(typeof repo.language === 'string' ? repo.language : '', 40);
    const stars = typeof repo.stargazers_count === 'number' ? repo.stargazers_count : 0;
    const homepage = safeUrl(typeof repo.homepage === 'string' ? repo.homepage : '');
    const topics = Array.isArray(repo.topics)
      ? repo.topics.map((t) => cleanText(String(t || ''), 40)).filter(Boolean).slice(0, 6)
      : [];
    const pushedAt =
      (typeof repo.pushed_at === 'string' && repo.pushed_at) ||
      (typeof repo.updated_at === 'string' && repo.updated_at) ||
      (typeof repo.created_at === 'string' && repo.created_at) ||
      '';

    const metaParts: string[] = [`GitHub：${htmlUrl}`];
    if (stars > 0) metaParts.push(`Stars：${stars.toLocaleString('en-US')}`);
    if (lang) metaParts.push(`语言：${lang}`);
    if (topics.length > 0) metaParts.push(`标签：${topics.join(', ')}`);
    if (homepage && homepage !== htmlUrl) metaParts.push(`主页：${homepage}`);

    const summary = [metaParts.join(' · '), desc || `${fullName} 开源机器人工程仓库更新。`]
      .filter(Boolean)
      .join('\n\n');

    items.push({
      guid: `${htmlUrl}#${pushedAt.slice(0, 10)}`,
      title: desc ? `${fullName}：${cleanText(desc, 140)}` : fullName,
      url: htmlUrl,
      summaryRaw: summary,
      contentHtml: summary,
      publishedRaw: pushedAt,
      categories: topics,
      image: '',
    });
  }

  return {
    format: 'json',
    title: 'GitHub Organization Open-Source Stream',
    items,
  };
}

interface SitemapProviderConfig {
  id: string;
  feedTitle: string;
  urlMatches: (apiUrl: string) => boolean;
  locPattern: RegExp;
  excludeSlugPattern?: RegExp;
  labels: Record<string, string>;
  /** Extract section, slug, optional date-prefixed sort key, and humanization text from regex match. */
  extractEntry?: (
    m: RegExpMatchArray,
    lastmod: string
  ) => { section: string; slug: string; sortDate: string; publishedRaw: string };
}

const UPPERCASE_SLUG_TOKENS =
  /^(?:ai|llm|llms|vlm|vlms|api|mcp|rl|rlhf|grpo|claude|swe|os|ukaisi|aisi|asl|3d|amd|vla|ide|tpu|gpu|cuda|moe|nim|fp4|fp8|gb200|h200|b200|agi|arc|sdk|cli|ui|epd|abi|kv)$/i;

const MIXED_CASE_SLUG_TOKENS: Record<string, string> = {
  vllm: 'vLLM',
  sglang: 'SGLang',
  deepseek: 'DeepSeek',
  openai: 'OpenAI',
  pytorch: 'PyTorch',
  langgraph: 'LangGraph',
  github: 'GitHub',
  minimax: 'MiniMax',
  longcat: 'LongCat',
  qwen: 'Qwen',
  mistral: 'Mistral',
};

const SITEMAP_PROVIDERS: SitemapProviderConfig[] = [
  {
    id: 'anthropic',
    feedTitle: 'Anthropic Official News & Research',
    urlMatches: (u) => /^https?:\/\/(?:www\.)?anthropic\.com\/sitemap\.xml/i.test(u),
    locPattern: /^https:\/\/(?:www\.)?anthropic\.com\/(news|research|engineering)\/([A-Za-z0-9_.-]+)\/?$/i,
    labels: { news: 'Anthropic News', research: 'Anthropic Research', engineering: 'Anthropic Engineering' },
  },
  {
    id: 'cursor',
    feedTitle: 'Cursor Official Blog & Changelog',
    urlMatches: (u) => /^https?:\/\/(?:www\.)?cursor\.com\/sitemap\.xml/i.test(u),
    locPattern: /^https:\/\/(?:www\.)?cursor\.com\/(blog|changelog)\/([A-Za-z0-9_.-]+)\/?$/i,
    labels: { blog: 'Cursor Blog', changelog: 'Cursor Changelog' },
  },
  {
    id: 'worldlabs',
    feedTitle: 'World Labs Official Spatial AI Blog',
    urlMatches: (u) => /^https?:\/\/(?:www\.)?worldlabs\.ai\/sitemap\.xml/i.test(u),
    locPattern: /^https:\/\/(?:www\.)?worldlabs\.ai\/(blog)\/([A-Za-z0-9_.-]+)\/?$/i,
    labels: { blog: 'World Labs Blog' },
  },
  {
    id: 'runway',
    feedTitle: 'Runway Official World Model & Research Blog',
    urlMatches: (u) => /^https?:\/\/(?:www\.)?runway(?:ml)?\.com\/sitemap\.xml/i.test(u),
    locPattern: /^https:\/\/(?:www\.)?runway(?:ml)?\.com\/(research|news)(?:\/[A-Za-z0-9_-]+)?\/([A-Za-z0-9_.-]+)\/?$/i,
    labels: { research: 'Runway Research', news: 'Runway News' },
  },
  {
    id: 'mistral',
    feedTitle: 'Mistral AI Official News',
    urlMatches: (u) => /^https?:\/\/(?:www\.)?mistral\.ai\/sitemap(?:-\d+)?\.xml/i.test(u),
    locPattern: /^https:\/\/(?:www\.)?mistral\.ai\/(news)\/([A-Za-z0-9_.-]+)\/?$/i,
    labels: { news: 'Mistral News' },
  },
  {
    id: 'lmsys',
    feedTitle: 'LMSYS Org Official Blog',
    urlMatches: (u) => /^https?:\/\/(?:www\.)?lmsys\.org\/sitemap\.xml/i.test(u),
    locPattern: /^https:\/\/(?:www\.)?lmsys\.org\/(blog)\/([A-Za-z0-9_.-]+)\/?$/i,
    labels: { blog: 'LMSYS Blog' },
  },
  {
    id: 'vllm',
    feedTitle: 'vLLM Official Technical Blog',
    urlMatches: (u) => /^https?:\/\/(?:blog\.|www\.)?vllm\.ai\/sitemap\.xml/i.test(u),
    locPattern: /^https:\/\/(?:blog\.|www\.)?vllm\.ai\/(blog)\/([A-Za-z0-9_.-]+)\/?$/i,
    excludeSlugPattern: /^(?:archive|tags|categories)$/i,
    labels: { blog: 'vLLM Blog' },
  },
  {
    id: 'modal',
    feedTitle: 'Modal Official Engineering Blog',
    urlMatches: (u) => /^https?:\/\/(?:www\.)?modal\.com\/sitemap\.xml/i.test(u),
    locPattern: /^https:\/\/(?:www\.)?modal\.com\/(blog)\/([A-Za-z0-9_.-]+)\/?$/i,
    labels: { blog: 'Modal Blog' },
  },
  {
    id: 'cognition',
    feedTitle: 'Cognition & Devin Official Blog',
    urlMatches: (u) => /^https?:\/\/(?:www\.)?cognition\.(?:com|ai)\/sitemap\.xml/i.test(u),
    locPattern: /^https:\/\/(?:www\.)?cognition\.(?:com|ai)\/(blog)\/([A-Za-z0-9_.-]+)\/?$/i,
    labels: { blog: 'Cognition Blog' },
  },
  {
    id: 'aisi',
    feedTitle: 'UK AI Security Institute Official Blog',
    urlMatches: (u) => /^https?:\/\/(?:www\.)?aisi\.gov\.uk\/sitemap\.xml/i.test(u),
    locPattern: /^https:\/\/(?:www\.)?aisi\.gov\.uk\/(blog|research)\/([A-Za-z0-9_.-]+)\/?$/i,
    labels: { blog: 'UK AISI Blog', research: 'UK AISI Research' },
  },
  {
    id: 'thinkingmachines',
    feedTitle: 'Thinking Machines Lab Official Blog',
    urlMatches: (u) => /^https?:\/\/(?:www\.)?thinkingmachines\.ai\/sitemap\.xml/i.test(u),
    locPattern: /^https:\/\/(?:www\.)?thinkingmachines\.ai\/(blog|news)\/([A-Za-z0-9_.-]+)\/?$/i,
    labels: { blog: 'Thinking Machines Blog', news: 'Thinking Machines News' },
  },
  {
    id: 'langchain',
    feedTitle: 'LangChain & LangGraph Official Blog',
    urlMatches: (u) => /^https?:\/\/(?:www\.|blog\.)?langchain\.com\/sitemap(?:-\d+)?\.xml/i.test(u),
    locPattern: /^https:\/\/(?:www\.|blog\.)?langchain\.com\/(blog)?\/?([A-Za-z0-9_.-]+)\/?$/i,
    labels: { blog: 'LangChain Blog', '': 'LangChain Blog' },
  },
  {
    id: 'waymo',
    feedTitle: 'Waymo Official Autonomous & World Model Blog',
    urlMatches: (u) => /^https?:\/\/(?:www\.)?waymo\.com\/sitemap\.xml/i.test(u),
    locPattern: /^https:\/\/(?:www\.)?waymo\.com\/(blog)\/(\d{4})\/(\d{2})\/([A-Za-z0-9_.-]+)\/?$/i,
    labels: { blog: 'Waymo Blog' },
    extractEntry: (m, lastmod) => ({
      section: m[1].toLowerCase(),
      slug: m[4],
      sortDate: lastmod || `${m[2]}-${m[3]}`,
      // Keep original lastmod so undated Waymo entries flow cleanly through dateless incremental logic
      publishedRaw: lastmod,
    }),
  },
  {
    id: 'freerobotics',
    feedTitle: 'FreeRobotics 新课程与实验',
    urlMatches: (url) => url === 'https://freerobotics.vercel.app/sitemap.xml',
    locPattern: /^https:\/\/freerobotics\.vercel\.app\/(roadmap|playground)\/([a-z0-9-]+)\/?$/i,
    labels: { roadmap: 'FreeRobotics 机器人学习课程', playground: 'FreeRobotics 机器人控制实验' },
  },
];

/**
 * Parses official first-hand `<urlset>` sitemaps for frontier labs & tools that do not
 * expose a native XML RSS feed, extracting dated official blog/news/research/changelog
 * entries sorted newest-first.
 */
export function parseOfficialLabSitemapFeed(
  rawText: string,
  apiUrl: string
): ParsedFeed | null {
  const config = SITEMAP_PROVIDERS.find((p) => p.urlMatches(apiUrl));
  if (!config) {
    return null;
  }

  const tree = parseXmlTree(rawText);
  const urlset = xmlFind(tree, 'urlset') || tree;
  const urlNodes = xmlFindAll(urlset, 'url');
  if (urlNodes.length === 0) return null;

  const seenLoc = new Set<string>();
  const candidates: Array<{ loc: string; sortDate: string; publishedRaw: string; section: string; slug: string }> = [];
  for (const node of urlNodes) {
    const loc = safeUrl(xmlText(node, 'loc').trim());
    if (!loc || seenLoc.has(loc)) continue;
    const m = loc.match(config.locPattern);
    if (!m) continue;
    const lastmod = xmlText(node, 'lastmod').trim();
    const extracted = config.extractEntry
      ? config.extractEntry(m, lastmod)
      : (() => {
          const slug = m[2];
          const datePrefix = slug.match(/^(\d{4}-\d{2}-\d{2})-/);
          const resolvedDate = lastmod || (datePrefix ? `${datePrefix[1]}T00:00:00Z` : '');
          return {
            section: m[1].toLowerCase(),
            slug,
            sortDate: resolvedDate,
            publishedRaw: resolvedDate,
          };
        })();
    if (
      /^(?:index|topic|author|tag|page|publications|rna-sessions|customers|company-news|safety|research|engineering|developers)$/i.test(
        extracted.slug
      ) ||
      config.excludeSlugPattern?.test(extracted.slug)
    ) {
      continue;
    }
    seenLoc.add(loc);
    candidates.push({ loc, ...extracted });
  }

  candidates.sort((a, b) => (a.sortDate === b.sortDate ? 0 : a.sortDate > b.sortDate ? -1 : 1));

  const items: ParsedFeedItem[] = candidates.slice(0, 40).map((row) => {
    const titleSlug = row.slug.replace(/^\d{4}-\d{2}-\d{2}-/, '');
    const humanized = titleSlug
      .split(/[-_]+/)
      .filter(Boolean)
      .map((w) => {
        const lowerW = w.toLowerCase();
        if (Object.hasOwn(MIXED_CASE_SLUG_TOKENS, lowerW)) return MIXED_CASE_SLUG_TOKENS[lowerW];
        return UPPERCASE_SLUG_TOKENS.test(w)
          ? w.toUpperCase()
          : w.charAt(0).toUpperCase() + w.slice(1);
      })
      .join(' ');
    const cat = config.labels[row.section] || config.id;
    return {
      guid: row.loc,
      title: humanized || row.slug,
      url: row.loc,
      summaryRaw: `${cat} 官方一手发布：${humanized}（${row.loc}）`,
      contentHtml: '',
      publishedRaw: row.publishedRaw,
      categories: [cat],
      image: '',
    };
  });

  return {
    format: 'rss',
    title: config.feedTitle,
    items,
  };
}

export const parseAnthropicSitemapFeed = parseOfficialLabSitemapFeed;

export function parseErnieResearchFeed(rawText: string, url: string): ParsedFeed | null {
  if (url !== 'https://ernie.baidu.com/zh/research/') return null;

  const tree = parseHtmlTree(rawText);
  const items: ParsedFeedItem[] = [];
  const seen = new Set<string>();
  for (const card of tree.all('a', (node) => node.hasClass('article-card') || node.hasClass('featured'))) {
    const link = safeUrl(card.attr('href'), url);
    const title = (card.first('h3') || card.first('h2'))?.text(200);
    const publishedRaw = card.first('time')?.attr('datetime') || '';
    if (!title || !parseLooseDate(publishedRaw) || seen.has(link) ||
      !/^https:\/\/ernie\.baidu\.com\/zh\/(?:research\/posts|release)\/[\w.-]+\/?$/i.test(link)) continue;
    seen.add(link);
    items.push({
      guid: link,
      url: link,
      title,
      publishedRaw,
      summaryRaw: card.first('p', (node) => node.hasClass('description'))?.text(620) ||
        cleanText(card.attr('data-search-text'), 620) || title,
      image: safeUrl(card.first('img')?.attr('src') || '', url),
      categories: [],
      contentHtml: '',
    });
  }
  return items.length ? { format: 'rss', title: '百度文心 ERNIE 官方研究', items } : null;
}

/**
 * Parses official LatePost (`https://www.latepost.com/`) HTML headlines as a
 * zero-dependency first-party fallback when RSSHub mirrors are unreachable.
 */
export function parseLatePostOfficialFeed(
  rawText: string,
  apiUrl: string
): ParsedFeed | null {
  if (!/^https?:\/\/(?:www\.)?latepost\.com\/?(?:\?.*)?$/i.test(apiUrl)) {
    return null;
  }
  const items: ParsedFeedItem[] = [];
  const seen = new Set<string>();
  const linkRe =
    /<a\b[^>]*href=["'](\/news\/dj_detail\?id=(\d+))["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = linkRe.exec(rawText)) !== null) {
    const relPath = m[1];
    const id = m[2];
    if (seen.has(id)) continue;
    const rawInner = m[3].replace(/<[^>]+>/g, ' ');
    const title = cleanText(rawInner, 240);
    if (!title || title.length < 6) continue;
    seen.add(id);
    const fullUrl = `https://www.latepost.com${relPath}`;
    items.push({
      guid: `latepost:${id}`,
      title,
      url: fullUrl,
      summaryRaw: title,
      contentHtml: '',
      publishedRaw: '',
      categories: ['晚点 LatePost'],
      image: '',
    });
  }
  if (items.length === 0) return null;
  return {
    format: 'rss',
    title: '晚点 LatePost 官方一手报道',
    items,
  };
}

/**
 * Extracts structured `paper`, `github`, and `project` links from academic entry URLs and body text.
 */
export function extractExtraLinksFromAcademicText(
  primaryUrl: string,
  text = ''
): { github?: string; paper?: string; project?: string } {
  const out: { github?: string; paper?: string; project?: string } = {};

  const arxivMatch = primaryUrl.match(/arxiv\.org\/(?:abs|pdf)\/(\d{4}\.\d{4,5})/i);
  if (arxivMatch) {
    out.paper = `https://arxiv.org/pdf/${arxivMatch[1]}`;
  } else {
    const oaPdfMatch = text.match(/OA PDF：(https:\/\/[^\s·]+)/i) || text.match(/PDF：(https:\/\/arxiv\.org\/pdf\/[^\s·]+)/i);
    if (oaPdfMatch) {
      out.paper = safeUrl(oaPdfMatch[1]) || undefined;
    } else if (/doi\.org\/|science\.org\/|nature\.com\/|ieeexplore\.ieee\.org/i.test(primaryUrl)) {
      out.paper = primaryUrl;
    }
  }

  if (/^https:\/\/github\.com\//i.test(primaryUrl)) {
    out.github = primaryUrl;
  } else {
    const ghMatch = text.match(/https?:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+/i);
    if (ghMatch) {
      out.github = safeUrl(ghMatch[0].replace(/[.,;)]+$/, '')) || undefined;
    }
  }

  const projMatch = text.match(
    /https?:\/\/[A-Za-z0-9_.-]+\.github\.io(?:\/[A-Za-z0-9_./-]*)?/i
  );
  if (projMatch) {
    out.project = safeUrl(projMatch[0].replace(/[.,;)]+$/, '')) || undefined;
  }

  return out;
}
