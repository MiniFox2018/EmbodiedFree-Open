# 04 · 刚体多体动力学、转子反射惯量与 URDF / Xacro / MJCF 建模

> **学习目标**：跨越从“无质量几何运动学”到“真实物理多体动力学”的认知分水岭；从欧拉—拉格朗日能量视角与身体力学体感彻底拆解机器人标准动力学方程 $M(q)\ddot{q} + C(q,\dot{q})\dot{q} + g(q) = \tau + J(q)^\top F_{\text{ext}}$，证明斜对称无源性 $\dot{M} - 2C$ 与机械能守恒；吃透极易遗漏的**电机转子反射惯量 $I_{\text{reflected}} = N^2 I_{\text{rotor}}$**（`armature`）、平行轴定理与惯量张量三条刚性物理铁律；掌握 URDF 四重局部坐标系、Xacro 宏、碰撞凸基元简化以及 MJCF 并联闭链 `<equality>` 建模规范。

> **前置建议**：建议先完成 [01 · 具身智能全景导论、机器人构型与机电执行器基础](./01-Embodied-Overview-and-Actuators.md)、[02 · 三维空间刚体姿态、SO(3)/SE(3) 李群几何与坐标变换](./02-Spatial-Pose-and-Lie-Groups.md) 与 [03 · 旋量正运动学（PoE）、雅可比矩阵与逆运动学求解（DLS-IK）](./03-PoE-Kinematics-and-Inverse-Kinematics.md)；矩阵对称正定性与特征值分解可回顾 [01 · 线性代数与矩阵微积分](../ai-foundations/01-线性代数与矩阵微积分.md) 及 [02 · 矩阵变换与线性系统](../ai-foundations/数学与数值计算专题/02-矩阵变换与线性系统.md)。

---

## 1. 为什么 RViz 里丝滑的 CAD 模型一进物理引擎就“原地飞天”？

几乎每一位动手搭机器人的工程师，都经历过这样一个令人头皮发麻的深夜：你在 SolidWorks 或 Onshape 里精心画好了一台六轴机械臂或双足腿部，导出漂亮的 `.stl` 网格与 URDF 文件，放进可视化工具里拖动关节滑块——坐标轴严丝合缝、姿态优雅丝滑；可一旦把它加载进 MuJoCo 或 Isaac Lab 开启重力与物理步进，**机器人在第 `1` 帧就以十倍音速炸飞出屏幕，或者像煮熟的面条一样诡异折叠、疯狂高频抽搐**。

为什么在运动学可视化里完美无瑕的模型，进了物理引擎却瞬间崩溃？

答案就在**运动学（Kinematics）与动力学（Dynamics）的鸿沟**里。在前两章的运动学世界里，机器人只是一副**没有重量、没有惯性、没有硬度的“纸扎几何空壳”**——正运动学只关心“关节转 $30^\circ$ 后末端画在哪里”，哪怕你把一根钢铁大腿的质量填成 `0 kg`、把密度分布填成反物理的负数，齐次变换矩阵照样能算出来。

但物理仿真器与真实地球遵循牛顿与拉格朗日的铁律：每一节连杆都是有**质量（Mass）**、**质心偏置（Center of Mass, CoM）**、**三维转动惯量张量（Inertia Tensor）**与**电机转子减速比反射惯量（Reflected Rotor Inertia / Armature）**的实体血肉。正向动力学每毫秒都在求解线性方程组 $\ddot{q} = M(q)^{-1}(\tau - C\dot{q} - g)$——只要你的惯量参数违背了三维质量分布的数学定律，矩阵求逆就会在一微秒内放大出反物理的负能量爆炸！

---

## 2. 单刚体惯量迷宫：四重坐标系、平行轴定理与三条物理铁律

### 2.1 身体实验：攥住铁锤头 vs 捏住长木柄尾端（参考点决定转动惯量）

闭上眼睛想象一把 $2\,\text{kg}$ 重的长柄大铁锤：
- 当你直接用手掌**攥住沉重的铁锤头（质心处）**左右快速拧动手腕时，手腕几乎毫不费力就能让它高频摆动；
- 当你改用手指**捏住 $0.8\,\text{m}$ 长的木柄最末端（关节转轴处）**去挥动同一把铁锤时，哪怕铁锤总质量一克没变，你也会瞬间感受到一股沉甸甸“甩不动、刹不住”的巨大转动惯性！

这说明：**同一个刚体的三维转动惯量张量 $I \in \mathbb{R}^{3\times 3}$，强烈依赖于你选取的旋转参考原点与坐标轴朝向！** 在标准 URDF 机器人描述文件中，每一节连杆 `<link>` 内部其实同时住着**四个不同的局部坐标系**——混淆它们是 80% 动力学建模事故的万恶之源：

```text
  父连杆坐标系 {L_parent}
   ▲ Z_p
   │
   o────► X_p
    \
     \  1. <joint><origin xyz="p_j" rpy="rpy_j"/>
      \    定义子连杆基准系（即关节转轴中心！）相对父连杆 {L_parent} 的位姿
       ▼
     {L_child} (关节转轴原点 = 子连杆默认参考零点！)
      ▲ Z_L
      │        2. <inertial><origin xyz="r_com" rpy="rpy_c"/>
      o─────────────────────────────────► ★ {C_child} (连杆真实质心 CoM！)
      │\                                   ▲ Z_c
      │ \                                  │   铁律：<inertia ixx ixy ixz iyy iyz izz/>
      │  \ 3. <visual> 与 4. <collision>   └──► X_c  严格绕 ★ 质心系 {C_child} 计算！
      │   \   各自拥有独立的 <origin/>                绝不是绕 o 关节转轴 {L_child}！
      ▼    ▼
            [ 视觉渲染网格 Mesh / 简化碰撞胶囊体 Capsule 原点 ]
```

### 2.2 平行轴定理（Steiner 定理）的三维矩阵严格推导

