# 16 · 自动化测试、TDD、Mock 硬件隔离与覆盖率

> **学习目标**：从零建立自动化测试的确定性证据思维与测试金字塔分层认知，系统掌握标准库 `unittest` 与现代社区主力 `pytest`（原生断言内省、异常捕获、参数化测试、`fixture` 前置准备与 `yield` 清理回收、`tmp_path` 与 `conftest.py`），贯彻测试隔离六大准则与 TDD 微步反馈循环，精通 `unittest.mock`（`return_value`、`side_effect` 与精准 `patch` 命名空间边界），理解异步测试与分支覆盖率真相，并能独立编写机器人物理不变量测试与无真机 CI 测试套件。

> **前置建议**：建议先完成 [03 · 函数、参数、装饰器与生成器](./03-Functions.md)、[07 · 面向对象编程](./07-OOP.md) 与 [09 · 异常、断言与调试](./09-Exceptions-and-Debugging.md)。

---

## 1. 认知破冰：从“我刚手动跑了一次没报错”到数字风洞

### 1.1 为什么手动 `print` 调试不等于测试？

几乎每位编程初学者都经历过这样的时刻：写完一个函数，在文件末尾随手加两行 `print(my_func(10))`，在终端跑一次看到屏幕打出理想数字，便满意地删掉 `print` 宣布完工。

这种做法在几十行的小脚本里尚可应付，一旦代码超过几百行或多人协作，隐患就会迅速爆发：

1. **记忆易逝**：两周后你修改了内部一行公式，早已忘记当初手动测过哪些极端输入（负数？零？空列表？超时异常？）。
2. **回归缺陷（Regression）**：修好了新功能 A，却在不知不觉中把原本正常的旧功能 B 改坏了。
3. **人工判读疲劳**：肉眼扫视几十行终端输出极易漏看微小的符号反转或小数偏差。

**自动化测试（Automated Testing）的本质，是用另一段永久留存的代码，去自动执行被测代码并铁面无私地核对结果——它是可重复执行的确定性行为证据。** 只要敲下一条命令，计算机就能在几百毫秒内替你把上百个正常与极端场景全部重验一遍。

### 1.2 测试金字塔：三层防线各司其职

工程界不会把所有测试都写成同一种粒度，而是按照执行速度与覆盖跨度组成一座**测试金字塔（Testing Pyramid）**：

| 层级 | 名称 | 核心回答的问题 | 速度与数量特征 |
| :--- | :--- | :--- | :--- |
| **塔尖** | **端到端测试（End-to-End / E2E）** | 从用户最外层入口（如 CLI 命令或系统启动）一直到最终结果，整条业务链路通不通？ | 启动重、运行慢、数量精简，聚焦核心主干流程 |
| **塔身** | **集成测试（Integration Test）** | 多个真实组件拼在一起（如代码读写本地数据库、解析真实磁盘配置文件）接口咬合对不对？ | 涉及真实本地 I/O，中等速度与数量 |
| **塔基** | **单元测试（Unit Test）** | **单个函数或类**在完全剥离外部网络、磁盘与真机硬件的纯净隔离条件下，逻辑与边界对不对？ | **毫秒级极速、数量最多**，承担 70% 以上逻辑防线 |

测试追求的从来不是“攒够多少个测试文件”的数字游戏，而是精准守住**公共接口契约、边界极值与关键失败模式**。

### 1.3 跨学科隐喻与具身视角：航天器地面风洞与硬件在环（HIL）

航天工程师绝不会等火箭竖立在发射台上点火升空，才第一次检验姿态控制律是否发散。在真机点火前，飞控软件必须在地面**风洞试验台与数字仿真器**中历经上万次极限阵风、陀螺仪断线与推力偏心测试。

具身智能机器人软件面临完全相同的物理风险：一段未经测试的关节控制代码如果算出了正无穷 `Inf` 或反号力矩，直接刷进真实机械臂轻则触发急停抱死，重则打坏减速器甚至伤人。**单元测试就是机器人控制与感知代码的“毫秒级桌面风洞”**——让我们在不通电、不插硬件的笔记本与云端服务器上，提前拦截 90% 的致命逻辑缺陷。

---

## 2. 零门槛起步：用标准库 `unittest` 写出第一组测试

### 2.1 `TestCase`、常用断言与运行方式手把手拆解

Python 标准库自带了完整的测试框架 **`unittest`**，无需安装任何第三方包，装好 Python 就能立刻运行。我们先写一个计算关节平均角速度的小函数，再一步步为它建立自动测试：

```python
# kinematics_test_demo.py
import unittest


def calc_velocity(delta_rad: float, dt_sec: float) -> float:
    """根据角度变化量 (rad) 与时间步长 (s) 计算角速度，拒绝非正步长。"""
    if dt_sec <= 0.0:
        raise ValueError("dt_sec must be positive")
    return delta_rad / dt_sec


# 1. 定义测试类，必须继承自 unittest.TestCase
class CalcVelocityTests(unittest.TestCase):
    # 2. 每个独立测试用例必须定义为以 test_ 开头的方法！
    def test_positive_and_negative_motion(self):
        self.assertAlmostEqual(calc_velocity(0.3, 0.1), 3.0, places=7)
        self.assertEqual(calc_velocity(-4.0, 2.0), -2.0)

    def test_zero_or_negative_dt_raises_error(self):
        # 3. 用 with self.assertRaises(...) 验证非法输入“必须如期抛出指定异常”
        with self.assertRaises(ValueError):
            calc_velocity(0.5, 0.0)
        with self.assertRaises(ValueError):
            calc_velocity(0.5, -0.02)


if __name__ == "__main__":
    unittest.main()
```

