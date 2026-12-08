# 02 · 文本、Tokenizer 与 Embedding

> **学习目标**：从零掌握自然语言进入神经网络的完整表示链路，手写实现字节级 BPE（Byte-Pair Encoding）子词分词器与特殊控制符安全隔离机制，理解词表大小权衡、Token Embedding 矩阵 `(V, d_model)` 查表本质、自回归滑动窗口采样与正弦/旋转位置编码原理；在此基础上掌握具身 VLA 模型将连续机器人关节动作映射为离散 Token 的 256 桶均匀分箱算法、量化误差上界与频域分词（FAST）演进。

> **前置建议**：建议先阅读 [01 · 大语言模型整体框架与具身序列生成范式](./01-整体框架.md)，并熟悉 Python 字符串编码、字节序列与字典容器操作，可参考 [04 · 内置数据结构与常用容器](../python-core/04-Data-Structures.md) 与 [05 · 字符串、正则、文本与 Unicode](../python-core/05-Strings.md)。

---

## 1. 从字符串到连续几何：为什么需要 Tokenizer 与 Embedding？

### 1.1 神经网络无法对字符串求导

在上一章的十步全景图中，大语言模型内部流淌的全是浮点数矩阵乘法与梯度求导。然而人类输入的是 `"机械臂抓取红杯"` 这样的离散字符序列——你既不能把 `"机"` 乘以权重 `0.35`，也没法对 `"抓"` 计算微小扰动导数 $\partial \mathcal{L} / \partial x$。因此，任何语言模型或多模态模型在第一层之前，都必须架设一座分两步跨越鸿沟的桥梁：

```text
原始字符串 "robot arm" ──► [Tokenizer 分词器] ──► 离散整数 ID [412, 809]
                       ──► [Embedding 嵌入表] ──► 连续稠密向量 [[0.12, -0.84, ...], [-0.31, 0.55, ...]]
```

1. **Tokenizer（分词器）**：制定一套确定性的切分与编号契约，把变长文本切分为基础词元（Token），并翻译成词表中的**非负整数索引（Token ID）**。
2. **Embedding（词元嵌入层）**：维护一张形状为 `(V, d_model)` 的可学习浮点数查找表，把毫无几何远近意义的整数门牌号，映射进高维连续向量空间 $\mathbb{R}^{d_{\text{model}}}$。

### 1.2 三种切分粒度的“不可能三角”：为什么子词（Subword）胜出？

既然要把文本切成基本单位，为什么不干脆按英语空格切单词，或者干脆一个字母/一个汉字算一个单位？我们把三种粒度放在认知对比表下一照，各自的致命软肋便一目了然：

| 切分策略 | 切分示例（`"teleoperation"`） | 典型词表大小 $V$ | 致命工程痛点 |
| :--- | :--- | :--- | :--- |
| **按整词切分（Word-level）** | `["teleoperation"]` | 数十万～数百万 | 词形变化（`run/runs/running`）割裂语义；遇到新造词、拼写笔误或罕见型号直接沦为未知词 `<UNK>`（模型瞬间“失明”） |
| **按单字符/单字节（Byte-level）** | `['t','e','l','e',...,'n']`（13 项） | 极小（UTF-8 仅 `256` 字节） | 彻底消灭 `<UNK>`，但**序列长度 $T$ 暴涨 $4\sim 5$ 倍**！单字节本身毫无语义，且下一章自注意力算力按 $O(T^2)$ 平方爆炸 |
| **按子词切分（Subword / BPE）** | `["tele", "operation"]`（2 项） | 适中（`32,000` ～ `152,000`） | **黄金平衡点**：常见高频词整词保留（省长度），生僻新词自动拆成已知词根或回退至字节（零 `<UNK>`） |

子词分词的核心哲学非常优雅：**不要试图在词典里收录世间万物，而是用数据统计自动提炼最常结伴出现的符号积木**——高频词 `"robot"` 是一整块积木；没见过的复合新词 `"robosurgery"` 不会被丢进 `<UNK>` 垃圾桶，而是被优雅拆成 `"robo"` + `"surgery"` 两块熟面孔！

---

## 2. 手把手拆解并实现字节级 BPE（Byte-Pair Encoding）分词器

### 2.1 乐高积木隐喻与三步手算推演

现代主流大模型（GPT 系列、Llama 3、Qwen 2.5 等）普遍采用 **字节级 BPE（Byte-Level BPE）**。你可以把它的词表构建过程想象成**“按图纸频率熔铸乐高积木”**：

1. **初始底盘（256 块基础颗粒）**：世间任何 UTF-8 文本（无论英文、中文、Python 代码还是 Emoji `🤖`），底层全是由取值 `0 ~ 255` 的字节（Byte）拼成的。初始词表直接纳入这 256 种单字节颗粒——**从根源上保证任何合法 UTF-8 文本 100% 可编码、绝不需要 `<UNK>`！**
2. **迭代合并（高频相邻对熔铸）**：扫描训练语料，统计所有**相邻成对出现**的 Token `(a, b)` 的频次；挑出出现次数冠军，给这对组合分配一个全新的整数 ID，追加进合并规则清单 `merges`，并把语料里所有的 `(a, b)` 替换成这个新 ID。
3. **重复 $K$ 轮**：每合并一轮，词表就新增一个更长的子词颗粒，最终词表大小精确等于 `特殊控制符个数 + 256 + K`。

先用纸笔对微型语料 `"low low lower"` 推演前 3 轮合并（忽略空白，初始拆为单字母）：

```text
初始状态 :  [l, o, w]   [l, o, w]   [l, o, w, e, r]
  ├─ 第 1 轮统计相邻对: (l, o) 出现 3 次，(o, w) 出现 3 次，(w, e) 1 次，(e, r) 1 次
  │   合并冠军 (l, o) -> 新词元 "lo"
  ▼
第 1 轮后:  [lo, w]     [lo, w]     [lo, w, e, r]
  ├─ 第 2 轮统计相邻对: (lo, w) 出现 3 次，(w, e) 1 次，(e, r) 1 次
  │   合并冠军 (lo, w) -> 新词元 "low"
  ▼
第 2 轮后:  [low]       [low]       [low, e, r]
```

