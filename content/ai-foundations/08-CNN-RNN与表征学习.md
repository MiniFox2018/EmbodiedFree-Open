# 08 · CNN、RNN 与表征学习：结构归纳偏置与流形编码

> **学习目标**：从结构归纳偏置（Inductive Bias）的统一视角，掌握二维卷积的局部连接、权重共享、平移等变性破缺边界、输出尺寸与感受野递推公式，推演 ResNet 残差恒等高速路化解深层退化的梯度机理；攻克循环神经网络（RNN/LSTM/GRU）的隐藏状态记忆递推、随时间反向传播（BPTT）连乘谱半径瓶颈与梯度截断（TBPTT）；贯通从静态词向量到上下文编码及 InfoNCE 对比表征超球面流形的演进逻辑，并用纯 NumPy 动手验证视觉卷积等变性与机器人关节历史工况辨识。

> **前置建议**：建议先掌握多层感知机、链式求导与矩阵范数概念，可参考 [01 · 线性代数与矩阵微积分](./01-线性代数与矩阵微积分.md) 与 [07 · 深度学习基础](./07-深度学习基础.md)；各分支完整算子实现可延伸阅读 [卷积神经网络与经典架构](./深度学习专题/02-卷积神经网络与经典架构.md) 与 [序列模型与机器翻译](./深度学习专题/03-序列模型与机器翻译.md)。

---

## 1. 归纳偏置（Inductive Bias）：全连接网络为何在图像与时间前碰壁？

### 1.1 高维像素灾难与“平移失忆症”

在上一章（[07 · 深度学习基础](./07-深度学习基础.md)）中，全连接多层感知机（MLP）把输入当成一排没有任何拓扑秩序的数字列表：每一个隐藏神经元都一视同仁地连接每一个输入分量。这种“零先验假设”的设计一旦遇上真实的腕部相机图像或连续传感器流，立刻撞上两堵高墙：

1. **参数量爆炸**：一张普通的 $224 \times 224 \times 3$ 彩色图像展平后有 $150{,}528$ 个数值；哪怕第 1 隐藏层只放 $1{,}000$ 个神经元，单层权重矩阵也高达 $150{,}528 \times 1{,}000 \approx 1.5 \times 10^8$ 个参数（约占 `600 MB` 显存），在有限样本上极易严重过拟合。
2. **空间与时间拓扑彻底丢失**：在展平向量里，上下相邻两行像素隔开了整整几百个下标。如果桌面上的螺丝仅仅向右平移了 $2$ 个像素，输入向量的活跃维度就全盘换血，全连接网络在左边刚学会的“螺丝边缘”权重，换到右边竟成了一张白纸！

机器学习理论将**“模型在看到训练数据之前，通过网络拓扑预先注入的领域结构假设”**称为**归纳偏置（Inductive Bias）**。天下没有免费午餐：唯有把物理世界的对称性（空间局部相关性、平移对称性、时间马尔可夫因果性）镌刻进网络连线方式，才能用极少的参数高效泛化：

| 神经网络家族 | 核心处理对象 | 注入的结构归纳偏置 | 参数复用维度 |
| :--- | :--- | :--- | :--- |
| **全连接 MLP** | 无序表格 / 低维状态向量 | 几乎无结构先验（全对全稠密连接） | 不跨特征维共享 |
| **卷积网络 CNN** | 规则网格（2D 图像 / 1D 波形） | **局部连接** + **空间权重共享（平移等变）** | 跨空间坐标 $(i, j)$ 共享卷积核 |
| **循环网络 RNN** | 变长时序流（传感器历史 / 语音） | **循环状态递推** + **时间步权重共享** | 跨时间步 $t = 1 \dots T$ 共享转移矩阵 |

### 1.2 从一笔参数账看清归纳偏置的威力

让我们亲手算一笔参数账：设输入是一张 $32 \times 32 \times 3$（高 $32$、宽 $32$、RGB 三通道）的小图，希望提取出 $30 \times 30 \times 8 = 7{,}200$ 个中间特征值：

- **若用全连接层**：输入展平为 $32 \times 32 \times 3 = 3{,}072$ 维，输出 $7{,}200$ 维，含偏置共需 $(3{,}072 + 1) \times 7{,}200 = \mathbf{22{,}125{,}600}$ 个可训练参数！
- **若用 $8$ 个 $3 \times 3$ 卷积核（步长 $1$、无填充）**：每个卷积核只盯住 $3 \times 3 \times 3 = 27$ 个局部输入并配 $1$ 个偏置，在整张图上滑动复用，全部可训练参数仅有 $(3 \times 3 \times 3 + 1) \times 8 = \mathbf{224}$ 个！

整整压缩了近 **十万倍（$98{,}775\times$）**！请注意：这并非因为卷积算子有什么“天生读懂物体的灵魂”，纯粹是因为**局部连接砍掉了远距冗余连线，而空间权重共享强迫模型在左上角和右下角使用同一把特征尺子**。

---

## 2. 卷积神经网络（CNN）：空间筛网、感受野与残差高速路

### 2.1 二维多通道卷积公式、形状推演与 `4x4` 手算

在深度学习框架中，俗称的“卷积层（Conv2D）”在数学上严格对应**不翻转核的二维离散互相关（Cross-Correlation）**。可以把每一个卷积核想象成一把拿着小手电筒在图像网格上逐格扫描的**「局部图案筛网」**：手电筒照到哪里，就把核权重与那块像素逐元素相乘再求和——图案越匹配，内积响应越明亮！

设输入特征图 $X \in \mathbb{R}^{C_{\text{in}} \times H_{\text{in}} \times W_{\text{in}}}$，使用 $C_{\text{out}}$ 个空间尺寸为 $K_h \times K_w$ 的四维卷积核张量 $W \in \mathbb{R}^{C_{\text{out}} \times C_{\text{in}} \times K_h \times K_w}$，配偏置 $b \in \mathbb{R}^{C_{\text{out}}}$、边界零填充 $p$（Padding）、滑动步长 $s$（Stride）与空洞膨胀率 $d$（Dilation），则第 $c_{\text{out}}$ 个输出通道在网格坐标 $(i, j)$ 处的响应定义为：

$$Y_{c_{\text{out}}, i, j} = b_{c_{\text{out}}} + \sum_{c=1}^{C_{\text{in}}} \sum_{u=0}^{K_h - 1} \sum_{v=0}^{K_w - 1} W_{c_{\text{out}}, c, u, v} \, \tilde{X}_{c, \, s \cdot i + d \cdot u, \, s \cdot j + d \cdot v}$$

逐个拆解式中的几何角色：

- $\tilde{X}$：在原图 $X$ 四周各补 $p$ 圈零像素后的扩展特征图（尺寸变为 $(H_{\text{in}} + 2p) \times (W_{\text{in}} + 2p)$）；
- $C_{\text{in}}$ 求和：**每一个输出通道的卷积核都必须同时穿透全部 $C_{\text{in}}$ 个输入通道**（例如 RGB 图像的核厚度恒为 $3$），将所有通道的局部匹配度汇总成一张单通道响应图；$C_{\text{out}}$ 个核就叠成 $C_{\text{out}}$ 张输出特征图；
- 空洞率 $d \ge 1$：核元素之间每隔 $d - 1$ 个像素采样一次（标准紧密卷积 $d = 1$），从而在不增加任何参数量的前提下撑开扫描跨度 $d(K_h - 1) + 1$。

由此直接导出卷积/池化层最常用的**输出空间尺寸公式**（向下取整）：

