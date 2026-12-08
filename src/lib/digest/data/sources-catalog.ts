import {
  type DigestChannelId,
  type RssFeedSourceConfig,
  type UnifiedSourceItem,
} from '../types';
import { CHANNELS_META, CHANNEL_ORDER } from '../channels-meta';
import { SEED_SOURCES } from '@/lib/seed-sources';
import { isRetiredXRssSource } from '../rss-x-retirement';
import { inferAcademicTierAndTag } from '@/lib/academic-taxonomy';
import type { MatrixLayer, SignalLevel, SourcePlatform, TechDomain } from '@/lib/types';

export { CHANNELS_META, CHANNEL_ORDER };

/* ---------------- Default RSS Sources ---------------- */

const PUBLIC_FEED_DEFAULTS = {
  kind: 'url', enabled: true, limited: true, removable: false, status: 'waiting',
  recentBaseline: true, last_checked: '', last_error: '', entry_count: 0,
} as const;

export const DEFAULT_RSS_SOURCES: RssFeedSourceConfig[] = [
  { id: 31, key: 'rss-31', kind: 'url', location: 'https://export.arxiv.org/api/query?search_query=cat:cs.RO+AND+co:IROS&sortBy=submittedDate&sortOrder=descending&max_results=25', name: 'IEEE/RSJ IROS 顶会论文流', category: '顶会', enabled: true, limited: false, removable: false, status: 'waiting', last_checked: '', last_error: '', entry_count: 0 },
  { id: 32, key: 'rss-32', kind: 'url', location: 'https://raw.githubusercontent.com/osnsyc/Wechat-Scholar/main/channels/gh_94ddf3ad3e32.xml', name: '机器人ROBOT', category: '产业媒体', enabled: true, limited: true, removable: false, status: 'waiting', last_checked: '', last_error: '', entry_count: 0 },
  { id: 33, key: 'rss-33', kind: 'url', location: 'https://raw.githubusercontent.com/osnsyc/Wechat-Scholar/main/channels/gh_118629636ff6.xml', name: '工业机器人', category: '产业媒体', enabled: true, limited: true, removable: false, status: 'waiting', last_checked: '', last_error: '', entry_count: 0 },
  { id: 34, key: 'rss-34', kind: 'url', location: 'https://raw.githubusercontent.com/osnsyc/Wechat-Scholar/main/channels/gh_5b0b6bcc7a39.xml', name: '机器人大讲堂', category: '产业媒体', enabled: true, limited: true, removable: false, status: 'waiting', last_checked: '', last_error: '', entry_count: 0 },
  { id: 35, key: 'rss-35', kind: 'url', location: 'https://raw.githubusercontent.com/osnsyc/Wechat-Scholar/main/channels/gh_5ce95f520be8.xml', name: '具身元点', category: '产业媒体', enabled: true, limited: true, removable: false, status: 'waiting', last_checked: '', last_error: '', entry_count: 0 },
    // ---- Top Robotics & Embodied AI Journals (顶刊) ----
  { id: 37, key: 'rss-37', kind: 'url', location: 'https://api.openalex.org/works?filter=primary_location.source.issn:2470-9476&sort=publication_date:desc&per-page=20', name: 'Science Robotics · AAAS 顶刊实时流', category: '顶刊', enabled: true, limited: false, removable: false, status: 'waiting', last_checked: '', last_error: '', entry_count: 0 },
  { id: 38, key: 'rss-38', kind: 'url', location: 'https://api.openalex.org/works?filter=primary_location.source.issn:1552-3098&sort=publication_date:desc&per-page=20', name: 'IEEE Transactions on Robotics (T-RO)', category: '顶刊', enabled: true, limited: false, removable: false, status: 'waiting', last_checked: '', last_error: '', entry_count: 0 },
  { id: 39, key: 'rss-39', kind: 'url', location: 'https://api.openalex.org/works?filter=primary_location.source.issn:0278-3649&sort=publication_date:desc&per-page=20', name: 'Int. Journal of Robotics Research (IJRR)', category: '顶刊', enabled: true, limited: false, removable: false, status: 'waiting', last_checked: '', last_error: '', entry_count: 0 },
  { id: 40, key: 'rss-40', kind: 'url', location: 'https://api.openalex.org/works?filter=primary_location.source.issn:2377-3766&sort=publication_date:desc&per-page=35', name: 'IEEE Robotics and Automation Letters (RA-L)', category: '顶刊', enabled: true, limited: false, removable: false, status: 'waiting', last_checked: '', last_error: '', entry_count: 0 },
  { id: 41, key: 'rss-41', kind: 'url', location: 'https://api.openalex.org/works?filter=primary_location.source.issn:2522-5839&sort=publication_date:desc&per-page=25', name: 'Nature Machine Intelligence', category: '顶刊', enabled: true, limited: false, removable: false, status: 'waiting', last_checked: '', last_error: '', entry_count: 0 },
  // ---- Top Robotics & Embodied AI Conferences (顶会) ----
  { id: 42, key: 'rss-42', kind: 'url', location: 'https://export.arxiv.org/api/query?search_query=cat:cs.RO+AND+co:RSS&sortBy=submittedDate&sortOrder=descending&max_results=25', name: 'RSS (Robotics: Science and Systems) 顶会论文', category: '顶会', enabled: true, limited: false, removable: false, status: 'waiting', last_checked: '', last_error: '', entry_count: 0 },
  { id: 43, key: 'rss-43', kind: 'url', location: 'https://export.arxiv.org/api/query?search_query=cat:cs.RO+AND+co:CoRL&sortBy=submittedDate&sortOrder=descending&max_results=25', name: 'CoRL (Conference on Robot Learning) 顶会论文', category: '顶会', enabled: true, limited: false, removable: false, status: 'waiting', last_checked: '', last_error: '', entry_count: 0 },
  { id: 44, key: 'rss-44', kind: 'url', location: 'https://export.arxiv.org/api/query?search_query=cat:cs.RO+AND+co:ICRA&sortBy=submittedDate&sortOrder=descending&max_results=25', name: 'IEEE ICRA 旗舰顶会论文流', category: '顶会', enabled: true, limited: false, removable: false, status: 'waiting', last_checked: '', last_error: '', entry_count: 0 },
  { id: 45, key: 'rss-45', kind: 'url', location: 'https://export.arxiv.org/api/query?search_query=cat:cs.RO+AND+(co:Humanoids+OR+ti:humanoid+OR+ti:bipedal)&sortBy=submittedDate&sortOrder=descending&max_results=25', name: 'IEEE-RAS Humanoids 人形机器人顶会', category: '顶会', enabled: true, limited: false, removable: false, status: 'waiting', last_checked: '', last_error: '', entry_count: 0 },
  { id: 46, key: 'rss-46', kind: 'url', location: 'https://export.arxiv.org/api/query?search_query=cat:cs.RO+AND+(co:CVPR+OR+co:NeurIPS+OR+co:ICLR+OR+co:ICML+OR+co:ECCV)&sortBy=submittedDate&sortOrder=descending&max_results=25', name: 'CVPR / NeurIPS / ICLR / ICML 具身论文线索', category: '顶会', enabled: true, limited: false, removable: false, status: 'waiting', last_checked: '', last_error: '', entry_count: 0 },
  // ---- Authoritative Surveys & Monographs (综述信息源) ----
  { id: 47, key: 'rss-47', kind: 'url', location: 'https://api.openalex.org/works?filter=primary_location.source.issn:2573-5144&sort=publication_date:desc&per-page=15', name: 'Annual Review of Control, Robotics & Autonomous Systems', category: '综述', enabled: true, limited: false, removable: false, status: 'waiting', last_checked: '', last_error: '', entry_count: 0 },
  { id: 48, key: 'rss-48', kind: 'url', location: 'https://api.openalex.org/works?filter=primary_location.source.issn:1935-8253&sort=publication_date:desc&per-page=15', name: 'Foundations and Trends in Robotics (FnT 长篇综述)', category: '综述', enabled: true, limited: false, removable: false, status: 'waiting', last_checked: '', last_error: '', entry_count: 0 },
  { id: 49, key: 'rss-49', kind: 'url', location: 'https://export.arxiv.org/api/query?search_query=cat:cs.RO+AND+(ti:survey+OR+ti:review+OR+ti:roadmap+OR+ti:tutorial+OR+ti:overview)&sortBy=submittedDate&sortOrder=descending&max_results=25', name: 'arXiv cs.RO 具身智能与机器人综述流', category: '综述', enabled: true, limited: false, removable: false, status: 'waiting', last_checked: '', last_error: '', entry_count: 0 },
  // ---- World-Leading University & Industrial Embodied AI Labs (标杆高校与产业实验室) ----
  // ---- Tactile Sensing, Soft Robotics & Dexterous Hands (触觉传感与多指灵巧手专项) ----
  { id: 57, key: 'rss-57', kind: 'url', location: 'https://api.openalex.org/works?filter=primary_location.source.issn:1939-1412&sort=publication_date:desc&per-page=20', name: 'IEEE Trans. Haptics · 触觉顶刊实时流', category: '顶刊', enabled: true, limited: false, removable: false, status: 'waiting', last_checked: '', last_error: '', entry_count: 0 },
  { id: 58, key: 'rss-58', kind: 'url', location: 'https://api.openalex.org/works?filter=primary_location.source.issn:2169-5172&sort=publication_date:desc&per-page=20', name: 'Soft Robotics (软体驱动与柔性灵巧手顶刊)', category: '顶刊', enabled: true, limited: false, removable: false, status: 'waiting', last_checked: '', last_error: '', entry_count: 0 },
  { id: 59, key: 'rss-59', kind: 'url', location: 'https://api.openalex.org/works?filter=primary_location.source.issn:1556-4967&sort=publication_date:desc&per-page=20', name: 'Journal of Field Robotics (足式与野外机器人顶刊)', category: '顶刊', enabled: true, limited: false, removable: false, status: 'waiting', last_checked: '', last_error: '', entry_count: 0 },
  { id: 60, key: 'rss-60', kind: 'url', location: 'https://export.arxiv.org/api/query?search_query=cat:cs.RO+AND+(ti:dexterous+OR+ti:tactile+OR+ti:visuotactile+OR+ti:in-hand+OR+ti:gelsight+OR+ti:anthropomorphic)&sortBy=submittedDate&sortOrder=descending&max_results=25', name: 'arXiv 多指灵巧手与视触觉传感专项流', category: '灵巧触觉', enabled: true, limited: false, removable: false, status: 'waiting', last_checked: '', last_error: '', entry_count: 0 },
  // ---- Open Real-Robot Datasets & Embodied Benchmarks (开源真机数据集与评测基准雷达) ----
  { id: 61, key: 'rss-61', kind: 'url', location: 'https://export.arxiv.org/api/query?search_query=cat:cs.RO+AND+(ti:dataset+OR+ti:benchmark+OR+ti:bench)&sortBy=submittedDate&sortOrder=descending&max_results=25', name: 'arXiv 具身数据集与 Benchmark 实时流', category: '数据集', enabled: true, limited: false, removable: false, status: 'waiting', last_checked: '', last_error: '', entry_count: 0 },
  { id: 62, key: 'rss-62', kind: 'url', location: 'https://github.com/haosulab/ManiSkill/releases.atom', name: 'UCSD ManiSkill3 GPU 并行操作基准 Releases', category: '数据集', enabled: true, limited: false, removable: false, status: 'waiting', last_checked: '', last_error: '', entry_count: 0 },
  // ---- Core Open-Source Stacks, OEMs & University Labs Live Streams (核心工程与本体真机实时流) ----
  { id: 72, key: 'rss-72', kind: 'url', location: 'https://github.com/HCPLab-SYSU/Embodied_AI_Paper_List/commits/main.atom', name: 'Awesome Embodied AI 论文树更新流', category: '综述', enabled: true, limited: false, removable: false, status: 'waiting', last_checked: '', last_error: '', entry_count: 0 },
  // ---- First-Hand Foundation Model Official Blogs & Releases (通用基座大模型官方一手源) ----
  // ---- First-Hand Semiconductor, Compute & Embodied Industry Investigative Streams (算力芯片与产业深度一手源) ----
  // ---- Direct Official RSS / Atom Blogs (官方一手技术博客与研究院 RSS · 16 路) ----
  { id: 100, key: 'rss-100', kind: 'url', location: 'https://lilianweng.github.io/index.xml', name: 'Lilian Weng (Lil\'Log) 一手研究长文', category: '综述', enabled: true, limited: false, removable: false, status: 'waiting', last_checked: '', last_error: '', entry_count: 0 },
  // ---- Official Lab Sitemaps, Changelogs & GitHub Releases (一手版本 Changelog 与 Releases · 9 路) ----
  // ---- Official AI Lab & Model Vendor Accounts (国内外实验室与大模型厂商官方开源账号 · 9 路) ----
  // ---- BestBlogs AI Retirement Replacements: Traced First-Party Labs, Blogs & Primary Interviews (10 路) ----
    // ---- UISDC Retirement Replacements: World Models, Video-to-Robot Control & Embodied OEM First-Hand Streams (5 路) ----
  // ---- Full First-Hand Audit Backfill: Official XML RSS, Dated Sitemaps & Org-Level GitHub Streams (35 路) ----
  { id: 145, key: 'rss-145', kind: 'url', location: 'https://www.nature.com/subjects/machine-learning.rss', name: 'Nature · Machine Learning 跨学科主题流', category: '顶刊', enabled: true, limited: false, removable: false, status: 'waiting', last_checked: '', last_error: '', entry_count: 0 },
          {
    ...PUBLIC_FEED_DEFAULTS, id: 172, key: 'rss-droid', category: '数据集',
    name: 'DROID 数据集官方仓库更新',
    location: 'https://github.com/droid-dataset/droid/commits/main.atom',
  },
  {
    ...PUBLIC_FEED_DEFAULTS, id: 174, key: 'rss-freerobotics', category: '产业媒体',
    name: 'FreeRobotics 新课程与实验',
    location: 'https://freerobotics.vercel.app/sitemap.xml',
  },
    {
    ...PUBLIC_FEED_DEFAULTS, id: 176, key: 'rss-open-x-embodiment', category: '数据集',
    name: 'Open X-Embodiment 官方仓库更新',
    location: 'https://github.com/google-deepmind/open_x_embodiment/commits/main.atom',
  },
  {
    ...PUBLIC_FEED_DEFAULTS, id: 177, key: 'rss-guyuehome', category: '产业媒体',
    name: '古月居微信公众号',
    location: 'https://raw.githubusercontent.com/osnsyc/Wechat-Scholar/main/channels/gh_c3787dd12b7d.xml',
  },
  { id: 180, key: 'rss-arxiv-ro', kind: 'url', location: 'https://arxiv.org/list/cs.RO/recent', name: 'arXiv cs.RO 机器人新投', category: '论文', enabled: true, limited: false, removable: false, status: 'waiting', last_checked: '', last_error: '', entry_count: 0 },
  { id: 181, key: 'rss-hf-papers', kind: 'url', location: 'https://huggingface.co/papers', name: 'Hugging Face 每日具身与 AI 热文', category: '论文', enabled: true, limited: false, removable: false, status: 'waiting', last_checked: '', last_error: '', entry_count: 0 },
  { id: 182, key: 'rss-pwc', kind: 'url', location: 'https://paperswithcode.co/', name: 'Papers with Code', category: '论文', enabled: true, limited: false, removable: false, status: 'waiting', last_checked: '', last_error: '', entry_count: 0 },
  { id: 183, key: 'rss-alphaxiv', kind: 'url', location: 'https://www.alphaxiv.org/', name: 'alphaXiv', category: '论文', enabled: true, limited: false, removable: false, status: 'waiting', last_checked: '', last_error: '', entry_count: 0 },
];

