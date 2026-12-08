# 03 · 旋量正运动学（PoE）、雅可比矩阵与逆运动学求解（DLS-IK）

> **学习目标**：告别传统 D-H 四参数建系的繁琐痛点，从沙勒（Chasles）“拧螺丝”定理出发掌握现代运动旋量（Twist）、力旋量（Wrench）与指数积（PoE）零位建系正运动学；透彻推导空间雅可比 $J_s(q)$、体雅可比 $J_b(q)$、末端几何线速度换算以及伴随变换 $\operatorname{Ad}_T$ 背后的虚功功率守恒对偶；通过可操作度椭球与 SVD 奇异值视角看穿机械臂奇异飞车机理，独立手写工业级**阻尼最小二乘逆运动学（DLS-IK）**与 **7-DoF 冗余机械臂零空间投影（Null-Space Projection）**自运动优化器。

> **前置建议**：建议先完成 [01 · 具身智能全景导论、机器人构型与机电执行器基础](./01-Embodied-Overview-and-Actuators.md) 与 [02 · 三维空间刚体姿态、SO(3)/SE(3) 李群几何与坐标变换](./02-Spatial-Pose-and-Lie-Groups.md)；奇异值分解与伪逆概念可回顾 [03 · SVD、PCA 与降维](../ai-foundations/数学与数值计算专题/03-SVD-PCA与降维.md) 及 [07 · 优化方法与凸性条件](../ai-foundations/数学与数值计算专题/07-优化方法与凸性条件.md)。

---

## 1. 告别繁琐 D-H 表：为什么现代机器人学全面拥抱“拧螺丝”旋量？

在上一章 [02 · 三维空间刚体姿态、SO(3)/SE(3) 李群几何与坐标变换](./02-Spatial-Pose-and-Lie-Groups.md) 中，我们已经能自如描述单个刚体的三维旋转与平移。现在，把 6 根或 7 根刚体连杆用电机关节首尾串联成一台灵巧机械臂，给定关节转角向量 $q = [q_1, \dots, q_n]^\top \in \mathbb{R}^n$，如何既快又准地算出手掌末端在基座下的 $4\times 4$ 位姿 $T(q) \in SE(3)$？

### 1.1 传统 D-H 参数法的工程痛点 vs 沙勒（Chasles）拧螺丝直觉

如果你翻开三十年前的传统机械工程教材，第一章必定让你背诵 **Denavit-Hartenberg（D-H）四参数表** $(\theta_i, d_i, a_i, \alpha_i)$。在真实研发中，D-H 建系有三道令无数工程师抓狂的枷锁：
1. **公垂线强迫症**：D-H 强制要求每节连杆的 $Z_i$ 轴必须与转轴重合、$X_i$ 轴必须沿着相邻两轴的**公垂线**放置——导致建出的局部坐标系往往悬在连杆外面的空气里，与 CAD 零件原点毫无关系；
2. **标准（Standard）与改进（Modified / Craig）流派混战**：两个流派的矩阵连乘顺序与下标错位刚好相反，跨团队拷贝一张 D-H 表极易让整条手臂扭成麻花；
3. **近平行轴病态跳变**：当制造公差使原本平行的两根转轴产生 $0.01^\circ$ 微小夹角时，公垂线交点瞬间飞到几百米外，D-H 参数发生灾难性突变！

1980 年代起，Brockett、Murray、Lynch 与 Park 等学者将 1830 年法国几何学家沙勒的**螺旋运动定理（Chasles' Theorem）**引入机器人学，彻底终结了这场噩梦。请闭眼想象你手里拿着一把螺丝刀把螺丝钉拧进木板（或者拧开红酒软木塞）：**三维空间中任何刚体的连续瞬时运动，都等价于绕空间某条固定直线（螺旋轴）旋转角速度 $\omega$ 的同时，沿着同一条直线推进！**

- **旋转关节（Revolute Joint）**：螺距 $h = 0$，只绕轴转不推进。设单位转轴方向为 $\omega \in \mathbb{R}^3$（$\|\omega\|_2 = 1$），轴线上任取一点相对于基座原点的矢径为 $p \in \mathbb{R}^3$。想象整个宇宙是一块随该关节以单位角速度旋转的巨大玻璃：基座原点 $O$ 距离转轴的矢径是 $-p$，因此原点处被带着转出的瞬时线速度正是 **$v = \omega \times (-p) = -\omega \times p$**！
- **移动关节（Prismatic Joint）**：螺距 $h = \infty$，不转只沿单位方向 $v$（$\|v\|_2 = 1$）直线平移，此时 $\omega = 0$。

```text
                    ▲ 单位关节转轴方向 ω (||ω||_2 = 1)
                    │   . - ~ - .
                    │  (  转角 q  )   旋转关节螺距 h = 0；移动关节 ω = 0, ||v||_2 = 1
                    │   ` - . - ►
                    ● 轴线上任取一点 p (用卷尺在全身零位直接量出！)
                   /
                  /  位置矢径 p
                 /
    基座原点 O ──+──────────────────► 原点处刚体延伸点的瞬时线速度: v = -ω × p
