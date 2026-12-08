# 02 · 条件分支、循环结构与实时状态机控制流

> **学习目标**：从零掌握 C++ `if/else` 与三目运算符、C++17 带初始化条件语句、强类型枚举 `enum class` 与 `switch` 多路分发及 `[[fallthrough]]` 规范、四种循环结构（计数 `for`、范围 `for`、`while`、`do-while`）、`std::size_t` 无符号整数倒序下溢死循环排雷与卫语句扁平化原则，并独立实现 1 kHz 机械臂有限状态机（FSM）闭环微核。

> **前置建议**：请先完成 [01 · C++ 基础语法、编译模型与具身数值基石](./01-Fundamentals.md)；可对照 [Python 条件、循环与推导式](../../python-core/02-Control-Flow.md) 体会静态编译与硬件级分支预测下的控制流差异。

---

## 1. 控制流的物理本质：从顺序指令流到 1 kHz 确定性分支

### 1.1 CPU 如何执行条件跳转与循环？

在第 01 章的程序中，CPU 内部的**指令指针寄存器（Program Counter, `PC` / `RIP`）**像留声机唱针一样，从 `main()` 的第一条机器指令开始逐条顺序往下走。但真实的具身机器人每 1 毫秒都在面对充满不确定性的物理世界：*足端踩实地面了吗？关节编码器归零到位了吗？绕组温度超标了吗？*

所谓**控制流（Control Flow）**，在底层硬件上只做两件事：

1. **条件分支（Branching）**：CPU 先执行一条比较指令（如 `cmp`），再根据状态标志位决定是继续顺序往下走，还是将 `PC` 跳转到另一段指令地址（对应 `if/else` 与 `switch`）；
2. **有界回跳（Looping）**：执行完一段指令块后，将 `PC` 跳回块首重复执行，直到满足终止谓词为止（对应 `for`、`while` 与 `do-while`）。

在机器人的 **1 kHz 脊髓控制环**中，控制流不仅要“逻辑正确”，还必须满足**时间确定性（Determinism）**：不能写出嵌套七八层难以审计的“迷宫分支”，更绝对不能写出没有退出上界的死循环把电机控制线程卡死哪怕 5 毫秒。

### 1.2 从 Python 到 C++：控制流语法与陷阱速览

刚学完 Python 的同学切换到 C++ 控制流时，最容易在以下几个语法细节上产生“肌肉记忆误判”：

| 控制流特性 | Python 写法 | C++ 写法与核心铁律 | 高危迁移陷阱预警 |
| :--- | :--- | :--- | :--- |
| **多分支结构** | `if cond:` / `elif cond2:` / `else:` | `if (cond) { ... } else if (cond2) { ... } else { ... }` | 条件**必须加圆括号 `()`**；C++ 没有 `elif` 关键字 |
| **三目表达式** | `a if cond else b` | `cond ? a : b` | 条件在前，两个分支结果必须能转换到**同一公共类型** |
| **区间判断** | `-3.14 <= q <= 3.14` | `-3.14 <= q && q <= 3.14` | **在 C++ 写链式比较会酿成逻辑灾难（见 2.1 节）！** |
| **多路离散匹配** | `match state:` / `case ...:` | `switch (state) { case ...: break; }` | C++ `case` 默认会往下**贯穿执行**，必须显式写 `break;` |
| **计数循环** | `for i in range(n):` | `for (int i = 0; i < n; ++i) { ... }` | C++ 无符号下标倒序写 `i >= 0` 会触发**无限死循环** |

---

## 2. 条件分支：`if / else`、三目运算符与 C++17 作用域收窄

### 2.1 `if`、`else if`、`else` 语法规范与三大认知雷区

C++ 条件语句的标准骨架如下：圆括号 `()` 内的表达式会被转换为 `bool` 值（任何非零数值为 `true`，数值 `0` 或 `0.0` 为 `false`），随后进入对应的花括号块：

```cpp
const double temp_c{72.5};

if (temp_c >= 80.0) {
    std::cout << "CRITICAL: Emergency power off!\n";
} else if (temp_c >= 65.0) {
    std::cout << "WARNING: Thermal derating active.\n";
} else {
    std::cout << "NOMINAL: Full torque available.\n";
}
```

> **工程护栏：哪怕分支里只有一行代码，也永远穿上花括号 `{}`！** C++ 语法虽然允许省略单行分支的花括号，但一旦日后维护者在下面补了一行日志却忘了加 `{}`，第二行代码就会脱离 `if` 变成无条件执行（著名的苹果 SSL `goto fail;` 安全漏洞正是因此诞生）。

除此之外，初学者必须精准避开 `if` 条件里的**三大经典深坑**：

#### 1. 数学链式比较陷阱：为什么 `-3.14 <= q <= 3.14` 永远为真？

假设关节角 `q = 99.0`（早已严重越界！），如果你按 Python 习惯在 C++ 里写下：

```cpp
// 致命逻辑 Bug！千万不要在 C++ 中这样判断区间！
// if (-3.14 <= q <= 3.14) { ... }
```

