# 05 · 机器人经典反馈控制：串级 PID、重力前馈与笛卡尔阻抗柔顺控制

> **学习目标**：从“端热茶下楼”与“擦玻璃白板”的身体交互直觉出发，掌握伺服驱动器内部**位置—速度—电流（力矩）三环串级 PID 架构**及积分抗饱和、编码器差分滤波等硬件级防崩技巧；理解纯关节 PD 在重力下的稳态下垂机理，利用李雅普诺夫（Lyapunov）能量法严格证明**重力前馈补偿**与**计算力矩法（Computed Torque）**的全局收敛性；深入吃透 **Hogan 笛卡尔空间阻抗控制（Cartesian Impedance Control）**与导纳控制对偶，学会设计各向异性虚拟弹簧阻尼椭球，并定量把握离散采样与通信延迟诱发接触自激震荡的稳定边界。

> **前置建议**：建议先完成 [01 · 具身智能全景导论、机器人构型与机电执行器基础](./01-Embodied-Overview-and-Actuators.md)、[03 · 旋量正运动学（PoE）、雅可比矩阵与逆运动学求解（DLS-IK）](./03-PoE-Kinematics-and-Inverse-Kinematics.md) 与 [04 · 刚体多体动力学、转子反射惯量与 URDF / Xacro / MJCF 建模](./04-Rigid-Body-Dynamics-and-URDF-MJCF.md)；常微分方程与数值滤波概念可参考 [09 · 复数、傅里叶变换与频域理解](../ai-foundations/数学与数值计算专题/09-复数傅里叶与频域理解.md)。

---

## 1. 刚与柔的辩证法：为什么机器人既要“稳准狠”又要“懂退让”？

在前四章中，我们已经为机器人造好了机电关节（`01`）、学会了空间姿态与逆运动学（`02`–`03`），并写出了精密的动力学方程 $M(q)\ddot{q} + C(q,\dot{q})\dot{q} + g(q) = \tau$（`04`）。现在终于迎来了最激动人心的灵魂拷问：**每一毫秒，我们究竟该给电机下发多大的扭矩指令 $\tau$，才能让这具钢铁躯体听话地完成任务？**

请先用自己的手臂体验两种截然不同的日常动作：
1. **空中穿针（自由空间高精度轨迹跟踪）**：你拿着一根细线对准针眼，全身肌肉适度绷紧，微小的视觉偏差被迅速纠偏，追求的是**零稳态误差与高抗扰刚度**。
2. **拿板擦擦玻璃白板 / 盲插充电线（受约束物理接触交互）**：假设深度相机测距有 `5 mm` 的常见标定误差，误以为玻璃白板表面在真实位置后方 `5 mm` 处。如果一台传统工业位置控制机械臂死板地执行*“不惜一切代价走到目标坐标”*，它内部的高增益伺服环会把这 `5 mm` 的阻挡当成外部干扰，在几十毫秒内把电机电流拉满到峰值，产生数百牛顿的恐怖推力——**轻则把板擦挤飞，重则当场撞碎整块钢化玻璃！**

而人类擦白板时根本不需要亚毫米级视觉测距：你的手臂天生像一根**三维可调刚度的虚拟弹簧**——在平行于白板的写字切向保持较高刚度以走准笔迹，而在垂直于白板的法向主动变得柔顺，哪怕目标点设在白板后面 `3 cm`，手掌也只是温柔地贴合在板面上保持恒定的 `5 N` 擦拭压力！

从“自由空间精准定位”跨越到“接触环境柔顺交互”，正是本章从**串级 PID $\to$ 动力学前馈 $\to$ 笛卡尔阻抗控制**的三级进化主线。

---

## 2. 伺服驱动器的心脏：三环串级 PID 与三大硬件暗礁

### 2.1 位置—速度—电流（力矩）三环串级架构与带宽分离准则

打开任何一台工业伺服或人形机器人关节驱动器的固件源码，其底层反馈回路几乎都是经典的**三环串级控制（Cascaded Three-Loop Control）**：

```text
  期望位置 q_d      [外环: 位置环 P/PD]   期望速度 dq_d   [中环: 速度环 PI]   期望电流 Iq_d   [内环: FOC 电流环 PI]
  ─────────────►(+)─►( Kp_pos )─────────►(+)─►( Kp_v + Ki_v/s )─────►(+)─►( Kp_i + Ki_i/s )──► 逆变器 PWM ──► 电机
                -▲   (1 ~ 2 kHz)         -▲     (4 ~ 10 kHz)         -▲    (20 ~ 40 kHz)                     │
                 │                        │                           └────── 采样相电流 Iq ◄────────────────┤
                 │                        └────────────────────────── 差分/PLL 估算角速度 dq ◄───────────────┤
                 └─────────────────────────────────────────────────── 磁编码器绝对关节角 q  ◄────────────────┘
```

为什么不直接用一个超级 PID 从位置误差一步算出 PWM 电压，而要大费周章套三层环？答案是**扰动就地扼杀与带宽分离原则（Bandwidth Separation，内环带宽通常需达到外环的 $5 \sim 10$ 倍）**：
- **最内层电流（力矩）环（`20~40 kHz`）**：直接对抗电池母线电压跌落与反电动势变化，在几十微秒内把电机物理电磁特性驯服成一个听话的“理想力矩源” $\tau \approx N K_t I_{q,d}$。**在现代准直驱（QDD）力控与强化学习范式中，上位机往往直接旁路掉驱动器内部的传统位置/速度积分环，改为在 `1 kHz` 下发单层关节阻抗律 $\tau_{\text{cmd}} = K_p(q_d - q) + K_d(\dot{q}_d - \dot{q}) + \tau_{\text{ff}}$ 直通电流环！**
- **各项物理量纲与身体直觉**：比例增益 $K_p$（单位 $\text{N}\cdot\text{m}/\text{rad}$）是一根把关节拉向目标角的**虚拟扭簧**；微分增益 $K_d$（单位 $\text{N}\cdot\text{m}\cdot\text{s}/\text{rad}$）是一个浸在浓稠机油里消耗动能、防止来回过冲震荡的**虚拟粘性阻尼器**；积分增益 $K_i$（单位 $\text{N}\cdot\text{m}/(\text{rad}\cdot\text{s})$）则像一个记仇的账本，只要还剩一丝静差 $e \neq 0$ 就不断累加力矩直到把误差彻底顶平。