初学者请牢记 `unittest` 的三个语法要点：

1. **方法名铁律**：测试方法名**必须以 `test_` 开头**（如 `test_zero_dt`）。如果你不小心写成 `check_zero_dt`，测试运行器会把它当成普通辅助函数静默跳过，一行都不会执行！
2. **丰富内置断言**：除 `assertEqual(a, b)`（核验 `a == b`）外，最常用的还有 `assertAlmostEqual(a, b, places=7)`（核验浮点数近似相等，精确到小数点后 7 位）、`assertTrue(x)`、`assertIsNone(x)`、`assertIn(item, container)`、`assertIsInstance(obj, cls)` 以及上下文管理器 `with self.assertRaises(ExpectedException):`。
3. **两种终端运行姿势**：
   - 单文件直接运行：`python3 kinematics_test_demo.py`；
   - 工程项目批量自动搜索运行：`python3 -m unittest discover -s tests -v`（自动扫描 `tests` 目录下所有 `test*.py` 文件并逐条汇报结果）。运行输出中，`.` 代表通过，`F` 代表断言不符（Fail），`E` 代表代码抛出了预期之外的崩溃异常（Error）。

### 2.2 `setUp` 与 `tearDown`：每条测试独立的自动布景师

如果多个测试方法都需要先创建一个机器人状态对象，难道要在每个 `test_` 方法开头复制粘贴一遍初始化代码吗？`unittest.TestCase` 提供了两个特殊生命周期钩子：

- **`setUp(self)`**：在**每一个** `test_*` 方法运行前都会自动重新执行一次，为你提供全新的干净对象；
- **`tearDown(self)`**：在**每一个** `test_*` 方法结束后（无论测试成功还是失败）自动执行，用于清理临时资源。

正因为每跑一条测试都会重新调用 `setUp()`，测试 A 对对象属性的修改绝不会残留污染给测试 B。

### 2.3 具身融合：物理与几何不变量测试（Invariant Testing）

在编写机器人运动学与控制器测试时，新手常犯愁：*“任意旋转角下的三角函数坐标都是无理数，我手算不出标准答案怎么写测试？”*

物理与几何学给了我们一把极其锋利的武器——**不变量测试（Invariant Testing）**。即便不知道中间某一步的具体小数，系统的物理性质也必须永远成立：

1. **正逆变换互逆性**：在二维或三维刚体空间中，把任意坐标点 $p$ 经正运动学变换到新坐标系得到 $q = T(p)$，再经逆变换算回原坐标系 $p' = T^{-1}(q)$，必有 $p' \approx p$（注意：由于第 01 章讲过的 IEEE 754 浮点舍入，严禁用 `assertEqual`，必须用 `assertAlmostEqual` 或 `np.allclose`！）。
2. **非有限数（`NaN` / `Inf`）零容忍**：面对奇异位形或传感器坏值，控制器绝不能算出 `NaN`（Not a Number）直接发往底层驱动器。
3. **力矩物理饱和钳制**：无论输入的目标角度误差有多离谱（哪怕上游视觉模型抽风发来 $10^6\,\text{rad}$），控制器算出的电机指令力矩 $\tau$ 必须永远满足闭区间不变量 $\tau \in [-\tau_{\max}, +\tau_{\max}]$。

```python
import math
import unittest


def transform_2d(px: float, py: float, yaw_rad: float, tx: float, ty: float) -> tuple[float, float]:
    """二维刚体正变换：绕原点逆时针旋转 yaw_rad 后平移 (tx, ty)。"""
    c, s = math.cos(yaw_rad), math.sin(yaw_rad)
    return (c * px - s * py + tx, s * px + c * py + ty)


def inverse_transform_2d(qx: float, qy: float, yaw_rad: float, tx: float, ty: float) -> tuple[float, float]:
    """二维刚体逆变换：先减去平移 (tx, ty)，再反向旋转 -yaw_rad。"""
    dx, dy = qx - tx, qy - ty
    c, s = math.cos(yaw_rad), math.sin(yaw_rad)
    return (c * dx + s * dy, -s * dx + c * dy)


def safe_pd_torque(q_err: float, dq_err: float, kp: float = 40.0, kd: float = 2.0, tau_max: float = 35.0) -> float:
    """带对称力矩钳制与非有限数拦截的关节 PD 控制律。"""
    if not (math.isfinite(q_err) and math.isfinite(dq_err)):
        return 0.0
    raw_tau = kp * q_err + kd * dq_err
    return max(-tau_max, min(raw_tau, tau_max))


class PhysicalInvariantTests(unittest.TestCase):
    def test_se2_forward_and_inverse_round_trip(self):
        px, py = 1.25, -0.40
        qx, qy = transform_2d(px, py, yaw_rad=0.73, tx=2.0, ty=-1.5)
        rx, ry = inverse_transform_2d(qx, qy, yaw_rad=0.73, tx=2.0, ty=-1.5)
        self.assertAlmostEqual(rx, px, places=7)
        self.assertAlmostEqual(ry, py, places=7)

    def test_torque_always_clamped_and_finite(self):
        for extreme_err in (-1e6, -5.0, 0.0, 5.0, 1e6):
            tau = safe_pd_torque(extreme_err, dq_err=0.0, tau_max=35.0)
            self.assertTrue(math.isfinite(tau))
            self.assertGreaterEqual(tau, -35.0)
            self.assertLessEqual(tau, 35.0)
        self.assertEqual(safe_pd_torque(float("nan"), 1.0), 0.0)


if __name__ == "__main__":
    unittest.main()
```

---

## 3. 现代社区主力：`pytest` 核心武器库全解

