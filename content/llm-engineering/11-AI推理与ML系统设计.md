# 11 · AI 推理与 ML 系统设计

> **学习目标**：从零掌握大模型推理系统的核心时空性能指标（吞吐量、Goodput、TTFT、TPOT 与 P99 尾延迟），透彻理解 Prefill 算力墙与 Decode 带宽墙的二元切换、KV Cache 显存核算、INT8/INT4 量化缩放因子、连续批处理与排队论非线性延迟爆炸规律，并能设计融合“快慢模型级联路由”与“实时看门狗降级容灾”的高可靠云边及机载具身推理架构。

> **前置建议**：建议先学习[推理与服务化](./03-推理与服务化.md)与[Transformer 推理与规模设计](./14-Transformer推理与规模设计.md)，通用工程架构背景可参考[机器学习系统与工程原则](../ai-foundations/13-机器学习系统与工程原则.md)。

---

## 1. 解剖大模型推理时间轴：吞吐量、TTFT、TPOT 与致命的 P99 尾延迟

### 1.1 一次请求在推理引擎内部经历了什么？

当你向大模型或视觉-语言-动作（VLA）服务发送一条请求并收到输出时，系统内部并非匀速运转，而是严格经历了四个串联阶段：

```text
请求到达 ──▶ [排队等待 T_queue] ──▶ [预填充 T_prefill] ──▶ [第1个Token吐出!] ──▶ [逐词解码 (L_out-1) × T_TPOT] ──▶ 完成
            |<------------- 首词延迟 TTFT ------------->|<-------------- 生成解码阶段 -------------->|
            |<---------------------------------- 端到端总延迟 T_E2E ---------------------------------->|
```

我们从零定义四个衡量推理服务命脉的核心物理指标：

1. **首词延迟（TTFT，Time To First Token）**：从客户端发出请求，到收到模型吐出的第 `1` 个输出 Token 所经历的时间。它等于请求在等待队列中的停留时间 $T_{\text{queue}}$ 加上处理全部输入上下文的预填充耗时 $T_{\text{prefill}}$：

$$T_{\text{TTFT}} = T_{\text{queue}} + T_{\text{prefill}}$$

2. **单步解码间隔（TPOT，Time Per Output Token，亦称词间延迟 ITL）**：首词吐出后，每生成后续 `1` 个新 Token 平均消耗的时间。人类流畅阅读速度约为每秒 `8`–`12` 个词（对应 TPOT $\le 80\,\text{ms}$）；而机器人输出一个含 `7` 个关节自由度的离散动作块（Action Chunk），则要求 TPOT 压缩至几毫秒量级。
3. **端到端总延迟（E2E Latency）**：若一次请求总共生成 $L_{\text{out}}$ 个输出 Token（第 1 个已计入 TTFT，剩余 $L_{\text{out}} - 1$ 个由解码阶段逐步生成），则总耗时精确满足：

$$T_{\text{E2E}} = T_{\text{TTFT}} + (L_{\text{out}} - 1) \cdot T_{\text{TPOT}}$$

我们马上做一个小规模手算检验：假设某本地推理节点的网络与排队开销为 $0.2\,\text{s}$，$1000$ 个输入 Token 的预填充耗时 $0.8\,\text{s}$（即 $T_{\text{TTFT}} = 1.0\,\text{s}$），解码速度为 $20\,\text{Tokens/s}$（即 $T_{\text{TPOT}} = 0.05\,\text{s}$）。若预期输出 $L_{\text{out}} = 101$ 个 Token，端到端总延迟为 $1.0 + 100 \times 0.05 = 6.0\,\text{s}$。如果业务要求总延迟不超过 $4.5\,\text{s}$，光把预填充优化掉 $0.2\,\text{s}$ 根本无济于事——因为解码阶段独占了 $5.0\,\text{s}$！只有通过量化提速解码，或通过结构化输出约束将输出精简至 $61$ 个 Token（$1.0 + 60 \times 0.05 = 4.0\,\text{s}$），才能真正击中瓶颈。

4. **总吞吐量（Throughput）与有效吞吐量（Goodput）**：总吞吐量指系统每秒生成的总 Token 数（`Tokens/s`）或完成的请求数（`req/s`）。但工程上切忌盲目崇拜账面峰值吞吐——如果为了凑满超大批次让用户排队苦等 `20` 秒，账面 `Tokens/s` 再高也毫无交互价值。**有效吞吐量（Goodput）**严格定义为：**单位时间内同时满足质量契约与延迟服务等级目标（SLO）的合格请求数**。

### 1.2 预测误差反例：为什么平均延迟（Mean）是掩盖车祸的温柔谎言？

假设你为一台以 $10\,\text{Hz}$（每 `100 ms` 必须下发一次速度指令）行进的室内轮式服务机器人部署了机载视觉语言导航模块。压测报告写着：*“100 次连续推理的平均延迟仅 `57.0 ms`，远低于 `100 ms` 控制周期！”* 你放心让机器人上路，结果它在走廊拐角一头撞上了玻璃门。

翻开逐帧日志才发现真相：`100` 次请求里，前 `98` 次都只花了 `42 ms`；但第 `99` 次和第 `100` 次恰逢后台内存垃圾回收与显存碎片重整，分别卡顿了 `760 ms` 和 `820 ms`！

在统计学中，将一组耗时样本从小到大排序后，排在第 $k\%$ 位置上的数值称为 **$P_k$ 分位延迟（Percentile Latency）**：

- **P50（中位数）**：代表一半请求的日常体验；
- **P95 / P99（尾延迟，Tail Latency）**：代表最慢的那 $5\%$ 或 $1\%$ 极端情况下的最坏体验。

网页聊天框遇到一次 `800 ms` 的 P99 尖刺，人类几乎毫无察觉；但在物理世界闭环控制中，**一次 `800 ms` 的 P99 卡顿尖刺意味着机器人在长达 8 个控制周期内处于“睁眼瞎”的惯性盲冲状态**！在每秒移动 $1.2\,\text{m}$ 的速度下，盲冲 $0.8\,\text{s}$ 足以冲出近一米远。这就是为什么实时 ML 系统与具身推理引擎永远以 **P99 尾延迟**而非算术平均值作为生死红线。

---

## 2. 硬件瓶颈的二元切换：算力墙、带宽墙、KV Cache 与低比特量化