看看编译器是怎么从左往右算的：它先算左半边 `-3.14 <= 99.0`，结果为布尔真 `true`；紧接着拿这个 `true` 去和右边的 `3.14` 比大小——`true` 被隐式提升为整数 `1`，而 **`1 <= 3.14` 永远成立（哪怕左边是 `false` 即 `0`，`0 <= 3.14` 也照样成立）**！整条限位保护彻底沦为摆设！开启 `-Wall` 时编译器会发出 `-Wparentheses` 警告。在 C++ 中判断区间，**必须用逻辑与 `&&` 拆成两个独立不等式**：

```cpp
const bool within_limits{(q >= -3.14) && (q <= 3.14)};
if (within_limits) {
    // 安全处于 [-3.14, +3.14] 区间内
}
```

像上面这样，把超过两个子句的复杂布尔判断提前提取成一个名字清晰的 `const bool` 变量，还能让代码自带说明书效果。

#### 2. 把判等 `==` 误敲成赋值 `=`

在 Python 中 `if flag = True:` 会直接报语法错；但在 C++ 中，赋值 `flag = true` 本身是一个**合法表达式**，它的值就是赋进去的新值 `true`！因此如果变量未加 `const`，手滑写出 `if (is_homed = true)` 会先篡改状态再恒定进入真分支。防错双保险：**第一**，始终开启 `-Wall`（编译器会立即拦截未加双层括号的赋值条件）；**第二**，对本轮只读变量一律加 `const`，写错成 `=` 时直接编译报错。

#### 3. 避免在条件里用 `==` 直接比较连续浮点数

与第 01 章同理，判断机械臂是否到达目标角 `q_des`，切忌写 `if (q == q_des)`，而应使用带物理容差的绝对值不等式：`if (std::abs(q - q_des) <= 1e-3)`。

### 2.2 三目条件运算符 `cond ? a : b`：让变量保持 `const`

普通的 `if/else` 是**语句（Statement）**，本身不产出值；如果你要根据急停开关决定目标速度，用 `if/else` 往往被迫先定义一个可变变量 `double vel{0.0};` 再分头赋值。

而三目运算符 **`条件 ? 真值表达式 : 假值表达式`** 是一个**表达式（Expression）**，可以直接把算出的结果用来初始化一个不可变的 `const` 常量：

```cpp
const bool estop_pressed{false};
const double joy_cmd_m_s{0.8};

// 一行完成条件选择并直接锁死为 const！
const double target_vel_m_s{estop_pressed ? 0.0 : joy_cmd_m_s};
```

注意：**`:` 左右两个分支的结果类型必须兼容**（能隐式转换到同一公共类型，例如同为 `double`），切勿在一个三目表达式里嵌套另一个三目表达式损害可读性。

### 2.3 C++17 带初始化的 `if (init; cond)`：锁死临时状态作用域

在传感器读取或误差校验时，我们常需要算一个临时变量，只在接下来的 `if/else` 里用一次。在 C++17 之前，你不得不把这个临时变量定义在 `if` 外面，导致它泄漏到后续几十行代码里，极易被后面复制粘贴的代码误用。

**C++17 引入了 `if (初始化语句; 条件表达式)` 语法**，用分号 `;` 把“局部准备动作”锁进分支内部：

```cpp
// err_rad 在进入 if 时诞生，在 if 和 else 两个块内均可访问
if (const double err_rad{target_q - current_q}; std::abs(err_rad) > 0.5) {
    std::cout << "Step error too large: " << err_rad << " rad, clamping!\n";
} else {
    std::cout << "Tracking nominal, error: " << err_rad << " rad\n";
}
// 走出右花括号 '}' 的瞬间，err_rad 立即销毁不可见，绝不污染外层作用域！
```

其生命周期边界一目了然：

```text
  ┌─── if (const double err_rad{...}; 条件) ──────────────────┐
  │    ├── 真分支 { 可安全读写 err_rad }                      │
  │    └── else   { 同样可安全读写 err_rad }                  │
  └───────────────────────────────────────────────────────────┘ ◄── err_rad 在此精准销毁
  // 下方后续业务代码彻底看不见 err_rad，杜绝误用过时状态！
```

---

## 3. 强类型枚举 `enum class` 与 `switch` 多路分发

### 3.1 从零认识枚举：为什么现代 C++ 全面拥抱 `enum class`？

机器人的控制器通常运行在有限个离散模态之间：待机（Idle）、寻零（Homing）、轨迹跟踪（Tracking）、故障抱闸（Fault）。如果用魔法数字 `0, 1, 2, 3` 来代表它们，过一周就没人记得 `state == 2` 是什么意思。

为此，C++ 提供了**枚举（Enumeration）**来给离散状态赋予人类可读的名字。但早期的 C 风格普通 `enum` 有两大缺陷：一是枚举名直接暴露在外层作用域（两个不同枚举里都不能叫 `Idle`），二是它会悄悄隐式转换成普通 `int` 整数（甚至允许拿“电机模态”和“LED 颜色”直接比大小）。

C++11 引入了**强类型作用域枚举 `enum class`**，一举解决了所有痛点，还允许通过 `: 类型` 精确指定底层占用的字节宽度（非常适合直接塞进 CAN 报文！）：