标准库 `unittest` 稳健零依赖，但必须写类继承和长串 `self.assertXxx`。在现代 Python 开源库、深度学习与机器人框架中，第三方测试工具 **`pytest`**（在虚拟环境中通过 `python3 -m pip install pytest` 安装，敲 `python3 -m pytest` 运行）凭借极简语法与强大的夹具机制成为了事实标准。

### 3.1 原生 `assert` 失败内省与 `pytest.raises`

在 `pytest` 中，你不需要继承任何基类，只需编写以 `test_` 开头的普通函数，并直接使用 Python 原生关键字 **`assert`**：

```python
# test_velocity_pytest.py（需在安装 pytest 的环境中运行 python3 -m pytest）
import pytest


def clamp_speed(vel_mps: float, limit_mps: float) -> float:
    if limit_mps <= 0.0:
        raise ValueError("limit_mps must be positive, got non-positive value")
    return max(-limit_mps, min(vel_mps, limit_mps))


def test_clamp_speed_basic_and_invalid_limit():
    assert clamp_speed(1.8, 1.2) == pytest.approx(1.2, abs=1e-6)
    # match 参数支持用正则表达式同时校验异常提示文本，防止误捕其他地方抛出的 ValueError
    with pytest.raises(ValueError, match="must be positive"):
        clamp_speed(0.5, -1.0)
```

**底层机制揭秘（断言重写 Assertion Rewriting）**：Python 原生的 `assert x == y` 失败时只会干巴巴地报一句 `AssertionError`。而 `pytest` 在加载测试模块时会自动改写抽象语法树（AST），一旦断言失败，终端会把左右子表达式各自算出的具体数值全部对照打印出来，排错一目了然！

### 3.2 `@pytest.mark.parametrize`：表驱动参数化测试

当我们要用正数、负数、零、刚好压线边界等七八组输入考验同一个函数时，千万不要复制粘贴七八个高度雷同的测试函数。使用 **`@pytest.mark.parametrize`** 装饰器，把“输入与期望输出”列成一张数据表，`pytest` 会将每一行拆成独立用例分别运行：

```python
@pytest.mark.parametrize(
    ("raw_vel", "limit", "expected"),
    [
        (0.0, 1.5, 0.0),      # 零速度保持为零
        (0.8, 1.5, 0.8),      # 正常范围内原样通过
        (1.5, 1.5, 1.5),      # 恰好压上界边界
        (9.9, 1.5, 1.5),      # 超正限被钳制到 +1.5
        (-4.2, 1.5, -1.5),    # 超负限被钳制到 -1.5
    ],
)
def test_clamp_speed_table(raw_vel: float, limit: float, expected: float):
    assert clamp_speed(raw_vel, limit) == pytest.approx(expected)
```

如果第 4 行数据失败，前 3 行和第 5 行依然会完整跑完，报告会精准指出 `[9.9-1.5-1.5]` 这一组参数未通过。

### 3.3 `fixture` 夹具、`yield` 清理回收、`tmp_path` 与 `conftest.py`

在 `pytest` 中，替代 `setUp/tearDown` 的核心设计叫 **`fixture`（测试夹具——就像机加工车间里稳稳固定待测零件的工装夹具）**。

它的用法非常神奇：用 `@pytest.fixture` 装饰一个准备函数；任何测试函数只要**在参数括号里写上同名参数**，`pytest` 运行前就会自动调用该夹具并把结果递到测试手里！更妙的是，只需把 `return` 换成第 03 章学过的 **`yield`**，就能在同一个函数里优雅合体“前置准备”与“事后清理”：

```python
from pathlib import Path
import json
import pytest


@pytest.fixture
def calibration_bus():
    # --- yield 之前：前置准备 (Setup) ---
    bus_state = {"connected": True, "zero_offset_rad": 0.05}
    yield bus_state
    # --- yield 之后：事后清理 (Teardown)，即使测试中途失败抛异常也必定执行！ ---
    bus_state["connected"] = False


def test_offset_compensation(calibration_bus: dict):
    assert calibration_bus["connected"] is True
    corrected = 1.00 - calibration_bus["zero_offset_rad"]
    assert corrected == pytest.approx(0.95)


def test_save_config_isolated(tmp_path: Path):
    # tmp_path 是 pytest 内置 fixture，自动提供每条测试独享的临时目录 (pathlib.Path 对象)
    cfg_file = tmp_path / "arm_gains.json"
    cfg_file.write_text(json.dumps({"kp": 40.0}), encoding="utf-8")

    loaded = json.loads(cfg_file.read_text(encoding="utf-8"))
    assert loaded["kp"] == 40.0
```

工程中使用 `fixture` 需把握三条边界：

- **作用域（Scope）谨慎放大**：`@pytest.fixture(scope="function")` 是默认设置，每条测试都会重建全新对象，最安全；虽然支持改为 `"module"` 或 `"session"` 以复用昂贵初始化，但作用域越大，前一条测试篡改对象后连累后一条测试的**共享状态污染风险**就越高。
- **善用内置 `tmp_path`**：测试文件读写时，永远使用 `tmp_path`（或在 `unittest` 中用 `tempfile.TemporaryDirectory`），绝不在源码目录到处遗留测试垃圾文件。
- **`conftest.py` 适度共享**：放在 `tests/conftest.py` 中的 `fixture` 无需 `import` 就能被同目录及子目录测试自动发现；但只放真正通用的基础组件，切勿造出一个包揽全局、没人看得懂数据从哪来的“巨无霸夹具”。

---

## 4. 测试隔离六准则与 TDD 微步开发循环

### 4.1 消灭“偶发红灯（Flaky Test）”：测试隔离六大黄金准则

