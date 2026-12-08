# 06 · MCP 通信协议与有状态会话工程

> **学习目标**：在掌握 MCP 基础架构之上，深入理解单次请求元数据、在途 RPC 流、多轮密封确认与持久化硬件租约四种状态寿命的严格边界；精通 JSON-RPC 2.0 请求/通知/响应分帧机制与全谱系错误码体系、`stdio` 与 `Streamable HTTP` 传输层边界及双时钟超时背压控制；掌握跨断线重连幂等令牌、不透明分页游标与私有缓存时间契约，并亲手构建带单调围栏纪元（Fencing Epoch）与超时分相安全释放的具身机载硬件会话引擎。

> **前置建议**：建议先学习 [00 · 智能体设计模式总纲](../00-导读.md)、[10 · 模型上下文协议（MCP）](../01-核心章节/10-模型上下文协议-MCP.md) 与 [12 · 异常处理和恢复](../01-核心章节/12-异常处理和恢复.md)；关于跨网关动态凭据交换与工具准入治理，可配合阅读 [07 · 工具授权与发布治理](./07-工具授权与发布治理.md) 及 [05 · Agent Skills 模块化包与渐进披露运行时](./05-Agent%20Skills包与运行时.md)。

---

## 1. 从“单机调通 Demo”到生产级状态工程：解耦四类状态寿命

### 1.1 为什么“单机无故障原型”一上真实网络与物理硬件就会崩盘？

在 [10 · 模型上下文协议（MCP）](../01-核心章节/10-模型上下文协议-MCP.md) 中，我们在单机内存里跑通了 `Host -> Client -> Server` 的基础调用闭环。然而，当智能体走出理想实验室——后端网关扩展为负载均衡的多副本集群，或者大模型中控台通过车间 Wi-Fi 调度一台正在行走操作的具身机器人——看似简单的 RPC 调用会瞬间暴露出四类分布式与物理边界故障：

1. **字节流半帧粘包与多字节字符腰斩**：操作系统管道或 TCP 套接字并不按“一条完整 JSON”交付数据。一次底层 `read()` 完全可能恰好切在一个 3 字节中文 UTF-8 字符的正中间，或同时粘连两条消息；如果直接对每次读到的字节块调用 `.decode("utf-8")`，程序会在高并发下随机爆出解码崩溃。
2. **多副本漂移导致内存上下文蒸发**：现代 HTTP 网关默认按无亲和性轮询分发请求。如果第 1 次请求在服务端副本 A 的进程字典里存了一份待确认草稿，第 2 次确认请求落到副本 B 上，状态便凭空消失；靠负载均衡粘性会话（Sticky Session）只是掩盖病灶，实例一旦重启照样丢数据。
3. **超时盲目重试酿成双重物理副作用**：机械臂收到“向前推进 `+0.12 m`”的请求并已执行到位，不料回程 HTTP 响应因 Wi-Fi 抖动丢失。若客户端仅凭 `TimeoutError` 就换个新 JSON-RPC `id` 重发同一指令，机械臂就会再往前猛推 `+0.12 m` 直接撞毁实验台！
4. **宿主进程猝死留下“无主幽灵执行器”**：若远端智能体在驱动底盘以 `0.45 m/s` 前进途中因断电或异常崩溃而失联，底层硬件服务若无严格的会话租约（Lease）看门狗与分相安全释放机制，机器人就会沦为失控狂奔的物理隐患。

### 1.2 四种状态寿命正交划分表（绝不可混为一谈！）

攻克上述难题的第一步，是彻底摒弃笼统含糊的“会话状态（Session State）”一词，按生命周期长短与故障恢复方式将 MCP 系统中的状态严格正交拆解为**四个互不越界的层次**：

| 状态层次 | 协议承载锚点 | 存活寿命边界 | 连接断开或进程重启后的正确恢复契约 |
| :--- | :--- | :--- | :--- |
| **1. 逐请求协议元数据** | `params._meta`（含 `protocolVersion`、`clientCapabilities`） | **单次请求内** | 无跨请求残留；下一条请求必须重新显式携带并独立校验 |
| **2. 在途传输关联状态** | JSON-RPC `id`、`progressToken` 与当前 SSE 响应流 | **单次在途 RPC 期间** | 断流即终结当前观测；取消流不等同于回滚后台已发生的副作用 |
| **3. 多轮输入密封状态（MRTR）** | 服务端 HMAC 签名的不透明 `requestState` 令牌 | **有界交互确认周期（如 `30 s`）** | 客户端用**新 RPC `id`** 携带原参数、原封 `requestState` 与用户输入重试；服务端验签并执行单次 `nonce` 消费 |
| **4. 持久任务与硬件独占租约** | 显式 `taskId` 或硬件 `lease_token` + 单调围栏纪元 `epoch` | **跨请求 / 跨断线重连** | 写入共享持久化存储（如 SQLite / 分布式库），每次调用重验主体所有权、心跳截止期与幂等回执 |

> **核心架构定律**：现代 MCP 传输层追求“协议级无会话（Stateless Wire Protocol）”是为了让网关转发与断线重连轻装上阵，但这绝不意味着业务层无状态！凡需跨请求延续的草稿、长时后台任务（Tasks）或物理硬件控制权，一律必须显式建模为第 3 层密封令牌或第 4 层持久化租约句柄。

---

## 2. 跨学科心智模型：两军问题、银行幂等账本与“死人踏板”

### 2.1 分布式认知脚手架：“两军问题”与响应丢失的不确定性敬畏

分布式系统理论中的经典**两军问题（Two Generals' Problem）**深刻揭示了不可靠信道上的认知极限：当客户端发出一条带有外部副作用的工具调用（如扣款或驱动电机），在截止时间内只等来一片沉默（Timeout）时，客户端在信息论上**永远无法单方面分辨以下两种截然相反的物理事实**：
- **情况 A（去路夭折）**：请求报文在半路丢包，服务端压根没收到，外部世界分毫未动；
- **情况 B（归途夭折）**：服务端早已完整执行了动作，仅仅是回传的 `200 OK` 确认帧在最后一跳丢失。

缺乏训练的智能体状态机往往默认“超时 = 没执行”而直接重发动作，或默认“已发取消通知 = 远端已停机”。成熟的状态工程则在认知上时刻保持**对未知副作用的敬畏**：凡遇在途中断，只读查询可直接重试，而有副作用操作必须携带**业务级唯一幂等键（Idempotency Key）**先对账、再恢复。

