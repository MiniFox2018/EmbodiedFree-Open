# 03 · Attention 机制：从缩放点积到具身跨模态注意力

> **学习目标**：从零掌握自注意力机制（Self-Attention）中 Query、Key、Value 的线性投影分工，严格推导缩放点积注意力公式并证明 $\sqrt{d_k}$ 抑制方差爆炸与 Softmax 梯度消失的数学机理，掌握因果掩码（Causal Mask）在归一化前填 $-\infty$ 防泄漏的铁律、多头注意力 `(B, T, H, d_k)` 张量切分重排细节，以及 GQA、MLA 与 FlashAttention 突破 $O(T^2)$ 瓶颈的思路；在此基础上理解具身 VLA 模型如何利用跨模态分块混合掩码完成视觉目标定位与动作块条件生成。

> **前置建议**：建议先完成 [02 · 文本、Tokenizer 与 Embedding](./02-文本-Tokenizer与Embedding.md)，并熟悉矩阵乘法、转置广播与基础方差性质，可参考 [15 · NumPy、pandas、可视化与统计](../python-core/15-Data-Science.md) 与 [04 · 张量形状、广播与批量计算](../ai-foundations/数学与数值计算专题/04-张量形状广播与批量计算.md)。

---

## 1. 为什么静态词向量不够用？上下文检索与 Q / K / V 图书馆隐喻

### 1.1 指代消解与一词多义：静态查表的天花板

在上一章结束时，我们把输入序列里的每个 Token 变成了叠加了位置刻度的连续向量 $X \in \mathbb{R}^{T \times d_{\text{model}}}$。然而请思考下面这句给家庭服务机器人的指令：

```text
"把 红色 积木 放到 蓝色 盒子 旁，再 轻轻 抓起 它"
```

在刚查完 Embedding 表的那一刻，句尾代词 `"它"` 对应的向量是死板固定的——它自己根本不知道在当前这句话里，`"它"` 究竟指代前面刚被移动过的 `"积木"`，还是旁边的 `"盒子"`！同理，英语单词 `"bank"` 在 `"river bank"`（河岸）与 `"central bank"`（银行）中查表得到的初始向量一模一样。

早期循环神经网络（RNN）试图按顺序把前文压缩进单一隐藏状态往后传，就像玩“单线传话筒游戏”，句子一长，开头的细节就被逐步冲淡遗忘。2017 年横空出世的 **Self-Attention（自注意力机制）** 彻底抛弃了单线传话筒：**让序列中的每一个位置都能直接向所有可见位置发起“全员广播检索”，按相关度权重把最有用的上下文信息瞬间拉取到自己身上！**

### 1.2 跨学科心智模型：研究型图书馆的 Query / Key / Value 三角色

自注意力是怎么精准算清“谁该重点关注谁、又该提取什么信息”的？给定输入矩阵 $X \in \mathbb{R}^{T \times d_{\text{model}}}$（共 $T$ 个词，每词 $d_{\text{model}}$ 维），模型首先用三个独立的可训练权重矩阵 $W_Q, W_K \in \mathbb{R}^{d_{\text{model}} \times d_k}$ 和 $W_V \in \mathbb{R}^{d_{\text{model}} \times d_v}$，为每个词同步生成三张身份卡：

$$Q = X W_Q \in \mathbb{R}^{T \times d_k}, \qquad K = X W_K \in \mathbb{R}^{T \times d_k}, \qquad V = X W_V \in \mathbb{R}^{T \times d_v}$$

请在大脑里建立**「研究型图书馆调阅资料」**的直观隐喻：

- **Query（查询向量 $q_i$）——你手里攥着的检索便签**：代表当前第 $i$ 个位置**正在寻找什么特征**。例如句尾代词 `"它"` 发出的 Query 写着：*“寻找前文刚作为动作受事宾语的可抓取刚体！”*
- **Key（键向量 $k_j$）——每本书书脊上贴着的分类索引签**：代表第 $j$ 个位置**对外展示什么可被匹配的属性**。例如 `"积木"` 的 Key 标着：*“名词、受事宾语、可抓取刚体”*，与 `"它"` 的 Query 一拍即合（内积分数极高）！
- **Value（值向量 $v_j$）——翻开书页后真正抄走的实质干货**：一旦 $q_i$ 与 $k_j$ 匹配算出高权重，第 $j$ 个词真正贡献出来参与加权汇总的语义载荷（例如 `"积木"` 的红色属性与三维空间坐标）。

### 1.3 深度追问：为什么非要拆三个投影矩阵，不能直接算 $X X^\top$？

初学者最常问的一个深刻问题是：*既然都是同一个序列 $X$ 内部互相看，为什么不省掉三个矩阵，直接算原始向量两两点积 $\operatorname{softmax}(X X^\top) X$？*

哪怕从最朴素的几何反例看，直接算 $X X^\top$ 也会立刻撞上三堵死墙：

1. **“自恋陷阱”（自身模长霸榜）**：同一个向量跟自己的点积 $x_i \cdot x_i = \|x_i\|^2$ 往往远大于跟其他词的点积，导致每个词绝大部分注意力永远死盯着自己看，根本学不会跨词搬运信息。
2. **被迫对称的荒谬约束**：矩阵 $X X^\top$ 天生是对称矩阵（第 $i$ 行第 $j$ 列恒等于第 $j$ 行第 $i$ 列），这意味着“代词 `"它"` 关注 `"积木"` 的强度”被迫等于“名词 `"积木"` 关注 `"它"` 的强度”！但在真实语言与机器人动作里，依赖关系几乎都是**单向不对称**的——动作词需要强烈关注目标物体坐标，目标物体本身却未必反过来依赖动作词。拆出独立的 $W_Q \neq W_K$ 后，$Q K^\top = X W_Q W_K^\top X^\top$ 彻底打破了对称枷锁！
3. **“怎么找”与“传什么”解耦**：书脊上的检索编号（Key）只需要简明扼要方便对齐，而书里的正文干货（Value）需要承载丰富的下游特征——引入独立的 $W_V$ 让匹配准则与信息传递各司其职。

### 1.4 概念辨析：自注意力（Self-Attention）vs 交叉注意力（Cross-Attention）

在阅读大模型与机器人论文时，请顺手分清一对孪生概念——它们的数学公式一模一样，唯一区别在于 **$Q$ 与 $K, V$ 是否来自同一条序列**：

