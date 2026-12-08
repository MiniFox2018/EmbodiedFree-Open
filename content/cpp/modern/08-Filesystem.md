# 08 · 文件系统

> **学习目标**：从零掌握 C++17 `<filesystem>` 的路径对象 `fs::path` 跨平台拼接（`/` vs `+=`）与词法组件拆解，彻底厘清“纯内存词法运算”与“内核磁盘系统调用”的底层分界；熟练权衡 `filesystem_error` 异常重载与 `std::error_code` 无异常重载的工程选型（避开 `uintmax_t(-1)` 哨兵溢出陷阱）；掌握 `directory_iterator` / `recursive_directory_iterator` 遍历、元数据缓存与确定性排序，学会编写掉电安全的“临时文件写入 + 同分区 `fs::rename` 原子替换”标定保存流程，并具备利用 `fs::weakly_canonical` 与 `lexically_relative` 防御 `../` 路径穿越、符号链接逃逸及识别 TOCTOU 竞态边界的安全工程素养。

> **前置建议**：请先完成 [02 · 类型推导与编译期表达](./02-Language-Usability.md)、[04 · 现代容器与非拥有视图](./04-Containers.md)、[09 · 异常处理](../core/09-Exception-Handling.md) 与 [10 · 文件读写与流操作](../core/10-File-Handling.md)；跨学科背景可参考 [08 · 文件处理、序列化与配置管理](../../python-core/08-File-Handling.md) 与 [04 · URDF/MJCF 机器人建模与刚体动力学](../../embodied-core/04-Rigid-Body-Dynamics-and-URDF-MJCF.md)。

---

## 1. 告别平台宏迷宫：C++17 `<filesystem>` 与两层职责分界

### 1.1 为什么现代 C++ 需要 `<filesystem>`？

在 C++17 之前，C++ 标准库的 `<fstream>` 虽然能读写单个文件内部的字节流，却对**“文件夹里有哪些文件”、“文件有多大”、“如何新建多级目录”**一无所知！工程师不得不写满 `#ifdef _WIN32` 与 POSIX `<dirent.h>` / `<sys/stat.h>` 平台条件编译宏，还要手工处理正斜杠 `/` 与反斜杠 `\` 的拼接灾难。

C++17 正式将源自 Boost.Filesystem 的成熟设计纳入标准头文件 **`<filesystem>`**。由于标准命名空间 `std::filesystem` 较长，全行业约定俗成在源文件或函数作用域内声明简短别名 **`namespace fs = std::filesystem;`**（切忌在公共头文件全局作用域写 `using namespace`）：

```cpp
#include <filesystem>
#include <fstream>

namespace fs = std::filesystem;

void open_robot_config(const fs::path& config_dir) {
    // <filesystem> 负责跨平台拼装路径；<fstream> 直接接收 fs::path 打开字节流！
    const fs::path yaml_file = config_dir / "joint_limits.yaml";
    std::ifstream in{yaml_file};
}
```

（工具链提示：在现代主流编译器——GCC 9+、Clang/libc++ 9+ 与 MSVC 2019+ 中，`<filesystem>` 已直接内置于默认标准库中，直接加 `-std=c++17` 或 `-std=c++20` 即可编译，无需再手写远古过渡期的 `-lstdc++fs` 链接参数。）

### 1.2 第二阶底层心智模型：内存纯词法层 vs 内核 VFS 磁盘层

在跨语言视角下，`std::filesystem::path` 与你在 Python 中学过的面向对象路径库 `pathlib.Path` 堪称孪生兄弟（甚至连用除号 `/` 拼接路径的语法都如出一辙！）。但想把 C++ `<filesystem>` 用得既快又稳，你必须在脑海中划清一条**两层物理执行边界**：

```text
┌───────────────────────────────────────────────────────────────────────────┐
│ 第一层：纯内存词法层（fs::path 构造、/ 拼接、filename/extension、lexically_*）│
│  -> 100% 用户态字符串解析，零系统调用，纳秒级完成，绝不关心磁盘上文件是否存在！│
└─────────────────────────────────────┬─────────────────────────────────────┘
                                      │ 调用非成员函数 exists / file_size /
                                      │ directory_iterator / canonical / rename
                                      ▼ (跨越用户态/内核态边界，触发 stat/open 等系统调用)
