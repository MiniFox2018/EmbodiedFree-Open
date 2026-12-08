# 04 · Transformer 与 GPT 架构

> **学习目标**：从零拼齐现代 Decoder-only 大语言模型（GPT / Llama / Qwen）的完整摩天大楼，深入掌握残差连接（Residual Highway）防止深层梯度断流的雅可比矩阵机理、LayerNorm 与 RMSNorm 的手算推导与 Pre-Norm / Post-Norm 演进、前馈网络（FFN）中 GELU 与 SwiGLU 门控激活及稀疏混合专家（MoE）的容量权衡、LM Head 输入输出权重共享与参数量精确账本；用纯 NumPy 跑通完整微型 GPT 前向形状流转契约，并延伸至具身智能多模态 VLA 骨干网络与双流动作专家架构。

> **前置建议**：建议先完成 [02 · 文本、Tokenizer 与 Embedding](./02-文本-Tokenizer与Embedding.md) 与 [03 · Attention 机制：从缩放点积到具身跨模态注意力](./03-Attention机制.md)，并熟悉矩阵乘法、链式求导法则与广播运算，可参考 [01 · 线性代数与矩阵微积分](../ai-foundations/01-线性代数与矩阵微积分.md) 与 [15 · NumPy、pandas、可视化与统计](../python-core/15-Data-Science.md)。

---

## 1. 从单层注意力到摩天大楼：为什么光靠 Attention 造不出 GPT？

### 1.1 预测误差实验：如果直接把 32 层自注意力硬叠在一起会怎样？

在上一章中，我们亲手实现了因果多头自注意力（Causal Multi-Head Attention），让序列里的每一个词元都能跨位置检索历史上下文。此时初学者脑海中几乎都会冒出一个看似顺理成章的想法：*“既然 Attention 已经这么强大了，我们直接把 32 层 Attention 首尾相连叠起来，不就是大语言模型了吗？”*

遗憾的是，如果你真这么写代码，训练出的网络会当场遭遇**双重崩塌**：

1. **代数坍缩（缺乏逐位置非线性特征合成）**：回顾注意力的值传递路径 $\operatorname{Attn}(X) = A X W_V W_O$——注意力权重矩阵 $A$ 虽然由非线性的 Softmax 算出，但它对值向量做的只是**跨时间步的凸组合（加权平均）**。如果把两层纯注意力硬叠在一起，第二层的值路径就变成 $A^{(2)} (A^{(1)} X W_V^{(1)} W_O^{(1)}) W_V^{(2)} W_O^{(2)}$。由于矩阵乘法满足结合律，中间连续的线性矩阵 $W_V^{(1)} W_O^{(1)} W_V^{(2)} W_O^{(2)}$ 在每个词的通道空间内等价于**单层线性映射**，根本无法拟合复杂的逻辑异或、概念组合与事实记忆！
2. **深层信号断流（梯度消失与激活畸变）**：把几十个未经约束的非线性变换串联相乘，只要每层对信号的缩放因子略小于 $1$（比如 $0.7$），传过 $32$ 层后信号就会衰减为 $0.7^{32} \approx 1.1 \times 10^{-5}$，底层参数连一丝有效梯度都收不到；反之若每层放大 $1.3$ 倍，$32$ 层后就会膨胀 $4400$ 倍直至浮点溢出 `NaN`。

要让数十乃至上百层神经网络既能稳定收敛、又能涌现深度推理能力，Transformer 用四块精妙咬合的工程积木给出了标准答案：**残差高速公路（Residual Connection）**、**层归一化（LayerNorm / RMSNorm）**、**因果自注意力（Causal Attention）** 与 **逐位置前馈网络（FFN / SwiGLU）**。

### 1.2 三大家族的演化与 Decoder-only（GPT）大一统全景

2017 年 Vaswani 等人最初面向机器翻译提出 Transformer 时，采用了左半边双向编码器（Encoder）加右半边自回归解码器（Decoder）的双塔结构。随后数年间，架构演化分流为三大家族，并最终在生成式大模型时代汇聚于 **Decoder-only（仅解码器 / GPT 范式）**：

| 架构范式 | 代表模型 | 注意力可见性 | 典型擅长场景与演进结局 |
| :--- | :--- | :--- | :--- |
| **Encoder-only（仅编码器）** | BERT, RoBERTa, SigLIP-ViT | 全局双向互看（无因果掩码） | 擅长文本分类、检索向量提取与**视觉图像块特征编码**；但无法直接自回归流畅生成长文本或动作序列 |
| **Encoder-Decoder（编解码双塔）** | 原始 Transformer, T5, ACT 策略 | 编码器双向 + 解码器因果 + 跨塔交叉注意力 | 显式分离“读输入”与“写输出”，在固定模态翻译与机器人 ACT 模仿策略中仍常见，但双塔参数拆分限制了超大规模统一预训练效率 |
| **Decoder-only（仅解码器）** | GPT 系列, Llama 3, Qwen 2.5, DeepSeek, OpenVLA | 单一序列自回归（或多模态前缀混合掩码） | **现代基座大模型绝对主流**：所有输入提示与输出回复共享同一套权重与同一条残差流，每一步都在做预测训练，算力利用率与零样本泛化最强 |

把一座现代 Decoder-only GPT 大厦从地基到屋顶纵向剖开，整条数据流水线清晰得像一张建筑施工图：

```text
离散词元索引 input_ids: (B, T)
       │
       ▼  [地基接入层] 词嵌入查表 W_emb[input_ids] (+ 位置信息/RoPE)
初始残差流 X_0: (B, T, d_model)
       │
       ├──► ┌──────────────── Transformer Block × L 层重复堆叠 ────────────────┐
       │    │                                                                  │
       │    │  h = x + CausalMultiHeadAttention( Norm_1(x) )   # 跨位置通信    │
       │    │  y = h + FeedForwardNetwork( Norm_2(h) )         # 逐位置深思    │
       │    │                                                  # 输出形状不变! │
       │    └──────────────────────────────────────────────────────────────────┘
       ▼
顶层残差流 X_L: (B, T, d_model)
       │
       ▼  [封顶守门层] Final Norm (终层归一化稳定尺度)
归一化隐藏态 H_final: (B, T, d_model)
       │
       ▼  [词表投影层] LM Head 线性映射 (@ W_head, 常与 W_emb.T 共享权重)
未归一化词表打分 Logits: (B, T, V)
```

### 1.3 跨学科心智模型：「圆桌会议 + 独立书房 + 中央传送带」

很多初学者背熟了 Block 里的公式，却说不清为什么每个 Block 非要先跑一遍 Attention 再跑一遍 FFN。请用认知协作中的**「双拍子交替节律」**建立直觉：

