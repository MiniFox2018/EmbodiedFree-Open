# 05 · Python 数据处理与数据准备

> **学习目标**：从零掌握 pandas DataFrame 列式内存模型、`.loc`/`.iloc` 索引与写时复制（Copy-on-Write）安全赋值，建立可审计的数据清洗契约（粒度去重、幂等规范化、缺失与物理零值边界、`merge` 多对一校验）；精通整洁数据宽长表重塑（`melt`/`pivot`）、时间序列重采样与多频传感器因果对齐（`merge_asof` 对齐 200 Hz IMU 与 30 Hz 相机时间戳），并手写抗离群值特征缩放（Standard/MinMax/Robust）与按回合隔离的无泄漏预处理管线。

> **前置建议**：建议先学习 [02 · 数据类型、来源与质量](./02-数据类型-来源与质量.md)、[04 · 关系型、非关系型存储与查询](./04-关系型-非关系型存储与查询.md) 及 [15 · NumPy、pandas、可视化与统计](../python-core/15-Data-Science.md)。

---

## 1. 数据准备的工程定位：从原始脏流到可复现特征张量

### 1.1 为什么数据准备决定了具身模型的生死上限？

初学者踏入机器学习时，往往把 90% 的精力花在挑模型架构和调学习率上；而在真实的工业界与机器人实验室里，70% 以上的研发时间都消耗在**数据清洗、重塑、时序对齐与特征归一化**上。计算机科学有一条永恒铁律——**“垃圾进，垃圾出（Garbage In, Garbage Out）”**，在连接物理世界的具身智能中，它的后果尤为直接：

- 如果把传感器掉线产生的空值草率填成 `0.0`，机械臂会把“距离未知”当成“障碍物贴脸”而猛然急停；
- 如果把 200 Hz 惯性测量单元（IMU）和 30 Hz 相机画面对齐时不小心混入了“未来 15 毫秒”的读数，离线验证准确率高达 99%，一部署到真机实时闭环就剧烈震荡；
- 如果把连续遥操作视频帧随机打乱（Random Shuffle）切分训练集与测试集，相邻两帧间隔仅 33 毫秒几乎完全重合，测试集沦为“开卷背答案”，彻底丧失泛化评估能力。

工具包版本年年迭代，但专业数据准备的**七步可审计工作流**长期稳固：

```text
[1. 显式契约加载] -> [2. 粒度与主键核验] -> [3. 缺失/异常/实体清洗] -> [4. 宽长表几何重塑]
        -> [5. 多频异步时序对齐] -> [6. 按回合/时间无泄漏切分] -> [7. 冻结统计量缩放与导出]
```

### 1.2 DataFrame 的列式解剖与 Copy-on-Write 安全铁律

在第 04 章中我们学过列式存储的高效性，而 pandas 的核心对象 **`DataFrame` 正是一组共享同一行索引（`Index`）的内存列式数组集合**：每一列是一个强类型的 `Series`（底层由连续的 NumPy 数组或 Arrow 缓冲区承载），不同列可以拥有各自的 `dtype`（如 `int64`、`float64`、`bool`、`str`、`timedelta64[us]`）。

定位与读写 `DataFrame` 子集时，请严格区分两把手术刀：

- **`df.iloc[行整数位置, 列整数位置]`**：按 0 基物理偏移量切片（左闭右开，与 Python 列表切片完全一致），例如 `df.iloc[0:5, 0:2]` 取前 5 行、前 2 列。
- **`df.loc[行标签或布尔掩码, 列名]`**：按索引标签或条件表达式精准读写（若按起止标签切片则为**左右双闭**），是条件筛选与局部修改的主力工具。

初学者最容易踩中的头号地雷是**链式索引赋值（Chained Assignment）**：

```python
# 错误示范（链式赋值）：先筛行再取列赋值，现代 pandas 会直接报错或使修改静默丢弃！
# df[df["force_n"] > 5.0]["is_grasped"] = True

# 唯一正确范式：用单次 .loc[行条件, 列名] 原子化原地修改！
# df.loc[df["force_n"] > 5.0, "is_grasped"] = True
```

为什么要严禁第一行写法？现代 pandas（自 3.0 起默认强制开启 **Copy-on-Write，写时复制**）规定：任何索引切片从语义上都表现得像一份独立副本，以彻底根除“改了子表却意外污染母表”的历史顽疾。写成两对括号 `df[...][...] = True` 时，第一对括号产出的是一个无人接收的临时中间对象，往它身上贴新值既改不到原表 `df`，在 pandas 3.0 下更会直接抛出 `ChainedAssignmentError`！养成**“凡修改必用单次 `.loc[行, 列]`”**的肌肉记忆，即可终身免疫此类隐患。

我们通过一段可运行代码，直观验证 `.iloc`、`.loc` 的切分差异以及 Copy-on-Write 的读写隔离保护：

```python
import pandas as pd

telemetry = pd.DataFrame(
    {
        "joint": ["hip", "knee", "ankle"],
        "temp_c": [58.0, 76.5, 62.0],
        "limit_c": [80.0, 80.0, 75.0],
    },
    index=["J0", "J1", "J2"],
)

# 1. iloc 按 0 基整数偏移量切片（左闭右开：取第 0、1 行，第 0、1 列）
print("iloc 前两行两列:")
print(telemetry.iloc[0:2, 0:2].to_string())

# 2. Copy-on-Write 隔离验证：修改切片出的子表 sub，绝不会反向污染原表 telemetry
sub = telemetry.loc[["J0", "J1"], ["joint", "temp_c"]]
sub.loc["J0", "temp_c"] = 99.0
print(f"子表 J0={sub.loc['J0', 'temp_c']} | 原表 J0 仍安全保持={telemetry.loc['J0', 'temp_c']}")

# 3. 使用单次 .loc[布尔条件, 列名] 安全更新原表告警状态
telemetry["status"] = "OK"
telemetry.loc[telemetry["temp_c"] >= 75.0, "status"] = "HOT"
print("状态列标注结果:", telemetry["status"].tolist())
```

