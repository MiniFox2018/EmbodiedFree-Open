# 附录 B · 智能体人机界面与环境交互：从流式可观测性到机器人地面站契约

> **学习目标**：从零掌握生产级智能体人机交互系统的四大工程契约——结构化流式进度可观测性、绑定观测快照的计划预览确认、带世代栅栏（`epoch`）的中途暂停与目标热修改、以及基于事件溯源哈希链的事后确定性轨迹回放审计；并将整套交互状态机深度延伸至具身智能机器人地面站（Operator Console）的多频遥测看门狗、幽灵轨迹预览与零速重力悬停控制契约。

> **前置建议**：建议先学习 [05 · 工具使用](../01-核心章节/05-工具使用.md)、[12 · 异常处理和恢复](../01-核心章节/12-异常处理和恢复.md) 与 [13 · 人机协同](../01-核心章节/13-人机协同.md)；关于底层动作表示与前端契约细节，可结合 [03 · 交互与动作空间](../05-专题扩展/03-交互与动作空间.md) 及 [18 · 模型演示界面与交互合同](../../llm-engineering/18-模型演示界面与交互合同.md) 对照阅读。

---

## 1. 走出“聊天框迷信”：为什么纯文本气泡撑不起生产级智能体？

### 1.1 当多步自治智能体被塞进传统聊天窗口：四类典型交互事故

许多初学者第一次把 `Agent = LLM + Context + Tools + Harness` 部署上线时，往往直接复用单轮问答时代的纯文本聊天框（Chat Bubble UI）：左边一个输入框，右边一列滚动的对话气泡。只要智能体开始执行耗时数十秒、跨越多个外部系统或物理执行器的真实任务，这种“把长程状态机硬塞进无状态文本流”的做法就会迅速引发四类交互事故：

1. **进度黑盒与刷新重发事故（Opaque Spin & Retry Storm）**：智能体在后台连续调用了 6 次检索与代码验证工具，耗时 35 秒，前端却只有一个单调旋转的加载图标。用户无法分辨系统是在正常推进还是已经死锁卡死，焦虑之下刷新网页并再次点击提交，瞬间触发非幂等工具的重复扣款或双倍外部写操作。
2. **先斩后奏与过期快照盲拍（Stale Observation & Blind Commit）**：缺乏事前“计划预览确认（Plan Preview）”，模型误解一句模糊口令便直接批量修改生产记录；或者虽然弹出了确认框，但在用户阅读的 20 秒内，底层网页 DOM 弹窗、数据库行版本或实验台物体位置已经发生改变，旧批准照常落槌，酿成典型的检查时与使用时竞态（TOCTOU）误伤。
3. **中途抢话引发幽灵串音（Barge-in Ghost Chunks）**：智能体正在流式播报语音或执行第 2 步搬运任务，用户突然喊停并修改目的地。由于后端异步流与工具工作协程未绑定单调递增的世代号（`epoch`），界面在回应新目标的同时，仍不断冒出上一轮任务的残余文本块甚至迟到的旧工具副作用。
4. **事后黑盒死无对证（Unreplayable Post-Mortem）**：线上某次任务把客户工单改坏或令机械臂撞翻烧杯，排障时翻看数据库，只剩下一句冷冰冰的最终回复 `"已为您处理完毕"`，既没有当时每一步看到的环境观测快照，也没有工具入参、耗时水位与人工干预记录，根本无法做离线复盘与责任界定。

### 1.2 环境交互的第一铁律：动作提议不等于状态生效，独立回读才算验收

在人机界面与外部环境交互中，宿主 `Harness` 必须死守一条铁律：**模型吐出动作指令（Action Proposal） $\neq$ 工具接口返回 `200 OK` $\neq$ 外部环境真实达成目标状态（Verified World Effect）**。

无论是操作浏览器表单、编辑本地代码仓库、实时语音对话，还是驱动六自由度机械臂，任何一步交互都必须走完 **“采样新鲜观测 $\to$ 生成动作提议 $\to$ 校验前置版本与权限 $\to$ 幂等执行 $\to$ 独立回读验真”** 的完整闭环：

| 交互场景 | 动作前必须采样的观测锚点 | 智能体产出的候选动作提议 | 宿主 Harness 独立回读验收证据 |
| :--- | :--- | :--- | :--- |
| **Web / GUI 自动化** | 可访问性树（AXTree）、DOM 快照版本号 `dom_rev` | 填写字段、按语义选择器点击提交按钮 | 重新查询后端业务记录 ID 或核对确认页状态字段 |
| **实时语音与多模态流** | 实时语音转写流、当前话轮世代号 `epoch`、播放队列水位 | 增量语音帧合成播报、挂起追问、清空缓冲 | 确认有效音频帧播放完毕，且全程零旧世代串音残留 |
| **代码与文件系统工作区** | 文件路径、修改前内容 SHA-256 摘要、语法树结构 | 结构化补丁编辑（Patch）、触发测试套件 | 回读磁盘文件哈希变更，且静态检查与单元测试退出码为 `0` |
| **物理具身机器人操控** | 深度点云帧序列号、关节角（`_rad`）、腕部六维力（`_n`） | 末端位姿轨迹块、夹爪闭合力限幅指令 | 力觉与手眼相机联合确认夹持稳固，且全程未越出安全包络 |

### 1.3 智能体交互全生命周期状态机与世代栅栏（`Epoch` Fencing）

为了彻底消灭异步竞态与状态错乱，不能把交互历史当作一维字符串数组，而必须由宿主程序显式维护带**世代栅栏（`epoch`）**的确定性有限状态机（FSM）：