/* ---------------- NewsBot 10 Sources ---------------- */

export interface NewsSourceDef {
  id: string;
  name: string;
  url: string;
  section: 'tech' | 'report' | 'video' | 'podcast' | 'papers' | 'hot';
  rule: string;
}

export const NEWS_SOURCES: NewsSourceDef[] = [
  { id: 'tc', name: 'TechCrunch Robotics', url: 'https://techcrunch.com/category/robotics/', section: 'tech', rule: '硅谷机器人与具身智能初创融资、新品首发与商业化专场流（严格具身过滤）' },
  { id: 'robohub', name: 'Robohub', url: 'https://robohub.org/', section: 'tech', rule: '国际机器人社区、高校实验室前沿解读与专家访谈流（严格具身过滤）' },
  { id: 'e27', name: 'Robotics & Automation News', url: 'https://roboticsandautomationnews.com/', section: 'tech', rule: '全球专业机器人工程、具身商业化与工业自动化日报（严格具身过滤）' },
  { id: 'hn', name: 'Hacker News · 具身精选', url: 'https://news.ycombinator.com/', section: 'tech', rule: 'Hacker News 首页热议中严格命中具身智能与机器人关键词的技术讨论' },
];

export const NEWS_MOVED_PAUSED_IDS = [] as const;

