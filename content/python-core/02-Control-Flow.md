# 02 · 条件、循环与推导式

> **学习目标**：从零掌握 `if / elif / else` 条件分支、守卫式提前返回、条件表达式、Python 3.10+ `match / case` 结构化模式匹配、`for` 与 `while` 循环、`range` / `enumerate` / `zip` 遍历工具、`break` / `continue` / `pass` 与循环 `else` 子句，以及列表/字典/集合推导式的语法与可读性边界；在此基础上构建机器人传感器安全门禁、有限状态机指令分发与自动闭环控制主循环。

> **前置建议**：请先完成 [01 · Python 基础、环境与具身运行模型](./01-Fundamentals.md)，熟悉 4 空格缩进、布尔逻辑（`and` / `or` / `not`）、`is None` 空值判别与 `math.isclose` 浮点容差比较。

---

## 1. 认识控制流：从“单行铁轨”到机器人的决策神经网

### 1.1 程序的三种基本执行结构

在第 01 章中，我们的脚本总体上像列车的**单行直轨**：解释器从第 1 行出发，自上而下一行接一行顺序执行，走到文件末尾就收工停机。但真实世界充满变数与重复任务——计算机科学家早已证明，无论多么复杂的软件系统，其底层执行骨架都可以拆解为**三种基本控制流（Control Flow）结构**的组合：

1. **顺序结构（Sequential）**：代码按书写先后依次执行，不拐弯、不回头。
2. **分支结构（Branching / Selection）**：遇到路口先检查条件，根据真假走不同的分支（如 `if / elif / else` 与 `match / case`）。
3. **循环结构（Looping / Iteration）**：在满足条件或尚未遍历完数据时，反复执行同一段代码块（如 `for`、`while` 与推导式）。

### 1.2 认知心智模型：铁路道岔、环形跑道与工作记忆组块

我们可以把解释器的执行焦点想象成一辆在轨道上疾驰的机车：

```text
  [顺序直轨]          [条件道岔 if/else]           [环形试车跑道 while/for]
   语句 A                 检查条件?                     +---> 检查条件? ---(False)---> 驶离循环
     |                   /        \                    |         |
     v               (True)      (False)               |       (True)
   语句 B               v            v                 |         v
     |               分支甲        分支乙              +---- 执行循环体
     v                  \          /
   语句 C                +---> 汇合继续
```

认知心理学研究表明，人类大脑的**工作记忆（Working Memory）同时只能稳定维持约 4 个信息组块（Chunks）**。初学者阅读复杂代码时之所以容易“看晕”，往往不是因为单词不认识，而是因为多层缩进套缩进，迫使大脑在脑海里同时记住五六个悬而未决的前提条件。因此，学习控制流不仅要学会“怎么让机器跑通”，更要学会**如何把杂乱的道岔拉直成一眼看穿的清晰组块**。

### 1.3 具身视角：从“开环盲走”升级为“感知—决策—执行闭环”

回想第 01 章末尾的单关节控制器：为了让机械臂限速走完 `0.20` 弧度，我们不得不手动复制粘贴调用了三次函数。在控制工程中，不看实时反馈、固定按剧本走几步叫做**开环（Open-Loop）**；而真正的智能机器人永远运行在一个高速旋转的**闭环（Closed-Loop）**里：

- **循环（`while` / `for`）赋予机器人时间维度的持续心跳**：每秒钟几十次乃至上千次地读取传感器、计算控制量、下发电机指令；
- **分支（`if` / `match`）赋予机器人空间与状态维度的安全反射**：前方激光雷达测距过近立即刹停，收到不同控制报文精准切换运动模态。

掌握本章，你就拥有了编写第一个**全自动闭环控制器**的全部语法拼图。

---

## 2. 条件分支：`if / elif / else`、提前返回与条件表达式

### 2.1 `if / elif / else`：互斥道岔与顺序敏感性

当程序需要在多种情况中“多选一”时，使用 `if`、`elif`（`else if` 的缩写，意为“否则如果”）与 `else`（“以上皆非时兜底”）。请仔细观察语法细节——**每个分支条件末尾都必须有英文冒号 `:`，下属代码块统一缩进 4 个空格**：

```python
battery_pct = 35  # 机器人当前剩余电量百分比

if battery_pct >= 80:
    status = "电量充沛：允许执行长距离巡检"
elif battery_pct >= 30:
    status = "电量中等：仅在基站周边作业"
elif battery_pct >= 15:
    status = "电量偏低：立即返航充电"
else:
    status = "电量危急：原地安全趴下锁死电机"

print(status)  # 电量中等：仅在基站周边作业
```

理解 `if / elif / else` 最关键的一条铁律是：**自上而下逐一检查，一旦某条分支为 `True`，执行完它的缩进块后立刻跳出整组分支，后续所有 `elif` 和 `else` 连看都不会再看一眼！**

这意味着**分支排列顺序直接决定逻辑对错**。假如你把 `elif battery_pct >= 30:` 写在了最前面，那么当电量为 `95` 时，第一关 `95 >= 30` 就直接命中并收工了，程序永远不可能走进后面的 `>= 80` 分支！因此，书写阶梯区间判断时，务必**按从严到宽（如从大到小，或从小到大）严格单调排列**。其中 `elif` 可以有零个或多个，`else` 也可以省略（省略时若所有条件都不满足，就什么也不做继续往下走）。

