# 06 · 最优控制与轨迹生成：时间最优样条、LQR、MPC 与全身控制（WBC）

> **学习目标**：理解阶跃目标指令破坏减速器寿命的物理根源，独立推导**三次与五次多项式最小冲击（Minimum-Jerk）轨迹**及梯形/S 型加减速规划；跨越手工盲调 PID 的局限，从二次型代价函数与贝尔曼动态规划推导**线性二次型调节器（LQR）**与离散黎卡提方程（DARE），用布莱森法则（Bryson's Rule）科学定参；深入掌握**模型预测控制（MPC）**的滚动时域凸二次规划（QP）内核（含电机扭矩限幅与足底摩擦锥不等式约束），贯通浮动基人形/四足**分层全身控制（WBC）**，并建立经典模型控制与深度强化学习（RL）的融合全局观。

> **前置建议**：建议先完成 [04 · 刚体多体动力学、转子反射惯量与 URDF / Xacro / MJCF 建模](./04-Rigid-Body-Dynamics-and-URDF-MJCF.md) 与 [05 · 机器人经典反馈控制：串级 PID、重力前馈与笛卡尔阻抗柔顺控制](./05-Classical-PID-Feedforward-and-Impedance.md)；凸优化与二次规划概念可参考 [03 · 数值优化、蒙特卡洛与采样](../ai-foundations/03-数值优化-蒙特卡洛与采样.md) 及 [07 · 优化方法与凸性条件](../ai-foundations/数学与数值计算专题/07-优化方法与凸性条件.md)。

---

## 1. 为什么直接下发阶跃目标角 `q_target` 会把减速器震出内伤？

在上一章 [05 · 机器人经典反馈控制：串级 PID、重力前馈与笛卡尔阻抗柔顺控制](./05-Classical-PID-Feedforward-and-Impedance.md) 中，我们已经造出了优秀的底层跟踪器 $\tau = K_p(q_d - q) + K_d(\dot{q}_d - \dot{q}) + \tau_{\text{ff}}$。很多刚上手真机的同学迫不及待地写下一行测试代码：`robot.set_target_angle(1.57)`——让静止在 $0\,\text{rad}$ 的机械臂瞬间跳变目标到 $90^\circ$。

下一秒，实验台发出一声沉闷的“哐当”巨响：机械臂根部猛烈一颤，电机峰值电流瞬间顶格报警，连固定底座的铝合金桌面都跟着晃了三晃！

### 1.1 身体实验：伸手端高脚酒杯与神经科学的“最小加加速度定律”

请观察你自己的右手伸向桌上一只水晶高脚杯的自然动作：你的手指绝不会在 $t = 0$ 那一毫秒以最大爆发力弹射起步，也不会在碰到杯柄前一毫秒才急踩刹车；相反，手掌速度呈现出一条极其优雅对称的**钟形曲线（Bell-Shaped Velocity Profile）**——起步如羽毛轻扬，中段果断加速巡航，临近杯壁时加速度与速度如潮水退去般平滑归零。

1985 年，认知神经科学家 Tamar Flash 与控制大师 Neville Hogan 通过大量人体运动捕捉实验揭开了这一生物演化奇迹：人类中枢神经系统在规划伸手轨迹时，本能地在最小化位置的三阶导数——**加加速度（Jerk, $j(t) = \dddot{x}(t)$，即加速度的变化率 / 机械冲击度）**的积分平方和：

$$J_{\text{jerk}} = \frac{1}{2}\int_0^T \|\dddot{x}(t)\|_2^2\,dt$$

而在工程上，如果你直接塞给控制器一个不连续的阶跃阶梯指令，理论上在 $t=0$ 处请求了无穷大的速度 $\delta(t)$、无穷大的加速度与无穷大的冲击度 Jerk！这不仅让电机在第一毫秒就撞死在扭矩饱和墙上沦为失控开环，还会像铁锤敲钟一样激起谐波减速器柔轮与细长连杆的高频结构扭转共振。因此，在高层目标点与底层伺服环之间，必须站着一位把粗糙离散路点雕刻为光滑时变曲线 $\big(q_d(t), \dot{q}_d(t), \ddot{q}_d(t)\big)$ 的**轨迹生成器（Trajectory Generator）**。

---

## 2. 丝滑运动的数学雕刻刀：多项式样条与限冲击速度规划

### 2.1 三次样条的隐患 vs 五次多项式零冲击轨迹（Quintic Spline）

设关节需在总时长 $T > 0$ 内从起点状态 $(q_0, \dot{q}_0, \ddot{q}_0)$ 平滑运动到终点状态 $(q_f, \dot{q}_f, \ddot{q}_f)$：
- **三次多项式（Cubic Polynomial，$q(t) = a_0 + a_1 t + a_2 t^2 + a_3 t^3$）**：只有 $4$ 个待定系数，只能约束起止**位置与速度** $(q_0, \dot{q}_0, q_f, \dot{q}_f)$，无法令起止加速度为零！在 $t = 0^+$ 启动瞬间，加速度从 $0$ 突跳到 $2a_2 \neq 0$，对应前馈力矩 $M(q)\ddot{q}_d$ 发生阶跃跳变，高速重载下仍会产生明显的齿轮敲击感。
- **五次多项式（Quintic Polynomial，最小冲击解析最优解！）**：变分法严格证明，最小化上方人类伸手冲击泛函 $\int_0^T \dddot{q}(t)^2 dt$ 的欧拉—拉格朗日极值方程正是六阶导数为零 $q^{(6)}(t) = 0$——其唯一解恰恰是拥有 **$6$ 个独立系数**的五次多项式：

$$q(t) = a_0 + a_1 t + a_2 t^2 + a_3 t^3 + a_4 t^4 + a_5 t^5, \qquad t \in [0, T]$$

当起止时刻均为静止零冲击状态（$\dot{q}_0 = \ddot{q}_0 = \dot{q}_f = \ddot{q}_f = 0$）时，引入无量纲归一化时间 $\tau = \frac{t}{T} \in [0, 1]$，联立 $6$ 个边界条件可一步解出机器人学出镜率最高的**五次时间缩放母函数 $s(\tau)$**：

$$q(t) = q_0 + (q_f - q_0)\,s(\tau), \qquad s(\tau) = 10\tau^3 - 15\tau^4 + 6\tau^5$$