```cpp
#include <cstdint>

// 定义强类型枚举：底层精确占 1 字节 (uint8_t)
enum class ArmState : std::uint8_t {
    Idle,      // 默认对应底层数值 0
    Homing,    // 1
    Tracking,  // 2
    Fault      // 3
};

// 使用时必须带上“枚举类型名::”前缀，语义极其清晰，且禁止隐式当整数混算！
ArmState current_state{ArmState::Idle};
```

### 3.2 `switch` 语法解剖、跳转表原理与编译器穷举护航

当需要根据**整数、字符或枚举（`enum class`）**的不同离散取值分发逻辑时（注意：C++ 的 `switch` **不支持浮点数 `double` 或字符串 `std::string`**），使用 `switch` 语句：

```cpp
switch (current_state) {
    case ArmState::Idle:
        std::cout << "Motors disabled.\n";
        break;  // 切记写 break 跳出 switch！
    case ArmState::Homing:
        std::cout << "Searching zero index...\n";
        break;
    case ArmState::Tracking:
        std::cout << "Closed-loop tracking.\n";
        break;
    case ArmState::Fault:
        std::cout << "Hardware fault latched!\n";
        break;
}
```

为什么系统工程师在处理状态机时偏爱 `switch` 胜过一长串 `if / else if`？有两个硬核原因：

1. **硬件级 `O(1)` 跳转表优化**：`if / else if` 需要从上往下逐个比对；而面对紧凑的整数或枚举分支，编译器常将 `switch` 直接编译成一张静态地址**跳转表（Jump Table）**——无论有 4 个状态还是 32 个状态，CPU 只需做一次数组查表跳转即可瞬间直达目标分支！
2. **编译期漏写状态自动报警（`-Wswitch`）**：仔细看上面的 `switch`，我们故意**没有写 `default:` 兜底分支**。当开启 `-Wall` 编译时，如果某天同事给 `ArmState` 新增了一个 `Calibrating` 模态，却忘了来更新这里的 `switch`，编译器会立刻对所有漏掉 `Calibrating` 的 `switch` 发出明确警告！如果随手写了空洞的 `default: break;`，这项宝贵的编译期安全网反而会被掩盖。

### 3.3 `switch` 两大高频暗礁：跨 `case` 变量初始化与 `[[fallthrough]]`

使用 `switch` 必须牢记两条底层铁律：

#### 1. 在 `case` 内定义局部变量，必须套上一对花括号 `{ ... }`！

整个 `switch` 的大花括号在底层其实是**同一个块作用域**，各个 `case` 标签只是往这个大作用域不同位置空降的“路标”。如果你在 `case ArmState::Homing:` 下面直接写 `double gain = 10.0;` 却不加花括号，编译器会直接报错 `cannot jump from switch statement to this case label (jump bypasses variable initialization)`——因为一旦运行时直接空降到后面的 `case ArmState::Tracking:`，就会跳过前面 `gain` 的初始化语句，导致同一作用域内出现“幽灵未初始化变量”。**解法极其简单：凡在 `case` 里定义新变量，一律用 `{ ... }` 包起来形成独立子块！**

#### 2. 防止意外贯穿，有意贯穿必须标注 `[[fallthrough]];`

C 语言历史遗留了一个反直觉设计：执行完一个 `case` 的代码后，如果末尾没写 `break;`（或 `return;`），CPU **不会自动停下，而是直接顺着往下滑进下一个 `case` 继续执行**，这叫**贯穿（Fallthrough）**。95% 的情况下漏写 `break;` 都是严重 Bug；但在少数状态机场景下（例如刚从 `Idle` 切换到 `Homing` 的同一拍，想立刻顺势执行一次 `Homing` 检查），有意贯穿非常精妙。C++17 规定：有意贯穿处必须写上标准属性 **`[[fallthrough]];`**，既告诉阅读者“我不是漏写了 `break`”，又消除 `-Wimplicit-fallthrough` 编译警告：

```cpp
switch (state) {
    case ArmState::Idle:
        state = ArmState::Homing;
        [[fallthrough]];  // 明确宣告：此处有意滑入 Homing 立即执行首次检查！
    case ArmState::Homing: {
        const double home_kp{20.0};  // 用花括号 {} 隔离局部变量作用域，完美合规
        std::cout << "Homing with kp=" << home_kp << '\n';
        break;
    }
    default:
        break;
}
```

---

## 4. 四种循环结构：计数 `for`、范围 `for`、`while` 与 `do-while`

### 4.1 传统计数 `for (init; cond; step)` 执行时序

当明确知道循环次数或需要访问元素下标编号时，使用传统三段式 `for` 循环。请看清它四个节拍的严格执行顺序：

```text
  for ( [1. 初始化 init] ; [2. 条件检查 cond] ; [4. 步进更新 step] ) {
            [3. 循环体 body]
  }
  执行轨迹：[1] (仅执行一次!) ──► [2] ──(为真)──► [3] ──► [4] ──► 回到 [2]
                                   └───(为假)──► 立即结束循环
```

