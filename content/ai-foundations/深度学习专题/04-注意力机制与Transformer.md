# 04 · 注意力机制与 Transformer

> **学习目标**：从零掌握注意力评分函数与核回归直觉、缩放点积注意力方差证明与解析反向传播、自注意力（Self-Attention）与交叉注意力（Cross-Attention）的张量轴契约、多头拆分与 KV 缓存压缩（MHA / MQA / GQA / MLA）、掩码边界与旋转位置编码（RoPE），并将其贯通至机器人 DETR 感知与 ACT 动作块并行解码器。

> **前置建议**：需先掌握矩阵乘法、Softmax 数值稳定计算与残差连接，建议先修读 [01 · 线性代数与矩阵微积分](../01-线性代数与矩阵微积分.md)、[04 · 张量形状、广播与批量计算](../数学与数值计算专题/04-张量形状广播与批量计算.md) 与 [03 · 序列模型与机器翻译](./03-序列模型与机器翻译.md)；宏观大模型演进可对照 [09 · Transformer 与 LLM 演进](../09-Transformer与LLM演进.md)。

---

## 1. 从定长压缩瓶颈到可微键值检索

### 1.1 为什么“把整段历史压进一个向量”注定丢失细节？

在早期的循环神经网络序列到序列（Seq2Seq）架构中，编码器按时间步递推 $h_t = f(h_{t-1}, x_t)$，强行把任意长度的输入序列挤压进最后一个时间步的定长向量 $h_T \in \mathbb{R}^D$，再交由解码器逐步吐出输出。这一结构同时遭遇了两道物理高墙：

1. **信息容量针眼瓶颈**：无论输入是 5 个词的短口令，还是包含多路相机特征与上千步历史的传感器流，都被迫挤过同一个定长向量 $h_T$，前段几何细节在多步非线性映射中迅速衰减。
2. **串行依赖深度 $O(T)$**：时间步 $t$ 必须等待 $t-1$ 算完才能启动，既锁死了现代 GPU 矩阵单元在时间维上的并行吞吐，又拉长了首尾元素之间的梯度回传路径。

**注意力机制（Attention Mechanism）**破局的核心思想极其干净：**放弃“一次性把所有信息塞进单个向量”的执念，改为保留整座源序列记忆库，让当前任务发出“查询”，按需对记忆库做动态加权提取！**

### 1.2 从核回归到加性与缩放点积注意力

注意力并非凭空发明的黑箱，它在统计学中的直系祖先是 1964 年提出的 **Nadaraya-Watson 核回归**。假设手头有一组已知样本点 $(k_1, v_1), \dots, (k_n, v_n)$，现在给定一个新查询位置 $q$，如何预测它的输出值？最自然的办法是：**离 $q$ 越近（越相似）的键 $k_i$，赋予越高的非负权重 $\alpha(q, k_i)$**，对值 $v_i$ 求加权平均：

$$\operatorname{Attention}(q, K, V) = \sum_{i=1}^{T_k} \alpha(q, k_i) v_i, \qquad \alpha(q, k_i) = \frac{\exp\bigl(s(q, k_i)\bigr)}{\sum_{j=1}^{T_k} \exp\bigl(s(q, k_j)\bigr)}$$

其中权重满足 $\alpha_i \ge 0$ 且 $\sum_{i=1}^{T_k} \alpha_i = 1$。神经网络把固定的距离核升级为**可学习的打分函数 $s(q, k_i)$**，最核心的两类评分设计如下：

- **加性注意力（Additive / Bahdanau Attention）**：当查询 $q \in \mathbb{R}^{d_q}$ 与键 $k_i \in \mathbb{R}^{d_k}$ 维度不同时，通过单隐层前馈网将二者映射到共同隐维 $d_a$ 后打分：

$$s_{\text{add}}(q, k_i) = u^\top \tanh(W_q q + W_k k_i + b)$$

- **缩放点积注意力（Scaled Dot-Product Attention）**：当查询与键投影到相同维度 $d_k$ 时，直接利用高度契合 GPU 矩阵乘法硬件（GEMM）的内积衡量相似度，并除以 $\sqrt{d_k}$：

$$s_{\text{dot}}(q, k_i) = \frac{q^\top k_i}{\sqrt{d_k}}$$

为什么要特意除以 $\sqrt{d_k}$？让我们在参数初始化附近算一笔严密的方差账：假设 $q, k \in \mathbb{R}^{d_k}$ 的各个坐标近似相互独立，且均值为 $0$、方差为 $1$（即 $\mathbb{E}[q_m] = \mathbb{E}[k_m] = 0$，$\operatorname{Var}(q_m) = \operatorname{Var}(k_m) = 1$）。考察内积 $z = q^\top k = \sum_{m=1}^{d_k} q_m k_m$：

$$\mathbb{E}[z] = \sum_{m=1}^{d_k} \mathbb{E}[q_m]\mathbb{E}[k_m] = 0, \qquad \operatorname{Var}(z) = \sum_{m=1}^{d_k} \operatorname{Var}(q_m k_m) = \sum_{m=1}^{d_k} 1 \times 1 = d_k$$

若不加缩放，当单头维度 $d_k = 128$ 时，内积标准差高达 $\sqrt{128} \approx 11.31$！大量极端的正负打分进入指数函数后，会使 $\operatorname{Softmax}$ 坍缩成近似 `[0, ..., 1, ..., 0]` 的尖锐独热分布，导致其雅可比导数逼近全零（梯度消失）。除以 $\sqrt{d_k}$ 恰好把初始化附近的打分方差拉回常数量级 $\frac{d_k}{(\sqrt{d_k})^2} = 1$，让梯度在训练起步阶段顺畅流动（注意这是初始化尺度的统计动机，训练后期模型仍可按任务需要主动学出尖锐权重）。

### 1.3 跨学科心智模型：档案馆聚光灯与“凸包”几何约束

从认知科学与凸几何双重视角理解单次注意力聚合：

- **档案馆聚光灯隐喻**：普通 Python 字典 `memory[key]` 是非黑即白的硬检索（打错半个字符就报错 `KeyError`）；而注意力是一盏**连续可调光强的聚光灯**——查询向量 $q$ 报出检索意图，所有书架标签 $k_i$ 同时参与内积竞标，聚光灯按 $\operatorname{Softmax}$ 比例把光束洒在最相关的几排书架上，按光强混合取出内容 $v_i$。
- **凸包（Convex Hull）几何性质**：因为 $\alpha_i \ge 0$ 且 $\sum_i \alpha_i = 1$，单头注意力的直接输出 $\sum_i \alpha_i v_i$ 必然严格落在所有值向量 $\{v_1, \dots, v_{T_k}\}$ 张成的**几何凸包内部**（例如两个标量值 `10` 与 `20` 无论怎么调注意力权重，加权和永远困在区间 `[10, 20]` 内）。直到随后乘上多头输出投影矩阵 $W_O$、叠加残差分支或引入训练期 Attention Dropout 时，特征才得以跳出原始值向量的凸包边界。

---

## 2. 自注意力 vs 交叉注意力：张量契约与反向梯度推导

### 2.1 深度对比：Self-Attention 与 Cross-Attention 的本质分野

