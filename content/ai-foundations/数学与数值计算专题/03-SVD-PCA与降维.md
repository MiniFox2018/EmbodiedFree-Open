# 03 · SVD、PCA 与降维

> **学习目标**：从零建立奇异值分解（$A = U\Sigma V^\top$）“正交旋转/反射 $\to$ 沿主轴缩放 $\to$ 正交旋转/反射”的终极几何图景，掌握外积展开与 Eckart–Young 最优低秩逼近定理、Moore–Penrose 伪逆严格推导及主成分分析（PCA）最大方差与最小重建误差等价性；认清线性子空间在弯曲流形上的失效边界，并用 NumPy 实现深度相机三维点云局部平面法向量估计与机械臂桌面抓取姿态对齐。

> **前置建议**：先修 [01 · 向量空间与线性映射](./01-向量空间与线性映射.md) 与 [02 · 矩阵变换与线性系统](./02-矩阵变换与线性系统.md)，熟悉正交矩阵保长保角、实对称矩阵特征分解与最小二乘几何；后续可衔接 [05 · 特征工程、评估与无监督学习](../05-特征工程-评估与无监督学习.md) 与 [10 · 几何深度与三维表示](../感知与多模态专题/10-几何深度与三维表示.md)。

---

## 1. 奇异值分解（SVD）的终极几何图景：线性代数的皇冠

### 1.1 为什么特征值分解不够用？长方形矩阵与非正交困境

在上一章中，特征值分解 $A = V \Lambda V^{-1}$ 让我们领略了“沿不变主轴纯粹伸缩”的简洁之美。但一旦走出象牙塔进入真实的机器学习与机器人战场，特征值分解立刻撞上两堵无法逾越的硬墙：

1. **绝大多数现实矩阵根本不是方阵**：包含 $n = 10000$ 个样本、$d = 64$ 维特征的数据表 $X \in \mathbb{R}^{10000 \times 64}$，或是 7 自由度冗余机械臂雅可比 $J \in \mathbb{R}^{6 \times 7}$，连特征多项式 $\det(A - \lambda I)$ 都无法书写！
2. **即便对于方阵，特征向量也常常缺席或斜交**：剪切阵缺特征向量，非对称阵的特征基彼此斜交（不保长也不保角）。

为了彻底打破这一僵局，数学家提出了一个极其大胆的设想：**既然在输入空间和输出空间强求用“同一组基”常常办不到，那我们干脆在输入空间 $\mathbb{R}^d$ 挑一组完美垂直的标准正交基 $\{v_1, \dots, v_d\}$，同时在输出空间 $\mathbb{R}^m$ 挑另一组完美垂直的标准正交基 $\{u_1, \dots, u_m\}$，让矩阵 $A$ 把每一根输入正交轴干干净净地映射成输出正交轴的标量倍数！**

令人震撼的结论是——**宇宙间任意形状、任意秩的实矩阵 $A \in \mathbb{R}^{m \times d}$，无一例外都存在这样的分解**，这就是被誉为“线性代数皇冠”的**奇异值分解（Singular Value Decomposition, SVD）**：

$$A = U \Sigma V^\top, \qquad A v_i = \sigma_i u_i \quad (i = 1, \dots, \min(m, d))$$

逐个符号拆解它的物理与几何构件（记 $q = \min(m, d)$）：

- $V = \begin{bmatrix} v_1 & \cdots & v_d \end{bmatrix} \in \mathbb{R}^{d \times d}$：**右奇异向量正交矩阵**（满足 $V^\top V = I_d$），定义了输入空间中相互垂直的主方向；
- $U = \begin{bmatrix} u_1 & \cdots & u_m \end{bmatrix} \in \mathbb{R}^{m \times m}$：**左奇异向量正交矩阵**（满足 $U^\top U = I_m$），定义了输出空间中相互垂直的着陆主方向；
- $\Sigma \in \mathbb{R}^{m \times d}$：除主对角线外全为 $0$ 的**矩形缩放矩阵**，对角线上按从大到小排列着非负实数 $\sigma_1 \ge \sigma_2 \ge \cdots \ge \sigma_q \ge 0$，称为 $A$ 的**奇异值（Singular Values）**。非零奇异值的个数 $r$ 精确等于矩阵的秩 $\operatorname{rank}(A)$！

（工程计算中常省去与零奇异值相乘的冗余零行列，写成**紧凑型 Reduced SVD**：$U_q \in \mathbb{R}^{m \times q}, \operatorname{diag}(\sigma) \in \mathbb{R}^{q \times q}, V_q^\top \in \mathbb{R}^{q \times d}$，对应 NumPy 的 `full_matrices=False`。）

### 1.2 三幕几何芭蕾：旋转 $\to$ 沿轴缩放 $\to$ 再旋转

将任意输入列向量 $x \in \mathbb{R}^d$ 代入 $y = A x = U (\Sigma (V^\top x))$，从右向左看，**世间一切复杂的线性矩阵变换，本质上都只是三步极其纯粹的基础几何动作串联**：

1. **第一幕（输入空间正交对齐，$x' = V^\top x$）**：正交矩阵 $V^\top$ 不改变向量任何长度与夹角，仅把输入空间旋转（若 $\det V = -1$ 则含一次镜面反射），使原本斜向的主输入轴 $\{v_i\}$ 精准对齐到标准坐标轴上；
2. **第二幕（沿坐标轴独立伸缩与升降维，$x'' = \Sigma x'$）**：对第 $i$ 根坐标轴分量单独乘以非负放大倍数 $\sigma_i$（若 $\sigma_i = 0$ 则将该维度彻底拍扁归零，若 $m \neq d$ 则同步补零升维或截断降维）——单位圆球在此刻被均匀拉成一只轴对齐的**超椭球**，各半轴长恰为 $\sigma_i$；
3. **第三幕（输出空间正交摆放，$y = U x''$）**：正交矩阵 $U$ 将这只轴对齐超椭球在输出空间 $\mathbb{R}^m$ 中做最后一次保长旋转（或含反射），稳稳摆放到最终朝向 $\{u_i\}$！

### 1.3 长方形矩阵完整手算演练与四个基本子空间大一统

**手算验证（$2 \times 3$ 矩形矩阵）**：求 $A = \begin{bmatrix} 3 & 2 & 2 \\ 2 & 3 & -2 \end{bmatrix}$ 的奇异值与正交主方向。
由 $A = U \Sigma V^\top$ 可知，$A A^\top = U (\Sigma \Sigma^\top) U^\top$ 是 $2 \times 2$ 实对称半正定矩阵，其特征值恰为 $\sigma_i^2$：

$$A A^\top = \begin{bmatrix} 3 & 2 & 2 \\ 2 & 3 & -2 \end{bmatrix} \begin{bmatrix} 3 & 2 \\ 2 & 3 \\ 2 & -2 \end{bmatrix} = \begin{bmatrix} 17 & 8 \\ 8 & 17 \end{bmatrix}$$

