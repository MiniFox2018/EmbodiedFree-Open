# 08 · DevOps、生产实践与速查

> **学习目标**：掌握“一次构建、跨环境晋级”的不可变交付准则（`Git Commit SHA + SemVer + Image Digest`），贯通 CI/CD 安全凭证管理与 BuildKit 多级缓存加速，熟练使用 `docker buildx` 在 `x86_64` 工作站交叉构建 `linux/arm64` 机载镜像并部署至 Jetson Orin，建立有状态服务升级、原子滚动回滚与十层故障诊断的标准生产习惯。

> **前置建议**：建议先学习[镜像、Dockerfile 与构建](./02-镜像-Dockerfile-构建.md)、[数据、网络与仓库](./03-数据-网络-仓库.md)及[安全、可观测性与故障诊断](./07-安全-可观测性-故障诊断.md)，并了解基本的 Git 提交哈希概念（参考[Git 版本控制与实验协作](../05-2-Git版本控制与实验协作.md)）。

---

## 1. 告别“U 盘拷代码上机热修”：不可变交付物与环境晋级

### 1.1 外场测试夜的“幽灵版本”事故

在机器人竞赛或外场路测前夜，许多团队都经历过类似的混乱现场：算法同学在工作站改了两行视觉滤波阈值，随手运行 `docker build -t nav-stack:latest .` 推上仓库；机载运维同学在巡检机器人上拉取 `:latest` 重启容器，结果第 1 台车跑通了，第 2 台车却因为两分钟后另一位同事又覆盖推送了一次 `:latest` 而撞上路沿。更致命的是，有人直接 `docker exec -it` 钻进正在运行的机载容器，用 `vim` 手改了 `/app/config.yaml` 应急——三天后容器意外重启，手改的配置灰飞烟灭，故障重现，全组却没人说得清当时跑通的那一版究竟对应哪行源码！

这场灾难源于违背了现代 DevOps（开发运维一体化）的第一铁律：**容器镜像应当是“一次构建、跨环境原样晋级（Build Once, Promote Everywhere）”的不可变标准交付物，绝不允许在测试、预发、机载生产环境各自重新构建，更严禁进容器手工热修制造配置漂移（Configuration Drift）！**

### 1.2 跨学科心智模型：航空黑匣子铅封与“三联身份证”

如果把传统服务器手敲命令部署比作**现场抓药熬汤**（每次火候、水质、药材批次都在变），那么生产级容器交付就是**带防伪铅封的航空航电模块**：模块在无尘总装车间封装打铅封后，先后送进振动试验台（CI 自动化测试）、地面联调架（Staging 仿真/台架预发）与真实飞机机舱（Production 机载车队）的，自始至终是**同一个铅封编号的物理盒体**。

```text
源码提交 (Git Commit)
  └──► [CI 车间：单次构建] 代码检查 ──► 单元测试 ──► 多阶段构建 ──► 漏洞扫描与签名
                                                              │
                   产出唯一不可变镜像 (绑定 Commit SHA + SemVer + sha256 Digest)
                                                              ▼
  ┌───────────────────────────────────────────────────────────┴───────────────────────────┐
  ▼                                                           ▼                           ▼
[仿真回归环境 Sim] ──(冒烟测试通过)──► [实验室台架 Staging] ──(人工/策略门禁)──► [机载车队 Prod]
  拉取同一 Digest                       拉取同一 Digest                            拉取同一 Digest
                                                                                          │
                                                   (健康探针异常时：秒级切回上一版已知健康 Digest)
```

为了回答生产审计的灵魂七问（“当前机器人跑的是哪次代码提交？逐字节内容是否被篡改？谁在何时构建？包含哪些依赖？是否通过扫描签名？台架与真机是否同一产物？”），每一份生产镜像都必须同时佩戴**三联身份证**：

| 标识维度 | 示例值 | 可变性 | 核心工程职责与直觉误区破除 |
| :--- | :--- | :--- | :--- |
| **源码提交哈希（Git SHA）** | `c3d4e5f`（完整 40 位十六进制） | 不可变 | 精确锚定镜像对应的源码树快照；写入镜像 OCI Annotation（`org.opencontainers.image.revision`） |
| **语义化版本（SemVer Tag）** | `v1.5.0` 或 `v1.5.0-rc1` | **技术上可被覆写** | 供人类工程师阅读沟通；注意 `latest`、`main` 等浮动标签随时会被新推送覆盖，**绝不能单独作为生产部署凭据** |
| **内容寻址摘要（Image Digest）** | `sha256:3c3c3c...`（64 位十六进制） | **密码学绝对不可变** | 对镜像 Manifest 内容计算的 SHA-256 哈希值；哪怕改动 1 个字节，Digest 也会彻底改变，是生产拉取与回滚的唯一铁证 |

在生产编排文件或机载 OTA（远程升级）清单中，标准写法是同时保留可读标签与不可变摘要：

```bash
# 既保留人类可读的 v1.5.0，又用 @sha256:... 锁死逐字节内容！
docker pull registry.example.com/robot/nav-stack:v1.5.0@sha256:3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c
```

---

## 2. CI/CD 最小闭环、凭证安全与构建缓存加速

### 2.1 CI 与 CD 的职责切分及流水线骨架

初学者常把“CI/CD”混为一个词，其实它们是两个风险边界截然不同的阶段：

