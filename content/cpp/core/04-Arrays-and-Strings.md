# 04 · 数组、连续视图与字符串

> **学习目标**：从零掌握 C++ 原生数组的连续内存布局、行主序矩阵与“数组退化为指针（Array Decay）”陷阱，熟练运用 `std::array`、`std::vector`（含 `.reserve()` 预分配）与 C++20 `std::span` 零拷贝视图，吃透 C 风格 `'\0'` 字符串、`std::string` 小字符串优化（SSO）与 `std::string_view` 生命周期红线，规避 `<cctype>` 与 UTF-8 字节截断隐患，构建满足 1 kHz 机器人实时控制要求的零堆分配关节缓冲与遥测解析微核。

> **前置建议**：请先完成 [01 · 基础语法与运行环境](./01-Fundamentals.md)、[02 · 条件与循环](./02-Control-Flow.md) 与 [03 · 函数与参数传递](./03-Functions.md)；若你学过 Python，可对照 [Python 内置数据结构与常用容器](../../python-core/04-Data-Structures.md) 体会跨语言内存布局差异。

---

## 1. 从 Python 列表到 C++ 连续内存：为什么机械臂讨厌“寻宝游戏”？

### 1.1 跨语言双生认知：散装指针盒 vs 紧致金属排齿

在刚学完 Python 时，许多同学最顺手的容器是列表 `q = [0.0, -0.5, 1.2, 0.0, 0.8, 0.0]`。Python 的 `list` 之所以能把整数、字符串甚至另一个列表混装在一起，是因为它在底层并不是直接把数字排成一排，而是存了一排**指向堆内存各处的对象地址标签**。CPU 每次读取一个关节角，都要先读标签地址，再“跳”到远处的内存角落拆开 `PyObject` 包装盒取出数值。

如果说 Python 是机器人的“前额叶皮层”（擅长灵活调度高层任务），那么 C++ 就是机器人的**“1 kHz 脊髓反射弧与精密机械骨架”**。在每秒循环 1000 次的电机伺服闭环中，CPU 绝不希望玩这种跳来跳去的内存寻宝游戏。C++ 数组采取了截然不同的物理哲学——**同构、紧致、零包装连续排布**：

```text
Python list [0.0, -0.5, 1.2]（间接寻址：标签连续，真实对象散落堆中）：
  [ 地址A | 地址B | 地址C ]
      |       |       +------> 堆某处 [PyFloat 头部(16B) | 1.2(8B)]
      |       +--------------> 堆另一处 [PyFloat 头部(16B) | -0.5(8B)]
      +----------------------> 堆远方 [PyFloat 头部(16B) | 0.0(8B)]

C++ 连续 6 轴 double 数组（直接存储：6 * 8B = 48 字节肩并肩紧贴）：
  +--------+--------+--------+--------+--------+--------+
  |  0.0   |  -0.5  |  1.2   |  0.0   |  0.8   |  0.0   |
  +--------+--------+--------+--------+--------+--------+
  |<-------------- 刚好装进 1 条 64B CPU 缓存行！ -------------->|
```

现代 CPU 从主存搬运数据时，每次至少抓取一整条 **64 字节的缓存行（Cache Line）**。6 个 `double` 关节角一共才占 $6 \times 8 = 48$ 字节——在 C++ 连续数组中，CPU 读取第 0 号关节的瞬间，顺手就把第 1 到第 5 号关节全部拉进了极速 L1 缓存，后续 5 次读取耗时近乎为零！这就是 C++ 连续序列快如闪电的硬件根源。

### 1.2 C++ 连续序列与文本工具箱路线图

初学者刚接触 C++ 时常会疑惑：*“为什么不把数组做成唯一一种类型，而要分出好几种？”* 答案很简单：**为了让你精确控制“内存开在栈上还是堆上”以及“当前函数是拥有数据还是仅仅借看一眼”**。本章我们将按由浅入深的顺序解锁两大工具族：

1. **连续数值序列四件套**：历史遗留的**原生数组 `T[N]`** → 栈上定长现代主力 **`std::array<T, N>`** → 堆上动态扩容主力 **`std::vector<T>`** → C++20 零拷贝区间透视镜 **`std::span<T>`**。
2. **文本字符串三剑客**：底层以 `'\0'` 结尾的 **C 风格字符数组** → 自动管理内存的现代主力 **`std::string`** → C++17 只读零拷贝文本透视镜 **`std::string_view`**。

---

## 2. 原生数组 `T[N]`：紧致内存、行主序矩阵与“数组退化”陷阱

### 2.1 从零声明、初始化与遍历原生数组

我们先从 C++ 继承自 C 语言的**原生数组（Built-in Array）**学起。声明语法为 `元素类型 数组名[编译期常量长度]`，配合第 01 章学过的花括号 `{}` 统一初始化：

```cpp
#include <cstddef>
#include <iostream>

int main() {
    // 1. 显式指定长度 6 并逐个初始化（下标严格从 0 开始，合法范围 0 ~ 5）
    double q_rad[6]{0.0, -0.5, 1.2, 0.0, 0.8, -0.2};

    // 2. 空花括号 {} 值初始化：保证全部 6 个元素确定清零为 0.0！
    //    警告：若写成 double dirty[6]; 不加 {}，栈上局部数组全是随机垃圾值（读即 UB）！
    double zero_torque[6]{};

    // 3. 省略括号内数字，让编译器根据初始值个数自动数出长度（此处推导为 3）
    int motor_ids[]{101, 102, 103};

    // 读写单个元素：用方括号 [下标]
    q_rad[0] = 0.15;
    std::cout << "J1=" << q_rad[0] << ", T1=" << zero_torque[0] << '\n';

    // 计算当前作用域内原生数组的元素个数：总字节数 / 单个元素字节数
    constexpr std::size_t id_count = sizeof(motor_ids) / sizeof(motor_ids[0]);
    std::cout << "Motor count=" << id_count << '\n';

    // 遍历方式 A（首选）：第 02 章学过的范围 for 循环，绝对不会数错下标
    for (double q : q_rad) {
        std::cout << q << ' ';
    }
    std::cout << '\n';
    return 0;
}
```

