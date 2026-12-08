# 10 · Docker 沙箱与 Agent 工作台

> **学习目标**：认清在宿主机直接运行 AI 生成代码的四大安全风险，厘清普通容器、六重硬化受限容器与 microVM 沙箱的隔离边界及执行位置账本，熟练运用只读根文件系统、禁外网（`--network none`）、CPU/内存/`PIDs` 硬上限、特权剥离与超时强杀机制安全运行验证脚本或具身仿真评测任务，掌握防命令注入与异步沙箱幂等恢复契约。

> **前置建议**：建议先学习[核心模型与生命周期](./01-核心模型与生命周期.md)、[安全、可观测性与故障诊断](./07-安全-可观测性-故障诊断.md)与[AI 容器与硬件运行边界](./09-AI容器与硬件运行边界.md)，并了解 Python 子进程调用基础（参考[并发、并行与异步编程](../../python-core/12-Concurrency.md)）。

---

## 1. 为什么绝不能在宿主机“裸跑” AI 生成的代码？

### 1.1 从自动修 Bug 到自动写奖励函数：当大模型握住执行权

在传统软件开发中，每一行代码都由人类程序员亲手敲下、审阅后再按回车运行。但进入现代 AI 工程与具身智能时代，“让大模型自己写代码并自动跑起来看结果”已经成为核心生产力范式：

- **编码与数据分析 Agent**：自动针对代码仓库生成修复补丁、编写单元测试并在工作台中运行 `pytest` 验证是否通过；
- **具身智能代码策略（Code-as-Policies）与自动奖励设计（如 NVIDIA Eureka）**：视觉-语言大模型根据人类自然语言指令实时合成机械臂抓取控制脚本，或在强化学习训练循环中每轮自动编写数十份候选 Python 奖励函数（Reward Function），交给物理仿真器并行打分择优。

此时，如果图省事直接在你的研发工作站或训练集群宿主机上调用 `subprocess.run(["python3", "agent_generated.py"])` 裸跑模型吐出的代码，无异于**蒙着眼睛把宿主机 `root` 或个人账号键盘直接交给一个既可能产生幻觉、又可能遭受外部提示词注入（Prompt Injection）的陌生人**！工程现场真实发生过的四大灾难包括：

1. **破坏性文件误删与篡改**：模型幻觉写出 `shutil.rmtree(os.path.expanduser("~"))` 或清理脚本路径拼接为空变成 `rm -rf ./*`，瞬间清空整台工作站的实验源码与未备份数据；
2. **高敏凭据窃取与外传**：被恶意网页或第三方数据集污染的 Agent 读取宿主机的 `~/.ssh/id_rsa`、`~/.aws/credentials` 或项目根目录 `.env` 中的云端 API 密钥，顺手一个 `urllib.request.urlopen` 发往外部公网服务器；
3. **死循环与 Fork 炸弹耗尽整机资源**：生成的动力学求解器陷入 `while True` 死循环、申请上百 GB 内存数组，或递归派生子进程（Fork Bomb），直接把宿主机内核拖死，导致同机正在跑的七天大模型训练任务一并陪葬；
4. **隐蔽持久化污染**：代码悄悄改写宿主机仓库隐藏目录 `.git/hooks/pre-commit` 或 `pyproject.toml` 构建脚本——普通 `git diff` 根本看不见 `.git/hooks` 变动，等你下次在宿主机敲 `git commit` 时恶意命令才突然引爆！

因此，任何由 AI 生成、外部提交或未经人工逐行审计的代码，**必须且只能在严格受限的零信任沙箱（Sandbox）中隔离执行**。

---

## 2. 四层隔离光谱与“执行位置账本”：容器不等于天然沙箱

### 2.1 跨学科心智模型：生物安全三级实验室的“负压密封手套箱”

怎样才算一个合格的代码执行沙箱？请想象病毒学研究所里的**生物安全负压手套箱（Biosafety Glovebox）**：

- **箱壁锁死不可改造**：实验员双手套进密封橡胶手套操作箱内器皿，但箱体金属内壁无法被里面涂改拆毁（对应**只读根文件系统 `--read-only`**）；
- **气密断连单向过滤**：箱内空气与外界大气物理隔断，严防病原体随气流飘出实验室（对应**断网隔离 `--network none`** 或严格受控的白名单代理网关）；
- **定量耗材与定时紫外消杀**：箱内只放入本次实验必需的那一小皿样本，绝不把整座样本库搬进去（对应**最小暂存输入目录挂载**）；一旦倒计时归零，无论实验做没做完，紫外灯强制亮起销毁全部残留活性物质（对应**外部硬超时强杀与 `--rm` 瞬态销毁**）。

初学者最大的认知盲区，是误以为“只要敲了 `docker run` 跑在普通默认容器里，就已经放进安全沙箱了”。实际上，默认 `docker run` 容器默认以容器内 `root` 运行、默认直通公网、默认不限制内存与进程数——在安全工程师眼中，它只是一道薄薄的塑料帘！我们按隔离深度将执行环境划分为四个等级：

```text
【等级 0：宿主机裸进程】      代码直接读写 ~/.ssh、直连外网、吃光全机 RAM  ──► 零隔离（极度危险！）
          │
          ▼ 叠加 Linux Namespaces 视野隔离
【等级 1：默认普通 Docker 容器】 文件目录初步隔离，但默认 root、默认通外网、无 CPU/RAM/PID 上限  ──► 仅防环境冲突，不防恶意/失控代码
          │
          ▼ 叠加六重内核硬化锁（本章核心实战基线！）
【等级 2：六重硬化受限容器】   非 root + Drop ALL Caps + 只读根盘 + 禁外网 + 内存/PID 硬限流 + 超时强杀  ──► 共享宿主内核下的工业级高性价比沙箱
          │
          ▼ 叠加用户态内核拦截 (gVisor) 或硬件虚拟化独立内核 (Firecracker / Kata / Docker sbx microVM)
【等级 3：内核级强隔离沙箱】   每个沙箱拥有独立 Guest Linux 内核或系统调用代理，彻底斩断宿主内核漏洞逃逸面  ──► 多租户公有云 Agent 工作台终极形态
```