- **中央传送带（Residual Stream，形状恒为 `(B, T, d_model)`）**：贯穿整栋 $L$ 层大楼的主干走廊。每个词元占走廊上的一个专属工位，从一楼直通顶楼。
- **第一拍 · 圆桌会议（Attention 负责跨位置通信 Communication）**：所有词元围坐开会，按第 03 章的 Query-Key-Value 机制互相借阅上下文笔记（例如把前文 `"红色马克杯"` 的三维坐标抄到当前动作位），但会议桌上只做信息汇总搬运，不做深度非线性推演；会后把整理好的增量笔记贴回中央传送带（`h = x + Attn(...)`）。
- **第二拍 · 独立书房（FFN 负责逐位置计算 Computation）**：散会后，每个词元各自退回完全隔音的独立书房！**在 FFN 内部，第 $t$ 个词与第 $t'$ 个词之间没有任何交互**，每个词独自把刚从会议上收集到的多源线索升维展开到更宽的草稿纸上，做非线性逻辑加工与知识检索，再把提炼出的结论贴回中央传送带（`y = h + FFN(...)`）。

“集体开会交换情报 → 回屋独立消化推理 → 再开下一轮更深入的会”，如此交替循环 $L$ 层，浅层处理局部词法与边缘纹理，中层完成指代消解与空间定位，深层涌现出抽象任务规划与物理动作决策！

---

## 2. 残差高速公路（Residual Connection）：深层梯度直通车的数学真相

### 2.1 从串联独木桥 $y = F(x)$ 到加法直通车 $y = x + F(x)$

为什么在子层输出外加一个看似平淡无奇的 `+ x`（由何恺明等人在 ResNet 中发扬光大），就能让几十层乃至上百层的 Transformer 彻底告别梯度断流？我们用两行微积分链式法则直接看穿本质。

假设没有残差连接，网络由 $L$ 层变换直接串联：$x_{l+1} = F_l(x_l)$。当顶层损失函数 $\mathcal{L}$ 向第 $0$ 层输入 $x_0$ 反向传播梯度时，梯度必须连乘每一层的雅可比导数矩阵（Jacobian）：

$$\frac{\partial \mathcal{L}}{\partial x_0} = \frac{\partial \mathcal{L}}{\partial x_L} \prod_{l=0}^{L-1} \frac{\partial F_l(x_l)}{\partial x_l}$$

这是一条“一损俱损的独木桥”：只要中间任意几层的导数矩阵奇异值偏小，连乘 $24$ 次后梯度就彻底归零！

现在，我们把每一层改成**残差连接（Residual / Skip Connection）**，让子层不再直接重写整个状态，而是只学习叠加在原状态之上的**微小修正增量（Residual Delta）**：

$$x_{l+1} = x_l + F_l(x_l)$$

对 $x_l$ 求导，单层雅可比矩阵瞬间多出了一个雷打不动的**单位矩阵 $I$**：

$$\frac{\partial x_{l+1}}{\partial x_l} = I + \frac{\partial F_l(x_l)}{\partial x_l}$$

把从第 $l$ 层到顶层第 $L$ 层的递推式全部展开，奇迹出现了：

$$x_L = x_l + \sum_{k=l}^{L-1} F_k(x_k) \implies \frac{\partial \mathcal{L}}{\partial x_l} = \frac{\partial \mathcal{L}}{\partial x_L} \left( I + \frac{\partial}{\partial x_l} \sum_{k=l}^{L-1} F_k(x_k) \right)$$

仔细看右边括号里的第一项 **$I$（恒等直通项）**：哪怕在训练刚开始时，中间所有子层 $F_k$ 的权重都很小、导数接近零，顶层的误差梯度 $\frac{\partial \mathcal{L}}{\partial x_L}$ 依然可以沿着单位矩阵 $I$ 这条**零损耗高速公路**，畅通无阻地一竿子直达第 $0$ 层词嵌入！

### 2.2 形状契约与残差方差累积控制

残差加法 `x + F(x)` 给整个 Transformer 立下了一条不可违背的**张量形状铁律**：

- 无论 Attention 内部拆了多少个头、FFN 内部升维到了多宽，**每一个子层出口的张量形状必须严丝合缝地退回 `(B, T, d_model)`**，否则逐元素加法会直接报维度不匹配错误！
- 同时也要看到硬币的另一面：如果每层残差支路 $F_l(x_l)$ 的输出方差都是 $1$，连续往主干上累加 $2L$ 次（每层含 Attention 和 FFN 两个支路），顶层主干的方差就会线性膨胀到约 $1 + 2L$。因此工程上除了配合下一节的层归一化外，GPT-2 等经典实现在初始化残差支路最后一个投影矩阵（$W_O$ 与 $W_{\text{down}}$）时，还会专门将初始权重标准差乘以缩放因子 $\frac{1}{\sqrt{2L}}$，确保刚起步时主干信号平顺温和。

下面用纯 NumPy 搭建一个 24 层深度的前向与反向传播探针，亲眼对比“无残差串联”与“有残差直连”在底层梯度存活率上的天壤之别：

```python
import numpy as np

rng = np.random.default_rng(42)
L, d = 24, 16
# 初始化 24 层权重矩阵，每层典型谱尺度约 0.65（模拟略小于 1 的收缩层）
weights = [rng.normal(0.0, 0.65 / np.sqrt(d), size=(d, d)) for _ in range(L)]
x0 = rng.normal(0.0, 1.0, size=(d,))


def forward_and_grad_norm(use_residual: bool) -> tuple[float, float]:
    """前向穿过 24 层网络，并反向计算损失 L = 0.5 * ||x_L||^2 对底层 x0 的精确梯度范数。"""
    xs = [x0]
    for W in weights:
        h = np.tanh(xs[-1] @ W)
        xs.append(xs[-1] + 0.2 * h if use_residual else h)

    g = xs[-1].copy()  # 顶层梯度 dL/dx_L = x_L
    for l in range(L - 1, -1, -1):
        h = np.tanh(xs[l] @ weights[l])
        dtanh = 1.0 - h ** 2
        if use_residual:
            g = g + 0.2 * (g * dtanh) @ weights[l].T
        else:
            g = (g * dtanh) @ weights[l].T
    return float(np.linalg.norm(xs[-1])), float(np.linalg.norm(g))


act_plain, grad_plain = forward_and_grad_norm(use_residual=False)
act_res, grad_res = forward_and_grad_norm(use_residual=True)
print(f"无残差堆叠 24 层 -> 顶层激活范数: {act_plain:.6e} | 底层梯度范数: {grad_plain:.6e}")
print(f"有残差直连 24 层 -> 顶层激活范数: {act_res:.6f}     | 底层梯度范数: {grad_res:.6f}")
```

运行输出：

```text
无残差堆叠 24 层 -> 顶层激活范数: 1.968088e-04 | 底层梯度范数: 2.548376e-08
有残差直连 24 层 -> 顶层激活范数: 4.741544     | 底层梯度范数: 5.027183
```

数字胜过千言万语：仅仅 24 层，无残差网络的底层梯度就已经暴跌八个数量级至 `2.55e-08`（在 FP16 半精度下甚至直接下溢归零）；而加上一行残差直连后，底层梯度稳稳维持在 `5.03` 的健康量级！

---

## 3. 归一化守门人：LayerNorm、RMSNorm 与 Pre-Norm 演进

### 3.1 为什么大模型不用视觉里的 BatchNorm，而选沿通道的 LayerNorm？

