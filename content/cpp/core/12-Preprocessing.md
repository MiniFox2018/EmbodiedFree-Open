# 12 · 预处理、头文件工程与宏排雷：构建具身多文件骨架

> **学习目标**：透彻理解 C++ 预处理器“编译前纯文本拼装”与翻译单元（Translation Unit）的底层边界，熟练掌握 `#include <...>` 与 `"..."` 查找规则、头文件自包含准则、Include Guard 与 `#pragma once` 规范及跨文件 ODR 链接冲突解法；掌握前置声明（Forward Declaration）编译解耦判据，识破 `#define SQR(x) x*x` 的优先级坍塌与重复求值 UB 陷阱并全面迁移至 `constexpr` 与 `enum class`；合理运用条件编译与 `std::source_location` 实现机器人仿真与真机硬件（Sim2Real）编译期隔离。

> **前置建议**：建议先完成 [01 · 基础语法与运行环境](./01-Fundamentals.md)、[03 · 函数与传参机制](./03-Functions.md) 与 [11 · 模板与编译期泛型](./11-Templates.md)。可对照 Python 分册 [06 · 模块、包、虚拟环境与依赖管理](../../python-core/06-Modules-and-Packages.md) 体会预编译文本拷贝与运行时模块加载的根本差异。

---

## 1. 预处理器的本质：编译启动前的“纯文本剪切粘贴机”

### 1.1 四阶段构建回望与翻译单元（Translation Unit）

当你敲下 `clang++ main.cpp -o robot_app` 时，在真正的 C++ 编译器出场检查变量类型、作用域和语法树**之前**，有一个名叫**预处理器（Preprocessor）**的先行官会先把你的源文件从头到尾扫一遍。它只认得以井号 `#` 开头的预处理指令（注意预处理指令末尾**不加分号 `;`**！），干的活极其纯粹粗暴——**纯文本级别的复制粘贴、查找替换与段落裁剪**：

```text
  [ joint.hpp ] + [ pid.hpp ] + [ main.cpp ]
                       │
                       v  阶段 1：预处理器 (clang++ -E) —— 完全不懂 C++ 语法与作用域！
            =====================================================
            1. 把 #include 指向的文件全文原封不动复制粘贴到当前行
            2. 把所有 #define 宏名字机械替换成对应字符序列
            3. 删掉 #if / #ifdef 条件为假的整段源码及所有注释
            =====================================================
                       │
                       v  产出一个合并后的纯文本巨型流：翻译单元 (Translation Unit, .ii)
              [ C++ 编译器前端/后端 ] --> [ 目标文件 main.o ] --> [ 链接器合并多个 .o ]
```

你可以在任何时候通过编译器的 `-E` 标志（只运行预处理并把结果打印出来），亲眼目睹短短 5 行的 `#include <iostream>` 展开后竟然有两万多行代码！理解了**“每个 `.cpp` 文件连同它展开的所有头文件构成一个彼此隔离的翻译单元”**，你就拿到了解开一切多文件报错谜团的总钥匙。

### 1.2 跨语言认知锚点：为什么 C++ `#include` 绝不是 Python 的 `import`？

从 Python 转学 C++ 的同学最容易用 `import` 的直觉去套 `#include`，结果处处碰壁。请建立清晰的跨语言对立模型：

- **Python 的 `import kinematics`**：是在**程序运行期**加载模块对象，并在 `sys.modules` 字典里做好登记；哪怕十个文件反复 `import kinematics`，模块代码也只执行一次，且名字安全隔离在 `kinematics.xxx` 命名空间里。
- **C++ 的 `#include "kinematics.hpp"`**：是在**编译开始前**把 `kinematics.hpp` 里的每一个字符**物理拷贝粘贴**到当前位置！这就直接引出了两条严酷后果：
  1. 如果同一个 `.cpp` 直接或间接 `#include` 了两次同一个无保护头文件，里面的 `struct` 就会在同一份翻译单元里被声明两遍，当场引发重定义编译错误；
  2. **绝对禁止在 `.hpp` 头文件顶层写 `using namespace std;`！** 一旦你在头文件写了这句话，所有包含该头文件的几十个 `.cpp` 源文件都会被迫在不知情的情况下把整个 `std` 命名空间倾倒进全局作用域，引发灾难性的名字碰撞。

---

## 2. `#include` 搜索规则、重复包含灾难与 Include Guard

### 2.1 `<...>` 与 `"..."` 的查找分工及“头文件自包含”铁律

`#include` 支持尖括号与双引号两种写法，编译器查找头文件的目录顺序截然不同：

- **`#include <vector>`（尖括号）**：直接去编译器内置的**标准库系统目录**以及构建命令行通过 `-I/path/to/eigen` 指定的**外部第三方库目录**查找。标准库与外部依赖库一律用 `<...>`。
- **`#include "motor_hal.hpp"`（双引号）**：**优先从当前源文件所在的本地相对目录（或项目内部头文件目录）查找**；若找不到，再回退去系统与 `-I` 目录查找。你自己项目编写的头文件一律用 `"..."`。

