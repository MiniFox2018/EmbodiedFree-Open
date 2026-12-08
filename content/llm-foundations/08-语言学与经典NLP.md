# 08 · 语言学脉络与经典统计 NLP：从信息熵、N-gram 到 BM25 与词向量

> **学习目标**：厘清形态、句法、语义与语用四层语言学结构与统计子词之间的契约边界，从第一性原理推导香农信息熵、交叉熵与语言模型困惑度（PPL），亲手搭建带平滑机制的 N-gram 马尔可夫语言模型与纯 Python 标准库 Okapi BM25 稀疏检索引擎，吃透分布式语义假说与 Word2Vec 负采样几何本质，并将其延伸至具身智能混合工具检索（Hybrid RAG + RRF）与多峰遥操作动作熵诊断。

> **前置建议**：建议先阅读 [02 · 文本、Tokenizer 与 Embedding](./02-文本-Tokenizer与Embedding.md) 与 [04 · Transformer 与 GPT 架构](./04-Transformer与GPT架构.md)；概率与对数运算基础可参考 [概率统计与信息论](../ai-foundations/02-概率统计与信息论.md)。

---

## 1. 大模型时代，为什么依然要懂语言学与经典 NLP？

走进大语言模型时代后，不少初学者容易产生一种错觉：*“既然 Transformer 靠海量算力端到端吃下了一切文本，那些古老的句法树、信息熵、N-gram 和 BM25 是不是早就该进博物馆了？”*

恰恰相反！在真实的现代大模型与具身智能工程栈中，经典 NLP 不仅没有消亡，反而化作了三根不可替代的承重柱：
1. **第一根柱子是“评价标尺”**：预训练大模型的损失函数就是**交叉熵**，衡量基座好坏的核心内生指标就是源于香农信息论的**困惑度（Perplexity）**。
2. **第二根柱子是“精确检索地基”**：今天所有工业级检索增强生成（RAG）与机器人 API 工具库检索，几乎清一色采用 **BM25 稀疏词面检索 + 稠密向量语义检索** 的双路混合架构——因为面对芯片型号、ROS 2 话题名或十六进制故障码时，50 年前的统计词频算法往往比百亿参数嵌入模型更精准！
3. **第三根柱子是“语义边界诊断”**：模型能写出流畅漂亮的句子，绝不等于它消解了指代歧义或看懂了否定词的作用域；不懂语言学结构契约，工程师在面对幻觉与指令误判时就会沦为盲人摸象。

### 1.1 语言学四层透镜：从字符积木到弦外之音

人类自然语言之所以既精妙又充满陷阱，是因为它天然叠合了四个抽象层级。我们用一个具身家庭服务机器人的日常指令来拆解这四层透镜：

```text
原始指令：“把茶几上那只没盖盖子的保温杯拧紧，别碰旁边的玻璃碗，然后把它递给我。”

[第 1 层 · 形态学 Morphology]  词素构词 vs 统计子词：如英语 unscrewed = un-(反向) + screw(词根) + -ed(过去时)
        ↓
[第 2 层 · 句法学 Syntax]      主谓宾与修饰骨架：谁修饰谁？（“没盖盖子的”修饰“保温杯”，而非“茶几”）
        ↓
[第 3 层 · 语义学 Semantics]   字面真值、否定作用域与指代链：“别碰”管辖“玻璃碗”；末尾的“它”指代“保温杯”而非“玻璃碗”！
        ↓
[第 4 层 · 语用学 Pragmatics]  物理情境与言外意图：若茶几上只有一只敞口水杯，“这杯子漏水了”在语用上即隐含“请去擦干并扶正”
```

掌握这四层区分，能帮你瞬间避开三个高频工程盲点：
- **统计 Token 绝不等于语言学词素（Morpheme）**：在第 02 章学过的 BPE 分词器完全按字节对共现频率贪心合并，它可能把英语 `"unhappiness"` 切成 `["un", "hap", "piness"]`，纯粹是为了压缩编码长度，并不代表分词器“懂语法词根”。
- **词袋相同绝不等于句法角色相同**：“机械臂撞碎了实验台上的烧杯”与“实验台上的烧杯撞碎了机械臂”拥有一模一样的词汇集合，但**依存句法（Dependency Syntax）**中的施事主语（`nsubj`）与受事宾语（`dobj`）完全颠倒。
- **否定与量词的作用域（Scope）极其脆弱**：“**所有**红色急停按钮都**未**触发”与“**并非所有**红色急停按钮都触发了”只差语序，在安全逻辑上却是“全员正常”与“已有部分报警”的生死之别。

### 1.2 结构化信息抽取的严格边界：NER、共指与实体链接

在构建知识库或解析复杂任务指令时，经典 NLP 将“从文本提炼结构化对象”拆解为三步严格递进的契约：

| 任务名称 | 输入与输出契约 | 具身指令示例（`"把宇树 Go2 开回 B2 充电桩，让它待机"`） | 典型评测陷阱 |
| :--- | :--- | :--- | :--- |
| **命名实体识别（NER）** | 定位文本连续字符区间 `[start, end)`（0 起始，含空格）并赋予预定义类别 | 识别 `[1, 7) -> "宇树 Go2" (ROBOT)`、`[11, 17) -> "B2 充电桩" (LOC)` | 单看 Token 级准确率会掩盖实体首尾边界切歪的错误，必须看严格 **Span-level F1** |
| **共指消解（Coreference）** | 将全文指向同一现实对象的名字、名词短语与**代词**聚成簇 | 将代词 `"它"` 与前文的 `"宇树 Go2"` 归入同一实体簇 | 代词 `"它"` 不是专有名词（NER 不标），但却是共指链的核心节点，绝不能漏掉！ |
| **实体链接（Entity Linking）** | 将提及映射到数据库唯一规范 ID（或判为库外新对象 `NIL`） | 将 `"B2 充电桩"` 映射至地图坐标表主键 `dock_station_b2_01` | 知识库查不到候选（空召回）只说明词表或别名缺失，绝不能直接断言现实中无此物体 |