- **CI（Continuous Integration，持续集成）**：每次推送代码或发起合并请求（PR）时自动触发，依次执行 `Checkout 检出源码 -> Lint 格式与静态类型检查 -> 单元与集成测试 -> 镜像构建 -> 漏洞扫描与软件物料清单（SBOM）生成 -> 镜像签名与推送仓库`。目标是**尽早拦截缺陷并产出合格镜像**。
- **CD（Continuous Delivery / Deployment，持续交付/部署）**：消费 CI 产出的固定 Digest 镜像，依次执行 `部署预发/台架环境 -> 端到端冒烟测试 -> 审批策略门禁 -> 生产灰度滚动发布 -> 指标日志观测 -> 异常自动回滚`。目标是**低风险、可逆地把软件交付到运行现场**。

无论你使用 GitHub Actions、GitLab CI 还是自托管的 Drone，流水线配置（YAML）长期遵循同一套安全骨架。以下是一份面向生产实践的 GitHub Actions 关键片段，展示了**最小 Token 权限、第三方插件固定版本、防密码落盘登录**三大规范：

```yaml
name: build-and-publish
on:
  push:
    branches: ["main"]

permissions:
  contents: read
  packages: write
  id-token: write

jobs:
  build:
    runs-on: ubuntu-24.04
    steps:
      - name: Checkout repository
        uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683 # 锁定完整 Commit SHA 防供应链投毒

      - name: Log in to Container Registry via stdin
        env:
          REGISTRY_TOKEN: ${{ secrets.GITHUB_TOKEN }}
        run: |
          printf '%s\n' "$REGISTRY_TOKEN" | docker login ghcr.io -u "${{ github.actor }}" --password-stdin

      - name: Build and push immutable image
        run: |
          GIT_SHA=$(git rev-parse HEAD)
          docker buildx build \
            --label "org.opencontainers.image.revision=$GIT_SHA" \
            --tag "ghcr.io/org/robot-ctrl:sha-$GIT_SHA" \
            --push .
```

审阅任何 CI 工作流时，务必核查四条安全红线：
- **严禁向外部不可信的 Fork PR 暴露仓库 Secrets**（攻击者修改 PR 里的构建脚本即可把密钥打印外传）；
- **避免将密码直接拼在命令行 `-p` 参数后或开启 `set -x` 追踪**，一律使用 `--password-stdin` 或短期 OIDC（OpenID Connect）无密钥联合身份；
- **绝不把私有仓库 Token 写进 `Dockerfile` 的 `ENV` 或 `ARG`**——即使你在下一层 `RUN rm` 删除文件，密钥依然永久残留在历史镜像层元数据里！构建期需拉取私有依赖时，必须使用 BuildKit 安全挂载 `RUN --mount=type=secret,id=pip_cfg ...`；
- 配置合理的并发取消策略（`concurrency`）与构建溯源证明（SLSA Provenance），让每一份镜像都能查证“确实由受控 CI Runner 从指定源码构建，而非某人私下伪造上传”。

### 2.2 攻克大规模 CI 的四大耗时瓶颈：多级构建缓存体系

在编译包含 C++ 点云库（PCL）、ROS 2 功能包与数十个 Python 科学计算依赖的机器人镜像时，裸跑一次 CI 往往耗时 25 分钟以上。拆解耗时账单，瓶颈集中在四处：**反复拉取数 GB 基础镜像、重复下载 `apt`/`pip` 安装包、全量重编未改动的 C++ 源码、向远端推送庞大镜像层**。

在无状态的云端 CI Runner（每次任务都在全新虚拟机启动，本地没有上次留下的 Docker 层缓存）中，工程界采用**四级协同缓存方案**：

1. **内部镜像代理缓存（Pull-Through Cache）**：在实验室局域网或机房部署 Harbor / Registry Mirror，首次拉取官方 `ubuntu` 或 `nvcr.io/nvidia/cuda` 基础镜像后自动本地落盘，后续百台节点内网千兆秒拉，同时规避公网限流。
2. **远端仓库层缓存（BuildKit Registry Cache）**：将每次构建的中间层导出到镜像仓库独立的 `:buildcache` 标签中，下次全新 Runner 启动时按层哈希按需拉取命中层（`mode=max` 连多阶段构建的中间编译阶段一并缓存）：

```bash
docker buildx build \
  --cache-from type=registry,ref=ghcr.io/org/robot-ctrl:buildcache \
  --cache-to type=registry,ref=ghcr.io/org/robot-ctrl:buildcache,mode=max \
  --tag ghcr.io/org/robot-ctrl:v1.5.0 \
  --push .
```

3. **包管理器专用挂载缓存（`--mount=type=cache`）**：在 `Dockerfile` 中先单独 `COPY package.xml pyproject.toml` 安装依赖，再 `COPY src/` 编译业务代码，并配合 `RUN --mount=type=cache,target=/root/.cache/pip` 复用下载包但**不把数 GB 缓存垃圾打进最终镜像体积**。
4. **多阶段构建裁剪（Multi-stage Build）**：对于 C++ / Go / Rust 等编译型项目，在重型 `builder` 阶段完成编译，最终运行阶段仅将编译好的静态或精简二进制与必要动态库 `COPY --from=builder` 拷入轻量的 `debian-slim` 或 `distroless` 运行时镜像——既砍掉 80% 镜像推送体积，又把 `gcc`/`gdb`/`curl` 等攻击者喜爱的工具彻底剔除出生产环境。

下面是一份融合了**私有凭证安全挂载（Secret Mount）、APT/Pip 构建期专用缓存与多阶段裁剪**的机器人 C++/Python 混合节点标准生产 `Dockerfile` 模板：

