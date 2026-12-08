# 12 · 足式与人形强化学习运控：非对称 PPO、步态时钟、RMA 与 AMP

> **学习目标**：从神经科学“本体预测误差”与脊髓牵张反射直觉出发，理解为什么现代足式与人形机器人无需显式排定接触时刻表就能在乱石暗坎上稳健“盲走”，以及为什么强化学习策略几乎从不直接输出裸电机力矩 $\tau$，而是围绕默认站姿偏置输出目标关节角增量 $q_{\text{des}} = q_0 + \sigma a_t$ 交由底层 $1\,\text{kHz}$ 关节 PD 阻抗伺服执行；彻底掌握非对称 Actor-Critic 特权架构、Teacher-Student / RMA 两阶段隐式环境编码辨识、区分摔倒与超时的双掩码 GAE、自适应 KL 步长调节器与单位圆步态时钟 $(\sin\phi, \cos\phi)$；吃透运动控制奖励塑形的物理量纲权衡与防“灯神字面作弊”边界，推导 AMP（对抗运动先验）基于 LSGAN + R1 梯度惩罚防模式坍塌的类人风格迁移方程，并亲手运行纯 NumPy 与 PyTorch 双重验证代码。

> **前置建议**：建议先修读 [05 · 机器人经典反馈控制：串级 PID、重力前馈与笛卡尔阻抗柔顺控制](./05-Classical-PID-Feedforward-and-Impedance.md)、[06 · 最优控制与轨迹生成：时间最优样条、LQR、MPC 与全身控制（WBC）](./06-Optimal-Control-Trajectory-LQR-MPC-WBC.md)、[07 · 具身状态估计与空间建图：IMU 运动学、卡尔曼滤波（EKF）与 SLAM](./07-State-Estimation-IMU-EKF-and-SLAM.md)，以及并行物理仿真底座 [10 · MuJoCo 软接触求解器、执行器包络校验与 MJX 函数式并行仿真](./10-MuJoCo-Contact-Dynamics-and-MJX.md) 与 [11 · NVIDIA Isaac Lab GPU 万级并发仿真、USD 克隆与域随机化工程](./11-Isaac-Lab-Parallel-Sim-and-Randomization.md)；策略梯度理论可对照 [11 · 深度强化学习](../ai-foundations/深度学习专题/11-深度强化学习.md) 与 [23 · 深度价值与策略梯度实践](../ai-foundations/深度学习专题/23-深度价值与策略梯度实践.md)。

---

## 1. 为什么无需接触时刻表也能在乱石堆“盲走”，且 RL 绝不输出裸力矩？

### 1.1 身体感知实验：闭眼走夜路、“本体预测误差”与 MPC 接触锁死困境

在进入公式之前，请先在脑海里做一次身体感知实验：深夜停电时，你闭上双眼走过一段铺满碎石与暗坎的走廊。你的视网膜接收不到一帧像素，脑海里也没有走廊的三维高程栅格图；然而当右脚尖意外踢中一块 $5\,\text{cm}$ 高的凸起鹅卵石、或是脚底踩上湿滑青苔向前溜出 $3\,\text{cm}$ 的瞬间，你并不会像早期刚性机器人那样直挺挺摔倒——在不到 $80\,\text{ms}$ 的时间里，你的摆动腿会自动高抬跨过障碍，支撑腿膝踝则会顺势微屈吸收冲击。

如果沿用 [06 · 最优控制与轨迹生成](./06-Optimal-Control-Trajectory-LQR-MPC-WBC.md) 中的模型预测控制（MPC）与全身控制（WBC）去应对这片乱石堆，求解器必须事先排定一张严苛的**接触时刻表（Contact Schedule）**：*第 $0.40\,\text{s}$ 右脚必须踩在高度 $z = 0.0\,\text{m}$、摩擦系数 $\mu = 0.8$ 的刚性平面上*。一旦碎石滚落使真实触地时刻提前了 $0.06\,\text{s}$，或青苔使摩擦锥坍缩为 $\mu = 0.15$，在线二次规划（QP）就会因接触假设违背物理事实而瞬间陷入不可行（Infeasible）或吐出剧烈跳变的力矩尖峰。

那么，蒙眼的人类与现代强化学习机器狗究竟靠什么“看见”脚下地形？答案藏在计算神经科学的**本体预测误差（Proprioceptive Prediction Error）**之中（与 [07 · 具身状态估计与空间建图](./07-State-Estimation-IMU-EKF-and-SLAM.md) 的显式卡尔曼滤波形成绝妙的隐式互补）：

- 当控制器在上一拍发出指令，期望右膝弯曲到 $-0.60\,\text{rad}$，但 $20\,\text{ms}$ 后编码器回报实际只动到了 $-0.42\,\text{rad}$ 且角速度 $\dot{q}$ 骤降为零——**脚尖一定踢到了硬台阶！**
- 当支撑腿向后发力蹬地，关节编码器飞快旋转，机身 IMU 的俯仰角与角速度波形却没有产生预期的前冲动态——**脚底一定踩在了冰面打滑！**

只要把近 $5 \sim 50$ 帧的**关节位置偏差、关节角速度、机身 IMU 角速度与局部重力投影、以及历史动作序列**串成一段滑动时间窗口，机器人的四肢就化作了高频物理探针——无需易碎昂贵的激光雷达，仅凭“发出的运动指令与身体实际响应之间的历史错位”，神经网络就能隐式辨识出坡度、摩擦与暗坎。这就是足式运控**盲走（Blind Locomotion）**的物理灵魂。

### 1.2 动作空间的生死抉择：为什么输出 $q_{\text{des}} = q_0 + \sigma a_t$ 而非裸力矩 $\tau$？

在设计强化学习策略 $\pi_\theta(a_t \mid o_t)$ 的输出接口时，每一位初学者都会产生同一个疑问：*既然刚体动力学方程 $M(q)\ddot{q} + C(q, \dot{q})\dot{q} + g(q) = \tau$ 的输入是电机力矩 $\tau$，为什么几乎所有成功的四足与人形 RL 框架都不让神经网络直接输出 $\tau$，而是输出围绕默认站姿 $q_0$ 的目标关节角偏置 $q_{\text{des}}$？*

请回想脊椎动物的神经解剖结构：人类大脑运动皮层从来不会以 $1000\,\text{Hz}$ 的频率直接向每一束肌纤维下发微秒级电流脉冲，而是以较低频率下发肌肉群的**期望平衡长度（Equilibrium Point）**，交由脊髓层面的 $\alpha\text{-}\gamma$ 运动神经元与肌梭牵张反射环在几毫秒内自动产生类似弹簧-阻尼器的恢复力！这与 [05 · 机器人经典反馈控制](./05-Classical-PID-Feedforward-and-Impedance.md) 所讲的**关节空间 PD 阻抗控制**在数学上完全同构：

$$q_{\text{des},t} = q_0 + \sigma a_t, \qquad \tau(t) = K_p\big(q_{\text{des},t} - q(t)\big) - K_d \dot{q}(t)$$

其中策略网络以较低频率（通常 $50\,\text{Hz}$，即每 $\Delta t_{\text{policy}} = 20\,\text{ms}$ 推理一次）输出无量纲动作 $a_t \in \mathbb{R}^{n_j}$，经动作缩放因子 $\sigma$（典型值 $0.25\,\text{rad}$）叠加在微屈膝默认站姿 $q_0$ 上，再下发给电机驱动器内部以 **$1\,\text{kHz}$（每 $\Delta t_{\text{servo}} = 1\,\text{ms}$）高速闭环**的关节 PD 伺服环。这一双层架构解决了直接力矩控制的三大死穴：