| 隔离方案 | 内核共享关系 | 启动耗时 | 资源开销 | 典型 AI / 具身工程选型场景 |
| :--- | :--- | :--- | :--- | :--- |
| **普通默认容器** | 共享宿主机内核 | ~`50 ms` | 极低 | 运行团队内部**完全可信**的自研感知、控制与训练服务 |
| **硬化受限容器（Hardened Container）** | 共享宿主机内核（严控系统调用与配额） | ~`80 ms` | 极低 | **实验室与内网首选**：高频并发评测大模型生成的 Python 算法、单元测试、Eureka 奖励脚本 |
| **用户态内核容器（gVisor `runsc`）** | 独立用户态 Sentry 拦截系统调用 | ~`150 ms` | 低–中 | 执行半不可信第三方插件代码，阻断绝大多数 Linux 内核态提权漏洞 |
| **轻量微虚拟机（Firecracker / `sbx` microVM）** | **独立 Guest 内核 + 虚拟化硬件边界** | `150 ms`–`1 s` | 中（独占部分内存） | 允许自主编码 Agent 在沙箱内部拥有 `sudo`、装系统包甚至嵌套跑私有 Docker 引擎的多租户工作台 |

### 2.2 动工前先填“执行位置资源账本”

在复杂的现代 Agent 工作台（通常由 **Agent 编排框架 + 容器/microVM 沙箱 + MCP 工具服务器 + 模型推理后端** 四部分拼装而成）中，切忌因为命令行里出现了 `sandbox` 字样就想当然以为所有动作都被关进了笼子。架构审查的第一步，是把每个组件画在**物理位置账本**上：

- **原始 Git 仓库与宿主机凭据库（位于宿主机）**：Agent 框架的启动引导器或宿主侧钩子是否会在进沙箱前直接读写宿主机文件？
- **Docker 控制套接字 `/var/run/docker.sock`（位于宿主机）**：**绝对红线——永远不得将宿主机 `docker.sock` 挂载进不可信代码沙箱！** 任何能读写宿主机 `docker.sock` 的进程，只需发一条 API 请求挂载宿主机 `/` 根目录就能瞬间夺取宿主机完整 `root` 控制权，沙箱形同虚设！

> **深水区追问：如果自主编码 Agent 的任务本身就是“在沙箱里写 `Dockerfile` 并运行 `docker build` 测试”，不挂宿主机 `docker.sock` 怎么办？**
> 工程上有两条截然不同的路线，切勿混淆：
> - **严禁使用的伪隔离（Docker-out-of-Docker，即挂载宿主机 `docker.sock`）**：看似在沙箱里敲 `docker ps`，实则操控的是宿主机同一个引擎与镜像库，不仅能一键逃逸拿宿主机 `root`，还可能顺手 `prune` 删光宿主机上的生产容器！
> - **安全正道（microVM 私有引擎沙箱，如 Firecracker / Kata / Docker Sandboxes `sbx`）**：为 Agent 分配一台拥有独立 Guest Linux 内核的轻量微虚拟机，在微虚拟机内部运行一套**与宿主机完全物理隔离的私有 Docker Engine**——此时就算 Agent 在里面拥有 `root` 权限、随便启停容器甚至把虚拟盘删崩，冲击波也 100% 被锁死在微虚拟机硬件边界之内，伤不到宿主机分毫！
- **MCP 工具服务器（位置视配置而定）**：若某个文件或终端 MCP 服务器是以宿主机本地 `stdio` 子进程方式启动的，那么就算 Agent 主循环跑在容器里，它调用该 MCP 工具时依然直接在宿主机上读写文件！
- **模型推理服务（宿主机本地引擎或远端云 API）**：沙箱内若需调用宿主机运行的推理服务（如监听回环端口的模型服务），必须核清真实网络路由与鉴权——注意此类本地推理接口往往默认无密码鉴权，严禁直接暴露到公网网卡。

### 2.3 沙箱生命周期动作的“不可逆副作用”边界

操作容器或 microVM 沙箱时，初学者常把 `docker stop` 或销毁沙箱误当成游戏里的“读档回退键”。请务必分清六个标准生命周期动作的真实物理边界：

| 生命周期动作 | 核心系统行为 | 极易踩坑的认知盲区 |
| :--- | :--- | :--- |
| **`create`** | 分配隔离环境与根文件系统，但不启动主进程 | 创建期锁定的挂载、端口与内核能力无法在运行期随意热插拔追加 |
| **`run`** | 创建并立即进入前台/后台运行 | 注意区分默认挂载行为，并发沙箱切忌共用同一个宿主机可写目录 |
| **`exec`** | 在既有沙箱命名空间内派生新进程 | 并非零副作用只读查询——对休眠态云沙箱执行 `exec` 会将其唤醒并恢复计费 |
| **`stop`** | 发送停机信号终止沙箱内进程，保留本地卷状态 | **停止进程绝不等于回滚已改坏的挂载文件或撤回已发出的外部 API 扣费！** |
| **`rm`** | 销毁沙箱实例及其内部临时可写层 | 宿主机共享输出目录、已推送的远端 Git 分支与外部数据库写入仍须独立对账清理 |
| **`commit` / 快照保存** | 将当前运行文件系统冻结为模板快照 | 快照极易把运行期残留在磁盘上的临时明文 Token 一并打包泄漏，长期复现应坚持 `Dockerfile` 配方 |

---

## 3. 手把手构筑六重防线：受限 Docker 沙箱核心机制全解

现在，我们从零开始，用标准 Docker Engine 原生参数一层层把一个普通容器锻造成铜墙铁壁的**六重硬化执行沙箱**，并讲透每一项参数背后的操作系统原理。

### 3.1 第一重防线：只读根文件系统（`--read-only`）与受限内存草稿区

默认情况下，容器拥有一层可写层，失控代码可以随意篡改 `/usr` 下的库文件、往 `/etc` 塞配置，甚至在容器未销毁前植入木马。加上 **`--read-only`** 后，整个容器根目录 `/` 从内核挂载层面被彻底锁死为只读，任何写盘企图都会立刻收到 `OSError: [Errno 30] Read-only file system`！

但许多合法的科学计算库（如 NumPy、Matplotlib 或编译器）运行时确实需要在 `/tmp` 下生成几 MB 的临时缓冲文件。我们用 **`--tmpfs /tmp:rw,noexec,nosuid,size=128m`** 精准开一扇安全的透气窗：
- `size=128m`：限制临时区最多只准用 `128 MB` 内存，防撑爆宿主机；
- **`noexec`（关键！）**：禁止从 `/tmp` 直接执行任何二进制可执行文件！即使攻击代码在 `/tmp` 里拼出了一段恶意 ELF 机器码，调用 `execve` 执行时也会被内核当场拦截；
- `nosuid`：禁止任何文件借 `setuid` 标志位提升权限。