### 2.2 教科书不讲却天天炸真机的三大 PID 工程暗礁

1. **暗礁一：积分饱和（Integrator Windup）与泄洪过冲**
   如果开启了积分项 $u_I(t) = K_i \int_0^t e(\tau)\,d\tau$，当机械臂被障碍物暂时卡住或目标步幅过大触发电机峰值力矩限幅 $|\tau| \le \tau_{\max}$ 时，电机已经用尽全力，误差 $e$ 却依然很大——愚蠢的积分器还在后台每秒疯狂累加到几百牛米！等到障碍物移开或到达目标点（$e = 0$）时，庞大的历史积分账本根本来不及清零，会强推着机械臂猛烈冲过头砸向反方向！
   - **标准解药**：**抗积分饱和钳位（Clamping Anti-Windup）**——一旦总输出达到饱和上限且当前误差与积分同号，立即冻结积分累加；并严格限制积分项独立幅值 $|u_I| \le u_{I,\max}$（**在足式与柔顺力控机器人上，更是铁律般令关节层 $K_i = 0$，改用下一节的精确重力前馈消除静差！**）。

```text
  误差积分账本 u_I(t)
    ▲          . - ~ ~ - .  无保护积分饱和 (Windup)：撞墙期间疯狂累计，移开障碍后引发剧烈反冲！
    │       . '           ' .
 u_max ───●==================●─────────── 钳位抗饱和 (Anti-Windup)：触顶即冻结，障碍解除零超调恢复！
    │    /                    \
    └───●──────────────────────●────────► 时间 t
       撞上阻挡                障碍解除
```
2. **暗礁二：编码器离散差分的量化噪声风暴**
   电机并没有直接测角速度的传感器，$\dot{q}$ 靠离散位置差分 $\dot{q}_{\text{raw}, k} = \frac{q_k - q_{k-1}}{\Delta t}$ 算出。假设关节装了一颗常见的 `14-bit` 磁编码器（一圈 $16384$ 格，最小角度分辨率 $\Delta q_{\min} = \frac{2\pi}{16384} \approx 3.83 \times 10^{-4}\,\text{rad}$），控制频率为 `1 kHz`（$\Delta t = 0.001\,\text{s}$）。哪怕关节在跳动 1 个最低有效位（1 LSB），差分出的速度也会瞬间跳变 **$\frac{3.83\times 10^{-4}}{0.001} = 0.383\,\text{rad/s}$**！若微分增益设为 $K_d = 6.0$，电机力矩就会叠加高达 $\pm 2.3\,\text{N}\cdot\text{m}$ 的高频刺耳电流啸叫并严重发热！
   - **标准解药**：对差分速度施加一阶指数移动平均（EMA）低通滤波器 $\hat{\dot{q}}_k = (1 - \alpha)\hat{\dot{q}}_{k-1} + \alpha \dot{q}_{\text{raw}, k}$（其中 $\alpha = \frac{\omega_c \Delta t}{1 + \omega_c \Delta t}$，截止频率 $\omega_c$ 通常选在 $150 \sim 400\,\text{rad/s}$）。切记不可滤波过重（$\alpha$ 过小），否则严重的**相位滞后**会把原本耗散能量的正阻尼变成注入能量的负阻尼，诱发低频发散摆动！
3. **暗礁三：阶跃目标引发的微分冲击（Derivative Kick）**
   当上层规划器或低频策略每 `20 ms` 跳变一次目标角 $q_d$ 时，$(\dot{q}_d - \dot{q})$ 中的 $\dot{q}_d = \Delta q_d / \Delta t$ 会产生针尖脉冲；对于定点调节或阶梯指令，工程上应只对连续变化的实测位置求微分（即写 $-K_d \hat{\dot{q}}$），或由第 `06` 章的样条规划器解析提供光滑的 $\dot{q}_d(t)$。

---

## 3. 解放反馈苦力：重力前馈补偿与计算力矩法（Computed Torque）

### 3.1 为什么纯关节 PD 在地球重力场里必然“软骨下垂”？

在无积分项的纯关节 PD 控制律 $\tau = K_p (q_d - q) - K_d \dot{q}$ 下，令机械臂静止平衡（$\dot{q} = 0,\; \ddot{q} = 0$），代入第 `04` 章动力学方程 $M(q)\ddot{q} + C(q,\dot{q})\dot{q} + g(q) = \tau$，立即得到平衡点 $q_{\text{eq}}$ 满足的静力平衡式：

$$g(q_{\text{eq}}) = K_p (q_d - q_{\text{eq}}) \quad \Longrightarrow \quad e_{\text{ss}} = q_d - q_{\text{eq}} = K_p^{-1} g(q_{\text{eq}}) \neq 0$$

物理图像一目了然：因为虚拟扭簧 $K_p$ 只有在**偏离目标角产生拉长形变 $e_{\text{ss}} \neq 0$** 时才能发力，为了托住沉重的手臂 $g(q)$，机械臂**被迫下垂一段角度**来换取弹簧拉力！如果你试图靠无脑调大 $K_p$（如翻十倍到 $1000\,\text{N}\cdot\text{m}/\text{rad}$）来硬压静差，机械臂就会变成一块僵硬无比的铁板，稍碰桌面就剧烈震颤。

### 3.2 PD + 重力前馈补偿及其李雅普诺夫全局稳定性严格证明

既然我们已经从 URDF 模型中精确知道了任意姿态下的重力矩 $\hat{g}(q)$，何不直接把它作为**前馈（Feedforward）**主动加上去，把反馈环从繁重的抗重力苦力活中彻底解放出来？

$$\tau = K_p (q_d - q) - K_d \dot{q} + g(q)$$

只要模型重力精确（$\hat{g}(q) = g(q)$），哪怕比例增益 $K_p$ 设得像棉花糖一样柔软（如 $K_p = 5\,\text{N}\cdot\text{m}/\text{rad}$），该控制律对任意大初始偏差都能实现**零稳态误差全局渐近稳定**！我们用俄国数学家李雅普诺夫（Lyapunov）的能量思想，五行公式即可领略控制理论的巅峰之美——构造由“系统真实动能 + 虚拟弹簧弹性势能”组成的正定候选能量函数 $V(q, \dot{q}) \ge 0$（仅在 $q = q_d,\ \dot{q} = 0$ 处为零）：

