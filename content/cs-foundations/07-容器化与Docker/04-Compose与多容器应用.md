# 04 · Compose 与多容器应用

> **学习目标**：从零读懂并独立编写声明式 `compose.yaml` 多容器编排配置，掌握五大顶层对象（`services`、`networks`、`volumes`、`configs`、`secrets`）与完整生命周期管理，吃透 `depends_on` 配合 `healthcheck` 区分“容器进程启动”与“推理服务真正就绪”的门禁机制，厘清 `.env` 插值与 `$$` 转义边界，并能编排共享 `/dev/shm` 的“相机采集 + VLA 推理 + 数据录包”具身工作流。

> **前置建议**：建议先学习 [03 · 数据、网络与镜像仓库](./03-数据-网络-仓库.md) 与 [进程、systemd 与任务调度](../08-Linux系统与运维/04-进程-systemd-任务调度.md)。

---

## 1. 为什么需要 Docker Compose：从“手抄便签”到“交响乐团总谱”

### 1.1 手敲十条 `docker run` 的崩溃时刻

在前两章中，我们已经能熟练地为单个程序构建镜像并挂载数据卷运行。然而，无论是现代后端系统还是具身智能机器人软件栈，几乎从来不是“单打独斗的一个进程”：

- 一套常规 Web 遥测后台至少包含：**网关入口（Nginx）+ 业务 API 服务 + PostgreSQL 数据库 + Redis 缓存**；
- 一套桌面机械臂真机实验台往往同时运行：**多目 RGB-D 相机驱动容器 + 7B 参数 VLA 策略推理容器 + 机械臂底层控制桥接容器 + MCAP 数据录包容器 + 可视化监控容器**。

如果你试图写一个充满十几条长命令的 `start_all.sh` 脚本，每次实验前挨个执行 `docker network create ...`、`docker volume create ...`、`docker run -d --name ...`，三天之内就会陷入四重工程泥潭：

1. **隐式状态不可复现**：昨天师兄临时在命令行补了一个 `-e THRESHOLD=0.4` 调通了抓取，关掉终端忘了写进文档，今天你重跑死活复现不出来；
2. **启动时序混乱**：VLA 模型还没把 14 GB 权重加载进显卡，下游相机和控制节点已经扑上去请求推理，刷出满屏红色报错后纷纷崩溃退出；
3. **清理残留成灾**：停止实验时漏删了某个容器或临时网桥，下次启动立刻报 `Conflict. The container name "/cam_node" is already in use`；
4. **代码与基础设施脱节**：无法通过 `git diff` 一眼审阅本次升级究竟改了哪个端口、哪块挂载目录或哪项 GPU 限额。

### 1.2 跨学科心智模型：声明式“交响乐团总谱”与五大顶层对象

**Docker Compose** 正是为终结上述混乱而生的单机多容器声明式编排工具（注：现代 Docker 已将其内置为 Go 语言编写的官方 CLI 插件，命令中间是空格 **`docker compose`**；早年带连字符的 Python 版独立工具 `docker-compose` V1 已停止维护，请统一使用新版空格语法）。

我们可以把编写 `compose.yaml` 理解为谱写一份**「交响乐团总谱」**：

- 过去敲 `docker run` 是**命令式（Imperative）**——像指挥家在后台挨个拍乐手肩膀递纸条：“小提琴先进场，大提琴坐三号位……”；
- 现在写 `compose.yaml` 是**声明式（Declarative）**——你只需在总谱上写明“整场演出由哪些声部组成、共用哪张舞台网络、谱架上放什么乐谱”，然后敲下一句 `docker compose up -d`。Compose 引擎会自动比对“当前现状”与“总谱终态”：缺的网络自动建、没起的容器按依赖顺序拉起、改了配置的服务精准重建、没改的服务纹丝不动！

一份标准的 `compose.yaml` 总谱围绕**五大顶层对象**组织全局架构：

```text
  compose.yaml (一个完整的 Compose Project 项目边界)
  ├── services:  核心声部 —— 定义每个运行容器的镜像、命令、环境变量、设备与健康检查
  ├── networks:  通信音场 —— 定义哪些服务处于同一虚拟网桥并自动开启服务名 DNS 互访
  ├── volumes:   持久乐库 —— 声明脱离容器生命周期、受项目托管的命名数据卷
  ├── configs:   公开乐谱 —— 将非敏感运行配置文件只读挂载进指定容器，实现配置与镜像解耦
  └── secrets:   加密信封 —— 将密码、API 私钥以内存临时文件 (/run/secrets/...) 安全注入容器
```

把单容器命令、单机 Compose 编排与集群级 Kubernetes 放在同一坐标系中对比，就能清晰锚定本章工具的生态位：

| 编排层级 | 典型入口工具 | 适用物理规模 | 具身智能典型落地位置 |
| :--- | :--- | :--- | :--- |
| **单进程命令级** | `docker run` | 1–2 个临时工具容器 | 跑一次性标定脚本、模型格式转换、离线卷快照打包 |
| **单机应用栈级** | **`docker compose`** | **单台主机内 2–15 个协同容器** | **车载边缘计算盒（Jetson Orin）全栈运行、研发工作站多节点联调** |
| **多机集群级** | `Kubernetes` (`k8s`) | 数十至数千台服务器集群 | 云端大规模并行强化学习仿真农场、车队云平台高可用后端 |