---

## 2. 语言模型的数学标尺：香农信息熵、交叉熵与困惑度

在动手写任何语言模型之前，我们必须先回答一个根本问题：**怎样用数学公式客观衡量“一个模型预测下一个词的能力有多强”？**

1948 年，信息论之父克劳德·香农（Claude Shannon）给出了完美答案：信息的本质是**消除不确定性（惊奇度 Surprise）**。

### 2.1 从“折半猜词游戏”推导信息熵 $H(P)$

假设机器人的动作词表里只有 $8$ 个等概率出现的指令词（每个词真实出现概率均为 $P(x) = \frac{1}{8}$）。如果你用“是/否”折半查找去猜下一个词，第一次问“在前 4 个里吗？”，第二次问“在前 2 个里吗？”，第三次就能百分之百锁定答案——平均恰好需要 **$\log_2 8 = 3$ 个比特（bits）** 的信息量！

如果某个事件发生的概率是 $P(x)$，它一旦发生带给我们的“惊奇度（自信息）”就是 $-\log_2 P(x)$：越罕见的事（$P(x)$ 越小）越让人吃惊；必然发生的事（$P(x)=1$）惊奇度为 $0$。对整个真实分布 $P$ 求期望，就得到了衡量系统内在不确定性的**香农信息熵（Shannon Entropy）**：

$$H(P) = -\sum_{x \in V} P(x) \log_2 P(x) \quad (\text{单位：bit})$$

### 2.2 交叉熵 $H(P, Q)$ 与困惑度（Perplexity）的“分叉路口”直觉

在训练语言模型时，我们并不知道上帝视角的真实分布 $P$，手里只有模型给出的预测分布 $Q(x_t \mid x_{<t})$ 和一段长度为 $T$ 的真实测试语料 $x_1, x_2, \dots, x_T$。用我们的模型 $Q$ 去编码真实语料所需的平均对数代价，就是深度学习中最熟悉的**经验交叉熵损失（Cross-Entropy Loss，通常以自然对数 $\ln$ 计量，单位 nat）**：

$$\mathcal{L}_{\text{CE}} = -\frac{1}{T} \sum_{t=1}^{T} \ln Q(x_t \mid x_{<t})$$

为什么论文里总喜欢报告 **困惑度（Perplexity，简称 PPL）**，而不是直接报告交叉熵？我们把交叉熵放回指数上看看：

$$\mathrm{PPL}(Q) = \exp(\mathcal{L}_{\text{CE}}) = \exp\left(-\frac{1}{T} \sum_{t=1}^{T} \ln Q(x_t \mid x_{<t})\right) = \left(\prod_{t=1}^{T} \frac{1}{Q(x_t \mid x_{<t})}\right)^{\frac{1}{T}}$$

> **认知脚手架（把 PPL 想象成“每走一步面临的等概率分叉路口数”）**：假设模型每一步都对 $k$ 个候选词犹豫不决、给每个词分配相等概率 $\frac{1}{k}$（且真实词在其中），代入上式立刻得到 $\mathrm{PPL} = (\prod_{t=1}^T k)^{1/T} = k$！因此 `PPL = 8.0` 直观意味着模型每预测一个词的迷茫程度等价于在 8 个等可能选项里盲猜，越接近理想下界 `1.0` 越精准；但比较 PPL 时两模型必须使用**完全相同的 Tokenizer 词表**，否则步数分母 $T$ 不同，跨词表直接比数值毫无意义。

---

## 3. N-gram 统计语言模型：马尔可夫截断与零概率陷阱

### 3.1 概率链式法则与马尔可夫假设

给定词序列 $x_1, x_2, \dots, x_T$，严格的概率链式法则将其联合概率拆解为每一步条件概率的连乘：

$$P(x_1, x_2, \dots, x_T) = \prod_{t=1}^{T} P(x_t \mid x_1, x_2, \dots, x_{t-1})$$

在神经网络诞生前，靠数数统计语料库根本不可能穷举任意长的历史前缀 $x_{1:t-1}$。于是经典统计 NLP 引入了 **$(n-1)$ 阶马尔可夫假设（Markov Assumption）**：假设当前词的出现概率**只依赖它紧邻的前 $n-1$ 个词**！
- **Unigram（$n=1$）**：完全不管上下文，$P(x_t)$ 只看全局词频；
- **Bigram（$n=2$）**：只看前 1 个词，$P(x_t \mid x_{<t}) \approx P(x_t \mid x_{t-1})$；
- **Trigram（$n=3$）**：只看前 2 个词，$P(x_t \mid x_{<t}) \approx P(x_t \mid x_{t-2}, x_{t-1})$。

以 Bigram 为例，最直观的最大似然估计（MLE）就是直接去训练语料里数共现频次 $c(\cdot)$：

$$P_{\text{MLE}}(x_t \mid x_{t-1}) = \frac{c(x_{t-1}, x_t)}{c(x_{t-1})}$$

### 3.2 零概率坍塌与拉普拉斯平滑（Add-$k$ Smoothing）

上式看似简单优美，一上真实测试集却会立刻引发灾难：**只要测试句里出现哪怕一个训练集没见过的合法词对（例如训练集见过 `"打开 红色 抽屉"` 和 `"关闭 红色 柜门"`，测试集说 `"关闭 蓝色 抽屉"`），分子 $c(\text{"关闭"}, \text{"蓝色"}) = 0$ 就会把整句话的连乘概率一票否决乘成 `0`，导致对数爆炸、困惑度 $\mathrm{PPL} = \infty$！**

为了给未见组合留一线生机，最经典的补救方案是**加 $k$ 平滑（Add-$k$ / Laplace Smoothing）**——给词表（大小为 $|V|$）中每一个可能后继词的分子统统预支 $k > 0$ 次伪计数，同时在分母加上 $k|V|$ 保证条件概率之和仍严格等于 $1$：

$$P_{\text{add-}k}(x_t \mid x_{t-1}) = \frac{c(x_{t-1}, x_t) + k}{c(x_{t-1}) + k |V|}$$

