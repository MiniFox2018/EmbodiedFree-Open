# 08 · 预训练目标与迁移学习范式

> **学习目标**：深入理解自监督预训练如何从无标注序列与图像块中构造监督信号；逐符号掌握掩码自编码（BERT MLM 的 `15%` 抽样与 `80/10/10` 条件分支、视觉 MAE 的高比例非对称遮蔽）、因果自回归（GPT 下三角 $-\infty$ 注意力掩码与右移错位预测）、Seq2Seq 跨度哨兵还原（T5 / BART）及温度/核采样解码动力学；从数学与几何本质剖析冻结骨干线性探测（Linear Probe）与全量微调（Full Fine-Tuning）的权衡，彻悟小规模机器人数据集微调引发**特征扭曲（Feature Distortion）**导致分布外崩溃的机理及 LP-FT / LoRA 防护策略。

> **前置建议**：建议先修 [03 · 序列模型与机器翻译](./03-序列模型与机器翻译.md) 与 [04 · 注意力机制与 Transformer](./04-注意力机制与Transformer.md) 中的缩放点积注意力与编码器-解码器结构；静态词向量与子词切分基础可参考 [02 · 词向量与子词建模](../语言与文本专题/02-词向量与子词建模.md)。

---

## 1. 自监督预训练革命：从“人工逐条喂标签”到“万物皆可自设考题”

### 1.1 静态词表的瓶颈与自监督范式的崛起

在深度学习早期，无论是训练图像分类器还是自然语言理解模型，主流路线都是“随机初始化网络权重 + 在特定任务的昂贵人工标注集上从零监督训练”。而在文本表示侧，以 Word2Vec（Skip-Gram / CBOW）和 GloVe 为代表的早期词向量虽然能从共现窗口中学出静态稠密向量，却无法跨越**一词多义（Polysemy）**的鸿沟——无论在*“咬一口脆甜的苹果”*还是*“拆解苹果手机主板”*中，词表里的 `"苹果"` 永远查表返回同一串固定浮点数。

Transformer 架构与**自监督预训练（Self-Supervised Pre-training）**的结合彻底改写了游戏规则：互联网上虽然缺乏人工标注的标签，却躺着数以万亿计的自然文本序列、视频帧与多模态图文对。只要我们把完整序列的一部分人为藏起来——要么**挖掉中间的词让模型结合前后文做“完形填空”**，要么**遮住未来的词让模型顺着时间轴做“下一词接龙”**——原始数据本身就自动变成了取之不尽的免费考卷与标准答案！

### 1.2 四大预训练目标全景：可见性掩码与监督位置契约

不同的预训练流派，即使底层共享几乎一模一样的 Transformer 多头注意力与前馈网络层（输入张量形状均为 $(B, T, D)$，其中 $B$ 为批次大小，$T$ 为序列 Token 长度，$D$ 为隐藏层维度），也会因为**“注意力允许看见谁”**与**“损失函数在哪些位置算梯度”**的微小差异，塑造出截然不同的表征几何与下游接口：

| 预训练范式 | 典型代表模型 | 输入可见性范围（Attention Mask） | 监督位置与训练目标 | 天然契合的下游任务形态 |
| :--- | :--- | :--- | :--- | :--- |
| **掩码自编码（MLM / MIM）** | BERT, RoBERTa, MAE, DINOv2 | **全局双向可见**：每个位置可同时注视左右两侧全部上下文 | 仅在被抽中破坏的稀疏子集位置（如 $15\%$ 词或 $75\%$ 图块）恢复原输入 | 全局语义分类、序列实体标注、跨句对齐与密集视觉特征提取 |
| **因果自回归（CLM）** | GPT 系列, LLaMA, OpenVLA | **单向下三角可见**：位置 $t$ 仅允许注视历史前缀 $\le t$，严禁偷看 $> t$ | 全序列右移一位，在每个有效位置预测紧邻的下一个 Token | 开放式文本生成、少样本上下文学习（ICL）、自回归离散动作解码 |
| **跨度哨兵重构（Span Corruption）** | T5, UL2 | 源端编码器双向全可见；目标端解码器下三角因果可见 + 跨序列注意力 | 源端将连续缺失片段压缩为唯一哨兵符，解码端按序吐出哨兵与缺失片段 | 具有明确“源序列 $\to$ 目标序列”映射的翻译、结构化抽取与指令转换 |
| **全序列去噪自编码（Denoising）** | BART | 源端对加噪/删词/打乱后的文本双向编码；解码端因果自回归 | 解码端从头到尾完整重构未经破坏的整份原始序列 | 文本摘要、语法纠错、长句改写与跨模态序列补全 |

理解这张表的钥匙，是把注意力矩阵 $M \in \{0, -\infty\}^{T \times T}$ 想象成**百叶窗的透光格栅**：

```text
双向上下文编码 (BERT / ViT / MAE Encoder)       单向因果自回归解码 (GPT / LLaMA Decoder)
      Key j=0  j=1  j=2  j=3                          Key j=0  j=1  j=2  j=3
Query i=0 [  0    0    0    0  ]                Query i=0 [  0  -inf -inf -inf ]
Query i=1 [  0    0    0    0  ]                Query i=1 [  0    0  -inf -inf ]
Query i=2 [  0    0    0    0  ]                Query i=2 [  0    0    0  -inf ]
Query i=3 [  0    0    0    0  ]                Query i=3 [  0    0    0    0  ]
(全 0 偏置：每个词同时汇聚左邻右舍线索)         (上三角 -inf：经 exp(-inf)=0 铁壁阻断未来穿越)
```

---

## 2. 掩码自编码（BERT / MAE）vs 因果自回归（GPT）深度拆解

### 2.1 双向上下文完形填空：BERT 的 `15%` 与 `80/10/10` 条件分支设计

设输入离散词元序列为 $x = (x_1, x_2, \dots, x_T) \in \{0, \dots, V-1\}^T$（批次化张量为 $(B, T)$，$V$ 为词表大小）。**掩码语言建模（Masked Language Modeling, MLM）**通过随机遮盖部分词元，最大化双向上下文条件对数似然：

$$
\mathcal{L}_{\text{MLM}}(\theta) = -\frac{1}{|\mathcal{S}|} \sum_{t \in \mathcal{S}} \log p_\theta(x_t \mid \tilde{x}_{1:T})
$$

这里藏着两个极易在面试与手写实现中混淆的工程契约细节：