```text
自注意力 (Self-Attention, 如 GPT / OpenVLA 统一序列):
  同一条序列 X (长 T) ──┬──► Q (T, d_k)  ┐
                        ├──► K (T, d_k)  ├──► 注意力权重为方阵 (T, T)
                        └──► V (T, d_v)  ┘

交叉注意力 (Cross-Attention, 如 ACT 动作分块策略 / 扩散条件注入):
  动作查询流 X_act (长 T_a) ──► Q (T_a, d_k)   ┐
                                               ├──► 注意力权重为长方形矩阵 (T_a, T_obs)!
  视觉传感器流 X_obs (长 T_o) ─┬─► K (T_o, d_k) ┘    (动作主动去跨流检索相机特征)
                               └─► V (T_o, d_v)
```

当你看到“单主干拼接所有模态”的模型时，内部跑的是带掩码的**自注意力**；当你看到“编码器处理图像、独立解码器生成动作轨迹”的架构时，连接两者的桥梁就是长方形的**交叉注意力**。

---

## 2. 从零推导缩放点积注意力：为什么必须除以 $\sqrt{d_k}$？

### 2.1 六步矩阵运算与手算推演

将图书馆检索写成严密的矩阵方程，就是大名鼎鼎的**缩放点积注意力（Scaled Dot-Product Attention）**：

$$\operatorname{Attention}(Q, K, V) = \operatorname{softmax}\!\left(\frac{Q K^\top}{\sqrt{d_k}}\right) V$$

沿着张量形状一步步拆解这行公式（以单头无批次 $T$ 个词为例）：

```text
  Q: (T, d_k)  ──┐
                 ├──► 1. 矩阵乘 Q @ K^T ──► 原始相关度打分 (T, T)
  K^T: (d_k, T) ─┘                              │
                                                ▼  2. 除以缩放因子 sqrt(d_k)
                                            缩放后分数 S: (T, T)
                                                │
                                                ▼  3. (可选) 叠加掩码矩阵 M: 屏蔽位填 -inf
                                                │
                                                ▼  4. 按最后一维(行内各 Key)做 Softmax 归一化
  V: (T, d_v)  ───────────────────────────► 5. 权重 A: (T, T) @ V: (T, d_v)
                                                │
                                                ▼
                                            6. 上下文融合输出 Context: (T, d_v)
```

请留意第 4 步 Softmax 的方向：在形状为 `(T, T)` 的打分矩阵里，**行号 $i$ 代表发起提问的 Query 位置，列号 $j$ 代表被检索的 Key 位置**；Softmax 永远沿着**每一行的所有列（`axis=-1`）**做归一化，保证每个提问词分配出去的注意力总权重 $\sum_{j=1}^T \alpha_{ij} = 1$。

我们先用 $T=3, d_k=2$ 做一次零盲区纸笔验算：设第 3 个词的查询向量为 $q_3 = [1, 1]$，三个位置的键向量依次为 $k_1 = [1, 0]$、$k_2 = [0, 1]$、$k_3 = [1, 1]$。

- 点积打分：$q_3 \cdot k_1 = 1$，$q_3 \cdot k_2 = 1$，$q_3 \cdot k_3 = 2$；
- 除以 $\sqrt{2} \approx 1.4142$ 后得缩放分数：$[0.7071,\; 0.7071,\; 1.4142]$；
- 取指数 $e^{0.7071} \approx 2.0281$，$e^{1.4142} \approx 4.1133$，总和为 $8.1695$，相除即得权重分布 **`[0.2483, 0.2483, 0.5035]`**；
- 若三本书里的内容分别为 $v_1 = [10, 0]$、$v_2 = [0, 20]$、$v_3 = [30, 30]$，按上述权重加权求和：$0.2483 \times [10, 0] + 0.2483 \times [0, 20] + 0.5035 \times [30, 30] \approx [17.59, 20.07]$！

### 2.2 零盲区数学救赎：不除以 $\sqrt{d_k}$ 为什么会引发梯度消失？

刚才 $d_k = 2$ 时，除不除以 $\sqrt{2}$ 看似差别不大。但真实大模型里单头维度 $d_k$ 通常高达 `64`、`128` 甚至 `256`（如 Gemma-2 与现代 VLA 视觉语言主干）——此时**漏掉分母上的 $\sqrt{d_k}$ 会直接导致神经网络训练瘫痪！** 我们用三行基础概率论严格证明原因：

假设初始化与层归一化后，查询向量 $q \in \mathbb{R}^{d_k}$ 与键向量 $k \in \mathbb{R}^{d_k}$ 的各个分量相互独立，且均满足零均值、单位方差：$\mathbb{E}[q_m] = \mathbb{E}[k_m] = 0$，$\operatorname{Var}(q_m) = \operatorname{Var}(k_m) = 1$。

1. 单个分量乘积的期望为 $\mathbb{E}[q_m k_m] = \mathbb{E}[q_m]\mathbb{E}[k_m] = 0$；方差为 $\operatorname{Var}(q_m k_m) = \mathbb{E}[q_m^2]\mathbb{E}[k_m^2] - 0 = 1 \times 1 = 1$。
2. 点积 $q \cdot k = \sum_{m=1}^{d_k} q_m k_m$ 是 **$d_k$ 个独立同分布随机变量之和**！根据独立变量方差可加性：

$$\mathbb{E}[q \cdot k] = 0, \qquad \operatorname{Var}(q \cdot k) = \sum_{m=1}^{d_k} 1 = d_k \implies \text{标准差 } \sigma(q \cdot k) = \sqrt{d_k}$$

看看当 $d_k = 256$ 时发生了什么恐怖的事：点积的标准差暴涨到 $\sqrt{256} = 16$！这意味着一行打分里轻而易举就会冒出 $+35$ 和 $-30$ 这样悬殊的数值。一旦把它们送进指数函数 $\operatorname{softmax}(z)$，最大那一项瞬间吞掉 **$99.9\%$ 以上的概率**（退化成尖锐的 One-Hot 硬选择），其余位置概率几乎全成 $0$！

更致命的是反向传播：Softmax 函数输出 $p$ 对输入打分 $z$ 的雅可比导数矩阵为 $J = \operatorname{diag}(p) - p p^\top$（对角元为 $p_i(1 - p_i)$，非对角元为 $-p_i p_j$）。一旦某一项 $p_{\max} \to 1$、其余 $p_j \to 0$，无论是 $1 \times (1 - 1)$ 还是 $0 \times (1 - 0)$，**整张雅可比导数矩阵全部坍缩趋近于 `0`（Softmax 饱和区梯度消失）**，上游传回来的误差信号在此断流，$W_Q$ 和 $W_K$ 再也学不动分毫！

