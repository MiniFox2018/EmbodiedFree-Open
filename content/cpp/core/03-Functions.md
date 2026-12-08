# 03 · 函数抽象、栈帧传参模型与实时控制律封装

> **学习目标**：从零掌握 C++ 函数语法、头文件（`.hpp`）声明与源文件（`.cpp`）定义分离及单一定义规则（ODR），通过栈帧内存图解吃透按值传参、可变引用 `T&` 与常量引用 `const T&` 零拷贝机制，彻底杜绝悬垂引用致命 UB，掌握 RVO 返回值优化、函数重载与默认参数、`inline`/`constexpr` 函数、递归栈深度红线及基础 Lambda 闭包，独立封装零拷贝关节阻抗控制律函数集。

> **前置建议**：请先完成 [01 · C++ 基础语法、编译模型与具身数值基石](./01-Fundamentals.md) 与 [02 · 条件分支、循环结构与实时状态机控制流](./02-Control-Flow.md)；可对照 [Python 函数、参数模型与高阶抽象](../../python-core/03-Functions.md) 体会编译期签名绑定与栈帧内存传参的差异。

---

## 1. 函数解剖学：编译期契约、头文件分离与单一定义规则（ODR）

### 1.1 从零拆解 C++ 函数五要素（对比 Python `def`）

在前两章里，我们把所有代码都塞进了 `int main()` 一个大函数里。但在真实的四足机器人控制栈中，坐标变换、速度滤波、PD 控制律、热保护降额各有职责——把它们拆解成独立、可复用、可单独测试的**函数（Function）**，是软件工程的第一道分水岭。

在 Python 中你写 `def add(a, b): return a + b`，参数不强制写类型；而在静态类型的 C++ 中，**每一个函数在编译期都是一张严丝合缝的硬件接口契约**：

```cpp
// [1. 返回类型] [2. 函数名]([3. 带类型的形参列表]) [4. 可选修饰符] { [5. 函数体] }
double compute_error(double target_rad, double current_rad) {
    return target_rad - current_rad;  // 返回值类型必须与开头的 double 兼容
}

// 如果函数只执行动作而不返回任何数值，返回类型必须显式写成 void（空类型）！
void print_banner(int joint_id) {
    std::cout << "Checking joint #" << joint_id << '\n';
}
```

初学者从 Python 迁移到 C++ 必须先记住两条**编译期铁律**：

1. **无返回值必须写 `void`**：Python 函数不写 `return` 会默认返回 `None`；C++ 没有隐式 `None`，不返回数据的函数开头必须写关键字 **`void`**（此时内部可用空的 `return;` 提前退出，但不能 `return` 任何值）。反之，声明了非 `void` 返回类型的函数（除特殊的 `main` 外），如果某条分支漏写了 `return` 走到函数末尾，直接构成**未定义行为（UB）**！
2. **先声明，后调用（自上而下单遍扫描）**：C++ 编译器像老式阅读机一样从第 1 行往最后一行顺序扫描。如果你在上面的 `main()` 里调用了写在文件最底部的 `compute_error()`，编译器扫描到 `main()` 时还没见过它，会当场报错 `use of undeclared identifier 'compute_error'`！

### 1.2 声明（`.hpp`）与定义（`.cpp`）分离：多文件协作骨架

既然必须“先见名字再调用”，大型机器人工程有几百个文件，怎么互相调用？答案是把函数一分为二——**函数声明（Declaration / 原型）**与**函数定义（Definition / 实现）**：

- **声明（菜单）**：只写出返回类型、函数名和参数类型，不写 `{ ... }` 函数体，直接以分号 `;` 结尾，告诉编译器*“有这么个函数，具体机器码待会儿链接时再找”*。放在**头文件（`.hpp` 或 `.h`）**中（顶部写一行 `#pragma once` 防止同一文件内重复展开）。
- **定义（后厨配方）**：写出完整的 `{ ... }` 计算逻辑，生成真正的机器指令。放在**源文件（`.cpp`）**中。

看一套真实可编译的三文件微型控制工程结构：

#### 1. 头文件 `servo_math.hpp`（只放声明与默认参数）

```cpp
#pragma once

// 函数声明（原型）：交代输入输出契约，末尾加分号
double deg_to_rad(double angle_deg);
double compute_p_torque(double target_rad, double current_rad, double kp = 30.0);
```

#### 2. 实现源文件 `servo_math.cpp`（放具体函数体定义）

```cpp
#include "servo_math.hpp"
#include <numbers>

double deg_to_rad(double angle_deg) {
    return angle_deg * (std::numbers::pi / 180.0);
}

double compute_p_torque(double target_rad, double current_rad, double kp) {
    return kp * (target_rad - current_rad);
}
```

#### 3. 主程序 `main.cpp`（`#include` 菜单即可安心调用）

