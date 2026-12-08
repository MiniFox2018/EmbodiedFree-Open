# 08 · 构型空间运动规划（A* / RRT* / TrajOpt）、碰撞检测与抓取几何

> **学习目标**：借助“伸手绕过狭窄书架隔板取物”的身体直觉，彻悟将复杂多连杆机械臂坍缩为高维迷宫质点的**构型空间（$\mathcal{C}$-space）**几何变换；掌握宽窄相两级碰撞检测漏斗与防隧穿连续校验；打通网格图搜索（Dijkstra / A* / Hybrid A*）、高维随机采样（PRM / RRT-Connect / RRT* + Shortcut 剪枝）与基于 ESDF 梯度的轨迹优化（CHOMP / TrajOpt / GPU 并行 `cuRobo`）三大流派的数学机理与选型边界；吃透库仑摩擦锥、抓取矩阵 $G$、力闭合（Force Closure）充要条件与 Nguyen 对径抓取定理，并厘清经典“感知+规划（TAMP）”与端到端 VLA 策略的工业分工。

> **前置建议**：建议先完成 [03 · 旋量正运动学（PoE）、雅可比矩阵与逆运动学求解（DLS-IK）](./03-PoE-Kinematics-and-Inverse-Kinematics.md)、[06 · 最优控制与轨迹生成：时间最优样条、LQR、MPC 与全身控制（WBC）](./06-Optimal-Control-Trajectory-LQR-MPC-WBC.md) 与 [07 · 具身状态估计与空间建图：IMU 运动学、卡尔曼滤波（EKF）与 SLAM](./07-State-Estimation-IMU-EKF-and-SLAM.md)；图搜索数据结构、SVD 零空间与非线性优化基础可对照 [04 · 数据结构与算法](../cs-foundations/04-数据结构与算法.md)、[03 · SVD、PCA 与降维](../ai-foundations/数学与数值计算专题/03-SVD-PCA与降维.md) 及 [07 · 优化方法与凸性条件](../ai-foundations/数学与数值计算专题/07-优化方法与凸性条件.md)。

---

## 1. 构型空间（$\mathcal{C}$-Space）：把多关节钢铁巨臂缩成高维迷宫里的一颗质点

### 1.1 身体实验：为什么手掌离水杯只有 20 厘米，你的手肘却必须先往后缩？

请坐在书桌前做一个日常动作：假设桌面上立着一台笔记本电脑屏幕和一只高脚杯，你要把右手从屏幕右侧伸到屏幕左后方拿耳机。注意观察你的手臂轨迹——你的手掌绝对没有走“起点到终点的空间直线”（否则前臂会直接撞翻高脚杯！）；相反，你的肩关节先外旋、**肘关节大幅弯曲把前臂折回胸前**，等手腕轻巧滑过杯口与屏幕之间的狭缝后，肘关节才重新舒展伸向目标！

这揭示了机器人运动规划（Motion Planning）最核心的几何矛盾：障碍物长在三维**笛卡尔工作空间（Workspace，$\mathcal{W} \subset \mathbb{R}^3$）**里，而电机执行器控制的是 $n$ 个旋转关节角 $q = [\theta_1, \theta_2, \dots, \theta_n]^\top$。连杆是有长度和厚度的刚体，哪怕末端走直线，中间的手肘也可能扫倒一片障碍物！

1983 年，MIT 的 Tomas Lozano-Pérez 提出了一个改变整个机器人学史的降维视角——**构型空间（Configuration Space，简称 $\mathcal{C}$-space）**：
- **机器人坍缩为点**：既然一组关节角 $q \in \mathcal{C}$（对 $n$ 个无限制旋转关节为环面流形 $\mathbb{T}^n = [-\pi, \pi)^n$）唯一决定了机械臂全身每一根连杆在三维空间的位置 $\mathcal{R}(q) \subset \mathcal{W}$，那么**整台庞大复杂的机械臂在 $\mathcal{C}$ 空间里就只是一颗零体积的几何质点 $q$**！
- **障碍物膨胀为扭曲岛屿**：所有会让机械臂任意部位与环境障碍物 $\mathcal{O}$ 发生触碰（或自碰撞）的关节角集合，被定义为**构型空间障碍区** $\mathcal{C}_{\text{obs}} = \{ q \in \mathcal{C} \mid \mathcal{R}(q) \cap \mathcal{O} \neq \emptyset \}$；剔除障碍与关节限位后剩下的洁净海域，就是**自由构型空间** $\mathcal{C}_{\text{free}} = \mathcal{C} \setminus \mathcal{C}_{\text{obs}}$！

```text
  【三维/二维物理工作空间 Workspace W】          【二维关节构型空间 C-Space (theta_1, theta_2)】
        y ▲          ● 圆形障碍物 O                 theta_2 ▲
          │        (0.62, 0.45)                     +pi ────┼──────┬─────────────────┐
          │      ╱───╲  前臂直挥必撞!                        │      │  q_detour(屈肘!) │
          │    ╱  q_goal                                    │      └───●═════════════●──┐
          │  ●                                        0 ────┼── q_start ─╳─► 直线插值 │  │
          │╱   L1+L2 连杆臂                                 │          ┌───┐ 撞穿岛屿!▼  │
   ───────●────────────────► x                              │          │C_obs 扭曲非凸岛│ q_goal
       肩关节(0,0)  ───● q_start                    -pi ────┴──────────┴───┴─────────────┘
                                                           -pi             0            +pi  theta_1
```

请仔细凝视上方左右两图的映射奇迹：工作空间里一颗简简单单的圆形柱子 $\mathcal{O}$，经过正运动学三角函数非线性映射后，在 $(\theta_1, \theta_2)$ 构型空间里扭曲成了一座横亘在 $q_{\text{start}}$ 与 $q_{\text{goal}}$ 正中央的**非凸暗礁岛屿 $\mathcal{C}_{\text{obs}}$**！这就是为什么工业现场绝不能在求完逆运动学 $q_{\text{goal}} = \operatorname{IK}(T_{\text{target}})$ 后直接写一行线性插值 `q(s) = (1-s)*q_start + s*q_goal` 发给电机——那条看似笔直的关节连线会一头扎进 $\mathcal{C}_{\text{obs}}$ 折断机械臂；唯有向上绕行（增大 $\theta_2$“屈肘回收”）才能沿着 $\mathcal{C}_{\text{free}}$ 海峡安全抵达彼岸！

### 1.2 碰撞检测两级漏斗与防“隧穿效应”校验