/* ---------------- GhTrendBot 2 Sources ---------------- */

export interface StaticSourceDef {
  key: string;
  name: string;
  url: string;
  rule: string;
  category?: string;
}

export const GHTREND_SOURCES: StaticSourceDef[] = [
  { key: 'trendshift', name: 'Trendshift Today · 具身严滤', url: 'https://trendshift.io/?trending-range=1', rule: '仅收录命中具身智能 / 机器人 / 仿真 / VLA 关键词的飙升仓库' },
  { key: 'github', name: 'GitHub Trending · 具身严滤', url: 'https://github.com/trending?since=daily', rule: '仅收录命中具身智能 / 机器人 / 仿真 / VLA 关键词的日榜仓库' },
];

/* ---------------- Project Library Sources ---------------- */

export const PROJECT_LIBRARY_SOURCES: StaticSourceDef[] = [
  { key: 'library', name: '本地项目清单', url: '/?mode=feed&channel=stars', rule: '本地维护收录仓库和瀑布流分组' },
  { key: 'releases', name: 'GitHub Releases', url: 'https://docs.github.com/rest/releases', rule: '检查已收录公开仓库的正式版与预发布说明' },
  { key: 'commits', name: '默认分支提交', url: 'https://docs.github.com/rest/commits', rule: '比较已收录仓库的默认分支变更' },
];

