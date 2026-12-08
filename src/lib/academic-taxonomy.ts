import type {
  AcademicLensFilter,
  AcademicTier,
  CuratedItem,
  SourceDirectoryItem,
} from './types';
import type { UnifiedSourceItem } from './digest/types';

export interface AcademicLensOption {
  value: AcademicLensFilter;
  label: string;
  shortLabel: string;
  emoji: string;
  desc: string;
  activeClass: string;
}

export const ACADEMIC_LENS_OPTIONS: AcademicLensOption[] = [
  {
    value: 'all',
    label: '⚡ 全部精选',
    shortLabel: '全部',
    emoji: '⚡',
    desc: '全栈具身论文、顶刊顶会、权威综述、高校实验室、灵巧触觉、真机数据集与基座AI一手流',
    activeClass: 'border-[#1C1F26] bg-[#007F83] text-white',
  },
  {
    value: 'top_journal',
    label: '🏆 机器人顶刊',
    shortLabel: '顶刊',
    emoji: '🏆',
    desc: 'Science Robotics / IEEE T-RO / IJRR / RA-L / ToH / Soft Robotics / JFR',
    activeClass: 'border-[#1C1F26] bg-[#FFB800] text-[#1C1F26]',
  },
  {
    value: 'top_conf',
    label: '🎓 具身顶会',
    shortLabel: '顶会',
    emoji: '🎓',
    desc: 'RSS / CoRL / ICRA / IROS / Humanoids / CVPR·NeurIPS·ICLR',
    activeClass: 'border-[#1C1F26] bg-[#FF5A26] text-white',
  },
  {
    value: 'survey',
    label: '📚 权威综述',
    shortLabel: '综述',
    emoji: '📚',
    desc: 'Annual Review / FnT Robotics / VLA·人形·灵巧手·运控体系化综述',
    activeClass: 'border-[#1C1F26] bg-emerald-400 text-[#1C1F26]',
  },
  {
    value: 'lab_blog',
    label: '🏛️ 标杆实验室',
    shortLabel: '实验室',
    emoji: '🏛️',
    desc: 'UC Berkeley BAIR / MIT CSAIL / CMU RI / Stanford IRIS / ETH RSL / DeepMind / NVIDIA GEAR / World Labs',
    activeClass: 'border-[#1C1F26] bg-violet-400 text-[#1C1F26]',
  },
  {
    value: 'tactile_dexterous',
    label: '🖐️ 灵巧手与触觉',
    shortLabel: '灵巧/触觉',
    emoji: '🖐️',
    desc: '多指灵巧手 (LEAP/Shadow)、视触觉传感 (GelSight/DIGIT/AnySkin)、IEEE ToH 与手内操作',
    activeClass: 'border-[#1C1F26] bg-rose-400 text-[#1C1F26]',
  },
  {
    value: 'dataset_benchmark',
    label: '🗄️ 数据集与基准',
    shortLabel: '数据集',
    emoji: '🗄️',
    desc: 'Open X-Embodiment / DROID / AgiBot World / LeRobot / ManiSkill3 / RoboCasa / LIBERO',
    activeClass: 'border-[#1C1F26] bg-cyan-400 text-[#1C1F26]',
  },
  {
    value: 'open_code',
    label: '💻 开源代码与真机',
    shortLabel: '代码/真机',
    emoji: '💻',
    desc: '附带 GitHub 仓库、模型权重、真机 SDK 或 URDF/MJCF 工程栈',
    activeClass: 'border-[#1C1F26] bg-sky-400 text-[#1C1F26]',
  },
  {
    value: 'frontier_ai',
    label: '🧠 基座与AI一手',
    shortLabel: '基座/AI',
    emoji: '🧠',
    desc: 'OpenAI / Anthropic / Qwen / DeepSeek / Gemini / Claude Code / Codex / vLLM 等基座模型、智能体与算力一手流',
    activeClass: 'border-[#1C1F26] bg-indigo-400 text-[#1C1F26]',
  },
];

/**
 * Bidirectional source alias groups linking SEED_SOURCES (`src-*`) with live
 * DigestHub collectors (`dh-rss-*` / `dh-news-*`).
 */
const SOURCE_ALIAS_GROUPS: string[][] = [
  ['src-conf-iros', 'dh-rss-31'],
  ['src-science-robotics', 'dh-rss-37'],
  ['src-ieee-tro', 'dh-rss-38'],
  ['src-ijrr', 'dh-rss-39'],
  ['src-ieee-ral', 'dh-rss-40'],
  ['src-nature-mi', 'dh-rss-41'],
  ['src-conf-rss', 'dh-rss-42'],
  ['src-conf-corl', 'dh-rss-43'],
  ['src-conf-icra', 'dh-rss-44'],
  ['src-conf-humanoids', 'dh-rss-45'],
  ['src-annual-review-cras', 'dh-rss-47'],
  ['src-fnt-robotics', 'dh-rss-48'],
  ['src-arxiv-embodied-surveys', 'dh-rss-49'],
  ['src-ieee-toh', 'dh-rss-57'],
  ['src-leap-dexterous', 'dh-rss-60'],
  ['src-gelsight-digit', 'dh-rss-60'],
  ['src-arxiv-datasets-bench', 'dh-rss-61'],
  ['src-oxe-droid', 'dh-rss-61', 'dh-rss-droid', 'dh-rss-open-x-embodiment'],
  ['src-maniskill-libero', 'dh-rss-62'],
  ['src-freerobotics', 'dh-rss-freerobotics'],
  ['src-guyuehome', 'dh-rss-guyuehome'],
  ['src-awesome-embodied-vla', 'dh-rss-72'],
];

const SOURCE_ALIAS_LOOKUP: Map<string, Set<string>> = (() => {
  const map = new Map<string, Set<string>>();
  for (const group of SOURCE_ALIAS_GROUPS) {
    const merged = new Set<string>(group);
    for (const id of group) {
      const existing = map.get(id);
      if (existing) {
        for (const eid of existing) merged.add(eid);
      }
    }
    for (const id of merged) {
      map.set(id, merged);
    }
  }
  return map;
})();

export function getEquivalentSourceIds(sourceId: string): Set<string> {
  return SOURCE_ALIAS_LOOKUP.get(sourceId) ?? new Set([sourceId]);
}

export function findDigestSource(
  sources: UnifiedSourceItem[],
  sourceId: string
): UnifiedSourceItem | undefined {
  const exact = sources.find((source) => source.channel && source.source_id === sourceId);
  if (exact) return exact;

  const aliases = getEquivalentSourceIds(sourceId);
  const candidates = sources.filter((source) => {
    if (!source.channel) return false;
    const aliasId = source.rssKey && source.source_id.startsWith('dh-rss-')
      ? `dh-${source.rssKey}`
      : source.source_id;
    return aliases.has(aliasId);
  });
  if (candidates.length < 2) return candidates[0];

  const original = sources.find((source) => source.source_id === sourceId);
  const url = original?.url.trim().replace(/\/+$/, '');
  if (!url) return undefined;
  const sameSite = candidates.filter((source) => source.url.trim().replace(/\/+$/, '') === url);
  return sameSite.length === 1 ? sameSite[0] : undefined;
}

