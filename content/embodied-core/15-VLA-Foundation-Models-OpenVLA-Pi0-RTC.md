# 15 · 跨本体 VLA 基座模型：OpenVLA、π₀ 流匹配动作专家与异步 RTC

> **学习目标**：贯通具身智能从单任务视觉运动模仿（ACT / Diffusion Policy）跃迁至跨本体视觉-语言-动作基座模型（VLA）的架构演进脉络；以认知科学双系统理论统摄三代 VLA 路线——离散 `256-bin` 自回归词元（RT-2 / OpenVLA）、DCT+BPE 频域压缩词元（$\pi_0$-FAST）与“预训练 VLM 前缀 KV Cache 共享 + 300M 连续流匹配动作专家”（Physical Intelligence $\pi_0$ / NVIDIA Isaac-GR00T）；严格证明 Lipman（$\tau: 0 \to 1$）与 OpenPI（$\tau: 1 \to 0$）正反时间轴流匹配约定的数学等价性并掌握积分步长符号铁律；吃透跨本体有效维度掩码 `action_mask`、`1%–99%` 分位数归一化 `norm_stats.json`、单卡 `24 GB` 显存防视觉塔灾难性遗忘 LoRA 微调策略，以及 **Real-Time Chunking（RTC）** 异步推理延迟掩盖与重叠前缀软拼接闭环。

> **前置建议**：建议先完成 [13 · 主从/VR 全身遥操作、运动重定向与 Sim-to-Real 真机安全状态机](./13-Whole-Body-Teleop-and-Sim2Real-Safety.md) 与 [14 · 视觉运动模仿学习：ACT 动作分块、时间集成与 Diffusion Policy](./14-Visuomotor-Imitation-ACT-and-Diffusion.md)，并结合前置赛道的 [09 · Transformer 与 LLM 演进](../ai-foundations/09-Transformer与LLM演进.md)、[21 · 扩散、流匹配与条件生成](../ai-foundations/深度学习专题/21-扩散流匹配与条件生成.md)、[07 · 训练推理优化与 LoRA](../llm-foundations/07-训练推理优化与LoRA.md) 及 [08 · 多模态模型工程](../llm-engineering/08-多模态模型工程.md) 建立多模态大模型底座。

---

## 1. 从单任务“肌肉记忆”到跨本体“具身大脑”——双系统理论与三代 VLA 演进

### 1.1 莫拉维克悖论与卡尼曼双系统理论：为什么单任务模仿撞上了玻璃墙？

在 [14 · 视觉运动模仿学习：ACT 动作分块、时间集成与 Diffusion Policy](./14-Visuomotor-Imitation-ACT-and-Diffusion.md) 中，我们看到仅凭 50 条遥操作演示，机械臂就能熟练完成积木入盒或折叠方巾。然而一旦踏入真实开放家庭或柔性产线，单任务小模型立刻暴露出致命的**语义盲区与本体孤岛效应**：它就像一位蒙着眼将同一首练习曲背了上百遍的肌肉工匠——只要把桌布换成格子纹，或者把口头指令从“把蓝杯放进沥水架”临时改成“把桌角那个印着小猫图案的空马克杯递给穿红衣服的人”，原本丝滑的策略瞬间失明，逼得工程师推倒重录数百条新数据从零再训。

这正是困扰人工智能半个多世纪的**莫拉维克悖论（Moravec's Paradox）**在今日的交汇点：互联网图文预训练出的视觉语言大模型（VLM）拥有百科全书般的开放词汇识别与常识推理能力，能一眼认出“印着小猫的空马克杯”，却像困在玻璃缸里的大脑，“有脑无手”；而高频闭环控制策略擅长毫秒级接触力微调，却不识人间万物，“有手无脑”。

认知心理学家丹尼尔·卡尼曼提出的**人类双系统理论（System 1 & System 2）**早已绘出了完美蓝图：当你听到“帮我扶稳那只快倒的高脚酒杯”时，你的**前额叶与视觉腹侧通路（System 2 慢思考）**理解语言语义并锁定高脚杯质心；而你的**小脑与运动皮层（System 1 快反射）**以极高频率输出连续柔顺的手指轨迹。**跨本体 VLA（Vision-Language-Action）基座模型**正是这一神经架构的工程实现——它在百万条异构机器人轨迹（Open X-Embodiment、DROID、AgiBot World 等）与十亿级互联网图文上联合预训练，首次在同一套权重中打通了**开放世界语义常识**与**高频物理接触本能**。

### 1.2 三代 VLA 核心架构演进：离散分箱、频域词元与流匹配动作专家

把“吐离散文字的 VLM”改造成“控连续电机的 VLA”，横亘在架构师面前的头号难题是模态接口：**Transformer 语言主干天生按自回归方式逐个吐出离散整数 Token，而真实机械臂需要每秒 $50$ 次连续光滑的高精度浮点关节角！** 围绕这一核心矛盾，具身大模型经历了三代标志性演进：

1. **第一代 · 离散 `256-bin` 动作分箱自回归（RT-2 / OpenVLA）**：最彻底的“万物皆词元”极简路线。将每个动作维度的连续行程（按第 $1\% \sim 99\%$ 分位数）切分为 **$256$ 个离散桶（Bins）**，直接覆盖借用 LLM 词表末尾极少出现的 $256$ 个生僻词 Token ID。模型每帧串行自回归解码 $7$ 个动作 Token。
   - **局限**：以 OpenVLA（$7\text{B}$）为例，大模型逐 Token 串行跑 $7$ 次前向传播，把控制率死死卡在 **`3 ~ 5 Hz`（延迟逾 `200 ms`；更大主干的 RT-2 12B/55B 甚至更慢）**；且 $256$ 级台阶量化（以 $2\pi$ 行程、$300\,\text{mm}$ 臂长为例，相邻档位指尖步进约 $7.4\,\text{mm}$，最大半桶舍入误差约 $3.7\,\text{mm}$）在毫米级插拔中会产生明显的阶梯锯齿抖动。
