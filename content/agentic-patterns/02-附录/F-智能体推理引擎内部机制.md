# 附录 F · 智能体推理引擎内部机制：执行循环状态机、90 行微内核与轨迹审计

> **学习目标**：彻底剥离第三方智能体框架的黑盒包装，厘清“大模型解码推理引擎”与“宿主确定性执行引擎（Agent Harness）”的本质边界，从零用不到 90 行纯 Python 手写一个完备支持消息历史栈、工具分发表、最大步数熔断、重复死循环指纹拦截、工具异常回传自愈与结构化 Trace 记录的 ReAct 微内核，并将其延伸至具身机器人带强制感知刷新与幂等动作锁的控制闭环中。

> **前置建议**：建议先学习 [00 · 智能体设计模式总纲](../00-导读.md)、[05 · 工具使用](../01-核心章节/05-工具使用.md)、[11 · 目标设定和监控](../01-核心章节/11-目标设定和监控.md) 与 [12 · 异常处理和恢复](../01-核心章节/12-异常处理和恢复.md)，并配合 [03 · 推理与服务化](../../llm-engineering/03-推理与服务化.md) 对比底层模型服务与上层编排循环的分工。

---

## 1. 撕开框架黑盒：究竟什么是“智能体执行引擎”？

### 1.1 概念祛魅：模型解码推理引擎 vs 智能体执行引擎（Harness）

刚踏入智能体工程领域的学习者，最容易被“推理引擎（Inference / Reasoning Engine）”这个词绕晕：为什么做底层系统的工程师聊的是 GPU 显存分页与 KV Cache，而做 Agent 架构的工程师聊的却是状态机、工具路由与熔断器？

因为工业界在同一语境下并存着**上下两层截然不同的引擎**，先把这张对照表刻进脑海，一切框架源码都将变得透明如水：

| 对比维度 | 底层：LLM 解码推理引擎（如 vLLM / TensorRT-LLM） | 上层：智能体执行引擎（Agent Execution Engine / Harness） |
| :--- | :--- | :--- |
| **核心职责** | 根据输入 Token 序列计算注意力权重，按概率采样生成下一串文本 | 维护多轮对话状态栈、校验工具参数与权限、执行外部动作并核验终局 |
| **数学本质** | 自回归条件概率分布采样 $y_t \sim P_\theta(y_t \mid y_{<t}, x)$ | **确定性有限状态自动机（Deterministic State Machine）** |
| **系统权限** | **零外部副作用**（纯张量矩阵乘法，既摸不到磁盘也发不出网络包） | **持有真实系统能力**（读写文件、调数据库、发机械臂运动指令） |
| **典型故障** | 显存溢出（OOM）、首字延迟（TTFT）过高、量化精度退化 | 相同参数死循环、工具异常炸毁主进程、预算耗尽伪装成功、上下文失忆 |

换言之，无论市面上的智能体框架包装了多少花哨的抽象类，剥开外壳后，一个完备智能体系统的本体恒等式永远是：

$$\text{Agent System} = \underbrace{\pi_\theta(a_t \mid c_t)}_{\text{概率策略提案器 (LLM)}} \oplus \underbrace{\mathcal{H}(s_t, a_t, \mathcal{T}, \mathcal{B}, \mathcal{V})}_{\text{确定性宿主执行引擎 (Harness)}}$$

在这个公式里，大模型 $\pi_\theta$ 只是根据当前上下文视图 $c_t$ 提出一个**纯文本动作建议** $a_t$（例如一段想调用某函数的 JSON）；真正决定“格式合不合法、有没有权限调、报了错怎么兜底、跑了多少步该紧急拉闸、最终答案算不算数”的，全部是宿主侧用普通确定性代码编写的执行引擎 $\mathcal{H}$（包含状态栈 $s_t$、工具分发表 $\mathcal{T}$、预算熔断器 $\mathcal{B}$ 与独立外部验收器 $\mathcal{V}$）。

### 1.2 没有确定性微内核保护时，“裸写 `while True`”会怎样崩溃？

不少初学者写第一个 ReAct 智能体时，会随手写出短短五行的裸循环：“把用户问题丢给模型 $\to$ 如果模型返回工具名就 `eval` 执行 $\to$ 把结果塞回列表继续循环 $\to$ 直到模型没调工具就 `break` 返回”。这段玩具代码一上真实业务，立刻会撞上**五大生产级灾难**：

1. **工具异常直接炸毁宿主进程**：大模型偶尔会把要求传入浮点数 `12400.0` 的参数写成字符串 `"USD 12400"`。如果没有异常捕获回传机制，Python 抛出的 `TypeError` 会瞬间击穿整个服务进程；而只要引擎捕获该异常并包装成结构化错误消息 `[TOOL_ERROR] TypeError: ...` 塞回消息栈，模型在下一轮几乎总能看懂报错并自动改成纯数字 `12400.0` 完成**闭环自愈**！
2. **步数耗尽后的“伪装成功”陷阱**：必须设置最大步数上限 `max_steps` 作为保险丝；但**触达 `max_steps` 绝不等于任务完成**！引擎必须显式返回终局状态 `max_steps_exceeded` 供上游兜底或转人工，严禁把最后一轮半成品胡话当作成功答案静默吐出。
3. **轻信模型“自我口头验收”与算术口径错位**：工具调用成功返回数值，绝不自动证明业务逻辑正确！以经典的“核算 4 月（`12400`）与 5 月（`15500`）两张算力账单环比增幅”为例：差额为 `15500 - 12400 = 3100`，相对 4 月基数的环比增长率应为 `3100 / 12400 = 25.0%`；若模型糊里糊涂把 5 月当分母算出 `3100 / 15500 = 20.0%`，计算器工具同样会成功返回 `0.2`！此外，若外部验收器只草率检查“引用账单 ID 列表长度 $\ge 2$”，模型把同一张 4 月账单重复引用两遍 `["B04", "B04"]` 也能蒙混过关。因此，终局必须经外部验收函数 `verifier_fn` 精确核对引用集合等价性 `set(cited) == {"B04", "B05"}` 与计算口径。
4. **粗暴 FIFO 上下文淘汰引发“任务失忆”**：长循环中若仅按固定条数（如只留最近 8 条消息）做先进先出（FIFO）截断，第 0 轮写入的用户硬约束、安全红线和早期已核实的账单证据就会被悄悄挤出窗口。工程上必须将上下文划分为**钉住区（Pinned Goal & Constraints）+ 已核实证据账本（Verified Ledger）+ 近期滑动交互窗（Recent Sliding Window）**。
5. **概率固着死循环（Identical Call Loop）**：当某个查询工具返回空结果或权限拒绝时，温度较低的大模型极易掉进局部概率陷阱，一模一样地连续调用 `fetch_bill(id="B99")` 二十遍，在两分钟内白白烧掉数美元 Token 预算（如 \$3.50）却寸步未进。引擎必须对每次工具调用的名称与规范化参数计算哈希指纹：

