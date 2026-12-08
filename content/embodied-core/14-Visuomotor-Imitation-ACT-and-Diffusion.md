# 14 · 视觉运动模仿学习：ACT 动作分块、时间集成与 Diffusion Policy

> **学习目标**：理解为什么在柔性织物折叠、线束盲插与非结构化杂乱桌面面前，依赖精确 CAD 模型的经典运动规划会束手无策，而朴素单步行为克隆（Behavior Cloning）又会死于 $O(\epsilon T^2)$ 协变量偏移雪崩与多峰演示均值坍缩撞墙；深度掌握 **ACT（Action Chunking with Transformers）** 的条件变分自编码器（CVAE）风格暗号潜变量 $z$、$L_1$ 锐利轨迹重构与时间集成（Temporal Ensembling）指数叠化平滑机制；吃透 **Diffusion Policy** 如何将多模态动作生成转化为能量景观条件分数场去噪，严格区分随机 DDPM 与真机确定性 DDIM（$\eta=0$）跳步采样方程；掌握腕部/全局多视角相机防遮挡配置规范，并独立运行纯 NumPy 与 PyTorch 端到端验证代码。

> **前置建议**：建议先完成 [02 · 三维空间刚体姿态、SO(3)/SE(3) 李群几何与坐标变换](./02-Spatial-Pose-and-Lie-Groups.md)、[08 · 构型空间运动规划（A* / RRT* / TrajOpt）、碰撞检测与抓取几何](./08-Motion-Planning-RRT-TrajOpt-and-Grasping.md) 与 [13 · 主从/VR 全身遥操作、运动重定向与 Sim-to-Real 真机安全状态机](./13-Whole-Body-Teleop-and-Sim2Real-Safety.md)，并结合前置赛道的 [06 · 概率模型与潜变量方法](../ai-foundations/06-概率模型与潜变量方法.md) 与 [21 · 扩散、流匹配与条件生成](../ai-foundations/深度学习专题/21-扩散流匹配与条件生成.md) 巩固生成模型理论。

---

## 1. 当 CAD 运动规划遇上柔软杂乱世界——单步行为克隆的两大绝症

### 1.1 为什么 RRT* 与 TrajOpt 叠不好一条毛巾？

在 [08 · 构型空间运动规划与抓取几何](./08-Motion-Planning-RRT-TrajOpt-and-Grasping.md) 中，只要给定工件精确的三维三角网格（CAD Mesh）与无歧义的 6D 位姿，RRT* 与轨迹优化（TrajOpt）就能在构型空间里规划出零碰撞刚体路径。然而，一旦把机器人从结构化工装夹具推向真实家庭厨房或电子总装线，传统“先三维重建测位姿 $\to$ 再几何规划 $\to$ 最后跟踪控制”的三段式流水线会立刻撞上三座大山：

1. **无穷维非刚体状态灾难**：一条揉成一团的湿毛巾、一根软塌塌的硅胶数据线或一袋散装果蔬，其构型空间是无穷维连续弹性体，根本无法用 6 个刚体自由度 $(x,y,z,\text{roll},\text{pitch},\text{yaw})$ 描述；
2. **高接触力耦合盲区**：撕开魔术贴、把紧配合电池扣进卡槽或用锅铲翻面煎蛋，成败取决于指尖毫秒级的视觉—本体柔顺协同，任何微小的 CAD 摩擦建模误差都会导致卡死；
3. **透明反光与自遮挡感知崩溃**：面对玻璃水杯、金属反光餐具与凌乱堆叠桌面，深度相机点云千疮百孔。

既然人类双臂无需在脑海里解偏微分方程就能行云流水地系好鞋带，最自然的破局之道就是利用第 `13` 章的主从遥操作设备采集 $50 \sim 100$ 条人类**视觉运动示范（Visuomotor Demonstrations）**，训练端到端策略直接从多视角 RGB 图像与当前关节态映射控制动作。然而，几乎每一位初学者第一次把离线均方误差（MSE）降到 `0.0008` 的朴素神经网络装上真机时，都会目睹惨烈翻车：机械臂要么越走越偏抓向空气，要么悬在目标前像触电一样原地抽搐，甚至直挺挺撞翻桌心障碍物！这一切源于**朴素单步行为克隆（Single-Step Behavior Cloning, BC）**无法克服的两大数学绝症。

### 1.2 绝症一：“透过吸管走独木桥”与协变量偏移（Covariate Shift）

请做一个身体感知思想实验：你要走过一座宽仅 $20\,\text{cm}$ 的独木桥。如果你禁止抬头看远方桥头，而是含着一根细吸管低头只盯住脚尖前方 $2\,\text{cm}$ 的木纹，每迈一小步才孤立决定下一脚往哪踩——只要第一步脚尖偏左了 $0.5^\circ$，下一拍吸管里看到的桥沿木纹就已经偏离了桥中心；从未见过这种边缘木纹的你惊慌微调，反而踩向更陌生的桥外侧，三五步内必坠桥下。

这就是监督学习与闭环序贯控制最核心的矛盾——**协变量偏移（Covariate Shift）**。离线训练时，每一帧输入图像 $o_t$ 都严格取自人类专家完美走过的安全管道 $p_{\text{expert}}(o)$；但真机闭环运行时，下一刻相机拍到什么画面，取决于**策略自己上一刻发出的动作**！

设单步策略 $a_t = \pi_\theta(o_t)$ 在专家分布内的平均单步残差为微小的 $\epsilon$。一旦微小误差把机械臂推离专家轨迹中心线，相机立刻看到训练集中从未出现过的陌生视角（Out-of-Distribution, OOD），诱发更大的预测误差，将机械臂推向更远的荒野。Ross & Bagnell（2010）严格证明，在步长为 $T$ 的任务上，单步行为克隆的累积误差上界呈二次方雪崩爆炸，即 **$O(\epsilon T^2)$**！更糟的是，人类遥操作难免夹杂几百毫秒的呼吸微停顿，单步网络一旦记住“某画面对应零速度”，真机靠近物体时就会陷入永远输出零增量的**怠速死锁陷阱（Idling Trap）**。

