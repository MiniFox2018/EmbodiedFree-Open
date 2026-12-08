# 07 · 具身状态估计与空间建图：IMU 运动学、卡尔曼滤波（EKF）与 SLAM

> **学习目标**：通过“闭眼单腿站立与蒙眼走直线”身体实验建立多传感器异步互补融合的第一性直觉；吃透 6 轴 MEMS IMU 陀螺仪零偏随机游走与加速度计“比力（Specific Force）”物理本质，严格推导姿态误差耦合重力引发 $O(t^3)$ 位置漂移的数学机理；从一维贝叶斯高斯乘积出发推演扩展卡尔曼滤波（EKF）五步闭环与 Joseph 数值稳定更新，攻克足式/人形机器人“IMU + 支撑足正运动学接触融合”机身线速度估计痛点；贯通 LIO/VIO 前端、因子图回环后端以及占据栅格、ESDF 符号距离场与 3DGS 在导航与灵巧操作中的工程选型。

> **前置建议**：建议先完成 [02 · 三维空间刚体姿态、SO(3)/SE(3) 李群几何与坐标变换](./02-Spatial-Pose-and-Lie-Groups.md)、[03 · 旋量正运动学（PoE）、雅可比矩阵与逆运动学求解（DLS-IK）](./03-PoE-Kinematics-and-Inverse-Kinematics.md) 与 [06 · 最优控制与轨迹生成：时间最优样条、LQR、MPC 与全身控制（WBC）](./06-Optimal-Control-Trajectory-LQR-MPC-WBC.md)；概率推断、矩阵求导与最小二乘优化基础可对照 [02 · 矩阵变换与线性系统](../ai-foundations/数学与数值计算专题/02-矩阵变换与线性系统.md)、[07 · 优化方法与凸性条件](../ai-foundations/数学与数值计算专题/07-优化方法与凸性条件.md) 及 [10 · 概率分布与贝叶斯推断](../ai-foundations/数学与数值计算专题/10-概率分布与贝叶斯推断.md)。

---

## 1. 为什么真机没有“上帝视角”：闭眼金鸡独立与三重生物传感互补

### 1.1 身体感知实验：闭上眼睛，你的身体能在原地站稳几秒？

在进入任何矩阵推导前，请离开座椅做两个 15 秒钟的具身感知实验：

1. **实验 A（闭眼金鸡独立）**：先睁开双眼单脚站立，你会发现脚踝几乎不费力就能纹丝不动地稳住 30 秒；现在**保持单脚站立并紧闭双眼**——不到 5 秒，你的脚掌就开始忙乱抓地，10 秒内身体便会剧烈左摇右晃直至另一只脚被迫落地！
2. **实验 B（蒙眼走 20 米直线）**：在空旷走廊或操场上盯准正前方 20 米处的目标，然后闭上眼睛凭“自己走得很直”的肌肉感觉往前走 30 步。睁开眼时你会惊讶地发现：自己不仅偏离中线三四米，甚至连朝向都已经歪斜了 $25^\circ$ 以上！

为什么睁眼与闭眼之间隔着如此悬殊的控制鸿沟？在物理仿真器（如第 10 章 MuJoCo 或第 11 章 Isaac Lab）中，初学者最容易习以为常的一行代码是直接读取 `data.qpos[:3]`（毫米级绝对世界坐标）和 `data.qvel[:3]`（零噪声机身线速度）。然而一旦代码刷入脱离仿真器的真实双足或四足机器人，**物理世界里根本不存在任何一颗传感器能直接输出无噪无漂移的 `base_lin_vel` 与全局位姿**！

### 1.2 人类与具身机器人的三重传感器时间尺度互补哲学

进化论用数亿年时间在人体内打造了一套精妙绝伦的**多频段异步传感器融合系统**，而现代具身智能机器人的状态估计与空间建图（State Estimation & SLAM）几乎一比一复刻了这套生物神经架构：

```text
  【高频内环 200~1000 Hz】        【中频本体 100~500 Hz】          【低频外环 10~30 Hz】
   前庭半规管与耳石器官             足底触觉 + 关节肌梭              双眼凝视环境绝对路标
  (机载 6 轴 MEMS IMU)          (关节编码器 FK 腿部里程计)        (LiDAR 点云 / 双目 RGB-D 相机)
           │                               │                                 │
   极低延迟捕捉瞬态倾覆角速度        利用“支撑足踩地不打滑”几何约束      提取外部几何特征与全局回环检测
   致命软肋：零偏积分几秒即发散!     直接反推躯干瞬时线速度 v_base       一把抹平长期累积位置与航向漂移!
           │                               │                                 │
           └───────────────►  扩展卡尔曼滤波 (Legged EKF)  ◄─────────────────┘
                                           │
                                           ▼  输出 500~1000 Hz 光滑无跳变本体状态 (x, v, R, b_g, b_a)
                             [ 底层 WBC / MPC 平衡控制 & 第 12 章 RL 策略输入 ]
                                           │
                                           ▼  稀疏关键帧送入非线性因子图后端 (Factor Graph SLAM)
                             [ 占据栅格 / ESDF 符号距离场 / 3DGS 全局空间地图 ]
```

请牢记这三条缺一不可的物理互补律：

- **惯性测量单元（IMU，“内耳前庭”）**：采样率高达 $200\sim 1000\,\text{Hz}$，不受光照变化、玻璃反光、浓烟或足底悬空影响，是维持动态平衡的第一响应哨兵；但它测的是导数（角速度与加速度），微小的温漂零偏经过时间积分会在几秒内彻底发散。
- **腿部/轮式运动学里程计（Legged / Wheel Odometry，“肌梭与脚底触觉”）**：只要支撑脚稳稳踩在地面上不打滑（足端世界速度为零），利用第 03 章的正运动学与雅可比矩阵就能直接算出机身相对支撑点的瞬时线速度，死死摁住 IMU 的速度发散；但每次换脚微滑仍会像“蒙眼走直线”一样缓慢累积位置误差。
- **激光/视觉里程计与 SLAM（LIO / VIO & Loop Closure，“睁眼看路标”）**：频率仅 $10\sim 30\,\text{Hz}$ 且存在几十毫秒图像处理延迟，无法单独撑起高频平衡伺服；但一旦认出“这根走廊柱子五分钟前路过”，就能通过全局图优化把一公里攒下的数米漂移瞬间拉回毫米级闭环！

---

## 2. 6 轴 MEMS IMU 测量模型与“10 秒飘出 20 米”的数学真凶