```

我们将这组六维向量称为**单位螺旋轴（Screw Axis）** $\mathcal{S} = [\omega^\top, v^\top]^\top \in \mathbb{R}^6$（采用 *Modern Robotics* 角量在前、线量在后约定；若乘上关节速率 $\dot{q}$，就得到刚体的六维瞬时**运动旋量 Twist** $\mathcal{V} = \mathcal{S}\dot{q} = [\omega^\top, v^\top]^\top$）。其李代数 $4\times 4$ 矩阵形式 $[\mathcal{S}]_\times \in \mathfrak{se}(3)$ 与 $SE(3)$ 指数映射把旋转关节与平移关节完美统一在同一行公式之下：

$$\exp([\mathcal{S}]_\times q) = \begin{cases} \begin{bmatrix} \exp([\omega]_\times q) & \left(I_3 q + (1-\cos q)[\omega]_\times + (q-\sin q)[\omega]_\times^2\right) v \\ 0^\top & 1 \end{bmatrix}, & \|\omega\|_2 = 1 \\[12pt] \begin{bmatrix} I_3 & v q \\ 0^\top & 1 \end{bmatrix}, & \omega = 0,\ \|v\|_2 = 1 \end{cases}$$

| 建模方法维度 | 传统 D-H 参数法（Standard / Modified） | 现代旋量指数积法（PoE, Product of Exponentials） |
| :--- | :--- | :--- |
| **建系自由度** | 严苛受限（必须找相邻转轴公垂线建中间系） | **极致自由！** 仅需定义基座系 $\{s\}$ 与末端系 $\{b\}$，无需任何中间连杆坐标系 |
| **测量方式** | 逐连杆拆解测量 4 个晦涩几何偏置参数 | 让机器人摆好自然伸直**零位（$q=0$）**，拿尺子一次性读出 $M$ 与各轴 $(\omega_i, p_i)$ |
| **关节类型统一性** | 旋转关节变量是 $\theta_i$，移动关节变量变成 $d_i$ | 旋转与平移完全统一为 $\exp([\mathcal{S}_i]_\times q_i)$ |
| **平行轴微小误差鲁棒性** | 极差（公垂线交点突变发散） | **光滑连续**（螺旋轴向量随轴向微小扰动平滑变化，极易做运动学参数标定） |

---

## 2. 指数积（PoE）正运动学：为什么从左往右连乘刚好对？

现在让一台 $n$ 自由度串联机械臂站在全零位（$q_1 = q_2 = \dots = q_n = 0$）：
1. 直接读出此时末端坐标系 $\{b\}$ 在基座系 $\{s\}$ 下的**零位位姿矩阵 $M \in SE(3)$**；
2. 在零位状态下，依次记下第 $1, 2, \dots, n$ 个关节在基座系 $\{s\}$ 下看到的单位螺旋轴 $\mathcal{S}_i = [\omega_i^\top,\; (-\omega_i \times p_i)^\top]^\top$。

当所有关节转到任意角度 $q = [q_1, \dots, q_n]^\top$ 时，**空间形式指数积（Space-Form PoE）正运动学公式**简洁得令人惊叹：

$$T(q) = \exp([\mathcal{S}_1]_\times q_1)\,\exp([\mathcal{S}_2]_\times q_2)\cdots \exp([\mathcal{S}_n]_\times q_n)\,M$$

初学者第一次看到这行公式时，心里往往会冒出一个极具洞察力的疑问：*“等等！$\mathcal{S}_n$ 明明是在零位时量出来的腕部转轴；当肩关节 $q_1$ 先转了 $90^\circ$ 后，手腕早就飞到新位置去了，凭什么还能用零位时的老螺旋轴 $\mathcal{S}_n$ 去算？”*

我们倒着从最末端第 $n$ 个关节往前推演，谜底在三秒钟内豁然开朗！**假设先冻结前 $n-1$ 个关节在零位不动**，只转动最末端的腕关节 $q_n$：此时腕轴确实还在零位 $\mathcal{S}_n$ 上，因为绕固定世界系里的轴旋转是**左乘**，末端从 $M$ 变为 $T^{(n)} = e^{[\mathcal{S}_n]_\times q_n} M$。接着，保持腕部已经弯折好的刚性夹角不变，转动倒数第二个关节 $q_{n-1}$（此时它也还在零位 $\mathcal{S}_{n-1}$ 上！），把后面整截小臂连同手腕一起绕固定系左乘带走：$T^{(n-1, n)} = e^{[\mathcal{S}_{n-1}]_\times q_{n-1}} e^{[\mathcal{S}_n]_\times q_n} M$……以此类推，最后转动最根部的肩关节 $q_1$ 把整条手臂作为一个整体绕 $\mathcal{S}_1$ 左乘转走，得到的恰恰是从 $1$ 到 $n$ 从左往右依次排开的指数连乘！

同理，如果我们把零位螺旋轴改在末端自身系 $\{b\}$ 下表达为 $\mathcal{B}_i = \operatorname{Ad}_{M^{-1}} \mathcal{S}_i$，利用矩阵指数共轭恒等式 $M^{-1} e^{[\mathcal{S}_i]_\times q_i} M = e^{[\mathcal{B}_i]_\times q_i}$，把 $M$ 一路移到最左边，就得到完全等价的**体形式指数积（Body-Form PoE）**：

$$T(q) = M\,\exp([\mathcal{B}_1]_\times q_1)\,\exp([\mathcal{B}_2]_\times q_2)\cdots \exp([\mathcal{B}_n]_\times q_n)$$

---

## 3. 空间雅可比、体雅可比与伴随变换功率对偶

正运动学解决了“位置到位置”的映射，而控制、力控与逆运动学时刻需要“关节速度 $\dot{q}$ 与末端六维速度旋量 $\mathcal{V}$”之间的瞬时线性桥梁——**雅可比矩阵（Jacobian Matrix）** $J(q) \in \mathbb{R}^{6\times n}$。

### 3.1 伴随变换（Adjoint）与零偏导代数构造雅可比

首先解决六维旋量的跨系换算：设刚体位姿变换为 $T_{ab} = (R, p) \in SE(3)$，将 $\{b\}$ 系下的运动旋量 $\mathcal{V}_b = [\omega_b^\top, v_b^\top]^\top$ 换算到 $\{a\}$ 系下，由切空间共轭映射 $[\mathcal{V}_a]_\times = T_{ab} [\mathcal{V}_b]_\times T_{ab}^{-1}$ 直接导出 $6\times 6$ **伴随变换矩阵（Adjoint Representation）**：

$$\mathcal{V}_a = \operatorname{Ad}_{T_{ab}} \mathcal{V}_b, \qquad \operatorname{Ad}_{T_{ab}} = \begin{bmatrix} R & 0_{3\times 3} \\ [p]_\times R & R \end{bmatrix} \in \mathbb{R}^{6\times 6}$$

有了伴随矩阵，对 PoE 公式 $T(q) = e^{[\mathcal{S}_1]_\times q_1}\cdots e^{[\mathcal{S}_n]_\times q_n} M$ 求时间导数并右乘 $T(q)^{-1}$ 计算空间旋量 $[\mathcal{V}_s]_\times = \dot{T} T^{-1}$，**根本不需要对满纸正余弦函数硬求偏导**！乘法莱布尼茨法则展开后，第 $i$ 项恰好是把零位螺旋轴 $\mathcal{S}_i$ 经前 $i-1$ 个关节当前位姿 $T_{1\dots i-1} = \prod_{k=1}^{i-1} e^{[\mathcal{S}_k]_\times q_k}$ 推演到当前空间位置的新螺旋轴——这就是**空间雅可比矩阵 $J_s(q)$** 的第 $i$ 列：

$$\mathcal{V}_s = J_s(q)\dot{q}, \qquad J_{s, i}(q) = \operatorname{Ad}_{T_{1\dots i-1}}(\mathcal{S}_i) \quad (i = 1, \dots, n,\ \text{其中 } J_{s,1} = \mathcal{S}_1)$$

若控制器工作在末端夹爪自身坐标系 $\{b\}$ 下（如腕部相机视觉伺服或指尖阻抗控制），只需左乘一次逆变换伴随矩阵，即可一步得到**体雅可比矩阵（Body Jacobian）$J_b(q)$**：

$$\mathcal{V}_b = J_b(q)\dot{q}, \qquad J_b(q) = \operatorname{Ad}_{T(q)^{-1}} J_s(q)$$

> **工程避坑（$J_s$ 后三行不是夹爪指尖的线速度！）**：这是阅读 *Modern Robotics* 与使用 Pinocchio `LOCAL_WORLD_ALIGNED` 模式时最高发的重大事故！空间旋量 $\mathcal{V}_s = [\omega_s^\top, v_s^\top]^\top$ 中的 $v_s$，物理定义是**“假想把末端刚体无限延伸，此刻正路过世界基座原点 $(0,0,0)$ 的那个点的瞬时线速度”**，而不是位于 $p_{\text{ee}}$ 处的夹爪指尖真实线速度 $\dot{p}_{\text{ee}}$！

要获得世界系下夹爪原点的真实三维平移速度 $\dot{p}_{\text{ee}}$（对应的雅可比常称为几何/混合雅可比 $J_{\text{geom}}$），必须补上叉乘项或直接用末端旋转矩阵左乘体线速度：

$$\dot{p}_{\text{ee}} = \omega_s \times p_{\text{ee}} + v_s = R(q)\, v_b$$

### 3.2 虚功原理与静力学力矩对偶：$\tau = J(q)^\top \mathcal{F}$

当机械臂手掌与环境发生物理接触，承受六维**力旋量（Wrench）** $\mathcal{F} = [m^\top, f^\top]^\top \in \mathbb{R}^6$（力矩 $m \in \mathbb{R}^3$ 在前，纯力 $f \in \mathbb{R}^3$ 在后）时，标量瞬时机械功率 $\mathcal{P} = \mathcal{F}^\top \mathcal{V}$ 在任何参考系下必须绝对守恒：

$$\mathcal{F}_s^\top \mathcal{V}_s = \mathcal{F}_b^\top \mathcal{V}_b = \tau^\top \dot{q}$$

将 $\mathcal{V}_a = \operatorname{Ad}_{T_{ab}} \mathcal{V}_b$ 与 $\mathcal{V}_b = J_b(q)\dot{q}$ 代入上式，由于等式对任意虚速度 $\dot{q}$ 恒成立，瞬间同时收获两条价值连城的对偶定律：
1. **力旋量的跨系伴随转置律**：$\mathcal{F}_b = \operatorname{Ad}_{T_{ab}}^\top \mathcal{F}_a$（手腕处的纯力 $f$ 传回肩膀会自动叠加力臂叉乘弯矩 $[p]_\times R f$！）；
2. **关节力矩与末端外力的转置映射**：**$\tau = J_b(q)^\top \mathcal{F}_b = J_s(q)^\top \mathcal{F}_s$**。注意这里**完全不需要对雅可比求逆**——哪怕机械臂正处于奇异位形，转置矩阵 $J^\top$ 依然处处良定义！

---

## 4. 可操作度椭球、阻尼最小二乘逆运动学（DLS-IK）与零空间投影

### 4.1 可操作度椭球与奇异位形飞车根源

假设所有关节电机的合速度被限制在单位球面 $\|\dot{q}\|_2 \le 1$ 内，末端在笛卡尔空间里往哪个方向跑得最快、往哪个方向彻底动弹不得？对雅可比做奇异值分解（SVD）$J(q) = U \Sigma V^\top$，单位关节速度球被映射为任务空间中的**可操作度椭球（Manipulability Ellipsoid）**：椭球各主轴方向为左奇异向量 $u_i$，半轴长度恰为奇异值 $\sigma_1 \ge \sigma_2 \ge \dots \ge \sigma_m \ge 0$。日本学者吉川恒夫（Yoshikawa）据此定义了无量纲的**可操作度指标**：

$$w(q) = \sqrt{\det\!\left(J(q) J(q)^\top\right)} = \prod_{i=1}^{m} \sigma_i$$

当机械臂完全伸直（肘部边界奇异）或手腕第 4、6 轴共线（腕部内奇异）时，至少有一个奇异值坍缩为零：$\sigma_{\min} \to 0,\; w(q) \to 0$，椭球在 $u_{\min}$ 方向被压扁成一张薄饼！

此时若用普通牛顿—拉夫逊伪逆法求解逆运动学增量 $\Delta q = J^\dagger e = V \Sigma^{-1} U^\top e$，伪逆对角线上赫然躺着倒数 **$\frac{1}{\sigma_{\min}} \to \infty$**！哪怕视觉误差在奇异方向只有微不足道的 $0.5\,\text{mm}$ 抖动，除以 $10^{-5}$ 后也会算出上千弧度每秒的荒谬指令，引发真机毁灭性的**“奇异点飞车”**！

### 4.2 阻尼最小二乘逆运动学（DLS-IK / Levenberg-Marquardt）

工业级运动控制器与遥操作重定向统一采用**阻尼最小二乘（Damped Least Squares, DLS）**。其核心哲学是在单步优化中同时兼顾“逼近末端位姿误差 $\mathcal{V}_b$”与“惩罚过大的关节跳变步长 $\Delta q$”：

$$\min_{\Delta q \in \mathbb{R}^n} \; \left\| J_b(q)\Delta q - \mathcal{V}_b \right\|_2^2 + \lambda^2 \|\Delta q\|_2^2$$

对 $\Delta q$ 求梯度令其为零，立即得到处处满秩可逆（矩阵 $J_b J_b^\top + \lambda^2 I_6$ 特征值恒 $\ge \lambda^2 > 0$！）的**阻尼伪逆 $J_b^\#$ 解析解**：

$$\Delta q = J_b^\# \mathcal{V}_b, \qquad J_b^\# = J_b^\top \left( J_b J_b^\top + \lambda^2 I_6 \right)^{-1}$$

在 SVD 放大镜下，原本危险的奇异值倒数 $\frac{1}{\sigma_i}$ 被重塑为了平滑有界滤波器 **$\frac{\sigma_i}{\sigma_i^2 + \lambda^2}$**：
- 当远离奇异点（$\sigma_i \gg \lambda$，工程典型阻尼系数 $\lambda \in [0.01, 0.05]$）时，$\frac{\sigma_i}{\sigma_i^2 + \lambda^2} \approx \frac{1}{\sigma_i}$，保留亚毫米级精确追踪；
- 当逼近奇异点（$\sigma_i \ll \lambda$）时，增益达到峰值 $\frac{1}{2\lambda}$ 后随 $\sigma_i \to 0$ **平滑归零**，主动放弃不可达方向的硬拼，稳如泰山地护住关节转速安全！

```text
  等效逆增益
     ▲        : 普通伪逆 1/σ (σ->0 时飙向无穷大，引发奇异飞车！)
     │        :
     │        :       . - ~ - .   DLS 阻尼滤波器 σ / (σ^2 + λ^2)
  1/(2λ) ─────:─────/─────●─────\────── 峰值严格封顶于 σ = λ 处！
     │        :   /       │       \
     │        : /         │         \ . _ _  远离奇异区与 1/σ 重合
     └────────●───────────┴──────────────────► 奇异值 σ_i
              0           λ (阻尼阈值)
