import {
  type ChannelSourceStatus,
  type StarFlowRepo,
  type StarRepoChange,
  type StarRepoEvent,
  type StarsReport,
} from '../types';
import {
  beijingDay,
  cleanText,
  mdEscapeText,
  mdSafeLink,
} from '../html-xml';
import { PROJECT_LIBRARY_SOURCES } from '../data/sources-catalog';
import { githubRestJson, resolveGitHubToken } from '../github-auth';
import { groupCatalogProjects, ROBOTICS_PROJECT_CATEGORY } from '../project-catalog';
import {
  getStarsStore,
  peekStarsStore,
  isCollectionDay,
  mutateStarsStore,
  readStarsSnapshot,
  visibleProjectCatalog,
} from '../store';

const RELEASES_FRAGMENT =
  'releases(first:20, orderBy:{field:CREATED_AT,direction:DESC}) { nodes { id name tagName url publishedAt isDraft isPrerelease description } }';
const COMMIT_FRAGMENT =
  'defaultBranchRef { name target { oid ... on Commit { committedDate messageHeadline url } } }';

function extractBriefPoints(markdownBody: string): string[] {
  const withoutCode = (markdownBody || '').replace(
    /^\s*(?:```|~~~)[\s\S]*?^\s*(?:```|~~~)\s*$/gm,
    ''
  );
  const points: string[] = [];
  for (let line of withoutCode.split(/\r?\n/)) {
    line = line
      .replace(/^\s*(?:[-*+]\s+|\d+\.\s+)/, '')
      .replace(/!?\[([^\]]*)\]\(https?:\/\/[^)]+\)/g, '$1')
      .trim();
    if (!line || /^[#><|]|^https?:\/\//i.test(line)) continue;
    line = line.replace(/\*\*/g, '').replace(/__/g, '').replace(/`/g, '').trim();
    const low = line.toLowerCase().replace(/:$/, '');
    if (['download', 'downloads', 'changelog', 'changes'].includes(low)) continue;
    if (low.startsWith('full changelog') || low.startsWith('new contributors')) continue;
    points.push(line.length > 240 ? line.slice(0, 239) + '…' : line);
    if (points.length === 3) break;
  }
  return points;
}

interface StarReleaseNode {
  id: string;
  name?: string;
  tagName?: string;
  url?: string;
  publishedAt?: string;
  isDraft?: boolean;
  isPrerelease?: boolean;
  description?: string;
}

interface StarInventoryNode {
  visibility: string;
  id: string;
  nameWithOwner: string;
  catalogName: string;
  url: string;
  defaultBranchRef?: {
    name?: string;
    target?: {
      oid?: string;
      committedDate?: string;
      messageHeadline?: string;
      url?: string;
    } | null;
  } | null;
  releases?: { nodes?: StarReleaseNode[] };
}

function buildLatestUpdate(repo: StarInventoryNode): { updatedAt: string; event: StarRepoEvent } | null {
  const releases = (repo.releases?.nodes || []).filter(
    (release) => release.id && !release.isDraft && release.publishedAt
  );
  const newestRelease = [...releases].sort(
    (a, b) => Date.parse(b.publishedAt || '') - Date.parse(a.publishedAt || '')
  )[0];
  const commit = repo.defaultBranchRef?.target;
  const branch = repo.defaultBranchRef?.name || '默认分支';
  const releaseMs = newestRelease?.publishedAt ? Date.parse(newestRelease.publishedAt) : NaN;
  const commitMs = commit?.committedDate ? Date.parse(commit.committedDate) : NaN;
  const releaseIsCurrent = Number.isFinite(releaseMs) && (!Number.isFinite(commitMs) || releaseMs >= commitMs);

  if (releaseIsCurrent && newestRelease?.publishedAt) {
    const title = cleanText(newestRelease.name || newestRelease.tagName || '新 Release', 120);
    const points = extractBriefPoints(newestRelease.description || '');
    return {
      updatedAt: newestRelease.publishedAt,
      event: {
        kind: 'Release',
        title: `${title}${newestRelease.isPrerelease ? '（预发布）' : ''}`,
        points: points.length > 0 ? points : [`标签：${newestRelease.tagName || title}`],
        sources: newestRelease.url ? [['Release 页面', newestRelease.url]] : [],
      },
    };
  }

  if (commit?.oid && commit.committedDate && Number.isFinite(commitMs)) {
    const headline = cleanText(commit.messageHeadline || '最新提交', 140);
    return {
      updatedAt: commit.committedDate,
      event: {
        kind: '默认分支',
        title: `${branch} · ${headline}`,
        points: [],
        sources: commit.url ? [['最新提交', commit.url]] : [],
      },
    };
  }

  return null;
}

async function fetchProjectInventory(projects: StarFlowRepo[], token: string) {
  const repos: StarInventoryNode[] = [];
  const unavailable: string[] = [];
  const batchSize = 40;
  for (let offset = 0; offset < projects.length; offset += batchSize) {
    const batch = projects.slice(offset, offset + batchSize);
    const fields = batch.map((project, index) => {
      const [owner, name] = project.fullName.split('/');
      return `r${index}: repository(owner:${JSON.stringify(owner)},name:${JSON.stringify(name)}) { `
        + `id nameWithOwner visibility url ${COMMIT_FRAGMENT} ${RELEASES_FRAGMENT} }`;
    });
    const response = await githubRestJson<{
      data?: Record<string, StarInventoryNode | null>;
      errors?: Array<{ type?: string; message?: string }>;
    }>('/graphql', { token, method: 'POST', body: { query: `query { ${fields.join(' ')} }` } });
    const error = response.errors?.find((item) => item.type !== 'NOT_FOUND');
    if (error || !response.data) {
      throw new Error(error?.message || 'GitHub 未返回公开仓库的检查结果');
    }

    for (const [index, project] of batch.entries()) {
      const repo = response.data[`r${index}`];
      if (repo === null || (repo && repo.visibility !== 'PUBLIC')) {
        unavailable.push(project.fullName);
        continue;
      }
      if (!repo?.id || !repo.nameWithOwner || !repo.url) {
        throw new Error(`未收到 ${project.fullName} 的仓库资料`);
      }
      repos.push({ ...repo, catalogName: project.fullName });
    }
  }
  return { repos, unavailable };
}

export async function runStarsCollection(options: { targetDay?: string } = {}): Promise<{
  day: string;
  changed: number;
  checked: number;
}> {
  if (options.targetDay !== undefined && !isCollectionDay(options.targetDay)) {
    throw new Error('采集日期必须为 YYYY-MM-DD 且不能晚于北京时间今天');
  }
  const day = options.targetDay || beijingDay();
  const store = await getStarsStore();
  const nowIso = new Date().toISOString();
  let inventory: Awaited<ReturnType<typeof fetchProjectInventory>>;
  try {
    const token = await resolveGitHubToken(true);
    if (!token) throw new Error('检查公开仓库更新需要配置 GitHub API 令牌');
    inventory = await fetchProjectInventory(store.catalog.repos, token);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await mutateStarsStore((draft) => {
      draft.lastError = msg;
    });
    throw new Error(msg);
  }

  const { repos, unavailable } = inventory;
  const previous = readStarsSnapshot(store);
  const isBaseline = !previous || Object.keys(previous.changes || {}).length === 0;
  const nextChanges: Record<string, StarRepoChange> = {};
  const newStates = { ...store.repoStates };
  let checkedCount = 0;
  let changedCount = 0;
  const publicIds = new Set<string>();

  for (const repo of repos) {
    checkedCount++;
    publicIds.add(repo.id);
    const kept = previous?.changes?.[repo.id];
    const lists = kept?.repo.lists || [];
    const latest = buildLatestUpdate(repo);
    const repoRef = {
      id: repo.id,
      name: repo.catalogName || repo.nameWithOwner,
      url: repo.url,
      lists,
    };
    if (latest) {
      const previousEvent = kept?.events[0];
      const unchanged =
        kept?.updatedAt === latest.updatedAt &&
        previousEvent?.kind === latest.event.kind &&
        previousEvent?.title === latest.event.title;
      if (!unchanged) changedCount++;
      nextChanges[repo.id] = unchanged && kept
        ? { ...kept, repo: repoRef }
        : { repo: repoRef, updatedAt: latest.updatedAt, events: [latest.event] };
    } else if (kept) {
      nextChanges[repo.id] = { ...kept, repo: repoRef };
    }

    const releases = (repo.releases?.nodes || []).filter((release) => release.id && !release.isDraft);
    newStates[repo.id] = {
      name: repo.catalogName || repo.nameWithOwner,
      branch: repo.defaultBranchRef?.name || '',
      head: repo.defaultBranchRef?.target?.oid || '',
      lastReleaseAt: releases[0]?.publishedAt || newStates[repo.id]?.lastReleaseAt || '',
      seenReleaseIds: releases.map((release) => release.id).slice(0, 40),
      checkedAt: nowIso,
    };
  }

  const visibleTracked = Math.max(checkedCount, store.catalog.repos.length - unavailable.length);
  const report: StarsReport = {
    day,
    timezone: 'Asia/Shanghai',
    since: previous?.until || nowIso,
    until: nowIso,
    baseline: isBaseline,
    tracked: visibleTracked,
    checked: checkedCount,
    lists: [...new Set(Object.values(nextChanges).flatMap((change) => change.repo.lists))],
    pending: [],
    changes: nextChanges,
  };

  await mutateStarsStore((draft) => {
    const liveRepoNames = new Set(draft.catalog.repos.map((r) => r.fullName.toLowerCase()));
    const removedSet = new Set((draft.removedProjects || []).map((name) => name.toLowerCase()));
    const isLiveName = (name: string) => {
      const lower = name.toLowerCase();
      return liveRepoNames.has(lower) && !removedSet.has(lower);
    };

    const mergedChanges: Record<string, StarRepoChange> = {};
    for (const [id, change] of Object.entries(nextChanges)) {
      if (isLiveName(change.repo.name)) {
        mergedChanges[id] = change;
      }
    }
    const mergedStates: typeof draft.repoStates = {};
    for (const [id, st] of Object.entries(draft.repoStates || {})) {
      if (isLiveName(st.name)) mergedStates[id] = st;
    }
    for (const [id, st] of Object.entries(newStates)) {
      if (isLiveName(st.name)) mergedStates[id] = st;
    }
    const mergedUnavailable = unavailable.filter((name) => isLiveName(name));
    const mergedPublicIds = [...publicIds].filter((id) => {
      const st = mergedStates[id];
      return !st || isLiveName(st.name);
    });
    const mergedTracked = Math.max(
      Object.keys(mergedChanges).length,
      draft.catalog.repos.length - mergedUnavailable.length
    );

    draft.publicRepoIds = mergedPublicIds;
    draft.unavailableProjects = mergedUnavailable;
    draft.repoStates = mergedStates;
    draft.latest = {
      ...report,
      tracked: mergedTracked,
      lists: [...new Set(Object.values(mergedChanges).flatMap((change) => change.repo.lists))],
      changes: mergedChanges,
    };
    draft.lastError = null;
  });

  return { day, changed: changedCount, checked: checkedCount };
}

export function groupStarsReport(report: StarsReport): Array<{ name: string; items: StarRepoChange[] }> {
  const groups = new Map<string, StarRepoChange[]>();
  const listOrder = [...report.lists, '仓库更新'];
  for (const name of listOrder) groups.set(name, []);

  for (const change of Object.values(report.changes || {})) {
    const listName = change.repo.lists[0] || '仓库更新';
    const arr = groups.get(listName) || [];
    arr.push(change);
    groups.set(listName, arr);
  }

  return [...groups.entries()]
    .filter(([, items]) => items.length > 0)
    .map(([name, items]) => ({
      name,
      items: items.sort((a, b) =>
        (b.updatedAt || '').localeCompare(a.updatedAt || '') || a.repo.name.localeCompare(b.repo.name)
      ),
    }));
}

export function buildStarsMarkdown(report: StarsReport, pickedNames?: string[]): string {
  const pickedSet = pickedNames
    ? new Set(
        [...new Set(pickedNames.map((n) => String(n).trim()).filter(Boolean))].slice(0, 500)
      )
    : null;
  const totalChanges = Object.keys(report.changes || {}).length;
  const filteredChanges = pickedSet
    ? Object.fromEntries(
        Object.entries(report.changes).filter(([, c]) => pickedSet.has(c.repo.name))
      )
    : report.changes;
  const subReport: StarsReport = {
    ...report,
    changes: filteredChanges,
    pending: [],
  };

  const lines = ['# 开源项目最新更新', ''];
  lines.push(`- 已检查 ${report.checked} / ${report.tracked} 个仓库`);
  if (pickedSet) {
    lines.push(`- 从 ${totalChanges} 个仓库的最新更新中选出 ${Object.keys(filteredChanges).length} 个`, '');
  } else {
    lines.push(`- ${totalChanges} 个仓库保留最近一次更新`, '');
  }

  if (report.baseline) {
    lines.push('首次检查已记下每个仓库当前的最新一次 Release 或默认分支提交。之后只覆盖有新更新的仓库。', '');
  }

  const grouped = groupStarsReport(subReport);
  if (grouped.length === 0) {
    lines.push('已收录的仓库还没有最新更新记录。', '');
  }
  for (const g of grouped) {
    lines.push(`## ${mdEscapeText(g.name)}`, '');
    for (const item of g.items) {
      lines.push(`### ${mdSafeLink(item.repo.name, item.repo.url)}`, '');
      if (item.updatedAt) lines.push(`最近更新 · ${mdEscapeText(item.updatedAt)}`, '');
      if (item.repo.lists.length > 1) {
        lines.push(`所属分组 · ${item.repo.lists.map(mdEscapeText).join('、')}`, '');
      }
      for (const ev of item.events) {
        lines.push(`- **${mdEscapeText(ev.kind)}** · ${mdEscapeText(ev.title)}`);
        for (const p of ev.points) lines.push(`  - ${mdEscapeText(p)}`);
        if (ev.sources.length > 0) {
          lines.push(
            '  - 来源 · ' + ev.sources.map(([lbl, u]) => mdSafeLink(lbl, u)).join(' · ')
          );
        }
      }
      lines.push('');
    }
  }

  return lines.join('\n').trim() + '\n';
}

function parseGitHubRepoSpec(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) throw new Error('请输入 GitHub 仓库地址或 owner/repo');
  const urlMatch = trimmed.match(
    /^https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9_.-]{1,100})\/([A-Za-z0-9_.-]{1,100})(?:\.git)?\/?$/i
  );
  if (urlMatch) {
    return `${urlMatch[1]}/${urlMatch[2]}`;
  }
  const slugMatch = trimmed
    .replace(/^github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '')
    .match(/^([A-Za-z0-9_.-]{1,100})\/([A-Za-z0-9_.-]{1,100})$/);
  if (slugMatch) {
    return `${slugMatch[1]}/${slugMatch[2]}`;
  }
  throw new Error('仓库格式无效，请输入 owner/repo 或 https://github.com/owner/repo');
}

