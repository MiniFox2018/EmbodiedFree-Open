# 15 · NumPy 多维张量、pandas 评测分析与统计防泄漏

> **学习目标**：建立以问题定义和数据质量审查为起点的数据科学严谨工作流；从零掌握 NumPy `ndarray` 连续内存模型、创建方法、四大属性、多维索引、布尔掩码、「切片视图 vs 副本」、广播机制、矩阵乘法 `@` 与 `axis` 消维聚合；熟练使用 `pandas` 进行 `loc`/`iloc` 选数、缺失值科学处理、去重、命名分组聚合与受检连接（`validate`）；掌握 Matplotlib/Seaborn 统计绘图、稳健统计量（中位数/IQR）、相关与因果辨析，以及具身模仿学习中的 Episode 级防数据泄漏规范。

> **前置建议**：[01 · Python 基础、环境与具身运行模型](./01-Fundamentals.md) · [04 · 内置数据结构与常用容器](./04-Data-Structures.md) · [08 · 文件、目录、CSV、JSON 与二进制](./08-File-Handling.md)

---

## 1. 科学实验的严谨九步工作流：先审数据，再谈图表与结论

初学数据科学最容易掉进一个诱人的陷阱：拿到一份 CSV 实验记录，第一件事就是敲一行绘图代码画张漂亮的折线图，或者只要 `DataFrame` 算出了平均数没报错，就急着写进实验报告宣布“新算法提升了 15%”。

在真实的科研与机器人工程中，未经审查的数据往往藏着传感器丢帧、重复录包、单位混用甚至测试集泄漏。一套站得住脚的数据分析，永远遵循按问题推进的**九步闭环工作流**：

```text
1. 问题与观测单位定义（一局任务？一帧采样？一台机器？）
   ↓
2. 原始数据读取（CSV / Parquet / HDF5 / ROS 2 Bag 导出表）
   ↓
3. 数据质量审查（缺失率、重复键、物理越界值、异常时间戳）
   ↓
4. 类型转换与清洗（字符串转数值、UTC 时间对齐、显式标记脏数据）
   ↓
5. 探索性描述统计（同时审视均值/标准差与稳健的中位数/IQR）
   ↓
6. 分组聚合与受检连接（明确指标分母，校验连接键唯一性防行膨胀）
   ↓
7. 统计可视化表达（按问题选图表，诚实呈现分布与不确定性）
   ↓
8. 统计假设与防泄漏核验（区分相关与因果，严查时间与实体泄漏）
   ↓
9. 可复现产物输出（固定随机源、保存清洗脚本与训练统计参数）
```

站在具身智能的技术栈里，本章三大主角分工极其默契：**NumPy** 负责机载传感器点云、旋转矩阵与关节轨迹等**同质高维数值张量**的高速运算；**pandas** 负责多策略、多随机种子评测实验日志等**异构表格**的清洗与聚合；而**可视化与统计思维**则是防止你被噪声、离群值和虚假高分欺骗的科学护栏。

---

## 2. NumPy `ndarray` 从零入门：为什么它比 Python 列表快几十倍？

### 2.1 底层心智模型：“散装寻址快递盒” vs “同质紧凑弹匣”

你可能会问：*“第 04 章我们已经学过 Python 内置列表 `list`，存一串小数 `[0.1, 0.2, 0.3]` 挺方便的，为什么科学计算非要额外学一个 NumPy？”*

当数据量上升到深度相机一帧点云（`300,000` 个三维坐标，近百万个浮点数）时，纯 Python `list` 的循环计算会慢得让机器人寸步难行。根源在于两者截然不同的内存物理结构：

```text
Python list（散装寻址快递盒：指针数组 + 分散的 PyObject 外壳）
  [ ptr0 | ptr1 | ptr2 ]  ──▶ 内存角落 A: [引用计数 | float类型指针 | 0.1] (24 字节)
                          ──▶ 内存角落 B: [引用计数 | float类型指针 | 0.2] (24 字节)

NumPy ndarray（同质紧凑弹匣：单一表头 + 连续 C 原始内存块）
  [ shape / dtype=float64 / strides ] ──▶ [ 0.1 | 0.2 | 0.3 | 0.4 ] (每格紧挨仅占 8 字节！)
```

- **Python `list` 是“散装寻址快递盒”**：列表内部存的只是一排内存地址指针；每算一次加法，解释器都要顺着指针跳去内存各处拆开厚重的 `PyObject` 包装盒，逐个检查“你是不是数字？”，不仅内存膨胀数倍，CPU 缓存也频繁失效。
- **NumPy `ndarray`（N-dimensional array，多维数组）是“同质紧凑弹匣”**：要求整块数组**所有元素必须是同一种固定数值类型（`dtype`）**，在内存中严丝合缝排成一整块连续的 C 语言原始字节。当你写下 `a + b` 时，底层直接交由编译好的 C/Fortran 循环配合 CPU 的 **SIMD（单指令多数据流）向量化指令**，一梭子并行算完一整排浮点数，速度通常比 Python `for` 循环快 **20 到 100 倍**！

### 2.2 创建数组、四大身份证属性与现代可复现随机源

社区统一约定用 `import numpy as np` 导入 NumPy。拿到任何一个 `ndarray`，请养成先看它**“四大身份证属性”**的肌肉记忆：