2. **第二代 · 频域压缩词元自回归（$\pi_0$-FAST）**：既然逐时间步离散化又慢又粗糙，不如借鉴 JPEG 信号压缩原理！光滑物理轨迹的能量高度集中在低频分量：先对未来 $H = 50$ 步整块动作序列做**正交离散余弦变换（DCT）**剥离高频冗余，量化后再用字节对编码（BPE）将原本 $50 \times 14 = 700$ 个浮点数压缩为短短 **`20 ~ 30` 个频域 Token** 一次性自回归解码，将自回归 VLA 控制率推升至 `15 ~ 25 Hz`。
3. **第三代主力范式 · 预训练 VLM 前缀共享 + 连续流匹配动作专家（Physical Intelligence $\pi_0$ / NVIDIA Isaac-GR00T）**：彻底实现双系统解耦协同！主干保留 $3\text{B}$ 级预训练 VLM（如 PaliGemma）编码多视角图像与语言指令并锁存各层键值缓存（Prefix KV Cache），侧翼并列挂载一个专司连续控制的轻量级 **300M Flow-Matching Action Expert**。动作专家通过跨层注意力零开销读取视觉语义 KV，经 **`5 ~ 10` 步欧拉常微分方程（ODE）积分**直接并行生成整块 $50\,\text{Hz}$ 连续浮点动作轨迹！

```text
【第一代离散自回归 VLA (以 OpenVLA 7B 为例；RT-2 主干达 12B/55B)：逐词串行吐 256-bin 离散桶，~3-5 Hz】
  图像 + "抓起蓝杯" ──► [OpenVLA 7B VLM] ──► Token_1(Δx) ─► Token_2(Δy) ─► ... ─► Token_7(Grip)
                                             (串行跑 7 次自回归前向! 延迟 >200ms + 毫米级量化台阶锯齿)

【第三代流匹配双专家 VLA (Physical Intelligence π₀ / GR00T)：前缀 KV 复用 + 50 Hz 连续动作块】
  3路相机图像 + 语言指令 ──► [预训练 VLM 语义骨干 (3B)] ──► 仅编码 1 次! 锁存各层视觉语义 Prefix KV Cache
                                                                       │ (分块因果掩码零开销跨层读取)
                                                                       ▼
  当前关节态 q_t + 高斯初噪 x^(τ=1) ──► [连续流匹配专家 (300M)] ──(5~10步 Euler ODE)──► 连续块 A_t (50x14)
```

| 架构代际与代表模型 | VLM 语义主干 | 动作表征与解码机制 | 闭环速率与真机工程边界 |
| :--- | :--- | :--- | :--- |
| **OpenVLA**（第一代离散词元） | Prismatic 7B（DINOv2 + SigLIP + Llama-2） | 每维切 `256` 离散桶复用生僻词表，单步自回归串行吐 $7$ 个 Token | **`~3–5 Hz`（`>200 ms`）**。训练极简（标准交叉熵），适合桌面慢速抓放；难以胜任柔性织物与动态纠偏 |
| **$\pi_0$-FAST**（第二代频域词元） | PaliGemma 3B（SigLIP + Gemma 2B） | 整块轨迹经 **DCT 离散余弦变换 + BPE** 压缩为 `~25` 个频域 Token | **`~15–25 Hz`**。完美兼容纯自回归预训练生态，压缩比超 $85\%$ 且亚毫米保真，多自由度长块解码仍有串行开销 |
| **$\pi_0$ / GR00T**（第三代流匹配专家） | VLM 主干 + 独立 **300M Action Expert** | 前缀锁存图文 KV Cache，后缀经 **条件流匹配 ODE** 积分 $5\sim 10$ 步并行输出连续块 | **`50 Hz` 连续块（单块端到端 `~50–75 ms`）**。零量化误差，胜任叠衣服、穿线束、清理餐桌等高接触双臂灵巧操作 |

### 1.3 第四代演进前沿：动作条件物理世界模型（World Models）与 VLA 的协同边界

前三代 VLA 本质上都是**反应式策略映射 $\pi_\theta(A_t \mid o_t, \ell)$**——看到当前画面 $o_t$ 便直接凭模仿记忆吐出动作块 $A_t$，本身并不会在脑海中预先推演*“如果我现在往左猛拽桌布，上面的高脚杯 0.5 秒后会不会翻倒？”*。当前具身基础模型正加速迈向 **VLA $\times$ 动作条件物理世界模型（Action-Conditioned Physical World Models，代表工作如 NVIDIA Cosmos、UniSim、Dreamer / 潜空间预测器）** 的闭环融合，主要形成三条工程落地范式：

1. **生成式神经仿真器与稀缺失败边界扩增（Generative Neural Simulator）**：以真实或仿真机器人动作序列 $a_{t:t+H}$ 为条件驱动视频/3D 扩散世界模型 $p_\psi(\hat{o}_{t+1:t+H} \mid o_t, a_{t:t+H})$，无需手写复杂衣物/流体有限元参数即可合成逼真的长尾视觉交互画面，用于离线策略安全预筛选（Policy Evaluation）与零真机损耗数据增强；
2. **推理期潜空间前瞻规划（Model-Predictive Latent Rollout）**：不在高耗时的原始像素空间逐帧渲染视频，而是在紧凑视觉语义潜空间 $z_t = E(o_t)$ 中训练轻量级动力学转移模型 $\hat{z}_{t+k} = f_\psi(z_t, A_t^{(m)})$——给定 VLA 动作专家并行采样的 $M$ 条候选动作块 $\{A_t^{(m)}\}_{m=1}^M$，先在潜空间超前推演接触后果并用价值/安全判别器 $V(\hat{z}_{t+H})$ 挑出最优无碰撞分支下发真机（即 System 2 反事实想象 + System 1 流匹配控制）；
3. **联合预测辅助训练目标（Joint Future-Frame & Action Co-Training）**：训练 VLA 时令模型同时预测“未来关键帧视觉表征 $\hat{o}_{t+H}$”与“到达该画面的动作块 $A_t$”，强迫视觉主干摆脱静态背景捷径，真正习得铰链轴向、重心倾覆与接触遮挡等隐式牛顿物理先验。

---

## 2. 条件流匹配（Flow Matching）动作专家与正反时间轴 $\tau$ 等价性证明

### 2.1 为什么“最优传输直线水流”比弯曲扩散路径更快？

相较于第 `14` 章基于方差保持随机微分方程（VP-SDE）的 Diffusion Policy，为什么 $\pi_0$ 与 GR00T 不约而同转向 **最优传输条件流匹配（Optimal Transport Conditional Flow Matching, OT-CFM）**？