$$V(q, \dot{q}) = \frac{1}{2}\dot{q}^\top M(q)\dot{q} + \frac{1}{2}(q_d - q)^\top K_p (q_d - q) \qquad (K_p \succ 0,\ K_d \succ 0)$$

对时间求导（注意定点调节时 $\dot{q}_d = 0$，故 $\frac{d}{dt}(q_d - q) = -\dot{q}$），代入闭环动力学 $M\ddot{q} = -C\dot{q} - g + \tau = -C\dot{q} + K_p(q_d - q) - K_d\dot{q}$：

$$\dot{V} = \dot{q}^\top M\ddot{q} + \frac{1}{2}\dot{q}^\top \dot{M}\dot{q} - \dot{q}^\top K_p (q_d - q) = -\dot{q}^\top K_d \dot{q} + \frac{1}{2}\underbrace{\dot{q}^\top (\dot{M} - 2C)\dot{q}}_{=\,0\text{（第 04 章斜对称铁律！）}} = -\dot{q}^\top K_d \dot{q} \le 0$$

看！前馈 $g(q)$ 抵消了真实地球引力，非线性科氏力被 $\dot{M} - 2C$ 斜对称性质完美消去，总能量变化率只剩下虚拟阻尼器的纯粹耗散 $-\dot{q}^\top K_d \dot{q} \le 0$！再由拉萨尔不变性原理（LaSalle's Invariance Principle）：当能量不再下降（$\dot{V} = 0 \implies \dot{q} \equiv 0 \implies \ddot{q} \equiv 0$）时，闭环方程退化为 $0 = K_p(q_d - q)$，因 $K_p$ 正定必有 **$q = q_d$** 唯一平衡点！

### 3.3 高速动态轨迹利器：计算力矩法（Computed Torque / 反馈线性化）

当机械臂需要以高速度、高加速度追踪时变参考轨迹 $\big(q_d(t), \dot{q}_d(t), \ddot{q}_d(t)\big)$ 时，连杆惯量耦合 $M(q)\ddot{q}_d$ 与离心科氏甩力 $C(q,\dot{q})\dot{q}$ 也不再能忽略。此时引入**计算力矩控制律（逆动力学反馈线性化）**：

$$\tau = \hat{M}(q)\Big(\ddot{q}_d + K_d(\dot{q}_d - \dot{q}) + K_p(q_d - q)\Big) + \hat{C}(q, \dot{q})\dot{q} + \hat{g}(q)$$

当模型精确（$\hat{M}=M,\ \hat{C}=C,\ \hat{g}=g$）时，代入原动力学方程并左乘 $M(q)^{-1}$，所有强非线性耦合瞬间烟消云散，化为 $n$ 个完全独立解耦的二阶线性误差谐振子（记 $e = q_d - q$）：

$$\ddot{e} + K_d \dot{e} + K_p e = 0$$

此时调参不再靠盲猜：只需指定你想要的闭环响应自然频率 $\omega_n$（如 $\omega_n = 20\,\text{rad/s}$）并取**临界阻尼 $\zeta = 1.0$**（最快响应且绝对零超调！），一行公式直接锁定最优增益对角阵：**$K_p = \omega_n^2 I_n,\; K_d = 2\omega_n I_n$**！

---

## 4. Hogan 笛卡尔空间阻抗控制与柔顺接触边界

### 4.1 笛卡尔阻抗控制律：把钢铁连杆变成可编程三维弹簧

回到开篇的擦玻璃白板与精密轴孔装配（Peg-in-Hole）难题。1985 年 MIT 教授 Neville Hogan 提出了一个颠覆性的控制哲学：**当机器人手掌与坚硬环境接触时，物理定律禁止同时独立指定位置与接触力；控制器真正应该塑造的，是末端误差位移 $(x_d - x)$ 与输出交互力 $F_{\text{task}}$ 之间的动态机械阻抗关系（Mechanical Impedance）！**

设末端当前笛卡尔位置为 $x(q)$，线速度为 $\dot{x} = J(q)\dot{q}$。我们在笛卡尔任务空间里直接安放一组三维虚拟弹簧 $K_x \in \mathbb{R}^{3\times 3}$ 与三维虚拟阻尼器 $D_x \in \mathbb{R}^{3\times 3}$，算出期望笛卡尔虚拟回复力 $F_{\text{imp}} = K_x\big(x_d - x(q)\big) + D_x\big(\dot{x}_d - J(q)\dot{q}\big)$；随后直接调用第 `03` 章的**雅可比转置静力学对偶 $\tau = J(q)^\top F$**（无需任何雅可比求逆！），加上重力补偿，即得**笛卡尔空间阻抗控制律**：

$$\tau = J(q)^\top \Big( K_x \big(x_d - x(q)\big) + D_x \big(\dot{x}_d - J(q)\dot{q}\big) \Big) + \hat{g}(q)$$

（注：若扩展至包含旋转姿态的完整 $SE(3)$ 六维阻抗，只需将位置差 $x_d - x$ 替换为第 `02` 章的李代数旋量误差，并可用操作空间惯量矩阵 $\Lambda(q) = \big(J M^{-1} J^\top\big)^{-1}$ 做动态惯量解耦。）

```text
                玻璃白板刚性表面 (y = y_wall)
  ===================[ 板擦接触点 x(q) ]===================
                     │        ▲
        切向高刚度    │        │ 法向低刚度软弹簧 Ky = 150 N/m
     Kx = 1200 N/m   │        │ (故意将虚拟目标 y_d 设在板面后方 3 cm，
    (字迹丝毫不走样！) ▼        │  自动产生 150 * 0.03 = 4.5 N 温柔恒定擦拭力！)
                              ● 虚拟吸引目标点 x_d = (x_d(t), y_wall + 0.03)
```

看上面这张图有多巧妙！通过将刚度矩阵设为**各向异性对角阵** $K_x = \operatorname{diag}(1200,\; 150)\,\text{N/m}$（若板面倾斜角度为 $R_w$，只需做相似旋转 $K_x = R_w \operatorname{diag}(K_{\text{tan}}, K_{\text{norm}}) R_w^\top$）：哪怕白板支架歪了 `1 cm`，法向接触力也只温和变化 $150 \times 0.01 = 1.5\,\text{N}$，绝不伤及白板分毫，同时水平字迹依然保持亚毫米级刚性跟踪！

