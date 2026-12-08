# 14 · Web 通信基础、FastAPI 具身推理服务与 API 安全边界

> **学习目标**：从零看懂客户端—服务器（Client–Server）请求响应循环与 HTTP 原始报文结构，掌握 HTTP 方法幂等性、URL 路径与查询参数分工、标准状态码语义；理解 Flask、Django、FastAPI 三大框架选型逻辑，掌握基于 Pydantic 的外部输入契约验证与“协议适配层 / 领域推理层”分层设计；熟练使用 `requests`（含连接复用、认证头、显式 `timeout` 与幂等退避重试）及标准库调用 API，建立认证、授权与防注入安全红线，并亲手跑通具身智能 `/v1/act` 远端动作块推理闭环。

> **前置建议**：[04 · 内置数据结构与常用容器](./04-Data-Structures.md) · [06 · 模块、包、虚拟环境与依赖管理](./06-Modules-and-Packages.md) · [08 · 文件、目录、CSV、JSON 与二进制](./08-File-Handling.md) · [12 · 线程、进程与异步并发](./12-Concurrency.md)

---

## 1. 客户端—服务器模型与 HTTP 报文解剖：网络上的“外交照会”

### 1.1 请求—响应循环与 HTTP 原始报文透视

哪怕你从未写过一行网站代码，每天打开网页、刷新手机天气或调用大模型接口时，底层都在重复同一个**客户端—服务器（Client–Server）请求—响应循环**：

- **客户端（Client）**：主动发起询问的一方——既可以是人类面前的浏览器，也可以是一台正在巡检的宇树四足机器人机载电脑上的 Python 脚本。
- **服务器（Server）**：在固定网络地址与端口上持续监听、接收请求、执行计算或读写数据库，并按约定格式发回结果的一方。

两者跨越网线或 Wi-Fi 交谈所使用的通用语言，就是 **HTTP（HyperText Transfer Protocol，超文本传输协议）**。剥掉一切神秘感，一次经典的 HTTP/1.1 通信其实就是客户端发出一封格式严谨的**纯文本报文**，服务器回敬另一封结构对称的报文。

假设机载 Python 程序向局域网算力服务器请求推理动作，发出的 **HTTP 请求（Request）** 长这样：

```http
POST /v1/act HTTP/1.1
Host: infer.lab.local:8000
Authorization: Bearer eyJhbGciOiJIUzI1NiIs...
Content-Type: application/json
Content-Length: 67

{"robot_id": "arm-01", "qpos_rad": [0.0, -1.2, 1.5, 0.0, 0.8, 0.0]}
```

算力服务器在 GPU 上算完后，发回的 **HTTP 响应（Response）** 长这样：

```http
HTTP/1.1 200 OK
Content-Type: application/json; charset=utf-8
Content-Length: 98

{"horizon": 2, "action_chunk": [[0.0, -1.0, 1.3, 0.0, 0.7, 0.0], [0.0, -0.8, 1.1, 0.0, 0.6, 0.0]]}
```

请对照上面两段报文，记住任何 HTTP 消息雷打不动的**四段式解剖结构**：

1. **起始行（Start Line）**：请求报文第一行写清 **`方法 路径 协议版本`**（如 `POST /v1/act HTTP/1.1`）；响应报文第一行写清 **`协议版本 状态码 状态短语`**（如 `HTTP/1.1 200 OK`）。
2. **首部字段（Headers）**：紧随其后的若干行 `Key: Value` 元信息，交代主机名、身份凭证（`Authorization`）、正文格式（`Content-Type`）与字节长度（`Content-Length`）。
3. **一个空行（Blank Line）**：注意看 `Content-Length` 下方那一行空白！它是区分“信封表面元信息”与“信瓤正文”的硬分界线。
4. **消息体 / 载荷（Body / Payload）**：空行下方真正携带的业务数据（现代 API 最常用第 08 章学过的 UTF-8 JSON 文本；`GET` 请求通常没有 Body）。

### 1.2 URL 结构拆解：Path 参数定位个体 vs Query 参数过滤集合

客户端靠 **URL（统一资源定位符）** 指明要访问哪台机器上的哪个资源。拆解一条完整 URL：

```text
https://infer.lab.local:8000/v1/robots/arm-01/logs?level=error&limit=10
└─┬─┘   └──────┬──────┘ └─┬┘ └─────────┬─────────┘ └─────────┬────────┘
协议(Scheme) 主机(Host) 端口      路径(Path)           查询参数(Query)
```

设计 REST 风格 API 路由时，初学者最容易混淆 **Path 参数（路径变量）** 与 **Query 参数（问号后的键值对）**。分工准则其实非常清晰：

- **Path 参数用于唯一定位某个具体资源**：例如 `GET /v1/robots/arm-01` 中的 `arm-01` 是机器人的唯一编号，缺少它路径就不完整；若找不到该编号，服务器直接返回 `404 Not Found`。
- **Query 参数用于对资源集合做筛选、排序或分页**：例如 `GET /v1/robots?zone=lab-b&status=online&limit=20`，访问的目标集合仍是 `/v1/robots`；若没有符合筛选条件的机器，服务器应返回 `200 OK` 搭配空列表 `[]`，而不是报 `404`。

### 1.3 五大 HTTP 方法与“幂等性”契约

起始行里的 **HTTP Method（请求方法）** 表达客户端希望对目标资源执行什么性质的操作。生产工程中最核心的五个方法如下：

