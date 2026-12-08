# 02 · 三维空间刚体姿态、SO(3)/SE(3) 李群几何与坐标变换

> **学习目标**：从手机翻转实验与地球仪弯曲流形隐喻出发，彻底理解为什么三维姿态绝不能当成普通欧氏向量做加减；掌握特殊正交群 $SO(3)$ 的几何结构、“左乘固系、右乘体轴”相似变换原理、欧拉角万向锁代数根源、单位四元数双倍覆盖（$q \equiv -q$）与 6D Gram-Schmidt 连续旋转表征；通过立体几何矢量分解推导罗德里格斯（Rodrigues）指数映射与全角域稳健对数映射（含微角泰勒保护与 $\pi$ 角对角提取）；掌握齐次变换群 $SE(3)$ 解析求逆、坐标变换链传递与手眼标定方程 $AX = XB$。

> **前置建议**：建议先完成 [01 · 具身智能全景导论、机器人构型与机电执行器基础](./01-Embodied-Overview-and-Actuators.md)、[15 · NumPy 多维张量、pandas 评测分析与统计防泄漏](../python-core/15-Data-Science.md)、[01 · 向量空间与线性映射](../ai-foundations/数学与数值计算专题/01-向量空间与线性映射.md)、[02 · 矩阵变换与线性系统](../ai-foundations/数学与数值计算专题/02-矩阵变换与线性系统.md) 与 [08 · 浮点误差与数值稳定](../ai-foundations/数学与数值计算专题/08-浮点误差与数值稳定.md)。

---

## 1. 升维的代价：为什么三维姿态不能用欧氏向量做加减？

在上一章 [01 · 具身智能全景导论、机器人构型与机电执行器基础](./01-Embodied-Overview-and-Actuators.md) 的平面二连杆热身中，二维旋转是多么温顺：先转 $q_1$ 再转 $q_2$，总角度直接相加为 $q_1 + q_2$，顺序颠倒也毫无区别。刚踏入三维空间的同学，在第一次编写机械臂末端或无人机控制器时，往往会顺手写出 `pose_error = target_pose - current_pose` 这样的代码。对于三维平移位置 $p = [x, y, z]^\top \in \mathbb{R}^3$，直接相减天经地义；可一旦把减号 `-` 用在三维姿态（Orientation）上，机器人轻则走出扭曲的 S 形怪异弧线，重则在某个倾角瞬间抽搐发散。

### 1.1 身体实验：顺序一换，终点大变（三维旋转的非交换性）

请拿起桌上的手机，屏幕朝上正对着你（记为初始零位）：

1. **路径 A**：先绕水平横轴向前俯仰 $90^\circ$（手机立起、屏幕背对你），再绕竖直轴向右偏航 $90^\circ$——此时手机屏幕朝向你的**右侧**。
2. **路径 B**：回到零位，先绕竖直轴向右偏航 $90^\circ$（手机横置、屏幕仍朝天），再绕刚才的水平横轴向前俯仰 $90^\circ$——此时手机侧立、屏幕朝向你的**正前方**！

对比你在平坦地板上走路：先向东走 $3\,\text{m}$ 再向北走 $4\,\text{m}$，与先向北走 $4\,\text{m}$ 再向东走 $3\,\text{m}$，终点分毫不差（向量加法满足交换律 $p_1 + p_2 = p_2 + p_1$）。而三维有限角度旋转天生**不可交换**（$R_1 R_2 \neq R_2 R_1$），甚至把两个合法的旋转矩阵直接相加取平均 $\frac{1}{2}(R_1 + R_2)$，算出的矩阵连刚体的长度和夹角都不再保持不变（会在数学上把钢铁夹爪“压扁缩水”！例如绕 Z 轴转 $0^\circ$ 的单位阵 $I$ 与转 $180^\circ$ 的矩阵相加除以 $2$，前两维直接坍缩成了零！）。这揭示了一条基石事实：**三维刚体姿态根本不住在平坦的线性向量空间 $\mathbb{R}^3$ 里！**

### 1.2 认知隐喻：平坦桌面走路 vs 地球仪表面导航（李群流形与李代数切空间）

既然姿态不住在平坦向量空间，它究竟住在哪里？答案是**弯曲的光滑流形（Smooth Manifold）**。请把三维旋转群 $SO(3)$ 想象成一颗**弯曲的地球仪球面**，而把普通向量空间想象成一张**无限延伸的平坦桌面**：

- **为什么不能直接做矩阵减法 $R_d - R$？** 假设你站在地球仪的“北京”，目标是“纽约”。如果你直接把两地的三维地心坐标相减或取中点，这条直线会**一头扎进炙热的地幔岩浆层**，脱离地球表面！同理，对旋转矩阵直接做线性加减会脱离 $SO(3)$ 曲面，破坏刚体不变形的正交约束 $R^\top R = I$。
- **人类如何在弯曲地球上量方向、算速度？靠“脚下铺平的切平面”！** 虽然地球整体是弯的，但站在北京脚下极小范围内，地面看起来就像一张平坦的工程图纸——数学上称为该点处的**切空间（Tangent Space）**。在这张平坦的切纸上，你可以放心地画速度箭头、做向量加减法、乘控制增益 $K_p$，或者喂给神经网络做无约束回归！
- **李群（Lie Group）与李代数（Lie Algebra）的桥梁**：既有“群”的连续复合封闭性（两次旋转复合仍是旋转、必有逆旋转），本身又是光滑弯曲流形的空间，就叫**李群**（如三维旋转群 $SO(3)$、六维刚体位姿群 $SE(3)$）；它在单位元 $I$（零位姿态）处那张平坦的切空间，就叫**李代数**（记作小哥特体 $\mathfrak{so}(3)$、$\mathfrak{se}(3)$）。

```text
          李代数切平面 so(3)  (平坦三维向量空间：角速度 ω / 旋转误差向量 e_R，可自由加减与乘增益)
             +------------------------------------------+
             |            e_R = log(R^T R_d)^v          |
             |         o -------------------------> *   |
             +---------|----------------------------|---+
                       | 切点 I (单位阵)             |
                       |                            |  exp([ω]_x θ)  "把切平面直尺卷曲贴合到球面测地线"
                       |                            v
                 . - ~ ~ ~ - .               log(R)          "把球面最短圆弧展开回切平面量方向与弧长"
             . '       I       ' .
           /          / \          \
          |          R   R_d        |   <-- 李群流形 SO(3) (弯曲正交矩阵空间：只能乘法复合，严禁加减)
           \                       /
             .                 . '
               ' - . _ _ . - '
```