而只要轻轻除以 $\sqrt{d_k}$，根据方差缩放性质 $\operatorname{Var}(c X) = c^2 \operatorname{Var}(X)$：

$$\operatorname{Var}\!\left(\frac{q \cdot k}{\sqrt{d_k}}\right) = \frac{1}{(\sqrt{d_k})^2} \cdot d_k = 1$$

无论隐藏维度 $d_k$ 是 `16` 还是 `1024`，缩放后打分的标准差永远稳如磐石地锚定在 **`1.0`**！

### 2.3 NumPy 亲手实测：小维度手算核对与 21 倍梯度救赎铁证

下面我们用一段本机可运行的 NumPy 脚本，同时核对上面的二维手算数字，并实测 $d_k = 256$ 时缩放前后**分数标准差、最大权重极化度与雅可比梯度范数**的震撼对比：

```python
import math
import numpy as np


def softmax(z: np.ndarray, axis: int = -1) -> np.ndarray:
    shifted = z - np.max(z, axis=axis, keepdims=True)
    exp_z = np.exp(shifted)
    return exp_z / np.sum(exp_z, axis=axis, keepdims=True)


# 1. 核对 2.1 节小维度手算例子 (T=3, d_k=2)
Q_small = np.array([[1.0, 0.0], [0.0, 1.0], [1.0, 1.0]])
K_small = np.array([[1.0, 0.0], [0.0, 1.0], [1.0, 1.0]])
V_small = np.array([[10.0, 0.0], [0.0, 20.0], [30.0, 30.0]])

weights_small = softmax((Q_small @ K_small.T) / math.sqrt(2.0))
out_small = weights_small @ V_small
print("手算核对 | 第3词注意力权重:", np.round(weights_small[2], 4).tolist())
print("手算核对 | 第3词上下文输出:", np.round(out_small[2], 2).tolist())

# 2. 高维实测 (d_k=256): 未缩放 vs 除以 sqrt(d_k) 的梯度存亡对比
rng = np.random.default_rng(2026)
T_seq, d_k = 16, 256
Q_hd = rng.normal(0.0, 1.0, size=(T_seq, d_k))
K_hd = rng.normal(0.0, 1.0, size=(T_seq, d_k))

raw_scores = Q_hd @ K_hd.T
scaled_scores = raw_scores / math.sqrt(d_k)


def inspect_saturation(scores: np.ndarray) -> tuple[float, float, float]:
    probs = softmax(scores, axis=-1)
    # 计算每行 Softmax 雅可比矩阵 J = diag(p) - p @ p^T 的 Frobenius 范数均值
    jac_norms = [np.linalg.norm(np.diag(p) - np.outer(p, p)) for p in probs]
    return float(scores.std()), float(probs.max(axis=-1).mean()), float(np.mean(jac_norms))


r_std, r_maxp, r_grad = inspect_saturation(raw_scores)
s_std, s_maxp, s_grad = inspect_saturation(scaled_scores)
print(f"未缩放 (d_k=256): 分数标准差={r_std:5.2f} | 平均最大权重={r_maxp:.4f} | 雅可比梯度范数={r_grad:.4f}")
print(f"已缩放 (/sqrt)  : 分数标准差={s_std:5.2f} | 平均最大权重={s_maxp:.4f} | 雅可比梯度范数={s_grad:.4f}")
```

运行输出：

```text
手算核对 | 第3词注意力权重: [0.2483, 0.2483, 0.5035]
手算核对 | 第3词上下文输出: [17.59, 20.07]
未缩放 (d_k=256): 分数标准差=16.51 | 平均最大权重=0.9922 | 雅可比梯度范数=0.0140
已缩放 (/sqrt)  : 分数标准差= 1.03 | 平均最大权重=0.2645 | 雅可比梯度范数=0.2993
```

数字不会撒谎：未除以 $\sqrt{256}$ 时，平均最大权重高达 **`0.9922`**（几乎完全锁死在单一点上），反向传播雅可比梯度范数萎缩到 `0.0140`；加上缩放因子后，梯度通畅度瞬间恢复 **21 倍**（`0.2993`）！

---

## 3. 因果掩码（Causal Mask）：给时间轴装上防作弊单向玻璃

回想第 01 章 Teacher Forcing 并行训练留下的关键悬念：训练时整句话 $T$ 个词一口气算出了完整的 `(T, T)` 打分矩阵，如果第 $i$ 行的词通过列 $j > i$ 读到了右侧未来答案，模型在训练时损失轻松降为 `0`，一到真实推理却寸步难行！

为了锁住时间因果律，我们在 Softmax **之前**对缩放分数叠加一张严格上三角为 $-\infty$ 的**因果掩码（Causal Mask）**：

$$\tilde{S}_{ij} = \begin{cases} \dfrac{q_i \cdot k_j}{\sqrt{d_k}}, & \text{若 } j \le i \text{（过去与当前位置：正常放行）} \\[6pt] -\infty, & \text{若 } j > i \text{（未来位置：彻底屏蔽）} \end{cases}$$

```text
缩放打分 + 因果掩码 (T=4):                  经行内 Softmax 归一化后的注意力权重:
     k_0    k_1    k_2    k_3                    v_0    v_1    v_2    v_3
q_0 [ s00   -inf   -inf   -inf ]            q_0 [ 1.00   0.00   0.00   0.00 ]  <- 只看第 0 词
q_1 [ s10    s11   -inf   -inf ]   ──────►  q_1 [ 0.62   0.38   0.00   0.00 ]  <- 只看 0..1 词
q_2 [ s20    s21    s22   -inf ]            q_2 [ 0.25   0.30   0.45   0.00 ]  <- 只看 0..2 词
q_3 [ s30    s31    s32    s33 ]            q_3 [ 0.15   0.20   0.25   0.40 ]  <- 可看 0..3 词
```

**初学者最高频踩坑反例：为什么未来位置必须填 `-np.inf`（或极小负数 `-1e9`），绝对不能填 `0`？**

因为指数函数在零点的值是 **$e^0 = 1 \neq 0$**！如果你把右上角填成 `0`，经过 Softmax 分子求指数后，所有未来词都会堂而皇之地分走 $\frac{1}{\sum e^{s}}$ 的非零概率权重，未来信息照样严重泄漏！只有填 $-\infty$（利用 $\lim_{z \to -\infty} e^z = 0$），才能让未来列权重严格归零，且左侧合法历史列的权重之和依然天然等于 `1.0`。