在 7 自由度机械臂或 30 自由度人形机器人上，我们根本不可能预先把 $\mathcal{C}_{\text{obs}}$ 的解析边界画出来，但规划器每秒要回答数万次同一个布尔/距离询问：**“给定一个姿态 $q$，它撞了吗？离最近障碍物还有几厘米？”** 现代碰撞引擎（如 FCL / Coal、MuJoCo 碰撞核与 `cuRobo`）一律采用**宽相 + 窄相两级漏斗流水线**：

1. **宽相粗筛（Broad-Phase Culling）**：为每根连杆和障碍物套上轴对齐包围盒（AABB）并组织成**层次包围盒树（BVH）**，瞬间筛除 $95\%$ 以上相距甚远的几何对；同时查**允许碰撞矩阵（Allowed Collision Matrix, ACM）**，永久豁免“大腿与小腿相邻铰接处天然重叠”及“绝无可能相碰的底座与腕部”等冗余自碰撞对。
2. **窄相精算（Narrow-Phase Distance）**：仅对包围盒重叠的候选对计算精确几何距离——优先用极速解析公式（**球体/胶囊体连杆骨架**求线段最短距离仅需十几次浮点乘加！），复杂凸包采用 **GJK + EPA 算法**求闵可夫斯基差原点距离，静态复杂环境则直接 $O(1)$ 查询第 07 章构建的 **ESDF 符号距离场**。

> **工程避坑（细障碍物“量子隧穿”与 MoveIt 2 ACM 漏配）**：①检验两构型连线 $\overline{q_a q_b}$ 是否安全时，若离散步长 $\Delta q$ 取太大，高速挥过的机械臂会在两采样帧之间像“穿墙术”一样直接跨过细桌腿而不报错（称为 **Tunneling 隧穿效应**），工程上必须按最大连杆臂长反算细分分辨率（如每步关节变化 $\le 0.03\,\text{rad}$）或启用连续碰撞检测（CCD）扫掠体；②导入新 URDF 到 MoveIt 2 时若未用 Setup Assistant 生成 `.srdf` 自碰撞豁免矩阵（ACM），相邻连杆在零位即判定互相穿透，规划器会永远秒退报错 `START_STATE_IN_COLLISION`！

---

## 2. 三大运动规划流派：图搜索、高维采样与梯度轨迹优化

一旦将避障问题统一翻译为“在 $\mathcal{C}_{\text{free}}$ 中寻找从 $q_{\text{start}}$ 到 $q_{\text{goal}}$ 的连续无碰路径”，机器人学演化出了三套分工鲜明的算法武器库。

### 2.1 网格图搜索流派（Dijkstra / A* / Hybrid A*）与维数灾难

对于二维平面移动底盘 $(x, y)$，第 07 章的 `SLAM Toolbox` 已经给出了膨胀好机器人半径的二维代价栅格地图。此时 **A* 算法**通过维护优先队列，每次扩展综合评估代价最小的网格节点 $n$：

$$f(n) = g(n) + h(n)$$

其中 $g(n)$ 是从起点走到 $n$ 的实测累计路径代价，$h(n)$ 是估计从 $n$ 到终点的**启发函数（Heuristic，如欧氏距离 $\|p_n - p_{\text{goal}}\|_2$）**。只要启发函数满足**可采纳性（Admissibility：永不高估真实最短剩余代价，$0 \le h(n) \le h^*(n)$）**与三角不等式一致性，A* 在数学上严格保证**第一次弹出终点时即获全局最优解**！若底盘是受最小转弯半径约束的阿克曼转向车或需精准朝向泊车的轮式底盘，则升级为 **Hybrid A***（`Nav2 SmacPlanner` 核心）：在 $(x, y, \theta)$ 三维栅格中用满足非完整运动学微分的圆弧基元（Reeds-Shepp / Dubins 曲线）替代直角折线扩展。

**为什么不在 7 自由度机械臂上直接跑 7 维 A*？** 算一笔内存账：每个关节仅按粗糙的 $3.6^\circ$ 切分成 $100$ 格，$7$ 根轴的网格总数就是 **$100^7 = 10^{14}$（一百万亿个节点）**！哪怕每个节点只占 $16$ 字节，存下这张图也需要 **$1,600\,\text{TB}$ 内存**——这就是宣告显式网格在高维空间彻底破产的**维数灾难（Curse of Dimensionality）**。

### 2.2 高维随机采样流派（PRM / RRT-Connect / RRT*）与捷径剪枝

既然画不出整张高维地图，**基于采样的规划（Sampling-Based Planning，工业标准库 OMPL / MoveIt 2 基石）**彻底转换思路：在连续 $\mathcal{C}$ 空间里抛撒随机数，只调用 `is_state_valid(q)` 探针按需生长连通图！其理论支柱是**概率完备性（Probabilistic Completeness）**：只要无碰通道存在一定体积，随着采样点数 $N \to \infty$，找到可行解的概率以指数速度收敛至 $1$。

- **RRT（快速扩展随机树）的沃罗诺伊偏置魔力**：每轮先在全空间均匀采样一个引导点 $q_{\text{rand}}$，在已有树中找到离它最近的节点 $q_{\text{near}}$，朝 $q_{\text{rand}}$ 方向迈出固定小步长 $\epsilon$ 得到新枝 $q_{\text{new}}$。由于大片未探索空白区面积最大、最容易抽中 $q_{\text{rand}}$，这会自然拉扯树枝优先向未知开阔地带极速扩张！
- **RRT-Connect（工业机械臂单次查询绝对主力）**：如果终点藏在一个狭窄深杯子里，单棵树很难恰好抽中杯口。**RRT-Connect** 同时从 $q_{\text{start}}$ 和 $q_{\text{goal}}$ 生长两棵树 $\mathcal{T}_a, \mathcal{T}_b$：每当 $\mathcal{T}_a$ 随机迈出一步生成 $q_{\text{new}}$，另一棵树 $\mathcal{T}_b$ 立刻启动贪婪冲锋循环 `Connect`，沿着直线一步接一步朝 $q_{\text{new}}$ 狂奔，直到撞上障碍物停下，或两棵树在半空握手会师！
- **RRT*（渐近最优重布线）与 Shortcut Smoothing（捷径剪枝）**：原始 RRT-Connect 找到的路径往往像闪电一样歪七扭八。**RRT*** 在每次插入 $q_{\text{new}}$ 时额外考察周围半径 $r_n = \gamma (\frac{\log n}{n})^{1/d}$ 球内的所有邻居，通过“选最优父节点 + 重布线（Rewiring）缩短邻居路径”达成渐近最优；而在实时性要求苛刻的工业产线上，更常用**RRT-Connect + 随机捷径剪枝（Shortcut Smoothing）**：在原始折线路径上随机挑两点 $(q_i, q_j)$，只要直线段 $\overline{q_i q_j}$ 碰撞检测通过就果断剪掉中间所有冗余拐弯，再送入第 06 章讲过的**时间最优轨迹参数化（TOTG / 样条平滑）**生成满足速度/加速度约束的丝滑关节指令！