看懂上面这张几何全景图，你就打通了整章乃至后续四足/人形几何控制的心法：**姿态持久存储在弯曲无奇异的李群 $SO(3)$ 上，而求导、算反馈误差、做梯度优化统统通过 $\log$ 映射到平坦的李代数 $\mathfrak{so}(3)$ 上执行，算完步进增量再通过 $\exp$ 严丝合缝地卷回流形！**

---

## 2. 特殊正交群 $SO(3)$ 与五大姿态表征选型边界

### 2.1 $SO(3)$ 几何内蕴与“左乘固系、右乘体轴”黄金口诀

三维空间特殊正交群（Special Orthogonal Group）定义为所有保持向量长度不变（$R^\top R = I$）且保持右手坐标系手性不变（行列式 $\det(R) = +1$，排除镜面反射 $\det = -1$）的 $3 \times 3$ 实矩阵集合：

$$SO(3) = \left\{ R \in \mathbb{R}^{3\times 3} \;\middle|\; R^\top R = I_3,\ \det(R) = +1 \right\}$$

雖然 $R$ 有 $9$ 个矩阵元素，但正交约束 $R^\top R = I_3$ 给出了 $6$ 个独立方程（三列各自单位长度占 $3$ 个，两两正交点积为零占 $3$ 个），因此 $SO(3)$ 恰好只有 **$9 - 6 = 3$ 个自由度**，且求逆零算力开销：**$R^{-1} = R^\top$**！在机器人坐标变换中，务必刻下两条黄金铁律：

1. **矩阵的三列就是子坐标系的三根坐标轴**：设 $R_{wb} \in SO(3)$ 表示机身（Body）坐标系 $\{b\}$ 相对固定世界（World）坐标系 $\{w\}$ 的姿态，则 $R_{wb} = [\hat{x}_b\;\; \hat{y}_b\;\; \hat{z}_b]$ 的第 1、2、3 列，直接就是机身红（X）、绿（Y）、蓝（Z）三根单位轴在世界系 $\{w\}$ 下看到的投影坐标；把机身系下的局部点坐标 $p_b$ 变换到世界系下只需左乘：$p_w = R_{wb} p_b$。
2. **左乘绕固定世界轴转，右乘绕当前自身骨头轴转**（遥操作与手眼标定头号翻车点）：
   - 若要让当前姿态为 $R_{wb}$ 的刚体，绕**固定不动的世界系坐标轴**再附加旋转 $R_\Delta$，新姿态为**左乘**：$R_{\text{new}} = R_\Delta R_{wb}$。
   - 若要让刚体绕**随自身一起倾斜的当前机身坐标轴**（例如飞机机头已经昂起 $30^\circ$，此时绕机身自己的纵轴做桶滚）附加旋转 $R_\Delta$，新姿态为什么变成**右乘** $R_{\text{new}} = R_{wb} R_\Delta$？利用相似变换一行即可证毕：先把任意世界向量转回机身系（乘 $R_{wb}^{-1}$），在机身系内实施旋转 $R_\Delta$，再转回世界系（乘 $R_{wb}$），等效的世界系算子为 $R_\Delta^{(w)} = R_{wb} R_\Delta R_{wb}^{-1}$；将其左乘作用到原姿态上：

   $$R_{\text{new}} = \left(R_{wb} R_\Delta R_{wb}^{-1}\right) R_{wb} = R_{wb} R_\Delta$$

   中间的 $R_{wb}^{-1} R_{wb} = I$ 奇迹般地相互抵消，化为了极其清爽的**右乘**！

### 2.2 欧拉角万向锁、四元数双倍覆盖与 6D 连续表征

除了 $3\times 3$ 旋转矩阵，工程中还广泛使用欧拉角、单位四元数、轴角与 6D 连续旋转。只有摸透它们各自的数学暗礁，才不会在真机闭环中踩雷：

- **欧拉角的死穴——万向锁（Gimbal Lock）**：航空与 URDF 配置常用的外旋 X-Y-Z（等价于绕动轴 Z-Y-X：先偏航 Yaw $\psi$、再俯仰 Pitch $\theta$、最后横滚 Roll $\phi$）将姿态写成 $R = R_z(\psi) R_y(\theta) R_x(\phi)$。平时三根转轴张开，能合成任意方向角速度；但一旦**中间轴俯仰角 $\theta = +\frac{\pi}{2}$**（机头垂直朝天，$\cos\theta = 0,\ \sin\theta = 1$），代入三角展开立得：

  $$R_z(\psi) R_y\!\left(\frac{\pi}{2}\right) R_x(\phi) = \begin{bmatrix} 0 & \sin(\phi - \psi) & \cos(\phi - \psi) \\ 0 & \cos(\phi - \psi) & -\sin(\phi - \psi) \\ -1 & 0 & 0 \end{bmatrix}$$

  看！$\phi$ 与 $\psi$ 被死死锁在了差值 $\phi - \psi$ 同一个自由度里！物理上，外环 Z 轴与内环 X 轴在空间中完全共线重合，系统凭空丢掉了一个旋转维度；从机身角速度反解欧拉角变化率时分母出现 $\frac{1}{\cos\theta} \to \infty$，控制器瞬间除以零爆炸！
