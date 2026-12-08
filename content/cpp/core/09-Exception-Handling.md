# 09 · 异常处理、RAII 栈展开与实时容错契约

> **学习目标**：从零掌握 `throw`、`try`、`catch` 语法细节与“按值抛出、按 `const` 引用捕获”防切片准则；透彻理解异常栈展开（Stack Unwinding）与 RAII 自动析构的生死配合、标准异常继承树及异常安全四个保证级别（含 Copy-and-Swap 强保证模式）；掌握 `noexcept` 违约即终止机制及其对 `std::vector` 移动扩容的关键影响，建立具身机器人“冷路径用异常、1 kHz 热路径用 `noexcept` + 状态码 / `std::optional`”的黄金工程分界线。

> **前置建议**：建议先完成 [03 · 函数与作用域](./03-Functions.md)、[06 · 类、继承与多态](./06-OOP.md) 与 [08 · 标准模板库（STL）：容器、迭代器与算法](./08-STL.md)；可对照 [Python 异常、调试与健壮性设计](../../python-core/09-Exceptions-and-Debugging.md) 理解为什么 C++ 不设 `finally` 关键字却能实现更严密的确定性资源回收。

---

## 1. 认识 C++ 异常：从 `throw / try / catch` 到防切片捕获铁律

### 1.1 为什么需要异常？对比层层传递错误码的痛点

假设你在写机器人启动模块：`main()` 调用 `boot_robot()`，后者调用 `load_urdf_file()`，最底层又调用 `parse_joint_xml()`。如果最底层发现 XML 少了一个右括号，而整个程序只用整数返回码报错，那么中间每一层原本只想专心干活的函数，都必须塞满枯燥的“传声筒”代码：`int err = child(); if (err != 0) return err;`。一旦某位同事漏查了一次返回值，机器人就会带着残缺的模型参数强行上电！

**异常（Exception）** 的设计初衷，正是把**“底层发现错误（`throw`）”**与**“高层有能力决策如何恢复（`catch`）”**跨越多层调用栈直接连通，让中间各层业务逻辑保持干净纯粹。

### 1.2 零基础手把手精讲 `throw`、`try` 与 `catch`

刚学完 Python `raise` / `try` / `except` 的同学，请仔细对比 C++ 异常的四个核心语法部件（需包含标准异常头文件 `<stdexcept>`）：

```cpp
#include <iostream>
#include <stdexcept> // 提供 std::invalid_argument, std::runtime_error 等标准异常类

double compute_gear_ratio(double motor_teeth, double load_teeth) {
    // 1. 显式前置校验并用 throw 按值抛出异常对象（函数在此刻立即中断退出！）
    if (load_teeth <= 0.0 || motor_teeth <= 0.0) {
        throw std::invalid_argument("Gear teeth count must be strictly positive!");
    }
    return load_teeth / motor_teeth;
}

int main() {
    // 2. 用 try { ... } 圈出可能抛出异常的受监控代码区
    try {
        double ratio = compute_gear_ratio(20.0, 0.0); // 触发 throw，下一行打印将直接跳过！
        std::cout << "Ratio = " << ratio << '\n';
    }
    // 3. 按“从具体派生类到抽象基类”的顺序排列 catch 分支，且一律用 const 引用接收！
    catch (const std::invalid_argument& e) {
        std::cout << "[Specific Error] " << e.what() << '\n'; // e.what() 返回错误描述 C 字符串
    }
    catch (const std::exception& e) {
        std::cout << "[General Standard Error] " << e.what() << '\n';
    }
    // 4. 可选的终极兜底分支 catch (...)：捕获任何非标准类型的未知异常
    catch (...) {
        std::cout << "[Unknown Non-Standard Exception]\n";
    }
    return 0;
}
```

这段不到三十行的代码里，藏着四条新手绝不能踩错的**语言铁律**：

#### 1. C++ 算术除零不会自动抛异常！

在 Python 中计算 `1 / 0` 会自动抛出 `ZeroDivisionError`；但在 C++ 贴近硬件的底层规则中，**整数除以 `0` 直接触发未定义行为（操作系统通常会发 `SIGFPE` 信号当场杀死进程，任何 `try/catch` 都接不住！）**，而浮点数 `1.0 / 0.0` 按 IEEE 754 标准会产生无穷大 `inf` 或非数字 `NaN`（可用 `<cmath>` 中的 `std::isfinite(x)` 检测）。因此，C++ 中所有业务非法输入都必须像上面 `if (load_teeth <= 0.0)` 那样**先显式校验，再手动 `throw`**！

#### 2. 黄金口诀：“按值 `throw`，按 `const` 引用 `catch`”

