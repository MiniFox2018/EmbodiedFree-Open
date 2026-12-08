# 11 · 模板与编译期泛型：从单态化零开销到固定维具身向量

> **学习目标**：深入理解 C++ 模板“编译期单态化（Monomorphization）”的零开销抽象本质，从零掌握函数模板语法与实参推导冲突排查、类模板与非类型模板参数（NTTP）及 C++17 CTAD；透彻剖析“模板实现为何必须放在头文件”的独立编译原理，掌握类模板全特化/偏特化、`if constexpr`、可变参数模板折叠表达式与 C++20 `concept` 基础约束，并亲手打造栈上零堆分配的 `FixedVec<T, DOF>` 机器人关节向量微核。

> **前置建议**：建议先完成 [03 · 函数与传参机制](./03-Functions.md)、[06 · 面向对象编程](./06-OOP.md) 与 [08 · STL 容器与算法](./08-STL.md)。可对照 Python 分册 [03 · 函数、作用域与类型提示](../../python-core/03-Functions.md) 体会动态鸭子类型与编译期静态多态的设计分野。

---

## 1. 为什么需要模板？单态化与零开销抽象的秘密

### 1.1 从“复制粘贴重载”到人生第一个函数模板

在机器人底层代码中，我们每天都要做“限幅（Clamping）”运算——把电机电流限制在 $[-15, +15]$ 安培，或者把 PWM 占空比整数限制在 $[0, 1000]$。在没学模板之前，依靠第 03 章的**函数重载**，你不得不把完全相同的四行逻辑复制粘贴三遍：

```cpp
int clamp_val(int v, int lo, int hi) {
    return (v < lo) ? lo : ((v > hi) ? hi : v);
}
double clamp_val(double v, double lo, double hi) {
    return (v < lo) ? lo : ((v > hi) ? hi : v);
}
// 如果明天还要支持 float、std::int64_t 呢？难道再复制粘贴十遍？
```

复制粘贴不仅枯燥，一旦未来发现边界条件写反了，还得在十个地方同步修改。**C++ 模板（Template）**正是为了解决这一痛点而生：它允许你把“数据类型本身”抽成一个待填空的占位符 `T`，写出一份**代码蓝图（Blueprint）**，让编译器在编译时自动替你印制出各个具体类型的函数！

把上面的重复代码改写成函数模板，只需在函数头上方加一行 `template <typename T>`：

```cpp
#include <iostream>

// template <typename T> 声明：接下来的函数是一份带类型参数 T 的模板蓝图
template <typename T>
T clamp_val(const T& v, const T& lo, const T& hi) {
    if (v < lo) return lo;
    if (v > hi) return hi;
    return v;
}

int main() {
    // 调用方式 1：显式在尖括号 <...> 中告诉编译器 T 是什么类型
    int pwm = clamp_val<int>(1250, 0, 1000);

    // 调用方式 2（日常推荐）：省略尖括号，编译器根据实参自动推导出 T = double！
    double torque_nm = clamp_val(-42.5, -35.0, 35.0);

    std::cout << "pwm=" << pwm << ", torque=" << torque_nm << '\n';
    return 0;
}
```

初学者阅读这段语法只需先解开两个小疑问：

- **`typename` 和 `class` 有区别吗？** 在 `template <typename T>` 尖括号里，写成 `template <class T>` **语法语义 100% 完全等价**，哪怕 `T` 传入的是基础类型 `int` 或 `double` 也完全合法！`class` 是早期 C++ 沿用下来的写法，现代 C++ 更推荐写语义更直白的 `typename`（意为“任意类型名”）。
- **`const T&` 为什么要加？** 当未来有人拿占用较大内存的自定义结构体调用模板时，`const T&` 保证只传只读引用而**零拷贝**；而对于 `int`、`double` 这类小标量，编译器优化器内联后会直接装入 CPU 寄存器，没有任何引用间接寻址负担。

### 1.2 跨学科心智模型：Python 动态查表 vs 虚函数表 vs 编译期单态化

学过 Python 的同学可能会疑惑：*“Python 里写 `def clamp_val(v, lo, hi):` 连 `template` 都不用写，天然支持整数和小数，为什么说 C++ 模板才是 1 kHz 脊髓闭环的杀手锏？”*

我们把 **Python 动态多态**、第 06 章的 **C++ `virtual` 运行期多态** 与本章的 **C++ `template` 编译期静态多态** 放在显微镜下对比机器指令的执行路径：

