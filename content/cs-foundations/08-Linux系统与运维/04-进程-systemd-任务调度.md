# 04 · 进程、systemd 与任务调度

> **学习目标**：从零掌握 Linux 进程解剖结构（PID/PPID、文件描述符与地址空间）、五种生命周期状态（含 `D` 不可中断睡眠与 `Z` 僵尸进程成因）、进程组会话与信号机制（`SIGINT`/`SIGTERM` 优雅停机 vs `SIGKILL -9` 硬杀风险）、作业控制与 `tmux` 远程保活；熟练编写机载 `systemd` 服务单元（开机自启、崩溃重启限流、`journalctl` 结构化日志检索）、对比 `cron` 与 `systemd.timer`，并建立 `chrt` 实时调度与 `taskset` CPU 绑核的具身工程直觉。

> **前置建议**：建议先学习 [用户、权限与文件系统](./03-用户-权限-文件系统.md)，对操作系统内核调度有初步概念可参考 [计算机体系结构与操作系统](../02-计算机体系结构与操作系统.md)。

---

## 1. 从静态文件到动态生命：认识 Linux 进程

### 1.1 跨学科心智模型：纸面菜谱 vs 正在开火的厨师工位

初学者最容易混淆的两个词是**程序（Program）**与**进程（Process）**。用餐厅后厨做比喻，两者的边界一目了然：

- **程序是锁在书柜里的一本纸质菜谱**：比如躺在磁盘 `/usr/bin/python3` 或 `/opt/robot/bin/motor_node` 里的二进制文件。只要不去运行它，它只占用磁盘存储空间，不消耗一丁点 CPU 和内存。
- **进程是按照这本菜谱正在开火颠勺的独立厨师工位**：当你双击图标或在终端敲下回车，Linux 内核会按照同一本菜谱开辟独立的灶台、备菜盘与调料架——如果你连开三个终端同时运行 `python3`，磁盘上依然只有一份解释器菜谱，但内核里已经诞生了**三个彼此隔离的进程实例**。

在 Linux 内核眼中，管理每一个“厨师工位”（内核源码中称为 `task_struct` 进程描述符）必须登记八项核心档案：

1. **PID（Process ID，进程号）**：全系统唯一的正整数身份证号；系统开机启动的第一个总管家进程永远是 `PID 1`（现代主流发行版中即 `systemd`）。
2. **PPID（Parent PID，父进程号）**：是谁生下了当前进程？Linux 中除 `PID 1` 外，所有进程都由父进程孵化而来，构成一棵严密的家族树。
3. **UID / GID（运行身份）**：这个工位挂在哪个用户和用户组名下？直接决定它能否读写 `/dev/ttyUSB0` 电机串口或系统目录。
4. **`cwd`（Current Working Directory，当前工作目录）**：进程解析相对路径 `./config.yaml` 时的基准锚点。
5. **环境变量（Environment）**：父进程传给子进程的键值配置单（如 `$PATH`、`$HOME`、`$ROS_DOMAIN_ID`）。
6. **打开文件描述符表（Open File Descriptors）**：记录该进程打开的所有普通文件、串口设备、网络套接字（Socket）与管道编号（默认 `0` 标准输入、`1` 标准输出、`2` 标准错误）。
7. **虚拟内存映射（Memory Mappings）**：专属的独立虚拟地址空间，防止一个视觉节点崩溃时顺手写坏隔壁电机控制节点的内存。
8. **调度状态与优先级（Scheduling Context）**：当前是在 CPU 核心上奔跑、在排队，还是在等传感器数据到来。

### 1.2 观察进程的四把听诊器

打开终端，我们可以随时用以下命令透视系统里的活跃进程：

```bash
ps aux                  # 查看全系统所有进程快照（含 CPU%、内存%、状态码 STAT 与启动命令）
ps -ef                  # 标准格式查看全系统进程，重点观察 PID 与 PPID（父子关系列）
pstree -p               # 以树状层级直观打印进程家族谱系及对应 PID
top                     # 动态实时刷新 CPU/内存排行榜（按 P 按 CPU 排序，按 M 按内存排序，按 q 退出）
```

> **提示**：日常交互排障强烈推荐安装彩色增强版 `htop`（`sudo apt install htop`），它能直观显示每一颗物理 CPU 核心的负载条、内存缓存占比，并支持按键搜索与树状展开。

### 1.3 透视 `/proc/<PID>` 虚拟文件系统：内核账本的透明玻璃窗

许多初学者以为 `ps` 和 `htop` 调用了某种神秘特权接口，其实在“一切皆文件”的 Linux 哲学下，内核直接把内存中每个进程的实时档案映射成了 **`/proc/<PID>/` 目录下的虚拟文件**（不占磁盘空间，断电即失）。当你在排查诡异的机器人现场故障时，直接查看这扇玻璃窗往往一剑封喉：

```bash
# 假设通过 pgrep motor_node 查到目标进程 PID 为 4821
ls -l /proc/4821/exe                  # 查看该进程真实对应的磁盘二进制路径（防跑错旧工作空间编译产物！）
ls -l /proc/4821/cwd                  # 查看该进程当前的真实工作目录
ls -l /proc/4821/fd                   # 列出它打开的所有文件描述符（一眼看清它到底连着 /dev/ttyUSB0 还是 ttyUSB1，以及是否发生句柄泄漏）
tr '\0' '\n' < /proc/4821/environ     # 将以空字符分隔的环境变量转行打印，核实该进程是否真拿到了 ROS_DOMAIN_ID！
grep -E "State|Threads|VmRSS" /proc/4821/status  # 查看精确线程数与物理内存常驻集（VmRSS）占用
```