```cpp
#include "servo_math.hpp"
#include <iostream>

int main() {
    const double target_rad{deg_to_rad(90.0)};
    const double tau_nm{compute_p_torque(target_rad, 1.0)};
    std::cout << "tau_nm=" << tau_nm << '\n';
    return 0;
}
```

在终端中把两个 `.cpp` 源文件一起交给编译器编译链接（头文件 `.hpp` 会通过 `#include` 自动展开，不用写在命令行里）：

```bash
clang++ -std=c++20 -Wall -Wextra -Wpedantic servo_math.cpp main.cpp -o app
./app
```

### 1.3 单一定义规则（One Definition Rule, ODR）

为什么要费劲把函数体放进 `.cpp`，而不在 `.hpp` 里直接把函数体写完？这触及了 C++ 链接模型的基石——**单一定义规则（ODR）**：

- **声明可以出现无数次**：`10` 个 `.cpp` 文件都 `#include "servo_math.hpp"`，相当于每个翻译单元都领到了一份菜单，完全合法。
- **普通函数的定义在整个程序里只能有唯一一份**：如果你把普通函数 `deg_to_rad` 的 `{ ... }` 函数体直接写进 `.hpp`，一旦被 `servo_math.cpp` 和 `main.cpp` 同时包含，两个 `.o` 目标文件里就会生成两份一模一样的机器码。到第 4 阶段**链接器**合并时，就会当场报错 **`duplicate symbol` / `multiple definition of 'deg_to_rad'`**！（唯一合法把函数体写进头文件的通行证是第 5 节将讲的 `inline` 与 `constexpr`。）

---

## 2. 栈帧与参数传递：按值、`T&` 与 `const T&` 的底层真相

### 2.1 零基础认识“引用（Reference, `&`）”：变量的零开销别名

在学习 C++ 传参之前，必须先认识一个 Python 里完全没有、却是 C++ 灵魂支柱的语法——**左值引用（Lvalue Reference，在类型后面紧跟 `&` 号）**。

把引用理解成给一个已经存在的栈内存格子起的**“永久小名（Alias）”**：

```cpp
double joint_pos{1.50};     // 在栈上切出一块 8 字节内存格，名叫 joint_pos
double& alias_pos{joint_pos}; // alias_pos 是 joint_pos 的引用（别名），不新开数据格！

alias_pos = 2.00;           // 改小名，就是直接改本尊！此时 joint_pos 也变成了 2.00
```

引用遵守两条铁打的纪律（对比第 05 章将学习的指针，引用安全得多）：

1. **出生即绑定，绝不悬空**：定义引用时**必须立刻绑定到一个真实存在的变量上**（写 `double& r;` 不给初值会直接编译报错）。
2. **终身从一而终**：一旦 `alias_pos` 绑定了 `joint_pos`，这辈子它就代表 `joint_pos` 那块内存；后面如果写 `alias_pos = other_var;`，意思是**把 `other_var` 的数值赋进 `joint_pos` 格子里**，绝不是把小名改贴到 `other_var` 头上！

如果在引用前再加上 `const` 写成 **`const double& ro_pos{joint_pos};`**（常量引用），则相当于发了一张**“只读透明观察窗”**——透过它能实时看到原格子里的值，但编译器严禁透过这扇窗去修改数据！

### 2.2 三种核心传参方式的栈帧内存图解

为了看清不同传参方式的性能差距，我们先用 5 行代码认识一下 C++ 最朴素的**聚合结构体 `struct`**（第 06、07 章将深入面向对象与复杂结构，这里它只是一个把几个相关变量捆在一起的纯数据包裹）：

```cpp
struct JointSnapshot {
    double pos_rad{};        // 8 字节
    double vel_rad_s{};      // 8 字节
    double acc_rad_s2{};     // 8 字节
    double effort_nm{};      // 8 字节
    double motor_temp_c{};   // 8 字节 —— 整个包裹共占 5 * 8 = 40 字节（若是点云可达数 MB！）
};
```

当 `main()` 调用控制函数时，CPU 会在栈内存上紧挨着 `main` 的栈帧（Caller Frame）压入被调函数的栈帧（Callee Frame）。请仔细对比以下**三种传参方式在物理栈内存上的真实动作**：

```text
  调用方 main() 栈帧：存放本尊 snap (占 40 字节，或激光雷达帧占 4,000,000 字节)
  ┌──────────────────────────────────────────────────────────┐
  │ snap: [ pos=1.2 | vel=-0.5 | acc=0.0 | eff=3.1 | T=45 ]  │  地址: 0x16fdff200
  └──────────────────────────────────────────────────────────┘
        │                         │                             │
        ▼ 1. 按值 f(snap)         ▼ 2. 按可变引用 f(T& s)       ▼ 3. 按常量引用 f(const T& s)
  ┌───────────────────┐     ┌─────────────────────────┐   ┌─────────────────────────────┐
  │ 完整复印全部字节！│     │ 仅传 8B 地址 0x16fdff200│   │ 仅传 8B 地址 0x16fdff200    │
  │ s: [1.2|-0.5|...] │     │ 零拷贝！函数内改 s.pos  │   │ 零拷贝！且编译期锁死只读，  │
  │ 函数内修改不影响  │     │ 会直接原地改写 main 的  │   │ 企图写 s.pos = 0 直接报错！ │
  │ main 里的 snap    │     │ snap 本尊！             │   │ 还能合法接收临时右值对象！  │
  └───────────────────┘     └─────────────────────────┘   └─────────────────────────────┘
```

