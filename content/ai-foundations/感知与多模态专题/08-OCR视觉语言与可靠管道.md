# 08 · 场景文字识别、视觉语言理解与可靠校验管道

> **学习目标**：从任意朝向场景文字的“四边形检测—单应性透视矫正—序列识别”三阶流水线出发，从零推导连接主义时序分类（CTC）前向动态规划与前缀束搜索、原生高分辨率视觉语言模型（VLM）动态切块与跨模态词元桥接机制、超越字符错误率（CER）的量纲与面板空间拓扑契约，并构建具身机器人在读取电梯楼层按键、工业压力表盘与药瓶剂量标签时的防反光多帧投票、熵门限拒识与动作前二次确认安全管道。

> **前置建议**：建议先熟悉二维空间检测分割坐标契约、多模态对比表征与 Transformer 自注意力机制，可参考 [07 · 检测、开放词汇分割、6D 姿态与多目标跟踪](./07-检测分割姿态与跟踪.md)、[03 · 多模态学习](./03-多模态学习.md) 与 [04 · 注意力机制与 Transformer](../深度学习专题/04-注意力机制与Transformer.md)。

---

## 1. 物理世界里的文字感知：检测—透视矫正—序列识别流水线

### 1.1 为什么机器人读药瓶和电梯面板比扫 A4 文档难十倍？

在办公室扫描仪里，白纸黑字的文档平展、光照均匀、行列正交；然而当一台服务机器人走进医院走廊或化工厂车间，它面对的**场景文字（Scene Text）**却遍布物理陷阱：拉丝不锈钢电梯面板上的镜面高光斑刚好盖住楼层数字的一横，斜向仰视拍摄让方形阀门铭牌畸变成梯形，圆柱形玻璃药瓶边缘将剂量单位压缩得窄如发丝。更致命的是，在具身操作中**“认对字符却解绑空间关系”等同于盲目行动**——读出了字符串 `"2.50"`，若搞不清它旁边印的是 `"MPa"` 还是 `"bar"`，或者分不清 `"B2"` 标签对应的究竟是左侧还是右侧的金属微动按钮，任何下游机械臂点按动作都可能酿成严重物理事故。

因此，工业级场景文字感知并非单一分类器，而是由几何与序列模块紧密咬合的三阶流水线：

```text
原始场景图像 (H, W, 3)
  │
  ├─► [第一阶 · 任意四边形文本检测] (如 DBNet 可微二值化分割轮廓)
  │      └── 输出四个有序顶点坐标: quad_xy 形状 (N_boxes, 4, 2)
  │
  ├─► [第二阶 · 平面单应性透视矫正 (Homography Rectification)]
  │      └── 求解 3×3 射影矩阵 H，经逆向映射 H^{-1} 双线性重采样 -> 水平条带 (1, C, H_norm, W_i)
  │
  └─► [第三阶 · 序列视觉编码 + 对齐解码] (CRNN-CTC / SVTR / ViT-Decoder)
         └── 沿高度池化展平为宽度时间步 (1, T_i, D) -> 输出文本、字符置信分布与原图几何出处
```

### 1.2 平面单应性透视矫正（DLT）与有效序列长度契约

假设文本检测器框出了斜拍铭牌的四个有序顶点 $\{(x_k, y_k)\}_{k=1}^4$（按左上、右上、右下、左下顺时针排列），若只用水平外接矩形硬裁，截出的图像里会混入大片斜向背景且字符严重倾斜。在射影几何中，同一平面在任意两个针孔视角下的像素坐标满足 $3 \times 3$ **单应性变换（Homography）**（自由度为 $8$，通常固定 $h_{33} = 1$）：

$$\lambda \begin{bmatrix} u \\ v \\ 1 \end{bmatrix} = \mathbf{H} \begin{bmatrix} x \\ y \\ 1 \end{bmatrix} = \begin{bmatrix} h_{11} & h_{12} & h_{13} \\ h_{21} & h_{22} & h_{23} \\ h_{31} & h_{32} & h_{33} \end{bmatrix} \begin{bmatrix} x \\ y \\ 1 \end{bmatrix}$$

消去尺度因子 $\lambda$ 后，每对匹配角点 $(x, y) \leftrightarrow (u, v)$ 贡献两行齐次线性约束：$-h_{11}x - h_{12}y - h_{13} + u(h_{31}x + h_{32}y + h_{33}) = 0$ 与 $-h_{21}x - h_{22}y - h_{23} + v(h_{31}x + h_{32}y + h_{33}) = 0$。四对角点恰好拼成 $8 \times 9$ 矩阵 $\mathbf{A}$，对 $\mathbf{A}$ 做奇异值分解取最小奇异值对应的右奇异向量（**直接线性变换 DLT**），即可精确解出 $\mathbf{H}$！

请牢记重采样铁律：生成标准水平矩形条带 `(H_norm, W_norm)` 时，**绝不能遍历原图整数像素乘以 $\mathbf{H}$ 往前撒点**（那会在矫正图上留下大量未命中的黑色网格空洞），而必须遍历目标条带的每个规则网格 $(u, v)$，乘以逆矩阵 $\mathbf{H}^{-1}$ 回溯原图浮点坐标 $(x, y)$ 执行二维双线性插值！同时，不同文本行的宽高比悬殊（如 `"1F"` 极短而 `"额定工作压力 2.50 MPa"` 极长），统一固定高度 $H_{\text{norm}} = 32$ 等比缩放拼成批张量 `(B, C, 32, W_max)` 时，**必须同步记录每条样本不含右侧填充区的真实特征步长 `valid_T`**，防止双向序列层或解码器把尾部空白填充误读成多出来的幽灵字符。

我们用纯 NumPy 手写四点 DLT 单应性求解与逆向双线性透视矫正并验证精度：

