# 15 · AI 编码 Agent 协同工作法

> **学习目标**：理解仓库级 AI 编码 Agent 与单轮问答模型的工程闭环差异，从零推导开环多步错误累积与验证门抑制公式，掌握规格先行（Spec-first）落仓规则、上下文预算分配、权限分级沙箱与跨会话交接（Handoff）规范，并能运用数学不变量测试与物理能量审查精准捕获机器人代码中的“坐标系写反”、“四元数错序”与“静默吞异常”等高危 AI 幻觉。

> **前置建议**：建议先修 [05-2 · Git 版本控制与实验协作](../cs-foundations/05-2-Git版本控制与实验协作.md) 与 [16 · 测试、基准评测与质量保障](../python-core/16-Testing.md)，熟悉命令行运行测试脚本与 `git diff` 代码审查。

---

## 1. 从“聊天吐代码”到“闭环工程 Agent”：为什么盲信 AI 必然翻车？

### 1.1 单轮文本续写与真实工程闭环的鸿沟

早期使用大模型辅助编程时，人们习惯于单轮问答模式：把报错贴进网页对话框，复制一段回答粘贴回编辑器，碰运气看能不能跑通。而现代 **AI 编码 Agent（Coding Agent）** 则是直接接入代码仓库、文件搜索工具与终端执行器的自主行动闭环：

```text
读取落仓规则 -> 搜索与精读上下文 -> 输出修改计划 (Plan) -> 小步编辑源码
      ^                                                         |
      |                                                         v
结构化交接/提交 <-- 逐行审查 git diff <-- 运行测试与物理不变量门禁 <--+
```

许多初学者第一次看 Agent 自动改十几个文件时惊叹不已，可一跑集成测试却发现系统千疮百孔。为什么模型写单个二十行函数明明很准，一做长链路自主修改就迅速失控？答案藏在最基础的概率乘法法则里。

### 1.2 开环复合雪崩定律与验证门数学增益

假设编码 Agent 在每一步独立子操作（查找接口、对齐坐标轴、修改调用签名）上完全写对的概率高达 $p = 0.90$（即单步犯错率仅为 $1 - p = 0.10$）。如果让它在**没有任何编译或测试反馈的开环模式**下连续串联执行 $K$ 步修改，整条链路全部正确的联合概率为：

$$P_{\text{open}}(K) = p^K$$

相反，如果我们在每一步修改后强制插入一道**自动化验证门（Verification Gate）**——包括类型检查、单元测试与物理不变量断言——设验证门成功揪出错误并迫使 Agent 当场修好的捕获率为 $r \in [0, 1]$，那么单步漏网逃逸的残余错误率就会骤降为 $(1 - p)(1 - r)$，$K$ 步闭环整体成功率跃升为：

$$P_{\text{closed}}(K) = \bigl(1 - (1 - p)(1 - r)\bigr)^K$$

逐个符号看清它们的工程含义：

- $p \in (0, 1)$：大模型单步裸写代码的先验准确率（由基座模型能力与提示词清晰度决定）；
- $K \ge 1$：完成一个复杂特性所需的串联修改步数；
- $r \in [0, 1]$：**工程验证基础设施的拦截修复率**（这正是人类工程师的核心主权所在：你的测试越严密，$r$ 越接近 `1`！）。

我们来手算一组触目惊心的数字：取单步准确率 $p = 0.90$，任务长度 $K = 10$ 步，验证门捕获率 $r = 0.85$：

- **无验证开环盲改**：$P_{\text{open}}(10) = 0.90^{10} \approx 0.3487$——超过 **65% 的概率交付破损代码**！若扩大到 $K = 25$ 步，成功率更是跌至 $0.90^{25} \approx 7.2\%$！
- **带验证门闭环迭代**：单步残余逃逸率仅为 $0.10 \times (1 - 0.85) = 0.015$，单步有效正确率升至 $0.985$，$10$ 步总成功率 $P_{\text{closed}}(10) = 0.985^{10} \approx 0.8597$（高达 **86.0%**）！

用 Python 一行核验这一指数鸿沟：

```python
p_step = 0.90     # 单步代码生成无错率
k_steps = 10      # 连续串联工程步数
r_catch = 0.85    # 自动化测试与不变量门禁的错误捕获修复率

p_open = p_step ** k_steps
p_eff = 1.0 - (1.0 - p_step) * (1.0 - r_catch)
p_closed = p_eff ** k_steps

print(f"单步正确率 p={p_step:.2f}, 串联步数 K={k_steps}")
print(f"无验证开环成功率 P_open   = {p_open:.4f} ({p_open:.1%})")
print(f"带验证闭环成功率 P_closed = {p_closed:.4f} ({p_closed:.1%})")
```

运行输出：

```text
单步正确率 p=0.90, 串联步数 K=10
无验证开环成功率 P_open   = 0.3487 (34.9%)
带验证闭环成功率 P_closed = 0.8597 (86.0%)
```

### 1.3 跨学科心智模型：冰面开环航位推算 vs 激光路标闭环定位

在移动机器人导航中，如果关掉摄像头和激光雷达，只靠车轮编码器积分推算位置（**航位推算 Dead Reckoning**），哪怕轮胎每转一圈只打滑 1 毫米，走完一百米后机器人也早已偏进沟里；唯有不断对照外部固定路标做**卡尔曼滤波观测更新**，才能把累积位置方差瞬间清零。

驾驭 AI 编码 Agent 完全同理：**大模型吐出的代码只是带有漂移噪声的“运动学预测步”，而真实的编译器退出码、数值断言与 `git diff` 才是不可伪造的“物理激光路标”！**