┌───────────────────────────────────────────────────────────────────────────┐
│ 第二层：操作系统 VFS 与物理存储层（SSD / NVMe / SD 卡 / NFS 网络挂载）       │
│  -> 微秒至毫秒级不可预测延迟！随时可能因权限不足、拔卡、断链或并发篡改而失败！ │
└───────────────────────────────────────────────────────────────────────────┘
```

### 1.3 第三阶具身红线：把磁盘 I/O 彻底挡在 1 kHz 脊髓之外

理解了上面这张两层架构图，你就自然明白了一条机器人实时控制铁律：**在 1 kHz 电机伺服实时控制线程运行期间，哪怕只是调一行看似无害的 `fs::exists(p)` 或 `fs::file_size(p)`，也是绝对禁止的严重违纪！**

因为一旦机载 SSD 正在后台刷写大容量相机录包（Rosbag2 / MCAP）触发闪存垃圾回收，一次内核 `stat()` 元数据系统调用就可能把实时线程阻塞数毫秒甚至数十毫秒。机器人的文件系统操作必须严格收束在三大非实时领地：**启动初始化期**（扫描加载 URDF 网格与神经网络权重）、**后台异步日志线程**（监控剩余磁盘空间并分片落盘遥测数据）与**停机维护期**（原子更新关节零位标定表）。

---

## 2. `fs::path` 跨平台拼接、组件拆解与绝对路径吞噬陷阱

### 2.1 第一阶精讲：路径拼接 `/` vs 字符串追加 `+=`

`fs::path` 内部自动按当前宿主操作系统存储原生字符类型（POSIX Linux/macOS 为 UTF-8 `char`，Windows 为 UTF-16 `wchar_t`）。在组合路径时，请严格区分三个高频操作：

1. **目录层级拼接 `operator/`（或 `.append()`）**：自动在左右两段之间补上当前系统的目录分隔符（POSIX 下补 `'/'`，Windows 下补 `'\\'`）；若左侧末尾已有分隔符则不会重复添加。
2. **字面尾部粘连 `operator+=`（或 `.concat()`）**：**不加任何目录分隔符**，直接把字符紧贴在原路径末尾——最适合给文件名加临时后缀（如拼成 `"calib.yaml.tmp"`）！
3. **安全替换扩展名 `.replace_extension(new_ext)`**：直接把原地路径的后缀替换掉（如将 `".urdf"` 换成 `".xml"`；若原路径无后缀则自动补上点号与后缀）。

### 2.2 第一阶精讲：路径六大词法组件解剖

给定一条路径 `fs::path p = "/opt/robot/urdf/go2_base.urdf.xacro";`，无需访问硬盘即可在内存中瞬间拆出各个语法部件：

```text
  /opt/robot/urdf/go2_base.urdf.xacro
  ├─┬┘└──────────────┬──────────────┘
root_path()     relative_path()
  └───────┬──────┘└────────┬────────┘
     parent_path()     filename()      ──> "go2_base.urdf.xacro"
                       ├───────┬┘└──┬─┘
                            stem()  extension()
                     "go2_base.urdf"  ".xacro"  (注意：仅剥离最后一个点号后缀！)
```

我们用一段完整可编译代码演示拼接、拆解与跨平台统一格式导出：

```cpp
#include <filesystem>
#include <iostream>

namespace fs = std::filesystem;

int main() {
    fs::path mesh_file = fs::path{"/opt/robot"} / "meshes" / "thigh_link.STL";

    std::cout << "generic_string : " << mesh_file.generic_string() << "\n";
    std::cout << "parent_path    : " << mesh_file.parent_path().string() << "\n";
    std::cout << "filename       : " << mesh_file.filename().string() << "\n";
    std::cout << "stem           : " << mesh_file.stem().string() << "\n";
    std::cout << "extension      : " << mesh_file.extension().string() << "\n";

    // 区分 operator+=（原位紧贴追加后缀）与 replace_extension（替换扩展名）
    fs::path tmp_backup = mesh_file;
    tmp_backup += ".tmp"; // -> "/opt/robot/meshes/thigh_link.STL.tmp"

    fs::path binary_mesh = mesh_file;
    binary_mesh.replace_extension(".bin"); // -> "/opt/robot/meshes/thigh_link.bin"

    std::cout << "tmp_backup     : " << tmp_backup.filename().string() << "\n";
    std::cout << "binary_mesh    : " << binary_mesh.filename().string() << "\n";
    return 0;
}
```

> **输出格式小贴士**：直接写 `std::cout << mesh_file` 时，`fs::path` 的流输出运算符默认会**自动在路径首尾套上一对双引号**（以便路径含空格时不产生歧义）；若用于日志拼接或跨平台比对，显式调用 **`.string()`**（宿主原生分隔符）或 **`.generic_string()`**（无论 Windows 还是 Linux 统一输出正斜杠 `'/'`！）更加干净可控。

### 2.3 预测误差反例：`base / user_input` 的绝对路径吞噬陷阱！

请看下面这行在无数 Web 服务与机器人资产加载器里酿成越权读取漏洞的代码：

```cpp
fs::path base_dir = "/opt/robot/meshes";
fs::path external = "/etc/passwd"; // 外部传入的恶意输入竟以 '/' 开头！
fs::path combined = base_dir / external;
// 惊人结果：combined 的值根本不是 "/opt/robot/meshes/etc/passwd"，而是直接变成了 "/etc/passwd"！
```

这不是编译器 Bug，而是 C++17 标准第 `[fs.path.append]` 节明确规定的语义（Python 的 `Path("/opt") / "/etc"` 行为完全一致）：**当 `operator/` 右侧的操作数本身是一个绝对路径（或携带根目录前缀）时，它会无条件丢弃左侧整条基础路径，直接返回右侧路径本身！**

因此，在拼接任何外部传入的相对资产子路径前，第一道门卫检查永远是确认 `!sub_path.is_absolute()`！

---

## 3. 磁盘状态探针与双轨错误处理：异常 vs `std::error_code`

### 3.1 第一阶精讲：属性查询与机器人防爆盘探针 `fs::space`

一旦跨越内存词法层去询问真实硬盘状态，我们就需要调用 `<filesystem>` 的非成员查询函数：

- **存在性与类别判定**：`fs::exists(p)`、`fs::is_regular_file(p)`（普通数据文件）、`fs::is_directory(p)`（目录）、`fs::is_symlink(p)`（符号链接，底层调 `lstat` 不跟随目标）；
- **大小与时间戳**：`fs::file_size(p)`（返回无符号最大整数 `std::uintmax_t` 字节数，注意仅对普通文件有效，对目录调用会报错！）、`fs::last_write_time(p)`；
- **磁盘容量探针 `fs::space(p)`**：返回结构体 `fs::space_info{capacity, free, available}`（单位均为字节，其中 `available` 是非特权普通进程真正可用的剩余空间）。在具身数据采集车录制高帧率多目相机话题时，后台守护线程每隔 5 秒调一次 `fs::space("/data", ec)`，一旦 `available < 2ULL * 1024 * 1024 * 1024`（低于 2 GiB 安全水位线）即自动停止录包报警，彻底杜绝写满根分区导致整机卡死！

### 3.2 第一阶与第二阶精讲：两套同名重载与 `-1` 溢出暗礁

由于磁盘操作随时可能因文件不存在或权限被拒（`EACCES`）而失败，`<filesystem>` 中几乎每一个访问磁盘的函数都贴心地提供了**两套同名重载**：

#### 1. 抛异常重载（不传 `error_code` 参数）

失败时立即抛出 **`fs::filesystem_error`**（继承自 `std::system_error`，不仅包含 `.what()` 和 `.code()`，还贴心地把出事的路径打包进了 `.path1()` 与 `.path2()` 中！）。

#### 2. 无异常 `noexcept` 重载（末尾多传一个 `std::error_code& ec`）

函数签名带有 `noexcept` 承诺（内存耗尽除外），绝不因文件系统错误抛异常，而是把底层操作系统错误码填入 `ec`（成功时自动将 `ec.clear()` 清零，因此 `if (ec)` 为真即代表出错！）。

> **极其隐蔽的 `uintmax_t(-1)` 溢出陷阱！**
> 当你调用无异常版本 `auto sz = fs::file_size(p, ec);` 发生失败时，既然不抛异常，函数总得返回一个整数——标准规定此时返回 **`static_cast<std::uintmax_t>(-1)`**（在 64 位机器上等于天文数字 `18446744073709551615`）！如果你漏写了 `if (!ec)` 检查就直接写 `total_bytes += sz;`，哪怕遇到一个无权限的小文件，你的统计总大小也会瞬间爆表失真！

```cpp
#include <cstdint>
#include <filesystem>
#include <iostream>
#include <system_error>