为了把每一层输入向量的数值尺度稳稳框定在舒适区间，深度网络需要归一化（Normalization）算子。学过卷积神经网络的同学常问：*为什么 Transformer 不用图像分类里常见的 BatchNorm（批归一化），而是一律采用 LayerNorm 或 RMSNorm？*

答案藏在**“沿哪根轴求统计量”**的几何差异里。对于形状为 `(B, T, d_model)` 的序列批次：

- **BatchNorm（跨样本求均值方差）**：对同一个特征通道，跨整个批次 `B` 内所有句子的所有位置求均值和方差。这在变长序列任务中灾难重重：不同句子长短不一且带有大量 `<PAD>` 填充位，统计量会被填充零值严重污染；更致命的是，自回归推理生成时往往单条请求独立解码（`B=1` 且每步长度递增），跨样本统计彻底失效！
- **LayerNorm / RMSNorm（单词内部自给自足）**：**严格沿着最后一维 `d_model`（每个词元自己的隐藏通道）独立计算统计量**。第 $b$ 条句子第 $t$ 个词怎么归一化，只取决于它自己那 $d_{\text{model}}$ 个特征数字，与批次大小 `B`、句子长度 `T` 以及旁边有没有 `<PAD>` 毫无瓜葛，训练与单步推理行为 100% 一致！

### 3.2 从零手算与实现 LayerNorm 与现代主流 RMSNorm

设单个词元的特征向量为 $x = (x_1, x_2, \dots, x_d) \in \mathbb{R}^d$，$\varepsilon$（通常取 `1e-5` 或 `1e-6`）是防止零向量除以零的极小保护常数。

1. **经典 LayerNorm（GPT-2 / BERT 采用）**——先减均值中心化，再除以标准差缩放，最后乘上可学习增益向量 $\gamma \in \mathbb{R}^d$ 并加上可学习偏置 $\beta \in \mathbb{R}^d$（共 $2d$ 个参数）：

$$\mu = \frac{1}{d} \sum_{i=1}^{d} x_i, \qquad \sigma^2 = \frac{1}{d} \sum_{i=1}^{d} (x_i - \mu)^2, \qquad \operatorname{LayerNorm}(x) = \gamma \odot \frac{x - \mu}{\sqrt{\sigma^2 + \varepsilon}} + \beta$$

2. **现代 RMSNorm（均方根归一化，Llama 3 / Qwen 2.5 / Gemma / DeepSeek 标配）**——Zhang 与 Sennrich（2019）研究发现，LayerNorm 稳定训练的核心功劳在于**缩放不变性（控制向量模长）**，而“减去均值 $\mu$”不仅多余，还多消耗了一次跨通道规约访存。**RMSNorm** 果断省去均值中心化与偏置项 $\beta$，直接除以向量的**均方根（Root Mean Square）**（仅需 $d$ 个可学习缩放参数 $\gamma$）：

$$\operatorname{RMS}(x) = \sqrt{\frac{1}{d} \sum_{i=1}^{d} x_i^2 + \varepsilon}, \qquad \operatorname{RMSNorm}(x) = \gamma \odot \frac{x}{\operatorname{RMS}(x)}$$

我们拿一个 4 维小向量 $x = [1.0, 2.0, 3.0, 6.0]$（取初始 $\gamma = \mathbf{1}, \beta = \mathbf{0}, \varepsilon \to 0$）用纸笔手算一遍，彻底消除黑箱感：

- **手算 LayerNorm**：均值 $\mu = (1 + 2 + 3 + 6) / 4 = 3.0$；去均值后为 $[-2, -1, 0, +3]$；方差 $\sigma^2 = (4 + 1 + 0 + 9) / 4 = 3.5$，标准差 $\sigma = \sqrt{3.5} \approx 1.8708$；相除得 $[-1.0690, -0.5345, 0.0, 1.6036]$（输出均值严格为 $0$，标准差为 $1$）。
- **手算 RMSNorm**：平方和均值 $\frac{1}{4}(1^2 + 2^2 + 3^2 + 6^2) = \frac{50}{4} = 12.5$；均方根 $\operatorname{RMS}(x) = \sqrt{12.5} \approx 3.5355$；直接相除得 $[0.2828, 0.5657, 0.8485, 1.6971]$（输出保留原有正负偏置方向，但均方根严格锁定为 $1$，相当于把向量投影到半径为 $\sqrt{d}$ 的超球面上！）。

用纯 NumPy 验证刚才的手算结果：

```python
import numpy as np


def layer_norm(x: np.ndarray, gamma: np.ndarray, beta: np.ndarray, eps: float = 1e-5) -> np.ndarray:
    """沿最后一维通道执行经典 LayerNorm。"""
    mean = np.mean(x, axis=-1, keepdims=True)
    var = np.var(x, axis=-1, keepdims=True)
    return gamma * (x - mean) / np.sqrt(var + eps) + beta


def rms_norm(x: np.ndarray, gamma: np.ndarray, eps: float = 1e-5) -> np.ndarray:
    """沿最后一维通道执行现代 RMSNorm（省去减均值与偏置项）。"""
    rms = np.sqrt(np.mean(x ** 2, axis=-1, keepdims=True) + eps)
    return gamma * (x / rms)


x_demo = np.array([[1.0, 2.0, 3.0, 6.0]])
gamma, beta = np.ones(4), np.zeros(4)
out_ln = layer_norm(x_demo, gamma, beta)
out_rms = rms_norm(x_demo, gamma)
ln_mean = round(float(np.mean(out_ln)), 8) + 0.0
print("LayerNorm 输出:", np.round(out_ln[0], 4), f"| 均值={ln_mean:.4f}, 标准差={out_ln.std():.4f}")
print("RMSNorm   输出:", np.round(out_rms[0], 4), f"| 均值={out_rms.mean():.4f}, 均方根={np.sqrt(np.mean(out_rms**2)):.4f}")
```

运行输出：

```text
LayerNorm 输出: [-1.069  -0.5345  0.      1.6036] | 均值=0.0000, 标准差=1.0000
RMSNorm   输出: [0.2828 0.5657 0.8485 1.6971] | 均值=0.8485, 均方根=1.0000
```

### 3.3 Post-Norm vs Pre-Norm：挪动一下位置如何拯救百层大模型？

归一化模块究竟该放在残差加法**之后**还是**之前**？这个看似微小的排版差异，决定了百亿参数大模型能否平稳训出来：

```text
[2017 原始 Post-Norm：先残差相加，再拦腰截断做 Norm]
   x ──┬──────────────► (+) ──► Norm ──► 下一层主干 (主干每隔半层就被 Norm 除一次标准差，破坏恒等梯度!)
       └──► SubLayer ───┘

[现代标准 Pre-Norm：主干全程纯加法畅通，仅在进入支路前先做 Norm]
   x ──┬────────────────────────► (+) ──► 下一层主干 (主干从底到顶 100% 纯恒等加法直通!)
       └──► Norm ──► SubLayer ────┘
```

