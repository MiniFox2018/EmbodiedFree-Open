# 19 · Transformer 实现与训练实践

> **学习目标**：从零用纯 Python 与 NumPy 组装多头注意力、正余弦与旋转位置编码（RoPE）、因果与填充双掩码、Pre-RMSNorm/SwiGLU 残差块、权重绑定（Weight Tying）及 KV Cache 增量推理，打通无泄漏序列训练、有效 Token 损失归约、自回归采样与两阶段原子化权重加载契约，并掌握将本体关节历史与相机视觉特征拼接为具身多模态状态序列输入 Transformer 的核心工程方法。

> **前置建议**：建议先修读 [04 · 注意力机制与 Transformer](./04-注意力机制与Transformer.md)、[16 · 前向、反向与损失实现](./16-前向反向与损失实现.md) 与 [04 · 张量形状、广播与批量计算](../数学与数值计算专题/04-张量形状广播与批量计算.md)；分词与大模型架构演进可对照 [02 · 文本、Tokenizer 与 Embedding](../../llm-foundations/02-文本-Tokenizer与Embedding.md) 及 [04 · Transformer 与 GPT 架构](../../llm-foundations/04-Transformer与GPT架构.md)。

---

## 1. 从静态算子到动态序列闭环：训练与推理的不对称契约

### 1.1 为什么“单层注意力能跑通”离“模型学会序列建模”还隔着三道鸿沟？

在 [04 · 注意力机制与 Transformer](./04-注意力机制与Transformer.md) 中，我们推导了缩放点积注意力的解析公式。然而在真实工程中，许多初学者把多头注意力拼进网络后，却发现模型要么在验证集上损失虚低但一做生成就满嘴胡言，要么在批大小变化时输出数值悄然漂移。这是因为从单一算子跨越到端到端序列建模闭环，必须严守三条工程契约：

1. **序列级无泄漏数据划分与标签右移（Right-Shift Teacher Forcing）**：训练、验证与测试集必须按**独立完整序列（或独立机器人演示回合 Episode）**切分，绝不可对同一条长轨迹做滑动窗口后再随机打散到训练与测试两侧。对长度 $T$ 的完整离散序列 $(w_0, w_1, \dots, w_T)$，解码器输入取前缀 $X = (w_0, \dots, w_{T-1}) \in \mathbb{Z}^{B \times T}$，监督目标取右移一位的 $Y = (w_1, \dots, w_T) \in \mathbb{Z}^{B \times T}$——位置 $t$ 的隐藏表示仅被允许读取 $w_{\le t}$，用于预测下一词元 $w_{t+1}$。
2. **有效 Token 级损失分母（Token-Level Loss Reduction）**：不等长序列组装进同一批次 `(B, T)` 时，短序列末尾会补齐填充符 `PAD`。设指示掩码 $M_{b,t} = \mathbb{I}[Y_{b,t} \neq \text{PAD}] \in \{0, 1\}$，输出未归一化对数几率为 $Z \in \mathbb{R}^{B \times T \times V}$（$V$ 为词表容量），全局负对数似然（NLL）必须按**有效目标词元总数**归约：

$$\mathcal{L}_{\text{NLL}} = -\frac{\sum_{b=1}^{B}\sum_{t=1}^{T} M_{b,t} \log P_\theta(Y_{b,t} \mid X_{b,\le t})}{\sum_{b=1}^{B}\sum_{t=1}^{T} M_{b,t}}, \qquad P_\theta(v \mid X_{b,\le t}) = \frac{\exp(Z_{b,t,v})}{\sum_{u=1}^{V}\exp(Z_{b,t,u})}$$

如果错误地先对每个不等长小批次求均值、再跨批次等权平均，含有大量 `PAD` 的短句批次就会获得畸高的单 Token 权重，导致验证集困惑度 $\mathrm{PPL} = \exp(\mathcal{L}_{\text{NLL}})$ 失真（且困惑度仅在完全相同的分词词表与 `EOS` 终止协议下才具备可比性）。
3. **训练并行前向与推理串行解码的形状对齐**：训练阶段已知全句前缀，输入张量形状为 `(B, T, D)`，一次矩阵乘法即可并行算出全序列梯度；而推理阶段从起始符 `[BOS]` 出发，每步仅喂入最新词元 `(B, 1, D)` 并拼接历史键值缓存（KV Cache）`(B, H, T_past + 1, d_h)`。一旦位置索引或掩码在两套路径间错位半格，训练得再好的权重也会在推理时崩溃。

### 1.2 跨学科心智模型：交响乐团总谱批改 vs 独奏家磁带续写

我们可以借助音乐认知中的两套工作模式，直观建立训练与推理的心智图景：

- **训练期（Teacher Forcing 并行批改）**：指挥家把整本已写好的交响乐总谱 `(B, T, D)` 平摊在谱架上，让全团每个节拍位置的乐手同时视奏下一拍音符，但给每位乐手戴上一副**单向百叶窗（因果掩码 Causal Mask）**——第 $t$ 拍乐手只能斜向左方看第 $0 \dots t$ 拍的真实谱面，绝不能偷瞄右侧第 $t+1$ 拍的标准答案。即便第 $t$ 拍乐手猜错了第 $t+1$ 拍，第 $t+1$ 拍乐手手里拿到的依然是原谱上的正确音符，从而防止早期预测错误在训练起步期雪崩式累积。
- **推理期（Autoregressive 磁带续写）**：面前没有现成乐谱，独奏家先吹响起始音 `BOS`，将其回声录进磁带（KV Cache），听着磁带里的回声决定第 1 拍吹什么，再把第 1 拍追加录进磁带……直到主动吹出休止终止符 `EOS`。注意：**暴露偏差（Exposure Bias）**正诞生于此——推理时一旦某拍吹偏，这个走音就会被永久录进磁带，因此“Teacher Forcing 单步准确率 99%”绝不自动等于“自回归整句精确匹配 99%”！

```text
【训练期并行张量流 (B, T)】                     【推理期第 t 步增量张量流 (含 KV Cache)】
x_ids: [BOS,  a,   b,  SEP,  b,   a ] (B, 6)   当前单步输入 x_t: [ b ] ──> (B, 1, D)
         │ 查表 E + 位置编码                      │ 投影并按绝对位置 pos=4 施加 RoPE
         ▼                                        ▼
h_0  : (B, 6, D) ──> 因果+PAD掩码 (B, 1, 6, 6)  q_t: (B, H, 1, d_h)
         │           下三角可见，屏蔽未来与PAD    k_t, v_t 追加至缓存 ──> K_all: (B, H, 5, d_h)
         ▼                                        │
logits:(B, 6, V) ──> 仅对有效目标位求交叉熵     score: q_t @ K_all^T / √d_h ──> (B, H, 1, 5)
y_ids: [PAD, PAD, PAD,  b,   a,  EOS] (B, 6)   末尾 logits: (B, 1, V) ──> 采样下一词元 a
```

下面横向对比三类主流 Transformer 骨架在掩码、位置与具身策略中的分工边界：

| 结构维度 | Encoder-Decoder 架构 | Decoder-Only 自回归架构 | 具身多模态分块因果架构 |
| :--- | :--- | :--- | :--- |
| **核心代表模型** | 原始 Transformer、T5、**ACT 策略主干** | GPT 系列、LLaMA、**OpenVLA 主干** | RT-2、Octo、**$\pi_0$（VLM + 动作专家）** |
| **注意力组合** | 源端双向自注意力 + 解码端因果自注意力 + 交叉注意力 | 纯因果自注意力堆叠（无独立交叉注意力层） | 同帧多相机/关节双向互看 + 跨帧及动作段因果掩码 |
| **输入输出长度关系** | 源长度 $S$ 与目标长度 $T$ 完全解耦 | 前缀提示与续写共享同一条因果轴 $T_{\text{all}}$ | 异构传感块展平拼接为统一序列 $T_{\text{vis}} + T_{\text{prop}} + T_{\text{act}}$ |
| **权重绑定策略** | 同词表任务可共享输入/输出矩阵；异构模态独立输出头 | 词嵌入 $E \in \mathbb{R}^{V \times D}$ 常与输出分类头共享同一参数 | 视觉投影、关节线性头与连续动作读出头严格独立 |