namespace fs = std::filesystem;

int main() {
    const fs::path missing = "/nonexistent_robot_dir/calib.yaml";

    // 方式 A：std::error_code 无异常分支（预期文件可能不存在时首选，零异常栈展开开销）
    std::error_code ec;
    const std::uintmax_t sz = fs::file_size(missing, ec);
    if (ec) {
        std::cout << "[ErrorCode] Query failed safely: " << ec.message()
                  << " (raw sentinel sz=" << sz << ")\n";
    }

    // 方式 B：filesystem_error 异常捕获（核心必需资源缺失时快速中止上报）
    try {
        (void)fs::file_size(missing);
    } catch (const fs::filesystem_error& e) {
        std::cout << "[Exception] Failed on path1=" << e.path1().string() << "\n";
    }
    return 0;
}
```

### 3.3 工程选型指南：两套重载怎么选？

| 评估维度 | 默认抛异常重载 `fs::func(p)` | 无异常错误码重载 `fs::func(p, ec)` |
| :--- | :--- | :--- |
| **错误性质假设** | 失败属于**罕见的异常灾难**（如机器人核心 URDF 模型丢失，无法继续启动） | 失败属于**高频常规控制流分支**（如探测可选插件配置、扫描含受限目录的磁盘） |
| **控制流与代码形态** | 多步连续操作可在外层集中写一个 `try-catch`，主干代码紧凑 | 每一步调用后**必须紧跟 `if (ec)` 局部处理**，逻辑显式透明 |
| **运行期开销特征** | 正常路径零额外判断；一旦失败触发栈展开开销较大 | 失败路径仅写一个整数错误码，耗时恒定可预期，契合禁异常（`-fno-exceptions`）嵌入式工程 |

---

## 4. 目录树遍历、变更原语与掉电安全原子落盘

### 4.1 第一阶精讲：单层与递归目录遍历器的三大实战细节

扫描目录内容依赖两个范围 `for` 友好的迭代器类：

- **`fs::directory_iterator(dir, [options,] [ec])`**：仅遍历 `dir` 下的**直接子项**（自动跳过特殊的 `.` 与 `..` 目录项），不进入子文件夹；
- **`fs::recursive_directory_iterator(dir, [options,] [ec])`**：深度优先自动钻入所有层级的子目录遍历整棵目录树！

在生产级机器人代码中使用它们，请牢记三条含金量极高的工程细节：

1. **加上 `fs::directory_options::skip_permission_denied` 选项**：如果不加该标志，递归扫描途中只要撞见一个系统保护的无权限子目录（如 Linux 挂载点下的 `lost+found`），默认就会立刻报错中断整场扫描！加上该标志即可优雅绕过无权限死角。
2. **善用 `directory_entry` 缓存少做一半系统调用**：范围 `for (const fs::directory_entry& entry : ...)` 拿到的 `entry` 对象，在操作系统底层 `readdir` 遍历目录表时就已经顺带缓存了文件类型（乃至大小）元信息！因此直接调成员函数 **`entry.is_regular_file(ec)`** 往往直接命中内存缓存，比拿 `fs::is_regular_file(entry.path(), ec)` 重新发起一次内核 `stat` 系统调用快得多。
3. **遍历顺序绝不保证按字母排序！** 底层返回顺序完全取决于 ext4 / APFS / FAT32 文件系统的目录哈希树内部存储布局。在加载机器人多段轨迹切片或深度学习校准数据集时，**必须先把路径收集进 `std::vector<fs::path>` 并调用 `std::sort` 排序**，否则不同机器上加载顺序不一致会导致严重的实验不可复现 Bug！

### 4.2 第一阶精讲：创建、复制、删除与临时目录注意事项

常用目录与文件变更 API 语义非常清晰，但各自有明确的边界条件：

- **创建目录**：`fs::create_directory(p, ec)` 要求父目录必须已存在；工程中更常用等价于 `mkdir -p` 的 **`fs::create_directories(p, ec)`**，自动递归补齐所有缺失的中间层级（注：若目标目录本来就已存在，它**不会报错**，`ec` 保持无错且函数返回 `false` 表示本次未新建）。
- **复制文件**：`fs::copy_file(src, dst, fs::copy_options::overwrite_existing, ec)`——默认若 `dst` 已存在会报错失败，显式传入 `overwrite_existing` 或 `skip_existing` 才能覆盖或跳过。
- **删除操作**：`fs::remove(p, ec)` 仅能删除单个文件或**空目录**；而 **`fs::remove_all(p, ec)`** 等同于代码里的 `rm -rf`，会无情递归抹平整棵目录树！调用 `remove_all` 前必须百倍警惕目标路径绝不为空串、根目录 `/` 或未经校验的外部拼接变量。
- **临时目录误区**：`fs::temp_directory_path(ec)` **仅仅返回操作系统公共临时文件夹路径**（如 `/tmp`），它**既不会帮你创建子目录，也不会生成防冲突随机文件名**！多进程若都在 `/tmp` 下硬编码写同一个文件名必会互相踩踏。

下面用一段独立自清理的小程序，串联体验磁盘容量巡检 `fs::space`、`create_directories`、`copy_file` 与 `directory_entry` 缓存遍历：

```cpp
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <system_error>