export async function addProjectLibraryRepo(input: {
  repo: string;
  summary?: string;
  category?: string;
}): Promise<StarFlowRepo> {
  const parsed = parseGitHubRepoSpec(input.repo);
  const category = (input.category || '').trim() || ROBOTICS_PROJECT_CATEGORY;
  let fullName = parsed;
  let description = '';
  let language = '';
  let stars: number | undefined;

  try {
    const token = await resolveGitHubToken(false);
    const meta = await githubRestJson<{
      full_name?: string;
      description?: string | null;
      language?: string | null;
      stargazers_count?: number;
      private?: boolean;
    }>(`/repos/${parsed}`, { token });
    if (meta.private) {
      throw new Error('仅支持监控公开 GitHub 仓库');
    }
    if (meta.full_name) fullName = meta.full_name;
    description = (meta.description || '').trim();
    language = (meta.language || '').trim();
    if (typeof meta.stargazers_count === 'number') stars = meta.stargazers_count;
  } catch (err) {
    if (err instanceof Error && err.message.includes('仅支持监控公开')) {
      throw err;
    }
    // Offline or rate-limited: still allow adding repo with user-provided slug/summary
  }

  const summary = (input.summary || '').trim() || description || `${fullName} 具身智能开源仓库`;
  const created: StarFlowRepo = {
    fullName,
    description,
    language,
    stars: typeof stars === 'number' ? stars : null,
    summary: summary.slice(0, 400),
    category,
  };

  await mutateStarsStore((draft) => {
    const exists = draft.catalog.repos.some(
      (r) => r.fullName.toLowerCase() === created.fullName.toLowerCase()
    );
    if (exists) {
      throw new Error(`仓库 ${created.fullName} 已在监控列表中`);
    }
    draft.removedProjects = draft.removedProjects?.filter(name => name !== created.fullName.toLowerCase());
    draft.catalog.repos = [created, ...draft.catalog.repos];
    draft.catalog.groups = [...groupCatalogProjects(draft.catalog.repos).values()].map((g) =>
      g.map((r) => r.fullName)
    );
    draft.catalog.updatedAt = new Date().toISOString();
    if (Array.isArray(draft.unavailableProjects)) {
      draft.unavailableProjects = draft.unavailableProjects.filter(
        (n) => n.toLowerCase() !== created.fullName.toLowerCase()
      );
    }
    if (draft.latest) {
      draft.latest.tracked = visibleProjectCatalog(draft).repos.length;
    }
  });

  return created;
}