```text
                       用户输入目标 (epoch += 1)
[IDLE] -------------------------------------------------------> [PLANNING]
  ^                                                                 |
  | 主动取消 / 超限终止                                  生成结构化执行蓝图 + 绑定观测指纹
  |                                                                 v
  |              观测快照已过期 (拒绝旧批准并自动重刷预览)   +----------------------+
  |         +--------------------------------------------- |   PREVIEW_CONFIRM    |
  |         |                                              | (展示步骤/成本/Diff) |
  |         v                                              +----------+-----------+
  |    [REPLANNING] <---- 携带已核验事实账本与新目标 ----+            |
  |         |             (epoch += 1, 丢弃未执行旧步骤) |   用户确认且快照指纹一致
  |         +-------------------> [PREVIEW_CONFIRM]      |            v
  |                                                      | +----------------------+
  |    用户中途按下暂停并热改目标 (Pause & Retarget) ------+-| EXECUTING_STREAMING  |
  |    (物理端切零速安全悬停, 撤回在途异步流)                | (推送强类型进度事件) |
  |                                                        +----------+-----------+
  |                                                                   | 单步或全链执行完毕
  |                                                                   v
  |    回读验真全部达标 + 封装哈希链审计账本               +----------------------+
  +--- [COMPLETED_AUDITED] <------------------------------ |  VERIFYING_EFFECTS   |
                                                           | (独立传感器/接口回读)|
                                                           +----------------------+
```

这张状态机通过四条刚性数学与协议不变量，锁死了所有人机协同与环境交互边界：

1. **单调世代栅栏（Monotonic Epoch Fencing）**：每当开启新任务、用户中途打断（Barge-in）或暂停热改目标时，会话世代号严格单调递增 $e_{k+1} = e_k + 1$。一切后台模型流式 Token、语音分片与异步工具回调都必须携带创建时的 `frame_epoch`；消费端一旦发现 `frame_epoch != current_epoch`，立即静默丢弃并记入审计计数器，绝不渲染上屏或触发后续动作。
2. **计划预览的快照哈希锁（Snapshot-Bound Approval）**：进入 `PREVIEW_CONFIRM` 时，系统对候选步骤序列 $\mathcal{P}$ 与当前环境观测版本号 $v_{\text{obs}}$ 联合计算密码学摘要 $d_{\text{plan}} = H(\mathcal{P} \parallel v_{\text{obs}})$。用户点击“批准执行”的那一刻，后端重算实时环境摘要，唯有满足 $H(\mathcal{P} \parallel v_{\text{live}}) == d_{\text{plan}}$ 方可放行，从根源阻断“看的是旧画面、改的是新现场”。
3. **已提交事实与待办队列分离（Committed Facts vs Pending Queue）**：中途暂停修改目标时，决不能粗暴清空整个会话记忆——第 1 步已经真实发生的环境改变（如已创建的草稿单、夹爪已抓起的试剂瓶）必须保留在受信任账本 `committed_facts` 中，仅作废尚未执行的 `pending_plan`，将“当前真实状态 + 新目标”交给重规划器平滑衔接。
4. **超时存疑禁止盲重（Timeout as Unknown Effect）**：外部写接口或控制指令发生通信超时，状态不得直接跳回重试，而必须转入 `UNKNOWN_EFFECT` 分支：先通过只读接口或传感器回读目标状态，确认未生效后再凭原幂等键（`idempotency_key`）安全补偿。

---

## 2. 跨学科心智模型：态势感知三层级、双鸿沟理论与航空玻璃座舱

为什么有些智能体控制台让操作员井井有条地同时监管十几个复杂任务，而另一些界面却让人手忙脚乱、频频误操作？认知人因工程（Cognitive Human Factors）给出了极其精准的理论标尺。

### 2.1 Endsley 态势感知（Situation Awareness）三层级与渐进式披露

航空与复杂系统人因学家 Mica Endsley 将人类监管自主系统时的**态势感知（SA）**严格划分为递进的三个认知层级：

- **第一层 · 要素感知（Level 1: Perception）**：“智能体此刻处于什么状态？正在调哪个工具？已经消耗了多少秒与多少美元预算（如 \$0.12 / \$1.00）？”——解决“看得见”的问题。
- **第二层 · 态势理解（Level 2: Comprehension）**：“它为什么要调用这个工具？前一步验收通过了吗？当前误差离目标还有多远？”——解决“看得懂因果”的问题。
- **第三层 · 未来投射（Level 3: Projection）**：“按照当前计划再走两步，即将修改哪张生产表或挥向哪个物理坐标？预计 5 秒后是否需要我介入审批？”——解决“预判下一步风险”的问题。

许多开发者误以为“可观测性就是把后台几万行原始 JSON 日志一股脑滚屏打印给用户”。从认知负荷理论看，人类视觉工作记忆带宽极窄，原始日志洪流造成的**信息过载（Information Overload）**与纯转圈图标造成的**信息饥饿（Information Starvation）**同样致命——两者都会让操作员的有效态势感知骤降为零！

正确的界面架构遵循**三层渐进式披露（Progressive Disclosure）**：

1. **顶层态势条（HUD Glance，耗时 `< 0.5 s`）**：固定展示当前状态徽章（如 `EXECUTING · 第 2/4 步`）、预算进度条、环境新鲜度指示灯与一键 `[暂停 / 接管]` 按钮。
2. **中层结构化任务时间轴（Step Cards，耗时 `2~5 s`）**：将内部推理提炼为单行可读意图摘要，配以结构化的计划预览卡片、修改前后字段对比（Diff）及每步独立验真对勾。
3. **底层全量调试抽屉（Trace Drawer，按需展开）**：仅供排障与审计时点开，完整展示原始模型输入输出、工具 JSON 入参回执、延迟瀑布图与哈希校验值。

### 2.2 诺曼“执行—评估双鸿沟”与自动化惊奇（Automation Surprise）

认知科学家唐·诺曼（Don Norman）在《设计心理学》中指出，人与智能系统的每一次摩擦都源于两道鸿沟：

