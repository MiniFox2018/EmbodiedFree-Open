# 12 · Prompt、PEFT 与模型轻量化导览：从上下文适配到机载实时部署

> **学习目标**：从零建立从通用预训练底座通往大模型与具身边缘部署的高空技术地图，清晰掌握上下文学习（ICL）与先验去偏校准、Adapter 与 LoRA 低秩微调的梯度破锁机制和零延迟合并原理、知识蒸馏（高温暗知识与特权策略传递）以及对称/非对称量化、SmoothQuant 离群迁移与结构剪枝的数值机制；在此基础上实现重型特权教师策略向机载 100 Hz 轻量学生 MLP 的蒸馏与逐通道 INT8 量化闭环。

> **前置建议**：建议先掌握矩阵乘法、交叉熵与 KL 散度、Transformer 自注意力基础，可参考 [02 · 概率统计与信息论](./02-概率统计与信息论.md)、[09 · Transformer 与 LLM 演进](./09-Transformer与LLM演进.md)；后续深入工程实现可进一步衔接 [07 · 训练推理优化与 LoRA](../llm-foundations/07-训练推理优化与LoRA.md) 与 [15 · 训练资源与数值量化实现](../llm-engineering/15-训练资源与数值量化实现.md)。

---

## 1. 模型适配与轻量化的全景坐标系：先分清两根正交轴

### 1.1 行为适配轴 vs 部署压缩轴

当我们拿到一个耗资数百万美元预训练好的通用基础模型（无论是百亿参数的大语言模型，还是多模态视觉-语言-动作底座 VLA），想要让它在具体业务或真实机器人芯片上可靠运转，往往同时面临两道截然不同的工程拷问：

1. **行为适配轴（Adaptation：怎么让通用大脑学会我的专属任务？）**——底座模型没见过实验室自定义的机械臂安全协议，或者在新工种上输出格式散乱、动作分布生疏；
2. **轻量化压缩轴（Compression：怎么让庞然大物塞进机载边缘算力并跑进毫秒级延迟？）**——机器人背上的嵌入式计算卡（如 Jetson Orin）显存只有几 GB，而电机闭环控制回路每隔 $2\sim 10\,\text{ms}$（$100\sim 500\,\text{Hz}$）就催着要下一拍关节力矩指令！

```text
[通用预训练底座 Foundation Model]
   │
   ├── 轴一：行为适配（低成本改变任务分布，不缩小主干推理体积）
   │     ├─ Level 1: Prompt / 上下文学习 (ICL) ──> 零梯度更新，靠条件前缀激活瞬时工作记忆
   │     ├─ Level 2: PEFT (Soft Prompt / Adapter / LoRA) ──> 冻结主干，仅训 <1% 轻量旁路参数
   │     └─ Level 3: 全参数微调 (Full Fine-Tuning) ──> 全量重塑权重，显存开销约为权重体积 8~16 倍
   │
   └── 轴二：轻量化压缩（实质削减部署体积、内存带宽与前向延迟）
         ├─ 架构瘦身：知识蒸馏 (Knowledge Distillation) ──> 重型/特权教师传授软分布给轻量学生网络
         ├─ 位宽压缩：低比特量化 (PTQ / QAT / SmoothQuant / GPTQ) ──> FP16 映射至 INT8 / INT4
         └─ 连接裁剪：结构化与半结构化剪枝 (Pruning / 2:4 稀疏) ──> 剔除冗余神经元、通道或权重块
```

### 1.2 五大技术象限选型对照表

初学者最容易犯的战略误判，就是把**“减少训练时可更新的参数量（如 LoRA）”误以为是“缩小了推理时的模型体积或前向计算量”**。作为从通用 AI 通往大模型与具身工程的高空导览，请先在脑海里锚定这张**五大技术象限对照表**：

| 技术路线 | 核心所属轴 | 是否改写主干权重 | 训练显存开销 | 推理体积与延迟变化 | 典型适用象限与具身智能角色 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Prompt / ICL** | 行为适配 | **否**（权重全冻结） | **零训练显存** | 模型体积不变；前缀变长增加首字延迟与 KV 缓存 | 底座已具备底层能力，仅需实时切换任务规则、输出格式或外部环境状态 |
| **PEFT（LoRA）** | 行为适配 | 冻结主干，仅训 $<1\%$ 旁路 | **低**（省去主干优化器状态） | 合并回主干后**体积与推理延迟同原模型完全一致** | 注入新领域任务契约、新机器人末端动作分布或多技能插件热切换 |
| **全参数微调** | 行为适配 | **全量改写** | **极高**（约权重体积 $8\sim 16$ 倍） | 与原模型完全一致 | 海量数据深度重塑模型底层表征或跨模态词表对齐，算力充裕场景 |
| **知识蒸馏（KD）** | 轻量化压缩 | 训练全新**小尺寸学生网络** | 中等（需教师前向推理或缓存） | **模型体积与推理延迟数量级骤降**（换了小骨架！） | 把云端/仿真慢速重型教师策略压缩进机载 $100\,\text{Hz}$ 硬实时学生 MLP |
| **量化与剪枝** | 轻量化压缩 | 降低位宽或剔除冗余连接 | PTQ 极低；QAT 较高 | **静态显存缩减 $2\sim 4\times$**，配合硬件算子显著提速 | 边缘 GPU / NPU 显存受限部署，或配合 LoRA 组成 QLoRA 单卡微调 |

工程落地永远遵循**自顶向下的最小代价法则**：*能靠清晰可逆的 Prompt 与动态检索上下文解决，绝不急着改权重；必须改变输出分布时优先上 LoRA；而一旦撞上机载推理延迟或显存硬天花板，则必须动用知识蒸馏换小网络骨架，再辅以低比特量化压榨硬件访存带宽！*

---

## 2. 上下文学习（ICL）与提示校准：不碰梯度的瞬时工作记忆

### 2.1 结构化 Prompt 解剖与示例顺序偏置

现代系统工程中的 Prompt 绝不是“跟聊天机器人随口寒暄”，而是一份高度结构化的**推理期条件程序契约**，通常由六大部件组装：**角色与任务指令（Instruction）**、**严格的输出结构定义（Output Schema，如 JSON 字段约束）**、**少量输入输出示范对（Few-shot Demonstrations，常通过 KATE 等近邻检索动态挑选最相关示例）**、**外部环境状态或文档片段（Context / State）**、**可调用的工具接口声明（Tools）**以及**安全护栏边界（Constraints）**。

所谓**上下文学习（In-Context Learning, ICL）**，是指在推理阶段完全不运行梯度反向传播、模型权重 $\theta$ 分毫不改的前提下，仅靠拼接在查询 $x_{\text{query}}$ 前面的示范序列 $C = \{(x_1, y_1), \dots, (x_k, y_k)\}$ 改变 Transformer 各层的键值（Key-Value）注意力激活流，将预测条件分布平滑牵引至目标任务 $P_\theta(y \mid C, x_{\text{query}})$。面对长链条复杂任务时，引入**思维链（Chain-of-Thought, CoT）**要求模型在吐出最终答案前先显式生成“复杂目标 $\to$ 子任务分解 $\to$ 中间物理状态核验”的推理轨迹，实质上是把一步难以拟合的高复杂度映射拆解成了多步平滑的条件概率接力。