C++ 全行业遵循**左闭右开半开区间 `[0, n)`** 惯例——循环 `n` 次永远写作 `for (int i = 0; i < n; ++i)`：起点是 `0`，终点判断用严格小于 `< n`，这样一眼就能看出总执行次数恰为 `n - 0 = n` 次，且下标 `0` 到 `n - 1` 与 C++ 零基数组完全吻合。

### 4.2 C++11 范围 `for`（Range-based `for`）：最省心的序列遍历

如果只需要从头到尾逐个处理一组数据而不需要关心下标数字，手写计数下标反而容易写错边界。这里提前认识一下标准库 `<array>` 提供的定长连续序列 `std::array<元素类型, 个数>`（第 04 章与第 08 章将系统精讲所有数组与容器），配合 C++11 的**范围 `for`（`for (变量声明 : 序列)`）**，代码如自然语言般清爽：

```cpp
#include <array>

const std::array<double, 3> joint_pos_rad{0.15, -0.40, 0.85};

// 每次迭代自动把序列里的下一个 double 拷贝进 q，绝无越界可能！
for (double q : joint_pos_rad) {
    std::cout << q << ' ';
}
```

（提前埋一颗种子：上面元素是轻巧的 `double` 所以直接按值写 `double q`；下一章学完引用 `&` 后，遍历体积庞大的结构体对象时我们将写成 `for (const auto& item : container)` 实现零拷贝只读，或写成 `for (auto& item : container)` 原地修改序列里的元素！此外 C++20 还支持 `for (int idx = 0; double q : joint_pos_rad)` 在范围 `for` 内顺带维护计数器。）

### 4.3 `while`、`do-while` 与四类循环选型对比

当迭代次数事先未知、完全取决于某个物理状态何时收敛时，使用 `while` 或 `do-while`：

- **`while (cond) { ... }`（先判后做）**：进门前先检查条件，若一开始条件就为 `false`，循环体 **0 次都不执行**。
- **`do { ... } while (cond);`（先做后判）**：无论如何**至少先执行 1 次循环体**，到底部再检查条件决定是否重来（非常适合“至少先发一次硬件握手帧，若未收到应答再重试”的场景）。**切记 `do-while` 末尾的英文分号 `;` 绝不能漏！**

四种循环结构的工程选型全景对比如下：

| 循环结构 | 首选适用场景 | 初始为假时执行次数 | 核心工程注意事项 |
| :--- | :--- | :--- | :--- |
| **范围 `for`** | 顺序读取或原地修改整个数组/容器的全部元素 | 空序列执行 `0` 次 | 最安全、零越界风险；遍历途中严禁向容器增删元素 |
| **传统计数 `for`** | 需要下标 `i`、每隔 $k$ 步采样或同时对齐多个数组 | `0` 次 | 坚持 `[0, n)` 半开区间；高度警惕无符号倒序陷阱 |
| **`while`** | 迭代次数未知的状态收敛（如牛顿法求逆运动学） | `0` 次 | 实时控制中**必须附加最大迭代步数上限**防卡死 |
| **`do-while`** | 至少需执行一轮的传感器探测或交互输入校验 | **至少 `1` 次** | 结尾必须带分号 `;`；确保首轮执行前硬件已就绪 |

---

## 5. 头号杀手排雷：`std::size_t` 无符号倒序循环下溢死循环

这一节请打起十二分精神——这是几乎每一位从 Python 转向 C++ 的工程师（乃至工作数年的老手）都曾在深夜踩爆过的**头号内存越界与死机杀手**！

### 5.1 灾难现场复盘：为什么 `i >= 0` 会变成永动机？

在 C++ 标准库中，所有数组和容器查询元素个数的方法 `.size()` 返回的类型都不是有符号 `int`，而是我们在第 01 章见过的**无符号整数类型 `std::size_t`**（因为元素个数不可能是负数，64 位系统上范围是 $0 \sim 2^{64}-1$）。

假设你想把轨迹记录里的 4 个路径点**从后往前倒着打印出来**，顺手写下了下面这段看似天衣无缝的代码：

```cpp
// 灾难代码！千万不要运行！这是永恒死循环 + 内存越界崩溃！
// for (std::size_t i = waypoints.size() - 1; i >= 0; --i) {
//     std::cout << waypoints[i] << '\n';
// }
```

让我们像慢动作高速摄像机一样，逐拍追踪 `i` 在内存里的真实变化：

1. 前四轮一切正常：`i` 依次取 `3`、`2`、`1`、`0`，顺利打印出全部 4 个点。
2. 当 `i = 0` 这一轮循环体结束，执行步进表达式 **`--i`（无符号 `0` 减 `1`）**！
3. 回想第 01 章的无符号模 $2^{64}$ 回绕法则：无符号整数世界里根本没有 `-1`！`0` 再往左退一格，会直接像汽车里程表倒转一样，**瞬间下溢回绕成 64 位天文数字 `18,446,744,073,709,551,615`（即 `SIZE_MAX`）**！
4. 紧接着进入条件判断 **`i >= 0`**：既然 `i` 是无符号非负类型，**任何无符号数在数学上永远大于等于 `0`**！条件恒为 `true`，下一拍程序直接去读取 `waypoints[18446744073709551615]`——当场冲出数组边界触发段错误（Segmentation Fault）炸机！