1. **`ndim`**：维度个数（也称轴数 `axis` 的总数，一维向量为 `1`，二维矩阵为 `2`）；
2. **`shape`**：每一维长度组成的元组——例如 `(3, 6)` 表示“3 行、6 列”（在机器人里常表示 3 个时间步、6 个关节；注意**一维数组的 `shape` 写作单元素元组 `(6,)`，末尾带一个逗号**！）；
3. **`size`**：数组内元素的总个数（等于 `shape` 各维数字的乘积，如 `3 * 6 = 18`）；
4. **`dtype`**：元素的底层数据类型（默认小数是 64 位双精度 `float64`；深度学习模型权重与点云常指定为更省显存的 32 位单精度 `np.float32`）。

下面从零演示最常用的数组创建工具与现代随机数生成器：

```python
import numpy as np

# 1. 从嵌套列表创建二维数组：3 个采样时刻 × 6 个机械臂关节角（单位：rad）
q_traj = np.array([
    [0.0, -0.5, 1.0, 0.0, 0.5, 0.0],
    [0.1, -0.4, 0.9, 0.0, 0.4, 0.1],
    [0.2, -0.3, 0.8, 0.0, 0.3, 0.2],
])
print(f"ndim={q_traj.ndim}, shape={q_traj.shape}, size={q_traj.size}, dtype={q_traj.dtype}")

# 2. 五大预分配与序列生成函数
zeros_buf = np.zeros((2, 3))                  # 全 0 数组（注意传入形状元组 (2, 3)）
ones_buf = np.ones((2, 3), dtype=np.float32)  # 指定 float32 类型的全 1 数组
filled = np.full((2, 2), fill_value=-1.0)     # 用指定常数填满
steps = np.arange(0, 10, 2)                   # 类似 range，按步长生成左闭右开序列
t_grid = np.linspace(0.0, 1.0, num=5)         # 在闭区间 [0.0, 1.0] 等距切出 5 个点（含终点！）
print("steps:", steps)
print("t_grid:", t_grid)

# 3. 现代可复现随机数生成器 Generator API（替代老旧的全局 np.random.seed）
rng = np.random.default_rng(seed=42)
sensor_noise = rng.normal(loc=0.0, scale=0.01, size=(2, 3))  # 均值 0、标准差 0.01 高斯噪声
print("noise sample:", np.round(sensor_noise[0], 4))
```

运行输出：

```text
ndim=2, shape=(3, 6), size=18, dtype=float64
steps: [0 2 4 6 8]
t_grid: [0.   0.25 0.5  0.75 1.  ]
noise sample: [ 0.003  -0.0104  0.0075]
```

> **科研复现提醒**：生成连续轨迹时间轴时，优先使用 **`np.linspace`** 而非小数步长的 `np.arange`（后者受二进制浮点累加误差影响，终点包含性容易飘移）。此外，固定 `seed=42` 能保证别人重跑你的代码得到完全一致的数字；但在论文或工程评测中，**绝不能只挑一个表现最好的“幸运随机种子”报喜**，必须跨多个独立种子（如 `seed=0, 1, 2, 3, 4`）汇报均值与波动范围。

---

## 3. 多维索引、布尔掩码与「视图（View）vs 副本（Copy）」深坑

### 3.1 逗号多维索引与布尔掩码过滤

在嵌套 Python `list` 里取第 `1` 行第 `0` 列得写 `mat[1][0]`；而在 NumPy 中，我们直接在一个方括号内**用英文逗号 `,` 分隔各个轴**：`arr[行切片, 列切片]`。单写一个冒号 `:` 表示“这一轴全取”。

更强大的是**布尔掩码索引（Boolean Masking）**：对数组直接写比较式（如 `torques > 30.0`），NumPy 会逐元素算出同形状的 `True`/`False` 布尔矩阵；把它塞回方括号 `torques[mask]`，就能一步筛出或原地修改所有满足条件的元素！

> **新手头号语法雷区**：在 NumPy 和 pandas 中组合多个布尔条件时，**绝对不能写 Python 的 `and`、`or`、`not`**（会直接报 `ValueError: The truth value of an array... is ambiguous`）！必须改用按位逻辑符 **`&`（且）、`|`（或）、`~`（非）**，并且因为 `&` 的运算优先级高于 `<` 和 `>`，**每个子条件两侧必须套上圆括号**，写成 `(a > 0) & (a < 10)`！

### 3.2 切片默认共享内存（View）与 MuJoCo 轨迹全毁之谜

在第 04 章我们知道，内置列表切片 `lst[:2]` 会复制出一份独立的新列表。但 **NumPy 为了避免百万级大张量频繁复制拖垮内存，基础切片默认返回的是原数组的「视图（View）」——即与原数组共享同一块底层 C 内存缓冲区，仅仅换了一副观察窗口！**

这引出了具身智能仿真中最臭名昭著的真实深坑：在 **MuJoCo** 物理引擎中，每调一次 `mujoco.mj_step(model, data)`，引擎都会**原地覆写**底层 `data.qpos` 内存块。如果你在循环里随手写 `trajectory.append(data.qpos)` 记录关节轨迹，跑完 1000 步回放时会惊恐地发现——**整条轨迹 1000 帧全都变成了最后一帧的姿势！**

我们写一段纯 NumPy 代码亲眼验证切片视图与仿真录制事故，并用显式 **`.copy()`** 彻底根治它：