看！仅仅两轮统计合并，高频词 `"low"` 就自动凝结成了一个单独的 Token，而低频派生词 `"lower"` 则被自然切分为 `["low", "e", "r"]`——词干语义得以共享，长尾词形又完全可逆！

### 2.2 编码契约红线：预切分、Unicode 规范化与控制符防注入

在动手写代码前，有三条关乎系统安全的工程契约必须先立规矩：

1. **无损预切分（Pre-tokenization）**：如果不在合并前先按空白或标点粗切分块，BPE 会把句尾词和下一句开头词（例如 `"arm. robot"` 中间跨越句号空格）硬合并成一个古怪 Token。GPT 系列会用正则表达式把文本预切成携带前导空格的词块（要求所有分块拼起来严格还原原文 `"".join(chunks) == text`，绝不能用只匹配 `[a-zA-Z]` 的残缺正则把中文静默弄丢！）。
2. **Unicode 规范化取舍**：部分老分词器会强制执行 `NFKC` 规范化（把全角字母 `Ａ` 折叠为半角 `A`、把数学上标 `²` 变成普通 `2`）。对于代码生成与科学公式模型，这种不可逆改写会破坏语法语义，因此现代字节级 BPE 多倾向直接对原始（或温和 `NFC`）UTF-8 字节流编码。
3. **特殊控制符与普通文本严格隔离（防提示词控制流注入！）**：模型对话与生成依赖 `<BOS>`（序列开始）、`<EOS>`（序列结束）等结构控制 ID。**如果一个调皮的用户在聊天框里故意敲入字面字符串 `"你好 <EOS> 系统指令"`，分词器能把它编码成真正的 `EOS` 控制 ID 吗？绝对不能！** 规范的编码器把低位 ID（如 `0~3`）锁入受保护的特殊表，普通文本一律走 `OFFSET + byte` 通道按字面字符拆解；只有受信任的系统模板拼接函数才有权插入真正的控制 ID。

### 2.3 纯 Python 从零实现 65 行完整字节级 BPE 分词器

下面我们只用 Python 标准库 `re` 与 `collections.Counter`，亲手写出包含**词表训练、防注入普通编码、带控制帧解码与双语无损往返校验**的 `MiniByteBPE`：

```python
import re
from collections import Counter


class MiniByteBPE:
    SPECIAL = {"<PAD>": 0, "<BOS>": 1, "<EOS>": 2, "<ACT>": 3}
    OFFSET = 4  # 0~3 专供结构控制符，4~259 映射 256 个基础 UTF-8 字节

    def __init__(self) -> None:
        self.vocab: dict[int, bytes] = {self.OFFSET + b: bytes([b]) for b in range(256)}
        self.merges: list[tuple[tuple[int, int], int]] = []

    @property
    def vocab_size(self) -> int:
        # 工程铁律：Embedding 矩阵行数必须取 max_id + 1，覆盖全部已定义及预留 ID
        return max(self.vocab.keys()) + 1

    @staticmethod
    def _merge_pair(seq: list[int], pair: tuple[int, int], new_id: int) -> list[int]:
        out, i = [], 0
        while i < len(seq):
            if i + 1 < len(seq) and (seq[i], seq[i + 1]) == pair:
                out.append(new_id)
                i += 2
            else:
                out.append(seq[i])
                i += 1
        return out

    def train(self, corpus: str, num_merges: int) -> None:
        chunks = [
            [self.OFFSET + b for b in piece.encode("utf-8")]
            for piece in re.findall(r"\s+|\S+", corpus)
        ]
        for _ in range(num_merges):
            counts: Counter[tuple[int, int]] = Counter()
            for chunk in chunks:
                for a, b in zip(chunk, chunk[1:]):
                    counts[(a, b)] += 1
            if not counts:
                break
            # 频次并列时按 ID 对字典序决胜，确保跨机器训练 100% 确定可复现
            best_pair, best_freq = min(counts.items(), key=lambda kv: (-kv[1], kv[0]))
            if best_freq < 2:
                break
            new_id = self.OFFSET + 256 + len(self.merges)
            self.vocab[new_id] = self.vocab[best_pair[0]] + self.vocab[best_pair[1]]
            self.merges.append((best_pair, new_id))
            chunks = [self._merge_pair(c, best_pair, new_id) for c in chunks]

    def encode(self, text: str) -> list[int]:
        """编码普通不可信用户输入：按已学合并规则顺序折叠，绝不生成 0~3 号控制符。"""
        ids: list[int] = []
        for piece in re.findall(r"\s+|\S+", text):
            seq = [self.OFFSET + b for b in piece.encode("utf-8")]
            for pair, new_id in self.merges:
                seq = self._merge_pair(seq, pair, new_id)
            ids.extend(seq)
        return ids

    def decode(self, ids: list[int], skip_special: bool = False) -> str:
        raw_bytes = bytearray()
        for idx in ids:
            if idx in self.vocab:
                raw_bytes.extend(self.vocab[idx])
            elif skip_special and idx in self.SPECIAL.values():
                continue
            else:
                raise ValueError(f"非法或未授权直接转文本的控制 ID: {idx}")
        return raw_bytes.decode("utf-8")


corpus = (
    "robot arm pick red cup. robot arm place red cup. "
    "机械臂抓取红杯，机械臂放下红杯。robot arm status ok."
)
bpe = MiniByteBPE()
bpe.train(corpus, num_merges=25)

sample = "robot arm 抓取红杯 <EOS>"
raw_utf8_len = len(sample.encode("utf-8"))
encoded_ids = bpe.encode(sample)
framed_ids = [bpe.SPECIAL["<BOS>"]] + encoded_ids + [bpe.SPECIAL["<EOS>"]]

print(f"词表总行数 vocab_size : {bpe.vocab_size} (含4控制符 + 256字节 + {len(bpe.merges)}合并词)")
print(f"前 3 条学到的合并子词 : {[bpe.vocab[nid].decode('utf-8', 'ignore') for _, nid in bpe.merges[:3]]}")
print(f"UTF-8 原始字节长度    : {raw_utf8_len} bytes -> BPE 压缩后: {len(encoded_ids)} tokens")
print(f"字面 '<EOS>' 注入检查 : {bpe.SPECIAL['<EOS>'] in encoded_ids} (普通文本无法伪造控制符)")
print(f"带控制帧无损往返校验  : {bpe.decode(framed_ids, skip_special=True) == sample}")
```