| HTTP 方法 | 标准语义 | 常带 Body 吗？ | 幂等性（Idempotent） | 典型 API 场景示例 |
| :--- | :--- | :--- | :--- | :--- |
| **`GET`** | **只读获取**资源当前状态（绝不应产生修改副作用） | 否 | **是**（且安全只读） | `GET /v1/robots/arm-01` 查询关节状态 |
| **`POST`** | **新建子资源**，或**触发一次计算/动作执行** | 是 | **否** | `POST /v1/tasks` 创建抓取任务；`POST /v1/act` 触发模型推理 |
| **`PUT`** | 用请求体**完整替换**目标资源的全部状态 | 是 | **是** | `PUT /v1/robots/arm-01/mode` 将控制模式设为 `"estop"` |
| **`PATCH`** | 对目标资源的若干字段做**局部修改** | 是 | 视实现而定（通常按非幂等谨慎对待） | `PATCH /v1/robots/arm-01` 仅更新备注名称 |
| **`DELETE`** | **删除**目标资源 | 少见 | **是** | `DELETE /v1/tasks/task-99` 取消并移除任务 |

表格中有一个贯穿分布式系统与机器人的核心概念——**幂等性（Idempotency）**：**同一个请求执行 1 次，与因为网络卡顿重复发送并执行 10 次，服务器资源的最终状态完全相同**。

为什么零基础学 Web 必须先懂幂等性？试想 Wi-Fi 信号抖动导致响应超时：
- 如果你发的是 **`PUT /v1/robots/arm-01/mode` 设为急停 `"estop"`**（幂等），客户端放心大胆自动重发 3 次，机器依然安全停在 `"estop"` 状态。
- 如果你发的是 **`POST /v1/base/move_forward`“向前走 0.5 米”**（非幂等相对增量！），客户端一旦盲目自动重试 3 次，机器人可能一头撞穿实验室玻璃墙！在具身 API 设计中，要么优先采用“目标绝对位姿”（天然幂等），要么为非幂等 `POST` 携带唯一请求号 `Idempotency-Key` 让服务端去重。

### 1.4 状态码语义家族：为什么绝不能“报错也返 200 OK”？

响应起始行里的三位数字 **HTTP 状态码（Status Code）**，是全世界网络基础设施共通的“交通信号灯”：

- **`2xx` 成功**：`200 OK`（请求成功）；`201 Created`（`POST` 成功创建了新资源）。
- **`4xx` 客户端责任错误（改好请求前别盲目重试！）**：
  - `400 Bad Request`：JSON 括号没闭合等报文语法硬伤；
  - `401 Unauthorized`：**未认证**——没带凭证或令牌已失效（“我不知道你是谁”）；
  - `403 Forbidden`：**无权限**——身份已核实，但你无权操控这台设备（“我知道你是谁，但你不准碰它”）；
  - `404 Not Found`：请求的 URL 路径或目标实体不存在；
  - `422 Unprocessable Content`：JSON 语法完好，但**数据校验未通过**（如 6 轴机械臂只传了 4 个角度，或数值超出了物理限位——FastAPI 默认用它报告校验失败）；
  - `429 Too Many Requests`：调用频率触发限流保护（Rate Limit）。
- **`5xx` 服务端责任故障**：
  - `500 Internal Server Error`：服务端代码抛出了未捕获的异常（Bug）；
  - `503 Service Unavailable`：服务暂时不可用（例如具身大模型正在往显存加载权重，或 GPU 推理队列已满）；
  - `504 Gateway Timeout`：网关等待后端推理超时。

> **工程反模式警告**：不少野生接口不管发生什么错误，HTTP 状态码一律返回 `200 OK`，再在 JSON 里塞一个 `{"code": -1, "success": false, "msg": "参数错误"}`。**请彻底摒弃这种做法！** 它等于给救护车刷上普通私家车牌——反向代理网关、云监控大盘、负载均衡熔断器以及客户端的 `raise_for_status()` 全都靠真实 HTTP 状态码识别故障；把错误伪装成 `200` 会让整条自动化运维防线瞬间失明。

### 1.5 跨学科隐喻与具身融合：算力脐带与控制频率的物理红线

如果把一次 HTTP 调用比作两国使馆递交**外交照会信封**：起始行与 Headers 是信封封面上的收件地址、火漆印鉴与公文规格；收发室门卫（Web 框架与网关）甚至不用拆读内文核心机密，光看封面就能拦下伪造印鉴的信件（`401`）或超重包裹（`413`），只有合规信件才会拆封送交内阁智囊团（Python 领域模型）。

在今天的具身智能实验室里，这条 HTTP 连接正是连接**机载小脑**与**远端算力大脑**的“数字脐带”。像 **OpenVLA**、**π₀（Pi-Zero）** 这类视觉-语言-动作（VLA）基座模型动辄拥有数十亿参数，而装在机械臂底座或四足机器人背上的边缘计算盒受限于功耗、散热与显存，难以独立实时运行。最主流的工业部署范式正是：

```text
[机器人机载电脑 (Python Client)]              [局域网 GPU 工作站 (FastAPI Server)]
  采集 RGB 图像 + 关节角 qpos  ── POST /v1/act ──▶  RTX 4090 / A100 运行 VLA 模型
  底层 500~1000 Hz 插值跟踪    ◀─ 200 OK (动作块) ─  一次推理输出未来 K 步 Action Chunk
```