```python
import numpy as np

torques = np.array([
    [12.0, -35.0, 8.5],
    [42.0,  15.0, -5.0],
])
print("第 1 行第 0 列:", torques[1, 0])     # 42.0
print("所有行的第 1 列:", torques[:, 1])    # [-35.  15.]

# 布尔掩码：用 & 连接两个带圆括号的条件，~ 表示取反
safe_mask = (torques >= -30.0) & (torques <= 30.0)
print("超限力矩值:", torques[~safe_mask])   # [-35.  42.]

# 亲手验证：基础切片 col_view 与原数组 torques 共享同一块底层内存！
col_view = torques[:, 0]
print("共享底层内存吗？", np.shares_memory(torques, col_view))
col_view[0] = 999.0
print("原数组被连带篡改:", torques[0, 0])

# 重现 MuJoCo data.qpos 轨迹录制事故 vs .copy() 正确快照
sim_qpos = np.array([0.0, 0.0])   # 模拟物理引擎内部固定复用的状态内存块
bad_log, safe_log = [], []
for step in [1, 2, 3]:
    sim_qpos[:] = [step * 0.25, step * 0.5]  # 引擎每步原地刷新关节角
    bad_log.append(sim_qpos)                 # 错误：列表里装了 3 个指向同一内存的引用！
    safe_log.append(sim_qpos.copy())         # 正确：.copy() 辟出独立内存保存当帧快照

print("漏写 copy 的坏轨迹:", [arr.tolist() for arr in bad_log])
print("显式 copy 的好轨迹:", [arr.tolist() for arr in safe_log])
```

运行输出一目了然：

```text
第 1 行第 0 列: 42.0
所有行的第 1 列: [-35.  15.]
超限力矩值: [-35.  42.]
共享底层内存吗？ True
原数组被连带篡改: 999.0
漏写 copy 的坏轨迹: [[0.75, 1.5], [0.75, 1.5], [0.75, 1.5]]
显式 copy 的好轨迹: [[0.25, 0.5], [0.5, 1.0], [0.75, 1.5]]
```

请牢记口诀：**只读切片享视图（零拷贝极速），存档修改必 `.copy()`（隔离保平安）！**（顺带一提：上面的布尔掩码过滤 `torques[~safe_mask]` 因为元素位置不规则，返回的则是独立副本 Copy。）

---

## 4. 广播机制、矩阵乘法 `@` 与“消维法”秒懂 `axis`

### 4.1 广播机制（Broadcasting）两条铁律与静默膨胀灾难

当两个形状完全相同的数组做 `+ - * /` 时，NumPy 严格**逐元素对应运算**（注意：**`*` 在 `ndarray` 上永远是逐元素对应相乘，绝不是线性代数里的矩阵乘法！矩阵乘法必须使用专用运算符 `@`**）。

那如果两个数组形状不同呢？例如想给 `(100, 6)` 的 100 帧关节轨迹统一减去零位偏置 `(6,)`，难道要把 `(6,)` 复制 100 行吗？不需要！NumPy 的**广播机制（Broadcasting）**会在不复制一字节内存的前提下虚拟拉伸对齐，其判定规则只有精确的两步：

1. **尾部右对齐**：把两个数组的 `shape` **靠右对齐**（维度较少的一方在左侧高维自动补 `1`）；
2. **逐维兼容检查**：从最右侧往左看，每一维只要满足 **“两数相等”** 或 **“其中之一为 `1`”**，即可兼容广播（长度为 `1` 的那一维被虚拟拉伸至另一方的长度）；否则立即报 `ValueError`。

```text
正例：轨迹减偏置               反例（静默灾难！）：一维向量减列向量
  traj   : (100, 6)             pred_1d    : (   4,) -> 左补 1 变成 (1, 4)
  offset : (     6) -> (1, 6)   target_col : (4, 1)
  ─────────────────             ────────────────────
  结果   : (100, 6) 完美！      结果       : (4, 4) 两两相减膨胀成方阵，却不报错！
```

请高度警惕右边的反例！在写神经网络损失函数或轨迹误差时，如果预测值 `pred` 形状是 `(N,)`，而目标值 `target` 形状是 `(N, 1)`，写 `(pred - target) ** 2` **不会报任何错误**，而是悄悄广播成 `(N, N)` 矩阵把不同时刻的数据全混算在一起！关键计算前养成 `assert pred.shape == target.shape` 的习惯能救你无数个通宵。

### 4.2 用“消维拍扁法”彻底终结 `axis=0` 与 `axis=1` 的混淆

对多维数组求均值 `mean()`、求和 `sum()` 或最大值 `max()` 时，参数 `axis` 让无数初学者头晕脑胀，总在死背“0 到底是按行还是按列”。

**今天起请彻底忘掉“行/列”文字游戏，改用百发百中的「消维拍扁法」：**
- 盯着数组的 `shape`，比如 `traj` 的形状是 `(4, 3)`——第 `0` 号位置代表 `4` 个时间步，第 `1` 号位置代表 `3` 个关节；
- **传入 `axis=k`，意思就是“把第 `k` 号维度直接拍扁消灭掉，算出的结果由剩下的维度组成”！**
  - 写 `traj.mean(axis=0)`：消灭第 `0` 维的 `4`，结果形状必为 **`(3,)`** —— 3 个数自然就是**每个关节跨时间的平均角度**！
  - 写 `traj.max(axis=1)`：消灭第 `1` 维的 `3`，结果形状必为 **`(4,)`** —— 4 个数自然就是**每一帧时刻的最大关节角**！（若附带参数 `keepdims=True`，被拍扁的维度会保留为 `1` 即 `(4, 1)`，方便立刻往回与原 `(4, 3)` 数组做广播除法！）

### 4.3 具身空间几何实战：三行代码完成三维点云刚体变换

在机器人视觉抓取中，深度相机在自身坐标系下测出了点云坐标 $p_c \in \mathbb{R}^3$。已知相机相对于机器人基座（世界系）的旋转矩阵 $R \in \mathbb{R}^{3 \times 3}$ 与平移向量 $t \in \mathbb{R}^3$，刚体运动学告诉我们单个列向量点的坐标变换公式为：

$$p_w = R p_c + t$$