- **绝不 `throw new ...` 抛裸指针**：否则捕获方根本不知道该不该 `delete` 它，极易内存泄漏。直接按值写 `throw std::runtime_error("...");`，编译器与运行时会在专用异常内存区妥善管理其生命周期。
- **绝不按值写 `catch (std::exception e)`**：还记得 [06 · 类、继承与多态](./06-OOP.md) 讲过的**对象切片（Object Slicing）**吗？如果底层抛出的是派生类 `std::invalid_argument`，而你按值拷进基类变量 `std::exception e`，派生类特有的成员与覆写的虚函数 `e.what()` 就会被当场一刀切掉，`e.what()` 只会打印出毫无意义的 `"std::exception"`！加上引用符号写成 **`catch (const std::exception& e)`**，既零拷贝又完整保留多态真相。

#### 3. 多个 `catch` 子句必须“先子类、后父类”

C++ 按源码从上到下的顺序逐一匹配 `catch`。如果把基类 `catch (const std::exception& e)` 放在最前面，所有派生自它的具体异常（如 `invalid_argument`、`out_of_range`）都会被它第一眼截胡，排在下面的具体分支永远成了死代码！

#### 4. 原样重抛请写裸 `throw;`，切勿写 `throw e;`

如果当前层 `catch (const std::exception& e)` 只想打印一行告警日志，然后把异常继续往上层抛，**必须写不带操作数的 `throw;`**（原封不动把当前那枚原始派生异常继续往外传）；若误写成 `throw e;`，就会按 `e` 的静态基类类型拷贝出一枚被切片的新对象！

---

## 2. 栈展开（Stack Unwinding）与 RAII：为什么 C++ 不需要 `finally`？

### 2.1 悬念解答：中途突然跳走，半路打开的硬件锁和内存谁来关？

很多从 Python 或 Java 过来的学习者会惊讶地发现：**C++ 语言里居然根本没有 `finally` 关键字！** 如果函数刚给机械臂松开抱闸、刚锁住互斥量或申请了内存，下一行突然 `throw` 飞走了，岂不是立刻酿成硬件失控与内存泄漏？

恰恰相反——C++ 拥有比手写 `finally` 强大百倍的自动化机制：**栈展开（Stack Unwinding）与 RAII（资源获取即初始化）的生死契约**！

当某处执行 `throw` 时，C++ 运行时会沿着函数调用栈一层一层往回退，寻找能接住它的 `catch`。**在每退出一层花括号作用域 `{ ... }` 和每一层函数栈帧的过程中，运行时百分百保证：当前作用域内所有已经构造完成的局部自动对象，都会严格按照“与构造相反的逆序”自动调用各自的析构函数 `~T()`，然后再跳进 `catch` 块！**

```text
调用栈正向深入（构造顺序 1 -> 2 -> 3）：             触发 throw 后栈展开逆向回退（先析构再进 catch！）：
main() {                                             1. parse_xml() 抛异常中断
  try {                                              2. 退回 init_arm() 栈帧：
    init_arm() {                                          --> 自动调用 ~CalibrationFile() [逆序先关文件!]
      [1] BrakeGuard brake;     // 松开抱闸测试            --> 自动调用 ~BrakeGuard()      [逆序再落锁抱闸!]
      [2] CalibrationFile file; // 打开校准文件         3. 退回 main() 匹配到 catch (...)：
      parse_xml() {                                       --> 此时所有硬件与文件早已安全归位，从容打日志！
        throw UrdfError(...);   // [3] 突然抛异常！
      }
    }
  } catch (const UrdfError& e) { ... }
}
```

对比一下认知负荷：在 `finally` 模式中，**“记得释放资源”是每次调用者的责任**，只要有一次忘写 `finally` 就漏了；而在 C++ RAII 模式中，**“自动释放资源”只由类的编写者在析构函数 `~T()` 里写一次**，此后全团队成千上万处调用哪怕横飞异常，编译器也会替你兜住底线！我们用一段极简探针亲眼验证这一严格逆序：

```cpp
#include <iostream>
#include <stdexcept>
#include <string_view>

struct TraceGuard {
    std::string_view tag;
    explicit TraceGuard(std::string_view t) : tag(t) { std::cout << "+Acquire " << tag << '\n'; }
    ~TraceGuard() { std::cout << "-Release " << tag << '\n'; }
};

void calibrate_sensors() {
    TraceGuard g1("1-BusLock");
    TraceGuard g2("2-TempBuffer");
    throw std::runtime_error("IMU checksum mismatch"); // 立即触发逆序析构 g2 -> g1！
}

int main() {
    try {
        calibrate_sensors();
    } catch (const std::exception& e) {
        std::cout << "Caught in main: " << e.what() << '\n';
    }
    return 0;
}
```