```text
[1] Python 动态鸭子类型 (运行期逐次查表):
    v < lo  --> 查 PyObject 类型指针 --> 查 __lt__ 函数槽 --> 装箱/拆箱堆对象 (约数十纳秒)

[2] C++ virtual 继承多态 (运行期虚表间接跳转):
    obj->step() --> 读对象头部 vptr --> 查 vtable 函数地址 --> 间接跳转 (难以内联优化)

[3] C++ Template 单态化 Monomorphization (编译期专属冲压成型，运行期零额外开销!):
                    +---> 生成专属机器码 clamp_val<int>(...)    --> 直接内联为 cmp + cmov 指令!
    模板蓝图 T -----+
                    +---> 生成专属机器码 clamp_val<double>(...) --> 直接内联为浮点寄存器比较指令!
```

编译器把同一份模板蓝图根据实际用到的每一种具体类型（`int`、`double`），在**编译阶段**各自生成一份独立、确定类型的原生函数的过程，在编程语言理论中称为**单态化（Monomorphization）**。

单态化带来了两条硬核红利：第一，对象头上不需要背负 8 字节的 `vptr` 虚表指针；第二，因为函数体在编译期完全透明，编译器可以把模板函数代码**原地内联（Inline）**展开到 1 kHz 控制循环内部，甚至进一步合并成单条 CPU 向量指令（SIMD）——你享受了高层泛型代码的优雅简洁，付出的运行期抽象税却是**绝对的零**！

为了彻底厘清何时该用第 06 章的 `virtual` 继承、何时该用本章的 `template` 模板，请对照这张**动静态多态工程决策表**：

| 对比维度 | Python 动态多态 | C++ `virtual` 动态多态 | C++ `template` 静态多态 |
| :--- | :--- | :--- | :--- |
| **绑定决议时机** | 运行期逐次查哈希/类型槽 | 运行期查虚函数表 `vtable` | **编译期单态化决议** |
| **单次调用开销** | 高（纳秒至数十纳秒 + 装箱） | 低（1 次指针解引用，阻碍内联） | **零额外开销（可 100% 内联展开）** |
| **异构集合存储** | 天然支持同一列表混装任意对象 | 支持 `vector<Base*>` 存放不同子类 | 不直接混装（不同 `<T>` 是不同类型） |
| **具身机器人典型场景** | 高层任务规划脚本、训练配置编排 | 插件式传感器驱动管理器、运行期加载插件 | **1 kHz 矩阵/向量运算、滤波器、零拷贝通信** |

同时，C++ 模板遵循**按需实例化（Lazy Instantiation）**原则：模板本身只是图纸，不占半个字节机器码；只有代码中真正调用了某个类型的模板函数（或类模板的某个具体成员函数），编译器才会去实例化并检查那一部分代码。

---

## 2. 函数模板与类型推导：编译器如何猜出 `T`？

### 2.1 按值传参 `T` 与按引用传参 `const T&` 的推导细则

当你省略 `<...>` 让编译器从函数实参自动反推 `T` 时，形参声明是否带引用 `&` 会直接影响推导结果：

- **按引用形参 `func(const T& x)`**：保留实参的原始底层形态（不发生数组退化），例如传入 `int arr[4]` 时，`T` 被精确推导为数组类型 `int[4]`。
- **按值形参 `func(T x)`**：因为要拷贝生成一份全新的独立副本 `x`，编译器会自动**剥离实参顶层的 `const` 修饰与引用 `&`**，且若传入原生数组 `int arr[4]` 会退化推导为指针 `int*`（字符串字面量 `"imu"` 则退化为 `const char*`）。

### 2.2 预测误差反例：为什么 `max_val(2, 3.5)` 会当场编译报错？

来看一个所有 C++ 新手都会踩中的经典反直觉现场！第 03 章学普通函数 `double add(double a, double b)` 时，调用 `add(2, 3.5)` 顺滑无比（整数 `2` 会隐式提升为 `2.0`）。那对下面的单参数函数模板调用 `max_val(2, 3.5)`，结果如何？

```cpp
template <typename T>
T max_val(const T& a, const T& b) {
    return (a < b) ? b : a;
}

// double r = max_val(2, 3.5);
// 编译当场报错：no matching function for call to 'max_val'
// candidate template ignored: deduced conflicting types for parameter 'T' ('int' vs. 'double')
```

为什么编译器突然变得如此“铁面无私”？因为在**模板实参推导阶段，C++ 严禁对参与推导的形参做隐式算术类型转换**！编译器看了一眼第一个参数 `2`，认为 `T` 必须是 `int`；再看一眼第二个参数 `3.5`，认为 `T` 必须是 `double`——两边口供对不上，编译器绝不自作聪明瞎猜你到底想要截断成 `int` 还是提升成 `double`，直接拒绝编译！

遇到异构数值混合调用，工程上有三种干净利落的标准解法：