export async function removeProjectLibraryRepo(rawRepo: string): Promise<{ removed: string }> {
  const fullName = parseGitHubRepoSpec(rawRepo);
  const low = fullName.toLowerCase();

  await mutateStarsStore((draft) => {
    draft.removedProjects = [...new Set([...(draft.removedProjects || []), low])];
    const before = draft.catalog.repos.length;
    draft.catalog.repos = draft.catalog.repos.filter(
      (r) => r.fullName.toLowerCase() !== low
    );
    if (draft.catalog.repos.length === before) {
      throw new Error(`未找到监控仓库 ${fullName}`);
    }
    draft.catalog.groups = [...groupCatalogProjects(draft.catalog.repos).values()].map((g) =>
      g.map((r) => r.fullName)
    );
    draft.catalog.updatedAt = new Date().toISOString();

    const removedIds = new Set<string>();
    for (const [id, st] of Object.entries(draft.repoStates || {})) {
      if (st?.name?.toLowerCase() === low) {
        removedIds.add(id);
        delete draft.repoStates[id];
      }
    }
    if (Array.isArray(draft.publicRepoIds) && removedIds.size > 0) {
      draft.publicRepoIds = draft.publicRepoIds.filter((id) => !removedIds.has(id));
    }
    if (draft.latest?.changes) {
      for (const [id, ch] of Object.entries(draft.latest.changes)) {
        if (ch?.repo?.name?.toLowerCase() === low) {
          delete draft.latest.changes[id];
        }
      }
      const usedLists = new Set(
        Object.values(draft.latest.changes).flatMap((c) => c.repo.lists || [])
      );
      draft.latest.tracked = visibleProjectCatalog(draft).repos.length;
      draft.latest.checked = Object.keys(draft.latest.changes).length;
      draft.latest.lists = (draft.latest.lists || []).filter((l) => usedLists.has(l));
    }
  });

  return { removed: fullName };
}

