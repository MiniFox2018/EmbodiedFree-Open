# 08 · 文件、目录、CSV、JSON 与二进制协议

> **学习目标**：从零掌握 Python 文件操作三要素、打开模式全景表与 `with open(..., encoding="utf-8")` 自动关闭机制，熟练运用流式逐行读取与防断电原子写入（`Path.replace`）；精通 `pathlib.Path` 跨平台路径管理、相对路径工作目录（CWD）陷阱与 `Path(__file__)` 锚定、`tell`/`seek` 游标及 `shutil`/`tempfile` 目录操作；掌握 `csv`、`json`（含训练数据 Schema 契约）、`pickle` 安全信任边界，以及 `bytes`/`bytearray` 与 `struct` 底层二进制协议封包解包。

> **前置建议**：建议先完成 [04 · 内置数据结构与常用容器](./04-Data-Structures.md)、[05 · 字符串、正则、文本与 Unicode](./05-Strings.md) 与 [06 · 模块、包、虚拟环境与依赖管理](./06-Modules-and-Packages.md)。

---

## 1. 跨越断电鸿沟：文件操作三问与打开模式全景

### 1.1 为什么需要文件？动笔前先答“三问”

在前七章中，我们创建的变量、列表、字典和类实例都住在计算机的**内存（RAM）**里。内存读写极快，却有一个致命弱点：**一旦程序运行结束或机器人意外断电，内存里的所有数据瞬间归零**。要想把标定好的关节零点、采集的遥操作轨迹或实验日志长久保存下来，就必须把数据写入磁盘或固态硬盘——这就是**文件（File）持久化**。

每次在 Python 中动手读写文件之前，请先在脑海里回答三个核心问题：

1. **路径在哪里？**（文件存放在哪个目录？相对谁定位？——现代 Python 首选 `pathlib.Path`。）
2. **文本还是二进制？**（存的是人类可读的 `str` 字符文本，还是硬件通信帧、图片、压缩包那样的原始 `bytes` 字节？）
3. **谁负责关闭句柄？**（打开文件会占用操作系统内核资源，用完谁来归还？——现代 Python 一律交给 `with` 语句自动兜底。）

### 1.2 内置函数 `open()` 与打开模式全景表

Python 使用内置函数 `open(file, mode="r", encoding=...)` 打开文件。其中 `mode` 字符串决定了你对文件的操作权限与数据形态，可由“主模式”与“修饰符”组合而成：

| 模式字符 | 含义与行为契约 | 文件不存在时 | 文件已存在时 | 典型具身工程场景 |
| :--- | :--- | :--- | :--- | :--- |
| **`"r"`** | 只读（默认主模式） | 报 `FileNotFoundError` | 从头正常读取 | 读取 URDF 模型或 JSON 配置文件 |
| **`"w"`** | 只写（**危险：打开瞬间清空原文件！**） | 自动新建文件 | **立即截断为 0 字节覆盖** | 生成全新汇总报表（重要文件慎直接用） |
| **`"a"`** | 追加写（游标始终锁定在文件末尾） | 自动新建文件 | 保留旧内容，在末尾续写 | 持续追加机器人运行状态日志 |
| **`"x"`** | 排他新建写（防误删保护锁） | 自动新建并写入 | **报 `FileExistsError` 拒绝覆盖** | 创建新实验轨迹包，严防覆盖昨日数据 |
| **`"t"`** | 文本模式（默认修饰符，读写 `str`） | 依主模式而定 | 自动按 `encoding` 编解码 | 处理 `.txt`、`.csv`、`.json`、`.yaml` |
| **`"b"`** | 二进制模式（读写原始 `bytes`，不传 `encoding`） | 依主模式而定 | 原样读写字节，不转换换行符 | 读写 `.bin` 电机帧、图像、权重文件 |
| **`"+"`** | 读写更新修饰符（如 `"r+"`、`"w+b"`） | 依主模式而定 | 允许在同一句柄上既读又写 | 原地修改定长二进制索引头 |

操作**文本文件**时，请牢记一条跨平台铁律：**永远显式传入 `encoding="utf-8"`**。如果不写 `encoding`，Python 在早期版本或部分 Windows 中文系统上会默认采用本地编码（如 `gbk` / `cp936`），而在 Linux 机器人工控机和 macOS 上默认是 `utf-8`——这正是“开发机上好好的，传到机器人上打开中文注释立刻乱码报错”的罪魁祸首。

### 1.3 `with open(...) as f:`：借阅证自动归还机制

如果把磁盘比作一座受严密保护的档案馆，你的 Python 程序作为普通用户进程，不能直接伸手去抓磁盘扇区，而必须调用 `open()` 向操作系统内核申领一张编号**借阅证（文件描述符 File Descriptor）**，并在内存中开辟一块读写缓冲区（Buffer）。

初学者最容易写出的隐患代码是手动配对 `open()` 和 `close()`：

```python
# 不推荐写法：如果中间处理数据报错，f.close() 永远不会执行！
f = open("sensor_note.txt", "w", encoding="utf-8")
f.write("imu_status=ok\n")
f.close()
```

一旦中间某行代码报错中断或提前 `return`，这张借阅证就会悬空泄漏：缓冲区里的数据可能还没真正刷入磁盘（`flush`），长时间运行的机器人后台节点甚至会耗尽操作系统的句柄配额（报 `Too many open files`），或在 Windows 上死死锁住文件无法移动删除。

标准解法是使用 **`with` 上下文管理器**（第 10 章将深入拆解其底层协议）：

```python
from tempfile import TemporaryDirectory
from pathlib import Path

with TemporaryDirectory() as tmp:
    note_path = Path(tmp) / "sensor_note.txt"

    # 推荐标准写法：离开 with 缩进块瞬间，无论正常结束还是中途报错，Python 必定自动关闭文件！
    with open(note_path, "w", encoding="utf-8") as f:
        f.write("imu_status=ok\n")

    print("文件是否已自动关闭:", f.closed)  # True
```

就像飞机的**飞行黑匣子（Flight Data Recorder）**必须具备断电保护门闩一样，`with` 块就是文件句柄的安全门闩——缩进结束即自动刷盘并归还借阅证，滴水不漏。

---

