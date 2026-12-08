# 02 · 镜像、Dockerfile 与构建系统

> **学习目标**：从零掌握 OverlayFS 只读分层与内容寻址原理、Whiteout 遮蔽陷阱与构建层缓存命中法则，精通 Dockerfile 核心指令（`FROM`、`RUN`、`COPY` vs `ADD`、`ENTRYPOINT` vs `CMD` 数组信号传递、`ARG` vs `ENV`）、`.dockerignore` 上下文裁剪、多阶段构建与 Buildx 跨架构打包，并能为 ROS 2 / C++ / Python 机器人节点交付高缓存命中率、轻量且响应安全急停的生产镜像。

> **前置建议**：建议先学习 [01 · 核心模型与生命周期](./01-核心模型与生命周期.md) 与 [用户、权限与文件系统](../08-Linux系统与运维/03-用户-权限-文件系统.md)。

---

## 1. 解剖容器镜像：OverlayFS 分层、内容寻址与“透明描图纸”隐喻

### 1.1 镜像里面到底装了什么？

初学 Docker 时最常见的直觉误区，是把容器镜像想象成一个缩小版的虚拟机磁盘（`.iso` 或 `.vmdk`），误以为拉取一个 `ubuntu:22.04` 镜像就是下载了一整套包含 Linux 内核的操作系统。

事实并非如此。正如上一章所讲，同一台宿主机上的所有容器**共享宿主机自身的 Linux 内核**。那么，`ubuntu:22.04` 镜像里装的究竟是什么？它只包含两部分纯静态资产：

1. **用户空间根文件系统（`rootfs`）的分层增量包**：即 `/bin/bash`、`/usr/lib`（如 `glibc` 动态库）、`/etc` 默认配置文件以及你的 Python/C++ 程序文件，**绝不包含 Linux 内核镜像（`vmlinuz`）**。
2. **一份 JSON 配置清单（Image Config & Manifest）**：记录容器启动时默认切到哪个目录（`WORKDIR`）、注入哪些环境变量（`ENV`）、默认拉起哪条命令（`ENTRYPOINT`/`CMD`），以及按什么顺序把各文件层叠起来。

因此，如果机载宿主机缺少某个 USB 深度相机的内核驱动模块（`.ko`），或者未打实时内核补丁 `PREEMPT_RT`，单靠换一个 Docker 镜像是无法无中生有变出内核能力的——镜像锁定的只是**用户态运行环境**。

### 1.2 跨学科心智模型：建筑师的“多层透明描图纸”与 OverlayFS

为什么 Docker 不把整个根文件系统打成一个单独的大压缩包，而要拆成一层一层的结构？我们可以用建筑设计院里的**「多层透明描图纸（Tracing Paper）」**来建立精确的空间直觉。

假设你要设计一间机器人实验室：第一张底图画好了大楼承重墙（Ubuntu 基础系统层）；第二张透明纸铺在上面，画上强弱电管线（CUDA 与 ROS 2 依赖层）；第三张透明纸再铺上去，画上机械臂工位（你的业务代码层）。当你从最顶上垂直往下看时，三张透明纸的图案严丝合缝地叠合成一张完整施工图——这就是 Linux 内核 **OverlayFS（联合文件系统）** 的核心魔法：

```text
          俯视最终合并视图 (Container Merged View: /)
  ┌────────────────────────────────────────────────────────┐
  │  /bin/bash  +  /opt/ros/humble  +  /app/controller.py  │
  └───────────────────────────▲────────────────────────────┘
                              │ 联合挂载 (OverlayFS)
  ┌────────────────────────────────────────────────────────┐
  │ 容器可写层 (upperdir, Read-Write)                      │ ← 运行时临时改动（随容器销毁而消失）
  ├────────────────────────────────────────────────────────┤
  │ 镜像层 3 (lowerdir, Read-Only): COPY src/ /app/        │ ← 仅几 KB 源码，高频变动
  ├────────────────────────────────────────────────────────┤
  │ 镜像层 2 (lowerdir, Read-Only): RUN apt/pip 装重型依赖 │ ← 数 GB 库文件，多镜像共享复用
  ├────────────────────────────────────────────────────────┤
  │ 镜像层 1 (lowerdir, Read-Only): FROM ubuntu:22.04      │ ← 78 MB 基础用户态文件
  └────────────────────────────────────────────────────────┘
```

OverlayFS 将所有镜像层设为**绝对只读（`lowerdir`）**，仅在启动容器时于最顶层额外铺上一张薄薄的**容器可写层（`upperdir`）**。这种设计一次性带来了三大工程红利：

- **多容器零拷贝共享内存与磁盘**：机载电脑同时跑相机、雷达、控制三个基于 `ros:humble` 的容器时，底部的 Ubuntu 与 ROS 2 只读层在硬盘和内核页缓存中**只存一份**，绝不重复占用三倍空间。
- **写时复制（Copy-on-Write, CoW）**：只有当运行中的容器试图修改底层某个旧文件时，内核才会先把该文件从只读 `lowerdir` 誊写一份到顶层 `upperdir` 再做修改，底层原件秋毫无损。
- **内容寻址（Content-Addressable Storage）**：每一层的内容经过密码学哈希（`SHA-256`）计算出唯一指纹。拉取新镜像时，只要本地已有相同哈希的底层，Docker 直接跳过下载，只做增量拉取。

### 1.3 Whiteout 修正液陷阱：为什么下一层 `rm` 删不小镜像体积？