- **单位四元数 $q \in \mathbb{S}^3$ 与双倍覆盖（$q \equiv -q$）**：给定单位转轴 $\hat{\omega}$ 与转角 $\theta$，四元数用四维超球面单位向量编码旋转（实部在前记法 $q = [w, x, y, z]^\top = [\cos\frac{\theta}{2},\; \hat{\omega}^\top \sin\frac{\theta}{2}]^\top$，满足 $\|q\|_2 = 1$）。它彻底消灭了万向锁，但因为用了**半角 $\theta / 2$**，绕 $\hat{\omega}$ 转 $\theta$ 与绕反向轴 $-\hat{\omega}$ 转 $2\pi - \theta$ 代表完全相同的物理三维姿态，代入半角公式却变成 $\cos(\pi - \frac{\theta}{2}) = -\cos\frac{\theta}{2}$，即 **$-q$ 与 $+q$ 对应同一个旋转矩阵**！做球面线性插值（SLERP）或训练强化学习策略前，**若检测到点积 $q_1^\top q_2 < 0$ 而未将 $q_2$ 取反对齐到同一半球，机械臂手腕就会放着 $4^\circ$ 的近路不走，硬生生拧断线束狂转 $356^\circ$ 走长弧！**
- **神经网络输出头的救星——6D Gram-Schmidt 连续旋转表征**：拓扑学严格证明了三维旋转群 $SO(3)$ 无法无奇异、单值连续地嵌入到低于 5 维的欧氏空间中（因此回归欧拉角或未对齐四元数都会在边界处产生梯度断崖）。现代模仿学习（ACT / Diffusion Policy）与 VLA 大模型普遍采用 **6D 旋转表征（Zhou et al., CVPR 2019）**：网络直接无约束输出 6 个实数 $[a_1^\top, a_2^\top]^\top \in \mathbb{R}^6$，前向传播时用两步可微的 **Gram-Schmidt 正交归一化**即可零奇异恢复合法旋转矩阵 $R = [b_1\;\; b_2\;\; b_3] \in SO(3)$：

  $$b_1 = \frac{a_1}{\|a_1\|_2}, \qquad b_2 = \frac{a_2 - (b_1^\top a_2) b_1}{\|a_2 - (b_1^\top a_2) b_1\|_2}, \qquad b_3 = b_1 \times b_2$$

| 姿态表征方式 | 参数维度 | 万向锁奇异 | 双倍覆盖 | 典型工程定位与核心防坑准则 |
| :--- | :---: | :---: | :---: | :--- |
| **旋转矩阵 $R \in SO(3)$** | 9（含 6 约束） | 无 | 无 | 底层刚体坐标变换、雅可比与几何控制主力；多次浮点积分后需用 SVD 或 Gram-Schmidt 重正交化 |
| **单位四元数 $q \in \mathbb{S}^3$** | 4（模长=1） | 无 | **有（$q \equiv -q$）** | 状态估计（EKF）、仿真状态存储与 SLERP 插值主力；**严查半球符号与 `xyzw` / `wxyz` 顺序** |
| **欧拉角 $(\phi, \theta, \psi)$** | 3 | **有（$\theta = \pm 90^\circ$）** | $\pm\pi$ 跳变 | 仅用于人类面板读数与 URDF `<origin rpy="..."/>` 静态装配声明，**严禁用于反馈控制闭环** |
| **旋转向量 $\phi = \hat{\omega}\theta \in \mathfrak{so}(3)$** | 3 | $\theta=2\pi$ 映射奇异 | 周期多值 | 李代数局部误差计算 $e_R = \log(R^\top R_d)^\vee$、李群流形无约束迭代优化 |
| **6D 连续旋转 $[a_1, a_2]$** | 6 | 无（非共线时） | 无 | 深度学习策略网络（ACT / Diffusion / VLA）预测末端动作姿态的标准输出层 |

> **工程避坑（跨框架四元数顺序惨案）**：ROS 2、URDF、SciPy、Pinocchio 与 Isaac Lab 默认采用 **`(x, y, z, w)`**（实部 `w` 在末位）；而 MuJoCo MJCF、JAX 生态及 Eigen 构造函数 `Eigen::Quaterniond(w, x, y, z)`（注意 Eigen 内部 `.coeffs()` 数组又是 `xyzw`！）默认采用 **`(w, x, y, z)`**（实部 `w` 在首位）。未重排直接传参会把零位 `(0, 0, 0, 1)` 当成绕 Z 轴或 X 轴翻转 $180^\circ$，导致真机通电第一帧当场倒栽葱！

---

## 3. 李代数 $\mathfrak{so}(3)$、罗德里格斯指数映射与全角域对数映射

### 3.1 反对称矩阵切空间与角速度关系

为什么 $SO(3)$ 在单位阵处的切空间恰好由反对称矩阵构成？对随时间演化的正交恒等式 $R(t) R(t)^\top = I_3$ 两边求时间导数：$\dot{R} R^\top + R \dot{R}^\top = \dot{R} R^\top + (\dot{R} R^\top)^\top = 0$。这说明矩阵 $\dot{R} R^\top$ 严格满足 $A^\top = -A$！我们将三维角速度向量 $\omega = [\omega_x, \omega_y, \omega_z]^\top \in \mathbb{R}^3$ 与 $3\times 3$ **反对称矩阵（Skew-Symmetric Matrix）**一一对应，记升维尖帽算子为 $\omega^\wedge = [\omega]_\times$，降维提取算子为 $[\omega]_\times^\vee = \omega$：

$$\mathfrak{so}(3) = \left\{ [\omega]_\times = \begin{bmatrix} 0 & -\omega_z & \omega_y \\ \omega_z & 0 & -\omega_x \\ -\omega_y & \omega_x & 0 \end{bmatrix} \;\middle|\; \omega \in \mathbb{R}^3 \right\}, \qquad [\omega]_\times p = \omega \times p$$

由此直接得到旋转矩阵微分方程的两种等价形式：**$\dot{R} = [\omega_s]_\times R = R [\omega_b]_\times$**，其中 $\omega_s$ 为世界系表达的空间角速度，$\omega_b = R^\top \omega_s$ 为陀螺仪（IMU）直接测量到的机身角速度。

### 3.2 立体几何矢量分解推导罗德里格斯（Rodrigues）指数映射

给定单位旋转轴 $\hat{\omega} \in \mathbb{R}^3$（$\|\hat{\omega}\|_2 = 1$）与转角 $\theta \ge 0$（合记为旋转向量 $\phi = \hat{\omega}\theta$），如何把李代数切向量精确卷曲回 $SO(3)$ 旋转矩阵？不用死记矩阵无穷幂级数，用**三维正交矢量分解**三步即可直观证出：

```text
                  ▲ ω_hat (单位旋转轴)
                  │
                  │       v_rot (绕轴旋转 θ 后的新向量)
                  │      /
                  │     /  . -- .
                  │    / '   θ    ' .
        v_para    │   +---------------► v_perp = v - v_para = -[ω_hat]_x^2 v
      (平行轴分量, │  / \              /
       旋转中不变) │ /   \            /  ω_hat × v = [ω_hat]_x v (垂直圆平面内的等长正交伴侣！)
                  O──────+──────────+
```

