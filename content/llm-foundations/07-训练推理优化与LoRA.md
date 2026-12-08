# 07 · 训练与推理优化、KV Cache 与 LoRA 低秩适配

> **学习目标**：从零理清大语言模型训练期与推理期的底层算力/显存账本，掌握学习率预热退火、全局梯度裁剪与梯度累积的稳定机制，透视 FP16 溢出下溢与 BF16 宽指数位混合精度的硬件比特原理，用纯 NumPy 推导并逐位验证自回归推理无 KV Cache 时退化为 `O(T^2)` 重复计算的根源及缓存等价性，彻底吃透 LoRA 低秩适配矩阵形状、零初始化对称性破缺与无损合并机制，并打通消费级单卡微调 7B 视觉-语言-动作模型（VLA）与机载边缘实时推理闭环。

> **前置建议**：建议先完成 [03 · Attention 机制](./03-Attention机制.md)、[04 · Transformer 与 GPT 架构](./04-Transformer与GPT架构.md) 与 [05 · 预训练、损失与文本生成](./05-预训练-损失与文本生成.md)；若想复习 IEEE 754 浮点数二进制表示，可对照 [浮点误差与数值稳定](../ai-foundations/数学与数值计算专题/08-浮点误差与数值稳定.md)。

---

## 1. 一套模型，两套账本：训练优化与推理优化的分水岭

许多初学者在第一次把大模型搬上显卡时，常常陷入两个看似矛盾的困惑：
- *“70 亿参数（7B）的模型，按半精度每个参数 2 字节算明明只有 14 GB，为什么在 24 GB 显存的 RTX 4090 上一启动全量训练就立刻报 `CUDA out of memory`（显存溢出）？”*
- *“为什么推理时一口气读入 2000 字的长提示词只需不到 0.2 秒，而让模型逐字吐出 200 字的回答却要慢吞吞地等上好几秒？”*

解开这两个谜题的钥匙，在于认清**训练（Training）**与**推理（Inference）**在硬件层面的核心矛盾截然不同。

### 1.1 跨学科心智模型：修筑盘山公路 vs 夜间单车巡航

不妨借用土木工程与驾驶的隐喻来建立直觉：
- **训练期就像“修筑盘山公路并反复勘测坡度”**：工程队不仅要铺设路面本身（**模型权重 Weights**），还要在沿途每一处弯道保留施工脚手架以便返工溯源（**前向中间激活值 Activations**，供反向传播链式求导使用），并且为每一块路基记录坡度变化与历史沉降台账（**梯度 Gradients** 与 **AdamW 优化器的一阶动量 $m$、二阶方差 $v$**）。
- **推理期则像“竣工后的夜间单车巡航”**：所有施工脚手架与勘测台账全部撤走，路面权重彻底冻结只读；此时的核心瓶颈不再是修改路基，而是**每往前开一米，都要频频回头看后视镜里已经走过的所有路标（KV Cache 历史状态读取）**。

更进一步，自回归推理自身又分裂为脾气迥异的两个阶段——**预填充（Prefill）**与**逐词解码（Decode）**：

| 对比维度 | 训练期（Training） | 推理 · 预填充（Prefill） | 推理 · 逐词解码（Decode） |
| :--- | :--- | :--- | :--- |
| **直观隐喻** | 全线施工 + 返工溯源台账 | **一口气读完整道考题题干** | **逐字挤牙膏写出答案** |
| **每次前向输入形状** | `(B, T)` 整批完整序列并行 | `(B, T_prompt)` 整段提示词并行 | `(B, 1)` **每步仅 1 个新 Token** |
| **底层核心算子** | 大矩阵乘矩阵（GEMM） | 大矩阵乘矩阵（GEMM） | 窄向量乘大矩阵（GEMV） |
| **硬件物理瓶颈** | **算力受限 + 激活/状态显存上限** | **算力受限（Compute-bound）** | **显存带宽受限（Memory-bound）** |
| **核心工程指标** | 收敛稳定性、Tokens/sec 吞吐 | 首字延迟 **TTFT**（Time To First Token） | 词间延迟 **TPOT**（Time Per Output Token） |

看懂这张表，你就抓住了大模型系统优化的灵魂：在 Decode 阶段，每生成 1 个新词，GPU 都必须把几十 GB 的权重和历史缓存从显存搬进计算单元，却只做一次极薄的向量内积——算术强度（FLOPs / Byte）极低，昂贵的矩阵计算核心绝大部分时间都在“等数据搬过来”。这也直接决定了后文 **KV Cache**、**GQA** 与 **投机采样** 的全部设计逻辑。

### 1.2 训练显存的“16 字节铁律”从何而来？

在进入具体优化手段前，我们先亲手算清为什么全量训练一个参数量为 $\Psi$ 的大模型需要约 **$16\Psi$ 字节**的基础稳态显存（尚未计入前向激活值！）。在现代标准混合精度 AdamW 训练中，每一个可训练参数都需要常驻四份数据：

```text
单个可训练参数的稳态显存账单（混合精度 AdamW = 共 16 Bytes / 参数）：
+------------------------+------------------------+------------------------------------+
| 1. 前向/反向半精度权重 | 2 Bytes (BF16 / FP16)  | 供矩阵乘法高速前向与反向传播使用   |
| 2. 半精度梯度缓冲      | 2 Bytes (BF16 / FP16)  | 存放反向传播求出的当前步梯度 g     |
| 3. FP32 主权重副本     | 4 Bytes (FP32)         | 防止微小更新量在低精度下被舍入吞没 |
| 4. AdamW 一阶动量 m    | 4 Bytes (FP32)         | 历史梯度的指数移动平均             |
| 5. AdamW 二阶方差 v    | 4 Bytes (FP32)         | 历史梯度平方的指数移动平均         |
+------------------------+------------------------+------------------------------------+
合计：2 + 2 + 4 + 4 + 4 = 16 Bytes / 参数（若纯 FP32 AdamW 则同样高达 16 Bytes + 更大激活）
```

对于 $\Psi = 7 \times 10^9$（7B）的模型，仅这 5 项稳态张量就要吃掉 $7 \times 10^9 \times 16 \approx 112\text{ GB}$（约 $104.3\text{ GiB}$）显存，再加上随批大小 $B$ 和序列长度 $T$ 增长的前向激活值，单张 24 GB 甚至 80 GB 显卡自然当场爆显存！认清这笔账，我们就能按图索骥：想稳住梯度就管**调度与裁剪**，想压激活与算力就用**混合精度与重计算**，想砍掉那 $12\Psi$ 的优化器与主权重包袱就请出 **LoRA**。

---

## 2. 训练稳定性三剑客：预热退火、梯度裁剪与梯度累积

### 2.1 学习率预热（Warmup）与余弦退火（Cosine Decay）