在传统 DDPM/DDIM 中，高斯白噪声与干净动作块之间的插值轨迹为 $\sqrt{\bar{\alpha}_k} A_t + \sqrt{1 - \bar{\alpha}_k}\epsilon$，在相空间里走出一条**弯曲圆弧**——步长稍大便会因曲率截断误差偏离流形。而条件流匹配直接在标准高斯噪声端点 $\epsilon \sim \mathcal{N}(0, I)$ 与目标真实动作块端点 $A_t \in \mathbb{R}^{H \times d_a}$ 之间构造**欧氏直线测地插值**！理想粒子沿直线匀速滑行，速度向量场随时间几乎零曲率，因此推理时仅用最简单的一阶 **Euler 积分走 `5 ~ 10` 步** 即可达到极高轨迹精度。

### 2.2 开源复现头号深坑：Lipman（$\tau: 0 \to 1$）vs OpenPI（$\tau: 1 \to 0$）双时间轴辨析

当你阅读开源流匹配 VLA 源码（例如对比 Physical Intelligence 官方仓库 **OpenPI** 与 Lipman 流匹配原论文或部分第三方复现）时，**第一件事必须核查时间标量 $\tau \in [0, 1]$ 的方向定义——两套主流代码库恰好 $180^\circ$ 相反！一旦把训练目标减法顺序与推理步长正负号混搭，机械臂会在 3 步之内朝纯白噪声方向爆表撞上限位！**

```text
【通用流匹配文献约定 (Lipman 等)：τ 从 0 正向走到 1，速度目标 u = A_t - ε】
  τ = 0.0 (纯高斯白噪声 ε)  ══════[ Δτ = +1/N 正步长推进 ]══════►  τ = 1.0 (干净动作块 A_t)

【Physical Intelligence OpenPI (π₀) 官方源码约定：τ 从 1 反向退火到 0，速度目标 u = ε - A_t】
  τ = 1.0 (纯高斯白噪声 ε)  ══════[ δ  = -1/N 负步长递减 ]══════►  τ = 0.0 (干净动作块 A_t)
```

| 对照维度 | 通用流匹配文献约定（Lipman 等） | **OpenPI（$\pi_0$ 官方源码）约定** |
| :--- | :--- | :--- |
| **零一端点物理定义** | $\tau = 0$ 为纯高斯噪声 $\epsilon$；**$\tau = 1$ 为干净动作 $A_t$** | $\tau = 1$ 为纯高斯噪声 $\epsilon$；**$\tau = 0$ 为干净动作 $A_t$** |
| **线性插值带噪状态 $x^\tau$** | $x^\tau = (1 - \tau)\epsilon + \tau A_t$ | $x^\tau = \tau \epsilon + (1 - \tau) A_t$ |
| **监督目标速度场 $u_t$** | $u = \frac{\mathrm{d}x^\tau}{\mathrm{d}\tau} = A_t - \epsilon$（指向干净动作） | **$u = \frac{\mathrm{d}x^\tau}{\mathrm{d}\tau} = \epsilon - A_t$（指向噪声端！）** |
| **推理 Euler 积分步进** | 从 $\tau=0 \to 1$ 取**正步长 $\Delta\tau = +\frac{1}{N}$**：$x \leftarrow x + \Delta\tau\,v_\theta$ | 从 $\tau=1 \to 0$ 取**负步长 $\delta = -\frac{1}{N}$**：$x \leftarrow x + \delta\,v_\theta$ |

**严格数学等价性证明**：将 OpenPI 的负步长 $\delta = -\frac{1}{N}$ 与其理想目标场 $u_{\text{openpi}} = \epsilon - A_t$ 代入单步欧拉更新方程：

$$x_{\text{next}} = x^\tau + \delta \cdot u_{\text{openpi}} = x^\tau + \left(-\frac{1}{N}\right)(\epsilon - A_t) = x^\tau + \left(+\frac{1}{N}\right)(A_t - \epsilon) = x^\tau + \Delta\tau \cdot u_{\text{lipman}}$$

证毕！两套约定在相空间走过完全重合的直线段并精确收敛至同一终点 $A_t$。此外，OpenPI 训练时并非从 $U(0, 1)$ 均匀采样 $\tau$，而是从偏向高噪声端（接近 $\tau=1$）的截断 **$\operatorname{Beta}(1.5, 1.0)$ 分布**采样，迫使网络分配更多容量攻克早期多峰全局选路，大幅压低收敛末期的微小抖动。

### 2.3 分块因果注意力与前缀 KV Cache 复用算力精算

在 $3$ 路 $224 \times 224$ 相机输入下，视觉与文本前缀多达 $800+$ 个 Token，穿过 $3\text{B}$ 参数 VLM 主干占用了超过 $85\%$ 的浮点计算量。但请注意：**在求解同一个动作块的全部 $10$ 步 Euler ODE 循环内，外部相机图像与语言指令是完全静止不变的！**

$\pi_0$ 设计了精巧的**分块因果注意力掩码（Blockwise Causal Attention Mask）**：图文前缀内部双向互看，本体状态与 $H=50$ 个动作后缀 Token 可以单向读取图文前缀，但**图文前缀绝不反向依赖带噪动作后缀**！于是推理第 `0` 步只需编码一次图文前缀并将各层 Key/Value 张量锁存在显存中；后续 `10` 次 ODE 迭代仅让短短 `50` 个动作 Token 在轻巧的 `300M` 动作专家里飞速循环，`10` 步去噪本身仅耗时 **`15 ~ 30 ms`**，从而将整块端到端推理延迟（含多视角视觉与前缀编码）从数百毫秒压进 **`50 ~ 75 ms`** 量级（配合动作分块与 RTC 异步流水线即可稳定驱动 `50 Hz` 闭环）！

```text
  查询 Token \ 被关注 Key-Value       [ 图像+语言前缀 (~800) ]  [ 本体状态 q_t (1) ]  [ 带噪动作块 x^τ (50) ]
  ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  1. 图像+语言前缀 (VLM 3B, 仅跑1次!)          ██ 双向可见 ██             ░░ 屏蔽 ░░             ░░ 屏蔽 ░░
  2. 本体状态 q_t (投影嵌入)                  ██ 读取缓存 ██             ██ 可见 ██             ░░ 屏蔽 ░░
  3. 带噪动作块 x^τ (300M 专家, 跑10步!)      ██ 复用 KV! ██             ██ 复用 KV! ██         ██ 块内双向互看 ██
```

---

## 3. 跨本体有效维度掩码、分位数归一化与单卡 24GB 防遗忘 LoRA 微调