然而，Few-shot 上下文学习潜伏着一个极易踩坑的统计暗礁——**示例顺序敏感性与标签先验偏置（Prior Bias）**！大量实验发现，把完全相同的 4 个示范样本换一种先后排列顺序（比如最后一个示范恰好标为 `"向左绕行"`），语言模型受**近因偏置（Recency Bias）**和预训练词频偏置影响，哪怕面对空无一物的对称走廊，也可能给出 $75\%$ 偏向 `"向左绕行"` 的荒谬底色！

### 2.2 上下文先验校准（Contextual Calibration）手算与验证

怎样在不微调模型的前提下，把示范顺序和词频带来的“先天偏心眼”精确扣除？Zhao 等人提出的**上下文校准（Contextual Calibration）**用两步条件概率探测干净利落地解决了这一矛盾：

1. **空输入探测偏置基底**：保持示范前缀 $C$ 一字不改，将待测查询槽位替换成不含任何有效信息的占位符（如 `"N/A"` 或空字符串），前向运行一次测得模型的无信息先验分布 $p_{\text{null}} = P_\theta(y \mid C, \text{"N/A"}) \in \mathbb{R}^K$（理想无偏分类器应满足 $p_{\text{null}, i} = 1/K$）；
2. **逆先验对角缩放重归一化**：拿到真实查询的原始预测概率 $p_{\text{raw}} = P_\theta(y \mid C, x_{\text{query}})$ 后，用每个类别的概率除以它各自的空输入先验 $p_{\text{null}, i}$（矩阵形式即左乘逆先验对角矩阵 $W = \operatorname{diag}(p_{\text{null}})^{-1}$），再重新归一化使总和回到 $1$：

$$\tilde{p}_i = \frac{p_{\text{raw}, i} / p_{\text{null}, i}}{\sum_{j=1}^{K} \left(p_{\text{raw}, j} / p_{\text{null}, j}\right)}$$

亲手算一个二分类指令判别例子立刻看穿本质：假设受最后一个示范影响，模型对空占位符 `"N/A"` 测出的先验高达 $p_{\text{null}} = [0.75, 0.25]^\top$（严重偏向类别 `0`）。此时输入一条真实传感器描述，模型原始输出为 $p_{\text{raw}} = [0.60, 0.40]^\top$——若直接取最大值 `argmax` 会误判为类别 `0`；但细看变化趋势：真实输入其实把类别 `0` 从 $0.75$ 拉低到了 $0.60$，把类别 `1` 从 $0.25$ 大幅推高到了 $0.40$！代入校准公式：

- 计算似然比：$[0.60 / 0.75,\ 0.40 / 0.25]^\top = [0.80,\ 1.60]^\top$；
- 除以总和 $2.40$ 归一化：得到去偏后概率 $\tilde{p} = [0.3333,\ 0.6667]^\top$，稳稳纠偏翻盘为正确的类别 `1`！

```python
import numpy as np

# 1. 空输入占位符 "N/A" 探测出的模型固有顺序偏置 p_null
p_null = np.array([0.75, 0.25])

# 2. 真实测试样本下的原始输出概率 p_raw（受偏置拖累误判为类别 0）
p_raw = np.array([0.60, 0.40])

ratio = p_raw / p_null
p_calibrated = ratio / ratio.sum()

print("校准前原始概率:", p_raw.tolist(), "-> 预测类别:", int(np.argmax(p_raw)))
print("校准后去偏概率:", np.round(p_calibrated, 4).tolist(), "-> 预测类别:", int(np.argmax(p_calibrated)))
```

运行输出：

```text
校准前原始概率: [0.6, 0.4] -> 预测类别: 0
校准后去偏概率: [0.3333, 0.6667] -> 预测类别: 1
```

### 2.3 从连续软提示（Soft Prompt）到串行瓶颈适配器（Adapter）

当任务数据充足且离散文本提示表达力见顶时，早期参数高效微调探索过两条过渡路线：

- **连续软提示（Prompt Tuning / Prefix Tuning）**：不再受限于离散词表，直接在输入嵌入层或 Transformer 各层注意力键值前拼接一小段可学习的连续实数矩阵 $P \in \mathbb{R}^{m \times d}$。它参数极少，但白白挤占了宝贵的上下文序列窗口长度。
- **串行瓶颈适配器（Adapter）**：冻结原模型，在 Transformer 子层后面串联一个“先降维到 $r$、过非线性激活函数 $\sigma(\cdot)$、再升维回 $d$”的残差小模块：

$$h' = h + W_{\text{up}}\,\sigma\!\left(W_{\text{down}}\,h\right)$$

  仔细审视上面的代数结构：因为中间夹着一层**非线性激活函数 $\sigma(\cdot)$**，无论怎么用线性代数变形，$W_{\text{up}}\,\sigma(W_{\text{down}}\,h)$ 都**绝不可能在推理前合并进原有的线性权重矩阵里**！这意味着线上每次前向推理都必须额外排队跑完几十个串行小层，实测显著拖慢小批量（Small-Batch）实时控制延迟。那么，能不能设计一种**既拥有瓶颈低秩省显存优势、又不含中间非线性从而能在上线前 $100\%$ 融化合并回原矩阵**的结构？这正是 **LoRA** 横空出世的直接动因！

---

## 3. 参数高效微调（PEFT）与 LoRA：内在低秩子空间微创手术

### 3.1 算清全量微调撞上的“四笔显存硬账”

为什么单卡能够轻松推理一个 7B（70 亿参数）模型，一旦开启全参数微调却立刻爆显存（OOM）？我们把混合精度 AdamW 训练中每个可训练参数占用的静态显存拆开算一笔明白账（设可训练参数总数为 $\Phi$）：

1. **半精度模型权重（FP16 / BF16）**：每参数占 $2\,\text{Bytes}$，合计 $2\Phi$；
2. **半精度反向传播梯度（FP16 / BF16）**：每参数占 $2\,\text{Bytes}$，合计 $2\Phi$；
3. **优化器 FP32 主权重副本（Master Weights）**：防止微小更新步在半精度下被舍入吃掉，占 $4\Phi$；
4. **AdamW 一阶动量 $m$ 与二阶方差状态 $v$（FP32）**：各占 $4\Phi$，合计 $8\Phi$。

四项相加，**每放开 1 个可训练参数，光静态显存就要吃掉整整 $16\,\text{Bytes}$**（还未算上随批次大小和序列长度剧增的前向中间激活值 Activations）！对 7B 模型而言，$7 \times 10^9 \times 16\,\text{B} \approx 104.3\,\text{GiB}$，直接把所有训练预算堵死在了梯度和优化器状态上。

### 3.2 LoRA 低秩分解、梯度破锁推导与零延迟重参数化合并