理解了“只读透明描图纸”后，一个困扰无数新手的体积膨胀之谜便迎刃而解。请看下面这段看似讲卫生、实则暗藏巨坑的 `Dockerfile` 片段：

```dockerfile
# 反面教材：跨层安装、解压后再跨层删除
FROM ubuntu:22.04
RUN curl -fsSL https://example.com/weights-2gb.tar -o /tmp/weights.tar
RUN tar -xf /tmp/weights.tar -C /opt/models
RUN rm /tmp/weights.tar
```

许多同学以为最后一行 `RUN rm /tmp/weights.tar` 已经把 2 GB 的临时压缩包清理干净了，可构建完运行 `docker images` 一看，镜像体积竟然高达 **4 GB 以上**！为什么？

回到透明描图纸隐喻：每执行一条 `RUN` 指令，相当于在前一张画好的描图纸上喷了定画液封死（变成**不可修改的只读层**），然后铺上一张新纸。当你在第四层执行 `rm /tmp/weights.tar` 时，内核根本无权刮掉第二层纸上已经干透的 2 GB 墨迹，它只能在第四层对应位置贴上一块极小的白色遮盖贴——在 OverlayFS 中称为 **Whiteout 文件**（告诉顶层合并视图：“往下看时假装看不见这个文件”）。

虽然容器启动后 `ls /tmp` 确实看不到压缩包了，但当你打包、推送或往机载电脑传输整个镜像公文包时，第二层那张沉甸甸的 2 GB 底稿依然原封不动地夹在里面！镜像的物理总体积满足严格的累加公式：

$$S_{\text{image}} = \sum_{i=1}^{k} \Delta B_i$$

其中 $\Delta B_i \ge 0$ 是第 $i$ 层新增或拷贝写入的字节数——跨层删除只会令当前层的 $\Delta B_i \approx 0$，绝不会让历史层的体积减少一分一毫。

**正确解法只有两条**：要么用逻辑与 `&&` 把“下载—解压—删除临时包”合并进**同一条 `RUN` 指令**（在同一张纸封死前擦掉草稿）；要么使用第 5 节的**多阶段构建**，在最终发行镜像里只挑拣真正要用的成品文件。

```dockerfile
# 正面示范：同层安装并立即清理 apt 索引与临时文件
FROM ubuntu:22.04
RUN apt-get update \
    && apt-get install -y --no-install-recommends curl ca-certificates \
    && curl -fsSL https://example.com/weights-2gb.tar -o /tmp/weights.tar \
    && mkdir -p /opt/models \
    && tar -xf /tmp/weights.tar -C /opt/models \
    && rm -rf /tmp/weights.tar /var/lib/apt/lists/*
```

> **顺手避开 `apt-get update` 拆层暗礁**：千万不要把 `RUN apt-get update` 和下一行 `RUN apt-get install -y xxx` 拆成两行！否则一个月后你在 `install` 行追加一个新软件包时，Docker 会复用一个月前缓存的旧 `apt-get update` 索引层，去向软件源请求早已下架的旧版 `.deb` 包，直接触发经典的 `404 Not Found` 构建故障。

### 1.4 身份三元组：`Tag`、`Image ID` 与 `Digest`

在终端查看镜像时，你会遇到三个容易混淆的身份标识，务必分清它们的可变性边界：

| 标识名称 | 外观示例 | 本质含义与可变性 | 工程角色定位 |
| :--- | :--- | :--- | :--- |
| **`Tag`（标签）** | `ros:humble` / `myapp:latest` | 贴在镜像上的**人类可读便利贴（可变！）** | 方便日常记忆与开发拉取；作者随时可重推新镜像覆盖同名标签 |
| **`Image ID`** | `sha256:9c7a54a9a43c...` | 本地镜像**配置 JSON 对象**的 `SHA-256` 哈希 | 单机内部唯一识别某个已解压镜像的身份证号 |
| **`Digest`（摘要）** | `ros@sha256:4f3e2b1a...` | 仓库分发清单（Manifest）的**密码学哈希（绝对不可变！）** | 生产部署与真机实验防篡改、防静默漂移的黄金锚点（第 03 章详述） |

---

## 2. 构建上下文与 `.dockerignore`：别把 50 GB 录包塞进邮包

### 2.1 `docker build .` 末尾那个点 `.` 的真实含义

在项目根目录敲下 `docker build -t robot-ctrl:0.1 .` 时，十个初学者里有九个以为末尾的英文句点 `.` 意思是“在当前目录寻找 `Dockerfile`”。

这是个代价高昂的误解！指定 `Dockerfile` 路径的参数其实是 `-f`（默认找上下文根目录下的 `Dockerfile`），而末尾那个 `.` 指定的是 **构建上下文（Build Context）目录**。

Docker 采用客户端—服务端分离架构：你在终端敲的 `docker` 命令只是轻量客户端（CLI），真正干活造镜像的是后台守护进程 `dockerd` / BuildKit（它甚至可能运行在远端服务器或虚拟机里）。当你按下回车的那一刻，CLI 会先把 `.` 目录下的**所有文件和子目录递归打包发送给构建引擎**：

```text
你的机器人项目目录 (.)                     BuildKit 构建引擎服务端
┌───────────────────────────┐              ┌───────────────────────────┐
│ Dockerfile                │   打包传输   │ 接收上下文文件树          │
│ pyproject.toml            │ ───────────► │ 按 Dockerfile 逐层执行：  │
│ src/controller.py         │  (.dockerignore │ COPY / RUN ...          │
│ data/teleop_50gb.mcap  [!]│   先行过滤)  └───────────────────────────┘
│ .venv/ (4.2 GB)        [!]│
│ .git/  (1.5 GB)        [!]│
└───────────────────────────┘
```