export function matchesSourceWithAliases(
  itemSourceId: string,
  filterSourceId: string | null | undefined
): boolean {
  if (!filterSourceId) return true;
  if (itemSourceId === filterSourceId) return true;
  const group = SOURCE_ALIAS_LOOKUP.get(filterSourceId);
  return Boolean(group && group.has(itemSourceId));
}

const SURVEY_RE =
  /综述|全景调研|研究进展|技术路线图|\b(?:a\s+(?:comprehensive\s+|systematic\s+|life-cycle\s+)?survey|survey\s+of|survey\s+on|state[- ]of[- ]the[- ]art\s+review|literature\s+review|systematic\s+review|comprehensive\s+review|tutorial\s+and\s+survey|foundations\s+and\s+trends|annual\s+review\s+of\s+control|roadmap\s+(?:for|to|of|on|towards))\b/i;

const NON_LITERATURE_SURVEY_TITLE_RE =
  /\b(?:probabilistic\s+roadmaps?|prm\b|gs-prm|code\s+review|review\s+the\s+episodes|aerial\s+survey|geological\s+survey|bathymetric\s+survey|land\s+survey)\b/i;

export function isGenuineSurveyTitle(title: string): boolean {
  const clean = (title || '').trim();
  if (!clean || NON_LITERATURE_SURVEY_TITLE_RE.test(clean)) {
    return false;
  }
  return (
    SURVEY_RE.test(clean) ||
    /\bsurvey\b/i.test(clean) ||
    /\btutorial\b/i.test(clean) ||
    /(?::\s*a\s+review\b|\breview\s+of\b|\bcomprehensive\s+overview\b|:\s*an\s+overview\b|:\s*a\s+roadmap\b)/i.test(
      clean
    )
  );
}

const TOP_JOURNAL_RE =
  /\b(?:science\s+robotics|scirobotics|transactions\s+on\s+robotics|ieee\s+t-?ro\b|international\s+journal\s+of\s+robotics\s+research|\bijrr\b|robotics\s+and\s+automation\s+letters|ieee\s+ra-?l\b|nature\s+machine\s+intelligence|natmachintell|nature\s*·\s*machine\s+learning|subjects\/machine-learning|transactions\s+on\s+haptics|soft\s+robotics|journal\s+of\s+field\s+robotics)\b|10\.1126\/scirobotics|10\.1109\/tro\.|10\.1177\/02783649|10\.1109\/lra\.|10\.1038\/s42256|10\.1109\/toh\.|10\.1089\/soro\.|10\.1002\/rob\./i;

const TOP_CONF_RE =
  /\b(?:robotics:\s*science\s+and\s+systems|\brss\s*202[4-9]\b|conference\s+on\s+robot\s+learning|\bcorl(?:\s*202[4-9])?\b|\bicra(?:\s*202[4-9])?\b|\biros(?:\s*202[4-9])?\b|ieee-ras\s+humanoids|\bhumanoids\s*202[4-9]\b|\bcvpr\s*202[4-9]\b|\bneurips\s*202[4-9]\b|\biclr\s*202[4-9]\b|\bicml\s*202[4-9]\b|\beccv\s*202[4-9]\b)\b|顶会/i;

export function getPreprintStatus(url: string, metadata: string) {
  if (!/^https?:\/\/(?:www\.)?(?:(?:arxiv|alphaxiv)\.org\/(?:abs|pdf)\/|huggingface\.co\/papers\/|doi\.org\/10\.48550\/arxiv\.)/i.test(url)) {
    return undefined;
  }
  // Both prefixes occur in local archives. Read author/publisher metadata rather than the abstract.
  const note = metadata.match(/(?:^|\n| · | )备注(?:\/录用)?[：:]\s*(.+?)(?= · |\n|$)/i)?.[1] || '';
  const venue = metadata.match(/(?:^|\n| · | )出处[：:]\s*(.+?)(?= · |\n|$)/i)?.[1] || '';
  const evidence = `${note} ${venue}`;
  if (/\b(?:workshops?|late[- ]breaking|challenge)\b|工作坊/i.test(evidence)) return 'workshop';
  if (/\b(?:submitted|submissions?|under review)\b|投稿|审稿中/i.test(evidence)) return 'submitted';
  if (TOP_CONF_RE.test(venue)) return 'proceedings';
  if (TOP_CONF_RE.test(note) && /\b(?:accepted|camera[- ]ready|to appear)\b|已录用/i.test(note)) return 'accepted';
  return 'preprint';
}

export const PREPRINT_STATUS_LABELS = {
  workshop: '工作坊或附属活动',
  submitted: '投稿中',
  proceedings: '会议论文（作者注明出处）',
  accepted: '作者注明录用',
  preprint: '预印本',
} as const;

const LAB_BLOG_RE =
  /\b(?:bair\.berkeley\.edu|berkeley\s+bair|stanford\s+iris|svl\s+lab|mit\s+csail|mit\s+robotics|news\.mit\.edu\/topic\/(?:mit)?robotics|ri\.cmu\.edu|cmu\s+robotics|rsl\.ethz\.ch|eth\s+zurich\s+rsl|deepmind\.google|google\s+deepmind|orgs\/google-deepmind|nvidia\s+(?:gear|robotics|isaac)|blogs\.nvidia\.com\/blog\/category\/robotics|developer\.nvidia\.com\/blog\/tag\/robotics|opendrivelab|physical\s+intelligence|worldlabs\.ai|world\s+labs|drake|spectrum\.ieee\.org|XSquareRobot|orgs\/haosulab)\b|具身实验室|机器人实验室|伯克利|卡内基梅隆机器人|斯坦福|自变量/i;

export const FRONTIER_AI_SOURCE_RE =
  /\b(?:ernie\.baidu\.com|openai\.com|anthropic\.com|youtube\.com\/feeds\/videos\.xml\?channel_id=UCrDwWp7EBBv4NwvScIpBDOA|orgs\/qwenlm|qwenlm\.github\.io|qwen\.ai|orgs\/deepseek-ai|deepseek\.com|blog\.google\/technology\/ai|developers\.googleblog\.com|research\.google|huggingface\.co\/blog|orgs\/huggingface|orgs\/google-deepmind|machinelearning\.apple\.com|apple\.com\/newsroom|developer\.apple\.com|orgs\/tencent-hunyuan|hunyuan\.tencent\.com|orgs\/bytedance-seed|seed\.bytedance\.com|semianalysis\.com|theinformation\.com|bloomberg\.com\/technology|fortune\.com|latepost\.com|github\.blog|blogs\.nvidia\.com(?!\/blog\/category\/robotics)|nvidianews\.nvidia\.com|orgs\/nvlabs|developer\.nvidia\.com|engineering\.fb\.com|about\.fb\.com\/news|microsoft\.ai|blogs\.microsoft\.com|microsoft\.com\/en-us\/research|orgs\/microsoft|pytorch\.org|together\.ai|ollama\.com|redwoodresearch\.org|blog\.ml\.cmu\.edu|artificial-intelligence2|blog\.cloudflare\.com|databricks\.com|samaltman\.com|lilianweng\.github\.io|cursor\.com|langchain\.com|blog\.langchain\.com|allenai\.org|orgs\/allenai|amazon\.science|epochai\.substack\.com|epochai\.org|arcprize\.org|sierra\.ai|linear\.app|answer\.ai|mistral\.ai|orgs\/mistralai|lmsys\.org|orgs\/lm-sys|vllm\.ai|modal\.com|cognition\.com|aisi\.gov\.uk|thinkingmachines\.ai|waymo\.com|orgs\/hao-ai-lab|orgs\/nousresearch|orgs\/alibaba|orgs\/qwenaudio|orgs\/fireredteam|ernie\.baidu\.com|repos\/anthropics\/claude-code|repos\/openai\/codex|repos\/vllm-project\/vllm|repos\/sgl-project\/sglang|repos\/langchain-ai\/langchain|repos\/run-llama\/llama_index|repos\/browser-use\/browser-use|orgs\/openai|orgs\/inclusionai|orgs\/openbmb|orgs\/xiaomimimo|orgs\/internlm|orgs\/flagopen|orgs\/moonshotai|orgs\/minimax-ai|orgs\/stepfun-ai|orgs\/mit-han-lab|hanlab\.mit\.edu|orgs\/zai-org|orgs\/thudm|z\.ai|orgs\/sii-nex|metr\.org|orgs\/black-forest-labs|bfl\.ai|orgs\/xai-org|latent\.space|simonwillison\.net|orgs\/meituan-longcat|orgs\/liquid4all|liquid\.ai)\b|通义千问|深度求索|腾讯混元|晚点\s*LatePost|蚂蚁百灵|面壁智能|书生\s*InternLM|月之暗面|稀宇科技|阶跃星辰|智谱\s*GLM|上海创智学院|百度文心|小红书\s*FireRedTeam|通义\s*QwenAudio/i;