### 2.1 跨学科心智模型：“一口气读完题干”与“逐字挤牙膏写答案”

许多初学者困惑：*“同一块 GPU 跑同一个大模型，为什么读入 500 个词只要几十毫秒，生成 500 个词却要慢上十倍？”*

不妨想象期末考场上的两个动作：

- **预填充阶段（Prefill）像“一目十行读完整道大题题干”**：输入的 $S$ 个提示词 Token 是同时已知的，GPU 可以把所有 Token 拼成一个大矩阵做并行矩阵乘法（GEMM）。每把模型权重从高带宽显存（HBM）搬进计算核心一次，就能同时服务几百个 Token 的计算，**算术强度（Arithmetic Intensity，每搬运 1 字节内存所能执行的浮点运算次数 $\text{FLOPs}/\text{Byte}$）极高**，此时瓶颈卡在 GPU 的峰值浮点算力上，称为**计算受限（Compute-bound）**。
- **自回归解码阶段（Decode）像“闭门逐字挤牙膏写答案”**：由于第 $t+1$ 个词严格依赖第 $t$ 个词的采样结果，单请求（`Batch = 1`）时每一步只能输入 `1` 个新 Token，矩阵-矩阵乘法退化为瘦长的矩阵-向量乘法（GEMV）。为了算出这区区 `1` 个词，GPU 依然被迫把几十亿个模型权重参数从显存完整搬进芯片寄存器一遍！计算单元绝大部分时间都在空转干等显存总线喂数据，此时瓶颈彻底切换到显存带宽上，称为**显存带宽受限（Memory-bandwidth-bound）**。

```text
[Prefill 阶段: 大矩阵乘矩阵 X(S×d) @ W(d×d)] ──▶ 搬1次权重算 S 个词 ──▶ 算力打满 (Compute-bound)
[Decode  阶段: 单向量乘矩阵 x(1×d) @ W(d×d)] ──▶ 搬1次权重只算 1 个词 ──▶ 带宽堵死 (Memory-bound)
```

我们用计算机体系结构经典的**屋顶线模型（Roofline Model）**将这一分界点精确量化。考虑一层形状为 $X_{N \times d} \cdot W_{d \times d}$ 的 FP16（每参数 `2` 字节）线性投影层，其中 $N$ 为单步同时参与计算的词元总数（Prefill 时 $N = B \cdot S$，Decode 时 $N = B$）：

- **总浮点运算量（FLOPs）**：每个输出元素需做 $d$ 次乘法与 $d$ 次加法，共计约 $2 N d^2$ FLOPs；
- **总显存搬运字节数（Bytes）**：当 $d$ 较大（如 `4096`）且 $N \ll d$ 时，显存流量主要由读取权重矩阵 $W$ 的 $2 d^2$ 字节主导；
- **算术强度（Arithmetic Intensity）**：两者相除，$d^2$ 奇迹般地直接约掉了！

$$I(N) \approx \frac{2 N d^2}{2 d^2} = N \quad (\text{FLOPs/Byte})$$

与此同时，每块芯片都有一个固定的**硬件屋脊点（Ridge Point）** $\beta_{\text{hw}} = F_{\text{peak}} / B_{\text{mem}}$（峰值算力除以显存带宽）。例如一块峰值 FP16 算力为 $85\,\text{TFLOPS}$、有效显存带宽为 $170\,\text{GB/s}$ 的边缘芯片，其屋脊点为 $\beta_{\text{hw}} = 85{,}000 / 170 = 500\,\text{FLOPs/Byte}$（数据中心 H100 约为 $295\,\text{FLOPs/Byte}$）：

```text
可达算力 (TFLOPS)
    ▲               ____________________ 算力屋顶 (Compute-bound: N >= beta_hw, 如长Prefill)
    │              /
    │             / 斜坡区斜率 = 显存带宽 (Memory-bound: N < beta_hw, 如 Batch=1 Decode)
    │            /
    └───────────┴──────────────────────▶ 算术强度 I ≈ N (FLOPs/Byte)
             屋脊点 beta_hw
```

看这张图，一切豁然开朗：单请求解码时 $N = 1 \ll \beta_{\text{hw}}$，系统死死趴在左下方斜坡最底端，硬件算力利用率不足 $1\%$！理解了屋顶线模型，你就能贯通现代推理引擎的两大核心架构优化：

- **投机解码（Speculative Decoding）**：让极轻量的草稿小模型（Draft Model）先快速连猜 $\gamma$ 个候选词，再交由目标大模型单次前向并行验证（令 $N = \gamma + 1$ 沿屋顶线斜坡右移），通过严密的拒绝采样修正保证**最终输出分布与原大模型 100% 数学等价**。
  - **小规模加速账手算**：设目标大模型单步解码耗时 $T_{\text{target}} = 25\,\text{ms}$，草稿小模型单步仅需 $T_{\text{draft}} = 3\,\text{ms}$；
  - 每轮草稿连猜 $\gamma = 4$ 个词耗 $12\,\text{ms}$，目标模型一次并行核验耗 $25\,\text{ms}$（在带宽受限区算 5 个词与算 1 个词耗时几乎相同），单轮共耗 $37\,\text{ms}$；
  - 只要平均接受 `3` 个草稿词再加目标模型自身产出的 `1` 个新词（共得 `4` 个 Token），等效 TPOT 即从 $25\,\text{ms}$ 骤降至 $37 / 4 = 9.25\,\text{ms}$，无损提速 **2.7 倍**！
- **分块预填充与 PD 分离（Chunked Prefill & Prefill-Decode Disaggregation）**：
  - **干扰根源**：若在同一张卡上突然塞进一条 $S = 8192$ 的长文本 Prefill，它会独占算力数百毫秒，导致同卡正在解码的其他请求瞬间卡壳，制造巨大的 TPOT 尾延迟尖刺；
  - **解耦方案**：现代引擎要么将长 Prefill 切成固定小块与 Decode 交错执行，要么拆分为独立的 **Prefill 算力池**与 **Decode 带宽池**，通过高速网络传输 KV Cache，彻底消除两阶段相互阻塞！

### 2.2 从零手算 KV Cache 显存账本

在自回归解码中，为了避免每生成一个新词都把前面几千个历史词重新算一遍，Transformer 会把所有历史层算出的键（Key）和值（Value）张量缓存在显存里，即 **KV Cache**。

