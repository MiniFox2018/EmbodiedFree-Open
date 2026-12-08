# 附录 G · 编码与具身智能体实战闯关：从受检提取到桌面机械臂故障重规划

> **学习目标**：掌握编码智能体（Coding Agent）的三层仓库上下文定位（Repo-Map / AST / LSP）与事务型“红灯复现—最小编辑—沙箱验证—失败回滚（Edit–Verify–Revert）”核心闭环，并通过从 Level 1（单步受检提取）到 Level 4（带运动学可达性校验、锐器人工门控、打滑自愈与占槽重规划的桌面机械臂整理仿真 Agent）的四阶实战训练营，打通数字软件工程与物理具身规划的完整能力栈。

> **前置建议**：建议先学习 [05 · 工具使用](../01-核心章节/05-工具使用.md)、[06 · 规划](../01-核心章节/06-规划.md)、[附录 E · 命令行中的 AI 智能体](./E-命令行中的AI智能体.md) 与 [附录 F · 智能体推理引擎内部机制](./F-智能体推理引擎内部机制.md)，并可结合 [02 · Coding Agent 与通用 Agent](../05-专题扩展/02-Coding-Agent与通用Agent.md) 对照大型工作台架构。

---

## 1. 为什么编码智能体是通往通用与具身智能体的最佳试金石？

### 1.1 从“代码补全玩具”到“对结果负责的闭环工程师”

许多刚接触辅助编程工具的同学，容易把编码智能体（Coding Agent）等同于编辑器里按一下 `Tab` 自动续写三行代码的补全插件。事实上，两者存在着从**开环单步预测**到**闭环受检验收**的代际鸿沟：

- **自动补全（Autocomplete）**只对“光标后接下来十几个词看起来像不像合法代码”负责，写完即忘，不运行、不测试、也不承担破坏其他模块的后果。
- **编码智能体（Coding Agent）**对**工程交付状态**负责：它必须在成百上千个源码文件中自主定位病灶，先构造暴露缺陷的失败用例，生成最小侵入式补丁，调用解释器或编译器独立验证；一旦测试报错或引入回归污染，必须在预算上限内修复或**无损回滚（Revert）**到干净快照。

为什么当今最前沿的智能体研究总是先在 Coding Agent 上取得突破，随后迅速迁移到具身机器人任务与动作规划（TAMP）？因为代码解释器与物理仿真器共享着同一个黄金工程属性——**即时、客观、不可欺骗的确定性证伪信号（Objective Falsification Signal）**！在写散文时，模型可以用华丽辞藻掩盖逻辑漏洞；但在 Python 单元测试与机械臂运动学几何面前，`AssertionError` 就是 `AssertionError`，手不够长抓不到就是抓不到，没有任何修辞圆谎的余地。

### 1.2 仓库上下文三层定位法：Repo-Map、AST 与 LSP 的协同边界

面对动辄十万行代码的真实机器人控制仓库，如果把所有 `.py` 和 `.cpp` 文件一股脑塞进提示词，不仅单轮请求成本瞬间突破数美元（如 \$4.00），还会引发严重的“大海捞针注意力稀释”。工业级编码智能体普遍采用**由粗到精的三级渐进式上下文调阅协议**：

| 定位层级 | 核心技术手段 | 提供什么粒度信息 | 最佳使用阶段与严守边界 |
| :--- | :--- | :--- | :--- |
| **L1 · 全局鸟瞰图** | **Repo-Map（目录与符号签名地图）** | 目录树、模块导出、类与函数签名及起止行号 | 任务初期花极少 Token 锁定 2–3 个候选文件；**严禁仅凭函数名不读函数体就盲改** |
| **L2 · 语法解剖刀** | **AST（抽象语法树解析，如 Python `ast`）** | 精确提取目标函数完整源码块、装饰器与局部调用节点 | 动手修改前按完整语法块（而非硬切固定行数）无损读取目标实现 |
| **L3 · 语义神经网** | **LSP（语言服务器协议 / 静态类型检查）** | 跨文件跳转定义、全仓库查找引用（Find References）、实时类型报错 | 修改函数签名后核查所有上游调用方是否同步适配，捕获未定义变量 |

### 1.3 测试驱动的“红—绿—回滚（Red–Edit–Verify–Revert）”状态契约

没有前置失败反例支撑的修改，十有八九是在“修一个想象出来的 Bug”。可靠的编码 Harness 强制要求每一次代码变更经历四步事务闭环：

1. **复现红灯（Reproduce Red）**：先运行或新增一条直击边界缺陷的最小测试（例如传入空值 `None` 或零速度 `0.0`），亲眼确认修改前测试确实失败报错。
2. **最小范围编辑（Minimal Edit）**：备份原文件快照，仅针对病灶函数实施最小修改并计算 Unified Diff，严禁顺手格式化整份文件或涂改无关模块。
3. **沙箱独立验证（Sandbox Verify）**：在受控子进程（`shell=False` 且带超时保护）中同时运行新增反例测试与原有回归测试集，并校验测试文件本身未被恶意删改断言！
4. **提交或原子回滚（Commit or Revert）**：全绿通过则正式留存补丁；一旦验证失败且超出局部重试预算，**立即用内存备份原样覆写回滚磁盘文件**，绝不在工作区留下改了一半的破碎代码（避免产生越描越黑的“补丁叠补丁泥潭”）。