初学者阅读 Transformer、视觉检测器（DETR）与机器人策略网络（ACT / Diffusion Policy）源码时，最容易在张量形状上迷失的地方，就是混淆**自注意力（Self-Attention）**与**交叉注意力（Cross-Attention）**。二者的底层算子完全相同，唯一区别在于 **$Q$ 与 $K, V$ 的特征来源是否同源**：

```text
【自注意力 Self-Attention：同一序列内部全局互看 (Tq = Tk = T)】
  输入序列 X: (B, T, D)
       ├── @ W_Q ──> Q: (B, T, d_k) ──┐
       ├── @ W_K ──> K: (B, T, d_k) ──┼─> Q @ K^T / √d_k ─> Attention Map: (B, T, T)
       └── @ W_V ──> V: (B, T, d_v) ──┘                          │ (沿最后一维 Tk=T 做 Softmax)
                                              输出 Out: (B, T, d_v) <── P @ V

【交叉注意力 Cross-Attention：解码查询主动检索异构记忆库 (Tq ≠ Tk)】
  目标查询序列 X_q: (B, T_q, D_q) ── @ W_Q ──> Q: (B, T_q, d_k) ──┐
                                                                 ├─> Score: (B, T_q, T_k)
  源端记忆序列 X_kv:(B, T_k, D_m) ─┬─ @ W_K ─> K: (B, T_k, d_k) ──┘        │ (严格沿键轴 T_k 做 Softmax!)
                                  └─ @ W_V ─> V: (B, T_k, d_v) ──> P @ V ─┴─> 输出 Out: (B, T_q, d_v)
```

请将下表中的张量轴合同牢牢刻进肌肉记忆：

| 核心维度与性质 | 自注意力（Self-Attention） | 交叉注意力（Cross-Attention） |
| :--- | :--- | :--- |
| **输入来源** | $Q, K, V$ 全部投影自同一输入序列 $X \in \mathbb{R}^{B \times T \times D}$ | $Q$ 来自目标查询端 $(B, T_q, D_q)$；$K, V$ 来自源记忆端 $(B, T_k, D_m)$ |
| **长度耦合约束** | 查询长度与键/值长度天然相等：$T_q = T_k = T$ | **允许 $T_q \neq T_k$**！唯一硬约束是 $K$ 与 $V$ 的键槽位数必须相等 |
| **打分矩阵形状** | 方阵 $(B, T, T)$（多头下为 $(B, H, T, T)$） | 长方阵 $(B, T_q, T_k)$（多头下为 $(B, H, T_q, T_k)$） |
| **Softmax 归一化轴** | 最后一个轴（历史/全局键位置，每行 $T$ 个权重和为 $1$） | **永远在最后一个键轴 `axis=-1`（长度 $T_k$）**！绝不可在查询轴 $T_q$ 归一 |
| **输出张量形状** | $(B, T, d_v)$，保持原序列长度不变 | **$(B, T_q, d_v)$，输出长度完全由查询个数 $T_q$ 决定！** |
| **核心计算复杂度** | $O(B \cdot T^2 \cdot d_k)$，随序列长平方增长 | $O(B \cdot T_q \cdot T_k \cdot d_k)$，当 $T_q$ 固定较小时对记忆长 $T_k$ 呈**线性**！ |
| **典型具身/AI应用** | ViT 图像块全局交互、GPT 文本前缀自回归建模 | DETR 用 `100` 个物体查询搜全图、**ACT 用 `K` 个动作步查询解码多相机记忆** |

仔细品味表中最后两行揭示的工程威力：在机器人感知控制中，多路高分辨率相机可能产生 $T_k = 600$ 个视觉特征块，而控制器需要输出未来 $T_q = 50$ 步关节动作。通过交叉注意力，无论上游接入 1 台还是 4 台相机（$T_k$ 任意伸缩），下游由 $50$ 个动作查询驱动的输出张量永远稳稳锚定为 `(B, 50, D)`！

### 2.2 数值稳定 Softmax 与解析反向传播推导

在编写前向与反向算子时，直接计算 $\exp(s_{ij})$ 遇到 $s_{ij} > 710$（`float64`）或 $s_{ij} > 89$（`float32`）就会发生上溢 `inf`。利用平移不变恒等式减去每行最大值 $m_i = \max_j s_{ij}$，可消除指数上溢：

$$P_{ij} = \frac{\exp(s_{ij} - m_i)}{\sum_{l=1}^{T_k} \exp(s_{il} - m_i)}$$

设批量前向为 $S = \frac{Q K^\top}{\sqrt{d_k}} \in \mathbb{R}^{B \times T_q \times T_k}$，$P = \operatorname{Softmax}(S)$，输出 $O = P V \in \mathbb{R}^{B \times T_q \times d_v}$。给定上游关于输出的梯度 $\mathrm{d}O = \frac{\partial \mathcal{L}}{\partial O}$，根据矩阵微积分链式法则逐步反推：

1. **对值矩阵 $V$ 与注意力概率 $P$ 的梯度**：由 $O = P V$，立刻得到 $\mathrm{d}V = P^\top \mathrm{d}O$ 以及 $\mathrm{d}P = \mathrm{d}O \, V^\top$。
2. **穿过逐行 Softmax 的雅可比向量积**：对单行概率向量 $p \in \mathbb{R}^{T_k}$，其雅可比矩阵为 $\frac{\partial p}{\partial s} = \operatorname{diag}(p) - p p^\top$。右乘行梯度向量 $\mathrm{d}p$ 时，无需显式实例化昂贵的 $T_k \times T_k$ 矩阵，直接化简为 $O(T_k)$ 逐元素运算：

$$\mathrm{d}S = P \odot \Bigl(\mathrm{d}P - \operatorname{rowsum}(P \odot \mathrm{d}P)\Bigr)$$

3. **回到查询 $Q$ 与键 $K$**：由 $S = \frac{1}{\sqrt{d_k}} Q K^\top$，得 $\mathrm{d}Q = \frac{1}{\sqrt{d_k}} \mathrm{d}S \, K$，$\mathrm{d}K = \frac{1}{\sqrt{d_k}} \mathrm{d}S^\top Q$。

### 2.3 手算验证与批量解析梯度微核

我们先手算一个极简例子建立直觉：设单行查询 $q = [1, 0]$，两个键分别为 $k_0 = [1, 0], k_1 = [0, 1]$（维度 $d_k = 2$），对应标量值 $v_0 = 10, v_1 = 20$。缩放打分为 $[1/\sqrt{2}, \, 0] \approx [0.7071, \, 0]$，经 Softmax 得权重 $[0.6698, \, 0.3302]$，加权输出为 $0.6698 \times 10 + 0.3302 \times 20 \approx 13.3024$；若第 2 个键被因果掩码置为 $-\infty$，则权重变为严格的 $[1, \, 0]$，输出精确等于 $10$。下面用纯 NumPy 一次性验证该手算值、交叉注意力非方阵形状与解析反向传播：