这里必须划清一条关乎物理安全的**延迟硬边界**：
- **高层语义与动作块推理（5–30 Hz，周期 `33~200 ms`）**：非常适合走局域网 **FastAPI（HTTP + JSON）**。一次请求发去当前相机帧与语言指令 `"pick up the red mug"`，算力站耗时约 `20~60 ms` 返回未来 `K=16` 步的**动作块（Action Chunk）**，完全来得及衔接。
- **底层电机力矩与阻抗闭环（500–1000 Hz，周期 `1~2 ms`）**：**绝对禁止走 HTTP/JSON！** TCP 拥塞重传、Wi-Fi 信号微抖或 JSON 文本解析带来的十几毫秒毛刺，足以让高速运动中的机械臂发生剧烈震颤甚至打坏减速器。毫秒级底层闭环必须留在机载本机，通过 C++ 实时线程、共享内存或 ROS 2 DDS 总线完成；若跨机传输高频连续传感器流，也应进一步选用 gRPC（Protobuf 二进制序列化）或 WebSocket 长连接，而非一问一答的短连接 JSON。

---

## 2. Python Web 框架选型与 FastAPI 具身推理服务架构

### 2.1 三大主流框架客观选型地图：Flask、Django 与 FastAPI

理解了底层 HTTP 报文，我们并不需要每次都手写字符串去拆信封——**Web 框架**会自动帮我们完成路由分发、请求解析、数据校验与响应编码。Python 生态有三座久经考验的里程碑框架：

| 维度 | Flask | Django | FastAPI |
| :--- | :--- | :--- | :--- |
| **核心定位** | **轻量微内核**（按需自由拼装组件） | **全栈“自带电池”全家桶** | **现代类型驱动异步 API 框架** |
| **运行协议** | WSGI（传统同步模型为主） | WSGI / ASGI 双支持 | **原生 ASGI**（高并发异步 IO 友好） |
| **内置装备** | 路由 + Jinja2 模板，其余自选 | 内置 ORM、Admin 后台、Auth、迁移 | 内置 **Pydantic 强校验** + **自动 OpenAPI 文档** |
| **最适场景** | 轻量内部工具、教学原型、小型同步微服务 | 多表复杂业务后台、内容管理与权限系统 | **AI / 大模型 / 具身智能推理接口**、高性能数据微服务 |

选型没有绝对优劣：如果你要一周内搭起带管理员后台、用户权限表与工单审批的机器人资产管理系统，**Django** 省心省力；但如果你要将 PyTorch 训练好的具身策略模型封装成低开销、强类型校验、自带交互调试文档的 HTTP 推理微服务，**FastAPI** 已是当今 AI 工程界的事实标准。

### 2.2 外部输入永不可信：为什么光写类型提示拦不住坏数据？

在第 01 章和第 03 章我们学过，Python 函数签名里的类型提示（如 `def infer(qpos: list[float])`）在默认运行时**只是一纸君子协定**——如果上游客户端发来的 JSON 里把关节角传成了字符串 `["bad"]`、少传了两个关节，甚至塞进了会导致电机驱动器崩溃的 `NaN`（非数字）或 `999.0` 弧度，普通 Python 函数会照单全收，直到在矩阵深处炸出难以排查的 `500` 崩溃，甚至下发危险控制量！

**Web 安全与可靠性的第一公理：一切外部输入（Path、Query、Headers、JSON Body）在通过服务端边界校验前，统统视为不可信。**

FastAPI 借助 **Pydantic** 库，把 Python 类型提示真正变成了**运行时铁门禁**：每当请求抵达，Pydantic 会自动解析 JSON，逐字段核查类型、列表长度、数值区间、枚举取值与自定义物理约束；一旦不合规，甚至不会进入你的业务函数，当场自动返回结构清晰的 `422 Unprocessable Content` 报错清单。

### 2.3 协议适配层 vs 纯 Python 领域层：解耦的 FastAPI `/v1/act` 范例

写 Web 服务最忌讳把数据库查询、PyTorch 张量运算和 HTTP 状态码搅成一锅粥。优秀的工程架构严格划分为两层：

1. **纯 Python 领域推理层（Domain Layer）**：只接收干净的 Python 内置类型或数组，专注算法与业务不变量，不导入任何 `fastapi` 模块——这意味着同一套函数既能挂在 HTTP 接口后对外服务，也能直接被本地评测脚本或 ROS 2 节点零修改调用！
2. **HTTP 协议适配层（Adapter Layer）**：由 Pydantic 模型与 FastAPI 路由函数组成，只负责“校验拆包 → 调用领域函数 → 将结果或领域异常翻译成标准 HTTP 状态码”。

下面展示一个结构完整的具身动作推理服务 `vla_server.py`（注：运行该示例需在项目虚拟环境中安装依赖 `python3 -m pip install "fastapi[standard]" pydantic`，并用 `fastapi dev vla_server.py` 启动；启动后浏览器访问 `/docs` 即可打开自动生成的交互式测试面板）：

