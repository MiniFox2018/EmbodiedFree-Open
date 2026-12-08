import type { LearningNode, StudyTrack } from './types';

export interface LearningNodeSearchMatch {
  matched: boolean;
  matchedLabel?: string;
}

export interface StudyTrackMetaItem {
  title: string;
  shortName: string;
  dir: string;
  sourceLabel: string;
  docLabel: string;
  sourceUrl?: string;
}

/**
 * Single Source of Truth (SSOT) for all 19 StudyTrack metadata across
 * `TechTreeCanvas` and standalone SSG `/learn/[nodeId]` pages.
 */
export const STUDY_TRACK_META: Record<StudyTrack, StudyTrackMetaItem> = {
  'embodied-core': {
    title: '具身智能核心 Stage 1–6 实战讲义 (16 讲)',
    shortName: '具身智能核心专卷 Stage 1–6 (16 讲)',
    dir: 'content/embodied-core',
    sourceLabel: 'EmbodiedFree 原创课程 (机电 / 控制 / 仿真 / RL / VLA)',
    docLabel: 'FreeRobotics 公开课路线',
    sourceUrl: 'https://freerobotics.vercel.app/roadmap',
  },
  'python-core': {
    title: 'Python Core 具身编排与科学计算讲义',
    shortName: 'Python Core 具身编排与科学计算',
    dir: 'content/python-core',
    sourceLabel: '原创讲义 · Python 3.12 官方文档',
    docLabel: 'Python 3.12 官方文档',
    sourceUrl: 'https://docs.python.org/zh-cn/3.12/',
  },
  'cpp-core': {
    title: 'C++ Core 实时系统与内存底座讲义',
    shortName: 'C++ Core 实时系统底座',
    dir: 'content/cpp/core',
    sourceLabel: '原创讲义 · cppreference ISO C++20',
    docLabel: 'cppreference ISO C++20',
    sourceUrl: 'https://en.cppreference.com/w/cpp/20',
  },
  'cpp-modern': {
    title: 'Modern C++11–C++20 零开销抽象讲义',
    shortName: 'Modern C++11–C++20 零开销系统',
    dir: 'content/cpp/modern',
    sourceLabel: '原创讲义 · C++ Core Guidelines',
    docLabel: 'C++ Core Guidelines',
    sourceUrl: 'https://isocpp.github.io/CppCoreGuidelines/CppCoreGuidelines',
  },
  'cs-core': {
    title: '计算机科学核心与异构计算底座讲义',
    shortName: '计算机科学核心与异构计算',
    dir: 'content/cs-foundations',
    sourceLabel: 'EmbodiedFree 原创讲义 · 计算机系统与软工定律',
    docLabel: 'EmbodiedFree CS Systems',
  },
  'cs-docker': {
    title: '容器化、Docker 与 Agent 沙箱讲义',
    shortName: '容器化、Docker 与 Agent 沙箱',
    dir: 'content/cs-foundations/07-容器化与Docker',
    sourceLabel: '原创讲义 · Docker Engine 官方文档',
    docLabel: 'Docker Engine 官方文档',
    sourceUrl: 'https://docs.docker.com/',
  },
  'cs-linux': {
    title: 'Linux 系统、网络与机载运维讲义',
    shortName: 'Linux 系统与机载运维',
    dir: 'content/cs-foundations/08-Linux系统与运维',
    sourceLabel: '原创讲义 · Linux 101 与机载运维参考',
    docLabel: 'USTC Linux 101 参考',
    sourceUrl: 'https://101.lug.ustc.edu.cn/',
  },
  'cs-literacy': {
    title: '计算机通识、编码与数字安全讲义',
    shortName: '计算机通识与编码安全',
    dir: 'content/cs-foundations/09-计算机使用与数字素养',
    sourceLabel: '原创讲义 · MIT Missing Semester 参考',
    docLabel: 'MIT Missing Semester 参考',
    sourceUrl: 'https://missing-semester-cn.github.io/',
  },
  'cs-reverse': {
    title: '程序分析、二进制 ABI 与逆向验证讲义',
    shortName: '程序分析与二进制逆向验证',
    dir: 'content/cs-foundations/10-程序分析与逆向工程',
    sourceLabel: 'EmbodiedFree 原创讲义 · 二进制与静态动态验证',
    docLabel: 'EmbodiedFree Binary Analysis',
  },
  'data-science': {
    title: '数据科学、实验分析与流式特征讲义',
    shortName: '数据科学与实验分析',
    dir: 'content/data-science',
    sourceLabel: '原创讲义 · NumPy / pandas 官方参考',
    docLabel: 'NumPy 官方文档',
    sourceUrl: 'https://numpy.org/doc/stable/',
  },
  'ai-core': {
    title: 'AI 算法基础与表征学习主干讲义',
    shortName: 'AI 算法基础主干',
    dir: 'content/ai-foundations',
    sourceLabel: '原创讲义 · Deep Learning & AI 工程体系',
    docLabel: 'Deep Learning Book',
    sourceUrl: 'https://www.deeplearningbook.org/',
  },
  'ai-math': {
    title: '数学、数值计算与贝叶斯推断专题讲义',
    shortName: '数学与数值计算专题',
    dir: 'content/ai-foundations/数学与数值计算专题',
    sourceLabel: '原创讲义 · Mathematics for Machine Learning',
    docLabel: 'Mathematics for Machine Learning',
    sourceUrl: 'https://mml-book.github.io/',
  },
  'ai-ml': {
    title: '统计机器学习、泛化与特征工程专题讲义',
    shortName: '统计机器学习专题',
    dir: 'content/ai-foundations/机器学习专题',
    sourceLabel: '原创讲义 · scikit-learn 算法参考',
    docLabel: 'scikit-learn User Guide',
    sourceUrl: 'https://scikit-learn.org/stable/user_guide.html',
  },
  'ai-dl': {
    title: '深度学习、扩散流匹配与深度强化学习专题',
    shortName: '深度学习、生成与强化学习专题',
    dir: 'content/ai-foundations/深度学习专题',
    sourceLabel: '原创讲义 · Understanding Deep Learning (UDL)',
    docLabel: 'Understanding Deep Learning (UDL)',
    sourceUrl: 'https://udlbook.github.io/udlbook/',
  },
  'ai-perception': {
    title: '三维视觉、语音交互与多模态机器人感知专题',
    shortName: '感知、多模态与机器人学习专题',
    dir: 'content/ai-foundations/感知与多模态专题',
    sourceLabel: '原创讲义 · MIT Robotic Manipulation 参考',
    docLabel: 'MIT Robotic Manipulation',
    sourceUrl: 'https://manipulation.csail.mit.edu/',
  },
  'ai-nlp': {
    title: '语言建模、序列标注与具身指代专题讲义',
    shortName: '语言建模与具身指代专题',
    dir: 'content/ai-foundations/语言与文本专题',
    sourceLabel: '原创讲义 · Stanford SLP3 语言处理参考',
    docLabel: 'Stanford SLP3',
    sourceUrl: 'https://web.stanford.edu/~jurafsky/slp3/',
  },
  'llm-foundations': {
    title: 'LLM 基础架构、Tokenizer 与预训练对齐讲义',
    shortName: 'LLM 基础架构与预训练原理',
    dir: 'content/llm-foundations',
    sourceLabel: '原创讲义 · Hugging Face LLM Course 参考',
    docLabel: 'Hugging Face LLM Course',
    sourceUrl: 'https://huggingface.co/learn/llm-course',
  },
  'llm-engineering': {
    title: 'LLM 工程实践：推理加速、微调、RAG 与部署',
    shortName: 'LLM 工程实践与推理部署',
    dir: 'content/llm-engineering',
    sourceLabel: '原创讲义 · vLLM & 高性能推理系统文档',
    docLabel: 'vLLM 官方文档',
    sourceUrl: 'https://docs.vllm.ai/',
  },
  'agentic-patterns': {
    title: '智能体设计模式：从软件 Agent 到物理具身 Harness',
    shortName: '智能体设计模式与具身 Harness',
    dir: 'content/agentic-patterns',
    sourceLabel: '原创讲义 · MCP 协议与具身 Harness 体系',
    docLabel: 'Model Context Protocol (MCP)',
    sourceUrl: 'https://modelcontextprotocol.io/',
  },
};

