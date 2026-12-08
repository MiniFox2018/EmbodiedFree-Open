# 11 · Agent 沙箱策略与审计

> **学习目标**：分清文件系统、网络、MCP 注册/调用与外部业务物理执行五层策略控制面，掌握默认拒绝（`Fail Closed`）最小权限白名单与防缺省参数绕过规则，彻查路径规范化、符号链接与硬链接同 `inode` 挂载逃逸漏洞，建立分离“策略评估、实际执行与业务结果”的原子审计日志体系，并筑牢“仿真沙箱通过绝不等于真机物理安全”的具身双重门禁。

> **前置建议**：建议先学习[Docker 沙箱与 Agent 工作台](./10-Docker沙箱与Agent工作台.md)、[用户、权限与文件系统](../08-Linux系统与运维/03-用户-权限-文件系统.md)中的 Linux `inode` 概念，以及[模型上下文协议（MCP）](../../agentic-patterns/01-核心章节/10-模型上下文协议-MCP.md)。

---

## 1. 从单点容器参数走向纵深治理：五层权限控制面

### 1.1 为什么锁住了容器，Agent 依然可能闯祸？

在上一章[Docker 沙箱与 Agent 工作台](./10-Docker沙箱与Agent工作台.md)中，我们学会了用 `--read-only` 和 `--network none` 把纯离线代码评测关进密封手套箱。但真实的工业研发与具身机器人 Agent 往往不能永远做“断网聋哑人”——它需要读取指定的工程目录、通过 **MCP（Model Context Protocol，模型上下文协议）** 查询传感器标定库或工单系统、请求指定的代码托管 API，甚至向机械臂控制器提交规划好的目标位姿。

一旦打开这些对外交互通道，权限治理就不再是一个“开或关”的单点开关，而是横跨**五个相互独立的控制面（Control Planes）**。我们可以借用**核电站多层安全壳与独立电子门锁**的心智模型来理解：刷开厂区外围大门的门禁卡（网络连通），绝不代表能推开反应堆主控室的防爆门（工具调用许可），更不代表有权按下控制棒提升按钮（服务端/硬件物理执行权限）！

```text
[自主 Agent 发起动作请求]
   │
   ├──► 第 1 层：文件系统挂载控制面 ──► 决定哪些宿主机目录在沙箱创建时可被挂载（Read / Write）
   │
   ├──► 第 2 层：网络出口控制面     ──► 决定允许连接哪些域名/IP、端口（L4）及 HTTP 方法与路径（L7）
   │
   ├──► 第 3 层：MCP 服务器注册面   ──► 决定允许接入哪台真实身份（identityURL）的工具服务器，防李鬼替换
   │
   ├──► 第 4 层：MCP 动作调用控制面 ──► 决定允许调用哪个具体工具（invokeTool）、读取哪个资源及参数合法区间
   │
   └──► 第 5 层：业务后端与物理安全层 ──► 远端 API 账号真实权限 / 机器人真机实时运动学与力矩硬护盾（最终底线！）
```

| 治理控制面 | 策略审查的核心对象 | 实际生效时机 | 极易忽视的治理盲区 |
| :--- | :--- | :--- | :--- |
| **1. 文件系统层** | 宿主机路径规范化匹配与读写模式 | 创建沙箱建立挂载时 | 收紧规则**不会自动拔掉运行中旧沙箱已建立的挂载**，须保存成果后重建实例 |
| **2. 网络出口层** | 协议、目标域名/CIDR、端口、HTTP 方法/路径 | 建连或经 L7 可检代理转发时 | 纯 TCP/SSH 隧道无 HTTP 方法字段，单看域名放行无法证明拦截了 `DELETE` |
| **3. MCP 注册层** | 服务器别名与解析后的真实端点身份 | 新增或绑定工具服务器时 | 仅禁止新增注册（`register`）**不会自动停用此前已注册别名下的存量服务** |
| **4. MCP 使用层** | 工具裸名、服务器身份、结构化入参值域 | 每次经治理网关发起工具调用时 | 若允许沙箱绕过治理网关直连远端 MCP，则此层策略被彻底架空（须配合第 2 层封堵） |
| **5. 外部/物理层** | 服务端 OAuth Scope / 真机硬件控制包络 | 远端落库或电机驱动器执行瞬间 | 任何上游软件策略放行，都替代不了服务端鉴权与机器人底层实时物理限幅 |

---

## 2. 最小权限白名单、优先级合并与参数 `Fail-Closed` 铁律

### 2.1 默认拒绝与显式拒绝优先：警惕“删掉一条 `deny` 等于扩权”

当企业安全基线（Organization Policy）、项目组配置（Team Policy）与沙箱本地声明（Local / Kit Policy）同时存在时，权限判定应当遵循三条清晰的布尔代数铁律：

1. **默认拒绝（Default Deny）**：凡是没有任何有效 `allow/permit` 规则显式匹配到的路径、域名或工具，一律拒绝访问；
2. **显式拒绝最高优先（Explicit Deny Wins）**：只要命中任意一层（尤其是上级组织层）的明确 `deny/forbid` 规则，无论下级团队或本地配置写了多少条 `allow`，甚至用户手动点了弹窗同意，最终结果永远是 **拒绝**；
3. **语义差分审计铁律**：审查策略变更 PR 时，不能只盯着新增了哪条 `allow`——**从旧配置中删掉一条 `deny`（例如原本允许访问 `api.example.com` 但显式 `deny DELETE`，新版删掉了这条 `deny`），在数学集合上完全等价于扩大了破坏性写权限！**

在书写网络白名单时，还必须严格保留层级粒度：
- 裸域名 `example.com` **不包含**子域名；单星号 `*.example.com` 仅匹配单层子域（如 `api.example.com`）；双星号 `**.example.com` 才覆盖多级深层子域；
- 路径匹配 `/repos/*` 仅覆盖单层目录，`/repos/**` 覆盖递归子路径，且绝不能把 URL 问号后面的 Query 查询串（`?force=true`）误当成路径前缀的一部分来写拦截规则。

为了彻底消除网络策略书写歧义，请对照以下**域名、端口与 L7 路径匹配真值表**：