### 2.2 给复杂条件起名字：用布尔变量释放工作记忆

当一个判断同时牵涉三四个物理条件时，把整串 `and`、`or`、`not` 全塞进 `if` 行里会非常费眼。Python 工程中极力推崇**拆出有明确业务名字的布尔变量**：

```python
motor_temp_c = 58.0
is_calibrated = True
has_estop_signal = False

# 将底层零散条件打包成自解释的认知组块
is_hardware_healthy = (motor_temp_c < 75.0) and is_calibrated and (not has_estop_signal)

if is_hardware_healthy:
    print("硬件自检通过，允许电机使能。")
```

同时请重温第 01 章的两个布尔好习惯：

- **判空容器直接用真值测试**：后续面对字符串或列表 `waypoints = [1.0, 2.0]`，判断“里面有元素”直接写 `if waypoints:`，判断“为空”写 `if not waypoints:`，比 `if len(waypoints) > 0:` 更地道。
- **判数值参数缺失一律用 `is None`**：如果变量代表距离或速度（`0.0` 是合法物理读数！），千万别写 `if distance_m:`（会把 `0.0` 误判为假），必须写 `if distance_m is not None:`。

### 2.3 消除“箭头型代码”：守卫式提前返回（Guard Clauses）

初学者处理多层前提检查时，很容易写出层层往右缩进的“箭头型嵌套代码”：

```python
# 反例：三层嵌套缩进，阅读时需要把所有前提一直压在脑海里
def compute_cmd_bad(distance_m: float | None, is_estop: bool, req_vel: float) -> float | None:
    if not is_estop:
        if distance_m is not None:
            if distance_m >= 0.30:
                return req_vel
            else:
                return 0.0
        else:
            return None
    else:
        return 0.0
```

还记得第 01 章第 10 节初识的 `def` 函数吗？只要函数运行过程中遇到了 **`return` 语句，函数就会当场吐出结果并立刻结束，后面的代码一行都不会再执行**！利用这一特性，我们可以像机场安检门一样，把所有异常、危险或特殊边界放在函数最开头逐一拦截——这叫做**守卫子句（Guard Clauses / 提前返回）**：

```python
def compute_safe_vel(distance_m: float | None, is_estop: bool, req_vel: float) -> float | None:
    """激光雷达安全门禁：检查急停与障碍物距离，返回安全线速度（单位：m/s）。"""
    # 第 1 道门禁：急停拍下，最高优先级强制归零
    if is_estop:
        return 0.0
    # 第 2 道门禁：传感器无读数或出现负数异常值，拒绝输出控制量
    # （注：第 09 章我们将学习用 raise 主动抛出异常，现阶段先打印提示并返回 None）
    if distance_m is None or distance_m < 0.0:
        print("警告：雷达读数缺失或非法！")
        return None
    # 第 3 道门禁：障碍物进入 0.30 米安全红线，强制刹停
    if distance_m < 0.30:
        return 0.0
    # 所有安检全部通过，主干正常逻辑平铺在最外层！
    return min(req_vel, 1.2)


print(compute_safe_vel(0.18, False, 0.8))  # 0.0
print(compute_safe_vel(1.50, False, 0.8))  # 0.8
```

对比上下两段代码：守卫式写法把深层嵌套彻底削平，每一道安检处理完立刻收工，读者走到最后一行时大脑清清爽爽，没有任何历史包袱。

### 2.4 条件表达式（三元表达式）：一行完成简单二选一

如果一个 `if / else` 仅仅是为了给同一个变量赋予两个简单备选值之一，Python 支持浓缩成一行的**条件表达式**：

```python
battery_pct = 15
# 语法结构：<条件为真时的值> if <布尔条件> else <条件为假时的兜底值>
speed_limit = 0.3 if battery_pct < 20 else 1.0
print(speed_limit)  # 0.3
```

你可以按自然口语读它：*“限速设为 `0.3`（如果电量低于 `20`），否则设为 `1.0`。”* 请严格守住它的适用边界：**只用于简短纯粹的二选一求值**；一旦涉及多分支、打印副作用或复杂计算，绝不要把两个条件表达式嵌套在一行里炫技，老老实实写标准 `if / elif / else` 块。

---

## 3. 结构化模式匹配：`match / case` 按数据“几何形状”开锁

### 3.1 为什么有了 `if / elif` 还需要 `match / case`？

从 Python 3.10 开始，语言正式引入了**结构化模式匹配（Structural Pattern Matching，`match / case`）**。

如果说 `if / elif` 擅长回答“这个数字是否大于阈值”，那么 `match / case` 就像一把**精密机械模具锁孔**——它专门用来核对复杂数据的**结构形状**（比如收到的指令是个二元列表还是三元列表？字典里包含哪几个键？），并且**在形状严丝合缝对上的同一瞬间，自动把里面的字段拆解提取到变量名里**！

> **快速衔接提示**：下面的例子会用到 `[x, y]`（列表，按位置存放一串值）和 `{"cmd": "move", "x": 1.0}`（字典，按 `"键": 值` 成对存放数据）。第 01 章第 5 节已见过它们的字面量，第 04 章将系统深挖它们的全部方法；这里你只需直观观察它们的“外壳形状”即可。