namespace fs = std::filesystem;

int main() {
    std::error_code ec;
    const fs::path work_dir = fs::temp_directory_path(ec) / "embodied_fs_ops_demo";
    fs::create_directories(work_dir / "logs", ec);

    // 1. 巡检当前挂载分区的非特权可用字节容量（机器人录包防爆盘核心探针）
    if (const fs::space_info sp = fs::space(work_dir, ec); !ec) {
        std::cout << "Disk available >= 1 MiB: " << std::boolalpha
                  << (sp.available >= 1024ULL * 1024ULL) << "\n";
    }

    // 2. 创建原始日志文件并按 overwrite_existing 策略复制一份归档副本
    const fs::path src = work_dir / "logs" / "imu.csv";
    const fs::path bak = work_dir / "logs" / "imu_backup.csv";
    { std::ofstream{src} << "t,gx,gy,gz\n"; }
    fs::copy_file(src, bak, fs::copy_options::overwrite_existing, ec);

    // 3. 单层遍历 logs 目录，直接复用 entry 缓存判断普通文件并统计条目数
    int file_count = 0;
    for (const fs::directory_entry& entry : fs::directory_iterator(work_dir / "logs", ec)) {
        if (entry.is_regular_file(ec) && !ec) {
            ++file_count;
        }
    }
    std::cout << "Regular files in logs/: " << file_count << "\n";

    fs::remove_all(work_dir, ec); // 清理测试现场
    return 0;
}
```

### 4.3 第三阶具身工程金律：掉电安全的标定参数「`.tmp` + `fs::rename` 原子替换」

想象这样一个真实的机器人现场事故：工程师刚完成机械臂 6 个关节的零位标定，控制软件执行 `std::ofstream out{"joint_zero.yaml", std::ios::trunc};` 准备覆写旧标定文件。就在 `trunc` 把旧文件截断成 **0 字节**后的第 100 微秒，操作员恰好掰下了机器人急停总电源！下次开机时，原标定文件已变成空文件，机械臂丢失零位直接撞向限位块！

如何做到**即使任意毫秒突然拔电池，磁盘上的标定文件要么是完好无损的旧版，要么是 100% 写完的新版，绝不出现半截残骸**？答案是系统编程经典的**同目录临时写盘 + `fs::rename` 原子替换模式**：

```text
1. 保持原文件不动:  config/joint_zero.yaml (旧版完好在岗)
2. 写入同目录临时档: config/joint_zero.yaml.tmp ──> write() + flush() + 校验 out.good() + 关闭流
3. 同分区原子重命名: fs::rename(".../joint_zero.yaml.tmp", ".../joint_zero.yaml", ec)
   └─> POSIX 内核在单次原子元数据事务中将目录项指针切换至新 inode，瞬间完成无缝替换！
