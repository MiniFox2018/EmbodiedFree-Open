# 11 · 排序、匹配与序列推荐：从双塔漏斗到具身在线策略选择

> **学习目标**：从零掌握工业多阶段检索排序漏斗（召回—粗排—精排—重排）、协同过滤与双塔向量内积检索、BPR 成对排序损失与 NDCG 评估指标、因子分解机（FM）$O(km)$ 特征交叉化简、目标感知序列注意力（DIN）、MMoE 多任务门控、逆倾向去偏（IPS）与上下文赌博机（UCB / Thompson Sampling / LinUCB）；在此基础上打通具身技能库快速检索与机器人未知物体抓取姿态的在线自适应优选。

> **前置建议**：建议先掌握逻辑回归概率建模、向量内积相似性与分类评估指标，可参考 [04 · 经典监督学习](./04-经典监督学习.md)、[05 · 特征工程、评估与无监督学习](./05-特征工程-评估与无监督学习.md) 与 [04 · 近邻方法与距离搜索](./机器学习专题/04-近邻方法与距离搜索.md)。

---

## 1. 工业多阶段排序漏斗：算力延迟与精度的分层博弈

### 1.1 为什么推荐与决策系统绝不是“单个大模型”？

初学者接触推荐或候选决策系统时，常以为后台只有一个精巧的神经网络，给库里每件商品（或机器人技能库里的每条动作轨迹）打一个分数，从高到低排个序就完了。

让我们算一笔无法回避的硬件时间账：假设候选库共有 $N = 10^7$（一千万）个候选对象，线上服务要求端到端响应延迟严格小于 $50\,\text{ms}$。如果直接用一个包含多层交叉注意力的深度精排网络逐一评估，哪怕每次前向推理高度优化到仅需 $0.05\,\text{ms}$，串行扫完一千万个候选也需要 $10^7 \times 0.05\,\text{ms} = 500\,\text{s}$（超过 8 分钟）！即使动用上百张 GPU 并行，单次请求消耗的算力成本也会瞬间击穿任何工程预算。

为了化解**“候选规模极其庞大”与“实时响应延迟极其严苛”**之间的尖锐物理矛盾，现代工业搜索、推荐与具身技能路由系统无一例外演化为**四级级联漏斗（Cascaded Funnel）**：

```text
海量候选池 (10^6 ~ 10^7)
  └─> [1. 召回 Recall / Matching]  ── 双塔内积 / 倒排索引 / 图传播 ──> 筛出 ~10^3 候选
        └─> [2. 粗排 Pre-Ranking]  ── 轻量蒸馏双塔或浅层交叉 ──────> 筛出 ~10^2 候选
              └─> [3. 精排 Ranking (CTR/CVR)] ── 深度特征交叉 + 序列注意力 ──> Top ~10^1
                    └─> [4. 重排 Re-Ranking & Bandit] ── 多样性 / 规则约束 / 在线探索 ──> 最终输出
```

### 1.2 四级漏斗工程规格对照与超大稀疏嵌入表挑战

每一级漏斗承担着截然不同的数学使命与系统契约，我们可以将其核心工程参数横向对齐如下：

| 漏斗阶段 | 输入候选量级 | 输出截断量级 | 特征交互约束 | 典型代表算法 | 具身机器人技能路由对应角色 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **1. 召回（Recall）** | $10^6 \sim 10^7$ | $10^3 \sim 10^4$ | **严禁跨侧早期交叉**，右塔须离线预计算 | ItemCF、双塔模型、LightGCN、MIND | 从数千个动作原语与演示轨迹中毫秒级初筛相关技能 |
| **2. 粗排（Pre-Rank）** | $10^3 \sim 10^4$ | $200 \sim 500$ | 仅允许极轻量顶部内积或浅层交叉 | COLD、知识蒸馏轻量双塔 | 快速剔除工作空间距离超限或明显不可达的候选轨迹 |
| **3. 精排（Ranking）** | $200 \sim 500$ | $20 \sim 50$ | **全量细粒度早期特征交叉 + 历史注意力** | Wide&Deep、DeepFM、DCN、DIN、MMoE | 融合当前材质、碰撞裕度与动作历史精确预估成功率 |
| **4. 重排（Re-Rank）** | $20 \sim 50$ | $1 \sim 10$ | 列表级全局上下文互注意力 + 探索准则 | DPP 多样性、规则护栏、LinUCB / TS | 施加关节力矩硬限位，并在未知物体上做自适应探索择优 |

除了前向延迟，工业排序系统还有一头隐形的内存巨兽——**超大稀疏类别嵌入表（Embedding Table）**。与视觉/语言模型参数集中在密集矩阵乘法层不同，推荐输入包含数以亿计的用户 ID、商品 ID 与组合类目 ID：哪怕仅为 $10^8$（一亿）个稀疏 ID 各维护一条长度 $d = 64$ 的 FP32 嵌入向量，单张查找表就要吞掉 $10^8 \times 64 \times 4\,\text{Bytes} \approx 23.84\,\text{GiB}$ 内存！因此生产环境常采用哈希分桶（Hashing Trick）、高频/低频混合维度嵌入、冷门 ID 定期淘汰与低比特量化联合治理存储成本。

---

## 2. 协同过滤、双塔匹配与排序评估指标手算

### 2.1 从协同过滤、矩阵分解到 BPR 成对排序损失

在没有丰富内容特征的时代，**协同过滤（Collaborative Filtering, CF）**仅凭历史交互记录挖掘关联：

- **基于用户的协同过滤（UserCF）**：寻找历史喜好与目标用户相似的邻居群体，把邻居喜欢的新物品推给目标用户；
- **基于物品的协同过滤（ItemCF，如 Amazon I2I）**：统计哪些物品经常被同一批用户先后点击，向用户推荐与其历史正反馈物品相似的候选。工业界普遍观察到：**物品间的功能互补或同类关系远比善变的人类瞬时兴趣稳定**，且物品对相似度表可离线预计算缓存，线上查表延迟极低。

然而，当交互矩阵极度稀疏（99.9% 以上的格子都是空白）时，两个用户或物品可能根本没有共同交集。为此，**矩阵分解（Matrix Factorization, MF）**将每个用户 $u$ 和物品 $i$ 投影到同一个低维稠密隐空间 $p_u, q_i \in \mathbb{R}^d$，用向量内积预测匹配度：

$$\hat{r}_{ui} = p_u^\top q_i = \sum_{f=1}^{d} p_{u,f}\, q_{i,f}$$

这里立刻撞上一个关键训练矛盾：在真实日志中，绝大多数数据属于**隐式反馈（Implicit Feedback）**——我们只知道用户点击了正样本 $i^+$，至于没被点击的百万件物品 $i^-$，究竟是“明确讨厌”还是“压根没刷到”？如果生硬地把所有未点击样本打上 $0$ 分标签去算均方误差回归，模型会把海量潜在好物品全部压向死寂的零向量！