任取空间向量 $v \in \mathbb{R}^3$，将其分解为平行于转轴的 $v_\parallel$ 与垂直于转轴的 $v_\perp$：
1. **平行分量在旋转中纹丝不动**：$v_\parallel = (\hat{\omega}\hat{\omega}^\top) v$；
2. **垂直分量在圆平面内旋转 $\theta$ 角**：由二重叉乘恒等式 $[\hat{\omega}]_\times^2 v = \hat{\omega} \times (\hat{\omega} \times v) = (\hat{\omega}\hat{\omega}^\top - I_3) v$，可知 $v_\perp = v - v_\parallel = -[\hat{\omega}]_\times^2 v$；而在垂直平面内，$\hat{\omega} \times v = [\hat{\omega}]_\times v$ 恰好与 $v_\perp$ 正交且等长，故圆周旋转后为 $v_{\perp,\text{rot}} = \cos\theta\, v_\perp + \sin\theta\, [\hat{\omega}]_\times v$；
3. **相加还原总向量并消去任意 $v$**：$v_{\text{rot}} = v_\parallel + \cos\theta\, v_\perp + \sin\theta\, [\hat{\omega}]_\times v = \left(I_3 + \sin\theta\,[\hat{\omega}]_\times + (1 - \cos\theta)[\hat{\omega}]_\times^2\right) v$！

这就是大名鼎鼎的**罗德里格斯（Rodrigues）指数映射公式**：

$$\exp([\hat{\omega}]_\times \theta) = I_3 + \sin\theta\,[\hat{\omega}]_\times + (1 - \cos\theta)[\hat{\omega}]_\times^2$$

若直接以未归一化的总反对称矩阵 $K = [\phi]_\times = \theta [\hat{\omega}]_\times$ 书写，则变为 $\exp(K) = I_3 + \frac{\sin\theta}{\theta} K + \frac{1 - \cos\theta}{\theta^2} K^2$。正如 [08 · 浮点误差与数值稳定](../ai-foundations/数学与数值计算专题/08-浮点误差与数值稳定.md) 所警示的，当微角 $\theta < 10^{-8}$ 时直接除以 $\theta$ 会引发 $0/0$ 精度崩溃，工程代码必须切换至偶次泰勒展开分支：

$$\frac{\sin\theta}{\theta} \approx 1 - \frac{\theta^2}{6} + \frac{\theta^4}{120}, \qquad \frac{1 - \cos\theta}{\theta^2} \approx \frac{1}{2} - \frac{\theta^2}{24} + \frac{\theta^4}{720}$$

### 3.3 全角域稳健对数映射 $\log(R)$（含微角与 $\pi$ 角奇异保护）

反过来，给定 $R \in SO(3)$，求李代数旋转向量 $\phi = \log(R)^\vee \in \mathbb{R}^3$。对罗德里格斯公式求矩阵迹 $\operatorname{tr}(R) = 3 + 0 + (1 - \cos\theta)(-2) = 1 + 2\cos\theta$，并取反对称部分 $R - R^\top = 2\sin\theta\,[\hat{\omega}]_\times$，即得一般角域（$0 < \theta < \pi$）下的**对数映射**：

$$\theta = \arccos\!\left(\operatorname{clip}\!\left(\frac{\operatorname{tr}(R) - 1}{2},\ -1,\ 1\right)\right), \qquad \log(R) = \frac{\theta}{2\sin\theta}\left(R - R^\top\right)$$

在生产级几何控制库中，必须严密补齐两端边界分支（缺一不可）：
1. **微角分支（$\theta < 10^{-8}$）**：此时 $\sin\theta \to 0$，利用极限 $\frac{\theta}{\sin\theta} \approx 1 + \frac{\theta^2}{6}$，直接返回 $\frac{1}{2}(1 + \frac{\theta^2}{6})(R - R^\top)^\vee$；
2. **半周翻转分支（$\pi - \theta < 10^{-6}$）**：当刚体恰好翻转 $180^\circ$ 时，$\sin\pi = 0$ 且 $R$ 退化为对称矩阵 $R = I_3 + 2[\hat{\omega}]_\times^2 = 2\hat{\omega}\hat{\omega}^\top - I_3$，导致反对称差 $R - R^\top = 0$ 彻底丢失轴向信息！此时必须改从对称矩阵 **$B = \frac{1}{2}(R + I_3) = \hat{\omega}\hat{\omega}^\top$** 中选取最大对角元下标 $k = \arg\max_i B_{ii}$，稳健开方求出主分量 $\hat{\omega}_k = \sqrt{B_{kk}}$，再由第 $k$ 列关系 $\hat{\omega}_j = B_{jk} / \hat{\omega}_k$ 恢复完整单位轴！

有了稳健的 $\log(R)$，任意大倾角下的**流形姿态反馈误差**就水到渠成：$e_R^{(b)} = \log(R^\top R_d)^\vee$（站在当前机身视角看，距离目标姿态 $R_d$ 还需要绕哪根轴转多少弧度）。

---

## 4. 齐次变换群 $SE(3)$、坐标变换链与手眼标定 $AX = XB$

### 4.1 齐次变换矩阵 $SE(3)$ 与零开销解析求逆

将三维旋转 $R \in SO(3)$ 与三维位置平移 $p \in \mathbb{R}^3$ 拼成 $4\times 4$ 分块矩阵，给三维点 $x$ 补齐次尾数 `1` 变成 $[x^\top, 1]^\top$，原本非线性的刚体仿射变换 $x' = R x + p$ 就彻底统一为了线性矩阵连乘——这就是**特殊欧几里得群 $SE(3)$**：

$$SE(3) = \left\{ T = \begin{bmatrix} R & p \\ 0^\top & 1 \end{bmatrix} \in \mathbb{R}^{4\times 4} \;\middle|\; R \in SO(3),\ p \in \mathbb{R}^3 \right\}, \qquad T^{-1} = \begin{bmatrix} R^\top & -R^\top p \\ 0^\top & 1 \end{bmatrix}$$

请牢记：**对 $SE(3)$ 求逆永远手写右侧的解析分块公式 $T^{-1}$，绝不要偷懒调用通用高斯消元 `np.linalg.inv(T)`**（既慢数倍，又可能让底行漂移出 `[1e-17, 0, 0, 0.9999999999999999]` 污染后续齐次链）。

相应地，六维刚体微位移切向量 $\xi = [\phi^\top, \rho^\top]^\top \in \mathbb{R}^6$（角量 $\phi = \hat{\omega}\theta \in \mathbb{R}^3$ 在前，线量 $\rho \in \mathbb{R}^3$ 在后）构成李代数 $\mathfrak{se}(3)$。其指数映射与对数映射通过左雅可比矩阵 $G(\theta)$ 及其解析逆矩阵 $G^{-1}(\theta)$ 严密互逆（当 $\theta = \|\phi\|_2 > 0,\ \hat{\omega} = \phi/\theta$ 时）：