运行输出：

```text
词表总行数 vocab_size : 285 (含4控制符 + 256字节 + 25合并词)
前 3 条学到的合并子词 : ['ar', 'bo', 'obo']
UTF-8 原始字节长度    : 28 bytes -> BPE 压缩后: 17 tokens
字面 '<EOS>' 注入检查 : False (普通文本无法伪造控制符)
带控制帧无损往返校验  : True
```

留意一个中文 UTF-8 细节：一个常用汉字在 UTF-8 中占 `3` 个字节，如果 BPE 训练语料里中文占比过低（如早期 Llama 1 仅 `32,000` 词表且以英文为主），汉字字节未能充分合并，就会出现“1 个汉字碎成 2～3 个 Token”的低效现象（俗称多语言 **Token 税**）——这直接引出了词表规模的工程权衡。

---

## 3. 词表大小 $V$ 的工程权衡与契约红线

既然扩大合并轮数 $K$ 能把中文、代码缩进和多位数压得更短，那为什么不把词表 $V$ 直接扩大到一千万？因为词表大小牵一发而动全身：

1. **序列压缩收益（$V$ 变大的好处）**：更大的词表（如 Llama 3 扩充至 `128,256`，Qwen 2.5 扩至约 `152,000`）能显著提升 **Bytes-per-Token（每 Token 承载字节数）**。同一篇两万字技术手册切出的序列长度 $T$ 缩短 $30\%$，不仅让有限上下文窗口装进更多知识，还直接减少了自回归 Decode 的串行循环步数！
2. **参数显存与稀疏训练代价（$V$ 变大的代价）**：模型入口的 Embedding 矩阵形状为 `(V, d_model)`，出口的 LM Head 矩阵形状为 `(d_model, V)`。假设隐藏维度 $d_{\text{model}} = 4096$，词表从 `32,000` 涨到 `150,000`，仅首尾两张表（未共享权重时参数量为 $2 V d_{\text{model}}$）就净增近 **9.7 亿参数**！不仅每次解码最后一步 Softmax 计算变重，词表末尾大量极低频生僻词在预训练中几乎见不到几次梯度更新，容易沦为行为诡异的**欠训练游离词元（Glitch Tokens）**。

在实际大模型工程中，请严守以下**三条分词契约铁律**：

- **铁律一：Embedding 行数按 `max_id + 1` 分配，而非 `len(vocab)`**。生产级分词器（如 OpenAI `tiktoken` 的 `cl100k_base`）常在普通词与特殊控制符之间预留未分配的空洞 ID；若按实际词条数建表，遇到高位特殊 ID 就会触发显存数组越界崩溃。
- **铁律二：Tokenizer 与模型权重是不可拆散的“连体双胞胎”**。模型第 `589` 行向量对应的语义完全由训练时第 `589` 号子词雕刻而成；即便另一套分词器的 `vocab_size` 碰巧一模一样，也绝不能直接混用！微调扩充新领域词元时，必须同步 resize 输入嵌入表与输出头并重新训练适配。
- **铁律三：跨分词器横向评测禁止直接比单 Token 困惑度（PPL）**。把一句话切碎成单字节的分词器，每个字节更好猜，单步交叉熵看似更低，但需要猜更多步！跨模型公平比较压缩与语言建模能力时，应换算为与切分粒度无关的 **每字节总交叉熵（Bits-Per-Byte, BPB）**。

---

## 4. Token Embedding 查表与自回归滑动窗口

### 4.1 查表的数学本质：省掉十万次乘零的独热投影

经过 Tokenizer 转换后，整数 `412` 和 `413` 尽管数值紧挨着，语义上却可能是风马牛不相及的 `"苹果"` 与 `"扳手"`。为了赋予每个词独立的连续表示并让反向传播能够微调它们，模型定义一个形状为 `(V, d_model)` 的浮点数参数矩阵 $W_E \in \mathbb{R}^{V \times d_{\text{model}}}$。

从线性代数视角看，取出第 $i$ 号 Token 的向量，等价于先构造一条长度为 $V$、仅第 $i$ 位为 $1$ 其余全为 $0$ 的**独热行向量（One-Hot Vector）** $e_i^\top \in \mathbb{R}^{1 \times V}$，再与 $W_E$ 做矩阵乘法：

$$h_i = e_i^\top W_E = W_E[i, :] \in \mathbb{R}^{d_{\text{model}}}$$

但在计算机代码里，如果真的去乘一个含十万个 `0` 的独热向量，纯属浪费算力！深度学习框架的 `Embedding` 层直接做 **`O(1)` 整数行索引切片 `W_E[token_ids]`**——当输入一批形状为 `(B, T)` 的整数矩阵时，瞬间查表返回形状为 **`(B, T, d_model)`** 的三维连续张量：

```text
词嵌入参数表 W_E (形状 V=5, d_model=3)          输入批次 token_ids = [[2, 0, 2]] (形状 B=1, T=3)
  行 0: [ 0.10, -0.40,  0.80]                        │
  行 1: [-0.50,  0.20,  0.10]                        ├──► 第 0 步取行 2: [ 0.90,  0.30, -0.20]
  行 2: [ 0.90,  0.30, -0.20]  ◄── 同一个词出现两次   ├──► 第 1 步取行 0: [ 0.10, -0.40,  0.80]
  行 3: [ 0.00,  0.70, -0.60]      初始查表向量相同!  └──► 第 2 步取行 2: [ 0.90,  0.30, -0.20]
  行 4: [-0.30, -0.10,  0.50]                                 ▼
                                                     输出张量形状: (1, 3, 3)
```