在具身联调中，“终端里明明 `export ROS_DOMAIN_ID=42`，为什么后台服务还是收不到话题？”——敲一行 `tr '\0' '\n' < /proc/<PID>/environ` 检查进程实际继承的环境快照，真相瞬间水落石出。

---

## 2. 进程的生老病死：状态机与 `D` / `Z` 疑难杂症

### 2.1 诞生与谢幕：`fork` → `exec` → `exit` → `wait`

当你在 Bash 终端输入 `ls -l` 并回车时，Shell 并不是自己变成 `ls`，而是配合内核完成了经典的四步接力：

1. **`fork()`（分身复制）**：当前 Shell 进程请求内核克隆出一个几乎一模一样的子进程（获得新 PID，PPID 指向 Shell）。
2. **`execve()`（换魂加载）**：子进程清空自己继承来的旧代码段，把磁盘上的 `/bin/ls` 程序装入内存并从头执行。
3. **`exit(status)`（交卷谢幕）**：`ls` 打印完目录后调用 `exit(0)` 退出（`0` 代表成功，非 `0` 代表出错），内核随即释放它占用的全部内存与打开的文件。
4. **`wait()`（父进程收尸）**：尽管子进程内存已释放，内核仍会在进程表里保留极小的一条“死亡证明”（记录 PID、退出码与 CPU 耗时），直到父进程 Shell 调用 `wait()` 读取这张证明后，该条目才彻底抹除。

### 2.2 五大进程状态（`ps` 的 `STAT` 列）与排障真相

阅读 `ps aux` 的 `STAT` 列时，首字母代表进程当前的生命状态，我们可以用一张状态流转图彻底理清：

```text
                  获得 CPU 时间片
    [新建 fork] -------------------> [ R: 运行或就绪队列排队 (Running/Runnable) ]
                                       |         ^                    |
             等待键盘/网络/定时器       |         | 事件就绪唤醒        | 进程调用 exit()
        +------------------------------+         +------------+       v
        v                                                     |   [ Z: 僵尸态 (Zombie) ]
 [ S: 可中断睡眠 (Interruptible) ]    等待底层磁盘/USB/CAN 硬件 |       |
 [ D: 不可中断睡眠 (Uninterruptible) ] -----------------------+       | 父进程调用 wait()
        |                                                             v
        +--- 收到 SIGSTOP/Ctrl+Z ---> [ T: 暂停/调试跟踪 ]        [ 彻底销毁 ]
```

初学者在运维机载电脑时，最容易在 **`Z`（僵尸进程）** 与 **`D`（不可中断睡眠）** 上踩坑：

| 状态码 | 英文全称 | 物理本质 | 能否用 `kill -9` 杀掉？ | 正确工程处置方案 |
| :--- | :--- | :--- | :--- | :--- |
| **`R`** | Running / Runnable | 正在 CPU 上执行，或在运行队列随时待命 | 能 | 若占满 100% CPU 且无业务输出，排查死循环 |
| **`S`** | Interruptible Sleep | 等待网络包、`sleep()` 或串口可读（绝大多数空闲进程皆处于此态，完全正常） | 能（唤醒后终止） | 正常现象，无需干预 |
| **`D`** | Uninterruptible Disk Sleep | 正在内核态等待底层硬件（NVMe 掉盘、NFS 网络盘断连、损坏的 USB 相机固件锁死总线）响应，期间**屏蔽一切信号以保护内核数据结构不被破坏** | **不能立即杀死**（信号会挂起直到硬件 I/O 返回） | 切勿疯狂敲 `kill -9`；应敲 `dmesg -T` 排查磁盘、NFS 网络或松动的 USB/PCIe 硬件线缆 |
| **`T`** | Stopped / Traced | 被 `Ctrl+Z` 挂起或正被 `gdb` 调试器单步断点停住 | 能 | 用 `fg`/`bg` 恢复运行，或确认无用后终止 |
| **`Z`** | Zombie（僵尸态） | **进程其实已经死了**，不占内存也不耗 CPU，只剩进程表里一行“退出码遗书”没被粗心的父进程调用 `wait()` 签收 | **完全无效**（你无法杀死一个已经死掉的进程！） | 用 `ps -ef` 查出它的父进程 `PPID`：修好父进程的子进程回收 Bug，或重启父进程（孤儿僵尸会被 `PID 1` 自动接管并瞬间清理） |

---

## 3. 信号机制与具身安全边界：为什么 `kill -9` 会酿成撞机事故？

### 3.1 什么是信号（Signal）？

**信号是 Linux 内核或其它进程向目标进程投递的“异步软件中断电报”**。虽然发送信号的命令叫 `kill`，但它的本意绝非“杀死”，而是“发信号”（不加参数时 `kill PID` 默认发送的是礼貌的 `15` 号信号 `SIGTERM`！）。

下面是最核心的六种标准信号对比：

