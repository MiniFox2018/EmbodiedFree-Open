# 14 · 现代深度架构扩展：点集、几何对称性与连续动力学

> **学习目标**：建立以对称群与归纳偏置为核心的几何深度学习统一视角，从零推导无序点集的置换不变性表示定理（DeepSets 与 PointNet 对称池化及关键骨架点机制）、三维刚体群 $SO(3)/SE(3)$ 旋转平移等变神经网络（质心消平移、向量神经元 Vector Neurons、叉积手性与等变消息传递 EGNN），并贯通连续时间神经常微分方程（Neural ODE）与贝叶斯状态滤波，实现单朝向示范零样本泛化至任意三维姿态的六自由度抓取预测。

> **前置建议**：建议先掌握正交矩阵、多层感知机与图消息传递基础，可参考 [01 · 线性代数与矩阵微积分](../01-线性代数与矩阵微积分.md)、[02 · 卷积神经网络与经典架构](./02-卷积神经网络与经典架构.md) 与 [10 · 图表示与图神经网络](../10-图表示与图神经网络.md)。

---

## 1. 几何深度学习蓝图：从规则网格走向无序三维世界

### 1.1 为什么现代深度学习架构看似五花八门，底层却共享同一套几何密码？

回顾深度学习的发展史，初学者常觉得自己像在背一本零散的“动物园图鉴”：处理图像用卷积（CNN），处理文本用自注意力（Transformer），处理分子拓扑用图网络（GNN），处理激光雷达与深度相机三维点云又冒出 PointNet 与等变网络。1872 年数学家菲利克斯·克莱因提出著名的**爱尔朗根纲领（Erlangen Program）**：每一种几何学的本质，都由它在哪一类变换群（Symmetry Group）下保持性质不变来唯一定义。

2021 年 Bronstein 等人将这一思想引入神经网络，确立了现代架构扩展的总纲领——**几何深度学习蓝图（Geometric Deep Learning Blueprint）**：所谓“设计一种新架构”，本质上就是**把物理世界已知的对称性直接铸进网络算子，禁止优化器去死记硬背违背物理常识的冗余参数**！我们先用一张全景对比表看清五大核心架构的几何分工：

| 数据域与典型张量形状 | 核心对称群 $G$ | 对称性物理含义 | 经典对称算子与代表架构 | 具身智能核心模态 |
| :--- | :--- | :--- | :--- | :--- |
| **二维规则网格** `(B, C, H, W)` | 平移群 $\mathbb{Z}^2$ | 物体在画面中平移，局部特征跟着平移 | 空间共享卷积核（CNN / ResNet） | RGB 单目/双目相机图像 |
| **一维/多模态序列** `(B, T, D)` | 置换等变 + 位置编码破缺 | 无位置编码时自注意力对词序完全对称 | 缩放点积自注意力（Transformer / VLA） | 语言指令、历史状态动作流 |
| **无序三维点集** `(B, N, 3)` | 对称置换群 $S_N$ | 打乱 $N$ 个点的数组存储行号，仍是同一物体 | 逐点共享编码 + 对称池化（DeepSets / PointNet） | RGB-D 反投影点云、3D LiDAR |
| **关系拓扑图** `X:(N,D), A:(N,N)` | 节点置换群 $S_N$ | 节点与邻接行列同步重编号 $P X, P A P^\top$ | 邻居消息传递聚合（GCN / GAT / GIN） | 机器人 URDF 连杆树、场景关系图 |
| **三维欧氏刚体空间** `(B, N, 3)` | 特殊欧氏群 $SE(3)$ | 整个桌面场景旋转 $R$ 并平移 $t$，物理抓取位姿同步刚体变换 | 质心消平移 + 向量神经元 / 球谐张量积（VN / EGNN / Equiformer） | 六自由度（6-DoF）灵巧抓取与装配 |

### 1.2 认知反例：为什么三维点云既不能“直接展平喂 MLP”，也不宜盲目“切三维体素”？

当机械臂腕部的 RGB-D 深度相机利用相机内参矩阵将深度图反投影回三维空间时，我们得到的是包含 $N$ 个表面采样点的三维点云张量 $X \in \mathbb{R}^{B \times N \times 3}$（`B` 为批量大小，`N` 为采样点数如 `1024`，最后一维 `3` 存放笛卡尔坐标 $(x_i, y_i, z_i)$）。面对这个 `(B, N, 3)` 张量，新手最容易掉进两个死胡同：

1. **误区一：拉平为 `(B, 3N)` 喂给普通全连接层（MLP）**。点云在物理上是一个**无序集合（Unordered Set）** $\{p_1, p_2, \dots, p_N\}$！同一个马克杯上的 $1000$ 个激光反射点，按从左到右扫描存入数组，与按从上到下扫描存入数组，拥有 $1000!$（阶乘级天文数字！）种完全等价的行排列顺序。普通 MLP 给第 $1$ 行与第 $2$ 行分配了截然不同的权重矩阵列，只要把第 `0` 号点和第 `5` 号点交换位置，输出就会面目全非；而且一旦遮挡导致有效深度点从 $1000$ 变成 $980$，固定维度的 MLP 立刻报错崩溃！
2. **误区二：强行划分三维体素网格 `(B, C, L, L, L)` 套用 3D CNN**。虽然体素化恢复了规则网格，但计算与显存开销按分辨率三次方 `O(L^3)` 爆炸：要在 $1\,\text{m}^3$ 桌面保持 $2\,\text{mm}$ 的精细抓取边缘精度，需 $500^3 = 1.25 \times 10^8$ 个体素格，而真实物体表面薄如蛋壳，超过 `99%` 的体素全是空空气，算力被白白浪费在空白区域上！

因此，我们必须直接在原始点集 `(B, N, 3)` 上构造天然免疫排列顺序的深度算子。

---

## 2. 无序集合与点云架构：DeepSets 定理与 PointNet 精讲

### 2.1 置换不变性 vs 置换等变性：DeepSets 万能近似定理

设单个点集包含 $N$ 个 $d_{\mathrm{in}}$ 维点特征，排成矩阵 $X = [x_1, x_2, \dots, x_N]^\top \in \mathbb{R}^{N \times d_{\mathrm{in}}}$；任意 $N \times N$ 置换矩阵 $P \in \{0, 1\}^{N \times N}$（每行每列恰有一个 `1`）左乘 $X$ 得到行重排后的点集 $P X$。根据下游任务不同，点集网络必须严格区分两种对称契约：

- **置换不变性（Permutation Invariance，全局任务）**：用于三维物体分类、全局碰撞风险打分或抓取质量评估，要求无论点顺序怎么洗牌，全局输出完全不变：

$$f(P X) = f(X), \qquad \forall P \in S_N$$

- **置换等变性（Permutation Equivariance，逐点任务）**：用于点云部件分割、逐点接触力预测或可抓区域掩码，要求第 $i$ 个点被换到第 $\pi(i)$ 行后，它对应的预测特征也必须精准跟着换到第 $\pi(i)$ 行：

$$F(P X) = P\,F(X), \qquad \forall P \in S_N$$

