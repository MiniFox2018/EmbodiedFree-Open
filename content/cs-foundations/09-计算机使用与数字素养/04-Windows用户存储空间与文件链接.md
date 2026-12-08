# 04 · Windows 用户、存储空间与文件链接

> **学习目标**：从零建立操作系统多用户隔离边界、UAC 最小权限提权与 SID 身份主键的心智模型；查清中文/空格用户名引发底层编译工具链报错的根因及补救方案，掌握 BitLocker 恢复密钥安全底线；打通 Windows 盘符森林与 POSIX 单根挂载树的跨平台路径差异；学会按“先测量、后清理”原则治理 C 盘空间并迁移 HuggingFace/`pip`/`conda` 等百 GB 级开发缓存；彻底辨析快捷方式（`.lnk`）、符号链接（Symlink）、目录联接（Junction）与硬链接（Hard Link）的内核机制，并用 Python 实现机器人数据集的零拷贝软硬链接编排。

> **前置建议**：建议先阅读[电脑、文件与显示基础](./01-电脑文件与显示基础.md)，熟悉磁盘分区、文件树、绝对路径/相对路径以及显示文件扩展名的基本操作。

---

## 1. 为什么“用户”不是头像和昵称，而是操作系统的安全隔离墙？

许多初学者以为电脑开机界面的“用户（User）”只是一张壁纸、一个头像和桌面图标的个人收藏夹。如果一家人或实验室几位同学共用一台工作站，大家图省事全用同一个账号登录，结果往往是一场灾难：A 同学升级了全局环境变量导致 B 同学的机械臂仿真环境瘫痪，或者误删了别人放在桌面的实验标定表。

在现代操作系统（无论是 Windows、macOS 还是 Linux）中，**“用户”首先是内核级的安全、权限与数据隔离边界**。

### 1.1 “精装单身公寓”心智模型：一个用户账号到底绑定了什么？

你可以把整台计算机想象成一栋管理森严的**科研人才公寓大楼**。操作系统是物业总控中心，而每创建一个独立用户，物业就会为他分配一间带独立门禁的套房——在 Windows 中默认位于 `C:\Users\<用户名>\`（环境变量记作 `%USERPROFILE%`），在 Linux 中位于 `/home/<用户名>/`（环境变量记作 `$HOME`）。这间套房一次性绑定了六大私有资产：

- **私有用户配置目录（User Profile）**：包含桌面（`Desktop`）、下载（`Downloads`）、文档（`Documents`）以及隐藏的应用数据仓（`AppData`），默认对其他普通租户闭门谢客。
- **文件所有权与访问控制列表（ACL）**：你创建的每一个文件都盖有你的身份戳，操作系统据此判定谁能读、谁能改、谁能执行。
- **专属注册表配置单元（`HKEY_CURRENT_USER`）**：软件界面偏好、文件默认打开方式、用户级 `PATH` 环境变量都存在各自房间内，互不污染。
- **凭据保险柜与加密密钥**：浏览器保存的密码、SSH 私钥（`~/.ssh`）、Wi-Fi 证书与系统凭据管理器均与当前用户身份强绑定。
- **进程运行身份**：你双击打开的每一个软件（如 VS Code、浏览器、Python 脚本），都会继承你的用户身份在后台运行，它能碰哪些文件完全受限于你的权限边界。

因此，多人共用实验室工作站或家庭电脑的第一铁律是：**一人一账户，绝不共享同一个桌面与登录口令**。

### 1.2 标准权限、管理员组与 UAC 提权：拥有钥匙不等于一直敞开金库

很多用户疑惑：“明明我的 Windows 账号已经是‘管理员（Administrator）’了，为什么装软件或改系统目录时还会弹窗黑屏问我‘你要允许此应用对你的设备进行更改吗’？甚至运行某些命令还会提示权限不足？”

这正是现代 Windows 引入 **UAC（User Account Control，用户账户控制）** 的精妙安全设计——它严格拆开了**“你的账户属于管理员组”**与**“当前双击打开的进程正以高权限运行”**这两件事（与 Linux 中平时用普通用户操作、关键时刻敲 `sudo` 临时提权完全异曲同工）：

```text
           [登录属于 Administrators 组的个人账户]
                             │
           操作系统发放“双令牌 (Split Token)”
              ┌──────────────┴──────────────┐
              ▼                             ▼
   [日常默认：标准权限令牌]        [按需唤醒：完整管理员令牌]
   浏览网页 / 写代码 / 看文档       右键“以管理员身份运行”或触发安装器
   即使中了普通木马也改不动系统盘     弹出 UAC 安全桌面确认后才放行高危操作