| 信号名（编号） | 触发方式 | 进程能否捕获并执行清理代码？ | 默认行为与物理隐喻 |
| :--- | :--- | :--- | :--- |
| **`SIGHUP` (1)** | SSH 终端断网关闭，或手动发送 | **能捕获** | **挂断电报**（源自早期电话调制解调器挂机）：默认终止关联终端进程；守护进程（如 Nginx）常借用它实现“不断线热重载配置” |
| **`SIGINT` (2)** | 用户在终端按下 **`Ctrl+C`** | **能捕获** | **交互中断**：通知前台进程组“操作员要求停止”，ROS 2 节点捕获它以执行 `rclpy.shutdown()` |
| **`SIGTERM` (15)** | `kill PID` 或 `systemctl stop` | **能捕获（标准首选！）** | **礼貌请辞**：“请把手头收尾工作做完后关灯锁门离开” |
| **`SIGKILL` (9)** | `kill -9 PID` 或 `kill -KILL PID` | **绝不可捕获、绝不可忽略！** | **直接拉闸断电**：内核绕过进程代码，瞬间强拆其内存空间并销户，进程连半行遗言都来不及跑 |
| **`SIGTSTP` (20)** | 用户在终端按下 **`Ctrl+Z`** | 能捕获（另有 `SIGSTOP(19)` 不可捕获） | **按下暂停键**：进程冻结在内存中让出 CPU，等待后续 `SIGCONT(18)` 唤醒 |
| **`SIGCONT` (18)** | 执行 `fg`、`bg` 或 `kill -CONT` | 能捕获 | **继续播放**：唤醒处于暂停态 `T` 的进程 |

### 3.2 具身血泪警示：优雅抱闸停机（`SIGTERM`）vs 硬杀失控（`SIGKILL -9`）

在纯网页后端开发里，敲一下 `kill -9` 最多丢半条未写入的缓存；但在**真实物理机器人**上，随手敲 `kill -9` 杀掉底层运动控制节点，是极高危的工程违规：

1. **移动底盘“盲冲撞墙”**：许多差速/全向轮底盘下位机采用周期指令保持机制（若看门狗超时设得较宽，例如 500 ms 甚至未开启硬件看门狗）。控制进程若收到 `SIGTERM` 或 `SIGINT`，其退场钩子会先向串口/CAN 总线发出一帧 **`v = 0.0 m/s, ω = 0.0 rad/s` 零速驻车帧**再关闭端口；而 `kill -9` 让主控进程瞬间蒸发，底盘在看门狗超时前会维持最后一帧 `1.5 m/s` 的速度直撞实验台！
2. **六轴机械臂“自由落体砸夹爪”**：高负载协作机械臂断电前，控制程序必须先让电机维持短暂位置闭环托住自重，同时触发**机械电磁抱闸（Electromagnetic Brake）吸合锁死关节**，随后才能释放电机使能。`kill -9` 直接切断控制循环，若驱动器因心跳丢失立刻掉使能而抱闸存在几十毫秒机械吸合延迟，几十公斤的机械臂前端会瞬间下坠砸坏末端力控传感器或相机！

因此请立下铁律：**停止任何机器人节点或服务，永远遵循“先 `SIGINT` (`Ctrl+C`) / `SIGTERM` (`kill PID`) 等待优雅收尾，仅当确认进程死锁卡死且周围物理环境已急停排险后，才将 `kill -9` 作为最后手术刀”。**

---

## 4. 前后台作业控制、终端断线与 `tmux` 远程保活

### 4.1 进程组、会话与为什么关掉 SSH 任务就死了？

当你在 SSH 远程登录机载电脑并运行一个长耗时标定脚本时，一旦实验室 Wi-Fi 抖动导致 SSH 断开，你会发现脚本也跟着暴毙了。为什么？

因为一个登录 Shell 会创建一个**会话（Session）**并绑定一个虚拟控制终端（伪终端 `pts/0`）；你在里面启动的每条管道命令构成一个**进程组（Process Group）**。当前占据屏幕接收键盘输入的是**前台进程组**（按 `Ctrl+C` 时内核只把 `SIGINT` 发给前台进程组）。而一旦 SSH 网络断开，内核检测到伪终端挂断，会自动向会话首进程（Bash）发送 **`SIGHUP`（挂断信号）**，Bash 紧接着把 `SIGHUP` 广播给它名下所有未脱离关系的子作业，导致全军覆没。

在单次终端内切换前后台的**作业控制（Job Control）**命令如下：

```bash
python3 calibrate_lidar.py &   # 末尾加 &：直接把命令放到当前终端后台运行
jobs -l                        # 查看当前终端托管的后台作业编号（如 [1]+）与 PID
fg %1                          # 把 1 号后台作业拉回前台（若刚不小心按了 Ctrl+Z 暂停，可用 bg %1 让它在后台继续跑）
```

> **注意**：单纯在命令末尾加 `&` **并不能防止 SSH 断线被杀**——它依然隶属当前 Shell 会话，且标准输出还会不断刷屏干扰你敲别的命令。

### 4.2 长任务托管四重境界：`nohup` vs `tmux` vs `systemd`

面对不同场景的长任务，Linux 提供了从临时应急到工业级托管的完整工具链：

| 托管方式 | 核心原理 | 适用场景 | 局限与禁忌 |
| :--- | :--- | :--- | :--- |
| `nohup cmd > run.log 2>&1 &` | 屏蔽 `SIGHUP` 信号并将输出重定向到文件 | 极其简单的一次性离线文件拷贝或数据解压 | 无法重新接回交互界面看实时分屏状态，崩溃不自启 |
| **`tmux`（终端复用器）** | 采用**客户端-服务端分离架构**：任务跑在后台常驻 `tmux server` 内，SSH 只是临时打开一扇观察窗 | **远程大模型训练、SSH 进移动机器人交互调参、多面板联调** | 机器断电重启后会话消失，**严禁拿 `tmux` 充当量产机器人的开机常驻服务！** |
| **`systemd` Service** | 由内核 `PID 1` 直接接管，置入独立 Cgroup 资源沙箱，支持依赖编排、崩溃自愈与日志落盘 | **无头机载底盘驱动、雷达相机节点、Web/推理后端等一切生产常驻服务** | 需要编写规范的 `.service` 单元文件 |