### 2.2 漏写 `.dockerignore` 的三重灾难

做具身智能研发的工作目录里，往往躺着几十 GB 的遥操作录包（`.bag` / `.mcap`）、4 GB 的本地虚拟环境 `.venv/`、几 GB 的 C++ 编译中间目录 `build/` 以及包含历史提交的 `.git/`。如果不设防直接执行 `docker build .`，会立刻引爆三重灾难：

1. **构建启动卡死数分钟**：每次构建前都要把几十 GB 无关数据流式传输给守护进程，硬盘风扇狂转。
2. **层缓存频繁雪崩**：一旦 `Dockerfile` 里写了范围较宽的 `COPY . .`，哪怕你只是跑了一次仿真在本地生成了一行新日志，或者 `git commit` 改变了 `.git/HEAD`，上下文哈希就会变化，导致后续缓存全部作废。
3. **敏感凭证与脏文件泄漏**：本地调试用的 `.env` 密钥文件、宿主机编译出的异构 `.so` 动态库被一锅端拷进镜像，造成安全泄密或运行时崩溃。

### 2.3 具身机器人项目标准 `.dockerignore` 模板

在写任何一行 `Dockerfile` 之前，请先在项目根目录新建一份 `.dockerignore`（语法与 `.gitignore` 高度相似）：

```text
# 版本控制与编辑器状态
.git
.gitignore
.vscode
.idea

# Python 本地虚拟环境与字节码缓存
.venv
venv
__pycache__
*.py[cod]
.pytest_cache

# C++ / ROS 2 colcon 本地编译产物（容器内必须干净重编！）
build/
install/
log/
CMakeFiles/

# 具身大体积数据集、录包与本地调试权重（运行时用挂载注入，绝不打入代码层）
*.bag
*.mcap
*.hdf5
*.onnx
*.pt
datasets/
outputs/

# 本地环境变量与敏感密钥
.env
.env.*
*.pem
*.key
```

---

## 3. 层缓存命中法则：为什么调换两行 `COPY` 能省十分钟？

### 3.1 BuildKit 缓存哈希印章是怎么算的？

为什么有时候 `docker build` 瞬间显示 `CACHED` 并在 0.2 秒内完工，有时候改了一个标点符号却要重新编译十分钟？理解 BuildKit 的缓存判定规则，就能彻底掌控构建速度。

构建引擎自底向上逐层推进时，会为当前步骤计算一枚唯一的**缓存键（Cache Key）**：

- **对于 `RUN` 指令**：缓存键取决于 **「上一层的镜像哈希 + 当前 `RUN` 命令的字面文本字符串」**。注意：BuildKit 不会联网去猜远端 PyPI 或 apt 服务器今天有没有发新包，只要上一层没变且命令字符串一字未改，它就直接复用本地缓存层！
- **对于 `COPY` / `ADD` 指令**：BuildKit 会逐一计算**被复制源文件内容与元数据的校验和（Checksum）**。只要其中任意一个文件改动了一个字节，该 `COPY` 层即判定为**缓存未命中（Cache Miss）**。
- **多米诺骨牌失效铁律**：**一旦第 $k$ 层发生缓存未命中，从第 $k$ 层往下直到末尾的所有下游层（$k+1, k+2, \dots$）缓存全部强制失效，必须逐一重新执行！**

### 3.2 黄金排序律：按“变更频率从低到高”由下往上垒砖

在机器人软件开发中，操作系统底座几个月不变，`pyproject.toml` 或 ROS `package.xml` 依赖清单几天才改一次，而 `src/` 下的算法源码你**每隔三分钟就要改一次调参测试**！

对比下面左右两种 `Dockerfile` 顺序，就能一眼看穿为什么新手每天白白浪费两小时等构建：

```text
  [错误顺序：先拷全部文件再装依赖]             [正确顺序：先拷依赖描述装包，最后拷源码]
  1. FROM python:3.11-slim       (命中缓存)    1. FROM python:3.11-slim           (命中缓存)
  2. WORKDIR /app                (命中缓存)    2. WORKDIR /app                    (命中缓存)
  3. COPY . .          ◄── 改一行 controller.py 3. COPY pyproject.toml ./          (未改！命中缓存！)
                       └── 触发 Cache Miss！   4. RUN pip install ...  [耗时10分钟](直接 CACHED 0.0s！)
  4. RUN pip install . ◄── 多米诺失效！重跑10m! 5. COPY src/ ./src/    ◄── 仅最后一层重跑，耗时 0.2s！
```

把低频变动的依赖声明文件与高频变动的业务源码拆开复制，是编写一切 `Dockerfile` 的第一铁律：

```dockerfile
# 高缓存命中率的 Python 机器人节点 Dockerfile 范式
FROM python:3.11-slim
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1
WORKDIR /app

# 第一步：仅复制依赖清单并安装（只要依赖不变，这层 10 分钟的构建永久命中缓存！）
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

# 第二步：把高频修改的源码放到最顶层（日常改代码重新 build 仅需 0.2 秒！）
COPY src/ ./src/
ENTRYPOINT ["python3", "/app/src/node.py"]
```