究竟什么样的神经网络结构既能严格满足 $f(PX) = f(X)$，又不会丧失表达任意复杂集合函数的能力？2017 年 Zaheer 等人证明了奠基性的 **DeepSets 表示定理**：在可数输入域上，有限集合函数是置换不变的当且仅当可精确分解为下述三段式形态；而在三维点云等**连续紧致域**上，任意连续置换不变函数 $f(\{x_1, \dots, x_N\})$ 均可由如下三段式标准形态以任意精度**万能近似**（且隐空间维数足够高时可连续表示）：

$$f\bigl(\{x_1, \dots, x_N\}\bigr) = \rho\!\left(\sum_{i=1}^{N} \phi(x_i)\right)$$

几乎同一时期，Qi 等人在三维计算机视觉领域提出了里程碑式的 **PointNet**，将上述求和算子替换为对离群采样密度更鲁棒的**逐通道最大值池化（Channel-wise Max Pooling）**：

$$f_{\mathrm{PointNet}}\bigl(\{x_1, \dots, x_N\}\bigr) = \rho\!\left(\max_{1 \le i \le N} \phi(x_i)\right)$$

让我们逐符号追踪 `(B, N, d_in)` 张量流过每一层时的维度变换与物理动作（严防“专家盲点”！）：

```text
输入点云 X             逐点共享 MLP φ(·)            沿点轴对称池化 (axis=1)        全局决策头 ρ(·)
(B, N, 3)       ──►   (B, N, D_lat)         ──►   (B, D_lat)             ──►   (B, d_out)
                      每个点独立乘同一组权重！       max / sum / mean 消去 N 轴     普通 MLP 输出类别/评分
                           │                             │
                           └──────► 广播拼接回每一点 ◄──────┘
                                    (B, N, D_local + D_lat) ──► 逐点共享分割头 ──► (B, N, K_seg) [严格置换等变!]
```

1. **逐点独立升维编码 $\phi: \mathbb{R}^{d_{\mathrm{in}}} \to \mathbb{R}^{D_{\mathrm{lat}}}$**：对集合中的每一个点 $x_i \in \mathbb{R}^3$，**独立且完全相同地**施加同一个多层感知机 $\phi$（在代码中就是直接做批量矩阵乘法 `X @ W_1 + b_1`，或在 `(B, 3, N)` 上跑卷积核宽度为 `1` 的 `Conv1d`！）。注意这里点与点之间没有任何交互，因此第 $i$ 行的输出只取决于第 $i$ 行的输入，天然满足置换等变性，张量形状从 `(B, N, 3)` 升维至高维潜空间 `(B, N, D_lat)`（PointNet 中取 $D_{\mathrm{lat}} = 1024$）。
2. **对称聚合算子（Symmetric Aggregation）**：沿着点数轴 `axis=1` 执行求和 `sum`、求均值 `mean` 或逐通道取最大值 `max`，将 `(B, N, D_lat)` 压缩为全局特征向量 $g \in \mathbb{R}^{B \times D_{\mathrm{lat}}}$。因为实数加法与取最大值满足交换律与结合律（$\max(a, b, c) = \max(c, a, b)$），行顺序彻底蒸发！
3. **全局非线性映射 $\rho: \mathbb{R}^{D_{\mathrm{lat}}} \to \mathbb{R}^{d_{\mathrm{out}}}$**：在聚合后的 `(B, D_lat)` 全局特征上接普通 MLP，输出整件物体的类别或全局抓取评分。若要做**逐点语义分割**（如区分“杯身”与“杯把”），只需把全局特征 `(B, 1, D_lat)` 沿点轴广播复制 $N$ 份，与浅层局部特征 `(B, N, D_local)` 拼接成 `(B, N, D_local + D_lat)`，再过一层逐点共享 MLP，即可同时兼顾“每个点在哪”与“整件物体是什么”，且严格保持逐点置换等变！

> **跨学科心智模型：“1024 盏轮廓探照灯”与关键骨架点（Critical Point Set）**。初学者常疑惑：*“把几千个点的特征简单求个 `max`，信息不会丢光吗？”* 如果潜空间维度只有 $D_{\mathrm{lat}} = 3$，求均值确实只剩一个干瘪的质心！但当 $\phi$ 把每个三维点映射到 $D_{\mathrm{lat}} = 1024$ 维空间时，相当于在空间各个角度布置了 1024 个局部几何探针；每个通道执行 $\max_{1 \le i \le N} \phi_c(x_i)$ 都在挑选“最贴近第 $c$ 号探针包络面的极值边界点”。所有赢得至少一个通道最大值的点合起来，构成了物体的**关键点集（Critical Point Set）**——就像勾勒马克杯内外轮廓的稀疏铁丝骨架，内部多余填充点即便删掉一半，全局特征向量也纹丝不动！当然，纯 PointNet 缺乏中等尺度的局部邻域交互，后续 **PointNet++** 与 **DGCNN** 通过在每层动态构建 $k$ 近邻局部图（$k$-NN Graph）补齐了精细表面曲率感知。

### 2.2 NumPy 实测实验：验证 PointNet 置换不变性、逐点等变性与关键骨架点

我们立刻用纯 NumPy 构造一帧 $N = 32$ 个三维点的点云，乘上随机生成的 $32 \times 32$ 置换矩阵 $P$ 打乱全部点序，对比普通展平 MLP 与 PointNet 的表现：

```python
import numpy as np

rng = np.random.default_rng(42)
N, d_in, d_lat = 32, 3, 16
X = rng.normal(0.0, 1.0, size=(N, d_in))        # 原始点云 (32, 3)

# 生成随机置换矩阵 P (32, 32)，将 32 个点的行顺序彻底洗牌
perm = rng.permutation(N)
P = np.eye(N)[perm]
X_perm = P @ X                                  # 洗牌后的同一点云

# 反例：将点云展平为 96 维向量喂给普通 MLP，洗牌后输出剧烈跳变！
W_flat = rng.normal(0.0, 0.2, size=(N * d_in, 2))
out_flat_orig = np.tanh(X.reshape(-1) @ W_flat)
out_flat_perm = np.tanh(X_perm.reshape(-1) @ W_flat)

# 正例：PointNet 共享编码器 + 逐通道 max 池化 + 全局广播逐点分割分支
W_phi = rng.normal(0.0, 0.5, size=(d_in, d_lat))
b_phi = rng.normal(0.0, 0.1, size=(d_lat,))
W_rho = rng.normal(0.0, 0.4, size=(d_lat, 2))
W_seg = rng.normal(0.0, 0.3, size=(d_in + d_lat, 4))


def pointnet_forward(pts: np.ndarray):
    local_feat = np.maximum(0.0, pts @ W_phi + b_phi)      # (N, 16): 逐点等变升维
    global_feat = local_feat.max(axis=0)                   # (16,)  : 对称最大值池化
    crit_idx = np.unique(local_feat.argmax(axis=0))        # 提取赢得至少一维 max 的关键骨架点
    cls_logits = global_feat @ W_rho                       # (2,)   : 全局分类输出
    global_tiled = np.broadcast_to(global_feat, (len(pts), d_lat))
    seg_logits = np.hstack([pts, global_tiled]) @ W_seg    # (N, 4) : 逐点部件分割输出
    return cls_logits, seg_logits, crit_idx


cls_orig, seg_orig, crit_orig = pointnet_forward(X)
cls_perm, seg_perm, _ = pointnet_forward(X_perm)

print(f"展平 MLP 洗牌前后差异 ||f(PX)-f(X)||_inf = {np.max(np.abs(out_flat_perm - out_flat_orig)):.6f}")
print(f"PointNet 全局分类不变性误差 ||f(PX)-f(X)||_inf = {np.max(np.abs(cls_perm - cls_orig)):.1e}")
print(f"PointNet 逐点分割等变性误差 ||F(PX)-PF(X)||_inf = {np.max(np.abs(seg_perm - P @ seg_orig)):.1e}")
print(f"关键骨架点稀疏度: 仅 {len(crit_orig)} / {N} 个边界点完全决定了全部 {d_lat} 维全局特征")
```