Hu 等人提出的 **LoRA（Low-Rank Adaptation）** 基于一个坚实的实证发现：预训练权重矩阵 $W_0 \in \mathbb{R}^{d_{\text{out}} \times d_{\text{in}}}$ 已经具备极强的全秩表征基底，适配特定下游领域所需的增量矩阵 $\Delta W$ 具有极低的**内在秩（Intrinsic Rank）**。于是 LoRA 彻底冻结 $W_0$（零梯度、零优化器状态），在旁边**并联**两个极窄线性矩阵 $A \in \mathbb{R}^{r \times d_{\text{in}}}$ 与 $B \in \mathbb{R}^{d_{\text{out}} \times r}$（秩 $r \ll \min(d_{\text{in}}, d_{\text{out}})$，无任何中间非线性激活！）：

$$h = W_0 x + \frac{\alpha}{r} \Delta W x = W_0 x + \frac{\alpha}{r} B (A x)$$

让我们用基础矩阵微积分把它的**反向传播梯度**与**前向合并机制**彻底扒开看清：设上游传回对输出 $h$ 的梯度列向量为 $g_h = \frac{\partial \mathcal{L}}{\partial h} \in \mathbb{R}^{d_{\text{out}}}$，根据链式法则立即写出对 $B$ 和 $A$ 的精确偏导数：

$$\frac{\partial \mathcal{L}}{\partial B} = \frac{\alpha}{r} g_h (A x)^\top, \qquad \frac{\partial \mathcal{L}}{\partial A} = \frac{\alpha}{r} \left(B^\top g_h\right) x^\top$$

盯着这两个导数式，初学者常问的三大核心工程疑问迎刃而解：

- **疑问一：为什么初始化必须规定 $A \sim \mathcal{N}(0, \sigma^2)$ 高斯随机，而 $B = 0$ 严格全零？**
  看上面的梯度公式：若偷懒把 $A = 0$ 和 $B = 0$ 都设为零，第 1 步算出的 $\frac{\partial \mathcal{L}}{\partial B} = 0$ 且 $\frac{\partial \mathcal{L}}{\partial A} = 0$，两个矩阵死锁在零点一步也动不了！反之若两者都随机非零，第 0 步就有 $BA \neq 0$，平白无故往预训练精调好的隐藏态里注入大团随机噪声。而采用 **$A \neq 0,\ B = 0$ 非对称初始化**时：第 0 步前向增量 $B A x = 0$（完美保持原模型初始性能），同时因为 $A x \neq 0$，第 1 步反向传播 $\frac{\partial \mathcal{L}}{\partial B} = \frac{\alpha}{r} g_h (A x)^\top \neq 0$ **率先打破零锁更新 $B$**；紧接着第 2 步由于 $B$ 已非零，$\frac{\partial \mathcal{L}}{\partial A}$ 也随之全面激活！
- **疑问二：缩放常数 $\alpha / r$ 有什么用？** 当我们把秩 $r$ 翻倍（如从 $8$ 扩到 $16$）时，$B A$ 内积求和项数翻倍导致输出方差放大，除以 $r$ 能自动稳定旁路输出的数值尺度，省去每次调 $r$ 重新网格搜索学习率的麻烦。
- **疑问三：为什么部署时能做到严格的零推理延迟？** 因为旁路完全是线性的！上线前利用矩阵乘法分配律离线执行一次加法 $W_{\text{merged}} = W_0 + \frac{\alpha}{r} B A \in \mathbb{R}^{d_{\text{out}} \times d_{\text{in}}}$ 覆盖原权重，推理时的计算图与未微调的原模型**一模一样，连 1 次额外浮点乘加都不增加**！

我们用一个 $2 \times 2$ 矩阵（秩 $r = 1$，$\alpha = 1$）手算演练第 1 步梯度破锁全过程：设输入 $x = [2, 1]^\top$，上游回传误差梯度 $g_h = [1, -2]^\top$，初始低秩参数为

$$A^{(0)} = \begin{bmatrix} 1 & -1 \end{bmatrix}, \qquad B^{(0)} = \begin{bmatrix} 0 \\ 0 \end{bmatrix}$$

- **第 0 步前向**：先算低维投影 $z = A^{(0)} x = 1 \times 2 + (-1) \times 1 = 1$；再乘 $B^{(0)}$ 得增量 $B^{(0)} z = [0, 0]^\top$——完美做到起步零扰动！
- **第 1 步反向求导**：对 $A$ 的梯度 $\frac{\partial \mathcal{L}}{\partial A} = (B^{(0)\top} g_h) x^\top = 0 \cdot [2, 1] = [0, 0]$ 暂按兵不动；但对 $B$ 的梯度为 $\frac{\partial \mathcal{L}}{\partial B} = g_h (A^{(0)} x)^\top = [1, -2]^\top \times 1 = [1, -2]^\top \neq 0$！按学习率 $\eta = 0.1$ 更新一步后 $B^{(1)} = [-0.1, 0.2]^\top$ 立即脱离零点，下一轮迭代 $B^{(1)\top} g_h = -0.5 \neq 0$ 顺势唤醒 $A$ 的梯度！

用 NumPy 验证 LoRA 非对称初始化、合并推理等价性以及单个 $4096 \times 4096$ 矩阵的静态显存账单：

```python
import numpy as np

rng = np.random.default_rng(0)
d_out, d_in, r, alpha = 6, 4, 2, 4.0
W0 = rng.normal(0.0, 0.5, size=(d_out, d_in))
A = rng.normal(0.0, 0.1, size=(r, d_in))
B_init = np.zeros((d_out, r))
x = rng.normal(0.0, 1.0, size=d_in)

print("第 0 步初始旁路增量范数 ||B_init @ A||:", float(np.linalg.norm(B_init @ A)))

# 模拟微调收敛后的 B_trained，验证双路前向与重参数化合并权重前向严格一致
B_trained = rng.normal(0.0, 0.2, size=(d_out, r))
y_dual = W0 @ x + (alpha / r) * (B_trained @ (A @ x))
W_merged = W0 + (alpha / r) * (B_trained @ A)
y_merged = W_merged @ x
print(f"双路推理与合并矩阵推理最大绝对误差: {np.max(np.abs(y_dual - y_merged)):.2e}")

# 核算单个 4096x4096 矩阵在全量微调、FP16-LoRA 与 4-bit QLoRA 下的静态显存
n_full = 4096 * 4096
n_lora = 8 * (4096 + 4096)
mem_full_mib = (n_full * 16) / (1024 ** 2)
mem_lora_mib = (n_full * 2 + n_lora * 16) / (1024 ** 2)
mem_qlora_mib = (n_full * 0.5 + n_lora * 16) / (1024 ** 2)
print(f"LoRA(r=8) 可训练参数比例: {n_lora}/{n_full} = {n_lora / n_full * 100:.2f}%")
print(f"单矩阵静态显存 -> 全量微调: {mem_full_mib:.1f} MiB | LoRA: {mem_lora_mib:.1f} MiB | QLoRA: {mem_qlora_mib:.1f} MiB")
```

运行输出：