在大型机器人工程中，请恪守**头文件自包含（Self-Contained Header）**黄金准则：每一个 `.hpp` 文件都必须自己 `#include` 它用到的全部类型头文件（如用到了 `std::uint32_t` 就必须自己 `#include <cstdint>`），绝不能指望调用者在包含它之前“碰巧先包含了 `<cstdint>`”。**检验自包含最简单的技巧：在每个 `motor_hal.cpp` 的第 1 行永远最先写 `#include "motor_hal.hpp"`，空一行再写标准库 `<iostream>` 等**——只要 `motor_hal.hpp` 漏了任何依赖，编译器第一秒就会揪出来！

### 2.2 菱形重复包含灾难与 Include Guard / `#pragma once` 标准写法

哪怕你自己从不在一个文件里手滑写两遍相同的 `#include`，只要项目超过三个文件，就必然会遇到**间接菱形重复包含**：

```text
                [ vec3.hpp ]  (定义了 struct Vec3 { double x, y, z; };)
                 /        \
   #include "vec3.hpp"    #include "vec3.hpp"
               /            \
        [ imu.hpp ]      [ arm_fk.hpp ]
               \            /
                \          /  (robot_main.cpp 同时需要 IMU 和机械臂正运动学)
             [ robot_main.cpp ]
    --> 预处理展开后，struct Vec3 在 robot_main 翻译单元里出现了整整两遍！
    --> 编译直接报错：error: redefinition of 'Vec3'
```

为了彻底消灭同一翻译单元内的重复展开，**你新建的每一个 `.hpp` 头文件都必须穿上防重护甲**。行业有两种标准写法：

#### 1. ISO C++ 100% 标准可移植方案：Include Guard（宏防重卫士）

```cpp
#ifndef EMBODIED_CORE_VEC3_HPP
#define EMBODIED_CORE_VEC3_HPP

struct Vec3 {
    double x{};
    double y{};
    double z{};
};

#endif // EMBODIED_CORE_VEC3_HPP
```

顺着预处理器的眼光走一遍就能秒懂它的精妙：

- **第 1 次在 `imu.hpp` 里展开 `vec3.hpp`**：检查 `#ifndef EMBODIED_CORE_VEC3_HPP`（“如果还没定义过这个宏名”），条件成立！紧接着第 2 行 `#define EMBODIED_CORE_VEC3_HPP` 立刻登记该宏名，并保留下面的 `struct Vec3`。
- **第 2 次在 `arm_fk.hpp` 里又遇到 `vec3.hpp`**：再次检查 `#ifndef EMBODIED_CORE_VEC3_HPP`，发现刚才已经定义过了！条件为假，预处理器直接把中间直到 `#endif` 的全部内容一键裁剪为空白，`struct Vec3` 绝不会被定义第二次！

> **命名小贴士**：Include Guard 宏名必须全工程唯一（通常拼上 `项目名_模块名_文件名_HPP`），且**严禁以双下划线 `__VEC3_H` 或单下划线加大写字母 `_VEC3_H` 开头**——根据 C++ 国际标准，这类名字是编译器与标准库内部专属保留标识符，用户占用属于未定义行为！

#### 2. 现代编译器简洁方案：`#pragma once`

```cpp
#pragma once

struct Vec3 {
    double x{};
    double y{};
    double z{};
};
```

在文件第一行写 `#pragma once`，GCC、Clang 与 MSVC 三大主流编译器均会自动记录该物理文件，在同一翻译单元内绝不二次打开，既省去了手敲三行宏名防拼错的麻烦，又能略微加快文件扫描速度。唯一需知悉的边界是：`#pragma once` 虽已被业界事实通用，但尚未写入 ISO C++ 语言标准正文，在极少数复杂的网络挂载盘硬链接或构建缓存复制同一文件副本时偶有识别盲区；对可移植性要求极高的基础库（如 ROS 2 核心层）常坚持标准 `#ifndef` 卫士或两者并用。

### 2.3 头号链接误区：为什么加了 Include Guard 还是报 `multiple definition`？

这是新手从单文件迈向多文件工程时十有八九会栽跟头的深坑！有人在带了完美 `#ifndef` 保护的 `config.hpp` 里写了一行全局变量或普通函数：

```cpp
// config.hpp（错误示范！）
#ifndef ROBOT_CONFIG_HPP
#define ROBOT_CONFIG_HPP

int g_control_hz = 1000;                  // 危险：非 const 全局变量定义！
double deg_to_rad(double d) {             // 危险：未加 inline 的普通函数定义！
    return d * 3.141592653589793 / 180.0;
}

#endif
```

当 `sensor.cpp` 和 `main.cpp` 同时 `#include "config.hpp"` 时：编译阶段各自风平浪静，链接阶段却轰然报错 **`multiple definition of 'g_control_hz'` 与 `'deg_to_rad'`**！

**为什么 Include Guard 没拦住？** 因为预处理器是按每个 `.cpp` **分开独立运行**的！编译 `sensor.cpp` 时宏是全新的，放行生成一份 `g_control_hz` 塞进 `sensor.o`；编译 `main.cpp` 时预处理器早就重启清空了记忆，宏又是全新的，再次放行生成第二份 `g_control_hz` 塞进 `main.o`！链接器合并两个 `.o` 时撞见两个同名全局实体，违反了 C++ **单一定义规则（One Definition Rule, ODR）**！

请牢记**什么代码才能合法写进 `.hpp` 头文件被多个 `.cpp` 共享**：