1. **`15%` 是外层候选抽样率，`80/10/10` 是已选集合 $\mathcal{S}$ 内部的条件分支比**：首先排除 `[CLS]`、`[SEP]`、`[PAD]` 等特殊控制符，从普通词中按 $15\%$ 的独立概率（或按完整词边界聚合的 Whole-Word Masking）抽中监督集合 $\mathcal{S}$。注意：**所有未抽中的 $85\%$ 位置及 `[PAD]` 位置的标签一律设为忽略值（如 `-100`），不计入交叉熵分母**；若极短批次恰好一个词都没抽中（$|\mathcal{S}|=0$），必须显式跳过或重采样，绝不能对空集求均值制造 `NaN`！
2. **为什么不把 $\mathcal{S}$ 中的词 $100\%$ 全换成 `[MASK]`？** 假设预训练时模型只在看见特殊符号 `[MASK]` 时才努力提特征，到了下游情感分类或实体识别微调时，真实输入句子里**连一个 `[MASK]` 都没有**！这种严重的**预训练—微调输入分布失配**会让表征大打折扣。因此 BERT 在已选集合 $\mathcal{S}$ 内部引入了三路随机扰动：
   - **$80\%$ 概率**替换为 `[MASK]`（强迫结合左右语境推理缺失语义）；
   - **$10\%$ 概率**替换为词表中随机抽取的普通词（迫使模型时刻警惕当前看到的词可能是错别字，必须核对上下文）；
   - **$10\%$ 概率**保持原始词不动（但依然预测该原词！这为下游无 `[MASK]` 的真实文本锚定了表征语义）。

### 2.2 从文本 MLM 走向视觉掩码自编码（MAE）：为什么图像必须遮掉 `75%`？

当研究者把 BERT 的“挖空填空”思想迁移到视觉 Transformer（ViT，将图像切分为 $N_p$ 个不重叠方形图块 Patch，投影为 $(B, N_p, D)$ 序列）时，早期只遮盖 $15\%$ 图块的尝试效果平平。何恺明团队在 **MAE（Masked Autoencoders）** 中揭示了文本与自然图像的本质信息密度差异：

- **语言是人类高度压缩的离散符号**：挖掉句子里一个动词（$15\%$），整句话的逻辑链条就断了，必须动用深层语义理解才能猜出来；
- **自然图像是空间高度连续冗余的物理信号**：如果只挖掉杯子表面 $15\%$ 的一小块像素，模型根本不需要理解“这是一只杯子”，只要偷懒把周围上下左右紧挨着的白色像素做个插值拷贝就能拿满分！

为此，MAE 大刀阔斧地将图像块随机遮盖率拉升至惊人的 **$75\%$**，并设计了极高效率的**非对称编码器-解码器结构**：重型 ViT 编码器**只输入剩余 $25\%$ 的可见图块**（将 $O(N)$ 的线性投影与前馈层计算降至 $1/4$，将 $O(N^2)$ 的自注意力矩阵计算更降至 $1/16$，且彻底杜绝 `[MASK]` 符号进入编码器污染表征！），随后才拼上共享的可学习掩码向量并补齐二维位置编码，交由极轻量的解码器重构被遮区域的归一化像素值。这种“高比例遮蔽逼迫全局完形感知”的思想，如今也直接用于机器人多视角视觉编码器与三维点云预训练。

### 2.3 因果自回归建模（CLM）：错位对齐与未来零泄漏铁律

与双向编码器不同，**因果语言建模（Causal Language Modeling, CLM）**严格顺着时间箭头应用概率链式法则，将联合分布精确分解为每一步前缀条件概率之积：

$$
p_\theta(x_1, x_2, \dots, x_T) = \prod_{t=1}^{T} p_\theta(x_t \mid x_1, \dots, x_{t-1})
$$

在训练阶段，为什么 GPT 不需要像推理那样一个词一个词串行循环，而能把整条长度为 $T$ 的序列一次性并行喂进去算完所有损失？秘诀在于**“下三角 $-\infty$ 注意力掩码 + 输入标签一位错位（Shift-by-One）”**的精妙配合：

- 设完整序列为 `[BOS, "拿起", "红杯", EOS, PAD]`：喂给模型的输入 `inputs` 取前 $T-1$ 位 `[BOS, "拿起", "红杯", EOS]`，而监督目标 `targets` 取后 $T-1$ 位 `["拿起", "红杯", EOS, -100]`（注意：`EOS` 结束符**必须纳入损失监督**，否则模型永远学不会在何时停嘴；而尾部的 `PAD` 置为 `-100` 屏蔽损失）。
- 在每一层缩放点积注意力 $\operatorname{Softmax}(Q K^\top / \sqrt{d_k} + M) V$ 中，必须将所有满足 $j > i$ 的未来列位置加性掩码 $M_{ij}$ 置为 $-\infty$（数值实现中常用 `-1e9`）。**切忌误将掩码写成乘法 `scores * lower_tri_mask` 把未来打分置为 `0`**——因为 $\exp(0) = 1 > 0$，置零后未来 Token 依然堂而皇之地分走了非零注意力权重，造成灾难性的未来答案泄漏！
- **黄金单元测试准则**：写完任何因果模型后，最可靠的防泄漏检验不是肉眼看掩码矩阵，而是**“干预未来测试”**——保持前 $t$ 个输入词不变，蓄意把第 $t+1$ 个词改成面目全非的随机值，断言前 $t$ 个输出位置的 Logits 差值绝对为零（在浮点精度 $10^{-6}$ 内）！

### 2.4 NumPy 可运行微核：MLM 分支统计与双向/因果注意力未来干预检验

下面用纯 Python + NumPy 从零实现 BERT 的 `15% + 80/10/10` 掩码采样器与单头自注意力层，亲手验证双向表征与因果表征在篡改未来输入时的截然不同响应：