> **工程细节提示**：在实际编码中，如果某一整行不慎被全部掩成了 `-np.inf`（例如全填充 Padding 行），`0.0 / 0.0` 会产出 `NaN` 污染整张梯度图，因此构造自定义掩码时务必确保每个有效 Query 至少能看到一个合法 Key（如自身对角线位置）。

---

## 4. 多头注意力（Multi-Head Attention）：多专家并行会诊与张量重排解剖

### 4.1 为什么单个注意力头不够用？

再回到指令 `"把 红色 积木 放到 蓝色 盒子 旁，再 抓起 它"`。在同一时刻，模型其实需要同时建立多条不同维度的关联：

- **语法指代视角**：连接 `"它"` $\rightarrow$ `"积木"`；
- **视觉属性视角**：连接 `"红色"` $\rightarrow$ `"积木"`、`"蓝色"` $\rightarrow$ `"盒子"`；
- **空间几何视角**：连接 `"放到"` $\rightarrow$ `"旁"`。

如果整层只有唯一一组注意力权重 $\alpha \in \mathbb{R}^{T \times T}$，一个位置上的概率加起来只能是 $1$，多个目标一平均就会变成面目模糊的大杂烩。**多头注意力（Multi-Head Attention, MHA）** 的解法是：不增加总维度，而是把 $d_{\text{model}}$ 维均匀切分成 $H$ 个独立的子空间（每个头维度 $d_{\text{head}} = d_{\text{model}} / H$），让 $H$ 位专家各自算出独立的注意力分布，拼回原宽度后再经输出矩阵 $W_O \in \mathbb{R}^{d_{\text{model}} \times d_{\text{model}}}$ 跨头融合：

$$\operatorname{MHA}(X) = \operatorname{Concat}\bigl(\text{head}_1, \text{head}_2, \dots, \text{head}_H\bigr) W_O, \qquad \text{head}_h = \operatorname{Attention}\bigl(X W_Q^{(h)}, X W_K^{(h)}, X W_V^{(h)}\bigr)$$

### 4.2 告别维度噩梦：`(B, T, H, d_head)` 切分与 `transpose` 轴交换全景图

阅读 PyTorch 或开源大模型源码时，最容易让新手头晕的就是多头切分里的 `reshape` 与 `transpose`。为什么明明想要 `(B, H, T, d_head)`，代码却非要先 `.reshape(B, T, H, d_head)` 再 `.transpose(0, 2, 1, 3)`？看清下面的张量轴流转图，你一辈子都不会再写错：

```text
输入张量 X: (B, T, d_model)     [例: B=2 批, T=5 个时刻, d_model=12 维 = 3 个头 × 每头 4 维]
   │
   ▼  右乘大投影矩阵 W_Q: (12, 12) —— 一次大矩阵乘算完所有 3 个头的 Q，比写 for 循环快得多!
合并投影 Q_all: (B, T, 12)
   │
   ▼  第1步拆末维: .reshape(B, T, H=3, d_head=4)
      此时内存顺序仍是“先按时间词排，每个词内部切成 3 个头”
   │
   ▼  第2步换轴: .transpose(0, 2, 1, 3)  ──► 变成 (B, H=3, T=5, d_head=4) !
      【铁律警告】: 绝不能跳过 transpose 直接写 .reshape(B, H, T, d_head)!
                    直接 reshape 会把不同时刻词的特征乱序塞进同一个头，彻底搅碎时间结构!
   │
   ▼  第3步批量缩放点积 + 因果掩码:
      (B, H, T, d_head) @ (B, H, d_head, T) ──► 分数与权重 (B, H, T, T)
      (B, H, T, T)      @ (B, H, T, d_head) ──► 各头独立上下文 (B, H, T, d_head)
   │
   ▼  第4步逆向归位: .transpose(0, 2, 1, 3) 回 (B, T, H, d_head) ──► .reshape(B, T, d_model)
   │
   ▼  第5步跨头融合: @ W_O (12, 12) ──► 最终输出 (B, T, d_model)
```

下面用纯 NumPy 完整实现上述工业级多头因果自注意力，并做两项硬核验证：① 对比填 `0` 与填 `-np.inf` 的泄漏反例；② 剧烈篡改最后一个词 `+999.0`，验证前 4 个时刻输出保持 **`0.0` 绝对零偏差**（严格因果隔离！）：

```python
import math
import numpy as np


def softmax(z: np.ndarray, axis: int = -1) -> np.ndarray:
    shifted = z - np.max(z, axis=axis, keepdims=True)
    exp_z = np.exp(shifted)
    return exp_z / np.sum(exp_z, axis=axis, keepdims=True)


# 1. 因果掩码反例验证：当前位于索引 1，索引 2、3 为未来位置
wrong_probs = softmax(np.array([1.2, 0.5, 0.0, 0.0]))
right_probs = softmax(np.array([1.2, 0.5, -np.inf, -np.inf]))
print("错误掩码(未来填 0 )权重:", np.round(wrong_probs, 4).tolist(), "-> 未来信息严重泄漏!")
print("正确掩码(未来填-inf)权重:", np.round(right_probs, 4).tolist(), "-> 未来权重严格清零!")


# 2. 标准多头因果自注意力 (Multi-Head Causal Self-Attention)
def multi_head_causal_attention(
    X: np.ndarray, W_q: np.ndarray, W_k: np.ndarray, W_v: np.ndarray, W_o: np.ndarray, num_heads: int
) -> np.ndarray:
    B, T, d_model = X.shape
    assert d_model % num_heads == 0
    d_head = d_model // num_heads

    # 切分重排: (B, T, d_model) -> (B, T, H, d_head) -> (B, H, T, d_head)
    Q = (X @ W_q).reshape(B, T, num_heads, d_head).transpose(0, 2, 1, 3)
    K = (X @ W_k).reshape(B, T, num_heads, d_head).transpose(0, 2, 1, 3)
    V = (X @ W_v).reshape(B, T, num_heads, d_head).transpose(0, 2, 1, 3)

    # 缩放点积 + 严格上三角 (k=1) 置 -np.inf
    scores = (Q @ K.swapaxes(-2, -1)) / math.sqrt(d_head)       # (B, H, T, T)
    future_mask = np.triu(np.ones((T, T), dtype=bool), k=1)     # j > i 处为 True
    scores = np.where(future_mask[None, None, :, :], -np.inf, scores)
    attn_weights = softmax(scores, axis=-1)                     # (B, H, T, T)

    # 加权聚合 Value 并逆向拼回 (B, T, d_model)
    context = (attn_weights @ V).transpose(0, 2, 1, 3).reshape(B, T, d_model)
    return context @ W_o


rng_mha = np.random.default_rng(42)
B, T, d_model, H = 2, 5, 12, 3
X1 = rng_mha.normal(size=(B, T, d_model))
Wq, Wk, Wv, Wo = [rng_mha.normal(scale=0.3, size=(d_model, d_model)) for _ in range(4)]

Y1 = multi_head_causal_attention(X1, Wq, Wk, Wv, Wo, num_heads=H)
X2 = X1.copy()
X2[:, -1, :] += 999.0  # 剧烈篡改最末尾未来时刻的输入特征!
Y2 = multi_head_causal_attention(X2, Wq, Wk, Wv, Wo, num_heads=H)

print(f"MHA 输出张量形状: {Y1.shape}")
print(f"篡改末尾词后前 4 个位置最大绝对偏差: {np.max(np.abs(Y1[:, :-1, :] - Y2[:, :-1, :])):.1e} (严格因果隔离)")
```