运行输出清晰印证了“后构造的先析构，且全部析构完毕后才进入 `catch`”：

```text
+Acquire 1-BusLock
+Acquire 2-TempBuffer
-Release 2-TempBuffer
-Release 1-BusLock
Caught in main: IMU checksum mismatch
```

### 2.2 极易忽视的边界：如果“构造函数自己”跑到一半抛了异常呢？

这是一个研究生级高频追问：假设 `RobotArm` 类的构造函数要依次初始化成员 `a_` 和 `b_`，如果在构造函数体里（或初始化 `b_` 时）抛出了异常，会发生什么？

C++ 标准规则极其精密：**由于整个 `RobotArm` 对象尚未构造完成，因此 `~RobotArm()` 析构函数本身不会被调用；但是，在抛异常之前已经成功构造完毕的子成员（如 `a_`），编译器会自动调用 `a_` 自己的析构函数将其清理干净！**

> **工程推论**：千万不要在一个类的构造函数里先后裸写两次 `p1 = new Motor(); p2 = new Sensor();`——若第二个 `new` 抛异常，`~RobotArm()` 不会运行，第一个 `p1` 就永远泄漏了！只要让每个成员自身都是 RAII 对象（如 `std::vector`、`std::string` 或第 13 章将学的智能指针 `std::unique_ptr`），即使构造中途失败，已就位的成员也会滴水不漏地自动销毁。

---

## 3. 标准异常继承体系与自定义领域异常

C++ 标准库在 `<exception>` 与 `<stdexcept>` 中构建了一棵以 `std::exception` 为总根的清晰继承树：

```text
std::exception (总基类，提供虚函数 what())
 ├── std::bad_alloc             (new 动态内存耗尽)
 ├── std::bad_variant_access    (第07章 std::get<T>(variant) 类型不匹配)
 ├── std::bad_optional_access   (本章第6节空 optional 强行调 .value())
 ├── std::logic_error           【编程逻辑违约：本应在调用前通过代码检查避免】
 │    ├── std::invalid_argument   (非法参数，如负数刚度 kp <= 0)
 │    ├── std::out_of_range       (越界访问，如 vector::at(i) 下标超限)
 │    └── std::domain_error       (数学定义域错误，如对超出 [-1,1] 求 acos)
 └── std::runtime_error         【运行期外部故障：运行前无法靠静态检查预知】
      ├── std::range_error / std::overflow_error (运行期计算结果溢出)
      └── std::system_error       (操作系统底层 I/O、文件或套接字错误)
```

在具身机器人项目中，当我们需要定义模块专属异常（如 `UrdfParseError`、`CanBusInitError`）时，**切勿另起炉灶写一个毫无继承关系的孤立结构体**，而应公有继承 `std::runtime_error`——只需三行委托基类构造函数的代码，就能免费获得 `what()` 字符串存储与标准库 `catch (const std::exception&)` 的统一兼容：

```cpp
#include <stdexcept>
#include <string>

class CanBusInitError : public std::runtime_error {
public:
    explicit CanBusInitError(const std::string& bus_name, int hw_code)
        : std::runtime_error("CAN init failed on [" + bus_name +
                             "], hw_code=" + std::to_string(hw_code)) {}
};
```

（进阶提示：若大型系统希望在中间层捕获底层异常后附加上下文再往上抛，C++11 `<exception>` 还提供了 `std::throw_with_nested` 与 `std::rethrow_if_nested`，能像剥洋葱一样保留完整的因果异常链。）

---

## 4. 异常安全的四个保证级别与 Copy-and-Swap 事务模式

写出“不泄漏内存”的代码只是及格线。想象你正在在线热更新机器人的 6 个关节控制增益：更新完前 3 个关节后，第 4 个关节校验失败抛出了异常——如果此时前 3 个关节用着新参数、后 3 个关节还留着老参数，整条机械臂的状态就已经精神分裂（不变量破损）了！

计算机科学家 David Abrahams 将函数面对异常时的稳健程度严格划分为**四个保证级别**：