```

> **关键物理约束**：为什么临时文件必须建在**目标文件所在的同一个目录**（如紧贴追加 `.tmp`），而不能先写在 `/tmp` 再 `fs::rename` 过去？因为在 Linux 上 `/tmp` 往往挂载在独立的内存文件系统（`tmpfs`）分区上，而 `/opt/robot/config` 在物理 NVMe 分区上——**跨物理挂载点调用 `rename` 系统调用会直接报 `EXDEV`（Cross-device link）失败**！放在同一目录下，100% 保证处于同一文件系统内。

---

## 5. 路径穿越、符号链接逃逸与 TOCTOU 安全纵深防御

### 5.1 第一阶与第二阶攻防拆解：`lexically_normal` vs `weakly_canonical`

在 ROS / ROS 2 与仿真器（MuJoCo / Gazebo / RViz）生态中，URDF 模型常通过形如 `package://go2_desc/meshes/thigh.stl` 的 URI 引用三维网格文件。当机器人上位机开放了外部模型上传或 Web 可视化预览服务时，攻击者（或写错配置的脚本）可能构造出两类越界路径：

1. **相对路径 `..` 穿越**：`package://go2_desc/meshes/../../../etc/shadow`；
2. **符号链接逃逸（Symlink Escape）**：压缩包里放了一个表面位于包内 `meshes/evil.stl`、实则指向宿主机外部私钥文件的软链接（Symbolic Link）！

此时，彻底分清 `<filesystem>` 三个路径规范化函数的底层能力至关重要：

- **`p.lexically_normal()`**：**纯内存词法折叠**，消去多余的 `.` 和词法层面的 `a/../`，**完全不访问磁盘，因此对符号链接彻底失明**！`meshes/evil.stl` 在它眼里干干净净，毫无破绽！
- **`fs::canonical(p, ec)`**：访问真实磁盘，消去全部 `.`、`..` **并穿透解析沿途所有符号链接**，返回唯一的真实物理绝对路径；但它要求**整条路径从头到尾每一级在硬盘上都必须已经存在**，否则报错。
- **`fs::weakly_canonical(p, ec)`**：工程安全校验的全能主力！它对路径中**已存在的前缀部分穿透解析全部符号链接**，对尚未创建的尾部文件名做词法规范化。用它一照，`meshes/evil.stl` 立刻现出原形变成 `"/root/.ssh/id_rsa"`！

### 5.2 手把手实现零漏洞根目录包含校验（避开字符串前缀陷阱！）

拿到真实物理路径 `canon_target` 和包根目录真实路径 `canon_root` 后，怎样判断前者严格在后者内部？

**千万不要把它们转成字符串写 `canon_target.string().starts_with(canon_root.string())`！** 想想看：如果受保护根目录是 `"/opt/go2"`，而攻击者逃逸到了隔壁兄弟目录 `"/opt/go2_secret/key"`，字符串前缀匹配竟然会返回 **`true`** 放行！

最地道的现代 C++ 做法是调用按路径节点组件计算的 **`candidate.lexically_relative(canon_root)`**：

- 如果 `candidate` 确实位于 `canon_root` 内部（例如 `"/opt/go2/meshes/thigh.stl"` 相对 `"/opt/go2"`），结果是干净的相对子路径 `"meshes/thigh.stl"`；
- 如果 `candidate` 已经逃到了外部（如 `"/opt/go2_secret/key"` 或 `"/etc/passwd"`），计算出的相对路径首段必然是 **`".."`**（或者跨 Windows 盘符时返回空路径 `""`）！因此只需检查 `!rel.empty() && !rel.is_absolute() && *rel.begin() != ".."`，即可按完整目录组件严密锁死沙箱边界！

### 5.3 诚实认识系统级竞态边界：TOCTOU（检查时与使用时竞态）

即便做完了 `weakly_canonical` 校验，作为具备研究生级系统素养的工程师，你还需知晓最后一道并发边界——**TOCTOU（Time-of-Check to Time-of-Use）**：在用户态进程刚跑完第 10 行的 `weakly_canonical` 安全检查，正准备执行第 11 行 `std::ifstream{resolved}` 打开文件的几微秒空隙里，如果同一台机器上有另一个拥有目录写权限的恶意本地进程，闪电般把正常文件删掉换成了指向外部敏感文件的符号链接，`ifstream` 打开时仍会被掉包！

因此：对于普通机器人单机资产加载，`weakly_canonical` + 组件相对校验已能完美阻断配置错误与静态恶意模型包；若你在编写暴露给多租户不可信本地用户的高特权系统守护进程，则需进一步下沉调用操作系统级防逃逸原语（如 Linux 5.6+ 的 `openat2(..., RESOLVE_BENEATH | RESOLVE_NO_SYMLINKS)` 文件描述符锁定打开）。

---

## 6. 综合实战微核：机器人 `package://` 资产包安全解析与网格扫描器

