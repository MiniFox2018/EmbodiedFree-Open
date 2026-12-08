# 06 · 模块、包、虚拟环境与依赖管理

> **学习目标**：从零掌握 Python 模块（`.py`）与包（`src/` 目录结构与 `__init__.py`）的组织方式，彻底理解 `import` 缓存机制、`if __name__ == "__main__":` 入口守卫与 `sys.path` 搜索规则，熟练操作 `venv` 虚拟环境、`pip` 可编辑安装与现代 `pyproject.toml` 标准，并攻克机器人开发中“ROS 2 系统环境与虚拟环境冲突”的头号工程难题。

> **前置建议**：建议先完成 [03 · 函数、参数、装饰器与生成器](./03-Functions.md) 与 [05 · 字符串、正则、文本与 Unicode](./05-Strings.md)。

---

## 1. 为什么要拆文件？从单脚本到“模块化航空插头”

### 1.1 单文件膨胀危机与模块（Module）的诞生

在前面的章节里，我们的代码都写在单个 `.py` 文件中，几十行就能跑通。但在真实的具身机器人项目里，你要同时处理单位换算、正逆运动学计算、串口报文校验、安全限幅与日志记录——如果把三千行代码全塞进一个 `robot_all_in_one.py`，灾难很快就会降临：

- **工作记忆过载**：人类大脑的工作记忆一次只能清晰追踪 4 到 7 个逻辑块，面对几千行的滚屏文件，找一个函数就像在杂乱无章的仓库里翻找一颗螺丝；
- **命名冲突与牵一发而动全身**：不同功能块很容易起出重名的辅助函数，改一处逻辑可能意外弄坏八百行外的另一段代码；
- **无法跨项目复用**：下次做新机械臂想借用“角度转弧度”函数时，只能笨拙地复制粘贴。

Python 的解法极其自然：**把相关的函数和常量单独存成一个 `.py` 文件，这个文件天生就是一个模块（Module）！** 文件名去掉 `.py` 后缀，就是模块的名字（因此模块文件名必须符合 Python 标识符规范：全小写字母加下划线 `snake_case`，如 `kinematics.py`，**切勿在文件名里用连字符 `-` 如 `arm-utils.py`，否则无法 `import`！**）。

如果把单体大脚本比作“所有电线焊死在一块电路板上的老式收音机”，那么模块化设计就是现代工业机器人的**模块化航空插头**——手腕相机坏了拔下插头就能单独更换或测试，绝不需要把整条机械臂拆散重焊。

### 1.2 包（Package）与现代 `src/` 工程目录布局

当模块数量从三五个增长到二三十个时，我们还需要用文件夹把模块分门别类地收纳起来——**带有命名空间层级的模块文件夹，就叫做包（Package）**。

在现代 Python 工程中，最受推崇的标准目录结构是 **`src/` 布局（Src Layout）**。来看一个机械臂工具包 `arm_toolkit` 的标准骨架：

```text
arm-toolkit-project/          # 项目根目录（放配置文件、Git 仓库，不直接等于包名）
├── pyproject.toml            # 现代项目唯一标准元数据与依赖声明身份证
├── README.md                 # 项目说明文档
├── .gitignore                # Git 忽略规则（必须排除 .venv/ 和 __pycache__/）
├── src/                      # 源码隔离层
│   └── arm_toolkit/          # 真正的顶层 Python 包（import arm_toolkit）
│       ├── __init__.py       # 包初始化入口与公开 API 门面
│       ├── units.py          # 子模块：物理量纲与弧度换算
│       └── kinematics.py     # 子模块：机械臂运动学计算
└── tests/                    # 独立测试目录
    └── test_kinematics.py
```

初学者常问两个关键问题：

1. **为什么非要在外面多套一层 `src/` 目录，而不直接把 `arm_toolkit/` 放在根目录下？**
   答案是为了防止“虚假测试通过”。如果不套 `src/`，当你在项目根目录运行测试时，Python 默认会优先从**当前工作目录**直接导入裸文件夹 `arm_toolkit/`，哪怕你的打包配置漏掉了文件也能侥幸跑通，等别人安装你的包时却当场崩溃。套上 `src/` 后，未经过正式安装（稍后将学的 `pip install -e .`）根本无法直接导入，强制保证了“你开发测试的环境，与用户安装后的真实环境 100% 一致”。
2. **`__init__.py` 文件是干什么用的？可以删掉吗？**
   虽然 Python 3.3+ 引入了无需 `__init__.py` 的“隐式命名空间包（Namespace Package，常用于跨多个仓库拆分超大型插件体系）”，但在 **99% 的常规工程包中，请务必保留 `__init__.py`**（哪怕里面暂时是空的）。它是告诉人类与工具“这是一个正式的常规包（Regular Package）”的明确边界标志，同时负责管控对外公开的接口门面。

---

## 2. `import` 导入全解、缓存机制与门面控制

### 2.1 四种合法导入姿势与一条严令禁止

把别的模块里的工具请进当前文件，有四种标准语法，各有明确分工：