运行输出：

```text
展平 MLP 洗牌前后差异 ||f(PX)-f(X)||_inf = 1.342042
PointNet 全局分类不变性误差 ||f(PX)-f(X)||_inf = 0.0e+00
PointNet 逐点分割等变性误差 ||F(PX)-PF(X)||_inf = 0.0e+00
关键骨架点稀疏度: 仅 8 / 32 个边界点完全决定了全部 16 维全局特征
```

看，普通展平 MLP 在洗牌后产生了高达 `1.342` 的荒谬跳变；而 PointNet 的全局分类误差与逐点分割等变误差双双达到**比特级精确的 `0.0e+00`**，且 32 个采样点中仅有 `8` 个外包络关键点决定了整件物体的全局几何摘要！

---

## 3. 三维刚体对称性：$SE(3)$ 旋转平移等变神经网络

### 3.1 为什么数据增强喂不饱六自由度（6-DoF）具身操作？

解决了点序洗牌问题后，把 PointNet 直接拿去预测机械臂抓取桌面水杯的六自由度位姿，会立刻撞上第二堵高墙——**普通 PointNet 对三维旋转与平移完全不等变**！

当桌上的马克杯被随手转了 $90^\circ$ 并往右挪了 $20\,\text{cm}$ 时，每个点的坐标 $(x_i, y_i, z_i)$ 都变了，`pts @ W_phi + b_phi` 算出的激活值也随之大变。在二维图像分类里，平面旋转只有 $1$ 个角度参数，靠随机旋转数据增强尚能勉强应付；但在三维刚体空间中，**特殊正交群 $SO(3)$** 与**特殊欧氏群 $SE(3)$** 构成了高维连续流形：

$$SO(3) = \bigl\{ R \in \mathbb{R}^{3 \times 3} : R^\top R = I_3,\; \det(R) = +1 \bigr\}, \qquad SE(3) = \bigl\{ (R, t) : R \in SO(3),\; t \in \mathbb{R}^3 \bigr\}$$

其中 $\det(R) = +1$ 保证了刚体纯旋转而不会把左手变成右手（排除镜像反射）。三维旋转拥有滚转、俯仰、偏航 $3$ 个自由度，加上三维平移共 $6$ 个自由度！如果按每 $15^\circ$ 切一格去覆盖 $SO(3)$，仅旋转网格就高达 $(360/15)^3 \approx 13824$ 种姿态——而在真实机器人遥操作中，人类操作员往往只能采集几十条宝贵演示！强迫普通网络靠数据增强死记硬背所有旋转副本，不仅浪费九成网络容量，遇到未覆盖姿态还会输出悬空抓握。

### 3.2 严格区分点与自由向量：$SE(3)$ 不变性与等变性的精确契约

在推导等变网络前，请先打通一个极其重要的几何细节——**行向量转置写法与“空间点 vs 自由方向向量”的变换差异**：

- 代码中点云通常按行存储为 $X \in \mathbb{R}^{N \times 3}$，第 $i$ 行是点坐标 $p_i^\top$。对列向量做刚体变换 $p'_i = R p_i + t$，写成矩阵行变换正是 **$X' = X R^\top + \mathbf{1}_N t^\top$**（注意右乘的是 $R^\top$！）；
- **空间位置点**（如抓取中心 $\hat{p} \in \mathbb{R}^3$）既受旋转 $R$ 作用，又随原点平移 $+t$；而**自由方向向量**（如表面法向量、夹爪进近轴方向、姿态矩阵 $R_{\mathrm{grasp}}$ 的三个正交列轴）只随场景旋转 $R$，**绝不叠加平移量 $t$**！

因此，对任意刚体变换 $(R, t) \in SE(3)$，抓取网络的两类输出必须分别遵守：

1. **标量抓取质量打分（$SE(3)$ 不变性）**：杯子怎么转、放哪儿，杯把好不好抓的物理分数不变：

$$s_{\mathrm{quality}}\bigl(X R^\top + \mathbf{1}_N t^\top\bigr) = s_{\mathrm{quality}}(X)$$

2. **六自由度抓取位姿 $(\hat{R}, \hat{p}) \in SE(3)$（$SE(3)$ 等变性）**：场景旋转 $90^\circ$ 并平移 $t$，预测出的抓取中心与夹爪姿态矩阵必须**原封不动跟着旋转 $90^\circ$ 并平移 $t$**：

$$\hat{p}\bigl(X R^\top + \mathbf{1}_N t^\top\bigr) = R\,\hat{p}(X) + t, \qquad \hat{R}\bigl(X R^\top + \mathbf{1}_N t^\top\bigr) = R\,\hat{R}(X)$$

### 3.3 从零造出 $SE(3)$ 等变网络：质心消平移 + 向量神经元（Vector Neurons）

为什么普通神经网络层 `ReLU(X @ W + b)` 一碰旋转就破功？因为偏置 `+b` 在旋转下不跟着转，而逐坐标 `ReLU(max(0, x))` 死死绑在人为选定的 $x, y, z$ 坐标轴正半轴上（比如向量 $[1, 0, 0]^\top$ 过 `ReLU` 不变，绕 $z$ 轴转 $180^\circ$ 变成 $[-1, 0, 0]^\top$ 却被 `ReLU` 直接砍成了全零！）。

怎样用最干净的线性代数造出 100% 严格满足 $SE(3)$ 等变性的可微网络（如 Deng 等人的 **Vector Neurons** 与 Satorras 等人的 **EGNN**）？只需四块积木：