export async function getStarsChannelView(_requestedDay?: string | null) {
  const store = await peekStarsStore();
  const today = beijingDay();
  const report = readStarsSnapshot(store);
  const rawErr = store.lastError && store.lastError !== 'null' ? store.lastError : '';
  const catalog = visibleProjectCatalog(store);
  const sources: ChannelSourceStatus[] = PROJECT_LIBRARY_SOURCES.map((d) => {
    const state = d.key === 'library' ? 'ok' : rawErr ? 'error' : report ? 'ok' : 'waiting';
    return {
      id: d.key,
      name: d.name,
      url: d.url,
      rule: d.rule,
      category: '开源项目库',
      enabled: true,
      state,
      stateLabel: state === 'ok' ? '已检查' : state === 'error' ? '未采集' : '等待首次检查',
      detail: d.key === 'library' ? `本地收录 ${catalog.repos.length} 个公开仓库` : rawErr,
      count: d.key === 'library' ? catalog.repos.length : report?.checked,
    };
  });

  let notice = '';
  if (rawErr) {
    notice = rawErr;
  } else if (!report || Object.keys(report.changes || {}).length === 0) {
    notice = '项目库已加载。点击「立即检查」后，会记下每个仓库当前的最新一次更新；之后只覆盖有新更新的仓库。';
  }

  const updatedAtByRepo = Object.fromEntries(
    Object.values(report?.changes || {})
      .filter((change) => change.updatedAt)
      .map((change) => [change.repo.name.toLowerCase(), change.updatedAt as string])
  );

  return {
    today,
    day: today,
    dates: [] as { day: string; count?: number }[],
    sources,
    notice,
    report,
    markdown: report ? buildStarsMarkdown(report) : '',
    extras: {
      groups: report ? groupStarsReport(report) : [],
      updatedAtByRepo,
      catalog,
    },
  };
}