将通用预训练 VLA 微调适配到你实验室或书桌上的专属机械臂（如 6 轴 SO-101、7 轴 Franka 或 14 轴双臂），成败系于三项工程铁律：

1. **跨本体动作零填充与梯度掩码（`action_mask`）**：为兼容不同自由度机器人，VLA 常固定最大动作槽宽（如 `max_action_dim = 32`）。若目标单臂仅有 $6$ 个活跃轴，第 $7 \sim 32$ 维补零填充；**计算流匹配 MSE 损失时必须乘以二值有效掩码 `action_mask` 将填充维梯度彻底清零**，否则超过 $80\%$ 的无效恒零维度会严重稀释有效关节的梯度信号。
2. **`1%–99%` 分位数归一化（Quantile Normalization）完胜均值标准差**：人类遥操作数据偶尔会混入一两帧总线通信尖峰或急停甩臂离群值。传统 Mean-Std 归一化会被 $0.1\%$ 的极端值剧烈拉大分母，把日常 $99\%$ 的精细微操挤压在狭窄的 `[-0.1, +0.1]` 区间内丧失分辨率；采用第 $1\%$ 与第 $99\%$ 分位数线性映射至 `[-1, +1]`（生成新本体专属 `norm_stats.json`），可将核心工作区数值分辨率提升 $3$ 倍以上！
3. **小样本防视觉塔灾难性遗忘与 `24 GB` 显存精算**：面对 $50 \sim 150$ 条单一桌面新任务数据时，**必须冻结预训练 SigLIP/DINOv2 视觉编码器**（或设极微学习率 $\le 10^{-6}$）——一旦高学习率全量放开视觉塔，百步之内就会覆写掉十亿图文习得的开放词汇泛化力，换块桌布立刻致盲！标准消费级显卡配方为：**冻结视觉塔 + VLM 语言主干挂载 BF16 LoRA（`r = 16 ~ 32`）+ 全量放开 300M Action Expert**。

| 模型规模与代表 | 微调范式（开启梯度检查点） | 常驻权重显存 | 梯度 + AdamW 动量状态 | 激活与 KV 峰值 | 显存总预算与推荐硬件档位 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **SmolVLA（450M）** | BF16 冻结视觉塔 + 全训动作专家 | `~0.9 GB` | `~2.5 GB` | `~2.5 GB` | **`~6–8 GB`**（RTX 3060 / 4060 笔记本轻松可训） |
| **OpenVLA（7.5B）** | `4-bit` NF4 QLoRA（`r=32`） | `~4.2 GB` | `~2.2 GB` | `~7.5 GB` | **`~14–16 GB`**（RTX 4080 / 4090 单卡流畅微调） |
| **$\pi_0$ / OpenPI（3.3B）** | **BF16 LoRA + 放开 300M 专家** | `~6.6 GB` | `~4.6 GB` | `~11.0 GB` | **`~22.2 GB`**（单卡 **RTX 4090 24GB** 压线满血可训） |
| **$\pi_0$ / OpenPI（3.3B）** | BF16 全参数微调（Full FT） | `~6.6 GB` | `~46.2 GB`（含 FP32 主副本） | `~14.0 GB` | **`~66+ GB`**（必须上 **A100 80GB / H100** 集群） |

> **工程提示（协同微调 Co-Training 防语义退化）**：若目标任务需要保留极强的开放世界零样本识别能力（例如微调后让机械臂去抓训练时没见过的水果种类），可在微调 DataLoader 中按 **`80%` 自家新本体数据 + `20%` 开源跨本体预训练子集（或图文视觉问答数据）** 混合采样——这相当于在流形空间钉住语义锚点，防止语言条件注意力坍缩为单一桌面过拟合。

---

## 4. 异步实时动作分块（Real-Time Chunking, RTC）：掩盖延迟与软前缀拼接

即便把 VLA 单次推理压到 `55 ms`，在 `50 Hz`（每步 `20 ms`）实时控制环看来，从按下快门拍照到新动作块算完返回，真实物理世界已经向前流逝了 **$d = \lceil 55 / 20 \rceil = 3$ 步（`60 ms`）**！

想象 $4 \times 100$ 米奥运接力赛：若接棒手站在原地死等交棒手停稳塞棒再起跑（**同步阻塞等待**），机械臂每隔半秒就会原地顿挫卡死 `60 ms`；若后台算完新块后在第 `t + 3` 拍生硬切断旧块直接跳上新块（**无引导异步硬切**），一旦推理期间目标杯子微移，新旧轨迹在交接处存在位置与速度断崖，瞬时二阶差分冲击会让机械臂剧烈晃动！

```text
控制节拍 (50Hz, 20ms/步):   t0    t1    t2    t3 (新块算完抵达!)  t4    t5    t6    t7    t8
─────────────────────────────────────────────────────────────────────────────────────────────
[控制线程] 正在消费旧块 A^(k):  ●═════●═════●═════● (前 d=3 步已在物理执行途中，绝不可篡改历史!)
                                │                 │
[推理线程] t0 拍照异步算 A^(k+1):└──(GPU 耗时 55ms)─┴─► 产出新块 A^(k+1):
                                [ 锁定贴合旧块前d步 ] + [ 余弦衰减过渡带 ] + [ 全权切入最新视觉轨迹 ]
                                  w_rtc = 1.0            1.0 ──► 0.0           w_rtc = 0.0
```

**Physical Intelligence 提出的 RTC（Real-Time Action Chunking）构建了严密的“助跑交接区”流水线**：

1. **提前 $d$ 步异步唤醒**：实时控制线程稳步消费旧块 $A^{(k)}$，并在旧块耗尽前提前预留端到端延迟窗口 $d$ 步唤醒后台 GPU 线程，用最新图像并行积分下一块 $A^{(k+1)}$；
2. **流匹配 ODE 内环前缀软修复引导（Soft Inpainting Guidance）**：在后台对 $A^{(k+1)}$ 做每一步欧拉积分时，构造分段余弦软权重向量 $w_{\text{rtc}} \in [0, 1]^H$——前 $d$ 步置 $1.0$ 强行锁死对齐旧块正在执行途中的对应片段，随后 $m$ 步（如 $5$ 步）按余弦曲线平滑衰减至 $0.0$。当第 `t + d` 拍控制线程无缝切上 $A^{(k+1)}[d:]$ 时，交接点位置、速度与加速度连续无痕！

---

## 5. 双阶代码实战：纯 NumPy 在线交互验证与 PyTorch 动作专家实现