1. **早期随机探索的初始存活率（Exploration Survival）**：训练第 $0$ 轮时，初始化神经网络输出近似零均值高斯白噪声 $a_t \sim \mathcal{N}(0, I)$。若直接映射为裸力矩 $\tau = \sigma_\tau a_t$，在零均值随机力矩下，几十公斤的机器人会在 $0.3\,\text{s}$ 内因重力正反馈轰然瘫软砸地，前几百万步探索全在地上打滚，极难碰巧采样到直立行走的高价值轨迹；反之，在 $q_{\text{des}} = q_0 + \sigma a_t$ 架构下，当 $a_t \approx 0$ 时底层 PD 伺服天然将全身镇定在稳固站姿 $q_0$ 附近，机器人在第 $0$ 轮就能稳稳站立 $20\,\text{s}$ 并采集到高质量的微调平衡样本！
2. **跨时间尺度的 $1\,\text{kHz}$ 抗冲击带宽**：足底撞击碎石的接触力跳变发生在 $2 \sim 5\,\text{ms}$ 量级。$50\,\text{Hz}$ 神经网络在两帧之间的 $20\,\text{ms}$ 空窗期内其实是“开环失明”的；而驻留在驱动器固件里的 $1\,\text{kHz}$ 阻尼项 $-K_d \dot{q}(t)$ 与刚度项 $K_p(q_{\text{des}} - q(t))$ 能在神经网络还没来得及看下一帧之前，瞬间像机械弹簧减震器一样吸收落地冲击！
3. **虚拟平衡点发力机制（Virtual Equilibrium Torque Generation）**：千万不要误以为输出 $q_{\text{des}}$ 是传统呆板的“位置轨迹跟踪”！当机器狗支撑腿踩地需要爆发大推力蹬地时，RL 策略会故意输出一个“穿透地面下方”的目标角 $q_{\text{des}} \ll q(t)$——它并不指望关节真的走到 $q_{\text{des}}$，而是把 $q_{\text{des}}$ 当作一根虚拟弹簧的锚点，借由胡克定律 $K_p(q_{\text{des}} - q)$ 精准拉出所需的地面反作用力！

| 运控范式对比 | 控制输入与更新频率 | 早期探索与接触鲁棒性 | 建模依赖与真机部署特征 |
| :--- | :--- | :--- | :--- |
| **MPC + 全身控制（WBC）** | 在线凸优化 QP 求接触力 $\mathcal{F}_c$ 转关节力矩 $\tau$（$100 \sim 500\,\text{Hz}$） | 平地极精准；但遇未建模碎石打滑或接触时刻错位易触发 QP 无解 | 强依赖精确惯量矩阵 $M(q)$ 与预设接触相序；计算开销随自由度高次增长 |
| **RL 直接裸力矩控制（Raw $\tau$）** | 神经网络直出 $\tau_t$（需 $\ge 200\,\text{Hz}$ 才能勉强抑振） | **极差**：初始随机力矩瞬间瘫倒，缺乏高频内环阻尼，真机极易啸叫震颤 | 样本效率低，对电机扭矩常数 $K_t$ 温漂极其敏感，工业界极少采用 |
| **RL 站姿偏置 + 底层 PD 阻抗** | $50\,\text{Hz}$ 策略输出 $q_{\text{des}} = q_0 + \sigma a_t$ + **$1\,\text{kHz}$ 关节 PD 算 $\tau$** | **极强**：初始零动作天然稳站，毫秒级吸收暗坎冲击，统一位置维持与虚拟弹簧蹬地 | **现代四足/人形绝对主流**；仅需对齐 PD 增益 $(K_p, K_d)$ 与转子惯量即可高效 Sim-to-Real |

### 1.3 非对称 Actor-Critic 与 RMA（快速运动自适应）两阶段隐式辨识

虽然部署上真机时我们要做“蒙眼越野跑运动员”，但在仿真训练阶段如果也让价值评估网络（Critic）一起“蒙眼”，策略梯度就会陷入极高方差泥潭。设想机器狗在仿真乱石堆里迈出一步标准好棋，不料前方恰好有一道 $18\,\text{cm}$ 暗坎将它绊倒——如果 Critic 看不见这道暗坎，它就会困惑地认为*“正常迈步也会莫名其妙摔跤扣大分”*，导致优势估计 $\hat{A}_t$ 充斥着不可观环境噪声。

现代工业运控普遍采用 **非对称 Actor-Critic（Asymmetric Actor-Critic）**：利用训练与部署的信息不对称，让仅存在于 GPU 仿真器中的 Critic 扮演“站在高塔上开着全场探照灯的教练”，训练完毕导出 ONNX 上真机时直接将 Critic 整个剥离丢弃！

```text
                ┌──────────────── 仿真训练期 (GPU 4096 并行环境) ────────────────┐
                │                                                              │
  本体历史窗口 ──┼─► [ Actor 策略网 pi_theta ] ──► 站姿增量 a_t ──► 导出 ONNX 上真机 + 1kHz PD！
  o_{t-H:t}^prop│            ▲ (提供低方差优势估计 A_t 指导策略梯度更新)         │
                │            │                                                 │
  特权上帝真值 ──┼─► [ Critic 价值网 V_phi   ]  (训练完即丢弃，绝不部署上真机)    │
  s_t^priv      │   (含真实线速度 v_base、1.6m×1.0m 高程图、摩擦系数 mu、接触力) │
                └──────────────────────────────────────────────────────────────┘
```

| 网络分支 | 是否部署真机 | 输入观测空间设计 | 核心工程职责 |
| :--- | :--- | :--- | :--- |
| **Actor $\pi_\theta(a_t \mid o_{t-H:t}^{\text{prop}})$** | **是（C++ / ONNX）** | 当前帧及近 $5 \sim 50$ 帧本体观测滑动窗：$[\omega_{\text{imu}}, g_{\text{proj}}, v_{\text{cmd}}, q - q_0, \dot{q}, a_{t-1}]$ | 从短时编码器与 IMU 历史残差波形中隐式辨识坡度、台阶触碰与打滑，无需脆弱的机载视觉里程计 |
| **Critic $V_\phi(s_t^{\text{priv}})$** | **否（仅训练期）** | 本体观测 **+ 仿真特权上帝真值**：机身精确线速度 $v_{\text{base}}$、脚下高程扫描点云（Height Scan）、真实摩擦 $\mu$、刚体质量偏置与接触反力 $\mathcal{F}_c$ | 消除部分可观测（POMDP）带来的价值评估盲猜方差，准确区分“动作失误”与“地形突变”，成倍加速复杂地形收敛 |

当环境物理参数跨度极大（如摩擦系数从冰面 $0.1$ 横跨至橡胶垫 $1.5$，背部负载从 $0\,\text{kg}$ 突变到 $10\,\text{kg}$）时，UC Berkeley 提出的 **RMA（Rapid Motor Adaptation）** 进一步将其解耦为两阶段师生蒸馏：

