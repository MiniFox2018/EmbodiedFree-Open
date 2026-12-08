# 07 · Embedding 与检索模型训练

> **学习目标**：从零掌握稠密向量表征（Embedding）的几何契约与单位超球面距离等价定理，吃透双塔编码器（Bi-Encoder 海量召回）、多向量晚交互（MaxSim）与交叉编码器（Cross-Encoder 精排）的算力延迟权衡，能够手推并实现 InfoNCE 对比学习损失、温度缩放梯度与难负例挖掘（Hard Negatives），规范计算 `Recall@K` 与 `MRR` 检索指标，并将其迁移至机器人跨模态视觉-语言场景经验库（Episodic Memory）技能检索。

> **前置建议**：建议先掌握词元嵌入、自注意力机制与离线评测统计基础，可参考 [02 · 文本、Tokenizer 与 Embedding](../llm-foundations/02-文本-Tokenizer与Embedding.md)、[03 · Attention 机制](../llm-foundations/03-Attention机制.md) 与 [06 · 评测体系、统计实验管理与具身闭环验证](./06-评测与实验管理.md)。

---

## 1. 从“字面找词”到“几何语义地图”：Embedding 的空间契约

### 1.1 为什么传统关键词检索与原生生成式 LLM 都做不好语义召回？

假设你在维护一台六轴工业机械臂的安全手册库。当现场工程师在终端焦急地输入查询：*“机械臂眼看要撞上操作台了怎么立刻刹停？”*，而知识库里对应的标准规程写着：*“紧急工况下拍下蘑菇头急停开关以切断伺服抱闸电源”*。

如果只用经典的词频倒排算法（如 BM25），这两句话除了虚词几乎没有任何字面词汇重合，检索得分接近于零——这就是信息检索领域经典的**词汇鸿沟（Lexical Gap）**。要跨越字面差异捕捉深层意图，我们需要把查询（Query）与候选文档（Document / Passage）映射进同一个连续向量空间 $\mathbb{R}^d$，让语义相近、能够构成“提问—解答”关系的样本在几何距离上彼此靠拢，无关或条件相悖的样本彼此推远。

此时初学者常会产生第二个疑问：*“既然我已经有一个微调好的生成式大语言模型（如 Llama 或 Qwen），直接抽出它最后一层的隐藏向量求个平均，不就能当 Embedding 用了吗？”*

答案是否定的。原生自回归语言模型使用单向因果掩码（Causal Mask）训练，第 $t$ 个词只能看到左侧上文而看不见右侧下文，其隐藏态天然专为“预测下一个词的概率分布”服务；更致命的是，未经对比学习校准的语言模型隐藏空间普遍存在严重的**各向异性（Anisotropy，又称锥形拥挤效应）**——高频句式与主干维度的激活值极大，导致两句毫无关系的文本算出的余弦相似度也动辄高达 `0.85` 以上，丧失了精细区分正负样本的几何分辨率。因此，高质量检索表征必须经过专门的**对比学习（Contrastive Learning）**重塑空间几何。

### 1.2 余弦相似度、点积与欧氏距离的单位超球面等价定理

给定两个非零向量 $\mathbf{q}, \mathbf{d} \in \mathbb{R}^d$，工程中最常打交道的三种相似度/距离度量分别是：
- **内积（Dot Product）**：$\operatorname{dot}(\mathbf{q}, \mathbf{d}) = \mathbf{q}^\top \mathbf{d} = \sum_{k=1}^{d} q_k d_k$，同时受向量夹角与向量模长（L2 范数 $\|\mathbf{x}\|_2 = \sqrt{\sum_k x_k^2}$）支配。
- **余弦相似度（Cosine Similarity）**：剥离模长干扰，纯粹衡量两个向量在空间中的方向夹角余弦，取值范围为 $[-1, 1]$：

$$\cos(\mathbf{q}, \mathbf{d}) = \frac{\mathbf{q}^\top \mathbf{d}}{\|\mathbf{q}\|_2 \|\mathbf{d}\|_2}$$

- **平方欧氏距离（Squared L2 Distance）**：衡量两点之间的直线距离平方：$\|\mathbf{q} - \mathbf{d}\|_2^2 = \sum_{k=1}^{d} (q_k - d_k)^2$。

在检索工程中，只要我们先将查询向量与文档向量各自做 **L2 单位归一化**（即令 $\hat{\mathbf{q}} = \mathbf{q} / \|\mathbf{q}\|_2$，$\hat{\mathbf{d}} = \mathbf{d} / \|\mathbf{d}\|_2$，使所有向量落到半径为 $1$ 的单位超球面上），展开平方欧氏距离立刻得到一条极其优美的恒等式：

$$\|\hat{\mathbf{q}} - \hat{\mathbf{d}}\|_2^2 = \|\hat{\mathbf{q}}\|_2^2 + \|\hat{\mathbf{d}}\|_2^2 - 2\hat{\mathbf{q}}^\top \hat{\mathbf{d}} = 2 - 2\cos(\mathbf{q}, \mathbf{d})$$

这条公式揭示了检索索引选型的核心定理：**在单位超球面上，按余弦相似度降序排列、按内积降序排列、按欧氏距离升序排列，给出的候选排名 100% 严格等价！** 这正是生产级向量数据库（如 FAISS、Milvus、Qdrant）普遍在入库前先做一次 L2 归一化，随后在线直接调用硬件极速内积（Maximum Inner Product Search, MIPS）指令代替昂贵除法开方的数学根基。反之，若忘记归一化就直接算内积，模长较大的长文档或异常向量就会粗暴劫持排名。

### 1.3 编码空间契约、掩码池化与俄罗斯套娃表征（MRL）

将一段变长 Token 序列编码为单个定长向量 $\mathbf{v} \in \mathbb{R}^d$ 时，模型并不是即插即用的黑盒，而是受一套严格的**编码空间契约（Encoding Space Contract）**约束：
1. **池化方式必须与训练期锁死**：常见池化策略包括取句首特殊标记 `[CLS]`、取自回归序列末尾 `EOS` 隐藏态，以及最主流的**掩码均值池化（Masked Mean Pooling）**——仅对非填充有效位置 $m_t \in \{0, 1\}$ 求平均：$\mathbf{h} = \frac{\sum_{t=1}^{L} m_t \mathbf{H}_t}{\sum_{t=1}^{L} m_t}$。如果在批处理推理时漏乘了注意力掩码 $m_t$，把尾部补齐用的 `[PAD]` 向量混入均值，同一句话在不同批大小下就会算出截然不同的脏向量！
2. **同维度绝不代表同空间**：假设模型 A 与模型 B 输出的向量维度都是 `768`，它们的坐标轴语义旋转关系也完全不同；哪怕只是微调更新了底座权重、更换了分词截断长度或改变了查询指令前缀（如部分模型要求在查询前拼接 `"Represent this sentence for searching relevant passages: "` 而文档端不加），**都必须全量重刷离线文档向量库**，绝不可新旧向量混搜，更不可在维度不一致时将长向量静默截断去凑短向量。
3. **支持弹性截断的特例——俄罗斯套娃表征学习（Matryoshka Representation Learning, MRL）**：当亿级向量库的内存开销过高时（例如 `1` 亿条 `1024` 维 `float32` 原始数组仅裸载荷就高达 $10^8 \times 1024 \times 4 \approx 381.5\,\text{GiB}$），MRL 在训练期显式对一组前缀维度集合 $\mathcal{M} = \{64, 128, 256, 512, 1024\}$ 同时施加对比损失：

