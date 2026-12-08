# 04 · 内置数据结构与常用容器

> **学习目标**：建立零门槛的时间复杂度（`O(1)`、`O(log n)`、`O(n)`）工程直觉，从零掌握 `list`、`tuple`（含 `NamedTuple`）、`dict`、`set` / `frozenset` 以及标准库 `collections`（`deque`、`defaultdict`、`Counter`）、`array.array` 与 `heapq` 最小堆的核心操作与底层内存模型；彻底避开浅拷贝污染与 `list.pop(0)` 性能陷阱，实现具身观测历史滑窗、URDF 关节名安全对齐与寻路优先队列。

> **前置建议**：请先完成 [02 · 条件、循环与推导式](./02-Control-Flow.md) 与 [03 · 函数、参数、装饰器与生成器](./03-Functions.md)，并可回顾 [01 · Python 基础、环境与具身运行模型](./01-Fundamentals.md) 中“变量标签贴对象”的心智模型。

---

## 1. 认识容器与时间复杂度：为什么选对容器能快一万倍？

### 1.1 零门槛建立 `O(1)`、`O(n)` 与 `O(log n)` 直觉

初学者常误以为 `list`、`tuple`、`set`、`dict` 只是“换了不同括号装一堆数据”。事实上，它们在内存里的排布方式截然不同，选错容器会让原本 1 毫秒跑完的机器人控制环直接卡顿好几秒！

衡量容器操作快慢的标尺叫做**时间复杂度（大 O 记号）**——它不看电脑 CPU 新旧，只看**“当容器里装的元素个数 `n` 暴涨时，操作步数怎么跟着涨”**。你只需记住三个生活画面：

1. **`O(1)` 常数时间（按门牌号直取快递柜）**：你知道包裹在第 `308` 号格口，走过去一步拉开即得。不管驿站有 `10` 个柜子还是 `100` 万个柜子，耗时恒定不变！
2. **`O(n)` 线性时间（挨个翻一排无标签纸箱）**：钥匙掉进了某只箱子，最坏情况下你得从第 `1` 只一直翻到第 `n` 只。数据量翻 `1000` 倍，耗时也跟着翻 `1000` 倍！
3. **`O(log n)` 对数时间（猜数字每次砍一半）**：在 `1` 到 `1,000,000` 之间猜大小，每次排除一半，最多只需约 `20` 步就能锁定目标，极度高效。

### 1.2 Python 核心容器全景速览表

带着复杂度标尺，我们先俯瞰本章将逐一解锁的容器家族：

| 容器类型 | 有序性 | 可变性 | 核心优势与时间复杂度 | 具身机器人典型角色 |
| :--- | :--- | :--- | :--- | :--- |
| **`list`** | 按位置有序 | 可变 | 按下标读写 `O(1)`、末尾增删 `O(1)`；头部删与查找 `O(n)` | 动态轨迹记录、批量传感器缓存 |
| **`tuple`** | 按位置有序 | **不可变** | 轻量定长记录，元素全不可变时可作字典键 | 三维坐标 `(x, y, z)`、栅格索引 `(r, c)` |
| **`dict`** | 保持插入顺序 | 可变 | 哈希表按“键”查找/写入/删除平均 **`O(1)`** | URDF 关节名 → 电机角度映射、配置树 |
| **`set`** | 无业务顺序 | 可变 | 自动去重、成员判断 `x in s` 平均 **`O(1)`**、交并差运算 | 活跃碰撞连杆集合、合法状态白名单 |
| **`deque`** | 按位置有序 | 可变 | 左右**两端**入队与出队均为严格 **`O(1)`**，支持 `maxlen` | 强化学习观测历史滑窗、IMU 均值滤波 |
| **`heapq`** | 堆序结构 | 可变 | 压入与弹出最小代价元素均为 **`O(log n)`** | A* / Dijkstra 移动机器人航点优先队列 |

---

## 2. `list`（列表）：动态引用数组、增删查排与“浅拷贝污染”

### 2.1 创建、切片、增删与“原地修改返回 `None`”铁律

列表 `list` 用方括号 `[...]` 表示，内部按顺序存放一排指向对象的引用，支持第 01 章学过的 `0` 基索引、负数倒数索引与左闭右开切片。我们来系统掌握它最核心的增、删、查、排方法：

```python
waypoints = [0.1, 0.5, 0.3]

# 1. 增加元素：务必分清 append（加单项）与 extend（拆开序列逐项追加）！
waypoints.append(0.9)           # 末尾加单个元素 -> [0.1, 0.5, 0.3, 0.9]（摊销 O(1)）
waypoints.extend([1.2, 1.5])    # 末尾批量拼接多项 -> [0.1, 0.5, 0.3, 0.9, 1.2, 1.5]
waypoints.insert(1, 0.2)        # 在下标 1 处强行插队，后面元素全得往右挪一格（O(n)）

# 2. 删除元素：pop 按位置弹，remove 按值删
last_pt = waypoints.pop()       # 删除并返回末尾元素 1.5（O(1)）
if 0.5 in waypoints:            # 先用 in 检查再 remove，避免元素不存在时触发 ValueError
    waypoints.remove(0.5)       # 按值删除第一个匹配的 0.5（需搬移后续元素，O(n)）

# 3. 计数与定位：count 统计出现次数，index 查找首个匹配下标（不存在会报 ValueError）
fault_codes = [0, 4, 0, 0, 7]
print("零故障帧数:", fault_codes.count(0), "| 首个故障下标:", fault_codes.index(4))
print("当前航点:", waypoints, "| 弹出的末项:", last_pt)
```