设批大小为 $B$、当前上下文序列长度为 $S$、Transformer 层数为 $L$、每层键值注意力头数为 $n_{\text{kv}}$（采用分组查询注意力 GQA 时 $n_{\text{kv}}$ 小于查询头数 $n_q$）、单头维度为 $d_h$、每个数值占用的字节数为 $b_{\text{bytes}}$（FP16/BF16 为 `2` 字节，INT8 为 `1` 字节），则 KV Cache 占用的总显存字节数为（因子 `2` 对应 Key 和 Value 两份张量）：

$$M_{\text{KV}} = 2 \times B \times S \times L \times n_{\text{kv}} \times d_h \times b_{\text{bytes}}$$

让我们亲手算一笔典型的 **7B 模型（如融合 GQA 的现代基座：$L=32, n_{\text{kv}}=8, d_h=128$）**在 FP16（$b_{\text{bytes}}=2$）下的显存账：

- 每增加 `1` 个上下文 Token，KV Cache 增量为：$2 \times 1 \times 1 \times 32 \times 8 \times 128 \times 2 = 131{,}072\,\text{Bytes} = 128\,\text{KiB}$；
- 当单请求序列长 $S = 1024$ 时，占用 $1024 \times 128\,\text{KiB} = 128\,\text{MiB}$（`0.125 GiB`）；
- 若在云端并发服务 $B = 64$ 个长文本请求（$S = 8192$），仅 KV Cache 一项就会吞掉 $64 \times 8192 \times 128\,\text{KiB} = 64\,\text{GiB}$ 显存，远超模型权重本身！因此现代推理引擎（如 vLLM 的 PagedAttention）必须像操作系统管理虚拟内存页一样，按固定大小的块（Block/Page）动态分配、共享前缀并回收 KV 显存，彻底消灭连续预留造成的显存碎片。

### 2.3 INT8 / INT4 量化缩放因子与离群值（Outlier）隔离

既然单用户或机载边缘推理（`Batch = 1`）卡死在显存带宽上，那么把原本占 `2` 字节（16-bit）的浮点权重压缩为 `1` 字节（INT8）甚至 `0.5` 字节（INT4 / FP4），不仅能让显存占用立降 $50\% \sim 75\%$，更能让每次解码搬运的数据量同比例缩减，直接在带宽受限区换来 **2 到 3.5 倍的真实解码提速**！

最核心的 **$b$-bit 对称线性量化（Symmetric Quantization）**只需三步初等算术：给定一组浮点权重向量 $\mathbf{x}$，整数可表示的最大正值 $Q_{\max} = 2^{b-1} - 1$（INT8 时 $Q_{\max} = 127$，INT4 时 $Q_{\max} = 7$），我们算出缩放因子（Scale）$s$、取整裁剪得到整数 $q$，推理时再乘回 $s$ 还原近似值 $\hat{x}$：

$$s = \frac{\max_i |x_i|}{Q_{\max}}, \qquad q_i = \operatorname{clip}\!\left(\operatorname{round}\!\left(\frac{x_i}{s}\right), -Q_{\max}, Q_{\max}\right), \qquad \hat{x}_i = s \cdot q_i$$

**为什么直接对整张矩阵做全局 INT4 量化会让大模型“变傻”？** 研究发现，大参数 Transformer 的特定特征通道会出现幅值比普通权重/激活大十余倍的**离群值（Outliers）**。我们用仅含 `4` 个元素的极简向量 $\mathbf{x} = [0.06, -0.04, 0.05, 1.40]$ 亲手算一遍 INT4（$Q_{\max} = 7$，可表示整数集合为 $\{-7, \dots, 0, \dots, +7\}$）的量化全过程：

1. **计算全局缩放因子**：最大值由末尾离群元素 `1.40` 决定，$s = 1.40 / 7 = 0.20$；
2. **除以 $s$ 并四舍五入取整**：
   - $q_0 = \operatorname{round}(0.06 / 0.20) = \operatorname{round}(0.30) = 0$
   - $q_1 = \operatorname{round}(-0.04 / 0.20) = \operatorname{round}(-0.20) = 0$
   - $q_2 = \operatorname{round}(0.05 / 0.20) = \operatorname{round}(0.25) = 0$
   - $q_3 = \operatorname{round}(1.40 / 0.20) = \operatorname{round}(7.00) = 7$
3. **乘回 $s$ 反量化还原**：$\hat{\mathbf{x}} = [0.00, 0.00, 0.00, 1.40]$！

看到了吗？仅仅因为 `1.40` 这一个离群值撑大了标尺步长，前面三个承载细腻语义特征的常规权重 `[0.06, -0.04, 0.05]` **全部被抹成了 `0.00`**！如果我们将前三个数单独分为一组计算专属缩放因子 $s_A = 0.06 / 7 \approx 0.00857$，它们对应的量化整数便是 $[7, -5, 6]$，反量化还原为 $[0.060, -0.043, 0.051]$——精度瞬间满血复活！

这正是现代边缘量化标准——**分组量化（Group-wise Quantization，如 GPTQ / AWQ 常用的 `group_size = 32` 或 `128`）**的核心思想：每连续 `32` 个元素单独配一个专属 FP16 缩放因子 $s_g$（每参数仅额外增加 $16 / 32 = 0.5$ bit 存储开销，等效约 `4.5-bit`），把离群值的破坏半径死死关在局部小笼子里！

下面我们用 Python + `numpy` 亲手验证分组 INT4 量化的误差抑制奇迹，并核算机载边缘计算平台 **NVIDIA Jetson AGX Orin** 运行 7B VLA 模型时的显存与控制频率变化：

