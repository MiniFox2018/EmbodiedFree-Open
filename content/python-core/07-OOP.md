# 07 · 面向对象编程

> **学习目标**：从零建立类（`class`）与实例对象的核心心智模型，彻底祛魅 `self` 参数与属性查找机制，熟练掌握 `@classmethod` 替代构造器、`@property` 受控属性、“组合优于继承”工程原则、鸭子类型与 `typing.Protocol` 结构化接口，以及 `__repr__`、`__getitem__`、`__call__` 等魔术方法在具身控制器与强化学习仿真环境中的实战应用。

> **前置建议**：建议先完成 [03 · 函数、参数、装饰器与生成器](./03-Functions.md)（函数参数与 `@` 装饰器基础）与 [04 · 内置数据结构与常用容器](./04-Data-Structures.md)（字典、列表与可变对象引用）。

---

## 1. 为什么有了函数和字典，还需要面向对象（OOP）？

### 1.1 从“散装零件”到“有生命边界的个体”

学完前六章，你已经能用字典 `dict` 存数据、用函数 `def` 写逻辑了。很多初学者走到这里都会产生一个非常真诚的疑问：*“我用字典 `joint = {'name': 'hip', 'q': 0.0, 'max_tau': 35.0}` 加上几个普通函数不也能写程序吗？为什么要多学一套 `class` 语法？”*

当你只控制一个关节时，裸字典确实够用。但想象你要同时管理一台人形机器人全身 **29 个关节电机**、**2 台深度相机**和 **1 枚 IMU 惯导**：

- **字典没有结构护栏**：队友不小心把键名 `"max_tau"` 拼成了 `"max_torque"`，或者在代码某处随手写了 `joint["q"] = 999.0`（瞬间超出物理机械限位），裸字典不会吭一声，直到真机连杆当场撞断；
- **数据与行为被迫分家**：操作电机的十几个函数散落在各处，每次调用都要把一整包参数传来传去，谁能改哪些字段全靠口头自觉。

**面向对象编程（Object-Oriented Programming, OOP）**的核心洞见非常朴素：**当“一组专属状态数据”和“专门操作这组数据的行为函数”总是形影不离时，干脆用一道清晰的边界把它们打包成一个有生命的独立个体——这就是对象（Object）！**

### 1.2 跨学科隐喻：CAD 机械图纸（`Class`）与流水线真机（`Instance`）

请用机械工程中最直观的一对概念来建立直觉：

- **类（Class）＝ 工程师画好的 CAD 机械设计图纸**。图纸本身不能通电干活，但它精确规定了“这类关节电机拥有哪些状态指标（名称、当前角度、温度）以及能响应哪些动作指令（上电归零、施加力矩）”。按 PEP 8 规范，类名一律采用首字母大写的驼峰命名法 **`PascalCase`**（如 `JointMotor`、`PDController`）。
- **实例（Instance / Object）＝ 工厂按这张图纸造出来的每一台真实电机**。同一张 `JointMotor` 图纸可以造出左髋电机 `left_hip`、右膝电机 `right_knee` 等几十台真机——它们共享图纸规定的行为逻辑，但每台真机当前的转角和发热温度彼此完全独立！

---

## 2. 从零定义第一个类：`__init__`、`__new__` 与彻底祛魅 `self`

### 2.1 定义类、创建实例与 `__init__` 初始化

我们动手画出人生第一张类图纸 `JointState`，并用它造出两台独立的关节实例：

```python
class JointState:
    """表示单个机器人旋转关节的运动状态。"""

    def __init__(self, name: str, angle_rad: float = 0.0) -> None:
        self.name = name              # 绑定实例属性：关节名称
        self.angle_rad = angle_rad    # 绑定实例属性：当前角度（单位：rad）

    def move(self, delta_rad: float) -> None:
        """将当前关节转动指定弧度增量。"""
        self.angle_rad += delta_rad

    def summary(self) -> str:
        """返回可读的状态摘要字符串。"""
        return f"[{self.name}] q = {self.angle_rad:+.4f} rad"


# 按图纸实例化两台彼此独立的关节对象（像调用函数一样加括号调用类名）
shoulder = JointState("shoulder_pan", 0.10)
elbow = JointState("elbow_flex", -0.50)

shoulder.move(0.25)          # 只让肩关节转动 +0.25 rad，肘关节纹丝不动！
print(shoulder.summary())    # [shoulder_pan] q = +0.3500 rad
print(elbow.summary())       # [elbow_flex] q = -0.5000 rad
```

当我们写下 `shoulder = JointState("shoulder_pan", 0.10)` 时，Python 幕后其实分两步完成了交房手续：

1. **`__new__` 负责“浇筑毛坯房”**：Python 底层的特殊方法 `__new__` 先在内存里开辟一块空白的 `JointState` 对象空间（99% 的日常开发完全不需要自己写 `__new__`，仅在定制不可变类型子类或底层对象池时才会触碰）；
2. **`__init__` 负责“拎包精装修”**：Python 紧接着把刚造好的空白对象作为第一个参数（`self`），连同你传入的 `"shoulder_pan"` 和 `0.10` 一起交给 **`__init__` 初始化方法**，由 `self.name = name` 把属性标签贴到这间新房子的墙上（注意：`__init__` 固定不返回任何值，即返回 `None`）。