Rendle 等人提出的 **BPR（Bayesian Personalized Ranking）**巧妙绕开了绝对分值拟合，转而最大化同一用户 $u$ 下**已交互正样本 $i^+$ 得分高于未交互采样负样本 $i^-$ 得分的成对相对概率**：

$$\mathcal{L}_{\text{BPR}} = -\sum_{(u, i^+, i^-)} \ln \sigma\!\left(\hat{s}_{u, i^+} - \hat{s}_{u, i^-}\right), \qquad \sigma(z) = \frac{1}{1 + e^{-z}}$$

逐个符号看懂它的几何推力：

- $\Delta \hat{s} = \hat{s}_{u, i^+} - \hat{s}_{u, i^-}$ 是正负候选的预测内积分差；
- 当正样本得分显著高于负样本（$\Delta \hat{s} \gg 0$）时，Sigmoid 输出 $\sigma(\Delta \hat{s}) \to 1$，单对损失 $-\ln 1 = 0$，梯度自动衰减不折腾；
- 一旦负样本反超正样本（$\Delta \hat{s} < 0$），$\sigma(\Delta \hat{s}) < 0.5$，对数损失陡增，反向传播梯度强力牵引查询向量 $p_u$ 转向正样本 $q_{i^+}$、远离负样本 $q_{i^-}$！

### 2.2 双塔召回（Two-Tower）的亚线性检索魔法与内积瓶颈

把矩阵分解中仅靠 ID 查表的向量替换为能够吞吐任意多模态上下文特征的深度神经网络，就诞生了现代召回阶段绝对的工业主力——**双塔模型（Two-Tower / Dual Encoder）**：

$$s(u, i) = \langle f_\theta(x_u),\, g_\phi(x_i) \rangle = f_\theta(x_u)^\top g_\phi(x_i)$$

其中左塔编码器 $f_\theta$ 只接收查询/用户侧实时特征 $x_u$（如当前相机画面、语音指令、最近 5 步状态），右塔编码器 $g_\phi$ 只接收候选物品/技能侧静态与统计特征 $x_i$，两座塔在顶层做向量内积（或余弦相似度）之前**严禁任何中间层神经元相连**！

为什么要如此苛刻地隔离两座塔？答案全在服务阶段的算力解耦：只要右塔输出 $v_i = g_\phi(x_i) \in \mathbb{R}^d$ 与当前查询 $x_u$ 无关，我们就能在离线阶段把全库一千万个候选向量**全部预先算好**，灌入 HNSW（分层可导航小世界图）或 IVF-PQ（倒排乘积量化）等**近似最近邻（ANN）向量检索引擎**！当线上请求到达时，只需运行**一次**左塔前向得到单个查询向量 $u = f_\theta(x_u)$，即可在几毫秒内以亚线性复杂度捞出内积最大的 Top-$K$ 候选。

当然，解耦也带来了著名的**后期点积瓶颈（Late-Interaction Bottleneck）**：

1. 细粒度的非线性互斥关系（异或型特征组合）很难单靠最后一步线性内积精确表达，必须留给下游精排交叉网络补位；
2. 单个固定向量 $u \in \mathbb{R}^d$ 就像逼迫一个人用单一平均坐标同时代表“既爱硬核数学书、又爱买婴儿奶粉”的割裂兴趣，平均点反而落在了两类商品中间的无人区！为此 **MIND** 与 **ComiRec** 等多兴趣召回模型将单个主体映射为 $M$ 个并行的兴趣胶囊向量 $\{u^{(1)}, \dots, u^{(M)}\}$，分别去向量库检索后再合并去重。

### 2.3 手算 `Recall@K`、`Precision@K` 与位置敏感指标 `NDCG@K`

召回与排序列表排得好不好，必须用严格的离线排序指标说话。假设某次测试查询下，真实相关的正样本集合为 $\mathcal{G} = \{0, 2, 4\}$（共 $|\mathcal{G}| = 3$ 个正例），模型排出的前 $K = 3$ 名候选依次为 $\hat{L}_3 = [0, 1, 2]$（第 1 名命中 `0`，第 2 名误推无关项 `1`，第 3 名命中 `2`）：

1. **查全率 $\text{Recall}@K$**（全库真实正例被找回了几成）与**查准率 $\text{Precision}@K$**（推荐的 $K$ 个席位里猜中了几成）：

$$\text{Recall}@3 = \frac{|\hat{L}_3 \cap \mathcal{G}|}{|\mathcal{G}|} = \frac{2}{3} \approx 0.6667, \qquad \text{Precision}@3 = \frac{|\hat{L}_3 \cap \mathcal{G}|}{3} = \frac{2}{3} \approx 0.6667$$

2. **归一化折损累计增益 $\text{NDCG}@K$**：仔细看 `Recall@3` 的缺陷——把仅有的两个命中项排在第 1、2 名（`[0, 2, 1]`）和排在第 2、3 名（`[1, 0, 2]`），算出来的 `Recall@3` 居然都是 $2/3$！为了刻画“越靠前的席位黄金价值越高”，引入位置对数折损因子 $\frac{1}{\log_2(r + 1)}$（第 $r$ 名的相关性收益 $\text{rel}_r \in \{0, 1\}$ 要除以 $\log_2(r+1)$），定义折损累计增益 $\text{DCG}@K$ 并用理想最优排列的最高分 $\text{IDCG}@K$ 归一化到 $[0, 1]$ 区间：

$$\text{DCG}@K = \sum_{r=1}^{K} \frac{\text{rel}_r}{\log_2(r + 1)}, \qquad \text{NDCG}@K = \frac{\text{DCG}@K}{\text{IDCG}@K}$$

拿我们的列表 $\hat{L}_3 = [0, 1, 2]$（对应相关性标记 $[\text{rel}_1, \text{rel}_2, \text{rel}_3] = [1, 0, 1]$）逐项手算：

- 实际折损收益：$\text{DCG}@3 = \frac{1}{\log_2 2} + \frac{0}{\log_2 3} + \frac{1}{\log_2 4} = \frac{1}{1} + 0 + \frac{1}{2} = 1.5000$；
- 理想天花板收益（把 3 个正样本全塞满前 3 席位 $[1, 1, 1]$）：$\text{IDCG}@3 = \frac{1}{\log_2 2} + \frac{1}{\log_2 3} + \frac{1}{\log_2 4} \approx 1 + 0.63093 + 0.5 = 2.13093$；
- 最终归一化得分：$\text{NDCG}@3 = 1.5000 / 2.13093 \approx 0.7039$！用 NumPy 一次性核验双塔打分、BPR 单对损失与上述三项指标：