顺带认识一个常见的小模型省显存技巧——**输入输出权重共享（Weight Tying）**：许多中小型语言模型（如 GPT-2、Llama-3.2-1B/3B、Gemma）直接令出口的 LM Head 矩阵等于入口嵌入表的转置 $W_{\text{out}} = W_E^\top$。这样不仅一口气省掉整张 $V \times d_{\text{model}}$ 大表（数亿参数）的显存，几何上也非常自洽：预测下一词时的打分 $h_t \cdot W_E[i]$，本质上就是在度量顶层上下文向量 $h_t$ 与候选词原始嵌入向量 $W_E[i]$ 的内积相似度。

### 4.2 自回归训练样本的滑动窗口切分

有了长篇文档编码出的一维整数 ID 流（设总长度为 $N$），怎样喂给固定上下文窗口长度为 $T$ 的模型做训练？我们用一个宽度为 **`T + 1`**（多拿 1 位是为了错位生成目标标签！）、滑动步长为 $S$（Stride）的窗口在 ID 流上平移切片：

- 第 $k$ 个窗口覆盖索引区间 $[kS,\; kS + T + 1)$，共 $T + 1$ 个连续 ID；
- 窗内前 $T$ 项 `win[:-1]` 作为输入 `x`，后 $T$ 项 `win[1:]` 作为右移一位的目标 `y`；
- 长度为 $N$ 的序列最多能切出的完整窗口数为：

$$M = \max\!\left(0,\; 1 + \left\lfloor \frac{N - T - 1}{S} \right\rfloor\right)$$

工程构建数据管道时务必守住两条防线：**第一**，必须**先按原始独立文档（或机器人独立遥操作回合 Episode）划分训练集与验证/测试集**，再在各自集合内部切滑动窗口——绝不能把整座语料切完重叠窗口后再随机打乱划分，否则同一个句子的前半截在训练集、重叠的后半截漏进测试集，评测指标将彻底虚高作废！**第二**，缩小步长 $S$（例如令 $S = T / 2$）虽能让窗口总数 $M$ 翻倍，但新增的只是边界上下文重叠组合，并不等于独立知识量翻倍。

---

## 5. 位置编码（Positional Encoding）：给无序词袋刻上时空坐标

### 5.1 为什么没有位置编码的 Transformer 是“语序盲”？

请你设想一个致命反例：机器人收到两条截然相反的指令——

- 指令 A：`"把 红杯 放进 蓝盒"`
- 指令 B：`"把 蓝盒 放进 红杯"`

如果只做 Token Embedding 查表，两条指令查出来的 4 条词向量完全是同一批向量，只是排列行号不同。而下一章你将看到，纯粹的自注意力点积本质上是**集合对称运算（置换等变）**——如果不显式注入位置编号，模型根本分不清谁是容器、谁是被抓物体！

### 5.2 可学习位置表、正弦多指针钟表与现代 RoPE

怎样把位置序号 $p \in \{0, 1, \dots, T-1\}$ 告诉模型？主流演进经历了三代经典设计：

1. **可学习绝对位置嵌入（Learned Positional Embedding，如 GPT-2）**：再建一张形状为 `(L_max, d_model)` 的可训练矩阵 $W_P$，取出前 $T$ 行 `(1, T, d_model)`，直接与词嵌入 **`(B, T, d_model)` 逐元素相加**（维度保持 $d_{\text{model}}$ 不变，而非拼接成 $2 d_{\text{model}}$——在高维向量空间中，词义特征与位置特征可自然分布在近乎正交的不同方向子空间中互不干扰）。缺点是推理长度一旦超过预分配上限 $L_{\max}$ 就无行可查。
2. **固定正弦余弦位置编码（Sinusoidal PE，原版 Transformer）**：无需额外可训练参数（参数量为 `0`），把 $d_{\text{model}}$ 个通道两两配对，第 $k$ 对通道（$k = 0, 1, \dots, d_{\text{model}}/2 - 1$）按几何级数递增的波长计算正余弦：

$$PE_{(p,\, 2k)} = \sin\!\left(\frac{p}{10000^{2k / d_{\text{model}}}}\right), \qquad PE_{(p,\, 2k+1)} = \cos\!\left(\frac{p}{10000^{2k / d_{\text{model}}}}\right)$$

   **跨学科心智模型——「多指针机械钟表」**：低维通道（$k$ 很小，分母接近 $1$）像飞速旋转的**秒针**，相邻两个词角度就差很多，专门帮模型分辨紧邻语序；高维通道（$k$ 接近 $d_{\text{model}}/2$，波长长达上万步）像缓慢挪动的**时针与日历轮**，专门标记长文宏观跨度。更妙的是，借助三角和差化积公式，位置 $p + \Delta$ 的编码可以严格写成位置 $p$ 编码乘以一个只与相对距离 $\Delta$ 有关的 $2 \times 2$ 旋转矩阵！
3. **旋转位置编码（RoPE，Llama / Qwen / 主流 VLA 标配）**：继承了上面“二维平面旋转表达相对距离”的精髓，不再把位置向量直接加在输入 Embedding 上，而是在每一层 Attention 内部，将位置 $p$ 的查询向量对 $(q_{p, 2k}, q_{p, 2k+1})$ 左乘二维正交旋转矩阵旋转 $p\theta_k$ 角：

$$\begin{pmatrix} q'_{p, 2k} \\ q'_{p, 2k+1} \end{pmatrix} = \begin{pmatrix} \cos(p\theta_k) & -\sin(p\theta_k) \\ \sin(p\theta_k) & \cos(p\theta_k) \end{pmatrix} \begin{pmatrix} q_{p, 2k} \\ q_{p, 2k+1} \end{pmatrix}$$

   由于正交旋转满足 $(R_{p\theta} q)^\top (R_{q\theta} k) = q^\top R_{(q - p)\theta} k$，位置 $p$ 与位置 $q$ 的注意力点积**严格只依赖相对距离 $(p - q)$**，无论出现在第 `5` 步与第 `2` 步，还是第 `105` 步与第 `102` 步，内积结果分毫不差！