> **构造器工程铁律：保持 `__init__` 轻量、纯净、瞬间完成！**
> `__init__` 只应该做参数合法性检查与初始状态赋值。**切忌在 `__init__` 里暗中发起耗时的网络连接、阻塞打开硬件串口（如等待激光雷达握手 5 秒）或启动后台线程**——否则队友只是想在离线单元测试里创建一个对象实例，程序就会因为找不到真实硬件而当场卡死！涉及外部 I/O 的动作，应单独提供显式的 `.connect()` 方法或工厂函数。

### 2.2 一语道破天机：彻底祛魅 `self`！

几乎所有零基础同学第一次写类时都会纳闷：*“为什么定义 `def move(self, delta_rad):` 括号里写了两个参数，调用 `shoulder.move(0.25)` 时却只传了一个 `0.25`？这个 `self` 到底是什么魔法？”*

揭开谜底只需要看下面这两行**在 Python 底层 100% 完全等价**的代码：

```python
wrist = JointState("wrist_roll", 0.10)

# 你日常写的优雅简写（通过实例调用绑定方法）：
wrist.move(0.25)

# Python 解释器在幕后实际翻译执行的真身（通过类名调用函数，把实例塞进第 1 个参数）：
JointState.move(wrist, 0.25)

print(round(wrist.angle_rad, 4))  # 0.6 —— 两次各加 0.25，从 0.10 走到了 0.60！
```

真相大白：**`self` 根本不是神秘咒语，甚至连 Python 保留关键字都不是（只是全社区雷打不动的命名惯例）！它仅仅是实例调用方法时，自动把自己递进第一个参数位置的“我自己”这枚身份标签。** 正因为拿到了 `self`，图纸上共用的一份 `move` 代码才能分清此刻该修改 `shoulder.angle_rad` 还是 `elbow.angle_rad`。如果你在定义实例方法时漏写了首参数 `self`，调用时就会报出经典的 `TypeError: move() takes 1 positional argument but 2 were given`——现在你一眼就能看懂为什么“明明只传了 1 个参数，报错却说给了 2 个”了吧！

---

## 3. 类属性 vs 实例属性，以及三种方法的分工

### 3.1 类属性共享机制与“可变类属性串台惨案”

在类定义体内，变量贴在不同的位置，寿命和共享范围截然不同：

- **类属性（Class Attribute）**：直接顶格写在 `class` 内部、所有方法之外。它保存在类图纸本身上，**所有实例共享同一份**，非常适合存放物理换算常数或默认配置；
- **实例属性（Instance Attribute）**：在 `__init__` 内通过 `self.xxx = ...` 绑定，保存在每台实例自己的字典（`obj.__dict__`）中，**各实例彼此独立**。

当你读取 `obj.attr` 时，Python 先翻找**实例自己的口袋**（`obj.__dict__`），找不到再去翻**类图纸的口袋**（`Class.__dict__`）。理解了这一点，请立刻避开面向对象初学者的**头号血泪大坑——把可变列表 `[]` 或字典 `{}` 写成类属性**：

```python
class BadFaultTracker:
    # ❌ 严重 Bug：faults 列表是类属性，整张图纸只有唯一一个列表对象！
    faults: list[str] = []

    def __init__(self, motor_id: str) -> None:
        self.motor_id = motor_id


class SafeFaultTracker:
    # ✅ 正确示范：类属性只放不可变常量；可变容器一律在 __init__ 里用 self 独立新建！
    MAX_LOG_COUNT: int = 100

    def __init__(self, motor_id: str) -> None:
        self.motor_id = motor_id
        self.faults: list[str] = []   # 每次实例化都创建一个全新的独立列表！


b1, b2 = BadFaultTracker("M1"), BadFaultTracker("M2")
b1.faults.append("OVERHEAT")
print("错误共享:", b2.faults)         # ['OVERHEAT'] —— M1 过热，正常的 M2 竟也背上了故障黑锅！

s1, s2 = SafeFaultTracker("M1"), SafeFaultTracker("M2")
s1.faults.append("OVERHEAT")
print("安全隔离:", s2.faults)         # [] —— M2 清清白白，互不干扰！
```

### 3.2 实例方法、`@classmethod` 工厂与 `@staticmethod`

除了首参数是 `self` 的普通实例方法，Python 还提供了两个内置装饰器来改变方法的绑定方式：

#### 1. `@classmethod`（类方法，首参数惯例写 `cls`）——替代构造器工厂之王

在第 01 章我们立下规矩：机器人内部计算一律统一用国际标准单位**弧度（`rad`）**。因此类的主构造器 `__init__` 应该只收弧度，保持内部干净单一；但如果外部配置文件里写的是人类爱看的角度（`90.0 deg`），或者是一整块配置字典呢？这时用 `@classmethod` 提供 `from_degrees`、`from_dict` 等**语义化替代构造器**堪称绝配：