### 2.3 基于梯度的轨迹优化流派（CHOMP / TrajOpt / GPU 并行 `cuRobo`）

采样法虽然能绕出复杂迷宫，但随机性意味着每次规划出来的轨迹可能长短不一，且难以原生嵌入“端平一杯水不洒（末端姿态水平等式约束）”。**轨迹优化流派（Trajectory Optimization：CHOMP、TrajOpt 以及 NVIDIA `cuRobo`）**直接把整条离散轨迹 $Q = [q_1, q_2, \dots, q_T]^\top \in \mathbb{R}^{T \times n}$ 当作优化变量，求解带平滑项与避障铰链惩罚的连续非线性规划：

$$\min_{Q} \; \frac{1}{2}\sum_{t=1}^{T-1}\left\Vert \frac{q_{t+1} - 2q_t + q_{t-1}}{\Delta t^2}\right\Vert_2^2 + \lambda_{\text{obs}} \sum_{t=1}^{T}\sum_{k=1}^{K} c_{\text{hinge}}\!\Bigl(d_{\text{ESDF}}\bigl(p_k(q_t)\bigr) - r_k\Bigr)$$

请看第 03 章与第 07 章知识在这里擦出的璀璨火花：我们将机械臂外表面近似包覆为 $K$ 颗半径为 $r_k$ 的碰撞球（球心位置为 $p_k(q_t)$，线速度雅可比为 $J_k(q_t) = \frac{\partial p_k}{\partial q_t}$），当第 $k$ 颗球进入障碍物安全边界内（$d_{\text{ESDF}} < r_k + \epsilon$）时，读取第 07 章 **ESDF 距离场**现成的空间推斥梯度 $\nabla_x d_{\text{ESDF}}$，由链式法则一行算出把关节推离障碍物的解析梯度：

$$\frac{\partial c_{\text{obs}}}{\partial q_t} = \sum_{k=1}^{K} \frac{\partial c_{\text{hinge}}}{\partial d} \cdot J_k(q_t)^\top \nabla_x d_{\text{ESDF}}\bigl(p_k(q_t)\bigr)$$

单种子梯度下降唯一的致命软肋是容易卡在非凸障碍物的**局部极小值**（例如整条手臂正好卡在柱子正中间，往左推和往右推梯度抵消）。而现代 GPU 原生规划器 **NVIDIA `cuRobo`** 给出了暴力而优雅的终极解法：利用 CUDA 内核在同一毫秒内从 **数百条不同随机拓扑种子**并行启动 L-BFGS 与粒子轨迹优化，在 **`15 ~ 30 ms`** 内挑出全局无碰且天然二阶光滑的最优轨迹，比传统 CPU MoveIt 2 提速数十倍！

| 规划流派 | 代表算法 / 框架 | 维度扩展上限 | 完备性与最优性 | 规划延迟与轨迹平滑度 | 工业首选场景 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **网格图搜索** | Dijkstra / A* / Hybrid A* (`Nav2`) | 低维（$2\sim 3$ DoF） | 分辨率完备、全局最优 | $1\sim 20\,\text{ms}$，需后接局部样条跟踪 | 室内外轮式/四足底盘 2D 平面全局导航 |
| **高维随机采样** | RRT-Connect / RRT* (`OMPL` / `MoveIt 2`) | 高维（$6\sim 30$ DoF） | 概率完备（RRT* 渐近最优） | $50\sim 500\,\text{ms}$，原始折线必须配 Shortcut 平滑 | 深腔钻探、复杂迷宫橱柜绕障、双臂协同搬运 |
| **梯度轨迹优化** | TrajOpt / **`cuRobo` (GPU 多起点)** | 高维（$6\sim 14$ DoF） | 单起点局部最优；GPU 多起点近似全局最优 | **`10 ~ 30 ms`**，原生满足加加速度平滑与姿态约束 | 实时动态视觉抓取、高频重规划产线分拣 |

---

## 3. 刚体抓取几何：摩擦锥、抓取矩阵 $G$ 与力闭合定理

机械臂安全绕过障碍抵达水杯旁后，最后一厘米的灵魂拷问来了：**两根夹爪手指应该捏在物体表面的哪两个点，才能保证无论外界从哪个方向碰它都绝不滑脱？**

### 3.1 库仑摩擦锥与抓取矩阵（Grasp Matrix $G$）

假设第 $i$ 根手指在物体表面点 $p_i$（相对物体质心矢径为 $r_i = p_i - p_{\text{com}}$）建立点接触，指向物体内部的单位法向量为 $n_i$。根据库仑干摩擦定律，手指施加的切向摩擦力模长不能超过法向正压力 $f_{n,i} \ge 0$ 的 $\mu$ 倍：

$$\sqrt{f_{t1,i}^2 + f_{t2,i}^2} \le \mu f_{n,i} \implies \text{合力方向被严格限制在半顶角为 } \alpha = \arctan(\mu) \text{ 的圆锥（摩擦锥 Friction Cone）内！}$$

在二维平面截面中，第 $i$ 个接触点的摩擦锥由两条对称偏转 $\pm \alpha$ 的边界单位射线 $f_{i+}, f_{i-}$ 非负线性张成：$f_i = c_{i+} f_{i+} + c_{i-} f_{i-}$（$c_{i\pm} \ge 0$）。每一股接触力都会对物体质心同时产生平动力与力矩 $r_i \times f_i$，合并称为**广义力旋量（Wrench，$w_i = [f_i^\top,\ (r_i \times f_i)^\top]^\top$，二维为 $\mathbb{R}^3$，三维为 $\mathbb{R}^6$）**。将全部 $m$ 个接触点的局部力通过**抓取矩阵 $G$** 叠加到物体质心，得到总控制旋量：

$$w_{\text{obj}} = \sum_{i=1}^{m} G_i f_i = G f_c = W c, \qquad c \ge \mathbf{0}$$

其中三维空间单个接触点局部系 $\mathcal{C}_i$（设 $Z$ 轴沿内法线 $n_i$）到物体质心系的 $6 \times 3$ **接触抓取子矩阵 $G_i$** 具有如下标准分块结构（$R_{oc_i} \in SO(3)$ 为接触系到物体系旋转，$[p_i - p_{\text{com}}]_\times$ 为第 02 章反对称力臂叉积矩阵）：

$$G_i = \begin{bmatrix} R_{oc_i} \\ [p_i - p_{\text{com}}]_\times R_{oc_i} \end{bmatrix} \in \mathbb{R}^{6 \times 3}, \qquad G = \bigl[\,G_1,\ G_2,\ \dots,\ G_m\,\bigr] \in \mathbb{R}^{6 \times 3m}$$

