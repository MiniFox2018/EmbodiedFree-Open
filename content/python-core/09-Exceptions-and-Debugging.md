# 09 · 异常、断言、日志与调试

> **学习目标**：理解“异常即公开契约”的现代程序设计思想，清晰辨析语法错误、运行时异常与静默逻辑错误；从零掌握 `try / except / else / finally` 完整四段式机制、`BaseException` 继承层次、主动 `raise` 与 `from exc` 异常链及自定义领域异常设计；严守 `assert` 断言的开发期边界，熟练使用标准库 `logging` 分级日志、`breakpoint()`/`pdb` 六大调试命令与实验数值静默 Bug 排查法。

> **前置建议**：建议先完成 [03 · 函数、参数、装饰器与生成器](./03-Functions.md)、[07 · 面向对象编程](./07-OOP.md) 与 [08 · 文件、目录、CSV、JSON 与二进制协议](./08-File-Handling.md)。

---

## 1. 为什么要用“异常”？从满屏错误码到安全继电器回路

### 1.1 告别 `if err == -1`：把正常主干与故障逃生通道解耦

在早期 C 语言风格的代码中，函数一旦遇到意外（如文件打不开、除数为零），往往靠返回一个特殊数字（如 `-1` 或 `9999`）来报信。这会带来两个灾难性后果：第一，每调用一个函数都得紧跟三行 `if err == -1: return -1`，真正的业务计算被淹没在满屏的错误搬运代码里；第二，**只要调用者有一次忘了写 `if` 检查，程序就会把错误码 `-1` 当成合法的关节角度 `-1.0 rad` 继续往下算，直接酿成事故！**

Python 等现代语言采用了截然不同的工程机制——**异常（Exception）**：

- 当函数能够正常履行职责时，沿着清爽的主干代码一路算到底并返回结果；
- 一旦遇到无法按正常路径继续的故障，立即**抛出（Raise）一个异常对象**，瞬间中断当前算式，沿着函数调用链向上寻找专门的**故障接管站（`except` 块）**；如果全都没人接管，程序立刻停机并打印完整的调用现场报告（`Traceback`），**绝不允许带着损坏的脏数据稀里糊涂往下跑**。

因此，**异常从来不是“写得烂的代码才有的意外”，而是函数公开契约（Contract）的核心组成部分**。设计任何函数时，你都在回答三个问题：① 哪些故障调用者可以原地恢复（如偶发单帧通信丢包）？② 哪些属于调用者传参违约，必须立即暴雷提醒修代码？③ 哪些底层故障需要补充业务上下文后再向上汇报？

### 1.2 具身隐喻：工业机械臂的急停安全继电器回路

在工业机器人控制柜里，有一套独立于日常运动轨迹之外的**安全继电器回路（Safety Relay Circuit）**。机械臂正常作业时，主控制器专注计算平滑轨迹；可一旦光电护栏被闯入、电机电流超限或编码器断线，安全回路瞬间跳脱切断动力母线，并让电磁抱闸断电锁死机械臂，同时由**故障录波仪**冻结事发前后的电流与角度波形。

在本章中，你将亲手在 Python 里搭起这套三位一体的安全架构：**`try / except / finally` 就是安全继电器与抱闸回路，`logging` 就是全天候故障录波仪，而 `breakpoint() / pdb` 则是你在实验台上逐帧解剖故障的示波器探针**。

---

## 2. 知己知彼：程序错误的三大物种与 `Traceback` 阅读术

在动手捕获异常之前，必须先分清你在开发生涯中会遇到的**三类截然不同的错误**——因为只有其中一类能用 `try / except` 处理！

| 错误类别 | 发生时机 | 典型代表 | 能否在同文件用 `try` 捕获？ | 应对策略 |
| :--- | :--- | :--- | :--- | :--- |
| **1. 语法错误** | 代码运行**前**（解析编译阶段） | `SyntaxError`, `IndentationError` | **不能**（程序根本还没启动） | 看编辑器波浪线与报错小箭头 `^` 修正拼写/缩进 |
| **2. 运行时异常** | 代码运行**中**（动态执行阶段） | `ValueError`, `TypeError`, `KeyError`, `IndexError`, `ZeroDivisionError`, `FileNotFoundError` | **能**（本章主角） | 边界契约校验 + 精准 `try / except` 恢复或兜底清理 |
| **3. 静默逻辑错误** | 全程不报错，但**算出的结果是错的** | 角度/弧度混用、数组形状错位、`NaN` 污染 | **不能**（Python 以为你故意这么写） | 内部不变量 `assert` + 单元测试 + `pdb` 断点二分排查 |

初学阶段最常见的六大运行时内置异常，建议结合触发场景一次认全：