---

## 2. 从零读懂 `compose.yaml` 与核心生命周期操作

### 2.1 手把手拆解第一份可运行双容器编排配置

我们先用一套极简但五脏俱全的“机器人实验元数据存储库（`db`）+ 自动连通性巡检器（`probe`）”示例，零盲区读懂 `compose.yaml` 的每一个核心字段：

```yaml
name: robot-telemetry-lab

services:
  db:
    image: postgres:17
    restart: unless-stopped
    environment:
      POSTGRES_USER: embodied
      POSTGRES_DB: episodes
      POSTGRES_PASSWORD_FILE: /run/secrets/pg_pass
    secrets:
      - pg_pass
    volumes:
      - pg_data:/var/lib/postgresql/data
    networks:
      - backend_net
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U \"$$POSTGRES_USER\" -d \"$$POSTGRES_DB\""]
      interval: 3s
      timeout: 3s
      retries: 10
      start_period: 10s

  probe:
    image: postgres:17
    depends_on:
      db:
        condition: service_healthy
    secrets:
      - pg_pass
    networks:
      - backend_net
    entrypoint: ["/bin/sh", "-c"]
    command:
      - |
        export PGPASSWORD="$$(cat /run/secrets/pg_pass)"
        exec psql -h db -U embodied -d episodes -c "SELECT 'Telemetry DB Ready!' AS status;"

networks:
  backend_net:
    driver: bridge

volumes:
  pg_data:

secrets:
  pg_pass:
    file: ./local_db_pass.txt
```

初学者第一次阅读上面这 40 行 YAML，只需抓住四个关键结构规律：

1. **服务名即网络主机名**：`probe` 服务里的 `psql -h db` 直接填了 `db`！因为 Compose 默认把同一网络下的服务名注册进内置 DNS，彻底告别查询 IP 地址。
2. **数据库零端口外泄**：注意 `db` 服务里既没写 `ports`，也没必要对外暴露 `5432`——只要同在 `backend_net` 网桥内部，`probe` 就能安全直连数据库，而宿主机外网完全摸不到它（若确需暴露网关服务到宿主机本机，才写 `ports: ["127.0.0.1:8080:80"]`；至于 `expose` 字段仅作文档说明，既不发布主机端口也不充当防火墙）。
3. **`secrets` 文件注入机制**：宿主机当前目录下的 `./local_db_pass.txt`（务必加入 `.gitignore` 绝不提交进代码库！）会被只读挂载到容器内的 `/run/secrets/pg_pass`，避免数据库密码明文出现在 `docker inspect` 的环境变量列表里。注意：官方数据库镜像的初始化变量**仅在数据卷为空的首次建库时生效**；如果 `pg_data` 卷里已经建好库，事后单改密码文件并不会自动修改库内已有账户密码（此外升级数据库大版本时须核对官方挂载路径变更，如 PostgreSQL 18+ 官方镜像已将数据根挂载点调整为 `/var/lib/postgresql`，切忌盲目只改镜像 Tag）。
4. **`restart` 自动守护策略**：长驻服务推荐配置 `restart: unless-stopped`（意外崩溃或机载电脑断电重启后由守护进程自动拉起，除非人工显式停止）；而像 `probe` 这样跑完即收工的一次性巡检或数据迁移任务则保持默认 `no`。

在本地空目录保存好上述 `compose.yaml` 后，只需五条命令即可亲手走完“安全生成凭证 → 静态预检 → 拉起守护库 → 执行健康门禁巡检 → 干净收工”全流程：

```bash
# 1. 以 077 严格掩码生成仅当前用户可读的随机密码文件，并写入 .gitignore 防误传
(umask 077; openssl rand -hex 24 > local_db_pass.txt)
printf 'local_db_pass.txt\n' >> .gitignore

# 2. 静态校验 YAML 语法，随后后台启动数据库并运行一次性巡检任务（自动等待 db 达成 healthy！）
docker compose config --quiet
docker compose up -d db
docker compose run --rm probe

# 3. 演练完毕销毁容器与网络（保留 pg_data 命名卷；若确认彻底清场再单独运行 down -v）
docker compose down
```

### 2.2 日常运维七大生命周期命令与 `down -v` 红线

在存有 `compose.yaml` 的目录下，日常操控整套多容器系统只需以下七条高频命令：

| 命令写法 | 工程作用说明 | 关键注意事项与排坑提示 |
| :--- | :--- | :--- |
| **`docker compose config`** | 解析校验 YAML 语法并打印展开变量后的最终生效配置 | **仅做静态语法与变量插值预检**，不能证明镜像存在、密码正确或网络实际连通！ |
| **`docker compose up -d`** | 按依赖拓扑在后台（`-d`）创建网络、卷并拉起所有常驻服务 | 若修改了本地代码需重编镜像，请追加 `--build`（即 `docker compose up -d --build`） |
| **`docker compose ps`** | 查看当前项目下各服务容器的运行状态、健康状态（`healthy`）与端口 | 排查故障第一步，重点观察是否有容器处于 `Restarting` 或 `unhealthy` |
| **`docker compose logs -f`** | 实时滚动聚合查看所有（或指定某一个）服务的标准输出日志 | 例如只盯推理服务日志：`docker compose logs -f vla_policy` |
| **`docker compose exec 服务名 bash`** | 在**正在运行**的目标服务容器内新开一个交互式终端排障 | 区别于 `docker compose run --rm 服务名`，后者会额外新建一个独立临时容器！ |
| **`docker compose down`** | 停止并销毁当前项目的所有容器与默认虚拟网络 | **默认安全保留命名卷（如 `pg_data`）中的数据**，适合日常下班停机 |
| **`docker compose down -v`** | 销毁容器与网络的同时，**连根删除项目声明的所有内部命名卷！** | **高危红线命令！** 仅在确认清空测试环境时使用（注：标记为 `external: true` 的外部卷不会被它删除） |