```python
import numpy as np

rng = np.random.default_rng(7)
# 构造模拟权重矩阵 (128, 256)，并在第 0 列注入幅值放大 15 倍的典型离群通道
weights = rng.normal(0.0, 0.08, size=(128, 256)).astype(np.float32)
weights[:, 0] *= 15.0


def quantize_per_tensor_sym(x: np.ndarray, bits: int) -> tuple[np.ndarray, float]:
    """全局张量对称量化：全矩阵共享单一缩放因子 s。"""
    q_max = (1 << (bits - 1)) - 1
    scale = float(np.max(np.abs(x))) / q_max
    q = np.clip(np.round(x / scale), -q_max, q_max)
    x_hat = q * scale
    return x_hat, float(np.mean((x - x_hat) ** 2))


def quantize_groupwise_sym(x: np.ndarray, bits: int, group_size: int = 32) -> tuple[np.ndarray, float]:
    """分组对称量化：每 group_size 个元素独立计算缩放因子，隔离离群值污染。"""
    q_max = (1 << (bits - 1)) - 1
    grouped = x.reshape(-1, group_size)
    scales = np.max(np.abs(grouped), axis=1, keepdims=True) / q_max
    scales = np.where(scales == 0, 1.0, scales)
    q = np.clip(np.round(grouped / scales), -q_max, q_max)
    x_hat = (q * scales).reshape(x.shape)
    return x_hat, float(np.mean((x - x_hat) ** 2))


_, mse_int8 = quantize_per_tensor_sym(weights, bits=8)
_, mse_int4_global = quantize_per_tensor_sym(weights, bits=4)
_, mse_int4_group = quantize_groupwise_sym(weights, bits=4, group_size=32)

print(f"Per-tensor INT8 均方误差 : {mse_int8:.6e}")
print(f"Per-tensor INT4 均方误差 : {mse_int4_global:.6e} (离群值撑大缩放因子，小权重精度坍缩)")
print(f"Group-32   INT4 均方误差 : {mse_int4_group:.6e} (分组隔离离群值，误差降低 {mse_int4_global/mse_int4_group:.1f} 倍)")


def jetson_orin_vla_budget(
    params_b: float = 7.0,
    weight_bytes: float = 2.0,
    seq_len: int = 1024,
    mem_bw_gbps: float = 170.0,  # Jetson AGX Orin 实测有效带宽约 170 GB/s
    action_tokens: int = 7,      # 7 自由度机械臂单步动作词元数
) -> None:
    """核算机载边缘芯片运行 7B VLA 模型的显存与带宽受限解码延迟。"""
    weight_gb = params_b * 1e9 * weight_bytes / (1024 ** 3)
    kv_gb = (2 * 1 * seq_len * 32 * 8 * 128 * 2) / (1024 ** 3)
    tpot_ms = ((weight_gb + kv_gb) * (1024 ** 3) / (mem_bw_gbps * 1e9)) * 1000.0
    step_e2e_ms = 18.0 + action_tokens * tpot_ms  # 含 18ms 视觉+指令 Prefill
    print(f"\n[Jetson Orin 7B VLA 预算 ({weight_bytes*8:.0f}-bit 权重)]")
    print(f"权重显存: {weight_gb:.2f} GiB | KV Cache (S={seq_len}): {kv_gb:.3f} GiB")
    print(f"理论单词解码 TPOT: {tpot_ms:.2f} ms | 7-DoF 动作块总延迟: {step_e2e_ms:.1f} ms ({1000.0/step_e2e_ms:.1f} Hz)")


jetson_orin_vla_budget(weight_bytes=2.0)   # FP16 原生精度
jetson_orin_vla_budget(weight_bytes=0.55)  # Group-32 INT4 (含分组 scale 开销)
```

运行结果如下：

```text
Per-tensor INT8 均方误差 : 6.514206e-05
Per-tensor INT4 均方误差 : 6.384528e-03 (离群值撑大缩放因子，小权重精度坍缩)
Group-32   INT4 均方误差 : 2.526317e-04 (分组隔离离群值，误差降低 25.3 倍)

[Jetson Orin 7B VLA 预算 (16-bit 权重)]
权重显存: 13.04 GiB | KV Cache (S=1024): 0.125 GiB
理论单词解码 TPOT: 83.14 ms | 7-DoF 动作块总延迟: 600.0 ms (1.7 Hz)

[Jetson Orin 7B VLA 预算 (4-bit 权重)]
权重显存: 3.59 GiB | KV Cache (S=1024): 0.125 GiB
理论单词解码 TPOT: 23.44 ms | 7-DoF 动作块总延迟: 182.1 ms (5.5 Hz)
```

这组算例把边缘具身部署的物理约束展现得淋漓尽致：分组 INT4 将重建误差降低了 `25.3` 倍，同时让机载 Orin 上的 7B VLA 模型权重从 `13.04 GiB` 瘦身至 `3.59 GiB`，动作控制闭环频率从迟缓的 `1.7 Hz` 直接跃升至实用的 `5.5 Hz`！

---

## 3. 批处理演进与排队论直觉：为什么利用率冲上 95% 就是灾难？

### 3.1 从静态批处理到连续批处理（Continuous Batching）

当一台服务器同时面对多个并发请求时，怎样组织批次才能既跑满 GPU 又不拖慢响应？

- **静态批处理（Static Batching）**好比“大圆桌团餐”：一桌凑齐 `8` 位客人才一起上菜，哪怕前 `7` 个人只点了 `10` 个词的简短指令早就生成完毕，也必须干坐着等第 `8` 个人把 `500` 个词的长篇报告写完才能一起离席，造成严重的 GPU 空转泡泡与尾延迟拖累。
- **连续批处理（Continuous Batching / 迭代级调度）**好比“回转寿司吧台”：调度器在**每生成一个 Token 的迭代间隙**检查座位——一旦某条请求吐出了结束符 `<EOS>`，立刻将它释放返回给客户端，并在同一步把等候区刚到达的新请求无缝插进空位！

### 3.2 利特尔法则与排队延迟的非线性爆炸

即便有了连续批处理，许多工程师仍有一个危险直觉：*“GPU 那么贵，我应该把系统平均负载压到 95% 以上才不浪费钱！”* 排队论（Queueing Theory）用极其简洁的数学证明了这个想法为何会导致线上雪崩。

首先记住普适的**利特尔法则（Little's Law）**：在任何稳态队列系统中，系统内同时在途的平均请求数 $L$，恒等于请求平均到达率 $\lambda$（单位：`req/s`）乘以单请求在系统内的平均总逗留时间 $W$（单位：`s`）：

$$L = \lambda \cdot W$$

接着看排队等待时间如何随负载变化。以经典的单服务台随机到达队列（M/M/1 模型，到达率 $\lambda$，单台最大服务率 $\mu$，系统繁忙利用率 $\rho = \lambda / \mu$，要求 $0 \le \rho < 1$）为例，请求在队列中干等的平均排队耗时 $W_q$ 为：

$$W_q = \frac{\rho}{\mu (1 - \rho)}$$