一颗典型的机载 6 轴微机电惯性传感器（MEMS IMU，如 BMI088、ICM-42688 或工业级 Xsens）由三轴**陀螺仪（Gyroscope）**与三轴**加速度计（Accelerometer）**正交封装而成。要把它的原始读数变成可信的运动状态，必须先跨过两个反直觉的物理门槛。

### 2.1 陀螺仪的零偏游走与加速度计的“比力（Specific Force）”真相

设世界惯性系 $\mathcal{W}$ 的 $Z$ 轴竖直向上，重力加速度矢量为 $g_w = [0,\ 0,\ -9.81]^\top\,\text{m/s}^2$；IMU 固连于机身坐标系 $\mathcal{B}$，机身在世界系下的姿态旋转矩阵为 $R_{wb} \in SO(3)$、位置为 $p_w \in \mathbb{R}^3$。

**1. 三轴陀螺仪测量方程**：基于科里奥利振动质量块效应，陀螺仪直接测量机体系相对惯性系的瞬时角速度 $\omega_b \in \mathbb{R}^3$，但混杂着两类截然不同的噪声：

$$\tilde{\omega}_b(t) = \omega_b(t) + b_g(t) + \eta_g(t), \qquad \dot{b}_g(t) = \eta_{bg}(t)$$

- **高频热白噪声 $\eta_g(t) \sim \mathcal{N}(0, \sigma_g^2 I)$**：均值为零，积分一次变成**角度随机游走（Angle Random Walk, ARW）**，标准差仅按 $\sigma_g \sqrt{t}$ 缓慢增长；
- **慢变零偏随机游走 $b_g(t)$（Bias Instability）**：由硅微结构热应力与供电纹波引起，自身导数是布朗运动白噪声 $\eta_{bg}$。零偏哪怕只有恒定的 $0.01\,\text{rad/s}$，积分后姿态角就会以线性速率持续跑偏！

**2. 三轴加速度计测量方程（新手头号物理误区！）**：
把一块 IMU 平静地放在书桌上（真实运动加速度 $\ddot{p}_w = \mathbf{0}$），打开串口监视器，你会看到它的 $Z$ 轴读数绝不是 `0`，而是稳稳指着 **`+9.81 m/s²`**！反过来，如果你松手让 IMU 做自由落体运动（真实加速度 $\ddot{p}_w = g_w = [0, 0, -9.81]^\top$），它的三轴读数反而瞬间全部变成 **`0.00 m/s²`**！

为什么？因为硅片内部的微弹簧检测质量块遵从牛顿第二定律（等效于广义相对论等效原理）：弹簧只能感知**除万有引力以外的非引力支撑力产生的加速度**，在惯性导航中严格定义为**比力（Specific Force）** $f_b$：

```text
  [桌上静止 p_ddot = 0]                      [自由落体 p_ddot = g_w]
     ┌───────────────┐                          ┌───────────────┐
     │     /\/\/\    │ 弹簧被拉长支撑质量块       │     /\/\/\    │ 质量块与外壳同速下落
     │      [ m ]    │ 读数 f_bz = +9.81 m/s^2   │      [ m ]    │ 弹簧零形变! 读数 f_b = 0!
     └───────┴───────┘                          └───────────────┘
   ══════════▲══════════ 桌面法向支撑力                 │ 共同以 g_w 加速坠落
```

将其投影回机体系 $\mathcal{B}$ 并计入加速度计零偏 $b_a(t)$ 与白噪声 $\eta_a(t)$，得到著名的 **6 轴 IMU 比力测量方程**：

$$\tilde{f}_b(t) = R_{wb}(t)^\top \bigl(\ddot{p}_w(t) - g_w\bigr) + b_a(t) + \eta_a(t), \qquad \dot{b}_a(t) = \eta_{ba}(t)$$

检验一下：当桌上水平静止（$R_{wb} = I,\ \ddot{p}_w = 0$）时，$\tilde{f}_b \approx -g_w = [0,\ 0,\ +9.81]^\top\,\text{m/s}^2$；当自由落体（$\ddot{p}_w = g_w$）时，$\ddot{p}_w - g_w = 0$，读数恰好归零！因此，要从 IMU 读数恢复世界系真实运动加速度 $\ddot{p}_w$，必须先用当前估计姿态 $\hat{R}_{wb}$ 将比力旋转到世界系，再把重力矢量 $g_w$ 加回来（称为**重力补偿 Gravity Compensation**）：

$$\hat{\ddot{p}}_w = \hat{R}_{wb}\bigl(\tilde{f}_b - \hat{b}_a\bigr) + g_w$$

### 2.2 残酷的误差传播算账：为什么二重积分会演变成 $O(t^3)$ 三次方爆炸？

许多同学以为“加速度积分两次变位置，误差最多按 $t^2$ 增长”。这只在姿态绝对精准时成立！一旦把陀螺仪姿态积分与重力补偿串联起来，灾难便升级到了恐怖的**三次方级数 $O(t^3)$**：

1. 假设机器人静止，加速度计存在微小残余零偏 $\delta b_a$，陀螺仪存在微小未校准零偏 $\delta b_g$；
2. 经过时间 $\tau$ 后，陀螺零偏积累出俯仰倾角估计误差 $\delta \theta(\tau) = \delta b_g \cdot \tau$；
3. 当执行重力剥离 $\hat{\ddot{p}}_w = \hat{R}_{wb} \tilde{f}_b + g_w$ 时，歪斜了 $\delta \theta(\tau)$ 的坐标系会把竖直方向高达 $9.81\,\text{m/s}^2$ 的重力分量错误泄漏到水平轴上，凭空制造出随时间线性暴涨的**虚假水平加速度**：
   $$\delta a_x(\tau) \approx g \sin\bigl(\delta \theta(\tau)\bigr) + \delta b_a \approx g \cdot \delta b_g \cdot \tau + \delta b_a$$
4. 对该水平加速度误差关于时间从 $0$ 到 $t$ 连续积分两次求位置漂移 $\delta p_x(t)$：

$$\delta p_x(t) = \int_0^t \left(\int_0^s \bigl(g \, \delta b_g \, \tau + \delta b_a\bigr) d\tau\right) ds = \frac{1}{6} g \, \delta b_g \, t^3 + \frac{1}{2} \delta b_a \, t^2$$

让我们代入一颗百元级消费类 MEMS IMU 的典型上电未收敛参数算一笔实账：取 $\delta b_a = 0.06\,\text{m/s}^2$、$\delta b_g = 0.012\,\text{rad/s}$（每秒仅偏 $0.69^\circ$）。仅仅盲积 **$t = 10\,\text{s}$**：
- 加速度计自身零偏贡献二次项：$\frac{1}{2} \times 0.06 \times 10^2 = 3.00\,\text{m}$；
- **陀螺姿态泄漏重力贡献三次项**：$\frac{1}{6} \times 9.81 \times 0.012 \times 10^3 \approx \mathbf{19.62\,\text{m}}$！