运行输出：

```text
错误掩码(未来填 0 )权重: [0.4764, 0.2366, 0.1435, 0.1435] -> 未来信息严重泄漏!
正确掩码(未来填-inf)权重: [0.6682, 0.3318, 0.0, 0.0] -> 未来权重严格清零!
MHA 输出张量形状: (2, 5, 12)
篡改末尾词后前 4 个位置最大绝对偏差: 0.0e+00 (严格因果隔离)
```

---

## 5. 突破 $O(T^2)$ 算力与显存带宽墙：现代高效注意力演进

当输入序列从几百词扩展到几万词，或是机器人连续输入多路高清视频帧（每帧数百个图像块）时，标准全局多头注意力会撞上两堵硬墙：

1. **Prefill / 训练期的二次方计算与显存墙**：`Q @ K^T` 生成形状为 `(B, H, T, T)` 的注意力矩阵，浮点运算量高达 $O(T^2 d_{\text{model}})$，朴素实现把整张 $T \times T$ 矩阵读写到高带宽显存（HBM）时更会瞬间撑爆显存容量与访存带宽。
2. **Decode 解码期的 KV Cache 显存容量与带宽墙**：自回归每吐一个新词，为了不重复计算历史词的 $K$ 和 $V$，系统会把所有层所有头的历史 $K, V$ 存进显存（即第 07 章将精算的 **KV Cache**）。每走一步 Decode 都要把庞大的历史 KV 从显存搬进计算单元一遍。

现代前沿模型围绕**“省访存、砍 KV Cache、保精度”**演化出了四项核心武器：

| 技术方案 | 核心结构改动或硬件机制 | 解决的核心痛点 | 代表模型与工程边界 |
| :--- | :--- | :--- | :--- |
| **GQA（分组查询注意力）** | $H_q$ 个 Query 头均分为 $H_{kv}$ 组，**每组 $g = H_q / H_{kv}$ 个 Query 头共享 1 对 Key/Value 头**（$H_{kv}=1$ 即退化为 MQA） | KV Cache 容量与解码显存搬运量直接缩减为原来的 **$H_{kv} / H_q$**（如砍掉 $75\%\sim 87.5\%$） | Llama 3、Qwen 2.5、Gemma 2 等现代基座标配 |
| **MLA（多头潜在注意力）** | 将历史 $K, V$ 联合下投影压缩为极窄的低秩潜在向量 $c_t^{KV}$ 缓存（位置信息由解耦 RoPE 支路承载） | 在比 GQA 更大幅压缩 KV Cache 的同时，保留多头独立特征表达力 | DeepSeek-V2 / V3；属原生架构设计，不可直接无损热插拔到旧模型 |
| **Sliding Window（滑动窗口）** | 令每个位置仅关注左侧最近 $W$ 个词（如 $W=4096$），多层堆叠可间接扩大感受野 | 将单层计算与缓存限制在局部窗口 $O(T W)$ 内，但牺牲单层超远距精确直连 | Mistral、Gemma 2（常采用“局部窗口层 + 全局注意力层”交替混排） |
| **FlashAttention** | 利用 GPU 片上高速 SRAM 分块（Tiling）与**在线 Softmax** 递推，绝不在慢速 HBM 中物化完整 $T \times T$ 矩阵 | **数学结果与标准注意力 100% 精确一致**，显存降至线性 $O(T)$ 并提速数倍 | 所有现代训练与推理框架底层算子标配（注：**并未改变 $O(T^2 d)$ 理论总计算量**！） |

### 5.2 代码精算：以 Llama-3-8B 同款规格验证 GQA 张量分组与 KV 显存账本

为了让你对表格第一行的 **GQA（分组查询注意力）** 建立肌肉记忆，我们直接拿工业界经典的 8B 模型真实超参数（层数 $L=32$，查询头数 $H_q = 32$，键值头数 $H_{kv} = 8$，单头维度 $d_{\text{head}} = 128$）算一笔硬账：每个元素以半精度 `FP16 / BF16`（占 `2` 字节）存储时，单条长度 $T$ 序列的 KV Cache 字节公式为：

$$\text{Bytes}_{\text{KV}} = 2_{\text{(K与V)}} \times B \times L \times H_{kv} \times T \times d_{\text{head}} \times 2_{\text{bytes}}$$

下面用 NumPy 演示 `8` 个 KV 头如何通过分组重复与 `32` 个 Query 头对齐运算，并对比 $T=2048$ 时的显存开销：

```python
import math
import numpy as np


def verify_gqa_and_kv_memory(
    B: int = 1, T: int = 2048, num_layers: int = 32, h_q: int = 32, h_kv: int = 8, d_head: int = 128
) -> None:
    group_size = h_q // h_kv  # 32 // 8 = 4: 每 4 个 Query 头共享 1 对 Key/Value 头

    rng = np.random.default_rng(0)
    Q = rng.normal(size=(B, h_q, 4, d_head))      # (1, 32, 4, 128)
    K_kv = rng.normal(size=(B, h_kv, 4, d_head))  # (1,  8, 4, 128) 缓存里只存 8 个头!
    V_kv = rng.normal(size=(B, h_kv, 4, d_head))

    # 前向计算时沿头轴重复 4 份与 Q 对齐 (现代 GPU 算子在寄存器内直接广播读取，无需物理拷贝)
    K_exp = np.repeat(K_kv, repeats=group_size, axis=1)
    V_exp = np.repeat(V_kv, repeats=group_size, axis=1)
    scores = (Q @ K_exp.swapaxes(-2, -1)) / math.sqrt(d_head)
    shifted = scores - scores.max(axis=-1, keepdims=True)
    probs = np.exp(shifted) / np.exp(shifted).sum(axis=-1, keepdims=True)
    out = probs @ V_exp

    bytes_per_elem = 2  # FP16 / BF16 每个浮点数占 2 字节
    mha_kv_mb = (2 * B * num_layers * h_q * T * d_head * bytes_per_elem) / (1024 ** 2)
    gqa_kv_mb = (2 * B * num_layers * h_kv * T * d_head * bytes_per_elem) / (1024 ** 2)
    print(f"GQA 分组广播后输出形状 : {out.shape} (每 {group_size} 个 Q 头共享 1 个 KV 头)")
    print(f"标准 MHA KV Cache 占用 : {mha_kv_mb:6.1f} MB (h_kv={h_q})")
    print(f"4:1  GQA KV Cache 占用 : {gqa_kv_mb:6.1f} MB (h_kv={h_kv}, 节省 {(1 - gqa_kv_mb/mha_kv_mb)*100:.0f}% 显存与带宽!)")


verify_gqa_and_kv_memory()
```

