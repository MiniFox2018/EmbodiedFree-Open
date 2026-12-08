# 14 · Transformer 推理与规模设计

> **学习目标**：从零推导现代 Transformer（含 GQA 与 SwiGLU）的精确参数量、单 Token 前向算力（约 $2N$ FLOPs）与预训练总算力（约 $6ND$ FLOPs）；算透 Chinchilla 计算最优缩放定律与现代端侧小模型“过度训练（Over-training）”的全生命周期权衡；掌握 Prefill/Decode 算术强度切换、KV Cache 显存公式、PagedAttention、FlashAttention 在线归约与无损投机采样；建立张量并行（TP）与流水线并行（PP）的空间切分直觉，并完成 Jetson Orin 机载 VLA 延迟屋顶线与动作块预算设计。

> **前置建议**：建议先掌握矩阵乘法与多头自注意力机制（参考[线性代数与矩阵微积分](../ai-foundations/01-线性代数与矩阵微积分.md)、[Attention 机制](../llm-foundations/03-Attention机制.md)与[Transformer 与 GPT 架构](../llm-foundations/04-Transformer与GPT架构.md)），并了解在线推理服务的基本概念（参考[03 · 推理与服务化](./03-推理与服务化.md)）。

---

## 1. 算清每一笔账：Transformer 参数量、前向 FLOPs 与训练 FLOPs

在大模型与具身智能工程中，“大概跑得动吧”是最昂贵的幻觉。买什么规格的显卡、选 `3B` 还是 `8B` 基座、机载推理能不能赶上 `20 Hz` 控制闭环，全都建立在三笔清清楚楚的基础算术账上：**参数量 $N$、前向浮点运算量（FLOPs）与训练总算力 $C$**。我们从最底层的矩阵乘法一步步手算推导。

### 1.1 为什么一次矩阵乘法需要 $2 \times m \times k \times n$ FLOPs？

在科学计算中，**1 FLOP（Floating-Point Operation）代表一次基本浮点运算（一次乘法或一次加法）**。考虑输入激活矩阵 $X \in \mathbb{R}^{m \times k}$ 与权重矩阵 $W \in \mathbb{R}^{k \times n}$ 相乘得到 $Y = X W \in \mathbb{R}^{m \times n}$。

拿一个极小维度亲手数一数：设 $m = 1$（代表 `1` 个 Token 的行向量 $x \in \mathbb{R}^{1 \times 3}$），权重 $W \in \mathbb{R}^{3 \times 2}$（共 $3 \times 2 = 6$ 个参数）。计算输出第 1 个分量 $y_1 = x_1 w_{11} + x_2 w_{21} + x_3 w_{31}$，需要 `3` 次乘法与 `2` 次加法（在硬件融合乘加指令 FMA `acc += x * w` 中统一计为 `3` 次乘法 + `3` 次累加 = `6` FLOPs）；计算 `2` 个输出分量共需 $2 \times 3 \times 2 = 12$ FLOPs。

推广至一般维度，矩阵乘法 $X_{m \times k} W_{k \times n}$ 的浮点运算量为：

$$\operatorname{FLOPs}_{\text{GEMM}}(m, k, n) = 2 m k n$$

当输入是**单个 Token**（$m = 1$）经过参数量为 $P = k \times n$ 的线性投影层时，所需运算量恰为 **$2P$ FLOPs**——直观记住一句话：**前向传播中，每个参与线性变换的模型权重都要与该 Token 做一次乘法和一次累加，因此每 1 个参数贡献 2 FLOPs！**

### 1.2 现代 Decoder-Only Transformer 参数量精算（GQA + SwiGLU）

以当前主流开源架构（如 Llama-3、Qwen-2.5 及 OpenVLA 语言主干）为例，设总层数为 $L$、隐藏层维度为 $d$、注意力查询头数为 $H_q$、键值头数为 $H_{\text{kv}}$（分组查询注意力 GQA 满足 $H_{\text{kv}} \le H_q$）、单头维度 $d_{\text{head}} = d / H_q$、键值总维度 $d_{\text{kv}} = H_{\text{kv}} d_{\text{head}}$，SwiGLU 前馈网络中间维度为 $d_{\text{ff}}$，词表大小为 $V$。我们逐块清点单层参数：

1. **分组查询注意力（GQA）四组投影矩阵**：
   - 查询投影 $W_Q \in \mathbb{R}^{d \times d}$ 与输出投影 $W_O \in \mathbb{R}^{d \times d}$：各占 $d^2$，合计 $2d^2$；
   - 键投影 $W_K \in \mathbb{R}^{d \times d_{\text{kv}}}$ 与值投影 $W_V \in \mathbb{R}^{d \times d_{\text{kv}}}$：各占 $d \cdot d_{\text{kv}}$，合计 $2 d d_{\text{kv}}$（当退化为标准多头注意力 MHA 即 $d_{\text{kv}} = d$ 时，四矩阵合计正好是经典的 $4d^2$）。
2. **SwiGLU 门控前馈网络（三矩阵结构）**：
   $$\operatorname{FFN}_{\text{SwiGLU}}(x) = \bigl(\operatorname{SiLU}(x W_{\text{gate}}) \odot (x W_{\text{up}})\bigr) W_{\text{down}}$$
   其中 $W_{\text{gate}}, W_{\text{up}} \in \mathbb{R}^{d \times d_{\text{ff}}}$，$W_{\text{down}} \in \mathbb{R}^{d_{\text{ff}} \times d}$，三块矩阵合计参数量为 **$3 d d_{\text{ff}}$**（切勿套用早期两矩阵 FFN 的 $2 d d_{\text{ff}}$ 旧公式！）。
3. **归一化与词嵌入**：每层两个 RMSNorm 缩放向量仅占 $2d$（相对 $d^2$ 可忽略）；输入词表嵌入与输出 LM Head（若不共享权重）合计占 $2 V d$。

汇总 $L$ 层，模型总参数量 $N$ 为：

$$N = L \bigl(2d^2 + 2 d d_{\text{kv}} + 3 d d_{\text{ff}} + 2d\bigr) + 2 V d$$

> **扩展辨析（稀疏混合专家 MoE 的“总参数”与“激活参数”）**：像 DeepSeek-V3 或 Qwen3-MoE 这类架构把每层的单个稠密 FFN 替换为 $E$ 个路由专家加 $S$ 个共享专家，每个 Token 仅由路由器（Router）挑出 Top-$k$ 个专家参与计算。此时**显存容量**必须装下全部 $(E + S)$ 个专家的**总参数 $N_{\text{total}}$**，但**单 Token 前向 FLOPs** 仅由实际参与计算的**激活参数 $N_{\text{active}}$** 决定！

### 1.3 从前向 $\approx 2N$ 到预训练 $\approx 6ND$ 的完整推导

把单个 Token 送入模型做一次前向传播，运算量由两部分组成：