1. **积木一：减去点云质心，一行代码彻底驯服三维平移 $t$**！计算点云几何中心 $\bar{p} = \frac{1}{N}\sum_{i=1}^N p_i$，构造去中心化相对坐标 $\tilde{X} = X - \mathbf{1}_N \bar{p}^\top \in \mathbb{R}^{N \times 3}$。当整体点云平移 $+t$ 时，$p_i + t$ 与 $\bar{p} + t$ 中的 $+t$ 精确相消——**去中心化坐标 $\tilde{X}$ 对任意平移严格不变，只剩下纯旋转 $(\tilde{X})' = \tilde{X} R^\top$**！最后预测完相对抓取偏移 $\Delta \hat{p}$ 后再把质心加回去 $\hat{p} = \bar{p} + \Delta \hat{p}$，平移等变性自动完美闭合！
2. **积木二：向量神经元（Vector Neurons）无偏置通道混合**。把传统标量特征升格为由 $C$ 个三维几何向量排成的矩阵 $V \in \mathbb{R}^{C \times 3}$（批量点云中形状为 `(B, N, C, 3)`）。线性层不再去动右侧的坐标轴 `3`，而是**从左侧乘上通道权重矩阵 $W \in \mathbb{R}^{C_{\mathrm{out}} \times C_{\mathrm{in}}}$（严禁加偏置！）**。由矩阵乘法结合律：

$$W (V R^\top) = (W V) R^\top$$

无论场景如何旋转 $R$，先旋转再过线性层，与先过线性层再旋转，结果分毫不差！

3. **积木三：内积/范数提取旋转不变量 + 叉积捕获右手手性**。怎样引入强大的非线性激活而不破坏旋转等变性？秘诀是**两个三维向量的欧氏范数 $\|v_c\|_2$、两两距离 $\|p_i - p_j\|_2$ 与内积 $(V V^\top)_{cd} = v_c^\top v_d$ 在任何旋转下恒定不变**：

$$(R u)^\top (R v) = u^\top (R^\top R) v = u^\top I_3 v = u^\top v$$

因此，我们可以把距离与内积送进**任意深度的普通非线性 MLP / 径向基函数 $\psi(\cdot)$** 算出标量门控权重，再回头乘在三维向量上（如 EGNN 的坐标更新 $p_i^{(\ell+1)} = p_i^{(\ell)} + \sum_{j \neq i}(p_i^{(\ell)} - p_j^{(\ell)})\psi(\|p_i^{(\ell)} - p_j^{(\ell)}\|_2)$）！此外，两个等变向量的三维叉积满足 $(R a) \times (R b) = \det(R)\,R(a \times b) = R(a \times b)$（因 $\det(R)=+1$），能够自然生成垂直于原平面的右手手性法向量！

4. **积木四：Gram-Schmidt 正交化输出合法 $SO(3)$ 抓取姿态矩阵**。神经网络直接输出 9 个实数拼成的 $3 \times 3$ 矩阵通常不是正交阵；只需让等变头预测两个不共线的三维等变向量 $(u_1, u_2)$，依次单位化与叉积即可可微地构造严格属于 $SO(3)$ 的旋转矩阵 $\hat{R} = [e_1, e_2, e_3]$：

$$e_1 = \frac{u_1}{\|u_1\|_2}, \qquad e_2 = \frac{u_2 - (u_2^\top e_1)e_1}{\bigl\|u_2 - (u_2^\top e_1)e_1\bigr\|_2}, \qquad e_3 = e_1 \times e_2$$

读者不妨心算验证：将 $u_1, u_2$ 同步替换为 $R u_1, R u_2$，内积 $(R u_2)^\top (R e_1) = u_2^\top e_1$ 不变，叉积 $(R e_1) \times (R e_2) = R(e_1 \times e_2)$，拼出的新矩阵恰为 $R \hat{R}$！高阶等变架构（如 $SE(3)$-Transformer、Equiformer 与扩散等变抓取场 EDF）进一步用不可约球谐函数（Spherical Harmonics）与 Clebsch-Gordan 张量积将此思想推广至任意阶角动量特征。

### 3.4 多物体场景图拓展：$E(n)$ 等变图神经网络（EGNN）逐式推演

当桌面上不止有一只孤立茶杯，而是存在多个刚体连杆或交互物体时，怎样让消息传递图神经网络同时更新每个节点的**不变标量特征 $h_i^{(\ell)} \in \mathbb{R}^{d_h}$**（如物体材质、连杆质量）与**等变空间坐标 $p_i^{(\ell)} \in \mathbb{R}^3$**？Satorras 等人提出的 **EGNN（$E(n)$ Equivariant Graph Neural Network）**用极其优雅的三条公式避开了昂贵的球谐函数计算：

$$m_{ij} = \phi_e\!\left(h_i^{(\ell)},\; h_j^{(\ell)},\; \bigl\|p_i^{(\ell)} - p_j^{(\ell)}\bigr\|_2^2\right)$$

$$p_i^{(\ell+1)} = p_i^{(\ell)} + \frac{1}{N - 1}\sum_{j \neq i}\bigl(p_i^{(\ell)} - p_j^{(\ell)}\bigr)\,\phi_x(m_{ij}), \qquad h_i^{(\ell+1)} = \phi_h\!\left(h_i^{(\ell)},\; \sum_{j \neq i} m_{ij}\right)$$

看清它的物理实质：相对距离平方 $\|p_i - p_j\|_2^2$ 在一切刚体旋转与平移下完全不变，故边消息 $m_{ij}$ 与标量权重 $\phi_x(m_{ij}) \in \mathbb{R}$ 全是不变量；而坐标更新式恰似牛顿万有引力/胡克弹簧定律——沿着两节点连线方向向量 $(p_i - p_j)$ 施加标量内力！当全图刚体变换为 $R p_i + t$ 时，$t$ 在差值 $(p_i - p_j)$ 中抵消，$R$ 直接从求和号中提取出来：$p_i^{(\ell+1)}$ 严格变换为 $R p_i^{(\ell+1)} + t$！我们用 30 行纯 NumPy 当场验证这一机器精度级等变性：

```python
import numpy as np

rng_eg = np.random.default_rng(7)
N_nodes, d_h = 6, 8
P_coords = rng_eg.normal(0.0, 1.0, size=(N_nodes, 3))    # 三维节点坐标 (6, 3)
H_feats = rng_eg.normal(0.0, 1.0, size=(N_nodes, d_h))   # 标量节点属性 (6, 8)

W_msg = rng_eg.normal(0.0, 0.3, size=(2 * d_h + 1, 12))
w_coord = rng_eg.normal(0.0, 0.2, size=(12, 1))
W_node = rng_eg.normal(0.0, 0.3, size=(d_h + 12, d_h))


def egnn_layer(P_in: np.ndarray, H_in: np.ndarray):
    """单层 E(3) 等变消息传递：输出更新后的三维坐标 (N, 3) 与不变标量特征 (N, d_h)。"""
    n = len(P_in)
    diff = P_in[:, None, :] - P_in[None, :, :]                      # (N, N, 3) 相对位移向量
    sq_dist = np.sum(diff ** 2, axis=-1, keepdims=True)             # (N, N, 1) 距离平方不变量
    h_i = np.broadcast_to(H_in[:, None, :], (n, n, d_h))
    h_j = np.broadcast_to(H_in[None, :, :], (n, n, d_h))
    m_ij = np.tanh(np.concatenate([h_i, h_j, sq_dist], axis=-1) @ W_msg)
    mask = 1.0 - np.eye(n)[:, :, None]                              # 屏蔽 i == j 自环
    weights = np.tanh(m_ij @ w_coord) * mask                        # (N, N, 1) 标量弹簧力系数
    P_out = P_in + np.sum(diff * weights, axis=1) / (n - 1)         # 严格等变坐标更新！
    H_out = np.tanh(np.hstack([H_in, np.sum(m_ij * mask, axis=1)]) @ W_node)
    return P_out, H_out


Q_mat, R_qr = np.linalg.qr(rng_eg.normal(size=(3, 3)))
R_test = Q_mat @ np.diag(np.sign(np.diag(R_qr)))
t_test = np.array([-0.8, 1.2, 0.5])

P_1, H_1 = egnn_layer(P_coords, H_feats)
P_2, H_2 = egnn_layer(P_coords @ R_test.T + t_test, H_feats)
print(f"EGNN 坐标旋转平移等变误差 ||P_2 - (P_1 R^T + t)||_inf = {np.max(np.abs(P_2 - (P_1 @ R_test.T + t_test))):.2e}")
print(f"EGNN 节点标量特征不变误差 ||H_2 - H_1||_inf          = {np.max(np.abs(H_2 - H_1)):.2e}")
```

