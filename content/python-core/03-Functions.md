# 03 · 函数、参数、装饰器与生成器

> **学习目标**：从零掌握 `def` 函数定义与返回值机制、位置/关键字/默认参数、`*args` 与 `**kwargs` 收拢与拆包、`/`（仅限位置）与 `*`（仅限关键字）接口契约、可变默认参数陷阱原理、一等函数与 `lambda`、递归与 `@cache`、闭包、基于 `functools.wraps` 的装饰器，以及 `yield` 生成器惰性流式求值；在此基础上实现防误传关节限幅器、控制周期预算装饰器与遥操作轨迹分批流式加载器。

> **前置建议**：请先完成 [01 · Python 基础、环境与具身运行模型](./01-Fundamentals.md) 与 [02 · 条件、循环与推导式](./02-Control-Flow.md)，熟悉名称对象绑定、LEGB 作用域初探、守卫式提前返回与循环迭代。

---

## 1. 函数的本质：把代码锻造成可插拔的“功能器官”

### 1.1 为什么必须把代码封装成函数？

当你的脚本超过五十行时，如果不使用函数，很快就会撞上两堵高墙：**第一是复制粘贴灾难**——同一段“角度转弧度并限幅”的公式散落在十个地方，一旦发现物理上限需要微调，漏改一处就是隐蔽的工程事故；**第二是工作记忆过载**——几百行平铺直叙的变量互相纠缠，改了第 20 行的临时变量，第 180 行竟莫名其妙算错了。

**函数（Function）**就是把一段职责单一的逻辑装进一个独立密封舱：**对外只露出清晰的输入插口（参数）和输出插口（返回值），对内隐藏所有繁琐的中间步骤**。给函数起一个精准的“动词 + 名词”名字（如 `clamp_joint`、`parse_lidar_frame`），就相当于把十几行底层算式压缩成了大脑里的**一个认知组块**。

### 1.2 从零拆解 `def`、多返回值与“`None` 暗礁”

我们通过一个同时计算传感器序列最小值与最大值的例子，看清函数定义与调用的每一个齿轮：

```python
def find_bounds(readings: list[float]) -> tuple[float, float] | None:
    """计算非空数值列表的 (最小值, 最大值)；若输入为空则返回 None。"""
    if not readings:
        return None
    return min(readings), max(readings)


# 调用函数并解包接收结果
bounds = find_bounds([1.2, -0.4, 0.8])
if bounds is not None:
    low_val, high_val = bounds
    print(f"范围: [{low_val}, {high_val}]")  # 范围: [-0.4, 1.2]
```

初学者在这一步最容易踩中**两个返回值认知误区**，请务必当场扫清：

1. **把 `print()` 当成了 `return`**：`print()` 只是往人类肉眼看的终端屏幕上刷一行字，函数手里并没有交出任何数据！**任何没有写 `return`（或只写了光秃秃一个 `return`）的函数，Python 都会在末尾自动替你执行 `return None`。** 如果你在函数里只写了 `print(x + y)` 却没写 `return x + y`，外面写 `total = add(2, 3) + 10` 时，实际上是在算 `None + 10`，当场触发 `TypeError`！
2. **以为 `return a, b` 返回了“两个独立散装的东西”**：其实逗号 `,` 把它们自动打包成了**一个二元元组 `tuple` 对象 `(a, b)`** 返回出来，随后调用方利用多重赋值 `low_val, high_val = ...` 把元组拆包给两个变量名。

---

## 2. 参数契约全景：从基础传参到工业级“防呆法兰盘”

### 2.1 形参 vs 实参、位置传参、关键字传参与默认参数

先分清两个日常高频术语：

- **形参（Parameter）**：`def` 括号里写下的**占位名字**（如 `kp`、`kd`），像设备面板上的插孔标签；
- **实参（Argument）**：真正调用函数时塞进去的**具体数据对象**（如 `25.0`、`0.8`），像插进插孔的插头。

调用同一个函数时，既可以**按位置顺序对号入座（位置实参）**，也可以**指名道姓传值（关键字实参）**；定义函数时还可以为常取固定值的形参指定**默认值（默认参数）**：

```python
def pd_torque(pos_err: float, vel_err: float, kp: float = 20.0, kd: float = 0.5) -> float:
    """计算 PD 控制器关节力矩：tau = kp * pos_err + kd * vel_err（单位：N·m）。"""
    return kp * pos_err + kd * vel_err


# 1. 纯位置传参，省略末尾两个有默认值的参数（自动采用 kp=20.0, kd=0.5）
print(pd_torque(0.1, -0.2))                    # 1.9

# 2. 位置传参 + 关键字传参混用（关键字传参自带说明书效果，且彼此顺序可调换！）
print(pd_torque(0.1, -0.2, kd=1.0, kp=30.0))   # 2.8
```

这里有两条违反即报 `SyntaxError` 的**语法铁律**：

- **定义函数时**：没有默认值的必填形参在前，有默认值的可选形参在后（不能写 `def f(a=1, b):`）。
- **调用函数时**：位置实参在前，关键字实参在后（不能写 `pd_torque(kp=30.0, 0.1, -0.2)`），且同一个形参绝不能既按位置传一遍又按名字传一遍。