```text
  无符号 std::size_t 数值轮盘：不存在负数区！
                 0
           ┌───────────┐
      --i  │           ▼  ++i
   18446744073709551615    1
      (SIZE_MAX: 恒 >= 0!)
```

更可怕的是**第二重连环雷**：如果某次传入的 `waypoints` 恰好是**空的（`.size() == 0`）**，那么连第一轮都没进，光算初始化 `std::size_t i = 0 - 1;` 就已经瞬间爆炸成 `18446744073709551615`！开启 `-Wextra` 编译时，编译器看到无符号 `i >= 0` 会焦急地警告你：`result of comparison of unsigned expression >= 0 is always true`——看到这条警告，说明死循环已经近在咫尺！

### 5.2 两种零超纲工业级安全倒序写法

如何在保留无符号下标或兼顾空序列安全的前提下优雅倒序？请掌握以下两种经过工业界千锤百炼的写法：

#### 1. 无符号后置递减惯用法：`for (std::size_t i = n; i-- > 0; )`（强烈推荐）

把初始化设为总长度 `n`，把递减动作合进条件判断 `i-- > 0`（利用后置 `--`“先拿旧值跟 `0` 比大小，紧接着立刻把 `i` 减 `1`”的特性）：

- 当 `n = 4` 时：先测旧值 `4 > 0`（真），进循环体前 `i` 已精准减成 **`3`**；最后一轮测旧值 `1 > 0`（真），进循环体时 `i` 恰为 **`0`**；再下一轮测旧值 `0 > 0`（**假**！直接退出循环）。
- 当 `n = 0`（空序列）时：首次测旧值 `0 > 0` 直接为**假**，循环体一次都不进，稳如泰山！

#### 2. C++20 有符号长度函数：`std::ssize(seq)`

如果你更喜欢直观的 `i >= 0` 写法，C++20 在 `<iterator>`（包含 `<array>` 等容器头文件时自动可用）中贴心新增了 **`std::ssize(seq)`**（Signed Size），直接返回有符号的 `std::ptrdiff_t` 整数长度！此时 `i` 是有符号整数，减到 `-1` 时稳稳小于 `0` 正常停机：

```cpp
for (auto i = std::ssize(waypoints) - 1; i >= 0; --i) {
    // 注意用下标访问无符号接口时可写 static_cast<std::size_t>(i)
}
```

（注：当后续第 08 章学习 STL 迭代器与现代 C++ Ranges 后，若不需要整数下标 `i` 本身，还可直接写 `waypoints | std::views::reverse` 反向视图。）

下面通过一段完整可运行的 C++20 程序，亲眼验证 `i-- > 0` 在正常序列与零长度边界下的完美表现：

```cpp
#include <array>
#include <cstddef>
#include <iostream>

int main() {
    // 固定长度序列：存放 4 个关节路径点（单位：rad）
    const std::array<double, 4> waypoints{0.10, 0.25, 0.40, 0.50};

    // 1. 范围 for 正向只读遍历累加
    double sum_rad{0.0};
    for (double q : waypoints) {
        sum_rad += q;
    }

    // 2. 安全无符号倒序惯用法：i-- > 0（从索引 3 安全递减至 0）
    std::cout << "Reverse waypoints:";
    for (std::size_t i = waypoints.size(); i-- > 0;) {
        std::cout << ' ' << waypoints[i];
    }
    std::cout << '\n';

    // 3. 零长度边界验证：当元素个数为 0 时，i-- > 0 直接判假退出，绝不下溢！
    const std::size_t empty_count{0};
    int visits{0};
    for (std::size_t i = empty_count; i-- > 0;) {
        ++visits;
    }

    std::cout << "sum_rad=" << sum_rad << ", empty_visits=" << visits << '\n';
    return 0;
}
```

运行输出：

```text
Reverse waypoints: 0.5 0.4 0.25 0.1
sum_rad=1.25, empty_visits=0
```

---

## 6. 跳转语句、卫语句与实时控制循环纪律

### 6.1 `break`、`continue` 的精确边界与 C++20 分支预测属性

在循环内部精细调控节奏依赖两条跳转语句：

- **`break;`**：立即终止并跳出**当前所在的最内层**循环或 `switch`（注意：如果两层 `for` 循环嵌套，内层 `break;` 只会退回外层循环，不会一步跳出两层！）。
- **`continue;`**：跳过本轮循环体余下的语句，直接进入下一轮节奏。**极度危险的对比**：在 `for (int i = 0; i < 10; ++i)` 中触发 `continue;`，程序依然会乖乖去执行第 4 拍 `++i`；但在 `while (i < 10)` 中，如果你把 `++i;` 写在循环体最末尾，中途一句 `continue;` 就会直接绕过 `++i;`，导致 `i` 永远卡在原值陷入**死循环**！
- **关于 `goto`**：现代 C++ 工程日常业务逻辑严禁使用 `goto` 随意跳转（资源释放由第 13 章将学的 RAII 析构机制自动接管，无需像 C 语言那样 `goto cleanup;`）。
- **C++20 `[[likely]]` 与 `[[unlikely]]`**：在 1 kHz 实时热路径上，99.999% 的周期传感器都正常，只有百万分之一的周期触发硬件急停。在急停分支后标上 `if (fault) [[unlikely]]`，可提示编译器把正常控制指令紧密排列在 CPU 一级指令缓存（L1 I-Cache）的直通路径上，减少流水线冲刷延迟。