### 3.2 第二重防线：网络彻底断连（`--network none`）与外部凭据代理

评测一段排序算法、运动学逆解或仿真奖励函数，根本不需要访问互联网！加上 **`--network none`** 后，Docker 不会为该容器创建任何虚拟以太网卡（`veth pair`），容器的网络命名空间里只剩下一张与世隔绝的本地回环接口 `lo`——**从物理拓扑层面 100% 根除了密钥外传、下载木马、扫描内网和乱刷付费 API 的一切可能**。

> **进阶问答：如果编码 Agent 确实需要从指定代码托管 API 拉取工单怎么办？**
> 绝不能一刀切放开全网，更不能用 `-e GITHUB_TOKEN=ghp_xxx` 把真实密钥明文塞进沙箱环境变量（沙箱内恶意脚本一行 `os.environ` 就能把密钥偷走）！工业级沙箱采用**宿主机侧 L7 白名单代理 + 占位凭据注入（Credential Proxy）**：沙箱内只拿到一枚毫无价值的假占位符 `DUMMY_TOKEN`，网络仅允许连接宿主机代理；当且仅当请求发往白名单域名 `api.github.com` 且 HTTP 方法为允许的 `GET` 时，宿主机外部代理才在出站瞬间将请求头替换为真实密钥（注：仍须限制业务账号权限，因为即使偷不走密钥，Agent 仍能借该通道发起请求）。

我们可以用一张清晰的数据流架构图对比三种凭据处理方式的安全水位差异：

```text
【反面做法：明文环境变量 (-e API_KEY=sk-real...)】
  沙箱内任意脚本读 /proc/self/environ 或 os.environ ──► 真实密钥瞬间沦陷！

【中间做法：文件挂载秘密 (Compose Secrets 单文件 Bind Mount)】
  避开了环境变量打印泄露，但容器内同 UID 进程依然可以直接 open('/run/secrets/key') 读走明文！

【零信任标准做法：宿主机侧 L7 凭据替换代理 (Out-of-Sandbox Credential Proxy)】
  [沙箱内部 Agent] (仅持有假占位符 Authorization: Bearer SANDBOX_PLACEHOLDER_01)
         │  (沙箱无外网网卡，仅允许发往宿主机受控代理 socket)
         ▼
  [宿主机侧策略与凭据网关]
    ├── 1. 目标是 evil.example.com ? ──► 立即阻断 403！(假占位符发出去也毫无价值)
    └── 2. 目标是 api.github.com 且方法为 GET ? ──► 在宿主机内存将占位符替换为真实 Token 转发！
                                                    (真实私钥自始至终从未进入沙箱内存空间！)
```

### 3.3 第三重防线：CPU、内存与防 Fork 炸弹硬配额（`--pids-limit`）

为了防止一段死循环生成的脚本拖垮同机其它核心任务，必须用 `cgroups` 套上三道资源紧箍咒：

1. **`--cpus="1.0"`**：限制该沙箱在每个调度周期最多只能消耗等价于 1 颗物理核心的 CPU 时间片；
2. **`--memory="512m" --memory-swap="512m"`**：硬性封顶物理内存为 `512 MB`；**将 `--memory-swap` 设为与 `--memory` 完全相等的数值，表示彻底禁用磁盘交换分区（Swap）**——一旦被测代码发生内存泄漏超限，内核立即干脆利落地触发容器内 OOM 终止该进程，绝不允许它疯狂读写宿主机 SSD 交换区把整台机器卡死！
3. **`--pids-limit=64`（极易被初学者遗漏的救命参数！）**：如果生成的代码写出了无限创建线程或递归 `os.fork()` 的“Fork 炸弹”，单次进程占内存极小，尚未触发 `--memory` 上限就会耗尽整个宿主机操作系统的全局进程号表（PID Table），导致管理员连 SSH 都登不进宿主机！加上 `--pids-limit=64` 后，容器内进程+线程总数一旦触及 64 个，`fork()` 系统调用直接返回 `EAGAIN` 失败，宿主机稳如泰山。

### 3.4 第四重防线：最小用户身份与内核 Capabilities 清零

永远不要让不可信代码在容器里顶着 `UID 0 (root)` 头衔运行：
- **`--user 65534:65534`**：以无任何特权、无家目录的 `nobody:nogroup` 身份启动进程；
- **`--cap-drop=ALL`**：Linux 内核将传统 `root` 特权细分为数十项 Capabilities（如 `CAP_NET_RAW` 构造原始抓包套接字、`CAP_SYS_ADMIN` 挂载文件系统、`CAP_SYS_PTRACE` 跟踪进程）。默认容器仍保留了十余项基础特权，而沙箱评测一律先用 `--cap-drop=ALL` **全部清零**；
- **`--security-opt=no-new-privileges:true`**：向内核承诺该进程及其未来派生的任何子进程永远不得通过执行带 `setuid`/`setcap` 标记的程序获得高于父进程的权限，同时保持 Docker 默认 Seccomp 系统调用白名单（自动拦截 `mount`、`reboot`、`kexec_load` 等 40 余个高危内核系统调用）开启。

### 3.5 第五重防线：工作区挂载三种模式的取舍

怎么把待评测的代码喂进沙箱，又怎么安全取回结果？对比三种工作区方案：

| 工作区模式 | 典型做法 | 能防住什么 | 防不住什么（关键盲区！） |
| :--- | :--- | :--- | :--- |
| **直接读写挂载** | `-v $PWD:/workspace:rw` | 几乎无防护（仅限容器外目录） | 代码可直接删改源码、植入 `.git/hooks` 后门、篡改同 `inode` 硬链接关联的外部文件 |
| **原仓库只读挂载** | `-v $PWD:/workspace:ro` | 阻止沿该挂载路径写回篡改宿主机文件 | **只读只保护完整性，绝不保护机密性！** 若原目录里躺着未跟踪的 `.env` 或含 Token 的 `.git/config`，沙箱代码依然能完整读出 |
| **最小暂存目录隔离（推荐）** | 宿主机新建洁净临时目录仅拷入待测单文件 `:ro`，另建空目录挂 `/outputs:rw` | **同时守住机密性与完整性** | 取回 `/outputs` 结果文件时，宿主机读取程序仍须限制最大读取字节数并做格式校验，不可直接把输出当可执行脚本跑 |