现在，我们将本章全部核心技术——**RAII 临时沙箱目录管理**、**`std::error_code` 全程无异常磁盘查询**、**拦截绝对路径注入、`../` 穿越与符号链接逃逸的 `package://` 解析器**、**带权限容错与字典序稳定排序的网格递归扫描器**，以及**`.tmp` + `fs::rename` 掉电安全标定落盘**——融合成一段完整独立、运行后自动清理不留一丝垃圾文件的 C++20 实战程序！

保存为 `urdf_package_scanner.cpp`：

```cpp
#include <algorithm>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <optional>
#include <string>
#include <string_view>
#include <system_error>
#include <vector>

namespace fs = std::filesystem;

// RAII 临时沙箱目录守卫：析构时无异常自动清理演示目录，绝不在宿主机遗留文件
class TempSandboxGuard {
public:
    explicit TempSandboxGuard(fs::path dir) : dir_(std::move(dir)) {
        std::error_code ec;
        fs::remove_all(dir_, ec);
        fs::create_directories(dir_, ec);
    }
    ~TempSandboxGuard() {
        std::error_code ec;
        fs::remove_all(dir_, ec);
    }
    TempSandboxGuard(const TempSandboxGuard&) = delete;
    TempSandboxGuard& operator=(const TempSandboxGuard&) = delete;
    const fs::path& path() const noexcept { return dir_; }

private:
    fs::path dir_;
};

// 按路径组件严格校验 candidate 是否位于规范根目录 canon_root 内部（免疫同前缀兄弟目录绕过！）
bool is_within_root(const fs::path& canon_root, const fs::path& candidate) {
    const fs::path rel = candidate.lexically_relative(canon_root);
    if (rel.empty() || rel.is_absolute()) {
        return false;
    }
    return *rel.begin() != "..";
}

// 安全解析形如 "package://go2_desc/<rel_path>" 的机器人 URDF 资产 URI
std::optional<fs::path> resolve_package_uri(
    const fs::path& pkg_root, std::string_view expected_pkg, std::string_view uri) {
    const std::string prefix = "package://" + std::string{expected_pkg} + "/";
    if (!uri.starts_with(prefix)) {
        return std::nullopt;
    }
    const fs::path sub_path{uri.substr(prefix.size())};

    // 第一道防线：拦截伪装子路径中的绝对路径（防止 canon_root / "/etc/passwd" 吞噬左侧根目录！）
    if (sub_path.empty() || sub_path.is_absolute() || sub_path.has_root_path()) {
        return std::nullopt;
    }

    std::error_code ec;
    const fs::path canon_root = fs::weakly_canonical(pkg_root, ec);
    if (ec) return std::nullopt;

    // 第二道防线：weakly_canonical 穿透解析全部 ".." 与符号链接真实物理目标
    const fs::path resolved = fs::weakly_canonical(canon_root / sub_path, ec);
    if (ec || !is_within_root(canon_root, resolved) || !fs::is_regular_file(resolved, ec)) {
        return std::nullopt;
    }
    return resolved;
}

// 掉电安全的标定参数原子落盘：先写同目录 .tmp，校验流状态后再 fs::rename 原子替换
bool atomic_save_text(const fs::path& target_file, std::string_view content) {
    fs::path tmp_file = target_file;
    tmp_file += ".tmp";
    {
        std::ofstream out{tmp_file, std::ios::binary | std::ios::trunc};
        out.write(content.data(), static_cast<std::streamsize>(content.size()));
        out.flush();
        if (!out.good()) {
            std::error_code cleanup_ec;
            fs::remove(tmp_file, cleanup_ec);
            return false;
        }
    } // ofstream 在此确定性关闭落盘
    std::error_code ec;
    fs::rename(tmp_file, target_file, ec);
    return !ec;
}

int main() {
    TempSandboxGuard sandbox{fs::temp_directory_path() / "embodied_urdf_sandbox_demo"};
    const fs::path pkg_root = sandbox.path() / "go2_desc";
    const fs::path secret_file = sandbox.path() / "host_secret.key";

    std::error_code ec;
    fs::create_directories(pkg_root / "meshes", ec);
    fs::create_directories(pkg_root / "config", ec);

    // 布置合法三维网格资产、外部敏感文件，以及指向包外的恶意符号链接
    atomic_save_text(pkg_root / "meshes" / "thigh.stl", "solid thigh\nendsolid\n");
    atomic_save_text(pkg_root / "meshes" / "calf.dae", "<COLLADA/>\n");
    atomic_save_text(secret_file, "SECRET_TOKEN");
    fs::create_symlink(secret_file, pkg_root / "meshes" / "evil_escape.stl", ec);

    // 1. 逐一检验正常 URI 与三种典型越权攻击载荷
    const std::vector<std::string_view> test_uris{
        "package://go2_desc/meshes/thigh.stl",
        "package://go2_desc/meshes/../../host_secret.key",
        "package://go2_desc//etc/passwd",
        "package://go2_desc/meshes/evil_escape.stl"
    };
    for (std::string_view uri : test_uris) {
        const auto res = resolve_package_uri(pkg_root, "go2_desc", uri);
        std::cout << "[URI Check] " << uri << " -> "
                  << (res ? "ALLOWED (" + res->filename().string() + ")" : "BLOCKED") << "\n";
    }

    // 2. 递归扫描包内全部合法网格资产（自动滤除逃逸软链接，并按字典序稳定排序输出）
    const fs::path canon_pkg = fs::weakly_canonical(pkg_root, ec);
    std::vector<std::string> valid_meshes;
    for (const auto& entry : fs::recursive_directory_iterator(
             canon_pkg, fs::directory_options::skip_permission_denied, ec)) {
        const fs::path real_p = fs::weakly_canonical(entry.path(), ec);
        if (ec || !is_within_root(canon_pkg, real_p) || !fs::is_regular_file(real_p, ec)) {
            continue;
        }
        const std::string ext = real_p.extension().string();
        if (ext == ".stl" || ext == ".dae") {
            const auto sz = fs::file_size(real_p, ec);
            if (!ec) {
                valid_meshes.push_back(
                    real_p.lexically_relative(canon_pkg).generic_string() +
                    " (" + std::to_string(sz) + " B)");
            }
        }
    }
    std::sort(valid_meshes.begin(), valid_meshes.end());
    for (const auto& item : valid_meshes) {
        std::cout << "[MeshScan ] " << item << "\n";
    }

    // 3. 验证关节零位标定参数原子更新
    const fs::path calib_path = pkg_root / "config" / "joint_zero.yaml";
    const bool saved = atomic_save_text(calib_path, "hip_offset_rad: 0.0125\n");
    std::cout << "[CalibSave] atomic rename ok=" << std::boolalpha << saved
              << " | tmp_leftover=" << fs::exists(fs::path{calib_path.string() + ".tmp"}, ec) << "\n";
    return 0;
}
```

