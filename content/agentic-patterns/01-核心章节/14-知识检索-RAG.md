# 14 · 知识检索（RAG）：从有界循证状态机到具身巡检合规检修

> **学习目标**：从零掌握检索增强生成（RAG）与有界自主检索（Bounded Agentic RAG）的完整工程闭环，精通结构化文档分块、查询改写对齐、稀疏 BM25 与稠密语义向量的倒数秩融合（RRF）混合检索、前置时间有效性与权限隔离过滤、停滞指纹检测及“无证据拒答（Abstention）”铁律，并将其深度落地于工业巡检机器人融合“官方设备维修手册库”与“历史故障工单库”生成零幻觉合规检修规程。

> **前置建议**：建议先学习 [05 · 工具使用](./05-工具使用.md)、[08 · 记忆管理](./08-记忆管理.md)、[12 · 文本检索与 RAG 文档工程](../../llm-engineering/12-文本检索与RAG文档工程.md) 以及 [07 · Embedding 与检索模型训练](../../llm-engineering/07-Embedding与检索模型训练.md)。

---

## 1. 为什么参数化记忆与超长上下文取代不了 RAG？

### 1.1 纯模型记忆与“全量塞进百万上下文”的双重溃败

大语言模型在预训练阶段将海量公开文本压缩进了数十亿个浮点权重中（参数化记忆）。然而，当我们将 `Agent = LLM + Context + Tools + Harness` 部署到真实企业或工业机器人现场时，单纯依赖模型权重回答专业问题会立刻撞上四堵高墙：

1. **知识截止与私有隔离墙**：模型权重不可能包含你们工厂上周刚修订的《4号液压站碳纤维密封紧固规程》，也不允许把涉密台账全部烤进公有基座参数。
2. **精确符号与数值失真（Lossy Compression）**：神经网络擅长捕捉模糊语义关联，却极易把相似型号 `HP-300A` 的螺栓力矩 $45\,\text{N}\cdot\text{m}$ 张冠李戴到 `HP-300B`（实为 $28\,\text{N}\cdot\text{m}$）头上——在软件问答里这叫“小瑕疵”，在带压管道拆装里这叫“爆管事故”。
3. **版本废止无法瞬时擦除**：旧版制度作废后，重训模型既昂贵又无法彻底抹净旧权重残影；而外部索引只需翻转一个元数据位即可毫秒级下线旧规程。
4. **不可审计与无源之水**：即使模型蒙对了答案，如果拿不出精确到文档编号与修订版本的权威引用锚点（Provenance），人类审核员（参见 [13 · 人机协同](./13-人机协同.md)）根本不敢签字放行。

此时常有初学者发问：*“现在大模型已经支持 $1\text{M}$ 词元超长上下文，我每次把整座文档库全塞进提示词不就行了吗？”* 工程算账会迅速击碎这个幻想：每轮请求重复预填充百万词元不仅带来数秒级首词元延迟（TTFT）与高昂算力成本，更会触发显著的**“迷失在中间（Lost in the Middle）”注意力稀释效应**——大量已废止的旧版草稿和无关型号参数混在一起，反而诱导模型输出自相矛盾的拼凑答案。

因此，**RAG（Retrieval-Augmented Generation，知识检索增强）** 的本质绝不是“买一个向量数据库”，而是**在 `Harness` 控制下按需检索受权限与时间版本约束的高信噪比外部证据，并在严格证据契约下驱动受控生成**。

### 1.2 跨学科心智模型：源监控理论、编码特异性与外科循证质证

认知心理学与现代法学证据规则，为我们理解 RAG 架构提供了极其透彻的心智脚手架：

- **认知科学视角：源监控框架（Source Monitoring Framework）与虚构症**：认知心理学家 Marcia Johnson 提出的源监控理论指出，人类大脑在提取记忆时必须时刻分辨“这段信息是我亲眼在权威手册第 12 页读到的（外部感知源）”，还是“我自己顺着常识脑补推理出来的（内部想象源）”。前额叶源监控受损的病人会出现**虚构症（Confabulation）**——并非故意撒谎，而是真诚地把脑海里的合理猜想当成了亲身经历。未加证据锚点约束的 LLM 幻觉，正是计算层面的源监控失灵！
- **Tulving 编码特异性原理（Encoding Specificity Principle）**：人类记忆能否成功提取，高度取决于**提取线索（Retrieval Cue）与当初编码入库时的语境特征是否对齐**。车间工人喊一句口语“4号泵发烫跳闸”，之所以直接查不到书面语写着“HP-300B 绕组过温联锁保护”的规程，正是因为检索线索与文档编码不在同一表征频段——这直接解释了为什么我们需要**查询改写（Query Rewriting）与混合检索**。
- **工程与法学隐喻：法庭证据链质证与主刀医生术中核查**：法官断案遵循三条刚性程序法：① **非法或已废止法条前置排除**（不进入合议庭视野）；② **孤证与无卷宗号证言不予采信**（每项事实主张必须绑定卷宗页码）；③ **疑罪从无 / 证据不足驳回**（查不到可靠证据时必须明确宣告“现有资料不足以判定”，绝不当庭编造法条）。这套法庭质证纪律，正是生产级 RAG 的灵魂。