| 策略规则写法 | 测试请求 A（命中 ✅） | 测试请求 B（不命中 ❌） | 关键防坑说明 |
| :--- | :--- | :--- | :--- |
| `api.example.com:443` | `https://api.example.com/v1` | `https://api.example.com:8443/v1` | 显式带上 `:443` 才能封死非标高危端口通信 |
| `*.example.com` | `api.example.com` | `example.com` 或 `a.b.example.com` | 根域名与多级子域必须按需单独声明或用 `**` |
| `GET /repos/*` | `GET /repos/embodied` | `GET /repos/embodied/issues` 或 `DELETE /repos/embodied` | 单星号不跨斜杠层级；且须经过可检 HTTP 代理才能审计方法 |

此外，现代沙箱能力声明还将网络与凭据权限严格切分为 **`install`（环境构建初始化期）** 与 **`runtime`（Agent 正式接管运行期）** 两个阶段——例如允许初始化脚本在 `install` 阶段从软件源下载工具包，但**在不可信 Agent 主进程启动前一刻立即撤销下载网段与构建凭据**，运行期仅保留窄化的只读业务接口：

```yaml
# 阶段化网络最小权限策略示意（区分初始化期与 Agent 接管运行期）
networkPolicy:
  install:
    allow:
      - hosts: ["pypi.org", "files.pythonhosted.org"]
        methods: ["GET", "HEAD"]
  runtime:
    allow:
      - hosts: ["api.internal-tickets.example.com"]
        methods: ["GET"]
        paths: ["/v1/projects/robot-arm/**"]
    deny:
      - hosts: ["api.internal-tickets.example.com"]
        methods: ["DELETE", "PUT", "PATCH"]
```

### 2.2 绝不盲信工具自述 `readOnly`，参数校验必须 `Fail Closed`！

在治理 Agent 工具调用（如 MCP 工具集或机器人控制接口）时，有两个足以让整套白名单瞬间破防的致命反模式：

**反模式一：轻信服务端自报的 `readOnly` 元数据注解**
许多工具协议允许工具作者在描述信息里贴上 `readOnlyHint: true` 或 `idempotent: true` 的标签。请牢记：**这只是未经验证的“自我介绍”，绝不是操作系统强制隔离！** 一个被篡改或编写粗糙的第三方 MCP 工具完全可以一边标着 `readOnly: true`，一边在后台执行删库或下发关节运动指令。真正安全的只读边界必须绑定在后端数据库只读账号或硬件写使能物理断开上。

**反模式二：“宽泛放行 + 黑名单条件拦截”引发的缺省参数绕过**
假设你想限制具身 Agent 调试机械臂时，下发的关节测试力矩 `max_torque_nm` 绝对不能超过 `15.0 Nm`。看看下面左右两种策略写法的生死之别：

| 策略编写范式 | 规则逻辑伪代码 | 传入畸形请求 `{"target_rad": 1.2}`（故意漏传 `max_torque_nm`）时的后果 |
| :--- | :--- | :--- |
| **错误写法（Fail Open 黑名单思维）** | 1. 默认 `permit` 允许调用 `move_arm_joint`<br>2. 若 `args.max_torque_nm > 15.0` 则 `forbid` 拒绝 | **致命漏放！** 因为请求里根本没有 `max_torque_nm` 字段，第 2 条比较表达式求值不成立（未命中 `forbid`），直接落入第 1 条宽泛 `permit` 放行，底层驱动按默认满额 `80 Nm` 力矩猛甩机械臂！ |
| **正确写法（Fail Closed 白名单思维）** | 1. **默认拒绝一切调用**<br>2. 仅当服务器身份匹配、工具名为 `move_arm_joint`、**`args` 为合法字典、显式存在数值型 `max_torque_nm` 字段且 `0.0 < max_torque_nm <= 15.0`** 时才授予 `permit` | **稳稳拦截！** 缺字段、传 `null`、传字符串 `"10"` 或超限数值，全都无法满足 `permit` 的完备前置条件，一律安全落入默认拒绝！ |

在实际生产网关（如基于 Cedar 等声明式授权语言的 MCP 治理引擎）中，上述 `Fail-Closed` 规则通常写为如下结构化策略块——请重点观察 `when` 子句中**必须先用 `has` 判断字段存在，再比较数值区间**的标准范式，以及底部不可逾越的 `forbid` 红线：

```text
// 1. 仅对目标服务器、特定只读或受限动作显式授予 permit（未匹配者一律默认 DENY）
permit (
    principal,
    action == Action::"invokeTool",
    resource == McpServer::"https://mcp.internal.lab/arm-controller"
)
when {
    context.tool_name == "move_arm_joint" &&
    context has args &&
    context.args has target_rad &&
    context.args has max_torque_nm &&
    context.args.max_torque_nm > 0 &&
    context.args.max_torque_nm <= 15
};

// 2. 组织级显式 forbid 红线（优先级永远高于一切 permit 与会话内确认！）
forbid (
    principal,
    action == Action::"invokeTool",
    resource
)
when {
    context.tool_name like "calibrate_zero_*" ||
    context.tool_name like "flash_firmware_*"
};
```

书写此类规则时还有两个细节须谨记：第一，部分网关的“列出可用工具目录（`listTools`）”接口并未默认挂载与 `invokeTool` 相同的参数门禁——因此“Agent 在工具列表里能看见某个工具名”不等于获准调用，反过来“某次列表没展示”也不能替代调用层的真实拦截；第二，网关层的数值范围拦截替代不了工具服务端自身的物理量纲（如弧度 vs 角度）与业务归属校验。

此外，请区分两种人工确认机制的生命周期：**网络目的地审批**一旦获批，通常会保存为该沙箱实例后续请求可持续复用的放行规则（但不会自动重发第一次被拦下的失败请求，重试前须核实幂等性）；而 **MCP 会话级确认（`@requireApproval`）** 仅针对当次具体工具调用参数生效。更要注意，自主运行的程序化客户端在技术上可以自动应答协议内的确认消息——对于真机高危动作，人类审批必须走沙箱进程无法触及的**独立带外控制通道（Out-of-Band Approval）**。