> **细节加分项**：上面顺手设置了两个 Python 容器必备环境变量——`PYTHONDONTWRITEBYTECODE=1` 省去在只读容器里生成无用的 `.pyc` 文件；`PYTHONUNBUFFERED=1` 禁用标准输出行缓冲，确保机器人节点崩溃前的最后一行 `print` 日志能毫秒级实时刷进 `docker logs`，绝不因卡在缓冲区里而死无对证！

### 3.3 BuildKit 进阶利器：缓存挂载与零残留密钥挂载

现代 Docker 默认启用了新一代构建引擎 **BuildKit**，它通过 `RUN --mount=...` 提供了两项传统构建器梦寐以求的能力：

1. **`--mount=type=cache`（跨构建包缓存挂载）**：在上面 `pip install --no-cache-dir` 中，一旦你真的新增了一个小依赖包，整层仍需重新下载所有 `.whl`。改用 `RUN --mount=type=cache,target=/root/.cache/pip pip install -r requirements.txt` 后，BuildKit 会把宿主机上专属的下载缓存池临时挂进构建容器——既加速了重装下载，又**不会把几百 MB 的缓存垃圾打进最终镜像层**！
2. **`--mount=type=secret`（零残留构建期密钥）**：拉取实验室私有算法仓库时，如果把 Git Token 写进 `ARG` 或 `COPY` 进某一层再 `rm`，攻击者只需一条 `docker history --no-trunc` 或解包底层就能把密钥翻个底朝天。使用 `RUN --mount=type=secret,id=git_token ...` 可让密钥仅在该行 `RUN` 运行期间以内存文件 `/run/secrets/git_token` 形式短暂可见，构建结束不留一丝痕迹。

---

## 4. Dockerfile 核心指令零盲区辨析

### 4.1 环境与元数据指令全景速查

除 `RUN` 与 `COPY` 外，一份规范的生产级 `Dockerfile` 还需要以下结构化指令协同配合：

| 指令 | 作用阶段 | 核心职责与最佳实践要点 |
| :--- | :--- | :--- |
| **`FROM`** | 构建起点 | 指定基础镜像（如 `ubuntu:22.04`、`nvcr.io/nvidia/cuda:12.4.1-runtime-ubuntu22.04`）；可出现多次以开启多阶段构建 |
| **`WORKDIR`** | 构建 + 运行 | 设定后续 `RUN`/`COPY`/`ENTRYPOINT` 的当前目录（目录不存在会自动创建）。**永远用 `WORKDIR /app` 代替 `RUN cd /app && ...`** |
| **`ARG`** | **仅构建期** | 定义构建参数（可用 `docker build --build-arg ROS_DISTRO=humble` 覆盖）；容器启动后即消失，但**会明文记录在镜像构建历史中，严禁传密码** |
| **`ENV`** | 构建 + **运行期** | 注入持久化环境变量，不仅后续构建层可见，容器实际运行时的进程也能通过 `os.environ` 读取 |
| **`USER`** | 构建 + **运行期** | 切换后续指令及容器运行时的用户身份（如 `USER 1000:1000`），遵循最小权限原则避免容器内默认 `root` 裸奔 |
| **`EXPOSE`** | 纯元数据 | 声明容器内服务监听的端口（如 `EXPOSE 8080`）。**注意：它只是写给运维者看的说明书，绝不会自动开放宿主机端口！** |
| **`HEALTHCHECK`** | **运行期** | 定义周期性自检命令（如探测推理 HTTP `/healthz` 接口），让编排器知晓服务是“真就绪”还是“假活着”（第 04 章深度实战） |

### 4.2 文件注入辨析：为什么 99% 的场景都该用 `COPY` 而非 `ADD`？

`COPY` 和 `ADD` 都能把本地构建上下文里的文件放进镜像，很多旧教程把二者混为一谈。实际上，Docker 官方最佳实践明确规定：**默认一律使用 `COPY`，仅在极少数明确需要自动解压本地归档时才用 `ADD`**。两者的核心差异如下：

- **`COPY src dst`（显式、纯粹、可预期）**：只干一件事——老老实实把上下文里的本地文件或目录原样复制进镜像。拷进去是 `.tar.gz`，落地就还是 `.tar.gz`。
- **`ADD src dst`（暗藏两大隐式魔法）**：
  1. 如果本地源文件是受支持的压缩归档（`.tar.gz`、`.tar.xz` 等），`ADD` 会**自动静默将其解压成目录**（若你原本就想保留 `.tar.gz` 文件本身反而会中招）；
  2. 如果源路径是一个远程 `http://` URL，`ADD` 会尝试下载它，但既不支持灵活的校验和比对，也没法在同一层下载解压后顺手删除原包。因此下载网络文件应统一在 `RUN` 中使用 `curl -fsSL ... && sha256sum -c ...` 完成。

### 4.3 进程入口生死线：`ENTRYPOINT` vs `CMD` 与急停信号黑洞

这是本章与**真实机器人安全**结合最紧密的一节，请务必逐字读懂！

在 Docker 中，`ENTRYPOINT`（入口点）与 `CMD`（默认参数/命令）共同决定了容器启动时跑哪条命令：

- **`ENTRYPOINT`** 定义容器“**本质上是个什么可执行工具**”（不易被 `docker run` 末尾随手敲的参数意外顶替）；
- **`CMD`** 为 `ENTRYPOINT` 提供“**默认参数**”——当二者同时采用 JSON 数组格式时，Docker 会自动把它们首尾拼接成一条完整命令；而用户在命令行末尾附加的新参数会丝滑替换掉 `CMD`：