```python
import numpy as np

# 查询向量 u_vec 与离线预计算的 5 个候选向量矩阵 Q_items
u_vec = np.array([0.8, 0.6])
Q_items = np.array([
    [0.9, 0.5],   # 候选 0（真实相关）
    [0.7, 0.6],   # 候选 1（不相关干扰项）
    [0.6, 0.7],   # 候选 2（真实相关）
    [0.1, 0.2],   # 候选 3（不相关）
    [0.5, 0.4],   # 候选 4（真实相关，但得分偏低漏出 Top-3）
])

scores = Q_items @ u_vec
top3 = np.argsort(-scores)[:3]

# 计算正例 i+=0 相对负例 i-=1 的单对 BPR 排序损失
diff = scores[0] - scores[1]
bpr_loss = float(-np.log(1.0 / (1.0 + np.exp(-diff))))

# 计算 Top-3 检索排序指标（真实相关集 {0, 2, 4}）
rel_set = {0, 2, 4}
hits = [1 if idx in rel_set else 0 for idx in top3]
recall_3 = sum(hits) / len(rel_set)
prec_3 = sum(hits) / 3.0

discounts = np.log2(np.arange(2, 5))
dcg_3 = float(np.sum(np.array(hits) / discounts))
idcg_3 = float(np.sum(np.ones(min(3, len(rel_set))) / discounts))
ndcg_3 = dcg_3 / idcg_3

print("双塔内积得分:", np.round(scores, 4).tolist())
print("Top-3 排序索引:", top3.tolist(), "| 命中序列:", hits)
print(f"BPR(候选0 vs 候选1) 损失 = {bpr_loss:.4f}")
print(f"Recall@3 = {recall_3:.4f}, Precision@3 = {prec_3:.4f}, NDCG@3 = {ndcg_3:.4f}")
```

运行输出：

```text
双塔内积得分: [1.02, 0.92, 0.9, 0.2, 0.64]
Top-3 排序索引: [0, 1, 2] | 命中序列: [1, 0, 1]
BPR(候选0 vs 候选1) 损失 = 0.6444
Recall@3 = 0.6667, Precision@3 = 0.6667, NDCG@3 = 0.7039
```

---

## 3. 精排 CTR 特征交叉、序列注意力与多任务门控

### 3.1 因子分解机（FM）：用隐向量内积把 $O(km^2)$ 交叉化简为 $O(km)$

进入候选缩减至百量级的**精排（Ranking）**阶段，输入通常由几十个特征域（Field）经独热编码拼成高维极度稀疏向量 $x \in \mathbb{R}^m$。一阶线性逻辑回归 $\hat{y} = w_0 + \sum_{i=1}^m w_i x_i$ 只能孤立累加单个特征贡献，完全看不见**“条件耦合效应”**——比如单独看特征 `材质=薄壁高脚杯` 安全，单独看 `动作=25N大力平行夹持` 也常用于抓铁块，但两者同时为 $1$ 时必然捏爆玻璃！

若暴力添加显式二阶交叉项 $\sum_{i < j} w_{ij} x_i x_j$，在稀疏数据下立刻遭遇双重绝境：第一，参数量膨胀至 $O(m^2)$；第二，只要特征 $i$ 和 $j$ 在训练历史中从未同时非零（$x_i x_j = 0$），偏导数就恒为 $0$，$w_{ij}$ 永远停留在随机初值无法泛化！

Rendle 提出的**因子分解机（Factorization Machine, FM）**为每个特征 $i$ 绑定一条 $k$ 维隐向量 $v_i \in \mathbb{R}^k\ (k \ll m)$，把二阶权重分解为两隐向量的内积 $\langle v_i, v_j \rangle = \sum_{f=1}^k v_{i,f} v_{j,f}$：

$$\hat{y}_{\text{FM}}(x) = w_0 + \sum_{i=1}^{m} w_i x_i + \sum_{i=1}^{m} \sum_{j=i+1}^{m} \langle v_i, v_j \rangle x_i x_j$$

如此一来，只要 `薄壁高脚杯` 与其他动作交互学准了自己的脆弱度隐向量 $v_i$，`25N大力夹持` 与其他物体交互学准了冲击力隐向量 $v_j$，即便它们首次相遇也能通过 $\langle v_i, v_j \rangle$ 瞬间算出高危负分！更妙的是，借助恒等式 $\sum_{i<j} a_i a_j = \frac{1}{2}\!\left[\left(\sum_i a_i\right)^2 - \sum_i a_i^2\right]$（所有成对乘积之和等于总和的平方减去各自平方和的一半），双重循环可直接化简为 **$O(k m)$ 线性复杂度**（在稀疏输入下更只需对非零特征个数 $N_z \ll m$ 求和，实际仅 $O(k N_z)$）：

$$\sum_{i=1}^{m} \sum_{j=i+1}^{m} \langle v_i, v_j \rangle x_i x_j = \frac{1}{2} \sum_{f=1}^{k} \left[ \left(\sum_{i=1}^{m} v_{i,f} x_i\right)^2 - \sum_{i=1}^{m} v_{i,f}^2 x_i^2 \right]$$

让我们用 $m = 3$ 个特征、隐维度 $k = 2$ 的极简样本亲手推演一遍，彻底消灭公式盲点：设稀疏输入 $x = [1, 0, 2]^\top$（第 2 维特征未激活为 $0$），隐向量矩阵三行依次为 $v_1 = [1, 2]^\top$、$v_2 = [9, 9]^\top$、$v_3 = [3, -1]^\top$：

- **按左式直接找非零特征对**：仅有 $(1, 3)$ 一对同时非零，内积 $\langle v_1, v_3 \rangle = 1 \times 3 + 2 \times (-1) = 1$，乘上 $x_1 x_3 = 1 \times 2 = 2$，得交叉值 $1 \times 2 = 2$；
- **按右式分维度线性累加**（注意 $x_2 = 0$ 使 $v_2 = [9, 9]^\top$ 完全不参与运算！）：
  - 第 $f=1$ 维：和平方为 $(1\times 1 + 3\times 2)^2 = 7^2 = 49$，平方和为 $1^2\times 1^2 + 3^2\times 2^2 = 1 + 36 = 37$，差值为 $49 - 37 = 12$；
  - 第 $f=2$ 维：和平方为 $(2\times 1 + (-1)\times 2)^2 = 0^2 = 0$，平方和为 $2^2\times 1^2 + (-1)^2\times 2^2 = 4 + 4 = 8$，差值为 $0 - 8 = -8$；
  - 两维相加除以 $2$：$\frac{1}{2}(12 - 8) = 2$——两式结果分毫不差！（注：若交互关系呈现多跳协同结构，还可结合 [10 · 图表示与图神经网络](./10-图表示与图神经网络.md) 中的 **LightGCN** 在用户-物品二分图上剥离冗余非线性变换、仅做纯邻域加权传播增强召回与排序嵌入。）

### 3.2 高阶交叉网络（DeepFM / DCN）、目标注意力（DIN）与多任务门控（MMoE）

在 FM 奠基之后，现代深度精排模型围绕**高阶交叉、动态历史序列与多目标协同**三大痛点持续进化：

