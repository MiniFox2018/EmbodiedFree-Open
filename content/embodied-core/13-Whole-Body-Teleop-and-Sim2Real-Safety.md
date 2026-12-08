# 13 · 主从/VR 全身遥操作、运动重定向与 Sim-to-Real 真机安全状态机

> **学习目标**：跨越从 GPU 仿真屏幕迈向钢铁物理躯体的“最后一公里”——深度剖析 Sim-to-Real 四大机电物理鸿沟（闭环通信延迟、转子反射惯量 `armature` 失配与反电动势高速扭矩塌缩、接触 Stribeck 摩擦骤降、机架共振混叠）与两大头号工程事故（跨框架关节排列置换错位、历史环形观测栈时间颠倒）；掌握主从同构臂（ALOHA / SO-101 Leader-Follower）与异构人形 VR/动捕全身运动重定向（胸腔局部系缩放 + 脚底防滑零空间投影 + 关节限位与自碰撞屏障优化）的几何机理；亲手构建并运行工业级确定性真机安全有限状态机（`PASSIVE -> DAMPING -> STAND_UP` 五次多项式平滑起立 `-> POLICY_ACTIVE -> EMERGENCY_DAMP`）与首次龙门架吊装准入规范。

> **前置建议**：建议先完成 [03 · 旋量正运动学（PoE）、雅可比矩阵与逆运动学求解（DLS-IK）](./03-PoE-Kinematics-and-Inverse-Kinematics.md)、[04 · 刚体多体动力学、转子反射惯量与 URDF / Xacro / MJCF 建模](./04-Rigid-Body-Dynamics-and-URDF-MJCF.md)、[09 · ROS 2 DDS 通信中间件、ros2_control 与 C++20 硬实时控制架构](./09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 与 [12 · 足式与人形强化学习运控：非对称 PPO、步态时钟、RMA 与 AMP](./12-RL-Locomotion-PPO-RMA-and-AMP.md)。

---

## 1. 跨越虚实深渊：Sim-to-Real 四大物理鸿沟与两大头号工程事故

### 1.1 身体实验与心智隐喻：从静音数码琴坐上延滞重锤古董三角钢琴

想象一位琴童在零延迟、触键轻盈均匀的静音数码电子琴上苦练了一千小时肖邦练习曲，却在音乐会当晚第一次坐到一台琴槌沉重、踏板回弹滞后 $30\,\text{ms}$ 的古董三角钢琴前——更致命的是，调音师还阴差阳错把中央 `C` 和升 `F` 的琴弦接反了！手指落下的第一秒，流淌出来的绝不是乐章，而是刺耳的错音与彻底崩乱的节奏。

许多在 Isaac Lab 或 MuJoCo 里健步如飞的策略，一旦导出权重放上实体四足或人形机器人，往往通电第一秒就“原地暴力劈叉”、“高频尖叫啸叫”甚至打碎行星减速器齿圈。要驯服真机，必须将“炸机”病因严格拆解为两层：**底层机电连续系统的“四大物理鸿沟”**，以及**上层代码接口的“两大头号工程事故”**。

### 1.2 Sim-to-Real 四大底层机电物理鸿沟

理想刚体求解器默认积分无延迟光滑常微分方程，而真实准直驱（Quasi-Direct-Drive, QDD）关节模组受制于四条残酷的物理铁律：

```text
  [IMU/编码器采样] ─(2ms CAN/DDS)─► [环形栈拼接] ─(3ms ONNX推理)─► [1kHz PD算电流] ─(10~20ms 磁场建立与齿隙)─► [连杆加速]
  |<──────────────────────────────── 真实机电闭环总相位滞后 T_delay ≈ 15 ~ 35 ms ────────────────────────────────>|
```

1. **通信、推理与电流环闭环延迟（Latency & Phase Lag）**：在 $50\,\text{Hz}$（周期 $20\,\text{ms}$）策略环中，从总线采样、无锁队列传递（见 [09 · ROS 2 DDS 与 C++20 硬实时控制架构](./09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md)）、神经网络前向推理到 FOC 电流环爬升，往往累积 $15 \sim 35\,\text{ms}$ 纯滞后。若训练期未注入 $1 \sim 2$ 步动作队列延迟随机化，滞后相位会把起镇定作用的阻尼负反馈翻转为正反馈，激发 $20 \sim 40\,\text{Hz}$ 自激震荡。
2. **转子反射惯量 `armature` 漏配、齿轮回差与反电动势（Back-EMF）扭矩塌缩**：
   - **转子反射惯量失配**：回顾 [04 · 刚体多体动力学与转子反射惯量](./04-Rigid-Body-Dynamics-and-URDF-MJCF.md)，电机转子经减速比 $N$（QDD 常用 $6:1 \sim 10:1$，协作臂谐波可达 $100:1$）耦合至关节轴时，等效附加惯量为 $I_{\text{armature}} = N^2 I_{\text{rotor}}$。对于轻量化机器狗小腿（连杆自身惯量仅约 $5\times 10^{-3}\,\text{kg}\cdot\text{m}^2$），一颗 $I_{\text{rotor}} = 6\times 10^{-5}\,\text{kg}\cdot\text{m}^2$、减速比 $N=9$ 的转子产生的反射惯量高达 $4.86\times 10^{-3}\,\text{kg}\cdot\text{m}^2$——**几乎与整根金属连杆平起平坐！** URDF 转 MJCF/USD 时一旦漏填 `armature`，仿真关节表观角加速度会比真机虚高近 $2$ 倍，真机套用同组 $(K_p, K_d)$ 立刻失稳。
   - **齿隙死区与高速反电动势衰减**：真实减速器过零存在 $\pm 0.015\,\text{rad}$ 啮合间隙（Backlash），且高速摆腿时绕组切割磁感线产生反电动势 $K_e \dot{q}$，受限于电池母线电压 $V_{\text{bus}} \ge I R + K_e |\dot{q}|$，可用峰值力矩随转速升高呈线性塌缩（而非初级仿真假设的全速恒定盒式限幅 $\pm\tau_{\text{stall}}$）：

$$|\tau_{\max}(\dot{q})| = \tau_{\text{stall}} \cdot \operatorname{clip}\!\left(1 - \frac{|\dot{q}|}{\dot{q}_{\text{no\_load}}},\ 0,\ 1\right)$$

3. **接触粘弹迟滞与 Stribeck 负阻尼摩擦**：真实橡胶足垫与积灰瓷砖在微滑瞬间会发生静摩擦向动摩擦骤降的 Stribeck 效应，比均匀库仑摩擦锥更易诱发支撑腿突发溜滑。
4. **机架冲击共振混叠与温漂**：脚掌砸地瞬间，铝合金骨架的高频机械震动会直接混叠进机身 IMU 角速度 $\omega_{\text{imu}}$，且电机绕组温升后扭矩常数 $K_t$ 衰减高达 $10\% \sim 15\%$。

| 物理鸿沟维度 | 朴素仿真默认假设 | 真机机电物理真相 | 工业级训练与部署对策 |
| :--- | :--- | :--- | :--- |
| **闭环控制延迟** | 采样到施力 $0\,\text{ms}$ 瞬时生效 | 总线 + 推理 + 电流环滞后 $15 \sim 35\,\text{ms}$ | 训练随机注入 $1 \sim 2$ 步动作延迟队列；机载用 C++20 + ONNX Runtime 压低抖动 |
| **转子惯量与外特性** | 忽略 `armature`，全转速恒定 $\pm\tau_{\text{stall}}$ | $N^2 I_{\text{rotor}}$ 倍增对角惯量 + 高速反电动势塌缩 | 严格标定写入 MJCF/USD `armature`；内置扭矩—转速梯形裁剪或训练 **Actuator Net** |
| **足地接触力学** | 刚性平面与各向同性常数摩擦 $\mu$ | 粘弹形变 + Stribeck 静动摩擦骤降 | 宽域随机化 $\mu \in [0.2, 1.4]$ 与恢复系数，靠本体历史窗口在线自适应 |
| **传感噪声与温漂** | 独立零均值高斯白噪声 | 冲击机架共振混叠、零偏慢漂与退磁 | 训练叠加帧间零偏随机游走（Bias Random Walk）+ 硬件 IMU 二阶巴特沃斯低通滤波 |

### 1.3 头号工程事故：跨框架关节数组排列顺序（Joint Permutation）错位

**高达 90% 的 Sim-to-Real 首航“一秒暴力劈叉”事故，并非因为上述物理鸿沟，而是因为关节下标数组错位！**

- **事故根源**：MuJoCo 默认按 XML 运动学树**深度优先（DFS）**排列关节（如按腿依次排 `FL_hip, FL_thigh, FL_calf, FR_hip...`）；Isaac Lab 解析 USD 常按层级**广度优先或字母序（BFS / Alphabetical）**排列（把全部 4 个髋关节排在最前：`FL_hip, FR_hip, RL_hip, RR_hip...`）；而硬件厂家的底层 SDK（如 Unitree SDK2 CAN 总线）可能按 `FR=0..2, FL=3..5` 编号！若不加转换直接把策略输出 `action[0..11]` 拷进硬件指令结构体，相当于把右前髋的目标角当成左前大腿往下砸！
- **双向查表置换铁律**：部署器初始化时严禁手写魔法数字切片，必须以**关节字符串名称集合**为唯一契约，自动构建正向索引表 `sim_to_real`（从硬件数组抽取策略顺序：$q_{\text{sim}} = q_{\text{real}}[\text{sim\_to\_real}]$）与逆向索引表 `real_to_sim`（将策略指令散射回硬件总线顺序：$q_{\text{des,real}} = q_{\text{des,sim}}[\text{real\_to\_sim}]$）。

> **致命单元测试陷阱（2 关节对调自逆假阳性 $P = P^{-1}$）**：写单元测试校验双向映射时，切忌只拿两个关节 `("FL_hip", "FR_hip")` 对调测试！因为二元对换矩阵满足自逆性 $P = P^{-1}$，即便你把 `sim_to_real` 和 `real_to_sim` 彻底写反了，断言依然会“全绿通过”；一旦上 12 轴真机遇到非自逆轮换排列（$P \ne P^{-1}$）当场炸机！测试必须采用至少 3 轴以上的非对称轮换排列。

### 1.4 二号工程事故：四元数序与历史观测环形栈时间方向颠倒

策略输入张量的每一维缩放系数、坐标系约定与滑动窗口顺序必须与训练环境字节级对齐：

1. **四元数排列约定（`wxyz` vs `xyzw`）**：MuJoCo 与 Unitree SDK 常用标量在前的 `[w, x, y, z]`，而 ROS 2 `geometry_msgs`、Eigen 构造器参数与 Isaac 部分接口常用 `[x, y, z, w]`。两者混用计算机身局部重力投影 $g_{\text{body}} = R_{wb}^\top [0, 0, -1]^\top$，平放桌面时就会算出“机身上下倒置 $180^\circ$”的荒谬信号！
2. **历史环形栈（Circular History Buffer）新旧帧颠倒**：假设训练时用 `deque(maxlen=H)` 右端 `append` 最新帧，拼接顺序为 **`[最旧帧 t-H+1, ..., 最新帧 t]`**；若部署工程师误用 `appendleft` 把最新帧塞在最前面 **`[最新帧 t, ..., 最旧帧 t-H+1]`**：
   - **静态伪装性**：机器人悬空静止站立时，过去 $H$ 帧关节角完全相等，正排与倒排拼出的向量一模一样，静态悬空点动测试 $100\%$ 正常！
   - **动态灾难性**：一旦落地迈出第一步，网络内部学到的有限差分速度核 $(q_t - q_{t-2}) / 2\Delta t$ 会因为首尾颠倒而**把所有隐式速度与加速度彻底反号**，机器人在 `0.1 秒` 内向反方向全力猛蹬后空翻砸地！

---

## 2. 全身遥操作与运动重定向：同构主从臂 vs 异构 VR/动捕全身映射

无论是为第 `14`、`15` 章模仿学习与 VLA 基座采集高保真人类示范，还是让人形机器人进入核电/排爆现场执行远程作业，**全身遥操作（Whole-Body Teleoperation）**都是具身智能的物理数据母体。按主从拓扑结构可分为两大范式：

| 对比维度 | 主从同构臂（Leader-Follower） | 异构全身运动重定向（VR / MoCap Retargeting） |
| :--- | :--- | :--- |
| **代表硬件体系** | 斯坦福 ALOHA、GELLO、开源桌面 **SO-101**（约 \$229–\$500） | Apple Vision Pro / Quest 3 / 光学动捕驱动 Unitree G1 / H1 人形 |
| **空间映射机制** | 关节空间 $1:1$ 仿射直通 $q_F^{\text{cmd}} = S q_L + b$（零逆运动学开销） | 胸腔局部任务空间关键点缩放 + 带防滑/限位/防撞约束的实时阻尼 IK |
| **奇异点与自碰撞** | 物理主臂机械连杆天然限位，无数学奇异跳变风险 | 人体球窝关节与机臂自由度异构，须靠 DLS 阻尼伪逆与距离屏障硬拦截 |
| **核心工程红线** | 相机曝光帧与主从总线采样单调时钟同步误差 $|\Delta t| < 10\,\text{ms}$ | 严禁直接发送房间全局坐标；必须锁死支撑脚底零空间防蹬穿打滑 |

### 2.1 主从同构臂（ALOHA / SO-101 Leader-Follower）

同构双臂就像等比例刚性提线木偶：主臂（Leader）与从臂（Follower）拥有完全一致的连杆几何与关节轴序。操作员手握去力矩或低齿比轻量化 Leader 臂运动，系统以 $50 \sim 100\,\text{Hz}$ 读取主臂关节角经极性校准直接下发从臂，彻底规避了腕部奇异点与多解跳变。

在录制训练数据时，必须使用操作系统硬件单调时钟 `time.monotonic_ns()` 独立线程打戳，将多路相机图像与关节总线读数按最近邻对齐且断言 **`|t_img - t_joint| < 10 ms`**——若直接顺序调用带内部积压缓冲的 `cv2.VideoCapture.read()`，会把 $150\,\text{ms}$ 前的过时画面与当前已闭合的夹爪打包进同一步，教出“未碰杯先空抓”的因果幻觉策略！

### 2.2 异构人形 VR/动捕全身运动重定向（Constrained Kinematic Retargeting）

当受控体换成 $23 \sim 43$ 自由度双足人形机器人时，人类骨骼臂展与机器人不等长，且机器人胸前常装有凸出的激光雷达保护罩。将 VR 头显捕捉到的人手 6D 运动安全映射至人形全身，需紧密衔接 [03 · 旋量正运动学、雅可比与 DLS-IK](./03-PoE-Kinematics-and-Inverse-Kinematics.md) 的**受约束层级逆运动学**：

1. **胸腔局部参考系归算与任务空间关键点缩放**：先将人手腕相对于操作员胸骨坐标系（Torso-Local Frame）的相对位姿速度提取出来（确保操作员在房间转身时机器人不会乱甩手臂），再乘上无量纲臂展比例因子 $\eta = L_{\text{robot\_arm}} / L_{\text{human\_arm}}$（典型 $\eta \approx 0.80 \sim 0.88$），使人手完全伸直时恰好触达机器人工作空间外包络。
2. **脚底防滑零空间投影 + 关节限位排斥 + 自碰撞控制障碍函数（CBF）**：设支撑脚底雅可比为 $J_{\text{foot}}(q)$，手腕雅可比为 $J_{\text{hand}}(q)$。为保证全身弯腰够物时支撑脚掌绝不在地面打滑（$J_{\text{foot}}\Delta q = 0$），我们构造脚底阻尼零空间投影矩阵 $N_{\text{foot}} = I - J_{\text{foot}}^{\dagger} J_{\text{foot}}$，在零空间内融合主任务（追踪人手缩放速度 $\eta v_{\text{hand}}^{\text{VR}}$）与次级任务（关节偏离中点 $q_{\text{mid}}$ 的软限位排斥梯度 $\Delta q_{\text{lim}}$），最后施加手肘对胸口外壳最小安全间距 $d_{\text{safe}}$ 的线性化屏障修正：

$$\Delta q = N_{\text{foot}}\Big(\Delta q_{\text{lim}} + (J_{\text{hand}} N_{\text{foot}})^{\dagger}\big(\eta v_{\text{hand}}^{\text{VR}} - J_{\text{hand}} N_{\text{foot}}\Delta q_{\text{lim}}\big)\Big), \quad \text{s.t. } d_{\text{chest}}(q) + \nabla_q d_{\text{chest}}^\top \Delta q \ge d_{\text{safe}}$$

---

## 3. 真机部署护栏：确定性安全状态机（Safety FSM）与龙门架首航规范

### 3.1 五态确定性安全有限状态机（Safety FSM）

**工程铁律：永远禁止上电瞬间直接激活神经网络策略！** 机器人刚通电时往往蜷缩趴地或悬挂在半空，关节角远离训练分布中心 $q_0$，一旦直接切入策略，巨额初始偏差 $(q - q_0)$ 会触发神经网络输出饱和力矩，把几十公斤机体像捕鼠夹一样猛烈弹飞！工业级部署控制器必须将一切电机指令封锁在如下五态确定性状态机内：

```text
  [PASSIVE (Kp=0, Kd=0)] ──(使能电机)──► [DAMPING (Kp=0, Kd=3.0 阻尼缓冲)]
                                                   │ (按下起立组合键 L1+A)
                                                   ▼
  [EMERGENCY_DAMP (锁死纯阻尼)] ◄─(故障!)─ [STAND_UP (1.5s 五次多项式平滑起立)]
          ▲                                        │ (全关节到位误差 < 0.12 rad 门禁通过)
          └────(倾角>45° / 心跳超时>80ms / 急停键)───┴─► [POLICY_ACTIVE (50Hz 推理 + EMA/限幅)]
```

| 状态名称 | 底层刚度/阻尼指令 | 核心职责与零延迟跳变看门狗（Tripwires） |
| :--- | :--- | :--- |
| **`PASSIVE`** | $K_p = 0,\ K_d = 0,\ \tau_{\text{ff}} = 0$ | 上电初始纯自由态，允许工程师手动摆弄各关节核对编码器极性 |
| **`DAMPING`** | $K_p = 0,\ K_d = 3.0\,\text{N}\cdot\text{m}\cdot\text{s/rad}$ | 利用反电动势粘滞阻尼柔顺托住躯干，作为进入起立前的安全预备港 |
| **`STAND_UP`** | 五次样条平滑插值 $q_{\text{des}}(t)$，$K_p$ 线性爬坡 | 在 $T = 1.5 \sim 2.0\,\text{s}$ 内无冲击站至默认站姿 $q_0$；**未进 `< 0.12 rad` 误差窗严禁激活策略** |
| **`POLICY_ACTIVE`** | $50\,\text{Hz}$ 策略输出经 EMA + 单步增量钳位下发 | 实时监测机身重力投影倾角（$> 45^\circ$）、NaN 异常与推理心跳（超时 $> 80\,\text{ms}$） |
| **`EMERGENCY_DAMP`** | 瞬切 $K_p = 0,\ K_d = 3.0$（**绝不可设 $K_d=0$**） | 任何保护红线触发后 $1\,\text{ms}$ 内锁入本态，靠纯阻尼缓慢缓冲着陆，防自由落体砸裂机身；需人工复位方可解除 |

### 3.2 五次多项式最小加加速度（Quintic Minimum-Jerk）平滑起立轨迹

在 `STAND_UP` 阶段，设归一化时间进度 $u = \operatorname{clip}\!\big((t - t_0)/T, 0, 1\big)$。若使用朴素线性插值 $s(u) = u$，启动瞬间 $u = 0^+$ 与到位瞬间 $u = 1^-$ 会产生角速度阶跃跳变，诱发齿轮刚性撞击；即便用余弦插值，起止角加速度仍非零。工业标准采用经典轨迹规划（衔接第 `06` 章）中的**五次多项式最小加加速度样条（Quintic Spline）**：

$$s(u) = 10 u^3 - 15 u^4 + 6 u^5, \qquad q_{\text{des}}(t) = \big(1 - s(u)\big) q_{\text{init}} + s(u) q_{0,\text{real}}$$

对归一化时间求一阶与二阶导数可得 $\dot{s}(u) = 30u^2 - 60u^3 + 30u^4$，$\ddot{s}(u) = 60u - 180u^2 + 120u^3$。容易验证在起点 $u=0$ 与终点 $u=1$ 处同时满足：

$$s(0)=0,\ s(1)=1,\qquad \dot{s}(0)=\dot{s}(1)=0,\qquad \ddot{s}(0)=\ddot{s}(1)=0$$

这意味着机器人在离地起身的最初一毫秒与站直锁定的最后一毫秒，**期望位置、期望角速度与期望角加速度三者全部光滑连续且导数双双归零**，连杆受力如太极推手般柔顺无声！

### 3.3 跨引擎 Sim-to-Sim 门禁与首次龙门架吊装（Gantry Test）五步法

在将 `policy.onnx` 烧入真机之前，必须先通过两道铁门：

1. **跨物理引擎 Sim-to-Sim 门禁**：将在 **Isaac Lab（GPU PhysX）** 中训出的 ONNX 模型加载进完全独立编写的 **CPU MuJoCo** C++/Python 验证脚本中（精确填入 `armature` 并人为串联 $1 \sim 2$ 步动作延迟队列），若在异构求解器里走不过 $30\,\text{s}$，严禁触碰真机！
2. **龙门架悬空五步吊装测试（Gantry Test）**：用保护扁带将真机吊在龙门架上令足底离地 $5\,\text{cm}$：
   - **① `PASSIVE` 极性手掰核验**：手掰每个关节朝正方向转动，确认打印出的 `q_sim` 与仿真模型转向 $100\%$ 同号，静态平端机身时 `proj_grav_b ≈ [0, 0, -1]`；
   - **② 五次样条悬空起立**：切入 `STAND_UP`，确认全关节柔顺收敛至微屈膝默认站姿（绝无膝关节反向折弯！）；
   - **③ 悬空策略点动与推手测试**：激活 `POLICY_ACTIVE`，轻推足端感受阻抗刚度，给微小前进指令观察对角摆腿节律是否干净且无电流啸叫；
   - **④ 故障熔断演练**：故意将悬空机身侧倾超过 $45^\circ$ 或强杀推理进程，验证机器人在 $80\,\text{ms}$ 内瞬切 `EMERGENCY_DAMP` 柔顺下垂；
   - **⑤ 缓放橡胶垫首航**：松开吊带保护余量，落脚防滑橡胶垫完成首次真机闭环行走。

---

## 4. 纯 Python/NumPy 在线实验：全身重定向、非对称置换与五态安全部署器

下面这段**零外部重型依赖（仅用标准库与 `numpy`，点击 `▶ 在线运行` 秒出结果）**的完整部署微核，一次性闭环验证了：① 异构全身运动重定向（脚底零滑移零空间 + 关节软限位排斥 + 胸口自碰撞屏障）；② 非自逆 4 关节轮换双向置换；③ 含五次多项式最小 Jerk 起立、环形历史观测栈、EMA/速率双限幅与倾覆瞬时切断的 `SafePolicyDeployer`；④ 历史栈时间颠倒引发的动态速度反号与 `armature` 漏配误差精算！

```python
from collections import deque
from collections.abc import Callable
from dataclasses import dataclass
from enum import Enum, auto
import numpy as np


def solve_whole_body_retargeting_step(
    q: np.ndarray,             # (4,) 简化全身构型: [踝, 膝, 髋, 肩]
    q_min: np.ndarray,         # (4,) 关节下限位 (rad)
    q_max: np.ndarray,         # (4,) 关节上限位 (rad)
    j_foot: np.ndarray,        # (2, 4) 支撑脚底雅可比: 严守零滑移约束
    j_hand: np.ndarray,        # (2, 4) 末端手腕雅可比: 追踪缩放后的人手速度
    v_hand_vr: np.ndarray,     # (2,)   VR 头显胸腔局部系下的人手速度 (m/s)
    d_chest: float,            # 当前小臂距胸口激光雷达罩有向距离 (m)
    grad_d_chest: np.ndarray,  # (4,)   有向距离对关节角的梯度
    arm_scale: float = 0.85,
    damping: float = 1e-2,
) -> np.ndarray:
    """异构全身运动重定向：脚底防滑零空间投影 + 臂长缩放阻尼 IK + 关节软限位排斥 + 自碰撞屏障。"""
    n = q.shape[0]
    jf_pinv = j_foot.T @ np.linalg.inv(j_foot @ j_foot.T + (damping ** 2) * np.eye(j_foot.shape[0]))
    null_foot = np.eye(n) - jf_pinv @ j_foot

    # 次级任务：将逼近限位的关节平滑推向安全中点 q_mid
    q_mid = 0.5 * (q_min + q_max)
    dq_limit_avoid = -0.15 * (q - q_mid) / ((q_max - q_min) ** 2 + 1e-6)

    jh_proj = j_hand @ null_foot
    jh_pinv = jh_proj.T @ np.linalg.inv(jh_proj @ jh_proj.T + (damping ** 2) * np.eye(j_hand.shape[0]))
    v_residual = arm_scale * v_hand_vr - jh_proj @ dq_limit_avoid
    dq_cmd = null_foot @ (dq_limit_avoid + jh_pinv @ v_residual)

    # 控制障碍函数 (CBF) 自碰撞硬拦截：确保下一步胸口安全间距 >= 0.12 m
    d_safe = 0.12
    d_pred = d_chest + float(grad_d_chest @ dq_cmd)
    if d_pred < d_safe:
        g_proj = null_foot @ grad_d_chest
        dq_cmd = dq_cmd + ((d_safe - d_pred) / (float(g_proj @ g_proj) + 1e-6)) * g_proj
    return dq_cmd


class SafetyState(Enum):
    PASSIVE = auto()         # 纯掉电零刚度零阻尼待命态 (Kp=0, Kd=0)
    DAMPING = auto()         # 受控粘滞阻尼缓冲态 (Kp=0, Kd=3.0)
    STAND_UP = auto()        # 五次多项式最小加加速度平滑起立态
    POLICY_ACTIVE = auto()   # 50Hz RL 策略推理 + EMA/速率限幅激活态
    EMERGENCY_DAMP = auto()  # 倾覆/超时/超温锁死紧急阻尼态


@dataclass
class DeployConfig:
    sim_joint_names: tuple[str, ...]
    real_joint_names: tuple[str, ...]
    default_dof_pos_sim: np.ndarray
    history_len: int = 3
    action_scale: float = 0.25
    ema_alpha: float = 0.7
    max_step_delta: float = 0.15
    max_tilt_rad: float = 0.78      # ~45 deg 倾覆切断红线
    stand_up_duration_s: float = 1.5
    kp_policy: float = 25.0
    kd_policy: float = 0.5
    kd_damp: float = 3.0


def quintic_min_jerk(tau: float) -> tuple[float, float, float]:
    """五次多项式最小加加速度样条 s(tau) 及其对归一化时间的一阶、二阶导数。"""
    u = float(np.clip(tau, 0.0, 1.0))
    s = 10.0 * (u ** 3) - 15.0 * (u ** 4) + 6.0 * (u ** 5)
    ds = 30.0 * (u ** 2) - 60.0 * (u ** 3) + 30.0 * (u ** 4)
    dds = 60.0 * u - 180.0 * (u ** 2) + 120.0 * (u ** 3)
    return s, ds, dds


class SafePolicyDeployer:
    """工业级 Sim-to-Real 安全状态机：含双向关节置换、环形历史栈、五次样条起立与倾覆切断。"""

    def __init__(self, cfg: DeployConfig, policy_fn: Callable[[np.ndarray], np.ndarray]):
        self.cfg = cfg
        self.policy_fn = policy_fn
        self.state = SafetyState.PASSIVE

        if set(cfg.sim_joint_names) != set(cfg.real_joint_names):
            raise ValueError("仿真与真机关节名称集合不匹配，拒绝上电初始化！")
        real_idx = {n: i for i, n in enumerate(cfg.real_joint_names)}
        sim_idx = {n: i for i, n in enumerate(cfg.sim_joint_names)}
        self.sim_to_real = np.array([real_idx[n] for n in cfg.sim_joint_names], dtype=np.int64)
        self.real_to_sim = np.array([sim_idx[n] for n in cfg.real_joint_names], dtype=np.int64)

        n = len(cfg.sim_joint_names)
        self.default_dof_pos_real = cfg.default_dof_pos_sim[self.real_to_sim].astype(np.float32)
        self.q_stand_init_real = np.zeros(n, dtype=np.float32)
        self.stand_start_s = 0.0
        self.last_heartbeat_s = 0.0
        self.last_action_sim = np.zeros(n, dtype=np.float32)
        self.filtered_action_sim = np.zeros(n, dtype=np.float32)
        self.obs_history: deque[np.ndarray] = deque(maxlen=cfg.history_len)

    def enter_damping(self, now_s: float) -> None:
        if self.state == SafetyState.PASSIVE:
            self.last_heartbeat_s = now_s
            self.state = SafetyState.DAMPING

    def command_stand_up(self, q_curr_real: np.ndarray, now_s: float) -> None:
        if self.state == SafetyState.DAMPING:
            self.q_stand_init_real = q_curr_real.astype(np.float32).copy()
            self.stand_start_s = now_s
            self.last_heartbeat_s = now_s
            self.state = SafetyState.STAND_UP

    def command_activate_policy(self, q_curr_real: np.ndarray) -> bool:
        """门禁核验：全关节与默认站姿误差均 < 0.12 rad 时方准许移交 RL 策略控制权！"""
        if self.state == SafetyState.STAND_UP:
            if float(np.max(np.abs(q_curr_real - self.default_dof_pos_real))) < 0.12:
                self.last_action_sim.fill(0.0)
                self.filtered_action_sim.fill(0.0)
                self.obs_history.clear()
                self.state = SafetyState.POLICY_ACTIVE
                return True
        return False

    def _check_tripwires(self, proj_grav_b: np.ndarray, now_s: float, timeout_s: float = 0.08) -> bool:
        if not np.all(np.isfinite(proj_grav_b)) or proj_grav_b[2] > -np.cos(self.cfg.max_tilt_rad):
            self.state = SafetyState.EMERGENCY_DAMP
            return False
        if self.state in (SafetyState.STAND_UP, SafetyState.POLICY_ACTIVE):
            if (now_s - self.last_heartbeat_s) > timeout_s:
                self.state = SafetyState.EMERGENCY_DAMP
                return False
        return True

    def step(
        self,
        q_real: np.ndarray,
        dq_real: np.ndarray,
        ang_vel_b: np.ndarray,
        proj_grav_b: np.ndarray,
        cmd_vel: np.ndarray,
        now_s: float,
    ) -> tuple[np.ndarray, float, float]:
        if self.state == SafetyState.PASSIVE:
            return q_real.copy(), 0.0, 0.0
        if not self._check_tripwires(proj_grav_b, now_s):
            return q_real.copy(), 0.0, self.cfg.kd_damp
        self.last_heartbeat_s = now_s

        if self.state in (SafetyState.DAMPING, SafetyState.EMERGENCY_DAMP):
            return q_real.copy(), 0.0, self.cfg.kd_damp

        if self.state == SafetyState.STAND_UP:
            tau = (now_s - self.stand_start_s) / self.cfg.stand_up_duration_s
            s, _, _ = quintic_min_jerk(tau)
            q_des_real = (1.0 - s) * self.q_stand_init_real + s * self.default_dof_pos_real
            kp_ramp = 5.0 + (self.cfg.kp_policy - 5.0) * float(np.clip(tau, 0.0, 1.0))
            return q_des_real.astype(np.float32), kp_ramp, 1.5

        # 1. 硬件总线顺序 -> 策略关节顺序 (sim_to_real 索引重排)
        q_sim = q_real[self.sim_to_real]
        dq_sim = dq_real[self.sim_to_real]
        frame_obs = np.concatenate([
            ang_vel_b, proj_grav_b, cmd_vel,
            q_sim - self.cfg.default_dof_pos_sim, dq_sim, self.last_action_sim,
        ]).astype(np.float32)
        frame_obs = np.clip(frame_obs, -100.0, 100.0)

        # 2. 右端压入最新帧，维持严格 [最旧帧 ... 最新帧] 时序对齐
        while len(self.obs_history) < self.cfg.history_len:
            self.obs_history.append(frame_obs.copy())
        self.obs_history.append(frame_obs)
        stacked_obs = np.concatenate(list(self.obs_history), axis=0)

        raw_act = np.clip(np.asarray(self.policy_fn(stacked_obs), dtype=np.float32), -10.0, 10.0)
        self.last_action_sim = raw_act.copy()

        # 3. EMA 低通滤波 + 单步增量钳位 + 逆置换回硬件电机总线顺序 (real_to_sim)
        smoothed = self.cfg.ema_alpha * raw_act + (1.0 - self.cfg.ema_alpha) * self.filtered_action_sim
        delta = np.clip(smoothed - self.filtered_action_sim, -self.cfg.max_step_delta, self.cfg.max_step_delta)
        self.filtered_action_sim = self.filtered_action_sim + delta
        q_des_sim = self.cfg.default_dof_pos_sim + self.cfg.action_scale * self.filtered_action_sim
        return q_des_sim[self.real_to_sim].astype(np.float32), self.cfg.kp_policy, self.cfg.kd_policy


if __name__ == "__main__":
    # 1. 验证五次多项式最小 Jerk 起立曲线在起止点速度与加速度严格双归零
    s0, ds0, dds0 = quintic_min_jerk(0.0)
    s1, ds1, dds1 = quintic_min_jerk(1.0)
    assert (s0, ds0, dds0) == (0.0, 0.0, 0.0) and (s1, ds1, dds1) == (1.0, 0.0, 0.0)

    # 2. 验证异构全身重定向：支撑脚底零滑移 + 胸口自碰撞屏障硬拦截
    jf = np.array([[1.0, 0.5, 0.2, 0.0], [0.0, 0.8, 0.4, 0.0]])
    jh = np.array([[0.2, 0.3, 0.6, 0.9], [0.1, 0.2, 0.5, 0.7]])
    dq_ret = solve_whole_body_retargeting_step(
        np.array([0.1, -0.4, 0.3, 0.5]), np.full(4, -1.5), np.full(4, 1.5),
        jf, jh, v_hand_vr=np.array([-0.4, 0.2]),
        d_chest=0.09, grad_d_chest=np.array([0.0, 0.0, 0.2, 1.0]), damping=1e-4,
    )
    assert float(np.linalg.norm(jf @ dq_ret)) < 1e-3
    assert 0.09 + float(np.array([0.0, 0.0, 0.2, 1.0]) @ dq_ret) >= 0.119

    # 3. 验证非自逆 4 关节轮换排列 (P != P^-1) 与完整五态 Safety FSM 生命周期
    cfg = DeployConfig(
        sim_joint_names=("FL_hip", "FL_calf", "FR_hip", "FR_calf"),
        real_joint_names=("FR_calf", "FL_hip", "FR_hip", "FL_calf"),
        default_dof_pos_sim=np.array([0.10, -0.80, -0.10, -0.85], dtype=np.float32),
    )
    deployer = SafePolicyDeployer(cfg, policy_fn=lambda _o: np.array([0.4, 0.0, -0.4, 0.0], dtype=np.float32))
    assert not np.array_equal(deployer.sim_to_real, deployer.real_to_sim)
    assert np.array_equal(deployer.sim_to_real[deployer.real_to_sim], np.arange(4))

    q_crouch = np.array([-1.2, 0.0, 0.0, -1.2], dtype=np.float32)
    grav_ok = np.array([0.0, 0.0, -1.0], dtype=np.float32)
    deployer.enter_damping(now_s=0.0)
    deployer.command_stand_up(q_crouch, now_s=0.0)
    assert not deployer.command_activate_policy(q_crouch)

    for step_i in range(1, 76):
        q_stand, kp_s, _ = deployer.step(q_crouch, np.zeros(4), np.zeros(3), grav_ok, np.zeros(3), step_i * 0.02)
    assert np.allclose(q_stand, np.array([-0.85, 0.10, -0.10, -0.80]), atol=1e-5) and kp_s == 25.0
    assert deployer.command_activate_policy(q_stand)

    q_act, _, _ = deployer.step(q_stand, np.zeros(4), np.zeros(3), grav_ok, np.zeros(3), now_s=1.52)
    assert np.isclose(q_act[1], 0.10 + 0.25 * 0.15) and np.isclose(q_act[2], -0.10 - 0.25 * 0.15)

    # 模拟机身侧翻 60 deg (g_z = -0.5 > -cos(45deg)) -> 零延迟锁入 EMERGENCY_DAMP
    _, kp_e, kd_e = deployer.step(q_act, np.zeros(4), np.zeros(3), np.array([0.866, 0.0, -0.5], dtype=np.float32), np.zeros(3), 1.54)
    assert deployer.state == SafetyState.EMERGENCY_DAMP and kp_e == 0.0 and kd_e == 3.0

    # 4. 验证历史环形栈时间颠倒与转子反射惯量 armature 漏配误差
    w_diff = np.array([-1.0, 0.0, +1.0]) / (2.0 * 0.02)
    h_ok, h_bad = deque([0.3, 0.3, 0.3], maxlen=3), deque([0.3, 0.3, 0.3], maxlen=3)
    for q_n in (0.35, 0.40):
        h_ok.append(q_n)
        h_bad.appendleft(q_n)
    v_ok, v_bad = float(np.asarray(h_ok) @ w_diff), float(np.asarray(h_bad) @ w_diff)
    assert np.isclose(v_ok, +2.5) and np.isclose(v_bad, -2.5)

    # 电机转子惯量 I_rotor=6e-5 kg*m^2, 减速比 N=9 -> armature = 4.86e-3, 堪比小腿连杆惯量 I_link=5.0e-3!
    i_link, armature = 5.0e-3, 6e-5 * (9.0 ** 2)
    acc_ratio_err = (i_link + armature) / i_link
    print(f"[Retarget] Foot slip norm={np.linalg.norm(jf @ dq_ret):.2e} | Safe chest dist={0.09 + float(np.array([0.0, 0.0, 0.2, 1.0]) @ dq_ret):.3f} m")
    print(f"[FSM]      Quintic stand-up -> POLICY_ACTIVE -> EMERGENCY_DAMP (Kp={kp_e}, Kd={kd_e}) PASSED!")
    print(f"[Align]    History vel: ok={v_ok:+.1f} vs reversed={v_bad:+.1f} rad/s | Missing armature acc error={acc_ratio_err:.2f}x")
```

---

## 5. 工业级 PyTorch 实现：执行器网络辨识（Actuator Net）与免依赖 ONNX 导出封装

为了弥补真实准直驱电机或串行舵机的齿隙迟滞、磁饱和与反电动势非线性（见第 1.2 节），工业界常采集约 $3$ 分钟真机空载与带载正弦扫频日志，训练一个轻量级 **Actuator Net** 嵌入仿真内环替代理想 PD 公式；而在将训练完毕的策略装上机载边缘计算盒（如 Jetson Orin / Thor 或树莓派工控机）时，最佳实践是将**观测归一化系数与默认站姿偏置全部固化进 `nn.Module` 的 `register_buffer` 中一并导出 ONNX**，从根源上消灭 C++ 侧手抄均值方差填错数字的隐患：

```python
import torch
import torch.nn as nn


class LearnedActuatorNet(nn.Module):
    """输入近 3 帧关节位置误差与角速度历史，拟合真实电机含延迟、齿隙与反电动势的实际输出扭矩。"""

    def __init__(self, hist_steps: int = 3, tau_stall: float = 23.7, dq_no_load: float = 30.0):
        super().__init__()
        self.tau_stall = tau_stall
        self.dq_no_load = dq_no_load
        self.mlp = nn.Sequential(
            nn.Linear(hist_steps * 2, 32), nn.Softsign(),
            nn.Linear(32, 32), nn.Softsign(),
            nn.Linear(32, 1),
        )

    def forward(self, pos_err_hist: torch.Tensor, vel_hist: torch.Tensor) -> torch.Tensor:
        # pos_err_hist, vel_hist: (B, num_joints, hist_steps)
        feat = torch.cat([pos_err_hist, vel_hist], dim=-1)
        tau_raw = self.mlp(feat).squeeze(-1)
        # 叠加上物理反电动势扭矩—转速外特性硬包络约束，防止分布外推发散
        dq_curr = vel_hist[..., -1]
        tau_avail = self.tau_stall * torch.clamp(1.0 - torch.abs(dq_curr) / self.dq_no_load, 0.0, 1.0)
        return torch.clamp(tau_raw, -tau_avail, tau_avail)


class ExportableHardwarePolicy(nn.Module):
    """将观测归一化统计量与关节重排缓冲固化进 ONNX 图内部，实现机载 C++ 零配置防呆推理。"""

    def __init__(
        self,
        actor_backbone: nn.Module,
        obs_mean: torch.Tensor,
        obs_std: torch.Tensor,
        default_q_sim: torch.Tensor,
        sim_to_real_idx: torch.Tensor,
        real_to_sim_idx: torch.Tensor,
        action_scale: float = 0.25,
    ):
        super().__init__()
        self.actor = actor_backbone
        self.action_scale = action_scale
        self.register_buffer("obs_mean", obs_mean.float())
        self.register_buffer("obs_std", torch.clamp(obs_std.float(), min=1e-6))
        self.register_buffer("default_q_sim", default_q_sim.float())
        self.register_buffer("sim_to_real_idx", sim_to_real_idx.long())
        self.register_buffer("real_to_sim_idx", real_to_sim_idx.long())

    def forward(self, obs_sim_raw: torch.Tensor) -> torch.Tensor:
        """输入原始策略序观测 (1, obs_dim)，直接输出面向硬件总线顺序的目标关节角 q_des_real！"""
        obs_norm = torch.clamp((obs_sim_raw - self.obs_mean) / self.obs_std, -100.0, 100.0)
        act_sim = torch.clamp(self.actor(obs_norm), -10.0, 10.0)
        q_des_sim = self.default_q_sim + self.action_scale * act_sim
        return torch.index_select(q_des_sim, dim=-1, index=self.real_to_sim_idx)


if __name__ == "__main__":
    torch.manual_seed(0)
    act_net = LearnedActuatorNet(hist_steps=3, tau_stall=23.7, dq_no_load=30.0)
    tau_pred = act_net(torch.randn(8, 12, 3) * 0.2, torch.full((8, 12, 3), 27.0))
    assert tau_pred.shape == (8, 12) and torch.all(torch.abs(tau_pred) <= 23.7 * (1.0 - 27.0 / 30.0) + 1e-5)

    dummy_actor = nn.Sequential(nn.Linear(18, 32), nn.ELU(), nn.Linear(32, 4))
    wrapper = ExportableHardwarePolicy(
        dummy_actor,
        obs_mean=torch.zeros(18),
        obs_std=torch.ones(18),
        default_q_sim=torch.tensor([0.1, -0.8, -0.1, -0.85]),
        sim_to_real_idx=torch.tensor([1, 3, 2, 0]),
        real_to_sim_idx=torch.tensor([3, 0, 2, 1]),
    ).eval()
    q_hw = wrapper(torch.randn(1, 18))
    assert q_hw.shape == (1, 4)
    print("ActuatorNet Back-EMF envelope & ExportableHardwarePolicy checks PASSED!")
```

---

## 6. Sim-to-Real 与遥操作真机排错速查及常见误区

### 6.1 真机首航故障排错速查表

| 现场症状 | 头号怀疑根因 | 精准排查与修复手段 |
| :--- | :--- | :--- |
| 吊装激活策略第一秒，两条腿朝相反方向猛烈劈叉锁死 | `sim_to_real` / `real_to_sim` 关节排列索引错位，或某关节电机正方向极性与 URDF 相反 | 退回 `PASSIVE` 态逐关节手掰打印 `q_sim`，并用非对称轮换向量做单轴微偏置点动核验 |
| 悬空静态站姿一切正常，一落地迈步瞬间向后全力猛蹬仰翻 | 历史观测环形栈新旧帧压栈方向写反（误将最新帧置于队首），导致隐式差分速度完全反号 | 核查 `deque` 压栈方向，确保与训练侧 `[oldest ... newest]` 严格一致 |
| 真机站立时关节持续发出高频蜂鸣，半分钟后驱动器过温保护 | 仿真漏填转子反射惯量 `armature` 导致 $K_p/K_d$ 偏大，或机载通信延迟超出训练容忍裕度 | 补齐 MJCF/USD `armature = N^2 * I_rotor`，适度调低真机 $K_p$，训练加入 $20 \sim 40\,\text{ms}$ 延迟随机化 |
| VR 全身遥操作时，操作员一转身机器人手臂就朝胸口猛砸 | 误将 VR 头显房间全局坐标系位移直接发给机器人，且缺失胸口自碰撞距离屏障 | 归算至操作员胸腔局部坐标系并乘臂长比 $\eta$，在 IK 内环接入 CBF 最小安全距离约束 |

### 6.2 常见认知与工程误区

- **把经过 EMA 滤波后的动作存回 `last_action_sim` 喂给下一帧观测（而训练时喂的是未滤波原始输出）**：这会导致策略感知到的历史动作幅值与训练分布不一致，诱发低频摇摆漂移；`last_action` 必须与训练代码对口。
- **触发 `EMERGENCY_DAMP` 急停时将 $K_p$ 与 $K_d$ 同时清零**：纯掉电会让数十公斤金属躯体像铁块一样自由落体砸碎关节壳体与地面；急停态必须令 $K_p = 0$ 同时保留 $K_d \approx 2.0 \sim 5.0$ 的粘滞阻尼缓冲着陆。
- **为追求极度丝滑把 `ema_alpha` 调至 `0.1` 以下**：过度低通滤波会人为注入上百毫秒相位滞后，机器人在踩到障碍失衡瞬间算出的抢救动作被滤波器拖慢，直接导致慢速倾覆。

---

## 7. 前后置知识闭环与小结

### 7.1 具身连接点：打通运动控制与数据飞轮的枢纽

- **向底层运动学、动力学与硬实时架构扎根**：本章异构全身重定向直接调用了 [03 · 旋量正运动学、雅可比矩阵与逆运动学求解（DLS-IK）](./03-PoE-Kinematics-and-Inverse-Kinematics.md) 的阻尼伪逆与零空间投影算子；机电鸿沟补偿落地了 [04 · 刚体多体动力学与转子反射惯量](./04-Rigid-Body-Dynamics-and-URDF-MJCF.md) 的 `armature` 物理方程；而 $50\,\text{Hz}$ 推理与 $1\,\text{kHz}$ 安全状态机的解耦，则依托于 [09 · ROS 2 DDS 通信中间件与 C++20 硬实时控制架构](./09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 的无锁双缓冲与看门狗机制。
- **向高层视觉模仿学习、VLA 基座与开源硬件毕业课输送燃料**：本章严守 `< 10 ms` 单调时钟对齐的主从同构遥操作与 VR 全身重定向管线，正是第 `14` 章 [14 · 视觉运动模仿学习：ACT 动作分块、时间集成与 Diffusion Policy](./14-Visuomotor-Imitation-ACT-and-Diffusion.md) 与第 `15` 章 [15 · 跨本体 VLA 基座模型：OpenVLA、π₀ 流匹配动作专家与异步 RTC](./15-VLA-Foundation-Models-OpenVLA-Pi0-RTC.md) 的高质量示范数据引擎，并将在收官章 [16 · 开源硬件与端到端毕业实战：SO-101 组装标定、采数微调与真机验收](./16-Open-Hardware-SO101-Capstone.md) 中亲手落地到你的书桌上！

### 7.2 小结

1. **四大物理鸿沟与两大对齐铁律**：跨越 Sim-to-Real 既要补偿闭环延迟、转子反射惯量 $N^2 I_{\text{rotor}}$、反电动势高速扭矩塌缩与接触摩擦非线性，更要通过名称契约双向置换（防自逆假阳性测试）与环形历史栈时序核验根除低级炸机隐患。
2. **双路线遥操作几何**：桌面双臂首选零奇异的同构 Leader-Follower 直通映射（严控 `< 10 ms` 多模态时间同步）；人形全身交互采用胸腔局部系缩放配合脚底零空间防滑与 CBF 自碰撞屏障的受约束微分 IK。
3. **确定性安全状态机与五次起立样条**：一切真机实验须先通过跨引擎 Sim-to-Sim 门禁与龙门架五步测试，并全程运行在 `PASSIVE -> DAMPING -> STAND_UP`（五次多项式速度/加速度起止双归零）`-> POLICY_ACTIVE -> EMERGENCY_DAMP` 硬护栏之内。

---

## 8. 思考与练习

1. **五次多项式起立曲线优势证明**：在 `STAND_UP` 阶段（耗时 $T = 1.5\,\text{s}$，关节起止跨度 $\Delta q = 1.2\,\text{rad}$），试定量对比线性插值 $s_1(u)=u$、余弦插值 $s_2(u)=\frac{1}{2}(1-\cos\pi u)$ 与五次多项式 $s_5(u)=10u^3-15u^4+6u^5$ 在启动瞬间 $t=0^+$ 的期望角速度 $\dot{q}_{\text{des}}(0^+)$ 与期望角加速度 $\ddot{q}_{\text{des}}(0^+)$。
   - **参考答案**：由链式法则 $\dot{q}_{\text{des}} = \frac{\Delta q}{T}\dot{s}(u)$，$\ddot{q}_{\text{des}} = \frac{\Delta q}{T^2}\ddot{s}(u)$：① 线性插值在 $t=0^+$ 存在速度阶跃 $\dot{q}_{\text{des}}(0^+) = 0.8\,\text{rad/s}$（理论脉冲加速度无穷大），引发微分环 $K_d$ 剧烈扭矩尖峰；② 余弦插值速度为零 $\dot{q}_{\text{des}}(0^+)=0$，但存在初始加速度阶跃 $\ddot{q}_{\text{des}}(0^+) = \frac{\pi^2}{2}\frac{1.2}{1.5^2} \approx 2.63\,\text{rad/s}^2$；③ 五次多项式满足 $\dot{q}_{\text{des}}(0^+) = 0$ 且 $\ddot{q}_{\text{des}}(0^+) = 0$，惯性力矩从零线性渐增，完全消除减速器齿面启动冲击。
2. **自逆置换单元测试排雷**：假设某工程师只用长度为 2 的元组 `sim=("L", "R")`, `real=("R", "L")` 测试关节重排代码，他在下发动作时不小心把 `q_des_sim[self.real_to_sim]` 错写成了 `q_des_sim[self.sim_to_real]`，为什么单元测试没报错，一上 4 关节真机 `sim=("A","B","C","D")`, `real=("D","A","B","C")` 就立刻出错？
   - **参考答案**：长度为 2 的对换索引为 `[1, 0]`，其逆置换恰好等于自身 `[1, 0]`（$P = P^{-1}$），因此正反混用结果巧合一致；而在 4 关节循环移位下，`sim_to_real = [1, 2, 3, 0]`，而真正的逆置换 `real_to_sim = [3, 0, 1, 2]`，混用会把关节 `A` 的目标角错误发给硬件槽位 `1`（即关节 `B` 旁边的槽位），造成全臂错乱。
3. **转子反射惯量定量计算**：某人形机器人踝关节连杆自身绕轴转动惯量仅为 $I_{\text{link}} = 0.002\,\text{kg}\cdot\text{m}^2$，采用转子惯量 $I_{\text{rotor}} = 4\times 10^{-5}\,\text{kg}\cdot\text{m}^2$、行星减速比 $N = 12$ 的执行器驱动。若 MJCF 中误设 `armature="0"`，仿真器算出的关节瞬时角加速度是真实物理值的多少倍？
   - **参考答案**：真实反射惯量 $I_{\text{arm}} = N^2 I_{\text{rotor}} = 144 \times 4\times 10^{-5} = 0.00576\,\text{kg}\cdot\text{m}^2$，真实总有效惯量为 $I_{\text{total}} = 0.002 + 0.00576 = 0.00776\,\text{kg}\cdot\text{m}^2$。漏填 `armature` 时仿真仅按 $0.002$ 计算，角加速度虚高倍数为 $0.00776 / 0.002 = 3.88$ 倍！这会让仿真调出的高增益控制器在真机上引发剧烈超调震荡。
4. **反电动势跨沟失败诊断**：某双足策略在仿真中能轻松跳过 $35\,\text{cm}$ 沟壑（空中快速收腿角速度峰值达 $26\,\text{rad/s}$，电机标称堵转力矩 $30\,\text{N}\cdot\text{m}$、空载极速 $28\,\text{rad/s}$），但真机起跳后收腿总是慢半拍绊倒。请定量说明原因并给出训练改进方案。
   - **参考答案**：在 $26\,\text{rad/s}$ 高转速下，受母线电压与反电动势限制，真实电机最大可用力矩塌缩至 $30 \times (1 - 26/28) \approx 2.14\,\text{N}\cdot\text{m}$（不足堵转值的 $8\%$！），而常数盒式限幅仿真误以为仍有 $30\,\text{N}\cdot\text{m}$。必须在仿真执行器层显式加入扭矩—转速斜坡包络裁剪或接入辨识好的 `LearnedActuatorNet` 重新训练。