工业界更精细的统计语言模型还会采用 **Kneser-Ney 插值平滑**或**阶数回退（Backoff）**（查不到 3-gram 就退一步查 2-gram，再查不到退回 1-gram）。然而，无论平滑技巧多高超，N-gram 终究撞上了两堵铁墙：**一是参数空间随 $|V|^n$ 指数爆炸的稀疏墙**，**二是死板的字面匹配无法理解同义词**（见过 `"打开 柜门"` 却依然不认识 `"开启 柜门"`）。

下面用纯 Python 亲手跑通信息熵、未平滑 MLE 的零概率崩溃以及加 $k$ 平滑修复：

```python
import math
from collections import Counter


def shannon_entropy_bits(probs: list[float]) -> float:
    """计算离散分布的香农信息熵 H(P)（单位：bit）。"""
    return -sum(p * math.log2(p) for p in probs if p > 0.0)


fair_8 = [1 / 8] * 8
peaked_8 = [0.72, 0.10, 0.06, 0.04, 0.02, 0.02, 0.02, 0.02]
print(f"8 选 1 均匀分布 -> H = {shannon_entropy_bits(fair_8):.2f} bits | 等效困惑度 2^H = {2 ** shannon_entropy_bits(fair_8):.2f}")
print(f"高确信尖峰分布 -> H = {shannon_entropy_bits(peaked_8):.2f} bits | 等效困惑度 2^H = {2 ** shannon_entropy_bits(peaked_8):.2f}")

train_sents = [
    ["<s>", "打开", "红色", "抽屉", "</s>"],
    ["<s>", "打开", "蓝色", "柜门", "</s>"],
    ["<s>", "关闭", "红色", "柜门", "</s>"],
]
vocab = sorted({tok for sent in train_sents for tok in sent if tok != "<s>"})
bigram_counts: dict[tuple[str, str], int] = Counter()
context_counts: dict[str, int] = Counter()
for sent in train_sents:
    for prev_tok, curr_tok in zip(sent[:-1], sent[1:]):
        bigram_counts[(prev_tok, curr_tok)] += 1
        context_counts[prev_tok] += 1


def eval_bigram_ppl(test_sent: list[str], k: float) -> tuple[float, float]:
    """用加 k 平滑计算测试句的序列概率与困惑度 PPL。"""
    V = len(vocab)
    log_prob_sum = 0.0
    steps = len(test_sent) - 1
    for prev_tok, curr_tok in zip(test_sent[:-1], test_sent[1:]):
        num = bigram_counts[(prev_tok, curr_tok)] + k
        den = context_counts[prev_tok] + k * V
        p = num / den if den > 0 else 0.0
        if p == 0.0:
            return 0.0, float("inf")
        log_prob_sum += math.log(p)
    seq_prob = math.exp(log_prob_sum)
    ppl = math.exp(-log_prob_sum / steps)
    return seq_prob, ppl


# 测试句包含重组出的未见二元组 ("关闭", "蓝色") 与 ("蓝色", "抽屉")
test_sent = ["<s>", "关闭", "蓝色", "抽屉", "</s>"]
p_mle, ppl_mle = eval_bigram_ppl(test_sent, k=0.0)
p_smooth, ppl_smooth = eval_bigram_ppl(test_sent, k=0.5)
print(f"未平滑 MLE (k=0.0)   -> 句概率={p_mle:.6f}, PPL={ppl_mle}")
print(f"加 k 平滑  (k=0.5)   -> 句概率={p_smooth:.6f}, PPL={ppl_smooth:.2f}")
```

运行输出：

```text
8 选 1 均匀分布 -> H = 3.00 bits | 等效困惑度 2^H = 8.00
高确信尖峰分布 -> H = 1.55 bits | 等效困惑度 2^H = 2.94
未平滑 MLE (k=0.0)   -> 句概率=0.000000, PPL=inf
加 k 平滑  (k=0.5)   -> 句概率=0.000950, PPL=5.70
```

---

## 4. 稀疏检索常青树：从 TF-IDF 演进到 Okapi BM25

当我们面对十万篇技术文档，想快速找出与用户查询 $Q$ 最相关的前 5 篇喂给大模型（即 RAG 检索阶段）时，怎样给每篇文档 $D$ 打分？

### 4.1 TF-IDF 的核心直觉与两大先天缺陷

如果只数查询词在文档里出现了几次（词频 **TF**），那么像 `"的"`、`"系统"`、`"机械臂"` 这类在每篇手册里都成堆出现的泛词就会喧宾夺主。因此 **TF-IDF** 引入了**逆文档频率（IDF）**：一个词在越少文档里出现过（文档频率 $\mathrm{df}(q)$ 越小），它的信息区分度就越高！例如 $N=1000$ 篇机器人手册中，`"机械臂"` 出现在全部 $1000$ 篇里（$\ln(1000/1000) = 0$，毫无区分价值），而故障码 `"ERR_CAN_0x42"` 只在 $1$ 篇排障指南中出现（$\ln(1000/1) \approx 6.91$，一击必中！）。

然而，朴素 `TF × IDF` 在真实搜索引擎中暴露出了两大致命缺陷：
1. **词频无上限线性膨胀**：如果某篇啰嗦的总结文档把关键词重复写了 `20` 遍，它的 TF 得分竟然是只精炼提到 `1` 遍文档的 **20 倍**！事实上，一个词出现第 1、第 2 次时相关性跃升最快，出现第 10 次和第 20 次几乎不再增加新证据。
2. **长文档天然占便宜**：一篇 5000 字的长报告哪怕只是顺带提了几嘴某个词，命中次数也远多于一篇 100 字的精准排障卡片。

### 4.2 Okapi BM25 公式拆解与纯 Python 标准库实现

为了彻底根治这两大顽疾，Stephen Robertson 与 Karen Spärck Jones 提出了信息检索史上最经典的 **Okapi BM25** 算法——直到今天，它依然是 Elasticsearch、Milvus 混合检索与大模型工具路由的默认稀疏检索引擎！对于查询词集合 $Q = \{q_1, \dots, q_m\}$ 与文档 $D$，其打分公式为：