/* ---------------- Unified Catalog Converter for 02 信源矩阵 ---------------- */

const PUBLIC_WEB_URL_BY_FEED: Record<string, string> = {
  'rss-31': 'https://www.ieee-ras.org/conferences-workshops/financially-co-sponsored/iros',
  'rss-37': 'https://www.science.org/journal/scirobotics',
  'rss-38': 'https://ieeexplore.ieee.org/xpl/RecentIssue.jsp?punumber=8860',
  'rss-39': 'https://journals.sagepub.com/home/ijr',
  'rss-40': 'https://ieeexplore.ieee.org/xpl/RecentIssue.jsp?punumber=7083369',
  'rss-41': 'https://www.nature.com/natmachintell/',
  'rss-42': 'https://roboticsconference.org/',
  'rss-43': 'https://www.corl.org/',
  'rss-44': 'https://www.ieee-ras.org/conferences-workshops/fully-sponsored/icra',
  'rss-45': 'https://www.ieee-ras.org/conferences-workshops/fully-sponsored/humanoids',
  'rss-46': 'https://arxiv.org/list/cs.RO/recent',
  'rss-47': 'https://www.annualreviews.org/content/journals/control',
  'rss-48': 'https://www.nowpublishers.com/ROB',
  'rss-49': 'https://arxiv.org/list/cs.RO/recent',
  'rss-57': 'https://ieeexplore.ieee.org/xpl/RecentIssue.jsp?punumber=4543165',
  'rss-58': 'https://home.liebertpub.com/publications/soft-robotics/616',
  'rss-59': 'https://onlinelibrary.wiley.com/journal/15564967',
  'rss-60': 'https://arxiv.org/search/?searchtype=all&query=cat%3Acs.RO+AND+%28ti%3Adexterous+OR+ti%3Atactile+OR+ti%3Avisuotactile+OR+ti%3Ain-hand+OR+ti%3Agelsight+OR+ti%3Aanthropomorphic%29&order=-announced_date_first',
  'rss-61': 'https://arxiv.org/list/cs.RO/recent',
  'rss-62': 'https://maniskill.readthedocs.io/',
  'rss-72': 'https://github.com/HCPLab-SYSU/Embodied_AI_Paper_List',
  'rss-100': 'https://lilianweng.github.io/',
  'rss-145': 'https://www.nature.com/subjects/machine-learning',
  'rss-droid': 'https://droid-dataset.github.io/',
  'rss-freerobotics': 'https://freerobotics.vercel.app/roadmap',
  'rss-open-x-embodiment': 'https://robotics-transformer-x.github.io/',
  'rss-guyuehome': 'https://www.guyuehome.com/',
};