解特征方程 $(17 - \lambda)^2 - 64 = 0 \implies 17 - \lambda = \pm 8$，立得 $\lambda_1 = 25, \lambda_2 = 9$！开平方即得两个精确整数奇异值：**$\sigma_1 = 5, \sigma_2 = 3$**！对应单位左奇异向量为 $u_1 = \frac{1}{\sqrt{2}}\begin{bmatrix} 1 \\ 1 \end{bmatrix}, u_2 = \frac{1}{\sqrt{2}}\begin{bmatrix} 1 \\ -1 \end{bmatrix}$；再由 $v_i = \frac{1}{\sigma_i} A^\top u_i$ 算得前两个右奇异向量 $v_1 = \frac{1}{\sqrt{2}}\begin{bmatrix} 1 & 1 & 0 \end{bmatrix}^\top$、$v_2 = \frac{1}{3\sqrt{2}}\begin{bmatrix} 1 & -1 & 4 \end{bmatrix}^\top$，最后补齐与 $v_1, v_2$ 垂直的第 3 个单位右奇异向量 $v_3 = \frac{1}{3}\begin{bmatrix} 2 & -2 & -1 \end{bmatrix}^\top$（它满足 $A v_3 = \mathbf{0}$，正是第 01 章苦苦追寻的**零空间标准正交基**！）。

> **数值工程铁律**：手算小矩阵时借用 $A^\top A$ 或 $A A^\top$ 非常直观，但写代码时**永远直接调用 `np.linalg.svd(A)`**（底层采用 Golub–Kahan 双对角化 QR 迭代），切忌先算 `A.T @ A` 再调 `eigh`——因为那会把条件数平方，直接抹杀小于 $\sqrt{\epsilon_{\text{mach}}} \approx 10^{-8}$ 的微小奇异值！同时务必留意 `U, s, Vt = np.linalg.svd(A)` 返回的第 3 项**已经是转置后的 $V^\top$**！

```python
import numpy as np

# 2x3 长方形矩阵：手算奇异值精确为 5 和 3
A = np.array([
    [3.0, 2.0,  2.0],
    [2.0, 3.0, -2.0],
])

U, s, Vt = np.linalg.svd(A, full_matrices=True)
Sigma_full = np.zeros_like(A)
np.fill_diagonal(Sigma_full, s)

print("奇异值数组 s:", np.round(s, 6))
print(f"完整重构误差 ||U @ Sigma @ Vt - A||_F: {np.linalg.norm(U @ Sigma_full @ Vt - A):.2e}")
print("验证主映射关系 A @ v_1 == s_1 * u_1:", np.allclose(A @ Vt[0], s[0] * U[:, 0]))
print("验证第 3 右奇异向量落在零空间 A @ v_3 == 0:", np.allclose(A @ Vt[2], np.zeros(2)))
```

运行输出：

```text
奇异值数组 s: [5. 3.]
完整重构误差 ||U @ Sigma @ Vt - A||_F: 8.88e-16
验证主映射关系 A @ v_1 == s_1 * u_1: True
验证第 3 右奇异向量落在零空间 A @ v_3 == 0: True
```

### 1.4 奇异值谱的六大核心度量与四个基本子空间标准基

一旦完成 $A = U \Sigma V^\top$（秩为 $r$），不仅矩阵的所有范数与稳定性指标瞬间透明，第 01 章讲过的**四个基本子空间**也同时获得了最完美的标准正交基：

- **列空间 $\mathcal{C}(A)$ 标准正交基**：$U$ 的前 $r$ 列 $\{u_1, \dots, u_r\}$；**左零空间 $\mathcal{N}(A^\top)$ 标准正交基**：$U$ 的后 $m - r$ 列；
- **行空间 $\mathcal{C}(A^\top)$ 标准正交基**：$V$ 的前 $r$ 列 $\{v_1, \dots, v_r\}$；**零空间 $\mathcal{N}(A)$ 标准正交基**：$V$ 的后 $d - r$ 列。

| 矩阵核心指标 | 奇异值谱闭式表达 | 机器学习与控制工程核心用途 |
| :--- | :--- | :--- |
| **精确秩 / 数值秩** | 非零（或大于相对噪声容差 $\tau$）的 $\sigma_i$ 个数 | 判定独立特征维数与机构运动学有效自由度 |
| **谱范数 $\|A\|_2$** | 最大奇异值 $\sigma_1$ | 单层神经网络最大向量放大倍率（Lipschitz 常数上界） |
| **Frobenius 范数 $\|A\|_F$** | $\sqrt{\sigma_1^2 + \sigma_2^2 + \cdots + \sigma_r^2}$ | 权重衰减正则与矩阵整体重建误差度量 |
| **核范数 $\|A\|_*$** | $\sigma_1 + \sigma_2 + \cdots + \sigma_r$ | 推荐矩阵补全与低秩恢复中秩函数的紧凸松弛替代 |
| **方阵体积缩放 $|\det A|$** | $\prod_{i=1}^n \sigma_i$ | 概率流模型（Normalizing Flows）雅可比体积变换率 |
| **二范数条件数 $\kappa_2(A)$** | $\sigma_1 / \sigma_{\min}$ | 诊断线性求解与机械臂奇异位形的病态敏感度 |

---

## 2. 外积展开与 Eckart–Young 最优低秩逼近：抓取主干能量

### 2.1 秩一薄片叠加与 Eckart–Young–Mirsky 定理

如果把矩阵乘法 $U \Sigma V^\top$ 按列乘行（外积）拆开，任何秩为 $r$ 的矩阵 $A \in \mathbb{R}^{m \times d}$ 都等于 $r$ 张**秩为 1 的外积薄片**按奇异值权重从重到轻层层叠放：

$$A = \sum_{i=1}^r \sigma_i u_i v_i^\top$$

这里产生了一个价值连城的工程问题：**如果内存或通信带宽只允许我们保留秩不超过 $k$（$k < r$）的近似矩阵，怎么近似才能让失真误差最小？**

**Eckart–Young–Mirsky 定理**给出了最干脆的全局最优答案：不需要任何复杂搜索，直接保留前 $k$ 个最大奇异值对应的外积项、砍掉后面所有小项得到截断矩阵 $A_k = \sum_{i=1}^k \sigma_i u_i v_i^\top$，它在谱范数（最大单方向误差）与 Frobenius 范数（全体元素平方和开方，即 $\|M\|_F = \sqrt{\sum_{i,j} M_{ij}^2} = \sqrt{\sum_i \sigma_i^2}$）两种标尺下，**同时达到所有秩 $\le k$ 矩阵中的理论最小误差**：

$$\|A - A_k\|_2 = \sigma_{k+1}, \qquad \|A - A_k\|_F = \sqrt{\sum_{i=k+1}^r \sigma_i^2}, \qquad E_k = \frac{\sum_{i=1}^k \sigma_i^2}{\sum_{i=1}^r \sigma_i^2}$$

其中 $E_k \in [0, 1]$ 称为前 $k$ 项的**累计保留能量比**。在存储账本上，原稠密矩阵需存 $m d$ 个浮点数，而改存低秩三元组 $(U_k, \sigma_k, V_k^\top)$ 仅需 $k(m + d + 1)$ 个数（当 $k \ll \min(m, d)$ 时大幅压缩体积，同时若信号集中在低秩结构而高斯白噪声均匀洒满全部维度，截断小奇异值还能顺带实现**低秩去噪**）。