- **所有线性投影层（权重与 Token 相乘）**：每个非输入嵌入参数乘加一次，耗时约 $2 N$ FLOPs；
- **序列间因果注意力交互（$Q K^\top$ 与 $\text{Attn} \cdot V$）**：在上下文长度为 $S$ 时，单层对 $S$ 个历史位置做点积与加权求和各需 $2 S d$，共 $L$ 层合计 **$4 L S d$ FLOPs**。

因此，单 Token 前向算力为 $\operatorname{FLOPs}_{\text{fwd}} \approx 2N + 4 L S d$。由于常见中短上下文（如 $S = 2048$）远小于模型宽度主导项（例如 $d = 4096, d_{\text{ff}} = 14336$ 时单层权重达 `2.18 亿`，而 $4 S d$ 仅约 `3355 万`），线性矩阵乘占据绝对大头，工程上普遍简记为**单 Token 前向算力 $\approx 2N$ FLOPs**（注：当 $S$ 飙升至 `32K–128K` 超长上下文时，$4 L S d$ 项不可再忽略！）。

那么**训练阶段**为什么是 **$6ND$**？设线性层前向为 $Y = X W$（耗费 $2P$ FLOPs），根据链式法则，反向传播必须算出两份梯度：

1. **对输入的梯度（向前一层继续传误差）**：$\frac{\partial \mathcal{L}}{\partial X} = \frac{\partial \mathcal{L}}{\partial Y} W^\top$，又是一次同规模矩阵乘，耗费 **$2P$ FLOPs**；
2. **对权重的梯度（供优化器更新参数）**：$\frac{\partial \mathcal{L}}{\partial W} = X^\top \frac{\partial \mathcal{L}}{\partial Y}$，同样耗费 **$2P$ FLOPs**。

于是单个训练 Token 经历“前向 $2N$ + 反向 $4N$”共计 **$6N$ FLOPs**！在包含 $D$ 个 Token 的语料上完成预训练，总浮点计算预算即为著名的黄金近似式：

$$C_{\text{train}} \approx 6 N D$$

（若训练时为节省显存开启第 15 章将详解的“全层激活重计算 Activation Checkpointing”，反向传播前需重跑一次前向 $2N$，总系数将由 $6ND$ 上升至约 $8ND$。）

### 1.4 纯 Python 实战：端侧 3B VLA 与云端 8B LLM 规模核算器

下面我们用纯 Python 核验两款极具代表性的模型配置——端侧 `3B` 具身基座与标准 `8B`（对标 Llama-3-8B 真实超参数）的精确参数量、FLOPs 与单 Token KV Cache 体积：

```python
from dataclasses import dataclass


@dataclass
class TransformerSpec:
    name: str
    layers: int
    d_model: int
    d_ff: int
    n_heads: int
    n_kv_heads: int
    vocab_size: int


def audit_transformer_scale(cfg: TransformerSpec, seq_len: int, train_tokens: float) -> None:
    d_head = cfg.d_model // cfg.n_heads
    d_kv = cfg.n_kv_heads * d_head

    # 1. 单层参数：Q/O 投影 (2*d^2) + K/V 投影 (2*d*d_kv) + SwiGLU 三矩阵 (3*d*d_ff) + 2 个 RMSNorm
    attn_params = 2 * (cfg.d_model ** 2) + 2 * cfg.d_model * d_kv
    ffn_params = 3 * cfg.d_model * cfg.d_ff
    norm_params = 2 * cfg.d_model
    non_emb_params = cfg.layers * (attn_params + ffn_params + norm_params)
    emb_params = 2 * cfg.vocab_size * cfg.d_model
    total_params = non_emb_params + emb_params

    # 2. 单 Token 前向 FLOPs = 线性投影 (2 * 参与乘法的权重数) + 注意力上下文项 (4 * L * S * d)
    linear_flops_per_tok = 2 * (non_emb_params - cfg.layers * norm_params + cfg.vocab_size * cfg.d_model)
    ctx_attn_flops_per_tok = 4 * cfg.layers * seq_len * cfg.d_model
    fwd_flops_per_tok = linear_flops_per_tok + ctx_attn_flops_per_tok

    # 3. 训练总算力近似 6ND；BF16 KV Cache 单 Token 字节数 = 2(K和V) * L * H_kv * d_head * 2(字节)
    train_flops_6nd = 6.0 * total_params * train_tokens
    kv_bytes_per_tok = 2 * cfg.layers * cfg.n_kv_heads * d_head * 2

    print(f"=== {cfg.name} ===")
    print(f"总参数量 N: {total_params / 1e9:.3f} B (非词表主干: {non_emb_params / 1e9:.3f} B)")
    print(f"单 Token 前向 FLOPs: {fwd_flops_per_tok / 1e9:.2f} GFLOPs | 比值 FLOPs/N = {fwd_flops_per_tok / total_params:.2f}")
    print(f"训练 {train_tokens / 1e12:.1f}T Token 总算力 (6ND): {train_flops_6nd:.2e} FLOPs")
    print(f"BF16 KV Cache: {kv_bytes_per_tok / 1024:.1f} KiB/token | {seq_len} 上下文共 {kv_bytes_per_tok * seq_len / (1024**2):.1f} MiB")


vla_3b = TransformerSpec("EdgeVLA-3B (GQA+SwiGLU)", layers=28, d_model=3072, d_ff=8192, n_heads=24, n_kv_heads=8, vocab_size=32000)
llm_8b = TransformerSpec("ServerLLM-8B (GQA+SwiGLU)", layers=32, d_model=4096, d_ff=14336, n_heads=32, n_kv_heads=8, vocab_size=128256)

audit_transformer_scale(vla_3b, seq_len=2048, train_tokens=9e12)
audit_transformer_scale(llm_8b, seq_len=8192, train_tokens=15e12)
```

运行输出：

```text
=== EdgeVLA-3B (GQA+SwiGLU) ===
总参数量 N: 3.015 B (非词表主干: 2.819 B)
单 Token 前向 FLOPs: 6.54 GFLOPs | 比值 FLOPs/N = 2.17
训练 9.0T Token 总算力 (6ND): 1.63e+23 FLOPs
BF16 KV Cache: 112.0 KiB/token | 2048 上下文共 224.0 MiB
=== ServerLLM-8B (GQA+SwiGLU) ===
总参数量 N: 8.030 B (非词表主干: 6.980 B)
单 Token 前向 FLOPs: 19.30 GFLOPs | 比值 FLOPs/N = 2.40
训练 15.0T Token 总算力 (6ND): 7.23e+23 FLOPs
BF16 KV Cache: 128.0 KiB/token | 8192 上下文共 1024.0 MiB
```

看到 `ServerLLM-8B` 算出的 `8.030 B` 总参数与 `128.0 KiB/token` 缓存体积了吗？这与业界发布的 Llama-3-8B 官方参数分毫不差！同时请留意上一小节强调的细节：计算 `llm_8b` 时，若误把查询头数 `n_heads=32` 代入 KV Cache 公式而忘了 GQA 的 `n_kv_heads=8`，缓存估算就会凭空夸大 `4` 倍（误算成 `4 GiB`）。

---

## 2. 缩放定律演进：Chinchilla 计算最优与推理最优“过度训练”