1. **阶段一（特权名师训练 Teacher RL）**：将摩擦、负载、电机扭矩衰减与地形特征向量 $e_t$ 经特权编码器压缩为低维环境潜变量 $z_t = E_{\text{priv}}(e_t) \in \mathbb{R}^8$，拼接本体观测送入名师策略 $\pi_{\text{teacher}}(a_t \mid o_t^{\text{prop}}, z_t)$ 用 PPO 训至收敛。
2. **阶段二（本体历史在线蒸馏 Student Adaptation）**：完全冻结 $\pi_{\text{teacher}}$，训练一个吃近 $50$ 步（约 $1.0\,\text{s}$）本体历史的 1D-CNN / GRU 编码器 $\hat{z}_t = E_{\text{hist}}(o_{t-50:t}^{\text{prop}}; \psi)$，以阶段一潜变量为回归靶标最小化均方误差（其中 $\operatorname{sg}(\cdot)$ 表示截断梯度）：

$$\mathcal{L}_{\text{adapt}}(\psi) = \mathbb{E}_{\tau \sim \pi_{\text{teacher}}(\cdot \mid o_t^{\text{prop}}, \hat{z}_t)}\left[\left\| E_{\text{hist}}(o_{t-50:t}^{\text{prop}}; \psi) - \operatorname{sg}\big(E_{\text{priv}}(e_t)\big) \right\|_2^2\right]$$

注意第二阶段采样轨迹时**必须用学生自己预测的 $\hat{z}_t$ 驱动仿真机器人**（契合在线 DAgger 纠偏思想），从而保证真机踏上冰面的最初两三次微滑内，$E_{\text{hist}}$ 就能在 $0.3\,\text{s}$ 内刷新 $\hat{z}_t$，无缝切换为碎步宽支撑防滑步态。

---

## 2. 高维接触仿真中的双掩码 GAE、自适应 KL PPO 与圆周步态时钟

### 2.1 双掩码 GAE：严格区分物理摔倒 `terminated` 与时间截断 `truncated`

在 [11 · NVIDIA Isaac Lab GPU 万级并发仿真](./11-Isaac-Lab-Parallel-Sim-and-Randomization.md) 的 $4096$ 个并行环境中运行近端策略优化（PPO）时，最大化裁剪代理目标：

$$\mathcal{L}^{\text{CLIP}}(\theta) = \hat{\mathbb{E}}_t \left[ \min\left( r_t(\theta) \hat{A}_t,\ \operatorname{clip}\big(r_t(\theta), 1 - \epsilon, 1 + \epsilon\big) \hat{A}_t \right) \right], \qquad r_t(\theta) = \frac{\pi_\theta(a_t \mid o_t)}{\pi_{\theta_{\text{old}}}(a_t \mid o_t)}$$

这里潜伏着一个曾让无数运控团队折戟的工程陷阱：**混淆真实摔倒终止（`terminated`）与回合时间上限截断（`truncated`）**。运动控制训练通常设定单局最长 $20\,\text{s}$（$1000$ 步）。当机器狗稳稳跑满 $20\,\text{s}$ 触发 `truncated = True` 时，它健康站立、未来仍有源源不断的存活回报，绝没有摔死（`terminated = False`）！

因此，广义优势估计（GAE）的时序差分残差 $\delta_t$ 与跨步递推必须严格拆分为**两套独立布尔掩码**：

$$\delta_t = r_t + \gamma (1 - \text{terminated}_t) V_\phi\big(s_{t+1}^{\text{pre\_reset}}\big) - V_\phi(s_t), \qquad \hat{A}_t = \delta_t + \gamma \lambda \big(1 - (\text{terminated}_t \lor \text{truncated}_t)\big) \hat{A}_{t+1}$$

- **自举掩码 $1 - \text{terminated}_t$**：仅在真实物理摔倒时清零未来价值；超时截断时**必须提取环境自动重置（Auto-Reset）之前的真实末态估值 $V_\phi(s_{t+1}^{\text{pre\_reset}})$ 继续自举**！若误把超时当摔倒清零，Critic 会在每局第 $1000$ 步凭空看到近百点的负价值断崖，诱使机器狗每跑到 $19\,\text{s}$ 就莫名急刹蹲地。
- **递推斩断掩码 $1 - (\text{terminated}_t \lor \text{truncated}_t)$**：只要发生重置（无论摔倒还是超时），下一时刻 $t+1$ 已属于全新一局的初始状态，必须斩断跨局优势回传链。

### 2.2 接触相变冲击与自适应 KL 步长调节器（Adaptive KL Learning Rate）

刚体脚掌从“悬空摆动”到“撞击硬地”是非光滑混合动力学相变事件。当 $4096$ 台机器人同时发生步态涌现突破（例如从原地蹭行突然学会腾空小跑 Trot）时，策略梯度范数可能瞬间暴涨十倍，单靠比率裁剪 $\epsilon = 0.2$ 仍可能在多轮 Mini-batch 更新中把策略推入劈叉死区。

ETH Zurich 的 RSL-RL 等工业框架标准配备 **自适应 KL 学习率调节器**：每个 Mini-batch 更新后测算新旧策略的近似 KL 散度 $\bar{D}_{\text{KL}}(\pi_{\theta_{\text{old}}} \| \pi_\theta)$，围绕目标信任域 $\text{desired\_kl} \approx 0.01$ 动态收放步长：

- 若 $\bar{D}_{\text{KL}} > 2.0 \cdot \text{desired\_kl}$：策略分布偏移过猛，存在崩盘风险 $\to$ **学习率立即减半 $\max(10^{-5}, 0.5 \cdot \text{lr})$**；
- 若 $\bar{D}_{\text{KL}} < 0.5 \cdot \text{desired\_kl}$：策略更新过于保守 $\to$ **学习率乘以 $1.5$ 加速爬坡 $\min(10^{-2}, 1.5 \cdot \text{lr})$**。

### 2.3 周期步态的圆周相位时钟特征 $(\sin 2\pi\phi, \cos 2\pi\phi)$

四足机器狗无须时钟即可自然涌现对角小跑，但 **双足人形机器人（如 Unitree G1 / H1）** 质心高、单腿支撑不稳定，无节拍引导极易收敛出“左脚大跨步、右脚拖地小碎步”的跛行局部最优。为此常向观测注入周期为 $T_g$（如 $0.8\,\text{s}$）的**步态相位时钟（Gait Phase Clock）**。

此处必须避开与 [02 · 三维空间刚体姿态与李群几何](./02-Spatial-Pose-and-Lie-Groups.md) 完全同源的**拓扑边界断裂陷阱**：归一化相位 $\phi_t = (t / T_g) \bmod 1 \in [0, 1)$ 是一条锯齿波——从 $t = 0.799\,\text{s}$ 到 $0.800\,\text{s}$ 仅过 $1\,\text{ms}$，标量 $\phi_t$ 却从 $0.999$ 断崖暴跌至 $0.000$，迫使多层感知机在每个步态周期交界处打出剧烈力矩脉冲！正确做法是将相位嵌入光滑闭合的一维流形单位圆 $\mathbb{S}^1$，并令左右腿保持半周期（$\Delta\phi = 0.5$，即 $\pi\,\text{rad}$）反相交替：

$$c_t = \big[\sin(2\pi \phi_{L,t}),\ \cos(2\pi \phi_{L,t}),\ \sin(2\pi \phi_{R,t}),\ \cos(2\pi \phi_{R,t})\big]^\top, \qquad \phi_{R,t} = (\phi_{L,t} + 0.5) \bmod 1$$

当 $\sin(2\pi \phi_{i,t}) > 0$ 时定义为第 $i$ 条腿的期望摆动相（惩罚足底接触力、激励抬脚离地间隙），当 $\sin(2\pi \phi_{i,t}) \le 0$ 时定义为期望支撑相（惩罚足端水平滑移），双足便能像踩着精准节拍器一样迈出匀称步伐。