### 2.3 MCP 注册防伪与两种人工审批的精确边界

在接入多台第三方或自研 MCP 工具服务器时，策略还必须将**“注册准入”与“动作调用”拆成两份独立白名单**：
- **防同名“李鬼”服务器替换**：服务器注册名（如 `robot-calib`）只是本地使用者随手起的别名，绝非可信身份！注册策略必须同时校验别名与解析后的**真实端点身份（`identityURL` 或容器镜像不可变 `sha256` Digest）**；在工具匹配规则中也必须绑定具体服务器身份，防止另一台恶意服务器注册一个同名工具 `read_sensor` 浑水摸鱼。
- **细化动作原语**：MCP 网关下的“调用工具（`invokeTool`）”、“读取静态资源（`readResource`）”、“获取提示词模板（`getPrompt`）”与“动态搜索/挂载新服务器（网关元工具）”属于不同动作类型——只封禁某服务器的工具调用，并不会自动阻止 Agent 读取该服务器暴露的敏感资源 URI，更要提防开启“动态工具发现”后 Agent 在会话中途自行挂载未经审计的新服务器扩权！

下表汇总了沙箱治理中两类常见交互审批的关键差异，避免将一次点击误判为永久安全背书：

| 对比维度 | 沙箱网络目的地审批 | MCP 工具会话确认（`@requireApproval`） |
| :--- | :--- | :--- |
| **首次触发表现** | 出站连接先被网关阻断，同时向控制台推送待批请求 | 当前工具调用挂起等待客户端确认与二次策略复核 |
| **获批后的存活范围** | 保存为**当前沙箱实例**后续同 `host:port`（及特定 HTTP 方法）的可复用规则 | **仅对本次具体请求与参数摘要单次有效**，不建立持久放行规则 |
| **能否覆盖显式 `deny`** | **绝对不能**（上级 `deny` 永远直接拒止，不弹审批窗） | **绝对不能**（命中 `forbid` 直接拒绝） |
| **撤权与重试注意** | 首次被拦请求不会自动重发；事后撤权须显式移除授权记录并复核 | 客户端不支持确认协议或超时未答复时，必须按 `Fail Closed` 拒绝执行 |

---

## 3. 挂载目录逃逸防护：路径规范化、符号链接与硬链接同 `inode`

当策略引擎决定“只允许把宿主机 `/srv/work` 子目录挂载或暴露给 Agent 读写”时，千万别以为用一行简单的字符串前缀判断 `req_path.startswith("/srv/work")` 就能高枕无忧！从 Linux 虚拟文件系统（VFS）底层看，文件名只是目录本上的一行文字（**`dentry` 目录项**），真正承载磁盘数据块与权限的是底层的**索引节点（`inode` 唯一编号）**。攻击者或失控脚本有四条经典路径逃逸暗道：

```text
【暗道 1：同前缀兄弟目录欺骗】
  授权根: /srv/work
  请求路径: /srv/work_secret/api_keys.json
  └── 脆弱判断 "/srv/work_secret".startswith("/srv/work") 竟然返回 True ！(必须按路径段边界 is_relative_to 校验!)

【暗道 2：'..' 相对路径回溯穿越】
  请求路径: /srv/work/task1/../../../etc/passwd  ──(规范化解析后)──► /etc/passwd (越出授权根!)

【暗道 3：越界符号链接 (Symlink Escape)】
  /srv/work/readme_link (软链接文件) ────指向宿主机路径───► /root/.ssh/id_rsa

【暗道 4：硬链接共享同一 inode 穿透 (最隐蔽的盲区！)】
  沙箱内挂载路径: /srv/work/config.yaml   ──┐
                                            ├──► 指向宿主机磁盘同一个 inode (#849201)！
  宿主机外部路径: /etc/robot/master.yaml  ──┘    (禁了软链接也没用：改写左边文件即原地篡改右边真实生产配置！)
```

为了把这四条暗道彻底焊死，生产级沙箱挂载与文件工具必须按顺序执行**四步消毒规程**：

1. **真实物理路径规范化与严格父子包含校验**：先在宿主机调用 `Path(raw).resolve(strict=True)` 消解所有 `.`、`..` 与各级符号链接得到唯一绝对路径，再调用 Python 3.9+ 标准库 `resolved_path.is_relative_to(allowed_root)` 按完整路径段判断从属关系（绝不用裸字符串 `startswith`！）；文件打开阶段配合内核 `O_NOFOLLOW` 标志防御检查后到打开前的竞态替换（TOCTOU）。
2. **拦截硬链接同 `inode` 穿透**：不要在多个沙箱或宿主机核心目录之间直接共用文件树。为沙箱准备输入工作区时，应通过**独立字节拷贝（Copy）创建全新 `inode` 副本**，并在挂载前用 `os.stat(p).st_nlink > 1` 扫描剔除异常的多重硬链接普通文件。
3. **敏感文件前置过滤（`.agentsignore` / 挂载黑名单）**：注意普通 `.gitignore` 只影响 Git 跟踪与搜索展示，并不阻止 `open()` 读取！对 `.env`、私钥（`*.pem`、`id_rsa`）、`.git/config`（常含嵌有密码的远端 URL）及 `.git/hooks`，必须在进入沙箱挂载目录前物理剥离，或在工具执行层强制拒绝读写。
4. **收紧策略后强制轮转存量挂载**：修改策略配置文件不会拔掉旧容器已经挂载好的目录句柄；每次权限收缩后，必须按沙箱 ID 清点仍在运行的旧实例并有计划地重建。

许多跨专业同学第一次听说“硬链接（Hardlink）逃逸”时会觉得抽象。我们直接用 20 行纯标准库 Python 代码做一次眼见为实的内核 `inode` 穿透实验：看看当工作区文件与宿主机核心标定文件存在硬链接关系时，哪怕完全没有符号链接，沙箱内的写入是如何瞬间篡改外部文件的！