```text
第 0 步初始旁路增量范数 ||B_init @ A||: 0.0
双路推理与合并矩阵推理最大绝对误差: 5.55e-17
LoRA(r=8) 可训练参数比例: 65536/16777216 = 0.39%
单矩阵静态显存 -> 全量微调: 256.0 MiB | LoRA: 33.0 MiB | QLoRA: 9.0 MiB
```

---

## 4. 模型轻量化三剑客：知识蒸馏、低比特量化与结构剪枝

### 4.1 知识蒸馏（KD）：高温软分布暗知识与 $T^2$ 梯度补偿

当机载芯片连合并后的原尺寸主干都装不下或算不快时，必须换用参数少一两个数量级的轻量学生网络（Student）。为什么让学生向庞大的教师网络（Teacher）学习软概率分布，远比直接学人工标注的独热硬标签（One-Hot，如 `[1, 0, 0]`）效果好得多？

因为硬标签抹杀了类与类之间的**几何相似性暗知识（Dark Knowledge）**！面对一张“带柄陶瓷马克杯”的视觉观测，硬标签冷酷地把“圆柱保温壶”和“扁平铁扳手”统统打成 `0` 分；而教师网络的未归一化得分（Logits）$z = [4.0, 1.5, -1.0]^\top$ 却细腻地指出：“保温壶的抓握筒状轮廓与马克杯高度近似，而铁扳手截然不同”。为了防止常温（$T = 1$）Softmax 把峰值 `4.0` 挤压成 `0.9184` 淹没尾部比例，Hinton 知识蒸馏引入**温度系数 $T > 1$** 对教师与学生的 Logits 同步做高温软化，并联合优化硬标签交叉熵与软分布 KL 散度：

$$q_i^{(T)} = \frac{\exp(z_i / T)}{\sum_{j=1}^{K} \exp(z_j / T)}, \qquad \mathcal{L}_{\text{KD}} = (1 - \lambda)\,\mathcal{L}_{\text{CE}}\!\left(y, q_{\text{stu}}^{(1)}\right) + \lambda T^2 D_{\text{KL}}\!\left(q_{\text{tea}}^{(T)} \,\Big\|\, q_{\text{stu}}^{(T)}\right)$$

务必留意公式里的 **$T^2$ 缩放因子**：在高温极限下对学生 Logits $z_{\text{stu}, i}$ 求偏导，第一次来自概率展开差 $(q_{\text{stu}, i}^{(T)} - q_{\text{tea}, i}^{(T)}) \approx \frac{1}{K T}(z_{\text{stu}, i} - z_{\text{tea}, i})$ 贡献一个 $1/T$，第二次来自 $\partial (z_{\text{stu}, i} / T) / \partial z_{\text{stu}, i}$ 又贡献一个 $1/T$，导致软目标梯度幅值天然缩小为 $1/T^2$！显式乘回 $T^2$ 才能确保调高温度 $T$ 时软知识梯度不被硬标签梯度吞没。（在机器人连续动作空间蒸馏中，分类 KL 散度自然过渡为匹配教师连续控制动作的加权均方误差或高斯策略分布散度。）

### 4.2 对称/非对称量化、离群值危机与 SmoothQuant 等价迁移

选好轻量网络结构后，**量化（Quantization）**进一步将连续高精度浮点数（FP32/FP16）映射到离散低比特整数网格（INT8/INT4），同时砍掉静态存储与内存搬运带宽。工程中最核心的两种线性均匀量化方案为：

1. **对称量化（Symmetric Quantization，常用于零均值对称分布的权重）**：不设零点偏移，将 $[-|w|_{\max}, +|w|_{\max}]$ 对称映射至有符号整数区间 $[-q_{\max}, +q_{\max}]$（对 INT8 取 $q_{\max} = 127$）：

$$s = \frac{\max_i |w_i|}{q_{\max}}, \qquad q_i = \operatorname{clip}\!\left(\operatorname{round}\!\left(\frac{w_i}{s}\right), -q_{\max}, q_{\max}\right), \qquad \hat{w}_i = s \cdot q_i$$

2. **非对称仿射量化（Asymmetric Affine Quantization，常用于 ReLU/SwiGLU 后单侧偏置的激活值）**：若激活值全落在 $[0.0, 6.0]$ 非负区间，用对称量化会白白浪费掉 $[-127, -1]$ 整整一半负半轴刻度！为此引入整数**零点偏移（Zero-Point $z$）**，将实数区间 $[x_{\min}, x_{\max}]$ 满格映射至无符号 `UINT8` $[0, 255]$：

$$s = \frac{x_{\max} - x_{\min}}{255}, \qquad z = \operatorname{round}\!\left(-\frac{x_{\min}}{s}\right), \qquad q_i = \operatorname{clip}\!\left(\operatorname{round}\!\left(\frac{x_i}{s}\right) + z,\, 0,\, 255\right)$$

  这里藏着一个对机器人控制至关重要的数值细节——**精确零值对齐（Exact Zero Representation）**！假设某非对称速度信号范围为 $[-1.02, +4.08]\,\text{m/s}$，算得步长 $s = (4.08 - (-1.02)) / 255 = 0.02$，整数零点 $z = \operatorname{round}(1.02 / 0.02) = 51$。当机器人下达绝对静止指令 $x = 0.0$ 时，它被精确映射为整数 $q = 51$，反量化 $\hat{x} = 0.02 \times (51 - 51) = 0.0$ **误差严格为零**！若零点未取整对齐，静止指令反量化后会残留微小非零底数，导致真机在原地发生危险的缓慢蠕动（Creep）！

**量化工程最大的拦路虎是什么？是少数极端离群值（Outliers）撑爆步长 $s$！** 假设一个 $2 \times 4$ 权重矩阵第 `0` 行是精细小权重 $[0.12, -0.08, 0.05, -0.11]$，第 `1` 行出现一个离群值 $12.70$：若整张矩阵共用单一全局步长（**Per-Tensor 量化**），$s = 12.70 / 127 = 0.10$，第 `0` 行除以 $0.10$ 四舍五入全变成了粗糙的 $\pm 0.10$！仅对权重做量化（Weight-Only，如 **GPTQ** 二阶 Hessian 误差补偿、**AWQ** 激活感知显著权重保护、**QLoRA** 的 4-bit NF4 存储加 BF16 反量化计算）可通过**逐通道/分组量化（Per-Channel / Group-wise）**完美避开跨行污染。

但若想把权重和激活**同时压成 8 位整数跑硬件 INT8 矩阵乘加速（`W8A8`）**，麻烦就来了：硬件 INT8 矩阵乘指令要求激活 $X$ 只能按行（Per-Token）设缩放因子、权重 $W$ 按列（Per-Channel）设缩放因子，而大模型激活的离群尖峰偏偏固定出现在某几个**特征列通道**上！**SmoothQuant** 用一步绝妙的恒等对角变换化解了这一死结——在矩阵乘法 $Y = X W$ 中间插入一对互逆的正对角缩放矩阵 $\operatorname{diag}(s)^{-1} \operatorname{diag}(s) = I$：