$$\mathrm{BM25}(Q, D) = \sum_{q \in Q} \underbrace{\ln\left(1 + \frac{N - \mathrm{df}(q) + 0.5}{\mathrm{df}(q) + 0.5}\right)}_{\text{平滑概率 IDF（词越稀有越高）}} \cdot \underbrace{\frac{f(q, D) \cdot (k_1 + 1)}{f(q, D) + k_1 \cdot \left(1 - b + b \cdot \frac{|D|}{\mathrm{avgdl}}\right)}}_{\text{带篇幅惩罚的渐近饱和 TF}}$$

别被分式吓到，拆开看每一项都直白得像常识：
- $f(q, D)$ 是词 $q$ 在文档 $D$ 中出现的次数；$|D|$ 是该文档词数，$\mathrm{avgdl}$ 是全库平均文档词数。
- **超参数 $k_1$（常取 `1.2 ~ 1.5`）控制词频饱和速度**：当 $f(q, D) \to \infty$ 时，右边分式的极限严格被封顶在 **$k_1 + 1$**（例如 $k_1=1.5$ 时封顶在 `2.5`）！哪怕恶意堆砌一万次关键词，得分也绝不会突破 `2.5` 倍上限。
- **超参数 $b \in [0, 1]$（常取 `0.75`）控制文档长度惩罚力度**：若某篇文档比平均长度长一倍（$|D|/\mathrm{avgdl} = 2$），分母就会变大，压低单次词频的含金量；若设 $b=0$ 则完全关闭长度归一化。

下面我们不依赖任何第三方库，用**纯 Python 标准库**从零写出一个工业级可读的 `SimpleBM25` 引擎，并在机器人运维语料上亲测它的稀有码锁定与词频饱和威力：

```python
import math
from collections import Counter


class SimpleBM25:
    """纯 Python 标准库实现的 Okapi BM25 稀疏检索器（输入已切词列表）。"""

    def __init__(self, tokenized_docs: list[list[str]], k1: float = 1.5, b: float = 0.75) -> None:
        self.k1 = k1
        self.b = b
        self.docs = [[t.lower() for t in doc] for doc in tokenized_docs]
        self.N = len(self.docs)
        self.doc_lens = [len(doc) for doc in self.docs]
        self.avgdl = sum(self.doc_lens) / self.N
        self.tf_list = [Counter(doc) for doc in self.docs]
        self.df: dict[str, int] = Counter()
        for tf in self.tf_list:
            for term in tf:
                self.df[term] += 1

    def idf(self, term: str) -> float:
        n_q = self.df.get(term.lower(), 0)
        return math.log(1.0 + (self.N - n_q + 0.5) / (n_q + 0.5))

    def score(self, query_tokens: list[str]) -> list[float]:
        scores = [0.0] * self.N
        for i, tf in enumerate(self.tf_list):
            dl = self.doc_lens[i]
            norm_denom = self.k1 * (1.0 - self.b + self.b * (dl / self.avgdl))
            for raw_term in query_tokens:
                term = raw_term.lower()
                f = tf.get(term, 0)
                if f > 0:
                    tf_sat = (f * (self.k1 + 1.0)) / (f + norm_denom)
                    scores[i] += self.idf(term) * tf_sat
        return scores


# 4 篇机器人运维与工具文档（D0 故意堆砌高频泛词“机械臂”，D1 含稀有故障码 ERR_CAN_0x42）
manual_docs = [
    "机械臂 日常 保养 指南 检查 机械臂 外壳 螺丝 与 机械臂 底座 清洁 确保 机械臂 整洁".split(),
    "机械臂 故障码 ERR_CAN_0x42 排查 腕部 电机 总线 超时 调用 reset_can_bus 服务 复位".split(),
    "机械臂 视觉 相机 标定 流程 使用 棋盘格 完成 手眼 外参 标定 与 误差 检查".split(),
    "机械臂 夹爪 过流 保护 说明 电机 电流 超限 自动 卸力 检查 物体 卡死".split(),
]
bm25 = SimpleBM25(manual_docs, k1=1.5, b=0.75)
print(f"IDF('机械臂') = {bm25.idf('机械臂'):.3f} (篇篇出现，低区分度) vs IDF('err_can_0x42') = {bm25.idf('ERR_CAN_0x42'):.3f} (独有罕见词，高权重)")

query = ["机械臂", "ERR_CAN_0x42", "复位"]
bm25_scores = bm25.score(query)
for idx, sc in sorted(enumerate(bm25_scores), key=lambda x: x[1], reverse=True):
    print(f"D{idx} | BM25={sc:6.3f} | {' '.join(manual_docs[idx][:7])}...")

for freq in [1, 2, 5, 20]:
    sat = (freq * (1.5 + 1.0)) / (freq + 1.5)
    print(f"词频 f={freq:2d} -> 原始词频={freq:2d}, BM25 饱和项={sat:.3f} (渐近上限 k1+1=2.500)")
```

运行输出：

```text
IDF('机械臂') = 0.105 (篇篇出现，低区分度) vs IDF('err_can_0x42') = 1.204 (独有罕见词，高权重)
D1 | BM25= 2.646 | 机械臂 故障码 ERR_CAN_0x42 排查 腕部 电机 总线...
D0 | BM25= 0.187 | 机械臂 日常 保养 指南 检查 机械臂 外壳...
D3 | BM25= 0.107 | 机械臂 夹爪 过流 保护 说明 电机 电流...
D2 | BM25= 0.104 | 机械臂 视觉 相机 标定 流程 使用 棋盘格...
词频 f= 1 -> 原始词频= 1, BM25 饱和项=1.000 (渐近上限 k1+1=2.500)
词频 f= 2 -> 原始词频= 2, BM25 饱和项=1.429 (渐近上限 k1+1=2.500)
词频 f= 5 -> 原始词频= 5, BM25 饱和项=1.923 (渐近上限 k1+1=2.500)
词频 f=20 -> 原始词频=20, BM25 饱和项=2.326 (渐近上限 k1+1=2.500)
```