```

理解这套机制后，请牢记两条工程底线：

1. **绝不长期启用系统内置的最高权限 `Administrator` 裸账户作为日常账号**，也不要为了嫌烦把 UAC 滑块拉到最低彻底关闭——那相当于拆掉了整栋大楼的所有防火门，随便点开一个带毒脚本就能静默接管你的内核驱动。
2. **开发工具按最小权限运行**：日常写 Python 代码、阅读文档一律在普通终端中进行；只有需要安装底层硬件驱动、修改系统级网络规则或在旧版环境下创建特殊系统链接时，才显式开启管理员终端。

### 1.3 SID（安全标识符）：系统底层真正认的“身份证号”

如果你在 Windows 设置里把账户显示名称从 `OldName` 改成了 `NewName`，为什么权限没有乱？反过来，如果你把名为 `lab_user` 的账户彻底删掉，再新建一个一模一样叫 `lab_user` 的新账户，为什么去打开旧账户留下的加密或受限文件夹时，系统依然冷酷地拒绝访问？

因为操作系统内核在记录文件权限（ACL）时，**根本不认人类看的“用户名字符串”，而是认一串全球唯一、不可复用的数字主键——SID（Security Identifier，安全标识符）**（对应 Linux 中的数字 `UID`）：

```text
S-1-5-21-3623811015-3361044348-30300820-1001
│ │ │ └───────────────────────────────┘ └──┘
│ │ │          本机/域唯一随机标识       相对标识符 RID (1001 代表第 1 个自建用户)
│ │ └─ 颁发机构 (5 = NT Authority)
│ └─── 版本号 (1)
└───── 固定前缀 (Security ID)
```

在 PowerShell 或 CMD 中输入 `whoami /user`，你就能亲眼看到自己的 SID。这彻底解释了三个常见现象：

- **修改“账户显示名称”只是换了一张胸牌贴纸**，底层 SID 分毫未变，权限自然一切照旧；
- **删号重建同名用户，系统会分配全新的末尾编号（如 `1002`）**，在内核眼里这是彻头彻尾的陌生人；
- **移动硬盘插到另一台电脑，属性安全页里出现一长串 `S-1-5-21-...` 未知账户**，正是因为当前这台电脑的用户花名册里查不到原电脑的那个 SID。

---

## 2. 用户目录的三大工程暗礁：中文空格路径、强行改名与全盘加密

新买回来的笔记本电脑（参见[新电脑验机与初始化](./08-新电脑验机与初始化.md)），第一次开机引导时的几个随手输入，往往会在半年后你学到 C++ 编译、CUDA 加速或机器人仿真时引爆成连环报错。

### 2.1 为什么中文或带空格的用户名常让底层编译工具链崩溃？

许多同学在首次开机联网登录微软账号时，直接填入了中文姓名（生成 `C:\Users\张伟\`）或带空格的拼音（生成 `C:\Users\Zhang Wei\`；有时微软在线账户还会自动截取邮箱前 5 个字母生成奇怪的缩写目录）。日常用 Word、微信毫无察觉，可一旦开始跑 `pip install` 编译 C++/CUDA 扩展、`cmake`、`ninja` 或 ROS 构建脚本，终端立刻刷出满屏红色天书。

这不是某个软件矫情，而是计算机历史留下的两道底层裂痕：

1. **命令行参数分词劈裂（Space Tokenization）**：在 Shell 与大量传统 Makefile / 批处理脚本中，**空格天然是区分不同参数的分隔符**。如果某个底层构建脚本拼接路径时漏写了双引号，写出 `g++ C:\Users\Zhang Wei\main.cpp`，编译器就会把它当成两个独立文件 `C:\Users\Zhang` 和 `Wei\main.cpp`，当场报 `No such file or directory`！
2. **跨平台字符编码错位（Encoding Mismatch）**：如下一章[字符编码与乱码](./05-字符编码与乱码.md)将深入剖析的，Windows 中文版传统命令行与底层窄字符 C 接口默认使用本地代码页（GBK），而现代跨平台编译工具（CMake、LLVM、Python 构建后端、NVIDIA `nvcc`）大多按 UTF-8 解析路径。当编译器需要去 `%TEMP%`（默认位于 `C:\Users\张伟\AppData\Local\Temp`）读写中间汇编文件时，“张伟”两个字在 GBK 与 UTF-8 交界处瞬间变成乱码字节，导致构建莫名失败。

**已经踩坑了怎么办？切忌冲动重装系统，按以下三档无损补救：**

- **第一招（立竿见影，解决 90% 项目报错）**：所有代码仓库、Python 虚拟环境与数据集**一律不要放在桌面或用户目录下**！直接在磁盘根目录新建纯英文、无空格、仅含字母数字下划线的工程目录，如 `D:\ws\robot_arm` 或 `C:\dev\lerobot`。
- **第二招（化解临时目录编译崩溃）**：若安装需要现场编译 CUDA/C++ 源码的包时仍在 `%TEMP%` 处报乱码，可新建 `D:\temp` 并在系统“环境变量”中将当前用户的 `TEMP` 与 `TMP` 指向 `D:\temp`。
- **第三招（治本方案：正规新建英文账户）**：在 Windows 设置中新建一个纯英文无空格的本地管理员账户（如 `robotdev`），把个人资料平顺迁过去，彻底告别历史包袱。

### 2.2 为什么严禁手动强改 `C:\Users\<用户名>` 文件夹名？

看到 `C:\Users\张伟` 不顺眼，网上有些野路子教程会教你：“进安全模式强行把文件夹改名叫 `C:\Users\zhangwei`，再去注册表 `ProfileList` 改一下路径”。**请把这种做法列入绝对黑名单！**

当你使用电脑一段时间后，成百上千条软件配置、`pip` 可执行脚本头（`.exe` 包装器内硬编码了 Python 解释器绝对路径）、VS Code 插件索引、Docker/WSL 注册表项都已经把旧路径焊死在各自的文件里。强行改目录名会导致开始菜单打不开、软件集体失忆、包管理器全面瘫痪，且极难回滚。

正确的认知与迁移契约如下：

- **区分三个完全独立的名字**：**账户显示名**（锁屏界面看到的昵称）、**登录凭据名**（微软邮箱或本地账号名）与 **用户配置目录名**（`C:\Users\` 下初次落地时锁死的物理文件夹名）。只想换个好看的称呼，改显示名即可，无需动物理目录。
- **确需更换物理目录名的唯一稳妥路径**：新建目标纯英文管理员用户 → 登录新用户初始化环境 → 将旧用户的数据分批复制过来并逐一验证核心软件 → 保留旧用户观察一周确认无遗漏后，再通过系统设置正式移除旧账户。
- **警惕 OneDrive 静默接管“已知文件夹”**：登录 Microsoft 在线账户时，若一路默认勾选“备份文件夹”，你的桌面路径会从 `C:\Users\Alice\Desktop` 悄然变成 `C:\Users\Alice\OneDrive\Desktop`。一旦你在桌面放了几十 GB 的机器人实验录像，不仅瞬间撑爆免费云盘导致同步卡死，关闭同步时若操作不当还会出现“桌面文件一夜消失（实则留在了 OneDrive 目录里）”的惊魂时刻。因此，大型工程文件永远放在独立的开发目录（如 `D:\ws\`），绝不放桌面！

### 2.3 设备加密（BitLocker）与恢复密钥底线：防外贼更要防锁死自己

现代轻薄本与工作站普遍默认开启了 **Windows 设备加密 / BitLocker**（macOS 对应 FileVault，Linux 对应 LUKS）。它的物理意义非常硬核：硬盘上的每一个扇区都经过高强度对称密码加密，密钥受主板上 **TPM（受信任平台模块）安全芯片**保护。万一笔记本在出差或比赛途中遗失，哪怕拾获者把固态硬盘拆下来插到别的电脑上读取，看到的也只是一团毫无规律的随机密文，有效守护商业机密与未发表的实验数据。

但加密是一把双刃剑——**它保护数据的同时，也把“保管恢复钥匙”的绝对责任交给了你**。当遇到主板维修更换、BIOS 固件升级、调整安全启动（Secure Boot）以安装 Ubuntu 双系统等硬件环境变动时，TPM 芯片察觉启动链变化会立即锁死自动解锁，黑屏蓝底要求你输入 **48 位数字的 BitLocker 恢复密钥（Recovery Key）**。

> **生铁律**：如果没有这串 48 位恢复密钥，神仙也无法从加密盘里救回哪怕 1 字节数据！现在就打开系统设置搜索“设备加密”或“管理 BitLocker”，确认恢复密钥至少拥有**两份独立异地备份**（例如：一份存于微软账号云端/学校企业托管后台，另一份导出打印纸质存档或存入手机密码管理器）。**绝不能把唯一的恢复密钥文本保存在那块正被加密的硬盘里！**

---

## 3. 盘符森林 vs POSIX 单根大树：跨平台路径模型打通

做机器人与具身智能开发，你注定要在两种操作系统之间无缝切换：日常在 Windows / macOS 笔记本上写代码、看仿真文档，转身通过终端连上四足机器人背上的 Ubuntu Linux 机载电脑跑节点。初学者跨系统最容易晕头转向的，就是**文件路径长相截然不同**。

### 3.1 多根森林（Windows）与单根倒置树（Linux / macOS）

从空间几何结构上看，Windows 与遵循 **POSIX 标准**的 Unix 家族（Linux、macOS）采用了两种截然不同的地图测绘法：

```text
【Windows：多根盘符森林（每块分区各立山头，反斜杠 \ 分隔）】
  C:\                          D:\
  ├── Windows\                 ├── ws\
  ├── Program Files\           │   └── robot_arm\
  └── Users\                   └── datasets\
      └── alice\                   └── aloha_raw\