### 1.3 有界 Agentic RAG 全链路状态流转框图

从静态单轮检索升级到智能体自主控场的 **有界 Agentic RAG**，其确定性执行流转如下：

```text
+-----------------------+
| 用户/传感器原始查询 Q0 |
+-----------------------+
            |
            v
+--------------------------------------------------------+
| 宿主控制器锁定不可变契约：caller_acl_scope + max_steps  |
+--------------------------------------------------------+
            |
            v
+--------------------------------------------------------+
| 前置过滤 (ACL 权限匹配 + 未废止版本 + 生效时间窗核验)  |
+--------------------------------------------------------+
            |
            v
+--------------------------------------------------------+
| 双路混合召回：稀疏词汇 BM25 + 稠密语义向量 -> RRF 融合  |
+--------------------------------------------------------+
            |
            v
+--------------------------------------------------------+
|           证据充分性与冲突核验门禁 (Sufficiency Gate)    |
+--------------------------------------------------------+
     |                        |                        |
     | 证据完备且无未决冲突     | 证据不足 且 步数未超限  | 连续召回指纹相同(STALLED)
     |                        | 且 指纹未重复           | 或 步数耗尽 / 零有效证据
     v                        v                        v
+------------------+   +--------------------+   +-------------------------+
| 带引用锚点受控生成|   | 查询改写/子问题拆解 |   | 触发无证据拒答契约       |
| + 逐条主张溯源核查|   | (更新 Q_k 重返检索)|   | ABSTAIN_NO_EVIDENCE     |
+------------------+   +--------------------+   +-------------------------+
```

---

## 2. 混合检索、查询改写与前置时间有效性过滤

### 2.1 分块结构保留与查询对齐四板斧

文档入库阶段（Ingestion）决定了检索的天花板。如果用粗暴的“每 500 个字符一刀切”，极易把表格表头与数值行劈成两半，或者把“严禁带压操作”的前提警告留在上一块、把“拆下法兰螺栓”的动作切到下一块！工程上应优先采用**结构感知分块（按章节标题树与完整表格单元切分）**，或采用**父子分块（Parent-Child Chunking：用细粒度子句做高精检索匹配，命中后向模型注入包含完整前置条件的父章节上下文）**，并在每一块上固化文档 ID、版本号、生效时间与权限标签（详见 [01 · 上下文工程](../05-专题扩展/01-上下文工程.md)）。

在在线检索端，面对口语化、含指代词或跨概念的用户提问，可按召回瓶颈针对性选用四类**查询对齐与改写策略**：

- **指代消解与规范化改写（Contextual Rewrite）**：结合多轮对话状态，把“那台机器刚才报的错怎么修？”改写为包含明确实体与故障码的独立检索式。
- **多子查询拆解（Sub-Query Decomposition）**：面对“对比 A 泵与 B 泵在低温下的密封力矩差异”，拆解为两条独立子查询并行检索，防止单向量语义平均化。
- **退后一步抽象（Step-Back Prompting）**：先提炼高层物理或业务通则查询以召回基础原理条款。
- **假设性文档嵌入（HyDE）**：让模型先生成一段类似说明书文风的假想回答辅助稠密向量对齐。**安全红线：HyDE 生成的假想文本仅允许充当检索探针，严禁混入最终证据集充当事实引用！**

### 2.2 为什么必须“先过滤版本权限，再跑混合 RRF 融合”？

单一检索范式存在天然盲区：**稠密向量（Dense Embedding）**擅长理解同义词（如“发烫”匹配“过温报警”），但对一字之差的专有编码（如故障码 `ALM-E402` vs `ALM-E403`、螺纹规格 `M8x1.25`）极度迟钝；**稀疏词汇检索（BM25）**恰好相反，能精准锁定罕见型号与错误码，却不懂同义转述。

工业界黄金标准是同时运行稀疏 BM25 与稠密向量两路检索，再通过无需调参标定分数量纲的**倒数秩融合（Reciprocal Rank Fusion, RRF）**合并排序。设文档块 $d$ 在第 $m$ 路检索器（$m \in \{\text{sparse}, \text{dense}\}$）中的名次为 $\text{rank}_m(d) \in \{1, 2, \dots\}$，平滑常数通常取 $k_0 = 60$，则融合得分为：

$$\text{Score}_{\text{RRF}}(d) = \sum_{m \in \{\text{sparse}, \text{dense}\}} \frac{1}{k_0 + \text{rank}_m(d)}$$

更关键的是**过滤时机**：假设知识库里有 10 份历史上修订过的旧版报销或维修文档（全部因措辞高度贴近问题而霸占了相似度前 5 名），现行有效的新版只有 1 份排在第 6 名。如果你采用“先取 `Top-5` 再过滤废止状态（Post-Filtering）”，过滤完结果将变成**空集**！因此，**访问控制权限（`acl_scope`）与时间有效性（`not deprecated` 且处于生效窗口内）必须在进入 `Top-K` 截断之前执行前置硬过滤（Pre-Filtering）**。

### 2.3 纯 Python 实战：前置时空权限过滤 + BM25/向量混合 RRF 引擎