```dockerfile
ENTRYPOINT ["python3", "/app/controller.py"]
CMD ["--freq", "100", "--mode", "sim"]
```

如果直接运行 `docker run my-ctrl`，实际执行 `python3 /app/controller.py --freq 100 --mode sim`；如果现场调试运行 `docker run my-ctrl --freq 500 --mode real`，后面这段参数就会自动替换 `CMD`，变成 `python3 /app/controller.py --freq 500 --mode real`——既锁死了主程序入口，又保留了调参弹性！

更致命的区别在于指令的**书写语法格式**：Dockerfile 支持 **Shell 格式**（直接写字符串）和 **Exec 数组格式**（用双引号方括号 `["可执行文件", "参数1"]`，注意**只能用英文双引号 `"`，绝不能用单引号 `'`**！）。

为什么机器人控制容器**严禁使用 Shell 格式**？来看一次真实的实验室惊魂事故：

操作员在宿主机按下停止脚本执行 `docker stop arm_ctrl`，期望容器内的 Python 控制节点收到 Linux 优雅退出信号 **`SIGTERM`**，在 `0.2` 秒内执行 `on_shutdown()` 回调向机械臂下发“力矩平滑归零 + 抱闸锁死”指令。然而，容器竟然毫无反应地硬扛了整整 **10 秒**，随后被内核一记闷棍 **`SIGKILL`** 强行断电击毙，机械臂在半空中猛然失控下坠了一截！

罪魁祸首正是 `Dockerfile` 最后一行偷懒写成了 Shell 格式：

```text
  [Shell 格式：信号黑洞事故链] CMD python3 /app/controller.py
  docker stop ──(发送 SIGTERM)──► PID 1: /bin/sh -c "python3 ..."  (默认不向子进程转发信号！)
                                        │
                                  PID 7: python3 /app/controller.py (完全收不到 SIGTERM，继续发力矩！)
  ... 苦等 10 秒超时后 ...
  dockerd     ──(降下 SIGKILL)──► 强杀全部进程！Python 来不及执行任何归零清理回调！

  [Exec 数组格式：专线直达安全链] ENTRYPOINT ["python3", "/app/controller.py"]
  docker stop ──(发送 SIGTERM)──► PID 1: python3 /app/controller.py (直接捕获信号 -> 平滑卸力 -> 0.1s 安全退出！)
```

把两者的机制差异浓缩成一张对比表贴在案头：

| 维度 | Shell 格式（如 `CMD python3 app.py`） | Exec 数组格式（如 `ENTRYPOINT ["python3", "app.py"]`） |
| :--- | :--- | :--- |
| **容器内 `PID 1` 进程** | 被自动包裹为 `/bin/sh -c "python3 app.py"`，外壳占居 `PID 1` | `python3` 进程本身**直接成为 `PID 1`**，无多余中间商 |
| **`SIGTERM` 停止信号** | `/bin/sh` 默认吞掉不转发，导致 `docker stop` 卡满 10 秒后遭 `SIGKILL` 强杀 | `PID 1` 毫秒级直收 `SIGTERM`，可执行机器人卸力归零、刷盘保存录制文件 |
| **Shell 环境变量展开** | 支持自动展开 `$HOME`、`&&`、管道 `\|` | 不经过 Shell，不会展开 `"$HOME"`（若确需展开，可显式写 `["/bin/sh", "-c", "exec python3 app.py $MY_ARG"]`，务必加 **`exec`** 替换当前进程以保住 `PID 1`！） |

---

## 5. 多阶段构建与异构交叉打包：从臃肿工坊到机载洁净室

### 5.1 多阶段构建（Multi-stage Build）：冶炼车间与无尘装配室分离

在开发 C++ 实时控制节点或 ROS 2 功能包时，我们面临一个尖锐矛盾：**编译期**需要 `g++`、`cmake`、`colcon`、各类 `-dev` 头文件甚至 6 GB 的 CUDA `nvcc` 编译器（`cuda:12.4-devel`）；但把容器部署到机载边缘计算盒（如磁盘紧缺的 Jetson Orin Nano）**运行期**时，真正需要的只是编译出来的几 MB 二进制可执行文件和轻量动态运行库（`cuda:12.4-runtime`）！

在同一个 `Dockerfile` 中写多个 `FROM ... AS 阶段名`，就能完美实现**「毛坯冶炼车间（`builder`）」**与**「无尘装配洁净室（`runtime`）」**的物理隔离：

```dockerfile
# syntax=docker/dockerfile:1
# ==================== 阶段 1：毛坯编译车间 (builder) ====================
FROM ros:humble-ros-base-jammy AS builder
WORKDIR /ws

# 先仅复制 package.xml 以利用缓存安装系统依赖
COPY src/arm_control/package.xml ./src/arm_control/package.xml
RUN apt-get update \
    && apt-get install -y --no-install-recommends build-essential cmake \
    && rm -rf /var/lib/apt/lists/*

# 再复制 C++ 源码并用 colcon 编译发布版产物
COPY src/arm_control/ ./src/arm_control/
RUN . /opt/ros/humble/setup.sh \
    && colcon build --cmake-args -DCMAKE_BUILD_TYPE=Release

# ==================== 阶段 2：轻量机载运行层 (runtime) ====================
FROM ros:humble-ros-core-jammy AS runtime
WORKDIR /opt/robot

# 创建非 root 运行账号，避免容器内进程持 root 权限裸奔
RUN groupadd -g 1000 robot && useradd -m -u 1000 -g 1000 robot

# 仅从 builder 车间精准夹取编译好的 install 产物，g++/cmake 全部丢弃在上一阶段！
COPY --from=builder --chown=robot:robot /ws/install /opt/robot/install
COPY --chown=robot:robot entrypoint.sh /opt/robot/entrypoint.sh
RUN chmod +x /opt/robot/entrypoint.sh

USER robot
ENTRYPOINT ["/opt/robot/entrypoint.sh"]
CMD ["ros2", "run", "arm_control", "torque_loop_node"]
```