### 2.2 工程隐喻：轨道交通“死人踏板”与分布式围栏令牌（Fencing Token）

如何既允许远端智能体独占操控物理设备，又保证它一旦卡死失联绝不酿祸？现代高铁驾驶室的**“死人开关 / 警惕踏板（Dead-Man's Vigilance Device）”**与分布式锁专家 Martin Kleppmann 提出的**围栏令牌（Fencing Token）**给出了完美组合解：

1. **心跳续租警惕踏板（Lease Heartbeat）**：列车司机每隔十余秒必须轻踩一次警惕踏板证明自己清醒；同理，MCP 客户端取得机载设备控制租约后，必须在 `lease_ttl_ms`（如 `1500 ms`）内持续通过有效心跳或动作续期。一旦网络中断或客户端崩溃导致踏板超时松开，机载看门狗无需等待任何远端指令，立即本地接管执行安全驻留！
2. **单调递增围栏纪元（Monotonic Fencing Epoch）**：设想客户端 A 因垃圾回收（GC）或网络拥塞卡顿了 `3` 秒，期间其租约已过期，救援客户端 B 接管设备并拿到了第 `2` 代租约（`epoch = 2`）。此时客户端 A 突然苏醒，把它卡顿前攒在网卡缓冲区里的旧指令（携带 `epoch = 1`）发到了机械臂上！底层驱动器只需执行一行极简整数比较 `req.epoch < current_epoch`（`1 < 2`），就能像铁栅栏一样把迟到的“僵尸指令”死死挡在门外！

### 2.3 断线幂等重连与机载硬件会话租约状态流转框图

下面这张 ASCII 状态机完整串起了客户端超时重连幂等对账与机载硬件租约生命周期：

```text
  【客户端—服务端跨断线幂等调用链路】
  Client 发起 tools/call (RPC id=10, idempotency_key="step_01", args_fp="a9f3...")
     │
     ▼
  Server 原子事务: 查账本无记录 ──► 执行电机动作 ──► 同事务写入回执表 ──► 返回响应 (X 半路丢包!)
     │
     ▼ (Client 超时未收响应，经指数退避+抖动后重连)
  Client 重试 tools/call (新 RPC id=11, 同一 idempotency_key="step_01", 同一 args_fp="a9f3...")
     │
     ▼
  Server 原子事务: 命中账本且 args_fp 一致! ──► 零物理动作，直接重放原回执副本 (安全幂等恢复)

  【机载硬件设备会话租约状态机 (Hardware Session Lease Lifecycle)】
                      acquire_lease() 签发 epoch=k, token
        +---------+ ----------------------------------------> +-------------------+
        |  FREE   |                                           |   LEASED_ACTIVE   | <---+
        | (空闲态) | <---------------------------------------- | (独占控制/追踪态)  |     | 有效请求或心跳
        +---------+       release_lease() 主动优雅归还        +---------+---------+     | 刷新 expires_ms
             ^                                                          |               |
             | 人工复位或新租约接管 (epoch = k + 1)                     +---------------+
             | (旧 epoch <= k 的迟到僵尸包一律拦截!)                    |
             |                                                          | now_ms >= expires_ms (失联超时!)
             |                                                          v
             |                                                +-------------------+
             +----------------------------------------------- | EXPIRED_SAFE_HOLD |
                    底盘清零刹停 + 机械臂重力阻尼驻留          | (看门狗安全接管态) |
                    + 若正夹持物体则保持夹爪锁紧不松手！      +-------------------+
```

---

## 3. JSON-RPC 2.0 报文深潜与 `stdio` / `Streamable HTTP` 传输边界

### 3.1 JSON-RPC 2.0 请求、单向通知与标准错误码全景表

MCP 的一切通信帧均严格遵循 **JSON-RPC 2.0** 信封规范，但在跨语言工程实现中有三处极易踩坑的细节边界：

- **请求帧（Request）与严格 ID 类型校验**：必须包含 `"jsonrpc": "2.0"`、字符串 `"method"`、对象 `"params"` 以及请求标识 `"id"`。在 Python 实现中务必警惕类型陷阱：由于 `bool` 是 `int` 的子类，`isinstance(True, int)` 会返回 `True`！若不加甄别用 `isinstance` 校验 ID，非法的 `"id": true` 就会混入在途请求表破坏关联；正确写法是使用精确类型判断 `type(req_id) in (int, str)`，并同样拦截浮点数 `NaN` / `Infinity`。
- **单向通知帧（Notification）的沉默铁律**：凡顶层**不包含 `"id"` 键**的合法消息均属通知（注意 `"id": null` 仍算请求而非通知，规范不建议客户端主动发送 `null` ID）。服务端处理 Notification 时，**即使内部逻辑发生异常，也绝对禁止向通道回写任何关联 JSON-RPC 响应帧**（仅在内部记审计日志；唯有 HTTP 传输网关在入口拒收畸形通知时可返回 `400` 传输诊断状态）。
- **响应帧（Response）的严格互斥律**：回传的 `"id"` 必须在类型与值上与原请求完全相等（`1` 与 `"1"` 不等价！），且 `"result"` 与 `"error"` 两个字段**必须严格二选一（XOR）**，同时出现或同时缺失均属协议违例。

JSON-RPC 2.0 保留了 `-32768` 至 `-32000` 的标准与服务端扩展错误码区间。生产级 MCP 服务端必须严格按故障层级对号入座，绝不能把所有异常一股脑塞进 `-32603` 或混淆协议错误与业务错误：

| 错误码 / 返回通道 | 标准名称与归属层 | 精确触发条件 | 客户端 / 宿主标准处置策略 |
| :--- | :--- | :--- | :--- |
| **`-32700`** | Parse error（标准语法层） | 字节流无法解析为合法 JSON | `id` 固定填 `null`（严禁从半截损坏文本里正则猜 ID） |
| **`-32600`** | Invalid Request（标准信封层） | 非 JSON 对象、缺 `jsonrpc: "2.0"`、`id` 为布尔或列表、空批请求 | 仅回传可安全确认的合法 `id`，否则填 `null`；不进业务分发 |
| **`-32601`** | Method not found（标准路由层） | 调用服务端未实现的顶层 RPC 方法（HTTP 映射为 `404`） | 核对服务端能力清单，区分顶层方法缺失与已知 `tools/call` 下的未知工具名 |
| **`-32602`** | Invalid params（参数契约层） | 缺失 `params._meta`、参数类型违背外层协议契约或请求未知工具名 | 修复客户端拼装逻辑或重新执行 `tools/list` 同步最新目录 |
| **`-32603`** | Internal error（内部故障层） | 服务端数据库断连等非预期异常 | **对外必须输出脱敏固定文案**，严禁把堆栈路径或数据库密码泄漏到 `message` |
| **`-32020` ~ `-32022`** | MCP 服务端传输/协商错误 | `-32020` HTTP 镜像头与正文不一致；`-32021` 缺失必需客户端能力；`-32022` 协议版本不支持 | 按 `error.data` 返回的 `supported` 版本或 `requiredCapabilities` 协商降级 |
| **`result.isError: true`** | **工具执行业务/护栏错误** | **信封与工具名合法，但业务规则拒止、权限不足或触发机器人安全包络拦截** | **HTTP 仍返回 `200`！将结构化原因原封交给大模型推理环在下一拍修正参数自愈** |