```cpp
#include <iostream>
#include <type_traits>

template <typename T>
T max_same(const T& a, const T& b) {
    return (a < b) ? b : a;
}

// 解法 B：声明两个独立模板参数 T 和 U，用标准库 std::common_type_t 推导公共安全返回类型
template <typename T, typename U>
std::common_type_t<T, U> max_common(const T& a, const U& b) {
    using Common = std::common_type_t<T, U>; // 对 int 和 double，Common 即为 double
    const Common ca = static_cast<Common>(a);
    const Common cb = static_cast<Common>(b);
    return (ca < cb) ? cb : ca;
}

int main() {
    // 解法 A：调用点显式写出 <double>，跳过推导阶段，此时整数 2 正常隐式转为 2.0
    double r1 = max_same<double>(2, 3.5);

    // 解法 B：调用双模板参数版本，自动推导出 T = int, U = double -> 返回 double
    double r2 = max_common(2, 3.5);

    // 解法 C（最推荐的具身工程习惯）：从源头统一物理量字面量类型，写 2.0 而非 2
    double r3 = max_same(2.0, 3.5);

    std::cout << r1 << ' ' << r2 << ' ' << r3 << '\n'; // 输出: 3.5 3.5 3.5
    return 0;
}
```

---

## 3. 类模板与非类型模板参数：揭开 Eigen 零堆分配的底牌

### 3.1 手把手编写类模板与 C++17 类模板实参推导（CTAD）

不仅函数可以参数化，第 06 章学的 `class` 和 `struct` 同样可以加上 `template <typename T>` 变成**类模板**——你在第 04、08 章熟练使用的 `std::vector<double>`、`std::pair<int, double>` 本身全都是标准库写好的类模板！我们来亲手写一个记录“传感器读数 + 采集时间戳”的泛型数据包 `StampedSample<T>`：

```cpp
#include <cstdint>
#include <iostream>

template <typename T>
struct StampedSample {
    std::uint64_t timestamp_us{};
    T payload{};

    // 在类模板花括号内部，写类名 StampedSample 等同于 StampedSample<T>
    bool is_newer_than(const StampedSample& other) const noexcept {
        return timestamp_us > other.timestamp_us;
    }
};

int main() {
    // 传统显式指定模板类型：构造携带 double 角度的采样包
    StampedSample<double> joint_sample{1000u, 1.57};

    // C++17 类模板实参推导（CTAD）：常见标准容器如 std::array / std::pair 可直接省略尖括号！
    // 例如 std::pair kv{42, 3.14}; 会自动被编译器推导为 std::pair<int, double>
    std::cout << "ts=" << joint_sample.timestamp_us << ", val=" << joint_sample.payload << '\n';
    return 0;
}
```

注意：如果把类模板的成员函数放到类外部实现，每一个成员函数头顶都必须重新带上完整的 `template <typename T>` 且类名必须写全 `StampedSample<T>::函数名`——因此工程中绝大多数简短的类模板成员都直接写在类定义花括号内部（天然隐式 `inline`）。

此外，就像普通函数形参可以设默认值一样，**模板参数也支持默认类型或默认值**！例如声明 `template <typename T = double> struct LowPassFilter { ... };` 后，调用方写 `LowPassFilter<float> f1;` 会使用 `float`，而直接写带空尖括号的 `LowPassFilter<> f2;`（C++17 起若构造函数无参甚至可省略尖括号写 `LowPassFilter f2;`）就会自动采用默认双精度类型 `double`。（延伸特性可参阅 [modern/02 · 语言可用性强化](../modern/02-Language-Usability.md)）。

### 3.2 非类型模板参数（NTTP）：为什么机器人不用 `std::vector` 算 6 维运动学？

尖括号 `<...>` 里难道只能放类型 `typename T` 吗？**绝非如此！** C++ 允许在模板参数里直接传入**编译期已知的整数常量**（如 `std::size_t N`、`int Rows`，C++17 起甚至支持用 `template <auto V>` 自动推导常量类型，C++20 更放宽支持浮点与字面量结构体），这叫做**非类型模板参数（Non-Type Template Parameters, NTTP）**。

你在第 04 章见过的 `std::array<double, 6>`，第二个参数 `6` 就是一个非类型模板参数！更进一步，整个机器人学界统治级的线性代数库 **Eigen**（`Eigen::Matrix<double, 6, 6>`、`Eigen::Vector3d` 即 `Matrix<double, 3, 1>`），其性能封神的核心秘密正在于此！

请看在 1 kHz 机械臂逆运动学求解器中，`std::vector<double>(6)` 与基于非类型模板参数的 `FixedVec<double, 6>` 在内存布局与硬件开销上的天壤之别：