$$\exp([\xi]_\times) = \begin{bmatrix} \exp([\phi]_\times) & J_l(\phi)\rho \\ 0^\top & 1 \end{bmatrix}, \qquad J_l(\phi) = I_3 + \frac{1 - \cos\theta}{\theta^2}[\phi]_\times + \frac{\theta - \sin\theta}{\theta^3}[\phi]_\times^2$$

$$J_l^{-1}(\phi) = I_3 - \frac{1}{2}[\phi]_\times + \left(\frac{1}{\theta^2} - \frac{1 + \cos\theta}{2\theta\sin\theta}\right)[\phi]_\times^2 \quad \Longrightarrow \quad \rho = J_l^{-1}(\phi)\,p$$

### 4.2 坐标变换链“下标消消乐”与手眼标定 $AX = XB$

在真实具身操作台上，同时存在着基座系 $\{b\}$（Base）、机械臂末端法兰系 $\{e\}$（End-effector）、腕部相机光学系 $\{c\}$（Camera）与桌面目标物体物系 $\{o\}$（Object）。只要严格养成**“左上/前下标为参考父系，右下/后下标为被描述子系”**（如 $T_{be}$ 表示末端 $\{e\}$ 在基座 $\{b\}$ 下的位姿）的命名纪律，再长的坐标变换链都只是相邻下标两两抵消的“多米诺消消乐”：

$$T_{bo} = T_{be} \, T_{ec} \, T_{co}$$

这里视觉检测模型给出物体在相机里的位姿 $T_{co}$，机械臂编码器正运动学给出法兰位姿 $T_{be}$，唯独夹在中间的**“腕部相机螺丝拧在法兰盘哪个精确位置” $X = T_{ec}$** 无法用尺子量准！怎样标定出未知的 $X \in SE(3)$？这就是经典的**眼在手上（Eye-in-Hand）手眼标定问题**：

```text
               桌面标定板 {o} (固定在桌面上纹丝不动: T_{b,o} 恒定不变！)
                    ▲                              ▲
       第 1 帧视觉   │ T_{c1, o}                    │ T_{c2, o}   第 2 帧视觉
                    │                              │
               [相机位姿 1]                    [相机位姿 2]
                    ▲                              ▲
         未知手眼 X  │ T_{e, c} = X        T_{e, c} = X │  未知手眼 X (相机刚性拧在手腕上不变)
                    │                              │
       [基座 {b}] ──┴──► [法兰位姿 1: T_{b,e1}] ───┴──► [法兰位姿 2: T_{b,e2}]
```

让机械臂带着腕部相机变换两个不同姿态观测同一块静止标定板 $\{o\}$。由于标定板在基座系下的位姿 $T_{bo}$ 两次完全相同，立即列出闭环等式：

$$T_{b,e_1} \, X \, T_{c_1, o} = T_{b,e_2} \, X \, T_{c_2, o}$$

左乘 $T_{b,e_1}^{-1}$、右乘 $T_{c_2, o}^{-1}$，令手腕相对运动为 **$A = T_{b,e_1}^{-1} T_{b,e_2}$**（编码器已知），相机观测到的相对运动为 **$B = T_{c_1, o} T_{c_2, o}^{-1}$**（视觉已知），整条坐标链瞬间化为机器人学著名的手眼方程：

$$A X = X B$$

把分块矩阵展开即得旋转解耦方程 $R_A R_X = R_X R_B \implies \log(R_A)^\vee = R_X \log(R_B)^\vee$（多采几组不同转轴姿态，用 SVD 即可一步解出 $R_X$，再代回线性最小二乘 $(R_A - I_3) p_X = R_X p_B - p_A$ 解出平移 $p_X$！）。

---

## 5. 在线仿真实验：全角域 $SO(3)/SE(3)$ 映射、SLERP 半球对齐与手眼标定求解

下面的纯 Python + `numpy` 脚本涵盖了本章所有几何算子的生产级实现，并在同一脚本内完成了三项硬核定量验证：
1. 跨越**微角（$10^{-10}\,\text{rad}$）、常规角与 $\pi$ 角奇异邻域（$\pi - 10^{-7}\,\text{rad}$）**的 $SO(3)$ / $SE(3)$ 指数与对数映射双向往返精度校验；
2. 对比四元数 SLERP **未做半球对齐（狂转 $354^\circ$ 走远路）** vs **半球点积对齐（平滑走 $6^\circ$ 短测地弧）**，以及 6D Gram-Schmidt 连续正交化；
3. 从零生成 5 组带手腕运动的合成观测，利用李代数轴向量 SVD + 线性最小二乘**闭式解出手眼标定矩阵 $A_i X = X B_i$**，还原毫米/角秒级真值！

