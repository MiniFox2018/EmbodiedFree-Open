# 06 · 网络、SSH 与防火墙

> **学习目标**：建立从物理链路、IP/CIDR 子网与路由表、DNS 解析、`ss -tulpn` 套接字监听到分层防火墙的系统化网络排障模型；熟练配置 SSH `Ed25519` 密钥免密登录、`~/.ssh/config` 跳板机穿透（`ProxyJump`）与本地端口转发（安全映射远端无头服务器的 TensorBoard / Meshcat 3D 可视化）；掌握机器人机载多板卡局域网静态 IP 规划与 `chrony` 亚毫秒级时钟同步，根治 ROS 2 TF2 跨机时间戳错位。

> **前置建议**：建议先学习 [系统基础、发行版与运行环境](./01-系统基础-发行版与运行环境.md) 与 [进程、systemd 与任务调度](./04-进程-systemd-任务调度.md)，对公钥密码学基础有兴趣可参考 [密码学身份与网络信任](../09-计算机使用与数字素养/06-密码学身份与网络信任.md)。

---

## 1. 撕开“连不上”的黑盒：逐层网络排障心智模型

### 1.1 跨学科心智模型：城市邮政物流与商务大厦安检网

面对“SSH 连不上机器狗”“收不到激光雷达点云”或“浏览器打不开远端训练面板”，新手最容易犯的错误是乱改配置甚至重装系统。其实计算机网络和现实中的**城市物流投递**遵循完全同构的七道关卡：

```text
  [第 7 关：远端应用服务]   房间里的业务员是否正常上班？协议对不对？   ──> curl -v / systemctl status
          ▲
  [第 6 关：上游/云安全组]  园区大门保安或路由器 ACL 是否拦截？        ──> 云控制台安全组 / 路由器策略
          ▲
  [第 5 关：本机内核防火墙] 大厦一楼安检闸机是否放行该窗口号？         ──> ufw / firewalld / nftables
          ▲
  [第 4 关：套接字与端口]   进程监听的是全楼大门 0.0.0.0 还是内线 127.0.0.1？ ──> sudo ss -tulpn
          ▲
  [第 3 关：DNS 域名黄页]   公司名字能否查出正确的街道门牌号？         ──> getent hosts / dig
          ▲
  [第 2 关：IP 子网与路由]  本机门牌号对不对？跨街区包裹该交哪个网关？  ──> ip addr / ip route get
          ▲
  [第 1 关：物理网卡与载波] 网线插紧了吗？交换机/雷达通电亮灯了吗？    ──> ip -br link (看 LOWER_UP)
```

牢记这条铁律：**“物理掉线”“`ping` 不通”“端口拒绝连接（Connection refused）”“连接超时（Timed out）”和“域名无法解析”是五种截然不同的病症**，自底向上逐层敲命令取证，三分钟内必出真凶。

---

## 2. IP、子网掩码与路由表：从零算清机载网段

### 2.1 一眼看懂 CIDR 表示法：`192.168.123.10/24` 到底说了什么？

IPv4 地址本质上是一个 **32 位二进制整数**，为了方便人类阅读，每 8 位切成一段转成十进制（范围 `0–255`），写成四段点分格式。而在地址末尾斜杠后跟的数字（如 **`/24`**，称为 **CIDR 前缀长度**，等价于传统子网掩码 `255.255.255.0`），划定了“哪一部分是街区大院编号，哪一部分是院内住户门牌号”：

- **前 24 位（前三个数字 `192.168.123`）固定为网络号**：代表“192.168.123 号机载局域网大院”；
- **后 $32 - 24 = 8$ 位（最后一个数字）为主机号**：共 $2^8 = 256$ 个编号。扣除全 `0` 的网段自身标识（`.0`）和全 `1` 的全院广播地址（`.255`），院内一共可分配 **$2^{32 - 24} - 2 = 254$ 个可用设备 IP**（`.1` 到 `.254`）。

为什么子网划分如此关键？因为它直接决定了内核如何发包：

1. **同子网直达（二层通信）**：当 `192.168.123.10/24`（运控板）要给 `192.168.123.20`（视觉板）发数据时，内核对比前 24 位发现“咱俩住在同一个院子里！”，于是直接通过网线经交换机用 ARP 协议喊话直达，**完全不需要路由器/网关参与**。
2. **跨子网转交（三层路由）**：当它要访问外网 `8.8.8.8` 或隔壁网段 `192.168.1.50` 时，发现不在本院，内核就会去查**路由表（Routing Table）**，把数据包郑重交给院门口的收发室——**默认网关（Default Gateway）**代为转发。

在日常调试机器人与云主机时，熟记以下**五类特殊与私网保留地址段**能让你一眼看穿当前所处的网络环境：

| 地址段（CIDR） | 标准定位 | 具身开发与服务器现场一眼识别指南 |
| :--- | :--- | :--- |
| **`127.0.0.0/8`**（常写 `127.0.0.1`） | 本机回环（Loopback） | 虚拟内存网卡，数据不出本机，专供同机内部进程通信 |
| **`10.0.0.0/8`** | A 类私有内网 | 大型高校校园网、云计算 VPC 内网、实验室多机柜算力集群 |
| **`172.16.0.0/12`**（`.16` 至 `.31`） | B 类私有内网 | **Docker 默认容器网桥（`172.17.0.1/16`）最常占用的网段**（小心勿与园区内网撞车！） |
| **`192.168.0.0/16`** | C 类私有内网 | 家用路由器、机器人机载内部千兆交换机（如常见的 `192.168.123.0/24`） |
| **`169.254.0.0/16`** | 链路本地（APIPA） | **故障报警灯！** 当网卡设为自动获取（DHCP）却找不到任何路由器分配 IP 时，系统自救生成的临时地址——看到它说明 DHCP 失败或插在无路由器的裸交换机上却忘了配静态 IP！ |