```python
import math
from typing import Literal
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field, field_validator


# ========== 1. 纯 Python 领域推理层（零 Web 框架耦合，随处可测可复用） ==========
class ModelNotReadyError(RuntimeError):
    """当 GPU 权重尚未加载完毕时抛出的纯领域异常。"""


def predict_action_chunk(
    qpos_rad: list[float],
    instruction: str,
    mode: str,
    horizon: int = 4,
) -> list[list[float]]:
    """根据当前 6 轴关节角与语言指令，推算未来 horizon 步的目标动作块。"""
    if not instruction.strip():
        raise ValueError("语言指令不能为空白字符串")
    scale = 0.85 if mode == "joint_delta" else 0.95
    chunk: list[list[float]] = []
    curr = list(qpos_rad)
    for _ in range(horizon):
        curr = [round(q * scale, 4) for q in curr]
        chunk.append(curr)
    return chunk


# ========== 2. Pydantic 数据契约层（在系统边界拦截畸形与越界物理输入） ==========
class ActRequest(BaseModel):
    robot_id: str = Field(..., min_length=1, max_length=64, examples=["ur5e-bench-01"])
    qpos_rad: list[float] = Field(..., min_length=6, max_length=6)
    instruction: str = Field(..., min_length=1, max_length=256)
    mode: Literal["joint_delta", "ee_pose"] = "joint_delta"

    @field_validator("qpos_rad")
    @classmethod
    def check_physical_joint_bounds(cls, values: list[float]) -> list[float]:
        for idx, angle in enumerate(values):
            if not math.isfinite(angle) or abs(angle) > 3.1416:
                raise ValueError(f"joint[{idx}]={angle} 超出安全关节限位 [-pi, +pi] rad")
        return values


class ActResponse(BaseModel):
    robot_id: str
    horizon: int
    action_chunk: list[list[float]]


# ========== 3. FastAPI HTTP 协议适配层 ==========
app = FastAPI(title="Embodied VLA Inference Service", version="1.0.0")


@app.get("/health")
async def health_check() -> dict[str, str]:
    """供负载均衡与机载守护进程探活的轻量幂等接口。"""
    return {"status": "ok"}


@app.post("/v1/act", response_model=ActResponse, status_code=200)
async def infer_action(req: ActRequest) -> ActResponse:
    try:
        chunk = predict_action_chunk(
            qpos_rad=req.qpos_rad,
            instruction=req.instruction,
            mode=req.mode,
        )
    except ModelNotReadyError as exc:
        # 将领域异常准确映射为 503 服务暂不可用，提示客户端稍后重试
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return ActResponse(robot_id=req.robot_id, horizon=len(chunk), action_chunk=chunk)
```

> **协程阻塞提醒**（衔接第 12 章）：上面路由写成了 `async def`，非常适合等待异步网络或异步推理引擎；如果你的模型推理函数是纯同步 CPU/GPU 密集型阻塞调用且耗时数十毫秒，在 FastAPI 中直接将路由定义为普通 `def infer_action(...)` 反而更稳妥（FastAPI 会自动将其放入独立线程池执行，避免卡死主事件循环）。

---

## 3. 用 Python 调用 HTTP API：客户端视角与生产救命铁律

### 3.1 客户端工具箱：`urllib.request`、`requests` 与异步 `httpx`

站在机器人机载端，用 Python 作为客户端向远端服务发 HTTP 请求，主要有三套工具可选：

- **标准库 `urllib.request`**：Python 出厂自带、零外部依赖，适合极简环境、启动自检脚本或受限嵌入式容器（第 5 节实战我们将亲手用它跑通回环）。
- **第三方库 `requests`**：Python 同步 HTTP 客户端的经典标杆，API 极其人性化，自动处理连接池、编码与 JSON 序列化。
- **第三方库 `httpx`**：API 风格与 `requests` 高度相似，但同时提供同步 `httpx.Client` 与原生异步 `httpx.AsyncClient`。**如果你在 `asyncio` 异步协程里发请求，必须使用 `httpx.AsyncClient`（或 `aiohttp`），绝不能在 `async def` 里直接调用同步阻塞的 `requests`！**

### 3.2 `requests.Session`、认证头与 `timeout` 生产救命铁律

很多入门教程只教你写一行 `requests.get(url)`，这种写法一旦搬上真机控制回路，立刻会埋下三颗工程地雷：

1. **救命铁律一：永远显式传入 `timeout=(connect_timeout, read_timeout)`！**
   `requests` 默认 `timeout=None`，意思是**天荒地老无限死等**！如果算力服务器网卡掉线或进程死锁，不带 `timeout` 的那一行调用会让你的机器人主控制线程永远卡死在原地。生产代码必须传入二元组，如 `timeout=(1.5, 3.0)`：最多花 `1.5` 秒完成 TCP 握手建连，建连后最多等 `3.0` 秒读取首字节响应；超时立即抛出异常，触发机载安全悬停保护！
2. **救命铁律二：高频请求一律复用 `requests.Session()`！**
   每次裸调 `requests.post()` 都会重新经历 TCP 三次握手（HTTPS 还要加 TLS 握手），平白浪费十几个毫秒。使用 `with requests.Session() as session:` 会在底层保持 TCP 长连接（Keep-Alive），将局域网多轮推理的通信开销压到最低。
3. **救命铁律三：凭证放 `Authorization` 请求头，且只对幂等瞬时故障做退避重试！**
   API 密钥（Token）**严禁拼在 URL 查询参数 `?token=secret` 里**——因为完整 URL 会被明文记录进网关访问日志、代理服务器历史和报错堆栈中；应当通过 `headers={"Authorization": f"Bearer {api_token}"}` 传输，且打日志时主动脱敏。遇到失败时，`400/401/403/422` 属于客户端自身问题，重试百遍也是错；只有幂等请求遭遇网络瞬断或 `502/503/504` 时，才执行带上限的**指数退避重试（Exponential Backoff）**。