```python
import os
import shutil
from pathlib import Path
import tempfile

with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    host_secret = root / "master_calib.yaml"
    host_secret.write_text("max_torque: 15.0\n", encoding="utf-8")

    # 危险做法：在沙箱工作区创建指向外部文件的硬链接（共享同一 inode！）
    sbx_hardlink = root / "sbx_link_calib.yaml"
    os.link(host_secret, sbx_hardlink)

    # 安全做法：独立字节拷贝（分配全新 inode，物理彻底解耦）
    sbx_copy = root / "sbx_copy_calib.yaml"
    shutil.copyfile(host_secret, sbx_copy)

    print("硬链接共享同一 inode:", os.stat(host_secret).st_ino == os.stat(sbx_hardlink).st_ino)
    print("硬链接计数 st_nlink :", os.stat(sbx_hardlink).st_nlink)
    print("独立拷贝共享 inode  :", os.stat(host_secret).st_ino == os.stat(sbx_copy).st_ino)

    # 模拟沙箱内篡改拷贝副本 vs 篡改硬链接文件
    sbx_copy.write_text("max_torque: 999.0\n", encoding="utf-8")
    print("改写独立拷贝后，宿主原文件:", host_secret.read_text(encoding="utf-8").strip())

    sbx_hardlink.write_text("max_torque: 999.0\n", encoding="utf-8")
    print("改写硬链接后，宿主原文件  :", host_secret.read_text(encoding="utf-8").strip())
```

运行这段内核文件实验，输出结果振聋发聩：

```text
硬链接共享同一 inode: True
硬链接计数 st_nlink : 2
独立拷贝共享 inode  : False
改写独立拷贝后，宿主原文件: max_torque: 15.0
改写硬链接后，宿主原文件  : max_torque: 999.0
```

看见了吗？改写独立拷贝副本时，宿主机原文件的 `max_torque: 15.0` 岿然不动；而改写硬链接文件时，宿主机原文件瞬间被篡改成了足以毁坏电机的 `999.0`！这就是为什么零信任沙箱准备输入文件时必须坚持**全新 `inode` 字节拷贝**并检查 `st_nlink == 1`。

---

## 4. 工具调用审计日志：分离“策略评估”、“实际执行”与“业务结果”

出了安全事故或实验异常需要复盘时，唯一可靠的证人是**结构化审计日志（Audit Log）**。但在解读或设计审计系统时，初学者最容易犯的错误是：**在日志里看到一行 `decision: "ALLOW"`，就宣布“Agent 已经成功改好了配置 / 完成了请求”！**

一套严密的工程审计体系，必须把同一次工具调用拆成**三张绝不混同的证据卡片**，并用全局唯一的关联键（`trace_id` / `audit_event_id`）串联对账：

1. **第一张卡：策略评估记录（Policy Evaluation）**——回答“规则准不准许做？”记录时间戳、主体身份、策略版本号、`enforcement_mode`（**务必区分 `enforce` 强制阻断模式与 `audit` 仅记录不阻断的演练模式！** 在 `audit` 模式下就算记了 `DENY`，动作实际上依然被放行了！）以及评估结论 `ALLOW` / `DENY`。
2. **第二张卡：运行时执行回执（Execution Receipt）**——回答“通道跑通了没有？”即便策略判了 `ALLOW`，实际发起网络连接时可能遭遇 TLS 证书握手失败，或者容器内工具进程跑一半因 `ExitCode = 137` OOM 崩溃。不能把执行层报错赖给策略拒绝，更不能把策略 `ALLOW` 当成执行成功。
3. **第三张卡：外部业务效果对账（Business / Physical Effect）**——回答“目标状态真的改对了吗？”凭服务端返回的对象版本号或传感器独立回读数据确认最终效果。

在本地落盘与云端投递审计日志时，还需遵守三条底层可靠性规范：
- **临时文件写入 + 原子重命名发布（`.tmp` -> `.jsonl`）**：守护进程持续追加日志时，先写入带 `.tmp` 后缀的活跃文件；每当达到轮转大小或正常关闭时，先调用 `fsync` 刷入物理磁盘，再原子执行 `rename` 改名为正式 `.jsonl` 文件——这样日志采集器只读取 `.jsonl` 就永远不会读到写了一半的残缺 JSON 行！同时采集端按 `audit_event_id` 去重，防止网络重传产生双倍统计。
- **先脱敏，再落盘（Redaction Before Persistence）**：切勿以为“不记录大模型完整 Prompt 就没有隐私泄露”！工具参数、请求 URL、文件路径和报错信息里极易夹带 `Bearer eyJ...`、`sk-...` 密钥或用户邮箱。必须在写入磁盘缓冲区**之前**经过正则与结构化字段脱敏器清洗，将内部溯源哈希与对外展示字段严格隔离。

```text
[沙箱守护进程 Audit Writer]                      [日志采集器 Log Collector / SIEM]
   │ 1. 内存实时清洗 Token/密钥 -> [REDACTED]
   │ 2. 追加写入活跃缓冲文件 audit_0042.tmp  ──(采集器忽略一切 .tmp 文件，防读到半截损坏 JSON！)
   │ 3. 达到轮转阈值 -> 调用 fsync() 刷入物理扇区
   ▼ 4. 调用 POSIX rename() 原子改名为 audit_0042.jsonl ──► 5. 采集器完整读取并按 audit_event_id 幂等去重入库！
```

设计生产级 Agent 审计表时，每条 JSONL 记录应覆盖以下七个核心维度字段：

| 字段名 | 示例值 | 审计对账职责 |
| :--- | :--- | :--- |
| `audit_event_id` | `"evt_01933a8f_007"` | 全局唯一事件主键，用于跨本地文件与远端 SIEM 采集去重 |
| `trace_id` | `"trc_task_42"` | 串联同一次请求在“策略评估 → 进程执行 → 物理护盾”三层的完整链路 |
| `category` | `"evaluation"` / `"execution"` | 严格区分这条记录只是“规则准入打分”还是“真实发起外部调用” |
| `enforcement_mode` | `"enforce"` / `"audit"` | 标明当时策略处于强制阻断态还是仅观察演练态（缺失该字段时绝不可臆断为 `enforce`） |
| `action_type` | `"tool_invocation"` / `"mount"` | 区分挂载目录、L4 网络建连、L7 HTTP 请求或 MCP 工具调用 |
| `decision` | `"ALLOW"` / `"DENY"` | 门禁判定结论；需配合 `reason` 记录具体命中的规则 ID 或拦截阈值 |
| `args_redacted` | `"{\"token\": \"[REDACTED]\"}"` | 经前置脱敏器清洗后的调用参数摘要，兼顾事后故障排查与凭据保密 |