### 2.2 `*args` 与 `**kwargs`：定义侧“收拢打包” vs 调用侧“解包散开”

有时函数事先不知道调用者会传几个位置参数或几个配置项（这在稍后的装饰器中更是刚需）。Python 用单星号 `*` 和双星号 `**` 优雅解决，请对比它们在**定义侧**与**调用侧**的镜像对称行为：

1. **写在 `def` 定义括号里（负责收拢打包）**：
   - **`*args`** 将所有多余的位置实参打包收拢成一个**元组 `tuple`**（名字 `args` 是社区惯例，真正起作用的是 `*`）；
   - **`**kwargs`** 将所有多余的关键字实参打包收拢成一个**字典 `dict`**（`kwargs` 意为 keyword arguments）。

```python
def log_telemetry(robot_id: str, *joint_temps: float, **meta: str) -> None:
    print(f"机体={robot_id} | 温度元组={joint_temps} | 元信息字典={meta}")


log_telemetry("Go2_01", 45.2, 48.0, 51.5, mode="walk", floor="lab_3F")
# 输出: 机体=Go2_01 | 温度元组=(45.2, 48.0, 51.5) | 元信息字典={'mode': 'walk', 'floor': 'lab_3F'}
```

2. **写在函数调用括号里（负责拆包散开）**：当你手头已经有一个列表/元组或配置字典，想把里面的元素拆开喂给普通函数时，同样用 `*` 拆序列、`**` 拆字典：

```python
def pd_torque(pos_err: float, vel_err: float, kp: float = 20.0, kd: float = 0.5) -> float:
    return kp * pos_err + kd * vel_err


errors = (0.1, -0.2)
gains = {"kp": 40.0, "kd": 1.5}

# 完全等价于调用 pd_torque(0.1, -0.2, kp=40.0, kd=1.5)
print(pd_torque(*errors, **gains))  # 3.7
```

### 2.3 跨学科心智模型：用 `/` 与 `*` 打造“工业防呆法兰盘”

在机械工程中，工业机械臂手腕末端连接夹爪的**标准法兰盘（ISO 9409 Flange）**上，总会专门设计一颗不对称的**定位销（Dowel Pin）**：哪怕工人摸黑装配，也不可能把正负极或气路插反——这种从接口几何上消灭误操作的设计叫做 **Poka-Yoke（防呆设计）**。

再看一段没有防呆设计的危险 Python 调用：`clamp_joint(1.8, -1.5, 1.5, True)`。阅读代码的人根本猜不出末尾的 `True` 是“允许超限报警”还是“角度采用度数制”；更糟的是，如果调用者手滑把上下限写反成 `clamp_joint(1.8, 1.5, -1.5)`，灾难瞬间发生！

Python 提供了两个强大的边界分隔符——**斜杠 `/`（位置仅限分隔符，Python 3.8+）**与**独立星号 `*`（关键字仅限分隔符）**，把函数签名精准划分为三个物理防呆区：

```text
  def clamp_joint(q_rad, /, low_rad, high_rad, *, warn_on_clip=False):
                  ─────     ─────────────────     ──────────────────
               [仅限位置]    [位置或关键字皆可]       [仅限关键字！]
             (斜杠 / 左侧)      (中间自由区)          (星号 * 右侧)
```

- **`/` 左侧的参数只能按位置传**（不能写 `q_rad=1.8`）：适合最核心的主输入对象，未来即使库作者把形参名从 `q_rad` 重构为 `angle_rad`，也不会破坏任何外部调用代码。
- **`*` 右侧的参数强制必须写出 `参数名=值`**：逼迫调用者在代码现场白纸黑字写出 `warn_on_clip=True`，彻底消灭含义不明的“神秘布尔开关”！

```python
def clamp_joint(
    q_rad: float,
    /,
    low_rad: float,
    high_rad: float,
    *,
    warn_on_clip: bool = False,
) -> float | None:
    """将关节角安全截断在 [low_rad, high_rad] 区间内（单位：rad）。"""
    if low_rad > high_rad:
        print("参数错误：下限 low_rad 不能大于上限 high_rad！")
        return None

    clipped = max(low_rad, min(q_rad, high_rad))
    if warn_on_clip and (clipped != q_rad):
        print(f"[限幅告警] 请求 {q_rad:+.2f} rad 超限，已截断至 {clipped:+.2f} rad")
    return clipped


# 清晰自解释的工业级调用（若漏写 warn_on_clip= 直接传 True 会立刻报 TypeError 拦截！）
safe_q = clamp_joint(2.10, low_rad=-1.57, high_rad=1.57, warn_on_clip=True)
print(f"最终下发角度: {safe_q:+.2f} rad")
```

运行输出：

```text
[限幅告警] 请求 +2.10 rad 超限，已截断至 +1.57 rad
最终下发角度: +1.57 rad
```

---

## 3. 可变默认参数陷阱：“定义期铸造一次模具 vs 调用期生产零件”