下面是一段可直接复用的生产级 `requests` 客户端函数模板：

```python
import time
import requests


def fetch_robot_telemetry(
    session: requests.Session,
    base_url: str,
    robot_id: str,
    api_token: str,
) -> dict:
    """复用 TCP 连接池，携带 Bearer 令牌、双阶段超时与幂等指数退避获取遥测数据。"""
    url = f"{base_url.rstrip('/')}/v1/robots/{robot_id}/telemetry"
    headers = {"Authorization": f"Bearer {api_token}"}

    for attempt in range(1, 4):
        try:
            resp = session.get(
                url,
                params={"include_joints": "true"},  # 自动安全编码为 ?include_joints=true
                headers=headers,
                timeout=(1.5, 3.0),                 # (建连上限 1.5s, 读响应上限 3.0s)
            )
            # 1. 若为 4xx 客户端错误（如 401 令牌错、404 机器不存在），不重试直接抛异常
            if 400 <= resp.status_code < 500:
                resp.raise_for_status()

            # 2. 若为 502/503/504 服务端瞬时过载且尚有重试次数，按 0.2s, 0.4s 指数退避
            if resp.status_code in {502, 503, 504} and attempt < 3:
                time.sleep(0.2 * (2 ** (attempt - 1)))
                continue

            resp.raise_for_status()
            return resp.json()
        except (requests.ConnectTimeout, requests.ReadTimeout, requests.ConnectionError):
            if attempt == 3:
                raise
            time.sleep(0.2 * (2 ** (attempt - 1)))

    raise RuntimeError("Unreachable")
```

（若发送 JSON 请求体，只需把 `session.get(..., params=...)` 换成 `session.post(url, json=payload_dict, headers=headers, timeout=(1.5, 3.0))`——注意传给关键字参数 `json=` 而非 `data=`，`requests` 会自动完成 `json.dumps` 并填好 `Content-Type: application/json`。）

### 3.3 延伸视角：网页数据采集（Web Scraping）的工程与合规底线

当你需要从公开网页收集具身评测榜单或硬件参数说明书时，请按以下优先级行动：**第一选择永远是寻找站点提供的官方公开 JSON API 或数据下载包**；只有在确无 API 且站点服务条款（ToS）与 `robots.txt` 明确允许的前提下，才对静态 HTML 做礼貌抓取：

- 标明诚实的 `User-Agent` 联系方式、设置显式 `timeout` 并通过令牌桶严格限制请求速率（切勿用粗糙的随机 `sleep` 代替并发与限速控制）；
- 使用成熟的 HTML DOM 解析器（如 `BeautifulSoup` 或 `lxml`）按标签结构提取数据，**绝不要试图用一条正则表达式去硬匹配整页 HTML**。

---

## 4. 认证、授权与 Web 安全红线：守住机器人的控制权

一旦机器人推理服务或管理后台接入网络，安全就不再是纯软件问题，而是关乎物理碰撞与设备损毁的底线工程。

### 4.1 密码存储与凭证核验：慢哈希 KDF 与恒定时间比对

如果系统需要存储操作员账户密码，请刻下两条铁律：**第一，绝不明文落盘；第二，绝不能只用裸 `SHA-256` 或 `MD5` 快速哈希直接存密码！** 现代显卡每秒能暴力计算上百亿次 `SHA-256`，一旦数据库泄露，常见密码几秒内就会被彩虹表和字典撞破。

正确做法是使用**专为密码设计的慢速密钥派生函数（KDF）**，如工业界首选的 **Argon2id**（`argon2-cffi` 库）、**bcrypt**，或 Python 标准库 `hashlib` 自带的内存硬哈希 **`scrypt`**，为每个密码生成独立的随机盐（`salt`），并在验证时使用 `hmac.compare_digest` 进行**恒定时间比对**（防止攻击者通过微秒级返回快慢猜出前几位字符）：

```python
import hashlib
import hmac
import os


def hash_password(password: str) -> str:
    """生成 16 字节随机盐并用慢速内存硬函数 scrypt 派生安全摘要。"""
    salt = os.urandom(16)
    digest = hashlib.scrypt(
        password.encode("utf-8"), salt=salt, n=2**14, r=8, p=1, dklen=32
    )
    return f"{salt.hex()}:{digest.hex()}"


def verify_password(password: str, stored_record: str) -> bool:
    """提取原盐复算摘要，并用 compare_digest 恒定时间比对防御时序侧信道。"""
    salt_hex, expected_hex = stored_record.split(":", maxsplit=1)
    candidate = hashlib.scrypt(
        password.encode("utf-8"),
        salt=bytes.fromhex(salt_hex),
        n=2**14,
        r=8,
        p=1,
        dklen=32,
    )
    return hmac.compare_digest(candidate.hex(), expected_hex)


record = hash_password("RobotSafe#2026")
print("正确口令核验:", verify_password("RobotSafe#2026", record))  # True
print("错误口令核验:", verify_password("123456", record))          # False
```

### 4.2 会话管理权衡：服务端 Session/Cookie、JWT 与 OAuth 2.0

用户登录或机载节点鉴权通过后，后续每次 HTTP 请求如何证明身份？主流架构有三种机制，各有适用边界：