```python
samples = [
    ("ValueError", lambda: int("3.14")),                        # 类型对（是 str），但内容值不合法
    ("TypeError", lambda: "angle=" + 1.5),                      # 对象类型不支持该运算（str 不能直接加 float）
    ("KeyError", lambda: {"kp": 20.0}["kd"]),                   # 字典中不存在要查找的键
    ("IndexError", lambda: [10, 20][5]),                        # 序列索引越界
    ("ZeroDivisionError", lambda: 1.0 / 0.0),                   # 除数为零
    ("FileNotFoundError", lambda: open("__no_such_urdf__.xml")),  # 目标文件路径不存在
]

for name, fn in samples:
    try:
        fn()
    except Exception as exc:
        print(f"{name:18s} -> {exc}")
```

当未被捕获的异常直达顶层时，终端会打印一段 **`Traceback`（回溯堆栈）**。阅读法则永远是**“从下往上看”**：

```text
Traceback (most recent call last):
  File "controller.py", line 12, in step_loop      <-- 外层调用者（谁调了下面的函数）
    cmd = compute_gain("fast")
  File "controller.py", line 5, in compute_gain    <-- 真正爆炸的案发现场（文件名 + 行号 + 源码）
    return 100.0 / float(raw_scale)
ValueError: could not convert string to float: 'fast'  <-- 先看这最后一行：异常类型 + 具体原因！
```

---

## 3. 从零拆解 `try / except / else / finally` 四段式机制

### 3.1 精准捕获与多分支匹配

最基础的异常捕获由 `try`（尝试执行受保护代码）与 `except`（匹配并处理特定异常）组成。当 `try` 块中某一行抛出异常时，**`try` 块内该行下方的剩余语句会立即跳过**，Python 依次比对下方的 `except` 子句：

```python
def parse_frequency_hz(raw_text: str) -> float:
    """将配置文本解析为控制频率（Hz），并计算控制周期（s）。"""
    try:
        freq_hz = float(raw_text)
        dt_sec = 1.0 / freq_hz
    except ValueError as exc:
        print(f"文本格式非法 ({exc})，启用默认周期 0.01s")
        return 0.01
    except ZeroDivisionError:
        print("控制频率不能为 0 Hz，启用默认周期 0.01s")
        return 0.01
    return dt_sec


print(parse_frequency_hz("200"))   # 0.005
print(parse_frequency_hz("abc"))   # 捕获 ValueError -> 0.01
print(parse_frequency_hz("0"))     # 捕获 ZeroDivisionError -> 0.01
```

如果几种不同异常确实采取**完全相同**的恢复动作，可以用元组把它们合并在同一个分支里：`except (ValueError, TypeError) as exc:`（关键字 `as exc` 把捕获到的异常实例绑定到变量 `exc` 上，方便读取错误详情）。

### 3.2 异常继承树与捕获顺序：为什么严禁写裸 `except:`？

Python 中所有异常都是类，构成了一棵严谨的继承树（回顾第 07 章面向对象继承）：

```text
BaseException                     <-- 万物异常之祖（系统级信号在此层！）
 ├── KeyboardInterrupt            <-- 用户在终端按下 Ctrl+C 紧急终止程序
 ├── SystemExit                   <-- 调用 sys.exit() 请求正常退出进程
 ├── GeneratorExit                <-- 生成器关闭信号
 └── Exception                    <-- 所有常规程序与外部环境异常的共同基类！
      ├── ValueError / TypeError / LookupError (含 KeyError, IndexError)
      ├── ArithmeticError (含 ZeroDivisionError)
      └── OSError (含 FileNotFoundError, PermissionError, TimeoutError)
```

看清这棵树，你就能立刻明白**两条铁律**：

1. **绝不写不带类型的裸 `except:` 或 `except BaseException:`**！注意看树根：`KeyboardInterrupt`（用户按 `Ctrl+C`）直接继承自 `BaseException`，并**不属于** `Exception`！如果你在机器人死循环里写了裸 `except: pass`，当机械臂失控乱挥、操作员拼命狂按 `Ctrl+C` 想停机时，`KeyboardInterrupt` 也会被你的 `except:` 当成普通错误一口吞掉，机器人将继续狂奔！即便写 `except Exception:`，也只允许出现在最顶层主循环做统一日志记录与急停兜底，严禁写了 `except Exception: pass` 把真正的 Bug 静默咽下。
2. **多分支捕获必须“子类在前，父类在后”**：因为 `FileNotFoundError` 是 `OSError` 的子类（`issubclass(FileNotFoundError, OSError)` 为 `True`），如果先把父类 `except OSError:` 写在前面，任何文件异常都会被父类提前截胡，排在后面的 `except FileNotFoundError:` 永远成了死代码！

### 3.3 `else` 与 `finally`：缩小保护圈与铁律清理通道

除了 `try` 和 `except`，Python 还提供了两个极具工程智慧的子句——**`else`** 与 **`finally`**：

- **`else` 子句（仅当 `try` 块零异常通过时才执行）**：很多新手疑惑，*“为什么不把后续代码直接塞进 `try` 块末尾？”* 答案是**“缩小爆炸保护圈，防止误捕”**！`try` 块里只应该放**你真正预期可能失败的那一小步**（例如打开或解析配置文件）；拿到数据后的后续计算放进 `else` 块——万一后续计算自身写出了 `ValueError` Bug，它不会被上面的 `except` 误当成“配置解析错误”掩盖掉！
- **`finally` 子句（无论天塌下来都必定执行的铁律通道）**：无论 `try` 正常跑完、抛出了未被捕获的异常，甚至在 `try` 或 `except` 里写下了提前 **`return`**，在真正离开当前栈帧之前，Python **100% 保证先执行 `finally` 块中的代码**！