- **执行鸿沟（Gulf of Execution）**：用户心里想的是“把放置位置往右挪避开水渍”，界面却只提供“终止整个任务重头再来”或干巴巴的文本框，缺乏低摩擦的结构化干预手柄。
- **评估鸿沟（Gulf of Evaluation）**：智能体运行结束后只打印一句“操作成功”，用户却无法一眼核实外部世界究竟改了哪几行数据、改得对不对。

当这两道鸿沟叠加在一起，就会触发民航事故调查中最警惕的**自动化惊奇（Automation Surprise）**——操作员看着突然异动的系统脱口而出：*“它现在在干什么？它怎么突然跳到这一步去了？！”* 消除自动化惊奇的唯一良方，正是在状态跃迁前给出清晰的**意图预告（Plan Preview）**，并在跃迁后给出独立的**状态回读证据（Verification Receipt）**。

### 2.3 工程隐喻：现代客机玻璃座舱（Glass Cockpit）与黑匣子记录仪

设计智能体交互控制台时，不妨在脑海中对照一架现代民航客机的驾驶舱：

- **主飞行显示器（PFD）与发动机指示系统** 对应 **流式进度与预算健康遥测流**，实时跳动空速、高度与传感器有效标志；
- **飞行管理计算机（FMC）上的白色虚线待确认航路** 对应 **计划预览确认契约**——飞行员修改航点后，屏幕先画出虚线供核对净空，按下 `EXEC` 实体键后虚线才变成品红色激活航路；
- **遮光板上的高度/航向选择旋钮（MCP）** 对应 **中途暂停与目标热修改契约**——遇到乱流无需关停自动驾驶重新起飞，拧动旋钮即可在保持平飞安全姿态的同时热更新目标高度；
- **机尾橙色黑匣子（飞行数据记录仪 FDR + 舱音记录仪 CVR）** 对应 **不可篡改的事后轨迹回放账本**——一旦发生特情，调查员无需把真飞机再往山上撞一次，凭黑匣子逐帧确定性回放即可还原每一个开关动作与传感器读数。

---

## 3. 四大核心交互工程契约从零拆解

### 3.1 流式进度可观测性契约：用强类型事件信封取代裸文本流

如果后端向前端推送的只是一串未分层的裸字符串，前端就不得不写脆弱的正则表达式去猜“哪段是思考草稿、哪段是工具调用、哪段是最终正文”。工程级智能体界面在服务端事件流（SSE 或 WebSocket）上统一采用**强类型事件信封（Typed Event Envelope）**：

```json
{
  "trace_id": "tr_20261117_lab_09",
  "seq_id": 14,
  "epoch": 2,
  "timestamp_ms": 1794914402150,
  "event_kind": "tool_verified",
  "budget_snapshot": {
    "step_curr": 1,
    "step_max": 5,
    "cost_usd": 0.018,
    "elapsed_ms": 1420
  },
  "payload": {
    "step_id": "s1_pick_beaker",
    "tool_name": "grasp_object",
    "status": "VERIFIED_OK",
    "evidence": {"wrist_force_n": 4.6, "camera_in_gripper": true}
  }
}
```

一套完备的前后端交互协议通常只需收敛定义 **7 种正交事件类型**：

1. `plan_preview`：推送待确认的结构化步骤列表、风险等级、预计开销与环境快照指纹 `digest`；
2. `state_changed`：显式广播状态机跃迁（如 `PREVIEW_CONFIRM -> EXECUTING`），驱动前端切换按钮可用态；
3. `step_started` / `step_verified`：成对标记单个工具或动作原语的启动与独立回读验收结果，支撑前端渲染步骤进度卡片；
4. `token_delta`：仅承载面向用户阅读的回复正文增量，严禁混入内部工具 JSON 源码；
5. `clarification_requested`：当参数缺失时下发有限单选/多选枚举卡片与安全默认值，限制最大追问轮数（如 $\le 2$ 轮）防澄清死循环；
6. `interrupt_ack`：确认后端已收到暂停/打断信号、已升格至新 `epoch` 并冻结未执行副作用；
7. `error_diagnostic`：区分“可自动重试瞬态故障”、“需人工介入歧义”与“安全红线硬熔断”，拒绝笼统返回 `500 Internal Error`。

### 3.2 计划预览确认契约（Plan Preview & Diff Confirmation）

何时应该跳过预览直接执行，何时必须强制弹出计划预览卡？我们在 [13 · 人机协同](../01-核心章节/13-人机协同.md) 二维风险门禁的基础上，给出界面层的明确判据：

- **免预览直通（Silent Read-Only）**：纯只读检索、本地沙箱草稿计算且预估开销低于阈值（如低于 \$0.02、耗时 `< 3 s`），直接流式展示小号步骤徽章即可，避免无意义打断。
- **强制计划预览（Mandatory Plan Preview）**：凡满足**“包含外部写操作 / 物理执行器移动”、“预计长耗时高成本（如多步深度研究）”或“目标存在多解歧义”**任一条件，状态机必须先停靠在 `PREVIEW_CONFIRM`。

一张合格的计划预览卡片绝不能只印一句 `"即将执行您的请求，是否继续？"`，而必须结构化呈现四要素：**有序步骤清单**、**修改前后关键参数 Diff（如目标路径、收件人、移动坐标）**、**不可逆等级标识**以及**绑定的环境快照版本号**。允许用户在预览卡上直接勾选跳过某一步或微调某个参数（Inline Edit），再点击确认并重新生成绑定指纹，能极大缩短诺曼“执行鸿沟”。

### 3.3 中途暂停、抢话打断与目标热修改契约（Pause, Barge-in & Retargeting）

当智能体已经跑到第 $k$ 步（共 $N$ 步），用户突然点击 `[暂停修改目标]` 或直接开口插话（Barge-in）：“别放 A 架了，改放到 B 架消毒区！”此时宿主要在百毫秒内完成四步原子交接：