### 5.1 纯 Python/NumPy 在线实验：三代词元/流匹配对比、RTC 无缝交接与显存核算

下面这段**零外部重型依赖（仅用标准库与 `numpy`，点击 `▶ 在线运行` 秒出定量结果）**的实验脚本，一次性实证了：① `256-bin` 离散台阶误差（`3.70 mm`）vs $\pi_0$-FAST 频域 88% 压缩重构误差（`0.32 mm`）vs Lipman/OpenPI 双流匹配零偏差等价性；② `60 ms`（$d=3$ 步）异步延迟下，RTC 软前缀引导如何削减 **$76.4\%$** 的交接加速度冲击；③ `1%–99%` 分位数抗毛刺增益与 `24 GB` 显卡 LoRA 边界精算！

```python
import numpy as np


def dct_1d_ortho(seq: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """正交离散余弦变换 (DCT-II) 与基矩阵，演示 pi_0-FAST 如何用极少低频系数高保真压缩动作块。"""
    n = seq.shape[0]
    k = np.arange(n)[:, None]
    i = np.arange(n)[None, :]
    basis = np.cos(np.pi * (2 * i + 1) * k / (2.0 * n))
    basis[0, :] *= np.sqrt(1.0 / n)
    basis[1:, :] *= np.sqrt(2.0 / n)
    return basis @ seq, basis


def rollout_pi0_rtc_numpy(
    target_a: np.ndarray,
    rng_gen: np.random.Generator,
    prev_tail: np.ndarray | None = None,
    delay_d: int = 3,
    transition_m: int = 5,
    n_steps: int = 10,
) -> np.ndarray:
    """纯 NumPy OpenPI (tau: 1 -> 0) 负步长流匹配欧拉积分器 + RTC 异步重叠前缀余弦软引导。"""
    h_len, da = target_a.shape
    eps = rng_gen.normal(0.0, 1.0, size=(h_len, da))
    x = eps.copy()
    dt = -1.0 / n_steps  # OpenPI 铁律：tau 从 1.0 沿负步长向 0.0 反向积分

    w_rtc = np.zeros((h_len, 1), dtype=np.float64)
    if prev_tail is not None and delay_d > 0:
        w_rtc[:delay_d, 0] = 1.0
        m_eff = min(transition_m, h_len - delay_d)
        for j in range(m_eff):
            w_rtc[delay_d + j, 0] = 0.5 * (1.0 + np.cos(np.pi * (j + 1) / (m_eff + 1)))

    tau = 1.0
    for _ in range(n_steps):
        v_new = (x - target_a) / max(tau, 1e-4)  # 指向噪声端的目标向量场 u = eps - A_new
        if prev_tail is not None:
            x_tail_tau = tau * eps + (1.0 - tau) * prev_tail
            v_tail = (x_tail_tau - prev_tail) / max(tau, 1e-4)
            v_guided = w_rtc * v_tail + (1.0 - w_rtc) * v_new
        else:
            v_guided = v_new
        x = x + dt * v_guided
        tau = max(0.0, tau + dt)
    return x


def estimate_vla_vram_gb(
    total_params_b: float, trainable_ratio: float, weight_bits: int = 16, act_gb: float = 5.5
) -> float:
    """核算混合精度 AdamW 微调显存（常驻权重 + BF16梯度与FP32动量/主副本状态 + 激活峰值）。"""
    weights_gb = total_params_b * (weight_bits / 8.0)
    train_states_gb = (total_params_b * trainable_ratio) * 14.0
    return weights_gb + train_states_gb + act_gb


if __name__ == "__main__":
    rng = np.random.default_rng(7)
    H, DA = 50, 2
    t_grid = np.linspace(0.0, 1.0, H)
    target_chunk = np.stack(
        [0.15 * (1.0 - np.cos(np.pi * t_grid)), 0.08 * (1.0 - np.cos(2.0 * np.pi * t_grid))], axis=-1
    )

    # 实验 1：对比 256-bin 离散化阶梯误差、FAST-DCT 频域压缩 (仅留 6/50 系数) 与双流匹配约定等价性
    bin_w = (2.0 * np.pi) / 255.0
    dequant = -np.pi + np.clip(np.round((target_chunk + np.pi) / bin_w), 0, 255) * bin_w
    quant_err_mm = float(np.max(np.abs(dequant - target_chunk)) * 300.0)

    dct_coeff, dct_basis = dct_1d_ortho(target_chunk)
    dct_trunc = dct_coeff.copy()
    dct_trunc[6:, :] = 0.0  # 砍掉 88% 高频冗余，仅用 6 个低频系数重构 50 步平滑轨迹
    dct_err_mm = float(np.max(np.abs(dct_basis.T @ dct_trunc - target_chunk)) * 300.0)

    eps0 = rng.normal(0.0, 1.0, size=(H, DA))
    x_openpi = eps0 + sum((-0.1) * (eps0 - target_chunk) for _ in range(10))
    x_lipman = eps0 + sum((+0.1) * (target_chunk - eps0) for _ in range(10))
    assert np.allclose(x_openpi, target_chunk, atol=1e-12) and np.allclose(x_openpi, x_lipman, atol=1e-12)
    assert quant_err_mm > 3.0 and dct_err_mm < 0.5
    print(f"[实验1] 256-bin指尖误差={quant_err_mm:.2f} mm | FAST-DCT(12%系数)误差={dct_err_mm:.2f} mm | 双流匹配终点差={np.max(np.abs(x_openpi - x_lipman)):.1e}")

    # 实验 2：模拟 60ms (d=3步) 异步推理延迟期目标微移，对比硬切跳变 vs RTC 软引导无缝拼接
    t16 = np.linspace(0.0, 1.0, 16)
    base16 = np.stack([0.15 * (1.0 - np.cos(np.pi * t16)), 0.08 * np.sin(1.5 * np.pi * t16)], axis=-1)
    chunk_old = rollout_pi0_rtc_numpy(base16, rng, prev_tail=None)
    in_flight_tail = np.vstack([chunk_old[5:], np.repeat(chunk_old[-1:], 5, axis=0)])
    shifted_target = base16 + np.array([0.08, -0.05])

    chunk_naive = rollout_pi0_rtc_numpy(shifted_target, rng, prev_tail=None)
    chunk_rtc = rollout_pi0_rtc_numpy(shifted_target, rng, prev_tail=in_flight_tail, delay_d=3, transition_m=5)
    assert np.allclose(chunk_rtc[:3], in_flight_tail[:3], atol=1e-12)

    exec_naive = np.vstack([in_flight_tail[:3], chunk_naive[3:]])
    exec_rtc = np.vstack([in_flight_tail[:3], chunk_rtc[3:]])
    jerk_naive = float(np.max(np.linalg.norm(np.diff(exec_naive, n=2, axis=0), axis=-1)))
    jerk_rtc = float(np.max(np.linalg.norm(np.diff(exec_rtc, n=2, axis=0), axis=-1)))
    print(f"[实验2] d=3步交接峰值加速度冲击: 硬切={jerk_naive:.4f} vs RTC软拼接={jerk_rtc:.4f} (削减 {(1 - jerk_rtc/jerk_naive)*100:.1f}%)")
    for s in range(1, 7):
        tag = "在途锁定" if s < 3 else ("交接瞬间!" if s == 3 else "平滑过渡")
        print(f"  步 s={s} ({tag:5s}) | 硬切轨迹={exec_naive[s, 0]:+.4f} rad | RTC无缝轨迹={exec_rtc[s, 0]:+.4f} rad")
    assert jerk_rtc < jerk_naive * 0.30

    # 实验 3：1%-99% 分位数归一化抗尖峰校验 & 3.3B VLA 微调显存核算
    demo_q = np.concatenate([rng.uniform(-0.6, 0.6, size=998), np.array([12.5, -14.0])])
    q01, q99 = np.quantile(demo_q, [0.01, 0.99])
    res_gain = ((0.6 - (-0.6)) / (q99 - q01)) / ((0.6 - (-0.6)) / (6.0 * np.std(demo_q)))
    vram_lora = estimate_vla_vram_gb(3.3, trainable_ratio=0.10, weight_bits=16, act_gb=11.0)
    vram_full = estimate_vla_vram_gb(3.3, trainable_ratio=1.00, weight_bits=16, act_gb=14.0)
    print(f"[实验3] 分位数归一化有效分辨率提升={res_gain:.1f}x | pi_0显存估算: LoRA={vram_lora:.1f} GB vs 全量={vram_full:.1f} GB")
    assert res_gain > 2.5 and vram_lora < 24.0 and vram_full > 55.0
```