---

## 3. Locomotion 奖励塑形艺术与防“灯神字面作弊”边界

### 3.1 物理三角博弈与强化学习的“灯神许愿”效应

强化学习优化器就像童话里严格按字面漏洞履约的灯神（Reward Hacking）：如果你只写一条“奖励躯干向前速度”，人形机器人会立刻发现**直接挺尸向前扑倒摔出两米远**能在前半秒拿到最高速度分；如果你加上“严禁摔倒”，它又会进化出四脚死贴地面、靠电机 $50\,\text{Hz}$ 高频电磁抽搐像电动牙刷一样往前蹭行的鬼畜步态！

一套能安全走上真机的运动控制奖励函数，本质是在三股相互拮抗的物理力量之间建立动态均衡：

```text
                       [ 1. 任务速度追踪牵引力 ]
                   track_lin_vel + track_ang_vel
                 （拉动质心按手柄指令平滑前进与转向）
                          ╱             ╲
                         ╱   动态平衡区   ╲
                        ▼                 ▼
     [ 2. 抬脚跨障离地激励 ] ◄─────────► [ 3. 硬件平滑与能耗阻尼 ]
   feet_air_time + clearance             action_rate + dof_acc + torques
  （逼迫摆动足干净离地跨过暗坎，        （压制 50Hz 开关式高频震颤，保护
    杜绝拖脚蹭地与膝盖磕碰台阶）          真机减速器与 MOSFET 驱动板不过热）
```

### 3.2 核心奖励项物理量纲精算与防作弊掩码速查表

| 奖励项名称 | 数学表达式 | 典型权重（`dt=0.02s`） | 物理量纲依据与防作弊铁律 |
| :--- | :--- | :--- | :--- |
| **线速度追踪** `track_lin_vel` | $\exp\!\big(-\|v_{xy} - v_{xy}^{\text{cmd}}\|^2 / \sigma_v^2\big)$，$\sigma_v^2=0.25$ | $+1.0 \sim +1.5$ | 必用有界高斯核 $(0, 1]$ 而非 $-L_2^2$：指令阶跃突变时不会打出巨额负分压垮存活意愿，零误差处梯度平滑归零 |
| **角速度追踪** `track_ang_vel` | $\exp\!\big(-(\omega_z - \omega_z^{\text{cmd}})^2 / \sigma_\omega^2\big)$ | $+0.5 \sim +0.75$ | 驱动偏航迈步转向而非靠足底硬拧地面摩擦滑移 |
| **动作平滑与力矩阻尼** | $-\|\tau\|^2$ / $-\|\ddot{q}\|^2$ / $-\|a_t - a_{t-1}\|^2$ | `-1e-5` / `-2.5e-7` / `-0.01` | **注意量纲跨越 5 个数量级！** 触地瞬间角加速度 $\ddot{q} \sim 10^3\,\text{rad/s}^2$，平方达 $10^6$，乘 `-2.5e-7` 才落在合理 `-0.25` 区间；若误填 `-0.01` 机器人直接僵死不动！ |
| **非足底碰撞与软限位** | `undesired_contacts`、`dof_pos_limits` | `-1.0` / `-10.0` | 严惩膝盖、小腿、大腿擦碰台阶或撞击机械限位缓冲带 |
| **足端滞空时间** `feet_air_time` | $\sum_i (t_{\text{air},i} - T_{\text{target}}) \cdot \mathbb{I}_{\text{first\_contact},i} \cdot \mathbb{I}_{\|v^{\text{cmd}}\| > \epsilon}$ | $+0.5 \sim +2.0$ | **双死穴必查**：① $t_{\text{air}}$ 严格按物理**秒**（$T_{\text{target}} \approx 0.4\,\text{s}$）而非控制步数累加；② **必须乘非零指令死区掩码**，否则 $v^{\text{cmd}}=0$ 要求立正时机器人仍会疯狂原地高抬腿刷滞空分！ |
| **机身水平与存活终止** | `flat_orientation` $-\|g_{\text{proj},xy}\|^2$、`termination` | `-2.0` / `-200.0` | 平地约束俯仰横滚；爬陡坡时需适度放宽水平惩罚，以免机器人不敢低头顺应坡面 |

---

## 4. AMP（对抗运动先验）：告别僵尸步与防模式坍塌三大铁律

### 4.1 为什么死追 MoCap 时间戳会绊倒，而短切片判别器能兼得优雅与抗扰？

就算配平了十余项人工奖励，纯靠工程奖励训出的人形机器人在奔跑转向时仍常带有耸肩、内八字或同手同脚的“机械僵尸感”。早期模仿路线（如 DeepMimic）强迫机器人在第 $t$ 秒严格对齐人类动捕（MoCap）参考帧 $q^{\text{ref}}(t)$；但在乱石地形上，只要一块石头让左脚晚落地 $0.08\,\text{s}$，死追参考时间戳的策略就会因**相位锁死（Phase Locking）**而强行悬空迈另一条腿摔倒。

**AMP（Adversarial Motion Priors）** 将人类动捕库彻底打碎为无时间戳的**相邻两帧短状态转移切片 $(s_t^{\text{amp}}, s_{t+1}^{\text{amp}})$**，引入最小二乘生成对抗网络（LSGAN）判别器 $D_\psi$。判别器不再关心“现在是第几秒”，只评判**“你刚才这 $20\,\text{ms}$ 的全身姿态过渡是否符合自然生物力学协调规律”**！

### 4.2 LSGAN 判别器目标、R1 梯度惩罚与光滑风格引力场

将人类 MoCap 真实转移样本标定为 $+1$，策略生成转移样本标定为 $-1$，判别器损失函数由最小二乘回归项与真实样本处的 **R1 梯度惩罚（Gradient Penalty, $w_{\text{gp}} \approx 10.0$）** 构成：

$$\mathcal{L}_D(\psi) = \frac{1}{2}\mathbb{E}_{(s,s')\sim\mathcal{D}^{\text{mocap}}}\!\left[(D_\psi(s,s') - 1)^2\right] + \frac{1}{2}\mathbb{E}_{(s,s')\sim\pi_\theta}\!\left[(D_\psi(s,s') + 1)^2\right] + \frac{w_{\text{gp}}}{2} \mathbb{E}_{\phi \sim \mathcal{D}^{\text{mocap}}}\!\left[\|\nabla_\phi D_\psi(\phi)\|_2^2\right]$$

策略端每步获得有界于 $[0, 1]$ 的无监督风格奖励，并与任务指令追踪奖励加权送入 PPO：

$$r_{\text{style}}(s_t, s_{t+1}) = \max\!\left(0,\ 1 - \frac{1}{4}\big(D_\psi(s_t, s_{t+1}) - 1\big)^2\right), \qquad r_{\text{total}} = w_{\text{task}} r_{\text{task}} + w_{\text{style}} r_{\text{style}}$$

### 4.3 深度排雷：AMP 防范判别器过拟合与模式坍塌（Mode Collapse）三大铁律

复现 AMP 最典型的失败症状是：开训仅 100 轮，$\mathcal{L}_D \to 0$，但机器人原地抽搐且 $r_{\text{style}} \equiv 0$。要守住对抗博弈均衡，必须死守三条铁律：