```python
import numpy as np

PAD, BOS, EOS, MASK, CLS, SEP = 0, 1, 2, 3, 4, 5
SPECIAL = {PAD, BOS, EOS, MASK, CLS, SEP}


def build_mlm_inputs(ids: np.ndarray, vocab_size: int, mask_prob: float = 0.15, seed: int = 42):
    """构造 BERT 掩码语言模型输入与监督标签（未选中与特殊符号置为 -100）。"""
    rng = np.random.default_rng(seed)
    inputs = ids.copy()
    labels = np.full_like(ids, -100)
    normal_pool = np.array([t for t in range(vocab_size) if t not in SPECIAL], dtype=ids.dtype)

    is_candidate = ~np.isin(ids, list(SPECIAL))
    selected = is_candidate & (rng.random(ids.shape) < mask_prob)
    labels[selected] = ids[selected]

    branch_u = rng.random(ids.shape)
    to_mask = selected & (branch_u < 0.8)
    to_rand = selected & (branch_u >= 0.8) & (branch_u < 0.9)
    inputs[to_mask] = MASK
    rand_count = int(np.sum(to_rand))
    if rand_count > 0:
        inputs[to_rand] = rng.choice(normal_pool, size=rand_count)
    keep_count = int(selected.sum()) - int(to_mask.sum()) - rand_count
    return inputs, labels, {"mask": int(to_mask.sum()), "rand": rand_count, "keep": keep_count}


def self_attention_np(X: np.ndarray, W_q: np.ndarray, W_k: np.ndarray, W_v: np.ndarray, causal: bool = False) -> np.ndarray:
    """计算单头缩放点积自注意力：X 形状为 (B, T, D)。"""
    Q, K, V = X @ W_q, X @ W_k, X @ W_v
    scores = (Q @ np.swapaxes(K, -1, -2)) / np.sqrt(Q.shape[-1])
    if causal:
        T = X.shape[1]
        future_mask = np.triu(np.ones((T, T), dtype=bool), k=1)
        scores = np.where(future_mask[None, :, :], -1e9, scores)
    scores_shifted = scores - np.max(scores, axis=-1, keepdims=True)
    weights = np.exp(scores_shifted)
    weights /= np.sum(weights, axis=-1, keepdims=True)
    return weights @ V


rng = np.random.default_rng(7)
corpus = rng.integers(6, 30, size=(200, 50))
corpus[:, 0], corpus[:, -1] = CLS, SEP
_, mlm_labels, stats = build_mlm_inputs(corpus, vocab_size=30, mask_prob=0.15, seed=42)
total_selected = int((mlm_labels != -100).sum())
total_cands = 200 * 48

X_orig = rng.normal(size=(1, 5, 8))
X_pert = X_orig.copy()
X_pert[0, 3, :] += 10.0  # 剧烈篡改未来时刻 t=3 的输入特征！
W_q, W_k, W_v = rng.normal(size=(8, 8)), rng.normal(size=(8, 8)), rng.normal(size=(8, 8))

bi_out_1 = self_attention_np(X_orig, W_q, W_k, W_v, causal=False)
bi_out_2 = self_attention_np(X_pert, W_q, W_k, W_v, causal=False)
ca_out_1 = self_attention_np(X_orig, W_q, W_k, W_v, causal=True)
ca_out_2 = self_attention_np(X_pert, W_q, W_k, W_v, causal=True)

bi_diff = float(np.max(np.abs(bi_out_1[:, :3] - bi_out_2[:, :3])))
ca_diff = float(np.max(np.abs(ca_out_1[:, :3] - ca_out_2[:, :3])))

print(f"MLM 实际选中率: {total_selected / total_cands:.4f} | 选中内分支占比: "
      f"mask={stats['mask']/total_selected:.3f}, rand={stats['rand']/total_selected:.3f}, keep={stats['keep']/total_selected:.3f}")
print(f"篡改 t=3 后前缀 [0..2] 最大变化: 双向编码 = {bi_diff:.6f}, 因果解码 = {ca_diff:.12f}")
```

运行输出：

```text
MLM 实际选中率: 0.1501 | 选中内分支占比: mask=0.799, rand=0.105, keep=0.096
篡改 t=3 后前缀 [0..2] 最大变化: 双向编码 = 46.135800, 因果解码 = 0.000000000000
```

结果一目了然：当 `t=3` 被强行注入扰动时，双向编码器前三个位置的特征立即剧变 `46.135800`（证实它充分融合了右侧未来语境）；而因果解码器前三个位置的变化严格为 `0.000000000000`，因果防火墙滴水不漏。

---

## 3. 条件序列生成（T5 / BART）与自回归采样动力学

### 3.1 编码器-解码器跨度重构与特殊标记职责解耦

当任务具备清晰的“条件输入序列 $X \to$ 目标输出序列 $Y$”两段结构（如机器翻译、语义解析或“视觉场景编码 $\to$ 多步动作序列”）时，**编码器-解码器（Encoder-Decoder）**架构展现出极高的结构灵活性：源端编码器用双向自注意力一次性编码条件输入得到记忆张量 $M \in \mathbb{R}^{B \times T_{\text{src}} \times D}$；解码器在每一步既用下三角自注意力回顾已生成的目标前缀，又通过**交叉注意力（Cross-Attention，以解码器状态为 Query，编码器记忆 $M$ 为 Key 与 Value）**按需检索源端信息。

- **T5 的哨兵跨度损坏（Span Corruption）**：将源序列中若干非重叠连续片段替换为递增的唯一哨兵符 `<extra_id_0>`, `<extra_id_1>` 等，令解码器仅按顺序预测 `<extra_id_0> 缺失片段0 <extra_id_1> 缺失片段1 ...`（大幅缩短了解码步数！）。还原原文时，必须在源序列对应哨兵占位处**精确原位回插**预测片段，绝不可直接拼接在句尾。
- **注意力掩码与损失掩码分离铁律**：工程中切勿用一个 `token != PAD` 判断包打天下！例如 T5 架构约定用 `pad_token_id`（`0`）兼任解码器第 $0$ 步的起始引导符（`decoder_start_token_id`）。若草率地把所有等于 `0` 的位置都在解码器注意力中屏蔽掉，解码第 $0$ 步就会因整行全被掩蔽而产出 `NaN`！正确做法是由真实有效长度构造布尔型 `attention_mask`，并用专门的 `-100` 标记构造 `loss_mask`。

### 3.2 解码采样策略：温度缩放、Top-$k$ 与 Top-$p$ 核采样

自回归模型在时刻 $t$ 输出词表对数几率 $z \in \mathbb{R}^V$ 后，直接每次取最大概率词（贪心解码 Greedy Decoding）往往在开放生成中陷入单调重复循环，而直接按原始 Softmax 随机抽样又可能抽中尾部低概率胡言乱语（长尾截断问题）。推理阶段通过四步概率整形控制多样性与确定性的平衡：

1. **温度缩放（Temperature $\tau > 0$）**：计算 $p_i \propto \exp(z_i / \tau)$。当 $\tau \to 0^+$ 时分布坍缩为尖锐单峰（等价于确定性贪心解码，工程实现中 $\tau = 0$ 必须单独走 `argmax` 分支以免除零！）；当 $\tau > 1$ 时分布趋向平坦均匀，鼓励探索。
2. **Top-$k$ 与 Top-$p$（Nucleus 核采样）**：Top-$k$ 硬性只保留概率最高的前 $k$ 个候选词；但当分布极尖锐（第 1 名占 $98\%$）时 $k=50$ 会混入 $49$ 个垃圾词，分布极平缓时 $k=50$ 又可能切掉合理词。**Top-$p$ 核采样**改为按概率从高到低累加，动态保留**累积概率首次达到或跨过阈值 $p$ 的最小核心词集合**，并将集合外词概率归零后重归一化。