运行输出：

```text
GQA 分组广播后输出形状 : (1, 32, 4, 128) (每 4 个 Q 头共享 1 个 KV 头)
标准 MHA KV Cache 占用 : 1024.0 MB (h_kv=32)
4:1  GQA KV Cache 占用 :  256.0 MB (h_kv=8, 节省 75% 显存与带宽!)
```

仅仅把键值头从 `32` 缩减到 `8`，精度几乎无损，KV Cache 就从整整 `1 GB` 骤降到 `256 MB`——对于显存寸土寸金的机器人车载边缘芯片而言，这省下来的 `768 MB` 显存与四分之三带宽直接决定了能否跑通高帧率闭环！

---

## 6. 具身智能深度融合：VLA 模型中的跨模态注意力与分块混合掩码

### 6.1 从纯下三角到 VLA 分块混合掩码（Prefix-Causal Mask）

在纯文本 GPT 中，整条序列一律套用单一的下三角因果掩码。然而当我们进入 **视觉-语言-动作大模型（VLA，如 $\pi_0$、OpenVLA、Octo）** 时，一条序列里拼接了脾气完全不同的三类模态：

1. **相机图像块（Vision Patches，如 `[Vis_0, Vis_1, Vis_2]`）** 与 **自然语言指令（Language，如 `[Cmd_Pick, Cmd_RedCup]`）**：同一帧图像左上角的杯把手和右下角的杯底座是**同一时刻拍到的空间整体**，指令词也需要与全部图像块自由对齐！如果愚蠢地对图像块也加下三角掩码，左上角像素就看不见右下角像素，三维场景几何会被生生割裂！
2. **本体状态与待生成动作块（Proprioception & Action Chunk，如 `[State_Arm, Act_Reach, Act_Grasp]`）**：它们发生在观测之后，必须读取完整的视觉与语言证据，但绝不能允许前面的视觉与语言反过来偷看未来的动作答案！

因此，以 $\pi_0$（基于 PaliGemma 多模态骨干）为代表的现代 VLA 普遍采用精妙的**前缀双向 + 动作因果混合掩码（Prefix-Causal / Blockwise Mask）**（图中 `1` 表示允许关注放行，`0` 表示填 $-\infty$ 屏蔽）：

```text
                    ◄──── 视觉+语言观测前缀 (Prefix) ────► ◄── 本体与动作后缀 ──►
                     Vis_0  Vis_1  Vis_2  Cmd_0  Cmd_1   State  Act_0  Act_1
  前缀   Vis_0     [   1      1      1      1      1   |   0      0      0   ]
 (双向   Vis_1     [   1      1      1      1      1   |   0      0      0   ]
  全互   Vis_2     [   1      1      1      1      1   |   0      0      0   ]
  看!)   Cmd_0     [   1      1      1      1      1   |   0      0      0   ]
         Cmd_1     [   1      1      1      1      1   |   0      0      0   ]
  ─────────────────┼───────────────────────────────────┼─────────────────────┤
  后缀   State     [   1      1      1      1      1   |   1      0      0   ]
 (因果   Act_0     [   1      1      1      1      1   |   1      1      0   ]
  生成)  Act_1     [   1      1      1      1      1   |   1      1      1   ]
```

仔细欣赏这张分块掩码图右上角那片干净的 **`0` 区**：正因为视觉和语言前缀完全不依赖后面的本体与动作列，在机器人机载推理时，**沉重的 256 个相机图像块与语言指令只需在拍到照片那一刻算一次 Prefill 并把 KV Cache 锁进显存；随后无论是连续自回归吐出 7 个动作 Token，还是运行 10 步流匹配去噪迭代，都可以零成本直接复用这份视觉语言 KV Cache！**

### 6.2 综合实战演练：手写 VLA 跨模态视觉定位与动作注意力探针

下面我们用纯 NumPy 搭建一个 8-Token 微型 VLA 跨模态注意力探针：桌面同时摆放着**红色水杯（`Vis_RedCup`）**与干扰物**蓝色盒子（`Vis_BlueBox`）**，人类下达指令 `"抓取 红杯"`。我们构造上述混合掩码并执行缩放点积注意力，亲眼观察语言如何锚定视觉目标、动作 Token 又如何精准跨模态调取目标三维坐标与动作意图：