在机器人外场调试与远程训练中，**`tmux` 是工程师每天必用的救命神器**。只需记住四条黄金指令即可走遍天下：

```bash
tmux new -s teleop             # 1. 新建一个名为 teleop 的持久会话并在里面启动训练或遥操作脚本
# 2. 随时按下组合键：先按 Ctrl+b 松开，再按字母 d（Detach）——安全摘下观察窗回到原终端，里面程序丝毫不受影响！
tmux ls                        # 3. 哪怕笔记本合盖断网，重连 SSH 后查看后台存活的所有会话
tmux attach -t teleop          # 4. 一秒重回刚才的画面，分屏输出与进度条分毫无损！
```

### 4.3 工程全景决策树：什么任务该交给谁托管？

初入实验室的同学常常要么万物皆塞进 `tmux`，要么为了跑一个十分钟的转换脚本费劲写系统服务。记住下面这棵四分支决策树即可精准选型：

```text
  需要运行的任务是什么性质？
   ├── 需要边跑边看交互界面、随时微调参数（远程训练 / 外场遥操作联调） ──> tmux 会话
   ├── 一次性离线后台批处理（解压百 GB 数据集 / 导出格式）           ──> systemd-run --user 或 nohup
   ├── 固定日历周期执行的短任务（凌晨清理旧包 / 定时健康巡检）        ──> systemd.timer（或带 flock 的 cron）
   └── 随机器上电自启、崩溃需自动恢复的核心业务（底盘/雷达/推理后端）  ──> systemd .service（或容器编排）
```

> **历史兼容与极端应急边界**：翻阅早期机器人老旧教程时，你可能见到 `/etc/init.d/`、`service xxx start`、`chkconfig` 或把启动命令一股脑塞进 `/etc/rc.local`——这些属于上一代串行启动框架 **SysVinit** 的历史遗产，现代部署应统一编写规范的 `systemd` 单元，不再向 `rc.local` 堆砌无监控裸脚本。另外，当系统因内核级异常连 SSH 与本地终端都完全卡死无响应时，Linux 内核虽留有底层紧急安全阀 **Magic SysRq**（物理键盘组合键或 `/proc/sysrq-trigger` 同步磁盘卸载重启），但误触极易引发未落盘数据损毁，非极端死机切勿随意调用。

---

## 5. `systemd` 现代服务治理：机器人的“全自动神经管家”

### 5.1 Unit 单元家族与系统运行目标（Target）

现代 Linux（Ubuntu、Debian、Fedora、Arch 等）统一由 `PID 1` 守护进程 **`systemd`** 并行调度全系统资源。它把一切被管理的对象统称为 **Unit（单元）**：

- **`.service`**：守护服务进程（如 SSH 服务端 `sshd.service`、我们自己写的机器人启动服务）。
- **`.timer`**：现代定时器（替代传统 `cron` 触发对应的 `.service`）。
- **`.socket` / `.path` / `.mount`**：按网络端口连接、文件路径变化或磁盘挂载按需唤醒的单元。
- **`.target`**：把一组 Unit 捆绑成“系统运行里程碑”。例如桌面电脑默认进入 `graphical.target`（开启图形桌面），而**无显示器的机载主控板（如 Jetson Orin 或工控机）常设为 `multi-user.target`**（纯命令行多用户模式，省下近 1 GB 显存与内存留给视觉推理！可用 `systemctl get-default` 查看）。

### 5.2 `systemctl` 日常高频指令：分清“现在启动”与“开机自启”

初学者操作 `systemd` 最常犯的糊涂，是分不清 `start` 与 `enable`：

```bash
systemctl status ssh                     # 查看服务当前运行状态、PID、Cgroup 树及最近几行日志（无需 sudo）
sudo systemctl start robot-bringup       # 【现在立刻启动】本次开机运行，但下次断电重启后不会自动跑
sudo systemctl stop robot-bringup        # 【现在立刻停止】默认向主进程组发送 SIGTERM 优雅停机
sudo systemctl restart robot-bringup     # 【重启服务】先 stop 再 start
sudo systemctl enable robot-bringup      # 【设为开机自启】创建软链接挂载到目标 target，但此刻并不立刻启动！
sudo systemctl enable --now robot-bringup # 一步到位：既设为开机自启，又在此刻立即启动！
sudo systemctl disable --now robot-bringup # 取消开机自启，并立即停止当前运行的服务
systemctl --failed                       # 一键揪出全系统所有启动失败标红的故障单元
```

### 5.3 核心正交概念：“依赖关系”不等于“启动顺序”！

编写自定义 `.service` 文件时，`[Unit]` 段里有两组极易混淆的指令，**它们在 `systemd` 内部是完全正交（独立计算）的**：

- **谁需要谁（依赖关系）**：
  - `Wants=B.service`（**弱依赖，推荐首选**）：启动我时顺便去启动 B；就算 B 启动失败了，我也照常运行。
  - `Requires=B.service`（**强依赖，慎用**）：B 若启动失败或中途被停掉，我也会被连坐直接杀掉。
- **谁先谁后（先后顺序）**：
  - `After=B.service`：**如果**我和 B 同时被安排启动，必须等 B 启动就绪后，再启动我！

> **经典踩坑预警**：由于 `systemd` 默认追求极致开机速度，所有服务默认**并发同时启动**！如果你只写了 `Wants=network-online.target` 却漏写了 `After=network-online.target`，`systemd` 会把网卡拨号和你的机器人节点**同一毫秒并发拉起**——结果网卡还没拿到局域网 IP，机器人节点就因为绑定地址失败而报错退出！因此**依赖与顺序往往成对书写**。

---