【Linux / macOS (POSIX)：单根倒置大树（全宇宙唯有一个根 /，正斜杠 / 分隔）】
  / (根目录 Root)
  ├── home/
  │   └── alice/               <-- 普通用户家目录 (~)
  ├── dev/                     <-- 硬件设备抽象成文件（如激光雷达串口 /dev/ttyUSB0）
  └── mnt/
      └── nvme_data/           <-- 第二块 2TB 固态硬盘不叫 D:，而是“嫁接(挂载)”在某个目录枝干下！
          └── aloha_raw/
```

对照这张图，三大核心差异一通百通：

| 对比维度 | Windows 路径体系 | Linux / macOS (POSIX) 路径体系 | 跨平台工程注意事项 |
| :--- | :--- | :--- | :--- |
| **根节点与新硬盘接入** | 按分区分配 `C:\`、`D:\`、`E:\` 多个并列盘符根 | 全局只有一个根 `/`；新硬盘通过**挂载（Mount）**绑定到 `/mnt/data` 等任意目录上 | 在 Linux 里找第二块硬盘别找 `D:`，用 `df -h` 或 `lsblk` 查看挂载点 |
| **目录分隔符** | 传统使用反斜杠 `\`（现代 Windows API 大多也兼容 `/`） | 统一使用正斜杠 `/` | 字符串中 `\` 是转义符（`"\new"` 会变成换行+`ew`），Python 硬写 Windows 路径需加 `r"C:\new"` |
| **文件名大小写敏感性** | 默认**保留大小写但不区分**（`Config.yaml` 与 `config.yaml` 视为同一文件） | Linux（`ext4`）**严格区分大小写**（`Config.yaml` 与 `config.yaml` 是两个独立文件！） | 在 Windows 上写 `import MyRobot` 碰巧能跑通，传到机载 Ubuntu 立刻报 `ModuleNotFoundError`！ |

### 3.2 WSL2 跨界桥梁与 `pathlib` 黄金标准

在 Windows 11 上借助 **WSL2（适用于 Linux 的 Windows 子系统）** 学习 Linux 和 ROS 2 时，Windows 的 `C:\Users\alice` 会自动映射挂载在 WSL2 内部的 `/mnt/c/Users/alice` 下。这里藏着一个极关键的性能边界：

- WSL2 内部原生路径（如 `/home/alice/ws`）运行在高速虚拟 `ext4` 文件系统上；而访问 `/mnt/c/...` 需要跨越虚拟机 9P 文件协议桥接。**如果在 `/mnt/c/` 下解压包含十万张小图片的机器人数据集或编译大型 C++ 工程，速度会比放在 `/home/alice/` 原生目录慢 5～20 倍！** 因此，WSL2 的代码与热数据请一律放在 Linux 家目录内。
- 在编写 Python 代码处理路径时，初学者若直接手写 `"C:\new_robot\trajectory.csv"`，反斜杠 `\n` 和 `\t` 会被解释器静默转义成“换行符”与“制表符”，导致打开文件莫名失败！现代工程一律使用标准库 `pathlib`，直接用正斜杠运算符 `/` 优雅拼接路径对象：

```python
from pathlib import PurePosixPath, PureWindowsPath

# 反面教材：普通双引号字符串中的 \n 与 \t 被当成“换行”与“制表符”！
broken_win_path = "C:\new_robot\trajectory.csv"
print("转义受损字符数:", len(broken_win_path), "| 包含换行符:", "\n" in broken_win_path)