对时间 $t$ 连续求导两次，立即得到处处光滑且两端严格归零的参考速度与参考加速度：

$$\dot{q}(t) = \frac{q_f - q_0}{T}\Big(30\tau^2 - 60\tau^3 + 30\tau^4\Big), \qquad \ddot{q}(t) = \frac{q_f - q_0}{T^2}\Big(60\tau - 180\tau^2 + 120\tau^3\Big)$$

观察中点 $\tau = 0.5$ 与极值点可知：五次样条的峰值速度为平均速度的 **$1.875$ 倍**（$|\dot{q}|_{\max} = \frac{15 |q_f - q_0|}{8 T}$），峰值加速度发生在 $\tau = \frac{1}{2} \pm \frac{\sqrt{3}}{6}$ 处，大小为 **$|\ddot{q}|_{\max} = \frac{10 |q_f - q_0|}{\sqrt{3}\, T^2} \approx \frac{5.7735 |q_f - q_0|}{T^2}$**！只要根据电机手册的最大转速 $\dot{q}_{\max}$ 与最大角加速度 $\ddot{q}_{\max}$ 反推最小安全耗时 $T_{\min} = \max\!\left(\frac{1.875 |\Delta q|}{\dot{q}_{\max}},\; \sqrt{\frac{5.7735 |\Delta q|}{\ddot{q}_{\max}}}\right)$，就能从源头保证参考轨迹永不越界！

### 2.2 工业点到点速度规划对比：梯形、七段 S 型与路径时间最优（TOPP-RA）

对于长距离搬运任务，五次多项式只在正中间一瞬摸到最高速，未能充分利用电机的恒速巡航区间。工业运动控制卡通常结合以下规划范式：

```text
  速度 dq(t)
    ▲      [梯形速度规划 Trapezoidal]                     [七段 S 型限冲击规划 S-Curve / Jerk-Limited]
    │         __________________                           . - ~ ~ ~ ~ ~ ~ - .
 v_max ───── /                  \                        / '                 ' \
    │       /                    \                      /                       \
    │      /  (拐角处加速度突变！) \                   .'  (所有拐角圆滑相切,      '.
    └─────●────────────────────────●──► t           ─●───── 加速度连续无冲击！) ─────●──► t
```

| 轨迹生成方法 | 连续性阶数 | 核心适用场景与优缺点 |
| :--- | :---: | :--- |
| **阶跃指令（Step）** | $C^{-1}$（位置跳变） | **严禁直接用于大跨度真机运动**；仅限微米级步进微调 |
| **三次多项式样条（Cubic）** | $C^1$（位置/速度连续，多段拼接 $C^2$） | 多路点过点插值轻量快捷，但单段起止点存在加速度跳变 |
| **五次多项式（Quintic）** | **$C^2$（位置/速度/加速度全连续）** | 灵巧操作、足式摆动腿抬落足轨迹首选，表达式极简且起止零冲击 |
| **七段 S 型（Jerk-Limited）** | **$C^2$（严格限幅 $|v|, |a|, |j|$）** | 工业长行程高速点位运动主力，最大化匀速巡航段以缩短节拍时间 |
| **路径时间最优（TOPP-RA）** | $C^1 / C^2$ 沿几何曲线 | 已知避障几何路径 $q(s)$，在满足全动力学扭矩包络 $|\tau(s,\dot{s},\ddot{s})|\le \tau_{\max}$ 下用凸优化压榨极限最快时间 |

---

## 3. 告别盲目凑 PID：线性二次型调节器（LQR）与黎卡提方程

### 3.1 欠驱动耦合难题：一颗轮子如何同时稳住车身位置与倾角？

对于固定基座机械臂，计算力矩法可以把每个关节解耦成独立系统；但面对**轮足平衡机器人、倒立摆或双足人形机器人的质心平衡**时，情况急转直下：机器人的底盘驱动轮只有 **$1$ 个控制输入力 $u$**，却必须同时稳住**底盘水平位移 $p$** 和**躯干俯仰倾角 $\theta$** 两个自由度（即状态向量 $x = [p, \dot{p}, \theta, \dot{\theta}]^\top \in \mathbb{R}^4$）！

试想躯干向前倾倒（$\theta > 0$）：为了不摔倒，轮子必须先**顺着倾倒方向加速往前蹿**把脚垫回重心下方，等身体快扶正时再微妙减速退回原位 $p = 0$。如果让你手工凑 4 个相互打架的 PID 增益，调轻了扶不住摔倒，调重了前后发散乱窜！

现代最优控制给出的破局之道是：把非线性动力学 $\dot{x} = f(x, u)$ 在竖直平衡点 $(x_{\text{eq}}=0, u_{\text{eq}}=0)$ 处做一阶雅可比泰勒线性化 $A = \frac{\partial f}{\partial x},\ B = \frac{\partial f}{\partial u}$，并以控制周期 $\Delta t$ 离散化为线性状态空间方程：

$$x_{k+1} = A_d x_k + B_d u_k \qquad (x_k \in \mathbb{R}^{n_x},\ u_k \in \mathbb{R}^{n_u})$$

接着，不再手工猜增益，而是直接向数学求解器声明我们对**“状态偏差代价”与“电机出力能耗”的理性权衡泛函 $J$**：

$$J = x_N^\top Q_f x_N + \sum_{k=0}^{N-1} \left( x_k^\top Q x_k + u_k^\top R u_k \right) \qquad (Q \succeq 0,\ Q_f \succeq 0,\ R \succ 0)$$

> **工程定参神器——布莱森法则（Bryson's Rule）**：初学者常困惑对角权重矩阵 $Q$（罚误差）和 $R$（罚电机力矩，不同量纲怎么加在一起？）该填多大数字。航空控制先驱 Arthur Bryson 给出了极其好用的无量纲归一化起手式——设第 $i$ 个状态你能容忍的最大偏差为 $x_{i,\max}$（如倾角容忍 $0.1\,\text{rad}$、位移容忍 $0.2\,\text{m}$），第 $j$ 个电机允许的日常出力为 $u_{j,\max}$（如 $5\,\text{N}$），直接取各自最大允许幅值的平方倒数，即可在第一把调出量纲完美对齐的平衡起点：