运行输出：

```text
零故障帧数: 3 | 首个故障下标: 1
当前航点: [0.1, 0.2, 0.3, 0.9, 1.2] | 弹出的末项: 1.5
```

在对列表做**排序与反转**时，请牢记一条救命铁律——**凡是原地直接改动原列表的方法（如 `.sort()`、`.reverse()`、`.append()`），它们的返回值统统是 `None`！**

```python
scores = [85, 92, 78]

# 正确做法 A：想要一个排好序的【新列表】且保留原列表不动 -> 用内置函数 sorted()
asc_scores = sorted(scores)                     # scores 仍是 [85, 92, 78]，asc_scores 是 [78, 85, 92]

# 正确做法 B：直接把【原列表自身】原地排好序 -> 单写一行 scores.sort()
scores.sort(reverse=True)                       # 原地降序变成 [92, 85, 78]
# 致命错误警告：千万别写 scores = scores.sort()！那样会把 scores 覆盖成 None！
print(asc_scores, scores)
```

运行输出：

```text
[78, 85, 92] [92, 85, 78]
```

### 2.2 底层内存透视：别名赋值 vs 浅拷贝 `.copy()` vs 深拷贝 `deepcopy`

现在进入本章最核心的内存心智模型。假设二维列表 `a = [[1, 2], [3, 4]]` 存放了两帧双关节数据，你写了 `b = a.copy()`（或者切片拷贝 `b = a[:]`）自以为做了一份安全备份，随后修改了 `b[0].append(99)`——结果回头一看，**原列表 `a` 居然也跟着变成了 `[[1, 2, 99], [3, 4]]`！**

为什么 `.copy()` 没能挡住污染？请看内存中的引用箭头图：

```text
  1. 别名赋值 (b = a):       a ──┐
                                 ├──> 外层列表 [ 槽0 , 槽1 ] ──> 内层子列表 [1, 2] / [3, 4]
                             b ──┘    (连外层货架都是同一个！)

  2. 浅拷贝 (b = a.copy()):  a ──> 外层列表 A [ 槽0 , 槽1 ] ──┐
                                                             ├──> 共享同一个内层子列表 [1, 2]！
                             b ──> 外层列表 B [ 槽0 , 槽1 ] ──┘   (只复印了最外一层货架！)

  3. 深拷贝 (deepcopy(a)):   a ──> 外层列表 A ──> 内层子列表 A [1, 2]
                             b ──> 外层列表 B ──> 全新独立内层子列表 B [1, 2]（彻底隔离！）
```

原来，**`a.copy()` 叫做浅拷贝（Shallow Copy）**：它确实新建了一个外层列表 `B`，但往槽位里填内容时，只是把原列表槽位里的引用箭头抄了过来！如果列表里只装了数字、字符串等**不可变一层元素**（如 `[0.1, 0.2]`），浅拷贝已经百分百安全；一旦列表里嵌套了子列表或字典等**多层可变对象**，需要彻底隔离时就必须请出标准库 `copy` 模块的 **`deepcopy`**：

```python
from copy import deepcopy

orig = [[1, 2], [3, 4]]
shallow = orig.copy()
deep = deepcopy(orig)

shallow[0].append(99)  # 顺着共享箭头改了内层子列表，orig 被连坐污染！
deep[1].append(88)     # 改的是深拷贝独立克隆出的子列表，orig 毫发无损！

print("原列表 orig:", orig)      # [[1, 2, 99], [3, 4]]
print("深拷贝 deep:", deep)      # [[1, 2], [3, 4, 88]]
```

> **孪生大坑预警（切勿用 `*` 乘法初始化二维可变网格！）**：新手常写 `grid = [[0] * 3] * 3` 想建一个 3×3 零矩阵。殊不知外层的 `* 3` 把**同一个内层列表的引用复制了三遍**！执行 `grid[0][0] = 1` 后，三行的第 0 列会同时变成 `1`（`[[1, 0, 0], [1, 0, 0], [1, 0, 0]]`）！创建独立二维列表务必使用第 02 章的列表推导式：**`grid = [[0] * 3 for _ in range(3)]`**。

### 2.3 具身排雷：为什么录制的 100 步机器人历史轨迹全变成了最后一帧？

在机器人仿真循环中，原地更新当前关节数组 `q_curr` 并顺手追加进 `history` 列表，是最经典的血泪 Bug：

```python
q_curr = [0.0, 0.0]
bad_history = []
safe_history = []

for step in range(1, 4):
    q_curr[0] += 0.1               # 原地修改当前一维关节数组
    bad_history.append(q_curr)     # 错误：塞进去的全是指向同一个 q_curr 对象的标签！
    safe_history.append(q_curr.copy())  # 正确：对一维数值列表做浅拷贝拍下当下快照！

print("错误轨迹:", bad_history)   # 全被刷成了第 3 步的最终值！
print("安全轨迹:", safe_history)  # 清晰保留每一步的真实历史！
```