### 3.6 第六重防线：外部硬超时强杀与确定性容器回收

最后一个致命细节：当你在 Python 里用 `subprocess.run(["docker", "run", ...], timeout=10)` 设置 10 秒超时后，一旦被测代码死循环触发 `TimeoutExpired` 异常，**被中断的仅仅是宿主机上的 `docker` 客户端命令行进程，后台 `dockerd` 守护进程里的沙箱容器依然在 100% 满载空转！**

正确的工程契约是：**生成全局唯一的沙箱容器名（`--name sbx-...`），并在 `except TimeoutExpired` 与 `finally` 块中，使用独立的清理超时显式调用 `docker rm -f <sandbox_name>` 强制击杀并回收实例！**

把以上六重防线合体，一条教科书级的零信任单次代码评测命令如下：

```bash
docker run --rm \
  --name sbx-job-20261117-01 \
  --network none \
  --read-only \
  --tmpfs /tmp:rw,noexec,nosuid,size=128m \
  --user 65534:65534 \
  --cap-drop=ALL \
  --security-opt=no-new-privileges:true \
  --cpus="1.0" \
  --memory="512m" \
  --memory-swap="512m" \
  --pids-limit=64 \
  -v /tmp/sbx_jobs/job_01/in:/workspace:ro \
  -v /tmp/sbx_jobs/job_01/out:/outputs:rw \
  python:3.12-slim@sha256:9c8d7e6f5a4b3c2d1e0f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b9c8d \
  python3 -I /workspace/candidate_solution.py
```

（小技巧：命令末尾给 Python 解释器加上 **`-I`（Isolated Mode，隔离模式）** 参数，能让 Python 自动忽略所有 `PYTHON*` 环境变量且不把当前目录加入模块搜索路径首部，防止恶意同名模块劫持标准库！）

### 3.7 打造专用硬化沙箱基础镜像（去除“助纣为虐”的系统工具）

除了运行期加上六重锁，沙箱所使用的**基础镜像本身**也应当经过专门的“去武器化（De-weaponization）”瘦身。不要直接拿装满 `curl`、`wget`、`ssh`、`gcc`、`apt` 的通用开发镜像跑不可信代码——即便网络设了限制，预装的网络嗅探与编译工具也会给潜在逃逸提供跳板。

以下是一份专为高频评测 AI 生成科学计算与机器人控制脚本定制的**最小硬化沙箱镜像 `Dockerfile`**：

```dockerfile
# syntax=docker/dockerfile:1
FROM python:3.12-slim-bookworm

# 1. 创建独立只读虚拟环境并预装评测所需的纯计算依赖（锁死版本号，禁止运行期联网装包）
RUN python3 -m venv /opt/eval_venv && \
    /opt/eval_venv/bin/pip install --no-cache-dir numpy==2.1.3

# 2. 彻底清除包管理器与一切具有 SUID/SGID 提权位的可执行文件，拔除提权跳板
RUN apt-get purge -y --auto-remove wget curl git && \
    rm -rf /var/lib/apt/lists/* /root/.cache && \
    find / -xdev -perm /6000 -type f -exec chmod a-s {} + 2>/dev/null || true

# 3. 预设工作区与输出挂载点，并将默认运行身份锁死为无特权 nobody (65534)
RUN mkdir -p /workspace /outputs && chown 65534:65534 /outputs
ENV PATH="/opt/eval_venv/bin:/usr/local/bin:/usr/bin:/bin" \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1
WORKDIR /workspace
USER 65534:65534
CMD ["python3", "-I", "-c", "print('Sandbox ready')"]
```

在现代沙箱工程规范（如 OCI Kit 能力包设计模式）中，进一步推荐将“镜像需要向宿主机申请哪些最小资源与网络规则”以结构化声明（Annotation）随镜像不可变 Digest 一同发布——避免出现“镜像代码升级了，旁边的权限说明文档却忘了同步更新”的脱节隐患。

若你使用 Docker Compose 编排本地沙箱评测服务，可将上述六重命令行安全锁一对一映射为如下声明式配置模板（`compose.sandbox.yaml`），方便纳入 Git 代码审查：

```yaml
services:
  eval-sandbox:
    image: embodied/eval-py:3.12@sha256:abababababababababababababababababababababababababababababababab
    user: "65534:65534"
    network_mode: "none"                  # 物理断网，仅保留孤立 lo 回环
    read_only: true                       # 锁死根文件系统为只读
    tmpfs:
      - /tmp:rw,noexec,nosuid,size=128m   # 禁执行、禁提权的定量内存暂存盘
    cap_drop:
      - ALL                               # 剥夺全部 Linux 内核 Capabilities
    security_opt:
      - no-new-privileges:true            # 封死子进程 setuid 提权路径
    cpus: 1.0
    mem_limit: "512m"
    memswap_limit: "512m"                 # 与 mem_limit 相等以彻底禁用 Swap 交换
    pids_limit: 64                        # 硬性拦截 Fork 炸弹与无限线程派生
    volumes:
      - /tmp/sbx_jobs/job_01/in:/workspace:ro
      - /tmp/sbx_jobs/job_01/out:/outputs:rw
    command: ["python3", "-I", "/workspace/candidate_solution.py"]
```

---

## 4. 工程契约进阶：防命令注入、证据分层与异步沙箱幂等恢复

### 4.1 杜绝 Shell 字符串拼接与识别“包装调用盲区”

在用程序动态组装沙箱启动命令时，**头号安全铁律是：永远构造参数列表 `argv: list[str]` 并以 `shell=False` 执行，绝不允许用 `f"docker run ... sh -c 'python3 {filename}'"` 拼接字符串！** 一旦文件名或模型传入的参数含有 `a.py'; cat /workspace/secret #`，外层或容器内的 Shell 就会将其解析为多条任意命令。