```python
import math


class RevoluteJoint:
    def __init__(self, name: str, limit_rad: float) -> None:
        self.name = name
        self.limit_rad = limit_rad

    @classmethod
    def from_degrees(cls, name: str, limit_deg: float) -> "RevoluteJoint":
        """替代构造器：接收角度制参数，换算后委托 cls(...) 构造实例。"""
        return cls(name, limit_deg * math.pi / 180.0)

    @staticmethod
    def is_valid_name(name: str) -> bool:
        """静态辅助校验：既不依赖 self 实例状态，也不依赖 cls 类对象。"""
        return len(name) > 0 and name.replace("_", "").isalnum()


wrist = RevoluteJoint.from_degrees("wrist_roll", 180.0)
print(wrist.name, round(wrist.limit_rad, 4))          # wrist_roll 3.1416
print(RevoluteJoint.is_valid_name("wrist_roll"))      # True
```

**为什么 `@classmethod` 里要写 `return cls(...)` 而不是写死 `RevoluteJoint(...)`？** 因为 `cls` 代表“当前实际调用这个方法的类”！将来如果有一个子类 `TorqueLimitedJoint` 继承了 `RevoluteJoint`，当你调用 `TorqueLimitedJoint.from_degrees(...)` 时，`cls` 自动就是那个子类，造出来的也是原汁原味的子类实例！

#### 2. `@staticmethod`（静态方法，无 `self` 也无 `cls`）

它本质上就是一个恰巧借住在类名命名空间下的普通函数。工程经验是：如果这个工具函数和当前类概念紧密绑定（如 `is_valid_name`），可以放成 `@staticmethod`；如果是个通用的数学工具，直接按第 06 章写成模块顶层函数反而更简洁。

---

## 4. Python 式封装哲学：下划线约定与 `@property` 受控属性

### 4.1 单下划线 `_x` 与双下划线 `__x` 的真相

很多学过 C++ 或 Java 的同学来找 `private` 关键字，发现 Python 根本没有！Python 社区奉行 **“Consenting Adults（我们都是负责任的成年人）”** 哲学——相信调用者不会恶意拆毁内部结构，通过简洁的下划线命名约定来沟通边界：

- **无前缀公开属性（`joint.name`）**：正式对外承诺的稳定接口，放心读写。
- **单下划线前缀（`joint._pos_rad`）**：全行业通行的**“内部实现，请勿直接触碰”君子协定**。编辑器不会主动向外部推荐补全它，`from module import *` 也会自动跳过它。95% 的内部字段用单下划线就足够了！
- **双下划线前缀（`joint.__calib_offset`）**：触发编译期**名称改写（Name Mangling）**——Python 会自动在前面拼上类名，把它改名为 `_ClassName__calib_offset`。请注意：**它的设计初衷仅仅是防止多层继承时子类无意间起了同名内部变量把父类的变量冲掉，绝不是什么加密保险箱！** 任何人在外面写 `joint._ClassName__calib_offset` 照样能直接读写它，因此切勿拿双下划线假装数据安全。

### 4.2 `@property` 与 `@setter`：像普通变量一样优雅，像安检门一样严密！

在传统语言里，程序员为了怕以后加校验逻辑，往往从第一天起就把每个字段都包成啰嗦的 `arm.set_target_rad(1.2)` 和 `arm.get_target_rad()`，导致数学公式写出来臃肿不堪。

Python 的 **`@property` 装饰器**彻底终结了这种纠结！你可以先大方地公开普通属性；哪天需要为该属性加上**物理上下限拦截**或**实时派生换算**时，只需把存储值藏进内部 `_target_rad`，再挂上同名的 `@property`（负责读取）与 `@target_rad.setter`（负责写入校验）——**外部调用方连半个字符都不用改**，依然写清爽的 `motor.target_rad = 5.0`，背后却自动过了安检门：

```python
import math


class SafeActuator:
    """带关节软限位保护与角度实时换算的执行器。"""

    def __init__(self, name: str, max_abs_rad: float = 1.5708) -> None:
        if max_abs_rad <= 0.0:
            # 主动抛出 ValueError 阻止创建物理意义非法的对象（第 09 章将详讲异常体系）
            raise ValueError("max_abs_rad 必须为正数")
        self.name = name
        self._max_abs_rad = max_abs_rad
        self._target_rad = 0.0

    @property
    def target_rad(self) -> float:
        """读取当前目标弧度。"""
        return self._target_rad

    @target_rad.setter
    def target_rad(self, value: float) -> None:
        """写入目标弧度时自动执行 [-max_abs_rad, +max_abs_rad] 物理软限幅。"""
        self._target_rad = max(-self._max_abs_rad, min(float(value), self._max_abs_rad))

    @property
    def target_deg(self) -> float:
        """只读派生属性：无需额外存储避免数据不同步，每次访问实时由弧度换算为角度！"""
        return self._target_rad * 180.0 / math.pi


act = SafeActuator("knee_pitch", max_abs_rad=math.pi / 2)
act.target_rad = 99.0   # 外部试图下发危险的 99 弧度指令，setter 自动将其限幅在 +π/2！
print(f"安全截断后: {act.target_rad:.4f} rad ({act.target_deg:.1f}°)")
# 输出: 安全截断后: 1.5708 rad (90.0°)
```

注意看 `target_deg`：它只有 `@property` 而没有配 `@target_deg.setter`，因此它天生就是一个**只读计算属性**（外部若强行写 `act.target_deg = 30` 会立即报 `AttributeError` 拦截），既省去了维护两份冗余状态导致数据不一致的风险，又比 `act.get_target_deg()` 自然得多！

