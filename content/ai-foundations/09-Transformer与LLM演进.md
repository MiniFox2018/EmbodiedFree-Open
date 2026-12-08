# 09 · Transformer 与 LLM 演进：从注意力瓶颈到具身多模态大模型

> **学习目标**：从零剖析早期 Seq2Seq 固定向量信息瓶颈如何催生缩放点积自注意力（Scaled Dot-Product Attention），掌握除以 $\sqrt{d_k}$ 的方差守恒证明、位置编码（从正弦编码到旋转位置编码 RoPE）及 Encoder / Decoder / Encoder-Decoder 三大范式分化；贯通 ViT 视觉图像块序列化、Chinchilla 计算最优缩放定律（Scaling Laws）、指令微调（SFT）与对齐算法（DPO / PPO / GRPO）的方法边界，最终掌握从视觉语言模型（VLM）到具身视觉-语言-动作原生模型（VLA）的多模态 Token 拼接与形状推演。

> **前置建议**：建议先掌握矩阵乘法、Softmax 归一化、残差连接与循环网络基础，可参考 [01 · 线性代数与矩阵微积分](./01-线性代数与矩阵微积分.md)、[07 · 深度学习基础](./07-深度学习基础.md) 与 [08 · CNN、RNN 与表征学习](./08-CNN-RNN与表征学习.md)；底层算子与大模型全栈实现可接续 [注意力机制与Transformer](./深度学习专题/04-注意力机制与Transformer.md) 与 [01 · 大语言模型整体框架与具身序列生成范式](../llm-foundations/01-整体框架.md)。

---

## 1. 从 Seq2Seq 针眼瓶颈到缩放点积自注意力

### 1.1 历史矛盾：为什么必须推倒“单向量压缩”与“串行递归”两堵墙？

在 2014～2016 年的早期序列到序列（Seq2Seq）神经机器翻译与指令解析架构中，系统由两个循环网络串联而成：**编码器（Encoder RNN）**从头到尾逐词读入输入序列 $(x_1, \dots, x_T)$，将整段话的全部信息死死挤压进最后一个时间步的定长隐藏向量 $h_T \in \mathbb{R}^d$；随后**解码器（Decoder RNN）**仅凭这一个孤立的 $h_T$，逐词吐出目标序列。

这套设计很快暴露了致命的**「针眼信息瓶颈（Information Bottleneck）」**：无论输入是一句 5 个词的短指令，还是一篇 2,000 词的机器人故障维修手册，编码器都必须把所有细节塞进同一个几百维的向量里，前文细节在长途递推中被迅速冲刷殆尽。为此，Bahdanau 与 Luong 等人引入了**交叉注意力机制（Attention）**——允许解码器每生成一个新词时，动态回头查阅编码器所有历史位置 $(h_1, \dots, h_T)$ 的加权组合，按需聚焦关键证据。

2017 年，Vaswani 等人在划时代论文 *Attention Is All You Need* 中提出了一个彻底颠覆深度学习版图的追问：**既然注意力已经能直接跨越任意距离提取信息，我们为什么还要保留拖慢训练并行度的串行 RNN 骨架？** 彻底抛弃递归、纯粹依靠**自注意力（Self-Attention）**构建的 **Transformer** 由此诞生，一举带来两项根本性跃迁：

1. **任意两位置交互路径缩短为常数 $O(1)$**：第 $1$ 个词与第 $10{,}000$ 个词在单层之内直接内积对话，不再经过上万次矩阵连乘损耗；
2. **训练期全序列高度矩阵并行**：已知完整训练样本时，所有时间步的查询可以打包成一个大矩阵一次性交由 GPU Tensor Core 并行算出，彻底释放了现代算力集群的吞吐潜能。

### 1.2 缩放点积注意力推导：软性哈希检索与 $\sqrt{d_k}$ 的方差证明

理解自注意力最精准的心智模型是**「图书馆软性键值检索（Differentiable Fuzzy Lookup）」**。在普通 Python 字典 `dict[query]` 中，查询必须与某个键 `key` 100% 精确相等，才能取出唯一对应的 `value`；而在自注意力中，序列里的每一个词元同时扮演三重角色——经三个可学习投影矩阵 $W_Q, W_K, W_V$ 分别化身为：

- **查询向量 $Q$（Query，长度 $d_k$）**：“我当前正需要寻找什么特征？”（例如动词 `"拧紧"` 正在寻找它的宾语受力件）；
- **键向量 $K$（Key，长度 $d_k$）**：“我身上贴着什么检索标签供别人匹配？”（例如名词 `"六角螺栓"` 亮出机械紧固件标签）；
- **值向量 $V$（Value，长度 $d_v$）**：“一旦我被选中，我向对方输送什么实质语义内容？”

给定长度为 $N$ 的序列投影矩阵 $Q \in \mathbb{R}^{N \times d_k}$、$K \in \mathbb{R}^{N \times d_k}$、$V \in \mathbb{R}^{N \times d_v}$ 以及可选的掩码矩阵 $M \in \{0, -\infty\}^{N \times N}$，**缩放点积注意力（Scaled Dot-Product Attention）**定义为：

$$\operatorname{Attention}(Q, K, V) = \operatorname{Softmax}\!\left(\frac{Q K^\top + M}{\sqrt{d_k}}\right) V$$

初学者看到这个公式时，最容易放过却最关键的数学追问是：**为什么要除以根号下键向量维度 $\sqrt{d_k}$？不除会出什么事？**

让我们用基础概率论算一笔二阶矩账：假设查询向量 $q \in \mathbb{R}^{d_k}$ 与键向量 $k \in \mathbb{R}^{d_k}$ 的各个分量相互独立，且均经过归一化满足零均值、单位方差（$\mathbb{E}[q_j] = \mathbb{E}[k_j] = 0$，$\operatorname{Var}(q_j) = \operatorname{Var}(k_j) = 1$）。考察它们的内积打分 $s = q^\top k = \sum_{j=1}^{d_k} q_j k_j$：

$$\mathbb{E}[s] = \sum_{j=1}^{d_k} \mathbb{E}[q_j]\mathbb{E}[k_j] = 0, \qquad \operatorname{Var}(s) = \sum_{j=1}^{d_k} \operatorname{Var}(q_j k_j) = \sum_{j=1}^{d_k} 1 \times 1 = d_k$$

真相水落石出！内积和的方差等于 $d_k$，即**标准差随维度增长膨胀为 $\sqrt{d_k}$**！在现代大模型中单头维度常取 $d_k = 128$，如果不缩放，内积打分会剧烈摆动在 $\pm 11.3$ 甚至 $\pm 30$ 附近；一旦送入指数函数 $\operatorname{Softmax}$，最大值独占 `0.99999` 概率、其余位置全军覆没为 `0.00000`——此时 Softmax 雅可比导数 $\operatorname{diag}(p) - p p^\top$ 几乎全零，**注意力层在训练第 1 步就会因极端饱和而锁死梯度**！除以 $\sqrt{d_k}$ 恰恰将打分方差精准拉回 $\frac{d_k}{(\sqrt{d_k})^2} = 1$。

### 1.3 `3x2` 因果注意力手算与平方复杂度边界

我们亲手算一个含 $N = 3$ 个词元、维度 $d_k = d_v = 2$（故 $\sqrt{d_k} = \sqrt{2} \approx 1.4142$）的**因果掩码自注意力（Causal Self-Attention）**例子。设：

$$Q = K = \begin{bmatrix} 1 & 0 \\ 0 & 1 \\ 1 & 1 \end{bmatrix}, \qquad V = \begin{bmatrix} 10 & 0 \\ 0 & 20 \\ 30 & 30 \end{bmatrix}, \qquad M = \begin{bmatrix} 0 & -\infty & -\infty \\ 0 & 0 & -\infty \\ 0 & 0 & 0 \end{bmatrix}$$