### 3.1 诡异的“跨次调用串味”事故现场

这是整个 Python 语言最著名、连资深工程师偶尔都会踩中的头号大坑。假设你想写一个辅助函数，每次传入一个航点，如果不传历史轨迹列表就默认新建一个空列表装进去：

```python
# 危险反例：千万不要用可变列表 [] 或字典 {} 直接当默认参数！
def add_waypoint_buggy(pt: tuple[float, float], trajectory: list = []) -> list:
    trajectory.append(pt)
    return trajectory


path_robot_a = add_waypoint_buggy((1.0, 0.0))
print("机器人 A 的轨迹:", path_robot_a)

# 紧接着为另一台毫无关系的机器人 B 规划起点，未传 trajectory 期望拿到全新列表：
path_robot_b = add_waypoint_buggy((0.0, 5.0))
print("机器人 B 的轨迹:", path_robot_b)
print("回头再看机器人 A:", path_robot_a)
```

运行结果足以让初学者倒吸一口凉气：

```text
机器人 A 的轨迹: [(1.0, 0.0)]
机器人 B 的轨迹: [(1.0, 0.0), (0.0, 5.0)]
回头再看机器人 A: [(1.0, 0.0), (0.0, 5.0)]
```

机器人 B 不仅平白无故继承了机器人 A 的航点，甚至连机器人 A 原来的轨迹都被静默篡改了！`path_robot_a is path_robot_b` 居然是 `True`——它们自始至终都是内存中**同一个列表对象**！

### 3.2 底层原理透视：模具只在 `def` 那一刻铸造一次！

为什么会这样？请建立**“定义期铸造模具 vs 调用期冲压零件”**的心智模型：

在 Python 中，`def add_waypoint_buggy(...):` 本身是一条可执行的语句。**当解释器从上往下读到 `def` 这一行时（定义期），函数体内部缩进的代码一行都没跑，但函数头括号里的默认参数表达式 `[]` 就在这一瞬间求值完毕，造出了唯一一个列表对象，并像挂件一样永久绑死在这个函数对象身上！**

```text
  [定义期：读到 def 行时执行唯一一次]
  函数对象 add_waypoint_buggy ──(__defaults__)──> 同一个共享列表对象 [ ]

  [调用期：第 1 次不传参调用] ──> 顺着默认挂件找到该列表 ──> 变成 [(1.0, 0.0)]
  [调用期：第 2 次不传参调用] ──> 依然顺着挂件找到它！   ──> 变成 [(1.0, 0.0), (0.0, 5.0)]
```

### 3.3 黄金标准解法：用不可变单例 `None` 当哨兵

知道了病根，药方就无比清晰：**默认参数永远只放不可变对象（数字、字符串、元组，以及表示“调用者未提供”的 `None`）**；需要空列表或空字典时，在**函数体内部（每次调用期都会重新执行的地方！）**动态创建全新容器：

```python
def add_waypoint_safe(
    pt: tuple[float, float],
    trajectory: list[tuple[float, float]] | None = None,
) -> list[tuple[float, float]]:
    """向给定轨迹追加航点；若未传入轨迹，则每次调用自动新建独立列表。"""
    if trajectory is None:
        trajectory = []  # 每次进入函数体时现场新建，彼此彻底隔离！
    trajectory.append(pt)
    return trajectory


clean_a = add_waypoint_safe((1.0, 0.0))
clean_b = add_waypoint_safe((0.0, 5.0))
print(clean_a, clean_b)  # [(1.0, 0.0)] [(0.0, 5.0)] —— 井水不犯河水！
```

---

## 4. 作用域进阶、一等函数与 `lambda` 匿名函数

### 4.1 再探 LEGB：为什么函数内读取全局变量没问题，一赋值就报错？

回顾第 01 章的 **LEGB（Local → Enclosing → Global → Built-in）** 查找规则：如果函数外面定义了全局常量 `MAX_VEL = 1.5`，函数内部只写 `return min(v, MAX_VEL)` 读取它是完全合法的（Local 找不到，自动往外层 Global 找）。

但如果外面写了 `step_count = 0`，你在函数内部写 `step_count += 1`（等价于 `step_count = step_count + 1`），运行时会立刻报 **`UnboundLocalError`**！原因在于：Python 编译函数时，只要看见函数体内对某个名字出现了赋值号 `=`，就默认把这个名字判定为**局部（Local）变量**；结果算等号右边 `step_count + 1` 时，局部名字还没绑定值，当场报错。虽然加上 `global step_count` 声明可以强行修改全局变量，但在机器人工程中**强烈反对用 `global` 到处暗改全局状态**——把旧状态作为参数传进去、把新状态 `return` 出来，函数才可测试、无隐患。

### 4.2 函数是一等对象（First-Class Object）：构建机器人技能表

在 Python 里，函数绝不是高高在上的特殊语法，它和整数 `42`、字符串 `"ok"` 地位完全平等——都是内存里的普通对象！请务必区分 **`move_home`（不带括号）**与 **`move_home()`（带括号）**：

