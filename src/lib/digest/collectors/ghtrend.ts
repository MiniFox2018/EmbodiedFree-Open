import type { ChannelSourceStatus, GhTrendRepo, GhTrendReport } from '../types';
import {
  beijingDay,
  cleanText,
  decodeNextFlightStream,
  extractJsonValueAt,
  isEmbodiedMatch,
  mdEscapeText,
  mdSafeLink,
  parseHtmlTree,
  safeFetchJson,
  safeFetchText,
  shiftDay,
} from '../html-xml';
import { GHTREND_SOURCES } from '../data/sources-catalog';
import { githubRestJson, resolveGitHubToken } from '../github-auth';
import {
  getGhTrendStore,
  peekGhTrendStore,
  hasOwn,
  isCollectionDay,
  mutateGhTrendStore,
  pickDisplayDay,
  pruneEditionsMap,
  sortDatesDesc,
} from '../store';

const TRENDSHIFT_URL = 'https://trendshift.io/?trending-range=1';
const GITHUB_TRENDING_URL = 'https://github.com/trending?since=daily';
const SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/;

function validSlug(name: unknown): name is string {
  if (typeof name !== 'string' || !SLUG_RE.test(name)) return false;
  const repo = name.split('/')[1];
  return repo !== '.' && repo !== '..';
}

interface TrendshiftRawRow {
  full_name?: string;
  rank?: number;
  repository_stars?: number;
  repository_stars_gained?: number;
  repository_id?: number;
  repository_language?: string;
  language?: string;
  repository_description?: string;
  date?: string;
}