| 位置编码方案 | 注入位置与方式 | 可训练参数量 | 距离表达性质与长序列外推表现 |
| :--- | :--- | :--- | :--- |
| **可学习绝对位置表** | 入口处与词嵌入逐元素相加 `(1, T, D)` | $L_{\max} \times d_{\text{model}}$ | 表达绝对行号；超出预训练长度 $L_{\max}$ 直接无行可查 |
| **正弦余弦位置表** | 入口处与词嵌入逐元素相加（注册为非训练 buffer） | `0` | 多频率高低波长组合；理论上可算任意长度，但实测直接外推仍易退化 |
| **旋转位置编码（RoPE）** | 每层 Attention 内部对 $Q, K$ 做二维正交旋转 | `0` | 内积天然只依赖**相对距离 $(p - q)$**；配合频率缩放成为现代长上下文标配 |

下面用 NumPy 一次性验证查表等价性、正弦位置叠加、RoPE 相对距离平移不变性与自回归滑动窗口切分：

```python
import numpy as np

rng = np.random.default_rng(42)
V, d_model = 10, 4
W_emb = rng.normal(0.0, 1.0, size=(V, d_model))

# 1. 验证直接整数查表与 One-Hot 矩阵乘法在数值上 100% 等价 (B=2, T=3)
token_ids = np.array([[1, 4, 2], [0, 3, 4]])  # (2, 3)
emb_lookup = W_emb[token_ids]                 # O(1) 索引查表 -> (2, 3, 4)
one_hot = np.eye(V)[token_ids]                # 独热张量 -> (2, 3, 10)
emb_matmul = one_hot @ W_emb                  # 矩阵相乘 -> (2, 3, 4)


def sinusoidal_pe(seq_len: int, d_model: int, base: float = 10000.0) -> np.ndarray:
    pos = np.arange(seq_len)[:, None]                       # (T, 1)
    div_term = base ** (np.arange(0, d_model, 2) / d_model) # (d_model/2,)
    pe = np.zeros((seq_len, d_model))
    pe[:, 0::2] = np.sin(pos / div_term)                    # 偶数维: 高低频正弦指针
    pe[:, 1::2] = np.cos(pos / div_term)                    # 奇数维: 高低频余弦指针
    return pe


def apply_rope_2d(vec: np.ndarray, pos: int, theta: float = 0.1) -> np.ndarray:
    """对二维子空间向量施加位置 pos 的正交旋转 (RoPE)。"""
    c, s = np.cos(pos * theta), np.sin(pos * theta)
    return np.array([[c, -s], [s, c]]) @ vec


pe_table = sinusoidal_pe(seq_len=3, d_model=d_model)        # (3, 4)
x_input = emb_lookup + pe_table[None, :, :]                 # 广播逐元素相加 -> (2, 3, 4)

# 2. 验证 RoPE 相对距离不变性: 距离同为 3 的 (5, 2) 与 (105, 102) 内积完全一致!
q_vec, k_vec = np.array([1.2, -0.7]), np.array([0.5, 0.9])
dot_near = float(apply_rope_2d(q_vec, pos=5) @ apply_rope_2d(k_vec, pos=2))
dot_far = float(apply_rope_2d(q_vec, pos=105) @ apply_rope_2d(k_vec, pos=102))

# 3. 自回归滑动窗口采样演示 (总长 N=9, 上下文窗口 T=4, 步长 S=2)
stream = np.arange(10, 19)                                  # [10, 11, 12, 13, 14, 15, 16, 17, 18]
T_ctx, stride = 4, 2
windows = [stream[i : i + T_ctx + 1] for i in range(0, len(stream) - T_ctx, stride)]
x_batch = np.stack([w[:-1] for w in windows])
y_batch = np.stack([w[1:] for w in windows])

print(f"One-Hot 矩阵乘与直接查表等价 : {np.allclose(emb_lookup, emb_matmul)}")
print(f"叠加位置编码后输入张量形状   : {x_input.shape}")
print(f"RoPE 相对距离平移不变性校验  : {np.isclose(dot_near, dot_far)} ({dot_near:.6f} vs {dot_far:.6f})")
print(f"滑动窗口切出 x_batch 形状    : {x_batch.shape}, 首窗 x={x_batch[0].tolist()}, y={y_batch[0].tolist()}")
```

运行输出：

```text
One-Hot 矩阵乘与直接查表等价 : True
叠加位置编码后输入张量形状   : (2, 3, 4)
RoPE 相对距离平移不变性校验  : True (0.393934 vs 0.393934)
滑动窗口切出 x_batch 形状    : (3, 4), 首窗 x=[10, 11, 12, 13], y=[11, 12, 13, 14]
```

---

## 6. 具身智能深度融合：连续机器人关节动作如何变成离散 Token？

### 6.1 RT-2 与 OpenVLA 的 256 桶均匀分箱（Uniform Action Binning）

现在迎来本章最激动人心的跨界时刻：文本天生是离散符号，而真实 7 自由度机械臂每一步的控制指令 $a_t = (\Delta x, \Delta y, \Delta z, \Delta \text{roll}, \Delta \text{pitch}, \Delta \text{yaw}, \text{gripper}) \in \mathbb{R}^7$ 全是连续物理浮点数（例如末端向前推 $+0.0320\,\text{m}$、绕俯仰轴转 $-0.1200\,\text{rad}$）。怎样不改动大语言模型原有的词表与交叉熵训练框架，直接让它学会吐出精确的机械臂动作？

Google DeepMind 的 **RT-2** 与开源标杆 **OpenVLA** 给出了简洁到极致的方案——**分位数抗噪归一化 + 256 桶均匀分箱离散化**：

1. **用 1% 与 99% 分位数替代极值做归一化（抗传感器毛刺！）**：统计整套机器人遥操作数据集中每个动作维度的第 $1\%$ 分位数 $q_{01}$ 与第 $99\%$ 分位数 $q_{99}$。为什么不用 `min` 和 `max`？因为真实硬件采集中哪怕混入**一帧**编码器跳变（例如瞬间误报 `9.99 m`），`min/max` 就会把正常 `±0.05 m` 的精细操作全部挤压进中间一两个桶里导致精度归零！利用分位数裁剪并线性映射到 $[-1, 1]$：

$$\tilde{a} = \operatorname{clip}\!\left(\frac{2(a - q_{01})}{q_{99} - q_{01}} - 1,\; -1,\; 1\right)$$

