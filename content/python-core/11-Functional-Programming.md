# 11 · 函数式编程与无副作用数据流

> **学习目标**：破除“函数式编程等于满屏 `lambda`”的刻板印象，从零掌握一等函数与高阶函数、`operator` 提取器、纯函数两大公理与“纯计算内核 + 命令式外壳”架构、不可变状态更新模式、`map`/`filter`/`reduce` 与推导式的工程取舍、`functools` 核心工具箱（`partial`、`cache`/`lru_cache`、`singledispatch`）以及异常隔离的事件回调模型；理解现代 GPU 可微物理仿真（MuJoCo MJX / JAX）为何强制依赖纯函数，并亲手搭建模块化的强化学习奖励函数流水线。

> **前置建议**：建议先掌握函数定义、闭包与装饰器基础，以及迭代器协议概念，可参考[03 · 函数、参数、装饰器与生成器](./03-Functions.md)与[10 · 迭代器、上下文管理器、描述符与元类](./10-Advanced-Features.md)。

---

## 1. 认知破冰：从“沾满油污的搅拌机”到“精密光学透镜组”

### 1.1 函数式编程到底在解决什么痛点？

许多初学者第一次听说**函数式编程（Functional Programming, FP）**时，脑海里往往浮现出把十行清晰循环硬塞进一行嵌套 `lambda` 的晦涩代码，进而疑惑：*“我用普通的变量和 `for` 循环什么都能写出来，为什么要自讨苦吃学函数式？”*

这是一个普遍的误解。Python 是一门多范式语言，它并不要求你像纯函数式语言（如 Haskell）那样彻底禁绝变量修改；在 Python 工程中引入函数式思想的真正核心，绝不是炫耀语法糖，而是**消除隐式共享状态与暗箱副作用，让数据变换像清澈的水流穿过透明管道一样可预测、可组合、可独立测试**。

不妨借用实验科学中的一个认知对比来直观感受两者的差异：

- **沾满隔夜残渣的厨房搅拌机（隐式状态与副作用耦合）**：假设一台搅拌机内壁残留着昨天打碎的大蒜，且运转时还会顺手改动厨房墙上的总电表开关。今天你倒进一杯纯牛奶，流出来的味道取决于**之前谁用过它、按什么顺序用过它**。想测试它的刀片转速？你必须先把整间厨房的电路和机身彻底拆洗重置。
- **精密光学平台上的透镜组（无副作用纯数据流）**：一束激光依次穿过准直镜、滤光片与聚焦镜。每一片透镜只根据确定的物理折射率改变入射光束的形态并射出新光束，**透镜玻璃内部绝不残留上一束激光的任何痕迹**。你可以随时拆下其中任意一片透镜单独检测，给它相同的入射角，永远得到分毫不差的出射角。

当软件规模从几十行脚本膨胀到上万行的机器人控制系统时，“光学透镜式”的函数设计能让你彻底告别“改了 A 模块的日志，B 模块的电机突然抽搐”的灵异 Bug。

### 1.2 具身视角：为什么新一代 GPU 物理仿真器强制要求“函数式”？

如果你翻开近两年具身智能领域的明星框架源码——无论是 Google DeepMind 的 **MuJoCo MJX**，还是基于 **JAX** 的强化学习训练器（Brax、Playground）——你会惊讶地发现：它们明令禁止在物理步进函数里写 `robot.qpos[0] += 0.01` 这样的原地修改，要求所有动力学演进必须写成严格的 `next_state = step(state, action)`！

原因直指现代算力底座的命脉：要在单张 GPU 上同时并行推演 **10,000 台四足机器人**并对物理接触力自动求导，编译器（XLA）必须把你的 Python 函数追踪成一张纯粹的数学有向无环图（DAG）。一旦函数内部偷偷涂改外部列表或原地覆写内存，数学因果链就会当场断裂。学透本章的函数式内核，你不仅能写出极其干净的 Python 工程代码，更相当于提前拿到了通往现代大规模并行仿真器的入场券。

---

## 2. 一等函数与高阶函数：把“动作”当成数据传递

### 2.1 零基础复盘：什么叫“函数是一等公民”？

在 Python 中，用 `def` 定义的函数与整数 `42`、字符串 `"base_link"` 地位完全平等——它们都是实实在在存活于内存中的对象（类型为 `function`），这被称为**一等函数（First-Class Functions）**。

对零基础学习者而言，最关键的一步是分清**“函数对象本身（不加括号）”**与**“调用函数拿结果（加括号）”**。一等函数具体具备四项超能力：

```python
def clamp_unit(x: float) -> float:
    """将输入数值裁剪到 [-1.0, 1.0] 区间。"""
    return max(-1.0, min(1.0, x))


# 1. 赋值给新变量名：注意右边不加 ()！这是给同一个函数对象贴上新标签
limiter = clamp_unit
print(limiter(2.5))  # 1.0

# 2. 存入字典或列表容器：构建干净的“指令路由表”，告别冗长的 if-elif
COMMANDS = {
    "abs": abs,
    "clamp": clamp_unit,
}
print(COMMANDS["clamp"](-3.2))  # -1.0


# 3. 作为参数传给另一个函数：把“怎么加工数据”的策略交由外部注入
def apply_to_joints(angles: list[float], transform) -> list[float]:
    return [transform(q) for q in angles]


print(apply_to_joints([-1.8, 0.4, 2.1], clamp_unit))  # [-1.0, 0.4, 1.0]
```