```dockerfile
# syntax=docker/dockerfile:1
# === 第一阶段：重型编译车间 (Builder) ===
FROM ubuntu:24.04 AS builder
WORKDIR /build

# 利用 BuildKit 缓存挂载加速 apt 下载，且自动避免将缓存打入镜像层
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/var/lib/apt,sharing=locked \
    apt-get update && apt-get install -y --no-install-recommends \
    build-essential cmake python3-dev python3-pip python3-venv

# 先单独拷贝依赖声明文件：只要依赖不变，后续改源码将 100% 命中这一层缓存！
COPY requirements.txt /build/requirements.txt
# 通过 --mount=type=secret 临时挂载私有源配置，镜像历史层中绝无半点密钥痕迹
RUN --mount=type=secret,id=pip_conf,target=/etc/pip.conf \
    --mount=type=cache,target=/root/.cache/pip \
    python3 -m venv /opt/venv && \
    /opt/venv/bin/pip install --upgrade pip && \
    /opt/venv/bin/pip install -r /build/requirements.txt

# 最后拷贝高频变动的 C++ 与 Python 源码并编译动态扩展
COPY CMakeLists.txt /build/CMakeLists.txt
COPY src/ /build/src/
RUN cmake -B /build/out -DCMAKE_BUILD_TYPE=Release && \
    cmake --build /build/out -j"$(nproc)"

# === 第二阶段：精简机载运行舱 (Runtime) ===
FROM ubuntu:24.04 AS runtime
RUN groupadd -g 10001 robot && useradd -u 10001 -g robot -m -s /usr/sbin/nologin robot
WORKDIR /app

# 仅从编译车间取回干净的虚拟环境与编译产物，丢弃数百 MB 的 gcc/cmake 编译工具链！
COPY --from=builder /opt/venv /opt/venv
COPY --from=builder /build/out/libkinematics_core.so /app/libkinematics_core.so
COPY src/controller_main.py /app/controller_main.py

ENV PATH="/opt/venv/bin:$PATH" \
    PYTHONUNBUFFERED=1
USER 10001:10001
ENTRYPOINT ["python3", "/app/controller_main.py"]
```

触发构建时，通过 `--secret` 从环境变量或受保护文件安全传入构建期凭证：

```bash
docker buildx build \
  --secret id=pip_conf,src="$HOME/.config/pip/pip.conf" \
  --tag ghcr.io/org/kinematics-ctrl:v1.5.0 \
  --load .
```

> **缓存安全警示**：加速绝不能牺牲可重现性与安全补丁！如果 `Dockerfile` 写 `RUN apt-get update && apt-get install -y openssl` 且一年都命中旧层缓存，容器就会一直运行含高危漏洞的旧版 OpenSSL。生产流水线应每周定时触发一次 `--no-cache --pull` 基线重建，并通过基础镜像 Digest 更新走正常 PR 升级。

---

## 3. `docker buildx` 多架构交叉构建：从 `x86` 工作站直通机载 `ARM64`

### 3.1 为什么工作站编好的镜像，上机却报 `exec format error`？

这是跨专业进入具身智能的同学十有八九会撞上的第一堵硬件高墙：你在实验室强劲的 Intel / AMD 台式工作站上顺利 `docker build` 并测试通过了控制镜像，满怀信心推上仓库；到了装在四足机器狗背上的 **NVIDIA Jetson Orin** 或树莓派机载盒里执行 `docker run`，容器连第一行代码都没跑出来就当场暴毙：

```text
exec /usr/bin/python3: exec format error
```

回想我们在[核心模型与生命周期](./01-核心模型与生命周期.md)建立的物理认知：容器内部没有硬件模拟器，容器进程里的机器码指令是要直接送进宿主机物理 CPU 解码执行的！你的台式工作站采用的是 **`x86_64`（在 Docker 平台命名中称为 `linux/amd64`）** 复杂指令集，而机载边缘计算盒（Jetson Orin、树莓派、瑞芯微 RK3588）以及苹果 M 系列芯片采用的是低功耗 **`AArch64`（在 Docker 中称为 `linux/arm64`）** 精简指令集。把 `amd64` 二进制直接喂给 `arm64` CPU，就像拿德语录音带硬塞进只认摩尔斯电码的译码机，内核加载 ELF 文件头时发现架构字节不匹配，立刻抛出 `ENOEXEC`（`exec format error`）拒绝执行。

难道我们每次发版都得搬着显示器连到狭小发烫的机载 Jetson 盒子里慢吞吞编译半小时 C++ 代码吗？当然不用！Docker 官方提供的下一代构建组件 **`docker buildx`（基于 BuildKit 引擎）** 专门解决跨架构构建难题。

### 3.2 心智模型：多语种海关通行证合订本（OCI Image Index）

当你执行 `docker pull ubuntu:24.04` 时，为什么无论是 `x86` 服务器还是 `ARM64` 机载盒都能用同一个名字拉到正确架构的镜像？秘密藏在仓库顶层的 **OCI Image Index（又称 Manifest List，多架构清单索引）** 中——你可以把它想象成一本**印有各国语言目录的国际通行证合订本**：

