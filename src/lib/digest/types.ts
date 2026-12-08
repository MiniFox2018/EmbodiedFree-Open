import type { AcademicTier, SourceDirectoryItem, TechDomain } from '@/lib/types';

export type DigestChannelId =
  | 'rss'
  | 'news'
  | 'ghtrend'
  | 'stars';

export type FeedSubView = 'today' | DigestChannelId | 'sources';
export type RssScope = 'day' | 'recent';

export interface ChannelMeta {
  id: DigestChannelId;
  name: string;
  shortName: string;
  about: string;
  actionLabel: string;
  supportsToggle: boolean;
  minEnabled: number;
  statusWords: Record<string, string>;
}

export type SourceHealthState =
  | 'ok'
  | 'empty'
  | 'error'
  | 'paused'
  | 'cached'
  | 'retained'
  | 'partial'
  | 'limited'
  | 'baseline'
  | 'unchanged'
  | 'updates'
  | 'unavailable'
  | 'waiting';

export interface ChannelSourceStatus {
  id: string;
  directorySourceId?: string;
  rssKey?: string;
  name: string;
  url: string;
  rule: string;
  category?: string;
  limited?: boolean;
  enabled: boolean;
  removable?: boolean;
  state: SourceHealthState;
  stateLabel: string;
  detail: string;
  count?: number;
  lastCheckedAt?: string;
}

export interface HubBotSummary {
  key: DigestChannelId;
  name: string;
  shortName: string;
  about: string;
  busy: boolean;
  paused: boolean;
  ready: boolean;
  partial?: boolean;
  todayDay: string;
  latestDay: string;
  error: string;
  sections: string[];
  itemCount: number;
  embodiedCount: number;
  archiveItemCount?: number;
  archiveEmbodiedCount?: number;
  sourceTotal: number;
  sourceOk: number;
  sourceFailed: number;
}

export interface HubTodayPayload {
  day: string;
  nowTime: string;
  paused: boolean;
  schedule: string;
  supabaseConfigured: boolean;
  dataDir?: string;
  bots: HubBotSummary[];
  embodiedHighlights: BridgedEmbodiedItem[];
}

export interface BridgedEmbodiedItem {
  id: string;
  channel: DigestChannelId;
  channelName: string;
  sourceId: string;
  sourceName: string;
  title: string;
  url: string;
  summary: string;
  publishedAt: string;
  domain: TechDomain;
  platform?: SourceDirectoryItem['platform'];
  layerType?: SourceDirectoryItem['layer_type'];
  extraLinks?: { github?: string; paper?: string; project?: string };
  academicTier?: AcademicTier;
  venueTag?: string;
  isSurvey?: boolean;
}

/* ---------------- RSS Channel ---------------- */

export type RssFeedCategory =
  | '顶刊'
  | '顶会'
  | '综述'
  | '实验室'
  | '灵巧触觉'
  | '数据集'
  | '开源工程'
  | '阅读'
  | '产业媒体'
  | '报告'
  | '视频'
  | '播客'
  | '论文';

export interface RssFeedSourceConfig {
  id: number;
  key: string;
  kind: 'url' | 'file';
  location: string;
  name: string;
  category: RssFeedCategory;
  enabled: boolean;
  limited: boolean;
  removable: boolean;
  customOverride?: boolean;
  recentBaseline?: boolean;
  status: 'ok' | 'error' | 'paused' | 'waiting' | 'baseline';
  last_checked: string;
  last_error: string;
  entry_count: number;
}

export interface RssEntryItem {
  id: number;
  day: string;
  source_id: number;
  source: string;
  category: string;
  limited: boolean;
  title: string;
  url: string;
  summary: string;
  published: string;
  publishedFromFeed?: true;
  body: string;
  body_format?: 'markdown' | 'plain';
  body_note: string;
  image: string;
  full_text: boolean;
  embodied: boolean;
}

