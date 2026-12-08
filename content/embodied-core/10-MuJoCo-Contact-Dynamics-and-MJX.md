# 10 · MuJoCo 软接触求解器、执行器包络校验与 MJX 函数式并行仿真

> **学习目标**：跨越从“自由空间多体摆动”到“接触密集型（Contact-Rich）全身交互”的物理仿真门槛；彻悟刚体静不定悖论与线性互补问题（LCP）的病态根源，掌握 MuJoCo 严格凸二次规划软接触模型、`solref` / `solimp` 弹簧-阻尼阻抗方程、椭圆抗扭摩擦锥（`condim="4"`）与 `implicitfast` 隐式积分器；排查执行器 `autolimits="true"`、`<freejoint/>` 下 `qpos(7)` vs `qvel(6)` 维数错位及无刷电机反电动势“扭矩-转速梯形包络”失配陷阱；领悟 `mjModel` 与 `mjData` 状态分离如何天然契合 `jax.vmap` + `jax.lax.scan` 万级并发与零显存拷贝域随机化。

> **前置建议**：建议先完成 [04 · 刚体多体动力学、转子反射惯量与 URDF / Xacro / MJCF 建模](./04-Rigid-Body-Dynamics-and-URDF-MJCF.md)、[05 · 机器人经典反馈控制：串级 PID、重力前馈与笛卡尔阻抗柔顺控制](./05-Classical-PID-Feedforward-and-Impedance.md) 与 [08 · 构型空间运动规划（A* / RRT* / TrajOpt）、碰撞检测与抓取几何](./08-Motion-Planning-RRT-TrajOpt-and-Grasping.md)；凸优化、数值稳定与纯函数广播思想可对照 [07 · 优化方法与凸性条件](../ai-foundations/数学与数值计算专题/07-优化方法与凸性条件.md)、[08 · 浮点误差与数值稳定](../ai-foundations/数学与数值计算专题/08-浮点误差与数值稳定.md)、[11 · 函数式编程与无副作用数据流](../python-core/11-Functional-Programming.md) 及 [04 · 张量形状、广播与批量计算](../ai-foundations/数学与数值计算专题/04-张量形状广播与批量计算.md)。

---

## 1. 为什么传统刚性碰撞总在发抖，而 MuJoCo 选择“微米级硅胶软垫”？

### 1.1 身体实验与力学悖论：一张四条腿的木椅子，为什么能难倒经典刚体力学？

请低头看一眼你脚下的四脚椅子，或者试着用手掌用力按压桌面感受指腹肉垫的微形变。现在回答一个看似小儿科的理论力学问题：**把一张四条腿绝对刚性不可形变的木椅子轻轻放在绝对坚硬平整的水泥地上，请问每条椅腿各承受地面多少牛顿的支持力？**

经典刚体力学给出的答案令人震惊——**静不定（Statically Indeterminate），方程组无唯一解！** 因为三点就唯一确定一个几何平面，只要第四条椅腿在制造上短了哪怕 $10^{-9}\,\text{m}$（一纳米），在“绝对零形变刚体”假设下，那条短腿就完全悬空受力为 $0\,\text{N}$；下一微秒浮点舍入误差波动 $10^{-16}\,\text{m}$，全部重力又会瞬间跳变转移到另一对角椅腿上！

早期游戏物理引擎（如 ODE、旧版 Bullet）把刚体接触写成**严格线性互补问题（LCP）**：设法向距离为 $r$、法向支持力为 $f_n$，硬性规定 $r \ge 0,\ f_n \ge 0,\ f_n \cdot r = 0$。一旦耦合上库仑干摩擦，LCP 瞬间退化为 NP-hard 非凸难题（甚至出现无解或无穷多解的 **Painlevé 摩擦自锁悖论**），而且 $r = 0$ 处 $90^\circ$ 直角硬墙导数完全不连续，导致机器狗脚掌触地或二指夹爪捏物时高频弹跳抖振！

### 1.2 指尖软垫哲学：从病态互补到严格凸二次规划（Strictly Convex QP）

华盛顿大学的 Emanuel Todorov 教授在缔造 **MuJoCo（Multi-Joint dynamics with Contact）** 时回归了一个朴素的生物力学真相：**真实物理世界根本不存在无穷大刚度的绝对刚体！** 人类指尖包覆着柔软的指纹真皮，四足机器人脚底裹着聚氨酯橡胶垫——正是这层允许发生 $0.1 \sim 2\,\text{mm}$ 弹性微渗透的“弹簧-阻尼软垫”，让四条椅腿同时柔顺分担重量，让接触力随压入深度处处连续可微！

```text
  【传统刚体 LCP 硬互补约束 (f_n * r = 0)】         【MuJoCo 凸优化软接触模型 (a_ref = -b*v - k*r)】
      法向力 f_n ▲                                      法向力 f_n ▲          微米级虚拟弹簧-阻尼软垫
                 │  直角拐点不可导！                                │       ╱  严格凸正定 Hessian，解唯一存在!
                 │  多接触点静不定跳变                              │     ╱    牛顿法 3~5 步二次收敛至机器精度
                 │                                                  │   ╱
  ───────────────┼──────────► 距离 r                 ─────────┬─────┼──╱────────► 穿透残差 r
               0 │ (严禁 r < 0)                        微穿透 r<0    0  (允许亚毫米级可控软渗透)
```

在广义速度空间（第 04 章推导的质量矩阵 $M(q)$ 含电机反射惯量 `armature`）中引入轻微接触柔顺正则项 $R_{\text{reg}} > 0$ 后，MuJoCo 将正向接触动力学对偶化为一个**严格凸优化问题**。无论全身同时发生多少个闭环接触点，接触力永远**全局唯一、随状态光滑变化且支持解析求导**！