```python
def read_sensor_packet(raw_packet: str) -> float | None:
    bus_locked = True
    print("1. [总线加锁] 开始通信事务")
    try:
        reading = float(raw_packet)
    except ValueError:
        print("2. [捕获异常] 报文损坏，准备提前 return None")
        return None
    else:
        # 只有 try 中 float() 成功未抛异常时，才会进入 else！
        calibrated = reading * 1.02
        print(f"2. [无异常 else] 校准读数={calibrated:.3f}")
        return calibrated
    finally:
        # 哪怕上面走了 return，离开函数前也必定先执行 finally 解锁总线！
        bus_locked = False
        print(f"3. [铁律 finally] 总线已安全释放 (bus_locked={bus_locked})")


print("返回值:", read_sensor_packet("10.0"))
print("---")
print("返回值:", read_sensor_packet("BAD_CRC"))
```

> **`with` 与 `finally` 怎么选？** 如第 08 章所学，对于文件、线程锁、临时目录等已经支持上下文管理协议的对象，**优先用 `with`**（更简洁不易漏写）；而跨越多步状态复位、硬件急停抱闸或耗时埋点统计等通用收尾逻辑，则交给 **`finally`** 守护。

---

## 4. 主动抛出 `raise`、异常链 `from exc` 与自定义领域异常

### 4.1 主动 `raise`、裸 `raise` 重抛与 `from exc` 因果链

当你的函数检测到输入参数违反了物理或业务前提时，不该硬着头皮往下算，而应使用 **`raise 异常实例`** 主动拉响警报：

```python
def set_kp_gain(kp: float) -> float:
    if isinstance(kp, bool) or not isinstance(kp, (int, float)):
        raise TypeError(f"刚度 kp 必须为数值，收到: {type(kp).__name__}")
    if kp < 0.0 or kp > 500.0:
        raise ValueError(f"刚度 kp={kp} 超出安全区间 [0.0, 500.0]")
    return float(kp)


print("合法增益设置:", set_kp_gain(45.0))
```

而在 `except` 块内部，你会高频用到另外两种进阶 `raise` 技法：

1. **裸 `raise`（原样重抛）**：在 `except` 里先记录日志或做局部应急处理，然后单独写一个词 `raise`——Python 会把刚才捕获的那同一个异常连同它最初的犯罪现场行号原封不动继续往上抛。
2. **异常链 `raise DomainError(...) from exc`（保留根因的领域转换）**：假设你的 `load_urdf_config()` 在内部读字典时触发了底层的 `KeyError: 'mass'`。如果直接把这个 `KeyError` 抛给顶层机器人调度器，调度器根本不知道是网络断了还是哪个配置文件缺了字段；但如果你只写 `raise ConfigError("URDF 配置无效")`，又会把底层究竟缺了哪个键的线索抹掉！
   写上 **`raise ConfigError(...) from exc`**，Python 会把底层 `exc` 挂在新异常的 `__cause__` 属性上，报错时清晰呈现完整的因果链（`"The above exception was the direct cause of the following exception"`）：

```python
class CalibrationError(Exception):
    """机器人标定配置领域异常。"""


def load_joint_offset(cfg: dict[str, float], joint_name: str) -> float:
    try:
        return float(cfg[joint_name])
    except (KeyError, ValueError) as exc:
        # 转换为语义清晰的领域异常，同时用 from exc 完整保留底层根因！
        raise CalibrationError(f"无法加载关节 {joint_name!r} 的零点偏置") from exc


try:
    load_joint_offset({"hip": 0.1}, "wrist")
except CalibrationError as err:
    print("捕获高层领域异常:", err)
    print("追溯底层直接根因:", repr(err.__cause__))  # KeyError('wrist')
```

（补充：极少数场景下，若底层异常纯属内部探测细节、对调用者只会造成干扰，可显式写 `raise ValueError("...") from None` 切断旧异常回溯；但工程中请默认优先使用 `from exc`，切勿轻易丢弃诊断线索。）

### 4.2 如何设计干净的自定义领域异常层次？

自定义异常非常简单：只需定义一个继承自 **`Exception`**（切记不是 `BaseException`！）的类即可。但很多团队一上手就走极端，恨不得给每一句报错提示词都建一个类（结果造出七八十个空壳异常类）。

请记住自定义异常的**唯一黄金判据：看调用者是否需要根据它采取不同的恢复动作！**

以机器人控制系统为例，调用者的恢复策略很明确：遇到全部控制故障都能统一兜底抱闸（需要一个共同领域基类 `RobotControlError`）；其中传感器失联可以尝试重连热备总线（`SensorDisconnectError`），而逆运动学奇异或关节超限必须立即停步重规划轨迹（`JointLimitExceededError` / `KinematicsSingularityError`）。用短短几行继承就能清晰表达这套契约：