更进一步，当机械臂处于不同姿态时，末端等效反射质量并不是各向同性的常数——在高速接触控制中，斯坦福大学 Oussama Khatib 提出了著名的**操作空间控制（Operational Space Control, OSC）**，通过构造笛卡尔空间等效质量矩阵 **$\Lambda(q) = \big(J(q) M(q)^{-1} J(q)^\top\big)^{-1}$** 对任务空间惯量做精确解耦，并将位置误差自然推广为第 `02` 章的 $SE(3)$ 六维几何旋量误差 $e_{6\text{D}} = \big[\log(R^\top R_d)^{\vee\top},\; (p_d - p)^\top\big]^\top$，从而赋予机器人无论在什么伸展构型下都完全均匀一致的羽毛级柔顺触感！

### 4.2 阻抗控制（Impedance）vs 导纳控制（Admittance）选型对偶

如果手头没有准直驱力控臂，只有一台减速比 $N=120$、完全不可反驱且只开放位置指令接口的传统工业谐波机械臂，还能做柔顺力控吗？可以，这时就要切换到对偶的**导纳控制（Admittance Control）**：在手腕法兰处加装一颗昂贵的**六维力/力矩传感器（F/T Sensor）**直接测量外力 $F_{\text{ext}}$，在软件里数值积分虚拟质量—弹簧—阻尼方程 $M_v \ddot{x}_c + D_v \dot{x}_c + K_v (x_c - x_d) = F_{\text{ext}}$ 生成顺应修正位置 $x_c$，喂给底层高刚度位置环！

| 维度 | 阻抗控制（Impedance Control：测运动 $\to$ 出扭矩） | 导纳控制（Admittance Control：测外力 $\to$ 出位置） |
| :--- | :--- | :--- |
| **硬件前提** | 关节支持电流/扭矩直控（QDD 行星模组或关节扭矩传感器），低摩擦可反驱 | 末端必须装**高精度六维力传感器**，底层只需普通高刚度位置伺服接口 |
| **自由空间手感** | 极轻快顺滑（可实现零力全身碰撞感知） | 受限于底层高减速比，仅触摸六维力传感器前端的工具才有效，碰小臂无感知 |
| **接触坚硬环境稳定性** | **天生无源稳定**（接触极硬钢板也不易发散） | **碰硬墙极易高频弹跳震颤！**（硬墙微位移引发剧烈力尖峰，积分延迟导致失稳） |

### 4.3 离散采样与通信延迟诱发的接触自激震荡（敲桌子震颤之谜）

为什么阻抗控制在连续数学公式里绝对无源稳定，但在真机接触硬桌面时，一旦把刚度 $K_p$ 调高或总线延迟变大，手掌就会像电钻一样在桌面上“哒哒哒”疯狂弹跳发散？

原因在于数字控制器并非连续工作，而是每隔采样周期 $\Delta t$ 零阶保持（ZOH）更新一次力矩，且编码器上传与 CAN/EtherCAT 下发存在总链路纯延迟 $\tau_d$。利用小延迟一阶泰勒展开 $q(t - \tau_{\text{eff}}) \approx q(t) - \tau_{\text{eff}} \dot{q}(t)$（其中等效总延迟 $\tau_{\text{eff}} = \frac{\Delta t}{2} + \tau_d$），延迟后的虚拟弹簧力实质上偷偷制造了一项**注入能量的负阻尼**：

$$K_p \big(q_d - q(t - \tau_{\text{eff}})\big) \approx K_p(q_d - q(t)) + \underbrace{\left(K_p \tau_{\text{eff}}\right)}_{\text{寄生负阻尼！}} \dot{q}(t)$$

要让物理阻尼压住这股寄生负阻尼、维持接触无源稳定，有效物理阻尼 $K_d$ 必须满足刚性下界（Colgate 无源性准则核心直觉）：

$$K_d > K_p \left(\frac{\Delta t}{2} + \tau_d\right)$$

> **工程避坑（为什么不能在 50 Hz Python ROS 节点里算高刚度关节 PD？）**：代入数字一算便知！若你在 `50 Hz`（$\Delta t = 20\,\text{ms}$，外加通信延迟 $\tau_d = 10\,\text{ms}$，即 $\tau_{\text{eff}} = 0.02\,\text{s}$）的上层 Python 脚本里跑 $K_p = 400$ 的刚度环，哪怕需要配 $K_d > 8.0$，由于离散差分相位在奈奎斯特频率 `25 Hz` 处早已崩塌，机械臂一碰硬物必定剧烈自激震荡！**一切高刚度弹簧阻尼项 $K_p, K_d$ 必须下沉到 $\ge 1\,\text{kHz}$（$\Delta t \le 1\,\text{ms}$）的底层驱动固件或 C++ 实时核中执行！**

### 4.4 四大经典控制律全景选型对照表

在实际机器人项目中，面对琳琅满目的控制律名称，只需按“是否发生接触”与“硬件执行器类型”两步即可精准对号入座：

| 控制策略 | 核心力矩/指令方程 | 是否需动力学模型 | 最佳应用场景 |
| :--- | :--- | :---: | :--- |
| **纯关节串级 PID** | $\tau = K_p e + K_d \dot{e} + K_i \int e\,dt$ | 否 | 高减速比工业定位臂、传送带跟踪（严禁带大积分碰撞环境） |
| **关节 PD + 重力前馈** | $\tau = K_p e + K_d \dot{e} + \hat{g}(q)$ | 仅需重力项 $\hat{g}(q)$ | 协作臂日常点位运动、零力拖动示教（令 $K_p=0$）、RL 策略底层动作层 |
| **计算力矩法（逆动力学）** | $\tau = \hat{M}(\ddot{q}_d + K_d\dot{e} + K_p e) + \hat{C}\dot{q} + \hat{g}$ | 需完整 $\hat{M}, \hat{C}, \hat{g}$ | 自由空间高速高机动轨迹跟踪（如羽毛球挥拍、快速分拣） |
| **笛卡尔阻抗控制** | $\tau = J^\top\big[K_x(x_d - x) + D_x(\dot{x}_d - \dot{x})\big] + \hat{g}$ | 需雅可比 $J(q)$ 与 $\hat{g}$ | 擦拭打磨、插拔轴孔装配、人机安全共融物理交互 |