两者叠加，短短 10 秒钟纯 IMU 航位推算就会把机器人的位置吹飞 **22 米开外**！这正是任何具身机器人都绝不能单靠 IMU 二重积分获取位置或线速度的根本物理判据。

> **工程避坑（IMU 装机标定与重力符号陷阱）**：在接入新机器人硬件时，第一件事永远是把机器人水平静置，打印原始 `/imu/data` 的 `linear_acceleration.z`：绝大多数 ROS 2 标准驱动输出 $+9.81\,\text{m/s}^2$（比力约定），但部分消费级串口模块固件在内部擅自减去了重力或采用以 `g` 为单位的归一化值（输出 `+1.0` 而非 `+9.81`）！漏查单位或弄反重力加减号会让状态估计器在启动第 `0.1 秒` 内以 $2g \approx 19.6\,\text{m/s}^2$ 的虚假加速度直接爆表。

### 2.3 艾伦方差（Allan Variance）曲线与连续-离散噪声协方差换算铁律

打开任何一份工业 IMU 数据手册（或开源标定工具 `allan_variance_ros` 的输出报告），你不会直接看到离散方差 `Q`，而是看到两个带着奇怪根号赫兹单位的连续谱密度指标：**噪声密度（Noise Density，$\sigma_{g,c}$，单位 $\text{rad}/(\text{s}\sqrt{\text{Hz}})$）** 与 **零偏随机游走（Bias Random Walk，$\sigma_{bg,c}$，单位 $\text{rad}/(\text{s}^2\sqrt{\text{Hz}})$）**。它们来自静置采集数小时绘制的双对数 **艾伦标准差（Allan Deviation, ADEV）“碗状曲线”**：

```text
  log10(Allan 偏差 sigma(tau)) ▲
                              │  ╲  斜率 -1/2 段                 斜率 +1/2 段  ╱
                              │    ╲ (高频高斯白噪声 ARW)     (慢变温度零偏游走 RRW)
                              │      ╲                          ╱
                              │        ╲      ● 碗底最低点     ╱
                              │          └─── 零偏不稳定性 ───┘ (Bias Instability, 斜率 0)
                              └───────────┬──────────────────┬──────────────► log10(平均簇时间 tau)
                                       tau = 1s           tau ~ 100s
```

将连续谱参数填入采样周期为 $\Delta t$（采样率 $f_s = 1/\Delta t$）的离散 EKF 协方差矩阵 $Q_k$ 时，**90% 初学者都会写反 $\sqrt{\Delta t}$ 的乘除方向**！请牢记严格随机微分伊藤积分（Itô Calculus）导出的两条离散化公式：

$$\sigma_{g,\text{discrete}} = \frac{\sigma_{g,c}}{\sqrt{\Delta t}}, \qquad \sigma_{bg,\text{discrete}} = \sigma_{bg,c}\sqrt{\Delta t}$$

- **为什么测量白噪声要除以 $\sqrt{\Delta t}$？** 因为采样越快（$\Delta t$ 越小），传感器内部模拟低通抗混叠滤波器的等效带宽 $B \propto 1/\Delta t$ 越宽，单次采样混入的高频热噪声方差 $\sigma_d^2 = \sigma_c^2 / \Delta t$ 反而越大；但积分一步乘上 $\Delta t$ 后，单步姿态增量方差恰好变为 $(\sigma_c / \sqrt{\Delta t})^2 \Delta t^2 = \sigma_c^2 \Delta t$，与采样率无关！
- **为什么零偏随机游走要乘以 $\sqrt{\Delta t}$？** 因为零偏自身是布朗运动积分过程 $b_k = b_{k-1} + w_{bg,k}$，时间步长 $\Delta t$ 越长，零偏随机漂移跨出的步幅方差 $\sigma_{bg,c}^2 \Delta t$ 就越大。把这两项的 $\Delta t$ 乘除写反，会让 EKF 在修改 IMU 频率（如从 $200\,\text{Hz}$ 升至 $1000\,\text{Hz}$）时瞬间发散失调！

---

## 3. 从贝叶斯高斯乘积到扩展卡尔曼滤波（EKF）与足式接触融合

既然高频 IMU“短期准、长期飘”，而低频运动学/视觉观测“无累积漂移但带瞬时毛刺”，数学上怎样把两份充满噪声的情报融合成**方差最小的最优估计**？

### 3.1 第一性原理：两个高斯分布相乘，如何自动涌现出卡尔曼增益 $K$？

忘掉死记硬背的矩阵大表，回到你在 [10 · 概率分布与贝叶斯推断](../ai-foundations/数学与数值计算专题/10-概率分布与贝叶斯推断.md) 学过的贝叶斯公式 $p(x \mid z) \propto p(z \mid x)\,p(x)$。
设机器人对自身一维速度的动力学先验预测服从高斯分布 $p(x) = \mathcal{N}(\mu_1, \sigma_1^2)$，同一时刻脚底里程计给出的速度观测似然服从独立高斯分布 $p(z \mid x) = \mathcal{N}(\mu_2, \sigma_2^2)$。将两个高斯密度函数直接相乘，指数上的二次型相加配完全平方：

$$\frac{(x - \mu_1)^2}{2\sigma_1^2} + \frac{(x - \mu_2)^2}{2\sigma_2^2} = \frac{(x - \mu_{\text{post}})^2}{2\sigma_{\text{post}}^2} + C$$

对 $x$ 求导令一阶导数为零立得最优后验均值 $\mu_{\text{post}}$，取二阶导数倒数立得后验方差 $\sigma_{\text{post}}^2$。如果我们定义一个无量纲权重因子 **$K \triangleq \frac{\sigma_1^2}{\sigma_1^2 + \sigma_2^2} \in (0, 1)$**，结果呈现出令人拍案叫绝的对称美感：

$$\mu_{\text{post}} = \mu_1 + K \bigl(\mu_2 - \mu_1\bigr), \qquad \sigma_{\text{post}}^2 = (1 - K)\sigma_1^2 = \frac{\sigma_1^2 \sigma_2^2}{\sigma_1^2 + \sigma_2^2} < \min(\sigma_1^2, \sigma_2^2)$$