- **Post-Norm（`x = Norm(x + F(x))`）的软肋**：每次残差相加后，主干信号都被 `Norm` 强行重新缩放，上节推导的恒等直通项 $I$ 被每一层的归一化导数矩阵反复截断。在深层网络训练初期，顶层梯度远大于底层，若不配置极其脆弱的学习率预热（Warmup），训练极易直接发散崩溃。
- **Pre-Norm（`x = x + F(Norm(x))`）的胜利**：自 GPT-2 起成为行业标配。**`Norm` 被移到了残差支路的入口当“守门员”**——主干高速公路从第 $0$ 层一路畅行到第 $L$ 层，中间没有任何非线性阻拦；而每个子层 `SubLayer` 读到的输入又永远经过了 `Norm` 的尺度驯服！
- **Pre-Norm 必配的封顶补丁（Final Norm）**：正因为 Pre-Norm 的主干一路只加不除，到达第 $L$ 层顶部时主干向量的模长已随层数显著增大。因此在送入最终词表输出头 `LM Head` 之前，**必须额外补上一道终层归一化 `Final Norm`**，把顶层隐藏态重新拉回标准尺度。

---

## 4. 逐位置前馈网络（FFN）：从 GELU 到门控 SwiGLU 与稀疏 MoE

### 4.1 升维展开—非线性雕刻—回投影压缩的“键值知识库”机制

离开圆桌会议（Attention）后，每个词元独自走进前馈网络 **FFN（Feed-Forward Network，也常称 MLP 层）**。虽然名字叫网络，其实它只对张量的最后一维 `d_model` 做矩阵乘法，对序列中所有位置共享同一组参数。

在经典 Transformer 与 GPT-2 中，FFN 由两层线性投影夹着一个逐元素非线性激活函数 $\phi(\cdot)$ 构成，中间隐藏层维度 $d_{\text{ff}}$ 通常放大为 $4 d_{\text{model}}$：

$$\operatorname{FFN}_{\text{classic}}(x) = \phi(x W_1 + b_1) W_2 + b_2, \qquad W_1 \in \mathbb{R}^{d_{\text{model}} \times 4d_{\text{model}}}, \; W_2 \in \mathbb{R}^{4d_{\text{model}} \times d_{\text{model}}}$$

可解释性研究（Geva et al., 2021）揭示了一个极富启发性的视角——**FFN 本质上是模型内部的静态键值知识记忆库（Key-Value Memory）**：

1. 第一层矩阵 $W_1$ 的 $4d_{\text{model}}$ 列就像 **$4d_{\text{model}}$ 个模式探测器**：检测当前上下文向量是否匹配某种语言或物理模式（如“上文出现了法国首都”或“相机检测到易碎玻璃杯”）；
2. 非线性激活函数 $\phi$ 充当**开关过滤器**：抑制未命中的探测器（置零或压低），只放行强匹配的特征通道；
3. 第二层矩阵 $W_2$ 的各行对应每条模式触发后要**写回残差流的事实或动作倾向**（如提高 `"巴黎"` 或 `"降低夹爪闭合力"` 的激活分量）！

### 4.2 激活函数三代演进：ReLU → GELU / SiLU → 现代门控 SwiGLU

如果去掉中间的激活函数 $\phi$，无论 $d_{\text{ff}}$ 升维到多宽，$(x W_1) W_2 = x (W_1 W_2)$ 都会瞬间退化成一个秩不超过 $d_{\text{model}}$ 的单层线性矩阵，彻底白费算力！激活函数的演进经历了清晰的三代升级：

1. **第一代 ReLU**（$\max(0, z)$）：原始 2017 Transformer 使用。计算最快，但在负半轴 $z < 0$ 处输出与导数恒为绝对的 $0$，训练中一旦某些通道落入负半轴就永远无法恢复（“神经元死亡”）。
2. **第二代平滑自门控 GELU 与 SiLU（Swish）**：GPT-2/3 采用 **GELU**（$z \cdot \Phi(z)$，$\Phi$ 为标准正态累积分布），现代模型更偏爱形式极其简明的 **SiLU**（$z \cdot \sigma(z) = \frac{z}{1 + e^{-z}}$）。它们在 $z \ll 0$ 时趋于 $0$，在 $z > 0$ 时近似线性放行，而在 $z \approx -1$ 附近保留了一段平滑的微小负谷与非零导数，让梯度过渡如丝般顺滑。
3. **第三代双路门控 SwiGLU（Llama / Qwen / DeepSeek / PaLM 标配）**：Shazeer（2020）证明，与其让单条路径自己激活自己，不如在升维时拆出**两条平行线性支路做逐元素门控相乘（$\odot$）**——一路 `W_up` 提取候选内容，另一路 `SiLU(x @ W_gate)` 充当由输入动态控制的“无级调节水阀”，精确决定每个通道放行多少比例的信息，最后由 `W_down` 压回 `d_model`（现代架构同时普遍去掉了所有线性层的偏置项 `bias`）：

$$\operatorname{SwiGLU}(x) = \Big( \operatorname{SiLU}(x W_{\text{gate}}) \odot (x W_{\text{up}}) \Big) W_{\text{down}}$$

> **参数量对齐巧思（为什么 SwiGLU 的中间维常取 $\frac{8}{3} d_{\text{model}}$？）**：经典双矩阵 FFN 的参数量是 $2 \times d_{\text{model}} \times (4 d_{\text{model}}) = 8 d_{\text{model}}^2$。而 SwiGLU 用了 `W_gate`、`W_up`、`W_down` **三个矩阵**，总参数量为 $3 \times d_{\text{model}} \times d_{\text{ff}}$。为了在不增加总参数量与计算量的前提下公平享受门控增益，令 $3 d_{\text{model}} d_{\text{ff}} = 8 d_{\text{model}}^2$，即取 **$d_{\text{ff}} \approx \frac{8}{3} d_{\text{model}}$**（工程中再向上对齐到 `64` 或 `256` 的整数倍以喂饱 GPU Tensor Core）！

我们用几行 NumPy 直观对比三代激活函数在负半轴与正半轴上的数值形态差异：

```python
import numpy as np

z = np.array([-2.0, -0.5, 0.0, 2.0])
relu_out = np.maximum(0.0, z)
gelu_out = 0.5 * z * (1.0 + np.tanh(np.sqrt(2.0 / np.pi) * (z + 0.044715 * z ** 3)))
silu_out = z / (1.0 + np.exp(-z))

print("输入向量 z :", np.round(z, 4))
print("ReLU(z)    :", np.round(relu_out, 4), " -> 负半轴全部硬截断归零")
print("GELU(z)    :", np.round(gelu_out, 4), " -> 负值近零处保留平滑负谷")
print("SiLU(z)    :", np.round(silu_out, 4), " -> 现代 SwiGLU 核心自门控单元")
```

运行输出：

```text
输入向量 z : [-2.  -0.5  0.   2. ]
ReLU(z)    : [0. 0. 0. 2.]  -> 负半轴全部硬截断归零
GELU(z)    : [-0.0454 -0.1543  0.      1.9546]  -> 负值近零处保留平滑负谷
SiLU(z)    : [-0.2384 -0.1888  0.      1.7616]  -> 现代 SwiGLU 核心自门控单元
```

### 4.3 稠密（Dense）FFN vs 稀疏混合专家（Mixture-of-Experts, MoE）