```python
class RobotControlError(Exception):
    """机器人控制子系统所有领域异常的共同基类。"""


class SensorDisconnectError(RobotControlError):
    """传感器通信超时或硬件断连（可尝试切换备用通道）。"""


class JointLimitExceededError(RobotControlError):
    """目标指令超出机械硬限位或速度上限（必须拦截停步）。"""


class KinematicsSingularityError(RobotControlError):
    """逆运动学陷入雅可比奇异位形，关节速度趋于无穷大。"""
```

---

## 5. `assert` 断言的严格边界：自检探针绝不是安全护栏！

阅读科学计算与深度学习源码时，你会频繁看到关键字 **`assert`（断言）**：

```python
def normalize_quaternion(w: float, x: float, y: float, z: float) -> tuple[float, float, float, float]:
    norm = (w**2 + x**2 + y**2 + z**2) ** 0.5
    if norm == 0.0:
        raise ValueError("零向量无法归一化为单位四元数")
    res = (w / norm, x / norm, y / norm, z / norm)
    # 内部不变量自检：只要上面的数学公式没写错，算出来的模长必定接近 1.0！
    assert abs((res[0]**2 + res[1]**2 + res[2]**2 + res[3]**2) - 1.0) < 1e-6, "四元数归一化内部公式出错"
    return res


print("单位四元数:", normalize_quaternion(1.0, 0.0, 1.0, 0.0))
```

`assert 条件表达式, "诊断说明"` 的含义是：“我作为代码作者向天发誓，程序走到这一行时该条件**在逻辑上必定为真**；如果它竟然为假（抛出 `AssertionError`），说明**我自己写的内部算法有 Bug**！”

为什么全行业反复警告**绝不能用 `assert` 来校验外部用户输入、网络报文、文件格式或机器人物理安全限位**？因为 Python 解释器有一个优化启动开关 **`python3 -O script.py`**（或设置环境变量 `PYTHONOPTIMIZE=1`）：**一旦开启 `-O` 模式，Python 编译器会在生成字节码时把源码里所有的 `assert` 语句整行彻底删光，一行不留！**

由此导出两条生死红线：
1. **凡涉及外部输入校验、权限检查或电机安全限幅，一律写 `if ...: raise ValueError(...)`**（任何优化模式下都绝不失效）；
2. **严禁在 `assert` 条件里调用带副作用的函数**（如 `assert motor.enable_power()`——平时测试能上电，上线一加 `-O` 参数，连上电函数本身都被整行剥离跳过，排查三天三夜都找不到原因！）。

---

## 6. 告别满屏残留 `print`：标准库 `logging` 分级故障录波仪

写十行小脚本时，用 `print(x)` 看一眼变量无可厚非；但在多模块机器人工程或长达数小时的模型训练中，满屏残留的 `print` 是一场灾难：你既没法一键关掉啰嗦的调试输出，也没法看清报错发生在哪一秒、哪个模块，程序崩溃后终端一关连半点现场都没留下。

Python 标准库 **`logging`** 提供了工业级的**五级结构化日志系统**（严重程度由低到高依次递增）：

| 级别名称 | 数值 | 核心工程语义与具身典型记录内容 |
| :--- | :--- | :--- |
| **`DEBUG`** | `10` | 细粒度内部诊断（开发排障开启，生产默认屏蔽）：每步迭代残差、单帧传感器原始字节 |
| **`INFO`** | `20` | 正常关键里程碑事件：控制器启动完成、成功加载 URDF 模型、完成第 10 轮训练保存 |
| **`WARNING`** | `30` | **出现非预期瑕疵但系统已自动恢复/降级**：单帧串口 CRC 校验失败已跳过、电池电量低于 20% |
| **`ERROR`** | `40` | 某项当前任务失败无法完成：逆运动学求解发散、单次轨迹规划超时中止 |
| **`CRITICAL`** | `50` | 致命系统级灾难，进程即将停机：硬件急停拍下、主通信总线彻底断连 |

使用 `logging` 遵循三个标准专业习惯：

1. **按模块名获取专属记录器**：在每个 `.py` 文件顶部写 `logger = logging.getLogger(__name__)`，日志会自动带上模块路径，一眼定位来源（整个应用的输出格式与级别门槛只需在入口文件调一次 `logging.basicConfig(...)` 统一配置）。
2. **使用 `%s` 惰性占位符而非提前拼好长字符串**：推荐写 `logger.debug("step=%d err=%.4f", step, err)`——当线上日志级别设为 `INFO` 时，`DEBUG` 消息直接被门槛拦下，根本不会浪费 CPU 去执行字符串格式化拼接！
3. **在 `except` 块中用 `logger.exception(...)` 自动录制完整堆栈**，并严守**脱敏铁律（绝不在日志中打印密码、云端 API Key、SSH 密钥或用户隐私明文）**：