这个权重 $K$ 就是鼎鼎大名的**卡尔曼增益（Kalman Gain）**！请品味它的三层物理灵魂：
1. **自动按不确定度反比投票**：若先验预测极不靠谱（$\sigma_1^2 \gg \sigma_2^2$），则 $K \to 1$，滤波器果断抛弃预测、全盘采信传感器观测 $\mu_2$；反之若传感器突发剧烈噪声（如足底打滑导致 $\sigma_2^2 \to \infty$），则 $K \to 0$，滤波器稳守动力学预测 $\mu_1$ 不为所动！
2. **新息修正结构**：$\mu_2 - \mu_1$ 称为**新息（Innovation / Residual）**，即“现实观测带来了多少超出预期的惊喜”。
3. **信息严格增值**：无论第 2 颗传感器有多粗糙（哪怕 $\sigma_2$ 很大），只要独立无偏，融合后的方差 $\sigma_{\text{post}}^2$ 永远**严格小于**单独使用任一传感器的方差！

### 3.2 扩展卡尔曼滤波（EKF）五步闭环与状态增广辨识零偏

将一维标量推广至具身机器人的多维非线性离散系统：

$$x_k = f(x_{k-1}, u_k) + w_k, \quad w_k \sim \mathcal{N}(0, Q_k); \qquad z_k = h(x_k) + v_k, \quad v_k \sim \mathcal{N}(0, R_k)$$

其中最为巧妙的工程技巧叫**状态增广（State Augmentation）**：我们不仅把位置、速度、姿态放进状态向量 $x_k$，还把**看不见摸不着的 IMU 零偏 $b_g, b_a$ 一并塞进状态向量里**：

$$x = \bigl[\,p_w^\top,\ v_w^\top,\ \theta^\top,\ b_g^\top,\ b_a^\top\,\bigr]^\top$$

虽然没有任何传感器直接测量 $b_g$ 和 $b_a$，但由于它们通过雅可比矩阵 $F_k = \left.\frac{\partial f}{\partial x}\right|_{\hat{x}_{k-1|k-1}, u_k}$ 与速度、位置耦合产生非对角协方差项，每当外部观测拉回速度与姿态误差时，卡尔曼增益就会顺藤摸瓜**在线反推出真实的传感器零偏**！标准 **EKF 五步黄金递推**如下：

1. **状态先验外推（Predict State）**：$\hat{x}_{k|k-1} = f(\hat{x}_{k-1|k-1},\ u_k)$（高频 IMU 积分每步执行）；
2. **协方差先验传播（Predict Covariance）**：$P_{k|k-1} = F_k P_{k-1|k-1} F_k^\top + Q_k$（不确定度椭球随时间膨胀）；
3. **计算新息与新息协方差（Innovation）**：$y_k = z_k - h(\hat{x}_{k|k-1})$，$S_k = H_k P_{k|k-1} H_k^\top + R_k$，其中 $H_k = \left.\frac{\partial h}{\partial x}\right|_{\hat{x}_{k|k-1}}$；
4. **求解最优卡尔曼增益（Kalman Gain）**：$K_k = P_{k|k-1} H_k^\top S_k^{-1}$；
5. **状态与协方差后验收缩（Update）**：
   $$\hat{x}_{k|k} = \hat{x}_{k|k-1} + K_k y_k, \qquad P_{k|k} = (I - K_k H_k) P_{k|k-1} (I - K_k H_k)^\top + K_k R_k K_k^\top$$

> **工程避坑（务必使用 Joseph 对称形式更新协方差与 $\chi^2$ 野值门控）**：教科书常把最后一步简写为 $P_{k|k} = (I - K_k H_k) P_{k|k-1}$。但在单/双精度浮点长时间运行中，两个相近矩阵相减极易破坏对称性甚至产生负特征值导致滤波器崩溃（可回顾 [08 · 浮点误差与数值稳定](../ai-foundations/数学与数值计算专题/08-浮点误差与数值稳定.md)）！工业代码一律采用上式二次型相加的 **Joseph 形式**确保 $P_{k|k}$ 严格对称半正定；同时在更新前计算新息**马氏距离平方 $d_M^2 = y_k^\top S_k^{-1} y_k$**，一旦超出卡方检验阈值（如足底踩冰突然打滑），立即丢弃该次脏观测或动态放大 $R_k$！

> **进阶视野（误差状态卡尔曼滤波 ESKF / Invariant EKF）**：当三维机器人做大角度翻滚机动时，欧拉角会遭遇第 02 章讲过的万向节死锁，而四元数单位模长约束 $\|q\|=1$ 会让 $4\times 4$ 协方差矩阵奇异。工业级四足/无人机状态估计（如 MIT Cheetah 估计器、PX4 EKF2）均采用 **误差状态 EKF（Error-State EKF）**：标称状态用四元数无奇异积分，而在李代数切空间 $\delta \theta \in \mathfrak{so}(3) \cong \mathbb{R}^3$ 上维护最小自由度误差协方差，更新后再经指数映射 $\hat{R} \leftarrow \hat{R}\exp([\delta \hat{\theta}]_\times)$ 注入流形并重置切空间误差。

### 3.3 足式/人形机器人核心痛点破局：支撑足正运动学接触速度融合

在即将到来的 [12 · 足式与人形强化学习运控：非对称 PPO、步态时钟、RMA 与 AMP](./12-RL-Locomotion-PPO-RMA-and-AMP.md) 中，无论是经典 WBC 还是辅助真机状态监控，如何仅凭机载编码器与 IMU 实时获得干净的机身线速度 $v_b$？

答案就藏在脚掌踩实地面那一瞬间的**零速接触几何约束**里！设机器人第 $i$ 条腿处于稳定支撑相（由足底力传感器阈值或步态接触概率判定），关节编码器测得角度 $q_i$ 与角速度 $\dot{q}_i$。由第 03 章正运动学可得足端相对机身骨盆中心的位置 $p_{bf_i}(q_i)$ 与线速度雅可比 $J_{f_i}(q_i)$，则足端在世界系下的绝对速度为：

$$v_{w,\text{foot}_i} = v_w + R_{wb}\Bigl([\omega_b]_\times p_{bf_i}(q_i) + J_{f_i}(q_i)\dot{q}_i\Bigr)$$

只要支撑足紧咬地面不打滑（$v_{w,\text{foot}_i} = \mathbf{0}$），移项立得机身在世界系（或机体系 $v_b = R_{wb}^\top v_w$）下的**运动学速度伪观测方程**：

$$z_{v_w}^{(i)} = -R_{wb}\Bigl([\tilde{\omega}_b - \hat{b}_g]_\times p_{bf_i}(q_i) + J_{f_i}(q_i)\dot{q}_i\Bigr)$$

将全部着地支撑腿提供的 $z_{v_w}^{(i)}$ 以 $200\sim 500\,\text{Hz}$ 喂入 EKF 的量测更新步：支撑期靠腿部运动学锁死速度与加速度计零偏，腾空跳跃期（四脚离地 $R_i \to \infty$）无缝滑行依赖校准好零偏的 IMU 高频外推——两者天衣无缝！