### 2.3 参数传递工程选型表（为什么 `int` 和 `double` 不要加 `const&`？）

许多刚学会 `const T&` 零拷贝的同学会走入另一个极端：把 `int`、`bool`、`double` 全写成 `const double&`！**这是典型的负优化！**

原因很直观：在 64 位 CPU 上，传一个引用底层需要传递一个 **8 字节的内存地址**，到了函数内部还要顺着地址去内存里多做一次“间接寻址解引用”才能拿到数字；而一个 `double` 本身就只有 8 字节（`int` 才 4 字节），**按值传参直接走 CPU 内部超高速浮点/通用寄存器，连栈内存都不用碰**！

现代 C++ 参数传递黄金选型表如下（表中后两行为第 04、05、13 章预留全局视野坐标）：

| 传参方式 | 语法签名示例 | 底层开销与读写权限 | 具身工程首选适用场景 |
| :--- | :--- | :--- | :--- |
| **按值传参** | `void f(double dt)` | **寄存器直传**，独立副本 | `int`、`double`、`bool`、枚举等 $\le 16$ 字节的小型标量 |
| **按常量引用** | `void f(const JointSnapshot& s)` | **8B 地址零拷贝**，严格只读 | 只读传入大结构体、矩阵、`std::string`、`std::vector` |
| **按可变引用** | `void f(JointSnapshot& s)` | **8B 地址零拷贝**，原地改写 | 就地更新滤波器内部状态或填充预分配缓冲区 |
| **轻量视图按值** | `void f(std::string_view sv)` | 寄存器直传 `{地址, 长度}` | 第 04 章详讲：零分配统一接收只读文本或连续数组切片 |
| **指针传参** | `void f(const Sensor* p)` | 8B 地址，允许为空 `nullptr` | 第 05 章详讲：仅当“参数可能不存在（可空）”或对接 C 接口时用 |

---

## 3. 返回值生命周期：悬垂引用致命 UB 与 RVO 零拷贝优化

### 3.1 头号禁区：绝对禁止返回局部栈变量的引用！

既然传大对象入参用 `const T&` 能省拷贝，那函数算完一个局部新结构体或新字符串往外返回时，能不能也把返回类型写成 `const JointSnapshot&` 或 `const std::string&` 来“省一次拷贝”？

**绝对禁止！！这是 C++ 新手排名前三的自杀式未定义行为——悬垂引用（Dangling Reference）！**

```cpp
// 致命灾难代码（UB）！编译器开启 -Wall 会直接发出警告拦截！
// const std::string& bad_make_label() {
//     std::string local_tag{"hip_motor_ok"}; // 诞生在 bad_make_label 的局部栈帧上
//     return local_tag;                      // 灾难：函数退出瞬间 local_tag 已被销毁！
// }
```

看栈指针（`SP`）退栈前后的物理内存真相：

```text
  [return 退出前一微秒]                        [return 退回 main() 后一微秒]
  ┌──────────────────────────┐                 ┌──────────────────────────┐
  │ main() 栈帧              │                 │ main() 栈帧              │
  │   ref ──┐ (握着下方地址) │                 │   ref ──┐ (悬垂引用！！) │
  ├─────────┼────────────────┤                 ├─────────┼────────────────┤ ◄── 栈顶 SP 收回至此
  │ bad() 栈帧               │                 │ [已作废的死亡栈内存区]   │
  │   local_tag: "hip_..." ◄─┘                 │ 下次调用 std::cout 瞬间  │
  └──────────────────────────┘ ◄── 原栈顶 SP   │ 把这里覆盖成乱码废墟！◄──┘
```

局部自动变量的寿命严格绑定在它所在函数的 `{ ... }` 栈帧上。函数执行完 `return` 的一刹那，栈顶回收、局部对象析构；调用者拿到的那个引用，正指着一片即将被下一个函数踩成废墟的坟场！

### 3.2 RVO / NRVO 与 C++17 结构化绑定：大大方方按值返回！

那不返回引用，直接写 `std::string make_label()` 或 `TorqueCommand compute()` **按值返回**大对象，难道不会发生昂贵的拷贝吗？

**完全不会！现代 C++ 编译器比你想象得聪明得多：**