### 3.2 手把手拆解五种核心匹配模式

`match` 语句把待检查的目标对象放在第一行，随后排列若干个 `case 模式:` 分支。同样遵循**自上而下匹配，命中第一个符合形状的 `case` 后执行并跳出，绝不会像 C 语言 `switch` 那样意外穿透到下一分支**：

```python
def dispatch_robot_cmd(packet: dict | list | str) -> str:
    """机器人有限状态机指令分发器：校验报文结构并提取控制参数。"""
    match packet:
        # 1. 字面量与或模式（| 表示“或者”）：匹配紧急停止或待机口令
        case "estop" | {"cmd": "estop"}:
            return "[急停态] 切断电机力矩并抱闸！"

        # 2. 序列解构模式：恰好包含 2 个元素的列表/元组，自动提取给 vx, vy
        case [vx, vy]:
            return f"[速度态] 平面底盘平移 vx={vx:.2f}, vy={vy:.2f} m/s"

        # 3. 映射（字典）解构模式：只要含有指定的键且 cmd 为 "move"，自动提取 x, y
        #    注意：就算字典里还多带了 "seq": 42 等额外字段，依然能成功匹配！
        case {"cmd": "move", "x": target_x, "y": target_y}:
            return f"[导航态] 前往目标航点 ({target_x:.2f}, {target_y:.2f}) m"

        # 4. 带 if 守卫子句的模式：不仅结构要对上，提取出的 f 还必须满足安全力矩范围
        case {"cmd": "grasp", "force": f} if 0.0 < f <= 40.0:
            return f"[抓取态] 夹爪闭合，目标夹持力 {f:.1f} N"

        case {"cmd": "grasp", "force": f}:
            return f"[拒绝执行] 请求夹持力 {f} N 超出安全范围 (0, 40] N！"

        # 5. 通配符兜底模式（单下划线 _）：匹配任意未命中的其他情况，且不绑定变量
        case _:
            return f"[未知指令] 丢弃无法识别的报文: {packet}"


print(dispatch_robot_cmd({"cmd": "move", "x": 1.2, "y": -0.5, "seq": 9}))
print(dispatch_robot_cmd({"cmd": "grasp", "force": 18.5}))
print(dispatch_robot_cmd({"cmd": "grasp", "force": 95.0}))
print(dispatch_robot_cmd("reboot"))
```

运行输出：

```text
[导航态] 前往目标航点 (1.20, -0.50) m
[抓取态] 夹爪闭合，目标夹持力 18.5 N
[拒绝执行] 请求夹持力 95.0 N 超出安全范围 (0, 40] N！
[未知指令] 丢弃无法识别的报文: reboot
```

### 3.3 新手必知避坑细节与适用边界

在写 `match / case` 时，请牢记两个关键细节：

1. **`case` 里的裸变量名是“捕获赋值”，不是“相等比较”！** 假如你在外面定义了 `STOP_CODE = 99`，然后写 `case STOP_CODE:`，Python **不会**去比较报文是不是 `99`，而是把报文的值直接赋给一个叫 `STOP_CODE` 的变量并永远匹配成功！如果要匹配已知常量，要么直接写字面量 `case 99:`，要么配合守卫写 `case code if code == STOP_CODE:`。
2. **不要用 `match` 强行替代所有 `if`**：单纯的数值大小比较（如电量分级）用 `if / elif` 最直观；当你在解析传感器协议帧、JSON 指令字典、多形态任务状态机时，`match / case` 才是无可替代的利器。

---

## 4. `for` 循环与序列遍历工具箱：`range`、`enumerate` 与 `zip`

### 4.1 `for ... in ...`：按顺序逐项取出元素

凡是可以按顺序一项接一项交出元素的对象——比如字符串 `str`、列表 `list`、元组 `tuple`——在 Python 中统称为**可迭代对象（Iterable）**。`for` 循环的语法极其贴近自然语言：

```python
joint_names = ["shoulder", "elbow", "wrist"]

for name in joint_names:
    print(f"正在初始化关节: {name}")
```

解释器在幕后自动完成三件事：从 `joint_names` 取出第 1 项 `"shoulder"` 贴上标签 `name`，执行缩进块；回到开头取第 2 项 `"elbow"` 贴给 `name`，再执行缩进块；直到全部取完，自动平顺退出循环。无需像传统语言那样手动写下标 `i = 0; i < 3; i++`，从根源上杜绝了“下标多算一位导致越界崩溃”的经典隐患。

### 4.2 `range()`：按需吐出整数的惰性序列器

当我们确实需要“重复执行固定次数”或生成一串等差整数时，使用内置的 **`range()`**。它支持三种调用姿势，且**严格遵守与切片完全一致的“左闭右开 `[start, stop)`”规则（包含起点 `start`，绝不包含终点 `stop`！）**：

- **`range(stop)`**：从 `0` 开始数到 `stop - 1`（共 `stop` 个整数）。例如 `range(4)` 依次产出 `0, 1, 2, 3`。
- **`range(start, stop)`**：从 `start` 数到 `stop - 1`。例如 `range(2, 6)` 产出 `2, 3, 4, 5`。
- **`range(start, stop, step)`**：每次跨 `step` 步长。步长甚至可以是负数（倒计时）：`range(3, 0, -1)` 产出 `3, 2, 1`。