### 3.2 `stdio` 管道 vs `Streamable HTTP` 传输边界与双时钟背压控制

在实际系统架构选型时，`stdio` 与 `Streamable HTTP` 并非简单的“本地 vs 远程”区别，而是在分帧、取消语义、网关路由与安全边界上各有严格契约：

| 对比维度 | `stdio`（标准输入输出管道传输） | `Streamable HTTP`（现代流式单端点传输） |
| :--- | :--- | :--- |
| **进程拓扑与生命周期** | Host 父进程拉起 Server 子进程，`1:1` 独占绑定；关闭 `stdin`（EOF）即为跨平台优雅退出信号 | 独立网络服务进程，支持 `1:N` 多客户端接入与网关无状态多副本水平扩展 |
| **帧边界与编码规则** | **一行一条紧凑 UTF-8 JSON + `\n` 换行符**；`stdout` 严禁混入任何非协议日志，调试信息一律写 `stderr` | 每条请求独立发起 `POST`（`Accept` 同时声明 JSON 与 SSE）；普通响应回单 JSON，含实时进度则回 SSE 事件流并以终态结果收尾 |
| **网关前置校验顺序** | 无 HTTP 头开销，微秒级内核管道拷贝 | 固定按 `信封与 _meta 类型 -> HTTP 镜像路由头一致性 (-32020) -> 版本支持 (-32022) -> 必需能力 (-32021) -> 主体鉴权` 顺序拦截 |
| **请求取消机制** | 客户端显式发送 `notifications/cancelled` 附带目标 `requestId` | 客户端直接关闭对应请求的在途 SSE 响应流（若已派生持久化 `taskId`，则须显式调用 `tasks/cancel`） |
| **核心安全边界** | 继承父进程本地环境，须严格白名单裁剪传入子进程的环境变量与工作目录 | 本机监听必须绑死 `127.0.0.1` 并精确校验 `Origin` 头（严禁前缀匹配如 `https://ok.com*` 被 `https://ok.com.evil` 绕过，防 DNS 重绑定攻击） |
| **具身机器人典型定位** | 机载工控机内部 Python 规划核连接同机 C++ ROS 2 硬件桥接进程 | 跨车间 Wi-Fi 调度台、多机车队管理网关与远程遥操作审批中心 |