1. **类型定义与函数声明**：`struct`/`class` 定义、`enum class`、类型别名 `using`、不带函数体的函数声明 `double deg_to_rad(double d);`（函数体放进唯一一个 `.cpp`）。
2. **编译期常量（C++17 起标准写法）**：加上 **`inline constexpr`**，如 `inline constexpr int kControlHz = 1000;`——链接器看到 `inline` 标记会自动把多个 `.o` 里的同名常量合并为唯一实体。
3. **短小的内联/编译期函数**：加上 **`inline`** 或 **`constexpr`**（`constexpr` 函数自带隐式 `inline` 属性！），以及类定义花括号内部直接实现的成员函数、第 11 章学过的 `template` 模板。
4. **跨文件共享的可修改全局变量（尽量少用）**：头文件中只写 `extern int g_estop_flag;`（仅声明不分配内存），然后在唯一一个 `.cpp` 里写 `int g_estop_flag = 0;` 真正定义它。

---

## 3. 前置声明（Forward Declaration）：切断循环依赖与十倍编译提速

在动辄几十万行代码的机器人仓库里，如果在 `controller.hpp` 里随手 `#include "lidar_map.hpp"`，而 `lidar_map.hpp` 里又包含了二十个点云与矩阵头文件，那么只要你改了 `lidar_map.hpp` 里的一个注释，所有包含 `controller.hpp` 的上百个 `.cpp` 文件都得全部推倒重新编译！更糟的是，如果 `Controller` 要引用 `SafetyMonitor`，`SafetyMonitor` 又要引用 `Controller`，两个头文件互相 `#include` 对方，还会陷入“鸡生蛋、蛋生鸡”的编译死锁！

破局利器叫做**前置声明（Forward Declaration）**：不 `#include` 对方的头文件，只写一行 `class SafetyMonitor;`，提前告诉编译器“世界上存在这样一个类，具体长什么样待会儿在 `.cpp` 里再告诉你”。

什么时候能只写前置声明，什么时候必须老老实实 `#include` 完整头文件？判断标准极其透彻——**问自己一句：“编译器此时此刻需不需要知道这个类的字节大小 `sizeof(T)` 或内部成员名字？”**

| 在头文件 `controller.hpp` 中的使用方式 | 编译器需要知道 `sizeof(T)` 吗？ | 能否只用前置声明 `class Sensor;`？ |
| :--- | :--- | :--- |
| 声明指针成员 `Sensor* ptr_{nullptr};` 或引用参数 `const Sensor& s` | **不需要**（64 位机上任何指针/引用恒占 8 字节） | **可以！无需 `#include`** |
| 作为函数声明的形参或返回类型 `Sensor read_latest(Sensor s);` | **不需要**（仅登记函数签名，未生成函数体） | **可以！无需 `#include`** |
| 在类中按值直接嵌入成员变量 `Sensor imu_;` | **必须知道**（否则算不出外层 `Controller` 占多少字节！） | **不行！必须 `#include "sensor.hpp"`** |
| 继承它作为基类 `class ImuSensor : public Sensor` | **必须知道**（需要基类内存布局与虚表结构） | **不行！必须 `#include "sensor.hpp"`** |
| 在内联函数体里访问成员 `s.timestamp` 或调用 `sizeof(Sensor)` | **必须知道**（不知道成员偏移量与方法签名） | **不行！必须 `#include "sensor.hpp"`** |

**工程黄金范式**：在 `.hpp` 头文件的接口声明里尽量只用前置声明配合 `const T&` 或指针减少耦合；把真正的 `#include "sensor.hpp"` 推迟到对应的 `.cpp` 源文件内部去包含！请看下面这组标准示范——`arm_controller.hpp` 不包含沉重的 `safety_monitor.hpp`，却能顺畅声明接口：

```cpp
// === 文件 1：arm_controller.hpp（轻量接口头，编译极速！） ===
#ifndef EMBODIED_ARM_CONTROLLER_HPP
#define EMBODIED_ARM_CONTROLLER_HPP

class SafetyMonitor; // 前置声明“不完整类型”：无需 #include "safety_monitor.hpp"！

class ArmController {
public:
    // 构造函数与成员函数签名仅使用指针或引用：编译器只需知道地址占 8 字节即可通过
    explicit ArmController(const SafetyMonitor* monitor) noexcept : monitor_(monitor) {}
    double compute_safe_torque(double raw_torque_nm) const;

private:
    const SafetyMonitor* monitor_{nullptr}; // 持指针合法；若写成值成员 SafetyMonitor m_; 则报错！
};

#endif // EMBODIED_ARM_CONTROLLER_HPP
```

而直到真正需要调用 `monitor_->is_estopped()` 内部成员函数的 `arm_controller.cpp` 实现文件里，才把完整的头文件请进来：

```cpp
// === 文件 2：arm_controller.cpp（隔离重型依赖，改动 monitor 绝不牵连上百个上游文件） ===
// #include "arm_controller.hpp"     // 第 1 行：优先包含自身头文件，自检自包含性！
// #include "safety_monitor.hpp"     // 第 2 行：在此处才引入完整类定义以访问其成员函数
//
// double ArmController::compute_safe_torque(double raw_torque_nm) const {
//     if (monitor_ != nullptr && monitor_->is_estopped()) {
//         return 0.0;
//     }
//     return raw_torque_nm;
// }
```

---

## 4. 宏定义 `#define` 的三大致命暗礁与现代 C++ 替代方案

### 4.1 预测误差反例三连击：为什么 `#define SQR(x) x*x` 是一颗定时炸弹？