```python
# 1. 导入整个模块：调用时带模块名前缀，来源最清晰（推荐！）
import math
print(round(math.cos(0.0), 4))  # 1.0

# 2. 从模块中精确点名导入特定函数或常量：省去长前缀
from pathlib import Path
cfg_path = Path("config/robot.yaml")

# 3. 导入模块并起社区约定俗成的简短别名（如 numpy -> np）
import statistics as stats
print(stats.mean([1.2, 1.5, 1.8]))  # 1.5

# 4. 包内相对导入（仅限在包内部的模块之间使用！）
# 在 src/arm_toolkit/kinematics.py 中引用同级 units.py：
# from .units import deg_to_rad      # 单点 . 表示当前所在包目录
# from ..common import clamp         # 双点 .. 表示上一级父包目录
```

与此同时，请牢记一条工程铁律：**在正式代码中，严禁使用星号通配导入 `from module import *`！**
为什么？假设你先写了 `from math import *`，紧接着又写了 `from my_sensor_lib import *`——如果 `my_sensor_lib` 里恰好也有一个同名函数叫 `sin` 或 `log`，它会**悄无声息地覆盖掉**标准库的同名函数！不仅代码阅读者和编辑器无法判断某个函数究竟从哪冒出来的，调试排错更是如同大海捞针。

### 2.2 首次导入背后发生了什么？`sys.modules` 缓存与 `__pycache__`

许多新手以为每次写 `import units`，Python 都会去硬盘把 `units.py` 重新读一遍、重新运行一遍。**完全不是！**

当解释器执行 `import units` 时，底层严格按三步走：

1. **先查内存缓存表 `sys.modules`**：`sys.modules` 是一个全局字典，记录了当前进程已经加载过的所有模块。如果 `"units"` 已经在字典里，**直接把缓存的模块对象交给你，耗时近乎为零，且绝不重复执行模块顶层代码**！
2. **编译字节码并缓存到 `__pycache__/`**：如果是首次导入，Python 找到源码文件，先将其编译成字节码（自动保存在同目录的 `__pycache__/units.cpython-312.pyc` 中，加速下次启动），然后创建空的模块对象提前放进 `sys.modules`。
3. **从头到尾执行一次模块源码**：运行 `units.py` 顶层的全部语句，把定义好的函数和常量挂载到该模块对象上。

我们可以用内置模块 `sys` 亲眼验证这一机制：

```python
import sys
import math

# math 模块对象已经被稳稳缓存在 sys.modules 字典中
print("math" in sys.modules)          # True
print(sys.modules["math"] is math)    # True
```

（注：如果你在 REPL 交互实验中途修改了 `.py` 源码，想不重启 REPL 强制重新加载，可以临时调用标准库 `import importlib; importlib.reload(my_mod)`；但在正式机器人控制程序中，**绝不要把 `reload` 当作线上热更新手段**，因为它不会自动更新旧对象引用，极易引发状态撕裂。）

### 2.3 用 `__init__.py` 与 `__all__` 打造干净的包门面

一个设计精良的软件包，不该强迫使用者去翻找内部每一层子文件名（如 `from arm_toolkit.internal_v2.kinematics_impl import forward_2d`）。我们可以在 `src/arm_toolkit/__init__.py` 中把最核心、最稳定的三五个高频函数“重导出（Re-export）”到包顶层，并用 `__all__` 列表显式声明公开 API 名单：

```python
# 文件位置：src/arm_toolkit/__init__.py
"""arm_toolkit：轻量级平面机械臂运动学计算工具包。"""

from .kinematics import forward_kinematics_2d
from .units import deg_to_rad, rad_to_deg

__version__ = "0.1.0"
__all__ = ["deg_to_rad", "rad_to_deg", "forward_kinematics_2d"]
```

这样一来，外部用户只需优雅地写一行 `from arm_toolkit import deg_to_rad, forward_kinematics_2d` 即可调用，日后你重构内部子文件拆合时，外部用户的代码一行都不用改！

### 2.4 拆文件常见暗礁：循环导入（Circular Import）与单向依赖图

初学者第一次把大脚本拆成两个文件时，十有八九会撞见这样一个报错：`ImportError: cannot import name '...' from partially initialized module '...' (most likely due to a circular import)`。

结合 2.2 节的 `sys.modules` 机制，一秒就能看穿它的成因：假设 `controller.py` 第一行写了 `from logger_helper import log_state`，而 `logger_helper.py` 第一行又反过来写了 `from controller import MAX_TORQUE`——

1. Python 开始执行 `controller.py`，先往 `sys.modules` 放一个**空壳** `controller` 对象，还没来得及往下走到定义 `MAX_TORQUE` 的那一行，就先跳去加载 `logger_helper.py`；
2. `logger_helper.py` 第一行要求从 `controller` 里拿 `MAX_TORQUE`，Python 一查 `sys.modules` 发现 `controller` 已经在里面了，直接把这个**还没执行完的半成品空壳**递过去——里面当然还没有 `MAX_TORQUE`，当场崩溃！

**根治法则（构建单向有向无环图 DAG）**：模块之间的依赖箭头应当像瀑布一样**严格从高层流向底层，绝不互相咬尾**。一旦发现 A 和 B 都需要对方里的某个常量或辅助函数（如 `MAX_TORQUE` 或单位换算），立刻把它下沉抽离到第三个零依赖的底层基础模块（如 `units.py` 或 `constants.py`）中，让 A 和 B 同时单向导入该基础模块即可。