```

结合第 `02` 章的 $SE(3)$ 对数映射计算体坐标系位姿残差旋量 **$\mathcal{V}_b^{(k)} = \log\!\left(T(q^{(k)})^{-1} T_d\right)^\vee$**，每步迭代更新 $q^{(k+1)} = q^{(k)} + \alpha J_b^\#(q^{(k)}) \mathcal{V}_b^{(k)}$，一般仅需 $8 \sim 20$ 次微秒级矩阵运算即可收敛到任意可达六维目标位姿 $T_d$！

### 4.3 7-DoF 冗余机械臂的“凌波微步”：零空间投影（Null-Space Projection）

对于像人类手臂一样的 **7-DoF 冗余机械臂**（关节维数 $n = 7 > \text{任务维数 } 6$），线性映射 $J_b(q): \mathbb{R}^7 \to \mathbb{R}^6$ 必然存在一个至少 1 维的**零空间（Null Space）** $\mathcal{N}(J_b) = \{\dot{q}_{\text{null}} \mid J_b \dot{q}_{\text{null}} = 0\}$。利用投影算子 $P_{\text{null}} = I_n - J_b^\# J_b$（严格满足无阻尼时 $J_b (I_n - J_b^\dagger J_b) = 0$），我们可以在主任务毫发无损的前提下，把任意次级优化梯度 $\dot{q}_0$ 注入零空间：

$$\dot{q} = \underbrace{J_b^\# \mathcal{V}_b}_{\text{第一优先级：锁死末端 6D 位姿}} + \underbrace{\left(I_n - J_b^\# J_b\right) \dot{q}_0}_{\text{第二优先级：零空间肘部自运动优化}}$$

例如，为了防止关节撞上机械硬限位 $[q_{\min}, q_{\max}]$，只需取次级目标为远离限位中心的负梯度 $\dot{q}_0 = -k_0 (q - q_{\text{mid}})$——你将亲眼看到**机械臂手掌端着水杯在空间里纹丝不动，而手肘却像太极推手一样优雅地自动摆向最舒服的黄金姿态！**

---

## 5. 在线仿真实验：7-DoF 仿人冗余臂 PoE、奇异点 DLS-IK 与零空间自运动

下面的纯 Python + `numpy` 实验完整建模了一条标准 **7-DoF S-R-S（球肩 3 轴—旋转肘 1 轴—球腕 3 轴）仿人机械臂**（与 Franka Panda 及人形机器人手臂构型一致），一次性跑通三大核心验证：
1. PoE 解析空间雅可比 $J_s(q)$、体雅可比 $J_b(q)$ 与中心有限差分的对拍误差 $< 10^{-8}$；
2. 在手臂接近笔直伸展的奇异位形处，对比普通伪逆 `pinv` 的转速爆炸（近 `4000 rad/s`，实测 `3935.8 rad/s`）与 DLS-IK 的平滑受限及全局六维位姿迭代收敛；
3. **7-DoF 零空间自运动奇迹演示**：锁死末端六维目标位姿 $T_d$ 不变，注入朝向偏好避障姿态的零空间流，见证关节角大幅重构逾 $20^\circ$（实测 $22.45^\circ$、肘部空间摆幅 $5.34\,\text{cm}$）而末端位置与姿态误差全程保持在亚微米级！

```python
import numpy as np