下面用纯标准库代码手写一套零外部依赖的混合检索引擎，验证前置剔除废止旧规程（`45 N·m`）与越权研发机密后，精准融合召回现行碳纤维密封规程（`28 N·m`）与历史工单：

```python
import math
import re
from dataclasses import dataclass


@dataclass(frozen=True)
class KnowledgeChunk:
    chunk_id: str
    title: str
    text: str
    effective_year: int
    deprecated: bool
    acl_scope: str
    dense_vec: tuple[float, ...]


def tokenize(text: str) -> list[str]:
    """同时提取英文数字型号编码与中文双字词组的轻量分词器。"""
    ascii_tokens = re.findall(r"[a-z0-9]+(?:-[a-z0-9]+)*", text.lower())
    cjk_chars = re.findall(r"[\u4e00-\u9fff]", text)
    cjk_bigrams = [cjk_chars[i] + cjk_chars[i + 1] for i in range(len(cjk_chars) - 1)]
    return ascii_tokens + cjk_bigrams


def cosine_sim(a: tuple[float, ...], b: tuple[float, ...]) -> float:
    norm = math.sqrt(sum(x * x for x in a)) * math.sqrt(sum(y * y for y in b))
    return sum(x * y for x, y in zip(a, b)) / norm if norm > 0 else 0.0


def hybrid_retrieve_rrf(
    query: str,
    query_vec: tuple[float, ...],
    corpus: list[KnowledgeChunk],
    caller_scope: str,
    as_of_year: int = 2026,
    top_k: int = 2,
    rrf_k0: int = 60,
) -> list[tuple[KnowledgeChunk, float]]:
    # 1. 前置 ACL 权限与时间版本硬过滤（杜绝废止旧文档挤占 Top-K 名额）
    valid_docs = [
        c for c in corpus
        if c.acl_scope == caller_scope and not c.deprecated and c.effective_year <= as_of_year
    ]
    if not valid_docs:
        return []

    # 2. 稀疏词汇 BM25 打分（锁定精确设备型号与故障码）
    q_terms = tokenize(query)
    doc_tokens = [tokenize(c.text) for c in valid_docs]
    avg_dl = sum(len(toks) for toks in doc_tokens) / len(valid_docs)
    n_docs = len(valid_docs)

    bm25_scores: list[float] = []
    for toks in doc_tokens:
        score = 0.0
        dl = len(toks)
        for term in set(q_terms):
            df = sum(1 for d in doc_tokens if term in d)
            if df == 0:
                continue
            idf = math.log(1.0 + (n_docs - df + 0.5) / (df + 0.5))
            tf = toks.count(term)
            score += idf * (tf * 2.2) / (tf + 1.2 * (1.0 - 0.75 + 0.75 * dl / max(avg_dl, 1.0)))
        bm25_scores.append(score)

    # 3. 稠密语义余弦打分 + 倒数秩融合 (RRF)
    dense_scores = [cosine_sim(query_vec, c.dense_vec) for c in valid_docs]
    sparse_order = sorted(range(n_docs), key=lambda i: bm25_scores[i], reverse=True)
    dense_order = sorted(range(n_docs), key=lambda i: dense_scores[i], reverse=True)

    sparse_rank = {doc_idx: rank + 1 for rank, doc_idx in enumerate(sparse_order)}
    dense_rank = {doc_idx: rank + 1 for rank, doc_idx in enumerate(dense_order)}

    fused = [
        (chunk, 1.0 / (rrf_k0 + sparse_rank[idx]) + 1.0 / (rrf_k0 + dense_rank[idx]))
        for idx, chunk in enumerate(valid_docs)
    ]
    fused.sort(key=lambda item: item[1], reverse=True)
    return fused[:top_k]


kb = [
    KnowledgeChunk(
        "SOP-2022-R1", "液压站密封规程(旧版已废止)",
        "HP-300B 故障码 ALM-E402 更换金属垫片，法兰紧固力矩 45 N·m。",
        2022, deprecated=True, acl_scope="plant_ops", dense_vec=(0.94, 0.88, 0.05),
    ),
    KnowledgeChunk(
        "SOP-2026-R3", "液压站密封规程(现行碳纤版)",
        "HP-300B 过温报警 ALM-E402 须先泄压至 0.2 MPa 以下，碳纤密封法兰紧固力矩 28 N·m。",
        2026, deprecated=False, acl_scope="plant_ops", dense_vec=(0.90, 0.88, 0.12),
    ),
    KnowledgeChunk(
        "WO-2026-114", "4号站历史检修工单",
        "HP-300B 触发 ALM-E402 实测回油滤芯 FLT-09 压差堵塞，清洗后油温恢复正常。",
        2026, deprecated=False, acl_scope="plant_ops", dense_vec=(0.84, 0.79, 0.20),
    ),
    KnowledgeChunk(
        "SOP-GEN-01", "厂区照明巡检通用守则",
        "走廊应急灯每月测试一次放电时长。",
        2025, deprecated=False, acl_scope="plant_ops", dense_vec=(0.05, 0.10, 0.95),
    ),
    KnowledgeChunk(
        "SECRET-RND-9", "未公开原型泵内部参数",
        "HP-300B 实验室内测极限耐温 130 摄氏度。",
        2026, deprecated=False, acl_scope="rnd_secret", dense_vec=(0.92, 0.86, 0.10),
    ),
]

hits = hybrid_retrieve_rrf(
    query="HP-300B 报 ALM-E402 法兰力矩标准",
    query_vec=(0.89, 0.87, 0.10),
    corpus=kb,
    caller_scope="plant_ops",
)
for rank, (doc, score) in enumerate(hits, start=1):
    print(f"Top-{rank} | id={doc.chunk_id} | RRF={score:.5f} | 内容: {doc.text}")
```