---

## 3. 启动门禁的真相：`depends_on` + `healthcheck` 破除“假就绪”幻觉

### 3.1 认知破障：“乐手进场坐下”绝不等于“乐器调好音能演奏”

如果在 `compose.yaml` 里只写简写形式的 `depends_on: [vla_policy]`，默认触发条件是 **`condition: service_started`**。这是无数多容器机器人项目每次开机都报错退出的罪魁祸首！

请切身感受一下物理时间差：当你启动一个搭载 70 亿参数（7B）视觉-语言-动作大模型（VLA）的推理容器时，Linux 内核只需 **`0.08 秒`** 就能把容器主进程 `python3 server.py` 创建出来——就在这一瞬间，Docker 立即宣布：**“报告！`vla_policy` 容器已启动（`service_started`）！”** 并立刻放行下游的 `camera_driver` 和机械臂控制节点。

然而此时此刻，`server.py` 才刚刚执行到第一行 `import torch`，接下来还要初始化 CUDA 驱动上下文、从固态硬盘读取 14 GB 的 Safetensors 模型权重、编译 CUDA Graph 算子，直到第 **`12 秒`** 才会真正打开 `8000` 端口接收推理请求！于是从第 `0.1 秒` 到第 `12 秒` 之间，早已抢跑的相机与控制节点发出的每一帧请求全部撞在铁板上，抛出刺眼的 `ConnectionRefusedError`！

> **为什么严禁用 `sleep 15` 凑合解决？** 很多同学图省事在下游启动脚本开头硬塞一句 `sleep 15`。这在工程上极其脆弱：工作站冷启动磁盘缓存未热时加载可能要 `22 秒`（`sleep 15` 照样崩）；而热重启仅需 `4 秒`（每次调试白白干等 `11 秒`）。正确的分布式工程范式是**基于真实状态探测的就绪门禁（Readiness Gate）**！

### 3.2 `healthcheck` 五大参数与 `start_period` 宽限期精讲

把启动门禁升级为“乐器调好音亮绿灯才准开演”，只需两步配合：上游服务定义 `healthcheck` 自检探针，下游服务声明 `condition: service_healthy`。两者协作的完整状态机时间线如下：

```text
  t=0s                t=6s (模型权重载入显存完毕，监听 :8000/healthz)
  │                   │
  ▼ [vla_policy 进程启动]                                      [camera_driver 零报错平稳接入！]
  ├── starting (处于 start_period 宽限期内：探针未通不扣重试分！) ──► healthy (探针返回 0，亮绿灯！) ──► 放行下游！
  └─(若只配 service_started，下游在 t=0.1s 抢跑，连续 6 秒撞上 ConnectionRefused！)
```

编写大模型推理或重型硬件驱动的 `healthcheck` 时，五个参数缺一不可，尤其要吃透 **`start_period`（启动初始化宽限期）** 的妙用：

- **`test`**：实际执行的探测命令，进程退出码为 `0` 视为健康，`非 0` 视为失败（如调用轻量无副作用的 `curl -fsS http://127.0.0.1:8000/healthz` 或 `python3 -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/healthz')"`——注意用 Python 标准库探测连 `curl` 都不用额外装！）；
- **`interval`**（如 `2s`）：每隔多久探测一次；
- **`timeout`**（如 `3s`）：单次探测超过几秒未响应即判超时失败；
- **`retries`**（如 `5`）：连续失败多少次后正式将容器打入 `unhealthy` 冷宫；
- **`start_period`**（如 `30s`，**具身大模型必配关键项！**）：给容器预留的“热身宽限期”。在这前 `30` 秒内，如果模型还在读盘尚未响应，探测失败**不会计入 `retries` 失败次数**；而一旦模型在第 `8` 秒提前加载完成使某次探测返回 `0`，容器**立刻提前转为 `healthy`**，一秒钟都不多等！

同时请谨记工程韧性底线：**启动期通过了 `service_healthy`，不代表运行三个小时后推理服务不会因显存碎片或网络抖动短暂重启**。因此下游业务代码内部依然必须保留合理的请求超时（Timeout）、指数退避重连（Backoff Retry）与机器人看门狗安全降级逻辑（如连续 3 帧未收到 VLA 动作则保持当前关节位置锁死）。

---

## 4. 环境变量、秘密转义与现代编排扩展边界

### 4.1 新手头号大坑：Compose 插值 `$VAR` vs 容器运行期 `$$VAR`

仔细回看第 2.1 节的 `compose.yaml`，为什么 `healthcheck` 里面写的是双美元符号 `$$POSTGRES_USER`，而不是单个 `$POSTGRES_USER`？