1. **严禁混入全局世界坐标 $(x, y, \text{yaw})$**：动捕演员总在摄影棚原点附近活动，而仿真机器人会走出数十米远。一旦 $s_t^{\text{amp}}$ 包含世界绝对位置，判别器看一眼 $x > 3\,\text{m}$ 就能 $100\%$ 识破假样本，根本不学关节协调！所有 AMP 特征（局部关节角/速度、末端脚掌相对机身的局部坐标与速度）必须严格投影在**机身航向对齐局部系（Heading-Aligned Local Frame）**下。
2. **坚持用 LSGAN + R1 梯度惩罚取代 BCE + Sigmoid**：传统二元交叉熵判别器一旦稍微领先，Sigmoid 饱和区梯度瞬间归零；而 LSGAN 抛物线配合 R1 惩罚强制限制判别器斜率，在专家流形周围铺设一道平缓光滑的“引力斜坡”，牵引笨拙的初始策略一步步爬向拟人步态。
3. **靠全向随机任务奖励 $r_{\text{task}}$ 破除静态模式坍塌**：若动捕库同时包含“站立、慢走、奔跑”，纯靠 $r_{\text{style}}$ 会诱使策略投机坍缩到最安全好学的单一模式——**永远原地优雅立正**（白拿满分 $r_{\text{style}}=1.0$ 且零摔倒风险）！唯有全向采样的速度指令 $v^{\text{cmd}}$ 与 $r_{\text{task}}$ 强力牵引，才能迫使策略在不同速度段自动检索并平滑过渡站立、行走与奔跑。

---

## 5. 纯 Python/NumPy 在线实验：PD 动作空间镇定、圆周时钟、双掩码 GAE 与 PPO

下面这段**零外部重型依赖（仅用标准库与 `numpy`，点击 `▶ 在线运行` 或本机 `python3` 秒级出结果）**的自包含实验脚本，定量验证了本章四大核心数学机理：① $50\,\text{Hz}$ 裸力矩随机探索为何不到半秒必摔，而 $1\,\text{kHz}$ 底层 PD 站姿偏置 $q_0 + \sigma a_t$ 能满帧平稳存活；② 单位圆步态时钟如何消除周期边界锯齿跳变；③ 双掩码 GAE 如何精准区分超时截断与摔倒终止；④ 带自适应 KL 调节的裁剪 PPO 速度追踪收敛全过程。