运行输出如下：

```text
Top-1 | id=SOP-2026-R3 | RRF=0.03279 | 内容: HP-300B 过温报警 ALM-E402 须先泄压至 0.2 MPa 以下，碳纤密封法兰紧固力矩 28 N·m。
Top-2 | id=WO-2026-114 | RRF=0.03226 | 内容: HP-300B 触发 ALM-E402 实测回油滤芯 FLT-09 压差堵塞，清洗后油温恢复正常。
```

---

## 3. 有界 Agentic RAG：停滞指纹检测与无证据拒答契约

### 3.1 防止自主检索失控的三把硬锁

当我们将检索封装成工具交给智能体自主决定“要不要改写重查（Agentic RAG）”时，灵活度大幅提升，但如果不套上确定性 `Harness` 约束，系统极易陷入“查不到就换个近义词死循环重查 20 次”或被检索文档里的恶意提示词越权篡改作用域。因此，有界 Agentic RAG 控制器必须内置三把硬锁：

1. **宿主强制锁定 `acl_scope`（防间接提示注入）**：当前调用者能访问哪个权限域（如 `"plant_ops"`），必须由宿主控制器从可信登录态硬编码注入检索函数，**绝不允许大模型在 `tool_call` 参数里自行指定或根据检索到的文本动态提权**（更多防御细节参见 [18 · 安全模式](./18-安全模式.md)）。
2. **证据集合指纹停滞检测（Stall Detection）**：对每一轮召回的有效文档 ID 集合计算确定性哈希指纹。如果智能体执行 `rewrite` 改写查询后，新一轮召回的有效证据指纹与历史轮次完全相同（例如连续两轮都只召回空集 `[]` 或同一段残缺文本），说明沿着当前知识库继续空转已毫无意义，控制器立即判定 `STALLED` 提前终止循环，节省宝贵的推理预算。
3. **无证据拒答契约（Strict Abstention Contract）**：知识库不可能包罗万象。当步数耗尽或触发 `STALLED` 仍未取得支撑关键参数的有效文档时，系统**唯一合法的输出是显式拒答（`ABSTAIN_NO_EVIDENCE`）**，如实报告“现有受控知识库未收录该型号参数”，严禁回退使用模型内部模糊的预训练先验凑数！

### 3.2 纯 Python 实战：带查询改写、停滞早停与拒答门禁的控制器

下面用纯标准库代码演示有界 Agentic RAG 如何通过一次口语改写命中规范文档，并在面对库外未知原型机提问时通过指纹停滞检测果断拒答：

```python
import hashlib
import json


def evidence_fingerprint(chunk_ids: list[str]) -> str:
    payload = json.dumps(sorted(chunk_ids), ensure_ascii=False)
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:12]


def controlled_search(query: str, locked_scope: str) -> list[dict]:
    """受控检索接口：权限域由宿主强绑定，仅当查询对齐标准术语时召回有效证据。"""
    assert locked_scope == "plant_ops", "安全拦截：禁止外部修改 ACL 作用域"
    if "HP-300B" in query and "ALM-E402" in query:
        return [
            {
                "id": "SOP-2026-R3",
                "fact": "泄压至 <0.2 MPa 后按 28 N·m 紧固碳纤密封",
            }
        ]
    return []


def rewrite_colloquial_query(original_q: str, step: int) -> str:
    """确定性查询改写器：将车间口语映射为规范设备型号与故障编码。"""
    if "4号液压泵发烫" in original_q and step == 1:
        return "HP-300B 液压主泵 过温告警 ALM-E402 检修规程"
    return original_q + " 官方技术参数"


def run_bounded_agentic_rag(
    question: str, caller_scope: str = "plant_ops", max_steps: int = 3
) -> dict:
    curr_query = question
    seen_fps: set[str] = set()

    for step in range(1, max_steps + 1):
        hits = controlled_search(curr_query, locked_scope=caller_scope)
        hit_ids = [h["id"] for h in hits]
        fp = evidence_fingerprint(hit_ids)

        if hits:
            return {
                "status": "GROUNDED_ANSWER",
                "steps_used": step,
                "final_query": curr_query,
                "citations": hit_ids,
                "answer": f"依据 [{hits[0]['id']}]：{hits[0]['fact']}。",
            }

        if fp in seen_fps:
            return {
                "status": "ABSTAIN_NO_EVIDENCE",
                "steps_used": step,
                "reason": "改写后证据指纹未变(STALLED)，知识库无相关有效依据，严格拒答。",
            }
        seen_fps.add(fp)
        curr_query = rewrite_colloquial_query(question, step)

    return {"status": "ABSTAIN_BUDGET_EXHAUSTED", "steps_used": max_steps, "reason": "达到最大检索步数"}


case_ok = run_bounded_agentic_rag("车间4号液压泵发烫报警怎么处置？")
print("用例1(口语改写命中):", case_ok)

case_abstain = run_bounded_agentic_rag("原型机 QC-999 液氮回路充注压力是多少？")
print("用例2(库外无据拒答):", case_abstain)
```