这里藏着 Compose 最容易让人抓狂的**两阶段变量展开时机**——我们可以用**「排练厅印谱填空」**与**「舞台现场看手势」**来秒懂：

1. **单个 `$VAR` 或 `${VAR:-默认值}`（排练厅印谱时由宿主机替换！）**：
   当你敲下 `docker compose up` 时，宿主机上的 Compose CLI 会先扫描整份 `compose.yaml`，把所有单个 `$` 开头的变量用**宿主机当前环境变量或项目根目录 `.env` 文件里的值**直接替换掉！如果宿主机根本没定义 `POSTGRES_USER`，单个 `$POSTGRES_USER` 在发给容器前就被替换成了**空字符串 `""`**！
2. **双写 `$$VAR`（转义保留到舞台现场由容器内部展开！）**：
   写成 `$$POSTGRES_USER` 时，Compose 在宿主机解析阶段会把它转义剥去一层变成字面的单美元符 `$POSTGRES_USER` 原样送进容器；等到容器内部的 `/bin/sh` 真正执行命令那一刻，再去读取**容器自己肚子里的环境变量**！

你可以随时运行 `docker compose config` 亲眼检查展开后的真实文本，避免被隐式替换暗算。此外，初学者常把同目录下的 **`.env` 文件**与服务级 **`env_file:` 字段**混为一谈，一张对照表即可彻底厘清整条变量覆盖优先级链（由高到低）：

| 配置来源（优先级从高到低） | 作用范围与生效阶段 | 工程推荐用途 |
| :--- | :--- | :--- |
| **1. 终端命令行注入**（如 `ROS_DOMAIN_ID=9 docker compose up`） | 最高优先级；覆盖 `.env` 同名插值变量 | 临时单次实验切换域 ID 或传入当前 `$(id -u)` |
| **2. 服务内 `environment:` 显式键值** | 直接写入目标容器运行环境，覆盖 `env_file` 与镜像默认 `ENV` | 固定声明该服务核心运行开关（如 `PYTHONUNBUFFERED: "1"`） |
| **3. 服务内 `env_file: ./cam.env`** | 批量把指定文件中的键值对注入**该容器内部**（不参与 YAML 顶层插值） | 按模块拆分多套长参数表（如相机曝光参数表、控制器增益表） |
| **4. 项目根目录 `.env` 默认插值文件** | Compose 启动时自动读取，专供 `compose.yaml` 内的 `${VAR}` 占位符填空 | 存放跨服务共用的非敏感默认常量（切勿当作密码保险箱，密码走 `secrets`！） |
| **5. 镜像 `Dockerfile` 里的 `ENV`** | 兜底默认值；未在外部覆盖时生效 | 提供开箱即用的保底路径或默认语言编码 |

### 4.2 `profiles` 按需编排、Dev Containers 与安全加固基线

在机器人实验现场，我们平时跑自动化评测只需要“相机 + 策略”两个核心容器；只有采集新数据集时才需要拉起“MCAP 录包器”，只有排障看三维点云时才需要拉起耗资源的“Foxglove / RViz 可视化桥接器”。

难道要复制粘贴维护三份几乎一样的 `compose-base.yaml`、`compose-record.yaml`、`compose-viz.yaml` 吗？完全不需要！使用 **`profiles`（按需场景分组）** 即可在一份总谱内优雅切换：

- 未标记 `profiles` 的服务属于**默认必启核心组**，敲 `docker compose up -d` 自动启动；
- 标记了 `profiles: ["record"]` 的服务平时静默休眠，只有当你显式指定 **`docker compose --profile record up -d`** 时才会一并唤醒！

在多人协作开发中，Compose 还常与 **VS Code Dev Containers（`.devcontainer/devcontainer.json`）** 深度结合：新入职的同学无需在本机折腾半天 ROS 2 编译器、CUDA 头文件与代码格式化工具，只需克隆仓库点击“Reopen in Container”，编辑器就会直接连入 Compose 拉起的开发工作台容器（同时自动陪跑旁边的仿真器与数据库容器），实现全团队“开箱即同构”！但请牢记定位分野：开发容器为了调试顺手往往包含 `gdb`、编译器和源码 `Bind Mount`，绝不可直接拿去充当精简生产运行镜像。

此外，遵循最小权限安全设计，生产 Compose 服务支持直接声明内核级加固参数：对无需改写程序目录的服务开启只读根文件系统 `read_only: true`，通过 `cap_drop: ["ALL"]` 剥离多余的 Linux 内核特权能力，加上 `security_opt: ["no-new-privileges:true"]` 阻断提权路径。至于单机 Compose 与集群级编排的边界也十分清晰：单台机器人车载算力盒或单台研发工作站用 Compose 简洁高效；一旦扩展到几十台云端训练/仿真节点的跨机器自动调度、故障漂移与滚动扩缩容，则应交棒给第 06 章的 [06 · 编排、Kubernetes 与 etcd](./06-编排-Kubernetes-etcd.md)。

### 4.3 现代 AI 扩展边界：顶层 `models` 声明与 `provider` 宿主执行审阅

随着端侧与本地大模型推理普及，新版 Docker Compose（`2.36+` / `2.38+`）引入了两项面向 AI 应用的高阶声明能力，在阅读前沿开源项目配置时需准确把握其运行与安全边界。