运行输出如下：

```text
iloc 前两行两列:
   joint  temp_c
J0   hip    58.0
J1  knee    76.5
子表 J0=99.0 | 原表 J0 仍安全保持=58.0
状态列标注结果: ['OK', 'HOT', 'OK']
```

---

## 2. 可审计的数据清洗：粒度去重、幂等规范化与连接防线

### 2.1 第一时间体检与重复记录的三种业务真相

拿到任何原始表格（CSV / Parquet / 数据库导出）后，切忌一上来就画图或喂给模型，先用四行代码做全身快照体检：`df.shape`（核对行列规模）、`df.dtypes`（揪出混入脏字符而退化成字符串的数字列）、`df.isna().mean()`（量化各列缺失率）以及 `df["主键列"].is_unique`（验证业务粒度）。

发现“重复”时，绝不能闭着眼睛写一句 `df.drop_duplicates()` 了事，必须按数据产生的物理机制区分三类截然不同的场景：

1. **字面完全重复（通信重传）**：整行每一个字段一字不差，通常是网络消息队列重试导致，可直接幂等去重。
2. **业务主键冲突（同 ID 不同值）**：例如同一个回合编号 `ep_id = 101` 出现了两行，一行抓取力为 `12.5 N`，另一行修订为 `14.0 N`。此时若盲目保留第一行就会丢掉最新校准结果！正确做法是**先按业务版本号或审计时间戳 `sort_values(["ep_id", "rev"])` 显式排序，再执行 `drop_duplicates("ep_id", keep="last")`**；若无版本依据且数值矛盾，应单独隔离进待审冲突表而非静默抹平。
3. **跨目录模糊实体对齐（无共享主键）**：当合并两套不同实验室采集的设备台账、没有统一 ID 时，工程上必须将**“候选相似度打分（如词集 Jaccard 相似度 $J(A,B) = \frac{|A \cap B|}{|A \cup B|}$）”**、**“人工/规则裁决”**与**“不可变原始记录快照”**三者严格分离——绝不能仅凭字符串相似度超过 `0.8` 就自动覆写合并原始数据。

### 2.2 幂等清洗配方（Idempotency）与缺失/异常的物理语义

编写文本与类别清洗规则时，要确保规则具备**顺序确定性与幂等性（Idempotency）**，即对数据重复执行两遍清洗函数的结果与执行一遍完全相同：$T(T(x)) = T(x)$：

- **顺序不可随意颠倒**：必须先执行首尾空白剥离与大小写归一（`.str.strip().str.lower()`），再查表做同义词别名映射（`.replace(alias_map)`），否则带空格的 `" fr3_left "` 无法命中别名键 `"fr3_left"`。
- **严禁链式别名转移**：若别名映射表同时包含 `"a" -> "b"` 与 `"b" -> "c"`，跑一遍后 `"a"` 变成 `"b"`，跑第二遍又变成 `"c"`，破坏幂等性！所有映射的目标规范值（Canonical Value）自身绝不能再次充当源键。

处理**缺失值（`NaN` / `NA`）与异常值（Outliers）**时，同样要先追问物理成因（统计学将缺失机制分为完全随机缺失 MCAR、随机缺失 MAR 与**非随机缺失 MNAR**）：

- **警惕 MNAR（缺失本身就携带物理信号！）**：激光雷达或深度相机对着玻璃幕墙、吸光黑绒布或超出最大量程（如 `> 10 m`）时会返回 `NaN`。如果你教条地用全局均值 `2.5 m` 去填充这些 `NaN`，等于凭空在空旷走廊正前方伪造了一堵 2.5 米远的幽灵墙！对于此类非随机缺失，应新增一列布尔指示特征 `is_depth_valid = df["depth_m"].notna()`，再结合物理上界或掩码处理。
- **区分“通信乱码毛刺”与“真实物理冲击”**：关节角速度突然跳到 `99999.0 rad/s` 显然是串口比特翻转错帧，应置为缺失或剔除；但机械臂插孔瞬间六维力传感器冲到 `45.0 N` 则是真实的接触动力学特征，若粗暴当异常值删掉，模仿学习策略就永远学不会接触柔顺控制！

此外，执行分组聚合 `df.groupby(...)` 时，务必同时输出 **`size`（含缺失值的组总行数）** 与 **`count`（非空有效样本数）**，并警惕小样本组对均值的扭曲：

```python
import pandas as pd

# 1. 依据传感器物理满量程上限 (200 N) 剥离单帧串口乱码，完整保留真实接触力平台 (~40 N)
force_stream = pd.Series([2.0, 2.1, 999.0, 2.2, 38.0, 41.0, 40.0, 39.0])
clean_force = force_stream.mask(force_stream.abs() > 200.0)
print("剔除超量程乱码但保留真实接触力:", clean_force.tolist())

# 2. 分组统计：对比 size vs count，以及组间宏平均 vs 全局微平均
eval_df = pd.DataFrame({
    "scene": ["tabletop", "tabletop", "tabletop", "tabletop", "clutter"],
    "reward": [0.8, 0.7, 0.9, None, 1.0],
})
grp = eval_df.groupby("scene")["reward"].agg(["size", "count", "mean"])
print("\n按场景分组统计:")
print(grp.to_string())
print(f"组均值简单平均(宏平均)={grp['mean'].mean():.3f} | 全局有效样本均值(微平均)={eval_df['reward'].mean():.3f}")
```