---

## 2. 纯 NumPy 组装核心算子：多头注意力、RoPE 与双掩码对齐

### 2.1 正余弦编码与旋转位置编码（RoPE）的张量几何

由于点积注意力 $\operatorname{Softmax}(Q K^\top / \sqrt{d_h}) V$ 对输入词元顺序具有置换等变性，必须显式注入位置几何信息：

- **正余弦绝对位置编码（Sinusoidal PE）**：对序列位置 $p \in \{0, \dots, T-1\}$ 与偶数通道下标 $2i \in \{0, 2, \dots, D-2\}$，令角频率 $\omega_i = 10000^{-2i/D}$，构造固定矩阵 $\mathrm{PE} \in \mathbb{R}^{T \times D}$，满足 $\mathrm{PE}_{p, 2i} = \sin(p \omega_i)$、$\mathrm{PE}_{p, 2i+1} = \cos(p \omega_i)$，直接在网络入口处与词嵌入相加 $H^{(0)} = E[X] + \mathrm{PE}_{:T}$。
- **旋转位置编码（Rotary Position Embedding, RoPE）**：不在输入端做加法，而是在每一层多头注意力的查询 $q \in \mathbb{R}^{d_h}$ 与键 $k \in \mathbb{R}^{d_h}$ 上，将特征两两配对 $(x_{2i}, x_{2i+1})$ 视为二维平面向量，按绝对位置 $p$ 逆时针旋转角度 $p \omega_i$：

$$\begin{bmatrix} \tilde{x}_{2i} \\ \tilde{x}_{2i+1} \end{bmatrix} = \begin{bmatrix} \cos(p\omega_i) & -\sin(p\omega_i) \\ \sin(p\omega_i) & \cos(p\omega_i) \end{bmatrix} \begin{bmatrix} x_{2i} \\ x_{2i+1} \end{bmatrix}$$

因为正交旋转矩阵满足 $R(m)^\top R(n) = R(n - m)$，位置 $m$ 的查询与位置 $n$ 的键做内积 $(\tilde{q}_m)^\top \tilde{k}_n = q_m^\top R(n - m) k_n$ 时，**绝对位置 $m, n$ 自动抵消为纯粹的相对位移 $n - m$**！但请牢记工程边界：这一恒等式仅证明内积依赖相对距离，并不代表在长度 $512$ 上训练的模型无需长上下文微调或频率插值就能自动外推到 $32768$ 长度。

### 2.2 因果掩码、填充掩码与全遮蔽行防 `NaN` 铁律

对隐维为 $D$、头数为 $H$（单头宽度 $d_h = D / H$）的多头注意力层，输入张量 $X \in \mathbb{R}^{B \times T_q \times D}$ 先经线性投影并按 **`reshape(B, T_q, H, d_h)` 再 `transpose(0, 2, 1, 3)`** 拆分为 $(B, H, T_q, d_h)$。在同时存在因果约束与右侧 `PAD` 补齐时，布尔可见掩码 `allowed`（形状 `(B, T_q, T_k)`，`True` 表示允许关注）必须同时满足两项条件：

$$\mathrm{allowed}_{b, i, j} = (\mathrm{pos}_{b, j} \le \mathrm{pos}_{b, i}) \;\wedge\; \mathrm{valid}_{b, j}$$

这里潜伏着一个极易炸毁整轮训练的数值陷阱：对于某个样本末尾的 `PAD` 查询位置 $i$（$\mathrm{valid}_{b,i} = \mathrm{False}$），如果该行恰巧没有任何合法键（全行 `allowed[b, i, :] == False`），将该行全部填入 `-np.inf` 后送入减去行最大值的稳定 Softmax，就会触发 **`-inf - (-inf) = NaN`**！一旦前向图诞生 `NaN`，哪怕下游乘以 `0.0` 也会因 IEEE 754 规则 `NaN * 0.0 == NaN` 污染全部反向梯度。正确防线是：**对无效查询行临时放开掩码避免除零 `NaN`，并在注意力聚合与残差输出后立即乘以 `valid_q[:, :, None]` 将无效槽位彻底清零！**

### 2.3 纯 NumPy 验证：RoPE 多头注意力、零泄漏与 KV Cache 对齐

下面用纯 NumPy 实现带绝对位置偏移的 RoPE 多头注意力，一次性完成四项硬核验收：张量形状核对、篡改未来词元前缀零泄漏、篡改 `PAD` 槽位零污染、以及 KV Cache 单步增量解码与全序列并行前向达到机器精度对齐：

```python
import numpy as np


def apply_rope(x: np.ndarray, pos_ids: np.ndarray, base: float = 10000.0) -> np.ndarray:
    """对形状为 (B, H, T, d_h) 的多头张量逐奇偶维对施加旋转位置编码 RoPE。"""
    d_h = x.shape[-1]
    inv_freq = 1.0 / (base ** (np.arange(0, d_h, 2, dtype=np.float64) / d_h))
    angles = pos_ids[:, None, :, None] * inv_freq[None, None, None, :]
    cos_a, sin_a = np.cos(angles), np.sin(angles)
    out = np.empty_like(x)
    out[..., 0::2] = x[..., 0::2] * cos_a - x[..., 1::2] * sin_a
    out[..., 1::2] = x[..., 0::2] * sin_a + x[..., 1::2] * cos_a
    return out


def mha_rope_step(
    x: np.ndarray, pos_ids: np.ndarray, valid_q: np.ndarray, params: dict, n_heads: int = 4, kv_cache: dict | None = None
) -> tuple[np.ndarray, dict]:
    B, T_q, D = x.shape
    d_h = D // n_heads
    q = apply_rope((x @ params["Wq"]).reshape(B, T_q, n_heads, d_h).transpose(0, 2, 1, 3), pos_ids)
    k = apply_rope((x @ params["Wk"]).reshape(B, T_q, n_heads, d_h).transpose(0, 2, 1, 3), pos_ids)
    v = (x @ params["Wv"]).reshape(B, T_q, n_heads, d_h).transpose(0, 2, 1, 3)
    if kv_cache:
        k_all = np.concatenate([kv_cache["k"], k], axis=2)
        v_all = np.concatenate([kv_cache["v"], v], axis=2)
        pos_k = np.concatenate([kv_cache["pos"], pos_ids], axis=1)
        valid_k = np.concatenate([kv_cache["valid"], valid_q], axis=1)
    else:
        k_all, v_all, pos_k, valid_k = k, v, pos_ids, valid_q
    new_cache = {"k": k_all, "v": v_all, "pos": pos_k, "valid": valid_k}
    allowed = (pos_k[:, None, :] <= pos_ids[:, :, None]) & valid_k[:, None, :]
    safe_allowed = np.where(valid_q[:, :, None], allowed, True)   # 防无效 PAD 行触发 NaN
    scores = np.where(safe_allowed[:, None, :, :], (q @ k_all.swapaxes(-2, -1)) / np.sqrt(d_h), -np.inf)
    exp_s = np.exp(scores - np.max(scores, axis=-1, keepdims=True))
    attn = exp_s / np.sum(exp_s, axis=-1, keepdims=True)
    merged = (attn @ v_all).transpose(0, 2, 1, 3).reshape(B, T_q, D)
    return (merged @ params["Wo"]) * valid_q[:, :, None], new_cache


rng = np.random.default_rng(42)
B, T, D, H = 2, 5, 16, 4
params = {k: rng.normal(scale=0.2, size=(D, D)) for k in ("Wq", "Wk", "Wv", "Wo")}
x_seq = rng.normal(size=(B, T, D))
pos = np.broadcast_to(np.arange(T), (B, T))
valid = np.array([[True, True, True, True, True], [True, True, True, False, False]])

out_full, _ = mha_rope_step(x_seq, pos, valid, params, H)
x_future_mod = x_seq.copy()
x_future_mod[0, -1, :] += 100.0
causal_diff = np.max(np.abs(out_full[0, :-1] - mha_rope_step(x_future_mod, pos, valid, params, H)[0][0, :-1]))

x_pad_mod = x_seq.copy()
x_pad_mod[1, 3:, :] = -999.0
pad_diff = np.max(np.abs(out_full[1, :3] - mha_rope_step(x_pad_mod, pos, valid, params, H)[0][1, :3]))

cache, step_outs = {}, []
for t in range(T):
    y_t, cache = mha_rope_step(x_seq[:, t:t + 1, :], pos[:, t:t + 1], valid[:, t:t + 1], params, H, cache)
    step_outs.append(y_t)
cache_diff = np.max(np.abs(out_full - np.concatenate(step_outs, axis=1)))

print(f"并行输出形状: {out_full.shape} | 缓存末端 K 形状: {cache['k'].shape}")
print(f"篡改未来 Token 后前缀最大偏差: {causal_diff:.2e}")
print(f"篡改 PAD 槽位后有效位最大偏差: {pad_diff:.2e}")
print(f"KV Cache 逐步解码与并行前向最大偏差: {cache_diff:.2e}")
```