```python
import io
import logging

# 为方便在教学沙箱中直观查看日志输出，这里将日志流导向内存缓冲区（真实工程默认输出到终端或日志文件）
log_buffer = io.StringIO()
handler = logging.StreamHandler(log_buffer)
handler.setFormatter(logging.Formatter("[%(levelname)s] %(name)s: %(message)s"))

logger = logging.getLogger("robot.arm")
logger.setLevel(logging.INFO)
logger.handlers = [handler]
logger.propagate = False


def mask_secret(token: str) -> str:
    """敏感凭据脱敏：仅保留末尾 4 位供核对，严禁明文入库入日志！"""
    return "***" + token[-4:] if len(token) > 4 else "***"


api_token = "sk-embodied-987654"
logger.info("连接云端遥测服务 token=%s", mask_secret(api_token))
logger.warning("关节 #2 温度偏高 temp=%.1f°C，启动风冷补偿", 71.5)

try:
    1 / 0
except ZeroDivisionError:
    # logger.exception 会以 ERROR 级别记录消息，并自动附带完整 Traceback 堆栈！
    logger.exception("前馈力矩倒数计算失败")

print(log_buffer.getvalue().strip())
```

---

## 7. 交互式调试器 `breakpoint()` / `pdb` 与静默数值 Bug 排查术

### 7.1 `breakpoint()` 与必会的 6 个 `pdb` 核心命令

当程序行为诡异、光靠看代码想不通变量怎么算歪时，不要在代码里连插二十个 `print`！Python 3.7 起内置了零导入调试函数 **`breakpoint()`**：

```python
def compute_pd_torque(q_target: float, q_curr: float, kp: float, kd: float, dq_curr: float) -> float:
    pos_err = q_target - q_curr
    # 排障时取消下一行注释，运行至此会自动暂停并打开交互式调试台 (Pdb)！
    # breakpoint()
    return kp * pos_err - kd * dq_curr
```

程序一旦运行到 `breakpoint()`，时间瞬间静止，终端弹出 `(Pdb)` 提示符（如果你在 VS Code 或 PyCharm 中以调试模式启动，它还会自动联动图形化变量面板！若临时不想触发断点但又懒得删代码，在终端用 `PYTHONBREAKPOINT=0 python3 app.py` 启动即可一键全局跳过所有断点）。

在 `(Pdb)` 提示符下，零基础只需记住 **6 个单字母快捷键**，就能像外科医生一样自由解剖运行现场：

- **`l`（`list`）**：列出当前暂停位置上下几行的源代码，看清自己停在哪；
- **`p 表达式`（`print`）**：当场计算并打印任何变量或算式的值，例如敲 `p pos_err` 或 `p kp * pos_err`；
- **`n`（`next`）**：**单步跨过**——执行当前这一行，停在**当前函数**的下一行（遇到函数调用直接算出结果，不钻进去）；
- **`s`（`step`）**：**单步步入**——如果当前行调用了子函数，直接钻进那个子函数内部第一行看个究竟；
- **`w`（`where`）**：打印当前的完整函数调用栈，看清“是谁一层层调用到这里来的”；
- **`c`（`continue`）**：解除暂停，恢复全速运行直到遇见下一个断点或程序结束（敲 `q` 则立即强行退出调试）。

### 7.2 狩猎最隐蔽的敌人：实验与数值代码的“静默 Bug”二分定位法

在机器人控制与机器学习实验里，最让人头疼的往往不是报红崩溃，而是**静默逻辑错误（Silent Bug）**：训练跑了十个小时一行错没报，Loss 曲线却是一条死水，或者仿真机械臂一上电就原地抽搐。背后常见三大元凶：

1. **物理量纲或坐标系静默错配**：上游视觉节点发来的是毫米（`450.0`）或角度制（`90.0`），下游控制器当成了米（`450.0 m`）或弧度制（`90.0 rad`）；或者把四元数顺序 `(x, y, z, w)` 当成了 `(w, x, y, z)`（MuJoCo 与 Isaac Lab / ROS 2 混用时的头号高频坑！）。
2. **容器/张量形状（Shape）隐式广播错位**：后续学到第 15 章 NumPy / PyTorch 时，把形状 `(6, 1)` 的列向量与形状 `(6,)` 的一维向量相加，不会报错，而是静默广播膨胀成 `(6, 6)` 的矩阵！
3. **`NaN` / `Inf` 数值传染病**：某一步出现了 `0.0 / 0.0` 或对负数开方产生 `NaN`，`NaN` 与任何数字做加减乘除结果全是 `NaN`，瞬间传染污染整张状态表，而且 **`float("nan") == float("nan")` 永远为 `False`**！

排查这类静默 Bug，切忌凭感觉乱改超参数重试，请严格执行**「最小金标输入 + 二分探针定位法」**：