1. **算内积矩阵 $Q K^\top$**：第 0 行 $[1, 0, 1]$，第 1 行 $[0, 1, 1]$，第 2 行 $[1, 1, 2]$。
2. **除以 $\sqrt{2}$ 并叠加下三角因果掩码 $M$**（上三角 $-\infty$ 阻止过去位置偷看未来词，因为 $e^{-\infty} = 0$）：
   - 第 0 行：$[0.7071, -\infty, -\infty] \xrightarrow{\operatorname{Softmax}} [1, \; 0, \; 0]$，仅吸收自身 $V_0 = [10, 0]$；
   - 第 1 行：$[0, 0.7071, -\infty] \xrightarrow{\operatorname{Softmax}} \left[\frac{1}{1 + e^{0.7071}}, \frac{e^{0.7071}}{1 + e^{0.7071}}, 0\right] \approx [0.3302, \; 0.6698, \; 0]$，加权融合 $V_0, V_1$ 输出 $[3.3024, \; 13.3952]$；
   - 第 2 行：$[0.7071, 0.7071, 1.4142] \xrightarrow{\operatorname{Softmax}} [0.2483, \; 0.2483, \; 0.5035]$，融合前三步输出 $[17.5872, \; 20.0698]$。

### 1.4 多头注意力（MHA）子空间并行与两阶段推理（Prefill vs Decode）

如果整层只算一组 $Q, K, V$，每个词一次只能把注意力聚光灯打向单一语义维度。为此，Transformer 将模型总隐维 $d_{\text{model}}$ 均匀切分为 $H$ 个独立的头（每头维度 $d_k = d_v = d_{\text{model}} / H$），并行执行 $H$ 组注意力后再沿特征维拼接并右乘输出融合矩阵 $W_O \in \mathbb{R}^{d_{\text{model}} \times d_{\text{model}}}$：

$$\operatorname{MHA}(X) = \operatorname{Concat}\bigl(\text{head}_1, \dots, \text{head}_H\bigr) W_O, \qquad \text{head}_h = \operatorname{Attention}\bigl(X W_Q^{(h)}, \, X W_K^{(h)}, \, X W_V^{(h)}\bigr)$$

这里藏着一个极精妙的工程等式：**拆分成 $H$ 个头完全不会增加一分一毫的总参数量！** 因为 $H$ 个形状为 $(d_{\text{model}}, d_{\text{model}}/H)$ 的小矩阵横向拼起来，恰好就是单个 $(d_{\text{model}}, d_{\text{model}})$ 大矩阵——总参数恒为 $4 d_{\text{model}}^2$（对应 $Q, K, V, O$ 四个投影），却白赚了 $H$ 组正交分工的注意视角（如第 1 头盯动词宾语、第 2 头盯空间坐标、第 3 头盯邻近时间步）。

同时请牢记自注意力的复杂度与推理两阶段分野：

- **预填充阶段（Prefill，计算密集型 Compute-Bound）**：一次性并行处理长度为 $N$ 的输入提示词或视觉图像块，需构建完整的 $N \times N$ 打分矩阵，计算量呈二次方 `O(N^2 d)` 增长——当上下文拉长至数万帧高清视频流时，$N^2$ 是算力与激活显存的头号瓶颈。
- **自回归解码阶段（Decode，访存带宽受限 Memory-Bound）**：由于因果掩码保证了历史位置的 $K, V$ 向量永不随新词改变，系统将所有已算出的历史键值存入显存（**KV Cache**）。此后每吐出 $1$ 个新词，只需算当前单行查询 $q_{\text{new}} \in \mathbb{R}^{1 \times d_k}$ 与缓存矩阵的内积，单步计算量降至线性 `O(N d)`，但每一毫秒都必须把整套数十 GB 权重与不断膨胀的 KV Cache 从高带宽显存（HBM）搬进计算单元！

---

## 2. 位置编码与三大架构范式分化（Encoder / Decoder / Seq2Seq）

### 2.1 置换等变盲区与旋转位置编码（RoPE）的几何巧思

仔细审视公式 $\operatorname{Softmax}(Q K^\top / \sqrt{d_k}) V$：如果你把输入序列里的第 $1$ 个词和第 $3$ 个词对调位置（即 `"机器人 避开 人类"` 变成 `"人类 避开 机器人"`），输出矩阵仅仅是跟着对调第 $1$ 行和第 $3$ 行，每个词内部聚合的向量值丝毫未变！换言之，**裸自注意力是一个天生“语序色盲”的无序集合算子（置换等变 Permutation Equivariant）**。

为了给注意力装上时间与空间刻度尺，位置表示经历了清晰的三代演进。原始 Transformer 首先提出了无需训练参数的**多频正弦绝对位置编码（Sinusoidal Position Encoding）**，像一个同时装有秒针、分针与时针的多指针机械表盘，直接加在底层词嵌入上（$x_m + PE_m$）：

$$PE_{(m, 2i)} = \sin\!\left(\frac{m}{10000^{2i / d_{\text{model}}}}\right), \qquad PE_{(m, 2i+1)} = \cos\!\left(\frac{m}{10000^{2i / d_{\text{model}}}}\right)$$

低维度下标 $i \approx 0$ 波长仅为 $2\pi$，像飞速旋转的**秒针**精准区分相邻词；高维度下标 $i \to d_{\text{model}}/2$ 波长长达 $2\pi \times 10000$，像缓慢移动的**时针**标记长篇章宏观位置。随后的演进分为两条脉络：

- **相对位置偏置（ALiBi / T5 Relative Bias）**：克服绝对位置相加在深层被稀释及超出训练长度 $L_{\max}$ 后外推骤降的缺点，改为直接在注意力打分矩阵 $Q K^\top$ 上减去与词间距 $|m - n|$ 成正比的偏置。
- **旋转位置编码（Rotary Position Embedding, RoPE）**：当今主流大模型（Llama、Qwen、DeepSeek 及主流 VLA 骨干）的标配！它继承了正弦编码的多频时钟角速度 $\theta_i = 10000^{-2i / d}$，却把“加法注入”革新为**“正交乘法旋转”**——根据位置下标 $m$ 将查询和键的每两个相邻维度当作二维平面向量旋转角度 $m\theta_i$！定义二维正交旋转矩阵 $R_\theta(m) = \begin{bmatrix} \cos m\theta & -\sin m\theta \\ \sin m\theta & \cos m\theta \end{bmatrix}$，当位置 $m$ 的查询与位置 $n$ 的键做内积时，由正交矩阵性质 $R_\theta(m)^\top R_\theta(n) = R_\theta(n - m)$：

$$\bigl(R_\theta(m) q\bigr)^\top \bigl(R_\theta(n) k\bigr) = q^\top R_\theta(m)^\top R_\theta(n) k = q^\top R_\theta(n - m) k$$

给各自乘上绝对位置旋转矩阵后，两者的点积结果竟然**只取决于相对位置差 $(n - m)$**，同时严格保持向量模长不变！下面用 NumPy 同步核验 `3x2` 因果注意力手算结果与 RoPE 相对距离平移不变性：