$$Y = X W = \underbrace{\left(X \operatorname{diag}(s)^{-1}\right)}_{\hat{X}\text{（尖峰被削平！）}} \cdot \underbrace{\left(\operatorname{diag}(s) W\right)}_{\hat{W}\text{（离线吸收放大！）}}, \qquad s_j = \frac{\max(|X_{:, j}|)^\alpha}{\max(|W_{j, :}|)^{1 - \alpha}}$$

通常取迁移强度 $\alpha = 0.5$：把激活第 $j$ 列的刺头幅度除以 $s_j$ 压平，同时把权重第 $j$ 行离线乘上 $s_j$ 吸收进静态权重里，数学乘积 $Y$ 严格不变，却让 $\hat{X}$ 和 $\hat{W}$ 同时变得温顺易量化！（至于**结构剪枝**，需区分通用硬件难加速的零散非结构化稀疏与 Tensor Core 原生支持翻倍吞吐的 **2:4 半结构化稀疏**及整通道裁剪。）

用 NumPy 实测验证蒸馏温度软化、Per-Channel 逐行量化以及 SmoothQuant 对 `W8A8` 矩阵乘精度的挽救效果：

```python
import numpy as np

# 1. 验证知识蒸馏温度 T 对暗知识（非目标类相对几何相似性）的暴露作用
logits = np.array([4.0, 1.5, -1.0])  # [马克杯, 保温壶, 钢铁扳手]


def softmax_t(z: np.ndarray, T: float) -> np.ndarray:
    e = np.exp((z - z.max()) / T)
    return e / e.sum()


print("T=1.0 尖锐分布:", np.round(softmax_t(logits, 1.0), 4).tolist())
print("T=4.0 软化分布:", np.round(softmax_t(logits, 4.0), 4).tolist())

# 2. 对称 INT8 权重量化离群值危机：Per-Tensor 全局 vs Per-Channel 逐行
W_demo = np.array([[0.12, -0.08, 0.05, -0.11], [0.10, -0.20, 0.15, 12.70]])
s_global = np.max(np.abs(W_demo)) / 127.0
W_deq_global = s_global * np.clip(np.round(W_demo / s_global), -127, 127)
s_row = np.max(np.abs(W_demo), axis=1, keepdims=True) / 127.0
W_deq_row = s_row * np.clip(np.round(W_demo / s_row), -127, 127)

rmse_global = float(np.sqrt(np.mean((W_demo[0] - W_deq_global[0]) ** 2)))
rmse_row = float(np.sqrt(np.mean((W_demo[0] - W_deq_row[0]) ** 2)))
print("全局 INT8 还原第 0 行:", np.round(W_deq_global[0], 4).tolist(), f"| RMSE = {rmse_global:.4f}")
print("逐行 INT8 还原第 0 行:", np.round(W_deq_row[0], 4).tolist(), f"| RMSE = {rmse_row:.4f}")

# 3. 验证 SmoothQuant 等价对角迁移对 W8A8 激活离群尖峰（第 1 列高达 40.0）的误差抑制
X_act = np.array([[0.4, 40.0, -0.3], [-0.2, 36.0, 0.5]])
W_mat = np.array([[0.5, -0.4], [0.2, 0.3], [-0.6, 0.5]])
Y_exact = X_act @ W_mat


def q8_tensor(M: np.ndarray) -> np.ndarray:
    s = np.max(np.abs(M)) / 127.0 + 1e-12
    return s * np.clip(np.round(M / s), -127, 127)


err_naive = float(np.max(np.abs(q8_tensor(X_act) @ q8_tensor(W_mat) - Y_exact)))
s_mig = np.sqrt(np.max(np.abs(X_act), axis=0) / np.max(np.abs(W_mat), axis=1))
err_smooth = float(np.max(np.abs(q8_tensor(X_act / s_mig[None, :]) @ q8_tensor(W_mat * s_mig[:, None]) - Y_exact)))
print(f"W8A8 矩阵乘最大误差 -> 直接量化: {err_naive:.4f} | SmoothQuant 平滑后: {err_smooth:.4f}")
```

运行输出：

```text
T=1.0 尖锐分布: [0.9184, 0.0754, 0.0062]
T=4.0 软化分布: [0.5489, 0.2938, 0.1573]
全局 INT8 还原第 0 行: [0.1, -0.1, 0.1, -0.1] | RMSE = 0.0292
逐行 INT8 还原第 0 行: [0.12, -0.0803, 0.0501, -0.1096] | RMSE = 0.0003
W8A8 矩阵乘最大误差 -> 直接量化: 0.2111 | SmoothQuant 平滑后: 0.0280
```

### 4.3 结构剪枝（Pruning）、激活感知稀疏（Wanda）与硬件加速边界

除了减少每个参数的比特位数（量化），另一条轻量化路线是直接把不重要的连接置零砍掉——即**模型剪枝（Pruning）**。但初学者必须避开两个致命盲区：

1. **硬件稀疏加速真相（非结构化 vs `2:4` 半结构化 vs 结构化）**：如果你在矩阵里东挖一个零、西挖一个零（**非结构化稀疏**），哪怕挖空 $50\%$，普通 GPU 稠密矩阵单元依然要老老实实把那些 `0` 读进寄存器做乘加，不仅不加速反而可能因索引开销变慢！工程真正能拿到实打实硬件提速的只有两类：一是现代 Tensor Core 原生硬件支持的 **`2:4` 半结构化稀疏**（每连续 4 个权重强制恰好保留 2 个非零元，理论算力翻倍），二是直接整行整列删掉神经元或注意力头的**结构化通道剪枝**。
2. **为什么不能只按权重绝对值 $|W_{ij}|$ 大小乱剪？** 假设某神经元有两个输入权重 $W = [0.80, 0.15]$，朴素幅度剪枝（Magnitude Pruning）一看 $0.15 < 0.80$ 就一刀把 $0.15$ 砍成 $0$！但如果校准集激活显示第 0 维是微弱背景噪声（幅值 $\sim 0.1$，贡献 $0.80 \times 0.1 = 0.08$），而第 1 维是主传感器高幅通道（幅值 $\sim 20.0$，贡献 $0.15 \times 20.0 = 3.00$），砍掉 $0.15$ 就等于自毁了 $97\%$ 的有效信号！因此现代后训练剪枝（如 **Wanda** 与利用近似二阶逆 Hessian 补偿的 **SparseGPT**）以**权重与输入激活列范数的乘积**度量连接重要度：

$$S_{ij} = |W_{ij}| \cdot \|X_{:, j}\|_2$$

用 NumPy 对比朴素幅度剪枝与 Wanda 激活感知剪枝在 `2:4` 半结构化稀疏约束下的输出保真度：