而 $W = [w_{1+}, w_{1-}, \dots]$ 则是把所有接触点摩擦锥的多面体近似边缘射线通过 $G_i$ 映射成质心旋量后拼成的**基旋量矩阵（Primitive Wrench Matrix）**。

### 3.2 力闭合充要条件、Ferrari-Canny $\epsilon$ 度量与 Nguyen 对径抓取定理

什么样的抓取才算绝对稳固？如果不管外界给物体施加什么方向的重力、惯性甩力或碰撞扰动旋量 $w_{\text{ext}}$，手指总能在摩擦锥内找到一组合法内力 $c \ge 0$ 把它死死抵消（$W c = -w_{\text{ext}}$），这种性质就称为**力闭合（Force Closure）**！

凸几何给出了力闭合极其优美的**充要代数判据**与**定量评分指标**：
1. 基旋量矩阵必须满行秩（二维平面 $\operatorname{rank}(W) = 3$，三维空间 $\operatorname{rank}(W) = 6$）；
2. 零旋量原点必须**严格位于各基旋量构成的凸包内部**（$\mathbf{0} \in \operatorname{int}(\operatorname{conv}(\mathcal{W}))$），等价于**存在一组严格全正的系数向量 $c > \mathbf{0}$ 使得 $W c = \mathbf{0}$**！
3. **Ferrari-Canny 最大内切球质量度量（$\epsilon$-Metric）**：仅仅知道“是力闭合”还不够——如果原点紧贴着凸包某条边界，微小的外力矩就会耗尽夹持上限。工业抓取数据集（如 GraspNet-1Billion / Dex-Net）普遍计算以原点为球心、完全包含在旋量凸包 $\operatorname{conv}(\mathcal{W})$ 内部的**最大内切超球半径 $\epsilon > 0$**：$\epsilon$ 越大，说明该抓姿在最薄弱方向抵抗外界未知扰动旋量的余量越充沛！

对于工程中最普及的**平行二指夹爪**，1988 年 Van-Duc Nguyen 证明了直观到一眼就能看懂的几何判据——**Nguyen 对径抓取定理（Antipodal Grasp Theorem）**：

```text
  【稳固对径抓取：连线严格落在两侧摩擦锥内部 -> 力闭合!】    【楔形斜面失稳抓取：连线偏出摩擦锥 -> 一夹即弹飞!】
          指尖 1                   指尖 2                           指尖 1           指尖 2
            │    ╲ +alpha  -alpha ╱   │                               │  ╱ n1       n2 ╲  │
            ├─── ● ═════════════ ● ───┤  ◄── 连线 p1-p2               ├─ ● ─────────── ● ─┤
            │    ╱  n1 ──► ◄── n2 ╲   │      双向落入锥内!            │    ╲   ▲ 向上挤滑脱! ╱
```

> **Nguyen 定理与三维软指抗扭推论**：两个带摩擦点接触构成平面力闭合，**当且仅当连接两接触点的直线段 $\overline{p_1 p_2}$ 同时严格落在两个接触点各自朝向物体内部的摩擦锥内部**！注意在三维空间（$\mathbb{R}^6$）中，理想刚性点接触二指绕连线 $\overline{p_1 p_2}$ 轴自身旋转缺乏力矩约束（秩仅 $5 < 6$），因此真实夹爪指腹必须贴一层硅胶软垫（对应第 10 章 MuJoCo `condim="4"` **软指接触扭转摩擦**），靠指垫微形变提供第 6 维抗扭力矩达成完整三维 6D 力闭合！

### 3.3 从 6-DoF 抓取合成到经典 TAMP vs 端到端 VLA 的工程边界

面对杂乱桌面上的未知物体，现代工业系统怎样落地上述理论？
- **深度点云 6-DoF 抓取合成 + GPU 规划闭环**：用手腕/头顶深度相机采集局部点云，送入在百万级力闭合标注上训练的 **Contact-GraspNet / AnyGrasp**，10 毫秒内直接预测出数百个满足对径几何的末端候选位姿 $\{T_{\text{grasp}}^{(j)} \in SE(3)\}$，剔除碰撞姿态后交由 **`cuRobo` / MoveIt 2** 生成高速无碰抓取轨迹。
- **经典模块化管线（TAMP） vs 端到端模仿/VLA（第 14–15 章）选型法则**：
  - **高节拍刚体码垛、汽车装配、3C 分拣（追求 $99.9\%$ 可解释安全边界）**：坚决选用**3D 点云定位/6D 抓取网络 + ESDF + `cuRobo`/RRT-Connect**，速度打满物理极限且绝不乱挥撞机；
  - **叠柔软衣物、拉拉链、擦拭流体、开未知阻尼铰链门（高维可变形/复杂接触难以精确建构型空间）**：交由第 14 章 **ACT / Diffusion Policy** 或第 15 章 **OpenVLA / $\pi_0$** 视觉运动策略主导灵巧接触交互！两者在全身移动操作中常常强强联手：导航与大范围无碰伸臂靠 SLAM + `cuRobo` 送到预抓取点（Pre-grasp），最后 10 厘米接触密集型精细操作无缝切入 VLA 闭环！

### 3.4 多指灵巧手（LEAP Hand）手内重定位与视触觉传感（GelSight / DIGIT / AnySkin）切向滑移闭环

平行二指夹爪只能实现“抓死物体跟着手腕一起走”，而当任务升级为**单手拧开瓶盖、手内把魔方翻转 $90^\circ$ 或盲插亚毫米级柔性排线**时，机器人必须进化出**多指灵巧手（Dexterous Hand）**与**高分辨视触觉传感（Visuotactile Sensing）**两大前沿支柱：

1. **多指灵巧手构型选型与手内手指步态（In-Hand Finger Gaiting）**：
   - **全驱动直连/齿轮多指手**（如开源 16-DoF **CMU LEAP Hand**、**Allegro Hand**）：每根手指的 $4$ 个关节均配有独立伺服舵机（$m = n = 16$），无腱绳非线性迟滞、抗摔耐撞且 MuJoCo/Isaac 仿真对齐极准，可通过强化学习训练“三指维持力闭合锁死物体 + 第四指抬起换位”的**手指步态（Finger Gaiting）**完成连续手内三维姿态重定位（In-Hand Reorientation）；
   - **腱绳耦合/欠驱动仿人手**（如 **Shadow Hand**、人形机器人紧凑五指手）：将大体积电机后移至前臂，靠高强钢丝/高分子腱绳穿管拉动指节，极大减轻手掌末端转动惯量，但控制与状态估计必须显式补偿腱绳弹性伸长 $\Delta l = T_{\text{tendon}} / k_s$ 与导管库仑摩擦死区。