---

## 3. 彻底讲透 `if __name__ == "__main__":`：守住电机不乱动的闸门

几乎所有规范的 Python 脚本底部，都会写着一句看似神秘的咒语：`if __name__ == "__main__":`。很多初学者只会机械照抄，却不知道漏写它在机器人工程里会闯出多大的祸。

### 3.1 `__name__` 变量的双面身份

Python 解释器在加载每一个 `.py` 文件前，都会自动往该文件里塞入一个内置字符串变量 **`__name__`**，但它的值取决于**这个文件是怎么被启动的**：

- **场景 A（作为主程序直接运行）**：你在终端敲 `python3 motor_check.py` 直接运行它。此时 Python 把它封为全场唯一的主角，令其 **`__name__ == "__main__"`**。
- **场景 B（作为工具模块被别人导入）**：你在另一个脚本里写 `import motor_check` 借用它的函数。此时它只是配角，Python 会把它的真实模块名赋给它，即 **`__name__ == "motor_check"`**（若在包内则是 `"arm_toolkit.motor_check"`）！

### 3.2 具身惊魂现场：没有入口守卫会发生什么？

假设一位同学写了下面这个**错误示范**的 `motor_utils.py`，既定义了单位换算函数，又顺手在文件最底下顶格写了两行电机自检代码：

```python
# ❌ 危险反例：motor_utils.py（未加 __name__ 入口保护！）
def deg_to_rad(deg: float) -> float:
    return deg * 3.141592653589793 / 180.0


# 糟糕！下面这两行顶格写在了模块全局层！
print("⚠️ 警告：正在向 1 号关节电机发送扭矩脉冲做上电自检...")
```

第二天，队友在编写纯离线数据分析脚本时，仅仅在第一行写了一句 `from motor_utils import deg_to_rad`——记得上一节讲的吗？**首次 `import` 会把模块顶层代码从头到尾执行一遍！** 结果数据分析还没开始，实验室桌上连着电的真机机械臂突然猛抽了一下！

把自检和演示逻辑放进 `if __name__ == "__main__":` 守卫函数 `main()` 内，隐患瞬间清零：

```python
# ✅ 工程标准写法：motor_utils.py
def deg_to_rad(deg: float) -> float:
    """将角度转换为弧度。"""
    return deg * 3.141592653589793 / 180.0


def main() -> None:
    """仅在直接运行本脚本时执行的自检入口。"""
    sample_rad = deg_to_rad(90.0)
    print(f"[自检模式] __name__={__name__} | 90 deg = {sample_rad:.4f} rad")


if __name__ == "__main__":
    main()
```

现在分工无比清晰：自己敲 `python3 motor_utils.py` 调试时，`__name__` 等于 `"__main__"`，`main()` 正常运行；队友 `from motor_utils import deg_to_rad` 导入时，`__name__` 等于 `"motor_utils"`，`if` 条件为 `False`，自检代码纹丝不动！（小技巧：当模块位于包 `arm_toolkit` 内部且使用了相对导入时，不要直接跑 `python3 src/arm_toolkit/kinematics.py`，而应在项目根目录下用 **`python3 -m arm_toolkit.kinematics`** 以包模块模式启动，这样包上下文与 `__main__` 入口能完美兼得。）

---

## 4. `sys.path` 搜索路径与可编辑安装（Editable Install）

### 4.1 Python 去哪里找你 `import` 的模块？

当你写下 `import something` 且它不在 `sys.modules` 缓存中时，Python 会顺着 **`sys.path`**（一个由目录字符串组成的列表）从前到后依次翻找：

1. **当前执行的入口脚本所在目录**（如果在交互式 REPL 中，则是当前工作目录 `""`）；
2. 环境变量 **`PYTHONPATH`** 中额外指定的目录（若有设置）；
3. **Python 标准库目录**（随解释器自带）；
4. **当前环境的第三方包目录 `site-packages`**（`pip install` 装进去的所有包都住在这里）。

> **新手头号陷阱：千万别给自己的脚本起名叫标准库或第三方库的名字！**
> 因为第 1 顺位永远是“当前脚本所在目录”！如果你新建了一个练习文件取名叫 `math.py`、`random.py`、`serial.py` 或 `mujoco.py`，随后在里面写 `import math; math.sin(1.0)`——Python 在第 1 步就会把**你自己写的这个半成品 `math.py`** 当成官方 `math` 导入进来，当场报出令人抓狂的 `AttributeError: module 'math' has no attribute 'sin' (most likely due to a circular import)`！遇到这句报错，先低头检查你的文件名（以及同目录下残留的同名 `.py`）！

### 4.2 告别 `sys.path.append("../..")` 膏药，拥抱 `pip install -e .`

当项目有了 `src/` 和 `tests/` 两层目录后，很多教程会教新手在脚本开头硬塞两行脏补丁：`sys.path.append("../../src")`。**在正规工程中，这属于严令禁止的“狗皮膏药”**：一旦你把脚本挪个文件夹，或者同事在别的目录下运行它，相对路径立刻失效崩溃，编辑器代码补全也会全部失灵。

现代 Python 工程的**唯一正解**，是在激活虚拟环境后，在包含 `pyproject.toml` 的项目根目录下执行一次**可编辑安装（Editable Install）**：