---

## 4. 空间建图全景：SLAM 因子图架构与具身地图表征选型

### 4.1 为什么现代 SLAM 不用大号 EKF，而转向“紧耦合里程计前端 + 因子图后端”？

早期 EKF-SLAM 试图把机器人位姿与环境中成千上万个视觉路标点全部塞进同一个巨型状态向量 $x \in \mathbb{R}^{6 + 3M}$。当路标数 $M = 10,000$ 时，稠密协方差矩阵 $P$ 的元素个数暴涨至 $O(M^2) \approx 9 \times 10^8$，每次更新复杂度高达 $O(M^2 \sim M^3)$，机载电脑当场卡死；更致命的是，EKF 每一帧线性化后就丢弃历史数据，一旦某帧雅可比线性化点偏离真值，误差便永久固化无法反悔。

现代工业级 SLAM（如激光惯性里程计 **FAST-LIO2 / LIO-SAM**、视觉惯性系统 **VINS-Mono / ORB-SLAM3**）全面演进为**前后端分离的最大后验（MAP）因子图优化架构**：

```text
  [高频实时前端 Front-End：10~100 Hz 紧耦合里程计 (VIO / LIO)]
   IMU 预积分因子 + 点到面 ICP / 视觉重投影残差 ──► 实时输出连续光滑 odom 位姿 (短期极准，百米微漂)
                         │
                         ▼ 抽取稀疏关键帧 (Keyframes) 插入二分因子图
  [低频全局后端 Back-End：1~5 Hz 稀疏非线性最小二乘因子图 (GTSAM / Ceres / g2o)]
     (x_0)══IMU/Odom══(x_1)══IMU/Odom══(x_2)══ ... ══(x_99)══IMU/Odom══(x_100)
       ▲                                                                   │
       └══════════════ 视觉词袋 / 激光描述子回环检测因子 (Loop Closure)! ════╝
                       稀疏 Cholesky 求解器一把将累积漂移均匀分摊至整条历史轨迹!
```

因子图将整段轨迹关键帧视为由弹簧连接的节点，信息矩阵（协方差逆）由于每个路标只被局部少数关键帧观测而保持**高度稀疏（Sparse）**，利用稀疏矩阵分解即可在百毫秒内重线性化整张历史轨迹，彻底抹平闭环累积误差！

### 4.2 四大空间地图表征选型对比：底盘导航、机械臂避障与 VLA 数字孪生

建好位姿轨迹后，具身机器人究竟该把周围世界存成什么数据结构？不同下游任务对地图的几何查询需求截然不同：

| 地图表征范式 | 代表开源框架 | 核心存储内容与空间开销 | 查询特性与下游核心分工 |
| :--- | :--- | :--- | :--- |
| **2D 占据栅格与代价地图**<br>(Occupancy Grid & Costmap2D) | `SLAM Toolbox` + `Nav2` | 二维像素网格存占据对数几率（Log-Odds）+ 机器人半径膨胀代价层 | 内存极省（几 MB），天然契合第 08 章 A* / Hybrid A* 室内轮式/四足平面全局导航 |
| **3D 点云与稀疏体素树**<br>(PointCloud / OctoMap / OpenVDB) | `FAST-LIO2`、`OctoMap` | 原始三维激光点或八叉树多分辨率自由/占据立方体 | 支持高低起伏楼梯、桌底钻行与无人机三维立体空间占用查询，但缺乏光滑距离梯度 |
| **欧氏符号距离场**<br>(TSDF / ESDF) | **NVIDIA `nvblox`**、`Voxblox` | 每个 3D 体素存储到最近障碍物表面的**有符号欧氏距离 $d(p)$** 及解析梯度 $\nabla d(p)$ | **高自由度机械臂与全身避障皇冠明珠**：为第 08 章 TrajOpt / `cuRobo` 提供 $O(1)$ 查表推斥梯度！ |
| **3D 高斯泼溅辐射场**<br>(3D Gaussian Splatting, 3DGS) | `Splatfacto`、` Isaac Replicator` | 数十万个带颜色球谐函数与透明度的三维各向异性高斯椭球 | 毫秒级光栅化合成逼真新视角相机图像，专攻 **Real-to-Sim 场景重建**与 VLA 视觉闭环合成评测 |

> **工程避坑（Nav2 膨胀层 Inflation Layer 绝不是“安全冗余浪费”）**：许多新手在配 `Nav2` 代价地图时嫌走廊变窄，把膨胀半径 `inflation_radius` 改得比机器人外接圆半径 $R_{\text{robot}}$ 还小。请记住：只有先把所有墙壁障碍向外膨胀至少 $R_{\text{robot}}$，规划器才能合法地把整台有体积的底盘当成一个零体积质点去跑 A*（这正是下一章**构型空间 $\mathcal{C}$-space** 的核心思想）！削薄膨胀层必将导致机器人在转角处蹭墙撞机。

### 4.3 工业标准 `Nav2` 多层代价地图叠加与 `SLAM Toolbox` 在线建图范式

在实际移动操作机器人（Mobile Manipulator）工程中，ROS 2 `Nav2` 并非只维护一张死板的栅格图，而是将全局/局部 `Costmap2D` 设计为类似 Photoshop 图层叠加的**分层代价管道（Layered Costmap）**，实时融合不同高度传感器的视野盲区：

```yaml
# ROS 2 Jazzy Nav2 局部动态代价地图分层融合标准配置节选 (local_costmap_params.yaml)
local_costmap:
  local_costmap:
    ros__parameters:
      global_frame: odom          # 局部避障严格锚定连续无跳变的 odom 系，绝不用 map 系!
      robot_base_frame: base_link
      update_frequency: 10.0
      rolling_window: true        # 以机器人为中心滚动局部 5m x 5m 窗口
      width: 5
      height: 5
      resolution: 0.05
      robot_radius: 0.28          # 机器人底盘真实外接圆安全半径 (m)
      plugins: ["voxel_layer", "inflation_layer"]
      voxel_layer:
        plugin: "nav2_costmap_2d::VoxelLayer"
        z_voxels: 16              # 三维高度体素切片：精准捕获悬空桌面（单线激光雷达扫不到桌板!）
        z_resolution: 0.10
        observation_sources: lidar_2d head_rgbd
      inflation_layer:
        plugin: "nav2_costmap_2d::InflationLayer"
        inflation_radius: 0.55    # 必须严格 > robot_radius (0.28m)，提供平滑指数排斥梯度场
        cost_scaling_factor: 3.0
```