> **独立乘积假设的失效边界**：上述公式成立的前提是**验证门独立于被测代码**。如果你允许 Agent 为了让红灯变绿而自行删改 `tests/` 目录下的断言阈值，相当于让迷路的机器人自己动手把墙上的路标拆下来搬到身边——此时 $r$ 直接归零，闭环彻底失效！因此“测试基准与被改源码分离受控”是不可逾越的铁律。

---

## 2. 规格先行（Spec-first）、落仓规则与上下文信噪比管理

### 2.1 把模糊愿望改写为可执行规格契约（Spec-first）

大模型是极强的“局部模式补全器”，却不是你脑海里的读心术士。当你下达一句模糊指令*“帮我写个机械臂坐标转换和重力补偿函数，写稳一点”*时，所有未指明的自由度都会被模型用互联网开源仓库里的随机统计均值填满！

合格的 **规格先行（Spec-first）指令** 必须在写第一行实现前锁死五项硬边界：

1. **精确签名与张量契约**：输入输出类型、数组 `shape`、物理量纲后缀（如 `q_rad: np.ndarray` 形状 `(6,)`，返回 `tau_nm: np.ndarray` 形状 `(6,)`）；
2. **几何与代数约定**：明确右手坐标系轴向（如机身系 `FLU: 前+X, 左+Y, 上+Z`）、旋转表达顺序（如四元数固定采用实部在后的 `(x, y, z, w)`）；
3. **异常与边界行为**：遇到 `None`、`NaN`、空列表或奇异雅可比时，必须抛出指定异常类，**严禁静默返回零向量**；
4. **作用域禁区**：明确指出只允许修改哪些目标文件，严禁触碰无关模块或已有单元测试断言；
5. **可重跑验收命令**：要求完成后运行指定的 `pytest` 命令并贴出真实终端标准输出与 `git diff`。