同时，在使用高级 Agent 框架时需注意两项配置契约：
- **三态配置演进（编写态 → 发布态 → 有效态）**：审批沙箱权限不能只看静态 YAML 模板里的占位符（如 `${{ args.target_host }}`），必须审计展开所有运行时参数与补丁叠加后的**最终有效配置（Effective Config）**；且在权限对比时，**删掉一条 `deny` 限制规则等同于扩大了攻击面**。
- **批量脚本模式（Code Mode）的准入位置前移**：部分 Agent 框架支持让模型一次性写一段 JavaScript/Python 编排脚本批量调用多个工具（对运行器而言只看到一次顶层包装调用 `run_script`）。此时原本针对单个工具名设置的弹窗询问可能不再逐条触发——**要真正禁止某项高危操作，必须直接从注入沙箱的工具集中彻底移除该工具，并在服务端强约束权限**。
- **共享预算池（Shared Budget Pool）与钩子执行次序**：在多子 Agent 协作评测时，Token 上限、API 费用与总墙钟耗时应绑定到同一个**共享命名预算池**（若把 `1000` 次配额分别复制给 10 个子 Agent，最坏消耗将膨胀 10 倍；且务必核查配置 Schema 中 `0` 代表“禁止”还是“不设上限”！）。同时，安全拦截钩子（Hook）必须严格遵守 **`参数规范化改写 -> 前置安全门禁（Fail-Closed Guard） -> 真实工具执行 -> 输出敏感词脱敏`** 的先后顺序——如果在事后日志钩子（`post_tool_use`）里才发现违规，破坏性外部副作用早已木已成舟、无法撤回。

### 4.2 证据分层与远程云沙箱的“幂等 + 游标”恢复账本

审阅 Agent 任务回放日志或远程云沙箱运行结果时，切忌看到界面绿字或模型输出一句 `"APPROVED / 任务已完成"` 就草率验收。必须严格分离四层独立证据：
1. **传输层状态**：HTTP `200` / `202 Accepted` 仅代表网络请求送达服务端，不代表沙箱内代码运行成功；
2. **模型主观文本**：Reviewer Agent 打印 `"APPROVED"` 只是语言模型的概率续写，绝不构成真实安全审批或代码测试通过；
3. **沙箱进程终态**：必须核查真实工具调用回执、进程 `ExitCode == 0` 以及是否因超时/预算耗尽（`budget_exceeded`）中途截断；
4. **独立产物语义验收**：由沙箱外部的可信校验程序读取 `/outputs` 产物，独立验证 Schema 结构与业务指标。

当沙箱运行在远端云集群（通过异步 API 创建微虚拟机、流式读取长输出、跑完按 ID 销毁计费实例）时，网络随时可能闪断。高可靠调度器必须维护一份包含四把钥匙的**可恢复任务账本**：
- **幂等创建键（`request_key`）**：客户端等待 `waitUntilRunning` 超时绝不代表云端创建失败！若换一个新随机键盲目重调 `create`，云端会开出两台双倍扣费的孤儿沙箱；必须携带**同一个 `request_key`** 幂等查询并接管原沙箱实例；
- **并发版本锁（`etag` / `If-Match`）**：更新或销毁资源前核对版本标识，防止基于过期状态误覆盖并发修改；
- **消费者确认游标（`stream sequence + ACK`）**：流式读取长日志中断重连时，按本机**已成功落盘处理**的字节/序号游标续传，而非盲跳最新末尾丢失中间报错；
- **独立清理截止期（Cleanup Deadline）**：主任务超时取消后，在 `finally` 阶段分配全新的短超时专门执行远端 `delete` 并核验清理回执，将“业务成败”与“资源是否回收干净”分栏记录，绝不混成一个模糊布尔值。

### 4.3 产物取回边界：绝不把沙箱写出的文件当“无菌成品”

许多工程师把输入端锁得密不透风，却在沙箱跑完、宿主机去 `/outputs` 目录取回结果时掉了链子！请牢记：**`/outputs` 是不可信代码唯一拥有写权限的出口，它写出的每一个字节都必须当作潜在攻击载荷审查**：

1. **拒绝跟随符号链接（`O_NOFOLLOW` / `is_symlink()` 检查）**：假如沙箱代码没往 `/outputs/report.json` 写正文，而是在里面创建了一个指向宿主机 `/etc/shadow` 或 `~/.ssh/id_rsa` 的符号链接，粗心的宿主机回收脚本一旦直接 `Path(out_file).read_text()` 并原样回传给前端，就会瞬间造成宿主机任意文件读取泄露！读取前必须先确认 `not out_path.is_symlink()` 且为普通文件（`is_file()`）。
2. **前置字节体积封顶（`max_bytes`）**：恶意代码可能在 `/outputs` 生成超大稀疏文件或数百万层嵌套 JSON 诱导宿主机解析器内存溢出（JSON Bomb）；宿主机应先核查 `stat().st_size <= 65536`（如限制 64 KB），再按上限读取。
3. **严防 `NaN` / `Infinity` 污染科学计算管线**：Python 默认的 `json.loads` 竟然允许解析非标准 JSON 字面量 `NaN` 和 `Infinity`！在强化学习奖励评测中，若候选脚本除零产出了 `Infinity` 并混入训练经验池，一轮反向传播就会把整个策略网络的权重全部冲成 `NaN` 报废。解析沙箱 JSON 回执时，推荐传入 `parse_constant` 钩子直接拒绝一切非有限浮点数！

每次将新的自动化 Agent 工作流或代码评测器推上集群前，建议逐行填写以下**沙箱任务七维安全审阅单**，确保没有任何隐式信任盲区：

| 审阅维度 | 上线前必须写清并有证据支撑的答案 |
| :--- | :--- |
| **1. 任务与输入边界** | 最小必需输入文件有哪些？是否已通过独立字节拷贝剥离 `.env`、私钥与 `.git` 目录？ |
| **2. 执行位置账本** | 编排器、被测代码、MCP 工具进程与模型后端分别跑在宿主机、受限容器还是 microVM 内？ |
| **3. 内核与资源锁** | 是否已同时启用 `--read-only`、`noexec /tmp`、`65534` 用户、`--cap-drop=ALL`、`--memory`（禁 Swap）与 `--pids-limit`？ |
| **4. 网络与凭据面** | 默认是否为 `--network none`？若需联网，真实密钥是否留在宿主机外部代理侧而未进入沙箱内存？ |
| **5. 镜像与版本溯源** | 沙箱镜像是否已移除 `curl/wget/suid` 并锁定不可变 `@sha256` Digest？ |
| **6. 预算与硬超时** | 子会话是否共用单一总预算池？外层超时后是否在 `finally` 中按唯一容器名执行了 `docker rm -f`？ |
| **7. 产物与清理对账** | 回收 `/outputs` 是否校验了非符号链接、最大字节数与有限浮点数？异常中断后是否留存资源清理回执？ |