早期 C 语言没有 `constexpr` 和模板，程序员习惯用 `#define` 写常量和“宏函数”。请永远记住：**预处理器没有智商，它只做连小学生都不如的死板字符串替换！** 来看三个真实的机器人控制惨案：

#### 1. 暗礁一：运算符优先级坍塌（`SQR(1 + 2)` 居然算出 `5`！）

假设你写了一个求平方宏 `#define SQR(x) x * x` 用来计算电机铜损功率 $I^2 R$，然后传入 `SQR(1 + 2)` 期望算出 $(1 + 2)^2 = 9$：

```cpp
#define SQR_BAD(x) x * x

int wrong = SQR_BAD(1 + 2);
// 预处理器原样把 x 替换成 1 + 2，展开后的真实代码是：
// int wrong = 1 + 2 * 1 + 2;
// 乘法优先级高于加法！2 * 1 先算，结果变成了 1 + 2 + 2 = 5！
```

同样，如果定义缩放比例对象宏 `#define GEAR_RATIO 8 + 2` 没加外层括号，当你写 `double motor_vel = 100.0 / GEAR_RATIO;` 时，展开变成 `100.0 / 8 + 2`（算出 `14.5` 而非 `10.0`），减速比当场算错！

#### 2. 暗礁二：就算把括号全加满，也救不了的重复求值与未定义行为（UB）！

聪明一点的同学会说：*“那我把每个参数和最外层全套上圆括号写成 `#define SQR(x) ((x) * (x))` 总安全了吧？”* **依然致命危险！** 试想调用者传入了带自增副作用的表达式或硬件读取函数：

```cpp
#define SQR_PAREN(x) ((x) * (x))

int step = 3;
// 灾难 A：展开为 ((step++) * (step++))！
// 在同一个表达式中对同一标量 step 无序修改两次，直接触发 C++ 未定义行为（UB）！
// int bad = SQR_PAREN(step++);

// 灾难 B：展开为 ((pop_can_current()) * (pop_can_current()))！
// 本想求当前这一帧电流的平方，结果从硬件 CAN 接收队列里连抽了两帧不同时刻的电流相乘，队列序号彻底错乱！
```

#### 3. 暗礁三：无视一切 `namespace` 作用域与调试器隐身

`#define` 从定义那一行起横扫整个翻译单元，根本不把 `namespace` 放在眼里。例如某些老旧平台头文件里竟然写了 `#define max(a, b) ...`，导致你后面规规矩矩写的标准库 `std::max(x, y)` 在编译前被强行篡改成语法破碎的乱码！而且宏在进入编译器前就已经蒸发，你在 `gdb`/`lldb` 调试器里根本查不到宏的名字。

### 4.2 现代 C++ 零开销类型安全替代全景表

在现代 C++20 具身工程中，**除了头文件防重卫士与跨平台条件编译外，请把所有常量宏、枚举宏和函数宏 100% 替换为受类型系统和作用域保护的语言原生设施**（编译优化后与手写字面量一样是零开销！）：

| 旧式危险宏写法 | 核心缺陷 | 现代 C++20 标准零开销替代写法 |
| :--- | :--- | :--- |
| `#define MAX_TORQUE 35.0` | 无类型、无法取地址、无命名空间隔离 | `inline constexpr double kMaxTorqueNm = 35.0;` |
| `#define SQR(x) ((x)*(x))` | **实参重复求值触发 UB**、无类型约束 | `template <typename T> constexpr T sqr(T x) noexcept { return x * x; }` |
| `#define STATE_IDLE 0`<br>`#define STATE_RUN 1` | 全局名字污染、可与任意不相干整数混算 | `enum class RobotState : std::uint8_t { kIdle = 0, kRun = 1 };` |
| `#define LOG(msg) printf("%s:%d...", __FILE__, __LINE__)` | 宏文本嵌套丑陋、难以做重载与命名空间管理 | 普通函数搭配 C++20 默认参数 `std::source_location::current()` |

下面用一段可直接编译运行的现代 C++20 对照代码，验证这三剑客如何在**编译期**就把错误挡在门外且完全杜绝副作用灾难：

```cpp
#include <cstdint>
#include <iostream>

namespace servo {

// 1. 强作用域枚举替代状态码宏：不会污染外层名字，且严禁隐式当普通整数乱加减
enum class DriveState : std::uint8_t {
    kDisabled = 0,
    kClosedLoop = 1,
    kOverCurrentFault = 2,
};

// 2. inline constexpr 常量替代数值宏：有明确类型 double，调试器可直接查看符号
inline constexpr double kCurrentLimitAmp = 18.5;

// 3. constexpr 函数模板替代函数式宏：实参严格只求值一次，且可在编译期直接求值
template <typename T>
constexpr T clamp_abs(T val, T max_mag) noexcept {
    if (val > max_mag) return max_mag;
    if (val < -max_mag) return -max_mag;
    return val;
}

} // namespace servo

int main() {
    int poll_count = 0;
    auto read_phase_current = [&]() {
        ++poll_count;
        return -22.0;
    };

    // 若 clamp_abs 是三目运算符宏，read_phase_current() 会被重复调用 2~3 次！
    // 作为 constexpr 函数，实参严格只求值 1 次（poll_count == 1）
    const double safe_amp = servo::clamp_abs(read_phase_current(), servo::kCurrentLimitAmp);
    const servo::DriveState state = servo::DriveState::kClosedLoop;

    std::cout << "safe_amp=" << safe_amp
              << ", polls=" << poll_count
              << ", active=" << (state == servo::DriveState::kClosedLoop) << '\n';
    return 0;
}
```