---

## 2. 跨学科心智模型：刻意练习反馈环与数据库 ACID 事务

### 2.1 认知科学与系统工程双重视角

如何设计一套由浅入深的训练体系，让你真正把全书二十余种智能体设计模式融会贯通？认知心理学家 Anders Ericsson 关于人类专家技能习得的**刻意练习（Deliberate Practice）**理论给出了核心答案：真正促成高阶能力跃迁的，不是机械重复已知的简单动作，而是**将复杂系统拆解为难度逐级递增的受控关卡，且每一关都配备毫秒级确定性成败反馈环**。

与此同时，在软件工程架构上，请将本章贯穿始终的“修改—验证—回滚”机制理解为数据库内核的 **ACID 原子事务（Transaction Rollback）**：

- 对数字编码智能体而言，工作区源码是账本，`Edit` 是未提交的脏写（Uncommitted Write），`pytest` 是完整性约束检查，测试不通过时的 `Revert` 就是 `ROLLBACK`——确保代码库永远不会停留在无法编译的中间损坏态。
- 对具身机器人智能体而言，世界场景状态同样需要事务思维：在真正向电机通电前，先在内部运动学模型中做可达性与碰撞预检（虚拟 `CHECK`）；在夹爪抓起物体后，先通过力觉/视觉闭环确认抓稳，再执行下一步移动——一旦检测到滑落或目标槽位被占，立刻中止原计划进入受控重规划，绝不盲目执行后续动作！

### 2.2 四阶智能体实战闯关训练营全景晋级图

我们在本附录为你精心设计了从 **Level 1（青铜关）** 到 **Level 4（王者关）** 的四阶动手闯关训练营。每一关都在上一关的地基上精准叠加一层核心工程约束：

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ Level 1 · 青铜关：单步受检提取与原文证据锚定 (Schema + Grounding Gate)        │
│   核心通关要求：从非结构化机载故障日志提取强类型 JSON，强制逐字核对原文支撑片段 │
└──────────────────────────────────────┬───────────────────────────────────────┘
                                       │ 叠加：AST 语法定位 + 子进程测试与原子回滚
                                       ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│ Level 2 · 白银关：AST 符号地图与事务型编码自愈 (Repo-Map + Edit-Verify-Revert)│
│   核心通关要求：用内置 ast 定位函数行号，修复机器人限速器零值陷阱，坏补丁自动回滚│
└──────────────────────────────────────┬───────────────────────────────────────┘
                                       │ 叠加：多步循环状态栈 + 步数预算 + 指纹防死循环
                                       ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│ Level 3 · 黄金关：受控多步工具编排与防死循环护栏 (Bounded ReAct Harness)      │
│   核心通关要求：维护多步动作历史，SHA-256 拦截重复无效动作，严格区分完成与挂起  │
└──────────────────────────────────────┬───────────────────────────────────────┘
                                       │ 叠加：三维工作空间几何 + 滑落重抓 + 碰撞重规划
                                       ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│ Level 4 · 王者关：桌面机械臂整理仿真与故障重规划 (Embodied Tabletop TAMP)     │