算一笔账就会发现：在一个标准 Transformer Block 中，Attention 的投影参数约为 $4 d_{\text{model}}^2$，而 FFN 的参数高达 $8 d_{\text{model}}^2$——**整座大模型约三分之二的参数和算力都砸在了 FFN 上！**

当模型规模迈向千亿级（如 DeepSeek-V3、Qwen2.5-MoE、Mixtral）时，如果每个词元（哪怕是一个简单的逗号 `","`）都要把几千亿参数的稠密 FFN 全部乘一遍，训练和推理成本将难以承受。**稀疏混合专家（Sparse MoE）** 把单一巨大的 FFN 拆成了 $N$ 个独立的专家子网络 $\{\operatorname{Expert}_1, \dots, \operatorname{Expert}_N\}$，并在门口放一个轻量的**路由器（Router）** $g(x) = \operatorname{TopK}(\operatorname{softmax}(x W_r))$：

```text
稠密 Dense FFN :  每个 Token ──► [ 唯一完整大 FFN (100% 参数全部参与乘加运算) ] ──► 输出
稀疏 MoE FFN   :  每个 Token ──► Router 打分 ──► 仅激活 Top-k (如 64 选 2) 个匹配的专家求和 ──► 输出
```

请务必分清 MoE 的**算力红利**与**显存现实**这两笔账：

- **单步计算量（FLOPs）大幅降低**：一个总参数量 `47B`、每次 8 选 2 激活的 MoE 模型，每生成一个词实际参与乘法的激活参数仅约 `13B`，推理计算速度接近稠密 `13B` 模型，知识容量却逼近大参数模型。
- **静态显存占用（VRAM）一分不少**：由于提前不知道下一个词会路由给哪两个专家，**显卡内存里依然必须完整装下全部 $N$ 个专家的权重**！此外，MoE 训练还需设计负载均衡机制，防止路由器“旱的旱死、涝的涝死”把所有词全塞给同一个专家（路由坍缩）。

---

## 5. 拼齐整座大厦：权重共享、参数账本与微型 GPT 前向契约实战

### 5.1 词表输出头（LM Head）与输入输出权重共享（Weight Tying）

经过 $L$ 层 Block 与终层 `Final Norm` 后，顶层隐藏状态 $H_{\text{final}} \in \mathbb{R}^{B \times T \times d_{\text{model}}}$ 需要映射回大小为 $V$ 的词表空间，给每个候选词打分：

$$\text{Logits} = H_{\text{final}} W_{\text{head}} \in \mathbb{R}^{B \times T \times V}, \qquad W_{\text{head}} \in \mathbb{R}^{d_{\text{model}} \times V}$$

回想第 02 章：地基处的词嵌入表 $W_{\text{emb}}$ 形状恰好是 $(V, d_{\text{model}})$，转置一下就是 $(d_{\text{model}}, V)$！因此许多中小尺寸模型（如 GPT-2 全系、Llama-3.2-1B/3B、Qwen2.5-0.5B~3B、Gemma / PaliGemma）直接令 **$W_{\text{head}} = W_{\text{emb}}^\top$**，称为**权重共享（Tied Embeddings）**：

- **几何直觉极为自洽**：模型预测下一个词的打分，本质上变成用顶层预测出的上下文向量 $h_t$，与词表里每一个候选词的嵌入向量 $e_v$ 做**内积相似度匹配**——跟谁在语义空间方向最一致，谁的 Logit 分数就最高！
- **省下可观显存**：当词表 $V = 152,000$、维度 $d_{\text{model}} = 2048$ 时，单这一张矩阵就有约 $3.11$ 亿参数（FP16 占 `622 MB`）。对十亿级边缘小模型而言，共享权重能直接砍掉近两成的冗余参数（而在 70B 等超宽模型上，词表占比已不足 2%，工程上也常解绑独立训练以换取略高的输出自由度）。

### 5.2 大模型参数量精确账本（三秒估算任意架构体量）

面试与系统设计中最扎实的基本功，是不翻文档直接默算出一个模型的参数规模。以现代无偏置、采用 Pre-RMSNorm + MHA + SwiGLU 的架构为例（设层数 $L$、隐藏维 $d$、中间维 $d_{\text{ff}}$、词表 $V$）：

| 模块名称 | 内部权重矩阵形状明细 | 参数量精确表达式 | 当 $d_{\text{ff}} = \frac{8}{3}d$ 时的近似主项 |
| :--- | :--- | :--- | :--- |
| **Token Embedding** | $W_{\text{emb}}: (V, d)$ | $V \cdot d$ | $V d$ |
| **单层 Attention（MHA）** | $W_Q, W_K, W_V, W_O: 4 \times (d, d)$ | $4 d^2$（若用 GQA 则 $K, V$ 按头数等比缩小） | $4 d^2$ |
| **单层 SwiGLU FFN** | $W_{\text{gate}}, W_{\text{up}}: (d, d_{\text{ff}})$；$W_{\text{down}}: (d_{\text{ff}}, d)$ | $3 d \cdot d_{\text{ff}}$ | $8 d^2$ |
| **单层两处 RMSNorm** | $\gamma_1, \gamma_2: 2 \times (d,)$ | $2 d$ | 相对 $d^2$ 可忽略 |
| **整座模型合计（共享头）** | 嵌入表 + $L \times$ 单层 Block + 终层 Norm $\gamma_f$ | $V d + L(4d^2 + 3 d d_{\text{ff}} + 2d) + d$ | **$\approx V d + 12 L d^2$** |

记住黄金口诀 **$\text{Params} \approx V d + 12 L d^2$**（经典 GPT-2 因带可学位置嵌入 $T d$ 与全部偏置，精确公式为 $V d + T d + L(12d^2 + 13d) + 2d$，代入 $V=50257, T=1024, L=12, d=768$ 分毫不差算出 `124,439,808`，即著名的 GPT-2 124M）！同时留意一个高频考点：**保持总隐藏维 $d$ 不变，仅把注意力头数 $H$ 从 8 改成 16，总参数量变不变？完全不变！** 因为多头只是把同一个 $d$ 维向量切分成 $H \times (d/H)$，并未增加投影矩阵尺寸。

### 5.3 纯 NumPy 实战：手写完整微型 GPT 前向流转与参数核验

现在我们把前面学过的每一块积木组装起来，用不到 50 行纯 NumPy 跑通一座完整的现代微型 GPT（含 Pre-RMSNorm、因果多头注意力、SwiGLU 门控网络、终层归一化与共享权重 LM Head），并逐层校验张量形状契约：