> **源码阅读防身术（`#undef`、`#` 与 `##`）**：虽然你自己写业务逻辑不再造函数宏，但阅读第三方底层库（如单元测试框架 GoogleTest 或日志宏）时仍会见到三个特殊预处理语法：① **`#undef max`** 用于强行销毁前面恶流头文件污染进来的 `max` 宏，夺回 `std::max` 的正常使用权；② 宏替换体里的单井号 **`#x`（字符串化 Stringification）** 会把实参表达式直接加上双引号变成字符串字面量（如 `ASSERT(q > 0)` 用 `#expr` 打印出 `"q > 0"` 原文）；③ 双井号 **`a##b`（记号拼接 Token Pasting）** 会把左右两个标识符黏合成一个新变量名。能看懂它们即可，日常业务代码切勿滥用。

---

## 5. 条件编译、预定义宏与 C++20 `std::source_location`

### 5.1 唯一不可替代的预处理战场：条件编译与 `#if` vs `#ifdef` 生死辨析

既然宏有这么多坑，为什么 C++ 至今保留预处理器？因为当同一套机器人控制源码既要在没有 CAN 硬件网卡的 MacBook 上跑 MuJoCo 物理仿真，又要在装有实时 Linux 内核的机载工控机上驱动真机硬件时，**被条件编译裁剪掉的分支连头文件都不会被包含、连编译器都不会看见**——这是任何运行期 `if` 甚至 `if constexpr` 都无法替代的平台级裁剪能力！

在写条件编译时，**千万分清 `#ifdef` 与 `#if` 的生死差别**！请看下面这个坑惨无数嵌入式工程师的现场：

```cpp
// 工程师想暂时关掉真机硬件驱动，于是把宏的值改成了 0：
#define ENABLE_REAL_HARDWARE 0

#ifdef ENABLE_REAL_HARDWARE
    // 惊天大坑：这段代码依然会被编译进去！！
    // 因为 #ifdef 只问“有没有定义过这个名字”，根本不管它的值是 1、0 还是空！
#endif

#if defined(ENABLE_REAL_HARDWARE) && (ENABLE_REAL_HARDWARE != 0)
    // 工程唯一推荐的铁壁写法：先确认宏已定义（避免开启 -Wundef 警告），再确认其数值非 0！
#endif
```

同时再认识三个极其实用的预处理工具：

- **命令行注入宏 `-D`**：无需频繁改动源码，编译时直接传 `clang++ -DENABLE_REAL_HARDWARE=1 ...` 等同于在文件最顶部写了 `#define ENABLE_REAL_HARDWARE 1`。
- **编译期硬拦截 `#error`**：遇到不支持的操作系统或缺失关键配置时，写 `#error "Real hardware driver requires Linux SocketCAN!"` 直接终止编译并打出清晰提示。
- **C++17 头文件探测 `__has_include`**：如 `#if __has_include(<linux/can.h>)` 可在编译期优雅检测当前系统是否安装了底层硬件驱动头文件。

### 5.2 从 `__FILE__` / `__LINE__` 到 C++20 `std::source_location`

编译器内置了几个标准预定义宏用于诊断：`__FILE__`（当前源文件名字符串）、`__LINE__`（当前行号整数）与 `__cplusplus`（C++ 标准版本号，在符合 C++20 标准的编译器下值为 `202002L`）。

在 C++20 之前，如果你想写一个日志函数 `log_warn("overcurrent")` 自动打印出**调用者所在的文件名和行号**，你不能在普通函数内部直接写 `__LINE__`（否则永远只打印日志函数自己定义所在的那一行！），迫使所有日志库都得裹一层丑陋的宏 `#define LOG_WARN(m) log_impl(__FILE__, __LINE__, m)`。

**C++20 标准库 `<source_location>` 彻底终结了日志宏时代！** 只需把 `std::source_location::current()` 设为普通函数的**默认参数**，编译器就会在**每一个调用点**自动捕获当时的文件名（`.file_name()`）、行号（`.line()`）与函数签名（`.function_name()`）——全程零宏污染、100% 类型安全！（未来随着 C++20 **Modules** `export module` / `import` 生态普及，传统头文件文本包含开销也将从根源革新，详见 [modern/10 · C++20 核心新特性](../modern/10-Cpp20.md)）。

---

## 6. 具身综合实战微核：跨仿真（Sim）与真机（Real）编译隔离与多模块演练

在真实机器人控制仓库中，我们会按照职责把接口拆分为清晰的目录层级：

```text
robot_control_pkg/
├── include/robot_hal/
│   ├── joint_limits.hpp      # Include Guard + inline constexpr 物理常量 + constexpr sqr()
│   └── actuator_driver.hpp   # Include Guard + 前置声明 SafetyLogger + 统一驱动接口
└── src/
    ├── actuator_driver.cpp   # 首行 #include "robot_hal/actuator_driver.hpp" + #if Sim/Real 分支
    └── main.cpp              # 高层控制闭环：完全感知不到底层是仿真还是真机 CAN 总线！
```