- **不带括号 `move_home`**：拿着贴在函数对象上的标签本身（可以赋给别的变量、塞进字典、传给其他函数）；
- **加上括号 `move_home()`**：扣动扳机，真正执行该函数并拿到返回值！

利用这一特性，我们可以把各种动作函数直接装进字典，做成干净利落的**机器人技能注册表（Skill Table）**，彻底告别几十行臃肿的 `if / elif`：

```python
def skill_stand(height_m: float) -> str:
    return f"执行站立技能：质心抬升至 {height_m:.2f} m"


def skill_crouch(height_m: float) -> str:
    return f"执行匍匐技能：质心降低至 {height_m:.2f} m"


# 字典里存的是不带括号的函数对象本身！
ROBOT_SKILLS = {
    "stand": skill_stand,
    "crouch": skill_crouch,
}

# 根据指令名在字典中查出函数对象，再加括号传入参数执行
cmd_name = "stand"
if cmd_name in ROBOT_SKILLS:
    action_fn = ROBOT_SKILLS[cmd_name]
    print(action_fn(0.32))  # 执行站立技能：质心抬升至 0.32 m
```

### 4.3 `lambda` 匿名函数：单行即用即抛的微型胶水

当我们调用内置排序函数 `sorted()` 时，可以通过 `key=` 参数传入一个函数，告诉 Python“按什么标准给元素打分排序”。如果为了这短短一句话专门在上面 `def` 一个具名函数略显啰嗦，可以使用 **`lambda` 匿名函数**：

```python
# 语法：lambda 形参列表: 单个返回表达式（注意：不能写 return 关键字，也不能写多行语句！）
targets = [
    {"id": "box_A", "dist_m": 1.85},
    {"id": "cup_B", "dist_m": 0.42},
    {"id": "pen_C", "dist_m": 0.95},
]

# 按目标距离 dist_m 从近到远排序，优先抓取最近的物体
nearest_first = sorted(targets, key=lambda item: item["dist_m"])
print([t["id"] for t in nearest_first])  # ['cup_B', 'pen_C', 'box_A']
```

请严守 `lambda` 的边界：**它只适合作为 `key=` 等高阶函数参数里的短小单表达式**；一旦逻辑超过半行，或者你想写 `f = lambda x: ...` 给它起名字，请立刻改用正规的 `def` 函数——具名函数有清晰的名字、类型提示和报错栈追踪，可读性远胜 `lambda`。

---

## 5. 递归与记忆化缓存：分治自相似问题与栈深限制

**递归（Recursion）**是指函数在自己内部调用自己。任何合法的递归函数必须同时具备两根支柱：

1. **基线条件（Base Case）**：规模足够小时直接返回答案、不再递归的“触底刹车条件”；
2. **递归收缩步（Recursive Step）**：每次自我调用时，问题规模必须严格朝着基线条件缩小。

在具身机器人中，串联机械臂是一棵天然的父子连杆树（基座 → 肩部 → 肘部 → 腕部）。但面对普通线性累加，直接写 `for` 循环往往更高效，因为 **Python 没有尾递归优化，且默认调用栈深度上限约为 `1000` 层**——一旦漏写基线条件或层数过深，就会触发 `RecursionError`。

当递归遇到“重叠子问题”（例如经典斐波那契递推关系 $F(n) = F(n - 1) + F(n - 2)$，朴素递归会把同一个子问题 `F(3)` 翻来覆去重算成千上万遍）时，只需从标准库 `functools` 导入 **`@cache`**，一行即可开启自动记忆化缓存（算过的输入直接查表秒回）：

```python
from functools import cache


@cache
def count_climb_ways(stairs: int) -> int:
    """双足机器人每次可迈 1 级或 2 级台阶，计算登上 stairs 级台阶的迈步组合数。"""
    if stairs <= 1:
        return 1
    return count_climb_ways(stairs - 1) + count_climb_ways(stairs - 2)


print(count_climb_ways(10))  # 89（即使算 200 级也瞬间完成！）
```

看到 `@cache` 头顶那个优雅的 `@` 符号了吗？它就是接下来我们要彻底揭秘的**装饰器**！

---

## 6. 闭包与装饰器：给控制函数穿上“无侵入计时外骨骼”

### 6.1 闭包（Closure）：带着外层环境变量随身旅行的函数

当我们在一个外层函数里面 `def` 了一个内层函数，并且内层函数引用了外层函数的局部变量，最后外层函数把这个内层函数 `return` 了出来——奇妙的事情发生了：**外层函数虽然已经执行完毕退出了，但那些被内层函数用到的外层变量并没有销毁，而是像塞进“随身小背包”一样被内层函数一直背着走！** 这个背着外层自由变量的函数就叫**闭包**。

闭包分“只读配置”与“读写状态（配合 `nonlocal`）”两类用法。看一个极具实用价值的具身例子——构造一个**带历史记忆的一阶指数平滑滤波器（EMA Filter）**，用来滤除力传感器高频毛刺：