| 异常安全等级 | 发生异常后的系统承诺 | 工程实现核心手段与典型代表 |
| :--- | :--- | :--- |
| **1. 不抛保证（Nothrow）** | **绝不让任何异常逃出函数边界**，100% 成功完成 | 析构函数、`swap`、`noexcept` 移动操作、基础数值运算 |
| **2. 强保证（Strong）** | **事务语义（Commit-or-Rollback）**：要么彻底成功，要么对象状态**分毫不差回滚到调用前**！ | **Copy-and-Swap**：先在局部草稿副本上做完所有可能失败的工作，最后用 `noexcept` 的 `swap` 一瞬切换 |
| **3. 基本保证（Basic）** | 绝不泄漏任何资源，对象仍处于合法可析构状态，但内部具体数值可能已部分改变 | 全程使用 RAII 管理资源，绝不先破坏旧资源再去申请新资源 |
| **4. 无保证（No Guarantee）** | 一旦抛异常就泄漏内存、死锁或留下悬空野指针（严禁出现！） | 手写裸 `delete old_ptr; old_ptr = new ...;` |

如何用极其简单的代码实现工业级的**强异常安全保证（Strong Guarantee）**？秘诀就是**“先在草稿纸上演练，成功后再无抛换页（Copy-and-Swap）”**：

```cpp
#include <stdexcept>
#include <vector>

class GainController {
public:
    // 坏示范（仅基本保证，甚至破坏业务一致性）：先清空旧表，若半路抛异常，旧配置全丢光了！
    void update_bad(const std::vector<double>& next) {
        gains_.clear();
        for (double g : next) {
            if (g < 0.0) { throw std::invalid_argument("negative gain"); }
            gains_.push_back(g);
        }
    }

    // 好示范（强异常安全保证）：先在局部草稿 staging 上分配内存并完成全部校验；
    // 若中途抛异常，staging 自动析构，原成员 gains_ 毫发无损！
    void update_strong(const std::vector<double>& next) {
        std::vector<double> staging = next; // 可能抛 bad_alloc，但不影响 gains_
        for (double g : staging) {
            if (g < 0.0) { throw std::invalid_argument("negative gain"); }
        }
        gains_.swap(staging); // vector::swap 仅交换内部三个指针，严格 noexcept 绝不失败！
    }

private:
    std::vector<double> gains_{10.0, 20.0};
};
```

---

## 5. `noexcept` 生死契约：违约终止、析构铁律与 `vector` 扩容加速

在函数参数列表末尾加上关键字 **`noexcept`**（如 `void emergency_brake() noexcept;`），就相当于向编译器和调用者立下了一纸军令状：**“我保证绝没有任何异常会逃出我的函数体大门！”**（注：函数内部自己 `try` 并自己彻底 `catch` 消化掉异常不算违约；更多细节见现代分册 [09 · 低层与细节特性](../modern/09-Minor-Low-Level-Features.md)。）

初学者必须深刻理解 `noexcept` 背后的三条硬核机制：

### 5.1 违约代价：不栈展开，直接 `std::terminate()` 当场枪决进程！

如果一个标了 `noexcept` 的函数内部调用了某个抛异常的子函数，且没有在内部拦住——当异常试图迈出 `noexcept` 函数大门的那一刹那，**C++ 运行时不会再向上寻找外层的 `catch`，甚至不保证执行外层栈展开，而是立即调用 `std::terminate()` 强行终止整个程序！** 因此，只有当你真正确信某函数逻辑绝不向外抛异常（或一旦异常继续活下去只会更危险）时，才为其标上 `noexcept`。

### 5.2 析构函数默认隐式 `noexcept` 铁律：绝不让异常逃出 `~T()`！

自 C++11 起，**所有类的析构函数 `~T()` 即使你不写，编译器也会默认自动加上 `noexcept`！**

为什么语言标准要如此严厉地禁止析构函数抛异常？回想第 2 节的栈展开：假如此刻已经有一枚异常 `E1` 正在触发栈展开回退，回退途中自动调用某个局部对象的析构函数 `~Logger()`，结果 `~Logger()` 又向外抛出了第二枚异常 `E2`！C++ 同一时刻无法在一条线程上并行传播两枚未处理的异常，只能当场调用 `std::terminate()` 崩溃！

> **工程准则**：如果关闭文件、冲刷网络缓冲区等收尾动作可能失败，请单独提供一个普通的 `close()` 或 `flush()` 成员函数供调用方显式检查错误；而在 `~T()` 析构函数内部，必须用不抛异常的底层接口兜底，或者用 `try { ... } catch (...) {}` 把一切潜在异常死死封在析构函数体内。

### 5.3 性能秘密：为什么移动构造函数不标 `noexcept` 会拖慢 `std::vector`？

在第 08 章我们学过，当 `std::vector` 容量满了需要扩容时，它会申请一块大内存，把旧家里的所有元素搬到新家。为了守住 `push_back` 的**强异常安全保证**，编译器在搬家前会做一个精明的灵魂拷问：