```python
import numpy as np

rng = np.random.default_rng(7)
# 校准激活 X_cal (100, 4)：第 1、3 列为高幅主传感通道，第 0、2 列为微弱背景通道
X_cal = rng.normal(0.0, 1.0, size=(100, 4)) * np.array([0.1, 20.0, 0.1, 18.0])
W_orig = np.array([[0.80, 0.15, -0.70, -0.18], [-0.65, -0.12, 0.90, 0.16]])
Y_ref = X_cal @ W_orig.T


def top2_of_4_mask(scores: np.ndarray) -> np.ndarray:
    """实现硬件友好的 2:4 半结构化稀疏掩码：每行 4 个元素仅保留得分最高的 2 个。"""
    ranks = np.argsort(np.argsort(scores, axis=1), axis=1)
    return ranks >= 2


mask_mag = top2_of_4_mask(np.abs(W_orig))
rmse_mag = float(np.sqrt(np.mean((X_cal @ (W_orig * mask_mag).T - Y_ref) ** 2)))

wanda_scores = np.abs(W_orig) * np.linalg.norm(X_cal, axis=0, keepdims=True)
mask_wanda = top2_of_4_mask(wanda_scores)
rmse_wanda = float(np.sqrt(np.mean((X_cal @ (W_orig * mask_wanda).T - Y_ref) ** 2)))

print("朴素幅度剪枝保留掩码 (第0行):", mask_mag[0].astype(int).tolist(), f"| 输出 RMSE = {rmse_mag:.4f}")
print("激活感知剪枝保留掩码 (第0行):", mask_wanda[0].astype(int).tolist(), f"| 输出 RMSE = {rmse_wanda:.4f}")
```

运行输出：

```text
朴素幅度剪枝保留掩码 (第0行): [1, 0, 1, 0] | 输出 RMSE = 4.1222
激活感知剪枝保留掩码 (第0行): [0, 1, 0, 1] | 输出 RMSE = 0.0968
```

剪掉同样 $50\%$ 的权重，激活感知准则将输出均方根误差从灾难性的 `4.1222` 骤降至 `0.0968`（降低逾 **42 倍**）！

---

## 5. 跨学科心智模型与具身深度融合：特权教师向机载 100 Hz 策略蒸馏

### 5.1 四大手段的物理隐喻与假设失效边界

在真实机器人系统架构设计中，请用以下四个物理画面把四种手段的适用边界焊进直觉：

- **Prompt / ICL 如同“贴在示教器屏幕边的即时便签纸”**：一秒更换任务说明，绝不动底层电路；**失效边界**是若底座模型预训练词表从未对齐过连续物理量纲与动力学坐标，再华丽的提示词也无法直接驱动伺服电机。
- **LoRA 如同“在粗壮主神经束旁微创搭设低秩分流桥”**：花 $1\%$ 显存代价即可为 VLA 大模型习得新夹爪末端坐标系或新工种动作规范；**失效边界**是合并后推理计算量丝毫不减，救不了算力见底的嵌入式微控制器。
- **知识蒸馏如同“全知教练将复杂直觉浓缩传授给敏捷少年”**：彻底换上小巧骨骼实现数量级提速；**失效边界**是若教师输出呈多峰分叉分布（左绕障与右绕障皆可），用单峰均方误差硬蒸馏给确定性小 MLP 会算出撞向障碍正中间的灾难均值（此时学生端应配流匹配或混合高斯头）。
- **低比特量化如同“把精密游标卡尺换成粗刻度木尺”**：大幅节省存储带宽；**失效边界**是在高增益闭环控制中，过粗的动作量化台阶会在平衡点附近诱发持续跳变的**极限环高频抖振（Limit-Cycle Chattering）**，烧毁减速器或震碎抓取物！

在实际推进具身模型上机时，可按以下**五步工程诊断清单**精准匹配轻量化武器：

1. **只改高层任务编排或 JSON 工具契约，底座能力已够用**：直接采用结构化 Prompt + 动态示例检索 + 空输入先验校准，零训练成本当天上线；
2. **需将 7B 级通用 VLA 底座适配至本实验室新构型机械臂与相机视角，但只有单张 24 GB 显卡**：启用 **4-bit QLoRA**（NF4 存主干 + BF16 训低秩旁路）；
3. **同一台服务机器人需在“叠衣服、擦灶台、倒水”数十种专精技能间秒级切换**：共享同一份冻结主干显存，按需热插拔切换几十 MB 的独立 **LoRA 技能权重包**；
4. **策略需要塞进机载嵌入式芯片跑 $100\sim 500\,\text{Hz}$ 全身力矩闭环**：切勿硬塞百亿参数大模型，必须用**特权—本体策略蒸馏（KD）**训练几百至几万参数的袖珍学生 MLP；
5. **边缘推理受限于内存带宽，且网络同时输出跨数量级物理控制量**：启用 **Per-Channel 逐通道量化**（若上 `W8A8` 硬件整数加速则配合 **SmoothQuant** 平滑激活离群列）。

### 5.2 可复现具身微核：特权教师策略蒸馏 $\to$ 194 参数机载学生 + 100 Hz 闭环量化检验

在现代足式与全身移动操作机器人（如 **RMA 快速电机适应架构**）中，“特权教师策略蒸馏 + 逐通道 INT8 量化”是打通 Sim2Real 硬实时控制的核心工业流水线：

1. **仿真重型特权教师**：在并行物理仿真器中直接读取真机无法测量的**特权负载质量真值 $m_{\text{priv}}$**，精确输出全身各关节目标力矩；
2. **机载 100 Hz 轻量学生 MLP**：真机板卡上仅部署一个 **194 参数的超袖珍 2 层网络**（`5 -> 24 -> 2`），不读特权真值，而是根据关节状态与历史电流残差线索复现教师动作；
3. **跨量纲多关节量化生死线**：移动操作机器人同时输出**重载髋关节大扭矩（峰值 $\pm 80\,\text{N}\cdot\text{m}$）**与**灵巧手指尖微力矩（峰值仅 $\pm 0.20\,\text{N}\cdot\text{m}$，相差 400 倍！）**。下面我们用纯 NumPy 手写完整蒸馏训练与 $100\,\text{Hz}$ 指尖抓取闭环仿真，亲眼见证全局量化如何毁掉精细指尖控制、而逐通道量化如何无损救场：