输出如下：

```text
剔除超量程乱码但保留真实接触力: [2.0, 2.1, nan, 2.2, 38.0, 41.0, 40.0, 39.0]

按场景分组统计:
          size  count  mean
scene                      
clutter      1      1   1.0
tabletop     4      3   0.8
组均值简单平均(宏平均)=0.900 | 全局有效样本均值(微平均)=0.850
```

看上面的分组统计：`clutter` 场景仅仅测试了 `1` 个回合碰巧得 `1.0` 分，若不报告每组样本数而直接对组均值求平均，就会把全局平均得分从真实的 `0.850` 虚抬至 `0.900`。

### 2.3 `DataFrame.merge` 的双重护栏：粒度校验与空键防御

在 pandas 中关联两张表使用 `left.merge(right, on="key", how="left", validate="many_to_one")`：

1. **永远显式传入 `validate` 参数**：写上 `validate="many_to_one"`（或 `"one_to_one"`），一旦右表维表不小心混入了重复键，pandas 会在合并瞬间立即抛出 `MergeError` 报警，从源头杜绝第 04 章讲过的扇出行膨胀灾难！
2. **小心 pandas 与 SQL 的空键差异**：在 SQL 中两侧连接键为 `NULL` 时互不相等；而 **`pandas.merge` 默认会将左右两表连接键同为 `NaN` 的行互相配对连在一起**！合并前务必先断言主键无缺失（`assert df["key"].notna().all()`）或预先剔除空键行。

### 2.4 可运行验证一：可审计清洗与 `validate` 防膨胀合并

```python
import pandas as pd

raw_logs = pd.DataFrame({
    "ep_id": [101, 101, 102, 103, 104],
    "rev": [1, 2, 1, 1, 1],
    "arm_tag": [" fr3_left ", "fr3_left", "FR3_Left", "ur5_right", "ur5_right"],
    "grasp_force_n": ["12.5", "14.0", "0.0", None, "18.0"],
})

# 1. 按版本号排序后对主键去重（保留最新修订 rev=2，可追溯且确定）
clean = raw_logs.sort_values(["ep_id", "rev"]).drop_duplicates("ep_id", keep="last").copy()

# 2. 幂等文本规范化：先剥离空白并转小写，再做无链式冲突的显式别名归一
alias_map = {"fr3_left": "fr3_l", "ur5_right": "ur5_r"}
clean["arm_id"] = clean["arm_tag"].str.strip().str.lower().replace(alias_map)

# 3. 显式数值解析：严格保留物理零读数 0.0 与传感器断联缺失 NaN 的边界
clean["force_n"] = pd.to_numeric(clean["grasp_force_n"], errors="raise")

# 4. 遵守 Copy-on-Write：使用单次 .loc[行条件, 列名] 原子写入派生标签
clean["is_grasped"] = False
clean.loc[clean["force_n"] > 5.0, "is_grasped"] = True

# 5. 关联机械臂额定负载维表，强制开启 validate="many_to_one" 拦截重复键膨胀
arm_specs = pd.DataFrame({"arm_id": ["fr3_l", "ur5_r"], "payload_kg": [3.0, 5.0]})
assert clean["arm_id"].notna().all()
merged = clean[["ep_id", "arm_id", "force_n", "is_grasped"]].merge(
    arm_specs, on="arm_id", how="left", validate="many_to_one"
)
print(merged.to_string(index=False))
print("力传感器缺失率:", merged["force_n"].isna().mean())
```

输出如下：

```text
 ep_id arm_id  force_n  is_grasped  payload_kg
   101  fr3_l     14.0        True         3.0
   102  fr3_l      0.0       False         3.0
   103  ur5_r      NaN       False         5.0
   104  ur5_r     18.0        True         5.0
力传感器缺失率: 0.25
```

---

## 3. 宽表与长表重塑：整洁数据（Tidy Data）与 `melt` / `pivot`

### 3.1 认知脚手架：什么是“宽表”与“整洁长表”？

同一份多关节时间序列数据，在表格里有两种截然不同的摆放几何形态：

- **宽表（Wide Format）**：每一列代表一个具体的传感器通道（如 `shoulder_rad`、`elbow_rad`、`wrist_rad`），每一行是一个时刻。宽表紧凑直观，非常适合直接切片转成二维矩阵 `(T, J)` 送进神经网络或做向量化矩阵乘法。
- **整洁长表（Long / Tidy Format）**：统计学家 Hadley Wickham 提出的**整洁数据三原则**——**① 每个变量占一列；② 每次独立观测占一行；③ 每类观测单元占一张表**。在上面的例子里，“关节名称（`joint`）”本身是一个分类变量，“角度读数（`angle_rad`）”才是测量变量！

请看宽表与长表相互折叠展开的几何形状流向图（设时间步数 $T = 3$，关节数 $J = 3$）：

```text
【宽表 Wide: 形状 (3, 4)】                  【整洁长表 Long: 形状 (3×3=9, 3)】
 t_ms | shoulder | elbow | wrist             t_ms |   joint    | angle_rad
------+----------+-------+-------   melt()  ------+------------+-----------
   0  |   0.10   | -0.50 |  0.00  =======>     0  |  shoulder  |   0.10
  20  |   0.15   | -0.45 |  0.04  <=======    20  |  shoulder  |   0.15
  40  |   0.22   | -0.38 |  0.09   pivot()    40  |  shoulder  |   0.22
                                               0  |   elbow    |  -0.50
                                              ... |    ...     |   ...
```