2. **视触觉传感器（GelSight / Meta DIGIT / AnySkin）如何看见“微滑移前兆”？**
   外部腕部相机在手指捏住物体的瞬间就会被手指自身彻底挡死接触面。**光学视触觉传感器（GelSight / DIGIT）**在透明弹性硅胶指腹表面镀有一层反光膜，内部微型三色 LED 掠射照明配合微距摄像头以 `30~60 Hz` 拍摄硅胶表面微米级压痕形变与印制黑点阵列位移场 $(\Delta u, \Delta v)$；而**磁弹性皮肤（AnySkin）**则通过三轴霍尔阵列感知磁粉硅胶层的三维剪切磁场变化（免镜头抗遮挡、破损可一秒揭换）：
   - **局部切向微滑移（Incipient Slip）实时护栏**：在物体真正整体滑落前 $20 \sim 50\,\text{ms}$，接触斑外围环形区会率先突破局部库仑摩擦锥边界（$\|f_{t,i}\| \to \mu f_{n,i}$）产生向心剪切发散场。触觉闭环控制器一旦检测到边缘标志点散度或高频剪切震颤越过阈值，无需等待上层慢速 VLA 反应，可在 `5 ms` 内自适应上调法向夹持内力 $c \leftarrow c + \Delta c_{\text{null}}$（沿着抓取矩阵零空间 $\mathcal{N}(G)$ 纯增内力而不扰动物体净合力矩！），实现**“既不捏爆草莓，又绝不滑落玻璃瓶”**的人手级触觉反射。

---

## 4. 在线可运行纯 NumPy 实验：RRT-Connect 屈肘避障 + Shortcut 剪枝 + 力闭合检验

下面这段纯 Python + `numpy` 脚本零外部依赖，点击 **`▶ 在线运行`** 即可在毫秒级完成完整规划与抓取力学验证：
1. 实现二维双连杆机械臂精确线段-圆盘解析碰撞检测与离散细分防隧穿校验，证实起点到终点的关节直线插值会一头撞穿障碍物；
2. 从零运行**双向贪婪 RRT-Connect**，自动探索出第 1.1 节预言的“先大幅屈肘回收 $|\theta_2| \approx 1.99\,\text{rad}$ 钻过狭缝、再伸展到位”的拓扑绕障路径，并用 **Shortcut 随机捷径剪枝**将 36 个锯齿节点压缩为 5 个丝滑航点；
3. 利用 SVD 零空间严格检验 Nguyen 对径抓取（$\operatorname{rank}(W)=3$ 且存在全正内力系数 $c > 0$ 使 $Wc = 0$）与楔形斜面打滑抓取的本质差异！