```python
import numpy as np


def scaled_dot_product_attention(
    Q: np.ndarray, K: np.ndarray, V: np.ndarray, mask_allow: np.ndarray | None = None
) -> tuple[np.ndarray, np.ndarray]:
    """批量缩放点积注意力: Q(B,Tq,dk), K(B,Tk,dk), V(B,Tk,dv) -> Out(B,Tq,dv), P(B,Tq,Tk)"""
    dk = Q.shape[-1]
    scores = (Q @ K.transpose(0, 2, 1)) / np.sqrt(dk)
    if mask_allow is not None:
        if not np.all(np.any(mask_allow, axis=-1)):
            raise ValueError("存在全被遮罩的 Query 行，会导致 Softmax 产生 0/0 NaN！")
        scores = np.where(mask_allow, scores, -np.inf)
    scores_max = np.max(scores, axis=-1, keepdims=True)
    exp_s = np.exp(scores - scores_max)
    P = exp_s / np.sum(exp_s, axis=-1, keepdims=True)
    return P @ V, P


def attention_backward(
    Q: np.ndarray, K: np.ndarray, V: np.ndarray, P: np.ndarray, dOut: np.ndarray
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """缩放点积注意力的解析反向传播"""
    dk = Q.shape[-1]
    dP = dOut @ V.transpose(0, 2, 1)
    # Softmax 逐行雅可比向量积: dS = P * (dP - sum(P * dP))
    dS = P * (dP - np.sum(P * dP, axis=-1, keepdims=True))
    scale = 1.0 / np.sqrt(dk)
    dQ = (dS @ K) * scale
    dK = (dS.transpose(0, 2, 1) @ Q) * scale
    dV = P.transpose(0, 2, 1) @ dOut
    return dQ, dK, dV


# 1. 手算小例核验: q=[1,0], k0=[1,0], k1=[0,1], v=[10, 20]
q_toy = np.array([[[1.0, 0.0]]])
k_toy = np.array([[[1.0, 0.0], [0.0, 1.0]]])
v_toy = np.array([[[10.0], [20.0]]])
out_full, p_full = scaled_dot_product_attention(q_toy, k_toy, v_toy)
out_causal, p_causal = scaled_dot_product_attention(q_toy, k_toy, v_toy, np.array([[[True, False]]]))
print(f"无掩码权重: {np.round(p_full[0, 0], 4)} -> 输出: {out_full.item():.4f}")
print(f"因果掩码权重: {p_causal[0, 0]} -> 输出: {out_causal.item():.4f}")

# 2. 交叉注意力形状 (Tq=2 != Tk=3) 与中心差分梯度校验
rng = np.random.default_rng(42)
Q = rng.normal(size=(2, 2, 4))
K = rng.normal(size=(2, 3, 4))
V = rng.normal(size=(2, 3, 5))
dOut = rng.normal(size=(2, 2, 5))
mask = np.array([[[True, False, True], [True, True, False]],
                 [[True, True, True], [False, True, True]]])

Out, P = scaled_dot_product_attention(Q, K, V, mask)
dQ, dK, dV = attention_backward(Q, K, V, P, dOut)

eps = 1e-6
max_grad_err = 0.0
for arr, grad in ((Q, dQ), (K, dK), (V, dV)):
    for idx in np.ndindex(arr.shape):
        orig = arr[idx]
        arr[idx] = orig + eps
        loss_p = np.sum(scaled_dot_product_attention(Q, K, V, mask)[0] * dOut)
        arr[idx] = orig - eps
        loss_m = np.sum(scaled_dot_product_attention(Q, K, V, mask)[0] * dOut)
        arr[idx] = orig
        max_grad_err = max(max_grad_err, abs((loss_p - loss_m) / (2 * eps) - grad[idx]))

print(f"交叉注意力输出形状: {Out.shape} | 注意力图形状: {P.shape}")
print(f"Q/K/V 解析反向与数值梯度最大绝对误差: {max_grad_err:.2e}")
```

运行输出：

```text
无掩码权重: [0.6698 0.3302] -> 输出: 13.3024
因果掩码权重: [1. 0.] -> 输出: 10.0000
交叉注意力输出形状: (2, 2, 5) | 注意力图形状: (2, 2, 3)
Q/K/V 解析反向与数值梯度最大绝对误差: 3.28e-10
```

---

## 3. 多头子空间拆分与 KV 缓存压缩演进（MHA / MQA / GQA / MLA）

### 3.1 多头注意力（MHA）的张量轴重排铁律

单一组点积只能算出一种相似度标量，难以同时兼顾“语法指代”“空间几何邻近”与“时序动作相位”。**多头注意力（Multi-Head Attention, MHA）**将隐藏维 $D$ 拆分为 $H$ 个独立的子空间（每头维度 $d_h = D / H$），并行计算后再拼接融合：

$$\operatorname{MHA}(X_q, X_{kv}) = \operatorname{Concat}(\operatorname{head}_1, \dots, \operatorname{head}_H) W_O, \qquad \operatorname{head}_i = \operatorname{Attention}(X_q W_i^Q, \, X_{kv} W_i^K, \, X_{kv} W_i^V)$$

在工程实现中，我们把 $H$ 个小矩阵拼成一次大矩阵乘法 $X_q W_Q \in \mathbb{R}^{B \times T \times (H \cdot d_h)}$，随后**必须严格分两步切头**：

1. 先按物理内存布局切分最末特征维：`reshape(B, T, H, d_h)`；
2. 再交换时间轴与头轴：`transpose(0, 2, 1, 3)`，得到 `(B, H, T, d_h)`。

> **致命反例警示**：如果图省事直接写 `x.reshape(B, H, T, d_h)`，虽然形状数字一模一样，但底层行优先（Row-Major）内存会把前几个时间步的特征全部塞进第 0 头、后几个时间步塞进第 1 头——**彻底打碎了时间步与特征通道的对应关系，且不会报任何形状错误！**

同时请算清 MHA 的真实成本账：无偏置下四个投影矩阵（$W_Q, W_K, W_V, W_O$）总参数量恒为 $4D^2$，**不随头数 $H$ 改变**；但注意力分数矩阵 $(B, H, T_q, T_k)$ 的显存与 Softmax 开销随 $H$ 线性增加，绝非“多切几个头完全免费”。

### 3.2 KV Cache 显存账本与 GQA / MQA / MLA 压缩

在自回归逐词生成（或 VLA 逐维吐出动作 Token）阶段，历史位置 $1 \dots N$ 的键与值会被缓存起来以避免重复计算，这就是 **KV Cache**。对于批次大小 $B$、上下文长 $N$、共 $L$ 层且每元素占 $b$ 字节的模型，驻留 KV Cache 的显存体积为：

$$\text{KV Cache Bytes} = 2 \times L \times B \times N \times H_{kv} \times d_h \times b$$

当上下文 $N$ 拉长或并发 $B$ 增大时，搬运 KV Cache 的显存带宽很快取代算力成为解码瓶颈。为此，现代架构围绕“削减键值头数 $H_{kv}$ 或压缩潜维”发展出清晰谱系：

- **MHA（多头注意力，$H_{kv} = H_q$）**：每个查询头独占一组键值头，表达自由度最高，KV 缓存最大。
- **MQA（多查询注意力，$H_{kv} = 1$）**：所有 $H_q$ 个查询头共享唯一 1 组键值头，KV 缓存骤降为 $1/H_q$，但极端压缩在复杂推理中可能带来精度折损。
- **GQA（分组查询注意力，$1 < H_{kv} < H_q$ 且 $H_q \bmod H_{kv} = 0$）**：将 $H_q$ 个查询头均分为 $H_{kv}$ 组（如 Llama 3 / Qwen 采用 $H_q = 32, H_{kv} = 8$），每组内 $r = H_q / H_{kv}$ 个相邻查询头共享同一套 K/V，兼顾接近 MHA 的精度与 $1/r$ 的缓存体积。从已有 MHA 权重迁移初始化 GQA 时，常将相邻 $r$ 个 K/V 投影头沿组内维度取均值池化，再继续微调适配（注意计算显存收益时，必须按实际持久化存储的 $H_{kv}$ 记账，教学代码中临时的 `np.repeat` 只是为了对齐广播维度）。
- **MLA（多头潜在注意力，Multi-Head Latent Attention）**：如 DeepSeek-V2/V3 所示，将 K/V 联合下投影压缩为低维潜向量 $c_t^{KV} \in \mathbb{R}^{d_c}$（$d_c \ll H d_h$）存入缓存，推理时通过矩阵乘法吸收律把上投影并入查询侧，同时单独解耦一小支携带旋转位置编码（RoPE）的键分支（切忌解压成完整 KV 再存回显存，否则将失去压缩意义）。