在团队协作中，最令人头疼的不是一直失败的测试，而是“跑十次有九次绿、偏偏发版那一次莫名变红”的**脆弱偶发测试（Flaky Test）**。一套健康的单元测试必须严守以下六条隔离底线：

1. **绝不依赖执行顺序**：无论是正序跑、倒序跑还是单独拎出某一条测试跑，结果必须 100% 一致（严禁靠模块全局变量把上一条测试的产物偷偷传给下一条）。
2. **绝不访问真实生产服务或真机硬件**：单元测试不能因为今天实验室路由器断网或没插机械臂电源就全军覆没。
3. **绝不写死开发者个人电脑路径**：代码中一旦出现 `"/Users/zhangsan/Desktop/sample.csv"`，换一台电脑或上云端 CI 必定当场报错；测试样本应放在仓库内用相对路径定位，输出一律写入临时目录。
4. **绝不依赖系统真实当前挂钟时间**：如果代码里硬写了 `datetime.now()` 判断“凌晨两点触发维护”，那白天跑测试就永远测不到！应将时间获取函数作为默认参数注入（如 `def check_timeout(last_ts: float, now_fn=time.monotonic):`），测试时传入 `now_fn=lambda: 105.0` 即可一秒穿越任意时刻。
5. **绝不放任无种子的真随机**：涉及采样、加噪或打乱顺序时，显式传入固定随机种子对象（如 `rng = random.Random(42)` 或 `np.random.default_rng(42)`），确保每次测试轨迹完全可复现。
6. **自给自足，随手清场**：每条测试自己构造所需的最小输入数据，并在退出时由上下文管理器或 `fixture` 彻底回收文件句柄与临时库。

### 4.2 TDD（测试驱动开发）：`Red → Green → Refactor` 微步节律

很多初学者以为“先写完所有业务代码，最后再补测试”是唯一顺序。软件工程大师 Kent Beck 提出的 **TDD（Test-Driven Development，测试驱动开发）** 则把顺序倒了过来——在动手写实现之前，先站在**调用者视角**写一条测试来定义接口应该怎么用。

请注意，TDD 绝不是“一口气先闷头写完 500 行测试再写功能”，而是一个每几分钟就转一圈的**三拍子微步心跳**：

1. **Red（红灯）**：针对下一个最小行为（例如“当协议帧校验和错误时抛出 `ValueError`”），先写一条简短测试并运行，**亲眼看到它失败报红**（这步极其关键：如果实现还没写测试就已经绿了，说明你的测试根本没生效！）。
2. **Green（绿灯）**：只写刚好能让这条测试通过的**最简、最直白代码**，不提前过度设计。
3. **Refactor（重构）**：在全绿测试网的贴身保护下，从容清理重复逻辑、提炼清晰变量名，每改一步跑一次测试确认依然全绿，然后进入下一轮小循环。

**工程适用边界**：TDD 非常适合**输入输出契约明确、物理或协议规则清晰**的模块（如串口数据包解析器、运动学变换、安全状态机、配置校验器）；而在早期探索性数据分析、神经网络超参搜寻或画图排版原型阶段，需求本身尚在摸索，无需教条地强求全程 TDD，待核心逻辑定型后再补齐回归测试更为务实。

---

## 5. `unittest.mock` 从零精通：给外部世界装上“数字替身”

### 5.1 为什么需要 Mock？`Mock`、`return_value` 与调用核验

假设你正在编写机器人的“低电量自动返航控制器”，它需要调用底层串口驱动对象 `battery_driver.read_voltage()`。在笔记本上跑单元测试时根本没有接电池串口，怎么测？

Python 标准库内置的 **`unittest.mock`** 模块专门为此而生——它能凭空捏造出一个**可控的数字替身对象（Mock Object）**：你想让它返回多少伏电压它就返回多少伏，而且它还会像黑匣子一样悄悄记下自己被调用了几次、传了什么参数！

```python
from unittest.mock import MagicMock, Mock

# 1. 创建数字替身，指定调用 read_voltage() 时的固定返回值
battery_driver = Mock()
battery_driver.read_voltage.return_value = 19.8
voltage = battery_driver.read_voltage(channel=0)
print(f"替身返回电压: {voltage} V")  # 19.8 V

# 2. 事后核验：业务代码是否真的按约定参数只调了一次？
battery_driver.read_voltage.assert_called_once_with(channel=0)

# 3. 若被测代码使用 len()、迭代或 with 上下文管理器，改用自带魔术方法的 MagicMock
mock_port = MagicMock()
with mock_port:
    pass
assert mock_port.__enter__.called
```

### 5.2 `side_effect`：一键复现硬件超时异常与动态多帧序列

真实物理传感器不可能永远听话地返回同一个常数。`Mock` 对象的 **`side_effect`（副作用）** 属性赋予了替身两项超能力：

1. **赋值为异常对象或异常类**：调用时直接抛出该异常，让你在纯软件里轻松测试百年一遇的串口断线、网络超时或磁盘写满故障！
2. **赋值为列表等可迭代序列**：第 1 次调用返回列表第 1 项，第 2 次返回第 2 项……完美模拟机器人移动过程中激光雷达测距逐帧缩小的动态物理过程！

```python
from unittest.mock import Mock

lidar = Mock()

# 用法 A：模拟连续 3 帧障碍物快速逼近
lidar.read_distance_m.side_effect = [1.50, 0.65, 0.18]
print(lidar.read_distance_m(), lidar.read_distance_m(), lidar.read_distance_m())
# 输出: 1.5 0.65 0.18

# 用法 B：模拟下一帧硬件串口突然死机超时
lidar.read_distance_m.side_effect = TimeoutError("UART RX timeout after 50ms")
try:
    lidar.read_distance_m()
except TimeoutError as err:
    print("成功捕获模拟硬件故障:", err)
```