配套的 `/opt/robot/entrypoint.sh` 只需短短四行——注意最后一行必须加 **`exec "$@"`**，把 `PID 1` 宝座无缝移交给真正的 ROS 2 运动控制节点，确保 `SIGTERM` 急停信号直达 C++ 进程：

```bash
#!/usr/bin/env bash
set -e
source /opt/ros/humble/setup.bash
source /opt/robot/install/setup.bash
exec "$@"
```

通过这一套标准组合拳，原本近 **2.8 GB** 的臃肿开发镜像被精简至不到 **600 MB**，不仅机载拉取速度提升近五倍，镜像中不含编译器与多余工具也大幅收敛了安全攻击面。

### 5.2 跨架构构建（`docker buildx`）与离线归档辨析

具身智能工程还有一个鲜明的硬件特征：**研发工作站与云端训练机大多是 `x86_64`（Docker 平台名 `linux/amd64`），而装在机器狗、人形机器人肚子里的机载算力盒（NVIDIA Jetson Orin、地平线 RDK、树莓派）几乎清一色是 `ARM64`（`linux/arm64`）！**

如果你在 `x86_64` 电脑上把宿主机本地编译好的二进制文件直接 `COPY` 进镜像推到机器狗上运行，容器会当场报错：`exec /opt/robot/node: exec format error`（CPU 指令集完全不通）。

借助 BuildKit 的 CLI 前端 **`docker buildx`**，我们可以在工作站上构建同时覆盖双架构的 **OCI Image Index（多架构清单镜像）**，让 `x86_64` 仿真机与 `ARM64` 真机拉取同一个镜像地址时自动匹配各自架构的分层：

```bash
# 查看当前 buildx 构建器并构建双架构镜像推送至仓库
docker buildx build \
  --platform linux/amd64,linux/arm64 \
  -t registry.example.com/embodied/arm-ctrl:1.0.0 \
  --push .
```

> **机载跨架构实用忠告**：在 `x86_64` 机器上用 QEMU 模拟编译大型 C++/CUDA `linux/arm64` 代码速度极慢（可能慢 5–10 倍），且部分 NVIDIA Jetson L4T 底层库与硬件强绑定。工程团队在重度编译场景下，更推荐在局域网放一台真实的 ARM64 构建节点挂载为 `buildx` 远端 builder，或直接在同构 ARM 云实例上原生构建。

当机器人在无外网的封闭试验场调试、需要用移动固态硬盘搬运镜像时，请严格区分 Docker 的两套导入导出命令：

- **`docker save -o ctrl.tar img:1.0` 与 `docker load -i ctrl.tar`（离线交付首选！）**：完整保留镜像的**所有只读分层结构、`WORKDIR`/`ENV`/`ENTRYPOINT` 元数据、历史记录与标签**，迁入车端后与直接 `docker pull` 毫无二致。
- **`docker export` 与 `docker import`（仅容器快照，慎用！）**：把某个正在运行的容器当前文件系统拍扁成一个单层压缩包，**彻底丢失所有 `ENV`、`ENTRYPOINT`、`USER` 配置与分层共享能力**，绝不应作为常规镜像发布手段。

---

## 6. 最小综合演练：OverlayFS 体积核算与构建缓存仿真器

下面我们用纯 Python 3 标准库编写一个可直接运行的验证脚本，从数学与哈希机制上亲手复现本章最核心的两大工程定律：

1. **Whiteout 体积定律**：验证为什么跨层 `rm` 2 GB 临时文件无法缩小镜像物理体积，而多阶段构建能立竿见影砍掉 93% 赘肉；
2. **多米诺缓存定律**：模拟机器人算法工程师连续修改 5 次控制源码（`v1` → `v5`），定量对比“先 `COPY . .`”与“先 `COPY pyproject.toml` 装依赖、最后 `COPY src/`”累计耗时的悬殊差距。