看，尽管 `D0` 塞进了整整 4 次 `"机械臂"`，BM25 依然稳稳压低了泛词权重，并以 `2.646` 比 `0.187` 的压倒性优势把真正包含 `ERR_CAN_0x42` 的排障指南 `D1` 送上榜首！

---

## 5. 从正交符号到几何空间：分布式语义假说与 Word2Vec

BM25 虽强，却有一个与生俱来的盲区：**词面鸿沟（Lexical Gap）**。如果用户搜 `"夹爪夹持水杯打滑"`，而文档里写的是 `"末端手爪抓取玻璃杯脱落"`，零重叠的词面会让稀疏检索瞬间哑火——因为在独热编码（One-Hot）世界里，`"抓取"` 与 `"夹持"` 是两根互相垂直的坐标轴，内积恒等于 `0`！

### 5.1 分布式假说与 Skip-gram 负采样（SGNS）

怎样让计算机自己悟出 `"抓取"` 和 `"夹持"` 意思相近？语言学家 J. R. Firth 在 1957 年写下了现代表示学习的奠基格言：

> **“You shall know a word by the company it keeps.（观其伴而知其义——一个词的语义，由经常陪伴在它周围的上下文词决定。）”**

哪怕 `"抓取"` 和 `"夹持"` 从未在同一句话里碰过面，只要它们左侧总跟着 `"机械臂"`、`"夹爪"`，右侧总跟着 `"水杯"`、`"零件"`，它们在低维连续向量空间里就会被周围共同的“邻居引力”拽到同一个位置！

2013 年，Tomas Mikolov 等人提出的 **Word2Vec（Skip-gram with Negative Sampling, SGNS）** 将这一思想化作了极简的二分类对比学习目标：给每个词分配一个中心词向量 $\boldsymbol{v}_c \in \mathbb{R}^d$ 和一个上下文向量 $\boldsymbol{u}_o \in \mathbb{R}^d$（$d \ll |V|$）。对于滑窗内真实共现的正样本对 $(c, o)$，最大化它们内积过 Sigmoid 后的概率 $\sigma(\boldsymbol{u}_o^\top \boldsymbol{v}_c)$；同时随机抽取 $K$ 个噪声负样本词 $w_k$，压低它们的内积（最大化 $\sigma(-\boldsymbol{u}_{w_k}^\top \boldsymbol{v}_c)$）：

$$\mathcal{L}_{\text{SGNS}}(c, o) = \ln \sigma(\boldsymbol{u}_o^\top \boldsymbol{v}_c) + \sum_{k=1}^{K} \ln \sigma(-\boldsymbol{u}_{w_k}^\top \boldsymbol{v}_c)$$

后来 Levy & Goldberg（2014）从数学上严格证明：优化上述 SGNS 目标，本质上等价于对全语料库的**点互信息矩阵（Shifted PMI）做低秩矩阵分解**！我们用纯 NumPy 在 8 句机器人短语上现场训练一个 3 维 SGNS 模型，亲眼见证“从未同句出现”的近义词如何自动聚拢：

```python
import math
import numpy as np

toy_corpus = [
    ["机械臂", "精准", "抓取", "水杯"],
    ["夹爪", "稳健", "夹持", "水杯"],
    ["机械臂", "稳健", "夹持", "水杯"],
    ["夹爪", "精准", "抓取", "水杯"],
    ["底盘", "自主", "导航", "充电桩"],
    ["四足狗", "快速", "巡检", "充电桩"],
    ["底盘", "快速", "巡检", "充电桩"],
    ["四足狗", "自主", "导航", "充电桩"],
]
words = sorted({w for s in toy_corpus for w in s})
w2i = {w: i for i, w in enumerate(words)}
V_w = len(words)

pairs = [
    (w2i[s[i]], w2i[s[j]])
    for s in toy_corpus
    for i in range(len(s))
    for j in range(len(s))
    if i != j
]

rng_w2v = np.random.default_rng(42)
dim = 3  # 将 12 维离散词表压缩至 3 维稠密子空间，迫使同上下文词对齐
U_center = rng_w2v.normal(0, 0.2, size=(V_w, dim))
V_ctx = rng_w2v.normal(0, 0.2, size=(V_w, dim))


def sigmoid(z: float) -> float:
    return 1.0 / (1.0 + math.exp(-max(-15.0, min(15.0, z))))


lr = 0.05
for _ in range(400):
    for c_idx, o_idx in pairs:
        v_c = U_center[c_idx].copy()
        u_o = V_ctx[o_idx].copy()
        err_pos = sigmoid(float(np.dot(u_o, v_c))) - 1.0
        grad_vc = err_pos * u_o
        V_ctx[o_idx] -= lr * err_pos * v_c
        for k_idx in rng_w2v.integers(0, V_w, size=4):
            if k_idx == o_idx:
                continue
            u_k = V_ctx[k_idx].copy()
            err_neg = sigmoid(float(np.dot(u_k, v_c)))
            grad_vc += err_neg * u_k
            V_ctx[k_idx] -= lr * err_neg * v_c
        U_center[c_idx] -= lr * grad_vc


def cos_word(w1: str, w2: str) -> float:
    a, b = U_center[w2i[w1]], U_center[w2i[w2]]
    return float(np.dot(a, b) / (np.linalg.norm(a) * np.linalg.norm(b)))


print("One-Hot 内积('抓取', '夹持') = +0.0000 (正交零相似)")
print(f"SGNS 余弦('抓取', '夹持')    = {cos_word('抓取', '夹持'):+.4f} (从未同句共现，却因共享上下文高度重合！)")
print(f"SGNS 余弦('导航', '巡检')    = {cos_word('导航', '巡检'):+.4f} (同属移动机器人动作簇)")
print(f"SGNS 余弦('抓取', '充电桩')  = {cos_word('抓取', '充电桩'):+.4f} (跨场景低相关)")
```