```python
import numpy as np


def rms_norm(x: np.ndarray, gamma: np.ndarray, eps: float = 1e-5) -> np.ndarray:
    return gamma * x / np.sqrt(np.mean(x ** 2, axis=-1, keepdims=True) + eps)


def silu(x: np.ndarray) -> np.ndarray:
    return x / (1.0 + np.exp(-x))


def swiglu_ffn(x: np.ndarray, W_gate: np.ndarray, W_up: np.ndarray, W_down: np.ndarray) -> np.ndarray:
    """现代双路门控前馈网络: (B, T, d) -> (B, T, d_ff) -> (B, T, d)。"""
    return (silu(x @ W_gate) * (x @ W_up)) @ W_down


def causal_mha(
    x: np.ndarray, W_Q: np.ndarray, W_K: np.ndarray, W_V: np.ndarray, W_O: np.ndarray, n_heads: int
) -> np.ndarray:
    """因果多头自注意力: (B, T, d) -> 分头 (B, H, T, d_h) -> 合并投影回 (B, T, d)。"""
    B, T, d_model = x.shape
    d_head = d_model // n_heads
    Q = (x @ W_Q).reshape(B, T, n_heads, d_head).transpose(0, 2, 1, 3)
    K = (x @ W_K).reshape(B, T, n_heads, d_head).transpose(0, 2, 1, 3)
    V = (x @ W_V).reshape(B, T, n_heads, d_head).transpose(0, 2, 1, 3)

    scores = (Q @ K.transpose(0, 1, 3, 2)) / np.sqrt(d_head)
    causal_mask = np.triu(np.ones((T, T), dtype=bool), k=1)
    scores = np.where(causal_mask, -np.inf, scores)
    weights = np.exp(scores - np.max(scores, axis=-1, keepdims=True))
    weights /= np.sum(weights, axis=-1, keepdims=True)

    merged = (weights @ V).transpose(0, 2, 1, 3).reshape(B, T, d_model)
    return merged @ W_O


# 初始化微型现代 GPT 配置: B=2, T=5, 词表 V=64, d_model=16, 4 头, d_ff=48
rng_gpt = np.random.default_rng(7)
B, T, V, d_model, n_heads, d_ff = 2, 5, 64, 16, 4, 48

W_emb = rng_gpt.normal(0.0, 0.02, size=(V, d_model))
W_pos = rng_gpt.normal(0.0, 0.02, size=(T, d_model))
g_attn, g_ffn, g_final = np.ones(d_model), np.ones(d_model), np.ones(d_model)
W_Q, W_K, W_V, W_O = [rng_gpt.normal(0.0, 0.05, size=(d_model, d_model)) for _ in range(4)]
W_gate = rng_gpt.normal(0.0, 0.05, size=(d_model, d_ff))
W_up   = rng_gpt.normal(0.0, 0.05, size=(d_model, d_ff))
W_down = rng_gpt.normal(0.0, 0.05, size=(d_ff, d_model))

# 前向完整流转契约核验
token_ids = np.array([[1, 12, 25, 8, 42], [1, 7, 19, 33, 5]])
h = W_emb[token_ids] + W_pos[None, :, :]                               # 1. 嵌入接入: (2, 5, 16)
h = h + causal_mha(rms_norm(h, g_attn), W_Q, W_K, W_V, W_O, n_heads)   # 2. Pre-Norm 通信拍: (2, 5, 16)
h = h + swiglu_ffn(rms_norm(h, g_ffn), W_gate, W_up, W_down)           # 3. Pre-Norm 计算拍: (2, 5, 16)
logits = rms_norm(h, g_final) @ W_emb.T                                # 4. Final Norm + 共享输出头: (2, 5, 64)

assert h.shape == (B, T, d_model) and logits.shape == (B, T, V)
block_params = 4 * (d_model * d_model) + 3 * (d_model * d_ff) + 2 * d_model
total_tied = V * d_model + T * d_model + block_params + d_model
print(f"输入 IDs: {token_ids.shape} -> 残差流: {h.shape} -> 词表 Logits: {logits.shape}")
print(f"单层 Block 参数量: {block_params} | 共享输出头总参数量: {total_tied} (省去独立 Head {V * d_model} 参数)")
```

运行输出：

```text
输入 IDs: (2, 5) -> 残差流: (2, 5, 16) -> 词表 Logits: (2, 5, 64)
单层 Block 参数量: 3360 | 共享输出头总参数量: 4480 (省去独立 Head 1024 参数)
```

---

## 6. 具身融合：从纯文本 GPT 到多模态 VLA 机器人的大脑架构

### 6.1 多模态投影连接器（Projector）：把相机、关节角与指令汇入同一条残差流

理解了上面的 Decoder-only 骨架后，一个振奋人心的事实便水落石出：**当今最前沿的视觉-语言-动作大模型（VLA，如 RT-2、OpenVLA、$\pi_0$），其核心大脑根本不是推倒重来的陌生怪物，而正是本章这座标准的 Transformer 残差大楼！**

物理机器人手头有三类形态迥异的输入信号：RGB 相机图像、人类自然语言指令、以及机械臂编码器读出的本体关节状态（Proprioception，如 6 轴关节角弧度 + 1 轴夹爪开合度 $q_t \in \mathbb{R}^7$）。怎样把它们塞进只认 `(B, T, d_model)` 张量的 GPT 主干里？秘诀在于地基入口处的**模态对齐投影器（Modality Projectors）**：

```text
相机图像 ──► 视觉编码器 (SigLIP/DINOv2) ──► (B, N_img, d_vis) ──► MLP 投影器 ──► (B, N_img, d_model) ┐
语言指令 ──► BPE 分词器 ──────────────────► (B, N_txt) ────────► 词表嵌入层 ──► (B, N_txt, d_model) ├──► 沿时间轴拼接!
本体关节 ──► 实时编码器读数 q_t ──────────► (B, 1, 7) ─────────► 线性编码层 ──► (B, 1,     d_model) │   (B, T_all, d_model)
动作槽位 ──► 可学习动作块查询/噪声槽 ─────► (B, H_act, d_act) ─► 动作输入头 ──► (B, H_act, d_model) ┘
```

只要在地基处各自配一个薄薄的线性层或两层 MLP，把不同模态的特征维度统统对齐到主干宽度 `d_model`，再沿序列长度维（`axis=1`）拼成一条长序列，上面 $L$ 层 Transformer Block 就能毫不费力地在同一间“圆桌会议室”里融合视觉定位、语义理解与运动几何！

### 6.2 单一稠密主干 vs 双流动作专家（Mixture-of-Transformers）

在动作输出端与主干算力分配上，现代 VLA 演化出了两条极具代表性的架构路线：

1. **单一主干 + 词表离散动作头（OpenVLA / RT-2 路线）**：完全复用预训练 VLM 的 `LM Head`，直接把第 02 章介绍的 256 个动作分箱映射到词表最生僻的 256 个 Token ID 上，逐个自回归吐出 7 自由度动作词。优点是架构零改动；痛点是每吐出一个关节动作都要跑一遍完整的 `7B` 大模型，在机载边缘显卡上控制频率往往只有 `3 ~ 5 Hz`。
2. **VLM 主干 + 轻量动作专家双流架构（$\pi_0$ Mixture-of-Transformers 路线）**：借用了本章第 4.3 节 MoE 的分流思想——视觉和语言 Token 走宽大的预训练 VLM 权重（如 `3B` 参数，$d = 2048$），而机器人本体状态与未来 $H_{\text{act}} = 50$ 步连续动作块则走旁边挂载的一个**窄而快的专职动作专家（Action Expert，仅约 `300M` 参数，$d_{\text{act}} = 1024$）**！两股支流各自拥有独立的 RMSNorm 与 SwiGLU FFN，**仅在中间的 Self-Attention 层通过投影对齐 K/V 共享同一场注意力会议**。如此一来，沉重的相机图像每帧只需过一次大主干缓存好 KV，随后高频流匹配去噪迭代只需飞速运行 300M 轻量动作专家，轻松在机械臂上跑出 `50 Hz` 丝滑闭环控制！