第 4 项能力则是**将函数作为返回值产出**（如第 03 章学过的闭包工厂与装饰器）。凡是满足“接收函数作为参数”或“返回新函数作为结果”其中任意一条的函数，就统称为**高阶函数（Higher-Order Function）**。

### 2.2 内置高阶函数与 `operator` 模块：告别啰嗦的提取 `lambda`

Python 日常出镜率最高的高阶函数，莫过于内置的 `sorted()`、`min()` 与 `max()`。它们都接收一个关键字参数 `key`，允许你传入一个单参数函数——Python 会对每个元素先调一次 `key(elem)` 算出“排序依据分值”，再按分值高低排列原元素（**原序列本身不会被改动**）：

```python
servos = [
    {"name": "shoulder", "temp_c": 52.0, "fault": 0},
    {"name": "wrist", "temp_c": 41.5, "fault": 1},
    {"name": "elbow", "temp_c": 68.2, "fault": 0},
]

# 用匿名函数 lambda 提取字典里的温度字段作为比较依据
hottest = max(servos, key=lambda s: s["temp_c"])
print(hottest["name"])  # elbow
```

这里用到了匿名函数语法 `lambda 参数: 单个返回值表达式`。`lambda` 写临时小公式很顺手，但当代码里到处都是 `lambda x: x["temp_c"]`、`lambda x: x[1]` 或 `lambda obj: obj.pose.z` 时，标点噪音会明显拉低可读性。

为此，Python 标准库专门提供了 **`operator` 模块**，把下标读取、属性读取和算术运算符都封装成了高性能的现成函数（底层直接由 C 语言实现，省去了 Python 层的栈帧开销）：

- **`itemgetter(k)`**：生成一个自动执行 `obj[k]` 的提取函数，传入多个键 `itemgetter(k1, k2)` 还能直接产出元组实现多级排序；
- **`attrgetter("a.b")`**：生成一个按点号路径自动读取对象属性（支持嵌套属性！）的提取函数；
- **`methodcaller("strip", "/")`**：生成一个自动调用对象指定方法的函数。

```python
from dataclasses import dataclass
from operator import attrgetter, itemgetter

# 1. 多级字典排序：先按故障标志 fault 升序，故障相同时再按温度 temp_c 升序排列
by_fault_then_temp = sorted(servos, key=itemgetter("fault", "temp_c"))
print([s["name"] for s in by_fault_then_temp])  # ['shoulder', 'elbow', 'wrist']


# 2. 嵌套对象属性提取：attrgetter 支持直接穿透点号层级
@dataclass(frozen=True)
class Vec3:
    x: float
    y: float
    z: float


@dataclass(frozen=True)
class Waypoint:
    label: str
    pos: Vec3


path = [Waypoint("A", Vec3(0, 0, 0.8)), Waypoint("B", Vec3(0, 0, 0.2))]
lowest_wp = min(path, key=attrgetter("pos.z"))
print(lowest_wp.label)  # B
```

---

## 3. 纯函数两大公理与“纯核薄壳”工程架构

### 3.1 严格定义：什么样的函数才配叫“纯函数”？

在计算机科学中，一个函数被称为**纯函数（Pure Function）**，必须同时死守以下两条公理：

1. **公理一：确定性（Determinism / 引用透明性）**——只要传入相同的输入参数，无论在何时、何地、调用多少万次，永远返回分毫不差的相同输出。这意味着函数内部**绝不暗中读取易变的外部状态**（如全局变量、当前系统时钟 `time.time()`、未显式传入状态的随机数生成器或硬件寄存器）。
2. **公理二：无外部可观测副作用（No Observable Side Effects）**——函数在计算过程中，除了通过 `return` 吐出结果外，**绝不改动外部世界的任何一草一木**。它不通过 `global` 修改外部变量，不原地篡改调用者传进来的可变列表或字典，也不直接打印屏幕、写磁盘文件、发数据库请求或驱动电机。

> **澄清一个初学误区**：“纯函数里能不能定义局部变量并在循环里做 `total += x`？”**完全可以！**只要 `total` 是诞生在函数内部的局部变量，外界根本看不见它的变化，函数依然是 100% 纯净的。纯函数禁止的是**跨越函数边界的外部状态泄漏**。

让我们通过一段传感器均值滤波代码，亲眼看看“非纯函数”是如何埋雷的：

```python
# 反面教材：依赖外部可变列表且原地涂改调用方输入（非纯函数！）
_history_bias = 0.0


def dirty_calibrate(readings: list[float], offset: float) -> list[float]:
    global _history_bias
    _history_bias += 0.1  # 暗箱状态：每调一次结果都在悄悄漂移！
    for i in range(len(readings)):
        readings[i] = round(readings[i] - offset + _history_bias, 3)  # 原地毁掉输入列表！
    return readings


raw = [1.0, 2.0]
print(dirty_calibrate(raw, 0.5))  # [0.6, 1.6]
print(dirty_calibrate(raw, 0.5))  # [0.3, 1.3] —— 完全相同的调用代码，输出变了，连原列表 raw 也面目全非！
```