def skew(v: np.ndarray) -> np.ndarray:
    vx, vy, vz = float(v[0]), float(v[1]), float(v[2])
    return np.array([[0.0, -vz, vy], [vz, 0.0, -vx], [-vy, vx, 0.0]], dtype=np.float64)


def unskew(mat: np.ndarray) -> np.ndarray:
    return np.array([mat[2, 1], mat[0, 2], mat[1, 0]], dtype=np.float64)


def so3_exp(phi: np.ndarray) -> np.ndarray:
    th = float(np.linalg.norm(phi))
    K = skew(phi)
    if th < 1e-8:
        return np.eye(3) + (1.0 - th * th / 6.0) * K + (0.5 - th * th / 24.0) * (K @ K)
    W = K / th
    return np.eye(3) + np.sin(th) * W + (1.0 - np.cos(th)) * (W @ W)


def so3_log(R: np.ndarray) -> np.ndarray:
    cos_th = float(np.clip((np.trace(R) - 1.0) * 0.5, -1.0, 1.0))
    th = float(np.arccos(cos_th))
    if th < 1e-8:
        return 0.5 * unskew(R - R.T)
    if np.pi - th < 1e-6:
        B = 0.5 * (R + np.eye(3))
        k = int(np.argmax(np.diag(B)))
        axis = np.zeros(3)
        axis[k] = np.sqrt(max(0.0, B[k, k]))
        for j in range(3):
            if j != k:
                axis[j] = B[j, k] / axis[k]
        axis /= np.linalg.norm(axis)
        if np.dot(unskew(R - R.T), axis) < 0.0:
            axis = -axis
        return th * axis
    return (th / (2.0 * np.sin(th))) * unskew(R - R.T)