$$Q_{ii} = \frac{1}{x_{i,\max}^2}, \qquad R_{jj} = \frac{1}{u_{j,\max}^2}$$

在使用 LQR 前，还必须确认线性化系统 $(A_d, B_d)$ 满足卡尔曼**可控性条件（Controllability）**，即能控性矩阵 $\mathcal{C} = \big[B_d,\; A_d B_d,\; \dots,\; A_d^{n_x - 1} B_d\big]$ 满行秩 $\operatorname{rank}(\mathcal{C}) = n_x$——物理上意味着你手头的电机确实能够直接或通过动力学耦合间接地撼动每一个状态分量（例如两台并排粘死的倒立摆如果杆长与质量完全一模一样，单靠一辆底座小车无论怎么推，两根摆杆永远同起同落，差模角便不可控！）。

### 3.2 贝尔曼动态规划一步推导黎卡提方程（Riccati Equation）

如何求出最小化 $J$ 的全局最优控制律？利用理查德·贝尔曼（Bellman）的**最优性原理**，从终点时刻 $N$ 倒着往前递推！设从第 $k$ 步到终点的最优剩余代价（Value-to-Go）具有二次型结构 $V_k(x_k) = x_k^\top P_k x_k$（终点已知 $P_N = Q_f$）。那么在第 $k$ 步，最优动作 $u_k^*$ 必须最小化当前一步代价加上下一步的最优剩余代价：

$$V_k(x_k) = \min_{u_k} \left\{ x_k^\top Q x_k + u_k^\top R u_k + (A_d x_k + B_d u_k)^\top P_{k+1} (A_d x_k + B_d u_k) \right\}$$

展开大括号并对 $u_k$ 求梯度令其为零：$2\left(R + B_d^\top P_{k+1} B_d\right) u_k + 2 B_d^\top P_{k+1} A_d x_k = 0$。因为 $R \succ 0$ 且 $P_{k+1} \succeq 0$，括号矩阵严格正定可逆，一步解出**最优线性状态反馈律 $u_k^* = -K_k x_k$** 与**离散黎卡提递推方程（Riccati Recursion）**：

$$K_k = \left(R + B_d^\top P_{k+1} B_d\right)^{-1} B_d^\top P_{k+1} A_d$$

$$P_k = Q + A_d^\top P_{k+1} (A_d - B_d K_k)$$

当预测时域 $N \to \infty$ 时，反向递推几十步后矩阵 $P_k$ 迅速收敛至定常不动点 $P_\infty$（满足离散代数黎卡提方程 **DARE**），此时最优控制器退化为一个极简的定常矩阵乘法 **$u_k = -K_\infty x_k$**——离线算好一行 $1 \times 4$ 增益矩阵，在线运行只需 4 次浮点乘加，耗时不足 `10 纳秒`！

---

## 4. 带着物理脚镣下国际象棋：模型预测控制（MPC）与全身控制（WBC）

### 4.1 LQR 的软肋与滚动时域凸二次规划（Convex MPC）

既然 LQR 如此优雅神速，为什么波士顿动力 Atlas、MIT Cheetah 四足机器狗与现代人形机器人还要在机载电脑上跑算力消耗大得多的**模型预测控制（Model Predictive Control, MPC）**？

因为 **LQR 对真实世界的物理不等式边界是个彻底的“盲人”！** 在推导 $u_k^* = -K x_k$ 求导令梯度为零的那一瞬间，LQR 默认控制量 $u_k$ 可以取到正负无穷大 $(-\infty, +\infty)$：
1. **电机扭矩饱和约束**：第 `01` 章讲过任何电机都受限于 $u_{\min} \le u_k \le u_{\max}$。如果有人猛推机器人一把，LQR 算出了 $50\,\text{N}$ 的救命指令但电机被硬截断在 $6\,\text{N}$，由于 LQR 事先不知道自己会被限幅，往往错过提前反向借力的时机而轰然倒地！
2. **地面接触单边与摩擦锥约束（Friction Cone）**：机器人的脚掌踩在瓷砖地上，**只能向下蹬地推地球（法向反力 $f_z \ge 0$），绝不可能像涂了强力胶水一样向上拉扯地面（$f_z < 0$ 非法！）**；同时水平切向蹬地力一旦超过最大静摩擦圆锥 $\sqrt{f_x^2 + f_y^2} \le \mu f_z$，脚底立刻打滑劈叉！为在 QP 中保持线性不等式，工程上常将其保守线性化为**内接四棱锥** $|f_x| \le \mu' f_z,\ |f_y| \le \mu' f_z$（取 $\mu' = \mu/\sqrt{2}$，使四个对角线角点仍严格满足 $\sqrt{f_x^2+f_y^2} \le \mu f_z$；若直接不缩放写成 $|f_x|,|f_y| \le \mu f_z$ 则为外接四棱锥，角点切向力达 $\sqrt{2}\mu f_z$ 会超出真实圆锥）。

**MPC 的核心哲学，就像一位每走一步都往后推演十步的国际象棋特级大师（Receding Horizon Control，滚动时域控制）**：

```text
  当前时刻 t=0 (实测真实状态 x_0)
       │
       ├──► 1. 向前推演未来 N 步轨迹 X = [x_1, x_2, ..., x_N]，显式戴上“力矩限幅 & 摩擦锥”全部不等式脚镣！
       ├──► 2. 在线求解一个带约束凸二次规划 (Convex QP)，得到最优动作序列 U* = [u_0*, u_1*, ..., u_{N-1}*]
       ├──► 3. 【只执行第一步动作 u_0*！】抛弃后面的 u_1*...u_{N-1}*！
       ▼
  下一控制拍 t=Δt (传感器重新实测受扰后的真实状态 x_1，滚动窗口整体右移一步，重新求解 QP 闭环纠偏！)
```

把未来 $N$ 步状态用初始状态 $x_0$ 与控制序列大向量 $U = [u_0^\top, u_1^\top, \dots, u_{N-1}^\top]^\top \in \mathbb{R}^{N n_u}$ 批量展开：