function parseTrendshiftHtml(html: string): { rows: GhTrendRepo[]; sourceDate: string } {
  const decoded = decodeNextFlightStream(html);
  const re = /"initialData"\s*:\s*(?=\[)/g;
  let m: RegExpExecArray | null;

  while ((m = re.exec(decoded)) !== null) {
    try {
      const start = decoded.indexOf('[', m.index);
      if (start === -1) continue;
      const arr = extractJsonValueAt(decoded, start);
      if (!Array.isArray(arr)) continue;
      if (!arr.some((r) => r && typeof r === 'object' && 'repository_stars_gained' in r)) {
        continue;
      }

      const unique = new Map<string, GhTrendRepo & { sourceDate: string }>();
      for (const raw of arr as TrendshiftRawRow[]) {
        if (!validSlug(raw.full_name)) continue;
        if (typeof raw.rank !== 'number' || raw.rank <= 0) continue;
        if (typeof raw.repository_stars !== 'number' || raw.repository_stars < 0) continue;
        if (typeof raw.repository_stars_gained !== 'number') continue;
        if (typeof raw.repository_id !== 'number' || raw.repository_id <= 0) continue;
        const sourceDate = typeof raw.date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(raw.date)
          ? raw.date.slice(0, 10)
          : beijingDay();
        const desc = cleanText(raw.repository_description, 1200);
        const lang = cleanText(raw.repository_language || raw.language, 80);
        const slugLower = raw.full_name.toLowerCase();
        if (!unique.has(slugLower)) {
          unique.set(slugLower, {
            name: raw.full_name,
            url: `https://github.com/${raw.full_name}`,
            trendshift_url: `https://trendshift.io/repositories/${raw.repository_id}`,
            trendshift_rank: raw.rank,
            stars: raw.repository_stars,
            stars_gained: raw.repository_stars_gained,
            language: lang,
            description: desc,
            embodied: isEmbodiedMatch(raw.full_name, desc),
            sourceDate,
          });
        }
      }

      const sorted = [...unique.values()].sort(
        (a, b) => (a.trendshift_rank ?? 999) - (b.trendshift_rank ?? 999)
      );
      if (sorted.length > 0) {
        return {
          sourceDate: sorted[0].sourceDate,
          rows: sorted.map(({ sourceDate: _sd, ...rest }) => rest),
        };
      }
    } catch {
      // try next initialData match
    }
  }
  throw new Error('Trendshift 页面没有可识别的日榜动量数据');
}

function parseGithubTrendingHtml(html: string): GhTrendRepo[] {
  const tree = parseHtmlTree(html);
  const rows: GhTrendRepo[] = [];
  const seen = new Set<string>();

  for (const article of tree.all('article', (n) => n.hasClass('Box-row'))) {
    const h2 = article.first('h2');
    const headingAnchor = h2?.first('a');
    const href = headingAnchor?.attr('href') || '';
    const slug = href.replace(/^\//, '').replace(/\/$/, '').trim();
    if (!validSlug(slug) || seen.has(slug.toLowerCase())) continue;
    seen.add(slug.toLowerCase());

    const descNode = article.first('p');
    const description = cleanText(descNode?.text(1200) || '', 1200);
    const langNode = article.first('span', (n) => n.attr('itemprop') === 'programmingLanguage');
    const language = cleanText(langNode?.text(100) || '', 80);

    const starAnchor = article.first('a', (n) => n.attr('href') === `/${slug}/stargazers`);
    const starsDigits = starAnchor?.text(50).replace(/,/g, '').match(/\d+/)?.[0];
    const stars = starsDigits ? Number.parseInt(starsDigits, 10) : null;

    const todaySpan = article.first('span', (n) => n.hasClass('float-sm-right'));
    const todayMatch = todaySpan?.text(80).match(/([\d,]+)\s*stars?\s*today/i);
    const githubStarsToday = todayMatch
      ? Number.parseInt(todayMatch[1].replace(/,/g, ''), 10)
      : null;

    rows.push({
      name: slug,
      url: `https://github.com/${slug}`,
      description,
      language,
      stars,
      github_stars_today: githubStarsToday,
      github_rank: rows.length + 1,
      embodied: isEmbodiedMatch(slug, description),
    });
  }

  if (rows.length === 0) {
    throw new Error('GitHub Trending 页面没有可识别的日榜仓库');
  }
  return rows;
}

export async function runGhTrendCollection(options: { targetDay?: string; trigger?: string } = {}): Promise<{
  date: string;
  status: 'complete' | 'partial';
  count: number;
}> {
  if (options.targetDay !== undefined && !isCollectionDay(options.targetDay)) {
    throw new Error('采集日期必须为 YYYY-MM-DD 且不能晚于北京时间今天');
  }
  const day = options.targetDay || beijingDay();
  const nowIso = new Date().toISOString();

  let trendshiftParsed: { rows: GhTrendRepo[]; sourceDate: string } | null = null;
  let trendError = '';
  let githubRows: GhTrendRepo[] | null = null;
  let githubError = '';

  const [tSettled, gSettled] = await Promise.allSettled([
    safeFetchText(TRENDSHIFT_URL, { timeoutMs: 24000, retries: 2, userAgent: 'GhTrendBot/1.0' }).then(
      parseTrendshiftHtml
    ),
    safeFetchText(GITHUB_TRENDING_URL, { timeoutMs: 28000, retries: 2, userAgent: 'GhTrendBot/1.0' }).then(
      parseGithubTrendingHtml
    ),
  ]);

  if (tSettled.status === 'fulfilled') {
    trendshiftParsed = tSettled.value;
  } else {
    trendError =
      tSettled.reason instanceof Error ? tSettled.reason.message : String(tSettled.reason);
  }

  const token = await resolveGitHubToken(false);

  if (gSettled.status === 'fulfilled') {
    githubRows = gSettled.value;
  } else {
    githubError =
      gSettled.reason instanceof Error ? gSettled.reason.message : String(gSettled.reason);
    // Resilient fallback: query GitHub Search REST API for surging recent repositories when github.com/trending HTML times out
    try {
      const sinceDay = shiftDay(day, -7);
      const searchHeaders: Record<string, string> = {
        Accept: 'application/vnd.github+json',
      };
      if (token) searchHeaders.Authorization = `Bearer ${token}`;
      const searchRes = await safeFetchJson<{
        items?: Array<{
          full_name?: string;
          html_url?: string;
          description?: string;
          language?: string;
          stargazers_count?: number;
        }>;
      }>(
        `https://api.github.com/search/repositories?q=(robotics+OR+embodied+OR+humanoid+OR+mujoco+OR+lerobot)+created:%3E${sinceDay}+stars:%3E10&sort=stars&order=desc&per_page=25`,
        { timeoutMs: 16000, retries: 1, headers: searchHeaders }
      );
      if (Array.isArray(searchRes.items) && searchRes.items.length > 0) {
        githubRows = searchRes.items
          .filter((it) => validSlug(it.full_name))
          .map((it, idx) => {
            const slug = it.full_name!;
            const desc = cleanText(it.description || '', 1200);
            return {
              name: slug,
              url: `https://github.com/${slug}`,
              description: desc,
              language: cleanText(it.language || '', 80),
              stars: typeof it.stargazers_count === 'number' ? it.stargazers_count : null,
              github_stars_today: null,
              github_rank: idx + 1,
              embodied: isEmbodiedMatch(slug, desc),
            };
          });
        if (githubRows.length > 0) {
          githubError = '';
        }
      }
    } catch {
      // keep original githubError if fallback also fails
    }
  }

  if (!trendshiftParsed && !githubRows) {
    const errText = [trendError && `Trendshift: ${trendError}`, githubError && `GitHub: ${githubError}`]
      .filter(Boolean)
      .join('；');
    await mutateGhTrendStore((draft) => {
      draft.attempts.push({ date: day, at: nowIso, trigger: options.trigger || 'manual', status: 'error', error: errText });
      draft.attempts = draft.attempts.slice(-40);
    });
    throw new Error(errText || 'Trendshift 与 GitHub 日榜均无法读取');
  }

  const trendRows = trendshiftParsed?.rows || [];

  // Enrich Trendshift repos missing description/language (up to 12 with token, or 5 unauthenticated)
  if (trendRows.length > 0) {
    const needMeta = trendRows.filter((r) => !r.description).slice(0, token ? 12 : 5);
    await Promise.all(
      needMeta.map(async (repo) => {
        try {
          const info = token
            ? await githubRestJson<{
                private?: boolean;
                description?: string;
                language?: string;
                stargazers_count?: number;
              }>(`/repos/${repo.name}`, { token })
            : await safeFetchJson<{
                private?: boolean;
                description?: string;
                language?: string;
                stargazers_count?: number;
              }>(`https://api.github.com/repos/${repo.name}`, {
                timeoutMs: 8000,
                retries: 0,
                headers: { Accept: 'application/vnd.github+json' },
              });
          if (info && info.private === false) {
            if (!repo.description && info.description) {
              repo.description = cleanText(info.description, 1200);
            }
            if (!repo.language && info.language) {
              repo.language = info.language;
            }
            repo.embodied = isEmbodiedMatch(repo.name, repo.description);
          }
        } catch {
          // optional enrichment
        }
      })
    );
  }

  // Strict Embodied AI & Robotics filter on both Trendshift and GitHub Trending boards
  const filteredTrendRows = trendRows.filter((r) => isEmbodiedMatch(r.name, r.description));
  let filteredGithubRows = githubRows
    ? githubRows.filter((r) => isEmbodiedMatch(r.name, r.description))
    : null;

  // When general daily GitHub Trending has < 5 embodied/robotics repos, augment via GitHub Search API
  if (!filteredGithubRows || filteredGithubRows.length < 5) {
    try {
      const sinceDay = shiftDay(day, -14);
      const searchHeaders: Record<string, string> = {
        Accept: 'application/vnd.github+json',
      };
      if (token) searchHeaders.Authorization = `Bearer ${token}`;
      const searchRes = await safeFetchJson<{
        items?: Array<{
          full_name?: string;
          description?: string;
          language?: string;
          stargazers_count?: number;
        }>;
      }>(
        `https://api.github.com/search/repositories?q=(robotics+OR+embodied+OR+humanoid+OR+mujoco+OR+lerobot)+pushed:%3E${sinceDay}+stars:%3E50&sort=stars&order=desc&per_page=20`,
        { timeoutMs: 16000, retries: 1, headers: searchHeaders }
      );
      if (Array.isArray(searchRes.items) && searchRes.items.length > 0) {
        const existing = new Set((filteredGithubRows || []).map((r) => r.name.toLowerCase()));
        const augmented: GhTrendRepo[] = [...(filteredGithubRows || [])];
        for (const it of searchRes.items) {
          if (!validSlug(it.full_name)) continue;
          const slug = it.full_name;
          if (existing.has(slug.toLowerCase())) continue;
          const desc = cleanText(it.description || '', 1200);
          if (!isEmbodiedMatch(slug, desc)) continue;
          existing.add(slug.toLowerCase());
          augmented.push({
            name: slug,
            url: `https://github.com/${slug}`,
            description: desc,
            language: cleanText(it.language || '', 80),
            stars: typeof it.stargazers_count === 'number' ? it.stargazers_count : null,
            github_stars_today: null,
            github_rank: augmented.length + 1,
            embodied: true,
          });
          if (augmented.length >= 15) break;
        }
        if (augmented.length > 0) {
          filteredGithubRows = augmented;
          githubError = '';
        }
      }
    } catch {
      // keep filtered rows if search enrichment fails
    }
  }

  // Compute intersection ("双榜") ordered by Trendshift rank
  let bothRows: GhTrendRepo[] | null = null;
  if (filteredGithubRows && filteredTrendRows.length > 0) {
    const ghMap = new Map(filteredGithubRows.map((r) => [r.name.toLowerCase(), r]));
    bothRows = filteredTrendRows
      .filter((t) => ghMap.has(t.name.toLowerCase()))
      .map((t) => {
        const gh = ghMap.get(t.name.toLowerCase())!;
        return {
          ...t,
          description: t.description || gh.description,
          language: t.language || gh.language,
          github_rank: gh.github_rank,
          github_stars_today: gh.github_stars_today,
          stars: t.stars ?? gh.stars,
          embodied: true,
        };
      });
  }

  const status: 'complete' | 'partial' = trendshiftParsed && filteredGithubRows ? 'complete' : 'partial';

  const report: GhTrendReport = {
    date: day,
    source_date: trendshiftParsed?.sourceDate || day,
    generated_at: nowIso,
    status,
    trendshift: filteredTrendRows,
    github: filteredGithubRows,
    both: bothRows,
    sources: {
      trendshift: trendshiftParsed
        ? { status: 'ok', count: filteredTrendRows.length }
        : { status: 'error', count: 0, error: trendError },
      github: filteredGithubRows
        ? { status: 'ok', count: filteredGithubRows.length }
        : { status: 'error', count: 0, error: githubError },
    },
  };

  await mutateGhTrendStore((draft) => {
    const prev = hasOwn(draft.reports, day) ? draft.reports[day] : undefined;
    // Never downgrade a complete report on the same day to partial/broken
    if (!prev || prev.status !== 'complete' || status === 'complete') {
      draft.reports[day] = report;
    }
    pruneEditionsMap(draft.reports);
    draft.attempts.push({
      date: day,
      at: nowIso,
      trigger: options.trigger || 'manual',
      status,
      error: [trendError, githubError].filter(Boolean).join('；'),
    });
    draft.attempts = draft.attempts.slice(-40);
  });

  return {
    date: day,
    status,
    count: filteredTrendRows.length + (filteredGithubRows?.length ?? 0),
  };
}

function repoUniqueId(r: GhTrendRepo): string {
  return (r.name || r.url || '').trim().toLowerCase();
}

export function buildGhTrendMarkdown(report: GhTrendReport, pickedKeys?: string[]): string {
  const pickedSet = pickedKeys
    ? new Set(
        [...new Set(pickedKeys.map((k) => String(k).trim()).filter(Boolean))].slice(0, 500)
      )
    : null;
  const pickFilter = (boardKey: string, rows: GhTrendRepo[]) =>
    pickedSet
      ? rows.filter(
          (r, i) =>
            pickedSet.has(`${boardKey}:${i}`) ||
            pickedSet.has(r.name) ||
            pickedSet.has(r.url)
        )
      : rows;

  const rawTrend = pickFilter('trendshift', report.trendshift || []);
  const rawGithub = pickFilter('github', report.github || []);
  const rawBoth = pickFilter('both', report.both || []);

  // Deduplicate selected repos across both -> trendshift -> github when selective picks are used
  const seenPicked = new Set<string>();
  const dedupPicked = (rows: GhTrendRepo[]) =>
    rows.filter((r) => {
      const id = repoUniqueId(r);
      if (!id || seenPicked.has(id)) return false;
      seenPicked.add(id);
      return true;
    });

  const both = pickedSet ? dedupPicked(rawBoth) : rawBoth;
  const trend = pickedSet ? dedupPicked(rawTrend) : rawTrend;
  const github = pickedSet ? dedupPicked(rawGithub) : rawGithub;

  const allUniqueSet = new Set<string>();
  for (const r of [
    ...(report.trendshift || []),
    ...(report.github || []),
    ...(report.both || []),
  ]) {
    const id = repoUniqueId(r);
    if (id) allUniqueSet.add(id);
  }
  const totalUniqueCount = allUniqueSet.size;
  const pickedUniqueCount = seenPicked.size;

  const lines = [`# GitHub 趋势双榜日报 · ${report.date}`, ''];
  if (pickedSet) {
    lines.push(`- 从本期双榜共 ${totalUniqueCount} 条中选出 ${pickedUniqueCount} 条`, '');
  } else {
    lines.push(
      `- Trendshift ${report.trendshift.length} 条 · GitHub Trending ${report.github ? report.github.length : '待核对'} 条 · 双榜 ${report.both ? report.both.length : '待核对'} 条`,
      ''
    );
  }

  // Embodied column
  const embodiedAll = new Map<string, GhTrendRepo>();
  for (const r of [...(both || []), ...trend, ...github]) {
    if (r.embodied && !embodiedAll.has(r.name.toLowerCase())) {
      embodiedAll.set(r.name.toLowerCase(), r);
    }
  }
  if (embodiedAll.size > 0) {
    lines.push('## ✦ 具身智能与人形机器人', '');
    for (const r of embodiedAll.values()) {
      lines.push(
        `- ${mdSafeLink(r.name, r.url)}${r.description ? ` — ${mdEscapeText(r.description)}` : ''}`
      );
    }
    lines.push('');
  }

  const writeBoard = (heading: string, rows: GhTrendRepo[], kind: 'trend' | 'gh' | 'both') => {
    if (rows.length === 0) return;
    lines.push(`## ${heading}`, '');
    for (const r of rows) {
      const rank = kind === 'gh' ? r.github_rank : r.trendshift_rank;
      const metrics =
        kind === 'both'
          ? `Trendshift #${r.trendshift_rank} (+${r.stars_gained ?? 0}) · GitHub #${r.github_rank} (+${r.github_stars_today ?? 0} today)`
          : kind === 'trend'
          ? `+${r.stars_gained ?? 0} Stars 新增 · 累计 ${r.stars ?? '—'}`
          : `+${r.github_stars_today ?? 0} today · 累计 ${r.stars ?? '—'}`;
      lines.push(`- **#${rank ?? '—'}** ${mdSafeLink(r.name, r.url)} [${r.language || '未标注'}] (${metrics})`);
      if (r.description) lines.push(`  - ${mdEscapeText(r.description)}`);
    }
    lines.push('');
  };

  writeBoard('Trendshift Today', trend, 'trend');
  writeBoard('GitHub Trending Daily', github, 'gh');
  writeBoard('双榜交集（Trendshift × GitHub）', both, 'both');

  return lines.join('\n').trim() + '\n';
}

export async function getGhTrendChannelView(requestedDay?: string | null) {
  const store = await peekGhTrendStore();
  const today = beijingDay();
  const dateKeys = sortDatesDesc(Object.keys(store.reports));
  const day = pickDisplayDay(dateKeys, requestedDay);
  const rawReport = hasOwn(store.reports, day) ? store.reports[day] || null : null;
  const filterEmbodied = (rows: GhTrendRepo[] | null | undefined) =>
    rows ? rows.filter((r) => isEmbodiedMatch(r.name, r.description)) : rows;
  const report: GhTrendReport | null = rawReport
    ? {
        ...rawReport,
        trendshift: filterEmbodied(rawReport.trendshift) || [],
        github: filterEmbodied(rawReport.github) ?? null,
        both: filterEmbodied(rawReport.both) ?? null,
        sources: {
          trendshift: {
            ...rawReport.sources.trendshift,
            count: (filterEmbodied(rawReport.trendshift) || []).length,
          },
          github: {
            ...rawReport.sources.github,
            count: (filterEmbodied(rawReport.github) || []).length,
          },
        },
      }
    : null;
  const failedAttempt = !report
    ? [...(store.attempts || [])]
        .reverse()
        .find((a) => a.date === day && a.status === 'error') || null
    : null;

  const sources: ChannelSourceStatus[] = GHTREND_SOURCES.map((def) => {
    const repSrc =
      def.key === 'trendshift'
        ? report?.sources?.trendshift
        : report?.sources?.github;
    const st = repSrc
      ? repSrc.status === 'ok'
        ? 'ok'
        : 'partial'
      : failedAttempt
      ? 'error'
      : 'waiting';
    return {
      id: def.key,
      name: def.name,
      url: def.url,
      rule: def.rule,
      category: '双榜',
      enabled: true,
      state: st,
      stateLabel:
        st === 'ok'
          ? '已采集'
          : st === 'partial'
          ? '待核对'
          : st === 'error'
          ? '采集失败'
          : '等待首次采集',
      detail: repSrc?.error || failedAttempt?.error || '',
      count: repSrc?.count ?? 0,
    };
  });

  const dates = dateKeys.map((d) => {
    const rep = store.reports[d];
    const tsCount = (rep?.trendshift || []).filter((r) => isEmbodiedMatch(r.name, r.description)).length;
    const ghCount = (rep?.github || []).filter((r) => isEmbodiedMatch(r.name, r.description)).length;
    return {
      day: d,
      count: tsCount + ghCount,
      note: rep?.status === 'partial' ? '待核对' : undefined,
    };
  });

  const notice = !report
    ? failedAttempt
      ? `GitHub 趋势双榜采集失败：${failedAttempt.error || 'Trendshift 与 GitHub Trending 均未能读取'}，请点击「立即采集」重试。`
      : '尚未采集 GitHub 趋势双榜，点击「立即采集」读取 Trendshift 与 GitHub Trending Daily。'
    : report.status === 'partial'
    ? '部分榜单未能完整读取，缺失项已保留为待核对状态。'
    : '';

  return {
    today,
    day,
    dates,
    sources,
    notice,
    report,
    markdown: report ? buildGhTrendMarkdown(report) : '',
  };
}