## 6. 具身工程实战：编写生产级 `robot-bringup.service` 与日志排障

### 6.1 为无显示器移动机器人定制守护服务

假设你组装了一台四足或轮式移动机器人，上电后没有任何显示器、键盘和网线，要求它**开机进入系统、网卡就绪后，自动以普通用户 `robot` 身份拉起底盘与激光雷达节点；若偶发崩溃自动在 3 秒后重启，但若硬件线松了连续狂崩 4 次则停止瞎试以保护设备**。

我们先准备一个干净的启动包装脚本 `/opt/robot/bin/start_bringup.sh`（赋予可执行权限 `chmod +x`）：

```bash
#!/usr/bin/env bash
set -eo pipefail
# 加载系统 ROS 2 环境与工作空间环境（注意 ROS setup 脚本内部可能引用未定义变量，故不用 -u）
source /opt/ros/humble/setup.bash
source /home/robot/ros2_ws/install/setup.bash
export ROS_DOMAIN_ID=42

# 关键细节：务必在最后一行加 exec！
# exec 会让 ros2 launch 直接接管当前脚本的 PID，确保 systemd 停机信号精准送达业务进程而非卡在半路外壳
exec ros2 launch my_robot_bringup bringup.launch.py
```

接着创建系统服务单元 `/etc/systemd/system/robot-bringup.service`：

```text
# /etc/systemd/system/robot-bringup.service
[Unit]
Description=Embodied Mobile Robot Core Bringup Service
After=network-online.target time-sync.target
Wants=network-online.target
# 熔断保护：若在 60 秒窗口内连续崩溃重启达到 4 次，判定为硬件级故障，停止无限重启风暴
StartLimitIntervalSec=60
StartLimitBurst=4

[Service]
Type=simple
# 最小权限原则：绝不用 root 裸跑业务节点！通过附加 dialout 组获得 /dev/ttyUSB* 串口权限
User=robot
Group=robot
SupplementaryGroups=dialout video
WorkingDirectory=/home/robot/ros2_ws
ExecStart=/opt/robot/bin/start_bringup.sh

# 优雅停机契约：向进程组发送 SIGINT（契合 ROS 2 停机习惯），给足 10 秒让底盘归零并锁死电磁抱闸
KillSignal=SIGINT
TimeoutStopSec=10s

# 自愈策略：仅在异常退出（非零退出码或被信号意外杀死）时等待 3 秒自动拉起；正常手动 stop 不重启
Restart=on-failure
RestartSec=3s

# Cgroup 资源防爆护栏：限制该服务树物理内存上限与打开句柄上限，防止视觉节点内存泄漏拖垮整台机载电脑
MemoryHigh=3500M
MemoryMax=4096M
LimitNOFILE=65536
Environment="PYTHONUNBUFFERED=1"

[Install]
WantedBy=multi-user.target
```

注意 `[Service]` 末尾新增的 **Cgroup 资源护栏（`MemoryMax`）**——这是 `systemd` 相比传统脚本最强大的工程护城河之一。在仅有 8 GB 或 16 GB 统一内存的边缘计算板（如 Jetson Orin Nano）上，如果某个 Python 视觉推理节点不小心把历史图像塞进全局列表引发内存泄漏，在无限制状态下，Linux 内核的 **OOM Killer（内存耗尽杀手）** 可能随机挑中并杀死你的 `sshd` 甚至底层电机控制节点！而加上 `MemoryMax=4096M` 后，泄漏被死死关在独立笼子里：一旦越界，只精准重启该故障单元，底盘控制与远程 SSH 稳如泰山。

> **补充技巧（免 `sudo` 的用户级服务 `systemctl --user`）**：如果你在实验室共享 GPU 服务器上没有 `root` 权限，可以把单元文件放在个人目录 `~/.config/systemd/user/` 下，使用 `systemctl --user enable --now my-task.service` 管理；用户级服务默认在首次登录时启动、全部 SSH 退出时停止，若需退出 SSH 后依然常驻，只需请管理员执行一次 `sudo loginctl enable-linger 你的用户名`。