```text
镜像引用: ghcr.io/org/robot-perception:v1.5.0
   │
   ▼
[顶层 OCI Image Index / Manifest List] (合订本总目录: sha256:9f8e...)
   ├──► 条目 1 (platform: linux/amd64) ──► 指向 x86_64 专用 Manifest (sha256:11aa...) ──► x86 镜像层 (.so / bin)
   └──► 条目 2 (platform: linux/arm64) ──► 指向 ARM64 专用 Manifest  (sha256:22bb...) ──► ARM 镜像层 (.so / bin)
```

客户端拉取镜像时，会先下载这本几 KB 大小的总目录，自动核对本机内核架构（如 Jetson Orin 识别为 `linux/arm64`），然后精准下载对应的 `sha256:22bb...` 分支镜像层！

### 3.3 手把手实战：在 `x86_64` 工作站构建 `linux/arm64` 机载镜像

在 `x86_64` Linux 主机上使用 `buildx` 产出 `linux/arm64` 镜像，底层有两条技术路径，工程选型时必须算清编译速度账：

| 多架构构建路径 | 底层工作原理 | 优缺点与机器人工程适用场景 |
| :--- | :--- | :--- |
| **路径 A：QEMU 用户态指令转译** | 利用 Linux 内核 `binfmt_misc` 机制，每当构建容器内运行 ARM64 程序（如 `apt`、`pip`、`g++`）时，自动调用宿主机 `qemu-aarch64` 逐条翻译成 x86 指令执行 | **零硬件门槛**，单台 x86 机器即可完成；但重度 C++/CUDA 模板编译在指令模拟下**慢 5–15 倍**，适合纯 Python 组装或轻量包构建 |
| **路径 B：原生交叉编译 / 远端双节点 Builder** | 在 `x86` 容器内直接运行原生高速交叉编译器（如 `aarch64-linux-gnu-g++` 或 Go `GOARCH=arm64`），或让 `buildx` 同时连接一台远端原生 ARM 服务器分担构建 | **全速原生性能**，无模拟开销；编译大型 ROS 2 C++ 工作空间或机载中间件的生产首选 |

**四步标准实操流程（路径 A + 交叉编译变量感知）**：

第一步，在 `x86_64` Linux 构建机上注册 QEMU 多架构模拟器并创建独立的 `docker-container` 驱动构建器（默认的 `docker` 驱动不支持同时打包推送多架构索引）：

```bash
# 1. 向宿主机内核 binfmt_misc 注册 QEMU 跨架构二进制支持
docker run --privileged --rm tonistiigi/binfmt --install all

# 2. 创建并切换到支持多平台的 BuildKit 构建器实例
docker buildx create --name embodied-builder --driver docker-container --use
docker buildx inspect --bootstrap
```

第二步，在 `Dockerfile` 中善用 BuildKit 自动注入的平台内置参数（`--platform=$BUILDPLATFORM` 让编译器始终以宿主机原生最高速度运行，`$TARGETARCH` 告知目标芯片是 `amd64` 还是 `arm64`）：

```dockerfile
# syntax=docker/dockerfile:1
FROM --platform=$BUILDPLATFORM golang:1.23-bookworm AS builder
ARG TARGETOS
ARG TARGETARCH
WORKDIR /src
COPY . .
# 在 x86 宿主机上以原生全速直接交叉编译出 arm64 静态二进制，无需 QEMU 慢速模拟！
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -o /out/telemetry-agent ./cmd/agent

FROM debian:bookworm-slim
RUN useradd -r -u 10001 robot && apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=builder /out/telemetry-agent /usr/local/bin/telemetry-agent
USER 10001:10001
ENTRYPOINT ["/usr/local/bin/telemetry-agent"]
```

第三步，一条命令同时构建 `linux/amd64`（供实验室工作站仿真）与 `linux/arm64`（供机载 Jetson Orin 真机运行）并合成多架构合订本推送至仓库：

```bash
docker buildx build \
  --platform linux/amd64,linux/arm64 \
  --tag ghcr.io/org/telemetry-agent:v1.2.0 \
  --push .

# 第四步：核验远端合订本确实同时包含 amd64 与 arm64 两份平台清单及各自 Digest
docker buildx imagetools inspect ghcr.io/org/telemetry-agent:v1.2.0
```

> **注意**：多架构合订本无法直接通过 `--load` 导入本地单架构 `docker images` 列表；若只想在本地测试单一架构产物，可指定单一 `--platform linux/arm64 --load` 或直接 `--push` 到测试仓库。

---

## 4. 环境分离、有状态服务边界与安全回滚

### 4.1 开发容器（Dev Container）与生产镜像的严格分离

在日常研发中，用 **Dev Container（开发容器）** 把特定版本的编译器（`gcc`/`clang`）、ROS 2 SDK、代码格式化工具（`ruff`/`clang-format`）、调试器（`gdb`）以及配套的本地数据库/缓存（通过 Compose 一键拉起）固化在仓库里，新成员克隆仓库打开编辑器即可获得 100% 一致的编译调试环境。但请切记**开发镜像与生产镜像的目标截然相反**：

- **开发镜像（Dev）**：追求“可交互、好调试、工具齐全”，挂载宿主机源码目录实时热重载；
- **生产/机载镜像（Prod）**：追求“最小体积、非 `root` 运行、只读根文件系统、零多余调试器与编译器、Digest 完全锁死”。绝不能图省事把几十 GB 的开发工作台直接推上真机当生产服务跑！