```python
import numpy as np

# 1. 验证 3x2 因果掩码缩放点积注意力手算结果
Q = np.array([[1.0, 0.0], [0.0, 1.0], [1.0, 1.0]])
K = Q.copy()
V = np.array([[10.0, 0.0], [0.0, 20.0], [30.0, 30.0]])

scores = (Q @ K.T) / np.sqrt(Q.shape[1]) + np.triu(np.full((3, 3), -np.inf), k=1)
shifted = scores - np.max(scores, axis=-1, keepdims=True)
attn_w = np.exp(shifted) / np.sum(np.exp(shifted), axis=-1, keepdims=True)
print("因果注意力权重矩阵:\n", np.round(attn_w, 4))
print("因果注意力输出:\n", np.round(attn_w @ V, 4))


# 2. 验证 RoPE 旋转位置编码的相对距离严格不变性：<R(m)q, R(n)k> 仅取决于 (n - m)
def apply_rope_2d(vec: np.ndarray, pos: int, theta: float = 0.5) -> np.ndarray:
    c, s = np.cos(pos * theta), np.sin(pos * theta)
    return np.array([[c, -s], [s, c]]) @ vec


q_v, k_v = np.array([1.2, -0.7]), np.array([0.4, 0.9])
dot_5_8 = apply_rope_2d(q_v, 5) @ apply_rope_2d(k_v, 8)      # 相对间距 = +3
dot_12_15 = apply_rope_2d(q_v, 12) @ apply_rope_2d(k_v, 15)  # 相对间距同样 = +3
print(f"RoPE 内积 (m=5, n=8): {dot_5_8:.6f} | 平移后 (m=12, n=15): {dot_12_15:.6f}")
```

运行输出：

```text
因果注意力权重矩阵:
 [[1.     0.     0.    ]
 [0.3302 0.6698 0.    ]
 [0.2483 0.2483 0.5035]]
因果注意力输出:
 [[10.      0.    ]
 [ 3.3024 13.3952]
 [17.5872 20.0698]]
RoPE 内积 (m=5, n=8): -1.367204 | 平移后 (m=12, n=15): -1.367204
```

### 2.2 三大架构路线分化：Encoder、Encoder-Decoder 与 Decoder-only

围绕注意力掩码 $M$ 与模块组合方式，预训练大模型在 2018 年后分化出三条清晰的主干路线：

| 架构范式 | 代表模型家族 | 注意力可见性与核心预训练任务 | 当代工业与具身智能核心定位 |
| :--- | :--- | :--- | :--- |
| **Encoder-only** | BERT, RoBERTa, SigLIP, DINOv2 | **全双向可见**（$M = 0$）；掩码完形填空（MLM）或对比对齐 | 稠密向量检索（RAG Embedding）、重排序（Rerank）、**多模态视觉编码塔** |
| **Encoder-Decoder** | 原版 Transformer, T5, BART, Whisper | 输入端双向编码 + 交叉注意力 + 输出端生成；去噪重构（Seq2Seq） | 语音识别、机器翻译、**机器人并行动作块策略（如 ACT 一次输出 100 步轨迹）** |
| **Decoder-only** | GPT-1/2/3/4, Llama, Qwen, DeepSeek | **严格下三角因果掩码**；自回归下一词元预测（Next-Token Prediction） | **现代通用 LLM 与主流 VLA 基座绝对主力** |

**为什么 Decoder-only 最终击败其他两条路线统治了通用大模型？** 核心原因有三点：第一，**100% 监督信号利用率**——BERT 随机挖掉 15% 的词做填空，每轮前向只有 15% 的位置产生损失梯度，而 GPT 序列里每一个位置都在预测下一个词，全部 100% Token 参与梯度反传；第二，**统一极简接口催化上下文学习（In-Context Learning）**——预训练与下游推理完全同构，无需挂载特定任务分类头；第三，**KV Cache 增量推理友好**——历史 Token 的键值向量一旦算出便永久冻结缓存，每生成新词只需算最新一列。

### 2.3 现代 Transformer 标准积木解剖：Pre-RMSNorm、SwiGLU 与稀疏 MoE

如果说自注意力负责**“跨位置横向交换信息（Token Mixing）”**，那么紧随其后的前馈网络（Feed-Forward Network, FFN）则负责对每个位置独立执行**“跨特征通道纵向加工与知识存储（Channel Mixing）”**。历经数年大规模消融演化，当今工业级大模型（Llama-3、Qwen、DeepSeek）的单个标准层已经高度收敛为如下 **Pre-Norm 双残差主干公式**：

$$U = X + \operatorname{Attention}\bigl(\operatorname{RMSNorm}(X)\bigr), \qquad Y = U + \operatorname{FFN}_{\text{SwiGLU}}\bigl(\operatorname{RMSNorm}(U)\bigr)$$

与 2017 年原版 Transformer 相比，现代标准块完成了三项决定性外科手术：

- **从 Post-LayerNorm 迁往 Pre-RMSNorm**：原版把归一化放在残差相加*之后*（$Y = \operatorname{LN}(X + F(X))$），深层主干梯度每次都要穿过归一化缩放，训练初期必须依赖漫长的学习率预热（Warmup）否则极易崩盘；现代 **Pre-RMSNorm** 把归一化移进残差支路入口，使恒等主干 $X \to U \to Y$ 从第 1 层直通最后一层畅通无阻！
- **从双矩阵 ReLU FFN 升级为三矩阵门控 SwiGLU**：原版 FFN 用两块矩阵把隐维 $d$ 升维至 $4d$ 再压回 $d$（参数量 $2 \times d \times 4d = 8d^2$）。现代架构改用带 SiLU 软门控逐元素乘法的 **SwiGLU**，为了严守等参数预算，将中间维从 $4d$ 精确缩减三分之一至 $d_{\text{ff}} = \frac{8}{3}d$（例如 $d = 768$ 时 $d_{\text{ff}} = 2048$，三块矩阵总参数恰为 $4{,}718{,}592$，与传统双矩阵分毫不差）。
- **混合专家稀疏化（Mixture-of-Experts, MoE）**：将单一巨型 FFN 拆成 $E$ 个并行专家网络 $\{E_i\}_{i=1}^E$，每个词元经门控路由仅激活打分最高的 `Top-K` 个专家加权求和，使“海量总知识容量”与“轻量单步激活计算”彻底解耦（注意服务器显存仍须常驻全部专家权重）。

将 SwiGLU 门控前馈与稀疏 MoE 路由写为标准独立数学表达式：

$$\operatorname{SwiGLU}(z) = \Bigl(\operatorname{SiLU}(z W_{\text{gate}}) \odot (z W_{\text{up}})\Bigr) W_{\text{down}}, \qquad y_{\text{MoE}} = \sum_{i \in \operatorname{TopK}(g(z))} p_i(z) E_i(z)$$

### 2.4 预训练范式的三次认知跃迁：从专用微调到统一接口

回望 2018 年至今的大模型演进史，真正值得沉淀的不是瞬息万变的刷榜型号，而是人类对“预训练模型究竟如何使用”的三次根本性认知升级：

```text
第一代 (BERT / GPT-1) ：自监督预训练主干 ──▶ 为每个下游任务单独挂载分类头并全参微调
第二代 (T5 / GPT-2)   ：抹平任务专属头 ────▶ 万物皆转为统一序列输入输出 (Text-to-Text)
第三代 (GPT-3 至今)   ：冻结千亿级基座 ────▶ 凭自然语言指令与上下文示例即时切换任意新任务
```

1. **第一阶段 · 预训练—微调范式（BERT / RoBERTa / GPT-1）**：证明了先在海量无标注文本上做掩码恢复或自回归预测，能学到远超人工标注规模的通用语法与事实表征；至今中小体量的 BERT 类双向编码器在毫秒级文本分类、工业意图识别与双塔向量检索（参见第 08 章第 4 节）中依然是最具性价比的方案。
2. **第二阶段 · 统一序列接口（T5 / BART / GPT-2）**：T5 提出了一个直接启发后世指令微调与 VLA 设计的深刻洞见——**不同任务根本不需要异构输出头，完全可以通过自然语言前缀共享同一个序列生成接口**（例如输入 `"翻译为英文: 急停已触发"` 或 `"情感判断: 电机运行平稳"`，输出皆为普通文本序列）。
3. **第三阶段 · 规模涌现与综合配方工程（GPT-3 以后）**：当规模跨越临界点，模型无需梯度更新即可仅凭几条上下文示例适应陌生任务。但历史给出的长期工程结论绝非“参数越大越好”，而是**模型上限同时受制于参数规模、数据广度与纯度、训练算力配比以及后训练对齐配方**。