```python
def make_ema_filter(alpha: float):
    """工厂函数：创建一个平滑系数为 alpha 的独立低通滤波器闭包。"""
    prev_val: float | None = None  # 装进闭包随身背包里的历史状态变量

    def filter_step(raw_val: float) -> float:
        nonlocal prev_val          # 声明更新外层 Enclosing 背包里的 prev_val
        if prev_val is None:
            prev_val = raw_val
        else:
            prev_val = alpha * raw_val + (1.0 - alpha) * prev_val
        return round(prev_val, 3)

    return filter_step


# 可以独立创建左脚和右脚两个滤波器，各自的 prev_val 背包互不干扰！
left_foot_filter = make_ema_filter(alpha=0.5)
print(left_foot_filter(10.0))  # 10.0 （首帧直接初始化）
print(left_foot_filter(14.0))  # 12.0 （0.5 * 14.0 + 0.5 * 10.0）
print(left_foot_filter(14.0))  # 13.0 （0.5 * 14.0 + 0.5 * 12.0）
```

（工程边界提示：当需要记忆的内部变量只有一两个时，闭包极其轻巧；如果状态变量多达五六个且需要提供重置、导出等多种操作，第 07 章的面向对象 `class` 会是更清晰的选择。）

### 6.2 装饰器（Decorator）零魔法拆解：原理、`@wraps` 与带参装饰器

现在假设你有十几个机器人控制函数，想测量它们每跑一步耗时多少毫秒，检查是否超出了实时控制周期预算（比如 500 Hz 控制环每步预算仅 `2.0 ms`）。难道要去这十几个函数里挨个复制粘贴计时代码吗？

利用刚刚学会的**“函数是一等对象 + `*args/**kwargs` 万能透传 + 闭包”**，我们可以写一个“外骨骼包装函数”：**吃进原函数 `func`，吐出一个自带前后计时逻辑的新函数 `wrapper`！**

在函数定义头顶写 `@step_timer`，在语法上**百分百等价于**在定义完后写了一句 `compute_ik = step_timer(compute_ik)`。编写生产级装饰器时，请务必从 `functools` 导入并加上 **`@wraps(func)`**——它负责把原函数的名字 `__name__` 和文档字符串 `__doc__` 完整复印到外骨骼上，否则被装饰后的函数全都改名叫 `"wrapper"`，调试和查文档就全乱套了！

```python
from functools import wraps
from time import perf_counter


def step_timer(func):
    """基础装饰器：测量目标函数单次调用耗时并透明返回原结果。"""
    @wraps(func)
    def wrapper(*args, **kwargs):
        start_sec = perf_counter()
        # 原封不动把所有位置与关键字参数透传给原函数执行
        result = func(*args, **kwargs)
        elapsed_ms = (perf_counter() - start_sec) * 1000.0
        # （注：第 09 章学习异常处理后，配合 try...finally 可在函数报错中断时也记录耗时）
        print(f"[计时探针] {func.__name__} 执行完毕，预算内流畅运行={elapsed_ms < 50.0}")
        return result

    return wrapper


@step_timer
def solve_arm_target(x_m: float, y_m: float) -> float:
    """计算平面二连杆目标距离模长。"""
    return round((x_m ** 2 + y_m ** 2) ** 0.5, 4)


dist = solve_arm_target(0.3, 0.4)
print(f"函数名保留={solve_arm_target.__name__} | 计算结果={dist}")
```

运行输出：

```text
[计时探针] solve_arm_target 执行完毕，预算内流畅运行=True
函数名保留=solve_arm_target | 计算结果=0.5
```

如果还想让装饰器自己也能接收配置参数——例如 `@budget_guard(limit_ms=2.0)`，只需在外面**再套一层接收配置参数的函数**（形成“三层套娃”：`配置工厂层 -> 接收 func 层 -> 执行 wrapper 层`）。另外，当一个函数头顶叠放多个装饰器（上 `@A` 下 `@B`）时，等价于 `A(B(func))`：**包装顺序从下往上穿衣服，调用执行时从外往里走**。

---

## 7. 生成器与 `yield`：“带书签冻结现场的磁带机”与流式管道

### 7.1 为什么机器人的海量轨迹数据不能全塞进 `list` 返回？

在具身模仿学习（ACT / Diffusion Policy）或视觉-语言-动作大模型（VLA）训练中，机械臂采集的遥操作演示数据集动辄包含数百万帧高清图像与关节状态，总体积高达几十 GB。如果你写一个普通函数，试图建一个巨型 `all_frames = []` 把硬盘上的几百万帧一次性全读进内存再 `return`，机载电脑会在几秒钟内**内存耗尽崩溃（OOM）**！

我们需要一种全新的工作方式：**流水线用一帧，函数才现产一帧；用完随手释放，内存里永远只驻留当前这一小批数据。** 这就是 **生成器（Generator）** 与关键字 **`yield`** 的使命。

### 7.2 心智模型：一次性退房的 `return` vs 夹书签冻结的 `yield`

只要一个 `def` 函数体内部出现了关键字 **`yield`**，它就摇身一变成了**生成器函数**。请对比它与普通函数的天壤之别：