运行输出：

```text
错误轨迹: [[0.30000000000000004, 0.0], [0.30000000000000004, 0.0], [0.30000000000000004, 0.0]]
安全轨迹: [[0.1, 0.0], [0.2, 0.0], [0.30000000000000004, 0.0]]
```

---

## 3. `tuple`（元组）与具名元组：不可变记录与“可哈希通行证”

### 3.1 单元素逗号铁律与星号解包

元组 `tuple` 用圆括号 `(...)` 表示，用于表达**长度固定、每个位置各有明确含义**的轻量记录（如三维空间位置 `(x, y, z)`、RGB 颜色 `(255, 0, 0)`）。

写元组时有一个必考语法细节：**单个元素的元组末尾必须加一颗英文逗号 `(42,)`！** 如果只写 `(42)`，Python 会把圆括号当成普通数学运算括号，结果只是整数 `42`（`type((42))` 是 `int`，`type((42,))` 才是 `tuple`）。

此外，Python 支持带星号 `*` 的灵活解包，轻松截取序列首尾与中间段：

```python
pose_6d = (0.4, -0.2, 0.5, 0.0, 1.57, 0.0)  # (x, y, z, roll, pitch, yaw)
x, y, z, *rpy_angles = pose_6d              # 前三个各取一项，剩余全部收拢进列表 rpy_angles
print(f"位置=({x}, {y}, {z}) | 姿态列表={rpy_angles}")
```

运行输出：

```text
位置=(0.4, -0.2, 0.5) | 姿态列表=[0.0, 1.57, 0.0]
```

### 3.2 精确理解元组的“不可变”与“可哈希（Hashable）”

元组所谓的不可变，指的是**元组各个槽位绑定的箭头一旦焊死就不能再换对象**（写 `pose_6d[0] = 9.9` 会立刻报 `TypeError`）。

由此引出两个重要推论：

1. **只有当元组内部所有元素也都是不可变对象时，该元组才是“可哈希的（Hashable）”**——拥有一张珍贵的通行证，可以充当字典 `dict` 的键或放进集合 `set`！例如在二维栅格地图中，我们直接拿坐标元组 `(row, col)` 当字典键记录障碍物代价：`cost_map[(3, 5)] = 12.0`（列表 `[3, 5]` 可变，绝不能当字典键！）。
2. 如果元组某个槽位指向了一个可变列表，如 `record = ("arm", [0.1, 0.2])`，虽然不能换掉这个列表，但仍可执行 `record[1].append(0.3)` 往该列表里塞东西（且这个含可变元素的元组不再可哈希）。工程中应尽量让元组内部保持纯粹不可变。

### 3.3 `NamedTuple`：既像元组一样轻巧不可变，又能按名字读字段

当元组字段超过三个时，写 `pose[4]` 很容易数错下标。标准库 `typing.NamedTuple` 允许我们用短短几行声明一个带字段名与类型提示的**具名元组**（注：下面用到了第 07 章将系统精讲的 `class` 关键字，在此你只需将它看作一份简洁的字段清单模板）：

```python
from typing import NamedTuple


class Waypoint2D(NamedTuple):
    x_m: float
    y_m: float
    yaw_rad: float = 0.0


wp = Waypoint2D(x_m=1.5, y_m=-0.8)
# 既能用清晰的字段名 .x_m 访问，又完全保留元组的不可变性与拆包能力！
px, py, pyaw = wp
print(f"x={wp.x_m}, y={py}, yaw={pyaw}")  # x=1.5, y=-0.8, yaw=0.0
```

---

## 4. `dict`（字典）：哈希表门牌直达与 URDF 关节名安全对齐

### 4.1 底层心智模型：哈希函数算门牌，平均 `O(1)` 一步到位

字典 `dict` 用花括号 `{"键": 值}` 存储成对映射。为什么在一个装了十万个配置项的字典里查 `cfg["kp"]`，速度和只有三个键的字典一样快（平均 `O(1)`）？

因为字典底层是一张**哈希表（Hash Table）**：每当你存入一个键（如字符串 `"knee"` 或坐标元组 `(2, 4)`），Python 就调用内置哈希函数 `hash(key)` 把它瞬间算成一个固定整数门牌号，直接定位到对应的内存槽位！这也从底层解释了：**为什么字典的键必须是不可变（可哈希）对象**——假如允许可变列表当键，列表内容一改，算出的门牌号就变了，原本存进去的数据就永远找不回来了！

### 4.2 读写差异（`[]` vs `.get()`）、合并、动态视图与分组累加

掌握字典日常高频操作，最关键的是分清两种读取语义：

- **`d[key]`（严格契约读取）**：如果键不存在，当场报错 `KeyError`。适用于**“按设计契约该字段必须存在，一旦缺失说明上游出了严重 Bug 必须立刻暴露”**的场景。
- **`d.get(key, default)`（宽松兜底读取）**：如果键不存在，不报错而是温和返回 `default`（不写 `default` 时默认返回 `None`）。适用于读取可选配置项。