---

## 3. 万物皆 Token：ViT 视觉序列化与计算最优缩放定律

### 3.1 Vision Transformer（ViT）：把二维图像切成一维“视觉单词”

在 2020 年之前，视觉归 CNN 管、文本归 Transformer 管，跨模态系统不得不拼凑两套完全异构的算子库。Dosovitskiy 等人提出的 **Vision Transformer（ViT）** 证明了一句极简箴言：**“一张图片等价于 $16 \times 16$ 的单词序列”**——无需任何二维卷积，直接把图像切成不重叠的方块（Patch），就能原封不动送进标准 Transformer Encoder！

让我们把 ViT 的切块投影（Patchify）尺寸关系推导得一清二楚。设输入 RGB 相机图像 $I \in \mathbb{R}^{H \times W \times C}$，选定正方形切块边长为 $P$（要求 $H, W$ 均能被 $P$ 整除）：

$$N_{\text{patch}} = \frac{H}{P} \cdot \frac{W}{P}, \qquad d_{\text{patch}} = P^2 \cdot C, \qquad Z_0 = X_{\text{patch}} W_{\text{proj}} + E_{\text{pos}} \in \mathbb{R}^{N_{\text{patch}} \times d_{\text{model}}}$$

拿具身机器人最标准的 $224 \times 224 \times 3$ 腕部相机输入、切块大小 $P = 16$ 手算一遍：

- 纵向切 $224 / 16 = 14$ 刀，横向切 $14$ 刀，整张图变成 $N_{\text{patch}} = 14 \times 14 = \mathbf{196}$ 个视觉词元（Token）；
- 每个小方块含 $16 \times 16 \times 3 = \mathbf{768}$ 个原始像素数值；
- 乘上一个形状为 $(768, d_{\text{model}})$ 的线性投影矩阵 $W_{\text{proj}}$（在数学上完全等价于核大小 $16 \times 16$、步长 $16$ 的无重叠卷积！）并加上二维位置编码 $E_{\text{pos}}$，图像就彻底化身为与文本别无二致的 `(196, d_model)` 向量序列！

**归纳偏置边界对照**：由于 ViT 放弃了 CNN 内置的局部平移等变先验，在只有几千张样本的小数据集上从头训练 ViT 会明显输给 ResNet；但当数据规模跃升至数亿图文对（如 CLIP / SigLIP 预训练），ViT 摆脱局部网格束缚的全局自注意力上限便彻底爆发，成为所有现代多模态大模型的标准“眼睛”。下面用 NumPy 亲眼验证“ViT 线性切块投影严格等价于步长为 $P$ 的二维卷积”以及“漏加位置编码时的拼图乱序盲区”：

```python
import numpy as np

np.random.seed(7)
H, W, C, P, d_m = 8, 8, 3, 4, 6
img = np.random.randn(H, W, C)
W_proj = np.random.randn(P * P * C, d_m)  # 形状 (48, 6)

# 方法 1：ViT 标准切片展平 + 线性矩阵乘法
patches = img.reshape(H // P, P, W // P, P, C).transpose(0, 2, 1, 3, 4).reshape(-1, P * P * C)
tokens_vit = patches @ W_proj             # 得到 4 个视觉词元 (4, 6)

# 方法 2：核大小 4x4、步长 4 的无重叠二维卷积（现代框架实际调用的高效等价算子！）
conv_kernels = W_proj.reshape(P, P, C, d_m)
tokens_conv = np.zeros((H // P, W // P, d_m))
for i in range(H // P):
    for j in range(W // P):
        tokens_conv[i, j] = np.tensordot(img[i * P : (i + 1) * P, j * P : (j + 1) * P], conv_kernels, axes=3)

print("ViT 视觉词元形状:", tokens_vit.shape)
print(f"线性切块 vs 步长-P 卷积最大数值差: {np.max(np.abs(tokens_vit - tokens_conv.reshape(-1, d_m))):.2e}")

# 验证无位置编码时的置换等变盲区：把 4 块拼图彻底打乱顺序 [3, 1, 0, 2]，自注意力内部聚合值分毫不变！
perm = np.array([3, 1, 0, 2])
att_orig = np.exp(tokens_vit @ tokens_vit.T / np.sqrt(d_m))
out_orig = (att_orig / att_orig.sum(axis=-1, keepdims=True)) @ tokens_vit

q_shuf = tokens_vit[perm]
att_shuf = np.exp(q_shuf @ q_shuf.T / np.sqrt(d_m))
out_shuf = (att_shuf / att_shuf.sum(axis=-1, keepdims=True)) @ q_shuf
print(f"漏加位置编码时打乱图像块前后的置换偏差: {np.max(np.abs(out_orig[perm] - out_shuf)):.2e}")
```

运行输出：

```text
ViT 视觉词元形状: (4, 6)
线性切块 vs 步长-P 卷积最大数值差: 0.00e+00
漏加位置编码时打乱图像块前后的置换偏差: 5.55e-17
```

### 3.2 Scaling Laws 与 Chinchilla 定律：算力预算下的黄金配比

从 GPT-1（1.17 亿参数）、GPT-2（15 亿）到 GPT-3（1750 亿），研究者惊讶地发现：交叉熵测试损失 $L$ 随着模型参数量 $N$、训练词元总数 $D$ 与总浮点算力 $C$ 的跨越增长，在双对数坐标上呈现出跨越七个数量级依然笔直的**幂律下降（Power-Law Scaling）**！

2022 年 DeepMind 提出的 **Chinchilla 计算最优缩放定律** 给出了决定现代预训练工程预算的核心参数方程（其中密集 Transformer 每训练 1 个参数配 1 个 Token 约消耗 $6$ 次浮点运算：前向乘加 $2$ FLOPs + 反向激活与权重求导 $4$ FLOPs，即总算力 $C \approx 6 N D$）：

$$L(N, D) = E + \frac{A}{N^\alpha} + \frac{B}{D^\beta}$$

请看清三项误差的物理分工：$E$ 是自然语言/世界本身不可压缩的固有香农熵下界；$\frac{A}{N^\alpha}$ 是模型容量有限带来的逼近误差；$\frac{B}{D^\beta}$ 是训练数据不足带来的有限样本估计误差。Hoffmann 等人（2022）的参数化拟合给出 $\alpha \approx 0.34$、$\beta \approx 0.28$（在固定总算力预算 $C \approx 6ND$ 下求极小值可得 $N_{\text{opt}} \propto C^{\frac{\beta}{\alpha+\beta}}$、$D_{\text{opt}} \propto C^{\frac{\alpha}{\alpha+\beta}}$），综合该论文三种估计方法得出著名的 **Chinchilla 黄金配比法则**：**计算最优训练要求模型参数量 $N$ 与训练数据量 $D$ 近似等比例同步放大（约各按 $C^{0.5}$ 增长），经验上每个参数大约需要匹配 $D \approx 20 N$ 个高质量训练 Token**（例如训练一个 $30\text{B}$ 模型至少应喂满 $600\text{B}$ Token；盲目把模型撑大却不补足数据只会导致欠训练浪费）。

**现代推理侧修正（Inference-Optimal Over-training）**：Chinchilla 只优化了“训练阶段省钱”，没算“上线后服务十亿次推理的显存账”！因此在工程实践中（如 Llama-3 8B 喂了整整 $15\text{T}$ Token，达 $1{,}875\times$ 参数量），工业界宁可在训练时超额投入算力把小模型“喂到极致”，也要换取边缘端与机器人机载显卡装得下的低延迟小体积权重。

---

## 4. 后训练三级火箭与现代架构十问拆解清单

### 4.1 从“续写机”到“推理体”：ICL、SFT、对齐（DPO / PPO / GRPO）与 CoT