const TACTILE_DEXTEROUS_RE =
  /灵巧手|多指手|触觉|视触觉|手内操作|腱绳|软体手|软体驱动|\b(?:dexterous\s*(?:hand|hands|manipulation|grasping|teleop)|in-hand\s+manipulation|visuotactile|tactile\s*(?:sensor|sensing|representation|feedback|skin|array)|gelsight|\bdigit\b|anyskin|tac3d|leap\s*hand|shadow\s*hand|allegro\s*hand|anthropomorphic\s+hand|transactions\s+on\s+haptics|haptics|soft\s+robotics|tendon-driven)\b/i;

const DATASET_BENCHMARK_RE =
  /数据集|评测基准|百万真机|\b(?:open\s*x-embodiment|\boxe\b|droid[- ]dataset|\bdroid\b|agibot[- ]world|maniskill\d?|haosulab|sapien|robocasa|\blibero\b|rlbench|robotwin|behavior-1k|calvin\s+benchmark|lerobot.*dataset|dataset\s+and\s+benchmark|simulation\s+benchmark|real-world\s+dataset|embodied\s+benchmark)\b/i;

const DEDICATED_SURVEY_JOURNAL_OR_HUB_RE =
  /annual\s+review|foundations\s+and\s+trends|\bfnt\s+robotics\b|综述谱系/i;

export function isSurveyText(title: string, text = '', sourceName = ''): boolean {
  if (NON_LITERATURE_SURVEY_TITLE_RE.test(title)) {
    return false;
  }
  return (
    isGenuineSurveyTitle(title) ||
    DEDICATED_SURVEY_JOURNAL_OR_HUB_RE.test(sourceName) ||
    /备注(?:\/录用)?：[^\n·]{0,120}\b(?:survey|tutorial)\b/i.test(text.slice(0, 220))
  );
}

export function matchesCuratedAcademicLens(
  item: CuratedItem,
  lens: AcademicLensFilter
): boolean {
  if (lens === 'all') return true;
  const hay = `${item.title} ${item.source_name} ${item.venue_tag || ''} ${item.direct_url} ${item.tldr_summary.slice(0, 340)}`;

  if (lens === 'survey') {
    return (
      item.content_format === '综述Survey' ||
      item.academic_tier === 'survey' ||
      item.source_id === 'dh-rss-72' ||
      isSurveyText(item.title, item.tldr_summary, `${item.source_name} ${item.venue_tag || ''}`)
    );
  }

  if (lens === 'top_journal') {
    return (
      item.academic_tier === 'top_journal' ||
      TOP_JOURNAL_RE.test(hay) ||
      /顶刊|Annual Review/i.test(item.venue_tag || '')
    );
  }

  if (lens === 'top_conf') {
    const preprint = getPreprintStatus(item.direct_url, item.tldr_summary);
    if (preprint && item.item_id.startsWith('dh-')) {
      return preprint === 'proceedings' || preprint === 'accepted';
    }
    return (
      item.academic_tier === 'top_conf' ||
      TOP_CONF_RE.test(hay) ||
      /顶会|\b(?:RSS|CoRL|ICRA|IROS|Humanoids)\b/i.test(item.venue_tag || '')
    );
  }

  if (lens === 'lab_blog') {
    if (item.academic_tier === 'frontier_ai') return false;
    return (
      item.academic_tier === 'lab_blog' ||
      LAB_BLOG_RE.test(hay) ||
      /^src-(?:stanford-iris|eth-rsl|bair-berkeley|mit-csail-robotics|cmu-ri|tsinghua-opendrivelab|physical-intelligence|nvidia-isaaclab|deepmind-mujoco)$/.test(
        item.source_id
      ) ||
      /^dh-rss-(?:16|5[0-6]|67|69|70|102|129)$/.test(item.source_id)
    );
  }

  if (lens === 'tactile_dexterous') {
    return (
      item.academic_tier === 'tactile_dexterous' ||
      TACTILE_DEXTEROUS_RE.test(hay) ||
      /^dh-rss-(?:2|57|58|60)$/.test(item.source_id)
    );
  }

  if (lens === 'dataset_benchmark') {
    return (
      item.academic_tier === 'dataset_benchmark' ||
      item.tech_domain === '仿真与数据集' ||
      DATASET_BENCHMARK_RE.test(hay) ||
      /^dh-rss-(?:6[1-3]|156)$/.test(item.source_id)
    );
  }

  if (lens === 'open_code') {
    return (
      item.content_format === 'GitHub代码' ||
      item.content_format === '工具与URDF' ||
      item.platform === 'GitHub' ||
      Boolean(item.extra_links?.github || item.extra_links?.models)
    );
  }

  if (lens === 'frontier_ai') {
    return (
      item.academic_tier === 'frontier_ai' ||
      FRONTIER_AI_SOURCE_RE.test(hay) ||
      /^dh-rss-(?:1|13|7[3-9]|8[0-9]|9[0-9]|10[013-9]|11[0-9]|12[0-8]|131|13[3-9]|14[0-46-9]|15[0-57-9]|16[0-8])$/.test(
        item.source_id
      )
    );
  }

  return true;
}