```python
gains = {"hip": 40.0, "knee": 60.0}

print(gains["hip"])                  # 40.0（必填键直接取）
print(gains.get("ankle", 20.0))      # 20.0（可选键缺失时返回默认刚度 20.0）

# Python 3.9+ 字典合并运算符 |（右边同名键覆盖左边，生成新字典；若原地批量更新可用 gains.update(...)）
override = {"knee": 75.0, "ankle": 25.0}
merged = gains | override
removed_kp = merged.pop("ankle", None)  # 安全弹出并返回指定键的值；若键不存在则返回默认值 None

# .keys()、.values()、.items() 返回“动态视图”：字典随后发生改动时，视图会自动同步反映最新内容！
joint_view = merged.keys()
merged["wrist"] = 12.0
print("动态键视图:", list(joint_view), "| 已弹出 ankle:", removed_kp)

# 遍历键值对首选 .items()（现代 Python 3.7+ 字典严格保持键的首次插入顺序；若需按字母序请套 sorted()）
for joint, kp_val in merged.items():
    print(f"{joint} -> kp={kp_val}", end=" | ")
print()
```

运行输出：

```text
40.0
20.0
动态键视图: ['hip', 'knee', 'wrist'] | 已弹出 ankle: 25.0
hip -> kp=40.0 | knee -> kp=75.0 | wrist -> kp=12.0 | 
```

当我们需要把一堆传感器日志按类别**自动分组追加到列表**时，除了普通字典自带的 `groups.setdefault(key, []).append(val)`（若键缺失则填入 `[]` 并返回该列表），持续分组场景下更推荐使用标准库 **`collections.defaultdict`**——传入工厂函数（如 `list` 或 `int`），遇到缺失键时自动帮你调用 `list()` 创建空列表：

```python
from collections import defaultdict

topic_groups: defaultdict[str, list[str]] = defaultdict(list)
for topic in ["/cam/rgb", "/imu/raw", "/cam/depth"]:
    sensor = topic.split("/")[1]
    topic_groups[sensor].append(topic)  # 首次遇到 'cam' 时自动新建 [] 并 append！

print(dict(topic_groups))
# 输出: {'cam': ['/cam/rgb', '/cam/depth'], 'imu': ['/imu/raw']}
```

### 4.3 具身生死线：用 `dict` 化解 Sim-to-Real 关节顺序错位炸机

在四足或人形机器人真机部署（Sim-to-Real）中，有一桩臭名昭著的事故：强化学习仿真器（如 Isaac Lab）通常按 URDF 树的**广度优先顺序**排列 12 个关节（先排四条腿的所有髋关节，再排所有大腿关节……），而底层硬件电机驱动板则按**每条腿连续编号**（左前腿 0-1-2，右前腿 3-4-5……）。

如果你直接把神经网络输出的 12 维列表按位置塞给真机电机，大腿的目标角度会直接发给小腿电机，上电瞬间机器人就会猛烈扭曲“劈叉炸机”！**最安全的工程范式，是在模块交界处一律通过 `dict` 按标准 URDF 关节名对齐重排：**

```python
# 仿真策略输出的关节名与目标弧度（按类型排列）
policy_names = ["FL_hip", "FR_hip", "FL_knee", "FR_knee"]
policy_q_rad = [0.05, -0.05, -0.80, -0.82]

# 真机 CAN 总线要求的物理通道顺序（按单腿排列！）
hardware_order = ["FL_hip", "FL_knee", "FR_hip", "FR_knee"]

# 第 1 步：打包为以关节名为键的字典（O(1) 精确语义绑定）
cmd_dict = dict(zip(policy_names, policy_q_rad, strict=True))

# 第 2 步：严格按真机硬件顺序查表导出下发数组，彻底杜绝通道错位！
motor_bus_cmd = [cmd_dict[name] for name in hardware_order]
print("安全对齐后的真机总线指令:", motor_bus_cmd)
# 输出: 安全对齐后的真机总线指令: [0.05, -0.8, -0.05, -0.82]
```

---

## 5. `set` 与 `frozenset`（集合）：唯一性公理与极速碰撞检测

### 5.1 空集合语法坑、去重与 `O(1)` 成员测试

集合 `set` 存储**无序、互不重复的可哈希元素**，底层同样基于哈希表，因此判断元素是否存在（`x in my_set`）也是闪电般的平均 **`O(1)`**！

请牢记一个高频新手语法坑：**创建空集合必须写 `set()`，绝不能写 `{}`！** 因为历史原因，`{}` 已经被空字典占用了（`type({})` 是 `dict`）。

另外，把列表转成集合 `set(items)` 可以瞬间去重，但**集合不承诺保留原来的先后顺序**；如果既想高速去重、又想严格保留每个元素**首次出现的顺序**，Python 3.7+ 最地道的技巧是借用字典键有序且唯一的性质：**`list(dict.fromkeys(items))`**：