运行输出：

```text
EGNN 坐标旋转平移等变误差 ||P_2 - (P_1 R^T + t)||_inf = 2.22e-16
EGNN 节点标量特征不变误差 ||H_2 - H_1||_inf          = 5.55e-16
```

---

## 4. 连续时间动力学与状态估计扩展：Neural ODE 与可微滤波

在《Understanding Deep Learning》的进阶知识版图中，除了空间几何对称性，另一条直接通往现代具身动作生成（如流匹配策略）与状态估计的主线是**连续时间微分方程与贝叶斯滤波**：

### 4.1 从残差网络到神经常微分方程（Neural ODE）

观察残差网络（ResNet）第 $k$ 层的离散跳跃公式 $z_{k+1} = z_k + \Delta t \cdot f_\theta(z_k, t_k)$：这恰恰是常微分方程初值问题的前向欧拉（Euler）离散步！当步长 $\Delta t \to 0$、离散层数趋于连续深度 $t \in [0, T]$ 时，网络演化由连续向量场决定：

$$\frac{dz(t)}{dt} = f_\theta\bigl(z(t), t\bigr), \qquad z(T) = z(0) + \int_{0}^{T} f_\theta\bigl(z(t), t\bigr)\,dt$$

这一视角有两大具身工程价值：第一，推理时可自由选用高阶数值求解器（如四阶龙格—库塔法 **RK4**），仅需寥寥 5～10 次函数评估就能以极高精度沿光滑曲线积分——这正是 [21 · 扩散、流匹配与条件生成](./21-扩散流匹配与条件生成.md) 及 $\pi_0$ 机器人在 50 Hz 实时闭环中高速生成连续动作块的数学引擎；第二，若在方程末尾叠加上布朗运动项 $g(t)\,dW_t$，即扩展为随机微分方程（SDE），统一了基于分数函数的扩散模型（Score-based Diffusion）与随机朗之万采样。

### 4.2 在线卡尔曼滤波（Kalman Filter）与事后平滑的严格分界

当机器人融合高频轮式里程计动力学先验与低频视觉/激光观测时，线性高斯状态空间下的最优递推估计由 **Kalman 滤波**给出。设一维预测状态服从 $\mathcal{N}(\hat{x}_{t|t-1}, \sigma_{\mathrm{pred}}^2)$，新到达传感器直接测量值为 $z_t$（测量噪声方差为 $\sigma_{\mathrm{meas}}^2$），则卡尔曼增益 $K_t$ 与后验更新公式为：

$$K_t = \frac{\sigma_{\mathrm{pred}}^2}{\sigma_{\mathrm{pred}}^2 + \sigma_{\mathrm{meas}}^2}, \qquad \hat{x}_{t|t} = \hat{x}_{t|t-1} + K_t\bigl(z_t - \hat{x}_{t|t-1}\bigr), \qquad \sigma_{\mathrm{post}}^2 = (1 - K_t)\sigma_{\mathrm{pred}}^2$$

工程上必须严守时间因果边界：**滤波（Filtering）**只利用截至当前时刻 $t$ 的历史与当前观测 $z_{1:t}$，适合在线实时控制；而利用未来观测 $z_{t+1:T}$ 回头修正过去轨迹属于**离线平滑（Smoothing）**（如轨迹数据集后处理），绝不能在在线评测中偷读未来帧冒充实时滤波器！用一段紧凑 NumPy 代码同时验证 RK4 积分优势与卡尔曼方差缩减：

```python
import numpy as np


def v_field(z: np.ndarray, t: float) -> np.ndarray:
    """二维螺旋收缩连续动力学向量场 dz/dt = A z。"""
    A = np.array([[-0.5, -2.0], [2.0, -0.5]])
    return z @ A.T


# 1. 相同 10 步预算下对比一阶 Euler 与四阶 RK4 求解 Neural ODE 轨迹精度
z0 = np.array([1.0, 0.0])
T_end, steps = 2.0, 10
dt = T_end / steps
z_euler, z_rk4 = z0.copy(), z0.copy()
for k in range(steps):
    t_k = k * dt
    z_euler = z_euler + dt * v_field(z_euler, t_k)
    k1 = v_field(z_rk4, t_k)
    k2 = v_field(z_rk4 + 0.5 * dt * k1, t_k + 0.5 * dt)
    k3 = v_field(z_rk4 + 0.5 * dt * k2, t_k + 0.5 * dt)
    k4 = v_field(z_rk4 + dt * k3, t_k + dt)
    z_rk4 = z_rk4 + (dt / 6.0) * (k1 + 2 * k2 + 2 * k3 + k4)

z_exact = np.exp(-0.5 * T_end) * np.array([np.cos(2.0 * T_end), np.sin(2.0 * T_end)])
print(f"同为 10 步积分 -> Euler 终点误差={np.linalg.norm(z_euler - z_exact):.5f} | RK4 终点误差={np.linalg.norm(z_rk4 - z_exact):.5f}")

# 2. 一维卡尔曼滤波在线融合：先验 (10.0 m, 方差 4.0) + 激光观测 (12.0 m, 方差 1.0)
mu_pred, var_pred = 10.0, 4.0
z_meas, var_meas = 12.0, 1.0
K_gain = var_pred / (var_pred + var_meas)
mu_post = mu_pred + K_gain * (z_meas - mu_pred)
var_post = (1.0 - K_gain) * var_pred
print(f"Kalman 增益 K={K_gain:.2f} | 后验位置={mu_post:.2f} m | 后验方差={var_post:.2f} (严格小于任一单源方差)")
```

运行输出：

```text
同为 10 步积分 -> Euler 终点误差=0.50140 | RK4 终点误差=0.00040
Kalman 增益 K=0.80 | 后验位置=11.60 m | 后验方差=0.80 (严格小于任一单源方差)
```

### 4.3 昂贵黑盒调参与硬约束护栏：贝叶斯优化与神经—符号求解

在真机工程落地的最后一公里，深度学习常与两类经典数值/逻辑工具协同配合：