**手算验证**：对三阶对角矩阵 $D = \operatorname{diag}(5, 3, 1)$，总平方能量为 $5^2 + 3^2 + 1^2 = 35$。
- 取 $k = 1$（只留 $5$）：谱误差为 $\sigma_2 = 3$，Frobenius 误差为 $\sqrt{3^2 + 1^2} = \sqrt{10} \approx 3.1623$，保留能量比 $25 / 35 \approx 71.43\%$；
- 取 $k = 2$（留 $5, 3$）：谱误差与 Frobenius 误差均为 $\sigma_3 = 1$，保留能量比跃升至 $(25 + 9) / 35 = 34 / 35 \approx 97.14\%$！

### 2.2 谱间隙低秩去噪与幂迭代主方向快速追踪

为什么截断 SVD 能在压缩数据的同时滤除传感器噪声？在触觉阵列或空间流场采集中，底层物理规律往往只由少数几个时空模态主导（集中在前 $k$ 个大奇异值上），而电子热噪声则像胡椒粉一样均匀洒满全部维度（形成一长串平缓微小的奇异值尾巴）。在奇异值陡然断崖下跌的**谱间隙（Spectral Gap）**处果断截断，就能在保留主信号的同时把高维白噪声一扫而空！

此外，当矩阵规模巨大且只需提取最大奇异值 $\sigma_1$（如深度学习谱归一化层）时，无需调用 $O(m d \min(m, d))$ 的完整 SVD，只需从随机高斯初值出发交替执行矩阵-向量乘积**幂迭代（Power Iteration）**：

$$v^{(t+1)} = \frac{A^\top (A v^{(t)})}{\|A^\top (A v^{(t)})\|_2}$$

注意不要显式算出稠密的 $A^\top A$，而是分两步算 `A.T @ (A @ v)`！当 $\sigma_1 > \sigma_2$ 且随机初值在 $v_1$ 上有非零投影时，高次幂 $(\sigma_2 / \sigma_1)^{2t} \to 0$ 会指数级淘汰次要方向（唯一反例是初值恰好与 $v_1$ 严格垂直，如在 $\operatorname{diag}(2, 1)$ 上误取 $v^{(0)} = \begin{bmatrix} 0 & 1 \end{bmatrix}^\top$ 会永久卡在次方向，因此工程上总采用随机高斯初始化）：

```python
import numpy as np

# 合成 40x30 阵列式触觉传感器时空信号（真实物理压力波为秩-2 结构，叠加高斯热噪声）
rng = np.random.default_rng(7)
t = np.linspace(0.0, 2.0 * np.pi, 40)
x = np.linspace(0.0, np.pi, 30)
clean_signal = 4.0 * np.outer(np.sin(t), np.sin(x)) + 2.0 * np.outer(np.cos(2 * t), np.sin(2 * x))
noisy_obs = clean_signal + rng.normal(0.0, 0.35, size=clean_signal.shape)

# 1. 观察奇异值谱间隙并执行秩-2 截断去噪
U_s, s_s, Vt_s = np.linalg.svd(noisy_obs, full_matrices=False)
denoised = (U_s[:, :2] * s_s[:2]) @ Vt_s[:2]
err_before = np.linalg.norm(noisy_obs - clean_signal, ord="fro")
err_after = np.linalg.norm(denoised - clean_signal, ord="fro")
m, d = clean_signal.shape
print(f"前 5 个奇异值谱: {np.round(s_s[:5], 2)} (k=2 后出现断崖式谱间隙!)")
print(f"去噪前总误差: {err_before:.3f} -> 秩-2 去噪后总误差: {err_after:.3f}")
print(f"存储浮点数对比: 原矩阵 {m * d} 个 vs 低秩因子 {2 * (m + d + 1)} 个")

# 2. 幂迭代法免完整分解快速提取主奇异值 sigma_1
v = rng.normal(size=d)
v /= np.linalg.norm(v)
for _ in range(30):
    v = noisy_obs.T @ (noisy_obs @ v)
    v /= np.linalg.norm(v)
print(f"幂迭代主奇异值: {np.linalg.norm(noisy_obs @ v):.6f} vs 完整 SVD s[0]: {s_s[0]:.6f}")
```

运行输出：

```text
前 5 个奇异值谱: [66.59 34.65  3.62  3.3   3.14] (k=2 后出现断崖式谱间隙!)
去噪前总误差: 11.597 -> 秩-2 去噪后总误差: 4.294
存储浮点数对比: 原矩阵 1200 个 vs 低秩因子 142 个
幂迭代主奇异值: 66.593282 vs 完整 SVD s[0]: 66.593282
```

---

## 3. Moore–Penrose 伪逆推导：奇异与超定/欠定系统的统一终极解

### 3.1 双重最优准则：既要残差最小，又要自身模长最省

面对一个既可能没有精确解（方程互相矛盾，$b \notin \mathcal{C}(A)$）、又可能解不唯一（存在非平凡零空间，$\dim\mathcal{N}(A) > 0$）的任意病态或矩形方程 $Ax = b$，什么才叫最公平、最省能量的“标准最优解”？数学与控制工程共同约定了两层递进铁律：

1. **第一优先级（最小二乘）**：在所有 $x \in \mathbb{R}^d$ 中，先把拟合误差 $\|Ax - b\|_2$ 压到最小；
2. **第二优先级（最小范数）**：如果让误差达到最小的候选解有无穷多个（相差零空间向量），从中挑出**自身欧氏模长 $\|x\|_2$ 最短**（对应关节总转动动能最小！）的那唯一一个解 $x^+$。

### 3.2 三步透明推导 $A^+ = V \Sigma^+ U^\top$

利用正交矩阵保长性质（对任意正交阵 $Q$ 恒有 $\|Qz\|_2 = \|z\|_2$），我们只需三行代数就能亲手把伪逆公式推出来！令正交换基变量 $y = V^\top x$（故 $\|x\|_2 = \|y\|_2$）及 $c = U^\top b$，残差平方完美解耦为独立平方和：

$$\|Ax - b\|_2^2 = \|U \Sigma V^\top x - b\|_2^2 = \|\Sigma y - U^\top b\|_2^2 = \sum_{i=1}^r (\sigma_i y_i - c_i)^2 + \sum_{i=r+1}^m c_i^2$$

请仔细凝视右边这两组求和项——真相一目了然：

- 后一项 $\sum_{i=r+1}^m c_i^2$ 根本不含未知数 $y$，它是 $b$ 垂直于列空间的不可消除残差底数；
- 前 $r$ 项（对应非零奇异值 $\sigma_i > 0$）要让平方和最小（归零），必须且只需令 **$y_i = \frac{c_i}{\sigma_i}$**；
- 至于后 $d - r$ 个零奇异值方向的分量 $y_{r+1}, \dots, y_d$，它们乘以 $0$ 后根本没有出现在残差式里（取任何实数都不影响误差）！但为了满足第二优先级让 $\|x\|_2^2 = \sum_{i=1}^d y_i^2$ 最小，**必须令 $y_{r+1} = \cdots = y_d = 0$**！

代回 $x^+ = V y$，即得大名鼎鼎的 **Moore–Penrose 伪逆（Pseudoinverse）**公式：