## 2. 文本读写与安全原子落盘：从流式逐行到防断电替换

### 2.1 三种读取方式对比：小文件一口吞 vs 大文件流式逐行

拿到打开的文本文件对象 `f` 后，Python 提供了四种常见的读取姿势，它们的**内存开销天差地别**：

1. **`f.read()`**：一次性把整个文件读成一个完整的 `str` 字符串。适合几 KB 的小配置文件；若拿它去读 10 GB 的传感器日志，会瞬间撑爆内存。
2. **`f.readline()`**：每次只读取当前一行字符串（读到文件末尾完结时返回空字符串 `""`）。
3. **`f.readlines()`**：一次性读完所有行并装进一个 `list[str]` 列表，同样不适合超大文件。
4. **`for line in f:`（大文件黄金标准）**：直接把文件对象放进 `for` 循环！Python 会在底层利用缓冲区**流式逐行读取**，读完一行、处理一行、释放一行，哪怕文件有 50 GB，内存占用也恒定维持在单行级别（`O(1)` 额外空间）。

请特别注意一个细节：逐行读取时，每一行 `line` 的末尾都原样带着换行符 `"\n"`！直接 `print(line)` 会因为 `print` 自带换行而打出双倍空行。清理行尾换行符最稳妥的做法是调用 `line.rstrip("\r\n")`（只剥离行尾的回车与换行，不误伤行首缩进或行尾有意义的空格）：

```python
from tempfile import TemporaryDirectory
from pathlib import Path

with TemporaryDirectory() as tmp:
    log_path = Path(tmp) / "motor_temp.log"
    # 注意：f.write() 不会像 print() 那样自动加换行，必须显式写出 "\n"！
    with open(log_path, "w", encoding="utf-8") as f:
        f.write("step=1 temp=45.2\n")
        f.write("step=2 temp=78.5\n")
    # 用 "a" 追加模式在文件末尾续写第 3 行
    with open(log_path, "a", encoding="utf-8") as f:
        f.write("step=3 temp=62.0\n")
    # 流式逐行读取，安全剥离末尾换行符
    with open(log_path, "r", encoding="utf-8") as f:
        for line in f:
            print("读取到日志:", line.rstrip("\r\n"))
```

> **排错警示**：在编写代码时，字符串字面量里的换行转义符必须紧挨着写成两个字符 `\n`（如 `"first\n"`），绝不能在普通单引号或双引号中间直接按回车键断成两行物理代码，否则 Python 解析器会当场报 `SyntaxError: unterminated string literal`！

### 2.2 具身防断电铁律：临时文件 + `Path.replace()` 安全原子写入

想象你正在调试一台人形机器人，它的关节零点标定参数保存在 `calibration.txt` 中。如果你每次更新标定时直接写 `with open("calibration.txt", "w", encoding="utf-8") as f:`，你在赌什么？

你在赌写文件的这几毫秒里机器人绝不断电、程序绝不崩溃！回顾 1.2 节的模式表：**`"w"` 模式在打开文件的那一刹那，就会先把原文件清空成 0 字节**。如果刚写了两行机器人电池欠压保护跳闸，旧标定没了，新标定只剩半截残骸——下次开机控制器读取标定文件直接瘫痪。

工业级软件应对断电损坏的标准模式叫做**安全原子写入（Atomic Write）**：

1. 先把新内容完整写入**同一个文件夹下**的临时文件（如 `calibration.txt.tmp`）；
2. 确保临时文件完整写完并关闭；
3. 调用 `tmp_path.replace(target_path)`，请求操作系统执行**文件系统级原子重命名替换**——在 POSIX 系统（Linux / macOS）及现代 Windows 上，同目录 `replace` 只是瞬间切换目录项指针：外界要么看到完好无损的旧文件，要么看到完整无缺的新文件，绝不可能读到“写了一半的残次品”！

```python
from tempfile import TemporaryDirectory
from pathlib import Path


def atomic_write_text(target: Path, content: str) -> None:
    """在同一目录下先写临时文件再原子替换，防止断电损坏原文件。"""
    tmp_path = target.with_name(target.name + ".tmp")
    tmp_path.write_text(content, encoding="utf-8")
    tmp_path.replace(target)  # 原子覆盖目标文件


with TemporaryDirectory() as tmp:
    calib_file = Path(tmp) / "joint_zero.txt"
    calib_file.write_text("hip_zero=0.012\n", encoding="utf-8")

    # 安全更新标定值
    atomic_write_text(calib_file, "hip_zero=0.015\nknee_zero=-0.004\n")
    print(calib_file.read_text(encoding="utf-8").strip())
```

---

## 3. 现代路径标准 `pathlib` 与工作目录（CWD）部署大坑

### 3.1 告别字符串拼接：全面拥抱 `pathlib.Path`

在早期 Python 代码中，人们常把文件路径当成普通字符串，用 `"data" + "/" + "run1.csv"` 或繁琐的 `os.path.join()` 来拼接。这不仅冗长难读，还容易在 Windows 反斜杠 `\` 与 Linux 正斜杠 `/` 之间踩坑。

自 Python 3.4 起，标准库 **`pathlib.Path`** 将路径升级成了功能完备的对象，直接重用除号 **`/`** 优雅拼接路径，并自带一整套拆解、查询、建目录与便捷读写方法：

```python
from tempfile import TemporaryDirectory
from pathlib import Path

with TemporaryDirectory() as tmp:
    root = Path(tmp) / "go2_project"
    urdf_dir = root / "assets" / "urdf"
    urdf_dir.mkdir(parents=True, exist_ok=True)  # 自动补齐父目录，已存在不报错

    # 单步便捷读写小文件（read_text/write_text 与 read_bytes/write_bytes 内部自动关闭句柄）
    model_path = urdf_dir / "go2_leg.urdf"
    model_path.write_text("<robot name='go2'/>\n", encoding="utf-8")
    bin_calib = urdf_dir / "offset.bin"
    bin_calib.write_bytes(b"\x01\x02")

    # 路径部件解剖（name / stem / suffix / parent / resolve 绝对路径解析）
    print("部件:", model_path.name, "|", model_path.stem, "|", model_path.suffix, "|", model_path.parent.name)
    print("状态:", urdf_dir.exists(), urdf_dir.is_dir(), model_path.is_file(), len(bin_calib.read_bytes()))
    print("绝对路径已解析:", model_path.resolve().is_absolute())

    # 通配符搜索：glob 搜当前层，rglob 递归穿透所有子目录！
    print("当前层:", [p.name for p in urdf_dir.glob("*.bin")], "| 递归搜:", [p.name for p in root.rglob("*.urdf")])