```python
raw_topics = ["/imu", "/cam", "/imu", "/lidar", "/cam"]
ordered_unique = list(dict.fromkeys(raw_topics))
print("保序去重结果:", ordered_unique)  # ['/imu', '/cam', '/lidar']
```

### 5.2 集合增删、子集判断与具身碰撞连杆代数

集合常用修改与关系判断方法非常直观：`.add(x)` 加入单项，`.update(iterable)` 批量并入多项，**`.discard(x)` 安全删除元素**（即使元素不存在也静默无事，而 `.remove(x)` 在不存在时会报 `KeyError`），`.issubset()`（或 `<=`）判断子集，`.isdisjoint()` 判断两集合是否完全没有交集。同时，集合原生支持数学上的**并集 `|`、交集 `&`、差集 `-`、对称差 `^`**。

在机械臂或人形机器人运动规划中，物理引擎每步都会汇报当前发生接触的连杆名称。利用集合交集 `&` 与 `isdisjoint`，一行即可在微秒内揪出违规碰撞：

```python
# 本步物理引擎检测到的所有接触连杆（字面量自动去重）
active_contacts = {"left_foot", "right_foot", "forearm_link", "left_foot"}
active_contacts.add("right_foot")           # 重复添加已有元素不会产生副本
active_contacts.discard("ghost_sensor")     # 安全移除：不存在也不会报错

allowed_ground_links = {"left_foot", "right_foot"}
forbidden_links = {"head_lidar", "forearm_link", "torso_imu"}

# 交集 &：瞬间找出同时出现在“当前接触”与“禁碰黑名单”中的危险连杆
illegal_hits = active_contacts & forbidden_links
# 差集 -：找出除正常足端之外的所有意外接触
unexpected_contacts = active_contacts - allowed_ground_links

print("违规碰撞连杆:", illegal_hits)         # {'forearm_link'}
print("非足端意外接触:", unexpected_contacts)  # {'forearm_link'}
print("是否零违规碰撞:", active_contacts.isdisjoint(forbidden_links))  # False
```

如果还需要把“一对无向碰撞连杆”（如 `{"forearm", "table"}` 与 `{"table", "forearm"}` 视为同一种碰撞对）放进外层集合或充当字典键，只需使用不可变集合 **`frozenset({"forearm", "table"})`** 即可。

---

## 6. 专用容器与队列家族：`deque` 滑窗、`Counter`、`array` 与 `heapq`

### 6.1 为什么左端出队严禁用 `list.pop(0)`？`deque` 滑窗神技

假设你要维护一个先进先出（FIFO）的消息队列或传感器滑动窗口。如果你用普通列表 `q = []`，每次从右端 `q.append(new_frame)` 入队，从左端 **`q.pop(0)`** 弹出最老的一帧——随着列表变长，性能会断崖式崩塌！

看看两者的底层结构对比就全明白了：

```text
  普通列表 list.pop(0) —— 连续内存槽位，抽走第 0 项后全员被迫左移补位 (O(n)！):
  [ 帧0 | 帧1 | 帧2 | ... | 帧9999 ]  ──抽走帧0──> 后面 9999 个引用全部向左搬移一格！

  双端队列 deque.popleft() —— 双向链式分块环，直接移动头指针即可 (严格 O(1)！):
  头指针 ──> [ 帧0 | 帧1 ] <══> [ 帧2 | 帧3 ] <══> ...  ──抽走帧0──> 头指针右移一步，零搬移！
```

更妙的是，标准库 `collections.deque` 支持传入 **`maxlen=窗口长度`**！一旦装满，每当你从右端 `.append()` 塞入最新一帧观测，最左端最老的一帧就会**自动被挤出去丢弃**——无需写半行 `if len > K` 判断，天生就是**强化学习观测历史栈（Observation History Buffer）与传感器滑动均值滤波器**的完美容器：

```python
from collections import deque

# 容量固定为 3 帧的 IMU 俯仰角历史滑窗
imu_window: deque[float] = deque(maxlen=3)

for raw_pitch in [0.10, 0.14, 0.12, 0.40]:
    imu_window.append(raw_pitch)
    smooth_pitch = sum(imu_window) / len(imu_window)
    print(f"滑窗内容={list(imu_window)} -> 滑动均值={smooth_pitch:.2f} rad")
```

运行输出（注意第 4 帧 `0.40` 进来时，最老的 `0.10` 自动被挤出了窗口！）：

```text
滑窗内容=[0.1] -> 滑动均值=0.10 rad
滑窗内容=[0.1, 0.14] -> 滑动均值=0.12 rad
滑窗内容=[0.1, 0.14, 0.12] -> 滑动均值=0.12 rad
滑窗内容=[0.14, 0.12, 0.4] -> 滑动均值=0.22 rad
```

### 6.2 `Counter` 频次统计与 `array.array` 紧凑数值数组

除了 `deque` 与 `defaultdict`，标准库还提供了两件趁手的专用容器：