# 正面标准：使用 pathlib（实际读写文件时直接导入 Path 即可自动识别当前系统）
win_cfg = PureWindowsPath("D:/ws") / "robot_arm" / "config.yaml"
linux_cfg = PurePosixPath("/home/ubuntu/ws") / "robot_arm" / "config.yaml"
print("Windows 原生表示:", win_cfg)
print("统一转 POSIX 格式:", win_cfg.as_posix())
print("Linux   原生表示:", linux_cfg)
```

输出结果清晰展示了字符串转义暗雷与 `pathlib` 的跨平台归一化能力：

```text
转义受损字符数: 25 | 包含换行符: True
Windows 原生表示: D:\ws\robot_arm\config.yaml
统一转 POSIX 格式: D:/ws/robot_arm/config.yaml
Linux   原生表示: /home/ubuntu/ws/robot_arm/config.yaml
```

---

## 4. C 盘为什么总是“自己悄悄变红”？测量先行与 AI 缓存大迁移

“我明明把软件和游戏都装在了 D 盘，为什么 C 盘还是每个月少十几 GB，最后只剩几百 MB 爆红卡死？”——这是跨专业进入人工智能与机器人领域后，几乎人手踩过一次的痛点。

### 4.1 揪出隐形空间吞噬者：系统底座与 AI 四大缓存巨兽

C 盘之所以在你不往桌面放电影的情况下悄悄膨胀，主要来自两股力量：**操作系统底层运行刚需**与**现代开发工具默认塞进 `%USERPROFILE%` 的隐形缓存**：

1. **系统级底座文件（切忌盲目手工硬删！）**：
   - **页面文件 `C:\pagefile.sys`（虚拟内存）**：当运行内存（RAM）吃紧或大型仿真软件申请内存提交承诺（Commit Charge）时，系统将暂时不活跃的内存页换出到磁盘。哪怕你装了 64 GB 内存，许多图形驱动、CUDA 工具与崩溃转储仍依赖页面文件存在，**千万不要为了省十几 GB 空间去强行完全禁用虚拟内存**，否则极易引发程序无预警闪退（Out of Memory）。
   - **休眠文件 `C:\hiberfil.sys`**：支撑系统“休眠（Hibernate）”与“快速启动”状态冻结，体积通常占物理内存的 40% 左右。仅当你明确不需要休眠功能且空间极度告急时，才通过管理员命令 `powercfg /h off` 规范关闭，绝不可强行粉碎文件。
   - **组件存储 `C:\Windows\WinSxS`**：存放系统更新与运行库多版本硬链接（注意资源管理器统计它的体积常有“硬链接重复计数虚高”），手工乱删会直接导致系统无法开机。
2. **AI、容器与机器人开发的“四大缓存巨兽”（真正的清理与搬家主力！）**：
   - **HuggingFace / PyTorch 模型权重缓存**：当你运行一行代码下载视觉-语言-动作大模型（如 7B 参数量的 OpenVLA 约占 15 GB），默认静默下载到 `C:\Users\<你>\.cache\huggingface\hub` 与 `.cache\torch`！试跑三四个底座模型，60 GB 瞬间蒸发。
   - **`pip` 与 `conda` 包缓存**：每次 `pip install torch` 下载的数 GB 安装包（`.whl`），装完后默认留在 `AppData\Local\pip\Cache` 里备查；Anaconda / Miniconda 的历史包与多套虚拟环境默认也在用户目录下，动辄占用 30～80 GB。
   - **WSL2 与 Docker Desktop 虚拟磁盘（`ext4.vhdx`）**：WSL2 和 Docker 在 `AppData\Local\` 下维护着动态扩容的虚拟硬盘文件，你在容器里删了镜像，`.vhdx` 文件有时并不会自动把闲置块归还给宿主机 Windows。
   - **国民聊天软件与浏览器缓存**：微信/企业微信长期积累的群聊视频图片默认存于 `Documents\WeChat Files`，常在不知不觉中突破 50 GB。

### 4.2 第一性排障铁律：先用树图“找最大的”，按安全梯度清理

面对空间报警，工程师的第一性原则永远是：**不测量，不删除（Measure Twice, Cut Once）**。不要安装来路不明的“一键强力注册表清理大师”，按以下两步科学排障：

第一步：**用可视化空间树图（Treemap）一眼定位百 GB 元凶**。打开 Windows 自带“设置 → 系统 → 存储”，或使用开源口碑工具 **WizTree**（直接扫描 NTFS 主文件表 MFT，几秒钟即可将全盘目录按面积大小画成矩形色块图），谁占了 80 GB 一眼便知。

第二步：**严格按从安全到审慎的八级顺序释放空间**：

1. 清空回收站，并用系统“存储 → 临时文件”安全勾选清理过期更新缓存与临时安装包；
2. 梳理 `Downloads` 下载目录，归档或删除早已装完的大型镜像包（`.iso`、`.exe`、`.zip`）；
3. 使用包管理器自带官方命令清缓存：`python -m pip cache purge`、`conda clean --all`、`docker system prune`；
4. 在聊天软件自带设置中迁移存储位置或清理过期群视频缓存；
5. 通过系统“已安装的应用”正规卸载不再使用的庞大软件（切勿直接把 `Program Files` 里的文件夹拖进回收站）；
6. 将大型 AI 模型缓存与数据集正规迁移至大容量数据盘（见 4.3 节）；
7. 使用“已知文件夹属性 → 位置 → 移动”正式迁移 `Downloads` / `Documents`（迁移前务必确认 OneDrive 是否正接管该目录、目标盘是否为固定内置硬盘而非随时拔插的移动 U 盘，并提前做好备份）；
8. 最后才在充分评估的前提下调整虚拟内存所在盘符或压缩 WSL2 虚拟磁盘。

### 4.3 手把手实战：三步把 AI 模型与包缓存彻底迁出 C 盘

与其等 C 盘满了反复救火，不如在新工作站配环境的第一天，就通过**环境变量与官方配置文件**告诉开发工具：“请把大块头缓存存去宽敞的 `D:\ai_cache`！”

在 PowerShell 中创建目标目录并永久写入当前用户的环境变量（Linux/macOS 用户则将对应的 `export HF_HOME="/mnt/data/hf_cache"` 写入 `~/.bashrc` 或 `~/.zshrc`）：

```bash
# 在 Windows PowerShell 中执行，永久重定向三大开发缓存目录（重新打开终端生效）
mkdir D:\ai_cache\huggingface, D:\ai_cache\torch, D:\ai_cache\pip

[Environment]::SetEnvironmentVariable("HF_HOME", "D:\ai_cache\huggingface", "User")
[Environment]::SetEnvironmentVariable("TORCH_HOME", "D:\ai_cache\torch", "User")
[Environment]::SetEnvironmentVariable("PIP_CACHE_DIR", "D:\ai_cache\pip", "User")
```

若使用 Conda / Miniforge 管理虚拟环境，只需编辑家目录下的 `.condarc` 纯文本配置文件，指定新环境与包缓存优先落入 D 盘：

```yaml
# ~/.condarc 配置文件示例：将几十 GB 的虚拟环境与包缓存迁往数据盘
envs_dirs:
  - D:\ai_cache\conda\envs
pkgs_dirs:
  - D:\ai_cache\conda\pkgs