运行输出：

```text
并行输出形状: (2, 5, 16) | 缓存末端 K 形状: (2, 4, 5, 4)
篡改未来 Token 后前缀最大偏差: 0.00e+00
篡改 PAD 槽位后有效位最大偏差: 0.00e+00
KV Cache 逐步解码与并行前向最大偏差: 0.00e+00
```

观察代码中的 `pos_k[:, None, :] <= pos_ids[:, :, None]`：正是因为比较的是**绝对位置坐标**而非局部切片下标，单步增量解码时长度为 `1` 的新查询才能畅通无阻地读取缓存中全部历史有效键，实现 `0.00e+00` 的精确等价。

---

## 3. 架构演进账本：Pre-LN 直通残差、权重绑定与安全加载

### 3.1 Pre-LN vs Post-LN 恒等高速路、RMSNorm 与 SwiGLU

早期 Transformer 采用 **Post-LN** 布局 $U = \operatorname{LN}(X + \operatorname{Attn}(X))$，主干残差每次穿过层归一化都会被重新缩放，深层网络在训练初期若无精细学习率预热（Warmup）极易梯度发散。现代大模型与机器人策略普遍转向 **Pre-LN** 布局（堆叠末尾再补一层最终归一化）：

$$U = X + \operatorname{Attn}\big(\operatorname{Norm}_1(X)\big), \qquad Y = U + \operatorname{FFN}\big(\operatorname{Norm}_2(U)\big)$$

Pre-LN 的物理意义是在输入到底层之间铺设了一条无阻碍的**高架恒等直通车道（Identity Highway）**：反向传播时 $\frac{\partial Y}{\partial X} = I + \dots$ 包含精确的单位阵项，梯度可跨越数十层直达底层（注意：为保护这条恒等直通路径，训练期 Dropout 只能加在注意力与 FFN 计算支路末端，绝不可直接丢弃残差主干 $X$）。同时，两处关键组件已演化出更紧凑的现代形态：

- **RMSNorm 替代 LayerNorm**：省去均值中心化与偏置 $\beta \in \mathbb{R}^D$，仅保留缩放参数 $\gamma \in \mathbb{R}^D$，按均方根缩放 $\operatorname{RMSNorm}(x) = \frac{x}{\sqrt{\frac{1}{D}\sum_{i=1}^D x_i^2 + \varepsilon}} \odot \gamma$，每处归一化参数量从 $2D$ 减半为 $D$。
- **SwiGLU 门控前馈网络替代双矩阵 ReLU/GELU MLP**：传统 $4D$ 宽度的双层 MLP 为 $\phi(x W_1 + b_1) W_2 + b_2$（权重参数 $8D^2$）；而 LLaMA 与 $\pi_0$ 采用无偏置三矩阵门控结构 $\operatorname{SwiGLU}(x) = \big(\operatorname{SiLU}(x W_{\text{gate}}) \odot (x W_{\text{up}})\big) W_{\text{down}}$（其中 $\operatorname{SiLU}(z) = z \cdot \sigma(z)$），为保持总参数量接近 $8D^2$，通常将中间隐维由 $4D$ 调至约 $\frac{8}{3}D$ 并向上对齐硬件倍数。

### 3.2 参数精确总账与权重绑定（Weight Tying）

工程核对模型结构时，第一步是算清每一枚可训练参数的账本。以标准 GPT-2 架构（词表 $V$、隐维 $D$、最大上下文长 $L$、共 $N$ 层、含线性偏置、$4D$ 宽度 MLP、每层两处 LayerNorm、末尾一层最终 LayerNorm，且**输出分类头共享输入词嵌入矩阵 $E \in \mathbb{R}^{V \times D}$**）为例：

- 每层自注意力（$Q, K, V, O$ 四个投影及偏置）：$4D^2 + 4D$；
- 每层 $4D$ MLP（升维 $D \to 4D$ 与降维 $4D \to D$ 及偏置）：$8D^2 + 5D$；
- 每层两处 LayerNorm（各含 $\gamma, \beta$）：$4D$；单层合计 $12D^2 + 13D$；
- 全局词表嵌入 $VD$、可学习绝对位置表 $LD$、末尾最终 LayerNorm $2D$，总参数公式为：

$$P_{\text{total}} = VD + LD + N(12D^2 + 13D) + 2D$$

代入 GPT-2 Small（$V=50257, D=768, L=1024, N=12$），精确得出 `124,439,808` 个参数；若取消权重绑定独立设置输出头，将多出 $VD = 38{,}597{,}376$ 个参数。请牢记：**真正的权重绑定必须在内存身份上指向同一个参数张量**，让反向传播将“输入查表路径梯度”与“末端 Logits 投影路径梯度 $h^\top \mathrm{d}Z$”自动相加，并在优化器参数列表中按对象身份去重；仅仅在初始化时把两个独立矩阵拷贝成相同数值绝不是权重共享！

### 3.3 采样解码边界与两阶段原子化预检加载

在自回归解码与外部预训练权重迁移中，有两个高频工程暗礁必须通过代码契约锁死：