---

## 4. 掩码契约与位置编码几何（Padding / Causal / RoPE / ALiBi）

### 4.1 掩码三大工程暗礁：负无穷、全行遮罩与缓存偏移

掩码承担两类截然不同的职责：**Padding Mask** 用于屏蔽批次内不等长序列末尾的补齐废位（双向 Encoder 与 Cross-Attention 同样需要它！）；**Causal Mask** 用于阻断当前位置访问未来位置，确保训练与自回归推理因果一致。工程落地务必避开三处高频暗礁：

1. **禁止位必须加 $-\infty$，绝不可把打分乘以 `0`**：因为 $\exp(0) = 1 > 0$，把禁止位置的分数置 `0` 仍会在 Softmax 中分走可观的正概率！同时务必核查框架布尔掩码方向——PyTorch 中 `F.scaled_dot_product_attention` 约定 `True = 允许关注`，而 `nn.MultiheadAttention` 的 `key_padding_mask` / `attn_mask` 布尔版恰好相反（`True = 禁止关注`）！
2. **严防“全行被遮罩”触发 `NaN`**：若某个补齐位置的 Query 对应整行所有 Key 都被置为 $-\infty$，分子分母同为 `0`，Softmax 会立即吐出 `0 / 0 = NaN` 并在反向传播中污染整张网络权重。
3. **带 KV Cache 增量解码时的非方形掩码偏移陷阱**：训练期方阵 $(T, T)$ 可直接用左上角下三角 `tril`；但在增量解码第 $t=3$ 步时，当前新查询长度 $T_q = 1$（位于绝对位置 `3`），而缓存键长度 $T_k = 4$（对应历史位置 `0, 1, 2, 3`）。此时合法历史键理应**全部可见**！若不加思索套用左上角 `np.tril(np.ones((1, 4)))`，掩码会变成 `[[True, False, False, False]]`，把第 `1, 2, 3` 号记忆全部误杀！通杀一切形状的正确公式永远是用**绝对位置坐标**构造 `key_pos[None, :] <= query_pos[:, None]`。

### 4.2 置换等变性与位置编码（正弦、RoPE、ALiBi 与多轴位置）

请精确区分一个常被口误的概念：没有任何位置编码与因果掩码的裸自注意力，对输入顺序并非“排列不变（Invariant）”，而是**排列等变（Permutation Equivariant）**——交换输入序列的第 $0$ 行与第 $2$ 行，输出矩阵的第 $0$ 行与第 $2$ 行也会一模一样地跟着交换。为了让模型感知先后次序与空间方位，现代位置编码发展出三大范式：

- **正弦绝对位置编码（Sinusoidal PE）**：偶数维取 $\sin(p / 10000^{2i/D})$、奇数维取 $\cos(p / 10000^{2i/D})$，直接加在输入嵌入上。需注意“公式能代入任意大整数 $p$ 求值”并不等于模型在训练长度之外天然具备可靠的长程外推精度。
- **旋转位置编码（RoPE）**：将每个注意力头的偶数维与奇数维配成 $d_h / 2$ 个二维平面向量，在位置 $m$ 处乘以分块正交旋转矩阵 $R(m)$（第 $i$ 对角速度 $\theta_i = \text{base}^{-2i / d_h}$）：

$$R_i(m) = \begin{bmatrix} \cos(m\theta_i) & -\sin(m\theta_i) \\ \sin(m\theta_i) & \cos(m\theta_i) \end{bmatrix}, \qquad \bigl(R(m) q\bigr)^\top \bigl(R(n) k\bigr) = q^\top R(n - m) k$$

  由正交矩阵性质 $R(m)^\top R(n) = R(n - m)$，旋转不改变向量范数，且**固定内容向量 $q, k$ 时，位置整体平移 $+c$ 不会改变内积打分**（注意内积依然依赖 $q, k$ 自身内容，并非只由距离决定；且最高频分量 $i=0$ 满足 $\theta_0 = 1$，调大 `base` 并不会拉长所有维度的波长）。
- **线性偏置（ALiBi）与多模态多轴位置（MRoPE）**：ALiBi 不改特征向量，直接在注意力打分上减去按头分配斜率的距离惩罚 $-m_h \cdot |i - j|$（因果解码时仍须配合 `-inf` 屏蔽未来位）；而在视觉-语言-动作多模态模型中，三维旋转位置编码（MRoPE）将注意力头维度拆分为**时间帧 $t$、图像高度 $h$、图像宽度 $w$** 三组独立旋转角，遇到纯文本时令三轴坐标相等即平滑退化为标准一维 RoPE（参见 [16 · 视觉编码与语言接入实践](../感知与多模态专题/16-视觉编码与语言接入实践.md)）。

下面用纯 NumPy 同时验证 GQA 张量切分、RoPE 平移不变性以及增量 KV Cache 的非方形掩码偏移陷阱：