```python
import numpy as np


def skew(v: np.ndarray) -> np.ndarray:
    """三维向量升维为 3x3 反对称矩阵 [v]_x。"""
    vx, vy, vz = float(v[0]), float(v[1]), float(v[2])
    return np.array([[0.0, -vz, vy], [vz, 0.0, -vx], [-vy, vx, 0.0]], dtype=np.float64)


def unskew(mat: np.ndarray) -> np.ndarray:
    """从 3x3 反对称矩阵提取三维向量。"""
    return np.array([mat[2, 1], mat[0, 2], mat[1, 0]], dtype=np.float64)


def so3_exp(phi: np.ndarray) -> np.ndarray:
    """李代数指数映射 so(3) -> SO(3)，带微角四阶泰勒保护。"""
    theta = float(np.linalg.norm(phi))
    K = skew(phi)
    if theta < 1e-8:
        t2 = theta * theta
        a = 1.0 - t2 / 6.0 + (t2 * t2) / 120.0
        b = 0.5 - t2 / 24.0 + (t2 * t2) / 720.0
        return np.eye(3) + a * K + b * (K @ K)
    W = K / theta
    return np.eye(3) + np.sin(theta) * W + (1.0 - np.cos(theta)) * (W @ W)


def so3_log(R: np.ndarray) -> np.ndarray:
    """李群对数映射 SO(3) -> so(3)，含 clip 防 NaN、微角近似与 pi 角对角提取。"""
    cos_th = float(np.clip((np.trace(R) - 1.0) * 0.5, -1.0, 1.0))
    theta = float(np.arccos(cos_th))
    if theta < 1e-8:
        return 0.5 * (1.0 + (theta * theta) / 6.0) * unskew(R - R.T)
    if np.pi - theta < 1e-6:
        B = 0.5 * (R + np.eye(3))
        k = int(np.argmax(np.diag(B)))
        axis = np.zeros(3, dtype=np.float64)
        axis[k] = np.sqrt(max(0.0, B[k, k]))
        for j in range(3):
            if j != k:
                axis[j] = B[j, k] / axis[k]
        axis /= np.linalg.norm(axis)
        # 用反对称残差校准符号（当 theta 略小于 pi 时保持方向一致）
        asym = unskew(R - R.T)
        if np.dot(asym, axis) < 0.0:
            axis = -axis
        return theta * axis
    return (theta / (2.0 * np.sin(theta))) * unskew(R - R.T)


def se3_exp(xi: np.ndarray) -> np.ndarray:
    """SE(3) 指数映射，输入 6 维向量 xi = [phi(3), rho(3)]。"""
    phi, rho = xi[:3], xi[3:]
    theta = float(np.linalg.norm(phi))
    K = skew(phi)
    if theta < 1e-8:
        Jl = np.eye(3) + 0.5 * K + (1.0 / 6.0) * (K @ K)
    else:
        t2, t3 = theta * theta, theta ** 3
        Jl = np.eye(3) + ((1.0 - np.cos(theta)) / t2) * K + ((theta - np.sin(theta)) / t3) * (K @ K)
    T = np.eye(4, dtype=np.float64)
    T[:3, :3] = so3_exp(phi)
    T[:3, 3] = Jl @ rho
    return T


def se3_log(T: np.ndarray) -> np.ndarray:
    """SE(3) 对数映射，返回 6 维李代数向量 xi = [phi(3), rho(3)]。"""
    phi = so3_log(T[:3, :3])
    p = T[:3, 3]
    theta = float(np.linalg.norm(phi))
    K = skew(phi)
    if theta < 1e-8:
        Jl_inv = np.eye(3) - 0.5 * K + (1.0 / 12.0) * (K @ K)
    else:
        cot_half = (1.0 + np.cos(theta)) / (2.0 * theta * np.sin(theta))
        Jl_inv = np.eye(3) - 0.5 * K + (1.0 / (theta * theta) - cot_half) * (K @ K)
    return np.concatenate([phi, Jl_inv @ p])


def se3_inv(T: np.ndarray) -> np.ndarray:
    """SE(3) 零求逆开销解析逆矩阵。"""
    R_T = T[:3, :3].T
    T_inv = np.eye(4, dtype=np.float64)
    T_inv[:3, :3] = R_T
    T_inv[:3, 3] = -R_T @ T[:3, 3]
    return T_inv


def quat_slerp_wxyz(q0: np.ndarray, q1: np.ndarray, t: float, fix_hemisphere: bool = True) -> np.ndarray:
    """单位四元数 (wxyz) 球面线性插值，演示半球符号对齐的重要性。"""
    qa = q0 / np.linalg.norm(q0)
    qb = q1 / np.linalg.norm(q1)
    dot = float(np.dot(qa, qb))
    if fix_hemisphere and dot < 0.0:
        qb = -qb
        dot = -dot
    dot = float(np.clip(dot, -1.0, 1.0))
    omega = np.arccos(dot)
    if omega < 1e-8:
        res = (1.0 - t) * qa + t * qb
        return res / np.linalg.norm(res)
    return (np.sin((1.0 - t) * omega) * qa + np.sin(t * omega) * qb) / np.sin(omega)


def rot6d_to_so3(d6: np.ndarray) -> np.ndarray:
    """6D 连续旋转表征经 Gram-Schmidt 正交化恢复合法 SO(3) 矩阵。"""
    a1, a2 = d6[:3], d6[3:]
    b1 = a1 / np.linalg.norm(a1)
    u2 = a2 - np.dot(b1, a2) * b1
    b2 = u2 / np.linalg.norm(u2)
    b3 = np.cross(b1, b2)
    return np.column_stack([b1, b2, b3])


if __name__ == "__main__":
    # === 实验 1：全角域 SO(3) / SE(3) 指数与对数往返精度核验 ===
    print("=== [实验 1] SO(3) / SE(3) 全角域往返映射精度校验 ===")
    test_cases = [
        ("超微角 1e-10 rad", np.array([1e-10, -2e-10, 0.5e-10, 0.12, -0.05, 0.30])),
        ("常规大倾角", np.array([0.65, -0.92, 1.15, -0.40, 0.25, 0.80])),
        ("近 pi 奇异翻转", np.array([0.0, np.pi - 1e-7, 0.0, 0.30, -0.10, 0.20])),
    ]
    for label, xi_gt in test_cases:
        T_mat = se3_exp(xi_gt)
        T_rec = se3_exp(se3_log(T_mat))
        err = np.linalg.norm(T_mat - T_rec)
        print(f"  {label:18s} | ||T - exp(log(T))||_F = {err:.2e}")
        assert err < 1e-7 and np.allclose(T_mat @ se3_inv(T_mat), np.eye(4), atol=1e-13)

    # === 实验 2：四元数 SLERP 双倍覆盖陷阱 vs 半球对齐 + 6D 正交恢复 ===
    q_start = np.array([1.0, 0.0, 0.0, 0.0])  # 零位
    ang_rad = np.deg2rad(6.0)
    # 故意取绕 Z 轴转 6° 四元数的负号对跖点 -q（物理姿态完全相同！）
    q_end_neg = -np.array([np.cos(ang_rad / 2.0), 0.0, 0.0, np.sin(ang_rad / 2.0)])
    q_mid_bad = quat_slerp_wxyz(q_start, q_end_neg, 0.5, fix_hemisphere=False)
    q_mid_good = quat_slerp_wxyz(q_start, q_end_neg, 0.5, fix_hemisphere=True)
    deg_bad = np.rad2deg(2.0 * np.arccos(abs(q_mid_bad[0])))
    deg_good = np.rad2deg(2.0 * np.arccos(abs(q_mid_good[0])))
    print("\n=== [实验 2] 四元数双倍覆盖 SLERP 中点(t=0.5)转角对比 ===")
    print(f"  未对齐半球 (走长弧灾难): 中点偏转 = {deg_bad:.1f}° (全程狂拧 354°!)")
    print(f"  已对齐半球 (走最短测地线): 中点偏转 = {deg_good:.1f}° (全程丝滑转 6°!)")
    assert deg_bad > 170.0 and np.isclose(deg_good, 3.0, atol=1e-6)

    R_from_noisy_6d = rot6d_to_so3(np.array([1.05, 0.12, -0.04, 0.08, 0.96, 0.21]))
    assert np.allclose(R_from_noisy_6d.T @ R_from_noisy_6d, np.eye(3), atol=1e-12)
    assert np.isclose(np.linalg.det(R_from_noisy_6d), 1.0, atol=1e-12)

    # === 实验 3：手眼标定 AX = XB 闭式求解验证 ===
    X_true = se3_exp(np.array([0.25, -0.18, 1.52, 0.045, -0.032, 0.085]))  # 真实手眼变换 T_ec
    T_bo = se3_exp(np.array([0.1, 0.2, -0.4, 0.55, 0.10, 0.02]))            # 固定桌面标定板
    poses_be = [
        se3_exp(np.array([0.2 * k, -0.3 + 0.15 * k, 0.4 * ((-1) ** k), 0.3, -0.1 * k, 0.45]))
        for k in range(6)
    ]
    A_list, B_list = [], []
    for k in range(len(poses_be) - 1):
        T_be1, T_be2 = poses_be[k], poses_be[k + 1]
        T_c1o = se3_inv(X_true) @ se3_inv(T_be1) @ T_bo
        T_c2o = se3_inv(X_true) @ se3_inv(T_be2) @ T_bo
        A_list.append(se3_inv(T_be1) @ T_be2)
        B_list.append(T_c1o @ se3_inv(T_c2o))

    # 利用 log(R_A) = R_X * log(R_B) 构造协方差矩阵 M = sum(alpha_i * beta_i^T)，经 SVD 恢复 R_X
    M_cov = sum(np.outer(so3_log(A[:3, :3]), so3_log(B[:3, :3])) for A, B in zip(A_list, B_list))
    U, _, Vt = np.linalg.svd(M_cov)
    R_X_est = U @ np.diag([1.0, 1.0, np.linalg.det(U @ Vt)]) @ Vt
    # 代入 (R_A - I) p_X = R_X p_B - p_A 线性最小二乘恢复平移 p_X
    lhs = np.vstack([A[:3, :3] - np.eye(3) for A in A_list])
    rhs = np.concatenate([R_X_est @ B[:3, 3] - A[:3, 3] for A, B in zip(A_list, B_list)])
    p_X_est, _, _, _ = np.linalg.lstsq(lhs, rhs, rcond=None)

    rot_err_deg = np.rad2deg(np.linalg.norm(so3_log(R_X_est.T @ X_true[:3, :3])))
    pos_err_mm = np.linalg.norm(p_X_est - X_true[:3, 3]) * 1000.0
    print("\n=== [实验 3] 手眼标定 AX = XB 闭式解还原精度 ===")
    print(f"  旋转标定误差 = {rot_err_deg:.3e} deg | 平移标定误差 = {pos_err_mm:.3e} mm")
    assert rot_err_deg < 1e-9 and pos_err_mm < 1e-9
    print("\n所有李群映射、SLERP 半球保护、6D 表征与手眼标定断言全部通过！")
```