---

## 5. 在线仿真实验：重力前馈、计算力矩与笛卡尔阻抗柔顺擦白板对决

下面的纯 Python + `numpy` RK4 物理仿真器构建了一台真实的竖直平面二连杆力控机械臂，并在同一物理世界中定量对决三大核心控制现象：
1. **自由空间悬停与正弦轨迹跟踪**：直观对比纯关节 PD 的**重力软骨下垂（稳态偏差高达 `106.97 mm`）**、PD + 重力前馈的微米级零静差收敛，以及**计算力矩法**在高速轨迹下近 20 倍的跟踪精度跃升；
2. **玻璃白板接触擦拭实验**：在 $y_{\text{wall}} = 0.28\,\text{m}$ 处放置一面刚度高达 $15,000\,\text{N/m}$ 的刚性玻璃白板，故意把参考轨迹设在穿入墙内 `3 cm`（$y_d = 0.31\,\text{m}$）并水平滑动——见证高增益关节 PD 如何不仅爆发 **`96.9 N` 的危险撞击力**，还因关节几何耦合导致水平写字位置跑偏 **`22.64 mm`**；而各向异性**笛卡尔阻抗控制**如何将稳态正压力精准驯服在温柔的 **`4.46 N`**，同时实现 **`0.00 mm`** 切向跟踪误差！
3. **通信延迟破坏接触无源性验证**：对比 `1 ms` 低延迟硬实时环（稳贴白板不弹跳）与 `18 ms` 慢速软件延迟环（违反第 4.3 节无源判据，手掌在白板上反复脱离弹跳自激震荡！）。