export function matchesSourceAcademicLens(
  src: Pick<
    SourceDirectoryItem,
    'source_id' | 'name' | 'url' | 'tags' | 'brief_intro' | 'academic_tier' | 'platform'
  > & { category?: string },
  lens: AcademicLensFilter
): boolean {
  if (lens === 'all') return true;
  const hay = `${src.name} ${src.url} ${src.category || ''} ${(src.tags || []).join(' ')} ${src.brief_intro}`;

  if (lens === 'top_journal') {
    return (
      src.academic_tier === 'top_journal' ||
      src.category === '顶刊' ||
      src.tags?.includes('顶刊') ||
      TOP_JOURNAL_RE.test(hay)
    );
  }
  if (lens === 'top_conf') {
    return (
      src.academic_tier === 'top_conf' ||
      src.category === '顶会' ||
      src.tags?.includes('顶会') ||
      TOP_CONF_RE.test(hay)
    );
  }
  if (lens === 'survey') {
    return (
      src.academic_tier === 'survey' ||
      src.category === '综述' ||
      src.tags?.includes('权威综述') ||
      SURVEY_RE.test(hay)
    );
  }
  if (lens === 'lab_blog') {
    if (src.academic_tier === 'frontier_ai') return false;
    return (
      src.academic_tier === 'lab_blog' ||
      src.tags?.includes('高校实验室') ||
      LAB_BLOG_RE.test(hay) ||
      /^dh-rss-(?:16|5[0-6]|67|69|70|102|129)$/.test(src.source_id)
    );
  }
  if (lens === 'tactile_dexterous') {
    return (
      src.academic_tier === 'tactile_dexterous' ||
      src.tags?.includes('灵巧手与触觉') ||
      TACTILE_DEXTEROUS_RE.test(hay)
    );
  }
  if (lens === 'dataset_benchmark') {
    return (
      src.academic_tier === 'dataset_benchmark' ||
      src.category === '数据集' ||
      src.tags?.includes('真机数据集') ||
      src.tags?.includes('评测基准') ||
      DATASET_BENCHMARK_RE.test(hay) ||
      /^dh-rss-156$/.test(src.source_id)
    );
  }
  if (lens === 'open_code') {
    return (
      src.academic_tier === 'open_code' ||
      src.platform === 'GitHub' ||
      /实验室|开源|SDK|仿真|数据集/.test(hay)
    );
  }
  if (lens === 'frontier_ai') {
    return (
      src.academic_tier === 'frontier_ai' ||
      FRONTIER_AI_SOURCE_RE.test(hay) ||
      /^dh-rss-(?:1|13|7[3-9]|8[0-9]|9[0-9]|10[013-9]|11[0-9]|12[0-8]|131|13[3-9]|14[0-46-9]|15[0-57-9]|16[0-8])$/.test(
        src.source_id
      )
    );
  }
  return true;
}

export interface VenueBadgeMeta {
  label: string;
  tone: 'journal' | 'conf' | 'survey' | 'lab' | 'tactile' | 'dataset' | 'frontier';
  badgeClass: string;
}