**第一类：顶层 `models` 模型依赖声明（Compose `2.38.0+`）**。它允许将 OCI 格式封装的 AI 模型作为平台级依赖声明在顶层 `models:` 块中，再由业务 `service` 显式绑定连接变量（短语法会按逻辑名自动派生 `*_URL` 与 `*_MODEL` 环境变量，下面展示更清晰的显式长语法）：

```yaml
services:
  planner:
    image: registry.lab.local/embodied/task-planner:1.0.0
    models:
      vlm_brain:
        endpoint_var: AI_BASE_URL
        model_var: AI_MODEL_ID

models:
  vlm_brain:
    model: ai/qwen2.5-vl:7b-q4
    context_size: 4096
```

审查此类配置时需核对三层边界：一是 YAML 逻辑键名（`vlm_brain`）、OCI 资产名与客户端请求 JSON 里的 `model` 字段分属不同命名空间；二是切勿在容器内把 `localhost` 误当成宿主机推理服务地址，且须核实注入的 `AI_BASE_URL` 末尾是否已含 `/v1` 路径；三是调大 `context_size` 会成倍推高显存 KV Cache 占用，不能仅按量化权重体积估算硬件容量（即便设 `temperature=0` 也无法跨异构显卡保证逐比特输出一致，详见 [09 · AI 容器与硬件运行边界](./09-AI容器与硬件运行边界.md)）。

**第二类：`provider` 外部能力服务的宿主执行路径（Compose `2.36.0+`）**。普通 `service` 跑在隔离容器内，而带有 `provider:` 字段的服务代表直接调用宿主机上的 Docker CLI 插件或 `PATH` 中的本地可执行程序置备外部资源。**安全审阅铁律**：拿到第三方仓库的 `compose.yaml` 时，绝不能因为没看到 `privileged: true` 或敏感 `volumes` 就盲目敲 `docker compose up`——必须检查是否含 `provider` 字段及其 `type` 来源，防止恶意配置借宿主机插件路径直接在宿主系统执行任意外部代码（沙箱隔离纵深详见 [10 · Docker 沙箱与 Agent 工作台](./10-Docker沙箱与Agent工作台.md)）。

---

## 5. 具身系统实战：一套 `compose.yaml` 编排“相机采集 + VLA 推理 + 数据录包”并共享 `/dev/shm`

### 5.1 为什么多容器传高清图像必须抢救 `/dev/shm`？

现在我们将前三章的全部功力融会贯通，设计一套真实的具身机器人机载三容器协同系统：**三目 RGB 相机采集驱动（`camera_driver`）+ GPU VLA 动作大模型推理（`vla_policy`）+ 按需高带宽数据录包（`mcap_recorder`）**。

动手写 YAML 前，先算一笔关乎系统生死的带宽与延迟账：3 路 `1280 × 720` 分辨率、3 通道 RGB 相机以 `30 Hz` 采样，每秒钟产生的原始图像字节流高达：

$$B_{\text{stream}} = 1280 \times 720 \times 3 \times 3 \times 30 \approx 248.8\,\text{MB/s}$$

如果让相机容器把这每秒 250 MB 的图像序列化成字节流走 TCP/UDP 网络发给推理容器和录包容器，光是内核态与用户态之间的多次内存拷贝和协议栈打包就会白白吃掉两三个 CPU 核心，并引入数毫秒的额外控制抖动！

最优解是让三个容器像**「围坐在同一张中央旋转圆桌旁的三位工匠」**一样，通过 Linux **POSIX 共享内存（`/dev/shm`）** 传递图像：相机驱动直接把图像解码写进 `/dev/shm` 的环形缓冲区（Ring Buffer），然后只通过轻量通知告诉 VLA 推理器和录包器“去读圆桌第 5 号槽位的内存指针”——**全程零内存拷贝（Zero-Copy）**！

要打通这张共享内存圆桌，必须跨越 Docker 默认配置设下的**两道关卡**：

1. **打破 IPC Namespace 隔离墙**：默认每个容器有自己独立的 `/dev/shm`。在 Compose 中，我们无需粗暴开启全宿主机裸奔的 `ipc: host`，而是优雅地把 `vla_policy` 设为 **`ipc: shareable`**（创建一张允许队友加入的专属共享圆桌），再让 `camera_driver` 和 `mcap_recorder` 声明 **`ipc: "service:vla_policy"`** 精准坐到同一张桌旁！
2. **打破默认 `64 MB` 容量紧箍咒**：Docker 默认给每个容器分配的 `/dev/shm` 大小**只有区区 `64 MB`**！一旦存入十几帧多目高清图像或开启 PyTorch 多进程数据加载，`/dev/shm` 瞬间爆满，程序不会报友好的 `MemoryError`，而是直接收到 Linux 内核惨烈的硬件级异常信号 **`SIGBUS`（`Bus error (core dumped)`）** 当场暴毙！因此必须显式配置 **`shm_size: "2gb"`** 留足安全余量。