刚完成自回归预训练的基座模型（Base Model）只是一台博学却不懂礼貌指令的“互联网文档续写器”——你问它 `"如何安全重启机械臂？"`，它可能顺手接着续写 `"第二题：如何校准力矩传感器？"`。要让基座蜕变为可控的智能体，需清晰区分四层适配与推理机制（详见 [06 · 微调、指令跟随与偏好优化](../llm-foundations/06-微调-指令跟随与偏好优化.md) 与 [12 · Prompt、PEFT 与量化](./12-Prompt-PEFT与量化.md)）：

1. **上下文学习（In-Context Learning, ICL）**：**零参数更新**，仅在输入 Prompt 里摆放若干示范样例（Few-shot Demonstrations）改变注意力激活流向。Prompt 绝不是随便写句口语，而是推理期的数据分布条件化设计（受样例选择、排列顺序与标签分布显著影响）。
2. **指令微调（Instruction Tuning / SFT）**：收集多任务 `(指令, 示范回答)` 对，通过反向传播实际改写模型权重（或 LoRA 低秩旁路），激发遵循自然语言指令的通用接口。
3. **偏好与强化对齐（严格区分“奖励信号来源”与“优化算法”！）**：切勿把 DPO、PPO、GRPO 笼统混称为“学人类主观喜好”：
   - **PPO（近端策略优化）**是通用强化学习策略梯度算法，最大化奖励同时施加相对参考模型的 KL 散度信赖域惩罚 $\mathbb{E}[r(x,y)] - \beta D_{\text{KL}}(\pi_\theta \| \pi_{\text{ref}})$ 防策略崩塌；其奖励 $r$ 既可来自人类偏好奖励模型（RLHF），也可来自物理仿真器成功信号。
   - **DPO（直接偏好优化）**利用带 KL 约束最优策略与奖励函数的闭式解析解，彻底省去单独训练奖励模型的环节，直接在成对回答（优选 $y_w$ 胜过劣选 $y_l$）上最大化隐式对数概率比边际（温度系数 $\beta > 0$ 控制偏离锚点 $\pi_{\text{ref}}$ 的惩罚力度）。
   - **GRPO（组相对策略优化，源自 DeepSeekMath）**省去了传统 PPO 中占一半显存的价值网络（Critic）：对同一输入 $x$ 并行采样一组 $G$ 个候选轨迹 $\{y_1, \dots, y_G\}$，拿到各自客观可验证奖励 $\{r_1, \dots, r_G\}$（如数学验算、代码单测或机器人仿真抓取成败）后，直接用组内均值与标准差归一化算出相对优势 $\hat{A}_i$。
4. **思维链（Chain-of-Thought, CoT）与测试时计算扩展**：面对多步逻辑或长视野规划，强迫模型在一步之内直接从问题跳到答案超出了固定层数电路的表达深度；通过显式或隐式输出中间分解步骤（及自洽投票 Self-Consistency、从易到难拆解 Least-to-Most），本质是用**测试时额外生成的中间 Token 序列充当外部工作草稿纸**。在现代推理系统中，重点不再是强迫向终端用户暴露冗长的原始思考独白，而是可控的推理 Token 预算与中间状态验证（在具身智能中演化为 **Embodied CoT**：先输出子任务拆解与目标三维边界框，最后吐出电机动作）。

将 DPO 的成对隐式奖励边际损失与 GRPO 的组内无 Critic 相对优势并列对比：

$$\mathcal{L}_{\text{DPO}}(\theta) = -\mathbb{E}\!\left[\ln \sigma\!\left(\beta \ln \frac{\pi_\theta(y_w \mid x)}{\pi_{\text{ref}}(y_w \mid x)} - \beta \ln \frac{\pi_\theta(y_l \mid x)}{\pi_{\text{ref}}(y_l \mid x)}\right)\right], \qquad \hat{A}_i = \frac{r_i - \operatorname{mean}(r_1, \dots, r_G)}{\operatorname{std}(r_1, \dots, r_G) + \varepsilon}$$

为了防止在工程选型时把“改提示词”、“微调权重”与“强化对齐”混作一锅粥，下表以同一个**“机器人安全指令分类与动作规划”**任务为例，一眼厘清三大适配层级的边界（注意 SFT 训练时通常对用户提问区间设损失掩码 `loss_mask = 0`，仅对模型回答/动作区间设 `loss_mask = 1`，使梯度专心拟合条件分布 $P(Y \mid X)$ 而非死记硬背提问句式）：

| 适配方式 | 典型数据形态与规模 | 是否修改模型权重 $\theta$？ | 核心优势与典型失效隐患 |
| :--- | :--- | :--- | :--- |
| **上下文学习 / RAG** | Prompt 内嵌 `3~5` 个示例或实时检索片段 | **否**（权重 100% 冻结） | 零训练成本、知识毫秒级热更新；受上下文窗口截断与检索漏召回限制 |
| **监督微调（SFT / LoRA）** | 成百上千条高质量 `(指令, 专家回答/轨迹)` | **是**（更新全量或低秩旁路） | 固化输出格式与领域动作规范；易过拟合小样本噪声或遗忘通用常识 |
| **偏好 / 强化对齐** | 成对优劣比较 $(y_w \succ y_l)$ 或仿真器成败奖励 | **是**（基于参考策略约束更新） | 雕刻安全拒绝边界、激发多步探索推理；不当奖励易诱发迎合讨好或奖励黑客 |

### 4.2 阅读任意新型大模型架构的工程十问清单

面对层出不穷的新模型发布，永远不要死背型号名词，按以下**十维结构清单**逐项拆解即可看透其完整工程底牌：

1. **拓扑范式与掩码**：纯因果 Decoder-only、双向 Encoder，还是前缀双向加尾部因果的 Prefix-LM？
2. **注意力键值压缩**：标准多头 **MHA**、分组查询 **GQA**（每 $g$ 个查询头共享一组 $K, V$，缓存直降 $g$ 倍）、多查询 **MQA**，还是低秩联合压缩键值缓存的 **MLA**？是否穿插局部滑动窗口注意力？
3. **位置几何表示**：绝对编码、相对偏置，还是 **RoPE** 家族（基频 $\theta_{\text{base}}$ 与长文本外推方案如 YaRN 是什么）？
4. **归一化算子与挂载点**：Pre-Norm 还是 Post-Norm？使用 LayerNorm 还是零均值开销更低的 **RMSNorm**（有否额外加 QK-Norm 稳定大尺度注意力打分）？
5. **前馈网络（FFN）与稀疏度**：激活门控是 GELU 还是 **SwiGLU**？是稠密全激活（Dense），还是路由稀疏激活的 **MoE**（总参数量与单 Token 激活参数量各是多少）？
6. **词表与多模态分词器**：词表大小 $V$ 是多少？图像/音频是走连续投影特征接入，还是经离散向量量化（VQ）压成离散码本 Token？
7. **KV Cache 与长上下文成本**：在目标上下文长度（如 `32K` 或 `128K`）下，单并发 KV Cache 占多少显存？解码吞吐受限于算力还是显存带宽？
8. **预训练算力与数据配方**：参数量与训练 Token 比值是遵循 Chinchilla `1:20`，还是面向端侧部署的超额过训练（`>1:200`）？合成数据与代码/多模态占比如何？
9. **后训练对齐管线**：经历了哪些阶段（SFT 指令微调 $\to$ DPO 离线偏好 $\to$ PPO / GRPO 在线可验证奖励强化）？是否容易诱发迎合偏见（Sycophancy）？
10. **边缘与具身服务接口**：权重量化到 `INT4 / FP8` 后精度损失几何？端到端首字延迟（TTFT）能否满足机器人闭环控制节拍？

下面用一段纯 NumPy 脚本一次性验算 **SwiGLU 等参数守恒、Chinchilla 预算分配、GQA 显存节省以及 DPO / GRPO 对齐梯度方向**：