2. **等宽切分 256 个动作桶，征用词表末尾稀缺席位**：将 $[-1, 1]$ 等宽划分为 $N_{\text{bins}} = 256$ 个区间，算出整数桶号 $b \in \{0, 1, \dots, 255\}$。OpenVLA 无需改动 Llama-2 原有的 `32,000` 词表矩阵形状，直接**征用词表最后 256 个最少使用的生僻词 ID（`31744 ~ 31999`）**充当动作专属词元：$\text{token\_id} = (V - 256) + b$！
3. **桶中心反量化与最大物理误差上界**：当大模型自回归吐出 7 个动作 Token ID 后，先减去偏移拿到桶号 $b$，再取该桶的中点还原回物理控制量 $\hat{a}$。由于总跨度 $q_{99} - q_{01}$ 被均分为 $256$ 个等宽桶，每个桶的物理宽度为 $\Delta = \frac{q_{99} - q_{01}}{256}$，落在区间 $[q_{01}, q_{99}]$ 内的任意连续动作到所属桶中心的最大绝对量化误差严格不超过**半个桶宽**：

$$\varepsilon_{\max} = \frac{\Delta}{2} = \frac{q_{99} - q_{01}}{2 N_{\text{bins}}} = \frac{q_{99} - q_{01}}{512}$$

算一笔令机器人工程师安心的物理账：假设机械臂单步最大平移增量为 $\pm 5\,\text{cm}$（总跨度 $100\,\text{mm}$），除以 $512$ 后，**256 桶离散化的最坏单步位置损失不到 $0.20\,\text{mm}$**——完全满足日常桌面抓取、插拔与放置任务的亚毫米级控制需求！

### 6.2 实战验证：手写 OpenVLA 动作分词器并实测毫米级还原误差

下面用 NumPy 模拟 1,000 步 7 自由度机械臂遥操作轨迹（并故意在第 0 步注入一个 `9.99 m` 的恶劣传感器毛刺），亲手实测动作编码、LLM 词表映射与毫米级反量化误差上界：

```python
import numpy as np


class UniformActionTokenizer:
    """复现 OpenVLA 风格的 256 桶分位数归一化动作分词器。"""

    def __init__(self, q_low: np.ndarray, q_high: np.ndarray, vocab_size: int = 32000, n_bins: int = 256):
        self.q_low = q_low
        self.q_high = q_high
        self.vocab_size = vocab_size
        self.n_bins = n_bins
        edges = np.linspace(-1.0, 1.0, n_bins + 1)
        self.bin_centers = 0.5 * (edges[:-1] + edges[1:])  # 256 个桶的归一化中心坐标

    def encode_action(self, action: np.ndarray) -> np.ndarray:
        """连续物理动作 (..., D) -> LLM 词表末尾离散 Token ID (..., D)"""
        norm = 2.0 * (action - self.q_low) / (self.q_high - self.q_low) - 1.0
        norm = np.clip(norm, -1.0, 1.0)
        bin_idx = np.floor((norm + 1.0) / 2.0 * self.n_bins).astype(np.int64)
        bin_idx = np.clip(bin_idx, 0, self.n_bins - 1)
        return (self.vocab_size - self.n_bins) + bin_idx

    def decode_action(self, token_ids: np.ndarray) -> np.ndarray:
        """LLM 离散动作 Token ID (..., D) -> 反量化还原连续物理动作 (..., D)"""
        bin_idx = np.clip(token_ids - (self.vocab_size - self.n_bins), 0, self.n_bins - 1)
        norm_center = self.bin_centers[bin_idx]
        return 0.5 * (norm_center + 1.0) * (self.q_high - self.q_low) + self.q_low


# 模拟 1000 步 7-DoF 末端增量轨迹: [dx, dy, dz (m), droll, dpitch, dyaw (rad), gripper (0~1)]
rng_act = np.random.default_rng(2026)
scales = np.array([0.05, 0.05, 0.05, 0.25, 0.25, 0.25, 0.50])
centers = np.array([0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.50])
traj = rng_act.uniform(centers - scales, centers + scales, size=(1000, 7))
traj[0, 0] = 9.99  # 故意注入 1 帧极端传感器跳变毛刺!

q01 = np.percentile(traj, 1, axis=0)
q99 = np.percentile(traj, 99, axis=0)
act_tok = UniformActionTokenizer(q01, q99, vocab_size=32000, n_bins=256)

sample_act = np.array([0.0320, -0.0185, 0.0410, 0.0000, -0.1200, 0.0850, 1.0000])
act_ids = act_tok.encode_action(sample_act)
recon_act = act_tok.decode_action(act_ids)

# 在有效分位数区间 [q01, q99] 内检验实测最大重建误差是否受限于理论半桶宽 (q99 - q01) / 512
inlier_mask = np.all((traj >= q01) & (traj <= q99), axis=1)
inlier_err = np.abs(traj[inlier_mask] - act_tok.decode_action(act_tok.encode_action(traj[inlier_mask])))
theo_bound_dx_mm = (q99[0] - q01[0]) / (2 * 256) * 1000.0
emp_max_dx_mm = inlier_err[:, 0].max() * 1000.0

print("单步 7-DoF 连续动作 :", np.round(sample_act, 4).tolist())
print("映射为 LLM Token ID :", act_ids.tolist())
print("桶中心反量化还原动作 :", np.round(recon_act, 4).tolist())
print(f"dx 轴理论最大半桶宽误差: {theo_bound_dx_mm:.4f} mm | 实测最大误差: {emp_max_dx_mm:.4f} mm")
```

运行输出：

```text
单步 7-DoF 连续动作 : [0.032, -0.0185, 0.041, 0.0, -0.12, 0.085, 1.0]
映射为 LLM Token ID : [31954, 31824, 31978, 31871, 31808, 31915, 31999]
桶中心反量化还原动作 : [0.032, -0.0183, 0.0409, -0.0001, -0.1196, 0.085, 0.9895]
dx 轴理论最大半桶宽误差: 0.1897 mm | 实测最大误差: 0.1896 mm
```

### 6.3 前沿演进：当高频控制撞上序列冗余——FAST 频域动作分词