> **评估边界提醒**：改变推理时的温度、Top-$p$ 或束搜索（Beam Search）宽度，只会改变生成的输出序列分布，**绝不会改变已固定权重的模型在标准测试语料上按教师强制（Teacher Forcing）算出的困惑度 $\operatorname{PPL} = \exp(\mathcal{L}_{\text{CE}})$**！

### 3.3 NumPy 可运行微核：T5 哨兵原位还原与温度 / 核采样过滤器

```python
import numpy as np

EOS, SENT_BASE = 2, 100


def t5_span_corrupt_and_restore(tokens: list[int], spans: list[tuple[int, int]]):
    """将指定非重叠连续跨度替换为递增哨兵标记，并验证按位精确回插还原。"""
    source, target = [], []
    cursor = 0
    for idx, (s, e) in enumerate(spans):
        sentinel = SENT_BASE + idx
        source.extend(tokens[cursor:s] + [sentinel])
        target.extend([sentinel] + tokens[s:e])
        cursor = e
    source.extend(tokens[cursor:] + [EOS])
    target.extend([SENT_BASE + len(spans), EOS])

    span_map, pos = {}, 0
    for idx in range(len(spans)):
        pos += 1
        seg = []
        while target[pos] < SENT_BASE and target[pos] != EOS:
            seg.append(target[pos])
            pos += 1
        span_map[SENT_BASE + idx] = seg
    restored = []
    for tok in source[:-1]:
        restored.extend(span_map[tok] if tok >= SENT_BASE else [tok])
    return source, target, restored


def sample_filter_probs(
    logits: np.ndarray, temperature: float = 1.0, top_k: int | None = None, top_p: float | None = None
) -> np.ndarray:
    """对一维词表 logits 施加温度缩放、Top-k 与 Top-p (核采样) 截断并重归一化。"""
    scaled = np.asarray(logits, dtype=np.float64) / temperature
    probs = np.exp(scaled - np.max(scaled))
    probs /= np.sum(probs)
    keep = np.ones_like(probs, dtype=bool)
    order = np.argsort(-probs, kind="stable")
    if top_k is not None:
        keep[:] = False
        keep[order[:top_k]] = True
    if top_p is not None:
        cum = np.cumsum(probs[order])
        cutoff = int(np.searchsorted(cum, top_p, side="left"))
        p_mask = np.zeros_like(probs, dtype=bool)
        p_mask[order[: min(cutoff + 1, len(probs))]] = True
        keep &= p_mask
    filtered = np.where(keep, probs, 0.0)
    return filtered / np.sum(filtered)


orig_tokens = [11, 12, 13, 14, 15, 16, 17, 18]
src, tgt, rec = t5_span_corrupt_and_restore(orig_tokens, spans=[(1, 3), (5, 7)])
raw_logits = np.log([0.55, 0.25, 0.12, 0.08])
p_warm = sample_filter_probs(raw_logits, temperature=0.5)
p_nucl = sample_filter_probs(raw_logits, temperature=1.0, top_p=0.75)

print("T5 源端输入 :", src)
print("T5 解码目标 :", tgt)
print("原位回插一致:", rec == orig_tokens)
print("低温 T=0.5 分布:", np.round(p_warm, 4).tolist())
print("核采样 p=0.75  :", np.round(p_nucl, 4).tolist())
```

运行输出：

```text
T5 源端输入 : [11, 100, 14, 15, 101, 18, 2]
T5 解码目标 : [100, 12, 13, 101, 16, 17, 102, 2]
原位回插一致: True
低温 T=0.5 分布: [0.7841, 0.162, 0.0373, 0.0166]
核采样 p=0.75  : [0.6875, 0.3125, 0.0, 0.0]
```

注意核采样 `top_p=0.75` 的边界细节：排第 1 的词概率为 `0.55`（未满 `0.75`），加上第 2 名 `0.25` 后累积概率达到 `0.80` 首次跨过 `0.75`，因此第 2 名**必须包含在核集合内**，重归一化后前两项精确变为 `0.55 / 0.80 = 0.6875` 与 `0.25 / 0.80 = 0.3125`。

---

## 4. 迁移学习核心博弈：线性探测 vs 全量微调与“特征扭曲”灾难

### 4.1 跨学科隐喻：老练外科医生的眼睛与新手胡乱摇晃的机械手柄

拿到在数亿张互联网图像或海量文本上千锤百炼出的预训练骨干网络 $f_\theta$（如 DINOv2、SigLIP、MAE 或预训练语言模型）后，面对下游目标任务（例如我们辛苦遥操作采集的 $50$ 条机械臂抓取轨迹），需要接上一个**全新随机初始化的任务头 $g_w$**（预测类别或连续动作向量）。此时摆在面前的有两个经典选项：

1. **冻结骨干线性探测（Linear Probing, LP）**：把预训练骨干参数 $\theta = \theta_0$ 彻底锁死（不更新梯度），只训练顶层轻量的线性映射头 $w$。
2. **全量微调（Full Fine-Tuning, FT）**：放开骨干 $\theta$ 与随机头 $w$ 的全部参数，从第 $1$ 步起一起做端到端梯度下降。

传统直觉认为：*“全量微调自由度更高，总不会比死板冻结骨干差吧？”* 然而，斯坦福 Kumar 等人（ICLR 2022）在理论与大规模实验中揭示了一个令无数机器人工程师背脊发凉的反直觉真相：**当下游数据集较小且分布单一（例如只在实验室白炽灯下采集），直接全量微调虽然能让实验室分布内（ID）误差降到零，但它在真实新环境（分布外 OOD，如换到家庭暖黄日光下）的泛化误差，往往比简单冻结骨干还要惨烈崩盘数倍！** 这一现象被称为**特征扭曲（Feature Distortion）**。

### 4.2 特征扭曲（Feature Distortion）的数学与子空间几何根源

用一段极其透明的线性子空间代数就能把这场灾难看得一清二楚。设真实物理世界中，同一个马克杯在“实验室冷白光”下的高维图像落在子空间 $\mathcal{S}_{\text{lab}}$，在“家庭暖黄光”下的图像落在正交子空间 $\mathcal{S}_{\text{home}}$（$\mathcal{S}_{\text{lab}} \perp \mathcal{S}_{\text{home}}$）。