### 1.3 透视 `solref` 与 `solimp` 白盒公式（彻底告别盲目调参）

当两个碰撞几何体发生法向穿透残差 $r < 0$（单位 $\text{m}$）且沿约束法向相对速度为 $v$ 时，MuJoCo 期望约束空间产生如下二阶弹簧-阻尼**参考恢复加速度**（与第 05 章笛卡尔阻抗控制同源！）：

$$a_{\text{ref}} = -b v - k r$$

在标准正参数模式下，等效阻尼 $b$ 与等效刚度 $k$ 由 **`solref = (timeconst, dampratio)`** 与 **`solimp = (d_0, d_width, width, midpoint, power)`** 精确决定：

$$b = \frac{2}{d_{\text{width}} \cdot \text{timeconst}}, \qquad k = \frac{d(r)}{d_{\text{width}}^2 \cdot \text{timeconst}^2 \cdot \text{dampratio}^2}$$

请精准把握这三个参数的工程物理意义：
1. **非线性渐进阻抗 $d(r) \in [d_0,\ d_{\text{width}}] \subset (0, 1)$**：表征约束抵抗外力的强硬程度（越趋近 $1$ 越硬）。默认 `solimp="0.9 0.95 0.001 0.5 2"` 意味着：刚轻轻挨上表面（$|r| \approx 0$）时阻抗为较柔的 $d_0 = 0.90$；当压入深度跨过过渡层厚度 `width = 1 mm` 后，阻抗平滑爬升至 $d_{\text{width}} = 0.95$——完美复刻“表皮微柔缓冲、深层骨骼变硬”的触觉层次！
2. **`solref` 正负双模式约定**：填正数如默认 `"0.02 1.0"` 代表恢复时间常数 $\tau_c = 20\,\text{ms}$、临界阻尼比 $\zeta = 1.0$（触地迅速吸能贴合而不反弹）；若做精密弹簧台架对标，填入两个**负数** `solref="-stiffness -damping"`（如 `"-5000 -120"`），引擎便跳过换算直接取 $k = 5000,\ b = 120$！

> **工程避坑（`timeconst >= 2 * timestep` 采样稳定铁律）**：初学者常嫌机器人脚底微陷 $2\,\text{mm}$，在物理步长 `timestep="0.002"` 下把 `timeconst` 盲目改成 `"0.0005"`。由于离散采样间隔比弹簧恢复特征时间还长，触地单步就会反向过冲注入虚假正能量，导致机器人当场炸飞上天！**永远保证 `timeconst >= 2 * timestep`**；若需极刚硬地面，必须同步缩小 `timestep`！

### 1.4 摩擦锥模型、`condim="4"` 抗扭软指与 `implicitfast` 积分器选型

衔接第 08 章第 3.2 节的抓取几何，MuJoCo 为不同算力与精度需求提供了丰富的摩擦与积分档位：

| 核心配置项 | MJCF 推荐声明 | 物理机理与数值优势 | 典型适用场景 |
| :--- | :--- | :--- | :--- |
| **金字塔近似摩擦锥** | `<option cone="pyramidal"/>` | 多面体线性约束近似圆锥，GPU 线程束无复杂分支 | **MJX 万级并行 RL 训练默认首选** |
| **真实各向同性椭圆锥** | `<option cone="elliptic"/>` | 严格二阶锥 $\sqrt{f_x^2 + f_y^2} \le \mu f_n$，各方向最大静摩擦严格一致 | CPU 高保真 Sim-to-Sim 交叉验真、原地旋转步态 |
| **软指抗扭接触维数** | `condim="4"` + `noslip_iterations="3"` | 在三维平动摩擦外增加**绕接触法向扭转摩擦**并消除微蠕动滑移 | **SO-101 / 二指夹爪捏圆柱水瓶防低头翻转必开！** |
| **快速隐式积分器** | `<option integrator="implicitfast"/>` | 对关节阻尼与肌腱增益做隐式线性化，略去非对称科氏偏导保 SPD 正定 Cholesky 分解 | **耗时媲美单步显式欧拉，但在高增益 $K_d$ 与大阻尼下绝不振荡发散！** |

### 1.5 对偶严格凸二次规划（Dual Convex QP）与正则化矩阵 $R_{\text{reg}}$ 推导

为什么第 1.1 节那张“四脚木椅静不定无唯一解”的世纪难题，加了 `solimp` 阻抗 $d(r) \in (0, 1)$ 后就能保证唯一全局最优解？让我们用三步线性代数揭开 MuJoCo 接触求解器的数学底牌。

回顾第 04 章的刚体动力学方程 $M(q)\dot{v} + c(q, v) = \tau + J_c(q)^\top f_c$，其中 $J_c$ 为接触点约束雅可比矩阵，$f_c$ 为待求的接触约束力。若无任何接触（$f_c = 0$），系统的自由无约束加速度为 $a_{\text{free}} = M^{-1}(\tau - c)$，切入约束空间得到无约束约束加速度 $J_c a_{\text{free}}$。引入真实接触力 $f_c$ 后，约束空间实际加速度为：

$$a_c = J_c \dot{v} = \underbrace{J_c M^{-1} J_c^\top}_{A \text{ (Delassus 逆惯量矩阵)}} f_c + J_c a_{\text{free}}$$

在四脚木椅等冗余多点接触下，接触维数大于刚体自由度或几何共面，导致 Delassus 矩阵 $A = J_c M^{-1} J_c^\top$ **秩亏奇异（半正定而非严格正定）**！MuJoCo 的点睛之笔是在对偶目标函数中加入由阻抗 $d(r)$ 控制的对角软约束正则化矩阵 $R_{\text{reg}} = \operatorname{diag}\!\Bigl(\frac{1 - d(r_i)}{d(r_i)} \hat{A}_{ii}\Bigr) > \mathbf{0}$，转化为求解接触力 $f_c \in \mathcal{K}_{\mu}$（摩擦锥凸集）的**严格凸二次规划**：