同样，用 Docker Compose 管理多微服务（如网关 + 业务 API + 异步 Worker + Redis/PostgreSQL）时，必须显式收敛服务依赖、网络分区（不要把所有容器塞进同一个扁平网络让前端直接连数据库）、超时重试与结构化日志关联 ID（Trace ID）；并认清 **Compose 与 Kubernetes 的职责边界**：Compose 是极佳的单机（或单台机器人机载工控机）多容器声明式管家，但它不提供跨多台物理服务器的自动故障漂移、弹性扩缩容与分布式调谐控制器——云端百节点集群才需要引入[编排、Kubernetes 与 etcd](./06-编排-Kubernetes-etcd.md)。

### 4.2 数据库容器化底线与“为什么回滚镜像不等于回滚数据”

“数据库或机载地图库能不能放进容器跑？”——工程界的准确回答是：**容器本身只是进程隔离外壳，不产生额外丢数据风险；没有做持久化与备份恢复设计才是真正的风险源！** 容器化运行有状态存储必须逐项落实：独立持久卷（Volume）挂载、定时异地备份与**定期真实恢复演练（没验证过 `restore` 的备份等于没有备份！）**、内核 `fsync` 落盘保障、充足的内存与文件描述符（`ulimit -n`）上限、主从复制及凭据隔离。

由此引出生产发布中最经典的回滚陷阱：**当新版本 `v1.5.0` 上线后报错，把容器镜像切回旧版 `v1.4.0` 的 Digest，服务一定能瞬间恢复吗？**

- **对于纯无状态计算节点**（如纯视觉检测或运动学求解器）：切回旧版镜像 Digest 重启容器，几秒内即可 100% 恢复原状。
- **对于携带破坏性数据变更的节点**：假设 `v1.5.0` 启动时自动执行了数据库迁移脚本（把原有的 `joint_offset` 列重命名为 `calib_bias_rad`，或将机载持久卷里的标定 YAML 改写成了旧版解析器不认识的 `v4` 格式），此时单单把程序镜像回滚到 `v1.4.0`，旧代码面对已被改写的磁盘数据会立刻报字段缺失崩溃！

因此，生产级平滑升级与可逆回滚必须遵循 **Expand-and-Contract（先兼容扩展、再切换代码、最后收缩清理）** 三步曲：第一版先新增兼容字段（新旧代码都能读写）→ 观察稳定后再切流新代码 → 确认无需回滚后，下个周期再清理废弃字段。

### 4.3 渐进式发布策略与机载“离线双镜像槽位”回滚设计

把新镜像推到生产环境或机器人车队时，切忌“一刀切”同时重启所有节点。工业界常用三种渐进式发布模式控制爆炸半径：

1. **滚动更新（Rolling Update）**：逐批替换实例（先拉起 1 个新版本容器，等待其 `Healthcheck` 连续通过后，再优雅停止 1 个旧容器），保证服务全程不断流。
2. **蓝绿部署（Blue-Green Deployment）**：同时保留“蓝环境（当前稳定版 `v1.4.0`）”与“绿环境（待上线版 `v1.5.0`）”，网关一键切流；一旦发现异常，毫秒级把流量切回蓝环境。
3. **金丝雀灰度发布（Canary Release）**：在机器人车队 OTA 升级中最为关键——先只向实验室内的 **1 台金丝雀样机**下发新 Digest 跑满 24 小时巡检，随后放量至 **10% 外场低风险批次**，观测电机温度、CPU 负载与控制频率抖动均无退化后，才推广至全量车队。

```text
[新镜像 sha256:3c3c... 发布]
       │
       ▼
[阶段 1: 实验室单机 Canary] ──(探针失败/控制帧率跌落)──► [自动回滚至本地预留槽位 sha256:1a1a...]
       │ (运行 24h 零异常)
       ▼
[阶段 2: 10% 外场灰度车队]  ──(异常告警触发熔断)──────► [中止放量，一键切回旧版 Digest]
       │ (关键遥测指标平稳)
       ▼
[阶段 3: 100% 全量车队滚动升级] (机载磁盘始终保留 N-1 上一版健康镜像缓存，防断网无法回滚！)
```

> **具身机载 OTA 黄金细节**：户外巡检或园区物流机器人随时可能驶入地下车库等弱网盲区。在机载工控机执行升级前，必须先完成新镜像 `docker pull` 落盘校验，且清理磁盘时**永远保留当前运行版（`N`）与上一个已知健康版（`N-1`）两份本地镜像层**——这样即便机器人在断网状态下遭遇新版本启动崩溃，本地看门狗也能不依赖任何外部网络，在 2 秒内离线切回 `N-1` 镜像恢复运行！

---

## 5. 生产分层排障金字塔与高频命令速查表

线上或机载现场报警时，最忌讳东一榔头西一棒子乱敲命令，更严禁不看卷归属就执行 `docker system prune -a --volumes`（这会把当前已停止容器挂载的唯一业务数据卷删得尸骨无存！）。请养成**自顶向下十层排障习惯**，先定性问题在哪一层，再下钻细节：