export interface RssRunMeta {
  sourceIds?: number[];
  succeeded?: number;
  id: string;
  time: string;
  day: string;
  added: number;
  failed: number;
  baseline: boolean;
  error?: string;
}

/* ---------------- News Channel ---------------- */

export interface NewsLink {
  label: string;
  url: string;
}

export interface NewsItem {
  key: string;
  source: string;
  source_name: string;
  section: 'tech' | 'papers' | 'hot' | 'report' | 'video' | 'podcast';
  title: string;
  url: string;
  summary: string;
  note: string;
  when: string;
  published_at?: string;
  rank: number;
  score: number;
  source_url: string;
  links: NewsLink[];
  embodied: boolean;
}

export interface NewsSourceRun {
  id: string;
  name: string;
  url: string;
  rule: string;
  state: 'ok' | 'empty' | 'limited' | 'unavailable' | 'retained' | 'paused';
  detail: string;
  count: number;
}

export interface NewsEdition {
  day: string;
  generated_at: string;
  items: NewsItem[];
  sources: NewsSourceRun[];
}

/* ---------------- GhTrend Channel ---------------- */

export interface GhTrendRepo {
  name: string;
  url: string;
  trendshift_url?: string;
  description: string;
  language: string;
  trendshift_rank?: number;
  github_rank?: number;
  stars_gained?: number | null;
  github_stars_today?: number | null;
  stars?: number | null;
  forks?: number | null;
  embodied: boolean;
}

export interface GhTrendReport {
  date: string;
  source_date: string;
  generated_at: string;
  status: 'complete' | 'partial';
  trendshift: GhTrendRepo[];
  github: GhTrendRepo[] | null;
  both: GhTrendRepo[] | null;
  sources: {
    trendshift: { status: 'ok' | 'error'; count: number; error?: string };
    github: { status: 'ok' | 'error'; count: number; error?: string };
  };
}

/* ---------------- Remote Recruiting Channel ---------------- */

export interface StartupEntry {
  key: string;
  title: string;
  url: string;
  date: string;
  summary: string;
  fields: Record<string, string>;
  signal: string;
  day_label: string;
}

export interface StartupEvent {
  source_key: string;
  source: string;
  group: 'jobs';
  entry: StartupEntry;
  before?: StartupEntry | null;
  latest?: boolean;
  lesson: string;
}

export interface StartupSourceReport {
  key: string;
  name: string;
  group: 'jobs';
  url: string;
  rule: string;
  label: 'baseline' | 'unchanged' | 'updates' | 'error' | 'paused';
  detail: string;
  count: number;
}

export interface StartupReport {
  day: string;
  generated_at: string;
  events: StartupEvent[];
  sources: Record<string, StartupSourceReport>;
}

/* ---------------- Skills Channel ---------------- */

export interface SkillCandidateDetails {
  author?: string;
  handle?: string;
  author_url?: string;
  avatar?: string;
  kind?: string;
  topics?: string[];
  post_url?: string;
  x_posts?: { label: string; url: string }[];
  projects?: { role: string; name: string; url: string }[];
  images?: string[];
  board?: string;
  rank?: number;
  repo?: string;
  repo_url?: string;
  publisher?: string;
  category?: string;
  version?: string;
  source_channel?: string;
  labels?: string;
  alt_description?: string;
  description?: string;
  upstream_url?: string;
  homepage?: string;
  created_at?: string;
  updated_at?: string;
  score?: number;
  installs?: number;
  downloads?: number;
  stars?: number;
  summary?: string;
}

export interface SkillCandidate {
  source: string;
  kind: 'skill' | 'tool';
  name: string;
  url: string;
  upstream: string;
  function: string;
  use: string;
  date: string;
  heat: string;
  rank: number;
  details: SkillCandidateDetails;
}

export interface SkillsSourceStatus {
  key: string;
  name: string;
  kind: 'skill' | 'tool';
  url: string;
  rule: string;
  state: 'ok' | 'empty' | 'error' | 'paused';
  detail: string;
  count: number;
}