把它重构为**纯函数**只需两步：把所有依赖项显式列在参数表里，并构造全新的返回序列：

```python
# 正面示范：100% 纯函数——无隐藏记忆，不碰原输入
def pure_calibrate(
    readings: list[float], offset: float, bias: float
) -> tuple[float, ...]:
    return tuple(round(r - offset + bias, 3) for r in readings)


raw_safe = [1.0, 2.0]
print(pure_calibrate(raw_safe, 0.5, 0.1))  # (0.6, 1.6)
print(pure_calibrate(raw_safe, 0.5, 0.1))  # (0.6, 1.6) —— 调一万次都恒定不变
print(raw_safe)  # [1.0, 2.0] —— 原始数据完好如初！
```

### 3.2 黄金软件架构：函数式内核，命令式外壳

看到这里你一定会问：*“真实的机器人终归要读摄像头、写日志文件、往串口发控制帧，这些全都是副作用！如果全写成纯函数，程序怎么跟真实世界打交道？”*

软件工程大师 Gary Bernhardt 提出了著名的 **“Functional Core, Imperative Shell（函数式纯计算内核，命令式薄外壳）”** 架构模式。请记住：**副作用不是错误，但副作用必须被驱赶到系统的最外层边界！**

- **中间的“蛋黄”（Functional Core，占 80% 业务逻辑）**：全部由纯函数和不可变数据结构组成——包括坐标系变换、关节限幅规划、异常阈值判定、奖励计算。这里没有任何网络、文件或硬件依赖，单元测试时无需搭建仿真器，直接传入几个元组就能在 1 毫秒内跑完上百个边界用例。
- **最外层的“蛋壳”（Imperative Shell，占 20% 胶水代码）**：薄薄一层主循环，只干三件脏活——① 从传感器/数据库读取原始数据（I/O 输入）；② 调用中间的纯函数内核拿到决策结果（纯计算）；③ 把决策结果发往电机驱动器或写入日志（I/O 输出）。

---

## 4. 不可变数据更新模式与 GPU 可微仿真桥梁

### 4.1 非破坏性更新：字典并集、冻结数据类与元组深浅陷阱

在函数式数据流中，当机器人的状态从第 $t$ 步演进到第 $t+1$ 步时，我们不去原地涂改旧状态对象，而是**以旧状态为蓝本派生出一份带新字段值的快照（Snapshot）**。Python 提供了三种极其实用的标准写法：

1. **字典解包或并集运算符（`|`）**：利用 `{**old_dict, "key": new_val}` 或 Python 3.9+ 的 `old_dict | {"key": new_val}` 创建浅拷贝新字典；
2. **`@dataclass(frozen=True)` + `dataclasses.replace()`**：冻结数据类一旦创建，任何 `state.step = 2` 的原地赋值都会立即抛出 `FrozenInstanceError`，需要更新字段时调用标准库 `replace(state, step=state.step + 1)` 优雅产出新实例；
3. **`tuple` 与 `typing.NamedTuple`**：天然不可变且极其轻量，可直接充当字典键或缓存键。

```python
from dataclasses import dataclass, replace

# 方式 A：字典非破坏性更新（原字典 state_t0 保持不变，天然支持历史回放！）
state_t0 = {"step": 0, "q_rad": 0.0, "armed": False}
state_t1 = {**state_t0, "step": state_t0["step"] + 1, "armed": True}
print(state_t0["step"], state_t1["step"])  # 0 1


# 方式 B：冻结数据类配合 replace 派生新快照
@dataclass(frozen=True)
class JointSnapshot:
    step: int
    positions: tuple[float, ...]


snap0 = JointSnapshot(step=0, positions=(0.0, -0.5))
snap1 = replace(snap0, step=snap0.step + 1, positions=(0.1, -0.4))
print(snap0, "->", snap1)
```

> **警惕 `tuple` 的“浅层不可变”陷阱**：说 `tuple` 不可变，仅指**元组各个槽位存放的对象引用地址不能被替换**。如果槽位里装了一个可变列表，如 `bad_snap = (0, [0.1, 0.2])`，执行 `bad_snap[1].append(0.3)` 不仅不会报错，还会把元组内部数据悄悄改掉，且该元组甚至无法被 `hash()`（报 `TypeError: unhashable type: 'list'`）！因此，构造真正不可变快照时，内部嵌套容器也应统一使用 `tuple` 或 `frozenset`。

### 4.2 工程拷贝边界：不教条排斥局部可变性

非破坏性更新让代码极易推理，但工程师必须算清内存账：对于仅有十几个字段的控制状态字典或三维姿态，每次新建对象的耗时在百纳秒级，完全可以忽略；但如果面对一张分辨率 `1080x1920x3`（约 6 MB）的相机图像数组，每毫秒都全量复制一份，CPU 内存带宽瞬间就会被拖垮。

因此在常规 Python 与 NumPy 工程中，正确的准则是**“明确数据所有权与可变性边界”**：