### 2.1 Chinchilla 计算最优缩放定律讲了什么？

手握一笔固定的预训练超算预算 $C = 6ND$（比如租用一千张 GPU 跑一个月），我们究竟该造一个“大而没读多少书”的 `70B` 模型，还是造一个“中等体型但博览群书”的 `20B` 模型？

DeepMind 在著名的 **Chinchilla 论文（Hoffmann et al., 2022）** 中，将交叉熵验证损失建模为模型规模 $N$ 与训练数据量 $D$ 的幂律分解：

$$L(N, D) = E + \frac{A}{N^\alpha} + \frac{B}{D^\beta}$$

式中的三项各有清晰的物理含义：

- **$E$（不可约熵下界）**：自然语言本身固有的随机性与信息熵，即便拥有无穷大模型与无穷多数据也无法消除；
- **$A / N^\alpha$（模型容量逼近误差）**：有限参数网络无法完美表达真实分布带来的欠拟合残差；
- **$B / D^\beta$（有限样本估计误差）**：训练见过的 Token 数量不足带来的泛化差距。

将预算约束 $D = \frac{C}{6N}$ 代入上式并对 $N$ 求导令导数为零，即可解出**仅考虑预训练成本时的计算最优分配 $(N^*, D^*)$**：

$$N^*(C) = \left[\frac{\alpha A}{\beta B} \left(\frac{C}{6}\right)^\beta\right]^{\frac{1}{\alpha + \beta}}, \qquad D^*(C) = \frac{C}{6 N^*(C)}$$

在 Chinchilla 的多组实验拟合中，$\alpha$ 与 $\beta$ 均接近 $0.5$（例如其参数化拟合给出 $\alpha \approx 0.34, \beta \approx 0.28$，而等算力曲线法给出 $\alpha \approx 0.50, \beta \approx 0.50$），由此导出了广为人知的 **Chinchilla 经验法则：预训练计算最优时，模型参数量 $N$ 与训练 Token 数 $D$ 应大致等比例扩张，每个参数大约配比 `20` 个训练 Token（例如 `7B` 模型只训约 `140B` Token）**。

### 2.2 认知跃迁：为什么现代 3B/7B 小模型却要塞入 10T–15T Token“过度训练”？

细心的同学马上会发现一个巨大反差：按照 Chinchilla 定律，`8B` 模型训 `160B` Token 就最划算了；为什么上文 `ServerLLM-8B`（Llama-3-8B）竟然足足喂了 **`15T`（15,000B）Token**——超过 Chinchilla 比例近 **100 倍**？为什么具身智能青睐的 Qwen-2.5-3B、Gemma-2-2B 也全都在数万亿至十余万亿 Token 上拼命“过度训练（Over-training）”？

用工业制造打个比方你就秒懂了：**Chinchilla 只算了“开模具的研发费”，却完全没算“模具造好后注塑一亿个零件的单件材料费”！**

一个开源基座模型或机载机器人大脑，预训练只发生**一次**（在云端超算中心由几千张显卡分摊），但训练完成后，它将被下载部署到成千上万台服务器与移动机器人上，累计生成 $D_{\text{infer}}$ 个推理 Token！把训练与部署合起来，**全生命周期总算力账单**是：

$$C_{\text{lifecycle}}(N, D_{\text{train}}) = \underbrace{6 N D_{\text{train}}}_{\text{一次性预训练算力}} + \underbrace{2 N D_{\text{infer}}}_{\text{全网累计推理算力}}$$

看清第二项 $2 N D_{\text{infer}}$！为了达到同样的目标精度 $L_{\text{target}}$，如果我们咬牙在预训练阶段多砸几倍算力，把 `10T` 高质量 Token 死死浓缩进一个精悍的 **`3B`–`4B` 小模型**里：

1. **云端侧**：虽然一次性开模费（$6 N D_{\text{train}}$）变贵了，但当 $D_{\text{infer}}$ 高达数十万亿 Token 时，每次推理省下的 $2 \Delta N$ 算力会把多花的训练费成倍赚回来！
2. **机载边缘侧（具身智能决定性优势！）**：机器狗或人形机器人背负的机载计算盒（如 NVIDIA Jetson AGX Orin）显存容量锁死在 `32–64 GB`、功耗锁死在 `40–60 W`、LPDDR5 内存带宽仅约 `200 GB/s`。`16B` 模型在机载端连实时闭环都跑不进，而经过万亿 Token 过度训练淬炼出的 `3B` 模型，具备媲美早期 `13B–30B` 模型的视觉语义理解力，却只占一半不到的带宽与延迟！

### 2.3 NumPy 实战：Chinchilla 训练最优 vs 全生命周期推理最优求解

下面我们用 NumPy 沿同一条等损失曲线（保证模型最终损失 $L$ 完全相同！），定量对比“只管预训练省钱”与“兼顾 10,000 台机载终端累计 50T 推理 Token”两种视角下的最优模型尺寸：

```python
import numpy as np

# Chinchilla 参数化损失拟合常数 (Hoffmann et al., 2022)
E, A, B = 1.69, 406.4, 410.7
ALPHA, BETA = 0.34, 0.28


def chinchilla_loss(n_params: np.ndarray | float, d_tokens: np.ndarray | float) -> np.ndarray | float:
    return E + A / (n_params ** ALPHA) + B / (d_tokens ** BETA)


def chinchilla_compute_optimal(c_flops: float) -> tuple[float, float]:
    """给定纯预训练预算 C = 6ND，解析求解使损失最小的 (N*, D*)。"""
    n_star = ((ALPHA * A) / (BETA * B) * ((c_flops / 6.0) ** BETA)) ** (1.0 / (ALPHA + BETA))
    d_star = c_flops / (6.0 * n_star)
    return n_star, d_star


c_budget = 1.2e23
n_opt, d_opt = chinchilla_compute_optimal(c_budget)
target_loss = float(chinchilla_loss(n_opt, d_opt))
print(f"[Chinchilla 训练最优] N*={n_opt/1e9:.2f}B, D*={d_opt/1e9:.0f}B ({d_opt/n_opt:.1f} tok/param) | Loss={target_loss:.4f}")

# 锁定完全相同的目标损失 target_loss，纳入 50T 推理负载最小化全周期总算力
d_infer_fleet = 50e12
n_candidates = np.linspace(3.0e9, 35.0e9, 5000)
rem = target_loss - E - A / (n_candidates ** ALPHA)
valid = rem > 0
n_cand = n_candidates[valid]
d_train_needed = (B / rem[valid]) ** (1.0 / BETA)

c_lifecycle = 6.0 * n_cand * d_train_needed + 2.0 * n_cand * d_infer_fleet
idx = int(np.argmin(c_lifecycle))
n_life, d_life = n_cand[idx], d_train_needed[idx]
c_chinchilla_total = 6.0 * n_opt * d_opt + 2.0 * n_opt * d_infer_fleet

print(f"[全生命周期推理最优] N_life={n_life/1e9:.2f}B, D_train={d_life/1e12:.2f}T ({d_life/n_life:.0f} tok/param)")
print(f"单步端侧推理算力与带宽降幅: {(1.0 - n_life / n_opt) * 100:.1f}% | 全周期总算力节省: {(1.0 - c_lifecycle[idx] / c_chinchilla_total) * 100:.1f}%")
```