```

### 3.2 新手部署头号大坑：相对路径相对于谁？

几乎每位初学者都经历过这样的灵异事件：在编辑器里点“运行”按钮读取 `"configs/pid.json"` 一切正常，可一旦打开终端切到上级目录执行 `python3 src/controller.py`，或者把脚本放进 ROS 2 启动文件、`systemd` 开机自启服务里，程序当场报错 `FileNotFoundError`！

原因只有一个必须刻进骨子里的操作系统常识：**代码里的相对路径（如 `Path("configs/pid.json")`），永远是相对于进程启动时的「当前工作目录（Current Working Directory, CWD）」，而绝不是相对于 `.py` 脚本文件自己躺在哪个文件夹！**

```text
假设项目结构如下：
robot_ws/
└── controller/
    ├── run.py
    └── configs/
        └── pid.json

• 如果终端先 cd robot_ws/controller 再运行 python3 run.py：
  CWD 是 robot_ws/controller -> Path("configs/pid.json") 指向 robot_ws/controller/configs/pid.json（成功）
• 如果终端停在 robot_ws 直接运行 python3 controller/run.py：
  CWD 是 robot_ws            -> Path("configs/pid.json") 指向 robot_ws/configs/pid.json（跑偏报错！）
```

那怎样才能无论用户在哪个目录启动命令，都稳稳找到脚本旁边的配置文件？在每个 `.py` 模块运行时，Python 都会提供内置变量 **`__file__`** 记录当前脚本自己的路径。用 `Path(__file__).resolve().parent` 即可锁死脚本所在目录：

```python
from pathlib import Path

# 在真实 .py 脚本中锚定自身所在目录的标准范式：
# HERE = Path(__file__).resolve().parent
# config_path = HERE / "configs" / "pid.json"

# 查看当前终端进程所处的工作目录（CWD）：
print("当前进程工作目录已就绪:", Path.cwd().exists())
```

> **工程进阶提示**：当你的代码未来打包成正式可安装的第三方 Python 软件包（如 wheel 包）发布时，包内静态资源更推荐使用标准库 `importlib.resources` 读取（详见 [06 · 模块、包、虚拟环境与依赖管理](./06-Modules-and-Packages.md)）。

---

## 4. 文件游标、目录搬运与沙箱临时目录

### 4.1 文件游标 `tell()` 与 `seek()`：磁带读写头的定位法则

为什么同一个文件对象连续调用两次 `f.read()`，第二次会读出空字符串 `""`？因为打开的文件内部维护着一个类似老式磁带机的**读写游标（File Pointer）**：从 `0` 字节出发，每读或写一段数据，游标就自动往后推进，直到文件末尾（EOF）。

我们可以用 `f.tell()` 查看游标当前停在第几个字节，用 `f.seek(offset, whence=0)` 移动游标（`whence=0` 表示从文件开头算起，`whence=1` 从当前位置算，`whence=2` 从文件末尾算）：

```python
from tempfile import TemporaryDirectory
from pathlib import Path

with TemporaryDirectory() as tmp:
    bin_path = Path(tmp) / "header.bin"
    bin_path.write_bytes(b"MAGIC_v1_PAYLOAD")

    with open(bin_path, "rb") as f:
        magic = f.read(5)
        print("前 5 字节:", magic, "| 当前游标:", f.tell())  # b'MAGIC' | 5
        f.seek(9)  # 直接跳到第 9 字节处读取负载
        print("跳转后读取:", f.read())                        # b'PAYLOAD'
        f.seek(0)  # 倒带回文件开头重读
        print("倒带重读前 5 字节:", f.read(5))                # b'MAGIC'
```

**文本模式下的 `seek` 禁区**：在 UTF-8 文本模式下，一个英文字符占 1 字节，而一个中文字符通常占 3 字节。如果你在文本模式下盲目写 `f.seek(2)`，游标很可能劈在一个中文字符的半腰上，接下来一读就报 `UnicodeDecodeError`！因此，文本模式下只应使用 `f.seek(0)` 回到开头，或跳回此前由 `f.tell()` 记录的书签位置；需要按字节偏移做精确随机访问时，一律使用**二进制模式 `"rb"`**。

### 4.2 `shutil` 目录搬运与自动化清理的安全边界

`pathlib.Path` 擅长单个文件的路径操作与删除（`path.unlink(missing_ok=True)` 删除单文件），而涉及**跨目录复制文件、整棵目录树拷贝或递归删除非空文件夹**时，标准库 **`shutil`**（Shell Utilities）是它的最佳搭档：

- `shutil.copy2(src, dst)`：复制文件内容，并尽可能一并保留最后修改时间等元数据；
- `shutil.copytree(src_dir, dst_dir)`：递归复制整棵文件夹；
- `shutil.rmtree(target_dir)`：**危险操作**——彻底递归删除整个文件夹及其内部所有内容（不进系统回收站！）。

编写批量归档或清理旧实验日志的自动化脚本时，**删除是不可逆的物理毁灭**。工程上务必遵守两条安全护栏：① 检查目标路径确实位于允许清理的数据根目录之内（`target.resolve().is_relative_to(allowed_root.resolve())`）；② 为清理函数默认提供 **`dry_run=True`（演习模式）**，先只打印“将要删除哪些文件”，肉眼确认无误后再传 `dry_run=False` 真正执行：

```python
from tempfile import TemporaryDirectory
from pathlib import Path
import shutil


def archive_and_clean(src: Path, archive_dir: Path, *, dry_run: bool = True) -> None:
    """将日志文件备份到归档目录，支持 dry_run 安全预演。"""
    dst = archive_dir / src.name
    if dry_run:
        print(f"[DRY-RUN] 拟归档 {src.name} -> {archive_dir.name}/ 并移除原文件")
        return
    archive_dir.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src, dst)
    src.unlink()