1. **抢占与世代升格**：立即令 `epoch += 1`，向当前活跃的模型推理流与可取消工具协程发送协作式取消信号（Cancellation Token）。
2. **安全驻留（Safe Parking）**：对正在运行外部动作的执行器下发安全停靠指令（软件事务未提交则回滚，已完成步骤保留幂等回执；机器人电机切入零速悬停）。
3. **盘点真实资产（State Reconciliation）**：收集截至暂停瞬间所有已经通过验真的状态事实（例如 `holding_beaker = True`），切忌谎称“什么都还没做”而去重新抓取已经在半空中的烧杯！
4. **增量重规划（Incremental Replanning）**：将 `(committed_facts, new_user_goal)` 作为新起点送入规划层，生成仅包含剩余必要动作的新预览卡片，经确认后在新世代下无损续跑。

这里还有一个极易被忽视的实时语音与流式界面细节——**抢话打断前缀截断账本（Barge-in Spoken Prefix Accounting）**。假设大模型一口气生成了三句话交给客户端流式播报，当用户听到第二句末尾时开口打断：如果你把模型生成的全部三句话都存进历史对话，下一轮模型会误以为用户已经听见了第三句警告；如果你把整轮回复全删光，模型又不知道自己刚才汇报到了哪一步。正确契约是由客户端回传实际已上屏/已播出的精确偏移量，仅将已播前缀写入上下文账本：

```python
from dataclasses import dataclass, field


@dataclass
class BargeInStreamTracker:
    epoch: int = 1
    committed_utterance: list[str] = field(default_factory=list)
    discarded_tail: list[str] = field(default_factory=list)

    def on_audio_chunk_played(self, chunk_epoch: int, text_seg: str) -> bool:
        if chunk_epoch != self.epoch:
            self.discarded_tail.append(text_seg)
            return False
        self.committed_utterance.append(text_seg)
        return True

    def trigger_barge_in(self, user_interruption: str) -> dict:
        self.epoch += 1
        spoken = "".join(self.committed_utterance)
        return {
            "new_epoch": self.epoch,
            "context_note": f"[已被用户打断，实际仅播报至: '{spoken}']",
            "new_user_turn": user_interruption,
        }


if __name__ == "__main__":
    tracker = BargeInStreamTracker()
    tracker.on_audio_chunk_played(1, "正在前往A区实验台，")
    tracker.on_audio_chunk_played(1, "预计耗时12秒，")
    barge_ctx = tracker.trigger_barge_in("停一下，改去B区离心机！")
    # 打断后队列里残余的旧世代第3段到达，自动被拦截记入丢弃尾段
    tracker.on_audio_chunk_played(1, "到达后将自动开启夹爪。")
    print(barge_ctx["context_note"])
    print(f"新世代={barge_ctx['new_epoch']} | 拦截未播尾段={tracker.discarded_tail}")
```

运行上述流式打断追踪示例，输出如下：

```text
[已被用户打断，实际仅播报至: '正在前往A区实验台，预计耗时12秒，']
新世代=2 | 拦截未播尾段=['到达后将自动开启夹爪。']
```

### 3.4 事后轨迹回放审计契约：防篡改哈希链与确定性桩重放

很多团队以为“事后回放就是把当时的用户输入再发给大模型跑一遍”。这在工程上是完全错误的——首先，大语言模型受温度采样与服务端批处理浮点非确定性影响，重跑一次根本走不出相同的分支；其次，重跑真实工具会对外部数据库或物理机器造成二次破坏！

真正的生产级**确定性轨迹回放（Deterministic Audit Replay）**遵循**事件溯源（Event Sourcing）**架构：

- **录制期（Recording）**：宿主的每一次状态输入、观测摘要、模型原始决策、门禁判定与回读验真结果，都按严格序号 `seq_id` 追加写入只读审计日志（Append-Only Audit Log）。为防止事后抵赖或日志被静默删改，每条记录链式包含前序哈希：

$$h_i = \text{SHA256}\big(h_{i-1} \parallel \text{seq}_i \parallel \text{epoch}_i \parallel \text{kind}_i \parallel \text{canonical\_json}(\text{payload}_i)\big), \quad h_0 = \mathbf{0}$$

- **回放期（Stubbed Time-Travel Replay）**：回放器断开一切真实 LLM 网络请求与外部硬件驱动，先从 $h_1$ 到 $h_M$ 逐条重算校验哈希链完整性；随后按时间轴逐帧注入录制好的历史观测与决策事件，支持工程师像拖动视频进度条一样，在任意第 $i$ 步暂停，检查当时的上下文工作台与快照差异。

---

## 4. 具身智能延伸：机器人地面站（Operator Console）遥测与任务监控契约

当我们把数字世界的智能体交互界面延伸到具身机器人领域，它就化身为每一间机器人实验室与工业现场都离不开的核心装备——**机器人地面控制站（Ground Control Station / Operator Console）**。

### 4.1 物理世界地面站相比纯软件 UI 多出的三条生死契约

在控制一台搭载视觉-语言-动作策略（VLA）与高层任务规划器（TAMP）的移动操作机器人时，地面站与机载 `Harness` 之间的交互契约必须额外满足三项严苛的物理定律约束：

1. **遥测陈旧度看门狗（Telemetry Staleness Watchdog）**：车间 Wi-Fi 或 5G 链路随时可能发生毫秒至秒级抖动。如果地面站视频画面与关节力矩读数卡在了 $800\,\text{ms}$ 前的历史帧，界面却依然显示绿色正常，操作员就会看着“假画面”做出致命误判。因此，地面站每一帧遥测包都必须计算陈旧度年龄：

$$\Delta t_{\text{age}} = t_{\text{console\_now}} - t_{\text{robot\_sensor}}$$

   一旦 $\Delta t_{\text{age}} > \tau_{\text{stale}}$（如操作任务设 $500\,\text{ms}$），地面站必须立刻将视口边框置灰报警、冻结人工运动指令下发，同时机载看门狗因未收到新鲜心跳自动切入安全驻留！