### 5.3 初学者头号天坑：`patch` 必须打在“使用位置”，而非原定义处！

如果外部依赖不是通过函数参数传进来的，而是被测模块直接在文件顶部 `import` 进来的，我们就需要用 **`unittest.mock.patch`**（可用作 `with` 上下文管理器或 `@patch` 装饰器）在测试期间临时替换模块属性，测试一结束自动恢复原状。

**这里藏着全 Python 测试领域最著名的初学者天坑！** 请回忆第 01 章的**“名称标签贴对象”**模型，看清两个模块之间的真实引用关系：

```text
  [ hardware.py 原定义模块 ]                [ navigator.py 被测使用模块 ]
  +------------------------+                +-----------------------------+
  | def read_battery_v():  | <--- 原始函数  | from hardware import        |
  |     (访问真实串口...)  |      对象      |     read_battery_v          |
  +------------------------+       ^        +-----------------------------+
    hardware.read_battery_v -------+          navigator.read_battery_v ---+
                                   |                                      |
                                   +--------------------------------------+
                                    导入瞬间，navigator 自己的命名空间里
                                    已经贴上了一枚指向原函数的独立标签！
```

看懂上面这张图，你就瞬间明白为什么 **`patch("hardware.read_battery_v")` 会彻底失效**：你只是把原厂仓库 `hardware` 里的标签改贴到了替身上，而 `navigator.py` 运行时查找的是**它自己模块命名空间里的 `navigator.read_battery_v` 标签**，那枚标签依然死死指着真实串口函数！

我们用一段纯标准库代码亲眼见证这一反差：

```python
import sys
import types
from unittest.mock import patch

# 在内存中创建两个模拟模块：hardware（定义处）与 navigator（使用处）
hardware_mod = types.ModuleType("hardware")
hardware_mod.read_battery_v = lambda: 24.0   # 代表真实满电硬件读数
sys.modules["hardware"] = hardware_mod

navigator_mod = types.ModuleType("navigator")
# 等价于在 navigator.py 顶部执行了: from hardware import read_battery_v
navigator_mod.read_battery_v = hardware_mod.read_battery_v
navigator_mod.is_low_battery = lambda: navigator_mod.read_battery_v() < 21.0
sys.modules["navigator"] = navigator_mod

# 错误示范：patch 原定义模块 hardware —— navigator 仍拿到旧的 24.0，Mock 完全落空！
with patch("hardware.read_battery_v", return_value=19.5):
    print("Patch 定义处 -> 低电告警:", navigator_mod.is_low_battery())  # False

# 正确铁律：哪里使用它，就 patch 哪里的命名空间（navigator.read_battery_v）！
with patch("navigator.read_battery_v", return_value=19.5):
    print("Patch 使用处 -> 低电告警:", navigator_mod.is_low_battery())  # True
```

### 5.4 克制之道：切忌过度 Mock 内部实现细节

学会了 `Mock` 之后，切忌走向另一个极端——把被测类自己的内部私有方法全 Mock 掉，最后写出一堆 `assert_called_once` 来检查“第 1 行调了 `_step_a`，第 2 行调了 `_step_b`”。

这种测试被称为**脆弱的白盒复读机**：它根本没验证最终算出的控制指令对不对，却把测试和代码内部写法焊死了；下次只要你把 `_step_a` 和 `_step_b` 合并重命名以优化结构，功能明明完好无损，几十个测试却瞬间全红报错！**黄金原则：只对跨越系统边界的慢速、昂贵或不可控外部协作者（串口硬件、网络接口、云服务、时钟）使用 Mock；你自己的纯逻辑组件请让它们真刀真枪地运行！**

---

## 6. 集成测试、异步协程测试与 Coverage 覆盖率真相

### 6.1 本地存储集成测试与数据清理策略

单元测试用替身隔离了外部世界，但“SQL 语句有没有拼错、JSON 序列化落盘再读回来字段有没有丢”仍需**集成测试**来把关。最轻量的做法是在每次测试中创建临时 SQLite 数据库文件，跑完真实读写往返（Round-trip）后随临时目录自动销毁：

```python
from pathlib import Path
import asyncio
import sqlite3
import tempfile
import unittest


class EpisodeRepository:
    """遥操作采集轨迹元数据存储仓库。"""

    def __init__(self, db_path: Path):
        self.db_path = db_path
        with sqlite3.connect(self.db_path) as conn:
            conn.execute("CREATE TABLE IF NOT EXISTS episodes (ep_id TEXT PRIMARY KEY, steps INT)")

    def save_episode(self, ep_id: str, steps: int) -> None:
        with sqlite3.connect(self.db_path) as conn:
            conn.execute("INSERT INTO episodes VALUES (?, ?)", (ep_id, steps))

    def get_steps(self, ep_id: str) -> int | None:
        with sqlite3.connect(self.db_path) as conn:
            row = conn.execute("SELECT steps FROM episodes WHERE ep_id = ?", (ep_id,)).fetchone()
            return row[0] if row else None


async def poll_imu_pitch_rad(sim_delay_sec: float = 0.005) -> float:
    """异步协程：模拟非阻塞读取 IMU 俯仰角。"""
    await asyncio.sleep(sim_delay_sec)
    return 0.035


# unittest.IsolatedAsyncioTestCase（Python 3.8+ 引入）同时支持同步与 async def 测试方法
# （本例使用 int | None 需 Python 3.10+；Python 3.11+ 起 asyncio.TimeoutError 已合并为内置 TimeoutError）
class IntegrationAndAsyncTests(unittest.IsolatedAsyncioTestCase):
    def test_repository_round_trip(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            repo = EpisodeRepository(Path(tmp_dir) / "test_episodes.db")
            repo.save_episode("demo_001", 250)
            self.assertEqual(repo.get_steps("demo_001"), 250)
            self.assertIsNone(repo.get_steps("non_existent"))

    async def test_async_imu_poll_and_timeout(self):
        # 异步测试核心：必须真正 await 被测协程，并验证超时边界！
        pitch = await asyncio.wait_for(poll_imu_pitch_rad(0.002), timeout=0.1)
        self.assertAlmostEqual(pitch, 0.035)
        with self.assertRaises(asyncio.TimeoutError):
            await asyncio.wait_for(poll_imu_pitch_rad(0.200), timeout=0.01)


if __name__ == "__main__":
    unittest.main()
```