---

## 5. 继承、`super()` 与“组合优于继承”铁律

### 5.1 继承（`is-a`）与 `super().__init__()`

当两个类确实存在严格的分类学从属关系——即**“子类是一种（`is-a`）更具体的父类”**（例如“带滤波的温度传感器**是一种**传感器”）时，可以使用**继承（Inheritance）**复用公共逻辑，并通过 **`super()`** 调用父类的初始化或方法：

```python
class Sensor:
    """所有传感器的通用基类。"""

    def __init__(self, frame_id: str) -> None:
        self.frame_id = frame_id

    def read(self) -> float:
        return 0.0


class RangeFinder(Sensor):
    """激光测距传感器（RangeFinder is-a Sensor）。"""

    def __init__(self, frame_id: str, max_range_m: float) -> None:
        super().__init__(frame_id)        # 先委托父类完成 frame_id 初始化
        self.max_range_m = max_range_m    # 再补充子类独有的量程属性

    def read(self) -> float:              # 重写（Override）父类的同名方法
        return min(1.25, self.max_range_m)


lidar = RangeFinder("base_laser", max_range_m=10.0)
print(lidar.frame_id, lidar.read(), isinstance(lidar, Sensor))  # base_laser 1.25 True
```

### 5.2 现代软件工程第一铁律：组合优于继承（Composition over Inheritance）

初学者刚学会继承时，最容易犯的过度设计通病就是搭出一棵五六层深的“家谱大树”：
`Robot` → `MobileRobot` → `LeggedRobot` → `QuadrupedRobot` → `ArmedQuadrupedRobot`……
结果有一天实验室造了一台“轮式底盘 + 同款六轴机械臂”的新机器人，你立刻傻眼了：机械臂控制代码死死焊在 `LeggedRobot` 分支底下，轮式机器人根本没法借用！牵一发动全身的深层继承树，是大型机器人代码库腐化的头号元凶。

**解药非常干脆：除非真的是纯粹的 `is-a` 抽象分类，否则一律优先使用 `has-a`（拥有部件）的组合模式！**
就像真机装配车间一样：机器人不是通过血缘变异长出机械臂的，而是**底盘对象肚子里持有一个 `imu` 传感器实例、一个 `arm` 机械臂实例和一个 `controller` 策略实例**——今天想把 PD 控制器换成神经网络策略，只需在初始化时换插一个组件对象，一行底盘代码都不用改！

### 5.3 多重继承、Mixin 与 MRO（C3 线性化顺序）

Python 语法允许一个类同时继承多个父类：`class SmartSensor(JsonExportMixin, RangeFinder):`。当多个父类存在错综复杂的“菱形继承”时，Python 使用 **C3 线性化算法**计算出一条唯一、无歧义的属性与方法查找链条，称为 **MRO（Method Resolution Order，方法解析顺序）**，随时可用 `ClassName.mro()` 查看：

```python
class TimestampMixin:
    """轻量插件类（Mixin）：只横向注入单项辅助能力，不维护复杂独立状态。"""

    def tag_packet(self, val: float, ts_sec: float) -> dict[str, str | float]:
        return {"ts": ts_sec, "value": val}


class SmartRangeFinder(TimestampMixin, RangeFinder):
    pass


smart = SmartRangeFinder("front_tof", max_range_m=5.0)
print(smart.tag_packet(smart.read(), ts_sec=12.4))
print([cls.__name__ for cls in SmartRangeFinder.mro()])
# 输出:
# {'ts': 12.4, 'value': 1.25}
# ['SmartRangeFinder', 'TimestampMixin', 'RangeFinder', 'Sensor', 'object']
```

看最后一行打印出的 MRO 列表（一切类的终极祖先都是内置根类 `object`）：顺便记住一个深刻真相——**`super()` 并不是简单地找“当前类的亲生父类”，而是顺着当前实例的 MRO 列表找“排在后面的下一站队友”**。在工程实践中，请将多重继承严格克制在这种无状态的小型 **Mixin（功能混入插件）** 上，绝不要编织复杂的多父类状态网。

---

## 6. 多态、鸭子类型、`ABC` 与标准快换法兰 `Protocol`

### 6.1 鸭子类型（Duck Typing）与多态

在动态语言中，有一句家喻户晓的格言：*“如果一只鸟走起来像鸭子、游起来像鸭子、叫起来也像鸭子，那我就叫它鸭子。”*
放到机器人控制循环里，这就是**多态（Polymorphism）与鸭子类型**：主控制循环根本不在乎你传进来的末端工具姓什么、继承自哪个祖宗类——只要它身上有 `.actuate(command)` 方法，主循环就能一视同仁地驱动它！（顺带提醒：Python **不支持** C++/Java 那种写三个同名函数靠参数类型区分的“方法重载”，在同一个类里写两个同名 `def move` 后者会直接覆盖前者；需要支持多种入参形态时，请使用默认参数或 3.2 节的 `@classmethod` 工厂。）

### 6.2 `abc.ABC` vs `typing.Protocol`：像机器人标准快换法兰一样定义接口