为什么分析与可视化时偏爱长表？因为在长表下，哪怕机械臂从 3 个关节升级到 29 个全身自由度，你无需修改任何列名，只需一句 `long_df.groupby("joint")["angle_rad"].agg(...)` 就能一次性算出全部关节的统计量，或者在绘图库里映射 `color="joint"` 自动画出 29 条分色曲线！

### 3.2 `melt`、`pivot` 与 `pivot_table` 的精确分工

- **宽变长 `df.melt(id_vars=..., value_vars=..., var_name=..., value_name=...)`**：`id_vars` 指定保持不动的主键锚点列（如时间戳 `t_ms`），其余待折叠列的名字落入 `var_name` 列，数值落入 `value_name` 列。若原表有 $N$ 行、折叠了 $K$ 个数值列，输出行数精确等于 $N \times K$。
- **无损长变宽 `df.pivot(index=..., columns=..., values=...)`**：要求 `(index, columns)` 组合在长表中**严格唯一**！一旦某时刻同一个关节意外出现了两条记录，`pivot` 会立刻抛出 `ValueError` 帮你揪出脏数据，因此它是精确逆变换的首选。
- **聚合长变宽 `df.pivot_table(..., aggfunc="mean")`**：当同一个 `(批次, 关节)` 组合天然包含多条采样记录、需要边铺开成宽表边求均值或计数时，使用显式指定 `aggfunc` 的透视表 `pivot_table`。

### 3.3 可运行验证二：多关节轨迹宽长表无损往返重塑

```python
import pandas as pd

wide_traj = pd.DataFrame({
    "t_ms": [0, 20, 40],
    "shoulder_rad": [0.10, 0.15, 0.22],
    "elbow_rad": [-0.50, -0.45, -0.38],
    "wrist_rad": [0.00, 0.04, 0.09],
})

# 1. 宽变长：固定 t_ms，将 3 个关节列折叠为 3x3=9 行整洁长表
long_traj = wide_traj.melt(id_vars="t_ms", var_name="joint", value_name="angle_rad")
print("--- 整洁长表前 4 行 ---")
print(long_traj.head(4).to_string(index=False))

# 2. 基于长表一行代码汇总各关节极差跨度 (max - min)
span_summary = long_traj.groupby("joint")["angle_rad"].agg(
    min_rad="min", max_rad="max", span_rad=lambda s: round(s.max() - s.min(), 2)
)
print("\n--- 各关节运动跨度统计 ---")
print(span_summary.to_string())

# 3. 长变宽无损还原：利用 pivot 自动核验 (t_ms, joint) 唯一性并对齐原列顺序
restored = long_traj.pivot(index="t_ms", columns="joint", values="angle_rad").reset_index()
restored.columns.name = None
restored = restored[wide_traj.columns]
assert restored.equals(wide_traj)
print("\n无损往返校验通过，还原表形状:", restored.shape)
```

输出如下：

```text
--- 整洁长表前 4 行 ---
 t_ms        joint  angle_rad
    0 shoulder_rad       0.10
   20 shoulder_rad       0.15
   40 shoulder_rad       0.22
    0    elbow_rad      -0.50

--- 各关节运动跨度统计 ---
              min_rad  max_rad  span_rad
joint                                   
elbow_rad        -0.5    -0.38      0.12
shoulder_rad      0.1     0.22      0.12
wrist_rad         0.0     0.09      0.09

无损往返校验通过，还原表形状: (3, 4)
```

---

## 4. 时间序列重采样与多频传感器对齐：`resample` 与 `merge_asof`

### 4.1 为什么普通 `merge` 在多传感器时间戳面前寸步难行？

在一台真实的机器人身上，不同传感器由各自独立的硬件晶振驱动：

- **六轴 IMU（惯性测量单元）**以 **200 Hz**（每 `5.0 ms` 一帧：`0.0, 5.0, 10.0, ..., 30.0, 35.0 ms`）高速输出机身角速度与线加速度；
- **RGB-D 视觉相机**以 **30 Hz**（约每 `33.33 ms` 一帧，且受曝光和 USB/以太网传输微抖动影响，实际时间戳为 `0.0, 33.4, 66.8, 100.2 ms`）输出图像。

如果你尝试用普通等值连接 `pd.merge(cam_df, imu_df, on="timestamp")` 去拼装多模态训练样本，由于 `33.4 != 30.0` 且 `33.4 != 35.0`，除了第 `0.0 ms` 碰巧对上外，**其余 99.9% 的帧全部匹配失败变成空表**！

### 4.2 单流规整（`resample`）与跨流异步对齐（`pd.merge_asof`）

处理时序频率问题分两类工具，职责截然不同：

1. **单传感器规则重采样（`df.resample("10ms")`）**：把单条带有时间索引（`DatetimeIndex` 或 `TimedeltaIndex`）的数据流转换到固定网格频率（注：在 pandas 3.0+ 中，时间频率单位统一使用小写规范符号，如秒 `"s"`、毫秒 `"ms"`、微秒 `"us"`、分钟 `"min"`、小时 `"h"`）：
   - **降采样（Downsampling，高频变低频）**：如把 200 Hz IMU 聚合为 100 Hz（`"10ms"`），调用 `.mean()` 求窗口均值可起到抗混叠低通平滑作用。
   - **升采样（Upsampling，低频变高频）**：在实时控制仿真中，低频指令常用 `.ffill()`（前向填充，即控制工程中的**零阶保持器 Zero-Order Hold**：在新指令到来前维持上一拍指令不变）；而 `.interpolate("linear")` 线性插值由于用到了下一拍的未来终点值，**仅限离线事后轨迹分析，严禁用于实时在线因果预测特征**！