```text
[第 1 层] 外部现象确认 (报错码 / 超时 / 机器人动作停滞)
   └──► [第 2 层] 容器生命周期状态 (docker ps -a: Running? Restarting? Exited 137 OOM / 139 Segfault?)
         └──► [第 3 层] 标准输出日志与内核事件 (docker logs --tail 200 / docker inspect State.OOMKilled)
               └──► [第 4 层] 健康探针状态 (Healthcheck 连续失败原因)
                     └──► [第 5 层] 资源水位瓶颈 (docker stats / docker system df: CPU 限流、内存满、磁盘 100%?)
                           └──► [第 6 层] 网络与端口八步链路 (进程监听 0.0.0.0? 容器端口 -> -p 映射 -> 自定义网络 -> 内置 DNS -> 宿主机防火墙 -> 反向代理 -> 安全组)
                                 └──► [第 7 层] 存储与设备挂载 (docker inspect Mounts: 路径遮蔽? 权限 UID 不匹配?)
                                       └──► [第 8 层] 外部上下游依赖 (数据库 / 传感器硬件 / 模型端点是否存活?)
                                             └──► [第 9 层] 镜像身份核对 (实际运行的 Image Digest 是否与预期一致?)
                                                   └──► [第 10 层] 宿主机内核与运行时 (dmesg / journalctl -u docker)
```

以下按现场真实追问场景整理了**生产高频命令速查表**，建议收藏备查：

| 排查追问场景 | 标准诊断命令组合 | 关键判读要点与安全红线 |
| :--- | :--- | :--- |
| **当前宿主机有哪些容器、镜像、卷与网络？** | `docker ps -a`<br>`docker image ls --digests`<br>`docker volume ls`<br>`docker network ls` | 加 `-a` 才能看到刚启动就崩溃退出的容器；加 `--digests` 核验不可变 `sha256` 摘要 |
| **容器为什么一启动就退出或反复重启？** | `docker logs --timestamps --tail 100 <cid>`<br>`docker inspect <cid> --format '{{json .State}}'` | 查看 `ExitCode`（`0` 正常结束、`1` 业务异常、`126/127` 权限或命令缺失、`137` 被 `SIGKILL`/OOM 强杀）与 `OOMKilled` 布尔值 |
| **运行中的容器内部正在跑什么、吃多少资源？** | `docker top <cid>`<br>`docker stats --no-stream`<br>`docker exec -it <cid> sh` | 优先在宿主机用 `top`/`stats` 非侵入观测；进容器仅用于只读诊断，**严禁手改线上代码或配置** |
| **端口为什么连不通？** | `docker port <cid>`<br>`docker inspect <cid> --format '{{json .NetworkSettings.Networks}}'` | 若应用在容器内只监听 `127.0.0.1`，宿主机 `-p` 端口映射永远连不通，容器内服务须监听 `0.0.0.0` |
| **宿主机磁盘为什么突然 100% 写满？** | `docker system df -v`<br>`docker image prune -f` | 先用 `df -v` 分清是悬空镜像、未设轮转的容器 JSON 日志还是数据卷占满；**清理前必须盘点业务 Volume，切忌盲加 `--volumes`** |
| **多架构镜像与构建缓存怎么查？** | `docker buildx ls`<br>`docker buildx imagetools inspect <image>` | 确认目标平台（如 `linux/arm64`）确实存在于远端 Manifest List 中，避免机载拉取报架构不匹配 |

实战值班时，你可以直接组合以下**一键只读诊断三板斧**（零副作用，不会重启或删除任何生产对象）：

```bash
# 1. 快速筛查所有异常退出的容器及其退出码、OOM 强杀标记与最近重启次数
docker ps -a --filter "status=exited" --format "table {{.Names}}\t{{.Status}}\t{{.Image}}"
docker inspect <container_name> --format 'ExitCode={{.State.ExitCode}} OOMKilled={{.State.OOMKilled}} RestartCount={{.RestartCount}}'

# 2. 查看磁盘空间大户明细，并安全清理超过 72 小时的悬空构建缓存（绝不动命名数据卷！）
docker system df -v
docker builder prune --filter "until=72h" -f

# 3. 核验正在运行的容器究竟绑定了哪一个不可变 sha256 Image Digest
docker inspect <container_name> --format 'Image={{.Config.Image}} | ImageID={{.Image}}'
```

作为 Docker 核心基础模块（第 01–08 章）的收官里程碑，在迈入后续 AI 硬件穿透与 Agent 安全沙箱之前，不妨对照以下**生产级容器工程能力自检表**核验你的掌握度：
- 能独立编写融合多阶段裁剪、`--mount=type=cache`、非 `root` 用户与 `exec` 入口形态的生产级 `Dockerfile`，并解释每一层的缓存失效边界；
- 能清晰区分 Volume、Bind Mount 与 `tmpfs` 的适用场景，为有状态服务设计持久化、备份恢复演练与向后兼容升级路径；
- 能用自定义网络与 Compose 编排多节点系统，并说清何时单机 Compose 足够、何时才需引入 Kubernetes 跨节点调度；
- 能用 `docker buildx` 构建包含 `linux/amd64` 与 `linux/arm64` 的多架构镜像，以 `sha256` Digest 接入 CI/CD 晋级与秒级回滚闭环。

---

## 6. 最小综合演练：机载 OTA 镜像发布门禁与原子回滚验证器

下面我们用纯 Python 3 标准库编写一个可直接运行的**机器人车队机载容器发布门禁与回滚状态机**。它将本章的核心生产契约浓缩进 50 行代码：上线前强制核验 `sha256` 不可变摘要、机载 `linux/arm64` 架构支持度以及本地磁盘标定文件的向后兼容 Schema 区间；一旦新版本部署后健康探针失败，立即自动原子切回上一版已知健康的锁死 Digest！