```python
import math
import numpy as np


def softmax(z: np.ndarray, axis: int = -1) -> np.ndarray:
    shifted = z - np.max(z, axis=axis, keepdims=True)
    exp_z = np.exp(shifted)
    return exp_z / np.sum(exp_z, axis=axis, keepdims=True)


tokens_vla = [
    "Vis_RedCup", "Vis_BlueBox", "Vis_Table",  # 0,1,2: 相机视觉图像块 (前缀)
    "Cmd_Pick",   "Cmd_RedCup",                # 3,4  : 语言任务指令词 (前缀)
    "State_Arm",                               # 5    : 机械臂当前关节状态
    "Act_Reach",  "Act_Grasp",                 # 6,7  : 待生成的两步控制动作
]

# Key (书脊索引标签, 4维语义子空间): [红杯实体特征, 蓝盒实体特征, 空间三维坐标信标, 动作意图/状态]
K_vla = np.array([
    [2.0, 0.0, 2.0, 0.0],  # Vis_RedCup  : 红色杯子视觉外观 + 精确空间坐标
    [0.0, 2.0, 2.0, 0.0],  # Vis_BlueBox : 蓝色盒子干扰物   + 空间坐标
    [0.1, 0.1, 1.0, 0.0],  # Vis_Table   : 桌面背景
    [0.0, 0.0, 0.0, 2.2],  # Cmd_Pick    : “抓取”动作动词语义
    [2.2, 0.0, 0.0, 0.5],  # Cmd_RedCup  : 指令宾语指代“红杯”
    [0.0, 0.0, 1.2, 1.0],  # State_Arm   : 当前末端位姿状态
    [0.5, 0.0, 1.5, 1.2],  # Act_Reach   : 已规划的接近位移状态
    [0.5, 0.0, 0.2, 1.8],  # Act_Grasp   : 夹爪闭合动作状态
])

# Query (各位置主动发出的跨模态检索需求)
Q_vla = np.array([
    [1.0, 0.0, 1.0, 0.0],  # Vis_RedCup
    [0.0, 1.0, 1.0, 0.0],  # Vis_BlueBox
    [0.5, 0.5, 1.0, 0.0],  # Vis_Table
    [0.5, 0.5, 0.0, 1.5],  # Cmd_Pick
    [1.8, 0.0, 0.5, 0.0],  # Cmd_RedCup  -> 在图像块中双向搜寻“红杯在哪?”
    [0.5, 0.5, 1.5, 0.5],  # State_Arm
    [2.2, 0.0, 2.0, 0.2],  # Act_Reach   -> 检索“目标红杯的空间三维坐标!”
    [1.5, 0.0, 0.2, 2.4],  # Act_Grasp   -> 检索“抓取动词意图 + 红杯目标确认!”
])

# 构造 VLA 前缀双向 + 后缀因果混合掩码 (前 5 个位置为视觉+语言前缀)
N_tok, N_prefix = len(tokens_vla), 5
allow = np.zeros((N_tok, N_tok), dtype=bool)
allow[:N_prefix, :N_prefix] = True                        # 前缀内部双向全开放
allow[N_prefix:, :N_prefix] = True                        # 本体与动作完整读取观测前缀
allow[N_prefix:, N_prefix:] = np.tril(np.ones((N_tok - N_prefix, N_tok - N_prefix), dtype=bool))

scores_vla = np.where(allow, (Q_vla @ K_vla.T) / math.sqrt(Q_vla.shape[1]), -np.inf)
attn_vla = softmax(scores_vla, axis=-1)

for idx in [4, 6, 7]:
    row = attn_vla[idx]
    top3 = np.argsort(row)[::-1][:3]
    summary = ", ".join(f"{tokens_vla[j]}:{row[j]:.3f}" for j in top3)
    print(f"{tokens_vla[idx]:<11} Top-3 跨模态关注 -> [{summary}]")
print("前缀对后续动作列总权重:", float(attn_vla[:N_prefix, N_prefix:].sum()), "(前缀 KV Cache 100% 独立可复用!)")
```

运行输出：

```text
Cmd_RedCup  Top-3 跨模态关注 -> [Vis_RedCup:0.469, Cmd_RedCup:0.341, Vis_BlueBox:0.078]
Act_Reach   Top-3 跨模态关注 -> [Vis_RedCup:0.650, Cmd_RedCup:0.115, Act_Reach:0.085]
Act_Grasp   Top-3 跨模态关注 -> [Cmd_Pick:0.254, Act_Grasp:0.233, Cmd_RedCup:0.172]
前缀对后续动作列总权重: 0.0 (前缀 KV Cache 100% 独立可复用!)
```

看这三行清晰的跨模态证据流：

1. 在双向观测前缀内，指令词 `Cmd_RedCup` 将最高权重（`0.469`）稳稳投向相机里的 `Vis_RedCup` 图像块，完成了**视觉符号接地（Visual Grounding）**；
2. 负责伸手移动的 `Act_Reach` 将高达 `0.650` 的注意力直接聚焦在 `Vis_RedCup` 上提取三维坐标，彻底冷落了旁边的蓝色干扰盒 `Vis_BlueBox`；
3. 负责合拢手指的 `Act_Grasp` 则综合调取了动词指令 `Cmd_Pick`（`0.254`）与目标 `Cmd_RedCup`（`0.172`），而右上角动作列对前缀的影响严格为 `0.0`！

---

## 7. 具身连接点：从本章通往机器人技术栈

自注意力解决了“词与词、动作与图像之间怎么交换信息”，接下来它将作为核心引擎嵌入完整的深度系统：

- **组装完整 Transformer Block**：单靠线性加权求和的 Attention 还缺逐位置非线性推理与深层防退化保护，下一章 [04 · Transformer 与 GPT 架构](./04-Transformer与GPT架构.md) 将引入残差直连、RMSNorm/LayerNorm 与 SwiGLU 前馈网络，拼齐完整大模型架构。
- **KV Cache 显存公式与边缘推理加速**：本章第 5、6 节提到的键值缓存显存账本、GQA 压缩比与机载延迟优化，将在 [07 · 训练推理优化与 LoRA](./07-训练推理优化与LoRA.md) 与工程篇 [14 · Transformer 推理与规模设计](../llm-engineering/14-Transformer推理与规模设计.md) 中逐字节推演。
- **编码器—解码器交叉注意力与数学基础**：若想延伸对比机器翻译及 ACT 策略中的 Encoder-Decoder Cross-Attention，可参阅 [04 · 注意力机制与 Transformer](../ai-foundations/深度学习专题/04-注意力机制与Transformer.md) 与 [16 · 视觉编码与语言接入实践](../ai-foundations/感知与多模态专题/16-视觉编码与语言接入实践.md)。
- **$\pi_0$ 分块流匹配架构实战**：本章第 6 节的前缀双向 + 动作块混合掩码正是 $\pi_0$ 共享权重/双专家主干的真实掩码设计，完整机器人部署细节详见 [10 · VLA 基础模型：$\pi_0$ 与 OpenVLA](../embodied-core/15-VLA-Foundation-Models-OpenVLA-Pi0-RTC.md)。

---

## 8. 常见误区