```python
import numpy as np

# 1. 验证 SwiGLU 将中间维设为 (8/3)*d 时的严格等参数守恒
d = 768
params_std_ffn = 2 * d * (4 * d)
d_swiglu = int((8 / 3) * d)  # 2048
params_swiglu = 3 * d * d_swiglu
print(f"FFN 参数守恒核验 (d={d}) | 传统 4d 双矩阵:{params_std_ffn} | SwiGLU (8/3)d 三矩阵:{params_swiglu}")

# 2. Chinchilla 计算最优预算分配与 GQA 4K 上下文 KV Cache 显存对比
C_budget = 1.2e21
N_opt = np.sqrt(C_budget / (6.0 * 20.0))
print(f"算力预算 {C_budget:.1e} FLOPs -> 最优参数量 N={N_opt/1e9:.2f}B, 最优训练词元 D={20*N_opt/1e9:.1f}B")

L_layers, d_head, seq_len, bytes_fp16 = 32, 128, 4096, 2
kv_mha_mb = 2 * L_layers * 32 * d_head * seq_len * bytes_fp16 / (1024 ** 2)
kv_gqa_mb = 2 * L_layers * 4 * d_head * seq_len * bytes_fp16 / (1024 ** 2)
print(f"单请求 4K KV 显存 | 标准 MHA(32头): {kv_mha_mb:.0f} MB | 分组 GQA(4头): {kv_gqa_mb:.0f} MB")

# 3. 验证 GRPO 组内相对优势 (G=4 次抓取尝试) 与 DPO 隐式偏好边际损失
rewards = np.array([1.0, 1.0, 0.2, 0.0])
adv_grpo = (rewards - rewards.mean()) / (rewards.std() + 1e-8)
margin_dpo = 0.1 * ((-2.0 - (-2.5)) - (-3.5 - (-2.8)))  # beta=0.1, 优选提升0.5, 劣选压低0.7
print("GRPO 组内归一化优势:", np.round(adv_grpo, 4), f"| DPO 损失={np.log1p(np.exp(-margin_dpo)):.4f}")

# 4. 具身 SFT 掩码归约防坑：分母必须除以有效动作/回答词元数 sum(mask)，绝不能除以序列总长！
step_losses = np.array([2.40, 1.90, 2.10, 1.80, 0.45, 0.30, 0.15])  # 前 4 位为观测提示，后 3 位为动作
loss_mask = np.array([0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0])
true_sft = np.sum(step_losses * loss_mask) / np.sum(loss_mask)
diluted_sft = np.mean(step_losses * loss_mask)
print(f"SFT 有效掩码平均 Loss: {true_sft:.4f} | 误除总长被稀释的 Loss: {diluted_sft:.4f}")
```

运行输出：

```text
FFN 参数守恒核验 (d=768) | 传统 4d 双矩阵:4718592 | SwiGLU (8/3)d 三矩阵:4718592
算力预算 1.2e+21 FLOPs -> 最优参数量 N=3.16B, 最优训练词元 D=63.2B
单请求 4K KV 显存 | 标准 MHA(32头): 2048 MB | 分组 GQA(4头): 256 MB
GRPO 组内归一化优势: [ 0.9879  0.9879 -0.7683 -1.2074] | DPO 损失=0.6349
SFT 有效掩码平均 Loss: 0.3000 | 误除总长被稀释的 Loss: 0.1286
```

请特别留意最后一行代码揭示的工业级隐蔽 Bug：在 VLA 微调中，前缀往往有数百个视觉与指令 Token（`loss_mask = 0`），而末尾动作仅有 `7` 个 Token（`loss_mask = 1`）。求平均损失时分母必须写 `np.sum(loss_mask)`；一旦误写成对整条数组直接 `np.mean(...)`，梯度幅值就会随着视觉分辨率提高而被无端稀释几十倍！

---

## 5. 从 VLM 到具身原生 VLA：多模态序列拼接与形状推演微核

### 5.1 演进终局：视觉语言模型（VLM）如何长出物理世界的“双手”（VLA）？

当 ViT 打通了像素到 Token 的桥梁、LLM 具备了强大的常识与规划能力后，人工智能迎来了向物理具身世界合流的三步跳（详见 [多模态学习](./感知与多模态专题/03-多模态学习.md) 与 [VLA 基础模型：$\pi_0$ 与 OpenVLA](../embodied-core/15-VLA-Foundation-Models-OpenVLA-Pi0-RTC.md)）：

```text
纯文本 LLM  ：                  [文本指令 Tokens] ──▶ Transformer ──▶ [文本回答 Tokens]
视觉语言 VLM ：[ViT 视觉 Tokens] + [文本指令 Tokens] ──▶ Transformer ──▶ [场景问答 / 坐标文本]
具身动作 VLA ：[多视角视觉] + [语言指令] + [本体关节角] ──▶ Transformer ──▶ [机器人连续控制动作！]
```

以 **RT-2**、**OpenVLA** 与 **$\pi_0$** 为代表的**视觉-语言-动作大模型（Vision-Language-Action, VLA）**，核心洞见在于**把异构传感器输入与物理电机控制全部拉平进同一个 $d_{\text{model}}$ 维度的多模态 Token 序列**：

1. **多视角视觉编码与连接器（Connector）演进**：全局第三视角相机与腕部特写相机的 RGB 图各自经预训练 ViT（如 SigLIP 或双骨干融合 SigLIP + DINOv2，兼顾语义与细粒度几何）切块提取出 $196$ 个视觉 Token。连接器（负责将视觉特征桥接到语言空间）经历了明显的“由繁入简”演进：
   - **早期重型桥接（Q-Former / Cross-Attention）**：用一组可学习查询向量将任意多张图片强制瓶颈压缩为固定的 $32$ 或 $64$ 个 Token，虽省算力但易丢失精细抓取坐标；
   - **现代极简主流（2x2 Pixel Shuffle + 双层 MLP 投影）**：直接把相邻 $2 \times 2$ 网格的四个视觉块在通道维拼合（长度减为四分之一，如 $196 \to 49$，空间拓扑零丢失！），再经两层线性 GELU 投影器对齐到语言主干维度 $d_{\text{model}}$。
2. **语言与本体状态嵌入**：自然语言指令（如 `"把红色马克杯放进水槽"`）通过词表查表映射为 `(N_txt, d_model)`；当前机械臂关节角与夹爪开合度 $q \in \mathbb{R}^8$ 经轻量线性层投影为 $1$ 个**本体状态 Token** `(1, d_model)`。
3. **两条主流动作解码路线**：
   - **路线 A · 离散动作词元化（RT-2 / OpenVLA）**：将机械臂 7 自由度末端增量 $(\Delta x, \Delta y, \Delta z, \Delta\text{roll}, \Delta\text{pitch}, \Delta\text{yaw}, \text{gripper}) \in [-1, 1]^7$ 的每一维均匀划分为 $256$ 个离散区间（Bin），直接占用大语言模型词表最末尾的 $256$ 个冷门 Token ID（如 `32000..32255`），像吐文字一样自回归吐出 $7$ 个动作词元！优势是零改动复用整套 LLM 训练基础设施；局限是分箱存在 $\frac{1}{255} \approx 0.00392$ 的量化台阶且单步自回归频率较低（约 `5~10 Hz`）。
   - **路线 B · 连续流匹配动作块专家（$\pi_0$ / Action Expert）**：前半段复用 VLM 的多模态 KV Cache 理解图文语境，后半段外挂轻量级连续动作专家模块，通过流匹配（Flow Matching）一次性并行去噪生成未来 $H = 50$ 步平滑连续关节轨迹，轻松驱动 `50 Hz` 高动态双臂灵巧操作！

下表横向对比了当前具身大模型三大主流动作输出接口的物理与计算权衡：