```python
import numpy as np


def split_heads(x: np.ndarray, num_heads: int) -> np.ndarray:
    """(B, T, H * dh) -> (B, H, T, dh): 必须先 reshape 再 transpose!"""
    B, T, D = x.shape
    dh = D // num_heads
    return x.reshape(B, T, num_heads, dh).transpose(0, 2, 1, 3)


def apply_rope(x: np.ndarray, pos: np.ndarray, base: float = 10000.0) -> np.ndarray:
    """对 (B, H, T, dh) 施加旋转位置编码 RoPE"""
    dh = x.shape[-1]
    freqs = base ** (-np.arange(0, dh, 2, dtype=float) / dh)
    angles = pos[:, None] * freqs[None, :]                     # (T, dh/2)
    cos_a, sin_a = np.cos(angles)[None, None], np.sin(angles)[None, None]
    x_even, x_odd = x[..., 0::2], x[..., 1::2]
    out = np.empty_like(x)
    out[..., 0::2] = x_even * cos_a - x_odd * sin_a
    out[..., 1::2] = x_even * sin_a + x_odd * cos_a
    return out


rng = np.random.default_rng(7)
B, T, D, H_q, H_kv = 2, 4, 16, 4, 2
dh = D // H_q
X = rng.normal(size=(B, T, D))
Wq = rng.normal(size=(D, H_q * dh)) * 0.2
Wk_gqa = rng.normal(size=(D, H_kv * dh)) * 0.2
Wv_gqa = rng.normal(size=(D, H_kv * dh)) * 0.2

q = split_heads(X @ Wq, H_q)                                   # (2, 4, 4, 4)
k_kv = split_heads(X @ Wk_gqa, H_kv)                           # (2, 2, 4, 4) 仅驻留 2 个 KV 头!
v_kv = split_heads(X @ Wv_gqa, H_kv)                           # (2, 2, 4, 4)

# 1. 验证 RoPE 相对位移不变性: 位置整体平移 +100 后内积打分严格不变
pos_base = np.arange(T)
k_rep = np.repeat(k_kv, H_q // H_kv, axis=1)
s_orig = apply_rope(q, pos_base) @ apply_rope(k_rep, pos_base).swapaxes(-2, -1)
s_shift = apply_rope(q, pos_base + 100) @ apply_rope(k_rep, pos_base + 100).swapaxes(-2, -1)
print(f"GQA 驻留 KV 形状: {k_kv.shape} (相比 MHA 节省 {(1 - H_kv/H_q)*100:.0f}% KV 缓存)")
print(f"RoPE 平移 +100 后打分最大偏差: {np.max(np.abs(s_orig - s_shift)):.2e}")

# 2. 验证 KV Cache 增量解码 (Tq=1, Tk=4, 当前位于绝对位置 3) 的非方形掩码陷阱
v_step = np.array([[[[1.0], [2.0], [3.0], [4.0]]]])            # (1, 1, 4, 1)
scores_flat = np.zeros((1, 1, 1, 4))                           # 均匀打分，期望可见位置等权平均
wrong_mask = np.tril(np.ones((1, 4), dtype=bool))              # 错误: 左上角 tril 只放行位置 0!
right_mask = np.arange(4)[None, :] <= np.array([3])[:, None]   # 正确: key_pos <= query_pos (0..3 <= 3)

p_wrong = np.exp(np.where(wrong_mask, scores_flat, -np.inf))
p_wrong /= p_wrong.sum(axis=-1, keepdims=True)
p_right = np.exp(np.where(right_mask, scores_flat, -np.inf))
p_right /= p_right.sum(axis=-1, keepdims=True)
print(f"增量解码 (pos=3) | 错误左上角 tril 输出: {(p_wrong @ v_step).item():.2f} | 正确绝对位置掩码输出: {(p_right @ v_step).item():.2f}")
```

运行输出：

```text
GQA 驻留 KV 形状: (2, 2, 4, 4) (相比 MHA 节省 50% KV 缓存)
RoPE 平移 +100 后打分最大偏差: 9.99e-16
增量解码 (pos=3) | 错误左上角 tril 输出: 1.00 | 正确绝对位置掩码输出: 2.50
```

---

## 5. Transformer 完整积木与前沿注意力变体

### 5.1 归一化位置、门控前馈网（SwiGLU）与单层参数账目

光有注意力层，模型只是一个“跨时间步的特征搬运工”；真正对每个位置聚合后的特征做非线性记忆提取的，是逐位置独立共享参数的**前馈网络（FFN / MLP）**，而残差连接与归一化则构成了百层深网的高速公路：

- **LayerNorm vs RMSNorm**：二者均在单个 Token 的特征维 $D$ 上计算统计量（绝不跨 Batch 混算！）。`LayerNorm` 先减均值中心化再除以标准差；`RMSNorm` 省去减均值与偏置 $\beta$，直接按均方根缩放 $y = \gamma \odot x / \sqrt{\operatorname{mean}(x^2) + \epsilon}$，减少约一次归约读写开销。
- **Post-Norm vs Pre-Norm**：早期 Transformer 使用 `Norm(x + F(x))`（Post-Norm），深层梯度须反复穿过归一化层，对学习率预热极其敏感；现代主流架构普遍采用 **`x + F(Norm(x))`（Pre-Norm）**，让残差主干保持畅通恒等映射，并在最后一层输出头前补一道最终归一化抑制残差流范数膨胀。
- **SwiGLU 门控前馈网**：将经典两矩阵 FFN（隐维常取 $4D$，无偏置参数 $8D^2$）升级为带逐元素门控的三矩阵形式：

$$\operatorname{SwiGLU}(x) = \bigl(\operatorname{SiLU}(x W_{\text{gate}}) \odot (x W_{\text{up}})\bigr) W_{\text{down}}, \qquad \operatorname{SiLU}(z) = \frac{z}{1 + e^{-z}}$$

为了在由 2 个矩阵增至 3 个矩阵时保持单块约 $8D^2$ 的等参数预算，SwiGLU 通常将中间隐维设为 $d_{\text{ff}} \approx \frac{8}{3}D$（工程中常向上取整到 `128` 或 `256` 的整数倍以对齐 Tensor Core 块尺寸）。从宏观拓扑看，现代 Transformer 分化为双向理解的 **Encoder-only**（BERT / ViT）、纯因果自回归的 **Decoder-only**（GPT / Llama，不含交叉注意力）以及同时具备自注意力与交叉注意力的 **Encoder-Decoder**（T5 / DETR / ACT）：

```text
【Pre-Norm Encoder-Decoder 单层积木（含 Cross-Attention）】
  解码查询流 X_dec ──┬──> RMSNorm ──> Self-Attention  ──(+)──┬──> RMSNorm ──> Cross-Attention ──(+)──┬──> RMSNorm ──> SwiGLU ──(+)──>
                     └─────────────── 残差直通 ──────────┘   │                ▲ (K, V 注入)      │   └───────────── 残差直通 ───┘
                                                             └──── 残差直通 ──┼── 源记忆流 M_enc ─┘
```

下面用纯 NumPy 对比 `LayerNorm` 与 `RMSNorm` 对非零均值特征的作用差异（注意 `RMSNorm` 不将均值清零，仅缩放均方根！），并核算 `SwiGLU` 参数预算：

```python
import numpy as np


def layer_norm(x: np.ndarray, gamma: np.ndarray, beta: np.ndarray, eps: float = 1e-5) -> np.ndarray:
    mean = x.mean(axis=-1, keepdims=True)
    var = x.var(axis=-1, keepdims=True)
    return gamma * (x - mean) / np.sqrt(var + eps) + beta


def rms_norm(x: np.ndarray, gamma: np.ndarray, eps: float = 1e-5) -> np.ndarray:
    rms = np.sqrt(np.mean(x ** 2, axis=-1, keepdims=True) + eps)
    return gamma * (x / rms)


def swiglu(x: np.ndarray, W_gate: np.ndarray, W_up: np.ndarray, W_down: np.ndarray) -> np.ndarray:
    gate = x @ W_gate
    silu_gate = gate / (1.0 + np.exp(-gate))
    return (silu_gate * (x @ W_up)) @ W_down


rng = np.random.default_rng(12)
D = 512
d_ff_classic = 4 * D                                           # 2048 -> 2 矩阵参数: 2 * 512 * 2048 = 2,097,152
d_ff_swiglu = int((8 * D / 3 + 127) // 128 * 128)              # 1408 (128对齐) -> 3 矩阵参数: 3 * 512 * 1408 = 2,162,688
x_tok = rng.normal(loc=2.5, scale=1.5, size=(2, 3, D))         # 带非零均值的输入 Token

y_ln = layer_norm(x_tok, np.ones(D), np.zeros(D))
y_rms = rms_norm(x_tok, np.ones(D))
Wg = rng.normal(scale=0.04, size=(D, d_ff_swiglu))
Wu = rng.normal(scale=0.04, size=(D, d_ff_swiglu))
Wd = rng.normal(scale=0.04, size=(d_ff_swiglu, D))
y_ffn = swiglu(y_rms, Wg, Wu, Wd)

print(f"LayerNorm 后均值/标准差: mean={y_ln[0,0].mean():+.4f}, std={y_ln[0,0].std():.4f}")
print(f"RMSNorm   后均值/均方根: mean={y_rms[0,0].mean():+.4f}, rms={np.sqrt(np.mean(y_rms[0,0]**2)):.4f}")
print(f"参数预算对比 | 经典4D双矩阵: {2*D*d_ff_classic:,} | SwiGLU({d_ff_swiglu})三矩阵: {3*D*d_ff_swiglu:,} | 输出形状: {y_ffn.shape}")
```