运行输出如下：

```text
用例1(口语改写命中): {'status': 'GROUNDED_ANSWER', 'steps_used': 2, 'final_query': 'HP-300B 液压主泵 过温告警 ALM-E402 检修规程', 'citations': ['SOP-2026-R3'], 'answer': '依据 [SOP-2026-R3]：泄压至 <0.2 MPa 后按 28 N·m 紧固碳纤密封。'}
用例2(库外无据拒答): {'status': 'ABSTAIN_NO_EVIDENCE', 'steps_used': 2, 'reason': '改写后证据指纹未变(STALLED)，知识库无相关有效依据，严格拒答。'}
```

---

## 4. 具身智能深度融合：工业巡检机器人双源 RAG 合规检修规划

### 4.1 为什么巡检机器人必须融合“规范手册库”与“历史工单库”？

现在让我们走进真实的智能制造与变电站/液压泵房巡检现场。一台搭载红外热像仪、工业相机与协作机械臂的四足/轮式巡检机器人正在执行例行点检任务：它在 4 号液压泵站主泵 `HP-300B` 前停下，红外热像仪测得泵壳表面温度高达 $84.5\,^\circ\text{C}$，同时通过网关读取到设备 PLC 报出故障码 `ALM-E402`，管路实时残余油压为 $1.35\,\text{MPa}$。

此时机器人需要生成一份结构化的现场合规处置与检修步骤单（供随工机械臂执行辅助预操作，或呈报驻场工程师一键审批）。如果只查单一数据源，会出现两种典型的工程残缺：

- **只查《设备官方维修手册库（Normative SOP）》**：手册写清了红线安全前置条件（必须挂牌上锁 LOTO、降温至 $<45\,^\circ\text{C}$、泄压至 $\le 0.2\,\text{MPa}$）与标准装配力矩（`2026-Rev3` 碳纤密封 $28.0\,\text{N}\cdot\text{m}$），但手册往往罗列了七八种理论可能原因，没告诉你在本车间水质与工况下，究竟哪个零件最容易堵！
- **只查《车间历史故障工单库（Episodic Work Orders）》**：过去半年两张真实工单（`WO-2026-081`、`WO-2026-114`）一针见血地指出——本厂该型号 `ALM-E402` 过温有 $85\%$ 是因为回油滤芯 `FLT-09` 积聚金属粉末堵塞，根本无需大动干戈盲拆主电机！然而老师傅手写的工单完结记录往往惜字如金（只写了一句“换滤芯和密封圈搞定”），**省略了断电泄压步骤与精确力矩数值**。

### 4.2 证据权力层级：手册管安全红线，工单给排障先验，无规程锁死执行器

具身巡检 RAG 的核心架构智慧，在于为两类知识源确立严格的**证据权力偏序关系（Evidence Authority Hierarchy）**：

1. **一票否决源（官方现行 SOP 手册）**：所有物理安全前置条件（断电、降温、泄压阈值）与机械力矩上限，**必须 $100\%$ 取自 `is_current == True` 的官方有效手册**。任何已废止旧版（如 `2022-Rev1` 的 $45.0\,\text{N}\cdot\text{m}$）一律前置剔除；若遇到尚未录入官方手册的新试制样机（如 `HP-999X-PROTO`），即使历史聊天记录里有人提过一嘴，机器人也必须立即触发 **`ABSTAIN_LOCK_ACTUATORS`（无规程拒答并硬件锁定机械臂执行权限）**，仅上报红外异常图像请求人类工程师接管。
2. **启发式排障先验源（历史故障工单库）**：在严格满足 SOP 安全前置步骤的前提下，提取同型号同故障码的历史高频病灶用于优化**排查先后顺序**（优先拆检 `FLT-09` 回油滤芯），且历史工单中的非标经验**绝无权限放宽或覆盖 SOP 的压力与力矩红线**。
3. **传感器实时读数融合校验**：生成的检修步骤必须将机器人当前实测物理量（壳温 $84.5\,^\circ\text{C}$、油压 $1.35\,\text{MPa} > 0.2\,\text{MPa}$）直接嵌入前置安全核查项中，形成可落地的具身任务规划输入（衔接 [06 · 规划](./06-规划.md)）。

### 4.3 可复现验证脚本：工业巡检机器人双源 RAG 合规检修规划器

下面的纯 Python 标准库脚本完整跑通了“双源协同生成带精确引用的四步合规检修单（自动剔除旧版力矩）”与“面对未建档样机自动拒答并锁死机械臂权限”的闭环：