运行输出：

```text
[Chinchilla 训练最优] N*=15.85B, D*=1262B (79.6 tok/param) | Loss=1.9963
[全生命周期推理最优] N_life=4.54B, D_train=9.76T (2148 tok/param)
单步端侧推理算力与带宽降幅: 71.3% | 全周期总算力节省: 57.8%
```

（注：细看第 1 行，在 $\alpha = 0.34 > \beta = 0.28$ 的参数化公式下，纯训练最优比例随预算 $C^{(\alpha - \beta)/(\alpha + \beta)}$ 温和上移至 `79.6`，并非死板的常数 `20`。）更震撼的是第 2 行：一旦把规模化部署计入账本，最优参数量立刻从 `15.85B` 压缩到 **`4.54B`**，数据配比飙升至 **`2148` tok/param**，端侧每次推理直接砍掉 **`71.3%`** 的延迟与带宽开销！这就是现代端侧小钢炮模型崛起背后的硬核经济学。

---

## 3. 推理解码内核：Prefill/Decode 瓶颈、KV Cache、FlashAttention 与投机采样

### 3.1 屋顶线视角：Prefill“一口气读题” vs Decode“逐字挤牙膏”

Transformer 一次完整的生成请求，在底层硬件上会经历性格迥异的两个阶段：

```text
阶段 1 · Prefill (预填充：并行读入全部 S 个输入 Token)
  激活 X:[S, d]  x  权重 W:[d, d]  ===>  大型矩阵乘矩阵 (GEMM)
  搬运 1 次权重，复用于 S 个 Token！算术强度 ~ 2*S FLOPs/FP16元素 ---> 【算力受限 Compute-Bound】

阶段 2 · Decode  (自回归解码：每次只基于缓存生成 1 个新 Token)
  激活 x:[1, d]  x  权重 W:[d, d]  ===>  瘦长矩阵乘向量 (GEMV)
  每吐 1 个词，都要把数 GB 权重从显存重搬一遍！算术强度 ~ 1 FLOP/Byte ---> 【带宽受限 Memory-Bound】
```

用考试打比方：**Prefill 是一目十行同时读完一整页题干**，$S$ 个输入 Token 拼成大矩阵一次性扫过 GPU Tensor Core，瓶颈在于芯片每秒能算多少次乘法（峰值 TFLOPs）；而单并发 **Decode 则是握着笔一个字一个字往外挤答案**——因为第 $t+1$ 个词依赖第 $t$ 个词的采样结果，GPU 被迫每生成一个 Token 就把整座模型的全部权重和历史键值缓存从高带宽显存（HBM / LPDDR5）完整搬运一遍，此时昂贵的算力单元绝大部分时间都在苦等显存总线喂数据！

### 3.2 KV Cache 精确显存公式与 PagedAttention 分页共享

在因果自注意力中，旧位置的键向量 $K$ 和值向量 $V$ 一旦算出就永远不会被未来 Token 改变。把它们存进显存（即 **KV Cache**），Decode 阶段每次就只需计算最新 `1` 个 Token 的查询向量 $q_t$ 与历史缓存交互，将生成 $n$ 个 Token 的注意力总复杂度从反复重算前缀的 $O(n^3)$ 降至 $O(n^2)$。

一份标准未压缩 KV Cache 占用的精确字节数为：

$$\text{Bytes}_{\text{KV}} = 2 \times B \times L \times S \times H_{\text{kv}} \times d_{\text{head}} \times b_{\text{dtype}}$$

其中最前面的 `2` 代表 $K$ 和 $V$ 两张表，$B$ 为并发批大小，$L$ 为层数，$S$ 为缓存序列长度，**$H_{\text{kv}}$ 为键值头数**，$d_{\text{head}}$ 为单头维度，$b_{\text{dtype}}$ 为单元素字节数（FP16/BF16 取 `2`，FP8/INT8 取 `1`）。

早期框架为每条请求按最大上下文 `max_model_len` 预先划拨一整块连续显存，导致严重的内部留白与外部碎片。**PagedAttention（vLLM）** 借鉴操作系统虚拟内存分页思想，把 KV 池切成固定大小（如每块 `16` 个 Token）的物理块（Block），通过块表将逻辑位置按需映射到非连续物理块，并利用**引用计数（Reference Counting）与写时复制（Copy-on-Write）**让多条请求零拷贝共享相同的 System Prompt 前缀（SGLang 进一步用 RadixAttention 基数树自动维护跨请求前缀复用；注意完整命中时通常最多复用 `num_tokens - 1` 个位置，保留末位 Token 前向计算以产出首步预测 Logits）。

下面我们用 40 行纯 Python 写一个微缩版物理块池，亲眼看看两条并发请求如何零拷贝共享已填满的前缀块，又如何在续写未满尾块时自动触发**写时复制（COW）**互不污染：

```python
class PagedKVPool:
    """微缩版 PagedAttention 物理块池：演示按块分配、前缀共享与写时复制 (COW)。"""
    def __init__(self, block_size: int = 4, num_blocks: int = 8):
        self.block_size = block_size
        self.free_ids = list(range(num_blocks - 1, -1, -1))
        self.blocks: dict[int, list[int]] = {}
        self.ref_counts: dict[int, int] = {}
        self.page_tables: dict[str, list[int]] = {}

    def _alloc(self, init_tokens: list[int] | None = None) -> int:
        bid = self.free_ids.pop()
        self.blocks[bid] = list(init_tokens) if init_tokens else []
        self.ref_counts[bid] = 1
        return bid

    def create_seq(self, req_id: str, prompt_tokens: list[int]) -> None:
        self.page_tables[req_id] = []
        for tok in prompt_tokens:
            self.append_token(req_id, tok)

    def fork_prefix(self, src_req: str, dst_req: str) -> None:
        """零拷贝共享前缀：仅复制块表索引并将物理块引用计数 +1。"""
        self.page_tables[dst_req] = self.page_tables[src_req].copy()
        for bid in self.page_tables[dst_req]:
            self.ref_counts[bid] += 1

    def append_token(self, req_id: str, tok: int) -> None:
        table = self.page_tables[req_id]
        if not table or len(self.blocks[table[-1]]) == self.block_size:
            table.append(self._alloc([tok]))
            return
        tail = table[-1]
        if self.ref_counts[tail] > 1:
            new_bid = self._alloc(self.blocks[tail])
            self.ref_counts[tail] -= 1
            table[-1] = new_bid
            tail = new_bid
        self.blocks[tail].append(tok)


pool = PagedKVPool(block_size=4, num_blocks=8)
pool.create_seq("req_A", [10, 11, 12, 13, 14, 15])
pool.fork_prefix("req_A", "req_B")
print(f"Fork 后物理块引用计数: {pool.ref_counts} | 剩余空闲块数: {len(pool.free_ids)}")

pool.append_token("req_B", 99)
print(f"req_B 续写后块表: A={pool.page_tables['req_A']}, B={pool.page_tables['req_B']}")
print(f"COW 后物理块内容: block1={pool.blocks[1]}, block2={pool.blocks[2]} | 引用计数={pool.ref_counts}")
```