### 6.3 纯 NumPy 实战：组装多模态 VLA 前向流转与动作块回归头

下面我们用纯 NumPy 模拟一条集齐了“相机图像块 + 语言指令 + 7-DoF 本体关节角 + 未来 4 步动作查询槽位”的多模态 VLA 前向通道，配合第 03 章的**前缀双向 + 动作因果混合掩码**，直接回归输出 `(B, 4, 7)` 的连续关节动作增量矩阵：

```python
import numpy as np

rng_vla = np.random.default_rng(99)
B_v, N_img, N_txt, H_act = 2, 16, 6, 4
d_vis, d_state, d_act, d_vla = 32, 7, 7, 16

# 1. 四路异构输入: 视觉特征块、文本词向量、7-DoF 本体关节角、未来 4 步动作查询槽位
vis_patches = rng_vla.normal(0.0, 1.0, size=(B_v, N_img, d_vis))
txt_embeds  = rng_vla.normal(0.0, 1.0, size=(B_v, N_txt, d_vla))
q_proprio   = rng_vla.normal(0.0, 0.5, size=(B_v, 1, d_state))
act_queries = rng_vla.normal(0.0, 0.02, size=(B_v, H_act, d_vla))

# 2. 模态对齐投影器与顶层 7-DoF 连续动作解码头 (代替离散词表 LM Head)
W_proj_vis   = rng_vla.normal(0.0, 0.1, size=(d_vis, d_vla))
W_proj_state = rng_vla.normal(0.0, 0.1, size=(d_state, d_vla))
W_act_head   = rng_vla.normal(0.0, 0.1, size=(d_vla, d_act))

W_Q, W_K, W_V, W_O = [rng_vla.normal(0.0, 0.05, size=(d_vla, d_vla)) for _ in range(4)]
W_gate = rng_vla.normal(0.0, 0.05, size=(d_vla, 48))
W_up   = rng_vla.normal(0.0, 0.05, size=(d_vla, 48))
W_down = rng_vla.normal(0.0, 0.05, size=(48, d_vla))

# 3. 沿序列维拼入同一条残差流: 16(视觉) + 6(语言) + 1(本体) + 4(动作块) = 27
x_seq = np.concatenate(
    [vis_patches @ W_proj_vis, txt_embeds, q_proprio @ W_proj_state, act_queries], axis=1
)

# 4. 构造前缀双向 (前 23 位互看) + 动作后缀因果掩码
N_prefix = N_img + N_txt + 1
T_all = x_seq.shape[1]
vla_mask = np.zeros((T_all, T_all), dtype=bool)
vla_mask[:N_prefix, N_prefix:] = True
vla_mask[N_prefix:, N_prefix:] = np.triu(np.ones((H_act, H_act), dtype=bool), k=1)


def rms(z: np.ndarray) -> np.ndarray:
    return z / np.sqrt(np.mean(z ** 2, axis=-1, keepdims=True) + 1e-5)


# 5. 穿过 Pre-RMSNorm 多模态 Block，并仅截取末尾 H_act 个槽位回归关节增量
x_norm = rms(x_seq)
scores_v = ((x_norm @ W_Q) @ (x_norm @ W_K).transpose(0, 2, 1)) / np.sqrt(d_vla)
scores_v = np.where(vla_mask, -np.inf, scores_v)
w_v = np.exp(scores_v - np.max(scores_v, axis=-1, keepdims=True))
w_v /= np.sum(w_v, axis=-1, keepdims=True)
x_seq = x_seq + (w_v @ (x_norm @ W_V)) @ W_O

x_norm2 = rms(x_seq)
silu_gate = (x_norm2 @ W_gate) / (1.0 + np.exp(-(x_norm2 @ W_gate)))
x_seq = x_seq + (silu_gate * (x_norm2 @ W_up)) @ W_down

delta_actions = rms(x_seq[:, -H_act:, :]) @ W_act_head
print(f"多模态统一序列形状: {x_seq.shape} (视觉={N_img}, 语言={N_txt}, 本体=1, 动作块={H_act})")
print(f"解码 7-DoF 动作块形状: {delta_actions.shape} | 首样本第1步动作增量: {np.round(delta_actions[0, 0], 4)}")
```

运行输出：

```text
多模态统一序列形状: (2, 27, 16) (视觉=16, 语言=6, 本体=1, 动作块=4)
解码 7-DoF 动作块形状: (2, 4, 7) | 首样本第1步动作增量: [ 0.3767  0.7964  0.2452  0.1074  0.124   0.013  -0.1271]
```

看，从纯文本词表 Logits `(B, T, V)` 到具身机械臂未来 4 步的 7 关节控制块 `(B, 4, 7)`，中间 95% 的残差主干代码一字未改——这就是现代统一序列架构横扫自然语言与机器人控制的核心魅力！

---

## 7. 具身连接点：从本章通往机器人技术栈

整座 GPT / VLA 大厦已经稳稳立起，接下来它将全面通电运转并接入真实硬件控制栈：

- **赋予静态架构学习灵魂与推理采样能力**：现在我们的模型前向吐出的是随机初始化的 Logits，下一章 [05 · 预训练、损失与文本生成](./05-预训练-损失与文本生成.md) 将从零推演数值稳定的交叉熵损失、困惑度与温度/核采样策略，并揭示机器人动作解码防高频抽搐的核心准则。
- **高效微调与边缘算力压缩**：本章算出的 $12 L d^2$ 稠密权重矩阵正是低秩适配与模型量化的手术靶点，详见 [07 · 训练与推理优化、LoRA](./07-训练推理优化与LoRA.md) 与工程篇 [14 · Transformer 推理与规模设计](../llm-engineering/14-Transformer推理与规模设计.md)。
- **完整手写反向传播与权重共享梯度细节**：当 `W_emb` 同时充当输入查表与输出头时，反向梯度必须精确累加首尾两条路径，可延伸阅读 [19 · Transformer 实现与训练实践](../ai-foundations/深度学习专题/19-Transformer实现与训练实践.md)。
- **动作分块模仿学习与流匹配双流 VLA**：深入对比编码器-解码器式的 [09 · 模仿学习：ACT 与扩散策略](../embodied-core/14-Visuomotor-Imitation-ACT-and-Diffusion.md) 与本章第 6 节介绍的 [10 · VLA 基础模型：$\pi_0$ 与 OpenVLA](../embodied-core/15-VLA-Foundation-Models-OpenVLA-Pi0-RTC.md)。

---

## 8. 常见误区