1. **重复惩罚（Repetition Penalty $\alpha > 1$）的正负号法则**：为了抑制模型复读已生成过的词元，若粗糙地对所有已出现词元的原始分数 `logit` 统一除以 $\alpha > 1$，原本为**负数**的分数（如 `-1.5 / 1.5 = -1.0`）反而会变大向零靠拢，变成变相鼓励复读！严格正确的分符号规则是：**正分数除以 $\alpha$，负分数乘以 $\alpha$**，随后再除以温度 $T > 0$ 并执行 Top-k 或 Top-p（按概率降序累加保留首次达到或跨过阈值 $p$ 的候选集合，至少保留第 1 大项后重归一化）。
2. **两阶段原子化检查点加载（防“半加载”与方阵漏转置）**：不同代码库的线性层存储布局可能相反——例如早期 GPT-2 的 `Conv1D` 按 `(in_features, out_features)` 存储，而标准 `Linear` 按 `(out_features, in_features)` 存储。遇到像输出投影 `(768, 768)` 这样的**方阵**时，单靠检查 `.shape` 完全无法发现未转置错误！同时，绝不能一边遍历文件一边原地覆盖当前模型权重（否则读到最后一个损坏张量报错时，原模型已沦为一半新权重、一半旧权重的残废状态）。必须先在暂存区完成**全量键集合、显式布局转置、形状匹配与 `isfinite`（无 `NaN`/`Inf`）预检**，全部通过后再一次性原子提交：

```python
import numpy as np


def apply_repetition_penalty_and_top_p(
    logits: np.ndarray, seen_ids: list[int], penalty: float = 1.5, temp: float = 0.8, top_p: float = 0.85
) -> np.ndarray:
    """分正负号重复惩罚 + 温度缩放 + Top-p 核采样截断重归一化。"""
    if penalty < 1.0 or temp <= 0.0 or not (0.0 < top_p <= 1.0):
        raise ValueError("采样超参数越界")
    adj = logits.astype(np.float64).copy()
    for idx in set(seen_ids):
        adj[idx] = adj[idx] / penalty if adj[idx] > 0.0 else adj[idx] * penalty
    scaled = (adj - np.max(adj)) / temp
    probs = np.exp(scaled) / np.sum(np.exp(scaled))

    order = np.argsort(-probs)
    sorted_p = probs[order]
    cumsum_p = np.cumsum(sorted_p)
    keep_sorted = np.ones_like(sorted_p, dtype=bool)
    keep_sorted[1:] = cumsum_p[:-1] < top_p   # 右移一位判定，确保至少保留最高概率候选
    filtered = np.zeros_like(probs)
    filtered[order[keep_sorted]] = probs[order[keep_sorted]]
    return filtered / np.sum(filtered)


def atomic_load_weights(
    target_store: dict[str, np.ndarray],
    ckpt: dict[str, tuple[np.ndarray, str]],
    name_map: dict[str, str],
) -> dict[str, np.ndarray]:
    """两阶段原子加载: 完整预检键名/有限值/显式布局转置，杜绝半加载污染。"""
    if set(ckpt.keys()) != set(name_map.keys()) or set(name_map.values()) != set(target_store.keys()):
        raise ValueError("参数键集合缺失或含未知冗余项，整批拒绝")
    staged = {}
    for src_k, dst_k in name_map.items():
        arr, layout = ckpt[src_k]
        if layout not in ("out_in", "in_out") or arr.ndim != 2 or not np.all(np.isfinite(arr)):
            raise ValueError(f"张量 {src_k} 布局非法或含 NaN/Inf，整批拒绝")
        converted = arr.T.copy() if layout == "in_out" else arr.copy()
        if converted.shape != target_store[dst_k].shape:
            raise ValueError(f"张量 {dst_k} 形状不匹配: {converted.shape}")
        staged[dst_k] = converted
    return staged


raw_logits = np.array([2.4, -1.5, 1.8, 0.2, -0.9])
p_nuc = apply_repetition_penalty_and_top_p(raw_logits, seen_ids=[0, 1], penalty=1.5, temp=0.8, top_p=0.85)

store = {"embed": np.zeros((4, 3)), "c_proj": np.zeros((3, 3))}
mapping = {"wte": "embed", "proj": "c_proj"}
bad_ckpt = {
    "wte": (np.ones((4, 3)), "out_in"),
    "proj": (np.array([[1.0, np.nan, 3.0], [4.0, 5.0, 6.0], [7.0, 8.0, 9.0]]), "in_out"),
}
try:
    store = atomic_load_weights(store, bad_ckpt, mapping)
except ValueError as err:
    rejected_msg = str(err)

good_ckpt = {
    "wte": (np.arange(12, dtype=float).reshape(4, 3), "out_in"),
    "proj": (np.array([[1.0, 2.0, 3.0], [4.0, 5.0, 6.0], [7.0, 8.0, 9.0]]), "in_out"),
}
loaded = atomic_load_weights(store, good_ckpt, mapping)

print(f"负 logit(-1.5) 错误相除={-1.5 / 1.5:+.2f} vs 正确相乘={-1.5 * 1.5:+.2f}")
print(f"Top-p 核采样归一化概率: {np.round(p_nuc, 4)} (概率和={p_nuc.sum():.6f})")
print(f"异常检查点拦截: '{rejected_msg}' | 原模型保持全零未污染={np.all(store['embed'] == 0.0)}")
print(f"方阵 in_out 转置后第 0 行: {loaded['c_proj'][0].tolist()}")
```

运行输出：

```text
负 logit(-1.5) 错误相除=-1.00 vs 正确相乘=-2.25
Top-p 核采样归一化概率: [0.4378 0.     0.5622 0.     0.    ] (概率和=1.000000)
异常检查点拦截: '张量 proj 布局非法或含 NaN/Inf，整批拒绝' | 原模型保持全零未污染=True
方阵 in_out 转置后第 0 行: [1.0, 4.0, 7.0]
```

---

## 4. 端到端训练闭环：纯 NumPy 自回归反向传播与整句生成

现在，我们不依赖任何深度学习框架，仅用纯 NumPy 手写一个完整的 **Decoder-Only 自回归 Transformer 训练与生成闭环**。实验设定为经典的离散符号逆序任务：词表容量 $V=8$（`PAD=0, BOS=1, SEP=2, EOS=3` 及内容符号 `4..7`）。给定源序列 `(4, 5, 7, 5)`，完整自回归序列拼为 `[BOS, 4, 5, 7, 5, SEP, 5, 7, 5, 4, EOS]`，我们**仅在分隔符 `SEP` 之后的逆序答案与 `EOS` 槽位上计算有效 Token 交叉熵损失**（前缀提示槽位标签置 `PAD=0` 不参与损失，完全对齐现代指令微调 SFT 的“只监督回复段”机制！），并在完全未见过的独立测试集上检验从 `[BOS, ... , SEP]` 出发的贪心自回归整句精确匹配率：