1. **`collections.Counter`（多重集频次计数器）**：传入任意可迭代对象即可自动统计各元素出现次数，调用 `.most_common(k)` 直接返回频次最高的前 `k` 项，甚至支持两个 `Counter` 直接相加合并统计：
2. **`array.array`（紧凑单一类型数值数组）**：普通 `list` 通用性最强，但每个元素都是独立的 Python 对象加引用指针；标准库 `array.array` 限定全员为同一种 C 基础数值类型（如类型码 `"f"` 代表 4 字节单精度浮点、`"h"` 代表 2 字节有符号短整数），直接存成紧凑连续字节块，适合不引入第三方包时的底层串口/CAN 帧收发。而到了第 15 章做多维矩阵与神经网络前处理时，支持向量化与广播的 **`NumPy ndarray`** 将全面接棒。

```python
from array import array
from collections import Counter

action_tokens = ["walk", "turn_left", "walk", "walk", "stop", "turn_left"]
freq = Counter(action_tokens)
print("高频动作 Top-2:", freq.most_common(2))

motor_currents_amp = array("f", [1.25, 1.50, 0.75])
print("紧凑浮点数组首项:", motor_currents_amp[0], "| 长度:", len(motor_currents_amp))
```

运行输出：

```text
高频动作 Top-2: [('walk', 3), ('turn_left', 2)]
紧凑浮点数组首项: 1.25 | 长度: 3
```

### 6.3 栈、队列与 `heapq` 优先队列（A* 寻路核心数据结构）

在实际算法与工程调度中，三大经典排队模型在 Python 中各有标准搭档：

1. **栈（Stack，后进先出 LIFO）**：直接用普通 `list`，只调末尾 `.append()` 入栈与 `.pop()` 出栈，均为 `O(1)`。
2. **单线程队列（Queue，先进先出 FIFO）**：一律用 `collections.deque`（右端 `.append()` 入队，左端 `.popleft()` 出队）；若在第 12 章多线程生产者-消费者之间传递传感器帧，则改用自带线程安全锁的 `queue.Queue`。
3. **优先队列（Priority Queue，谁优先级/代价最小谁先出队）**：使用标准库 **`heapq`（最小堆）**！

移动机器人做 **A*（A-Star）或 Dijkstra 栅格地图寻路**时，手里攥着几十个待探索的候选栅格，每一步都必须挑出**“综合代价值 `cost` 最小”**的那个栅格优先探索。如果每次都对列表重新 `sort()`，成本是 `O(n log n)`；而 `heapq` 在普通列表之上维护一棵最小堆，压入 `heappush` 和弹出最小项 `heappop` 都只需 **`O(log n)`**！技巧是存入 **`(代价值, 航点坐标)` 元组**（Python 比较元组时默认先比第 0 项）：

```python
import heapq

# 待探索航点堆（初始化为空列表，由 heapq 函数按堆规则维护）
open_heap: list[tuple[float, tuple[int, int]]] = []

heapq.heappush(open_heap, (4.5, (2, 3)))  # 压入 (估计总代价, (栅格行, 栅格列))
heapq.heappush(open_heap, (1.2, (0, 1)))
heapq.heappush(open_heap, (2.8, (1, 2)))

# open_heap[0] 永远是最小元素；每次 heappop 自动按代价值从小到大弹出！
while open_heap:
    cost, cell = heapq.heappop(open_heap)
    print(f"优先探索栅格 {cell}，代价值={cost}")
```

运行输出：

```text
优先探索栅格 (0, 1)，代价值=1.2
优先探索栅格 (1, 2)，代价值=2.8
优先探索栅格 (2, 3)，代价值=4.5
```

（小锦囊：`heapq` 默认只提供**最小堆**；如果你想让“得分最高”的动作优先弹出实现**最大堆**，只需在压入时把分数取负号存为 `(-score, action)`，弹出后再取反即可！）

### 6.4 概念辨析：为什么在纯 Python 里几乎不手写单链表？

数据结构课上常讲**单链表（Linked List）**：每个节点存一个值和指向下一节点的引用：

```text
  head ──> [ "base" | next ] ──> [ "shoulder" | next ] ──> [ "wrist" | None ]
```

在纯 Python 里，虽然可以用嵌套二元元组 `chain = ("base", ("shoulder", ("wrist", None)))`（或第 07 章自定义 `Node` 类）轻松模拟这种链式结构，但**日常工程中几乎绝不手写链表来替代 `list` 或 `deque`**。原因有二：第一，链表要改中间节点前通常仍需 `O(n)` 顺藤摸瓜找到它；第二，CPython 的 `list` 和 `deque` 底层是由高度优化的连续 C 内存块实现的，CPU 缓存命中率比散落在内存各处的纯 Python 链表节点快几个数量级！学习链表的核心价值，在于建立后续理解树结构（如机器人 URDF 运动学树）与图搜索的指针思维。

### 6.5 工程实战容器选型速查清单

当你在编写新模块犹豫该建什么容器时，直接按下面八条场景对号入座（简单转换可配合第 02 章的 `[...]` / `{k: v ...}` / `{...}` 推导式一步构造，复杂逻辑保持显式循环）：