请特别牢记一条标准红线：**标准 C++ 要求原生数组的长度必须是编译期已知的常量表达式（如字面量 `6` 或 `constexpr std::size_t dof = 6;`）**。如果你从键盘读入一个运行期变量 `int n;` 然后写 `double arr[n];`，这叫作可变长度数组（VLA）——它**不是标准 C++ 语法**（仅部分编译器作为非标准扩展放行，一旦 `n` 较大就会直接撑爆有限的线程栈导致程序崩溃）。运行期才确定长度的需求，稍后一律交给第 4 节的 `std::vector`！

### 2.2 零运行期边界检查：静默踩踏相邻内存的预测误差

如果你在 Python 里访问长度为 6 的列表 `q[6]`，解释器会立刻停下来抛出清晰的 `IndexError: list index out of range`。**但在 C++ 原生数组中，`operator[]` 不做任何运行期越界检查！**

假设栈上紧挨着存放了数组 `double q_rad[6]` 和急停标志，一旦你误写了 `q_rad[6] = 3.14;`（注意：6 个元素的合法下标只有 `0` 到 `5`！），C++ 既不会报错也不会弹窗，而是直接把 `3.14` 的二进制比特硬生生拍进数组尾巴外面的栈内存里——这属于典型的**未定义行为（Undefined Behavior, UB）**，轻则读出幽灵脏数据，重则覆盖相邻关键状态变量或函数返回地址！

### 2.3 多维原生数组与行主序（Row-Major）缓存友好定律

机器人的三维旋转矩阵 $R \in \mathbb{R}^{3 \times 3}$ 常表示为二维数组 `double rot[3][3]`。在 C++ 中，并没有真正二维的网格硬件内存，二维数组本质上是**“由 3 个长度为 3 的一维数组拼成的数组”**，按**行主序（Row-Major Order）**一行接一行铺平在线性内存中：

```text
逻辑视角 rot[3][3]（3 行 3 列单位阵）：
  第 0 行:  rot[0][0]=1   rot[0][1]=0   rot[0][2]=0
  第 1 行:  rot[1][0]=0   rot[1][1]=1   rot[1][2]=0
  第 2 行:  rot[2][0]=0   rot[2][1]=0   rot[2][2]=1

物理内存真实一维排布（左低地址 -> 右高地址，连续 9 个 double）：
  [0][0] | [0][1] | [0][2] | [1][0] | [1][1] | [1][2] | [2][0] | [2][1] | [2][2]
  |<----- 第 0 行 ------>|<----- 第 1 行 ------>|<----- 第 2 行 ------>|
```

理解这张图，就能立刻掌握高性能数值代码的黄金习惯：**双重循环遍历多维数组时，永远让外层循环走“行 `r`”，内层循环走“列 `c`”（`rot[r][c]`）**。这样内层每步都在顺着物理内存相邻字节滑行，完美命中 CPU 缓存；反之若内层跳着扫不同行（`rot[r][c]` 中固定 `c` 变 `r`），在大尺寸图像或点云网格上会导致严重的缓存未命中（Cache Miss），速度可能暴跌数倍！

### 2.4 原生数组的头号陷阱：数组退化（Array Decay）

原生数组为什么在现代 C++ 业务代码中逐渐退居幕后？因为它有两个极其反直觉的历史包袱：

1. **不能直接整体拷贝或按值返回**：写 `double a[3]{1, 2, 3}; double b[3]; b = a;` 会直接编译失败！
2. **传给函数时会静默发生“数组退化（Array Decay）”**：当你把原生数组传给函数时，编译器不会拷贝数组，而是悄悄把它退化成一个**只记录第 0 号元素起始地址的裸指针**（指针将在下一章 [05 · 指针、引用与现代所有权](./05-Pointers.md) 彻底讲透，此处你只需把它看作一张只写了“起始门牌号”、却弄丢了“共有几间房”的小纸条）：

```cpp
#include <cstddef>
#include <iostream>

// 注意：即便你把形参写成 void inspect_decayed(const int arr[8])，
// 编译器也会自动把它改写成下面的裸指针 const int* 形式（若在里面写 sizeof(arr)，
// 开启 -Wall 还会触发 -Wsizeof-array-argument 告警）！
void inspect_decayed(const int* decayed_ptr) {
    // 测量的只是那张“首地址纸条”本身的大小（64 位机器上恒为 8 字节），而非 32 字节！
    std::cout << "Inside function pointer bytes = " << sizeof(decayed_ptr) << '\n';
}

int main() {
    const int joints[8]{1, 2, 3, 4, 5, 6, 7, 8};
    std::cout << "In main sizeof(joints) bytes = " << sizeof(joints) << '\n'; // 8 * 4 = 32 字节
    inspect_decayed(joints); // 传参瞬间静默退化为首地址指针，长度 8 的信息彻底蒸发！
    return 0;
}
```

正是因为传参瞬间弄丢了自身长度，旧时代的 C 函数不得不每次都拖着两个容易传错的参数 `void process(const double* buf, std::size_t len)`。为了彻底终结这一乱象，现代 C++ 带来了 `std::array` 与 `std::span`。

---