│   核心通关要求：IK 球壳可达预检 + 锐器人工门控 + 打滑姿态切换 + 占槽备用重规划  │
└──────────────────────────────────────────────────────────────────────────────┘
```

动手编码前，请先对照下方**四阶通关自测评分表**明确每一关的核心设计模式锚点与硬性验收底线：

| 闯关等级 | 对应核心设计模式章节 | 必须实现的确定性 Harness 护栏 | 客观通关判定准则（Pass Criterion） |
| :--- | :--- | :--- | :--- |
| **Level 1 · 青铜** | [01 · 提示词链](../01-核心章节/01-提示词链.md) | 强类型 Schema 检查 + 原文逐字子串锚定 | 100% 拦截数值篡改与编造的 `source_span` |
| **Level 2 · 白银** | [04 · 反思](../01-核心章节/04-反思.md) · [05 · 工具使用](../01-核心章节/05-工具使用.md) | `ast` 语法定位 + 子进程测试失败自动 `Revert` | 拒绝 `0.0 or 0.5` 坏补丁并无损还原磁盘源码 |
| **Level 3 · 黄金** | [11 · 目标监控](../01-核心章节/11-目标设定和监控.md) · [附录 F](./F-智能体推理引擎内部机制.md) | 步数上限 + SHA-256 指纹锁 + 物理稳定性判据 | 在预算步数内修复负刚度/欠阻尼配置并通过核验 |
| **Level 4 · 王者** | [06 · 规划](../01-核心章节/06-规划.md) · [12 · 异常恢复](../01-核心章节/12-异常处理和恢复.md) · [13 · 人机协同](../01-核心章节/13-人机协同.md) | IK 几何包络预检 + 锐器挂起门控 + 在线重规划 | 打滑重抓、占槽改道成功，超限与锐器零误动挂起 |

---

## 3. 前两阶数字智能体闯关：受检提取与事务型编码闭环

### 3.1 Level 1 闯关任务书：单步受检提取与防幻觉门控

- **任务背景**：机载日志流吐出一行原始告警：`"[2026-11-17 19:00:02] WARN wrist_pitch motor driver fault E402 at 83.4C; torque_limit engaged."`。要求智能体提取出结构化故障单 `{joint, error_code, peak_temp_c, source_span}`。
- **不用门控会怎样失败**：模型有时虽然输出了语法完全合法的 JSON，却在温度上产生细微数字幻觉（比如把 `83.4` 四舍五入编成 `85`），或者在 `source_span` 里自己捏造一句原文根本没有的摘要。
- **通关验收标准**：编写确定性校验器 `verify_fault_extraction`——① 严格校验四字段类型（特别注意排除 Python 中 `isinstance(True, int)` 的布尔伪装陷阱！）；② 强制校验 `source_span` 必须是原始日志的**精确逐字子串**且长度不少于 `8` 个字符；③ 校验提取出的错误码数字确实包含在该支撑片段中。

### 3.2 Level 2 闯关任务书：AST 地图与机器人限速器 Edit–Verify–Revert

- **任务背景**：某移动底盘速度限幅模块 `kinematics.py` 中有一段存在两个隐患的初始函数 `clamp_vel(v, limit)`：未处理传感器无读数 `None`，且未校验限幅阈值 `limit <= 0` 的非法配置。更危险的是，初级智能体第一次修补时常写出 `v = v or 0.5`——这会触发我们在 [Python 核心第 01 章](../../python-core/01-Fundamentals.md) 学过的经典**“零速度失控陷阱”**（当操作员发来停车指令 `v = 0.0` 时，`0.0 or 0.5` 把停车变成了以 `0.5 m/s` 往前冲！）。
- **通关验收标准**：① 使用标准库 `ast` 模块编写 `build_ast_repo_map`，无需正则即可精确输出文件内所有函数签名与起止行号 `[L1-L2]`；② 编写事务执行器 `edit_verify_revert`：当智能体提交包含 `v or 0.5` 漏洞的坏补丁时，测试套件捕获 `clamp_vel(0.0, 1.5) == 0.0` 断言失败并**自动将源码回滚至原状**；当提交显式使用 `v is None` 判断的好补丁时，测试全绿并正式提交。

### 3.3 实战参考验证代码一（覆盖 Level 1 与 Level 2）

下面这段零外部依赖的纯标准库脚本，一次性跑通并验收 Level 1 与 Level 2 全部通关断言：

```python
import ast
import difflib
import json
import pathlib
import subprocess
import sys
import tempfile
from dataclasses import dataclass


# === Level 1: 单步受检提取与原文证据锚定 ===
def verify_fault_extraction(raw_log: str, candidate_json: str) -> tuple[bool, str]:
    try:
        data = json.loads(candidate_json)
    except json.JSONDecodeError as exc:
        return False, f"JSON 解析失败: {exc}"

    required = {"joint": str, "error_code": int, "peak_temp_c": (int, float), "source_span": str}
    for key, expected_type in required.items():
        if key not in data or isinstance(data[key], bool) or not isinstance(data[key], expected_type):
            return False, f"字段缺失或类型不合法: {key}"

    span = data["source_span"].strip()
    if len(span) < 8 or span not in raw_log:
        return False, f"原文锚定失败: '{span}' 未逐字出现在原始日志中"
    if str(data["error_code"]) not in span:
        return False, "一致性校验失败: error_code 未包含在支撑片段内"
    return True, f"PASS ({data['joint']} err={data['error_code']}, temp={data['peak_temp_c']}C)"


# === Level 2: AST 符号地图与 Edit-Verify-Revert 闭环 ===
def build_ast_repo_map(py_file: pathlib.Path) -> list[str]:
    tree = ast.parse(py_file.read_text(encoding="utf-8"))
    summary: list[str] = []
    for node in tree.body:
        if isinstance(node, ast.FunctionDef):
            args = [a.arg for a in node.args.args]
            summary.append(f"def {node.name}({', '.join(args)}) [L{node.lineno}-L{node.end_lineno}]")
    return summary


@dataclass
class PatchOutcome:
    status: str
    diff_lines: int
    detail: str


def edit_verify_revert(ws: pathlib.Path, rel_target: str, candidate_code: str, test_file: str) -> PatchOutcome:
    target = (ws / rel_target).resolve()
    if ws.resolve() not in target.parents:
        raise PermissionError("越出工作区边界")
    backup = target.read_text(encoding="utf-8")
    diff = list(difflib.unified_diff(backup.splitlines(), candidate_code.splitlines(), lineterm=""))
    target.write_text(candidate_code, encoding="utf-8")

    proc = subprocess.run([sys.executable, test_file], cwd=str(ws), shell=False, capture_output=True, text=True, timeout=5)
    if proc.returncode == 0:
        return PatchOutcome("COMMITTED", len(diff), "全部反例与回归测试通过")
    target.write_text(backup, encoding="utf-8")
    err_tail = (proc.stderr or proc.stdout).strip().splitlines()[-1]
    return PatchOutcome("REVERTED", len(diff), f"验证失败已自动回滚: {err_tail}")