编译并运行验证：

```bash
clang++ -std=c++20 -Wall -Wextra -Wpedantic urdf_package_scanner.cpp -o urdf_package_scanner
./urdf_package_scanner
```

终端精确输出：

```text
[URI Check] package://go2_desc/meshes/thigh.stl -> ALLOWED (thigh.stl)
[URI Check] package://go2_desc/meshes/../../host_secret.key -> BLOCKED
[URI Check] package://go2_desc//etc/passwd -> BLOCKED
[URI Check] package://go2_desc/meshes/evil_escape.stl -> BLOCKED
[MeshScan ] meshes/calf.dae (11 B)
[MeshScan ] meshes/thigh.stl (21 B)
[CalibSave] atomic rename ok=true | tmp_leftover=false
```

---

## 7. 具身连接点：从本章通往机器人技术栈

- **从网格文件读取通往二进制精确内存解析**：用本章安全解析出 `.stl` 二进制网格或传感器校准块路径、交由 `<fstream>` 读入字节缓冲区后，如何按 IEEE 754 与紧凑位宽安全还原结构体而不违反严格别名规则？这正是下一章 [09 · 低层特性与对象表示](./09-Minor-Low-Level-Features.md)（`<cstdint>` 与 `std::bit_cast`）的核心主题。
- **衔接 `ament_index_cpp` 与 URDF/MJCF 仿真资产管线**：ROS 2 中的 `ament_index_cpp::get_package_share_directory()` 与 MuJoCo 资产虚拟文件系统（VFS）加载器，底层均遵循本章演练的路径拼装与规范化模型，详见 [03 · ROS 2、DDS 与控制框架](../../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 与 [04 · URDF/MJCF 机器人建模与刚体动力学](../../embodied-core/04-Rigid-Body-Dynamics-and-URDF-MJCF.md)。
- **衔接具身模仿学习大规模轨迹数据集扫描**：在训练 ACT / Diffusion Policy 策略前对数千个离线演示 Episode 目录进行确定性排序校验与剩余磁盘水位监控，直接对应 [09 · 模仿学习：ACT 与 Diffusion Policy](../../embodied-core/14-Visuomotor-Imitation-ACT-and-Diffusion.md)。

---

## 8. 常见误区

- **误以为 `base / user_path` 结果一定位于 `base` 目录之下**：当右侧 `user_path` 是绝对路径（如 `"/etc/passwd"`）时，`operator/` 会直接丢弃左侧整个 `base`！拼接外部子路径前必须先拦截 `sub.is_absolute()`。
- **调用 `fs::file_size(p, ec)` 后不检查 `ec` 就直接累加返回值**：失败时无异常版返回 `static_cast<std::uintmax_t>(-1)`，漏检 `ec` 会让总大小瞬间下溢回绕为百亿吉字节级的荒谬数值。
- **仅靠 `lexically_normal()` 或字符串 `.starts_with()` 防御路径逃逸**：`lexically_normal()` 完全不解析磁盘符号链接，而字符串前缀匹配会被 `"/opt/pkg_evil"` 轻易绕过；必须使用 `fs::weakly_canonical` 配合组件级 `lexically_relative` 校验。
- **依赖 `directory_iterator` 的默认返回顺序加载有序数据帧**：底层文件系统返回顺序不确定，跨平台或跨分区复制后顺序可能改变；要求确定性顺序时必须收集后显式 `std::sort`。
- **在原标定文件上直接 `std::ios::trunc` 覆写或跨分区调用 `fs::rename`**：原地截断覆写在断电时会损毁旧标定文件，而跨挂载点 `/tmp` 到工作分区的 `rename` 会因 `EXDEV` 失败；务必在**目标文件同一目录**写 `.tmp` 后再 `fs::rename`。

---

## 小结

- C++17 **`<filesystem>`**（惯用别名 `namespace fs = std::filesystem;`）与 `<fstream>` 各司其职：前者掌管跨平台路径语法、目录树与元数据，后者掌管文件内部字节流，且严禁在 1 kHz 硬实时控制环中发起任何磁盘访问。
- 严格区分**纯内存词法操作**（`/` 层级拼接、`+=` 字面粘连、`parent_path` / `filename` / `stem` / `extension` 拆解）与**实时磁盘系统调用**（`exists`、`file_size`、`space`、目录遍历）。
- 掌握抛异常（`fs::filesystem_error`）与无异常（`std::error_code& ec`）双轨重载选型；目录遍历优先挂载 `skip_permission_denied`、复用 `directory_entry` 缓存并在需要可复现顺序时手动排序。
- 关键参数落盘遵循**同目录 `.tmp` 刷盘校验 + `fs::rename` 原子替换**；加载外部相对路径资产时坚持“拦截绝对路径 + `fs::weakly_canonical` 穿透软链接 + `lexically_relative` 组件包含校验”，并清楚认知并发环境下的 TOCTOU 系统安全边界。

---

## 练习与参考答案

1. **在完全没有访问硬盘、当前目录下也不存在 `logs` 文件夹的情况下，执行 `fs::path p = fs::path("logs") / "imu_2026.tar.gz";` 会报错吗？`p.stem()` 与 `p.extension()` 分别返回什么？若想在末尾拼成 `"imu_2026.tar.gz.tmp"` 应使用 `/` 还是 `+=`？**
   - **参考答案**：完全不会报错，因为构造 `fs::path`、`/` 拼接及组件拆解均属于 100% 纯内存词法运算，不触发任何磁盘系统调用。拆分按最后一个点号划分，故 `p.stem()` 返回 `"imu_2026.tar"`，`p.extension()` 返回 `".gz"`。紧贴追加后缀应写 `p += ".tmp";`（若误用 `/` 会变成子目录 `"imu_2026.tar.gz/.tmp"`）。
2. **为什么在统计目录总大小时，写 `std::error_code ec; total += fs::file_size(entry.path(), ec);` 而不判断 `ec` 会酿成严重统计错误？**
   - **参考答案**：当遇到损坏的符号链接、权限不足或非普通文件导致查询失败时，无异常重载不会返回 `0`，而是返回错误哨兵值 `static_cast<std::uintmax_t>(-1)`（即无符号最大值 $2^{64}-1$）。未先判断 `if (!ec)` 就直接相加会导致 `total` 立刻发生灾难性数值污染。
3. **假设受信任资产包根目录为 `base = "/opt/go2"`，攻击者传入外部子路径 `user_input`，为什么写成 `fs::path p = (base / user_input).lexically_normal();` 并检查 `p.string().starts_with("/opt/go2")` 至少存在三处致命安全漏洞？**
   - **参考答案**：① **绝对路径吞噬**：若 `user_input` 为 `"/etc/passwd"`，`base / user_input` 直接丢弃 `base` 返回 `"/etc/passwd"`（虽被前缀拦截，但语义已失控）；② **同前缀兄弟目录绕过**：若 `user_input` 为 `"../go2_secret/token"`，词法折叠后变为 `"/opt/go2_secret/token"`，依然满足字符串 `.starts_with("/opt/go2")` 从而成功越权！③ **符号链接逃逸**：`lexically_normal()` 不访问磁盘，包内指向外部敏感文件的软链接可毫无阻碍通过检查。正确方案需先拦截 `is_absolute()`，再用 `fs::weakly_canonical` 解析真实路径并通过 `lexically_relative` 按路径组件校验首段不为 `".."`。
4. **为什么现场机器人保存关节零位标定参数时，推荐先写入同目录下的 `joint_zero.yaml.tmp` 再调用 `fs::rename` 替换 `joint_zero.yaml`，而不是先写到系统 `/tmp/joint_zero.yaml` 再 `fs::rename` 过来？**
   - **参考答案**：一方面，先写完整临时文件并刷盘校验后再 `rename`，可利用 POSIX 目录项原子更新机制保证任意时刻突然断电都不会把原标定文件截断损坏为半截废文件；另一方面，Linux 系统的 `/tmp` 通常挂载在独立的内存文件系统（`tmpfs`）上，与存放配置的物理磁盘不属于同一挂载分区，跨文件系统调用 `fs::rename` 会触发 `EXDEV` 错误而直接失败，写在目标文件同一目录下才能确保同分区原子重命名 100% 成功。

---

## 参考与来源

- [cppreference — Filesystem library (`<filesystem>`, C++17)](https://en.cppreference.com/w/cpp/filesystem)
- [cppreference — `std::filesystem::path`](https://en.cppreference.com/w/cpp/filesystem/path)
- [cppreference — `std::filesystem::weakly_canonical`](https://en.cppreference.com/w/cpp/filesystem/canonical)
- [cppreference — `std::filesystem::rename`](https://en.cppreference.com/w/cpp/filesystem/rename)
- [C++ Core Guidelines — E: Error Handling (`error_code` vs Exceptions)](https://isocpp.github.io/CppCoreGuidelines/CppCoreGuidelines#S-errors)