```text
  普通函数 (return):  调用 ──> 从头跑到 return ──> 交出唯一结果，局部变量全部销毁退房！

  生成器函数 (yield): 调用 ──> 代码一行都不跑，立刻交给你一台“磁带播放机”(generator 对象)
                        │
          第 1 次取数据 ─┴─> 跑到第 1 个 yield ──> 吐出值 A，夹上书签，局部变量全部原封冻结！
          第 2 次取数据 ───> 从书签下一行原地复活 ──> 跑到下一个 yield ──> 吐出值 B，再次冻结！
          全部跑完函数末尾 ─> 发出 StopIteration 结束信号，for 循环收到后自动优雅停机。
```

我们用内置函数 **`next(生成器, 耗尽默认值)`** 亲手按三次“单步播放键”，看清书签冻结的全过程：

```python
def countdown_signal():
    print("  -> 引擎预热...")
    yield "READY"
    print("  -> 松开抱闸...")
    yield "GO"


gen = countdown_signal()       # 注意：这一行什么都不会打印！只是拿到了生成器对象
print("第 1 次按播放键:", next(gen, "DONE"))
print("第 2 次按播放键:", next(gen, "DONE"))
print("第 3 次按播放键:", next(gen, "DONE"))  # 函数已到底，安全返回默认值 "DONE"
```

运行输出：

```text
  -> 引擎预热...
第 1 次按播放键: READY
  -> 松开抱闸...
第 2 次按播放键: GO
第 3 次按播放键: DONE
```

（提示：如果不传第二个默认参数直接写 `next(gen)`，耗尽时会触发 `StopIteration` 停止信号；日常我们最常用 `for item in countdown_signal():` 来消费生成器，`for` 循环会在底层自动帮我们循环调用 `next` 并在收到停止信号时平顺结束。）

### 7.3 生成器表达式：零内存膨胀的圆括号流水线

还记得第 02 章末尾留下的圆括号悬念吗？把列表推导式外层的方括号 `[]` 换成圆括号 `()`，就得到了**生成器表达式**。计算一百万个整数的平方和时：

```python
# 列表推导式 [...]：先在内存中真金白银开辟一百万个元素的列表，再求和
# 生成器表达式 (...)：不建列表！按需算一个加一个，内存占用几乎为零！
energy_sum = sum(i * i for i in range(5))  # 函数单参数时外层括号可直接共用
print(energy_sum)  # 30 (0 + 1 + 4 + 9 + 16)
```

### 7.4 具身融合与头号排雷：流式轨迹批次加载器与“单次耗尽陷阱”

下面我们用 `yield` 编写模仿学习训练中最核心的**遥操作轨迹分批流式读取器 `iter_episode_batches`**，并现场演示一个无数算法新手抓狂两天的**“第二轮训练（Epoch 2）静默空跑 Bug”**：

```python
def iter_episode_batches(frames: list[dict], batch_size: int):
    """按固定 batch_size 流式切分并惰性产出遥操作轨迹微批次（Mini-batch）。"""
    if batch_size <= 0:
        return
    for start in range(0, len(frames), batch_size):
        yield frames[start : start + batch_size]


demo_frames = [{"t": 0}, {"t": 1}, {"t": 2}, {"t": 3}, {"t": 4}]

# 警惕！如果把生成器对象存进变量反复遍历：
one_shot_loader = iter_episode_batches(demo_frames, batch_size=2)

print("Epoch 1 批次长度:", [len(b) for b in one_shot_loader])
# Epoch 1 已经把磁带放到了尽头！此时再遍历同一个生成器对象，结果直接是空列表 []！
print("Epoch 2 复用旧生成器:", [len(b) for b in one_shot_loader])

# 正确做法：每一轮训练（每个 Epoch）都重新调用生成器函数，换一盘新磁带！
print("Epoch 2 重新调用函数:", [len(b) for b in iter_episode_batches(demo_frames, batch_size=2)])
```

运行输出：

```text
Epoch 1 批次长度: [2, 2, 1]
Epoch 2 复用旧生成器: []
Epoch 2 重新调用函数: [2, 2, 1]
```

请把这条铁律刻进工程直觉：**列表 `list` 像精装书，可以翻完一遍从头再翻无数遍；生成器 `generator` 像单向燃烧的导火索，只能从头到尾消费唯一一次！**

---

## 8. 类型提示与清晰的函数契约

回顾本章编写的所有函数，我们始终坚持两项现代 Python 工程规范：

1. **返回类型语义纯净**：如果函数正常返回浮点数力矩，遇到异常边界请返回 `None`（类型标为 `float | None`），**千万不要有时候返回浮点数 `0.5`，有时候返回布尔值 `False`**！因为第 01 章讲过 `bool` 在底层是 `int` 的子类，`False` 参与算术运算时会静默变成 `0`（`False + 1.0 == 1.0`），把错误彻底掩盖！
2. **明确静态提示与运行时校验的分工**：类型提示（如 `frames: list[dict]`）服务于人类阅读者、编辑器自动补全与静态类型检查器（如 `mypy` / `pyright`），**Python 解释器在运行时并不会因为标注了 `float` 就自动替你拒绝字符串输入**。因此，在接收外部网络报文、配置文件或硬件串口数据的边界函数入口，仍必须用 `if` 守卫显式校验数值范围与空值。