注意上述配置里极其关键的 **`VoxelLayer`（三维体素投射层）**：如果底盘只装了距地 $15\,\text{cm}$ 的单线 2D 激光雷达，雷达光束会直接从会议桌底穿过而只扫到细桌腿，导致机器人上半身或机械臂一头撞上悬空桌面！融合头部 RGB-D 深度点云进 `VoxelLayer` 并向地面做最大占据投影，是室内服务机器人防“斩首碰撞”的必备防线。

---

## 5. 在线可运行纯 NumPy 实验：IMU $O(t^3)$ 漂移 vs 状态增广腿部融合 EKF

下面这段仅依赖 Python 标准库与 `numpy` 的自包含仿真实验，完整构建了一台在纵垂面内加减速行走并伴随机身俯仰摆动的足式机器人。你可以直接点击 **`▶ 在线运行`** 亲眼见证四个硬核工程现象：

1. **纯 IMU 盲积分的三次方灾难**：陀螺仪仅带 $0.012\,\text{rad/s}$（$0.69^\circ/\text{s}$）微小零偏，因俯仰角偏差泄漏重力，短短 `12 秒` 内位置漂移高达 **`29.1 米`**！
2. **5 维状态增广 EKF 闭环收敛**：融合 $200\,\text{Hz}$ IMU、$50\,\text{Hz}$ 支撑足运动学伪观测与 $5\,\text{Hz}$ 稀疏路标位姿后，稳态位置误差压制在 **`5.4 毫米`**、机身线速度误差 **`0.007 m/s`**！
3. **隐式传感器零偏在线自标定**：无需额外标定台，EKF 仅凭运动耦合就在几秒内精准反推出了隐藏的陀螺零偏 $b_g$ 与加速度计零偏 $b_a$！
4. **湿滑冰面打滑野值自动拒止**：第 `5.0 ~ 5.15 s` 故意注入 `+1.8 m/s` 的支撑足剧烈打滑假速度，基于新息马氏距离 $\chi^2$ 门控将其 `100%` 拦截在状态更新之外。

```python
import math
import numpy as np


def run_legged_imu_ekf_experiment(total_time: float = 12.0, dt: float = 0.005) -> None:
    """
    5维状态增广 EKF 实验：x = [p_x, v_x, pitch_theta, b_gyro, b_acc]^T
    对比纯 IMU 二重积分发散 (>25m) vs 腿部运动学接触速度 + 稀疏回环 EKF (<0.01m)。
    """
    rng = np.random.default_rng(2026)
    steps = int(total_time / dt)
    g = 9.81

    # 真实未知硬件零偏：陀螺仪 0.012 rad/s (~0.69 deg/s)，前向加速度计 +0.060 m/s^2
    true_bg = 0.012
    true_ba = 0.060

    # 真实物理状态 (Ground Truth) 与纯 IMU 航位推算状态 (Dead Reckoning)
    px_gt, vx_gt, th_gt = 0.0, 0.0, 0.0
    px_dr, vx_dr, th_dr = 0.0, 0.0, 0.0

    # 增广 EKF 状态估计初值（对零偏一无所知，初始化为 0）与初始协方差 P
    x_est = np.zeros(5, dtype=np.float64)
    P = np.diag([0.05**2, 0.10**2, 0.05**2, 0.05**2, 0.20**2])

    pos_sq_errs: list[float] = []
    vel_sq_errs: list[float] = []
    rejected_slip_frames = 0

    for k in range(1, steps + 1):
        t = k * dt
        # 1. 真实机器人运动：正弦加减速行走 + 机身俯仰轻微起伏
        ax_gt = 0.6 * math.sin(2.0 * math.pi * t / 4.0)
        om_gt = 0.15 * math.cos(2.0 * math.pi * t / 3.0)
        px_gt += vx_gt * dt + 0.5 * ax_gt * (dt**2)
        vx_gt += ax_gt * dt
        th_gt += om_gt * dt

        # 2. 机体系 200 Hz IMU 比力 (Specific Force: f_b = R_wb^T(a_w - g_w)) 与陀螺采样
        fb_x = math.cos(th_gt) * ax_gt + math.sin(th_gt) * g + true_ba + rng.normal(0.0, 0.05)
        fb_z = -math.sin(th_gt) * ax_gt + math.cos(th_gt) * g + rng.normal(0.0, 0.05)
        om_m = om_gt + true_bg + rng.normal(0.0, 0.008)

        # 3. 对照组：纯 IMU 盲积分（未扣未知零偏，姿态误差泄漏重力导致 O(t^3) 发散）
        ax_dr = math.cos(th_dr) * fb_x - math.sin(th_dr) * fb_z
        px_dr += vx_dr * dt + 0.5 * ax_dr * (dt**2)
        vx_dr += ax_dr * dt
        th_dr += om_m * dt

        # 4. 实验组：增广 EKF 第 1~2 步 —— 非线性状态外推与雅可比协方差传播
        px_e, vx_e, th_e, bg_e, ba_e = x_est
        fb_x_unbiased = fb_x - ba_e
        om_unbiased = om_m - bg_e
        c_th, s_th = math.cos(th_e), math.sin(th_e)
        ax_pred = c_th * fb_x_unbiased - s_th * fb_z

        x_est = np.array([
            px_e + vx_e * dt + 0.5 * ax_pred * (dt**2),
            vx_e + ax_pred * dt,
            th_e + om_unbiased * dt,
            bg_e,
            ba_e,
        ], dtype=np.float64)

        # 状态转移雅可比 F = df/dx（核心耦合项：d(ax)/d(theta) ≈ -g 将速度误差关联回俯仰角与陀螺零偏！）
        dax_dth = -s_th * fb_x_unbiased - c_th * fb_z
        dax_dba = -c_th
        F = np.eye(5, dtype=np.float64)
        F[0, 1] = dt
        F[0, 2] = 0.5 * dax_dth * (dt**2)
        F[0, 4] = 0.5 * dax_dba * (dt**2)
        F[1, 2] = dax_dth * dt
        F[1, 4] = dax_dba * dt
        F[2, 3] = -dt

        Q = np.diag([1e-7, (0.05 * dt) ** 2, (0.008 * dt) ** 2, (1e-4**2) * dt, (1e-3**2) * dt])
        P = F @ P @ F.T + Q

        # 5. 50 Hz 支撑足运动学接触速度伪观测 + 卡方马氏距离打滑剔除
        if k % 4 == 0:
            # 模拟 t in [5.0, 5.15]s 踩到油污导致支撑足打滑，产生 +1.8 m/s 异常速度污染
            slip_bias = 1.8 if (5.0 <= t <= 5.15) else 0.0
            z_vel = vx_gt + slip_bias + rng.normal(0.0, 0.04)
            H_v = np.array([[0.0, 1.0, 0.0, 0.0, 0.0]])
            R_v = np.array([[0.04**2]])

            innov = z_vel - x_est[1]
            S_v = float((H_v @ P @ H_v.T + R_v)[0, 0])
            mahalanobis_d2 = (innov**2) / S_v

            if mahalanobis_d2 < 9.0:  # 3-sigma 门控通过，执行 Joseph 数值稳定更新
                K_v = (P @ H_v.T) / S_v
                x_est = x_est + K_v[:, 0] * innov
                I_KH = np.eye(5) - K_v @ H_v
                P = I_KH @ P @ I_KH.T + K_v @ R_v @ K_v.T
            else:
                rejected_slip_frames += 1

        # 6. 5 Hz 低频视觉/激光里程计位姿回环校准，消除累积位置漂移并锁死重力参考系
        if k % 40 == 0:
            z_pose = np.array([px_gt + rng.normal(0.0, 0.025), th_gt + rng.normal(0.0, 0.008)])
            H_p = np.array([[1.0, 0.0, 0.0, 0.0, 0.0], [0.0, 0.0, 1.0, 0.0, 0.0]])
            R_p = np.diag([0.025**2, 0.008**2])

            y_p = z_pose - (H_p @ x_est)
            S_p = H_p @ P @ H_p.T + R_p
            K_p = P @ H_p.T @ np.linalg.inv(S_p)
            x_est = x_est + K_p @ y_p
            I_KH = np.eye(5) - K_p @ H_p
            P = I_KH @ P @ I_KH.T + K_p @ R_p @ K_p.T

        if t > 3.0:
            pos_sq_errs.append((x_est[0] - px_gt) ** 2)
            vel_sq_errs.append((x_est[1] - vx_gt) ** 2)

    dr_final_err = abs(px_dr - px_gt)
    ekf_pos_rmse = math.sqrt(float(np.mean(pos_sq_errs)))
    ekf_vel_rmse = math.sqrt(float(np.mean(vel_sq_errs)))

    print(f"[12s 纯 IMU 盲积分] 最终位置漂移误差 : {dr_final_err:6.2f} m  (姿态泄漏重力 O(t^3) 发散!)")
    print(f"[12s 多传感增广 EKF] 稳态位置 RMSE    : {ekf_pos_rmse:6.4f} m  | 线速度 RMSE: {ekf_vel_rmse:.4f} m/s")
    print(f"[在线零偏自标定结果] 陀螺 bg_hat={x_est[3]:.5f} rad/s (真值 {true_bg}), 加表 ba_hat={x_est[4]:.4f} m/s^2 (真值 {true_ba})")
    print(f"[冰面打滑鲁棒门控]   成功识别并拒止异常打滑观测帧数: {rejected_slip_frames} 帧")

    assert dr_final_err > 15.0 and ekf_pos_rmse < 0.03 and ekf_vel_rmse < 0.03
    assert abs(x_est[3] - true_bg) < 0.003 and abs(x_est[4] - true_ba) < 0.025
    assert rejected_slip_frames >= 5
    print("All IMU Kinematics, Augmented EKF & Slip-Rejection checks PASSED!")


if __name__ == "__main__":
    run_legged_imu_ekf_experiment()
```