$$\min_{f_c \in \mathcal{K}_{\mu}} \; \frac{1}{2} f_c^\top \bigl(A + R_{\text{reg}}\bigr) f_c + f_c^\top \bigl(J_c a_{\text{free}} - a_{\text{ref}}\bigr)$$

请欣赏这个方程的数学威力：由于 $A \succeq 0$ 且只要 $d(r) < 1$ 就有 $R_{\text{reg}} \succ 0$，海森矩阵 $H = A + R_{\text{reg}}$ **永远严格对称正定**，且摩擦锥 $\mathcal{K}_\mu$ 是严格凸集！因此根据凸优化基本定理：无论椅子有四条腿还是四十条腿，全局极小值点 $f_c^*$ **必然存在且绝对唯一**；当无摩擦锥截断时一阶最优条件 $(A + R_{\text{reg}})f_c = a_{\text{ref}} - J_c a_{\text{free}}$ 更揭示了阻抗 $d(r) \to 1$ 时 $R_{\text{reg}} \to 0$（趋近绝对硬约束），而 $d(r) = 0.95$ 时仅留 $5\%$ 的微米级柔顺退让便彻底驯服了静不定奇异性！

---

## 2. 执行器三大隐性陷阱：`autolimits`、浮动基错位与电机扭矩-转速包络

无数团队在仿真里把人形行走或机械臂翻转训得行云流水，一刷进真机却在第一秒扑街。罪魁祸首往往藏在执行器层以下三处静默失配中。

### 2.1 `ctrlrange` vs `forcerange` 与 `forcelimited` 默认失效大坑

在 MJCF `<actuator>` 中，`ctrlrange` 限制输入信号 `data.ctrl`（对 `<position kp="50"/>` 而言是目标角度弧度！），而 **`forcerange`** 才限制电机最终输出到关节轴上的真实广义力矩！
**最阴险的默认行为**：如果你在 `<motor>` 上只写了 `forcerange="-24.0 24.0"`，却**既没写 `forcelimited="true"`，也没在顶层声明 `<compiler autolimits="true"/>`**，那么 `model.actuator_forcelimited` 依然为 `0`——MuJoCo 会把 `forcerange` 当空气，任由神经网络输出 $3000\,\text{N\cdot m}$ 的超自然神力作弊过关！

### 2.2 浮动基（`<freejoint/>`）下 `qpos(7)` 与 `qvel(6)` 的永恒下标错位

固定底座机械臂的 `qpos` 与 `qvel` 维度完全相等；但四足或人形机器人躯干挂上 6 自由度 `<freejoint/>` 后，位姿用 `3` 维坐标加 `4` 维单位四元数 `(qw, qx, qy, qz)` 表示（占 **7 维**），而空间线速度与角速度仅占 **6 维**！

```text
  浮动基机器人状态数组布局（nq = 7 + n_joints,  nv = 6 + n_joints —— 同一关节永远错开 1 位！）
  data.qpos : [ x, y, z, qw, qx, qy, qz │  q_hip,  q_knee,  q_ankle, ... ]  ◄── 关节角从下标 7 起
  data.qvel : [ vx, vy, vz, wx, wy, wz  │ dq_hip, dq_knee, dq_ankle, ... ]  ◄── 关节速从下标 6 起
```

> **工程避坑（严禁硬编码魔数切片）**：绝不要在通用控制函数里手写 `data.qpos[7:]` 并假设其顺序与 `actuator` 严格对齐！工业标准做法是先取 `jnt_ids = model.actuator_trnid[:, 0]`，再查表 `model.jnt_qposadr[jnt_ids]` 与 `model.jnt_dofadr[jnt_ids]` 精确寻址。另外请注意：**MuJoCo 原生四元数顺序为 `(w, x, y, z)`**，而第 09 章 ROS 2 TF2 与第 11 章早期 Isaac Gym 习惯 `(x, y, z, w)`，跨框架迁移漏转顺序会让机器人一上电就四脚朝天！

### 2.3 真机无刷电机不是矩形恒力矩源：反电动势“扭矩-转速梯形包络”

即便开启了 `autolimits="true"` 矩形框限幅，仿真里的机器人在高速甩腿迈步时仍会发出真机物理上根本达不到的力矩。回顾第 01 章机电执行器物理：**高速旋转的永磁无刷电机同时是一台发电机！** 关节角速度 $\dot{q}$ 越高，转子切割磁感线产生的**反电动势（Back-EMF）** $E_{\text{bemf}} \propto \dot{q}$ 越逼近锂电池母线电压 $V_{\text{bus}}$，压得进去的最大相电流随之线性坍缩：

```text
            输出力矩 tau ▲
        +tau_peak (24) ──┼───────────────────────╲  ◄── 母线电压反电动势斜坡上限
   (第 II 象限：再生制动)│  (第 I 象限：正向驱动)  ╲     tau <= tau_stall * (1 - dq / w_max)
  ───────────────────────┼───────────────────────────╲──────► 关节角速度 dq (rad/s)
          -w_max         │          0          w_corner  +w_max (空载最高转速，驱动力矩归零!)
            ╲────────────┼────────────────────────────┼── -tau_peak (-18，支持非对称上下界)
```

在仿真控制循环中显式嵌入这层**峰值电流水平线 $\cap$ 反电动势电压斜线**交割而成的平行四边形/梯形包络裁剪，能立竿见影治愈真机快跑时“前腿甩不到位绊倒”的顽疾。

### 2.4 MJCF 四类内置执行器语义对比与碰撞位掩码（`contype` / `conaffinity`）