### 6.2 卫语句（Guard Clauses）与实时“有界循环铁律”

初学者写安全检查时，常写出层层向右缩进的“箭头型代码（Arrow Code）”：`if (power_on) { if (sensor_ok) { if (!overheat) { ... } } }`，套到第五层时大脑工作记忆已彻底过载。

专业工程师一律采用**守卫式提前返回 / 提前跳过（Guard Clauses）**——在入口处逐条把异常情况拦下来立刻处理退出，让主干正常逻辑始终保持在最清爽的第一层缩进：

```cpp
// 卫语句范式：异常分支在顶部尽早拦截跳过，主干逻辑平铺直叙
for (std::size_t joint = 0; joint < 6; ++joint) {
    if (!joint_enabled[joint]) {
        continue;  // 守卫 1：未使能关节直接跳过
    }
    if (joint_temp[joint] >= 75.0) {
        torque_cmd[joint] = 0.0;
        continue;  // 守卫 2：过温关节切零力矩并跳过
    }
    // 主干逻辑无需嵌套在多层 else 里面！
    torque_cmd[joint] = kp * (q_des[joint] - q_curr[joint]);
}
```

最后牢记具身实时系统的**有界循环铁律（Bounded Loop Rule）**：在 1 kHz 控制周期内编写任何 `while` 数值迭代（如雅可比迭代求逆运动学）或硬件等待时，**严禁只写 `while (err > 1e-4)`，必须写成 `while (err > 1e-4 && iter < kMaxIters)`**！宁可在 15 次迭代未完全收敛时采用次优安全解，也绝不允许算法卡死整个实时控制线程。

---

## 7. 综合实战微核：1 kHz 机械臂有限状态机（FSM）闭环步进演练

现在，我们将本章全部核心武器融会贯通——使用强类型枚举 `enum class`、`switch` 穷举分发、有意贯穿 `[[fallthrough]]`、`case` 花括号局部作用域、C++17 `if (init; cond)`、卫语句 + `[[unlikely]]` 以及 `i-- > 0` 无符号安全倒序，编写一个完整的 **1 kHz 机械臂关节有限状态机（Idle → Homing → Tracking → Fault）闭环步进微核**！

状态流转逻辑清晰严谨：

```text
  [Idle 待机] ──(收到使能 enable_cmd, [[fallthrough]] 当拍即判)──► [Homing 寻零]
       │                                                                │
       │                        ┌───(误差 <= 0.005 rad 归零完成)────────┘
       ▼                        ▼
  (任意状态一旦 T >= 75°C) ──► [Tracking 闭环跟踪] ──(T >= 75°C)──► [Fault 故障自锁抱闸]
```

注意观察第 4 拍绕组温度飙升至 `78.5 °C` 触发 `Fault` 后，即便第 5 拍温度回落到 `65.0 °C`，状态机依然稳稳锁死在 `Fault` 零力矩抱闸态（工业机器人防二次窜动的核心机制——**故障自锁 Fault Latching**），并在停机后用安全无符号倒序导出最后 3 拍黑匣子力矩记录（代码中使用 `<string_view>` 的 `std::string_view` 充当只读状态文本标签，零堆内存分配，第 04 章将详细展开）：