- **预训练骨干的珍贵遗产**：由于预训练视觉骨干 $B_0$ 见过互联网上千变万化的光照，它早已学会了**光照不变性**——无论输入来自实验室 $x_{\text{lab}} \in \mathcal{S}_{\text{lab}}$ 还是家庭 $x_{\text{home}} \in \mathcal{S}_{\text{home}}$，$B_0$ 都能把它们映射到**同一个对齐的语义坐标 $h = s$**（杯子的真实桌面位置）！
- **直接全量微调的致命第 1 步**：现在我们在仅含实验室图像 $X_{\text{lab}}$ 的小数据集上接了一个**随机乱指的动作头 $W_0$**。训练刚开始时，由于 $W_0$ 完全没对准，预测残差 $E = W_0 B_0 X_{\text{lab}} - Y$ 极其巨大！请看反向传播传给骨干矩阵 $B$ 的梯度表达式：

$$
\nabla_B \mathcal{L} = W_0^\top E X_{\text{lab}}^\top
$$

仔细凝视最右侧的因子 $X_{\text{lab}}^\top$：**每一次梯度更新 $\Delta B$ 都完全躺死在实验室样本张成的子空间 $\mathcal{S}_{\text{lab}}$ 内，而在正交的家庭光照子空间 $\mathcal{S}_{\text{home}}$ 上投影恒等于零！**

这就好比一位经验丰富的外科医生（预训练骨干 $B_0$）双手接上了一副装反了方向盘的新手机械手柄（随机头 $W_0$）：如果先固定医生的观察习惯、花几分钟把手柄方向调正（**线性探测 LP**），医生去了任何手术室都能稳操胜券；但如果从第一秒起就强迫医生和歪手柄同时猛烈互相迁就（**直接全量微调 FT**），医生为了顺应歪手柄，把自己在“白色无影灯下”的视觉神经强行拧转了 $90^\circ$，手柄也跟着配平了这个拧歪的坐标系——在实验室无影灯下两者负负得正配合满分（`ID MSE = 0`），可一旦推到暖黄灯光的病房，医生处理暖黄光的神经还是老样子没变，配上已经拧歪了 $90^\circ$ 的手柄，机械臂当场失控乱挥！

### 4.3 工程破局之道：LP-FT 两阶段预热、分层学习率衰减与 LoRA

如何在吸收下游精细特征的同时守护预训练骨干的分布外鲁棒性？现代深度学习与具身大模型工程形成了一套标准组合拳：

1. **两阶段线性探测预热微调（LP-FT：Linear Probing then Fine-Tuning）**：第一阶段先彻底冻结骨干 $B_0$，单独快速训练随机头 $W$ 直至收敛对齐预训练特征空间（消除随机头带来的狂暴梯度冲击）；第二阶段再解冻全网，用小一个数量级的学习率轻柔微调，实现分布内（ID）与分布外（OOD）双赢！
2. **分层学习率衰减（Layer-wise LR Decay）与余弦预热（Warmup）**：越靠近输入的底层通用边缘/纹理层学习率越低（如每往下一层乘 $0.75$），顶层任务头使用基准学习率。
3. **低秩自适应（LoRA, Low-Rank Adaptation）**：彻底冻结原始预训练权重矩阵 $W_{\text{pre}} \in \mathbb{R}^{d \times k}$，仅在旁路并联两个极窄的低秩矩阵增量 $\Delta W = B_{\text{lora}} A_{\text{lora}}$（秩 $r \ll \min(d, k)$，初始化 $B_{\text{lora}} = 0$ 确保起点零扰动），将参数更新严格约束在低维安全流形内（详见 [12 · Prompt、PEFT 与量化](../12-Prompt-PEFT与量化.md)）。

### 4.4 具身可复现微核：亲手复现小样本视觉策略的 Feature Distortion 与 LP-FT 救赎

下面用 50 行纯 NumPy 代码真实模拟“预训练跨光照视觉骨干 + 小规模实验室遥操作微调”，定量对比 **Linear Probe**、**直接 Full Fine-Tuning** 与 **两阶段 LP-FT** 在实验室（ID）与换光照新房间（OOD）上的动作均方误差及跨环境特征对齐余弦相似度：

```python
import numpy as np

rng = np.random.default_rng(2026)
# 视觉输入 D=6：实验室冷白光图像位于子空间 A_lab (6x3)，家庭暖黄光位于正交子空间 A_home (6x3)
Q, _ = np.linalg.qr(rng.normal(size=(6, 6)))
A_lab, A_home = Q[:, :3], Q[:, 3:6]

# 真实物体三维几何特征 s in R^3；预训练骨干 B_pre (2x6) 在两种光照下均完美对齐前两维主语义，仅漏掉第 3 维细微边缘
P_true = np.array([[1.0, 0.0, 0.25], [0.0, 1.0, -0.20]])
P_pre = np.array([[1.0, 0.0, 0.00], [0.0, 1.0, 0.00]])
B_pre = P_pre @ (A_lab.T + A_home.T)
W_star = np.array([[1.6, -0.8], [0.7, 1.4]])  # 真实最优二维抓取动作映射

# 下游仅在实验室冷白光下采集了 40 条遥操作演示！
s_train = rng.normal(size=(3, 40))
X_train = A_lab @ s_train
Y_train = W_star @ (P_true @ s_train)

s_test = rng.normal(size=(3, 400))
X_id, Y_id = A_lab @ s_test, W_star @ (P_true @ s_test)     # 分布内测试：实验室冷白光
X_ood, Y_ood = A_home @ s_test, W_star @ (P_true @ s_test)  # 分布外测试：家庭暖黄光 (OOD)
W_init = np.array([[-1.5, 1.8], [2.0, 1.2]])                # 随机初始化的机械臂动作预测头


def train_policy(B_start: np.ndarray, W_start: np.ndarray, lr_b: float, lr_w: float, steps: int):
    B, W = B_start.copy(), W_start.copy()
    N = X_train.shape[1]
    for _ in range(steps):
        H = B @ X_train
        Err = (W @ H - Y_train) / N
        grad_W = Err @ H.T
        grad_B = (W.T @ Err) @ X_train.T  # 梯度完全受限于实验室子空间 X_train！
        W -= lr_w * grad_W
        B -= lr_b * grad_B
    return B, W


def eval_mse(B: np.ndarray, W: np.ndarray, X: np.ndarray, Y: np.ndarray) -> float:
    return float(np.mean((W @ (B @ X) - Y) ** 2))


B_lp, W_lp = train_policy(B_pre, W_init, lr_b=0.0, lr_w=0.05, steps=400)
B_ft, W_ft = train_policy(B_pre, W_init, lr_b=0.05, lr_w=0.05, steps=400)
B_lpft, W_lpft = train_policy(B_lp, W_lp, lr_b=0.02, lr_w=0.02, steps=300)

for label, (Bm, Wm) in [
    ("1. 冻结骨干 (Linear Probe)", (B_lp, W_lp)),
    ("2. 直接全量微调 (Full FT) ", (B_ft, W_ft)),
    ("3. 两阶段预热微调 (LP-FT) ", (B_lpft, W_lpft)),
]:
    id_err = eval_mse(Bm, Wm, X_id, Y_id)
    ood_err = eval_mse(Bm, Wm, X_ood, Y_ood)
    M_lab, M_home = Bm @ A_lab[:, :2], Bm @ A_home[:, :2]
    align = float(np.sum(M_lab * M_home) / (np.linalg.norm(M_lab) * np.linalg.norm(M_home)))
    print(f"{label} | 实验室 ID MSE={id_err:.4f} | 换光照 OOD MSE={ood_err:.4f} | 跨环境对齐度={align:+.4f}")
```