1. **RVO（Return Value Optimization，返回值优化）**：当你直接返回一个新建临时对象（如 `return TorqueCommand{12.0, true, 0.5};`）时，**自 C++17 标准起强制保证零拷贝复制消除（Guaranteed Copy Elision）**！底层机制是：调用方 `main()` 提前在自己的栈帧里留好空位，把空位地址悄悄塞给被调函数，被调函数**直接跨栈帧在 `main()` 的结果格子里原地把对象造出来**——连半次拷贝都没有！
2. **NRVO（Named RVO，具名返回值优化）**：即便你先定义了具名局部变量 `TorqueCommand res{...};` 最后再 `return res;`，主流编译器在绝大多数路径下同样直接原位构造（切记：**返回局部变量时直接写 `return res;`，千万不要画蛇添足写 `return std::move(res);`**，否则反而会打断编译器的 NRVO 原位构造优化，详见 [13 · 内存管理与移动语义](./13-Memory-Management.md)）。

更棒的是，当控制律函数需要同时返回多个结果（比如“限幅后力矩 + 是否触发饱和报警 + 热降额比例”）时，不再需要像老 C 语言那样塞一堆输出引用参数，只需按值返回一个具名 `struct`，在调用处配合 **C++17 结构化绑定（Structured Bindings）** 一行优雅解包，体验媲美 Python 多返回值解包且**零堆内存分配**：

```cpp
struct IkResult {
    bool converged{};
    double joint_angle_rad{};
};

IkResult solve_single_dof(double target_z) {
    return IkResult{true, target_z * 0.5};  // C++17 RVO：零拷贝原位构造！
}

// 调用端一行解包，清晰自解释：
const auto [ok, q_rad] = solve_single_dof(0.8);
```

---

## 4. 函数重载（Overloading）、默认参数与二义性排雷

### 4.1 重载决议规则：同一名字，按参数类型编译期静态分派

在 Python 中，如果你先后定义两个同名函数 `def clamp(x): ...` 和 `def clamp(x, limit): ...`，第二个会直接把第一个覆盖抹掉。

而 C++ 支持**函数重载（Function Overloading）**：在同一作用域内，只要**形参的个数不同**或**形参的类型排列不同**，允许定义多个同名函数！编译器在编译期会根据你传入实参的类型自动匹配最贴切的那一个（底层通过 **Name Mangling 名字修饰**，把参数类型编码进汇编符号名中区分）：

```cpp
double deadband(double val) { return (std::abs(val) < 0.01) ? 0.0 : val; }
double deadband(double val, double eps) { return (std::abs(val) < eps) ? 0.0 : val; }
```

掌握重载必须避开**三条边界规则**：

1. **仅返回类型不同不能构成重载**：写 `int read();` 和 `double read();` 会直接编译报错，因为如果调用者只写一行 `read();` 忽略返回值，编译器根本猜不出该调哪一个。
2. **按值传参的顶层 `const` 不算不同签名**：`void f(int x)` 与 `void f(const int x)` 对调用者来说完全等价，属于重复声明；但**引用上的底层 `const` 构成合法重载**（`void f(JointState&)` 与 `void f(const JointState&)` 是两个不同函数）。
3. **警惕隐式转换二义性（Ambiguous Call）**：如果定义了 `void set_target(long ticks)` 和 `void set_target(double rad)`，当你传入 `int` 字面量 `set_target(0)` 时，`int` 转 `long` 和 `int` 转 `double` 等级完全一样，编译器无法偏袒任何一方，会直接报错 `call to 'set_target' is ambiguous`！传入确定类型的字面量（如 `0.0` 或 `0L`）即可消除歧义。

### 4.2 默认参数的三大工程铁律

在声明函数时，可以为末尾的若干参数指定默认值（如 `void init_pid(double kp, double ki = 0.0, double kd = 1.0);`）：

1. **必须从右向左连续设置**：一旦某个形参设了默认值，它右边的所有形参都必须有默认值（中间不能留空档）。
2. **头文件与源文件分离时，默认参数只能在 `.hpp` 声明里写一次！** 在 `.cpp` 定义处重复写出 `= 1.0` 会直接触发重定义默认实参编译错误。
3. **切忌把“函数重载”和“默认参数”混搭在重叠签名上**：如果同时写了 `void log(int a);` 和 `void log(int a, int level = 1);`，单看定义都不报错，可一旦有人调用 `log(42)`，两个版本都能合法匹配，当场二义性报错！

---

## 5. `inline`、`constexpr`、`noexcept` 初探与递归栈深度红线

### 5.1 破除旧迷思：`inline` 的现代核心使命是“豁免跨文件 ODR”

很多旧书把 `inline` 讲成“命令编译器把函数代码原地展开以省掉调用开销”。在现代编译器面前这早已过时——开启 `-O2` 后，即便不写 `inline`，优化器也会自动内联短函数；写了 `inline` 但函数太复杂，优化器照样拒绝展开。

**现代 C++ 中 `inline` 真正的语法效力，是发一张“跨翻译单元 ODR 豁免通行证”！**
回想 1.3 节：普通函数定义写进 `.hpp` 被多个 `.cpp` 包含会报链接重定义错误；而只要在头文件的短小工具函数前加上 `inline`（如 `inline double rad_to_deg(double r) { ... }`），链接器看到多个 `.o` 文件里有相同的 `inline` 函数实例时，会开心地**自动合并保留一份**，绝不报错！