在编写或审计开源机器人 XML（如 `mujoco_menagerie` 中的 Unitree H1 / Go2 / SO-101）时，务必分清 `<actuator>` 快捷标签背后的广义力方程 $F = g \cdot u + b_0 + b_1 q + b_2 \dot{q}$，以及碰撞过滤位掩码规则：

| MJCF 执行器标签 | 控制输入 `data.ctrl` 物理量纲 | 隐式积分耦合 (`implicitfast`) | 典型硬件映射场景 |
| :--- | :--- | :--- | :--- |
| **`<motor/>`** | 直接力矩指令（乘以传动比 `gear`） | 无内置反馈，需外部手写 PD 循环 | 准直驱力控关节（QDD）、RL 纯力矩控制 |
| **`<position kp kv/>`** | **期望关节角 $q_d$（单位 $\text{rad}$ 或 $\text{m}$）** | **原生支持！** `kv/dampratio` 直接合入隐式矩阵对角线，大步长绝对稳定 | 工业位置舵机（如 SO-101 STS3215 总线舵机）及 50 Hz RL 目标角输出 |
| **`<velocity kv/>`** | 期望关节角速度 $\dot{q}_d$（单位 $\text{rad/s}$） | 原生支持速度阻尼隐式求解 | 差速底盘驱动轮、传送带辊筒 |
| **`<general/>`** | 自定义 `gainprm` / `biasprm` / `dynprm` | 视 `biastype="affine"` 配置而定 | 气动人工肌肉、带一阶低通电流环动态的执行器 |

此外，为了在 MJX GPU 并行时裁掉无意义的全身自碰撞对，MuJoCo 采用 32 位无符号整数位掩码 **`contype`** 与 **`conaffinity`**：两个几何体 `geom1` 与 `geom2` 进入窄相碰撞检测的充要条件是按位与非零：

$$\bigl(\text{contype}_1 \ \& \ \text{conaffinity}_2\bigr) \neq 0 \quad \text{或} \quad \bigl(\text{contype}_2 \ \& \ \text{conaffinity}_1\bigr) \neq 0$$

例如将地面设为 `contype="1" conaffinity="1"`，将四只脚掌设为 `contype="2" conaffinity="1"`，而将其余躯干大腿视觉几何设为 `contype="0" conaffinity="0"`，即可精准实现“脚掌只与地面碰撞、脚掌之间互不检测”的极速过滤！

### 2.5 MJCF `<sensor>` 本体传感绑定与 `<keyframe>` 初始半蹲关键帧规范

在构建与第 07 章状态估计和第 12 章强化学习无缝对接的 MJCF 模型时，切忌从全局世界坐标系硬抠机身速度充当传感器，而应在躯干重心挂载 `<site name="imu_site"/>` 并显式声明 `<sensor>` 与 `<keyframe>` 站立初值（对应 `mujoco.mj_resetDataKeyframe(model, data, 0)`）：

```xml
<!-- 标准具身机器人 MJCF 传感器与半蹲初始关键帧模板 -->
<sensor>
  <gyro name="base_gyro" site="imu_site" noise="0.01"/>
  <accelerometer name="base_acc" site="imu_site" noise="0.05"/>
  <framequat name="base_quat" objtype="site" objname="imu_site"/>
  <touch name="fl_foot_touch" site="fl_foot_site"/>
</sensor>

<keyframe>
  <!-- 预设微屈膝半蹲姿态 home，避免全零直腿奇异构型一上电就锁死膝关节! -->
  <key name="home" qpos="0 0 0.34  1 0 0 0  0 0.8 -1.6  0 0.8 -1.6  0 0.8 -1.6  0 0.8 -1.6"/>
</keyframe>
```

通过 `data.sensordata` 读取的 `<accelerometer>` 天然严格遵守第 07 章推导的**机体系比力物理定义**（静止平放输出 $+9.81\,\text{m/s}^2$），从源头上消灭仿真与真机 IMU 的坐标系及重力符号鸿沟！

---

## 3. 从 `mjModel` / `mjData` 分离到 MJX 函数式万级并发与零拷贝域随机化

### 3.1 静态乐谱 `mjModel` 与动态草稿纸 `mjData`：天生为 `jax.vmap` 而生

传统面向对象物理引擎习惯把连杆质量与瞬时速度全揉进同一个有状态对象 `sim.step()` 原地篡改内存，一旦想在单张 GPU 上并发跑 `4096` 台机器人就会深陷指针追逐与显存爆炸泥潭。而 MuJoCo 在底层 C 结构体设计上早就完成了惊艳的**无状态纯函数化分离**：
- **`mjModel`（不可变静态乐谱）**：收纳连杆质量、几何尺寸、`solref` 等编译期拓扑常量，跑十亿步只读不变；
- **`mjData`（瞬时动态状态）**：收纳 `qpos`、`qvel`、`ctrl` 与接触力缓冲。

当 Google DeepMind 将其移植到 JAX/XLA 推出 **MJX** 时，单步物理演化天然就是你在 [11 · 函数式编程与无副作用数据流](../python-core/11-Functional-Programming.md) 学过的**纯函数** $\text{data}_{t+1} = \operatorname{mjx.step}(\text{model},\ \text{data}_t)$！配合 `@jax.jit`、**`jax.vmap(..., in_axes=(None, 0))`**（`model` 设 `None` 在 GPU 缓存只存唯一一份零拷贝共享，`data` 沿第 `0` 轴并行切分 4096 份！）以及将多步物理分频融进单次内核启动的 **`jax.lax.scan`**，即可在单卡上轰出数十万至数百万 FPS 的接触仿真吞吐！