2. **三维“幽灵轨迹”预览（3D Ghost Trajectory Preview）**：在 RViz2 或 WebGL 地面站三维点云视口中，高层规划器产出的抓取与放置路径不会直接驱动真实电机，而是先渲染一具**半透明亮绿色的“幽灵机械臂（Ghost Arm）”**沿规划路径预演一遍，直观标出最小障碍物净空距离（如 `clearance = 6.2 cm`）与目标点云快照版本号 `pc_ver`。一旦等待确认期间实验人员伸手放进一只新量筒导致 `pc_ver` 变更，旧预览立刻标红失效。
3. **点击“暂停”绝不等于断电抱死，而是“零速重力补偿悬停”**：软件协程暂停只需挂起内存指针；但半空中正抓着满杯化学试剂的七轴机械臂，如果错误地切断伺服使能，手臂会因重力瞬间砸向桌面；如果硬急停机械抱闸，剧烈减速度又会把液体晃洒出来！因此，地面站的业务级 `[PAUSE]` 按钮映射到底层实时控制环（详见 [02 · 实时控制与现代 C++20](../../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md)），必须是平顺减速并切入**零速重力补偿悬停模式（`SAFE_GRAVITY_HOLD`：维持当前位置不动并抵消自重与负载重力 $\boldsymbol{\tau} = \mathbf{g}(\mathbf{q})$）**，待操作员在点云上点选新放置区确认后再平滑衔接轨迹。

### 4.2 机器人地面站与机载分层 Harness 双向交互架构图

```text
+-----------------------------------------------------------------------------+
|                 机器人地面站控制台 (Operator Console UI)                      |
|  [顶层态势条: 电池/链路年龄 Δt_age/当前 epoch]   [一键暂停悬停] [软件急停]    |
|  [3D 点云与半透明幽灵轨迹预览窗 (绑定 pc_ver)]   [时间轴哈希审计回放滑块]     |
+-------------------+-------------------------------------+-------------------+
                    | 审批签名 / 暂停热改目标 (epoch++)     ^ 强类型遥测与进度流
                    v (附带 plan_digest 与幂等键)          | (含传感器时间戳)
+-------------------+-------------------------------------+-------------------+
|             机载任务编排 Harness (Python | 1 ~ 10 Hz 状态机)                 |
|  1. 校验 epoch 栅栏与点云快照指纹 (防过期批准与迟到帧串扰)                     |
|  2. 维护已核验物理账本 (holding_beaker, wrist_force_n) 与增量重规划           |
|  3. 实时追加 SHA-256 防篡改事件日志 (供事后 MCAP + Agent Trace 对齐回放)      |
+-------------------+-------------------------------------+-------------------+
                    | 技能原语指令                          ^ 腕部力觉/相机回读
                    v                                     |
+-------------------+-------------------------------------+-------------------+
|         底层实时运动与硬件安全环 (C++ / ROS 2 Control | 500 ~ 1000 Hz)       |
|  • 正常态: 跟踪无碰撞平滑轨迹   • 暂停/断连态: 零速重力补偿悬停 g(q)           |
+-----------------------------------------------------------------------------+
```

---

## 5. 本机可复现验证：机器人地面站全生命周期交互与回放仿真器

下面我们仅使用 **Python 标准库**（`dataclasses`、`enum`、`hashlib`、`json`），从零实现一套完整的 `OperatorConsoleHarness` 地面站交互内核与实验台模拟器，无需任何外部 API 密钥即可在本机跑通四大验收闭环：

1. **快照绑定预览防误拍**：生成抓取烧杯计划后，模拟等待审批期间桌面点云版本从 `101` 变为 `102`，验证旧批准被精准拦截；
2. **流式验真与中途暂停热改目标**：刷新批准完成第 1 步抓取（经腕力 `4.6 N` 闭环验真）后，操作员按下暂停将放置区从 `"bench_A"` 热改为 `"bench_B"`，验证机械臂立即切入 `SAFE_GRAVITY_HOLD`、`epoch` 递增且保留“已抓稳烧杯”状态，无需重抓直接规划放置 `"bench_B"`；
3. **迟到幽灵帧丢弃与遥测陈旧看门狗**：注入延迟到达的旧世代流帧（立即被丢弃）以及延迟高达 `820 ms` 的陈旧遥测包（自动触发悬停熔断）；
4. **防篡改哈希链审计与确定性离线回放**：在不触碰物理模拟器的前提下，校验整条 SHA-256 哈希链并 100% 还原任务轨迹。