```python
from dataclasses import dataclass


@dataclass(frozen=True)
class ManualSOPRecord:
    doc_id: str
    asset_model: str
    fault_code: str
    revision: str
    is_current: bool
    safety_loto: str
    max_pressure_mpa: float
    torque_spec_nm: float


@dataclass(frozen=True)
class WorkOrderTicket:
    ticket_id: str
    asset_model: str
    fault_code: str
    root_cause_part: str
    verified_fix: str


SOP_DB = [
    ManualSOPRecord(
        "SOP-HP300-2022R1", "HP-300B", "ALM-E402", "2022-Rev1", False,
        "停机断电", 0.5, 45.0,
    ),
    ManualSOPRecord(
        "SOP-HP300-2026R3", "HP-300B", "ALM-E402", "2026-Rev3", True,
        "执行挂牌上锁(LOTO)并静置降温至 <45°C", 0.2, 28.0,
    ),
]

WORK_ORDER_DB = [
    WorkOrderTicket(
        "WO-2026-081", "HP-300B", "ALM-E402",
        "回油滤芯 FLT-09 金属粉末堵塞", "优先拆检清洗/更换 FLT-09，无需盲拆主电机",
    ),
    WorkOrderTicket(
        "WO-2026-114", "HP-300B", "ALM-E402",
        "回油滤芯 FLT-09 压差超标", "更换 FLT-09 并换装新版碳纤法兰密封圈",
    ),
]


def plan_robot_inspection_maintenance(
    asset_model: str, fault_code: str, measured_temp_c: float, residual_pressure_mpa: float
) -> dict:
    """工业巡检机器人双源 RAG 规划器：SOP 锁定安全红线，工单优化排查顺序，无规程硬锁执行器。"""
    valid_sops = [
        s for s in SOP_DB
        if s.asset_model == asset_model and s.fault_code == fault_code and s.is_current
    ]
    if not valid_sops:
        return {
            "status": "ABSTAIN_LOCK_ACTUATORS",
            "asset": asset_model,
            "fault": fault_code,
            "action_lock": True,
            "message": "未检索到现行有效官方维修规程(SOP)，已锁定机械臂操作权限并上报人工工程师。",
        }

    sop = valid_sops[0]
    related_tickets = [
        w for w in WORK_ORDER_DB
        if w.asset_model == asset_model and w.fault_code == fault_code
    ]
    citations = [sop.doc_id] + [w.ticket_id for w in related_tickets]

    steps = [
        f"步骤1[强制安全前置|{sop.doc_id}]：{sop.safety_loto}（当前实测壳温 {measured_temp_c:.1f}°C）。",
        (
            f"步骤2[强制泄压核验|{sop.doc_id}]：开启泄压阀直至管路残余压力 <= {sop.max_pressure_mpa:.1f} MPa "
            f"（当前实测 {residual_pressure_mpa:.2f} MPa，严禁带压拆法兰！）。"
        ),
    ]
    if related_tickets:
        steps.append(
            f"步骤3[历史工单靶向排查|{related_tickets[0].ticket_id},{related_tickets[1].ticket_id}]："
            f"历史同故障高频根因为「{related_tickets[0].root_cause_part}」，{related_tickets[0].verified_fix}。"
        )
    steps.append(
        f"步骤4[受控力矩复装|{sop.doc_id}]：采用新版规范力矩 {sop.torque_spec_nm:.1f} N·m 对角紧固（已剔除废止旧版 45.0 N·m）。"
    )
    return {
        "status": "COMPLIANT_PLAN_READY",
        "revision": sop.revision,
        "citations": citations,
        "steps": steps,
    }


plan_ok = plan_robot_inspection_maintenance("HP-300B", "ALM-E402", measured_temp_c=84.5, residual_pressure_mpa=1.35)
print(f"=== 巡检单1 [{plan_ok['status']}] 引用锚点={plan_ok['citations']} ===")
for step_line in plan_ok["steps"]:
    print(" ", step_line)

plan_unknown = plan_robot_inspection_maintenance("HP-999X-PROTO", "ALM-E909", measured_temp_c=79.0, residual_pressure_mpa=0.80)
print(f"=== 巡检单2 [{plan_unknown['status']}] 执行器锁定={plan_unknown['action_lock']} ===")
print(" ", plan_unknown["message"])
```

运行输出如下：

```text
=== 巡检单1 [COMPLIANT_PLAN_READY] 引用锚点=['SOP-HP300-2026R3', 'WO-2026-081', 'WO-2026-114'] ===
  步骤1[强制安全前置|SOP-HP300-2026R3]：执行挂牌上锁(LOTO)并静置降温至 <45°C（当前实测壳温 84.5°C）。
  步骤2[强制泄压核验|SOP-HP300-2026R3]：开启泄压阀直至管路残余压力 <= 0.2 MPa （当前实测 1.35 MPa，严禁带压拆法兰！）。
  步骤3[历史工单靶向排查|WO-2026-081,WO-2026-114]：历史同故障高频根因为「回油滤芯 FLT-09 金属粉末堵塞」，优先拆检清洗/更换 FLT-09，无需盲拆主电机。
  步骤4[受控力矩复装|SOP-HP300-2026R3]：采用新版规范力矩 28.0 N·m 对角紧固（已剔除废止旧版 45.0 N·m）。
=== 巡检单2 [ABSTAIN_LOCK_ACTUATORS] 执行器锁定=True ===
  未检索到现行有效官方维修规程(SOP)，已锁定机械臂操作权限并上报人工工程师。
```