运行输出：

```text
One-Hot 内积('抓取', '夹持') = +0.0000 (正交零相似)
SGNS 余弦('抓取', '夹持')    = +0.9997 (从未同句共现，却因共享上下文高度重合！)
SGNS 余弦('导航', '巡检')    = +0.9848 (同属移动机器人动作簇)
SGNS 余弦('抓取', '充电桩')  = +0.2223 (跨场景低相关)
```

### 5.2 从静态查表到动态语境：四代 NLP 序列建模全景对照

Word2Vec 打通了离散符号到连续几何空间的桥梁，但它仍留下一道致命伤：**静态查表（Static Lookup）**。在 Word2Vec 或 GloVe 词表里，每个词无论出现在什么句子中，永远只能查到**唯一一根固定向量**——于是 `"关节电机抱闸锁死"` 里的物理机械锁死，和 `"多线程死锁导致进程锁死"` 里的操作系统锁死，被迫挤在两者的折中平均点上！如果把整句话的静态词向量简单求平均（Bag-of-Embeddings），更会彻底丢掉词序与否定关系。

为了同时捕获**词序结构**与**一词多义动态语境**，NLP 架构走过了清晰的四代演化阶梯：

| 演化世代 | 代表方法 | 核心上下文表示机制 | 训练并行度与核心优势 | 决定性历史局限 |
| :--- | :--- | :--- | :--- | :--- |
| **第一代 · 离散计数与稀疏检索** | N-gram、TF-IDF、**BM25** | 词表显式频次表与稀疏高维向量 | 白盒完全可解释、零 GPU 成本、**专有编码零漂移命中** | 维度灾难 $|V|^n$、无法跨词面泛化同义词 |
| **第二代 · 静态分布式词向量** | **Word2Vec (SGNS)**、GloVe、TextCNN | 低维稠密查表向量 + 局部卷积窗 | 训练极快、自动聚拢同义/类比语义簇 | **一词一固定向量**，无法随上下文消解多义词 |
| **第三代 · 循环隐状态与 Seq2Seq** | **RNN / LSTM / GRU** | 沿时间步递推隐状态 $\boldsymbol{h}_t = f(\boldsymbol{h}_{t-1}, \boldsymbol{x}_t)$ | 支持任意长流式状态传递，催生早期机器翻译 | 必须按时间步串行推进（无法 GPU 并行训练），固定瓶颈向量易遗忘远距离前缀 |
| **第四代 · 自注意力动态表征** | **Transformer / GPT / Llama** | 全局因果/双向自注意力实时交互 | 训练期整段序列全并行，任意距离一步直连，动态消歧 | 朴素注意力开销随长度呈二次方增长（见第 07、09 章优化） |

在第三代 Seq2Seq 与第四代自回归大模型之间，还传承了一项沿用至今的训练机制契约——**Teacher Forcing（教师强制）与曝光偏差（Exposure Bias）**：
- **训练期（Teacher Forcing）**：每一步输入给模型的历史前缀永远是语料库里的**真实标准答案（Ground Truth）**，因此整段序列可以一次性并行计算交叉熵损失；
- **推理期（Autoregressive Rollout）**：没有老师喂标准答案，模型只能把自己上一步采样出的词接回输入继续往下编——一旦某一步选偏，微小偏差便可能顺着时间步滚雪球放大（这与具身模仿学习中行为克隆的**复合误差 Compounding Error** 在数学上同出一源！）。

```text
NLP 表征演化四阶全景：
One-Hot 独热符号 ──► BM25 稀疏统计加权 ──► Word2Vec 静态稠密向量 ──► Transformer 上下文动态表征
(正交孤岛，零泛化)   (精准锁死专有编码)    (捕获同义簇，困于多义词)   (随语境实时演化，现代LLM基石)
```

---

## 6. 具身智能深度融合：混合工具检索与多峰动作熵诊断

学完香农信息熵与 BM25，你会惊喜地发现它们在前沿机器人系统中每天都在立大功！

### 6.1 具身运维与工具路由：BM25 + 稠密向量的倒数排序融合（RRF）

当一台搭载具身 Agent 的复合机器人在工厂巡检时报出：`"电机电流异常且报 ERR_CAN_0x42 怎么复位"`，它需要从本地几百个 ROS 2 服务接口与排障手册中检索最匹配的工具：
- 如果**只用稠密向量检索（Dense Embedding）**：向量模型对自然语言语义 `"电机电流异常"` 非常敏感，很容易把讲 `"夹爪电机电流超限过流保护"` 的 `D3` 排到第 1 名，却忽略了决定生死的精确十六进制错误码 `ERR_CAN_0x42`！
- 如果**只用 BM25 稀疏检索**：遇到口语化描述又容易漏召回同义表达。

工业界最稳健的解法是**双路混合检索 + 倒数排序融合（Reciprocal Rank Fusion, RRF）**。因为 BM25 分数（无界正实数）与余弦相似度（$[-1, 1]$）量纲截然不同，直接加权求和极难调参；而 RRF 只看每篇文档在各路榜单中的**名次 $\mathrm{rank}_m(d) \in \{1, 2, \dots\}$**（平滑常数 $\kappa$ 常取 `60`）：

$$\mathrm{RRF}(d) = \sum_{m \in \{\text{BM25}, \text{Dense}\}} \frac{1}{\kappa + \mathrm{rank}_m(d)}$$

只要某篇文档在两路榜单中都名列前茅，它的倒数和就会稳稳夺冠！

```text
具身排障 Agent 双路混合检索架构：
用户报警查询：“电机电流异常且报 ERR_CAN_0x42 怎么复位”
   ├──► [BM25 稀疏词面路] ──► 精准咬死罕见十六进制码 ERR_CAN_0x42  ──► 榜首: D1 (Rank 1) ┐
   │                                                                                     ├─► RRF 倒数排序融合 ─► 锁定 D1!
   └──► [Dense 稠密语义路] ──► 泛化召回“电流异常/过流”语义相近文档 ──► 次席: D1 (Rank 2) ┘
```