```python
import numpy as np


def simulate_action_space_survival(mode: str, n_trials: int = 64) -> tuple[float, float]:
    """统计倒立躯干动力学在 50Hz 未训练高斯随机探索下的平均存活时长与峰值倾角。"""
    rng = np.random.default_rng(42)
    inertia, mg_l = 0.15, 4.5
    kp, kd = 35.0, 2.5
    dt_servo, decimation = 0.001, 20  # 1 kHz 关节 PD 伺服 vs 50 Hz 策略推理

    survivals, max_tilts = [], []
    for _ in range(n_trials):
        q, dq = 0.05, 0.0
        t_alive, peak_q = 0.0, abs(q)
        for _step in range(100):  # 2.0s 探索测试窗口
            a_t = float(rng.normal(0.0, 1.0))
            fell = False
            for _ in range(decimation):
                if mode == "raw_torque":
                    tau = np.clip(8.0 * a_t, -25.0, 25.0)
                else:
                    q_des = 0.0 + 0.20 * a_t
                    tau = np.clip(kp * (q_des - q) - kd * dq, -25.0, 25.0)
                ddq = (tau + mg_l * np.sin(q)) / inertia
                dq += ddq * dt_servo
                q += dq * dt_servo
                peak_q = max(peak_q, abs(q))
                if abs(q) > 1.0:  # 倾角超 ~57 deg 判定摔倒终止
                    fell = True
                    break
                t_alive += dt_servo
            if fell:
                break
        survivals.append(t_alive)
        max_tilts.append(peak_q)
    return float(np.mean(survivals)), float(np.mean(max_tilts))


def build_gait_clock_features(t_sec: np.ndarray, period_s: float = 0.8) -> tuple[np.ndarray, np.ndarray]:
    """将连续物理时间映射为单位圆步态时钟特征 [sin_L, cos_L, sin_R, cos_R] 与反相摆动掩码。"""
    phase_left = np.mod(t_sec / period_s, 1.0)
    phase_right = np.mod(t_sec / period_s + 0.5, 1.0)
    ang_l = 2.0 * np.pi * phase_left
    ang_r = 2.0 * np.pi * phase_right
    clock_feat = np.stack([np.sin(ang_l), np.cos(ang_l), np.sin(ang_r), np.cos(ang_r)], axis=-1)
    swing_expect = np.stack([np.sin(ang_l) > 0.0, np.sin(ang_r) > 0.0], axis=-1)
    return clock_feat, swing_expect


def compute_gae_dual_mask(
    rewards: np.ndarray,       # (T, N)
    values: np.ndarray,        # (T, N)
    next_values: np.ndarray,   # (T, N) 自动重置前真实末态的价值估计！
    terminated: np.ndarray,    # (T, N) bool: 真实摔倒 -> 清零未来自举价值
    truncated: np.ndarray,     # (T, N) bool: 超时截断 -> 保留末态自举，斩断跨局递推
    gamma: float = 0.99,
    gae_lambda: float = 0.95,
) -> tuple[np.ndarray, np.ndarray]:
    """向量化双掩码广义优势估计 (GAE)，严格区分物理摔倒终止与时间窗口截断自举。"""
    horizon, num_envs = rewards.shape
    advantages = np.zeros((horizon, num_envs), dtype=np.float64)
    boot_mask = 1.0 - terminated.astype(np.float64)
    cont_mask = 1.0 - (terminated | truncated).astype(np.float64)

    gae = np.zeros(num_envs, dtype=np.float64)
    for t in reversed(range(horizon)):
        delta = rewards[t] + gamma * next_values[t] * boot_mask[t] - values[t]
        gae = delta + gamma * gae_lambda * cont_mask[t] * gae
        advantages[t] = gae
    return advantages, advantages + values


def adapt_learning_rate_by_kl(lr: float, approx_kl: float, desired_kl: float = 0.01) -> float:
    """RSL-RL 工业标准自适应 KL 步长调节器（区间严格夹断在 [1e-5, 1e-2]）。"""
    if approx_kl > 2.0 * desired_kl:
        return max(1e-5, lr * 0.5)
    if approx_kl < 0.5 * desired_kl:
        return min(1e-2, lr * 1.5)
    return lr


def critic_basis(v: np.ndarray, v_cmd: np.ndarray) -> np.ndarray:
    """二次型状态特征基 [1, v, v_cmd, v^2, v_cmd^2, v*v_cmd] 供轻量级 Critic 拟合价值曲面。"""
    return np.stack([np.ones_like(v), v, v_cmd, v ** 2, v_cmd ** 2, v * v_cmd], axis=-1)


if __name__ == "__main__":
    rng = np.random.default_rng(42)

    # 1. 验证动作空间探索安全性：裸力矩 tau 随机探索 0.43s 即摔倒 vs 1kHz PD 偏置 q_0+sigma*a_t 满帧存活
    t_raw, qmax_raw = simulate_action_space_survival("raw_torque")
    t_pd, qmax_pd = simulate_action_space_survival("pd_offset")
    assert t_raw < 0.55 and t_pd > 1.99 and qmax_pd < 0.25

    # 2. 验证圆周步态时钟在周期边界 (0.795s -> 0.805s) 消除锯齿断崖跳变
    t_pair = np.array([0.795, 0.805])
    raw_sawtooth_jump = abs(np.mod(t_pair[1] / 0.8, 1.0) - np.mod(t_pair[0] / 0.8, 1.0))
    clock_pair, swing_mask = build_gait_clock_features(t_pair, period_s=0.8)
    circle_jump = float(np.linalg.norm(clock_pair[1, :2] - clock_pair[0, :2]))
    assert raw_sawtooth_jump > 0.95 and circle_jump < 0.09
    assert bool(swing_mask[1, 0]) != bool(swing_mask[1, 1])

    # 3. 验证双掩码 GAE：env0 超时截断保留末态自举 (+2.48)，env1 摔倒终止清零自举 (-60.0)
    adv_test, _ = compute_gae_dual_mask(
        rewards=np.array([[1.0, -10.0]]),
        values=np.array([[50.0, 50.0]]),
        next_values=np.array([[52.0, 52.0]]),
        terminated=np.array([[False, True]]),
        truncated=np.array([[True, False]]),
        gamma=0.99,
        gae_lambda=0.95,
    )
    assert np.isclose(adv_test[0, 0], 2.48) and np.isclose(adv_test[0, 1], -60.0)

    # 4. 验证 PPO 悲观裁剪 + Adaptive KL 在一维质心阻尼动力学上的速度追踪收敛
    w_mu = np.array([[0.0, 0.0]])
    w_critic = np.zeros(6)
    std, lr, clip_eps = 0.35, 1e-2, 0.2

    def eval_tracking_err(weights: np.ndarray) -> float:
        v, v_cmd = np.zeros(256), np.linspace(-1.0, 1.0, 256)
        for _ in range(25):
            act = (np.stack([v, v_cmd], axis=-1) @ weights.T).squeeze(-1)
            v = 0.8 * v + 0.4 * act
        return float(np.mean(np.abs(v - v_cmd)))

    err_before = eval_tracking_err(w_mu)
    for _ in range(120):
        num_envs, horizon = 256, 16
        v = rng.uniform(-0.8, 0.8, size=num_envs)
        v_cmd = rng.uniform(-1.0, 1.0, size=num_envs)
        obs_buf = np.zeros((horizon, num_envs, 2))
        phi_buf = np.zeros((horizon, num_envs, 6))
        nxt_phi_buf = np.zeros((horizon, num_envs, 6))
        act_buf = np.zeros((horizon, num_envs))
        rew_buf = np.zeros((horizon, num_envs))
        old_logp_buf = np.zeros((horizon, num_envs))

        for t in range(horizon):
            obs = np.stack([v, v_cmd], axis=-1)
            phi_buf[t] = critic_basis(v, v_cmd)
            mu = (obs @ w_mu.T).squeeze(-1)
            act = mu + std * rng.standard_normal(num_envs)
            logp = -0.5 * ((act - mu) / std) ** 2 - np.log(std * np.sqrt(2.0 * np.pi))
            v_next = 0.8 * v + 0.4 * act
            r = np.exp(-((v_next - v_cmd) ** 2) / 0.25) - 0.002 * (act ** 2)
            obs_buf[t], act_buf[t], rew_buf[t], old_logp_buf[t] = obs, act, r, logp
            nxt_phi_buf[t] = critic_basis(v_next, v_cmd)
            v = v_next

        trunc_mask = np.zeros((horizon, num_envs), dtype=bool)
        trunc_mask[-1] = True
        adv_raw, ret_target = compute_gae_dual_mask(
            rew_buf, phi_buf @ w_critic, nxt_phi_buf @ w_critic,
            np.zeros((horizon, num_envs), dtype=bool), trunc_mask, gamma=0.95, gae_lambda=0.95,
        )
        flat_phi = phi_buf.reshape(-1, 6)
        w_critic = np.linalg.solve(flat_phi.T @ flat_phi + 1e-3 * np.eye(6), flat_phi.T @ ret_target.reshape(-1))

        flat_obs = obs_buf.reshape(-1, 2)
        flat_act = act_buf.reshape(-1)
        flat_old_logp = old_logp_buf.reshape(-1)
        flat_adv = ((adv_raw - adv_raw.mean()) / (adv_raw.std() + 1e-8)).reshape(-1)

        for _epoch in range(4):
            mu_new = (flat_obs @ w_mu.T).squeeze(-1)
            new_logp = -0.5 * ((flat_act - mu_new) / std) ** 2 - np.log(std * np.sqrt(2.0 * np.pi))
            log_ratio = new_logp - flat_old_logp
            ratio = np.exp(log_ratio)
            approx_kl = float(np.mean((ratio - 1.0) - log_ratio))
            unclipped = ~(((flat_adv > 0.0) & (ratio > 1.0 + clip_eps)) | ((flat_adv < 0.0) & (ratio < 1.0 - clip_eps)))
            grad_coeff = (ratio * flat_adv * (flat_act - mu_new) / (std ** 2)) * unclipped.astype(np.float64)
            w_mu = w_mu + lr * (grad_coeff[:, None] * flat_obs).mean(axis=0, keepdims=True)
            lr = adapt_learning_rate_by_kl(lr, approx_kl, desired_kl=0.01)

    err_after = eval_tracking_err(w_mu)
    assert adapt_learning_rate_by_kl(1e-3, 0.03, 0.01) == 5e-4
    assert adapt_learning_rate_by_kl(1e-3, 0.002, 0.01) == 1.5e-3
    assert err_after < 0.02 and err_after < err_before * 0.05
    print(f"[ActionSpace] Raw torque survived={t_raw:.3f}s (tilt={qmax_raw:.2f}rad) | 1kHz PD offset survived={t_pd:.3f}s (tilt={qmax_pd:.2f}rad)")
    print(f"[Clock]       Sawtooth jump={raw_sawtooth_jump:.3f} vs Unit-circle jump={circle_jump:.4f}")
    print(f"[GAE]         Truncated adv={adv_test[0, 0]:+.2f} | Terminated adv={adv_test[0, 1]:+.2f}")
    print(f"[PPO]         Vel tracking error: {err_before:.3f} -> {err_after:.4f} m/s | Learned W={np.round(w_mu, 3)}")
```

运行输出清晰揭示了四大物理定律：裸力矩随机探索平均仅存活 `0.431 s` 即倾覆摔倒，而 `1 kHz` 关节 PD 偏置模式在整段 `2.000 s` 随机探索中最大倾角仅 `0.19 rad`；单位圆步态时钟把周期交界处的 `0.987` 锯齿断裂压缩为光滑的 `0.0785`；双掩码 GAE 准确保住了超时截断步 `+2.48` 的正优势；自适应 KL 裁剪 PPO 将速度追踪误差从 `0.502 m/s` 收敛至 `0.0052 m/s`。

---

## 6. 工业级 PyTorch 实战：非对称 Actor-Critic、`feet_air_time` 防作弊与 AMP 判别器

下面这段生产级 PyTorch 模块（在安装有 `torch` 的本地训练环境中可直接运行）实现了三大工业核心组件：

1. **非对称 `AsymmetricActorCritic`**（部署推理入口 `act_inference` 严格隔离特权张量以便导出纯净 ONNX，并内置 RMA 历史潜变量接口）；
2. **带首帧落地检测与零指令防原地踏步掩码的 `compute_feet_air_time_reward`**；
3. **带 `create_graph=True` 二阶导回传 R1 梯度惩罚的 `AMPDiscriminator`**。