```text
  mjx_model (只读静态骨架, 唯一 1 份常驻 GPU 高速缓存)
  ┌──────────────────────────┐
  │ geom, jnt, solref, mesh  │ ──► in_axes = None (零显存复制广播至全部 4096 环境!)
  └──────────────────────────┘
                │
                ▼  @jax.jit + jax.vmap(_env_substeps) + jax.lax.scan (10步内循环融合)
  ┌─────────────────────────────────────────────────────────────────────────┐
  │ Env 0    : mjx_data[0]    (qpos, qvel, contact) + ctrl[0]    ──► next_0 │
  │ Env 1    : mjx_data[1]    (qpos, qvel, contact) + ctrl[1]    ──► next_1 │
  │   ...          ...              (全程驻留显存，零 Python 往返)    ...   │
  │ Env 4095 : mjx_data[4095] (qpos, qvel, contact) + ctrl[4095] ──► next_N │
  └─────────────────────────────────────────────────────────────────────────┘
```

### 3.2 标准 MuJoCo CPU 6D 接触力提取与 MJX PyTree 定制域随机化范式

下面分别给出两段生产级框架代码：第一段展示原生 `mujoco` CPU 引擎下启用 `autolimits="true"`、查表对齐下标，并调用 `mj_contactForce` 提取 6D 接触旋量 `[f_n, f_t1, f_t2, tau_torsion, tau_roll1, tau_roll2]`；第二段展示 **MJX 批处理初始化、`lax.scan` 物理子步融合，以及利用 PyTree 定制 `in_axes` 仅对摩擦和质量做按环境域随机化（省下 99% 静态网格显存）**的工业绝技！

```python
# 范式一：原生 MuJoCo C 引擎精准查表控制与 6D 接触力提取（需安装 pip install mujoco）
import mujoco
import numpy as np

XML_HOPPER = """
<mujoco model="safe_hopper">
  <compiler angle="radian" autolimits="true"/>
  <option timestep="0.002" integrator="implicitfast" cone="elliptic"/>
  <worldbody>
    <geom name="floor" type="plane" size="2 2 0.1" condim="4" solref="0.02 1.0"/>
    <body name="torso" pos="0 0 0.55">
      <joint name="z_slide" type="slide" axis="0 0 1" damping="0.2"/>
      <geom type="box" size="0.1 0.1 0.05" mass="3.0"/>
      <body name="leg" pos="0 0 -0.05">
        <joint name="hip" type="hinge" axis="0 1 0" armature="0.015" damping="0.2"/>
        <geom name="foot" type="capsule" fromto="0 0 0 0 0 -0.35" size="0.035" mass="0.8" condim="4"/>
      </body>
    </body>
  </worldbody>
  <actuator>
    <motor name="hip_act" joint="hip" forcerange="-18.0 24.0"/>
  </actuator>
</mujoco>
"""


def get_foot_normal_and_torsion(model: mujoco.MjModel, data: mujoco.MjData, foot_name: str = "foot") -> tuple[float, float]:
    """遍历活跃接触点，累加指定几何体的法向支持力 f_n 与 condim=4 绕法线抗扭力矩 |tau_n|。"""
    foot_id = mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_GEOM, foot_name)
    wrench_6d = np.zeros(6, dtype=np.float64)
    total_fn, total_torsion = 0.0, 0.0
    for i in range(data.ncon):
        c = data.contact[i]
        if c.geom1 == foot_id or c.geom2 == foot_id:
            mujoco.mj_contactForce(model, data, i, wrench_6d)
            total_fn += wrench_6d[0]             # 局部接触系第 0 维恒为法向力 f_n >= 0
            total_torsion += abs(wrench_6d[3])   # 第 3 维为 condim >= 4 激活的指垫扭转摩擦力矩
    return float(total_fn), float(total_torsion)


def step_safe_mujoco_cpu() -> None:
    model = mujoco.MjModel.from_xml_string(XML_HOPPER)
    data = mujoco.MjData(model)
    assert model.actuator_forcelimited[0] == 1  # autolimits="true" 自动激活限幅!

    jnt_ids = model.actuator_trnid[:, 0]
    qpos_adr, dof_adr = model.jnt_qposadr[jnt_ids], model.jnt_dofadr[jnt_ids]

    for _ in range(300):
        tau = 50.0 * (0.30 - data.qpos[qpos_adr]) - 2.0 * data.qvel[dof_adr]
        data.ctrl[:] = np.clip(tau, model.actuator_forcerange[:, 0], model.actuator_forcerange[:, 1])
        mujoco.mj_step(model, data)
```

```python
# 范式二：MJX GPU 万级并发 Rollout + PyTree 零冗余显存域随机化（需安装 mujoco-mjx jax）
import jax
import jax.numpy as jnp
from mujoco import mjx


def build_domain_randomized_mjx_step(mj_model, n_envs: int = 4096, decimation: int = 10):
    mjx_model = mjx.put_model(mj_model)
    base_data = mjx.make_data(mjx_model)

    # 1. 严禁直接 vmap 单份 base_data! 必须先通过 vmap 生成具有 (n_envs, ...) 批次轴的初始状态
    keys = jax.random.split(jax.random.PRNGKey(0), n_envs + 2)
    batched_data = jax.vmap(
        lambda k: base_data.replace(qpos=base_data.qpos + jax.random.uniform(k, base_data.qpos.shape, minval=-0.03, maxval=0.03))
    )(keys[:n_envs])

    # 2. 仅扩充 geom_friction 与 body_mass 为 (n_envs, ...)，其余上百个静态网格字段保持单份零拷贝!
    fric_scale = jax.random.uniform(keys[-2], (n_envs, 1, 1), minval=0.5, maxval=1.25)
    mass_scale = jax.random.uniform(keys[-1], (n_envs, mjx_model.nbody), minval=0.85, maxval=1.15)
    dr_model = mjx_model.tree_replace({
        "geom_friction": mjx_model.geom_friction[None, :, :] * fric_scale,
        "body_mass": mjx_model.body_mass[None, :] * mass_scale,
    })
    model_axes = jax.tree_util.tree_map(lambda _: None, mjx_model).tree_replace(
        {"geom_friction": 0, "body_mass": 0}
    )

    # 3. 用 lax.scan 将 10 个底层物理子步封入单次 XLA 编译核，零 Python 解释器往返开销!
    @jax.jit
    def rollout_control_step(data_batch, ctrl_batch):
        def _env_substeps(m_slice, d_init, c):
            d_final, _ = jax.lax.scan(
                lambda d, _: (mjx.step(m_slice, d), None), d_init.replace(ctrl=c), None, length=decimation
            )
            return d_final

        return jax.vmap(_env_substeps, in_axes=(model_axes, 0, 0))(dr_model, data_batch, ctrl_batch)

    return batched_data, rollout_control_step
```