- **如果元素的移动构造函数标了 `noexcept`**：编译器放心大胆地用极速“移动（只转交内部指针，零内存分配）”搬家，因为绝不可能搬到一半抛异常！
- **如果你的自定义类写了移动构造函数（第 13 章详讲），却忘标 `noexcept`**：编译器担心万一搬到第 5 个元素时抛异常，旧家前 4 个元素已经被掏空毁掉了，无法回滚！于是 `std::vector` 会**保守地放弃移动，退化为把所有旧元素逐个做昂贵的深拷贝**！

让我们用一段十余行的探针代码亲眼见证这一幕：

```cpp
#include <iostream>
#include <vector>

struct PointCloudChunk {
    inline static int copy_count = 0;
    inline static int move_count = 0;

    PointCloudChunk() = default;
    PointCloudChunk(const PointCloudChunk&) { ++copy_count; }
    // 关键！标上 noexcept，解锁 std::vector 扩容时的零拷贝高速移动！
    PointCloudChunk(PointCloudChunk&&) noexcept { ++move_count; }
};

int main() {
    std::vector<PointCloudChunk> map_chunks;
    map_chunks.emplace_back();
    map_chunks.emplace_back(); // 容量从 1 扩为 2，搬迁第 1 个旧元素：触发 move 而非 copy！
    std::cout << "copies=" << PointCloudChunk::copy_count
              << ", moves=" << PointCloudChunk::move_count << '\n'; // copies=0, moves=1
    return 0;
}
```

---

## 6. 异常 vs 错误码 vs `std::optional`：具身实时控制的黄金分界线

### 6.1 认识零异常轻量利器：`<optional>` 中的 `std::optional<T>`

很多时候，“没拿到结果”根本不是什么罕见灾难，而是家常便饭（例如：本帧相机没识别到目标二维码、串口缓冲区暂时为空）。如果这种情况也动辄 `throw` 异常，既杀鸡用牛刀又拖慢性能。

C++17 在头文件 `<optional>` 中提供了专门表达**“要么装了一个有效的 `T` 值，要么为空（`std::nullopt`）”**的值语义盒子——**`std::optional<T>`**（零堆分配！内部等价于一个 `T` 加一个 `bool` 标志位）：

```cpp
#include <iostream>
#include <optional>

// 若读数在物理量程内返回有效角度；若断线或超量程返回空值 std::nullopt
std::optional<double> read_encoder_rad(int raw_ticks) noexcept {
    if (raw_ticks < 0 || raw_ticks > 4095) {
        return std::nullopt; // 明确表达“本帧无有效读数”，绝不拿 -1.0 魔法数字冒充角度！
    }
    return static_cast<double>(raw_ticks) * (6.2831853 / 4096.0);
}

int main() {
    std::optional<double> q = read_encoder_rad(-1);

    // 用法 1：has_value()（或直接 if (q)）判空，确认有值后用 *q 解引用取值
    if (q.has_value()) {
        std::cout << "Angle = " << *q << " rad\n";
    }
    // 用法 2：value_or(默认值) —— 有值则取之，为空则优雅回退到安全默认值（零异常！）
    double safe_q = q.value_or(0.0);
    std::cout << "Fallback angle = " << safe_q << " rad\n";
    return 0;
}
```

（提醒：确认 `q.has_value()` 为真后用 `*q` 取值最快；若对空的 `optional` 强行调用成员函数 `q.value()`，则会抛出 `std::bad_optional_access` 异常；在 C++23 中，标准库更进一步引入了既能装返回值又能装错误码的 `std::expected<T, E>`。）

### 6.2 为什么 1 kHz 实时伺服控制热路径严禁抛异常？

现代编译器实现 C++ 异常普遍采用**基于静态查找表的零开销模型（Zero-Cost Exceptions）**：

- **当不抛异常时（正常路径）**：几乎是零额外指令开销，甚至比每层 `if (err)` 分支更快；
- **但一旦真正执行 `throw`（异常路径）**：运行时必须去只读数据段翻查庞大的异常展开表（Unwind Tables）、执行运行期类型匹配（RTTI），往往耗时**数十至数百微秒甚至引发缺页中断**，延迟上界极其不可预测！此外，许多资源受限的车规/关节驱动微控制器固件直接开启 `-fno-exceptions` 编译选项禁用了异常。

由此，我们在具身机器人架构中划出一条铁律般的**「实时控制黄金分界线」**：