```text
[A] 动态容器 std::vector<double> v(6) —— 每次构造都向操作系统堆伸手要内存！
    CPU 栈帧 (Stack, 24 bytes)              操作系统堆内存 (Heap, 48 bytes, 地址不连续)
   +--------+--------+--------------+      +------+------+------+------+------+------+
   | begin* |  end*  | capacity_end*| ---> | d[0] | d[1] | d[2] | d[3] | d[4] | d[5] |
   +--------+--------+--------------+      +------+------+------+------+------+------+
   隐患：堆分配器加锁竞争（实时抖动！）+ 指针间接寻址缓存未命中（Cache Miss）

[B] 固定维模板 FixedVec<double, 6> f —— 48 字节直接平铺在当前 CPU 栈帧内部！
    CPU 栈帧 (Stack, 紧挨局部变量，精确 48 bytes，无任何指针头!)
   +------+------+------+------+------+------+
   | d[0] | d[1] | d[2] | d[3] | d[4] | d[5] |
   +------+------+------+------+------+------+
   优势：构造耗时 O(1)（仅移动栈顶寄存器 RSP）+ 零堆分配 + 循环次数 6 编译期写死可完全展开！
```

同时请注意边界代价：由于 `FixedVec<double, 6>` 和 `FixedVec<double, 7>` 在编译器眼里是**两个毫不相干的独立类**，维度 `N` 必须在写代码时（编译期）就确定下来；如果点云一帧有 32145 个点、下一帧有 29800 个点（运行期动态变化），则仍需使用预留好容量的 `std::vector`（配合 `.reserve()`）。**小固定维度状态向量上栈模板，大动态点云图像预分配上堆容器**——这是具身 C++ 内存设计的黄金分野。

---

## 4. 为什么模板实现通常必须写在头文件 `.hpp` 里？

### 4.1 跨翻译单元“失明症”与链接期 `undefined reference` 复盘

在写普通函数和类时，老师都会教你“头文件 `.hpp` 放声明，源文件 `.cpp` 放函数体实现”。很多同学照猫画虎，把模板也拆成 `vec_ops.hpp` 和 `vec_ops.cpp`，结果每个 `.cpp` 编译都绿灯通过，最后一步合并生成可执行文件时却轰然炸出链接错误 **`undefined reference to 'double scale<double>(double)'`**！

为什么普通函数能拆开，模板拆开就崩？看看第 01 章讲过的**独立编译模型**在幕后发生了什么：

```text
  [ vec_ops.cpp ] (含 template 函数体，但没人调用它)
        │  独立编译：按需实例化！既然本文件没人用 scale<double>，生成的机器码个数 = 0！
        v
  [ vec_ops.o ]   (空空如也：没有任何 scale<double> 二进制指令)
                                                                \
                                                                 +--> [ 链接器 Linker ]
                                                                /     两边一对账：找不到指令！
  [ main.cpp ]    (#include "vec_ops.hpp"，调用了 scale(3.5))  /      报错: undefined reference!
        │  独立编译：只看到头文件里的函数头声明，看不到函数体，只能记下一张“欠条符号”
        v
  [ main.o ]      (贴着欠条：急寻 scale<double> 的机器码地址！)
```

真相大白：**编译器在编译调用方 `main.cpp` 的那一刻，必须同时亲眼看到模板的完整函数体源码，才能当场为 `double` 冲压生成机器码！**

### 4.2 头文件单点交付规范与代码膨胀治理

因此，C++ 工程界对待模板的统一铁律是：**将函数模板与类模板的声明和完整实现全部直接写在头文件 `.hpp` 中**（这也解释了为什么著名矩阵库 Eigen 和 JSON 库 `nlohmann/json` 都是纯头文件库 Header-Only Library，只需 `#include` 即可直接使用，连 `.cpp` 库文件都不用编译！）。

那如果一个超大型机器人工程有 100 个 `.cpp` 文件都包含了重型模板并各自实例化了一遍 `Matrix<double, 6, 6>`，会不会拖慢编译速度或引起**代码膨胀（Code Bloat）**？

1. 首先不用担心最终程序里有 100 份重复机器码：现代链接器会自动识别并合并各个 `.o` 里完全相同的模板实例副本，只保留一份。
2. 若想省去 99 次重复编译耗时，可在头文件中加一句 `extern template class FixedVec<double, 6>;`（告诉其他 `.cpp` 别自己重复生成了），然后在唯一一个 `fixed_vec_inst.cpp` 里写 `template class FixedVec<double, 6>;` 集中生成一次机器码即可。

---

## 5. 模板特化、`if constexpr`、可变参数与 C++20 `concept` 初探

### 5.1 类模板全特化与偏特化 vs 函数模板定制铁律

有时通用模板蓝图适用于 99% 的类型，但面对某一种特殊类型（如 `bool` 或裸指针 `T*`）需要单独定制专属存储或打印逻辑，这就叫**模板特化（Template Specialization）**：