---

## 4. 在线可运行纯 NumPy 实验：软接触采样爆炸边界与电机扭矩-转速包络

无需安装 MuJoCo 或 GPU 驱动，下面这段纯 `numpy` 脚本从底层精确复现了 MuJoCo 官方分段幂次阻抗函数 `solimp` / `solref` 动力学积分器以及无刷电机反电动势梯形包络裁剪器。点击 **`▶ 在线运行`** 即可直观验证：
1. 接触阻抗 $d(r)$ 如何从表皮浅触碰的 `0.90` 平滑硬化至深层的 `0.95`；
2. 物理步长 `dt = 0.002 s` 下，合规 `timeconst = 0.02 s` 实现零反弹临界阻尼稳稳落地，而违背采样定理的 `timeconst = 0.001 s (< 2*dt)` 如何瞬间炸飞至 **`0.86 m`** 高空！
3. 当关节转速从静止加速至空载极速 `20 rad/s` 时，请求 `30 N·m` 大力矩如何沿反电动势斜坡依次被真实电压物理压低为 `[24.0, 18.0, 9.0, 0.0] N·m`！

```python
import numpy as np


def mujoco_solimp_d(
    penetration_m: float,
    solimp: tuple[float, float, float, float, float] = (0.9, 0.95, 0.001, 0.5, 2.0),
) -> float:
    """严格复现 MuJoCo 官方分段幂函数计算随穿透残差 |r| 平滑爬升的约束阻抗 d(r) in [d0, d_width]。"""
    d0, d_width, width, midpoint, power = solimp
    if width <= 1e-12:
        return d_width
    x = float(np.clip(abs(penetration_m) / width, 0.0, 1.0))
    if x <= 0.0:
        return d0
    if x >= 1.0:
        return d_width
    if power == 1.0:
        y = x
    elif x <= midpoint:
        y = (x**power) / (midpoint ** (power - 1.0))
    else:
        y = 1.0 - ((1.0 - x) ** power) / ((1.0 - midpoint) ** (power - 1.0))
    return float(d0 + y * (d_width - d0))


def simulate_soft_contact_drop(
    dt: float,
    timeconst: float,
    dampratio: float = 1.0,
    steps: int = 400,
) -> tuple[float, float]:
    """模拟单腿足端从 z=0.05m 自由跌落触地 (z=0)，返回最终稳态足高与触地后最大弹跳高度。"""
    z, vz = 0.05, 0.0
    touched = False
    max_rebound_z = 0.0
    solimp = (0.9, 0.95, 0.001, 0.5, 2.0)
    d_width = solimp[1]

    for _ in range(steps):
        if z < 0.0:  # 发生软穿透残差 r = z < 0
            touched = True
            d_r = mujoco_solimp_d(z, solimp)
            b = 2.0 / (d_width * timeconst)
            k = d_r / ((d_width**2) * (timeconst**2) * (dampratio**2))
            a_contact = max(0.0, -b * vz - k * z)  # 单向法向支撑力只推不拉 (f_n >= 0)
        else:
            a_contact = 0.0

        vz += (a_contact - 9.81) * dt
        z += vz * dt
        if touched:
            max_rebound_z = max(max_rebound_z, z)
    return z, max_rebound_z


def clip_torque_speed_envelope(
    tau_cmd: np.ndarray,
    dq_rad_s: np.ndarray,
    f_min: np.ndarray,
    f_max: np.ndarray,
    tau_stall: float = 36.0,
    omega_max: float = 20.0,
) -> np.ndarray:
    """联合裁剪非对称峰值电流边界 [f_min, f_max] 与无刷电机母线反电动势扭矩-转速梯形包络。"""
    bemf_upper = tau_stall * (1.0 - dq_rad_s / omega_max)
    bemf_lower = -tau_stall * (1.0 + dq_rad_s / omega_max)
    eff_min = np.maximum(f_min, bemf_lower)
    eff_max = np.minimum(f_max, bemf_upper)
    return np.clip(tau_cmd, np.minimum(eff_min, eff_max), np.maximum(eff_min, eff_max))


if __name__ == "__main__":
    # 1. 验证表皮到深层的非线性阻抗硬化曲线
    assert np.isclose(mujoco_solimp_d(0.0), 0.90) and np.isclose(mujoco_solimp_d(-0.002), 0.95)

    # 2. 验证 solref 采样稳定边界：timeconst >= 2*dt 稳贴地面 vs timeconst < 2*dt 注入虚能爆炸
    z_ok, reb_ok = simulate_soft_contact_drop(dt=0.002, timeconst=0.02, dampratio=1.0)
    z_bad, reb_bad = simulate_soft_contact_drop(dt=0.002, timeconst=0.001, dampratio=1.0)
    print(f"[合规 solref=0.020s >= 2*dt] 稳态微渗透 z={z_ok*1000:.2f} mm, 触地最高反弹={reb_ok*1000:.2f} mm (零弹跳贴地!)")
    print(f"[违约 solref=0.001s <  2*dt] 数值爆炸弹飞高度={reb_bad:.2f} m  (违背离散采样稳定下界!)")
    assert -0.005 < z_ok <= 0.0 and reb_ok == 0.0 and reb_bad > 0.50

    # 3. 验证电机反电动势高速降额（非对称峰值 [-18, +24] N*m, 堵转斜率起点 36 N*m, 空载极速 20 rad/s）
    dq_grid = np.array([0.0, 10.0, 15.0, 20.0])
    tau_req = np.full(4, 30.0)
    tau_real = clip_torque_speed_envelope(
        tau_req, dq_grid, f_min=np.full(4, -18.0), f_max=np.full(4, 24.0), tau_stall=36.0, omega_max=20.0
    )
    print(f"[外特性包络] 关节角速度 {dq_grid.tolist()} rad/s 时请求 30 N·m -> 真实可用力矩: {np.round(tau_real, 2).tolist()} N·m")
    assert np.allclose(tau_real, [24.0, 18.0, 9.0, 0.0])
    print("All MuJoCo Soft-Contact Impedance & Motor Torque-Speed Envelope checks PASSED!")
```