export function resolveItemVenueBadge(item: CuratedItem): VenueBadgeMeta | null {
  const JOURNAL_CLS =
    'rounded-full border border-[#1C1F26] bg-[#FFB800] text-[#1C1F26] font-extrabold';
  const CONF_CLS =
    'rounded-full border border-[#1C1F26] bg-[#FF5A26] text-white font-extrabold';
  const SURVEY_CLS =
    'rounded-full border border-[#1C1F26] bg-emerald-400 text-[#1C1F26] font-extrabold';
  const LAB_CLS =
    'rounded-full border border-[#1C1F26] bg-violet-400 text-[#1C1F26] font-extrabold';
  const TACTILE_CLS =
    'rounded-full border border-[#1C1F26] bg-rose-400 text-[#1C1F26] font-extrabold';
  const DATASET_CLS =
    'rounded-full border border-[#1C1F26] bg-cyan-400 text-[#1C1F26] font-extrabold';
  const FRONTIER_CLS =
    'rounded-full border border-[#1C1F26] bg-indigo-400 text-[#1C1F26] font-extrabold';

  if (item.venue_tag) {
    const tone: VenueBadgeMeta['tone'] =
      item.academic_tier === 'frontier_ai' || /^🧠/.test(item.venue_tag)
        ? 'frontier'
        : item.content_format === '综述Survey' || item.academic_tier === 'survey' || /综述|Survey|Review|FnT/i.test(item.venue_tag)
        ? 'survey'
        : item.academic_tier === 'top_conf' || /RSS|CoRL|ICRA|IROS|Humanoids|CVPR|NeurIPS|ICLR|顶会/i.test(item.venue_tag)
        ? 'conf'
        : item.academic_tier === 'lab_blog' || /🏛️|BAIR|CSAIL|CMU|Stanford|ETH|DeepMind|NVIDIA|OpenDriveLab|World Labs/i.test(item.venue_tag)
        ? 'lab'
        : item.academic_tier === 'tactile_dexterous' || /🖐️|触觉|灵巧手|Haptics|GelSight/i.test(item.venue_tag)
        ? 'tactile'
        : item.academic_tier === 'dataset_benchmark' || /🗄️|数据集|Benchmark|OXE|DROID|ManiSkill/i.test(item.venue_tag)
        ? 'dataset'
        : 'journal';
    return {
      label: item.venue_tag,
      tone,
      badgeClass:
        tone === 'frontier'
          ? FRONTIER_CLS
          : tone === 'survey'
          ? SURVEY_CLS
          : tone === 'conf'
          ? CONF_CLS
          : tone === 'lab'
          ? LAB_CLS
          : tone === 'tactile'
          ? TACTILE_CLS
          : tone === 'dataset'
          ? DATASET_CLS
          : JOURNAL_CLS,
    };
  }

  const hay = `${item.source_name} ${item.title} ${item.direct_url} ${item.tldr_summary.slice(0, 220)}`;

  if (/Annual\s+Review/i.test(hay)) {
    return { label: '📚 Annual Review 综述', tone: 'survey', badgeClass: SURVEY_CLS };
  }
  if (/Foundations\s+and\s+Trends|1935-8253/i.test(hay)) {
    return { label: '📚 FnT Robotics 专著', tone: 'survey', badgeClass: SURVEY_CLS };
  }
  if (/Science\s+Robotics|10\.1126\/scirobotics/i.test(hay)) {
    return { label: '🏆 Science Robotics', tone: 'journal', badgeClass: JOURNAL_CLS };
  }
  if (/Transactions\s+on\s+Robotics|IEEE\s+T-?RO|10\.1109\/tro/i.test(hay)) {
    return { label: '🏆 IEEE T-RO', tone: 'journal', badgeClass: JOURNAL_CLS };
  }
  if (/International\s+Journal\s+of\s+Robotics\s+Research|\bIJRR\b|10\.1177\/02783649/i.test(hay)) {
    return { label: '🏆 IJRR', tone: 'journal', badgeClass: JOURNAL_CLS };
  }
  if (/Robotics\s+and\s+Automation\s+Letters|IEEE\s+RA-?L|10\.1109\/lra/i.test(hay)) {
    return { label: '🏆 IEEE RA-L', tone: 'journal', badgeClass: JOURNAL_CLS };
  }
  if (/Transactions\s+on\s+Haptics|10\.1109\/toh/i.test(hay)) {
    return { label: '🏆 IEEE Trans. Haptics', tone: 'tactile', badgeClass: TACTILE_CLS };
  }
  if (/\bSoft\s+Robotics\b|10\.1089\/soro/i.test(hay)) {
    return { label: '🏆 Soft Robotics', tone: 'tactile', badgeClass: TACTILE_CLS };
  }
  if (/Journal\s+of\s+Field\s+Robotics|10\.1002\/rob/i.test(hay)) {
    return { label: '🏆 J. Field Robotics', tone: 'journal', badgeClass: JOURNAL_CLS };
  }
  if (/Nature\s+Machine\s+Intelligence|natmachintell|10\.1038\/s42256/i.test(hay)) {
    return { label: '🏆 Nature Mach. Intell.', tone: 'journal', badgeClass: JOURNAL_CLS };
  }
  if (/\bCoRL(?:\s*202\d)?\b|Conference\s+on\s+Robot\s+Learning/i.test(hay)) {
    return { label: '🎓 CoRL 顶会', tone: 'conf', badgeClass: CONF_CLS };
  }
  if (/Robotics:\s*Science\s+and\s+Systems|\bRSS\s*202\d\b|dh-rss-42/i.test(`${hay} ${item.source_id}`)) {
    return { label: '🎓 RSS 顶会', tone: 'conf', badgeClass: CONF_CLS };
  }
  if (/\bICRA(?:\s*202\d)?\b|dh-rss-44/i.test(`${hay} ${item.source_id}`)) {
    return { label: '🎓 IEEE ICRA', tone: 'conf', badgeClass: CONF_CLS };
  }
  if (/\bIROS(?:\s*202\d)?\b|dh-rss-31/i.test(`${hay} ${item.source_id}`)) {
    return { label: '🎓 IEEE/RSJ IROS', tone: 'conf', badgeClass: CONF_CLS };
  }
  if (/Humanoids(?:\s*202\d)?\b|dh-rss-45/i.test(`${hay} ${item.source_id}`)) {
    return { label: '🎓 IEEE Humanoids', tone: 'conf', badgeClass: CONF_CLS };
  }
  if (/\b(CVPR|NeurIPS|ICLR|ICML|ECCV)\s*202\d\b/i.test(hay)) {
    const m = hay.match(/\b(CVPR|NeurIPS|ICLR|ICML|ECCV)\s*(202\d)\b/i);
    return {
      label: `🎓 ${m ? `${m[1].toUpperCase()} ${m[2]}` : 'AI 顶会具身'}`,
      tone: 'conf',
      badgeClass: CONF_CLS,
    };
  }
  if (/bair\.berkeley\.edu|UC\s+Berkeley\s+BAIR/i.test(hay)) {
    return { label: '🏛️ UC Berkeley BAIR', tone: 'lab', badgeClass: LAB_CLS };
  }
  if (/news\.mit\.edu|MIT\s+CSAIL|MIT\s+Robotics|RobotLocomotion\/drake/i.test(hay)) {
    return { label: '🏛️ MIT Robotics / CSAIL', tone: 'lab', badgeClass: LAB_CLS };
  }
  if (/ri\.cmu\.edu|CMU\s+Robotics/i.test(hay)) {
    return { label: '🏛️ CMU Robotics Inst.', tone: 'lab', badgeClass: LAB_CLS };
  }
  if (/deepmind\.google/i.test(hay)) {
    return { label: '🏛️ DeepMind Robotics', tone: 'lab', badgeClass: LAB_CLS };
  }
  if (/blogs\.nvidia\.com.*robotics|developer\.nvidia\.com.*robotics|NVIDIA\s+Robotics/i.test(hay)) {
    return { label: '🏛️ NVIDIA Robotics', tone: 'lab', badgeClass: LAB_CLS };
  }
  if (/worldlabs\.ai|World\s+Labs/i.test(hay)) {
    return { label: '🏛️ World Labs', tone: 'lab', badgeClass: LAB_CLS };
  }
  if (/openai\.com\/(?:news|index|research)|orgs\/openai|repos\/openai\/codex|OpenAI\s+官方|Sam\s+Altman/i.test(hay)) {
    return { label: '🧠 OpenAI Official', tone: 'frontier', badgeClass: FRONTIER_CLS };
  }
  if (/anthropic\.com\/(?:news|research|engineering)|repos\/anthropics\/claude-code|Anthropic\s+官方|Claude\s+Code/i.test(hay)) {
    return { label: '🧠 Anthropic Official', tone: 'frontier', badgeClass: FRONTIER_CLS };
  }
  if (/orgs\/QwenLM|qwenlm\.github\.io|qwen\.ai|通义千问\s*Qwen/i.test(hay)) {
    return { label: '🧠 Alibaba Qwen', tone: 'frontier', badgeClass: FRONTIER_CLS };
  }
  if (/orgs\/deepseek-ai|deepseek\.com|DeepSeek\s+深度求索/i.test(hay)) {
    return { label: '🧠 DeepSeek Official', tone: 'frontier', badgeClass: FRONTIER_CLS };
  }
  if (/blog\.google\/technology\/ai|Google\s+AI\s*&\s*Gemini/i.test(hay)) {
    return { label: '🧠 Google AI & Gemini', tone: 'frontier', badgeClass: FRONTIER_CLS };
  }
  if (/huggingface\.co\/blog|Hugging\s+Face\s+官方技术博客/i.test(hay)) {
    return { label: '🧠 Hugging Face Blog', tone: 'frontier', badgeClass: FRONTIER_CLS };
  }
  if (
    item.content_format === '综述Survey' ||
    item.academic_tier === 'survey' ||
    isSurveyText(item.title, item.tldr_summary, item.source_name)
  ) {
    return { label: '📚 权威综述 Survey', tone: 'survey', badgeClass: SURVEY_CLS };
  }
  if (item.academic_tier === 'frontier_ai') {
    return { label: '🧠 基座与AI一手', tone: 'frontier', badgeClass: FRONTIER_CLS };
  }

  return null;
}

