import { MatrixLayer, SignalLevel, SourcePlatform, TechDomain } from './types';

export const MATRIX_LAYER_OPTIONS: {
  value: MatrixLayer;
  label: string;
  shortLabel: string;
  emoji: string;
  desc: string;
  badgeClass: string;
}[] = [
  {
    value: 'academic_open',
    label: '🎓 学术与开源',
    shortLabel: '学术与开源',
    emoji: '🎓',
    desc: '顶会论文、实验室开源栈与仿真引擎',
    badgeClass: 'rounded-full border-2 border-slate-800 bg-[#007F83] text-white font-bold',
  },
  {
    value: 'social_geek',
    label: '💬 社交与极客',
    shortLabel: '社交与极客',
    emoji: '💬',
    desc: '一线专家洞察、公众号硬核拆解与工程实录',
    badgeClass: 'rounded-full border-2 border-slate-800 bg-slate-800 text-slate-100 font-bold',
  },
  {
    value: 'industry_oem',
    label: '🏭 产业与本体',
    shortLabel: '产业与本体',
    emoji: '🏭',
    desc: '人形/四足整机厂商开源包与具身基座',
    badgeClass: 'rounded-full border-2 border-slate-800 bg-[#FF5A26] text-white font-bold',
  },
];

export const TECH_DOMAIN_OPTIONS: {
  value: TechDomain;
  badgeClass: string;
}[] = [
  { value: '本体与硬件', badgeClass: 'rounded-full border border-slate-800 bg-[#FFB800] text-[#1C1F26] font-bold' },
  { value: '运控与RL', badgeClass: 'rounded-full border border-slate-800 bg-[#007F83] text-white font-bold' },
  { value: 'VLA与具身大脑', badgeClass: 'rounded-full border border-slate-800 bg-[#FF5A26] text-white font-bold' },
  { value: '仿真与数据集', badgeClass: 'rounded-full border border-slate-800 bg-slate-800 text-[#007F83] font-bold' },
  { value: '开源工程与工具', badgeClass: 'rounded-full border border-slate-800 bg-slate-950 text-slate-100 font-bold' },
  { value: '产业与商业化', badgeClass: 'rounded-full border border-slate-800 bg-[#FFB800] text-[#1C1F26] font-bold' },
];

export const PLATFORM_META: Record<
  SourcePlatform,
  { label: string; shortLabel: string; badgeClass: string }
> = {
  GitHub: {
    label: 'GitHub',
    shortLabel: 'GitHub',
    badgeClass: 'rounded-full border border-slate-800 bg-[#1C1F26] text-[#FFB800] font-bold',
  },
  arXiv: {
    label: 'arXiv 论文',
    shortLabel: 'arXiv',
    badgeClass: 'rounded-full border border-slate-800 bg-[#FF5A26] text-white font-bold',
  },
  X_Twitter: {
    label: 'X / Twitter',
    shortLabel: 'X',
    badgeClass: 'rounded-full border border-slate-800 bg-slate-950 text-slate-100 font-bold',
  },
  WeChat_MP: {
    label: '微信公众号',
    shortLabel: '公众号',
    badgeClass: 'rounded-full border border-slate-800 bg-[#007F83] text-white font-bold',
  },
  Zhihu: {
    label: '知乎专栏',
    shortLabel: '知乎',
    badgeClass: 'rounded-full border border-slate-800 bg-slate-800 text-[#007F83] font-bold',
  },
  Official_Site: {
    label: '实验室/官网',
    shortLabel: '官网',
    badgeClass: 'rounded-full border border-slate-800 bg-[#007F83] text-white font-bold',
  },
  Video_Channel: {
    label: '真机视频流',
    shortLabel: '视频',
    badgeClass: 'rounded-full border border-slate-800 bg-[#FFB800] text-[#1C1F26] font-bold',
  },
  Community: {
    label: '技术社区',
    shortLabel: '社区',
    badgeClass: 'rounded-full border border-slate-800 bg-slate-950 text-slate-100 font-bold',
  },
};

export const SIGNAL_META: Record<SignalLevel, { label: string; badgeClass: string }> = {
  S: {
    label: 'S 级源头',
    badgeClass:
      'rounded-full border border-slate-800 bg-[#FFB800] text-[#1C1F26] font-extrabold',
  },
  A: {
    label: 'A 级精选',
    badgeClass: 'rounded-full border border-slate-800 bg-[#007F83] text-white font-bold',
  },
  B: {
    label: 'B 级参考',
    badgeClass: 'rounded-full border border-slate-800 bg-slate-950 text-slate-200 font-bold',
  },
};

export function getTechDomainBadgeClass(domain: TechDomain): string {
  return (
    TECH_DOMAIN_OPTIONS.find((item) => item.value === domain)?.badgeClass ??
    'rounded-full border border-slate-800 bg-slate-950 text-slate-200 font-bold'
  );
}

export function toSafeHttpUrl(url?: string | null): string | null {
  if (typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) return null;
  return trimmed;
}

export function formatRelativeTime(isoDate: string): string {
  const target = new Date(isoDate).getTime();
  if (Number.isNaN(target)) return '日期待核对';
  const now = Date.now();
  const diffMs = now - target;
  if (diffMs < 0) return '刚刚';
  const diffMins = Math.floor(diffMs / 60000);
  if (diffMins < 1) return '刚刚';
  if (diffMins < 60) return `${diffMins}m前`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h前`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return `${diffDays}d前`;
  return isoDate.slice(0, 10);
}