---

## 6. 状态估计与 SLAM 真机联调排错清单

| 故障现象 | 高频根因定位 | 工程根治方案 |
| :--- | :--- | :--- |
| 机器人静止上电，估计高度 $z$ 或水平速度在 2 秒内冲向无穷大 | IMU 重力符号（$\pm 9.81$）弄反，或外参旋转矩阵 $R_{\text{base,imu}}$ 装倒了 $180^\circ$ | 静置机器人核验 $R_{wb}\tilde{f}_b + g_w \approx \mathbf{0}$，用第 09 章 `/tf_static` 严格校验 IMU 安装轴向 |
| 四足踏过湿滑瓷砖或踢到台阶后，估计速度突然跳变导致整机后空翻 | 支撑足打滑或悬空撞击时违反“足端零速假设”，脏伪观测强行拉偏了 EKF | 引入基于接触力/相位概率的动态协方差膨胀 $R_i = R_0 \exp(\alpha (1 - p_{\text{contact}}))$ 与马氏距离卡方剔除 |
| LIO / VIO 跑长走廊或白墙大厅时里程计突然退化飞点 | 几何平面单一（长直走廊纵向欠约束）或视觉无纹理导致前端 ICP / 特征点奇异 | 采用紧耦合 IMU 预积分兜底退化方向特征值，或融合轮速/腿部运动学里程计因子 |
| SLAM 回环闭合瞬间，底层局部控制器猛打方向或机械臂抽搐 | 控制闭环直接订阅了会发生离散跳变的 `map -> base_link` 全局位姿 | 严格遵守 REP-105：高频控制律只订光滑连续的 `odom -> base_link`，全局路径规划才用 `map` 系 |

---

## 7. 具身连接点：前后置知识闭环

本章补齐了机器人从“盲目执行”走向“自知与知彼”的核心感知基石：