```cpp
#include <iostream>

// 1. 通用主类模板（Primary Template）：匹配任意默认类型 T
template <typename T>
struct TypeDescriptor {
    static const char* name() { return "general value"; }
};

// 2. 类模板全特化（Full Specialization）：尖括号清空 template <>，专门针对 double 定制
template <>
struct TypeDescriptor<double> {
    static const char* name() { return "64-bit IEEE754 float"; }
};

// 3. 类模板偏特化（Partial Specialization）：保留 T，专门拦截“一切指针类型 T*”！
template <typename T>
struct TypeDescriptor<T*> {
    static const char* name() { return "raw memory pointer"; }
};
```

这里有一条省去你无数踩坑弯路的**语法硬边界**：

- **只有类模板（及变量模板）支持偏特化，函数模板在 C++ 语法上绝对禁止偏特化！**（写 `template <typename T> void foo<T*>(T* p)` 直接语法报错）。
- **定制函数行为的黄金法则**：千万不要去全特化函数模板（它不参与常规第一轮重载竞争，顺序稍变行为诡异）；想对特殊类型定制函数，要么直接写一个**普通非模板重载函数**（重载决议天然优先匹配精确的普通函数），要么直接在同一个函数模板里用下面要讲的 **`if constexpr`**！

### 5.2 编译期分支裁剪 `if constexpr` 与 C++20 `concept` 契约门卫

普通的 `if (条件)` 是在程序运行时判断，无论走哪个分支，**`if` 和 `else` 两边的代码在编译期都必须语法合法**。而在模板里，传入整数和传入字符串能调用的操作截然不同！C++17 引入的 **`if constexpr`（编译期常量条件分支）** 配合 `<type_traits>` 类型特征查询，可以在实例化某类型时**把不成立的 `else` 分支像剪刀一样在编译期彻底剪掉，连语法检查都不对被剪掉的分支做**：

```cpp
#include <concepts>
#include <iostream>
#include <string>
#include <type_traits>

// C++20 Concept：给模板参数 T 立下清晰门规——只准整数或浮点数入内！
template <typename T>
concept Arithmetic = std::integral<T> || std::floating_point<T>;

template <Arithmetic T>
std::string format_register(T value) {
    if constexpr (std::is_integral_v<T>) {
        // 当 T = double 时，这整段分支在编译期直接蒸发，即便里面写位运算 (value & 1) 也绝不报错！
        return "INT_REG=" + std::to_string(value) + ((value & 1) ? " (odd)" : " (even)");
    } else {
        return "FLT_REG=" + std::to_string(value);
    }
}
```

注意看上面函数头顶的 `template <Arithmetic T>`！在没有 C++20 **Concepts（概念约束）** 之前，如果你不小心拿 `std::string` 调用了算术模板，编译器会一头扎进模板最深处报出上百行天书般的运算符缺失堆栈；而加上 `concept Arithmetic` 后，编译器在**调用门口第一行**就会给出人类一眼秒懂的提示：`constraints not satisfied: 'std::string' does not satisfy 'Arithmetic'`！（C++20 Concepts 的更多组合语法将在 [modern/10 · C++20 核心新特性](../modern/10-Cpp20.md) 深入展开）。

### 5.3 可变参数模板（Variadic Templates）与折叠表达式初探

你在标准库里一定见过像 `vec.emplace_back(a, b, c)` 这样能接收**任意个数、任意类型参数**的神奇函数。它的底层正是 C++11 引入的**可变参数模板**（省略号 `...` 读作**参数包 Parameter Pack**），配合 C++17 的**折叠表达式（Fold Expressions）**，无需写复杂的递归就能优雅展开任意个传感器读数：

```cpp
#include <iostream>

// typename... Args 表示“打包接收 0 个或多个任意类型”
// const Args&... args 表示“打包接收对应个数的只读引用实参”
template <typename... Args>
void log_all_sensors(const Args&... args) {
    std::cout << "[Count=" << sizeof...(Args) << "] "; // sizeof...(Args) 编译期算出实参个数
    ((std::cout << args << ' '), ...);                 // 逗号折叠表达式：依次对每个参数执行打印
    std::cout << '\n';
}

// 二元左折叠 (0.0 + ... + vals)：即使传入 0 个参数也能安全返回初始值 0.0！
template <typename... Ts>
constexpr double sum_currents(Ts... vals) noexcept {
    return (0.0 + ... + static_cast<double>(vals));
}
```

当你调用 `sum_currents(1.2, 3.5, 0.8)` 时，编译器会在编译期直接将折叠表达式展开为 `(((0.0 + 1.2) + 3.5) + 0.8)`——依然是纯粹的编译期展开，运行期零循环调度开销！

---

## 6. 具身综合实战微核：零堆分配 `FixedVec<T, DOF>` 关节空间运算器