```python
import numpy as np


def compute_homography_dlt(src_pts: np.ndarray, dst_pts: np.ndarray) -> np.ndarray:
    """用直接线性变换 (DLT + SVD) 求解从倾斜四边形到水平标准条带的 3x3 单应矩阵 H。"""
    A = []
    for (x, y), (u, v) in zip(src_pts, dst_pts):
        A.append([-x, -y, -1.0, 0.0, 0.0, 0.0, u * x, u * y, u])
        A.append([0.0, 0.0, 0.0, -x, -y, -1.0, v * x, v * y, v])
    _, _, Vt = np.linalg.svd(np.asarray(A, dtype=np.float64))
    H = Vt[-1].reshape(3, 3)
    return H / H[2, 2]


def rectify_quad_patch(img: np.ndarray, quad_xy: np.ndarray, out_hw: tuple[int, int]) -> tuple[np.ndarray, np.ndarray]:
    h_out, w_out = out_hw
    dst_corners = np.array([[0.0, 0.0], [w_out - 1.0, 0.0], [w_out - 1.0, h_out - 1.0], [0.0, h_out - 1.0]])
    H_src_to_dst = compute_homography_dlt(quad_xy, dst_corners)
    H_inv = np.linalg.inv(H_src_to_dst)

    vv, uu = np.meshgrid(np.arange(h_out, dtype=np.float64), np.arange(w_out, dtype=np.float64), indexing="ij")
    homog_dst = np.stack([uu, vv, np.ones_like(uu)], axis=-1) @ H_inv.T
    src_x = homog_dst[..., 0] / homog_dst[..., 2]
    src_y = homog_dst[..., 1] / homog_dst[..., 2]

    h_in, w_in = img.shape
    x0 = np.clip(np.floor(src_x).astype(int), 0, w_in - 2)
    y0 = np.clip(np.floor(src_y).astype(int), 0, h_in - 2)
    dx, dy = np.clip(src_x - x0, 0.0, 1.0), np.clip(src_y - y0, 0.0, 1.0)
    warped = (
        (1.0 - dx) * (1.0 - dy) * img[y0, x0]
        + dx * (1.0 - dy) * img[y0, x0 + 1]
        + (1.0 - dx) * dy * img[y0 + 1, x0]
        + dx * dy * img[y0 + 1, x0 + 1]
    )
    return warped, H_src_to_dst


canvas = np.zeros((24, 40), dtype=np.float64)
tilted_quad = np.array([[6.0, 5.0], [34.0, 9.0], [32.0, 19.0], [4.0, 15.0]])
_, H_mat = rectify_quad_patch(canvas, tilted_quad, out_hw=(8, 24))
homog_quad = np.c_[tilted_quad, np.ones(4)] @ H_mat.T
mapped_corners = homog_quad[:, :2] / homog_quad[:, 2:3]
corner_err = float(np.max(np.abs(mapped_corners - np.array([[0.0, 0.0], [23.0, 0.0], [23.0, 7.0], [0.0, 7.0]]))))

center_homog = np.linalg.inv(H_mat) @ np.array([11.5, 3.5, 1.0])
cx_src, cy_src = center_homog[:2] / center_homog[2]
canvas[int(round(cy_src)) - 1:int(round(cy_src)) + 2, int(round(cx_src)) - 1:int(round(cx_src)) + 2] = 1.0
rect_signal, _ = rectify_quad_patch(canvas, tilted_quad, out_hw=(8, 24))

print(f"单应矩阵角点对齐最大误差: {corner_err:.2e} px | 矫正后张量形状: {rect_signal.shape}")
print(f"倾斜中心点源坐标: ({cx_src:.2f}, {cy_src:.2f}) -> 矫正条带中心响应: {rect_signal[3:5, 11:13].mean():.4f}")
```

```text
单应矩阵角点对齐最大误差: 8.08e-14 px | 矫正后张量形状: (8, 24)
倾斜中心点源坐标: (19.00, 12.00) -> 矫正条带中心响应: 1.0000
```

---

## 2. CTC 序列对齐与前缀束搜索：无需逐字切框的动态规划艺术

### 2.1 解决什么问题：不等长序列的无框软对齐

矫正后的文本行图像 `(B, 1, 32, W)` 经卷积主干沿高度压缩后，得到横向宽度为 $T$ 的特征序列 `(B, T, D)`（例如 $W=96$ 经两次横向步幅 `2` 池化得到 $T=24$ 个时间步），再映射为形状 `(B, T, V + 1)` 的逐帧字符对数概率分布（$V$ 为字符表大小，额外 $+1$ 为特殊占位符 `<blank>`，记为 $\epsilon$）。

问题来了：真实标注只给了一整行字符串 $y = \text{"11F"}$（长度 $L=3$），根本没有标注第几个特征步对应 `'1'`、第几个步对应 `'F'`！如果强行按等宽切分，手写体或宽窄不一的字符（如极窄的 `'1'` 与极宽的 `'M'`）立刻全部错位。

**连接主义时序分类（Connectionist Temporal Classification, CTC）**通过定义一个多对一路径折叠算子 $\mathcal{B}: (V \cup \{\epsilon\})^{T} \to V^{\le T}$，对**所有能够折叠出目标字符串 $y$ 的合法帧级路径 $\pi = (\pi_1, \dots, \pi_T)$** 的条件概率求和：

$$P(y \mid X) = \sum_{\pi \in \mathcal{B}^{-1}(y)} \prod_{t=1}^T P(\pi_t \mid X), \qquad \mathcal{L}_{\text{CTC}} = -\ln P(y \mid X)$$

### 2.2 折叠顺序铁律与最短步数硬约束

理解 CTC 必须死死守住一条折叠顺序铁律——**$\mathcal{B}(\pi)$ 永远先合并连续相邻的相同符号，然后再删去所有的 `<blank>`（$\epsilon$）！**

为什么顺序绝对不能颠倒？请看一个机器人乘梯的生死反例：假设目标楼层是 `"11"` 楼，由于单个宽字符 `'1'` 横跨两个视觉感受野时网络会连续两步输出 `1, 1`（折叠成一个 `'1'`），为了表达**两个独立的相邻 `'1'`**，网络必须在中间吐出一个 `<blank>` 将它们隔开，形成三步路径 `[1, blank, 1]` 或四步路径 `[1, 1, blank, 1]`：