运行输出：

```text
Fork 后物理块引用计数: {0: 2, 1: 2} | 剩余空闲块数: 6
req_B 续写后块表: A=[0, 1], B=[0, 2]
COW 后物理块内容: block1=[14, 15], block2=[14, 15, 99] | 引用计数={0: 2, 1: 1, 2: 1}
```

### 3.3 FlashAttention 与无损投机采样（Speculative Decoding）

面对长序列与带宽墙，现代推理引擎还有两把核心利刃：

1. **FlashAttention（片上分块与在线 Softmax）**：标准注意力先把 $S \times S$ 分数矩阵写回慢速 HBM 显存、再读回来算 Softmax，引发海量显存读写。FlashAttention 在高速片上 SRAM 内对键值分块循环，动态维护当前最大值 $m$、指数和 $l$ 与加权输出 $u$。每读入新块取得新上界 $m' = \max(m, m_{\text{block}})$ 时，用重标定因子 $\alpha = \exp(m - m')$ 修正旧累加量：
   $$l' = \alpha l + \sum_j e^{s_j - m'}, \qquad u' = \alpha u + \sum_j e^{s_j - m'} v_j$$
   遍历完毕输出 $u' / l'$。它在**不损失任何数学精度（非近似注意力！）**的前提下，彻底消除了 $S \times S$ 中间矩阵的 HBM 往返。
2. **无损投机采样（Speculative Decoding）**：既然 Decode 搬一次大模型权重只算 `1` 个词太亏，不如让一个极轻量的草稿模型（Draft $q$，或 EAGLE 特征预测头）先飞速连猜 $K$ 个候选词，再把这 $K$ 个词拼成一串交给目标大模型（Target $p$）**只搬一次权重并行算出全部验证分布**！对第 $i$ 个草稿词 $y_i \sim q_i$，以概率 $\min\bigl(1, \frac{p_i(y_i)}{q_i(y_i)}\bigr)$ 接受；一旦在某步被拒绝，立即丢弃其后所有草稿、将大模型 KV Cache **精确裁剪回滚**到已接受长度，并从残差分布 $r(x) \propto \max(p_i(x) - q_i(x), 0)$ 中补抽一个修正词。由于：
   $$q(x) \min\!\left(1, \frac{p(x)}{q(x)}\right) + \Bigl(1 - \sum_u \min(p(u), q(u))\Bigr) \frac{\max(p(x) - q(x), 0)}{\sum_u \max(p(u) - q(u), 0)} = \min(p(x), q(x)) + \max(p(x) - q(x), 0) = p(x)$$
   合成输出在数学上与直接从原大模型 $p(x)$ 逐词采样 **100% 同分布无损**！若全部 $K$ 个草稿均通过，还能顺带从目标模型末端分布白赚 `1` 个 Bonus Token（单轮独立同接受率 $\alpha$ 下期望产出为几何级数 $\sum_{j=0}^{K} \alpha^j = \frac{1 - \alpha^{K+1}}{1 - \alpha}$，而非错误直觉的 $1 + K\alpha$）。

### 3.4 NumPy 实战：GQA 增量 KV 缓存等价性与投机回滚验证

下面我们用纯 NumPy 手写一个分组查询注意力（GQA）解码层，一次验证三件硬核契约：（1）逐词增量 KV Cache 与全序列一次性前向在浮点精度内完全等价；（2）注意新输入长度为 $t$、旧缓存长为 $s$ 时，因果掩码必须比较绝对位置 `k_pos <= q_pos`（切忌画成左上角下三角导致新词看不见历史缓存！）；（3）投机草稿被拒裁剪缓存后与重算完全一致，且残差修正恒等式严格恢复目标分布 $p$：

```python
import numpy as np

rng = np.random.default_rng(42)
D, H_Q, H_KV = 8, 4, 2
D_HEAD = D // H_Q
WQ = rng.normal(0, 0.3, size=(D, D))
WK = rng.normal(0, 0.3, size=(D, H_KV * D_HEAD))
WV = rng.normal(0, 0.3, size=(D, H_KV * D_HEAD))
WO = rng.normal(0, 0.3, size=(D, D))


def gqa_step(x_seq: np.ndarray, past_kv: tuple[np.ndarray, np.ndarray] | None = None):
    """单层 GQA 因果注意力：同时支持全序列 Prefill、单步 Decode 与多步投机并行校验。"""
    t_new = x_seq.shape[0]
    q = (x_seq @ WQ).reshape(t_new, H_Q, D_HEAD).transpose(1, 0, 2)
    k = (x_seq @ WK).reshape(t_new, H_KV, D_HEAD).transpose(1, 0, 2)
    v = (x_seq @ WV).reshape(t_new, H_KV, D_HEAD).transpose(1, 0, 2)

    s_past = 0 if past_kv is None else past_kv[0].shape[1]
    if past_kv is not None:
        k = np.concatenate([past_kv[0], k], axis=1)
        v = np.concatenate([past_kv[1], v], axis=1)

    k_rep = np.repeat(k, H_Q // H_KV, axis=0)
    v_rep = np.repeat(v, H_Q // H_KV, axis=0)

    # 核心契约：按绝对位置 [s_past .. s_past+t_new-1] 构造因果掩码
    q_pos = np.arange(s_past, s_past + t_new)[:, None]
    k_pos = np.arange(s_past + t_new)[None, :]
    scores = (q @ k_rep.transpose(0, 2, 1)) / np.sqrt(D_HEAD)
    scores = np.where(k_pos <= q_pos, scores, -np.inf)

    weights = np.exp(scores - np.max(scores, axis=-1, keepdims=True))
    weights /= np.sum(weights, axis=-1, keepdims=True)
    out = (weights @ v_rep).transpose(1, 0, 2).reshape(t_new, D) @ WO
    return x_seq + out, (k, v)


tokens_emb = rng.normal(size=(10, D))
full_out, _ = gqa_step(tokens_emb)

cache = None
inc_outs = []
for t in range(10):
    step_out, cache = gqa_step(tokens_emb[t:t + 1], cache)
    inc_outs.append(step_out)
max_diff = float(np.max(np.abs(np.vstack(inc_outs) - full_out)))

# 模拟投机解码：前缀长 6，提出 4 个草稿，第 3 个草稿被拒 -> 裁剪 KV 回长度 8 并送入修正词
cropped_kv = (cache[0][:, :8].copy(), cache[1][:, :8].copy())
corr_tok = rng.normal(size=(1, D))
rollback_out, _ = gqa_step(corr_tok, cropped_kv)
recompute_out, _ = gqa_step(np.vstack([tokens_emb[:8], corr_tok]))
rollback_diff = float(np.max(np.abs(rollback_out - recompute_out[-1:])))

p = np.array([0.65, 0.25, 0.10])
q = np.array([0.30, 0.55, 0.15])
accepted_mass = np.minimum(p, q)
reject_prob = 1.0 - float(np.sum(accepted_mass))
residual_dist = np.maximum(p - q, 0.0) / reject_prob
recovered_p = accepted_mass + reject_prob * residual_dist

print(f"增量 KV Cache 与全序列最大绝对误差: {max_diff:.2e}")
print(f"投机拒绝裁剪 KV 后与重算最大误差:   {rollback_diff:.2e}")
print(f"投机接受率={1.0 - reject_prob:.2f} | 合成边缘分布={np.round(recovered_p, 4).tolist()} (精确等于 p={p.tolist()})")
```