---

## 9. 最小综合演练：机器人安全技能调度、实时预算守卫与流式回放

现在，我们把本章全部精华——**`/` 与 `*` 防呆参数签名、可变默认参数 `None` 防护、带参装饰器 `@budget_guard`、一等函数技能字典与 `yield` 流式批次生成器**——组装成一个完整的机器人轨迹安全回放流水线：

```python
from functools import wraps
from time import perf_counter


def budget_guard(limit_ms: float = 50.0):
    """三层带参装饰器：监控控制技能函数单步执行时间是否满足实时周期预算。"""
    def decorator(func):
        @wraps(func)
        def wrapper(*args, **kwargs):
            t0 = perf_counter()
            out = func(*args, **kwargs)
            cost_ms = (perf_counter() - t0) * 1000.0
            if cost_ms > limit_ms:
                print(f"[超时告警] {func.__name__} 耗时 {cost_ms:.2f} ms > 预算 {limit_ms} ms")
            return out

        return wrapper

    return decorator


@budget_guard(limit_ms=50.0)
def safe_step_joint(
    q_rad: float,
    /,
    delta_rad: float,
    *,
    limit_rad: float = 1.57,
    history: list[float] | None = None,
) -> list[float]:
    """按位置仅限接收当前角，叠加增量并限幅后追加至历史轨迹列表返回。"""
    if history is None:
        history = []
    q_next = max(-limit_rad, min(q_rad + delta_rad, limit_rad))
    history.append(round(q_next, 3))
    return history


def stream_action_chunks(deltas: list[float], chunk_size: int):
    """用 yield 生成器按动作块（Action Chunk）大小流式切分控制序列。"""
    for i in range(0, len(deltas), chunk_size):
        yield deltas[i : i + chunk_size]


# 一等函数技能注册表
SKILL_DISPATCH = {"joint_step": safe_step_joint}

raw_deltas = [0.60, 0.70, 0.80, -0.50, -0.40]
traj_log: list[float] = []
curr_q = 0.00

# 流式消费每个动作块（模仿 ACT 策略的分块执行机制）
for chunk_id, chunk in enumerate(stream_action_chunks(raw_deltas, chunk_size=2), start=1):
    for dq in chunk:
        traj_log = SKILL_DISPATCH["joint_step"](curr_q, dq, limit_rad=1.50, history=traj_log)
        curr_q = traj_log[-1]
    print(f"Chunk #{chunk_id} 执行完毕 | 累计轨迹={traj_log}")
```

运行这段脚本，终端输出如下：

```text
Chunk #1 执行完毕 | 累计轨迹=[0.6, 1.3]
Chunk #2 执行完毕 | 累计轨迹=[0.6, 1.3, 1.5, 1.0]
Chunk #3 执行完毕 | 累计轨迹=[0.6, 1.3, 1.5, 1.0, 0.6]
```

看第 2 个 Chunk：当在 `1.3` 弧度基础上继续请求 `+0.80` 弧度时，`safe_step_joint` 稳稳将其截断在物理上限 `1.5` 弧度；`stream_action_chunks` 按块流式喂数；`@budget_guard` 在幕后默默守护着每一步的实时计算预算且完美保留了原函数元数据！

---

## 10. 具身连接点：从本章通往机器人技术栈

本章锻造的函数式抽象工具，贯穿整个现代具身智能代码库：