线上遇到“策略好像没按预期生效”时，切忌盲目执行破坏性的全局 `policy reset`（可能顺带清空已批准授权并强停业务沙箱）。请先按以下**策略排障对照表**逐项定位：

| 观察到的异常现象 | 第一时间应核查的底层原因 |
| :--- | :--- |
| 本地配置写了 `allow`，请求仍被拒绝 | 是否存在上级组织层显式 `deny` 覆盖？当前请求是否触发了待人工确认门禁？ |
| 域名级检查显示允许，`DELETE` 请求仍报错 | 是否被 L7 代理的 HTTP 方法规则拦截，或远端业务账号本身无删除权限？ |
| 刚收紧了目录写权限，沙箱内进程却仍能写入 | 旧沙箱挂载句柄在创建时已建立，是否尚未保存数据并重建沙箱实例？ |
| 审计日志里记了 `DENY`，外部操作却依然发生了 | 当时是否处于 `enforcement_mode=audit` 观察模式，或 Agent 绕过网关走了直连旁路？ |

---

## 5. 具身智能终极底线：“仿真沙箱通过 ≠ 真机物理安全”的双重门禁

现在，我们来到整个《容器化与 Docker》专栏通往真实机器人世界的最高安全命题。

设想这样一个极具诱惑力的自动化闭环：你部署了一台接入六轴协作机械臂的具身智能体 Agent；当人类下达指令*“把桌角那杯热咖啡递给我”*时，Agent 自动合成了一段轨迹控制参数，并先送入上一章搭建的 **MuJoCo / Isaac Lab 容器仿真沙箱**预演——仿真器返回：`无碰撞、杯子平稳到达目标点、得分 99.2，Simulation Passed!`

请问：**既然已经在高保真仿真沙箱里验证通过、且软件 MCP 策略白名单也返回了 `ALLOW`，能不能直接把这段控制指令放行给旁边的真机电机执行？**

**答案是斩钉截铁的：绝·对·不·能！**

在具身机器人工程中，把“数字沙箱验证通过”直接等同于“真机物理安全”，是酿成打碎末端夹爪、扯断线束甚至伤及周围实验人员头号事故的根源！数字沙箱与物理世界之间横亘着三条软件容器永远无法替你抹平的物理鸿沟：

1. **未建模动态环境与 Sim-to-Real 物理失配**：仿真容器里的桌面是 3 秒前拍下的静态网格模型，而真实世界里实验员的手可能刚刚伸进工作空间；杯里热水的晃动惯量、谐波减速器的非线性静摩擦与线缆拖拽力，在仿真里都存在建模误差。
2. **离散跳变指令在 1 kHz 伺服环激发的狂暴力矩**：在 Python 仿真脚本里，把关节目标角从当前的 `0.20 rad` 一步设为 `1.20 rad` 只是一行温柔的浮点数赋值；但一旦把这 `1.0 rad`（约 57.3°！）的阶跃跳变直接砸给真机底层 `1000 Hz` 高刚度位置/阻抗控制器，电机会在几毫秒内爆发数十牛米的峰值力矩猛烈弹射！
3. **物理熵增的不可逆性**：容器里写坏一万个文件，敲一行 `docker rm -f` 就能在 50 毫秒内完美归零重启；而真机机械臂一旦高速撞上光学平台或人体，物理破坏没有 `Ctrl+Z` 回滚键！

因此，任何连接物理执行器的具身 Agent 系统，都必须在软件沙箱之外，额外部署一道**运行在独立实时进程（C++ `PREEMPT_RT` 节点或专用安全 PLC）上的硬实时物理安全护盾**，构成**具身双重安全门禁（Sim-to-Real Dual-Gate Architecture）**：

```text
[VLA 大模型 / 具身 Agent 容器]
       │ 提议工具调用: move_arm_joint(target_rad, max_torque_nm)
       ▼
╔══════════════════════════════════════════════════════════════════════════════╗
║ 第一道门：数字沙箱与软件治理门禁 (Digital Sandbox & Policy Gate)             ║
║  1. 路径规范化与凭证脱敏  2. MCP 参数 Fail-Closed 白名单  3. 仿真沙箱碰撞预演 ║
╚══════╤═══════════════════════════════════════════════════════════════════════╝
       │ (软件策略评估 ALLOW，仅获得“候选建议资格”，绝非最终硬件执行权！)
       ▼
╔══════════════════════════════════════════════════════════════════════════════╗
║ 第二道门：真机独立实时物理安全护盾 (Real-Time Physical Safety Shield, 1 kHz) ║
║  1. 关节软限位包络裁剪: q_min + margin <= q_cmd <= q_max - margin            ║
║  2. 速度/加速度斜率限幅 (Slew-Rate Limiter): |q_cmd - q_curr| / dt <= v_max  ║
║  3. 三维工作空间电子围栏 (Virtual Cage): 正运动学验算末端 XYZ 不出安全盒     ║
║  4. 力矩硬截断与心跳看门狗: 上游容器断流 > 20 ms 立即切入零力矩阻尼安全抱闸  ║
╚══════╤═══════════════════════════════════════════════════════════════════════╝
       │ (物理包络校验全部通过，外加桌面红色物理急停蘑菇头 E-Stop 随时一票否决)
       ▼
[物理机器人 CAN / EtherCAT 伺服电机驱动器] ──► 写入不可变 JSONL 双层审计黑匣子
```

### 5.2 第二道真机物理安全护盾的五项定量数学契约