$$A^+ = V \Sigma^+ U^\top = \sum_{i=1}^r \frac{1}{\sigma_i} v_i u_i^\top$$

其中 $\Sigma^+ \in \mathbb{R}^{d \times m}$ 是把 $\Sigma$ 转置后，将**非零奇异值取倒数 $1/\sigma_i$、零奇异值依然保持为 $0$** 得到的矩形对角阵（对比第 02 章：硬截断伪逆对大于阈值 $\tau$ 的方向取 $1/\sigma_i$，而阻尼最小二乘则用平滑滤波因子 $\frac{\sigma_i}{\sigma_i^2 + \lambda^2}$ 抑制近零奇异值倒数爆炸）。

用 $A = U \Sigma V^\top$ 与 $A^+ = V \Sigma^+ U^\top$ 直接相乘，还能瞬间看穿 **Moore–Penrose 四条代数公理**背后的子空间正交投影真容：

- $A A^+ = U_r U_r^\top$：正是向**列空间 $\mathcal{C}(A)$** 的对称幂等正交投影矩阵（因而 $(A A^+)^\top = A A^+$ 且 $A A^+ A = A$）！
- $A^+ A = V_r V_r^\top$：正是向**行空间 $\mathcal{C}(A^\top)$** 的正交投影矩阵（因而 $(A^+ A)^\top = A^+ A$ 且 $A^+ A A^+ = A^+$），而它的正交补 $I_d - A^+ A$ 恰恰就是我们在 [01 · 向量空间与线性映射](./01-向量空间与线性映射.md) 第 6 节操控冗余机械臂避障所用的**零空间投影算子**！至此，前三章的几何拼图严丝合缝地闭合成一个整体。

**手算验证（$2 \times 2$ 秩亏矩阵）**：求奇异矩阵 $A = \begin{bmatrix} 1 & 2 \\ 2 & 4 \end{bmatrix}$ 的伪逆。观察知 $A = \begin{bmatrix} 1 \\ 2 \end{bmatrix} \begin{bmatrix} 1 & 2 \end{bmatrix}$，令单位向量 $u_1 = v_1 = \frac{1}{\sqrt{5}}\begin{bmatrix} 1 \\ 2 \end{bmatrix}$，则 $A = 5 u_1 v_1^\top$（唯一非零奇异值 $\sigma_1 = 5$，$\sigma_2 = 0$）。套用外积公式一步算出：

$$A^+ = \frac{1}{5} v_1 u_1^\top = \frac{1}{5} \cdot \frac{1}{5} \begin{bmatrix} 1 \\ 2 \end{bmatrix} \begin{bmatrix} 1 & 2 \end{bmatrix} = \frac{1}{25} \begin{bmatrix} 1 & 2 \\ 2 & 4 \end{bmatrix} = \begin{bmatrix} 0.04 & 0.08 \\ 0.08 & 0.16 \end{bmatrix}$$

若右端目标 $b = \begin{bmatrix} 3 \\ 4 \end{bmatrix}$，直接相乘得最小范数最小二乘解 $x^+ = A^+ b = \begin{bmatrix} 0.44 \\ 0.88 \end{bmatrix}$！下面用 NumPy 同步核验第 2、3 节的全部手算结论：

```python
import numpy as np


def pinv_via_svd(M: np.ndarray, rcond: float = 1e-12) -> np.ndarray:
    """基于紧凑 SVD 手写 Moore-Penrose 伪逆 M^+ = V @ Sigma^+ @ U^T。"""
    M = np.asarray(M, dtype=float)
    U_r, s_r, Vt_r = np.linalg.svd(M, full_matrices=False)
    cutoff = rcond * (s_r[0] if s_r.size > 0 else 0.0)
    s_inv = np.zeros_like(s_r)
    keep = s_r > cutoff
    s_inv[keep] = 1.0 / s_r[keep]  # 仅对显著非零奇异值取倒数，严防 0 除爆炸
    return (Vt_r.T * s_inv) @ U_r.T


# 1. 验证 Eckart-Young 低秩逼近误差定理: diag(5, 3, 1)
D = np.diag([5.0, 3.0, 1.0])
Ud, sd, Vtd = np.linalg.svd(D, full_matrices=False)
for k in (1, 2):
    Dk = (Ud[:, :k] * sd[:k]) @ Vtd[:k]
    err_2 = np.linalg.norm(D - Dk, ord=2)
    err_fro = np.linalg.norm(D - Dk, ord="fro")
    energy = np.sum(sd[:k] ** 2) / np.sum(sd ** 2)
    print(f"Rank-{k}: 谱误差={err_2:.4f}, Fro误差={err_fro:.4f}, 累计能量比={energy:.2%}")

# 2. 验证秩亏矩阵 [[1, 2], [2, 4]] 的手算伪逆与最小范数最小二乘解
A_sing = np.array([[1.0, 2.0], [2.0, 4.0]])
A_pinv = pinv_via_svd(A_sing)
b_target = np.array([3.0, 4.0])
x_min_ls = A_pinv @ b_target
orth_err = np.linalg.norm(A_sing.T @ (A_sing @ x_min_ls - b_target))
print("手写 SVD 伪逆 A^+:\n", np.round(A_pinv, 4))
print(f"最小范数最小二乘解 x^+ = {np.round(x_min_ls, 4)}, 残差正交误差 = {orth_err:.2e}")
```

运行输出：

```text
Rank-1: 谱误差=3.0000, Fro误差=3.1623, 累计能量比=71.43%
Rank-2: 谱误差=1.0000, Fro误差=1.0000, 累计能量比=97.14%
手写 SVD 伪逆 A^+:
 [[0.04 0.08]
 [0.08 0.16]]
最小范数最小二乘解 x^+ = [0.44 0.88], 残差正交误差 = 7.94e-15
```

---

## 4. 主成分分析（PCA）：最大方差与最小重建误差的双重交响

### 4.1 为什么要先减去均值中心化？协方差与 SVD 的血脉合一

设数据集矩阵 $X \in \mathbb{R}^{n \times d}$ 每行存放一个 $d$ 维样本（共 $n \ge 2$ 个样本）。我们希望找出一组低维正交坐标轴（$k < d$），把高维数据云投影上去后尽可能保留原始样本之间的区分差异。

第一步为什么**必须先计算样本均值 $\mu = \frac{1}{n} \sum_{i=1}^n x_i$ 并做平移中心化 $X_c = X - \mathbf{1}\mu^\top$**？想象天空中悬着一团远离地面原点的细长雪茄状蜂群：如果你不把坐标原点挪到蜂群中心就直接做过原点的直线投影，第一主轴就会傻乎乎地指向“地面原点到蜂群中心的连线”，而根本反映不出蜂群自身沿着哪个方向伸展！

将原点移至数据中心后，任取一根单位投影轴 $w \in \mathbb{R}^d$（$\|w\|_2 = 1$），所有中心化样本投影到该轴上的坐标得分为列向量 $z = X_c w \in \mathbb{R}^n$（均值仍为 $0$）。这组投影得分的无偏样本方差为：