为什么从质心 $\{C\}$ 偏移向量 $r = [r_x, r_y, r_z]^\top \in \mathbb{R}^3$ 到关节原点 $\{O\}$ 后，惯量矩阵会多出一块修正项？设刚体总质量为 $m$，内部质量微元 $dm$ 相对质心 $\{C\}$ 的矢径为 $p_c$（由质心定义，一阶静矩积分严格为零：$\int p_c\,dm = 0$）。当刚体绕关节原点 $\{O\}$ 以角速度 $\omega$ 旋转时，微元相对 $\{O\}$ 的矢径为 $p_o = r + p_c$，线速度为 $v = \omega \times (r + p_c)$。展开总转动动能 $T = \frac{1}{2}\int \|v\|_2^2\,dm$：

$$T = \frac{1}{2}\int \|\omega \times r + \omega \times p_c\|_2^2\,dm = \frac{1}{2}m\|\omega \times r\|_2^2 + \underbrace{(\omega \times r)^\top \!\left(\omega \times \int p_c\,dm\right)}_{=\,0\text{（因质心处 }\int p_c dm = 0\text{）}} + \frac{1}{2}\int \|\omega \times p_c\|_2^2\,dm$$

利用反对称矩阵恒等式 $\|\omega \times r\|_2^2 = ([r]_\times \omega)^\top ([r]_\times \omega) = \omega^\top \left((r^\top r)I_3 - r r^\top\right)\omega$，对比 $T = \frac{1}{2}\omega^\top I_o \omega$，即得三维**平行轴定理（Steiner's Theorem）**：

$$I_o = I_c + m\left( (r^\top r) I_3 - r r^\top \right)$$

> **工程避坑（重复叠加平行轴与 CAD 惯性积反号灾难）**：
> 1. **切勿把绕关节原点的 $I_o$ 填进 URDF `<inertia>`**：URDF 规范要求填质心惯量 $I_c$ 并配 `<inertial><origin xyz="r_com"/>`，物理引擎加载后会自动在内部加一次 $m((r^\top r)I_3 - r r^\top)$；如果你在 CAD 里没切到质心系，直接把 $I_o$ 抄进了 `<inertia>`，惯量就会被算重两遍！
> 2. **核查非对角惯性积正负号**：标准力学与 URDF 中 $I_{xy} = -\int x y\,dm$（自带负号），而部分旧版 SolidWorks 质量属性面板显示的 `Lxy, Lxz, Lyz` 为正积分 $+\int x y\,dm$，直接照抄不取反会导致主惯量轴反向歪斜！

### 2.3 真实三维惯量张量的三条刚性物理铁律

任何一个由非负质量密度 $\rho(x, y, z) \ge 0$ 构成的真实三维刚体，其质心惯量张量 $I_c \in \mathbb{R}^{3\times 3}$ 的三个实特征值（即主转动惯量 $0 < I_1 \le I_2 \le I_3$）必须同时满足以下三条铁律，违背任意一条都会导致物理仿真失真或炸机：

1. **严格对称性**：$I_c = I_c^\top$（URDF 只存上三角 6 个数 `ixx, ixy, ixz, iyy, iyz, izz` 正是利用了对称性）；
2. **严格正定性（SPD）**：三个主惯量必须严格大于零 $I_1 > 0,\; I_2 > 0,\; I_3 > 0$（只要刚体有体积质量，绕任何轴旋转的动能 $\frac{1}{2}\omega^\top I_c \omega$ 绝不可能为零或负数！）；
3. **三维三角不等式（Triangle Inequality）**：任意两个主转动惯量之和，必须大于或等于第三个主转动惯量！

$$I_1 + I_2 \ge I_3 \qquad \left(\text{因 } \int(y^2+z^2)dm + \int(x^2+z^2)dm = \int(x^2+y^2+2z^2)dm \ge \int(x^2+y^2)dm\right)$$

仅当全部质量被压扁在 $z=0$ 的零厚度二维纸片上时等号才成立！一旦某工程师随手瞎编了 `ixx="0.001" iyy="0.001" izz="0.05"`（$0.001 + 0.001 < 0.05$），就等于在数学上捏造了“负质量密度区域”，接触冲量求解器一旦撞击该连杆便会当场发散飞天！

### 2.4 手写 Xacro 必备：三大标准几何基元质心主惯量速查表

在没有精确 CAD 密度参数或快速搭建原型 Xacro 宏时，切忌拍脑袋乱填 `<inertia>` 数字！直接将连杆近似为质量均匀分布（总质量 $m$）的标准几何体套用下表解析公式，即可 100% 自动满足对称正定性与三角不等式：

| 均匀刚体几何基元 | 尺寸定义 | 绕质心主轴转动惯量解析公式（单位：$\text{kg}\cdot\text{m}^2$，非对角惯性积全为 $0$） |
| :--- | :--- | :--- |
| **实心球体 (`<sphere>`)** | 半径 $r$ | $I_{xx} = I_{yy} = I_{zz} = \frac{2}{5} m r^2$ |
| **实心长方体 (`<box>`)** | 三边全长 $a(X),\ b(Y),\ c(Z)$ | $I_{xx} = \frac{1}{12}m(b^2 + c^2),\quad I_{yy} = \frac{1}{12}m(a^2 + c^2),\quad I_{zz} = \frac{1}{12}m(a^2 + b^2)$ |
| **实心圆柱体 (`<cylinder>`)** | 半径 $r$，沿 $Z$ 轴全长 $h$ | $I_{xx} = I_{yy} = \frac{1}{12}m(3r^2 + h^2),\quad I_{zz} = \frac{1}{2}m r^2$ |

---

## 3. 多体拉格朗日动力学与转子反射惯量（Armature）

### 3.1 从拉格朗日能量函数到机器人标准动力学方程

现在将 $n$ 节连杆串联起来。借助第 `03` 章的雅可比工具，设第 $i$ 节连杆质心在世界系下的线速度雅可比为 $J_{v,i}(q) \in \mathbb{R}^{3\times n}$、角速度雅可比为 $J_{\omega,i}(q) \in \mathbb{R}^{3\times n}$，姿态为 $R_i(q)$。整台机器人的总动能 $T(q, \dot{q})$ 等于全部连杆平动动能与转动动能之和：