def screw_exp(screw: np.ndarray, q_angle: float) -> np.ndarray:
    """单位螺旋轴 S = [w(3), v(3)] 转过广义位移 q_angle 的 SE(3) 指数映射。"""
    w, v = screw[:3], screw[3:]
    w_norm = float(np.linalg.norm(w))
    T = np.eye(4, dtype=np.float64)
    if w_norm < 1e-8:
        T[:3, 3] = v * q_angle
        return T
    phi = w * q_angle
    th = abs(q_angle) * w_norm
    K = skew(phi)
    if th < 1e-8:
        Jl = np.eye(3) + 0.5 * K + (1.0 / 6.0) * (K @ K)
    else:
        Jl = np.eye(3) + ((1.0 - np.cos(th)) / (th * th)) * K + ((th - np.sin(th)) / (th ** 3)) * (K @ K)
    T[:3, :3] = so3_exp(phi)
    T[:3, 3] = Jl @ (v * q_angle)
    return T


def se3_inv(T: np.ndarray) -> np.ndarray:
    R_T = T[:3, :3].T
    out = np.eye(4, dtype=np.float64)
    out[:3, :3] = R_T
    out[:3, 3] = -R_T @ T[:3, 3]
    return out


def se3_log(T: np.ndarray) -> np.ndarray:
    phi = so3_log(T[:3, :3])
    p = T[:3, 3]
    th = float(np.linalg.norm(phi))
    K = skew(phi)
    if th < 1e-8:
        Jl_inv = np.eye(3) - 0.5 * K + (1.0 / 12.0) * (K @ K)
    else:
        cot_half = (1.0 + np.cos(th)) / (2.0 * th * np.sin(th))
        Jl_inv = np.eye(3) - 0.5 * K + (1.0 / (th * th) - cot_half) * (K @ K)
    return np.concatenate([phi, Jl_inv @ p])


def adjoint(T: np.ndarray) -> np.ndarray:
    R, p = T[:3, :3], T[:3, 3]
    Ad = np.zeros((6, 6), dtype=np.float64)
    Ad[:3, :3] = R
    Ad[3:, :3] = skew(p) @ R
    Ad[3:, 3:] = R
    return Ad


def build_7dof_humanoid_arm() -> tuple[np.ndarray, np.ndarray]:
    """构建零位竖直伸展的 7-DoF 仿人手臂 (肩高 d_bs=0.3m, 大臂 d_se=0.32m, 小臂 d_ew=0.30m, 夹爪 d_wf=0.10m)。"""
    z_s, z_e, z_w, z_ee = 0.30, 0.62, 0.92, 1.02
    axes = [
        np.array([0.0, 0.0, 1.0]),  # J1 肩偏航
        np.array([0.0, 1.0, 0.0]),  # J2 肩俯仰
        np.array([0.0, 0.0, 1.0]),  # J3 大臂自旋
        np.array([0.0, 1.0, 0.0]),  # J4 肘俯仰 (冗余核心关节)
        np.array([0.0, 0.0, 1.0]),  # J5 小臂自旋
        np.array([0.0, 1.0, 0.0]),  # J6 腕俯仰
        np.array([1.0, 0.0, 0.0]),  # J7 腕横滚
    ]
    pts = [
        np.array([0.0, 0.0, z_s]),
        np.array([0.0, 0.0, z_s]),
        np.array([0.0, 0.0, z_s]),
        np.array([0.0, 0.0, z_e]),
        np.array([0.0, 0.0, z_w]),
        np.array([0.0, 0.0, z_w]),
        np.array([0.0, 0.0, z_w]),
    ]
    S_list = np.column_stack([np.concatenate([w, -np.cross(w, p)]) for w, p in zip(axes, pts)])
    M_home = np.eye(4, dtype=np.float64)
    M_home[2, 3] = z_ee
    return S_list, M_home


