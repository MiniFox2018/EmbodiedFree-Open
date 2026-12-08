# 12 · 文本检索与 RAG 文档工程

> **学习目标**：从零掌握检索增强生成（RAG）的全链路工程原理——理解结构化文档切片（Chunking 边界、重叠滑动步长与半开偏移契约），亲手推导并实现混合检索核心算法（Okapi BM25 稀疏检索 + 稠密向量余弦检索 + RRF 倒数秩融合），贯通两阶段交叉编码器重排、排序评测指标与三层引用溯源防幻觉门禁，并将其完整映射至家庭与工业机器人的动态环境语义地图记忆库（Semantic Scene Memory RAG）。

> **前置建议**：建议先学习[文本、Tokenizer 与 Embedding](../llm-foundations/02-文本-Tokenizer与Embedding.md)、[Embedding 与检索模型训练](./07-Embedding与检索模型训练.md)以及[评测与实验管理](./06-评测与实验管理.md)，具备基础对数运算、向量内积与 Python 标准库/NumPy 编程能力。

---

## 1. 为什么大模型需要“开卷考试”？RAG 的工程本质与全链路解剖

### 1.1 闭卷参数记忆的三大先天硬伤

预训练大语言模型好比一位博览群书却被关进无网考场的学霸——它把数万亿词元的统计规律压缩进了神经网络权重（参数化记忆，Parametric Memory），但在面对真实企业与物理世界任务时，闭卷作答存在三道无法单靠扩大模型规模跨越的鸿沟：

1. **知识冻结与时效滞后（Staleness）**：预训练权重一旦定型，就对训练截止日之后发生的一切变化一无所知；哪怕只改了一条安全扭矩参数，重新微调几十亿参数也是高昂且缓慢的。
2. **私有域与动态物理状态盲区**：大模型不可能在预训练时见过你所在工厂今天上午的设备维修工单，更不可能知道家庭服务机器人在 10 分钟前看到主人把降压药盒从客厅茶几挪到了主卧床头柜。
3. **高置信度闭卷幻觉（Hallucination）**：当参数记忆模糊或缺位时，自回归概率模型倾向于顺着高频语言模板拼凑出“语法无比通顺、数字却纯属捏造”的致命答案。

**检索增强生成（Retrieval-Augmented Generation，RAG）**的本质，正是把“闭卷背诵”改造为**带严格出处核验的“开卷办案”**：将高频变动、需要精确溯源的知识剥离到外部非参数化索引库（Non-parametric Memory）中，先按问题精准调取权威证据片段，再约束模型严格依据当前证据组织回答并附带原文坐标锚点。

### 1.2 跨学科心智模型：刑事卷宗室的“五步证据链”

切忌把 RAG 简单理解成“把文档塞进向量数据库搜一下”。在生产工程中，一套可审计、可定位故障的 RAG 系统由环环相扣的五个阶段构成：

```text
原始多源文档/传感器日志
   │
   ▼ [阶段 1: 文档清洗与结构化切片 (Chunking)]
   │   保留文档版本 revision、章节标题栈与原文半开字符区间 [start, end)
   ▼ [阶段 2: 双路异构索引构建 (Sparse + Dense Indexing)]
   │   稀疏倒排表 (BM25 抓精确编号/专名)  +  稠密向量索引 (Embedding 抓同义改写)
   ▼ [阶段 3: 前置权限/时效过滤 (Pre-filtering) + 混合召回 + RRF 倒数秩融合]
   │   先剔除越权与过期旧档，再将双路候选按唯一身份去重投票合流 (Top-N, 如 N=50)
   ▼ [阶段 4: 交叉编码器精细重排 (Cross-Encoder Reranking)]
   │   Query 与候选块逐字联合注意力交互，识别否定词与条件边界，精选 Top-K (如 K=5)
   ▼ [阶段 5: 受控装配、生成与三层引用溯源门禁 (Grounded Generation & Verification)]
       校验引用 ID 合法性 → 原文逐字跨度存在性 → 关键数值/语义蕴含一致性（无证据则显式拒答！）
```

在架构选型时，请先对照下表厘清 **长上下文直接拼接**、**RAG 检索增强** 与 **SFT/LoRA 微调** 三者的职责边界：

| 方案维度 | 直接塞入长上下文（Long-Context Prompt） | 检索增强生成（RAG） | 参数微调（SFT / LoRA） |
| :--- | :--- | :--- | :--- |
| **适用知识规模** | 小体量静态手册（如总长 `< 20k` Token） | 万级至亿级文档、实时增删状态库 | 不适合存动态事实；适合内化格式与技能 |
| **单次推理延迟与成本** | 随文档总长呈线性至二次方暴涨 | 仅装配精选 Top-$K$ 块，首词延迟极低 | 零额外上下文开销 |
| **事实更新与撤销** | 替换提示词即刻生效 | 秒级增量更新索引或标记墓碑失效 | 极难精确擦除单条旧知识（易灾难遗忘） |
| **可审计与防幻觉** | 超长上下文中部易出现“迷失中间”漏读 | 天然绑定 chunk 偏移锚点，支持逐句核验 | 无法给出可回查的外部原文物理证据 |

---

## 2. 文档结构化切片（Chunking）：守住语义完整性与原文偏移契约

### 2.1 预测误差反例：鲁莽“一刀切”如何酿成安全事故？

许多入门教程用一行 `[text[i:i+100] for i in range(0, len(text), 100)]` 就算完成了文档切块。在真实工程手册里，这种无视语法与版面边界的硬切会立刻制造两类灾难：

- **切断否定前缀导致语义完全反转**：原文写着 `"警告：严禁在带电状态下插拔 48V 关节航插接口。"`，恰巧在第 `5` 个字处切了一刀——前半句 `"警告：严禁"` 留在块 A 末尾，后半句 `"在带电状态下插拔 48V 关节航插接口。"` 成了块 B 开头！当用户搜 `"48V 航插接口插拔"` 时，块 B 被单独高分召回，安全禁令瞬间变成操作许可！
- **剥离标题与表头单位造成孤立数字失真**：一张长参数表按行切碎后，第 15 行的切片只剩 `"腕部关节 | 35.0 | 50.0"`，表头里的单位 `"额定值 (N·m) | 峰值保护 (N·m)"` 留在第 1 块没被召回，生成模型只能瞎猜它是温度、角度还是力矩。