1. **服务端 Session + Cookie（传统浏览器后台首选）**：服务器在内存/Redis 里保存会话记录，只把一串不可猜测的 `session_id` 种进浏览器 Cookie。生产环境必须为敏感 Cookie 开启三把安全锁：**`HttpOnly`**（禁止前端 JavaScript 读取，防窃取）、**`Secure`**（仅限加密 HTTPS 传输）、**`SameSite=Lax` 或 `Strict`**（配合 CSRF Token 防御跨站请求伪造）。最大优势是**服务端可随时一键强制踢下线**。
2. **JWT（JSON Web Token，跨微服务 / API 令牌常见格式）**：形如 `Header.Payload.Signature` 的自包含签名令牌。使用 JWT 务必认清两大新手误区：
   - **误区一：“数字签名等于加密”**——错！JWT 的 Payload 只是普通 Base64URL 编码，任何人拿到令牌都能直接解码看清里面的所有字段，**绝不能往 JWT 里塞密钥或隐私明文**；签名只保证“内容未被篡改”。
   - **误区二：“JWT 比 Session 更高级”**——JWT 的代价是**难以即时吊销**：一旦令牌泄露，在过期时间 `exp` 之前它始终合法。因此生产中访问令牌（Access Token）有效期必须设得很短（如 5–15 分钟），且服务端验签时必须**显式指定白名单算法**（如 `algorithms=["HS256"]` 或 `["RS256"]`），严防客户端伪造 `alg: none` 绕过验签。
3. **OAuth 2.0 与 OpenID Connect（OIDC）**：用于“允许第三方应用在有限权限内代为访问”或“使用企业统一账号单点登录”。工程中一律调用成熟客户端库执行带 `state` 与 `PKCE` 校验的授权码流程，切勿手搓协议细节。

### 4.3 认证 ≠ 授权（防 IDOR 越权）与三大注入/输出防线

请把这句话贴在机器人云控台前：**认证（Authentication）只回答“你是谁”，授权（Authorization）才决定“你能操控哪台机器”！**

如果实习生甲用自己的合法账号登录拿到了有效 Token（认证通过），随后把请求 URL 里的 `POST /v1/robots/sim-01/reset` 手动改成了隔壁正在做真机抓取实验的 `POST /v1/robots/real-arm-02/reset`——若后端只检查了“是否已登录”，而没有逐资源核查“甲是否拥有 `real-arm-02` 的控制权限”，就会触发 Web 头号高危漏洞 **IDOR（不安全的直接对象引用 / 越权访问）**，直接引发真机安全事故！

同时，服务端输出与外部命令调用必须守住三条经典防线：

- **防 SQL 注入**：数据库读写一律使用参数化占位符或 ORM（见第 13 章），严禁用 `f-string` 拼接外部字符串进 SQL。
- **防 Shell 命令注入**：Python 后端若需调用系统工具（如检查 ROS 2 录包信息），严禁把用户输入拼进 `subprocess.run(cmd, shell=True)`！必须传入字符串列表 `subprocess.run(["ros2", "bag", "info", safe_id], shell=False, check=True)`，从根源阻断 `; rm -rf` 式命令拼接。
- **防跨站脚本（XSS）**：若使用 Jinja2 或 Django 模板渲染监控网页，务必保持**默认自动 HTML 转义**开启（将 `<script>` 安全转义为字面文本 `&lt;script&gt;`）；把数据嵌入内联 `<script>` 时应使用专用 JSON 安全过滤器（如 Jinja2 的 `| tojson`），切勿盲目标记 `| safe`。

---

## 5. 最小综合实战：零依赖搭建并实测 `/v1/act` 具身动作推理闭环

纸上得来终觉浅。现在我们**只使用 Python 标准库**（`http.server`、`json`、`math`、`threading`、`urllib.request`），不装任何第三方包，在单文件内亲手搭起一套五脏俱全的 **`/v1/act` 具身动作块推理服务端 + 带超时鉴权的机载客户端**，并在本机回环网络（`127.0.0.1`）上实测三种典型工况！

请重点观察代码中如何落地本章全部工程精髓：**`Bearer` 令牌核验（`401`）→ 请求体大小保护（`413`）→ JSON 语法解析（`400`）→ 6 轴物理限位契约校验（`422`）→ 纯领域推理返回动作块（`200`）→ 客户端显式 `timeout`**：