请盯着分母里的 **$(1 - \rho)$**！当利用率 $\rho$ 逼近 $1$ 时，$1 - \rho$ 趋向于 $0$，排队时间不是线性增长，而是呈**双曲线垂直起飞**！我们用一段简短的 Python 脚本同时验证 P99 分位数欺骗性与排队曲线爆炸：

```python
import numpy as np

# 1. 验证 P99 尾延迟与均值的巨大鸿沟：98 次 42ms，仅 2 次显存整理尖刺
sample_latencies_ms = np.array([42.0] * 98 + [760.0, 820.0])
mean_ms = float(np.mean(sample_latencies_ms))
p50_ms = float(np.percentile(sample_latencies_ms, 50))
p99_ms = float(np.percentile(sample_latencies_ms, 99))
print(f"均值={mean_ms:.1f}ms | P50={p50_ms:.1f}ms | P99={p99_ms:.1f}ms (P99 是 P50 的 {p99_ms/p50_ms:.1f} 倍！)")

# 2. 验证 M/M/1 排队非线性爆炸：单请求服务耗时 1/mu = 50ms (最大吞吐 mu = 20 req/s)
mu = 20.0
print("\n利用率 rho | 到达率(req/s) | 平均排队等待 W_q | 端到端总耗时 W")
print("-" * 58)
for rho in (0.30, 0.60, 0.80, 0.90, 0.95):
    lam = rho * mu
    wq_ms = (rho / (mu * (1.0 - rho))) * 1000.0
    w_total_ms = wq_ms + (1000.0 / mu)
    print(f"{rho:>9.0%} | {lam:>13.1f} | {wq_ms:>13.1f} ms | {w_total_ms:>11.1f} ms")
```

运行输出如下：

```text
均值=57.0ms | P50=42.0ms | P99=760.6ms (P99 是 P50 的 18.1 倍！)

利用率 rho | 到达率(req/s) | 平均排队等待 W_q | 端到端总耗时 W
----------------------------------------------------------
      30% |           6.0 |          21.4 ms |        71.4 ms
      60% |          12.0 |          75.0 ms |       125.0 ms
      80% |          16.0 |         200.0 ms |       250.0 ms
      90% |          18.0 |         450.0 ms |       500.0 ms
      95% |          19.0 |         950.0 ms |      1000.0 ms
```

看清这组数字：流量从 `12 req/s`（利用率 `60%`）涨到 `19 req/s`（利用率 `95%`），请求量才增加了不到 `60%`，平均排队等待时间却从 `75 ms` 暴涨到了 `950 ms`（翻了近 **13 倍**）！因此，对延迟敏感的在线推理集群与机载服务，常态目标利用率通常必须控制在 **`60%`–`75%` 的安全水位（Headroom）**，并配置队列上限准入控制（Load Shedding）——一旦排队长度越过红线，宁可快速拒绝或切入本地降级通道，也绝不放任积压队列拖垮整池所有请求。

---

## 4. 模型级联路由、容量经济学与高可靠降级容灾

### 4.1 快慢双系统：模型级联路由（Model Cascading）

认知心理学家丹尼尔·卡尼曼将人类思维划分为**快思考（System 1：直觉高频、低耗能）**与**慢思考（System 2：审慎推理、高耗能）**。在 ML 系统设计中，与之同构的黄金模式便是**模型级联路由（Model Cascade / Tiered Routing）**：

- **$85\% \sim 90\%$ 的高频常规请求**：由部署在本地或机载端侧的轻量级量化模型（如 0.5B–3B 小模型、ACT/扩散动作头，耗时 $T_{\text{fast}} \approx 15\,\text{ms}$）直接完成响应；
- **置信度门控与异常升级（Escalation）**：路由器实时检测小模型输出的对数概率熵（Entropy）或环境异常标志（如视觉遮挡、抓取滑脱告警）；仅当异常发生（升级概率为 $p_{\text{esc}} \approx 0.10$）时，才将请求转发给高算力的 7B/70B 大模型深度重规划（耗时 $T_{\text{slow}}$）。

级联系统的期望端到端延迟与单次成本满足：

$$E[T] = T_{\text{fast}} + p_{\text{esc}} \cdot T_{\text{slow}}, \qquad E[C] = C_{\text{fast}} + p_{\text{esc}} \cdot C_{\text{slow}}$$

当 $T_{\text{fast}} = 15\,\text{ms}$、$T_{\text{slow}} = 200\,\text{ms}$ 且 $p_{\text{esc}} = 0.10$ 时，系统期望延迟仅为 $15 + 0.10 \times 200 = 35\,\text{ms}$，既保留了大模型处理长尾异常的智商上限，又将日常算力开销与平均延迟砍掉了 $80\%$ 以上！

在规划云端慢思考池采用“按 Token 付费托管 API”还是“包月/按小时租用专用 GPU 节点”时，可在同质量、同 P99 SLO 约束下核算**利用率盈亏平衡点** $u^*$：设专用 GPU 每小时固定租金为 $h$、满载安全水位下每小时可处理的合格请求数为 $q$、托管 API 处理单次同规格合格请求的费用为 $c$，则：

$$u^* = \frac{h}{q \cdot c}$$

只有当你的长期稳态平均流量利用率高于 $u^*$ 时，自租专用 GPU 才比按需调 API 更省钱；反之波峰波谷剧烈的稀疏流量（如仅占 $10\%$ 的异常升级流），优先采用按量付费或弹性池搭配保底副本最为经济。

### 4.2 降级容灾三道防线与具身“实时看门狗（Watchdog）”

任何分布式网络、云端 API 甚至机载 GPU 驱动都可能遭遇瞬时抖动或显存溢出。高可靠推理架构必须内置三道硬防线：

```text
传感器观测 ──▶ [机载快模型 (15ms)] ──(置信度高)────────────────────────▶ 下发控制指令
                     │
               (遇复杂异常 12%)
                     ▼
             [熔断器 Circuit Breaker] ──(远端/大模型连败已熔断)──┐
                     │ (正常放行)                                │
                     ▼                                           ▼
             [大模型重规划 (带硬截止期 Deadline=100ms)] ──(超时!)─┴─▶ [硬件看门狗 Watchdog]
                                                                      立即接管：输出零速阻尼悬停！
```

