# 22 · MDP、表格法与回合实践

> **学习目标**：从折扣回报与马尔可夫决策过程（MDP）的时间索引契约出发，逐符号推导贝尔曼期望算子、最优算子与压缩映射残差界；用纯 Python + NumPy 手写带车轮侧滑的策略迭代（PI）与值迭代（VI）、蒙特卡洛（First/Every-Visit 与离策略重要性采样 IS）、Double Q 最大化偏差消除，并在带横风走廊与悬崖陷阱的移动机器人网格世界中完整复现 SARSA（保守绕远路避悬崖）与 Q-Learning（贴悬崖走最短路）的经典行为分野。

> **前置建议**：建议先阅读[深度强化学习](./11-深度强化学习.md)建立强化学习全景直觉，并具备条件期望、线性方程组求解与数组广播基础，可参考[线性代数与矩阵微积分](../01-线性代数与矩阵微积分.md)、[概率分布与贝叶斯推断](../数学与数值计算专题/10-概率分布与贝叶斯推断.md)及[采样、蒙特卡洛与信息论](../数学与数值计算专题/12-采样蒙特卡洛与信息论.md)。

---

## 1. 序列决策的数学地基：MDP 时间契约、折扣视界与奖励变换

### 1.1 状态、动作、奖励时点与马尔可夫充分性

当我们把一台仓储巡检机器人放进未知楼层时，它面临的不是“看一张图贴一个分类标签”的单步静态问题，而是当前每一个转向决定都会改变未来数分钟自身位置与安全风险的**序贯决策（Sequential Decision Making）**问题。有限**马尔可夫决策过程（Markov Decision Process, MDP）**用五元组 $(\mathcal{S}, \mathcal{A}, P, R, \gamma)$ 为这一闭环立下严格的数学契约：

```text
  时刻 t                   环境物理演化与奖惩反馈                 时刻 t+1
┌─────────┐   选动作 a_t   ┌──────────────────────┐  吐出 r_{t+1} ┌───────────┐
│ 状态 s_t ├───────────────►│ 转移核 P(s' | s, a)   ├──────────────►│ 状态 s_{t+1}│
└─────────┘  ~ pi(a | s_t) │ 奖励函 R(s, a, s')    │               └───────────┘
                           └──────────────────────┘
```

智能体的优化目标是最大化从时刻 $t$ 起的累积**折扣回报（Discounted Return）**：

$$
G_t = r_{t+1} + \gamma r_{t+2} + \gamma^2 r_{t+3} + \dots = \sum_{k=0}^{\infty} \gamma^k r_{t+k+1} = r_{t+1} + \gamma G_{t+1}
$$

在编写任何一行强化学习代码前，必须先对齐以下三项底层定义，否则极易出现“奖励错位一步”或“状态违背马尔可夫性”的静默故障：
1. **时间下标对齐**：智能体在时刻 $t$ 观测状态 $s_t \in \mathcal{S}$，依据策略 $\pi(a \mid s_t)$ 发出动作 $a_t \in \mathcal{A}$，物理环境在跨入下一时刻时反馈即时标量奖励与新状态（注：按 Sutton 经典记号记为 $r_{t+1}, s_{t+1}$；部分机器人控制文献将 $(s_t, a_t)$ 触发的当步奖励简记为 $r_t$，对应回报写作 $G_t = \sum_{k=0}^{\infty} \gamma^k r_{t+k}$，两者仅差下标平移，本章统一采用步索引清晰的 $r_{t+1}$ 记法，并在代码数组下标 `rewards[t]` 中一一对应第 $t$ 步交互产出的奖励）。
2. **马尔可夫充分统计量 vs 传感器局部观测**：马尔可夫性质要求 $P(s_{t+1} \mid s_0, a_0, \dots, s_t, a_t) = P(s_{t+1} \mid s_t, a_t)$，即当前状态 $s_t$ 必须浓缩预测未来所需的全部历史信息。例如：若任务具有**内生有限时域**（如“无人机剩余电量仅够飞最后 $5$ 步，此时应就近迫降还是冲刺远端高分点？”），最优动作直接取决于剩余步数，此时**必须把剩余时钟步数 $h$ 拼入状态向量** $(x, y, h)$，否则同一位置在不同时刻拥有矛盾的最优动作，马尔可夫性当场破裂！
3. **价值函数是条件期望而非单条轨迹得分**：状态价值 $V^\pi(s) = \mathbb{E}_\pi[G_t \mid s_t = s]$ 与动作价值 $Q^\pi(s, a) = \mathbb{E}_\pi[G_t \mid s_t = s, a_t = a]$ 是对策略随机性与环境风力/打滑随机性求平均后的数学期望。其中 $Q^\pi(s, a)$ 的精确含义是：**仅在当前第一步强制执行动作 $a$，从下一步 $s_{t+1}$ 起依然全程听命于策略 $\pi$**。

### 1.2 折扣因子有效视界与奖励仿射变换陷阱

折扣因子 $\gamma \in [0, 1)$ 不仅在数学上令有界奖励 $|r| \le R_{\max}$ 的无穷级数绝对收敛于 $|G_t| \le \frac{R_{\max}}{1 - \gamma}$，还在控制物理上刻画了智能体的远视程度。因为几何级数总权重 $\sum_{k=0}^{\infty} \gamma^k = \frac{1}{1 - \gamma}$，工程上常称 $\tau_{\text{eff}} = \frac{1}{1 - \gamma}$ 为**有效规划步数**（如 $\gamma = 0.99$ 对应约 $100$ 步；若底层控制周期为 $\Delta t = 0.02\,\text{s}$，则对应物理未来视界 $2.0\,\text{s}$）。

在调试机器人奖励函数（Reward Shaping）时，初学者常以为“对所有奖励做线性缩放加平移 $r' = c \cdot r + b$（$c > 0$）不会改变最优策略”——**这在变长回合制任务中是一个致命谬误！** 我们用级数求和一眼看穿真相：
- **正比例缩放（$r' = c \cdot r, c > 0$）**：任意轨迹回报变为 $G'_t = c G_t$，各路径大小排序严格不变，理论最优策略 $\pi^*$ 保持不变；
- **加常数平移（$r' = r + b, b \ne 0$）**：在**无限不终止任务**中，$\sum_{k=0}^\infty \gamma^k b = \frac{b}{1-\gamma}$ 对所有策略都是同一个常数偏移，不改最优解；但在**到达目标即终止的变长回合任务**（走了 $T$ 步终止）中，新回报多出了一项与回合长度 $T$ 强绑定的附加分：