- 控制配置、事件消息、小型状态树：坚定采用不可变对象与非破坏性更新；
- 大型紧凑数值缓冲区（`bytearray`、`numpy.ndarray`）：允许在明确受控的模块内部就地复用预分配内存（In-place Buffer Reuse），或在跨模块传递时将视图设为只读（如 `arr.flags.writeable = False`），防止下游误改。

### 4.3 具身重磅桥梁：MuJoCo MJX / JAX 为什么非“纯函数”不可？

让我们回到开篇留下的悬念。在经典 CPU 物理引擎 MuJoCo 中，步进函数 `mj_step(model, data)` 是典型的命令式风格——它直接原地改写 `data.qpos` 与 `data.qvel` 内存块。然而到了 GPU 时代的 **MuJoCo MJX（基于 Google JAX）**，物理步进接口彻底变成了纯函数形态：

```python
# MJX / JAX 范式示意（概念展示：输入旧状态，返回全新状态，严禁原地修改）
# mjx_data_next = jax.jit(mjx.step)(mjx_model, mjx_data)
# batched_step  = jax.vmap(mjx.step, in_axes=(None, 0))  # 一行代码并行推演 10,000 台机器人！
```

为什么必须这样做？因为 JAX 的三大核心魔法全建立在**纯函数公理**之上：

1. **`jax.jit`（即时静态图编译）**：JAX 在首次运行函数时，会传入特殊的“符号追踪器（Tracer）”代替真实数值，把整套运算录制成固定计算图交给 GPU 执行。如果你的函数里依赖外部全局变量，该变量只会在首次编译时被死死“焊”进图里，后续再怎么改全局变量，GPU 全然不知！
2. **`jax.vmap`（自动批处理向量化）**：当你写好单台机器人的纯函数 `step(state, action)`，`vmap` 能自动把标量维度扩展成 `10000` 维批次并行计算；若有外部共享列表原地写入，一万台机器人就会在同一个内存槽位上发生灾难性踩踏。
3. **编译器级零拷贝优化（Buffer Donation）**：你可能会担心“每次 `return new_state` 岂不是要在 GPU 显存里疯狂拷贝大数组？”妙处就在这里——正因为你的 Python 代码严守了纯函数契约，底层的 XLA 编译器能够百分百确认旧 `state` 之后不再被使用，从而在底层汇编层面**自动将旧显存原地复写给新状态**！**你在高层享受纯函数的数学优雅与可微性，编译器在底层替你白拿原地修改的极致速度。**

---

## 5. `map`、`filter`、`reduce` 与推导式的可读性取舍

### 5.1 惰性迭代器：`map` 与 `filter` 的脾气

Python 内置了两个经典的函数式序列变换工具：

- **`map(func, iterable, ...)`**：把函数 `func` 依次作用到可迭代对象的每个元素上；
- **`filter(predicate, iterable)`**：用返回布尔值的判断函数 `predicate` 筛出结果为真的元素（若传入 `None`，则自动滤除一切假值元素）。

初学者最容易踩的坑是：**在 Python 3 中，`map` 和 `filter` 返回的不是列表，而是“一次性惰性迭代器（Iterator）”！**

```python
raw_tokens = ["0.15", "-0.40", "1.05"]

# 传入现成内置函数 float，map 显得极其干脆利落
lazy_angles = map(float, raw_tokens)
print(next(lazy_angles))  # 0.15 —— 按需算出第 1 个值
print(list(lazy_angles))  # [-0.4, 1.05] —— 消费掉剩余的 2 个值
print(list(lazy_angles))  # [] —— 注意！迭代器已耗尽，再转 list 就是空的！
```

**Python 社区的可读性共识（Guido van Rossum 亲自倡导）**：

- 当手头**已有现成的具名函数**（如 `map(float, tokens)`、`map(str.strip, lines)`），`map` 简洁优雅；
- 一旦需要临时写 `lambda`（如 `list(map(lambda x: x * 2, filter(lambda x: x > 0, nums)))`），请毫不犹豫改用**列表推导式** `[x * 2 for x in nums if x > 0]` 或惰性**生成器表达式** `(x * 2 for x in nums if x > 0)`——括号更少、从左到右一气呵成，任何 Python 开发者都能一眼读懂。

### 5.2 `functools.reduce`：滚雪球归约与内置聚合正道

`functools.reduce(func, iterable[, initializer])` 接收一个**双参数函数** `func(acc, item)`，从左到右把序列里的元素像滚雪球一样两两合并成单个累积结果：

```python
from functools import reduce
import math

factors = [0.9, 0.8, 0.5]

# 工作过程拆解：初始值 1.0 -> (1.0 * 0.9) -> (0.9 * 0.8) -> (0.72 * 0.5) = 0.36
discount_chain = reduce(lambda acc, x: acc * x, factors, 1.0)
print(round(discount_chain, 4))  # 0.36

# 更地道的现代标准库写法：求乘积直接用 math.prod！
print(round(math.prod(factors), 4))  # 0.36
```

关于 `reduce`，请牢记两条工程铁律：