运行输出：

```text
1. 冻结骨干 (Linear Probe) | 实验室 ID MSE=0.1504 | 换光照 OOD MSE=0.1504 | 跨环境对齐度=+1.0000
2. 直接全量微调 (Full FT)  | 实验室 ID MSE=0.0000 | 换光照 OOD MSE=8.8451 | 跨环境对齐度=-0.0337
3. 两阶段预热微调 (LP-FT)  | 实验室 ID MSE=0.0000 | 换光照 OOD MSE=0.1471 | 跨环境对齐度=+0.9998
```

这组数字堪称迁移学习的经典教科书级实证：

- **直接全量微调（Full FT）**在实验室验收时拿下了完美的 `ID MSE = 0.0000`，极易欺骗工程师以为大功告成；然而预训练骨干的跨环境特征对齐度已从 `+1.0000` 被随机动作头冲毁至近乎正交的 **`-0.0337`**，一换到家庭暖黄光下，动作误差飙升近 **60 倍**至 **`8.8451`**！
- **两阶段预热微调（LP-FT）**先锁住骨干预热对齐动作头，再轻柔微调补齐了第 3 维细微特征，既在实验室取得了 `0.0000` 的零误差，又稳稳保住了 `+0.9998` 的跨环境特征不变性与 `0.1471` 的极低分布外误差！

---

## 5. 预训练范式在具身 VLA（视觉-语言-动作）大模型中的交汇

今天最前沿的机器人基础模型，正是本章所讲**双向掩码编码**、**因果自回归解码**与**防特征扭曲迁移法则**三大主线在物理控制闭环中的集大成者。

### 5.1 跨模态空间指代锚定与分块混合注意力（Prefix-LM Masking）

当人类向家庭服务机器人下达自然语言口令：*“把蓝碗左边那颗较小的红苹果拿给我”*时，单一模态模型无能为力——纯视觉模型看不懂“蓝碗左边且较小”的相对逻辑组合，纯语言模型不知道桌面上哪团像素是苹果。现代多模态与具身主干将视觉编码器抽出的图像图块序列 $E_{\text{img}} \in \mathbb{R}^{B \times N_p \times D}$、语言指令序列 $E_{\text{txt}} \in \mathbb{R}^{B \times N_l \times D}$ 与待生成的机械臂动作序列 $E_{\text{act}} \in \mathbb{R}^{B \times N_a \times D}$ 拼接在同一条超长上下文轨道上，借助**分块前缀注意力掩码（Prefix-LM / Block-Causal Mask）**把两种预训练范式融为一炉：

```text
混合多模态 VLA 注意力可见性矩阵 (1 = 允许注视, 0 = -inf 屏蔽)
               [ 视觉块 Img_0..1 | 语言词 Txt_0..1 | 动作步 Act_0  Act_1  Act_2 ]
视觉块 Img_0   [     1      1    |     1      1    |    0      0      0   ] ┐
视觉块 Img_1   [     1      1    |     1      1    |    0      0      0   ] ├─ 前缀双向全可见 (类 BERT/MAE)
语言词 Txt_0   [     1      1    |     1      1    |    0      0      0   ] │  充分执行跨模态指代消解与空间锚定
语言词 Txt_1   [     1      1    |     1      1    |    0      0      0   ] ┘
---------------------------------------------------------------------------
动作步 Act_0   [     1      1    |     1      1    |    1      0      0   ] ┐
动作步 Act_1   [     1      1    |     1      1    |    1      1      0   ] ├─ 后缀因果自回归 (类 GPT)
动作步 Act_2   [     1      1    |     1      1    |    1      1      1   ] ┘  逐步读取全景前缀并因果吐出动作
```

在左上角的**多模态前缀区**，图像块与语言词互为双向上下文，完成从关系代词到三维场景目标节点的指代消解（延伸阅读 [04 · 序列标注与实体消歧](../语言与文本专题/04-序列标注与实体消歧.md)）；同时前缀严禁偷看右下角尚未发生的动作 Token，确保观测编码在单次控制步内可预先缓存复用。

### 5.2 离散动作分桶自回归（OpenVLA）vs 连续流匹配专家头（$\pi_0$）

在右下角的动作生成区，学术界与工业界演化出了两条极具代表性的技术路线：

- **离散分桶自回归路线（RT-2 / OpenVLA）**：为直接复用现成大语言模型的因果交叉熵损失（CLM），将机械臂归一化至 $[-1, 1]$ 的 $7$ 维连续动作 $(\Delta x, \Delta y, \Delta z, \Delta \text{roll}, \Delta \text{pitch}, \Delta \text{yaw}, \text{gripper})$ 均匀切分为 $K = 256$ 个离散区间，直接征用词表末尾最冷门的 $256$ 个 Token ID（如 `[31744..31999]`）。优点是零架构改动即可继承百亿参数图文常识；代价是每一步动作最多引入半个桶宽 $\frac{2}{2(K-1)} = \frac{1}{255} \approx 0.00392$ 的量化截断误差，且串行自回归解码 $7$ 个自由度限制了高频闭环帧率。
- **多模态前缀 + 连续动作专家路线（$\pi_0$）**：保留预训练视觉-语言主干处理双向图文前缀，但在后缀接入独立的轻量级**流匹配（Flow Matching）连续动作专家头**，一次性并行去噪生成未来 $50\,\text{Hz}$ 的整段平滑关节轨迹。尤为关键的是，由于流匹配动作专家头在接入初期是**完全随机初始化**的，若直接与预训练 VLM 同学习率联合更新，狂暴的随机流场回归梯度会瞬间触发第 4 节剖析的 **Feature Distortion**，把 VLM 珍贵的开放词汇理解力冲得荡然无存——工程上必须采用梯度隔离、冻结预热或极低主干学习率加以保护！