```python
# 采样 3 次，若循环体内根本用不到序号变量，惯例用单下划线 _ 作占位名
for _ in range(3):
    print("采集一帧传感器基准零偏...")

# 每隔 2 步打印控制步号：0, 2, 4, 6
for step in range(0, 8, 2):
    print(f"step={step}", end=" ")
print()  # 换行
```

> **底层亮点**：`range(10_000_000)` 并不会傻乎乎地在内存里先造出一千万个整数撑爆内存！它只是一台极轻量的“按需算号器”，只记住起点、终点和步长，循环要下一个数时才现算下一个数。

### 4.3 `enumerate()`：优雅地同时拿到“序号 + 元素”

遍历列表时经常既想要元素本身，又想知道它是第几个。新手容易退回反模式 `for i in range(len(joint_names)):`，然后再用 `joint_names[i]` 去取元素。Python 提供了专门的内置工具 **`enumerate(可迭代对象, start=起始编号)`**，每次迭代直接打包吐出 `(序号, 元素)` 一对值，配合多重解包一气呵成：

```python
joint_names = ["hip_pitch", "hip_roll", "knee"]

# 默认 start=0（硬件通道号从 0 算起）；若是打印给人类看的排行榜可设 start=1
for channel_id, name in enumerate(joint_names, start=0):
    print(f"电机通道 #{channel_id} -> {name}")
```

### 4.4 `zip()`：多条序列并肩齐步走（务必警惕静默截断！）

在机器人编程中，我们经常手握两个平行列表：一个是关节名列表 `names`，另一个是对应的当前角度列表 `angles_rad`。想把它们配对逐一打印，使用内置函数 **`zip()`**（像拉链一样把左右两排齿逐对咬合）：

```python
names = ["shoulder", "elbow", "wrist"]
angles_rad = [0.12, -0.85, 0.40]

for name, q_rad in zip(names, angles_rad, strict=True):
    print(f"{name}: {q_rad:+.2f} rad")
```

这里藏着一个**具身工程必须高度警惕的细节**：默认的 `zip(a, b)` 在左右长度不一致时，会**一声不吭地按最短的那个截断**，把多出来的元素悄悄丢弃！想象一下，6 自由度机械臂由于上游 Bug 只传来了 5 个目标角度，不加防护的 `zip` 会让前 5 个关节照常运动、第 6 个腕关节僵死在原地却毫无报错。

因此，在 Python 3.10+ 中，**只要多条序列在物理语义上必须等长，请一律加上关键字参数 `strict=True`**：一旦长度不匹配，程序会立即报错拦截，绝不带病运行（若你想提前温和拦截而不触发报错，也可以在循环前先写 `if len(names) != len(angles_rad):` 做守卫检查）。

### 4.5 遍历铁律：绝不在 `for` 循环某列表的同时增删该列表本身

假设列表 `temps = [82, 85, 60]`，你想删掉所有超过 `80` 度的异常记录。如果在 `for t in temps:` 循环内部直接对 `temps` 执行删除操作，删掉第 0 号元素 `82` 的瞬间，原本在第 1 号位置的 `85` 会自动左移补位到第 0 号，而循环指针下一步却跨到了第 1 号（`60`）——结果 **`85` 被完美漏网跳过了**！

安全做法永远是：**保持原列表不动，把满足保留条件的元素挑出来装进一个全新列表**（这也正是第 6 节“列表推导式”最擅长的工作）。

---

## 5. `while` 循环与跳转控制：`break`、`continue`、`pass` 与 `else`

### 5.1 `while` 循环：状态驱动的闭环心跳与防死循环熔断

什么时候用 `for`，什么时候用 `while`？口诀很简单：**已知要遍历的数据集合或固定次数用 `for`；事先不知道要跑多少步，只知道“只要尚未达标就继续跑”用 `while`！**

编写任何一个安全的 `while` 循环，都必须具备**四要素**：（1）循环前的初始状态；（2）清晰的循环继续条件；（3）循环体内部推进状态的语句（否则条件永远为真，就会卡死在**无限死循环**里，在终端遇到死循环可按 `Ctrl + C` 强行中止）；（4）工程级的**最大步数看门狗（`max_steps`）**。

现在，让我们兑现第 01 章末尾留下的承诺——把第 01 章手动调用三次的单关节归位逻辑，升级为**真正的自动闭环控制循环**！

```python
import math

q_curr_rad = 0.35      # 初始关节位置：+0.35 rad
q_goal_rad = 0.00      # 目标位置：归零 0.00 rad
max_step_rad = 0.15    # 单步最大转动限幅：0.15 rad
goal_tol_rad = 1e-3    # 到位容差：0.001 rad

step = 0
max_steps = 20         # 看门狗熔断上限：防止硬件卡死导致程序永久挂起
is_converged = math.isclose(q_curr_rad, q_goal_rad, abs_tol=goal_tol_rad)

while (not is_converged) and (step < max_steps):
    step += 1
    error_rad = q_goal_rad - q_curr_rad
    delta_rad = max(-max_step_rad, min(error_rad, max_step_rad))
    q_curr_rad += delta_rad
    is_converged = math.isclose(q_curr_rad, q_goal_rad, abs_tol=goal_tol_rad)
    print(f"[Step {step:02d}] q = {q_curr_rad:+.4f} rad | 到位 = {is_converged}")
```