```python
import math
import numpy as np


def seg_circle_dist(p0: np.ndarray, p1: np.ndarray, center: np.ndarray, radius: float) -> float:
    """计算连杆线段 [p0, p1] 到圆形障碍物表面的精确欧氏带符号距离（<=0 代表碰撞穿透）。"""
    v = p1 - p0
    w = center - p0
    seg_len_sq = float(np.dot(v, v))
    t = 0.0 if seg_len_sq < 1e-12 else float(np.clip(np.dot(w, v) / seg_len_sq, 0.0, 1.0))
    closest = p0 + t * v
    return float(np.linalg.norm(center - closest)) - radius


def fk_2dof(q: np.ndarray, l1: float = 0.55, l2: float = 0.45) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """计算 2-DoF 平面机械臂肩、肘、腕三个关节点的世界系二维坐标。"""
    p0 = np.array([0.0, 0.0])
    p1 = np.array([l1 * math.cos(q[0]), l1 * math.sin(q[0])])
    p2 = p1 + np.array([l2 * math.cos(q[0] + q[1]), l2 * math.sin(q[0] + q[1])])
    return p0, p1, p2


def is_config_free(q: np.ndarray, obstacles: list[tuple[np.ndarray, float]], link_radius: float = 0.03) -> bool:
    """构型空间探针 is_state_valid(q)：检查关节限位与全部胶囊体连杆-障碍物碰撞。"""
    if np.any(q < -math.pi) or np.any(q > math.pi):
        return False
    p0, p1, p2 = fk_2dof(q)
    for center, r_obs in obstacles:
        inflated_r = r_obs + link_radius
        if seg_circle_dist(p0, p1, center, inflated_r) <= 0.0:
            return False
        if seg_circle_dist(p1, p2, center, inflated_r) <= 0.0:
            return False
    return True


def is_edge_free(q_a: np.ndarray, q_b: np.ndarray, obstacles: list[tuple[np.ndarray, float]], res: float = 0.04) -> bool:
    """细分离散连续碰撞检测，杜绝大步长跨越细小障碍物的隧穿效应 (Tunneling)。"""
    dist = float(np.linalg.norm(q_b - q_a))
    n_steps = max(2, int(math.ceil(dist / res)))
    for i in range(n_steps + 1):
        alpha = i / n_steps
        if not is_config_free((1.0 - alpha) * q_a + alpha * q_b, obstacles):
            return False
    return True


def rrt_connect_plan(
    q_start: np.ndarray,
    q_goal: np.ndarray,
    obstacles: list[tuple[np.ndarray, float]],
    rng: np.random.Generator,
    step_size: float = 0.22,
    max_iters: int = 1500,
) -> tuple[list[np.ndarray], int]:
    """双向贪婪 RRT-Connect 规划器（MoveIt 2 / OMPL 核心算法复现）。"""
    nodes_a, parents_a = [q_start.copy()], [-1]
    nodes_b, parents_b = [q_goal.copy()], [-1]
    swapped = False

    def nearest_idx(nodes: list[np.ndarray], q_target: np.ndarray) -> int:
        arr = np.asarray(nodes)
        return int(np.argmin(np.linalg.norm(arr - q_target, axis=1)))

    def steer(q_from: np.ndarray, q_to: np.ndarray) -> np.ndarray:
        diff = q_to - q_from
        d = float(np.linalg.norm(diff))
        return q_to.copy() if d <= step_size else q_from + (diff / d) * step_size

    def trace_path(nodes: list[np.ndarray], parents: list[int], idx: int) -> list[np.ndarray]:
        out = []
        while idx != -1:
            out.append(nodes[idx])
            idx = parents[idx]
        return out[::-1]

    for it in range(1, max_iters + 1):
        q_rand = rng.uniform(-math.pi, math.pi, size=2)
        idx_a = nearest_idx(nodes_a, q_rand)
        q_new = steer(nodes_a[idx_a], q_rand)

        if is_edge_free(nodes_a[idx_a], q_new, obstacles):
            nodes_a.append(q_new)
            parents_a.append(idx_a)
            new_idx_a = len(nodes_a) - 1

            # 副树启动贪婪 Connect 循环，沿直线连续追击 q_new 直至受阻或会师握手
            curr_b = nearest_idx(nodes_b, q_new)
            while True:
                q_step_b = steer(nodes_b[curr_b], q_new)
                if not is_edge_free(nodes_b[curr_b], q_step_b, obstacles):
                    break
                nodes_b.append(q_step_b)
                parents_b.append(curr_b)
                curr_b = len(nodes_b) - 1
                if float(np.linalg.norm(q_step_b - q_new)) < 1e-6:
                    path_a = trace_path(nodes_a, parents_a, new_idx_a)
                    path_b = trace_path(nodes_b, parents_b, curr_b)
                    if swapped:
                        path_a, path_b = path_b, path_a
                    return path_a + path_b[-2::-1], it

        nodes_a, nodes_b = nodes_b, nodes_a
        parents_a, parents_b = parents_b, parents_a
        swapped = not swapped

    raise RuntimeError("RRT-Connect exceeded max_iters!")


def shortcut_smooth(
    path: list[np.ndarray], obstacles: list[tuple[np.ndarray, float]], rng: np.random.Generator, rounds: int = 120
) -> list[np.ndarray]:
    """随机捷径剪枝平滑（Shortcut Smoothing），裁除采样树多余锯齿折返。"""
    smoothed = [q.copy() for q in path]
    for _ in range(rounds):
        if len(smoothed) <= 2:
            break
        i, j = sorted(rng.choice(len(smoothed), size=2, replace=False))
        if j - i > 1 and is_edge_free(smoothed[i], smoothed[j], obstacles):
            smoothed = smoothed[: i + 1] + smoothed[j:]
    return smoothed


def check_planar_antipodal_force_closure(
    p1: np.ndarray, n1_in: np.ndarray, p2: np.ndarray, n2_in: np.ndarray, mu: float
) -> tuple[bool, int, float]:
    """检验平面二指点接触是否同时满足 Nguyen 对径几何条件与基旋量矩阵 W 正零空间力闭合判据。"""
    n1 = n1_in / np.linalg.norm(n1_in)
    n2 = n2_in / np.linalg.norm(n2_in)
    u_12 = (p2 - p1) / np.linalg.norm(p2 - p1)

    alpha = math.atan(mu)
    in_cone_1 = math.acos(float(np.clip(np.dot(n1, u_12), -1.0, 1.0))) < alpha
    in_cone_2 = math.acos(float(np.clip(np.dot(n2, -u_12), -1.0, 1.0))) < alpha

    # 构造 4 条摩擦锥边缘射线关于质心的旋量矩阵 W in R^{3 x 4}
    com = 0.5 * (p1 + p2)
    wrenches = []
    for p_c, n_c in [(p1, n1), (p2, n2)]:
        r = p_c - com
        for sign in (+1.0, -1.0):
            c, s = math.cos(sign * alpha), math.sin(sign * alpha)
            f_edge = np.array([c * n_c[0] - s * n_c[1], s * n_c[0] + c * n_c[1]])
            tau_z = r[0] * f_edge[1] - r[1] * f_edge[0]
            wrenches.append(np.array([f_edge[0], f_edge[1], tau_z]))
    W = np.column_stack(wrenches)
    rank_W = int(np.linalg.matrix_rank(W, tol=1e-6))

    # 利用 SVD 提取一维零空间基向量 c，检验是否存在严格全正 c > 0 使得 W @ c = 0
    _, _, vt = np.linalg.svd(W)
    c_null = vt[-1, :]
    if np.sum(c_null) < 0.0:
        c_null = -c_null
    c_null = c_null / (np.sum(np.abs(c_null)) + 1e-12)
    min_weight = float(np.min(c_null)) if (rank_W == 3 and float(np.linalg.norm(W @ c_null)) < 1e-6) else -1.0
    return (in_cone_1 and in_cone_2 and min_weight > 1e-3), rank_W, min_weight


if __name__ == "__main__":
    rng = np.random.default_rng(42)
    # 1. 在前臂扫掠区布置两颗圆形柱状障碍物，阻断伸直臂直接挥动通道
    obstacles = [(np.array([0.62, 0.45]), 0.14), (np.array([0.15, 0.76]), 0.13)]
    q_start = np.array([-0.15, 0.10])
    q_goal = np.array([1.85, -0.10])
    assert is_config_free(q_start, obstacles) and is_config_free(q_goal, obstacles)

    direct_free = is_edge_free(q_start, q_goal, obstacles)
    print(f"[碰撞检验] 起点->终点关节线性插值是否无碰? {direct_free} (伸直臂撞穿 C_obs 障碍岛!)")
    assert not direct_free

    # 2. 双向 RRT-Connect 搜索“屈肘回收绕障”路径 + Shortcut 剪枝平滑
    raw_path, iters = rrt_connect_plan(q_start, q_goal, obstacles, rng)
    smooth_path = shortcut_smooth(raw_path, obstacles, rng)
    raw_len = sum(float(np.linalg.norm(raw_path[k + 1] - raw_path[k])) for k in range(len(raw_path) - 1))
    smooth_len = sum(float(np.linalg.norm(smooth_path[k + 1] - smooth_path[k])) for k in range(len(smooth_path) - 1))
    max_elbow_rad = max(abs(float(q[1])) for q in smooth_path)

    print(f"[RRT-Connect] {iters} 次迭代命中! 原始折线: {len(raw_path)} 节点, 关节总路程={raw_len:.3f} rad")
    print(f"[Shortcut剪枝] 压缩至 {len(smooth_path)} 个关键航点, 总路程缩短至={smooth_len:.3f} rad, 最大屈肘角 |q2|={max_elbow_rad:.2f} rad")
    assert smooth_len < 0.90 * raw_len and max_elbow_rad > 1.2

    # 3. 抓取几何验证：平行面轻微偏置对径抓取 (mu=0.5) vs 45度楔形斜面打滑抓取 (mu=0.3)
    fc_ok, rk_ok, w_ok = check_planar_antipodal_force_closure(
        p1=np.array([-0.04, 0.00]), n1_in=np.array([1.0, 0.0]),
        p2=np.array([0.04, 0.01]), n2_in=np.array([-1.0, 0.0]),
        mu=0.5,
    )
    fc_bad, rk_bad, w_bad = check_planar_antipodal_force_closure(
        p1=np.array([-0.04, 0.00]), n1_in=np.array([0.707, 0.707]),
        p2=np.array([0.04, 0.00]), n2_in=np.array([-0.707, 0.707]),
        mu=0.3,
    )
    print(f"[对径稳固抓取] ForceClosure={fc_ok}, rank(W)={rk_ok}, 最小正内力权重={w_ok:.4f} (>0 严格内点!)")
    print(f"[楔形打滑抓取] ForceClosure={fc_bad}, rank(W)={rk_bad}, 最小正内力权重={w_bad:.4f} (一夹即滑脱!)")
    assert fc_ok and (not fc_bad)
    print("All C-Space RRT-Connect, Shortcut Smoothing & Force-Closure checks PASSED!")
```