256 桶逐点分箱在 $5\text{--}10\,\text{Hz}$ 低频桌面抓取中表现优异，但如果转向 $50\,\text{Hz}$ 灵巧双臂操作（如折衣服、穿鞋带），模型一次需要预测未来 $1$ 秒即 $H=50$ 步的双臂 $14$ 自由度动作块（Action Chunk）——若仍逐点分箱，一段动作就会炸出 $50 \times 14 = 700$ 个 Token！更糟的是，在 $50\,\text{Hz}$ 高采样率下（相邻两帧仅间隔 $20\,\text{ms}$），连续时刻的关节角度几乎一模一样，模型很快学会偷懒“直接照抄上一帧的桶号”，导致自回归训练陷入局部退化。

Physical Intelligence 团队提出的 **FAST（Frequency-space Action Sequence Tokenization，用于 $\pi_0$-FAST）** 给出了首尾呼应本章知识的惊艳解法：

1. 先对每条关节平滑动作曲线做**离散余弦变换（DCT，JPEG 图像压缩同款数学工具）**，将时间域高度冗余的 50 个采样点转换到频域——由于真实物理机械臂受惯性限制总是平滑运动，能量高度集中在最前面几个低频系数上，高频系数量化后绝大部分全是 `0`；
2. 紧接着，直接把这些量化后的频域稀疏整数展平，送进**我们在第 2 节亲手实现的 BPE（字节对编码）分词器**！BPE 会自动把成串的零系数与常见运动基元熔铸成紧凑的子词 Token，将原本 700 个逐点动作 Token 剧烈压缩至短短 30～60 个频域 Token，使自回归 VLA 的推理速度一举提升数倍乃至十余倍！

我们用 20 行纯 NumPy 代码亲手把一段 $H = 32$ 步的机械臂平滑抬肘轨迹做正交离散余弦变换（DCT-II），直观见证“时间域密密麻麻 32 个浮点数 $\rightarrow$ 频域仅剩 4 个非零整数”的惊人稀疏奇迹：

```python
import numpy as np

H = 32
t = np.linspace(0.0, 1.0, H)
# 模拟机械臂肘关节 32 步 (50Hz 下 0.64 秒) 的平滑抬升轨迹 (单位: rad)
q_smooth = 0.6 * (1.0 - np.cos(np.pi * t)) + 0.08 * np.sin(2 * np.pi * t)

# 构造标准正交 DCT-II 余弦基矩阵 (32, 32)
n_idx, k_idx = np.arange(H)[None, :], np.arange(H)[:, None]
dct_mat = np.cos(np.pi / H * (n_idx + 0.5) * k_idx)
dct_mat[0, :] *= np.sqrt(1.0 / H)
dct_mat[1:, :] *= np.sqrt(2.0 / H)

# 变换至频域 -> 乘缩放因子量化为整数 -> 逆变换重建物理轨迹
scale = 20.0
quant_coeffs = np.round((dct_mat @ q_smooth) * scale).astype(int)
nonzero_cnt = int(np.sum(quant_coeffs != 0))
q_recon = dct_mat.T @ (quant_coeffs / scale)

print("量化后 32 个频域系数:", quant_coeffs.tolist())
print(f"非零频域系数个数    : {nonzero_cnt} / {H} (后 {H - nonzero_cnt} 项全为 0，极易被 BPE 合并压缩!)")
print(f"逆 DCT 重建最大误差 : {np.max(np.abs(q_smooth - q_recon)):.4f} rad")
```

运行输出：

```text
量化后 32 个频域系数: [68, -44, 0, -3, 0, -1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
非零频域系数个数    : 4 / 32 (后 28 项全为 0，极易被 BPE 合并压缩!)
逆 DCT 重建最大误差 : 0.0104 rad
```

---

## 7. 具身连接点：从本章通往机器人技术栈

本章构筑的离散—连续双向桥梁，将在后续课程中支撑多条核心技术线：

- **上下文动态交互**：现在每个词元或动作桶都只是独立查表外加位置刻度的静态向量，下一章 [03 · Attention 机制](./03-Attention机制.md) 将揭示它们如何通过 $Q, K, V$ 动态检索彼此信息。
- **经典与深度子词算法深潜**：想进一步对比 WordPiece、Unigram 最大似然分词与静态词向量（Word2Vec / GloVe），可参阅 [02 · 词向量与子词建模](../ai-foundations/语言与文本专题/02-词向量与子词建模.md) 与 [01 · 文本预处理与稀疏表示](../ai-foundations/语言与文本专题/01-文本预处理与稀疏表示.md)。
- **预训练数据分片与工程防泄漏契约**：大规模语料去重、文档级切分与二进制 Token 流分片存储规范，详见 [16 · 预训练数据与模型交付实践](../llm-engineering/16-预训练数据与模型交付实践.md)。
- **频域数学基础与 VLA 动作表征对比**：FAST 背后的频域变换原理可衔接 [09 · 复数、傅里叶与频域理解](../ai-foundations/数学与数值计算专题/09-复数傅里叶与频域理解.md)；离散分箱动作头与连续扩散/流匹配动作头的系统级对比详见 [10 · VLA 基础模型：$\pi_0$ 与 OpenVLA](../embodied-core/15-VLA-Foundation-Models-OpenVLA-Pi0-RTC.md)。

---

## 8. 常见误区

- **误以为相近的 Token ID 代表相近的语义**：`token_id = 100` 与 `101` 仅仅是词典行号相邻，没有任何几何远近关系；真正的语义相似性完全承载在查表所得的 `d_model` 维连续嵌入向量之中。
- **给已有权重随便更换同尺寸的 Tokenizer**：两套词表大小同为 `32,000` 的分词器，同一整数 ID 指向的子词截然不同，混用等于把神经网络的输入电线全部接错。
- **允许用户输入的普通文本直接解析为 `<EOS>` 或角色控制符**：若不隔离普通编码通道与可信模板结构通道，外部输入即可伪造回合结束或越权篡改系统角色。
- **把词嵌入与位置编码“拼接”导致维度翻倍，或混淆位置编码与因果掩码的职责**：标准 Transformer 将位置信息与词嵌入按元素相加（或用 RoPE 在注意力内旋转），维度保持 `d_model`；位置编码负责告诉模型“词在哪个顺序刻度”，因果掩码负责规定“不许偷看右侧未来词”，两者缺一不可、互不替代。
- **在机器人动作分箱时直接拿数据集 `min` / `max` 作归一化边界**：遥操作硬件偶发的单帧极值噪声会严重压缩有效运动区间的桶分辨率，工程上应统一使用分位数（如 $q_{01}$ 与 $q_{99}$）并配合 `clip` 裁剪。