```bash
python3 -m pip install -e .
```

这里的 `-e` 代表 `--editable`，`.` 代表当前项目根目录。它不会把你的源码死板地复制一份塞进 `site-packages`，而是在当前环境的 `site-packages` 里放置一张轻量级**路径指针名片**，直接指向你的 `src/arm_toolkit/` 目录！从此：

- 无论你在电脑哪个目录运行脚本或测试，都能直接 `import arm_toolkit`，彻底告别 `sys.path.append`；
- 你在编辑器里随手修改 `src/arm_toolkit/` 下的任何一行代码，**无需重新安装，下一秒运行立刻生效**！

### 4.3 绝对导入 vs 包内相对导入：选型指南与排错

完成了 `pip install -e .` 之后，在 `src/arm_toolkit/kinematics.py` 内部引用隔壁的 `units.py` 时，你有两种写法可选：

- **绝对导入（PEP 8 默认推荐）**：从顶层包名完整写起——`from arm_toolkit.units import deg_to_rad`。无论文件层级多深，一眼就能看清模块全路径，搬移当前文件时也不容易迷路。
- **包内相对导入（适合紧密耦合的子模块簇）**：用句点表示层级——`from .units import deg_to_rad`（`.` 代表当前包，`..` 代表父包；工程上建议最多不超过两层 `..`）。

**高频排错提示**：如果你在写了相对导入 `from .units import ...` 的文件上，直接用文件路径运行 `python3 src/arm_toolkit/kinematics.py`，Python 会报错 `ImportError: attempted relative import with no known parent package`！原因很简单：当你把它当孤立脚本启动时，它的 `__name__` 变成了 `"__main__"`，Python 不知道它隶属于 `arm_toolkit` 这个父包。此时只需改用 **`python3 -m arm_toolkit.kinematics`**（通过模块名启动），相对导入就能丝滑跑通！

---

## 5. “自带电池”：Python 标准库工程全景速查

Python 素有 **“Batteries Included（自带电池）”** 的美誉。在冲动搜索第三方包之前，请先查阅下面这张高频标准库地图——能用零外部依赖的标准库优雅解决的问题，就少引入一份供应链维护负担：

| 工程领域 | 核心内置模块 | 一句话核心用途与后续衔接章节 |
| :--- | :--- | :--- |
| **路径与系统** | `pathlib`, `shutil`, `sys`, `os` | 面向对象跨平台路径拼接与文件搬运（第 08 章精讲），读取命令行与环境变量 |
| **数学与随机数** | `math`, `statistics`, `random` | 三角函数/`isclose` 浮点比对、均值方差统计、仿真随机种子抽样 |
| **容器与函数工具** | `collections`, `itertools`, `functools` | `deque` 环形队列/`Counter`（第 04 章）、排列组合流式迭代、`lru_cache` 缓存（第 11 章） |
| **文本、时间与序列化** | `re`, `datetime`, `time`, `json`, `csv`, `struct` | 正则提取（第 05 章）、高精度单调时钟 `time.perf_counter()`、配置文件与二进制帧解包（第 08 章） |
| **数据结构与接口** | `dataclasses`, `typing`, `abc`, `enum` | 零样板数据类、静态类型提示、`Protocol` 结构化契约（第 07 章）与状态机枚举 |
| **命令行、日志与测试** | `argparse`, `logging`, `unittest` | 构建终端 CLI 参数解析、分级日志系统（第 17 章）与自动化单元测试（第 16 章） |
| **并发与子进程** | `subprocess`, `concurrent.futures`, `asyncio` | 安全调用外部程序、线程池/进程池与异步协程调度（第 12 章） |

```python
import time
from pathlib import Path

# 具身控制测时铁律：测量控制循环耗时永远用单调递增的 time.perf_counter()，不受系统校时跳变影响！
t0 = time.perf_counter()
log_file = Path("logs") / "run_01" / "telemetry.csv"   # 用 / 运算符跨平台优雅拼路径！
elapsed_us = (time.perf_counter() - t0) * 1e6
print(f"路径: {log_file.as_posix()} | 构造耗时: {elapsed_us:.2f} us")
```

---

## 6. 虚拟环境（`venv`）：每个项目的无尘隔离实验舱

### 6.1 为什么绝不能把所有包都装进系统全局 Python？

想象同一台开发机上有两个机器人项目：老款机械臂驱动项目 `Project_A` 强依赖 `numpy 1.26`（一旦升到 `2.0` 旧接口报错），而刚克隆下来的强化学习策略项目 `Project_B` 要求 `numpy >= 2.1`。如果你直接往操作系统的全局 Python 里装包，装好 B 的那一刻，A 就当场瘫痪了——这在工程上被称为**“依赖地狱（Dependency Hell）”**。

**虚拟环境（Virtual Environment）**就像是给每个项目单独建造的一间**无尘隔离实验舱**：每个项目根目录下拥有自己独立的 `.venv` 文件夹，里面有专属的 `site-packages` 包仓库。A 舱装 `1.26`，B 舱装 `2.1`，彼此老死不相往来，删掉项目时只需删掉 `.venv` 文件夹，系统干干净净不留一丝残余。

### 6.2 从零创建、激活、验证与退出 `.venv`