2. **多传感器异步时钟对齐神器——`pd.merge_asof`**：专门解决“给定左表相机每一帧的曝光时刻 $t_{\text{cam}}$，去右表高频 IMU 流里寻找离它最近且满足因果约束的那一帧读数”。请看下面的双时间轴因果对齐图解：

```text
IMU 流 (200 Hz, 每 5 ms):  0    5   10  ...  25   30   35  ...  50 | [55~95ms 断流丢包!] | 100  105 (ms)
                           *----*----*--...---*----*----*--...---*-------------------------*----*----> t
相机流 ( 30 Hz, ~33.3ms):  ^                       ^                 ^                     ^
                          0.0                    33.4 ms           66.8 ms              100.2 ms
                           │                       │                 │                     │
  direction="backward"  ───┴─> 命中 0ms       命中 30ms (滞后3.4ms)   最近过去帧是 50ms      命中 100ms
  tolerance="12ms"                            (绝不偷看未来 35ms!)    滞后 16.8ms > 12ms!    (滞后 0.2ms)
                                                                     ──> 安全拦截置为 NaN!
```

调用 `pd.merge_asof` 时，必须牢记**四条工程生命线**：

- **前提 1（严格升序 + 精度一致）**：左右两表必须预先按时间键递增排序；在 pandas 3.0+ 中，两侧时间键的底层分辨率必须完全一致（例如统一显式转为 `.astype("timedelta64[us]")` 微秒精度，防止整数毫秒 `<m8[ms]` 与浮点纳秒 `<m8[ns]` 因精度不同报 `MergeError`）。
- **前提 2（因果方向铁律 `direction="backward"`）**：`merge_asof` 支持 `"backward"`（默认，只找 $t_{\text{right}} \le t_{\text{left}}$ 的最新过去值）、`"forward"`（找未来值）和 `"nearest"`（找绝对时间差最小值）。**构建策略输入特征时，必须使用 `direction="backward"`**——因为真实机器人在 `33.4 ms` 拍完照准备算控制量时，宇宙的时间才走到 `33.4 ms`，`35.0 ms` 的 IMU 数据根本还没发生！若误用 `"nearest"`，模型就会在训练时暗中偷看未来 `1.6 ms` 的碰撞加速度（因果信息泄漏）。
- **前提 3（断流超时熔断 `tolerance`）**：如果 IMU 线缆松动停更了半秒钟，不加限制的 `backward` 会把半秒前的陈旧姿态硬塞给当前相机帧！务必设置合理的 `tolerance=pd.Timedelta("12ms")`（例如约 2 个高频周期），一旦滞后超出容限立刻产出 `NaN`，触发下游安全停机或剔除坏帧。
- **前提 4（硬件时间同步先于软件对齐）**：`merge_asof` 只能对齐“处于同一时钟基准下”的时间戳；多机采集前必须先用 PTP / Chrony 同步系统时钟，消除板间数秒级的钟偏。

### 4.3 可运行验证三：200 Hz IMU 与 30 Hz 相机因果对齐及断流熔断

```python
import pandas as pd

# 1. 构造 200 Hz IMU 数据流 (5 ms 步长)，模拟在 55~95 ms 期间发生 CAN/串口断流丢包
imu_ms = [float(t) for t in range(0, 125, 5) if not (55 <= t <= 95)]
imu_df = pd.DataFrame({
    "t_imu": pd.to_timedelta(imu_ms, unit="ms").astype("timedelta64[us]"),
    "imu_ms": imu_ms,
    "gyro_z_rad_s": [round(0.02 * t, 2) for t in imu_ms],
})

# 2. 构造 30 Hz 相机帧时间戳 (约 33.3 ms 步长，含亚毫秒晶振漂移)
cam_ms = [0.0, 33.4, 66.8, 100.2]
cam_df = pd.DataFrame({
    "frame_id": [0, 1, 2, 3],
    "t_cam": pd.to_timedelta(cam_ms, unit="ms").astype("timedelta64[us]"),
    "cam_ms": cam_ms,
})

# 3. 因果对齐：direction="backward" 严防未来泄漏，tolerance="12ms" 熔断超时陈旧读数
aligned = pd.merge_asof(
    cam_df.sort_values("t_cam"),
    imu_df.sort_values("t_imu"),
    left_on="t_cam",
    right_on="t_imu",
    direction="backward",
    tolerance=pd.Timedelta("12ms"),
)
aligned["lag_ms"] = (aligned["cam_ms"] - aligned["imu_ms"]).round(1)
print(aligned[["frame_id", "cam_ms", "imu_ms", "lag_ms", "gyro_z_rad_s"]].to_string(index=False))

# 4. 单流降采样示范：将 IMU 聚合至 100 Hz (10 ms 桶均值)
imu_100hz = imu_df.set_index("t_imu")[["gyro_z_rad_s"]].resample("10ms").mean()
print("100 Hz 重采样前 4 桶均值:", imu_100hz.head(4)["gyro_z_rad_s"].round(3).tolist())
```

输出如下：

```text
 frame_id  cam_ms  imu_ms  lag_ms  gyro_z_rad_s
        0     0.0     0.0     0.0           0.0
        1    33.4    30.0     3.4           0.6
        2    66.8     NaN     NaN           NaN
        3   100.2   100.0     0.2           2.0
100 Hz 重采样前 4 桶均值: [0.05, 0.25, 0.45, 0.65]
```

看输出第 `1` 帧（`33.4 ms`）：它稳稳锁定在过去的 `30.0 ms`（滞后 `3.4 ms`），丝毫没有偷看近在咫尺的未来帧 `35.0 ms`；而在第 `2` 帧（`66.8 ms`）处，由于 IMU 断流导致最近可用帧远在 `50.0 ms`（滞后 `16.8 ms > 12 ms`），系统精准将其熔断标记为 `NaN`；待 `100.0 ms` 通信恢复，第 `3` 帧立刻自动重新锁相！