现在，我们综合运用本章所学的 **C++20 `concept` 浮点约束**、**类模板与非类型模板参数 `DOF`**、**`constexpr` 编译期求值**、**点积与安全力矩限幅** 以及 **可变参数折叠表达式**，亲手打造一个微缩版 Eigen 固定维关节向量模板 `FixedVec<T, DOF>`，并在一个 6 自由度机械臂单步 PD 阻抗控制与功率监测场景中实测验证！

```cpp
#include <array>
#include <cmath>
#include <concepts>
#include <cstddef>
#include <iomanip>
#include <iostream>

// C++20 Concept：锁定标量类型必须为标准浮点数（float / double / long double）
template <typename T>
concept RealScalar = std::floating_point<T>;

// 编译期固定自由度机器人关节向量：纯栈连续内存，零堆分配，零虚表开销
template <RealScalar T, std::size_t DOF>
class FixedVec {
    static_assert(DOF > 0, "Robot degrees of freedom (DOF) must be > 0.");

public:
    std::array<T, DOF> data{}; // 直接在对象内部平铺 T[DOF] 连续数组

    static constexpr std::size_t size() noexcept { return DOF; }

    constexpr T& operator[](std::size_t i) noexcept { return data[i]; }
    constexpr const T& operator[](std::size_t i) const noexcept { return data[i]; }

    // 向量逐元素相减：计算关节位置误差 e = q_des - q_cur
    constexpr FixedVec operator-(const FixedVec& rhs) const noexcept {
        FixedVec out{};
        for (std::size_t i = 0; i < DOF; ++i) {
            out[i] = data[i] - rhs[i];
        }
        return out;
    }

    // 标量增益乘法：v * gain
    constexpr FixedVec operator*(T gain) const noexcept {
        FixedVec out{};
        for (std::size_t i = 0; i < DOF; ++i) {
            out[i] = data[i] * gain;
        }
        return out;
    }

    // 向量点积（内积）：机械臂总瞬时机械功率 P = tau · dq
    constexpr T dot(const FixedVec& rhs) const noexcept {
        T acc = static_cast<T>(0);
        for (std::size_t i = 0; i < DOF; ++i) {
            acc += data[i] * rhs[i];
        }
        return acc;
    }

    // L2 欧氏范数：评估误差收敛幅度
    T norm() const noexcept {
        return std::sqrt(this->dot(*this));
    }

    // 关节对称/非对称硬限幅：死守电机峰值扭矩安全红线
    constexpr FixedVec clamped(T lo, T hi) const noexcept {
        FixedVec out{};
        for (std::size_t i = 0; i < DOF; ++i) {
            if (data[i] < lo) {
                out[i] = lo;
            } else if (data[i] > hi) {
                out[i] = hi;
            } else {
                out[i] = data[i];
            }
        }
        return out;
    }
};

// 可变参数模板 + 折叠表达式：跨不同自由度子系统（如 6 轴臂 + 2 指夹爪）汇总误差范数
template <typename... Vecs>
double sum_norms(const Vecs&... vecs) noexcept {
    return (0.0 + ... + static_cast<double>(vecs.norm()));
}

int main() {
    using JointVec6d = FixedVec<double, 6>;

    // 编译期静态断言验证：6 个 double 严丝合缝占用 48 字节，零指针管理头开销！
    static_assert(sizeof(JointVec6d) == 6 * sizeof(double));

    constexpr JointVec6d q_des{{0.50, -0.80, 1.20, 0.00, 0.60, -0.30}};
    constexpr JointVec6d q_cur{{0.10, -0.20, 0.40, 0.05, 0.55, -0.30}};
    constexpr JointVec6d dq_cur{{0.20, -0.50, 0.80, 0.00, 0.10, 0.00}};

    // 甚至在编译期即可求值完整关节空间 PD 控制律：tau = Kp * (q_des - q) - Kd * dq
    constexpr double kp = 60.0;
    constexpr double kd = 4.0;
    constexpr JointVec6d pos_err = q_des - q_cur;
    constexpr JointVec6d raw_tau = (pos_err * kp) - (dq_cur * kd);
    constexpr JointVec6d cmd_tau = raw_tau.clamped(-35.0, 35.0);
    constexpr double mech_power_w = cmd_tau.dot(dq_cur);

    // 协同检查 6 自由度主臂与 2 自由度夹爪的总体跟踪误差范数之和
    constexpr FixedVec<double, 2> gripper_err{{0.03, -0.04}};
    const double total_err_norm = sum_norms(pos_err, gripper_err);

    std::cout << std::fixed << std::setprecision(2);
    std::cout << "[FixedVec<double, 6>] sizeof=" << sizeof(JointVec6d) << " bytes\n";
    std::cout << "  raw_tau (N*m) : [";
    for (std::size_t i = 0; i < JointVec6d::size(); ++i) {
        std::cout << (i == 0 ? "" : ", ") << raw_tau[i];
    }
    std::cout << "]\n  cmd_tau (N*m) : [";
    for (std::size_t i = 0; i < JointVec6d::size(); ++i) {
        std::cout << (i == 0 ? "" : ", ") << cmd_tau[i];
    }
    std::cout << "]\n  mech_power    : " << mech_power_w << " W\n";
    std::cout << "  combined_norm : " << std::setprecision(4) << total_err_norm << '\n';
    return 0;
}
```