- **贝叶斯优化（Bayesian Optimization, BO）**：当优化目标无法求导且单次真机试验极其昂贵（例如在真实双足机器人上实测一组步态刚度阻尼参数 $x$ 的能耗，每测一次耗时 5 分钟且磨损硬件）时，用高斯过程（Gaussian Process）拟合历史点得到预测均值 $\mu(x)$ 与后验标准差 $\sigma(x)$，最大化上置信界采集函数 $\mathrm{UCB}(x) = \mu(x) + \kappa \sigma(x)$ 选择下一组待测参数——既向高回报区利用（$\mu$ 大），又向未知稀疏区探索（$\sigma$ 大），往往仅需十余次真机试验即可逼近最优控制增益。
- **神经—符号与凸优化安全护盾（QP / SMT Safety Shield）**：纯神经网络输出无法从代数上 100% 杜绝越界扭矩或自碰撞；工业部署常将网络预测动作 $a_{\mathrm{net}}$ 视为“软提议”，在底层控制环加挂一道毫秒级二次规划（QP）或可满足性模理论（SMT）校验器，求解 $\arg\min_a \|a - a_{\mathrm{net}}\|_2^2 \;\text{s.t.}\; G(q)a \le h(q)$，把高维感知泛化力与硬物理约束可证明安全性合二为一。

---

## 5. 具身智能综合演练：单姿态示范学会全景六自由度抓取（$SE(3)$ 等变微核）

现在我们把点集置换不变性与 $SE(3)$ 刚体等变性融会贯通，亲手完成一个震撼的机器人学习对比实验！设想桌面上有一只带把手与壶嘴的非对称三维茶杯点云（共 $N = 28$ 个采样点），人类操作员**只在唯一一个固定标准摆放朝向下演示了抓取把手位姿** $(\hat{p}^*, \hat{R}^*) \in SE(3)$。随后测试阶段，茶杯被随机抛洒在三维空间任意位置、经受任意三维旋转 $R \in SO(3)$、叠加点云顺序洗牌与 $0.5\,\text{mm}$ 深度传感器噪声！

我们对比**普通 PointNet 回归器**与刚才用四块积木搭起的 **$SE(3)$ 等变向量神经元抓取网络**（同时要注意一个极佳的物理细节：真实桌面存在竖直向下的重力加速度 $\vec{g} = [0, 0, -9.81]^\top$，如果杯子里装满了水，把杯子倒扣 $180^\circ$ 虽然几何抓取依然成立，水却会洒出——因此在盛水任务中常将完全 $SE(3)$ 等变收敛为绕重力轴水平旋转的 **$SE(2) / SO(2)$ 偏航等变**，或把重力方向向量作为额外等变输入显式喂给网络！而在空杯拾取、工业零件箱随机抓取 Bin-Picking 中，完全 $SE(3)$ 等变性可将样本效率提升十倍以上）：

```python
import numpy as np

rng = np.random.default_rng(42)

# 构造带把手与壶嘴的非对称三维茶杯点云 (N = 28, 3)，单位：米 (m)
theta = np.linspace(0.0, 2.0 * np.pi, 16, endpoint=False)
body_pts = np.stack([0.04 * np.cos(theta), 0.04 * np.sin(theta), 0.04 * np.sin(2.0 * theta)], axis=1)
handle_pts = np.stack([np.linspace(0.04, 0.10, 8), np.zeros(8), np.linspace(-0.03, 0.04, 8)], axis=1)
spout_pts = np.stack([np.zeros(4), np.linspace(0.04, 0.075, 4), np.linspace(0.02, 0.05, 4)], axis=1)
X_canon = np.vstack([body_pts, handle_pts, spout_pts])

# 唯一标准朝向下的专家示范抓取中心与夹爪正交姿态矩阵 R_grasp in SO(3)
p_grasp_canon = np.array([0.085, 0.0, 0.015])
R_grasp_canon = np.array([
    [-1.0, 0.0,  0.0],
    [ 0.0, 1.0,  0.0],
    [ 0.0, 0.0, -1.0],
])

centers_rbf = np.linspace(0.02, 0.12, 6)
gamma_rbf = 800.0


def extract_vn_basis(X_pts: np.ndarray):
    """提取平移不变质心与 SO(3) 等变向量神经元基底 (18, 3)，且对点排列完全置换不变。"""
    centroid = X_pts.mean(axis=0)                                        # (3,) 质心
    X_c = X_pts - centroid                                               # (N, 3) 消去平移 t
    dists = np.linalg.norm(X_c, axis=1, keepdims=True)                   # (N, 1) 旋转不变量
    pw_dists = np.linalg.norm(X_c[:, None, :] - X_c[None, :, :], axis=-1).mean(axis=1, keepdims=True)
    phi = np.hstack([
        np.exp(-gamma_rbf * (dists - centers_rbf[None, :]) ** 2),
        np.exp(-gamma_rbf * (pw_dists - centers_rbf[None, :]) ** 2),
    ]) / len(X_pts)                                                      # (N, 12) 对称权重
    V_lin = phi.T @ X_c                                                  # (12, 3) 线性等变向量
    V_cross = np.cross(V_lin[:6], V_lin[6:]) * 20.0                      # (6, 3) 叉积右手手性向量
    return centroid, np.vstack([V_lin, V_cross])                         # (18, 3)


def gram_schmidt_so3(u1: np.ndarray, u2: np.ndarray) -> np.ndarray:
    """Gram-Schmidt 正交化将两个等变向量映射为合法旋转矩阵 R in SO(3)。"""
    e1 = u1 / (np.linalg.norm(u1) + 1e-12)
    u2_orth = u2 - np.dot(u2, e1) * e1
    e2 = u2_orth / (np.linalg.norm(u2_orth) + 1e-12)
    e3 = np.cross(e1, e2)
    return np.column_stack([e1, e2, e3])


# 训练阶段：仅在【唯一一个标准摆放姿态】（含 0.5 mm 传感器噪声，零旋转增强！）上拟合权重
V_list, Y_list, X_jit_list = [], [], []
for _ in range(40):
    X_noisy = X_canon + rng.normal(0.0, 0.0005, size=X_canon.shape)
    c_i, V_i = extract_vn_basis(X_noisy)
    V_list.append(V_i)
    Y_list.append(np.vstack([p_grasp_canon - c_i, R_grasp_canon[:, 0], R_grasp_canon[:, 1]]))
    X_jit_list.append(X_noisy)

A_mat = sum(V @ V.T for V in V_list) + 1e-7 * np.eye(18)
B_mat = sum(T @ V.T for V, T in zip(V_list, Y_list))
W_vn = B_mat @ np.linalg.inv(A_mat)                                      # 向量通道权重 (3, 18)

# 对比基线：普通 PointNet（仅具点序置换不变性，无 SE(3) 等变性）
W_pn = rng.normal(0.0, 12.0, size=(3, 32))
b_pn = rng.normal(0.0, 0.5, size=(32,))
Phi_pn = np.hstack([np.array([np.maximum(0.0, X_n @ W_pn + b_pn).max(axis=0) for X_n in X_jit_list]), np.ones((40, 1))])
Y_pn_target = np.tile(np.concatenate([p_grasp_canon, R_grasp_canon[:, 0], R_grasp_canon[:, 1]]), (40, 1))
W_pn_out = np.linalg.pinv(Phi_pn.T @ Phi_pn + 1e-4 * np.eye(33)) @ (Phi_pn.T @ Y_pn_target)

# 验证 1：将茶杯绕 z 轴精确旋转 90 度 + 平移 + 乱序洗牌，检验机器精度级等变性！
R_z90 = np.array([[0.0, -1.0, 0.0], [1.0, 0.0, 0.0], [0.0, 0.0, 1.0]])
t_shift = np.array([0.35, -0.25, 0.15])
c0, V0 = extract_vn_basis(X_canon)
p0, R0 = c0 + (W_vn @ V0)[0], gram_schmidt_so3((W_vn @ V0)[1], (W_vn @ V0)[2])

X_rot90 = (X_canon @ R_z90.T + t_shift)[rng.permutation(len(X_canon))]
c90, V90 = extract_vn_basis(X_rot90)
p90, R90 = c90 + (W_vn @ V90)[0], gram_schmidt_so3((W_vn @ V90)[1], (W_vn @ V90)[2])
print(f"场景旋转90度+平移+乱序 -> 等变位置偏差={np.linalg.norm(p90 - (R_z90 @ p0 + t_shift)):.2e} m | 等变旋转偏差={np.linalg.norm(R90 - R_z90 @ R0):.2e}")


def random_so3(rng_obj: np.random.Generator) -> np.ndarray:
    Q, R_qr = np.linalg.qr(rng_obj.normal(size=(3, 3)))
    Q = Q @ np.diag(np.sign(np.diag(R_qr)))
    if np.linalg.det(Q) < 0:
        Q[:, 0] = -Q[:, 0]
    return Q


# 验证 2：在 50 个从未见过的任意三维旋转 SO(3) + 平移 + 含噪点云场景上测试零样本抓取泛化
pos_err_eq, rot_err_eq, pos_err_pn, rot_err_pn = [], [], [], []
for _ in range(50):
    R_rand = random_so3(rng)
    t_rand = rng.uniform(-0.4, 0.4, size=3)
    X_test = (X_canon @ R_rand.T + t_rand)[rng.permutation(len(X_canon))] + rng.normal(0.0, 0.0005, size=X_canon.shape)
    p_gt, R_gt = R_rand @ p_grasp_canon + t_rand, R_rand @ R_grasp_canon

    c_te, V_te = extract_vn_basis(X_test)
    pred_v = W_vn @ V_te
    p_hat_eq = c_te + pred_v[0]
    R_hat_eq = gram_schmidt_so3(pred_v[1], pred_v[2])

    feat_te = np.append(np.maximum(0.0, X_test @ W_pn + b_pn).max(axis=0), 1.0)
    out_pn = feat_te @ W_pn_out
    p_hat_pn = out_pn[:3]
    R_hat_pn = gram_schmidt_so3(out_pn[3:6], out_pn[6:9])

    pos_err_eq.append(np.linalg.norm(p_hat_eq - p_gt) * 1000.0)
    rot_err_eq.append(np.degrees(np.arccos(np.clip((np.trace(R_hat_eq.T @ R_gt) - 1.0) / 2.0, -1.0, 1.0))))
    pos_err_pn.append(np.linalg.norm(p_hat_pn - p_gt) * 1000.0)
    rot_err_pn.append(np.degrees(np.arccos(np.clip((np.trace(R_hat_pn.T @ R_gt) - 1.0) / 2.0, -1.0, 1.0))))

print(f"普通 PointNet (单姿态训练 -> 50随机SE3含噪测试): 位置误差={np.mean(pos_err_pn):.1f} mm | 姿态角误差={np.mean(rot_err_pn):.1f} deg")
print(f"SE(3)等变网络 (单姿态训练 -> 50随机SE3含噪测试): 位置误差={np.mean(pos_err_eq):.2f} mm | 姿态角误差={np.mean(rot_err_eq):.2f} deg")
```