使用 Python 标准库自带的 `venv` 模块，四步即可建好隔离舱（请在你的项目根目录下执行）：

```bash
# 第 1 步：在当前项目下创建名为 .venv 的虚拟环境目录
python3 -m venv .venv

# 第 2 步：激活虚拟环境（注意不同操作系统的命令差异）
source .venv/bin/activate              # macOS / Linux (zsh 或 bash)
# .\.venv\Scripts\Activate.ps1         # Windows PowerShell

# 第 3 步：确认终端提示符前出现 (.venv)，检查当前解释器真实路径并升级 pip
python -c "import sys; print(sys.executable)"
python -m pip install --upgrade pip

# 第 4 步：工作结束想退回普通终端时，随时输入：
deactivate
```

### 6.3 揭秘激活的底层真相与 `.gitignore` 铁律

许多初学者觉得 `source .venv/bin/activate` 像某种神秘结界。其实揭开盖子看本质：**激活命令什么黑魔法都没干，它仅仅是把当前项目的 `.venv/bin` 目录临时插到了当前终端会话环境变量 `PATH` 的最前面！**

正因如此：

- 当你在激活后的终端输入 `python` 时，系统顺着 `PATH` 第一个找到的就是 `.venv/bin/python`，它自然只会去读 `.venv/lib/python3.x/site-packages` 里的包；
- **甚至不执行 `activate`，直接写完整路径 `.venv/bin/python my_script.py` 运行脚本，隔离效果也 100% 完全等价**（在自动化定时任务或 systemd 机器人开机自启服务中，直接写 `.venv/bin/python` 反而是最稳妥的标准写法！）。
- **版本控制铁律：永远不要把 `.venv/` 提交进 Git 仓库！** `.venv` 动辄几百兆甚至数 GB，且内部包含写死本机绝对路径的脚本，换台电脑根本跑不了。新建项目的第一件事，就是在 `.gitignore` 文件里写上 `.venv/` 和 `__pycache__/`。

### 6.4 解剖 `.venv` 内部目录与“三行环境错位诊断处方”

打开 `.venv` 文件夹看一眼，你会发现虚拟环境一点也不神秘，里面只有三样核心物件：

```text
.venv/
├── pyvenv.cfg                        # 极简文本配置：记录底座系统 Python 位置及是否开启 system-site-packages
├── bin/                              # (Windows 下为 Scripts/) 存放当前环境的 python、pip 及命令行入口脚本
└── lib/python3.12/site-packages/     # 当前项目专属的第三方包独立仓库！
```

当你在终端里明明已经 `pip install` 成功，但切到 VS Code 运行按钮或 Jupyter Notebook 里却依然报错 `ModuleNotFoundError` 时，99% 是因为**你装包的终端与你运行代码的编辑器选了不同的解释器**。无需到处瞎猜，直接在报错的代码顶部贴上这三行“听诊器代码”：

```python
import sys

print("当前运行解释器:", sys.executable)
print("Python 版本信息:", sys.version.split()[0])
print("第三方包搜索末项:", sys.path[-1])
```

看一眼打印出来的 `sys.executable` 是不是指向你项目下的 `.venv/bin/python`（如果不是，在 VS Code 右下角点击 Python 版本号切换为 `.venv` 解释器即可瞬间药到病除）。

---

## 7. `pip`、`requirements.txt` 与现代标准 `pyproject.toml`

### 7.1 `pip` 日常核心命令速查

在已激活的虚拟环境中，管理第三方包最常用的六条命令如下（始终保持 `python -m pip` 好习惯）：

```bash
python -m pip install numpy                    # 安装最新稳定版
python -m pip install "scipy>=1.12,<2.0"       # 按兼容版本区间安装（注意加引号防终端误认 < > 为重定向！）
python -m pip list                             # 列出当前环境已安装的所有包及版本
python -m pip show numpy                       # 查看某个包的安装位置、版本与依赖关系
python -m pip uninstall scipy                  # 卸载指定包
python -m pip freeze > requirements.lock.txt   # 导出当前环境全量精确版本快照
```

### 7.2 `pyproject.toml` vs `requirements.txt`：现代项目的标准分工

很多老教程还在教你手写 `setup.py` 或把所有东西都塞进一张 `requirements.txt`。在现代 Python 标准（PEP 517 / PEP 621）中，**`pyproject.toml` 才是项目的唯一核心身份证**：

- **`pyproject.toml`（声明“项目是谁、直接依赖谁”）**：记录包名、版本、要求的最低 Python 版本、你**亲自直接用到**的依赖包及兼容范围，甚至可以直接注册终端命令行工具。老旧的 `setup.py` 仅在维护历史遗留项目或自定义底层 C++ 编译钩子时才会见到，新项目一律用 `pyproject.toml` 起步。
- **锁文件 / `requirements.txt`（锁定“部署时每一个零件的精确批次号”）**：当你安装 3 个直接依赖时，它们背后可能顺带拉下 30 个间接依赖（传递依赖）。上线部署到真机时，为了保证今天装和半年后重装的每一个包小版本分毫不差，我们会用 `pip freeze`（或现代高速包管理器 `uv lock`）生成精确锁死 `==x.y.z` 的快照文件。

来看一份清晰规范的具身工具包 `pyproject.toml` 模板：