```

此外，如果你在 WSL2 或 Docker Desktop 中删除了数十 GB 的旧容器镜像与训练日志，却发现 C 盘上的虚拟磁盘文件 `ext4.vhdx` 体积丝毫未减——这是因为动态虚拟磁盘“只自动膨胀、不自动缩容”。只需先在 PowerShell 执行 `wsl --shutdown` 彻底关闭子系统，再调用系统自带的 `diskpart` 工具对 `.vhdx` 执行虚拟磁盘压缩，就能把闲置的几十 GB 空间瞬间归还给 C 盘：

```text
:: 在管理员 CMD / PowerShell 中启动 diskpart 回收 WSL2 虚拟磁盘闲置空间
wsl --shutdown
diskpart
SELECT VDISK FILE="C:\Users\<你的用户名>\AppData\Local\Packages\<Ubuntu包名>\LocalState\ext4.vhdx"
ATTACH VDISK READONLY
COMPACT VDISK
DETACH VDISK
EXIT
```

### 4.4 附注：为什么系统界面“魔改技巧”总是随更新失效？

很多教程热衷于用修改隐藏注册表键值或注入第三方资源管理器补丁的方式，强行改回经典右键菜单、修改任务栏布局或屏蔽特定按键。在工程治理视角下，这类未公开契约属于**高脆弱度的版本耦合技巧**：Windows 每逢年度功能更新，内部外壳组件（Explorer）重构便可能让旧注册表键失效，甚至引发桌面反复闪屏重启。长期稳健的做法是：**优先使用系统公开开关 → 确需定制则选用开源活跃且支持一键回滚的工具 → 动注册表前必先右键“导出（`.reg`）”留存备份并记录变更日志**。

---

## 5. 快捷方式、符号链接与硬链接：三层完全不同的“分身术”

当某个旧软件死死咬定要去 `C:\Users\alice\old_data` 读文件，或者你想让 5 个机器人训练实验同时读取同一份 300 GB 的原始数据集而不想复制 5 份时，“文件链接（File Links）”就是你的空间折叠武器。但许多初学者把“桌面快捷方式”、“软链接”和“硬链接”混成一团，导致写 Python 脚本读取时频频报错。

### 5.1 跨学科心智模型：便利贴 vs 空间传送门 vs 同一座金库的两扇门

要彻底看穿它们的本质，必须先知道文件系统在磁盘底层是如何存文件的：**操作系统把“人类可读的目录文件名”与“磁盘上真正存放字节数据的档案实体（Linux 称为 Inode 索引节点，Windows NTFS 称为 MFT 主文件表记录）”是分开存放的！**

基于这一物理事实，三种“分身术”恰好对应现实世界里三种截然不同的空间结构：

```text
1. 桌面快捷方式 (.lnk) —— 贴在桌上的“纸质便利贴”（仅外壳界面认识，程序直读会碰壁）
   [shortcut.lnk 普通小文件] ──(资源管理器双击跳转)──▶ [D:\lake\ep01.mp4]
   (注：Python open("shortcut.lnk") 打开的是这张纸条本身的二进制乱码，读不到视频！)