const ACADEMIC_INTRO_BY_KEY: Record<string, string> = {
  'rss-31': '通过 arXiv 作者备注追踪 IEEE/RSJ IROS 论文线索，条目展示投稿、工作坊或作者注明的录用状态。',
  'rss-37': '【机器人顶刊 · Science Robotics】AAAS 全球最高影响力机器人旗舰顶刊（ISSN 2470-9476），OpenAlex 全文摘要重建 + 官方 RSS 双源保障。',
  'rss-38': '【机器人顶刊 · IEEE T-RO】IEEE 机器人学理论与系统工程皇冠顶刊（ISSN 1552-3098），追踪刚柔动力学、SLAM、最优运控与灵巧操作长文。',
  'rss-39': '【机器人顶刊 · IJRR】1982 年创刊殿堂级机器人学顶刊（ISSN 0278-3649），OpenAlex 实时同步最新录用长篇理论与野外系统论文。',
  'rss-40': '【机器人顶刊 · IEEE RA-L】高时效双轨审稿核心期刊（ISSN 2377-3766，直通 ICRA/IROS 报告），一线 VLA、RL 运控与感知首发阵地。',
  'rss-41': '【交叉顶刊 · Nature Machine Intelligence】Nature 旗下机器智能旗舰刊官方 RSS，自动筛选具身智能、物理世界模型与仿生神经控制突破。',
  'rss-42': '从 arXiv 追踪 Robotics: Science and Systems 相关论文线索。',
  'rss-43': '从 arXiv 追踪 CoRL 相关论文，含作者注明的主会录用与工作坊。',
  'rss-44': '从 arXiv 作者备注追踪 ICRA 论文线索，条目显示投稿、工作坊或作者注明的录用状态。',
  'rss-45': '追踪 arXiv 上的 Humanoids 会议线索及人形机器人预印本。',
  'rss-46': '从 arXiv 追踪提及 CVPR、NeurIPS、ICLR、ICML 或 ECCV 的机器人预印本。',
  'rss-47': '【权威综述顶刊 · Annual Review CRAS】控制、机器人与自主系统年度排名第一的特邀综述顶刊（ISSN 2573-5144），篇篇教科书级纲领文献。',
  'rss-48': '【长篇综述专著 · FnT Robotics】Foundations and Trends in Robotics（ISSN 1935-8253），发表 50–120 页深度数学推导与体系化教程综述。',
  'rss-49': '【具身综述雷达 · arXiv Surveys】实时检索 cs.RO 标题含 Survey / Review / Roadmap / Tutorial 的最新具身大模型、人形与运控综述。',
  'rss-57': '【触觉传感顶刊 · IEEE Trans. Haptics】IEEE 触觉与力反馈旗舰期刊（ISSN 1939-1412），覆盖高密度视触觉阵列、滑移检测与主从力反馈遥操作。',
  'rss-58': '【软体与柔性手顶刊 · Soft Robotics】软体机器人与仿生柔性灵巧手最高影响因子专刊（ISSN 2169-5172），追踪腱绳人工肌肉与变刚度抓取。',
  'rss-59': '【野外与足式顶刊 · Journal of Field Robotics】四足/双足/轮足极限地形部署与长程自主导航顶刊（ISSN 1556-4967，DARPA 挑战赛主阵地）。',
  'rss-60': '【灵巧手与视触觉专项 · arXiv】定向追踪多指灵巧手（Dexterous/Anthropomorphic Hand）、手内重定位与视触觉传感（GelSight/Visuotactile）最新论文。',
  'rss-61': '【真机数据集与基准雷达 · arXiv】定向追踪 cs.RO 新发布的真实机器人操作轨迹数据集（Dataset）与仿真评测基准（Benchmark/Suite）。',
  'rss-62': '【GPU 评测基准 · ManiSkill3】UCSD 苏昊团队开源的 30,000+ FPS GPU 并行灵巧操作、视触觉与移动操作基准平台版本更新流。',
  'rss-72': '【综述论文谱系 · Embodied AI Paper List】实时追踪 GitHub 高星具身智能与 VLA 论文分类树最新归档提交记录。',
  'rss-100': '【殿堂级研究综述长文 · Lilian Weng】Lilian Weng (Lil\'Log) 深度数学推导与强化学习/Agent 体系综述一手博客。',
  'rss-145': '【Nature 机器学习全学科流】直连 Nature Machine Learning 官方主题 RSS（补充 Nature MI 之外的跨期刊 ML/机器人突破，筛选具身相关内容）。',
};