1. **绝不用 `reduce` 重复发明内置聚合轮子**：求和一律用 `sum(xs)`，求乘积用 `math.prod(xs)`，取极值用 `min(xs)` / `max(xs)`，判断全满足或存在满足用 `all(xs)` / `any(xs)`。内置函数不仅名字自解释，底层 C 循环还比 `reduce + lambda` 快数倍。
2. **使用 `reduce` 时永远显式传入第 3 个参数 `initializer`（初始值）**：如果不传初始值且恰好遇到空列表 `[]`，`reduce` 会当场崩溃抛出 `TypeError: reduce() of empty iterable with no initial value`；而传入初始值（如单位矩阵或初始数据对象）则能安全兜底返回初始值。`reduce` 真正发光的舞台，是**连续串联多个变换函数**或**依次左乘一整条运动学连杆的齐次变换矩阵 $T_{\text{world}} = T_1 T_2 \cdots T_n$**。

---

## 6. `functools` 与 `itertools` 进阶工具箱

### 6.1 `functools.partial`：拧紧部分旋钮，派生专用函数

在工程中，我们经常写好一个包含四五个配置参数的通用算法函数，但下游接口（如多线程 `map`、传感器回调或优化器接口）只接受**单参数函数**。如果每次都套一层 `def wrapper(x): ...` 太啰嗦，用 `lambda` 在循环里创建又容易踩第 03 章讲过的“闭包晚绑定全部变成最后一个值”的大坑。

此时，`functools.partial(func, *args, **keywords)` 是最优雅的解法——它像在调音台上把某几个旋钮用胶带固定住，直接派生出一个参数更少的**偏函数对象（Partial Object）**：

```python
from functools import partial


def pd_torque(
    error_rad: float, error_vel: float, *, kp: float, kd: float
) -> float:
    """通用 PD 控制器纯函数：tau = kp * e + kd * de。"""
    return round(kp * error_rad + kd * error_vel, 4)


# 为膝关节（大刚度）和腕关节（柔顺小刚度）分别固定增益参数，派生专用控制器
knee_pd = partial(pd_torque, kp=80.0, kd=2.0)
wrist_pd = partial(pd_torque, kp=12.0, kd=0.5)

print(knee_pd(0.1, -0.5))   # 7.0  (80*0.1 + 2*-0.5)
print(wrist_pd(0.1, -0.5))  # 0.95 (12*0.1 + 0.5*-0.5)

# partial 对象自带清晰的自省元数据，调试排错一目了然
print(knee_pd.func.__name__, knee_pd.keywords)  # pd_torque {'kp': 80.0, 'kd': 2.0}
```

### 6.2 显式数据管道组合（Pipeline）

有了 `partial` 与 `reduce`，我们可以用短短四行代码写出一个从左到右顺序流淌的 **`pipe()` 管道辅助器**，让多步纯函数变换像 Unix 管道 `|` 一样清晰可读，免去 `step3(step2(step1(x)))` 从里往外倒着读括号的别扭：

```python
from functools import partial, reduce


def pipe(data, *steps):
    """将数据按从左到右顺序依次穿过每一个纯函数步骤。"""
    return reduce(lambda val, fn: fn(val), steps, data)


raw_line = "  0.5, -2.0, 0.8  "
cleaned = pipe(
    raw_line,
    str.strip,
    partial(str.split, sep=","),
    lambda parts: tuple(max(-1.0, min(1.0, float(p))) for p in parts),
)
print(cleaned)  # (0.5, -1.0, 0.8)
```

> **工程边界提醒**：3～5 步以内的紧凑纯数据清洗用 `pipe` 非常舒爽；但如果一条业务链路包含复杂的分支判断、超时重试和分步日志打点，请老老实实用具名的中间变量分步书写——**代码是写给凌晨两点排查故障的同事看的，可观测性永远高于炫技式的单行嵌套。**

### 6.3 `functools.cache` 与 `lru_cache`：纯函数的专属加速特权

当一个纯函数计算开销昂贵（如解析复杂的机器人 URDF 连杆树或递归动态规划），且经常被传入重复的参数调用时，只需在它头顶加上 `@functools.cache`（无上限全量记忆，Python 3.9+）或 `@functools.lru_cache(maxsize=128)`（只保留最近最少淘汰的 `128` 组结果，防止内存无限增长），Python 就会自动把 `(参数元组) -> 返回值` 缓存进内部字典：

```python
from functools import lru_cache


@lru_cache(maxsize=64)
def fk_2link_x(l1: float, l2: float, q1: float, q2: float) -> float:
    """平面二连杆正运动学末端 X 坐标（纯函数，适合缓存重复配置查询）。"""
    import math
    return round(l1 * math.cos(q1) + l2 * math.cos(q1 + q2), 4)


print(fk_2link_x(0.5, 0.4, 0.0, 0.0))  # 0.9（首次真算，misses=1）
print(fk_2link_x(0.5, 0.4, 0.0, 0.0))  # 0.9（直接命中字典缓存，hits=1！）
print(fk_2link_x.cache_info())
# CacheInfo(hits=1, misses=1, maxsize=64, currsize=1)
```

使用缓存必须死守**两条安全红线**：