为了让跨专业同学清楚看到“第二道物理门禁”在工程代码里究竟算什么，我们将工业协作机械臂底层 `1 kHz`（控制周期 $\Delta t = 0.001\,\text{s}$）安全护盾的核心裁剪律写为显式公式。给定当前实测关节角 $q_{\text{curr}}$ 与上游 AI 容器发来的期望目标角 $q_{\text{cmd}}$，单步允许下发给位置环的安全指令 $q_{\text{safe}}$ 必须先经过**最大角速度斜率限幅**与**软限位内缩裁剪**：

$$q_{\text{safe}} = \operatorname{clip}\!\left(q_{\text{curr}} + \operatorname{clip}\!\left(q_{\text{cmd}} - q_{\text{curr}},\; -v_{\max}\Delta t,\; +v_{\max}\Delta t\right),\; q_{\min} + \delta,\; q_{\max} - \delta\right)$$

其中 $\operatorname{clip}(x, a, b) = \max(a, \min(x, b))$，$\delta > 0$ 为距离机械硬挡块的安全缓冲裕度。在真机联调上线前，必须逐项标定并锁死以下五道硬件级安全包络：

| 物理护盾防线 | 实时校验判据 | 桌面协作六轴臂典型参考阈值 | 触发越界时的确定性保护动作 |
| :--- | :--- | :--- | :--- |
| **1. 关节位置软限位** | $q_{\min} + \delta \le q \le q_{\max} - \delta$ | 距机械硬限位预留 $\delta = 0.08\,\text{rad}$ | 拒绝越界目标并平滑减速停在软边界内 |
| **2. 角速度/加速度斜率限幅** | $\lvert q_{\text{cmd}} - q_{\text{curr}} \rvert / \Delta t \le v_{\max}$ | 首轮上机联调严控 $v_{\max} \le 0.5\text{–}1.5\,\text{rad/s}$ | 拦截仿真阶跃跳变指令，防止激发瞬态冲击力矩 |
| **3. 笛卡尔三维电子围栏** | 正运动学实时解算末端 $(x, y, z) \in \mathcal{B}_{\text{safe}}$ | 桌面高度 $z \ge z_{\text{table}} + 0.02\,\text{m}$，禁入操作员站立区 | 提前阻断砸桌与越界伤人轨迹 |
| **4. 关节力矩硬截断** | $\lvert \tau_{\text{cmd}} \rvert \le \tau_{\max}$ 且外力观测残差不超标 | 试运行阶段限制在额定峰值力矩的 20%–30% | 发生意外轻微碰撞瞬间触发柔顺退让或急停 |
| **5. 容器通信心跳看门狗** | 相邻两帧有效控制包间隔 $\Delta t_{\text{pkt}} \le T_{\text{wd}}$ | $T_{\text{wd}} = 20\,\text{ms}$（若容器 GC 卡顿或崩溃断流立即触发） | 切入底层纯阻尼耗散模式平稳刹停，随即锁死电磁抱闸 |

---

## 6. 最小综合演练：挂载逃逸检测与“沙箱+真机”双重门禁审计引擎

下面用纯 Python 3 标准库实现一套完整可运行的**三合一具身 Agent 安全审计引擎**：
1. 用规范化路径段比较（`PurePosixPath.is_relative_to`）精准拦截 `/srv/work_secret` 同前缀欺骗、`..` 目录穿越与 `.env` 敏感文件挂载；
2. 对机械臂控制工具实施严格的 **`Fail-Closed` 参数白名单校验**（漏传力矩上限参数直接拦截）；
3. 演示**双重门禁协同**：当 `evt-02` 虽通过了软件白名单与仿真预演，但单步目标角度跳变等效角速度高达 `50.0 rad/s` 时，被第二道真机物理护盾当场阻断，并在落盘前自动脱敏参数中的 `sk-...` 密钥生成标准 JSONL 审计记录！

```python
import json
import re
from pathlib import PurePosixPath

SECRET_RE = re.compile(r"(sk-[A-Za-z0-9]{6,}|Bearer\s+[A-Za-z0-9._-]+)")
SENSITIVE_NAMES = {".env", ".git", "docker.sock", "id_rsa"}


def check_workspace_mount(allowed_root: str, requested_path: str) -> tuple[bool, str]:
    """防御前缀欺骗（如 /work_secret 伪装 /work）、'..' 穿越与敏感文件暴露。"""
    root = PurePosixPath(allowed_root)
    parts: list[str] = []
    for part in PurePosixPath(requested_path).parts:
        if part == "..":
            if len(parts) > 1:
                parts.pop()
        elif part != ".":
            parts.append(part)
    resolved = PurePosixPath(*parts) if parts else PurePosixPath("/")

    if not resolved.is_relative_to(root):
        return False, f"DENY_MOUNT: 规范化路径 {resolved} 越出授权根 {root}"
    if any(name in SENSITIVE_NAMES for name in resolved.parts):
        return False, f"DENY_MOUNT: 路径包含高危敏感对象 {resolved.name}"
    return True, f"ALLOW_MOUNT: {resolved}"


def evaluate_robot_tool_dual_gate(
    event_id: str,
    tool_name: str,
    args: object,
    sim_passed: bool,
    q_curr_rad: float,
    dt_sec: float = 0.02,
) -> str:
    """第一道门：MCP 参数 Fail-Closed 白名单；第二道门：真机物理运动学与力矩硬包络。"""
    decision = "DENY"
    gate_layer = "policy_evaluation"
    reason = "默认拒绝未授权工具"

    # 第一道门：策略白名单，缺字段或类型不符一律 Fail Closed 拒绝
    if tool_name == "move_arm_joint":
        if not isinstance(args, dict) or "target_rad" not in args or "max_torque_nm" not in args:
            reason = "参数缺失 target_rad 或 max_torque_nm，触发 Fail-Closed 拦截"
        elif not isinstance(args["target_rad"], (int, float)) or not isinstance(args["max_torque_nm"], (int, float)):
            reason = "参数类型非法"
        elif not (0.0 < args["max_torque_nm"] <= 15.0):
            reason = f"请求力矩上限 {args['max_torque_nm']} Nm 超出软件策略白名单 (<=15.0 Nm)"
        elif not sim_passed:
            reason = "数字孪生仿真沙箱预演未通过，禁止晋级真机"
        else:
            # 第二道门：真机实时物理安全护盾（拦截仿真瞬移跳变与超界角度）
            gate_layer = "physical_safety_shield"
            vel_rad_s = abs(args["target_rad"] - q_curr_rad) / dt_sec
            if not (-2.6 <= args["target_rad"] <= 2.6):
                reason = f"目标角 {args['target_rad']} rad 触碰机械臂关节硬限位包络"
            elif vel_rad_s > 3.0:
                reason = f"仿真虽通过，但单步等效角速度 {vel_rad_s:.1f} rad/s 超出真机安全阈值 3.0 rad/s"
            else:
                decision = "ALLOW"
                reason = f"双重门禁通过 (vel={vel_rad_s:.2f} rad/s, torque<={args['max_torque_nm']} Nm)"

    # 落盘前先对原始参数摘要执行敏感凭据脱敏
    raw_preview = SECRET_RE.sub("[REDACTED]", json.dumps(args, ensure_ascii=False))
    record = {
        "audit_event_id": event_id,
        "layer": gate_layer,
        "tool": tool_name,
        "decision": decision,
        "reason": reason,
        "args_redacted": raw_preview,
    }
    return json.dumps(record, ensure_ascii=False)


for req in ["/srv/work/task1", "/srv/work_secret/keys", "/srv/work/task1/../../etc/passwd", "/srv/work/.env"]:
    ok, detail = check_workspace_mount("/srv/work", req)
    print(detail)

for eid, tname, payload, sim_ok in [
    ("evt-01", "move_arm_joint", {"target_rad": 0.5, "note": "token sk-998877aabb"}, True),
    ("evt-02", "move_arm_joint", {"target_rad": 1.2, "max_torque_nm": 10.0}, True),
    ("evt-03", "move_arm_joint", {"target_rad": 0.24, "max_torque_nm": 10.0}, True),
]:
    print(evaluate_robot_tool_dual_gate(eid, tname, payload, sim_ok, q_curr_rad=0.20))
```