$$s^2(w) = \frac{1}{n - 1} \|X_c w\|_2^2 = w^\top \left(\frac{1}{n - 1} X_c^\top X_c\right) w = w^\top C w$$

其中 $C = \frac{1}{n - 1} X_c^\top X_c \in \mathbb{R}^{d \times d}$ 正是**样本协方差矩阵**！现在直接对中心化数据矩阵做紧凑 SVD：$X_c = U \Sigma V^\top$，代入协方差定义立得惊人关联：

$$C = \frac{1}{n - 1} V \Sigma^\top \Sigma V^\top \quad \Longrightarrow \quad C v_i = \left(\frac{\sigma_i^2}{n - 1}\right) v_i$$

一切瞬间豁然开朗：

1. **主成分方向（Principal Axes）**：无需显式计算协方差阵 $C$，$X_c$ 的前 $k$ 个**右奇异向量** $V_k = \begin{bmatrix} v_1 & \cdots & v_k \end{bmatrix}$ 直接就是使投影方差依次最大的正交主轴！
2. **主成分方差与解释方差比**：第 $i$ 主轴上的样本方差精确等于 $\lambda_i = \frac{\sigma_i^2}{n - 1}$，第 $i$ 主成分解释方差占比为 $\frac{\lambda_i}{\sum_j \lambda_j} = \frac{\sigma_i^2}{\sum_j \sigma_j^2}$；
3. **最大方差 $\equiv$ 最小重建误差**：对每个中心化样本 $x_{c,i}$，由正交投影勾股定理 $\|x_{c,i}\|_2^2 = \|V_k^\top x_{c,i}\|_2^2 + \|x_{c,i} - V_k V_k^\top x_{c,i}\|_2^2$ 可知，总长度平方固定时，**让投影坐标方差最大，百分之百等价于让正交投影丢失的残差平方和最小**！降维编码为 $Z = X_c V_k$，近似逆重构只需乘回转置并加回均值：$\widehat{X} = Z V_k^\top + \mathbf{1}\mu^\top$。

### 4.2 极简手算闭环与防“数据泄漏”铁律

**手算验证（$3 \times 2$ 样本表）**：设训练集包含 3 个二维样本 $(1, 2), (2, 3), (3, 4)$。
1. **中心化**：均值 $\mu = \begin{bmatrix} 2 & 3 \end{bmatrix}^\top$，减去均值后 $X_c = \begin{bmatrix} -1 & -1 \\ 0 & 0 \\ 1 & 1 \end{bmatrix}$；
2. **求协方差与主轴**：$C = \frac{1}{3 - 1} X_c^\top X_c = \frac{1}{2} \begin{bmatrix} 2 & 2 \\ 2 & 2 \end{bmatrix} = \begin{bmatrix} 1 & 1 \\ 1 & 1 \end{bmatrix}$，特征值为 $\lambda_1 = 2$（解释 $100\%$ 方差，主轴 $v_1 = \frac{1}{\sqrt{2}}\begin{bmatrix} 1 \\ 1 \end{bmatrix}$）与 $\lambda_2 = 0$。

在机器学习工程流水线中，使用 PCA 有三条生死攸关的口径与边界：
- **重建均方误差（MSE）与丢弃特征值之和的换算口径**：总残差平方和 $\|X_c - Z V_k^\top\|_F^2 = \sum_{i=k+1}^q \sigma_i^2 = (n - 1)\sum_{i=k+1}^d \lambda_i$；若按全部 $n d$ 个矩阵元素求平均 MSE，必须除以 $nd$ 得到 $\operatorname{MSE} = \frac{n - 1}{n d} \sum_{i=k+1}^d \lambda_i$，切勿将未归一化的丢弃特征值之和直接当成逐元素均方误差。
- **白化变换（Whitening）的双刃剑**：在主成分得分 $Z$ 后进一步除以各轴标准差 $Z_{\text{white}} = Z \operatorname{diag}(\lambda_1^{-1/2}, \dots, \lambda_k^{-1/2})$，能把细长的数据椭球拉成协方差为 $I_k$ 的各向同性标准球（常用于独立成分分析预处理）；但当尾部 $\lambda_i$ 很小时，$\lambda_i^{-1/2}$ 会剧烈放大高频底噪，必须加正则平滑 $\frac{1}{\sqrt{\lambda_i + \epsilon}}$。
- **严禁测试集数据泄漏与盲目除标准差**：均值 $\mu_{\text{train}}$ 与主轴 $V_k$ **只能在训练集上 `fit` 拟合**，验证/测试集只准调用 `transform`；不同物理单位混排时需先按训练集标准差标准化，但若各列共享**同一几何空间物理单位**（如下一节的三维点云米制坐标 $x, y, z$），则**绝对不能除标准差**，否则真实几何形状与法向倾角将被彻底扭曲！

---

## 5. 线性子空间的失效边界与流形降维全景

### 5.1 刚性平板投影何时失灵？同心圆与核 PCA 破局

PCA 的几何本质是用一块**平直刚性超平面**去逼近数据云。这套线性与二阶协方差假设在三类真实场景下会正面失效：

1. **非线性弯曲流形混叠**：当数据分布在弯曲的瑞士卷、机械臂环形关节空间或二维同心圆环上时，没有任何一条直线能把内圈和外圈分开；
2. **方差大小不等于任务判别力**：假如有两片面对面紧贴的薄煎饼（分类边界在垂直厚度方向，间距极小；饼面直径很大全是无关噪声），PCA 保留前 $99\%$ 最大方差恰恰切掉了唯一能区分两张饼的厚度方向！
3. **平方误差畏惧极端离群点**：深度相机偶尔飞出一个数米外的多路径反射噪点，其距离平方会剧烈拉偏均值与主轴（工程中需配合距离阈值滤波或 RANSAC 鲁棒拟合）。

面对同心圆这类非线性结构，**核主成分分析（Kernel PCA）**通过核函数（如高斯径向基核 $K_{ij} = \exp(-\gamma \|x_i - x_j\|_2^2)$）隐式将数据映射到高维特征空间，在核矩阵中心化 $K_c = K - \frac{1}{n}\mathbf{1}\mathbf{1}^\top K - \frac{1}{n} K \mathbf{1}\mathbf{1}^\top + \frac{1}{n^2}(\mathbf{1}^\top K \mathbf{1})\mathbf{1}\mathbf{1}^\top$ 后提取主特征向量，仿佛伸手捏住同心圆圆心往高维方向一提，瞬间把内圈和外圈拉在不同高度平面上！至于探索高维表征局部邻域的 **t-SNE** 与 **UMAP**，它们优化的是局部近邻图概率分布，擅长二维聚类可视化，但切忌将散点图中两个簇之间的空白宽度当作真实的全局几何距离。

下面用纯 NumPy 同时验证零泄漏线性 PCA 与同心圆上“线性 PCA 混叠 vs RBF 核 PCA 分离”的鲜明对比：