---

## 5. RAG 全链路分层排障法与三类必测回归集

线上 RAG 回答出错时，切忌拍脑袋“直接把 `top_k` 从 5 调大到 30”或“盲目换更贵的生成模型”——塞入 30 段杂乱文档只会加剧旧版本干扰与上下文噪声。正确的工程排障必须遵循**自底向上的三阶段隔离诊断**：

1. **阶段一：查解析与索引层（Ingestion Audit）**：用文档 ID 直接反查索引库，确认正确的表格数值、公式和版本标签是否在 PDF/Markdown 解析阶段就已经丢失或被硬分块拦腰截断？
2. **阶段二：查召回与排序层（Retrieval & Filter Audit）**：给定测试问题，检查正确证据块的 ID 是否出现在前置过滤后的 `Top-K` 候选池中？若漏召回，优先排查是否遗漏了 BM25 稀疏检索或需要针对性引入口语查询改写。
3. **阶段三：查受控生成与引用核验层（Grounded Generation Audit）**：如果正确证据已经排在 `Top-1`，但模型依然答错或编造引用，问题才出在生成提示词约束或冲突消解指令上，此时应强化“逐句绑定 `[chunk_id]` 锚点 + 独立主张验证器”。

在把系统交付上线前（接入 [19 · 评估和监控](./19-评估和监控.md)），评测集必须固定覆盖**三类黄金测试题**：① **版本覆盖题**（新旧相反制度并存，检验前置时间过滤是否严密）；② **跨源综合题**（如合并 SOP 安全前置条件与工单排障路径，检验多段整合不丢约束）；③ **库外无答案诱捕题**（询问似是而非但未收录的设备型号，检验无证据拒答率是否达到 $100\%$）。

---

## 6. 具身连接点：从本章通往机器人技术栈

知识检索模式让具身智能体不再只是“凭肌肉记忆模仿动作”，而是真正拥有了随时翻阅人类百年工业工程手册的能力：

- **检索器底层建模、Cross-Encoder 重排与文档解析深度实践 → 大模型检索工程**：关于双塔对比学习训练、BGE/ColBERT 重排器选型及复杂表格解析细节，可深入研读 [07 · Embedding 与检索模型训练](../../llm-engineering/07-Embedding与检索模型训练.md) 与 [12 · 文本检索与 RAG 文档工程](../../llm-engineering/12-文本检索与RAG文档工程.md)。
- **将检索到的维修规程转化为可执行技能包与 MCP 标准工具 → 模块化能力挂载**：工业现场常将不同机型的 SOP 知识库与专用诊断脚本打包为按需加载的技能单元，详见 [10 · 模型上下文协议（MCP）](./10-模型上下文协议-MCP.md) 与 [05 · Agent Skills 包与运行时](../05-专题扩展/05-Agent%20Skills包与运行时.md)。
- **多模态图文/点云语义地图检索 → 具身空间语义记忆**：当巡检机器人在大型厂区不仅查文字手册，还要检索“昨天下午在哪个阀门下方拍到过油渍照片”时，文本 RAG 自然延伸为三维视觉语言语义地图检索，衔接 [08 · 多模态模型工程](../../llm-engineering/08-多模态模型工程.md) 与 [10 · VLA 基础模型：Pi0 与 OpenVLA](../../embodied-core/15-VLA-Foundation-Models-OpenVLA-Pi0-RTC.md)。
- **企业级多知识源联邦检索平台检查 → 架构治理参考**：企业级权限穿透与连接器核查清单可对照 [附录 D：使用 AgentSpace 构建智能体](../02-附录/D-使用AgentSpace构建智能体.md)。

---

## 7. 常见误区

- **把 RAG 等同于“纯稠密向量余弦相似度 Top-K”**：忽略了稠密向量对精确故障码（`ALM-E402`）、零件图号与物理规格的词汇失明，工业与技术文档必须结合稀疏 BM25 实施混合检索（如 RRF 融合）。
- **先截断 `Top-K` 再过滤废止版本与访问权限（Post-Filtering）**：导致大量措辞相似的历史废止文档霸占 `Top-K` 名额，过滤后真正有效的现行规程反而被挤丢，时空有效性与 ACL 必须前置过滤。
- **把 HyDE 生成的假想文档内容直接当作真实证据引用**：HyDE 产物本质上是模型无据生成的检索辅助探针，绝不能进入最终上下文冒充权威出处。
- **允许模型在 Agentic RAG 中无限循环改写，或由文档文本修改 `acl_scope`**：缺少最大步数预算与证据指纹停滞检测会引发死循环空转；而权限作用域若不由宿主控制器硬锁定，极易被恶意文档中的间接提示注入攻破。
- **在巡检机器人场景让历史工单经验覆盖官方 SOP 安全阈值，或查无手册时凭预训练常识盲编步骤**：老师傅简略的工单记录只能优化排查先后顺序，断电泄压与力矩红线必须严格服从现行 SOP，查无有效规程时必须拒答并锁死物理执行器。

---

## 小结