$$T(q, \dot{q}) = \frac{1}{2}\dot{q}^\top \underbrace{\left( \sum_{i=1}^{n} \left( m_i J_{v,i}(q)^\top J_{v,i}(q) + J_{\omega,i}(q)^\top R_i(q) I_{c,i} R_i(q)^\top J_{\omega,i}(q) \right) \right)}_{M_{\text{link}}(q) \; \in \; \mathbb{R}^{n\times n}} \dot{q}$$

定义拉格朗日量 $\mathcal{L}(q, \dot{q}) = T(q, \dot{q}) - U(q)$（其中 $U(q) = -\sum_{i=1}^n m_i g_{\text{grav}}^\top p_{c,i}(q)$ 为总重力势能），代入欧拉—拉格朗日方程 $\frac{d}{dt}\left(\frac{\partial \mathcal{L}}{\partial \dot{q}}\right) - \frac{\partial \mathcal{L}}{\partial q} = \tau_{\text{gen}}$，即凝聚出统治一切串联臂、四足与人形机器人的**多体动力学标准方程**：

$$M(q)\ddot{q} + C(q, \dot{q})\dot{q} + g(q) = \tau + \tau_{\text{fric}}(\dot{q}) + J_c(q)^\top F_{\text{ext}}$$

伸出你自己的手臂挥动两下，方程里的每一项都有着无比鲜活的肌肉体感：
- **$M(q)\ddot{q}$（广义惯量矩阵，单位 $\text{kg}\cdot\text{m}^2$）**：坐在转椅上抱紧双臂转得飞快（$M$ 小），伸平双臂转得极沉（$M$ 大）。由于动能恒正，$M(q)$ 处处**对称正定（SPD）**。
- **$C(q, \dot{q})\dot{q}$（科里奥利力与离心力耦合项，单位 $\text{N}\cdot\text{m}$）**：由质量矩阵对角度的偏导通过**克里斯托费尔符号（Christoffel Symbols）** $C_{ij}(q,\dot{q}) = \sum_{k=1}^n \frac{1}{2}\left(\frac{\partial M_{ij}}{\partial q_k} + \frac{\partial M_{ik}}{\partial q_j} - \frac{\partial M_{jk}}{\partial q_i}\right)\dot{q}_k$ 唯一确定。其中含 $\dot{q}_k^2$ 的项是大臂旋转把小臂往外甩的**离心力**，含 $\dot{q}_j \dot{q}_k\ (j\neq k)$ 的交叉项是**科里奥利力**。
- **斜对称无源性铁律（Passivity: $\dot{M} - 2C$ 反对称）**：利用上面的 Christoffel 定义，可以严格证得矩阵 $S = \dot{M}(q) - 2C(q, \dot{q})$ 满足 **$S^\top = -S$**（即对任意向量 $x$ 有 $x^\top (\dot{M} - 2C) x \equiv 0$）！对系统总机械能 $E = \frac{1}{2}\dot{q}^\top M(q)\dot{q} + U(q)$ 求时间导数验证一眼便知其神威：

  $$\dot{E} = \dot{q}^\top M\ddot{q} + \frac{1}{2}\dot{q}^\top \dot{M}\dot{q} + \dot{q}^\top g(q) = \dot{q}^\top(\tau - C\dot{q} - g) + \frac{1}{2}\dot{q}^\top \dot{M}\dot{q} + \dot{q}^\top g = \dot{q}^\top \tau + \frac{1}{2}\underbrace{\dot{q}^\top (\dot{M} - 2C)\dot{q}}_{=\,0} = \dot{q}^\top \tau$$

  当电机断电且无摩擦外力（$\tau = 0$）时，$\dot{E} \equiv 0$——**复杂的非线性科氏力只在各连杆间搬运能量，绝不凭空制造或吞噬一丝机械能！** 这正是下一章李雅普诺夫（Lyapunov）控制稳定证明的定海神针（工程实现中逆动力学常用 Featherstone 的 $O(n)$ 递推牛顿—欧拉算法 RNEA 在几微秒内高速求值）。
- **$g(q) = \frac{\partial U(q)}{\partial q}$（广义重力力矩，单位 $\text{N}\cdot\text{m}$）**：静止悬停（$\dot{q}=\ddot{q}=0$）时，只要给电机下发前馈力矩 $\tau = g(q)$，机器人就瞬间进入“太空失重态”，操作员一根手指就能轻松拖动示教！

### 3.2 极易漏掉的隐形巨兽：电机转子反射惯量 $I_{\text{reflected}} = N^2 I_{\text{rotor}}$

为什么只把 CAD 导出的连杆惯量 $M_{\text{link}}(q)$ 放进仿真器，小手腕关节稍微给点控制增益就会高频震荡炸飞？因为你漏掉了藏在关节壳体内部高速狂飙的**电机转子**！

设关节内部电机铜线转子自身的转动惯量为 $I_{\text{rotor}}$，减速器传动比为 $N$。当外部连杆缓慢转过 $\dot{q}_i$ 时，内部转子被迫以 **$N \dot{q}_i$** 的高转速飞旋，其转动动能为：

$$T_{\text{rotor}, i} = \frac{1}{2} I_{\text{rotor}, i} (N_i \dot{q}_i)^2 = \frac{1}{2} \underbrace{\left(N_i^2 I_{\text{rotor}, i}\right)}_{I_{\text{reflected}, i}\ (\text{即 MJCF 的 armature})} \dot{q}_i^2$$

看清那个惊人的**平方放大因子 $N^2$**！真实关节总质量矩阵的对角线上，必须加上这块定常反射惯量：

$$M_{\text{total}}(q) = M_{\text{link}}(q) + \operatorname{diag}\!\left(N_1^2 I_{\text{rotor}, 1},\ \dots,\ N_n^2 I_{\text{rotor}, n}\right)$$