export interface SkillsReport {
  day: string;
  finished: string;
  items: SkillCandidate[];
  sources: Record<string, SkillsSourceStatus>;
}

/* ---------------- Misc Channel ---------------- */

export interface MiscBiasPayload {
  slug: string;
  title: string;
  english: string;
  hook: string;
  lede: string;
  tags: string[];
  blocks: {
    type: 'p' | 'h' | 'li' | 'label' | 'line' | 'ref';
    text: string;
    who?: string;
    url?: string;
  }[];
  url: string;
}

export interface MiscMingjuItem {
  path: string;
  quote: string;
  url: string;
  source: string;
  vernacular: string;
  note: string;
}

export interface MiscBookPayload {
  id?: string | number;
  title: string;
  authors: string;
  year?: string | number;
  score?: number;
  mentions?: number;
  commenters?: number;
  recommended?: number;
  critical?: number;
  topics: string[];
  url: string;
  why: string;
  discussion: string;
  reason: string;
}

export interface MiscPaperPayload {
  id: string | number;
  title_zh: string;
  title_en: string;
  one: string;
  category: string;
  year?: string | number;
  score?: number;
  comments_count?: number;
  url: string;
  guide: string;
  discussion: string;
  links: { label: string; url: string }[];
  reason: string;
  pool_size: number;
}

export interface MiscSourceStatus {
  name: string;
  url: string;
  rule: string;
  state: 'ok' | 'error' | 'paused';
  detail: string;
}

export interface MiscReport {
  day: string;
  generated_at: string;
  sections: {
    bias?: MiscBiasPayload | null;
    mingju?: MiscMingjuItem[] | null;
    book?: MiscBookPayload | null;
    paper?: MiscPaperPayload | null;
  };
  sources: Record<string, MiscSourceStatus>;
}

/* ---------------- Stars & StarFlow Channel ---------------- */

export interface StarRepoEvent {
  kind: 'Release' | '默认分支';
  title: string;
  points: string[];
  sources: [string, string][];
}

export interface StarRepoChange {
  repo: {
    id: string;
    name: string;
    url: string;
    lists: string[];
  };
  /** When this latest update happened, not when it was checked. */
  updatedAt?: string;
  events: StarRepoEvent[];
}

export interface StarsReport {
  day: string;
  account?: string; // Present in legacy reports.
  timezone: string;
  since: string;
  until: string;
  baseline: boolean;
  tracked: number;
  checked: number;
  lists: string[];
  pending: string[];
  changes: Record<string, StarRepoChange>;
}

export interface StarFlowRepo {
  fullName: string;
  description: string;
  summary?: string;
  category?: string;
  language: string;
  stars: number | null;
}

export interface StarFlowCatalog {
  updatedAt: string;
  source: 'local';
  repos: StarFlowRepo[];
  groups: string[][];
  error?: string | null;
}

/* ---------------- Channel API Response Union ---------------- */

export interface ChannelDateMeta {
  day: string;
  count?: number;
  note?: string;
}

export interface ChannelResponse<T = unknown> {
  channel: DigestChannelId;
  meta: ChannelMeta;
  today: string;
  day: string;
  running: boolean;
  problem: string;
  notice: string;
  dates: ChannelDateMeta[];
  sources: ChannelSourceStatus[];
  report: T | null;
  markdown: string;
  embodiedKeys?: string[];
  extras?: Record<string, unknown>;
}

/* ---------------- Unified Source Matrix Extension ---------------- */

export interface UnifiedSourceItem extends SourceDirectoryItem {
  origin: 'embodiedfree' | 'digesthub';
  channel?: DigestChannelId;
  sourceKey?: string;
  rssKey?: string;
  tech_domains?: TechDomain[];
  category?: string;
  rule?: string;
  limited?: boolean;
  enabled?: boolean;
  removable?: boolean;
  healthState?: SourceHealthState;
  healthLabel?: string;
  healthDetail?: string;
  lastCount?: number;
}