## 3. `std::array<T, N>`：栈上零开销的定长现代首选

### 3.1 读懂尖括号语法与核心接口

引入标准库头文件 `#include <array>` 后，我们就可以使用 **`std::array<元素类型, 编译期长度>`**。初次见到尖括号 `<double, 6>` 不用紧张——这是 C++ 标准库的**类模板实例**语法（第 11 章将教你亲手编写模板，现阶段只需把 `<double, 6>` 读作“专门定制用来装 6 个 `double` 的定长数组类型”）。

`std::array<double, 6>` 在底层其实就是给原生数组 `double[6]` 穿上了一层薄如蝉翼的现代盔甲：

- **零额外内存与时间开销**：`sizeof(std::array<double, 6>)` 依然精准等于 $6 \times 8 = 48$ 字节，全部紧致存放在栈上（或外层对象内部），**绝不申请一字节堆内存**；
- **绝不静默退化为指针**：传参 `const std::array<double, 6>&` 时牢牢携带长度 `6`，随时可调 `.size()`；
- **支持直觉化的值语义**：可以直接用 `=` 整体赋值拷贝，也能作为函数返回值直接 `return`！

```cpp
#include <array>
#include <iostream>

int main() {
    std::array<double, 6> q_curr{0.0, -0.4, 0.8, 0.0, 1.1, 0.0};

    // 1. 原生数组做不到的直接整体拷贝，std::array 一行搞定！
    std::array<double, 6> q_backup = q_curr;
    q_backup.fill(0.0); // 将备份数组全部一键填为 0.0

    // 2. 自带清晰的尺寸与首尾访问接口
    std::cout << "Size=" << q_curr.size()
              << ", Front=" << q_curr.front()
              << ", Back=" << q_curr.back() << '\n';

    // 3. 下标访问双轨制：[] 极速无检查 vs .at() 安全检查
    std::cout << "Fast J2=" << q_curr[1]
              << ", Safe J3=" << q_curr.at(2) << '\n';
    return 0;
}
```

### 3.2 `operator[]` 与 `.at()` 的双轨设计哲学

细心的你会问：既然有了 `.at(i)`，为什么 `std::array`（以及下一节的 `std::vector`）还要保留不检查越界的 `operator[]`？

这正是 C++ **“不为不需要的特性付费”**的核心精神：

- **`arr[i]`（零检查通道）**：当你用 `for (std::size_t i = 0; i < arr.size(); ++i)` 循环时，循环条件 `i < arr.size()` 已经从数学上 100% 保证了 `i` 不可能越界。如果 `arr[i]` 内部再重复做一次 `if (i >= size)` 判断，在每秒千万次的矩阵内环里就是白白浪费 CPU 分支预测资源。注意：**一旦 `i >= arr.size()`，调用 `arr[i]` 依然是未定义行为（UB）！**
- **`arr.at(i)`（带安检门通道）**：当索引 `i` 来自外部配置文件、网络报文或人工输入时，使用 `arr.at(i)`（或先显式写 `if (i < arr.size())`）。一旦越界，`.at(i)` 绝不触碰非法内存，而是立即触发 `std::out_of_range` 运行期异常阻断错误蔓延（异常机制将在 [09 · 异常处理](./09-Exception-Handling.md) 系统学习）。

### 3.3 具身融合：固定自由度机器人的“脊髓状态标准件”

一台 6 自由度协作机械臂，运行过程中绝不会突然长出第 7 条胳膊；一台四足机器狗的 12 个关节电机，数量在出厂那天就已经焊死。对于这类**物理维度在编译期 100% 固定**的状态向量（关节位置 `q`、角速度 `dq`、力矩 `tau`、三维空间坐标 `[x, y, z]`、四元数 `[w, x, y, z]`），工业级机器人 C++ 代码**一律首选 `std::array`**——既享有原生数组的极致缓存亲和力与栈分配确定性，又彻底告别了数组退化漏长度的历史顽疾。

---

## 4. `std::vector<T>`：堆上动态连续容器与 `.reserve()` 铁律

### 4.1 栈控制头 + 堆连续缓冲区的双层解剖

当数据量在编译期无法预知时——比如激光雷达一圈扫回来的有效障碍点数可能是 300 个也可能是 1800 个，或者运动规划器生成的轨迹航点数随路径长短变化——我们就需要引入 `#include <vector>`，使用动态连续数组 **`std::vector<T>`**。

`std::vector` 如何在“自身对象大小固定”的前提下装下任意多元素？秘诀在于**栈与堆的双层协作**（第 05 章将深入栈与堆的硬件机制）：

```text
栈（Stack）上的 std::vector<double> 对象本身（64 位下固定仅占 24 字节控制头）：
  +-------------------+-------------------+-------------------+
  | data 起始地址指针  | size = 3 (当前已装)| capacity = 6 (总舱位)|
  +-------------------+-------------------+-------------------+
            |
            v  指向堆（Heap）上开辟的一整块紧致连续内存：
          +-------+-------+-------+-------+-------+-------+
          |  1.1  |  2.2  |  3.3  | (预留) | (预留) | (预留) |
          +-------+-------+-------+-------+-------+-------+
          |<--- 已存有效元素 ---->|<---- 尚未使用的预留空间 ---->|
```

请务必分清两个核心指标：

- **`.size()`（当前元素个数）**：目前盒子里真正放了多少个有效数据（上图中为 `3`）；
- **`.capacity()`（当前总容量）**：在不重新向操作系统申请更大堆内存的前提下，这块缓冲区最多能容纳多少个元素（上图中为 `6`）。

### 4.2 初学者头号语法暗礁：圆括号 `(5, 0)` vs 花括号 `{5, 0}`