当相机一帧拍到 $N$ 个点，我们在 NumPy 里通常按行堆叠成形状 `(N, 3)` 的矩阵 `points_cam`。对单个公式取转置（$(R p_c)^T = p_c^T R^T$），整片点云的变换就化作极其优雅的一行向量化代码 **`points_cam @ R.T + t`**——矩阵乘法 `@` 一次性旋转全部 $N$ 个点，广播机制 `+ t` 自动把平移向量加到每一个点上：

```python
import numpy as np

# 1. 演示消维法：4 个时间步 × 3 个关节
traj = np.array([
    [0.1, 0.2, 0.3],
    [0.2, 0.4, 0.6],
    [0.3, 0.6, 0.9],
    [0.4, 0.8, 1.2],
])  # shape: (4, 3)

joint_mean = traj.mean(axis=0)  # 消灭第 0 轴(4) -> 剩 (3,)
frame_max = traj.max(axis=1)    # 消灭第 1 轴(3) -> 剩 (4,)
print("joint_mean:", np.round(joint_mean, 2), "shape:", joint_mean.shape)
print("frame_max :", np.round(frame_max, 2), "shape:", frame_max.shape)

# 2. 验证错位广播陷阱：(4,) 与 (4, 1) 静默膨胀为 (4, 4)
pred_1d = np.array([1.0, 2.0, 3.0, 4.0])
target_col = np.array([[1.0], [2.0], [3.0], [4.0]])
print("错位广播形状:", (pred_1d - target_col).shape)

# 3. 相机三维点云 (N, 3) 批量刚体变换至机器人基座世界系
# 设相机绕世界 Z 轴逆时针转了 90 度，安装在基座前方 0.5m、高 0.2m 处
R_wc = np.array([
    [0.0, -1.0, 0.0],
    [1.0,  0.0, 0.0],
    [0.0,  0.0, 1.0],
])
p_wc = np.array([0.5, 0.0, 0.2])  # shape: (3,)

points_cam = np.array([
    [1.0, 0.0, 0.0],  # 相机正前方 1.0m 处的目标物点
    [0.0, 1.0, 0.5],  # 相机左方 1.0m、上方 0.5m 处的障碍物点
])  # shape: (2, 3)

points_world = points_cam @ R_wc.T + p_wc
print("世界系点云:\n", points_world)
```

运行输出：

```text
joint_mean: [0.25 0.5  0.75] shape: (3,)
frame_max : [0.3 0.6 0.9 1.2] shape: (4,)
错位广播形状: (4, 4)
世界系点云:
 [[ 0.5  1.   0.2]
 [-0.5  0.   0.7]]
```

---

## 5. `pandas` 异构表格入门：从基础索引到多策略评测日志清洗

### 5.1 `Series`、`DataFrame`、体检三连与 `loc` / `iloc` 铁律

NumPy 要求整张表同为一种数字类型；但真实的机器人评测记录表既有策略名（字符串）、回合号（整数）、是否成功（布尔）、抓取力（浮点数），又有实验时间戳——处理这种**每列类型各异、带行列标签的二维异构表格**，正是 **`pandas`**（约定 `import pandas as pd`）的主场。

`pandas` 只有两个最核心的数据容器：
- **`Series`**：带标签索引（`index`）的一维列数据；
- **`DataFrame`**：由多列共享同一套行索引拼成的二维表格（读写文件常用 `pd.read_csv("eval.csv")` 与 `df.to_csv("clean.csv", index=False)`）。

读入一张新表后，第一步永远是做**“数据体检三连”**：`df.head()` 看前 5 行长相、`df.info()` 查每列类型与非空计数、`df.describe()` 览数值分布极值。而在筛选与修改表格局部数据时，请严格区分两把手术刀：

- **`df.loc[行标签或布尔条件, 列名]`**：按**名称标签或布尔条件**精准定位。**凡是按条件修改单元格的值，一律写成单步 `df.loc[条件, "列名"] = 新值`**（切勿写成 `df[条件]["列名"] = 新值` 链式索引，否则极易因中间对象语义不明导致赋值失效或报错）！
- **`df.iloc[行整数位置, 列整数位置]`**：完全无视标签名，纯粹按 `0, 1, 2...` 左闭右开整数位置切片（规则同 Python 列表）。

先通过一个小例子跑通 `Series`、`DataFrame` 与 `loc` / `iloc` 基本功：

```python
import pandas as pd

s_torque = pd.Series([12.5, 18.0, 9.5], index=["j1", "j2", "j3"], name="torque_nm")
print("j2 关节力矩:", s_torque.loc["j2"], "| 第 0 号位置:", s_torque.iloc[0])

mini_df = pd.DataFrame({
    "robot": ["go2-a", "go2-b", "ur5-a"],
    "battery_pct": [85.0, 18.0, 100.0],
    "online": [True, True, False],
})
print("表格形状:", mini_df.shape)

# .loc[布尔条件, 列名列表]：筛选电量低于 30% 的在线机器人
low_bat = mini_df.loc[
    mini_df["online"] & (mini_df["battery_pct"] < 30.0),
    ["robot", "battery_pct"],
]
print(low_bat.to_string(index=False))

# .iloc[行位置切片, 列位置切片]：取前 2 行、前 2 列
print("前两行两列:\n", mini_df.iloc[:2, :2].to_string(index=False))
```

运行输出：

```text
j2 关节力矩: 18.0 | 第 0 号位置: 12.5
表格形状: (3, 3)
robot  battery_pct
go2-b         18.0
前两行两列:
 robot  battery_pct
go2-a         85.0
go2-b         18.0
```