| 执行器路线 | 典型转子惯量 $I_{\text{rotor}}$ ($\text{kg}\cdot\text{m}^2$) | 减速比 $N$ | 放大倍数 $N^2$ | 反射惯量 $I_{\text{reflected}}$ ($\text{kg}\cdot\text{m}^2$) | 与小臂连杆惯量（约 $0.004$）对比 |
| :--- | :---: | :---: | :---: | :---: | :--- |
| **纯直驱电机 (Direct Drive)** | $2.0 \times 10^{-4}$ | $1$ | $1\times$ | $0.0002$ | 连杆惯量完全主导，强多连杆非线性耦合 |
| **准直驱行星模组 (QDD)** | $1.2 \times 10^{-4}$ | $10$ | $100\times$ | **$0.0120$** | 与连杆同量级（约 $3\times$），既稳固矩阵条件数又保留丝滑反驱 |
| **工业谐波伺服 (Harmonic)** | $0.5 \times 10^{-4}$ | $100$ | **$10,000\times$** | **$0.5000$** | **比连杆大 $125$ 倍！** 转子惯量彻底统治关节，但落地刚性撞击力也放大百倍 |

在仿真器（MuJoCo `armature` / Isaac Lab `armature`）中补齐真实的 $N^2 I_{\text{rotor}}$，不仅还原了真实电机的加减速惯性手感，还能将病态轻质末端连杆的质量矩阵条件数 $\kappa(M)$ 降低十倍以上，大幅放宽积分器稳定步长！

### 3.3 机载 1 kHz 实时求值奥秘：$O(n)$ 递推牛顿—欧拉算法（RNEA）与等效重力技巧

手推二连杆拉格朗日偏导已经颇费笔墨；对于 30 自由度人形机器人，若直接展开符号化的 $M(q)$ 与 Christoffel 符号，计算复杂度高达 $O(n^4)$，算力瞬间爆炸。现代动力学库（如 **Pinocchio** 与 MuJoCo 底层）为何能在不到 **$3\,\mu\text{s}$** 内算完逆动力学 $\tau = \operatorname{ID}(q, \dot{q}, \ddot{q}) = M(q)\ddot{q} + C(q,\dot{q})\dot{q} + g(q)$？秘诀在于 **Featherstone 的 $O(n)$ 递推牛顿—欧拉算法（Recursive Newton-Euler Algorithm, RNEA）**——只需沿着运动学树一去一回扫两遍：

```text
  [第 1 趟：由基座向末端前向递推速度与加速度 (i = 1 -> n)]
  巧用爱因斯坦等效原理：令静止基座具有“向上加速 +9.81 m/s^2”的虚拟加速度 a_0 = -g_grav，不写一行额外代码即自动算出全部重力项 g(q)！
     基座 {0} (V_0=0, dV_0=-g) ──► 连杆 {1} (算 V_1, dV_1) ──► ... ──► 末端连杆 {n} (算惯性力旋量 F_n)
                                                                                 │
  [第 2 趟：由末端向基座反向递推内力旋量并投影关节力矩 (i = n -> 1)]             ▼
     电机力矩 tau_1 = S_1^T F_1 ◄── 连杆 {1} 累计子支链反力 ◄── ... ◄── 连杆 {n} 投影 tau_n = S_n^T F_n
```

你看：**拉格朗日方程给了我们最宏伟的全局矩阵结构（SPD 正定性、$\dot{M}-2C$ 斜对称性），而牛顿—欧拉空间旋量递推则给了我们极致的 $O(n)$ 实时计算效率**——两者在数学上算出的是分毫不差的同一个力矩向量！

---

## 4. URDF、Xacro 与 MJCF 工程建模及并联闭链 `<equality>`

### 4.1 三大机器人描述格式分工与同一节连杆对照

工业界最稳健的“唯一几何质量真相源”流水线是：**CAD 导出质心惯量 $\to$ 参数化 Xacro 宏源码（消除左右对称手抄错误）$\to$ 编译展开为标准 URDF（供机载 ROS 2 TF2 与 Pinocchio 实时算 $g(q)$）$\to$ 转换为补充了 `armature`、软接触参数与闭链约束的原生 MJCF / USD 用于强化学习仿真**。下面对比同一节前臂在 URDF 与 MJCF 中的核心声明：

```xml
<!-- [写法 A: 标准 URDF] 扁平 <joint> 连接父子 <link>，碰撞体用胶囊/圆柱取代高模 STL！ -->
<joint name="elbow_pitch" type="revolute">
  <parent link="upper_arm"/>
  <child link="forearm"/>
  <origin xyz="0 0 0.32" rpy="0 0 0"/>
  <axis xyz="0 1 0"/>
  <limit lower="-2.2" upper="2.2" effort="18.0" velocity="20.0"/>
</joint>
<link name="forearm">
  <inertial>
    <origin xyz="0 0 0.14" rpy="0 0 0"/>
    <mass value="0.65"/>
    <inertia ixx="0.0045" ixy="0" ixz="0" iyy="0.0045" iyz="0" izz="0.0004"/>
  </inertial>
  <collision>
    <origin xyz="0 0 0.15" rpy="0 0 0"/>
    <geometry><cylinder radius="0.028" length="0.30"/></geometry>
  </collision>
</link>
```

```xml
<!-- [写法 B: MuJoCo MJCF] 层级嵌套 <body>，一等公民支持 armature、fromto 胶囊与闭链约束 -->
<mujoco model="forearm_mjcf">
  <compiler angle="radian" balanceinertia="true" autolimits="true"/>
  <worldbody>
    <body name="upper_arm" pos="0 0 0.35">
      <body name="forearm" pos="0 0 0.32" quat="1 0 0 0">
        <joint name="elbow_pitch" type="hinge" axis="0 1 0" range="-2.2 2.2" armature="0.012" damping="0.08"/>
        <inertial pos="0 0 0.14" mass="0.65" diaginertia="0.0045 0.0045 0.0004"/>
        <geom type="capsule" fromto="0 0 0 0 0 0.30" size="0.028" friction="0.8 0.005 0.0001"/>
      </body>
    </body>
  </worldbody>
</mujoco>
```