刚初始化的 Transformer 就像一支还没磨合过的新乐队：各层权重全是随机高斯噪声，Attention 分布接近均匀散乱，而 AdamW 优化器内部的二阶矩估计 $v_t \approx 0$ 尚未积累统计样本。如果第 1 步就直接踩下最大学习率 $\eta_{\max}$ 的油门，分母 $\sqrt{\hat{v}_t} + \epsilon$ 极小会导致参数迈出荒谬的巨步，瞬间把深层激活推入饱和或 `NaN` 深渊。

因此，现代预训练与微调普遍采用**“线性预热 + 余弦退火”**两段式调度：
1. **线性预热期（$0 \le t < T_w$）**：让学习率从接近 $0$ 线性爬升至峰值 $\eta_{\max}$，给优化器二阶矩与归一化层留出建立稳定统计尺度的窗口：
   $$\eta_t = \eta_{\max} \cdot \frac{t + 1}{T_w}$$
2. **余弦退火期（$T_w \le t \le T_{\text{total}}$）**：达到峰值后按平滑余弦曲线衰减至底值 $\eta_{\min}$（常取 $0.1 \eta_{\max}$），在损失地形谷底细腻收敛，减少后期震荡：
   $$\eta_t = \eta_{\min} + \frac{1}{2}(\eta_{\max} - \eta_{\min})\left(1 + \cos\left(\pi \cdot \frac{t - T_w}{T_{\text{total}} - T_w}\right)\right)$$

### 2.2 全局范数梯度裁剪（Gradient Clipping）

即便学习率设计得再优雅，真实语料（或机器人遥操作采集到的丢帧、穿模异常轨迹）中偶尔混入的极端脏样本，仍可能在某一步制造出数百倍于平时的“梯度尖峰（Gradient Spike）”，一脚把已经训了几十小时的模型踹飞。

**全局 L2 范数裁剪**是守在 `optimizer.step()` 之前的最后一道保险丝：将所有可训练参数的梯度拼成一个大向量 $\boldsymbol{g}$，计算其欧氏模长 $\|\boldsymbol{g}\|_2 = \sqrt{\sum_i g_i^2}$；一旦超过安全阈值 $\tau$（大模型常设 $\tau = 1.0$），便按比例整体缩放：

$$\boldsymbol{g}_{\text{clipped}} = \boldsymbol{g} \cdot \min\left(1,\; \frac{\tau}{\|\boldsymbol{g}\|_2 + \epsilon}\right)$$

> **为什么不用逐元素截断 `np.clip(g, -tau, +tau)`？** 因为逐元素硬截断会扭曲不同坐标轴之间的比例，从而**篡改梯度下降的几何方向**；而按全局范数等比缩放，就像把一根过长的箭头原封不动缩短到单位圆内，**余弦方向相似度严格保持为 `1.0`**！

### 2.3 梯度累积（Gradient Accumulation）与激活检查点

当单张显卡放不下理想的大批大小（比如目标有效批大小 $B_{\text{eff}} = 64$，但单卡前向激活最多只塞得下微批次 $B_{\text{micro}} = 4$）时，我们可以利用损失函数对样本求平均的线性可加性，分 $K = 64 / 4 = 16$ 个微步循环：每算完一个微批次的前向与反向传播，将梯度除以 $K$ **累加**在梯度缓冲区里（不清空梯度、暂不调用优化器更新），攒够 $K$ 步后再统一执行一次梯度裁剪与 `optimizer.step()`。在无跨样本批归一化（现代 Transformer 只用单样本内计算的 LayerNorm / RMSNorm）的前提下，它在数学上与一次性跑完大 Batch 完全等价！

若序列极长导致单样本激活显存依然超标，还可开启**激活检查点（Activation Checkpointing / Gradient Checkpointing）**：前向传播时只保留每个 Transformer Block 入口处的边界激活，丢弃块内注意力与 FFN 的中间张量；反向传播走到该层时再临时重算一次局部前向——以增加约 25%～33% 算力为代价，换取激活显存从 $O(L)$ 大幅压降至 $O(\sqrt{L})$ 级别。

下面用纯 Python 与 NumPy 验证学习率调度曲线与梯度裁剪的方向保持特性：

```python
import math
import numpy as np


def get_lr(step: int, warmup_steps: int, total_steps: int, max_lr: float, min_lr: float) -> float:
    """带线性预热 (Warmup) 与余弦退火 (Cosine Decay) 的学习率调度器。"""
    if step < warmup_steps:
        return max_lr * (step + 1) / warmup_steps
    if step >= total_steps:
        return min_lr
    progress = (step - warmup_steps) / (total_steps - warmup_steps)
    cosine_factor = 0.5 * (1.0 + math.cos(math.pi * progress))
    return min_lr + (max_lr - min_lr) * cosine_factor


def clip_grad_norm(grads: np.ndarray, max_norm: float = 1.0, eps: float = 1e-6) -> tuple[np.ndarray, float]:
    """按全局 L2 范数裁剪梯度：只缩短模长，严格保持梯度方向不变。"""
    grad_norm = float(np.linalg.norm(grads))
    scale = min(1.0, max_norm / (grad_norm + eps))
    return grads * scale, grad_norm


for s in [0, 49, 99, 500, 999]:
    print(f"step={s:4d} -> lr={get_lr(s, warmup_steps=100, total_steps=1000, max_lr=3e-4, min_lr=3e-5):.6f}")

raw_grad = np.array([60.0, -60.0, 10.0])  # 模拟遥操作异常帧引发的梯度尖峰
clipped_grad, raw_norm = clip_grad_norm(raw_grad, max_norm=1.0)
cos_sim = float(np.dot(raw_grad, clipped_grad) / (np.linalg.norm(raw_grad) * np.linalg.norm(clipped_grad)))
print(f"裁剪前范数: {raw_norm:.2f} -> 裁剪后范数: {np.linalg.norm(clipped_grad):.4f} | 方向余弦相似度: {cos_sim:.4f}")
```

运行输出：

```text
step=   0 -> lr=0.000003
step=  49 -> lr=0.000150
step=  99 -> lr=0.000300
step= 500 -> lr=0.000188
step= 999 -> lr=0.000030
裁剪前范数: 85.44 -> 裁剪后范数: 1.0000 | 方向余弦相似度: 1.0000
```

---

## 3. 混合精度与算子融合：从比特布局到 GPU 访存墙

### 3.1 为什么大模型抛弃 FP16 拥抱 BF16？

在现代 GPU Tensor Core 上，16 位浮点矩阵乘法的理论吞吐量通常是 32 位单精度（`FP32`）的 2～8 倍，同时激活与权重带宽减半。但同为 16 个比特，**IEEE 754 半精度 `FP16`** 与 Google Brain 提出的 **`BF16`（Brain Float 16）** 在大模型训练中的命运却天差地别。