$$\underbrace{\begin{bmatrix} x_1 \\ x_2 \\ \vdots \\ x_N \end{bmatrix}}_{X} = \underbrace{\begin{bmatrix} A_d \\ A_d^2 \\ \vdots \\ A_d^N \end{bmatrix}}_{\mathcal{S}_x} x_0 + \underbrace{\begin{bmatrix} B_d & 0 & \cdots & 0 \\ A_d B_d & B_d & \cdots & 0 \\ \vdots & \vdots & \ddots & \vdots \\ A_d^{N-1} B_d & A_d^{N-2} B_d & \cdots & B_d \end{bmatrix}}_{\mathcal{S}_u} U$$

将 $X = \mathcal{S}_x x_0 + \mathcal{S}_u U$ 代入总代价并补齐控制与接触不等式，原问题瞬间化为一个**全局唯一最优解的标准凸二次规划（Convex Quadratic Program, QP）**（MIT Cheetah 四足支撑相地面反力 MPC 正是用这一范式在 `1 ms` 内解出四只脚的最优三维蹬地力！）：

$$\min_{U} \; \frac{1}{2} U^\top H U + g(x_0)^\top U \qquad \text{s.t.} \quad L \le C_{\text{ineq}} U \le U_{\text{bound}}$$

其中海森矩阵 $H = 2\left(\mathcal{S}_u^\top \bar{Q} \mathcal{S}_u + \bar{R}\right) \succ 0$ 严格对称正定，现代嵌入式 QP 求解器仅需几十至几百微秒即可收敛：

| 嵌入式凸 QP 求解器 | 底层核心优化算法 | 典型机载耗时与工程定位 |
| :--- | :--- | :--- |
| **OSQP** | 交替方向乘子法（ADMM）一阶分裂 | 对病态问题极稳健、支持热启动（Warm-Start）且几乎永不崩溃，中等精度 MPC 主力 |
| **qpOASES / ProxQP** | 在线有效集法（Active-Set）/ 增广拉格朗日 | 极高精度解（残差 $< 10^{-9}$），适合变量维数较小的 `1 kHz` 瞬时全身控制 WBC |
| **HPIPM** | 利用马尔可夫链块三对角稀疏结构的内点法 | 复杂度随预测步数 $N$ 呈**线性 $O(N)$** 而非稠密 $O(N^3)$ 增长，长视界非线性 MPC（acados）标配 |

### 4.2 工业经典范式拆解：MIT Cheetah 四足支撑相凸二次规划 MPC

为了看清抽象矩阵 $(A_d, B_d)$ 如何变成一只奔跑跳跃的真实机器狗，我们来看看统治足式机器人学界的 **MIT Cheetah 简化刚体动力学（Single Rigid Body Dynamics, SRBD）凸 MPC 范式（Di Carlo et al., IROS 2018）**。由于第 `01` 章讲过 QDD 腿部连杆极轻（腿部质量不足整机 $10\%$），控制器大胆忽略摆动腿细微惯量，将整只机器狗近似为一颗质量为 $m$、世界系惯量为 $I_w$ 的**空中飞翔土豆**，唯一受控输入就是当前踩在地上的 $n_c \le 4$ 只脚掌施加的三维地面反作用力 $u = [f_1^\top, f_2^\top, f_3^\top, f_4^\top]^\top \in \mathbb{R}^{12}$：

$$m\,\ddot{p}_{\text{com}} = \sum_{i=1}^{4} f_i + m g_{\text{grav}}, \qquad \frac{d}{dt}\big(I_w \omega\big) \approx \sum_{i=1}^{4} \big(p_{\text{foot}, i} - p_{\text{com}}\big) \times f_i$$

绝妙的一笔来了：虽然叉乘力臂 $r_i = p_{\text{foot}, i} - p_{\text{com}}$ 随时间变化，但在未来 $0.5\,\text{s}$ 预测窗内，落足点轨迹是已知步态参数！因此反对称力臂矩阵 $[r_i(t_k)]_\times$ 完全已知，**整个三维牛顿—欧拉方程对控制输入 $f_i$ 变成了一个纯粹的线性时变系统**！再配上：
- **腾空腿等式约束**：正抬在空中的摆动腿地面反力强制为零 $f_i = 0_3$；
- **支撑腿单边与摩擦四棱锥不等式**：$0 < f_{\min} \le f_{i,z} \le f_{\max}$ 且 $|f_{i,x}| \le \mu' f_{i,z},\ |f_{i,y}| \le \mu' f_{i,z}$（其中取内接保守系数 $\mu' = \mu / \sqrt{2}$ 以严格落在真实圆锥内；工程代码也常将 $1/\sqrt{2}$ 裕度直接折算进控制器设定摩擦系数中）。

每秒 `50~100` 次解出最优足底三维反力 $f_i^*$ 后，甚至在最轻量的四足控制器上连 WBC 都可以精简：直接用腿部足端雅可比转置 **$\tau_{\text{stance}, i} = -J_i(q_i)^\top R_{\text{wb}}^\top f_i^*$** 下发给髋膝电机，机器狗就能在冰面与台阶上疾驰飞奔！

### 4.3 分层全身控制（WBC）及模型控制与强化学习（RL）融合全景

对于拥有 30 个关节的浮动基人形机器人，把完整非线性全身动力学直接塞进长时域 MPC 算力过于沉重。现代经典控制栈采用黄金双层架构：**中频简化质心 MPC（`50~100 Hz`） + 高频全身动力学控制（Whole-Body Control, WBC，`500~1000 Hz`）**。

在浮动基广义坐标 $q = [q_{\text{base}}^\top(6),\; q_j^\top(n_j)]^\top$ 下，动力学方程上下分块呈现精妙的欠驱动结构：

$$\begin{bmatrix} M_{bb} & M_{bj} \\ M_{jb} & M_{jj} \end{bmatrix} \begin{bmatrix} \ddot{q}_{\text{base}} \\ \ddot{q}_j \end{bmatrix} + \begin{bmatrix} h_b \\ h_j \end{bmatrix} = \begin{bmatrix} 0_6 \\ \tau_j \end{bmatrix} + \begin{bmatrix} J_{c,b}^\top \\ J_{c,j}^\top \end{bmatrix} f_c$$