纯靠口头约定的鸭子类型有个痛点：万一新同事写夹爪驱动时把 `.actuate()` 错拼成了 `.activate()`，写代码时毫无察觉，要等到真机运行到抓物体那一刻才会崩溃。为了给接口加上刚性契约，Python 提供了两套互补的现代化武器——我们可以用**工业机械臂末端的 ISO 9409 标准快换法兰盘**来理解它：

#### 1. 抽象基类 `abc.ABC` + `@abstractmethod`（强制血统认亲）

子类**必须显式继承**该抽象基类，且必须把所有标记为 `@abstractmethod` 的方法全部实现；只要漏实现哪怕一个，**在尝试创建实例的那一瞬间，Python 运行时就会立即报 `TypeError` 拦住你**：

```python
from abc import ABC, abstractmethod


class GripperBase(ABC):
    @abstractmethod
    def set_opening(self, ratio: float) -> str:
        """0.0 表示全闭，1.0 表示全开；子类必须实现此方法！"""


class TwoFingerGripper(GripperBase):
    def set_opening(self, ratio: float) -> str:
        clamped = max(0.0, min(1.0, ratio))
        return f"二指夹爪开合度设为 {clamped:.0%}"


# GripperBase()  # 若直接实例化抽象基类，当场触发 TypeError！
g = TwoFingerGripper()
print(g.set_opening(0.8))  # 二指夹爪开合度设为 80%
```

#### 2. `typing.Protocol`（结构化子类型——Python 现代工程首选）

如果夹爪类来自别人写好的第三方闭源 SDK，你没法去改别人的源码让它继承你的 `GripperBase` 怎么办？Python 3.8+ 引入的 **`Protocol`（协议）**完美契合了快换法兰精神：**完全不需要显式继承！只要任何类拥有协议所声明的方法名与签名，静态类型检查器（如 `mypy` / `pyright`）就自动认定它符合法兰标准**（加上 `@runtime_checkable` 后连运行时的 `isinstance` 也能识别方法存在性）：

```python
from typing import Protocol, runtime_checkable


@runtime_checkable
class EndEffector(Protocol):
    """末端执行器快换法兰协议：无需继承，具备 set_opening 方法即合规！"""

    def set_opening(self, ratio: float) -> str: ...


class VacuumSuctionCup:   # 注意：括号里空空如也，根本没有继承 EndEffector！
    def set_opening(self, ratio: float) -> str:
        state = "释放破真空" if ratio > 0.5 else "吸盘吸附锁紧"
        return f"真空吸盘 -> {state}"


def trigger_tool(tool: EndEffector, open_ratio: float) -> None:
    print(tool.set_opening(open_ratio))


cup = VacuumSuctionCup()
print(isinstance(cup, EndEffector))  # True！结构匹配即通过快换法兰认证！
trigger_tool(g, 0.2)                 # 二指夹爪开合度设为 20%
trigger_tool(cup, 0.0)               # 真空吸盘 -> 吸盘吸附锁紧
```

---

## 7. 魔术方法（Dunder Methods）：融入 Python 原生语法血脉

### 7.1 什么是魔术方法？`__repr__` vs `__str__`

形如 `__init__`、`__len__` 这样首尾各带两个下划线的方法，社区亲切地简称为 **Dunder Methods（Double UNDERscore）** 或魔术方法。它们是 **Python 数据模型（Data Model）的底层钩子**——你几乎从不手动写 `traj.__len__()`，而是当你写下自然的 `len(traj)`、`traj[0]`、`print(traj)` 时，Python 虚拟机在幕后自动帮你调用对应的双下划线方法！

写任何一个自定义类，**第一件该补上的魔术方法就是 `__repr__`**。没有它时，直接打印对象只会吐出冷冰冰的内存地址 `<__main__.Pose2D object at 0x104...>`，调试时毫无信息量：

- **`__repr__(self) -> str`（面向开发者的精确调试表示）**：目标是清晰无歧义地展示对象的类名与关键字段（最好一眼能看出怎么重建它）。**黄金偷懒铁律：如果只想写一个，永远写 `__repr__`**——因为当没定义 `__str__` 时，`print(obj)` 和 `f"{obj}"` 会自动回退调用 `__repr__`！
- **`__str__(self) -> str`（面向终端用户的友好展示文本）**：仅当你需要 `print(obj)` 输出比调试视图更简短的人话时才额外定义。

### 7.2 容器协议（`__len__`、`__getitem__`）、值相等 `__eq__` 与可调用对象 `__call__`

看下面两个精炼的具身小组件，一次体验四大高频魔术方法如何让自定义类拥有原生内置容器与函数般的丝滑手感：

```python
import math


class WaypointBuffer:
    """支持 len()、索引切片与值判等的二维轨迹航点序列。"""

    def __init__(self, points: list[tuple[float, float]]) -> None:
        self._points = list(points)

    def __repr__(self) -> str:
        return f"WaypointBuffer(n={len(self._points)}, points={self._points!r})"

    def __len__(self) -> int:
        return len(self._points)

    def __getitem__(self, index: int | slice) -> tuple[float, float] | list[tuple[float, float]]:
        return self._points[index]

    def __eq__(self, other: object) -> bool:
        if not isinstance(other, WaypointBuffer):
            return NotImplemented
        return self._points == other._points


traj = WaypointBuffer([(0.0, 0.0), (0.5, 0.2), (1.0, 0.8)])
print(traj)                                              # WaypointBuffer(n=3, points=[(0.0, 0.0), ...])
print("航点数:", len(traj), "| 终点:", traj[-1])          # 航点数: 3 | 终点: (1.0, 0.8)
print(traj == WaypointBuffer([(0.0, 0.0), (0.5, 0.2), (1.0, 0.8)]))  # True
```