- **按顺序存放、按整数下标随机读取或只在末尾增删**：选 `list`。
- **表示不可变坐标、固定字段记录，或需要充当字典的复合键**：选 `tuple`（字段多时选 `typing.NamedTuple`）。
- **通过名称/ID 快速查找配置或对齐关节通道**：选 `dict`（分组累加选 `collections.defaultdict`）。
- **快速去重、高频判断成员是否存在或计算交并差**：选 `set`（需保序去重用 `list(dict.fromkeys(seq))`）。
- **先进先出队列（FIFO）或固定长度传感器历史滑窗**：选 `collections.deque`（多线程通信选第 12 章的 `queue.Queue`）。
- **统计离散类别、事件或词元出现频次**：选 `collections.Counter`。
- **每次动态取出代价值最小（或优先级最高）的任务/航点**：选 `heapq`。
- **大规模多维浮点数矩阵与张量数值运算**：选第 15 章的 `NumPy ndarray`。

---

## 7. 最小综合演练：多传感器滑窗、关节名映射与航点优先调度

现在，我们将本章四大主力容器——**`deque(maxlen=3)` 观测滑窗滤波、`dict` 关节名安全对齐、`set` 禁碰连杆安检与 `heapq` 最小代价航点弹出**——串联成一段一次跑通的纯标准库机器人单帧决策管线：

```python
from collections import deque
import heapq

# 1. 用定长 deque 平滑最近 3 帧激光前方距离读数 (O(1) 入队并自动淘汰旧帧)
dist_history: deque[float] = deque([1.20, 1.15, 1.18], maxlen=3)
dist_history.append(1.07)  # 最老的 1.20 自动滑出，保留 [1.15, 1.18, 1.07]
filtered_dist_m = sum(dist_history) / len(dist_history)

# 2. 用 set 交集在 O(1) 时间内排查是否存在违规碰撞连杆
current_contacts = {"FL_foot", "RR_foot"}
forbidden_contacts = {"base_chassis", "lidar_dome", "arm_wrist"}
is_collision_free = len(current_contacts & forbidden_contacts) == 0

# 3. 用 heapq 最小堆从候选局部航点中弹出代价值最低的最优航点
candidate_goals: list[tuple[float, tuple[float, float]]] = []
for cost, xy in [(3.4, (0.5, 0.8)), (1.1, (0.8, 0.0)), (2.5, (0.6, -0.4))]:
    heapq.heappush(candidate_goals, (cost, xy))
best_cost, best_xy = heapq.heappop(candidate_goals)

# 4. 用 dict 将策略输出的具名关节角按真机硬件顺序安全重排
policy_out = {"FR_calf": -1.5, "FL_hip": 0.1, "FR_hip": -0.1, "FL_calf": -1.4}
hw_channels = ["FL_hip", "FL_calf", "FR_hip", "FR_calf"]
aligned_cmd = [policy_out[ch] for ch in hw_channels]

print(f"滤波后净空={filtered_dist_m:.2f} m | 无违规碰撞={is_collision_free}")
print(f"选中最优航点={best_xy} (代价={best_cost})")
print(f"真机对齐指令={aligned_cmd}")
```

运行这段脚本，终端输出如下：

```text
滤波后净空=1.13 m | 无违规碰撞=True
选中最优航点=(0.8, 0.0) (代价=1.1)
真机对齐指令=[0.1, -1.4, -0.1, -1.5]
```

仅仅三十行代码，每一种数据操作都精准落在了复杂度最优、物理语义最防呆的容器之上——这就是扎实掌握数据结构带给具身工程师的底气！

---

## 8. 具身连接点：从本章通往机器人技术栈

本章建立的容器模型与复杂度意识，是通往底层算法与机器人核心框架的枢纽：

- **算法复杂度与图搜索深化**：本章的哈希表直觉与 `heapq` 最小堆，将在 [数据结构与算法](../cs-foundations/04-数据结构与算法.md) 中正式扩展为完整的 Dijkstra、A* 与 RRT 运动规划算法。
- **从 Python 列表到多维连续张量**：当一维关节列表扩展为百万像素图像与批量并行仿真状态时，[15 · NumPy、pandas、可视化与统计](./15-Data-Science.md) 将揭示为什么 `NumPy` 视图切片（View）与本章浅拷贝一脉相承。
- **URDF 连杆树与关节名字典对齐**：本章 4.3 节的关节名重排防护，是 [机器人运动学描述（URDF/MJCF）、刚体动力学与数值积分](../embodied-core/04-Rigid-Body-Dynamics-and-URDF-MJCF.md) 与真机 Sim-to-Real 部署的强制安全规范。
- **强化学习观测历史栈（Frame Stacking）**：本章的 `deque(maxlen=K)` 正是 [强化学习运动控制：PPO、AMP 与奖励工程艺术](../embodied-core/12-RL-Locomotion-PPO-RMA-and-AMP.md) 中让盲视四足机器人通过最近 `K` 帧本体感觉历史隐式估计地形与接触力的标准实现手段。

---

## 9. 常见误区