---

## 5. 特征缩放（Feature Scaling）与防泄漏管线封装

### 5.1 三大特征缩放器的数学推演与离群冲击对比

在机器人状态向量中，手指开合宽度变化范围只有 `[0.0, 0.08] m`，关节角度约为 `[-3.14, 3.14] rad`，而关节接触力矩或电机转速可能高达 `[-120, 120] N·m` 或 `[0, 3000] rpm`。若直接将量纲相差上千倍的特征拼在一起送入基于欧氏距离（KNN、聚类）或梯度下降（神经网络、扩散策略）的模型，大数值特征会完全主导损失函数梯度，导致小数值精细特征形同虚设。

设训练集某一特征列的非空样本为 $x_1, \dots, x_n$，工程中最核心的三种特征缩放变换定义如下：

$$x_{\text{std}} = \frac{x - \mu}{\sigma}, \qquad x_{\text{mm}} = \frac{x - x_{\min}}{x_{\max} - x_{\min}}, \qquad x_{\text{rob}} = \frac{x - Q_{0.50}}{Q_{0.75} - Q_{0.25}}$$

1. **标准化（Standard / Z-Score Scaling）**：平移至均值 $\mu = \frac{1}{n}\sum_{i=1}^n x_i$ 为 $0$、缩放至标准差 $\sigma = \sqrt{\frac{1}{n}\sum_{i=1}^n (x_i - \mu)^2}$ 为 $1$。
2. **最小-最大归一化（Min-Max Scaling）**：利用极值 $[x_{\min}, x_{\max}]$ 线性压缩进有界闭区间 $[0, 1]$（若进一步做 $2 x_{\text{mm}} - 1$ 即可映射至扩散策略动作空间最常用的 $[-1, 1]$）。
3. **鲁棒缩放（Robust Scaling）**：用中位数 $Q_{0.50}$ 替代均值、用四分位距 $\text{IQR} = Q_{0.75} - Q_{0.25}$ 替代标准差，摆脱首尾极端值绑架。

为什么机器人力控数据要格外警惕 `MinMax` 甚至 `Standard`？来手算一个极简反例：假设 5 个日常力矩读数为 `[10, 12, 14, 16, 18]`，某次偶发轻微碰撞产生第 6 个合法峰值 `120`：

- 在 `MinMax` 下，分母 $x_{\max} - x_{\min} = 120 - 10 = 110$，导致占总数 83% 的日常精细力矩 `[10, 18]` 被硬生生挤扁在 `[0.000, 0.073]` 这条不到 8% 宽度的窄缝里，分辨率损失超过十倍！
- 在 `Robust` 下，这 6 个数的中位数 $Q_{0.50} = 15.0$，四分位距 $\text{IQR} = 17.5 - 12.5 = 5.0$，完全不受极端值 `120` 绑架，日常力矩 `[10, 18]` 依然舒展地分布在 `[-1.0, +0.6]` 黄金区间内！（这也是现代机器人学习在用有界归一化前，普遍改用 **$Q_{0.01}$ 与 $Q_{0.99}$ 分位数截断归一化**替代原始 `min/max` 的核心原因。）

| 缩放方法 | 变换后中心与尺度 | 值域是否有严格上下界 | 对极端离群点/毛刺的抗干扰力 | 典型机器学习与具身适用场景 |
| :--- | :--- | :--- | :--- | :--- |
| **Standard** | 均值 `0`，标准差 `1` | 无固定硬边界 | 较弱（$\mu, \sigma$ 会被大离群点拉偏） | 近似正态分布特征、线性模型、MLP 状态输入 |
| **MinMax** | 映射至 `[0, 1]` 或 `[-1, 1]` | **严格有界**（训练集内） | **极脆弱**（单个尖峰即可压扁全局正常值） | 像素强度、物理硬件限位明确的无毛刺关节指令 |
| **Robust** | 中位数 `0`，IQR 为 `1` | 无固定硬边界 | **极强**（对首尾各 25% 以内极端值免疫） | 含接触冲击尖峰的六维力矩、长尾延迟与噪声遥测 |

### 5.2 防数据泄漏（Data Leakage）两大铁律与管线封装

特征工程中最隐蔽也最致命的学术与工程事故，叫做**训练-测试数据泄漏（Train-Test Contamination）**。守住底线只需严格执行两条铁律：

1. **铁律一：时序与轨迹数据必须按“回合 ID（`episode_id`）”或“时间切点”整段划分，严禁跨帧随机 `shuffle` 切分！** 一条 10 秒钟的 30 Hz 抓取轨迹包含 300 帧高度自相关的连续状态，若随机抽 240 帧训练、60 帧测试，测试集里的每一帧前后 33 毫秒都有“双胞胎帧”躺在训练集里，测出的高分纯属自欺欺人。
2. **铁律二：一切依赖样本分布的参数（插补中位数、均值 $\mu$、标准差 $\sigma$、极值、分位数），只准在 `train_df` 上调用 `.fit()` 计算，再冻结参数对验证集、测试集与真机实时流调用 `.transform()`！** 绝不允许先对全量 `dataset` 做完归一化再切分训练测试集。

下面我们用纯 Python + NumPy/pandas 亲手封装一个零泄漏的 `EpisodePrepPipeline` 类（其内部冻结 `params_` 字典的设计，与 scikit-learn `Pipeline` 及 LeRobot 数据集固化 `stats.json` 供真机推理复用的架构思想完全同源）：