1. **显隐式高阶交叉谱系（Wide & Deep $\to$ DeepFM $\to$ DCN）**：**Wide & Deep** 将负责“精准记忆高频规则组合”的线性交叉通道（Wide）与负责“泛化未见语义组合”的嵌入 MLP 通道（Deep）并联；**DeepFM** 用无需人工构造特征的 FM 层替换 Wide 端，并与 Deep 端共享同一套底层嵌入矩阵；而 **DCN（Deep & Cross Network）** 设计了精巧的显式交叉层：

$$x^{(l+1)} = x^{(0)} \left(x^{(l)\top} w^{(l)}\right) + b^{(l)} + x^{(l)}$$

  仔细看括号顺序的妙处！若先算外积矩阵 $x^{(0)} x^{(l)\top} \in \mathbb{R}^{d \times d}$ 需要 $O(d^2)$ 内存与算力；但利用矩阵乘法结合律**先算括号里的标量内积** $c = x^{(l)\top} w^{(l)} \in \mathbb{R}$，再拿这个标量去数乘向量 $x^{(0)}$，每层仅需 **$O(d)$** 个参数与线性计算量，就能逐层递推出 $l+1$ 阶显式多项式交叉！
2. **目标感知序列注意力（DIN 与因果序列推荐）**：面对主体历史行为序列 $[h_1, h_2, \dots, h_T]$，传统池化把所有历史压缩成单一静态向量；**DIN（Deep Interest Network）** 则把当前待评估的候选嵌入 $q_c$ 当作手电筒（Query）照向历史记忆库，计算目标感知注意力加权和：

$$u(q_c) = \sum_{t=1}^{T} \alpha(h_t, q_c)\, h_t, \qquad \alpha(h_t, q_c) = \frac{\exp(h_t^\top q_c / \sqrt{d})}{\sum_{\tau=1}^{T} \exp(h_\tau^\top q_c / \sqrt{d})}$$

  这使得主体的有效历史表征 $u(q_c)$ 随当前候选动态重组！（若序列极长达到上万步，线上服务还会采用 SIM 等两阶段检索：先用轻量子索引从万级历史中筛出几十条相关片段，再送入目标注意力层；而在纯序列下一步预测中，需严格区分 **SASRec** 式的单向因果自回归掩码与 **BERT4Rec** 式的双向完形填空训练。）
3. **多任务专家混合门控（MMoE）**：真实决策极少只看单一指标——电商同时追求点击率（CTR）、转化率（CVR）与留存时长，机器人操作同时追求**抓取成功率**、**动作平顺度**与**循环节拍耗时**。若硬共享全部底层隐藏层，相关性较弱甚至冲突的任务会在反向传播时互相拉扯梯度（跷跷板负迁移效应）。**MMoE（Multi-gate Mixture-of-Experts）** 在底层并列放置 $E$ 个共享专家子网络 $\{f_e(x)\}_{e=1}^E$，但为第 $k$ 个任务配备**专属门控网络** $g_k(x) = \operatorname{Softmax}(W_{g,k} x) \in \mathbb{R}^E$ 动态调配各专家权重后再送入任务头 $h_k$：

$$\hat{y}_k = h_k\!\left(\sum_{e=1}^{E} g_{k,e}(x)\, f_e(x)\right)$$

下面用 NumPy 实测验证 FM 的 $O(km)$ 化简恒等式以及 DIN 面对不同候选动作时的注意力动态转移：

```python
import numpy as np

# 1. 验证 FM 二阶交叉项 O(km^2) 显式求和与 O(km) 线性化简公式严格等价
x = np.array([1.0, 0.0, 2.0, 1.5])
V = np.array([[0.5, -0.2], [0.8, 0.3], [-0.4, 0.6], [0.2, 0.5]])

naive_sum = 0.0
for i in range(len(x)):
    for j in range(i + 1, len(x)):
        naive_sum += float(np.dot(V[i], V[j]) * x[i] * x[j])

fast_sum = 0.5 * float(np.sum((x @ V) ** 2 - (x ** 2) @ (V ** 2)))
print(f"FM 显式双重求和 = {naive_sum:.6f} | O(km) 化简求和 = {fast_sum:.6f} | 相等={np.isclose(naive_sum, fast_sum)}")

# 2. 验证 DIN 目标感知注意力：机器人刚执行过 [拧螺丝, 擦桌面, 抓水杯] 三步历史动作
H_hist = np.array([[0.9, 0.1], [0.2, 0.8], [0.1, 0.9]])


def target_attention(H: np.ndarray, q_cand: np.ndarray) -> np.ndarray:
    logits = (H @ q_cand) / np.sqrt(H.shape[1])
    w = np.exp(logits - logits.max())
    return w / w.sum()


w_nut = target_attention(H_hist, np.array([0.95, 0.05]))   # 候选 A：对齐螺母
w_tray = target_attention(H_hist, np.array([0.10, 0.95]))  # 候选 B：端稳托盘
print("评估候选[对齐螺母]时历史注意力权重:", np.round(w_nut, 4).tolist())
print("评估候选[端稳托盘]时历史注意力权重:", np.round(w_tray, 4).tolist())
```

运行输出：

```text
FM 显式双重求和 = 0.020000 | O(km) 化简求和 = 0.020000 | 相等=True
评估候选[对齐螺母]时历史注意力权重: [0.4461, 0.2857, 0.2681]
评估候选[端稳托盘]时历史注意力权重: [0.2415, 0.3678, 0.3906]
```

---

## 4. 反馈环去偏与探索—利用博弈（UCB 与 Thompson Sampling）

### 4.1 跨学科心智模型：夜路探照灯盲区与逆倾向去偏（IPS）

与手写数字分类等静态数据集不同，排序决策系统活在一个自我强化的**探照灯回音室**里：想象你打着一束窄窄的手电筒在漆黑仓库里找零件，你只能记录被光束照亮那一小片地面的成败（**曝光偏差 Exposure Bias**），且摆在第一排眼皮底下的选项天然比角落第 10 排更容易被点中（**位置偏差 Position Bias**）。

为了从有偏曝光日志 $\mathcal{D}_{\text{obs}}$ 中还原无偏损失估计，因果推断引入了**逆倾向得分加权（Inverse Propensity Scoring, IPS）**——给每个被观测到的样本除以它当初获得曝光/审视的倾向概率 $p_{ui} = P(\text{observe}=1 \mid u, i)$：

$$\hat{\mathcal{L}}_{\text{IPS}} = \frac{1}{|\mathcal{D}|} \sum_{(u, i) \in \mathcal{D}_{\text{obs}}} \frac{\ell(\hat{y}_{ui}, y_{ui})}{\max(p_{ui}, \tau)}$$

手算体会一下它的纠偏逻辑：假设第 1 席位被用户审视的概率高达 $p_1 = 0.8$，第 5 席位只有 $p_5 = 0.2$。如果一件冷门商品屈居第 5 席位居然还赢得了点击，它在无偏世界里其实代表了 $1 / 0.2 = 5$ 次同等含金量的真实认可！（分母中的截断阈值 $\tau > 0$ 如 $\tau = 0.05$ 用于防止极小曝光概率导致权重方差爆炸。）