- **正确顺序（先合并连续同符号，后删 `blank`）**：`[1, 1, blank, 1]` $\xrightarrow{\text{合并连续重复}}$ `[1, blank, 1]` $\xrightarrow{\text{删除 blank}}$ `"11"`（准确抵达 11 楼！）。
- **错误顺序（若先删 `blank`，后合并重复）**：`[1, 1, blank, 1]` $\xrightarrow{\text{先删 blank}}$ `[1, 1, 1]` $\xrightarrow{\text{再合并}}$ `"1"`（把机器人错送到 1 楼！）。

由此直接导出一个关键几何硬约束：若目标字符串长度为 $L$，且其中包含 $r$ 处相邻相同字符重复（如 `"11"` 中 $L=2, r=1$；`"1000"` 中 $L=4, r=2$），则特征时间步数必须满足 **$T \ge L + r$**！一旦卷积横向池化过多导致 $T < L + r$，合法路径集合 $\mathcal{B}^{-1}(y)$ 为空集，精确对数似然损失将变为 $+\infty$。

### 2.3 对数空间前向动态规划与前缀束搜索（Prefix Beam Search）

枚举 $(V+1)^{T}$ 条路径是指数级灾难。CTC 构造在首尾与每字之间插入 $\epsilon$ 的扩展目标序列 $y' = [\epsilon, y_1, \epsilon, y_2, \dots, y_L, \epsilon]$（长度 $S = 2L + 1$），定义前向变量 $\alpha_t(s)$ 为前 $t$ 步折叠匹配 $y'_{1:s}$ 的所有路径概率对数和。在每一步，状态 $s$ 只能由前一时刻停留在自身 $s$、前移一步 $s-1$，或当 $y'_s \neq \epsilon$ 且 $y'_s \neq y'_{s-2}$ 时跳过中间空白从 $s-2$ 转移而来（用 `np.logaddexp` 在对数域安全相加防下溢），时间复杂度瞬间降至线性的 `O(T * L)`！

在推理阶段，初学者常以为每步取最大概率符号（**Greedy Decoding**）就能拿到最优字符串。这是一个经典概率误区：**单条最高概率路径不等于折叠归并后的最高概率字符串！** 例如在两步输出中，每步 `<blank>=0.40, '1'=0.35, '2'=0.25`，单条最大路径是 `[blank, blank]`（概率 $0.16$，折叠为空串 `""`）；但折叠为字符串 `"1"` 的合法路径有 `[1, blank]`、`[blank, 1]`、`[1, 1]` 三条，概率总和高达 $0.14 + 0.14 + 0.1225 = 0.4025$！**前缀束搜索（Prefix Beam Search）**为每个候选字符串前缀分别维护“以 `<blank>` 结尾”与“以非 `<blank>` 结尾”两项对数累计概率，从而准确合并同源路径：

```python
import itertools
import numpy as np


def ctc_collapse(path: list[int] | tuple[int, ...], blank: int = 0) -> tuple[int, ...]:
    out: list[int] = []
    prev = None
    for tok in path:
        if tok != prev and tok != blank:
            out.append(int(tok))
        prev = tok
    return tuple(out)


def ctc_forward_loss_np(log_probs: np.ndarray, target: list[int], blank: int = 0) -> float:
    """纯 NumPy 对数域前向动态规划计算精确 CTC 损失 -ln P(y | X)。"""
    T, _ = log_probs.shape
    ext = [blank]
    for ch in target:
        ext.extend([ch, blank])
    S = len(ext)
    alpha = np.full((T, S), -np.inf, dtype=np.float64)
    alpha[0, 0] = log_probs[0, ext[0]]
    if S > 1:
        alpha[0, 1] = log_probs[0, ext[1]]
    for t in range(1, T):
        for s in range(S):
            acc = alpha[t - 1, s]
            if s - 1 >= 0:
                acc = np.logaddexp(acc, alpha[t - 1, s - 1])
            if s - 2 >= 0 and ext[s] != blank and ext[s] != ext[s - 2]:
                acc = np.logaddexp(acc, alpha[t - 1, s - 2])
            alpha[t, s] = acc + log_probs[t, ext[s]]
    final_ll = np.logaddexp(alpha[T - 1, S - 1], alpha[T - 1, S - 2]) if S > 1 else alpha[T - 1, S - 1]
    return float(-final_ll)


def ctc_prefix_beam_search(log_probs: np.ndarray, beam_width: int = 8, blank: int = 0) -> tuple[tuple[int, ...], float]:
    beams: dict[tuple[int, ...], tuple[float, float]] = {(): (0.0, -np.inf)}
    for row in log_probs:
        nxt: dict[tuple[int, ...], list[float]] = {}

        def accumulate(pref: tuple[int, ...], b_val: float | None = None, nb_val: float | None = None) -> None:
            slot = nxt.setdefault(pref, [-np.inf, -np.inf])
            if b_val is not None:
                slot[0] = float(np.logaddexp(slot[0], b_val))
            if nb_val is not None:
                slot[1] = float(np.logaddexp(slot[1], nb_val))

        for pref, (lp_b, lp_nb) in beams.items():
            lp_tot = float(np.logaddexp(lp_b, lp_nb))
            accumulate(pref, b_val=lp_tot + row[blank])
            for c in range(len(row)):
                if c == blank:
                    continue
                if pref and c == pref[-1]:
                    accumulate(pref, nb_val=lp_nb + row[c])
                    accumulate(pref + (c,), nb_val=lp_b + row[c])
                else:
                    accumulate(pref + (c,), nb_val=lp_tot + row[c])
        ranked = sorted(nxt.items(), key=lambda kv: -np.logaddexp(kv[1][0], kv[1][1]))[:beam_width]
        beams = {k: (v[0], v[1]) for k, v in ranked}
    best_pref = max(beams, key=lambda p: np.logaddexp(*beams[p]))
    return best_pref, float(np.exp(np.logaddexp(*beams[best_pref])))


probs_2step = np.array([[0.40, 0.35, 0.25], [0.40, 0.35, 0.25]])
lp_2step = np.log(probs_2step)
greedy_str = ctc_collapse(probs_2step.argmax(axis=1).tolist())
beam_str, beam_prob = ctc_prefix_beam_search(lp_2step, beam_width=6)

exact_probs: dict[tuple[int, ...], float] = {}
for path in itertools.product(range(3), repeat=2):
    seq = ctc_collapse(path)
    exact_probs[seq] = exact_probs.get(seq, 0.0) + float(np.prod([probs_2step[t, c] for t, c in enumerate(path)]))

lp_3step = np.log(np.tile([0.40, 0.35, 0.25], (3, 1)))
loss_t3 = ctc_forward_loss_np(lp_3step, target=[1, 1], blank=0)
loss_t2 = ctc_forward_loss_np(lp_2step, target=[1, 1], blank=0)

print(f"折叠规则核验 [1, 1, 0, 1] -> {ctc_collapse([1, 1, 0, 1])} (代表楼层 '11')")
print(f"Greedy 解码: {greedy_str} | Prefix Beam 最优序列: {beam_str} (概率={beam_prob:.4f}, 穷举真值={exact_probs[beam_str]:.4f})")
print(f"目标 '11' 在 T=3 时 CTC Loss: {loss_t3:.6f} (-ln(0.35*0.4*0.35)) | T=2 时 Loss: {loss_t2}")
```