对于连接大型关系型数据库（如 PostgreSQL）的生产项目，常见隔离策略包括：为每个测试会话拉起独立的测试数据库容器、或在每条测试开头开启数据库事务（Transaction）并在测试结尾强制回滚（`ROLLBACK`）。同时请留意，不能完全用本地 SQLite 替代生产 PostgreSQL 集成测试，以免漏掉两者的 SQL 方言与并发锁差异。

### 6.2 异步代码测试：必须真正 `await` 协程

第 12 章学过，调用 `async def` 函数如果忘了加 `await`，它只会静默返回一个尚未执行的协程对象而一行代码都没跑！测试异步通信与传感器流时，在标准库中可直接继承上面的 **`unittest.IsolatedAsyncioTestCase`**（在 `pytest` 生态中则配合 `pytest-asyncio` 插件），为测试套件提供独立的事件循环，**真正 `await` 被测协程**，并重点覆盖超时（`asyncio.wait_for`）、任务取消（`CancelledError`）与异常传播。

### 6.3 覆盖率（Coverage）真相：为什么 100% 行覆盖率仍会漏掉致命 Bug？

在项目中安装 `coverage` 或 `pytest-cov` 插件后，可以通过以下命令生成代码覆盖率报告，直观查看哪些行还没被测试跑到：

```bash
python3 -m pytest --cov=src/robot_pkg --cov-branch --cov-report=term-missing
```

注意命令中的 **`--cov-branch`（分支覆盖率 Branch Coverage）**！初学者最容易掉进“100% 行覆盖率（Line Coverage）等于代码绝对没 Bug”的数字幻觉。请看下面这两行极简的底盘急停判断函数：

```python
def should_emergency_stop(button_pressed: bool, obstacle_dist_m: float) -> bool:
    return button_pressed or obstacle_dist_m < 0.30
```

如果你只写两条测试：`should_emergency_stop(True, 2.0)`（返回 `True`）和 `should_emergency_stop(False, 2.0)`（返回 `False`），这两行代码**每一行都被执行过了，行覆盖率高达 100%！** 然而：

- **复合条件分支漏测**：由于 `or` 短路求值，你从未测过 `button_pressed=False` 且 `obstacle_dist_m=0.29`（障碍物贴脸触发急停）的生死分支！哪怕有人手滑把 `< 0.30` 写反成 `< 0.03`，100% 行覆盖率也毫无察觉。
- **物理异常值穿透**：如果传感器故障返回了 `float("nan")`，在 IEEE 754 规则下 `float("nan") < 0.30` 的结果是 **`False`**！机器人面对坏数据竟会判定“前方安全”继续狂奔！
- **无断言空跑测试**：如果测试只调用了函数却没写 `assert` 核对返回值，覆盖率照样算 100%，实则零防御力。

因此，**请把覆盖率当作寻找测试盲区的雷达仪表，绝不把它当成替代边界思考的唯一 KPI。**

### 6.4 清晰的测试目录结构与失败排查六步法

一个层次分明的现代 Python 项目通常采用 `src` 布局，让读者一眼看清单元测试与集成测试的边界：

```text
embodied_controller/
├── pyproject.toml
├── src/
│   └── embodied_controller/
│       ├── kinematics.py
│       └── supervisor.py
└── tests/
    ├── conftest.py
    ├── unit/
    │   └── test_kinematics.py
    └── integration/
        └── test_episode_repo.py
```

当某条测试报红失败时，按以下顺序冷静锁定根因：① 提取能复现失败的**最小输入**；② 对比打印出的**实际值（Actual）与期望值（Expected）**；③ 从下往上阅读完整 **Traceback**；④ 用 `pytest -x -k "keyword"`（遇到第一个失败即停、只跑匹配名字的测试）与内置断点 `breakpoint()` 缩小包围圈；⑤ 核对环境依赖版本与最近一次 `git diff` 变更。

---

## 7. 综合实战：无真机硬件隔离 CI 测试套件（雷达巡航与丢包急停）

现在，我们将本章所学的 **`unittest.TestCase`、`setUp` 前置隔离、`Mock(side_effect=...)` 多帧序列与超时异常注入、调用参数核验以及 `NaN` 物理安全不变量**融为一体，编写一套无需连接任何真实激光雷达与电机、在任何电脑或云端 CI 都能毫秒级跑通的**底盘安全监督器完整测试套件**！

业务规则如下：

- 距离障碍物大于 `0.30` 米时，按距离比例平滑输出巡航速度（最高 `0.8` m/s）；小于等于 `0.30` 米时立即输出 `0.0` m/s 驻车；
- 单次串口读取雷达超时（`TimeoutError`），立即刹停电机并进入等待重试 `WAIT_RETRY`；若**连续 2 次超时**，必须永久锁死进入 `FAULT_LOCKED` 故障态——哪怕第 3 帧雷达恢复正常，未人工复位前也绝不允许电机擅自重新转动！
- 一旦收到 `NaN` 或负数等非法物理距离，必须先把电机速度归零锁死，再向上层抛出 `ValueError`。