---

## 5. MuJoCo / MJX 常见排错与 Sim-to-Sim 交叉验真清单

| 异常表征 | 根因诊断 | 修复处方 |
| :--- | :--- | :--- |
| 足底踩地剧烈弹跳甚至整机飞出屏幕 (`NaN`) | `solref` 的 `timeconst < 2 * timestep`，或高关节阻尼下用了显式欧拉积分 | 确保 `timeconst >= 2 * timestep`、`dampratio >= 1.0`，并将积分器切换为 `implicitfast` |
| MJX 报错 `vmap in_axes=(None, 0)` 维度不匹配 | 把未批处理的单环境 `mjx.make_data()`（`qpos` 形状 `(nq,)`）直接传给了 `vmap` | 先用 `jax.vmap(reset_single_env)(keys)` 生成形状 `(n_envs, nq)` 的批状态 |
| MJX GPU 训练帧率远低于预期 | 导入了未简化的 `.stl` 网格碰撞体，或保留了全身几十对冗余碰撞对引发 Warp 分支发散 | 碰撞层换胶囊体/盒体基元，用显式 `<pair>` 仅保留脚掌/指尖有效接触对，设 `cone="pyramidal"` |
| 二指夹起圆柱水杯后杯子缓慢旋转溜滑下落 | 默认 `condim="3"` 缺乏绕接触法线扭转摩擦，且软接触存在微米级蠕动 | 指尖与被抓物改设 `condim="4"` 赋予抗扭摩擦系数，CPU 验真开启 `noslip_iterations="3"` |

> **工程黄金习惯（Sim-to-Sim 跨引擎交叉验真）**：MJX 为压榨百万级吞吐通常只跑 `4~6` 步金字塔锥迭代；任何在 MJX（或下一章 Isaac Lab PhysX 5）上训好的 RL 策略，**上真机前必须导回原版 MuJoCo CPU C 引擎（开启 `cone="elliptic"`、`noslip_iterations="3"` 及电机梯形包络裁剪）跑通盲测**——能活着跨过异构物理引擎鸿沟的策略，上真机一次成功率提升数倍！

---

## 6. 具身连接点：前后置知识闭环

- **多体动力学与阻抗控制 → 凸优化接触求解器**：本章软约束参考加速度 $a_{\text{ref}} = -bv - kr$ 与 `implicitfast` 矩阵分解，直接承接了 [04 · 刚体多体动力学、转子反射惯量与 URDF / Xacro / MJCF 建模](./04-Rigid-Body-Dynamics-and-URDF-MJCF.md) 的关节空间惯量矩阵与 [05 · 机器人经典反馈控制：串级 PID、重力前馈与笛卡尔阻抗柔顺控制](./05-Classical-PID-Feedforward-and-Impedance.md) 的弹簧-阻尼物理模型。
- **纯函数式编程与 PyTree 广播 → 单卡百万步演化**：`mjModel` / `mjData` 的无副作用剥离与定制 `in_axes` 树映射，将 [11 · 函数式编程与无副作用数据流](../python-core/11-Functional-Programming.md) 与 [04 · 张量形状、广播与批量计算](../ai-foundations/数学与数值计算专题/04-张量形状广播与批量计算.md) 推向了 GPU 编译加速的极致。
- **赋能双仿真器互验、全身强化学习与开源真机实战**：
  - 本章建立的电机扭矩-转速包络与 CPU 高精度接触求解，将与下一章 [11 · NVIDIA Isaac Lab GPU 万级并发仿真、USD 克隆与域随机化工程](./11-Isaac-Lab-Parallel-Sim-and-Randomization.md) 构成工业界标准的 **Isaac Lab 训练 $\leftrightarrow$ MuJoCo 验证（Sim-to-Sim）** 闭环；
  - 共同支撑 [12 · 足式与人形强化学习运控：非对称 PPO、步态时钟、RMA 与 AMP](./12-RL-Locomotion-PPO-RMA-and-AMP.md)、[13 · 主从/VR 全身遥操作、运动重定向与 Sim-to-Real 真机安全状态机](./13-Whole-Body-Teleop-and-Sim2Real-Safety.md)，以及毕业实战章 [16 · 开源硬件与端到端毕业实战：SO-101 组装标定、采数微调与真机验收](./16-Open-Hardware-SO101-Capstone.md) 中 `trs_so_arm100` 虚拟机械臂零成本预演！