```python
import numpy as np


def arm_fk_and_jac(q: np.ndarray, l1: float = 0.32, l2: float = 0.28) -> tuple[np.ndarray, np.ndarray]:
    """竖直平面二连杆末端位置 x=[px, py] 与 2x2 线速度雅可比 J(q)。"""
    q1, q2 = float(q[0]), float(q[1])
    s1, c1 = np.sin(q1), np.cos(q1)
    s12, c12 = np.sin(q1 + q2), np.cos(q1 + q2)
    pos = np.array([l1 * c1 + l2 * c12, l1 * s1 + l2 * s12], dtype=np.float64)
    J = np.array(
        [[-l1 * s1 - l2 * s12, -l2 * s12], [l1 * c1 + l2 * c12, l2 * c12]],
        dtype=np.float64,
    )
    return pos, J


def arm_dynamics(q: np.ndarray, dq: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """包含 QDD 转子反射惯量的二连杆真实物理动力学 M(q), C(q,dq), g(q)。"""
    m1, l1, lc1, I1 = 1.8, 0.32, 0.16, 0.018
    m2, l2, lc2, I2 = 0.9, 0.28, 0.14, 0.008
    grav = 9.81
    q1, q2 = float(q[0]), float(q[1])
    dq1, dq2 = float(dq[0]), float(dq[1])
    c2, s2 = np.cos(q2), np.sin(q2)
    h = m2 * l1 * lc2

    M = np.array(
        [
            [I1 + I2 + m1 * lc1 ** 2 + m2 * (l1 ** 2 + lc2 ** 2 + 2.0 * l1 * lc2 * c2) + 0.015, I2 + m2 * lc2 ** 2 + h * c2],
            [I2 + m2 * lc2 ** 2 + h * c2, I2 + m2 * lc2 ** 2 + 0.010],
        ],
        dtype=np.float64,
    )
    C = np.array([[-h * s2 * dq2, -h * s2 * (dq1 + dq2)], [h * s2 * dq1, 0.0]], dtype=np.float64)
    g_vec = np.array(
        [
            (m1 * lc1 + m2 * l1) * grav * np.cos(q1) + m2 * lc2 * grav * np.cos(q1 + q2),
            m2 * lc2 * grav * np.cos(q1 + q2),
        ],
        dtype=np.float64,
    )
    return M, C, g_vec


def rk4_step(state: np.ndarray, tau: np.ndarray, dt: float, y_wall: float | None = None) -> tuple[np.ndarray, float]:
    """带单边高刚度墙壁接触力 (y >= y_wall 时触发弹性阻尼反力) 的物理步进。"""
    def wall_force(q_s: np.ndarray, dq_s: np.ndarray) -> np.ndarray:
        if y_wall is None:
            return np.zeros(2)
        pos, J = arm_fk_and_jac(q_s)
        vel = J @ dq_s
        pen = pos[1] - y_wall
        if pen > 0.0:
            fy = -15000.0 * pen - 120.0 * max(0.0, vel[1])  # 单边墙壁法向推力 (只推不拉 <= 0)
            return np.array([0.0, min(0.0, fy)], dtype=np.float64)
        return np.zeros(2)

    def deriv(s: np.ndarray) -> np.ndarray:
        q_s, dq_s = s[:2], s[2:]
        M, C, g_v = arm_dynamics(q_s, dq_s)
        _, J = arm_fk_and_jac(q_s)
        f_ext = wall_force(q_s, dq_s)
        ddq = np.linalg.solve(M, tau - C @ dq_s - g_v - 0.05 * dq_s + J.T @ f_ext)
        return np.concatenate([dq_s, ddq])

    k1 = deriv(state)
    k2 = deriv(state + 0.5 * dt * k1)
    k3 = deriv(state + 0.5 * dt * k2)
    k4 = deriv(state + dt * k3)
    next_s = state + (dt / 6.0) * (k1 + 2.0 * k2 + 2.0 * k3 + k4)
    fn_mag = abs(wall_force(next_s[:2], next_s[2:])[1])
    return next_s, fn_mag


if __name__ == "__main__":
    dt = 0.0005  # 2 kHz 物理积分
    # === 实验 1：定点抗重力下垂对比 & 高速正弦轨迹计算力矩法对决 ===
    q_des = np.array([0.35, 0.75])
    pos_des, _ = arm_fk_and_jac(q_des)
    results_hover: dict[str, float] = {}
    for mode in ["pure_pd", "pd_grav_ff"]:
        s = np.array([0.15, 0.50, 0.0, 0.0])
        for _ in range(5000):  # 2.5 秒稳态收敛
            q, dq = s[:2], s[2:]
            _, _, g_hat = arm_dynamics(q, dq)
            tau_cmd = 35.0 * (q_des - q) - 8.0 * dq + (g_hat if mode == "pd_grav_ff" else 0.0)
            s, _ = rk4_step(s, tau_cmd, dt)
        pos_end, _ = arm_fk_and_jac(s[:2])
        results_hover[mode] = float(np.linalg.norm(pos_end - pos_des) * 1000.0)

    # 动态轨迹 (快速挥臂): 对比 PD+重力前馈 vs 计算力矩法 (Computed Torque, wn=25)
    rms_track: dict[str, float] = {}
    omega = 5.0
    for mode in ["pd_grav_ff", "computed_torque"]:
        s = np.array([0.2, 0.8, 0.25 * omega, -0.20 * omega])
        sq_errs = []
        for step in range(2000):
            t = step * dt
            qd = np.array([0.2 + 0.25 * np.sin(omega * t), 0.8 - 0.20 * np.sin(omega * t)])
            dqd = np.array([0.25 * omega * np.cos(omega * t), -0.20 * omega * np.cos(omega * t)])
            ddqd = np.array([-0.25 * (omega ** 2) * np.sin(omega * t), 0.20 * (omega ** 2) * np.sin(omega * t)])
            q, dq = s[:2], s[2:]
            M_h, C_h, g_h = arm_dynamics(q, dq)
            if mode == "pd_grav_ff":
                tau_cmd = 60.0 * (qd - q) + 12.0 * (dqd - dq) + g_h
            else:
                wn = 25.0
                v_acc = ddqd + (2.0 * wn) * (dqd - dq) + (wn ** 2) * (qd - q)
                tau_cmd = M_h @ v_acc + C_h @ dq + g_h + 0.05 * dq
            s, _ = rk4_step(s, tau_cmd, dt)
            sq_errs.append(np.sum((qd - s[:2]) ** 2))
        rms_track[mode] = float(np.rad2deg(np.sqrt(np.mean(sq_errs))))

    print("=== [实验 1] 重力稳态下垂与高速动态轨迹跟踪精度对比 ===")
    print(f"  定点悬停末端笛卡尔静差 -> 纯关节 PD: {results_hover['pure_pd']:.2f} mm | PD + 重力前馈: {results_hover['pd_grav_ff']:.4f} mm")
    print(f"  高速正弦挥臂关节 RMS 误差 -> PD + 重力前馈: {rms_track['pd_grav_ff']:.3f}° | 计算力矩法: {rms_track['computed_torque']:.5f}°")
    assert results_hover["pure_pd"] > 80.0 and results_hover["pd_grav_ff"] < 0.01
    assert rms_track["computed_torque"] < rms_track["pd_grav_ff"] * 0.08

    # === 实验 2：擦玻璃白板遭遇刚性墙面 (y_wall = 0.28m, 虚拟轨迹故意深入 y_d = 0.31m) ===
    y_wall = 0.28
    def simple_ik_2d(xy: np.ndarray) -> np.ndarray:
        l1, l2 = 0.32, 0.28
        c2 = np.clip((xy[0] ** 2 + xy[1] ** 2 - l1 ** 2 - l2 ** 2) / (2.0 * l1 * l2), -1.0, 1.0)
        q2_s = np.arccos(c2)
        q1_s = np.arctan2(xy[1], xy[0]) - np.arctan2(l2 * np.sin(q2_s), l1 + l2 * np.cos(q2_s))
        return np.array([q1_s, q2_s])

    q_init = simple_ik_2d(np.array([0.22, 0.26]))
    print("\n=== [实验 2] 刚性白板接触擦拭 (y_wall=0.28m, 视觉测距穿透误差 3cm) ===")
    wall_metrics: dict[str, tuple[float, float, float]] = {}
    for ctrl in ["stiff_joint_pd", "cartesian_impedance"]:
        s = np.concatenate([q_init, np.zeros(2)])
        peak_fn, steady_fn = 0.0, 0.0
        for step in range(3000):
            t = step * dt
            alpha = min(1.0, t / 0.5)
            xd = np.array([0.22 + 0.10 * alpha, 0.26 + 0.05 * alpha])
            dxd = np.array([0.20 if t < 0.5 else 0.0, 0.10 if t < 0.5 else 0.0])
            q, dq = s[:2], s[2:]
            _, _, g_h = arm_dynamics(q, dq)
            if ctrl == "stiff_joint_pd":
                qd_wall = simple_ik_2d(xd)
                tau_cmd = np.clip(450.0 * (qd_wall - q) - 22.0 * dq + g_h, -80.0, 80.0)
            else:
                pos, J = arm_fk_and_jac(q)
                vel = J @ dq
                Kx = np.diag([1200.0, 150.0])
                Dx = np.diag([65.0, 28.0])
                tau_cmd = J.T @ (Kx @ (xd - pos) + Dx @ (dxd - vel)) + g_h
            s, fn = rk4_step(s, tau_cmd, dt, y_wall=y_wall)
            peak_fn = max(peak_fn, fn)
            steady_fn = fn
        pos_final, _ = arm_fk_and_jac(s[:2])
        x_track_err_mm = abs(pos_final[0] - 0.32) * 1000.0
        wall_metrics[ctrl] = (peak_fn, steady_fn, x_track_err_mm)
        print(
            f"  {ctrl:20s} | 峰值冲击力 = {peak_fn:6.1f} N | 稳态擦拭压力 = {steady_fn:6.2f} N | 切向轨迹误差 = {x_track_err_mm:.2f} mm"
        )

    assert wall_metrics["stiff_joint_pd"][1] > 80.0 and wall_metrics["stiff_joint_pd"][2] > 15.0
    assert 4.0 < wall_metrics["cartesian_impedance"][1] < 5.0 and wall_metrics["cartesian_impedance"][2] < 0.5

    # === 实验 3：通信纯延迟破坏接触无源性 (1 ms 实时环 vs 18 ms 慢速软件环敲桌子震颤) ===
    print("\n=== [实验 3] 笛卡尔高刚度接触下总线延迟诱发弹跳震颤对比 ===")
    bounce_std: dict[int, float] = {}
    for delay_ms in [1, 18]:
        delay_steps = int((delay_ms * 0.001) / dt)
        s = np.concatenate([simple_ik_2d(np.array([0.28, 0.278])), np.zeros(2)])
        tau_fifo = [np.zeros(2) for _ in range(delay_steps + 1)]
        tail_forces = []
        for step in range(2400):
            q, dq = s[:2], s[2:]
            pos, J = arm_fk_and_jac(q)
            _, _, g_h = arm_dynamics(q, dq)
            f_imp = np.diag([1200.0, 900.0]) @ (np.array([0.28, 0.295]) - pos) - np.diag([45.0, 12.0]) @ (J @ dq)
            tau_fifo.append(np.clip(J.T @ f_imp + g_h, -60.0, 60.0))
            s, fn = rk4_step(s, tau_fifo.pop(0), dt, y_wall=y_wall)
            if step > 1600:
                tail_forces.append(fn)
        f_std = float(np.std(tail_forces))
        bounce_std[delay_ms] = f_std
        print(f"  环路延迟 = {delay_ms:2d} ms | 稳态接触力波动标准差 std(F_n) = {f_std:6.2f} N ({'平稳贴合' if f_std < 0.5 else '剧烈敲桌自激震荡!'})")

    assert bounce_std[1] < 0.1 and bounce_std[18] > 15.0
    print("\n所有重力前馈、计算力矩解耦、笛卡尔柔顺阻抗与延迟失稳边界断言全部通过！")
```