### 4.2 辛普森悖论、分组评估 `GAUC` 与在线 A/B 实验护栏

离线评估排序模型时，初学者极易踩进另一个著名统计陷阱——**直接把所有用户或所有测试房间的预测分数混进同一个大池子算全局 `AUC`**！

为什么全局 `AUC` 会说谎？假设我们的机器人在两个难度截然不同的台面上测试抓取评分模型：

- **简单台面 A（干燥高亮，基础成功率高）**：测了 5 次（4 成 1 败），模型打分在 `0.81 ~ 0.93` 之间，但荒唐地把**唯一失败的那次打成了最高分 `0.93`**——在台面 A 内部，模型排序完全颠倒，组内 $\text{AUC}_A = 0.0$！
- **困难台面 B（昏暗湿滑，基础成功率低）**：测了 5 次（1 成 4 败），模型打分在 `0.11 ~ 0.28` 之间，同样把**唯一成功的那次打成了最低分 `0.11`**——在台面 B 内部，排序也完全颠倒，组内 $\text{AUC}_B = 0.0$！

然而，如果你把 10 条记录混在一起算全局 `AUC`：因为台面 A 的 4 个正样本打分（`0.81+`）全都高于台面 B 的 4 个负样本打分（`0.28-`），全局 `AUC` 居然算出了 `0.6400`（看似显著优于随机猜测 `0.50`）！这就是经典的**辛普森悖论（Simpson's Paradox）**——模型只学会了区分“哪个房间光线亮”，而在每一次真实单场景候选排序时全部排反！

因此，工业界一律以按用户或按请求上下文分组计算的 **`GAUC`（Group AUC）** 为核心离线准绳（設第 $g$ 组权重或曝光数为 $w_g$）：

$$\text{GAUC} = \frac{\sum_{g=1}^{G} w_g \cdot \text{AUC}_g}{\sum_{g=1}^{G} w_g}$$

且离线 `GAUC` 过关后，上线前仍须在受控 **A/B 对照实验**中严查流量哈希正交性、**样本比例失配（Sample Ratio Mismatch, SRM）**、新奇效应（Novelty Effect）消退周期以及商业/物理安全护栏指标。用 NumPy 亲眼验证上述辛普森悖论现场：

```python
import numpy as np


def calc_auc(y_true: np.ndarray, y_score: np.ndarray) -> float:
    """按正样本得分高于负样本得分的成对比例精确计算 AUC。"""
    pos = y_score[y_true == 1]
    neg = y_score[y_true == 0]
    diff = pos[:, None] - neg[None, :]
    return float(np.mean((diff > 0) + 0.5 * (diff == 0)))


# 简单台面 A（4 正 1 负，唯一负例得分最高）与困难台面 B（1 正 4 负，唯一正例得分最低）
y_A, s_A = np.array([1, 1, 1, 1, 0]), np.array([0.81, 0.83, 0.85, 0.88, 0.93])
y_B, s_B = np.array([1, 0, 0, 0, 0]), np.array([0.11, 0.16, 0.20, 0.23, 0.28])

auc_global = calc_auc(np.concatenate([y_A, y_B]), np.concatenate([s_A, s_B]))
auc_A, auc_B = calc_auc(y_A, s_A), calc_auc(y_B, s_B)
gauc = 0.5 * (auc_A + auc_B)
print(f"混池 Global AUC = {auc_global:.4f} | 台面A AUC = {auc_A:.4f}, 台面B AUC = {auc_B:.4f} -> 真实 GAUC = {gauc:.4f}")
```

运行输出：

```text
混池 Global AUC = 0.6400 | 台面A AUC = 0.0000, 台面B AUC = 0.0000 -> 真实 GAUC = 0.0000
```

### 4.3 多臂与上下文赌博机：UCB1、汤普森采样与 LinUCB

离线纠偏只能亡羊补牢；要想主动打破探照灯盲区，系统在线上必须学会一边赚钱（**利用 Exploitation**）一边给冷门潜力股试错机会（**探索 Exploration**）。设共有 $K$ 个候选动作，第 $t$ 轮选动作 $a_t$ 的真实期望收益为 $\mu_{a_t}$，上帝最优期望收益为 $\mu^* = \max_a \mu_a$，在线决策的目标是最小化 $T$ 轮总**累积遗憾（Cumulative Regret）**：

$$\mathcal{R}(T) = \sum_{t=1}^{T} \left(\mu^* - \mu_{a_t}\right)$$

为什么纯贪心策略会遭受线性增长的惨重遗憾 $\mathcal{R}(T) = O(T)$？只要最优动作第一次尝试碰巧运气不好失败得 $0$ 分，纯贪心就会一辈子拉黑它！下面对比将累积遗憾压低至对数级 $O(\ln T)$ 的两大经典在线准则：

1. **UCB1（Upper Confidence Bound，不确定性面前保持乐观）**：由历史均值 $\hat{\mu}_a(t)$ 加上随尝试次数 $N_a(t)$ 增加而收窄的置信上界奖励组成：

$$a_t = \arg\max_{a \in \mathcal{A}} \left( \hat{\mu}_a(t) + c \sqrt{\frac{\ln t}{N_a(t)}} \right)$$

  当某候选尝试次数 $N_a(t)$ 很小时，根号项不确定度极高，推着系统去探明虚实；一旦多次尝试证实它均值平庸，根号奖励迅速萎缩，系统便不再浪费机会。
2. **汤普森采样（Thompson Sampling，贝叶斯共轭后验采样）**：针对成功/失败二元伯努利反馈，利用 Beta 分布与伯努利似然的完美共轭性质，为每个候选维护 $\operatorname{Beta}(\alpha_a, \beta_a)$ 成功率分布（初始无信息均匀先验 $\alpha_a = 1, \beta_a = 1$；每成功一次 $\alpha_a \leftarrow \alpha_a + 1$，每失败一次 $\beta_a \leftarrow \beta_a + 1$）。其后验均值与方差有着极简的解析形式：

$$\mathbb{E}[\tilde{p}_a] = \frac{\alpha_a}{\alpha_a + \beta_a}, \qquad \operatorname{Var}(\tilde{p}_a) = \frac{\alpha_a \beta_a}{(\alpha_a + \beta_a)^2 (\alpha_a + \beta_a + 1)}$$

  第 $t$ 轮决策时，直接从各候选当前 Beta 后验中各抽一个随机样本 $\tilde{p}_a \sim \operatorname{Beta}(\alpha_a, \beta_a)$，选抽样值最大者执行！用具体数字感受它的智慧：假设老候选 A 试了 100 次 60 成 40 败，后验 $\operatorname{Beta}(61, 41)$ 均值为 $61/102 \approx 0.598$、标准差仅 $\approx 0.048$，抽样值牢牢聚在 $0.60$ 附近；新候选 B 刚试了 2 次 1 成 1 败，后验 $\operatorname{Beta}(2, 2)$ 均值虽为 $0.50$，但标准差高达 $\approx 0.224$，完全有较大概率抽出 $0.78 > 0.60$ 赢得宝贵的验证机会！