---

## 5. 工业生产级范式：GPU 并行轨迹优化（`cuRobo`）与 MoveIt 2 接入骨架

在真实双臂或 7 轴机械臂视觉抓取工作站中，现代工程架构通常将第 07 章 `nvblox` 实时生成的三维障碍网格/ESDF 直接喂入 **NVIDIA `cuRobo` `MotionGen`**，在一张显卡上以 `< 25 ms` 的延迟一步完成逆运动学求解、碰撞球包络避障与时间最优平滑（替代繁琐的传统多步串行脚本）：

```python
# 生产环境范式参考（需在安装 nvidia-curobo 与 PyTorch CUDA 的工作站运行）
import torch
from curobo.geom.types import Cuboid, WorldConfig
from curobo.types.base import TensorDeviceType
from curobo.types.math import Pose
from curobo.types.robot import JointState
from curobo.wrap.reacher.motion_gen import MotionGen, MotionGenConfig, MotionGenPlanConfig

tensor_args = TensorDeviceType()

# 1. 定义桌面与障碍物世界（真机中可无缝替换为 nvblox 实时 ESDF 深度体素层）
world_cfg = WorldConfig(
    cuboid=[
        Cuboid(name="table", pose=[0.5, 0.0, -0.05, 1.0, 0.0, 0.0, 0.0], dims=[1.2, 1.2, 0.1]),
        Cuboid(name="monitor_obs", pose=[0.45, 0.10, 0.25, 1.0, 0.0, 0.0, 0.0], dims=[0.12, 0.35, 0.40]),
    ]
)

# 2. 预热 GPU 多起点并行轨迹优化图（CUDA Graph 加速，消除运行时重编译抖动）
motion_gen_cfg = MotionGenConfig.load_from_robot_config(
    "franka.yml", world_cfg, tensor_args, trajopt_tsteps=32
)
motion_gen = MotionGen(motion_gen_cfg)
motion_gen.warmup()

# 3. 给定当前关节角与 6-DoF 抓取网络输出的末端目标 Pose，单次调用毫秒级返回二阶光滑轨迹
start_state = JointState.from_position(
    torch.tensor([[0.0, -0.785, 0.0, -2.356, 0.0, 1.571, 0.785]], **tensor_args.as_torch_dict())
)
goal_pose = Pose(
    position=tensor_args.to_device([[0.55, -0.20, 0.18]]),
    quaternion=tensor_args.to_device([[0.0, 1.0, 0.0, 0.0]]),  # 夹爪竖直向下对径抓取 (qw, qx, qy, qz)
)
result = motion_gen.plan_single(start_state, goal_pose, MotionGenPlanConfig(max_attempts=2))
if result.success.item():
    traj = result.get_interpolated_plan()  # 直接包含高频率对齐的 position, velocity, acceleration!
```

---

## 6. 运动规划与灵巧抓取排错诊断清单

| 异常现象 | 最可能的根因 | 排查与根治处方 |
| :--- | :--- | :--- |
| MoveIt 2 刚启动还没动就报错 `START_STATE_IN_COLLISION` | 未配置 `.srdf` 允许碰撞矩阵（ACM），或点云相机把机械臂自身外壳当成了外部障碍物 | 用 Setup Assistant 生成相邻连杆自碰撞豁免表，并在感知层启用 **Robot Self-Filter** 滤除机身自身点云 |
| 同一末端抓取位姿，机械臂每次走出的轨迹大相径庭甚至偶尔大绕圈“甩鞭子” | IK 解出关节翻转（Flip）多解，或采样规划器未加关节空间路程权重与 Shortcut 平滑 | 限定 IK 参考种子为当前关节角 $q_{\text{cur}}$，换用 RRT* / `cuRobo` 并开启联合空间最小位移代价 |
| 规划显示无碰撞，但真机抓桌面上扁平物体时指尖把桌子撞出凹坑 | 深度相机点云在桌面深度存在 $\pm 8\,\text{mm}$ 飞点噪声，或手眼外参偏了 $1\,\text{cm}$ | 重新校准手眼 `/tf_static`，给桌面碰撞盒向上留 $5\,\text{mm}$ 软裕度，末端最后 $3\,\text{cm}$ 切换第 05 章笛卡尔阻抗柔顺下探 |
| 夹爪明明夹紧了光滑塑料瓶，抬臂加速瞬间瓶子绕指尖连线轴低头翻转滑落 | 二指近似点接触缺乏绕连线法向的扭转摩擦约束（仅满足平面力闭合而欠缺第 6 维抗扭力矩） | 指腹粘贴高摩擦硅胶波纹垫（增大接触斑半径模拟 `condim="4"` 软指抗扭力矩），并优先抓取靠近物体质心高度的对径点 |

---

## 7. 具身连接点：前后置知识闭环