```python
import torch
import torch.nn as nn


class AsymmetricActorCritic(nn.Module):
    """Actor 仅接收可观测本体历史特征（上真机部署），Critic 拼接仿真特权真值（仅用于训练）。"""

    def __init__(self, prop_dim: int, priv_dim: int, act_dim: int):
        super().__init__()
        self.actor_mean = nn.Sequential(
            nn.Linear(prop_dim, 256), nn.ELU(),
            nn.Linear(256, 128), nn.ELU(),
            nn.Linear(128, 64), nn.ELU(),
            nn.Linear(64, act_dim),
        )
        self.log_std = nn.Parameter(torch.zeros(act_dim))
        self.critic = nn.Sequential(
            nn.Linear(prop_dim + priv_dim, 512), nn.ELU(),
            nn.Linear(512, 256), nn.ELU(),
            nn.Linear(256, 1),
        )

    def act_inference(self, obs_prop: torch.Tensor) -> torch.Tensor:
        """导出 ONNX / 真机部署专用确定性入口：完全不依赖 priv_dim！"""
        return self.actor_mean(obs_prop)

    def evaluate_value(self, obs_prop: torch.Tensor, obs_priv: torch.Tensor) -> torch.Tensor:
        return self.critic(torch.cat([obs_prop, obs_priv], dim=-1)).squeeze(-1)


class AMPDiscriminator(nn.Module):
    """LSGAN 判别器（专家目标 +1 / 策略目标 -1）+ 真实专家样本 R1 梯度惩罚。"""

    def __init__(self, amp_obs_dim: int):
        super().__init__()
        self.trunk = nn.Sequential(
            nn.Linear(amp_obs_dim * 2, 256), nn.ELU(),
            nn.Linear(256, 256), nn.ELU(),
            nn.Linear(256, 1),
        )

    def forward(self, s_t: torch.Tensor, s_next: torch.Tensor) -> torch.Tensor:
        return self.trunk(torch.cat([s_t, s_next], dim=-1)).squeeze(-1)

    @torch.no_grad()
    def style_reward(self, s_t: torch.Tensor, s_next: torch.Tensor) -> torch.Tensor:
        d = self.forward(s_t, s_next)
        return torch.clamp(1.0 - 0.25 * (d - 1.0) ** 2, min=0.0)

    def compute_loss(
        self,
        expert_s: torch.Tensor,
        expert_next: torch.Tensor,
        policy_s: torch.Tensor,
        policy_next: torch.Tensor,
        gp_weight: float = 10.0,
    ) -> torch.Tensor:
        # 对专家样本开启梯度图以计算 ||∇D||^2，create_graph=True 确保平滑惩罚梯度回传至判别器参数
        exp_pair = torch.cat([expert_s, expert_next], dim=-1).detach().requires_grad_(True)
        d_exp = self.trunk(exp_pair).squeeze(-1)
        d_pol = self.forward(policy_s.detach(), policy_next.detach())

        loss_exp = 0.5 * torch.mean((d_exp - 1.0) ** 2)
        loss_pol = 0.5 * torch.mean((d_pol + 1.0) ** 2)

        grad = torch.autograd.grad(
            outputs=d_exp.sum(), inputs=exp_pair, create_graph=True
        )[0]
        grad_pen = gp_weight * 0.5 * torch.mean(torch.sum(grad.pow(2), dim=-1))
        return loss_exp + loss_pol + grad_pen


def compute_feet_air_time_reward(
    air_time: torch.Tensor,      # (B, num_feet) 累积悬空时间（严格按秒 s 计）
    in_contact: torch.Tensor,    # (B, num_feet) 当前控制步足底接触掩码
    last_contact: torch.Tensor,  # (B, num_feet) 上一控制步接触掩码
    cmd_vel_xy: torch.Tensor,    # (B, 2) 水平线速度指令
    cmd_yaw: torch.Tensor,       # (B,) 偏航角速度指令
    dt: float,
    target_air_s: float = 0.4,
    cmd_deadzone: float = 0.05,
) -> tuple[torch.Tensor, torch.Tensor]:
    """计算首帧落地足端滞空时间奖励，并在零指令死区内强制清零以防原地踏步刷分。"""
    contact_filt = in_contact | last_contact  # 一帧或运算接触去抖滤波
    first_contact = (air_time > 0.0) & contact_filt
    air_time = air_time + dt

    has_cmd = (torch.norm(cmd_vel_xy, dim=-1) > cmd_deadzone) | (torch.abs(cmd_yaw) > cmd_deadzone)
    rew_per_foot = (air_time - target_air_s) * first_contact.float()
    rew_air = torch.sum(rew_per_foot, dim=-1) * has_cmd.float()

    air_time = air_time * (~contact_filt).float()
    return rew_air, air_time


if __name__ == "__main__":
    torch.manual_seed(0)
    ac = AsymmetricActorCritic(prop_dim=48, priv_dim=187, act_dim=12)
    act = ac.act_inference(torch.randn(16, 48))
    val = ac.evaluate_value(torch.randn(16, 48), torch.randn(16, 187))
    assert act.shape == (16, 12) and val.shape == (16,)

    disc = AMPDiscriminator(amp_obs_dim=30)
    loss_d = disc.compute_loss(torch.randn(16, 30), torch.randn(16, 30), torch.randn(16, 30), torch.randn(16, 30))
    r_style = disc.style_reward(torch.randn(16, 30), torch.randn(16, 30))
    assert loss_d.item() > 0.0 and torch.all((r_style >= 0.0) & (r_style <= 1.0))

    air_t = torch.tensor([[0.45, 0.0], [0.45, 0.0]])
    in_c = torch.tensor([[True, True], [True, True]])
    last_c = torch.tensor([[False, True], [False, True]])
    cmd_xy = torch.tensor([[0.0, 0.0], [0.8, 0.0]])  # env0 静止立正指令, env1 前进指令
    rew, _ = compute_feet_air_time_reward(air_t, in_c, last_c, cmd_xy, torch.zeros(2), dt=0.02, target_air_s=0.4)
    assert rew[0].item() == 0.0 and abs(rew[1].item() - 0.07) < 1e-5
    print("All Asymmetric Actor-Critic, AMP LSGAN+GP, and feet_air_time checks PASSED!")
```

---

## 7. 运控训练异常排错清单与常见误区

### 7.1 训练与步态异常排错速查表

| 异常现象 | 典型物理/算法根因 | 工程修复处方 |
| :--- | :--- | :--- |
| 机器人站立时全身关节 $50\,\text{Hz}$ 高频交替震颤啸叫 | 缺少帧间动作变化率惩罚 `action_rate` 与角加速度惩罚 `dof_acc`；或训练未注入通信延迟导致相位裕度不足 | 调大 `action_rate`（如 `-0.02`）与 `dof_acc`（`-2.5e-7`），并在仿真环境随机注入 $1 \sim 2$ 步动作延迟 |
| 下达零速指令 $v^{\text{cmd}}=0$ 时仍不停原地高抬腿踏步 | `feet_air_time` 或步态时钟奖励漏乘非零指令掩码 `has_cmd`，且缺少零速回归默认站姿惩罚 | 对一切迈步激励项强制乘 `has_cmd`，并在零指令区间附加站姿正则项 $-\|q - q_0\|_2^2$ |
| 上真机后双腿一瘸一拐或左右转弯半径严重不对称 | 策略陷入了非对称局部最优步态，且速度指令抽样未覆盖全向偏航 | 引入左右镜像对称损失（Mirror Symmetry Loss），确保全向均匀采样 $v_x, v_y, \omega_z$ |
| AMP 开训不久判别器 Loss 跌至 `0`，风格奖励锁死为 `0` | AMP 观测误含全局坐标 $(x,y)$，或漏开 R1 梯度惩罚导致判别器变成陡峭阶跃墙 | 剔除全局位置特征、转换至机身航向局部系，核查 `autograd.grad(..., create_graph=True)` 且设 $w_{\text{gp}} \approx 10$ |