进一步地，当每轮决策前能看到当前环境特征 $x_{t,a} \in \mathbb{R}^d$ 时，**LinUCB（线性上下文赌博机）**为每个候选动作 $a$ 在线维护岭回归设计矩阵 $A_a = I_d + \sum_{\tau \in \mathcal{T}_a} x_{\tau,a} x_{\tau,a}^\top \in \mathbb{R}^{d \times d}$ 与累积收益向量 $b_a = \sum_{\tau \in \mathcal{T}_a} r_\tau x_{\tau,a} \in \mathbb{R}^d$，闭式解出权重估计 $\hat{\theta}_a = A_a^{-1} b_a$，并按置信椭球上界选动作：

$$a_t = \arg\max_{a \in \mathcal{A}} \left( x_{t,a}^\top \hat{\theta}_a + \alpha \sqrt{x_{t,a}^\top A_a^{-1} x_{t,a}} \right)$$

几何直觉一目了然：$\sqrt{x_{t,a}^\top A_a^{-1} x_{t,a}}$ 度量了特征向量 $x_{t,a}$ 在动作 $a$ 历史样本云中的**马氏不确定性半径**——越是以前没见过的陌生特征组合，$A_a^{-1}$ 在该方向上的拉伸越显著，探索加分越高！

> **假设失效边界提醒**：标准 Bandit 与 LinUCB 假设① 收益近似关于特征线性可分（强非线性场景需改用 NeuralUCB 或树特征）；② 环境平稳不突变（若机械爪橡胶垫逐渐磨损导致摩擦系数漂移，需引入指数遗忘因子 $A_a \leftarrow \gamma A_a + x x^\top$）；③ **单步决策不改变下一时刻环境状态分布**——一旦当前动作决定了下一拍的物理状态转移（如先把盒子推到桌边才能抄底抱起），就必须跨入完整的马尔可夫决策过程（MDP）与强化学习！

先用 NumPy 对比 UCB1 与汤普森采样在 300 轮无上下文在线试错中的收敛轨迹：

```python
import numpy as np

true_rates = np.array([0.35, 0.55, 0.72])  # 3 个候选策略的真实隐藏成功率


def run_mab(algo: str, T: int = 300) -> tuple[list[int], float]:
    rng = np.random.default_rng(7)
    K = len(true_rates)
    counts = np.zeros(K, dtype=int)
    wins = np.zeros(K, dtype=float)
    regret = 0.0
    for t in range(1, T + 1):
        if algo == "ucb1":
            arm = t - 1 if t <= K else int(np.argmax(wins / counts + np.sqrt(2.0 * np.log(t) / counts)))
        else:
            # Beta(1 + 成功数, 1 + 失败数) 共轭后验采样
            arm = int(np.argmax(rng.beta(1.0 + wins, 1.0 + (counts - wins))))
        reward = float(rng.random() < true_rates[arm])
        counts[arm] += 1
        wins[arm] += reward
        regret += float(true_rates.max() - true_rates[arm])
    return counts.tolist(), regret


for method in ("ucb1", "thompson"):
    cnts, reg = run_mab(method)
    print(f"{method:8s} | 各候选尝试次数={cnts} | 300轮累积遗憾={reg:.2f}")
```

运行输出：

```text
ucb1     | 各候选尝试次数=[36, 74, 190] | 300轮累积遗憾=25.90
thompson | 各候选尝试次数=[11, 24, 265] | 300轮累积遗憾=8.15
```

---

## 5. 具身智能深度融合：技能库双塔检索与抓取姿态在线 Bandit 优选

### 5.1 具身技能库漏斗与 Sim2Real 在线抓取适应

把推荐系统的级联漏斗原封不动搬进通用家庭服务机器人的大脑，你会发现两者的数学架构惊人地同构：

1. **具身技能库双塔粗召回**：现代具身智能体（如 SayCan、Voyager 或大型分层 VLA 系统）维护着成百上千个底层运动控制原语（开门、擦拭、吸盘吸附、夹爪侧捏、把手钩取、双指抄底……）。面对新指令与实时点云场景，双塔编码器先通过向量内积毫秒级召回与当前任务匹配的 Top-$K$ 候选操作技能，瞬间剪除“开门”“擦桌”等无关技能。
2. **未知物体抓取姿态的在线 Bandit 自适应择优**：在 Sim2Real 真机落地时，最棘手的难题莫过于**真实接触物理参数未知**——洗碗池边的陶瓷杯沾着洗洁精泡沫、异形水壶重心偏移，离线排序第 1 名的“顶部吸盘”或“平行侧捏”在真机上可能频繁打滑失败！此时把召回筛出的 4 类候选抓取姿态交给 **LinUCB 上下文赌博机**，结合视觉提取的三维几何与材质特征 $x_t = [\text{表面曲率}, \text{湿滑反光度}, \text{把手显著度}]^\top$ 在线边抓边学，短短几十次交互即可根据物体外观精准匹配最稳固的抓取策略！

为帮助读者彻底贯通互联网排序系统与具身机器人决策栈，我们将两者的核心部件逐一映射对照如下：

| 推荐与检索系统核心概念 | 具身智能与机器人控制对应部件 | 解决的核心物理或计算矛盾 |
| :--- | :--- | :--- |
| **海量商品候选池（Item Pool）** | 预训练动作原语库、轨迹模板与遥操作演示片段 | 技能总数随任务扩展呈千百级膨胀，无法逐条跑重型动力学评估 |
| **双塔内积 + ANN 索引召回** | 视觉语言上下文编码器 $\times$ 技能语义向量毫秒初筛 | 将全库扫描从线性复杂度压至亚线性，守住控制规划实时预算 |
| **CTR 二阶/高阶特征交叉精排** | 物体材质 $\times$ 夹持力 $\times$ 关节裕度的安全可行性评分 | 捕捉“薄壁玻璃 $\times$ 大力硬夹 $=$ 碎裂”等强非线性耦合禁忌 |
| **DIN 目标感知历史序列注意力** | 根据当前候选子动作唤醒长程任务中关联的前序状态 | 避免长操作序列简单平均池化冲淡关键前置装配约束 |
| **曝光偏差与分组 `GAUC` 评测** | 仿真高频姿态偏置治理与按场景难度分组测算成功率 | 防止模型靠“挑软柿子场景”刷高混池平均分而在单场景内排反 |
| **LinUCB / 汤普森采样在线探索** | Sim2Real 未知摩擦与异形物体的抓取姿态自适应寻优 | 防止早期偶然打滑锁死最优抓法，以最小摔落代价探明接触边界 |