> **交互演示** 打开 Transports 并选 `2026-07-28` 版。对照 `stdio` 的逐行消息与 Streamable HTTP 的 `POST` 请求，找出 `MCP-Protocol-Version` 头对应正文 `params._meta` 中的哪个字段。 [MCP Explained · Transports](https://mcp-explained.com/#transports) · [官方传输规范](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports)

在长耗时调用期间，客户端与网关还必须实施**双时钟超时（Dual-Clock Timeout）与有限背压队列（Bounded Backpressure Queue）**：
- **空闲超时（Idle Timeout）vs 绝对总期限（Maximum Deadline）**：服务端持续发回单调递增的合法业务进度通知 `notifications/progress` 时，可以重置 `idle_timeout`（证明底层工作线程未死锁），但**绝对不能推迟从请求发起刻起算的 `max_deadline`**（且纯粹维持连接不掉线的底层空注释行 Keepalive 不算业务进度），彻底杜绝进度刷屏导致的无限挂起。
- **保终态有限缓冲**：当慢速网络导致消费速度跟不上生产速度时，有界发送队列应对同一 `progressToken` 的中间进度原地合并覆盖（并打上 `needs_refetch` 提示），**哪怕丢弃全部中间进度帧，也必须死保最终的 `result / error` 终态响应帧不被挤丢**！

### 3.3 离线微内核演练（一）：防截断 UTF-8 字节分帧器与双层错误分发器

下面的纯 Python 标准库脚本同时验证两项传输硬核契约：一是以极端的 **3 字节切片**逐块喂入含中文与转义换行的 JSON-RPC 帧（模拟内核管道在多字节汉字中间任意劈开），验证字节缓冲分帧器如何零乱码还原报文；二是验证 HTTP 镜像路由头冲突（`-32020`）优先于版本不支持报错、布尔值 ID 拦截以及机器人高度越界的双层错误隔离：

```python
import json

PROTOCOL_VERSION = "2026-07-28"


class BoundedByteFramer:
    """stdio 按行字节分帧器：先按字节累积换行再整体 UTF-8 解码，防止多字节中文被跨块截断。"""

    def __init__(self, max_frame_bytes: int = 4096) -> None:
        self.buffer = b""
        self.max_frame_bytes = max_frame_bytes

    def feed(self, chunk: bytes) -> list[dict]:
        self.buffer += chunk
        messages: list[dict] = []
        while b"\n" in self.buffer:
            raw_line, self.buffer = self.buffer.split(b"\n", 1)
            if len(raw_line) > self.max_frame_bytes:
                raise ValueError("frame_exceeds_byte_budget")
            messages.append(json.loads(raw_line.decode("utf-8")))
        if len(self.buffer) > self.max_frame_bytes:
            raise ValueError("unterminated_frame_overflow")
        return messages

    def check_clean_eof(self) -> None:
        if self.buffer:
            raise ValueError("truncated_frame_at_eof")


def dispatch_mcp_http(body: object, headers: dict[str, str] | None = None) -> tuple[int, dict | None]:
    """演示 Streamable HTTP 严格校验顺序与协议错误 vs 工具业务错误双层隔离。"""
    if type(body) is not dict or body.get("jsonrpc") != "2.0" or type(body.get("method")) is not str:
        return 400, {"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "Invalid Request"}}
    is_notification = "id" not in body
    req_id = body.get("id")
    if not is_notification and type(req_id) not in (int, str):
        return 400, {"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "Invalid ID type"}}

    params = body.get("params", {})
    meta = params.get("_meta") if type(params) is dict else None
    if type(meta) is not dict or type(meta.get("protocolVersion")) is not str:
        err = {"jsonrpc": "2.0", "error": {"code": -32602, "message": "Missing _meta.protocolVersion"}}
        if not is_notification:
            err["id"] = req_id
        return 400, err

    # 1. 先核对大小写无关的 HTTP 镜像路由头一致性 (-32020)，再检查版本号支持性 (-32022)
    if headers is not None:
        norm_h = {k.casefold(): v for k, v in headers.items()}
        if norm_h.get("mcp-protocol-version") != meta["protocolVersion"] or norm_h.get("mcp-method") != body["method"]:
            return 400, {"jsonrpc": "2.0", "id": req_id, "error": {"code": -32020, "message": "Header/body mismatch"}}

    if meta["protocolVersion"] != PROTOCOL_VERSION:
        return 400, {
            "jsonrpc": "2.0",
            "id": req_id,
            "error": {"code": -32022, "message": "Unsupported version", "data": {"supported": [PROTOCOL_VERSION]}},
        }

    if is_notification:
        return 202, None

    if body["method"] == "tools/call":
        if params.get("name") != "move_arm_z":
            return 400, {"jsonrpc": "2.0", "id": req_id, "error": {"code": -32602, "message": "Unknown tool"}}
        z_m = params.get("arguments", {}).get("z_m", 0.0)
        if z_m < 0.02:
            # 业务/物理安全越界：返回 HTTP 200 + isError=True 交由模型推理自愈，绝不抛协议异常！
            return 200, {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {"resultType": "complete", "isError": True, "content": [{"type": "text", "text": "z_m < 0.02m 触碰桌面安全下限"}]},
            }
        return 200, {"jsonrpc": "2.0", "id": req_id, "result": {"resultType": "complete", "isError": False, "content": []}}

    return 404, {"jsonrpc": "2.0", "id": req_id, "error": {"code": -32601, "message": "Method not found"}}


if __name__ == "__main__":
    wire = (json.dumps({"jsonrpc": "2.0", "id": 1, "note": "具身机械臂\n状态正常"}, ensure_ascii=False) + "\n").encode("utf-8")
    framer = BoundedByteFramer()
    decoded = []
    for idx in range(0, len(wire), 3):  # 以 3 字节极小切片喂入，验证多字节中文不被截断损坏
        decoded.extend(framer.feed(wire[idx : idx + 3]))
    framer.check_clean_eof()
    print("1. 跨块中文分帧还原:", decoded[0]["note"].replace("\n", "\\n"))

    s_bool, r_bool = dispatch_mcp_http({"jsonrpc": "2.0", "id": True, "method": "tools/call"})
    mismatch_req = {"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"_meta": {"protocolVersion": "2027-01-01"}}}
    s_hdr, r_hdr = dispatch_mcp_http(mismatch_req, {"MCP-Protocol-Version": PROTOCOL_VERSION, "Mcp-Method": "tools/call"})
    note_req = {"jsonrpc": "2.0", "method": "notifications/cancelled", "params": {"_meta": {"protocolVersion": PROTOCOL_VERSION}}}
    s_note, r_note = dispatch_mcp_http(note_req)
    call_req = {
        "jsonrpc": "2.0", "id": 3, "method": "tools/call",
        "params": {"name": "move_arm_z", "arguments": {"z_m": -0.05}, "_meta": {"protocolVersion": PROTOCOL_VERSION}},
    }
    s_biz, r_biz = dispatch_mcp_http(call_req, {"MCP-Protocol-Version": PROTOCOL_VERSION, "Mcp-Method": "tools/call"})
    print(f"2. 布尔ID拦截: {r_bool['error']['code']} | 头体冲突优先码: {r_hdr['error']['code']} | 通知状态: {(s_note, r_note)}")
    print(f"3. 物理越界双层隔离 -> HTTP {s_biz}, isError={r_biz['result']['isError']}, 提示='{r_biz['result']['content'][0]['text']}'")
```

运行上述脚本，输出如下：

```text
1. 跨块中文分帧还原: 具身机械臂\n状态正常
2. 布尔ID拦截: -32600 | 头体冲突优先码: -32020 | 通知状态: (202, None)
3. 物理越界双层隔离 -> HTTP 200, isError=True, 提示='z_m < 0.02m 触碰桌面安全下限'
```

---

## 4. 断线重连幂等令牌、不透明分页游标与私有缓存契约

### 4.1 跨 RPC 断线重连幂等令牌与退避抖动公式

当网络闪断导致一次写操作结果未知时，重连后的客户端虽然必须生成全新的 JSON-RPC `id` 以区分两次底层传输报文，但业务载荷中必须携带跨越 RPC 生命周期的**幂等令牌 `idempotency_key`**。服务端不能采用存在并发竞态漏洞的“先查内存字典再执行最后写库”写法，而必须在共享数据库的**同一个排他事务（如 SQLite `BEGIN IMMEDIATE`）**内完成三步原子核对：

1. **按 `(principal, idempotency_key)` 复合主键检索账本**：必须绑定可信调用主体 `principal`，防止租户 B 利用碰撞键窥探租户 A 的执行回执，同时允许不同主体各自独立使用 `"step_1"` 等自然键名。
2. **参数指纹防篡改比对（Argument Fingerprint Check）**：对规范化排序后的调用参数计算 SHA-256 指纹 `args_fp`。若账本已有记录且指纹完全一致，说明属于合法的断线重试，**跳过底层动作执行并直接返回落盘回执的深拷贝副本**；若账本已有该键但 `args_fp` 不一致（例如重试时偷偷把移动距离从 `0.12 m` 改成了 `0.35 m`），立即报错拒绝！
3. **带抖动的有上限指数退避（Exponential Backoff with Equal Jitter）**：当网关短暂重启导致大批机载或桌面客户端同时断流时，若全部客户端固定每隔 `1 s` 齐步重连，会瞬间形成惊群效应（Thundering Herd）再次冲垮网关。第 $k$ 次重连等待时长 $\Delta t_k$ 必须引入随机抖动打散洪峰：

$$\Delta t_k = \frac{T_k}{2} + u_k \cdot \frac{T_k}{2}, \quad \text{其中 } T_k = \min\bigl(T_{\max},\; T_0 \cdot 2^k\bigr),\; u_k \sim \mathcal{U}(0, 1)$$

### 4.2 不透明分页游标（Opaque Cursor）与缓存新鲜度边界

在拉取大型工具目录（`tools/list`）或机器人传感器资源列表（`resources/list`）时，分页与缓存同样有三条极易写错的硬边界：

- **游标必须视为完全不透明的字符串（Opaque String）**：客户端绝不能假设游标是可自增的页码整数或尝试 Base64 解码篡改它。尤其要注意真值测试陷阱（与 Python 核心课讲过的 `0.0` 陷阱一脉相承）：**如果服务端返回了 `"nextCursor": ""`（空字符串），它依然是合法的下一页游标！客户端必须严格按 `nextCursor is None`（字段省略或显式 `null`）判定翻页结束**，若误写 `if not next_cursor: break`，遇到空串游标就会提前漏读后续所有页面！同时客户端必须自设本地 `max_pages` 熔断上限，防止故障服务端返回死循环游标耗尽内存。
- **缓存新鲜度严格锚定原始接收时刻**：列表或资源读取结果附带的 `ttlMs` 必须以首次接收时刻 $t_{\text{recv}}$ 起算，仅当 $t_{\text{now}} < t_{\text{recv}} + \text{ttlMs}$ 时视为新鲜（`ttlMs == 0` 代表立即陈旧），严禁每次命中本地缓存时重置起算时间导致过期数据无限续命。
- **私有缓存凭据隔离与交互态禁存**：标记为 `cacheScope: "private"` 的结果必须将当前认证凭据摘要纳入缓存键，绝不能仅凭相同用户名就跨不同权限范围的 Token 共享缓存；而处于多轮确认途中的 `input_required` 载荷则一律禁止写入缓存。

### 4.3 异步长时任务（Tasks）终态冻结律与取消竞态边界

当一项工具操作耗时从百毫秒延伸至数十秒乃至数分钟（例如大规模代码库静态扫描，或具身底盘跨楼层长距离导航建图）时，继续让单条 HTTP 连接阻塞等待极不稳健。MCP 的 `tasks` 扩展允许服务端在双方均声明该能力后，先持久化创建任务记录并立即返回带 `taskId` 的快照信封：

```json
{
  "jsonrpc": "2.0",
  "id": 42,
  "result": {
    "resultType": "task",
    "taskId": "nav_job_8f31c9",
    "status": "working",
    "createdAt": "2026-11-17T11:20:00Z",
    "lastUpdatedAt": "2026-11-17T11:20:00Z",
    "ttlMs": 300000,
    "pollIntervalMs": 500
  }
}
```

围绕持久化 `taskId` 进行轮询（`tasks/get`）、补充交互输入（`tasks/update`）与请求终止（`tasks/cancel`）时，必须严守三条分布式状态机不变量：

1. **落盘先于返回（Persist Before Return）**：`taskId` 发往客户端前必须已在共享存储中可被 `tasks/get` 读取，绝不允许出现“刚拿到句柄去查却报任务不存在”的可见性裂口；且任务的 `ttlMs` 自创建时间起算，代表任务记录的总保留寿命而非仅指缓存间隔。
2. **终态单向冻结不可逆（Terminal State Immutability）**：活跃态 `working` 与 `input_required` 可相互演进，但一旦进入 `completed`、`failed` 或 `cancelled` 任一终态，状态即永久锁定，任何迟到的工作线程均不得再将其覆写（注意：若工具执行了业务检查并返回 `isError: true` 的结构化业务报错，任务状态仍为 `completed`，只有底层延迟协议级崩溃才记为 `failed`）。
3. **取消确认（Cancel ACK）绝不等于后台已刹停**：客户端调用 `tasks/cancel` 收到成功响应，仅证明服务端登记了取消意图；若工作线程在微秒前恰好完成了提交，最终查询结果依然会是 `completed`（完成赢下竞态）。因此，凡涉及物理运动或资源锁释放的场景，宿主界面必须在 `tasks/get` 实际观测到终态落地后，方可向操作员显示“已安全停止”。

---

## 5. 具身智能深度融合：机载硬件设备会话租约与超时安全释放

### 5.1 为什么物理机器人硬件会话必须引入“围栏租约 + 分相安全释放”？

现在让我们将整套 MCP 状态工程落地到最具挑战性的物理场景：一台由全向移动底盘（AGV）、六自由度协作机械臂与电动平行夹爪组成的实验室复合机器人，通过机载 `OnboardRobotSessionServer` 向无线网络中的高层 VLM 规划智能体暴露控制工具。在这一系统中，会话状态机直接决定着真机与实验人员的人身设备安全：

1. **独占租约与单调围栏纪元防“双脑打架”**：同一时刻绝不允许“自主家务规划 Agent”与“远程巡检诊断 Agent”同时往关节控制器塞轨迹！任何客户端在调用运动工具前，必须先通过 `acquire_lease` 获取带短有效期（如 `1500 ms`）的硬件租约与单调递增纪元号 `fencing_epoch`。一旦原控制端因 Wi-Fi 盲区失联超时、新救援端接管并拿到更高纪元号，旧控制端迟到的网络重传包将在毫秒间被围栏纪元直接拒止。
2. **断线超时后的“分相物理安全释放（Context-Aware Safe Release）”**：当机载看门狗检测到 `now_ms >= expires_ms`（宿主会话失联超时）时，究竟该如何释放硬件？初学者最容易犯的一个致命物理错误是写一行 `reset_all_actuators_to_zero()`（把所有电机断电松开、夹爪全部张开归零）。试想：**如果失联那一刻，机械臂正悬在半空中夹着一只盛满液体的玻璃烧杯，盲目“松开夹爪归零”会当场把烧杯摔得粉碎！**

真正工业级的机载会话超时安全释放，必须依据各子系统的动力学属性与实时负载状态**分相处置**：
- **移动底盘相（Chassis）**：立即下发零速度指令（`vx = 0.0 m/s, wz = 0.0 rad/s`）平顺刹停，切断动能外溢；
- **多关节机械臂相（Manipulator Arm）**：从外部轨迹跟踪态切换至**高阻尼重力补偿驻留态（`HOLD_GRAVITY_DAMPED`）**，稳稳托住当前构型悬停原地，绝不直接掉电自由下坠；
- **末端执行器相（Gripper）**：实时检查夹持状态标志——**若当前正持有物体（`holding_load == True`），必须保持夹爪闭锁夹持力（`KEEP_GRIP_LOCKED`）护住载荷**；仅在确认空载时才回退至安全待机开度，随后静候人工遥操作或新租约救援接管！

### 5.2 本机可复现验证：SQLite 幂等账本、分页游标与机载硬件超时安全释放闭环

下面我们仅使用 **Python 标准库**（含内置 `sqlite3` 事务引擎与确定性虚拟毫秒时钟），编写一套零外部依赖的可复现验证套件，一次性实测验证：**空串合法不透明游标翻页**、**Wi-Fi 丢包重试下的机械臂零叠加位移幂等保护**、**失联超时的带载护杯分相安全释放**，以及**单调围栏纪元拦截卡顿僵尸指令**四大核心机制：

```python
import hashlib
import json
import sqlite3
import tempfile
import uuid
from pathlib import Path
from typing import Callable


def collect_paginated_items(fetch_page: Callable[[dict], dict], max_pages: int = 5) -> list[str]:
    """不透明游标分页客户端：空字符串 '' 仍为合法游标，仅 None 代表终页，并设本地最大页数熔断。"""
    cursor: str | None = None
    collected: list[str] = []
    for page_idx in range(max_pages):
        req = {} if cursor is None and page_idx == 0 else {"cursor": cursor}
        resp = fetch_page(req)
        collected.extend(resp["items"])
        next_cursor = resp.get("nextCursor")
        if next_cursor is None:
            return collected
        if type(next_cursor) is not str:
            raise ValueError("invalid_cursor_type")
        cursor = next_cursor
    raise RuntimeError("pagination_budget_exceeded")


class OnboardRobotSessionServer:
    """机载硬件 MCP 有状态会话引擎：围栏纪元租约 + SQLite 断线重连幂等账本 + 超时分相安全释放。"""

    def __init__(self, db_path: str, lease_ttl_ms: int = 1500) -> None:
        self.db_path = db_path
        self.lease_ttl_ms = lease_ttl_ms
        self.chassis_vel_mps = 0.0
        self.arm_x_m = 0.30
        self.arm_mode = "IDLE"
        self.holding_beaker = False
        self.gripper_state = "OPEN"
        with self._conn() as c:
            c.executescript(
                """
                CREATE TABLE lease_state (
                    device_id TEXT PRIMARY KEY,
                    holder TEXT,
                    token TEXT,
                    fencing_epoch INTEGER,
                    expires_ms INTEGER
                );
                INSERT INTO lease_state VALUES ('mobile_manipulator_01', NULL, NULL, 0, 0);
                CREATE TABLE idempotency_ledger (
                    principal TEXT,
                    idempotency_key TEXT,
                    args_fp TEXT,
                    receipt_json TEXT,
                    PRIMARY KEY (principal, idempotency_key)
                );
                """
            )

    def _conn(self) -> sqlite3.Connection:
        return sqlite3.connect(self.db_path, isolation_level=None, timeout=5.0)

    def check_watchdog_and_safe_release(self, now_ms: int) -> str | None:
        """硬件看门狗：一旦会话租约超时，执行分相安全释放（刹停底盘、阻尼驻留机械臂、带载保压不松爪！）。"""
        conn = self._conn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute(
                "SELECT holder, expires_ms FROM lease_state WHERE device_id='mobile_manipulator_01'"
            ).fetchone()
            holder, expires_ms = row
            if holder is None or now_ms < expires_ms:
                conn.execute("COMMIT")
                return None

            conn.execute(
                "UPDATE lease_state SET holder=NULL, token=NULL WHERE device_id='mobile_manipulator_01'"
            )
            conn.execute("COMMIT")
            self.chassis_vel_mps = 0.0
            self.arm_mode = "HOLD_GRAVITY_DAMPED"
            self.gripper_state = "KEEP_GRIP_LOCKED" if self.holding_beaker else "SAFE_STANDBY_OPEN"
            return (
                f"租约超时安全释放(原持有者={holder}): 底盘速度={self.chassis_vel_mps} m/s, "
                f"机械臂={self.arm_mode}, 夹爪={self.gripper_state}"
            )
        finally:
            conn.close()

    def acquire_lease(self, principal: str, now_ms: int) -> dict:
        """申请独占硬件控制租约，签发单调递增围栏纪元号 (fencing_epoch)。"""
        self.check_watchdog_and_safe_release(now_ms)
        conn = self._conn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            holder, _, epoch, exp = conn.execute(
                "SELECT holder, token, fencing_epoch, expires_ms FROM lease_state WHERE device_id='mobile_manipulator_01'"
            ).fetchone()
            if holder is not None and now_ms < exp:
                conn.execute("COMMIT")
                raise PermissionError(f"硬件正被 {holder} 独占至 {exp} ms")
            new_epoch = epoch + 1
            new_token = f"lease_{uuid.uuid4().hex[:10]}"
            conn.execute(
                "UPDATE lease_state SET holder=?, token=?, fencing_epoch=?, expires_ms=? WHERE device_id='mobile_manipulator_01'",
                (principal, new_token, new_epoch, now_ms + self.lease_ttl_ms),
            )
            conn.execute("COMMIT")
            return {"lease_token": new_token, "fencing_epoch": new_epoch, "expires_ms": now_ms + self.lease_ttl_ms}
        finally:
            conn.close()

    def execute_motion_idempotent(
        self,
        principal: str,
        lease_token: str,
        fencing_epoch: int,
        idempotency_key: str,
        args: dict,
        now_ms: int,
    ) -> dict:
        """校验围栏纪元租约与断线重连幂等令牌：确保网络丢包重试绝不引发机械臂二次叠加位移。"""
        self.check_watchdog_and_safe_release(now_ms)
        args_fp = hashlib.sha256(json.dumps(args, sort_keys=True).encode("utf-8")).hexdigest()
        conn = self._conn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            cached = conn.execute(
                "SELECT args_fp, receipt_json FROM idempotency_ledger WHERE principal=? AND idempotency_key=?",
                (principal, idempotency_key),
            ).fetchone()
            if cached is not None:
                if cached[0] != args_fp:
                    conn.execute("COMMIT")
                    raise ValueError("idempotency_key_reused_with_different_args")
                conn.execute("COMMIT")
                replay = json.loads(cached[1])
                replay["replayed_from_ledger"] = True
                return replay

            holder, cur_tok, cur_epoch, exp = conn.execute(
                "SELECT holder, token, fencing_epoch, expires_ms FROM lease_state WHERE device_id='mobile_manipulator_01'"
            ).fetchone()
            if fencing_epoch < cur_epoch:
                conn.execute("COMMIT")
                raise PermissionError(f"僵尸指令围栏拦截: 请求 epoch={fencing_epoch} < 当前 epoch={cur_epoch}")
            if holder != principal or cur_tok != lease_token or now_ms >= exp:
                conn.execute("COMMIT")
                raise PermissionError("无效或已过期的硬件会话租约")

            self.chassis_vel_mps = args.get("chassis_vx_mps", 0.0)
            self.arm_x_m = round(self.arm_x_m + args.get("delta_x_m", 0.0), 4)
            self.arm_mode = "TRACKING"
            if args.get("grasp_beaker"):
                self.holding_beaker = True
                self.gripper_state = "CLOSED_HOLDING"

            receipt = {
                "arm_x_m": self.arm_x_m,
                "chassis_vel_mps": self.chassis_vel_mps,
                "holding_beaker": self.holding_beaker,
                "replayed_from_ledger": False,
            }
            conn.execute(
                "INSERT INTO idempotency_ledger VALUES (?, ?, ?, ?)",
                (principal, idempotency_key, args_fp, json.dumps(receipt)),
            )
            conn.execute(
                "UPDATE lease_state SET expires_ms=? WHERE device_id='mobile_manipulator_01'",
                (now_ms + self.lease_ttl_ms,),
            )
            conn.execute("COMMIT")
            return receipt
        finally:
            conn.close()


if __name__ == "__main__":
    pages = [{"items": ["ros2://imu", "ros2://lidar"], "nextCursor": ""}, {"items": ["ros2://wrist_ft"]}]
    it = iter(pages)
    all_uris = collect_paginated_items(lambda _req: next(it))
    print("1. 不透明游标分页汇总:", all_uris)

    with tempfile.TemporaryDirectory(prefix="mcp-robot-") as td:
        srv = OnboardRobotSessionServer(str(Path(td) / "session.db"), lease_ttl_ms=1500)
        lease_a = srv.acquire_lease("planner_agent_A", now_ms=100)

        cmd = {"delta_x_m": 0.12, "chassis_vx_mps": 0.45, "grasp_beaker": True}
        r1 = srv.execute_motion_idempotent("planner_agent_A", lease_a["lease_token"], lease_a["fencing_epoch"], "op_step_1", cmd, 200)
        r2_retry = srv.execute_motion_idempotent("planner_agent_A", lease_a["lease_token"], lease_a["fencing_epoch"], "op_step_1", cmd, 350)
        print(f"2. 断线重连幂等核验 -> 首次 x={r1['arm_x_m']}m | 重试 x={r2_retry['arm_x_m']}m (重放回执={r2_retry['replayed_from_ledger']})")

        release_log = srv.check_watchdog_and_safe_release(now_ms=2000)
        print("3.", release_log)

        lease_b = srv.acquire_lease("recovery_agent_B", now_ms=2100)
        try:
            srv.execute_motion_idempotent("planner_agent_A", lease_a["lease_token"], lease_a["fencing_epoch"], "op_zombie", cmd, 2150)
        except PermissionError as exc:
            print(f"4. 围栏纪元防双脑冲突 -> 新租约 epoch={lease_b['fencing_epoch']} | 成功拦截: {exc}")
```

在本地运行上述脚本，终端将输出如下精确一致的验证日志：

```text
1. 不透明游标分页汇总: ['ros2://imu', 'ros2://lidar', 'ros2://wrist_ft']
2. 断线重连幂等核验 -> 首次 x=0.42m | 重试 x=0.42m (重放回执=True)
3. 租约超时安全释放(原持有者=planner_agent_A): 底盘速度=0.0 m/s, 机械臂=HOLD_GRAVITY_DAMPED, 夹爪=KEEP_GRIP_LOCKED
4. 围栏纪元防双脑冲突 -> 新租约 epoch=2 | 成功拦截: 僵尸指令围栏拦截: 请求 epoch=1 < 当前 epoch=2
```

请细看第 2、3、4 行结果：当 `planner_agent_A` 因网络丢包重发 `op_step_1` 时，机械臂稳稳停在 `0.42 m` 而未发生灾难性的二次叠加前冲（`0.54 m`）；当 `2000 ms` 租约超时触发看门狗时，底盘立即刹停至 `0.0 m/s`，机械臂切入重力阻尼驻留，同时夹爪智能维持 `KEEP_GRIP_LOCKED` 保住了半空中的烧杯；而当救援端接管推进至 `epoch = 2` 后，旧规划端的迟到僵尸指令被围栏纪元一举拦截！

---

## 6. 具身连接点：从本章通往机器人技术栈

本章深挖的协议分帧、幂等账本与硬件租约机制，直接构成了具身智能体跨进程与跨网络通信的工程脊梁：

- **底层硬实时看门狗与生命周期节点（Lifecycle Nodes）**：本章在 MCP 应用层实现的 `EXPIRED_SAFE_HOLD` 超时驻留，往下直接衔接 ROS 2 Managed Lifecycle 节点状态机与 C++ 实时控制环中的毫秒级硬件看门狗，详见 [02 · 实时控制与现代 C++20](../../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 与 [03 · ROS 2、DDS 通信与控制系统](../../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md)。
- **多智能体网关鉴权与多跳凭据隔离**：当车间总控网关同时代理多台机械臂与仓库数据库的 MCP 服务时，如何防范入站 Bearer Token 越权透传与工具描述符篡改漂移，详见下一专题 [07 · 工具授权与发布治理](./07-工具授权与发布治理.md)。
- **高并发服务化流式传输与背压调优**：`Streamable HTTP` 下的 SSE 流控、反向代理禁用缓冲（`X-Accel-Buffering: no`）与连接池治理，与大模型推理网关一脉相承，详见 [03 · 推理与服务化](../../llm-engineering/03-推理与服务化.md) 及 [02-1 · API 调用密钥与失败处理](../../llm-engineering/02-1-API调用密钥与失败处理.md)。
- **真机遥操作接管切换协议**：当租约超时进入 `HOLD_GRAVITY_DAMPED` 安全悬停后，人类安全员如何无缝申请高优先级租约完成遥操作脱困，详见 [13 · 人机协同](../01-核心章节/13-人机协同.md) 与 [08 · 遥操作与 Sim2Real 真机部署](../../embodied-core/13-Whole-Body-Teleop-and-Sim2Real-Safety.md)。

---

## 7. 常见误区

- **对 `stdio` 管道按每次 `read()` 的原始分块直接 `.decode("utf-8")`**：忽略操作系统管道可能切在多字节中文 UTF-8 字符中间或粘连多行，导致偶发解码崩溃；必须先按字节缓冲寻找 `\n` 换行符并校验单帧字节上限后再解码。
- **在 Python 中用 `isinstance(msg["id"], int)` 校验 JSON-RPC 请求 ID**：忘记 `bool` 继承自 `int`，导致非法的 `"id": true` 绕过协议信封拦截。
- **将网络超时或收到取消通知 ACK 等同于“远端未产生副作用或已停机”**：未建立绑定 `(principal, idempotency_key, args_fp)` 的事务级幂等回执账本就盲目重放增量动作，引发重复扣款或机械臂二次碰撞。
- **用 `if not next_cursor:` 判断分页结束**：将合法的不透明空字符串游标 `""` 当成终页提前退出，导致漏读后续工具或传感器资源目录。
- **机载硬件会话超时后无脑执行“全电机断电与夹爪张开归零”**：忽略大臂自重下坠与夹爪当前持物状态，导致原本可控的通信中断演变为摔碎实验器皿的物理事故。

---

## 小结

- **四层状态解耦**：严格隔离单拍请求元数据 `params._meta`、在途 RPC 流关联、HMAC 签名的多轮输入状态令牌 `requestState`，以及持久化共享的后台任务与硬件会话租约。
- **严谨传输与错误分层**：`stdio` 坚守字节级换行分帧与 `stdout` 零杂音铁律，`Streamable HTTP` 严格按顺序核验信封、镜像路由头（`-32020`）与协议版本（`-32022`），并将模型可自愈的业务/物理安全越界装入 `result.isError: true` 与底层协议异常彻底解耦。
- **幂等重连与具身安全租约**：通过指数退避抖动、不透明分页游标、原子事务幂等账本、单调递增围栏纪元（`fencing_epoch`）以及带载保压的分相超时安全释放（`check_watchdog_and_safe_release`），确保智能体跨越不可靠网络操控物理世界时依然稳若磐石。

---

## 练习与参考答案

1. **为什么在基于 `stdio` 传输的 MCP 客户端或服务端中，不能每次从管道读出一段字节流就直接调用 `chunk.decode("utf-8")` 解析 JSON？正确的分帧器必须包含哪三项保护？**
   - **参考答案**：底层管道是无消息边界的字节流，单次读取既可能把一个 3 字节的 UTF-8 中文字符劈成两半引发 `UnicodeDecodeError`，也可能一次读入多条粘连消息或半截残缺 JSON。正确的分帧器必须：① 先在原始 `bytes` 缓冲区上累积并按 `\n` 切出完整单行后再解码 UTF-8；② 限制单帧与未完结缓冲区的最大字节配额（防无换行恶意长流撑爆内存）；③ 在收到 EOF 时检查残余缓冲区是否为空，显式报错截断帧而非静默丢弃。
2. **当 `Streamable HTTP` 服务端收到一条请求，其 HTTP 路由头写着 `MCP-Protocol-Version: 2026-07-28`，但 JSON 正文 `params._meta.protocolVersion` 却填着不受支持的 `"2027-01-01"` 时，应先报什么错误码？为什么不能与工具执行期的 `isError: true` 混用？**
   - **参考答案**：按固定前置校验顺序，服务端在核验完基础信封与元数据类型后，必须先比对 HTTP 镜像路由头与正文真值的一致性，因此应立即返回 HTTP `400` 与协议错误码 `-32020`（Header/body mismatch），绝不能让未知版本错误 `-32022` 掩盖网关路由头与正文分裂的安全隐患。而 `isError: true` 仅用于协议信封与工具名完全合法、但在执行业务逻辑或运动学护栏检查时发现参数越界的场景，此时返回 HTTP `200` 可让大模型读懂具体越界原因并在下一轮自主修正参数。
3. **假设智能体调用 `move_arm_delta(delta_x_m=0.12)` 时遭遇车间 Wi-Fi 闪断超时，重连后换用新 JSON-RPC `id` 重试。若重试时模型把参数改成了 `delta_x_m=0.20` 却复用了同一个 `idempotency_key`，服务端应如何处置？**
   - **参考答案**：服务端在数据库排他事务中按 `(principal, idempotency_key)` 查出历史记录后，必须比对本次参数的规范化 SHA-256 指纹 `args_fp` 与原记录指纹是否相等。若完全一致则不驱动电机、直接重放原回执副本；一旦发现同一幂等键下参数被篡改（`0.20 != 0.12`），必须立即抛出参数冲突异常拒绝执行，严防用旧幂等键夹带未获授权的新位移量。
4. **在具身复合机器人通过 MCP 接受无线中控调度的场景下，单靠 `lease_token` 超时过期为什么仍可能发生“旧控制端僵尸指令乱入”？超时触发安全释放时为何必须区分底盘、机械臂与带载夹爪？**
   - **参考答案**：若旧控制端因进程停顿或网络排队延迟，在租约刚过期的瞬间已有报文在途，或系统在时钟边界发生并发竞态，仅核对时间容易出现漏网之鱼；引入每次发租单调递增的围栏纪元号 `fencing_epoch` 后，一旦新救援端取得更高纪元，任何携带较小 `epoch` 的迟到报文都会被确定性拦截。超时释放时，底盘须清零速度防撞人，机械臂须进入重力阻尼驻留防下坠砸台，而正夹持烧杯等物体的夹爪必须维持闭锁力（`KEEP_GRIP_LOCKED`），否则盲目松爪归零会直接引发高空坠物损毁。

---

## 参考与来源

- JSON-RPC Working Group. *JSON-RPC 2.0 Specification* (`jsonrpc.org/specification`).
- Model Context Protocol Specification. *Transports (`stdio` & `Streamable HTTP`), Cancellation, Progress & Pagination* (`modelcontextprotocol.io`).
- Kleppmann, M. (2017). *Designing Data-Intensive Applications* (第 8–9 章：不可靠网络、进程暂停与单调递增围栏令牌 Fencing Tokens). O'Reilly Media.
- 站内延伸衔接：[10 · 模型上下文协议（MCP）](../01-核心章节/10-模型上下文协议-MCP.md) · [07 · 工具授权与发布治理](./07-工具授权与发布治理.md) · [03 · ROS 2、DDS 通信与控制系统](../../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md)