运行输出：

```text
增量 KV Cache 与全序列最大绝对误差: 2.22e-16
投机拒绝裁剪 KV 后与重算最大误差:   0.00e+00
投机接受率=0.65 | 合成边缘分布=[0.65, 0.25, 0.1] (精确等于 p=[0.65, 0.25, 0.1])
```

---

## 4. 规模化切分直觉：张量并行（TP）、流水线并行（PP）与服务吞吐指标

当单块 GPU 显存装不下 `70B` 大模型，或单卡带宽喂不饱严格的低延迟要求时，我们需要把模型切分到多张卡上协同推理（底层训练并行亦可互参[计算性能与并行训练](../ai-foundations/深度学习专题/06-计算性能与并行训练.md)）。理解 **张量并行（Tensor Parallelism, TP）** 与 **流水线并行（Pipeline Parallelism, PP）** 的关键，在于看清“沿着哪根轴下刀”：

```text
【张量并行 TP = 2：把“同一层矩阵”劈成两半，双卡同时算同一层！】
                [W1_左] --GeLU--> [W2_上] \
  输入 X ----->                            (+) All-Reduce 求和 ---> 本层输出 Y
                [W1_右] --GeLU--> [W2_下] /
  特点：两张卡同时搬运各自半份权重 -> 单请求延迟直接减半！但每层需 2 次高速 NVLink 同步。

【流水线并行 PP = 2：按“层号顺序”分段接力，卡 0 算完上半身传给卡 1！】
  输入 X ---> [GPU 0: 第 1..16 层] --(仅传激活张量)--> [GPU 1: 第 17..32 层] ---> 输出 Y
  特点：卡间通信极小（普通 PCIe/以太网即可），可塞下超大模型并提高多批吞吐，但不缩短单请求延迟！
```

经典 Megatron-LM 式张量并行采用绝妙的**“先按列切（Column Parallel）、再按行切（Row Parallel）”**组合：第一层矩阵竖着切成 $W_1 = [W_{1,1}, W_{1,2}]$，两张卡各自算出半宽特征并独立通过非线性激活函数（中途零通信！）；第二层矩阵横着切成 $W_2 = \begin{bmatrix} W_{2,1} \\ W_{2,2} \end{bmatrix}$，两张卡算出同维部分和后仅在层末做一次 `All-Reduce` 相加。汇总多卡并行策略与核心服务指标如下：

| 切分维度 | 切分对象 | 互联带宽要求 | 对单请求延迟（TPOT）的影响 | 典型适用场景 |
| :--- | :--- | :--- | :--- | :--- |
| **数据并行（DP）** | 复制完整模型，切分不同请求 | 低（推理期无卡间同步） | 不变（线性扩展总并发 QPS） | 单卡装得下模型时的横向扩容首选 |
| **张量并行（TP）** | 层内权重矩阵按列/行分片 | **极高**（每层 `All-Reduce`，需同机 NVLink） | **显著降低**（聚合多卡显存带宽） | 单机 2/4/8 卡加速 `30B–70B` 低延迟解码 |
| **流水线并行（PP）** | 按网络深度层段切分 | 中低（仅在阶段边界传激活值） | 不降反略增（存在串行接力与微批气泡） | 跨多台机器装载百亿/千亿级超大权重 |
| **专家并行（EP）** | MoE 不同专家驻留不同设备 | 高（需 `All-to-All` 分派与归并 Token） | 取决于最忙专家负载与跨卡通信 | 大规模稀疏 MoE 集群高吞吐服务 |

在验收线上推理服务时（衔接[06 · 评测与实验管理](./06-评测与实验管理.md)），切忌只汇报笼统的“平均耗时”，必须严格区分四把标尺：

- **TTFT（Time To First Token，首字延迟）**：从请求发出到收到第一个非空输出 Token 的耗时，反映排队 + Prefill 算力效率；
- **TPOT / ITL（Time Per Output Token / Inter-Token Latency，逐字间隔）**：后续相邻 Token 到达时间差，反映 Decode 显存带宽与连续批处理（Chunked Prefill 防阻塞）质量；
- **联合合格吞吐（Goodput）**：每秒**同时满足** `TTFT`、`TPOT` 与质量契约的请求数。注意概率陷阱：若三项指标各自达标率均为 `99%`，但违约请求互不重叠，联合达标率就会跌至 `1 - 3 × 1% = 97%`！

---

## 5. 具身智能实战：Jetson Orin 机载 VLA 延迟屋顶线与动作块预算

### 5.1 为什么 7B 自回归 VLA 直接搬上机器人会卡成“慢动作幻灯片”？

让我们把本章所有的公式拿进真实机器人机舱算一笔生死账！

假设我们在一台搭载 **NVIDIA Jetson AGX Orin（64 GB）** 边缘计算盒的移动操作机器人上部署视觉-语言-动作大模型（VLA，详见[VLA 基础模型：π₀ 与 OpenVLA](../embodied-core/15-VLA-Foundation-Models-OpenVLA-Pi0-RTC.md)）。除去操作系统后台开销，假设机载稠密 FP16 实效峰值算力约为 `85 TFLOPs`，LPDDR5 实效显存带宽约为 `170 GB/s`。

**方案 A（照搬 7B FP16 串行自回归 VLA，如早期未优化的离散动作分词架构）**：
1. 机器人装有主视角与腕部双相机，每帧画面经视觉编码器化成 $2 \times 256 = 512$ 个视觉 Token，外加 `48` 个语言指令 Token（共 `560` 个输入 Token）；
2. `7B` FP16 权重占 `14.0 GB`。Prefill 阶段需计算 $2 \times 7 \times 10^9 \times 560 = 7.84 \times 10^{12}$ FLOPs，耗时约 `92.2 ms`；
3. 更要命的是 **Decode 阶段**：机械臂有 `7` 个自由度（$\Delta x, \Delta y, \Delta z, \Delta r, \Delta p, \Delta y, \text{gripper}$），若按自回归方式逐个生成 `7` 枚动作 Token，每吐 `1` 枚 Token 都要把 `14.0 GB` 权重从 `170 GB/s` 的内存里完整搬运一遍，单步耗时至少 $14.0 / 170 \approx 82.4\,\text{ms}$，串行 `7` 步就要 **`576.5 ms`**！加上 Prefill 全程高达 **`668.7 ms`（仅 `1.5 Hz`）**——机械臂伸到半空要愣神大半秒才能动一下，根本无法抓稳移动物体！

