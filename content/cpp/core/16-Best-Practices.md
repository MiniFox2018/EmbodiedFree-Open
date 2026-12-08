# 16 · C++ 工程最佳实践与调试体系

> **学习目标**：掌握工业级 C++ 工程的标准目录架构与现代 CMake Target（目标）依赖管理思维，熟练践行 C++ Core Guidelines 的防误用接口契约（强类型物理量纲、`enum class`、全面 `const` 正确性与 `[[nodiscard]]`），构建“编译期严格警告矩阵（`-Wall -Wextra -Wpedantic -Werror`）+ 静态分析 + 运行期 Sanitizers 三剑客（ASan / UBSan / TSan）”全链路防线，掌握 LLDB/GDB 核心排障工作流与“先剖析（Profile）再优化、缓存局部性优先”的性能工程纪律，并能独立编写真机上线前的实时控制安全门禁自检微核。

> **前置建议**：请先完成 [09 · 异常处理与错误契约](./09-Exception-Handling.md)、[12 · 预处理与多文件编译模型](./12-Preprocessing.md)、[13 · 内存管理与对象生命周期](./13-Memory-Management.md)、[14 · 多线程与并发基础](./14-Multithreading.md) 与 [15 · 现代 C++ 常用特性](./15-Modern-Features.md)；跨语言工程测试对照可参考 [16 · 测试驱动开发与质量保障](../../python-core/16-Testing.md) 与 [18 · Python 工程最佳实践](../../python-core/18-Best-Practices.md)。

---

## 1. 从单文件练习到工业级骨架：工程布局、CMake Target 与 Core Guidelines

### 1.1 跨语言双生认知：前额叶的敏捷试错 vs 脊髓骨架的零容忍门禁

在 Python 脚本中，如果你不小心访问了越界下标 `joints[6]` 或拼错了属性名，解释器虚拟机最多在运行到那一行时优雅地停下来，打印一串清晰的 `IndexError` 调用栈——这对于运行在工作站上的离线训练或高层任务编排（机器人的“前额叶皮层”）通常是可以容忍的。

然而，C++ 驻守的是机器人的**“1 kHz 脊髓反射弧与驱动底层”**。在没有虚拟机护栏的原生机器码世界里，数组越界 1 个字节不会主动抛异常，而是静默改写相邻栈帧里的目标力矩变量；悬垂指针不会温和提醒，而是在上电试车第 20 分钟随机引发段错误（`SIGSEGV`），让高速运动中的机械臂瞬间失控下坠。