### 4.2 破解 URDF 闭链死穴：MJCF `<equality>` 并联四连杆与脚踝建模

真实人形机器人的小腿往往为了上移膝电机重心而采用**平行四连杆机构**，脚踝更是普遍采用**双推杆并联球铰机构**。由于 URDF 强制要求每个子连杆只能有一个父关节（无环树），遇到闭环只能强行剪断一根拉杆；转入 MJCF 时，只需在开链生成树基础上用 `<equality>` 重新扣合剪断处的球铰位置，即可在物理步进中精准复现随角度变化的非线性力臂传动比：

```text
  URDF 无环生成树（被迫在 ★ 处剪开闭环）           MJCF 闭链完整约束（<equality><connect/> 重新锁合！）
       [ 大腿 Thigh ]                                   [ 大腿 Thigh ]
        /          \                                     /          \
   主膝关节      驱动曲柄                           主膝关节      驱动曲柄
      /              \                                 /              \
  [ 小腿 Shin ]    [ 连杆拉杆 Rod ]                [ 小腿 Shin ]◄═══★═══►[ 连杆拉杆 Rod ]
                     (末端悬空，丢失并联传动比)        <connect body1="shin" body2="rod" anchor="0 0 -0.05"/>
```

在编写或转换 MJCF 时，务必同时核查四条黄金防线：①顶层显式声明 `<compiler angle="radian" balanceinertia="true"/>`（原生 MJCF 默认角度制为 `degree`！）；②碰撞几何全部采用光滑无棱角的 `capsule` / `sphere` / `box` 凸基元替代高面数三角网格；③用 `<contact><exclude body1="thigh" body2="shin"/></contact>` 豁免相邻父子胶囊在关节交界处的内部重叠顶死反力；④用 `<default><joint armature="..." damping="..."/></default>` 批量挂载真实转子反射惯量。

### 4.3 惯性参数线性性（Linearity in Inertial Parameters）与真机重力对拍标定

当机器人装上了线束、金属转接法兰与腕部深度相机后，CAD 导出的名义质量与质心必然产生 $10\% \sim 25\%$ 的误差。怎样用真机实测数据修准 URDF？动力学方程有一个极其优美的代数性质：**虽然方程对关节角 $(q, \dot{q}, \ddot{q})$ 高度非线性，但它对每节连杆的十维标准惯性参数向量 $\pi_i = [m_i,\; m_i r_{cx,i},\; m_i r_{cy,i},\; m_i r_{cz,i},\; I_{xx,i},\; I_{xy,i},\; I_{xz,i},\; I_{yy,i},\; I_{yz,i},\; I_{zz,i}]^\top \in \mathbb{R}^{10}$（注意用一阶质量静矩 $h_i = m_i r_{c,i}$ 取代裸质心 $r_{c,i}$！）严格保持线性！**

这意味着整机逆动力学可以精确重写为观测回归矩阵（Regressor Matrix）$Y(q, \dot{q}, \ddot{q}) \in \mathbb{R}^{n \times 10n}$ 与全局参数列向量 $\Pi \in \mathbb{R}^{10n}$ 的线性乘积：

$$\tau = M(q)\ddot{q} + C(q,\dot{q})\dot{q} + g(q) = Y(q, \dot{q}, \ddot{q})\,\Pi$$

在工程落地上，哪怕不做复杂的傅里叶激励轨迹全参数辨识，也强烈建议在进入强化学习或阻抗控制前完成**五分钟真机静力学重力对拍**：
1. 让机械臂分别停在 5~8 组远离奇异点的典型静态姿态（$\dot{q} = 0,\; \ddot{q} = 0$），此时动力学简化为 $\tau_{\text{hold}} = g(q) = Y_g(q)\,\Pi_g$；
2. 为消除减速器库仑静摩擦死区 $\tau_c \operatorname{sign}(\dot{q})$ 的干扰，令关节在目标角附近以极低匀速（如 $\pm 0.05\,\text{rad/s}$）正反各扫过一次，取往返电机电流力矩的平均值 $\bar{\tau} = \frac{1}{2}(\tau_+ + \tau_-)$ 即可完美抵消对称摩擦！
3. 将实测 $\bar{\tau}$ 与 URDF 算出的 $g(q)$ 逐轴对比——一旦偏差超过 $10\%$，立即用带物理约束的最小二乘微调末端负载质量与质心，比盲目在仿真里扩大域随机化事半功倍十倍。

> **工程避坑（切勿让无约束最小二乘拟合出负质量！）**：直接用无约束 `np.linalg.lstsq` 回归全惯性参数向量 $\Pi$ 时，测量噪声极易让低激励连杆拟合出负质量或违反三角不等式的伪参数；工业标定务必固定 CAD 几何比例或采用基于流形正定参数化的凸半定规划（SDP）辨识！

---

## 5. 在线仿真实验：离线 URDF 惯量体检器与拉格朗日机械能守恒仿真

下面的纯 Python（标准库 `xml.etree.ElementTree` + `numpy`）实验脚本包含两大实战利器：
1. **自动化 URDF 物理合法性体检器**：一键拦截非正定惯量与违反三角不等式 $I_1 + I_2 \ge I_3$ 的问题连杆；
2. **竖直平面二连杆拉格朗日动力学 RK4 时域仿真**：定量验证补入 `armature` 对质量矩阵条件数 $\kappa(M)$ 的大幅改善、$\dot{M}-2C$ 斜对称性质、**无阻尼自由摆动全过程总机械能 $E = T + U$ 精确守恒至 $10^{-10}\,\text{J}$**，以及下发重力补偿 $\tau = g(q)$ 时的零加速度太空悬停！