```text
折叠规则核验 [1, 1, 0, 1] -> (1, 1) (代表楼层 '11')
Greedy 解码: () | Prefix Beam 最优序列: (1,) (概率=0.4025, 穷举真值=0.4025)
目标 '11' 在 T=3 时 CTC Loss: 3.015935 (-ln(0.35*0.4*0.35)) | T=2 时 Loss: inf
```

---

## 3. 原生高分辨率视觉语言模型（VLM）：动态切块、跨模态桥接与幻觉机制

### 3.1 视觉-语言连接器与视觉槽位 `-100` 掩码契约

面对结构多变的电梯控制面板、带指针刻度的复合仪表或印满注意事项的药盒，现代**视觉语言模型（Vision-Language Models, 如 Qwen-VL、InternVL、PaliGemma）**能够端到端联合理解文字、图标与空间语义。其核心骨架由三部分串联：视觉编码器将图像转化为视觉块特征 $\mathbf{Z}_v \in \mathbb{R}^{B \times N_v \times D_v}$；**跨模态连接器（MLP Projector 或 Perceiver Resampler）**将其线性/非线性映射为与大语言模型隐层同维度的视觉词元 $\mathbf{E}_v \in \mathbb{R}^{B \times N_v \times D_{\text{llm}}}$；随后将文本序列中的特殊 `<image>` 占位符槽位替换为 $\mathbf{E}_v$，共同送入因果自回归 Transformer。

这里有两条至关重要的训练契约：**第一**，维度相等只代表张量接口拼得上，若未经历图文对齐与指令微调，视觉特征与词嵌入仍处于鸡同鸭讲的异构流形；**第二**，在构造自回归交叉熵损失目标 `labels` 时，**所有视觉词元槽位与用户提示槽位必须统一赋值为忽略标记 `-100`**，只对回答文本词元计算下一个词预测损失。

### 3.2 复眼特写与广角总览：原生高分辨率动态切块（AnyRes）

为什么早期将整张图硬缩放到 `224×224` 或 `336×336` 的多模态模型，一读工业仪表盘就频频胡编乱造？我们来算一笔朴素的光学像素账：

假设机器人头部高清相机拍下一张 `1080×1920` 的配电柜全景图，画面中压力表下方有一行高 `14 px` 的警示小字 `"上限 2.50 MPa"`。若直接等比塞进 `336×336` 编码器（缩放率 $s = 336 / 1920 = 0.175$），这行关键数字在输入张量里只剩下 **`2.45 px` 高**！连数字 `'2'` 的上弧线、中斜线和底横线这三道基本笔画都已经糊成一团灰块，任何强大的语言模型在此之上都只能靠猜。

现代高分辨率 VLM 借鉴昆虫复眼与人类中央凹扫视的认知分工，采用**原生动态分辨率或自适应网格切块（AnyRes / Dynamic Tiling）**：根据原图分辨率与长宽比，自动匹配最佳高宽网格 $(G_h, G_w)$（如 `2×3` 共 `6` 块高清局部子图，将有效字高保留在 `7.35 px` 以上清晰可读），同时**额外附带 `1` 张缩放至 `336×336` 的全局缩略图（Global Thumbnail）**！局部子图负责看清微米级刻度与小数点，全局缩略图搭配二维/三维旋转位置编码（2D/3D RoPE）负责看清“这个数字究竟属于左边的一号泵还是右边的二号泵”。

### 3.3 警惕“高语言概率 = 事实看清”的先验幻觉陷阱

工程部署 VLM 读数时最危险的误区，是直接拿生成文本的对数概率几何平均 $\exp\bigl(\frac{1}{M}\sum_{m=1}^M \ln p(y_m \mid y_{<m}, I)\bigr) > 0.9$ 当作“识别结果可信”的放行凭证！

自回归条件概率混合了**视觉证据支撑度**与**大语言模型内在文本先验**。当药瓶表面因水渍模糊导致微克单位 `"mcg"` 看不真切时，一旦前文识别出了常见药品名与数字 `"50"`，语言模型极其强大的高频搭配先验会以高达 `0.95` 的词元概率顺滑补出更常见的毫克单位 `"mg"`——表面信心爆棚，实则剂量差出整整一千倍！因此，可靠系统绝不迷信单一语言生成概率，而必须核查区域裁剪证据一致性与物理领域约束。

我们用纯 NumPy 量化验证动态高分辨率切块对铭牌字高的保留增益，以及 VLM 视觉槽位桥接与 `-100` 监督掩码契约：