### 5.2 缺失值哲学、观测单位去重、分组聚合与防膨胀连接

进入真实具身策略评测分析（例如对比模仿学习算法 `ACT` 与 `DiffusionPolicy` 在多随机种子下的表现），你必须闯过四道数据清洗大关：

1. **先定义“观测单位”再去重（`drop_duplicates`）**：同一个策略跑 50 局不是重复；但日志上报脚本因网络抖动把 `episode_id=102` 写入了两次才是重复！去重必须显式指定唯一业务键 `subset=["episode_id"]`。
2. **缺失值 `NaN` 处理哲学：先问“为什么缺失”，绝不无脑 `fillna(0)`！**
   用 `df.isna().sum()` 查出缺失后，假设第 102 局末端六维力传感器通讯掉线导致 `peak_force_n` 为 `None`/`NaN`。如果你为了省事写 `df["peak_force_n"].fillna(0.0)`，就把“没测到力”篡改成了“0 牛顿完美轻柔接触”，直接把该策略的平均碰撞力人为拉低！`pandas` 的聚合函数（如 `mean`）默认会自动跳过 `NaN` 仅对有效读数求平均——汇报时应如实保留有效均值并注明传感器掉线率。
3. **受检表连接（`merge(..., validate=...)`）**：当把评测日志左连接（`how="left"`）到机器人硬件标定表以补充相机帧率信息时，如果标定表里不小心给 `arm-a` 录了两行，连接后评测记录会瞬间**静默翻倍**，彻底污染成功率分母！加上 **`validate="many_to_one"`** 后，`pandas` 会在连接瞬间强制核验右表键的唯一性，一旦重复立即抛错拦截。
4. **命名分组聚合（`groupby(...).agg(...)`）**：使用命名元组语法清晰指定新指标名、源列名与统计口径，让每一项分子分母明明白白。

我们用一段完整可运行的评测清洗流水线串联上述全部动作：

```python
import numpy as np
import pandas as pd

raw_logs = pd.DataFrame({
    "episode_id": [101, 102, 102, 103, 104, 105, 106],
    "seed": [0, 0, 0, 1, 0, 1, 1],
    "robot_id": ["arm-a", "arm-a", "arm-a", "arm-a", "arm-b", "arm-b", "arm-b"],
    "policy": [
        "ACT", "ACT", "ACT", "ACT",
        "DiffusionPolicy", "DiffusionPolicy", "DiffusionPolicy",
    ],
    "success": [True, False, False, True, True, True, True],
    "is_timeout": [False, True, True, False, False, False, False],
    "steps": [140, 400, 400, -5, 162, 150, 156],            # -5 为计数器复位脏数据
    "peak_force_n": [6.2, None, None, 6.6, 5.8, 6.0, 5.9],  # 102 局力传感器掉线缺失
    "recorded_at": [
        "2026-05-01 09:00:00", "2026-05-01 09:05:00", "2026-05-01 09:05:00",
        "2026-05-01 09:10:00", "2026-05-01 10:00:00", "2026-05-01 10:05:00",
        "2026-05-01 10:10:00",
    ],
})

# 1. 按单局观测单位 episode_id 去重（剔除第 2 条重复的 102 局）
df = raw_logs.drop_duplicates(subset=["episode_id"], keep="first").copy()

# 2. 时间统一解析为标准 UTC 时间戳；用单步 .loc 将非法非正步数置为缺失值 NaN
df["recorded_at"] = pd.to_datetime(df["recorded_at"], errors="coerce", utc=True)
df.loc[df["steps"] <= 0, "steps"] = np.nan

# 3. 铁证对比：盲目 fillna(0) 如何严重扭曲物理接触力均值
print("盲目填 0 的失真平均力:", round(df["peak_force_n"].fillna(0.0).mean(), 2))
print("忽略缺失的真实平均力:", round(df["peak_force_n"].mean(), 2))

# 4. 受检左连接硬件元数据表：validate="many_to_one" 严防右表重复键导致行数膨胀
robot_calib = pd.DataFrame({"robot_id": ["arm-a", "arm-b"], "camera_fps": [30, 60]})
df = df.merge(robot_calib, on="robot_id", how="left", validate="many_to_one")

# 5. 按策略执行命名分组聚合，输出清晰可复现的评测汇总表
report = (
    df.groupby("policy", dropna=False)
    .agg(
        episodes=("episode_id", "count"),
        seeds=("seed", "nunique"),
        success_rate=("success", "mean"),
        timeout_rate=("is_timeout", "mean"),
        avg_steps=("steps", "mean"),
        avg_force_n=("peak_force_n", "mean"),
    )
    .reset_index()
    .round(3)
)
print(report.to_string(index=False))
```

运行输出：

```text
盲目填 0 的失真平均力: 5.08
忽略缺失的真实平均力: 6.1
         policy  episodes  seeds  success_rate  timeout_rate  avg_steps  avg_force_n
            ACT         3      2         0.667         0.333      270.0          6.4
DiffusionPolicy         3      2         1.000         0.000      156.0          5.9
```

---

## 6. 统计可视化、稳健指标与模仿学习「防数据泄漏」天条

### 6.1 Matplotlib 面向对象接口、Seaborn 与图表选型

Python 绘图生态以 **Matplotlib** 为底层基石，**Seaborn** 则建立在其上，擅长直接把 `DataFrame` 的列名映射为颜色分组（`hue`）与统计区间。编写工程与科研脚本时，**强烈推荐使用 Matplotlib 的面向对象（Object-Oriented）写法 `fig, ax = plt.subplots()`**，而非隐式依赖全局当前画布的 `plt.plot()`——前者在拼合多子图论文插图时条理分明，且在无显示器的远端 GPU 服务器上配合 `Agg` 后端保存图片后，可用 `plt.close(fig)` 干净释放内存。