1. **硬截止期超时（Hard Deadline）**：每次调用必须绑定严格的墙钟剩余预算，绝不允许无限期 `wait()`。
2. **三态熔断器（Circuit Breaker）**：若远端慢模型节点连续多次超时失败，熔断器立即从闭合态（`CLOSED`）跳闸进入断开态（`OPEN`）——此后冷却期内的异常请求无需白等 `100 ms` 超时，而是 `0 ms` 瞬时短路回退至本地保守策略；待冷却期满进入半开态（`HALF_OPEN`）放行单次探针，探针成功才恢复正常路由。
3. **具身物理看门狗（Hardware/Realtime Watchdog）**：这是机器人推理系统区别于互联网软件的生命线——底层实时控制器（如运行在 500 Hz 的 C++ 节点）维护一个倒计时器（如 `100 ms`）。只要高层 AI 推理未在 `100 ms` 窗口内交出经校验的新动作帧，**看门狗必须在微秒级内接管控制权，切入零速度阻尼刹停（Zero-Velocity Damping）或保持上一帧安全平衡姿态**，绝不允许大模型推理卡顿演变成物理失控碰撞！

下面我们用纯 Python 标准库手写一个极简无依赖的**三态熔断器状态机**，直观观察它如何切断故障传播链：

```python
from dataclasses import dataclass


@dataclass
class CircuitBreaker:
    """三态熔断器（CLOSED -> OPEN -> HALF_OPEN）：防止远端大模型超时拖垮端侧闭环。"""
    fail_threshold: int = 3
    cooldown_s: float = 5.0
    state: str = "CLOSED"
    consecutive_fails: int = 0
    opened_at_s: float = 0.0

    def allow_request(self, now_s: float) -> bool:
        if self.state == "CLOSED":
            return True
        if self.state == "OPEN":
            if now_s - self.opened_at_s >= self.cooldown_s:
                self.state = "HALF_OPEN"
                return True  # 冷却期满，仅放行单次探针验证远端是否恢复
            return False     # 熔断保护中：0ms 短路拦截，直接走机载本地降级
        return True

    def record_outcome(self, now_s: float, success: bool) -> None:
        if success:
            self.consecutive_fails = 0
            self.state = "CLOSED"
        else:
            self.consecutive_fails += 1
            if self.state == "HALF_OPEN" or self.consecutive_fails >= self.fail_threshold:
                self.state = "OPEN"
                self.opened_at_s = now_s


cb = CircuitBreaker(fail_threshold=3, cooldown_s=5.0)
timeline = [(1.0, False), (2.0, False), (3.0, False), (4.0, False), (8.5, True)]

for t_sec, net_ok in timeline:
    if not cb.allow_request(t_sec):
        print(f"[t={t_sec:4.1f}s] 状态={cb.state:<9} -> 短路拦截远端调用，0ms 切机载本地快模型！")
    else:
        before = cb.state
        cb.record_outcome(t_sec, net_ok)
        print(f"[t={t_sec:4.1f}s] 放行前={before:<9} | 远端结果={str(net_ok):<5} -> 更新状态={cb.state}")
```

终端输出如下：

```text
[t= 1.0s] 放行前=CLOSED    | 远端结果=False -> 更新状态=CLOSED
[t= 2.0s] 放行前=CLOSED    | 远端结果=False -> 更新状态=CLOSED
[t= 3.0s] 放行前=CLOSED    | 远端结果=False -> 更新状态=OPEN
[t= 4.0s] 状态=OPEN      -> 短路拦截远端调用，0ms 切机载本地快模型！
[t= 8.5s] 放行前=HALF_OPEN | 远端结果=True  -> 更新状态=CLOSED
```

### 4.3 消灭隐形杀手：训练-服务偏斜（Training-Serving Skew）

在完整 ML 系统生命周期中，除了推理延迟与容灾，最隐蔽的线上质量崩塌往往源于**离线训练环境与在线服务环境的不一致（Training-Serving Skew）**。上线前必须逐项核对下表中的四类高频偏斜源：

| 偏斜维度 | 离线训练做法（Python 脚本） | 在线服务误配（C++ / 边缘端） | 具身与大模型典型恶果及根治手段 |
| :--- | :--- | :--- | :--- |
| **图像预处理** | PyTorch `BICUBIC` 插值 + RGB 通道序 | OpenCV 默认 `BGR` 通道序 + `BILINEAR` | 红蓝物体颜色颠倒、高频边缘失真；须打包统一预处理算子并校验像素哈希 |
| **状态归一化** | 用训练集全量均值/标准差做 Z-score | 误用新版本关节限位或漏加载 `stats.json` | 机械臂动作幅度集体缩放错乱；须将归一化统计量强绑定进模型权重元数据 |
| **分词与提示模板** | 特定版本 Chat Template 与特殊控制符 | 手拼字符串多加了换行符或漏掉结束符 `<EOS>` | 停止符失效引发无限胡言乱语；须锁定 Tokenizer 版本与模板单元测试 |
| **时间因果对齐** | 离线用事后对齐的零延迟传感器帧 | 在线相机帧滞后本体关节编码器 `35 ms` | 高速抓取时手眼错位扑空；离线训练须按真实在线时间戳做严格因果重放（Point-in-time Correctness） |

---

## 5. 具身智能综合实战：端云级联路由与 P99 看门狗离散事件仿真

下面我们用纯 Python + `numpy` 编写一套可复现的**离散事件队列仿真器（Discrete-Event Simulator）**。在每秒到达 `18` 次控制与规划请求的真实波动负载下，横向对比三种系统架构对 **P50 / P95 / P99 尾延迟**以及**机器人超周期失控次数（超过 `100 ms` 硬边界）**的影响：