```text
【单步行为克隆 BC (k = 1)：每 20ms 孤立盲猜一步，误差按 O(eps * T^2) 二次方雪崩】
人类示教安全管道:  ========================================================> [目标杯柄]
单步 BC 真实轨迹:  o -> o -> o
                              \ (偏出示教流形 1cm，落入未见像素荒野!)
                               o --> o ---> o ----> [彻底抓空 / 原地怠速死锁]

【动作分块 Action Chunking (k = 50)：看一眼图规划整句连贯运动基元，有效决策步缩短 k 倍】
第 t 步预测块 A_t: o====o====o====o====o====o====o====o====> (块内天然保持物理速度/加速度连贯)
第 t+k 步重规划  :                                    o====o====o====o====> [稳稳扣住杯柄]
```

> **配套选读** Glen Berseth 的 Lec 01 用模仿学习实例讲解训练与部署时的状态分布差异。读完用一次偏离示教路径的动作举例，解释下一帧观测为什么会变得陌生，以及误差怎样在闭环中累积。 [Robot Learning · Lec 01 监督学习与模仿学习](https://robotlearningbook.com/lectures/lec01/)

**破局第一剑——动作分块（Action Chunking）**：
神经科学研究表明，人类大脑运动皮层在伸手取杯或弹奏钢琴时，绝非每 $20\,\text{ms}$ 孤立计算一次肌纤维角度，而是以一整段连贯的**运动基元（Motor Primitive / 乐句）**为单位整体编码！与其逐帧盲猜单步动作，不如让策略根据当前观测 $o_t$ 一次性直接预测未来连续 $k$ 步的完整动作序列（典型 $k = 16 \sim 100$，横跨未来 $0.3 \sim 2.0\,\text{s}$）：

$$A_t = [a_t,\ a_{t+1},\ \dots,\ a_{t+k-1}] \in \mathbb{R}^{k \times d_a}$$

动作分块瞬间带来双重质变：① 全程有效独立决策视界从 $T$ 步锐减为 $T/k$ 步，斩断 $O(\epsilon T^2)$ 滚雪球链条；② 整块轨迹联合输出天然蕴含平滑的时间导数结构，跨越人类微停顿死帧不再卡死。

### 1.3 绝症二：“双峰岔路取均值撞墙”与多模态分布坍缩（Multimodal Collapse）

即便引入了动作分块，若直接用确定性神经网络配均方误差损失 $\mathcal{L}_{\text{MSE}} = \mathbb{E}[\|f_\theta(o_t) - A_t\|_2^2]$ 回归动作块，机械臂面对障碍物时依然会精准撞墙！

设桌面正中央立着一只滚烫茶杯，目标是抓取茶杯正后方的汤勺。在 100 条人类遥操作数据中，操作员有 50 次顺手从茶杯**左侧**绕过（归一化横向轨迹 $+0.8$），另 50 次从**右侧**绕过（$-0.8$）。同一初始画面 $o_t$ 下，真实专家条件分布 $p(A_t \mid o_t)$ 是对称**双峰分布**。然而由条件期望最优性定理可知，最小化平方误差的确定性函数唯一全局最优解严格等于条件算术均值：

$$f^*_{\text{MSE}}(o_t) = \arg\min_{\hat{A}} \mathbb{E}_{A_t \sim p(\cdot \mid o_t)}\!\left[\|\hat{A} - A_t\|_2^2\right] = \mathbb{E}[A_t \mid o_t] = 0.5 \times (+0.8) + 0.5 \times (-0.8) = 0.0$$

左绕 $+0.8$ 与右绕 $-0.8$ 一求平均，网络被逼无奈吐出折中点 $0.0$——指挥机械臂**不偏不倚一头撞翻正中央的滚烫茶杯**！为彻底根治多峰坍缩，斯坦福 ALOHA 团队的 **ACT** 与哥伦比亚大学的 **Diffusion Policy** 开辟了两条经典的概率生成路线：

| 对比维度 | 单步行为克隆（Naive BC） | **ACT（Action Chunking Transformer）** | **Diffusion Policy（条件动作扩散）** |
| :--- | :--- | :--- | :--- |
| **动作时间视界** | 单步 $a_t \in \mathbb{R}^{d_a}$（$k=1$） | 整块序列 $A_t \in \mathbb{R}^{k \times d_a}$（常取 $k=50\sim 100$） | 整块序列 $A_t \in \mathbb{R}^{k \times d_a}$（常取 $k=16\sim 32$） |
| **概率生成内核** | 确定性点估计（MSE 回归） | **CVAE 条件变分自编码器**（潜变量风格暗号 $z$） | **条件分数场迭代去噪**（1D U-Net / DiT） |
| **多模态绕障表现** | **坍缩取均值 $0.0$ 必撞墙** | 训练期靠 $z$ 分离分支，推理置 $z=\mathbf{0}$ 锁定主模态 | 随机高斯粒子沿双谷梯度自然分流左/右合法分支 |
| **单次推理耗时** | $\sim 2\,\text{ms}$（但高频抖动发散） | **单次前向 $\sim 5 \sim 10\,\text{ms}$**（极轻量，适配边缘端） | **DDIM 10–16 步约 $20 \sim 50\,\text{ms}$**（表达极端复杂多峰最强） |

---

## 2. ACT 核心机理：CVAE 风格暗号 $z$ 与时间集成（Temporal Ensembling）

### 2.1 交响乐指挥家的“风格暗号 $z$”与 $L_1$ 锐利重构损失

为什么普通回归器会把左绕和右绕搅成一锅粥？因为输入端只有当前静止画面 $o_t$ 与关节角 $q_t$，网络无从知晓“这一条示范人类究竟打算走左还是走右”。**ACT** 引入了条件变分自编码器（CVAE），相当于在训练期请来一位“偷看过未来乐谱的指挥家”：

```text
【训练期 (Training：CVAE Style Encoder 在场解耦多模态分支)】
  真实未来动作块 A_t (k x d_a) + 当前关节角 q_t  (注：故意不输入高维图像，极速收敛！)
                 │
                 ▼
       [CVAE Style Encoder] ──► 高斯参数 (mu_z, log_var_z) ──► KL 散度拉向先验 N(0, I)
                 │ (重参数化采样 z = mu_z + sigma_z * eps)
                 ▼
            风格潜变量 z (32维暗号) ─┐
                                    ▼
  多视角相机特征 + 当前关节角 q_t ──► [Transformer Encoder-Decoder] ──► 预测块 A_hat_t (L1 重构损失)

【真机推理期 (Deployment：拆掉 Style Encoder，零采样噪声单次前向 ~5-10 ms)】
            固定先验中心均值 z = 0 ──┐
                                    ▼
  多视角相机特征 + 当前关节角 q_t ──► [Transformer Encoder-Decoder] ──► 预测块 A_hat_t ──► [时间集成缓冲器]
```

- **训练阶段**：BERT 式 Style Encoder 吃入当前本体关节角 $q_t$ 与**未来真实动作块 $A_t$**（完全不看图像，迫使潜变量只压缩运动轨迹本身的拓扑风格），输出后验分布 $q_\phi(z \mid A_t, q_t)$。左绕样本自动编码进潜空间左半区，右绕样本编码进右半区；下游 Transformer Decoder 拿到视觉特征与明确的风格暗号 $z$ 后，无需折中取平均，精准重构当前单一路径！
- **真机推理阶段**：丢弃 Style Encoder，直接把潜变量恒定置为标准正态先验的众数中心 **$z = \mathbf{0}$**，单次确定性前向即可吐出干净利落的完整动作块 $\hat{A}_t$。

ACT 的总损失函数结合了**逐元素 $L_1$ 轨迹重构损失**与潜空间 KL 散度正则项（典型权重 $\beta = 10$）：

$$\mathcal{L}_{\text{ACT}}(\theta, \phi) = \frac{1}{k}\sum_{i=0}^{k-1} \left\| \hat{a}_{t+i}(o_t, q_t, z) - a_{t+i} \right\|_1 + \beta\, D_{\text{KL}}\!\Big( q_\phi(z \mid A_t, q_t) \;\Big\|\; \mathcal{N}(0, I) \Big)$$

**为什么精细操作首选 $L_1$ 而非 $L_2$（MSE）？** 当夹爪逼近插孔仅剩 $1\,\text{mm}$ 微小偏差 $e$ 时，$L_2$ 的梯度 $2e \to 0$ 迅速疲软，且对偶发离群抖动平方敏感；而 $L_1$ 损失对任意非零误差始终维持 $\operatorname{sign}(e)$ 的恒定单位拉力，促使夹爪闭合与孔位对准干脆果断。

### 2.2 Temporal Ensembling（时间集成）：多声部余音指数叠化

拿到长度 $k$ 的动作块后，如果每 $k$ 步才睁眼看一次图（纯开环执行），中途物体微移便无法纠偏，且块交界处会有生硬折角；如果每步都重算新块却只取第 `0` 帧下发，相邻图像噪声又会引起高频微颤。ACT 设计了 **时间集成（Temporal Ensembling）**——每个控制周期都推理一次新块，并将过去 $k$ 个周期预测出的、**恰好指向当前物理时刻 $t$** 的所有历史动作按指数衰减权重平滑叠化：

```text
物理时间轴  :   t-3      t-2      t-1       t (当前时刻!)   t+1      t+2      t+3
─────────────────────────────────────────────────────────────────────────────────
t-3 预测块  : [ A[0],    A[1],    A[2],  *A[3]* ]            <-- age=3 老预测 (权重 e^-3m)
t-2 预测块  :          [ A[0],    A[1],  *A[2]*,   A[3] ]    <-- age=2 旧预测 (权重 e^-2m)
t-1 预测块  :                   [ A[0],  *A[1]*,   A[2],   A[3] ] <-- age=1 预测 (权重 e^-1m)
t   最新块  :                          [ *A[0]*,   A[1],   A[2],   A[3] ] <-- age=0 新预测 (权重 1)
```

沿当前时刻 $t$ 的竖列加权归一化，即得当前下发给底层关节阻抗环的丝滑指令 $\tilde{a}_t$：

$$\tilde{a}_t = \frac{\sum_{i=0}^{k-1} w_i \, \hat{A}_{t-i}[i]}{\sum_{i=0}^{k-1} w_i}, \qquad w_i = \exp(-m \cdot i)$$

注意数组下标铁律：**$i$ 步前预测出的历史块 $\hat{A}_{t-i}$，必须提取其第 `[i]` 号元素（而非 `[0]`）**！温度系数 $m > 0$（静态装配常用 `0.01 ~ 0.05`，动态抓取常用 `0.15 ~ 0.3`）优雅调节着“抗噪丝滑度”与“动态响应敏捷度”的天平。

---

## 3. Diffusion Policy：条件能量分数场去噪与确定性 DDIM（$\eta=0$）铁律

### 3.1 物理图景：双谷分水岭中的雾中弹珠与条件分数场

面对极端多模态任务（如推 T 形块可从任意接触面切入，存在连续无穷多条合法轨迹），**Diffusion Policy** 不再直接输出动作坐标，而是训练 1D 时序卷积 U-Net 或 Diffusion Transformer 学习动作空间的**条件对数概率梯度分数场（Score Field）$\nabla_A \log p(A \mid o_t)$**。

回到“绕茶杯拿汤勺”的场景：左绕 $+0.8$ 与右绕 $-0.8$ 是两座深邃的低能量山谷，而茶杯盘踞的正中心 $0.0$ 是一道高耸陡峭的分水岭山脊，山脊两侧梯度箭头背道而驰。推理初始时随机撒下一颗高斯白噪声粒子 $A^K \sim \mathcal{N}(0, I)$：哪怕初值仅偏左 $+0.001$，顺着分数场斜率迭代去噪也会稳稳滑入左谷 $+0.8$；偏右则滑入右谷 $-0.8$——**绝无粒子会停留在排斥山脊 $0.0$ 上撞翻茶杯！**

```text
     条件能量景观 E(A | o_t) = -log p(A | o_t)  (俯视视角：左侧 +0.8，右侧 -0.8)
                         ╭─╮  <-- 障碍物分水岭山脊 (A = 0.0，两侧梯度背道排斥)
       初噪偏左 ● ──┐   ╱   ╲   ┌── ○ 初噪偏右
       (A > 0)      ▼  ╱     ╲  ▼      (A < 0)
                 ╲    ╱       ╲    ╱
                  ╰──╯         ╰──╯
                 +0.8          -0.8
              (左绕山谷底)    (右绕山谷底)
     条件分数场箭头:  ───►◄───     ───►◄───
```

### 3.2 真机生死线：严格区分训练随机 DDPM 与部署确定性 DDIM（$\eta=0$）

设前向扩散单步保留率 $\alpha_k = 1 - \beta_k$，累积乘积 $\bar{\alpha}_k = \prod_{s=1}^k \alpha_s$，去噪网络 $\epsilon_\theta(A_k, k, o_t)$ 预测混入的高斯噪声。先由当前带噪轨迹反推干净动作块估计值 $\hat{A}_0 = \big(A_k - \sqrt{1 - \bar{\alpha}_k}\epsilon_\theta(A_k, k, o_t)\big) / \sqrt{\bar{\alpha}_k}$，在落地控制环时必须分清两套逆向采样方程：

1. **随机 DDPM 逆向步（$k \to k-1$，禁止直接跳步上真机）**：每步末尾强制兑入新随机噪声 $+\sigma_k z$（$z \sim \mathcal{N}(0, I)$），必须一步不落跑满 $50 \sim 100$ 步（耗时 $> 180\,\text{ms}$）才能退火磨平噪声：

$$A_{k-1} = \frac{1}{\sqrt{\alpha_k}}\!\left(A_k - \frac{1 - \alpha_k}{\sqrt{1 - \bar{\alpha}_k}}\epsilon_\theta(A_k, k, o_t)\right) + \sigma_k z$$

2. **确定性 DDIM（$\eta = 0$）概率流 ODE 跳步采样（$t_k \to t_{k-1}$，真机标准）**：将随机扩散等价映射为确定性常微分方程，在 $100$ 步训练网格上仅抽取 **`10 ~ 16` 个子步**（压至 $20 \sim 45\,\text{ms}$），且令随机系数 $\eta = 0$ **彻底砍掉末尾高斯噪声注入项**：

$$A_{t_{k-1}} = \sqrt{\bar{\alpha}_{t_{k-1}}}\,\hat{A}_0 + \sqrt{1 - \bar{\alpha}_{t_{k-1}}}\,\epsilon_\theta(A_{t_k}, t_k, o_t)$$

> **真机排雷**：若工程师为了提速做 10 倍跨步抽取，却照抄了 DDPM 保留 $+\sigma_k z$ 随机噪声项，最后两三步根本来不及吸收新注入的噪声，真机夹爪会在桌面上像重度震颤一样疯狂抖动！此外，由于每次独立重抽初噪可能随机落入左绕或右绕分支，**切勿对独立采样的多峰 Diffusion 块无脑套用全步长 `TemporalEnsembler`**，而应采用**滚动视界执行（Receding Horizon，如预测 $16$ 步、连续执行前 $8$ 步再重规划）**。

---

## 4. 视觉运动感知配置规范：多视角防遮挡手眼与动作表征

在真实机器人工作台上，再精妙的生成算法也救不活“失明的眼睛”。工业级模仿学习必须遵守三项感知—动作接口准则：

1. **全局第三人称相机 + 腕部近距手眼相机（Wrist Eye-in-Hand）双视角互补**：若只装一颗桌边固定相机（Overhead/Front），当机械臂俯身去插拔深槽线束或抓杯柄时，前臂连杆会刚好把指尖与目标严严实实挡在阴影里！在夹爪上方固定一颗随手运动的广角**腕部相机**，既消除了接触瞬间的自遮挡，又赋予策略对桌面高度变化的局部相对视觉不变性。
2. **空间软注意力与防背景过拟合增广**：仅靠 50 条同桌面演示极易让视觉骨干死记硬背“桌布木纹某像素变暗就合夹爪”。训练端必须开启 `RandomCrop`（随机裁剪 $90\% \sim 95\%$ 视野逼迫网络建立微小平移鲁棒性）与适度 `ColorJitter`，或采用预训练 ResNet / DINOv2 / SigLIP 提取二维关键点期望坐标（Spatial Softmax）。
3. **动作空间选型与归一化铁律**：单/双臂固定机位操作优先预测**绝对目标关节角 `q_des`**（无积分累积漂移）；跨机械臂迁移或移动底座操作则预测笛卡尔末端增量，并务必使用 [02 · 三维空间刚体姿态与李群几何](./02-Spatial-Pose-and-Lie-Groups.md) 中的 **6D 连续旋转矩阵前两列表示**替代间断欧拉角。训练 Diffusion Policy 前**必须将所有动作维度线性归一化至 `[-1, +1]`**，否则高斯标准正态初噪与动作量纲失配会导致去噪彻底失效！

| 相机机位角色 | 典型安装位置与镜头选型 | 核心感知职责 | 缺失该视角的典型盲区后果 |
| :--- | :--- | :--- | :--- |
| **全局俯视/前视相机（Overhead / Front）** | 龙门架顶部或桌面前方刚性支架，$70^\circ\sim 90^\circ$ 无畸变定焦，$30/50\,\text{Hz}$ | 提供全桌面空间拓扑、目标物体初始粗定位与障碍物全局分布 | 仅靠腕部相机在起始抬头姿态可能看不到桌角远端目标，导致盲目乱搜 |
| **单/双腕部手眼相机（Wrist Eye-in-Hand）** | 紧贴夹爪法兰上方倾斜 $30^\circ\sim 45^\circ$ 对准指尖中心，近距广角大景深镜头 | 消除前臂俯身时的自身遮挡，放大毫米级孔位边缘对齐特征，具备局部平移不变性 | 夹爪贴近桌面最后 $3\,\text{cm}$ 被自身阴影挡死，插拔、捏薄片成功率腰斩 |

---

## 5. 双阶代码实战：纯 NumPy 在线交互验证与 PyTorch 端到端实现

### 5.1 纯 Python/NumPy 在线实验：复合误差抑制、时间集成抑振与双峰分数场绕障

下面这段**零外部重型依赖（仅用标准库与 `numpy`，点击 `▶ 在线运行` 秒级执行）**的脚本，定量展示了三大核心现象：① 单步 BC 的二次方漂移（`62.70 cm`）如何被动作分块（`2.51 cm`）压低 25 倍；② `NumpyTemporalEnsembler` 如何将逐帧加速度毛刺削减近 $80\%$；③ 面对正前方障碍物，确定性 MSE 如何 $100\%$ 撞墙，而退火条件分数场如何引导 200 颗高斯粒子实现 **$0.0\%$ 零碰撞双峰分流**！

```python
import numpy as np


def simulate_rollout_drift(
    horizon_steps: int = 100, k_chunk: int = 1, eps_rad: float = 0.004, dt: float = 0.02
) -> float:
    """模拟 50Hz 控制下协变量偏移导致的横向轨迹累积误差（单位：m）。"""
    pos_err_m = 0.0
    heading_err_rad = 0.0
    vel_mps = 0.5
    for t in range(horizon_steps):
        if t % k_chunk == 0:
            # 偏离专家中心线越远（落入未见视觉区域 OOD），诱发的附加角度误差越大
            ood_penalty = 0.15 * abs(pos_err_m)
            heading_err_rad += eps_rad + ood_penalty
        pos_err_m += vel_mps * heading_err_rad * dt
    return pos_err_m


class NumpyTemporalEnsembler:
    """纯 NumPy 时间集成缓冲器：按 w_i = exp(-m * i) 融合所有覆盖当前时刻 t 的历史预测块。"""

    def __init__(self, chunk_size: int, action_dim: int, decay_m: float = 0.15):
        self.k = chunk_size
        self.d = action_dim
        self.m = decay_m
        self.history: list[np.ndarray] = []

    def step(self, new_chunk: np.ndarray) -> np.ndarray:
        assert new_chunk.shape == (self.k, self.d)
        self.history.append(new_chunk.copy())
        if len(self.history) > self.k:
            self.history.pop(0)

        n_hist = len(self.history)
        ages = np.arange(n_hist, dtype=np.float64)
        weights = np.exp(-self.m * ages)
        # 核心下标对齐：age=i 步前预测出的动作块，其第 [i] 帧恰好对应当前物理时刻 t！
        aligned = np.stack([self.history[n_hist - 1 - i][i] for i in range(n_hist)], axis=0)
        return (weights[:, None] * aligned).sum(axis=0) / weights.sum()


def bimodal_score_field(y: np.ndarray, sigma: float) -> np.ndarray:
    """双峰绕障分布 0.5*N(-0.8, sigma^2) + 0.5*N(+0.8, sigma^2) 的精确对数概率梯度分数场（左绕 +0.8，右绕 -0.8）。"""
    var = sigma ** 2
    log_p_right = -0.5 * ((y + 0.80) ** 2) / var
    log_p_left = -0.5 * ((y - 0.80) ** 2) / var
    m = np.maximum(log_p_right, log_p_left)
    w_r, w_l = np.exp(log_p_right - m), np.exp(log_p_left - m)
    post_l = w_l / (w_r + w_l)
    return ((1.0 - post_l) * (-0.80 - y) + post_l * (+0.80 - y)) / var


if __name__ == "__main__":
    rng = np.random.default_rng(42)

    # 实验 1：对比单步 BC (k=1) 与动作分块 (k=10) 在 100 步 (2.0s) 内的横向漂移
    drift_bc1 = simulate_rollout_drift(horizon_steps=100, k_chunk=1)
    drift_chunk10 = simulate_rollout_drift(horizon_steps=100, k_chunk=10)
    print(f"[实验1] 100步横向累积漂移: 单步BC(k=1)={drift_bc1*100:.2f} cm vs 动作分块(k=10)={drift_chunk10*100:.2f} cm")
    assert drift_bc1 > 10.0 * drift_chunk10

    # 实验 2：时间集成逐帧指数平滑抑制块间切换抖动
    ensembler = NumpyTemporalEnsembler(chunk_size=6, action_dim=1, decay_m=0.15)
    gt_list, raw_step0_list, ens_list = [], [], []
    for t in range(24):
        ideal_chunk = np.sin(np.arange(t, t + 6) * 0.2)[:, None]
        noisy_chunk = ideal_chunk + rng.normal(0.0, 0.16, size=(1, 1))
        gt_list.append(float(ideal_chunk[0, 0]))
        raw_step0_list.append(float(noisy_chunk[0, 0]))
        ens_list.append(float(ensembler.step(noisy_chunk)[0]))

    raw_jerk = float(np.sqrt(np.mean(np.diff(raw_step0_list, n=2) ** 2)))
    ens_jerk = float(np.sqrt(np.mean(np.diff(ens_list, n=2) ** 2)))
    print(f"[实验2] 加速度毛刺(RMS二阶差分): 仅取首帧={raw_jerk:.4f} vs 时间集成={ens_jerk:.4f}")
    for t in range(6):
        col_raw = int(np.clip(round((raw_step0_list[t] + 0.3) / 1.5 * 24), 0, 24))
        col_ens = int(np.clip(round((ens_list[t] + 0.3) / 1.5 * 24), 0, 24))
        canvas = ["·"] * 25
        canvas[col_raw] = "x"
        canvas[col_ens] = "●"
        print(f"  t={t:02d} | 理想={gt_list[t]:+6.3f} | 首帧x={raw_step0_list[t]:+6.3f} | 集成●={ens_list[t]:+6.3f} | [{''.join(canvas)}]")
    assert ens_jerk < raw_jerk * 0.50

    # 实验 3：正前方障碍物 [-0.25, +0.25]，对比 MSE 均值坍缩 vs 扩散分数场退火去噪
    mse_pred = float(np.mean([-0.80, +0.80]))
    particles = rng.normal(0.0, 1.0, size=200)
    for s in np.geomspace(1.2, 0.08, 12):
        particles = particles + 0.35 * (s ** 2) * bimodal_score_field(particles, sigma=float(s))

    mse_crash = abs(mse_pred) < 0.25
    diff_crash_rate = float(np.mean(np.abs(particles) < 0.25))
    left_pct = float(np.mean(particles > 0.65)) * 100.0
    right_pct = float(np.mean(particles < -0.65)) * 100.0
    print(f"[实验3] MSE输出={mse_pred:+.2f}(撞障={mse_crash}) | 扩散去噪撞障率={diff_crash_rate*100:.1f}% (左={left_pct:.1f}%, 右={right_pct:.1f}%)")
    assert mse_crash and diff_crash_rate == 0.0
```

运行输出清晰印证了本章三大核心定理：

```text
[实验1] 100步横向累积漂移: 单步BC(k=1)=62.70 cm vs 动作分块(k=10)=2.51 cm
[实验2] 加速度毛刺(RMS二阶差分): 仅取首帧=0.3499 vs 时间集成=0.0734
  t=00 | 理想=+0.000 | 首帧x=+0.049 | 集成●=+0.049 | [······●··················]
  t=01 | 理想=+0.199 | 首帧x=+0.032 | 集成●=+0.132 | [·····x·●·················]
  t=02 | 理想=+0.389 | 首帧x=+0.509 | 集成●=+0.394 | [···········●·x···········]
  t=03 | 理想=+0.565 | 首帧x=+0.715 | 集成●=+0.615 | [···············●x········]
  t=04 | 理想=+0.717 | 首帧x=+0.405 | 集成●=+0.672 | [···········x····●········]
  t=05 | 理想=+0.841 | 首帧x=+0.633 | 集成●=+0.758 | [···············x·●·······]
[实验3] MSE输出=+0.00(撞障=True) | 扩散去噪撞障率=0.0% (左=47.5%, 右=52.5%)
```

### 5.2 工业级 PyTorch 实现：`TemporalEnsembler` 与 1D 条件 DDIM（$\eta=0$）多峰训练采样

下方纯 PyTorch 代码完整实现了张量级 `TemporalEnsembler` 队列以及支持确定性 10 步跳采的 `ddim_sample_eta0`，并在合成双峰绕障数据集上实证其绝不坍缩回零均值：

```python
import math
import torch
import torch.nn as nn


class TemporalEnsembler:
    """时间集成缓冲器：按 w_i = exp(-m * i) 融合涵盖当前时刻 t 的全部未过期历史预测块。"""

    def __init__(self, chunk_size: int, action_dim: int, decay_m: float = 0.05):
        self.k = chunk_size
        self.d = action_dim
        self.m = decay_m
        self.history_chunks: list[torch.Tensor] = []

    def step(self, new_chunk: torch.Tensor) -> torch.Tensor:
        assert new_chunk.shape == (self.k, self.d)
        self.history_chunks.append(new_chunk.detach().clone())
        if len(self.history_chunks) > self.k:
            self.history_chunks.pop(0)

        num = torch.zeros(self.d, dtype=new_chunk.dtype, device=new_chunk.device)
        den = 0.0
        n_hist = len(self.history_chunks)
        for age in range(n_hist):
            chunk = self.history_chunks[n_hist - 1 - age]
            w = math.exp(-self.m * age)
            num += w * chunk[age]  # 严守下标契约：age 步前预测块取第 [age] 帧！
            den += w
        return num / den


class TinyCondDenoiser(nn.Module):
    """条件噪声预测网络 eps_theta(A_k, k, obs)，用于演示 DDPM 训练与 DDIM (eta=0) 确定性推理。"""

    def __init__(self, chunk_size: int, action_dim: int, obs_dim: int):
        super().__init__()
        flat_a = chunk_size * action_dim
        self.k = chunk_size
        self.d = action_dim
        self.net = nn.Sequential(
            nn.Linear(flat_a + obs_dim + 1, 128), nn.SiLU(),
            nn.Linear(128, 128), nn.SiLU(),
            nn.Linear(128, flat_a),
        )

    def forward(self, a_noisy: torch.Tensor, t_norm: torch.Tensor, obs: torch.Tensor) -> torch.Tensor:
        b = a_noisy.shape[0]
        x = torch.cat([a_noisy.reshape(b, -1), obs, t_norm.reshape(b, 1)], dim=-1)
        return self.net(x).reshape(b, self.k, self.d)


@torch.no_grad()
def ddim_sample_eta0(
    model: TinyCondDenoiser,
    obs: torch.Tensor,
    alphas_cumprod: torch.Tensor,
    chunk_size: int,
    action_dim: int,
    infer_steps: int = 10,
) -> torch.Tensor:
    """确定性 DDIM (eta=0) 跨步采样：仅需 10 步且彻底移除末尾随机高斯噪声注入。"""
    b = obs.shape[0]
    t_train = len(alphas_cumprod)
    step_indices = torch.linspace(t_train - 1, 0, infer_steps, dtype=torch.long)

    a_t = torch.randn((b, chunk_size, action_dim), device=obs.device)
    for idx, t in enumerate(step_indices):
        t_int = int(t.item())
        t_next = int(step_indices[idx + 1].item()) if idx + 1 < len(step_indices) else -1

        ab_t = alphas_cumprod[t_int]
        ab_prev = alphas_cumprod[t_next] if t_next >= 0 else torch.tensor(1.0, device=obs.device)

        t_norm = torch.full((b,), float(t_int) / t_train, device=obs.device)
        eps_pred = model(a_t, t_norm, obs)

        a0_hat = torch.clamp((a_t - torch.sqrt(1.0 - ab_t) * eps_pred) / torch.sqrt(ab_t), -1.5, 1.5)
        a_t = torch.sqrt(ab_prev) * a0_hat + torch.sqrt(1.0 - ab_prev) * eps_pred
    return a_t


if __name__ == "__main__":
    torch.manual_seed(42)
    ens = TemporalEnsembler(chunk_size=4, action_dim=2, decay_m=0.1)
    out0 = ens.step(torch.ones(4, 2))
    out1 = ens.step(torch.full((4, 2), 2.0))
    w0, w1 = 1.0, math.exp(-0.1)
    assert torch.allclose(out0, torch.ones(2)) and torch.allclose(out1, torch.full((2,), (2.0 * w0 + 1.0 * w1) / (w0 + w1)))

    t_max = 50
    alphas_bar = torch.cumprod(1.0 - torch.linspace(1e-4, 0.08, t_max), dim=0)
    denoiser = TinyCondDenoiser(chunk_size=8, action_dim=1, obs_dim=2)
    opt = torch.optim.AdamW(denoiser.parameters(), lr=3e-3)

    for _ in range(400):
        obs_b = torch.zeros(64, 2)
        sign_b = torch.randint(0, 2, (64, 1, 1)).float() * 2.0 - 1.0
        a0_b = sign_b * 0.8 + 0.02 * torch.randn(64, 8, 1)
        t_idx = torch.randint(0, t_max, (64,))
        ab = alphas_bar[t_idx].view(64, 1, 1)
        eps = torch.randn_like(a0_b)
        eps_hat = denoiser(torch.sqrt(ab) * a0_b + torch.sqrt(1.0 - ab) * eps, t_idx.float() / t_max, obs_b)
        loss = torch.mean((eps_hat - eps) ** 2)
        opt.zero_grad()
        loss.backward()
        opt.step()

    traj = ddim_sample_eta0(denoiser, torch.zeros(64, 2), alphas_bar, chunk_size=8, action_dim=1, infer_steps=10)
    non_collapsed = (torch.abs(traj.mean(dim=1).squeeze(-1)) > 0.45).float().mean().item()
    assert non_collapsed > 0.75
    print(f"TemporalEnsembler & DDIM-10 non-collapsed rate ({non_collapsed*100:.1f}%) PASSED!")
```

---

## 6. 模仿学习真机排错清单与常见误区

### 6.1 现场故障诊断速查表

| 真机异常现象 | 高概率根因 | 工程修复措施 |
| :--- | :--- | :--- |
| 夹爪靠近目标物前 $2\,\text{cm}$ 突然停滞不前或反复原地微颤 | 数据集首尾及中途混入大量人类犹豫静止死帧（Idling Frames），或缺失腕部特写相机导致指尖自遮挡 | 用角速度阈值清洗静态废帧；加装随动腕部广角相机；ACT 适度调小 `decay_m` 稳定轨迹 |
| 真机复现动作像 3 倍快进猛冲，或慢如树懒 | 遥操录制帧率（如 $30\,\text{Hz}$）与部署控制循环频率（如 $100\,\text{Hz}$ 或 $10\,\text{Hz}$）失锁 | 用高精度单调时钟定时器严格锁死采集帧率与推理消费节拍 $1:1$ 同频 |
| 下午阳光照进实验室或换张桌布后策略彻底失明抓空 | 小样本在固定背景上过拟合了无关阴影纹理，或相机开启了自动曝光/自动白平衡漂移 | 硬件锁死相机手动曝光与白平衡；训练加 `RandomCrop` + `ColorJitter` 并使用预训练视觉塔 |
| Diffusion 推理夹爪全程高频帕金森式发抖 | 跳步加速采样时误保留了 DDPM 的 $+\sigma_k z$ 随机噪声项，或漏做动作 `[-1, 1]` 归一化/反归一化 | 切换为严格 `DDIM(eta=0)` 确定性公式；核对训练与部署的 `norm_stats` 完全一致 |

### 6.2 常见认知与工程误区

- **迷信“离线验证集 MSE Loss 越低 = 真机抓取成功率越高”**：在 50 条窄分布轨迹上死记硬背的过拟合模型可以把离线 Loss 刷到 `1e-5`，但物体偏离 $2\,\text{cm}$ 即 $0\%$ 成功；唯一金标准是**多点位闭环真机/仿真盲测成功率**。
- **在时间集成中把 `chunk[age]` 误写成 `chunk[0]`**：这相当于把过去几十拍预测的“历史起点”强行拖到现在求平均，人为制造上百毫秒相位滞后，抓移动物体时永远抓在物体屁股后面！

---

## 7. 前后置知识闭环与小结

### 7.1 具身连接点：从单任务灵巧工匠迈向通用具身基座

- **承接遥操作与硬实时底座**：本章策略吃入的高同步双视角图像—关节流直接产自 [13 · 主从/VR 全身遥操作与 Sim-to-Real 安全状态机](./13-Whole-Body-Teleop-and-Sim2Real-Safety.md)，其输出的离散动作块则交由 [09 · ROS 2 DDS 与 C++20 硬实时控制架构](./09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 的高频关节伺服平滑插值执行。
- **通往跨本体 VLA 基座与开源硬件毕业实战**：ACT 与 Diffusion Policy 虽能凭 50 条演示精通单一桌面技能，却听不懂开放世界的新自然语言指令，也无法直接共享百万条异构机械臂经验。下一章 [15 · 跨本体 VLA 基座模型：OpenVLA、π₀ 流匹配动作专家与异步 RTC](./15-VLA-Foundation-Models-OpenVLA-Pi0-RTC.md) 将引入预训练视觉语言大模型与流匹配动作专家打破这层语义天花板；而在收官章 [16 · 开源硬件与端到端毕业实战：SO-101 组装标定、采数微调与真机验收](./16-Open-Hardware-SO101-Capstone.md) 中，你将亲手在真实机械臂上走完采数、训练与盲测验收全闭环！

### 7.2 小结

1. **动作分块破除复合误差**：预测未来 $k$ 步动作块 $A_t \in \mathbb{R}^{k \times d_a}$ 将独立决策次数压缩 $k$ 倍，遏制 $O(\epsilon T^2)$ 协变量偏移并跨越人类微停顿死区。
2. **双路线根治多峰坍缩**：ACT 借训练期 CVAE 潜变量 $z$ 解耦多分支示范并配 $L_1$ 锐利损失，推理置 $z=\mathbf{0}$ 配合时间集成实现毫秒级丝滑控制；Diffusion Policy 借条件分数场沿多谷能量景观迭代去噪，部署严守确定性 **DDIM（$\eta=0$）**。
3. **感知与数据纪律**：全局 + 腕部双相机消除接触自遮挡，锁死采集—推理控制同频，是低成本灵巧操作成功的工程基石。

---

## 8. 思考与练习

1. **$L_1$ 与 $L_2$ 损失接触力学辨析**：在将直径 $9.8\,\text{mm}$ 的圆柱插头插入 $10.0\,\text{mm}$ 孔位的精密装配示范中，为什么 ACT 采用 $L_1$ 损失显著优于传统 $L_2$ 均方误差？
   - **参考答案**：在接近孔口的亚毫米级阶段，当残差 $|e| = 0.01\,\text{rad}$ 时，$L_2$ 梯度 $2|e| = 0.02$ 几乎消失，网络失去继续微调对准的驱动力，且 $L_2$ 对个别演示中的轻微手抖高度敏感而倾向输出模糊折中值；$L_1$ 对任意微小非零误差始终保持幅值为 $1$ 的恒定梯度拉力，抗离群点干扰更强，令末端对准与夹爪咬合精准利落。
2. **时间集成动态滞后与下标排错**：某同学用 ACT（$k=50$，$50\,\text{Hz}$）抓取沿传送带匀速移动的积木，设 `decay_m = 0.005`，且不小心将时间集成融合代码写成了 `num += w * chunk[0]`。请分析这两处失误如何叠加导致机械臂永远抓在积木后方空白处，并给出修正方案。
   - **参考答案**：① 将 `chunk[age]` 错写为 `chunk[0]`，意味着把 $i$ 步前预测的“当时时刻动作”而非“推演到当前时刻 $t$ 的第 $i$ 步动作”拿来平均，直接引入了约半个窗口的严重历史位置滞后；② `decay_m = 0.005` 过小（$50$ 步前老预测权重仍高达 $e^{-0.25} \approx 0.78$），面对运动目标过度信赖过期观测。应先修复下标为 `chunk[age]`，再调大 `decay_m` 至 `0.2` 左右（或缩短块长 $k=16$）。
3. **多峰扩散块间跳变（Mode Switching）机制设计**：在双侧绕障任务中，若 Diffusion Policy 每步都重新抽独立高斯初噪并用 `TemporalEnsembler` 平均，第 $t$ 步抽中左绕 $+0.8$、第 $t+1$ 步抽中右绕 $-0.8$，加权平均又会撞回中心障碍物 $0.0$。工程上有哪些成熟的破局方案？
   - **参考答案**：① **滚动视界分段执行（Receding Horizon Control）**：预测 $k=16$ 步动作块后，直接连续执行前 $m=8$ 步而不每步重抽初噪，待机械臂越过分水岭进入单峰走廊后再重规划；② **前缀软修复引导（Inpainting / Real-Time Chunking）**：在生成下一块时强制约束其前几步与上一块正在执行的尾部平滑贴合（详见第 `15` 章 RTC 机制），从而在拓扑上锁定已选定的左/右绕障分支。
4. **CVAE 编码器输入边界思考**：为什么 ACT 在训练阶段的 CVAE Style Encoder $q_\phi(z \mid A_t, q_t)$ 故意**不输入相机图像 $I_t$**，只输入本体关节角 $q_t$ 与真实未来动作块 $A_t$？
   - **参考答案**：第一，Style Encoder 的唯一职责是将“同一视觉场景下人类采取的不同动作风格分支（如走左或走右、快抓或慢抓）”编码进低维潜变量 $z$，关节序列本身已包含全部运动学模态信息；第二，不输入高维图像可使编码器保持极轻量并防止潜变量 $z$ 走捷径直接泄露图像纹理特征（避免 KL 后验坍缩或推理置 $z=\mathbf{0}$ 时产生严重分布偏移）。