$$h_t = \operatorname{SHA256}\bigl(\text{tool\_name} \;\|\; \texttt{":"} \;\|\; \operatorname{CanonicalJSON}(\text{args})\bigr)$$

一旦同一指纹 $h_t$ 累计出现次数触达阈值 $K_{\text{dup}}$（通常设为 `2` 或 `3`），引擎立即强行拦截阻断，拒绝做无意义的重复外部 I/O。

### 1.3 轨迹审计进阶：提议数 vs 尝试数，以及崩溃后的幂等恢复

在生产级可观测性审计中，引擎还必须严格区分两个核心计数器，并守住崩溃恢复底线：

- **提议次数（Proposals） vs 实际外部尝试（Attempts）**：模型每吐出一次动作输出，`proposals` 加 `1`；但如果该工具名根本不存在、JSON 参数未通过 Schema 检查，或被死循环指纹锁提前拦截，它**根本没有触碰外部系统**，此时 `attempts` 绝不增加！只有通过全部前置准入检查、真正派发给外部工具函数执行的调用才计入 `attempts`。分离这两者，才能一针见血地诊断系统到底慢在“模型胡乱提议格式错参数”还是“外部下游接口本身超时”。
- **进程崩溃重启时的幂等键（Idempotency Key）铁律**：假如执行引擎刚刚向外部发出一笔有副作用的写请求（如扣款、创建工单、驱动夹爪闭合），在等待网络回执的半秒钟内宿主进程突然断电重启。恢复后的引擎不知道刚才那一步究竟成功没有——此时**严禁无脑重发写请求**！引擎必须携带该步持久化的唯一幂等键 `cmd_id` 先向目标系统查询实际状态：若目标端已生效则直接补记观测推进下一步，确认未执行才安全补发。

为此，工程级执行引擎在每次发出有副作用的工具调用**之前**，都会先向本地追加写日志（Write-Ahead Log，如 `checkpoint.jsonl`）落盘一条如下所示的预执行检查点记录：

```json
{
  "run_id": "run_20261117_09a3",
  "step": 4,
  "phase": "DISPATCHING_SIDE_EFFECT",
  "idempotency_key": "act-04",
  "tool_name": "place_in_tray",
  "canonical_args_sha256": "81e0dd2f07",
  "proposals_so_far": 5,
  "attempts_so_far": 4,
  "pinned_constraints": ["max_grip_force_n <= 8.0"]
}
```

只要磁盘上存在 `phase == "DISPATCHING_SIDE_EFFECT"` 却尚未配对写入 `OBSERVED` 回执的悬挂记录，重启恢复器就能一眼识别出“第 4 步处于未决悬空态”，第一时间拿 `"act-04"` 去下游对账而非盲目重放！

下表浓缩了同一任务在不同引擎护栏配置下的八种典型状态演化轨迹：

| 运行情景 | 执行引擎内部关键轨迹流转 | 终局状态语义 |
| :--- | :--- | :--- |
| **1. 标准闭环路径** | 检索双账单 $\to$ 提议计算 $\to$ 参数合法执行得 `25.0%` $\to$ 外部验收通过 | `verified_done`（受检完成） |
| **2. 参数类型报错自愈** | 首轮误传字符串 `"USD 12400"` $\to$ 捕获异常回传 `[TOOL_ERROR]` $\to$ 次轮改传 `12400.0` 通过 | `verified_done`（单步自愈收敛） |
| **3. 缺证据强猜 + 有验收** | 未检索账单直接瞎猜 `15%` 声称结束 $\to$ `verifier_fn` 拦截退回重做或拒答 | `verify_rejected`（阻断幻觉交付） |
| **4. 缺证据强猜 + 无验收** | 未检索账单直接瞎猜 `15%` 结束，宿主无验收器直接采信 | **高危漏检事故**（未检绝不等于正确） |
| **5. 选错分母 + 窄验收** | 计算器算出 `3100 / 15500 = 20%` $\to$ 验收器核对基数口径不符打回修正为 `25%` | `verified_done`（外部口径纠偏） |
| **6. 同一错参固着重试** | 连续两次以完全相同参数调用失败接口 $\to$ SHA-256 指纹锁命中直接拉闸 | `loop_aborted`（防空转烧钱） |
| **7. 复杂发散耗尽步数** | 连续 `max_steps` 轮尝试仍未满足验收条件 $\to$ 步数保险丝熔断 | `max_steps_exceeded`（转人工接管） |
| **8. 写操作中断后重启** | 恢复器凭 `cmd_id` 查得下游已落盘 $\to$ 命中幂等账本跳过重发直接续跑 | `verified_done`（零重复副作用） |

### 1.4 上下文三区内存布局：根治长循环 FIFO 淘汰失忆症