```python
from dataclasses import dataclass


@dataclass(frozen=True)
class ImageArtifact:
    git_sha: str
    semver: str
    digest: str
    platforms: tuple[str, ...]
    min_calib_schema: int
    max_calib_schema: int


def verify_and_rollout(
    prev: ImageArtifact,
    candidate: ImageArtifact,
    target_arch: str,
    active_calib_schema: int,
    smoke_test_ok: bool,
) -> tuple[str, ImageArtifact]:
    """核验机载镜像三联身份、目标架构与数据兼容性，异常时执行原子回滚。"""
    if not candidate.digest.startswith("sha256:") or len(candidate.digest) != 71:
        return ("REJECTED: 缺少合法的 64 位 sha256 不可变摘要", prev)
    if target_arch not in candidate.platforms:
        return (f"REJECTED: 候选镜像不支持机载架构 {target_arch}", prev)
    if not (candidate.min_calib_schema <= active_calib_schema <= candidate.max_calib_schema):
        return (
            f"REJECTED: 磁盘标定 Schema v{active_calib_schema} 超出镜像兼容区间 "
            f"[v{candidate.min_calib_schema}, v{candidate.max_calib_schema}]",
            prev,
        )
    if not smoke_test_ok:
        return (f"ROLLED_BACK: 新版本 {candidate.semver} 健康探针超时，切回旧版 Digest", prev)
    return (f"PROMOTED: 成功晋级至 {candidate.semver} ({candidate.git_sha[:7]})", candidate)


stable_v1 = ImageArtifact(
    git_sha="a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
    semver="v1.4.0",
    digest="sha256:" + "1a" * 32,
    platforms=("linux/amd64", "linux/arm64"),
    min_calib_schema=2,
    max_calib_schema=3,
)

x86_only_v2 = ImageArtifact(
    git_sha="b2c3d4e5f60718293a4b5c6d7e8f901234567891",
    semver="v1.5.0-bad-arch",
    digest="sha256:" + "2b" * 32,
    platforms=("linux/amd64",),
    min_calib_schema=2,
    max_calib_schema=3,
)

good_orin_v2 = ImageArtifact(
    git_sha="c3d4e5f60718293a4b5c6d7e8f90123456789123",
    semver="v1.5.0",
    digest="sha256:" + "3c" * 32,
    platforms=("linux/amd64", "linux/arm64"),
    min_calib_schema=2,
    max_calib_schema=4,
)

for label, cand, healthy in [
    ("场景 1：误推纯 x86 镜像至 Jetson Orin", x86_only_v2, True),
    ("场景 2：多架构镜像上机后健康探针失败", good_orin_v2, False),
    ("场景 3：多架构 + 兼容 Schema + 探针全绿", good_orin_v2, True),
]:
    status, active = verify_and_rollout(stable_v1, cand, "linux/arm64", 3, healthy)
    print(f"[{label}] -> {status} | 当前生效={active.semver} ({active.digest[:19]}...)")
```

运行上述脚本，终端标准输出如下：

```text
[场景 1：误推纯 x86 镜像至 Jetson Orin] -> REJECTED: 候选镜像不支持机载架构 linux/arm64 | 当前生效=v1.4.0 (sha256:1a1a1a1a1a1a...)
[场景 2：多架构镜像上机后健康探针失败] -> ROLLED_BACK: 新版本 v1.5.0 健康探针超时，切回旧版 Digest | 当前生效=v1.4.0 (sha256:1a1a1a1a1a1a...)
[场景 3：多架构 + 兼容 Schema + 探针全绿] -> PROMOTED: 成功晋级至 v1.5.0 (c3d4e5f) | 当前生效=v1.5.0 (sha256:3c3c3c3c3c3c...)
```

---

## 7. 具身连接点：从本章通往机器人技术栈

本章建立的不可变交付与多架构工程体系，直接支撑着真实机器人从研发工作站走向规模化量产车队：

- **`x86_64` 云端训练 → `ARM64` 机载边缘部署无缝衔接**：在 `x86` GPU 服务器上完成仿真验证后，通过 `docker buildx` 自动交叉构建 `linux/arm64` 镜像下发至机载 NVIDIA Jetson Orin，直接贯通[遥操作与 Sim2Real 真机部署](../../embodied-core/13-Whole-Body-Teleop-and-Sim2Real-Safety.md)与[跨硬件部署](../../llm-engineering/09-跨硬件部署.md)。
- **机载 `systemd` 守护拉起固定 Digest 容器**：在户外无人值守巡检机器人上，将锁定了 `sha256` Digest 的容器编排交由宿主机 `systemd` 开机自启看护（参考[进程、systemd 与任务调度](../08-Linux系统与运维/04-进程-systemd-任务调度.md)），断电重启后自动恢复确定性状态。
- **跨架构二进制 ABI 与符号排障**：当交叉编译的 C++ 节点在 `arm64` 容器中出现动态库加载异常时，结合[二进制布局与装载地址](../10-程序分析与逆向工程/01-二进制布局与装载地址.md)中的 `readelf` 与 `ldd` 工具即可秒级定位架构或 `GLIBCXX` 版本错配。
- **从通用微服务迈向 GPU 与物理外设容器**：解决完构建与发布流水线后，下一章[AI 容器与硬件运行边界](./09-AI容器与硬件运行边界.md)将深入剖析机载 GPU 驱动穿透、`/dev/shm` 共享内存容量与传感器热插拔边界。

---

## 8. 常见误区