```python
import hashlib


def calc_image_size_mb(layers: list[tuple[str, int, int]]) -> int:
    """计算 OverlayFS 镜像物理总体积：底层只读新增字节不会因上层 rm 而消失。"""
    # 每元组为: (层指令说明, 本层新增写入MB, 试图通过 rm 遮蔽下层的MB)
    # 镜像分发包必须完整携带每个 lowerdir 的新增字节，Whiteout 仅在合并视图隐藏文件
    return sum(added_mb for _, added_mb, _ in layers)


def simulate_builds(order_mode: str, code_versions: list[str]) -> int:
    """模拟连续多次修改业务源码时的 BuildKit 缓存命中情况与累计耗时（秒）。"""
    cache_store: set[str] = set()
    total_sec = 0
    pyproject_toml = "dependencies = ['torch==2.4.0', 'numpy==2.1.0']"

    for ver in code_versions:
        parent_hash = "from_ubuntu_2204"
        cache_broken = False  # 一旦某层未命中，下游所有层多米诺式强制重跑

        if order_mode == "bad_copy_all_first":
            steps = [
                (f"COPY . . (toml={pyproject_toml}, src={ver})", 2),
                ("RUN pip install . (下载与编译重型依赖)", 300),
            ]
        else:
            steps = [
                (f"COPY pyproject.toml (toml={pyproject_toml})", 1),
                ("RUN pip install --only-deps (下载与编译重型依赖)", 300),
                (f"COPY src/ (src={ver})", 2),
            ]

        for step_signature, cost_sec in steps:
            layer_key = hashlib.sha256(
                f"{parent_hash}|{step_signature}".encode("utf-8")
            ).hexdigest()[:12]
            if (not cache_broken) and (layer_key in cache_store):
                pass  # 命中缓存 CACHED，耗时 0 秒
            else:
                cache_broken = True
                cache_store.add(layer_key)
                total_sec += cost_sec
            parent_hash = layer_key

    return total_sec


# 实验 1：对比跨层 rm 与多阶段构建的最终镜像体积
bad_layers = [
    ("FROM ubuntu:22.04", 78, 0),
    ("RUN apt-get install g++ & download 2GB weights", 2542, 0),
    ("RUN rm -rf /tmp/weights /var/lib/apt/lists/*", 0, 2440),
]
good_multistage = [
    ("FROM ubuntu:22.04 (runtime base)", 78, 0),
    ("RUN apt-get update && install libstdc++ && rm -rf lists/*", 42, 0),
    ("COPY --from=builder /ws/install /opt/robot", 60, 0),
]
print(f"跨层删除镜像物理体积: {calc_image_size_mb(bad_layers)} MB (Whiteout 仅遮蔽视图)")
print(f"多阶段构建镜像物理体积: {calc_image_size_mb(good_multistage)} MB")

# 实验 2：模拟连续迭代 5 版控制代码 (v1 ~ v5) 的总构建耗时
edits = ["v1", "v2", "v3", "v4", "v5"]
bad_time = simulate_builds("bad_copy_all_first", edits)
good_time = simulate_builds("good_deps_first", edits)
print(f"5 次改码累计构建耗时 [先 COPY . .]      : {bad_time} s")
print(f"5 次改码累计构建耗时 [先装依赖再拷源码] : {good_time} s (节省 {bad_time - good_time} s)")
```

运行上述脚本，终端输出精确如下：

```text
跨层删除镜像物理体积: 2620 MB (Whiteout 仅遮蔽视图)
多阶段构建镜像物理体积: 180 MB
5 次改码累计构建耗时 [先 COPY . .]      : 1510 s
5 次改码累计构建耗时 [先装依赖再拷源码] : 311 s (节省 1199 s)
```

看最后两行数字：仅仅调换了 `COPY` 的粒度与先后次序，5 次常规调参构建就从苦等 **25 分钟（1510 秒）** 骤降到首次安装 5 分钟、此后每次改代码**仅需 2 秒（累计节省近 20 分钟）**！这就是吃透计算机系统底层原理带给日常研发的真实杠杆。

---

## 7. 具身连接点：从本章通往机器人技术栈

本章掌握的镜像分层、信号传递与多阶段构建技术，将直接支撑后续机器人工程实战：

- **只读镜像外置状态 → 标定文件挂载与真机 DDS 网络打通**：镜像本身是只读且无状态的，那么机器人的相机外参标定文件、遥操作 `.mcap` 录包存在哪里？容器里的 ROS 2 节点怎样发现局域网里的真实机械臂？下一章 [03 · 数据、网络与镜像仓库](./03-数据-网络-仓库.md) 将彻底打通存储卷与 `--network host` 多播通信。
- **Exec 格式 `PID 1` 信号直达 → 实时电机闭环安全急停**：衔接 [进程、systemd 与任务调度](../08-Linux系统与运维/04-进程-systemd-任务调度.md) 与具身核心课 [实时控制与现代 C++20 工程](../../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md)，确保无论是 `systemd` 停服务还是 `docker stop`，`SIGTERM` 都能毫秒级触发电机阻尼保护与抱闸锁止。
- **`pyproject.toml` 分层缓存 → Python 虚拟环境与依赖锁定**：衔接 [06 · 模块、包、虚拟环境与依赖管理](../../python-core/06-Modules-and-Packages.md)，用精确锁定的依赖描述文件保证仿真机与真机推理环境一致。
- **CUDA `devel` 与 `runtime` 多阶段分离 → 大模型机载部署边界**：衔接 [09 · AI 容器与硬件运行边界](./09-AI容器与硬件运行边界.md) 与 [遥操作与 Sim2Real 真机部署](../../embodied-core/13-Whole-Body-Teleop-and-Sim2Real-Safety.md)，在边缘算力盒有限的存储与显存预算下高效交付策略节点。

---

## 8. 常见误区

- **误以为在下一行 `RUN rm` 能减小上一层撑大的镜像体积**：OverlayFS 下层只读不可变，跨层删除仅生成遮蔽视图的 Whiteout 标记；清理临时文件必须通过 `&&` 放在同一条 `RUN` 内，或使用多阶段构建丢弃中间阶段。
- **在安装依赖前随手写 `COPY . .` 且不配 `.dockerignore`**：不仅会把几十 GB 的 `.bag`/`.mcap` 录包和 `.venv` 塞进构建上下文拖慢速度，还会让每次改一行代码都击穿 `pip`/`apt` 依赖安装缓存。
- **用 Shell 格式（如 `CMD python3 node.py`）启动机器人控制节点**：导致 `/bin/sh -c` 霸占 `PID 1` 并吞掉 `SIGTERM` 退出信号，`docker stop` 超时 10 秒后遭 `SIGKILL` 强杀，引发电机来不及安全卸力的物理风险。
- **把私有仓库 Token 或云密钥塞进 `ARG` / `ENV` 以为构建完就安全**：`ARG` 与 `ENV` 均可通过 `docker history` 或镜像配置元数据轻松还原，构建期凭证必须使用 BuildKit `--mount=type=secret`。
- **以为写上 `EXPOSE 8080` 宿主机外部就能连上容器**：`EXPOSE` 仅是声明性文档元数据，真正映射宿主机端口需要在运行期显式指定 `-p`。