```python
# test_safety_supervisor.py —— 纯标准库实现，可直接用 python3 运行！
import math
import unittest
from unittest.mock import Mock


class SafetySupervisor:
    """底盘激光雷达测距巡航与通信丢包急停监督器。"""

    def __init__(self, lidar, motor, max_speed_mps: float = 0.8, stop_dist_m: float = 0.30):
        self.lidar = lidar
        self.motor = motor
        self.max_speed_mps = max_speed_mps
        self.stop_dist_m = stop_dist_m
        self.consecutive_timeouts = 0
        self.fault_locked = False

    def step(self) -> str:
        # 一旦进入故障锁死态，未经显式复位永远维持零速急停
        if self.fault_locked:
            self.motor.set_velocity(0.0)
            return "FAULT_LOCKED"

        try:
            dist_m = self.lidar.read_distance_m()
            self.consecutive_timeouts = 0
        except TimeoutError:
            self.consecutive_timeouts += 1
            self.motor.set_velocity(0.0)
            if self.consecutive_timeouts >= 2:
                self.fault_locked = True
                return "FAULT_LOCKED"
            return "WAIT_RETRY"

        if not math.isfinite(dist_m) or dist_m < 0.0:
            self.fault_locked = True
            self.motor.set_velocity(0.0)
            raise ValueError(f"Invalid LiDAR distance: {dist_m}")

        if dist_m <= self.stop_dist_m:
            cmd_vel = 0.0
        else:
            scale = min(1.0, (dist_m - self.stop_dist_m) / 1.0)
            cmd_vel = round(self.max_speed_mps * scale, 4)

        self.motor.set_velocity(cmd_vel)
        return "CRUISE" if cmd_vel > 0.0 else "HOLD_STOP"


class SafetySupervisorTests(unittest.TestCase):
    def setUp(self):
        # 每条测试开始前，注入全新的雷达与电机数字替身
        self.lidar = Mock()
        self.motor = Mock()
        self.supervisor = SafetySupervisor(self.lidar, self.motor)

    def test_proportional_deceleration_and_obstacle_stop(self):
        # 模拟连续 3 帧：前方空旷 (1.30m) -> 接近减速区 (0.80m) -> 贴近安全线内 (0.25m)
        self.lidar.read_distance_m.side_effect = [1.30, 0.80, 0.25]
        for expected_state, expected_vel in [("CRUISE", 0.8), ("CRUISE", 0.4), ("HOLD_STOP", 0.0)]:
            self.assertEqual(self.supervisor.step(), expected_state)
            self.motor.set_velocity.assert_called_with(expected_vel)

    def test_two_consecutive_timeouts_lock_chassis_permanently(self):
        self.lidar.read_distance_m.side_effect = [
            TimeoutError("UART frame 1 lost"),
            TimeoutError("UART frame 2 lost"),
            1.50,  # 第 3 帧就算雷达恢复，锁死保护也绝不能自动放行！
        ]
        self.assertEqual(self.supervisor.step(), "WAIT_RETRY")
        self.assertFalse(self.supervisor.fault_locked)

        self.assertEqual(self.supervisor.step(), "FAULT_LOCKED")
        self.assertTrue(self.supervisor.fault_locked)

        # 验证第 3 步直接短路保持 0.0 急停，甚至不再去读已故障的雷达
        self.assertEqual(self.supervisor.step(), "FAULT_LOCKED")
        self.motor.set_velocity.assert_called_with(0.0)
        self.assertEqual(self.lidar.read_distance_m.call_count, 2)

    def test_nan_sensor_glitch_halts_motor_before_raising(self):
        self.lidar.read_distance_m.return_value = float("nan")
        with self.assertRaises(ValueError):
            self.supervisor.step()
        # 关键安全断言：抛异常前必须已经向电机发出了 0.0 刹停指令！
        self.motor.set_velocity.assert_called_once_with(0.0)
        self.assertTrue(self.supervisor.fault_locked)


if __name__ == "__main__":
    unittest.main(verbosity=2)
```

在终端执行 `python3 test_safety_supervisor.py`，零真机连接即可获得确定性的安全验证报告：

```text
test_nan_sensor_glitch_halts_motor_before_raising (__main__.SafetySupervisorTests.test_nan_sensor_glitch_halts_motor_before_raising) ... ok
test_proportional_deceleration_and_obstacle_stop (__main__.SafetySupervisorTests.test_proportional_deceleration_and_obstacle_stop) ... ok
test_two_consecutive_timeouts_lock_chassis_permanently (__main__.SafetySupervisorTests.test_two_consecutive_timeouts_lock_chassis_permanently) ... ok

----------------------------------------------------------------------
Ran 3 tests in 0.001s

OK
```

---

## 8. 具身连接点：从数字风洞通往真机部署流水线