def fk_and_jacobians(q: np.ndarray, S_list: np.ndarray, M: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """同时计算 PoE 正运动学 T(q)、空间雅可比 J_s(q) 与体雅可比 J_b(q)。"""
    n = len(q)
    J_s = np.zeros((6, n), dtype=np.float64)
    T_prefix = np.eye(4, dtype=np.float64)
    for i in range(n):
        J_s[:, i] = adjoint(T_prefix) @ S_list[:, i]
        T_prefix = T_prefix @ screw_exp(S_list[:, i], float(q[i]))
    T_ee = T_prefix @ M
    J_b = adjoint(se3_inv(T_ee)) @ J_s
    return T_ee, J_s, J_b


if __name__ == "__main__":
    S_arm, M_arm = build_7dof_humanoid_arm()

    # === 实验 1：7-DoF 解析体雅可比 J_b vs 中心有限差分对拍 ===
    q_rand = np.array([0.3, -0.5, 0.4, 0.9, -0.6, 0.5, -0.3])
    T0, _, J_b_ana = fk_and_jacobians(q_rand, S_arm, M_arm)
    eps = 1e-7
    J_b_num = np.zeros_like(J_b_ana)
    for i in range(7):
        dq = np.zeros(7)
        dq[i] = eps
        Tp, _, _ = fk_and_jacobians(q_rand + dq, S_arm, M_arm)
        Tm, _, _ = fk_and_jacobians(q_rand - dq, S_arm, M_arm)
        J_b_num[:, i] = se3_log(se3_inv(Tm) @ Tp) / (2.0 * eps)
    jac_err = np.max(np.abs(J_b_ana - J_b_num))
    print(f"=== [实验 1] 7-DoF 解析体雅可比 vs 有限差分最大绝对误差: {jac_err:.2e} ===")
    assert jac_err < 1e-8

    # === 实验 2：近伸直奇异点 (q4=1e-4) 处伪逆爆炸 vs DLS-IK 稳健求解 ===
    q_sing = np.array([0.0, 0.1, 0.0, 1e-4, 0.0, 0.1, 0.0])
    _, _, J_b_sing = fk_and_jacobians(q_sing, S_arm, M_arm)
    twist_radial = np.array([0.0, 0.0, 0.0, 0.0, 0.0, 0.05])  # 沿全伸直手臂轴向请求 0.05 m/s
    dq_pinv = np.linalg.pinv(J_b_sing, rcond=1e-12) @ twist_radial
    lam = 0.04
    dq_dls = J_b_sing.T @ np.linalg.solve(J_b_sing @ J_b_sing.T + (lam ** 2) * np.eye(6), twist_radial)
    print("\n=== [实验 2] 近伸直奇异位形速度指令对比 & 全局 6D DLS-IK 收敛 ===")
    print(f"  奇异位形 ||dq||_2 -> 无保护伪逆 pinv: {np.linalg.norm(dq_pinv):.1f} rad/s | DLS(λ=0.04): {np.linalg.norm(dq_dls):.4f} rad/s")
    assert np.linalg.norm(dq_pinv) > 2000.0 and np.linalg.norm(dq_dls) < 1.0

    # 从弯曲初值用 DLS-IK 迭代追踪目标 6D 位姿 T_target
    T_target, _, _ = fk_and_jacobians(np.array([0.4, -0.6, 0.2, 1.1, -0.4, 0.7, 0.3]), S_arm, M_arm)
    q_ik = np.array([0.0, -0.2, 0.0, 0.4, 0.0, 0.2, 0.0])
    for step in range(30):
        T_cur, _, J_b = fk_and_jacobians(q_ik, S_arm, M_arm)
        err_twist = se3_log(se3_inv(T_cur) @ T_target)
        if np.linalg.norm(err_twist) < 1e-10:
            break
        q_ik = q_ik + J_b.T @ np.linalg.solve(J_b @ J_b.T + (0.02 ** 2) * np.eye(6), err_twist)
    T_final, _, _ = fk_and_jacobians(q_ik, S_arm, M_arm)
    ik_err = np.linalg.norm(se3_log(se3_inv(T_final) @ T_target))
    print(f"  6D DLS-IK 迭代 {step} 步收敛 | 最终位姿旋量残差 ||e||_2 = {ik_err:.2e}")
    assert ik_err < 1e-9

    # === 实验 3：7-DoF 零空间投影自运动（锁死手掌不动，优雅摆动肘部三维位置！） ===
    def elbow_pos_3d(q_vec: np.ndarray) -> np.ndarray:
        T_pre = np.eye(4)
        for idx in range(3):  # 前 3 个肩关节决定肘心在三维空间的位置
            T_pre = T_pre @ screw_exp(S_arm[:, idx], float(q_vec[idx]))
        return (T_pre @ np.array([0.0, 0.0, 0.62, 1.0]))[:3]

    q_null = q_ik.copy()
    q_start_copy = q_null.copy()
    elbow_before = elbow_pos_3d(q_null)
    q_preferred = np.array([-0.6, -0.4, 1.8, 1.2, -0.8, 0.5, 0.2])  # 驱动大臂自旋角绕肩腕连线大幅摆肘避障
    for _ in range(100):
        T_cur, _, J_b = fk_and_jacobians(q_null, S_arm, M_arm)
        err_twist = se3_log(se3_inv(T_cur) @ T_target)
        J_pinv = J_b.T @ np.linalg.solve(J_b @ J_b.T + 1e-11 * np.eye(6), np.eye(6))
        null_proj = np.eye(7) - J_pinv @ J_b
        dq_sec = -0.08 * (q_null - q_preferred)
        q_null = q_null + J_pinv @ err_twist + null_proj @ dq_sec

    T_after_null, _, _ = fk_and_jacobians(q_null, S_arm, M_arm)
    elbow_after = elbow_pos_3d(q_null)
    joint_shift_deg = np.rad2deg(np.linalg.norm(q_null - q_start_copy))
    elbow_move_cm = np.linalg.norm(elbow_after - elbow_before) * 100.0
    ee_pos_drift_mm = np.linalg.norm(T_after_null[:3, 3] - T_target[:3, 3]) * 1000.0
    ee_rot_drift_deg = np.rad2deg(np.linalg.norm(so3_log(T_after_null[:3, :3].T @ T_target[:3, :3])))
    print("\n=== [实验 3] 7-DoF 冗余零空间投影自运动核验 ===")
    print(
        f"  关节重构幅度 = {joint_shift_deg:.2f}° | 肘部空间避障摆幅 = {elbow_move_cm:.2f} cm | "
        f"手掌位置漂移 = {ee_pos_drift_mm:.2e} mm | 姿态漂移 = {ee_rot_drift_deg:.2e}°"
    )
    assert joint_shift_deg > 20.0 and elbow_move_cm > 5.0 and ee_pos_drift_mm < 1e-6 and ee_rot_drift_deg < 1e-6
    print("\n所有 PoE 雅可比对拍、奇异点阻尼求逆与 7-DoF 零空间自运动断言全部通过！")
```

运行输出：

```text
=== [实验 1] 7-DoF 解析体雅可比 vs 有限差分最大绝对误差: 7.51e-10 ===

=== [实验 2] 近伸直奇异位形速度指令对比 & 全局 6D DLS-IK 收敛 ===
  奇异位形 ||dq||_2 -> 无保护伪逆 pinv: 3935.8 rad/s | DLS(λ=0.04): 0.0117 rad/s
  6D DLS-IK 迭代 8 步收敛 | 最终位姿旋量残差 ||e||_2 = 7.32e-12

=== [实验 3] 7-DoF 冗余零空间投影自运动核验 ===
  关节重构幅度 = 22.45° | 肘部空间避障摆幅 = 5.34 cm | 手掌位置漂移 = 5.22e-09 mm | 姿态漂移 = 5.97e-11°

所有 PoE 雅可比对拍、奇异点阻尼求逆与 7-DoF 零空间自运动断言全部通过！
```

---

## 6. 真机 / Sim-to-Real 排错速查表

| 典型故障症状 | 高概率旋量/IK 根因 | 现场快速定位手段 |
| :--- | :--- | :--- |
| 机械臂伸向远处桌边时突然发出刺耳啸叫并触发关节超速保护 | 肘部接近完全伸直奇异点（$\sigma_{\min} \to 0$），伪逆未加阻尼 $\lambda$ | 实时监控 $w(q) = \sqrt{\det(J J^\top)}$，改用自适应或定常阻尼 DLS-IK（$\lambda \approx 0.03$） |
| 末端纯旋转调整姿态时，夹爪中心竟然在空间里画大圆圈跑偏 | 误把空间雅可比 $J_s$ 的后 3 行 $v_s$ 直接当成了夹爪坐标速度 $\dot{p}_{\text{ee}}$ | 改用体雅可比 $J_b$ 在末端系控制，或补全 $\dot{p}_{\text{ee}} = \omega_s \times p_{\text{ee}} + v_s$ |
| 跨动力学库（如从 Modern Robotics 切到 Pinocchio）后力矩乱飞 | 旋量前 3 维与后 3 维顺序反了（MR 为 `[\omega, v]`，Pinocchio 为 `[v, \omega]`） | 在零位单轴测试第 1 列：旋转关节非零单位向量 `1.0` 出现在前 3 行还是后 3 行 |
| 迭代 IK 偶尔卡在某个怪异反折姿态收敛极慢甚至死锁 | 初始猜测角 $q^{(0)}$ 离目标太远陷入关节限位局部极小，或步长过猛 | 用上一控制周期的真实关节角 $q_{\text{current}}$ 热启动（Warm-Start），并裁剪每步 $\|\Delta q\|_\infty \le 0.1\,\text{rad}$ |

---

## 7. 具身连接点：前后置知识闭环

- **从矩阵分解到机器人安全护城河**：你在 [03 · SVD、PCA 与降维](../ai-foundations/数学与数值计算专题/03-SVD-PCA与降维.md) 中学到的奇异值分解与零空间正交投影，在本章直接化为了抵御奇异飞车的 DLS 滤波器 $\frac{\sigma_i}{\sigma_i^2 + \lambda^2}$ 与 7-DoF 仿人避障自运动算子 $(I - J^\# J)$。
- **从无质量几何运动学迈向多体动力学与力控**：本章的静力学对偶公式 $\tau = J(q)^\top \mathcal{F}$ 只考虑了准静态力平衡，如果机械臂以 $3\,\text{m/s}$ 高速挥舞沉重的负载呢？下一章 [04 · 刚体多体动力学、转子反射惯量与 URDF / Xacro / MJCF 建模](./04-Rigid-Body-Dynamics-and-URDF-MJCF.md) 将为这副几何骨架注入真实的质量、惯量椭球与科氏力；而在 [05 · 机器人经典反馈控制：串级 PID、重力前馈与笛卡尔阻抗柔顺控制](./05-Classical-PID-Feedforward-and-Impedance.md) 中，$J(q)^\top$ 将直接把笛卡尔空间的虚拟三维弹簧变换为全关节柔顺力矩！
- **通往全身遥操作运动重定向（Retargeting）**：实验 3 中的带零空间正则化 DLS-IK，正是 [13 · 主从/VR 全身遥操作、运动重定向与 Sim-to-Real 真机安全状态机](./13-Whole-Body-Teleop-and-Sim2Real-Safety.md) 里将人类 VR 手柄 6D 轨迹实时映射给人形机器人双臂的工业标准内核。

---

## 8. 思考与练习

1. **零位螺旋轴手算实战**：设一台 2-DoF 水平 SCARA 机械臂在零位沿 $+X$ 轴伸直，第 1 关节位于原点 $(0,0,0)$ 且转轴朝 $+Z$，第 2 关节位于 $(L_1, 0, 0)$ 且转轴也朝 $+Z$，第 3 关节位于末端 $(L_1+L_2, 0, 0)$ 处，是一个沿竖直 $-Z$ 方向上下升降的**移动关节（Prismatic Joint）**。请写出这 3 个关节在基座系下的零位单位螺旋轴 $\mathcal{S}_1, \mathcal{S}_2, \mathcal{S}_3 \in \mathbb{R}^6$。
   - **参考解析**：第 1 轴过原点：$\omega_1 = [0,0,1]^\top,\ p_1 = [0,0,0]^\top \implies \mathcal{S}_1 = [0, 0, 1, 0, 0, 0]^\top$；第 2 轴过 $(L_1, 0, 0)$：$v_2 = -\omega_2 \times p_2 = -[0,0,1]^\top \times [L_1, 0, 0]^\top = [0, -L_1, 0]^\top \implies \mathcal{S}_2 = [0, 0, 1, 0, -L_1, 0]^\top$；第 3 轴为纯平移关节（$\omega_3 = [0,0,0]^\top,\ v_3 = [0,0,-1]^\top$），故 $\mathcal{S}_3 = [0, 0, 0, 0, 0, -1]^\top$。无需任何分类讨论即可一起放进 `screw_exp` 连乘！
2. **速度—力椭球对偶性直觉**：当机械臂处于接近完全笔直下垂的近奇异姿态时，沿竖直轴向的可操作度奇异值 $\sigma_{\text{vertical}} \approx 0$（几乎无法上下快速伸缩）。请问此时沿竖直方向它能承受的外部挂重拉力是大还是小？为什么？
   - **参考解析**：**极其巨大（理论上电机几乎不费力）！** 由静力学对偶 $\tau = J^\top \mathcal{F}$，力椭球的半轴长度恰好是速度可操作度椭球半轴的**倒数**！当 $\sigma_{\text{vertical}} \to 0$ 时，竖直外力投影到关节转轴的力臂趋于零，重物拉力几乎 100% 由钢铁连杆骨骼的轴向结构强度硬抗，关节电机不耗费一丝电磁扭矩——这正是人类提重物时总是自然伸直胳膊、站立时膝盖微锁省力的生物力学原理。
3. **自适应奇异阻尼设计**：固定大阻尼 $\lambda = 0.1$ 虽然在奇异点极安全，但在正常灵活工作区会引入跟踪滞后。如何根据当前最小奇异值 $\sigma_{\min}$ 或可操作度 $w(q)$ 设计自适应阻尼 $\lambda^2(q)$？
   - **参考解析**：经典的 Nakamura 自适应阻尼策略设定安全阈值 $\epsilon$（如 $\epsilon = 0.05$）：当 $\sigma_{\min} \ge \epsilon$ 时令 $\lambda^2 = 0$（零滞后纯伪逆高精度跟踪）；当 $\sigma_{\min} < \epsilon$ 进入奇异警戒圈时，按抛物线平滑开启阻尼 $\lambda^2(\sigma_{\min}) = \lambda_{\max}^2 \left(1 - (\sigma_{\min}/\epsilon)^2\right)$，兼顾非奇异区的极速响应与奇异区的平滑限幅。
4. **过约束 vs 欠约束 DLS 公式切换**：对于 5-DoF 机械臂（如 SO-101，$n = 5 < 6$），计算 $J_b^\top (J_b J_b^\top + \lambda^2 I_6)^{-1}$ 需要求 $6\times 6$ 矩阵逆；能否将其等价改写为求 $5\times 5$ 矩阵逆以节省算力？
   - **参考解析**：完全可以！利用矩阵推穿恒等式（Push-through Identity）$J^\top (J J^\top + \lambda^2 I_m)^{-1} \equiv (J^\top J + \lambda^2 I_n)^{-1} J^\top$，只要 $\lambda > 0$，左右两侧恒等！当 $n < m$ 时用右侧求 $n\times n$ 逆更快；当冗余臂 $n > m$（如全身 30 轴追踪 6 维右手目标）时用左侧求 $6\times 6$ 逆快得多。

---

## 参考与延伸阅读

- Kevin M. Lynch & Frank C. Park, *Modern Robotics: Mechanics, Planning, and Control*, Cambridge University Press, 2017（第 4–6 章：指数积 PoE 正运动学、一阶速度旋量雅可比、静力学对偶与数值逆运动学）。
- Richard M. Murray, Zexiang Li, S. Shankar Sastry, *A Mathematical Introduction to Robotic Manipulation*, CRC Press, 1994（现代旋量与李群机器人运动学开山经典）。
- Samuel R. Buss, "Introduction to Inverse Kinematics with Jacobian Transpose, Pseudoinverse and Damped Least Squares methods," *IEEE Journal of Robotics and Automation Tutorial Survey*, 2004（DLS-IK 与 SVD 滤波最清晰的教程综述）。
- Yoshihiko Nakamura & Hideo Hanafusa, "Inverse Kinematic Solutions With Singularity Robustness for Robot Manipulator Control," *ASME Journal of Dynamic Systems, Measurement, and Control*, 1986（奇异鲁棒阻尼逆运动学与零空间优先级经典论文）。