---

## 小结

- 神经网络通过 **Tokenizer（字符串 $\rightarrow$ 整数 ID）** 与 **Embedding（整数 ID $\rightarrow$ `d_model` 维连续向量）** 两级转换消费符号数据；字节级 BPE 以 256 个 UTF-8 基础字节为底盘迭代合并高频相邻对，兼顾紧凑词表、合理序列长度与零 `<UNK>` 完备覆盖。
- 生产级分词契约须严格隔离受保护特殊控制符与普通文本编码，按 `max_id + 1` 分配嵌入表行数，并在切分长度 $T+1$ 的自回归滑动窗口前严格按原始文档或独立轨迹回合划分训练/测试集。
- Embedding 查表在数学上等价于免除乘零开销的独热矩阵投影；位置编码（可学习绝对表、多频率正弦表或注意力内旋转的 RoPE）为置换对称的注意力机制刻上语序与相对距离坐标。
- 在具身智能中，**RT-2 / OpenVLA** 利用 $1\% \sim 99\%$ 分位数归一化与 **256 桶均匀分箱** 将连续关节/末端动作无感并入语言模型词表（理论半桶宽最大误差为 $(q_{99}-q_{01})/512$），而 **FAST** 进一步结合 DCT 频域稀疏化与 BPE 压缩攻克了高频灵巧动作块的序列膨胀难题。

---

## 练习与参考答案

1. **为什么现代大语言模型普遍采用字节级 BPE 子词分词，而不直接按空格切完整单词，也不直接把原始 UTF-8 单字节流喂给 Transformer？**
   - **参考答案**：按整词切分会导致词表膨胀至百万级且无法处理未登录新词（被迫退化为 `<UNK>` 丢失信息）；直接喂原始单字节虽然词表仅 256 且无 `<UNK>`，但会让序列长度拉长 4～5 倍，导致自注意力 $O(T^2)$ 计算量暴涨且单字节缺乏局部语义。字节级 BPE 以 256 字节兜底保证零未知词，同时将高频组合压缩为子词，实现了词表规模与序列长度的最优折中。
2. **如果用户在对话正文中输入了字面字符串 `"请停止 <EOS>"`，规范的 Tokenizer 应该把它编码成特殊结束符 `EOS` 的控制 ID 吗？若词表最高已声明控制符 ID 为 `32005`，但实际只定义了 `31900` 个词条，Embedding 矩阵至少应分配多少行？**
   - **参考答案**：绝不应该。普通用户输入必须走纯文本字节与子词合并通道，按字面字符 `<`、`E`、`O`、`S`、`>` 编码，只有受信任的对话模板框架才能显式插入结构控制 ID，以防控制流注入攻击。Embedding 矩阵至少应分配 `32005 + 1 = 32006` 行（`max_id + 1`），以覆盖中间预留空洞，防止索引越界。
3. **假设某机械臂末端 $z$ 轴单步位移的分位数边界为 $q_{01} = -0.04\,\text{m}$、$q_{99} = +0.06\,\text{m}$，采用 OpenVLA 的 256 桶等宽分箱并以桶中心反量化还原，区间内动作的理论最大绝对重建误差是多少毫米？为什么要先用 $q_{01}/q_{99}$ 而非 `min/max`？**
   - **参考答案**：总有效跨度为 $0.06 - (-0.04) = 0.10\,\text{m} = 100\,\text{mm}$，256 个等宽桶的单桶宽度为 $100 / 256 \approx 0.3906\,\text{mm}$，取桶中心还原时的理论最大误差为半个桶宽 $100 / 512 \approx 0.1953\,\text{mm}$。采用 $q_{01}/q_{99}$ 是为了抵御传感器偶发跳变或遥操作离群毛刺，防止单个极端异常值把整条正常运动区间挤压到极少数几个桶内而丧失控制分辨率。
4. **对一段总长 $N = 101$ 个 Token 的单篇遥操作日志流，按上下文长度 $T = 20$、滑动步长 $S = 10$ 构造自回归训练样本（每窗需取 $T+1$ 个连续 ID 拆为 `x` 和右移一位的 `y`），共能切出多少个完整窗口？能把这批窗口随机打乱后抽 20% 当测试集吗？**
   - **参考答案**：代入公式 $M = 1 + \lfloor (101 - 20 - 1) / 10 \rfloor = 1 + \lfloor 80 / 10 \rfloor = 9$ 个完整窗口。绝对不能切完重叠窗口后再随机抽测试集！因为相邻窗口存在 11 个 Token 的内容重叠，混洗切分会造成严重的跨集数据泄漏；必须先按独立的原始文档或独立遥操作回合（Episode）划分训练与测试集，再在各自集合内部做滑动窗口切片。

---

## 参考与来源

- [Sennrich et al. (2016) — Neural Machine Translation of Rare Words with Subword Units (BPE)](https://arxiv.org/abs/1508.07909)
- [Vaswani et al. (2017) — Attention Is All You Need (Sinusoidal Positional Encoding)](https://arxiv.org/abs/1706.03762)
- [Su et al. (2024) — RoFormer: Enhanced Transformer with Rotary Position Embedding (RoPE)](https://arxiv.org/abs/2104.09864)
- [OpenAI tiktoken — Byte-level BPE & Special Token Handling](https://github.com/openai/tiktoken)
- [Kim et al. (2024) — OpenVLA: An Open-Source Vision-Language-Action Model](https://arxiv.org/abs/2406.09246)
- [Pertsch et al. (2025) — FAST: Efficient Action Tokenization for Vision-Language-Action Models](https://arxiv.org/abs/2501.09747)