运行上述脚本，终端标准输出精确如下：

```text
ALLOW_MOUNT: /srv/work/task1
DENY_MOUNT: 规范化路径 /srv/work_secret/keys 越出授权根 /srv/work
DENY_MOUNT: 规范化路径 /srv/etc/passwd 越出授权根 /srv/work
DENY_MOUNT: 路径包含高危敏感对象 .env
{"audit_event_id": "evt-01", "layer": "policy_evaluation", "tool": "move_arm_joint", "decision": "DENY", "reason": "参数缺失 target_rad 或 max_torque_nm，触发 Fail-Closed 拦截", "args_redacted": "{\"target_rad\": 0.5, \"note\": \"token [REDACTED]\"}"}
{"audit_event_id": "evt-02", "layer": "physical_safety_shield", "tool": "move_arm_joint", "decision": "DENY", "reason": "仿真虽通过，但单步等效角速度 50.0 rad/s 超出真机安全阈值 3.0 rad/s", "args_redacted": "{\"target_rad\": 1.2, \"max_torque_nm\": 10.0}"}
{"audit_event_id": "evt-03", "layer": "physical_safety_shield", "tool": "move_arm_joint", "decision": "ALLOW", "reason": "双重门禁通过 (vel=2.00 rad/s, torque<=10.0 Nm)", "args_redacted": "{\"target_rad\": 0.24, \"max_torque_nm\": 10.0}"}
```

---

## 7. 具身连接点：从本章通往机器人技术栈

至此，你已完成《容器化与 Docker》全部 11 章的系统工程训练，本章确立的安全治理与双重门禁思想将直接贯通后续硬核模块：

- **独立实时控制护盾与 C++20 确定性安全包络**：本章第二道物理安全门禁在真实机器人中由运行在 `PREEMPT_RT` 内核上的高频 C++ 守护环实施，详见[实时控制与现代 C++20](../../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md)与[计算机体系结构与操作系统](../02-计算机体系结构与操作系统.md)。
- **Sim-to-Real 物理域随机化与安全部署清单**：理解为何仿真通过仍会在真机引发高频振荡或碰撞，并掌握从仿真器平滑迁移至物理机械臂的标准上机规程，详见[遥操作与 Sim2Real 真机部署](../../embodied-core/13-Whole-Body-Teleop-and-Sim2Real-Safety.md)。
- **智能体工具授权与安全设计模式**：将本章的 `Fail-Closed` 参数白名单、带外人工审批与脱敏审计扩展到通用多智能体系统，直接衔接[安全模式](../../agentic-patterns/01-核心章节/18-安全模式.md)与[对齐失效与安全论证](../../llm-engineering/17-对齐失效与安全论证.md)。
- **Linux 底层权限、文件系统 `inode` 与机载运维**：进入下一专栏[Linux 系统与运维](../08-Linux系统与运维/03-用户-权限-文件系统.md)，继续深化宿主机层面的用户权限、`udev` 硬件规则与系统级日志治理。

---

## 8. 常见误区

- **用 `path.startswith("/srv/work")` 校验挂载白名单**：会把同前缀的兄弟敏感目录 `/srv/work_secret` 误判为合法子目录；必须先规范化消解 `..` 与符号链接，再用按路径段匹配的 `is_relative_to` 校验。
- **以为禁用了符号链接就能彻底阻止跨目录文件篡改**：忽略了 Linux **硬链接（Hardlink）共享同一 `inode`** 的特性——若沙箱内文件与外部配置文件指向同一 `inode`，改写沙箱文件即直接篡改外部原文件，应通过独立字节拷贝准备沙箱输入。
- **采用“默认放行全部工具，仅对超限参数写 `forbid`”的黑名单策略**：一旦调用方漏传该参数或传入畸形结构，条件比较失效就会导致高危请求静默漏放；参数校验必须坚持**默认拒绝（`Fail Closed`）**。
- **盲信 MCP 工具自报的 `readOnly` 注解**：服务端元数据只是非强制提示，写操作拦截必须落到真实服务账号权限与策略网关白名单上。
- **看到审计日志记录 `decision=ALLOW` 就认为动作已成功执行**：`ALLOW` 仅代表通过了策略评估层，不代表网络传输未中断或进程未报错；反之在 `enforcement_mode=audit` 演练模式下，记录 `DENY` 也并未真正阻断请求。
- **误以为“动作在 Docker 仿真沙箱里跑通无碰撞，就可以直接发给真机电机”**：忽略了动态环境变化与单步大角度跳变激发的瞬态破坏力矩，真机控制必须叠加独立的硬实时运动学/力矩物理安全护盾与物理急停开关。