运行输出：

```text
=== [实验 1] SO(3) / SE(3) 全角域往返映射精度校验 ===
  超微角 1e-10 rad      | ||T - exp(log(T))||_F = 0.00e+00
  常规大倾角              | ||T - exp(log(T))||_F = 7.85e-17
  近 pi 奇异翻转          | ||T - exp(log(T))||_F = 1.64e-09

=== [实验 2] 四元数双倍覆盖 SLERP 中点(t=0.5)转角对比 ===
  未对齐半球 (走长弧灾难): 中点偏转 = 177.0° (全程狂拧 354°!)
  已对齐半球 (走最短测地线): 中点偏转 = 3.0° (全程丝滑转 6°!)

=== [实验 3] 手眼标定 AX = XB 闭式解还原精度 ===
  旋转标定误差 = 3.660e-14 deg | 平移标定误差 = 5.615e-13 mm

所有李群映射、SLERP 半球保护、6D 表征与手眼标定断言全部通过！
```

---

## 6. 真机 / Sim-to-Real 排错速查表

| 典型故障症状 | 高概率几何/坐标根因 | 现场快速定位手段 |
| :--- | :--- | :--- |
| 仿真或控制器启动第 1 帧整机突然倒栽葱或剧烈自旋 | 四元数顺序 `xyzw` 与 `wxyz` 跨库混传 | 打印零位静止态四元数，确认实部 `1.0` 在下标 `0` 还是 `3` |
| 运行数分钟后某帧关节力矩突然全变 `NaN` 触发急停 | `so3_log` 中 $(\operatorname{tr}(R)-1)/2$ 浮点微越界 `1.0000000000000002` 未 `clip` | 全局搜索所有 `arccos` / `arcsin` 调用并加上 `np.clip(..., -1.0, 1.0)` |
| 腕部视觉抓取时相机明明看准了杯子，手伸过去却偏到反方向 | 左乘/右乘弄反，或手眼矩阵把 $T_{ec}$ 当成了逆矩阵 $T_{ce}$ 乘进坐标链 | 手写下标链 $T_{bo} = T_{be} T_{ec} T_{co}$，并用手电筒沿相机 $+Z$ 光轴照向桌面核对符号 |
| 机械臂小角度调整手腕姿态时偶尔突然拧麻花转一整圈 | 四元数插值或误差计算未检查 $q_1^\top q_2 < 0$ 双倍覆盖 | 在计算姿态残差或 SLERP 前强制执行 `if dot(q1, q2) < 0: q2 = -q2` |

---

## 7. 具身连接点：前后置知识闭环