动笔前先按科学问题选对基础图型，切忌为了炫技堆砌 3D 饼图或混乱双纵轴：

| 分析问题 | 首选图表类型 | Matplotlib / Seaborn 典型方法 |
| :--- | :--- | :--- |
| 随训练步或控制时间的连续演化 | **折线图（Line）** | `ax.plot(t, q)` / `sns.lineplot(...)` |
| 两个连续物理量之间的伴随关系 | **散点图（Scatter）** | `ax.scatter(x, y)` / `sns.scatterplot(...)` |
| 单个连续变量的分布形态与多峰性 | **直方图（Histogram）** | `ax.hist(errors, bins=30)` / `sns.histplot(...)` |
| 多组策略的中位数、离散度与离群点对比 | **箱线图（Boxplot）** | `ax.boxplot(...)` / `sns.boxplot(data=df, x=..., y=...)` |
| 混淆矩阵或状态转移/相关性矩阵 | **热力图（Heatmap）** | `ax.imshow(...)` / `sns.heatmap(...)` |

### 6.2 均值陷阱、中位数/IQR、Z-score 与“相关不等于因果”

汇报实验结果时，如果只看**算术均值（Mean，$\mu$）**与**标准差（Std，$\sigma$）**，极易被单个极端事件蒙蔽。设想机械臂跑 10 局抓取：前 9 局都在 `150` 步左右利落完成，唯独第 10 局夹爪卡在杯沿跑满了 `1000` 步超时上限——均值会瞬间跳到 `234` 步，既代表不了正常发挥，也掩盖了卡死现象！

面对偏态分布或含极端超时的数据，应当同时汇报抗干扰的**稳健统计量（Robust Statistics）**：
- **中位数（Median，$Q_2$）**：排序后正中间的 50% 分位数；
- **四分位距（Interquartile Range）**：$\text{IQR} = Q_3 - Q_1$（即 75% 分位数与 25% 分位数之差，刻画中间一半样本的紧凑程度），箱线图常以 $[Q_1 - 1.5\,\text{IQR},\; Q_3 + 1.5\,\text{IQR}]$ 作为离群候选探索围栏。
- **Z-score 标准化**：将不同量纲的特征（如单位为弧度的关节角与单位为牛顿的夹爪力）缩放至零均值、单位方差的无量纲尺度：

$$z = \frac{x - \mu}{\sigma}$$

请记住两条统计铁律：
1. **离群值不等于“应当顺手删掉的错数”**：在机器人实验里，力矩列突然冒出一个 $|z| > 5$ 的尖峰，往往不是噪声，而是**机械臂真实擦碰桌面的高危安全信号**！必须先回查录包与物理过程，绝不能为了让曲线好看一删了之。
2. **相关性绝不等于因果关系（Correlation ≠ Causation）**：无论是衡量线性相关的 Pearson 系数还是衡量单调排序关系的 Spearman 系数，算出高相关都可能源于共同的第三者（**混杂因素 Confounder**）。例如统计日志发现“相机曝光时长与抓取失败率呈强正相关”，真正元凶其实是“傍晚实验室没开灯导致环境变暗”——相机自动拉长了曝光，暗光同时导致视觉定位变差；如果你误把相关当因果，强行在代码里锁死短曝光，画面全黑反而会摔得更惨！

下面用代码对比均值陷阱与稳健统计量，并演示无界面安全绘图模板：

```python
import matplotlib
matplotlib.use("Agg")  # 兼容无显示器服务器环境
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
import seaborn as sns

# 9 局正常抓取约 150 步，1 局卡死触发 1000 步超时
steps_sample = np.array([142, 148, 150, 151, 149, 153, 147, 152, 148, 1000], dtype=float)

mean_val = steps_sample.mean()
std_val = steps_sample.std(ddof=1)  # ddof=1 计算无偏样本标准差
q1, median_val, q3 = np.percentile(steps_sample, [25, 50, 75])
iqr_val = q3 - q1
upper_fence = q3 + 1.5 * iqr_val

print(f"均值={mean_val:.1f}, 样本标准差={std_val:.1f}  <-- 被单次超时严重拉偏！")
print(f"中位数={median_val:.1f}, IQR={iqr_val:.1f}, 上围栏={upper_fence:.1f}  <-- 稳健反映常态！")

# Matplotlib OO 接口搭配 Seaborn 绘制分组箱线图（内存闭环示例）
df_plot = pd.DataFrame({
    "policy": ["ACT", "ACT", "ACT", "DiffusionPolicy", "DiffusionPolicy", "DiffusionPolicy"],
    "steps": [140, 400, 155, 162, 150, 156],
})
fig, ax = plt.subplots(figsize=(6, 3.5))
sns.boxplot(data=df_plot, x="steps", y="policy", ax=ax)
ax.set(title="Policy Episode Steps Comparison", xlabel="Steps", ylabel="Policy")
fig.tight_layout()
# 如需保存高清矢量或位图文件，调用: fig.savefig("steps_compare.png", dpi=150)
# 批量循环生成数百张图表时，保存后请调用 plt.close(fig) 防止耗尽内存
```

运行输出：

```text
均值=234.0, 样本标准差=269.2  <-- 被单次超时严重拉偏！
中位数=149.5, IQR=3.8, 上围栏=157.4  <-- 稳健反映常态！
```

### 6.3 建模第一天条：严防机器人模仿学习的“相邻帧数据泄漏”