秘密全藏在 16 个二进制位的切分比例里。任意二进制浮点数都由**符号位（Sign，决定正负）**、**指数位（Exponent，决定能表示多大/多小的数量级跨度）**与**尾数位（Mantissa / Fraction，决定有效数字的小数精度）**三部分拼成：

```text
FP32 (32 bits = 1 符号 + 8 指数 + 23 尾数) —— 动态范围极宽 (~3.4e38)，精度极高
[ S (1) ][ Exponent (8 bits) ][        Mantissa (23 bits)        ]

FP16 (16 bits = 1 符号 + 5 指数 + 10 尾数) —— 砍掉指数保精度，最大仅 65504！极易溢出！
[ S (1) ][ Exp (5) ][ Mantissa (10 bits) ]

BF16 (16 bits = 1 符号 + 8 指数 + 7 尾数)  —— 完整继承 FP32 的 8 位指数！绝不轻易溢出！
[ S (1) ][ Exponent (8 bits) ][ Mant (7) ]
```

我们把三种格式的关键数值边界摆上对比台：

| 浮点格式 | 比特分配（符号/指数/尾数） | 最大可表示正数 | 最小非零次正规数 | 机械精度 $\epsilon$（$1.0$ 附近步长） | 大模型训练核心表现 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`FP32`** | `1 / 8 / 23` | $\approx 3.40 \times 10^{38}$ | $\approx 1.4 \times 10^{-45}$ | $2^{-23} \approx 1.19 \times 10^{-7}$ | 黄金参考基准，用于主权重与累加器 |
| **`FP16`** | `1 / 5 / 10` | **$65504$** | $\approx 5.96 \times 10^{-8}$ | $2^{-10} \approx 9.77 \times 10^{-4}$ | 指数太窄！激活平方易超 $65504$ 变 `Inf`，微小梯度易下溢变 `0`，必须配动态 Loss Scaling |
| **`BF16`** | `1 / 8 / 7` | $\approx 3.39 \times 10^{38}$ | $\approx 9.2 \times 10^{-41}$ | $2^{-7} = 0.0078125$ | **指数与 FP32 同宽！** 无需 Loss Scaling 即可稳健前向反向，但必须配 FP32 主权重 |

请特别注意表格最后一行的双向洞察：
1. **为什么 `FP16` 容易训练崩盘？** 在深层 Transformer 的注意力打分或 SwiGLU 前馈层中，中间值偶尔超过 `65504` 家常便饭，一旦用 `FP16` 存储就会瞬间变成 `inf` 并传染成满屏 `NaN`；反之，深层微小梯度若落在 $10^{-8}$ 量级，在 `FP16` 中会直接下溢归零（梯度消失）。
2. **为什么 `BF16` 稳如磐石，却仍离不开 `FP32` 主权重（Master Weights）？** `BF16` 只有 7 位尾数，在数值 `1.0` 附近的最小可分辨台阶高达 $2^{-7} \approx 0.0078$。假设某权重当前为 `1.0`，本步算出的更新量 $-\eta \cdot g = +0.0005$，如果直接在 `BF16` 上相加，结果会被舍入回原地的 `1.0`（**参数更新停滞 / Swamping**）！因此在混合精度训练中，矩阵乘法用高速 `BF16`，而每次梯度更新则加到 `FP32` 主权重副本上，再拷回 `BF16` 参与下一步前向。

用几行 NumPy 位操作亲眼见证这三个物理现象：

```python
import numpy as np


def fp32_to_bf16_sim(arr_fp32: np.ndarray) -> np.ndarray:
    """通过截断 IEEE 754 FP32 低 16 位尾数，精确模拟 BF16 的 8 位指数与 7 位尾数特性。"""
    x = np.asarray(arr_fp32, dtype=np.float32)
    bits = x.view(np.uint32)
    rounding_bias = np.uint32(0x00007FFF) + ((bits >> np.uint32(16)) & np.uint32(1))
    bf16_bits = (bits + rounding_bias) & np.uint32(0xFFFF0000)
    return bf16_bits.view(np.float32)


test_vals = np.array([70000.0, 1e-8, 1.0005], dtype=np.float32)
with np.errstate(over="ignore"):
    for v in test_vals:
        v_fp16 = np.float16(v)
        v_bf16 = fp32_to_bf16_sim(v)
        print(f"FP32={float(v):<10.6g} | FP16={float(v_fp16):<10.6g} | BF16={float(v_bf16):<10.6g}")
```

运行输出：

```text
FP32=70000      | FP16=inf        | BF16=70144     
FP32=1e-08      | FP16=0          | BF16=1.00117e-08
FP32=1.0005     | FP16=1.00098    | BF16=1         
```

三行输出精准印证了全部理论：`70000` 让 `FP16` 当场爆成 `inf`，`1e-8` 让 `FP16` 下溢成 `0`，而 `BF16` 两关全过；同时第三行 `1.0005` 在 `BF16` 下被舍入为 `1`，直观解释了为什么优化器主权重必须留在 `FP32` 中。

### 3.2 算子融合（Kernel Fusion）与科学调优闭环

除了降低单个数值的比特宽度，现代训练与推理加速的另一大支柱是**减少数据在慢速显存（HBM）与高速片上缓存（SRAM）之间的往返搬运**。

以标准自注意力为例：朴素实现需要先算出形状为 $T \times T$ 的打分矩阵 $S = Q K^\top / \sqrt{d_k}$ 写回显存 HBM，再从 HBM 读出来算 `Softmax` 写回 HBM，最后再读出来乘 $V$——当 $T = 32768$ 时，光读写这张巨大的中间矩阵就会把显存带宽堵死！而 **FlashAttention（Dao et al., 2022）** 与编译器算子融合（如 `torch.compile`、Fused AdamW、Fused RMSNorm）利用分块（Tiling）与在线归一化数学恒等式，直接在微小的片上 SRAM 内一口气跑完 `Q @ K^T -> Mask -> Softmax -> @ V`，完全不向 HBM 落盘 $T \times T$ 矩阵，实现**零近似误差下的数倍加速与线性激活显存**！

在真实工程中面对五花八门的“加速技巧”时，切忌一上来盲目堆叠所有开关，而应严格遵循**单变量受控调优闭环**：

```text
跑通 FP32/BF16 正确性基线 ──► 用 Profiler 定位真瓶颈（算力墙 vs 显存带宽墙 vs CPU 数据加载墙）
                                          │
      ◄──── 校验损失曲线与输出数值等价性 ◄──┴──► 每次仅开启 1 项优化并实测端到端吞吐与显存峰值
```

---

## 4. 自回归推理核心引擎：为什么不缓存 KV 会退化成 `O(T^2)`？

### 4.1 因果掩码下的“无用功”解剖