**方案 B（现代具身规模设计三连击，对标 $\pi_0$ / OpenVLA-OFT 演进方向）**：
1. **推理最优过度训练小基座**：选用万亿 Token 充分训练的 `3B` 紧凑基座（FP16 权重降至 `6.0 GB`）；
2. **指令前缀 KV 缓存**：任务期间自然语言指令不变，其 KV Cache 常驻显存，每帧只需 Prefill 新鲜到达的 `512` 个双目视觉 Token（耗时骤降至 `36.1 ms`）；
3. **并行动作块解码（Action Chunking / Flow Matching）**：摒弃逐自由度串行挤牙膏，在单次解码前向中并行输出未来 $H = 16$ 步的完整动作块（参见[模仿学习：ACT 与扩散策略](../embodied-core/14-Visuomotor-Imitation-ACT-and-Diffusion.md)）！

### 5.2 纯 Python 实战：机载 VLA 屋顶线（Roofline）延迟与控制吞吐仿真器

运行下面的屋顶线模型代码，亲眼见证两套架构在机载边缘算力上的代际鸿沟：

```python
def evaluate_vla_on_orin(
    name: str,
    params_b: float,
    bytes_per_param: float,
    prefill_new_tokens: int,
    decode_steps: int,
    action_horizon: int,
    peak_tflops: float = 85.0,
    mem_bw_gbs: float = 170.0,
) -> None:
    n_params = params_b * 1e9
    weight_bytes = n_params * bytes_per_param

    # 屋顶线模型：阶段耗时由“计算耗时”与“权重搬运耗时”中的瓶颈上界决定
    prefill_flops = 2.0 * n_params * prefill_new_tokens
    t_prefill_sec = max(prefill_flops / (peak_tflops * 1e12), weight_bytes / (mem_bw_gbs * 1e9))

    t_per_decode_sec = max((2.0 * n_params) / (peak_tflops * 1e12), weight_bytes / (mem_bw_gbs * 1e9))
    t_decode_total_sec = decode_steps * t_per_decode_sec

    total_ms = (t_prefill_sec + t_decode_total_sec) * 1000.0
    infer_hz = 1000.0 / total_ms
    effective_ctrl_hz = infer_hz * action_horizon

    print(f"[{name}]")
    print(f"  权重体积: {weight_bytes / 1e9:.2f} GB | Prefill: {t_prefill_sec*1000:.1f} ms | Decode({decode_steps}步): {t_decode_total_sec*1000:.1f} ms")
    print(f"  端到端单轮耗时: {total_ms:.1f} ms ({infer_hz:.2f} Hz) | 等效关节控制吞吐: {effective_ctrl_hz:.1f} Hz")


evaluate_vla_on_orin(
    "方案 A: 7B-FP16 串行自回归 VLA",
    params_b=7.0, bytes_per_param=2.0, prefill_new_tokens=560, decode_steps=7, action_horizon=1,
)
evaluate_vla_on_orin(
    "方案 B: 3B-FP16 过度训练 + 前缀缓存 + 并行动作块 VLA",
    params_b=3.0, bytes_per_param=2.0, prefill_new_tokens=512, decode_steps=1, action_horizon=16,
)
```

运行输出：

```text
[方案 A: 7B-FP16 串行自回归 VLA]
  权重体积: 14.00 GB | Prefill: 92.2 ms | Decode(7步): 576.5 ms
  端到端单轮耗时: 668.7 ms (1.50 Hz) | 等效关节控制吞吐: 1.5 Hz
[方案 B: 3B-FP16 过度训练 + 前缀缓存 + 并行动作块 VLA]
  权重体积: 6.00 GB | Prefill: 36.1 ms | Decode(1步): 35.3 ms
  端到端单轮耗时: 71.4 ms (14.00 Hz) | 等效关节控制吞吐: 224.0 Hz
```

端到端推理耗时从 `668.7 ms` 锐减至 **`71.4 ms`（`14.0 Hz` 模型刷新率）**，配合 `16` 步动作块插值执行，等效关节指令供给高达 **`224.0 Hz`**，稳稳驱动敏捷丝滑的闭环抓取！而如果我们还想把那 `35.3 ms` 的带宽搬运耗时再砍一半呢？答案就是把 `2 Byte` 的 FP16 权重压缩成低位宽整数——这正是下一章[15 · 训练资源与数值量化实现](./15-训练资源与数值量化实现.md)的主场！

---

## 6. 具身连接点：从本章通往机器人技术栈

- **并行动作块（Action Chunking）与流匹配策略**：本章揭示了串行自回归解码在边缘带宽下的瓶颈，深入理解 ACT 与 $\pi_0$ 如何一次生成未来数十步平滑轨迹，请衔接[模仿学习：ACT 与扩散策略](../embodied-core/14-Visuomotor-Imitation-ACT-and-Diffusion.md)与[VLA 基础模型：π₀ 与 OpenVLA](../embodied-core/15-VLA-Foundation-Models-OpenVLA-Pi0-RTC.md)。
- **投机解码与语法状态同步回滚**：当高层具身规划器同时启用[13 · 结构化输出与对话状态](./13-结构化输出与对话状态.md)中的受限解码与本章的投机采样时，被拒草稿必须同步回滚 KV Cache 与语法状态机。
- **低位宽量化突破机载内存带宽墙**：单并发 Decode 耗时与权重字节数成正比，下一章[15 · 训练资源与数值量化实现](./15-训练资源与数值量化实现.md)将手把手实现 INT8/INT4 分组量化，把机载带宽瓶颈再压缩 2–3.5 倍。

---

## 7. 常见误区

- **误以为“FLOPs 越少，推理延迟就一定越短”**：单并发 Decode 阶段受限于显存带宽而非计算峰值，决定每步耗时的首要因素是每步必须搬运的权重与 KV 字节总量。
- **把 GQA 模型的查询头数 $H_q$ 当成 $H_{\text{kv}}$ 代入 KV Cache 公式**：例如 $H_q = 32, H_{\text{kv}} = 8$ 时，KV 缓存只存 `8` 组键值，误代 `32` 会导致容量预算偏大 `4` 倍；反之，漏乘 $H_{\text{kv}}$ 又会偏小 `8` 倍。
- **把 MoE 模型的激活参数当成显存占用下界**：像 `30B-A3B` 这样的稀疏专家模型虽然单 Token 只算 `3B` 参数的 FLOPs，但显存里依然要装下全部 `30B` 参数（且大 Batch 下并集触及的专家数会迅速逼近全部专家）。
- **认为 FlashAttention 把二次注意力复杂度降成了线性 $O(S)$**：FlashAttention 是精确算法，计算量依然是 $O(S^2 d)$，它的奇迹在于通过在线 Softmax 分块把 HBM 显存读写复杂度降到了线性级别。
- **把流水线并行（PP）当成降低单请求延迟的手段**：PP 只是把不同层分给不同显卡接力执行，单条请求仍须串行穿过所有阶段；想降低单条请求延迟应优先采用同机高速互联下的张量并行（TP）。