function inferPlatform(url: string, channel: DigestChannelId, name: string, category?: string): SourcePlatform {
  const lower = url.toLowerCase();
  if (lower.includes('github.com') || lower.includes('api.github.com') || channel === 'ghtrend' || channel === 'stars') return 'GitHub';
  if (
    lower.includes('arxiv') ||
    lower.includes('alphaxiv') ||
    lower.includes('huggingface.co/papers') ||
    lower.includes('dblp') ||
    lower.includes('paperswithcode') ||
    lower.includes('hackerpapers')
  ) {
    return 'arXiv';
  }
  if (category === '顶刊' || category === '综述' || lower.includes('openalex.org')) return 'Official_Site';
  if (lower.includes('wechat2rss') || lower.includes('wechat-scholar') || /微信|公众号/.test(name)) return 'WeChat_MP';
  if (lower.includes('youtube') || lower.includes('bilibili') || (channel === 'rss' && /视频|咖啡馆|玄离/.test(name))) return 'Video_Channel';
  if (lower.includes('skillsmp') || lower.includes('hnrss') || lower.includes('ycombinator') || lower.includes('indiehackers') || lower.includes('eleduck')) return 'Community';
  return 'Official_Site';
}

function inferLayer(url: string, channel: DigestChannelId, category?: string): MatrixLayer {
  const lower = url.toLowerCase();
  if (
    lower.includes('unitreerobotics') ||
    lower.includes('agibottech') ||
    lower.includes('galaxea-ai') ||
    lower.includes('opengalaxea') ||
    lower.includes('therobotreport') ||
    lower.includes('roboticsandautomationnews')
  ) {
    return 'industry_oem';
  }
  if (
    category === '顶刊' ||
    category === '顶会' ||
    category === '综述' ||
    category === '实验室' ||
    category === '灵巧触觉' ||
    category === '数据集' ||
    category === '开源工程' ||
    channel === 'ghtrend' ||
    channel === 'stars' ||
    lower.includes('arxiv') ||
    lower.includes('openalex.org') ||
    lower.includes('huggingface.co/papers') ||
    lower.includes('nature.com') ||
    lower.includes('science.org') ||
    lower.includes('alphaxiv') ||
    lower.includes('paperswithcode') ||
    lower.includes('dblp') ||
    lower.includes('lerobot') ||
    lower.includes('robohub') ||
    lower.includes('hackerpapers')
  ) {
    return 'academic_open';
  }
  if (
    category === '报告' ||
    lower.includes('techcrunch') ||
    lower.includes('mckinsey') ||
    lower.includes('ourworldindata') ||
    lower.includes('crunchbase') ||
    lower.includes('itjuzi')
  ) {
    return 'industry_oem';
  }
  return 'social_geek';
}

function inferDomains(name: string, url: string, channel: DigestChannelId, category?: string): TechDomain[] {
  const text = `${name} ${url} ${category || ''}`.toLowerCase();
  const out: TechDomain[] = [];
  if (/lerobot|vla|openpi|physical-intelligence|opendrivelab|robbyant|lingbot|stanford|corl|rss|nature|cvpr|neurips|iclr|icml|huggingface|survey|综述|ai/.test(text)) {
    out.push('VLA与具身大脑');
  }
  if (/t-ro|ijrr|ra-l|humanoids|icra|iros|annual review|control|rsl|hutter|drake|unitree|运控/.test(text)) {
    out.push('运控与RL');
  }
  if (/robot|robohub|scirobotics|humanoids|haptics|tactile|dexterous|soft\s*robotics|unitree|agibot|灵巧|触觉|机器人|具身|iros|icra/.test(text)) {
    out.push('本体与硬件');
  }
  if (/startup|bizpeel|crunchbase|failory|closed|itjuzi|eleduck|remote|report|therobotreport|techcrunch|mckinsey|报告/.test(text)) {
    out.push('产业与商业化');
  }
  if (/paper|arxiv|alphaxiv|paperswithcode|isaaclab|mujoco|maniskill|genesis|dataset|dblp|fnt/.test(text)) {
    out.push('仿真与数据集');
  }
  if (out.length === 0 || category === '开源工程' || channel === 'ghtrend' || channel === 'stars') {
    out.push('开源工程与工具');
  }
  return Array.from(new Set(out));
}

function inferSignal(channel: DigestChannelId, limited?: boolean, key?: string, category?: string): SignalLevel {
  if (
    category === '顶刊' ||
    category === '顶会' ||
    category === '综述' ||
    category === '实验室' ||
    category === '灵巧触觉' ||
    category === '数据集' ||
    category === '开源工程'
  ) {
    return 'S';
  }
  if (/latent space/i.test(key || '')) {
    return 'S';
  }
  if (limited) return 'B';
  if (
    channel === 'ghtrend' ||
    channel === 'stars' ||
    ['alpha', 'pwc', 'arxiv-ro', 'arxiv-survey', 'e27', 'robohub', 'tc', 'skillssh', 'skillhub'].includes(key || '') ||
    /weeklyrobotics|lerobot|ruanyifeng|hellogithub|具身元点/.test(key || '')
  ) {
    return 'S';
  }
  return 'A';
}