```python
import numpy as np
import pandas as pd


class EpisodePrepPipeline:
    """按训练集拟合并冻结统计量的无泄漏插补与缩放管线。"""

    def __init__(self, cols: list[str], method: str = "robust") -> None:
        self.cols = cols
        self.method = method
        self.params_: dict[str, tuple[float, float, float]] = {}

    def fit(self, train_df: pd.DataFrame) -> "EpisodePrepPipeline":
        """仅从训练集拟合并冻结 (插补中位数, 中心位置 loc, 缩放尺度 scale)。"""
        for c in self.cols:
            s = train_df[c].dropna()
            q25, q50, q75 = np.percentile(s, [25, 50, 75])
            if self.method == "standard":
                loc, scale = float(s.mean()), float(s.std(ddof=0))
            elif self.method == "minmax":
                loc, scale = float(s.min()), float(s.max() - s.min())
            elif self.method == "robust":
                loc, scale = float(q50), float(q75 - q25)
            else:
                raise ValueError(f"Unsupported method: {self.method}")
            self.params_[c] = (float(q50), loc, scale if scale > 1e-12 else 1.0)
        return self

    def transform(self, df: pd.DataFrame) -> pd.DataFrame:
        """严格复用已冻结的训练集统计量变换任意新数据。"""
        out = df.copy()
        for c in self.cols:
            fill_med, loc, scale = self.params_[c]
            out[c] = ((out[c].fillna(fill_med) - loc) / scale).round(4)
        return out


# 构造 4 个遥操作回合：第 2 回合含一次真实接触力矩尖峰 120.0 N·m，第 4 回合含一处缺失
dataset = pd.DataFrame({
    "ep_id": [1, 1, 2, 2, 3, 3, 4, 4],
    "q_rad": [-0.4, 0.2, -0.2, 0.4, 0.0, 0.3, -0.3, 0.1],
    "torque_nm": [10.0, 14.0, 12.0, 120.0, 16.0, 18.0, 11.0, None],
})

# 1. 按 episode_id 整回合隔离切分：回合 1~3 训练，回合 4 独立测试
train_df = dataset[dataset["ep_id"].isin([1, 2, 3])]
test_df = dataset[dataset["ep_id"] == 4]

# 2. 对比三种缩放器在接触尖峰下的表现与零泄漏测试集变换输出
for mode in ("minmax", "standard", "robust"):
    pipe = EpisodePrepPipeline(["q_rad", "torque_nm"], method=mode).fit(train_df)
    tr_scaled = pipe.transform(train_df)
    te_scaled = pipe.transform(test_df)
    normal_vals = tr_scaled.loc[tr_scaled.index != 3, "torque_nm"]
    normal_span = normal_vals.max() - normal_vals.min()
    print(
        f"[{mode:<8}] 训练集正常力矩跨度={normal_span:.4f} | "
        f"独立测试回合 torque_nm={te_scaled['torque_nm'].tolist()}"
    )
```

运行结果与我们刚才的手算推演分毫不差：

```text
[minmax  ] 训练集正常力矩跨度=0.0727 | 独立测试回合 torque_nm=[0.0091, 0.0455]
[standard] 训练集正常力矩跨度=0.2021 | 独立测试回合 torque_nm=[-0.522, -0.421]
[robust  ] 训练集正常力矩跨度=1.6000 | 独立测试回合 torque_nm=[-0.8, 0.0]
```

看最后一行 `[robust]`：测试回合中的缺失值被安全替换为训练集中位数 `15.0`（缩放后恰好归零 `0.0`），而 `11.0 N·m` 清晰映射为 `-0.8`，全程未偷看测试集半点信息，且彻底免疫了训练集中 `120.0 N·m` 接触尖峰的挤压干扰！

---

## 6. 具身连接点：从本章通往机器人技术栈

本章锻造的数据重塑、因果对齐与无泄漏归一化基本功，是衔接原始硬件流与具身策略网络的咽喉桥梁：

- **整洁长表与分布统计 → 科学可视化与评测沟通**：得到干净的长表与分组指标后，下一章 [06 · 数据可视化与分析沟通](./06-数据可视化与分析沟通.md) 将教你把多随机种子时序与长尾分布绘制成零误导的学术级图表。
- **`merge_asof` 多频因果对齐 → 真机多模态遥操作采集闭环**：在 [08 · 遥操作数据采集与 Sim2Real 部署](../embodied-core/13-Whole-Body-Teleop-and-Sim2Real-Safety.md) 中，腕部相机（30 Hz）、主手编码器（200 Hz）与从臂电机反馈（500 Hz）正是依靠因果时间戳对齐合成每一帧训练样本。
- **特征缩放与分位数截断 → 扩散策略与 VLA 动作归一化**：在 [09 · 模仿学习：ACT、Diffusion Policy 与动作分块](../embodied-core/14-Visuomotor-Imitation-ACT-and-Diffusion.md) 及 [05 · 特征工程、评估与无监督学习](../ai-foundations/05-特征工程-评估与无监督学习.md) 中，去噪扩散网络高度依赖将连续动作空间稳健映射至 `[-1, 1]`，且真机部署反归一化（Unnormalization）必须 100% 加载训练阶段的同一份 `stats.json` 参数。
- **函数化管线封装 → 可复现实验与流式版本管理**：原型探索完成后，将清洗管线从交互式笔记沉淀为受测模块与版本化缓存，详见 [11 · Notebook 实验与可复现分析](./11-Notebook实验与可复现分析.md) 与 [12 · 数据版本、缓存与流式处理](./12-数据版本缓存与流式处理.md)。

---

## 7. 常见误区