运行输出清晰印证了全部定量推导：

```text
[实验1] 256-bin指尖误差=3.70 mm | FAST-DCT(12%系数)误差=0.32 mm | 双流匹配终点差=0.0e+00
[实验2] d=3步交接峰值加速度冲击: 硬切=0.0771 vs RTC软拼接=0.0182 (削减 76.4%)
  步 s=1 (在途锁定 ) | 硬切轨迹=+0.1036 rad | RTC无缝轨迹=+0.1036 rad
  步 s=2 (在途锁定 ) | 硬切轨迹=+0.1343 rad | RTC无缝轨迹=+0.1343 rad
  步 s=3 (交接瞬间!) | 硬切轨迹=+0.1086 rad | RTC无缝轨迹=+0.1554 rad
  步 s=4 (平滑过渡 ) | 硬切轨迹=+0.1296 rad | RTC无缝轨迹=+0.1600 rad
  步 s=5 (平滑过渡 ) | 硬切轨迹=+0.1550 rad | RTC无缝轨迹=+0.1673 rad
  步 s=6 (平滑过渡 ) | 硬切轨迹=+0.1836 rad | RTC无缝轨迹=+0.1869 rad
[实验3] 分位数归一化有效分辨率提升=3.5x | pi_0显存估算: LoRA=22.2 GB vs 全量=66.8 GB
```

### 5.2 工业级 PyTorch 实现：OpenPI 流匹配动作专家（含 `action_mask`）与 RTC 前缀融合

下方纯 PyTorch 模块完整实现了 OpenPI（$\tau: 1 \to 0$）约定的直线流匹配训练损失（含 $\operatorname{Beta}(1.5, 1.0)$ 噪声时刻采样与跨本体零填充维度梯度屏蔽 `action_mask`），以及支持异步延迟前缀修复的 `euler_rollout_with_rtc_inpainting`：