```cpp
#include <array>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <string_view>

// 强类型枚举：机械臂单关节四大运行模态（底层精确占 1 字节）
enum class ArmState : std::uint8_t { Idle, Homing, Tracking, Fault };

int main() {
    constexpr double kHomeTolRad{0.005};
    constexpr double kMaxTempC{75.0};
    constexpr double kMaxTorqueNm{15.0};
    constexpr std::size_t kTicks{6};

    // 模拟 6 个 1 kHz 控制周期的关节位置读数、目标轨迹与绕组温度
    const std::array<double, kTicks> measured_q{0.120, 0.002, 0.002, 0.180, 0.290, 0.290};
    const std::array<double, kTicks> target_q{0.300, 0.300, 0.300, 0.300, 0.300, 0.300};
    const std::array<double, kTicks> motor_temp{42.0, 43.0, 44.5, 46.0, 78.5, 65.0};
    std::array<double, kTicks> cmd_log{};

    ArmState state{ArmState::Idle};
    const bool enable_cmd{true};

    std::cout << std::fixed << std::setprecision(3);

    // 有界 1 kHz 闭环步进循环（严守 kTicks 上界，杜绝无界阻塞）
    for (std::size_t tick = 0; tick < kTicks; ++tick) {
        const double q_rad{measured_q[tick]};
        const double temp_c{motor_temp[tick]};
        double cmd_torque_nm{0.0};
        std::string_view status_msg{"Unknown"};  // 轻量只读文本标签（零堆分配，第 04 章详讲）

        // 卫语句：过温硬件保护优先抢占一切正常模态
        if (temp_c >= kMaxTempC) [[unlikely]] {
            state = ArmState::Fault;
        }

        switch (state) {
            case ArmState::Idle:
                if (!enable_cmd) {
                    status_msg = "Idle (standby)";
                    break;
                }
                state = ArmState::Homing;
                [[fallthrough]];  // 有意贯穿：收到使能当拍立即执行首次归零判定

            case ArmState::Homing: {
                // case 内定义带初始化局部变量，必须用花括号限定块作用域
                const double home_err{0.0 - q_rad};
                if (std::abs(home_err) <= kHomeTolRad) {
                    state = ArmState::Tracking;
                    cmd_torque_nm = 0.0;
                    status_msg = "Homing -> Tracking (homed)";
                } else {
                    cmd_torque_nm = 25.0 * home_err;
                    status_msg = "Homing (moving to zero)";
                }
                break;
            }

            case ArmState::Tracking:
                // C++17 带初始化的 if：将 track_err 严格锁死在当前分支作用域内
                if (const double track_err{target_q[tick] - q_rad};
                    std::abs(track_err) > 1e-4) {
                    const double raw_u{45.0 * track_err};
                    cmd_torque_nm = std::fmax(-kMaxTorqueNm, std::fmin(raw_u, kMaxTorqueNm));
                    status_msg = "Tracking (active PD)";
                } else {
                    status_msg = "Tracking (on target)";
                }
                break;

            case ArmState::Fault:
                // 故障自锁（Latched）：即便温度回落也保持零力矩，直到显式人工复位
                cmd_torque_nm = 0.0;
                status_msg = "Fault (latched, zero torque)";
                break;
        }

        cmd_log[tick] = cmd_torque_nm;
        std::cout << "[tick " << tick << "] T=" << temp_c << "C | " << status_msg
                  << " | tau=" << cmd_torque_nm << " Nm\n";
    }

    // 停机黑匣子回溯：安全无符号倒序打印最后 3 拍力矩记录
    std::cout << "Blackbox last 3 torques (latest first):";
    std::size_t printed{0};
    for (std::size_t i = cmd_log.size(); i-- > 0 && printed < 3; ++printed) {
        std::cout << ' ' << cmd_log[i] << "Nm";
    }
    std::cout << '\n';

    return 0;
}
```

使用 `clang++ -std=c++20 -Wall -Wextra -Wpedantic` 编译运行，终端输出如下：

```text
[tick 0] T=42.000C | Homing (moving to zero) | tau=-3.000 Nm
[tick 1] T=43.000C | Homing -> Tracking (homed) | tau=0.000 Nm
[tick 2] T=44.500C | Tracking (active PD) | tau=13.410 Nm
[tick 3] T=46.000C | Tracking (active PD) | tau=5.400 Nm
[tick 4] T=78.500C | Fault (latched, zero torque) | tau=0.000 Nm
[tick 5] T=65.000C | Fault (latched, zero torque) | tau=0.000 Nm
Blackbox last 3 torques (latest first): 0.000Nm 0.000Nm 5.400Nm
```

---

## 8. 具身连接点：从本章通往机器人技术栈

掌握确定性控制流后，你已经打通了以下工程与理论模块的脉络：