1. **构造手算已知答案的极简输入**：比如给控制器喂入“当前角等于目标角、角速度为零”的静止输入，正确输出力矩在无重力时**必须精确为 `0.0`**；若不为 `0.0`，说明符号或偏置一定写反了。
2. **在流水线中点插入维度与有限值探针**：把“数据读取 → 坐标变换 → 策略推理 → 力矩缩放”从中间一分为二，核查数据形状（长度）、数值上下界与 `math.isfinite()`，每轮排查砍掉一半可疑区间，配合 `logging`、计时与内存监控证据直击根因，绝不在未查明原因前靠 `if math.isnan(x): x = 0.0` 掩耳盗铃！

```python
import math


def verify_torque_vector(torques: list[float], *, expected_dof: int, limit_nm: float) -> None:
    """下发硬件前的数值探针：拦截维度错位、NaN/Inf 污染与异常饱和。"""
    if len(torques) != expected_dof:
        raise ValueError(f"自由度维度错位: 期望 {expected_dof}, 实际 {len(torques)}")
    for idx, tau in enumerate(torques):
        if not math.isfinite(tau):
            raise ValueError(f"关节 #{idx} 力矩出现非有限值污染: {tau!r}")
        if abs(tau) > limit_nm:
            raise ValueError(f"关节 #{idx} 力矩 {tau:.2f} N·m 超出安全阈值 ±{limit_nm} N·m")


verify_torque_vector([0.0, -4.5, 12.0], expected_dof=3, limit_nm=35.0)
print("力矩向量数值探针核验通过！")
```

---

## 8. 综合实战：带安全继电器与故障录波的机器人控制闭环

现在，我们将本章全部核心武器融会贯通，编写一段工业级语义的**单轴机械臂安全控制循环**！

请仔细观察这段代码如何分层应对真实世界的三类状况：

1. **正常工况**：解析传感器报文 → 在 `else` 块中完成逆运动学求解与限幅力矩下发；
2. **可恢复偶发干扰（单帧串口乱码）**：精准捕获 `ValueError`，用 `logger.warning` 留下明确诊断证据（绝不静默吞错！），本拍保持 `0.0 N·m` 阻尼安全跳过，控制循环继续稳健运行；
3. **不可恢复致命故障（传感器彻底断连 / 逆运动学奇异值 / 关节超限）**：通过 `raise ... from exc` 抛出领域异常链，外层记录完整因果链，且无论因何种原因退出循环，**最外层 `finally` 块铁律执行零力矩清零与 `engage_mechanical_brake()` 机械抱闸锁死**，确保软件崩溃绝不演变为物理砸机！

```python
import io
import logging
import math

# --- 1. 定义领域异常层次 ---
class RobotControlError(Exception):
    """机器人控制系统领域异常基类。"""


class SensorDisconnectError(RobotControlError):
    """传感器硬件断连或连续失联。"""


class JointLimitExceededError(RobotControlError):
    """目标关节角超出物理硬限位。"""


class KinematicsSingularityError(RobotControlError):
    """逆运动学陷入雅可比奇异位形，关节速度趋于无穷大。"""


# --- 2. 配置分级日志录波仪 ---
log_stream = io.StringIO()
log_handler = logging.StreamHandler(log_stream)
log_handler.setFormatter(logging.Formatter("[%(levelname)s] %(message)s"))
ctrl_logger = logging.getLogger("safe_arm_loop")
ctrl_logger.setLevel(logging.INFO)
ctrl_logger.handlers = [log_handler]
ctrl_logger.propagate = False


# --- 3. 硬件抽象模拟与受契约保护的控制函数 ---
class ArmHardware:
    def __init__(self) -> None:
        self.torque_nm: float = 0.0
        self.brake_engaged: bool = True

    def release_brake(self) -> None:
        self.brake_engaged = False
        ctrl_logger.info("电磁抱闸已释放，伺服闭环使能。")

    def send_torque(self, tau_nm: float) -> None:
        assert not self.brake_engaged, "内部状态违约：抱闸未释放时严禁发力矩"
        self.torque_nm = tau_nm

    def engage_mechanical_brake(self) -> None:
        self.torque_nm = 0.0
        self.brake_engaged = True
        ctrl_logger.info("急停收尾完成：力矩已归零 (0.0 N·m)，机械抱闸已锁死！")


def parse_joint_frame(raw_frame: str | None) -> float:
    """解析单帧角度报文（单位：rad）；硬件断连抛 SensorDisconnectError，乱码抛 ValueError。"""
    if raw_frame is None or raw_frame == "DISCONNECTED":
        raise SensorDisconnectError("CAN 总线编码器心跳丢失")
    angle_rad = float(raw_frame.strip())  # 若为乱码如 "GARBLED_FRAME" 将自然抛出 ValueError
    if not math.isfinite(angle_rad):
        raise ValueError(f"非法非有限角度读数: {angle_rad!r}")
    return angle_rad


def compute_ik_and_torque(q_curr_rad: float, q_goal_rad: float) -> float:
    """校验关节限位与雅可比奇异点（肘部完全伸直 sin(q)==0），计算比例力矩。"""
    if not (-1.57 <= q_goal_rad <= 1.57):
        raise JointLimitExceededError(f"目标角 {q_goal_rad:+.2f} rad 超出机械限位 ±1.57 rad")
    try:
        jacobian_det = round(math.sin(q_curr_rad), 6)
        _ik_scale = 1.0 / jacobian_det
    except ZeroDivisionError as exc:
        raise KinematicsSingularityError(f"当前角 q={q_curr_rad:.2f} rad 陷入运动学奇异点") from exc
    return 20.0 * (q_goal_rad - q_curr_rad)


def run_control_session(hw: ArmHardware, frames: list[tuple[str | None, float]]) -> None:
    hw.release_brake()
    try:
        for step, (raw_sensor, q_goal) in enumerate(frames):
            try:
                q_curr = parse_joint_frame(raw_sensor)
            except ValueError as exc:
                # 偶发单帧串口噪声：明确记录报警上下文后安全跳过本帧
                ctrl_logger.warning("step=%d 跳过单帧损坏报文 raw=%r (%s)", step, raw_sensor, exc)
                hw.send_torque(0.0)
            except SensorDisconnectError as exc:
                raise RobotControlError(f"控制闭环在 step={step} 因硬件失联紧急中止") from exc
            else:
                # 仅当传感器解析零异常通过时，才求解逆运动学并下发控制力矩
                tau = compute_ik_and_torque(q_curr, q_goal)
                hw.send_torque(tau)
                ctrl_logger.info("step=%d 闭环正常: q=%.2f -> goal=%.2f | tau=%+.1f N·m", step, q_curr, q_goal, tau)
    finally:
        # 无论正常跑完还是因断连/奇异点抛异常中断，铁律执行零力矩断电抱闸！
        hw.engage_mechanical_brake()


# --- 4. 演练运行：第 0 帧正常 -> 第 1 帧串口乱码恢复 -> 第 2 帧奇异点触发异常链与急停抱闸 ---
arm = ArmHardware()
test_frames: list[tuple[str | None, float]] = [
    ("0.20", 0.40),
    ("GARBLED_FRAME", 0.40),
    ("0.00", 0.40),
]

try:
    run_control_session(arm, test_frames)
except RobotControlError as fatal_err:
    ctrl_logger.error("顶层安全监控捕获停机故障: %s | 根因: %r", fatal_err, fatal_err.__cause__)

print(log_stream.getvalue().strip())
print(f"最终硬件物理状态: torque={arm.torque_nm} N·m, brake_engaged={arm.brake_engaged}")
```