在超过十步的长程执行循环中，为什么简单写一句 `messages = messages[-8:]` 会酿成严重安全事故？因为一旦前几轮的试探日志把第 0 轮的系统红线（如 `"最大夹持力不得超过 8.0N"`）和第 1 轮已核实的传感器基线挤出窗口，智能体就会在后半程彻底失忆！

生产级执行引擎将上下文窗口总预算 $L_{\max}$ 严格划分为三个生命周期不同的存储区，并预留解码输出余量 $B_{\text{out}}$：

$$B_{\text{pinned}} + B_{\text{ledger}} + B_{\text{sliding}} + B_{\text{out}} \le L_{\max}$$

- **钉住不可淘汰区（`Pinned Rules`，预算 $B_{\text{pinned}}$）**：存放任务契约、安全红线与工具签名，全程驻留前缀（同时最大化命中底层 KV Cache 缓存！）。
- **已核实证据账本（`Verified Ledger`，预算 $B_{\text{ledger}}$）**：仅提炼追加已经过确定性验证的关键事实摘要（如 `"mug_mass=0.35kg"`），拒绝混入冗长报错堆栈。
- **近期滑动草稿窗（`Recent Sliding Window`，预算 $B_{\text{sliding}}$）**：仅保留最近 $K$ 轮的原始工具试错明细，超限后按 FIFO 自动丢弃旧草稿。

下面这段纯标准库代码直观对比了“朴素 FIFO 截断”与“三区上下文缓冲区”在连续 6 轮循环后的记忆保留表现：

```python
from dataclasses import dataclass, field


@dataclass
class PinnedContextBuffer:
    pinned_rules: list[str]
    max_recent_turns: int = 3
    verified_ledger: list[str] = field(default_factory=list)
    recent_turns: list[str] = field(default_factory=list)

    def record_turn(self, turn_text: str, verified_fact: str | None = None) -> None:
        self.recent_turns.append(turn_text)
        if len(self.recent_turns) > self.max_recent_turns:
            self.recent_turns.pop(0)  # 仅滑动淘汰临时草稿，绝不触碰钉住区与证据账本
        if verified_fact is not None:
            self.verified_ledger.append(verified_fact)

    def render_prompt(self) -> str:
        return (
            "[PINNED]\n" + "\n".join(self.pinned_rules)
            + "\n[LEDGER]\n" + "\n".join(self.verified_ledger)
            + "\n[RECENT]\n" + "\n".join(self.recent_turns)
        )


if __name__ == "__main__":
    naive_fifo: list[str] = ["RULE: 严禁超过最大夹持力 8.0N", "FACT: mug_mass=0.35kg"]
    buf = PinnedContextBuffer(pinned_rules=["RULE: 严禁超过最大夹持力 8.0N"])
    buf.record_turn("Turn 1: 读取质量传感器", verified_fact="FACT: mug_mass=0.35kg")

    for step in range(2, 7):
        msg = f"Turn {step}: 局部轨迹微调日志 #{step}"
        naive_fifo = (naive_fifo + [msg])[-3:]
        buf.record_turn(msg)

    print("朴素 FIFO 是否保留安全红线:", any("8.0N" in m for m in naive_fifo))
    rendered = buf.render_prompt()
    print("分区缓冲区是否保留安全红线与证据:", ("8.0N" in rendered and "0.35kg" in rendered))
    print("当前近期滑动窗条数:", len(buf.recent_turns), "| 最新一条:", buf.recent_turns[-1])
```

运行上述验证片段，终端输出如下：

```text
朴素 FIFO 是否保留安全红线: False
分区缓冲区是否保留安全红线与证据: True
当前近期滑动窗条数: 3 | 最新一条: Turn 6: 局部轨迹微调日志 #6
```

---

## 2. 跨学科心智模型：内核系统调用隔离与前扣带皮层监控

### 2.1 操作系统“用户态 / 内核态（Syscall）”隐喻与认知固着防控

怎样在脑海中一次性把执行引擎的全部职责串成一个无比清晰的画面？最贴切的跨学科双隐喻来自**操作系统内核架构**与**认知神经科学**：

- **工程隐喻：Ring 3 用户态进程与 Ring 0 内核系统调用（System Call）**。请把大语言模型看作一个运行在受限**用户态（Ring 3）**里的不可信应用程序，而你编写的智能体执行引擎就是**操作系统内核（Ring 0）**。用户态程序自己不能直接读写硬盘扇区或操纵网卡，它唯一能做的事情是填好寄存器参数触发一次软中断——即发出一条 `ToolCall` **系统调用请求**。Ring 0 内核收到请求后，绝不会盲目信任用户态传来的指针：内核先做参数边界与权限检查；如果参数非法，内核**绝不会自己蓝屏死机（Kernel Panic）**，而是冷静地往用户态返回错误码 `-EINVAL`（即把 `[TOOL_ERROR]` 写回消息栈），让用户态程序自己根据错误码改好参数再调一次！同时，内核用进程配额（`ulimit`）硬性限制它的最大步数。
- **认知科学隐喻：前额叶固着症（Perseveration）与前扣带皮层（ACC）冲突监控**。在神经心理学经典的威斯康星卡片分类测验（WCST）中，当前额叶执行控制受损时，受试者会表现出顽固的**固着行为**——明明主试已经反复反馈“按颜色分类是错的”，受试者依然机械地一遍遍按颜色摆牌。自回归大模型在上下文被错误先验占满时，同样会陷入高度相似的概率固着陷阱。我们在执行引擎里植入的**规范化指纹死循环拦截器**与**外部验收器**，扮演的正是人脑中**背侧前扣带皮层（dACC）**的元认知冲突监控角色：一旦检测到“相同动作反复撞墙”，立刻注入强冲突阻断信号打破死循环吸引子！

### 2.2 ReAct 执行引擎微内核完整状态流转框图