| 维度 | 冷路径（系统启动、URDF 解析、模型加载、高层任务编排） | 热路径（`1 kHz` 关节力矩闭环、高频状态估计、嵌入式固件） |
| :--- | :--- | :--- |
| **推荐机制** | **C++ 异常（`throw` / `try` / `catch`）+ RAII** | **`noexcept` 函数契约 + `enum class` 状态码 / `std::optional`** |
| **频率与时延** | 启动运行一次或低频触发，容忍微秒至毫秒级栈展开 | 每 `1 ms`（甚至 `250 us`）雷打不动执行一次，**严禁任何长尾抖动** |
| **工程目标** | 绝不允许漏检错误，配合 RAII 自动断电抱闸，第一时间暴露根因 | 单帧丢包或噪点必须在几十纳秒内确定性切入阻尼降级（Safe Damping） |

---

## 7. 具身综合实战：URDF 冷路径异常回滚与 1 kHz `noexcept` 控制微核

下面我们用一段完整可独立编译运行的 C++20 程序，真实还原一台双足机器人控制器的**冷热双态容错全流程**：

1. **冷路径启动期**：定义领域异常 `UrdfConfigError` 与 RAII 硬件抱闸守卫 `BrakePowerGuard`。故意传入一组含负刚度（`-15.0`）的错误参数，验证栈展开**在进入 `catch` 前必定自动落下机械抱闸**，且 `JointGainBank` 通过 Copy-and-Swap 保持旧参数 `120.00` 分毫无损；
2. **热路径 1 kHz 闭环期**：闭环函数 `step_1khz_pd` 严格标注 `noexcept`，正常帧输出精确 PD 力矩，遇到编码器单帧丢包（`std::nullopt`）时零抖动瞬切纯阻尼安全制动并上报 `ServoErrc::EncoderDropout` 状态码。

```cpp
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <optional>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

// ==================== 1. 冷路径组件：初始化与配置期使用异常 + RAII ====================

class UrdfConfigError : public std::runtime_error {
public:
    explicit UrdfConfigError(const std::string& msg)
        : std::runtime_error("URDF Config Error: " + msg) {}
};

// RAII 硬件抱闸守卫：哪怕上电校准中途抛异常，栈展开也必定自动落锁抱闸！
class BrakePowerGuard {
public:
    explicit BrakePowerGuard(std::string bus_name) : bus_name_(std::move(bus_name)) {
        std::cout << "[RAII] Bus '" << bus_name_ << "' energized for self-test.\n";
    }
    ~BrakePowerGuard() noexcept {
        if (!released_to_rt_) {
            std::cout << "[RAII] Exception/exit detected -> '" << bus_name_
                      << "' mechanical brake ENGAGED safely!\n";
        }
    }
    void handoff_to_realtime() noexcept { released_to_rt_ = true; }

private:
    std::string bus_name_;
    bool released_to_rt_{false};
};

class JointGainBank {
public:
    explicit JointGainBank(std::vector<double> kp_init) : kp_list_(std::move(kp_init)) {}

    // 强异常安全（Copy-and-Swap）：任一增益非法则整体回滚，绝不污染原有效配置
    void update_gains_strong(const std::vector<double>& candidate_kp) {
        std::vector<double> staging = candidate_kp;
        for (double kp : staging) {
            if (!std::isfinite(kp) || kp <= 0.0) {
                throw UrdfConfigError("stiffness kp must be positive and finite");
            }
        }
        kp_list_.swap(staging); // vector::swap 为 noexcept，无抛原子级提交
    }

    double kp_at(std::size_t idx) const noexcept { return kp_list_[idx]; }

private:
    std::vector<double> kp_list_;
};

// ==================== 2. 热路径组件：1 kHz 实时伺服环一律 noexcept ====================

enum class ServoErrc : std::uint8_t {
    Ok = 0,
    EncoderDropout = 1,
    NonFiniteInput = 2
};

struct ServoOutput {
    double torque_nm;
    ServoErrc err;
};

ServoOutput step_1khz_pd(std::optional<double> q_meas_rad,
                         double dq_meas_radps,
                         double q_target_rad,
                         double kp,
                         double kd) noexcept {
    // 编码器单帧丢包（nullopt）：纳秒级切入纯阻尼刹车模式，零异常、零堆分配
    if (!q_meas_rad.has_value()) {
        const double damping_tau = std::clamp(-kd * dq_meas_radps, -30.0, 30.0);
        return ServoOutput{damping_tau, ServoErrc::EncoderDropout};
    }

    if (!std::isfinite(*q_meas_rad) || !std::isfinite(dq_meas_radps)) {
        return ServoOutput{0.0, ServoErrc::NonFiniteInput};
    }

    const double raw_tau = kp * (q_target_rad - *q_meas_rad) - kd * dq_meas_radps;
    return ServoOutput{std::clamp(raw_tau, -30.0, 30.0), ServoErrc::Ok};
}

int main() {
    JointGainBank gains({80.0, 120.0});

    // --- 阶段一：冷路径加载含非法负数的参数包（观察栈展开先析构 guard，再进 catch！） ---
    try {
        BrakePowerGuard guard("leg_can0");
        gains.update_gains_strong({90.0, -15.0}); // 抛出 UrdfConfigError！
        guard.handoff_to_realtime();              // 被跳过，不会执行
    } catch (const UrdfConfigError& e) {
        std::cout << "[ColdPath Caught] " << e.what() << '\n';
    } catch (const std::exception& e) {
        std::cout << "[ColdPath Generic] " << e.what() << '\n';
    }

    std::cout << std::fixed << std::setprecision(2)
              << "[Rollback Check] knee kp preserved at " << gains.kp_at(1) << '\n';

    // --- 阶段二：1 kHz 热路径连续运行两拍（第 1 拍正常跟踪，第 2 拍丢包阻尼降级） ---
    const ServoOutput tick1 = step_1khz_pd(0.10, 0.50, 0.25, gains.kp_at(1), 4.0);
    const ServoOutput tick2 = step_1khz_pd(std::nullopt, 1.20, 0.25, gains.kp_at(1), 4.0);

    std::cout << "[1kHz Tick 1] err=" << static_cast<int>(tick1.err)
              << " | tau=" << tick1.torque_nm << " N*m\n";
    std::cout << "[1kHz Tick 2] err=" << static_cast<int>(tick2.err)
              << " | safe_damping_tau=" << tick2.torque_nm << " N*m\n";
    return 0;
}
```