### 6.2 用香农熵诊断遥操作数据的“多峰分叉灾难”

在具身模仿学习与 VLA 动作分词（Action Tokenization）中，香农熵 $H(A \mid S)$ 更是数据质量审查与策略选型的照妖镜：
- 当移动机器人在笔直畅通的走廊行驶时，人类采集员 94% 的时间都推直行摇杆，离散动作分布高度集中，条件熵仅约 `0.415 bits`（**单峰低熵**）；
- 当正前方出现一根立柱时，一半采集员习惯**向左打满绕行（48%）**，另一半习惯**向右打满绕行（49%）**，动作分布分裂成对称双峰，条件熵飙升至 `1.192 bits`（**多峰高熵**）！如果你此时使用朴素均方误差（MSE）回归去预测单一连续均值：$(-1.0 \times 0.48) + (+1.0 \times 0.49) \approx 0.0$——机器人会算出“不左也不右，笔直往前撞上立柱”的荒谬指令！这正是为什么现代 VLA 要么像 OpenVLA 一样把连续动作离散化为 Token 用**交叉熵分类采样**保留多峰分布，要么像 $\pi_0$ / Diffusion Policy 一样引入**流匹配与扩散生成**！

下面用一段独立可运行的纯 Python + NumPy 脚本，同时验证具身混合 RRF 检索与多峰动作熵预警：

```python
import math
import numpy as np


def shannon_entropy_bits(probs: list[float]) -> float:
    return -sum(p * math.log2(p) for p in probs if p > 0.0)


def rrf_fusion(bm25_scores: list[float], dense_scores: list[float], k_rrf: int = 60) -> list[tuple[int, float]]:
    """倒数排序融合 (RRF)：跨量纲融合 BM25 精确字面匹配与稠密向量语义召回。"""
    bm25_order = sorted(range(len(bm25_scores)), key=lambda i: bm25_scores[i], reverse=True)
    dense_order = sorted(range(len(dense_scores)), key=lambda i: dense_scores[i], reverse=True)
    rank_bm25 = {doc_id: r + 1 for r, doc_id in enumerate(bm25_order)}
    rank_dense = {doc_id: r + 1 for r, doc_id in enumerate(dense_order)}
    fused = [
        (i, 1.0 / (k_rrf + rank_bm25[i]) + 1.0 / (k_rrf + rank_dense[i]))
        for i in range(len(bm25_scores))
    ]
    return sorted(fused, key=lambda x: x[1], reverse=True)


# 对应第 4 节 D0..D3 四篇机器人运维文档的 BM25 得分与稠密向量余弦得分
bm25_scores = [0.187, 2.646, 0.104, 0.107]
dense_sim = [0.25, 0.81, 0.19, 0.86]
fused_ranking = rrf_fusion(bm25_scores, dense_sim, k_rrf=60)
print(f"仅稠密检索 Top-1: D{int(np.argmax(dense_sim))} | 仅 BM25 Top-1: D{int(np.argmax(bm25_scores))} | 混合 RRF Top-1: D{fused_ranking[0][0]} (RRF={fused_ranking[0][1]:.5f})")
for doc_id, rrf_sc in fused_ranking:
    print(f"  Rank -> D{doc_id}: RRF={rrf_sc:.5f} (BM25={bm25_scores[doc_id]:.3f}, Dense={dense_sim[doc_id]:.2f})")

corridor_clear_probs = [0.02, 0.94, 0.03, 0.01]
obstacle_ahead_probs = [0.48, 0.01, 0.49, 0.02]
print(f"畅通路段动作熵: {shannon_entropy_bits(corridor_clear_probs):.3f} bits (单峰低熵)")
print(f"障碍分叉动作熵: {shannon_entropy_bits(obstacle_ahead_probs):.3f} bits (双峰高熵：严禁对左右动作直接求均值！)")
```

运行输出：

```text
仅稠密检索 Top-1: D3 | 仅 BM25 Top-1: D1 | 混合 RRF Top-1: D1 (RRF=0.03252)
  Rank -> D1: RRF=0.03252 (BM25=2.646, Dense=0.81)
  Rank -> D3: RRF=0.03227 (BM25=0.107, Dense=0.86)
  Rank -> D0: RRF=0.03200 (BM25=0.187, Dense=0.25)
  Rank -> D2: RRF=0.03125 (BM25=0.104, Dense=0.19)
畅通路段动作熵: 0.415 bits (单峰低熵)
障碍分叉动作熵: 1.192 bits (双峰高熵：严禁对左右动作直接求均值！)
```

---

## 7. 具身连接点：从本章通往机器人技术栈

本章串起的统计语言与信息论脉络，将直接支撑你在后续工程模块中的高阶实战：
- **从纯手写 BM25 与 RRF 到生产级具身知识库**：完整文档切块（Chunking）、重排序器（Cross-Encoder Reranker）与向量索引流水线详见 [12 · 文本检索与 RAG 文档工程](../llm-engineering/12-文本检索与RAG文档工程.md) 与 [07 · Embedding 与检索模型训练](../llm-engineering/07-Embedding与检索模型训练.md)。
- **从香农熵与多峰动作分布到具身模仿学习策略**：为什么传统行为克隆在双峰分叉处失效，以及 ACT 变分潜变量与 Diffusion Policy 如何建模多模态动作分布，详见 [09 · 模仿学习：ACT 与扩散策略](../embodied-core/14-Visuomotor-Imitation-ACT-and-Diffusion.md)。
- **从子词建模到经典序列标注与文本评测**：关于 HMM / CRF 序列标注、依存分析和 ROUGE / NLI 真值边界的扩展理论，可进一步查阅 [04 · 序列标注与实体消歧](../ai-foundations/语言与文本专题/04-序列标注与实体消歧.md) 与 [05 · 摘要推断与文本评价](../ai-foundations/语言与文本专题/05-摘要推断与文本评价.md)。

---

## 8. 常见误区