运行输出：

```text
=== [实验 1] 重力稳态下垂与高速动态轨迹跟踪精度对比 ===
  定点悬停末端笛卡尔静差 -> 纯关节 PD: 106.97 mm | PD + 重力前馈: 0.0008 mm
  高速正弦挥臂关节 RMS 误差 -> PD + 重力前馈: 0.610° | 计算力矩法: 0.03213°

=== [实验 2] 刚性白板接触擦拭 (y_wall=0.28m, 视觉测距穿透误差 3cm) ===
  stiff_joint_pd       | 峰值冲击力 =   96.9 N | 稳态擦拭压力 =  93.85 N | 切向轨迹误差 = 22.64 mm
  cartesian_impedance  | 峰值冲击力 =   14.2 N | 稳态擦拭压力 =   4.46 N | 切向轨迹误差 = 0.00 mm

=== [实验 3] 笛卡尔高刚度接触下总线延迟诱发弹跳震颤对比 ===
  环路延迟 =  1 ms | 稳态接触力波动标准差 std(F_n) =   0.00 N (平稳贴合)
  环路延迟 = 18 ms | 稳态接触力波动标准差 std(F_n) =  92.87 N (剧烈敲桌自激震荡!)

所有重力前馈、计算力矩解耦、笛卡尔柔顺阻抗与延迟失稳边界断言全部通过！
```

仔细品味上面三组定量数据：在实验 2 中，刚性关节 PD 不仅砸出了 **`93.85 N`** 的危险稳态挤压，还因为墙面卡住了关节角，连累水平写字方向产生了 **`22.64 mm`** 的灾难性偏移；而笛卡尔阻抗控制正交解耦了法向顺应（**`4.46 N`**）与切向跟踪（**`0.00 mm`**）！在实验 3 中，仅仅把环路延迟从 `1 ms` 拉长到 `18 ms`，原本稳贴墙面的机械手立刻爆发标准差逾 **`92 N`** 的剧烈敲桌自激震荡——直观印证了高频硬实时伺服不可替代的物理地位。

---

## 6. 真机 / Sim-to-Real 排错速查表

| 典型故障症状 | 高概率反馈控制根因 | 现场快速定位手段 |
| :--- | :--- | :--- |
| 关节静止不动时电机却发出“滋滋”高频噪音且外壳迅速发烫 | 微分增益 $K_d$ 放大了磁编码器离散差分量化噪声 | 对 $\dot{q}$ 加截止频率 $30\sim 60\,\text{Hz}$ 的一阶低通滤波，或启用驱动器 PLL 速度估算 |
| 手臂撞上阻挡物移开后，突然像发射炮弹一样猛冲过目标点 | 位置/速度环开启了无抗饱和保护的积分项 $K_i$ 发生积分饱和 | 在力控关节彻底关掉 $K_i = 0$ 改加重力前馈 $\hat{g}(q)$，或给积分累加器加硬钳位 |
| 笛卡尔阻抗擦桌面时，手掌在接触瞬间像打桩机一样剧烈弹跳 | 控制循环频率过低（如 `< 200 Hz`）或总线延迟违反 $K_d > K_p(\Delta t/2 + \tau_d)$ | 将阻抗计算下沉至 `1 kHz` C++ 实时线程，或调低接触法向刚度 $K_{\text{norm}}$、适当补大阻尼 |
| 真机低速运动时出现一顿一顿的“爬行现象（Stick-Slip）” | 减速器静摩擦（库仑摩擦）大于微误差产生的 $K_p e$ 弹簧力 | 叠加平滑双曲正切库仑摩擦前馈 $\hat{\tau}_{\text{fric}} = \hat{\tau}_c \tanh(\dot{q} / v_0) + \hat{b}_v \dot{q}$ |

---

## 7. 具身连接点：前后置知识闭环