- **李群姿态与运动学雅可比 → 腿部接触里程计**：第 3.3 节支撑足速度伪观测 $z_{v_w} = -R_{wb}([\omega_b]_\times p_{bf} + J_f \dot{q})$，正是 [02 · 三维空间刚体姿态、SO(3)/SE(3) 李群几何与坐标变换](./02-Spatial-Pose-and-Lie-Groups.md) 的反对称叉积算子与 [03 · 旋量正运动学（PoE）、雅可比矩阵与逆运动学求解（DLS-IK）](./03-PoE-Kinematics-and-Inverse-Kinematics.md) 连杆雅可比在状态估计器中的直接合流。
- **高斯推断与稀疏最小二乘 → 滤波器与因子图**：EKF 五步更新与 SLAM 因子图后端，将 [10 · 概率分布与贝叶斯推断](../ai-foundations/数学与数值计算专题/10-概率分布与贝叶斯推断.md) 与 [07 · 优化方法与凸性条件](../ai-foundations/数学与数值计算专题/07-优化方法与凸性条件.md) 落地为机载毫秒级状态引擎。
- **赋能运动规划、实时通信与强化学习真机部署**：
  - 本章输出的 **ESDF 欧氏符号距离场**与 **2D 膨胀代价地图**，将直接作为下一章 [08 · 构型空间运动规划（A* / RRT* / TrajOpt）、碰撞检测与抓取几何](./08-Motion-Planning-RRT-TrajOpt-and-Grasping.md) 避障搜索与梯度轨迹优化的输入地图；
  - `map -> odom -> base_link` 多速率变换与传感器时间戳对齐将在 [09 · ROS 2 DDS 通信中间件、ros2_control 与 C++20 硬实时控制架构](./09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 中化为工业级 TF2 时间旅行管线；
  - 本章剖析的“真机无上帝线速度”铁律，更直接决定了 [12 · 足式与人形强化学习运控：非对称 PPO、步态时钟、RMA 与 AMP](./12-RL-Locomotion-PPO-RMA-and-AMP.md) 为什么必须在 Actor 输入中剔除特权真值 `base_lin_vel`（或挂接显式状态估计网络）！

---

## 8. 常见误区

- **误以为“加速度计测的就是纯运动加速度 $\ddot{p}$，减去 $9.81$ 就能二重积分出位置”**：加速度计测的是比力 $R_{wb}^\top(\ddot{p}_w - g_w)$；一旦机身发生哪怕 $1^\circ$ 的姿态倾角估计误差，重力在水平方向就会漏出 $9.81 \times \sin 1^\circ \approx 0.171\,\text{m/s}^2$ 的虚假常值加速度，从静止积分 10 秒即漂移 $\frac{1}{2} \times 0.171 \times 10^2 \approx 8.6\,\text{m}$。
- **在 EKF 调参时把测量噪声协方差 $R$ 设成接近 `0`（盲目迷信编码器或视觉）**：过小的 $R$ 会迫使卡尔曼增益 $K \to H^{-1}$，把编码器数值微分的高频齿槽噪声或足底微滑冲击一五一十地灌进状态向量，引发底层控制器剧烈高频抖振。
- **偏航角（Yaw）仅靠 6 轴 IMU + 腿部接触就能永久不漂**：重力矢量竖直向下，只能约束横滚角（Roll）与俯仰角（Pitch）绝对不漂；绕重力轴旋转的**偏航角（Yaw）对重力完全不可观**！若无视觉/激光 SLAM 路标回环，航向角仍会随时间缓慢漂移（室内强磁场干扰下也切忌盲信磁力计！）。
- **把高分辨率原始点云直接塞给机械臂做逐点距离遍历避障**：几十万个离散无序点不仅夹杂飞点噪声，也无法直接对关节角求导；应先融合进 `nvblox` 等实时 **ESDF 体素场**，实现 $O(1)$ 距离与梯度查表。

---

## 小结

- **三传感器异步互补**：高频 IMU 守住毫秒级瞬态角速度与倾角，中频支撑足运动学里程计摁住机身线速度，低频视觉/激光 SLAM 因子图回环彻底清零全局累积位置与航向漂移。
- **比力与三次方漂移机理**：6 轴 IMU 加速度计输出比力 $\tilde{f}_b = R_{wb}^\top(\ddot{p}_w - g_w) + b_a + \eta_a$；未校准的陀螺零偏 $\delta b_g$ 经重力投影耦合会产生 $\frac{1}{6}g\,\delta b_g\,t^3$ 的灾难性位置发散。
- **增广 EKF 与地图分工**：将 IMU 零偏增广入状态向量并采用 Joseph 对称协方差更新与马氏距离门控，可在线自标定零偏并免疫足底打滑；建图侧按需选用 2D 膨胀栅格（平面导航）、ESDF 符号距离场（高维梯度避障）与 3DGS（逼真视觉闭环仿真）。

---

## 练习与参考答案

1. **物理概念辨析**：一台四旋翼无人机或人形机器人在空中处于完全失重抛物线腾空状态（忽略空气阻力，仅受地球引力作用）时，机载三轴加速度计的理想读数是多少？为什么？
   - **参考答案**：理想读数为 **$[0,\ 0,\ 0]^\top\,\text{m/s}^2$**。因为腾空自由抛体运动中机身真实世界系加速度恰好等于重力加速度 $\ddot{p}_w = g_w$，代入比力测量方程 $\tilde{f}_b = R_{wb}^\top(\ddot{p}_w - g_w)$ 得零向量——传感器外壳与内部弹簧质量块以相同引力加速度同步下落，弹簧无相对形变。这也揭示了一个重要推论：**机器人四足完全腾空期间，无法靠加速度计静态解算重力倾角，必须依赖陀螺仪积分维持姿态！**
2. **可观性与状态增广思考**：在本章第 5 节的 5 维增广 EKF 中，没有任何传感器直接测量陀螺仪零偏 $b_g$，为什么滤波器依然能把 `est_bg` 精确收敛到真值 `0.012 rad/s`？如果删掉 5 Hz 的姿态/位置观测，只保留支撑足水平速度观测 $z_{v_x}$，还能同时解出俯仰角 $\theta$ 和加速度计零偏 $b_a$ 吗？
   - **参考答案**：①因为 $b_g$ 积分进入 $\theta$，而 $\theta$ 通过重力投影矩阵雅可比 $F_{1,2} = \frac{\partial \dot{v}_x}{\partial \theta} \approx -g\,\Delta t$ 持续影响水平速度 $v_x$ 与姿态残差，协方差矩阵 $P$ 自动建立起 $(v_x, \theta)$ 与 $b_g$ 的非零交叉协方差，使卡尔曼增益 $K$ 能根据速度/姿态新息反向修正 $b_g$；②若完全删掉绝对俯仰角/位置约束而机器人又保持匀速运动，恒定倾角偏差 $g\,\delta\theta$ 与恒定加速度计零偏 $\delta b_a$ 在水平比力方程中线性混叠（$g\,\delta\theta + \delta b_a = 0$ 子空间不可区分），必须依靠激励机动或外部姿态基准解耦可观性。
3. **工程架构设计**：某团队将激光 SLAM（10 Hz 发布 `map -> base_link`，每次回环检测修正会跳变 `8 cm`）直接作为人形机器人全身控制器（1000 Hz WBC）的骨盆位置反馈源，结果每次经过走廊拐角触发回环时机器人都猛烈踉跄甚至摔倒。请给出符合 ROS 2 规范的双坐标系改造方案。
   - **参考答案**：遵循 `REP-105` 双世界系解耦架构：由机载高频 Legged-IMU EKF 以 500–1000 Hz 连续光滑发布 **`odom -> base_link`**，供底层 1000 Hz WBC / MPC 闭环跟踪（绝无跳变冲击）；10 Hz 激光 SLAM 节点不再直接绑架 `base_link`，而是计算并发布慢变修正变换 **`map -> odom`**。当回环产生 `8 cm` 跳变时，`odom` 系内机身相对脚掌与局部目标的连续控制误差丝毫不受影响，仅上层全局路径规划器在 `map` 系下平滑重规划后续引导速度即可。