2. 符号链接 / 软链接 (Symlink) —— 内核级“空间传送门”（独立入口，存目标路径文本）
   [exp1/ep01.mp4 (Symlink)] ══(OS 内核自动穿透寻址)══▶ [D:\lake\ep01.mp4] ──▶ (数据金库 #8848)
   (注：若把 D:\lake\ep01.mp4 删掉，传送门对面变成虚空，沦为“悬空链接 Dangling Link”！)

3. 硬链接 (Hard Link) —— 通往同一座数据金库的“两扇平等铁门”（无主次之分，共享引用计数）
   [raw/ep01.mp4  目录门牌 A] ───┐
                                 ├──▶ (同一座底层数据金库 Inode/MFT #8848 | 引用计数 nlink = 2)
   [exp1/ep01.mp4 目录门牌 B] ───┘
   (注：拆掉门牌 A，nlink 减为 1，金库毫发无损，从门牌 B 照常读写！只有 nlink 归 0 才释放磁盘！)
```

再加上 Windows 独有的**目录联接（Directory Junction）**，我们用一张全景对比表锁定四者的精确工程边界：

| 特性维度 | 快捷方式 (`.lnk`) | 符号链接 / 软链接 (Symlink) | 目录联接 (Junction，仅 Windows) | 硬链接 (Hard Link) |
| :--- | :--- | :--- | :--- | :--- |
| **工作层级** | 桌面图形外壳层普通文件 | 文件系统内核重解析层 | NTFS 文件系统目录重解析点 | 文件系统底层数据索引层 |
| **对 Python/C++ 透明？** | **不透明**（读到 `.lnk` 自身） | **完全透明**（自动穿透读写目标） | **完全透明** | **完全透明**（本来就是真身） |
| **能否跨盘符 / 跨分区？** | 可以（甚至可指网络路径） | **可以**（如 `C:` 指向 `D:`） | 可以跨本地盘符（不可指远程网络） | **不可以！** 必须在同一文件系统卷内 |
| **支持文件还是目录？** | 皆可 | 文件与目录皆可 | **仅限目录** | **仅限文件**（禁止目录硬链接以防死循环环路） |
| **删除原路径后的后果** | 双击弹窗提示找不到目标 | 变成**悬空死链（Dangling）** | 变成无效目录入口 | **另一硬链接完全不受影响，数据仍在！** |
| **Windows 创建权限** | 任意用户右键创建 | 需开启“开发者模式”或管理员权限 | **普通用户权限即可直接创建** | 普通用户对自有文件可直接创建 |

> **为什么推荐 Windows 开发者立刻开启“开发者模式（Developer Mode）”？** 早期 Windows 为了安全，限制只有管理员才能创建符号链接（导致 Git 克隆含软链接的 Linux 机器人仓库，或 HuggingFace `huggingface_hub` 下载模型构建快照软链接时报错退回慢速复制）。只需在“设置 → 系统 → 开发者选项”中打开**开发人员模式**开关，普通权限下的 Python、Git 与终端就能丝滑创建符号链接了！

### 5.2 命令行创建与安全拆除实操（切勿拆错承重墙！）

在 Linux / macOS 终端中，统一使用 `ln` 命令（记忆口诀：**不加 `-s` 默认建硬链接，加上 `-s` 建软链接 Symbolic Link**，顺序一律是 `目标真身在前，新建链接名在后`）：

```bash
# Linux / macOS：为原始录像建立符号链接（软链接）与硬链接
ln -s /mnt/nvme_data/aloha_raw/ep01.mp4 ./exp_symlink_ep01.mp4
ln    /mnt/nvme_data/aloha_raw/ep01.mp4 ./exp_hardlink_ep01.mp4

# 用 ls -li 查看第一列 Inode 编号与第三列硬链接计数，以及软链接的 -> 箭头指向
ls -li ./exp_*
```

在 Windows CMD 中则使用内置的 `mklink` 命令（注意它的参数顺序恰好相反：**新建链接名在前，目标真身在后**）：

```text
:: Windows CMD 命令示例（若在 PowerShell 中调用需写 cmd /c mklink ...）
mklink       C:\ws\exp1\config.yaml  D:\shared\base_config.yaml    :: 创建文件符号链接
mklink /D    C:\ws\exp1\dataset      D:\lake\aloha_raw             :: 创建目录符号链接 (/D)
mklink /J    C:\Users\alice\.cache   D:\ai_cache\dot_cache         :: 创建目录联接 (/J，搬迁大缓存目录极稳！)
mklink /H    D:\ws\exp1\ep01.mp4     D:\lake\ep01.mp4              :: 在同一 D 盘内创建文件硬链接 (/H)
```

**拆除目录链接时的救命铁律**：当你不再需要某个指向百 GB 数据集的目录软链接 `dataset_link` 时：

- 在 Windows 资源管理器中直接选中该带小箭头的链接文件夹按 `Delete`，或在终端对链接名本身执行 `rmdir dataset_link`（Linux 下执行 `unlink dataset_link` 或**末尾不带斜杠**的 `rm dataset_link`），只会安全拆掉“传送门”本身，真身目录安然无恙；
- **千万警惕在 Linux 下手滑敲出 `rm -rf dataset_link/`（末尾多加了一个斜杠 `/`）**！末尾的 `/` 会强制操作系统先穿过传送门进入目标目录内部，再递归清空里面的所有真实数据集文件！养成用 `unlink 链接名` 拆除软链接的肌肉记忆，能避免无数次删库惊魂。

### 5.3 进阶避坑：为什么跨机器与进 Docker 容器时首选“相对路径软链接”？

创建符号链接时，你可以往传送门里写**绝对路径**（如 `/home/alice/ws/raw_lake/ep01.mp4`），也可以写相对于链接自身所在目录的**相对路径**（如 `../raw_lake/ep01.mp4`）。在具身智能团队协作与 Docker 容器训练中，这两者的命运截然不同：

```text
宿主机目录结构： /home/alice/project/
                ├── raw_lake/ep01.mp4
                └── exp_01/data_link

当通过 docker run -v /home/alice/project:/workspace 挂载进容器后：
  ✗ 绝对软链接 (指向 /home/alice/project/raw_lake/ep01.mp4)
    --> 容器内根本不存在 /home/alice 目录！瞬间沦为悬空死链报错 FileNotFoundError！
  ✓ 相对软链接 (指向 ../raw_lake/ep01.mp4)
    --> 容器内沿 /workspace/exp_01/../raw_lake/ep01.mp4 相对寻址，丝滑命中目标！
```

只要源目录与链接位于同一个工程树内，**一律优先创建相对路径符号链接**——无论将来你把整个项目文件夹打包拷给队友、挪到另一块硬盘，还是挂载进 Docker 训练容器，所有传送门依然稳固可用。

---

## 6. 具身智能深度融合：百 GB 机器人多模态数据集的零拷贝编排

### 6.1 真实工程场景：为什么机器人学习离不开软硬链接？

在现代具身智能研发中——例如用 LeRobot 框架训练双臂精细操作的模仿学习策略（ACT / Diffusion Policy），或微调多模态视觉-语言-动作模型（OpenVLA / Pi0）——一套包含腕部双目相机、全局俯视相机 50 Hz 高清视频流与关节力矩轨迹的数据集，体积轻则 **200 GB**，大如 Open X-Embodiment 子集更是高达数 TB。

假设你的工作站配有一块 2 TB NVMe 固态硬盘，现在需要同时启动 6 组对比实验（对比不同视觉骨干网络、动作预测步长 Chunk Size 与数据增强组合），而且训练框架默认要求数据位于各自实验目录 `runs/exp_01/data` ～ `runs/exp_06/data` 下：

- **外行做法（物理复制 `cp -r`）**：6 组实验复制 6 份，需要 $200\,\text{GB} \times 6 = 1.2\,\text{TB}$ 冗余空间，光磁盘拷贝就要苦等半小时，固态硬盘寿命也被无意义擦写大量消耗。
- **具身工程师标准做法（只读数据湖 + 链接编排）**：将原始采集数据统一存放在只读权限的“数据湖（Data Lake）”目录，每个实验目录仅用 1 毫秒建立**符号链接**（跨盘也通用）或**硬链接快照**（同盘防误删原入口）。不仅磁盘额外占用接近 **0 字节**，连 HuggingFace `datasets` 与 `huggingface_hub` 缓存底层也是靠 `blobs/`（按内容哈希存唯一真身）+ `snapshots/`（全用符号链接拼装目录结构）这套完全相同的架构运转的！

### 6.2 Python 3 实战：跨平台路径体检与数据集软硬链接实验场

下面我们用纯 Python 3 标准库（`pathlib`、`os`、`shutil`、`tempfile`）编写一段**在 Windows（已开开发者模式）、macOS 和 Linux 上均可直接运行**的验证脚本。它一次性完成两项核心任务：① 自动审计工程路径是否潜藏令 C++/CUDA 工具链报错的空格与非 ASCII 字符；② 在临时沙箱中亲眼对比“物理复制”、“硬链接”与“相对路径符号链接”的底层对象身份（`st_ino`）、引用计数（`st_nlink`）以及原路径删除后的存活与悬空表现：

```python
import os
import shutil
import tempfile
from pathlib import Path


def check_toolchain_path_safety(path_str: str) -> str:
    """审计开发路径是否包含空格或非 ASCII 字符（防范 C++/CMake/NVCC 编译报错）。"""
    has_space = " " in path_str
    has_non_ascii = not path_str.isascii()
    if not has_space and not has_non_ascii:
        return "SAFE (纯 ASCII 且无空格)"
    issues = []
    if has_space:
        issues.append("含空格")
    if has_non_ascii:
        issues.append("含非ASCII字符")
    return "RISK (" + "、".join(issues) + ")"


print("=== 1. 开发路径工具链安全性自检 ===")
sample_paths = [
    r"C:\Users\张伟\ros2_ws",
    r"C:\Users\Zhang Wei\ws",
    "/opt/robot_ws/lerobot",
]
for sample in sample_paths:
    print(f"{sample:<26} -> {check_toolchain_path_safety(sample)}")

print("\n=== 2. 机器人数据集拷贝 vs 硬链接 vs 符号链接实验 ===")
with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    raw_video = root / "raw_lake" / "episode_001.mp4"
    raw_video.parent.mkdir()
    raw_video.write_bytes(b"RGBD_FRAME_DATA_" * 1024)  # 模拟 16384 字节原始多模态录像

    # 方案 A：物理复制（占用双倍磁盘块，产生全新的底层文件对象）
    copied_video = root / "exp_copy.mp4"
    shutil.copy2(raw_video, copied_video)

    # 方案 B：硬链接（共享同一底层 Inode/MFT 数据对象，引用计数 +1，零额外数据块）
    hard_video = root / "exp_hardlink.mp4"
    os.link(raw_video, hard_video)

    # 方案 C：符号链接/软链接（保存目标相对路径的透明传送门）
    sym_video = root / "exp_symlink.mp4"
    sym_video.symlink_to(Path("raw_lake") / "episode_001.mp4")

    raw_st = raw_video.stat()
    copy_st = copied_video.stat()
    hard_st = hard_video.stat()
    sym_target = Path(os.readlink(sym_video)).as_posix()

    print(f"物理拷贝共享同一底层对象: {raw_st.st_ino == copy_st.st_ino} | 原始引用计数: {raw_st.st_nlink}")
    print(f"硬链接共享同一底层对象  : {raw_st.st_ino == hard_st.st_ino}  | 硬链接引用计数: {hard_st.st_nlink}")
    print(f"符号链接记录的目标路径  : {sym_target} | 穿透读取字节数: {len(sym_video.read_bytes())}")

    # 模拟移走/误删原始路径入口：对比硬链接数据存活 vs 符号链接悬空 (Dangling)
    raw_video.unlink()
    is_dangling = sym_video.is_symlink() and not sym_video.exists()
    print(f"删原入口后 -> 硬链接仍可读: {hard_video.exists()} (计数={hard_video.stat().st_nlink}) | 软链接悬空: {is_dangling}")
```

运行这段脚本，终端将输出完全一致的实测结果：

```text
=== 1. 开发路径工具链安全性自检 ===
C:\Users\张伟\ros2_ws        -> RISK (含非ASCII字符)
C:\Users\Zhang Wei\ws      -> RISK (含空格)
/opt/robot_ws/lerobot      -> SAFE (纯 ASCII 且无空格)

=== 2. 机器人数据集拷贝 vs 硬链接 vs 符号链接实验 ===
物理拷贝共享同一底层对象: False | 原始引用计数: 2
硬链接共享同一底层对象  : True  | 硬链接引用计数: 2
符号链接记录的目标路径  : raw_lake/episode_001.mp4 | 穿透读取字节数: 16384
删原入口后 -> 硬链接仍可读: True (计数=1) | 软链接悬空: True
```

仔细品味最后三行输出：

- 建立硬链接后，原始文件与 `exp_hardlink.mp4` 的底层身份编号 `st_ino` 完全相等（`True`），且两者的引用计数 `st_nlink` 同步升为 `2`；哪怕删掉了 `raw_lake/episode_001.mp4` 这扇门，`exp_hardlink.mp4` 计数降回 `1`，里面的 16384 字节视频帧毫发无损！
- 而符号链接 `exp_symlink.mp4` 存的是相对路径字符串 `"raw_lake/episode_001.mp4"`；一旦原路径被删，`sym_video.is_symlink()` 仍为 `True`（传送门还在），但 `sym_video.exists()` 变成了 `False`（传送门对面空了）——这正是工程脚本排查**悬空死链（Dangling Symlink）**的标准写法！

---

## 7. 具身连接点：从本章通往机器人技术栈

本章建立的用户权限隔离、路径工程与链接机制，直接贯穿后续 Linux 机载运维、容器化与大模型训练全流程：

- **Windows 用户 SID / ACL 与软硬链接 → Linux 机载设备权限与 `udev` 符号链接**：在 [03 · 用户、权限与文件系统](../08-Linux系统与运维/03-用户-权限-文件系统.md) 中，你将看到 Linux 如何用完全相同的 Inode 硬链接/软链接管理动态库版本（`libmotor.so -> libmotor.so.1.2`），并用 `udev` 规则把每次插拔顺序随机变化的 `/dev/ttyUSB0` 自动软链接为固定别名 `/dev/tty_gripper`！
- **开发缓存与虚拟环境隔离 → Python 与大模型工程环境治理**：衔接 [06 · 模块、包、虚拟环境与依赖管理](../../python-core/06-Modules-and-Packages.md)、[08 · 文件读写、序列化与路径工程](../../python-core/08-File-Handling.md) 与 [02 · 模型获取与环境管理](../../llm-engineering/02-模型获取与环境管理.md)，彻底告别包装错位置与模型撑爆系统盘。
- **页面文件虚拟内存机制 → 机器人实时控制锁页内存**：在 [02 · 计算机体系结构与操作系统](../02-计算机体系结构与操作系统.md) 中，你将理解为什么桌面电脑靠 `pagefile.sys` 换页保容量，而 1 kHz 足式机器人实时控制循环必须调用 `mlockall` 禁止内存换出到磁盘以消灭毫秒级缺页抖动。
- **零拷贝数据集链接 → Docker 容器挂载与具身模仿学习训练**：衔接 [03 · 数据、网络与仓库](../07-容器化与Docker/03-数据-网络-仓库.md) 中的 Bind Mount 宿主目录映射（注意：若容器内软链接指向宿主机未挂载进容器的外部路径，容器内打开会报悬空找不到文件！），服务于 [09 · 模仿学习：ACT 与 Diffusion Policy](../../embodied-core/14-Visuomotor-Imitation-ACT-and-Diffusion.md) 与 [10 · VLA 具身基础模型：Pi0 与 OpenVLA](../../embodied-core/15-VLA-Foundation-Models-OpenVLA-Pi0-RTC.md)。

---

## 8. 常见误区

- **误把“账户属于管理员组”当成“所有程序都默认拥有管理员特权”**：在 UAC 机制下，日常双击启动的进程仅持标准权限令牌；需要修改系统级配置时必须显式提权。
- **在安全模式强行重命名 `C:\Users\<用户名>` 文件夹**：这会击穿注册表、`pip` 启动器与无数软件硬编码的绝对路径；遇到中文或空格用户名问题，应在独立纯英文路径（如 `D:\ws\`）下开展开发，或正规新建纯英文账户迁移。
- **看到 `pagefile.sys` 或 `hiberfil.sys` 占空间就强行粉碎或彻底禁用虚拟内存**：极易引发大型仿真与 CUDA 训练程序内存分配失败闪退；释放 C 盘应优先通过环境变量迁移 HuggingFace / `pip` / `conda` 缓存。
- **在桌面快捷方式 `.lnk` 上直接用 Python `open()` 读数据**：`.lnk` 只是给图形界面双击用的壳文件，代码读写跨目录共享文件必须使用符号链接（Symlink）或硬链接（Hard Link）。
- **对目录符号链接执行末尾带斜杠的 `rm -rf link_dir/`**：这会穿透符号链接清空目标目录内的真实数据；移除软链接自身应使用 `unlink link_dir`（Linux）或 `rmdir link_dir`（Windows）。

---

## 小结

- 操作系统“用户”是配置目录、文件 ACL 权限、环境变量与凭据的安全隔离边界；内核按唯一数字主键 **SID**（而非可变显示名）识别身份，并通过 **UAC** 实现日常最小权限运行；开启 BitLocker 设备加密后必须异地多副本备份 48 位恢复密钥。
- 跨平台开发需避开**含空格或非 ASCII 中文字符**的工作路径，理解 Windows 多根盘符森林（`\`、大小写不敏感）与 POSIX 单根挂载树（`/`、大小写严格敏感）的差异，在代码中统一使用 `pathlib.Path`。
- C 盘治理遵循**“先用空间树图定位大户，再按安全梯度清理”**原则，利用 `HF_HOME`、`PIP_CACHE_DIR` 与 `.condarc` 将数十至数百 GB 的模型与包缓存迁往数据盘。
- 快捷方式是仅外壳识别的 `.lnk` 文件；**符号链接**是存储目标路径、支持跨分区的内核透明传送门（目标删除则悬空）；**硬链接**是同一分区内共享同一底层 Inode/MFT 数据对象与引用计数的平等目录入口，两者结合可实现百 GB 机器人数据集的零拷贝实验编排。

---

## 练习与参考答案

1. **为什么删除名为 `robot` 的旧账户后再新建同名账户 `robot`，仍可能打不开旧账户留下的受限文件夹？为什么 `C:\Users\张伟\project` 路径常导致 C++/CUDA 编译报错？**
   - **参考答案**：系统权限（ACL）认底层唯一标识符 SID 而非用户名字符串，删号重建会生成全新的 SID，故被视为陌生账户。中文或带空格路径一方面会在漏加引号的构建脚本中被空格劈裂成多个错误参数，另一方面易在 Windows 本地代码页（GBK）与跨平台工具（UTF-8）之间引发临时文件路径乱码，工程代码应统一放在 `D:\ws\` 等纯英文无空格路径下。
2. **当 512 GB 系统盘剩余不足 10 GB 时，为什么不建议直接禁用 `pagefile.sys` 或手工删除 `WinSxS`，而应优先检查 `%USERPROFILE%\.cache` 与 `AppData`？**
   - **参考答案**：`pagefile.sys` 承担虚拟内存提交承诺，强行禁用易导致仿真与训练程序因内存不足直接崩溃；手工删 `WinSxS` 会破坏系统核心组件。而 `.cache\huggingface`、`AppData\Local\pip\Cache` 等开发缓存往往静默囤积了数十 GB 可再生或可无损迁移的模型权重与历史安装包，通过 `pip cache purge` 与配置 `HF_HOME` 即可安全腾出大量空间。
3. **现有一份位于 `D:\lake\aloha_ep01.hdf5` 的 50 GB 遥操作数据，你想在 `C:\exp\run1\` 下建立透明访问入口供 Python 脚本读取，应选快捷方式、硬链接还是符号链接？为什么？**
   - **参考答案**：必须选择**符号链接（Symlink）**。因为快捷方式（`.lnk`）对 Python `open()` / `h5py` 不透明；硬链接严格要求源与目标位于同一个文件系统分区内，无法跨越 `D:` 盘与 `C:` 盘；唯有符号链接既对底层读写完全透明，又支持跨盘符寻址。
4. **在 Python 中，对于一个指向已删除目标的悬空符号链接 `p = Path("broken_link")`，`p.exists()` 和 `p.is_symlink()` 分别返回什么？若把 `p` 换成硬链接，删掉原文件路径后结果又有何不同？**
   - **参考答案**：对悬空符号链接，`p.exists()` 默认穿透检查目标是否存在，故返回 `False`；而 `p.is_symlink()` 检查链接入口自身，返回 `True`（组合 `p.is_symlink() and not p.exists()` 即可精准检出死链）。若 `p` 是硬链接，它与原路径平等共享同一底层数据对象（`st_nlink = 2`），删掉原路径仅使引用计数减为 `1`，`p.exists()` 依然为 `True` 且全部数据完好可读。

---

## 参考与来源

- [Microsoft Learn — Access Control and Security Identifiers (SID)](https://learn.microsoft.com/en-us/windows-server/identity/ad-ds/manage/understand-security-identifiers)
- [Microsoft Learn — Hard Links and Junctions / Symbolic Links (NTFS)](https://learn.microsoft.com/en-us/windows/win32/fileio/hard-links-and-junctions)
- [Python 官方标准库文档 — `pathlib` 面向对象的文件系统路径](https://docs.python.org/3/library/pathlib.html)
- [Hugging Face Hub 官方文档 — 管理缓存目录 (`HF_HOME` 与符号链接机制)](https://huggingface.co/docs/huggingface_hub/guides/manage-cache)
- [Missing Semester 中文版（你缺失的那门计算机课）](https://www.criwits.top/missing) — 早期章节大纲参考来源（CC BY-NC-SA 4.0）