```python
import numpy as np
from itertools import product

PAD, BOS, SEP, EOS = 0, 1, 2, 3
V, D, H, MAX_T = 8, 32, 4, 10

pos_col = np.arange(MAX_T, dtype=np.float64)[:, None]
div_row = np.exp(np.arange(0, D, 2, dtype=np.float64) * (-np.log(10000.0) / D))
PE_TABLE = np.zeros((MAX_T, D), dtype=np.float64)
PE_TABLE[:, 0::2], PE_TABLE[:, 1::2] = np.sin(pos_col * div_row), np.cos(pos_col * div_row)


def build_batch(seqs: list[tuple[int, ...]]) -> tuple[np.ndarray, np.ndarray]:
    inp_rows, tgt_rows = [], []
    for s in seqs:
        rev = list(reversed(s))
        inp_rows.append(([BOS] + list(s) + [SEP] + rev + [EOS])[:-1])
        tgt_rows.append([PAD] * (1 + len(s)) + rev + [EOS])  # 仅监督回复段与 EOS
    max_l = max(len(r) for r in inp_rows)
    x_ids = np.array([r + [PAD] * (max_l - len(r)) for r in inp_rows], dtype=np.int64)
    y_ids = np.array([r + [PAD] * (max_l - len(r)) for r in tgt_rows], dtype=np.int64)
    return x_ids, y_ids


class TinyCausalTransformer:
    """纯 NumPy 实现含 Weight Tying、因果多头注意力与解析反向传播的自回归 Transformer。"""

    def __init__(self, seed: int = 7):
        rng, s = np.random.default_rng(seed), 1.0 / np.sqrt(D)
        self.params = {
            "E": rng.normal(0.0, 0.15, (V, D)),
            "Wq": rng.normal(0.0, s, (D, D)), "Wk": rng.normal(0.0, s, (D, D)),
            "Wv": rng.normal(0.0, s, (D, D)), "Wo": rng.normal(0.0, s, (D, D)),
            "W1": rng.normal(0.0, s, (D, 2 * D)), "b1": np.zeros(2 * D),
            "W2": rng.normal(0.0, s, (2 * D, D)), "b2": np.zeros(D),
        }
        self.params["E"][PAD] = 0.0

    def forward_and_grad(self, x_ids: np.ndarray, y_ids: np.ndarray | None = None):
        B, T = x_ids.shape
        d_h, valid = D // H, x_ids != PAD
        h0 = (self.params["E"][x_ids] + PE_TABLE[:T]) * valid[:, :, None]

        q = (h0 @ self.params["Wq"]).reshape(B, T, H, d_h).transpose(0, 2, 1, 3)
        k = (h0 @ self.params["Wk"]).reshape(B, T, H, d_h).transpose(0, 2, 1, 3)
        v = (h0 @ self.params["Wv"]).reshape(B, T, H, d_h).transpose(0, 2, 1, 3)
        safe_mask = np.where(valid[:, :, None], np.tril(np.ones((T, T), dtype=bool))[None] & valid[:, None, :], True)
        scores_m = np.where(safe_mask[:, None, :, :], (q @ k.swapaxes(-2, -1)) / np.sqrt(d_h), -np.inf)
        scores_s = scores_m - np.max(scores_m, axis=-1, keepdims=True)
        attn = np.exp(scores_s) / np.sum(np.exp(scores_s), axis=-1, keepdims=True)
        ctx = (attn @ v).transpose(0, 2, 1, 3).reshape(B, T, D)
        h1 = (h0 + ctx @ self.params["Wo"]) * valid[:, :, None]

        z_ff = h1 @ self.params["W1"] + self.params["b1"]
        a_ff = np.maximum(0.0, z_ff)
        h2 = (h1 + a_ff @ self.params["W2"] + self.params["b2"]) * valid[:, :, None]
        logits = h2 @ self.params["E"].T                     # Weight Tying 共享投影
        if y_ids is None:
            return logits

        shifted = logits - np.max(logits, axis=-1, keepdims=True)
        probs = np.exp(shifted) / np.sum(np.exp(shifted), axis=-1, keepdims=True)
        active = y_ids != PAD
        n_tok = int(np.sum(active))
        b_idx, t_idx = np.where(active)
        nll_sum = -float(np.sum(np.log(probs[b_idx, t_idx, y_ids[active]] + 1e-12)))

        dlogits = probs * active[:, :, None]
        dlogits[b_idx, t_idx, y_ids[active]] -= 1.0
        dlogits /= n_tok
        grads = {"E": dlogits.reshape(-1, V).T @ h2.reshape(-1, D)}
        dh2 = (dlogits @ self.params["E"]) * valid[:, :, None]
        grads["W2"], grads["b2"] = a_ff.reshape(-1, 2 * D).T @ dh2.reshape(-1, D), dh2.sum(axis=(0, 1))
        dz_ff = (dh2 @ self.params["W2"].T) * (z_ff > 0.0)
        grads["W1"], grads["b1"] = h1.reshape(-1, D).T @ dz_ff.reshape(-1, 2 * D), dz_ff.sum(axis=(0, 1))
        dh1 = (dh2 + dz_ff @ self.params["W1"].T) * valid[:, :, None]

        grads["Wo"] = ctx.reshape(-1, D).T @ dh1.reshape(-1, D)
        dctx = (dh1 @ self.params["Wo"].T).reshape(B, T, H, d_h).transpose(0, 2, 1, 3)
        dv, dattn = attn.swapaxes(-2, -1) @ dctx, dctx @ v.swapaxes(-2, -1)
        dscores = np.where(safe_mask[:, None, :, :], attn * (dattn - np.sum(attn * dattn, axis=-1, keepdims=True)), 0.0) / np.sqrt(d_h)
        dq_f = (dscores @ k).transpose(0, 2, 1, 3).reshape(B, T, D)
        dk_f = (dscores.swapaxes(-2, -1) @ q).transpose(0, 2, 1, 3).reshape(B, T, D)
        dv_f = dv.transpose(0, 2, 1, 3).reshape(B, T, D)
        grads["Wq"] = h0.reshape(-1, D).T @ dq_f.reshape(-1, D)
        grads["Wk"] = h0.reshape(-1, D).T @ dk_f.reshape(-1, D)
        grads["Wv"] = h0.reshape(-1, D).T @ dv_f.reshape(-1, D)
        dh0 = (dh1 + dq_f @ self.params["Wq"].T + dk_f @ self.params["Wk"].T + dv_f @ self.params["Wv"].T) * valid[:, :, None]
        np.add.at(grads["E"], x_ids, dh0)                    # 累加输入查表路径梯度
        grads["E"][PAD] = 0.0
        return nll_sum / n_tok, nll_sum, n_tok, grads


def evaluate_nll(model: TinyCausalTransformer, dataset: list[tuple[int, ...]]) -> float:
    pairs = [model.forward_and_grad(*build_batch(dataset[i:i + 32]))[1:3] for i in range(0, len(dataset), 32)]
    return sum(s for s, _ in pairs) / sum(n for _, n in pairs)


def greedy_reverse(model: TinyCausalTransformer, seq: tuple[int, ...], max_new: int = 6) -> tuple[list[int], bool]:
    prefix, out = [BOS] + list(seq) + [SEP], []
    for _ in range(max_new):
        logits = model.forward_and_grad(np.array([prefix], dtype=np.int64))[0, -1].copy()
        logits[[PAD, BOS, SEP]] = -np.inf
        nxt = int(np.argmax(logits))
        if nxt == EOS:
            return out, True
        out.append(nxt)
        prefix.append(nxt)
    return out, False


pool = [s for length in (2, 3, 4) for s in product(range(4, V), repeat=length)]
np.random.default_rng(2026).shuffle(pool)
train_set, val_set, test_set = pool[:220], pool[220:278], pool[278:]
model = TinyCausalTransformer(seed=7)
val_before = evaluate_nll(model, val_set)
m_state = {k: np.zeros_like(v) for k, v in model.params.items()}
v_state = {k: np.zeros_like(v) for k, v in model.params.items()}
rng_train = np.random.default_rng(99)

for step in range(1, 351):
    idx = rng_train.choice(len(train_set), size=32, replace=False)
    loss, _, _, grads = model.forward_and_grad(*build_batch([train_set[i] for i in idx]))
    for k in model.params:
        m_state[k] = 0.9 * m_state[k] + 0.1 * grads[k]
        v_state[k] = 0.999 * v_state[k] + 0.001 * (grads[k] ** 2)
        model.params[k] -= 0.008 * (m_state[k] / (1.0 - 0.9 ** step)) / (np.sqrt(v_state[k] / (1.0 - 0.999 ** step)) + 1e-8)
    model.params["E"][PAD] = 0.0
    if step in (1, 150, 350):
        print(f"Step {step:03d} | Train NLL = {loss:.4f} | Val NLL = {evaluate_nll(model, val_set):.4f}")

hits = sum(int(ended and pred == list(reversed(s))) for s in test_set for pred, ended in [greedy_reverse(model, s)])
print(f"权重绑定总参数量: {sum(p.size for p in model.params.values())} | 验证集初始->最终 NLL: {val_before:.4f} -> {evaluate_nll(model, val_set):.4f}")
print(f"独立测试集自回归整句精确匹配: {hits}/{len(test_set)} ({100.0 * hits / len(test_set):.1f}%)")
pred_s, ok_eos = greedy_reverse(model, test_set[0])
print(f"测试样例输入: {list(test_set[0])} -> 自回归解码输出: {pred_s} (EOS正常终止={ok_eos})")
```