```python
from dataclasses import dataclass, field
from enum import Enum
import hashlib
import json


class SessionState(Enum):
    IDLE = "idle"
    PREVIEW_CONFIRM = "preview_confirm"
    EXECUTING = "executing"
    PAUSED_HOLD = "paused_gravity_hold"
    COMPLETED = "completed"
    HALTED_STALE = "halted_telemetry_stale"


@dataclass(frozen=True)
class UIEvent:
    seq_id: int
    epoch: int
    kind: str
    payload: dict
    prev_hash: str
    event_hash: str


def compute_digest(data: dict) -> str:
    canonical = json.dumps(data, sort_keys=True, ensure_ascii=False)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:12]


@dataclass
class LabEnvSimulator:
    """具身实验台物理环境：维护点云快照版本、机械臂控制模式与真实夹持力反馈。"""
    pointcloud_ver: int = 101
    arm_mode: str = "IDLE"
    holding_beaker: bool = False
    placed_target: str | None = None
    wrist_force_n: float = 0.0

    def execute_primitive(self, step: dict) -> dict:
        op = step["op"]
        if op == "pick_beaker":
            self.arm_mode = "MOVING"
            self.holding_beaker = True
            self.wrist_force_n = 4.6
        elif op == "place_beaker":
            if not self.holding_beaker:
                raise RuntimeError("夹爪为空，拒绝盲目放置")
            self.arm_mode = "MOVING"
            self.holding_beaker = False
            self.placed_target = step["target"]
            self.wrist_force_n = 0.2
        return {
            "holding": self.holding_beaker,
            "placed_target": self.placed_target,
            "wrist_force_n": self.wrist_force_n,
        }


@dataclass
class OperatorConsoleHarness:
    """机器人地面站交互 Harness：管理世代栅栏、计划预览锁、暂停热改目标与审计哈希链。"""
    state: SessionState = SessionState.IDLE
    epoch: int = 0
    max_staleness_ms: int = 500
    pending_plan: list[dict] = field(default_factory=list)
    approved_digest: str = ""
    committed_facts: dict = field(default_factory=dict)
    audit_log: list[UIEvent] = field(default_factory=list)

    def _emit(self, kind: str, payload: dict) -> UIEvent:
        seq_id = len(self.audit_log) + 1
        prev_hash = self.audit_log[-1].event_hash if self.audit_log else "0" * 12
        body = {"seq": seq_id, "epoch": self.epoch, "kind": kind, "payload": payload, "prev": prev_hash}
        ev = UIEvent(seq_id, self.epoch, kind, payload, prev_hash, compute_digest(body))
        self.audit_log.append(ev)
        return ev

    def propose_plan(self, goal_zone: str, env: LabEnvSimulator) -> str:
        self.epoch += 1
        self.pending_plan = [
            {"op": "pick_beaker", "obj": "beaker_01"},
            {"op": "place_beaker", "target": goal_zone},
        ]
        self.approved_digest = compute_digest({"plan": self.pending_plan, "pc_ver": env.pointcloud_ver})
        self.state = SessionState.PREVIEW_CONFIRM
        self._emit("plan_preview", {"goal": goal_zone, "pc_ver": env.pointcloud_ver, "digest": self.approved_digest})
        return self.approved_digest

    def confirm_plan(self, digest: str, env: LabEnvSimulator) -> bool:
        live_digest = compute_digest({"plan": self.pending_plan, "pc_ver": env.pointcloud_ver})
        if self.state != SessionState.PREVIEW_CONFIRM or digest != live_digest:
            self._emit("approval_rejected", {"reason": "stale_pointcloud_snapshot", "pc_ver": env.pointcloud_ver})
            return False
        self.state = SessionState.EXECUTING
        self._emit("plan_confirmed", {"digest": digest})
        return True

    def accept_stream_frame(self, frame_epoch: int, telemetry_age_ms: int, env: LabEnvSimulator) -> str:
        if frame_epoch != self.epoch:
            self._emit("stale_frame_dropped", {"frame_epoch": frame_epoch, "active_epoch": self.epoch})
            return "DROPPED_STALE_EPOCH"
        if telemetry_age_ms > self.max_staleness_ms:
            env.arm_mode = "SAFE_GRAVITY_HOLD"
            self.state = SessionState.HALTED_STALE
            self._emit("telemetry_stale_halt", {"age_ms": telemetry_age_ms})
            return "HALTED_STALE_TELEMETRY"
        return "ACCEPTED"

    def step_next(self, env: LabEnvSimulator) -> dict:
        if self.state != SessionState.EXECUTING or not self.pending_plan:
            raise RuntimeError(f"当前状态 {self.state.value} 不可推进步骤")
        step = self.pending_plan.pop(0)
        obs = env.execute_primitive(step)
        verified = (obs["wrist_force_n"] >= 3.0) if step["op"] == "pick_beaker" else (obs["placed_target"] == step["target"])
        if not verified:
            raise RuntimeError("传感器回读验真未通过")
        self.committed_facts.update(obs)
        self._emit("step_verified", {"step": step, "obs": obs})
        if not self.pending_plan:
            env.arm_mode = "IDLE"
            self.state = SessionState.COMPLETED
            self._emit("mission_completed", {"final_target": obs["placed_target"]})
        return obs

    def pause_and_retarget(self, new_goal_zone: str, env: LabEnvSimulator) -> int:
        # 切入零速重力补偿悬停，递增 epoch 阻断在途旧流，保留已核验夹持事实重编剩余步骤
        env.arm_mode = "SAFE_GRAVITY_HOLD"
        self.epoch += 1
        self.state = SessionState.PAUSED_HOLD
        if self.committed_facts.get("holding"):
            self.pending_plan = [{"op": "place_beaker", "target": new_goal_zone}]
        self.approved_digest = compute_digest({"plan": self.pending_plan, "pc_ver": env.pointcloud_ver})
        self.state = SessionState.PREVIEW_CONFIRM
        self._emit("paused_retargeted", {"new_goal": new_goal_zone, "new_epoch": self.epoch, "digest": self.approved_digest})
        return self.epoch


def verify_and_replay(audit_log: list[UIEvent]) -> dict:
    """离线审计与确定性回放器：不触碰真机，逐帧校验 SHA-256 哈希链并还原执行摘要。"""
    prev = "0" * 12
    reconstructed = {"dropped_frames": 0, "verified_ops": [], "final_target": None}
    for ev in audit_log:
        expected = compute_digest({"seq": ev.seq_id, "epoch": ev.epoch, "kind": ev.kind, "payload": ev.payload, "prev": prev})
        if ev.prev_hash != prev or ev.event_hash != expected:
            raise ValueError(f"审计链在 seq={ev.seq_id} 处被篡改！")
        prev = ev.event_hash
        if ev.kind == "stale_frame_dropped":
            reconstructed["dropped_frames"] += 1
        elif ev.kind == "step_verified":
            reconstructed["verified_ops"].append(ev.payload["step"]["op"])
        elif ev.kind == "mission_completed":
            reconstructed["final_target"] = ev.payload["final_target"]
    return reconstructed


if __name__ == "__main__":
    env = LabEnvSimulator()
    console = OperatorConsoleHarness()

    # 1. 提出幽灵轨迹预览，模拟等待期间桌面闯入新物体导致点云版本升级 (101 -> 102)
    old_digest = console.propose_plan("bench_A", env)
    env.pointcloud_ver = 102
    print("过期快照批准结果:", console.confirm_plan(old_digest, env))

    # 2. 刷新预览确认后执行第 1 步抓取，操作员中途暂停并将目标热修改为 bench_B
    fresh_digest = console.propose_plan("bench_A", env)
    console.confirm_plan(fresh_digest, env)
    ep_before_pause = console.epoch
    step1_obs = console.step_next(env)
    print(f"第1步回读验真: holding={step1_obs['holding']}, force={step1_obs['wrist_force_n']} N")

    new_ep = console.pause_and_retarget("bench_B", env)
    print(f"中途暂停热改目标: arm_mode={env.arm_mode}, epoch {ep_before_pause} -> {new_ep}")

    # 3. 拦截网络中迟到的旧世代帧，确认新目标并完成放置
    stale_res = console.accept_stream_frame(frame_epoch=ep_before_pause, telemetry_age_ms=40, env=env)
    print("迟到旧世代帧处理:", stale_res)
    console.confirm_plan(console.approved_digest, env)
    console.step_next(env)
    print(f"任务完结状态: state={console.state.value}, placed_target={env.placed_target}")

    # 4. 校验不可篡改审计链并执行离线回放，再测试遥测超时断连保护
    replay_summary = verify_and_replay(console.audit_log)
    print("离线审计回放核验:", replay_summary)
    stale_link_res = console.accept_stream_frame(frame_epoch=console.epoch, telemetry_age_ms=820, env=env)
    print(f"遥测陈旧看门狗: {stale_link_res}, arm_mode={env.arm_mode}")
```