### 2.2 滑动窗口重叠数学契约与结构感知递归切分

要根治切片失真，必须同时立下两条工程规矩：

**第一条规矩：半开区间偏移保真与滑动步长约束**。设切片窗口上限为 $W$（`max_chars` 或固定分词器的 `max_tokens`），相邻两块的重叠长度为 $O$（`overlap`）。入口必须严格校验整数约束 $0 \le O < W$，每次窗口向前推进的步长为：

$$S = W - O > 0$$

第 $m$ 个切片记录其在指定版本原文 `doc_text` 中的**左闭右开区间** $[a_m, b_m)$，必须恒满足不变量 `doc_text[a_m:b_m] == chunk.text`。为什么必须严禁 `O >= W`？因为一旦 $O \ge W$，步长 $S = W - O \le 0$，切分游标将原地踏步甚至倒退，瞬间陷入内存耗尽的死循环！

**第二条规矩：结构感知与父子上下文继承（Structure-Aware & Parent-Child）**。扫描 Markdown、HTML 或技术规程时，应优先顺着自然结构边界切分：

1. 维护一棵动态 **H1–H6 标题路径栈**（如 `"机械臂安全维护手册 > 电池与电源规程"`），作为每个切片的元数据导航上下文；同时**必须跟踪三反引号代码块围栏的开闭状态**，绝不能把 Python 代码块里的 `# 注释` 误判成一级标题！
2. 超长段落采用**递归切分（Recursive Splitting）**：依次按双换行段落 `\n\n` $\to$ 单换行 `\n` $\to$ 句末标点 `。！？` $\to$ 分号与空格逐级寻找自然断点；按行拆分长表格时，将表头与计量单位作为派生说明前缀附带，同时保持正文引用偏移仍精确指向原行跨度；
3. **父子块策略（Small-to-Big / Parent-Child）**：用粒度较细的子块（如单句或 `150` Token）建立向量索引以提高检索命中精度，命中后通过 `parent_id` 取回完整的父段落（如 `600` Token，同一父段命中多次只装载一次）送给生成模型，兼顾检索准度与语境完整度。

### 2.3 代码实战：带围栏防误切与精确偏移校验的结构化分块器

下面用纯 Python 标准库实现一个工业级逻辑骨架的 Markdown 结构分块器，并逐块核验半开区间无损还原契约：

```python
import re
from dataclasses import dataclass


@dataclass(frozen=True)
class DocChunk:
    chunk_id: str
    section_path: str
    start: int
    end: int
    text: str


def markdown_structure_chunks(
    doc_text: str,
    doc_id: str,
    max_chars: int = 85,
    overlap: int = 15,
) -> list[DocChunk]:
    """解析 Markdown 标题栈（跳过代码围栏内 # 注释），产出保真半开区间 [start, end) 的切片。"""
    if not (isinstance(max_chars, int) and isinstance(overlap, int) and 0 <= overlap < max_chars):
        raise ValueError("必须满足整数约束 0 <= overlap < max_chars")

    headers: dict[int, str] = {}
    in_fence = False
    sections: list[tuple[str, int, int]] = []
    cursor, sec_start, current_path = 0, 0, "导言"

    for line in doc_text.splitlines(keepends=True):
        line_end = cursor + len(line)
        stripped = line.lstrip()
        if stripped.startswith("```"):
            in_fence = not in_fence
        elif not in_fence and stripped.startswith("#"):
            m = re.match(r"^(#{1,6})\s+(.+?)\s*$", stripped)
            if m:
                if cursor > sec_start:
                    sections.append((current_path, sec_start, cursor))
                level = len(m.group(1))
                headers = {k: v for k, v in headers.items() if k < level}
                headers[level] = m.group(2)
                current_path = " > ".join(headers[k] for k in sorted(headers))
                sec_start = cursor
        cursor = line_end
    if cursor > sec_start:
        sections.append((current_path, sec_start, cursor))

    chunks: list[DocChunk] = []
    step = max_chars - overlap
    for path, b_start, b_end in sections:
        pos = b_start
        while pos < b_end:
            end = min(pos + max_chars, b_end)
            cid = f"{doc_id}#{len(chunks):02d}"
            chunks.append(DocChunk(cid, path, pos, end, doc_text[pos:end]))
            if end == b_end:
                break
            pos += step
    return chunks


sample_md = (
    "# 机械臂安全维护手册\n"
    "## 电池与电源规程\n"
    "禁止在充电状态下插拔 48V 航插接口。拆卸前必须先按下红色急停开关并静置 30 秒放电。\n"
    "```python\n"
    "# 代码围栏内的井号注释绝不能被误判为新章节标题！\n"
    "check_voltage_limit(max_v=52.0)\n"
    "```\n"
    "## 力矩标定参数\n"
    "腕部六维力传感器额定安全量程为 50 N·m，过载阈值设为 35.0 N·m。\n"
)

md_chunks = markdown_structure_chunks(sample_md, "manual_v2", max_chars=85, overlap=15)
for c in md_chunks:
    assert sample_md[c.start:c.end] == c.text
    preview = c.text.replace("\n", "\\n")
    print(f"[{c.chunk_id}] [{c.start:3d}:{c.end:3d}) 路径={c.section_path} | 正文={preview[:36]}...")