运行输出：

```text
Step 001 | Train NLL = 2.6132 | Val NLL = 1.9441
Step 150 | Train NLL = 0.0818 | Val NLL = 0.0382
Step 350 | Train NLL = 0.0172 | Val NLL = 0.0080
权重绑定总参数量: 8544 | 验证集初始->最终 NLL: 2.6315 -> 0.0080
独立测试集自回归整句精确匹配: 54/58 (93.1%)
测试样例输入: [4, 5, 7, 5] -> 自回归解码输出: [5, 7, 5, 4] (EOS正常终止=True)
```

仔细对比上面最后三行揭示的诊断规律：即使验证集上的单 Token 平均 NLL 已低至 `0.0080`（单步正确概率高达 $\exp(-0.0080) \approx 99.2\%$），在从未见过的测试序列上从 `SEP` 开始纯自回归生成时，整句精确匹配率（必须连续多个词元全对且准确吐出 `EOS`）为 `93.1%`——因为只要中间有一步发生偏离，后续自回归上下文就会滑离训练轨迹。这也提醒我们：**任何序列策略的最终验收，都必须以闭环展开（Rollout / Autoregressive Exact-Match）为准，绝不能只汇报单步 Teacher Forcing 训练损失！**

---

## 5. 具身智能深度融合：异构传感序列拼接与分块因果控制

### 5.1 如何把“相机图像 + 本体关节历史”拼成一条具身状态序列？

在文本大模型中，所有输入天然都是离散单词索引；但在真实机器人（如双臂操作台或人形机器人）上，每个控制周期涌入大脑的是**形状与物理量纲截然不同的异构多模态张量**：

- **多路视觉特征图（Visual Patch Tokens）**：腕部或头部 RGB 相机经轻量卷积/ViT 骨干提取出二维特征网格 $F_{\text{vis}} \in \mathbb{R}^{B \times H_p \times W_p \times C_v}$，展平空间网格得到 $N_{\text{vis}} = H_p W_p$ 个视觉槽位 `(B, N_vis, C_v)`，再经模态专属线性矩阵 $W_{\text{vis}} \in \mathbb{R}^{C_v \times D}$ 投影至统一隐维 $D$，并加上二维网格位置编码与“视觉模态身份嵌入”；
- **本体关节历史序列（Proprioceptive History Tokens）**：过去 $K_{\text{hist}}$ 个控制步的电机编码器角度 `q_rad`、角速度 `dq_rad_s` 与夹爪开合度拼成连续张量 $S_{\text{prop}} \in \mathbb{R}^{B \times K_{\text{hist}} \times d_{\text{prop}}}$，经线性层 $W_{\text{prop}} \in \mathbb{R}^{d_{\text{prop}} \times D}$ 映射到同一宽度 $D$，加上时间步编码与“本体感受模态身份嵌入”；
- **未来动作块读出槽位（Action Readout Queries）**：追加 $K_{\text{act}}$ 个可学习动作查询向量 `(B, K_act, D)`，在堆叠末尾仅切片这 $K_{\text{act}}$ 个槽位经动作头 $W_{\text{head}} \in \mathbb{R}^{D \times d_{\text{act}}}$ 输出未来连续关节轨迹。

```text
【具身多模态拼接序列 T_tot = N_vis(4) + K_hist(3) + K_act(4) = 11，统一宽度 D=32】
 槽位 0..3 : [Vis_00, Vis_01, Vis_10, Vis_11]  <-- 相机特征展平投影 + 2D空间PE + 模态ID[0]
 槽位 4..6 : [Joint_{t-2}, Joint_{t-1}, Joint_t] <-- 历史关节状态投影 + 时序PE   + 模态ID[1]
 槽位 7..10: [ActQuery_1, ActQuery_2, ActQuery_3, ActQuery_4] <-- 未来动作读出查询 + 模态ID[2]

【分块因果与掉线掩码 (Block-Causal Mask, True=可见)】
  - 视觉块内部 (0..3 -> 0..3)   : 双向全可见（自动剔除遮挡/掉线的无效 Patch）
  - 关节历史段 (4..6 -> 0..6)   : 可看全部有效视觉块 + 因果历史关节步，严禁向后看动作槽位 7..10！
  - 动作读出段 (7..10 -> 0..10) : 可看全部观测上下文 (0..6) + 前序动作步，实现闭环协同解码！
```

这种**分块因果掩码（Block-Causal Attention Mask）**正是当代通用机器人策略（如 Octo 与 $\pi_0$）的核心骨架：同一时刻的图像块属于空间并列关系，理应双向互看以捕捉物体相对方位；而跨时刻关节历史与动作生成属于时间先后关系，必须严格禁止观测表征偷看未来动作槽位！

### 5.2 纯 NumPy 具身验证微核：多模态状态-动作 Transformer 组装

下面用纯 NumPy 组装一座包含 **Pre-RMSNorm + 多头分块因果注意力 + SwiGLU 前馈网** 的具身多模态策略微核，输入 `(2, 2, 2, 12)` 视觉网格与 `(2, 3, 7)` 机械臂 7 自由度历史轨迹，直接验证分块因果零泄漏与局部相机遮挡掉线免疫：