```python
import json
import math
import threading
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

VALID_TOKEN = "embodied-lab-secret-token"
JOINT_DOF = 6
JOINT_LIMIT_RAD = 3.1416
CHUNK_HORIZON = 3


def validate_and_predict_chunk(payload: dict) -> list[list[float]]:
    """纯 Python 领域层：校验 6 轴关节观测并生成未来 K=3 步平滑归零动作块。"""
    qpos = payload.get("qpos_rad")
    if not isinstance(qpos, list) or len(qpos) != JOINT_DOF:
        raise ValueError(f"qpos_rad must be a list of length {JOINT_DOF}")

    clean_q: list[float] = []
    for idx, val in enumerate(qpos):
        # 注意第 01 章知识：bool 是 int 的子类，须先排除布尔值混入数值字段
        if isinstance(val, bool) or not isinstance(val, (int, float)):
            raise ValueError(f"joint[{idx}] must be numeric")
        angle = float(val)
        if not math.isfinite(angle) or abs(angle) > JOINT_LIMIT_RAD:
            raise ValueError(f"joint[{idx}]={angle} out of physical range")
        clean_q.append(angle)

    chunk: list[list[float]] = []
    curr = clean_q
    for _ in range(CHUNK_HORIZON):
        curr = [round(q * 0.8, 4) for q in curr]
        chunk.append(curr)
    return chunk


class ActInferenceHandler(BaseHTTPRequestHandler):
    """HTTP 协议适配层：鉴权、解析 JSON、映射错误状态码并编码响应。"""

    def _send_json(self, status_code: int, body: dict) -> None:
        raw = json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_POST(self) -> None:
        if self.path != "/v1/act":
            self._send_json(404, {"error": "endpoint_not_found"})
            return

        if self.headers.get("Authorization") != f"Bearer {VALID_TOKEN}":
            self._send_json(401, {"error": "unauthorized"})
            return

        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0 or length > 65_536:
            self._send_json(413, {"error": "payload_size_invalid"})
            return

        try:
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
        except json.JSONDecodeError:
            self._send_json(400, {"error": "malformed_json"})
            return

        try:
            chunk = validate_and_predict_chunk(payload)
        except ValueError as exc:
            self._send_json(422, {"error": "validation_failed", "detail": str(exc)})
            return

        self._send_json(200, {"horizon": CHUNK_HORIZON, "action_chunk_rad": chunk})

    def log_message(self, format: str, *args: object) -> None:
        return  # 保持示例终端输出整洁


def call_act_api(
    url: str, payload: dict, token: str, timeout_sec: float = 2.0
) -> tuple[int, dict]:
    """机载客户端：携带 Bearer 头与显式 timeout 发送观测，统一解码正常与错误状态码。"""
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {token}",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
        return err.code, json.loads(err.read().decode("utf-8"))


# 绑定端口 0 让操作系统自动分配空闲本地端口，在后台线程启动推理服务器
server = ThreadingHTTPServer(("127.0.0.1", 0), ActInferenceHandler)
port = server.server_address[1]
threading.Thread(target=server.serve_forever, daemon=True).start()

try:
    endpoint = f"http://127.0.0.1:{port}/v1/act"

    # 工况 1：合法 6 轴观测 -> 返回 HTTP 200 与未来 3 步动作块
    c1, r1 = call_act_api(
        endpoint,
        {"qpos_rad": [0.5, -1.0, 0.25, 0.0, 0.5, -0.5], "instruction": "return home"},
        token=VALID_TOKEN,
    )
    print(f"[正常推理] HTTP {c1} -> 首步动作: {r1['action_chunk_rad'][0]}")

    # 工况 2：传感器组装 Bug 只发了 4 个关节角 -> 返回 HTTP 422 精准拦截
    c2, r2 = call_act_api(
        endpoint,
        {"qpos_rad": [0.5, -1.0, 0.25, 0.0]},
        token=VALID_TOKEN,
    )
    print(f"[维度错误] HTTP {c2} -> {r2}")

    # 工况 3：携带错误密钥 -> 返回 HTTP 401 拒绝控制
    c3, r3 = call_act_api(
        endpoint,
        {"qpos_rad": [0.0] * 6},
        token="wrong-token",
    )
    print(f"[凭证无效] HTTP {c3} -> {r3}")
finally:
    server.shutdown()
    server.server_close()
```

在终端直接用 `python3` 运行上述代码，你将看到三次请求各就各位的精准响应：

```text
[正常推理] HTTP 200 -> 首步动作: [0.4, -0.8, 0.2, 0.0, 0.4, -0.4]
[维度错误] HTTP 422 -> {'error': 'validation_failed', 'detail': 'qpos_rad must be a list of length 6'}
[凭证无效] HTTP 401 -> {'error': 'unauthorized'}
```

恭喜你！当你后续装上 `FastAPI` 与 `Pydantic` 时，上面 `ActInferenceHandler` 里那四十行繁琐的长度读取、JSON 解码与状态码组装代码，都会被框架自动接管——但因为你亲手写过底层回环，框架背后再也没有任何黑箱能难倒你。

---

## 6. 具身连接点：从 HTTP 接口通往具身智能系统栈

- **JSON 序列化与多模态图像传输**：本章 `/v1/act` 传输了轻量关节角列表；当需要同时把相机图像发往算力站时，可结合 [08 · 文件、目录、CSV、JSON 与二进制](./08-File-Handling.md) 的字节编码（Base64 或 `multipart/form-data` 二进制流）压缩传输。
- **异步非阻塞推理并发**：FastAPI 的 ASGI 高并发底座直接建立在 [12 · 并发、并行与异步 IO](./12-Concurrency.md) 的 `asyncio` 事件循环之上；持久化任务队列与审计日志则衔接 [13 · 数据库访问与 ORM](./13-Database-Access.md)。
- **大模型服务化与吞吐优化**：当多台机器人同时请求同一台 GPU 服务器时，如何通过动态批处理（Dynamic Batching）与显存管理压低尾延迟？详见 [03 · 推理与服务化](../llm-engineering/03-推理与服务化.md)。
- **VLA 动作块（Action Chunking）与远端策略部署**：OpenVLA、π₀ 等具身基座模型的真实推理接口协议与动作块时序融合算法，将在 [OpenVLA / π0 跨本体视觉-语言-动作基座模型微调与高频推理](../embodied-core/15-VLA-Foundation-Models-OpenVLA-Pi0-RTC.md) 深入展开。

