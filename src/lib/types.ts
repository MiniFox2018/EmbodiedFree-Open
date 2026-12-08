export type MatrixLayer = 'academic_open' | 'social_geek' | 'industry_oem';

export type SourcePlatform =
  | 'GitHub'
  | 'arXiv'
  | 'X_Twitter'
  | 'WeChat_MP'
  | 'Zhihu'
  | 'Official_Site'
  | 'Video_Channel'
  | 'Community';

export type SignalLevel = 'S' | 'A' | 'B';

export type TechDomain =
  | '本体与硬件'
  | '运控与RL'
  | 'VLA与具身大脑'
  | '仿真与数据集'
  | '开源工程与工具'
  | '产业与商业化';

export type ContentFormat =
  | 'GitHub代码'
  | '论文+Project'
  | '综述Survey'
  | '深度长文'
  | '真机视频'
  | '工具与URDF';

export type AcademicTier =
  | 'top_journal'
  | 'top_conf'
  | 'survey'
  | 'lab_blog'
  | 'tactile_dexterous'
  | 'dataset_benchmark'
  | 'open_code'
  | 'frontier_ai';

export type AcademicLensFilter = 'all' | AcademicTier;

export type NavMode = 'feed' | 'twitter' | 'learning';

export interface SourceDirectoryItem {
  source_id: string;
  name: string;
  layer_type: MatrixLayer;
  platform: SourcePlatform;
  url: string;
  rss_or_api?: string;
  signal_rating: SignalLevel;
  tags: string[];
  brief_intro: string;
  item_count?: number;
  academic_tier?: AcademicTier;
  venue_tag?: string;
}

export interface ExtraLinks {
  github?: string;
  paper?: string;
  project?: string;
  video?: string;
  models?: string;
}

export interface CuratedItem {
  item_id: string;
  title: string;
  tldr_summary: string;
  source_id: string;
  source_name: string;
  platform: SourcePlatform;
  layer_type: MatrixLayer;
  tech_domain: TechDomain;
  content_format: ContentFormat;
  direct_url: string;
  extra_links: ExtraLinks;
  is_pinned: boolean;
  node_ids: string[];
  upvote_count: number;
  published_at: string;
  academic_tier?: AcademicTier;
  venue_tag?: string;
}

export type StudyTrack =
  | 'python-core'
  | 'cpp-core'
  | 'cpp-modern'
  | 'cs-core'
  | 'cs-docker'
  | 'cs-linux'
  | 'cs-literacy'
  | 'cs-reverse'
  | 'data-science'
  | 'ai-core'
  | 'ai-math'
  | 'ai-ml'
  | 'ai-dl'
  | 'ai-perception'
  | 'ai-nlp'
  | 'llm-foundations'
  | 'llm-engineering'
  | 'agentic-patterns'
  | 'embodied-core';

export const STUDY_TRACK_DIRS: Record<StudyTrack, string> = {
  'python-core': 'python-core',
  'cpp-core': 'cpp/core',
  'cpp-modern': 'cpp/modern',
  'cs-core': 'cs-foundations',
  'cs-docker': 'cs-foundations/07-容器化与Docker',
  'cs-linux': 'cs-foundations/08-Linux系统与运维',
  'cs-literacy': 'cs-foundations/09-计算机使用与数字素养',
  'cs-reverse': 'cs-foundations/10-程序分析与逆向工程',
  'data-science': 'data-science',
  'ai-core': 'ai-foundations',
  'ai-math': 'ai-foundations/数学与数值计算专题',
  'ai-ml': 'ai-foundations/机器学习专题',
  'ai-dl': 'ai-foundations/深度学习专题',
  'ai-perception': 'ai-foundations/感知与多模态专题',
  'ai-nlp': 'ai-foundations/语言与文本专题',
  'llm-foundations': 'llm-foundations',
  'llm-engineering': 'llm-engineering',
  'agentic-patterns': 'agentic-patterns',
  'embodied-core': 'embodied-core',
};

export type LearningTrackFilter =
  | 'spine'
  | 'embodied'
  | 'python'
  | 'cpp'
  | 'cs'
  | 'ds'
  | 'ai'
  | 'llm-base'
  | 'llm-eng'
  | 'agent'
  | 'all';

export const SPINE_PHASE_NAMES: Record<0 | 1 | 2 | 3, string> = {
  0: 'Phase 0 · 编程、Linux 与容器起步（9 讲）',
  1: 'Phase 1 · 具身数学、生成模型与强化学习基础（10 讲）',
  2: 'Phase 2 · 机器人学、实时控制、接触仿真与运控小脑（13 讲）',
  3: 'Phase 3 · 三维多模态、VLA 微调编排与真机毕业合龙（10 讲）',
};

export function getNodeTrackFilter(
  node: Pick<LearningNode, 'note_track'>
): Exclude<LearningTrackFilter, 'all' | 'spine'> {
  const track = node.note_track;
  if (!track || track === 'embodied-core') return 'embodied';
  if (track === 'python-core') return 'python';
  if (track === 'cpp-core' || track === 'cpp-modern') return 'cpp';
  if (
    track === 'cs-core' ||
    track === 'cs-docker' ||
    track === 'cs-linux' ||
    track === 'cs-literacy' ||
    track === 'cs-reverse'
  ) {
    return 'cs';
  }
  if (track === 'data-science') return 'ds';
  if (
    track === 'ai-core' ||
    track === 'ai-math' ||
    track === 'ai-ml' ||
    track === 'ai-dl' ||
    track === 'ai-perception' ||
    track === 'ai-nlp'
  ) {
    return 'ai';
  }
  if (track === 'llm-foundations') return 'llm-base';
  if (track === 'llm-engineering') return 'llm-eng';
  return 'agent';
}

export function matchesLearningTrackFilter(
  node: Pick<LearningNode, 'note_track' | 'spine_order'>,
  filter: LearningTrackFilter
): boolean {
  if (filter === 'all') return true;
  if (filter === 'spine') return typeof node.spine_order === 'number';
  return getNodeTrackFilter(node) === filter;
}

export interface ResourceHighlightItem {
  title: string;
  url?: string;
  secondaryUrl?: { label: string; url: string };
  price?: string;
  duration?: string;
  spec?: string;
  recommended?: boolean;
  summary: string;
  tip?: string;
}

export interface ResourceSubTable {
  title: string;
  columns: string[];
  rows: string[][];
  defaultOpen?: boolean;
}

export interface ResourceGroup {
  id: string;
  label: string;
  badge?: string;
  intro?: string;
  items: ResourceHighlightItem[];
  tables?: ResourceSubTable[];
}

export interface LearningNode {
  node_id: string;
  stage_order: number;
  stage_name: string;
  title: string;
  category: string;
  parent_ids: string[];
  difficulty: 'Beginner' | 'Intermediate' | 'Advanced';
  summary: string;
  key_tools: string[];
  note_file?: string;
  note_track?: StudyTrack;
  resource_groups?: ResourceGroup[];
  spine_phase?: 0 | 1 | 2 | 3;
  spine_order?: number;
  tier?: 'core' | 'recommended' | 'elective';
}