```python
import numpy as np


def plan_anyres_tiles(img_hw: tuple[int, int], tile_size: int = 336, patch_size: int = 14, max_tiles: int = 6):
    h, w = img_hw
    best_grid, best_score = (1, 1), -1.0
    for gh in range(1, max_tiles + 1):
        for gw in range(1, max_tiles + 1):
            if gh * gw > max_tiles:
                continue
            scale = min((gh * tile_size) / h, (gw * tile_size) / w)
            eff_area = min(scale, 1.0) ** 2
            aspect_match = min((gh / gw) / (h / w), (h / w) / (gh / gw))
            score = eff_area * 0.7 + aspect_match * 0.3
            if score > best_score:
                best_score, best_grid = score, (gh, gw)
    gh, gw = best_grid
    total_visual_tokens = (gh * gw + 1) * ((tile_size // patch_size) ** 2)
    return best_grid, total_visual_tokens, tile_size / max(h, w), min((gh * tile_size) / h, (gw * tile_size) / w)


def merge_vlm_tokens(text_ids: np.ndarray, text_emb_table: np.ndarray, vis_feats: np.ndarray, W_proj: np.ndarray, img_token_id: int = 99):
    vis_tokens = vis_feats @ W_proj
    merged = text_emb_table[text_ids].copy()
    labels = text_ids.copy()
    for b in range(len(text_ids)):
        slots = np.nonzero(text_ids[b] == img_token_id)[0]
        if len(slots) != vis_tokens.shape[1]:
            raise ValueError("视觉占位槽位数与图像特征块数失配！")
        merged[b, slots] = vis_tokens[b]
        labels[b, slots] = -100  # 视觉槽位严禁计入自回归文本交叉熵损失
    return merged, labels


grid_hw, n_vtokens, s_naive, s_anyres = plan_anyres_tiles((1080, 1920), tile_size=336, patch_size=14, max_tiles=6)
rng_vlm = np.random.default_rng(7)
merged_seq, masked_labels = merge_vlm_tokens(
    text_ids=np.array([[1, 99, 99, 99, 12, 18], [1, 99, 99, 99, 25, 30]]),
    text_emb_table=rng_vlm.normal(0.0, 0.1, size=(120, 8)),
    vis_feats=rng_vlm.normal(0.0, 1.0, size=(2, 3, 6)),
    W_proj=rng_vlm.normal(0.0, 0.2, size=(6, 8)),
)

print(f"1080x1920 面板动态切块网格: {grid_hw} (+1缩略图) | 视觉词元总数: {n_vtokens}")
print(f"14px 铭牌数字缩放后有效高度 -> 强行单图缩放: {14.0 * s_naive:.2f} px (模糊不可读) | 动态切块: {14.0 * s_anyres:.2f} px (清晰可读)")
print(f"VLM 融合序列形状: {merged_seq.shape} | 第一条样本监督标签: {masked_labels[0].tolist()}")
```

```text
1080x1920 面板动态切块网格: (2, 3) (+1缩略图) | 视觉词元总数: 4032
14px 铭牌数字缩放后有效高度 -> 强行单图缩放: 2.45 px (模糊不可读) | 动态切块: 7.35 px (清晰可读)
VLM 融合序列形状: (2, 6, 8) | 第一条样本监督标签: [1, -100, -100, -100, 12, 18]
```

---

## 4. 超越字符错误率（CER）：关键数值、物理量纲与面板拓扑绑定

通用 OCR 学术榜单习惯汇报基于莱文斯坦编辑距离（Levenshtein Edit Distance：最少替换 $S$、删除 $D$、插入 $I$ 次数）的**字符错误率 $\operatorname{CER} = \frac{S + D + I}{N_{\text{ref}}}$**。但在具身物理交互中，**极低的全局 CER 可能掩盖 100% 致命的控制灾难**，必须升级为结构化物理验证指标：

1. **关键数值与十进制量纲精确匹配**：把药瓶标签 `"阿托品注射液 规格: 0.5 mg/mL 用量: 1 mL"` 误读为 `"5.0 mg/mL"`，全文 29 个字符仅交换了两个字符（`CER = 6.9%`），而且输出的 JSON 格式 100% 合法，但实际给药浓度暴涨 `10` 倍！解析精确物理量或金额时应使用十进制 `Decimal` 并强制绑定单位词表（`mg` vs `mcg`、`MPa` vs `kPa`）。
2. **有向空间关系图（拒绝全图 `(y, x)` 机械排序）**：双列排布的电梯楼层面板由于相机轻微倾斜，`4F` 标签的纵坐标 $y=48$ 往往比左列 `3F` 标签的 $y=50$ 略高 `2` 像素。若简单按 `(y, x)` 给全图文本框排序并与按键配对，左右两列就会发生串行错位！正确做法是将标签与物理触点建模为空间有向图：显式约束“目标物理按键中心必须落在文字标签框右侧 $\Delta x \in (d_{\min}, d_{\max})$ 且垂直中心偏差 $|\Delta y| \le \tau_y$ 的几何扇区内”。

我们用纯 Python + NumPy 直观对比全局 CER 假象与双列电梯按键有向几何绑定契约：