每次新建或修改完系统级 `.service` 文件后，**必须严格执行以下重载与激活两步曲**（因为 `systemd` 把配置缓存在内存里，不敲 `daemon-reload` 永远读不到你刚改的文件！）：

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now robot-bringup.service
```

### 6.2 `journalctl` 结构化日志检索与机载磁盘防爆

使用 `systemd` 托管服务的一大红利，是你的程序只需直接往标准输出（`print` / `std::cout`，注意 Python 在非终端环境下会缓冲输出，建议加环境变量 `Environment="PYTHONUNBUFFERED=1"`）打印日志，`systemd-journald` 就会自动打上精确时间戳、PID 与服务标签统一收纳：

```bash
journalctl -u robot-bringup.service -n 50 --no-pager   # 查看该服务最近 50 行日志
journalctl -u robot-bringup.service -f                 # 实时滚动追踪最新日志（类似 tail -f，按 Ctrl+C 退出观察）
journalctl -u robot-bringup.service -b                 # 只看【本次开机（Current Boot）】以来的日志
journalctl -u robot-bringup.service -b -1              # 神技：查看【上一次断电重启前】的遗言日志，专查外场莫名死机！
journalctl --since "10 minutes ago" -p err             # 筛选最近 10 分钟内全系统错误级别（err 及以上）的报警
journalctl -k                                          # 只看 Linux 内核日志（等价于 dmesg，专查 USB 串口掉线与内存 OOM 杀手）
journalctl --disk-usage                                # 检查日志占用了多少磁盘空间
sudo journalctl --vacuum-size=500M                     # 一键清理历史旧日志，将总占用收缩到 500MB 以内（防小容量工控机爆盘！）
```

遇到服务启动标红 `failed` 时，永远沿着**黄金排障漏斗**稳步推进，切忌盲目重装系统：
`systemctl status 服务名` → `journalctl -u 服务名 -e` 看第一报错现场 → 核查 `ExecStart` 脚本路径及 `+x` 权限 → 核查运行用户 `User=robot` 是否有串口/目录读写权 → 核查端口或硬件设备是否已被你遗留在 `tmux` 里的手动测试进程抢占！

---

## 7. 定时任务（`cron` vs `systemd.timer`）与 CPU 实时绑核调度

### 7.1 周期性任务：避开 `cron` 的环境暗礁

当我们需要每天凌晨 3 点自动归档遥测数据包或清理过期缓存时，传统 Linux 使用 `crontab -e` 编写五段式时间规则：

```text
# 分(0-59) 时(0-23) 日(1-31) 月(1-12) 周几(0-7)  要执行的绝对路径命令
15 3 * * * /usr/bin/flock -n /tmp/clean.lock /opt/robot/bin/archive_bags.sh >> /var/log/archive.log 2>&1
```

初学者写 `cron` 十有八九会遇到**“手动在终端敲脚本好好的，放进 `crontab` 就静默失败”**。原因在于 `cron` 唤醒任务时提供的是一个**极度贫瘠的裸环境**：

1. **`$PATH` 极短**：通常只有 `/usr/bin:/bin`，根本找不到 `/usr/local/bin`、Conda 或 ROS 2 命令，因此脚本内**必须显式初始化环境并使用命令绝对路径**。
2. **不加载 `~/.bashrc`**，且默认工作目录不在项目文件夹。
3. **重入踩踏风险**：如果每分钟跑一次同步脚本，而某次网络慢跑了 3 分钟，就会出现 3 个相同进程同时互相撕咬同一份文件！像上面示例那样套一层 **`/usr/bin/flock -n /tmp/clean.lock`** 文件互斥锁，若上一轮还没跑完则本轮自动跳过，是生产级脚本的标配修养。

在现代 `systemd` 主机上，越来越推荐用成对的 **`.timer` + `Type=oneshot` `.service`** 替代复杂 `cron`。两者同名配对：`.service` 定义“具体干什么活”，`.timer` 定义“什么时候唤醒它”：

```text
# /etc/systemd/system/rosbag-clean.service
[Unit]
Description=Clean Expired Telemetry Rosbags (>7 Days)

[Service]
Type=oneshot
User=robot
ExecStart=/usr/bin/find /home/robot/bags -name "*.mcap" -mtime +7 -delete
```

```text
# /etc/systemd/system/rosbag-clean.timer
[Unit]
Description=Daily Rosbag Retention Timer

[Timer]
OnCalendar=*-*-* 03:30:00
# 若机器人凌晨 3:30 处于关机状态，下次上电开机后自动补触发一次（不会把过去错过的几十次叠罗汉重放）
Persistent=true
RandomizedDelaySec=3m

[Install]
WantedBy=timers.target
```

启用定时器时，注意 **`enable --now` 的对象是 `.timer` 单元而非 `.service` 单元**，并可随时通过 `list-timers` 核验下次触发倒计时：

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now rosbag-clean.timer
systemctl list-timers --all                # 一目了然查看所有定时器的上次运行结果与下次唤醒时刻
```

（补充：若只需在“半小时后仅执行一次”某个临时测试动作而非周期重复，可使用 `systemd-run --on-active=30m /path/to/cmd` 或传统的 `at` 命令。）

### 7.2 具身进阶：分时权重 `nice`、实时优先级 `chrt` 与 CPU 绑核 `taskset`

一台机载电脑上往往同时跑着两类性格截然不同的进程：**重吞吐但允许几十毫秒抖动的视觉大模型/点云建图节点**，以及**每 1 毫秒（1000 Hz）必须准时收发一次力矩帧的底层电机控制循环**。如果压缩日志或点云滤波把所有 CPU 核心挤满，导致电机控制进程晚了 8 毫秒才拿到 CPU，机械臂就会立刻发生剧烈高频震颤！

Linux 内核为此提供了三层递进的算力调配武器：

1. **普通分时调度微调（`nice` / `renice`）**：针对普通进程（`CFS` 完全公平调度器），`nice` 值范围为 `-20`（最优先）到 `+19`（最谦让，默认 `0`）。把后台打包压缩任务降权运行：`nice -n 19 tar -czf bag.tar.gz ./rosbag/`，能让它在系统空闲时干活、繁忙时主动给控制程序让路。
2. **CPU 亲和性物理绑核（`taskset`）**：假设机载 CPU 有 8 个逻辑核心（编号 `0-7`），为了避免电机控制线程在不同核心之间来回迁移导致 L1/L2 高速缓存失效（Cache Miss），我们可以把视觉与杂活限制在 `0-6` 核，把 **7 号核心单独留给 1 kHz 电机控制进程**。
3. **硬实时调度策略（`chrt`）**：普通 `nice` 依然属于分时谦让，无法保证绝对抢占。配合实时内核（`PREEMPT_RT`）或实时权限配置（`/etc/security/limits.conf` 中的 `rtprio`），使用 `chrt -f` 将电机进程提升为 **`SCHED_FIFO`（先进先出实时调度类，优先级 `1–99`）**——只要它醒来要发 CAN 帧，内核会**无条件立即抢占**同核心上任何普通进程！