```toml
[build-system]
requires = ["hatchling"]
build-backend = "hatchling.build"

[project]
name = "arm-toolkit"
version = "0.1.0"
description = "Lightweight planar robot arm kinematics utilities"
readme = "README.md"
requires-python = ">=3.10"
dependencies = [
    "numpy>=1.26,<3.0",
]

[project.optional-dependencies]
dev = [
    "pytest>=8.0",
    "ruff>=0.6",
]

[project.scripts]
arm-check = "arm_toolkit.kinematics:main"
```

注意这里两个极具工程价值的亮点：

1. **区分“库（Library）”与“应用（Application）”的版本策略**：像 `arm-toolkit` 这种要被别人 `import` 的**可复用库**，`dependencies` 写的是宽松兼容区间 `"numpy>=1.26,<3.0"`，绝不写死 `==1.26.4`（否则别人项目里用 `1.26.5` 就没法和你共存！）；而最终跑在机器人工控机上的**顶层部署应用**，才用锁文件把全量版本钉死。
2. **`[project.scripts]` 自动生成命令行指令**：配合 `pip install -e .` 安装后，终端里会自动多出一个名为 `arm-check` 的可执行命令，敲下它就会直接调用 `arm_toolkit/kinematics.py` 里的 `main()` 函数！

### 7.3 Ubuntu 系统 Python 的 PEP 668 报错与 ROS 2 环境共存破局

当你在 Ubuntu 24.04（或现代 Debian 系工控机）上没开虚拟环境就敲 `pip install`，终端会立刻弹出一大片红字拦截：**`error: externally-managed-environment`**（PEP 668 保护机制）。
原因很简单：Linux 操作系统的桌面组件、网络工具和系统服务本身大量依赖 `/usr/lib/python3` 下的系统包（由 `apt` 管家维护）；如果放任用户用 `pip` 强行升级覆盖它们，轻则系统设置打不开，重则整台工控机变砖！**因此，千万不要盲目照抄网上的野路子去加 `--break-system-packages` 强行破坏系统！** 正确原则是：项目开发一律进 `.venv`；全局独立命令行小工具用 `pipx` 或 `uv tool` 隔离安装。

> **具身特辑：彻底解决“ROS 2 找不到虚拟环境的包 / 虚拟环境找不到 `rclpy`”世纪难题！**
> 几乎每一位刚在 Ubuntu 上做机器人的同学都会踩进同一个巨坑：系统通过 `apt` 安装的 ROS 2（如 `/opt/ros/humble` 绑定系统 Python 3.10，`/opt/ros/jazzy` 绑定系统 Python 3.12）把 `rclpy` 放在 `/opt/ros/<distro>/...` 下；而当你新建并激活了一个纯净的 `.venv`（或 Conda 环境）去装深度学习库时，一运行节点就报 `ModuleNotFoundError: No module named 'rclpy'`！
> 工程界最干净、零污染的**两套标准破局方案**如下：
> 1. **Python 版本一致时的轻量桥接（`--system-site-packages`）**：用与 ROS 2 **完全同一版本**的系统 `/usr/bin/python3` 创建虚拟环境，并加上共享只读底座标志：
>    ` /usr/bin/python3 -m venv .venv --system-site-packages `
>    这样 `.venv` 既能直接读取系统已装好的 `rclpy` 与自定义 ROS 消息包，后续你在激活状态下 `python -m pip install` 的新包又全都乖乖装进 `.venv` 内部，绝不污染系统！
> 2. **跨 Python 版本时的双进程解耦（大模型 VLA 真机部署黄金架构）**：当底层 ROS 2 Humble 锁死在 Python 3.10，而你的最新视觉-语言-动作（VLA）推理框架强制要求 Python 3.12 时，**绝不要试图把两个不同版本的 C 扩展硬塞进同一个进程**！让硬件控制节点跑在系统 ROS 2 Python 进程中，让大模型策略跑在独立的 Python 3.12 `.venv` 进程中，两者通过本地 UDP / ZeroMQ / 共享内存交换关节角数组——环境彻底解耦，还能顺手绕开单进程 GIL 锁争抢！

---

## 8. 最小综合演练：模块化平面二连杆运动学工具包 `arm_toolkit`

现在，我们按照本章学到的现代包规范，亲手设计并验证一个零外部依赖的平面二连杆机械臂工具包 `arm_toolkit`。设第一连杆长 `l1`、肩关节角 `θ1`，第二连杆长 `l2`、肘关节相对角 `θ2`，则末端执行器在平面上的笛卡尔坐标 `(x, y)` 由正运动学几何关系给出：

$$x = l_1 \cos(\theta_1) + l_2 \cos(\theta_1 + \theta_2), \quad y = l_1 \sin(\theta_1) + l_2 \sin(\theta_1 + \theta_2)$$

我们将职责清晰拆分为两个子模块（`units.py` 负责角度弧度转换与限幅，`kinematics.py` 负责正运动学解算、工作空间可达性扫描与命令行自检入口）：

```python
# === 模块 1：src/arm_toolkit/units.py ===
import math


def deg_to_rad(angle_deg: float) -> float:
    """将角度值转换为弧度值（deg -> rad）。"""
    return angle_deg * math.pi / 180.0


def clamp(value: float, low: float, high: float) -> float:
    """将物理量安全限制在 [low, high] 闭区间内。"""
    return max(low, min(value, high))
```