$$\mathcal{L}_{\text{MRL}} = \sum_{m \in \mathcal{M}} \lambda_m \mathcal{L}_{\text{InfoNCE}}\!\left(\operatorname{norm}(\mathbf{q}_{:m}),\, \operatorname{norm}(\mathbf{p}_{:m})\right)$$

这迫使编码器把最核心的粗粒度语义浓缩在前几十维，把细粒度补充信息依次排布在后段维度。只有经过 MRL 显式联合训练的模型，线上才能合法截取前 $m$ 维并**重新执行 L2 归一化**以折中存储与精度；未经 MRL 训练的普通向量一旦直接截断前段维度，排名就会发生不可预测的坍缩。

下面用纯 Python 与 NumPy 验证单位超球面三度量等价性、模长劫持反例以及 `[PAD]` 掩码池化的严格不变性：

```python
import numpy as np


def l2_normalize(x: np.ndarray, eps: float = 1e-12) -> np.ndarray:
    """沿最后一维执行单位 L2 归一化，显式拦截非有限值与零向量。"""
    x = np.asarray(x, dtype=np.float64)
    if not np.isfinite(x).all():
        raise ValueError("输入向量包含 NaN 或 Inf 非有限值")
    norms = np.linalg.norm(x, axis=-1, keepdims=True)
    if np.any(norms < eps):
        raise ValueError("零向量或近零向量不存在余弦方向")
    return x / norms


def masked_mean_pool(token_embs: np.ndarray, valid_mask: np.ndarray) -> np.ndarray:
    """仅对非 [PAD] 有效位置求均值池化，并投影至单位超球面。"""
    mask = valid_mask[..., None].astype(np.float64)
    lengths = mask.sum(axis=1)
    if np.any(lengths == 0):
        raise ValueError("有效 Token 长度为 0，拒绝生成伪零向量")
    pooled = (token_embs * mask).sum(axis=1) / lengths
    return l2_normalize(pooled)


# 1. 验证单位超球面上 余弦 / 内积 / 平方欧氏距离 排名等价，以及未归一化模长劫持
q_raw = np.array([1.0, 0.2])
docs_raw = np.array([
    [0.9, 0.2],    # 候选 0：方向几乎完全重合，模长约 0.92
    [5.0, 4.0],    # 候选 1：方向明显偏离，但模长高达 6.40（高范数干扰项）
    [-0.5, 0.8],   # 候选 2：钝角不相关项
])

q_unit, docs_unit = l2_normalize(q_raw), l2_normalize(docs_raw)
cos_scores = docs_unit @ q_unit
l2_sq_dist = np.sum((docs_unit - q_unit) ** 2, axis=1)
raw_dots = docs_raw @ q_raw

assert np.allclose(l2_sq_dist, 2.0 - 2.0 * cos_scores, atol=1e-12)
print(f"单位余弦得分: {np.round(cos_scores, 4).tolist()} -> 排名: {np.argsort(-cos_scores).tolist()}")
print(f"单位 L2^2 距离: {np.round(l2_sq_dist, 4).tolist()} -> 排名: {np.argsort(l2_sq_dist).tolist()}")
print(f"未归一化点积: {np.round(raw_dots, 4).tolist()} -> 排名: {np.argsort(-raw_dots).tolist()} (被高模长候选 1 劫持！)")

# 2. 验证尾部追加任意垃圾 [PAD] 向量时，Masked Mean Pooling 输出严格不变
seq_clean = np.array([[[1.2, -0.4], [0.8, 1.6]]])
seq_padded = np.array([[[1.2, -0.4], [0.8, 1.6], [9.9, -9.9], [5.5, 5.5]]])
emb_a = masked_mean_pool(seq_clean, np.array([[True, True]]))
emb_b = masked_mean_pool(seq_padded, np.array([[True, True, False, False]]))
print(f"屏蔽尾部 [PAD] 前后向量最大绝对偏差: {np.max(np.abs(emb_a - emb_b)):.1e}")
```

运行输出：

```text
单位余弦得分: [0.9998, 0.8882, -0.3534] -> 排名: [0, 1, 2]
单位 L2^2 距离: [0.0005, 0.2236, 2.7068] -> 排名: [0, 1, 2]
未归一化点积: [0.94, 5.8, -0.34] -> 排名: [1, 0, 2] (被高模长候选 1 劫持！)
屏蔽尾部 [PAD] 前后向量最大绝对偏差: 0.0e+00
```

---

## 2. 召回与精排的架构博弈：双塔编码器 vs 交叉编码器

### 2.1 心智模型：「档案馆卡片预检索」与「专家逐字并排质证」

为什么现代搜索、RAG 与具身知识库几乎清一色采用**“粗召回（Retrieval）+ 重排序（Reranking）”**的两阶段甚至三阶段漏斗，而不是用一个最强模型直接从头排到尾？我们可以借助认知工作流隐喻看穿其中的算力与信息论矛盾：

- **双塔编码器（Bi-Encoder）就像“给百万册藏书提前写好主题索引卡”**：馆员在闭馆期间（离线阶段）把每本书独立浓缩成一张固定格式的坐标卡存入索引柜；读者提问时（在线阶段），只需花几毫秒给问题也写一张坐标卡，去柜子里快速比对坐标即可捞出前 100 本候选书。它的速度极快，但因为馆员写书卡时**根本不知道未来读者会问什么细节**，一整页复杂的表格、否定词或限定数字被迫挤压进同一个 $d$ 维向量里，不可避免存在**单向量信息瓶颈（Information Bottleneck）**。
- **交叉编码器（Cross-Encoder）就像“请资深专家把问题与候选书摊在桌上逐句对质”**：专家同时盯着问题的每一个限定词（如*“不可报销”*、*“逆时针”*、*“低于 50°C”*）和文档的每一处上下文交叉比对，精准给出相关性判分。但专家会诊**完全无法提前缓存**——面对每一个新问题，都必须把所有候选书重新读一遍！

### 2.2 张量流向与百万级文档延迟算术

把上述直觉翻译为精确的 Transformer 张量流向与时间复杂度，两者的工程边界一目了然：

```text
【阶段一：双塔编码器 Bi-Encoder（独立编码，支持离线索引，负责百万 -> Top-100 海量召回）】
  Query [L_q] ──► Encoder_Q ──► Pool & L2 Norm ──► q [d] ┐
                                                         ├──► 内积 q^T d (近似最近邻 ANN, < 10 ms)
  Doc   [L_d] ──► Encoder_D ──► Pool & L2 Norm ──► d [d] ┘    (百万级文档向量全部离线预计算落盘！)

【阶段二：交叉编码器 Cross-Encoder（序列拼接，全注意力交互，负责 Top-100 -> Top-5 精排）】
  [CLS] + Query + [SEP] + Doc_k + [SEP]  (总长 L = L_q + L_d + 3, 批大小 N = 100)
                     │
                     ▼
     共享 Transformer 层：Self-Attention 矩阵形状 [L, L]
     (Query 每个词直接与 Doc_k 每个词双向计算 QK^T / sqrt(d_head)，无需额外建 CrossAttention 模块！)
                     │
                     ▼
          CLS / Masked Mean 池化 ──► 线性标量头 w^T h + b ──► 相关性 Logit s_k
```