为了让你直接单文件一键编译体验上述完整架构，下面这段独立 C++20 微核 `sim2real_hal.cpp` 在同一源码内完整复刻了两个带标准 Include Guard 的头文件契约、前置声明解耦、`enum class`、`inline constexpr`、防重复求值 `sqr()`、C++20 `std::source_location` 零宏限幅告警，以及通过命令行 `-DEMBODIED_REAL_HW=1` 无缝切换**物理欧拉积分仿真**与**真机 CAN 总线后端**！

```cpp
// === 模块契约 1：joint_limits.hpp（标准 Include Guard + 零宏类型安全基础设施） ===
#ifndef EMBODIED_JOINT_LIMITS_HPP
#define EMBODIED_JOINT_LIMITS_HPP

#include <cstdint>

namespace robot_hal {

// 用强类型 enum class 取代 #define MODE_SIM 0 / #define MODE_REAL 1
enum class BackendKind : std::uint8_t {
    kSimulation = 0,
    kRealCanBus = 1,
};

// 用 inline constexpr 取代 #define MAX_TORQUE 24.0，被多个 .cpp 包含绝不报重定义
inline constexpr double kMaxTorqueNm = 24.0;
inline constexpr double kRotorInertia = 0.02; // 转子等效转动惯量 (kg*m^2)

// 用 constexpr 函数模板取代高危宏 #define SQR(x) ((x)*(x))，保证实参严格求值一次
template <typename T>
constexpr T sqr(T x) noexcept {
    return x * x;
}

} // namespace robot_hal
#endif // EMBODIED_JOINT_LIMITS_HPP

// === 模块契约 2：actuator_driver.hpp（演示前置声明切断头文件依赖传染） ===
#ifndef EMBODIED_ACTUATOR_DRIVER_HPP
#define EMBODIED_ACTUATOR_DRIVER_HPP

namespace robot_hal {

class SafetyLogger; // 前置声明：接口仅接收 const SafetyLogger& 引用，无需知道其内部实现！

struct JointFeedback {
    double vel_rad_s{};
    double bus_power_loss_w{};
    BackendKind backend{};
};

JointFeedback step_actuator(double torque_cmd_nm, double dt_sec, const SafetyLogger& logger);

} // namespace robot_hal
#endif // EMBODIED_ACTUATOR_DRIVER_HPP

// === 实现单元与主程序：actuator_driver.cpp + main.cpp ===
#include <iomanip>
#include <iostream>
#include <source_location>
#include <string_view>

// 默认安全兜底：若构建系统未显式传入 -DEMBODIED_REAL_HW=1，默认编译为安全的仿真模式
#ifndef EMBODIED_REAL_HW
#define EMBODIED_REAL_HW 0
#endif

namespace robot_hal {

constexpr std::string_view basename_only(std::string_view full_path) noexcept {
    const std::size_t pos = full_path.find_last_of("/\\");
    return (pos == std::string_view::npos) ? full_path : full_path.substr(pos + 1);
}

class SafetyLogger {
public:
    // C++20 std::source_location：无需任何 __FILE__/__LINE__ 宏，自动定位超限调用行！
    void warn_clamp(double raw_nm,
                    const std::source_location loc = std::source_location::current()) const {
        std::cout << "[WARN " << basename_only(loc.file_name()) << ':' << loc.line()
                  << "] torque " << raw_nm << " N*m clamped to " << kMaxTorqueNm << " N*m\n";
    }
};

JointFeedback step_actuator(double torque_cmd_nm, double dt_sec, const SafetyLogger& logger) {
    double safe_tau = torque_cmd_nm;
    if (safe_tau > kMaxTorqueNm) {
        logger.warn_clamp(safe_tau);
        safe_tau = kMaxTorqueNm;
    } else if (safe_tau < -kMaxTorqueNm) {
        logger.warn_clamp(safe_tau);
        safe_tau = -kMaxTorqueNm;
    }

    // 等效绕组铜损发热功率 P_loss = k * tau^2
    const double loss_w = 0.05 * sqr(safe_tau);

// 铁律：使用 #if defined(...) && (... != 0) 精确判断非零开关，杜绝 #ifdef 误判值为 0 的宏！
#if defined(EMBODIED_REAL_HW) && (EMBODIED_REAL_HW != 0)
    (void)dt_sec;
    // 真机编译分支：此处对接 Linux SocketCAN / EtherCAT 硬件收发帧
    return JointFeedback{1.48, loss_w, BackendKind::kRealCanBus};
#else
    // 仿真编译分支：刚体转子单步欧拉积分 d_omega = (tau / J) * dt
    const double next_vel = (safe_tau / kRotorInertia) * dt_sec;
    return JointFeedback{next_vel, loss_w, BackendKind::kSimulation};
#endif
}

} // namespace robot_hal

int main() {
    static_assert(__cplusplus >= 202002L, "Requires C++20 standard.");
    const robot_hal::SafetyLogger logger{};

    int cmd_seq = 5;
    // 验证副作用安全：++cmd_seq 传入 constexpr 函数 sqr() 绝对只自增一次（5 -> 6，6^2 = 36）
    const double test_energy_idx = robot_hal::sqr(static_cast<double>(++cmd_seq));

    const robot_hal::JointFeedback fb = robot_hal::step_actuator(30.0, 0.001, logger);
    const char* mode_str =
        (fb.backend == robot_hal::BackendKind::kRealCanBus) ? "REAL_CAN" : "SIM_PHYSICS";

    std::cout << std::fixed << std::setprecision(2);
    std::cout << "[HAL] mode=" << mode_str
              << ", vel=" << fb.vel_rad_s << " rad/s"
              << ", loss=" << fb.bus_power_loss_w << " W"
              << ", cmd_seq=" << cmd_seq
              << ", idx=" << test_energy_idx << '\n';
    return 0;
}
```