编译运行后，请特别留意前两行输出验证的“先完成 RAII 析构抱闸、后进入 `catch` 块”的确定性时序：

```text
[RAII] Bus 'leg_can0' energized for self-test.
[RAII] Exception/exit detected -> 'leg_can0' mechanical brake ENGAGED safely!
[ColdPath Caught] URDF Config Error: stiffness kp must be positive and finite
[Rollback Check] knee kp preserved at 120.00
[1kHz Tick 1] err=0 | tau=16.00 N*m
[1kHz Tick 2] err=1 | safe_damping_tau=-4.80 N*m
```

---

## 8. 具身连接点：从本章通往机器人技术栈

- **RAII 栈展开原理 → 文件流与智能指针自动化资源托管**：本章见证了自定义 `BrakePowerGuard` 如何在异常飞出时稳稳落锁；进入下一章 [10 · 文件与流 I/O](./10-File-Handling.md) 与后续 [13 · 动态内存管理与智能指针](./13-Memory-Management.md)（及现代分册 [05 · 智能指针与内存管理](../modern/05-Smart-Pointers-and-Memory.md)），你将看到 `std::ifstream` 与 `std::unique_ptr` 正是用完全相同的机制根除了句柄与堆内存泄漏。
- **`noexcept` 移动契约 → 零拷贝大数据移交**：理解了 `noexcept` 如何解锁 `std::vector` 高速移动扩容，你在学习移动语义与点云帧跨模块移交时就能自觉写对 `T(T&&) noexcept`。
- **URDF 冷路径校验 → 真实机器人建模解析**：本章实战中的刚度/惯量合法性拦截，直接对应具身核心课 [URDF/MJCF 机器人建模与刚体动力学](../../embodied-core/04-Rigid-Body-Dynamics-and-URDF-MJCF.md) 中的物理参数正定性检查。
- **1 kHz 热路径 `noexcept` + 阻尼降级 → 工业实时控制底座**：直接通往 [实时控制与现代 C++20 工程实践](../../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 中的硬实时周期预算控制与安全状态机设计。

---

## 9. 常见误区

- **误以为 C++ 整数除以 `0` 会像 Python 一样自动抛异常**：整数除零在 C++ 中是未定义行为（直接触发硬件信号杀进程），浮点除零产生 `inf`/`NaN`；必须在运算前显式用 `if` 与 `std::isfinite` 校验。
- **按值捕获异常 `catch (std::exception e)` 或重抛写成 `throw e;`**：两者都会引发**对象切片（Object Slicing）**，丢失派生异常类型与具体的 `what()` 错误消息；一律使用 `catch (const std::exception& e)` 与裸 `throw;`。
- **把基类 `catch (const std::exception&)` 写在派生类 `catch` 前面**：导致后面的具体异常分支永远无法命中。
- **在析构函数 `~T()` 中向外抛出异常**：析构函数默认隐式 `noexcept`，一旦异常逃出析构函数将直接触发 `std::terminate()` 强行杀死进程。
- **在 1 kHz 实时控制循环中拿 `throw/catch` 当常规分支控制流**：栈展开的巨大不可预测时延会直接打爆毫秒级实时控制周期。

---

## 小结

- C++ 异常遵循**“按值 `throw`、按 `const` 引用 `catch`、先具体派生类后抽象基类”**三大准则，将深层错误检测点与高层恢复点解耦。
- **栈展开（Stack Unwinding）**保证异常回退路径上所有已构造局部自动对象按构造逆序自动析构，使 RAII 无需 `finally` 即可百分百守住内存与硬件安全。
- 通过“局部副本完成计算校验 + `noexcept` `swap` 切换”的 **Copy-and-Swap** 模式，可以轻松达成事务级的**强异常安全保证**。
- **`noexcept`** 违约即调用 `std::terminate()`；析构函数绝不可逃逸异常，移动构造函数应积极标注 `noexcept` 以加速容器扩容。在具身工程中严格恪守**冷路径用异常快速暴露配置错误、1 kHz 热路径用 `noexcept` + 状态码 / `std::optional` 零抖动兜底**的黄金分界线。

---

## 练习与参考答案

1. **为什么捕获异常时必须写 `catch (const std::exception& e)` 而不写按值捕获 `catch (std::exception e)`？如果在 `catch` 块中记录日志后想把原异常继续往上层传递，写 `throw;` 和写 `throw e;` 有什么本质区别？**
   - **参考答案**：按值捕获 `std::exception e` 会触发对象切片，将抛出的派生类异常（如 `UrdfConfigError`）强行截断为基类子对象，导致覆写的 `e.what()` 具体报错信息丢失并多出一次拷贝。同理，重抛时写裸 `throw;` 会原封不动继续传播原本那枚完整的派生类异常对象；而写 `throw e;` 会按 `e` 的静态类型 `std::exception` 拷贝抛出一枚被切片的新对象。
2. **如果在栈展开回退的过程中，某个局部对象的析构函数内部又抛出了一枚未被其自身捕获的异常，外层的 `catch (...)` 能够接住它吗？程序最终会发生什么？**
   - **参考答案**：外层 `catch (...)` **接不住**，程序会立即调用 `std::terminate()` 强行终止进程。因为自 C++11 起析构函数默认隐式标记为 `noexcept(true)`，且在已有活跃异常触发栈展开期间若再逃逸第二枚异常，C++ 语言规则直接判定为不可恢复终止。可能失败的关闭动作应拆分为普通成员函数，析构函数必须自行消化一切错误。
3. **假设自定义点云帧类 `LidarFrame` 实现了移动构造函数 `LidarFrame(LidarFrame&& other)` 却漏写了 `noexcept` 关键字，当 `std::vector<LidarFrame>` 因 `push_back` 容量不足而扩容搬家时，会产生什么隐蔽的性能退化？为什么？**
   - **参考答案**：`std::vector` 在扩容搬迁旧元素时将**放弃高速移动，退化为逐个调用昂贵的拷贝构造函数做深拷贝**。原因是 `std::vector::push_back` 承诺提供强异常安全保证：若移动构造未标 `noexcept`，搬迁到一半万一抛出异常，已被移空的旧元素无法恢复原状；只有看到 `noexcept` 承诺，标准库才敢安全启用零分配移动搬迁。
4. **在设计人形机器人软件栈时，“启动阶段解析关节 XML 限位文件”与“运行期 1 kHz 电机电流/力矩伺服计算”分别应该选择哪种错误处理机制？为什么？**
   - **参考答案**：启动阶段解析 XML 属于低频**冷路径**，应选用 **C++ 异常（如抛出自定义 `UrdfConfigError`）配合 RAII 守卫**，一旦配置残缺立即阻断带病上电并自动安全释放已开资源；而 `1 kHz` 电机伺服属于硬实时**热路径**，必须标记为 **`noexcept` 并采用 `enum class` 错误码或 `std::optional`**，因为异常 `throw` 栈展开具有数十至数百微秒的不可预测延迟尖刺，会直接击穿 `1 ms` 实时控制周期。

---

## 参考与来源

- [cppreference — Exceptions (`try`, `throw`, `catch`, Stack unwinding)](https://en.cppreference.com/w/cpp/language/exceptions)
- [cppreference — `noexcept` specifier](https://en.cppreference.com/w/cpp/language/noexcept_spec)
- [cppreference — `std::optional` (C++17)](https://en.cppreference.com/w/cpp/utility/optional)
- [C++ Core Guidelines — E: Error handling (RAII, `noexcept`, Exception safety)](https://isocpp.github.io/CppCoreGuidelines/CppCoreGuidelines#S-errors)
- [C++ Core Guidelines — E.16: Destructors, deallocation, and `swap` must never fail](https://isocpp.github.io/CppCoreGuidelines/CppCoreGuidelines#Re-never-fail)