（提示：如果你的类只是单纯存放几个数据字段而没有复杂行为，Python 标准库 `from dataclasses import dataclass` 提供了 `@dataclass` 装饰器，能一键帮你自动生成 `__init__`、`__repr__` 和 `__eq__`，后续做配置管理时非常省心！）

最后隆重介绍具身智能与深度学习领域出镜率极高的魔术方法——**`__call__`**：
**一旦在类里定义了 `def __call__(self, ...)`，这个类的实例对象就可以直接加括号 `obj(x)` 像普通函数一样被调用！**
为什么要把函数写成可调用对象？因为普通函数跑完就忘，而**对象肚子里能持久化保存参数配置与历史状态**（比如滤波器的上一帧读数、神经网络的权重矩阵）！以后你学 PyTorch 写视觉策略网络 `action = policy_model(image_tensor)` 时，背后触发的正是 `nn.Module.__call__`！

---

## 8. 最小综合演练：基于组合、协议与 `__call__` 的单关节具身仿真环境

现在，我们彻底告别教科书里俗套的“银行账户”和“猫狗叫”，综合运用本章四大支柱——**`@classmethod` 工厂、`@property` 物理限幅、`typing.Protocol` + `__call__` 可调用控制器，以及“组合优于继承”架构**——手把手搭出一个遵循强化学习社区标准（Gymnasium `reset()` / `step()` 范式）的**单关节闭环物理仿真器**！

物理模型非常直观：设旋转关节转动惯量为 `I`、阻尼系数为 `b`，在电机控制力矩 `τ` 驱动下，角加速度满足转动牛顿第二定律 $\ddot{q} = (\tau - b\dot{q}) / I$；而我们的比例-微分（PD）反馈控制器按误差实时计算输出力矩：

$$\tau = K_p (q_{\text{target}} - q) - K_d \dot{q}$$

完整零依赖可运行代码如下：

```python
import math
from typing import Protocol


class PolicyCallable(Protocol):
    """控制器结构化协议：任何可像 policy(q_target, q, dq) 一样调用的对象均满足契约！"""

    def __call__(self, q_target_rad: float, q_rad: float, dq_rad_s: float) -> float: ...


class PDController:
    """比例-微分（PD）关节伺服控制器：通过 __call__ 让实例像函数一样被调用。"""

    def __init__(self, kp: float, kd: float) -> None:
        if kp < 0.0 or kd < 0.0:
            raise ValueError("PD 增益 kp 与 kd 必须非负")
        self.kp = kp
        self.kd = kd

    def __repr__(self) -> str:
        return f"PDController(kp={self.kp:.1f}, kd={self.kd:.1f})"

    def __call__(self, q_target_rad: float, q_rad: float, dq_rad_s: float) -> float:
        return self.kp * (q_target_rad - q_rad) - self.kd * dq_rad_s


class JointActuator:
    """单关节物理执行器组件（含力矩软限幅与半隐式欧拉动力学积分）。"""

    def __init__(
        self,
        name: str,
        max_torque_nm: float,
        inertia: float = 0.05,
        damping: float = 0.15,
    ) -> None:
        self.name = name
        self._max_torque_nm = max_torque_nm
        self._inertia = inertia
        self._damping = damping
        self._q_rad = 0.0
        self._dq_rad_s = 0.0

    @classmethod
    def standard_wrist(cls, name: str = "wrist_pitch") -> "JointActuator":
        """替代构造器工厂：一键生成标准轻量级手腕关节参数。"""
        return cls(name=name, max_torque_nm=8.0, inertia=0.04, damping=0.12)

    @property
    def q_rad(self) -> float:
        return self._q_rad

    @property
    def dq_rad_s(self) -> float:
        return self._dq_rad_s

    @property
    def q_deg(self) -> float:
        return self._q_rad * 180.0 / math.pi

    def reset_state(self, q0_rad: float = 0.0) -> None:
        self._q_rad = q0_rad
        self._dq_rad_s = 0.0

    def integrate(self, cmd_torque_nm: float, dt_sec: float) -> float:
        """对输入力矩做物理饱和限幅，并向前推进一个时间步 dt_sec。"""
        tau = max(-self._max_torque_nm, min(cmd_torque_nm, self._max_torque_nm))
        ddq = (tau - self._damping * self._dq_rad_s) / self._inertia
        self._dq_rad_s += ddq * dt_sec
        self._q_rad += self._dq_rad_s * dt_sec
        return tau

    def __repr__(self) -> str:
        return f"JointActuator({self.name!r}, q={self._q_rad:+.4f} rad, dq={self._dq_rad_s:+.4f} rad/s)"


class SingleJointEnv:
    """采用『组合模式 (has-a)』装配关节组件的单关节具身仿真环境（遵循 reset/step 契约）。"""

    def __init__(self, actuator: JointActuator, target_deg: float = 45.0, dt_sec: float = 0.01) -> None:
        self.actuator = actuator
        self.target_rad = target_deg * math.pi / 180.0
        self.dt_sec = dt_sec
        self.step_count = 0

    def reset(self, q0_rad: float = 0.0) -> tuple[float, float]:
        self.actuator.reset_state(q0_rad)
        self.step_count = 0
        return self.actuator.q_rad, self.actuator.dq_rad_s

    def step(self, action_torque_nm: float) -> tuple[tuple[float, float], float, bool]:
        applied_tau = self.actuator.integrate(action_torque_nm, self.dt_sec)
        self.step_count += 1
        err = abs(self.target_rad - self.actuator.q_rad)
        reward = -err - 0.01 * abs(applied_tau)
        is_settled = err < 1e-3 and abs(self.actuator.dq_rad_s) < 1e-2
        obs = (self.actuator.q_rad, self.actuator.dq_rad_s)
        return obs, reward, is_settled


# === 组装零件并运行 100 Hz 闭环控制仿真 ===
env = SingleJointEnv(actuator=JointActuator.standard_wrist(), target_deg=45.0, dt_sec=0.01)
controller: PolicyCallable = PDController(kp=16.0, kd=1.4)

q, dq = env.reset(q0_rad=0.0)
print(f"启动控制器: {controller} | 初始状态: {env.actuator}")

for step_idx in range(1, 81):
    tau_cmd = controller(env.target_rad, q, dq)   # 触发 PDController.__call__！
    (q, dq), reward, done = env.step(tau_cmd)
    if step_idx in (1, 15, 30) or done:
        print(
            f"[step {step_idx:02d}] q={env.actuator.q_deg:6.2f}° ({q:+.4f} rad) | "
            f"dq={dq:+.3f} rad/s | done={done}"
        )
    if done:
        break
```