```python
import numpy as np

rng = np.random.default_rng(42)
N = 1500
e_hip = rng.uniform(-1.0, 1.0, size=N)
dq_hip = rng.uniform(-1.5, 1.5, size=N)
e_fin = rng.uniform(-1.0, 1.0, size=N)
dq_fin = rng.uniform(-1.5, 1.5, size=N)
m_priv = rng.uniform(0.5, 2.5, size=N)  # 仿真特权负载质量（真机不可直接读取）

# 1. 重型特权教师策略输出两路量纲悬殊的力矩：[重载髋关节 ±80 N·m, 灵巧指尖 ±0.2 N·m]
tau_hip_tea = 75.0 * np.tanh(1.2 * e_hip) - 12.0 * dq_hip + 10.0 * m_priv * np.sin(e_hip + 0.5)
tau_fin_tea = 0.18 * np.tanh(1.5 * e_fin) - 0.04 * dq_fin + 0.03 * m_priv * np.cos(e_fin)
Y_tea = np.column_stack([tau_hip_tea, tau_fin_tea])

# 2. 机载轻量学生 MLP (5 -> 24 -> 2，总计仅 194 个参数！输入本体状态与带噪历史负载线索)
load_clue = m_priv + rng.normal(0.0, 0.03, size=N)
X_stu = np.column_stack([e_hip, dq_hip, e_fin, dq_fin, load_clue])

W1 = rng.normal(0.0, 0.3, size=(5, 24))
b1 = np.zeros((1, 24))
W2 = rng.normal(0.0, 0.05, size=(24, 2))
b2 = np.zeros((1, 2))

mW1, vW1 = np.zeros_like(W1), np.zeros_like(W1)
mb1, vb1 = np.zeros_like(b1), np.zeros_like(b1)
mW2, vW2 = np.zeros_like(W2), np.zeros_like(W2)
mb2, vb2 = np.zeros_like(b2), np.zeros_like(b2)
loss_scale = np.array([[1.0, 150.0]])

lr = 0.03
for step in range(1, 601):
    H = np.tanh(X_stu @ W1 + b1)
    pred = H @ W2 + b2
    diff = (pred - Y_tea) * (loss_scale ** 2) * (2.0 / N)
    dW2, db2 = H.T @ diff, diff.sum(axis=0, keepdims=True)
    dZ1 = (diff @ W2.T) * (1.0 - H ** 2)
    dW1, db1 = X_stu.T @ dZ1, dZ1.sum(axis=0, keepdims=True)
    for p, g, m, v in [(W1, dW1, mW1, vW1), (b1, db1, mb1, vb1), (W2, dW2, mW2, vW2), (b2, db2, mb2, vb2)]:
        m[:] = 0.9 * m + 0.1 * g
        v[:] = 0.999 * v + 0.001 * (g ** 2)
        p -= lr * (m / (1.0 - 0.9 ** step)) / (np.sqrt(v / (1.0 - 0.999 ** step)) + 1e-8)


def quant_global(W: np.ndarray) -> np.ndarray:
    s = np.max(np.abs(W)) / 127.0 + 1e-12
    return s * np.clip(np.round(W / s), -127, 127)


def quant_per_channel(W: np.ndarray) -> np.ndarray:
    s = np.max(np.abs(W), axis=0, keepdims=True) / 127.0 + 1e-12
    return s * np.clip(np.round(W / s), -127, 127)


P_fp32 = np.tanh(X_stu @ W1 + b1) @ W2 + b2
P_gq = np.tanh(X_stu @ quant_global(W1) + b1) @ quant_global(W2) + b2
P_cq = np.tanh(X_stu @ quant_per_channel(W1) + b1) @ quant_per_channel(W2) + b2

print("学生输出层 W2 两列最大绝对权重 [髋关节, 指尖]:", np.round(np.max(np.abs(W2), axis=0), 4).tolist())
for tag, P in [("FP32 轻量学生", P_fp32), ("Per-Tensor 全局INT8", P_gq), ("Per-Channel 逐通道INT8", P_cq)]:
    r_hip = float(np.sqrt(np.mean((P[:, 0] - Y_tea[:, 0]) ** 2)))
    r_fin = float(np.sqrt(np.mean((P[:, 1] - Y_tea[:, 1]) ** 2)))
    print(f"{tag:22s} | 髋关节 RMSE = {r_hip:.4f} N·m | 灵巧指尖 RMSE = {r_fin:.4f} N·m")


# 3. 100 Hz 闭环灵巧指尖抓取仿真（挂载 1.8 kg 烧杯从 q=0.0 rad 闭合至目标 0.50 rad）
def sim_finger_100hz(W1_u: np.ndarray, W2_u: np.ndarray) -> float:
    q_f, dq_f, q_ref, m_cup, dt = 0.0, 0.0, 0.50, 1.8, 0.01
    for _ in range(150):
        e_f = q_ref - q_f
        obs = np.array([[0.2, 0.0, e_f, dq_f, m_cup]])
        tau_f = float((np.tanh(obs @ W1_u + b1) @ W2_u + b2)[0, 1])
        ddq_f = (tau_f - 0.03 * m_cup * np.cos(e_f) - 0.04 * dq_f) / 0.008
        dq_f += ddq_f * dt
        q_f += dq_f * dt
    return abs(q_ref - q_f)


print(
    f"100Hz 闭环指尖稳态定位误差 -> FP32: {sim_finger_100hz(W1, W2):.4f} rad | "
    f"全局INT8: {sim_finger_100hz(quant_global(W1), quant_global(W2)):.4f} rad | "
    f"逐通道INT8: {sim_finger_100hz(quant_per_channel(W1), quant_per_channel(W2)):.4f} rad"
)
```

运行输出：

```text
学生输出层 W2 两列最大绝对权重 [髋关节, 指尖]: [4.9092, 0.1866]
FP32 轻量学生              | 髋关节 RMSE = 2.2126 N·m | 灵巧指尖 RMSE = 0.0062 N·m
Per-Tensor 全局INT8      | 髋关节 RMSE = 2.2182 N·m | 灵巧指尖 RMSE = 0.0445 N·m
Per-Channel 逐通道INT8    | 髋关节 RMSE = 2.2122 N·m | 灵巧指尖 RMSE = 0.0064 N·m
100Hz 闭环指尖稳态定位误差 -> FP32: 0.0143 rad | 全局INT8: 0.0769 rad | 逐通道INT8: 0.0200 rad
```

看这组力透纸背的闭环实测结果：因为重载髋关节列最大权重（`4.9092`）是灵巧指尖列（`0.1866`）的 26 倍以上，**全局 INT8 量化让指尖力矩误差暴增 7 倍以上（`0.0445 N·m`），在 100 Hz 物理闭环中造成高达 `0.0769 rad`（约 $4.4^\circ$）的严重夹持失准**；而切换为 **Per-Channel 逐输出通道 INT8** 后，力矩误差锁死在 `0.0064 N·m`，闭环稳态误差回到 `0.0200 rad`，兼得 $4\times$ 权重压缩与高精度柔顺力控！

---

## 6. 具身连接点：从本章通往机器人技术栈