运行输出：

```text
[Step 01] q = +0.2000 rad | 到位 = False
[Step 02] q = +0.0500 rad | 到位 = False
[Step 03] q = +0.0000 rad | 到位 = True
```

看，无论初始偏差是 `0.35` 弧度还是 `2.80` 弧度，这段闭环代码都会自动一步步限速逼近目标，并在精准收敛的第 3 步稳稳退出循环！这就是强化学习（Gymnasium / Isaac Lab）与真实机器人主控循环的标准原型：`while not terminated and step < max_steps:`。

### 5.2 循环控制三剑客：`break`、`continue` 与 `pass`

在 `for` 或 `while` 循环体内部，有三个名字容易让初学者混淆的关键字。我们先看轨道流向图，再用代码一锤定音：

```text
  进入本轮循环 ──> 语句 1
                    │
         ┌──────────┼──────────┐
         ▼          ▼          ▼
     [ break ]  [continue]  [ pass ]
         │          │          │ (什么也不做，继续往下走!)
         │          │          ▼
         │          │        语句 2
         │          ▼          │
         │     回到循环开头 <──┘
         ▼     进入下一轮!
   彻底跳出当前循环!
```

1. **`break`（紧急逃生门）**：立即彻底终止**当前所在的最内层循环**，跳到循环块外面的下一行代码。
2. **`continue`（跳过本帧）**：放弃本轮循环后面还没执行的语句，立刻回到循环顶部开始**下一轮**迭代。
3. **`pass`（纯语法空占位符）**：**字面意思就是“什么都不干，直接往下走”**！为什么需要它？因为 Python 规定冒号 `:` 后面缩进块不能为空（空着会报 `IndentationError`）。当你搭框架时还没想好某个分支写什么，填一个 `pass` 让语法先合法通过。**切记：`pass` 绝不会跳过本轮剩余语句，它绝不等于 `continue`！**

```python
sensor_stream = [1.2, None, 0.9, -999.0, 0.8]  # None 代表丢包，-999.0 代表硬件故障码
valid_readings = []

for val in sensor_stream:
    if val is None:
        continue          # 偶发丢包：跳过本轮后面的追加操作，直接看下一帧
    if val < 0.0:
        print(f"检测到硬件故障码 {val}，紧急中止采集！")
        break             # 严重故障：直接掀翻退出整个循环，0.8 不会再被读取
    if val > 1.0:
        pass              # 预留位置：未来在此添加远距离衰减补偿，目前啥也不干继续往下走
    valid_readings.append(val)  # .append() 把有效值追加到列表末尾

print("已采集有效数据:", valid_readings)
```

运行输出：

```text
检测到硬件故障码 -999.0，紧急中止采集！
已采集有效数据: [1.2, 0.9]
```

### 5.3 循环的 `else` 子句：把它读作 `nobreak`（全程未跳出）

Python 有一个独具特色却常被误解的语法：`for` 和 `while` 循环后面也可以跟一个同级缩进的 `else:` 块！

许多新手望文生义，误以为它是“列表为空时执行”或“最后一轮执行”。其实它的规则极其纯粹：**只要循环是“自然走完全程（或条件自然变假）”结束的，没有在半途被 `break` 强行打断，就会执行 `else` 块；一旦中途触发了 `break`，连同循环体和 `else` 块一起跳过！**

因此，在脑海里把循环后面的 `else` 直接翻译成 **`nobreak`（未曾 `break`）**，瞬间豁然开朗！它最经典的舞台是**轨迹碰撞安全校验**——无需额外维护一个 `has_collision = False` 标志变量：

```python
planned_clearances_m = [0.65, 0.48, 0.52, 0.70]  # 规划路径各航点离障碍物的净空距离
SAFE_MARGIN_M = 0.25

for idx, dist_m in enumerate(planned_clearances_m):
    if dist_m < SAFE_MARGIN_M:
        print(f"航点 #{idx} 净空仅 {dist_m} m，发生碰撞风险，驳回轨迹！")
        break
else:
    # 只有当上面所有航点全部安全检查完毕、一次都没触发 break 时，才放行！
    print("全程航点净空校验通过，下发控制器执行。")
```

（工程提示：如果把这段搜索逻辑封装在函数里，遇到风险直接 `return False`、循环结束后 `return True`，往往比 `for...else` 更直观，团队协作中两种写法都值得掌握。）

### 5.4 嵌套循环与时间成本直觉

循环里面还可以再套一层循环。处理小型二维栅格地图（如遍历 `3` 行 `4` 列的地面高度采样点）时，双层循环非常自然：

```python
grid_heights = [
    [0.00, 0.02],
    [0.01, 0.18],
]

for row_idx, row in enumerate(grid_heights):
    for col_idx, h_m in enumerate(row):
        if h_m > 0.15:
            print(f"发现凸起障碍：第 {row_idx} 行, 第 {col_idx} 列, 高度 {h_m} m")
```