不改动半个字符源码，我们在终端分别以默认仿真配置与 `-DEMBODIED_REAL_HW=1` 真机宏开关各编译运行一次：

```bash
# 1. 默认编译（自动落入安全的物理仿真分支）
clang++ -std=c++20 -Wall -Wextra -Wpedantic sim2real_hal.cpp -o sim_run
./sim_run

# 2. 注入编译期硬件开关，切换至真机 CAN 驱动分支
clang++ -std=c++20 -Wall -Wextra -Wpedantic -DEMBODIED_REAL_HW=1 sim2real_hal.cpp -o real_run
./real_run
```

两次运行的终端输出对比如下：

```text
[WARN sim2real_hal.cpp:78] torque 30 N*m clamped to 24 N*m
[HAL] mode=SIM_PHYSICS, vel=1.20 rad/s, loss=28.80 W, cmd_seq=6, idx=36.00
[WARN sim2real_hal.cpp:78] torque 30 N*m clamped to 24 N*m
[HAL] mode=REAL_CAN, vel=1.48 rad/s, loss=28.80 W, cmd_seq=6, idx=36.00
```

看输出第 1 行：`std::source_location` 不靠任何宏精准定位到了 `step_actuator` 内部第 `78` 行触发限幅告警的位置；`cmd_seq=6, idx=36.00` 证明自增实参安全无虞；而通过 `-D` 构建标志，上层算法零改动即完成了从开发机仿真到真机硬件后端的干净切换！

---

## 7. 具身连接点：从本章通往机器人技术栈

掌握了头文件工程纪律与条件编译隔离后，你已经具备了阅读和搭建工业级机器人 C++ 工程骨架的能力：

- **Sim2Real 硬件抽象层（HAL）隔离 → 强化学习真机部署**：在 [遥操作数据采集与 Sim2Real 真机部署](../../embodied-core/13-Whole-Body-Teleop-and-Sim2Real-Safety.md) 与 [MuJoCo 与 MJX 接触动力学仿真](../../embodied-core/10-MuJoCo-Contact-Dynamics-and-MJX.md) 中，同一个运动控制策略（Policy）推理循环正是依靠干净的头文件接口隔离与 CMake `target_compile_definitions`（底层即 `-D` 宏开关），在 MuJoCo 仿真器与宇树/傅利叶真机 SDK 之间无缝编译切换。
- **前置声明与 ODR 规范 → 大型 CMake / ROS 2 多包构建**：在 [16 · 工程规范、构建与调试最佳实践](./16-Best-Practices.md) 以及软件工程基础 [生产级软件工程](../../cs-foundations/05-生产级软件工程.md) 中，头文件自包含与最小依赖原则直接决定了百人规模机器人团队的增量编译效率。
- **确定性栈与静态生命周期 → 动态堆内存与智能指针所有权**：至此，你已经熟练掌握了栈对象、模板定长缓冲与多文件静态契约；但当机器人在运行期动态创建传感器驱动实例或大型拓扑图时，如何彻底告别裸 `new`/`delete` 内存泄漏？下一章 [13 · 动态内存管理与智能指针](./13-Memory-Management.md) 将为你揭晓现代 C++ 所有权系统的终极拼图！

---

## 8. 常见误区

- **误以为加了 Include Guard 或 `#pragma once` 就能在头文件里随便写普通全局变量和普通函数实现**：Include Guard 只能防止**单个 `.cpp` 翻译单元内部**重复粘贴，多个 `.cpp` 包含该头文件仍会在链接期触发 `multiple definition` ODR 冲突；头文件共享常量与短函数必须加 `inline constexpr` 或 `inline`。
- **把 `#define ENABLE_SIM 0` 与 `#ifdef ENABLE_SIM` 搭配使用**：`#ifdef` 只检查宏名字是否存在而不看值是否为 `0`，导致明明写了 `0` 却依然编进了仿真代码；布尔数值开关一律写 `#if defined(ENABLE_SIM) && (ENABLE_SIM != 0)`。
- **继续手写 `#define SQR(x) ((x)*(x))` 或 `#define MAX(a,b)` 函数式宏**：哪怕括号加得再严密，遇到 `SQR(i++)` 也会触发未定义行为（UB），遇到 `MAX(read_imu(), 0.0)` 也会把硬件传感器函数错误调用两次；应全面改用 `constexpr` 函数或函数模板。
- **在 `.hpp` 头文件里写 `using namespace std;`**：预处理器文本粘贴会强制污染所有直接或间接包含该头文件的 `.cpp` 文件，埋下隐蔽的重载劫持与命名冲突。
- **搞混前置声明的能力边界**：在头文件中若只存指针 `Foo*` 或引用 `const Foo&` 可用 `class Foo;` 前置声明；但一旦按值作为成员变量 `Foo member_;` 或继承基类，编译器必须知道 `sizeof(Foo)`，此时必须完整 `#include "foo.hpp"`。