回到自回归生成的第 $t$ 步：模型手里已有序列 $x_1, x_2, \dots, x_t$，目标是预测第 $t+1$ 个词。根据 [04 · Transformer 与 GPT 架构](./04-Transformer与GPT架构.md) 学过的因果自注意力（Causal Self-Attention），预测下一个词所需的 Logits **只取决于当前最后一个位置 $t$ 的输出隐向量 $\boldsymbol{o}_t$**：

$$\boldsymbol{o}_t = \sum_{j=1}^{t} \alpha_{t,j} \boldsymbol{v}_j, \qquad \alpha_{t,j} = \frac{\exp(\boldsymbol{q}_t \boldsymbol{k}_j^\top / \sqrt{d_k})}{\sum_{m=1}^{t} \exp(\boldsymbol{q}_t \boldsymbol{k}_m^\top / \sqrt{d_k})}$$

请紧盯上式里的三个角色：
1. **谁在发问？** 只有当前最新到达的第 $t$ 个词的查询向量 $\boldsymbol{q}_t = \boldsymbol{x}_t W_Q \in \mathbb{R}^{1 \times d_k}$！历史查询向量 $\boldsymbol{q}_1, \dots, \boldsymbol{q}_{t-1}$ 早在前面几步就已经完成了各自预测历史词的使命，第 $t$ 步根本用不着它们。
2. **历史键值变没变？** 由于因果掩码严格禁止前文偷看后文，当第 $t$ 个新词拼接到末尾时，前 $t-1$ 个位置在每一层的输入隐状态 $\boldsymbol{x}_1, \dots, \boldsymbol{x}_{t-1}$ **一个比特都不会改变**！因此它们的键 $\boldsymbol{k}_1, \dots, \boldsymbol{k}_{t-1}$ 与值 $\boldsymbol{v}_1, \dots, \boldsymbol{v}_{t-1}$ 也恒定不变。

如果我们偷懒**不缓存历史 K/V**，每生成一个新词都把完整序列 `x[1:t]` 整条喂进模型重算一遍，会发生什么灾难？

```text
【无 KV Cache】第 t 步：把 x_1..x_t 全部重乘 W_Q, W_K, W_V，算完整 t x t 注意力矩阵，最后只取第 t 行！
  步 1: 投影 [x_1]             (算 1 个词)
  步 2: 投影 [x_1, x_2]        (重算 x_1，共算 2 个词)
  ...
  步 T: 投影 [x_1, ..., x_T]   (重算前 T-1 个词，共算 T 个词！)
  ==> 累计线性投影次数 = 1 + 2 + ... + T = T(T+1)/2 = O(T^2)！累计注意力矩阵计算飙升至 O(T^3)！

【启用 KV Cache】第 t 步：只对新词 x_t 算 q_t, k_t, v_t，把 k_t, v_t 追加进显存缓存，用 q_t 查全表！
  步 t: x_t (1, D) ──► q_t (1, d_k) ──► 与 K_cache (t, d_k) 内积 ──► 加权 V_cache (t, d_k) ──► o_t (1, d_k)
  ==> 累计线性投影次数严格降回 1 + 1 + ... + 1 = T = O(T)！注意力总计算降回 O(T^2)！
```

这就是面试与工程中最核心的复杂度定论：在生成长度为 $T$ 的序列时，不缓存 KV 会使线性投影与 FFN 的总计算量从理想的 **`O(T)` 退化为重复计算的 `O(T^2)`**（注意力交互项更是从 `O(T^2)` 恶化为 `O(T^3)`）！而开启 **KV Cache** 后，单步解码只需投影当前 `1` 个 Token，彻底消灭了所有历史重算。

### 4.2 纯 NumPy 逐位等价与算力骤降验证

口说无凭，我们直接用纯 NumPy 编写一套自回归循环，对比“每步全量重算带因果掩码的注意力”与“仅投影单步新词并追加 KV Cache”两种路径，检验它们在连续生成 16 步后的数值一致性与投影工作量：

```python
import math
import numpy as np


def softmax(x: np.ndarray) -> np.ndarray:
    shifted = x - np.max(x, axis=-1, keepdims=True)
    exp_x = np.exp(shifted)
    return exp_x / np.sum(exp_x, axis=-1, keepdims=True)


rng = np.random.default_rng(42)
d_model, d_k = 8, 8
W_Q = rng.normal(0, 0.2, size=(d_model, d_k))
W_K = rng.normal(0, 0.2, size=(d_model, d_k))
W_V = rng.normal(0, 0.2, size=(d_model, d_k))
W_next = rng.normal(0, 0.2, size=(d_k, d_model))

x_init = rng.normal(0, 1.0, size=(1, d_model))
T_steps = 16

# 方案 A：无 KV Cache（每步把历史序列从头拼接，全量重算 Q, K, V 与因果掩码注意力）
seq_no_cache = x_init.copy()
out_no_cache = []
proj_tokens_no_cache = 0
for step in range(T_steps):
    L_curr = seq_no_cache.shape[0]
    Q_all = seq_no_cache @ W_Q
    K_all = seq_no_cache @ W_K
    V_all = seq_no_cache @ W_V
    proj_tokens_no_cache += L_curr
    scores = (Q_all @ K_all.T) / math.sqrt(d_k)
    causal_mask = np.triu(np.ones((L_curr, L_curr), dtype=bool), k=1)
    scores = np.where(causal_mask, -np.inf, scores)
    attn_out = softmax(scores) @ V_all
    last_out = attn_out[-1:]
    out_no_cache.append(last_out[0])
    next_token_emb = np.tanh(last_out @ W_next)
    seq_no_cache = np.concatenate([seq_no_cache, next_token_emb], axis=0)

# 方案 B：启用 KV Cache（每步仅对当前 1 个新 Token 算 q_t, k_t, v_t，追加进缓存）
curr_token = x_init.copy()
k_cache = np.empty((0, d_k))
v_cache = np.empty((0, d_k))
out_with_cache = []
proj_tokens_cached = 0
for step in range(T_steps):
    q_t = curr_token @ W_Q
    k_t = curr_token @ W_K
    v_t = curr_token @ W_V
    proj_tokens_cached += 1
    k_cache = np.concatenate([k_cache, k_t], axis=0)
    v_cache = np.concatenate([v_cache, v_t], axis=0)
    scores_t = (q_t @ k_cache.T) / math.sqrt(d_k)
    last_out = softmax(scores_t) @ v_cache
    out_with_cache.append(last_out[0])
    curr_token = np.tanh(last_out @ W_next)

arr_no_cache = np.stack(out_no_cache)
arr_cached = np.stack(out_with_cache)
max_diff = float(np.max(np.abs(arr_no_cache - arr_cached)))
print(f"生成 {T_steps} 步最大绝对误差: {max_diff:.2e} | 逐位等价: {np.allclose(arr_no_cache, arr_cached)}")
print(f"QKV 投影累计处理 Token 数: 无缓存={proj_tokens_no_cache} vs 有缓存={proj_tokens_cached} (节省 {(1 - proj_tokens_cached/proj_tokens_no_cache)*100:.1f}%)")
```