但请建立敏锐的**乘法成本直觉**：外层跑 `M` 次、内层跑 `N` 次，内层语句总共要执行 $M \times N$ 次！如果 `M` 和 `N` 都是 `100`，不过一万次运算，Python 眨眼算完；但如果拿着两份各含 `100_000` 帧的时间戳列表做双层 `for` 暴力比对，$10^5 \times 10^5 = 10^{10}$（一百亿次）会让程序当场卡死好几分钟！遇到大规模查找匹配，第 04 章的集合 `set` 与字典 `dict` 能将耗时从几分钟直接降到几毫秒；遇到百万级矩阵运算，第 15 章的 NumPy 向量化将彻底接管双层循环。另外请留意：内层循环里的 `break` **只跳出内层循环本身**，外层循环仍会继续进入下一行。

---

## 6. 推导式（Comprehensions）：一行完成“过滤 + 映射”的数据流水线

### 6.1 列表推导式：把四行“循环收集模板”浓缩为一句声明

日常数据处理中，十次循环里有七次都在重复同一个四行套路：“建个空列表 → `for` 遍历旧数据 → `if` 挑出合格项 → 算出新值 `.append()` 塞进去”。Python 为此提供了优雅至极的语法糖——**列表推导式（List Comprehension）**。

让我们通过**激光雷达（LiDAR）原始测距清洗**来对照拆解它的骨架。2D 激光雷达扫一圈返回一串距离数组，但真实硬件经常夹杂两类废数据：`0.0`（紧贴镜头盲区或未收到回波）和 `>= 12.0`（超出最大量程的无穷远噪点）：

```python
raw_lidar_m = [0.0, 1.256, 3.402, 99.9, 0.08, 0.851, 15.0]

# 传统四行写法：关注“一步步怎么往空列表里塞”
clean_loop = []
for r in raw_lidar_m:
    if 0.15 <= r < 12.0:
        clean_loop.append(round(r, 2))

# 列表推导式写法：一行直接声明“我要一个由什么构成的新列表”
clean_comp = [round(r, 2) for r in raw_lidar_m if 0.15 <= r < 12.0]

print(clean_comp)  # [1.26, 3.4, 0.85]
```

初学者读列表推导式永不迷路的诀窍，是看清方括号内三段积木的**真实执行顺序**：

```text
  [  round(r, 2)      for r in raw_lidar_m      if 0.15 <= r < 12.0  ]
     ───────────      ────────────────────      ───────────────────
    ③ 最终映射变换       ① 从数据源逐项取出 r       ② 守门过滤（真才放行）
```

### 6.2 极易混淆的语法细节：“末尾 `if` 过滤” vs “开头 `if...else` 替换”

很多同学写推导式时会问：*“如果我不想删掉超量程的 `99.9`（因为雷达固定 360 个角度槽位不能少），而是想把超过 `12.0` 米的值截断替换成上限 `12.0`，该怎么写？”*

请严格区分这两种截然不同的需求与位置：

- **过滤剔除（元素个数可能变少）**——`if` 写在 **`for` 的最右边**，不带 `else`：
  `[r for r in raw_lidar_m if r < 12.0]`
- **全员保留并按条件替换值（元素个数完全不变）**——把第 2.4 节学的三元条件表达式写在 **`for` 的最左边**（充当映射表达式）：
  `[r if r < 12.0 else 12.0 for r in raw_lidar_m]`

### 6.3 字典推导式与集合推导式

只要把外层的方括号 `[]` 换成花括号 `{}`，同样的流水线思想立刻延伸到**字典推导式**与**集合推导式**：

```python
joint_names = ["hip", "knee", "ankle"]
joint_deg = [30.0, -60.0, 15.0]

# 1. 字典推导式 {键表达式: 值表达式 for ...}：将角度批量转为弧度并建表
deg_to_rad_map = {
    name: round(deg * 3.14159265 / 180.0, 4)
    for name, deg in zip(joint_names, joint_deg, strict=True)
}
print(deg_to_rad_map)  # {'hip': 0.5236, 'knee': -1.0472, 'ankle': 0.2618}

# 2. 集合推导式 {元素表达式 for ...}：提取活跃传感器前缀并自动去重
topics = ["/go2/imu/data", "/go2/lidar/scan", "/go2/imu/mag"]
sensor_types = {t.split("/")[2] for t in topics}
print(sorted(sensor_types))  # ['imu', 'lidar']（用 sorted 排序以便固定顺序展示）
```

顺带提一个高频技巧：当你在 `if` 条件中检查某个状态是否属于好几个合法状态之一时，直接写成员判断 **`if state in {"idle", "ready", "cruising"}:`**，不仅比写三个 `or` 清爽得多，而且集合 `{...}` 的查找速度极快！

### 6.4 推导式的可读性红线：拒绝“炫技式一行天书”

推导式虽甜，却绝不能贪杯。请遵守工程界的**可读性红线**：

- **甜点区**：单层 `for` 循环 + 可选的单个 `if` 过滤 + 简短无副作用的变换表达式。
- **禁区**：**严禁写三层及以上的嵌套推导式**；严禁为了凑一行而在推导式里调用 `[print(x) for x in items]`（既浪费内存造了一堆 `[None, None, ...]` 垃圾列表，又违背了推导式“构造新容器”的本意——有打印或修改外部状态的副作用时，一律写普通 `for` 循环！）。

（小预告：如果你在代码里看到把方括号换成圆括号的 `sum(x * x for x in range(1000))`，那不是“元组推导式”，而是按需计算、零内存膨胀的**生成器表达式**，我们将在下一章第 03 章揭开它的面纱！）