注意右上角那刺眼的 **$0_6$**：躯干前 6 行没有任何电机直接出力，全靠接触足底反力 $J_{c,b}^\top f_c$ 托举平衡！WBC 在每一毫秒构建一个瞬时单步 QP（或分层零空间投影）：以 $(\ddot{q}, f_c, \tau_j)$ 为决策变量，在**绝对死守动力学一致性、支撑脚零滑动加速度 $J_c\ddot{q} + \dot{J}_c\dot{q} = 0$、摩擦锥内接线性化 $|f_x|, |f_y| \le \frac{\mu}{\sqrt{2}} f_z$ 与电机扭矩包络 $|\tau_j| \le \tau_{\max}$** 硬约束的前提下，按任务优先级同时追踪质心平衡、摆动腿落足点、躯干直立与双臂灵巧操作：

```text
  [步态与导航高层 10~20 Hz]  期望行进速度 v_cmd、落足点序列与接触时序表
             │
             ▼
  [简化质心凸 MPC 层 50~100 Hz]  展望未来 0.5~1.0s，戴上摩擦锥脚镣解凸 QP ──► 最优足底支撑反力 f_mpc* 与质心轨迹
             │
             ▼
  [全身动力学控制 WBC 层 500~1000 Hz]  融合全自由度 M(q), C(q,dq), g(q) 解瞬时 QP ──► 前馈关节扭矩 tau_wbc* + 参考角 q_d*
             │
             ▼
  [关节驱动器 PD + FOC 电流环 1~40 kHz]  tau_total = tau_wbc* + Kp*(q_d* - q) + Kd*(dq_d* - dq)
```

在实际人形工程代码中，WBC 内部存在两种主流实现流派：
- **加权单次二次规划（Weighted QP-WBC）**：将质心跟踪、摆动脚跟踪、躯干姿态与手臂任务按不同权重系数 $w_1 \gg w_2 \gg w_3$ 累加进同一个二次目标函数中，只需调用 **1 次** QP 求解器（约 `0.2 ms`）即可同时满足全部不等式约束，是机载高频实时部署的首选；
- **严格分层零空间全身控制（Hierarchical QP / Null-Space WBC）**：继承第 `03` 章的零空间思想，确保低优先级的挥手致意任务**在数学上 0.00% 干扰**高优先级的防摔平衡任务，但若每层都含不等式则需串行求解多次小规模 QP（如 Escande 等人的 HQP 算法）。

走到这里，我们已经集齐了经典模型控制皇冠上的所有宝石。那么它与第 `12`–`15` 章即将登场的**深度强化学习（RL）与具身大模型**究竟是什么关系？

| 范式维度 | 经典模型控制（Trajectory + MPC + WBC） | 数据驱动强化/模仿学习（RL / ACT / VLA） |
| :--- | :--- | :--- |
| **核心驱动力** | 精确解析物理方程（李群、雅可比、拉格朗日、凸优化） | 海量并行仿真交互试错（PPO）或人类多模态轨迹分布拟合 |
| **可解释性与硬安全** | **极高**（显式保证扭矩边界、关节限位与摩擦锥不等式） | 黑盒神经网络，需靠奖励塑造与外层安全屏障（CBF/WBC）兜底 |
| **接触突变适应力** | **软肋**：高度依赖事先给定的接触时序表（哪只脚何时踩地）；踩空或踢到未知乱石易导致 QP 无解崩溃 | **王牌优势！** 在 Isaac Lab 里历经万种随机乱石与推搡训练后，无需显式接触检测即可涌现出跨步自救本能 |
| **前沿融合大势** | **“模型与学习的联姻”**：用 MPC 生成高质量示范引导 RL，或由顶层 VLA/RL 输出残差目标交由底层阻抗/WBC 守护安全！ |

---

## 5. 在线仿真实验：五次零冲击轨迹生成与受限欠驱动轮腿 LQR vs MPC 对决

下面的纯 Python + `numpy` 实验无需任何第三方优化包（我们在内部手写了一个仅 15 行、带 Nesterov 动量加速的**精确盒约束投影梯度凸 QP 求解器**！），在**完全相同的代价权重矩阵 $Q, R, P_\infty$ 与完全相同的物理电机限幅 $|u| \le 5.0\,\text{N}$** 下跑通两项硬核实验：
1. **三次样条 vs 五次最小冲击样条对决**：定量审计起止端点处的加速度跳变冲击，验证五次样条两端零加速度平滑启动与制动；
2. **严苛扭矩限幅下的欠驱动轮腿平衡车大位移回归对决**：机器人在偏离原点 $+0.80\,\text{m}$ 处试图快速归位，但底盘电机最大推力被严格卡死在 $|u| \le 5.0\,\text{N}$——亲眼见证**对限幅一无所知的离线 LQR 为了急于回原点猛打满舵，把机身倾角推过 $5\,\text{N}$ 电机所能挽救的极限捕获角而迎面扑街摔倒**；而拥有完全相同代价权重 $Q, R$ 的**滚动时域约束 MPC 提前 35 步预判了未来推力上限，主动克制前倾角度在安全捕获盆内优雅滑回原点 `[0, 0, 0, 0]`！**