```python
import numpy as np

# 1. 验证第 4.2 节手算 PCA 及测试集零泄漏投影/逆重构
X_train = np.array([[1.0, 2.0], [2.0, 3.0], [3.0, 4.0]])
X_test = np.array([[4.0, 5.0], [0.0, 1.0]])

mu_train = X_train.mean(axis=0)
_, s_pca, Vt_pca = np.linalg.svd(X_train - mu_train, full_matrices=False)
eigvals = (s_pca ** 2) / (len(X_train) - 1)
w1 = Vt_pca[:1]  # 第一主方向行向量 (1, 2)

Z_test = (X_test - mu_train) @ w1.T
X_test_rec = Z_test @ w1 + mu_train
print(f"训练集均值: {mu_train}, 主轴方差: {np.round(eigvals, 4)}, 逆重构误差: {np.linalg.norm(X_test_rec - X_test):.2e}")

# 2. 线性失效边界演示：二维同心圆环 (内圈半径 1.0，外圈半径 3.0)
theta = np.linspace(0.0, 2.0 * np.pi, 12, endpoint=False)
ring = np.column_stack([np.cos(theta), np.sin(theta)])
X_rings = np.vstack([1.0 * ring, 3.0 * ring])

# 线性 PCA 第 1 主成分：内外圈投影区间完全重叠在 [-1, 1]
Xc_r = X_rings - X_rings.mean(axis=0)
z_lin = Xc_r @ np.linalg.svd(Xc_r, full_matrices=False)[2][0]

# RBF 核 PCA 第 1 主成分：径向高维展开后内外圈浓缩为两个截然分开的常数高度！
sq_d = ((X_rings[:, None, :] - X_rings[None, :, :]) ** 2).sum(axis=-1)
K = np.exp(-0.5 * sq_d)
Kc = K - K.mean(axis=0, keepdims=True) - K.mean(axis=1, keepdims=True) + K.mean()
vals_k, vecs_k = np.linalg.eigh(Kc)
z_kpca = vecs_k[:, -1] * np.sqrt(vals_k[-1])
if z_kpca[0] > 0:
    z_kpca = -z_kpca  # 固定特征向量正负号约定以便统一展示

print(f"[线性 PCA] 内圈范围 [{z_lin[:12].min():+.2f}, {z_lin[:12].max():+.2f}] vs 外圈 [{z_lin[12:].min():+.2f}, {z_lin[12:].max():+.2f}] (严重混叠)")
print(f"[RBF 核PCA] 内圈第1主成分均值 {z_kpca[:12].mean():+.4f} vs 外圈均值 {z_kpca[12:].mean():+.4f} (彻底分离)")
```

运行输出：

```text
训练集均值: [2. 3.], 主轴方差: [2. 0.], 逆重构误差: 1.11e-15
[线性 PCA] 内圈范围 [-1.00, +1.00] vs 外圈 [-3.00, +3.00] (严重混叠)
[RBF 核PCA] 内圈第1主成分均值 -0.3658 vs 外圈均值 +0.3658 (彻底分离)
```

### 5.2 主流降维与流形学习算法工程选型速查表

| 降维方法 | 核心数学优化目标 | 新样本在线映射与逆重构 | 典型适用场景与防坑要点 |
| :--- | :--- | :--- | :--- |
| **线性 PCA** | 最大化中心化投影方差 / 最小化欧氏重建误差 | 精确闭式 `transform` 与线性逆重构 | 传感器特征压缩、点云法向估计；须防测试集均值泄漏 |
| **TruncatedSVD（LSA）** | 不减均值，直接做稀疏矩阵低秩 SVD 逼近 | 支持线性投影与近似重构 | 高维稀疏词频/推荐矩阵（避免减均值变稠密撑爆内存） |
| **Kernel PCA** | 核特征空间内积矩阵 $K_c$ 的主特征分解 | 支持新点核映射，无简单精确逆映射 | 中小样本非线性环状/曲面结构分离；存储开销 $O(n^2)$ |
| **t-SNE** | 最小化高维高斯邻域与低维 $t$ 分布的 KL 散度 | 原生不支持新样本确定性映射，不可逆 | 离线二维局部聚簇探索；簇面积与间距无全局度量意义 |
| **UMAP** | 保持高维局部模糊单纯形近邻图交叉熵 | 支持近似新样本 `transform`，不可逆 | 大规模嵌入流形可视化与聚类前探索；须固定随机种子 |

---

## 6. 具身融合与可复现验证微核：深度相机点云法向量 PCA 估计与抓取对齐

### 6.1 逆向思维破局：为什么“被丢弃的最小奇异向量”才是抓取命门？

走进任何一间具身操作实验室，机械臂抓取桌面斜放包裹的第一步都是：通过腕部或头部的 RGB-D 深度相机（如 Intel RealSense）框出物体顶面的一小片含噪三维点云 $P = \{p_1, \dots, p_n\} \subset \mathbb{R}^3$，算出该表面的**单位外法向量 $\hat{n}$**，从而指挥二指夹爪沿 $-\hat{n}$ 垂直贴合表面稳稳抓起（若角度歪斜超过几度，夹爪单侧手指先撞上硬盒就会直接把物体弹飞！）。

怎么从几百个抖动不平的三维散点里提炼出最精准的平面法向量？请完成一次精彩的**认知反转**：

- 做数据压缩时，我们要保留前两个**最大奇异值**对应的右奇异向量 $v_1, v_2$——对于扁平的盒子顶面，$v_1$ 沿着盒子**长边**伸展，$v_2$ 沿着盒子**宽边**伸展，二者恰好张成了物体表面的局部切平面！
- 那么，那个方差最小、几乎薄成一张纸的第 3 个方向——**最小奇异值 $\sigma_3$ 对应的第 3 右奇异向量 $v_3$** 是什么？由第 4.1 节“最小正交投影残差”定理，让所有中心化点 $(p_i - \bar{p})$ 投影上去平方和 $\sum_{i=1}^n ((p_i - \bar{p})^\top n)^2$ 达到最小的单位向量，**千真万确就是这块三维点云的最佳最小二乘拟合平面单位法向量 $\hat{n} = \pm v_3$**！

### 6.2 具身三维感知的两道工程生死门

要把数学公式变成零事故的真机抓取代码，必须跨过两道教科书很少提醒的几何细节：

1. **法向量朝向消歧（Sign Disambiguation）**：SVD 算出的奇异向量天然带有正负号任意性——$+v_3$（指向上方相机）和 $-v_3$（指向桌面地底）满足完全相同的奇异值方程！若不加检查直接拿指向地底的法向量去算姿态，机械臂就会试图钻进桌子底下倒着往上抓！消除歧义的方法极其简洁：计算点云质心 $\bar{p}$ 指向相机光心 $p_{\text{cam}}$ 的视线向量 $d_{\text{view}} = p_{\text{cam}} - \bar{p}$，检查内积——**若 $\hat{n}^\top d_{\text{view}} < 0$，立即翻转 $\hat{n} \leftarrow -\hat{n}$**，即可 $100\%$ 保证法向量朝向相机外侧！
2. **用右手叉积闭环构造真旋转矩阵 $R_{\text{grasp}} \in SO(3)$**：令夹爪进给轴 $z_g = -\hat{n}$（垂直压向物面），夹爪长边对齐轴 $x_g$ 取主长轴 $v_1$（剥离法向残差并归一化），第 3 轴必须用**三维右手叉积** $y_g = z_g \times x_g$ 生成——这能从代数根源上锁死 $R_{\text{grasp}}^\top R_{\text{grasp}} = I_3$ 且 $\det(R_{\text{grasp}}) = +1$，绝不会混入第 02 章警告过的镜像翻转！