```python
import numpy as np


def rms_norm(x: np.ndarray, gamma: np.ndarray, eps: float = 1e-6) -> np.ndarray:
    return (x / np.sqrt(np.mean(x ** 2, axis=-1, keepdims=True) + eps)) * gamma


def build_embodied_block_mask(valid_vis: np.ndarray, k_hist: int, k_act: int) -> np.ndarray:
    """构造 (B, T_tot, T_tot) 具身多模态分块因果与相机掉线掩码 (True=允许访问)。"""
    B, n_vis = valid_vis.shape
    t_tot, act_s = n_vis + k_hist + k_act, n_vis + k_hist
    mask = np.zeros((B, t_tot, t_tot), dtype=bool)
    mask[:, :act_s, :n_vis] = valid_vis[:, None, :]                        # 视觉与关节历史读取有效视觉
    mask[:, n_vis:act_s, n_vis:act_s] = np.tril(np.ones((k_hist, k_hist), dtype=bool))
    mask[:, act_s:, :n_vis] = valid_vis[:, None, :]                        # 动作读出段看有效视觉
    mask[:, act_s:, n_vis:act_s] = True                                    # 动作读出段看全部关节历史
    mask[:, act_s:, act_s:] = np.tril(np.ones((k_act, k_act), dtype=bool))
    return mask


def embodied_policy_forward(
    vis_feat: np.ndarray, valid_vis: np.ndarray, joint_hist: np.ndarray, act_queries: np.ndarray, p: dict, n_heads: int = 4
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    B, H_p, W_p, C_v = vis_feat.shape
    n_vis, k_hist, (k_act, D) = H_p * W_p, joint_hist.shape[1], act_queries.shape
    d_h = D // n_heads

    tok_vis = (vis_feat.reshape(B, n_vis, C_v) @ p["W_vis"] + p["pe_vis"] + p["mod_emb"][0]) * valid_vis[:, :, None]
    tok_prop = joint_hist @ p["W_prop"] + p["pe_hist"] + p["mod_emb"][1]
    tok_act = np.broadcast_to(act_queries[None, :, :], (B, k_act, D)) + p["mod_emb"][2]
    tokens = np.concatenate([tok_vis, tok_prop, tok_act], axis=1)          # (B, 11, 32)
    t_tot = tokens.shape[1]
    valid_tok = np.concatenate([valid_vis, np.ones((B, k_hist + k_act), dtype=bool)], axis=1)
    safe_allowed = np.where(valid_tok[:, :, None], build_embodied_block_mask(valid_vis, k_hist, k_act), True)

    h_norm = rms_norm(tokens, p["rms_1"])
    q = (h_norm @ p["Wq"]).reshape(B, t_tot, n_heads, d_h).transpose(0, 2, 1, 3)
    k = (h_norm @ p["Wk"]).reshape(B, t_tot, n_heads, d_h).transpose(0, 2, 1, 3)
    v = (h_norm @ p["Wv"]).reshape(B, t_tot, n_heads, d_h).transpose(0, 2, 1, 3)
    scores_m = np.where(safe_allowed[:, None, :, :], (q @ k.swapaxes(-2, -1)) / np.sqrt(d_h), -np.inf)
    exp_s = np.exp(scores_m - np.max(scores_m, axis=-1, keepdims=True))
    attn = exp_s / np.sum(exp_s, axis=-1, keepdims=True)
    u = (tokens + (attn @ v).transpose(0, 2, 1, 3).reshape(B, t_tot, D) @ p["Wo"]) * valid_tok[:, :, None]

    h2 = rms_norm(u, p["rms_2"])
    gate = h2 @ p["Wg"]
    ffn_out = ((gate / (1.0 + np.exp(-gate))) * (h2 @ p["Wu"])) @ p["Wd"]  # SwiGLU 门控前馈
    y = (u + ffn_out) * valid_tok[:, :, None]
    return rms_norm(y, p["rms_out"])[:, n_vis + k_hist:, :] @ p["W_head"], attn, valid_tok


rng = np.random.default_rng(2026)
B, H_p, W_p, C_v, K_hist, d_prop, K_act, D, d_act, d_ff = 2, 2, 2, 12, 3, 7, 4, 32, 7, 64
params = {
    "W_vis": rng.normal(0.0, 0.2, (C_v, D)), "W_prop": rng.normal(0.0, 0.2, (d_prop, D)),
    "pe_vis": rng.normal(0.0, 0.05, (H_p * W_p, D)), "pe_hist": rng.normal(0.0, 0.05, (K_hist, D)),
    "mod_emb": rng.normal(0.0, 0.05, (3, D)),
    "rms_1": np.ones(D), "rms_2": np.ones(D), "rms_out": np.ones(D),
    "Wq": rng.normal(0.0, 0.18, (D, D)), "Wk": rng.normal(0.0, 0.18, (D, D)),
    "Wv": rng.normal(0.0, 0.18, (D, D)), "Wo": rng.normal(0.0, 0.18, (D, D)),
    "Wg": rng.normal(0.0, 0.18, (D, d_ff)), "Wu": rng.normal(0.0, 0.18, (D, d_ff)),
    "Wd": rng.normal(0.0, 0.18, (d_ff, D)), "W_head": rng.normal(0.0, 0.12, (D, d_act)),
}

vis_feat = rng.normal(size=(B, H_p, W_p, C_v))
valid_vis = np.array([[True, True, True, True], [True, True, True, False]])  # 样本 1 右下角 Patch 掉线
joint_hist = rng.normal(scale=0.5, size=(B, K_hist, d_prop))
act_queries = rng.normal(scale=0.1, size=(K_act, D))

actions_base, attn_map, valid_tok = embodied_policy_forward(vis_feat, valid_vis, joint_hist, act_queries, params)
effective_attn = attn_map * valid_tok[:, None, :, None]

act_q_mod = act_queries.copy()
act_q_mod[3, :] += 50.0
future_act_leak = np.max(np.abs(actions_base[:, :3] - embodied_policy_forward(vis_feat, valid_vis, joint_hist, act_q_mod, params)[0][:, :3]))

vis_corrupt = vis_feat.copy()
vis_corrupt[1, 1, 1, :] = 1e5
drop_vis_leak = np.max(np.abs(actions_base - embodied_policy_forward(vis_corrupt, valid_vis, joint_hist, act_queries, params)[0]))

print(f"视觉 {vis_feat.shape} + 关节历史 {joint_hist.shape} -> 注意力图 {attn_map.shape} -> 预测动作块 {actions_base.shape}")
print(f"有效观测槽位对未来动作区的最大注意力权重: {effective_attn[:, :, :7, 7:].max():.6f}")
print(f"篡改末步动作查询对前 3 步动作预测的最大泄漏: {future_act_leak:.2e}")
print(f"污染掉线视觉 Patch 对控制指令的最大干扰: {drop_vis_leak:.2e}")
print("样本 0 输出未来前 2 步 7-DoF 控制指令:\n", np.round(actions_base[0, :2], 4))
```

运行输出：

```text
视觉 (2, 2, 2, 12) + 关节历史 (2, 3, 7) -> 注意力图 (2, 4, 11, 11) -> 预测动作块 (2, 4, 7)
有效观测槽位对未来动作区的最大注意力权重: 0.000000
篡改末步动作查询对前 3 步动作预测的最大泄漏: 0.00e+00
污染掉线视觉 Patch 对控制指令的最大干扰: 0.00e+00
样本 0 输出未来前 2 步 7-DoF 控制指令:
 [[ 0.1189 -0.3554  0.3951  0.964   0.353  -0.183   0.852 ]
 [-0.6965 -0.3372  0.322   0.2055 -0.9131 -0.5292 -0.3014]]
```

看清这一结构在高频控制工程中的威力：由于观测段 `(0..6)` 对动作区 `(7..10)` 的注意力权重严格为 `0.000000`，机器人推理时可以先把多路相机和关节历史的键值缓存在显存中算好一次，随后动作读出头无需重跑沉重的视觉编码即可高速解码或配合第 21 章的流匹配迭代微调！

---

## 6. 具身连接点：从本章通往机器人技术栈

- **分块因果掩码与跨模块 KV 共享 → 视觉-语言-动作基座（VLA）**：在 OpenVLA 中，连续末端增量被离散分箱为 256 个动作词元，按本章第 4 节的自回归交叉熵闭环训练；而在 Physical Intelligence 的 $\pi_0$ 架构中，上游视觉语言骨干与下游动作专家正是通过本章第 5 节的**分块注意力掩码（图像语言双向、动作专家单向读取观测 KV Cache）**无缝衔接，详见 [10 · VLA 基础模型：$\pi_0$ 与 OpenVLA](../../embodied-core/15-VLA-Foundation-Models-OpenVLA-Pi0-RTC.md)。
- **编码器-解码器序列建模 → 双臂模仿学习 ACT**：在 [09 · 模仿学习：ACT 与 Diffusion Policy](../../embodied-core/14-Visuomotor-Imitation-ACT-and-Diffusion.md) 与下一章 [20 · 自编码器与对抗生成实践](./20-自编码器与对抗生成实践.md) 中，我们将看到 ACT 如何把关节序列与演示动作块喂入 Transformer 编码器提取风格潜码 $z$，并用固定动作查询一次性并行输出整段平滑轨迹。
- **大规模推理加速与原子化模型交付**：当模型扩展至数十亿参数部署于机载边缘算力时，PagedAttention 显存分页、混合精度量化与断点续训检查点治理详见 [14 · Transformer 推理与规模设计](../../llm-engineering/14-Transformer推理与规模设计.md) 及 [16 · 预训练数据与模型交付实践](../../llm-engineering/16-预训练数据与模型交付实践.md)。