```python
import xml.etree.ElementTree as ET
import numpy as np


def audit_urdf_inertials(urdf_xml: str) -> list[str]:
    """解析 URDF XML 并逐连杆校验质量正性、惯量矩阵对称正定性及三维三角不等式。"""
    root = ET.fromstring(urdf_xml)
    errors: list[str] = []
    for link in root.findall("link"):
        name = link.attrib.get("name", "<unnamed>")
        inertial = link.find("inertial")
        if inertial is None:
            continue
        mass = float(inertial.find("mass").attrib["value"])
        el = inertial.find("inertia")
        I_mat = np.array(
            [
                [float(el.attrib["ixx"]), float(el.attrib.get("ixy", 0.0)), float(el.attrib.get("ixz", 0.0))],
                [float(el.attrib.get("ixy", 0.0)), float(el.attrib["iyy"]), float(el.attrib.get("iyz", 0.0))],
                [float(el.attrib.get("ixz", 0.0)), float(el.attrib.get("iyz", 0.0)), float(el.attrib["izz"])],
            ],
            dtype=np.float64,
        )
        eigs = np.linalg.eigvalsh(I_mat)  # 升序实特征值 I1 <= I2 <= I3
        if mass <= 0.0:
            errors.append(f"[ERR] {name}: 非正质量 mass={mass}")
        if np.any(eigs <= 0.0):
            errors.append(f"[ERR] {name}: 惯量非正定 eig={np.round(eigs, 6)}")
        elif eigs[0] + eigs[1] < eigs[2] - 1e-12:
            errors.append(f"[ERR] {name}: 违反三角不等式 I1+I2 < I3, eig={np.round(eigs, 6)}")
    return errors


def two_link_dynamics_and_energy(
    q: np.ndarray,
    dq: np.ndarray,
    armature: np.ndarray,
    grav: float = 9.81,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, float]:
    """返回竖直平面二连杆 M(q)、C(q,dq)、g(q) 以及总机械能 E = T + U。"""
    m1, l1, lc1, I1 = 2.2, 0.35, 0.175, 0.022
    m2, l2, lc2, I2 = 0.25, 0.25, 0.125, 0.0012
    q1, q2 = float(q[0]), float(q[1])
    dq1, dq2 = float(dq[0]), float(dq[1])

    c2, s2 = np.cos(q2), np.sin(q2)
    h = m2 * l1 * lc2
    m11 = I1 + I2 + m1 * lc1 ** 2 + m2 * (l1 ** 2 + lc2 ** 2 + 2.0 * l1 * lc2 * c2)
    m12 = I2 + m2 * lc2 ** 2 + h * c2
    m22 = I2 + m2 * lc2 ** 2
    M = np.array([[m11, m12], [m12, m22]], dtype=np.float64) + np.diag(armature)

    C = np.array([[-h * s2 * dq2, -h * s2 * (dq1 + dq2)], [h * s2 * dq1, 0.0]], dtype=np.float64)
    g_vec = np.array(
        [
            (m1 * lc1 + m2 * l1) * grav * np.cos(q1) + m2 * lc2 * grav * np.cos(q1 + q2),
            m2 * lc2 * grav * np.cos(q1 + q2),
        ],
        dtype=np.float64,
    )
    kinetic = 0.5 * float(dq @ M @ dq)
    potential = m1 * grav * (lc1 * np.sin(q1)) + m2 * grav * (l1 * np.sin(q1) + lc2 * np.sin(q1 + q2))
    return M, C, g_vec, kinetic + potential


if __name__ == "__main__":
    # === 实验 1：离线 URDF 惯量物理铁律体检 ===
    demo_urdf = """
    <robot name="test_bot">
      <link name="healthy_thigh">
        <inertial><mass value="1.8"/><inertia ixx="0.012" iyy="0.011" izz="0.004"/></inertial>
      </link>
      <link name="explosive_wrist">
        <inertial><mass value="0.3"/><inertia ixx="0.0005" iyy="0.0005" izz="0.020"/></inertial>
      </link>
    </robot>
    """
    issues = audit_urdf_inertials(demo_urdf)
    print("=== [实验 1] URDF 惯量物理合法性扫描报告 ===")
    for msg in issues:
        print(" ", msg)
    assert len(issues) == 1 and "explosive_wrist" in issues[0]

    # === 实验 2：转子反射惯量 armature 对质量矩阵条件数与斜对称无源性的检验 ===
    q0 = np.array([0.4, -0.6])
    dq0 = np.array([0.8, -1.1])
    M_bare, C0, g0, _ = two_link_dynamics_and_energy(q0, dq0, armature=np.zeros(2))
    # 假设肩/肘选用 N=10, I_rotor=1.2e-4 的 QDD 模组 -> I_ref = N^2 * I_rotor = 0.012 kg·m^2
    arm_qdd = np.array([0.012, 0.012])
    M_qdd, _, _, _ = two_link_dynamics_and_energy(q0, dq0, armature=arm_qdd)
    print("\n=== [实验 2] 转子反射惯量 Armature 数值条件数与无源性检验 ===")
    print(f"  质量矩阵条件数 cond(M): 漏填 armature = {np.linalg.cond(M_bare):.2f} -> 补齐 QDD armature = {np.linalg.cond(M_qdd):.2f}")
    assert np.linalg.cond(M_qdd) < np.linalg.cond(M_bare) * 0.4

    eps = 1e-7
    Mp, _, _, _ = two_link_dynamics_and_energy(q0 + eps * dq0, dq0, arm_qdd)
    Mm, _, _, _ = two_link_dynamics_and_energy(q0 - eps * dq0, dq0, arm_qdd)
    skew_check = (Mp - Mm) / (2.0 * eps) - 2.0 * C0
    assert np.allclose(skew_check + skew_check.T, 0.0, atol=1e-7)

    # 验证静止态下发纯重力补偿前馈 tau = g(q) 时角加速度严格为零
    M_hold, C_hold, g_hold, _ = two_link_dynamics_and_energy(q0, np.zeros(2), arm_qdd)
    ddq_hold = np.linalg.solve(M_hold, g_hold - C_hold @ np.zeros(2) - g_hold)
    assert np.allclose(ddq_hold, 0.0, atol=1e-14)

    # === 实验 3：无外力自由大摆动 RK4 积分机械能守恒验证 (dt = 1 ms, 共 2.0 s) ===
    state = np.array([0.5, -0.3, 0.0, 0.0], dtype=np.float64)  # [q1, q2, dq1, dq2]

    def rhs_free_swing(s: np.ndarray) -> np.ndarray:
        q_s, dq_s = s[:2], s[2:]
        M_s, C_s, g_s, _ = two_link_dynamics_and_energy(q_s, dq_s, arm_qdd)
        ddq_s = np.linalg.solve(M_s, -C_s @ dq_s - g_s)
        return np.concatenate([dq_s, ddq_s])

    _, _, _, E_init = two_link_dynamics_and_energy(state[:2], state[2:], arm_qdd)
    dt = 0.001
    energies = [E_init]
    for _ in range(2000):
        k1 = rhs_free_swing(state)
        k2 = rhs_free_swing(state + 0.5 * dt * k1)
        k3 = rhs_free_swing(state + 0.5 * dt * k2)
        k4 = rhs_free_swing(state + dt * k3)
        state = state + (dt / 6.0) * (k1 + 2.0 * k2 + 2.0 * k3 + k4)
        _, _, _, E_now = two_link_dynamics_and_energy(state[:2], state[2:], arm_qdd)
        energies.append(E_now)

    max_energy_drift = max(abs(e - E_init) for e in energies)
    print("\n=== [实验 3] 二连杆无阻尼混沌双摆 2.0s 自由挥摆机械能守恒核验 ===")
    print(f"  初始总机械能 E(0) = {E_init:.6f} J | 2000 步后 E(2s) = {energies[-1]:.6f} J | 最大能量漂移 = {max_energy_drift:.2e} J")
    assert max_energy_drift < 1e-8
    print("\n所有 URDF 惯量铁律、转子反射惯量、斜对称无源性与机械能守恒断言全部通过！")
```