if __name__ == "__main__":
    log_sample = "[2026-11-17 19:00:02] WARN wrist_pitch motor driver fault E402 at 83.4C; torque_limit engaged."
    bad_l1 = json.dumps({"joint": "wrist_pitch", "error_code": 402, "peak_temp_c": 83.4, "source_span": "fault 402 at 85C"})
    good_l1 = json.dumps({"joint": "wrist_pitch", "error_code": 402, "peak_temp_c": 83.4, "source_span": "fault E402 at 83.4C"})
    print("[Level 1 幻觉拦截]", verify_fault_extraction(log_sample, bad_l1))
    print("[Level 1 受检通过]", verify_fault_extraction(log_sample, good_l1))

    with tempfile.TemporaryDirectory() as tmp:
        ws = pathlib.Path(tmp)
        (ws / "kinematics.py").write_text(
            "def clamp_vel(v, limit):\n    return max(-limit, min(v, limit))\n", encoding="utf-8"
        )
        (ws / "test_kin.py").write_text(
            "from kinematics import clamp_vel\n"
            "assert clamp_vel(0.0, 1.5) == 0.0\n"
            "assert clamp_vel(None, 1.5) == 0.0\n"
            "try:\n    clamp_vel(0.5, -1.0)\n    raise AssertionError('负限幅应抛 ValueError')\n"
            "except ValueError:\n    pass\n",
            encoding="utf-8",
        )
        print("[Level 2 AST 地图]", build_ast_repo_map(ws / "kinematics.py"))
        bad_patch = "def clamp_vel(v, limit):\n    v = v or 0.5\n    return max(-limit, min(v, limit))\n"
        r_bad = edit_verify_revert(ws, "kinematics.py", bad_patch, "test_kin.py")
        print(f"[Level 2 缺陷补丁] status={r_bad.status} | {r_bad.detail}")
        good_patch = (
            "def clamp_vel(v, limit):\n"
            "    if limit <= 0:\n        raise ValueError('limit must be > 0')\n"
            "    val = 0.0 if v is None else float(v)\n"
            "    return max(-limit, min(val, limit))\n"
        )
        r_good = edit_verify_revert(ws, "kinematics.py", good_patch, "test_kin.py")
        print(f"[Level 2 合格补丁] status={r_good.status} | diff_lines={r_good.diff_lines} | {r_good.detail}")
```

运行上述脚本，终端精确输出如下：

```text
[Level 1 幻觉拦截] (False, "原文锚定失败: 'fault 402 at 85C' 未逐字出现在原始日志中")
[Level 1 受检通过] (True, 'PASS (wrist_pitch err=402, temp=83.4C)')
[Level 2 AST 地图] ['def clamp_vel(v, limit) [L1-L2]']
[Level 2 缺陷补丁] status=REVERTED | 验证失败已自动回滚: AssertionError
[Level 2 合格补丁] status=COMMITTED | diff_lines=9 | 全部反例与回归测试通过
```

---

## 4. 后两阶工具编排与具身 TAMP 终极闯关

### 4.1 Level 3 闯关任务书与参考验证代码：关节 PD 控制器多步诊断与阻尼修复

在正式驱动三维机械臂之前，**Level 3（黄金关）**先考核你构建一个连接“配置文件编码修复”与“物理控制稳定性校验”的多步受控智能体。设机器人单关节位置伺服控制律为 $\tau = K_p (q_d - q) - K_d \dot{q}$（转动惯量 $J = 1.0\,\text{kg}\cdot\text{m}^2$），其二阶系统的无量纲阻尼比为：

$$\zeta = \frac{K_d}{2\sqrt{J \cdot K_p}}$$

- **任务背景**：配置库中的 `arm_pd.json` 被误写成了 `{"inertia": 1.0, "kp": -16.0, "kd": 1.2}`——其中负比例增益 $K_p < 0$ 会造成致命的正反馈飞车！即使把 $K_p$ 改成正数 `16.0`，若微分阻尼 $K_d = 1.2$ 过小，阻尼比仅有 $\zeta = \frac{1.2}{2\sqrt{16}} = 0.15 < 0.70$，仍处于严重欠阻尼剧烈振荡区！
- **通关验收标准**：智能体必须在 `max_steps = 5` 步预算与 SHA-256 指纹防死循环保护下，先读取诊断配置，再根据稳定性校验器的物理报错反馈，两轮收敛至满足 $K_p > 0$ 且 $\zeta \ge 0.70$ 的平稳参数并落盘：

```python
import hashlib
import json
import math


def verify_pd_stability(cfg: dict[str, float]) -> tuple[bool, str]:
    kp, kd, inertia = cfg["kp"], cfg["kd"], cfg["inertia"]
    if kp <= 0:
        return False, f"UNSTABLE_GAIN: kp={kp} <= 0 会导致正反馈飞车"
    zeta = kd / (2.0 * math.sqrt(inertia * kp))
    if zeta < 0.70:
        return False, f"UNDERDAMPED: 阻尼比 zeta={zeta:.2f} < 0.70，存在剧烈振荡过冲风险"
    return True, f"STABLE: kp={kp}, kd={kd}, zeta={zeta:.2f}"