### 2.2 现代 `iproute2` 工具箱实战（告别过时的 `ifconfig`）

现代 Linux 统一使用 `iproute2` 套件（`ip` 与 `ss` 命令，旧时代的 `ifconfig`、`route`、`netstat` 已停止维护且默认不预装）：

```bash
# 1. 极简总览所有网卡物理链路状态：重点看是否有 UP 和 LOWER_UP！
# 若显示 NO-CARRIER，代表物理网线没插好、水晶头松动或对端激光雷达根本没上电！
ip -br link

# 2. 查看所有网卡绑定的 IP 地址与子网前缀长度（如 192.168.123.10/24）
ip -br addr
ip addr show

# 3. 查看系统全局路由表（default via ... 即默认外网出口网关）
ip route

# 4. 【多网卡排障神技】直接审问内核：“如果我现在给某个目标 IP 发包，你到底走哪张网卡、经过哪个网关？”
ip route get 192.168.123.100
ip route get 8.8.8.8

# 5. 查看二层 ARP 邻居缓存表（核实同一交换机下的雷达或下位机是否真实响应了硬件 MAC 地址）
ip neigh
```

> **具身双网卡经典踩坑现场**：机载工控机同时连着实验室 Wi-Fi（`wlan0`，网段 `10.0.0.x/24` 上外网）和机载千兆网口（`eth0`，网段 `192.168.123.x/24` 接机械臂与雷达）。很多新手在配置有线口静态 IP 时画蛇添足填了一个根本不能上网的网关 `192.168.123.1`，由于有线网卡路由优先级（Metric 值更小）高于 Wi-Fi，全系统外网流量瞬间全往机械臂网线里撞墙断网！敲一句 `ip route get 8.8.8.8` 就能当场抓获这条错配路由。

---

## 3. 连通性、DNS 与 `ss -tulpn` 端口监听侦查

### 3.1 `ping`、DNS 双轨验证与 TCP 探针

- **测三层延迟与丢包（`ping`）**：`ping -c 4 192.168.123.20` 发送 4 个 ICMP 回显包。在机载有线千兆网内，正常的往返时间 `time` 应稳定在 **`0.15 ms – 0.50 ms` 且 `0% packet loss`**；但注意许多公网云服务器默认在安全组禁用了 ICMP——此时 `ping` 不通完全不代表对方的网页或 SSH 挂了，应改用 TCP 级工具测试。
- **区分系统解析与纯 DNS 查询（`getent` vs `dig`）**：当域名连不上时，先敲 `getent hosts robot-master.local`（它完整模拟普通应用程序经过 `/etc/hosts`、mDNS 与系统解析器的真实结果），再对比 `dig example.com`（绕过本地 `/etc/hosts` 直接向 DNS 服务器发问），立刻分清是本地 `/etc/hosts` 写错还是上游 DNS 故障。
- **测特定传输层端口连通性（`nc` 与 `curl`）**：`nc -vz 192.168.123.20 22` 能干净利落地测试目标 TCP 22 端口能否完成三次握手；HTTP 接口调试则首选 `curl -v http://127.0.0.1:8000/health`。