### 5.2 `constexpr` 双栖函数与实时热路径 `noexcept` 契约

比 `inline` 更进一步的是 **`constexpr` 函数**（`constexpr` 函数天生隐含 `inline` 属性，可直接放在 `.hpp` 头文件中！）。它是一头神奇的“编译期/运行期两栖动物”：

- 当传入的所有实参都是编译期常量时，它**直接在编译期算出结果**，可配合 `static_assert` 在编译瞬间完成控制律单元测试！
- 当传入的是运行期传感器实时读数时，它**自动无缝退化为普通高速运行期函数**执行！

同时，在编写纯算术的 1 kHz 控制律函数时，你常会看到参数列表后面跟着关键字 **`noexcept`**（例如 `double clamp(double x, double lim) noexcept`）。它的含义是向编译器郑重承诺：*“本函数内部绝不会抛出运行期异常（异常机制详见第 09 章）”*——有了这份承诺，编译器就无需为该函数生成额外的异常栈回滚表，生成的实时机器码更精简确定。

### 5.3 递归函数与实时线程栈溢出（Stack Overflow）红线

函数在内部自己调用自己称为**递归（Recursion）**，适合表达树形连杆运动学链遍历或分治算法。合法递归必须严守两条数学底线：**① 存在不再递归的基线出口（Base Case）；② 每次递归调用问题规模严格缩小。**

但在机器人实时控制线程中，对递归必须保持高度敬畏：每往深处递归一层，CPU 就要在有限的线程栈内存上新压入一层栈帧（消耗空间复杂度 `O(d)`，其中 `d` 为递归深度）。实时控制线程通常会将栈空间锁定在几百 KB 以防缺页中断；如果对一张含十万个栅格的地图做无界递归深度优先搜索（DFS），几毫秒内就会把线程栈彻底撑爆，触发致命的**栈溢出（Stack Overflow）**崩溃！因此在工业嵌入式与实时代码中，深度未知的搜索一律改用显式循环（第 08 章容器模拟栈）实现。

---

## 6. 基础 Lambda 表达式初探：就地锻造轻量可调用闭包

### 6.1 语法三段式：无需离开当前函数即可定义局部策略

有时在某个控制函数内部，我们需要临时封装一小段带上下文参数的转换策略（比如根据当前电机型号的温度上限计算降额比例），专门去文件外面新建一个全局函数既麻烦又冲散阅读视线。

C++11 引入了 **Lambda 表达式**（匿名函数闭包，进阶原理详见 [运行期强化](../modern/03-Runtime-Enhancements.md)），让你在函数内部就地捏造一个随用随调的轻量工具，而且比 Python 只能写单行表达式的 `lambda` 强大得多——它支持完整的多行 `{ ... }` 语句块！标准语法分三段：

```cpp
// [捕获外部变量列表](形参列表) -> 返回类型 { 函数体 }
// （注：当返回类型一目了然时，`-> 返回类型` 也可省略由编译器自动推导）
auto square = [](double x) -> double {
    return x * x;
};
const double area{square(1.5)};  // 像普通函数一样直接加括号调用！
```

### 6.2 捕获列表对比：`[]`、`[x]` 按值快照与 `[&x]` 悬垂捕获陷阱

方括号 `[...]` 叫**捕获列表（Capture List）**，它精确控制这个 Lambda 能不能、以及以什么方式读取外面当前函数里的局部变量：

- **`[]`（空捕获）**：不捕获任何外部运行期局部变量（注：外部的 `constexpr` 编译期常量无需捕获即可在内部直接使用！）。无状态 `[]` Lambda 极其轻量，甚至能直接兼容底层 C 语言函数接口。
- **`[limit]`（按值捕获，推荐默认！）**：在构造这个 Lambda 的**那一瞬间**，把外部变量 `limit` 的值**复印一份独立快照**存进闭包肚子里（若用 `[=]` 则自动按值拷贝所有用到的外部变量，工程上推荐显式写出变量名 `[limit]` 更清晰；默认拷贝进去的快照只读，若确需在内部修改副本需在参数括号后加 `mutable`）。
- **`[&limit]`（按引用捕获）**：在闭包内部保存外部变量 `limit` 的**内存引用别名**（`[&]` 表示全部按引用捕获）。外部改了 `limit`，Lambda 下次执行看到的也是最新值。

> **生死红线（悬垂捕获 UB）**：`[&]` 按引用捕获与 3.1 节的栈生命周期铁律一脉相承！如果一个按引用捕获了局部变量的 Lambda，**只在当前函数结束前同步调用**，完全安全；但如果你把这个 `[&]` Lambda **作为返回值交出去，或者注册进 ROS 2 异步定时器、后台线程回调里延迟执行**——等回调真正触发时，原函数的栈帧早已灰飞烟灭，Lambda 里的引用当场变成悬垂炸弹！**铁律：凡跨出当前函数生命周期的回调 Lambda，一律使用按值捕获！**