```python
import torch
import torch.nn as nn


class MinimalFlowActionExpert(nn.Module):
    """连续流匹配 Action Expert：预测向量场 v_theta(x_tau, tau, cond)。"""

    def __init__(self, chunk_size: int, action_dim: int, cond_dim: int):
        super().__init__()
        self.H = chunk_size
        self.da = action_dim
        flat = chunk_size * action_dim
        self.net = nn.Sequential(
            nn.Linear(flat + cond_dim + 1, 128), nn.SiLU(),
            nn.Linear(128, 128), nn.SiLU(),
            nn.Linear(128, flat),
        )

    def forward(self, x_tau: torch.Tensor, tau: torch.Tensor, cond: torch.Tensor) -> torch.Tensor:
        b = x_tau.shape[0]
        inp = torch.cat([x_tau.reshape(b, -1), cond, tau.reshape(b, 1)], dim=-1)
        return self.net(inp).reshape(b, self.H, self.da)


def pi0_flow_matching_loss(
    expert: MinimalFlowActionExpert,
    actions_gt: torch.Tensor,
    cond: torch.Tensor,
    action_mask: torch.Tensor,
) -> torch.Tensor:
    """
    OpenPI (pi_0) 约定：tau=1 为纯噪声 eps，tau=0 为干净动作 A_t。
    线性插值 x^tau = tau * eps + (1 - tau) * A_t；目标场 u = eps - A_t（推理须用负步长 -1/N！）。
    """
    b = actions_gt.shape[0]
    eps = torch.randn_like(actions_gt)
    tau = torch.distributions.Beta(1.5, 1.0).sample((b,)).to(actions_gt.device) * 0.999 + 0.001
    tau_view = tau.view(b, 1, 1)

    x_tau = tau_view * eps + (1.0 - tau_view) * actions_gt
    target_v = eps - actions_gt
    pred_v = expert(x_tau, tau, cond)

    sq_err = (pred_v - target_v) ** 2
    # 关键工程细节：用有效自由度掩码屏蔽跨本体零填充假维度，防止稀释真实关节梯度
    return (sq_err * action_mask.view(1, 1, -1)).sum() / (b * actions_gt.shape[1] * action_mask.sum())


@torch.no_grad()
def euler_rollout_with_rtc_inpainting(
    expert: MinimalFlowActionExpert,
    cond: torch.Tensor,
    prev_tail_chunk: torch.Tensor | None = None,
    delay_steps_d: int = 3,
    n_ode_steps: int = 10,
) -> torch.Tensor:
    """OpenPI 负步长 (1 -> 0) 欧拉积分，内置 RTC 飞行前缀软修复以消除块切换冲击。"""
    b = cond.shape[0]
    H, da = expert.H, expert.da
    x = torch.randn((b, H, da), device=cond.device)
    dt = -1.0 / n_ode_steps

    blend_mask = torch.zeros((1, H, 1), device=cond.device)
    if prev_tail_chunk is not None and delay_steps_d > 0:
        blend_mask[:, :delay_steps_d, :] = 1.0
        if delay_steps_d + 2 <= H:
            blend_mask[:, delay_steps_d : delay_steps_d + 2, :] = torch.tensor(
                [0.6, 0.3], device=cond.device
            ).view(1, 2, 1)

    tau = 1.0
    for _ in range(n_ode_steps):
        v = expert(x, torch.full((b,), tau, device=cond.device), cond)
        x = x + dt * v
        tau = max(0.0, tau + dt)
        if prev_tail_chunk is not None and tau > 0.0:
            known_x_at_tau = tau * torch.randn_like(prev_tail_chunk) * 0.05 + (1.0 - tau) * prev_tail_chunk
            x = blend_mask * known_x_at_tau + (1.0 - blend_mask) * x

    if prev_tail_chunk is not None and delay_steps_d > 0:
        x[:, :delay_steps_d, :] = prev_tail_chunk[:, :delay_steps_d, :]
    return x


if __name__ == "__main__":
    torch.manual_seed(7)
    H, DA_MAX, DA_REAL, COND = 10, 8, 4, 6
    expert = MinimalFlowActionExpert(chunk_size=H, action_dim=DA_MAX, cond_dim=COND)
    opt = torch.optim.AdamW(expert.parameters(), lr=3e-3)
    mask = torch.tensor([1.0, 1.0, 1.0, 1.0, 0.0, 0.0, 0.0, 0.0])  # 仅前 4 轴为真实物理自由度

    t_grid = torch.linspace(0.0, 1.0, H).unsqueeze(-1)
    for _ in range(350):
        c = torch.randn(32, COND)
        a_real = torch.sin(t_grid.unsqueeze(0) * 3.14 + c[:, :1].unsqueeze(1) * 0.5).repeat(1, 1, DA_REAL)
        a_padded = torch.cat([a_real, torch.zeros(32, H, DA_MAX - DA_REAL)], dim=-1)
        loss = pi0_flow_matching_loss(expert, a_padded, c, mask)
        opt.zero_grad()
        loss.backward()
        opt.step()

    c_test = torch.ones(1, COND)
    c_test[:, 0] = 0.2
    gt_test = torch.sin(t_grid.unsqueeze(0) * 3.14 + 0.1).repeat(1, 1, DA_REAL)
    pred_chunk = euler_rollout_with_rtc_inpainting(expert, c_test, n_ode_steps=10)
    mae = torch.mean(torch.abs(pred_chunk[:, :, :DA_REAL] - gt_test)).item()
    assert mae < 0.12

    next_chunk = euler_rollout_with_rtc_inpainting(expert, c_test, prev_tail_chunk=pred_chunk.clone(), delay_steps_d=3)
    assert torch.allclose(next_chunk[:, :3, :], pred_chunk[:, :3, :])
    print(f"OpenPI Flow Matching (MAE={mae:.4f}) & RTC prefix handover checks PASSED!")
```

---

## 6. VLA 跨本体微调排错速查与常见误区

### 6.1 微调与真机推理排错速查表

| 现场症状 | 高概率根因 | 修复手段 |
| :--- | :--- | :--- |
| 微调新机械臂后一上电就猛撞限位，或关节幅值缩水十倍几乎不动 | 漏用新本体数据集重新计算 **`norm_stats.json`（$1\% \sim 99\%$ 分位数）**，沿用了预训练双臂旧统计量；或混淆 `delta_q` 与 `abs_q` | 微调前强制运行统计脚本生成专属分位数表；核对动作头物理语义 |
| 训练桌面准确率 $95\%$，换只新颜色马克杯或换块桌布立刻瞎抓空气 | 小样本微调时全量放开了 SigLIP 视觉编码器高学习率更新，引发预训练开放词汇空间灾难性遗忘 | **冻结视觉塔**，仅训练 LLM LoRA + 投影层 + Action Expert，并对语言指令做同义改写扩增 |
| 流匹配推理输出的轨迹全是巨幅高频白噪声，步数越多越发散 | 训练目标用了 `eps - actions_gt`（指向 $\tau=1$），推理欧拉积分却误写正步长 `+1/N` | 严守符号配对铁律：`target = eps - A` 必配负步长从 $1 \to 0$；`target = A - eps` 必配正步长从 $0 \to 1$ |
| 机械臂每隔 $0.5\,\text{s}$ 周期性停顿“咯噔”一下再前冲 | 控制环同步阻塞等待大模型返回，或普通家用 Wi-Fi 偶发百毫秒重传尖峰击穿异步窗口 | 切换为 **RTC 双线程异步前缀软融合**，推理机与控制机之间直连千兆有线以太网 |

### 6.2 常见认知与工程误区

- **迷信“参数量越大真机操控一定越强”而忽视闭环频率红线**：在接住滚动果蔬或抚平软布等动态接触场景中，能稳定驱动 `50 Hz` 连续动作块的轻量流匹配模型（如单块推理约 `20 ms` 的 `450M` SmolVLA，或单块约 `50–75 ms` 并配合 RTC 异步掩盖延迟的 `3.3B` $\pi_0$），实测成功率远胜单步延迟 `200–300 ms`、仅能跑 `3–5 Hz` 的百亿参数自回归模型——牛顿定律从不等待慢速词元解码。
- **采集数据时全程复制粘贴同一句僵化 Prompt**：若 100 条数据全部写死 `"pick up the block"` 且桌上每次只有一个积木，模型会彻底学会忽略文本分支退化为纯视觉反射；应在桌面同时摆放多色干扰物并用多样自然语言指代目标。

---

## 7. 前后置知识闭环与小结：吹响真机毕业实战的号角

### 7.1 具身连接点：大脑已就位，只待亲手铸造钢铁之躯