运行输出：

```text
LayerNorm 后均值/标准差: mean=-0.0000, std=1.0000
RMSNorm   后均值/均方根: mean=+0.8668, rms=1.0000
参数预算对比 | 经典4D双矩阵: 2,097,152 | SwiGLU(1408)三矩阵: 2,162,688 | 输出形状: (2, 3, 512)
```

### 5.2 前沿注意力演进：差分注意力（Diff-Attention）与原生稀疏注意力（NSA）

围绕传统 Softmax 全注意力在超长序列下的“背景杂音分散”与“$O(N^2)$ 扫描开销”两大痛点，近年涌现出两类代表性结构创新：

1. **差分注意力（Differential Transformer）**：类比差分放大器消除共模电磁噪声的原理，计算两组注意力图并作差输出 $(A_1 - \lambda A_2) V$（V2 实现中将查询扩为 $2H$ 头，在**同一 GQA 键值组内相邻两个查询头**的聚合结果间作差，其中 $\lambda \in (0, 1)$ 由输入动态投影经 Sigmoid 生成）。由于差值权重允许出现负数且行和为 $1 - \lambda$，输出得以跳出 $V$ 的正值凸包，抑制长上下文无关背景干扰（需注意额外 $Q$ 头会增加参数与计算开销，并非零成本改造）。
2. **原生稀疏注意力（Native Sparse Attention, NSA）**：将每步查询对历史 KV 的访问拆分为三条门控融合支路——**块压缩支路**（将连续历史块压成摘要粗筛全局）、**块选择支路**（按摘要注意力分数挑出 Top-$n$ 重要历史块读取精细 KV）与**局部滑动窗口支路**（保留紧邻近期细节）。工程记账须谨记两点边界：**第一**，Top-$n$ 选块索引本身是离散跳变操作（梯度通过摘要支路、门控及已选中块的加权和反传，但跨选块边界无连续导数）；**第二**，后续新查询随时可能翻查早期另一块细节，因此推理期仍须保留完整历史 KV 缓存，不能直接把驻留缓存缩减为 $nb + W$。

---

## 6. 具身智能深度融合：DETR 与 ACT 动作块交叉注意力解码器

### 6.1 为什么机器人的“眼手协调”天然契合交叉注意力？

在具身智能技术栈中，交叉注意力绝不只存在于文本翻译器里——它是连接**高维空间视觉特征**与**定长控制指令/实体槽位**的黄金桥梁！最经典的两大范式一脉相承：

- **视觉感知端（DETR 目标检测）**：放弃手工锚框与非极大值抑制（NMS），预设 $N_q = 100$ 个可学习的**物体查询向量（Object Queries）**，通过交叉注意力并行向整张特征图提问“画面里第 $k$ 个物体在哪、是什么？”（详见 [07 · 检测、分割、姿态与跟踪](../感知与多模态专题/07-检测分割姿态与跟踪.md)）。
- **双臂灵巧操控端（ACT：Action Chunking with Transformers）**：在 ALOHA 等精细操作任务中，如果策略网络每 `20 ms` 只单步预测下一帧动作，微小的预测误差会像滚雪球一样把机器人推出演示分布（复合误差 Compounding Error），且人类停顿或多路径绕障会导致动作停滞颤抖。ACT 创造性地将 Transformer Encoder-Decoder 改造为**动作分块生成器**：
  1. **多模态记忆编码（Encoder Self-Attention）**：将多视角相机特征块（叠加上二维空间位置编码）、当前机械臂关节角本体 Token 以及 CVAE 潜风格 Token $z$ 拼成长度为 $T_{\text{mem}}$ 的记忆序列，经自注意力充分融合跨相机空间几何。
  2. **定长动作块并行查询（Decoder Cross-Attention）**：解码端完全不用缓慢的自回归递推，而是构造**固定 $K_{\text{chunk}}$ 个动作时间步位置查询向量（Action Queries，如 $K_{\text{chunk}} = 50$ 或 $100$，代表未来 1～2 秒内的第 $1, 2, \dots, K$ 步时刻）**作为 $Q$，把编码器融合后的多模态记忆作为 $K, V$！一次前向交叉注意力，第 $1$ 步查询聚焦当前夹爪指尖缝隙，第 $30$ 步查询提前锁定远处目标插槽，瞬间并行吐出整段平滑连续的 $(B, K_{\text{chunk}}, d_{\text{act}})$ 关节轨迹！

### 6.2 纯 Python + NumPy 可复现微核：多头交叉注意力动作块解码器

下面我们用纯 Python + NumPy 从零实现一个完整的 **ACT 多头交叉注意力动作块解码微核**，模拟包含多相机图像块、本体关节状态与一个临时掉线被屏蔽（`mem_valid_mask=False`）的腕部相机槽位，并严格验证三项核心物理/数学契约：