- **从动力学性质到严格控制稳定证明**：第 `04` 章证明的 $M(q)$ 正定性与 $\dot{M}-2C$ 反对称无源性，在本章第 3.2 节化为了李雅普诺夫能量函数 $\dot{V} = -\dot{q}^\top K_d \dot{q} \le 0$ 干净利落的稳定保证。
- **通往轨迹规划、最优控制与高频软件工程**：本章所有控制器都要求上游提供光滑连续的参考信号 $\big(q_d(t), \dot{q}_d(t), \ddot{q}_d(t)\big)$，且尚未显式处理“电机扭矩上限”与“足底摩擦锥不打滑”等硬不等式约束——下一章 [06 · 最优控制与轨迹生成：时间最优样条、LQR、MPC 与全身控制（WBC）](./06-Optimal-Control-Trajectory-LQR-MPC-WBC.md) 将立刻补齐五次多项式规划与带约束滚动优化；而第 4.3 节揭示的延迟失稳铁律，正是我们在 [09 · ROS 2 DDS 通信中间件、ros2_control 与 C++20 硬实时控制架构](./09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 中消灭内存分配抖动的根本动力。
- **通往强化学习与模仿学习动作空间选型**：为什么在 [12 · 足式与人形强化学习运控：非对称 PPO、步态时钟、RMA 与 AMP](./12-RL-Locomotion-PPO-RMA-and-AMP.md) 与 [14 · 视觉运动模仿学习：ACT 动作分块、时间集成与 Diffusion Policy](./14-Visuomotor-Imitation-ACT-and-Diffusion.md) 中，神经网络几乎从不直接输出裸扭矩 $\tau$，而是输出目标位置偏置 $q_{\text{target}}$ 交给底层 `1 kHz` 低刚度 PD 环转换成扭矩？因为底层 PD 环本质上就是本章的**关节空间弹簧阻尼阻抗器**，为高频接触冲击提供了天然的无延迟无源安全气囊！

---

## 8. 思考与练习

1. **重力下垂定量估算**：一台单连杆机械臂水平伸直（目标角 $q_d = 0\,\text{rad}$）时承受的重力矩为 $g(0) = 12.0\,\text{N}\cdot\text{m}$。若不加重力前馈，仅使用 $K_p = 120\,\text{N}\cdot\text{m}/\text{rad},\ K_d = 10\,\text{N}\cdot\text{m}\cdot\text{s}/\text{rad}$ 的纯 PD 控制，求机械臂稳定后的下垂角度偏差（以度为单位，小角度近似认为 $\cos q \approx 1$）。
   - **参考解析**：由静力平衡 $K_p(q_d - q_{\text{eq}}) = g(q_{\text{eq}}) \approx 12.0$，解得稳态角度下垂量 $e_{\text{ss}} = \frac{12.0}{120.0} = 0.10\,\text{rad} \approx 5.73^\circ$！对于长 $0.5\,\text{m}$ 的手臂，末端直接往下掉了足足 $5\,\text{cm}$，根本抓不到目标物体；而一旦加上准确的重力前馈 $\hat{g}(q)$，稳态下垂瞬间降为 $0^\circ$。
2. **临界阻尼计算力矩调参**：在计算力矩控制下，闭环误差方程化为 $\ddot{e} + k_d \dot{e} + k_p e = 0$。若希望阶跃误差在无任何超调的前提下快速衰减，目标闭环带宽设为 $\omega_n = 30\,\text{rad/s}$，应如何设置标量增益 $k_p$ 与 $k_d$？若实际负载质量比模型估计值重了 $50\%$，系统会偏向过阻尼还是欠阻尼振荡？
   - **参考解析**：标准临界阻尼（$\zeta = 1$）特征多项式为 $s^2 + 2\zeta\omega_n s + \omega_n^2 = (s + \omega_n)^2 = 0$，故取 $k_p = \omega_n^2 = 900\,\text{s}^{-2}$，$k_d = 2\omega_n = 60\,\text{s}^{-1}$。若真实惯量 $M = 1.5\hat{M}$（负载变重而未更新模型），真实方程变为 $1.5\ddot{e} + k_d\dot{e} + k_p e \approx 0$，等效自然频率降为 $\omega_{\text{eff}} = \omega_n/\sqrt{1.5}$，而等效阻尼比变为 $\zeta_{\text{eff}} = \frac{k_d / 1.5}{2\omega_n / \sqrt{1.5}} = \frac{1}{\sqrt{1.5}} \approx 0.816 < 1$，系统会转向**欠阻尼**并出现轻微超调！
3. **倾斜斜面各向异性阻抗旋转**：假设机械臂要打磨一块倾角为 $30^\circ$（法向朝左上，局部表面坐标系相对基座旋转矩阵为 $R_s = \begin{bmatrix}\cos 30^\circ & -\sin 30^\circ \\ \sin 30^\circ & \cos 30^\circ\end{bmatrix}$）的斜面。要求沿斜面切向刚度为 $1000\,\text{N/m}$，垂直斜面法向刚度为 $100\,\text{N/m}$。请写出基座系下的 $2\times 2$ 笛卡尔刚度矩阵 $K_x$。
   - **参考解析**：在表面局部系下对角刚度阵为 $K_{\text{local}} = \operatorname{diag}(1000,\; 100)$。将基座位移误差 $\Delta x$ 先用 $R_s^\top$ 投影到表面局部系乘刚度，再用 $R_s$ 转回基座系，即得对称正定刚度矩阵 $K_x = R_s K_{\text{local}} R_s^\top = \begin{bmatrix} 775 & 389.7 \\ 389.7 & 325 \end{bmatrix}\,\text{N/m}$（非对角耦合项自动实现了斜向柔顺导引！）。
4. **奇异位形下笛卡尔阻抗为何比逆运动学位置控制安全？**
   - **参考解析**：传统“先做笛卡尔差值 $\to$ 雅可比求逆 $J^{-1}\dot{x}$ $\to$ 高刚度关节 PD”流水线在奇异点处遭遇 $J^{-1}$ 奇异爆炸；而笛卡尔阻抗律 $\tau = J(q)^\top F_{\text{imp}} + \hat{g}(q)$ 全程**只用雅可比转置 $J^\top$，绝不求逆**！在完全伸直奇异点处，法向不可动方向的力在 $J^\top$ 投影下自然归零（由骨骼轴向承担），关节扭矩平滑有界，天生免疫奇异飞车。

---

## 参考与延伸阅读

- Neville Hogan, "Impedance Control: An Approach to Manipulation: Part I—Theory, Part II—Implementation, Part III—Applications," *ASME Journal of Dynamic Systems, Measurement, and Control*, 1985（机器人柔顺阻抗控制开山三部曲）。
- Oussama Khatib, "A Unified Approach for Motion and Force Control of Robot Manipulators: The Operational Space Formulation," *IEEE Journal on Robotics and Automation*, 1987（操作空间动力学解耦 $\Lambda(q)$ 与力/位混合控制经典）。
- Karl Johan Åström & Richard M. Murray, *Feedback Systems: An Introduction for Scientists and Engineers*, Princeton University Press, 2nd Ed., 2021（串级 PID、抗积分饱和与相位裕度权威教材）。
- J. Edward Colgate & Gerd G. Schenkel, "Passivity of a Class of Sampled-Data Systems: Application to Haptic Interfaces," *Journal of Robotic Systems*, 1997（离散采样周期与时间延迟破坏接触无源性的严格条件证明）。