- **误以为去掉 FFN 里的激活函数后，“升维到 $4d$ 再降维回 $d$”依然能增强表达能力**：矩阵乘法满足结合律，无非线性的 $(x W_1) W_2 = x (W_1 W_2)$ 在数学上完全等价于单个 $d \times d$ 线性矩阵，高维中间层瞬间沦为纯粹的算力浪费。
- **在采用 Pre-Norm 的架构中漏掉顶层 `LM Head` 之前的 `Final Norm`**：Pre-Norm 残差主干全程不断累加各层支路输出，若顶层不加终层归一化直接乘词表矩阵，会导致输出 Logits 幅值剧烈膨胀、早期训练极不稳定。
- **混淆 LayerNorm 与 RMSNorm，认为两者数学输出完全相等**：LayerNorm 会先减均值使输出均值为 $0$（平移不变），而 RMSNorm 不减均值仅除以均方根（纯缩放不变，省去一次均值规约与偏置 $\beta$）。
- **误以为稀疏 MoE 模型（如总参 47B、激活 13B）只需要 13B 模型的显存就能部署**：MoE 只节省了单 Token 前向乘加的激活计算量（FLOPs），推理期间全部未激活专家的权重依然必须驻留在显存或高速内存中。
- **认为增加多头注意力的头数 $H$（保持隐藏维 $d_{\text{model}}$ 不变）会让模型参数量翻倍**：只要 $d_{\text{model}}$ 固定且整除 $H$，改变头数只改变每个头的子空间切分宽度 $d_k = d_{\text{model}} / H$，$W_Q, W_K, W_V, W_O$ 四个矩阵的总参数量恒为 $4 d_{\text{model}}^2$。

---

## 小结

- 现代主流大模型与具身基座普遍采用 **Decoder-only（GPT）架构**，依靠**圆桌会议（Attention 跨位置通信）**与**独立书房（FFN 逐位置非线性计算）**在统一残差流上交替堆叠 $L$ 层。
- **残差连接 $x + F(x)$** 在反向传播雅可比矩阵中引入恒等项 $I$，为深层网络架起无损梯度直通车，同时强制要求所有子层输出形状严格退回 `(B, T, d_model)`。
- **LayerNorm / RMSNorm** 沿单词自身的通道维独立归一化，天然适配变长序列与单步自回归推理；配合 **Pre-Norm + Final Norm** 布局，实现了百层大模型的稳健训练。
- **SwiGLU 门控前馈网络**通过双路逐元素相乘增强特征选择性（常取 $d_{\text{ff}} \approx \frac{8}{3} d_{\text{model}}$ 对齐 $8 d_{\text{model}}^2$ 参数预算）；**稀疏 MoE** 则通过动态路由解耦了总知识容量与单步激活算力；在具身 **VLA** 中，多模态投影器与轻量动作专家让相机图像、语言指令与高频关节控制完美融合于同一座 Transformer 骨架。

---

## 练习与参考答案

1. **在 `B=2, T=6, d_model=512, V=32000` 的 Pre-Norm GPT 中，为什么 Attention 与 FFN 的出口张量形状都必须严格回到 `(2, 6, 512)`？如果保持 `d_model=512` 不变，把注意力头数从 `8` 改为 `16`，单层 Attention 的参数量会增加吗？**
   - **参考答案**：因为两个子层出口都必须执行残差逐元素加法 `x + SubLayer(Norm(x))`，形状若偏离 `(2, 6, 512)` 将无法与主干相加。保持 `d_model=512` 不变时，头数从 `8` 改为 `16` 只会把每头维度 `d_head` 从 `64` 变为 `32`，四个线性投影矩阵 `W_Q, W_K, W_V, W_O` 的形状仍均为 `(512, 512)`，单层 Attention 参数量完全不变。
2. **经典双矩阵 FFN（中间维 $4d$）与现代三矩阵 SwiGLU FFN 各自包含多少个参数（忽略偏置）？为什么工业界设计 SwiGLU 时普遍将中间隐藏维设为约 $\frac{8}{3} d$ 而非继续使用 $4d$？**
   - **参考答案**：经典 FFN 含升降维两个矩阵，参数量为 $2 \times d \times 4d = 8d^2$；SwiGLU 含 `W_gate, W_up, W_down` 三个矩阵，参数量为 $3 \times d \times d_{\text{ff}}$。若继续取 $d_{\text{ff}} = 4d$，FFN 参数量会暴涨至 $12d^2$；取 $d_{\text{ff}} \approx \frac{8}{3}d$ 恰好令 $3 d (\frac{8}{3}d) = 8d^2$，能在总参数量与算力持平的前提下获得门控非线性增益。
3. **对输入向量 $x = [0.0, 4.0]$（取 $\gamma = [1, 1], \beta = [0, 0], \varepsilon \to 0$），请分别手算 `LayerNorm(x)` 和 `RMSNorm(x)` 的输出，并说明 RMSNorm 省去了哪两项操作。**
   - **参考答案**：`LayerNorm` 先算均值 $\mu = 2.0$，中心化得 $[-2.0, +2.0]$，标准差 $\sigma = \sqrt{(4+4)/2} = 2.0$，输出为 $[-1.0, +1.0]$；`RMSNorm` 直接算均方根 $\sqrt{(0^2 + 4^2)/2} = \sqrt{8} \approx 2.8284$，输出为 $[0.0, 1.4142]$。RMSNorm 省去了均值中心化（减 $\mu$）和可学习加法偏置 $\beta$，减少了跨通道规约访存开销。
4. **在具身 VLA 模型（如 $\pi_0$ 的双流动作专家架构与 OpenVLA 的词表离散头架构）中，为什么将 `300M` 轻量动作专家与 `3B` 视觉语言主干解耦能显著提升机器人的闭环控制频率？**
   - **参考答案**：单一 `7B/3B` 稠密主干若逐步自回归生成动作 Token，每吐出一个关节动作都要对数十亿参数做完整矩阵乘法，边缘端控制频率通常仅数赫兹；而双流架构只需在收到新相机帧时运行一次大主干并缓存视觉语言 KV，后续高频动作块生成或流匹配去噪迭代仅激活 `300M` 窄宽度的动作专家权重，单步算力与访存量骤降一个数量级，从而支撑 `50 Hz` 实时平滑控制。

---

## 参考与来源

- [Vaswani et al. (2017) — Attention Is All You Need](https://arxiv.org/abs/1706.03762)
- [He et al. (2016) — Deep Residual Learning for Image Recognition](https://arxiv.org/abs/1512.03385)
- [Zhang & Sennrich (2019) — Root Mean Square Layer Normalization (RMSNorm)](https://arxiv.org/abs/1910.07467)
- [Xiong et al. (2020) — On Layer Normalization in the Transformer Architecture (Pre-LN vs Post-LN)](https://arxiv.org/abs/2002.04745)
- [Shazeer (2020) — GLU Variants Improve Transformer (SwiGLU)](https://arxiv.org/abs/2002.05202)
- [Kim et al. (2024) — OpenVLA: An Open-Source Vision-Language-Action Model](https://arxiv.org/abs/2406.09246)
- [Black et al. (2024) — $\pi_0$: A Vision-Language-Action Flow Model for General Robot Control](https://arxiv.org/abs/2410.24164)