- **用 `df[mask]["col"] = val` 链式修改数据**：在现代 pandas Copy-on-Write 机制下会触发报错或修改丢失，任何局部赋值一律写单次 `df.loc[mask, "col"] = val`。
- **不分青红皂白用均值填补所有缺失值（`NaN`）**：对传感器超量程等非随机缺失（MNAR）盲目填均值会伪造虚假物理读数；把正常 `0.0` 读数与缺失 `NaN` 混同则会扭曲分布。
- **调用 `merge` 不加 `validate` 且忽视空键配对**：维表一旦出现重复键会使主表静默行膨胀，且 pandas 默认会让左右两侧的 `NaN` 键互相连上。
- **对异步多传感器时间戳使用普通 `merge` 或 `merge_asof(..., direction="nearest")`**：前者几乎匹配不到任何行，后者在做在线策略特征时会把未来时刻的传感器信号泄漏给当前帧。
- **先对全量数据集做 `StandardScaler` / `MinMaxScaler` 再切分训练测试集，或随机打乱连续轨迹帧**：这两者都会造成严重的数据泄漏，使离线验证指标虚假繁荣而真机泛化崩溃。

---

## 小结

- pandas `DataFrame` 以共享索引的强类型列数组为核心；局部修改须遵守 Copy-on-Write 规范使用 `.loc[行, 列]`，清洗规则应保证顺序确定与幂等性，合并维表时显式开启 `validate="many_to_one"`。
- **宽表**便于直接切片为模型输入矩阵，**整洁长表（Tidy Data）** 便于分组聚合与多维可视化；通过 `melt` 与 `pivot`（严格唯一键）/ `pivot_table`（带聚合）可实现几何形态自由转换。
- 多频异步传感器对齐首选 **`pd.merge_asof`**，严格设定 `direction="backward"` 守住物理因果律，配合 `tolerance` 熔断总线断流陈旧值；特征缩放需根据离群敏感度在 `Standard`、`MinMax` 与抗噪的 `Robust` 间权衡，并坚持**按回合隔离切分 + 仅在训练集 `fit` 冻结统计量**。

---

## 练习与参考答案

1. **为什么在 pandas 3.0+ 中执行 `df[df["temp_c"] > 75]["alarm"] = True` 无法修改原表甚至报错？正确的写法是什么？**
   - **参考答案**：pandas 启用了写时复制（Copy-on-Write），第一重切片 `df[df["temp_c"] > 75]` 返回的是语义独立的临时对象，在其上继续索引赋值不会写回原表 `df` 并会触发 `ChainedAssignmentError`。正确写法是使用单次定位赋值：`df.loc[df["temp_c"] > 75, "alarm"] = True`。
2. **有一张 6 自由度机械臂宽表，共 `1000` 个时间步，包含 `t_ms` 及 `q1` 至 `q6` 共 7 列。执行 `df.melt(id_vars="t_ms", var_name="joint", value_name="rad")` 后形状变为多少？若要把长表无损还原回宽表且自动拦截重复时间戳故障，应选用 `pivot` 还是 `pivot_table`？**
   - **参考答案**：折叠 6 个关节列后，长表形状变为 `(6000, 3)`（共 `1000 × 6 = 6000` 行，列为 `t_ms`、`joint`、`rad`）。无损还原应选用 `df.pivot(index="t_ms", columns="joint", values="rad")`，因为 `pivot` 在遇到重复 `(t_ms, joint)` 键时会立即抛出 `ValueError` 告警，而 `pivot_table` 会悄悄求均值掩盖重复采集异常。
3. **将 200 Hz IMU 数据对齐到 30 Hz 相机曝光时间戳以训练实时机器人控制策略时，为什么 `pd.merge_asof` 必须设置 `direction="backward"` 并指定 `tolerance`？**
   - **参考答案**：真机实时推理在相机曝光时刻 $t$ 只能获取过去已发生的传感器读数（$t_{\text{imu}} \le t$）；若用 `"nearest"` 或 `"forward"` 会偷看 $t$ 之后的未来信号造成因果泄漏。设置 `tolerance`（如 `"12ms"`）可在 IMU 断线丢包时将超时陈旧匹配置为 `NaN`，防止把几百毫秒前的过期姿态当作当前状态喂给控制器。
4. **对包含 100 条连续遥操作轨迹的数据集做特征归一化与验证评估时，“先全量归一化，再将全部 30,000 帧随机打乱按 8:2 划分训练/测试集”犯了哪两处致命错误？**
   - **参考答案**：第一，**统计量泄漏**：全量归一化使训练阶段提前获知了测试集的极值或均值方差，应先切分再仅对训练集 `fit`；第二，**时间自相关泄漏**：30 Hz 连续相邻帧高度雷同，按单帧随机打乱会导致测试帧的前后相邻帧全部出现在训练集中，必须按 `episode_id` 整条轨迹隔离划分训练集与测试集。

---

## 参考与来源

- [pandas 官方文档 — Copy-on-Write (CoW) User Guide](https://pandas.pydata.org/docs/user_guide/copy_on_write.html)
- [pandas 官方文档 — Reshaping and Pivot Tables (`melt`, `pivot`)](https://pandas.pydata.org/docs/user_guide/reshaping.html)
- [pandas 官方文档 — `pandas.merge_asof` 时间序列近似连接](https://pandas.pydata.org/docs/reference/api/pandas.merge_asof.html)
- [Wickham, H. (2014). *Tidy Data*. Journal of Statistical Software, 59(10), 1–23](https://www.jstatsoft.org/article/view/v059i10)
- [scikit-learn 官方文档 — Compare the Effect of Different Scalers on Data with Outliers](https://scikit-learn.org/stable/auto_examples/preprocessing/plot_all_scaling.html)