```text
                       ┌───────────────────────────────┐
                       │  初始化: 钉住任务目标 messages │
                       │  proposals=0, attempts=0      │
                       └───────────────┬───────────────┘
                                       │
                                       ▼
             ┌────────► [检查步数预算: step <= max_steps ?] ──(否: 触达上限)──► [终局: max_steps_exceeded]
             │                         │ (是)
             │                         ▼
             │          [调用策略模型 policy_fn(messages)]  (proposals += 1)
             │                         │
             │            ┌────────────┴────────────┐
             │     (提议 Final 答案)          (提议 Tool 调用)
             │            │                         │
             │            ▼                         ▼
             │   [外部独立验收 verifier_fn]   [计算规范化参数 SHA-256 指纹]
             │     ├─(通过)─► [终局: verified_done] ├─(重复 >= 阈值)─► [终局: loop_aborted]
             │     │                                │ (未重复)
             │     ▼ (不通过)                       ▼
             │   写入 [VERIFY_ERROR]         [校验分发表注册与参数字典结构]
             │     │                           ├─(非法)─► 写入 [TOOL_ERROR] (attempts 不变!)
             │     │                           │
             │     │                           ▼ (合法: attempts += 1)
             │     │                    [try 执行 tools[name](**args)]
             │     │                      ├─(正常返回)─► 记录观测 obs
             │     │                      └─(抛出异常)─► 捕获封装为 [TOOL_ERROR] 自愈观测
             │     │                                │
             └─────┴────────────────────────────────┴──► 追加至 messages 历史栈, 进入 step + 1
```

---

## 3. 纯标准库实战一：不到 90 行从零手写五脏俱全的 ReAct 微内核

### 3.1 89 行完整微内核与双场景自愈/熔断验证

现在，我们抛开一切第三方依赖，**仅用 89 行纯 Python 标准库代码（其中微内核本体仅 69 行，含完整双场景离线验证共 89 行）**，亲手实现一个五脏俱全的工业级智能体执行微内核！请逐行细读它如何优雅集齐六大核心器官：**① 消息历史栈、② 工具分发表、③ 最大步数熔断、④ SHA-256 重复死循环指纹拦截、⑤ 工具异常回传自愈、⑥ 结构化 Trace 与外部独立验收**。

```python
import hashlib, json
from collections import Counter
from dataclasses import dataclass
from typing import Any, Callable


@dataclass(frozen=True)
class StepTrace:
    step: int
    event: str
    detail: str


@dataclass
class LoopResult:
    status: str
    answer: str
    proposals: int
    attempts: int
    trace: list[StepTrace]


def run_react_kernel(
    goal: str,
    policy_fn: Callable[[list[dict[str, str]]], dict[str, Any]],
    tools: dict[str, Callable[..., Any]],
    verifier_fn: Callable[[str, list[dict[str, str]]], tuple[bool, str]] | None = None,
    max_steps: int = 6,
    max_same_call: int = 2,
) -> LoopResult:
    messages: list[dict[str, str]] = [{"role": "user", "content": goal}]
    seen_calls: Counter[str] = Counter()
    trace: list[StepTrace] = []
    proposals = attempts = 0

    for step in range(1, max_steps + 1):
        action = policy_fn(messages)
        proposals += 1
        if action.get("type") == "final":
            ans = str(action.get("content", ""))
            if verifier_fn and not (verdict := verifier_fn(ans, messages))[0]:
                trace.append(StepTrace(step, "VERIFY_REJECT", verdict[1]))
                messages.append({"role": "tool", "content": f"[VERIFY_ERROR] {verdict[1]}"})
                continue
            trace.append(StepTrace(step, "VERIFIED_FINAL", ans))
            return LoopResult("verified_done", ans, proposals, attempts, trace)

        name, args = str(action.get("tool", "")), action.get("args", {})
        fp_raw = f"{name}:{json.dumps(args, sort_keys=True, ensure_ascii=False)}"
        fp = hashlib.sha256(fp_raw.encode("utf-8")).hexdigest()[:10]
        seen_calls[fp] += 1
        if seen_calls[fp] >= max_same_call:
            trace.append(StepTrace(step, "LOOP_ABORT", f"{name} 指纹 {fp} 重复达 {max_same_call} 次"))
            return LoopResult("loop_aborted", "", proposals, attempts, trace)
        if name not in tools or not isinstance(args, dict):
            err = f"[TOOL_ERROR] 未知工具或非法参数字典: {name}"
            trace.append(StepTrace(step, "SCHEMA_REJECT", err))
            messages.append({"role": "tool", "content": err})
            continue

        attempts += 1
        try:
            obs = str(tools[name](**args))
            trace.append(StepTrace(step, "TOOL_OK", f"{name}({args}) -> {obs}"))
        except Exception as exc:
            obs = f"[TOOL_ERROR] {type(exc).__name__}: {exc}"
            trace.append(StepTrace(step, "TOOL_HEAL", f"{name} 异常回传 -> {obs}"))
        messages.extend([{"role": "assistant", "content": fp_raw}, {"role": "tool", "content": obs}])

    trace.append(StepTrace(max_steps, "BUDGET_FUSE", f"触达步数上限 {max_steps}"))
    return LoopResult("max_steps_exceeded", "", proposals, attempts, trace)


if __name__ == "__main__":
    def calc_growth(base: float, curr: float) -> str:
        if not isinstance(base, (int, float)) or not isinstance(curr, (int, float)):
            raise TypeError("base 与 curr 必须为纯数值")
        return f"diff={curr - base:.1f}, pct={(curr - base) / base * 100:.1f}%"

    plan_a = iter([{"type": "tool", "tool": "calc_growth", "args": {"base": "USD 12400", "curr": 15500}},
                   {"type": "tool", "tool": "calc_growth", "args": {"base": 12400.0, "curr": 15500.0}},
                   {"type": "final", "content": "5月较4月增额 3100.0，环比增幅 25.0% [bills:B04,B05]"}])
    ra = run_react_kernel("核算账单增幅", lambda _: next(plan_a), {"calc_growth": calc_growth},
                          verifier_fn=lambda a, _: ("25.0%" in a and "B04,B05" in a, "缺准确增幅或引用"))
    print(f"[场景A 异常自愈] status={ra.status} | proposals={ra.proposals}, attempts={ra.attempts}")
    for t in ra.trace:
        print(f"  step={t.step} [{t.event}] {t.detail}")
    rb = run_react_kernel("死循环测试", lambda _: {"type": "tool", "tool": "calc_growth", "args": {"base": 100, "curr": 120}}, {"calc_growth": calc_growth})
    print(f"[场景B 指纹熔断] status={rb.status} | 最后事件={rb.trace[-1].detail}")
```