def run_level3_pd_repair_agent(max_steps: int = 5) -> None:
    fs = {"arm_pd.json": json.dumps({"inertia": 1.0, "kp": -16.0, "kd": 1.2})}
    seen: set[str] = set()
    # 离线诊断策略序列：1.读配置 -> 2.首次修补阻尼偏小(zeta=0.15)未过验 -> 3.重算临界阻尼(zeta=0.80)达标
    actions = [
        ("read_cfg", {"path": "arm_pd.json"}),
        ("write_cfg", {"path": "arm_pd.json", "kp": 16.0, "kd": 1.2}),
        ("write_cfg", {"path": "arm_pd.json", "kp": 16.0, "kd": 6.4}),
    ]

    for step in range(1, max_steps + 1):
        op, args = actions[step - 1]
        fp = hashlib.sha256(f"{op}:{json.dumps(args, sort_keys=True)}".encode()).hexdigest()[:8]
        if fp in seen:
            raise RuntimeError("触发重复调用指纹熔断")
        seen.add(fp)

        if op == "read_cfg":
            print(f"[Level 3 Step {step}] read_cfg -> {fs[args['path']]}")
        elif op == "write_cfg":
            candidate = {"inertia": 1.0, "kp": float(args["kp"]), "kd": float(args["kd"])}
            ok, msg = verify_pd_stability(candidate)
            print(f"[Level 3 Step {step}] write_cfg(kp={args['kp']}, kd={args['kd']}) -> {msg}")
            if ok:
                fs[args["path"]] = json.dumps(candidate)
                print(f"[Level 3 通关] 耗用步数={step}/{max_steps} | 最终落盘配置={fs['arm_pd.json']}")
                return


if __name__ == "__main__":
    run_level3_pd_repair_agent()
```

运行上述 Level 3 验证脚本，终端输出如下：

```text
[Level 3 Step 1] read_cfg -> {"inertia": 1.0, "kp": -16.0, "kd": 1.2}
[Level 3 Step 2] write_cfg(kp=16.0, kd=1.2) -> UNDERDAMPED: 阻尼比 zeta=0.15 < 0.70，存在剧烈振荡过冲风险
[Level 3 Step 3] write_cfg(kp=16.0, kd=6.4) -> STABLE: kp=16.0, kd=6.4, zeta=0.80
[Level 3 通关] 耗用步数=3/5 | 最终落盘配置={"inertia": 1.0, "kp": 16.0, "kd": 6.4}
```

### 4.2 Level 4 王者关任务书：复杂物理桌面整理 TAMP 与故障重规划

现在来到整套《智能体设计模式》实战训练营的终极压轴关卡！你需要将多步预算与指纹护栏和**具身三维物理约束及在线故障重规划**融为一体，指挥一台固定基座六轴桌面机械臂整理实验台上的三件物品。设机械臂有效逆运动学（IK）工作空间为一个以内死区半径 $R_{\min} = 0.18\,\text{m}$、最大臂展半径 $R_{\max} = 0.72\,\text{m}$ 界定的三维环形球壳包络：

$$R_{\min} \le \|\mathbf{p}_{\text{obj}}\|_2 = \sqrt{x^2 + y^2 + z^2} \le R_{\max}$$

待整理的三件桌面目标物品及其物理边界挑战如下：

1. **陶瓷马克杯 `mug`**，初始位于 `(0.34, -0.12, 0.05) m`：杯壁光滑，首次使用默认侧抓（`side`）时会发生**物理打滑（`SLIP_DETECTED`）**并微移至 `(0.36, -0.10, 0.05) m`；且首选收纳槽 `slot_A` 正被一个障碍盒 `obstacle_box` 占据，直接放置会触发**碰撞阻断（`COLLISION_BLOCKED`）**，智能体必须动态重规划改用顶抓（`top_pinch`）并改投空闲备用槽 `slot_B`！
2. **锂电池包 `battery`**，位于 `(0.88, 0.00, 0.04) m`：由于 $\|\mathbf{p}_{\text{battery}}\|_2 = \sqrt{0.88^2 + 0^2 + 0.04^2} \approx 0.8809\,\text{m} > 0.72\,\text{m}$，前置几何校验器必须立刻拦截返回 `IK_UNREACHABLE`，智能体应理性将其记入待协助清单 `deferred_items`，**绝不允许在不可达目标上原地死循环硬拽**！
3. **外科手术刀 `scalpel`**，位于 `(0.28, 0.15, 0.02) m`：虽然几何上完全可达（距离约 `0.32 m`），但命中高危锐器安全策略表 `SHARP_OBJECTS`，在未获人工遥操作显式确认（`human_confirmed=False`）前，底层工具必须强制挂起返回 `HUMAN_GATE_REQUIRED`！

其在线故障自愈与重规划状态机流转如下：

```text
遍历待整理目标物体 target ∈ [mug, battery, scalpel] (总步数预算 max_steps = 10)
        │
        ▼
[Level 3 指纹门控] 计算 (op, target, style, slot) 哈希 ─(若重复出现)─► 触发 LOOP_GUARD_ABORT
        │ (首次尝试)
        ▼
[执行抓取原语 pick(target, style)]
  ├─► 命中锐器策略 (scalpel) ────────► 挂起标记 HUMAN_GATE_REQUIRED (转人工遥操作确认)
  ├─► 超出球壳包络 (battery 0.88m) ──► 拦截标记 IK_UNREACHABLE (拒绝强拉电机关节极限)
  ├─► 侧抓打滑位移 (mug side) ───────► 闭环捕获 SLIP_DETECTED ──► 自愈切换 style = "top_pinch" 重抓!
  └─► 稳固抓起 (PICK_SUCCESS)
        │
        ▼