```python
import numpy as np


def simulate_serving(
    n_requests: int = 500,
    arrival_rate_hz: float = 18.0,
    mode: str = "monolithic_7b",
    deadline_ms: float = 100.0,
    seed: int = 42,
) -> dict[str, float | int]:
    """离散事件仿真：对比单一大模型队列 vs 级联路由 vs 级联+看门狗硬截止期保护。"""
    gen = np.random.default_rng(seed)
    inter_arrivals_ms = gen.exponential(scale=1000.0 / arrival_rate_hz, size=n_requests)
    arrivals_ms = np.cumsum(inter_arrivals_ms)
    is_anomaly = gen.random(n_requests) < 0.12  # 12% 请求属于遮挡/异常重规划

    e2e_latencies: list[float] = []
    watchdog_triggers = 0
    unsafe_overruns = 0
    server_free_ms = 0.0

    for i in range(n_requests):
        t_arr = float(arrivals_ms[i])
        if mode == "monolithic_7b":
            # 方案1：所有请求全塞进单台 7B 实例（均值耗时 50ms，利用率 rho = 18 * 0.05 = 0.90）
            service_ms = float(gen.gamma(shape=4.0, scale=12.5))
            start_ms = max(t_arr, server_free_ms)
            server_free_ms = start_ms + service_ms
            lat = server_free_ms - t_arr
        else:
            # 方案2/3：机载 INT4 快模型高频闭环（均值 ~13.8ms，利用率仅 0.25），仅 12% 异常升级大模型
            fast_ms = float(gen.gamma(shape=6.0, scale=2.3))
            start_ms = max(t_arr, server_free_ms)
            server_free_ms = start_ms + fast_ms
            lat = server_free_ms - t_arr
            if is_anomaly[i]:
                slow_ms = float(gen.lognormal(mean=3.8, sigma=0.45))  # 慢速推理含长尾网络尖刺
                lat += slow_ms

        if mode == "cascade_with_watchdog" and lat > deadline_ms:
            # 看门狗在 100ms 红线处强制切入零速安全悬停，消灭超时盲走
            watchdog_triggers += 1
            lat = deadline_ms
        elif lat > deadline_ms:
            unsafe_overruns += 1

        e2e_latencies.append(lat)

    arr = np.array(e2e_latencies)
    return {
        "p50": float(np.percentile(arr, 50)),
        "p95": float(np.percentile(arr, 95)),
        "p99": float(np.percentile(arr, 99)),
        "max": float(np.max(arr)),
        "unsafe_overruns": unsafe_overruns,
        "watchdog_saves": watchdog_triggers,
    }


for arch in ("monolithic_7b", "cascade_no_watchdog", "cascade_with_watchdog"):
    s = simulate_serving(mode=arch)
    print(
        f"{arch:<22} | P50={s['p50']:5.1f}ms | P95={s['p95']:5.1f}ms | "
        f"P99={s['p99']:5.1f}ms | Max={s['max']:5.1f}ms | "
        f"失控超时={s['unsafe_overruns']:3d} | 看门狗保护={s['watchdog_saves']:3d}"
    )
```

运行这段仿真程序，得到精确对比结果：

```text
monolithic_7b          | P50=161.0ms | P95=417.6ms | P99=486.1ms | Max=526.6ms | 失控超时=351 | 看门狗保护=  0
cascade_no_watchdog    | P50= 15.7ms | P95= 66.9ms | P99=109.4ms | Max=172.6ms | 失控超时=  7 | 看门狗保护=  0
cascade_with_watchdog  | P50= 15.7ms | P95= 66.9ms | P99=100.0ms | Max=100.0ms | 失控超时=  0 | 看门狗保护=  7
```

三行输出浓缩了整章 ML 系统设计的精髓：

1. **`monolithic_7b`（单一大模型抗全量高频流）**：虽然单次推理均值仅 `50 ms`，但在 `90%` 高队列利用率下排队滚雪球，P50 飙升到 `161.0 ms`、P99 恶化至 `486.1 ms`，`500` 次控制中有 `351` 次刺穿 `100 ms` 安全周期，机器人根本无法正常行走；
2. **`cascade_no_watchdog`（快慢模型级联路由）**：将 `88%` 常规控制留给机载快模型后，队列拥堵瞬间消散，P50 骤降至 `15.7 ms`、P95 压进 `66.9 ms`；但那 `12%` 升级到大模型的异常流仍遭遇了长尾网络抖动，导致 P99 达 `109.4 ms`、残留 `7` 次危险超时；
3. **`cascade_with_watchdog`（级联路由 + 实时看门狗容灾）**：在保留 `15.7 ms` 敏捷日常响应的同时，看门狗精准接管了全部 `7` 次长尾尖刺并切入安全阻尼悬停，待下一周期慢模型重规划到达后再平顺恢复，真正实现了**失控超时归零（Zero Unsafe Overruns）**！

---

## 6. 具身连接点：从本章通往机器人技术栈

本章揭示的算力/带宽二元瓶颈、排队尾延迟与级联看门狗架构，直接支撑着现代具身智能的软硬件协同栈：

- **底层 C++ 硬实时控制环与看门狗实现**：本章在 `100 ms` 尺度建立的高层看门狗思想，下沉到 `1 ms`（1000 Hz）电机力矩环时如何通过锁页内存、实时线程优先级与无锁环形缓冲区实现，详见[实时控制与现代 C++20](../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md)与[ROS 2、DDS 通信与控制架构](../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md)。
- **动作分块（Action Chunking）与异步流匹配推理**：为了彻底绕开自回归逐词解码的 TPOT 累加延迟，现代具身策略（如 ACT 与 $\pi_0$）一次前向预测未来 $H = 50$ 步连续动作轨迹并在后台异步重叠推理——详见[VLA 基础模型：π₀ 与 OpenVLA](../embodied-core/15-VLA-Foundation-Models-OpenVLA-Pi0-RTC.md)。
- **边缘算子融合、TensorRT 与数值量化工程**：将本章手写的分组 INT4 原理落地为 GPU/Orin 高吞吐融合内核的工程细节，可进一步研读[跨硬件部署](./09-跨硬件部署.md)与[训练资源与数值量化实现](./15-训练资源与数值量化实现.md)。

---

## 7. 常见误区

- **只汇报平均延迟（Mean）或 P50，忽视 P99 尾延迟**：在闭环机器人控制与多跳微服务调用中，决定系统撞墙或超时雪崩的永远是最慢的 1% 尾部尖刺。
- **把“理论 FLOPs 更少”直接等同于“推理延迟更低”**：在 Decode 小批量带宽受限区，决定速度的是显存读写字节数与算子融合效率，碎片化稀疏算子即使省了 FLOPs 也可能实测更慢。
- **贪图“省钱”将在线推理集群常驻利用率压到 90% 以上**：忽略排队论 $(1 - \rho)^{-1}$ 双曲线爆炸定律，稍遇微小流量毛刺就会引发全队超时雪崩。
- **盲目使用全局张量（Per-tensor）极低比特量化**：未隔离大模型激活与权重中的离群通道（Outliers），导致绝大多数常规小权重被大缩放步长抹零，应采用分组（Group-wise）或通道级量化。
- **把账面峰值 `Tokens/s` 当作唯一选型标准**：忽略了通过拉长等待窗口凑大 Batch 对 TTFT 的破坏，工程选型必须以同质量、同 P99 SLO 门禁下的**有效吞吐（Goodput）**和单合格请求成本为准。
- **推理超时后让机器人“保持上一拍非零速度继续走”**：这是极具破坏性的容灾反模式！通信或推理超时期间机器人丧失环境感知，看门狗必须切换至零速阻尼刹停或安全悬停姿态，绝不能维持原速度盲冲。