运行输出：

```text
场景旋转90度+平移+乱序 -> 等变位置偏差=6.35e-16 m | 等变旋转偏差=1.32e-14
普通 PointNet (单姿态训练 -> 50随机SE3含噪测试): 位置误差=400.1 mm | 姿态角误差=133.0 deg
SE(3)等变网络 (单姿态训练 -> 50随机SE3含噪测试): 位置误差=1.51 mm | 姿态角误差=1.69 deg
```

请仔细品味这组对比：当场景旋转 $90^\circ$、大幅平移并打乱所有点序时，$SE(3)$ 等变网络的预测偏差仅为浮点机器精度量级的 `6.35e-16 m`！在仅凭**单次标准朝向示范**面对 50 种全新三维姿态与测量噪声时，普通 PointNet 位置偏飞了 `400.1 mm`、角度错乱 `133.0 deg` 完全无法抓取；而 $SE(3)$ 等变网络直接取得了 **`1.51 mm` 位置精度与 `1.69 deg` 姿态精度**——这就是把李群物理对称性写进神经网络骨髓带来的十倍乃至百倍样本效率飞跃！

---

## 6. 具身连接点：从本章通往机器人技术栈

- **$SO(3)/SE(3)$ 群作用与正交化参数化 → 刚体运动学与灵巧姿态表示**：本章通过两个等变三维向量经 Gram-Schmidt 构造合法旋转矩阵（6D 连续旋转表示法，避免了欧拉角万向节死锁与四元数双倍覆盖不连续性），直接衔接 [01 · 刚体运动学、$SO(3)/SE(3)$ 李群与空间几何](../../embodied-core/02-Spatial-Pose-and-Lie-Groups.md)。
- **PointNet 点云编码与等变模仿学习 → 三维扩散抓取策略（DP3 / EquiBot）**：现代三维模仿学习（如 3D Diffusion Policy 与等变扩散场 EDF）以单视角点云代替易受背景纹理干扰的 2D 图像，衔接 [10 · 几何深度与三维表示](../感知与多模态专题/10-几何深度与三维表示.md) 与 [09 · 模仿学习：ACT 与 Diffusion Policy](../../embodied-core/14-Visuomotor-Imitation-ACT-and-Diffusion.md)。
- **Neural ODE 与 RK4 连续向量场积分 → 流匹配动作块实时生成**：本章第 4 节的常微分方程连续流与高阶求解器，正是 [21 · 扩散、流匹配与条件生成](./21-扩散流匹配与条件生成.md) 及 [10 · VLA 基础模型：$\pi_0$ 与 OpenVLA](../../embodied-core/15-VLA-Foundation-Models-OpenVLA-Pi0-RTC.md) 高速推理的核心骨架。
- **消息传递图与局部几何 → 跨形态通用运动控制器**：将关节连杆建模为几何图可让单一策略泛化控制四足、六足与人形异构本体，呼应 [10 · 图表示与图神经网络](../10-图表示与图神经网络.md)。

---