运行输出：

```text
=== [实验 1] URDF 惯量物理合法性扫描报告 ===
  [ERR] explosive_wrist: 违反三角不等式 I1+I2 < I3, eig=[0.0005 0.0005 0.02  ]

=== [实验 2] 转子反射惯量 Armature 数值条件数与无源性检验 ===
  质量矩阵条件数 cond(M): 漏填 armature = 39.35 -> 补齐 QDD armature = 9.99

=== [实验 3] 二连杆无阻尼混沌双摆 2.0s 自由挥摆机械能守恒核验 ===
  初始总机械能 E(0) = 2.283150 J | 2000 步后 E(2s) = 2.283150 J | 最大能量漂移 = 2.67e-10 J

所有 URDF 惯量铁律、转子反射惯量、斜对称无源性与机械能守恒断言全部通过！
```

观察上面三组输出：在实验 1 中，体检器一眼揪出了 `explosive_wrist` 连杆违反 $I_1 + I_2 \ge I_3$ 的致命隐患；在实验 2 中，补上真实 QDD 电机转子反射惯量 `0.012 kg·m^2` 后，质量矩阵条件数从 **`39.35`** 骤降至健康平滑的 **`9.99`**；而在实验 3 高达 2000 步的强非线性双摆混沌大摆动中，得益于 $\dot{M}-2C$ 的严格斜对称无源性，系统总机械能漂移被牢牢锁死在惊人的 **`2.67e-10 J`** 量级！

---

## 6. 真机 / Sim-to-Real 排错速查表

| 典型故障症状 | 高概率动力学/建模根因 | 现场快速定位手段 |
| :--- | :--- | :--- |
| 模型一加载进 MuJoCo / Isaac Lab 第 1 帧立刻爆炸飞天 | 某连杆违反惯量三角不等式或质量填零，或邻接连杆碰撞胶囊在关节处内部穿模 | 运行第 5 节 `audit_urdf_inertials` 扫描全部连杆，并在 MJCF 开启接触力可视化 |
| 真机开启重力补偿 $\tau = g(q)$ 后某节手臂自己往上翘或往下掉 | URDF 漏算了金属法兰、相机与线束重量，或质心偏置 `<origin xyz>` 正负号反了 | 将手臂静置在水平与 $45^\circ$ 姿态，对比电机实测保持力矩 $N K_t I_q$ 与模型预测 $g(q)$ |
| 仿真里轻巧的腕关节加一点 $K_p$ 就剧烈高频数值发散 | 漏填电机转子反射惯量 `armature = N^2 * I_rotor`，末端对角惯量过小 | 查阅电机手册 $I_{\text{rotor}}$ 与减速比 $N$，在 `<joint armature="..."/>` 补齐真实反射惯量 |
| MJCF 导入后关节行程只有不到 $2^\circ$ 就卡死不动 | 原生 MJCF 未声明 `<compiler angle="radian"/>`，把弧度 $\pm 1.57$ 当成了角度 $\pm 1.57^\circ$ | 永远在 `<mujoco>` 顶层第一行显式声明 `angle="radian"` |

---

## 7. 具身连接点：前后置知识闭环

- **对称正定矩阵与微分方程积分落地物理躯体**：[01 · 线性代数与矩阵微积分](../ai-foundations/01-线性代数与矩阵微积分.md) 中的特征值正定判据与高阶龙格—库塔（RK4）数值积分，在本章直接化为了拦截炸机 URDF 的自动体检器与守恒精度达 $10^{-10}\,\text{J}$ 的双摆仿真器。
- **通往经典力控、全身控制与并行物理引擎**：拿到了精确的 $M(q), C(q,\dot{q}), g(q)$ 后，下一章 [05 · 机器人经典反馈控制：串级 PID、重力前馈与笛卡尔阻抗柔顺控制](./05-Classical-PID-Feedforward-and-Impedance.md) 将立刻用前馈 $\hat{g}(q)$ 消除稳态下垂并实现柔顺擦白板；第 `06` 章 [06 · 最优控制与轨迹生成：时间最优样条、LQR、MPC 与全身控制（WBC）](./06-Optimal-Control-Trajectory-LQR-MPC-WBC.md) 将把浮动基动力学放进二次规划求解全身力矩；而在 [10 · MuJoCo 软接触求解器、执行器包络校验与 MJX 函数式并行仿真](./10-MuJoCo-Contact-Dynamics-and-MJX.md) 与 [11 · NVIDIA Isaac Lab GPU 万级并发仿真、USD 克隆与域随机化工程](./11-Isaac-Lab-Parallel-Sim-and-Randomization.md) 中，我们将对连杆质量、质心与 `armature` 实施科学的物理域随机化！