---

## 7. 常见误区

- **对同一条机器人轨迹先切滑动窗口、再随机拆分训练与验证集**：相邻时间步状态高度重合，随机打散会导致验证集直接记住训练窗口，造成验证损失极低、真机上线立刻失控的虚假泛化幻觉。
- **对不等长批次的平均损失直接做跨批次等权平均**：忽视各批次内非 `PAD` 有效 Token 数量差异，导致填充比例高的短样本权重失衡；全局验证指标必须累计有效 Token 损失总和除以有效 Token 总数。
- **把“两个矩阵初始化拷贝相同数值”当成权重绑定（Weight Tying）**：缺少参数对象级共享会导致训练一步后输入词表与输出分类头彻底分道扬镳，且参数量翻倍。
- **实施重复惩罚（$\alpha > 1$）时对负 Logit 直接除以 $\alpha$**：例如 `-2.0 / 2.0 = -1.0` 会抬高负分词元的采样概率，必须严格区分正数除以 $\alpha$、负数乘以 $\alpha$。
- **迁移外部预训练权重时只看 `.shape` 相等而漏转置方阵或边校验边覆盖**：像 `c_proj` 这样的 `(D, D)` 方阵在 `(in, out)` 与 `(out, in)` 布局下形状完全一致，不按显式格式合同转置会让输出变成乱码；未全部预检就原地覆盖更会在报错时污染原模型。

---

## 小结

- 端到端序列训练必须严守**独立完整序列划分、标签右移一位与有效非 `PAD` 词元总分母归约**三大契约，并以自回归闭环生成（而非仅看单步 Teacher Forcing 损失）作为最终行为验收标准。
- RoPE 通过二维子空间正交旋转令查询与键内积自然依赖相对位移；多头注意力结合绝对位置不等式 `pos_k <= pos_q` 与 `PAD` 键过滤，实现了全序列并行训练与 KV Cache 单步增量推理的零误差对齐，同时须防止无效查询行全遮蔽引发 `NaN`。
- Pre-LN（配合 RMSNorm 与 SwiGLU）保留了直通恒等梯度路径；权重绑定需合并输入查表与输出投影双路径梯度；解码与加载需严守重复惩罚符号规则与两阶段全量预检原子提交。
- 在具身智能中，异构的二维相机特征块、本体关节历史与未来动作查询经模态专属线性投影、时空位置编码与模态身份嵌入后，可在**分块因果掩码**下融合成统一的序列决策骨干。

---

## 练习与参考答案

1. **在一个批次中包含两条回复序列：样本 A 有效目标长度为 `20`（平均单 Token NLL 为 `1.0`），样本 B 有效目标长度为 `2`（平均单 Token NLL 为 `3.2`，其余 `18` 位补 `PAD`）。若错误地先算每条样本均值再等权平均会得到多少？正确的全局有效 Token 平均 NLL 又是多少？**
   - **参考答案**：错误地按样本等权平均会算出 `(1.0 + 3.2) / 2 = 2.1000`，让仅有 2 个词的短样本占据了一半权重；正确的有效 Token 级归约为总损失除以总有效词元数：`(20 * 1.0 + 2 * 3.2) / (20 + 2) = 26.4 / 22 = 1.2000`。
2. **对标准 GPT-2 结构（$D = 512$，层数 $N = 6$，词表 $V = 8000$，最大上下文长 $L = 512$，含线性偏置、$4D$ MLP、每层两处 LayerNorm 与末尾最终 LayerNorm，且输入词嵌入与输出头实行权重绑定），请精确计算可训练参数总数；若将全部线性层偏置去掉，共减少多少个参数？**
   - **参考答案**：代入账本公式 $VD + LD + N(12D^2 + 13D) + 2D = 8000 \times 512 + 512 \times 512 + 6 \times (12 \times 512^2 + 13 \times 512) + 2 \times 512 = 4{,}096{,}000 + 262{,}144 + 18{,}914{,}304 + 1{,}024 = 23{,}273{,}472$ 个参数。每层含 $Q, K, V, O$ 偏置 $4D$ 与 MLP 两层偏置 $4D + D = 5D$ 共 $9D$ 个线性偏置，去掉后 6 层共减少 $6 \times 9 \times 512 = 27{,}648$ 个参数。
3. **在自回归生成某步，词元 `k` 此前已出现过，当前网络对它输出的原始分数为 `logit = -3.0`。当设置重复惩罚系数 `penalty = 2.0` 时，处理后的分数应为多少？为什么写成 `-3.0 / 2.0` 会造成反效果？**
   - **参考答案**：因为原始分数为负数，正确处理必须**乘以**惩罚系数，得到 `-3.0 * 2.0 = -6.0`，使其经 Softmax 后的概率进一步压低。若错误写成 `-3.0 / 2.0 = -1.5`，分数反而上升了 `+1.5`，在与其他负分候选词竞争时会变相提高该重复词被再次选中的概率。
4. **在具身多模态 Transformer 中，同一控制帧的 `16` 个相机图像块、`4` 步历史本体关节角与 `8` 个未来动作读出查询拼成了长度 `28` 的序列。为什么观测段（前 `20` 个 Token）绝不能向后关注动作读出段（后 `8` 个 Token），而同一帧内的 `16` 个相机图像块之间却应当开启双向互看？**
   - **参考答案**：同一帧的 16 个图像块是对同一物理时刻三维工作空间的并列切片，开启双向互看才能让夹爪区域特征与目标物体区域特征充分交互对齐；而观测段对未来动作槽位屏蔽（权重置 0），既防止多步训练时未来目标信息反向泄漏进当前状态表征，又保证推理时前 20 个观测 Token 的键值缓存（KV Cache）只需计算一次即可供下游动作专家反复读取。

---

## 参考与来源

- Ashish Vaswani et al., [*Attention Is All You Need*](https://arxiv.org/abs/1706.03762), NeurIPS, 2017 — Transformer 编码器-解码器、正余弦位置编码与缩放点积注意力奠基文献。
- Alec Radford et al., [*Language Models are Unsupervised Multitask Learners (GPT-2)*](https://cdn.openai.com/better-language-models/language_models_are_unsupervised_multitask_learners.pdf), OpenAI, 2019 — Pre-LN 残差布局、参数规模账本与自回归预训练经典技术报告。
- Ofir Press & Lior Wolf, [*Using the Output Embedding to Improve Language Models*](https://arxiv.org/abs/1608.05859), EACL, 2017 — 输入词嵌入与输出投影头权重绑定（Weight Tying）及其双路径梯度分析。
- Ruibin Xiong et al., [*On Layer Normalization in the Transformer Architecture*](https://arxiv.org/abs/2002.04745), ICML, 2020 — Pre-LN 与 Post-LN 残差梯度尺度理论对比。
- Noam Shazeer, [*GLU Variants Improve Transformer*](https://arxiv.org/abs/2002.05202), 2020 & Jianlin Su et al., [*RoFormer: Enhanced Transformer with Rotary Position Embedding*](https://arxiv.org/abs/2104.09864), Neurocomputing, 2024 — SwiGLU 门控前馈网络与旋转位置编码数学推导。
- Octo Model Team, [*Octo: An Open-Source Generalist Robot Policy*](https://arxiv.org/abs/2405.12213), RSS, 2024 & Kevin Black et al., [*$\pi_0$: A Vision-Language-Action Flow Model for General Robot Control*](https://arxiv.org/abs/2410.24164), 2024 — 异构相机特征、本体关节历史与动作专家的分块因果注意力拼接架构。