---

## 小结

- 预处理器在编译启动前对每个 `.cpp` 独立执行纯文本展开、宏替换与条件裁剪，生成互不干扰的**翻译单元（Translation Unit）**；项目自有头文件用 `#include "..."` 并遵守首行自包含检验，标准库与外部库用 `#include <...>`。
- 所有 `.hpp` 必须配备 `#ifndef / #define / #endif` Include Guard（避开双下划线保留名）或 `#pragma once` 抵御菱形重复包含；跨多个 `.cpp` 共享常量与内联函数须遵守 **ODR 单一定义规则**（使用 `inline constexpr`、`inline` 或 `extern`）。
- 善用**前置声明（`class T;`）**在仅涉及指针、引用和函数签名时切断头文件级联重编与循环依赖。
- 彻底摒弃无类型、无作用域且易引发优先级错误与重复求值 UB 的 `#define` 常量和伪函数，全面升级至 `inline constexpr`、`constexpr` 模板函数、`enum class` 与 C++20 `std::source_location`；仅在跨平台与 Sim2Real 硬件架构裁剪时规范使用 `#if defined(X) && (X != 0)`。

---

## 练习与参考答案

1. **在 `math_macro.hpp` 中定义了 `#define CUBE(x) ((x) * (x) * (x))`。请指出调用 `int a = 2; int b = CUBE(a++);` 与 `double c = CUBE(read_encoder_vel());` 分别会引发什么严重后果，并写出零开销现代 C++ 替代代码。**
   - **参考答案**：`CUBE(a++)` 经文本替换展开为 `((a++) * (a++) * (a++))`，在同一表达式中对标量 `a` 无序自增三次，直接触发 C++ **未定义行为（UB）**，计算结果完全不可预测；`CUBE(read_encoder_vel())` 则会把硬件编码器读取函数连续调用三次，不仅浪费三倍通信耗时，还会因三次采样时刻不同算出错误的立方值。现代替代写法为：`template <typename T> constexpr T cube(T x) noexcept { return x * x * x; }`。
2. **某机器人的 `params.hpp` 已加好标准 `#ifndef ROBOT_PARAMS_HPP` 保护，内部写有一行 `double g_gravity = 9.81;`。为何单独编译 `arm.cpp` 和 `leg.cpp` 均无报错，合并链接时却报 `multiple definition of 'g_gravity'`？请给出两种合规改法。**
   - **参考答案**：Include Guard 仅防止同一个 `.cpp` 翻译单元内重复展开 `params.hpp`；而 `arm.cpp` 与 `leg.cpp` 作为两个独立翻译单元各自展开了一次头文件，导致 `arm.o` 与 `leg.o` 同时定义了具有外部链接属性的全局变量 `g_gravity`，违反跨翻译单元 ODR 规则。改法：① 若为只读物理常量，改为 `inline constexpr double kGravity = 9.81;`；② 若确需全局可改变量，在头文件声明 `extern double g_gravity;` 并在唯一一个 `.cpp` 中定义 `double g_gravity = 9.81;`，或使用 C++17 `inline double g_gravity = 9.81;`。
3. **源码顶部写有 `#define USE_SOCKETCAN 0`，请问 `#ifdef USE_SOCKETCAN` 与 `#if USE_SOCKETCAN` 哪个会进入真分支？工程中最稳健的条件判断写法是什么？**
   - **参考答案**：**`#ifdef USE_SOCKETCAN` 会进入真分支**（因为该宏名已被 `#define` 定义过，即便替换值为 `0` 也视为已定义），而 `#if USE_SOCKETCAN` 不会进入。工程中最稳健且兼容 `-Wundef` 编译警告的写法是：`#if defined(USE_SOCKETCAN) && (USE_SOCKETCAN != 0)`。
4. **在头文件 `planner.hpp` 定义 `class TrajectoryPlanner` 时，内部有成员变量 `const CollisionChecker* checker_;` 和 `KinematicsModel model_;`。请问 `CollisionChecker` 和 `KinematicsModel` 哪一个可以只写前置声明，哪一个必须 `#include` 完整头文件？为什么？**
   - **参考答案**：`CollisionChecker` **可以只写前置声明** `class CollisionChecker;`，因为 `checker_` 只是指针，指针在固定平台上字节大小恒定（如 64 位系统固定 8 字节），无需知晓其内部成员即可确定 `TrajectoryPlanner` 的内存布局；而 `KinematicsModel` **必须 `#include` 完整头文件**，因为 `model_` 是按值直接嵌入的对象成员，编译器必须立刻知道 `sizeof(KinematicsModel)` 才能算出外层类的总字节大小。

---

## 参考与来源

- [cppreference — Preprocessor (`#include`, `#define`, `#if`, `#pragma`)](https://en.cppreference.com/w/cpp/preprocessor)
- [cppreference — Definitions and ODR (One Definition Rule)](https://en.cppreference.com/w/cpp/language/definition)
- [cppreference — `std::source_location` (C++20)](https://en.cppreference.com/w/cpp/utility/source_location)
- [C++ Core Guidelines — SF: Source Files and Header Organization](https://isocpp.github.io/CppCoreGuidelines/CppCoreGuidelines#S-source)
- [C++ Core Guidelines — ES.30: Don't use macros for program text](https://isocpp.github.io/CppCoreGuidelines/CppCoreGuidelines#Res-macros)