- **LoRA / QLoRA 参数高效微调 $\to$ 视觉-语言-动作大模型（VLA）真机适配**：在 [04 · 微调与参数高效适配](../llm-engineering/04-微调与参数高效适配.md) 与 [10 · VLA 基础模型（$\pi_0$ / OpenVLA）](../embodied-core/15-VLA-Foundation-Models-OpenVLA-Pi0-RTC.md) 中，利用单卡 QLoRA 在几十条真机遥操作轨迹上微调 7B OpenVLA 底座已成为具身实验室标配工作流。
- **特权教师—机载学生策略蒸馏 $\to$ 足式机器人盲走与 Sim2Real 部署**：本章第 5.2 节的特权蒸馏架构正是 [07 · 足式运动控制强化学习（PPO / AMP）](../embodied-core/12-RL-Locomotion-PPO-RMA-and-AMP.md) 与 [08 · 遥操作与 Sim2Real 真机部署](../embodied-core/13-Whole-Body-Teleop-and-Sim2Real-Safety.md) 中跨越仿真到现实复杂地形盲走的核心引擎。
- **低比特量化与算子融合 $\to$ 机载边缘芯片硬实时推理**：衔接 [09 · 跨硬件部署](../llm-engineering/09-跨硬件部署.md)、[15 · 训练资源与数值量化实现](../llm-engineering/15-训练资源与数值量化实现.md) 与 [02 · 实时控制与现代 C++20](../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 中的 TensorRT / ONNX Runtime 边缘低延迟部署。

---

## 7. 常见误区

- **误以为“上了 LoRA 就能让推理速度变快、部署包变小”**：LoRA 省的是训练阶段的梯度与优化器状态显存；推理合并回 $W_0$ 后，矩阵尺寸与乘加计算量跟原模型一模一样，加速推理必须靠蒸馏、量化或剪枝。
- **把 LoRA 的 $A$ 和 $B$ 两个低秩矩阵同时初始化为全零或同时随机非零**：双零初始化会导致梯度恒为零无法启动学习，双随机初始化则会在第 0 步污染预训练表征；标准铁律是一端高斯随机、另一端严格全零。
- **误以为 QLoRA 在 4-bit 整数下直接完成全部反向传播矩阵乘加**：QLoRA 的 4-bit NF4 是**存储格式**，前向与反向矩阵运算时会临时反量化回 BF16/FP16 计算精度，从而兼顾显存压缩与梯度数值稳定。
- **以为只要把权重压成 INT4，任何硬件上推理就一定比 FP16 快 4 倍**：实际推理提速高度依赖目标 GPU/NPU 是否具备对应低比特硬件算子（Kernel）以及受限于算力还是访存带宽；缺乏底层算子支持时频繁反量化反而可能拖慢小批量计算。
- **对多量纲耦合输出层或含离群通道层直接套用全局 Per-Tensor 量化**：导致小幅值高灵敏度通道（如精细夹爪力矩或细微注意力头）被极端大值通道掩盖失真。

---

## 小结

- 模型工程改造须分清两根正交坐标轴：**Prompt / ICL 与 PEFT（LoRA）**负责按需低成本适配任务行为，而**知识蒸馏、低比特量化与剪枝**负责实质压缩推理体积与计算延迟。
- 上下文学习不改动任何参数即可通过示范前缀迁移行为，配合空输入逆先验**上下文校准**可有效消除顺序偏置；相比因夹带非线性激活而无法合并的串行 Adapter，**LoRA** 利用一随机一全零初始化的纯线性低秩旁路 $\frac{\alpha}{r}BA$ 大幅削减优化器显存，并支持离线合并实现零额外推理延迟。
- **知识蒸馏**借助高温软分布（乘 $T^2$ 补偿梯度量纲）将重型或特权教师的暗知识浓缩进机载轻量学生网络；**量化**通过对称或带零点的仿射整数刻度削减带宽压力，工程上须借助逐通道（Per-Channel）量化、SmoothQuant 等价对角迁移或 GPTQ/AWQ 化解离群值精度坍塌。

---

## 练习与参考答案

1. **为什么说“LoRA 只训练原矩阵 $0.39\%$ 的参数”并不意味着整个微调训练的显存占用和前向耗时也降到了原来的 $0.39\%$？相比串行 Adapter，为什么 LoRA 推理时能做到零额外延迟？**
   - **参考答案**：LoRA 削减到 $0.39\%$ 的只是可训练参数梯度与优化器动量/方差状态显存，冻结主干权重 $W_0$ 的存储以及随批次和序列长度增长的前向激活值依然占大头。串行 Adapter 因内部包裹了非线性激活函数 $\sigma(\cdot)$ 无法合并进原线性层；而 LoRA 旁路完全线性，上线前可利用分配律计算 $W_{\text{merged}} = W_0 + \frac{\alpha}{r}BA$ 一次性合并，前向推理无任何额外算子。
2. **在 LoRA 低秩分解 $\Delta W = \frac{\alpha}{r} B A$ 中，如果把 $A$ 和 $B$ 都初始化为全零矩阵会发生什么？如果都用标准正态分布随机初始化又有什么危害？**
   - **参考答案**：根据反向传播公式 $\frac{\partial \mathcal{L}}{\partial B} = \frac{\alpha}{r}g_h(Ax)^\top$ 与 $\frac{\partial \mathcal{L}}{\partial A} = \frac{\alpha}{r}(B^\top g_h)x^\top$，若 $A=0$ 且 $B=0$，两边梯度在第一步全部锁死为零，参数永远无法更新；若两者都随机非零初始化，起步时 $\Delta W = BA \neq 0$ 会向已收敛的预训练主干注入大幅随机噪声破坏表征。
3. **在 Hinton 知识蒸馏损失中，为什么要引入大于 $1$ 的温度系数 $T$ 并在软目标 KL 散度项前乘以 $T^2$？若教师策略在绕障任务上输出左右两条等概率轨迹，直接用均方误差蒸馏给单输出确定性 MLP 会出什么事故？**
   - **参考答案**：升温 $T > 1$ 能平滑尖锐峰值、暴露次优类别间的相对相似性“暗知识”；由于高温软概率对 Logits 求导幅值会按 $1/T^2$ 缩小，乘回 $T^2$ 可保持软硬两项梯度量级平衡。若教师轨迹呈左右双峰分叉，确定性单峰均方误差蒸馏会求取条件期望均值，导致学生学出直撞中间障碍物的平均动作。
4. **当把同时输出“重载髋关节力矩（$\pm 80\,\text{N}\cdot\text{m}$）”和“灵巧指尖微力矩（$\pm 0.2\,\text{N}\cdot\text{m}$）”的学生策略做 INT8 量化，或做 `W8A8` 激活+权重联合量化遇到激活离群列时，分别应采用什么数值手段保住精度？**
   - **参考答案**：对量纲悬殊的多输出权重矩阵应采用 **Per-Channel（逐输出通道）量化**，为髋关节列与指尖列分别计算独立缩放步长 $s_j$，避免大扭矩通道吞没微力通道分辨率；对 `W8A8` 中的激活离群列，可采用 **SmoothQuant** 插入互逆对角阵 $(X\operatorname{diag}(s)^{-1})(\operatorname{diag}(s)W)$，在不改变矩阵乘积的前提下将激活尖峰平滑迁移给离线权重吸收。

---

## 参考与来源

- [Brown et al. (2020) — Language Models are Few-Shot Learners (GPT-3 & In-Context Learning)](https://arxiv.org/abs/2005.14165)
- [Zhao et al. (2021) — Calibrate Before Use: Improving Few-Shot Performance of Language Models](https://arxiv.org/abs/2102.09690)
- [Hu et al. (2022) — LoRA: Low-Rank Adaptation of Large Language Models](https://arxiv.org/abs/2106.09685)
- [Hinton et al. (2015) — Distilling the Knowledge in a Neural Network](https://arxiv.org/abs/1503.02531)
- [Dettmers et al. (2023) — QLoRA: Efficient Finetuning of Quantized LLMs](https://arxiv.org/abs/2305.14314)
- [Xiao et al. (2023) — SmoothQuant: Accurate and Efficient Post-Training Quantization for LLMs](https://arxiv.org/abs/2211.10438)
- [Kumar et al. (2021) — RMA: Rapid Motor Adaptation for Legged Robots](https://arxiv.org/abs/2107.04034)