运行输出：

```text
生成 16 步最大绝对误差: 0.00e+00 | 逐位等价: True
QKV 投影累计处理 Token 数: 无缓存=136 vs 有缓存=16 (节省 88.2%)
```

哪怕只是短短 16 步，无缓存路径已经白白做了 $\frac{16 \times 17}{2} = 136$ 次词投影，而 KV Cache 只需 `16` 次，且 16 步累计输出误差为 `0.00e+00`！（注：真实推理引擎会预先在显存中按页分配连续缓冲区如 PagedAttention，绝不会在循环里频繁调用 `concatenate` 触发内存重分配。）

### 4.3 KV Cache 显存计算公式与空间代价

天下没有免费的午餐，KV Cache 是典型的**空间换时间**。对于拥有 $L$ 层 Transformer、每层含 $H_{kv}$ 个键值头、每头维度为 $d_h$、批大小为 $B$、当前缓存序列总长为 $S$、每元素占 $b$ 字节的模型，其 KV 有效载荷显存公式为：

$$M_{\text{KV}} = 2 \times L \times B \times S \times H_{kv} \times d_h \times b$$

这里的因子 `2` 代表 **Key 和 Value 各存一份**。不妨手算一个经典 Llama-2-7B 模型（$L=32, H_{kv}=32, d_h=128$，采用 `FP16` 即 $b=2$ 字节）：
- **每增加 1 个 Token**，KV Cache 增长 $2 \times 32 \times 1 \times 1 \times 32 \times 128 \times 2 = 524,288\text{ Bytes} = 0.5\text{ MiB}$；
- 当单条长对话走到 $S = 8192$ 个 Token 时，仅这一条请求的缓存就要吃掉 $8192 \times 0.5\text{ MiB} = 4\text{ GiB}$ 显存；若服务端同时并发 $B = 16$ 个长上下文用户，仅 KV Cache 就高达 **$64\text{ GiB}$**，远超 14 GB 的模型权重本身！这正是第 09 章 **GQA（分组查询注意力）** 与 **MLA（多头潜在注意力）** 诞生的直接驱动力。

---

## 5. LoRA 低秩适配：四两拨千斤微调百亿大模型

### 5.1 内在维度假说与低秩分解结构

既然全量微调 7B 模型需要上百 GB 显存，还要为每个下游任务单独存一份 14 GB 的庞大权重文件，有没有办法只改动极小一部分自由度就让模型学会新技能？

研究发现（Aghajanyan et al., 2020; Hu et al., 2021），预训练大模型在适配具体下游任务时，权重改变量 $\Delta W = W' - W_0$ 具有极低的**内在秩（Intrinsic Rank）**——就像一位已经精通人体解剖与空间力学的雕塑大师，改学捏制茶壶时无需重塑整套神经肌肉系统，只需在几个关键发力方向上做协同微调。

**LoRA（Low-Rank Adaptation）** 据此将原本形状庞大的全秩更新矩阵 $\Delta W \in \mathbb{R}^{d_{\text{out}} \times d_{\text{in}}}$ 拆解为两个极窄的“瘦长矩阵”之积：

$$W' = W_0 + \Delta W = W_0 + \frac{\alpha}{r} B A$$

其中：
- $W_0 \in \mathbb{R}^{d_{\text{out}} \times d_{\text{in}}}$：预训练基座原始权重，在微调全程**彻底冻结（`requires_grad=False`）**，不分配任何梯度与 AdamW 动量显存！
- $A \in \mathbb{R}^{r \times d_{\text{in}}}$：**降维投影矩阵**，将 $d_{\text{in}}$ 维输入压缩进极低维的瓶颈子空间 $r$（通常 $r \in \{8, 16, 32, 64\} \ll \min(d_{\text{in}}, d_{\text{out}})$）；
- $B \in \mathbb{R}^{d_{\text{out}} \times r}$：**升维恢复矩阵**，将 $r$ 维特征重新映射回 $d_{\text{out}}$ 维输出空间；
- $\frac{\alpha}{r}$：**缩放系数（Scaling Factor）**。超参数 $\alpha$ 通常固定（如 $\alpha = 32$），除以秩 $r$ 的精妙之处在于：当我们尝试把秩从 $r=8$ 调大到 $r=16$ 时，$\frac{\alpha}{r}$ 自动平衡了内积求和项数的增加，无须每次改 $r$ 都重新网格搜索学习率！

用张量流向图直观俯瞰双分支前向与推理合并：

```text
                 冻结主干分支 (无优化器状态)
            ┌───────────────────────────────┐
            │        W_0 (4096 x 4096)      │───┐
输入 x ─────┤                               │   ├───► (+) ───► 输出 h = x W_0^T + (α/r)(x A^T) B^T
(B, 4096)   │   A (16x4096)    B (4096x16)  │   │
            └─► [ 高斯随机 ] ─► [ 全零初始化 ] ─┘
                 可训练低秩旁路 (仅 0.78% 参数！)

推理部署时直接离线合并：W_merged = W_0 + (α/r) B A (仍为单个 4096x4096 矩阵，额外推理延迟 = 0！)
```

### 5.2 灵魂追问：为什么 $B$ 必须全零初始化，且 $A$ 绝不能同时全零？

观察上图中的初始化规则：**$A$ 采用零均值高斯（或 Kaiming 均匀）随机初始化，而 $B$ 严格初始化为全零矩阵 $\mathbf{0}$**。这两条看似简单的规定，缺一不可：