- **把 BPE 子词切分直接等同于语言学词素（Morpheme）**：BPE 只为压缩字节共现熵服务，不保证按词根词缀切分，不能因某个词被合成单个 Token 就断言模型掌握了构词语法。
- **跨不同 Tokenizer 直接比较两个大模型的困惑度（PPL）**：词表越大、切分粒度越粗，单 Token 预测空间天然越大、序列步数 $T$ 越短；不同分词器下的原始 PPL 数值不可直接横向比大小。
- **在拟合 TF-IDF / BM25 时把测试集文档混入全库 $\mathrm{df}(w)$ 统计**：这属于隐蔽的数据泄漏（Data Leakage），真实评测中词表与逆文档频率统计量必须严格只从训练集或已入库文档中计算。
- **迷信“有了大模型稠密向量就可以彻底淘汰 BM25”**：稠密嵌入擅长模糊语义泛化，但在精确匹配零件编号、错误码、函数名和罕见专有名词时极易漂移，工业级检索几乎总是采用 `BM25 + Dense` 混合召回。
- **把静态词向量余弦相似度高等同于逻辑同义**：`"前进"` 与 `"后退"`、`"升温"` 与 `"降温"` 因高度共享上下文语境，在 Word2Vec 中的余弦相似度往往也很高（同属反义共现簇），绝不能不加区分地当作同义词替换！

---

## 小结

- 自然语言横跨**形态、句法、语义与语用**四层契约：字面词袋相同不代表主宾句法角色一致，NER 专名识别也不能替代包含代词的共指消解与指向唯一主键的实体链接。
- **香农信息熵 $H(P)$** 度量分布内在不确定性，**困惑度 $\mathrm{PPL} = \exp(\mathcal{L}_{\text{CE}})$** 直观对应模型每步面临的“等概率分叉路口数”；经典 **N-gram** 利用马尔可夫截断计数建模，必须借助拉普拉斯或回退平滑防止未见词组引发零概率坍塌。
- **Okapi BM25** 通过概率逆文档频率（IDF）、渐近词频饱和（上限 $k_1+1$）与文档长度归一化（系数 $b$）完美克服了朴素 TF-IDF 的缺陷，配合 **RRF 倒数排序融合** 至今仍是混合 RAG 与机器人工具检索的基石。
- **Word2Vec（SGNS）** 依托“观其伴而知其义”的分布式假说将离散符号映射进连续稠密几何空间，而其“一词一固定向量”的多义词瓶颈最终催化了现代 Transformer 上下文动态注意力表征。

---

## 练习与参考答案

1. **某语言模型在一段测试序列上算出的平均自然对数交叉熵损失为 $\mathcal{L}_{\text{CE}} = \ln 6 \approx 1.7918$，它的困惑度（PPL）是多少？这在直觉上代表什么物理含义？**
   - **参考答案**：根据定义 $\mathrm{PPL} = \exp(\mathcal{L}_{\text{CE}}) = \exp(\ln 6) = 6.0$。它在直觉上表示：该模型在当前测试语料上每预测下一个 Token 时的平均不确定程度，等价于每次都在 6 个等概率的候选词中随机盲猜。
2. **为什么未加平滑的 Bigram 最大似然模型在遇到哪怕一个未见过的合法二元词组时，整句困惑度就会直接变成无穷大（`inf`）？加 $k$ 平滑如何修复它？**
   - **参考答案**：整句联合概率是各步条件概率的连乘积，一旦某一步共现计数 $c(x_{t-1}, x_t) = 0$，连乘积瞬间归零，取负对数后趋向 $+\infty$。加 $k$ 平滑在分子加伪计数 $k>0$、分母加 $k|V|$，确保词表内任意转移概率严格大于零且归一化总和仍为 `1`。
3. **相比朴素的 `TF × IDF`，Okapi BM25 引入超参数 $k_1$ 和 $b$ 分别解决了什么真实检索痛点？**
   - **参考答案**：$k_1$ 控制**词频非线性饱和**，使单词频权重渐近收敛于上界 $k_1 + 1$，防止恶意或啰嗦重复堆砌同一关键词使分数无限暴涨；$b$ 控制**文档长度归一化惩罚**，依据 $|D|/\mathrm{avgdl}$ 抑制长篇幅文档仅靠篇幅大而天然多命中词频的不公平优势。
4. **在机器人排障工具检索与遥操作动作建模中，为什么分别需要“BM25 + 稠密向量 RRF 融合”与“离散动作交叉熵/多模态生成”？**
   - **参考答案**：排障查询常同时包含模糊症状描述（稠密向量擅长）与精确硬件错误码如 `ERR_CAN_0x42`（BM25 擅长），RRF 按名次倒数求和可无损跨量纲融合两路优势；而人类绕障遥操作常呈现左右分叉的高熵双峰分布，直接做连续均值回归会产出直撞障碍物的中间坏动作，需借助离散分箱交叉熵采样或扩散/流匹配策略保留多峰结构。

---

## 参考与来源

- Shannon, C. E. (1948). *A Mathematical Theory of Communication*. Bell System Technical Journal, 27(3), 379–423.
- Jurafsky, D., & Martin, J. H. (2025). *Speech and Language Processing* (3rd ed. draft)：[Stanford SLP3 官方在线教材](https://web.stanford.edu/~jurafsky/slp3/)
- Robertson, S., & Zaragoza, H. (2009). *The Probabilistic Relevance Framework: BM25 and Beyond*. Foundations and Trends in Information Retrieval, 3(4), 333–389.
- Mikolov, T., et al. (2013). *Distributed Representations of Words and Phrases and their Compositionality* (NeurIPS 2013)：[arXiv:1310.4546](https://arxiv.org/abs/1310.4546)
- Levy, O., & Goldberg, Y. (2014). *Neural Word Embedding as Implicit Matrix Factorization* (NeurIPS 2014).
- Cormack, G. V., Clarke, C. L., & Buettcher, S. (2009). *Reciprocal Rank Fusion Outperforms Condorcet and Individual Rank Learning Methods* (SIGIR 2009).