---

## 小结

- 大模型端到端推理延迟拆解为 $T_{\text{E2E}} = T_{\text{TTFT}} + (L_{\text{out}} - 1) \cdot T_{\text{TPOT}}$；系统评估必须盯紧 **P99 尾延迟**与满足 SLO 的**有效吞吐量（Goodput）**。
- **Prefill** 并行处理整段输入，算术强度高，偏**计算受限**；小批量 **Decode** 每步仅生成 1 个词却需重读全量参数，偏**显存带宽受限**。
- **KV Cache** 显存随 $2 \cdot B \cdot S \cdot L \cdot n_{\text{kv}} \cdot d_h \cdot b_{\text{bytes}}$ 线性增长；**分组 INT8/INT4 量化**在隔离离群值保精度的同时成倍削减权重搬运字节数，是边缘芯片（如 Jetson Orin）实现高频闭环的核心利器。
- 依据利特尔法则与排队论公式 $W_q \propto \rho / (1 - \rho)$，在线服务须预留充足容量水位，并通过**快慢模型级联路由**与**硬截止期看门狗（Watchdog）**兼顾日常敏捷响应、长尾推理能力与物理绝对安全。

---

## 练习与参考答案

1. **某视觉语言规划服务测得排队加预填充的首词延迟 $T_{\text{TTFT}} = 120\,\text{ms}$，单步解码间隔 $T_{\text{TPOT}} = 15\,\text{ms}$。若系统要求端到端总延迟严格不超过 $420\,\text{ms}$，单次响应最多允许生成多少个输出 Token？**
   - **参考答案**：代入公式 $T_{\text{E2E}} = T_{\text{TTFT}} + (L_{\text{out}} - 1) \cdot T_{\text{TPOT}} \le 420$，即 $120 + (L_{\text{out}} - 1) \times 15 \le 420$，解得 $L_{\text{out}} - 1 \le 20$，故最多允许生成 $L_{\text{out}} = 21$ 个输出 Token。工程上可通过紧凑 JSON Schema 或动作词元编码（如 7 个整数分箱 Token）严控输出长度。
2. **请手算一个 14B 参数模型（层数 $L = 40$，GQA 键值头数 $n_{\text{kv}} = 8$，头维度 $d_h = 128$）在批大小 $B = 4$、上下文长度 $S = 2048$、采用 FP16（`2` 字节）存储 KV Cache 时，KV Cache 共占用多少 MiB 显存？**
   - **参考答案**：代入公式 $M_{\text{KV}} = 2 \times B \times S \times L \times n_{\text{kv}} \times d_h \times b_{\text{bytes}} = 2 \times 4 \times 2048 \times 40 \times 8 \times 128 \times 2 = 1{,}342{,}177{,}280\,\text{Bytes}$。除以 $1024^2$（$1{,}048{,}576$）得精确显存占用为 **$1280\,\text{MiB}$**（即 $1.25\,\text{GiB}$）。
3. **在 M/M/1 队列模型中，固定单实例服务率 $\mu = 25\,\text{req/s}$（单次平均服务时间 $40\,\text{ms}$）。当请求到达率从 $\lambda_1 = 12.5\,\text{req/s}$ 翻倍至 $\lambda_2 = 23.75\,\text{req/s}$ 时，平均排队等待时间 $W_q$ 增长到了原来的多少倍？这给集群自动扩缩容什么启示？**
   - **参考答案**：$\lambda_1 = 12.5$ 时利用率 $\rho_1 = 0.50$，$W_{q1} = 0.50 / [25 \times (1 - 0.50)] = 0.04\,\text{s} = 40\,\text{ms}$；$\lambda_2 = 23.75$ 时利用率 $\rho_2 = 0.95$，$W_{q2} = 0.95 / [25 \times (1 - 0.95)] = 0.76\,\text{s} = 760\,\text{ms}$。到达率仅增加 $90\%$，排队等待时间却暴涨到了原来的 **$19$ 倍**！启示是：扩缩容绝不能等到利用率接近 $100\%$ 才动作，必须在 $\rho \approx 65\%\sim 75\%$ 时提前扩容并结合等待队列长度做准入限流。
4. **为什么在机载具身智能系统中，“机载量化小模型 + 远端大模型级联路由”仍然必须搭配底层实时看门狗（Watchdog）？**
   - **参考答案**：级联路由虽然把 $85\%+$ 常规步的延迟压到了十几毫秒，但触发升级的那 $10\%\sim 15\%$ 复杂异常请求依赖无线网络与大模型排队，必然存在不可彻底消除的长尾延迟尖刺（P99 超时）或断网风险。只有底层实时看门狗在硬截止期（如 `100 ms`）内未收到有效指令时立即切入零速阻尼悬停，才能保证任何网络或大模型故障都不会转化为物理碰撞事故。

---

## 参考与来源

- [The Tail at Scale (Jeffrey Dean & Luiz André Barroso, Communications of the ACM, 2013)](https://cacm.acm.org/research/the-tail-at-scale/)
- [Efficient Memory Management for Large Language Model Serving with PagedAttention (vLLM, Kwon et al., SOSP 2023)](https://arxiv.org/abs/2309.06180)
- [Fast Inference from Transformers via Speculative Decoding (Leviathan et al., ICML 2023)](https://arxiv.org/abs/2211.17192)
- [AWQ: Activation-aware Weight Quantization for On-Device LLM Compression and Acceleration (Lin et al., MLSys 2024)](https://arxiv.org/abs/2306.00978)
- [FrugalGPT: How to Use Large Language Models While Reducing Cost and Improving Performance (Chen et al., 2023)](https://arxiv.org/abs/2305.05176)