如果本章你只能带走一条价值千金的建模准则，那就是**严防数据泄漏（Data Leakage）——绝不让任何来自测试集或未来的信息，在训练阶段偷偷混入你的模型与预处理参数中！**

在具身智能模仿学习（如遥操作机械臂采集 50 Hz 轨迹数据训练抓取策略）中，新手最高发的灾难叫**“帧级随机打乱泄漏（Adjacent-Frame Leakage）”**：
- 假设你采集了 40 条演示轨迹，每条 200 帧，合起来共 `8000` 帧图像与动作；
- **错误做法**：把这 `8000` 帧当成独立样本全部混在一起随机 `shuffle`，按 8:2 切成训练集与测试集，而且在切分前先用全部 `8000` 帧算出了动作均值 `mean` 和标准差 `std` 做 Z-score 归一化！
- **灾难后果**：第 `5` 号轨迹中 $t = 1.00\,\text{s}$ 那一帧分进了训练集，而仅隔 20 毫秒、画面和关节角几乎一模一样的相邻帧 $t = 1.02\,\text{s}$ 分进了测试集！神经网络根本不需要学会泛化视觉推理，光靠死记硬背每一局的桌面纹理就能在测试集考出 `99.5%` 的虚假神仙精度；可一旦搬上真机换个新位置放杯子，成功率瞬间跌到 `0%`！

**正确的工业级防泄漏规范只有铁打的两步**：
1. **按独立实体 / 整条回合（Episode-level Split）切分数据**：同一条采集轨迹（甚至同一次桌面物体摆放会话）的所有时间帧，必须完整地留在训练集**或**完整地留在测试集，绝不允许跨集劈开！
2. **仅在训练集（`train`）上计算一切统计参数**：无论是动作归一化的 `mean`/`std` 还是缺失填补值，都**只能用训练集拟合**，然后把这组冻结的参数直接用于缩放验证集、测试集以及未来真机推理时的实时输入！

下面用纯 NumPy 写出标准的 Episode 级无泄漏切分与动作标准化流程：

```python
import numpy as np

# 模拟 4 条独立遥操作轨迹（Episode 0~3），每条 50 帧，每帧 2 维动作指令
rng = np.random.default_rng(7)
episode_ids = np.repeat([0, 1, 2, 3], repeats=50)  # shape: (200,)
base_offsets = np.repeat([[0.2, -0.2], [0.5, 0.4], [-0.6, 0.8], [1.2, -1.0]], 50, axis=0)
actions = base_offsets + rng.normal(0.0, 0.01, size=(200, 2))

# 1. 严格按整条 Episode 编号切分：Episode 0, 1, 2 训练；Episode 3 整条留作未见测试集
train_mask = np.isin(episode_ids, [0, 1, 2])
X_train = actions[train_mask]
X_test = actions[~train_mask]

# 2. 仅用 X_train 计算每个动作维度的均值与标准差（axis=0 拍扁帧维度，保留动作维度）
act_mean = X_train.mean(axis=0)
act_std = np.maximum(X_train.std(axis=0), 1e-6)  # 下限保护 1e-6，防止静止关节除零变 NaN

# 3. 测试集（及未来真机部署）必须原封不动复用训练集算出的 act_mean 与 act_std！
X_train_norm = (X_train - act_mean) / act_std
X_test_norm = (X_test - act_mean) / act_std

print(f"训练集帧数={len(X_train_norm)}, 测试集帧数={len(X_test_norm)}")
print("训练集归一化后均值:", np.round(X_train_norm.mean(axis=0), 4) + 0.0)
print("未见测试集归一化均值:", np.round(X_test_norm.mean(axis=0), 4))
```

运行输出：

```text
训练集帧数=150, 测试集帧数=50
训练集归一化后均值: [0. 0.]
未见测试集归一化均值: [ 2.5145 -3.2417]
```

看最后一行：未见过的第 3 号轨迹因为操作区域在新位置，用训练集的尺子量出来均值是 `[2.5145, -3.2417]` 而非 `[0, 0]`——这才是真实世界考验泛化能力的诚实模样！

---

## 7. 具身连接点：从张量与统计通往具身智能核心课

- **高维批量张量与广播进阶**：本章掌握的尾部对齐广播与 `@` 算子，是过渡到 PyTorch / JAX 批量矩阵乘法（`einsum` 与 `bmm`）的直接桥梁，详见 [04｜张量形状、广播与批量计算](../ai-foundations/数学与数值计算专题/04-张量形状广播与批量计算.md)。
- **大规模数据工程与特征准备**：更系统的异构数据清洗、分箱与流水线构建，可延伸阅读 [05 Python 数据处理与数据准备](../data-science/05-Python数据处理与数据准备.md)。
- **三维刚体运动学与李群空间变换**：第 4.3 节的点云变换 `points_cam @ R.T + p`，将在 [刚体运动学、SO(3)/SE(3) 李群与空间几何](../embodied-core/02-Spatial-Pose-and-Lie-Groups.md) 中升级为完整的齐次变换矩阵与姿态流形微积分。
- **物理仿真状态视图与并行采样**：第 3.2 节揭示的 `data.qpos` 内存共享机制，正是流畅驾驭 [MuJoCo 接触建模、力矩限幅校验与 JAX 并行仿真（MJX）](../embodied-core/10-MuJoCo-Contact-Dynamics-and-MJX.md) 的必备内功。
- **模仿学习动作归一化与评测基准**：第 5.2 节与第 6.3 节对比的 `ACT` / `DiffusionPolicy` 指标及动作标准化统计量保存协议，将在 [ACT / Diffusion Policy 低成本双臂灵巧操作与模仿学习](../embodied-core/14-Visuomotor-Imitation-ACT-and-Diffusion.md) 中直接投入训练实战。