```python
from decimal import Decimal
import numpy as np


def levenshtein_cer(ref: str, hyp: str) -> float:
    dp = list(range(len(hyp) + 1))
    for i, rc in enumerate(ref, 1):
        nxt = [i]
        for j, hc in enumerate(hyp, 1):
            nxt.append(min(nxt[-1] + 1, dp[j] + 1, dp[j - 1] + (rc != hc)))
        dp = nxt
    return dp[-1] / max(len(ref), 1)


ref_label = "阿托品注射液 规格: 0.5 mg/mL 用量: 1 mL"
bad_label = "阿托品注射液 规格: 5.0 mg/mL 用量: 1 mL"
cer_val = levenshtein_cer(ref_label, bad_label)
dose_ratio = float(Decimal("5.0") / Decimal("0.5"))

# 双列电梯面板受轻微滚转角影响: 右列纵坐标整体偏高 2px，单纯按 (y, x) 排序会跨列错乱
labels = [("3F", np.array([20.0, 50.0])), ("4F", np.array([120.0, 48.0])), ("1F", np.array([20.0, 90.0])), ("2F", np.array([120.0, 88.0]))]
buttons = {"btn_L_top": np.array([48.0, 50.0]), "btn_R_top": np.array([148.0, 48.0]), "btn_L_bot": np.array([48.0, 90.0]), "btn_R_bot": np.array([148.0, 88.0])}
naive_y_order = [name for name, _ in sorted(labels, key=lambda item: (item[1][1], item[1][0]))]

bound_map = {}
for txt, l_xy in labels:
    candidates = [
        (b_id, np.linalg.norm(b_xy - l_xy))
        for b_id, b_xy in buttons.items()
        if 10.0 < (b_xy[0] - l_xy[0]) < 45.0 and abs(b_xy[1] - l_xy[1]) <= 8.0
    ]
    bound_map[txt] = min(candidates, key=lambda item: item[1])[0]

print(f"药瓶标签全局 CER: {cer_val:.4f} (仅 {cer_val*100:.2f}% 字符误差，但实际给药剂量放大 {dose_ratio:.1f} 倍!)")
print(f"全图单纯按 (y, x) 排序结果: {naive_y_order} (跨列错乱!)")
print(f"有向几何契约绑定的楼层->物理按键映射: {bound_map}")
```

```text
药瓶标签全局 CER: 0.0690 (仅 6.90% 字符误差，但实际给药剂量放大 10.0 倍!)
全图单纯按 (y, x) 排序结果: ['4F', '3F', '2F', '1F'] (跨列错乱!)
有向几何契约绑定的楼层->物理按键映射: {'3F': 'btn_L_top', '4F': 'btn_R_top', '1F': 'btn_L_bot', '2F': 'btn_R_bot'}
```

---

## 5. 具身可靠校验管道：防反光多帧投票、熵门限拒识与动作前二次确认

### 5.1 攻克镜面高光与读数误判的四道工程安全闸门

当巡检机器人在强光走廊按电梯或化工厂读取玻璃压力表时，不锈钢面板或弧面表蒙上的**菲涅耳镜面反射高光（Specular Glare）**经常会把数字 `'3'` 的左侧缺口照亮连成 `'8'`，或把小数点淹没使 `'2.5'` 变成 `'25'`。单帧静态识别再强大也无法凭空透视饱和白斑，但具身机器人拥有被动网页爬虫没有的终极武器——**主动手眼视差（Active Visuomotor Parallax）**！

只要控制机械臂腕部相机横向微移 `2~3 cm` 连续采集 $K$ 帧图像，根据反射定律，镜面虚像高光斑会在表盘表面快速滑移，而真实印刷或蚀刻的字符则牢牢钉在刚体表面。围绕这一物理不变量，我们在感知与执行器之间筑起**四道防御性工程契约闸门**：

```text
多视角主动采样序列 {Frame_1, ..., Frame_K} (腕部相机微移 2cm 改变入射反射角)
  │
  ├─► [闸门 1 · 几何与量纲 Schema 校验] 显式核对 xyxy/cxcywh、非退化尺寸与合法物理单位词表
  │
  ├─► [闸门 2 · 置信度与归一化熵拒识门限] 剔除 p_max < τ_conf 或 H_norm > τ_ent 的反光/运动模糊帧
  │      └── 若有效帧不足 -> 返回 ABSTAIN_NEED_REPOSITION (触发机械臂调整视角重拍，绝不盲猜!)
  │
  ├─► [闸门 3 · 多帧置信度加权共识投票] 跨视角聚合有效帧权重，要求最优读数支持率 >= 75%
  │
  └─► [闸门 4 · 跨模态互验 + 动作前抵近二次确认] (如: 数字读数 vs 表针转角几何换算值互验;
         机械臂手指抵近按键/药瓶前在特写距离二次独立重读一致 -> 方可解锁物理接触动作!)
```

设某帧关键字符预测分布为 $\mathbf{p} = (p_1, \dots, p_M)$，其归一化香农熵定义为 $\tilde{H}(\mathbf{p}) = -\frac{1}{\ln M} \sum_{m=1}^M p_m \ln p_m \in [0, 1]$。当镜面眩光遮挡关键笔画时，模型在 `'3'` 与 `'8'` 之间摇摆不定，$\tilde{H}(\mathbf{p})$ 显著升高，闸门 2 据此精准剥离眩光帧；同时需要注意，在统计整个在线视觉管线的实时性预算时，各子阶段（图像解码、检测、透视矫正、识别、校验）的 `P95` 分位数延迟**绝不能直接算术相加**充当总端到端 `P95` 延迟，必须在同一次闭环控制周期内实测全链路耗时。

下面我们用纯 Python + NumPy 完整实现这套**具身防反光多帧投票 + 跨模态指针互验 + 抵近特写二次确认安全控制器**，检验它如何滤除瞬态镜面高光并拦截致命读数幻觉：