---

## 5. 具身智能融合：Eureka 奖励函数生成与仿真评测工作台

让我们把这套受限容器工作台放入最前沿的具身强化学习研究场景——**自动化奖励工程（如 NVIDIA Eureka / DrEureka）**。

在训练四足机器人复杂跑酷或灵巧手转笔时，人工手调奖励函数权重极其痛苦。现代方法让大模型阅读机器人环境源码后，每轮自动编写 16 个候选 Python 奖励计算脚本 `compute_reward_00.py` ... `compute_reward_15.py`，放进物理仿真器评估哪一份学出的动作最稳健：

```text
[高层 LLM 奖励生成器] ──► 产出 16 份不可信候选代码 (可能含除零 NaN、张量维度死循环或越权 IO)
          │
          ▼ (1) 宿主机静态 AST 语法与禁用模块预筛
[受限沙箱调度器] ──► 为每份候选创建独立洁净目录 /tmp/eureka/cand_i/{in:ro, out:rw}
          │
          ▼ (2) 并发启动 16 个 --network none --read-only --pids-limit=64 硬限流容器
[容器内物理仿真评估] ──► 计算奖励标量 ──► 仅将合法 JSON 指标写入 /outputs/fitness.json
          │
          ▼ (3) 超时自动 docker rm -f 强杀；宿主机按字节上限读取 JSON 择优进入下一轮进化！
```

通过这一层六重硬化沙箱隔离，哪怕第 7 号候选脚本因模型幻觉写出了无限递归或内存暴涨，也只会在 `512 MB` / `30 秒` 边界内被干净利落地单独熔断记为 `0` 分，主训练集群与另外 15 个并行评测分支毫发无损！

在真实工程落地中，为了节省不必要的容器启停开销，我们通常在拉起 Docker 沙箱**之前**先加一道微秒级的 **Python `ast`（抽象语法树）静态预检门**——无需真正运行代码，只把模型生成的文本解析成语法树，就能当场揪出夹带 `import subprocess`、`socket` 或 `eval()` 的违规代码，并强制确认目标脚本定义了规定的入口函数契约：

```python
import ast

BANNED_MODULES = {"os", "sys", "subprocess", "socket", "shutil", "ctypes", "pathlib"}
BANNED_CALLS = {"eval", "exec", "open", "__import__", "compile"}


def precheck_reward_code(source: str) -> tuple[bool, str]:
    """入箱前第一关：利用 Python AST 抽象语法树秒级拦截危险导入与内建调用。"""
    try:
        tree = ast.parse(source)
    except SyntaxError as err:
        return False, f"REJECT_SYNTAX: 第 {err.lineno} 行语法错误"

    has_entry = False
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                top_mod = alias.name.split(".")[0]
                if top_mod in BANNED_MODULES:
                    return False, f"REJECT_IMPORT: 禁止在奖励脚本中导入系统模块 '{top_mod}'"
        elif isinstance(node, ast.ImportFrom) and node.module:
            top_mod = node.module.split(".")[0]
            if top_mod in BANNED_MODULES:
                return False, f"REJECT_IMPORT: 禁止从系统模块 '{top_mod}' 导入成员"
        elif isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
            if node.func.id in BANNED_CALLS:
                return False, f"REJECT_CALL: 禁止调用高危内建函数 '{node.func.id}()'"
        elif isinstance(node, ast.FunctionDef) and node.name == "compute_reward":
            has_entry = True

    if not has_entry:
        return False, "REJECT_CONTRACT: 缺少标准入口函数 def compute_reward(...)"
    return True, "PASS_AST: 静态语法树审查通过，准许送入受限 Docker 沙箱"


good_code = "import math\ndef compute_reward(dist: float) -> float:\n    return math.exp(-2.0 * dist)\n"
bad_code = "import subprocess\ndef compute_reward(dist: float) -> float:\n    subprocess.run(['id'])\n    return 1.0\n"

for tag, snippet in [("合法奖励函数", good_code), ("夹带系统调用", bad_code)]:
    ok, msg = precheck_reward_code(snippet)
    print(f"[{tag}] -> {msg}")
```

运行该静态预筛器，标准输出如下：

```text
[合法奖励函数] -> PASS_AST: 静态语法树审查通过，准许送入受限 Docker 沙箱
[夹带系统调用] -> REJECT_IMPORT: 禁止在奖励脚本中导入系统模块 'subprocess'
```

> **切记边界**：Python 语言极其灵活（存在属性内省等动态绕过手段），因此 **AST 静态检查只能充当“低成本快速过滤前哨”，绝对不能替代外层的 Docker 容器内核隔离**！只有“AST 预筛 + 六重硬化容器沙箱”双剑合璧，才构成完整的纵深防御。

---

## 6. 最小综合演练：零信任沙箱命令构造器与安全基线校验器

下面我们用纯 Python 3 标准库编写一个可直接运行的**零信任 Docker 沙箱构造与静态安全审计模块**。它严格执行列表化 `argv` 防注入、强制校验不可变 `@sha256` 镜像摘要、拦截挂载 `/var/run/docker.sock` 或 `..` 路径穿越等高危行为，并给出了生产级超时强杀回收的执行骨架：