$$H_{\text{out}} = \left\lfloor \frac{H_{\text{in}} + 2p - d(K_h - 1) - 1}{s} \right\rfloor + 1$$

例如常用的“等尺寸卷积”配方：$K_h = 3, s = 1, d = 1, p = 1$，代入得 $H_{\text{out}} = \lfloor H_{\text{in}} + 2 - 2 - 1 \rfloor + 1 = H_{\text{in}}$，特征图高宽保持不变。

我们亲手算一个 $4 \times 4$ 单通道深度图通过 $3 \times 3$ **垂直边缘检测核**（$p=0, s=1, d=1, b=0$）的例子：设左半边高台像素值为 $10$，右半边桌面像素值为 $0$：

$$X = \begin{bmatrix} 10 & 10 & 0 & 0 \\ 10 & 10 & 0 & 0 \\ 10 & 10 & 0 & 0 \\ 10 & 10 & 0 & 0 \end{bmatrix}, \qquad W = \begin{bmatrix} -1 & 0 & 1 \\ -1 & 0 & 1 \\ -1 & 0 & 1 \end{bmatrix}$$

输出尺寸为 $\lfloor (4 - 3)/1 \rfloor + 1 = 2$（即 $2 \times 2$）：

- 左上窗口 $(i=0, j=0)$ 覆盖第 $0\sim 2$ 行、第 $0\sim 2$ 列：左列三个 $10$ 乘 $-1$ 得 $-30$，中列乘 $0$ 得 $0$，右列三个 $0$ 乘 $+1$ 得 $0$，合计 $Y_{0,0} = -30$；
- 右上窗口 $(i=0, j=1)$ 覆盖第 $1\sim 3$ 列：左列三个 $10$ 乘 $-1$ 得 $-30$，中列和右列均为 $0$，合计 $Y_{0,1} = -30$；同理第 $1$ 行 $Y_{1,0} = -30, Y_{1,1} = -30$——亮暗交界处的悬崖边缘被精准提取为强烈的负峰值！

**硬件底层揭秘（GPU 如何避免四重 `for` 循环？`im2col` 展开加速）**：在 cuDNN 等底层算子库中，硬件绝不会傻傻地按空间坐标跑慢速循环，而是通过 **`im2col`（Image-to-Column）** 内存重排，把每个 $K_h \times K_w \times C_{\text{in}}$ 的局部滑动窗口直接拉平成矩阵的一行，同时把 $C_{\text{out}}$ 个卷积核拉平成矩阵的各列——于是整层二维卷积瞬间化归为**一次满载 Tensor Core 算力的通用稠密矩阵乘法（GEMM）**！例如上方 $4\times 4$ 图像的 $4$ 个 $3\times 3$ 窗口展开为 `(4, 9)` 矩阵，右乘拉平的 `(9, 1)` 核向量，一步矩阵乘即得 `(4, 1)` 再折回 `(2, 2)`：

```python
import numpy as np

img_4x4 = np.array([[10.0, 10.0, 0.0, 0.0]] * 4)
kernel_v = np.array([[-1.0, 0.0, 1.0], [-1.0, 0.0, 1.0], [-1.0, 0.0, 1.0]])

# im2col：将 4 个 3x3 滑动窗口拉平堆叠为 (4, 9) 矩阵，执行单次矩阵乘法
patches_col = np.array([img_4x4[i : i + 3, j : j + 3].ravel() for i in range(2) for j in range(2)])
y_gemm = (patches_col @ kernel_v.ravel()).reshape(2, 2)
print("im2col 展开矩阵形状:", patches_col.shape, "| 单次 GEMM 输出:\n", y_gemm)
```

运行输出：

```text
im2col 展开矩阵形状: (4, 9) | 单次 GEMM 输出:
 [[-30. -30.]
 [-30. -30.]]
```

### 2.2 平移等变性 vs 平移不变性，以及两条隐蔽的破缺边界

在机器人视觉讨论中，“平移等变（Equivariance）”与“平移不变（Invariance）”经常被混为一谈，但它们的数学定义与适用任务截然相反。记 $T_\Delta$ 为将图像向右平移 $\Delta$ 个像素的算子：

- **平移等变性 $f(T_\Delta(X)) = T_\Delta(f(X))$**：“物体往右移一步，特征响应图也原封不动往右移一步”。**机械臂抓取点定位与语义分割极度依赖等变性**——杯子移了，预测出的抓取坐标必须跟着精确移动！
- **平移不变性 $f(T_\Delta(X)) = f(X)$**：“物体往右移一步，最终输出纹丝不动”。图像级分类（判断“画面里有没有灭火器”）追求不变性，早期常靠最大池化（Max Pooling）或全局平均池化（Global Average Pooling）抹平局部位置微小偏移。

**专家级边界警示：不要把整条现代 CNN 盲目当成严格平移等变或不变系统！** 有两个工程操作会悄悄破坏完美对称性：

1. **零填充（Zero Padding $p > 0$）泄露绝对坐标**：四周补上的一圈黑边 `0` 相当于给画框钉上了绝对坐标参照物，多层卷积能借此反推出当前像素离画框边缘有多远。
2. **大步长下采样（Stride $s \ge 2$ 或池化）引发网格混叠（Aliasing）**：当步长为 $2$ 时，卷积核只踩在偶数网格 `0, 2, 4...` 上。只要输入图像仅仅平移 **奇数（$1$ 个）像素**，原本正对卷积核中心的峰值就会滑进采样缝隙里，导致特征图数值发生剧变而非单纯平移！

### 2.3 感受野递推与视觉骨干演进：ResNet 残差高速路精髓

单个 $3 \times 3$ 卷积核只能看见 $3 \times 3$ 的指甲盖区域，CNN 是如何看懂整把椅子的？靠多层堆叠逐级扩大**有效感受野（Receptive Field，即第 $l$ 层一个像素能回溯感知到的原图区域边长 $R_l$）**。设输入原图 $R_0 = 1$，第 $l$ 层等效核宽 $k_l' = d_l(k_l - 1) + 1$，则递推公式为：