with TemporaryDirectory() as tmp:
    work = Path(tmp)
    raw_log = work / "episode_01.log"
    raw_log.write_text("done\n", encoding="utf-8")

    archive_and_clean(raw_log, work / "archive", dry_run=True)   # 先预演，原文件仍在
    archive_and_clean(raw_log, work / "archive", dry_run=False)  # 正式执行归档
    print("原文件存在:", raw_log.exists(), "| 归档存在:", (work / "archive" / "episode_01.log").is_file())
```

正如你在上面几个示例中所见，标准库 `tempfile.TemporaryDirectory` 也是日常开发与单元测试的神器：`with TemporaryDirectory() as tmp:` 会在系统临时区创建一间与世隔绝的“无尘沙箱室”，离开 `with` 块时自动把整间沙箱清扫得干干净净，绝不在你的项目目录里遗留半点测试垃圾。

---

## 5. 结构化数据交换：CSV 表格、JSON 文档与训练数据契约

### 5.1 `csv` 模块：为什么不能 `split(",")`，为什么必写 `newline=""`？

在记录机器人关节角度随时间变化的二维表格时，**CSV（Comma-Separated Values，逗号分隔值）**是最轻量的通用文本格式。很多新手会想：*“CSV 不就是每行用逗号隔开吗？我自己用 `line.split(",")` 切一下不就完了？”*

千万别这么干！一旦某个字段内容本身带有逗号（例如故障描述 `"motor_3, overcurrent"`，在合规 CSV 中会被双引号包裹为 `"\"motor_3, overcurrent\""`）或者包含换行符，手写 `split(",")` 就会把列位彻底切错。标准库 **`csv`** 专门负责正确处理分隔符、引号转义与行尾规则。

使用 `csv` 模块有**两条必背铁律**：

1. **打开 CSV 文件时一律传 `newline=""`**：`csv` 模块内部自带标准的回车换行写入逻辑（`\r\n`）。如果不传 `newline=""`，在 Windows 等系统上文本文件层会再把 `\n` 二次翻译一遍，导致写出的 CSV 每两行数据之间夹着一行诡异的空行！
2. **CSV 读回的所有字段最初全都是字符串 `str`**：哪怕写入时是整数 `1` 和浮点数 `0.35`，`csv.DictReader` 读回来也是字符串 `"1"` 和 `"0.35"`，算术计算前必须显式做类型转换。

```python
from tempfile import TemporaryDirectory
from pathlib import Path
import csv

episodes = [
    {"episode_id": 1, "note": "pick, place ok", "reward": 0.95},
    {"episode_id": 2, "note": "slipping", "reward": 0.40},
]