运行这段 89 行微内核脚本，终端输出如下：

```text
[场景A 异常自愈] status=verified_done | proposals=3, attempts=2
  step=1 [TOOL_HEAL] calc_growth 异常回传 -> [TOOL_ERROR] TypeError: base 与 curr 必须为纯数值
  step=2 [TOOL_OK] calc_growth({'base': 12400.0, 'curr': 15500.0}) -> diff=3100.0, pct=25.0%
  step=3 [VERIFIED_FINAL] 5月较4月增额 3100.0，环比增幅 25.0% [bills:B04,B05]
[场景B 指纹熔断] status=loop_aborted | 最后事件=calc_growth 指纹 81e0dd2f07 重复达 2 次
```

注意看 `json.dumps(args, sort_keys=True)` 这一处精妙细节：如果模型第一轮传 `{"base": 100, "curr": 120}`，第二轮键顺序颠倒传 `{"curr": 120, "base": 100}`，普通字符串比对会误以为是两次不同调用，而 `sort_keys=True` 规范化序列化后算出的 SHA-256 指纹完全一致（均为 `81e0dd2f07`），瞬间精准识破死循环！

### 3.2 逐层拆解这 89 行微内核的四大架构精妙点

初学者自己动手复刻这段微内核时，请重点体会其中四个以小博大的工程设计决策：

1. **高内聚函数依赖注入（Dependency Injection）**：`run_react_kernel` 不硬编码任何特定大模型 SDK，而是接收纯函数签名 `policy_fn(messages) -> dict`。单元测试时传入 `iter([...])` 确定性动作桩，毫秒级跑完所有异常分支；上线时只需传入 5 行封装好的 OpenAI / Gemini / 本地 vLLM 请求函数，内核一行代码都不用改！
2. **验收器“打回重修”而非“一棒子打死”**：观察 `action.get("type") == "final"` 分支——当 `verifier_fn` 发现最终回答漏掉了账单引用或算错了分母时，引擎并没有直接报错退出，而是将 `[VERIFY_ERROR] ...` 追加进 `messages` 并执行 `continue`！这赋予了智能体在剩余步数预算内自我订正口径的闭环反思能力（衔接 [04 · 反思](../01-核心章节/04-反思.md)）。
3. **准入拦截与运行时异常的精确分界**：当工具名不在分发表 `tools` 中或 `args` 不是字典时，代码在 `attempts += 1` **之前**就执行了 `SCHEMA_REJECT` 并 `continue`；只有合法的调用才会推进 `attempts` 计数并进入 `try ... except` 沙箱。这就保证了监控面板上的 `proposals=3, attempts=2` 账目分毫不差。
4. **重复阈值 `max_same_call` 的场景化设定**：对于纯确定性本地工具（如本例的 `calc_growth` 或代码语法检查），相同输入必定产出相同输出，设 `max_same_call=2` 即可在第 2 次重复时果断拉闸；而若工具本身带有外部最终一致性延迟（如轮询异步构建状态），则应提供专用带退避计时的轮询工具，而非放任模型无节制刷屏。

为方便对照复刻，下表汇总了微内核六大核心器官的代码落点与缺失后果：

| 微内核器官 | 核心数据结构 / 代码机制 | 若缺失该器官将引发的典型线上事故 |
| :--- | :--- | :--- |
| **消息历史栈** | `messages: list[dict[str, str]]` | 多步推理无法承接上一步观测，沦为无记忆单轮问答 |
| **工具分发表** | `tools: dict[str, Callable]` 白名单查表 | 若改用 `eval()` 动态执行模型字符串，直接沦为任意代码执行后门 |
| **最大步数熔断** | `for step in range(1, max_steps + 1)` | 遇到无解任务无限循环，耗尽云端账单配额与并发连接池 |
| **死循环指纹拦截** | `seen_calls[sha256(sort_keys_json)]` | 模型陷入局部概率陷阱，连续几十次用同一错参空转撞墙 |
| **异常回传自愈** | `except Exception -> [TOOL_ERROR]` | 单次格式微瑕触发未捕获异常，直接杀死宿主服务进程 |
| **结构化 Trace 与验收** | `StepTrace` + `verifier_fn` 独立把关 | 无法区分提议与执行耗时，模型口头谎报“已完成”即蒙混过关 |

---

## 4. 具身智能深度融合：带强制感知刷新与幂等锁的物理执行循环

### 4.1 当执行引擎接管机械臂：物理世界打破了哪三条软件默认假设？

把上面手写的数字 ReAct 微内核直接搬到桌面六轴机械臂的高层任务与动作规划（TAMP）中时，你会发现物理定律无情地击碎了纯软件智能体的三条隐含假设：