- **汇聚多模态大模型与高频控制双脉络**：本章将你在大模型赛道掌握的 KV Cache、LoRA 参数高效微调与最优传输流匹配，同第 `13`、`14` 章的遥操作动作分块无缝熔铸为统一的跨本体 VLA 大脑。
- **迈向全系收官第 `16` 章毕业综合实验**：至此，从李群运动学、动力学建模、硬实时控制、万级并发仿真、强化学习运控到模仿学习与 VLA 基座的理论拼图已全部齐备。但真正的具身工程师绝不能只活在代码窗口里——下一章 [16 · 开源硬件与端到端毕业实战：SO-101 组装标定、采数微调与真机验收](./16-Open-Hardware-SO101-Capstone.md) 将带你拿起扳手与卡尺，从 3D 打印公差补偿、串行总线舵机跨圈防疯转标定、LeRobot 数据质量审计一路走到分阶段威尔逊置信区间盲测验收，完成属于你的具身成人礼！

### 7.2 小结

1. **三代 VLA 演进**：从 `256-bin` 离散自回归（OpenVLA）经 DCT+BPE 频域压缩词元（$\pi_0$-FAST），演进至“预训练 VLM 前缀 KV Cache 锁存 + `300M` 连续流匹配动作专家”（$\pi_0$ / GR00T），兼得开放世界语义泛化与 `50 Hz` 零量化锯齿灵巧控制。
2. **流匹配方向契约**：Lipman（$\tau: 0 \to 1,\ u = A_t - \epsilon,\ +\frac{1}{N}$）与 OpenPI（$\tau: 1 \to 0,\ u = \epsilon - A_t,\ -\frac{1}{N}$）轨迹严格等价，跨库迁移必须死守目标场方向与积分步长符号配对。
3. **微调与异步部署铁律**：新本体适配须用 `action_mask` 屏蔽填充维、重算 `1%–99%` 分位数 `norm_stats.json` 并冻结视觉塔配合 LoRA 微调；上线部署依托 **RTC** 提前 $d$ 步异步唤醒与前缀余弦软引导彻底消灭推理延迟顿挫。

---

## 8. 思考与练习

1. **离散分箱 vs 频域词元 vs 流匹配选型分析**：为什么在“双臂协同将揉皱的衬衫领口拉平对折”任务上，$\pi_0$ 的连续流匹配动作专家显著优于 OpenVLA 的 `256-bin` 自回归词元？而 $\pi_0$-FAST 为何仅靠离散 Token 也能大幅缩小与连续头的差距？
   - **参考答案**：OpenVLA 受限于两重瓶颈：① $7\text{B}$ 主干逐自由度串行解码仅 `3~5 Hz`，跟不上软布滑落形变；② 单步独立 `256` 桶量化在指尖造成毫米级阶梯抖动。$\pi_0$ 借助前缀 KV 复用 + 轻量专家并行积分输出 `50 Hz` 光滑浮点块。而 $\pi_0$-FAST 利用平滑物理轨迹能量高度集中于低频的先验，经正交 DCT 变换仅用极少频域词元即可一次性表征整块 `50` 步连续余弦基组合，既将解码提速约 $5$ 倍，又消除了逐帧独立分箱锯齿。
2. **流匹配正反时间轴与跨本体掩码联立排错**：某工程师把 OpenPI 预训练权重迁移到自研 6 轴单臂（填充至 32 维），训练保留 `target_v = eps - actions_gt` 但未乘 `action_mask`，手写推理循环写成了 `x = x + (1/10) * expert(x, tau, cond)`，且直接套用了官方双臂的 `norm_stats.json`。请逐一指出这三处失误各自的物理后果。
   - **参考答案**：① **步长符号写反**：`eps - actions_gt` 指向 $\tau=1$ 噪声端，配正步长 `+1/10` 会沿背离真实动作的方向放大白噪声导致输出爆表，必须改为 `-1/10` 从 $\tau=1 \to 0$ 积分；② **漏乘 `action_mask`**：后 $26$ 个恒零填充维占总维度的 $81.25\%$，吞噬了绝大部分梯度容量，导致前 $6$ 个真实关节严重欠拟合发软；③ **未重算 `norm_stats.json`**：反归一化尺度与自研臂行程严重错位，极易触发急停或猛撞机械限位。
3. **RTC 异步流水线时序精算**：设底层关节阻抗控制器工作在 `50 Hz`（周期 `20 ms`），边缘 GPU 执行一次 VLA 图像编码 + 10 步流匹配积分的端到端延迟稳定在 `52 ms`（偶发抖动至 `58 ms`），动作块总长 $H = 50$ 步（`1.0 s`）。请问 RTC 的锁定前缀步数 `delay_d` 至少应设为多少？若希望每 `0.3 s` 闭环重规划一次，应在消费到旧块第几步时唤醒后台推理线程？
   - **参考答案**：覆盖峰值延迟 `58 ms` 至少需锁定 $d_{\min} = \lceil 58 / 20 \rceil = 3$ 步（对应 `60 ms`；若在此下限之上多留 1 步抗抖动裕度，则工程上取 `d = 4`，对应 `80 ms`）。若每 `0.3 s`（即每消费 $15$ 步）切换一次新块，则当控制线程执行到旧块第 $15 - d$ 步（取下限 `d = 3` 时为第 `12` 步 / `0.24 s`；留 1 步裕度取 `d = 4` 时为第 `11` 步 / `0.22 s`）就必须提前触发相机拍照唤醒后台推理，使新块恰好在第 $15$ 步到来瞬间算完并以第 `[d]` 帧平滑接管。
4. **单卡 24GB 显存溢出（OOM）急救**：在单张 RTX 4090（`24 GB`）上微调 `3.3B` VLA 时，训练第 1 步 `loss.backward()` 报 CUDA Out-Of-Memory。在不更换显卡且不损伤视觉泛化力的前提下，请按优先级列出三项立竿见影的显存削减措施。
   - **参考答案**：① 确认已冻结视觉塔（`requires_grad_(False)`）且语言主干启用 LoRA（而非误开全参数微调，可立省 `>35 GB` AdamW 优化器状态）；② 开启**梯度检查点（Gradient Checkpointing）**重算中间层激活，并用**梯度累积（Gradient Accumulation）**将单步物理 `batch_size` 从 `8` 降至 `2` 或 `4`（保持等效总批大小不变，可省 `6~8 GB` 激活峰值）；③ 启用 FlashAttention-2 或对冻结 VLM 主干采用 `8-bit` / `4-bit` 权重量化（QLoRA）。