运行上述脚本，终端将输出完全一致的验证结果：

```text
过期快照批准结果: False
第1步回读验真: holding=True, force=4.6 N
中途暂停热改目标: arm_mode=SAFE_GRAVITY_HOLD, epoch 2 -> 3
迟到旧世代帧处理: DROPPED_STALE_EPOCH
任务完结状态: state=completed, placed_target=bench_B
离线审计回放核验: {'dropped_frames': 1, 'verified_ops': ['pick_beaker', 'place_beaker'], 'final_target': 'bench_B'}
遥测陈旧看门狗: HALTED_STALE_TELEMETRY, arm_mode=SAFE_GRAVITY_HOLD
```

### 5.1 上线前十项人机与环境交互验收核查单（Checklist）

在将任何具备界面操控或具身执行能力的智能体交付生产前，请逐项核验以下十条硬指标：

1. **流式进度分层透明**：超过 `3 s` 的多步任务是否推送结构化步骤状态卡与预算水位，杜绝黑盒死等？
2. **计划预览锁死快照**：写操作与物理动作确认时，是否校验 `plan_digest` 与最新环境/点云版本号一致？
3. **打断与暂停零残留**：触发取消或抢话时，`epoch` 是否立即递增并干净丢弃一切在途旧流块与待发工具请求？
4. **热改目标保留资产**：中途修改目标时，是否严格区分“已生效并验真的 `committed_facts`”与“待重编的剩余步骤”？
5. **独立回读方判完成**：每一步成功标记是否均来自外部系统查询或传感器反馈，而非模型口头声称 `"已完成"`？
6. **超时存疑先查后补**：提交超时后是否进入状态回读核实分支，配合幂等键杜绝盲目重点击造成的双倍副作用？
7. **澄清追问有界收敛**：参数缺失追问是否提供结构化候选选项并设置最大追问轮数上限（如 `2` 轮后转人工）？
8. **遥测新鲜度强告警**：机器人地面站与实时监控界面是否逐帧计算 $\Delta t_{\text{age}}$，超时立即置灰禁控并触发机载安全悬停？
9. **物理安全独立于 UI**：硬件急停、碰撞包络与零速重力补偿是否运行在机载实时环中，绝不因前端网页崩溃或断网而失效？
10. **审计日志可确定回放**：全链路观测、决策、审批与验真事件是否写入防篡改哈希链，支持免调真机的离线逐帧复盘？

---

## 6. 具身连接点：从本章通往机器人技术栈

本章建立的智能体交互与地面站契约，与全站多个核心模块紧密咬合：

