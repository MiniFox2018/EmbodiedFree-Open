import type { ChannelMeta, DigestChannelId } from './types';

export const CHANNELS_META: Record<DigestChannelId, ChannelMeta> = {
  rss: {
    id: 'rss',
    name: '学术论文与顶刊',
    shortName: '学术论文',
    about: '具身智能与机器人顶刊、顶会、综述、arXiv cs.RO、真机数据集与灵巧触觉一手学术流',
    actionLabel: '立即检查',
    supportsToggle: true,
    minEnabled: 1,
    statusWords: {
      ok: '已检查',
      baseline: '已建立基线',
      error: '未采集',
      paused: '已暂停',
      waiting: '等待首次检查',
    },
  },
  news: {
    id: 'news',
    name: '具身与机器人要闻',
    shortName: '机器人要闻',
    about: '严格具身/机器人过滤的垂直行业媒体与硬核社区一手动态',
    actionLabel: '立即采集',
    supportsToggle: true,
    minEnabled: 1,
    statusWords: {
      ok: '已采集',
      empty: '无当日条目',
      limited: '待核对',
      unavailable: '未采集',
      retained: '沿用本期',
      paused: '已暂停',
    },
  },
  ghtrend: {
    id: 'ghtrend',
    name: 'GitHub 具身趋势榜',
    shortName: 'GitHub 具身榜',
    about: 'Trendshift × GitHub Trending 严格具身智能 / 机器人 / 物理仿真开源筛选日榜',
    actionLabel: '立即采集',
    supportsToggle: false,
    minEnabled: 2,
    statusWords: {
      ok: '已采集',
      partial: '待核对',
      error: '未采集',
      waiting: '等待首次采集',
    },
  },
  stars: {
    id: 'stars',
    name: '具身开源项目库',
    shortName: '开源项目库',
    about: '具身智能与机器人开源雷达：跟踪 MuJoCo、IsaacLab、Genesis、LeRobot、OpenPi 等核心仓库更新',
    actionLabel: '立即检查',
    supportsToggle: false,
    minEnabled: 3,
    statusWords: {
      ok: '已检查',
      error: '未采集',
      waiting: '等待首次检查',
    },
  },
};

export const CHANNEL_ORDER: DigestChannelId[] = [
  'rss',
  'news',
  'ghtrend',
  'stars',
];

export const FRONTIER_CHANNEL_ORDER: DigestChannelId[] = [
  'rss',
  'news',
  'ghtrend',
  'stars',
];