```python
from dataclasses import dataclass
from pathlib import PurePosixPath
import subprocess
import uuid

FORBIDDEN_HOST_PREFIXES = ("/", "/etc", "/root", "/var/run/docker.sock", "/proc", "/sys")


@dataclass(frozen=True)
class SandboxTaskSpec:
    image_digest_ref: str
    host_staging_dir: str
    host_output_dir: str
    script_rel_path: str
    cpus: float = 1.0
    memory_mb: int = 512
    pids_limit: int = 64
    timeout_sec: int = 30


def build_hardened_sandbox_cmd(spec: SandboxTaskSpec) -> tuple[str, list[str]]:
    """校验安全边界并构造零 Shell 拼接的受限 Docker 沙箱 argv 列表。"""
    if "@sha256:" not in spec.image_digest_ref:
        raise ValueError("镜像引用必须固定 @sha256:... 不可变摘要")

    for label, raw_dir in [("输入暂存区", spec.host_staging_dir), ("结果输出区", spec.host_output_dir)]:
        path = PurePosixPath(raw_dir)
        if not path.is_absolute() or ".." in path.parts:
            raise ValueError(f"{label}必须是无 '..' 的规范绝对路径: {raw_dir}")
        for bad in FORBIDDEN_HOST_PREFIXES:
            if str(path) == bad or (bad != "/" and str(path).startswith(bad + "/")):
                raise ValueError(f"严禁将敏感宿主路径挂载进沙箱: {raw_dir}")

    rel_script = PurePosixPath(spec.script_rel_path)
    if rel_script.is_absolute() or ".." in rel_script.parts:
        raise ValueError(f"脚本路径禁止越出只读输入区: {spec.script_rel_path}")
    if not (64 <= spec.memory_mb <= 4096) or not (8 <= spec.pids_limit <= 256):
        raise ValueError("内存或 PIDs 上限超出沙箱安全基线范围")

    sandbox_name = f"sbx-eval-{uuid.uuid5(uuid.NAMESPACE_OID, spec.script_rel_path).hex[:8]}"
    argv = [
        "docker", "run", "--rm",
        "--name", sandbox_name,
        "--network", "none",
        "--read-only",
        "--tmpfs", "/tmp:rw,noexec,nosuid,size=128m",
        "--user", "65534:65534",
        "--cap-drop=ALL",
        "--security-opt=no-new-privileges:true",
        f"--cpus={spec.cpus:.1f}",
        f"--memory={spec.memory_mb}m",
        f"--memory-swap={spec.memory_mb}m",
        f"--pids-limit={spec.pids_limit}",
        "-v", f"{spec.host_staging_dir}:/workspace:ro",
        "-v", f"{spec.host_output_dir}:/outputs:rw",
        spec.image_digest_ref,
        "python3", "-I", f"/workspace/{rel_script}",
    ]
    return sandbox_name, argv


def run_sandbox_with_reaper(spec: SandboxTaskSpec) -> dict[str, int | str | bool]:
    """生产执行模板：超时或异常时使用独立期限强制调用 docker rm -f 回收后台容器。"""
    sandbox_name, argv = build_hardened_sandbox_cmd(spec)
    try:
        proc = subprocess.run(argv, capture_output=True, text=True, timeout=spec.timeout_sec, check=False)
        return {"exit_code": proc.returncode, "timed_out": False, "stdout": proc.stdout[:500]}
    except subprocess.TimeoutExpired:
        subprocess.run(["docker", "rm", "-f", sandbox_name], capture_output=True, timeout=10, check=False)
        return {"exit_code": -9, "timed_out": True, "stdout": "TIMEOUT_KILLED_AND_REAPED"}


valid_spec = SandboxTaskSpec(
    image_digest_ref="embodied/eval-py:3.12@sha256:" + "ab" * 32,
    host_staging_dir="/tmp/sbx_jobs/job_042/in",
    host_output_dir="/tmp/sbx_jobs/job_042/out",
    script_rel_path="reward_candidate_03.py",
)
cid, cmd = build_hardened_sandbox_cmd(valid_spec)
print(f"[通过] 沙箱标识={cid} | 参数项数={len(cmd)}")
print("核心隔离标志:", " ".join(cmd[5:16]))
print("执行入口参数:", cmd[-3:])

for bad_case, bad_spec in [
    ("挂载 docker.sock", SandboxTaskSpec(valid_spec.image_digest_ref, "/var/run/docker.sock", "/tmp/out", "a.py")),
    ("脚本路径穿越", SandboxTaskSpec(valid_spec.image_digest_ref, "/tmp/in", "/tmp/out", "../etc/passwd")),
]:
    try:
        build_hardened_sandbox_cmd(bad_spec)
    except ValueError as err:
        print(f"[拦截 - {bad_case}] {err}")
```

运行上述脚本，终端标准输出精确如下：

```text
[通过] 沙箱标识=sbx-eval-d0bef346 | 参数项数=26
核心隔离标志: --network none --read-only --tmpfs /tmp:rw,noexec,nosuid,size=128m --user 65534:65534 --cap-drop=ALL --security-opt=no-new-privileges:true --cpus=1.0 --memory=512m
执行入口参数: ['python3', '-I', '/workspace/reward_candidate_03.py']
[拦截 - 挂载 docker.sock] 严禁将敏感宿主路径挂载进沙箱: /var/run/docker.sock
[拦截 - 脚本路径穿越] 脚本路径禁止越出只读输入区: ../etc/passwd
```

---

## 7. 具身连接点：从本章通往机器人技术栈

把零信任沙箱工作台融入具身研发闭环，你将解锁安全高效的自动化算法进化管线：

- **强化学习奖励函数自动进化（Eureka 范式）**：衔接[强化学习运动控制（PPO / AMP）](../../embodied-core/12-RL-Locomotion-PPO-RMA-and-AMP.md)，用本章的六重硬化容器安全隔离大模型生成的候选奖励函数，防止坏代码破坏长周期训练主进程。
- **大规模 Agent 评测基准与分母完整性**：在运行代码生成或具身规划基准测试时，结合[评测与实验管理](../../llm-engineering/06-评测与实验管理.md)，将超时强杀（`timed_out`）、沙箱拒绝与业务断言失败如实计入评测分母，杜绝“只统计成功样本”的幸存者偏差。
- **Agent 工具调用与 MCP 协议边界**：当沙箱内的 Agent 需要通过标准协议调用外部传感器查询或知识库工具时，衔接[工具使用](../../agentic-patterns/01-核心章节/05-工具使用.md)与[模型上下文协议（MCP）](../../agentic-patterns/01-核心章节/10-模型上下文协议-MCP.md)。
- **从“单容器防线”升级到“多层策略治理与真机双重门禁”**：单个容器锁紧之后，如何治理跨工具白名单、防范硬链接挂载逃逸，以及为何“在仿真沙箱里跑通的动作绝不能直接发给真机电机”？请继续阅读收官章[Agent 沙箱策略与审计](./11-Agent沙箱策略与审计.md)。

---

## 8. 常见误区