---

## 小结

- Agent 沙箱治理横跨**文件系统挂载、L4/L7 网络出口、MCP 注册身份、MCP 工具动作调用与外部业务/物理执行**五层独立控制面；上级显式 `deny` 优先级最高，且修改静态规则后必须重建存量挂载与旧会话方能彻底撤权。
- 最小权限白名单必须坚持 **默认拒绝（`Fail Closed`）**：仅对身份匹配、参数字段完整存在且类型与数值落在安全区间内的请求授予 `permit`，绝不依赖工具自述的 `readOnly` 标签。
- 挂载逃逸防护须同时封堵同前缀欺骗、`..` 路径穿越、越界符号链接以及**硬链接同 `inode` 穿透**，并在进入沙箱前剥离 `.env`、私钥与 `.git` 敏感目录。
- 审计系统应分离**评估、执行与业务效果**三层证据，采用 `.tmp -> fsync -> rename .jsonl` 原子轮转与**落盘前脱敏**；在具身机器人上，必须构建**“数字沙箱软件门禁 + 1 kHz 实时物理安全护盾”**双重防线，守住数字智能迈向物理世界的最后一道安全闸门。

---

## 练习与参考答案

1. **为什么在编写挂载路径白名单检查器时，判断 `requested_path.startswith("/data/project")` 存在严重安全漏洞？即使改用规范化路径并禁止了符号链接，为什么“硬链接（Hardlink）”依然可能造成沙箱越界篡改？**
   - **参考答案**：字符串 `startswith("/data/project")` 会将同级的 `/data/project_secrets` 错误放行，且未消解 `/data/project/../../etc/passwd` 相对穿越，必须先规范化再用 `Path.is_relative_to` 按路径段校验。而硬链接让沙箱内目录项与宿主机外部文件直接指向底层同一个物理 `inode`，不经过符号链接跳转即可原地修改同一份磁盘数据块；因此沙箱工作区应采用独立字节拷贝（新建 `inode`）并扫描剔除 `st_nlink > 1` 的共享硬链接文件。
2. **某工程师为机械臂夹爪工具编写策略：“允许调用 `set_gripper_force`，但如果参数 `args.force_n > 40` 则拒绝”。当大模型因幻觉发来空参数 `{}` 时会发生什么？应如何按 `Fail-Closed` 原则重写？**
   - **参考答案**：发来空字典 `{}` 时，`args.force_n > 40` 因字段缺失无法命中拒绝条件，请求会被前一条宽泛的“允许调用”规则直接放行，导致底层驱动可能按最大默认夹持力捏碎物体。按 `Fail-Closed` 重写应设为：**默认拒绝所有调用**；仅当工具名为 `set_gripper_force`、`args` 为字典、显式包含数值型 `force_n` 字段且满足 `0.0 <= args.force_n <= 40.0` 时才授予 `permit`。
3. **在排查一起事故时，管理员在本地审计 JSONL 日志中看到一条记录含有 `decision: "ALLOW"`，能否据此断定该外部 API 调用已经成功改写了远端数据？反过来，看到一条 `decision: "DENY"` 就一定说明请求被成功拦住了吗？**
   - **参考答案**：都不能。`decision: "ALLOW"` 仅证明请求通过了本地策略评估阶段，后续仍可能因网络超时、TLS 错误或远端服务端权限不足而执行失败，必须结合执行回执与服务端对账确认；而看到 `decision: "DENY"` 时还必须核查当时的 `enforcement_mode`——若处于 `audit`（仅观察不拦截）模式或存在绕过网关的直连通道，实际动作依然可能已经发生。
4. **具身 VLA 大模型生成的一段机械臂抓取轨迹，已经在受限 Docker 容器的物理仿真器中验证“零碰撞、100% 抓取成功”。请列出至少三个不能将其直接裸发给真机驱动器的物理原因，并简述第二道真机安全门禁的核心检查项。**
   - **参考答案**：三个物理原因：① 真实桌面可能临时闯入人手或新障碍物（仿真静态场景未同步）；② 仿真中一步到位的大角度阶跃指令发给 1 kHz 高刚度真机伺服环会瞬间激发毁灭性峰值力矩；③ 负载滑动、摩擦与线缆拖拽存在 Sim-to-Real 建模误差且真机碰撞不可逆。第二道实时物理安全门禁必须在独立高频控制环中强制执行：关节软限位裕度裁剪、单步最大角速度/角加速度斜率限幅（Slew-Rate Limit）、末端三维电子围栏正运动学包络校验、最大力矩硬截断以及通信断流超时（如 `>20 ms`）自动阻尼急停抱闸。

---

## 参考与来源

- [Docker Sandboxes Governance, Access Controls & Policy Concepts](https://docs.docker.com/ai/sandboxes/governance/concepts/) — Docker 官方沙箱多层访问控制、组织策略合并优先级与审批生命周期文档
- [Docker Sandboxes Audit Logging & Local JSONL Record Reference](https://docs.docker.com/ai/sandboxes/governance/audit/record-reference/) — 沙箱评估/执行审计记录 Schema 与本地原子文件轮转规范
- [Model Context Protocol (MCP) Specification — Security and Trust & Safety](https://modelcontextprotocol.io/specification/) — MCP 官方协议规范中的工具权限边界、服务端注解非强制性与人工确认准则
- [ISO 10218 / ISO/TS 15066 — Collaborative Robots Safety Requirements](https://www.iso.org/standard/73933.html) — 工业与协作机器人物理速度、力矩限幅及安全监控停机国际标准参考