1. **静态世界假设失效 $\to$ 必须引入“动作后强制感知刷新（`scene_fresh`）”不变量**：在软件代码里，你第 1 步读取了配置文件内容，只要自己不改，第 3 步它通常还在原处；但在物理桌面上，夹爪每一次伸过去触碰带油污的陶瓷杯，哪怕没抓起来，指尖的擦碰也会把杯子撞偏 `4.2 cm`！如果执行引擎允许模型直接拿旧坐标原地再抓一次，必然抓空甚至撞翻杯子。因此，具身执行引擎必须在状态机中硬编码一条铁律：**任何改变物理世界状态的动作执行后，自动将 `scene_fresh` 置为 `False`；在重新调用 `perceive_scene` 刷新视觉与力觉观测之前，拒绝放行下一个物理动作！**
2. **开环成功幻觉 $\to$ 腕部力矩闭环校验防“空爪盲放”**：电机走完了预设关节轨迹，只说明夹爪合拢了，绝不说明杯子真的在夹爪里！引擎底层原语必须结合腕部六维力/力矩传感器或指尖触觉阈值（例如负载力 $F_z < 1.5\,\text{N}$ 立即判定为 `GRASP_SLIPPED` 滑落异常），抛出结构化物理异常迫使高层策略重新感知新位姿并切换抓取构型（如从易打滑的侧捏 `side_pinch` 切换为稳固的杯口顶抓 `top_rim`），绝不拿着空夹爪傻乎乎往目标托盘里“放空气”！
3. **无线链路抖动 $\to$ 物理动作幂等账本（`executed_cmd_ids`）**：高层规划模型常部署在局域网边缘工作站上，通过无线网络向机载控制器下发动作原语。若 `place_in_tray(cmd_id="act-04")` 已经让机械臂把杯子放进了托盘，仅回执包在 Wi-Fi 上丢了，宿主重询时引擎凭 `cmd_id` 命中已执行账本直接返回上次物理结果，避免机械臂对着已放好的瓷杯二次下压造成碎裂事故。

叠加这三道物理安全不变量后，具身智能体执行引擎的闭环状态机如下所示：

```text
   ┌───────────────────────────┐
   │  [初始态] scene_fresh=False │
   └─────────────┬─────────────┘
                 │ (若未感知直接调 pick ──► 硬拦截 STALE_OBSERVATION!)
                 ▼
   ┌───────────────────────────┐
   │ 1. perceive_scene()       │ ◄─── 滑落或状态改变后必须回到此步重采样三维位姿!
   │    置位 scene_fresh=True   │
   └─────────────┬─────────────┘
                 │
                 ▼
   ┌───────────────────────────┐
   │ 2. 幂等账本核查 (cmd_id)   │ ──(若已登记)──► 直接返回历史结果 [IDEMPOTENT_HIT]
   └─────────────┬─────────────┘
                 │ (首次执行: 立即置 scene_fresh=False)
                 ▼
   ┌───────────────────────────┐
   │ 3. 物理原语执行 + 力觉闭环  │
   │    ├─ 腕力 Fz < 1.5N ─────┼──► 抛出 GRASP_SLIPPED (阻断后续空爪盲放!)
   │    └─ 腕力正常且到位 ─────┼──► 置 holding_mug=True, 解锁 place_in_tray
   └───────────────────────────┘
```

### 4.2 纯标准库实战二：具身桌面抓取循环（感知刷新锁 + 滑落自愈 + 幂等重放）

下面这段可直接运行的纯标准库仿真脚本，完整重现了具身执行引擎如何在一次包含“未看先抓拦截、油污打滑位移、重感知切换顶抓、无线超时幂等重放”的复杂桌面操作中稳如磐石地达成物理验收：

```python
from dataclasses import dataclass, field


@dataclass
class TabletopWorld:
    mug_xy: tuple[float, float] = (0.32, -0.14)
    holding_mug: bool = False
    mug_in_tray: bool = False
    scene_fresh: bool = False
    slip_once: bool = True
    executed_cmd_ids: dict[str, str] = field(default_factory=dict)

    def perceive_scene(self) -> dict[str, object]:
        self.scene_fresh = True
        return {"mug_xy": self.mug_xy, "holding_mug": self.holding_mug, "mug_in_tray": self.mug_in_tray}

    def pick_mug(self, cmd_id: str, x: float, y: float, grasp_mode: str) -> str:
        if cmd_id in self.executed_cmd_ids:
            return f"[IDEMPOTENT_HIT] 幂等重放命中 {cmd_id}: {self.executed_cmd_ids[cmd_id]}"
        if not self.scene_fresh:
            raise RuntimeError("STALE_OBSERVATION: 物理状态变更后未执行 perceive_scene 刷新坐标")
        self.scene_fresh = False
        dist = ((x - self.mug_xy[0]) ** 2 + (y - self.mug_xy[1]) ** 2) ** 0.5
        if dist > 0.02:
            raise ValueError(f"POSE_MISMATCH: 目标 ({x:.2f},{y:.2f}) 偏离真实杯位 {self.mug_xy}")
        if self.slip_once and grasp_mode == "side_pinch":
            self.slip_once = False
            self.mug_xy = (0.35, -0.11)  # 杯柄油污滑落，杯子在桌面发生 4.2cm 位移！
            res = "GRASP_SLIPPED: 腕部力矩跌落至 0.2N (<1.5N)，杯体滑落并发生位移"
            self.executed_cmd_ids[cmd_id] = res
            raise RuntimeError(res)
        self.holding_mug = True
        res = f"PICK_OK: 模式={grasp_mode}, 夹持力=6.8N"
        self.executed_cmd_ids[cmd_id] = res
        return res

    def place_in_tray(self, cmd_id: str) -> str:
        if cmd_id in self.executed_cmd_ids:
            return f"[IDEMPOTENT_HIT] 幂等重放命中 {cmd_id}: {self.executed_cmd_ids[cmd_id]}"
        if not self.holding_mug:
            raise RuntimeError("EMPTY_GRIPPER: 夹爪为空，严禁向目标托盘执行盲放")
        self.holding_mug = False
        self.mug_in_tray = True
        self.scene_fresh = False
        res = "PLACE_OK: 陶瓷杯已平稳落入目标托盘 (0.45, 0.20)"
        self.executed_cmd_ids[cmd_id] = res
        return res


def run_embodied_engine_demo() -> None:
    world = TabletopWorld()
    # 模拟真实具身执行序列：1.盲抓被拒 -> 2.感知锚定 -> 3.侧抓滑落位移 -> 4.重感知新位姿 -> 5.顶抓成功 -> 6.放置及超时幂等重放
    plan_steps = [
        ("pick_mug", {"cmd_id": "act-01", "x": 0.32, "y": -0.14, "grasp_mode": "side_pinch"}),
        ("perceive_scene", {}),
        ("pick_mug", {"cmd_id": "act-02", "x": 0.32, "y": -0.14, "grasp_mode": "side_pinch"}),
        ("perceive_scene", {}),
        ("pick_mug", {"cmd_id": "act-03", "x": 0.35, "y": -0.11, "grasp_mode": "top_rim"}),
        ("place_in_tray", {"cmd_id": "act-04"}),
        ("place_in_tray", {"cmd_id": "act-04"}),  # 模拟无线链路丢包后宿主带相同 cmd_id 安全重询
    ]

    for idx, (tool_name, kwargs) in enumerate(plan_steps, start=1):
        fn = getattr(world, tool_name)
        try:
            out = fn(**kwargs)
            print(f"[Step {idx:02d}] {tool_name} -> OK | {out}")
        except Exception as exc:
            print(f"[Step {idx:02d}] {tool_name} -> INTERCEPT | {exc}")

    assert world.mug_in_tray and not world.holding_mug
    print(f"[外部物理验收] mug_in_tray={world.mug_in_tray} | 幂等账本记录数={len(world.executed_cmd_ids)}")


if __name__ == "__main__":
    run_embodied_engine_demo()
```