### 5.2 可复现具身微核：双塔技能召回 + LinUCB 抓取姿态在线自适应闭环

下面用纯 Python + NumPy 完整打通这一两阶段具身决策微核：先从 8 个机器人原子技能中通过双塔内积召回针对“湿滑台面带柄马克杯”的 Top-4 抓取技能，再在 200 件几何曲率与湿滑度随机变化的物体流上对比 `greedy`、`eps_greedy` 与 `linucb` 的累积摔落遗憾与整体抓取成功率：

```python
import numpy as np

# 阶段一：具身技能库双塔粗召回（从 8 个原子操作技能中快速筛出 Top-4 候选）
SKILL_NAMES = [
    "顶部真空吸取", "平行夹爪侧捏", "把手包络钩取", "双指底部托举",
    "铰链门拉拽",   "海绵平面擦拭", "重物双臂抱起", "旋钮顺时针拧转",
]
# 离线预计算的右塔技能能力向量 Q_skills (8, 3)：对应 [单手抓取度, 抗湿滑度, 精细贴合度]
Q_skills = np.array([
    [0.85, 0.20, 0.50], [0.80, 0.25, 0.60], [0.90, 0.85, 0.80], [0.78, 0.80, 0.70],
    [0.15, 0.30, 0.40], [0.10, 0.60, 0.20], [0.45, 0.35, 0.15], [0.20, 0.25, 0.75],
])
u_task = np.array([0.90, 0.75, 0.70])  # 左塔编码查询："湿滑台面抓取带柄马克杯"
top4_ids = np.argsort(-(Q_skills @ u_task))[:4]
print("双塔召回 Top-4 技能:", [SKILL_NAMES[i] for i in top4_ids])

# 阶段二：LinUCB 在召回的 4 类抓取姿态中根据视觉上下文 [曲率, 湿滑度, 把手显著度] 在线择优
THETA_TRUE = np.array([
    [ 0.2, -0.7,  0.1],  # 顶部吸取（怕高曲率凹凸与湿滑）
    [ 0.6, -0.5,  0.1],  # 侧面平捏（耐受一定曲率，但湿滑易脱手）
    [-0.1,  0.1,  0.9],  # 把手钩取（有把手时极稳，不怕湿滑）
    [ 0.4,  0.5, -0.2],  # 底部托举（适合湿滑无把手的圆润器皿）
])


def simulate_grasp_bandit(mode: str, T: int = 200, alpha: float = 0.8, eps: float = 0.1) -> tuple[float, float]:
    """仿真机器人在 200 次未知物体抓取中在线学习挑选最优抓取技能。"""
    rng = np.random.default_rng(42)
    n_arms, d = THETA_TRUE.shape
    A_mats = [np.eye(d) for _ in range(n_arms)]
    b_vecs = [np.zeros(d) for _ in range(n_arms)]
    cum_regret = 0.0
    success_cnt = 0

    for _ in range(T):
        ctx = rng.uniform(0.0, 1.0, size=d)
        true_probs = 1.0 / (1.0 + np.exp(-2.5 * (THETA_TRUE @ ctx)))
        oracle_prob = float(true_probs.max())

        scores = np.zeros(n_arms)
        for a in range(n_arms):
            A_inv = np.linalg.inv(A_mats[a])
            theta_hat = A_inv @ b_vecs[a]
            exploit = float(ctx @ theta_hat)
            explore = alpha * float(np.sqrt(ctx @ A_inv @ ctx)) if mode == "linucb" else 0.0
            scores[a] = exploit + explore

        if mode == "eps_greedy" and rng.random() < eps:
            chosen = int(rng.integers(0, n_arms))
        else:
            chosen = int(np.argmax(scores))

        reward = float(rng.random() < true_probs[chosen])
        success_cnt += int(reward)
        cum_regret += oracle_prob - float(true_probs[chosen])
        A_mats[chosen] += np.outer(ctx, ctx)
        b_vecs[chosen] += reward * ctx

    return cum_regret, success_cnt / T


for policy_name in ("greedy", "eps_greedy", "linucb"):
    regret_val, succ_rate = simulate_grasp_bandit(policy_name)
    print(f"策略 {policy_name:10s} | 200次抓取累积遗憾 = {regret_val:6.2f} | 整体抓取成功率 = {succ_rate * 100:5.1f}%")
```

运行输出：

```text
双塔召回 Top-4 技能: ['把手包络钩取', '双指底部托举', '平行夹爪侧捏', '顶部真空吸取']
策略 greedy     | 200次抓取累积遗憾 =  57.29 | 整体抓取成功率 =  53.5%
策略 eps_greedy | 200次抓取累积遗憾 =  50.23 | 整体抓取成功率 =  60.0%
策略 linucb     | 200次抓取累积遗憾 =   8.66 | 整体抓取成功率 =  75.0%
```

看这组干净利落的闭环数据：第一阶段双塔内积瞬间滤除开关门、拧旋钮等无关技能，精准捞回全部 4 种抓取原语；第二阶段面对真实物理摩擦不确定性，纯贪心死守早期偶然成功的单一抓法，成功率仅 `53.5%`；而 **LinUCB** 借助不确定性椭球定向探索，将累积遗憾压低超过 **84%**（从 `57.29` 降至 `8.66`），把真机抓取成功率稳稳推升至 `75.0%`！

---

## 6. 具身连接点：从本章通往机器人技术栈

- **双塔向量内积检索 $\to$ 具身演示经验库检索增强（RAG for Imitation Learning）**：直接衔接 [04 · 近邻方法与距离搜索](./机器学习专题/04-近邻方法与距离搜索.md) 与 [09 · 模仿学习（ACT 与 Diffusion Policy）](../embodied-core/14-Visuomotor-Imitation-ACT-and-Diffusion.md)，让机器人在陌生桌面布局下毫秒级检索最相似的人类遥操作示范片段作为动作条件引导。
- **单步 Contextual Bandit $\to$ 多步序贯强化学习（MDP / PPO）**：Bandit 是时间视野 $H = 1$ 的强化学习基石；当抓取前的推拨重排动作会改变后续状态分布时，自然通往 [11 · 深度强化学习](./深度学习专题/11-深度强化学习.md) 与 [07 · 足式运动控制强化学习（PPO / AMP）](../embodied-core/12-RL-Locomotion-PPO-RMA-and-AMP.md)。
- **线上时间防穿越与曝光偏移治理 $\to$ Sim2Real 分布漂移诊断**：特征时间一致性校验与在线分布监控直接对应 [15 · 特征存储与时间一致性](./机器学习专题/15-特征存储与时间一致性.md)、[14 · 模型监控与数据漂移](./机器学习专题/14-模型监控与数据漂移.md) 及 [08 · 遥操作与 Sim2Real 真机部署](../embodied-core/13-Whole-Body-Teleop-and-Sim2Real-Safety.md)。

---

## 7. 常见误区