- **做因果掩码时把未来位置的分数置为 `0` 而非 `-inf`**：由于 $e^0 = 1 > 0$，置 `0` 会导致未来词在 Softmax 后分走可观概率，造成训练标签泄漏；必须在 Softmax 之前置为 $-\infty$。
- **切分多头时跳过 `transpose` 直接写 `X.reshape(B, H, T, d_head)`**：内存行优先布局下直接重塑会把不同时间步的数据混装进同一个头，彻底破坏序列因果对应关系，必须先 `.reshape(B, T, H, d_head)` 再 `.transpose(0, 2, 1, 3)`。
- **误以为 FlashAttention 把全局注意力的理论计算复杂度从 $O(T^2)$ 降成了 $O(T)$**：FlashAttention 完全没有减少 $O(T^2 d)$ 的浮点乘加次数，它的加速奇迹源于片上 SRAM 分块重算避免了读写巨大的 HBM 中间矩阵。
- **把高注意力权重直接等同于“模型做出决策的唯一因果解释”**：在数十层含残差直连与 MLP 的深层网络中，信息可通过多条路径流转，单层某一个头的注意力热力图仅供参考，不能替代严谨的输入消融与干预实验。
- **在多模态 VLA 中对同一帧相机图像块也盲目套用单向下三角掩码**：同一时刻的图像块并无先后因果之分，强加单向掩码会削弱二维全局视觉感知，工程上通常采用前缀双向、动作后缀受限的混合掩码。

---

## 小结

- 自注意力通过三个独立可学习投影生成 **Query（检索需求）**、**Key（匹配标签）** 与 **Value（传递内容）**，打破了静态词嵌入的孤立性与 $X X^\top$ 的对称自恋局限，实现了按上下文动态聚合信息。
- 缩放点积注意力 $\operatorname{softmax}(Q K^\top / \sqrt{d_k}) V$ 中的 **$\frac{1}{\sqrt{d_k}}$** 抵消了 $d_k$ 维内积方差随维度线性膨胀（标准差 $\sqrt{d_k}$）的统计效应，将打分标准差稳定在 $1$ 附近，防止 Softmax 落入饱和死区引发梯度消失。
- 自回归任务依靠 Softmax 前置 $-\infty$ 的严格上三角**因果掩码**锁死时间单向性；**多头注意力（MHA）** 将通道切分为 $H$ 个子空间并行捕捉语法、属性与几何关联，而 **GQA、MLA、滑动窗口与 FlashAttention** 则分别从共享/压缩 KV Cache 与优化片上访存突破长序列瓶颈。
- 在具身 **VLA 模型** 中，**前缀双向 + 动作因果混合掩码**既保障了相机图像块与语言指令的充分跨模态视觉接地，又严格隔离了动作后缀对前缀的反向污染，使沉重的视觉语言 KV Cache 可在高频控制回路中高效复用。

---

## 练习与参考答案

1. **假设查询向量 $q$ 与键向量 $k$ 的维度为 $d_k = 64$，各分量独立且均值为 $0$、方差为 $1$。未缩放点积 $q \cdot k$ 的方差和标准差分别是多少？如果不除以 $\sqrt{64} = 8$，反向传播时会发生什么现象？**
   - **参考答案**：根据独立随机变量和的方差可加性，未缩放点积 $q \cdot k$ 的方差为 $64$，标准差为 $\sqrt{64} = 8$。如果不除以 $8$，点积打分数值跨度过大，经指数运算后 Softmax 输出极度向最大值极化（接近 One-Hot 分布），使雅可比导数项 $p_i(1 - p_i)$ 与 $-p_i p_j$ 全面趋近于 $0$，触发严重的梯度消失，导致 $W_Q$ 与 $W_K$ 难以收敛。
2. **在构造因果掩码（Causal Mask）屏蔽未来时刻信息时，为什么必须在调用 `softmax` 之前把严格上三角位置填成 `-inf`，而不能填 `0`？**
   - **参考答案**：因为 `softmax` 会对每个打分做自然指数运算 $\exp(z)$，若填 `0` 则 $\exp(0) = 1 > 0$，未来位置仍会分得非零权重并将未来 Value 混入当前输出，造成训练作弊（标签泄漏）；只有在 `softmax` 前填 $-\infty$，利用 $\exp(-\infty) = 0$，才能使未来位置权重严格归零且保持历史位置概率和为 $1$。
3. **在多头注意力代码中，把投影后的 `(B, T, d_model)` 张量拆成 `H` 个头时，为什么必须先 `.reshape(B, T, H, d_head)` 再 `.transpose(0, 2, 1, 3)`，而不能一步写 `.reshape(B, H, T, d_head)`？**
   - **参考答案**：`reshape` 仅按底层连续内存顺序重新切块而不搬移数据；在 `(B, T, d_model)` 中，相邻内存存放的是同一个时间步词元的 `H * d_head` 个通道，因此必须先拆末维得到 `(B, T, H, d_head)`，再通过 `transpose(0, 2, 1, 3)` 显式交换时间轴与头轴。若直接 `reshape(B, H, T, d_head)`，不同时间步的特征会被错位混拼进同一个头，彻底破坏时间序列因果对应关系。
4. **FlashAttention 能让长序列训练显存大幅下降并提速数倍，它是否把全局注意力的计算复杂度降成了线性 $O(T)$？在具身 VLA 模型（如 $\pi_0$）的混合掩码中，为什么禁止视觉与语言前缀关注后面的机器人动作 Token？**
   - **参考答案**：FlashAttention 没有改变 $O(T^2 d)$ 的精确浮点计算复杂度，而是通过 GPU 片上 SRAM 分块计算与在线 Softmax 避免了在慢速 HBM 显存中读写庞大的 $T \times T$ 中间矩阵（优化的是显存占用与 IO 访存带宽）。VLA 禁止视觉与语言前缀关注后续动作 Token，一方面防止训练时观测特征偷看未来动作答案，另一方面使观测前缀的激活与后续动作完全解耦，推理时一帧图像只需计算一次视觉语言 KV Cache 即可在多步动作生成或流匹配去噪中反复复用。

---

## 参考与来源

- [Vaswani et al. (2017) — Attention Is All You Need](https://arxiv.org/abs/1706.03762)
- [Ainslie et al. (2023) — GQA: Training Generalized Multi-Query Transformer Models from Multi-Head Checkpoints](https://arxiv.org/abs/2305.13245)
- [Dao et al. (2022) — FlashAttention: Fast and Memory-Efficient Exact Attention with IO-Awareness](https://arxiv.org/abs/2205.14135)
- [DeepSeek-AI (2024) — DeepSeek-V2: A Strong, Economical, and Efficient Mixture-of-Experts Language Model (MLA)](https://arxiv.org/abs/2405.04434)
- [Black et al. (2024) — $\pi_0$: A Vision-Language-Action Flow Model for General Robot Control](https://arxiv.org/abs/2410.24164)
- [Beyer et al. (2024) — PaliGemma: A versatile 3B VLM for transfer](https://arxiv.org/abs/2407.07726)