```bash
# 1. 启动时直接将 motor_ctrl 锁死在 7 号 CPU 核，并赋予 SCHED_FIFO 实时优先级 80
sudo taskset -c 7 chrt -f 80 /opt/robot/bin/motor_ctrl

# 2. 对已运行进程（如 PID=4821）在线检查其当前绑定的 CPU 列表与实时调度等级
taskset -cp 4821
chrt -p 4821

# 3. 也可以直接写进 systemd 单元的 [Service] 段，实现全自动开机实时绑核！
# CPUAffinity=7
# CPUSchedulingPolicy=fifo
# CPUSchedulingPriority=80
```

> **安全警告**：千万不要给死循环且不调用任何睡眠（如 `clock_nanosleep`）的程序设置 `chrt -f 99`，否则它会 100% 霸占该 CPU 核心，连你的 SSH 终端敲命令都挤不进去！

---

## 8. 最小综合演练：可捕获 `SIGTERM` 的优雅抱闸控制器

下面我们用纯 Python 3 标准库（`os` 与 `signal`）编写一段跨平台可直接运行的最小机器人底盘守护进程演示。它真实向操作系统注册 `SIGINT` 与 `SIGTERM` 信号钩子，并在第 2 个控制周期后模拟 `systemd stop` 向自身投递真实的 `SIGTERM (15)` 信号——亲眼验证进程如何拦截硬中断、完成“速度归零 → 吸合电磁抱闸 → 释放硬件句柄”的安全谢幕：

```python
import os
import signal


class SafeChassisNode:
    """演示响应 SIGTERM/SIGINT 实现零速驻车与电磁抱闸锁死的守护进程骨架。"""

    def __init__(self) -> None:
        self.keep_running = True
        self.cmd_vel_mps = 0.0
        self.brake_locked = True

    def _on_shutdown_signal(self, signum: int, _frame) -> None:
        sig_name = signal.Signals(signum).name
        print(f"[信号捕获] 收到 {sig_name}({signum})，拒绝半途强退，标记本周期末安全停机...")
        self.keep_running = False

    def run(self) -> None:
        # 1. 挂载标准停机信号处理器（注意：SIGKILL(9) 由内核硬拦截，无法在此注册）
        signal.signal(signal.SIGTERM, self._on_shutdown_signal)
        signal.signal(signal.SIGINT, self._on_shutdown_signal)

        self.brake_locked = False
        print(f"[启动就绪] 进程 PID 合法={os.getpid() > 0} | 电磁抱闸锁死={self.brake_locked}")

        # 2. 模拟高频闭环控制主循环
        for step in range(1, 6):
            if not self.keep_running:
                break
            self.cmd_vel_mps = 0.60
            print(f"[控制周期 {step:02d}] 下发底盘目标线速度 = {self.cmd_vel_mps:+.2f} m/s")

            if step == 2:
                # 模拟外部执行 systemctl stop 向当前进程 PID 发送 SIGTERM(15)
                os.kill(os.getpid(), signal.SIGTERM)

        # 3. 优雅退场序列：下发零速指令 -> 吸合机械抱闸 -> 落盘审计日志
        self.cmd_vel_mps = 0.00
        self.brake_locked = True
        print(f"[安全停机] 线速度已归零 = {self.cmd_vel_mps:+.2f} m/s | 电磁抱闸锁死={self.brake_locked}")
        print("[资源回收] CAN 总线句柄已关闭，进程以状态码 0 安全退出。")


if __name__ == "__main__":
    SafeChassisNode().run()
```

将代码保存为 `graceful_chassis.py` 并运行 `python3 graceful_chassis.py`，终端精确输出如下：

```text
[启动就绪] 进程 PID 合法=True | 电磁抱闸锁死=False
[控制周期 01] 下发底盘目标线速度 = +0.60 m/s
[控制周期 02] 下发底盘目标线速度 = +0.60 m/s
[信号捕获] 收到 SIGTERM(15)，拒绝半途强退，标记本周期末安全停机...
[安全停机] 线速度已归零 = +0.00 m/s | 电磁抱闸锁死=True
[资源回收] CAN 总线句柄已关闭，进程以状态码 0 安全退出。
```

观察第 4 至 6 行输出：当 `SIGTERM` 抵达时，信号处理函数只轻量地将布尔标志 `self.keep_running` 置为 `False`（工程规范：信号回调函数内部应尽量只改原子标志位，不在回调里直接做耗时的磁盘/串口 I/O，以免重入死锁），随后主循环平稳跳出并执行完完整的物理驻车动作！

---

## 9. 具身连接点：从本章通往机器人技术栈