- **误以为 `:latest` 标签代表“最新且稳定安全”**：`latest` 只是一个随时可被覆写的普通可变字符串标签，既不保证最新，更不提供不可变追溯，生产环境必须绑定语义化版本与 `sha256` Digest。
- **在每个环境各自执行 `docker build`**：在测试服编一次、上真机又重新 `docker build` 一次，会因软件源更新或缓存差异制造隐蔽的版本漂移，违背“同一构建产物跨环境晋级”原则。
- **误以为 `Dockerfile` 写 `EXPOSE 8080` 就开放了宿主机端口**：`EXPOSE` 仅是声明式文档元数据，真正打通宿主机与容器网络必须显式配置运行时 `-p` 或 Compose `ports`（且容器内进程不能只监听 `127.0.0.1`）。
- **把线上容器当虚拟机进去手工改文件热修**：任何在容器可写层手工修改的配置都会在下次容器重建时彻底丢失，正确做法永远是“改源码/配置仓库 → 走 CI 产出新 Digest → 滚动部署”。
- **磁盘报警时无脑执行 `docker system prune -a --volumes`**：`--volumes` 会无差别清空当前未处于运行态容器挂载的所有命名卷，极易造成实验录包或数据库永久毁灭。
- **混淆镜像体积最小化与极端裁剪**：生产镜像固然应剔除编译器，但盲目将依赖 `glibc` 的 Python/C++ 机器人镜像硬塞进 `scratch` 或 `musl`（Alpine）往往引发严重的动态链接兼容故障，应在安全性、兼容性与必要诊断能力间理性权衡。

---

## 小结

- 生产级容器工程的核心是**不可变交付物跨环境晋级**，用 `Git Commit SHA + 语义化版本 + sha256 Image Digest` 锁定构建产物，严禁分环境重复构建或进容器手工热修。
- CI/CD 流水线应坚持最小权限、短期凭证/`--password-stdin` 登录与 `--mount=type=secret` 防泄密，并借助 BuildKit Registry Cache、包缓存挂载与多阶段构建消除重复编译瓶颈。
- 利用 `docker buildx` 与 OCI Image Index 多架构清单，可在 `x86_64` 工作站通过 QEMU `binfmt_misc` 模拟或 `$BUILDPLATFORM`/`$TARGETARCH` 原生交叉编译产出机载 `linux/arm64` 镜像。
- 有状态升级需遵循向后兼容的 Expand-and-Contract 策略（镜像回滚不会自动回滚持久卷数据）；线上排障应沿“状态 → 日志 → 健康 → 资源 → 网络 → 挂载 → 镜像 Digest → 宿主机”十层顺序逐级收敛。

---

## 练习与参考答案

1. **为什么在生产车队升级时，不能仅靠“实验室台架和真机都拉取 `nav-stack:main` 同一标签”来证明两者运行的是完全相同的代码？**
   - **参考答案**：镜像标签（Tag）是可变指针，台架拉取与真机拉取之间仓库中的 `:main` 可能已被新一次 CI 推送静默覆写；此外在多架构 Image Index 下同一标签会按宿主机架构解析到不同的平台层，唯有核对具体的 `sha256` Digest 才能证明产物逐字节一致。
2. **在 `x86_64` 台式机上直接运行 `docker build -t arm-ctrl:v1 .` 并拷入机载 NVIDIA Jetson Orin 启动时，为什么会报 `exec format error`？应如何改造构建命令？**
   - **参考答案**：默认 `docker build` 产出的是与宿主机一致的 `linux/amd64` 机器码，无法在 `ARM64` 架构的 Jetson Orin CPU 上解码执行；应使用 `docker buildx build --platform linux/amd64,linux/arm64 --push`（配合 QEMU `binfmt_misc` 或交叉编译工具链）构建包含 `linux/arm64` 清单的多架构镜像。
3. **若新版 `v2.0` 镜像在启动时将持久卷里的相机标定文件原地改写成了旧版无法识别的新结构，发现 Bug 后仅将容器镜像回滚到 `v1.9` 的 Digest 能立即恢复正常吗？为什么？**
   - **参考答案**：不能。回滚容器镜像仅恢复了程序二进制与容器只读用户态文件，不会回滚外部持久卷（Volume / Bind Mount）中已被修改的业务数据；有状态升级必须预先备份数据并采用新旧版本双向兼容的渐进式 Schema 迁移方案。
4. **某机载工控机报警磁盘占用 100%，值班同学准备直接敲 `docker system prune -a --volumes` 腾空间。这一操作有什么致命隐患？正确的排查与清理步骤是什么？**
   - **参考答案**：致命隐患在于若数据库或标定数据容器恰好处在临时停止状态，`--volumes` 会将其关联的命名数据卷永久销毁。正确步骤是先执行 `docker system df -v` 与 `docker volume ls` 查清空间大户（如未轮转的容器日志、悬空镜像或废弃构建缓存），确认业务卷归属后再针对性清理无用镜像与构建缓存。

---

## 参考与来源

- [Docker Build CI/CD & Cache Management Official Guide](https://docs.docker.com/build/ci/) — Docker 官方持续集成与 BuildKit 远端缓存最佳实践
- [Docker Buildx Multi-platform Images Documentation](https://docs.docker.com/build/building/multi-platform/) — 多架构镜像索引（OCI Image Index）、QEMU 模拟与 `$BUILDPLATFORM` 交叉编译指南
- [Open Container Initiative (OCI) Image Specification](https://github.com/opencontainers/image-spec) — 容器镜像内容寻址 Digest、Manifest 与多平台 Index 标准规范
- [SLSA — Supply-chain Levels for Software Artifacts](https://slsa.dev/) — 软件供应链安全级别与不可变构建溯源框架