```text
           ┌──────────────────────────────────────────────────────────┐
           │     共享 IPC 命名空间 (/dev/shm, shm_size: 2 GB)         │
           │     [ 三目高清图像零拷贝环形缓冲区 Ring Buffer ]         │
           └─────────▲──────────────────┬───────────────────┬─────────┘
        写入原始帧   │                  │ 零拷贝直读推理    │ 零拷贝异步落盘
  ┌──────────────────┴───┐   ┌──────────▼───────────┐   ┌───▼──────────────────┐
  │  camera_driver 容器  │   │   vla_policy 容器    │   │  mcap_recorder 容器  │
  │ (透传 /dev/video*    │   │ (NVIDIA GPU + 权重   │   │ (profiles: [record]  │
  │  等 vla healthy 启动)│   │  start_period: 25s)  │   │  对齐宿主机 UID 写盘)│
  └──────────────────────┘   └──────────────────────┘   └──────────────────────┘
```

### 5.2 生产级具身三容器 `compose.yaml` 完整清单

下面这份 `compose.yaml` 凝聚了 GPU 算力预留、`shm_size` 零拷贝共享、`start_period` 就绪门禁、只读标定保护、宿主机 `UID/GID` 防权限污染以及 `profiles` 按需录包六大工程最佳实践：

```yaml
name: embodied-vla-cell

services:
  # 1. 核心大脑：VLA 视觉-语言-动作大模型推理服务
  vla_policy:
    image: registry.lab.local/embodied/openvla-server:1.2.0@sha256:4a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b
    restart: unless-stopped
    ipc: shareable
    shm_size: "2gb"
    environment:
      PYTHONUNBUFFERED: "1"
      ROS_DOMAIN_ID: "${ROS_DOMAIN_ID:-42}"
      MODEL_CKPT_DIR: /models/vla-7b
    volumes:
      # 几十 GB 的大模型权重以只读方式挂入，防误删误改
      - type: bind
        source: ./checkpoints/vla-7b
        target: /models/vla-7b
        read_only: true
    deploy:
      resources:
        reservations:
          devices:
            - driver: nvidia
              count: 1
              capabilities: [gpu]
    healthcheck:
      # 用内置 python3 探测 /healthz（确认模型已载入 GPU 显存且完成一次预热前向传播）
      test: ["CMD", "python3", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/healthz')"]
      interval: 2s
      timeout: 3s
      retries: 5
      start_period: 25s

  # 2. 视觉感官：多目相机采集节点（等待 VLA 真正就绪后再开流）
  camera_driver:
    image: registry.lab.local/embodied/realsense-node:1.0.4
    restart: unless-stopped
    ipc: "service:vla_policy"
    depends_on:
      vla_policy:
        condition: service_healthy
    devices:
      - /dev/video0:/dev/video0
      - /dev/video2:/dev/video2
    group_add:
      - video
    environment:
      PYTHONUNBUFFERED: "1"
      ROS_DOMAIN_ID: "${ROS_DOMAIN_ID:-42}"
      VLA_ENDPOINT: "http://vla_policy:8000/act"
    volumes:
      - type: bind
        source: ./calib
        target: /etc/robot/calib
        read_only: true

  # 3. 记忆黑匣子：MCAP 数据录包器（仅在开启 --profile record 时唤醒）
  mcap_recorder:
    image: registry.lab.local/embodied/mcap-recorder:1.1.0
    profiles: ["record"]
    ipc: "service:vla_policy"
    user: "${HOST_UID:-1000}:${HOST_GID:-1000}"
    depends_on:
      camera_driver:
        condition: service_started
    environment:
      ROS_DOMAIN_ID: "${ROS_DOMAIN_ID:-42}"
      BAG_PREFIX: "teleop_demo"
    volumes:
      - type: bind
        source: ./bags
        target: /data/bags
```

看，有了这份不到 80 行的声明式总谱，现场操作变得像呼吸一样清爽而确定：

```bash
# 场景 A：日常无录包纯推理联调（仅拉起 vla_policy -> 绿灯后自动拉起 camera_driver）
docker compose up -d

# 场景 B：正式采集演示数据集（传入宿主机 UID 防止文件锁死，并唤醒 record 录包组）
HOST_UID=$(id -u) HOST_GID=$(id -g) docker compose --profile record up -d

# 实验结束安全停机（销毁容器但完好保留本地 ./bags 与命名卷）
docker compose down
```

---

## 6. 最小综合演练：多容器启动时序门禁与 `/dev/shm` 预算校验器

为了将“为什么 `service_healthy` 能消除启动风暴”与“为什么默认 `64 MB` `/dev/shm` 会引发 `Bus error`”变成精确的数字直觉，我们用纯 Python 3 标准库编写一个可直接运行的**具身编排时序仿真与共享内存预算核算器**：