---

## 小结

- Docker 镜像由**多层只读用户态文件系统（`lowerdir`）**与配置清单组成，共享宿主机内核；同层安装须同层清理，避免掉入 Whiteout“删文件不减体积”陷阱。
- `docker build .` 会打包整个上下文目录发往守护进程，工程起步必须先编写 `.dockerignore` 剔除 `.git`、`.venv`、编译缓存与大体积机器人录包。
- 构建缓存遵循自底向上的多米诺失效规则：**把稳定低频的依赖清单（`pyproject.toml` / `package.xml`）放在前面安装，把高频变动的 `src/` 源码留在最后复制**，可将日常迭代构建压缩至秒级。
- 优先使用语义透明的 `COPY` 替代 `ADD`；容器入口统一采用 **Exec 数组格式**（`ENTRYPOINT ["..."]` 配合 `CMD ["..."]` 或脚本末尾 `exec "$@"`），确保业务进程直任 `PID 1` 捕获 `SIGTERM` 安全退出。
- 生产级 C++ / ROS 2 / CUDA 节点应采用**多阶段构建**剥离编译器，使用 `docker buildx` 处理 `amd64`/`arm64` 异构交付，离线迁移优先采用保留完整分层元数据的 `docker save` / `docker load`。

---

## 练习与参考答案

1. **某同学在 `Dockerfile` 第一行写了 `RUN wget https://.../sdk-3gb.tar.gz`，第二行解压安装，第三行写了 `RUN rm sdk-3gb.tar.gz`，为何构建出的镜像依然多占了 3 GB 空间？应如何修复？**
   - **参考答案**：每一条 `RUN` 都会固化为一个不可修改的只读层（`lowerdir`）；第三行的 `rm` 只是在顶层写入了遮蔽可见性的 Whiteout 标记，第一层里的 3 GB 字节仍完整保存在镜像归档中。应使用 `&&` 将下载、解压与 `rm` 合并进同一条 `RUN` 指令，或在多阶段构建的 `builder` 阶段解压后仅用 `COPY --from=builder` 把安装目录拷入最终运行阶段。
2. **为什么每次只改动机器人控制脚本里的一行注释，`RUN pip install -r requirements.txt` 却要重新耗时十分钟下载安装？同时构建启动前 `transferring context` 卡了整整两分钟，最可能漏掉了哪两步工程规范？**
   - **参考答案**：第一，在 `pip install` 之前提前执行了 `COPY . .`，导致源码文件的微小校验和变动击穿了该层及下游所有层的构建缓存，应改为先 `COPY requirements.txt ./` 完成安装后再 `COPY src/ ./src/`；第二，项目根目录缺少 `.dockerignore`，把本地数 GB 的 `.mcap`/`.bag` 录包、`.venv` 或 `.git` 全部打进了构建上下文。
3. **在机械臂力矩控制容器的 `Dockerfile` 中，`CMD python3 ctrl.py` 与 `ENTRYPOINT ["python3", "ctrl.py"]` 在执行 `docker stop` 时有何本质区别？为什么前者会威胁硬件安全？**
   - **参考答案**：`CMD python3 ctrl.py` 属于 Shell 格式，容器 `PID 1` 实际是 `/bin/sh -c`，它默认不会把 `docker stop` 发出的 `SIGTERM` 信号转发给子进程 `python3`，导致 10 秒宽限期满后内核直接发送不可捕获的 `SIGKILL` 强杀进程，机械臂无法执行力矩平滑归零与抱闸保护；Exec 数组格式让 `python3` 直接担任 `PID 1`，能立即捕获 `SIGTERM` 完成安全停机回调。
4. **在 `x86_64` 工作站上把本地 `colcon build` 编译好的 C++ 节点目录直接 `COPY` 进 `arm64` 基础镜像，部署到 Jetson Orin 机器狗上启动会报什么错？正确做法是什么？**
   - **参考答案**：启动时会立即报 `exec format error`，因为宿主机产出的 `x86_64` ELF 机器码无法在 `ARM64` 处理器上解码执行。正确做法是在 `.dockerignore` 中排除本地 `build/` 与 `install/`，通过多阶段 `Dockerfile` 搭配 `docker buildx build --platform linux/arm64`（或在同构 ARM64 构建机上）在目标架构容器内完成源码编译与精简产物提取。

---

## 参考与来源

- [Dockerfile Reference — Docker Official Documentation](https://docs.docker.com/reference/dockerfile/)
- [Multi-stage Builds — Docker Build Guide](https://docs.docker.com/build/building/multi-stage/)
- [BuildKit & Cache Management — Docker Official Documentation](https://docs.docker.com/build/cache/)
- [OverlayFS — The Linux Kernel Documentation](https://docs.kernel.org/filesystems/overlayfs.html)
- [OCI Image Format Specification — Open Container Initiative](https://github.com/opencontainers/image-spec)