---

## 8. 常见误区

- **把 NumPy 基础切片当成独立副本**：`sub = arr[:, 0]` 默认返回共享内存的视图（View），原地修改会篡改原数组；仿真循环存历史状态时漏写 `.copy()` 会导致整条轨迹被最后一帧覆盖。
- **在 NumPy / pandas 多条件筛选里写 `and` / `or` 或漏写圆括号**：必须使用 `&`、`|`、`~` 并为每个比较子式加上圆括号，如 `(df["a"] > 0) & (df["b"] < 1)`。
- **忽视 `(N,)` 与 `(N, 1)` 的静默广播膨胀**：一维数组与二维列向量直接加减不会报错，而会广播成 `(N, N)` 酿成严重计算错误；关键张量运算前应主动核对 `shape`。
- **为了让代码不报错一律 `fillna(0)`**：传感器掉线缺失（`NaN`）与物理读数恰好为零（`0.0`）语义截然不同，盲目填零会严重扭曲均值与方差。
- **`merge` 连接表格从不加 `validate`**：当右表连接键存在意外重复时，左连接会导致样本行数静默膨胀，污染成功率统计。
- **把连续采集的机器人轨迹按“单帧”随机打乱切分训练/测试集**：相邻毫秒帧高度同质，帧级 `shuffle` 或全量数据先归一化再切分都会造成严重数据泄漏，制造虚假高准确率。

---

## 小结

- NumPy `ndarray` 依托同质固定 `dtype`、连续内存块与底层向量化指令实现数十倍于 Python `list` 的吞吐；熟练核查 `ndim / shape / size / dtype`，掌握基础切片返回 **View**（隔离需 `.copy()`）、尾部维度对齐广播、矩阵乘法 `@` 以及按“消维拍扁法”判别 `axis`。
- `pandas` 围绕 `Series` 与 `DataFrame` 组织异构实验表：条件筛选与赋值首选单步 `.loc`，清洗时先明确观测单位再 `drop_duplicates`，追问缺失机制而非盲目填零，并用 `merge(..., validate=...)` 与命名 `groupby(...).agg(...)` 保障统计口径严密。
- 绘图优先采用 Matplotlib 面向对象 `fig, ax = plt.subplots()` 范式；遇到含超时等极端值的偏态数据时结合**中位数与 IQR** 稳健评估，牢记相关性不等于因果关系，并在模仿学习中严格执行 **Episode 级切分与仅训练集拟合统计量**以杜绝数据泄漏。

---

## 练习与参考答案

1. **假设机械臂关节角轨迹数组 `q` 的 `shape` 为 `(200, 7)`（代表 200 个时间步、7 个关节）。调用 `q.std(axis=0)` 和 `q.max(axis=1)` 返回的结果形状分别是什么？各自代表什么物理含义？**
   - **参考答案**：按“消维拍扁法”，`q.std(axis=0)` 拍扁第 0 维（200 个时间步），返回形状为 **`(7,)`**，代表这整段时间内**每个关节各自的角度波动标准差**；`q.max(axis=1)` 拍扁第 1 维（7 个关节），返回形状为 **`(200,)`**，代表**每一个采样时刻 7 个关节中的最大角度值**。
2. **为什么在 MuJoCo 仿真循环里写 `history.append(data.qpos)` 录完回放会发现所有帧全都一样？应该怎样修改？**
   - **参考答案**：`data.qpos` 返回的是指向物理引擎固定状态内存缓冲区的 NumPy 视图（View），每步仿真都在原地覆写同一块内存，列表里追加的只是指向同一地址的重复引用。应改为 `history.append(data.qpos.copy())`，为每一帧开辟独立内存保存快照。
3. **在分析机器人抓取力实验表时，部分回合因腕部力传感器断联记录为 `NaN`，为什么不能直接用 `fillna(0.0)` 补齐后再求平均峰值接触力？**
   - **参考答案**：`NaN` 表示“未知/未采集到读数”，而 `0.0` 牛顿表示真实的“零接触力”。强行填 `0.0` 会把传感器故障当成完美无碰撞的轻柔抓取计入分母，导致算出的平均接触力被人为严重低估；应基于有效非空观测统计均值，并单独汇报传感器掉线率。
4. **对 50 Hz 遥操作采集的 100 条机械臂演示轨迹训练模仿学习策略时，为什么必须按“整条 Episode”切分训练/测试集，且动作归一化参数 `mean`/`std` 只能在训练集上计算？**
   - **参考答案**：同一条轨迹内相邻帧（相隔仅 0.02 秒）的图像与关节状态几乎完全重合，若按单帧随机打乱切分，模型只需记忆轨迹背景即可在测试集获得虚假高分（相邻帧泄漏），却毫无跨场景真机泛化能力；同理，若先在全量数据上算 `mean`/`std` 再切分，测试集分布信息便已提前泄漏进训练过程。

---

## 参考与来源

- [NumPy 官方文档 — User Guide（数组基础、广播与索引视图）](https://numpy.org/doc/stable/user/index.html)
- [NumPy 官方文档 — Random Sampling (`numpy.random.default_rng`)](https://numpy.org/doc/stable/reference/random/generator.html)
- [pandas 官方文档 — User Guide（Indexing, Missing Data, GroupBy & Merge）](https://pandas.pydata.org/docs/user_guide/index.html)
- [Matplotlib 官方教程 — Quick Start & Object-Oriented Interface](https://matplotlib.org/stable/users/explain/quick_start.html)
- [Seaborn 官方文档 — Tutorial & Statistical Visualization](https://seaborn.pydata.org/tutorial.html)