运行这段演练，终端输出如下：

```text
[INFO] 电磁抱闸已释放，伺服闭环使能。
[INFO] step=0 闭环正常: q=0.20 -> goal=0.40 | tau=+4.0 N·m
[WARNING] step=1 跳过单帧损坏报文 raw='GARBLED_FRAME' (could not convert string to float: 'GARBLED_FRAME')
[INFO] 急停收尾完成：力矩已归零 (0.0 N·m)，机械抱闸已锁死！
[ERROR] 顶层安全监控捕获停机故障: 当前角 q=0.00 rad 陷入运动学奇异点 | 根因: ZeroDivisionError('float division by zero')
最终硬件物理状态: torque=0.0 N·m, brake_engaged=True
```

仔细品味最后两行执行顺序：在 `step=2` 抛出致命异常后，**先由 `finally` 稳稳把电机力矩归零并锁上机械抱闸，随后异常才传递到顶层安全监控器记录归档**——这就是用 Python 异常契约守护物理世界机器安全的工程之美！

---

## 9. 具身连接点：从本章通往机器人技术栈

本章建立的异常契约、故障日志与排障方法论，将直接赋能后续每一门高阶工程课：

- **`try / finally` 清理 → 自定义 `with` 上下文管理器**：每次手动写 `release_brake()` 配对 `finally: engage_mechanical_brake()` 仍有可能被调用者遗忘；进入下一章 [10 · 迭代器、上下文管理器、描述符与元类](./10-Advanced-Features.md)，你将把这套硬件使能/抱闸逻辑封装成一行全自动的 `with safe_arm_session(arm):`！
- **内部不变量与异常契约 → 自动化单元测试回归**：在 [16 · 测试、TDD、Mock 与覆盖率](./16-Testing.md) 中，你将使用 `pytest.raises(JointLimitExceededError)` 自动验证安全限位异常在每次代码改动后依然百发百中。
- **结构化分级 `logging` → 机器人守护进程与云端运维**：衔接 [17 · 自动化、CLI、日志、配置与部署](./17-DevOps.md) 与 [ROS2 DDS 实时通信、`ros2_control` 与 TF2 坐标树](../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 的节点级日志诊断体系。
- **数值有限值探针与急停抱闸范式 → 真机零样本部署看门狗**：在 [全身遥操作与 Sim-to-Real 零样本真机部署](../embodied-core/13-Whole-Body-Teleop-and-Sim2Real-Safety.md) 中，策略网络输出端正是依靠 `NaN/Inf` 拦截、关节跳变限幅与 `finally` 阻尼急停看门狗，保护昂贵的双臂与人形真机硬件。

---

## 10. 常见误区

- **写 `except Exception: pass` 或裸 `except:` 吞掉一切异常**：不仅掩盖真正的软件 Bug 让程序带着损坏状态继续运行，裸 `except:` 还会吞掉用户按 `Ctrl+C` 触发的 `KeyboardInterrupt`，导致失控程序无法紧急停止。
- **把大段业务逻辑全部塞进同一个 `try` 块**：导致真正的代码 Bug 被误当成预期的外部输入错误捕获；应只把可能抛预期异常的最小语句放进 `try`，后续处理放进 `else`。
- **在 `except` 中抛新异常却漏写 `from exc`**：切断了底层原始异常堆栈，导致排障时只看到笼统的高层提示而找不到具体出错行与底层原因。
- **拿 `assert` 校验用户输入、通信数据或物理安全限位**：Python 以 `-O` 优化模式运行时会直接剥离所有 `assert` 语句，外部契约与安全边界必须使用 `if ...: raise ...`。
- **在日志中明文打印密钥或用剩余 `print` 充当生产日志**：带来严重的凭据泄露安全隐患，且缺乏时间戳、级别过滤与 `logger.exception` 自动堆栈录制能力。
- **遇到数值静默 Bug 盲目凑参数或无记录强行抹零**：掩盖了维度广播错位或单位制混用等根本错误，应通过最小金标输入与二分探针精准定位根因。

---

## 小结

- 异常是函数公开契约的有机部分，能将正常主干逻辑与故障恢复通道清晰解耦；需严格区分编译期 `SyntaxError`、可捕获的运行时异常与不报错的静默逻辑错误。
- `try / except / else / finally` 各司其职：按“子类在前、父类在后”精准捕获 `Exception` 子类（绝不乱捕 `BaseException`），用 `else` 缩小受保护范围，用 `finally`（或 `with`）保证硬件抱闸与资源释放铁律执行。
- 主动报错使用 `raise`，跨层转换使用 `raise DomainError(...) from exc` 保留完整因果链；自定义异常以“调用者是否采取不同恢复动作”为划分准则。
- `assert` 仅限内部不变量自检（`-O` 模式会被移除，禁放外部校验与副作用代码）；工程排障依靠分级脱敏的 `logging`（含 `logger.exception`）、`breakpoint()`/`pdb` 六大单步命令及数值形状/有限值二分探针。

---

## 练习与参考答案

1. **为什么在代码中严禁随手写不带异常类型的裸 `except:`？如果顶层主循环确实需要兜底记录未知故障，应该捕获哪个基类？**
   - **参考答案**：裸 `except:` 等同于捕获 `BaseException`，会将用户按 `Ctrl+C` 触发的 `KeyboardInterrupt` 和进程退出信号 `SystemExit` 一并拦截吞掉，导致程序无法紧急中止。顶层兜底应捕获常规异常基类 `except Exception:`，同时使用 `logger.exception(...)` 完整记录堆栈并执行安全停机清理。
2. **在 `try / except / else / finally` 结构中，把后续计算放进 `else` 块与直接写在 `try` 块末尾有什么本质区别？若 `try` 块里执行了 `return 42`，`finally` 块还会执行吗？**
   - **参考答案**：`else` 块仅在 `try` 块未抛出任何异常时运行，且 `else` 内部抛出的异常不会被上方的 `except` 子句捕获，从而避免把后续代码自身的 Bug 误当成 `try` 步骤的预期异常掩盖掉。即使 `try`（或 `except`）中执行了 `return 42`，Python 仍保证在函数真正返回前先执行完 `finally` 块。
3. **为什么绝不能写 `assert abs(target_torque) <= 35.0` 来做机器人电机安全力矩限幅？正确写法是什么？**
   - **参考答案**：当使用 `python3 -O` 优化模式运行程序时，解释器会在编译字节码阶段彻底移除所有 `assert` 语句，导致该安全限幅完全失效。外部输入与物理安全边界必须使用永不失效的条件判断加显式异常：`if abs(target_torque) > 35.0: raise JointLimitExceededError(...)`。
4. **捕获到底层 `KeyError` 后，写 `raise ConfigError("配置损坏") from exc` 相比直接写 `raise ConfigError("配置损坏")` 有什么关键优势？**
   - **参考答案**：`from exc` 会显式建立异常因果链（将原异常保存在新异常的 `__cause__` 属性中），在日志与 `Traceback` 中同时展示高层业务语义（哪个配置模块失败）与底层直接根因（具体缺失了哪个键名及原始报错行号），极大提升故障定位效率。

---

## 参考与来源

- [Python 官方教程 — 错误与异常（Errors and Exceptions）](https://docs.python.org/3/tutorial/errors.html)
- [Python 官方标准库 — 内置异常继承层次（Built-in Exceptions）](https://docs.python.org/3/library/exceptions.html#exception-hierarchy)
- [Python 官方指南 — Logging HOWTO 日志使用教程](https://docs.python.org/3/howto/logging.html)
- [Python 官方标准库 — `pdb` Python 交互式调试器](https://docs.python.org/3/library/pdb.html)