const EXECUTABLE_CODE_LANGS = new Set([
  'python',
  'py',
  'cpp',
  'c++',
  'c',
  'bash',
  'sh',
  'zsh',
  'shell',
  'sql',
  'rust',
  'go',
  'javascript',
  'js',
  'typescript',
  'ts',
]);

/**
 * Shared reading-time and executable code-lab estimator.
 * Static declarative snippets (`json`, `yaml`, `dockerfile`, `xml`, `toml`, `http`, `mermaid`)
 * are excluded from `codeLabCount` so lab counts reflect genuine executable code experiments.
 */
export function estimateNoteReadingStats(markdown: string): {
  minutes: number;
  codeLabCount: number;
} {
  let codeLabCount = 0;
  const fenceRe = /^(```|~~~)([^\n]*)\n([\s\S]*?)^\1/gm;
  let m: RegExpExecArray | null;
  while ((m = fenceRe.exec(markdown)) !== null) {
    const lang = m[2].trim().split(/\s+/)[0].toLowerCase();
    if (lang && EXECUTABLE_CODE_LANGS.has(lang)) {
      codeLabCount++;
    }
  }

  const proseOnly = markdown
    .replace(/^(```|~~~)[\s\S]*?^\1/gm, ' ')
    .replace(/`[^`\n]+`/g, ' ')
    .replace(/\$\$(?:(?!\$\$)[\s\S]){1,1200}?\$\$/g, ' ');
  const cjkChars = (proseOnly.match(/[\u4e00-\u9fff]/g) || []).length;
  const latinWords = (proseOnly.match(/[a-zA-Z0-9_]+/g) || []).length;
  const readingMins = (cjkChars + latinWords * 1.6) / 460;
  const labMins = codeLabCount * 2;
  const minutes = Math.max(6, Math.round(readingMins + labMins));

  return { minutes, codeLabCount };
}

/**
 * Legacy Stage 1–5 node ID (`node-0-0` .. `node-5-2`) migration table to the
 * 6-Stage 16-Lecture (`emb-01` .. `emb-16`) curriculum contract.
 */
export const LEGACY_LEARNING_NODE_MAP: Record<string, string> = {
  'node-0-0': 'emb-01',
  'node-1-1': 'emb-02',
  'node-1-2': 'emb-09',
  'node-2-1': 'emb-09',
  'node-2-2': 'emb-04',
  'node-3-1': 'emb-10',
  'node-3-2': 'emb-11',
  'node-4-1': 'emb-12',
  'node-4-2': 'emb-13',
  'node-5-1': 'emb-14',
  'node-5-2': 'emb-15',
};

/**
 * Resolve an initial or URL-provided learning node ID to an existing node,
 * seamlessly mapping legacy `node-*` bookmarks and falling back to `emb-01`.
 */
export function resolveValidLearningNodeId(
  candidateId: string | null | undefined,
  nodes: ReadonlyArray<Pick<LearningNode, 'node_id'>>
): string {
  if (candidateId) {
    if (Object.prototype.hasOwnProperty.call(LEGACY_LEARNING_NODE_MAP, candidateId)) {
      const mapped = LEGACY_LEARNING_NODE_MAP[candidateId];
      if (nodes.some((n) => n.node_id === mapped)) {
        return mapped;
      }
    }
    if (nodes.some((n) => n.node_id === candidateId)) {
      return candidateId;
    }
  }
  return (
    nodes.find((n) => n.node_id === 'emb-01')?.node_id ||
    nodes[0]?.node_id ||
    'emb-01'
  );
}

/**
 * Drop unknown IDs while seamlessly migrating legacy `node-0-0`..`node-5-2`
 * completion records to `emb-XX` without duplicates.
 */
export function sanitizeCompletedNodeIds(
  rawIds: unknown,
  nodes: ReadonlyArray<Pick<LearningNode, 'node_id'>>
): string[] {
  if (!Array.isArray(rawIds)) return [];
  const validSet = new Set(nodes.map((n) => n.node_id));
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const id of rawIds) {
    if (typeof id !== 'string') continue;
    const normalizedId = Object.prototype.hasOwnProperty.call(
      LEGACY_LEARNING_NODE_MAP,
      id
    )
      ? LEGACY_LEARNING_NODE_MAP[id]
      : id;
    if (!validSet.has(normalizedId) || seen.has(normalizedId)) continue;
    seen.add(normalizedId);
    cleaned.push(normalizedId);
  }
  return cleaned;
}

/**
 * Match a learning node against a search query across core metadata AND all
 * nested `resource_groups` items, tips, specs, and tables.
 */
export function matchLearningNodeQuery(
  node: LearningNode,
  rawQuery: string
): LearningNodeSearchMatch {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return { matched: true };

  if (
    node.title.toLowerCase().includes(q) ||
    node.node_id.toLowerCase().includes(q) ||
    node.category.toLowerCase().includes(q) ||
    node.stage_name.toLowerCase().includes(q) ||
    node.summary.toLowerCase().includes(q) ||
    (node.note_file && node.note_file.toLowerCase().includes(q)) ||
    node.key_tools.some((t) => t.toLowerCase().includes(q))
  ) {
    return { matched: true };
  }

  for (const group of node.resource_groups || []) {
    if (
      group.label.toLowerCase().includes(q) ||
      (group.intro && group.intro.toLowerCase().includes(q))
    ) {
      return { matched: true, matchedLabel: group.label };
    }

    for (const item of group.items) {
      const fields = [
        item.title,
        item.summary,
        item.tip,
        item.spec,
        item.price,
        item.duration,
        item.url,
        item.secondaryUrl?.label,
        item.secondaryUrl?.url,
      ];
      if (fields.some((val) => val && val.toLowerCase().includes(q))) {
        return { matched: true, matchedLabel: item.title };
      }
    }

    for (const table of group.tables || []) {
      const hitTable =
        table.title.toLowerCase().includes(q) ||
        table.columns.some((col) => col.toLowerCase().includes(q)) ||
        table.rows.some((row) => row.some((cell) => cell.toLowerCase().includes(q)));
      if (hitTable) {
        return { matched: true, matchedLabel: table.title };
      }
    }
  }

  return { matched: false };
}