我们来算一笔硬核延迟账：假设知识库有 $M = 1,000,000$ 篇文档，单次编码器前向推理耗时约 `2 ms`（合批单条等效耗时 `0.2 ms`）。
- 若直接用 **Cross-Encoder** 暴力扫描全库：每来一条用户查询，都得把查询与 $10^6$ 篇文档逐一拼接过一遍完整的自注意力网络，单次查询耗时高达 $10^6 \times 0.2\,\text{ms} = 200\,\text{s}$（超过三分钟），线上服务直接瘫痪！
- 若采用 **Bi-Encoder 召回 + Cross-Encoder 精排漏斗**：$10^6$ 篇文档离线算好向量建好 HNSW 图索引；线上先跑 1 次查询塔编码（`2 ms`）+ ANN 检索（`3 ms`）捞出 `Top-100` 候选，再将这 `100` 对 `(Query, Doc)` 拼成一个 Batch 送入 Cross-Encoder 并行推理（约 `20 ms`），端到端总耗时仅 **`25 ms`**，兼具海量吞吐与词元级细粒度判别力！

### 2.3 多粒度检索范式对比与“粗召回天花板”铁律

除了稠密双塔与交叉精排，工程界还发展出了学习型稀疏表示（如 BGE-M3 Sparse / SPLADE，保留精确料号与专有名词匹配）以及**多向量晚交互（Late Interaction，如 ColBERT 与视觉文档检索模型 ColPali）**。晚交互保留查询的每个有效词向量 $\{\hat{\mathbf{q}}_i\}_{i \in V_q}$ 与文档/页面每个 Patch 向量 $\{\hat{\mathbf{d}}_j\}_{j \in V_d}$，在线通过 **MaxSim 算子**求每个查询词在文档中的最佳局部匹配之和：

$$s_{\text{MaxSim}}(q, d) = \sum_{i \in V_q} \max_{j \in V_d} \left(\hat{\mathbf{q}}_i^\top \hat{\mathbf{d}}_j\right)$$

> **工程防坑提示**：实现 `MaxSim` 时，文档侧的 `[PAD]` 填充位置必须在取 `max` 之前严格过滤或置为 $-\infty$！如果粗心把 `[PAD]` 填成全 `0` 向量留在矩阵里，当某查询词与文档所有真实词的余弦相似度均为负数（如 `-0.3`）时，`max(-0.3, 0.0)` 就会错选填充位并把得分虚增为 `0.0`。