在初始化 `std::vector` 时，圆括号 `()` 与花括号 `{}` 的含义天差地别，这是无数 C++ 新手踩过的第一大坑：

```cpp
#include <iostream>
#include <vector>

int main() {
    // 1. 圆括号 (数量, 初始值)：构造包含 5 个元素、每个元素值都为 0 的 vector！
    std::vector<int> five_zeros(5, 0);     // 内容: [0, 0, 0, 0, 0]，size() == 5

    // 2. 花括号 {元素1, 元素2, ...}：直接把括号里的数字当作元素列表放进去！
    std::vector<int> two_items{5, 0};      // 内容: [5, 0]，size() == 2！

    // 3. 尾部动态追加、弹出与容量观察
    two_items.push_back(10);               // 尾部追加后内容: [5, 0, 10]
    two_items.pop_back();                  // 删掉末尾元素，回到: [5, 0]

    std::cout << "five_zeros.size()=" << five_zeros.size()
              << ", two_items.size()=" << two_items.size() << '\n';
    return 0;
}
```

同时还要区分 **`.resize(n)`** 与 **`.reserve(n)`**：

- **`vec.resize(100)`**：真正在逻辑上把有效元素个数 `.size()` 变成 `100`（多出来的新槽位全部值初始化为 `0`），此后直接访问 `vec[99]` 完全合法；
- **`vec.reserve(100)`**：**只提前在堆上圈好能装 100 个元素的空地（`.capacity() >= 100`），但 `.size()` 依然保持不变（若原本为空则 `.size()` 仍为 `0`）！** 此时若冒然访问 `vec[0]` 属于越界 UB，必须通过 `.push_back(...)` 把元素一个个正式放进去。

### 4.3 动态扩容的幕后搬家代价与引用失效

当 `vec.size() == vec.capacity()` 舱位已满时，如果你再调用一次 `vec.push_back(x)`，幕后会发生一场昂贵的“大搬家”：

1. 向堆内存分配器申请一块通常为原容量 $1.5$ 倍或 $2$ 倍的新连续内存；
2. 把旧内存里的全部老元素逐一移动/拷贝到新内存；
3. **销毁并释放旧的那块堆内存！**

这意味着两个严重后果：第一，扩容那一瞬间耗时陡增（`O(n)`）；第二，**扩容前你保存的任何指向 `vec` 内部元素的引用（如 `double& first = vec[0];`）或裸地址，在扩容搬家后全部指向了已被释放的旧废墟，瞬间变成致命的悬空引用（UB）！**

### 4.4 具身融合：为什么 1 kHz 实时控制环严禁动态扩容？

让我们算一笔硬核的机器人工程时间账：1 kHz 实时控制环意味着每隔 **$1000\,\mu\text{s}$（1 毫秒）**，控制器必须准时读完编码器、算完逆动力学并向总线发出下一帧力矩。

如果在控制环内部对未预留空间的 `std::vector` 反复调 `.push_back()`，一旦某一步撞上扩容，底层向操作系统请求堆内存时可能遭遇全局分配器互斥锁排队甚至物理内存缺页中断（Page Fault），单次耗时可突然飙升至数百微秒乃至数毫秒！反映在真机上，就是机械臂出现肉眼可见的顿挫抖动，甚至触发驱动器看门狗断电保护。

因此在具身实时控制中有一条铁律：**定长状态一律用栈上 `std::array`；确需使用 `std::vector` 记录轨迹或点云缓冲时，必须在进入实时循环之前的初始化阶段调用 `vec.reserve(max_points)` 一次性锁死最大容量，确保热循环内零堆内存重分配！**

---

## 5. C++20 `std::span`：打通所有连续序列的零拷贝视图

### 5.1 为什么 `const std::vector<double>&` 当形参还不够完美？

在第 03 章我们学过，为了避免拷贝大容器，函数形参常写成 `double average(const std::vector<double>& data)`。但请设想：如果调用方手里拿的是栈上的 `std::array<double, 6>`，或者是原生数组 `double raw[6]`，甚至只想把 `vector` 里第 2 到第 5 个元素的**局部切片**传进去算均值——`const std::vector<double>&` 统统接不住！调用方被迫新建一个临时 `std::vector` 把数据抄写一遍，白白付出一次堆内存分配与拷贝代价。

### 5.2 `std::span` 原理与子区间切片实战

C++20 引入的 `#include <span>` 彻底打通了任督二脉。**`std::span<T>`（读写视图）与 `std::span<const T>`（只读视图）本身不拥有任何元素，它只是一个仅占 16 字节（`{起始地址, 元素个数}`）的轻量级“取景框”**。

正因为它只有两个机器字大小，**传递 `std::span` 时直接按值传参即可（无需再套 `const&`）**！它能零拷贝接住任何连续内存，并通过 `.first(k)`、`.last(k)`、`.subspan(offset, count)` 瞬间切出子窗口（对比 Python 列表切片 `lst[1:4]` 默认会复制一份新列表，C++ 的 `subspan` 连半个字节都不复制！）：

```cpp
#include <array>
#include <iostream>
#include <span>
#include <vector>

// 一个函数通吃原生数组、std::array、std::vector 及其任意连续子切片！
double sum_window(std::span<const double> view) {
    double total{0.0};
    for (double val : view) {
        total += val;
    }
    return total;
}

int main() {
    double c_arr[4]{1.0, 2.0, 3.0, 4.0};
    const std::array<double, 6> arm_q{0.1, 0.2, 0.3, 1.0, 2.0, 3.0};
    const std::vector<double> lidar_ranges{5.0, 6.0, 7.0, 8.0};

    std::cout << "C array sum = " << sum_window(c_arr) << '\n';
    // 零拷贝切取 arm_q 从下标 3 开始的 3 个手腕关节：[1.0, 2.0, 3.0]
    std::cout << "Wrist subspan sum = "
              << sum_window(std::span<const double>{arm_q}.subspan(3, 3)) << '\n';
    // 零拷贝切取 vector 前 2 个读数：[5.0, 6.0]
    std::cout << "Lidar first 2 sum = "
              << sum_window(std::span<const double>{lidar_ranges}.first(2)) << '\n';
    return 0;
}
```