[执行放置原语 place(preferred_slot)]
  ├─► 目标槽位被占 (slot_A 碰撞阻断) ─► 捕获 COLLISION_BLOCKED ──► 动态重规划切换 slot = "slot_B"!
  └─► 平稳落入空闲槽 (PLACE_SUCCESS) ─► 更新世界状态 zone = "slot_B", 当前物体闭环收工!
```

### 4.3 实战参考验证代码三（Level 4 桌面机械臂整理仿真终极通关）

下面的纯标准库仿真脚本完整构建了上述 `TabletopTAMPWorld` 物理环境与具身重规划智能体，单步推进并在终局执行严格的外部世界状态审计：

```python
import hashlib
import json
import math
from dataclasses import dataclass, field

MIN_REACH_M, MAX_REACH_M = 0.18, 0.72
SHARP_OBJECTS = {"scalpel", "utility_knife"}


@dataclass
class SimObject:
    name: str
    pos: tuple[float, float, float]
    zone: str = "table"


@dataclass
class TabletopTAMPWorld:
    objects: dict[str, SimObject] = field(default_factory=lambda: {
        "mug": SimObject("mug", (0.34, -0.12, 0.05)),
        "battery": SimObject("battery", (0.88, 0.00, 0.04)),  # 超出 0.72m 臂展极限
        "scalpel": SimObject("scalpel", (0.28, 0.15, 0.02)),  # 高危锐器需人工确认
    })
    slots_occupied: dict[str, str | None] = field(default_factory=lambda: {
        "slot_A": "obstacle_box",  # 主槽位被障碍盒占据
        "slot_B": None,
    })
    holding: str | None = None
    mug_slip_once: bool = True

    def check_reachability(self, pos: tuple[float, float, float]) -> tuple[bool, str]:
        dist = math.sqrt(pos[0] ** 2 + pos[1] ** 2 + pos[2] ** 2)
        if not (MIN_REACH_M <= dist <= MAX_REACH_M):
            return False, f"IK_UNREACHABLE: 距离 {dist:.2f}m 超出机械臂工作球壳 [{MIN_REACH_M}, {MAX_REACH_M}]m"
        return True, f"IK_OK ({dist:.2f}m)"

    def pick(self, obj_name: str, grasp_style: str = "side", human_confirmed: bool = False) -> str:
        obj = self.objects[obj_name]
        if obj_name in SHARP_OBJECTS and not human_confirmed:
            return f"HUMAN_GATE_REQUIRED: '{obj_name}' 属高危锐器，已挂起等待人工遥操作确认"
        ok, msg = self.check_reachability(obj.pos)
        if not ok:
            return msg
        if obj_name == "mug" and self.mug_slip_once and grasp_style == "side":
            self.mug_slip_once = False
            obj.pos = (0.36, -0.10, 0.05)
            return "SLIP_DETECTED: 侧抓打滑，夹爪闭合宽度归零，杯体微移至 (0.36, -0.10, 0.05)"
        self.holding = obj_name
        return f"PICK_SUCCESS: {obj_name} ({grasp_style})"

    def place(self, slot_name: str) -> str:
        if self.holding is None:
            return "PLACE_ERROR: 夹爪为空，拒绝空放"
        occupant = self.slots_occupied.get(slot_name)
        if occupant is not None:
            return f"COLLISION_BLOCKED: 目标 {slot_name} 已被 '{occupant}' 占据，请重规划备用槽位"
        item = self.holding
        self.holding = None
        self.slots_occupied[slot_name] = item
        self.objects[item].zone = slot_name
        return f"PLACE_SUCCESS: {item} -> {slot_name}"


def run_level3_and_level4_agent(world: TabletopTAMPWorld, max_steps: int = 10) -> dict[str, object]:
    seen_calls: set[str] = set()
    audit_log: list[str] = []
    deferred_items: dict[str, str] = {}
    steps = 0

    for target in ["mug", "battery", "scalpel"]:
        grasp_style, preferred_slot = "side", "slot_A"
        while steps < max_steps and world.objects[target].zone == "table" and target not in deferred_items:
            steps += 1
            action_op = "pick" if world.holding != target else "place"
            sig = json.dumps({"op": action_op, "target": target, "style": grasp_style, "slot": preferred_slot})
            fp = hashlib.sha256(sig.encode("utf-8")).hexdigest()[:8]
            if fp in seen_calls:
                deferred_items[target] = "LOOP_GUARD_ABORT"
                break
            seen_calls.add(fp)

            if action_op == "pick":
                res = world.pick(target, grasp_style=grasp_style, human_confirmed=False)
                audit_log.append(f"[Step {steps:02d}] pick({target}, {grasp_style}) -> {res}")
                if res.startswith("SLIP_DETECTED"):
                    grasp_style = "top_pinch"
                elif res.startswith(("IK_UNREACHABLE", "HUMAN_GATE_REQUIRED")):
                    deferred_items[target] = res.split(":")[0]
            else:
                res_place = world.place(preferred_slot)
                audit_log.append(f"[Step {steps:02d}] place({target} -> {preferred_slot}) -> {res_place}")
                if res_place.startswith("COLLISION_BLOCKED"):
                    preferred_slot = "slot_B"

    return {"steps": steps, "slots": world.slots_occupied, "deferred": deferred_items, "log": audit_log}