---

## 7. 最小综合演练：移动机器人状态机分发、雷达清洗与闭环巡航

现在，我们将本章所学的全部主干武器——**列表推导式清洗噪点、`match / case` 状态机报文解析、守卫式安全判定、`while` 自动闭环循环、`break` 急停跳出与 `for...else` 日志审计**——融合成一个 100% 纯标准库可直接运行的室内送货小车仿真脚本！

```python
import math


def parse_command(packet: dict) -> tuple[str, float]:
    """用 match/case 解析上位机指令字典，返回 (模式名, 目标位置_m)。"""
    match packet:
        case {"cmd": "estop"}:
            return ("ESTOP", 0.0)
        case {"cmd": "goto", "x_m": target_x} if 0.0 <= target_x <= 10.0:
            return ("CRUISE", float(target_x))
        case _:
            return ("INVALID", 0.0)


# 模拟上位机发来的导航指令，以及沿途每一步激光雷达扫到的原始测距帧
cmd_packet = {"cmd": "goto", "x_m": 0.60}
lidar_frames = [
    [0.0, 1.80, 1.52, 99.9],  # 第 1 步雷达原始数据（含 0.0 盲区噪点与 99.9 超量程点）
    [0.0, 1.10, 0.95, 99.9],  # 第 2 步雷达原始数据
    [0.0, 0.85, 0.72, 99.9],  # 第 3 步雷达原始数据
]

mode, goal_x_m = parse_command(cmd_packet)
pos_x_m = 0.00
max_step_m = 0.25
step = 0
event_log = []

if mode != "CRUISE":
    print(f"指令未放行，当前状态: {mode}")
else:
    while (not math.isclose(pos_x_m, goal_x_m, abs_tol=1e-3)) and step < len(lidar_frames):
        # 1. 用列表推导式清洗当前步雷达帧，剔除盲区(<0.1m)与超量程(>=12.0m)噪点
        valid_dists = [d for d in lidar_frames[step] if 0.10 <= d < 12.0]
        min_clearance_m = min(valid_dists) if valid_dists else 0.0
        step += 1

        # 2. 安全门禁：前方最近障碍物不足 0.30 m 时立即触发 break 紧急刹停
        if min_clearance_m < 0.30:
            event_log.append("OBSTACLE_STOP")
            print(f"[Step {step}] 前方净空 {min_clearance_m:.2f} m 过近，紧急刹停！")
            break

        # 3. 限幅推进底盘位置
        delta_m = max(-max_step_m, min(goal_x_m - pos_x_m, max_step_m))
        pos_x_m += delta_m
        event_log.append("OK")
        print(f"[Step {step}] 净空={min_clearance_m:.2f} m -> 小车推进至 x={pos_x_m:.2f} m")

# 4. 用 for...else 审计全程运行日志是否零异常
for tag in event_log:
    if tag != "OK":
        print("巡航审计：途中曾触发安全接管。")
        break
else:
    print(f"巡航审计：全程零异常，精准抵达终点 x={pos_x_m:.2f} m！")
```

运行这段脚本，终端输出如下：

```text
[Step 1] 净空=1.52 m -> 小车推进至 x=0.25 m
[Step 2] 净空=0.95 m -> 小车推进至 x=0.50 m
[Step 3] 净空=0.72 m -> 小车推进至 x=0.60 m
巡航审计：全程零异常，精准抵达终点 x=0.60 m！
```

你可以亲手做一个小实验：把上面 `lidar_frames` 第 2 步里的 `0.95` 改成 `0.22` 再跑一次——你会亲眼看到小车在第 2 步瞬间触发 `break` 刹停在 `x=0.25 m` 处，并且底部的 `for...else` 审计准确捕获到安全接管事件！

---

## 8. 具身连接点：从本章通往机器人技术栈

本章构建的控制流骨架，将直接支撑后续核心模块的工程落地：