```python
import numpy as np


def sinusoidal_pe(length: int, d_model: int) -> np.ndarray:
    """生成 (length, d_model) 正弦位置编码，赋予动作步查询或记忆槽位时间/空间坐标"""
    pos = np.arange(length, dtype=float)[:, None]
    div = 10000.0 ** (-np.arange(0, d_model, 2, dtype=float) / d_model)
    pe = np.zeros((length, d_model))
    pe[:, 0::2] = np.sin(pos * div)
    pe[:, 1::2] = np.cos(pos * div)
    return pe


def act_cross_attention_decoder(
    action_queries: np.ndarray,
    memory_tokens: np.ndarray,
    mem_valid_mask: np.ndarray,
    params: dict[str, np.ndarray],
    num_heads: int = 4,
) -> tuple[np.ndarray, np.ndarray]:
    """ACT 风格动作块交叉注意力解码器：用固定 K_chunk 个动作查询并行检索多模态记忆"""
    # action_queries: (K_chunk, D) | memory_tokens: (B, T_mem, D) | mem_valid_mask: (B, T_mem)
    B, T_mem, D = memory_tokens.shape
    K_chunk = action_queries.shape[0]
    dh = D // num_heads

    # 1. 将共享的 K_chunk 个动作查询广播至 Batch，投影出 Q(B, H, K_chunk, dh) 与 K,V(B, H, T_mem, dh)
    Q_in = np.broadcast_to(action_queries[None, :, :], (B, K_chunk, D))
    Q = (Q_in @ params["Wq"]).reshape(B, K_chunk, num_heads, dh).transpose(0, 2, 1, 3)
    K = (memory_tokens @ params["Wk"]).reshape(B, T_mem, num_heads, dh).transpose(0, 2, 1, 3)
    V = (memory_tokens @ params["Wv"]).reshape(B, T_mem, num_heads, dh).transpose(0, 2, 1, 3)

    # 2. 交叉注意力打分: (B, H, K_chunk, T_mem)，沿最后一个记忆键轴 T_mem 施加掩码与 Softmax
    scores = (Q @ K.swapaxes(-2, -1)) / np.sqrt(dh)
    allow = mem_valid_mask[:, None, None, :]                   # 广播至 (B, 1, 1, T_mem)
    scores = np.where(allow, scores, -np.inf)
    attn_map = np.exp(scores - np.max(scores, axis=-1, keepdims=True))
    attn_map /= np.sum(attn_map, axis=-1, keepdims=True)

    # 3. 聚合记忆特征并经残差、LayerNorm 与动作头映射为 (B, K_chunk, d_action)
    ctx = (attn_map @ V).transpose(0, 2, 1, 3).reshape(B, K_chunk, D)
    hidden = Q_in + ctx @ params["Wo"]
    hidden_norm = (hidden - hidden.mean(axis=-1, keepdims=True)) / np.sqrt(
        hidden.var(axis=-1, keepdims=True) + 1e-5
    )
    action_chunk = hidden_norm @ params["W_act"] + params["b_act"]
    return action_chunk, attn_map


# 构造单臂抓取验证: Batch=2, 记忆长度 T_mem=11 (8个相机Patch + 1个腕部掉线补齐位 + 1个关节角 + 1个潜变量z)
rng = np.random.default_rng(2026)
B, T_mem, K_chunk, D, d_act = 2, 11, 6, 32, 7
params = {
    "Wq": rng.normal(scale=0.18, size=(D, D)),
    "Wk": rng.normal(scale=0.18, size=(D, D)),
    "Wv": rng.normal(scale=0.18, size=(D, D)),
    "Wo": rng.normal(scale=0.18, size=(D, D)),
    "W_act": rng.normal(scale=0.1, size=(D, d_act)),
    "b_act": np.zeros(d_act),
}

# 记忆端带传感器专属空间/模态位置编码，解码端用 K_chunk=6 个动作时间步查询
mem_raw = rng.normal(size=(B, T_mem, D)) + sinusoidal_pe(T_mem, D)[None, :, :]
mem_mask = np.ones((B, T_mem), dtype=bool)
mem_mask[0, 8] = False                                         # 样本 0 的第 8 号相机槽位掉线屏蔽!
act_queries = sinusoidal_pe(K_chunk, D)                        # 固定 6 步未来动作查询 (6, 32)

actions, attn = act_cross_attention_decoder(act_queries, mem_raw, mem_mask, params)

# 验证 1: 篡改被屏蔽的掉线槽位特征为极端异常值 1e6，验证输出动作零污染
mem_corrupted = mem_raw.copy()
mem_corrupted[0, 8, :] = 1e6
actions_corrupted, _ = act_cross_attention_decoder(act_queries, mem_corrupted, mem_mask, params)

# 验证 2: 打乱记忆序列 Token 排列顺序 (同步打乱 mask)，验证交叉注意力对记忆排列严格不变
perm = rng.permutation(T_mem)
actions_perm, _ = act_cross_attention_decoder(act_queries, mem_raw[:, perm, :], mem_mask[:, perm], params)

print(f"记忆输入形状: {mem_raw.shape} | 动作查询形状: {act_queries.shape} -> 并行解码动作块: {actions.shape}")
print(f"交叉注意力图形状: {attn.shape} | 沿记忆轴权重和: {attn[0, 0, 0].sum():.6f}")
print(f"样本 0 掉线槽位(idx=8)最大注意力权重: {attn[0, :, :, 8].max():.6f} | 极端污染后动作偏差: {np.max(np.abs(actions - actions_corrupted)):.2e}")
print(f"重排带位置编码的记忆序列后动作块最大偏差: {np.max(np.abs(actions - actions_perm)):.2e}")
print("样本 0 解码出的首步与末步 7-DoF 动作指令:\n", np.round(actions[0, [0, -1]], 4))
```

运行输出：

```text
记忆输入形状: (2, 11, 32) | 动作查询形状: (6, 32) -> 并行解码动作块: (2, 6, 7)
交叉注意力图形状: (2, 4, 6, 11) | 沿记忆轴权重和: 1.000000
样本 0 掉线槽位(idx=8)最大注意力权重: 0.000000 | 极端污染后动作偏差: 0.00e+00
重排带位置编码的记忆序列后动作块最大偏差: 7.77e-16
样本 0 解码出的首步与末步 7-DoF 动作指令:
 [[-0.3031  0.4594 -0.4761  0.9543 -0.3557 -0.0521 -0.25  ]
 [ 0.0531  0.0314 -0.8547  0.4599 -0.9544 -0.0432 -0.6064]]
```

输出中的 `7.77e-16`（双精度浮点机器误差极限）揭示了一条深刻的架构定理：**一旦多相机图像块预先加好了各自的二维空间与相机身份位置编码，交叉注意力对记忆序列在张量中的拼接先后顺序具有严格置换不变性**——但如果你漏掉了视觉端的位置编码，机械臂就会瞬间丧失空间方位感，把画面左上角的目标块和右下角的障碍物混为一谈！

---

## 7. 具身连接点：从本章通往机器人技术栈

- **端到端 Transformer 训练与推理解码闭环**：本章聚焦注意力内核与张量边界，若要手写包含分词嵌入、移位交叉熵损失与自回归采样的完整模型，请衔接同专题 [19 · Transformer 实现与训练实践](./19-Transformer实现与训练实践.md)、姐妹赛道 [03 · Attention 机制](../../llm-foundations/03-Attention机制.md) 以及系统推理工程 [14 · Transformer 推理与规模设计](../../llm-engineering/14-Transformer推理与规模设计.md)。
- **动作查询交叉注意力 → 双臂模仿学习 ACT 与扩散策略**：本章第 6 节实现的 Action Queries 并行解码机制，是具身核心课 [09 · 模仿学习：ACT 与 Diffusion Policy](../../embodied-core/14-Visuomotor-Imitation-ACT-and-Diffusion.md)（结合 CVAE 潜变量与时序集成 Temporal Ensembling）及 [21 · 扩散、流匹配与条件生成](./21-扩散流匹配与条件生成.md)（DiT 条件交叉注意力注入视觉观测）的直接算子底座。
- **多轴位置编码与混合因果掩码 → 视觉-语言-动作基座（VLA）**：在 OpenVLA 与 $\pi_0$ 等通用具身模型中，视觉图像块与语言指令采用双向可见掩码，而连续动作流匹配专家（Action Expert）通过跨层键值共享（KV Cache 复用）读取多模态记忆，详见 [10 · VLA 基础模型：$\pi_0$ 与 OpenVLA](../../embodied-core/15-VLA-Foundation-Models-OpenVLA-Pi0-RTC.md)。

---

## 8. 常见误区

- **直接用 `x.reshape(B, H, T, d_h)` 拆分多头**：跳过 `reshape(B, T, H, d_h)` 与 `transpose(0, 2, 1, 3)` 的两步法则，会按行优先内存把不同时间步强行混进同一个注意力头，造成隐蔽却致命的特征错位。
- **用乘以 `0` 代替加 `-inf` 做掩码，或搞反布尔掩码方向**：$\exp(0) = 1$ 无法屏蔽无效位置；混用 `F.scaled_dot_product_attention`（`True=允许`）与 `nn.MultiheadAttention`（`True=禁止`）更会导致模型在训练期直接偷看未来答案或只看 Padding 废位。
- **在 KV Cache 单步增量解码中照搬左上角 `tril(1, N)` 掩码**：导致新生成的 Token 只能看到序列第 `0` 个词而失明于其余全部历史上下文；必须按绝对坐标比较 `key_pos <= query_pos`。
- **把注意力权重热力图直接等同于“因果可解释性证据”**：注意力分数只是多头子空间内部的凸组合系数，特征经过多层残差与 FFN 混合后，局部高权重并不自动证明模型真正理解了物理碰撞或指代关系，必须配合反事实消融与闭环成功率评测。