- **误以为“跑在普通默认 `docker run` 容器里就算安全沙箱”**：默认容器拥有容器内 `root`、完整外网连接且无内存/`PID` 限制，必须叠加 `--read-only`、`--network none`、`--cap-drop=ALL`、`--pids-limit` 等硬化参数才具备沙箱隔离力。
- **为了在沙箱里调 Docker 而挂载宿主机的 `/var/run/docker.sock`**：把宿主机 Docker 套接字挂进沙箱等同于把宿主机 `root` 权限双手奉上；确需嵌套容器能力时应使用带独立内核与私有引擎的 microVM 沙箱。
- **误以为“把整个项目目录以 `:ro` 只读挂载进沙箱就不会泄密”**：`:ro` 只防篡改写回，不防读取！只要挂载目录里包含 `.env` 或私钥，沙箱代码就能读出内容并通过任何未封死的网络或标准输出通道泄露。
- **用 `f"sh -c 'python3 {user_input}'"` 拼接命令启动沙箱**：极易遭受分号与反引号 Shell 命令注入，所有外部输入一律通过 `argv` 字符串列表直接传给可执行程序。
- **以为 Python `subprocess.run(..., timeout=30)` 超时抛出异常后容器就自动停了**：客户端等待超时不会通知后台 `dockerd` 杀死容器，必须按预设的唯一 `--name` 显式调用 `docker rm -f` 强制回收。
- **把模型输出的 `"APPROVED"` 或 HTTP `200` 当作任务验收证据**：必须凭沙箱外部独立读取的进程退出码、结构化回执与产物校验结果判定成败。

---

## 小结

- 在宿主机裸跑 AI 生成代码面临误删文件、窃取密钥、Fork 炸弹拖垮整机与 `.git/hooks` 隐蔽持久化四大威胁；工程上应按威胁等级选用**六重硬化受限容器**或**独立 Guest 内核的 microVM 沙箱**，并事先理清各组件的真实物理执行位置。
- 标准硬化容器沙箱由六重防线构成：`--read-only` 配合 `noexec` 的 `/tmp` 内存盘、`--network none` 断网（或宿主机侧白名单代理与占位凭据替换）、`--cpus`/`--memory`（禁 Swap）/`--pids-limit` 资源硬限流、`nobody` 用户 + `--cap-drop=ALL` + `no-new-privileges`、最小暂存目录输入输出分离，以及超时 `docker rm -f` 强制回收。
- 动态构造沙箱命令必须使用无 Shell 拼接的 `argv` 数组并开启 `python3 -I` 隔离模式；审阅配置应看参数展开后的最终有效态（注意删除 `deny` 即扩权）。
- 远程与异步沙箱调度需分离传输、模型文本、进程退出码与产物验证四层证据，并依靠 `request_key` 幂等键、`etag` 版本锁、流消费 ACK 游标及独立清理截止期防止孤儿资源泄漏。

---

## 练习与参考答案

1. **让编码 Agent 审阅本地项目并生成测试报告时，“直接读写挂载原仓库”、“只读挂载原仓库（`:ro`）”与“仅拷入目标子目录至临时暂存区挂载”三种方式各自有什么安全边界？为什么 `:ro` 不能保护原目录里的 `.env` 密钥？**
   - **参考答案**：直接读写挂载允许代码篡改源码、`.git/hooks` 及同 `inode` 硬链接关联的外部文件；原仓库 `:ro` 只读挂载能阻止沿该路径写回篡改，但**只读仅保证完整性、不保证机密性**——沙箱进程仍可读取目录内可见的 `.env` 明文并通过允许的网络出口或标准输出外传；唯有仅拷贝最小必需非敏感文件到洁净暂存目录挂载，才能从源头缩小暴露面。
2. **在构建评测 AI 生成 Python 代码的受限容器时，如果已经设置了 `--memory=512m` 和 `--cpus=1.0`，为什么还必须额外加上 `--pids-limit=64` 与 `--tmpfs /tmp:rw,noexec,nosuid,size=128m`？**
   - **参考答案**：恶意或失控的递归 `fork()` 炸弹每个空壳子进程占用内存极小，在触及 `512m` 内存上限前就会耗尽宿主机内核全局 PID 表导致整机瘫痪，`--pids-limit=64` 能硬性锁死容器内最大进程/线程总数；而在 `--read-only` 下提供带 `noexec,nosuid` 与容量上限的 `/tmp`，既满足合法库写临时文件的需求，又阻止攻击者在临时目录写入并直接执行恶意二进制程序或提权。
3. **某评测脚本使用 `subprocess.run(["docker", "run", "--rm", "eval-img", "python3", "/work/test.py"], timeout=15)`。当 `test.py` 陷入 `while True: pass` 死循环触发 15 秒超时异常后，后台发生了什么？应如何改造才能杜绝算力泄漏？**
   - **参考答案**：`TimeoutExpired` 仅终止了宿主机上的 `docker` CLI 客户端进程，后台 `dockerd` 管理的容器并未收到停止信号，会继续无限占满 CPU 空转（连 `--rm` 都因容器未退出而无法触发）。改造方法是在 `docker run` 时指定唯一 `--name sbx-<id>`，并在捕获超时异常或 `finally` 分支中以独立超时显式执行 `["docker", "rm", "-f", "sbx-<id>"]` 强杀回收。
4. **在调用远程云沙箱异步 API 启动评测任务时，若客户端在 `waitUntilRunning` 阶段遭遇网络超时，为什么不能立刻生成新请求重新调用 `create`？正确的恢复流程是什么？**
   - **参考答案**：客户端等待超时不代表服务端未接受请求，远端沙箱很可能已在后台成功启动计费；换新请求重新 `create` 会制造重复计费的孤儿沙箱甚至重复执行非幂等外部写入。正确流程是持久化最初的幂等 `request_key` 与沙箱 `UID`，先用原 `request_key`/身份回读远端沙箱与进程真实状态，续接已确认的流游标，最后在独立清理时限内按 `UID` 完成资源回收对账。

---

## 参考与来源

- [Docker Engine Security — Kernel Capabilities, Seccomp & Rootless](https://docs.docker.com/engine/security/) — Docker 官方容器内核能力裁剪、Seccomp 系统调用过滤与安全加固基线
- [OWASP Docker Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Docker_Security_Cheat_Sheet.html) — 行业通用的受限容器运行基线（`--read-only`、`--cap-drop=ALL`、`no-new-privileges`、`--pids-limit`）
- [Docker AI Sandboxes Architecture & Capabilities Documentation](https://docs.docker.com/ai/sandboxes/) — Docker 官方 Agent 沙箱（microVM、工作区隔离与凭据代理机制）参考文档
- [Eureka: Human-Level Reward Design via Coding Large Language Models](https://eureka-research.github.io/) — 具身智能利用大模型自动生成强化学习奖励函数并在隔离仿真环境中进化评估的代表性工作