### 5.3 四大连续序列选型对比与 `span` 安全红线

现在我们可以用一张清晰的对照表，把 C++ 四种连续序列的分工彻底刻进直觉里（更深入的容器机制详见 [modern/04 · 容器扩展](../modern/04-Containers.md)）：

| 类型 | 是否拥有元素 | 长度何时确定 | 底层元素存储区 | 现代工程核心定位与注意事项 |
| :--- | :--- | :--- | :--- | :--- |
| 原生数组 `T[N]` | 拥有 | 编译期固定 | 栈 / 对象内嵌 | 传参会退化丢长度，不可整体赋值；仅在对纯 C 接口兼容时使用 |
| `std::array<T, N>` | 拥有 | 编译期固定 | 栈 / 对象内嵌 | **定长数据首选**：零额外开销，支持 `=` 拷贝、`.size()` 与 `.at()` |
| `std::vector<T>` | 拥有 | 运行期可变 | 控制头在栈，元素在堆 | **变长数据首选**：高频路径务必在初始化期 `.reserve()` 预留容量 |
| `std::span<T>` | **不拥有（借看）** | 运行期/编译期皆可 | 原地透视原宿主内存 | **连续序列函数形参首选**：按值传参；无 `.at()`；宿主销毁或 `vector` 扩容后视图即悬空！ |

---

## 6. 字符串全景：从 C 风格 `'\0'` 险滩到 `std::string` 与 `std::string_view`

### 6.1 揭秘字符串字面量与 C 风格字符串三大险坑

在 C++ 代码中写下双引号文本 `"imu"` 时，它的真实类型并不是 `std::string`，而是继承自 C 语言的**长度为 4 的常量字符数组 `const char[4]`**！为什么 3 个字母长度却是 4？因为编译器在末尾自动塞进了一个数值为 `0` 的隐藏字节——**空终止符（Null Terminator，写作 `'\0'`）**：

```text
字面量 "imu" 在只读内存中的真实 4 字节排布：
  +------+------+------+------+
  | 'i'  | 'm'  | 'u'  | '\0' |   <-- C 语言函数全靠撞见 '\0' 才知道字符串到头了！
  | (105)| (109)| (117)|  (0) |
  +------+------+------+------+
```

与底层驱动或旧 C 库打交道时，必须时刻提防 C 风格字符串（`char[]` / `const char*`）的三大经典险坑：

1. **漏掉结尾 `'\0'` 引发越界狂奔**：如果你手工填字符数组 `char bad[3]{'i', 'm', 'u'};` 没留位置给 `'\0'`，一旦传给 `std::cout << bad` 或 `std::strlen(bad)`，程序就会冲出数组边界一路往后乱读栈内存，直到碰巧撞上某个零字节为止（严重 UB）！
2. **无界拷贝导致栈缓冲区溢出**：旧 C 函数 `strcpy`、`strcat`、`sprintf` 从不检查目标数组够不够大，极易写穿栈内存酿成安全漏洞。现代代码日常一律用 `std::string`；极底层确需格式化进定长 `char` 缓冲时，必须使用限制最大字节数的 `std::snprintf`。
3. **误用 `==` 比较两个 `const char*`**：对裸字符指针写 `p1 == p2`，比较的只是“两张地址纸条是不是指向同一个内存位置”，根本不是比较里面的单词一不一样！

### 6.2 现代文本主力 `std::string`：SSO 优化、`npos` 哨兵与常用操作

引入 `#include <string>` 后，`std::string` 替我们接管了所有繁琐的长度追踪、末尾 `'\0'` 维护与自动扩容，支持直觉的 `+` / `+=` 拼接与按文本内容判等的 `==`：

```cpp
#include <iostream>
#include <string>

int main() {
    std::string topic = "/go2";
    topic += "/imu/data"; // 原地追加文本

    // 1. 直接用 == 比较文本内容是否一致（完全符合人类直觉！）
    if (topic == "/go2/imu/data") {
        std::cout << "Matched topic, byte size = " << topic.size() << '\n';
    }

    // 2. 查找子串：找不到时返回特殊哨兵值 std::string::npos，必须先判断！
    const std::size_t pos = topic.find("imu");
    if (pos != std::string::npos) {
        // substr(起始下标, 截取长度)：注意第二个参数是“长度”而非像 Python 那样的“结束下标”！
        std::string sensor_name = topic.substr(pos, 3);
        std::cout << "Extracted sensor = " << sensor_name << '\n';
    }

    // 3. 数值与字符串双向转换（日常配置与日志高频工具）
    std::string msg = "joint_" + std::to_string(2); // "joint_2"
    double gain = std::stod("12.5");                // 字符串转 double -> 12.5
    std::cout << msg << " gain=" << gain << '\n';
    return 0;
}
```

关于 `std::string`，还有四个让你脱颖而出的底层工程细节：