// Named built-ins keep a stable link if a saved custom feed already uses the numeric ID.
export function getRssDirectoryKey(source: Pick<RssFeedSourceConfig, 'id' | 'key' | 'removable'>): string {
  return !source.removable && /^rss-[a-z]/.test(source.key)
    ? source.key.slice(4)
    : String(source.id);
}

export function getRssDirectorySourceId(source: Pick<RssFeedSourceConfig, 'id' | 'key' | 'removable'>): string {
  return `dh-rss-${getRssDirectoryKey(source)}`;
}

const publicRssUrls = new Set(DEFAULT_RSS_SOURCES.filter(source => source.kind === 'url').map(source => source.location));

export function publicRssLocation(source: Pick<RssFeedSourceConfig, 'kind' | 'location'>): string {
  return source.kind === 'url' && publicRssUrls.has(source.location) ? source.location : '';
}

/** Classify RSS errors for public responses without exposing private URLs, hosts, or query tokens. */
export function sanitizePublicRssError(raw: string | null | undefined): string {
  const text = (raw || '').trim();
  if (!text) return '';
  if (/timeout|timed\s*out|ETIMEDOUT|AbortError|超时/i.test(text)) return 'RSS 采集超时';
  if (/\b429\b|rate\s*limit|too\s+many\s+requests|限流/i.test(text)) return 'RSS 上游限流 (HTTP 429)';
  if (/\b5\d\d\b|bad\s+gateway|service\s+unavailable|gateway\s+timeout/i.test(text)) {
    return 'RSS 上游服务异常 (HTTP 5xx)';
  }
  if (/\b40[134]\b|\b4\d\d\b|forbidden|unauthorized|not\s+found/i.test(text)) {
    return 'RSS 上游拒绝或不存在 (HTTP 4xx)';
  }
  if (/CERT_|TLS|SSL|证书/i.test(text)) return 'RSS TLS 证书校验失败';
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|EAI_AGAIN|EHOSTUNREACH|socket|network|DNS|连接/i.test(text)) {
    return 'RSS 网络连接失败';
  }
  if (/XML|parse|解析|格式无效|空源|无条目|empty/i.test(text)) return 'RSS 源内容为空或解析失败';
  return 'RSS 采集失败';
}

/** Custom feed paths, query strings and transport diagnostics can contain subscription credentials. */
export function publicRssSource(source: RssFeedSourceConfig): RssFeedSourceConfig {
  const location = publicRssLocation(source);
  return {
    id: source.id,
    key: source.key,
    kind: source.kind,
    name: !location && source.name === source.location ? '自定义订阅' : source.name,
    location,
    category: source.category,
    enabled: source.enabled,
    limited: source.limited,
    removable: source.removable,
    status: source.status,
    last_checked: source.last_checked,
    last_error: sanitizePublicRssError(source.last_error),
    entry_count: source.entry_count,
  };
}