export function inferAcademicTierAndTag(
  sourceName: string,
  title: string,
  summary: string,
  url: string,
  category?: string
): { tier?: AcademicTier; venueTag?: string; isSurvey: boolean } {
  const hay = `${sourceName} ${title} ${url} ${summary.slice(0, 320)}`;
  const survey =
    isSurveyText(title, summary, sourceName) ||
    (category === '综述' &&
      !NON_LITERATURE_SURVEY_TITLE_RE.test(title) &&
      (DEDICATED_SURVEY_JOURNAL_OR_HUB_RE.test(hay) || isGenuineSurveyTitle(title)));
  const preprint = getPreprintStatus(url, summary);
  const canClassifyConference = !preprint || preprint === 'proceedings' || preprint === 'accepted';
  if (preprint === 'submitted' || preprint === 'workshop') {
    return { venueTag: PREPRINT_STATUS_LABELS[preprint], isSurvey: survey };
  }

  if (/Annual\s+Review/i.test(hay)) {
    return { tier: 'survey', venueTag: '📚 Annual Review 综述', isSurvey: true };
  }
  if (/Foundations\s+and\s+Trends|1935-8253/i.test(hay)) {
    return { tier: 'survey', venueTag: '📚 FnT Robotics 专著', isSurvey: true };
  }
  if (/Science\s+Robotics|10\.1126\/scirobotics/i.test(hay)) {
    return { tier: 'top_journal', venueTag: '🏆 Science Robotics', isSurvey: survey };
  }
  if (/Transactions\s+on\s+Robotics|IEEE\s+T-?RO|10\.1109\/tro|1552-3098/i.test(hay)) {
    return { tier: 'top_journal', venueTag: '🏆 IEEE T-RO', isSurvey: survey };
  }
  if (/International\s+Journal\s+of\s+Robotics\s+Research|\bIJRR\b|0278-3649/i.test(hay)) {
    return { tier: 'top_journal', venueTag: '🏆 IJRR', isSurvey: survey };
  }
  if (/Robotics\s+and\s+Automation\s+Letters|IEEE\s+RA-?L|2377-3766/i.test(hay)) {
    return { tier: 'top_journal', venueTag: '🏆 IEEE RA-L', isSurvey: survey };
  }
  if (/Transactions\s+on\s+Haptics|1939-1412|10\.1109\/toh/i.test(hay)) {
    return { tier: 'top_journal', venueTag: '🏆 IEEE Trans. Haptics', isSurvey: survey };
  }
  if (/\bSoft\s+Robotics\b|2169-5172|10\.1089\/soro/i.test(hay)) {
    return { tier: 'top_journal', venueTag: '🏆 Soft Robotics', isSurvey: survey };
  }
  if (/Journal\s+of\s+Field\s+Robotics|1556-4967|10\.1002\/rob/i.test(hay)) {
    return { tier: 'top_journal', venueTag: '🏆 J. Field Robotics', isSurvey: survey };
  }
  if (/Nature\s+Machine\s+Intelligence|natmachintell|2522-5839/i.test(hay)) {
    return { tier: 'top_journal', venueTag: '🏆 Nature Mach. Intell.', isSurvey: survey };
  }
  if (/Nature\s*·\s*Machine\s+Learning|subjects\/machine-learning/i.test(hay)) {
    return { tier: 'top_journal', venueTag: '🏆 Nature · ML', isSurvey: survey };
  }
  if (canClassifyConference && /\bCoRL\b|Conference\s+on\s+Robot\s+Learning/i.test(hay)) {
    return { tier: 'top_conf', venueTag: '🎓 CoRL 顶会', isSurvey: survey };
  }
  if (canClassifyConference && /Robotics:\s*Science\s+and\s+Systems|\bRSS\s*202\d\b|co:RSS/i.test(hay)) {
    return { tier: 'top_conf', venueTag: '🎓 RSS 顶会', isSurvey: survey };
  }
  if (canClassifyConference && /\bICRA\b|co:ICRA/i.test(hay)) {
    return { tier: 'top_conf', venueTag: '🎓 IEEE ICRA', isSurvey: survey };
  }
  if (canClassifyConference && /\bIROS\b|co:IROS/i.test(hay)) {
    return { tier: 'top_conf', venueTag: '🎓 IEEE/RSJ IROS', isSurvey: survey };
  }
  if (canClassifyConference && /\bHumanoids\b|co:Humanoids/i.test(hay)) {
    return { tier: 'top_conf', venueTag: '🎓 IEEE Humanoids', isSurvey: survey };
  }
  if (canClassifyConference && /\b(CVPR|NeurIPS|ICLR|ICML|ECCV)\b/i.test(hay)) {
    const m = hay.match(/\b(CVPR|NeurIPS|ICLR|ICML|ECCV)(?:\s*(202\d))?/i);
    return {
      tier: 'top_conf',
      venueTag: `🎓 ${m ? `${m[1].toUpperCase()}${m[2] ? ` ${m[2]}` : ''}` : 'AI 顶会具身'}`,
      isSurvey: survey,
    };
  }
  if (/bair\.berkeley\.edu|UC\s+Berkeley\s+BAIR/i.test(hay)) {
    return { tier: 'lab_blog', venueTag: '🏛️ UC Berkeley BAIR', isSurvey: survey };
  }
  if (/news\.mit\.edu\/topic\/(?:mit)?robotics|MIT\s+Robotics|RobotLocomotion\/drake/i.test(hay)) {
    return { tier: 'lab_blog', venueTag: '🏛️ MIT Robotics / CSAIL', isSurvey: survey };
  }
  if (/ri\.cmu\.edu|CMU\s+Robotics/i.test(hay)) {
    return { tier: 'lab_blog', venueTag: '🏛️ CMU Robotics Inst.', isSurvey: survey };
  }
  if (/iris\.stanford\.edu|Stanford\s+IRIS/i.test(hay)) {
    return { tier: 'lab_blog', venueTag: '🏛️ Stanford IRIS / SVL', isSurvey: survey };
  }
  if (/rsl\.ethz\.ch|ETH\s+Zurich\s+RSL/i.test(hay)) {
    return { tier: 'lab_blog', venueTag: '🏛️ ETH Zurich RSL', isSurvey: survey };
  }
  if (/OpenDriveLab/i.test(hay)) {
    return { tier: 'lab_blog', venueTag: '🏛️ OpenDriveLab', isSurvey: survey };
  }
  if (/deepmind\.google|Google\s+DeepMind/i.test(hay)) {
    return { tier: 'lab_blog', venueTag: '🏛️ DeepMind Robotics', isSurvey: survey };
  }
  if (/blogs\.nvidia\.com\/blog\/category\/robotics|developer\.nvidia\.com\/blog\/tag\/robotics|NVIDIA\s+Robotics/i.test(hay)) {
    return { tier: 'lab_blog', venueTag: '🏛️ NVIDIA Robotics', isSurvey: survey };
  }
  if (/worldlabs\.ai|World\s+Labs/i.test(hay)) {
    return { tier: 'lab_blog', venueTag: '🏛️ World Labs 空间智能', isSurvey: survey };
  }
  if (/runway(?:ml)?\.com|orgs\/runwayml/i.test(hay)) {
    return { tier: 'lab_blog', venueTag: '🏛️ Runway 世界模型', isSurvey: survey };
  }
  if (/orgs\/Physical-Intelligence|Physical-Intelligence\/openpi|Physical\s+Intelligence/i.test(hay)) {
    return { tier: 'lab_blog', venueTag: '🏛️ Physical Intelligence', isSurvey: survey };
  }
  if (/orgs\/Robbyant|technology\.robbyant\.com|蚂蚁灵波\s*Robbyant/i.test(hay)) {
    return { tier: 'tactile_dexterous', venueTag: '🖐️ 蚂蚁灵波 LingBot', isSurvey: false };
  }
  if (/orgs\/(?:galaxea-ai|OpenGalaxea)|星海图\s*Galaxea/i.test(hay)) {
    return { tier: 'open_code', venueTag: '💻 星海图 Galaxea', isSurvey: false };
  }
  if (/spectrum\.ieee\.org/i.test(hay)) {
    return { tier: 'lab_blog', venueTag: '🏛️ IEEE Spectrum Robotics', isSurvey: survey };
  }
  // ---- First-Hand Foundation Model, Agent, Inference & Semiconductor Streams (`frontier_ai`) ----
  if (/lilianweng\.github\.io|Lilian\s+Weng/i.test(hay)) {
    return { tier: 'survey', venueTag: '📚 Lilian Weng 研究长文', isSurvey: true };
  }
  if (/openai\.com|orgs\/openai|repos\/openai\/codex|samaltman\.com|OpenAI\s+官方|Sam\s+Altman/i.test(hay)) {
    return { tier: 'frontier_ai', venueTag: '🧠 OpenAI Official', isSurvey: survey };
  }
  if (/anthropic\.com|repos\/anthropics\/claude-code|Anthropic\s+(?:官方|Claude)|youtube\.com\/feeds\/videos\.xml\?channel_id=UCrDwWp7EBBv4NwvScIpBDOA|Claude\s+Code/i.test(hay)) {
    return { tier: 'frontier_ai', venueTag: '🧠 Anthropic Official', isSurvey: survey };
  }
  if (/mistral\.ai|orgs\/mistralai|Mistral\s+AI/i.test(hay)) {
    return { tier: 'frontier_ai', venueTag: '🧠 Mistral AI', isSurvey: survey };
  }
  if (/lmsys\.org|orgs\/lm-sys|LMSYS/i.test(hay)) {
    return { tier: 'frontier_ai', venueTag: '🧠 LMSYS Org', isSurvey: survey };
  }
  if (/epochai\.substack\.com|Epoch\s+AI/i.test(hay)) {
    return { tier: 'frontier_ai', venueTag: '🧠 Epoch AI', isSurvey: survey };
  }
  if (/arcprize\.org|ARC\s+Prize/i.test(hay)) {
    return { tier: 'frontier_ai', venueTag: '🧠 ARC Prize', isSurvey: survey };
  }
  if (/aisi\.gov\.uk|UK\s+AISI|AI\s+安全研究所/i.test(hay)) {
    return { tier: 'frontier_ai', venueTag: '🧠 UK AISI 安全评测', isSurvey: survey };
  }
  if (/cognition\.com|Cognition\s*\(Devin\)/i.test(hay)) {
    return { tier: 'frontier_ai', venueTag: '🧠 Cognition & Devin', isSurvey: survey };
  }
  if (/thinkingmachines\.ai|Thinking\s+Machines/i.test(hay)) {
    return { tier: 'frontier_ai', venueTag: '🧠 Thinking Machines Lab', isSurvey: survey };
  }
  if (/allenai\.org|orgs\/allenai|Ai2/i.test(hay)) {
    return { tier: 'frontier_ai', venueTag: '🧠 Allen Institute Ai2', isSurvey: survey };
  }
  if (/orgs\/QwenLM|qwenlm\.github\.io|qwen\.ai|orgs\/QwenAudio|通义千问\s*Qwen|通义\s*QwenAudio/i.test(hay)) {
    return { tier: 'frontier_ai', venueTag: '🧠 Alibaba Qwen', isSurvey: survey };
  }
  if (/orgs\/deepseek-ai|deepseek\.com|DeepSeek\s+深度求索/i.test(hay)) {
    return { tier: 'frontier_ai', venueTag: '🧠 DeepSeek Official', isSurvey: survey };
  }
  if (/blog\.google\/technology\/ai|developers\.googleblog\.com|research\.google|Google\s+(?:AI|Developers|Research)/i.test(hay)) {
    return { tier: 'frontier_ai', venueTag: '🧠 Google AI & Gemini', isSurvey: survey };
  }
  if (/huggingface\.co\/blog|orgs\/huggingface|Hugging\s+Face/i.test(hay)) {
    return { tier: 'frontier_ai', venueTag: '🧠 Hugging Face Blog', isSurvey: survey };
  }
  if (/machinelearning\.apple\.com|apple\.com\/newsroom|developer\.apple\.com|Apple\s+Machine\s+Learning|Apple\s+(?:Newsroom|Developer)/i.test(hay)) {
    return { tier: 'frontier_ai', venueTag: '🧠 Apple ML & Official', isSurvey: survey };
  }
  if (/orgs\/ByteDance-Seed|seed\.bytedance\.com|字节跳动\s*ByteDance\s*Seed/i.test(hay)) {
    return { tier: 'frontier_ai', venueTag: '🧠 ByteDance Seed', isSurvey: survey };
  }
  if (/orgs\/Tencent-Hunyuan|hunyuan\.tencent\.com|腾讯混元/i.test(hay)) {
    return { tier: 'frontier_ai', venueTag: '🧠 腾讯混元 Hunyuan', isSurvey: survey };
  }
  if (/semianalysis\.com|SemiAnalysis/i.test(hay)) {
    return { tier: 'frontier_ai', venueTag: '🧠 SemiAnalysis 算力研报', isSurvey: survey };
  }
  if (/latepost\.com|rsshub.*latepost|晚点\s*LatePost/i.test(hay)) {
    return { tier: 'frontier_ai', venueTag: '🧠 晚点 LatePost 一手调查', isSurvey: survey };
  }
  if (/theinformation\.com|bloomberg\.com\/technology|fortune\.com|The\s+Information|Bloomberg\s+Tech|Fortune\s+Tech/i.test(hay)) {
    return { tier: 'frontier_ai', venueTag: '🧠 硅谷硬科技一手调查', isSurvey: survey };
  }
  if (/blogs\.nvidia\.com|nvidianews\.nvidia\.com|orgs\/nvlabs|developer\.nvidia\.com/i.test(hay)) {
    return { tier: 'frontier_ai', venueTag: '🧠 NVIDIA AI & NVlabs', isSurvey: survey };
  }
  if (/microsoft\.ai|blogs\.microsoft\.com|microsoft\.com\/en-us\/research|Microsoft\s+AI|Microsoft\s+Research/i.test(hay)) {
    return { tier: 'frontier_ai', venueTag: '🧠 Microsoft AI / Research', isSurvey: survey };
  }
  if (/cursor\.com|vllm-project\/vllm|blog\.vllm\.ai|vllm\.ai|sgl-project\/sglang|langchain-ai\/langchain|langchain\.com|run-llama\/llama_index|browser-use\/browser-use|modal\.com|linear\.app|sierra\.ai|answer\.ai|orgs\/nousresearch|pytorch\.org|ollama\.com|simonwillison\.net|github\.blog|blog\.cloudflare\.com|databricks\.com/i.test(hay)) {
    return { tier: 'frontier_ai', venueTag: '🧠 AI Agent & 推理基座', isSurvey: survey };
  }
  if (FRONTIER_AI_SOURCE_RE.test(hay)) {
    return { tier: 'frontier_ai', venueTag: '🧠 基座与AI一手源', isSurvey: survey };
  }
  if (survey) {
    return { tier: 'survey', venueTag: '📚 权威综述 Survey', isSurvey: true };
  }
  if (category === '灵巧触觉' || /灵巧手与视触觉|ti:dexterous/i.test(`${sourceName} ${url}`)) {
    return { tier: 'tactile_dexterous', venueTag: '🖐️ 灵巧手与视触觉', isSurvey: false };
  }
  if (category === '数据集' || /haosulab|ManiSkill|ti:dataset/i.test(`${sourceName} ${url}`)) {
    return { tier: 'dataset_benchmark', venueTag: '🗄️ 数据集与Benchmark', isSurvey: false };
  }
  if (category === '开源工程') {
    return { tier: 'open_code', isSurvey: false };
  }
  if (category === '实验室') {
    return { tier: 'lab_blog', venueTag: '🏛️ 标杆具身实验室', isSurvey: false };
  }
  if (category === '顶刊') {
    return { tier: 'top_journal', venueTag: '🏆 机器人顶刊', isSurvey: false };
  }
  if (canClassifyConference && category === '顶会') {
    return { tier: 'top_conf', venueTag: '🎓 机器人顶会', isSurvey: false };
  }
  return { venueTag: preprint && PREPRINT_STATUS_LABELS[preprint], isSurvey: false };
}