- **拿不同候选池规模的 `Recall@K` 横向对比模型优劣**：在“1 正 + 99 随机负采样”小池子里算出的 `Recall@10` 远高于“全库 100 万候选检索”的真实指标，汇报排序指标必须显式锁死候选集与负采样协议。
- **把“曝光未点击”直接等同于“绝对负偏好”**：未点击混杂了排名靠后没看见、注意力转移等噪声，盲目当绝对负例拟合会严重放大热门马太效应与位置偏置。
- **误以为双塔召回模型能在塔底直接拼接用户与物品交叉特征**：一旦在中间层引入跨塔交互，全库候选向量就随每次查询动态改变，离线预计算与 ANN 亚线性加速瞬间失效。
- **用随机打乱（Random Split）而非按时间戳切分序列推荐数据集**：把用户明天点击的商品放进训练集去预测今天中午的点击，属于严重的未来信息穿越泄漏。
- **在线自适应决策直接上纯贪心（$\epsilon = 0$）**：忽略冷启动候选的高方差不确定性，导致系统陷入局部次优选项的反馈死锁。

---

## 小结

- 工业级检索与决策依赖**召回—粗排—精排—重排**多级漏斗，在毫秒级延迟预算内逐级平衡全库覆盖率与细粒度排序精度，同时需治理超大稀疏嵌入表的存储开销。
- **双塔模型**通过解耦查询塔与候选塔实现离线建库与 ANN 高速匹配，配合 **BPR 成对排序损失**处理隐式反馈，并以 `Recall@K` 和带对数位置折损的 `NDCG@K` 度量排序质量。
- 精排阶段利用 **FM** 低秩隐向量内积将二阶稀疏交叉从 $O(km^2)$ 精确化简至 $O(km)$，借助 **DCN** 括号结合律实现 $O(d)$ 高阶交叉，通过 **DIN 目标感知注意力**动态聚焦相关历史，并用 **MMoE** 缓解多目标冲突。
- 排序日志天然受曝光与位置偏差污染（可用 **IPS** 逆倾向加权纠偏）；引入 **UCB1、汤普森采样与 LinUCB** 能在不确定性椭球引导下高效权衡探索与利用，直接赋能具身技能库检索与未知物体抓取姿态在线优选。

---

## 练习与参考答案

1. **假设某测试查询有 2 个真实相关动作 $\{A, D\}$，模型给出的 Top-3 推荐依次为 $[B, A, D]$，请手算 $\text{Recall}@3$ 与 $\text{NDCG}@3$（保留 4 位小数）。若另一实验在“1 正 + 9 负”采样池测得 $\text{NDCG}@3 = 0.92$，两者能直接比高低吗？**
   - **参考答案**：Top-3 中命中了 $A$ 和 $D$ 全部 2 个相关项，故 $\text{Recall}@3 = 2/2 = 1.0000$。命中标记序列为 $[0, 1, 1]$，$\text{DCG}@3 = 0/\log_2 2 + 1/\log_2 3 + 1/\log_2 4 \approx 0 + 0.63093 + 0.5 = 1.13093$；理想排列为 $[1, 1, 0]$，$\text{IDCG}@3 = 1/\log_2 2 + 1/\log_2 3 \approx 1.63093$，故 $\text{NDCG}@3 = 1.13093 / 1.63093 \approx 0.6934$。不能与采样小池子的 $0.92$ 直接比较，因为候选池大小与负样本难度改变了排名概率基准。
2. **为什么双塔召回模型能轻松支撑毫秒级扫描百万级技能/物品库，而包含底层交叉特征的 DeepFM 或 DIN 精排网络只能处理几百个候选？**
   - **参考答案**：双塔模型的候选右塔完全不依赖当前查询输入，所有百万级候选向量均可离线预计算并存入 HNSW/IVF 等近似最近邻（ANN）索引，线上仅需一次左塔前向加亚线性向量检索；而精排网络在底层就将查询特征与每个候选特征拼接或做目标注意力交互，无法离线预计算，每次请求必须对 $M$ 个候选逐一执行完整网络前向，计算量随 $M$ 线性增长。
3. **在稀疏高维特征场景下，因子分解机（FM）相比直接学习二阶交叉权重矩阵 $W_{ij} x_i x_j$ 解决了哪两个致命瓶颈？DCN 交叉层又是如何避免构造 $O(d^2)$ 外积矩阵的？**
   - **参考答案**：FM 第一解决了未共现泛化瓶颈（用低维隐向量内积 $\langle v_i, v_j \rangle$ 替代独立参数，未同框特征亦可计算交叉），第二借助和平方减平方和恒等变形将复杂度从 $O(km^2)$ 降至 $O(km)$。DCN 在计算 $x^{(0)}(x^{(l)\top} w^{(l)})$ 时利用结合律先算括号内的向量标量内积 $x^{(l)\top} w^{(l)} \in \mathbb{R}$，再数乘 $x^{(0)}$，从而保持严格的 $O(d)$ 线性空间与时间开销。
4. **机器人在真机上用在线学习挑选抓取姿态时，为什么 LinUCB 比盲目的 $\epsilon$-Greedy 收敛更快、摔碎物体的累积遗憾更低？什么情况下不能只用 Bandit 而必须改用完整强化学习？**
   - **参考答案**：$\epsilon$-Greedy 对所有非最优动作一视同仁地随机乱试，即便某个姿态已被证实必败仍会按 $\epsilon/K$ 概率反复踩坑；而 LinUCB 利用特征协方差逆矩阵度量当前物体上下文在各姿态下的置信椭球宽度 $\sqrt{x^\top A_a^{-1} x}$，只针对样本稀缺的不确定特征方向做有价值的探索。当本步动作会改变下一时刻环境物理状态（如推开障碍物为下一步腾出空间的多步序贯操作）时，无状态转移假设失效，必须升级为强化学习（MDP）。

---

## 参考与来源

- [Rendle (2010) — Factorization Machines (FM)](https://ieeexplore.ieee.org/document/5694074)
- [Rendle et al. (2009) — BPR: Bayesian Personalized Ranking from Implicit Feedback](https://arxiv.org/abs/1205.2618)
- [Cheng et al. (2016) — Wide & Deep Learning for Recommender Systems](https://arxiv.org/abs/1606.07792)
- [Zhou et al. (2018) — Deep Interest Network for Click-Through Rate Prediction (DIN)](https://arxiv.org/abs/1706.06978)
- [Ma et al. (2018) — Modeling Task Relationships in Multi-task Learning with Multi-gate Mixture-of-Experts (MMoE)](https://dl.acm.org/doi/10.1145/3219819.3220007)
- [Li et al. (2010) — A Contextual-Bandit Approach to Personalized News Article Recommendation (LinUCB)](https://arxiv.org/abs/1003.0146)
- [Lattimore & Szepesvári (2020) — Bandit Algorithms (Cambridge University Press)](https://tor-lattimore.com/downloads/book/book.pdf)
