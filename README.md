# EmbodiedFree-Open · 具身智能与机器人高信噪比情报与学习平台

> **Embodied AI & Robotics High-Signal Frontier Intelligence Portal, Curated X Stream & 281-Lecture Curriculum**

[![Live Showcase](https://img.shields.io/badge/Live%20Demo-GitHub%20Pages-007F83?style=for-the-badge&logo=githubpages&logoColor=white)](https://minifox2018.github.io/EmbodiedFree-Open/)
[![Next.js 15](https://img.shields.io/badge/Next.js-15-1C1F26?style=for-the-badge&logo=nextdotjs&logoColor=white)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Curated Lectures](https://img.shields.io/badge/Curriculum-281%20Lectures-FF5A26?style=for-the-badge)](https://minifox2018.github.io/EmbodiedFree-Open/?mode=learning)

### 🚀 在线直接预览（Live Interactive Demo）

无需本地安装，点击下方链接即可在浏览器中直接体验完整交互页面（内置最新具身前沿快照、139 位机器人学者推特归档与全部 281 讲课程讲义，支持站内机器人视频直放、`⌘K` 全局检索、Markdown 导出与浏览器 Pyodide 实验）：

| 模块 | 内容概览 | 直达链接 |
| --- | --- | --- |
| **`01` 具身前沿总控台** | 4 路严格具身过滤频道（33 路顶刊/顶会/数据集 + 机器人要闻 + GitHub 具身榜 + 开源项目库） | https://minifox2018.github.io/EmbodiedFree-Open/ |
| **`01` 融合信源矩阵** | 76 席学术顶刊/顶会/实验室与自动采集源统一视图，支持一键按体裁/平台筛选 | https://minifox2018.github.io/EmbodiedFree-Open/?mode=feed&channel=sources |
| **`02` 推特信息流** | 139 位具身智能学者与核心实验室（1437 条按月归档推文、站内视频播放、串推还原与本地简报） | https://minifox2018.github.io/EmbodiedFree-Open/?mode=twitter |
| **`03` 具身学习手册** | 42 讲具身通关主干（Spine DAG）+ 281 讲全栈讲义、KaTeX 公式与浏览器 Pyodide 实验 | https://minifox2018.github.io/EmbodiedFree-Open/?mode=learning |

> *说明：GitHub Pages 在线展示版为全功能交互快照（学习打卡、已读状态与阅读偏好自动保存在您的浏览器本地）；如需一键开启实时自动采集、自定义信源与云端翻译，按文末「快速开始」克隆后 `npm run dev` 即可。*

---

**EmbodiedFree-Open** 是一套面向具身智能（Embodied AI）与机器人研究/工程实践的本地优先（Local-First）全栈研究工作台，基于 **Next.js 15 + React 19 + TypeScript + Tailwind CSS** 构建。系统聚焦三大核心研究闭环：**01 具身前沿情报雷达**、**02 机器人学术与一线 X 信息流**、**03 具身智能 281 讲体系化学习手册**，内置领域严格过滤引擎（`isEmbodiedMatch`）、零依赖本地原子持久化与浏览器端 Pyodide 交互实验能力。

---

## 核心模块概览

### `01` 具身前沿情报雷达（Frontier Intelligence Radar）
专为具身智能、人形/足式运控、灵巧操作、视触觉传感与物理仿真打造的 **4 路垂直情报总控台** + **统一信源矩阵**：
- **学术与产业订阅（33 路垂直源）**：
  - **顶刊实时流**：*Science Robotics*、*IEEE T-RO*、*IJRR*、*IEEE RA-L*、*Nature Machine Intelligence*（具身严滤）、*IEEE Trans. Haptics*、*Soft Robotics*、*Journal of Field Robotics*
  - **顶会与论文流**：RSS、CoRL、ICRA、IROS、Humanoids、CVPR/NeurIPS/ICLR/ICML 具身论文线索、arXiv `cs.RO`、Hugging Face / Papers with Code / alphaXiv（具身严滤）
  - **权威综述与数据集**：*Annual Review of Control, Robotics & Autonomous Systems*、*FnT Robotics*、arXiv 具身综述流、UCSD ManiSkill3、DROID、Open X-Embodiment、多指灵巧手与视触觉专项流
- **具身新闻快讯（4 路严滤源）**：TechCrunch Robotics、Robohub、Robotics & Automation News、Hacker News 具身精选，采集期与读取期双重执行 `isEmbodiedMatch` 严格领域过滤，彻底剔除泛科技与非具身噪音。
- **GitHub 具身趋势双榜**：实时追踪 Trendshift + GitHub Trending + GitHub Robotics Search 中飙升的具身智能、VLA、MuJoCo、IsaacLab、LeRobot、人形全身控制等热门开源仓库。
- **具身开源项目库**：内置 10 大标杆具身基础栈与开源课程库（`mujoco_menagerie`、`genesis-world`、`IsaacLab`、`openpi`、`lerobot`、`ManiSkill`、`OpenBot`、`robotics-coursework` 等）Release 与默认分支动态跟踪。
- **工程特性**：支持多源每日统一调度、站内阅读器、Chrome/多引擎学术双语对照翻译、Markdown 批量勾选导出与 `Cmd/Ctrl+K` 全局检索。

### `02` 推特信息流（Curated Embodied AI X Stream）
- **139 位高信噪比具身与前沿 AI 学者/实验室**：
  - `具身与机器人`（104 位）：覆盖 Jim Fan、Sergey Levine、Chelsea Finn、Russ Tedrake、Pieter Abbeel、Pulkit Agrawal、Shuran Song、Yuke Zhu、Yunzhu Li、Physical Intelligence、NVIDIA Robotics、Unitree、AGIBOT、Figure、Boston Dynamics、1X、Skild AI、LeRobot、OpenDriveLab、CMU Robotics、ETH RSL、Science Robotics、CoRL / RSS / ICRA / IROS 等核心学者与机构。
  - `前沿AI实验室`（32 位）：Google DeepMind、NVIDIA、World Labs / Fei-Fei Li、MIT CSAIL、BAIR、Meta AI / Yann LeCun、Saining Xie、BAAI、ByteDance Seed、AntLingAGI、Hugging Face 等世界模型与基座研究主力。
  - `学术与开源`（3 位）：PyTorch、IEEE Spectrum、AK (`_akhaliq`)。
- **自然月分片归档**：按月分片存储在 `data/twitter/tweets-YYYY-MM.json`，支持月历回溯、串推（Thread）自动折叠还原、多图/视频灯箱、热点简报生成与批量 Markdown 导出。

### `03` 具身智能学习手册（281-Lecture Embodied AI Curriculum）
- **42 讲具身通关主干道（Spine DAG）+ 281 讲全栈专题库**：
  - 覆盖 **具身核心专卷（Stage 1–6）**、Python / C++ / CS 系统底座、数学与 AI 基础、LLM 原理与工程、Agentic 系统模式 9 大专题。
  - 每篇讲义均为结构化 Markdown，支持 **KaTeX 数学公式渲染**（运动学/动力学/雅可比/MPC/PPO/Diffusion Policy/VLA）、章节正文全文检索与滚动高亮定位。
  - **独立静态讲义页（`/learn/[nodeId]`）** + **浏览器端 Pyodide 交互实验沙盒** + 通关打卡进度持久化。

---

## 技术架构与工程亮点

| 维度 | 实现方案 |
| --- | --- |
| **前端框架** | Next.js 15 (App Router) · React 19 · TypeScript 5.8 · Tailwind CSS |
| **领域严滤引擎** | `src/lib/digest/embodied-match.ts`（正向具身强特征 + 物理上下文 + 多维噪音/跨界拦截规则，采集与展示双门禁） |
| **本地原子持久化** | `writeFileAtomic` 临时文件原子替换 + 进程级文件锁（`data/.locks/`）+ `mtime/ino` 零拷贝缓存 |
| **公式与交互实验** | KaTeX 服务端/客户端公式渲染 + Pyodide 浏览器内 Python 数值/运动学实验验证 |
| **安全与鲁棒性** | 严格外链 SSRF 校验（`net-fetch.ts`）、CSP 安全响应头、同源 CSRF 校验、API 限流与多源回退策略 |

---

## 快速开始（Quick Start）

> 内置精选离线数据快照与全部 281 讲课程讲义，**零环境变量即可本地一键启动**。

```bash
# 1. 安装依赖
npm install

# 2. 开发模式运行（默认监听 http://127.0.0.1:3000）
npm run dev

# 3. 生产构建与启动
npm run build
npm run start
```

### 常用快捷键
- `1` / `2` / `3`：快速切换 `01 前沿情报` / `02 推特信息流` / `03 学习手册`
- `Cmd/Ctrl + K` 或 `/`：打开全局跨模块检索（前沿动态 + 推特归档 + 信源矩阵 + 281 讲正文与公式小节）
- `[` / `]`：在学习手册中切换上一讲 / 下一讲

### 质量校验
```bash
npm run typecheck   # TypeScript 严格类型检查
npm test            # 核心数学与格式化单元测试
npm run build       # Next.js 全量静态与动态路由生产构建
```

---

## 目录结构

```text
├── content/                # 03 学习手册全部 281 讲 Markdown 讲义（按专题分目录）
├── data/
│   ├── frontier/           # 01 具身前沿 4 路持久化数据（rss / news / ghtrend / stars）
│   └── twitter/            # 02 推特信息流 139 位账号元数据与按月分片归档
├── src/
│   ├── app/                # Next.js App Router 页面（/、/learn/[nodeId]）与 14 个 REST API
│   ├── components/         # 01 前沿工作台、02 推特流、03 科技树与讲义阅读器、全局搜索
│   └── lib/
│       ├── digest/         # 4 路采集引擎、学术源解析、严格具身过滤引擎（embodied-match.ts）
│       ├── twitter/        # 推特账号默认目录、采集与分片存储逻辑
│       └── study-progress/ # 学习打卡与实验核验状态同步
└── tests/                  # 单元测试与性质测试工具
```

---

## 致谢与说明

本仓库为 **EmbodiedFree** 的具身智能开源展示版（Open Showcase Edition），专注于具身智能与机器人领域的学术情报聚合、核心研究者动态追踪与体系化课程学习。所有外部文献、推文与开源项目版权归原作者与出版机构所有。