- **动作空间的底层表征与坐标对齐**：关于 GUI 屏幕归一化坐标反演、Code-as-Action 与机器人连续动作块的差异，请深入阅读 [03 · 交互与动作空间](../05-专题扩展/03-交互与动作空间.md) 与 [10 · VLA 基础模型：$\pi_0$ 与 OpenVLA](../../embodied-core/15-VLA-Foundation-Models-OpenVLA-Pi0-RTC.md)。
- **遥操作接管与车队共享自主架构**：地面站触发暂停后的人类微调路点与遥操作轨迹如何沉淀为模仿学习数据集，直接衔接 [13 · 人机协同](../01-核心章节/13-人机协同.md) 与 [08 · 遥操作数据采集与 Sim2Real 部署](../../embodied-core/13-Whole-Body-Teleop-and-Sim2Real-Safety.md)。
- **ROS 2 通信质量（QoS）与机载实时安全环**：遥测陈旧度看门狗与零速重力补偿在底层 DDS 话题（`Deadline` / `Liveliness` QoS）及实时控制器中的工程实现，详见 [03 · ROS 2、DDS 通信与控制框架](../../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 与 [02 · 实时控制与现代 C++20](../../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md)。
- **终端命令行形态的交互契约**：如果智能体不运行在图形地面站，而是运行在开发者终端管道中，其交互协议请继续阅读同目录附录 [E · 命令行中的 AI 智能体](./E-命令行中的AI智能体.md)。

---

## 7. 常见误区

- **把模型内部冗长的原始工具 JSON 与推理废话原样刷屏当成“可观测性”**：不仅淹没关键异常告警、加剧操作员认知疲劳，还可能直接暴露内部系统路径与敏感凭据；应采用“顶层态势条 + 结构化步骤卡 + 按需展开调试抽屉”的三层渐进式披露。
- **以为前端置灰“取消”按钮或关闭 SSE 连接就等于取消了后台任务**：前端断开连接若未联动后端协作式取消令牌与 `epoch` 栅栏，后台僵尸协程仍会继续调完剩余外部写接口，造成隐蔽的数据破坏。
- **在机器人地面站把业务级“暂停（Pause）”实现成切断电机伺服电源**：忽略重力学约束会导致机械臂瞬间失力下坠砸毁工件；业务暂停必须映射到底层控制器的平滑减速与零速重力补偿悬停（`SAFE_GRAVITY_HOLD`）。
- **事后复盘靠“把当时的 Prompt 重新发给大模型跑一遍”**：概率采样与实时变化的外部环境决定了重跑绝不等于回放；唯有基于仅追加事件溯源日志（Event Sourcing）与录制桩的确定性回放才能还原真实事故现场。

---

## 小结

- 生产级智能体交互必须超越无状态聊天框，遵循**“新鲜观测 $\to$ 动作提议 $\to$ 快照绑定确认 $\to$ 幂等执行 $\to$ 独立回读验真”**的完整环境闭环。
- 依托单调递增的**世代栅栏（`epoch`）**与结构化事件流，系统既能实时呈现态势感知三层级进度，又能在用户中途打断或暂停热改目标时干净阻断迟到幽灵帧、无损保留已核验资产。
- 在具身机器人地面站中，必须额外锁定**遥测陈旧度看门狗（$\Delta t_{\text{age}}$）**、**三维幽灵轨迹预览**与**零速重力补偿悬停**三条物理安全铁律，并借助 SHA-256 哈希链审计日志实现事后确定性轨迹回放。

---

## 练习与参考答案

1. **为什么用户在计划预览卡片上点击“批准执行”时，后端不能只检查 `approved == True`，还必须重新核对环境快照摘要 `live_digest == approved_digest`？**
   - **参考答案**：因为在人类阅读预览卡片的数秒至数十秒窗口内，外部网页 DOM、数据库记录版本或机器人面前的三维点云（如有人伸手放进新障碍物）可能已经发生改变。如果不重验环境快照摘要，就会触发典型的检查时与使用时竞态（TOCTOU），导致按过期观测规划出的动作误删新数据或撞上新闯入的物体。
2. **当机械臂已完成第 1 步“抓起烧杯（经腕力传感器确认 `holding=True`）”，正在准备执行第 2 步“放入 A 区”时，操作员点击暂停将目标热修改为“放入 B 区”。此时为什么既不能不递增 `epoch`，也不能直接清空整个会话状态重头运行？**
   - **参考答案**：若不递增 `epoch`，网络或异步队列中残留的旧世代流式块与前往 A 区的旧指令可能继续被消费，引发轨迹串扰；若粗暴清空全部会话状态重头运行，规划器会遗忘烧杯已经在夹爪中的物理事实（`committed_facts`），试图再次去原位置空抓甚至引发碰撞。正确做法是切入零速悬停、递增 `epoch` 丢弃未执行步骤，并带着 `holding=True` 事实增量生成直接前往 B 区的预览计划。
3. **假设智能体调用外部工单系统的“提交审批”接口在 `5.0 s` 后抛出读取超时异常（`TimeoutError`），前端界面与宿主 `Harness` 接下来应该如何处理？**
   - **参考答案**：严禁直接弹窗报“提交失败”或立即换新请求号盲目自动重点提交，因为服务端很可能已落库成功只是回包丢失。宿主应将该步骤状态标记为“结果待核实（`UNKNOWN_EFFECT`）”，先调用只读查询接口按原 `idempotency_key` 核查是否已生成工单：若已生效则直接补齐回执转入完成态；若确认未落库，再携带同一幂等键安全重试或交用户裁决。
4. **在无线局域网下的移动操作机器人地面站中，如果相机视频流和力矩曲线因网络拥塞延迟了 `1.2 s`，但数值本身仍在正常区间内，为什么地面站必须强制冻结人工遥操作面板并触发机载悬停？**
   - **参考答案**：在动态物理控制中，“过期的正确数据就是错误数据”。高达 `1.2 s` 的遥测陈旧度（$\Delta t_{\text{age}} = 1200\,\text{ms}$）会导致严重的人机控制环相位滞后，操作员看着一秒前的旧画面下发位移指令极易引发过冲撞击。因此地面站必须实时监测传感器时间戳年龄，超限立即置灰告警禁控，并由机载实时看门狗独立切入零速重力补偿悬停。

---

## 参考与来源

- [Endsley (1995) — Toward a Theory of Situation Awareness in Dynamic Systems (Human Factors)](https://journals.sagepub.com/doi/10.1518/001872095779049543)
- [Norman (2013) — The Design of Everyday Things: Revised and Expanded Edition (Gulfs of Execution and Evaluation)](https://mitpress.mit.edu/9780262525671/the-design-of-everyday-things/)
- [Sarter, Woods & Billings (1997) — Automation Surprises (Handbook of Human Factors and Ergonomics)](https://onlinelibrary.wiley.com/doi/book/10.1002/9781118131350)
- [Foxglove Documentation — Robotics Visualization, Teleoperation & MCAP Deterministic Replay](https://docs.foxglove.dev/)
- [Agentic Design Patterns — Human-Agent Interaction & Verification](https://adp.xindoo.xyz/chapters/)