export function buildDigestHubUnifiedSources(options?: {
  rssSources?: RssFeedSourceConfig[];
  includePrivateRssDetails?: boolean;
}): UnifiedSourceItem[] {
  const rssList = options?.rssSources || DEFAULT_RSS_SOURCES;
  const result: UnifiedSourceItem[] = [];

  for (const s of rssList) {
    if (isRetiredXRssSource(s)) continue;
    const details = options?.includePrivateRssDetails ? s : publicRssSource(s);
    const publicWebUrl = PUBLIC_WEB_URL_BY_FEED[s.key] || details.location;
    const customIntro = ACADEMIC_INTRO_BY_KEY[s.key];
    const acad = inferAcademicTierAndTag(s.name, '', customIntro || '', s.location, s.category);
    const isAcademicStream =
      s.category === '顶刊' ||
      s.category === '顶会' ||
      s.category === '综述' ||
      s.category === '实验室' ||
      s.category === '灵巧触觉' ||
      s.category === '数据集' ||
      s.category === '开源工程';

    result.push({
      source_id: getRssDirectorySourceId(s),
      origin: 'digesthub',
      channel: 'rss',
      sourceKey: String(s.id),
      rssKey: s.key,
      name: details.name,
      layer_type: inferLayer(s.location, 'rss', s.category),
      platform: inferPlatform(s.location, 'rss', s.name, s.category),
      signal_rating: inferSignal('rss', s.limited, s.name, s.category),
      tech_domains: inferDomains(s.name, s.location, 'rss', s.category),
      url: publicWebUrl,
      rss_or_api: s.kind === 'url' && details.location ? details.location : undefined,
      brief_intro:
        customIntro ||
        [`【RSS · ${s.category}】${s.limited ? '受限摘要订阅' : '全文尝试抓取'}`, details.location].filter(Boolean).join(' · '),
      tags: [
        'DigestHub',
        'RSS',
        s.category,
        ...(s.category === '综述' ? ['权威综述'] : []),
        ...(acad.tier === 'frontier_ai'
          ? ['基座与AI一手']
          : s.category === '实验室'
          ? ['标杆实验室']
          : []),
        ...(s.category === '灵巧触觉' ? ['灵巧手与触觉'] : []),
        ...(s.category === '数据集' ? ['真机数据集', '评测基准'] : []),
        ...(s.category === '开源工程' ? ['开源代码与真机'] : []),
        ...(/haptics|soft\s+robotics|灵巧手|触觉/i.test(s.name) ? ['灵巧手与触觉'] : []),
        ...(s.limited ? ['仅摘要'] : []),
      ],
      category: s.category,
      rule: isAcademicStream
        ? '结构化论文/仓库元数据 + 完整摘要 / DOI / PDF / 代码自动解析'
        : s.limited
        ? '受限/摘要源，不拉全文'
        : '完整正文抓取（620字智能摘录）',
      limited: s.limited,
      enabled: s.enabled,
      removable: s.removable,
      healthState: s.status,
      healthLabel: CHANNELS_META.rss.statusWords[s.status] || s.status,
      healthDetail: details.last_error,
      lastCount: s.entry_count,
      academic_tier: acad.tier || (s.category === '开源工程' ? 'open_code' : undefined),
      venue_tag: acad.venueTag,
    });
  }

  for (const s of NEWS_SOURCES) {
    const acad = inferAcademicTierAndTag(s.name, '', s.rule, s.url);
    result.push({
      source_id: `dh-news-${s.id}`,
      origin: 'digesthub',
      channel: 'news',
      sourceKey: s.id,
      name: s.name,
      layer_type: inferLayer(s.url, 'news'),
      platform: inferPlatform(s.url, 'news', s.name),
      signal_rating: inferSignal('news', false, s.id),
      tech_domains: inferDomains(s.name, s.url, 'news'),
      url: s.url,
      rss_or_api: s.url,
      brief_intro: `【${
        s.section === 'report' ? '报告' : s.section === 'video' ? '视频' : s.section === 'podcast' ? '播客' : '科技要闻'
      }】${s.rule}`,
      tags: [
        'DigestHub',
        'NewsBot',
        s.section,
      ],
      category:
        s.section === 'report'
          ? '报告'
          : s.section === 'video'
          ? '视频'
          : s.section === 'podcast'
          ? '播客'
          : '快讯',
      rule: s.rule,
      enabled: true,
      academic_tier: acad.tier,
      venue_tag: acad.venueTag,
    });
  }

  for (const s of GHTREND_SOURCES) {
    result.push({
      source_id: `dh-ghtrend-${s.key}`,
      origin: 'digesthub',
      channel: 'ghtrend',
      sourceKey: s.key,
      name: s.name,
      layer_type: 'academic_open',
      platform: 'GitHub',
      signal_rating: 'S',
      tech_domains: ['开源工程与工具'],
      url: s.url,
      rss_or_api: s.url,
      brief_intro: `【GitHub 具身趋势双榜】${s.rule}`,
      tags: ['DigestHub', 'GhTrendBot', 'GitHub', '具身严滤'],
      category: '双榜',
      rule: s.rule,
      enabled: true,
      academic_tier: 'open_code',
    });
  }

  for (const s of PROJECT_LIBRARY_SOURCES) {
    result.push({
      source_id: `dh-stars-${s.key}`,
      origin: 'digesthub',
      channel: 'stars',
      sourceKey: s.key,
      name: s.name,
      layer_type: 'academic_open',
      platform: 'GitHub',
      signal_rating: 'S',
      tech_domains: ['开源工程与工具'],
      url: s.url,
      rss_or_api: s.key === 'library' ? undefined : 'https://api.github.com/graphql',
      brief_intro: `【开源项目库】${s.rule}`,
      tags: ['DigestHub', '开源项目库'],
      category: '开源项目库',
      rule: s.rule,
      enabled: true,
      academic_tier: 'open_code',
    });
  }

  return result;
}

export function buildAllUnifiedSources(options?: {
  rssSources?: RssFeedSourceConfig[];
  includePrivateRssDetails?: boolean;
}): UnifiedSourceItem[] {
  const digestSources = buildDigestHubUnifiedSources(options);
  const collectedSourceIds = new Set(digestSources.map((source) => source.source_id));
  const seedMapped: UnifiedSourceItem[] = SEED_SOURCES.filter((source) => !collectedSourceIds.has(source.source_id)).map((s) => ({
    ...s,
    origin: 'embodiedfree',
    category:
      s.academic_tier === 'top_journal'
        ? '顶刊'
        : s.academic_tier === 'top_conf'
        ? '顶会'
        : s.academic_tier === 'survey'
        ? '综述'
        : s.academic_tier === 'lab_blog'
        ? '实验室'
        : s.academic_tier === 'tactile_dexterous'
        ? '灵巧触觉'
        : s.academic_tier === 'dataset_benchmark'
        ? '数据集'
        : s.academic_tier === 'frontier_ai'
        ? '基座与AI一手'
        : '具身核心源',
    enabled: true,
  }));
  // DigestHub sources first as explicitly requested, followed by EmbodiedFree core robotics sources
  return [...digestSources, ...seedMapped];
}