### 5.3 NumPy 可运行微核：VLA 动作分桶量化器与 Prefix-LM 混合掩码实现

下面用纯 NumPy 实现 OpenVLA 的 256 桶动作编解码器与 Prefix-LM 分块注意力掩码，验证其最大量化误差边界与前缀/后缀可见性结构：

```python
import numpy as np


def encode_action_tokens(actions: np.ndarray, vocab_size: int = 32000, n_bins: int = 256) -> np.ndarray:
    """按 RT-2 / OpenVLA 契约将 [-1, 1] 归一化连续机械臂动作映射为词表末尾的离散 Token ID。"""
    clipped = np.clip(actions, -1.0, 1.0)
    bin_idx = np.rint((clipped + 1.0) / 2.0 * (n_bins - 1)).astype(np.int64)
    return (vocab_size - n_bins) + bin_idx


def decode_action_tokens(token_ids: np.ndarray, vocab_size: int = 32000, n_bins: int = 256) -> np.ndarray:
    """将词表末尾的动作 Token ID 还原回 [-1, 1] 连续动作空间。"""
    bin_idx = np.clip(token_ids - (vocab_size - n_bins), 0, n_bins - 1)
    return (bin_idx / (n_bins - 1)) * 2.0 - 1.0


def build_prefix_lm_mask(n_prefix: int, n_action: int) -> np.ndarray:
    """构造 VLA 前缀双向 + 动作后缀因果的混合注意力加性掩码 (T_total, T_total)。"""
    total = n_prefix + n_action
    allow = np.zeros((total, total), dtype=bool)
    allow[:, :n_prefix] = True
    allow[n_prefix:, n_prefix:] = np.tril(np.ones((n_action, n_action), dtype=bool))
    return np.where(allow, 0.0, -1e9)


# 7 自由度机械臂单步连续动作: [dx, dy, dz, droll, dpitch, dyaw, gripper]
raw_act = np.array([0.124, -0.458, 0.803, -0.015, 0.000, 0.662, 1.000])
act_ids = encode_action_tokens(raw_act, vocab_size=32000, n_bins=256)
rec_act = decode_action_tokens(act_ids, vocab_size=32000, n_bins=256)
max_quant_err = float(np.max(np.abs(raw_act - rec_act)))

mask_vla = build_prefix_lm_mask(n_prefix=3, n_action=3)
vis_grid = (mask_vla == 0.0).astype(int)

print("离散动作 Token ID:", act_ids.tolist())
print("解码还原连续动作 :", np.round(rec_act, 4).tolist())
print(f"256 分桶最大量化误差: {max_quant_err:.5f} (理论上限 = {1.0 / 255:.5f})")
print("VLA Prefix-LM 可见性第 1 行(前缀)与第 4 行(动作1):", vis_grid[1].tolist(), "vs", vis_grid[3].tolist())
```

运行输出：

```text
离散动作 Token ID: [31887, 31813, 31974, 31870, 31872, 31956, 31999]
解码还原连续动作 : [0.1216, -0.4588, 0.8039, -0.0118, 0.0039, 0.6627, 1.0]
256 分桶最大量化误差: 0.00392 (理论上限 = 0.00392)
VLA Prefix-LM 可见性第 1 行(前缀)与第 4 行(动作1): [1, 1, 1, 0, 0, 0] vs [1, 1, 1, 1, 0, 0]
```

---

## 6. 具身连接点：从本章通往机器人技术栈

本章揭示的可见性掩码设计与迁移微调机理，将直接支撑后续具身核心课程：

- **掩码自监督视觉表征 $\to$ 机器人通用视觉编码器选型**：对比 DINOv2 自蒸馏、MAE 掩码像素重构与 CLIP 图文对比表征在机械臂精细几何操作中的优劣，详见 [06 · 自监督视觉与检索学习](../感知与多模态专题/06-自监督视觉与检索学习.md)。
- **解码缓存（KV Cache）与采样加速 $\to$ 高频实时推理工程**：了解自回归大模型如何通过 KV 缓存与投机解码降低单步控制延迟，衔接 [09 · 现代语言模型架构与生成](../../llm-foundations/09-现代语言模型架构与生成.md)。
- **LP-FT 与参数高效微调 $\to$ 模仿学习与 VLA 真机适配**：在小样本遥操作演示上安全微调视觉骨干与多模态动作大模型，直接通往 [09 · 模仿学习：ACT、Diffusion Policy 与流匹配](../../embodied-core/14-Visuomotor-Imitation-ACT-and-Diffusion.md) 与 [10 · VLA 具身基础模型：OpenVLA 与 $\pi_0$](../../embodied-core/15-VLA-Foundation-Models-OpenVLA-Pi0-RTC.md)。

---

## 7. 常见误区

- **把 BERT 的 `80%` `[MASK]` 误读为整条句子的 `80%` 都被遮盖**：`15%` 才是全句候选词的抽样率，`80/10/10` 是在这被选中的 `15%` 内部再切分的条件比例（实际全句变成 `[MASK]` 的词仅约 $15\% \times 80\% = 12\%$）。
- **因果注意力掩码误用乘 `0` 替代加 `$-\infty$`**：在 Softmax 之前将未来打分置为 `0` 会算出 $\exp(0)=1$ 的正注意力权重，必须加上极大负数（如 `-1e9` 或 `-inf`）使指数归零。
- **把未微调 BERT 的 `[CLS]` 向量直接当高质量语义检索嵌入用**：原始 MLM 预训练并未强制拉近同义句的 `[CLS]` 余弦距离，做双塔语义检索应采用经过对比学习微调的句向量或排除 `PAD` 后的有效词均值池化。
- **在几十条单场景机器人演示数据上抓起预训练视觉骨干就开大步长全量微调**：随机初始化的动作头会在前几十步剧烈扭曲骨干特征（Feature Distortion），导致实验室离线满分、换块桌布或换盏灯当场瘫痪；应坚持先冻结骨干做 Linear Probe 预热任务头（LP-FT）或使用 LoRA。
- **误以为调低解码温度 $\tau$ 改变了语言模型本身的参考语料困惑度（PPL）**：标准 PPL 是在给定真实前缀（Teacher Forcing）且 $\tau=1$ 原始概率分布下评估的模型内在似然指标，与推理阶段采用什么解码采样器无关。

---

## 小结

