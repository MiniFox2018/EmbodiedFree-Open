import { isEmbodiedMatch } from './embodied-match';
import type { StarFlowRepo } from './types';

export const ROBOTICS_PROJECT_CATEGORY = '具身智能与机器人';

/** Non-robotics general categories excluded from Embodied AI open-source project radar. */
export const MIGRATED_NON_ROBOTICS_CATEGORIES = new Set<string>([
  '视频、语音与剪辑',
  '模型工程与计算机学习',
  '论文科研与地学',
  '文档办公与阅读',
  'AI 编码与研发工作流',
  '写作与叙事',
  '程序化动画与媒体处理',
  '浏览器自动化与情报采集',
  '产品经营与增长',
  '系统、网络与安全',
  '视觉素材与社媒图文',
  'Agent 技能与工具接入',
  '数据分析与技术图解',
  '求职、简历与职场',
  '演示与幻灯片',
  '三维建模、CAD 与动捕',
  '界面设计与原型',
  '前端组件与交互动效',
  '生活与健康',
]);

export function isRetiredNonRoboticsCategory(category?: string): boolean {
  return Boolean(category && MIGRATED_NON_ROBOTICS_CATEGORIES.has(category.trim()));
}

export function projectCategory(repo: StarFlowRepo): string {
  return repo.category?.trim() || '未分类';
}

export function isRoboticsProject(repo: StarFlowRepo): boolean {
  return repo.category
    ? projectCategory(repo) === ROBOTICS_PROJECT_CATEGORY
    : isEmbodiedMatch(repo.fullName, `${repo.description} ${repo.summary}`);
}

export function groupCatalogProjects(repos: readonly StarFlowRepo[]): Map<string, StarFlowRepo[]> {
  const categories = new Map<string, StarFlowRepo[]>();
  for (const repo of repos) {
    const name = projectCategory(repo);
    const group = categories.get(name);
    if (group) group.push(repo);
    else categories.set(name, [repo]);
  }
  return categories;
}