- **小字符串优化（Small String Optimization, SSO）**：很多同学担心每次建一个短 `std::string` 都要去堆上申请内存。其实 GCC、Clang 和 MSVC 三大主流标准库都在 `std::string` 对象内部巧设了一块约 **15 ~ 22 字节的栈内嵌缓冲**！像 `"fl_hip_joint"`、`"ok"` 这类短名称直接躺在栈对象肚子里，**零堆内存分配**！
- **`substr(pos, count)` 参数切忌与 Python 混淆**：Python 的 `s[5:8]` 第二个数字是“终点桩号 `8`”；而 C++ `s.substr(5, 3)` 第二个参数是**“向后截取的字符个数 `3`”**！
- **读取含空格整行输入**：第 01 章的 `std::cin >> s` 遇到空格就会停下；若要读取整行指令文本，应使用 `std::getline(std::cin, line)`。
- **`npos` 必检与指针失效**：`.find()` 失败返回 `std::string::npos`（即 `std::size_t` 的全 1 最大值），不检查就直接传给 `s[pos]` 会立刻越界 UB；此外，对 `string` 执行 `+=`、`append`、`clear` 等修改后，此前通过 `.c_str()` 或 `.data()` 拿到的旧字符地址极可能已经失效，切勿跨修改动作缓存。

### 6.3 C++17 `std::string_view`：只读零拷贝文本视图与两条生死红线

虽然 `std::string` 有 SSO，但如果一个解析函数写成 `void parse_frame(const std::string& frame)`，当你传入超过 22 字节的长字符串字面量，或者想用 `.substr()` 切出其中一段传进去时，`substr()` 依然会构造全新的 `std::string` 副本并触发堆拷贝。

为此，C++17 引入了 `#include <string_view>`。**`std::string_view` 就是专门针对只读文本的 `std::span<const char>`**——内部仅存 `{起始字符地址, 长度}` 16 字节，直接**按值传参**，它的 `.substr(pos, count)` 只是轻轻调整一下起始地址和长度数字，时间复杂度恒为 `O(1)` 且零拷贝！

但力量越大，边界越要守牢。使用 `std::string_view` 必须敬畏**两条生死红线**：

#### 1. 红线一：绝不返回或长期持有指向局部/临时 `std::string` 的视图

`std::string_view` 只是一扇窗户，自己不盖房子。如果房子拆了，透过窗户看过去就是万丈深渊：

```cpp
#include <string>
#include <string_view>

// 致命错误示范（切勿模仿！）：局部字符串 s 在 return 瞬间就销毁了，返回的视图立刻悬空（UB）！
// std::string_view bad_make_tag(int id) {
//     std::string s = "motor_" + std::to_string(id);
//     return s;
// }

// 正确做法：需要生成并交出新文本所有权时，老老实实按值返回 std::string（编译器有返回值优化）
std::string safe_make_tag(int id) {
    return "motor_" + std::to_string(id);
}
```

同理，在语句 `std::string_view sv = safe_make_tag(1);` 中，右侧返回的临时 `std::string` 在这行分号 `;` 结束瞬间就会析构，`sv` 下一行立刻变成悬空视图！**黄金准则：优先把 `std::string_view` 用作“只读函数形参”，绝不拿它去延长临时字符串的寿命。**

#### 2. 红线二：`std::string_view` 末尾不保证有 `'\0'` 空终止符

当你对 `"imu,ok,98"` 的 `string_view` 执行 `.substr(0, 3)` 切出 `"imu"` 时，它底层第 3 号位置紧挨着的是逗号 `','` 而不是 `'\0'`！因此：

- 用 `std::cout << sv` 打印**完全安全**（`operator<<` 会严格按 `sv.size()` 打印 3 个字符就停）；
- **绝对禁止**把 `sv.data()` 直接传给只认 `'\0'` 结尾的传统 C 函数（如 `std::fopen(sv.data(), "r")` 或 `printf("%s", sv.data())`），否则会顺着后面的 `,ok,98` 一路读穿！

### 6.4 `<cctype>` 负值字符 UB 与 UTF-8 多字节真相

处理字符串时还有两个连不少老手都会栽跟头的隐蔽细节：

1. **`<cctype>` 字符函数必须先转 `unsigned char`**：标准库 `<cctype>` 中的 `std::isspace`、`std::isdigit`、`std::isalpha`、`std::toupper` 规定输入值必须能表示为 `unsigned char`（`0 ~ 255`）或 `EOF`。而在 x86_64 等主流平台上，`char` 默认是**有符号的（`-128 ~ 127`）**！一旦文本里混入了中文字符等 UTF-8 多字节序列（最高位为 1，当作 `char` 读出来是负数），直接调用 `std::isspace(ch)` **当场构成未定义行为**！安全标准写法永远是先套一层 `static_cast<unsigned char>(ch)`。
2. **`.size()` 数的是字节而非屏幕字符**：C++ 的 `std::string::size()` 统计的是底层 `char` 字节单元个数。在现代通用的 UTF-8 编码下，英文 `'A'` 占 1 字节，而一个常用汉字通常占 **3 字节**——因此 `std::string("机械臂").size()` 的结果是 `9` 而不是 `3`！对含中文的字符串千万不要盲目按奇数下标 `.substr(0, 4)` 硬劈，否则会把半个汉字劈成乱码。

---

## 7. 具身综合实战微核：零堆分配 6 轴关节限幅与遥测帧视图解析

现在，我们严格只使用第 01 至 04 章已掌握的知识，构建一段**完整可独立编译运行的机器人底层控制前处理微核**。

场景设定：一台 6 轴协作机械臂（前 3 轴为大负载肩肘大臂，限位 $\pm 1.50\,\text{rad}$；后 3 轴为灵巧手腕，限位 $\pm 2.00\,\text{rad}$）收到上位机发来的原始目标关节角与状态报文 `" arm_cmd ,enable,1000"`。我们需要在不触发控制步内堆内存重分配的前提下，完成协议头清洗、分段零拷贝关节限幅与均方根（RMS）幅度监控：