| 范式类别 | 文档离线表示形态 | 在线打分算子 | 核心优势 | 存储与延迟代价 | 漏斗定位 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **稀疏词权（BM25 / SPLADE）** | 词表稀疏权重倒排表 | 倒排交集加权和 | 精确锁定错误码、零件编号、罕见术语 | 倒排索引紧凑，毫秒级响应 | 多路粗召回（字面路） |
| **稠密双塔（Bi-Encoder）** | 单条定长向量 $\mathbf{d} \in \mathbb{R}^d$ | 单次内积 $\hat{\mathbf{q}}^\top \hat{\mathbf{d}}$ | 跨越同义改写与跨模态语义鸿沟，极易扩展 | 每百万条 `768` 维 FP16 约 `1.43 GiB` | 多路粗召回（语义路） |
| **晚交互（ColBERT / ColPali）** | 词/视觉块矩阵 $\mathbf{D} \in \mathbb{R}^{N_d \times d'}$ | `MaxSim` 局部最大和 | 兼顾离线预编码与局部细粒度图文区域对齐 | 向量数暴增百倍，需配合量化压缩 | 中间粗排或高精图文检索 |
| **交叉编码（Cross-Encoder）** | **无法离线预存语义向量** | 拼接序列全注意力标量头 | 精准识别否定、数值比较、实体错配与逻辑约束 | 在线计算昂贵，严格受限于候选池大小 $N$ | 漏斗末端 Top-$N$ 精排 |

请牢记漏斗设计的**粗召回天花板铁律（Recall Ceiling）**：如果阶段一粗召回的 `Top-N`（如 $N = 50$）把真正包含答案的黄金文档漏在了第 51 名之外，下游的 Cross-Encoder 哪怕准确率是神仙级的 `100%`，也绝对无法无中生有把它救回来！调优检索管道永远要先保粗排 `Recall@N`，再抓精排 `MRR / NDCG@K`。

---

## 3. 对比学习的数学心脏：InfoNCE 损失、温度系数与梯度动力学

### 3.1 从“批内连连看”推导 InfoNCE 与跨模态对称目标

双塔编码器究竟是如何训练出来的？核心武器正是 **InfoNCE（Noise-Contrastive Estimation）对比损失**。

设一个训练批次（Batch）包含 $B$ 对已完成单位归一化的“查询—正例文档”配对 $\{(\hat{\mathbf{q}}_i, \hat{\mathbf{p}}_i)\}_{i=1}^{B}$。为了不额外编码海量负例，最巧妙的做法是采用**批内负例（In-Batch Negatives）**：对第 $i$ 个查询 $\hat{\mathbf{q}}_i$ 而言，$\hat{\mathbf{p}}_i$ 是它的唯一标准正例，而同一批次内其他 $B - 1$ 个样本的正例 $\{\hat{\mathbf{p}}_j\}_{j \neq i}$ 天然充当它的负例！将它们拼成矩阵 $\mathbf{Q}, \mathbf{P} \in \mathbb{R}^{B \times d}$，除以温度超参数 $\tau > 0$，即得到 $B \times B$ 的相似度 Logits 矩阵 $\mathbf{S} = \frac{1}{\tau}\mathbf{Q}\mathbf{P}^\top$：

$$\mathcal{L}_{\text{InfoNCE}} = -\frac{1}{B} \sum_{i=1}^{B} \log \frac{\exp\!\left(\hat{\mathbf{q}}_i^\top \hat{\mathbf{p}}_i / \tau\right)}{\sum_{j=1}^{B} \exp\!\left(\hat{\mathbf{q}}_i^\top \hat{\mathbf{p}}_j / \tau\right)}$$

仔细端详上面的公式，它的物理本质无比清澈：**InfoNCE 就是把每一行看作一道“$B$ 选 $1$ 多分类选择题”，真值标签恰好落在主对角线 $j = i$ 上，然后求标准交叉熵损失！**
- 注意概率边界：Softmax 算出的 $P_{ii}$ 只代表“在当前这 $B$ 个候选里 $\hat{\mathbf{p}}_i$ 排在最前的相对置信度”，绝不代表“这段资料在客观世界为真的绝对概率”；对任意一行同时加上常数 $c$（如 $+10000$），Softmax 输出与损失严格不变（这正是利用最大值平移 `S - max(S)` 防止指数溢出的数学依据）。
- **跨模态双向对称扩展（CLIP 目标）**：在训练图文或视觉-语言检索模型时，既要“以图搜文（按行做 Softmax 得到 $\mathcal{L}_{q \to p}$）”，也要“以文搜图（按列做 Softmax 得到 $\mathcal{L}_{p \to q}$）”，总损失取两者均值 $\mathcal{L}_{\text{CLIP}} = \frac{1}{2}(\mathcal{L}_{q \to p} + \mathcal{L}_{p \to q})$——切忌把列方向误写成再做一遍行方向 Softmax！

### 3.2 小维度手算推演：为什么温度系数 $\tau$ 是“难负例聚光灯”？

初学者看到余弦相似度取值在 $[-1, 1]$ 之间时，常困惑为什么要多此一举除以一个很小的温度系数 $\tau$（例如 `0.05` 或 `0.07`）？我们亲手算一个三维候选的小例子便豁然开朗！

假设查询 $\hat{\mathbf{q}}$ 面对三个候选：正例余弦为 `0.82`，一条极具迷惑性的难负例余弦为 `0.76`，一条风马牛不相及的简单负例余弦为 `0.10`。对第 $i$ 行得分 $s_{ij} = \text{cos}_{ij} / \tau$ 求导可知，损失函数推开第 $j$ 个负例的排斥力正比于该负例分到的 Softmax 概率 $p_{ij}$：
- **如果不设低温缩放（令 $\tau = 1.0$）**：三个候选的指数分别为 $e^{0.82} \approx 2.27$、$e^{0.76} \approx 2.14$、$e^{0.10} \approx 1.11$。此时连早已离得很远的简单负例（`0.10`）竟然还分走了 $1.11 / (2.14 + 1.11) \approx \mathbf{34.1\%}$ 的排斥梯度！编码器把超过三分之一的宝贵更新步幅浪费在“继续暴打死老虎”上，而对贴在眼皮底下的难负例（`0.76`）缺乏足够推力。
- **当引入低温（令 $\tau = 0.05$）**：Logits 瞬间拉开为 `16.4`、`15.2` 与 `2.0`！简单负例与难负例的指数比变为 $e^{2.0 - 15.2} = e^{-13.2} \approx 1.85 \times 10^{-6}$，**`100.0%` 的排斥梯度像激光聚光灯一样全部集中轰击在那条 `0.76` 的难负例上**，逼迫编码器全力拉开正例与难负例的细微差距！

当然，$\tau$ 绝不是越小越好：如果数据集中混有未清洗干净的标注噪声（把其实正确的另一条答案错标成了负例），过小的 $\tau$（如 `< 0.01`）会对这条“假负例”施以极端的排斥梯度，直接撕裂语义空间导致训练震荡崩溃。

> **分布式与显存工程边界**：许多同学为了追求大 Batch 对比学习效果，在单卡上把 `micro_batch_size = 8` 配合 `gradient_accumulation_steps = 16` 凑出等效 128 的大批量。请注意：**普通梯度累积只是把 16 次独立小前向的梯度简单相加，每次前向时每个查询依然只能看到同微批内的 7 个负例，负例视野根本没有扩大到 127！** 若要在有限显存下真正扩大批内负例池，必须使用跨卡特征收集（`all_gather` 并保留当前卡梯度回传链路）或梯度缓存技术（GradCache）。

下面用纯 NumPy 实现数值稳定的单向/双向 InfoNCE 损失与解析梯度，并用中心有限差分验证梯度精度：

```python
import numpy as np


def l2_norm_rows(x: np.ndarray) -> np.ndarray:
    return x / np.linalg.norm(x, axis=-1, keepdims=True)


def infonce_loss_and_grad(
    q_unit: np.ndarray, p_unit: np.ndarray, tau: float = 0.07, symmetric: bool = False
) -> tuple[float, np.ndarray]:
    """计算单位向量矩阵 Q, P 的 InfoNCE 损失及关于打分矩阵 S = QP^T/tau 的解析梯度。"""
    b = q_unit.shape[0]
    logits = (q_unit @ p_unit.T) / tau  # 形状 [B, B]
    eye = np.eye(b)

    # 行方向 Log-Sum-Exp 数值稳定计算 (Query -> Passage)
    row_shift = logits - logits.max(axis=1, keepdims=True)
    row_log_p = row_shift - np.log(np.exp(row_shift).sum(axis=1, keepdims=True))
    row_probs = np.exp(row_log_p)
    loss_q2p = -np.sum(eye * row_log_p) / b
    grad_s = (row_probs - eye) / b

    if symmetric:
        # 列方向 Softmax (Passage -> Query，用于跨模态 CLIP 双塔对齐)
        col_shift = logits - logits.max(axis=0, keepdims=True)
        col_log_p = col_shift - np.log(np.exp(col_shift).sum(axis=0, keepdims=True))
        col_probs = np.exp(col_log_p)
        loss_p2q = -np.sum(eye * col_log_p) / b
        return float(0.5 * (loss_q2p + loss_p2q)), 0.5 * (grad_s + (col_probs - eye) / b)

    return float(loss_q2p), grad_s


# 1. 验证温度系数 tau 对难负例排斥梯度的“聚光灯效应”
sims = np.array([0.82, 0.76, 0.10])  # [正例, 难负例, 简单负例]
for tau in (1.0, 0.05):
    z = sims / tau
    probs = np.exp(z - z.max()) / np.exp(z - z.max()).sum()
    hard_grad_share = probs[1] / (probs[1] + probs[2])
    print(f"温度 tau={tau:4.2f} | 正例概率={probs[0]:.4f} | 难负例分得排斥梯度占比={hard_grad_share*100:5.1f}%")

# 2. 用中心有限差分核验双向对称 InfoNCE 解析梯度精度
rng = np.random.default_rng(42)
Q = l2_norm_rows(rng.normal(size=(4, 8)))
P = l2_norm_rows(rng.normal(size=(4, 8)))
loss_val, analytic_dS = infonce_loss_and_grad(Q, P, tau=0.1, symmetric=True)

eps = 1e-6
S_base = (Q @ P.T) / 0.1
numeric_dS = np.zeros_like(S_base)
for i in range(4):
    for j in range(4):
        losses = []
        for delta in (+eps, -eps):
            S_p = S_base.copy()
            S_p[i, j] += delta
            rs = S_p - S_p.max(axis=1, keepdims=True)
            cs = S_p - S_p.max(axis=0, keepdims=True)
            lr = -np.trace(rs - np.log(np.exp(rs).sum(axis=1, keepdims=True))) / 4
            lc = -np.trace(cs - np.log(np.exp(cs).sum(axis=0, keepdims=True))) / 4
            losses.append(0.5 * (lr + lc))
        numeric_dS[i, j] = (losses[0] - losses[1]) / (2 * eps)

print(f"双向 InfoNCE 损失: {loss_val:.6f} | 解析梯度与有限差分最大误差: {np.max(np.abs(analytic_dS - numeric_dS)):.2e}")
```

运行输出：

```text
温度 tau=1.00 | 正例概率=0.4118 | 难负例分得排斥梯度占比= 65.9%
温度 tau=0.05 | 正例概率=0.7685 | 难负例分得排斥梯度占比=100.0%
双向 InfoNCE 损失: 3.455834 | 解析梯度与有限差分最大误差: 2.84e-10
```

---

## 4. 难负例挖掘（Hard Negatives）与防泄漏检索评测

### 4.1 随机负例、难负例与致命的“假负例”去噪

批内随机负例虽然免费，但很容易遇到瓶颈：假设一个 Batch 里第 1 条是*“财务差旅餐补标准”*，第 2 条是*“机械臂伺服电机接线图”*，模型只需学会区分“财务”与“机器人”这两个粗大主题，损失就降到了接近零。等到上线遇到*“市内加班打车费报销条件”*与*“跨城出差高铁票报销条件”*时，模型就会彻底傻眼。

要锻造出能识别否定词、数值阈值与精细动作方位的编码器，必须显式喂入三元组 `(query, positive, hard_negatives)` 中的**难负例（Hard Negatives）**——即**表面主题词汇高度重合，但关键实体、状态条件或因果方向不满足查询要求的候选文档**。工业界标准挖掘与去噪闭环如下：
1. **多路候选粗筛**：使用 BM25 或上一代基础 Embedding 模型为训练集每条 `query` 检索出 `Top-50` 高分文档（排除已知标注正例）。
2. **假负例去噪（Denoised Mining，最关键一步！）**：排在第 2 到第 5 名的未标注高分文档，往往不是负例，而是知识库中另一段同样能正确回答该问题的同义段落（即**假负例 False Negative**）！若不加甄别直接把它们当难负例狠推，就会产生灾难性的自相矛盾梯度。工程中通常调用高精度的教师 **Cross-Encoder**（或基于与正例得分的比例上限，如丢弃得分高于 `0.95 * score(q, pos)` 的候选）过滤掉疑似真答案，挑选排名居中偏前、确定无法回答问题的“真·难负例”；而在批内出现同一技能/同一事实的多条样本时，须构造**多正例掩码（Multi-Positive Mask）**将其并入正例或从负例分母中屏蔽。
3. **源头分组防泄漏切分**：训练集与验证/测试集绝不能仅按 `query` 字符串随机打散，而必须按**原始文档族、设备型号或物理场景实体**整组隔离，严禁用测试集的查询去语料库里挖难负例再回测该测试集！

### 4.2 检索评测核心指标手算：`Hit@K`、`Recall@K` 与 `MRR`

如第 06 章所述，对比损失下降只代表批内局部相对分类变好，真实能力必须在**完整冻结候选库**上评测排序指标。设评估集共有 $|Q|$ 条独立查询，对每条查询 $q$，完整候选库按得分降序排列（同分时必须按稳定的候选唯一 ID 升序决胜，防止字典遍历随机性造成指标波动），记其前 $K$ 名集合为 $\operatorname{Top}_K(q)$，真实相关文档集合为 $P_q$（$|P_q| \ge 1$），第一个命中的真实相关文档所在名次为 $\operatorname{rank}_1(q) \in \{1, 2, \dots, M\}$：

$$\operatorname{Hit@K} = \frac{1}{|Q|} \sum_{q \in Q} \mathbb{I}\!\left(|\operatorname{Top}_K(q) \cap P_q| \ge 1\right), \qquad \operatorname{Recall@K} = \frac{1}{|Q|} \sum_{q \in Q} \frac{|\operatorname{Top}_K(q) \cap P_q|}{|P_q|}$$

$$\operatorname{MRR} = \frac{1}{|Q|} \sum_{q \in Q} \frac{1}{\operatorname{rank}_1(q)}$$

我们手算核对两组极易混淆的边界：
- **单正例 vs 多正例分母**：当每条查询只有唯一标准答案（$|P_q| = 1$）时，`Hit@K` 与 `Recall@K` 数值相等（注意分母永远是查询总数 $|Q|$，绝不是 $K$！例如 4 条单正例查询的真值分别排在第 `[1, 3, 2, 4]` 名，则 $\operatorname{Recall@2} = 2/4 = 0.5$，$\operatorname{MRR} = \frac{1}{4}(1 + \frac{1}{3} + \frac{1}{2} + \frac{1}{4}) = \frac{25}{48} \approx 0.5208$）。而当某查询有 3 条互补有效证据（$|P_q| = 3$）且前 2 名找回了其中 1 条时，$\operatorname{Hit@2} = 1.0$，但宏平均 $\operatorname{Recall@2} = 1/3$！
- **重排阶段 `N = K` 时的指标不动点**：如果粗召回捞出 10 条候选，Cross-Encoder 仅对这 10 条做内部重排并全部保留，那么集合指标 `Recall@10` 恒定不变，真正体现重排价值的是对位次敏感的 **`Recall@1`、`MRR` 与 `NDCG@10`**。

下面用代码亲手核对单正例/多正例检索评测口径，并验证普通向量未经 MRL 训练直接截断前缀时的排名坍缩现象：

```python
import numpy as np


def compute_ir_metrics(
    score_matrix: np.ndarray, candidate_ids: list[int], gold_sets: list[set[int]], k: int
) -> dict[str, float]:
    """计算单正/多正通用的 Hit@K、宏平均 Recall@K 与 MRR（同分按候选 ID 升序稳定决胜）。"""
    hits, recalls, rrs = [], [], []
    for row, gold in zip(score_matrix, gold_sets):
        ranking = [cid for cid, _ in sorted(zip(candidate_ids, row), key=lambda x: (-x[1], x[0]))]
        top_k = set(ranking[:k])
        hit_cnt = len(top_k & gold)
        first_rank = next(idx for idx, cid in enumerate(ranking, start=1) if cid in gold)
        hits.append(1.0 if hit_cnt > 0 else 0.0)
        recalls.append(hit_cnt / len(gold))
        rrs.append(1.0 / first_rank)
    return {
        f"Hit@{k}": float(np.mean(hits)),
        f"Recall@{k}": float(np.mean(recalls)),
        "MRR": float(np.mean(rrs)),
    }


# 1. 对照单正例 (4条查询真值排名分别为 1, 3, 2, 4) 与多正例 (3条真值前2名仅命中1条) 的分母边界
cands = [10, 20, 30, 40]
scores_demo = np.array([
    [0.9, 0.7, 0.4, 0.1],  # 真值 10 排第 1
    [0.5, 0.8, 0.9, 0.2],  # 真值 10 排第 3
    [0.7, 0.9, 0.3, 0.1],  # 真值 10 排第 2
    [0.1, 0.3, 0.6, 0.9],  # 真值 10 排第 4
])
m_single = compute_ir_metrics(scores_demo, cands, [{10}, {10}, {10}, {10}], k=2)
m_multi = compute_ir_metrics(scores_demo[:1], cands, [{10, 30, 40}], k=2)

print(f"单正例评测 (K=2): Hit@2={m_single['Hit@2']:.4f}, Recall@2={m_single['Recall@2']:.4f}, MRR={m_single['MRR']:.4f} (=25/48)")
print(f"多正例评测 (K=2): Hit@2={m_multi['Hit@2']:.4f}, Recall@2={m_multi['Recall@2']:.4f} (3条有效证据仅召回1条)")

# 2. 反例验证：对未经 MRL 多前缀训练的普通 4 维向量盲目截取前 2 维，触发排名区分度坍缩
q_full = np.array([[1.0, 1.0, 0.0, 8.0]])
d_full = np.array([
    [1.0, 1.0, 0.0, 0.0],  # 候选 0：仅前两维巧合一致，完全缺失第 4 维核心特征
    [0.6, 0.6, 0.0, 8.0],  # 候选 1：全维空间真实最佳匹配
])
unit_rows = lambda x: x / np.linalg.norm(x, axis=1, keepdims=True)
full_best = int(np.argmax((unit_rows(q_full) @ unit_rows(d_full).T)[0]))
trunc_cos = (unit_rows(q_full[:, :2]) @ unit_rows(d_full[:, :2]).T)[0]
print(f"全维(4D)最佳匹配: 候选 {full_best} | 盲目截断至 2D 后余弦得分: {np.round(trunc_cos, 4).tolist()} (区分度完全丧失！)")
```

运行输出：

```text
单正例评测 (K=2): Hit@2=0.5000, Recall@2=0.5000, MRR=0.5208 (=25/48)
多正例评测 (K=2): Hit@2=1.0000, Recall@2=0.3333 (3条有效证据仅召回1条)
全维(4D)最佳匹配: 候选 1 | 盲目截断至 2D 后余弦得分: [1.0, 1.0] (区分度完全丧失！)
```

### 4.3 交叉编码精排器（Cross-Encoder）的监督损失与过拟合防线

当训练阶段二的 Cross-Encoder 精排器时，输入从双塔独立序列变成了拼接对 `(query, doc)`，输出是未经激活的标量 Logit $s_i \in (-\infty, +\infty)$，常见两类训练目标：
- **二元交叉熵（BCEWithLogitsLoss）**：标签 $y_i \in \{0, 1\}$，直接以原始 Logit 计算稳定对数损失 $\ell_i = \log(1 + e^{s_i}) - y_i s_i$（切忌在进损失函数前手动多套一层 `sigmoid`！）。注意推理时 $\sigma(s_i)$ 虽落在 $(0, 1)$ 区间，但在未做独立温度校准前，不同查询之间的原始分数不能共用同一个拒答概率硬阈值。
- **成对或列表排序损失（Pairwise Margin / Listwise Cross-Entropy）**：在同一查询的一正多负组 $\{s^+, s_1^-, \dots, s_G^-\}$ 上最大化正例相对概率 $-\log \frac{\exp(s^+)}{\exp(s^+) + \sum_g \exp(s_g^-)}$，或用知识蒸馏对齐更大规模教师模型的软分布。训练全程必须同步监控**未见文档族留出集（Held-out Document Families）**上的验证损失与 `MRR`——小样本微调过多轮次时，极易出现“训练集正负分差越拉越大、独立文档族验证损失却急剧恶化”的实体记忆过拟合。

---

## 5. 具身深度融合：机器人跨模态视觉-语言场景经验库检索

### 5.1 为什么 VLA 机器人需要“情景记忆检索（Episodic Skill Retrieval）”？

在具身智能前沿架构（如 **Retrieval-Augmented VLA / RICL** 与长程家用服务机器人）中，Embedding 与两阶段检索早已跳出纯文本问答，直接充当机器人的**海马体情景记忆（Episodic Memory）检索中枢**。

试想一台部署在真实厨房与化工厂车间的双臂机器人：环境里每天都会涌现罕见的长尾工况——比如*“碗底沾有洗洁精泡沫极易打滑”*、*“某型号红色泄压阀必须逆时针左旋开启，顺时针右旋则是锁死加压”*。如果每遇到一种新器具就重新微调百亿参数的 VLA 基座模型，不仅算力高昂，还会引发灾难性遗忘。

更优雅的工程架构是维护一座**跨模态视觉-语言经验库**：每当人类遥操作员成功示范了一次高难工况，系统就将当时的**关键帧视觉表征 + 任务语言描述 + 物理环境状态标签**联合编码为键向量 $\hat{\mathbf{d}}_k$ 存入向量库，关联的值（Value）则是对应的**专家参考动作块轨迹（Action Chunk）、柔顺力控阻尼参数与安全禁忌提示**。在线执行时：
1. 机器人将当前相机画面与用户口头指令融合编码为在线查询向量 $\hat{\mathbf{q}}$；
2. 通过经**难负例对比训练**的双塔编码器毫秒级召回最匹配的 `Top-K` 历史经验，必要时经交叉特征精排器核验细粒度物理约束，再作为上下文示范（In-Context Demonstration）注入策略网络！

请特别体会这里**难负例挖掘**的生死攸关性：对于视觉编码器而言，同一个“红色气阀”在背景光照下的粗粒度视觉特征极其显眼，而“逆时针开启”与“顺时针关闭”仅体现在细微箭头标识或指令动词上。如果训练检索器时只用随机负例（拿“抓陶瓷碗”给“拧气阀”当负例），编码器只会盯着“是不是红气阀”，以接近 `50%` 的瞎猜概率把“紧急关闭阀门”的轨迹错检给“泄压开启阀门”，在物理车间酿成严重事故！

### 5.2 实战演练：纯 NumPy 训练与评测机器人跨模态技能检索器

下面我们用纯 NumPy 构建一套完整的跨模态技能经验库对比训练与评测实验，亲眼对比**仅用简单负例训练**与**引入同物体反向条件难负例 + 多正例掩码去假负例训练**在 `180` 次带传感器噪声的在线机器人检索中的云泥之别：

```python
import numpy as np

SKILL_BANK_META = [
    "skill_0: 陶瓷碗 + 台面水渍 -> 降速侧壁防滑抓取",
    "skill_1: 陶瓷碗 + 干燥台面 -> 常规顶部快速抓取",
    "skill_2: 红色气阀 + 逆时针左旋 -> 泄压开启阀门",
    "skill_3: 红色气阀 + 顺时针右旋 -> 紧急关闭阀门",
    "skill_4: 工业插头 + 垂直对准 -> 柔顺力控盲插",
    "skill_5: 工业插头 + 卡扣释放 -> 按压解锁拔出",
]

# 8 维合成多模态特征：[0:2] 显著粗物体类别, [2:5] 幅度微弱的细粒度物理条件, [5:8] 强光照与背景噪声
COARSE_OBJ = np.array([[2.0, 0.0], [2.0, 0.0], [0.0, 2.0], [0.0, 2.0], [-1.5, -1.5], [-1.5, -1.5]])
FINE_COND = np.array([
    [0.45, 0.0, 0.0], [-0.45, 0.0, 0.0],
    [0.0, 0.45, 0.0], [0.0, -0.45, 0.0],
    [0.0, 0.0, 0.45], [0.0, 0.0, -0.45],
])


def sample_episodes(n_repeats: int, seed: int) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    g = np.random.default_rng(seed)
    qs, ds, labels = [], [], []
    for _ in range(n_repeats):
        for sid in range(6):
            qs.append(np.concatenate([COARSE_OBJ[sid], FINE_COND[sid], g.normal(0.0, 1.2, 3)]))
            ds.append(np.concatenate([COARSE_OBJ[sid], FINE_COND[sid], g.normal(0.0, 1.2, 3)]))
            labels.append(sid)
    return np.array(qs), np.array(ds), np.array(labels)


def train_bi_encoder(
    train_q: np.ndarray, train_d: np.ndarray, train_y: np.ndarray,
    use_hard_negatives: bool, steps: int = 180, lr: float = 0.08, tau: float = 0.15
) -> np.ndarray:
    """用解析梯度训练双塔共享投影头 W (8 -> 6 维)，严格穿过 L2 归一化层反向传播。"""
    g = np.random.default_rng(2026)
    W = g.normal(0.0, 0.2, size=(8, 6))
    for _ in range(steps):
        if use_hard_negatives:
            # 挖掘同物体相反物理条件的难负例入批（如 逆时针开阀 vs 顺时针关阀）
            grp = int(g.choice([0, 2, 4]))
            idx = [i for i, y in enumerate(train_y) if y in (grp, grp + 1)][:16]
        else:
            # 仅采样不同粗类别的简单负例（碗 vs 气阀 vs 插头），批内无同物体条件冲突
            idx = [int(np.where(train_y == c)[0][g.integers(0, 40)]) for c in (0, 2, 4)]

        Xq, Xd, yb = train_q[idx], train_d[idx], train_y[idx]
        Zq_raw, Zd_raw = Xq @ W, Xd @ W
        nq = np.linalg.norm(Zq_raw, axis=1, keepdims=True)
        nd = np.linalg.norm(Zd_raw, axis=1, keepdims=True)
        Zq, Zd = Zq_raw / nq, Zd_raw / nd

        # 构造多正例均匀目标掩码：防止同批内相同技能样本被误当成负例互相排斥！
        pos_mask = (yb[:, None] == yb[None, :]).astype(np.float64)
        target = pos_mask / pos_mask.sum(axis=1, keepdims=True)

        logits = (Zq @ Zd.T) / tau
        logits -= logits.max(axis=1, keepdims=True)
        probs = np.exp(logits) / np.exp(logits).sum(axis=1, keepdims=True)
        dS = (probs - target) / (len(idx) * tau)

        # L2 单位归一化层的精确雅可比链式法则反传
        dZq, dZd = dS @ Zd, dS.T @ Zq
        dZq_raw = (dZq - Zq * np.sum(dZq * Zq, axis=1, keepdims=True)) / nq
        dZd_raw = (dZd - Zd * np.sum(dZd * Zd, axis=1, keepdims=True)) / nd
        W -= lr * (Xq.T @ dZq_raw + Xd.T @ dZd_raw)
    return W


def evaluate_skill_bank(W: np.ndarray, queries: np.ndarray, bank: np.ndarray, gt: np.ndarray):
    qz = queries @ W / np.linalg.norm(queries @ W, axis=1, keepdims=True)
    bz = bank @ W / np.linalg.norm(bank @ W, axis=1, keepdims=True)
    scores = qz @ bz.T
    ranks = []
    for row, gold in zip(scores, gt):
        order = sorted(range(len(row)), key=lambda cid: (-row[cid], cid))  # 同分按 ID 升序稳定决胜
        ranks.append(order.index(int(gold)) + 1)
    r_arr = np.array(ranks)
    return float(np.mean(r_arr <= 1)), float(np.mean(r_arr <= 2)), float(np.mean(1.0 / r_arr)), scores


tr_q, tr_d, tr_y = sample_episodes(40, seed=101)
_, skill_bank, _ = sample_episodes(1, seed=202)    # 冻结 6 条标准技能库
ev_q, _, ev_gt = sample_episodes(30, seed=303)     # 独立生成的 180 次在线带噪查询

W_easy = train_bi_encoder(tr_q, tr_d, tr_y, use_hard_negatives=False)
W_hard = train_bi_encoder(tr_q, tr_d, tr_y, use_hard_negatives=True)

r1_e, r2_e, mrr_e, sc_e = evaluate_skill_bank(W_easy, ev_q, skill_bank, ev_gt)
r1_h, r2_h, mrr_h, sc_h = evaluate_skill_bank(W_hard, ev_q, skill_bank, ev_gt)

print(f"仅简单负例训练 -> Recall@1: {r1_e*100:5.1f}% | Recall@2: {r2_e*100:5.1f}% | MRR: {mrr_e:.4f}")
print(f"难负例+去假负例 -> Recall@1: {r1_h*100:5.1f}% | Recall@2: {r2_h*100:5.1f}% | MRR: {mrr_h:.4f}")

probe_idx = int(np.where(ev_gt == 2)[0][0])  # 抽查首条“红色气阀+逆时针左旋(真值=skill_2)”查询
print(f"简单负例模型首名命中: {SKILL_BANK_META[int(np.argmax(sc_e[probe_idx]))]}")
print(f"难负例模型首名命中  : {SKILL_BANK_META[int(np.argmax(sc_h[probe_idx]))]}")
```

运行输出：

```text
仅简单负例训练 -> Recall@1:  45.6% | Recall@2: 100.0% | MRR: 0.7278
难负例+去假负例 -> Recall@1: 100.0% | Recall@2: 100.0% | MRR: 1.0000
简单负例模型首名命中: skill_3: 红色气阀 + 顺时针右旋 -> 紧急关闭阀门
难负例模型首名命中  : skill_2: 红色气阀 + 逆时针左旋 -> 泄压开启阀门
```

仔细剖析上面这组极具洞察力的实验数字：简单负例模型的 `Recall@2` 高达 `100.0%`，说明它完全认出了“这是红色气阀（前两名必是 `skill_2` 和 `skill_3`）”；但它的 `Recall@1` 却跌至 **`45.6%`**（等同抛硬币瞎猜），抑制不住背景噪声而把顺时针关阀动作排到了第一位！而引入同物体反向条件难负例与去假负例掩码后，投影矩阵被强迫学会剥离光照干扰、放大细粒度物理条件维度，一举将 `Recall@1` 推升至 **`100.0%`**！

---

## 6. 具身连接点：从本章通往机器人技术栈

本章建立的对比表征空间、漏斗重排与防泄漏评测契约，直接支撑具身智能的感知与记忆体系：
- **从双塔对比对齐到视觉语言模型底座（SigLIP / CLIP）**：本章第 3 节推导的跨模态对称 InfoNCE 目标，正是现代视觉编码器将图像 Patch 与语言对齐的预训练基石，直接衔接下一章 [08 · 多模态模型工程](./08-多模态模型工程.md) 与基础理论篇 [03 · 多模态学习](../ai-foundations/感知与多模态专题/03-多模态学习.md)。
- **从向量索引到企业与机器人 RAG 知识管道**：文本分块粒度、近似最近邻图索引（HNSW）、多路倒排融合（RRF）及生成端证据引用组装，将在 [12 · 文本检索与 RAG 文档工程](./12-文本检索与RAG文档工程.md) 中完整展开。
- **情景记忆增强的模仿学习与 VLA 策略泛化**：通过检索高相似历史遥操作示范来辅助复杂灵巧操作与长尾场景适应，可与 [09 · 模仿学习：ACT 与扩散策略](../embodied-core/14-Visuomotor-Imitation-ACT-and-Diffusion.md) 及 [10 · VLA 基座模型：$\pi_0$ 与 OpenVLA](../embodied-core/15-VLA-Foundation-Models-OpenVLA-Pi0-RTC.md) 深度结合。

---

## 7. 常见误区

- **以为维度相同就能跨模型或跨版本混用向量索引**：哪怕新旧两个编码器都输出 `768` 维向量，或者仅仅把池化方式从 `Masked Mean` 改成了 `[CLS]`，空间坐标系也已彻底改变，上线前必须全量重建文档向量库。
- **对未经 MRL 训练的普通 Embedding 直接截断前 $m$ 维省内存**：普通对比学习把语义均匀分散在全部维度上，强行截断会破坏正交性与相对排名；只有显式采用多前缀损失联合训练的 MRL 模型才支持弹性降维，且截断后必须重新做 L2 归一化。
- **把高分未标注候选不加甄别全当“难负例”**：粗排前几名的未标注文档极可能是同义真答案（假负例），盲目推远它们会导致对比学习梯度自相矛盾；必须配合 Cross-Encoder 教师打分或相对阈值过滤假负例。
- **误以为单卡梯度累积会自动扩大批内负例数量**：4 次 `microbatch = 8` 的常规梯度累积每次前向仍只有 7 个批内负例，并未获得 `batch = 32` 的对比视野。
- **在多向量 `MaxSim` 或均值池化中漏屏蔽 `[PAD]` 填充位**：均值池化混入 `[PAD]` 会使向量随批内最长句长度漂移；`MaxSim` 未将文档 `[PAD]` 置为 $-\infty$ 则会在真实相似度为负时错取 `0` 分虚增排名。

---

## 小结

- 单位超球面上（L2 归一化后）的余弦相似度、点积与负平方欧氏距离共享完全一致的候选排序；构建与查询向量库必须严格锁定模型权重版本、分词截断、池化掩码、指令前缀与归一化契约。
- 工业级检索系统普遍采用“**Bi-Encoder 离线索引毫秒级粗召回 + Cross-Encoder 在线拼接序列全注意力精排**”的双层漏斗；粗召回的 `Recall@N` 决定了整条管线不可逾越的上限。
- **InfoNCE** 将批内配对转化为对角线分类交叉熵，低温系数 $\tau$ 能将排斥梯度精准聚焦于贴近决策边界的难负例；跨模态双塔对齐需同时优化行方向与列方向的对称交叉熵。
- 面向机器人情景记忆与行业严谨检索，必须通过挖掘同主题不同约束的**难负例（Hard Negatives）**并剔除假负例来锐化条件边界，并在按源头实体隔离的完整候选库上以 `Recall@K`、`MRR` 验收泛化质量。

---

## 练习与参考答案

1. **为什么说对非零向量先做 L2 单位归一化后，“内积最大”与“欧氏距离最小”给出的检索排名必然一致？如果跳过归一化直接用原始内积检索，会发生什么问题？**
   - **参考答案**：当 $\|\hat{\mathbf{q}}\|_2 = \|\hat{\mathbf{d}}\|_2 = 1$ 时，恒有 $\|\hat{\mathbf{q}} - \hat{\mathbf{d}}\|_2^2 = 2 - 2\hat{\mathbf{q}}^\top \hat{\mathbf{d}}$，平方欧氏距离是单位内积（即余弦相似度）的严格单调递减线性函数，故排序完全一致。若未归一化直接算内积 $\mathbf{q}^\top \mathbf{d} = \|\mathbf{q}\|_2 \|\mathbf{d}\|_2 \cos\theta$，模长 $\|\mathbf{d}\|_2$ 异常偏大的非相关文档会掩盖夹角劣势，强行霸占榜首。
2. **既然 Cross-Encoder 的精细语义判别准确率显著高于 Bi-Encoder，为什么不在生产知识库（含 500 万篇文档）上直接用 Cross-Encoder 完成端到端检索？若粗召回取 `Top-20` 送入 Cross-Encoder 重排后仍保留 20 条，哪个指标不会变、哪个指标会提升？**
   - **参考答案**：Cross-Encoder 需将当前查询与每篇文档拼接后过共享自注意力层，无法离线预计算文档表征；在线对 500 万篇文档做 500 万次 Transformer 前向会导致单次查询耗时高达数分钟。当粗排 `Top-20` 经精排重排仍保留全部 20 条时，集合覆盖指标 `Recall@20`（及 `Hit@20`）恒定不变，而对靠前名次敏感的 `Recall@1`、`MRR` 与 `NDCG@20` 会显著提升。
3. **在单向 InfoNCE 训练中，设批大小为 $2$ 的温度缩放后得分矩阵为 $\mathbf{S} = \begin{bmatrix} 2 & 0 \\ 1 & 3 \end{bmatrix}$，请写出其平均交叉熵损失表达式；若给 $\mathbf{S}$ 每个元素同时加上 `10000`，损失与梯度会改变吗？**
   - **参考答案**：两行正例（主对角线元素 `2` 和 `3`）均比同行负例（`0` 和 `1`）恰好高出 `2`，因此每行正例 Softmax 概率同为 $\frac{e^2}{e^2 + 1} = \frac{1}{1 + e^{-2}} \approx 0.8808$，平均损失为 $\log(1 + e^{-2}) \approx 0.126928$。由于 Softmax 满足平移不变性 $\frac{e^{s_{ii}+c}}{\sum_j e^{s_{ij}+c}} = \frac{e^{s_{ii}}}{\sum_j e^{s_{ij}}}$，全矩阵同加常数 `10000` 后概率、损失与解析梯度均严格不变。
4. **为机器人工厂检修手册微调双塔检索模型时，针对查询“伺服电机过温报警 E04 复位步骤”，候选 A 是“AGV 激光雷达擦拭保养”，候选 B 是“伺服电机过流报警 E05 更换驱动板”，候选 C 是另一份手册里写的“出现 E04 电机超温时待冷却后长按 Reset 三秒”。请指出 A、B、C 分别属于什么样本角色，若误把 B 漏掉或误把 C 当负例会怎样？**
   - **参考答案**：候选 A 是**简单负例**，候选 B 是同设备相近故障码的**难负例（Hard Negative）**，候选 C 是表述不同但同样正确的**正例（若未标注则构成假负例 False Negative）**。如果训练只用 A 而缺乏 B，模型只能区分“电机”与“雷达”，上线极易混淆 `E04` 与 `E05` 报错；如果粗排挖难负例时未做去噪误把 C 当作负例推远，会产生排斥正确语义的冲突梯度，损害检索召回率。

---

## 参考与来源

- [Oord et al. (2018) — Representation Learning with Contrastive Predictive Coding (InfoNCE)](https://arxiv.org/abs/1807.03748)
- [Karpukhin et al. (2020) — Dense Passage Retrieval for Open-Domain Question Answering (DPR)](https://arxiv.org/abs/2004.04906)
- [Reimers & Gurevych (2019) — Sentence-BERT: Sentence Embeddings using Siamese BERT-Networks](https://arxiv.org/abs/1908.10084)
- [Khattab & Zaharia (2020) — ColBERT: Efficient and Effective Passage Search via Contextualized Late Interaction over BERT](https://arxiv.org/abs/2004.12832)
- [Kusupati et al. (2022) — Matryoshka Representation Learning (MRL)](https://arxiv.org/abs/2205.13147)
- [Chen et al. (2024) — BGE M3-Embedding: Multi-Lingual, Multi-Functionality, Multi-Granularity Text Embeddings](https://arxiv.org/abs/2402.03216)
- [Faysse et al. (2024) — ColPali: Efficient Document Retrieval with Vision Language Models](https://arxiv.org/abs/2407.01449)