1. **所有传入参数必须是可哈希（Hashable）的不可变类型**：传入 `tuple`、`str`、`int`、`float` 没问题；一旦传入可变 `list` 或 `dict`，会立即报 `TypeError: unhashable type`。
2. **血泪具身铁律——严禁缓存依赖硬件传感器、时间或外部易变状态的非纯函数！** 试想你为了“省时间”给 `read_front_lidar_dist(sector_id=0)` 加上了 `@cache`：机器人开机第一秒前方 `3.0` 米空无一物，这个 `3.0` 就被永久锁进了缓存字典；两秒后前方走来一位行人，控制器再次调用 `read_front_lidar_dist(0)`，它根本不会去读硬件串口，而是秒回缓存里的 `3.0` 米幻觉，直接酿成碰撞事故！

### 6.4 `functools.singledispatch` 与 `itertools` 速览

当你想写一个通用处理函数（如把不同种类的传感器消息转成统一文本摘要），传统写法往往是一长串脆弱的 `if isinstance(x, float): ... elif isinstance(x, tuple): ...`。借助 **`@singledispatch`（单分派泛型函数）**，你可以像搭积木一样按**第一个参数的类型**模块化注册专属分支，新增类型时完全不用拆改原函数：

```python
from functools import singledispatch


@singledispatch
def format_payload(data) -> str:
    """兜底默认实现：处理未专门注册的其他类型。"""
    return f"RAW<{type(data).__name__}>:{data}"


@format_payload.register(float)
def _(data: float) -> str:
    return f"SCALAR:{data:+.3f}"


@format_payload.register(tuple)
def _(data: tuple) -> str:
    return "VEC[" + ", ".join(f"{v:.2f}" for v in data) + "]"


print(format_payload(1.236))         # SCALAR:+1.236
print(format_payload((0.1, -0.2)))   # VEC[0.10, -0.20]
print(format_payload("ESTOP"))       # RAW<str>:ESTOP
```

此外，处理惰性传感器数据流时，别忘了与 `functools` 堪称黄金搭档的标准库 **`itertools`**（第 10 章已铺垫迭代器基础）：

- **`itertools.pairwise(seq)`**（Python 3.10+）：把轨迹 `[q0, q1, q2, q3]` 惰性配对成相邻帧 `(q0, q1), (q1, q2), (q2, q3)`，算有限差分速度 `(q_next - q_curr) / dt` 一行搞定！
- **`itertools.accumulate(seq)`**：惰性算出前缀累积和（如将每步位移增量还原为累计里程）；
- **`itertools.islice(stream, n)`** 与 **`itertools.chain(s1, s2)`**：无需切片拷贝列表即可截取流的前 `n` 帧或无缝拼接多段演示轨迹。

---

## 7. 一等函数回调、事件订阅与异常隔离

在机器人中间件（如 ROS 2 话题订阅）与交互界面中，一等函数最经典的应用就是**发布—订阅回调模型（Publish-Subscribe Callbacks）**：“调用方只管注册一个函数进去，等未来某个传感器事件发生时，框架自动回过头来调用它（Callback）”。

但初学者手写回调系统时极易漏掉一个致命工程细节——**订阅者之间的异常隔离（Exception Isolation）**。如果同一个急停事件同时注册了“UI 弹窗提示”和“切断电机电源”两个回调，万一排在前面的 UI 回调因为字体缺失抛了异常，绝不能连累后面的断电回调无法执行！

```python
from typing import Callable


def make_event_bus():
    """用闭包构造一个带异常隔离的轻量级事件发布-订阅器。"""
    subscribers: list[Callable[[dict], None]] = []

    def subscribe(handler: Callable[[dict], None]) -> None:
        subscribers.append(handler)

    def publish(event: dict) -> list[str]:
        errors: list[str] = []
        # 遍历快照 tuple(subscribers)，防止回调在执行中途增删列表引发迭代错乱
        for handler in tuple(subscribers):
            try:
                handler(event)
            except Exception as exc:
                errors.append(f"{handler.__name__}: {exc}")
        return errors

    return subscribe, publish


subscribe, publish = make_event_bus()


def broken_ui_alert(ev: dict) -> None:
    raise RuntimeError("显示屏连接断开")


def cut_motor_power(ev: dict) -> None:
    print(f"[安全保护已触发] 原因={ev['reason']}，电机力矩已清零！")


subscribe(broken_ui_alert)
subscribe(cut_motor_power)

err_log = publish({"reason": "关节超限"})
print("捕获的非致命回调故障:", err_log)
```

运行输出清晰证明：尽管第一个 UI 回调崩溃报错，异常被稳稳关进隔离笼记录下来，关键的电机断电保护依然毫秒不差地完成了使命！

---

## 8. 综合实战：强化学习模块化奖励函数流水线

在训练四足或人形机器人行走（如 PPO 强化学习）时，**奖励函数塑形（Reward Shaping）**决定了机器人学出矫健步伐还是原地抽搐。总奖励 $R(s, a)$ 通常由多项物理指标加权叠加而成：

$$R(s, a) = w_{\text{track}} \exp\!\left(-\frac{(v_x - v_{\text{cmd}})^2}{\sigma^2}\right) - w_{\text{torque}} \sum_{j} \tau_j^2 + w_{\text{alive}} \cdot \mathbb{I}(\text{is\_healthy})$$

糟糕的代码会把这十几项公式全塞进环境类的一个 200 行大方法里，到处读写 `self.xxx` 属性，想单独测某一项或换一组课程学习权重难如登天。现在，我们综合运用本章的 **`NamedTuple` 不可变状态、原子纯函数、`functools.partial` 参数固化与组合流水线**，构建一套工业级可测试的奖励计算引擎：