```cpp
#include <array>
#include <cctype>
#include <cmath>
#include <iomanip>
#include <iostream>
#include <span>
#include <string>
#include <string_view>
#include <vector>

// 零拷贝读写视图：对任意连续关节子区间执行对称限幅
void clamp_joint_subchain(std::span<double> joints_rad, double limit_rad) {
    for (double& q : joints_rad) {
        if (q > limit_rad) {
            q = limit_rad;
        } else if (q < -limit_rad) {
            q = -limit_rad;
        }
    }
}

// 零拷贝只读视图：计算关节子区间的均方根（RMS）幅值
double compute_rms(std::span<const double> joints_rad) {
    if (joints_rad.empty()) {
        return 0.0;
    }
    double sq_sum{0.0};
    for (double q : joints_rad) {
        sq_sum += q * q;
    }
    return std::sqrt(sq_sum / static_cast<double>(joints_rad.size()));
}

// 零拷贝文本视图：提取逗号分隔遥测帧的协议头并安全转大写
std::string parse_header_upper(std::string_view raw_frame) {
    const std::size_t comma_pos = raw_frame.find(',');
    const std::string_view token = (comma_pos == std::string_view::npos)
                                       ? raw_frame
                                       : raw_frame.substr(0, comma_pos);
    std::string normalized;
    normalized.reserve(token.size());
    for (char ch : token) {
        const auto safe_byte = static_cast<unsigned char>(ch);
        if (!std::isspace(safe_byte)) {
            normalized.push_back(static_cast<char>(std::toupper(safe_byte)));
        }
    }
    return normalized;
}

int main() {
    // 1. 栈上定长 6 轴关节角缓冲（前 3 轴为大臂肩肘，后 3 轴为手腕）
    std::array<double, 6> q_cmd_rad{0.40, -1.85, 1.20, 0.30, -2.60, 0.90};

    // 2. 通过 std::span 切分大臂与手腕子区间，零拷贝原地施加不同物理限位
    std::span<double> full_view{q_cmd_rad};
    clamp_joint_subchain(full_view.first(3), 1.50); // 大臂限位 +-1.50 rad
    clamp_joint_subchain(full_view.last(3), 2.00);  // 手腕限位 +-2.00 rad

    // 3. 预分配日志容器容量，验证控制步内零动态扩容
    std::vector<double> rms_history;
    rms_history.reserve(4);
    const std::size_t init_cap = rms_history.capacity();

    rms_history.push_back(compute_rms(full_view.first(3)));
    rms_history.push_back(compute_rms(full_view.last(3)));

    // 4. 零拷贝解析上位机指令帧头
    const std::string raw_packet = " arm_cmd ,enable,1000";
    const std::string header = parse_header_upper(raw_packet);

    std::cout << std::fixed << std::setprecision(3);
    std::cout << "Header=" << header
              << " | J2_clamped=" << q_cmd_rad.at(1)
              << " rad, J5_clamped=" << q_cmd_rad.at(4) << " rad\n";
    std::cout << "Arm_RMS=" << rms_history[0]
              << " rad, Wrist_RMS=" << rms_history[1]
              << " rad | Reallocated=" << std::boolalpha
              << (rms_history.capacity() != init_cap) << '\n';
    return 0;
}
```

使用 `clang++ -std=c++20 -Wall -Wextra -Wpedantic` 编译并运行，终端输出如下：

```text
Header=ARM_CMD | J2_clamped=-1.500 rad, J5_clamped=-2.000 rad
Arm_RMS=1.133 rad, Wrist_RMS=1.278 rad | Reallocated=false
```

仔细品味这段代码：`q_cmd_rad` 稳稳待在栈上；`full_view.first(3)` 与 `.last(3)` 没有产生任何数组拷贝就把大臂与手腕分别限幅到了 `-1.500` 与 `-2.000` 弧度；`rms_history` 因提前 `.reserve(4)` 在追加数据时保持 `Reallocated=false`——这就是现代 C++20 兼顾高表达力与硬实时确定性的典范写法。

---

## 8. 具身连接点：从本章通往机器人技术栈

本章建立的“连续内存布局 + 所有权/视图分离”思想，直接贯穿整个机器人底层软件栈：