接下来编写核心解算模块 `kinematics.py`（在真实包文件中首行写 `from .units import clamp, deg_to_rad`；下面为了方便你在单脚本或 REPL 中直接复制实测，我们将两段逻辑连贯运行并展示 `if __name__ == "__main__":` 守卫）：

```python
# === 模块 2：src/arm_toolkit/kinematics.py ===
import math


def deg_to_rad(angle_deg: float) -> float:
    return angle_deg * math.pi / 180.0


def clamp(value: float, low: float, high: float) -> float:
    return max(low, min(value, high))


def forward_kinematics_2d(
    l1_m: float,
    l2_m: float,
    q1_deg: float,
    q2_deg: float,
) -> tuple[float, float, float]:
    """计算平面二连杆机械臂末端 (x_m, y_m) 坐标与距基座半径 r_m。"""
    # 先对关节角做物理软限位 [-150°, +150°]，再统一换算为弧度计算三角函数
    q1_rad = deg_to_rad(clamp(q1_deg, -150.0, 150.0))
    q2_rad = deg_to_rad(clamp(q2_deg, -150.0, 150.0))

    x_m = l1_m * math.cos(q1_rad) + l2_m * math.cos(q1_rad + q2_rad)
    y_m = l1_m * math.sin(q1_rad) + l2_m * math.sin(q1_rad + q2_rad)
    reach_m = math.hypot(x_m, y_m)
    return x_m, y_m, reach_m


def scan_workspace_bounds(l1_m: float, l2_m: float, step_deg: int = 45) -> tuple[float, float, int]:
    """按固定角度步长扫描关节网格，统计可达样本数及最小/最大臂展半径。"""
    radii: list[float] = []
    for q1 in range(-135, 136, step_deg):
        for q2 in range(-135, 136, step_deg):
            _, _, r_m = forward_kinematics_2d(l1_m, l2_m, float(q1), float(q2))
            radii.append(r_m)
    return min(radii), max(radii), len(radii)


def main() -> None:
    """包内自检与命令行演示入口。"""
    poses = [(0.0, 0.0), (90.0, 0.0), (45.0, 45.0)]
    for q1, q2 in poses:
        x, y, r = forward_kinematics_2d(0.30, 0.25, q1, q2)
        print(f"q=({q1:5.1f}°, {q2:5.1f}°) -> 末端=({x:+.4f}, {y:+.4f}) m | 臂展半径={r:.4f} m")

    r_min, r_max, count = scan_workspace_bounds(0.30, 0.25, step_deg=45)
    print(f"[工作空间网格扫描] 采样={count} 点 | 半径范围=[{r_min:.4f}, {r_max:.4f}] m")


if __name__ == "__main__":
    main()
```

直接运行该模块（或安装后敲 `arm-check`），终端输出如下：

```text
q=(  0.0°,   0.0°) -> 末端=(+0.5500, +0.0000) m | 臂展半径=0.5500 m
q=( 90.0°,   0.0°) -> 末端=(+0.0000, +0.5500) m | 臂展半径=0.5500 m
q=( 45.0°,  45.0°) -> 末端=(+0.2121, +0.4621) m | 臂展半径=0.5085 m
[工作空间网格扫描] 采样=49 点 | 半径范围=[0.2155, 0.5500] m
```

验算一下第一行与第三行：当两关节全为 `0°` 伸直时，末端稳稳停在 $x = 0.30 + 0.25 = +0.5500\,\text{m}$；当 $\theta_1 = 45^\circ, \theta_2 = 45^\circ$ 时，第一杆斜向右上贡献 $(+0.2121, +0.2121)$，第二杆累计转过 $90^\circ$ 垂直向上贡献 $(0, +0.2500)$，矢量叠加正是 $(+0.2121, +0.4621)\,\text{m}$！

---

## 9. 具身连接点：从本章通往机器人技术栈

- **单脚本拆包 → 自动化测试与 CI 质量门禁**：采用 `src/` 布局配合 `pip install -e .` 后，你就可以在 `tests/` 目录下用 `pytest` 对每个运动学子模块做自动化回归测试，详见 [16 · 测试、TDD、Mock 与覆盖率](./16-Testing.md)。
- **`pyproject.toml` 与虚拟环境 → 现代高速工具链 `uv` 与容器化部署**：关于 `uv` 极速锁文件、多解释器管理、CLI 打包与生产环境部署的完整工作台实践，详见 [17 · 自动化、CLI、日志、配置与部署](./17-DevOps.md)。
- **Python 包结构 → ROS 2 功能包（`ament_python` / `colcon build`）**：ROS 2 的 Python 节点包本质上正是标准的 Python 包外加一份 `package.xml` 清单，其 `[project.scripts]` 等价物正是节点可执行入口，详见 [ROS2 DDS 实时通信、`ros2_control` 与 TF2 坐标树](../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md)。
- **二维平面连杆正运动学 → 三维空间刚体变换与李群**：本章综合演练中的二维公式推广到六自由度空间机械臂，便是齐次变换矩阵 `SE(3)` 与旋量理论，详见 [刚体运动学、SO(3)/SE(3) 李群与空间几何](../embodied-core/03-PoE-Kinematics-and-Inverse-Kinematics.md)。