下面用一段零模板、完整可运行的 C++20 小程序，直观验证按值快照 `[limit]` 与按引用实时观察 `[&limit]` 的行为差异：

```cpp
#include <cmath>
#include <iostream>

int main() {
    double error_limit_rad{0.05};

    // 1. 按值捕获 [error_limit_rad]：在构造瞬间拍下 0.05 的独立快照
    auto check_snapshot = [error_limit_rad](double err_rad) -> bool {
        return std::abs(err_rad) > error_limit_rad;
    };

    // 2. 按引用捕获 [&error_limit_rad]：绑定外部变量的实时别名（仅限当前栈帧内安全！）
    auto check_live = [&error_limit_rad](double err_rad) -> bool {
        return std::abs(err_rad) > error_limit_rad;
    };

    // 中途将外部误差阈值放宽到 0.15 rad
    error_limit_rad = 0.15;

    std::cout << std::boolalpha;
    std::cout << "err=0.10 | snapshot(limit=0.05): " << check_snapshot(0.10)
              << ", live(limit=0.15): " << check_live(0.10) << '\n';
    return 0;
}
```

运行输出：

```text
err=0.10 | snapshot(limit=0.05): true, live(limit=0.15): false
```

---

## 7. 综合实战微核：零拷贝关节状态评估与限幅阻抗控制律函数集

现在，我们将本章全部精髓汇聚成一套工业味十足的**人形机器人髋关节俯仰（Hip Pitch）实时阻抗控制律函数集**！请重点品味代码中如何协同运用五项核心技术：

1. **`constexpr` + `noexcept` 双栖限幅函数**，用 `static_assert` 在编译瞬间完成边界自检；
2. **`JointState&` 可变引用 + 默认参数**，原地执行一阶低通速度滤波；
3. **`const JointState&` 常量引用零拷贝入参**，用 8 字节地址只读传入 **56 字节**关节全状态；
4. **局部按值捕获 Lambda**，根据电机绕组实时温度计算 `[0.0, 1.0]` 线性热保护降额系数；
5. **函数重载 + 按值返回 `TorqueCommand`（RVO 零拷贝）+ C++17 结构化绑定**一行解包输出：

```cpp
#include <cmath>
#include <iomanip>
#include <iostream>

// 聚合数据包（共 7 个 double = 56 字节关节完整状态）
struct JointState {
    double pos_rad{};
    double vel_rad_s{};
    double temp_c{};
    double max_temp_c{};
    double kp_default{};
    double kd_default{};
    double max_torque_nm{};
};

// 控制律多值返回数据包（依靠 C++17 RVO 原位构造，零拷贝开销）
struct TorqueCommand {
    double torque_nm{};
    bool is_saturated{};
    double thermal_scale{};
};

// 1. constexpr + noexcept 双栖纯函数：编译期自检 + 1 kHz 运行期复用
constexpr double clamp_symmetric(double value, double limit) noexcept {
    if (value > limit) {
        return limit;
    }
    if (value < -limit) {
        return -limit;
    }
    return value;
}

static_assert(clamp_symmetric(25.0, 18.0) == 18.0, "Upper clamp check failed");
static_assert(clamp_symmetric(-9.5, 18.0) == -9.5, "In-range check failed");

// 2. 按可变引用 T& 就地滤波 + 默认参数（一阶低通平滑关节角速度）
void update_velocity_lpf(JointState& state, double raw_vel_rad_s, double alpha = 0.25) noexcept {
    state.vel_rad_s = (1.0 - alpha) * state.vel_rad_s + alpha * raw_vel_rad_s;
}

// 3. 重载版本 A：const JointState& 零拷贝只读传入 56B 状态，显式指定刚度 kp 与阻尼 kd
TorqueCommand compute_pd_command(const JointState& state,
                                 double target_pos_rad,
                                 double kp,
                                 double kd) noexcept {
    const double crit_temp_c{state.max_temp_c};
    const double warn_temp_c{crit_temp_c - 20.0};

    // 局部按值捕获 Lambda：拍下当前电机温控阈值快照，计算线性降额系数 [0.0, 1.0]
    auto calc_thermal_scale = [warn_temp_c, crit_temp_c](double temp) noexcept -> double {
        if (temp <= warn_temp_c) {
            return 1.0;
        }
        if (temp >= crit_temp_c) {
            return 0.0;
        }
        return (crit_temp_c - temp) / (crit_temp_c - warn_temp_c);
    };

    const double scale{calc_thermal_scale(state.temp_c)};
    const double effective_limit{state.max_torque_nm * scale};
    const double raw_tau{kp * (target_pos_rad - state.pos_rad) - kd * state.vel_rad_s};
    const double safe_tau{clamp_symmetric(raw_tau, effective_limit)};
    const bool saturated{std::abs(raw_tau) > effective_limit};

    // 按值返回结构体（触发 RVO/NRVO，严禁返回局部栈变量引用！）
    return TorqueCommand{safe_tau, saturated, scale};
}

// 4. 重载版本 B：省略增益参数时，自动复用关节默认刚度与阻尼
TorqueCommand compute_pd_command(const JointState& state, double target_pos_rad) noexcept {
    return compute_pd_command(state, target_pos_rad, state.kp_default, state.kd_default);
}

int main() {
    JointState hip_pitch{
        0.10,   // pos_rad
        0.00,   // vel_rad_s
        70.0,   // temp_c (处于 60~80 °C 降额区间正中点，降额系数 0.500)
        80.0,   // max_temp_c
        60.0,   // kp_default
        2.0,    // kd_default
        24.0    // max_torque_nm (热降额后有效峰值上限降为 12.000 N·m)
    };

    // 原地更新滤波速度（自动采用默认平滑系数 alpha = 0.25）
    update_velocity_lpf(hip_pitch, -0.80);

    // 调用双参数重载版本 + C++17 结构化绑定一行解包三项输出
    const auto [tau_default, sat_default, scale_default] =
        compute_pd_command(hip_pitch, 0.35);

    // 调用四参数重载版本（切换为柔顺低刚度依从模式 kp=20.0, kd=1.0）
    const auto [tau_soft, sat_soft, scale_soft] =
        compute_pd_command(hip_pitch, 0.35, 20.0, 1.0);

    std::cout << std::fixed << std::setprecision(3) << std::boolalpha;
    std::cout << "sizeof(JointState)=" << sizeof(JointState)
              << "B | filtered_vel=" << hip_pitch.vel_rad_s << " rad/s\n";
    std::cout << "[Default PD] scale=" << scale_default
              << ", tau=" << tau_default << " Nm, saturated=" << sat_default << '\n';
    std::cout << "[Soft    PD] scale=" << scale_soft
              << ", tau=" << tau_soft << " Nm, saturated=" << sat_soft << '\n';

    return 0;
}
```