- **运动学雅可比与 ESDF 建图 → 毫秒级梯度避障**：第 2.3 节 `TrajOpt / cuRobo` 中的链式求导 $J_k(q)^\top \nabla_x d_{\text{ESDF}}$，将 [03 · 旋量正运动学（PoE）、雅可比矩阵与逆运动学求解（DLS-IK）](./03-PoE-Kinematics-and-Inverse-Kinematics.md) 的体雅可比与 [07 · 具身状态估计与空间建图：IMU 运动学、卡尔曼滤波（EKF）与 SLAM](./07-State-Estimation-IMU-EKF-and-SLAM.md) 的符号距离场无缝焊接；而离散路径的时间化则直接调用 [06 · 最优控制与轨迹生成：时间最优样条、LQR、MPC 与全身控制（WBC）](./06-Optimal-Control-Trajectory-LQR-MPC-WBC.md) 的时间最优样条引擎。
- **SVD 零空间与凸锥几何 → 抓取力闭合判定**：你在 [03 · SVD、PCA 与降维](../ai-foundations/数学与数值计算专题/03-SVD-PCA与降维.md) 与 [07 · 优化方法与凸性条件](../ai-foundations/数学与数值计算专题/07-优化方法与凸性条件.md) 中学到的奇异值分解零空间与凸组合定理，在本章第 4 节直接化作了判别二指夹持是否打滑的数值准则。
- **承上启下贯通实时控制、接触仿真与模仿学习数据集生成**：
  - 规划出的参考轨迹必须通过下一章 [09 · ROS 2 DDS 通信中间件、ros2_control 与 C++20 硬实时控制架构](./09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 的 `joint_trajectory_controller` 硬实时闭环跟踪；
  - 本章提到的软指抗扭摩擦锥将在 [10 · MuJoCo 软接触求解器、执行器包络校验与 MJX 函数式并行仿真](./10-MuJoCo-Contact-Dynamics-and-MJX.md) 中得到严格凸优化物理建模；
  - 更令人振奋的是，工业界常用本章的 **`cuRobo` 在仿真里自动批量生成数万条无碰抓取轨迹**，直接蒸馏训练 [14 · 视觉运动模仿学习：ACT 动作分块、时间集成与 Diffusion Policy](./14-Visuomotor-Imitation-ACT-and-Diffusion.md) 的视觉策略，大幅削减人工遥操作采数成本！

---

## 8. 常见误区

- **把“无碰几何路径（Path）”当成可以直接喂给电机的“时间轨迹（Trajectory）”**：RRT 产出的只是关节角序列 $\{q_0, q_1, \dots, q_M\}$，不含时间戳且拐角处一阶导数突变；直接按固定周期下发会让电机遭受无穷大理论加速度冲击，必须经过 Shortcut 剪枝与时间参数化（TOTG / 三次或五次样条）平滑后才能执行。
- **误以为摩擦系数 $\mu$ 只要不为零，用力死命往里捏就一定不会滑掉**：如本章楔形斜面实验所示，只要两接触点连线偏出了两侧内法线张开的摩擦锥 $\alpha = \arctan \mu$ 之外，夹紧力 $f_n$ 越大，沿斜面挤出的切向分力也同比例放大，物体反而以更高初速度被夹爪弹射出去！
- **在 7 轴机械臂动态避障中死守单线程原始 RRT（不设超时与平滑）**：单棵随机树在狭窄工位可能偶发耗时超过 $2\,\text{s}$ 且路径扭曲；生产系统应选用双向 `RRT-Connect` 配合毫秒级超时回退，或升级至基于 ESDF 的 GPU 并行 `cuRobo`。

---

## 小结

- **构型空间降维哲学**：将多连杆刚体映射为 $\mathcal{C} \subset \mathbb{T}^n$ 中的一颗质点，规整的物理障碍物随之化为扭曲非凸的 $\mathcal{C}_{\text{obs}}$ 岛屿；碰撞检测依赖“BVH + ACM 宽相粗筛 $\to$ 胶囊体/GJK/ESDF 窄相精算 + 细分防隧穿”流水线。
- **三大规划器选型**：2D/3D 移动底盘首选完备最优的 **A* / Hybrid A***；高维机械臂迷宫绕障选用概率完备的 **RRT-Connect + Shortcut 剪枝**；追求毫秒级二阶光滑与姿态约束则首选耦合 ESDF 梯度的 **TrajOpt / GPU 并行 `cuRobo`**。
- **抓取几何与力闭合**：稳固抓取要求基旋量矩阵满秩且原点严格处于凸包内（$Wc = \mathbf{0},\ c > \mathbf{0}$）；二指平行夹爪遵循 **Nguyen 对径抓取定理**，三维空间需搭配硅胶软指垫提供绕夹持连线的抗扭摩擦力矩。

---

## 练习与参考答案

1. **启发函数可采纳性证明与破坏**：在二维无障碍栅格地图跑 A* 时，如果为了加快向终点冲刺的速度，把启发函数改成欧氏距离的 3 倍：$h(n) = 3\,\|p_n - p_{\text{goal}}\|_2$（这实际上变成了加权 Weighted A*），还会保证找到全局最短路径吗？得到的路径长度最多比真实最短路径差多少倍？
   - **参考答案**：不再保证严格全局最优，因为 $h(n)$ 可能大于真实剩余最短路程 $h^*(n)$，违背了**可采纳性（Admissibility）**条件，可能导致算法过早弹出一条次优路径而漏掉绕行更短的分支。不过加权 A*（权重 $\epsilon = 3 > 1$）具有严格的**有界次优性（$\epsilon$-Suboptimality）**：它扩展的节点数大幅减少、搜索速度极快，且返回的解代价绝不会超过真实全局最优代价的 $3$ 倍（$C \le \epsilon C^*$），在自动驾驶与移动底盘实时重规划中常取 $\epsilon \in [1.2, 1.5]$ 换取数倍提速。
2. **构型空间拓扑思考**：一台肩、肘两个旋转关节均支持无限连续旋转（无机械走线限位，$\theta_1, \theta_2 \in [-\pi, \pi)$ 且 $-\pi$ 与 $+\pi$ 相接）的平面二连杆机械臂，它的构型空间 $\mathcal{C}$ 在几何上是什么形状？为什么用普通欧氏距离 $\|q_a - q_b\|_2$ 衡量两点距离在 $\pm \pi$ 边界处会出错？
   - **参考答案**：两个独立圆周 $S^1 \times S^1$ 的笛卡尔积是一个三维空间中的**甜甜圈表面（二维环面 Flat Torus $\mathbb{T}^2$）**！若关节从 $\theta = +3.10\,\text{rad}$ 转到 $\theta = -3.10\,\text{rad}$，物理上只需顺时针轻轻转过 $2\pi - 6.20 \approx 0.083\,\text{rad}$（不到 $5^\circ$），但朴素欧氏差值 $|3.10 - (-3.10)| = 6.20\,\text{rad}$ 却误以为要倒转整整一圈！因此无机械限位连续旋转关节（`continuous` joint）在采样规划中必须使用模 $2\pi$ 最短圆周角距离 $\operatorname{atan2}(\sin\Delta\theta, \cos\Delta\theta)$。
3. **对径抓取摩擦计算**：二指平行夹爪去捏一块顶角为 $2\beta = 30^\circ$（即两侧斜面各自偏离竖直对称面 $\beta = 15^\circ$）的对称金属楔块。请问指尖橡胶垫与金属之间的静摩擦系数 $\mu$ 至少要大于多少，才能防止楔块在夹紧瞬间向上滑脱实现平面力闭合？
   - **参考答案**：根据 Nguyen 对径抓取定理，水平连线与两侧斜面内法线的夹角恰好等于斜面半顶角 $\beta = 15^\circ$。要使连线严格落在两侧摩擦锥内部，摩擦半顶角 $\alpha = \arctan \mu$ 必须严格大于 $\beta = 15^\circ$，即静摩擦系数必须满足 **$\mu > \tan 15^\circ = 2 - \sqrt{3} \approx 0.268$**！若金属表面沾有润滑油（$\mu \approx 0.15 < 0.268$），无论夹爪出多大夹紧力都会发生必然滑脱。