---

## 10. 常见误区

- **把自己写的练习脚本命名成 `math.py`、`serial.py` 或 `mujoco.py`**：当前目录位于 `sys.path` 首位，同名脚本会直接遮蔽标准库或第三方包，引发循环导入假象报错。
- **模块顶层直接写测试执行逻辑而不加 `if __name__ == "__main__":`**：导致其他文件一旦 `import` 该模块就意外触发耗时计算甚至硬件动作。
- **在业务代码里到处硬写 `sys.path.append("../..")`**：破坏可移植性与静态分析，正规做法是编写 `pyproject.toml` 并执行 `python3 -m pip install -e .`。
- **使用 `from module import *` 贪图省事**：造成命名空间污染与同名函数静默覆盖，正式工程一律显式点名导入或保留模块前缀。
- **把 `.venv/` 虚拟环境目录提交到 Git，或在系统 Python 上强加 `--break-system-packages`**：Git 应只追踪 `pyproject.toml` 与锁文件；系统环境受 PEP 668 保护，切勿暴力覆写。
- **混淆 `pip` 与 `python` 所属的解释器，或强行将不同 Python 小版本的 ROS 2 与 Conda/venv 混塞进同一进程**：始终用 `python -m pip` 保持一致；跨 Python 版本集成优先采用进程间通信解耦。

---

## 小结

- 单个 `.py` 文件构成模块，带层级命名空间的目录构成包；现代工程推荐采用 `src/` 布局并在 `__init__.py` 中通过 `__all__` 暴露精简稳定的门面 API。
- 模块首次导入后缓存在 `sys.modules` 中不再重复执行；所有可独立运行的模块都必须用 `if __name__ == "__main__":` 隔离脚本入口与被导入逻辑。
- 每个项目应使用 `python3 -m venv .venv` 建立隔离环境，并通过 `python -m pip install -e .` 以可编辑模式挂载自身包，彻底取代手工修改 `sys.path`。
- 新项目以 `pyproject.toml` 为唯一标准元数据中心：可复用库声明兼容版本区间，最终部署应用配合锁文件固定全量依赖；在机器人开发中善用 `--system-site-packages`（同版本）或双进程通信（跨版本）实现 ROS 2 与深度学习环境的干净共存。

---

## 练习与参考答案

1. **当你在同目录下新建了一个名为 `random.py` 的文件，并在里面写 `import random; print(random.randint(1, 10))` 运行时，为什么会报错 `AttributeError`？应该如何修复？**
   - **参考答案**：因为 `sys.path` 模块搜索路径的第一顺位就是当前执行脚本所在的目录，Python 会优先导入你自己新建的 `random.py` 而非标准库的 `random` 模块，而你的文件里并没有定义 `randint`。修复方法是将你自己的脚本重命名为不冲突的名字（如 `my_random_demo.py`），并删掉可能残留的同名缓存文件。
2. **文件 `sensor_calib.py` 被直接运行（`python3 sensor_calib.py`）和被别的模块导入（`import sensor_calib`）时，其内部的 `__name__` 变量分别是什么值？为什么必须加 `if __name__ == "__main__":`？**
   - **参考答案**：直接运行时 `__name__` 的值为字符串 `"__main__"`；被其他模块导入时 `__name__` 的值为模块名 `"sensor_calib"`。加上 `if __name__ == "__main__":` 能确保校准测试或启动循环仅在直接执行该文件时运行，避免他人导入其中的工具函数时意外触发副作用。
3. **为什么在开发多目录包项目时不应该在代码里写 `sys.path.append("../..")`？正确的现代替代操作是什么？**
   - **参考答案**：手工修改 `sys.path` 强依赖运行时的当前工作目录与相对层级，移动文件或异地调用极易失效，且编辑器无法正确识别包结构。正确做法是在项目根目录配置 `pyproject.toml`，激活虚拟环境后运行 `python -m pip install -e .` 进行可编辑安装。
4. **可复用工具库（Library）与最终上机部署应用（Application）在管理依赖版本时有什么核心区别？**
   - **参考答案**：可复用工具库需要与其他包在下游用户的同一环境中和平共存，因此在 `pyproject.toml` 中应声明合理的兼容版本区间（如 `"numpy>=1.26,<3.0"`）；而最终部署应用追求跨机器与跨时间的 100% 确定性复现，除声明直接依赖外，还应使用锁文件精确固定全部直接与传递依赖的具体版本号。

---

## 参考与来源

- [Python 官方教程 — Modules（模块与包）](https://docs.python.org/3/tutorial/modules.html)
- [Python 官方标准库 — `venv` 创建虚拟环境](https://docs.python.org/3/library/venv.html)
- [Python Packaging User Guide — Writing your `pyproject.toml`](https://packaging.python.org/en/latest/guides/writing-pyproject-toml/)
- [PEP 621 — Storing project metadata in `pyproject.toml`](https://peps.python.org/pep-0621/)
- [PEP 668 — Marking Python base environments as "externally managed"](https://peps.python.org/pep-0668/)
- [ROS 2 官方文档 — Using Python Packages with ROS 2](https://docs.ros.org/en/jazzy/How-To-Guides/Using-Python-Packages.html)