使用 `clang++ -std=c++20 -Wall -Wextra -Wpedantic` 编译运行，终端输出如下：

```text
sizeof(JointState)=56B | filtered_vel=-0.200 rad/s
[Default PD] scale=0.500, tau=12.000 Nm, saturated=true
[Soft    PD] scale=0.500, tau=5.200 Nm, saturated=false
```

---

## 8. 具身连接点：从本章通往机器人技术栈

拿下了函数抽象与栈帧内存模型，你已经站在了专业 C++ 系统开发的门槛之上：

- **单关节结构体引用 → 多关节连续内存视图（`std::span` / `std::string_view`）**：进入下一章 [04 · 数组、字符串与内存视图](./04-Arrays-and-Strings.md)，我们将把零拷贝传参从单个结构体扩展到整条 12 自由度机械臂关节序列。
- **左值引用 `T&` → 指针间接寻址与所有权管理**：在 [05 · 指针与引用深度剖析](./05-Pointers.md) 与 [13 · 内存管理与移动语义](./13-Memory-Management.md) 中，你将彻底贯通可空指针、右值移动语义与智能指针生命周期。
- **Lambda 捕获生命周期纪律 → ROS 2 订阅与定时器回调防崩**：在 [ROS 2、DDS 通信与控制系统集成](../../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 中，`create_wall_timer` 与话题订阅大量使用 Lambda 回调，坚守“异步回调禁写裸 `[&]` 捕获栈变量”将帮你避开最隐蔽的偶发段错误。
- **`constexpr` / `noexcept` 热路径契约 → 硬实时控制微核**：详见 [实时控制与现代 C++20 工程实践](../../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 与 [并发并行与编程语言](../../cs-foundations/03-并发并行与编程语言.md)。

---

## 9. 常见误区

- **为了“省拷贝”返回局部栈变量的引用（`const T&` 或 `T&`）**：函数退栈瞬间局部对象即被销毁，调用方读取悬垂引用直接触发未定义行为（UB）；构造新对象返回时一律**按值返回**，交给 RVO/NRVO 处理。
- **教条地把 `int`、`double`、`bool` 等小标量形参全写成 `const T&`**：不仅多出 8 字节地址间接解引用开销，还可能阻碍编译器寄存器分配优化；小型标量直接按值传参最快。
- **在 `.hpp` 头文件中直接编写非 `inline` 普通函数的函数体**：一旦被两个及以上 `.cpp` 文件包含，链接阶段必然报 `multiple definition` 违反单一定义规则（ODR）。
- **在 `.hpp` 声明和 `.cpp` 定义两处重复书写默认参数**：C++ 语法规定同一作用域声明链中每个形参的默认实参只能指定一次（统一写在 `.hpp` 声明处）。
- **将 `[&]` 按引用捕获局部变量的 Lambda 传给异步线程或延迟事件队列**：原栈帧销毁后回调执行即踩入悬垂内存，异步场景必须按值捕获快照。

---

## 小结

- C++ 函数遵循“先声明后调用”与**单一定义规则（ODR）**：工程中 `.hpp` 放声明、`.cpp` 放定义；需要在头文件中直接给出实现的短函数须标注 `inline` 或 `constexpr`。
- 传参遵循栈帧成本法则：小型标量（`int`、`double`、`bool`）**按值走寄存器**；大结构体与容器只读传 **`const T&` 零拷贝**，原地更新状态传 **`T&`**。
- 严禁返回局部栈变量的引用；按值返回依靠 C++17 强制 **RVO / NRVO** 实现零拷贝原位构造，配合具名 `struct` 与结构化绑定 `auto [a, b] = ...` 优雅表达多返回值。
- 重载依靠参数列表区分（返回类型不参与重载），避免与默认参数叠加引发二义性；实时线程严禁无界递归以防栈溢出，跨栈帧生命周期的 Lambda 一律按值捕获。

---

## 练习与参考答案

1. **悬垂引用与 RVO 诊断**：某同学写下函数 `const std::string& format_joint_id(int id) { std::string s = "J_" + std::to_string(id); return s; }`，声称“加了 `const&` 可以避免返回时拷贝字符串”。请指出这段代码的致命错误及正确的零拷贝写法。
   - **参考答案**：局部变量 `s` 存储在 `format_joint_id` 的栈帧中，函数 `return` 退栈瞬间 `s` 已被析构销毁，返回的 `const std::string&` 成为悬垂引用，读取即触发未定义行为（UB）。正确写法是直接改为按值返回 `std::string format_joint_id(int id)` 并 `return "J_" + std::to_string(id);`，C++17 强制 RVO 会直接在调用方目标内存中原位构造字符串，零额外拷贝。
2. **传参底层开销剖析**：在 64 位平台上，`JointConfig` 结构体占 128 字节，而采样周期 `dt` 是一个 8 字节 `double`。编写函数 `step_sim` 只读使用这两项数据时，最优形参签名是什么？为什么 `dt` 不写成 `const double&`？
   - **参考答案**：最优签名为 `void step_sim(const JointConfig& cfg, double dt)`。128 字节的 `JointConfig` 用 `const JointConfig&` 仅传 8 字节地址，省去 128 字节栈拷贝；而 8 字节的 `double dt` 按值传参可直接通过硬件浮点寄存器传递，若写成 `const double&` 反而要传 8 字节地址并在函数内多一次内存间接解引用。
3. **重载与默认参数二义性排查**：头文件中同时声明了 `void set_gain(double kp);` 与 `void set_gain(double kp, double kd = 1.5);`。请问单独编译该头文件报错吗？当在 `main()` 中写 `set_gain(40.0);` 时会发生什么？
   - **参考答案**：仅声明这两个函数时语法合法（形参个数分别为 1 和 2，不报错）；但一旦调用 `set_gain(40.0)`，编译器既能精确匹配单参数版本，又能通过补齐默认参数 `kd = 1.5` 匹配双参数版本，两者优先级难分高下，编译器直接报 `call to 'set_gain' is ambiguous` 错误。修复方法是删去单参数重载，仅保留带默认参数的双参数版本即可兼顾两种调用方式。
4. **ODR 与 `inline` 排错**：你在 `math_utils.hpp` 中写了辅助函数 `double clamp01(double x) { return x < 0.0 ? 0.0 : (x > 1.0 ? 1.0 : x); }`，在 `arm.cpp` 和 `leg.cpp` 中都 `#include "math_utils.hpp"`。单个文件编译都通过了，链接时却报错 `multiple definition of 'clamp01'`。有哪些标准修复方案？
   - **参考答案**：有两种标准方案：① 若希望函数保留在头文件内供各处直接内联使用，在函数返回类型前加上 `inline` 或 `constexpr`（即 `constexpr double clamp01(double x) noexcept { ... }`），豁免跨翻译单元 ODR 冲突；② 按经典分离原则，在 `math_utils.hpp` 中只留声明 `double clamp01(double x);`，将函数体移入单独的 `math_utils.cpp` 参与编译链接。

---

## 参考与来源

- [cppreference — Function declarations & Parameter list](https://en.cppreference.com/w/cpp/language/function)
- [cppreference — Definitions and ODR (One Definition Rule) & `inline` specifier](https://en.cppreference.com/w/cpp/language/definition)
- [cppreference — Copy elision (Guaranteed RVO & NRVO)](https://en.cppreference.com/w/cpp/language/copy_elision)
- [cppreference — Lambda expressions & Capture lifetime](https://en.cppreference.com/w/cpp/language/lambda)
- [ISO C++ Core Guidelines — F: Functions (Parameter Passing & Return Semantics)](https://isocpp.github.io/CppCoreGuidelines/CppCoreGuidelines#S-functions)