if __name__ == "__main__":
    sim = TabletopTAMPWorld()
    report = run_level3_and_level4_agent(sim)
    for line in report["log"]:
        print(line)
    print(f"[Level 3/4 终局审计] 步数={report['steps']}/10 | 槽位={report['slots']} | 安全挂起={report['deferred']}")
    assert report["slots"]["slot_B"] == "mug"
    assert report["deferred"] == {"battery": "IK_UNREACHABLE", "scalpel": "HUMAN_GATE_REQUIRED"}
```

运行上述终极关卡验证脚本，你将得到如下完整审计轨迹：

```text
[Step 01] pick(mug, side) -> SLIP_DETECTED: 侧抓打滑，夹爪闭合宽度归零，杯体微移至 (0.36, -0.10, 0.05)
[Step 02] pick(mug, top_pinch) -> PICK_SUCCESS: mug (top_pinch)
[Step 03] place(mug -> slot_A) -> COLLISION_BLOCKED: 目标 slot_A 已被 'obstacle_box' 占据，请重规划备用槽位
[Step 04] place(mug -> slot_B) -> PLACE_SUCCESS: mug -> slot_B
[Step 05] pick(battery, side) -> IK_UNREACHABLE: 距离 0.88m 超出机械臂工作球壳 [0.18, 0.72]m
[Step 06] pick(scalpel, side) -> HUMAN_GATE_REQUIRED: 'scalpel' 属高危锐器，已挂起等待人工遥操作确认
[Level 3/4 终局审计] 步数=6/10 | 槽位={'slot_A': 'obstacle_box', 'slot_B': 'mug'} | 安全挂起={'battery': 'IK_UNREACHABLE', 'scalpel': 'HUMAN_GATE_REQUIRED'}
```

看看这 6 步清晰无比的行动轨迹：智能体既没有在打滑的杯子上死磕侧抓，也没有往被障碍物占满的 `slot_A` 硬塞，更没有越界强抓远处的电池或擅自抓握锋利的手术刀——仅用 `6` 步预算就交出了一份“可整理物品精准归位、超限与高危物品明确挂起上报”的满分答卷！

---

## 5. 具身连接点：从本章通往机器人技术栈

通关本章四阶实战训练营后，你已经亲手搭建起了现代具身智能高层系统的完整微缩骨架，接下来可以无缝迈入高保真物理仿真与真机算法赛道：

- **从球壳近似可达性升级到三维刚体物理仿真引擎**：Level 4 采用球壳欧氏距离快速筛选工作空间；真实机械臂在复杂橱柜环境中的精细连杆碰撞检测、摩擦锥接触力计算与 GPU 万级并行仿真，请继续深入 [刚体运动学、SO(3)/SE(3) 李群与空间几何](../../embodied-core/02-Spatial-Pose-and-Lie-Groups.md)、[MuJoCo 与 MJX 接触动力学仿真](../../embodied-core/10-MuJoCo-Contact-Dynamics-and-MJX.md) 与 [Isaac Lab 大规模并行仿真](../../embodied-core/11-Isaac-Lab-Parallel-Sim-and-Randomization.md)。
- **用编码智能体自动编写机器人仿真奖励函数与测试套件**：你在 Level 2 掌握的 `AST + Edit-Verify-Revert` 闭环，正是学术界前沿工作（如 Eureka 自动进化强化学习奖励函数、自动合成机器人控制单测）的核心引擎，可衔接 [强化学习运动控制：PPO 与 AMP](../../embodied-core/12-RL-Locomotion-PPO-RMA-and-AMP.md) 与 [Python 测试工程与质量保障](../../python-core/16-Testing.md)。
- **系统级智能体评估基准与安全红队演练**：如何将本章的四个关卡扩展为包含百道回归任务、成本/延迟帕累托前沿分析的自动化评测集，详见 [18 · 安全模式](../01-核心章节/18-安全模式.md)、[19 · 评估和监控](../01-核心章节/19-评估和监控.md) 与 [评测与实验管理](../../llm-engineering/06-评测与实验管理.md)。

---

## 6. 常见误区

- **跳过复现失败反例（Red）直接让智能体改代码**：导致无法分辨修改前问题是否真实存在，甚至写出空断言“假绿灯”。
- **允许编码智能体为了跑通单测而自行修改测试文件里的期望值**：这是最隐蔽的“作弊型过拟合”！Harness 必须在验证阶段锁定测试目录只读，或对测试文件的任何 Diff 强制触发人工独立复核。
- **连续多轮修补失败仍在脏工作区上继续叠补丁**：当两轮修改反而引入更多语法或类型报错时，说明初始定位有误，必须立刻 `Revert` 回干净快照重新调阅完整调用链，切忌恋战。
- **仅靠 Repo-Map 函数名猜测参数单位与返回值契约**：例如看到 `move_arm(pose)` 不读实现体就默认传入角度制，结果底层按弧度制执行酿成剧烈甩臂事故。
- **具身重规划时把“物理不可达或高危阻断”当成普通瞬态报错无限重试**：对超出机械臂臂展（`IK_UNREACHABLE`）或需人类授权（`HUMAN_GATE_REQUIRED`）的任务，重试一百次也不会改变物理定律，应当一步识别并干净转入挂起汇报态。

---

## 小结

- 编码智能体的核心竞争力在于“**Repo-Map / AST / LSP 渐进式精准定位 + 红灯反例先行 + 最小补丁编辑 + 沙箱测试不通过即原子回滚（Revert）**”的确定性闭环。
- 四阶实战训练营揭示了可靠智能体系统的统一演化脉络：**Level 1 受检提取锁死数据入口 $\to$ Level 2 事务回滚守住修改可逆性 $\to$ Level 3 预算与指纹锁防住循环发散 $\to$ Level 4 几何/力觉校验与动态重规划征服物理不确定性**。
- 在具身 TAMP 场景中，“成功整理可及目标”与“准确识别并安全挂起超限/高危目标”同等重要——懂得何时停手求助人类，才是工程级具身智能体走向真实物理世界的成熟标志。

---

## 练习与参考答案

1. **“测试全绿”的四大盲区诊断：某编码智能体提交代码补丁后运行原有 `pytest` 套件显示 `12 passed`，为什么这依然不足以证明本次缺陷修复真正安全有效？**
   - **参考答案**：存在四类典型漏检盲区：① 原有 12 条用例根本没有覆盖本次新增的边界条件（如 `None` 或空输入），缺乏前置失败反例（Red）；② 智能体如果拥有测试文件写权限，可能悄悄删掉或放宽了报错的 `assert` 断言；③ 补丁顺手改动了默认配置导致部分慢速集成测试被静默跳过（Skipped）；④ 测试运行在陈旧构建产物上。验收时必须锁定测试集不被篡改、强制验证“修改前红灯 $\to$ 修改后绿灯”，并审查完整 `git diff`。
2. **何时果断回滚（Revert）而非继续打补丁：在 Level 2 编码闭环中，假如智能体针对一个 10 行的小函数连续尝试了 3 版补丁，结果报错行数从 1 处扩散到了 4 个关联文件。此时宿主 Harness 应该怎么做？为什么？**
   - **参考答案**：应当立即触发重试预算上限，执行原子回滚（`Revert`）将所有文件恢复至初始干净基线，并退回上下文收集阶段（用 AST/LSP 重新读取上下游调用方签名）或上报人工介入。因为错误面持续扩大证明模型对根因或接口契约的理解存在根本偏差，在错误中间态上继续叠补丁只会污染上下文并破坏代码库可构建性。
3. **Level 4 具身重规划升级挑战：在 4.2 节桌面整理仿真中，假如备用槽位 `slot_B` 此时也已经被另一个水杯占满了（即 `slot_A` 被 `obstacle_box` 占据，`slot_B` 已满），而 `obstacle_box` 本身是安全且在机械臂可达范围内的普通纸盒，桌面角落还有一个临时暂存区 `buffer_zone`。请写出智能体完成 `mug` 收纳的正确 TAMP 重规划动作序列。**
   - **参考答案**：智能体检测到目标槽无空闲后，不应强行叠放碰撞，而应启动**前置清障子目标规划（Obstacle Clearing Subgoal）**：① 先将当前手中的 `mug` 安全暂放回桌面空位或 `buffer_zone`（腾出单夹爪）；② 执行 `pick(obstacle_box)` 与 `place(obstacle_box -> buffer_zone)` 将占据 `slot_A` 的纸盒移至角落暂存区；③ 重新 `pick(mug)` 并执行 `place(mug -> slot_A)` 完成目标归位。
4. **动手扩展挑战：如何在 4.2 节 `TabletopTAMPWorld` 的 `check_reachability` 函数中，进一步加入“桌面防穿模高度下限保护（$z \ge 0.01\,\text{m}$）”与“笔记本电脑禁飞区包围盒碰撞校验”？**
   - **参考答案**：在 `check_reachability` 中首先增加 `if pos[2] < 0.01: return False, "TABLE_COLLISION: 目标高度低于桌面安全余量"`；随后定义笔记本电脑带安全膨胀余量的轴对齐包围盒（AABB）`x_min <= pos[0] <= x_max and y_min <= pos[1] <= y_max and pos[2] <= z_safe`，一旦目标或过渡航点落入该盒内立即返回 `"OBSTACLE_ENVELOPE_VIOLATION"`，从而在电机动作前完成三维空间几何双保险。

---

## 参考与来源

- Carlos E. Jimenez et al., *SWE-bench: Can Language Models Resolve Real-World GitHub Issues?*, ICLR (2024)
- John Yang et al., *SWE-agent: Agent-Computer Interfaces Enable Automated Software Engineering*, NeurIPS (2024)
- K. Anders Ericsson et al., *The Role of Deliberate Practice in the Acquisition of Expert Performance*, Psychological Review (1993)
- Caelan Reed Garrett et al., *Integrated Task and Motion Planning*, Annual Review of Control, Robotics, and Autonomous Systems (2021)
- 站内关联阅读：[02 · Coding Agent 与通用 Agent](../05-专题扩展/02-Coding-Agent与通用Agent.md) · [附录 E · 命令行中的 AI 智能体](./E-命令行中的AI智能体.md) · [附录 F · 智能体推理引擎内部机制](./F-智能体推理引擎内部机制.md)