### 7.2 常见认知与工程误区

- **把仿真特权真值不小心漏进 Actor 输入层**：例如顺手把无噪 `base_lin_vel` 拼进 `obs_prop`，仿真得分突飞猛进，但真机用漂移严重的视觉里程计顶替时一上电即剧烈发散摔倒。
- **盲目猛加扭矩惩罚 $-\|\tau\|^2$ 试图治抖动**：高频正负震颤源于帧间动作跳变，应罚 `action_rate`；若把 $-\|\tau\|^2$ 罚得过重，机器人会直接软膝跪地拒绝出力支撑自身体重。
- **将 `feet_air_time` 按控制步数而非物理秒（$\text{s}$）累加**：一旦修改控制分频 `decimation`（如从 $50\,\text{Hz}$ 改为 $100\,\text{Hz}$），按步数计的目标滞空时间直接腰斩，步态瞬间退化为高频小碎步。

---

## 8. 前后置知识闭环与小结

### 8.1 具身连接点：承前启后的小脑中枢

- **向上承接经典阻抗与状态估计**：本章 $q_{\text{des}} = q_0 + \sigma a_t$ 双层控制架构正是 [05 · 机器人经典反馈控制](./05-Classical-PID-Feedforward-and-Impedance.md) 关节阻抗柔顺思想的神经网络化延伸；而 RMA 历史潜变量编码器则是对 [07 · 具身状态估计与空间建图](./07-State-Estimation-IMU-EKF-and-SLAM.md) 显式滤波器的端到端数据驱动升华。
- **向下连通并行仿真与真机安全落地**：依靠 [10 · MuJoCo 软接触求解器与 MJX](./10-MuJoCo-Contact-Dynamics-and-MJX.md) 与 [11 · NVIDIA Isaac Lab GPU 万级并发仿真](./11-Isaac-Lab-Parallel-Sim-and-Randomization.md) 在半小时内吞吐数亿步接触样本淬炼出 `act_inference` 权重后，下一章 [13 · 主从/VR 全身遥操作、运动重定向与 Sim-to-Real 真机安全状态机](./13-Whole-Body-Teleop-and-Sim2Real-Safety.md) 将带你跨越关节重排、历史栈时序对齐与五次多项式起立状态机，把策略安全装进钢铁真机！

### 8.2 小结

1. **动作空间双层解耦**：RL 策略在 $50\,\text{Hz}$ 输出围绕默认站姿的位置偏置 $q_{\text{des}} = q_0 + \sigma a_t$ 并交由底层 $1\,\text{kHz}$ PD 伺服转化为力矩，兼具早期随机探索高存活率、毫秒级抗接触冲击阻尼与虚拟平衡点蹬地发力能力。
2. **特权训练与隐式辨识**：非对称 Actor-Critic 让 Critic 独享仿真上帝视角压低优势方差，让 Actor 与 RMA 历史编码器仅凭短时本体传感残差在线辨识摩擦、坡度与负载。
3. **高维接触 PPO 护栏**：双掩码 GAE 严守超时截断自举以防局末急刹，自适应 KL 学习率抵御接触相变梯度尖峰，单位圆正余弦时钟 $(\sin 2\pi\phi, \cos 2\pi\phi)$ 消除周期边界锯齿断裂。
4. **防作弊奖励与对抗先验**：奖励设计须对齐五个数量级的物理量纲并加零速死区掩码；AMP 利用局部系 LSGAN + R1 梯度惩罚构建光滑风格引力场，摆脱时间戳锁死实现拟人自然步态。

---

## 9. 思考与练习

1. **动作空间物理推演**：当四足机器狗稳态站立在水平地面上时，其膝关节真实角度停留在 $q = -0.80\,\text{rad}$，而你从日志中读出 RL 策略此刻持续输出的目标关节角却是 $q_{\text{des}} = -0.55\,\text{rad}$（穿透至真实位置上方 $0.25\,\text{rad}$）。这说明控制器跟踪失败了吗？若底层 $K_p = 40\,\text{N}\cdot\text{m/rad}$，这一静态偏差对应的物理意义是什么？
   - **参考答案**：绝非跟踪失败，这正是**虚拟平衡点（Virtual Equilibrium Point）**支撑重力的核心机制！静态平衡时 $\dot{q} = 0$，底层 PD 伺服依靠稳态角度差产生持续伸膝抗重力矩 $\tau = K_p(q_{\text{des}} - q) = 40 \times (-0.55 - (-0.80)) = +10.0\,\text{N}\cdot\text{m}$，恰好平衡机身重力在膝关节上的弯矩投影。
2. **双掩码 GAE 故障排查**：某同学训练人形机器人行走，设单局上限 $20\,\text{s}$。前 $18.5\,\text{s}$ 机器人步态稳健，但每到 $19\,\text{s}$ 附近就无故急刹蹲下甚至主动侧摔。检查奖励函数并无时间项，请指出 GAE 与观测设计中最可能同时存在的两处漏洞。
   - **参考答案**：① GAE 中误将回合超时（`truncated = True`）当作死亡（`terminated = True`）清零了末态自举价值 $V(s_T)$（或错拿自动重置后的新局初态算 `next_values`），造成第 $20\,\text{s}$ 出现巨大负 TD 残差；② 观测向量（如未取模的步态时钟）泄露了绝对步数 $t$，使策略预知第 $20\,\text{s}$ 的“价值断崖”而提前蹲下避险。应严格按双掩码保留重置前末态自举，并剔除一切单调递增步数特征。
3. **AMP 判别器损失设计**：为什么 AMP 风格奖励 $r_{\text{style}} = \max(0, 1 - 0.25(D_\psi - 1)^2)$ 要求将真实专家样本回归至 $+1$、策略样本回归至 $-1$，而不用传统 GAN 的 Sigmoid 二元交叉熵？
   - **参考答案**：传统 Sigmoid + BCE 在判别器稍微占优进入饱和区时 $\nabla D_\psi \to 0$，导致策略收不到改进梯度；而 LSGAN 无 Sigmoid 饱和死区，抛物线映射恰好在专家目标 $D_\psi = +1$ 处取得唯一平滑极大值 $1.0$，并在策略目标 $D_\psi = -1$ 处连续降为 $1 - 0.25(-2)^2 = 0$，配合 R1 梯度惩罚提供全局平滑的生物力学优化梯度。
4. **跨坡度奖励调优**：若发现在平地走得很好的人形策略一遇到 $20^\circ$ 上坡楼梯就频繁脚尖磕碰台阶立面且后仰摔倒，应如何协同调整 Critic 输入与姿态/抬脚奖励？
   - **参考答案**：① 确保 Critic 特权输入包含车身前方足够视野的地形高程扫描图（Height Scan），并适当延长 Actor 本体历史窗口以感知首轮触碰；② 增加小腿/脚背非预期碰撞惩罚 `undesired_contacts` 与摆动相足端离地高度奖励 `feet_clearance`；③ 适度放宽机身水平惩罚 `flat_orientation`，允许上坡时躯干合理前倾以维持质心投影落在支撑多边形内。