- **把 `scores = scores.sort()` 当成获取排序列表**：`list.sort()` 是原地排序，返回值永远是 `None`，赋值后会把原列表彻底弄丢！需要返回新列表请用 `sorted(scores)`。
- **误以为 `b = a.copy()` 能隔离嵌套子列表修改**：浅拷贝只复制最外层容器，内层可变对象依然共享引用；隔离多层嵌套可变结构需使用 `copy.deepcopy()`。
- **用 `[[0] * cols] * rows` 创建二维矩阵**：外层乘法复制的是同一个内层列表的引用，改一格会整列同步变；正确写法是 `[[0] * cols for _ in range(rows)]`。
- **写 `{}` 以为创建了空集合，或写 `(42)` 以为创建了单元素元组**：`{}` 是空字典，空集合必须写 `set()`；单元素元组末尾必须加逗号 `(42,)`。
- **拿普通 `list` 频繁执行 `pop(0)` 当队列用**：每次头部弹出都会引发后续所有元素左移（`O(n)`），数据量大时严重拖慢控制周期；双端出入队一律用 `collections.deque`。
- **在大列表上高频执行 `x in my_list` 查重**：列表成员查询是 `O(n)` 挨个扫描，应转为 `set` 利用平均 `O(1)` 哈希查找。

---

## 小结

- 按**访问模式与时间复杂度**选容器：有序动态序列用 `list`；不可变定长记录（及复合字典键）用 `tuple` / `NamedTuple`；键值映射用 `dict`（平均 `O(1)`）；唯一值去重与交并差代数用 `set`（平均 `O(1)`）。
- 牢记引用语义：**赋值不复制对象，浅拷贝 `.copy()` 只复制最外层壳，深拷贝 `copy.deepcopy` 才递归克隆全部可变内层**；循环录制历史轨迹时务必先拷贝快照再入列。
- 读取字典时，契约必填字段用 `d[k]` 及时暴露错误，可选字段用 `d.get(k, default)` 平稳兜底；跨仿真与真机传递关节指令务必按关节名字典对齐。
- 队列（FIFO）与定长观测滑窗首选 **`collections.deque`**（`popleft` 与 `maxlen` 均为 `O(1)`）；按最小代价优先调度的寻路队列首选 **`heapq`**（`O(log n)`）。

---

## 练习与参考答案

1. **为什么在滑动窗口中用 `queue = []` 配合 `queue.pop(0)` 会随着窗口增大变慢，而 `collections.deque` 的 `popleft()` 不会？如果要保留最近 5 帧传感器读数最简洁的写法是什么？**
   - **参考答案**：`list` 底层是连续引用数组，`pop(0)` 删除首元素后必须把后面全部 `n - 1` 个元素向左搬移一格，时间复杂度为 `O(n)`；`deque` 底层是双向链式分块结构，两端增删只需移动指针，复杂度恒为 `O(1)`。保留最近 5 帧直接初始化 `window = deque(maxlen=5)`，每次 `.append()` 新帧即可自动挤出最老帧。
2. **执行 `a = [[10], [20]]; b = a.copy(); b[0][0] = 99; b.append([30])` 后，`a` 的值是多少？为什么两次修改对 `a` 的影响不同？**
   - **参考答案**：`a` 的值是 `[[99], [20]]`。因为 `a.copy()` 是浅拷贝：`a` 和 `b` 是两个独立的外层列表，所以 `b.append([30])` 只往外层列表 `b` 末尾加了一格，不影响 `a`；但 `a[0]` 与 `b[0]` 仍指向内存中同一个内层子列表 `[10]`，因此修改 `b[0][0] = 99` 会直接反映在 `a[0]` 中。
3. **现有一份带重复项的话题列表 `topics = ["/imu", "/cam", "/imu", "/lidar", "/cam"]`，如果不在乎顺序如何最快去重？如果必须严格保留首次出现的顺序 `["/imu", "/cam", "/lidar"]` 又该怎么写？**
   - **参考答案**：不在乎顺序直接转集合 `set(topics)`；需要严格保留首次出现顺序时，利用 Python 3.7+ 字典保持插入顺序且键唯一的特性，写 `list(dict.fromkeys(topics))` 最简洁高效（时间复杂度仍为平均 `O(n)`）。
4. **为什么二维栅格坐标可以用元组 `(3, 5)` 当作字典 `cost_map` 的键，而不能用列表 `[3, 5]`？什么情况下元组也不能当字典的键？**
   - **参考答案**：字典底层依赖哈希值 `hash(key)` 定位槽位，要求键生命周期内哈希值绝对不变（可哈希）。列表可变，不可哈希；整数元组 `(3, 5)` 完全不可变，可哈希。但如果元组内部包含了可变对象（如 `(3, [5, 6])`），它同样不可哈希，也不能当字典键。

---

## 参考与来源

- [Python 官方教程 — Data Structures (`list`, `tuple`, `set`, `dict`)](https://docs.python.org/3/tutorial/datastructures.html)
- [Python 官方标准库 — `collections` 容器数据类型 (`deque`, `defaultdict`, `Counter`)](https://docs.python.org/3/library/collections.html)
- [Python 官方标准库 — `heapq` 堆队列算法](https://docs.python.org/3/library/heapq.html)
- [Python 官方标准库 — `copy` 浅层与深层拷贝操作](https://docs.python.org/3/library/copy.html)
- [Python Wiki — TimeComplexity（CPython 内置容器时间复杂度参考）](https://wiki.python.org/moin/TimeComplexity)