- **注意力可见性与损失错位定义预训练流派**：**MLM / MAE** 依靠双向全可见编码从遮蔽上下文（文本 $15\%$、图像高达 $75\%$）中学习全局语义与空间表征；**CLM** 依靠下三角 $-\infty$ 因果掩码与目标右移一位学习自回归生成；**T5 / BART** 通过编码器-解码器交叉注意力统一源到目标的去噪重构。
- **工程掩码契约不容含糊**：必须将 `attention_mask`（决定谁能被注视，严防起始符复用 `PAD` 时首步全盲）与 `loss_mask`（用 `-100` 屏蔽未选中词与填充位，确保 `EOS` 正常受训）严格解耦，并用“未来输入干预测试”验证因果零泄漏。
- **解码采样整形输出分布**：温度缩放调控熵的尖锐度（$\tau=0$ 单独走贪心分支），Top-$p$ 核采样自适应截断长尾低概率噪声。
- **警惕 Feature Distortion，善用 LP-FT 与 LoRA**：当用小规模单一环境数据适配随机初始化的下游任务头时，直接全量微调会只旋转训练域子空间而撕裂跨环境特征对齐；先冻结骨干预热任务头再轻柔微调（**LP-FT**）或采用 **LoRA**，是守护具身模型分布外（OOD）泛化的核心准则。

---

## 练习与参考答案

1. **在 BERT 预训练中，对于那 $10\%$ 被抽中进入监督集合 $\mathcal{S}$ 却故意“保持原词不变”的位置，输入本身就是正确答案，模型是不是只要无脑把输入词原样复制输出就能拿满分？为什么这不会毁掉整个预训练？**
   - **参考答案**：不会沦为无脑复制。因为模型在看到任何一个未带 `[MASK]` 的普通词时，根本无法区分它属于“$85\%$ 不计损失的背景词”、“$15\% \times 10\%$ 保持原词的真值”还是“$15\% \times 10\%$ 被暗中偷换成的随机错误词”！如果模型无脑复制当前输入词，就会在随机替换分支上遭受巨额交叉熵重罚，因此它被迫在每一个位置都综合左右双向上下文来核验和表征词义。
2. **某同学用因果语言模型训练机械臂离散动作序列 `[BOS, a1, a2, a3, EOS, PAD, PAD]`，为了省事写了一行 `labels[labels == EOS] = -100` 把 `EOS` 和 `PAD` 一起从损失中屏蔽了。上线推理时会出现什么奇怪故障？**
   - **参考答案**：模型将永远不会主动输出 `EOS` 停止符（患上“停不下来综合征”），在完成抓取动作 `a3` 后继续胡乱自回归生成后续随机动作直到撞上最大长度上限 `max_tokens`！`PAD` 是无意义的批次对齐填充，必须置为 `-100` 屏蔽；而 `EOS` 代表“任务已完成、机械臂应立即停机收工”的关键决策状态，必须保留在 `targets` 的有效监督位置中。
3. **已知词表大小为 $4$ 的某步原始概率分布恰为 $[0.50, 0.20, 0.20, 0.10]$（对应 $\tau = 1$）。若开启核采样 `top_p = 0.60`，最终重归一化后的采样概率分布是什么？**
   - **参考答案**：按概率降序排列并使用稳定排序，第 0 号词累积概率为 $0.50 < 0.60$，加上第 1 号词（$0.20$）后累积概率达到 $0.70 \ge 0.60$ 首次跨过阈值，故最小核心集只包含前两个位置 $\{0, 1\}$，后两个位置归零。重归一化分母为 $0.50 + 0.20 = 0.70$，最终分布为 $[5/7, 2/7, 0.0, 0.0] \approx [0.7143, 0.2857, 0.0, 0.0]$。
4. **某团队基于预训练 DINOv2 视觉骨干，在实验室纯白桌面上采集了 $60$ 条抓苹果遥操作轨迹，接上随机初始化的三层 MLP 动作头后以统一学习率 `3e-4` 全量微调了 $100$ 轮。实验室白桌成功率达 $98\%$，但垫上一块格子餐布后成功率暴跌至 $10\%$。请用本章理论解释原因并给出两条立即可行的修复方案。**
   - **参考答案**：这是典型的**特征扭曲（Feature Distortion）**现象。训练初期随机初始化的 MLP 动作头预测误差极大，大步长反向梯度仅沿纯白桌面图像子空间剧烈旋转修改了 DINOv2 骨干权重，破坏了 DINOv2 原本对格子纹理等分布外（OOD）背景具备的特征不变性与对齐结构。**修复方案**：（1）改用 **LP-FT 两阶段策略**——先完全冻结 DINOv2 骨干把 MLP 动作头训练收敛，再以极小学习率（如 `1e-5`）解冻微调；（2）或者全程冻结 DINOv2 主干，仅注入低秩适配器 **LoRA** 并配合视觉背景纹理增强。

---

## 参考与来源

- Jacob Devlin, Ming-Wei Chang, Kenton Lee & Kristina Toutanova, [*BERT: Pre-training of Deep Bidirectional Transformers for Language Understanding*](https://arxiv.org/abs/1810.04805), *NAACL*, 2019 — 确立双向上下文掩码语言模型（MLM）与预训练-微调范式的奠基论文。
- Alec Radford et al., *Language Models are Unsupervised Multitask Learners (GPT-2)*, OpenAI, 2019 & Tom B. Brown et al., [*Language Models are Few-Shot Learners (GPT-3)*](https://arxiv.org/abs/2005.14165), *NeurIPS*, 2020 — 推动大规模因果自回归建模与上下文学习的核心文献。
- Colin Raffel et al., [*Exploring the Limits of Transfer Learning with a Unified Text-to-Text Transformer (T5)*](https://arxiv.org/abs/1910.10683), *JMLR* 21(140), 2020 — 系统比较编码器-解码器结构与跨度哨兵重构目标的代表作。
- Kaiming He et al., [*Masked Autoencoders Are Scalable Vision Learners (MAE)*](https://arxiv.org/abs/2111.06377), *CVPR*, 2022 — 揭示视觉高冗余特性并提出 $75\%$ 高比例遮蔽非对称自编码架构的里程碑论文。
- Ari Holtzman, Jan Buys, Li Du, Maxwell Forbes & Yejin Choi, [*The Curious Case of Neural Text Degeneration*](https://arxiv.org/abs/1904.09751), *ICLR*, 2020 — 剖析贪心/纯采样退化现象并提出 Top-$p$（Nucleus）核采样的经典工作。
- Ananya Kumar, Aditi Raghunathan, Robbie Jones, Tengyu Ma & Percy Liang, [*Fine-Tuning Can Distort Pretrained Features and Underperform Out-of-Distribution*](https://arxiv.org/abs/2202.10054), *ICLR* (Oral), 2022 — 从子空间几何严格证明全量微调引发特征扭曲（Feature Distortion）并提出 LP-FT 两阶段微调法的必读经典。