```python
import numpy as np


def cubic_vs_quintic_profile(q0: float, qf: float, T: float, num: int = 201) -> dict[str, np.ndarray]:
    """生成相同起止静止条件下的三次多项式与五次最小冲击轨迹，对比端点加速度跳变。"""
    t = np.linspace(0.0, T, num)
    tau = t / T
    dq = qf - q0
    acc_cubic = (dq / (T * T)) * (6.0 - 12.0 * tau)
    vel_quintic = (dq / T) * (30.0 * tau ** 2 - 60.0 * tau ** 3 + 30.0 * tau ** 4)
    acc_quintic = (dq / (T * T)) * (60.0 * tau - 180.0 * tau ** 2 + 120.0 * tau ** 3)
    return {"acc_cubic": acc_cubic, "vel_quintic": vel_quintic, "acc_quintic": acc_quintic}


def solve_dare_lqr(Ad: np.ndarray, Bd: np.ndarray, Q: np.ndarray, R: np.ndarray, iters: int = 400) -> tuple[np.ndarray, np.ndarray]:
    """通过贝尔曼反向黎卡提递推求解无限时域离散代数黎卡提方程 (DARE) 与最优反馈增益 K。"""
    P = Q.copy()
    for _ in range(iters):
        K = np.linalg.solve(R + Bd.T @ P @ Bd, Bd.T @ P @ Ad)
        P_next = Q + Ad.T @ P @ (Ad - Bd @ K)
        if np.max(np.abs(P_next - P)) < 1e-12:
            P = P_next
            break
        P = P_next
    K_opt = np.linalg.solve(R + Bd.T @ P @ Bd, Bd.T @ P @ Ad)
    return K_opt, P


def build_condensed_mpc_matrices(
    Ad: np.ndarray, Bd: np.ndarray, Q: np.ndarray, R: np.ndarray, Qf: np.ndarray, horizon: int
) -> tuple[np.ndarray, np.ndarray]:
    """构造 N 步滚动预测批量矩阵 Sx, Su 与标准凸二次规划目标 0.5 * U^T H U + (F x0)^T U。"""
    nx, nu = Bd.shape
    Sx = np.zeros((horizon * nx, nx), dtype=np.float64)
    Su = np.zeros((horizon * nx, horizon * nu), dtype=np.float64)
    A_pow = np.eye(nx)
    for i in range(horizon):
        A_pow = A_pow @ Ad
        Sx[i * nx : (i + 1) * nx, :] = A_pow
        B_term = Bd.copy()
        for j in range(i, -1, -1):
            Su[i * nx : (i + 1) * nx, j * nu : (j + 1) * nu] = B_term
            B_term = Ad @ B_term

    Q_bar = np.kron(np.eye(horizon), Q)
    Q_bar[(horizon - 1) * nx :, (horizon - 1) * nx :] = Qf
    R_bar = np.kron(np.eye(horizon), R)
    H = Su.T @ Q_bar @ Su + R_bar
    H = 0.5 * (H + H.T)
    F_mat = Su.T @ Q_bar @ Sx
    return H, F_mat


def solve_box_qp_nesterov(
    H: np.ndarray, g: np.ndarray, u_min: float, u_max: float, u_init: np.ndarray, max_iter: int = 120
) -> np.ndarray:
    """纯 NumPy 实现 Nesterov 加速投影梯度法求解严格凸盒约束 QP: min 0.5 U^T H U + g^T U, s.t. u_min <= U <= u_max。"""
    eigs = np.linalg.eigvalsh(H)
    L_lip, mu = float(eigs[-1]), float(eigs[0])
    step = 1.0 / L_lip
    beta = (np.sqrt(L_lip) - np.sqrt(mu)) / (np.sqrt(L_lip) + np.sqrt(mu))
    u = np.clip(u_init.copy(), u_min, u_max)
    y = u.copy()
    for _ in range(max_iter):
        u_next = np.clip(y - step * (H @ y + g), u_min, u_max)
        if np.linalg.norm(u_next - u) < 1e-8:
            return u_next
        y = u_next + beta * (u_next - u)
        u = u_next
    return u


if __name__ == "__main__":
    # === 实验 1：三次多项式 vs 五次最小冲击样条端点冲击审计 ===
    prof = cubic_vs_quintic_profile(q0=0.0, qf=1.2, T=1.0)
    cubic_jump = abs(prof["acc_cubic"][0])
    quintic_jump = max(abs(prof["acc_quintic"][0]), abs(prof["acc_quintic"][-1]))
    print("=== [实验 1] 1.0s 跨度 1.2 rad 点到点样条规划对比 ===")
    print(
        f"  三次样条启动瞬间加速度突变 = {cubic_jump:.3f} rad/s^2 (有冲击!) | "
        f"五次样条起止加速度跳变 = {quintic_jump:.2e} rad/s^2, 峰值速度 = {np.max(prof['vel_quintic']):.3f} rad/s"
    )
    assert np.isclose(cubic_jump, 7.2, atol=1e-9) and quintic_jump < 1e-14

    # === 实验 2：相同代价函数 Q, R 下，饱和截断 LQR vs 35 步滚动约束 MPC 对决 ===
    M_cart, m_pole, l_com, grav = 1.0, 0.35, 0.45, 9.81
    dt = 0.02  # 50 Hz 控制周期
    Ac = np.array(
        [
            [0.0, 1.0, 0.0, 0.0],
            [0.0, 0.0, -(m_pole * grav) / M_cart, 0.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, ((M_cart + m_pole) * grav) / (M_cart * l_com), 0.0],
        ],
        dtype=np.float64,
    )
    Bc = np.array([[0.0], [1.0 / M_cart], [0.0], [-1.0 / (M_cart * l_com)]], dtype=np.float64)
    Ad = np.eye(4) + Ac * dt + 0.5 * (Ac @ Ac) * (dt ** 2) + (1.0 / 6.0) * (Ac @ Ac @ Ac) * (dt ** 3)
    Bd = (np.eye(4) * dt + 0.5 * Ac * (dt ** 2) + (1.0 / 6.0) * (Ac @ Ac) * (dt ** 3)) @ Bc

    # LQR 与 MPC 采用 100% 相同的状态/能量权重 Q, R 与终端黎卡提矩阵 P_inf！
    Q = np.diag([120.0, 5.0, 40.0, 4.0])
    R = np.array([[0.08]])
    K_lqr, P_inf = solve_dare_lqr(Ad, Bd, Q, R)
    N_hor = 35
    H_mpc, F_mpc = build_condensed_mpc_matrices(Ad, Bd, Q, R, P_inf, N_hor)

    def step_nonlinear_cartpole(x: np.ndarray, u_force: float, h: float) -> np.ndarray:
        """真实非线性轮腿倒立摆 RK4 物理步进 (theta=0 为竖直向上)。"""
        def f_nl(s: np.ndarray) -> np.ndarray:
            _, dp, th, dth = s
            sth, cth = np.sin(th), np.cos(th)
            denom = M_cart + m_pole * (sth ** 2)
            ddp = (u_force + m_pole * sth * (l_com * (dth ** 2) - grav * cth)) / denom
            ddth = (-u_force * cth - m_pole * l_com * (dth ** 2) * cth * sth + (M_cart + m_pole) * grav * sth) / (l_com * denom)
            return np.array([dp, ddp, dth, ddth], dtype=np.float64)

        k1 = f_nl(x)
        k2 = f_nl(x + 0.5 * h * k1)
        k3 = f_nl(x + 0.5 * h * k2)
        k4 = f_nl(x + h * k3)
        return x + (h / 6.0) * (k1 + 2.0 * k2 + 2.0 * k3 + k4)

    u_limit = 5.0  # 严苛物理电机推力上限 +-5.0 N
    x_init = np.array([0.80, 0.0, 0.08, 0.0], dtype=np.float64)

    print(f"\n=== [实验 2] 严苛推力限幅 (|u| <= {u_limit} N) 下欠驱动平衡车回归对决 ===")
    outcomes: dict[str, tuple[bool, float, float]] = {}
    for name in ["Clipped_LQR", "Constrained_MPC"]:
        x_cur = x_init.copy()
        u_warm = np.zeros(N_hor)
        fell = False
        max_tilt_deg = 0.0
        for _ in range(250):  # 5.0 秒闭环运行
            if name == "Clipped_LQR":
                u_cmd = float(np.clip(-(K_lqr @ x_cur)[0], -u_limit, u_limit))
            else:
                u_seq = solve_box_qp_nesterov(H_mpc, F_mpc @ x_cur, -u_limit, u_limit, u_warm)
                u_cmd = float(u_seq[0])
                u_warm = np.concatenate([u_seq[1:], u_seq[-1:]])

            x_cur = step_nonlinear_cartpole(x_cur, u_cmd, dt)
            max_tilt_deg = max(max_tilt_deg, float(np.rad2deg(abs(x_cur[2]))))
            if abs(x_cur[2]) > np.pi / 2.0:
                fell = True
                break
        final_err = float(np.linalg.norm(x_cur))
        outcomes[name] = (fell, max_tilt_deg, final_err)
        status_str = "盲目过倾失控摔倒 (FALLEN!)" if fell else f"克制倾角丝滑归零! 终态误差 ||x|| = {final_err:.4f}"
        print(f"  {name:16s} | 过程最大倾角 = {max_tilt_deg:5.1f}° | 结局: {status_str}")

    assert outcomes["Clipped_LQR"][0] is True and outcomes["Constrained_MPC"][0] is False
    assert outcomes["Constrained_MPC"][2] < 1e-3
    print("\n所有五次最小冲击样条、黎卡提 DARE 求解与滚动时域约束 MPC 自检断言全部通过！")
```