- **远程实验长任务治理 → 大模型训练与遥操作采集不掉线**：本章的 `tmux` 会话管理与日志持久化将在 [远程实验进程与日志管理](./09-远程实验进程与日志管理.md) 中扩展为完整的多卡训练与外场路测标准作业程序（SOP）。
- **`chrt` / `taskset` → 1 kHz 硬实时控制闭环**：本章初识的 `SCHED_FIFO` 实时优先级与 CPU 绑核，将在具身核心课 [实时控制、PREEMPT_RT 与现代 C++20 工程](../../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 中结合 `mlockall`（锁死物理内存防缺页中断）构建微秒级抖动的关节力控环。
- **`systemd` 守护单元 → ROS 2 生命周期节点与容器化部署**：本章编写的 `robot-bringup.service` 直接支撑 [ROS 2、DDS 通信架构与控制系统](../../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 的实机无头自启；若机载软件采用容器交付，则进一步衔接 [容器核心模型与生命周期](../07-容器化与Docker/01-核心模型与生命周期.md) 的 `--restart=unless-stopped` 与 Cgroup 隔离机制。

---

## 10. 常见误区

- **把 `kill -9` 当作日常关停命令口头禅**：`SIGKILL` 剥夺了程序归零电机指令、锁死抱闸、冲刷数据库与删除锁文件的全部机会，日常停机一律优先使用不带 `-9` 的 `kill PID`（`SIGTERM`）或 `systemctl stop`。
- **对着 `Z`（僵尸进程）或 `D`（不可中断 I/O 睡眠）狂敲 `kill -9`**：僵尸进程已经死亡，只能通过通知或重启其父进程（`PPID`）回收；`D` 状态卡在内核硬件驱动层，应检查磁盘、网络挂载或 USB/CAN 物理接线。
- **修改 `.service` 文件后忘记 `sudo systemctl daemon-reload`**：直接 `restart` 依然运行内存中的旧配置，导致排障原地打转。
- **在启动包装脚本里漏写 `exec`**：导致 `bash` 外壳占着主进程 PID，而真正的 `ros2` 或 Python 子进程在 `systemctl stop` 时未能及时收到期望的停机信号。
- **拿 `tmux` 或 `nohup` 凑合充当量产机器人的长期开机服务**：缺乏依赖排序、Cgroup 内存防泄漏边界、崩溃自动拉起与熔断保护，断电重启即瘫痪。

---

## 小结

- 进程是内核分配资源与调度的动态实例（包含 PID/PPID、UID、工作目录、文件描述符表与独立虚拟内存）；理解 `R/S/D/T/Z` 五态本质可精准区分代码死循环、底层硬件 I/O 阻塞与父进程漏调 `wait()`。
- 信号是异步事件通知：交互调试远程长任务首选 `tmux` 抵御 SSH 断线触发的 `SIGHUP`；停止物理机器人进程必须优先采用可捕获的 `SIGINT`/`SIGTERM` 执行零速抱闸清理。
- 生产常驻服务统一交由 `systemd` 托管：区分 `start` 与 `enable`、解耦依赖（`Wants`）与顺序（`After`），配合非 `root` 账户、`exec` 包装脚本、重启限流熔断与 `journalctl -u/-b` 构成闭环运维；高实时控制节点可结合 `taskset` 绑核与 `chrt` 实时调度隔离算力抖动。

---

## 练习与参考答案

1. **在 `ps aux` 中看到一个状态为 `Z` 的相机采集子进程和一个状态为 `D` 的日志写入进程，对它们执行 `kill -9` 为什么都无法奏效？分别应如何根治？**
   - **参考答案**：`Z`（僵尸态）进程其实已经终止并释放了内存，仅剩进程表退出码等待父进程调用 `wait()` 读取，因此无法再被“杀死”，应通过 `ps -ef` 找到其 `PPID` 修复或重启父进程；`D`（不可中断睡眠）进程正在内核态等待底层磁盘/USB 硬件 I/O 返回，为保护内核状态暂不响应任何信号，应通过 `dmesg` / `journalctl -k` 排查存储介质、NFS 或硬件线缆故障。
2. **为什么在机载机器人上严禁习惯性使用 `kill -9` 停止运动控制节点？规范的停机信号设计是什么？**
   - **参考答案**：`SIGKILL (-9)` 由内核直接销毁进程空间，控制节点无法捕获该信号执行收尾逻辑，极易导致移动底盘维持末帧非零速度撞击或机械臂未等电磁抱闸吸合便失电下坠。规范做法是在代码中捕获 `SIGINT`/`SIGTERM`，收到信号后先下发零速度/零力矩指令、确认抱闸锁死并释放串口/CAN 句柄后再正常退出。
3. **你修改了 `/etc/systemd/system/robot-bringup.service` 中的 `RestartSec=5s`，立即运行 `sudo systemctl restart robot-bringup.service` 却发现未生效；此外该服务写了 `Wants=network-online.target` 却仍在网卡未拿到 IP 时抢跑报错，这两个问题该如何修正？**
   - **参考答案**：第一，修改单元文件后必须先执行 `sudo systemctl daemon-reload` 刷新 `systemd` 内存缓存，再执行 `restart`；第二，`systemd` 中依赖（`Wants`）与顺序（`After`）相互独立，默认并发启动，必须在 `[Unit]` 中同时补上 `After=network-online.target` 才能保证等待网络就绪后再启动节点。
4. **某数据归档脚本在 SSH 登录终端手动运行完全正常，放进 `crontab` 定时执行却报错找不到 `ros2` 和 `python3` 环境，且偶发两次任务重叠写坏压缩包，应如何改造？**
   - **参考答案**：`cron` 默认提供极简非登录环境（不加载 `~/.bashrc`，`$PATH` 极短）。应在脚本开头显式 `source` 所需环境并全部采用绝对路径、明确 `cd` 工作目录及日志重定向；同时使用 `/usr/bin/flock -n /tmp/task.lock` 为命令加非阻塞文件锁防止周期重入，或直接迁移为 `systemd.timer` + `oneshot service`。

---

## 参考与来源

- [systemd.service(5) — Freedesktop Official Manual](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html)
- [systemd.unit(5) & systemd.timer(5) — Freedesktop Official Manual](https://www.freedesktop.org/software/systemd/man/latest/systemd.unit.html)
- [journalctl(1) — Query the systemd Journal](https://www.freedesktop.org/software/systemd/man/latest/journalctl.html)
- [Linux man-pages: signal(7) — Overview of Signals](https://man7.org/linux/man-pages/man7/signal.7.html)
- [Linux man-pages: sched(7) — Overview of CPU Scheduling (`chrt` / `CFS` / `SCHED_FIFO`)](https://man7.org/linux/man-pages/man7/sched.7.html)