---

## 小结

- 矩阵乘法每次乘加计 `2 FLOPs`，因此参数量为 $N$ 的稠密 Transformer 单 Token 前向算力约为 **$2N + 4LSd \approx 2N$ FLOPs**，在 $D$ 个 Token 上的预训练总算力约为 **$6ND$ FLOPs**（前向 $2N$ + 反向输入梯度 $2N$ + 反向权重梯度 $2N$）。
- **Chinchilla 缩放定律**优化的是单次预训练预算 $6ND$；而在纳入海量部署负载的全生命周期账本 $6ND_{\text{train}} + 2ND_{\text{infer}}$ 下，用数万亿 Token **过度训练**紧凑的 `3B/7B` 小模型能大幅削减边缘显存占用与单步解码延迟。
- 推理分为算力受限的 **Prefill** 与显存带宽受限的 **Decode**；通过 **GQA + PagedAttention** 管控 $2BLSH_{\text{kv}}d_{\text{head}}b_{\text{dtype}}$ 缓存体积、用 **FlashAttention** 消除 $S \times S$ 显存往返、用**无损投机采样**摊薄权重搬运次数，构成现代推理引擎的三大支柱。
- 多卡部署中 **TP** 切分同层矩阵以降延迟、**PP** 切分层段以扩容量；在机载具身 VLA 中，“过度训练小主干 + 指令前缀缓存 + 并行动作块生成”是将控制频率从 `1.5 Hz` 推向实时闭环的核心配方。

---

## 练习与参考答案

1. **某稠密 Decoder-Only 模型共有 $L = 24$ 层，隐藏维度 $d = 2048$，注意力采用 GQA（$H_q = 16, H_{\text{kv}} = 4$），SwiGLU 中间维度 $d_{\text{ff}} = 5632$，忽略词表与归一化层：（1）求该模型主干参数量 $N_{\text{body}}$；（2）当并发 $B = 1$、序列长度 $S = 4096$、采用 FP16（2 字节）存储时，KV Cache 占用多少 MiB？**
   - **参考答案**：（1）单头维度 $d_{\text{head}} = 2048 / 16 = 128$，$d_{\text{kv}} = 4 \times 128 = 512$。单层注意力参数为 $2 \times 2048^2 + 2 \times 2048 \times 512 = 8,388,608 + 2,097,152 = 10,485,760$；单层 SwiGLU 参数为 $3 \times 2048 \times 5632 = 34,603,008$；24 层合计 $N_{\text{body}} = 24 \times 45,088,768 \approx 1.082 \times 10^9$（约 `1.08B`）。（2）$\text{Bytes}_{\text{KV}} = 2 \times 1 \times 24 \times 4096 \times 4 \times 128 \times 2 = 201,326,592\text{ Bytes}$，除以 $1024^2$ 恰好为 **`192.0 MiB`**。
2. **为什么现代开源社区宁可花费远超 Chinchilla 建议比例的算力，把 `10T–15T` Token 塞进 `3B` 或 `7B` 模型里？这对部署在移动机器人上的机载大脑有什么直接好处？**
   - **参考答案**：Chinchilla 最优比仅最小化一次性预训练成本 $6ND_{\text{train}}$，而忽略了部署期的推理成本 $2ND_{\text{infer}}$ 及端侧硬件硬约束。通过万亿 Token 过度训练，可以用更小的参数量 $N$ 达到原本大模型才有的表征质量；部署到机器人机载边缘芯片时，更小的 $N$ 直接等比例降低了常驻显存占用、单步 LPDDR5 权重搬运耗时（提高控制闭环频率）以及电池热功耗。
3. **在无损投机采样中，设两词微缩词表上目标分布为 $p = [0.8, 0.2]$，草稿分布为 $q = [0.5, 0.5]$。请验证按接受率 $\min(1, p(y)/q(y))$ 与残差分布 $r \propto \max(p - q, 0)$ 采样后，最终输出第 0 号词与第 1 号词的总概率是否严格等于 $p$；若草稿拒绝后直接偷懒从原分布 $p$ 重抽会发生什么偏差？**
   - **参考答案**：第 0 号词接受贡献为 $0.5 \times \min(1, 0.8/0.5) = 0.5$，第 1 号词接受贡献为 $0.5 \times \min(1, 0.2/0.5) = 0.2$，总拒绝概率 $R = 1 - (0.5 + 0.2) = 0.3$。残差 $\max(p - q, 0) = [0.3, 0.0]$，归一化得 $r = [1.0, 0.0]$。故合成概率为 $[0.5, 0.2] + 0.3 \times [1.0, 0.0] = [0.8, 0.2] = p$，严格无偏！若拒绝后错误地直接从原 $p$ 重抽，第 0 号词概率会变成 $0.5 + 0.3 \times 0.8 = 0.74 \neq 0.8$，破坏目标模型原始分布。
4. **单机拥有 4 张由高速 NVLink 互联的 GPU，现需部署一个单卡装不下的大模型，服务目标是“尽可能压缩单名操作员交互时的逐字响应延迟（TPOT）”。你应该优先选择 `TP=4` 还是 `PP=4`？为什么？**
   - **参考答案**：应优先选择 **`TP=4`（张量并行）**。单用户低并发解码属于典型的显存带宽受限（Memory-bound）场景，`TP=4` 将每层权重矩阵分片到 4 张卡上并行读取与计算，能聚合 4 张卡的 HBM 显存带宽从而直接缩短单步解码耗时，而 NVLink 恰好能高效支撑每层的 `All-Reduce` 同步；若选 `PP=4`，任意时刻只有 1 张卡在推进该单条请求的当前层段，其余 3 张卡空闲等待，单步延迟无法下降。

---

## 参考与来源

- Hoffmann, J., et al. (2022). *Training Compute-Optimal Large Language Models* (Chinchilla). [arXiv:2203.15556](https://arxiv.org/abs/2203.15556)
- Sardana, N., et al. (2024). *Beyond Chinchilla-Optimal: Accounting for Inference in Language Model Scaling Laws*. [arXiv:2401.00448](https://arxiv.org/abs/2401.00448)
- Dao, T., et al. (2022). *FlashAttention: Fast and Memory-Efficient Exact Attention with IO-Awareness*. [arXiv:2205.14135](https://arxiv.org/abs/2205.14135)
- Kwon, W., et al. (2023). *Efficient Memory Management for Large Language Model Serving with PagedAttention* (vLLM). [arXiv:2309.06180](https://arxiv.org/abs/2309.06180)
- Leviathan, Y., Kalman, M., & Matias, Y. (2023). *Fast Inference from Transformers via Speculative Decoding*. [arXiv:2211.17192](https://arxiv.org/abs/2211.17192)
- Kim, M. J., Finn, C., & Liang, P. (2025). *Fine-Tuning Vision-Language-Action Models: Optimizing Speed and Success* (OpenVLA-OFT). [arXiv:2502.19645](https://arxiv.org/abs/2502.19645)