运行输出：

```text
=== [实验 1] 1.0s 跨度 1.2 rad 点到点样条规划对比 ===
  三次样条启动瞬间加速度突变 = 7.200 rad/s^2 (有冲击!) | 五次样条起止加速度跳变 = 0.00e+00 rad/s^2, 峰值速度 = 2.250 rad/s

=== [实验 2] 严苛推力限幅 (|u| <= 5.0 N) 下欠驱动平衡车回归对决 ===
  Clipped_LQR      | 过程最大倾角 =  92.8° | 结局: 盲目过倾失控摔倒 (FALLEN!)
  Constrained_MPC  | 过程最大倾角 =  13.7° | 结局: 克制倾角丝滑归零! 终态误差 ||x|| = 0.0000

所有五次最小冲击样条、黎卡提 DARE 求解与滚动时域约束 MPC 自检断言全部通过！
```

观察实验 2 这组极具冲击力的对照：**明明使用了分毫不差的同一组二次代价矩阵 $Q, R$**，离线 LQR 因为“看不见 $|u|\le 5\,\text{N}$ 这堵墙”，一上来就猛烈倾身加速回家，结果倾角冲破捕获边界一路倒向 $92.8^\circ$ 摔倒；而滚动时域 MPC 预见到未来电机只有 $5\,\text{N}$ 的兜底力气，全程把最大俯仰角精准克制在安全的 **`13.7°`** 以内，稳稳停回原点 `0.0000`！

---

## 6. 真机 / Sim-to-Real 排错速查表

| 典型故障症状 | 高概率规划/最优控制根因 | 现场快速定位手段 |
| :--- | :--- | :--- |
| 机械臂按路点表运动时，每经过一个中间路点就突然顿挫抖一下 | 每段独立用了起止零速样条（过点被迫停顿），或三次样条拼接未对齐二阶导数 | 对中间不停顿路点采用非零通过速度 $C^2$ 连续三次/五次样条或时间最优 TOPP-RA |
| LQR 在仿真小扰动下极稳，真机稍微大力推一把就直接躺平 | 线性化平衡点仅在小倾角成立，且大扰动触发扭矩限幅破坏了线性闭环极点 | 切换到显式包含扭矩盒约束 $|u|\le u_{\max}$ 的滚动时域 MPC |
| 四足/人形跑 MPC/WBC 时某帧求解器突然报 `QP Infeasible` 急停 | 硬等式/不等式约束自相矛盾（如同时硬锁死关节限位与超出臂展的足端目标） | 将非核心几何跟踪项加松弛变量（Slack Variable）转为高权重软约束，仅保留物理扭矩与摩擦锥为硬约束 |
| 足式机器人在光滑地砖上快走时脚底频繁往后打滑摔倒 | MPC/WBC 里的摩擦系数 $\mu$ 设得比真实地面大（如在 $\mu=0.3$ 湿瓷砖上设了 $\mu=0.8$） | 保守下调控制器内部摩擦锥边界 $\mu_{\text{ctrl}} \approx 0.7 \mu_{\text{real}}$ 留足防滑安全裕度 |

---

## 7. 具身连接点：承上启下贯通全栈具身智能