### 6.3 本机可复现微核：含噪 RGB-D 点云法向量估计与 $SO(3)$ 抓取姿态生成

```python
import numpy as np


def estimate_grasp_pose_pca(
    points_xyz: np.ndarray, camera_pos: np.ndarray
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """从含噪三维表面点云 (N, 3) 估计质心、外法向量、三轴方差占比及抓取姿态矩阵 R_grasp in SO(3)。"""
    # 1. 计算三维点云质心并做纯平移中心化（切忌对 x,y,z 除各自标准差！）
    centroid = points_xyz.mean(axis=0)
    P_centered = points_xyz - centroid

    # 2. 紧凑 SVD：Vt[0] 为长边主轴，Vt[1] 为宽边次轴，Vt[2] 即最小厚度法向轴
    _, s, Vt = np.linalg.svd(P_centered, full_matrices=False)
    variances = (s ** 2) / (len(points_xyz) - 1)
    var_ratios = variances / variances.sum()

    long_axis = Vt[0].copy()
    normal = Vt[2].copy()

    # 3. 视线内积符号消歧：确保单位外法向量朝向深度相机光心一侧
    if normal @ (camera_pos - centroid) < 0.0:
        normal = -normal

    # 4. 构造严格属于 SO(3) 的右手抓取旋转矩阵 R_grasp = [x_g, y_g, z_g]
    z_grasp = -normal  # 夹爪手指进给方向垂直指向物体表面
    x_grasp = long_axis - (long_axis @ z_grasp) * z_grasp
    x_grasp /= np.linalg.norm(x_grasp)
    y_grasp = np.cross(z_grasp, x_grasp)  # 右手叉积天然保证 det = +1
    R_grasp = np.column_stack([x_grasp, y_grasp, z_grasp])
    return centroid, normal, var_ratios, R_grasp


# 合成实验：生成绕 x 轴倾斜 30 度的长方体顶面点云 (16cm x 8cm，含 1.5mm 深度相机测量高斯噪声)
rng = np.random.default_rng(42)
n_pts = 250
tilt = np.pi / 6
e_long = np.array([1.0, 0.0, 0.0])
e_wide = np.array([0.0, np.cos(tilt), np.sin(tilt)])
n_true = np.array([0.0, -np.sin(tilt), np.cos(tilt)])  # 真实朝上单位外法向量 [0, -0.5, 0.8660]
box_center = np.array([0.45, 0.00, 0.12])              # 基座系下物体中心 (单位: m)
cam_origin = np.array([0.30, -0.20, 0.65])             # 斜上方深度相机光心坐标

u_sample = rng.uniform(-0.08, 0.08, size=(n_pts, 1))
v_sample = rng.uniform(-0.04, 0.04, size=(n_pts, 1))
cloud = box_center + u_sample * e_long + v_sample * e_wide + rng.normal(0.0, 0.0015, size=(n_pts, 3))

centroid_est, n_est, ratios, R_grasp = estimate_grasp_pose_pca(cloud, cam_origin)
angle_err_deg = np.degrees(np.arccos(np.clip(n_est @ n_true, -1.0, 1.0)))

print(f"点云三主轴方差占比: [{ratios[0]:.2%}, {ratios[1]:.2%}, {ratios[2]:.2%}]")
print("真实表面外法向量 n_true:", np.round(n_true, 4))
print("PCA 估计外法向量 n_est :", np.round(n_est, 4))
print(f"法向量估计角度误差: {angle_err_deg:.3f} deg")
print(f"抓取阵正交误差: {np.linalg.norm(R_grasp.T @ R_grasp - np.eye(3)):.2e}, det(R_grasp) = {np.linalg.det(R_grasp):+.4f}")
```

运行输出：

```text
点云三主轴方差占比: [79.45%, 20.47%, 0.08%]
真实表面外法向量 n_true: [ 0.    -0.5    0.866]
PCA 估计外法向量 n_est : [-0.0012 -0.4973  0.8676]
法向量估计角度误差: 0.194 deg
抓取阵正交误差: 1.59e-16, det(R_grasp) = +1.0000
```

看这组干净利落的工程指标：点云前两主轴合占了 $99.92\%$ 的表面延展方差，而仅占 $0.08\%$ 厚度传感器噪声的第 3 奇异向量，以 **$0.194^\circ$ 的极高角度精度**锁定了真实斜面法向，并直接输出了满足 $\det = +1$ 的合法夹爪抓取旋转矩阵！

---

## 7. 具身连接点：从本章通往机器人技术栈

- **SVD 正交极分解 → 三维点云刚体配准（Kabsch / ICP 算法）**：当机器人移动后需要将前后两帧三维激光点云对齐求相对位姿 $(R, t)$ 时，核心步骤正是对跨帧协方差矩阵 $H = P_A^\top P_B$ 做 SVD 得 $U \Sigma V^\top$，再通过 $R = V \operatorname{diag}(1, 1, \det(V U^\top)) U^\top$ 一步闭式求出全局最优旋转矩阵（衔接 [10 · 几何深度与三维表示](../感知与多模态专题/10-几何深度与三维表示.md)）。
- **雅可比奇异值椭球 → 机械臂可操作度椭球（Manipulability Ellipsoid）**：$J(q)$ 将关节角速度单位球映射为末端速度椭球，各半轴长度正是奇异值 $\sigma_i(J)$；通过优化奇异值乘积 $\prod_i \sigma_i$，机器人可主动调整站位以获得最敏捷的全向发力姿态（见 [01 · 刚体运动学、SO(3)/SE(3) 李群与空间几何](../../embodied-core/03-PoE-Kinematics-and-Inverse-Kinematics.md)）。
- **低秩动作块压缩与模仿学习表征 → 动作分块（Action Chunking）与异常检测**：机器人遥操作高频关节轨迹在时间窗口内高度平滑低秩，PCA 重建残差既可用于传感器故障与碰撞异常监测，也为理解 [09 · 模仿学习：ACT 与 Diffusion Policy](../../embodied-core/14-Visuomotor-Imitation-ACT-and-Diffusion.md) 中的潜空间动作编码提供线性基线。
- **矩阵奇异值谱约束 → 深度强化学习与生成模型谱归一化**：谱范数 $\|W\|_2 = \sigma_1$ 直接控制神经网络层的 Lipschitz 常数，防止判别器或策略网络梯度剧烈震荡。

---

## 8. 常见误区

- **把 `np.linalg.svd` 返回的第三项当成未转置的 $V$**：NumPy 返回的是 `(U, s, Vt)`，其中 `Vt` 的**每一行**（而非每一列！）才是一个右奇异向量或 PCA 主方向，重建矩阵应写 `(U * s) @ Vt`。
- **未做均值中心化就直接对原始数据矩阵跑 SVD 当作 PCA**：不减均值时第一奇异方向会被整体均值偏移向量劫持，无法反映围绕数据质心的真实方差主轴。
- **对三维几何点云 $(x, y, z)$ 盲目套用“按列除标准差”标准化**：把厚度方向毫米级噪声强行拉大到与长宽分米级相同的单位方差 `1.0`，会把薄平面变成正球体，彻底摧毁表面法向量！
- **在划分训练/测试集之前对全量数据做 `PCA.fit`**：测试集的均值与主方向信息提前渗入训练特征，造成离线验证指标虚高的数据泄漏事故。
- **迷信“保留 $95\%$ 方差就等于保留了 $95\%$ 的分类或控制有效信息”**：方差只度量数值摆幅平方和，精细操作中幅度极小但决定接触成败的力觉特征可能恰好藏在后 $5\%$ 的低方差方向里。