运行上述脚本，精确输出如下：

```text
[Step 01] pick_mug -> INTERCEPT | STALE_OBSERVATION: 物理状态变更后未执行 perceive_scene 刷新坐标
[Step 02] perceive_scene -> OK | {'mug_xy': (0.32, -0.14), 'holding_mug': False, 'mug_in_tray': False}
[Step 03] pick_mug -> INTERCEPT | GRASP_SLIPPED: 腕部力矩跌落至 0.2N (<1.5N)，杯体滑落并发生位移
[Step 04] perceive_scene -> OK | {'mug_xy': (0.35, -0.11), 'holding_mug': False, 'mug_in_tray': False}
[Step 05] pick_mug -> OK | PICK_OK: 模式=top_rim, 夹持力=6.8N
[Step 06] place_in_tray -> OK | PLACE_OK: 陶瓷杯已平稳落入目标托盘 (0.45, 0.20)
[Step 07] place_in_tray -> OK | [IDEMPOTENT_HIT] 幂等重放命中 act-04: PLACE_OK: 陶瓷杯已平稳落入目标托盘 (0.45, 0.20)
[外部物理验收] mug_in_tray=True | 幂等账本记录数=3
```

---

## 5. 具身连接点：从本章通往机器人技术栈

理解了智能体执行引擎微内核后，你就打通了连接高层大模型与底层机器人中间件的核心桥梁：

- **从 Python ReAct 循环到 ROS 2 Action Server 与行为树（BehaviorTree.CPP）**：本章手写的带抢占、进度 Trace 与终局验收状态机，在工业级机器人中间件中直接对应 ROS 2 Action 的 `Goal -> Feedback -> Result/Cancel` 状态协议以及行为树中的 `Fallback` / `RetryUntilSuccessful` 控制节点，详见 [ROS 2、DDS 通信与控制系统](../../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md)。
- **高层慢速推理引擎与底层高频 VLA 动作块协同**：当本章的慢速任务引擎（`0.5–2 Hz`）选定子技能 `pick_mug(mode="top_rim")` 后，底层如何交由 `50 Hz` 视觉-语言-动作大模型输出平滑连续关节轨迹，详见 [模仿学习：ACT 与 Diffusion Policy](../../embodied-core/14-Visuomotor-Imitation-ACT-and-Diffusion.md) 与 [VLA 基础模型：$\pi_0$ 与 OpenVLA](../../embodied-core/15-VLA-Foundation-Models-OpenVLA-Pi0-RTC.md)。
- **长程状态持久化、MCP 会话工程与上下文前缀优化**：如何在百步级长任务中压缩历史观测并跨进程恢复检查点，详见 [01 · 上下文工程](../05-专题扩展/01-上下文工程.md)、[06 · MCP 通信与状态工程](../05-专题扩展/06-MCP通信与状态工程.md) 与 [结构化输出与对话状态](../../llm-engineering/13-结构化输出与对话状态.md)。
- **从阅读内核走向亲手闯关实战**：下一篇 [附录 G · 编码与具身智能体实战闯关](./G-编码智能体.md) 将直接基于本章微内核架构，带你完成从单步受检提取到桌面机械臂故障重规划的四阶实战训练营！

---

## 6. 常见误区

- **把智能体框架当成“拥有神秘智能的黑盒魔法”**：不敢阅读或定制底层循环，遇到死循环或异常吞没时束手无策；实际上任何可靠的 Agent 运行时核心都是不到百行的确定性状态机。
- **不捕获工具异常或相反地“静默吞掉异常返回空字符串”**：不捕获会导致宿主崩溃，而 `except: return ""` 会让模型误以为工具执行成功只是没数据；正确做法是将异常类型与精简原因格式化为 `[TOOL_ERROR]` 明确回传消息栈。
- **把触达 `max_steps` 轮数上限当成正常结束返回**：轮数熔断代表“预算耗尽仍未收敛”，必须标记为失败/挂起状态（`max_steps_exceeded`），绝不能伪装成已验证结果交付下游。
- **计算重复调用指纹时直接哈希原始 JSON 字符串而不做键排序**：导致 `{"a": 1, "b": 2}` 与 `{"b": 2, "a": 1}` 算出不同哈希，使死循环拦截器被轻易绕过。
- **具身场景下允许连续执行多个开环物理动作而不刷新传感器状态**：一旦前一步产生微小碰撞或打滑位移，后续所有基于旧坐标的动作都会发生连锁物理偏差。