1. **为什么 $B$ 必须初始化为 $\mathbf{0}$？** 在训练刚开始的第 $0$ 步，$B = \mathbf{0}$ 保证了旁路乘积 $\Delta W = \frac{\alpha}{r} B A = \mathbf{0}$，此时 $W' = W_0$ 严格成立！这意味着挂上 LoRA 插件的瞬间，网络输出与原版预训练基座**逐比特完全一致（零初始扰动）**，不会像注入随机噪声那样破坏基座千辛万苦学好的语言与视觉表征。
2. **那为什么不干脆把 $A$ 和 $B$ 都设成 $\mathbf{0}$？** 让我们写出损失 $\mathcal{L}$ 关于 $A$ 和 $B$ 的反向传播链式求导公式（记上游关于等效权重的梯度为 $G = \frac{\partial \mathcal{L}}{\partial W'} \in \mathbb{R}^{d_{\text{out}} \times d_{\text{in}}}$）：
   $$\frac{\partial \mathcal{L}}{\partial B} = \frac{\alpha}{r} G A^\top, \qquad \frac{\partial \mathcal{L}}{\partial A} = \frac{\alpha}{r} B^\top G$$
   一眼就能看出破绽！如果 $A = \mathbf{0}$ **且** $B = \mathbf{0}$，那么第 $0$ 步算出的 $\frac{\partial \mathcal{L}}{\partial B} = \mathbf{0}$ **且** $\frac{\partial \mathcal{L}}{\partial A} = \mathbf{0}$——两个矩阵的梯度全死锁在零点，优化器永远迈不出第一步！而采用“**$A$ 随机非零 + $B$ 全零**”的非对称设计：第 $0$ 步虽然 $\frac{\partial \mathcal{L}}{\partial A} = \mathbf{0}$，但 $\frac{\partial \mathcal{L}}{\partial B} = \frac{\alpha}{r} G A^\top \neq \mathbf{0}$ 会率先把 $B$ 更新为非零矩阵；紧接着第 $1$ 步 $B \neq \mathbf{0}$ 立刻解锁 $\frac{\partial \mathcal{L}}{\partial A} \neq \mathbf{0}$，双矩阵顺利进入协同进化！

### 5.3 为什么 `r=16` 能省下超过 99% 的可训练参数？

拿 7B 模型中最典型的 `4096 x 4096` 投影矩阵手算一笔硬账：
- 原线性层参数量：$4096 \times 4096 = 16,777,216$（约 1678 万）；
- 注入 `r = 16` 的 LoRA 后，可训练参数仅为 $A$（$16 \times 4096$）加上 $B$（$4096 \times 16$）：
  $$N_{\text{LoRA}} = 2 \times 16 \times 4096 = 131,072 \quad \left(\text{仅占原层的 } \frac{131,072}{16,777,216} = \frac{1}{128} \approx 0.78\%\right)$$
- **整整省去了 $99.22\%$ 的可训练参数及对应的 FP32 主权重与 AdamW 动量状态！**
- 更妙的是，如果在训练前把冻结的基座 $W_0$ 进一步用 4-bit 正态浮点（`NF4`）压缩存储，前向计算时再即时反量化为 `BF16` 与 LoRA 旁路相加——这就是著名的 **QLoRA（Dettmers et al., 2023）**，它直接把 7B 模型的权重驻留显存从 `14 GB` 再砍到约 `3.8 GB`！

下面用纯 NumPy 完整验证 LoRA 参数压缩率、第 0 步零扰动、非对称初始化破缺以及推理期单矩阵无损合并：

```python
import numpy as np

rng_lora = np.random.default_rng(7)
d_out, d_in, rank, alpha = 4096, 4096, 16, 32.0
scaling = alpha / rank

full_params = d_out * d_in
lora_params = rank * d_in + d_out * rank
saving_pct = (1.0 - lora_params / full_params) * 100.0
print(f"4096x4096 线性层全量参数: {full_params:,} | LoRA(r=16) 参数: {lora_params:,} | 节省: {saving_pct:.2f}%")

W0 = rng_lora.normal(0, 0.02, size=(64, 64))
A = rng_lora.normal(0, 0.02, size=(4, 64))  # 高斯随机初始化
B = np.zeros((64, 4))                        # 全零初始化
x_sample = rng_lora.normal(0, 1.0, size=(8, 64))
y_base = x_sample @ W0.T
y_lora_init = x_sample @ W0.T + scaling * ((x_sample @ A.T) @ B.T)
print(f"训练第 0 步输出最大偏差: {np.max(np.abs(y_base - y_lora_init)):.1f} (严格零扰动)")

grad_out = rng_lora.normal(0, 1.0, size=(8, 64))
grad_W_prime = grad_out.T @ x_sample
grad_B_normal = scaling * (grad_W_prime @ A.T)
grad_B_both_zero = scaling * (grad_W_prime @ np.zeros_like(A).T)
print(f"A随机+B全零 -> ||grad_B||={np.linalg.norm(grad_B_normal):.4f} | 若A与B皆全零 -> ||grad_B||={np.linalg.norm(grad_B_both_zero):.4f}")

B_trained = B - 0.05 * grad_B_normal
A_trained = A - 0.05 * (scaling * (B_trained.T @ grad_W_prime))
y_dual_branch = x_sample @ W0.T + scaling * ((x_sample @ A_trained.T) @ B_trained.T)
W_merged = W0 + scaling * (B_trained @ A_trained)
y_merged = x_sample @ W_merged.T
print(f"双分支推理 vs 合并单矩阵推理最大误差: {np.max(np.abs(y_dual_branch - y_merged)):.2e}")
```

运行输出：

```text
4096x4096 线性层全量参数: 16,777,216 | LoRA(r=16) 参数: 131,072 | 节省: 99.22%
训练第 0 步输出最大偏差: 0.0 (严格零扰动)
A随机+B全零 -> ||grad_B||=16.8865 | 若A与B皆全零 -> ||grad_B||=0.0000
双分支推理 vs 合并单矩阵推理最大误差: 7.11e-15
```

> **工程清醒剂**：请牢记，可训练参数省去 `99.22%`，**绝不等于总训练显存也缩减 99%**！因为冻结的基座权重 $W_0$ 和前向激活张量依然要住在显存里（见下一节精确核算）。同时，现代实践建议将 LoRA 同时挂载到注意力层（`q_proj, k_proj, v_proj, o_proj`）与前馈层（`gate_proj, up_proj, down_proj`），在相同参数预算下往往比只挂 `Q, V` 收敛效果更稳健。

---

## 6. 具身智能深度融合：单卡微调 7B VLA 与机载动作闭环优化

现在，我们把本章学到的混合精度、LoRA 与 KV Cache 三把利剑，直接插进真实的**视觉-语言-动作大模型（VLA，如 OpenVLA-7B）**机器人工作流中！

### 6.1 为什么 LoRA 与 KV Cache 是具身机器人的“生命线”？

在典型桌面双臂或单臂操作任务中（例如指令 `"pick up the espresso cup and place it on the saucer"`），以 **OpenVLA-7B** 为代表的自回归 VLA 模型在每一个控制周期（Control Tick）都会执行如下流水线：
1. **多模态前缀编码（288 Tokens）**：腕部/第三视角相机图像经视觉编码器切分为 `256` 个视觉 Patch Token，拼上 `32` 个自然语言指令与关节本体状态 Token，构成长 $T_{\text{prefix}} = 288$ 的上下文前缀；
2. **连续动作离散自回归解码（7 Action Tokens）**：模型基于该前缀，依次自回归吐出 7 个自由度的离散动作分箱 Token：`[Δx, Δy, Δz, Δroll, Δpitch, Δyaw, gripper]`，随后反量化为物理位姿增量下发给底层阻抗控制器。

在这个闭环里，本章的三项技术直接决定了你的机器人实验室能否运转：
- **训练侧（单卡微调新工位技能）**：实验室刚采集了 200 条抓取异形零件的遥操作轨迹，想微调 7B VLA。全量 AdamW 训练需要逾 `104 GiB` 显存，普通工作站望洋兴叹；而启用 **`BF16 + LoRA(r=16)`** 后总显存骤降至约 `16.4 GiB`（配合 **NF4 QLoRA** 更是压到约 `6.9 GiB`），单张消费级 24 GB RTX 4090 一下午就能训完！
- **多技能热切换（Multi-Skill Adapter Hot-Swap）**：一台家庭服务机器人无需在机载电脑（如 NVIDIA Jetson AGX Orin）里塞入十几个各占 14 GB 的大模型；只需常驻**一份冻结的 7B 骨干权重**，当任务从“叠衣服”切换到“开抽屉”或“倒水”时，只需毫秒级切换约 `110 MB` 的轻量 LoRA 适配器矩阵！
- **推理侧（控制频率生死线）**：机械臂闭环控制对延迟极度敏感——如果每吐出 7 个动作 Token 都不开 KV Cache，模型就要把那 `288` 个沉重的视觉+语言前缀反复重算 7 遍（累计投影 `2037` 个 Token），控制频率会跌破 3 Hz 导致机械臂一顿一顿抽搐；而开启 **Prefill + KV Cache** 后，每帧图像只需做 **1 次 288-Token Prefill**，随后 6 个动作维度只需单步投影（累计仅 `294` 个 Token，理论投影工作量骤降近 **7 倍**）！

```text
机载 7B VLA 单控制周期（Control Tick）流水线与显存复用全景：
[腕部相机 256 Patch] + [语言指令 24 Tok] + [关节角 8 Tok] ──► (1 次并行 Prefill, 产出 Δx 并写入 KV Cache)
                                                                       │
        ┌──────────────────────────────────────────────────────────────┘
        ▼ 冻结共享 7B 骨干 + 当前技能 LoRA 旁路 (如 lora_pick_cup, ~110 MB)
[逐维自回归 Decode x 6 步]：Δx ─► Δy ─► Δz ─► Δroll ─► Δpitch ─► Δyaw ─► gripper (每步仅算 1 个新词！)
        │
        ▼ 反量化 + 底层 C++ 力矩与工作空间安全限幅护栏
[下发 7-DoF 安全位姿增量至实时控制器]
```

### 6.2 实战核算：7B VLA 显存与机载 KV Cache 审计器

我们用纯 Python 编写一段具身系统审计脚本，精确核算 7B VLA 在三种训练配置下的显存门槛，以及单次 7-DoF 动作解码的 KV Cache 收益：

```python
psi_total = 7.0e9
psi_lora = 56.0e6  # r=16 覆盖全线性层约占总参数 0.8%
vram_full_ft_gb = (psi_total * 16) / (1024**3)
vram_lora_bf16_gb = (psi_total * 2 + psi_lora * 16) / (1024**3) + 2.5
vram_qlora_nf4_gb = (psi_total * 0.55 + psi_lora * 16) / (1024**3) + 2.5

# 具身闭环：256 视觉 Patch + 32 语言与关节状态 = 288 前缀 Token，连续自回归解码 7 个动作维度 Token
prefix_len, action_dof = 288, 7
uncached_proj_tokens = sum(prefix_len + i for i in range(action_dof))
cached_proj_tokens = prefix_len + (action_dof - 1)  # 1 次 Prefill(288) + 6 次单步 Decode(1)
kv_vla_mb = (2 * 32 * 1 * (prefix_len + action_dof) * 32 * 128 * 2) / (1024**2)

print(f"7B VLA 微调显存 -> 全量AdamW: {vram_full_ft_gb:.1f} GiB | BF16+LoRA: {vram_lora_bf16_gb:.1f} GiB | NF4+QLoRA: {vram_qlora_nf4_gb:.1f} GiB")
print(f"7-DoF 动作解码投影 Token 总量 -> 无缓存: {uncached_proj_tokens} vs KV缓存: {cached_proj_tokens} (加速比潜力: {uncached_proj_tokens / cached_proj_tokens:.2f}x)")
print(f"单帧闭环 (295 Token) FP16 KV Cache 显存占用: {kv_vla_mb:.2f} MiB")
```

运行输出：

```text
7B VLA 微调显存 -> 全量AdamW: 104.3 GiB | BF16+LoRA: 16.4 GiB | NF4+QLoRA: 6.9 GiB
7-DoF 动作解码投影 Token 总量 -> 无缓存: 2037 vs KV缓存: 294 (加速比潜力: 6.93x)
单帧闭环 (295 Token) FP16 KV Cache 显存占用: 147.50 MiB
```

同时请注意一条具身 KV Cache 的特殊边界：在纯文本聊天中，上一轮对话的 KV Cache 可以一直保留复用；但在机器人闭环控制中，**每一帧新拍到的相机图像（256 个视觉 Token）都会随机械臂运动而实时变化**——因此只有纯文本任务指令（如 `"pick up the cup"`）的系统前缀可以跨控制帧做 Prefix Cache 复用，而视觉特征区的 KV Cache 必须在每一帧相机采样后重新刷新 Prefill！

---

## 7. 具身连接点：从本章通往机器人技术栈

本章建立的计算与显存账本，是贯穿后续大模型工程与机器人部署课的通用标尺：
- **从 KV Cache 容量公式到现代骨干架构进化**：刚刚我们看到标准 32 头 MHA 在长序列下 KV Cache 膨胀迅猛，进入 [09 · 现代语言模型架构与高级生成](./09-现代语言模型架构与生成.md) 后，你将亲手实现 **GQA 分组查询注意力** 与 **投机采样**，把机载缓存与解码延迟再砍一刀。
- **从 LoRA 数学原理到生产级微调流水线**：本章手写了 LoRA 的矩阵与梯度原理，完整的 Hugging Face PEFT 配置、目标模块选择与分布式微调实战衔接 [04 · 微调与参数高效适配](../llm-engineering/04-微调与参数高效适配.md) 及 [15 · 训练资源与数值量化实现](../llm-engineering/15-训练资源与数值量化实现.md)。
- **从 PagedAttention 到高吞吐推理引擎**：关于非连续显存页管理、FlashAttention 在线 Softmax 切片与严格推测解码工程，详见 [14 · Transformer 推理与规模设计](../llm-engineering/14-Transformer推理与规模设计.md)。
- **从 7B VLA 微调走向真机安全部署**：在具身核心课 [10 · VLA 基础模型：π₀ 与 OpenVLA](../embodied-core/15-VLA-Foundation-Models-OpenVLA-Pi0-RTC.md) 与 [08 · 遥操作与 Sim2Real 真机部署](../embodied-core/13-Whole-Body-Teleop-and-Sim2Real-Safety.md) 中，你将看到微调后的 VLA 如何接入底层 C++ 实时力控安全包络。

---

## 8. 常见误区

- **误以为“LoRA 可训练参数降到 1%，总训练显存也会跟着降到 1%”**：LoRA 省掉的是新增参数的梯度与 AdamW 动量状态，但冻结的基座权重（7B BF16 仍占约 14 GB）与前向中间激活值依然常驻显存；若要连基座显存一起压缩，需叠加 4-bit 量化（QLoRA）与激活检查点。
- **把 LoRA 的 $A$ 和 $B$ 两个矩阵同时初始化为全零**：两者皆为零会使反向传播对 $A$ 和 $B$ 的偏导数同时恒等于零，陷入鞍点彻底无法训练；正确做法永远是 **$A$ 随机初始化、$B$ 全零初始化**。
- **误以为开启 KV Cache 后，长上下文注意力的计算复杂度就变成了 `O(1)`**：KV Cache 免除的是**历史 Token 的 QKV 投影与 FFN 重复计算**，但当前新词的 $\boldsymbol{q}_t$ 依然必须与缓存中全部 $t$ 个历史 $\boldsymbol{k}_j, \boldsymbol{v}_j$ 做内积并从显存搬运它们，单步注意力访存量仍随上下文长度 $t$ 线性增长。
- **用逐元素硬截断替代全局范数梯度裁剪**：逐元素截断会改变梯度向量的空间指向，破坏下降方向；工程中应优先按全局 L2 范数等比缩放。
- **在 VLA 闭环控制中盲目跨帧复用视觉 Token 的 KV Cache**：机械臂运动后环境图像已改变，冻结旧帧视觉 KV 会导致机器人变成“刻舟求剑”的瞎子；跨帧只能复用静态系统提示与语言指令前缀。

---

## 小结

- 大模型**训练优化**围绕收敛稳定性与“$16\Psi$ + 激活”显存上限展开，依靠学习率预热退火、全局范数梯度裁剪与梯度累积保驾护航；**推理优化**则围绕算力受限的 **Prefill（决定 TTFT）** 与访存带宽受限的 **Decode（决定 TPOT）** 两阶段展开。
- **BF16** 保留了与 `FP32` 完全一致的 **8 位指数位**，根治了 `FP16` 最大仅 `65504` 易溢出、微小梯度易下溢的顽疾，但因其仅 7 位尾数，优化器更新仍需维护 **`FP32` 主权重副本**。
- 自回归解码若不开启 **KV Cache**，每步重算历史前缀会使总投影工作量从 `O(T)` 退化为 `O(T^2)`；开启缓存后输出逐位等价且算力骤降，显存占用严格服从 $2 L B S H_{kv} d_h b$。
- **LoRA** 通过 $W' = W_0 + \frac{\alpha}{r} B A$（$B=\mathbf{0}$ 实现零初始扰动，$A$ 随机破缺对称性）可削减逾 99% 可训练参数，在推理时又能零延迟合并回原权重，使单张消费级显卡微调 7B VLA 与机载多技能热切换成为现实。

---

## 练习与参考答案

1. **为什么在 7B 模型全量混合精度 AdamW 训练中，即便每参数权重只占 2 字节（BF16），稳态显存却至少需要约 $16\Psi \approx 112\text{ GB}$？**
   - **参考答案**：除 `BF16` 前向权重（2B）和 `BF16` 梯度（2B）外，为避免 7 位尾数舍入吞没微小更新，优化器还必须常驻 `FP32` 主权重副本（4B）、`FP32` 一阶动量 $m$（4B）与 `FP32` 二阶方差 $v$（4B），合计每参数 16 字节，此外还需额外显存存放前向激活值。
2. **当生成序列长度从 $S=4096$ 翻倍至 $S=8192$ 时，标准 MHA 的 KV Cache 显存如何变化？开启 KV Cache 后，生成第 $8192$ 个词时还需要读取前 $8191$ 个词的 K 和 V 吗？**
   - **参考答案**：由公式 $M_{\text{KV}} = 2 L B S H_{kv} d_h b$ 可知，其他超参数不变时 KV Cache 显存严格翻倍。生成第 $8192$ 个词时依然必须从显存读取全部前 $8191$ 个词的 Key 和 Value 来与当前 $\boldsymbol{q}_t$ 计算注意力加权，缓存只是省去了重算历史 K/V 投影的开销。
3. **对一个 `4096 x 4096` 的冻结线性层挂载 `r=16, alpha=32` 的 LoRA，可训练参数占比是多少？如果在推理上线前执行 $W_{\text{merged}} = W_0 + \frac{\alpha}{r} B A$，相比原始模型会增加多少推理延迟？**
   - **参考答案**：原参数量为 $4096^2 = 16,777,216$，LoRA 新增参数为 $2 \times 16 \times 4096 = 131,072$，占比 $1/128 \approx 0.78125\%$（节省 $99.22\%$）。离线合并后矩阵形状仍为单个 `4096 x 4096`，前向只需一次标准矩阵乘法，额外推理延迟严格为 `0`。
4. **在 OpenVLA 等自回归视觉-语言-动作模型（VLA）机载部署中，单帧输入含 256 个视觉 Token 和 32 个指令 Token，输出 7 个动作 Token。为什么单帧内部解码 7 个动作时必须开 KV Cache，而跨控制帧时却不能直接复用全部 288 个前缀缓存？**
   - **参考答案**：单帧内部连续解码 7 个动作维度时，288 个视觉与语言前缀完全固定，开启 KV Cache 可免去 6 次对 288 个前缀 Token 的重复投影，将投影工作量降低近 7 倍；但进入下一控制帧后相机画面已随机械臂运动发生改变，256 个视觉 Token 的表征必须重新编码 Prefill，仅静态语言指令前缀可跨帧复用。

---

## 参考与来源

- Hu, E. J., et al. (2021). *LoRA: Low-Rank Adaptation of Large Language Models* (ICLR 2022)：[arXiv:2106.09685](https://arxiv.org/abs/2106.09685)
- Dettmers, T., et al. (2023). *QLoRA: Efficient Finetuning of Quantized LLMs* (NeurIPS 2023)：[arXiv:2305.14314](https://arxiv.org/abs/2305.14314)
- Micikevicius, P., et al. (2018). *Mixed Precision Training* (ICLR 2018)：[arXiv:1710.03740](https://arxiv.org/abs/1710.03740)
- Kwon, W., et al. (2023). *Efficient Memory Management for Large Language Model Serving with PagedAttention (vLLM)* (SOSP 2023)：[arXiv:2309.06180](https://arxiv.org/abs/2309.06180)
- Kim, M. J., et al. (2024). *OpenVLA: An Open-Source Vision-Language-Action Model* (CoRL 2024)：[arXiv:2406.09246](https://arxiv.org/abs/2406.09246)