```python
from functools import partial
import math
from typing import Callable, NamedTuple


# 1. 定义严格不可变的单步物理快照（所有字段只读、可哈希、零共享副作用）
class StepState(NamedTuple):
    vx_mps: float                   # 当前机身前进速度 (m/s)
    torques_nm: tuple[float, ...]   # 各关节输出力矩 (N·m)
    body_height_m: float            # 机身离地高度 (m)


# 2. 编写原子级纯函数奖励项：相同快照必得相同分数，一行 assert 即可单测
def reward_vel_tracking(
    state: StepState, *, target_vx: float, sigma: float
) -> float:
    """速度追踪高斯核奖励：越接近目标速度越趋近 1.0。"""
    sq_err = (state.vx_mps - target_vx) ** 2
    return math.exp(-sq_err / (sigma ** 2))


def penalty_torque_energy(state: StepState) -> float:
    """能量力矩平方惩罚：返回值恒为非正数，抑制电机暴力输出。"""
    return -sum(t * t for t in state.torques_nm)


def reward_alive(state: StepState, *, min_height_m: float) -> float:
    """存活奖励：机身未摔倒低于安全高度则得 1.0 分，摔倒得 0.0 分。"""
    return 1.0 if state.body_height_m >= min_height_m else 0.0


# 3. 高阶组合器：将任意数量的“(名称, 权重, 单参纯函数)”装配为透明评估流水线
RewardTerm = tuple[str, float, Callable[[StepState], float]]


def build_reward_pipeline(terms: tuple[RewardTerm, ...]):
    """返回一个纯评估函数：同时产出总奖励与各项加权明细字典。"""
    def evaluate(state: StepState) -> tuple[float, dict[str, float]]:
        breakdown = {
            name: round(weight * fn(state), 4)
            for name, weight, fn in terms
        }
        total = round(sum(breakdown.values()), 4)
        return total, breakdown

    return evaluate


# 4. 用 partial 拧紧超参数旋钮，像拼装光学透镜一样声明式组装两套训练课程！
locomotion_reward = build_reward_pipeline((
    ("vel_track", 2.0, partial(reward_vel_tracking, target_vx=1.0, sigma=0.5)),
    ("energy", 0.01, penalty_torque_energy),
    ("alive", 0.5, partial(reward_alive, min_height_m=0.28)),
))

# 5. 纯净评估测试：稳健奔跑帧 vs 摔倒高能耗帧
good_step = StepState(vx_mps=0.95, torques_nm=(4.0, -3.0, 5.0), body_height_m=0.35)
fall_step = StepState(vx_mps=0.10, torques_nm=(20.0, 25.0, -30.0), body_height_m=0.12)

for label, snap in [("稳健奔跑帧", good_step), ("摔倒过载帧", fall_step)]:
    total_r, detail = locomotion_reward(snap)
    print(f"{label} -> 总奖励: {total_r:+.4f} | 分项账单: {detail}")
```

运行这段脚本，终端将输出一清二楚的奖励归因账单：

```text
稳健奔跑帧 -> 总奖励: +1.9801 | 分项账单: {'vel_track': 1.9801, 'energy': -0.5, 'alive': 0.5}
摔倒过载帧 -> 总奖励: -19.1717 | 分项账单: {'vel_track': 0.0783, 'energy': -19.25, 'alive': 0.0}
```

仔细品味这套设计的威力：未来无论你想把目标速度从 `1.0 m/s` 切换到 `2.0 m/s`，还是把这套纯函数直接套进 `jax.vmap` 同时给一万台仿真机器人打分，主评估器代码一行都不用改，且绝不可能污染任何仿真状态！

---

## 9. 具身连接点：从本章通往机器人技术栈

- **一等函数、闭包与装饰器底层机制**：本章的偏函数与事件总线建立在函数对象与词法闭包之上，若想复习 `*args`/`**kwargs` 签名透传与 `@wraps` 装饰器编写，可回看[03 · 函数、参数、装饰器与生成器](./03-Functions.md)。
- **惰性迭代器与大数据流分批消费**：`map`、`filter` 与 `itertools` 均遵循迭代器协议，在处理百万帧演示数据时与[10 · 迭代器、上下文管理器、描述符与元类](./10-Advanced-Features.md)一脉相承。
- **数组向量化与内存只读边界**：当纯函数思想从标量过渡到多维张量时，如何在避免循环开销的同时防范视图意外篡改，将在[15 · NumPy、pandas、可视化与统计](./15-Data-Science.md)中全面展开。
- **GPU 可微物理仿真与强化学习运控**：本章剖析的 `step(state, action) -> new_state` 纯函数范式与模块化奖励流水线，将直接赋能具身核心课[MuJoCo 接触建模、力矩限幅校验与 JAX 并行仿真（MJX）](../embodied-core/10-MuJoCo-Contact-Dynamics-and-MJX.md)与[PPO / AMP 四足与人形机器人盲走地形运控策略](../embodied-core/12-RL-Locomotion-PPO-RMA-and-AMP.md)。

---

## 10. 常见误区