```python
import numpy as np


def normalized_entropy(probs: np.ndarray) -> float:
    p = np.clip(probs, 1e-12, 1.0)
    p = p / np.sum(p)
    return float(-np.sum(p * np.log(p)) / np.log(len(p)))


def multi_frame_consensus_read(frame_candidates: list[tuple[str, np.ndarray]], conf_min: float = 0.70, max_ent: float = 0.55) -> dict:
    """闸门 2 & 3: 依据最大置信度与归一化熵剔除镜面反光帧，对清洁帧执行加权多数共识投票。"""
    votes: dict[str, float] = {}
    valid_cnt, rejected_cnt = 0, 0
    for text, dist in frame_candidates:
        conf = float(np.max(dist))
        if conf < conf_min or normalized_entropy(dist) > max_ent:
            rejected_cnt += 1
            continue
        valid_cnt += 1
        votes[text] = votes.get(text, 0.0) + conf

    if valid_cnt < 2 or not votes:
        return {"status": "ABSTAIN_NEED_REPOSITION", "text": None, "rejected": rejected_cnt}
    winner = max(votes, key=votes.get)
    support_ratio = votes[winner] / sum(votes.values())
    if support_ratio < 0.75:
        return {"status": "CONFLICT_UNRESOLVED", "text": None, "rejected": rejected_cnt}
    return {"status": "CONSENSUS_OK", "text": winner, "support_ratio": round(support_ratio, 4), "rejected": rejected_cnt}


def verify_industrial_gauge_and_act(
    wide_frames: list[tuple[str, np.ndarray]],
    closeup_frames: list[tuple[str, np.ndarray]],
    pointer_angle_deg: float,
    scale_range_mpa: tuple[float, float] = (0.0, 4.0),
    sweep_deg: tuple[float, float] = (0.0, 270.0),
    cross_tol_mpa: float = 0.12,
) -> dict:
    """闸门 1 & 4: 串联远景多帧共识、抵近特写二次确认、量纲量程校验与指针几何转角互验。"""
    wide_res = multi_frame_consensus_read(wide_frames)
    if wide_res["status"] != "CONSENSUS_OK":
        return {"allow_actuation": False, "stage": "wide_view", "reason": wide_res["status"]}

    close_res = multi_frame_consensus_read(closeup_frames)
    if close_res["status"] != "CONSENSUS_OK" or close_res["text"] != wide_res["text"]:
        return {"allow_actuation": False, "stage": "closeup_confirm", "reason": "SECONDARY_MISMATCH"}

    parts = close_res["text"].split()
    if len(parts) != 2 or parts[1] != "MPa":
        return {"allow_actuation": False, "stage": "unit_contract", "reason": "INVALID_UNIT_SCHEMA"}

    val_ocr = float(parts[0])
    ang_min, ang_max = sweep_deg
    val_min, val_max = scale_range_mpa
    val_geom = val_min + (pointer_angle_deg - ang_min) / (ang_max - ang_min) * (val_max - val_min)

    if not (val_min <= val_ocr <= val_max):
        return {"allow_actuation": False, "stage": "range_gate", "reason": "OUT_OF_SCALE_BOUNDS"}
    if abs(val_ocr - val_geom) > cross_tol_mpa:
        return {"allow_actuation": False, "stage": "cross_modal_check", "reason": f"OCR({val_ocr:.2f}) != PointerGeom({val_geom:.2f})"}
    return {
        "allow_actuation": True,
        "confirmed_value_mpa": val_ocr,
        "geom_value_mpa": round(val_geom, 3),
        "glare_frames_filtered": wide_res["rejected"] + close_res["rejected"],
    }


# 远景微移采集 5 帧读取数显指针复合表 ("2.50 MPa"): 第 2、4 帧受玻璃镜面高光干扰误判为 "8.50 MPa" 且呈高熵平坦分布
wide_obs = [
    ("2.50 MPa", np.array([0.88, 0.06, 0.04, 0.02])),
    ("8.50 MPa", np.array([0.46, 0.34, 0.12, 0.08])),
    ("2.50 MPa", np.array([0.91, 0.05, 0.02, 0.02])),
    ("8.50 MPa", np.array([0.42, 0.36, 0.14, 0.08])),
    ("2.50 MPa", np.array([0.89, 0.05, 0.04, 0.02])),
]
closeup_obs = [("2.50 MPa", np.array([0.95, 0.03, 0.01, 0.01])), ("2.50 MPa", np.array([0.94, 0.03, 0.02, 0.01]))]

safe_decision = verify_industrial_gauge_and_act(wide_obs, closeup_obs, pointer_angle_deg=168.75)
blocked_decision = verify_industrial_gauge_and_act(wide_obs, closeup_obs, pointer_angle_deg=33.75)

print("情形 A (滤除反光帧并通过特写+几何互验):", safe_decision)
print("情形 B (文字幻觉与物理指针冲突被拦截):", blocked_decision)
```

```text
情形 A (滤除反光帧并通过特写+几何互验): {'allow_actuation': True, 'confirmed_value_mpa': 2.5, 'geom_value_mpa': 2.5, 'glare_frames_filtered': 2}
情形 B (文字幻觉与物理指针冲突被拦截): {'allow_actuation': False, 'stage': 'cross_modal_check', 'reason': 'OCR(2.50) != PointerGeom(0.50)'}
```

---

## 6. 具身连接点：从本章通往机器人技术栈