## 7. 常见误区

- **把无序点云 `(B, N, 3)` 直接 `reshape` 展平输入全连接层**：忽视了点集 $N!$ 种等价排列顺序，导致同一物理点云因扫描顺序微变而输出剧烈跳变。
- **混淆“置换不变”与“空间刚体等变”**：标准 PointNet 虽然对点序洗牌完全不变，但内部 `pts @ W + b` 与逐坐标 `ReLU` 对三维旋转平移并不等变，未见过的旋转朝向仍会失效。
- **对自由方向向量错误叠加平移量 $+t$**：空间抓取点变换为 $R p + t$，而夹爪进近轴、表面法向量等自由向量仅发生纯旋转 $R v$，混加 $+t$ 会彻底破坏姿态正交性。
- **在向量神经元线性层中加入偏置项 `+b` 或直接套用逐坐标 `ReLU`**：常数偏置与绑定固定坐标轴的截断会瞬间击碎 $SO(3)$ 旋转交换律 $W(VR^\top) = (WV)R^\top$；非线性门控必须作用于范数或内积等旋转不变量之上。
- **在受重力约束的操作任务中盲目强加完整 $SO(3)$ 等变性**：倒茶、端汤等任务中竖直重力方向 $\vec{g}$ 打破了上下翻转对称性，此时应采用绕重力轴的 $SO(2)/SE(2)$ 水平等变架构，或将重力单位向量作为显式等变条件输入。

---

## 小结

- 几何深度学习以变换群对称性统一了现代网络设计：网格对应平移等变（CNN），图与点集对应置换对称（GNN / DeepSets / PointNet），三维物理操作对应刚体群 $SE(3)$ 等变。
- DeepSets 与 PointNet 通过“逐点独立共享映射 $\phi(x_i)$ + 跨点对称聚合（求和或逐通道最大值）”实现严格置换不变性，其中赢得通道最大值的稀疏子集构成了物体的关键几何骨架点。
- $SE(3)$ 等变网络利用去质心消除平移、无偏置向量神经元通道混合保持旋转交换律、范数/内积提取标量门控、叉积与 Gram-Schmidt 正交化重构合法 $SO(3)$ 姿态矩阵，使单姿态示范即可零样本泛化至全空间任意朝向。
- 连续时间 Neural ODE（高阶 RK4 积分）与在线卡尔曼滤波从时间演化维度补齐了深度动作流生成与多传感器状态融合的数学拼图。

---

## 练习与参考答案

1. **为什么 PointNet 对张量 `X`（形状 `(B, N, 3)`）做第一层特征提取时，只能沿最后一维共享权重映射为 `(B, N, 64)`，而绝不能沿着点数维 `N` 做线性混合矩阵乘法？**
   - **参考答案**：沿点数维 `N` 乘非对称权重矩阵会给第 `0` 号点与第 `1` 号点绑定不同权重，一旦相机有效采样点顺序洗牌或点数 `N` 增减，输出立即改变或维度报错；唯独逐点独立共享同一组权重，再经 `max` 或 `mean` 对称聚合消去 `N` 轴，才能严格满足置换不变性且兼容任意点数 `N`。
2. **设点云按行存储为 $X \in \mathbb{R}^{N \times 3}$，向量神经元特征为 $V \in \mathbb{R}^{C_{\mathrm{in}} \times 3}$。请用两行矩阵代数证明：当点云经历三维旋转 $R \in SO(3)$ 使 $V$ 变为 $V R^\top$ 时，带偏置的线性层 $f(V) = W V + B$（其中 $B \neq 0$）为什么破坏了旋转等变性？**
   - **参考答案**：旋转等变要求 $f(V R^\top) = f(V) R^\top$。展开左边得 $f(V R^\top) = W (V R^\top) + B = (W V) R^\top + B$，展开右边得 $f(V) R^\top = (W V + B) R^\top = (W V) R^\top + B R^\top$；对任意旋转矩阵 $R \neq I_3$，固定常数偏置满足 $B \neq B R^\top$，等式破裂，故向量神经元线性层必须省去偏置项。
3. **假设某机械臂要学习“把盛满热咖啡的无盖马克杯从桌角平稳端到托盘上”。此时应该给策略网络设计完整的三维 $SE(3)$ 等变性，还是水平面内的 $SE(2)$ 等变性？为什么？**
   - **参考答案**：应采用绕重力竖直轴旋转加三维平移的 $SE(2)$（或含竖直平移的 $SO(2) \times \mathbb{R}^3$）等变性，而非完整 $SE(3)$ 等变性。因为竖直向下的重力场打破了三维翻转对称性——杯子绕水平轴倾斜 $90^\circ$ 时咖啡已经洒光，此时最优动作是扶正或避让，而非把策略机械旋转 $90^\circ$ 去抓洒漏的杯身。
4. **在多传感器机器人定位中，已知里程计预测当前位置均值为 $5.0\,\text{m}$、方差为 $0.9\,\text{m}^2$，视觉信标当前测量值为 $5.6\,\text{m}$、测量方差为 $0.3\,\text{m}^2$。求一步卡尔曼滤波更新后的位置均值与后验方差。**
   - **参考答案**：卡尔曼增益 $K = \frac{0.9}{0.9 + 0.3} = 0.75$（更信任噪声方差更小的视觉信标）；更新后位置均值为 $5.0 + 0.75 \times (5.6 - 5.0) = 5.45\,\text{m}$，后验方差缩减为 $(1 - 0.75) \times 0.9 = 0.225\,\text{m}^2$。

---

## 参考与来源

- [Bronstein, M. M., Bruna, J., Cohen, T., & Veličković, P. (2021) — Geometric Deep Learning: Grids, Groups, Graphs, Geodesics, and Gauges](https://arxiv.org/abs/2104.13478)
- [Zaheer, M., et al. (2017) — Deep Sets, NeurIPS](https://arxiv.org/abs/1703.06114)
- [Qi, C. R., Su, H., Mo, K., & Guibas, L. J. (2017) — PointNet: Deep Learning on Point Sets for 3D Classification and Segmentation, CVPR](https://arxiv.org/abs/1612.00593)
- [Deng, C., et al. (2021) — Vector Neurons: A General Framework for SO(3)-Equivariant Networks, ICCV](https://arxiv.org/abs/2104.12229)
- [Satorras, V. G., Hoogeboom, E., & Welling, M. (2021) — E(n) Equivariant Graph Neural Networks (EGNN), ICML](https://arxiv.org/abs/2102.09844)
- [Ryu, H., et al. (2023) — Equivariant Descriptor Fields: SE(3)-Equivariant Energy-Based Models for End-to-End Visual Robotic Manipulation Learning, ICRA](https://arxiv.org/abs/2206.08321)
- [Chen, R. T. Q., Rubanova, Y., Bettencourt, J., & Duvenaud, D. (2018) — Neural Ordinary Differential Equations, NeurIPS](https://arxiv.org/abs/1806.07366)
- [Prince, S. J. D. (2023) — Understanding Deep Learning & Online Extensions (MIT Press)](https://udlbook.github.io/udlbook/)