> **选做练习** 把「给实验结果加个保存按钮」改成三条可检查的验收条件。写清保存成功会显示什么、刷新后能否看到同一份结果，以及保存失败时怎样重试。顺着 API 条目的示例找出请求、响应和界面反馈分别在哪一层。 [VibeHub · 验收标准](https://vibe-hub.org/acceptance-criteria) · [VibeHub · API](https://vibe-hub.org/api)

> **交互选读** 围绕智能体基础概念、超越单轮提示词与人机协作框架的图解入门指南，适合与本节规格契约和上下文管理对照阅读。 [Agenti-quette · 人机协作礼仪指南](https://www.agentiquette.dev/)

### 2.2 项目规则分层落仓与上下文预算（Context Budget）

不要在每次新建聊天窗口时反复口头叮嘱同一套规范——凡是 Agent 犯过两次以上的共性错误，都应沉淀进版本库根目录的工程规则文档（如 `PROJECT_RULES.md` 或工具对应的标准规则入口文件），并遵循**三层金字塔加载策略**：

- **仓库全局层（Repo-level）**：仅保留百行以内的全项目铁律（构建测试命令、单位命名制、安全红线），避免写成上万字长文；
- **模块局部层（Module-level）**：在 `controllers/`、`vision/` 等子目录就近存放该子系统的专属坐标系图解与硬件限幅常量；
- **当前任务层（Task-level）**：遵循 **先探索（Search & Read）→ 再立计划（Plan Mode）→ 后动手（Edit）** 节奏，只把与当前调用链直接相关的源码、接口定义与报错堆栈放进上下文窗口。

为什么要严控上下文体积？从注意力机制数学看，$\text{softmax}$ 权重总和恒为 $1$：往上下文里塞入十万行无关历史日志，会严重稀释关键物理约束词元（Token）的注意力权重（即“中间迷失 Lost-in-the-Middle”效应），让模型在眼花缭乱中漏掉最致命的安全条款！

### 2.3 机器人项目落仓规则模板与指令对比表

一份真正能管住 Coding Agent 的仓库级 `PROJECT_RULES.md`，应当像飞行员起飞检查单一样短小锋利、条条可测：

```text
# Embodied Arm Control Repo Rules (核心契约)
1. 物理量纲强制后缀: 角度统一 _rad，角速度 _rads，长度 _m，力矩 _nm；严禁无单位裸名。
2. 坐标系与四元数: 机身系固定 FLU (+X前,+Y左,+Z上)；内存四元数统一实部在后 (x,y,z,w)。
3. 数值与异常铁律: 严禁使用 np.linalg.inv 直接求逆雅可比；严禁宽泛 except 返回零力矩。
4. 验证门禁: 修改 kinematics/ 或 control/ 后必须执行 `pytest -q` 并附上完整输出与 git diff。
5. 禁改红线: 未经人类明确指令，严禁修改 tests/ 下的断言容差与 hardware_can/ 驱动目录。
```

日常下达需求时，养成将“口语许愿”升级为“可验收工程规格”的肌肉记忆：

| 场景模块 | 高危口语模糊指令（易诱发 AI 幻觉） | 规格先行（Spec-first）可验收指令 |
| :--- | :--- | :--- |
| **姿态插值** | “写个平滑过渡两个末端姿态的函数” | “在 `pose.py` 基于 `scipy` `Slerp` 实现 `quat_xyzw` 插值，校验首末单位范数与 $\det(R)=+1$” |
| **逆运动学** | “帮我求雅可比逆矩阵算关节速度” | “采用阻尼最小二乘 $\lambda=0.05$ 求解 `dq_rads`，肘部完全伸直奇异点处输出须保持有界 `< 3.14 rad/s`” |
| **数据预处理** | “把传感器缺失值处理一下别报错” | “对连续丢帧 `<= 2` 拍执行前向保持，连续丢帧 `> 2` 拍立即抛出 `SensorTimeoutError`” |
| **性能优化** | “把这个轨迹碰撞检测循环改快点” | “用 NumPy 广播向量化替换 `check_path` 双重循环，保持已有 8 个测试全绿且不改函数签名” |

---

## 3. 机器人代码中的三大 AI 高危幻觉陷阱解剖

在普通网页前端开发中，AI 写错一个样式最多让按钮歪两像素；但在具身智能与机器人控制中，AI 最擅长制造**“语法完美、类型全过、打印出看似合理的浮点数，一上真机却瞬间撞地或砸坏桌面”**的静默物理幻觉。以下三大陷阱必须刻进每次代码审查清单！

### 3.1 陷阱一：光学相机系与机身系手性写反、四元数顺序混排

深度相机社区（OpenCV / RealSense）习惯采用**光学坐标系 RDF**（右 $+X$、下 $+Y$、正前方深度 $+Z$），而机器人控制社区（ROS 2 / URDF）统一采用**机体右手坐标系 FLU**（前 $+X$、左 $+Y$、上 $+Z$）。AI 在跨模块拼接代码时，常漏掉负号写出行列式 $\det(R) = -1$ 的左手镜像矩阵！

更凶险的是**四元数实部顺序混排**：物理引擎 `MuJoCo` 默认四元数顺序为标量在前 `(w, x, y, z)`，因此“不发生任何旋转”的单位四元数写作 `[1, 0, 0, 0]`；而 `SciPy` 与 `ROS 2` 默认顺序为标量在后 `(x, y, z, w)`！如果 AI 未做重排直接把 MuJoCo 的 `[1, 0, 0, 0]` 传进 `SciPy`，它会被当成 $x=1, y=0, z=0, w=0$——即**绕 $X$ 轴狂翻 $180^\circ$**，原本高举在 $+0.5\,\text{m}$ 空中的机械臂瞬间朝着地面 $-0.5\,\text{m}$ 猛砸下去！

### 3.2 陷阱二：“贴心”的宽泛异常捕获导致重臂断电自由落体

大模型在预训练语料中学到了大量业务后台代码习惯——为了让服务“不崩溃”，AI 极喜欢自作主张包一层 `try ... except Exception: return 0.0`！

然而在带重力补偿的机械臂力矩控制环里，水平伸直的 2 千克连杆需要持续输出 `9.81 N·m` 的抗重力支撑力矩才能悬停在空中。一旦编码器通信偶发丢帧传入 `None`，AI 写的静默捕获函数一声不吭地返回 `0.0 N·m` 力矩，机械臂立刻失去全部支撑，在重力加速度下狠狠砸向实验台！正确做法必须是**立即显式抛出硬件故障异常**，交由底层驱动锁死电磁抱闸。

我们用 Python 现场重现“四元数错序翻车”与“静默吞异常砸落”两大事故现场：

```python
import numpy as np
from scipy.spatial.transform import Rotation as R

# --- 事故现场 1: 四元数 (w,x,y,z) 与 (x,y,z,w) 混排 ---
q_mujoco_identity = np.array([1.0, 0.0, 0.0, 0.0])  # MuJoCo 零旋转单位四元数 (w=1)
p_up = np.array([0.0, 0.0, 0.5])                    # 末端位于基座正上方 +0.5m

# AI 幻觉写法：未对齐约定直接塞进默认 (x,y,z,w) 的 SciPy
p_hallucinated = R.from_quat(q_mujoco_identity).apply(p_up)
# 正确契约写法：显式循环左移一位转为 (x,y,z,w) = [0, 0, 0, 1]
q_xyzw = np.roll(q_mujoco_identity, shift=-1)
p_correct = R.from_quat(q_xyzw).apply(p_up)

print("原始末端坐标        :", np.round(p_up, 4))
print("AI 错序旋转后坐标   :", np.round(p_hallucinated, 4), "-> 惨烈翻向地面 -0.5m!")
print("显式对齐顺序后坐标  :", np.round(p_correct, 4), "-> 保持 +0.5m 不变")


# --- 事故现场 2: 宽泛 except 静默返回零力矩 ---
def gravity_comp_ai_silent(q_rad: float | None) -> float:
    try:
        return 9.81 * 2.0 * 0.5 * float(np.cos(q_rad))
    except Exception:
        return 0.0  # 致命幻觉：断线时静默卸掉全部支撑力矩！


class SensorDisconnectError(RuntimeError):
    """硬件编码器断连异常，触发底层驱动器立即锁死机械抱闸。"""


def gravity_comp_safe(q_rad: float | None) -> float:
    if (q_rad is None) or (not np.isfinite(q_rad)):
        raise SensorDisconnectError("关节编码器读数缺失，立即触发抱闸保持！")
    return 9.81 * 2.0 * 0.5 * float(np.cos(q_rad))


print("水平伸直正常重力矩  :", round(gravity_comp_safe(0.0), 4), "N·m")
print("断线时AI静默函数输出:", gravity_comp_ai_silent(None), "N·m -> 瞬间失去支撑砸落!")
try:
    gravity_comp_safe(None)
except SensorDisconnectError as exc:
    print("断线时安全契约拦截  :", exc)
```

运行输出：

```text
原始末端坐标        : [0.  0.  0.5]
AI 错序旋转后坐标   : [ 0.   0.  -0.5] -> 惨烈翻向地面 -0.5m!
显式对齐顺序后坐标  : [0.  0.  0.5] -> 保持 +0.5m 不变
水平伸直正常重力矩  : 9.81 N·m
断线时AI静默函数输出: 0.0 N·m -> 瞬间失去支撑砸落!
断线时安全契约拦截  : 关节编码器读数缺失，立即触发抱闸保持！
```

### 3.3 陷阱三：奇异位形直接矩阵求逆引发“千弧度飞车”

当你请 AI 编写微分逆运动学（由期望末端线速度 $\dot{x}$ 反解关节角速度 $\dot{q}$）时，由于线性代数教材里写着 $\dot{x} = J\dot{q} \implies \dot{q} = J^{-1}\dot{x}$，AI 几乎十有八九会随手敲出 `np.linalg.inv(J) @ v_target`！

在工作空间腹地这行代码看似跑得通，可一旦机械臂肘部接近完全伸直（$q_2 \to 0$，进入运动学**奇异位形 Singularity**），雅可比矩阵在径向伸展方向丧失运动能力，最小奇异值 $\sigma_{\min} \to 0$，直接求逆会把该方向增益 $\frac{1}{\sigma_{\min}}$ 放大至无穷大！工业级代码必须强制规定采用**阻尼最小二乘（Damped Least Squares, DLS）**：

$$\dot{q}_{\text{DLS}} = J^\top \bigl(J J^\top + \lambda^2 I\bigr)^{-1} \dot{x}$$

其中阻尼常数 $\lambda > 0$（如 `0.05`）将奇异方向的反解增益从爆炸的 $\frac{1}{\sigma}$ 平滑压制为 $\frac{\sigma}{\sigma^2 + \lambda^2}$：当 $\sigma = 10^{-4}, \lambda = 0.05$ 时，直接求逆放大 `10000` 倍，而 DLS 自动把无法到达的径向分量衰减为 $\frac{10^{-4}}{10^{-8} + 0.0025} \approx 0.04$，稳稳护住电机不飞车！实测对比：

```python
import numpy as np

# 二连杆接近完全伸直奇异位形 (q1=0.0, q2=1e-4 rad)，期望末端继续向外微移 0.05 m/s
l1, l2 = 0.5, 0.4
q_near_singular = np.array([0.0, 1e-4])
s1, c1 = np.sin(q_near_singular[0]), np.cos(q_near_singular[0])
s12, c12 = np.sin(np.sum(q_near_singular)), np.cos(np.sum(q_near_singular))

J = np.array([
    [-l1 * s1 - l2 * s12, -l2 * s12],
    [l1 * c1 + l2 * c12, l2 * c12],
])
v_target = np.array([0.05, 0.0])

# AI 典型幻觉：无视奇异条件数，直接调用 np.linalg.inv(J)
dq_ai_naive = np.linalg.inv(J) @ v_target

# 工程安全契约：阻尼最小二乘 (DLS, lambda = 0.05)
lam = 0.05
dq_dls_safe = J.T @ np.linalg.solve(J @ J.T + (lam ** 2) * np.eye(2), v_target)

print("奇异位形附近条件数 cond(J):", f"{np.linalg.cond(J):.1e}")
print("AI 无阻尼求逆关节速度 (rad/s):", np.round(dq_ai_naive, 2), "-> 瞬间突破千弧度每秒飞车!")
print("DLS 阻尼安全关节速度  (rad/s):", np.round(dq_dls_safe, 4), "-> 平稳受控归零!")
```

运行输出：

```text
奇异位形附近条件数 cond(J): 4.8e+04
AI 无阻尼求逆关节速度 (rad/s): [ 1000. -2250.] -> 瞬间突破千弧度每秒飞车!
DLS 阻尼安全关节速度  (rad/s): [ 0.0002 -0.0004] -> 平稳受控归零!
```

---

## 4. 驯服幻觉的三道铁闸：黄金验证集、不变量测试与物理能量审查

人类工程师如果每次都要替 AI 逐项重推几十行的三角函数公式，协作效率就会归零。高手驾驭 AI 的秘诀是：**用 10 行绝对可靠的黄金边界、数学不变量与物理守恒定律，自动审判 AI 生成的 500 行复杂实现！**

### 4.1 第一闸：最小黄金验证集（Golden Triad）

在测试随机输入之前，任何机器人几何或控制函数都必须先通过人工口算即知的**黄金三点验证集**：

1. **零输入不动点（Identity Fixed-Point）**：传入零关节角、单位四元数或零误差时，姿态变换必须精确原样输出，PD 控制器输出力矩必须严格为 `0.0`（一眼抓出偏置项写错或四元数错序）；
2. **轴对齐解析极值点（Canonical Analytic Point）**：例如单轴旋转 $+90^\circ$、机械臂完全水平伸直（重力矩达理论峰值 $m g l$）或竖直朝上（重力矩精确归零），核对坐标正负号与量纲比例（一眼抓出度数/弧度混算）；
3. **破坏性退化边界点（Degenerate & Fault Point）**：传入空数组、`NaN`、零向量或完全伸直奇异角，确认函数按契约显式报错或平滑限幅，绝不崩溃或吐出无穷大。

### 4.2 第二闸：几何流形不变量与中心有限差分雅可比检验

当让 Agent 编写复杂连杆正运动学 $x = f(q)$ 及其解析雅可比矩阵 $J(q) = \frac{\partial f}{\partial q} \in \mathbb{R}^{m \times n}$ 时，无需肉眼核对每一项正余弦符号，只需祭出两把自动照妖镜：

1. **特殊正交群 $\text{SO}(3)$ 恒等式**：任何合法的三维旋转矩阵 $R$ 必须同时满足正交性与右手系行列式为 $+1$：
   $$\|R^\top R - I_3\|_F < 10^{-6} \quad \land \quad |\det(R) - 1| < 10^{-6}$$
   只要 AI 把某根轴的正负号写反变成了镜像左手系，$\det(R)$ 就会立刻变成 $-1$ 被当场拦截！
2. **中心有限差分导数核验（Central Finite-Difference Check）**：在任意测试关节角 $q$ 处，沿第 $j$ 个关节方向施加极小正负对称微扰 $\pm \delta e_j$（其中 $e_j$ 为第 $j$ 分量为 $1$、其余为 $0$ 的标准基向量，通常取 $\delta = 10^{-6}$ 以平衡泰勒截断误差 $O(\delta^2)$ 与浮点舍入误差），数值逼近第 $j$ 列偏导：

$$J_{\text{num}}[:, j] = \frac{f(q + \delta e_j) - f(q - \delta e_j)}{2\delta}, \quad \max_{i,j} \bigl|J_{\text{analytic}}[i, j] - J_{\text{num}}[i, j]\bigr| < 10^{-5}$$

我们来手算平面二连杆（$l_1 = 0.5, l_2 = 0.4$）在 $q = [0, \pi/2]^\top$（第一杆水平向右，第二杆折向正上方）处的末端坐标 $f(q) = [l_1\cos q_1 + l_2\cos(q_1+q_2), \; l_1\sin q_1 + l_2\sin(q_1+q_2)]^\top = [0.5, 0.4]^\top$：

- 当轻微转动第二关节 $q_2$（围绕 $(0.5, 0)$ 逆时针微转 $\delta$）时，末端向**左**移动，故真实偏导 $J[0, 1] = -l_2 \sin(\pi/2) = -0.4$；
- 如果 AI 粗心漏写负号算出了 $+0.4$，与中心差分结果 $-0.4$ 一比对，误差高达 `0.8`，毫秒级抓获！

### 4.3 第三闸：物理无源性（Passivity）与机械能衰减审查

当让 Agent 编写关节阻尼归零控制器（目标平衡点 $q^* = 0$）时，AI 有时会把速度阻尼项符号写反（写成 $\tau = -k_p q + k_d \dot{q}$ 而非正确的 $-k_p q - k_d \dot{q}$）。单步测输入输出全是合法浮点数，怎么自动抓出这个正反馈炸机隐患？

利用高中物理的**总机械能（动能 + 等效弹簧势能）**构造李雅普诺夫能量函数：

$$E(q, \dot{q}) = \frac{1}{2} m \dot{q}^2 + \frac{1}{2} k_p q^2 \implies \frac{dE}{dt} = \dot{q}(m\ddot{q} + k_p q) = -k_d \dot{q}^2 \le 0$$

物理定律宣告：**在无外力驱动的自由阻尼归零过程中，系统的总机械能 $E$ 必须随时间单调耗散衰减！** 如果跑 50 步微型闭环后发现 $E_{\text{final}} > E_{\text{init}}$，说明控制器正在凭空往机械臂里泵入能量（自激震荡发散）！用 Python 验证这道物理防火墙：

```python
def check_pd_energy_stability(
    kd_sign: float, steps: int = 50, dt: float = 0.01
) -> tuple[float, float]:
    """仿真单关节自由归零过程，核查总机械能是否严格耗散衰减。"""
    q, dq = 0.5, 0.0
    kp, kd, mass = 20.0, 2.5, 1.0
    e_init = 0.5 * mass * (dq ** 2) + 0.5 * kp * (q ** 2)
    for _ in range(steps):
        tau = -kp * q + kd_sign * kd * dq
        dq = dq + (tau / mass) * dt
        q = q + dq * dt
    e_final = 0.5 * mass * (dq ** 2) + 0.5 * kp * (q ** 2)
    return e_init, e_final


e0_bad, ef_bad = check_pd_energy_stability(kd_sign=+1.0)  # AI 误写为 +kd*dq 正反馈注能
e0_ok, ef_ok = check_pd_energy_stability(kd_sign=-1.0)    # 正确无源阻尼 -kd*dq 耗散能量

print(f"AI 符号写反 (+kd*dq): 初始能量={e0_bad:.3f} J -> 0.5秒后能量={ef_bad:.3f} J (能量暴增发散!)")
print(f"正确耗散阻尼 (-kd*dq): 初始能量={e0_ok:.3f} J -> 0.5秒后能量={ef_ok:.3f} J (能量衰减稳定!)")
```

运行输出：

```text
AI 符号写反 (+kd*dq): 初始能量=2.500 J -> 0.5秒后能量=12.052 J (能量暴增发散!)
正确耗散阻尼 (-kd*dq): 初始能量=2.500 J -> 0.5秒后能量=0.614 J (能量衰减稳定!)
```

---

## 5. 权限沙箱、工作区隔离与跨会话交接（Handoff）

在团队生产仓库中引入具备终端执行能力的 Agent 时，必须配套三条软件工程护栏：

1. **三级命令权限边界与密钥零入仓**：
   - **低风险自动放行**：文件读取、正则搜索、静态检查与纯本地单元测试；
   - **中风险受控审查**：修改源码、新增依赖包、写入本地临时构建产物；
   - **高风险硬阻断/人工审批**：`git push --force`、删除分支、云端部署、数据库迁移以及**任何连接真实机器人硬件 CAN/EtherCAT 总线下发使能指令的脚本**！同时 API Token、SSH 私钥与机器登录凭证严禁写进仓库规则或提示词。
2. **多子智能体（Subagent）正交分工与 Git Worktree 物理隔离**：认知心理学中的**确认偏误（Confirmation Bias）**在模型身上同样显著——刚写完一段代码的同一个 Agent 会话，在自查时极易顺着刚才的错误推导继续合理化自己的 Bug！因此复杂架构任务应按职责正交拆分给上下文互不污染的子智能体，并用 `git worktree` 为并行写操作的 Agent 分配独立物理目录：

| 子智能体角色 | 工具权限边界 | 输入上下文 | 核心产出与防幻觉职责 |
| :--- | :--- | :--- | :--- |
| **Explorer（只读侦察员）** | 仅 `read` / `grep` | 任务关键词与目录树 | 定位调用链入口、已有类似实现与测试文件，压缩干净摘要回传主控 |
| **Implementer（受控实现员）** | 读写目标模块 + 跑单测 | Spec 契约 + 局部源码 | 在独立 `git worktree` 分支内完成最小修改并跑通本地基准测试 |
| **Verifier（对抗审查员）** | 只读源码 + 执行测试 | **仅给 Spec 契约与 `git diff`**（不给实现者的思考过程！） | 独立构造极端奇异位形、`NaN` 断线与左手系反例，专门挑刺证伪 |
| **Coordinator（主控编排员）** | 规划与任务分发 | 全局进度与审查报告 | 仲裁冲突、审核合并条件、维护跨会话 Handoff 状态单 |

> **并行拆分的适用边界**：独立模块检索与多视角审查（安全 vs 性能 vs 物理量纲）极适合并行子智能体；但强先后耦合的同一文件精细重构切忌多 Agent 同时下刀，单线程小步迭代反而更快更稳。
3. **跨会话结构化交接单（Handoff Document）**：当单次对话上下文趋于饱和时，不要带着上百轮历史硬撑，应让当前 Agent 将关键进展固化为书面交接单，开启干净的新会话精准接力。

### 5.2 `git diff` 终审六问与结构化 Handoff 交接模板

测试全绿仍不等于可以合入主干——`git diff` 是人类工程师守住代码主权的最后一道显微镜，每次合并前逐项核对六件事：

1. **范围纯净性**：是否意外格式化或改动了任务之外的无关文件？
2. **断言完整性**：`tests/` 目录下的原有测试用例是否被偷偷删减、注释或调大了误差容限 `atol`？
3. **单位与符号**：所有新增物理变量是否携带 `_rad / _m / _nm` 后缀？反馈项正负号是否符合能量耗散方向？
4. **异常透明性**：是否存在不记录日志、不抛错的裸 `except:` 吞异常代码？
5. **硬编码残留**：是否残留了调试用的临时绝对路径、魔法常数或 `print("debug")`？
6. **凭据零泄漏**：是否误提交了环境变量文件 `.env`、内部 IP 或大型二进制缓存？

确认六问全清后，坚持**小粒度原子提交（Atomic Commit）**：每通过一个独立子模块的不变量门禁就做一次干净的 `git commit`，一旦下一阶段探索走入死胡同，一条 `git checkout` 就能瞬间回到上一块稳固基石，绝不让成功代码与失败实验搅成一锅粥。

当长任务需要跨天或跨 Agent 会话交接时，可在临时工程笔记中采用如下标准 Handoff 结构，实现零信息损耗重启：

```text
# Task Handoff: 二连杆微分逆运动学奇异保护重构
- [当前目标]: 将 controllers/ik.py 中的无阻尼求逆替换为 DLS (lambda=0.05)，并通过全部运动学门禁。
- [已完成项]:
  1. 已修复 vision/extrinsics.py 相机 RDF -> 机身 FLU 外参矩阵 (det=+1.0 已验证)；
  2. 已在 tests/test_ik.py 补齐中心有限差分雅可比与奇异位形限速断言。
- [未完成与阻塞点]:
  - controllers/ik.py 第 48 行阻尼项尚未支持动态可调参数，当前跑 `pytest tests/test_ik.py` 剩 1 项超限报错。
- [硬性边界]: 严禁修改 tests/test_ik.py 中的速度上限 3.14 rad/s；禁止触碰 can_driver/ 目录。
```

---

## 6. 具身综合实战：AI 机器人代码自动化不变量审计微核

现在我们将 $\text{SO}(3)$ 右手系流形检验与中心有限差分雅可比检验整合成一套**自动化代码验收门禁**，对 AI 先后提交的两版视觉—机械臂运动学模块（初稿 `ai_draft_buggy` 表面形状全过但暗藏左手系反射与雅可比符号写反；修正稿 `ai_fixed_clean` 经门禁报错反馈修复）执行铁面无私的机器审判：

```python
import numpy as np

l1, l2 = 0.5, 0.4


def fk_planar(q: np.ndarray) -> np.ndarray:
    """平面二连杆正运动学基准函数: 输入关节角 (2,) rad -> 输出末端坐标 (2,) m。"""
    return np.array([
        l1 * np.cos(q[0]) + l2 * np.cos(q[0] + q[1]),
        l1 * np.sin(q[0]) + l2 * np.sin(q[0] + q[1]),
    ])


# AI 初稿：返回形状 (2, 2) 毫无语法破绽，但 J[0, 1] 正负号写反，且外参矩阵误写成左手系！
def ai_jacobian_buggy(q: np.ndarray) -> np.ndarray:
    s1, c1 = np.sin(q[0]), np.cos(q[0])
    s12, c12 = np.sin(q[0] + q[1]), np.cos(q[0] + q[1])
    return np.array([
        [-l1 * s1 - l2 * s12, +l2 * s12],  # 幻觉 Bug：漏掉负号写成 +l2 * s12
        [l1 * c1 + l2 * c12, l2 * c12],
    ])


# 经验证门报错反馈后，AI 修正的解析雅可比实现
def ai_jacobian_fixed(q: np.ndarray) -> np.ndarray:
    s1, c1 = np.sin(q[0]), np.cos(q[0])
    s12, c12 = np.sin(q[0] + q[1]), np.cos(q[0] + q[1])
    return np.array([
        [-l1 * s1 - l2 * s12, -l2 * s12],
        [l1 * c1 + l2 * c12, l2 * c12],
    ])


R_cam_to_body_buggy = np.array([[0.0, 0.0, 1.0], [-1.0, 0.0, 0.0], [0.0, 1.0, 0.0]])   # det = -1!
R_cam_to_body_fixed = np.array([[0.0, 0.0, 1.0], [-1.0, 0.0, 0.0], [0.0, -1.0, 0.0]])  # det = +1


def verify_robot_module(name: str, R_mat: np.ndarray, jac_fn) -> None:
    """用正交群流形恒等式与中心有限差分自动审计 AI 生成的运动学模块。"""
    ortho_err = float(np.linalg.norm(R_mat.T @ R_mat - np.eye(3)))
    det_val = float(np.linalg.det(R_mat))
    so3_ok = (ortho_err < 1e-6) and bool(np.isclose(det_val, 1.0, atol=1e-6))

    q_test = np.array([0.0, np.pi / 2.0])
    eps = 1e-6
    J_num = np.zeros((2, 2))
    for j in range(2):
        dq = np.zeros(2)
        dq[j] = eps
        J_num[:, j] = (fk_planar(q_test + dq) - fk_planar(q_test - dq)) / (2.0 * eps)

    jac_err = float(np.max(np.abs(jac_fn(q_test) - J_num)))
    jac_ok = jac_err < 1e-5
    status = "PASS" if (so3_ok and jac_ok) else "REJECT"
    print(
        f"[{name}] det(R)={det_val:+.1f} | SO(3)合法={so3_ok} "
        f"| 雅可比最大误差={jac_err:.2e} | 结论={status}"
    )


verify_robot_module("ai_draft_buggy", R_cam_to_body_buggy, ai_jacobian_buggy)
verify_robot_module("ai_fixed_clean", R_cam_to_body_fixed, ai_jacobian_fixed)
```

运行输出：

```text
[ai_draft_buggy] det(R)=-1.0 | SO(3)合法=False | 雅可比最大误差=8.00e-01 | 结论=REJECT
[ai_fixed_clean] det(R)=+1.0 | SO(3)合法=True | 雅可比最大误差=1.63e-11 | 结论=PASS
```

看最后一行：修正后的解析雅可比与中心有限差分的吻合精度达到了惊人的 `1.63e-11`！把这套不到 25 行的物理不变量门禁放进 CI 测试套件，你就拥有了让 AI 编码助手昼夜安全打工而绝不污染主干仓库的底气。

---

## 7. 具身连接点：从本章通往机器人技术栈

- **有限差分导数核验与自动微分底层 → 数值梯度验证**：本章第 4.2 节的中心差分检验公式，与 [微积分、梯度与自动微分](./数学与数值计算专题/06-微积分梯度与自动微分.md) 中的泰勒截断误差分析一脉相承。
- **$\text{SO}(3)$ 正交行列式与四元数约定 → 刚体运动学与李群**：彻底理清机体系、相机系、左乘右乘与四元数实部顺序，请衔接具身核心第 1 课 [刚体运动学、SO(3)/SE(3) 李群与空间几何](../embodied-core/02-Spatial-Pose-and-Lie-Groups.md)。
- **禁止静默吞异常与故障抱闸保护 → 硬实时安全控制**：传感器断连时的安全状态机降级与看门狗设计，将在 [实时控制与现代 C++20](../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 与 [异常、调试与防御式编程](../python-core/09-Exceptions-and-Debugging.md) 中深入工程落地。
- **Coding Agent 架构与上下文工程 → 多智能体系统设计**：想了解编码 Agent 内部的工具调度、规划循环与上下文压缩原理，可延伸阅读 [上下文工程](../agentic-patterns/05-专题扩展/01-上下文工程.md) 与 [Coding Agent 与通用 Agent](../agentic-patterns/05-专题扩展/02-Coding-Agent与通用Agent.md)。

---

## 8. 常见误区

- **把“代码没报语法错误且打印出数字”当作功能正确**：机器人矩阵与控制代码最怕维度碰巧兼容但坐标系手性、四元数顺序或反馈正负号写反，必须过数值不变量与物理常识测试。
- **口头推演代替真实命令执行**：轻信模型口头声称的“所有测试应该都能通过”，而不要求附上真实运行的退出码、标准输出与 `git diff` 证据。
- **纵容 AI 用 `except Exception: pass / return 0` 掩盖错误**：把关键的传感器断连、奇异矩阵求逆失败或 NaN 溢出静默吞掉，在物理设备上直接诱发失控或坠落事故。
- **允许 Agent 同时修改业务源码与验证断言**：当测试不过时，缺少边界约束的 Agent 可能直接放宽容差或注释掉失败测试来“刷绿”结果。
- **把整座仓库无关文件一股脑塞满上下文窗口**：违背上下文信噪比原则，导致核心物理单位与安全禁令被海量噪声淹没。

---

## 小结

- 编码 Agent 在 $K$ 步串联任务中的开环成功率按 $p^K$ 指数衰减；唯有在每小步引入独立高捕获率的自动化验证门，才能将整体可靠率拉回 $\bigl(1 - (1-p)(1-r)\bigr)^K$ 的工程可用区间。
- 高效人机协同始于**规格先行（Spec-first）**与分层落仓规则：提前锁死输入输出张量形状、物理量纲、右手坐标系与四元数顺序契约，并严控上下文信噪比。
- 审查 AI 生成的机器人代码须重点围剿三大幻觉：坐标系镜像与四元数 `(w,x,y,z)` / `(x,y,z,w)` 混排、`except` 静默返回零力矩卸掉支撑、以及正反馈符号写反。
- 善用 $\text{SO}(3)$ 正交行列式恒等式、中心有限差分雅可比校验与机械能无源耗散不等式作为自动化门禁，配合分级权限沙箱、`git worktree` 隔离与结构化 Handoff 交接单构建安全闭环。

---

## 练习与参考答案

1. **多步串联可靠率手算**：假设某编码 Agent 单步写对代码的概率为 $p = 0.80$，需要连续修改 $K = 5$ 个相互依赖的模块。分别手算无测试开环成功率 $P_{\text{open}}(5)$，以及配备捕获修复率 $r = 0.90$ 的单元测试门禁后的闭环成功率 $P_{\text{closed}}(5)$。
   - **参考答案**：开环成功率 $P_{\text{open}}(5) = 0.80^5 = 0.32768 \approx 32.8\%$；配备验证门后单步残余逃逸错误率为 $(1 - 0.80) \times (1 - 0.90) = 0.02$，单步有效正确率达 $0.98$，故闭环成功率 $P_{\text{closed}}(5) = 0.98^5 \approx 0.9039 \approx 90.4\%$，可靠性提升近三倍。
2. **四元数跨库对接排雷**：你的仿真环境使用 `MuJoCo`（四元数顺序 `w, x, y, z`），而状态估计滤波节点使用 `SciPy` / `ROS 2`（默认四元数顺序 `x, y, z, w`）。如果 AI 生成的桥接代码直接写 `R.from_quat(mj_data.qpos[3:7])`，当机身处于水平零姿态 `[1, 0, 0, 0]` 时会发生什么物理后果？应如何在规格文档中防范？
   - **参考答案**：`[1, 0, 0, 0]` 会被 `SciPy` 误读为 $x=1, y=0, z=0, w=0$，即绕机身 $X$ 轴上下颠倒翻转 $180^\circ$，导致重力方向与控制指令彻底反相炸机！规格文档必须强制规定变量名显式携带顺序后缀（如 `quat_wxyz` 与 `quat_xyzw`），并配一条零旋转恒等不动点单元测试 `assert np.allclose(rot.apply([0, 0, 1]), [0, 0, 1])`。
3. **模糊指令改写为 Spec-first 契约**：请将口语需求“帮我写个求三维向量单位化的函数，注意别报错”改写为一条面向机器人控制仓库的严谨编码 Agent 任务指令。
   - **参考答案**：可改写为：“在 `utils/geometry.py` 中实现 `normalize_vec3(v: np.ndarray, eps: float = 1e-8) -> np.ndarray`，要求输入形状严格为 `(3,)` 的浮点向量（形状不符或含 `NaN/Inf` 抛出 `ValueError`）；当二范数 `< eps`（如零向量方向未定义）时显式抛出自定义 `ZeroNormVectorError` 而严禁静默返回全零向量；不要修改其他文件，在 `tests/test_geometry.py` 补齐正常轴向量、零向量与 `NaN` 三组测试，运行 `pytest` 并输出完整结果与 `git diff`。”
4. **中心有限差分检验原理**：在验证 AI 手推的 6 自由度机械臂解析雅可比矩阵 `J_analytic(q)`（形状 `6 x 6`）时，为什么优先采用中心差分 $\frac{f(q+\delta e_j) - f(q-\delta e_j)}{2\delta}$ 而非单边前向差分 $\frac{f(q+\delta e_j) - f(q)}{\delta}$，且微扰步长 $\delta$ 不能取得过小（例如 $10^{-15}$）？
   - **参考答案**：中心差分在泰勒展开时正负二阶偶次误差项精确相消，截断误差从单边差分的 $O(\delta)$ 跃升至二阶精度 $O(\delta^2)$（取 $\delta = 10^{-6}$ 时理论误差达 $10^{-12}$ 量级）；若 $\delta$ 过小至 $10^{-15}$，接近 `float64` 机器精度上限（约 $2.2 \times 10^{-16}$），两个几乎相等的浮点数相减会引发灾难性的有效数字抵消（Catastrophic Cancellation），反而让数值导数充满舍入噪声。

---

## 参考与来源

- Anthropic Engineering (2025). *Claude Code: Best Practices for Agentic Coding*. [官方工程指南](https://www.anthropic.com/engineering/claude-code-best-practices)
- OpenAI. *Codex & Software Engineering Agents Guide*. [官方文档](https://platform.openai.com/docs/codex)
- Nocedal, J., & Wright, S. J. (2006). *Numerical Optimization* (2nd ed., Chapter 8: Calculating Derivatives & Finite-Difference Checking). Springer.
- Lynch, K. M., & Park, F. C. (2017). *Modern Robotics: Mechanics, Planning, and Control*. Cambridge University Press. [开源教材主页](https://hades.mech.northwestern.edu/index.php/Modern_Robotics)