- **从单机测试走向 CI 自动化门禁**：本章编写的单元测试与无真机 Mock 测试套件，将在下一章 [17 · 自动化脚本、CLI、配置分层、日志轮转与容器部署](./17-DevOps.md) 中接入每次 `git push` 自动触发的持续集成（CI）流水线，并在 [18 · 代码风格、性能剖析、安全防线、设计模式与重构收官](./18-Best-Practices.md) 中充当代码重构的安全护栏。
- **不变量测试守护三维运动学与张量运算**：将本章的正逆互逆与饱和限幅测试扩展到多维矩阵（使用 `np.testing.assert_allclose`），直接服务于 [15 · NumPy、pandas、可视化与统计](./15-Data-Science.md) 及具身核心课 [刚体运动学、SO(3)/SE(3) 李群与空间几何](../embodied-core/02-Spatial-Pose-and-Lie-Groups.md) 中的旋转矩阵正交性检验（$R^\top R = I,\ \det(R) = +1$）。
- **协程超时测试与多节点安全联调**：异步 `IsolatedAsyncioTestCase` 衔接 [12 · 并发、多线程、多进程与异步 I/O](./12-Concurrency.md)，而硬件故障注入思想将延伸至 [生产级软件工程](../cs-foundations/05-生产级软件工程.md) 与 [遥操作数据采集与 Sim2Real 真机部署](../embodied-core/13-Whole-Body-Teleop-and-Sim2Real-Safety.md) 的真机上电前自检流程。

---

## 9. 常见误区

- **只测风平浪静的“快乐路径（Happy Path）”**：90% 的机器人真机事故都发生在除数为零、串口超时、空文件或传感器吐出 `NaN` 的异常分支上，异常与边界测试与正常路径同等重要。
- **`patch` 到了函数的原定义模块而非使用模块**：被测模块执行 `from sensor import read` 后已在自身命名空间持有独立引用，必须 `patch("my_controller.read")` 才能真正生效。
- **测试只看“跑完没报错”却漏写核心断言**：没有精准 `assert` 核验输出值与副作用状态的测试如同虚设。
- **过度 Mock 被测类自己的私有方法**：导致测试与内部实现细节紧耦合，稍微重构内部函数名就大面积报红。
- **把浮点数直接拿 `==` 或 `assertEqual` 判等**：经过三角函数与矩阵变换的浮点数应一律使用 `assertAlmostEqual`、`pytest.approx` 或 `np.allclose`。
- **放任偶发失败的 Flaky Test 长期不管**：一旦团队习惯了“红了重跑一下就好”，整套测试网的警报公信力就会彻底归零（破窗效应）。

---

## 小结

- 自动化测试是可重复执行的确定性行为证据；测试金字塔以极速隔离的**单元测试**为塔基，配合验证真实协作的**集成测试**与贯通全局的**端到端测试**，在机器人软件中更应善用**物理与几何不变量**核验正逆变换互逆性与力矩饱和边界。
- 标准库 `unittest` 开箱即用，现代社区主力 `pytest` 则凭借原生 `assert` 字节码内省、`@pytest.mark.parametrize` 表驱动测试与基于 `yield` 的 `fixture` 前置/清理机制大幅提升了表达力；优质测试必须严守顺序无关、路径无关、时钟与随机种子可控等六条隔离准则。
- `unittest.mock` 通过 `return_value` 与 `side_effect` 在系统外部边界（硬件串口、网络 API）注入可控替身与故障序列，使用时切记 **`patch` 被测模块的使用位置而非原定义处**；同时结合分支覆盖率（`--cov-branch`）排查逻辑盲区，清醒认识 100% 覆盖率不等于零缺陷。

---

## 练习与参考答案

1. **编写底盘控制器单元测试时，是否应该直接连接真实的激光雷达串口或云端计费 API？为什么？**
   - **参考答案**：不应直接连接。硬件串口与外部网络属于慢速、不稳定且受物理环境限制的系统边界；单元测试应通过传入 `Mock` 或本地 Fake 替身在纯内存中极速验证控制与容错逻辑，而真实硬件通信协议咬合则放到专门的硬件在环（HIL）或集成测试阶段独立验证。
2. **假设 `controller.py` 顶部写了 `from imu_driver import get_yaw`，在测试 `controller` 时写 `@patch("imu_driver.get_yaw")` 为什么会失效？应如何修正？**
   - **参考答案**：因为 `from imu_driver import get_yaw` 执行后，`controller` 模块自己的命名空间字典中已经绑定了指向原函数对象的独立名称引用；修改 `imu_driver` 模块上的属性不会改变 `controller` 已持有的引用。应改为 `@patch("controller.get_yaw")`，即精准 `patch` 被测代码的使用位置。
3. **测试报告显示某函数的“行覆盖率（Line Coverage）”达到了 100%，这能否证明该函数一定没有 Bug？请举出一个具身控制反例。**
   - **参考答案**：不能证明。行覆盖率只说明每一行代码在测试中至少被执行过一次，无法检验复合条件（如 `if estop or dist < 0.3:`）的每一个真假分支组合，也无法自动发现漏写断言、物理量纲错配或传感器传入 `float("nan")` 导致 `< 0.3` 判为 `False` 的边界穿透缺陷。
4. **在 `pytest` 中，使用 `yield` 编写的 `fixture` 与普通 `return` 编写的 `fixture` 有何本质区别？**
   - **参考答案**：`return` 在交出前置对象后夹具函数即告结束；而 `yield` 将夹具分为两段——`yield` 之前负责前置准备（Setup），将对象交由测试函数运行完毕后（哪怕测试中途断言失败或抛出未捕获异常），控制流仍必定回到 `yield` 之后执行资源释放与现场清理（Teardown）。

---

## 参考与来源

- [Python 官方文档 — `unittest` 单元测试框架](https://docs.python.org/3/library/unittest.html)
- [Python 官方文档 — `unittest.mock` 模拟对象库](https://docs.python.org/3/library/unittest.mock.html)
- [pytest 官方文档 — Fixtures, Parametrize & Good Integration Practices](https://docs.pytest.org/en/stable/)
- [Coverage.py 官方文档 — Branch Coverage 分支覆盖率指南](https://coverage.readthedocs.io/en/latest/branch.html)