```python
def simulate_compose_boot(require_healthy: bool, vla_load_sec: int = 6) -> tuple[int, int]:
    """模拟 VLA 推理容器加载权重期间，下游相机采集节点的启动时机与连接失败次数。"""
    # t=0s 时 VLA 容器进程启动 (PID 1 running)，但需耗时 vla_load_sec 秒将 7B 权重载入 GPU
    # 健康检查探针每 2s 轮询一次 /healthz 就绪端点
    camera_start_sec = -1
    conn_errors = 0

    for t in range(0, 12):
        vla_ready = (t >= vla_load_sec)
        probe_green = vla_ready and (t % 2 == 0)

        if camera_start_sec < 0:
            if (not require_healthy) and t >= 1:
                camera_start_sec = t  # 仅靠 service_started：进程刚起 1s 下游即鲁莽发车
            elif require_healthy and probe_green:
                camera_start_sec = t  # 启用 service_healthy：探针实测就绪才放行下游

        if camera_start_sec >= 0 and not vla_ready:
            conn_errors += 1

    return camera_start_sec, conn_errors


def audit_shm_budget(
    width: int, height: int, channels: int, num_cams: int, ring_slots: int, shm_mb: int
) -> None:
    """核算多相机零拷贝环形缓冲区所需的 /dev/shm 共享内存容量（含 1.5 倍安全裕度）。"""
    frame_bytes = width * height * channels
    raw_need_mb = (frame_bytes * num_cams * ring_slots) / (1024 * 1024)
    verdict = "安全充裕" if shm_mb >= raw_need_mb * 1.5 else "容量告急 (极易触发 Bus error!)"
    print(f"三目环形缓冲净需={raw_need_mb:.1f} MB | 当前 shm_size={shm_mb} MB -> {verdict}")


# 1. 对比 service_started 与 service_healthy 启动门禁时序
t_started, err_started = simulate_compose_boot(require_healthy=False, vla_load_sec=6)
t_healthy, err_healthy = simulate_compose_boot(require_healthy=True, vla_load_sec=6)
print(f"[service_started] 相机启动时刻=t+{t_started}s | 推理连接被拒报错={err_started} 次")
print(f"[service_healthy] 相机启动时刻=t+{t_healthy}s | 推理连接被拒报错={err_healthy} 次")

# 2. 核算 3 路 1280x720 RGB 相机 (16 槽环形队列) 在默认 64MB 与扩容 2048MB 下的 /dev/shm 表现
audit_shm_budget(1280, 720, 3, num_cams=3, ring_slots=16, shm_mb=64)    # Docker 默认值
audit_shm_budget(1280, 720, 3, num_cams=3, ring_slots=16, shm_mb=2048)  # 具身推荐配置
```

运行这段校验脚本，终端输出精确如下：

```text
[service_started] 相机启动时刻=t+1s | 推理连接被拒报错=5 次
[service_healthy] 相机启动时刻=t+6s | 推理连接被拒报错=0 次
三目环形缓冲净需=126.6 MB | 当前 shm_size=64 MB -> 容量告急 (极易触发 Bus error!)
三目环形缓冲净需=126.6 MB | 当前 shm_size=2048 MB -> 安全充裕
```

输出结果一目了然：配齐 `healthcheck` 与 `service_healthy` 后，下游相机在 `t+6s` 模型完成预热的同一秒零报错平滑切入；而将 `shm_size` 显式扩充至 `2048 MB`，彻底拆除了 `126.6 MB` 三目环形队列撞爆 `64 MB` 默认限制的隐形地雷。

---

## 7. 具身连接点：从本章通往机器人技术栈

走完本章，你已经具备把复杂异构算法模块编织成一套工程级机载软件系统的核心能力，它将直接衔接到后续课程模块：