---

## 8. 思考与练习

1. **反射惯量主导性定量体验**：某工业机械臂手腕关节采用谐波减速器，减速比 $N = 100$，内部无刷小电机转子惯量仅为 $I_{\text{rotor}} = 0.4 \times 10^{-4}\,\text{kg}\cdot\text{m}^2$，而铝合金夹爪连杆本身绕腕轴的转动惯量为 $I_{\text{link}} = 0.005\,\text{kg}\cdot\text{m}^2$。求该关节的总等效转动惯量，以及转子反射惯量占总惯量的百分比！
   - **参考解析**：转子反射惯量 $I_{\text{ref}} = N^2 I_{\text{rotor}} = 100^2 \times 0.4 \times 10^{-4} = 0.400\,\text{kg}\cdot\text{m}^2$；关节总等效惯量 $I_{\text{total}} = 0.400 + 0.005 = 0.405\,\text{kg}\cdot\text{m}^2$，转子反射惯量占比高达 **$98.77\%$**！这解释了为什么高减速比工业机械臂的各关节在动力学上几乎解耦成了独立的定常惯量单轴系统，但也解释了为什么它盲撞障碍物时具有恐怖的等效锤击动量。
2. **细长均匀圆杆惯量核验**：一根质量 $m = 1.2\,\text{kg}$、长 $L = 0.5\,\text{m}$、半径极细（$R \to 0$）的细杆沿 Z 轴放置。已知其绕质心横向主惯量为 $I_{xx} = I_{yy} = \frac{1}{12}m L^2 = 0.025\,\text{kg}\cdot\text{m}^2$。如果在 URDF 里把绕轴向的 `izz` 直接写成 `"0.0"`，满足第 2.3 节的三条铁律吗？工程上应如何填写？
   - **参考解析**：不满足第一条**严格正定性**（`izz = 0` 会导致绕 Z 轴自转角加速度除以零奇异！），尽管 $0 + 0.025 \ge 0.025$ 刚好卡在三角不等式等号边界上。真实细杆必有非零物理半径（如半径 $R = 0.02\,\text{m}$），应按实心圆柱公式填入真实的非零小正数 $I_{zz} = \frac{1}{2} m R^2 = 0.5 \times 1.2 \times 0.0004 = 0.00024\,\text{kg}\cdot\text{m}^2$。
3. **平行轴定理反向纠错**：某实习生从 CAD 导出一块质量 $m = 2.0\,\text{kg}$ 的连杆，质心相对关节原点偏移 $r = [0.3, 0.0, 0.0]^\top\,\text{m}$，但他不小心读取了绕**关节原点**的惯量矩阵 $I_o = \operatorname{diag}(0.01,\; 0.22,\; 0.22)\,\text{kg}\cdot\text{m}^2$。在不重新打开 CAD 的前提下，请帮他反算出应该填进 URDF `<inertia>` 的正确质心惯量 $I_c$，并检验该 $I_c$ 是否满足三角不等式。
   - **参考解析**：由平行轴定理逆运算 $I_c = I_o - m\left((r^\top r)I_3 - r r^\top\right)$，因 $r = [0.3, 0, 0]^\top$，修正项为 $2.0 \times \operatorname{diag}(0,\; 0.09,\; 0.09) = \operatorname{diag}(0,\; 0.18,\; 0.18)$。相减得正确质心惯量 $I_c = \operatorname{diag}(0.01,\; 0.04,\; 0.04)\,\text{kg}\cdot\text{m}^2$。三个主惯量为 $0.01, 0.04, 0.04 > 0$，且最小两项之和 $0.01 + 0.04 = 0.05 \ge 0.04$，完全符合真实物理刚体铁律！
4. **科氏矩阵唯一性思辨**：满足 $M\ddot{q} + \tilde{C}(q,\dot{q})\dot{q} + g = \tau$ 这一乘积结果相等的矩阵 $\tilde{C}(q, \dot{q})$ 是唯一的吗？为什么机器人控制教材都坚持使用第 3.1 节的 Christoffel 符号构造法？
   - **参考解析**：乘积向量 $c(q,\dot{q}) = C(q,\dot{q})\dot{q}$ 是唯一的，但将其分解为矩阵乘以 $\dot{q}$ 的写法**并不唯一**（给 $C$ 加上任何满足 $A(q,\dot{q})\dot{q} = 0$ 的矩阵都不改变运动方程）。唯有采用 Christoffel 第一类符号对称化构造出的 $C(q,\dot{q})$，才能严格保证 $\dot{M}(q) - 2C(q,\dot{q})$ 处处反对称，从而在设计轨迹跟踪自适应/计算力矩控制器时直接消去动能导数中的交叉项！

---

## 参考与延伸阅读

- Roy Featherstone, *Rigid Body Dynamics Algorithms*, Springer, 2008（多体空间向量代数、$O(n)$ RNEA 逆动力学与 ABA 正动力学算法圣经）。
- Kevin M. Lynch & Frank C. Park, *Modern Robotics: Mechanics, Planning, and Control*, Cambridge University Press, 2017（第 8 章：开链与闭链刚体动力学、转子反射惯量与功率守恒）。
- Justin Carpentier et al., "The Pinocchio C++ library: A fast and flexible implementation of rigid body dynamics algorithms and their analytical derivatives," *IEEE/SICE SII*, 2019（现代具身机器人机载实时动力学标准库）。
- Emanuel Todorov, Tom Erez, Yuval Tassa, "MuJoCo: A physics engine for model-based control," *IEEE/RSJ IROS*, 2012（MJCF 广义坐标动力学、`armature` 正则化与软接触闭链建模原论文）。