with TemporaryDirectory() as tmp:
    csv_path = Path(tmp) / "rollouts.csv"

    # 写入 CSV：DictWriter 按 fieldnames 固定列顺序写出表头与数据行
    with open(csv_path, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=["episode_id", "note", "reward"])
        writer.writeheader()
        writer.writerows(episodes)

    # 流式读取 CSV：即使 note 字段内部含逗号也能完好无损地解析！
    with open(csv_path, "r", newline="", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            ep_id = int(row["episode_id"])
            reward = float(row["reward"])
            print(f"回合 {ep_id}: 奖励={reward:.2f} | 备注={row['note']}")
```

### 5.2 `json` 模块：四函数辨析与六种原生类型边界

CSV 只擅长表达扁平的二维表格；而机器人的传感器配置、相机内外参矩阵、场景树等往往是**多层嵌套的字典与列表**，这时 **JSON（JavaScript Object Notation）** 就成了跨语言（Python ↔ C++ ↔ 网页前端）最通用的数据格式。

标准库 `json` 有四个核心函数，记住**“末尾带 `s` 代表操作字符串（`str`），不带 `s` 代表操作文件对象”**就绝不会混：

- **读写文件**：`json.dump(obj, file, ...)`（写入文件）与 `json.load(file)`（从文件读回）；
- **转换字符串**：`json.dumps(obj, ...)`（对象转 JSON 字符串）与 `json.loads(text)`（JSON 字符串解析回对象）。

写出给人类阅读的配置或元数据 JSON 时，推荐加上 `ensure_ascii=False, indent=2`（保留直观中文而不转义成 `\uXXXX`，并按 2 空格优美缩进）：

```python
import json

robot_cfg = {
    "robot_name": "灵巧双臂-A1",
    "dof": 14,
    "gravity_comp": True,
    "base_offset_m": [0.0, 0.0, 0.85],
    "fault_code": None,
}

json_text = json.dumps(robot_cfg, ensure_ascii=False, indent=2)
restored = json.loads(json_text)
print(restored["robot_name"], "| 自由度:", restored["dof"], "| 故障:", restored["fault_code"])
```

使用 JSON 时必须清楚它的**类型边界**——JSON 标准全世界只认**六种原生数据类型**：`object`（对应 Python `dict`，且 **JSON 对象的键永远只能是字符串**，整数键 `{1: "a"}` 存进去再读回来会变成 `{"1": "a"}`）、`array`（对应 `list`；注意 Python 的元组 `(1, 2)` 序列化后读回来也会变成列表 `[1, 2]`！）、`string`、`number`、`boolean`（`true`/`false`）与 `null`（`None`）。像 `Path`、`set`、`datetime` 或自定义类实例直接喂给 `json.dump` 会报 `TypeError`，必须先显式转换为上述基础类型字典。

### 5.3 海关报关单隐喻：训练记录的字段顺序与类型必须有明确合同

把外部 CSV 或 JSON 文件读进内存送往机器学习/模仿学习模型时，最危险的幻觉是：*“字典里的键名对上了，直接 `.values()` 转成向量喂给神经网络就行了吧？”*

请建立**「海关报关单（Schema Contract）」**的工程心智：外部文件就像码头卸下的集装箱，绝不能见箱子就放进车间，必须拿着一份固定版本的**报关合同**逐项验货！具体有三条生死攸关的数据契约：

1. **特征列顺序由显式版本化 `feature_names` 决定，绝不依赖 JSON 键的书写顺序**：哪怕第一条 JSON 写 `{"pos_rad": 0.5, "vel_rad_s": -1.2}`，第二条上游导出时写成了 `{"vel_rad_s": -1.2, "pos_rad": 0.5}`，只要代码严格按固定元组 `FEATURE_NAMES = ("pos_rad", "vel_rad_s")` 依次按键名提取，生成的训练向量语义就永远稳如泰山！同时必须检查**缺列、未知多余列**以及多文件拼接时误混入数据中间的**重复 CSV 表头**。
2. **严防“伪合法”类型蒙混过关（拒绝 `bool` 冒充 `int`、小数截断成 `int` 与 `NaN/Inf`）**：
   - 假设离散抓取动作标签 `grip_label` 要求是整数 `0` 或 `1`。如果你直接用 `int(raw_label)` 校验，当坏数据传入布尔值 `True` 时，因为 Python 中 `bool` 是 `int` 的子类，`int(True)` 会静默变成 `1`！当坏数据传入浮点数 `1.9` 时，`int(1.9)` 会静默截断成 `1`！
   - 连续特征中也经常混入传感器异常产生的 `NaN`（非数字）或 `Inf`（无穷大），必须用 `math.isfinite(x)` 拦截；空文件、空字典 `{}` 或顶层 `null` 也必须明确报错拒绝，绝不能静默当成“0 条合法样本”悄悄混过去。
3. **流式资源边界与统计防泄漏**：用 `csv.DictReader` 流式读取时，仍需防范异常超长单行或总行数上限；必须**先锁定解析 Schema 与数据版本，再切分训练集与测试集，且仅在训练集上统计均值与标准差**，最后把均值、标准差与 `FEATURE_NAMES` 顺序绑定落盘，供真机推理复现（完整的数据溯源与流式缓存设计详见 [数据版本、缓存与流式处理](../data-science/12-数据版本缓存与流式处理.md)）。

下面我们用纯标准库写出一个简明通透的**单条训练样本海关核验函数**，亲眼看看如何守住每一道关卡：

```python
import math

SCHEMA_VERSION = "v1"
FEATURE_NAMES = ("pos_rad", "vel_rad_s")
LABEL_FIELD = "grip_label"
EXPECTED_KEYS = set(FEATURE_NAMES) | {LABEL_FIELD}


def parse_strict_int(raw: object, *, from_csv: bool) -> int:
    """严格解析离散整数标签：拒绝 bool 伪装与浮点数截断。"""
    if isinstance(raw, bool):
        raise ValueError(f"标签拒绝布尔值: {raw!r}")
    if from_csv:
        if not isinstance(raw, str) or raw.strip() == "":
            raise ValueError(f"CSV 标签缺失或非字符串: {raw!r}")
        return int(raw.strip())  # 若为 "1.9" 会自动报 ValueError！
    if isinstance(raw, int):
        return raw
    raise ValueError(f"JSON 标签必须为精确 int，实际收到: {raw!r}")


def validate_record(record: object, *, from_csv: bool = False) -> tuple[tuple[float, ...], int]:
    """按固定 FEATURE_NAMES 顺序提取特征并严格校验类型与有限值。"""
    if not isinstance(record, dict) or not record:
        raise ValueError("单条记录必须是非空字典")
    keys = set(record.keys())
    if keys != EXPECTED_KEYS:
        missing = EXPECTED_KEYS - keys
        extra = keys - EXPECTED_KEYS
        raise ValueError(f"字段不匹配: 缺失={missing}, 多余={extra}")

    # 拦截拼接文件时混入数据行中间的重复 CSV 表头
    if from_csv and all(record[k] == k for k in EXPECTED_KEYS):
        raise ValueError("检测到重复混入的 CSV 表头行")

    features: list[float] = []
    for name in FEATURE_NAMES:
        raw_val = record[name]
        if isinstance(raw_val, bool) or raw_val is None:
            raise ValueError(f"特征 {name} 类型非法: {raw_val!r}")
        val = float(raw_val)
        if not math.isfinite(val):
            raise ValueError(f"特征 {name} 含非有限数值 NaN/Inf: {raw_val!r}")
        features.append(val)

    label = parse_strict_int(record[LABEL_FIELD], from_csv=from_csv)
    return tuple(features), label


# 验证 1：即使两条 JSON 字典键书写顺序相反，提取出的特征向量顺序完全一致！
r1 = {"pos_rad": 0.5, "vel_rad_s": -1.2, "grip_label": 1}
r2 = {"grip_label": 1, "vel_rad_s": -1.2, "pos_rad": 0.5}
print("键乱序特征对齐:", validate_record(r1) == validate_record(r2), validate_record(r2))
```

---

## 6. `pickle` 序列化与不可逾越的安全信任边界

除了跨语言的 CSV 与 JSON，Python 还内置了一个专属序列化模块 **`pickle`**。它能将几乎任意复杂的 Python 内存对象（包括自定义类的实例、集合、元组、嵌套引用）直接打包成二进制字节流（`"wb"` 写入、`"rb"` 读取）：

```python
import pickle

checkpoint = {"epoch": 3, "joint_limits": (-3.14, 3.14), "visited_nodes": {1, 4, 9}}
raw_bytes = pickle.dumps(checkpoint)          # 序列化为 bytes（文件版为 pickle.dump）
restored = pickle.loads(raw_bytes)            # 反序列化还原（文件版为 pickle.load）
print("还原后的集合与元组:", restored["visited_nodes"], restored["joint_limits"])
```

看起来如此省心，为什么工程规范却对 `pickle` 亮起最高级别的红灯？请牢记这条**不可逾越的安全铁律**：

> **严禁使用 `pickle.load` / `pickle.loads` 加载任何来自外部网络、陌生开源仓库或不可信用户的 `.pkl` 文件！**

背后的底层机制在于：JSON 只是静止的数据描述文本，解析器只负责造字典和列表；而 **`pickle` 实际上是一门小型的栈式虚拟机指令集**——为了在内存中重建任意 Python 对象，`.pkl` 文件里直接编码了“导入哪个模块、调用哪个可调用对象、传入什么参数”的执行指令！攻击者只需构造几十字节的恶意 `pickle` 数据，你的代码在调用 `pickle.loads()` 的一瞬间，就会自动执行删除硬盘文件、窃取密钥或植入后门等任意系统命令（这也正是深度学习社区近年来大力推动用纯张量格式 **`safetensors`** 替代传统 PyTorch `pickle` 权重包的核心原因）。

**选型准则一句话总结**：`pickle` 只适合**本机你自己刚存下、转头自己读取的受控临时缓存**；凡是跨信任边界、跨语言或长期归档的数据，一律采用 JSON、CSV、SafeTensors、Protobuf 等纯数据模型格式并配合第 5.3 节的 Schema 校验。

---

## 7. 二进制世界：`bytes`、`bytearray` 与 `struct` 底层硬件协议

### 7.1 `bytes`、`bytearray` 与分块流式处理

走进具身机器人的底层通信（串口 UART、RS-485、CAN 总线、UDP 实时遥测），线上奔流的不再是 UTF-8 字符串，而是紧凑的原始字节。Python 提供了一静一动两种二进制序列：

- **`bytes`（不可变字节序列）**：字面量以 `b` 开头，如 `b"RB"` 或十六进制转义 `b"\x52\x42"`。**注意一个常考细节**：对 `bytes` 做切片 `data[0:1]` 得到的仍是 `bytes`（`b"R"`），但对单个位置做索引 `data[0]` 取出的直接是 **`0 ~ 255` 之间的整数 `int`**（`0x52 == 82`）！
- **`bytearray`（可变字节缓冲区）**：支持原地修改某一个字节（`buf[0] = 0xAA`）或 `.extend()` 拼接串口陆续收到的字节碎片，省去频繁创建新对象的开销。

```python
frame = b"\x52\x42\x01"
print("首字节整数值:", frame[0], "| 十六进制显示:", frame.hex("-"))  # 82 | 52-42-01

buf = bytearray(frame)
buf[2] = 0x07  # 原地将第 3 个字节（电机 ID）改为 7
print("修改后字节串:", bytes(buf))                                   # b'RB\x07'
```

面对几百 MB 的相机原始二进制录制包或固件镜像时，同样切忌一次性 `f.read()` 全部塞进内存，而应按固定大小的块（如每次 `65536` 字节即 64 KB）分块读取，或直接使用 `shutil.copyfileobj(src, dst)` 流式搬运。

### 7.2 `struct` 模块：把数字精确压进每一个硬件字节

为什么机械臂关节里的微控制器（如 STM32）在 1000 Hz 实时闭环中不用 JSON 跟上位机通信？算一笔账就明白：一个浮点数 `3.1415926` 写成 JSON 文本 `"3.1415926"` 需要 9 个字节，还要耗费算力逐字符解析小数点；而在计算机硬件中，一个标准单精度浮点数（`float32`）天生就只占固定的 **4 个字节**！

标准库 **`struct`** 就是连接 Python 高层对象与 C 语言/硬件底层定长字节布局的桥梁：

- `struct.pack(fmt, v1, v2, ...)`：按格式字符串 `fmt` 把多个 Python 值严丝合缝地打包成一段 `bytes`；
- `struct.unpack(fmt, buffer)`：按同样的 `fmt` 把定长 `bytes` 解包还原成一个元组 `tuple`；
- `struct.calcsize(fmt)`：精确计算该格式一共占用多少字节。

写好 `fmt` 格式字符串只需掌握两部分——**首字符字节序（Endianness）**与**字段类型符**：

1. **字节序前缀（必写！切勿省略！）**：多字节整数或浮点数在内存里“先放高位字节还是先放低位字节”，不同芯片架构约定不同。省略前缀时 `struct` 会按本机 C 编译器默认规则自动插入内存对齐填充字节（Padding），导致跨机器解包彻底错位！因此通信与文件协议中**永远显式指定前缀**：
   - **`<`（小端序 Little-Endian）**：低位字节排在前面——x86 工控机、ARM（树莓派 / Jetson）、STM32 电机驱动板等绝大多数机器人硬件的原生字节序。
   - **`>`（大端序 Big-Endian）** 或 **`!`（网络字节序）**：高位字节排在前面——常见于以太网标准协议头与部分工业传感器。
2. **高频字段格式符速查**：
   - `B`：1 字节无符号整数（`uint8`，范围 `0 ~ 255`，常存电机 ID、状态字）；
   - `H`：2 字节无符号短整数（`uint16`，范围 `0 ~ 65535`，常存校验和、计数器）；
   - `I` / `i`：4 字节无符号 / 有符号整数（`uint32` / `int32`，常存微秒时间戳、编码器脉冲）；
   - `f` / `d`：4 字节单精度浮点（`float32`） / 8 字节双精度浮点（`float64`）；
   - `Ns`（如 `2s`、`4s`）：定长 `N` 字节的原始 `bytes`（常存协议魔数帧头 Magic Bytes）。

```python
import struct

# 打包一个小端序数据帧：uint32 时间戳 (I, 4B) + float32 扭矩 (f, 4B) = 共 8 字节
fmt = "<If"
print("单帧固定字节数:", struct.calcsize(fmt))  # 8

packet = struct.pack(fmt, 1024, -2.5)
print("十六进制报文:", packet.hex(" "))         # 00 04 00 00 00 00 20 c0

timestamp_us, torque_nm = struct.unpack(fmt, packet)
print(f"解包还原: timestamp={timestamp_us}, torque={torque_nm:.1f} N·m")
```

---

## 8. 常见文件错误面孔（通往第 09 章异常处理之桥）

与内存里的纯数学计算不同，文件读写时刻在与充满不确定性的外部物理世界打交道：磁盘可能写满、U 盘可能被拔掉、配置文件路径可能填错。在日常开发中，你会遇到五张最高频的文件报错面孔：

- **`FileNotFoundError`**：要读取的文件不存在，或父目录尚未创建（十有八九是第 3.2 节讲的相对路径 CWD 跑偏了）；
- **`FileExistsError`**：使用 `"x"` 排他新建模式时，目标路径已经存在同名文件；
- **`IsADirectoryError` / `NotADirectoryError`**：把一个文件夹路径传给了 `open()` 当普通文件读，或把普通文件当成了父目录去拼子路径；
- **`PermissionError`**：当前操作系统账号没有该文件或硬件设备节点（如 Linux 串口 `/dev/ttyUSB0`）的读写权限；
- **`UnicodeDecodeError`**：文件实际是 GBK 编码甚至是二进制图片/电机包，却用 UTF-8 文本模式硬去解码。

前四种错误在 Python 中都隶属于操作系统异常基类 **`OSError`**。在本章中，我们先通过 `path.is_file()`、`mkdir(exist_ok=True)` 等事前检查避免低级失误；但真实工程里，哪怕 `if path.exists():` 刚检查通过，下一微秒文件仍可能被其他进程移走！如何在文件缺失或损坏时不让整个机器人程序崩溃，而是优雅捕获并走备用安全预案？紧接着翻开下一章 [09 · 异常、断言、日志与调试](./09-Exceptions-and-Debugging.md)，我们将全面解锁 `try / except` 异常处理机制！

---

## 9. 综合实战：下位机电机控制二进制黑匣子封包、记录与解包校验

现在，我们把本章学到的 `TemporaryDirectory`、安全原子写入 `json` 元数据、`with open(..., "wb"/"rb")` 以及 `struct` 二进制协议串联起来，完成一个真实的具身工程迷你闭环——**机器人关节电机控制报文录制器与回放校验器**！

协议设计完全对标真实下位机通信规范（小端序 `<2sBffH`，单帧定长 **13 字节**）：

- `2s`：2 字节魔数帧头 `b"RB"`（Robot Bus 缩写，用于确认帧对齐）；
- `B`：1 字节无符号电机编号 `motor_id`（`0 ~ 255`）；
- `f`：4 字节单精度目标关节角 `pos_rad`（单位：`rad`）；
- `f`：4 字节单精度位置刚度增益 `kp`；
- `H`：2 字节无符号校验和 `checksum`（前 11 个负载字节之和对 `65536` 取模，防止传输比特翻转！）。

```python
from tempfile import TemporaryDirectory
from pathlib import Path
import json
import struct

FRAME_FMT = "<2sBffH"
FRAME_SIZE = struct.calcsize(FRAME_FMT)  # 2 + 1 + 4 + 4 + 2 = 13 字节
MAGIC = b"RB"


def pack_motor_cmd(motor_id: int, pos_rad: float, kp: float) -> bytes:
    """将单帧电机控制指令打包为带校验和的 13 字节二进制报文。"""
    body = struct.pack("<2sBff", MAGIC, motor_id, pos_rad, kp)
    return body + struct.pack("<H", sum(body) % 65536)


def unpack_motor_cmd(frame: bytes) -> dict[str, int | float]:
    """解包并验证 13 字节电机报文（校验长度、魔数帧头与累加校验和）。"""
    if len(frame) != FRAME_SIZE:
        raise ValueError(f"帧长度错误: 期望 {FRAME_SIZE} B, 实际 {len(frame)} B")
    magic, motor_id, pos_rad, kp, recv_sum = struct.unpack(FRAME_FMT, frame)
    if magic != MAGIC or (sum(frame[:-2]) % 65536) != recv_sum:
        raise ValueError("报文魔数失步或校验和不匹配")
    return {"motor_id": motor_id, "pos_rad": pos_rad, "kp": kp}


with TemporaryDirectory() as tmp:
    run_dir = Path(tmp) / "teleop_session_01"
    run_dir.mkdir(parents=True, exist_ok=True)
    bin_log, meta_json = run_dir / "motor_cmds.bin", run_dir / "meta.json"

    # 1. 将 3 帧连续控制指令流式写入二进制黑匣子文件
    commands = [(1, 0.00, 40.0), (1, 0.25, 40.0), (2, -0.50, 35.0)]
    with open(bin_log, "wb") as f:
        for m_id, pos, kp in commands:
            f.write(pack_motor_cmd(m_id, pos, kp))

    # 2. 用临时文件 + replace 原子写入本次录制的 JSON 索引元数据
    meta_tmp = meta_json.with_suffix(".json.tmp")
    meta_tmp.write_text(
        json.dumps({"format": FRAME_FMT, "frame_bytes": FRAME_SIZE, "total_frames": len(commands)}, indent=2),
        encoding="utf-8",
    )
    meta_tmp.replace(meta_json)

    # 3. 按定长 13 字节逐帧流式回放解包校验（内存恒定，支持任意长度日志！）
    loaded_meta = json.loads(meta_json.read_text(encoding="utf-8"))
    print(f"加载会话元数据: 单帧 {loaded_meta['frame_bytes']} B, 共 {loaded_meta['total_frames']} 帧")
    with open(bin_log, "rb") as f:
        idx = 0
        while chunk := f.read(FRAME_SIZE):
            parsed = unpack_motor_cmd(chunk)
            print(f"[帧 {idx:02d}] 电机#{parsed['motor_id']} | pos={parsed['pos_rad']:+6.2f} rad | kp={parsed['kp']:.1f}")
            idx += 1
```

运行这段代码，终端将清晰输出：

```text
加载会话元数据: 单帧 13 B, 共 3 帧
[帧 00] 电机#1 | pos= +0.00 rad | kp=40.0
[帧 01] 电机#1 | pos= +0.25 rad | kp=40.0
[帧 02] 电机#2 | pos= -0.50 rad | kp=35.0
```

看，短短几十行纯标准库代码，已经麻雀虽小五脏俱全地复刻了机器人真机遥操作日志系统（帧头同步 + 定长紧凑二进制布局 + 校验和防错 + 原子 JSON 元数据索引）的核心工业范式！

---

## 10. 具身连接点：从本章通往机器人技术栈

本章建立的文件持久化、数据契约与二进制协议功底，直接贯穿后续具身智能全栈课程：

- **文件错误面孔 → 故障逃生与硬件抱闸恢复**：下一章 [09 · 异常、断言、日志与调试](./09-Exceptions-and-Debugging.md) 将教你用 `try / except / finally` 优雅接住 `FileNotFoundError` 与通信损坏异常，并用分级 `logging` 持久化运行诊断。
- **单文件 CSV/JSON → 事务型数据库与海量轨迹版本化**：当实验记录增长到百万级并需要并发检索时，衔接 [13 · 数据库访问与 ORM](./13-Database-Access.md)（SQLite 本地事务存储）与 [数据版本、缓存与流式处理](../data-science/12-数据版本缓存与流式处理.md)。
- **`pathlib` 资源树 → 机器人 URDF / MJCF 资产加载**：在 [URDF / Xacro / MJCF 动力学建模与惯量标定](../embodied-core/04-Rigid-Body-Dynamics-and-URDF-MJCF.md) 中，仿真器正是依靠稳健的相对路径锚定来解析连杆网格（`.stl` / `.obj`）资产。
- **Schema 契约与 `struct` 二进制帧 → 真机高频通信与模仿学习数据集**：直接支撑 [高性能 C++20 / PyTorch 算子与多线程实时控制](../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md)、[全身遥操作与 Sim-to-Real 零样本真机部署](../embodied-core/13-Whole-Body-Teleop-and-Sim2Real-Safety.md) 的上下位机帧协议，以及 [ACT / Diffusion Policy 低成本双臂灵巧操作与模仿学习](../embodied-core/14-Visuomotor-Imitation-ACT-and-Diffusion.md) 的多模态轨迹校验。

---

## 11. 常见误区

- **打开文本文件省略 `encoding="utf-8"`**：导致代码在不同操作系统间迁移时因默认编码差异（UTF-8 vs GBK）触发乱码或解码崩溃。
- **对重要配置直接用 `"w"` 裸写覆盖**：`"w"` 打开瞬间即清空原文件，一旦中途断电或抛异常就会留下半截损坏文件；关键配置务必采用“同目录 `.tmp` 临时文件 + `Path.replace()`”原子替换。
- **把相对路径误认为“相对于脚本所在目录”**：相对路径始终相对于启动进程的当前工作目录（CWD），定位脚本周边资源应使用 `Path(__file__).resolve().parent`。
- **用 `line.split(",")` 解析 CSV 或读写 CSV 漏写 `newline=""`**：导致含逗号字段列错位，或在跨平台写入时产生多余空行。
- **把 JSON 键书写顺序当作特征向量顺序，或用一次 `int()` 验证标签**：忽略了 `int(True) == 1`、`int(1.9) == 1` 以及 `NaN/Inf` 混入的隐患，训练数据加载必须先执行显式 Schema 合同校验。
- **调用 `pickle.load` 加载外部权重或未知文件**：跨越信任边界反序列化 `pickle` 等同于允许对方在你的机器上执行任意代码。

---

## 小结

- 文件操作始终围绕“路径定位、文本/二进制区分、资源关闭”展开：文本读写显式指定 `encoding="utf-8"`，全程用 `with` 保证句柄自动释放，关键配置通过同目录临时文件配合 `Path.replace()` 实现防断电原子落盘。
- 路径与目录优先使用 `pathlib.Path`（辅以 `shutil` 与 `TemporaryDirectory`），部署时牢记相对路径锚定于进程 `CWD`，模块周边资源用 `Path(__file__).resolve().parent` 定位。
- 结构化文本交换中，`csv` 需配合 `newline=""` 并显式转换字符串字段，`json` 受限于六种原生类型；进入模型训练前必须按版本化 `feature_names` 固定顺序并严拒 `bool` 伪装、小数截断与 `NaN/Inf`；绝不反序列化不可信 `pickle`。
- 底层硬件与紧凑录制采用 `bytes`/`bytearray` 分块流式读写，并用 `struct.pack`/`unpack` 显式声明字节序（`<` 小端或 `>` 大端）、魔数帧头与完整性校验和。

---

## 练习与参考答案

1. **为什么打开 CSV 文件读写时官方推荐必传 `newline=""`？读回的数值字段能直接相加吗？**
   - **参考答案**：`csv` 模块内部自行管理标准行结束符，传入 `newline=""` 可阻止底层文本流对换行符做二次转换，避免在 Windows 等平台上每行之间多出空白行。`csv` 读回的所有字段均为 `str` 字符串（直接相加会变成字符串拼接），参与算术运算前必须显式调用 `int()` 或 `float()` 转换。
2. **更新机器人关键标定文件 `calib.json` 时，直接 `open("calib.json", "w")` 有什么风险？应如何改为安全原子写入？**
   - **参考答案**：`"w"` 模式在打开瞬间会将原文件截断为 0 字节，若写入中途遭遇断电或异常退出，原标定丢失且新文件残缺不可读。应先将完整内容写入同一目录下的临时文件（如 `calib.json.tmp`），关闭后再调用 `tmp_path.replace(target_path)` 执行文件系统级原子替换。
3. **为什么在训练数据校验中，不能单靠 `int(raw_label)` 来验证离散整数标签是否合法？又为什么不能直接用 `pickle.load` 加载网友发来的数据文件？**
   - **参考答案**：Python 中 `bool` 是 `int` 的子类，`int(True)` 会静默返回 `1`，且 `int(1.9)` 会静默向零截断为 `1`，掩盖上游类型污染；应先显式排除 `isinstance(raw, bool)` 并校验精确整数格式。而 `pickle` 反序列化过程可执行任意构造函数与系统指令，加载不可信 `.pkl` 文件会导致严重远程代码执行安全漏洞。
4. **使用 `struct.pack("<Bff", 3, 1.5, 20.0)` 打包一段小端序电机指令，生成的 `bytes` 共有多少字节？前缀 `<` 起什么作用？**
   - **参考答案**：`B`（无符号单字节整数）占 1 字节，两个 `f`（单精度浮点数）各占 4 字节，共计 `1 + 4 + 4 = 9` 字节。前缀 `<` 强制指定小端字节序（Little-Endian）并禁用编译器平台相关的隐式内存对齐填充（Padding），确保上位机 Python 与下位机微控制器按完全一致的字节布局封包解包。

---

## 参考与来源

- [Python 官方教程 — 输入与输出（读写文件与 JSON）](https://docs.python.org/3/tutorial/inputoutput.html#reading-and-writing-files)
- [Python 官方标准库 — `pathlib` 面向对象的文件系统路径](https://docs.python.org/3/library/pathlib.html)
- [Python 官方标准库 — `csv`、`json` 与 `pickle` 数据持久化](https://docs.python.org/3/library/persistence.html)
- [Python 官方标准库 — `struct` 将字节串解读为打包的二进制数据](https://docs.python.org/3/library/struct.html)