| 动作输出范式 | 代表架构 | 连续平滑度与量化误差 | 多峰绕障表达力 | 机载闭环控制频率 |
| :--- | :--- | :--- | :--- | :--- |
| **离散分箱自回归 Token** | RT-2, OpenVLA | 存在 $\pm \frac{1}{255}$ 离散台阶 | 强（分类交叉熵天然支持多峰分布） | 偏低（逐维串行解码，约 `3~10 Hz`） |
| **并行回归动作块 + CVAE** | ACT | 连续平滑，无量化锯齿 | 中（依赖潜变量高斯先验覆盖多模态） | 高（一次前向吐出整块轨迹，达 `50 Hz`） |
| **VLM 前缀 + 流匹配动作专家** | $\pi_0$, Diffusion-VLA | **极高**（任意精度连续向量场积分） | **极强**（精确建模复杂分叉轨迹流形） | **高**（缓存 VLM 前缀后轻量多步积分，达 `50 Hz`） |

### 5.2 可复现纯 NumPy 微核：VLA 四模态拼接、混合掩码与动作分箱全链路推演

写多模态具身代码最怕“张量轴对不上”或“注意力掩码漏了未来信息”。下面我们用纯 NumPy 完整走通一条工业级 VLA 训练前向微核：将**双路 $224\times 224$ 相机图 + $10$ 词语言指令 + $8$ 维本体关节状态 + $7$ 维量化动作**拼成统一序列，构造 **Prefix-LM 混合掩码（前缀双向互看、动作严格因果）** 穿过 Pre-RMSNorm 注意力层，并校验 256 分箱反量化误差上界：

```python
import numpy as np

np.random.seed(42)
B, d_model, P = 2, 64, 16  # 批量 B=2，模型隐维 d_model=64，ViT 切块边长 P=16


def patchify_and_project(img: np.ndarray, W_proj: np.ndarray) -> np.ndarray:
    """ViT 16x16 切块 + 2x2 空间合并压缩：(B, 224, 224, 3) -> (B, 49, d_model)。"""
    b, h, w, c = img.shape
    gh, gw = h // P, w // P  # 14 x 14 = 196 个原始块
    patches = img.reshape(b, gh, P, gw, P, c).transpose(0, 1, 3, 2, 4, 5).reshape(b, gh, gw, P * P * c)
    merged = patches.reshape(b, gh // 2, 2, gw // 2, 2, P * P * c).transpose(0, 1, 3, 2, 4, 5)
    return merged.reshape(b, (gh // 2) * (gw // 2), 4 * P * P * c) @ W_proj


# 1. 编码四类异构模态输入，全部对齐到同一隐空间维度 d_model = 64
W_vis = np.random.randn(4 * P * P * 3, d_model) / np.sqrt(4 * P * P * 3)
tok_front = patchify_and_project(np.random.uniform(0, 1, (B, 224, 224, 3)), W_vis)  # (2, 49, 64)
tok_wrist = patchify_and_project(np.random.uniform(0, 1, (B, 224, 224, 3)), W_vis)  # (2, 49, 64)

vocab_size = 32256  # 0..31999 为文本词表；32000..32255 专用于 256 级离散动作分箱
E_vocab = np.random.randn(vocab_size, d_model) * 0.02
tok_text = E_vocab[np.random.randint(0, 32000, size=(B, 10))]                       # (2, 10, 64)
W_prop = np.random.randn(8, d_model) / np.sqrt(8)
tok_prop = (np.random.uniform(-1, 1, (B, 8)) @ W_prop)[:, None, :]                  # (2, 1, 64)

# 2. 将归一化在 [-1, 1] 的 7 自由度机械臂动作量化为专属词表 Token ID
act_gt = np.array([
    [0.05, -0.02, 0.10, 0.00, 0.15, -0.08, 1.00],
    [-0.04, 0.08, -0.05, 0.02, -0.10, 0.04, -1.00],
])
act_bins = np.clip(np.round((act_gt + 1.0) * 0.5 * 255.0).astype(int), 0, 255)
act_ids = 32000 + act_bins
tok_act = E_vocab[act_ids]                                                          # (2, 7, 64)

# 3. 沿序列轴拼接：[全局视觉(49) | 腕部视觉(49) | 文本(10) | 本体(1) | 动作(7)] -> 总长 116
X_vla = np.concatenate([tok_front, tok_wrist, tok_text, tok_prop, tok_act], axis=1)
N_pre, N_act = 49 + 49 + 10 + 1, 7
N_tot = N_pre + N_act

# 4. 构造 Prefix-LM 混合掩码：109 个观测指令前缀双向互看，7 个动作词元严格下三角因果
mask_vla = np.full((N_tot, N_tot), -np.inf)
mask_vla[:, :N_pre] = 0.0
mask_vla[N_pre:, N_pre:] = np.triu(np.full((N_act, N_act), -np.inf), k=1)

# 5. 执行 Pre-RMSNorm + 多模态掩码自注意力 + 残差，并截取移位预测槽投影至 256 动作分箱
X_norm = X_vla / np.sqrt(np.mean(X_vla ** 2, axis=-1, keepdims=True) + 1e-6)
Wq, Wk, Wv, Wo = [np.random.randn(d_model, d_model) / np.sqrt(d_model) for _ in range(4)]
Q, K, V = X_norm @ Wq, X_norm @ Wk, X_norm @ Wv
scores = (Q @ K.transpose(0, 2, 1)) / np.sqrt(d_model) + mask_vla[None, :, :]
scores -= np.max(scores, axis=-1, keepdims=True)
attn = np.exp(scores) / np.sum(np.exp(scores), axis=-1, keepdims=True)
H_out = X_vla + (attn @ V) @ Wo
act_logits = H_out[:, N_pre - 1 : N_tot - 1, :] @ E_vocab[32000:].T                 # (2, 7, 256)

act_decoded = (act_bins / 255.0) * 2.0 - 1.0
quant_err = np.max(np.abs(act_decoded - act_gt))
print(f"各模态形状 | 全局图:{tok_front.shape} 腕部图:{tok_wrist.shape} 文本:{tok_text.shape} 本体:{tok_prop.shape} 动作:{tok_act.shape}")
print(f"统一序列 X_vla: {X_vla.shape} | 输出隐状态 H_out: {H_out.shape} | 动作预测头 act_logits: {act_logits.shape}")
print(f"掩码核验 | 视觉<->文本互看:{mask_vla[0, 102] == 0.0} | 前缀偷看动作:{not np.isneginf(mask_vla[50, N_pre])} | 动作步2看步5:{not np.isneginf(mask_vla[N_pre+2, N_pre+5])}")
print(f"样本 0 量化动作 Token ID: {act_ids[0].tolist()} | 256 分箱最大反量化误差: {quant_err:.5f}")
```

运行输出：

```text
各模态形状 | 全局图:(2, 49, 64) 腕部图:(2, 49, 64) 文本:(2, 10, 64) 本体:(2, 1, 64) 动作:(2, 7, 64)
统一序列 X_vla: (2, 116, 64) | 输出隐状态 H_out: (2, 116, 64) | 动作预测头 act_logits: (2, 7, 256)
掩码核验 | 视觉<->文本互看:True | 前缀偷看动作:False | 动作步2看步5:False
样本 0 量化动作 Token ID: [32134, 32125, 32140, 32128, 32147, 32117, 32255] | 256 分箱最大反量化误差: 0.00392
```

仔细品味倒数第四行的切片 `H_out[:, N_pre - 1 : N_tot - 1, :]`：第 `108` 号位置（即观测前缀的最后一个本体状态 Token）负责预测第 $1$ 个动作分量 $\Delta x$，第 `109` 号位置（刚填入的 $\Delta x$）预测第 $2$ 个动作分量 $\Delta y$……直至第 `114` 号位置预测夹爪开合！这就是自回归大模型驱动真实机械臂最核心的张量齿轮咬合方式。

---

## 6. 具身连接点：从本章通往机器人技术栈