- **容器与数据结构深度协同**：本章在参数打包与轨迹记录中高频使用的 `tuple`、`list`、`dict`，将在下一章 [04 · 内置数据结构与常用容器](./04-Data-Structures.md) 深入底层内存布局与算法复杂度。
- **装饰器与生成器高阶协议**：到了 [10 · 迭代器、上下文管理器、装饰器进阶与元编程](./10-Advanced-Features.md)，你将进一步解锁基于 `yield` 的 `@contextmanager` 资源自动释放锁，以及深度学习推理中极其常用的 `@torch.no_grad()` 装饰器原理。
- **ROS 2 回调与实时周期监控**：本章的“一等函数字典回调”与 `@budget_guard` 计时思想，直接对应 [ROS 2 通信架构、DDS 实时性与现代控制工程体系](../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 中的话题订阅回调（Subscription Callback）与控制环抖动剖析。
- **模仿学习流式数据加载与动作分块（Action Chunking）**：本章的 `iter_episode_batches` 与 `stream_action_chunks`，正是 [模仿学习与动作生成：ACT、Diffusion Policy 与流匹配](../embodied-core/14-Visuomotor-Imitation-ACT-and-Diffusion.md) 训练数据管道（DataLoader IterableDataset）与动作块推理机制的纯 Python 原型。

---

## 11. 常见误区

- **用 `[]` 或 `{}` 直接充当默认参数**：由于默认参数在 `def` 定义期只求值唯一一次，跨次调用会共享并互相污染同一个容器；一律改用 `None` 占位并在函数体内初始化。
- **混淆 `func` 与 `func()`**：往技能字典注册回调或传给装饰器时不小心加了括号 `ROBOT_SKILLS["stand"] = skill_stand(0.3)`，结果存入字典的不是函数对象，而是函数提前执行后的返回值！
- **编写装饰器时漏写 `@functools.wraps(func)`**：导致原函数的 `__name__`、文档字符串与签名信息全部丢失，严重妨碍日志排查与自动文档生成。
- **把 `yield` 生成器对象存进变量后跨轮重复遍历**：生成器耗尽后再次 `for` 遍历只会静默得到空结果，不会报错；多轮（Multi-Epoch）迭代必须每次重新调用生成器函数。
- **为了炫技滥用复杂 `lambda`**：在 `lambda` 里强塞嵌套三元表达式，导致报错堆栈只显示 `<lambda>` 难以定位；超过单步属性提取的逻辑一律写具名 `def` 函数。
- **调用含 `yield` 的函数却忘了迭代消费**：单写一行 `iter_episode_batches(data, 32)` 只创建了生成器对象，函数内部代码一行都不会执行！

---

## 小结

- 函数通过参数与返回值隔离局部状态；未显式 `return` 的函数默认返回 `None`，多返回值本质是打包返回 `tuple`。
- 善用 `/`（仅限位置）保护核心入参重命名自由度，用 `*`（仅限关键字）强制布尔开关与物理阈值自解释；`*args` / `**kwargs` 在定义侧收拢为 `tuple` / `dict`，在调用侧拆包展开。
- **默认参数在定义期铸造唯一一次**，可变容器默认值必须采用 `param=None` 哨兵模式在调用期动态新建。
- 函数是一等对象，结合闭包（跨状态更新用 `nonlocal`）与带 `@wraps` 的装饰器可无侵入挂载计时、缓存（`@cache`）与校验逻辑。
- 含 `yield` 的生成器函数通过“冻结并恢复局部栈帧”实现按需惰性求值，大幅降低流式轨迹内存占用，但务必牢记生成器只能**单次遍历耗尽**。

---

## 练习与参考答案

1. **在函数签名 `def move_arm(arm_id, /, *angles, speed=1.0, **options):` 中，调用 `move_arm("left", 0.1, 0.2, speed=0.5, wait=True)` 时，函数体内部的 `arm_id`、`angles`、`speed`、`options` 分别绑定什么值、各自是什么类型？能否写成 `move_arm(arm_id="left", ...)`？**
   - **参考答案**：`arm_id` 为 `'left'`（`str`），`angles` 为 `(0.1, 0.2)`（`tuple`），`speed` 为 `0.5`（`float`），`options` 为 `{'wait': True}`（`dict`）。不能写成 `move_arm(arm_id="left", ...)`，因为 `arm_id` 位于斜杠 `/` 左侧，属于仅限位置参数，按关键字传参会触发 `TypeError`。
2. **为什么 `def append_log(msg, logs=[]): logs.append(msg); return logs` 连续两次单参数调用会共享数据？标准修复写法是什么？**
   - **参考答案**：默认参数表达式 `[]` 在解释器加载执行 `def` 语句（定义期）时只创建唯一一次列表对象并保存在函数元数据中，后续每次不传 `logs` 的调用都操作同一个列表。标准修复是将默认值设为 `logs=None`，在函数体开头写 `if logs is None: logs = []`。
3. **装饰器内部为什么要加 `@functools.wraps(func)`？如果一个函数上方依次写了 `@outer_dec` 和 `@inner_dec` 两行装饰器，调用该函数时哪个装饰器的前置逻辑先执行？**
   - **参考答案**：`@wraps(func)` 用于将原函数的 `__name__`、`__doc__` 等元信息复制到内层 `wrapper` 函数上，避免反射与调试信息失真。多层装饰器等价于 `outer_dec(inner_dec(func))`，包装时从下往上包裹，实际调用时像剥洋葱一样从最外层的 `outer_dec` 先开始执行。
4. **对比列表推导式 `[x * 2 for x in data]` 与生成器表达式 `(x * 2 for x in data)`：它们在内存占用和可重复遍历性上有何核心差异？**
   - **参考答案**：列表推导式会立即在内存中算出并存储全部结果元素，支持下标随机访问（如 `res[0]`）和无限次重复遍历；生成器表达式几乎不占额外内存，仅在迭代时逐项按需计算，但不支持下标索引，且只能从头到尾单次遍历耗尽。

---

## 参考与来源

- [Python 官方教程 — Defining Functions & More on Defining Functions](https://docs.python.org/3/tutorial/controlflow.html#defining-functions)
- [Python 官方标准库 — `functools` 高阶函数与可调用对象操作 (`wraps`, `cache`)](https://docs.python.org/3/library/functools.html)
- [PEP 570 — Python Positional-Only Parameters (`/`)](https://peps.python.org/pep-0570/)
- [PEP 3102 — Keyword-Only Arguments (`*`)](https://peps.python.org/pep-3102/)
- [PEP 255 — Simple Generators (`yield`)](https://peps.python.org/pep-0255/)