/**
 * Automatically links live academic papers to EmbodiedFree textbook chapters (`emb-01`..`emb-16`).
 * Aligned 1-to-1 with the 6-Stage 16-Lecture embodied-core curriculum contract.
 */
export function inferEmbodiedNodeIds(title: string, summary = ''): string[] {
  const full = `${title} ${summary}`.toLowerCase();
  const out: string[] = [];
  const pushUnique = (id: string) => {
    if (!out.includes(id)) out.push(id);
  };

  // Stage 6 · VLA, Visuomotor Imitation & Open-Hardware Capstone (emb-14..16)
  if (
    /\b(?:so-?101|so-?arm100|koch\s*v1|sts3215|feetech|3d[- ]printed\s+arm|wilson\s+score|low-cost\s+(?:bimanual|manipulator|robot\s+arm))\b|开源机械臂|舵机标定|盲测验收/.test(
      full
    )
  ) {
    pushUnique('emb-16');
  }
  if (
    /\b(?:vla|vision-language-action|openvla|pi0|pi_0|openpi|gr00t|rt-2|smolvla|octo|real-time\s+chunking|\brtc\b|world\s*models?|cosmos)\b|π0|π₀|具身大模型|具身基础模型|视觉语言动作|世界模型/.test(
      full
    )
  ) {
    pushUnique('emb-15');
  }
  if (
    /\b(?:imitation\s+learning|behavior\s+cloning|diffusion\s*policy|action\s*chunk(?:ing)?|\bact\b.*(?:policy|aloha|bimanual)|aloha|visuomotor|demonstration|droid|open\s*x-embodiment|\boxe\b|agibot[- ]world|lerobot)\b|模仿学习|扩散策略|动作分块|真机数据集/.test(
      full
    )
  ) {
    pushUnique('emb-14');
  }

  // Stage 5 · Legged/Humanoid RL Locomotion & Whole-Body Teleop / Sim-to-Real (emb-12..13)
  if (
    /\b(?:teleop|teleoperation|retargeting|motion\s+retarget|omnih2o|\bh2o\b|exoskeleton|vr\s+teleop|bimanual\s+teleop|safety\s+filter|control\s+barrier|sim-to-real|sim2real)\b|遥操作|重定向|主从同构|外骨骼|实机迁移/.test(
      full
    )
  ) {
    pushUnique('emb-13');
  }
  if (
    /\b(?:reinforcement\s*learning|\bppo\b|\brma\b|\bamp\b|locomotion|biped(?:al)?|quadruped(?:al)?|legged|humanoid\s+(?:walking|running|locomotion|parkour|control)|parkour|gait|footstep)\b|强化学习|步态|四足|双足|足式/.test(
      full
    )
  ) {
    pushUnique('emb-12');
  }

  // Stage 4 · Contact Simulation & GPU Parallel Benchmarks (emb-10..11)
  if (
    /\b(?:isaac\s*(?:sim|lab|gym)|physx|\busd\b|robocasa|maniskill\d?|\blibero\b|robotwin|genesis|parallel\s*simulation|domain\s*randomization|benchmark)\b|并行仿真|域随机化|评测基准/.test(
      full
    )
  ) {
    pushUnique('emb-11');
  }
  if (
    /\b(?:mujoco|\bmjx\b|\bmjcf\b|contact\s*dynamics|soft\s*contact|complementarity|drake)\b|接触动力学|软接触/.test(
      full
    )
  ) {
    pushUnique('emb-10');
  }

  // Stage 3 · State Estimation/SLAM, Motion/Grasp/Tactile Planning & ROS2 Realtime (emb-07..09)
  if (
    /\b(?:ros\s*2|ros2|\bdds\b|ethercat|preempt_rt|ros2_control|lock-free|hard\s+real-time)\b|硬实时|实时控制架构/.test(
      full
    )
  ) {
    pushUnique('emb-09');
  }
  if (
    /\b(?:rrt\*?|trajopt|curobo|moveit\s*2?|motion\s+planning|collision\s+(?:avoidance|detection)|tactile|visuotactile|gelsight|\bdigit\b|anyskin|haptics|dexterous|in-hand|leap\s*hand|shadow\s*hand|grasp|grasping|gripper|antipodal|force\s+closure)\b|运动规划|避障|灵巧手|触觉|视触觉|抓取|力闭合/.test(
      full
    )
  ) {
    pushUnique('emb-08');
  }
  if (
    /\b(?:\bslam\b|visual-inertial|\bvio\b|\bekf\b|kalman\s+filter|\bimu\b|factor\s*graph|3d\s*scene\s*graph|gaussian\s*splatting|occupancy|odometry|navigation|nav2|state\s+estimation)\b|状态估计|卡尔曼|建图|场景图|里程计|导航/.test(
      full
    )
  ) {
    pushUnique('emb-07');
  }

  // Stage 2 · Classical Feedback/Impedance & Optimal Control MPC/WBC (emb-05..06)
  if (
    /\b(?:\bmpc\b|model\s*predictive|\blqr\b|\bilqr\b|\bddp\b|\bwbc\b|whole-body\s+control|loco-manipulation|capturability|centroidal|trajectory\s*optimization|spline)\b|最优控制|全身控制|轨迹优化|移动操作/.test(
      full
    )
  ) {
    pushUnique('emb-06');
  }
  if (
    /\b(?:\bpid\b|impedance\s+control|cartesian\s+impedance|admittance|force\s+control|compliant|compliance|gravity\s+compensation)\b|阻抗控制|导纳控制|柔顺控制|力控|重力前馈/.test(
      full
    )
  ) {
    pushUnique('emb-05');
  }

  // Stage 1 · Actuators, Lie Groups, PoE Kinematics & Rigid-Body Dynamics (emb-01..04)
  if (
    /\b(?:rigid-body\s+dynamics|\brnea\b|\bcrba\b|\baba\b|lagrangian|newton-euler|pinocchio|\burdf\b|xacro|reflected\s+inertia|sysid|system\s+identification)\b|刚体动力学|反射惯量|动力学辨识/.test(
      full
    )
  ) {
    pushUnique('emb-04');
  }
  if (
    /\b(?:product\s+of\s+exponentials|\bpoe\b|screw\s*theory|jacobian|inverse\s+kinematics|dls-ik|manipulability|kinematic\s+singularity)\b|旋量|雅可比|逆运动学|正运动学|奇异/.test(
      full
    )
  ) {
    pushUnique('emb-03');
  }
  if (
    /\b(?:se\(3\)|so\(3\)|lie\s*group|lie\s*algebra|quaternion|rodrigues|hand-eye\s+calibration)\b|李群|李代数|四元数|手眼标定/.test(
      full
    )
  ) {
    pushUnique('emb-02');
  }
  if (
    /\b(?:quasi-direct|\bqdd\b|harmonic\s+drive|\bfoc\b|field-oriented|back-emf|\bbldc\b|\bpmsm\b|actuator|tendon-driven|soft\s*robot|continuum\s*robot)\b|执行器|准直驱|谐波减速|反电动势|软体机器人|电机驱动/.test(
      full
    )
  ) {
    pushUnique('emb-01');
  }

  return out.slice(0, 3);
}