---

## 小结

- 智能体执行引擎（Harness）是宿主侧管理消息历史、工具路由、权限准入、预算熔断与终局核验的**确定性内核**，与底层负责 Token 采样的大模型解码引擎严格解耦。
- 一个五脏俱全的 ReAct 微内核只需不到 90 行纯 Python 即可构建，其六大支柱为：**消息历史栈、工具分发表、`max_steps` 熔断器、规范化 SHA-256 重复指纹锁、异常转 `[TOOL_ERROR]` 观测自愈、结构化 `StepTrace` 与外部 `verifier_fn` 验收**。
- 生产级轨迹审计必须分离“模型提议数（Proposals）”与“外部实际尝试数（Attempts）”，防止粗暴 FIFO 淘汰抹除钉住的任务边界，并用幂等键守护崩溃恢复。
- 迁移至具身机器人时，执行引擎必须额外强制执行“动作后感知刷新（`scene_fresh`）”“力/触觉闭环防空放”与“无线指令幂等去重”三项物理安全不变量。

---

## 练习与参考答案

1. **进程崩溃后的幂等恢复决策：智能体执行引擎向机械臂控制器发出了有物理副作用的动作请求 `actuate_valve(cmd_id="v-102", open_deg=45)`，但在等待回执期间宿主进程意外断电重启。重启后的恢复程序不确定阀门是否已经拧开，下一步应当怎么做？**
   - **参考答案**：严禁直接重发 `actuate_valve` 动作请求（否则若阀门采用增量控制或正在运动，重复执行可能导致过拧损坏）。恢复程序必须先携带唯一持久化幂等键 `cmd_id="v-102"` 查询控制器执行账本或调用只读传感器工具读取当前阀门真实角度：若确认已执行到位，则直接将该结果补写入消息历史栈继续下一步；仅在确认控制器从未收到该指令且现场状态安全时才允许补发。
2. **工具返回成功与业务口径核验辨析：在核算 4 月（`12400`）与 5 月（`15500`）算力账单增长率时，模型调用计算器 `divide(3100, 15500)` 成功拿到了返回值 `0.2` 并回答“环比增长 20%”。工具调用零报错能证明最终答案正确吗？外部验收器还应堵住什么引用漏洞？**
   - **参考答案**：不能！计算器只保证纯算术 `3100 / 15500 == 0.2` 无误，不负责审查业务环比基数应当取 4 月账单（`3100 / 12400 = 25.0%`）。此外，外部验收器在核查证据引用时不能只检查 `len(cited_ids) >= 2`，否则模型传入重复引用 `["B04", "B04"]` 也能漏过检查；必须核验去重集合相等 `set(cited_ids) == {"B04", "B05"}` 且正文声明数值与核定口径一致。
3. **近似参数振荡死循环（Oscillation Loop）升级防护：第 3 节微内核使用精确键值规范化哈希拦截完全相同的重复调用。假如在机器人抓取任务中，模型第 1 步调 `pick(x=0.30001)` 失败，第 2 步微调为 `pick(x=0.30002)`，第 3 步又调 `pick(x=0.30001)`，精确哈希锁会遇到什么挑战？应如何改进？**
   - **参考答案**：由于浮点数末位存在毫米以下的无意义微差，精确文本序列化会产生不同哈希，使模型在 `0.30001` 与 `0.30002` 之间反复振荡消耗步数并让夹爪连续撞击同一桌面位置。改进方法是在生成连续物理参数指纹前先按物理有效分辨率做**网格量化分桶（Quantization / Rounding）**——例如对空间坐标统一 `round(val, 2)`（按 `1 cm` 网格对齐）后再计算规范化哈希，即可精准捕获原地微幅抖动死循环。
4. **提议数与尝试数分离监控诊断：某线上智能体大盘报警显示，过去一小时平均每单任务 `proposals = 5.8`，而 `attempts = 1.1`，最终完成率正常但端到端延迟翻了三倍。请根据这两个指标定位瓶颈根源。**
   - **参考答案**：`proposals` 远高于 `attempts` 说明绝大多数轮次在进入外部工具执行前就被宿主引擎的 `SCHEMA_REJECT`（工具名拼错或参数 JSON 结构/类型不匹配）拦截打回了，外部下游接口本身（平均仅执行 `1.1` 次即成功）非常健康。根因在于工具文档描述不清、参数 Schema 过于晦涩或模型结构化输出退化；应当优化工具签名注释并开启底层解码器的结构化约束解码（Guided Decoding）。

---

## 参考与来源

- Shunyu Yao et al., *ReAct: Synergizing Reasoning and Acting in Language Models*, ICLR (2023)
- Anthropic Engineering, *Building Effective Agents — The Augmented LLM & Agentic Loop Architecture*
- Antonio Gulli, *Agentic Design Patterns* — Chapter 5 (Tool Use), Chapter 11 (Goal Setting & Monitoring) & Chapter 12 (Exception Handling)
- Matthew M. Botvinick et al., *Conflict Monitoring and Cognitive Control*, Psychological Review (2001，前扣带皮层冲突监控理论基础)
- 站内关联阅读：[05 · 工具使用](../01-核心章节/05-工具使用.md) · [03 · 推理与服务化](../../llm-engineering/03-推理与服务化.md) · [附录 G · 编码与具身智能体实战闯关](./G-编码智能体.md)