- **线性代数与数值稳定落地物理三维空间**：你在 [01 · 向量空间与线性映射](../ai-foundations/数学与数值计算专题/01-向量空间与线性映射.md)、[03 · SVD、PCA 与降维](../ai-foundations/数学与数值计算专题/03-SVD-PCA与降维.md) 与 [08 · 浮点误差与数值稳定](../ai-foundations/数学与数值计算专题/08-浮点误差与数值稳定.md) 中打磨的正交矩阵、SVD 投影与泰勒防除零技巧，在本章凝聚成了工业级零 `NaN` 的 `so3_exp` / `so3_log` 与手眼标定求解器。
- **通往多关节旋量运动学与状态估计**：既然单次刚体运动对应一个 $SE(3)$ 指数映射，如果把 7 个串联关节的指数映射像糖葫芦一样串起来呢？下一章 [03 · 旋量正运动学（PoE）、雅可比矩阵与逆运动学求解（DLS-IK）](./03-PoE-Kinematics-and-Inverse-Kinematics.md) 将立刻揭晓现代旋量正逆运动学的优雅威力；而在 [07 · 具身状态估计与空间建图：IMU 运动学、卡尔曼滤波（EKF）与 SLAM](./07-State-Estimation-IMU-EKF-and-SLAM.md) 中，流形切空间误差 $\delta\phi \in \mathfrak{so}(3)$ 将成为误差状态卡尔曼滤波（ESKF）的数学基石。
- **通往具身策略网络输出层设计**：本章第 2.2 节推导的 **6D Gram-Schmidt 连续旋转表征**，正是 [14 · 视觉运动模仿学习：ACT 动作分块、时间集成与 Diffusion Policy](./14-Visuomotor-Imitation-ACT-and-Diffusion.md) 与 [15 · 跨本体 VLA 基座模型：OpenVLA、π₀ 流匹配动作专家与异步 RTC](./15-VLA-Foundation-Models-OpenVLA-Pi0-RTC.md) 中末端位姿动作头的行业标准写法。

---

## 8. 思考与练习

1. **左乘与右乘物理推演**：假设无人机当前姿态为 $R_{wb} \in SO(3)$（机头已向上昂起 $45^\circ$）。现在想让无人机：（a）保持当前仰角在水平面内绕世界竖直轴向左偏航 $30^\circ$；（b）绕机身自己倾斜的腹部法线轴偏转 $30^\circ$。写出这两种操作更新后的姿态矩阵表达式（设单轴基本旋转矩阵为 $R_z(30^\circ)$）。
   - **参考解析**：（a）绕固定世界系竖直 Z 轴旋转属于固系变换，应**左乘**：$R_{\text{new}}^{(a)} = R_z(30^\circ) R_{wb}$；（b）绕随身体一起倾斜的机身自身 Z 轴旋转属于体轴变换，应**右乘**：$R_{\text{new}}^{(b)} = R_{wb} R_z(30^\circ)$。
2. **正交漂移修复（SVD 投影）**：在 `1 kHz` 陀螺仪姿态积分中，若长期使用近似公式 $R_{k+1} = R_k (I + [\omega_b \Delta t]_\times)$ 更新，矩阵 $R_k$ 会逐渐偏离 $SO(3)$ 正交性（$R_k^\top R_k \neq I$）。请写出一种既精确满足指数积分、或在任意微失真矩阵 $\tilde{R}$ 上找最近合法旋转矩阵 $\min_{R \in SO(3)} \|R - \tilde{R}\|_F$ 的方法。
   - **参考解析**：一步治本法是改用李群流形积分 $R_{k+1} = R_k \exp([\omega_b \Delta t]_\times)$，从源头保持正交性；若对已轻微失真的 $\tilde{R}$ 做正交投影，可做奇异值分解 $\tilde{R} = U \Sigma V^\top$，最近的特殊正交矩阵解析解即为 $R^* = U \operatorname{diag}(1,\; 1,\; \det(U V^\top)) V^\top$。
3. **手眼标定激励充分性**：在实验 3 采集数据求解 $AX = XB$ 时，如果操作员偷懒，每次只让机械臂手腕做**纯三维平移运动**（即所有相对变换 $A_i$ 的旋转块全为单位阵 $R_{A_i} = I_3$），能否唯一标定出手眼旋转 $R_X$ 与手眼平移 $p_X$？
   - **参考解析**：完全不能！当 $R_A = I_3$ 时，刚性绑定的相机也只做纯平移（$R_B = I_3$），旋转方程退化为恒等式 $I_3 R_X = R_X I_3$，任何旋转矩阵都满足；同时平移方程 $(R_A - I_3) p_X = 0 \cdot p_X$ 左边系数矩阵全零，根本解不出 $p_X$。要唯一解出 $(R_X, p_X)$，机械臂必须至少绕**两根不平行的旋转轴**做非零姿态转动！
4. **眼在手外（Eye-to-Hand）坐标链推导**：若相机没有拧在手腕上，而是固定在实验台龙门架上（即基座到相机的变换 $X = T_{bc}$ 固定未知），标定板刚性抓在机械臂法兰末端上（法兰到标定板 $T_{eo}$ 固定不变）。移动机械臂到两个位姿 $\{1, 2\}$，写出消去 $T_{eo}$ 后的 $AX = XB$ 等价形式。
   - **参考解析**：由于标定板相对法兰固定不变（$T_{eo}$ 恒定），由 $T_{bo} = T_{be} T_{eo} = T_{bc} T_{co}$ 可得 $T_{eo} = T_{be_1}^{-1} X T_{c,o_1} = T_{be_2}^{-1} X T_{c,o_2}$。左乘 $T_{be_2}$、右乘 $T_{c,o_1}^{-1}$，即得 $(T_{be_2} T_{be_1}^{-1}) X = X (T_{c,o_2} T_{c,o_1}^{-1})$，令 $A = T_{be_2} T_{be_1}^{-1}$、$B = T_{c,o_2} T_{c,o_1}^{-1}$，依然完美化归为同一个 $AX = XB$ 求解器！

---

## 参考与延伸阅读

- Kevin M. Lynch & Frank C. Park, *Modern Robotics: Mechanics, Planning, and Control*, Cambridge University Press, 2017（第 3 章：刚体运动、$SO(3)/SE(3)$ 指数坐标与刚体变换）。
- Joan Solà, Jeremie Deray, Dinesh Atchuthan, "A micro Lie theory for state estimation in robotics," *arXiv:1812.01537*, 2018（机器人学李群与李代数切空间雅可比最透彻的入门经典）。
- Yi Zhou, Connelly Barnes, Jingwan Lu, Jimei Yang, Hao Li, "On the Continuity of Rotation Representations in Neural Networks," *CVPR*, 2019（6D Gram-Schmidt 连续旋转表征原论文）。
- Roger Y. Tsai & Reimar K. Lenz, "A New Technique for Fully Autonomous and Efficient 3D Robotics Hand/Eye Calibration," *IEEE Transactions on Robotics and Automation*, 1989（手眼标定 $AX = XB$ 奠基之作）。