运行这段脚本，亲眼见证手腕关节从 `0.00°` 平滑加速、无超调阻尼减速并精准稳态锁定在 `45.00°`（`+0.7854 rad`）：

```text
启动控制器: PDController(kp=16.0, kd=1.4) | 初始状态: JointActuator('wrist_pitch', q=+0.0000 rad, dq=+0.0000 rad/s)
[step 01] q=  1.15° (+0.0200 rad) | dq=+2.000 rad/s | done=False
[step 15] q= 37.00° (+0.6457 rad) | dq=+2.256 rad/s | done=False
[step 30] q= 44.22° (+0.7718 rad) | dq=+0.232 rad/s | done=False
[step 50] q= 44.97° (+0.7848 rad) | dq=+0.010 rad/s | done=True
```

细细品味这段演练的工程美感：如果明天你要把 `PDController` 替换成训练好的强化学习神经网络策略，只要新策略同样满足 `(q_target, q, dq) -> tau` 的 `PolicyCallable` 协议，`SingleJointEnv` 和 `JointActuator` **连一行代码都不需要改动**！这就是组合模式与结构化协议赋予机器人系统的极致解耦力量。

---

## 9. 具身连接点：从本章通往机器人技术栈

- **`__enter__` / `__exit__` 与描述符底层机制 → 高级对象协议**：本章提及的 `@property` 在底层实际上由描述符协议驱动，而在 [10 · 迭代器、上下文管理器、描述符与元类](./10-Advanced-Features.md) 中，你将学会用 `with` 上下文管理器确保串口与电机使能即使遇到异常也能自动安全断电归零。
- **`SingleJointEnv` 骨架 → 万级并发强化学习仿真器**：本章亲手搭建的 `reset()` / `step()` 组合式环境，正是全行业强化学习仿真环境的标准母版！进入具身核心课 [MuJoCo 接触建模、力矩限幅校验与 JAX 并行仿真（MJX）](../embodied-core/10-MuJoCo-Contact-Dynamics-and-MJX.md) 与 [NVIDIA Isaac Lab GPU 万级并发与域随机化](../embodied-core/11-Isaac-Lab-Parallel-Sim-and-Randomization.md) 时，你会看到完全一致的管理器组合设计（`ActionManager`、`ObservationManager`、`RewardManager`）。
- **`__call__` 可调用策略对象 → 深度神经网络模块（`torch.nn.Module`）**：在后续学习模仿学习 [ACT / Diffusion Policy 低成本双臂灵巧操作与模仿学习](../embodied-core/14-Visuomotor-Imitation-ACT-and-Diffusion.md) 时，所有神经网络模型与动作分块策略均以可调用类实例的形态无缝接入控制循环。
- **ROS 2 节点面向对象封装（`class ArmNode(Node):`）**：在 [ROS2 DDS 实时通信、`ros2_control` 与 TF2 坐标树](../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 中，`rclpy` 标准节点正是通过继承 `Node` 基类并组合订阅者、发布者与定时器组件构建而成。

---

## 10. 常见误区

- **把可变列表 `[]` 或字典 `{}` 定义在类顶层当作实例默认属性**：类属性在全体实例间共享同一内存对象，会导致不同传感器或电机的状态互相串台；可变容器一律在 `__init__` 内挂到 `self` 上创建。
- **在 `__init__` 构造函数里直接发起阻塞式硬件连接或网络请求**：使对象难以实例化测试与复用，应将耗时 I/O 拆分为显式的 `.connect()` 方法。
- **把双下划线 `__name` 误当成密码级权限隔离**：名称改写仅用于避免父子类内部属性重名冲突，Python 封装依靠单下划线 `_name` 约定与清晰的 `@property` 边界。
- **像写老派 Java 一样给每个普通属性机械编写 `get_x()` / `set_x()`**：Python 直接访问公开属性即可，后续确需校验或派生计算时再无缝升级为 `@property`。
- **沉迷于构建五六层深的继承树复用代码**：深继承极度脆弱且难以跨分支复用部件，应坚持“组合优于继承（`has-a` 优于 `is-a`）”，把多重继承限制在轻量级无状态 Mixin。
- **只写了 `__str__` 却忘了写 `__repr__`**：导致把对象放进列表 `print([obj1, obj2])` 或在调试器查看时依然只显示内存地址；优先实现 `__repr__` 一举两得。

---

## 小结

- 类（`Class`）是封装状态与行为的图纸，实例（`Instance`）是各自持有独立状态字典的对象实体；`obj.method(x)` 在底层等价于 `Class.method(obj, x)`，`self` 只是指向当前实例本身的首参数标签。
- 区分全类共享的类属性与实例独享的实例属性；善用 `@classmethod`（接收 `cls`）构建 `from_degrees` 等替代构造器工厂，用 `@property` 与 `@setter` 在不改变外部属性访问语法的前提下植入物理限幅与只读派生换算。
- 架构设计遵循**组合优于继承**，通过组装独立执行器、传感器与控制器对象替代僵化的深继承树；接口契约优先采用无需强制继承的结构化协议 `typing.Protocol`，需要运行时强制约束子类实现时配合 `abc.ABC`。
- 按需实现 `__repr__`（调试表示）、`__len__`/`__getitem__`（序列访问）、`__eq__`（值判等）与 `__call__`（有状态可调用策略），让自定义具身组件自然融入 Python 原生语法生态。

---

## 练习与参考答案

1. **为什么在类顶层写 `class Trajectory: points = []` 会引发严重 Bug？当执行 `t1 = Trajectory(); t2 = Trajectory(); t1.points.append(1.0)` 后，`t2.points` 的内容是什么？应如何修正？**
   - **参考答案**：定义在类顶层的 `points = []` 是全类共享的类属性，所有实例共用内存中同一个列表对象，因此 `t2.points` 也会变成 `[1.0]`。修正方法是在 `def __init__(self):` 内部写 `self.points = []`，确保每次创建新实例时都独立分配一个新列表。
2. **为关节类编写接收角度制的替代构造器 `from_degrees` 时，为什么应该用 `@classmethod`（内部写 `return cls(...)`）而不是 `@staticmethod`（内部写死 `return Joint(...)`）？**
   - **参考答案**：`@classmethod` 会自动将实际调用该方法的类对象作为首参数 `cls` 传入；如果未来定义了子类 `SafeJoint(Joint)` 并调用 `SafeJoint.from_degrees(...)`，`cls(...)` 能自然构造并返回 `SafeJoint` 子类实例，而写死基类名的 `@staticmethod` 则只能退化返回父类 `Joint` 实例。
3. **`typing.Protocol` 与抽象基类 `abc.ABC` 在定义机器人硬件或控制器接口时有什么核心区别？各自适合什么场景？**
   - **参考答案**：`Protocol` 采用结构化子类型（静态鸭子类型），实现类无需显式继承该协议，只要方法名和参数签名匹配即视为合规，非常适合解耦模块或兼容第三方类；`abc.ABC` 采用名义子类型，要求子类显式继承并在运行时拦截未实现 `@abstractmethod` 的不完整子类，适合需要共享部分基类代码且强约束内部团队子类实现的体系。
4. **在 `PDController` 类中实现 `__call__` 方法相比写一个普通函数 `compute_pd(kp, kd, q_target, q, dq)` 有什么工程优势？**
   - **参考答案**：实现 `__call__` 后，控制器实例既能像普通函数 `ctrl(q_target, q, dq)` 一样以统一简洁的签名传入仿真主循环（与神经网络策略等其他可调用对象无缝互换），又能在实例内部持久化保存增益参数（`self.kp`、`self.kd`）或跨步历史状态（如积分项累积误差、低通滤波器上一帧状态），无需调用方每一步手动传递和保管内部状态。

---

## 参考与来源

- [Python 官方教程 — Classes（类与面向对象）](https://docs.python.org/3/tutorial/classes.html)
- [Python 官方参考手册 — Data Model（数据模型与特殊方法名）](https://docs.python.org/3/reference/datamodel.html)
- [Python 官方标准库 — `abc` 抽象基类](https://docs.python.org/3/library/abc.html)
- [Python 官方标准库 — `typing.Protocol` 结构化子类型](https://docs.python.org/3/library/typing.html#typing.Protocol)
- [PEP 544 — Protocols: Structural subtyping (static duck typing)](https://peps.python.org/pep-0544/)