---

## 小结

- 注意力机制通过可学习的相似度打分（加性打分或除以 $\sqrt{d_k}$ 稳住初始方差的缩放点积）与 Softmax 归一化，实现了突破固定向量瓶颈的可微键值检索，并将任意两位置的交互路径缩短为 $O(1)$。
- 自注意力（$Q, K, V$ 同源，复杂度 $O(T^2 d)$）负责序列内部全局融合；交叉注意力（$Q$ 来自目标查询端、$K, V$ 来自源记忆端，Softmax 严格沿键轴 $T_k$ 归一）使输出长度完全锚定于查询数 $T_q$，支撑了 DETR 与 ACT 动作块并行解码。
- 多头拆分（MHA）以 $4D^2$ 投影参数实现多子空间并行，GQA / MQA / MLA 通过共享键值头或低秩潜变量压缩大幅削减推理期 KV Cache 带宽瓶颈。
- 裸注意力具有置换等变性，须借助正弦编码、旋转位置编码（RoPE 正交旋转令固定内容内积仅依赖相对位移 $n-m$）、ALiBi 或多轴 MRoPE 注入时空几何，并严守 `-inf` 掩码、非空行防护与绝对位置缓存偏移契约。

---

## 练习与参考答案

1. **在机器人 ACT 模仿策略中，上游 3 台相机与关节编码器共输出 $T_{\text{mem}} = 452$ 个记忆 Token（隐维 $D = 512$，$H = 8$ 头），解码端使用 $K_{\text{chunk}} = 50$ 个动作查询向量做多头交叉注意力。请问多头打分矩阵的形状是什么？Softmax 应当沿哪一个维度长度做归一化？最终解码输出的序列长度是多少？**
   - **参考答案**：每头维度 $d_h = 512 / 8 = 64$，多头交叉注意力打分矩阵形状为 `(B, 8, 50, 452)`。Softmax 必须沿最后一个记忆键轴（维度长度为 `452` 的轴）做归一化，确保每个动作查询对 452 个传感器记忆槽位的注意力权重之和为 `1.0`。最终输出序列长度严格由查询数决定，等于 `50`（合并头后形状为 `(B, 50, 512)`）。
2. **某模型隐维 $D = 4096$，共 $L = 32$ 层，查询头数 $H_q = 32$（每头维度 $d_h = 128$），采用 `float16`（每元素 `2` 字节）推理。当批次 $B = 1$、上下文长度 $N = 8192$ 时，将标准 MHA 改为 $H_{kv} = 8$ 的 GQA，驻留 KV Cache 从多少字节降为多少字节？**
   - **参考答案**：按公式 $2 \times L \times B \times N \times H_{kv} \times d_h \times 2$ 计算：标准 MHA（$H_{kv} = 32$）需 $2 \times 32 \times 1 \times 8192 \times 32 \times 128 \times 2 = 4{,}294{,}967{,}296$ 字节（恰为 `4 GiB`）；改为 $H_{kv} = 8$ 的 GQA 后缩减为原来的 $8/32 = 1/4$，即 $1{,}073{,}741{,}824$ 字节（`1 GiB`），大幅缓解了自回归解码的显存带宽压力。
3. **在带 KV Cache 的自回归推理第 10 步（0 基绝对位置 `query_pos = 9`），当前输入 $Q$ 形状为 `(1, 8, 1, 64)`，缓存拼接后的 $K$ 形状为 `(1, 8, 10, 64)`。为什么不能把 `np.tril(np.ones((1, 10), dtype=bool))` 作为因果掩码传入？应怎样构造？**
   - **参考答案**：`np.tril(np.ones((1, 10), dtype=bool))` 生成的是从矩阵左上角起算的第 0 行 `[[True, False, ..., False]]`，它会错误地把第 9 号位置当成第 0 号位置，屏蔽掉索引 `1..9` 的全部近期上下文！正确做法是用绝对位置向量构造 `np.arange(10)[None, :] <= np.array([9])[:, None]`，生成全为 `True` 的 `[[True, ..., True]]`（当后续支持一次输入多个投机解码查询如 `[9, 10, 11]` 时，该绝对位置不等式同样自动生成正确的梯形因果掩码）。
4. **为什么说未加位置编码的双相机视觉记忆送入交叉注意力解码器会导致机器人抓取位置错乱，而给每个图像块加上“二维像素坐标编码 + 左右相机身份嵌入”后，哪怕把左相机与右相机在记忆轴上的拼接顺序前后对调，解码出的机械臂动作依然分毫不差？**
   - **参考答案**：交叉注意力算子 $\operatorname{Softmax}(Q K^\top / \sqrt{d_k}) V$ 在记忆键轴 $T_{\text{mem}}$ 上是集合加权求和 $\sum_i \alpha_i v_i$，满足加法交换律。未加位置编码时，图像左上角与右下角相同的颜色块具有完全相同的键值向量，模型无法分辨物体空间坐标；而一旦把各自的二维空间坐标与相机身份编码加进记忆特征，每个 Token 就自带唯一的时空身份证，对调记忆槽位顺序只是同步置换了键与值的求和次序，加权和结果保持严格置换不变。

---

## 参考与来源

- Ashish Vaswani et al., [*Attention Is All You Need*](https://arxiv.org/abs/1706.03762), NeurIPS, 2017 — 缩放点积注意力、多头注意力与 Transformer 奠基论文。
- Dzmitry Bahdanau, Kyunghyun Cho & Yoshua Bengio, [*Neural Machine Translation by Jointly Learning to Align and Translate*](https://arxiv.org/abs/1409.0473), ICLR, 2015 — 加性注意力与动态上下文对齐经典文献。
- Jianlin Su et al., [*RoFormer: Enhanced Transformer with Rotary Position Embedding*](https://arxiv.org/abs/2104.09864), Neurocomputing, 2024 — 旋转位置编码（RoPE）正交旋转与相对位置内积推导。
- Joshua Ainslie et al., [*GQA: Training Generalized Multi-Query Transformer Models from Multi-Head Checkpoints*](https://arxiv.org/abs/2305.13245), EMNLP, 2023 — 分组查询注意力（GQA）与 MHA 均值池化转换方案。
- Tony Z. Zhao et al., [*Learning Fine-Grained Bimanual Manipulation with Low-Cost Hardware (ACT)*](https://arxiv.org/abs/2304.13705), RSS, 2023 — 利用固定长度动作查询与交叉注意力并行解码双臂机器人动作块的经典工作。
- Tianzhu Ye et al., [*Differential Transformer*](https://arxiv.org/abs/2410.05258), ICLR, 2025 & DeepSeek-AI, [*Native Sparse Attention: Hardware-Aligned and Natively Trainable Sparse Attention*](https://arxiv.org/abs/2502.11089), 2025 — 差分注意力背景去噪与原生稀疏注意力三分支机制。