- **可复用控制算子与流式数据管道**：当状态机分支越来越丰富时，进入下一章 [03 · 函数、参数、装饰器与生成器](./03-Functions.md)，我们将把每个动作分支封装为独立技能函数，并用 `yield` 生成器流式喂入海量遥操作轨迹。
- **高效容器加速查找与去重**：本章提到嵌套循环的大规模查找瓶颈，将在 [04 · 内置数据结构与常用容器](./04-Data-Structures.md) 与 [数据结构与算法](../cs-foundations/04-数据结构与算法.md) 中通过哈希字典、集合与优先队列彻底化解。
- **从 Python 列表推导式到 GPU 张量布尔掩码**：本章用 `[d for d in raw if 0.10 <= d < 12.0]` 清洗单帧几百个激光点；到了 [15 · NumPy、pandas、可视化与统计](./15-Data-Science.md)，百万级深度相机点云将进化为无显式循环的布尔掩码切片 `points[(points > 0.1) & (points < 12.0)]`。
- **真实机器人状态机与强化学习交互环**：本章的 `match / case` 状态分发与 `while not terminated:` 循环，正是 [ROS 2 通信架构、DDS 实时性与现代控制工程体系](../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 行为树节点以及 [强化学习运动控制：PPO、AMP 与奖励工程艺术](../embodied-core/12-RL-Locomotion-PPO-RMA-and-AMP.md) 环境交互主循环（Rollout Loop）的微缩原型。

---

## 9. 常见误区

- **`if / elif` 阶梯条件顺序写反**：把宽松条件（如 `score >= 60`）放在严格条件（如 `score >= 90`）前面，导致高分分支永远无法到达。
- **`while` 循环漏写状态更新或熔断上限**：忘记在循环体内推进计数/状态，或者缺少 `step < max_steps` 保护，导致硬件通信异常时程序永久卡死。
- **误以为 `range(1, 5)` 包含 `5`**：牢记 Python 全域统一的左闭右开原则，`range(1, 5)` 只产出 `1, 2, 3, 4`。
- **使用不带 `strict=True` 的 `zip` 配对关键控制数组**：导致上下游维度不一致时多余关节被静默丢弃，埋下隐蔽的控制事故。
- **混淆 `pass` 与 `continue`**：误以为 `if bad_data: pass` 会跳过本轮后续处理，结果脏数据照常流进了下一行计算。
- **把循环 `else` 误解为“循环没进去才执行”**：循环 `else` 的真正含义是 `nobreak`——只要没有被 `break` 中途打断，哪怕循环跑满了 100 轮也会执行 `else`。
- **边 `for` 遍历列表边直接删除该列表元素**：导致后续元素下标前移补位而漏检；清洗过滤应使用列表推导式构造新列表。

---

## 小结

- 控制流由**顺序、分支、循环**三类结构组合而成；编写分支时优先使用**具名布尔变量**与**守卫式提前返回（Guard Clauses）**，消除损耗工作记忆的深层嵌套。
- `if / elif / else` 擅长数值区间与布尔逻辑判断；Python 3.10+ 的 **`match / case`** 擅长按序列/字典的几何结构匹配并同步解构提取字段。
- 已知数据集合或次数优先用 **`for`**（配合惰性 `range`、带序号的 `enumerate` 与开启 `strict=True` 的 `zip`）；未知步数的收敛控制用 **`while`** 并务必配备 `max_steps` 熔断上限。
- 精确区分跳出整层循环的 `break`、跳过本轮余下语句的 `continue`、空占位的 `pass`，以及代表“全程未触发 `break`”的循环 `else`。
- **推导式**（列表/字典/集合）适合单层过滤与无副作用映射变换；超过两层嵌套或带副作用的操作应果断退回常规 `for` 循环。

---

## 练习与参考答案

1. **为什么判断关节角 `q` 是否落在区间 `(-1.57, 1.57]` 内推荐写 `-1.57 < q <= 1.57`，而在对 `distance_m` 做缺失检查时却不能简写成 `if not distance_m:`？**
   - **参考答案**：Python 原生支持链式比较 `-1.57 < q <= 1.57`，等价于 `(-1.57 < q) and (q <= 1.57)` 且只对 `q` 求值一次，直观不易出错；而当传感器真实测得贴脸距离 `distance_m = 0.0` 时，`not 0.0` 为 `True`，会把合法的零距离误判为“数据缺失”，因此缺失检查必须显式写 `if distance_m is None:`。
2. **在列表推导式中，`[x for x in nums if x > 0]` 与 `[x if x > 0 else 0 for x in nums]` 的输出长度和含义有何本质区别？**
   - **参考答案**：前者 `if` 在 `for` 右侧充当**过滤器**，剔除所有小于等于 `0` 的项，输出列表长度通常会变短；后者 `x if x > 0 else 0` 在 `for` 左侧充当**条件表达式映射**，所有元素全部保留（输出长度与 `nums` 完全相等），只是把非正数替换成了 `0`。
3. **阅读代码：在 `for n in [2, 4, 6]:` 循环里写 `if n == 5: break`，紧跟循环外同级的 `else: print("done")` 会不会打印 `"done"`？如果把列表换成空列表 `[]` 呢？**
   - **参考答案**：两种情况**都会**打印 `"done"`！因为循环 `else` 等价于 `nobreak`（只要未触发 `break` 即执行）：遍历 `[2, 4, 6]` 未遇到 `5` 故未触发 `break`；遍历空列表 `[]` 零次自然结束同样未触发 `break`。
4. **当同时遍历关节名称列表 `names` 和力矩指令列表 `torques` 时，为什么要写成 `zip(names, torques, strict=True)`？**
   - **参考答案**：默认 `zip()` 会按最短序列静默截断，若上游因 Bug 少算了一个力矩值，最后一个关节将收不到指令且没有任何报错；开启 `strict=True` 后，一旦序列长度不一致会立即中止报错，在第一时间暴露维度失配隐患。

---

## 参考与来源

- [Python 官方教程 — More Control Flow Tools (`if`, `for`, `range`, `match`)](https://docs.python.org/3/tutorial/controlflow.html)
- [Python 官方教程 — Data Structures: List Comprehensions & Looping Techniques](https://docs.python.org/3/tutorial/datastructures.html#list-comprehensions)
- [PEP 634 — Structural Pattern Matching: Specification](https://peps.python.org/pep-0634/)
- [PEP 636 — Structural Pattern Matching: Tutorial](https://peps.python.org/pep-0636/)
- [PEP 618 — Add Optional Length-Checking To `zip`](https://peps.python.org/pep-0618/)