$$
G'_0 = \sum_{k=0}^{T-1} \gamma^k (r_{k+1} + b) = G_0 + b \cdot \frac{1 - \gamma^T}{1 - \gamma}
$$

试想：原本网格迷宫每走一步罚 $r = -1$（催促机器人尽快以最短步数冲线）；如果你好心给每一步加上 $+2$ 把单步奖励变成 $r' = +1 > 0$，机器人会立刻顿悟——**永远在终点门外转圈刷步数能赚取无穷正分，冲进终点反而断了财路！** 因此在到达型任务中，绝不可随意给每步叠加正的存活常数。

---

## 2. 贝尔曼方程与表格动态规划：当移动机器人拥有上帝地图

### 2.1 贝尔曼期望算子、最优算子与压缩映射误差界

假设网格地图尺寸有限，共有 $S = |\mathcal{S}|$ 个离散状态与 $A = |\mathcal{A}|$ 个离散动作，且我们对地面打滑概率了如指掌——完整掌握了状态转移概率张量 $P \in \mathbb{R}^{S \times A \times S}$（其中 `P[s, a, s']` 表示 $\Pr(s_{t+1} = s' \mid s_t = s, a_t = a)$，满足非负且沿末轴求和为 $1$）以及期望即时奖励矩阵 $R \in \mathbb{R}^{S \times A}$。

利用全期望公式将 $G_t = r_{t+1} + \gamma G_{t+1}$ 拆开第一步，便得到两组核心递归算子，分别对应**“评估给定策略 $\pi$ 有多好”**与**“直接寻找全局最优策略 $\pi^*$”**。

**第一组：贝尔曼期望算子 $\mathcal{T}^\pi$（线性算子）**。输入任意价值向量 $V \in \mathbb{R}^S$，按策略概率 $\pi \in \mathbb{R}^{S \times A}$ 加权平均：

$$
(\mathcal{T}^\pi V)(s) = \sum_{a=0}^{A-1} \pi(a \mid s) \left[ R(s, a) + \gamma \sum_{s'=0}^{S-1} P(s' \mid s, a) V(s') \right]
$$

写成矩阵形式，令策略诱导的状态转移矩阵为 $P^\pi \in \mathbb{R}^{S \times S}$（其中 $P^\pi_{s, s'} = \sum_a \pi(a \mid s) P(s' \mid s, a)$），期望单步奖励向量为 $r^\pi \in \mathbb{R}^S$（$r^\pi_s = \sum_a \pi(a \mid s) R(s, a)$），则不动点方程 $V^\pi = \mathcal{T}^\pi V^\pi$ 是一个标准的 $S$ 阶线性方程组：

$$
(I - \gamma P^\pi) V^\pi = r^\pi \implies V^\pi = (I - \gamma P^\pi)^{-1} r^\pi
$$

**第二组：贝尔曼最优算子 $\mathcal{T}^*$（非线性算子）**。在每个状态直接挑出期望回报最高的动作：

$$
(\mathcal{T}^* V)(s) = \max_{a \in \mathcal{A}} \left[ R(s, a) + \gamma \sum_{s'=0}^{S-1} P(s' \mid s, a) V(s') \right]
$$

为什么从任意全零初值 $V^{(0)} = \mathbf{0}$ 出发，反复执行 $V^{(k+1)} = \mathcal{T}^* V^{(k)}$ 一定能收敛到唯一最优价值 $V^*$？核心在于**无穷范数 $\gamma$-压缩映射（Contraction Mapping）性质**。你可以把贝尔曼备份想象成**“山谷水波的衰减倒灌”**：对于任意两份猜测的价值表 $U, V \in \mathbb{R}^S$，由于概率分布加权平均不会放大最大差值（$\sum_{s'} P(s'\mid s,a)|U(s') - V(s')| \le \|U - V\|_\infty$），且乘上了衰减系数 $\gamma < 1$，取 $\max_a$ 操作同样满足 $|\max_a x_a - \max_a y_a| \le \max_a |x_a - y_a|$，因此每迭代一轮，两份估值表的最大差距至少按比例缩小 $\gamma$ 倍：

$$
\|\mathcal{T}^* U - \mathcal{T}^* V\|_\infty \le \gamma \|U - V\|_\infty
$$

由巴拿赫不动点定理，$\mathcal{T}^*$ 存在唯一不动点 $V^*$。更重要的是，利用三角不等式 $\|V - V^*\|_\infty \le \|V - \mathcal{T}^* V\|_\infty + \|\mathcal{T}^* V - \mathcal{T}^* V^*\|_\infty \le \|\mathcal{T}^* V - V\|_\infty + \gamma \|V - V^*\|_\infty$，移项即得工程停止准则的**精确残差误差界**：

$$
\|V - V^*\|_\infty \le \frac{\|\mathcal{T}^* V - V\|_\infty}{1 - \gamma}
$$

这意味着当 $\gamma = 0.99$ 时，若相邻一轮贝尔曼残差 $\delta = \|\mathcal{T}^* V - V\|_\infty = 10^{-4}$，当前估值离真值 $V^*$ 的真实最大误差上界其实是 $\frac{10^{-4}}{1 - 0.99} = 10^{-2}$（放大了 $100$ 倍！），因此高折扣因子任务必须设置更严苛的残差阈值。

### 2.2 策略迭代（PI）、值迭代（VI）与湿滑网格实测

基于上述算子，动态规划衍生出两大经典求解范式（以及介于两者之间、每轮仅执行 $k$ 次近似评估扫描的**修正策略迭代 MPI**）：
- **值迭代（Value Iteration, VI）**：每轮只做 $1$ 次全状态贝尔曼最优扫描 $V \leftarrow \mathcal{T}^* V$，待残差收敛后一次性提取贪心策略 $\pi^*(s) = \arg\max_a Q^*(s, a)$；
- **策略迭代（Policy Iteration, PI）**：交替执行**(1) 策略评估**（精确求出当前策略下的 $V^\pi$）与 **(2) 策略改进**（令 $\pi'(s) = \arg\max_a Q^\pi(s, a)$）。由单调策略改进定理 $V^{\pi'} \ge \mathcal{T}^{\pi'} V^\pi \ge V^\pi$，有限动作空间下 PI 必在寥寥数轮外层迭代内精确锁定 $\pi^*$！
- **修正策略迭代（Modified Policy Iteration, MPI）**：当状态数 $S$ 上万时，PI 每轮直接求逆 $(I - \gamma P^\pi)^{-1}$ 需要 `O(S^3)` 开销过于昂贵，而 VI 每轮只算 $1$ 步就改策略又略显急促；MPI 折中规定内层仅执行 $k$ 次近似期望扫描 $V \leftarrow (\mathcal{T}^\pi)^k V$ 便立即触发贪心改进——当 $k = 1$ 时退化为值迭代，当 $k \to \infty$ 时等价于策略迭代，二者统一在 Sutton 提出的**广义策略迭代（Generalized Policy Iteration, GPI）**双轨攀升几何图景下：

```text
          评估轨道: V -> V^pi (逼近当前策略真实账本)
                  ▲          ▲
                 /  \       /  \
  初始 (V_0, pi_0)   ▼     /    ▼     ──► 收敛交汇点 (V*, pi*)
                      改进轨道: pi -> greedy(Q) (挑出局部最优动作)
```

下面我们在 $4 \times 4$ **湿滑地面移动机器人网格**（起点 `0`，吸收终点 `15`，每走一步耗时惩罚 `-1.0`；车轮存在 `slip = 0.2` 侧滑——`80%` 概率按指令前进，各 `10%` 概率向左右垂直方向打滑，撞墙则停在原格白扣 `-1.0` 分）中手写验证 VI 与 PI：

```python
import numpy as np

def build_slippery_grid(size: int = 4, slip: float = 0.2):
    """构建带车轮侧滑扰动的 4x4 移动机器人网格转移张量 P(S,A,S) 与奖励 R(S,A)"""
    n_states, n_actions, goal = size * size, 4, size * size - 1
    P = np.zeros((n_states, n_actions, n_states), dtype=np.float64)
    R = np.full((n_states, n_actions), -1.0, dtype=np.float64)
    moves = [(-1, 0), (1, 0), (0, -1), (0, 1)]  # 0:上, 1:下, 2:左, 3:右
    for s in range(n_states):
        for a in range(n_actions):
            if s == goal:
                P[s, a, goal] = 1.0
                R[s, a] = 0.0
                continue
            perp = [2, 3] if a < 2 else [0, 1]
            branches = [(a, 1.0 - slip), (perp[0], slip / 2.0), (perp[1], slip / 2.0)]
            row, col = divmod(s, size)
            for act_real, prob in branches:
                dr, dc = moves[act_real]
                nr = int(np.clip(row + dr, 0, size - 1))
                nc = int(np.clip(col + dc, 0, size - 1))
                P[s, a, nr * size + nc] += prob
    return P, R

P, R = build_slippery_grid(size=4, slip=0.2)
gamma = 0.95

# 1. 值迭代 (Value Iteration): 反复应用贝尔曼最优算子 T*
V_vi = np.zeros(16, dtype=np.float64)
for vi_sweeps in range(1, 1000):
    Q_vi = R + gamma * np.einsum("san,n->sa", P, V_vi)
    V_next = np.max(Q_vi, axis=1)
    residual = float(np.max(np.abs(V_next - V_vi)))
    V_vi = V_next
    if residual <= 1e-10:
        break

# 2. 策略迭代 (Policy Iteration): 精确线性评估 (I - gamma P^pi) V = r^pi + 贪心改进
pi_det = np.zeros(16, dtype=int)
for pi_iters in range(1, 100):
    pi_prob = np.eye(4)[pi_det]                      # (16, 4) one-hot 策略矩阵
    P_pi = np.einsum("sa,san->sn", pi_prob, P)       # (16, 16) 状态马尔可夫转移阵
    r_pi = np.sum(pi_prob * R, axis=1)               # (16,) 期望单步奖励向量
    V_pi = np.linalg.solve(np.eye(16) - gamma * P_pi, r_pi)
    Q_pi = R + gamma * np.einsum("san,n->sa", P, V_pi)
    greedy_a = np.argmax(Q_pi, axis=1)
    # 数值容差内平局保持原动作，防止等价最优动作死循环震荡
    is_tied = np.isclose(Q_pi[np.arange(16), pi_det], np.max(Q_pi, axis=1), atol=1e-12)
    next_pi = np.where(is_tied, pi_det, greedy_a)
    if np.array_equal(next_pi, pi_det):
        break
    pi_det = next_pi

arrows = ["↑", "↓", "←", "→"]
print(f"VI 收敛扫描={vi_sweeps} 轮 | PI 策略改进={pi_iters} 轮 | 价值最大偏差={np.max(np.abs(V_vi - V_pi)):.2e}")
for r in range(4):
    v_str = " ".join(f"{V_vi[r*4+c]:6.2f}" for c in range(4))
    a_str = " ".join("G" if r*4+c == 15 else arrows[pi_det[r*4+c]] for c in range(4))
    print(f"Row {r}: [{v_str}]  最优动作: {a_str}")
```

运行输出：

```text
VI 收敛扫描=41 轮 | PI 策略改进=5 轮 | 价值最大偏差=9.58e-11
Row 0: [ -6.26  -5.46  -4.61  -3.80]  最优动作: ↓ → ↓ ↓
Row 1: [ -5.46  -4.59  -3.60  -2.63]  最优动作: ↓ ↓ ↓ ↓
Row 2: [ -4.61  -3.60  -2.51  -1.37]  最优动作: → → → ↓
Row 3: [ -3.80  -2.63  -1.37   0.00]  最优动作: → → → G
```

观察输出结果中的一个精妙物理细节：在无侧滑网格中，`(0, 2)` 与内陆格 `(1, 1)` 距终点曼哈顿距离同为 $4$ 步，价值理应完全相等；但在 `20%` 侧滑地面上，内陆格 `(1, 1)` 的最优价值 `-4.59` 显著优于贴墙格 `(0, 2)` 的 `-4.61`，因而 `(0, 2)` 果断选择向下 `↓` 切入内陆而非继续贴北墙向右走——因为贴墙行走时一旦向墙侧打滑就会原地撞墙浪费一整步，贝尔曼方程自动帮机器人算出了“远离墙壁防打滑”的几何裕度！

---

## 3. 无模型回合学习：蒙特卡洛（MC）、终止边界与重要性采样

### 3.1 逆序回报递推、First-Visit vs Every-Visit 与探索条件

真实机器人在沙地或草坪上行驶时，没人能提前写出精确的侧滑矩阵 $P(s' \mid s, a)$。**蒙特卡洛（Monte Carlo, MC）**方法彻底抛开转移模型，直接让机器人按策略完整跑完一条自然终止的回合轨迹 $(s_0, a_0, r_1, \dots, s_{T-1}, a_{T-1}, r_T, s_T)$，用样本均值逼近期望价值。

实现 MC 时必须严守三条工程纪律：
- **`O(T)` 逆序递推而非 `O(T^2)` 重复切片求和**：计算每个时间步的回报 $G_t$ 时，务必从回合末尾 $t = T - 1$ 向前执行 `G = r[t] + gamma * G`，单趟线性扫描即可算出全轨迹回报；
- **正向判别首次访问（First-Visit）与每次访问（Every-Visit）**：若同一回合内机器人在状态 `A` 绕圈经过了两次（如 `t=0` 与 `t=1`），**First-Visit MC** 只采集正向时间轴上**第一次**途经 `A` 的回报 $G_0$（各回合样本严格独立同分布，无偏且易于计算标准误），而 **Every-Visit MC** 把同回合所有途经 `A` 的回报一并纳入平均（有限样本下有轻微相关性偏差，但渐近一致）；
- **纯 MC 严禁把外部超时截断（`truncated`）当自然终止补零**：纯 MC 依赖直到物理终点（`terminated = True`）的完整回报链。若因探索率 $\varepsilon$ 太小导致策略陷入原地死循环、撞上外部步数上限被强行掐断，绝不能把尾巴当 $0$ 塞进均值，否则会严重扭曲估值！同时，为了在未知环境中评估所有动作（学 $Q^\pi(s, a)$ 而非仅学 $V^\pi(s)$），必须采用 **$\varepsilon$-贪心策略（$\varepsilon$-greedy）**：对 $K$ 个动作，最优动作赋予概率 $1 - \varepsilon + \frac{\varepsilon}{K}$，其余每个动作赋予 $\frac{\varepsilon}{K}$，确保已到达状态下的每个动作都有持续被探索的机会。

### 3.2 离策略重要性采样：普通 IS、逐决策 PDIS 与加权 WIS

假如我们手头有一批由人类安全员或高探索旧策略 $b(a \mid s)$（**行为策略 Behavior Policy**）采集的历史轨迹，想用它评估新策略 $\pi(a \mid s)$（**目标策略 Target Policy**）的真实表现，只要满足支撑集覆盖条件（凡 $\pi(a \mid s) > 0$ 处必有 $b(a \mid s) > 0$），就可以引入连乘似然比——**重要性采样比（Importance Sampling Ratio）**：

$$
\rho_{t:T-1} = \prod_{k=t}^{T-1} \frac{\pi(a_k \mid s_k)}{b(a_k \mid s_k)}
$$

围绕这一权重，衍生出三种在偏差与方差之间截然不同的离策略估计器：

| 估计器名称 | 单状态 $N$ 条轨迹估值公式 | 有限样本偏差 | 方差特征与物理机制 |
| :--- | :--- | :---: | :--- |
| **普通重要性采样 (Ordinary IS)** | $\frac{1}{N} \sum_{i=1}^N \rho_{0:T_i-1}^{(i)} G_0^{(i)}$ | **严格无偏** | 连乘权重随轨迹长度指数爆炸，方差极大 |
| **逐决策重要性采样 (Per-Decision IS)** | $\frac{1}{N} \sum_{i=1}^N \sum_{t=0}^{T_i-1} \gamma^t \rho_{0:t}^{(i)} r_{t+1}^{(i)}$ | **严格无偏** | 利用因果性：时刻 $t$ 的奖励绝不乘 $t$ 之后的未来动作比，有效剥离后缀噪声 |
| **加权重要性采样 (Weighted IS)** | $\frac{\sum_{i=1}^N \rho_{0:T_i-1}^{(i)} G_0^{(i)}}{\sum_{i=1}^N \rho_{0:T_i-1}^{(i)}}$ | 有限样本有偏（渐近一致） | 权重自归一化在 $[0, 1]$ 内，大幅压低极端大权重引发的方差失控 |

我们用一段自包含 NumPy 脚本同时核验 First/Every-Visit 差异以及三种 IS 估计器的跨随机种子方差表现：

```python
import numpy as np

def compute_returns_backward(rewards: list[float], gamma: float) -> np.ndarray:
    """O(T) 线性时间逆序递推整条轨迹的折扣回报 G_t = r_{t+1} + gamma * G_{t+1}"""
    G = 0.0
    out = np.zeros(len(rewards), dtype=np.float64)
    for t in range(len(rewards) - 1, -1, -1):
        G = rewards[t] + gamma * G
        out[t] = G
    return out

# 1. 同一轨迹内多次访问状态 A 的 First-Visit vs Every-Visit 核对
states_demo = ["A", "A", "B"]
rets_demo = compute_returns_backward([1.0, 2.0, 4.0], gamma=0.5)
first_visit_A = rets_demo[0]                   # 正向首次遇到 A (t=0)
every_visit_A = float(np.mean(rets_demo[:2]))  # 正向所有 A 访问均值 (t=0, t=1)
print(f"逐步回报序列 G_t={rets_demo.tolist()} | First-Visit(A)={first_visit_A:.2f} | Every-Visit(A)={every_visit_A:.2f}")

# 2. 离策略重要性采样三估计器 (Ordinary IS / Per-Decision IS / Weighted IS) 对照
# 3步走廊: 目标策略 pi 每次以 0.9 选右(奖励+1, 末步+2), 行为策略 b 均匀 0.5/0.5 探索(选左得0分终止)
gamma_is = 0.9
true_v = 0.9 * (1.0 + gamma_is * 0.9 * (1.0 + gamma_is * 0.9 * 2.0))

def eval_off_policy_is(n_episodes: int = 200, seed: int = 0):
    rng = np.random.default_rng(seed)
    ord_list, pdis_list, weights, w_returns = [], [], [], []
    for _ in range(n_episodes):
        traj = []
        for step_k in range(3):
            a = int(rng.integers(2))  # b(a|s) = 0.5
            r = (2.0 if step_k == 2 else 1.0) if a == 1 else 0.0
            traj.append((a, r))
            if a == 0:
                break
        G = sum((gamma_is ** t) * r for t, (_, r) in enumerate(traj))
        rho_full, pdis_val = 1.0, 0.0
        for t, (a, r) in enumerate(traj):
            pi_prob = 0.9 if a == 1 else 0.1
            rho_full *= pi_prob / 0.5
            pdis_val += (gamma_is ** t) * rho_full * r
        ord_list.append(rho_full * G)
        pdis_list.append(pdis_val)
        weights.append(rho_full)
        w_returns.append(rho_full * G)
    wis = sum(w_returns) / sum(weights)
    return float(np.mean(ord_list)), float(np.mean(pdis_list)), float(wis)

estimates = np.array([eval_off_policy_is(200, sd) for sd in range(60)])
means, stds = estimates.mean(axis=0), estimates.std(axis=0, ddof=1)
print(f"解析真值 V^pi = {true_v:.4f}")
print(f"Ordinary IS     : 均值={means[0]:.4f} | 跨种子标准差={stds[0]:.4f}")
print(f"Per-Decision IS : 均值={means[1]:.4f} | 跨种子标准差={stds[1]:.4f}")
print(f"Weighted IS     : 均值={means[2]:.4f} | 跨种子标准差={stds[2]:.4f}")
```

运行输出：

```text
逐步回报序列 G_t=[3.0, 4.0, 4.0] | First-Visit(A)=3.00 | Every-Visit(A)=3.50
解析真值 V^pi = 2.8100
Ordinary IS     : 均值=2.8577 | 跨种子标准差=0.5760
Per-Decision IS : 均值=2.8423 | 跨种子标准差=0.3938
Weighted IS     : 均值=2.7996 | 跨种子标准差=0.1409
```

结果清晰印证了理论：短短 $3$ 步之内，因果剥离后缀噪声的 PDIS 就将标准差从 `0.5760` 压到了 `0.3938`，而自归一化的 Weighted IS 更将标准差进一步压缩了四倍至 `0.1409`！这也解释了为什么在长回合连续机器人任务中，直接把几十步动作概率连乘的纯轨迹级 IS 几乎无法工作，必须迈向单步自举的**时序差分（TD）**方法。

---

## 4. 时序差分（TD）全谱系与最大化正偏差解耦

### 4.1 从 TD(0) 到 SARSA、Expected SARSA 与 Q-Learning

**时序差分（Temporal-Difference, TD）**融合了蒙特卡洛“免模型直接采样”与动态规划“用下一状态当前估值自举（Bootstrapping）”的双重优势：每迈出一步拿到 $(s_t, a_t, r_{t+1}, s_{t+1})$，无需苦等回合收尾，立刻原地计算一步更新：

$$
Q(s_t, a_t) \leftarrow Q(s_t, a_t) + \alpha \big[ y_t - Q(s_t, a_t) \big]
$$

当 $s_{t+1}$ 为物理终止态（`terminated = True`）时，三种控制算法的靶心统一退化为 $y_t = r_{t+1}$；而在非终止中间步，如何估算 $s_{t+1}$ 的未来价值决定了算法的灵魂：
- **SARSA（同策略 On-policy）**：机器人在 $s_{t+1}$ 按当前带探索策略（如 $\varepsilon$-greedy）真实抽出下一步动作 $a_{t+1}$，令靶心 $y_t^{\text{SARSA}} = r_{t+1} + \gamma Q(s_{t+1}, a_{t+1})$，并在下一步确实执行这个 $a_{t+1}$；
- **Expected SARSA（同/异策略通用）**：不再单抽一个 $a_{t+1}$ 蒙受采样抖动，而是直接按策略概率对所有后继动作求精确加权期望 $y_t^{\text{Exp}} = r_{t+1} + \gamma \sum_{a'} \pi(a' \mid s_{t+1}) Q(s_{t+1}, a')$，消除了选动作一步的采样方差；
- **Q-Learning（异策略 Off-policy）**：无论行为策略下一步会不会抽风乱走，算账时一律假设从 $s_{t+1}$ 起永远执行完美贪心动作，$y_t^{\text{QL}} = r_{t+1} + \gamma \max_{a'} Q(s_{t+1}, a')$。

不妨用**“悬崖边的微醺行者”隐喻**牢记 SARSA 与 Q-Learning 的天壤之别：假设你每隔 $10$ 步就会因微醺（$\varepsilon = 0.1$ 随机探索，或底层电机执行噪声）随机踉跄一步。**Q-Learning 像一位绝对自信的规划师**——它在地图上画路线时假设自己下一步必定滴酒不沾、步步精准（$\max_{a'}$），于是把最优路线紧贴万丈悬崖边画成笔直捷径，结果在真实微醺行走（训练探索期）时频频失足坠崖；而 **SARSA 像一位有自知之明的行者**——它诚实地把“我自己有 $10\%$ 概率乱迈步”的风险写进了价值账本，发现悬崖边一格的真实期望价值极低，于是主动往内陆退开两排，绕出一条虽然多花四步、但哪怕微醺踉跄也绝不会掉下悬崖的安全大道！

### 4.2 赢家诅咒与 Double Q-Learning 交叉估值

Q-Learning 靶心中的 $\max_{a'} \hat{Q}(s', a')$ 暗藏着一个著名的统计学陷阱——**最大化正偏差（Maximization Bias）**，在经济学拍卖理论中也称**“赢家诅咒（Winner's Curse）”**。假设某古董真实价值为 $0$ 元，$8$ 位独立竞拍人的估价都带有零均值随机误差 $\hat{Q}_a \sim \mathcal{N}(0, 2^2)$。虽然每位竞拍人平均来看都不偏不倚（$\max_a \mathbb{E}[\hat{Q}_a] = 0$），但如果你每次都挑**出价最高的那个人**成交，由凸函数琴生不等式（Jensen's Inequality）可知，最大值的期望严格大于期望的最大值：

$$
\mathbb{E}\!\left[\max_{a \in \mathcal{A}} \hat{Q}(s', a)\right] \ge \max_{a \in \mathcal{A}} \mathbb{E}\!\left[\hat{Q}(s', a)\right]
$$

原因很简单：“同一套带噪估值既当裁判挑冠军，又当会计给冠军估分”，必然专门挑中正向噪声最大的幸运儿！Hado van Hasselt 提出的 **Double Q-Learning** 给出了极简而优雅的药方——维护两张独立更新的价值表 $Q_A$ 与 $Q_B$，每次抛硬币随机择一更新（例如更新 $Q_A$ 时，**由 $Q_A$ 负责挑出最优动作下标 $a^* = \arg\max_{a'} Q_A(s', a')$，但交由另一张独立表 $Q_B(s', a^*)$ 来客观打分**）：

$$
y_t^{\text{Double-Q}} = r_{t+1} + \gamma Q_B\!\Big(s_{t+1},\, \arg\max_{a'} Q_A(s_{t+1}, a')\Big)
$$

我们用 $12$ 行 NumPy 代码亲眼见证“赢家诅咒”的幅度与双表解耦的立竿见影效果：

```python
import numpy as np

rng_mb = np.random.default_rng(2026)
# 8 个动作真实期望价值全为 0.0，每次观测带零均值高斯噪声 N(0, 2.0^2)
Q_table_A = rng_mb.normal(loc=0.0, scale=2.0, size=(20000, 8))
Q_table_B = rng_mb.normal(loc=0.0, scale=2.0, size=(20000, 8))

single_max_est = np.max(Q_table_A, axis=1)                   # 同一张表既挑最大又打分
best_actions_A = np.argmax(Q_table_A, axis=1)                # 表 A 负责挑动作 a*
double_q_est = Q_table_B[np.arange(20000), best_actions_A]   # 独立表 B 负责客观估分
print(f"真实最优价值 max_a Q*(a) = 0.0000")
print(f"单表 max Q_A(a) 期望均值 = {single_max_est.mean():+.4f} (显著正偏!)")
print(f"双表 Q_B(argmax Q_A) 均值 = {double_q_est.mean():+.4f} (消除偏差!)")
```

运行输出：

```text
真实最优价值 max_a Q*(a) = 0.0000
单表 max Q_A(a) 期望均值 = +2.8456 (显著正偏!)
双表 Q_B(argmax Q_A) 均值 = +0.0255 (消除偏差!)
```

明明所有动作真值都是 `0.0000`，单表取最大值竟凭空虚构出了 `+2.8456` 的巨额虚假高分！一旦将选动作与估分拆给两张独立表，期望偏差瞬间跌回接近零的 `+0.0255`——这一思想直接催生了下一章的 Double DQN 与连续控制霸主 TD3/SAC 的双 Critic 最小截断机制。

---

## 5. 具身微核实战：带横风与悬崖陷阱的移动机器人路径博弈

现在我们将本章所学融会贯通，构建一个极具代表性的 **$5 \times 10$ 带横风走廊与悬崖陷阱的移动机器人导航环境（`UpwindCliffRobotEnv`）**：
- 机器人从左下角起点 `S = (4, 0)` 出发前往右下角充电桩 `G = (4, 9)`，每正常移动一步耗电奖励 `-1.0`；
- 底部第 $4$ 行中间 `8` 格 `(4, 1)..(4, 8)` 是深不见底的采矿悬崖 `X`：一旦踏入，触发重罚 `-100.0` 并被救援吊车重置回起点 `S`，**注意此时回合并未终止（`terminated = False`），机器人必须继续走完本轮任务**；
- 中段第 `3..6` 列走廊还吹拂着概率 `25%` 的北向阵风（随机将机器人向上吹偏 $1$ 格）。

我们在完全相同的探索率 $\varepsilon = 0.10$、步长 $\alpha = 0.25$、折扣 $\gamma = 0.99$ 与 $2500$ 回合交互预算下，同台竞技 **SARSA**、**Expected SARSA** 与 **Q-Learning**，并直接将学到的导航路线渲染在终端地图上：

```python
import numpy as np

class UpwindCliffRobotEnv:
    """5x10 带北向横风走廊与底部悬崖陷阱的移动机器人网格世界"""
    def __init__(self, wind_prob: float = 0.25):
        self.H, self.W = 5, 10
        self.start, self.goal = (4, 0), (4, 9)
        self.wind_cols = {3, 4, 5, 6}
        self.wind_prob = wind_prob
        self.moves = [(-1, 0), (1, 0), (0, -1), (0, 1)]  # 上, 下, 左, 右

    def step(self, s: int, a: int, rng: np.random.Generator):
        r, c = divmod(s, self.W)
        if (r, c) == self.goal:
            return s, 0.0, True
        dr, dc = self.moves[a]
        nr = int(np.clip(r + dr, 0, self.H - 1))
        nc = int(np.clip(c + dc, 0, self.W - 1))
        # 中段走廊存在北向阵风，有概率将机器人向上吹偏 1 格
        if c in self.wind_cols and rng.random() < self.wind_prob:
            nr = int(np.clip(nr - 1, 0, self.H - 1))
        # 底部第 4 行 (除起点与终点外) 为万丈悬崖: 扣 100 分并弹回起点，回合继续!
        if nr == self.H - 1 and 1 <= nc <= self.W - 2:
            return self.start[0] * self.W + self.start[1], -100.0, False
        terminated = (nr, nc) == self.goal
        return nr * self.W + nc, -1.0, terminated

def train_td_robot(algo: str, episodes: int = 2500, eps: float = 0.10, alpha: float = 0.25, gamma: float = 0.99):
    rng = np.random.default_rng(42)
    env = UpwindCliffRobotEnv(wind_prob=0.25)
    Q = np.zeros((env.H * env.W, 4), dtype=np.float64)
    ep_returns, cliff_falls = [], 0

    def eps_greedy(st: int) -> int:
        if rng.random() < eps:
            return int(rng.integers(4))
        best = np.flatnonzero(Q[st] == Q[st].max())
        return int(rng.choice(best))

    for _ in range(episodes):
        s = env.start[0] * env.W + env.start[1]
        a = eps_greedy(s)
        total_r = 0.0
        for _ in range(300):
            ns, r, term = env.step(s, a, rng)
            cliff_falls += int(r == -100.0)
            total_r += r
            if term:
                Q[s, a] += alpha * (r - Q[s, a])
                break
            na = eps_greedy(ns)
            if algo == "sarsa":
                next_v = Q[ns, na]
            elif algo == "expected_sarsa":
                probs = np.full(4, eps / 4.0)
                best = np.flatnonzero(Q[ns] == Q[ns].max())
                probs[best] += (1.0 - eps) / len(best)
                next_v = float(probs @ Q[ns])
            else:
                next_v = float(np.max(Q[ns]))
            Q[s, a] += alpha * (r + gamma * next_v - Q[s, a])
            s, a = ns, na
        ep_returns.append(total_r)

    # 在无随机阵风的名义环境下提取学到的贪心导航轨迹
    nom_env = UpwindCliffRobotEnv(wind_prob=0.0)
    s = nom_env.start[0] * nom_env.W + nom_env.start[1]
    path = [divmod(s, nom_env.W)]
    for _ in range(40):
        s, _, term = nom_env.step(s, int(np.argmax(Q[s])), rng)
        path.append(divmod(s, nom_env.W))
        if term:
            break
    return Q, float(np.mean(ep_returns[-500:])), cliff_falls, path

results = {}
for name in ["sarsa", "expected_sarsa", "q_learning"]:
    Q_learned, mean_ret, falls, path = train_td_robot(name)
    results[name] = path
    print(f"{name:14s} | 训练末500回合均分={mean_ret:6.2f} | 探索期总坠崖={falls:4d}次 | 贪心步数={len(path)-1:2d}")

# 绘制 SARSA (o: 保守内陆绕行) 与 Q-Learning (*: 贴悬崖最短路) 的名义轨迹叠加图
canvas = [["." for _ in range(10)] for _ in range(5)]
for c in range(1, 9):
    canvas[4][c] = "X"
for r, c in results["sarsa"]:
    canvas[r][c] = "o"
for r, c in results["q_learning"]:
    canvas[r][c] = "*" if canvas[r][c] == "." else ("@" if canvas[r][c] == "o" else canvas[r][c])
canvas[4][0], canvas[4][9] = "S", "G"
print("\n轨迹对比图 (S:起点 G:终点 X:悬崖 o:SARSA绕远避险 *:Q-Learning贴崖捷径 @:重合):")
for r in range(5):
    print("  " + " ".join(canvas[r]))
```

运行输出：

```text
sarsa          | 训练末500回合均分=-21.27 | 探索期总坠崖= 115次 | 贪心步数=15
expected_sarsa | 训练末500回合均分=-18.25 | 探索期总坠崖= 103次 | 贪心步数=13
q_learning     | 训练末500回合均分=-38.48 | 探索期总坠崖= 466次 | 贪心步数=11

轨迹对比图 (S:起点 G:终点 X:悬崖 o:SARSA绕远避险 *:Q-Learning贴崖捷径 @:重合):
  . . . . . . . . . .
  o o o o o o o o o .
  o . . . . . . . o o
  @ * * * * * * * * @
  S X X X X X X X X G
```

这幅终端字符地图把同策略与异策略的物理品格展现得淋漓尽致：
1. **Q-Learning（`*` 路径）**坚定不移地贴着悬崖正上方的第 $3$ 行横穿全场，拿下了全场最短的 `11` 步理论最优贪心路径；但代价是在在线探索期间足足摔下悬崖 **`466` 次**，末段在线平均得分低至 `-38.48`；
2. **SARSA（`o` 路径）**一出门就连跨三行爬升至远离悬崖的第 $1$ 行内陆走廊，绕行 `15` 步稳稳抵达 `G`，坠崖次数锐减四倍至 `115` 次，在线训练均分大幅提升至 `-21.27`；
3. **Expected SARSA** 则凭借解析期望消除了单步抽动作的偶发惊吓，折中走在第 $2$ 行（`13` 步），斩获了全场最高的在线均分 `-18.25` 与最低的 `103` 次坠崖！

---

## 6. 具身连接点：从本章通往机器人技术栈

- **湿滑网格贝尔曼规划 → 移动机器人代价地图（Costmap）与膨胀层导航**：第 2.2 节与第 5 节中“因侧滑或探索噪声主动远离墙壁与悬崖”的现象，对应真实轮式/足式机器人导航栈（如 ROS 2 Nav2）中的障碍物膨胀半径（Inflation Layer）与风险感知规划，详见 [ROS 2、DDS 通信与实时控制架构](../../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md)。
- **SARSA 同策略风险内化 → 域随机化（Domain Randomization）下的鲁棒运动策略**：真机电机永远存在齿隙、延迟与地面打滑，训练中加入动作噪声与摩擦随机化并用同策略算法（如 PPO）优化，本质上正是让策略像 SARSA 一样主动留出防摔安全裕度，详见 [强化学习运动控制：PPO 与 AMP](../../embodied-core/12-RL-Locomotion-PPO-RMA-and-AMP.md) 与 [遥操作数据采集与 Sim2Real 部署](../../embodied-core/13-Whole-Body-Teleop-and-Sim2Real-Safety.md)。
- **从离散 Q 表遭遇“维度灾难” → 神经网络连续函数近似**：本章 $5 \times 10$ 网格仅有 $50$ 个状态，数组 `Q[50, 4]` 轻松装入内存；但一台 $12$ 自由度四足机器人的连续状态向量 $s \in \mathbb{R}^{48}$ 哪怕每维只粗糙切分 $10$ 格，总状态数也将高达 $10^{48}$（接近地球原子总数的水平！），而且相邻网格之间毫无泛化能力。如何用深度神经网络取代大表并驯服随之而来的发散危机，正是下一章 [深度价值与策略梯度实践](./23-深度价值与策略梯度实践.md) 的核心命题。
- **动态规划树搜索扩展 → 具身世界模型与蒙特卡洛树搜索（MCTS）**：当机器人在潜空间学得可微环境模型 $\hat{P}(z' \mid z, a)$ 后，即可将本章的值迭代思想推广为在线局部规划（如 MuZero / TD-MPC2），详见 [强化学习进阶与世界模型](./15-强化学习进阶与世界模型.md)。

---

## 7. 常见误区

- **在到达终止型任务中随意给每步奖励加上正常数（如为防负数把 `-1` 改成 `+1`）**：这会把“尽快冲线”彻底篡改为“在终点旁无限刷步数赚正分”，修改奖励偏移前必须核查回合长度是否可变。
- **把 `Q` 表全零初始化误认为永远是“中性无偏初值”**：在每步奖励为 `-1` 的迷宫中，真实最优价值全为负数（如 `-6`），此时全 `0.0` 初值实际上是强烈的**乐观初始化（Optimistic Initialization）**，会驱使智能体在早期把所有没走过的格子挨个试探一遍；反之在全正奖励任务中，全零初值则是保守悲观初值。
- **把连续传感器读数简单 `round(obs, 1)` 四舍五入拼成字典键跑表格 Q-Learning**：粗糙分箱会把物理动力学截然不同的状态强行捏合为同一个键，引发严重的**状态混叠（State Aliasing）**破坏马尔可夫性；分箱过细又会让绝大多数格子终生访问次数为零。
- **在固定探索率 $\varepsilon = 0.1$ 下发现 SARSA 的 $Q$ 表与精确最优 $Q^*$ 有差距就断定代码写错了**：固定 $\varepsilon > 0$ 时，SARSA 收敛的目标本来就是带探索策略的价值 $Q^{\pi_\varepsilon}$ 而非贪心最优 $Q^*$；唯有满足 **GLIE 条件**（所有状态动作对被无限次访问，且探索率渐近退火 $\varepsilon_t \to 0$）时，SARSA 才会渐近收敛至 $Q^*$。

---

## 小结

- 有限 MDP 由 $(\mathcal{S}, \mathcal{A}, P, R, \gamma)$ 严格定义，马尔可夫状态必须包含影响未来转移与奖励的全部充分信息（有限时域任务须显式纳入剩余时钟），且变长回合任务对奖励常数平移敏感。
- 已知环境模型时，贝尔曼期望算子通过线性方程组 $(I - \gamma P^\pi) V^\pi = r^\pi$ 精确评估策略，贝尔曼最优算子凭借无穷范数 $\gamma$-压缩映射性质保证值迭代与策略迭代收敛到唯一 $V^*$，且真实误差受 $\frac{\|\mathcal{T}^* V - V\|_\infty}{1 - \gamma}$ 严格约束。
- 未知环境模型时，蒙特卡洛方法沿完整终止轨迹逆序递推回报（区分 First-Visit 与 Every-Visit），离策略评估借助重要性采样比修正分布偏移，其中 PDIS 与加权 IS 能显著缓解连乘方差爆炸。
- 时序差分方法实现单步自举更新：**SARSA** 同策略评估真实带噪行为故主动绕远避开悬崖，**Q-Learning** 异策略直指 $\max_{a'}$ 最短路但探索期风险高，**Double Q-Learning** 通过双表解耦“选动作”与“估价值”消除了最大化正偏差。

---

## 练习与参考答案

1. **在 $4 \times 4$ 无滑动确定性网格中，每走一步奖励为 `-1`，最短 6 步到达终点（到达后终止）。当折扣因子 $\gamma = 0.99$ 时，起点的最优折扣状态价值 $V^*(s_0)$ 是 `-6` 吗？如果某次值迭代停止时贝尔曼残差 $\|\mathcal{T}^* V - V\|_\infty = 10^{-4}$，此时 $V$ 与真值 $V^*$ 的最大误差上界是多少？**
   - **参考答案**：不是 `-6`。`-6` 是未折扣（$\gamma = 1$）累积回报；当 $\gamma = 0.99$ 时，$V^*(s_0) = -\sum_{k=0}^5 0.99^k = -\frac{1 - 0.99^6}{1 - 0.99} \approx -5.8520$。由压缩映射残差界公式，最大误差上界为 $\frac{10^{-4}}{1 - 0.99} = 10^{-2} = 0.01$。
2. **在第 2.2 节的对称侧滑环境（`slip = 0.2`：直行概率 `0.8`，左右垂直侧滑各 `0.1`）中，如果机器人采取四个方向等概率 `0.25` 的均匀随机策略 $\pi_{\text{unif}}$，它的状态价值 $V^{\pi_{\text{unif}}}$ 与完全无侧滑（`slip = 0.0`）时相比会变差吗？为什么？**
   - **参考答案**：**完全不变**！因为在每个状态下对四个等概率动作（各 `0.25`）求平均时，每个真实移动方向获得的合成概率为 $0.25 \times 0.8 + 0.25 \times 0.1 + 0.25 \times 0.1 = 0.25$，即对称侧滑在均匀随机策略下诱导出的状态转移矩阵 $P^{\pi_{\text{unif}}}$ 与无侧滑时逐元素恒等，故线性方程组解出的 $V^{\pi_{\text{unif}}}$ 分毫不差。
3. **假设机器人在一段完整回合中依次经历了状态序列 `A -> A -> B -> 终点`，三步即时奖励分别为 `[1.0, 2.0, 4.0]`，折扣因子 $\gamma = 0.5$。请手算各步回报 $[G_0, G_1, G_2]$，以及状态 `A` 的 First-Visit MC 估值与 Every-Visit MC 估值。**
   - **参考答案**：从末尾逆序递推：$G_2 = 4.0$，$G_1 = 2.0 + 0.5 \times 4.0 = 4.0$，$G_0 = 1.0 + 0.5 \times 4.0 = 3.0$。正向扫描状态序列时，`t = 0` 是状态 `A` 的首次访问，故 First-Visit 估值为 $G_0 = 3.0$；Every-Visit 对 `t = 0` 与 `t = 1` 两次访问求平均，估值为 $\frac{3.0 + 4.0}{2} = 3.5$。
4. **在悬崖行走环境中，如果在训练完成后将探索率彻底关闭（令部署期 $\varepsilon = 0$，且地面干燥无风无打滑），SARSA 学出的策略和 Q-Learning 学出的策略谁走得更快？如果真机电机始终存在 `10%` 不可消除的打滑噪声呢？**
   - **参考答案**：在零噪声理想贪心部署（$\varepsilon = 0$ 且无风无滑）下，**Q-Learning** 走得更快（紧贴悬崖仅需 `11` 步，而训练期带探索学出的 SARSA 绕行内陆需 `15` 步）；但如果真机底层始终存在 `10%` 不可消除的随机打滑噪声，这个物理噪声等价于永久存在的探索扰动，贴悬崖走的 Q-Learning 策略会在部署期频繁坠崖重罚，而把 `10%` 扰动风险算进账本的 **SARSA** 策略反而拥有远高于 Q-Learning 的真实期望回报与硬件安全性。

---

## 参考与来源

- Richard S. Sutton, Andrew G. Barto, *Reinforcement Learning: An Introduction (2nd Edition)*, MIT Press, 2018（第 3–6 章：有限 MDP、动态规划、蒙特卡洛重要性采样与 Cliff Walking 经典对照，[公开主页](http://incompleteideas.net/book/the-book-2nd.html)）
- Christopher J. C. H. Watkins, Peter Dayan, *Q-learning*, Machine Learning, 1992（表格型异策略 Q-Learning 收敛性奠基证明）
- Hado van Hasselt, *Double Q-learning*, NeurIPS, 2010（最大化正偏差的统计根源与双估计器交叉评估原论文）
- Harm van Seijen et al., *A Theoretical and Empirical Analysis of Expected Sarsa*, IEEE ADPRL, 2009（Expected SARSA 零额外采样方差证明与收敛分析）
- Martin L. Puterman, *Markov Decision Processes: Discrete Stochastic Dynamic Programming*, Wiley, 1994（压缩映射算子、策略迭代与修正策略迭代严谨泛函分析经典）