因此，写完前 15 章掌握“怎么把 C++ 代码写通”只是上半场；本章作为 `cpp/core` 基础分册的收官之战，要解决更关键的下半场命题：**如何依靠现代工程架构与自动化工具链，把人类注意力的天然盲区转化为机器 100% 强制拦截的安全门禁？** 这套工程共识的权威凝结，正是由 C++ 之父 Bjarne Stroustrup 与标准委员会主席 Herb Sutter 共同主持编写的 **[C++ Core Guidelines（C++ 核心指南）](https://isocpp.github.io/CppCoreGuidelines/CppCoreGuidelines)**。

### 1.2 现代 C++ 标准工程目录布局与头文件自包含铁律

真实机器人控制仓库绝不会把几千行代码全塞进一个 `main.cpp`。现代工业界与开源社区（如 ROS 2 核心包、Drake、MuJoCo 插件）遵循高度统一的四分法目录布局：

```text
robot_servo_project/
├── CMakeLists.txt                  # 现代 CMake 构建与依赖描述根文件
├── include/                        # 对外公开的稳定接口头文件目录
│   └── robot_servo/                # 带项目名子目录，强制 #include "robot_servo/xxx.hpp" 防重名
│       ├── types.hpp               # 强类型物理单位、状态枚举与数据结构契约
│       └── pd_controller.hpp       # 控制器类声明、inline 小函数与模板定义
├── src/                            # 模块内部实现源文件目录（对外隐藏实现细节）
│   ├── pd_controller.cpp           # 非模板成员函数实现
│   └── main_node.cpp               # 可执行程序入口
└── tests/                          # 独立自动化单元测试与基准测试目录
    └── test_pd_controller.cpp      # 边界案例、故障注入与后置不变量断言
```

维护这套多文件骨架，必须坚守第 12 章建立并在此升华的**三条头文件工程铁律**：

1. **头文件自包含（Self-Contained Headers）**：任何一个 `.hpp` 头文件都必须独立 `#include` 它自身声明直接用到的所有类型（如用到了 `std::size_t` 就显式 `#include <cstddef>`，用到了 `std::array` 就显式 `#include <array>`）。**检验秘诀**：在对应的 `src/pd_controller.cpp` 中，**永远把 `#include "robot_servo/pd_controller.hpp"` 写在全文件第 1 行**（排在所有标准库 `<iostream>` 之前）——若该头文件漏包含了依赖，编译器会当场报错提醒你补全，绝不会靠其他头文件的巧合顺序蒙混过关！
2. **头文件严禁全局 `using namespace`**：在 `.hpp` 顶层写 `using namespace std;` 相当于把标准库成千上万个名字强行倾倒进所有包含该头文件的下游源码里，极易引发隐蔽的重载劫持与命名冲突。公开接口一律置于具名嵌套命名空间（如 `namespace robot_servo { ... }`）中。
3. **接口最小包含原则**：头文件只 `#include` 接口签名必需的轻量头（如用 `<iosfwd>` 替代沉重的 `<iostream>`），把具体实现才用到的重型库留到 `.cpp` 中包含，可将大型项目的增量重编译耗时缩短数倍。

### 1.3 现代 CMake Target（目标）思维：告别“全局大锅饭”

当工程超过三个 `.cpp` 文件，手工在终端拼接 `clang++ a.cpp b.cpp ...` 就会难以为继。C++ 生态的事实标准元构建系统是 **CMake**。初学者查阅老旧博客时，常学到 `include_directories(include)`、`add_compile_options(-Wall)` 这类**旧式目录级全局命令（CMake 2.8 时代遗留）**——它们像往一口大锅里乱撒调料，让整个仓库包括第三方子模块都被迫咽下相同的头文件路径与宏开关。

**现代 CMake（3.15+）的核心范式只有一句话：一切围绕 Target（构建目标：库或可执行文件）精确声明属性与传递可见性！** 请看上面目录对应的标准现代 `CMakeLists.txt` 骨架：

```text
cmake_minimum_required(VERSION 3.20)
project(robot_servo VERSION 0.1.0 LANGUAGES CXX)

# 1. 定义核心控制算法库 Target（将核心逻辑抽成库，方便主程序与测试程序共同复用！）
add_library(servo_core
    src/pd_controller.cpp
)

# 2. 靶向绑定该库的头文件路径与 C++20 语言标准
target_include_directories(servo_core
    PUBLIC
        ${CMAKE_CURRENT_SOURCE_DIR}/include
)
target_compile_features(servo_core PUBLIC cxx_std_20)

# 3. 仅对我们自己的代码开启严苛编译警告（PRIVATE 不会污染外部第三方库）
target_compile_options(servo_core
    PRIVATE
        -Wall -Wextra -Wpedantic -Wconversion -Wshadow
)

# 4. 定义单元测试可执行 Target：只需一行 target_link_libraries，
#    即可自动继承 servo_core 声明为 PUBLIC 的 include 路径与 C++20 标准！
add_executable(test_servo tests/test_pd_controller.cpp)
target_link_libraries(test_servo PRIVATE servo_core)
```

读懂现代 CMake，只需吃透 `PRIVATE`、`PUBLIC`、`INTERFACE` 三个可见性关键字的精确物理含义：

| CMake 传递修饰词 | 当前 Target 自身编译是否生效？ | 链接该 Target 的下游调用方是否自动继承？ | 典型工程使用场景 |
| :--- | :--- | :--- | :--- |
| **`PRIVATE`** | 生效 | **不继承**（内部实现细节隔离） | `.cpp` 内部私用的辅助库、团队内部严苛警告标志 `-Werror` |
| **`PUBLIC`** | 生效 | **自动继承**（接口契约一部分） | `include/` 公开头文件暴露了的类型路径、最低标准 `cxx_std_20` |
| **`INTERFACE`** | 自身不编译源码 | **自动继承** | 纯头文件库（Header-only Library，如 Eigen 或纯模板工具库） |

### 1.4 防误用 API 契约（Hard-to-Misuse）与设计模式务实取舍

C++ Core Guidelines 第 I.4 条提出了一条极具洞察力的准则：**让接口在编译期就“极难被误用”（Make interfaces precisely and strongly typed）**。对比下面两代电机初始化与控制签名：

```cpp
// 反例（极易误用）：布尔参数含义不明，两个裸 double 传反顺序编译器完全不报错！
bool init_and_step(bool async_log, bool enable_brake, double max_torque, double target_pos);

// 潜伏灾难：调用者在疲倦中把“最大力矩 35.0 Nm”与“目标角 1.57 rad”写反了！
// init_and_step(true, false, 1.57, 35.0); // 编译静默通过，真机狂转五圈半撞毁限位！
```

运用第 06、07、15 章学过的基础语法，只需几十字节的零开销包装，即可将这类人因失误永久拦截在编译阶段：

```cpp
enum class LogPolicy { Sync, Async };
enum class BrakeState { Released, Engaged };

// 零运行期开销的强类型物理量包装（sizeof 与单个 double 完全相同，均为 8 字节）
struct Radians { double value; };
struct NewtonMeters { double value; };

// [[nodiscard]]：若调用方漏查返回的安全状态（如直接写 step_motor(...);），编译器立即报警！
[[nodiscard]] bool init_and_step(LogPolicy log_mode,
                                 BrakeState brake,
                                 NewtonMeters max_torque,
                                 Radians target_pos) noexcept;
```

在此基础上，系统级 C++ 工程还遵循两条黄金纪律：

- **全面 `const` 正确性（Const-Correctness）**：凡是不打算修改的函数参数（`const Matrix&`）、算出后不再变动的局部中间量（`const double error = ...;`）、不修改对象逻辑状态的成员函数（`double position() const noexcept`），**一律标上 `const`**。这不仅防止手误篡改状态，更是向阅读者承诺“此操作无隐藏状态突变”。
- **系统级设计模式的务实取舍**：切勿为了炫技盲目套用重型面向对象继承树。在现代 C++ 中，**RAII Guard** 是管理锁、文件、硬件句柄的第一惯用法；创建多态对象优先使用返回 `std::unique_ptr<Base>` 的工厂函数而非裸 `new`；**严厉克制使用全局 Singleton（单例模式）**——单例本质上是披着类外壳的可变全局变量，极易引发跨 `.cpp` 文件的**静态初始化/析构顺序灾难（SIOF）**并导致单元测试之间互相污染状态（应改为通过构造函数显式传入依赖引用）；在低频插件扩展层可用 `virtual` 虚函数（Strategy 模式），而在 1 kHz 数值控制热路径中优先用**模板 / Lambda 静态注入策略**，实现零虚表指针跳转与完全内联。

---

## 2. 编译期钢铁防线：严格警告矩阵与静态分析

### 2.1 唤醒不疲倦的静态审阅官：为什么 `-Wall` 并非“全部警告”？

许多初学者的第一个惊讶是：直接敲 `clang++ main.cpp` 编译一段忘写 `return` 或有符号与无符号整数混比的代码，编译器竟然常常默认保持沉默（为了兼容几十年前的老旧历史代码）！第二个惊讶则是：**`-Wall` 的字面名字虽然叫 Warning All，但它实际上只开启了编译器认为“最常见且极少误报”的一小部分警告子集！**

在现代 C++ 工程中，标准编译门禁应当组合开启以下五层警告矩阵：

| 编译选项标志 | 核心拦截的高危缺陷类别 | 工程门禁建议 |
| :--- | :--- | :--- |
| **`-Wall`** | 读取未初始化局部变量、`if (a = 3)` 条件内赋值手误、非 `void` 函数控制流漏 `return`、`switch` 漏处理 `enum class` 枚举项、成员初始化列表顺序与声明顺序不一致（第 06 章死穴！） | **全项目必开基石** |
| **`-Wextra`** | 无符号整数 `i >= 0` 恒真死循环、未使用的函数参数、派生类拷贝构造漏调基类构造等进阶隐患 | **全项目必开基石** |
| **`-Wpedantic`** | 拦截非 ISO C++ 标准的编译器私有方言扩展（如 GCC/Clang 默认偷偷允许的 C99 变长栈数组 `int buf[n];`，换到 MSVC 直接无法编译且有栈溢出风险） | **跨平台工程必开** |
| **`-Wconversion`** | 拦截可能丢失精度或改变正负号的隐式类型转换（如 `double` 静默截断为 `int`、负数 `int` 静默回绕为巨大的无符号 `std::size_t`！） | **数值与控制模块必开** |
| **`-Wshadow`** | 拦截内层作用域定义同名变量（如 `double kp = ...`）意外遮蔽外层成员变量或同函数上文变量 | **强烈推荐开启** |
| **`-Werror`** | **将所有编译警告升级为编译失败（Error）**，强制任何新警告在合并主干前清零，杜绝“警告破窗效应” | **CI 流水线与真机发布必开** |

### 2.2 预测误差反例：三个没有警告标志就会溜上真机的隐蔽 Bug

请看下面三个在机器人面试与线上事故中反复出现的片段——开启 `-Wall -Wextra -Wconversion -Wshadow` 后，编译器无需运行一行代码就能在 0.1 秒内把它们全部揪出来：

```cpp
#include <cstddef>
#include <vector>

class PidNode {
public:
    void update(const std::vector<double>& history, int raw_offset) {
        // 陷阱 1（被 -Wextra / -Wtype-limits 拦截）：无符号 size_t 永远 >= 0！
        // 当 i 递减到 0 再执行 --i 时，会瞬间下溢回绕为 18446744073709551615，触发越界崩溃！
        // 错误写法：for (std::size_t i = history.size() - 1; i >= 0; --i) { ... }
        // 正确倒序遍历惯用法（i-- > 0 在判断 > 0 之后自减，空容器也 100% 安全）：
        for (std::size_t i = history.size(); i-- > 0;) {
            (void)history[i];
        }

        // 陷阱 2（被 -Wshadow 拦截）：手误多写了类型名 double，新建了局部变量遮蔽成员变量 kp_！
        // 错误写法：double kp_ = 25.0; // 函数一退出 kp_ 销毁，类成员 kp_ 依然是旧值！
        kp_ = 25.0;

        // 陷阱 3（被 -Wconversion / -Wsign-conversion 拦截）：若 raw_offset 为 -1，
        // 隐式转为无符号 size_t 会变成天文数字！必须先判非负再显式 static_cast
        if (raw_offset >= 0) {
            const auto safe_idx = static_cast<std::size_t>(raw_offset);
            (void)safe_idx;
        }
    }

private:
    double kp_{10.0};
};
```

### 2.3 自动化静态配套：`clang-format` 与 `clang-tidy`

除了编译器内建警告，现代 C++ 团队还标配两把自动化静态利器（进阶规则配置详见 [11 · 现代 C++ 最佳实践](../modern/11-Best-Practices.md)）：

- **`clang-format`（代码排版格式化器）**：在仓库根目录放置一份 `.clang-format` 配置文件并开启编辑器“保存时自动格式化”，彻底终结“左花括号换不换行、指针星号贴左边还是贴右边”的无意义人工争论。
- **`clang-tidy`（AST 语义静态分析器）**：它能读懂 C++ 抽象语法树，提前揪出编译器警告难以覆盖的深层语义漏洞——例如 `bugprone-dangling-handle`（捕获绑定了临时对象的悬垂 `std::string_view`）、`performance-unnecessary-value-param`（提醒把按值传递的大结构体改为 `const T&`）以及 `cppcoreguidelines-*` 规范违约。

---

## 3. 运行期动态探测器：Sanitizers 三剑客（ASan / UBSan / TSan）

### 3.1 致命认知误区：为什么 `-O0` 看似正常的代码，一开 `-O2` 就静默失控？

无数 C++ 新手都遭遇过这种“灵异事件”：调试模式（`-O0`，关闭优化）下单元测试跑了上百遍全都正常；一旦切到发布模式（`-O2` 或 `-O3`）准备上真机，程序突然输出荒诞结果甚至直接跳过 `if` 安全保护分支！不少人第一反应是怀疑“编译器有 Bug”。

真相恰恰相反——**是你的代码里潜伏了未定义行为（Undefined Behavior, UB），而现代优化器严格依据 ISO C++ 标准的一条核心铁律工作：“合法的 C++ 程序绝不会触发任何 UB”！** 请看下面这个经典的预测误差反例：

```cpp
// 灾难反例：先解引用指针，后补写判空分支！
double read_joint_unsafe(const double* sensor_ptr) {
    const double val = *sensor_ptr; // 第 1 行：此处已直接解引用 sensor_ptr！
    if (sensor_ptr == nullptr) {    // 第 2 行：程序员以为这里能兜底空指针
        return 0.0;
    }
    return val;
}
```

让我们钻进编译器 `-O2` 优化器的推理大脑：

1. 在第 1 行，程序无条件执行了 `*sensor_ptr`；
2. 根据 C++ 标准，解引用空指针属于 **UB（未定义行为）**；
3. 既然编译器有权假设 UB 绝不发生，那么执行完第 1 行存活下来的 `sensor_ptr` **在逻辑上 100% 不可能是 `nullptr`**；
4. 于是优化器判定第 2 行的 `if (sensor_ptr == nullptr)` 是恒假死代码，**直接把整个判空保护分支从生成的机器码里彻底删光**！同理，依赖“有符号 `int` 加法上溢变成负数”来检查整数溢出（`if (x + 100 < x)`），也会被 `-O2` 直接优化成恒假 `false`！

编译期静态检查无法看穿所有运行期动态输入组合。要在测试阶段将一切潜伏的内存破坏与 UB 连根拔起，现代 C++ 最强大的核武器就是编译器内建的**动态插桩探测器——Sanitizers（消毒器）三剑客**！

### 3.2 底层图解：AddressSanitizer（ASan）的影子内存与红区投毒

过去在没有保护的情况下，栈上数组 `double q[6]` 越界读取 `q[6]` 只会读到紧挨着的栈变量，操作系统根本不会报段错误（因为仍在合法栈页内）。**AddressSanitizer（ASan）** 通过编译期自动插桩，在每个栈变量、堆内存块与全局数组的前后两侧自动铺设**不可访问的“红区（Redzone）”**，并用每 8 字节对应 1 字节的**影子内存（Shadow Memory）**记录每一处内存的合法与中毒状态：

```text
正常编译栈布局（越界写 q[6] 会静默篡改邻近的 kp 变量，毫无报错！）：
+-----------------------------------------------+------------+
|               double q[0 .. 5]                | double kp  |
+-----------------------------------------------+------------+

开启 -fsanitize=address 后的插桩栈布局（越界触碰红区瞬间引爆拦截！）：
+-------------+---------------------------------+-------------+------------+
| 左红区(中毒) |         double q[0 .. 5]        | 右红区(中毒) | double kp  |
|  [0xF1 禁入] |          [0x00 合法读写]         |  [0xF3 禁入] | [0x00 合法] |
+-------------+---------------------------------+-------------+------------+
                                                       ^
                 一旦执行 q[6] = 1.5; 插桩指令先查影子内存发现 0xF3 毒标，
                 在内存被污染前的第一现场立即终止并打印精确到源码行号的调用栈！
```

同理，当一块堆内存被 `delete` 释放时，ASan 不会立刻将它归还复用，而是先放进隔离队列（Quarantine）并在影子内存中标上 **`0xFD`（已释放毒标）**——任何悬垂指针试图做释放后读写（Use-After-Free），都会当场现形！

### 3.3 手把手实战 Sanitizers 三剑客编译命令与互斥铁律

在日常开发与自动化 CI 门禁中，我们将三剑客分为**两组独立的编译测试目标**运行：

#### 1. 内存与未定义行为黄金组合（ASan + UBSan 同时开启）

**AddressSanitizer（ASan）** 与 **UndefinedBehaviorSanitizer（UBSan）** 彼此完全兼容，强烈建议在开发与单元测试构建中**合并为一条命令常态化开启**：

```bash
clang++ -std=c++20 -g -O1 -fno-omit-frame-pointer \
    -fsanitize=address,undefined \
    tests/test_pd_controller.cpp -o test_asan_ubsan
./test_asan_ubsan
```

请理解这条命令中每个配套参数的良苦用心：

- **`-g`**：在二进制中保留源码文件名与精确行号调试符号，让报错直接指出 `pd_controller.cpp:42` 而非一串冰冷的十六进制地址；
- **`-O1`**：开启轻量优化——既消除了 `-O0` 的冗余栈读写让测试运行飞快（仅比正常发布版慢约 2 倍），又不像 `-O3` 那样过度内联打乱行号；
- **`-fno-omit-frame-pointer`**：禁止编译器优化省略栈帧基址指针寄存器（`rbp` / `x29`），确保 ASan 在崩溃瞬间能沿着栈帧链条飞速回溯出完整、零残缺的函数调用栈！

#### 2. 多线程数据竞争独立探针（TSan 单独开启）

当模块涉及第 14 章的多线程并发（如 200 Hz 传感器接收线程与 1 kHz 控制线程共享状态）时，必须单独编译一个 **ThreadSanitizer（TSan）** 测试目标：

```bash
clang++ -std=c++20 -g -O1 -fno-omit-frame-pointer \
    -fsanitize=thread \
    tests/test_concurrent_state.cpp -o test_tsan
./test_tsan
```

我们将三剑客的职责边界与组合禁忌总结为工程速查表：

| 探测器名称与编译参数 | 核心捕获的致命运行期缺陷 | 性能开销与工程组合铁律 |
| :--- | :--- | :--- |
| **ASan** (`-fsanitize=address`) | 堆/栈/全局数组越界、释放后使用（Use-After-Free）、重复释放（Double Free）、堆内存泄漏（Linux 默认开启 LeakSanitizer） | 约 `2x` CPU 开销；**可与 UBSan 同时开启** |
| **UBSan** (`-fsanitize=undefined`) | 有符号整数溢出、除零、空指针解引用、非法移位（如移位位数为负或 `>=` 位宽，如 `1 << 32`；在 C++17 及更早标准中还包括左移负数与符号位溢出）、悬空引用绑定、枚举越界 | 极轻量（约 `1.2x`），**几乎零误报**；常驻搭配 ASan |
| **TSan** (`-fsanitize=thread`) | 多线程**数据竞争（Data Race）**、锁获取顺序反转引发的潜在死锁（Lock-Order Inversion） | 约 `5x–10x` 开销；**严禁与 ASan 同时开启！**（两者争夺不兼容的虚拟地址影子内存布局，编译会直接报错拒绝） |

### 3.4 系统级 C++ 高频 UB 与故障排查速查清单

遇到诡异崩溃或偶发数值跳变时，可对照下表按图索骥：

| 高频错误模式 | 机器人代码典型诱因 | 最有效的编译期 / 运行期防线 |
| :--- | :--- | :--- |
| **缓冲区越界 & 迭代器失效** | 原生数组下标越界；向 `std::vector` 执行 `push_back` 触发扩容搬家后，继续解引用旧元素指针或迭代器 | 开启 `-fsanitize=address`；用 `std::array` / `std::span` 替代裸数组，提前 `reserve()` |
| **悬垂视图 / 悬垂引用** | 函数返回局部栈变量的引用；Lambda 用 `[&]` 异步捕获已销毁栈变量；`string_view` / `span` 指向临时对象 | `clang-tidy` + `-fsanitize=address`（额外加 `-fsanitize-address-use-after-return=always`） |
| **有符号整数溢出 & 非法移位** | 32 位脉冲计数器累加溢出；解析 CAN 掩码时移位位数越界（如 `1U << 32` 或负移位量），或在 C++17 及更早标准中左移负数（注：C++20 起有符号左移按补码模 $2^N$ 定义，`(-1) << 1 == -2`、`1 << 31 == INT_MIN` 均不再是 UB，但位掩码仍应写无符号 `1U << 31` 以防符号扩展陷阱） | 开启 `-fsanitize=undefined`（C++17 下其 `-fsanitize=shift-base` 也会捕获有符号左移 UB）；计数器统一用 `int64_t` / `uint64_t`，位运算一律用无符号整型 |
| **多态基类漏写虚析构函数** | 通过 `std::unique_ptr<SensorBase>` 销毁派生类 `LidarDriver`，基类未标 `virtual ~SensorBase()` 导致派生资源泄漏且触发 UB | 开启 `-Wall`（含 `-Wnon-virtual-dtor`）；多态基类强制写 `virtual ~Base() = default;` |
| **多线程未同步读写** | 两个线程在无 `std::mutex` 且非 `std::atomic` 保护下同时读写同一个 `double` 状态（或误以为 `volatile` 能保证线程安全！） | 开启 `-fsanitize=thread`；使用锁守卫或无锁双缓冲原子索引 |
| **未初始化栈内存读取** | 声明 `double tau;` 或纯 POD `struct Cmd cmd;` 忘记赋初值就直接参与算术计算，每次运行读到随机栈残留垃圾字节 | 开启 `-Wall`；坚持声明即用 `{}` 初始化（如 `double tau{0.0};`、类内成员默认初始值） |

---

## 4. 科学排障纪律：最小复现（MRE）、断言边界与 LLDB / GDB 调试流

### 4.1 破除“霰弹枪式盲改”：四步最小可复现排障流

面对偶发 Bug 时，认知心理学揭示新手最容易跌入的陷阱是**“霰弹枪式调试（Shotgun Debugging）”**——不搞清根因，凭猜测同时改动三四处参数、加几个 `sleep` 碰运气重跑；一旦表面现象暂时消失就以为修好了，实则只是改变了线程调度时序把雷埋得更深。

专业系统工程师严格遵循**四步科学排障闭环**：

1. **锁死确定性复现条件**：保存触发故障时的传感器录制包（Bag / CSV 日志）并固定随机数种子（Seed），把“跑半小时偶发一次”变成“一键必现”。
2. **二分裁剪最小可复现案例（Minimal Reproducible Example, MRE）**：剥离无关的通信与渲染外围，将复现代码压缩到几十行独立输入输出——90% 的隐蔽逻辑错误在剥离到 MRE 的过程中就已经水落石出。
3. **借助 Sanitizer 与调试器锁定“首次违约点（First Failure）”**：崩溃现场（Symptom）往往滞后于真正的病因（Root Cause，例如 100 步前某次逆解算出了 `NaN`，传了三层才在矩阵求逆时崩溃）。沿着数据流向前二分打断点或插入不变量检查，揪出状态第一次偏离物理契约的那一行。
4. **固化为自动化回归测试**：修复代码后，**必须把刚刚构造的 MRE 写成一条永久保留的单元测试用例**，防止未来重构时老病复发。

### 4.2 严守 `assert` 调试断言与运行期硬检查的生死红线

标准库 `<cassert>` 提供的宏 `assert(expr)` 是检验**内部代码逻辑不变量（Invariant）**的利器——例如你写完排序去重函数后断言 `assert(result.size() <= input.size());`。

但请务必把下面这条底层规则刻进骨子里：**当构建系统开启发布优化模式（如 CMake `Release` 构建默认定义宏 `-DNDEBUG`）时，预处理器会把全项目所有的 `assert(...)` 宏替换为空白，连括号里面的表达式都不会执行！** 由此导出两条绝对红线：

```cpp
#include <cassert>
#include <cmath>

bool enable_motor_power() { /* 向硬件发送上电报文 */ return true; }

void control_entry(double external_target_rad) {
    // 红线 1：严禁在 assert 内部调用任何带业务副作用的函数！
    // 灾难写法：assert(enable_motor_power()); // Debug 下正常上电，一编 Release 整行消失，电机根本没上电！
    const bool powered = enable_motor_power();
    assert(powered);
    (void)powered;

    // 红线 2：严禁用 assert 校验外部不可信输入（传感器报文、网络指令、配置文件）！
    // 灾难写法：assert(std::isfinite(external_target_rad)); // Release 下保护被剥离，NaN 直冲电机！
    // 正确写法：使用在 Debug 与 Release 下永远保留的运行期硬分支拦截外部异常输入
    if (!std::isfinite(external_target_rad)) {
        return; // 安全拒收并记录故障码
    }
}
```

### 4.3 终端交互调试器实战：GDB（Linux）与 LLDB（macOS）核心命令对照

当需要暂停程序逐行观察寄存器与栈帧状态时，Linux 平台主力使用 **GDB**，macOS（Apple Clang）与 LLVM 工具链主力使用 **LLDB**。使用前请确保编译时加上了 **`-g`** 标志（如 `clang++ -std=c++20 -g -O0 app.cpp -o app`），随后启动 `lldb ./app`（或 `gdb ./app`）。两者的核心高频命令几乎一一对应：

| 调试动作意图 | LLDB 命令（macOS / Clang 首选） | GDB 命令（Linux / GCC 常用） | 排障实战说明 |
| :--- | :--- | :--- | :--- |
| **按函数或行号下断点** | `b step_servo` 或 `b main.cpp:42` | `b step_servo` 或 `b main.cpp:42` | 程序运行到该行执行前自动挂起 |
| **设置条件断点** | `b main.cpp:42 -c "step == 500"` | `b main.cpp:42 if step == 500` | 排查 1 kHz 循环第 500 步才出错的神器，无需手动按 500 次回车！ |
| **启动运行程序** | `r`（可跟命令行参数 `r --sim`） | `r`（`run`） | 从头启动被调试进程 |
| **单步步过 / 单步步入** | `n`（步过函数）/ `s`（钻进函数内部） | `n`（`next`）/ `s`（`step`） | 精细追踪分支走向与内部计算 |
| **恢复继续执行** | `c`（`continue`） | `c`（`continue`） | 全速继续跑，直到命中下一个断点或崩溃 |
| **打印变量或实时算式** | `p q_curr` 或 `p kp * err` | `p q_curr` 或 `p kp * err` | 直接求值观察当前栈帧内任意 C++ 表达式 |
| **崩溃栈回溯（救命命令！）** | `bt`（全线程用 `bt all`） | `bt`（全线程用 `thread apply all bt`） | 遇到段错误或 `abort` 停住时第一时间敲 `bt`，看清完整调用链！ |
| **切换栈帧检查上层调用者** | `f 2`（跳到第 2 层栈帧）或 `up`/`down` | `f 2`（`frame 2`）或 `up`/`down` | 跳回调用方栈帧，查看当初到底传了什么参数进来 |

---

## 5. 性能工程铁律：先 Profile 再优化，缓存局部性高于奇技淫巧

### 5.1 拒绝盲目“微操”：五步性能调优闭环与单调时钟基准规范

计算机科学宗师 Donald Knuth 留有一句名言：*“不成熟的过早优化是万恶之源。”* 许多初学者喜欢在无关紧要的配置解析代码里把 `x / 2` 改成移位 `x >> 1`（现代编译器早已自动完成这类窥孔优化），却对真正拖慢控制环 100 倍的每帧动态堆分配视而不见。

系统级 C++ 的性能调优必须严格遵循**五步实证闭环**：

1. **正确性与不变量优先**：先通过全部边界单元测试与 ASan/UBSan 门禁——把错误结果算得再快也毫无工程价值。
2. **在目标发布级别建立基准（Benchmark）**：**必须在 `-O2`（或 `-O3`）下测量耗时**！在 `-O0` 下测耗时毫无意义，因为模板与 `std::span` / `std::array` 的大量调试包装尚未内联消除，测出的热点全是不真实的假象。
3. **使用剖析器定位真热点（Profiling）**：借助 Linux `perf`、macOS Instruments（Time Profiler）或机器人实时可视化剖析器 **Tracy** 生成火焰图（Flame Graph），找出消耗了 80% CPU 时间的 20% 核心热路径。
4. **结构化精准优化**：按收益从高到低依次优化 **算法复杂度（`O(n^2)` 降为 `O(n log n)` 或 `O(n)`） → 内存连续性与缓存局部性 → 消除热路径动态堆分配（提前 `reserve()` 或改用栈上 `std::array`） → 零拷贝视图（`std::span`）与锁争用消除**。
5. **同基准复测验证**：用数据证明优化确实带来了可观加速，且未破坏任何回归测试。

在代码中手写微基准计时器时，必须遵守**两条硬规范**：

- **时钟铁律：一律使用单调时钟 `std::chrono::steady_clock`，严禁使用 `system_clock`！** 因为操作系统后台的 NTP 网络校时服务可能随时把系统挂钟时间向前或向后拨动几毫秒，导致 `system_clock` 测出荒谬的负数耗时；唯有 `steady_clock` 像物理秒表一样保证严格单调递增。
- **防死代码消除铁律（Anti-Dead-Code Elimination）**：如果循环算出结果后既不返回也不打印，`-O2` 编译器一眼看穿“算了也没人用”，会直接把整段 10,000 次循环删成空操作，让你测出虚假的 `0 ns`！务必将每步输出累加进校验和（Checksum）并在计时结束后打印或校验。

### 5.2 硬件物理真相：64 字节缓存行（Cache Line）如何碾压指针链表

为什么哪怕同样是 `O(n)` 遍历 10,000 个三维激光点，`std::vector<Point3D>` 往往比链表 `std::list<Point3D>` 快 **10 到 30 倍**？答案藏在现代 CPU 的存储器物理鸿沟中（深入硬件原理见 [02 · 计算机体系结构与操作系统](../../cs-foundations/02-计算机体系结构与操作系统.md)）：

```text
std::vector 连续内存布局（硬件预取器一次搬入 64 字节 Cache Line，L1 缓存命中仅 ~1 ns！）：
+---------+---------+---------+---------+---------+---------+
| Point 0 | Point 1 | Point 2 | Point 3 | Point 4 | Point 5 |  ---> 顺序横扫，流水线满载
+---------+---------+---------+---------+---------+---------+

std::list 链表离散堆布局（每次 next 指针跳转都可能跨页触发缓存未命中，等主存需 ~80 ns！）：
[Node 0 | * ] ------> (跨堆远跳) ------> [Node 1 | * ] ------> (跨堆远跳) ------> [Node 2]
```

现代 CPU 从主存（DRAM）读数据时，从来不是只拿 4 个字节，而是每次按 **64 字节缓存行（Cache Line）** 成批搬运进高速缓存（L1 Cache 访问约 `1 ns`，而主存未命中高达 `70–100 ns`）。连续排列的 `std::array` 与预分配好容量的 `std::vector` 能让硬件预取器（Hardware Prefetcher）提前把下一批关节或点云数据装进 L1 缓存；加上在非实时初始化阶段调用 `vec.reserve(N)` 一次性备齐内存，就能在运行期彻底消灭动态扩容拷贝与分配器抖动！

---

## 6. 具身综合实战：真机上线前的 6 轴实时伺服安全门禁微核

现在，让我们把整套 `cpp/core` 16 章的工程功力融汇为一炉，编写一段**真机使能前的机械臂 6 轴力矩控制器自动化安全门禁自检微核（`preflight_safety_gate.cpp`）**！

在真实人形机器人或协作臂研发中，任何一段控制代码合并进主干或刷入实机前，都必须自动闯过两道关卡：
1. **确定性边界与故障注入门禁**：使用强类型物理量（`NewtonMeters`）与 `[[nodiscard]]` 防误用契约，验证常规跟踪、饱和限幅后置不变量（$|\tau_i| \le \tau_{\max}$）、**单轴传感器断线喷出 `NaN` 时的零延迟全臂切力矩保护**，以及急停锁死契约；
2. **微秒级实时预算门禁**：使用 `std::chrono::steady_clock` 连续实测 10,000 步 6 自由度闭环（零堆分配纯栈 `std::array`），验证平均单步耗时远低于 1 kHz 控制周期预算，并通过累加校验和杜绝优化器死代码消除。

```cpp
#include <algorithm>
#include <array>
#include <cassert>
#include <chrono>
#include <cmath>
#include <cstddef>
#include <iomanip>
#include <iostream>
#include <limits>

namespace robot_gate {

// 强类型物理量包装：从编译期杜绝“弧度、角速度、力矩”传反顺序
struct Radians { double value; };
struct RadPerSec { double value; };
struct NewtonMeters { double value; };

enum class GateStatus {
    Ok,
    EmergencyStopped,
    SensorNanFault
};

struct StepResult {
    GateStatus status;
    std::array<double, 6> torques_nm;
};

// [[nodiscard]] 强制调用方必须检查安全状态，严禁忽略返回值；noexcept 承诺热路径绝不抛异常
[[nodiscard]] StepResult step_servo_6dof(
    const std::array<double, 6>& q_curr_rad,
    const std::array<double, 6>& q_target_rad,
    const std::array<double, 6>& dq_curr_rad_s,
    double kp,
    double kd,
    NewtonMeters max_torque,
    bool estop_active) noexcept {

    StepResult out{GateStatus::Ok, {0.0, 0.0, 0.0, 0.0, 0.0, 0.0}};
    if (estop_active) {
        out.status = GateStatus::EmergencyStopped;
        return out;
    }

    for (std::size_t i = 0; i < 6; ++i) {
        // 运行期硬防线（绝不用会被 -DNDEBUG 剥离的 assert！）：拦截任何 NaN / Inf 污染
        if (!std::isfinite(q_curr_rad[i]) || !std::isfinite(q_target_rad[i]) ||
            !std::isfinite(dq_curr_rad_s[i])) {
            out.status = GateStatus::SensorNanFault;
            out.torques_nm.fill(0.0); // 任一轴出现非有限浮点数，全臂 6 轴立即清零力矩！
            return out;
        }
        const double raw_tau = kp * (q_target_rad[i] - q_curr_rad[i]) - kd * dq_curr_rad_s[i];
        out.torques_nm[i] = std::clamp(raw_tau, -max_torque.value, max_torque.value);
    }
    return out;
}

void run_preflight_unit_tests() {
    constexpr NewtonMeters kMaxTau{35.0};
    const std::array<double, 6> zeros{0.0, 0.0, 0.0, 0.0, 0.0, 0.0};
    const std::array<double, 6> target_small{0.1, -0.1, 0.2, 0.0, 0.05, -0.05};
    const std::array<double, 6> target_huge{5.0, -5.0, 5.0, -5.0, 5.0, -5.0};

    // 边界 1：常规小误差跟踪精度验证
    const StepResult r1 = step_servo_6dof(zeros, target_small, zeros, 100.0, 5.0, kMaxTau, false);
    assert(r1.status == GateStatus::Ok);
    assert(std::abs(r1.torques_nm[0] - 10.0) < 1e-9);

    // 边界 2：巨大偏差下的对称饱和限幅后置不变量 (|tau_i| <= 35.0 Nm)
    const StepResult r2 = step_servo_6dof(zeros, target_huge, zeros, 100.0, 5.0, kMaxTau, false);
    assert(r2.status == GateStatus::Ok);
    for (double tau : r2.torques_nm) {
        assert(std::isfinite(tau) && std::abs(tau) <= kMaxTau.value);
    }
    assert(std::abs(r2.torques_nm[0] - 35.0) < 1e-9 && std::abs(r2.torques_nm[1] + 35.0) < 1e-9);

    // 边界 3：模拟 3 号关节编码器断线注入 quiet_NaN，验证全臂零力矩熔断保护
    std::array<double, 6> corrupted = zeros;
    corrupted[3] = std::numeric_limits<double>::quiet_NaN();
    const StepResult r3 = step_servo_6dof(corrupted, target_small, zeros, 100.0, 5.0, kMaxTau, false);
    assert(r3.status == GateStatus::SensorNanFault);
    for (double tau : r3.torques_nm) {
        assert(tau == 0.0);
    }

    // 边界 4：硬件急停信号触发契约验证
    const StepResult r4 = step_servo_6dof(zeros, target_huge, zeros, 100.0, 5.0, kMaxTau, true);
    assert(r4.status == GateStatus::EmergencyStopped && r4.torques_nm[0] == 0.0);

    std::cout << "[GATE 1/2] 4 组边界与故障注入不变量测试: PASS\n";
}

void run_realtime_budget_benchmark() {
    constexpr std::size_t kIterations = 10000;
    constexpr NewtonMeters kMaxTau{35.0};
    std::array<double, 6> q{0.0, 0.1, -0.1, 0.2, -0.2, 0.05};
    const std::array<double, 6> q_des{0.2, 0.0, 0.1, 0.0, 0.0, 0.0};
    const std::array<double, 6> dq{0.01, -0.02, 0.01, 0.0, -0.01, 0.0};

    double checksum = 0.0;
    const auto t0 = std::chrono::steady_clock::now();
    for (std::size_t step = 0; step < kIterations; ++step) {
        const StepResult res = step_servo_6dof(q, q_des, dq, 120.0, 8.0, kMaxTau, false);
        checksum += res.torques_nm[step % 6];
        q[0] = 0.00001 * static_cast<double>(step % 100); // 微扰输入，防止循环被外提折叠
    }
    const auto t1 = std::chrono::steady_clock::now();

    const auto total_us = std::chrono::duration_cast<std::chrono::microseconds>(t1 - t0).count();
    // 1 kHz 控制周期为 1000 us；10000 步纯算子总耗时必须稳居 100000 us（平均 <10 us/步）以内
    const bool budget_ok = (total_us < 100000);
    assert(budget_ok);

    std::cout << std::fixed << std::setprecision(4);
    std::cout << "[GATE 2/2] 10000 步 6-DOF 实时预算门禁 (<10 us/step): "
              << (budget_ok ? "PASS" : "FAIL")
              << " | 校验和=" << checksum << "\n";
}

} // namespace robot_gate

int main() {
    robot_gate::run_preflight_unit_tests();
    robot_gate::run_realtime_budget_benchmark();
    std::cout << "[READY   ] 静态契约、动态探针与实时预算全部通过，允许解锁真机使能！\n";
    return 0;
}
```

我们使用严苛警告升级（`-Werror`）叠加 **ASan + UBSan 双动态探测器**编译并执行验证：

```bash
clang++ -std=c++20 -g -O1 -Wall -Wextra -Wpedantic -Wconversion -Wshadow -Werror \
    -fsanitize=address,undefined -fno-omit-frame-pointer \
    preflight_safety_gate.cpp -o preflight_safety_gate
./preflight_safety_gate
```

终端精确输出：

```text
[GATE 1/2] 4 组边界与故障注入不变量测试: PASS
[GATE 2/2] 10000 步 6-DOF 实时预算门禁 (<10 us/step): PASS | 校验和=50025.3200
[READY   ] 静态契约、动态探针与实时预算全部通过，允许解锁真机使能！
```

恭喜你！到这里，你已经走完了 `cpp/core` 全部 16 章的完整征途——从第一行 `#include <iostream>` 起步，到如今能够写出零警告、零堆分配、带静态强类型护栏与动态 Sanitizer 验证的实时机器人控制微核！

---

## 7. 具身连接点：从本章通往机器人技术栈

- **正式开启 `cpp/modern` 进阶分册**：打牢核心底座与工程纪律后，下一站请直接前往 [01 · 迈向现代 C++](../modern/01-Towards-Modern-Cpp.md) 与 [11 · 现代 C++ 最佳实践](../modern/11-Best-Practices.md)，深入学习 C/C++ 底层驱动 ABI 封装、编译期元编程、无锁原子内存序以及 `CMakePresets` + GoogleTest + CI 完整流水线。
- **衔接 ROS 2 与硬件控制框架 `ament_cmake`**：你在本章掌握的现代 CMake `add_library` / `target_include_directories` / `target_link_libraries` Target 范式，正是编写 ROS 2 `ros2_control` 硬件接口插件 `CMakeLists.txt` 的原装母语，详见 [03 · ROS 2、DDS 通信与控制系统](../../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md)。
- **真机硬实时抖动剖析与缓存行对齐**：本章的缓存局部性与 `steady_clock` 预算门禁，将在 [02 · 实时控制与 C++20](../../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 与 [05 · 生产级软件工程](../../cs-foundations/05-生产级软件工程.md) 中扩展为 Linux `PREEMPT_RT` 锁内存（`mlockall`）与微秒级延迟直方图监控。

---

## 8. 常见误区

- **误以为编译加上 `-Wall` 就开启了所有警告**：`-Wall` 漏掉了无符号比较、隐式精度截断与变量遮蔽等高危陷阱，工程门禁应至少配齐 `-Wall -Wextra -Wpedantic -Wconversion -Wshadow`。
- **试图在同一条命令里写 `-fsanitize=address,thread`**：ASan 与 TSan 的底层影子内存映射彼此冲突，无法共存于同一可执行文件中；正确做法是拆分为 `asan+ubsan` 与 `tsan` 两条独立测试任务。
- **把带业务副作用的调用或外部输入校验写进 `assert(...)`**：发布构建（`-DNDEBUG`）会彻底删空所有 `assert` 语句，导致副作用代码蒸发、外部脏数据（如传感器 `NaN`）长驱直入。
- **在 `-O0` 无优化模式下做性能基准测试，或用 `system_clock` 测耗时**：`-O0` 保留了大量未内联的包装栈帧，测出的热点严重失真；计时应开启 `-O2` 并统一使用单调时钟 `std::chrono::steady_clock`，同时消费计算结果防止死代码消除。
- **在头文件中贪图省事写 `using namespace std;` 或使用全局 `include_directories`**：这会污染所有下游模块的命名空间与依赖边界，务必坚持头文件自包含与现代 CMake `target_*` 靶向属性配置。
- **到处滥用全局 Singleton 单例共享机器人状态**：跨文件全局单例极易触发静态初始化顺序未定义行为（SIOF）且让单元测试无法隔离重置，优先通过构造函数显式注入依赖引用。

---

## 小结

- 工业级 C++ 工程采用 `include/`（自包含公开接口）+ `src/`（内部实现）+ `tests/`（自动化验证）目录解耦，配合现代 CMake 基于 **Target** 的 `PRIVATE` / `PUBLIC` / `INTERFACE` 精确依赖传递。
- 遵循 **C++ Core Guidelines**：用强类型结构体与 `enum class` 消除参数顺序与布尔开关误用，坚持全面 `const` 正确性与 `[[nodiscard]]` 返回状态强制检查，优先采用 **RAII Guard** 管理资源生命周期。
- 建立三道自动化质量防线：编译期 `-Wall -Wextra -Wpedantic -Wconversion -Wshadow -Werror` 严格门禁 + `clang-tidy` 静态扫描 + 运行期 **ASan/UBSan**（内存与 UB）及独立 **TSan**（并发竞争）动态探测。
- 排障遵循“确定性复现 → 最小可复现案例（MRE）→ LLDB/GDB `bt` 与 Sanitizer 锁定首次违约点 → 固化回归测试”闭环；性能调优遵循“正确性先行 → `-O2` + `steady_clock` 剖析热点 → 连续内存缓存友好优化 → 复测验证”。

---

## 练习与参考答案

1. **在 `preflight_safety_gate.cpp` 中，4 组单元测试与 ASan/UBSan 全部绿灯通过后，能否宣称“该控制器在一切工程场景下绝对零 Bug”？若下游新需求要求支持 7 自由度冗余机械臂，应如何利用现代 C++ 零开销扩展？**
   - **参考答案**：不能宣称绝对零 Bug。动态测试与 Sanitizer 只能证明**已被测试用例实际执行到的代码路径与输入组合**未触发越界或 UB，仍需结合数学不变量分析、模糊测试（Fuzzing）与并发压力测试覆盖极端边界。若扩展支持任意自由度，可将硬编码长度 `6` 升级为非类型模板参数 `template <std::size_t N>` 接收 `const std::array<double, N>&`，在保持 100% 栈分配与编译期边界安全的同时零开销适配 6 轴、7 轴或 12 轴双足机器人。
2. **为什么一段潜伏了空指针解引用或有符号整数溢出的 C++ 代码，在 `-O0` 下看似运行正常，一旦开启 `-O2` 发布优化后却突然跳过后面的 `if` 安全保护分支？**
   - **参考答案**：因为 ISO C++ 标准授权编译器优化器假设“合法程序绝不会发生未定义行为（UB）”。一旦前文无条件执行了 `*ptr`（解引用空指针为 UB）或 `x + 100 < x`（有符号整数溢出为 UB），`-O2` 优化器就会反向逻辑推导出 `ptr` 必定非空、`x + 100 < x` 必定为假，进而将后续的判空或防溢出保护分支当作不可达死代码直接从机器码中删除。必须在测试阶段开启 `-fsanitize=address,undefined` 提前揪出并消灭一切 UB。
3. **在传感器报文解析函数中写 `assert(packet_len <= 64); std::memcpy(buf, pkt, packet_len);` 存在什么致命安全漏洞？应如何修正？**
   - **参考答案**：`assert` 仅用于调试期检验内部逻辑不变量；一旦项目以发布模式（定义 `-DNDEBUG` 宏）编译，整条 `assert(packet_len <= 64);` 会被预处理器彻底剥离，此时外部损坏或超长的硬件报文将直接触发 `memcpy` 缓冲区溢出！凡是校验外部输入或硬件状态，必须改用永不剥离的运行期分支 `if (packet_len > sizeof(buf)) { return ErrorCode::InvalidLength; }`。
4. **现代 CMake 中 `target_include_directories(my_lib PUBLIC include)` 与改为 `PRIVATE include` 有何本质区别？**
   - **参考答案**：声明为 `PUBLIC` 表示 `include/` 目录下的头文件既是编译 `my_lib` 自身实现时需要的，也是对外公开 API 契约的一部分——任何通过 `target_link_libraries(app PRIVATE my_lib)` 链接它的下游目标 `app` 都会**自动继承**该头文件搜索路径；若改为 `PRIVATE`，则只有 `my_lib` 内部 `.cpp` 能找到 `include/`，下游 `app` 包含其公开头文件时会报找不到文件错误。

---

## 参考与来源

- [C++ Core Guidelines — Bjarne Stroustrup & Herb Sutter](https://isocpp.github.io/CppCoreGuidelines/CppCoreGuidelines)
- [Clang 20 Documentation — AddressSanitizer](https://clang.llvm.org/docs/AddressSanitizer.html)
- [Clang 20 Documentation — UndefinedBehaviorSanitizer](https://clang.llvm.org/docs/UndefinedBehaviorSanitizer.html)
- [Clang 20 Documentation — ThreadSanitizer](https://clang.llvm.org/docs/ThreadSanitizer.html)
- [CMake Official Tutorial — Usage Requirements (`PUBLIC` / `PRIVATE` / `INTERFACE`)](https://cmake.org/cmake/help/latest/guide/tutorial/Adding%20Usage%20Requirements%20for%20a%20Library.html)
- [LLDB Official Tutorial — GDB to LLDB Command Map](https://lldb.llvm.org/use/map.html)
- [cppreference — `std::chrono::steady_clock`](https://en.cppreference.com/w/cpp/chrono/steady_clock)