- **原生高分辨率视觉编码与词元桥接 → 视觉-语言-动作基座模型（VLA）**：本章剖析的视觉 Projector、`<image>` 槽位 `-100` 掩码以及高分辨率切块机制，正是 [16 · 视觉编码与语言接入实践](./16-视觉编码与语言接入实践.md) 与 [10 · VLA 基座模型：$\pi_0$ 与 OpenVLA](../../embodied-core/15-VLA-Foundation-Models-OpenVLA-Pi0-RTC.md) 感知细小操作目标（如插入 USB 接口、对齐针孔、读取微波炉倒计时）的核心前端。
- **单应性矩阵 $\mathbf{H}$ 与二维面板点按 → 三维法向对齐力位混合控制**：当机器人在电梯面板上识别并锁定 `"3F"` 物理按钮框后，结合 [10 · 几何、深度与三维表示](./10-几何深度与三维表示.md) 拟合面板局部平面法向量，再交由 [03 · ROS 2、DDS 通信与实时控制架构](../../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 执行垂直面板方向的柔顺接触按压。
- **结构化状态校验与异常拒识 → 智能体安全守护工程**：将识别不确定性显式编码为 `ABSTAIN_NEED_REPOSITION` 并触发主动重观测动作，直接呼应 [13 · 结构化输出与对话状态](../../llm-engineering/13-结构化输出与对话状态.md) 与机器人真机部署安全状态机设计。

---

## 7. 常见误区

- **颠倒 CTC 折叠算子的两步顺序（误写成“先删 `<blank>` 再合并重复字符”）**：这会把依靠 `<blank>` 隔开的合法重复数字（如电梯 `"11"` 楼或药瓶 `"100"` 毫克中的相邻同数字）错误吞并成单个数字；同时切记横向卷积下采样后必须满足 $T \ge L + r$。
- **把全尺寸场景图直接缩放到 `224×224` 喂给 VLM 读取仪表盘，并迷信高生成概率代表识别无误**：过低分辨率会彻底抹平小数点与单位笔画，而语言模型依然会凭文本常见搭配高置信“脑补”出致命的错误单位。
- **仅凭低字符错误率（CER）或合法 JSON 格式签收具身读数模块**：关键小数点偏移或双列面板按 `(y, x)` 机械排序串行，即便全局 `CER < 5%` 也会导致 `10` 倍剂量事故或按错开关。
- **对倾斜四边形直接做水平外接框裁剪，或用正向映射 `H @ p` 生成矫正图**：轴对齐外接框混入严重背景干扰与扭曲，正向离散撒点则会产生网格像素空洞，必须采用逆向映射 $\mathbf{H}^{-1}$ 加双线性重采样。

---

## 小结

- 物理场景文字识别遵循**任意四边形检测 $\to$ 四点 DLT 单应性逆向双线性透视矫正 $\to$ 等高变长特征编码**流水线，批处理时必须传递真实有效时间步长以隔离尾部填充干扰。
- **CTC** 通过对所有合法帧级路径动态规划求和免除了逐字切框标注：折叠时必须**先合并相邻重复符号、后删除 `<blank>`**，解码时采用对数空间**前缀束搜索**聚合多路径同源字符串概率。
- 原生高分辨率 **VLM** 借助**动态网格切块 + 全局缩略图**兼顾细微刻度字形与全局面板拓扑，并在自回归训练中将视觉槽位标签置为 `-100`。
- 面向电梯按键、工业仪表与药瓶标签等高风险具身交互，必须建立**显式几何量纲契约、置信度与信息熵拒识门限、主动视差多帧防反光投票以及抵近特写二次确认**四重工程防线。

---

## 练习与参考答案

1. **在 CTC 序列识别中，假设词表含 `<blank>`，路径 `[2, 2, blank, 2, blank, 5]` 经标准折叠后输出什么字符串？若要正确识别文本 `"1000"`，卷积输出特征序列的最小时间步长 $T$ 至少是多少？**
   - **参考答案**：先合并连续相同符号得 `[2, blank, 2, blank, 5]`，再删去 `<blank>` 得字符串 `"225"`。目标串 `"1000"` 长度 $L = 4$，包含 `2` 处相邻相同字符 `'0'` 重复（$r = 2$），每个相邻重复之间至少需要插入 `1` 个 `<blank>` 隔开，故最小时间步长至少为 $T = L + r = 4 + 2 = 6$。
2. **为什么在 CTC 推理时，逐时间步取最大概率符号的贪心解码（Greedy Decoding）不一定能找到条件概率最大的目标字符串？**
   - **参考答案**：因为折叠算子 $\mathcal{B}$ 是多对一映射，同一个非空字符串往往对应多条不同的帧级对齐路径（例如 `[a, blank]`、`[blank, a]` 与 `[a, a]` 均折叠为 `"a"`）。单条路径概率最高可能是 `[blank, blank]`，但多条同源路径概率累加之和完全可能反超单条最优路径，必须使用前缀束搜索分别累计空白结尾与非空白结尾前缀概率。
3. **机器人拍摄 `1080×1920` 的药品柜画面，药盒上 `"0.25 mg"` 字样在原图中高 `12 px`。说明为什么不能直接缩放至 `224×224` 输入 VLM，以及原生动态切块为什么要额外保留一张全局缩略图？**
   - **参考答案**：等比缩放至 `224×224` 时缩放因子仅为 $224 / 1920 \approx 0.117$，原 `12 px` 字高萎缩至 `1.4 px`，小数点与数字笔画完全混叠丢失；动态切块通过高清局部子图保住可读字高，而额外拼接一张全局缩略图则用于提供跨子图边界的宏观空间上下文（明确该剂量文字究竟归属哪一只药盒）。
4. **当机械臂准备按压不锈钢电梯面板的楼层按键却遭遇走廊顶灯镜面反光时，工程管道应如何利用机器人的身体运动能力消除误读风险？**
   - **参考答案**：首先利用预测最大概率与归一化信息熵门限识别并拒识受高光污染的低置信帧（严禁强行猜数）；随后控制手眼相机做厘米级横向微移采集多帧图像，利用镜面反射虚像随视角漂移而蚀刻字符相对面板静止的物理特性执行多帧加权共识投票；最后在手指触碰前抵近特写位置完成二次确认并与几何有向按键拓扑核对一致后方可执行按压。

---

## 参考与来源

- Graves, A., Fernández, S., Gomez, F., & Schmidhuber, J. (2006). *Connectionist Temporal Classification: Labelling Unsegmented Sequence Data with Recurrent Neural Networks* (CTC). ICML 2006. https://www.cs.toronto.edu/~graves/icml_2006.pdf
- Shi, B., Bai, X., & Yao, C. (2017). *An End-to-End Trainable Neural Network for Image-Based Sequence Recognition and Its Application to Scene Text Recognition* (CRNN). IEEE TPAMI, 39(11), 2298–2304. https://arxiv.org/abs/1507.05717
- Liao, M., Wan, Z., Yao, C., Chen, K., & Bai, X. (2020). *Real-Time Scene Text Detection with Differentiable Binarization* (DBNet). AAAI 2020. https://arxiv.org/abs/1911.08947
- Liu, H., Li, C., Li, Y., et al. (2024). *LLaVA-NeXT: Improved Reasoning, OCR, and World Knowledge* (AnyRes Dynamic High-Resolution).
- Wang, P., Bai, S., Tan, S., et al. (2024). *Qwen2-VL: Enhancing Vision-Language Model's Perception of the World at Any Resolution* (Naive Dynamic Resolution & M-RoPE). https://arxiv.org/abs/2409.12191
- Hartley, R., & Zisserman, A. (2004). *Multiple View Geometry in Computer Vision* (2nd ed., Chapter 4: Homography & DLT). Cambridge University Press.