使用 C++20 严格警告模式编译并运行：

```bash
clang++ -std=c++20 -Wall -Wextra -Wpedantic ch11_fixedvec.cpp -o ch11_fixedvec
./ch11_fixedvec
```

终端输出如下：

```text
[FixedVec<double, 6>] sizeof=48 bytes
  raw_tau (N*m) : [23.20, -34.00, 44.80, -3.00, 2.60, 0.00]
  cmd_tau (N*m) : [23.20, -34.00, 35.00, -3.00, 2.60, 0.00]
  mech_power    : 49.90 W
  combined_norm : 1.1294
```

仔细品味这段微核的精妙之处：第 3 号关节原始计算扭矩 `44.80 N*m` 超出了电机安全峰值，被 `clamped(-35.0, 35.0)` 稳稳削平至 `35.00 N*m`；整个计算过程不仅**零堆内存分配**，甚至加上 `constexpr` 后直接在编译器内部就算出了结果，运行时连半个时钟周期都没多花！

---

## 7. 具身连接点：从本章通往机器人技术栈

读懂了本章的模板与非类型模板参数，你再打开任何工业级 C++ 机器人开源仓库（如 Pinocchio、Drake、ROS 2 `rclcpp`）将不再觉得满屏尖括号 `<...>` 像天书：