```

终端输出如下：

```text
[manual_v2#00] [  0: 12) 路径=机械臂安全维护手册 | 正文=# 机械臂安全维护手册\n...
[manual_v2#01] [ 12: 97) 路径=机械臂安全维护手册 > 电池与电源规程 | 正文=## 电池与电源规程\n禁止在充电状态下插拔 48V 航插接口。拆卸前必...
[manual_v2#02] [ 82:141) 路径=机械臂安全维护手册 > 电池与电源规程 | 正文=码围栏内的井号注释绝不能被误判为新章节标题！\ncheck_voltag...
[manual_v2#03] [141:191) 路径=机械臂安全维护手册 > 力矩标定参数 | 正文=## 力矩标定参数\n腕部六维力传感器额定安全量程为 50 N·m，过载...
```

观察 `[manual_v2#01]` 与 `[manual_v2#02]`：它们在 `[82:97)` 处保留了 `15` 个字符的平滑重叠，且代码围栏内部的 `# 代码围栏内的井号注释...` 稳稳继承了 `"机械臂安全维护手册 > 电池与电源规程"` 的正确路径而未被误切！

---

## 3. 混合检索的数学心脏：BM25、稠密向量与 RRF 倒数秩融合

### 3.1 为什么单靠向量检索必定留下盲区？

把切片编码成稠密嵌入向量（Dense Embedding）求余弦相似度 $\cos(\mathbf{q}, \mathbf{d}) = \frac{\mathbf{q} \cdot \mathbf{d}}{\|\mathbf{q}\| \|\mathbf{d}\|}$，能够优雅解决**“词面不同但语义相通”**的口语同义问题（如提问 `"加固连接扣的装备"` 匹配原文 `"工业扭矩扳手"`）。

然而，稠密向量将整段文本压缩进固定维度的连续球面时，不可避免会产生**高频语义平滑效应**：面对工程师排查故障时输入的精确十六进制报错码 `err_can_0x42`、零件序列号 `M6-TW` 或特定固件版本号，通用嵌入模型往往将其当作生僻噪声忽略，转而召回一堆聊“底盘通信常规维护”却根本不含该报错码的泛化废话！

反过来，基于精确词项匹配的**稀疏检索（Sparse Retrieval）**则是天生的“编号猎手”。工业界统治级的稀疏排序公式 **Okapi BM25** 由三大直观物理机制组装而成。设语料库共有 $N$ 个文档块，查询词项 $t$ 出现在 $\operatorname{df}(t)$ 个块中，在当前块 $d$ 中出现频次为 $f(t, d)$，当前块词项总长为 $|d|$，全库平均块长为 $\text{avgdl}$，则查询 $q$ 与块 $d$ 的 BM25 得分为：

$$\operatorname{IDF}(t) = \ln\!\left(1 + \frac{N - \operatorname{df}(t) + 0.5}{\operatorname{df}(t) + 0.5}\right)$$

$$\operatorname{BM25}(q, d) = \sum_{t \in q} \operatorname{IDF}(t) \cdot \frac{f(t, d) \cdot (k_1 + 1)}{f(t, d) + k_1 \cdot \left(1 - b + b \cdot \frac{|d|}{\text{avgdl}}\right)}$$

不要被符号吓到，我们拆开看里面两个精妙的调节旋钮：

1. **稀有词放大器 $\operatorname{IDF}(t)$**：人人都有的词（如 `"系统"`，$\operatorname{df} \approx N$）信息量趋近于 `0`；唯独在 `1` 篇故障单里出现的 `err_can_0x42`（$\operatorname{df} = 1$）会获得极高的逆文档频率权重。
2. **词频边际递减饱和参数 $k_1$（典型取 $1.2$）**：在朴素词频统计中，一个词重复 `10` 次得分就翻 `10` 倍，极易被啰嗦的复读段落刷分；而在 BM25 中，当文档长度等于均长（$|d| = \text{avgdl}$）且 $k_1 = 1.2$ 时，出现 `1` 次的乘子为 $\frac{1 \times 2.2}{1 + 1.2} = 1.0$，出现 `2` 次为 $\frac{2 \times 2.2}{2 + 1.2} = 1.375$，哪怕重复无穷多次，乘子上限也被严格封顶在 $k_1 + 1 = 2.2$！
3. **长文档稀释惩罚参数 $b \in [0, 1]$（典型取 $0.75$）**：一篇 `2000` 字的杂烩长文碰巧提到一次关键词，其主题聚焦度显然不如一段 `50` 字专门讲该故障的短条文；$|d| / \text{avgdl} > 1$ 会增大分母，公平压低长文的水分。

### 3.2 倒数秩融合（RRF）：不调权重也能公平合流的排序选票法

既然 BM25 擅长精确符号、稠密向量擅长口语语义，把两路检索结果合并成**混合检索（Hybrid Search）**就是顺理成章的最优解。但马上遇到一个棘手难题：BM25 的得分是 `[0, +∞)` 上的无界实数（比如 `5.42`），而余弦相似度落在 `[-1, 1]` 之间（比如 `0.83`）——**两套分数的物理量纲与分布形状截然不同，直接把 `5.42 + 0.83` 相加，无异于拿“身高米数”直接加“体重公斤数”，BM25 会彻底淹没向量检索！**

2009 年 Cormack 等人提出的**倒数秩融合（Reciprocal Rank Fusion，RRF）**用极其简洁的“名次投票”绕开了跨引擎分数校准难题：完全丢弃不可比的原始分数，只看每个唯一候选块 $d$ 在第 $m$ 路检索器返回列表中的**名次** $\operatorname{rank}_m(d) \in \{1, 2, 3, \dots\}$（未出现在某路列表中则该路记 `0` 分），累加倒数秩得分：

$$\operatorname{RRF}(d) = \sum_{m=1}^{M} \frac{1}{c + \operatorname{rank}_m(d)}$$

其中平滑常数 $c$ 通常取 $60$（减小第 1 名与第 2 名之间的断崖差距，鼓励被多路检索器**共同排进前列**的共识证据脱颖而出）。

我们来手算一个直观微型例子（为方便心算，先设 $c = 0$，随后看 $c = 60$）：

- 设 BM25 返回排名列表 `[d1, d3]`，稠密向量返回 `[d4, d1, d2]`；
- 对 `d1`：在 BM25 排第 `1`、在向量排第 `2`，在 $c = 60$ 下得分为 $\frac{1}{60 + 1} + \frac{1}{60 + 2} = \frac{1}{61} + \frac{1}{62} \approx 0.03252$；
- 对 `d4`：在向量排第 `1`，但 BM25 未命中（贡献 `0`），得分为 $\frac{1}{60 + 1} \approx 0.01639$；
- 最终 RRF 排序 `d1`（`0.03252`）稳居榜首，成功战胜了仅靠单路泛化虚高的 `d4`！

> **工程防坑红线（单列表去重契约）**：在进入 RRF 计票前，**每一路检索列表内部必须先按唯一 `(doc_id, revision, chunk_id)` 身份去重**！如果同一路检索器因为切块重叠或索引脏副本返回了 `[d1, d1, d2]`，绝不允许 `d1` 在同一张选票上既领第 1 名又领第 2 名的分——只有**跨不同检索器**的共同命中才算合法共识投票。

### 3.3 代码实战：纯 Python + NumPy 混合检索与 RRF 实测

下面我们从零手写一套不依赖任何黑盒框架的 `HybridRetriever`，亲眼见证它如何同时攻克“精确十六进制故障码”与“零字面重合口语”两大检索难关：

```python
import math
import re
from collections import Counter
import numpy as np

STOPWORDS = {"的", "了", "在", "是", "与", "及", "怎么"}


def tokenize_zh_en(text: str) -> list[str]:
    """提取英文数字标识符与中文有效字元，过滤高频无实义虚词。"""
    raw = re.findall(r"[a-z0-9_-]+|[\u4e00-\u9fff]", text.lower())
    return [t for t in raw if t not in STOPWORDS]


class HybridRetriever:
    """从零实现 Okapi BM25 稀疏检索、稠密余弦检索与 RRF 倒数秩融合。"""

    def __init__(
        self,
        corpus: dict[str, str],
        dense_vecs: dict[str, list[float]],
        k1: float = 1.2,
        b: float = 0.75,
    ) -> None:
        self.corpus = corpus
        self.tf = {doc_id: Counter(tokenize_zh_en(txt)) for doc_id, txt in corpus.items()}
        self.doc_len = {doc_id: sum(cnt.values()) for doc_id, cnt in self.tf.items()}
        self.avgdl = sum(self.doc_len.values()) / len(corpus)
        self.df = Counter(term for cnt in self.tf.values() for term in cnt)
        self.n_docs = len(corpus)
        self.k1, self.b = k1, b
        self.dense = {
            doc_id: np.asarray(v, dtype=float) / np.linalg.norm(v)
            for doc_id, v in dense_vecs.items()
        }

    def bm25_search(self, query: str) -> list[tuple[str, float]]:
        q_terms = set(tokenize_zh_en(query))
        scores: list[tuple[str, float]] = []
        for doc_id, cnt in self.tf.items():
            s = 0.0
            for t in q_terms:
                f = cnt[t]
                if f == 0:
                    continue
                idf = math.log(1.0 + (self.n_docs - self.df[t] + 0.5) / (self.df[t] + 0.5))
                denom = f + self.k1 * (1.0 - self.b + self.b * self.doc_len[doc_id] / self.avgdl)
                s += idf * (f * (self.k1 + 1.0)) / denom
            scores.append((doc_id, s))
        return sorted(scores, key=lambda x: (-x[1], x[0]))

    def dense_search(self, q_vec: list[float]) -> list[tuple[str, float]]:
        q = np.asarray(q_vec, dtype=float)
        q = q / np.linalg.norm(q)
        scores = [(doc_id, float(np.dot(q, d_vec))) for doc_id, d_vec in self.dense.items()]
        return sorted(scores, key=lambda x: (-x[1], x[0]))

    @staticmethod
    def rrf_fuse(rank_lists: list[list[str]], c: int = 60) -> list[tuple[str, float]]:
        """倒数秩融合：单路列表内部先按唯一文档 ID 去重，再跨检索器叠加名次选票。"""
        fused: dict[str, float] = Counter()
        for r_list in rank_lists:
            seen: set[str] = set()
            unique_ordered = [x for x in r_list if not (x in seen or seen.add(x))]
            for rank, doc_id in enumerate(unique_ordered, start=1):
                fused[doc_id] += 1.0 / (c + rank)
        return sorted(fused.items(), key=lambda x: (-x[1], x[0]))


corpus_demo = {
    "d1": "故障码 err_can_0x42：右腕关节 CAN 总线通信帧超时，需检查终端电阻。",
    "d2": "请用工业扭矩扳手旋紧六角螺栓，严禁超力矩强拧。",
    "d3": "视觉相机标定板需保持平整无反光，棋盘格角点间距 25mm。",
    "d4": "底盘激光雷达清洁指南：使用无尘软布轻擦光学视窗。",
}
# 四维语义嵌入空间：[通信总线, 紧固工具, 视觉标定, 底盘维护]
vecs_demo = {
    "d1": [0.95, 0.05, 0.00, 0.05],
    "d2": [0.05, 0.96, 0.02, 0.05],
    "d3": [0.00, 0.05, 0.98, 0.02],
    "d4": [0.05, 0.08, 0.05, 0.95],
}

retriever = HybridRetriever(corpus_demo, vecs_demo)

# 场景 1：精确罕见故障码（向量编码对十六进制编号不敏感而误偏 d4，BM25 精准锁死 d1）
bm25_q1 = retriever.bm25_search("故障 err_can_0x42 处理")
dense_q1 = retriever.dense_search([0.52, 0.05, 0.02, 0.72])
rrf_q1 = retriever.rrf_fuse([[k for k, s in bm25_q1 if s > 0], [k for k, _ in dense_q1]], c=60)

# 场景 2：零字面重合的同义口语（BM25 词面零命中，稠密向量稳稳召回 d2）
bm25_q2 = retriever.bm25_search("加固连接扣的装备")
dense_q2 = retriever.dense_search([0.04, 0.95, 0.03, 0.05])
rrf_q2 = retriever.rrf_fuse([[k for k, s in bm25_q2 if s > 0], [k for k, _ in dense_q2]], c=60)

print("查询1 [精确故障码] BM25首位:", bm25_q1[0][0], "| Dense首位:", dense_q1[0][0], "| RRF前2:", [(k, round(v, 5)) for k, v in rrf_q1[:2]])
print("查询2 [零重合口语] BM25命中:", [k for k, s in bm25_q2 if s > 0], "| Dense首位:", dense_q2[0][0], "| RRF前2:", [(k, round(v, 5)) for k, v in rrf_q2[:2]])
```

运行结果精确输出如下：

```text
查询1 [精确故障码] BM25首位: d1 | Dense首位: d4 | RRF前2: [('d1', 0.03252), ('d4', 0.01639)]
查询2 [零重合口语] BM25命中: [] | Dense首位: d2 | RRF前2: [('d2', 0.01639), ('d4', 0.01613)]
```

看清这两行互补奇迹：查询 1 中稠密向量迷失在十六进制故障码里误把 `d4` 排第一，BM25 凭高 IDF 死死咬住 `d1`，经 RRF 合流后 `d1` 以 `0.03252` 夺回冠军；查询 2 中口语 `"加固连接扣的装备"` 与原文零字面重叠导致 BM25 返回空列表 `[]`，稠密向量挺身而出将 `d2` 送上 RRF 榜首！

---

## 4. 两阶段重排、排序评测指标与三层引用防幻觉门禁

### 4.1 双编码器粗召回 vs 交叉编码器重排（Reranking）

为什么 RRF 召回前 `N = 50` 个候选块后，不直接截取前 `5` 个喂给大模型，而是还要加一道**交叉编码器重排（Cross-Encoder Reranking）**？

- **双编码器（Bi-Encoder）像“相亲前各自填一张独立简历打分卡”**：查询 $\mathbf{q} = E(q)$ 和文档 $\mathbf{d} = E(d)$ 是分开独立编码的，文档向量可以离线算好存入近似最近邻（ANN）索引，百万文档毫秒级召回；但代价是编码时查询词与文档词之间**没有任何细粒度交叉注意力交互**，极易漏看微小的条件限制（如把“标准版 30 天”与“企业版 60 天”混为一谈）。
- **交叉编码器（Cross-Encoder）像“面对面深度面试”**：将查询与候选块直接拼成一条序列 `[CLS] Query [SEP] Chunk [SEP]` 送入 Transformer，让每一个查询词直接关注文档里的否定词、数字与主宾关系，输出精细相关性得分。由于每次查询都要对 $N$ 个候选做前向推理，计算开销高，因此专门部署在第二阶段——对粗召回的 `50` 个候选做精排精选出 Top-`5`。

请牢记漏斗铁律：**重排器只能调整已进入候选池 `N` 的文档名次，绝不可能凭空找回粗召回阶段就已经漏掉的证据！** 同时，租户权限与文档有效时间窗必须在**粗召回之前强制过滤（Pre-filtering）**，严禁先搜全库机密再在末尾截断丢弃。

### 4.2 检索评测核心指标：别被虚高的 `Hit@K` 骗了！

评测检索质量时，设某道题必需的完整金标相关集合为 $G$（$|G| \ge 1$），系统返回去重后的前 $K$ 个结果为 $R_K$，必须严格区分以下四项指标：

1. **命中率 `Hit@K`**：只要 $R_K \cap G \neq \emptyset$（至少擦边命中 `1` 条），即得 `1.0`，否则为 `0.0`。
2. **召回率 `Recall@K`**：命中的必需证据占全部必需证据的比例：

$$\operatorname{Recall}@K = \frac{|R_K \cap G|}{|G|}$$

注意：**只有当每道题只需唯一 `1` 条证据（$|G| = 1$）时，`Hit@K` 才等于 `Recall@K`！** 若一道多跳安全检查题必须同时集齐“扭矩阈值（块 A）”与“温度阈值（块 B）”两条证据（$|G| = 2$），系统只召回了块 A，此时 `Hit@3 = 1.0` 看似满分，实则 `Recall@3 = 0.5`，模型依然因缺少一半前提而无法安全作答！
3. **平均倒数排名 `MRR`（Mean Reciprocal Rank）**：若首条相关证据排在第 $r_1$ 位，该题得分为 $1 / r_1$（未命中记 `0`），对全集求均值；它衡量“正确证据排得有多靠前”。
4. **归一化折损累计增益 `nDCG@K`**：当不同证据具有分级相关度 $g_i \in \{0, 1, 2, 3\}$ 时，按位置对数折损求和 $\operatorname{DCG}@K = \sum_{i=1}^K \frac{2^{g_i} - 1}{\log_2(i + 1)}$，再除以理想最优排序的 $\operatorname{IDCG}@K$ 归一到 $[0, 1]$。

### 4.3 引用溯源防幻觉的三层门禁与代码核验

把精选出的证据块送给大模型生成答案后，“末尾带了 `[cite: c_torque]` 角标”绝不代表没有幻觉！生产系统必须对每条核心主张执行**三层递进核验门禁**：

1. **第一层（身份与权限核验）**：`cite_id` 是否真实存在于本次经鉴权放行的候选集合中？（拦截瞎编 ID 或跨租户越权引用。）
2. **第二层（原文跨度保真核验）**：模型声称摘录的逐字引文 `quote` 是否分毫不差地作为子串存在于该块的指定版本原文中？
3. **第三层（关键事实与语义蕴含核验，Faithfulness）**：原文引文写着 `"35.0 N·m"`，模型生成的结论是不是偷偷改成了 `"60.0 N·m"` 或把 `"禁止"` 写成了 `"允许"`？若候选证据不足以支撑问题，系统必须输出显式拒答态（`abstained` / 依据不足），严禁闭卷脑补！

下面用一段紧凑的纯 Python 代码同时验证多证据检索指标差异与三层引用防幻觉拦截：

```python
def eval_retrieval_and_citation(
    ranked_ids: list[str],
    gold_ids: set[str],
    authorized_chunks: dict[str, str],
    cite_id: str,
    verbatim_quote: str,
    claimed_number: str,
    k: int = 3,
) -> dict[str, float | str]:
    """同步核算 Hit@K / Recall@K / MRR，并执行三层递进引用防幻觉核验。"""
    top_k = ranked_ids[:k]
    hits = set(top_k) & gold_ids
    hit_at_k = 1.0 if hits else 0.0
    recall_at_k = len(hits) / len(gold_ids)
    mrr = next((1.0 / i for i, cid in enumerate(top_k, 1) if cid in gold_ids), 0.0)

    if cite_id not in authorized_chunks:
        cite_status = "fail_layer1_unauthorized_or_missing_id"
    elif verbatim_quote not in authorized_chunks[cite_id]:
        cite_status = "fail_layer2_fabricated_quote"
    elif claimed_number not in verbatim_quote:
        cite_status = "fail_layer3_numeric_hallucination"
    else:
        cite_status = "verified_grounded"

    return {
        "Hit@3": hit_at_k,
        "Recall@3": round(recall_at_k, 3),
        "MRR": round(mrr, 3),
        "citation_check": cite_status,
    }


auth_ctx = {"c_torque": "腕部过载保护阈值设为 35.0 N·m。", "c_temp": "电机最高允许外壳温度为 75 °C。"}
# 多证据题需同时凑齐 {c_torque, c_temp}，展示仅命中一条时 Hit@3=1.0 但 Recall@3=0.5
print("合法引用但缺半边证据:", eval_retrieval_and_citation(
    ["c_other", "c_torque", "c_noise"], {"c_torque", "c_temp"},
    auth_ctx, "c_torque", "过载保护阈值设为 35.0 N·m", "35.0"
))
# 假引用反例：引用 ID 和原文摘录都存在，但模型回答把 35.0 偷换成了 60.0
print("挂真引用却偷换数字  :", eval_retrieval_and_citation(
    ["c_torque", "c_temp", "c_other"], {"c_torque", "c_temp"},
    auth_ctx, "c_torque", "过载保护阈值设为 35.0 N·m", "60.0"
))
```

运行输出如下：

```text
合法引用但缺半边证据: {'Hit@3': 1.0, 'Recall@3': 0.5, 'MRR': 0.5, 'citation_check': 'verified_grounded'}
挂真引用却偷换数字  : {'Hit@3': 1.0, 'Recall@3': 1.0, 'MRR': 1.0, 'citation_check': 'fail_layer3_numeric_hallucination'}
```

第二行输出生动展示了生产中最高频的“披着真实引用外衣的数字幻觉”：模型老老实实附上了合法的 `c_torque` 和原句引文，却在最终参数字段里填了 `60.0`，被第三层数值一致性硬门当场捕获！

---

## 5. 具身智能深度融合：动态环境语义地图记忆库（Semantic Scene Memory RAG）

### 5.1 从静态文档库跃迁到机器人的“时空海马体”

当你对家庭服务机器人说*“帮我把老人的降压药拿过来”*，或对工业巡检机器人说*“去把 M6-TW 定扭扳手取来”*时，目标物品往往并不在机器人当前的相机视野内。如果把整栋房子几小时的巡检视频帧全塞进多模态大模型（VLM），不仅上下文瞬间爆窗，几秒钟的预填充延迟也会让机器人呆立原地。

前沿具身智能架构（如 NVIDIA ReMEmbR、ConceptGraphs 与开放词汇三维场景图）将本章的 RAG 文档工程原封不动映射为机器人的外挂海马体——**动态环境语义地图记忆库（Semantic Scene Memory RAG）**：

```text
RGB-D 相机 + 里程计 SLAM ──▶ 开放词汇检测/VLM 描述 ──▶ 写入时空记忆节点 SceneMemoryNode:
  {mem_id, entity_key, timestamp_s, zone, xyz_m=(x,y,z), obs_text, sem_vec}
                                     │
         ┌───────────────────────────┴───────────────────────────┐
         ▼ 1. 实体时空状态折叠（淘汰被移动物体的旧坐标，防“时空撕裂幻觉”）
         ▼ 2. BM25 (抓工具精确型号 M6-TW) + 稠密向量 (抓功能语义) + RRF 融合
         ▼ 3. 无匹配观测低于置信门槛时 ──▶ 显式拒答 (abstained) 转入主动探索巡检！
         ▼ 4. 命中有效记忆 ──▶ 提取精确三维世界坐标 (x, y, z) 交给导航栈规划路径！
```

这里有一个具身场景独有的生死细节——**时空版本去旧（Temporal State Superseding）**：早上 `t = 120 s` 机器人路过客厅看到药盒在茶几上（生成记忆 `mem_01`）；下午 `t = 1850 s` 路过主卧看到同一个药盒已被移入床头柜（生成记忆 `mem_04`）。如果在检索前不对同一物理实体 `pillbox_a` 的历史旧状态归档淘汰，两段词面高度相似的记忆会同时挤进上下文，导致机器人白跑一趟空空如也的客厅茶几！

### 5.2 综合实战：家庭与车间机器人的混合时空场景记忆 RAG

下面我们用纯 Python + `numpy` 构建一套完整可独立运行的 `EmbodiedSceneMemoryRAG` 引擎，一次性闭环验证**移动物体旧记忆淘汰**、**口语找药**、**精确型号找工业扳手**与**未知物品防幻觉拒答**：

```python
import math
import re
from collections import Counter
from dataclasses import dataclass
import numpy as np

STOPWORDS = {"的", "了", "在", "是", "与", "及"}


def tokenize_zh_en(text: str) -> list[str]:
    return [t for t in re.findall(r"[a-z0-9_-]+|[\u4e00-\u9fff]", text.lower()) if t not in STOPWORDS]


@dataclass(frozen=True)
class SceneMemoryNode:
    mem_id: str
    entity_key: str
    timestamp_s: float
    zone: str
    xyz_m: tuple[float, float, float]
    obs_text: str
    sem_vec: tuple[float, float, float, float]  # [医疗护理, 维修工具, 餐饮器皿, 随身钥匙]


class EmbodiedSceneMemoryRAG:
    """家庭/车间机器人动态时空语义记忆库：实体状态去旧 + 混合检索 + 坐标溯源与拒答。"""

    def __init__(self, nodes: list[SceneMemoryNode], k1: float = 1.2, b: float = 0.75) -> None:
        latest_by_entity: dict[str, SceneMemoryNode] = {}
        self.superseded_ids: list[str] = []
        for node in sorted(nodes, key=lambda n: n.timestamp_s):
            if node.entity_key in latest_by_entity:
                self.superseded_ids.append(latest_by_entity[node.entity_key].mem_id)
            latest_by_entity[node.entity_key] = node

        self.active = {n.mem_id: n for n in latest_by_entity.values()}
        self.tf = {mid: Counter(tokenize_zh_en(f"{n.zone} {n.obs_text}")) for mid, n in self.active.items()}
        self.doc_len = {mid: sum(c.values()) for mid, c in self.tf.items()}
        self.avgdl = sum(self.doc_len.values()) / len(self.active)
        self.df = Counter(t for c in self.tf.values() for t in c)
        self.dense = {mid: np.asarray(n.sem_vec) / np.linalg.norm(n.sem_vec) for mid, n in self.active.items()}
        self.k1, self.b, self.n_docs = k1, b, len(self.active)

    def _bm25_hits(self, query: str) -> list[str]:
        q_terms = set(tokenize_zh_en(query))
        scored = []
        for mid, cnt in self.tf.items():
            s = 0.0
            for t in q_terms:
                f = cnt[t]
                if f > 0:
                    idf = math.log(1.0 + (self.n_docs - self.df[t] + 0.5) / (self.df[t] + 0.5))
                    denom = f + self.k1 * (1.0 - self.b + self.b * self.doc_len[mid] / self.avgdl)
                    s += idf * (f * (self.k1 + 1.0)) / denom
            if s > 0.0:
                scored.append((mid, s))
        return [mid for mid, _ in sorted(scored, key=lambda x: (-x[1], x[0]))]

    def _dense_hits(self, q_vec: list[float], min_sim: float) -> list[str]:
        q = np.asarray(q_vec, dtype=float) / np.linalg.norm(q_vec)
        scored = [(mid, float(np.dot(q, dv))) for mid, dv in self.dense.items()]
        return [mid for mid, sim in sorted(scored, key=lambda x: (-x[1], x[0])) if sim >= min_sim]

    def locate_for_navigation(self, query: str, q_vec: list[float], min_sim: float = 0.60) -> dict:
        bm25_list = self._bm25_hits(query)
        dense_list = self._dense_hits(q_vec, min_sim)
        if not bm25_list and not dense_list:
            return {"status": "abstained", "reason": "记忆库无匹配观测，拒绝盲目导航，转入主动巡检探索"}

        rrf_scores: dict[str, float] = Counter()
        for r_list in (bm25_list, dense_list):
            for rank, mid in enumerate(dict.fromkeys(r_list), start=1):
                rrf_scores[mid] += 1.0 / (60 + rank)
        best_id, best_score = sorted(rrf_scores.items(), key=lambda x: (-x[1], x[0]))[0]
        target = self.active[best_id]
        return {
            "status": "grounded",
            "cite_id": target.mem_id,
            "zone": target.zone,
            "nav_xyz_m": target.xyz_m,
            "observed_at_s": target.timestamp_s,
            "quote": target.obs_text,
            "rrf_score": round(best_score, 5),
        }


scene_log = [
    SceneMemoryNode("mem_01", "pillbox_a", 120.0, "客厅茶几", (1.20, 0.40, 0.45),
                    "白色降压药盒放在客厅玻璃茶几边缘", (0.96, 0.02, 0.05, 0.00)),
    SceneMemoryNode("mem_02", "wrench_m6", 340.0, "二号装配台", (4.50, -1.80, 0.85),
                    "工业定扭扳手 M6-TW 挂在二号装配台蓝色工具挂板", (0.02, 0.98, 0.01, 0.00)),
    SceneMemoryNode("mem_03", "mug_red", 600.0, "厨房岛台", (-0.80, 2.10, 0.90),
                    "红色陶瓷马克杯置于厨房岛台咖啡机右侧", (0.05, 0.02, 0.97, 0.00)),
    SceneMemoryNode("mem_04", "pillbox_a", 1850.0, "主卧床头柜", (3.10, 2.60, 0.55),
                    "白色降压药盒已移入主卧床头柜上层储物格", (0.96, 0.02, 0.05, 0.00)),
]

memory_rag = EmbodiedSceneMemoryRAG(scene_log)
print("已归档淘汰的旧位置记忆:", memory_rag.superseded_ids)
print("任务A [找移动后的药盒]:", memory_rag.locate_for_navigation("去拿降压药", [0.95, 0.03, 0.02, 0.00]))
print("任务B [精确型号找工具]:", memory_rag.locate_for_navigation("取 M6-TW 工具", [0.05, 0.88, 0.02, 0.00]))
print("任务C [未见物品防幻觉]:", memory_rag.locate_for_navigation("寻找玄关汽车钥匙", [0.01, 0.02, 0.01, 0.99]))
```

运行输出如下：

```text
已归档淘汰的旧位置记忆: ['mem_01']
任务A [找移动后的药盒]: {'status': 'grounded', 'cite_id': 'mem_04', 'zone': '主卧床头柜', 'nav_xyz_m': (3.1, 2.6, 0.55), 'observed_at_s': 1850.0, 'quote': '白色降压药盒已移入主卧床头柜上层储物格', 'rrf_score': 0.03279}
任务B [精确型号找工具]: {'status': 'grounded', 'cite_id': 'mem_02', 'zone': '二号装配台', 'nav_xyz_m': (4.5, -1.8, 0.85), 'observed_at_s': 340.0, 'quote': '工业定扭扳手 M6-TW 挂在二号装配台蓝色工具挂板', 'rrf_score': 0.03279}
任务C [未见物品防幻觉]: {'status': 'abstained', 'reason': '记忆库无匹配观测，拒绝盲目导航，转入主动巡检探索'}
```

看这四行输出如何形成无懈可击的具身决策闭环：过期的茶几旧记忆 `mem_01` 在入库折叠阶段即被剔除，任务 A 直接锁定最新坐标 `(3.1, 2.6, 0.55)`；任务 B 依靠 BM25 + 向量双路榜首共振（$\frac{1}{61} + \frac{1}{61} \approx 0.03279$）精准定位 `M6-TW` 扳手；面对从未见过的“汽车钥匙”，任务 C 绝不胡乱挑一个最近邻坐标瞎跑，而是干净利落地返回 `abstained` 触发主动巡检策略！

---

## 6. 具身连接点：从本章通往机器人技术栈

本章锻造的切片契约、混合检索融合与防幻觉溯源能力，将在以下进阶方向持续深化：

- **双编码器对比学习与交叉编码重排训练**：想要针对特定工业图纸或机器人指令微调专属 Embedding 与 Reranker 模型，请回看并实操[Embedding 与检索模型训练](./07-Embedding与检索模型训练.md)。
- **多跳主动检索智能体与长期记忆架构**：当任务C返回 `abstained` 时，机器人如何自主改写查询、规划房间搜索路线并更新分层记忆？详见智能体设计模式中的[知识检索 (RAG)](../agentic-patterns/01-核心章节/14-知识检索-RAG.md)与[记忆管理](../agentic-patterns/01-核心章节/08-记忆管理.md)。
- **结构化引用协议与机器可读输出**：将 `cite_id`、`nav_xyz_m` 与 `status` 稳定约束为下游 ROS 2 导航节点可直接反序列化的强类型报文，直接衔接下一章[结构化输出与对话状态](./13-结构化输出与对话状态.md)。
- **长视野 VLA 策略的时空记忆注入**：将检索出的三维目标路点与操作规程注入视觉-语言-动作策略上下文，详见[VLA 基础模型：π₀ 与 OpenVLA](../embodied-core/15-VLA-Foundation-Models-OpenVLA-Pi0-RTC.md)。

---

## 7. 常见误区

- **忽视结构边界生硬按字符数切片**：切断否定前缀、跨行表格表头或代码块围栏，导致召回碎片语义反转或丢失物理量纲单位。
- **迷信“纯向量检索万能论”，丢弃精确词面索引**：导致设备序列号、十六进制故障码与专有缩写在连续嵌入空间中被模糊淹没，工程基线应标配 **BM25 + Dense 混合检索**。
- **将不同检索器的未校准原始分数直接相加**：BM25 无界得分会压倒 `[-1, 1]` 的余弦相似度；未做独立概率校准前应优先采用 **RRF 倒数秩融合**，且单路列表内务必先按唯一身份去重。
- **指望重排器（Reranker）拯救漏召回**：交叉编码重排只能对粗召回候选池内的条目重新排座次，若金标证据未进粗召回池，重排调得再好也是徒劳。
- **先搜全库再在排序末尾做权限/过期过滤（Post-filtering）**：既可能把合法但排名稍靠后的有效记忆挤出 Top-$K$，又埋下越权侧信道风险；访问控制与版本去旧必须在粗召回前（Pre-filtering）完成。
- **把“附带合法引用 ID”等同于“无幻觉”**：模型常在挂着正确文档锚点的同时篡改关键数字或颠倒因果，必须叠加关键数值/否定词断言与无证据显式拒答门禁。

---

## 小结

- **RAG 全链路解耦为五层可审计契约**：结构化切片保留版本与半开原文偏移 $[a, b)$（严守 $0 \le \text{overlap} < \text{size}$），确保任何派生索引都能无损回查原始证据。
- **混合检索实现词面与语义互补**：**Okapi BM25** 依靠 IDF、$k_1$ 词频饱和与 $b$ 长度归一化精准捕获罕见编号；**稠密向量**跨越口语同义鸿沟；**RRF 倒数秩融合**按 $\sum 1/(c + \operatorname{rank})$ 稳健合流异构列表。
- **漏斗精排与分层评估各司其职**：双编码器毫秒级粗召回、交叉编码器细粒度交互精排；多证据任务须看齐 `Recall@K` 而非仅看 `Hit@K`，并通过存在性、原文跨度与语义蕴含**三层门禁**拦截假引用幻觉。
- **具身语义场景记忆库（Semantic Scene Memory RAG）**通过实体时间戳去旧、混合检索与坐标溯源，赋予移动机器人在动态家庭与车间环境中“记得准、找得到、不知则探”的长期空间记忆。

---

## 练习与参考答案

1. **为什么分块函数入口必须强制校验整数条件 `0 <= overlap < max_size`？若处理一份含大量参数表格与 Python 代码块的机器人维护文档，切片器应遵守哪两条核心结构不变量？**
   - **参考答案**：若 `overlap >= max_size`，滑动步长 `step = max_size - overlap <= 0`，切分循环游标无法前移将直接陷入死循环；若 `overlap < 0`，则会跳步漏掉原文字符破坏完整性。处理技术文档时须遵守：① 跟踪代码围栏闭合状态，防止将代码内 `#` 注释误切为 Markdown 标题；② 拆分超长表格行时将表头列名与物理单位作为上下文前缀附带，同时保持切片偏移精确映射回原文件对应版本区间。
2. **设有两路检索结果：BM25 返回列表为 `["c1", "c1", "c2"]`（含重复块），稠密向量返回列表为 `["c2", "c3", "c1"]`。取平滑常数 $c = 0$，请按规范先去重再手算各块的 RRF 得分与最终排序。**
   - **参考答案**：单路列表内部必须先按唯一身份保序去重，故 BM25 有效排名列表为 `["c1", "c2"]`（名次 1, 2），稠密列表为 `["c2", "c3", "c1"]`（名次 1, 2, 3）。当 $c = 0$ 时：`c1` 得分为 $1/1 + 1/3 = 4/3 \approx 1.333$；`c2` 得分为 $1/2 + 1/1 = 3/2 = 1.500$；`c3` 仅在第二路排第 2，得分为 $0 + 1/2 = 0.500$。最终排序为 `c2 > c1 > c3`（若未对第一路去重，`c1` 会错误多得 $1/2$ 票反超 `c2`）。
3. **某工业排障问题需要同时参考“电气接线图说明 `d_wire`”与“急停复位规程 `d_estop`”两份文档才能完整作答。检索器返回的 Top-3 列表为 `["d_noise1", "d_wire", "d_noise2"]`，求该次检索的 `Hit@3`、`Recall@3` 与 `MRR`，并判断能否直接放行生成？**
   - **参考答案**：金标集合 $G = \{\text{d\_wire}, \text{d\_estop}\}$（$|G| = 2$），Top-3 命中了排在第 2 位的 `d_wire`。因此 `Hit@3 = 1.0`、`Recall@3 = 1 / 2 = 0.5`、`MRR = 1 / 2 = 0.5`。不能直接放行生成完整操作结论——虽然 `Hit@3` 为满分 `1.0`，但关键的急停复位规程缺失（`Recall@3` 仅一半），强行生成极易遗漏安全前提。
4. **在家庭服务机器人的语义场景记忆库（Semantic Scene Memory RAG）中，为什么不能把全天拍摄的所有物体观测记录不加区分地平铺进向量库直接检索？**
   - **参考答案**：物理世界中的日常物品（如药盒、水杯、工具）会被人类频繁移动。若不按物理实体身份（`entity_key`）与观测时间戳做状态折叠或时效淘汰，早晨旧位置的过期记录与下午新位置的有效记录词面高度相似，会同时被高分召回并产生空间冲突，导致机器人导航扑空；同时对于从未观测过的物品，必须依靠相似度与词面双重门控返回 `abstained` 转入主动探索，而非强取 Top-1 最近邻盲目导航。

---

## 参考与来源

- [Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks (Lewis et al., NeurIPS 2020)](https://arxiv.org/abs/2005.11401)
- [The Probabilistic Relevance Framework: BM25 and Beyond (Robertson & Zaragoza, Foundations and Trends in IR, 2009)](https://www.staff.city.ac.uk/~sb317/papers/foundations_bm25_review.pdf)
- [Reciprocal Rank Fusion Outperforms Condorcet and Individual Rank Learning Methods (Cormack et al., SIGIR 2009)](https://plg.uwaterloo.ca/~gvcormac/cormacksigir09-rrf.pdf)
- [ReMEmbR: Building and Reasoning Over Long-Horizon Spatio-Temporal Memory for Robots (Anwar et al., NVIDIA, 2024)](https://arxiv.org/abs/2409.13682)
- [ConceptGraphs: Open-Vocabulary 3D Scene Graphs for Perception and Planning (Gu et al., ICRA 2024)](https://arxiv.org/abs/2309.16650)