- **把“函数式编程”曲解为“消灭一切循环并堆砌嵌套 `lambda`”**：在 Python 中，列表推导式与生成器表达式往往比 `map/filter + lambda` 更易读；函数式的真正核心是控制副作用与明确数据流。
- **用 `functools.reduce` 硬写求和、求积或逻辑判断**：应优先使用内置的 `sum()`、`math.prod()`、`min()`、`max()`、`any()`、`all()`，且调用 `reduce` 时切勿漏传第 3 个初始值参数 `initializer`。
- **误以为 `tuple` 内部装任何东西都绝对安全**：元组只保证顶层引用槽位不可重赋值；若元组内部嵌套了可变 `list` 或 `dict`，其元素依然会被原地篡改且导致元组无法哈希。
- **忽略 `map` / `filter` 的一次性耗尽特性**：把返回的迭代器赋给变量后连续两次遍历，第二次会悄无声息地拿到空结果而没有任何报错。
- **给包含 I/O 副作用、随机数或硬件传感器读数的函数加 `@lru_cache`**：导致函数永远返回第一次调用时的陈旧快照，在机器人感知与控制环路中会引发严重的安全事故。
- **不顾数据体量教条式深拷贝数兆字节大数组**：小型控制状态优先用不可变快照派生，大型图像或点云缓冲区应采用明确所有权的预分配或编译器级缓冲区复用。

---

## 小结

- Python 以一等函数、`operator` 提取器、不可变容器与 `functools` / `itertools` 支撑实用的函数式编程；传入函数本身时切勿误加调用括号 `()`。
- **纯函数**严守“相同输入必得相同输出”与“零外部可观测副作用”两大公理；工程上推荐采用 **“函数式纯计算内核 + 命令式 I/O 薄外壳”** 架构，使核心算法彻底脱离硬件环境即可高速单测，并天然契合 JAX / MJX 的编译与并行向量化要求。
- 状态演进优先使用 `{**state, ...}`、`dataclasses.replace` 或嵌套 `tuple` 生成新快照；简单序列映射过滤优先用推导式，固定配置参数生成专用回调优先用 `functools.partial`，按类型分发逻辑可用 `functools.singledispatch`。
- `@cache` / `@lru_cache` 是确定性纯函数与可哈希参数的专属加速工具，绝不可用于带实时传感器读数或外部状态依赖的函数；事件回调分发器必须做好 `try/except` 异常隔离。

---

## 练习与参考答案

1. **对列表 `joints = [{"id": 2, "q": 0.5}, {"id": 1, "q": -0.3}]` 按 `"id"` 升序排列而不修改原列表，如何不使用 `lambda` 写出最地道的表达式？**
   - **参考答案**：导入 `from operator import itemgetter`，调用 `sorted(joints, key=itemgetter("id"))`。`sorted` 会返回全新列表且原列表不变，`itemgetter("id")` 比 `lambda d: d["id"]` 语义更直接、底层执行更快。
2. **为什么在 MuJoCo MJX / Google JAX 的物理步进函数中，不能直接写 `state["qpos"][0] += 0.1` 原地修改状态，而必须返回新状态对象？**
   - **参考答案**：JAX 的 `jit` 静态图追踪、`vmap` 万级环境自动批处理以及 `grad` 自动微分均依赖纯函数的无副作用因果图假设；原地篡改输入或依赖外部可变状态会破坏追踪器（Tracer）的数据流语义，导致编译报错或计算结果失真。
3. **某同学为了降低串口通信延迟，给读取超声测距传感器的函数 `get_obstacle_cm(port_id: int) -> float` 加上了 `@functools.lru_cache`，这会导致什么后果？**
   - **参考答案**：`get_obstacle_cm` 的输出取决于真实物理世界变化而非仅由 `port_id` 决定，不属于纯函数。加上 `@lru_cache` 后，同一 `port_id` 仅首次调用会真实读取硬件，后续所有调用都会直接返回首次缓存的旧距离数值，导致机器人对新出现的障碍物完全“失明”。
4. **当我们需要把通用函数 `scale_and_clip(val, gain, limit)` 固定 `gain=2.0, limit=1.0` 后放进列表供后续调用时，为什么 `functools.partial` 比在循环里写 `lambda` 更稳健？**
   - **参考答案**：`partial(scale_and_clip, gain=2.0, limit=1.0)` 在创建当下就将参数值直接绑定进偏函数对象中，不会遭遇循环变量共享词法作用域导致的“闭包晚绑定陷阱”；同时 `partial` 对象保留了 `.func` 与 `.keywords` 属性，便于日志打印与调试内省。

---

## 参考与来源

- [Python 官方指南 — Functional Programming HOWTO](https://docs.python.org/3/howto/functional.html)
- [Python 官方标准库 — `functools` 高阶函数与可调用对象操作](https://docs.python.org/3/library/functools.html)
- [Python 官方标准库 — `operator` 标准运算符函数](https://docs.python.org/3/library/operator.html)
- [Python 官方标准库 — `itertools` 高效循环迭代器函数](https://docs.python.org/3/library/itertools.html)
- [JAX 官方文档 — Pure Functions & Sharp Bits](https://docs.jax.dev/en/latest/notebooks/Common_Gotchas_in_JAX.html)