- **长段 `main()` 内联状态机 → 模块化零拷贝控制函数**：在下一章 [03 · 函数抽象、栈帧传参模型与实时控制律封装](./03-Functions.md) 中，我们将把状态转移与 PD 控制律拆解成独立函数，掌握零拷贝引用传参与提前返回卫语句。
- **范围 `for` 与 `std::size_t` 安全遍历 → 定长关节缓冲与视图切片**：衔接 [04 · 数组、字符串与内存视图](./04-Arrays-and-Strings.md) 与 [08 · STL 容器、迭代器与算法](./08-STL.md) 中的连续内存数据处理。
- **`enum class` 有限状态机与故障自锁 → ROS 2 生命周期节点（Managed Lifecycle Nodes）**：直接对应 [ROS 2、DDS 通信与控制系统集成](../../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 中的 `Unconfigured / Inactive / Active / Finalized` 标准硬件状态转移模型。
- **`[[unlikely]]` 分支提示与有界循环 → 微秒级实时抖动抑制**：深入硬件分支预测器与指令缓存机理可参考 [计算机体系结构与操作系统](../../cs-foundations/02-计算机体系结构与操作系统.md) 与 [实时控制与现代 C++20 工程实践](../../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md)；更多 C++17/20 语法增强见 [语言可用性强化](../modern/02-Language-Usability.md)。

---

## 9. 常见误区

- **把 Python 链式比较 `-1.0 <= x <= 1.0` 搬进 C++**：C++ 会先算左侧得到 `bool`（`0` 或 `1`），再与右侧 `1.0` 比较导致恒为 `true`；必须拆写为 `x >= -1.0 && x <= 1.0`。
- **对 `std::size_t` 倒序循环写 `i >= 0`**：无符号类型永远大于等于 `0`，`0` 自减后回绕为 `SIZE_MAX` 造成死循环和内存越界；应改用 `for (std::size_t i = n; i-- > 0;)` 或 `std::ssize()`。
- **在 `switch` 的 `case` 下直接定义初始化变量却不加 `{}`**：导致跨 `case` 跳转绕过变量初始化而编译报错，或因漏写 `break;` 引发隐蔽的意外贯穿。
- **在 `while` 循环中把步进 `++i` 写在 `continue;` 后面**：一旦条件命中 `continue;` 将永远跳过步进语句，瞬间卡死当前线程。
- **单行 `if` 分支偷懒省略花括号 `{}`**：后续增补日志语句时极易脱离条件管辖引发失控执行。

---

## 小结

- C++ 分支语句要求条件加 `()`、代码块坚持加 `{}`；区间判断必须用 `&&` 连接；优先使用三目运算符 `?:` 初始化 `const` 变量，并用 C++17 `if (init; cond)` 将临时误差与状态码锁在最小作用域内。
- 离散模态统一使用强类型枚举 `enum class` 配合 `switch` 分发，不随意写冗余 `default:` 以保留 `-Wswitch` 穷举检查；`case` 内定义局部变量必套 `{}`，有意贯穿必标 `[[fallthrough]];`。
- 正向全量遍历优先选用零越界风险的范围 `for`；无符号下标倒序遍历牢记 `for (std::size_t i = n; i-- > 0;)` 黄金惯用法，彻底免疫空序列与 `0` 下溢灾难。
- 运用守卫式提前跳过/返回压平嵌套层级，并在一切实时控制 `while` 循环上强制设置最大迭代次数护栏。

---

## 练习与参考答案

1. **链式比较与赋值条件排雷**：假设当前关节角 `double q = 5.2;`，为什么条件 `if (-3.14 <= q <= 3.14)` 在运行时会判定为“未超限（`true`）”？应如何正确改写？
   - **参考答案**：关系运算符 `<=` 自左向右结合，先求值 `-3.14 <= 5.2` 得到布尔值 `true`，随后 `true` 隐式转换为数值 `1` 继续参与 `1 <= 3.14` 比较，结果恒为 `true`。正确写法是用逻辑与拆分为两个独立比较：`if (q >= -3.14 && q <= 3.14)`。
2. **`switch` 作用域与贯穿诊断**：某同学在 `switch (mode)` 中写下 `case Mode::Init: int retries = 3; break; case Mode::Run: break;`，编译器报错 `jump bypasses variable initialization`。请问为什么 `Mode::Run` 没用到 `retries` 也会报错？怎么修？
   - **参考答案**：整个 `switch` 体共享同一个块作用域，`retries` 的作用域从声明处一直延伸到 `switch` 结束右括号；若运行期直接跳转到 `case Mode::Run:`，就会跳过 `int retries = 3;` 的初始化过程。只需把 `case Mode::Init:` 的语句用花括号包裹成独立子块 `case Mode::Init: { int retries = 3; break; }` 即可解决。
3. **`while` 与 `continue` 死循环排查**：阅读代码 `int i = 0; while (i < 6) { if (i % 2 == 0) { continue; } std::cout << i; ++i; }`，指出程序运行后的真实表现并给出根治方案。
   - **参考答案**：程序不会打印任何输出并陷入 100% CPU 占用的**死循环**。首轮 `i = 0` 满足 `0 % 2 == 0` 触发 `continue;`，直接跳过了底部的 `++i;`，导致 `i` 永远停留在 `0`。根治方案是改用 `for (int i = 0; i < 6; ++i)`（确保 `continue;` 后步进照常执行），或在触发 `continue;` 前先更新步进变量。
4. **无符号空序列倒序安全性推演**：当 `const std::size_t n{0};` 时，对比循环 A `for (std::size_t i = n - 1; i < n; --i)` 与循环 B `for (std::size_t i = n; i-- > 0;)`，哪个在 `n == 0` 时是安全的？手工推演两者的第一步行为。
   - **参考答案**：循环 B 完全安全（当 `n = 0` 时，先检测旧值 `0 > 0` 为 `false`，循环体一次都不进入）；实际上循环 A 中当 `n = 0` 时，`i = 0 - 1` 回绕为 `SIZE_MAX`，紧接着判断 `SIZE_MAX < 0` 虽也为 `false`，但循环 A 可读性极差且一旦把 `< n` 误写成 `<= n` 就会死循环。工业界统一采用语义清晰且对 `n == 0` 绝对安全的循环 B `for (std::size_t i = n; i-- > 0;)`。

---

## 参考与来源

- [cppreference — Selection statements (`if`, `switch` & C++17 init-statement)](https://en.cppreference.com/w/cpp/language/if)
- [cppreference — `switch` statement & `[[fallthrough]]` attribute](https://en.cppreference.com/w/cpp/language/switch)
- [cppreference — Scoped enumerations (`enum class`)](https://en.cppreference.com/w/cpp/language/enum#Scoped_enumerations)
- [cppreference — Range-based `for` loop](https://en.cppreference.com/w/cpp/language/range-for)
- [ISO C++ Core Guidelines — ES.70–ES.86: Control Flow & Arithmetic Rules](https://isocpp.github.io/CppCoreGuidelines/CppCoreGuidelines#es70-prefer-a-switch-statement-to-an-if-statement-when-there-is-a-choice)