- **容器背后到底发生了什么 → Linux 内核隔离原语解剖**：为什么 `ipc: "service:vla_policy"` 一句话就能让两个容器共用内存？`runc` 与 `containerd` 如何调用内核系统调用？下一章 [05 · 底层实现与容器生态](./05-底层实现与容器生态.md) 将带你直抵 Namespace 与 Cgroups 源码级机制。
- **共享 `/dev/shm` 与多节点协同 → ROS 2 零拷贝与模仿学习数据管线**：本章编排的“相机 + 推理 + MCAP 录包”正是具身数据采集与真机闭环的标准底座，直接服务于 [ROS 2 架构、DDS 通信与实时控制框架](../../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 与 [模仿学习：ACT、Diffusion Policy 与灵巧操作](../../embodied-core/14-Visuomotor-Imitation-ACT-and-Diffusion.md)。
- **VLA 模型容器化推理与预热健康探针 → 具身基座大模型机载部署**：为什么健康检查里不仅要测端口监听，还要跑一次假图像预热（Warm-up）以消除第一帧 `2 秒` 的张量编译卡顿？请深入学习 [VLA 具身基座大模型：OpenVLA、π0 与端到端控制](../../embodied-core/15-VLA-Foundation-Models-OpenVLA-Pi0-RTC.md)。
- **车载开机自启守护 → `systemd` 托管 Compose 服务栈**：在无显示器的移动机器人上，我们可以编写一个简单的 `systemd` Unit 文件在机器人上电后自动拉起整套 `docker compose up -d`，详见 [进程、systemd 与任务调度](../08-Linux系统与运维/04-进程-systemd-任务调度.md)。

---

## 8. 常见误区

- **以为写了 `depends_on: [db]` 就会等数据库或大模型“准备好接收请求”再启动下游**：默认 `depends_on` 只等目标容器 `PID 1` 进程创建（`service_started`），必须配合 `healthcheck` 与 `condition: service_healthy` 才能建立真正的业务就绪门禁。
- **在 `compose.yaml` 内嵌 Shell 命令时漏写双美元符 `$$`**：写成单个 `$VAR` 会被宿主机 Compose 解析器在启动前提前做插值替换（往往变成空串），需要留给容器内部 Shell 展开的变量必须转义为 `$$VAR`。
- **把 `docker compose config` 通过当成“部署验收通过”**：`config` 只校验 YAML 缩进语法与变量拼接格式，无法发现镜像拉取失败、GPU 驱动不匹配、密码错误或 `/dev/shm` 过小等运行期故障。
- **日常重启环境习惯性顺手敲 `docker compose down -v`**：`-v` 会无情抹除项目托管的所有内部命名数据卷，日常停机或更新配置只应执行不带 `-v` 的 `docker compose down`。
- **多容器共享高清图像或跑多进程 DataLoader 却保留默认 `64 MB` `/dev/shm`**：共享内存耗尽会直接触发内核 `SIGBUS`（`Bus error`）杀死进程，高吞吐视觉容器应显式调大 `shm_size`。

---

## 小结

- Docker Compose 通过一份可纳入 Git 版本控制的 **`compose.yaml`** 统一声明 `services`、`networks`、`volumes`、`configs` 与 `secrets`，将碎片化的手工命令转化为可一键复现的基础设施代码。
- 严格区分**进程已启动（`service_started`）**与**服务已就绪（`service_healthy`）**：对需耗时加载权重的 VLA 推理或数据库容器，应配置带充足 `start_period` 宽限期的 `healthcheck`，并在客户端保留超时与有限重试逻辑。
- 厘清变量展开时机：宿主机与 `.env` 预替换用 `${VAR}`，容器内运行时 Shell 展开必须转义写 `$$VAR`；利用 `profiles` 按需启停录包与可视化辅助组件，审阅外部 YAML 时警惕 `provider` 带来的宿主机插件执行路径。
- 在具身智能多容器架构中，通过 **`ipc: shareable` + `ipc: "service:..."` 搭配大容量 `shm_size`** 打通零拷贝共享内存通道，结合 GPU 设备预留与宿主机 `UID/GID` 映射，即可构建低延迟、零权限污染的机载感知—推理—录包闭环。

---

## 练习与参考答案

1. **在 `compose.yaml` 的 `healthcheck` 或 `command` 脚本里，为什么读取容器自身的环境变量必须写成 `$$MODEL_PATH` 而不是 `$MODEL_PATH`？可以用哪条命令在启动容器前直接验证展开结果？**
   - **参考答案**：Compose 在解析 YAML 文件阶段会将单个 `$MODEL_PATH` 当作宿主机或 `.env` 中的插值变量提前替换（若宿主机未定义则会被替换为空字符串）；写成双美元符 `$$MODEL_PATH` 才能转义为单个 `$MODEL_PATH` 传递进容器，由容器内部的 Shell 在运行期正确读取。启动前可执行 `docker compose config` 查看转义展开后的最终配置文本。
2. **某 7B 参数量的 VLA 推理容器需要 `15 秒` 将权重载入显卡，若 `healthcheck` 设为 `interval: 2s, retries: 3` 却漏配了 `start_period`，且下游相机节点配置了 `condition: service_healthy`，启动时会发生什么现象？应如何修正？**
   - **参考答案**：由于没有 `start_period` 宽限期，前 6 秒内连续 3 次健康探测均因模型尚未加载完而失败，容器在第 6 秒就会被提前误判为 `unhealthy`，导致依赖 `service_healthy` 的下游相机节点报错终止编排。应补充 `start_period: 25s`（大于最慢冷启动加载耗时），让初始化期间的探测未通不计入失败重试次数，一旦第 15 秒加载完毕即刻变绿放行。
3. **执行 `docker compose down` 与 `docker compose down -v` 对项目内部声明的命名卷以及标记了 `external: true` 的外部卷分别有何影响？为什么数据库卷已存在时修改 `secrets` 密码文件不会自动更改数据库密码？**
   - **参考答案**：`docker compose down` 仅销毁容器与虚拟网络，安全保留所有数据卷；`down -v` 会删除该项目声明的内部命名卷及匿名卷（易引发删库事故），但不会删除 `external: true` 的外部托管卷。官方数据库镜像的密码环境变量/Secret 仅在首次初始化空数据目录时执行建库赋权，已有持久化数据时重启容器会直接跳过初始化脚本。
4. **在编排“双目高帧率相机容器 + VLA 推理容器”时，为什么推荐配置 `ipc: shareable` / `ipc: "service:vla_policy"` 并显式设置 `shm_size: "2gb"`，而不是走默认容器网络且保留默认 `/dev/shm`？**
   - **参考答案**：高帧率未压缩图像走容器网络会产生巨大的序列化与多次内存拷贝开销，而共享同一 IPC 命名空间可通过 `/dev/shm` 内存映射实现微秒级零拷贝（Zero-Copy）共享；同时 Docker 默认 `/dev/shm` 仅 `64 MB`，远不足以容纳多路高清图像环形缓冲与深度学习共享张量，显式扩容至 `2gb` 可避免写满共享内存引发内核 `Bus error` 崩溃。

---

## 参考与来源

- [Compose File Specification Reference — Docker Official Documentation](https://docs.docker.com/reference/compose-file/)
- [Control Startup and Shutdown Order in Compose — Docker Guide](https://docs.docker.com/compose/how-tos/startup-order/)
- [Using Profiles with Docker Compose — Docker Official Documentation](https://docs.docker.com/compose/how-tos/profiles/)
- [Compose Top-Level Models & Provider Services Reference](https://docs.docker.com/reference/compose-file/models/)
- [NVIDIA Container Toolkit — Docker Compose GPU Reservation Guide](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/sample-workload.html)