> **交互演示** 打开 HTTP 动画，单步跟踪 DNS 解析、TCP 建连和 HTTP 请求与响应。再切到 UDP，对照发送数据前的步骤。试着用这张时序图解释「查不到域名」和「能查到域名但连不上端口」各自发生在哪一步。 [Protocol Explorer](https://protocol-explorer-alpha.vercel.app/)

### 3.2 破译 `sudo ss -tulpn`：揪出端口占用与“回环自闭症”

当你启动可视化服务报错 `Address already in use`（端口已被占用），或者服务明明跑起来了外部电脑却死活连不上时，敲下这行运维黄金口诀（五个字母拆开记：**`-t` TCP、`-u` UDP、`-l` Listening 监听中、`-p` Process 显示进程名与 PID、`-n` Numeric 纯数字端口不反查名称**）：

```bash
sudo ss -tulpn
```

典型输出节选如下：

```text
Netid  State   Recv-Q  Send-Q  Local Address:Port   Peer Address:Port  Process
udp    UNCONN  0       0       0.0.0.0:7400         0.0.0.0:*          users:(("ros2_node",pid=3102,fd=14))
tcp    LISTEN  0       128     0.0.0.0:22           0.0.0.0:*          users:(("sshd",pid=942,fd=3))
tcp    LISTEN  0       128     127.0.0.1:6006       0.0.0.0:*          users:(("tensorboard",pid=5410,fd=7))
```

请死死盯住 **`Local Address:Port`（本地监听绑定地址）**这一列，它藏着 80%“连不上服务”的真正原因：

| 监听绑定地址 | 物理含义与可见范围 | 工程安全建议 |
| :--- | :--- | :--- |
| **`127.0.0.1:6006`**（或 `[::1]:6006`） | **仅本机回环接口（Loopback）可见**。数据包不经过任何物理网卡，外部电脑哪怕关掉所有防火墙也**绝对不可能直连进来**！ | **无密码调试面板（TensorBoard、Jupyter、Meshcat）的默认安全首选**，配合下节 SSH 隧道远程访问 |
| **`192.168.123.10:8080`** | **仅绑定在机载内网这一张特定网卡上**。同交换机板卡可访问，外部公共 Wi-Fi 无法访问 | 机载内部微服务、数据库接口的推荐做法 |
| **`0.0.0.0:22`**（或 `[::]:22`） | **监听本机所有网卡的全部 IPv4/IPv6 地址**。任何能路由到本机的网络均可触达 | 仅用于具备强身份认证的服务（如开启密钥认证的 `sshd` 或 HTTPS 网关） |

> **硬件取证杀手锏 `tcpdump`**：如果激光雷达驱动节点一直报超时收不到点云，用 `sudo tcpdump -ni eth0 udp port 2368 -c 5` 直接在网卡底层抓 5 个包——如果连半个包都抓不到，立刻去查雷达电源、网线和雷达出厂目标 IP 配置，别在 ROS 代码里瞎找了！

### 3.3 具身通信底层抉择：为什么激光雷达和遥操作偏爱 UDP 而非 TCP？

观察上面 `ss -tulpn` 的第一列，传输层协议分为 **TCP** 与 **UDP** 两大阵营：

- **TCP（面向连接、可靠字节流）**：发数据前先三次握手，丢了一个包就**必须暂停交付后面的新包，死等旧包重传补齐**（称为**队头阻塞 Head-of-Line Blocking**）。适合绝不允许错漏半个字节的 SSH 命令行、模型权重下载、参数读写与急停服务调用。
- **UDP（无连接、尽最大努力交付报文）**：不握手、不重传，装好一帧直接往网线里射。在 500 Hz 无线遥操作或 20 Hz 三维激光雷达点云流中，**“50 毫秒前丢掉的那一帧旧姿态”已经毫无物理意义——控制回路永远只想要当前最新鲜的一帧！** 这也是 ROS 2 底层采用基于 UDP 的 DDS 协议，并允许在 `RELIABLE`（可靠控制指令）与 `BEST_EFFORT`（高频相机/雷达流）之间按需切换服务质量（QoS）的核心原因。

---

## 4. SSH 现代工程全栈：免密登录、跳板穿透与可视化端口转发

在具身智能研发中，无论是连接机房里的 8 卡 A100 训练集群，还是连进没有屏幕的四足机器人肚子里的边缘计算板，**OpenSSH** 都是唯一的脐带。

### 4.1 主机指纹信任与三步配置 `Ed25519` 免密安全登录

首次 `ssh robot@192.168.123.10` 时，屏幕会弹出服务器公钥指纹（Fingerprint）让你输入 `yes` 确认，随后存入本地 `~/.ssh/known_hosts`。如果某天突然弹出惊悚的 `WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!` 并拒绝连接，说明远端身份变了——**切勿养成闭眼删掉 `known_hosts` 的坏习惯**！应先核实是不是队友刚给机器人重刷了系统镜像，或局域网里有两台设备撞了同一个静态 IP，确认无中间人攻击（MITM）风险后再行更新：`ssh-keygen -R 192.168.123.10`。

频繁敲密码不仅低效，还容易被暴力破解。现代工程一律使用短小强悍的 **`Ed25519` 椭圆曲线密钥对**实现免密登录：

```bash
# 第 1 步：在【你自己的笔记本电脑】上生成密钥对（一路回车，高敏环境建议设私钥口令并用 ssh-agent 托管）
ssh-keygen -t ed25519 -C "laptop_to_robot"

# 第 2 步：一键将【公钥 (.pub)】安全追加到远端机器人的 ~/.ssh/authorized_keys 中（切记私钥绝不外传！）
ssh-copy-id robot@192.168.123.10

# 第 3 步：验证免密秒登！
ssh robot@192.168.123.10
```

> **排障小贴士**：如果手工复制公钥后依然让你输密码，99% 是远端目录权限过宽触发了 `sshd` 的安全拒载保护！在远端执行 `chmod 700 ~/.ssh && chmod 600 ~/.ssh/authorized_keys` 即可药到病除。

### 4.2 `~/.ssh/config` 工程魔法：一键别名与 `ProxyJump` 跳板机穿透

真实科研环境往往隔着两层网：你的笔记本在外网，机房有一台公网跳板机（Bastion / Jump Host），真正跑训练的 GPU 服务器躲在机房内网；或者机器狗只暴露了一个无线网关 IP，内部的视觉板挂在二层内网里。

你根本不需要“先 SSH 进跳板机，再在跳板机里敲第二次 SSH，拷文件还要中转两次”！只需在你笔记本电脑上编辑 **`~/.ssh/config`**（权限设为 `600`）：

```text
# ~/.ssh/config
# 1. 定义外层跳板机（或机器人无线主网关）
Host lab-jump
    HostName 203.0.113.50
    User alice
    Port 22
    IdentityFile ~/.ssh/id_ed25519

# 2. 定义躲在内网深处的 GPU 训练机（或机载二层算力板）
Host gpu-train
    HostName 10.10.20.88
    User alice
    IdentityFile ~/.ssh/id_ed25519
    # 核心神技：声明通过 lab-jump 自动建立端到端加密隧道穿透！
    ProxyJump lab-jump
    # 每 30 秒发一次心跳包，防止实验室路由器因空闲自动掐断连接
    ServerAliveInterval 30
    ServerAliveCountMax 3
```

保存之后，奇迹发生了：你在本地终端只需敲 **`ssh gpu-train`**（若临时借别人电脑不想改配置文件，也可直接在命令行敲等效单行参数 `ssh -J alice@203.0.113.50 alice@10.10.20.88`），甚至直接用 VS Code Remote-SSH 连接 `gpu-train`，或者用 **`rsync -avzP --dry-run ./dataset/ gpu-train:~/data/`** 增量同步数据，OpenSSH 都会在底层全自动穿过跳板机直达内网目标，连跳板机硬盘上都不留半点中转痕迹！

### 4.3 SSH 本地端口转发（`-L`）：把远端 3D 仿真与训练曲线安全拉回本地浏览器

在无显示器（Headless）的远端服务器或机载电脑上训练强化学习步态时，我们常启动 **TensorBoard**（默认端口 `6006`）、**MuJoCo / Pinocchio 的 Meshcat 3D 网页可视化器**（默认端口 `7000`）或 **Foxglove Bridge**。

正如 3.2 节所讲，这些工具没有登录密码，如果强行绑到 `0.0.0.0` 并去撬开服务器防火墙，全网任何人都能扫进来篡改或偷看。最优雅安全的标准解法是 **SSH 本地端口转发（Local Port Forwarding）**——让远端服务安安静静只监听远端自己的 `127.0.0.1`，然后借用 SSH 加密管道在你的笔记本上开一扇专属传送门：

```text
 [你的笔记本浏览器]                     (SSH 加密隧道 Port 22)              [远端无头 GPU 服务器 / 机器人]
 http://127.0.0.1:16006  ──> 本地 ssh 客户端 ═══════════════> 远端 sshd ──> 127.0.0.1:6006 (TensorBoard)
                             监听本机 16006                                 安全自闭，零公网端口暴露！
```

在本地笔记本终端执行一行命令（`-N` 表示只打通转发管道不进入交互命令行，需要结束时按 `Ctrl+C` 即可）：

```bash
# 语法拆解：-L [本地笔记本绑定IP:]本地端口:远端视角的目标IP:远端端口 <SSH主机别名>
# 同时转发远端的 TensorBoard (6006 -> 本地 16006) 与 Meshcat 3D 渲染器 (7000 -> 本地 17000)
ssh -N \
    -L 127.0.0.1:16006:127.0.0.1:6006 \
    -L 127.0.0.1:17000:127.0.0.1:7000 \
    gpu-train
```

现在打开你笔记本上的 Chrome/Safari 浏览器，输入 `http://127.0.0.1:16006` 或 `http://127.0.0.1:17000`，远端机房里正在奔跑的机器人三维关节动画与实时 Reward 曲线就会丝滑呈现在你眼前！（提示：甚至可以把 `LocalForward 127.0.0.1:16006 127.0.0.1:6006` 直接写进上面 `~/.ssh/config` 的 `Host gpu-train` 块里，每次 `ssh gpu-train` 自动打通！）

### 4.4 大规模数据同步与 `sshd` 服务端安全加固

在机载电脑与训练服务器之间来回搬运几十 GB 的遥操作 `mcap`/`hdf5` 数据集或百兆模型权重时，切勿只用 `scp` 盲目全量覆盖（中途 Wi-Fi 一断就得从零重传）。**`rsync`** 基于文件块滚动校验和，只传输改动过的增量部分且天然支持断点续传：

```bash
# 黄金组合参数：-a 保留权限与软链接，-v 显示详情，-z 传输时压缩，-P 显示进度条并支持断点续传！
# 第 1 步：务必先加 --dry-run 空跑预演，肉眼核对将要改写哪些文件，确认路径无误后再去掉 --dry-run 真正执行
rsync -avzP --dry-run ./episodes_0417/ gpu-train:~/datasets/episodes_0417/
```

请务必留心 `rsync` **源目录末尾斜杠 `/` 的语义差异**：

- `rsync -a src_dir/ dst_dir/`（**源末尾带斜杠**）：表示“把 `src_dir` **目录里面的文件**同步进 `dst_dir` 内部”；
- `rsync -a src_dir dst_dir/`（**源末尾不带斜杠**）：表示“把 `src_dir` **连同文件夹外壳一起**塞进 `dst_dir` 下变成嵌套目录 `dst_dir/src_dir`”！养成源目两端对齐写斜杠并先跑 `--dry-run` 的习惯，永远不会嵌套错层。

同时，当一台服务器或机器人网关需要暴露在校园网或公网时，应当对 `/etc/ssh/sshd_config` 做最小安全加固（关闭弱口令爆破入口，仅允许密钥登录）：

```bash
# 修改 /etc/ssh/sshd_config 关键项（务必在确认公钥免密登录已成功后再关闭密码认证！）：
# PasswordAuthentication no
# PermitRootLogin no

# 【防锁死铁律】千万不要直接关掉当前 SSH 窗口重启服务！
# 保持当前已登录终端绝对不断开，先用 sshd -t 检查语法，重载后另开一个新终端实测能登进去，再关闭旧窗口：
sudo sshd -t && sudo systemctl reload ssh
```

---

## 5. 防火墙分层边界与具身内网最小放行策略

### 5.1 Ubuntu `ufw`：对外严防死守，对机载内网定向全通

当外部无法访问本机某个已绑定 `0.0.0.0` 的端口时，就要检查内核数据包过滤器（Netfilter）。许多过时的机器人装机帖第一句就让你 `sudo ufw disable` 彻底裸奔，这在机器人连入校园网或展会公共 Wi-Fi 时极其危险（任何人只要在同一 Wi-Fi 下设相同 `ROS_DOMAIN_ID`，就能直接往你的机器狗底盘话题发全速冲锋指令！）。

**真正的专业姿势是“对外网接口默认拒绝，对机载物理内网接口按子网精准放行”**：

```bash
# Ubuntu ufw 最小权限配置示范：
sudo ufw default deny incoming             # 默认拒绝一切外部主动连入请求
sudo ufw default allow outgoing            # 允许本机主动向外访问（拉代码、查时间）
sudo ufw allow 22/tcp                      # 务必先放行 SSH 22 端口，防止把自己锁在门外！
# 核心：仅对机载内部千兆网口 eth0 上的可信板卡子网完全放行（完美兼容 ROS 2 DDS UDP 多播与雷达点云！）
sudo ufw allow in on eth0 from 192.168.123.0/24
sudo ufw enable
sudo ufw status verbose                    # 核对生效规则与网卡绑定边界
```

### 5.2 跨发行版视野：`firewalld` 区域管理与 `nftables` 内核真相

在 Fedora / RHEL / Rocky Linux 服务器上，默认管理前端是 **`firewalld`**，它引入了清晰的 **Zone（信任区域）** 与 **运行时（Runtime）vs 永久配置（Permanent）** 双态分离模型：

```bash
sudo firewall-cmd --get-active-zones                       # 查看当前各物理网卡隶属哪个安全区域
sudo firewall-cmd --zone=trusted --add-source=192.168.123.0/24 --permanent  # 将机载内网划入受信任区并持久化
sudo firewall-cmd --reload                                 # 重载使 permanent 永久规则立即生效
```

无论上层用的是 `ufw` 还是 `firewalld`，现代 Linux 内核在最底层统一由 **`nftables`** 执行包过滤（逐步接替传统 `iptables` 的 `INPUT`/`FORWARD`/`OUTPUT` 链）。记住两条红线：**第一**，同一台主机只选用一种防火墙前端，切忌一边开着 `ufw`/`firewalld` 一边手敲裸 `nft` 或 `iptables` 规则导致互相覆盖；**第二**，排查疑难拦截（尤其是 Docker 自动注入的容器转发规则）时，敲一行 `sudo nft list ruleset` 即可直接审阅内核此刻真正生效的终极规则全集。

### 5.3 局域网共享存储（NFS / Samba）的三层权限铁律

在多卡训练工作站与遥操作采集团队中，常通过 **NFS**（Linux 间挂载远程数据集目录）或 **Samba/SMB**（与 Windows 标注电脑共享文件夹）打通存储。遇到“能挂载却写不进去”时，切忌照抄老旧博客去暴力关闭防火墙和 SELinux/AppArmor！任何网络共享都由**三道串联闸门**共同决定最终权限（取三者交集）：

```text
  最终有效权限 = [1. 共享服务层认证与读写配置 (exports / smb.conf)]
               ∩ [2. 底层 Linux 文件系统宿主机 UID/GID 与 chmod 权限]
               ∩ [3. 本机防火墙端口放行 + SELinux/AppArmor 安全上下文]
```

逐层核对共享配置、对齐读写用户的 `UID/GID` 并放行指定内网源 IP，才是长期稳健的工程正道。

---

## 6. 具身多板卡网络实战：静态 IP 规划与 `chrony` 亚毫秒时钟同步

### 6.1 典型复合机器人内部网络拓扑与 `netplan` 静态 IP

在一台现代轮式双臂或四足机器人肚子里，通常装有一台微型千兆以太网交换机，把运动控制板、AI 视觉推理板与多线激光雷达连成独立的高速确定性内网：

```text
                     [ 机载千兆以太网交换机 (子网 192.168.123.0/24) ]
                       ├── eth0: 192.168.123.10/24  (x86 实时运控主板 + chrony 主时钟源；另配 wlan0 连外网)
                       ├── eth0: 192.168.123.20/24  (Jetson Orin 视觉大模型推理板)
                       └── 网口: 192.168.123.100/24 (3D 激光雷达，向 .10/.20 吐 UDP 点云帧)
```

如果任由 DHCP 随机分地址，每次重启板卡 IP 变来变去会导致雷达与多机通信瘫痪。在 Ubuntu Server/Desktop（采用 `netplan`）上，为机载有线口配置固定静态 IP 的标准模板 `/etc/netplan/01-robot-lan.yaml` 如下（YAML 缩进必须严格用空格且文件权限设为 `600`）：

```yaml
# /etc/netplan/01-robot-lan.yaml
network:
  version: 2
  ethernets:
    eth0:
      dhcp4: false
      addresses:
        - 192.168.123.10/24
      # 关键细节：机载封闭内网口【不配置 routes: default 默认网关】，确保 wlan0 外网冲浪不受干扰！
```

检查语法并在安全倒计时保护下应用（`netplan try` 若导致 SSH 断连会在 120 秒后自动回滚救命！确认无误按回车持久化）：

```bash
sudo chmod 600 /etc/netplan/01-robot-lan.yaml
sudo netplan try
```

如果你的边缘算力板刷写的是 **Ubuntu Desktop 或 NVIDIA JetPack（默认由 `NetworkManager` 接管网卡而非 `systemd-networkd`）**，则无需手改 YAML，直接在纯命令行使用 **`nmcli`** 即可优雅搞定无显示器连实验室 Wi-Fi 与有线静态 IP（注意 `ipv4.never-default yes` 同样用于防止内网口抢占默认外网路由）：

```bash
# 1. 无显示器连接实验室无线网（连上后自动保存开机重连）
sudo nmcli device wifi list
sudo nmcli device wifi connect "Lab_5G_WiFi" password "your_wifi_pwd"

# 2. 为机载有线口连接（如 "Wired connection 1"）配置固定静态 IP 且禁止接管默认外网路由
nmcli connection show
sudo nmcli connection modify "Wired connection 1" \
    ipv4.addresses 192.168.123.20/24 \
    ipv4.method manual \
    ipv4.never-default yes
sudo nmcli connection up "Wired connection 1"
```

### 6.2 为什么多板卡时钟偏差 0.1 秒，机械臂就会一把抓空？

在单台电脑内部，所有 ROS 2 节点读取同一个内核时钟；但一旦相机插在 `Orin 视觉板` 上、机械臂控制跑在 `x86 运控板` 上，两块主板的石英晶振会各自随温度发生漂移，且在外场断网环境下无法连接互联网时间服务器，两机系统时间极易相差几百毫秒甚至数秒！

这会引发灾难性的 **ROS 2 TF2 空间坐标错位**：

- 假设移动操作机器人正以线速度 `v = 1.5 m/s` 匀速经过桌子抓取水杯；
- `Orin 板` 拍到水杯并打上自己的系统时间戳，但它的系统时钟慢了 `120 ms`（`0.12 s`）；
- `x86 运控板` 收到目标点后，去 TF2 树里按这个“慢了 120 ms 的旧时间戳”查询当时的底盘世界位姿，直接产生如下动态空间定位误差：

$$\Delta x = v \cdot |\Delta t| = 1.5\,\text{m/s} \times 0.12\,\text{s} = 0.18\,\text{m}$$

整整 **18 厘米**的位姿滞后会让机械臂伸出去结结实实抓出一把空气！而若 Orin 的时钟反而比运控板快了 `120 ms`，TF2 更会直接抛出经典致命异常：`Lookup would require extrapolation into the future`（无法向未来外推位姿）！

### 6.3 `chrony` 机载孤岛主从时钟同步实战

现代 Linux 首选 **`chrony`**（`sudo apt install chrony`）实现高精度 NTP 时间同步。哪怕机器人在地下矿井或野外**完全没有外网**，我们也能将 `x86 运控主板（.10）` 设为局域网基准钟，让 `Orin 视觉板（.20）` 高频紧跟主控板，把两板相对时钟偏差死死钉在 **`0.5 ms`（亚毫秒）以内**：

**第 1 步：在主控板（`192.168.123.10`）的 `/etc/chrony/chrony.conf` 末尾追加两行**：

```text
# 允许机载内网子网的所有板卡前来同步时间
allow 192.168.123.0/24
# 关键：开启孤岛本地参考模式！即使主控板自身没连互联网，也允许作为 Stratum 10 基准源向从板授时
local stratum 10
```

**第 2 步：在从属视觉板（`192.168.123.20`）的 `/etc/chrony/chrony.conf` 中添加主控板源**：

```text
# iburst 加速开机首次对齐；minpoll 2 maxpoll 4 表示每 4～16 秒高频校准一次，专为局域网机器人定制
server 192.168.123.10 iburst minpoll 2 maxpoll 4 prefer
```

在两台板卡上分别执行 `sudo systemctl restart chrony` 后，在从板上用两条命令验收成果：

```bash
chronyc sources -v        # 看到 ^* 192.168.123.10（带星号 * 代表已成功锁定该主时钟源！）
chronyc tracking          # 查看 System time 偏移量：局域网有线连接下通常稳定在 0.00005 seconds (50 微秒) 量级！
```

### 6.4 现场高频网络故障三步速查卡

在外场联调遇到断连时，对照下面三张最短路径清单逐项打钩，绝不漏查：

1. **机载激光雷达 / 深度相机网口收不到包**：`ip -br link` 确认网口 `LOWER_UP` 亮灯 → `ip -br addr` 核实本机网口 IP 与雷达同属一个 `/24` 子网（且未掉入 `169.254.x.x`） → `sudo tcpdump -ni eth0 udp -c 5` 验证物理网口是否有原始 UDP 帧抵达 → 检查 `sudo ufw status` 是否误拦了机载网口。
2. **远端服务本机 `curl 127.0.0.1` 正常，外部电脑却访问超时或拒绝**：`sudo ss -tulpn` 检查服务是否仅监听在 `127.0.0.1`（若是调试面板直接改走 `ssh -L` 本地端口转发） → 若已监听 `0.0.0.0` 仍超时，逐级核查本机防火墙（`ufw`/`firewalld`）与云主机安全组/园区路由器 ACL。
3. **ROS 2 两台板卡能互相 `ping` 通，但 `ros2 topic list` 看不到对方话题或 TF2 报错**：检查双方环境变量 `$ROS_DOMAIN_ID` 是否一致 → 检查防火墙是否放行了机载网口上的 UDP 多播与动态单播端口 → 执行 `chronyc tracking` 确认双机时钟偏差已收敛至毫秒级以内。

---

## 7. 双阶动手实验：回环端口侦查与机载子网/时钟审计器

### 7.1 实验一：离线验证 `127.0.0.1` 回环绑定与端口监听取证

无需任何外网连接，在任意空目录打开两个终端窗口即可亲手验证第 3 节的监听绑定原理。在终端 A 启动一个严格只监听本机回环地址的临时 HTTP 服务：

```bash
python3 -m http.server 8765 --bind 127.0.0.1
```

在终端 B 中用 `curl` 发起请求，并用 `ss`（若在 macOS 终端练习可换用 `lsof -nP -iTCP:8765 -sTCP:LISTEN`）核查内核监听表：

```bash
curl --fail --max-time 3 -I http://127.0.0.1:8765/
ss -lntp 'sport = :8765'
```

你会看到 HTTP 返回 `200 OK`，且 `Local Address:Port` 明确显示 `127.0.0.1:8765`；验证完毕后回终端 A 按 `Ctrl+C` 优雅关闭服务，再次执行 `curl` 将立即看到 `Connection refused`（端口无人监听的典型特征）。

### 7.2 实验二：机载多板卡子网可达性与 TF2 时钟误差审计器

下面我们用纯 Python 3 标准库 `ipaddress` 编写一段可直接运行的网络与时钟审计脚本：它自动核算机载交换机子网容量、揪出误配到错误网段的硬件节点，并定量算出未开启 `chrony` 前后对高速移动抓取造成的物理空间偏差：

```python
import ipaddress

# 1. 定义主控板有线网口 CIDR，自动推导所在二层子网范围
master_iface = ipaddress.ip_interface("192.168.123.10/24")
robot_lan = master_iface.network

peer_configs = {
    "orin_vision": "192.168.123.20/24",
    "hesai_lidar": "192.168.123.100/24",
    "gripper_mcu": "192.168.124.50/24",   # 隐患：第 3 段被误配成了 124！
}

print(f"[机载网段基线] 网络号={robot_lan} | 最大可用主机数={robot_lan.num_addresses - 2}")
for node_name, cidr_str in peer_configs.items():
    peer = ipaddress.ip_interface(cidr_str)
    is_same_subnet = peer.ip in robot_lan
    verdict = "二层交换机 ARP 直达" if is_same_subnet else "跨子网失联！(需修正为 .123 网段)"
    print(f"  - {node_name:12s} IP={str(peer.ip):15s} | 同子网={str(is_same_subnet):5s} -> {verdict}")

# 2. 核算多板卡时钟偏差 (Clock Offset) 在 1.50 m/s 移动速度下引发的 TF2 坐标定位误差
base_speed_mps = 1.50
for label, offset_ms in [("裸跑晶振漂移", 120.0), ("chrony 局域网同步", 0.4)]:
    spatial_err_cm = base_speed_mps * (offset_ms / 1000.0) * 100.0
    print(f"[TF2 时钟审计] {label}: 时间偏差={offset_ms:5.1f} ms -> 动态抓取空间偏差={spatial_err_cm:5.2f} cm")
```

保存并运行该脚本，终端精确输出如下：

```text
[机载网段基线] 网络号=192.168.123.0/24 | 最大可用主机数=254
  - orin_vision  IP=192.168.123.20  | 同子网=True  -> 二层交换机 ARP 直达
  - hesai_lidar  IP=192.168.123.100 | 同子网=True  -> 二层交换机 ARP 直达
  - gripper_mcu  IP=192.168.124.50  | 同子网=False -> 跨子网失联！(需修正为 .123 网段)
[TF2 时钟审计] 裸跑晶振漂移: 时间偏差=120.0 ms -> 动态抓取空间偏差=18.00 cm
[TF2 时钟审计] chrony 局域网同步: 时间偏差=  0.4 ms -> 动态抓取空间偏差= 0.06 cm
```

从 `18.00 cm` 的彻底抓空到 `0.06 cm`（0.6 毫米）的丝滑入位——这就是扎实掌握 Linux 网络与时间同步为具身智能系统带来的确定性基石！

---

## 8. 具身连接点：从本章通往机器人技术栈

- **多网卡子网、UDP 多播与防火墙规则 → ROS 2 DDS 跨机分布式通信**：本章打通的 `192.168.123.0/24` 静态路由、UDP 端口侦查与 `chrony` 时间同步，直接支撑 [ROS 2、DDS 通信架构与控制系统](../../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 中的多板卡 CycloneDDS / FastDDS 网卡绑定配置与 TF2 坐标变换树。
- **SSH 隧道、低延迟局域网与丢包排查 → 遥操作与 Sim2Real 真机部署**：本章的 `ProxyJump`、本地端口转发 `-L`（安全映射 Meshcat/Foxglove）与 RTT 抖动监测，将在 [遥操作数据采集与 Sim2Real 实机部署](../../embodied-core/13-Whole-Body-Teleop-and-Sim2Real-Safety.md) 中成为日常实机联调的标准起手式。
- **宿主机回环/网桥与端口映射 → 容器网络模型**：理解了 `127.0.0.1` vs `0.0.0.0` 与内核路由转发后，进入 [容器数据、网络与仓库](../07-容器化与Docker/03-数据-网络-仓库.md) 学习 Docker `-p 127.0.0.1:8080:80` 与机器人常用的 `--network host` 模式将水到渠成。

---

## 9. 常见误区

- **看到外部连不上端口就盲目关防火墙，却不看 `ss -tulpn` 的绑定地址**：若服务启动时默认绑定在 `127.0.0.1`（仅本机回环可见），把防火墙拆光外部也绝无可能连入；对于无认证可视化服务，正确做法是保持 `127.0.0.1` 绑定并用 `ssh -L` 隧道转发，而非裸奔暴露到 `0.0.0.0`。
- **给机载封闭传感器有线网口也填上默认网关**：导致有线口抢占 Wi-Fi 的 `default` 路由，整机瞬间断掉互联网；机载内网口只配静态 IP 与子网掩码，不配默认网关。
- **把 `ping` 不通直接等同于远端宕机或断网**：许多公网服务器与校园网网关禁用了 ICMP 回显，应结合 `nc -vz`、`curl` 或 `ssh -vvv` 检查目标 TCP 端口。
- **手工配置 `~/.ssh/authorized_keys` 后权限过大（如 `777` 或 `664`）导致免密登录静默失效**：OpenSSH 强制要求 `~/.ssh` 为 `700`、`authorized_keys` 与私钥文件为 `600`。
- **多板卡机器人只配通了 IP 却忽略 `chrony` 时钟同步**：导致离线运行时晶振漂移累积，激光雷达去畸变失效、视觉与运控跨板 TF2 报 `extrapolation` 时间戳异常。

---

## 小结

- 网络排障应严格沿“物理载波（`ip -br link`）→ IP 与路由（`ip addr` / `ip route get`）→ DNS（`getent`/`dig`）→ 套接字绑定（`sudo ss -tulpn`）→ 分层防火墙”自底向上取证，切忌凭感觉乱改。
- 远程开发以 `Ed25519` 密钥认证与 `~/.ssh/config` 为核心：用 `ProxyJump` 透明穿透内网跳板机，用 `ssh -N -L` 本地端口转发在不暴露任何公网端口的前提下将远端 TensorBoard / Meshcat 安全映射回本地浏览器。
- 机载多板卡局域网应采用固定静态 IP（内网口不设默认网关），防火墙按可信内网接口与子网最小放行，并部署带 `local stratum` 的 `chrony` 主从授时以确保跨机传感器与控制时间戳亚毫秒级对齐。

---

## 练习与参考答案

1. **你在远端无头 GPU 服务器上启动了 `tensorboard --logdir ./runs`（默认仅监听 `127.0.0.1:6006`），为什么在自己笔记本浏览器直接输入 `http://服务器IP:6006` 打不开？不修改服务器防火墙、也不暴露公网端口的最安全访问命令是什么？**
   - **参考答案**：因为服务绑定在远端回环地址 `127.0.0.1` 上，只接收远端本机内部发来的数据包，物理网卡上的外部请求根本无法触达。最安全的做法是在本地笔记本终端建立 SSH 本地端口转发：`ssh -N -L 127.0.0.1:16006:127.0.0.1:6006 user@服务器IP`，随后在本地浏览器访问 `http://127.0.0.1:16006` 即可通过加密隧道安全查看。
2. **一台复合机器人的工控机通过 `wlan0` 连接路由器上外网，同时通过 `eth0`（配置了静态 IP `192.168.123.10/24`）连接内部机械臂与激光雷达（`192.168.123.100/24`）。配置完 `eth0` 后突然无法访问外网，且夹爪控制板 `192.168.124.50/24` 也 `ping` 不通，原因分别是什么？**
   - **参考答案**：第一，无法上外网通常是因为给封闭内网口 `eth0` 错误配置了默认网关，因其路由优先级高于 Wi-Fi 抢走了外网默认路由（可通过 `ip route get 8.8.8.8` 验证，删去 `eth0` 的默认网关即可恢复）；第二，`192.168.124.50/24` 的前 24 位网络号为 `192.168.124`，与主控板的 `192.168.123.0/24` 不在同一子网，二层交换机无法直达，应将夹爪板 IP 改为 `192.168.123.x/24`。
3. **连接实验室机器人时 SSH 突然报错 `REMOTE HOST IDENTIFICATION HAS CHANGED!`，或者配好了公钥却依然每次提示输入密码，分别应如何规范排查？**
   - **参考答案**：前者说明目标 IP 返回的主机公钥与本地 `~/.ssh/known_hosts` 记录不符，必须先向团队核实机器人是否重刷了系统或发生了静态 IP 冲突，确认无中间人劫持风险后再用 `ssh-keygen -R <IP>` 更新指纹；后者常见于远端文件权限过宽被 `sshd` 拒绝，应检查远端 `$HOME` 不允许组/其他人写、`~/.ssh` 为 `700`、`~/.ssh/authorized_keys` 为 `600`，并用 `ssh -vvv` 查看握手详情。
4. **在没有外网的地下车库测试双板卡（x86 运控板 + Orin 视觉板）机器人时，ROS 2 控制节点频繁报 `Lookup would require extrapolation into the future`，原因是什么？如何用 `chrony` 彻底解决？**
   - **参考答案**：原因是断网环境下两块板卡无法访问互联网 NTP 服务器，各自晶振漂移导致 Orin 视觉板系统时间快于运控板，图像消息时间戳超前于运控板当前的 TF2 坐标缓存。应在运控板 `chrony.conf` 配置 `allow <机载网段>` 与 `local stratum 10` 开启离线主时钟模式，并在 Orin 板上配置 `server <运控板IP> iburst minpoll 2 maxpoll 4` 高频同步至主控板。

---

## 参考与来源

- [iproute2 Official Documentation & Man Pages (`ip(8)`, `ss(8)`)](https://man7.org/linux/man-pages/man8/ip.8.html)
- [OpenSSH Manual Pages — `ssh(1)`, `ssh_config(5)` (`ProxyJump`, `LocalForward`)](https://www.openssh.com/manual.html)
- [Netplan Reference Documentation — Ubuntu Static Networking](https://netplan.readthedocs.io/en/stable/)
- [chrony Official Documentation — `chrony.conf(5)` Isolated LAN Time Synchronization](https://chrony-project.org/doc/latest/chrony.conf.html)
- [nftables Wiki & Netfilter Architecture](https://wiki.nftables.org/)