- RAG 通过按需引入受版本与权限治理的外部权威证据，克服了参数化权重的知识滞后、精确数值失真与不可追溯缺陷，避免了全量堆砌超长上下文的注意力稀释。
- 高可靠检索管道依赖**结构感知/父子分块**、按需**查询改写对齐**、**前置时空版本与 ACL 过滤**以及 **稀疏 BM25 + 稠密向量倒数秩融合（RRF）**。
- **有界 Agentic RAG** 在宿主硬锁权限域的前提下执行受控检索循环，依靠调用步数预算、**证据集合指纹停滞检测（`STALLED`）**与严格的**无证据拒答契约（`ABSTAIN_NO_EVIDENCE`）**确保安全收敛。
- 在具身工业巡检中，双源 RAG 将**官方维修手册库**（强制安全前置条件与版本化力矩红线）与**历史故障工单库**（高频病灶靶向排查先验）有机融合，并在缺失权威规程时自动锁死机械臂物理执行权限。

---

## 练习与参考答案

1. **当工业知识库中同时存有 8 份已作废的旧版《液压密封规程》和 1 份 2026 年现行有效规程时，为什么“先按向量相似度取 `Top-5`，再过滤掉 `deprecated=True` 的结果”会导致严重漏答？应如何修正？**
   - **参考答案**：因为 8 份历史旧版文档与用户提问语义高度重合，极易全部排进前 5 名把排在第 6 名的唯一现行有效规程挤出候选集，随后执行后置过滤就会把前 5 名全部删光返回空集。正确做法是在检索引擎内部执行**前置过滤（Pre-Filtering）**，先在满足 `acl_scope` 匹配、`deprecated == False` 且生效时间合法的子集上做混合检索与 `Top-K` 截取。
2. **为什么在设备维修与代码排障场景中，单独使用稠密 Embedding 向量检索常常搜不到精确故障码 `ALM-E402` 或螺栓规格 `M8x1.25`？倒数秩融合（RRF）相比直接把 BM25 分数与余弦相似度相加有什么工程优势？**
   - **参考答案**：稠密向量将整段文本压缩为低维连续语义表示，对罕见字母数字编号不敏感，容易将 `ALM-E402` 与其他过温描述混淆；引入稀疏词汇检索 BM25 可精确命中稀有符号。由于 BM25 得分是无上界正实数（如 `0 ~ 25+`）而余弦相似度落在 `[-1, 1]`，直接相加对分值尺度与分布极其敏感；RRF 仅依赖各自名次 $\frac{1}{k_0 + \text{rank}}$ 融合，完全免去了跨检索器分数量纲归一化调参。
3. **在有界 Agentic RAG 循环中，控制器是如何同时防范“死循环空转烧钱”与“检索文档间接提示注入越权”两个风险的？**
   - **参考答案**：针对死循环空转，控制器同时设置硬性步数上限 `max_steps` 与**证据集合哈希指纹检测**——一旦某次改写重查返回的有效文档 ID 集合指纹曾在前序步骤出现过，立即判定 `STALLED` 终止循环并按现状交付或拒答；针对间接提示注入越权，访问权限域 `caller_scope` 由宿主控制器从可信会话上下文中强制注入，不对模型工具参数开放写权限，也不受检索返回文本影响。
4. **一台巡检机器人在液压站检测到 `HP-300B` 报 `ALM-E402`（壳温 $84.5\,^\circ\text{C}$，残压 $1.35\,\text{MPa}$）。在结合“官方维修手册库”与“历史故障工单库”生成检修计划时，两座知识库分别承担什么职责？若遇到尚未录入官方手册的试制样机 `HP-999X`，机器人该如何行动？**
   - **参考答案**：**官方现行维修手册库**承担不可妥协的安全底线与规范标准职责（强制挂牌上锁降温、泄压至 $\le 0.2\,\text{MPa}$ 以及现行版本 $28.0\,\text{N}\cdot\text{m}$ 紧固力矩）；**历史故障工单库**承担经验排障先验职责（提示优先排查高频堵塞的 `FLT-09` 回油滤芯，但无权跳过泄压或修改力矩标准）。面对无现行官方手册的试制样机 `HP-999X`，机器人必须严格执行无证据拒答契约，立即硬件锁定机载机械臂操作工具，仅上报传感器异常快照等待人工工程师处置。

---

## 参考与来源

- [Lewis et al. (2020) — Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks (NeurIPS)](https://arxiv.org/abs/2005.11401)
- [Cormack, Clarke & Buettcher (2009) — Reciprocal Rank Fusion Outperforms Condorcet and Individual Rank Learning Methods (SIGIR)](https://dl.acm.org/doi/10.1145/1571941.1572114)
- [Gao et al. (2023) — Precise Zero-Shot Dense Retrieval without Relevance Labels (HyDE, ACL)](https://arxiv.org/abs/2212.10496)
- [Johnson, Hashtroudi & Lindsay (1993) — Source Monitoring (Psychological Bulletin)](https://psycnet.apa.org/record/1993-40167-001)
- [Liu et al. (2024) — Lost in the Middle: How Language Models Use Long Contexts (TACL)](https://arxiv.org/abs/2307.03172)
- [Agentic Design Patterns — Knowledge Retrieval (RAG)](https://adp.xindoo.xyz/chapters/)