$$R_l = R_{l-1} + (k_l' - 1) \prod_{m=1}^{l-1} s_m$$

心算验证：连续叠两层标准 $3 \times 3$ 卷积（$s=1, d=1$），第 1 层 $R_1 = 1 + 2 = 3$，第 2 层 $R_2 = 3 + 2 \times 1 = 5$——**两层 $3 \times 3$ 串联拥有与单层 $5 \times 5$ 完全相同的 $5 \times 5$ 感受野**，单通道参数却从 $25$ 降到 $2 \times 9 = 18$，还多赚了一次 ReLU 非线性折叠！

若在不损失空间分辨率（保持步长 $s = 1$）的前提下急需看清整张桌面（如语义分割或密集抓取热力图），只需指数递增**空洞率（Dilated Convolution）**：

- 第 1 层设 $k_1 = 3, d_1 = 1$：等效核宽 $k_1' = 3$，感受野 $R_1 = 3$；
- 第 2 层设 $k_2 = 3, d_2 = 2$：等效核宽 $k_2' = 2\times(3 - 1) + 1 = 5$，感受野跃升至 $R_2 = 3 + 4 = 7$；
- 第 3 层设 $k_3 = 3, d_3 = 4$：等效核宽 $k_3' = 4\times(3 - 1) + 1 = 9$，感受野暴涨至 $R_3 = 7 + 8 = \mathbf{15}$！

仅仅三层共 $27$ 个单通道权重，无需任何池化缩小特征图，视野便瞬间覆盖 $15 \times 15$ 区域（注意边界：若连续多层使用相同大空洞率而不穿插 $d=1$，采样点会呈棋盘状漏检细小物体，工程上称为**网格效应 Gridding Artifact**，常以 `[1, 2, 5]` 互质锯齿空洞率化解）。这正是从 LeNet、AlexNet 到 VGG 与 DeepLab 确立的感受野设计精髓（更多算子细节见 [卷积神经网络与经典架构](./深度学习专题/02-卷积神经网络与经典架构.md)）。

然而当层数突破 $20$ 层迈向 $56$ 层时，研究者遇到了诡异的**深层退化（Degradation）危机**：更深的普通卷积网络连**训练集误差**都比浅层网络更差！原因并非过拟合，而是深层连乘优化病态——让几层非线性权重去硬凑一个“什么都不改的恒等映射 $H(x) = x$”难如登天。

2015 年何恺明提出的 **ResNet（残差网络）** 用一条神来之笔的**跨层恒等捷径（Skip / Residual Connection）** 彻底打通了百层深网，至今仍是机器人视觉策略（如 ACT 与 Diffusion Policy 中的 ResNet-18）最稳健的视觉主干：

$$h^{(l+1)} = h^{(l)} + \mathcal{F}\bigl(h^{(l)}; \Theta^{(l)}\bigr)$$

为什么把学目标 $H(x)$ 改成学**残差修正量 $\mathcal{F}(x) = H(x) - x$** 就能救命？从第 $L$ 层向第 $l$ 层做反向传播链式求导，答案一目了然：

$$\frac{\partial \mathcal{L}}{\partial h^{(l)}} = \frac{\partial \mathcal{L}}{\partial h^{(L)}} \prod_{m=l}^{L-1} \left(I + \frac{\partial \mathcal{F}(h^{(m)})}{\partial h^{(m)}}\right) = \frac{\partial \mathcal{L}}{\partial h^{(L)}} + \frac{\partial \mathcal{L}}{\partial h^{(L)}} \cdot (\text{交叉残差导数项})$$

单位矩阵 $I$ 就像在层与层之间铺设了一条**零损耗光纤直通车**！哪怕中间所有残差分支权重初始化极小、$\frac{\partial \mathcal{F}}{\partial h} \approx 0$，顶层的误差梯度 $\frac{\partial \mathcal{L}}{\partial h^{(L)}}$ 依然能乘着 $I$ 毫发无损地直达第 1 层！下面用纯 NumPy 一次性验证 `4x4` 边缘卷积、步长混叠与 30 层残差梯度高速路：

```python
import numpy as np

# 1. 验证 4x4 阶跃图与 3x3 垂直边缘核卷积，以及步长 s=1 等变性 vs s=2 平移混叠
kernel_v = np.array([[-1.0, 0.0, 1.0], [-1.0, 0.0, 1.0], [-1.0, 0.0, 1.0]])


def conv2d_valid(x: np.ndarray, k: np.ndarray, stride: int = 1) -> np.ndarray:
    H, W = x.shape
    Kh, Kw = k.shape
    out = np.zeros(((H - Kh) // stride + 1, (W - Kw) // stride + 1))
    for i in range(out.shape[0]):
        for j in range(out.shape[1]):
            out[i, j] = np.sum(x[i * stride : i * stride + Kh, j * stride : j * stride + Kw] * k)
    return out


img_4x4 = np.array([[10.0, 10.0, 0.0, 0.0]] * 4)
print("4x4 垂直边缘卷积结果:\n", conv2d_valid(img_4x4, kernel_v, stride=1))

canvas_a, canvas_b = np.zeros((6, 6)), np.zeros((6, 6))
canvas_a[:, 2:4] = 10.0  # 亮条位于第 2~3 列
canvas_b[:, 3:5] = 10.0  # 整体向右平移 1 个像素（第 3~4 列）
fa_s1, fb_s1 = conv2d_valid(canvas_a, kernel_v, 1), conv2d_valid(canvas_b, kernel_v, 1)
fa_s2, fb_s2 = conv2d_valid(canvas_a, kernel_v, 2), conv2d_valid(canvas_b, kernel_v, 2)
print(f"Stride=1 平移等变对齐误差: {np.max(np.abs(fa_s1[:, :-1] - fb_s1[:, 1:])):.1f}")
print(f"Stride=2 平移前首行: {fa_s2[0]} | 右移 1px 后首行: {fb_s2[0]} (混叠突变！)")

# 2. 验证 30 层普通连乘 vs ResNet 残差恒等高速路的反向梯度范数（初始梯度范数 = 1.0）
np.random.seed(42)
Ws = [np.random.randn(64, 64) * 0.05 for _ in range(30)]
g_plain = np.ones((1, 64)) / 8.0
g_res = np.ones((1, 64)) / 8.0
for W in reversed(Ws):
    g_plain = g_plain @ W.T
    g_res = g_res @ (np.eye(64) + W.T)
print(f"穿过 30 层后梯度范数 | 普通深网: {np.linalg.norm(g_plain):.4e} | ResNet 残差网: {np.linalg.norm(g_res):.4f}")
```

运行输出：

```text
4x4 垂直边缘卷积结果:
 [[-30. -30.]
 [-30. -30.]]
Stride=1 平移等变对齐误差: 0.0
Stride=2 平移前首行: [ 30. -30.] | 右移 1px 后首行: [ 0. 30.] (混叠突变！)
穿过 30 层后梯度范数 | 普通深网: 6.8677e-13 | ResNet 残差网: 14.1942
```

### 2.4 经典视觉架构演进与具身 Spatial Softmax 坐标瓶颈

纵观计算机视觉十年演进，每一代标志性 CNN 都对应着一次清晰的归纳偏置升级（具体算子实操见 [图像表征、卷积与视觉训练](./感知与多模态专题/05-图像表征卷积与视觉训练.md)）：

| 经典架构 | 核心结构创新 | 留给现代视觉与具身感知的长期遗产 |
| :--- | :--- | :--- |
| **LeNet-5** | 卷积 + 池化 + 全连接端到端反传 | 奠定局部感受野与空间权重共享的基本范式 |
| **AlexNet** | ReLU 非线性 + Dropout + 双 GPU 大规模训练 | 终结手工算子时代，证明深层激活不饱和的威力 |
| **VGG** | 全程统一堆叠 $3 \times 3$ 小卷积核倍增通道 | 确立“小核深叠替代大核”的模块化积木设计规则 |
| **Inception** | 同层并行 $1\times 1$、$3\times 3$、$5\times 5$ 分支 | 用 $1\times 1$ 逐点卷积做跨通道瓶颈降维，融合多尺度感受野 |
| **ResNet** | 跨层恒等捷径 $h + \mathcal{F}(h)$ + 瓶颈块 | 根治深层退化，至今仍是机器人模仿学习首选轻量视觉骨干 |
| **DenseNet / SENet** | 密集特征拼接复用 / 通道注意力全局重标定 | 按任务动态放大关键特征通道、抑制背景噪声通道 |

**具身视觉关键改造（为什么机器人策略网络要换掉全局平均池化 GAP？）**：图像分类 ResNet 在最后一层习惯用全局平均池化把 $(C, H, W)$ 特征图直接求均值压成 $(C,)$ 向量，这虽然换来了平移不变性，却把机械臂最急需的**“目标杯子究竟在画面左上角还是右下角”的二维像素坐标彻底抹平了**！

为此，端到端灵巧操作网络（如经典的视觉运动控制与 Diffusion Policy）普遍将末层池化替换为可微分的 **Spatial Softmax（空间软求极大坐标算子）**：对第 $c$ 个通道的特征图 $F_c \in \mathbb{R}^{H \times W}$ 先在二维平面上做 Softmax 归一化成概率分布 $P_{c, i, j}$，再与归一化网格坐标 $(x_{i,j}, y_{i,j}) \in [-1, 1]^2$ 求加权期望：

$$P_{c, i, j} = \frac{\exp(F_{c, i, j})}{\sum_{u=1}^{H} \sum_{v=1}^{W} \exp(F_{c, u, v})}, \qquad (\hat{x}_c, \hat{y}_c) = \sum_{i=1}^{H} \sum_{j=1}^{W} P_{c, i, j} \cdot (x_{i, j}, y_{i, j})$$

这一算子不含任何额外参数，却能把 $C$ 张高维特征图瞬间浓缩为 $2C$ 个亚像素级精度的**连续二维视觉关键点坐标**，直接喂给下游机械臂动作头！

---

## 3. 循环神经网络（RNN）：时间状态记忆、BPTT 与门控自救

### 3.1 部分可观测世界与隐藏状态递推

在真实物理世界里，单帧观测往往是**部分可观测（Partially Observable, POMDP）**的：只看一张照片里悬在半空的网球，你分不清它正在向上飞还是往下掉；只读当前 $1\,\text{ms}$ 的关节角，机器人无从知晓脚下踩的是湿滑冰面还是粗糙橡胶，也算不出手爪里拎的水壶有多重。

为了赋予模型“跨时间记忆”，**循环神经网络（Recurrent Neural Network, RNN）** 维护一个固定维度的**隐藏状态向量 $h_t \in \mathbb{R}^{d_h}$** 作为动态工作记忆：每到时刻 $t$，它把当前新观测 $x_t \in \mathbb{R}^{d_x}$ 与上一时刻记忆 $h_{t-1}$ 融合更新，且**所有时间步严格共享同一套权重 $(W_{xh}, W_{hh}, b_h)$**：

$$h_t = \tanh\bigl(W_{xh} x_t + W_{hh} h_{t-1} + b_h\bigr), \qquad \hat{y}_t = W_{hy} h_t + b_y$$

我们用一维标量参数（$w_{xh} = 0.5, w_{hh} = 0.8, b_h = 0$，初始记忆 $h_0 = 0$）亲手推演两步，看看**顺序敏感性**是如何自然涌现的：

- 若输入脉冲按**先正后负**顺序到达 $(x_1 = 2.0, x_2 = -1.0)$：
  - $t=1$：$h_1 = \tanh(0.5 \times 2.0 + 0.8 \times 0) = \tanh(1.0) \approx 0.7616$；
  - $t=2$：$z_2 = 0.5 \times (-1.0) + 0.8 \times 0.7616 = 0.1093 \implies h_2 = \tanh(0.1093) \approx \mathbf{+0.1088}$（尽管 $x_2$ 为负，第一步的正向历史冲量仍使状态维持正值！）。
- 若把完全相同的两个数字**颠倒顺序** $(x_1 = -1.0, x_2 = 2.0)$：
  - $t=1$：$h_1 = \tanh(-0.5) \approx -0.4621$；
  - $t=2$：$z_2 = 1.0 + 0.8 \times (-0.4621) = 0.6303 \implies h_2 = \tanh(0.6303) \approx \mathbf{+0.5583} \neq 0.1088$！

### 3.2 随时间反向传播（BPTT）的谱半径瓶颈、截断梯度与 LSTM/GRU

训练 RNN 时，我们将循环图沿时间轴 $t = 1 \dots T$ 展开成一层接一层的深网执行反向传播，称为**随时间反向传播（Backpropagation Through Time, BPTT）**。考察时刻 $T$ 的状态对早期时刻 $k$ 状态的雅可比连乘导数：

$$\frac{\partial h_T}{\partial h_k} = \prod_{t=k+1}^{T} \frac{\partial h_t}{\partial h_{t-1}} = \prod_{t=k+1}^{T} \operatorname{diag}\bigl(1 - h_t^2\bigr) W_{hh}^\top$$

与第 07 章深层网络不同的是，这里的转移矩阵 $W_{hh}$ 是**同一个矩阵反复自乘 $(T - k)$ 次**！设 $W_{hh}$ 的最大奇异值为 $\sigma_{\max}(W_{hh})$：

1. **长程遗忘（梯度消失）**：当有效谱半径小于 $1$（且 $1 - h_t^2 \le 1$）时，连乘指数衰减至 $0$，模型无法把第 $100$ 步的摔倒惩罚归因给第 $5$ 步的姿态偏差。
2. **数值悬崖（梯度爆炸）**：当 $\sigma_{\max}(W_{hh}) > 1$ 时，连乘呈指数级暴涨冲毁参数。工程上有两把标准手术刀：一是**全局梯度范数裁剪（Gradient Clipping）**，当总梯度范数 $\|g\|_2 > \tau$ 时按 $g \leftarrow g \cdot \frac{\tau}{\|g\|_2}$ 保持方向强行限幅；二是**截断随时间反向传播（Truncated BPTT, TBPTT）**，前向状态 $h_t$ 照常无限流式传递，但反向梯度每隔固定窗口 $K$ 步就调用 `detach` 切断历史计算图，在显存开销与中期记忆之间取得平衡。

为了从架构根源拯救长程记忆，**LSTM（长短期记忆网络）**把单一隐藏状态拆分为两条分工明确的信息流——好比一位随身携带**“笔记本（长期细胞状态 $c_t$）”**与**“当前口头摘要（短期隐藏状态 $h_t$）”**的巡检工程师，在每一步用三枚取值于 $(0, 1)$ 的 Sigmoid 软门控阀门决定“擦除多少旧笔记、写入多少新观察、对外朗读多少内容”：

$$
\begin{aligned}
f_t &= \sigma\bigl(W_f [h_{t-1}, x_t] + b_f\bigr) && \text{（遗忘门：接近 } 0 \text{ 擦除旧记忆，接近 } 1 \text{ 完整保留）} \\
i_t &= \sigma\bigl(W_i [h_{t-1}, x_t] + b_i\bigr), \quad \tilde{c}_t = \tanh\bigl(W_c [h_{t-1}, x_t] + b_c\bigr) && \text{（输入门与候选新信息：筛选当前关键事件）} \\
c_t &= f_t \odot c_{t-1} + i_t \odot \tilde{c}_t && \text{（细胞状态加法更新：线性记忆主干道）} \\
o_t &= \sigma\bigl(W_o [h_{t-1}, x_t] + b_o\bigr), \quad h_t = o_t \odot \tanh(c_t) && \text{（输出门：按需提取当前步对外暴露的工作状态）}
\end{aligned}
$$

请将第三行核心方程 $c_t = f_t \odot c_{t-1} + i_t \odot \tilde{c}_t$ 与上一节 ResNet 的 $h^{(l+1)} = h^{(l)} + \mathcal{F}(h^{(l)})$ 并排对照！当网络学会将无关时间步的遗忘门打开至 $f_t \approx 1$、输入门关小至 $i_t \approx 0$ 时，时间偏导 $\frac{\partial c_t}{\partial c_{t-1}} \approx f_t \approx 1$——**LSTM 本质上就是在时间轴上铺设了一条受门控调节的残差恒等高速路！** 随后的 **GRU（门控循环单元）**进一步将遗忘门与输入门合并为单一更新门 $z_t$（写作 $h_t = (1 - z_t) \odot h_{t-1} + z_t \odot \tilde{h}_t$），省去独立细胞状态，参数减少约四分之一，在中小规模机器人本体历史编码中更为轻快。

今天，虽然在大规模离线预训练中 Transformer 凭借任意位置 $O(1)$ 直连与矩阵并行取代了串行 RNN（详见下一章 [09 · Transformer 与 LLM 演进](./09-Transformer与LLM演进.md)），但 **RNN / GRU 的循环状态思想绝未过时**：在 500 Hz 嵌入式机器人运动控制与现代线性状态空间模型（SSM / Mamba）中，RNN 每步推理只需固定的 $O(1)$ 内存状态更新，无需像 Transformer 那样背负随时间无限膨胀的 KV Cache。下面用 NumPy 实测 RNN 顺序敏感性与转移矩阵奇异值（含正交初始化 $\sigma_{\max}=1.0$）在 25 步反传中的鲜明反差：

```python
import numpy as np


# 1. 验证两步标量 RNN 的严格语序/时序敏感性
def run_2step_rnn(x1: float, x2: float) -> tuple[float, float]:
    h1 = np.tanh(0.5 * x1 + 0.8 * 0.0)
    h2 = np.tanh(0.5 * x2 + 0.8 * h1)
    return round(float(h1), 4), round(float(h2), 4)


print("输入顺序 A (2.0, -1.0) -> (h1, h2):", run_2step_rnn(2.0, -1.0))
print("输入顺序 B (-1.0, 2.0) -> (h1, h2):", run_2step_rnn(-1.0, 2.0))

# 2. 验证转移矩阵最大奇异值 sigma_max 对 25 步 BPTT 梯度的指数支配效应
np.random.seed(0)
Q_orth, _ = np.linalg.qr(np.random.randn(16, 16))  # 构造严格正交矩阵，所有奇异值恒为 1.0
for sigma in [0.6, 1.0, 1.4]:
    W_rec = sigma * Q_orth
    g = np.ones((1, 16)) / 4.0                     # 初始上游梯度范数为 1.0
    for _ in range(25):
        g = g @ W_rec.T
    print(f"BPTT 反传 25 步 | sigma_max={sigma:.1f} -> 梯度范数 = {np.linalg.norm(g):.4e}")
```

运行输出：

```text
输入顺序 A (2.0, -1.0) -> (h1, h2): (0.7616, 0.1088)
输入顺序 B (-1.0, 2.0) -> (h1, h2): (-0.4621, 0.5583)
BPTT 反传 25 步 | sigma_max=0.6 -> 梯度范数 = 2.8430e-06
BPTT 反传 25 步 | sigma_max=1.0 -> 梯度范数 = 1.0000e+00
BPTT 反传 25 步 | sigma_max=1.4 -> 梯度范数 = 4.4999e+03
```

这也解释了一个重要的工程技巧：初始化 RNN / GRU 的循环矩阵 $W_{hh}$ 时，工业界常优先采用**正交初始化（Orthogonal Initialization，令初始奇异值全为 $1.0$）**，使起步阶段的跨时间步梯度既不衰减也不爆炸！

---

## 4. 表征学习与流形几何：从词嵌入到 InfoNCE 超球面

### 4.1 从独热孤岛、静态词向量到上下文动态表征

不仅像素和关节信号需要表征，离散语言符号同样如此。早期的独热编码（One-Hot）把词表第 $i$ 个词表成仅第 $i$ 位为 $1$ 的超高维稀疏向量 $e_i \in \{0, 1\}^V$，任意两个不同词的内积恒为 $0$——在机器眼里，`"拧紧"` 与 `"旋紧"` 的距离，竟然和 `"拧紧"` 与 `"香蕉"` 一样遥远！

NLP 表征学习经历了清晰的三代跃迁（详见 [词向量与子词建模](./语言与文本专题/02-词向量与子词建模.md) 与 [NLP预训练与应用](./深度学习专题/08-NLP预训练与应用.md)）：

- **第一代 · 静态分布式词向量（Word2Vec / GloVe / FastText）**：基于语言学家 Firth“观其伴而知其义（上下文相似则语义相近）”的分布假说，将词表索引映射为稠密低维实向量 $v_w \in \mathbb{R}^d$（如 $d = 300$）：
  - **Word2Vec** 提供两种对称训练任务：**CBOW** 用周围窗口词平均预测中心词，**Skip-Gram** 用中心词预测周围词；为了避开每次在十万词表上算全量 Softmax 分母的天价开销，引入**负采样（Negative Sampling）**，把多分类转化为“区分 1 个真实共现词与 $k$ 个随机噪声词”的二分类问题。
  - **GloVe** 直接令词向量内积拟合全局词-词共现计数的对数，从理论上解释了为什么静态词空间会自发涌现出著名的**平行四边形线性关系**（如 $v_{\text{机械臂}} - v_{\text{工业}} + v_{\text{医疗}} \approx v_{\text{手术机器人}}$，本质是共现条件概率比值的对数差转化为向量差）。
  - **FastText** 将单词进一步拆解为字符级子词（Subword n-gram，如把 `"grasping"` 拆成 `"<gr"`, `"gra"`, ..., `"ing>"` 求和），使模型面对拼写变体或罕见传感器型号（OOV 未登录词）依然能拼出合理表征。
  - **静态嵌入的失效边界**：一词固定死绑一行向量，彻底无法消解**一词多义（Polysemy）**——`"抓手"`（物理二指夹爪 vs 项目管理切入点）与 `"苹果"`（水果 vs 科技公司）被迫妥协在两个语义簇正中间的折中位置。
- **第二代 · 上下文动态表征（ELMo / BERT）**：整句输入深层双向网络，同一个词在不同语境下动态生成截然不同的隐藏向量。
- **第三代 · 句子/多模态对比嵌入（Sentence-BERT / SimCSE / CLIP）**：直接将整句指令或整幅相机画面压缩为单位超球面上的单个语义点，支撑现代向量检索（RAG）与视觉语言对齐（详见 [自监督视觉与检索学习](./感知与多模态专题/06-自监督视觉与检索学习.md)）。

### 4.2 对比表征学习（Contrastive Learning）与 InfoNCE 超球面流形

没有人工分类标签时，模型如何自发学出高质量表征？**对比学习**给出了极具物理美感的心智模型——**「单位超球面上的磁极排列（Alignment）与均匀斥力（Uniformity）」**：将所有编码向量做 $L_2$ 归一化投射到单位超球面 $\|z\|_2 = 1$ 上，把属于同一物理实体的**正样本对 $(z_i, z_i^+)$**（例如同一水杯的两种光照裁剪，或配对的相机画面与指令 `"拿起红杯"`）像异名磁极一样吸拢，同时把批次内其余 $K$ 个无关**负样本 $\{z_k^-\}_{k=1}^K$** 像同名磁极一样推开，防止所有表征坍缩成同一个常数点！

其标准数学载体是 **InfoNCE 损失函数**（本质是在 $1$ 个正样本与 $K$ 个负样本之间做温度缩放的多分类交叉熵）：

$$\mathcal{L}_{\text{InfoNCE}} = -\ln \frac{\exp\bigl(\operatorname{sim}(z_i, z_i^+) / \tau\bigr)}{\exp\bigl(\operatorname{sim}(z_i, z_i^+) / \tau\bigr) + \sum_{k=1}^{K} \exp\bigl(\operatorname{sim}(z_i, z_k^-) / \tau\bigr)}$$

其中余弦相似度 $\operatorname{sim}(u, v) = \frac{u^\top v}{\|u\|_2 \|v\|_2} \in [-1, 1]$，**温度超参数 $\tau > 0$** 控制超球面上的“聚光灯锐度”：

- 手算验证：设锚点 $z_i = [1, 0]^\top$，正样本 $z_i^+ = [0.8, 0.6]^\top$（余弦 $0.8$），两个负样本 $z_1^- = [0, 1]^\top$（余弦 $0$）、$z_2^- = [-0.6, -0.8]^\top$（余弦 $-0.6$）。取温度 $\tau = 0.2$，除以 $\tau$ 后的打分刚好是干净的整数 $[4.0, \; 0.0, \; -3.0]$！正样本概率高达 $\frac{e^4}{e^4 + e^0 + e^{-3}} \approx \frac{54.60}{55.65} \approx 0.9811$，损失仅 $-\ln(0.9811) \approx 0.0190$；若调大温度至 $\tau = 1.0$，打分平缓为 $[0.8, 0, -0.6]$，正样本概率降至 $0.5896$，模型被迫继续使劲推远负样本（注：$\tau$ 也不能无限趋近 $0$，否则梯度集中在极个别假负例上引发训练震荡）。

下面用一段简短的 NumPy 脚本同时核验 Spatial Softmax 连续关键点定位与 InfoNCE 温度缩放规律：

```python
import numpy as np

# 1. 验证具身视觉 Spatial Softmax：将 3x3 响应峰值位于右上角 (row=0, col=2) 的特征图转化为连续坐标
feat_map = np.array([[-2.0, 0.0, 10.0], [-2.0, -1.0, 0.0], [-2.0, -2.0, -2.0]])
probs = np.exp(feat_map - np.max(feat_map))
probs /= np.sum(probs)
grid_y, grid_x = np.meshgrid(np.linspace(-1.0, 1.0, 3), np.linspace(-1.0, 1.0, 3), indexing="ij")
exp_x, exp_y = np.sum(probs * grid_x), np.sum(probs * grid_y)
print(f"Spatial Softmax 提取关键点归一化坐标 (x, y) = ({exp_x:+.4f}, {exp_y:+.4f})")

# 2. 验证 InfoNCE 温度超参数 tau 对正样本概率与对比损失的调节作用
z_i = np.array([1.0, 0.0])
candidates = np.array([[0.8, 0.6], [0.0, 1.0], [-0.6, -0.8]])  # 第 0 行为正样本，其余为负样本
for tau in [0.1, 0.2, 1.0]:
    logits = (candidates @ z_i) / tau
    shifted = logits - np.max(logits)
    p = np.exp(shifted) / np.sum(np.exp(shifted))
    print(f"tau={tau:.1f} | 缩放打分={np.round(logits, 2)} | 正样本概率={p[0]:.4f} | InfoNCE={-np.log(p[0]):.4f}")
```

运行输出：

```text
Spatial Softmax 提取关键点归一化坐标 (x, y) = (+0.9999, -0.9999)
tau=0.1 | 缩放打分=[ 8.  0. -6.] | 正样本概率=0.9997 | InfoNCE=0.0003
tau=0.2 | 缩放打分=[ 4.  0. -3.] | 正样本概率=0.9811 | InfoNCE=0.0190
tau=1.0 | 缩放打分=[ 0.8  0.  -0.6] | 正样本概率=0.5896 | InfoNCE=0.5282
```

### 4.3 狭长锥退化、双塔检索（Bi-Encoder）与归纳偏置选型总表

把预训练语言模型（如 BERT）最后一层的词向量直接求算术平均（Mean Pooling）当作整句表征，为什么检索效果往往很差？几何分析揭示了著名的**各向异性「狭长锥退化（Anisotropy Cone）」现象**：高频词与低频词更新不均，导致未经对比校准的隐藏向量全部挤在高维空间一个极窄的圆锥角里——哪怕两句毫不相干的话（如 `"检查左前腿电机温度"` 与 `"今天食堂吃西红柿炒蛋"`），原始余弦相似度也可能高达 `0.75` 以上！

以 **Sentence-BERT** 与无监督 **SimCSE** 为代表的现代句子嵌入方法，正是利用自然语言推理对（蕴含为正、矛盾为负）或“同一句话连续两次穿过不同随机 Dropout 掩码即构成极佳正样本对”的精巧设计，用 InfoNCE 强行把挤在狭长锥里的向量重新撑开，铺满整颗单位超球面。在工程检索与多模态匹配（如机器人记忆库 RAG 或视觉目标检索）中，还需严格区分两种双输入架构：

- **双塔独立编码器（Bi-Encoder / Dual Encoder，如 CLIP、Sentence-BERT）**：查询与候选文档各自独立穿过编码器生成单个固定维度向量 $u, v$，线上仅算一次极快的点积 $u^\top v$。优势是**全部候选库可离线预计算建索引**，毫秒级完成百万条技能/文档召回；代价是两塔内部缺乏逐词细粒度交叉注意力。
- **单塔交叉编码器（Cross-Encoder / Reranker）**：把查询和候选拼成一条序列 `[CLS] Query [SEP] Doc` 共同送入深层网络交互打分。精度更高，但每换一条查询都要对所有候选重跑整张网络，因此仅用于对双塔召回的 `Top-50` 结果做最终精排。

站在本章终点回望，无论是全连接、卷积、循环还是即将登场的注意力，都在回答同一个架构哲学问题——**你的任务数据究竟满足什么物理对称性与预算约束？**

| 架构选型维度 | 2D-CNN (如 ResNet) | 1D-CNN / TCN | RNN / GRU / SSM | Transformer |
| :--- | :--- | :--- | :--- | :--- |
| **核心归纳偏置** | 二维网格局部性 + 平移等变 | 局部时间窗口平移共享 | 因果循环状态马尔可夫递推 | 无内置局部假设，全集合成对动态路由 |
| **训练并行度** | 高（全图矩阵/Winograd 并行） | 高（全时间轴卷积并行） | 低（时间维串行依赖 $h_{t-1}$） | 极高（整段序列一次矩阵乘并行） |
| **流式单步推理内存** | 仅当前帧特征图 | 固定滑动窗口缓存 | **$O(1)$ 恒定大小隐藏状态 $h_t$** | 随历史长度线性增长的 KV Cache |
| **小样本抗过拟合力** | **极强**（数百条遥操作即可训） | 强 | 强 | 弱（无强先验，需大数据或预训练） |
| **具身机器人典型分工** | 双臂模仿学习腕部/全局相机骨干 | 短窗关节力矩高频滤波与动作平滑 | 500 Hz 盲视越野在线状态自适应 | 跨模态视觉-语言-动作（VLA）大脑 |

---

## 5. 具身实战微核：本体历史 RNN 辨识隐藏地形（RMA 原理复现）

在四足与人形机器人盲视越野（如经典算法 **RMA: Rapid Motor Adaptation**）中，地面摩擦与接触刚度无法由传感器直接读出，只能靠过去几十毫秒的**关节本体历史序列 $(v_{t-H:t}, u_{t-H:t})$** 在线推断。

下面我们精心构造一个**单帧边缘分布 100% 相同、唯独时间递推极性相反**的物理辨识实验：工况 `0` 为顺滑惯性垫（$v_t = +0.75 v_{t-1} + 0.5 u_t$），工况 `1` 为齿轮间隙反弹碎石地（$v_t = -0.75 v_{t-1} + 0.5 u_t$），两者单步速度方差完全相等（$\frac{0.25}{1 - 0.75^2}$）。我们用纯 NumPy 同时训练**无记忆单帧 MLP** 与**带截断反向传播（TBPTT $K=6$）及梯度裁剪的循环网络 RNN**，并检验隐藏状态在单位超球面上的余弦聚类度：

```python
import numpy as np

np.random.seed(42)
T_LEN = 12


def sample_terrain_seq(n_ep: int, dyn_coef: float) -> np.ndarray:
    """生成 (n_ep, T_LEN, 2) 的 [关节速度 v_t, 电机指令 u_t] 序列，单步平稳边缘方差严格相同。"""
    seq = np.zeros((n_ep, T_LEN, 2))
    v = np.random.randn(n_ep) * np.sqrt(0.25 / (1.0 - dyn_coef ** 2))
    for t in range(T_LEN):
        u = np.random.randn(n_ep)
        v = dyn_coef * v + 0.5 * u + np.random.randn(n_ep) * 0.05
        seq[:, t, 0], seq[:, t, 1] = v, u
    return seq


X_all = np.concatenate([sample_terrain_seq(150, +0.75), sample_terrain_seq(150, -0.75)], axis=0)
Y_all = np.array([0] * 150 + [1] * 150)
perm = np.random.permutation(300)
X_tr, Y_tr = X_all[perm[:220]], Y_all[perm[:220]]
X_va, Y_va = X_all[perm[220:]], Y_all[perm[220:]]

# 1. 对照组：只看最后一帧 (v_T, u_T) 的无记忆单帧 MLP (2 -> 16 -> 1)
W1_s, b1_s = np.random.randn(2, 16) * 0.5, np.zeros((1, 16))
w2_s, b2_s = np.random.randn(16, 1) * 0.25, np.zeros((1, 1))
for _ in range(300):
    h_s = np.tanh(X_tr[:, -1, :] @ W1_s + b1_s)
    dl = (1.0 / (1.0 + np.exp(-(h_s @ w2_s + b2_s))) - Y_tr[:, None]) / len(Y_tr)
    gw2, gb2 = h_s.T @ dl, np.sum(dl, axis=0, keepdims=True)
    dz1 = (dl @ w2_s.T) * (1.0 - h_s ** 2)
    W1_s -= 0.1 * (X_tr[:, -1, :].T @ dz1)
    b1_s -= 0.1 * np.sum(dz1, axis=0, keepdims=True)
    w2_s -= 0.1 * gw2
    b2_s -= 0.1 * gb2
acc_single = np.mean(((np.tanh(X_va[:, -1, :] @ W1_s + b1_s) @ w2_s + b2_s)[:, 0] > 0) == Y_va)

# 2. 实验组：带 TBPTT (截断窗口 K=6) + 全局梯度范数裁剪的本体历史 RNN
d_x, d_h = 2, 24
W_xh = np.random.randn(d_x, d_h) * np.sqrt(1.0 / d_x)
W_hh = np.random.randn(d_h, d_h) * (0.8 / np.sqrt(d_h))
b_h = np.zeros((1, d_h))
W_hy, b_y = np.random.randn(d_h, 1) * np.sqrt(1.0 / d_h), np.zeros((1, 1))
params = [W_xh, W_hh, b_h, W_hy, b_y]
m_b = [np.zeros_like(p) for p in params]
v_b = [np.zeros_like(p) for p in params]

for ep in range(1, 201):
    hs = [np.zeros((len(X_tr), d_h))]
    for t in range(T_LEN):
        hs.append(np.tanh(X_tr[:, t, :] @ W_xh + hs[-1] @ W_hh + b_h))
    logits = hs[-1] @ W_hy + b_y
    probs = 1.0 / (1.0 + np.exp(-logits))
    bce = np.mean(np.maximum(logits, 0) - logits * Y_tr[:, None] + np.log1p(np.exp(-np.abs(logits))))

    dl = (probs - Y_tr[:, None]) / len(X_tr)
    gW_hy, gb_y = hs[-1].T @ dl, np.sum(dl, axis=0, keepdims=True)
    dh = dl @ W_hy.T
    gW_xh, gW_hh, gb_h = np.zeros_like(W_xh), np.zeros_like(W_hh), np.zeros_like(b_h)

    # TBPTT：仅向回展开最近 K=6 个时间步，模拟流式控制在线截断求导
    for t in range(T_LEN - 1, T_LEN - 7, -1):
        dz = dh * (1.0 - hs[t + 1] ** 2)
        gW_xh += X_tr[:, t, :].T @ dz
        gW_hh += hs[t].T @ dz
        gb_h += np.sum(dz, axis=0, keepdims=True)
        dh = dz @ W_hh.T

    grads = [gW_xh, gW_hh, gb_h, gW_hy, gb_y]
    gnorm = np.sqrt(sum(np.sum(g ** 2) for g in grads))
    clip = min(1.0, 1.0 / (gnorm + 1e-8))
    for i, (p, g) in enumerate(zip(params, grads)):
        gc = g * clip
        m_b[i] = 0.9 * m_b[i] + 0.1 * gc
        v_b[i] = 0.999 * v_b[i] + 0.001 * (gc ** 2)
        p -= 0.01 * (m_b[i] / (1 - 0.9 ** ep)) / (np.sqrt(v_b[i] / (1 - 0.999 ** ep)) + 1e-8)

    if ep in (1, 80, 200):
        hv = np.zeros((len(X_va), d_h))
        for t in range(T_LEN):
            hv = np.tanh(X_va[:, t, :] @ W_xh + hv @ W_hh + b_h)
        acc = np.mean(((hv @ W_hy + b_y)[:, 0] > 0) == Y_va)
        print(f"RNN Epoch {ep:03d} | Train BCE={bce:.4f} | Val 隐藏地形辨识率={acc * 100:.1f}%")

print(f"对照：无记忆单帧 MLP 辨识率 = {acc_single * 100:.1f}% (等同抛硬币盲猜！)")
zv = hv / (np.linalg.norm(hv, axis=1, keepdims=True) + 1e-8)
print(f"超球面隐向量余弦相似度 | 同类地形内: {np.mean(zv[Y_va == 0] @ zv[Y_va == 0].T):+.3f} | 异类地形间: {np.mean(zv[Y_va == 0] @ zv[Y_va == 1].T):+.3f}")
```

运行输出：

```text
RNN Epoch 001 | Train BCE=0.7168 | Val 隐藏地形辨识率=41.2%
RNN Epoch 080 | Train BCE=0.0014 | Val 隐藏地形辨识率=100.0%
RNN Epoch 200 | Train BCE=0.0004 | Val 隐藏地形辨识率=100.0%
对照：无记忆单帧 MLP 辨识率 = 46.2% (等同抛硬币盲猜！)
超球面隐向量余弦相似度 | 同类地形内: +0.725 | 异类地形间: -0.668
```

实验结论铁证如山：由于两种地形的单帧观测分布完全重合，无记忆 MLP 准确率卡在 `46.2%`；而循环网络仅凭最近 6 步截断梯度，便实现了 **`100.0%` 零误差盲视地形辨识**，且隐藏状态 $h_T$ 自动在单位超球面上分化为同向聚拢（`+0.725`）、异类背离（`-0.668`）的两极流形！

---

## 6. 具身连接点：从本章通往机器人技术栈

- **ResNet 空间等变主干 → 灵巧操作视觉策略**：在 [模仿学习：ACT 与 Diffusion Policy](../embodied-core/14-Visuomotor-Imitation-ACT-and-Diffusion.md) 中，无论是双臂穿针引线的 ACT 还是 2D/3D Diffusion Policy，标准配置都是用去掉全局池化层的 **ResNet-18**（或替换为 GroupNorm 以兼容小 Batch）提取保留空间网格坐标的等变视觉特征图。
- **1D-CNN / GRU 本体历史编码 → Sim2Real 在线电机快速自适应（RMA）**：在 [强化学习运动控制：PPO 与 AMP](../embodied-core/12-RL-Locomotion-PPO-RMA-and-AMP.md) 与 [遥操作与 Sim2Real 真机部署](../embodied-core/13-Whole-Body-Teleop-and-Sim2Real-Safety.md) 中，真机正是用本章第 5 节同款的 GRU 或一维时序卷积将过去 $50$ 步关节速度与力矩差压缩为环境隐向量 $z_t$，对齐仿真特权物理参数。
- **InfoNCE 对比流形 → 跨模态视觉语言预训练（CLIP / R3M / VIP）**：将图像与自然语言指令投射进同一单位超球面做 InfoNCE 对比对齐，构成了下一章 [09 · Transformer 与 LLM 演进](./09-Transformer与LLM演进.md) 通往多模态具身大模型的感知底座。

---

## 7. 常见误区

- **误以为“CNN 的每个卷积核只是二维矩阵 $(K_h, K_w)$，与输入通道数无关”**：每个输出通道对应的卷积核必须完整覆盖全部 $C_{\text{in}}$ 个输入通道，参数形状为 $(C_{\text{out}}, C_{\text{in}}, K_h, K_w)$。
- **混淆平移等变性与平移不变性，或误以为整条 CNN 严格平移不变**：标准步长 $1$ 卷积近似平移等变，但零填充边界效应与步长 $\ge 2$ 的下采样网格混叠都会打破严格平移对称性；若机械臂策略在末端直接做全局平均池化，会抹掉关键的二维抓取坐标信息（工业界常额外拼接 Spatial Softmax 提取期望关键点坐标）。
- **认为更深的普通卷积网训练误差变大是因为“过拟合”**：ResNet 论文证实这是优化病态引发的深层退化（训练误差本身变高），残差连接 $x + \mathcal{F}(x)$ 通过单位阵 $I$ 保障反向梯度畅通化解了该难题。
- **在部分可观测机器人控制中只喂当前单帧关节角**：无历史记忆的静态网络无法从单帧数据解耦速度导数、延迟摩擦与未知负载，必须输入滑动历史窗口或引入循环隐藏状态。

---

## 小结

- 归纳偏置决定了模型如何高效利用有限数据：CNN 注入空间局部连接与权重共享，将全连接千万级视觉参数压缩数万倍；RNN 注入时间递推状态与跨步参数共享，赋予部分可观测系统动态工作记忆。
- 卷积输出尺寸与多层有效感受野由核大小、步长、填充与空洞率精确决定；ResNet 的残差映射 $h + \mathcal{F}(h)$ 与 LSTM 的加法门控细胞 $f_t \odot c_{t-1} + i_t \odot \tilde{c}_t$ 异曲同工，分别在空间深度维和时间展开维架起了防止梯度消失的恒等高速路。
- 表征学习从正交孤立的 One-Hot 走向静态词嵌入、上下文动态编码与 InfoNCE 对比学习，在单位超球面上通过温度缩放兼顾同类对齐与异类均匀排斥。

---

## 练习与参考答案

1. **输入一张 $64 \times 64 \times 3$ 的 RGB 腕部相机图，经过一层含 $16$ 个 $3 \times 3$ 卷积核、步长 $s = 2$、零填充 $p = 1$、空洞率 $d = 1$（含偏置）的卷积层，输出特征图形状和该层可训练参数量分别是多少？**
   - **参考答案**：由公式 $H_{\text{out}} = \lfloor (64 + 2\times 1 - 1\times(3 - 1) - 1) / 2 \rfloor + 1 = \lfloor 63 / 2 \rfloor + 1 = 32$，输出形状为 $32 \times 32 \times 16$（通道优先记作 `(16, 32, 32)`）。每个卷积核含 $3 \times 3 \times 3 = 27$ 个权重加 $1$ 个偏置，共 $(27 + 1) \times 16 = 448$ 个可训练参数。
2. **连续堆叠三层步长 $s = 1$、无空洞（$d = 1$）的 $3 \times 3$ 卷积层，第 3 层单个神经元在原图上的感受野是多大？与直接使用单层同等感受野的大卷积核相比有什么优势？**
   - **参考答案**：递推得 $R_1 = 3$，$R_2 = 5$，$R_3 = 7$，即拥有 $7 \times 7$ 的原图感受野。相比单层 $7 \times 7$ 卷积（单通道需 $49$ 个权重且仅 $1$ 次非线性），三层 $3 \times 3$ 串联单通道仅需 $3 \times 9 = 27$ 个权重参数，同时穿插了 $3$ 次非线性激活折叠，表达力更强且不易过拟合。
3. **训练长序列 RNN 时，为什么梯度既可能消失也可能爆炸？全局梯度范数裁剪（Gradient Clipping）和门控机制（LSTM/GRU）各自解决的是哪一半问题？**
   - **参考答案**：BPTT 的时间雅可比包含同一权重矩阵 $W_{hh}$ 的 $(T - k)$ 次连乘，最大奇异值大于 $1$ 时指数爆炸、小于 $1$ 时指数消失。梯度范数裁剪通过限制单步梯度总模长上限直接遏制**梯度爆炸**引起发散，但无法凭空放大已归零的远距梯度；而 LSTM/GRU 依靠加法门控细胞状态（当遗忘门接近 $1$ 时局部导数接近恒等）专门缓解**梯度消失与长程遗忘**。
4. **在 InfoNCE 对比损失中，如果忘记对编码器输出向量做 $L_2$ 单位球归一化，或者把负样本全部删掉只保留“拉近正样本对距离”，表征流形会发生什么崩溃？**
   - **参考答案**：若不做单位归一化，网络可以通过盲目放大向量模长来投机压低带温度的交叉熵而不学习真实语义方向；若删掉所有负样本排斥项，编码器最快使损失归零的捷径就是将宇宙万物统统映射成同一个常数向量 $z \equiv c$（即**表征坍缩 Representation Collapse**），丧失一切区分信息。

---

## 参考与来源

- [LeCun et al. (1998) — Gradient-Based Learning Applied to Document Recognition (LeNet)](http://yann.lecun.com/exdb/publis/pdf/lecun-01a.pdf)
- [He et al. (2016) — Deep Residual Learning for Image Recognition (ResNet)](https://arxiv.org/abs/1512.03385)
- [Hochreiter & Schmidhuber (1997) — Long Short-Term Memory (LSTM)](https://www.bioinf.jku.at/publications/older/2604.pdf)
- [van den Oord, Li & Vinyals (2018) — Representation Learning with Contrastive Predictive Coding (InfoNCE)](https://arxiv.org/abs/1807.03748)
- [Radford et al. (2021) — Learning Transferable Visual Models From Natural Language Supervision (CLIP)](https://arxiv.org/abs/2103.00020)
- [Kumar et al. (2021) — RMA: Rapid Motor Adaptation for Legged Robots](https://arxiv.org/abs/2107.04034)