- **从数组退化与视图到底层内存寻址**：刚才我们看到原生数组会退化为首地址，`std::span` 内部也藏着起始地址——下一章 [05 · 指针、引用与现代所有权](./05-Pointers.md) 将彻底揭开内存地址、指针算术与智能指针的神秘面纱。
- **CPU 缓存行与矩阵内存排布**：本章 2.3 节的行主序（Row-Major）缓存原理，直接衔接 [计算机体系结构与操作系统](../../cs-foundations/02-计算机体系结构与操作系统.md) 中的多级 Cache 机制，并在机器人最核心的线性代数库 Eigen（注意：Eigen 矩阵默认采用列主序 Column-Major，遍历顺序恰与原生数组相反！）及 [刚体运动学、SO(3)/SE(3) 李群与空间几何](../../embodied-core/02-Spatial-Pose-and-Lie-Groups.md) 中发挥决定性作用。
- **1 kHz 硬实时控制环零堆分配纪律**：本章的 `std::array` + `std::span` + 预分配 `reserve()` 组合拳，正是 [实时控制工程与现代 C++20 具身系统](../../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 与 [ROS 2 架构、DDS 通信与 ros2_control](../../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 中编写无抖动 `ros2_control` 硬件控制器的强制工程准则。

---

## 9. 常见误区

- **误以为函数形参 `void f(int arr[10])` 能锁住数组长度为 10**：原生数组形参在编译器眼中会自动退化为指针 `int*`，`10` 被完全无视，`sizeof(arr)` 测出的只是指针自身字节数。定长传参请改用 `const std::array<int, 10>&`，通用连续区间请改用 `std::span<const int>`。
- **混淆 `std::vector<int> v(5, 0)` 与 `std::vector<int> v{5, 0}`**：圆括号 `(5, 0)` 生成 5 个 `0`；花括号 `{5, 0}` 生成 `5` 和 `0` 两个元素。
- **调用 `vec.reserve(100)` 后直接通过 `vec[i] = x` 写入数据**：`reserve` 只开辟底层容量而不增加 `.size()`，此时 `vec` 在逻辑上仍是空的，直接下标写入属于越界 UB！应配合 `.push_back(x)` 追加，或直接用 `vec.resize(100)`。
- **忽略 `.find()` 返回的 `npos` 哨兵值**：未找到目标子串时 `.find()` 返回极大无符号整数 `std::string::npos`，不加 `if (pos != std::string::npos)` 校验就直接索引会瞬间越界。
- **把 `std::string::substr(pos, count)` 第二个参数当成终点下标**：C++ 的第二个参数是**截取长度 `count`**，与 Python `s[start:stop]` 的终点下标语义不同。
- **返回指向局部 `std::string` 的 `std::string_view`，或把 `sv.data()` 传给 C 字符串函数**：前者造成致命悬空视图；后者因切片末尾无 `'\0'` 导致越界读取。

---

## 小结

- C++ 连续序列将同构元素紧致排布在相邻内存中，极度契合 CPU 64B 缓存行预取机制；多维原生数组按**行主序**存储，嵌套遍历应坚持外行内列。
- 告别原生数组的“传参退化丢长度”缺陷：**编译期定长状态首选栈上零开销的 `std::array<T, N>`**；**运行期变长集合首选 `std::vector<T>`**（进入高频实时环前务必 `.reserve()` 预留容量防止动态重分配抖动与引用失效）；**连续区间函数形参首选按值传递的 C++20 `std::span`**。
- 拥有文本首选 **`std::string`**（短文本受惠于 SSO 免堆分配），只读文本形参首选 C++17 **`std::string_view`**（牢记不拥有生命周期且不保证末尾 `'\0'`）。
- 查找子串必判 `npos`；调用 `<cctype>` 字符分类/大小写转换函数前，必须先执行 `static_cast<unsigned char>(ch)` 消除有符号负字节 UB。

---

## 练习与参考答案

1. **为什么对 `std::array<int, 4> a{1, 2, 3, 4};` 执行越界访问 `a[4]` 极为危险，而需要运行期边界拦截时应改写为什么？**
   - **参考答案**：`std::array::operator[]` 出于零开销原则不做运行期边界检查，访问下标 `4`（合法范围为 `0 ~ 3`）直接构成未定义行为（UB），会静默读取相邻栈内存垃圾值。需要运行期安全拦截时应改用 `a.at(4)`（越界确定触发 `std::out_of_range`）或在访问前显式校验 `idx < a.size()`。
2. **在 1 kHz 机械臂轨迹记录器中，初始化时写 `std::vector<double> log; log.reserve(1000);`，紧接着下一行写 `log[0] = 1.57;` 为什么是错的？应如何修正？**
   - **参考答案**：`reserve(1000)` 仅在堆上预留了能容纳 1000 个元素的未初始化容量（`.capacity() >= 1000`），但当前有效元素个数 `.size()` 仍为 `0`，直接写 `log[0]` 属于越界未定义行为。应改用 `log.push_back(1.57);` 按序推入元素（由于已预留容量，不会触发重新分配）。
3. **指出函数 `std::string_view get_joint_name(int id) { std::string s = "j_" + std::to_string(id); return s; }` 的致命缺陷，并给出正确改法。**
   - **参考答案**：局部对象 `std::string s` 存储在当前函数栈帧上（若超出 SSO 则其缓冲区也在 `return` 时随 `s` 析构立即释放），返回的 `std::string_view` 指向已销毁内存，调用方一读即触发悬空视图 UB。正确做法是将函数返回类型改为拥有数据的 `std::string`。
4. **对 `std::string_view frame = "can0,0x141,ok";` 执行 `auto bus = frame.substr(0, 4);` 后，为什么可以用 `std::cout << bus` 安全输出 `"can0"`，却绝不能写 `std::printf("%s", bus.data())`？**
   - **参考答案**：`std::cout << bus` 会严格读取 `bus.size()`（即 4）个字节后停下；而 `bus` 是原视图的前缀切片，第 4 号字节处存放的是逗号 `','` 而非空终止符 `'\0'`，`printf("%s", ...)` 会无视长度一路越界打印出整条 `"can0,0x141,ok"` 甚至当源缓冲不以 `'\0'` 结尾时引发内存越界崩溃。

---

## 参考与来源

- [cppreference — `std::array`](https://en.cppreference.com/w/cpp/container/array)
- [cppreference — `std::vector`](https://en.cppreference.com/w/cpp/container/vector)
- [cppreference — `std::span` (C++20)](https://en.cppreference.com/w/cpp/container/span)
- [cppreference — `std::basic_string`](https://en.cppreference.com/w/cpp/string/basic_string)
- [cppreference — `std::basic_string_view` (C++17)](https://en.cppreference.com/w/cpp/string/basic_string_view)
- [C++ Core Guidelines — SL.con: Standard Library Containers & Views](https://isocpp.github.io/CppCoreGuidelines/CppCoreGuidelines#slcon-containers)