恭喜你！完成第 `01`–`06` 章，你已经牢牢筑起了整个机器人学最硬核的**几何、动力学与控制理论铁三角底座**：
- **向上衔接状态估计与空间避障规划**：无论 LQR 还是 MPC/WBC，都假设全状态向量 $x_k = [p, \dot{p}, R, \omega]^\top$ 是实时精确已知的——但在没有动捕房间的真实世界里，浮动基机身速度与姿态从哪来？下一章 [07 · 具身状态估计与空间建图：IMU 运动学、卡尔曼滤波（EKF）与 SLAM](./07-State-Estimation-IMU-EKF-and-SLAM.md) 将用扩展卡尔曼滤波融合 IMU 与关节编码器为你擦亮眼睛；而本章局部样条轨迹的上游无碰撞路径，则由 [08 · 构型空间运动规划（A* / RRT* / TrajOpt）、碰撞检测与抓取几何](./08-Motion-Planning-RRT-TrajOpt-and-Grasping.md) 搜索生成。
- **向下衔接 C++20 硬实时工程架构**：要让第 4 节的 MPC 在 `10 ms` 内、WBC 在 `1 ms` 内零抖动稳定求解，离不开 [09 · ROS 2 DDS 通信中间件、ros2_control 与 C++20 硬实时控制架构](./09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 的预分配内存池与实时线程调度。
- **通往强化学习运控与 VLA 异步实时块衔接**：本章的五次样条平滑思想将在 [15 · 跨本体 VLA 基座模型：OpenVLA、π₀ 流匹配动作专家与异步 RTC](./15-VLA-Foundation-Models-OpenVLA-Pi0-RTC.md) 的实时动作分块缝合（Real-Time Chunking）中再度闪耀，而 MPC/WBC 与 PPO 的深度对照更将伴随你征服 [12 · 足式与人形强化学习运控：非对称 PPO、步态时钟、RMA 与 AMP](./12-RL-Locomotion-PPO-RMA-and-AMP.md)！

---

## 8. 思考与练习

1. **五次样条最短安全时间核算**：某协作臂肩关节需从 $q_0 = 0\,\text{rad}$ 静止平滑运动到 $q_f = 1.6\,\text{rad}$ 静止停稳。已知该关节允许的最大转速为 $\dot{q}_{\max} = 3.0\,\text{rad/s}$，允许的最大角加速度为 $\ddot{q}_{\max} = 10.0\,\text{rad/s}^2$。若采用第 2.1 节的五次最小冲击多项式，总规划时长 $T$ 至少需要多少秒才不会触发速度或加速度超限？
   - **参考解析**：由五次多项式峰值公式：速度约束要求 $T \ge \frac{1.875 \times 1.6}{3.0} = 1.00\,\text{s}$；加速度约束要求 $T \ge \sqrt{\frac{10 \times 1.6}{\sqrt{3} \times 10.0}} = \sqrt{0.9238} \approx 0.961\,\text{s}$。两者取最严上界，故最小安全规划时长为 **$T_{\min} = 1.00\,\text{s}$**（此时峰值速度刚好触及 $3.0\,\text{rad/s}$，峰值加速度为 $9.24\,\text{rad/s}^2 \le 10.0$）。
2. **布莱森法则（Bryson's Rule）实战定参**：设计双足机器人躯干俯仰平衡 LQR，状态为 $x = [\theta, \dot{\theta}]^\top$，控制输入为踝关节力矩 $\tau$。要求俯仰角偏差尽量不超过 $0.05\,\text{rad}$，角速度不超过 $0.5\,\text{rad/s}$，踝关节常规输出力矩不超过 $20\,\text{N}\cdot\text{m}$。请按布莱森法则写出初始权重矩阵 $Q$ 与 $R$。
   - **参考解析**：取各最大允许幅值的平方倒数：$Q_{11} = \frac{1}{0.05^2} = 400\,\text{rad}^{-2}$，$Q_{22} = \frac{1}{0.5^2} = 4\,(\text{rad/s})^{-2}$，即 $Q = \operatorname{diag}(400,\; 4)$；控制权重 $R = \left[\frac{1}{20^2}\right] = [0.0025]\,(\text{N}\cdot\text{m})^{-2}$。三个物理量纲各异的变量瞬间在同一无量纲标尺下对齐！
3. **为什么 MPC 算出了未来 $N = 25$ 步完整控制序列 $U^*$，却偏偏只执行第 1 步 $u_0^*$ 就把后面 24 步全扔掉？直接把这 25 步一口气开环执行完岂不是省了 24 倍算力？**
   - **参考解析**：因为预测模型 $x_{k+1} = A_d x_k + B_d u_k$ 永远存在线性化近似误差、地面未建模凹凸与未知外力扰动！如果一口气盲目执行完 25 步（`0.5 秒`），期间完全切断了传感器反馈，误差早已指数发散。**“看远是为了提前避开约束死胡同，只走一步是为了每秒 50~100 次紧咬真实世界引入强反馈闭环”**——只取 $u_0^*$ 恰恰是开环轨迹优化蜕变为闭环反馈控制器的灵魂所在（且后面 24 步并非白算，平移一步后正好充当下一拍 QP 的热启动初值 `u_warm`！）。
4. **摩擦锥四棱锥线性化意义**：真实库仑静摩擦定律是三维非线性圆锥 $\sqrt{f_x^2 + f_y^2} \le \mu f_z$（二阶锥规划 SOCP），为什么四足与人形 MPC/WBC 普遍将其近似为内接四棱锥 $-\mu' f_z \le f_x \le \mu' f_z,\; -\mu' f_z \le f_y \le \mu' f_z$（其中 $\mu' = \mu / \sqrt{2}$）？
   - **参考解析**：因为圆锥约束含平方根非线性，而四棱锥由 4 条纯粹的**线性不等式** $f_x - \mu' f_z \le 0, \dots$ 围成！线性化后整个优化问题严格保持为纯**凸二次规划（QP）**而非更慢的 SOCP，求解速度提升 $5 \sim 10$ 倍，完美匹配 `1 kHz` 硬实时周期，且取内接系数 $\mu / \sqrt{2}$ 保证了四棱锥内部每一个点都 100% 落在真实安全摩擦圆锥之内。

---

## 参考与延伸阅读

- Russ Tedrake, *Underactuated Robotics: Algorithms for Walking, Running, Swimming, Flying, and Manipulation*, MIT Course Notes（第 8–10 章：LQR、黎卡提方程、轨迹优化与模型预测控制权威讲义）。
- Jared Di Carlo, Patrick M. Wensing, Benjamin Katz, Gerardo Bledt, Sangbae Kim, "Dynamic Locomotion in the MIT Cheetah 3 Through Convex Model-Predictive Control," *IEEE/RSJ IROS*, 2018（足式机器人简化刚体凸二次规划 MPC 里程碑论文）。
- Tamar Flash & Neville Hogan, "The Coordination of Arm Movements: An Experimentally Confirmed Mathematical Model," *Journal of Neuroscience*, 1985（人类最小加加速度五次多项式运动控制经典）。
- Hung Pham & Quang-Cuong Pham, "A New Approach to Time-Optimal Path Parameterization Based on Reachability Analysis," *IEEE Transactions on Robotics*, 2018（TOPP-RA 路径时间最优参数化标准算法）。