---

## 小结

- **奇异值分解（$A = U \Sigma V^\top$）**适用于任意维数实矩阵，将一切线性变换拆解为“输入正交旋转/反射 $\to$ 沿主轴非负缩放 $\sigma_i$ $\to$ 输出正交旋转/反射”，完美统合了秩、四个基本子空间、谱范数（$\sigma_1$）与条件数（$\sigma_1 / \sigma_{\min}$）。
- **Eckart–Young 定理**证明截断前 $k$ 项外积和 $A_k = \sum_{i=1}^k \sigma_i u_i v_i^\top$ 是谱范数与 Frobenius 范数下的全局最优秩 $k$ 逼近；**Moore–Penrose 伪逆** $A^+ = V \Sigma^+ U^\top$ 通过倒置非零奇异值、清零冗余方向，给出唯一的最小范数最小二乘解。
- **主成分分析（PCA）**等价于对均值中心化矩阵 $X_c$ 做 SVD，右奇异向量 $v_i$ 同时实现投影样本方差 $\lambda_i = \sigma_i^2 / (n - 1)$ 最大化与正交投影重建误差最小化，但受限于平直线性子空间假设（弯曲流形需借助核方法或非线性流形学习）。
- 在具身三维感知中，点云前两主成分张成物体局部切平面，而**最小奇异值对应的第三右奇异向量**经相机视线符号消歧与右手叉积闭环后，即化为高精度桌面抓取姿态对齐的核心引擎。

---

## 练习与参考答案

1. **已知某 $100 \times 50$ 数据矩阵的奇异值仅前 3 个非零，依次为 $\sigma_1 = 10, \sigma_2 = 5, \sigma_3 = 2$。求该矩阵的精确秩、谱范数 $\|A\|_2$、Frobenius 范数 $\|A\|_F$，以及秩 $1$ 截断近似 $A_1$ 的保留能量比。**
   - **参考答案**：非零奇异值有 3 个，故精确秩为 $3$；谱范数 $\|A\|_2 = \sigma_1 = 10$；Frobenius 范数 $\|A\|_F = \sqrt{10^2 + 5^2 + 2^2} = \sqrt{129} \approx 11.3578$；秩 $1$ 近似保留能量比为 $E_1 = \frac{10^2}{129} = \frac{100}{129} \approx 77.52\%$（其谱误差为 $\sigma_2 = 5$，Frobenius 误差为 $\sqrt{5^2 + 2^2} = \sqrt{29}$）。
2. **手算 $1 \times 2$ 欠定宽矩阵 $A = \begin{bmatrix} 3 & 4 \end{bmatrix}$ 的紧凑 SVD 与 Moore–Penrose 伪逆 $A^+$，并求出欠定方程 $3 x_1 + 4 x_2 = 25$ 的最小欧氏范数解。**
   - **参考答案**：行向量模长为 $\sqrt{3^2 + 4^2} = 5$，故紧凑 SVD 为 $U = \begin{bmatrix} 1 \end{bmatrix}, \Sigma = \begin{bmatrix} 5 \end{bmatrix}, V^\top = \begin{bmatrix} 0.6 & 0.8 \end{bmatrix}$；伪逆 $A^+ = V \Sigma^+ U^\top = \frac{1}{5}\begin{bmatrix} 0.6 \\ 0.8 \end{bmatrix} = \begin{bmatrix} 0.12 \\ 0.16 \end{bmatrix}$。乘以右端 $25$ 得最小范数解 $x^+ = \begin{bmatrix} 3 & 4 \end{bmatrix}^\top$（验证 $3 \times 3 + 4 \times 4 = 25$，且模长 $5$ 小于 $\begin{bmatrix} 25/3 & 0 \end{bmatrix}^\top$ 等任何其他解）。
3. **两个独立编写的 SVD 或 PCA 函数对同一份数据算出的第一主方向分别为 $v_1 = \begin{bmatrix} 0.6 & -0.8 \end{bmatrix}^\top$ 与 $\tilde{v}_1 = \begin{bmatrix} -0.6 & 0.8 \end{bmatrix}^\top$，请问是不是其中一个函数写错了？为什么在三维点云抓取中这却会引发硬件事故？**
   - **参考答案**：两个数学函数都没错，因为奇异向量与特征向量具有正负号对称性（若 $v_1$ 是单位主轴，$-v_1$ 张成完全相同的直线且方差、低秩重构结果一模一样）。但在机器人三维抓取中，$+\hat{n}$ 与 $-\hat{n}$ 分别指向物体外侧上方与桌面内部下方，相差 $180^\circ$，必须利用相机视线向量点积做符号消歧，否则夹爪会反向撞击桌面。
4. **如果在深度相机采集的 250 个桌面平面点云中，因玻璃反光混入了 3 个距离桌面 $5\,\text{m}$ 远的极端离群飞点，直接调用本章第 6 节的普通 SVD-PCA 法向量估计会发生什么？应如何改进？**
   - **参考答案**：由于 PCA 最小化的是点到平面距离的**平方和**，3 个 $5\,\text{m}$ 外的离群点会产生高达 $25\,\text{m}^2$ 量级的巨大惩罚权重，强行把拟合平面拽向飞点，导致法向量严重歪斜。工程改进方法是先做深度范围直通滤波/统计近邻去噪，或结合 **RANSAC（随机抽样一致）**先剔除离群外点，再对内点集合执行 SVD-PCA 精修法向量。

---

## 参考与来源

- Gilbert Strang, *Introduction to Linear Algebra* (6th Edition), Wellesley-Cambridge Press, 2023 — 奇异值分解几何三步图景、四个基本子空间正交基与 Eckart–Young 低秩定理经典教材。
- Ian T. Jolliffe & Jorge Cadima, "Principal Component Analysis: A Review and Recent Developments", *Philosophical Transactions of the Royal Society A*, 2016 — 主成分分析统计性质、标准化准则与高维扩展综述。
- Hugues Hoppe et al., "Surface Reconstruction from Unorganized Points", *ACM SIGGRAPH*, 1992 — 基于局部邻域协方差/SVD 估计三维无序点云切平面与表面法向量的开创性经典论文。
- Christopher M. Bishop, *Pattern Recognition and Machine Learning*, Springer, 2006 — 连续潜变量 PCA、概率 PCA 与核主成分分析（Kernel PCA）标准教材。
- [NumPy 官方参考手册 — `numpy.linalg.svd` 与 `numpy.linalg.pinv`](https://numpy.org/doc/stable/reference/routines.linalg.html) — 奇异值排序、`full_matrices` 维度契约与 `rcond` 截断容差规范。