- **缩放点积注意力与 RoPE → 从零手写大模型内核**：欲逐行实现多头因果注意力、KV Cache 增量步进、BPE 分词与预训练循环，请直接进入姐妹赛道 [03 · Attention 机制](../llm-foundations/03-Attention机制.md) 与 [Transformer实现与训练实践](./深度学习专题/19-Transformer实现与训练实践.md)。
- **Encoder-Decoder 架构 → 动作分块模仿策略（ACT）**：在 [模仿学习：ACT 与 Diffusion Policy](../embodied-core/14-Visuomotor-Imitation-ACT-and-Diffusion.md) 中，ALOHA 双臂机器人正是采用 Transformer Encoder 融合多相机与关节特征，再由 Transformer Decoder 用一组固定位置查询一次性并行解码整整 $100$ 步动作块，抑制单步累积漂移。
- **VLM 多模态对齐与 Prefix-LM → 通用具身基座（OpenVLA / $\pi_0$）**：本章第 5 节推演的视觉 Patch 压缩、混合注意力掩码与离散动作分箱 vs 连续流匹配头，正是 [视觉编码与语言接入实践](./感知与多模态专题/16-视觉编码与语言接入实践.md) 与 [VLA 基础模型：$\pi_0$ 与 OpenVLA](../embodied-core/15-VLA-Foundation-Models-OpenVLA-Pi0-RTC.md) 的核心架构骨架；而将数十亿参数 VLA 压缩部署上机则依赖 [LLM 工程实践](../llm-engineering/01-开源模型工程全流程.md)。

---

## 7. 常见误区

- **误以为自注意力天生知道词或图像块的先后位置**：点积注意力对输入排列具有严格置换等变性，一旦漏加位置编码（如二维 ViT 位置嵌入或 RoPE），模型会把图像看成一袋打碎拼图的无序色块。
- **把“在 Prompt 里塞入参考文档（RAG / 上下文学习）”等同于“微调改变了模型记忆”**：上下文学习仅在当前请求的 KV 激活张量上做条件推理，请求一结束显存即释放，模型权重参数分毫未改。
- **混淆对齐训练中的“数据奖励来源”与“优化算法”，认为 DPO / PPO / GRPO 全是拟合主观偏好**：DPO 直接优化成对偏好数据，而 PPO 和 GRPO 是强化学习策略优化器——当奖励函数换作物理仿真到达判定或代码单元测试时，它们优化的就是硬核客观物理/逻辑正确性。
- **盲目迷信“参数量越大越强”，忽视数据配比与机载推理带宽**：违反 Chinchilla 配比的大而欠训练模型不仅泛化低效，还会因庞大的权重搬运与 KV Cache 拖垮机器人端侧 `50 Hz` 实时闭环控制频率。

---

## 小结

- Transformer 利用缩放点积自注意力 $\operatorname{Softmax}(QK^\top / \sqrt{d_k})V$ 将序列任意两位置的交互路径缩短为 $O(1)$ 并实现训练期全序列矩阵并行（其中除以 $\sqrt{d_k}$ 保证了内积打分单位方差，防止 Softmax 饱和梯度消失），同时必须借助 RoPE 等位置编码显式注入相对顺序几何。
- 架构演化分化为双向理解的 Encoder（BERT / ViT 视觉塔）、序列转换的 Encoder-Decoder（T5 / ACT 动作块）与主导通用生成及 KV Cache 推理的因果 Decoder-only（GPT / Llama / Qwen）；模型能力受参数规模、Token 预算与计算配比（Scaling Laws）共同约束。
- 从纯文本基座经指令微调（SFT）、对齐（DPO / PPO / GRPO）与思维链（CoT），再到将相机 Patch、语言指令与本体关节统一编码进同一多模态序列的 **VLA 原生模型**，Transformer 已成为连接互联网语义常识与物理世界灵巧操控的通用计算底座。

---

## 练习与参考答案

1. **在缩放点积注意力中，假设单头维度 $d_k = 64$，查询与键各分量独立同分布于标准正态 $\mathcal{N}(0, 1)$。如果不除以 $\sqrt{d_k} = 8$，内积 $q^\top k$ 的标准差是多少？这会对反向传播造成什么破坏？**
   - **参考答案**：未缩放时内积方差为 $d_k = 64$，标准差高达 $\sqrt{64} = 8$。较大的正负内积差送入指数函数后会使 Softmax 输出逼近独热（One-Hot）极端分布（单个位置接近 $1$，其余接近 $0$），导致 Softmax 局部导数趋近于 $0$，引发严重的梯度消失使注意力投影矩阵无法有效学习。
2. **一张分辨率为 $336 \times 336 \times 3$ 的机器人全局相机图像，送入切块边长 $P = 14$ 的 ViT 视觉编码器（不做额外合并池化），会产生多少个视觉 Token？如果随后经过 $2 \times 2$ 空间相邻 Token 合并压缩，送入语言主干的视觉前缀长度变为多少？**
   - **参考答案**：原始切块网格为 $(336 / 14) \times (336 / 14) = 24 \times 24 = 576$ 个视觉 Token（每个块展平含 $14 \times 14 \times 3 = 588$ 个像素值）。经过 $2 \times 2$ 空间合并后，网格高宽各减半为 $12 \times 12$，视觉前缀长度缩减为 $576 / 4 = 144$ 个 Token，从而将自注意力在视觉段的二次方计算开销降低了一个数量级。
3. **为什么不能把 DPO、PPO 与 GRPO 简单归结为同一种“人类偏好对齐技巧”？GRPO 相比传统 PPO 省掉了哪一个高显存组件？**
   - **参考答案**：因为必须区分奖励信号与优化器：DPO 直接利用成对偏好样本作闭式重参数化训练；PPO 与 GRPO 则是强化学习策略优化算法，可优化人类偏好分、也可直接优化数学验算或仿真器任务成败等可验证客观奖励。GRPO 通过对同一输入采样一组 $G$ 个回答并在组内标准化奖励来估计相对优势，省去了传统 PPO 中需要与主模型同步维护的庞大价值评估网络（Critic）。
4. **在 VLA 模型的 Prefix-LM 混合注意力掩码中，为什么允许前 109 个“相机图像 + 语言指令 + 当前关节角”Token 彼此双向互看，而末尾 7 个“动作 Token”之间却必须施加严格的下三角因果掩码？**
   - **参考答案**：推理控制时刻，相机画面、用户指令和当前关节角均已完整给定，允许它们双向互看能让视觉特征在底层就充分结合语言目标聚焦关键物体；而 7 个动作维度在自回归解码时是按 $\Delta x \to \Delta y \to \dots \to \text{gripper}$ 逐个串行生成的，训练期若不施加下三角因果掩码阻断未来动作位，前序位置就会直接偷看标准答案标签而发生训练作弊（信息泄漏），导致实机推理彻底崩溃。

---

## 参考与来源

- [Vaswani et al. (2017) — Attention Is All You Need](https://arxiv.org/abs/1706.03762)
- [Dosovitskiy et al. (2020) — An Image is Worth 16x16 Words: Transformers for Image Recognition at Scale (ViT)](https://arxiv.org/abs/2010.11929)
- [Hoffmann et al. (2022) — Training Compute-Optimal Large Language Models (Chinchilla)](https://arxiv.org/abs/2203.15556)
- [Su et al. (2024) — RoFormer: Enhanced Transformer with Rotary Position Embedding (RoPE)](https://arxiv.org/abs/2104.09864)
- [Shao et al. (2024) — DeepSeekMath: Pushing the Limits of Mathematical Reasoning in Open Language Models (GRPO)](https://arxiv.org/abs/2402.03300)
- [Kim et al. (2024) — OpenVLA: An Open-Source Vision-Language-Action Model](https://arxiv.org/abs/2406.09246)
- [Black et al. (2024) — $\pi_0$: A Vision-Language-Action Flow Model for General Robot Control](https://arxiv.org/abs/2410.24164)