---

## 7. 常见误区

- **把所有业务失败都塞进 `HTTP 200` + `{"success": false}`**：直接废掉了网关监控、负载均衡熔断与客户端标准异常捕获，应严格按协议语义返回 `400/401/403/404/422/429/503`。
- **调用 `requests` 不传 `timeout`**：默认无限等待会在网络抖动或推理服务卡死时永久挂起机器人主线程，生产请求必须显式指定 `timeout=(connect, read)`。
- **把 API 密钥放进 URL Query 参数（`?api_key=xxx`）**：URL 极易在代理、网关访问日志和异常堆栈中明文泄露，敏感令牌应放入 `Authorization` 请求头并启用 HTTPS。
- **误以为写了 Python 类型注解就能自动防住坏请求**：普通函数注解在运行时不拦截非法 JSON，必须借助 Pydantic 或显式边界校验检查类型、维度长度、有限数值（防 `NaN`/`Inf`）与物理量程。
- **混淆认证（Authentication）与授权（Authorization）**：只检查“是否登录”而不检查“当前主体是否有权操作该 `robot_id`”，极易造成跨设备越权控制（IDOR）。
- **试图通过 HTTP/JSON 跑 1000 Hz 底层电机闭环**：网络往返与文本解析抖动违背硬实时物理约束，HTTP 仅适用于 5–30 Hz 高层任务调度与动作块推理。

---

## 小结

- HTTP 通信遵循客户端—服务器请求响应循环：由起始行、Headers、空行与 Body 构成；Path 参数定位个体资源，Query 参数过滤集合，请求方法的**幂等性**决定了超时后能否安全自动重试。
- Flask 轻量灵活、Django 适合全栈管理后台、**FastAPI** 凭借 ASGI 异步架构、Pydantic 强契约校验与自动 OpenAPI 文档成为 AI 与具身推理服务的首选；工程上应将 HTTP 适配层与纯 Python 领域逻辑解耦。
- 客户端调用外部 API 须坚持 **`Session` 连接复用 + `Authorization` 请求头 + 显式双阶段 `timeout` + 仅对幂等瞬时故障做指数退避重试**；异步协程内应换用 `httpx.AsyncClient`。
- 安全防线要求密码使用带随机盐的慢速 KDF（如 Argon2/bcrypt/`scrypt`），认清 Session 与 JWT 的吊销及明文边界，逐资源落实对象级授权，并严防 SQL 注入、Shell 命令注入与 XSS。

---

## 练习与参考答案

1. **在具身机器人远端控制 API 中，为什么 `PUT /v1/robots/arm-01/mode`（设为 `"estop"` 急停）在网络超时后可以安全自动重试，而 `POST /v1/robots/arm-01/move_delta`（沿 X 轴前进 `0.1` 米）却不能盲目重试？**
   - **参考答案**：前者是**幂等（Idempotent）**的目标状态设定操作，执行 1 次与重复执行多次最终机器都处于急停态；后者是**非幂等**的相对位移增量操作，若服务端其实已收到首次请求只是响应丢包，盲目重试会导致机械臂累加多次位移酿成碰撞。非幂等请求必须配合服务端 `Idempotency-Key` 去重或改用绝对目标位姿接口。
2. **为什么机载客户端用 `requests` 请求远端 VLA 推理接口时，既要复用 `requests.Session()`，又必须显式设置 `timeout=(connect, read)`？**
   - **参考答案**：复用 `Session` 可保持底层 TCP（及 TLS）长连接，省去每次请求重复握手的毫秒级开销；而 `requests` 默认 `timeout=None` 会无限期阻塞等待，一旦无线网络丢包或服务端挂起，缺少显式超时将导致机器人控制循环永久卡死。
3. **JWT 令牌既然带有密码学签名，能否直接在它的 Payload 里存放数据库密码或私有 API 密钥？为什么？**
   - **参考答案**：绝对不能。JWT 默认的签名（JWS）仅用于验证**完整性**（防篡改），其 Payload 部分只是未经加密的 Base64URL 编码，任何截获令牌的人都能直接还原出明文内容；敏感机密绝不应放入普通签名 JWT 中。
4. **为什么说“只靠登录认证（Authentication）防不住跨工位误控机器人”？服务端代码还必须补上哪一步检查？**
   - **参考答案**：认证只核实了调用者“是谁”（例如确认是合法登录的实验员 A），但未核实其权限范围。服务端在处理每个携带 `robot_id` 的请求时，还必须执行对象级**授权（Authorization）**检查，确认当前身份确实被授予了该台具体设备的操控权限，从而阻断 IDOR 越权风险。

---

## 参考与来源

- [MDN Web Docs — HTTP 协议概述、方法与状态码](https://developer.mozilla.org/zh-CN/docs/Web/HTTP)
- [RFC 9110 — HTTP Semantics（IETF 官方规范）](https://www.rfc-editor.org/rfc/rfc9110)
- [FastAPI 官方文档](https://fastapi.tiangolo.com/)
- [Pydantic 官方文档](https://docs.pydantic.dev/latest/)
- [Requests 官方文档 — Timeouts & Advanced Usage](https://requests.readthedocs.io/en/latest/user/advanced/)
- [OWASP Top Ten Web Application Security Risks](https://owasp.org/www-project-top-ten/)