- **`FixedVec<T, DOF>` → Eigen 矩阵库与刚体动力学引擎**：本章手写的固定维模板正是 `Eigen::Matrix<Scalar, Rows, Cols>` 的核心骨架；在 [刚体运动学、SO(3)/SE(3) 李群与空间几何](../../embodied-core/03-PoE-Kinematics-and-Inverse-Kinematics.md) 与 [URDF/MJCF 建模与刚体动力学算法](../../embodied-core/04-Rigid-Body-Dynamics-and-URDF-MJCF.md) 中，无论是 $4 \times 4$ 齐次变换矩阵 $\mathbf{T} \in SE(3)$ 还是 $6 \times N$ 几何雅可比矩阵 $\mathbf{J}(q)$，乃至支持自动微分的对偶四元数标量替换（把 `double` 换成自动微分类型 `Jet<double>`），全靠模板单态化实现零开销运行。关于向量内积与范数的数学性质亦可参看 [范数距离与相似性](../../ai-foundations/数学与数值计算专题/05-范数距离与相似性.md)。
- **可变参数模板与类型特征 → ROS 2 消息订阅回调**：在 [ROS 2、DDS 通信模型与控制接口](../../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 中，`node->create_subscription<ImuMsg>(...)` 正是通过类模板与函数模板推导你传入的回调函数签名，在编译期完成消息反序列化绑定。
- **头文件模板交付 → 预处理防重保护与编译加速**：既然模板代码必须大批放进 `.hpp` 头文件中，如果两个头文件重复包含了同一个 `fixed_vec.hpp` 会怎样？翻开下一章 [12 · 预处理、头文件工程与宏排雷](./12-Preprocessing.md)，我们将彻底掌握多文件头文件防重护栏与大型工程解耦术！

---

## 8. 常见误区

- **把模板的声明留在 `.hpp` 却把函数体实现藏进 `.cpp`**：导致其他 `.cpp` 调用点在编译时看不到模板定义体而无法生成机器码，最终在链接阶段报 `undefined reference`。
- **误以为函数模板实参推导会自动做 `int` → `double` 隐式转换**：`max_val(2, 3.5)` 会直接报类型推导冲突；需显式写 `max_val<double>(2, 3.5)`、统一实参类型，或设计双模板参数配合 `std::common_type_t`。
- **试图偏特化函数模板或滥用函数模板全特化**：C++ 语法根本禁止函数模板偏特化；需要为特殊类型定制函数时，优先编写普通重载函数或在函数模板内使用 `if constexpr`。
- **误把动态运行期变量传给非类型模板参数**：写 `int n = 6; FixedVec<double, n> v;` 会编译失败，非类型模板实参必须是 `constexpr` 编译期常量表达式。
- **对所有规模的矩阵一刀切使用固定尺寸模板**：对 $3 \times 3$、$6 \times 1$ 小尺寸用固定模板性能极佳，但若对 $1000 \times 1000$ 大矩阵用栈上固定模板，会直接撑爆几 MB 上限的线程调用栈（Stack Overflow）并引发严重代码膨胀！大尺寸动态数据应改用堆存储容器。

---

## 小结

- C++ 模板通过**编译期单态化（Monomorphization）**按需为每种实际调用的类型冲压出专属原生函数，既免去了虚函数表跳转，又允许编译器彻底内联与 SIMD 向量化，完美诠释**零开销抽象**。
- 函数模板推导遵循严格的模式匹配而不做隐式算术转换；类模板结合**非类型模板参数（如 `template <typename T, std::size_t N>`）**可在栈帧上直接铺开定长连续数组，彻底消灭 1 kHz 控制环中的动态堆分配抖动。
- 受独立翻译单元模型制约，通用模板的声明与实现应完整置于 `.hpp` 头文件中（超大型工程可辅以 `extern template` 收敛重复实例化耗时）。
- 现代泛型编程倡导用类模板特化、`<type_traits>` + `if constexpr`（C++17）、可变参数折叠表达式与 `concepts`（C++20）构建意图清晰、报错友好的编译期静态契约。

---

## 练习与参考答案

1. **对单模板参数函数 `template <typename T> T clamp_one(T v, T lo, T hi)`，为什么调用 `clamp_one(5, 0.0, 10.0)` 会编译失败？请给出两种无需重写复杂逻辑的解决方式。**
   - **参考答案**：第一个实参 `5` 推导出 `T = int`，而后两个实参 `0.0` 和 `10.0` 推导出 `T = double`；模板实参推导阶段不执行隐式算术类型转换，导致 `T` 推导矛盾报错。解决方式：① 在调用点显式指定模板类型 `clamp_one<double>(5, 0.0, 10.0)`；② 统一字面量类型为 `clamp_one(5.0, 0.0, 10.0)`。
2. **某工程师将 `template <typename T> T sqr_norm(T x, T y)` 的声明放在 `geom.hpp`，函数体实现写在 `geom.cpp`，在 `controller.cpp` 中 `#include "geom.hpp"` 并调用 `sqr_norm(3.0, 4.0)`，为何编译不报错而链接时报 `undefined reference`？如何修复？**
   - **参考答案**：编译器按翻译单元各自独立工作：编译 `geom.cpp` 时其中没有任何代码调用 `sqr_norm<double>`，按需实例化机制未生成任何机器码；编译 `controller.cpp` 时仅能看见函数声明而看不见函数体，只能留下未解析符号等待链接，最终两边均无实现。标准修复方式是将 `sqr_norm` 的完整函数体直接移入 `geom.hpp` 头文件中。
3. **在 1 kHz 机械臂实时控制循环内计算 6 维关节误差向量，为什么工业界普遍使用类似 `FixedVec<double, 6>`（或 `Eigen::Matrix<double, 6, 1>`）而非每次新建 `std::vector<double>(6)`？**
   - **参考答案**：`std::vector<double>(6)` 的元素存储在操作系统堆上，每次构造与析构都会触发动态内存分配器（`new`/`delete`），不仅存在全局堆锁竞争引发不可预测的毫秒级实时抖动，还会因指针间接寻址降低 CPU 缓存命中率；而 `FixedVec<double, 6>` 利用非类型模板参数将 48 字节连续铺设在当前栈帧内，零堆内存分配且编译期已知循环长度 `6`，便于编译器循环展开与自动向量化。
4. **能否写出 `template <typename T> void serialize<T*>(T* ptr)` 这样的函数模板偏特化代码？若要在泛型函数中区分整数与浮点数执行不同分支，C++17 起最推荐怎么写？**
   - **参考答案**：不能，C++ 标准语法严禁对函数模板进行偏特化（仅类模板与变量模板支持偏特化）。针对指针可单独写一个函数模板重载 `template <typename T> void serialize(T* ptr)`；若在函数体内按整数或浮点数分流，C++17 起最推荐配合 `<type_traits>` 编写编译期分支 `if constexpr (std::is_integral_v<T>) { ... } else if constexpr (std::is_floating_point_v<T>) { ... }`。

---

## 参考与来源

- [cppreference — Templates (`function`, `class`, `NTTP`, `specialization`)](https://en.cppreference.com/w/cpp/language/templates)
- [cppreference — Template argument deduction](https://en.cppreference.com/w/cpp/language/template_argument_deduction)
- [cppreference — Parameter packs and fold expressions](https://en.cppreference.com/w/cpp/language/parameter_pack)
- [cppreference — Constraints and concepts (C++20)](https://en.cppreference.com/w/cpp/language/constraints)
- [C++ Core Guidelines — T: Templates and Generic Programming](https://isocpp.github.io/CppCoreGuidelines/CppCoreGuidelines#S-templates)