---

## 7. 常见误区

- **误以为在 `<motor>` 标签写了 `forcerange` 就自动生效**：漏写 `<compiler autolimits="true"/>` 或 `forcelimited="true"` 时限幅完全不触发；且矩形框限幅无法模拟高速摆腿时的反电动势电压衰减。
- **在浮动基机器人上用同一下标切片 `data.qpos` 与 `data.qvel`**：`<freejoint/>` 在 `qpos` 占 7 维（`qw, qx, qy, qz`）、在 `qvel` 占 6 维，硬编码相同偏移会让全身关节位置与角速度整体错位一格！
- **在 Python `for` 循环里单步调用 `@jax.jit` 包装的 `mjx.step`**：每走 `2 ms` 就退回 Python 主机调度会彻底抵消 GPU 加速；多步物理分频（Decimation）必须用 `jax.lax.scan` 融合进同一个 XLA 编译函数。
- **混淆 `solref` 正负号语义**：正数 `(0.02, 1.0)` 是 `(时间常数, 阻尼比)`，负数 `(-5000, -100)` 才是直接赋值 `(-刚度 k, -阻尼 b)`，切勿一正一负混填。

---

## 小结

- **凸优化软接触**：MuJoCo 以亚毫米级虚拟弹簧-阻尼软垫化解刚体静不定与 LCP 病态难题，通过 `solref`（牢记 `timeconst >= 2 * timestep`）与 `solimp` 调控恢复加速度，配合 `implicitfast` 与 `condim="4"` 兼顾速度与灵巧抗扭精度。
- **执行器物理对齐三重门**：必开 `autolimits="true"`，必用 `jnt_qposadr` / `jnt_dofadr` 查表消解浮动基 7 vs 6 维数差，必加直流无刷电机“扭矩-转速梯形外特性包络”裁剪。
- **MJX 函数式并行**：依托 `mjModel` 与 `mjData` 的纯函数状态剥离，利用批初始化 + `jax.vmap` + `jax.lax.scan` + PyTree 局部 `in_axes` 随机化，即可实现零冗余显存的万级并发训练。

---

## 练习与参考答案

1. **离散采样稳定边界分析**：某同学将物理步长设为 `timestep = 0.005`（200 Hz），随后为了减少脚掌触地微陷，将地面 `solref` 改为 `"0.003 1.0"`，结果机器人刚一落地就飞出天际报 `NaN`。请解释数学原因并给出两种合法修复方式。
   - **参考答案**：`timeconst = 0.003 s` 小于两倍物理步长 $2 \times \text{timestep} = 0.010\,\text{s}$，违背了虚拟弹簧-阻尼恢复动态的离散采样稳定下界，导致单步积分产生大于 $1$ 的反向速度放大增益注入无穷能量。合法修复方式：①保持步长不变，将 `timeconst` 调回安全范围（如 `"0.015 1.0"` 或 `"0.02 1.0"`）；②若业务确需 `3 ms` 硬接触响应，必须同步将物理步长缩小至 `timestep <= 0.001`（1 kHz）并搭配 `integrator="implicitfast"`。
2. **执行器限幅代码审计**：请指出控制代码 `tau = np.clip(tau, -model.actuator_forcerange[:, 1], model.actuator_forcerange[:, 1])` 潜藏的两处工程 Bug。
   - **参考答案**：①错误假设所有执行器的上下限关于零点对称，遇到单向拉索肌腱 `[0.0, 40.0]` 或非对称液压/重力偏置关节 `[-18.0, +24.0]` 时会算错负向限幅，下界必须读取 `model.actuator_forcerange[:, 0]`；②未检查 `model.actuator_forcelimited` 布尔掩码，若模型中混有未设限执行器或 `<position>` 伺服执行器，盲目对称截断会破坏控制指令。
3. **电机反电动势高速扑街诊断**：四足机器人在仿真中设了 `forcerange="-24 24"` 训练高速奔跑，仿真里摆动腿在角速度达 `18 rad/s` 时仍输出了 `22 N·m` 正向加速力矩；但部署到真机（堵转斜线起点力矩 `36 N·m`，空载最高转速 `20 rad/s`）时前腿总是甩不到位而绊倒，为什么？
   - **参考答案**：仿真仅做了静态矩形框限幅，忽略了无刷电机高速区的反电动势电压饱和。当真机关节转速达 $\dot{q} = 18\,\text{rad/s}$ 时，母线电压所能驱动的最大正向力矩已沿斜坡暴跌至 $36 \times (1 - 18/20) = \mathbf{3.6\,\text{N\cdot m}}$，连仿真请求值 `22 N·m` 的六分之一都不到！在仿真每步控制量后串入本章 `clip_torque_speed_envelope` 梯形包络裁剪即可彻底对齐真机高速外特性。
4. **MJX PyTree 域随机化显存优化**：为什么默认 `jax.vmap(mjx.step, in_axes=(None, 0))` 把 `mjx_model` 轴设为 `None`？如果要让 `4096` 个并行环境各自拥有不同的足底摩擦系数与连杆质量，怎样在不复制 4096 份网格顶点的前提下优雅实现？
   - **参考答案**：`mjx_model` 存放静态几何与拓扑常量，设 `None` 可在单张显卡高速缓存中只存一份供全部环境零拷贝共享；若需局部域随机化，利用 JAX PyTree 的 `mjx_model.tree_replace(...)` 仅将 `geom_friction` 与 `body_mass` 两个数组沿第 `0` 维扩充为 `(4096, ...)`，同时构造同构的 `model_axes` 树（仅这两个叶子标 `0`，其余上百个大字段仍标 `None`）传入 `in_axes=(model_axes, 0)`，额外显存开销不足数兆字节！
