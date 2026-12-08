# 07 · 复合类型、内存对齐与核心数据结构

> **学习目标**：从零掌握 `struct` 内存对齐规则（`sizeof`、`alignof`、`offsetof` 与填充字节 Padding）、强作用域枚举 `enum class`、传统 `union` 的未定义行为陷阱与 C++17 `std::variant` 类型安全替代方案；理解指针链表与连续数组在 CPU 缓存局部性（Cache Locality）上的本质鸿沟，掌握定长环形缓冲区（Ring Buffer）手写原理，以及栈、队列、树、图与哈希表的底层特征和工程选型矩阵。

> **前置建议**：建议先完成 [04 · 数组与字符串](./04-Arrays-and-Strings.md)、[05 · 指针与引用](./05-Pointers.md) 与 [06 · 类、继承与多态](./06-OOP.md)；若希望补充底层缓存与内存层次背景，可参考 [计算机体系结构与操作系统](../../cs-foundations/02-计算机体系结构与操作系统.md)。

---

## 1. 从 Python 动态字典到 C++ 机械级内存雕塑

### 1.1 为什么 C++ 程序员对“几个字节的排列顺序”斤斤计较？

刚从 Python 转向 C++ 的同学，往往习惯了用字典 `{"id": 1, "ts": 0.002, "ok": True}` 或动态对象组织复合数据（参见 [Python 内置数据结构与常用容器](../../python-core/04-Data-Structures.md)）。在 Python 这层“前额叶皮层”中，解释器把每个字段名当作字符串算哈希、把每个数值包装成独立的堆对象再用指针串联——哪怕只存三个简单字段，背后也可能横跨两三百字节的离散内存。这在 10 Hz 的高层任务编排中毫无问题。

然而，一旦潜入机器人的**“1 kHz 脊髓反射弧与精密机械骨架”**——例如每秒收发数千帧的 EtherCAT 关节报文、200 Hz 的 IMU 惯导数据流，或是十万级三维激光雷达点云——内存就不再是廉价的黑盒：

1. **硬件总线按字节严丝合缝咬合**：电机驱动器发来的 16 字节原始报文，只要主控结构体里多塞进 1 个看不见的填充字节，后续所有字段就会整体错位，把温度读成力矩！
2. **CPU 缓存带宽决定真实吞吐上限**：现代 CPU 做一次浮点乘加只需不到 `1 ns`，而去主存（DRAM）抓一次没命中的数据却要苦等 `60~100 ns`。数据结构在物理内存中是否紧凑连续，直接决定了算法是在高速公路上飞驰，还是在泥潭里一步一停地“追指针”。

本章将带你拿起显微镜，先看透单个复合对象内部的**字节对齐、安全枚举与多选一联合体**，再上升到多个对象连接而成的**环形缓冲区、链表、树、图与哈希表**，亲手锻造零堆分配的实时数据结构功底。

---

## 2. `struct` 内存对齐与填充字节：为什么 `sizeof` 不等于字段简单相加？

### 2.1 一个打破直觉的预测实验

在 [06 · 类、继承与多态](./06-OOP.md) 中我们学过，`struct` 是成员默认 `public` 的聚合结构体。现在请先在心里口算一道题：在常见的 64 位系统上，`char` 占 `1` 字节，`double` 占 `8` 字节，下面这个拥有三个成员的结构体总共占多少字节？

```cpp
#include <cstddef>
#include <iostream>

struct PaddedPacket {
    char sensor_id;        // 1 字节
    double timestamp_sec;  // 8 字节
    char is_valid;         // 1 字节
};

int main() {
    std::cout << "1 + 8 + 1 = " << (sizeof(char) + sizeof(double) + sizeof(char)) << '\n';
    std::cout << "sizeof(PaddedPacket) = " << sizeof(PaddedPacket) << '\n';
    return 0;
}
```

初学者几乎都会猜 `1 + 8 + 1 = 10` 字节。但编译运行后，屏幕赫然打印出：

```text
1 + 8 + 1 = 10
sizeof(PaddedPacket) = 24
```

明明只存了 `10` 字节的有效数据，体积却暴涨到了 **`24` 字节**，整整 `14` 个字节凭空“蒸发”成了泡沫！要揭开谜底，必须认识硬件底层的**自然对齐（Natural Alignment）**机制。

### 2.2 硬件取数原理与两条对齐铁律

现代 64 位 CPU 读写内存时，并不是像拿镊子一样每次只夹 `1` 个字节，而是按 `8` 字节（64 位字长）的整齐网格成块抓取。如果一个 `8` 字节的 `double` 恰好横跨在两个网格交界处（例如存放在地址 `1` 到 `8`），CPU 就不得不分两次读取相邻字块再移位拼合，甚至在某些精简指令集（ARM/RISC-V 严格模式）硬件上直接触发总线硬件异常（Bus Error）。

因此，C++ 为每一种类型规定了**对齐要求（Alignment Requirement）**，可用关键字 **`alignof(类型)`** 在编译期查询（返回值类型为 `std::size_t`，单位为字节）：

- `alignof(char)`、`alignof(bool)`、`alignof(std::uint8_t)` 通常为 **`1`**（可放任意地址）；
- `alignof(int)`、`alignof(float)`、`alignof(std::int32_t)` 通常为 **`4`**（起始地址必须是 `4` 的整数倍）；
- `alignof(double)`、`alignof(std::int64_t)`、64 位指针 `alignof(void*)` 通常为 **`8`**（起始地址必须是 `8` 的整数倍）。

编译器在排布 `struct`（以及 `class`）的非静态成员变量时，严格遵守以下三条铁律：

1. **顺序不可变**：成员在内存中的先后次序，严格等于它们在类体内声明的次序。
2. **成员偏移对齐规则**：每个成员相对于结构体起点的字节偏移量（可用 `<cstddef>` 中的宏 **`offsetof(结构体名, 成员名)`** 查看），必须是该成员自身 `alignof` 的整数倍；若不够，编译器自动在前一个成员后面塞入不可见的**填充字节（Padding Bytes）**。
3. **尾部补齐规则**：整个结构体的总大小 `sizeof(Struct)`，必须是其内部**所有成员最大对齐值**（即 `alignof(Struct)`）的整数倍！否则当结构体组成数组 `Struct arr[2]` 时，第二个元素 `arr[1]` 的内部大字段就会失去对齐。

### 2.3 内存布局显微镜：换个声明顺序立省 33%~50% 内存！

用上述三条规则画出 `PaddedPacket` 与重排成员顺序后的 `CompactPacket` 字节分布图（`P` 代表编译器塞入的无用填充字节）：

```text
PaddedPacket: { char sensor_id; double timestamp_sec; char is_valid; }
字节偏移:  0   1   2   3   4   5   6   7 | 8   9  10  11  12  13  14  15 | 16  17  18  19  20  21  22  23
         +---+---------------------------+-------------------------------+---+---------------------------+
内容:    |id | P   P   P   P   P   P   P |         timestamp_sec         |val| P   P   P   P   P   P   P |
         +---+---------------------------+-------------------------------+---+---------------------------+
解释:    1B后补7B填充，凑够8的倍数放double；末尾is_valid占1B后，为使总长成为8的倍数，尾部再补7B！总计 24 字节。

CompactPacket: { double timestamp_sec; char sensor_id; char is_valid; }
字节偏移:  0   1   2   3   4   5   6   7 | 8   9  10  11  12  13  14  15
         +-------------------------------+---+---+-----------------------+
内容:    |         timestamp_sec         |id |val| P   P   P   P   P   P |
         +-------------------------------+---+---+-----------------------+
解释:    double直接占0~7；两个1B字段紧贴在8和9；尾部仅需补6B凑够16（8的2倍）！总计 16 字节。
```

让我们用 `offsetof` 写段代码亲眼核实每个成员的精确门牌号：

```cpp
#include <cstddef>
#include <iostream>

struct CompactPacket {
    double timestamp_sec;
    char sensor_id;
    char is_valid;
};

int main() {
    std::cout << "alignof(CompactPacket) = " << alignof(CompactPacket) << '\n';
    std::cout << "sizeof(CompactPacket)  = " << sizeof(CompactPacket) << '\n';
    std::cout << "offset of timestamp_sec = " << offsetof(CompactPacket, timestamp_sec) << '\n';
    std::cout << "offset of sensor_id     = " << offsetof(CompactPacket, sensor_id) << '\n';
    std::cout << "offset of is_valid      = " << offsetof(CompactPacket, is_valid) << '\n';
    return 0;
}
```

**零成本工程习惯**：定义纯数据结构体时，在不破坏逻辑可读性的前提下，尽量将成员变量**按对齐粒度从大到小排列**（如先放 `double` / 指针 / `int64_t`，再放 `float` / `int32_t`，再放 `uint16_t`，最后集中放 `uint8_t` / `bool`）。

### 2.4 填充字节引发的两大致命未定义行为（UB）与显式对齐 `alignas`

看清了填充字节的存在，就能避开 C/C++ 新手在底层通信中最常踩爆的两颗大雷：

#### 1. 严禁用 `std::memcmp` 直接按字节判等含填充的结构体

当你创建局部结构体并逐个给字段赋值时，中间夹杂的 Padding 填充字节可能残留着栈上随机的垃圾比特！两个业务字段完全相等的结构体，按原始内存逐字节比对却可能返回“不相等”。在 C++20 中，正确的结构体判等做法是直接声明默认相等运算符：`bool operator==(const CompactPacket&) const = default;`，编译器会自动按有效成员逐一安全比较，彻底无视填充区。

#### 2. 严禁把含平台默认填充的结构体直接裸发到跨平台总线

不同架构或编译器选项下的对齐细节可能不同，直接把宿主内存指针强转为字节流发往单片机或写入跨平台二进制文件（详见 [10 · 文件与流 I/O](./10-File-Handling.md)）极易错位。硬件通信协议应统一使用 `<cstdint>` 固定位宽类型（`std::uint32_t`、`std::int16_t`），按字节显式序列化编解码，或通过 `static_assert(sizeof(Frame) == 16)` 在编译期锁死尺寸契约。

#### 3. 反向放大对齐：关键字 `alignas`

有时我们不仅不想压缩体积，反而希望故意把结构体放大对齐到特定边界——C++11 提供了说明符 **`alignas(N)`**（`N` 必须是 `2` 的幂且不小于类型原本的自然对齐值）。例如在具身多线程控制器中，现代 CPU 一个缓存行（Cache Line）通常为 `64` 字节，写作 `struct alignas(64) JointSharedState { ... };` 就能强制该对象独占一整条 64 字节缓存行，防止两个高频线程因同时修改相邻变量而互相踢爆对方缓存（即“伪共享 False Sharing”，将在 [14 · 多线程与并发](./14-Multithreading.md) 深入展开）。

---

## 3. 强作用域枚举 `enum class`：终结“魔法数字”与命名污染

### 3.1 传统 `enum` 的两大历史包袱

在机器人状态机中，如果满篇写 `if (mode == 2)` 这样的“魔法数字（Magic Numbers）”，一周后连作者自己都分不清 `2` 究竟是位置模式还是力矩模式。早期 C 语言留下了传统无作用域枚举 `enum`，但它带着两个危险缺陷：

```cpp
// 传统旧式 enum（不推荐在新代码中使用！）
enum OldMotorState { IDLE, RUNNING, FAULT };
// enum OldPlannerState { IDLE, PLANNING }; // 编译报错！两个 IDLE 在外层重名冲突！

void bad_example() {
    OldMotorState s = RUNNING;
    int wrong_math = s + 100;   // 居然合法！枚举被悄无声息隐式转成了整数 1 + 100
    if (s == 1) { /* ... */ }   // 甚至能和毫不相干的关节编号、传感器状态直接比大小！
}
```

### 3.2 手把手掌握现代 `enum class`

自 C++11 起，现代工程全面改用**强作用域枚举（Scoped Enumeration，`enum class`）**。它的语法清晰直观，且允许在冒号 `:` 后显式指定底层存储的精确整数类型（默认是 `int`）：

```cpp
#include <cstdint>
#include <iostream>

// 定义强作用域枚举，并锁定底层仅占 1 字节无符号整数（非常适合硬件协议状态字！）
enum class MotorMode : std::uint8_t {
    Idle = 0,
    Position = 1,
    Torque = 2,
    SafeDamping = 3
};

enum class PlannerMode : std::uint8_t {
    Idle = 0,   // 完全合法！这里是 PlannerMode::Idle，绝不与 MotorMode::Idle 冲突
    Tracking = 1
};

int main() {
    MotorMode mode = MotorMode::Torque; // 必须带作用域前缀 MotorMode::

    // int x = mode;                    // 编译直接拦截报错！禁止静默转成 int
    // if (mode == PlannerMode::Idle)   // 编译直接拦截报错！禁止跨物种枚举乱比较

    if (mode == MotorMode::Torque) {
        // 当确实需要打印数值或填入硬件字节帧时，用 static_cast 显式转换表明意图
        const auto raw_byte = static_cast<std::uint8_t>(mode);
        std::cout << "Motor in Torque mode, wire byte = "
                  << static_cast<int>(raw_byte) << '\n';
    }
    return 0;
}
```

（小细节提醒：用 `std::cout <<` 打印 `std::uint8_t` 时记得 `static_cast<int>(raw_byte)`，因为 `std::uint8_t` 底层往往是 `unsigned char` 的别名，直接流输出会被当成单个 ASCII 字符而非十进制数字打印！）

对比两者核心差异，一目了然：

| 对比维度 | 传统枚举 `enum` | 强作用域枚举 `enum class`（现代首选） |
| :--- | :--- | :--- |
| **名称作用域** | 泄漏到外层作用域，极易重名污染 | 严格封装在 `EnumName::` 内部 |
| **隐式转整数** | 允许静默转为 `int` 参与算术或混比 | **严禁隐式转换**，需显式 `static_cast` |
| **指定底层位宽** | C++11 起支持，但默认依实现而定 | 原生清晰支持（如 `: std::uint8_t` 仅占 `1` 字节） |

---

## 4. 从裸 `union` 到 `std::variant`：给“多选一”内存装上类型安全锁

### 4.1 什么是联合体 `union`？为什么说它是“蒙眼盲盒”？

`struct` 是让所有成员**并排同住**（总大小约为各成员之和）；而关键字 **`union`（联合体）** 则让所有成员**轮流共用同一块起始地址为 `0` 的重叠内存**——同一时刻只能有一个成员生效，整个 `union` 的 `sizeof` 仅取决于最大那个成员（加上对齐补齐）：

```cpp
union RawPayload {
    std::int32_t as_int;   // 4 字节，偏移量 0
    double as_double;      // 8 字节，偏移量 0（与 as_int 完全重叠！）
};
```

裸 `union` 省下了空间，却埋下了致命隐患：**语言本身完全不记录当前盒子里面装的到底是 `as_int` 还是 `as_double`！** 如果你刚执行了 `u.as_int = 42;`，转身却去读取尚未激活的 `u.as_double`，在 C++ 标准中这直接属于**未定义行为（Undefined Behavior, UB）**（注：切勿用裸 `union` 做二进制位重解释“类型双关”，现代 C++20 对此专门提供了安全的 `std::bit_cast`）。更麻烦的是，一旦你想往裸 `union` 里放 `std::string` 或 `std::vector` 这类带构造/析构函数的对象，编译器根本不知道销毁时该调谁的析构函数，代码会变得极其脆弱。

### 4.2 现代救星：C++17 `std::variant` 手把手精讲

为了既保留“多选一原地栈内存复用、零堆分配”的性能优势，又彻底消灭“读错活跃成员”的 UB，C++17 在头文件 `<variant>` 中引入了类型安全的标签联合体——**`std::variant<T1, T2, ...>`**。

它的底层心智模型极其清晰：

```text
裸 union (盲盒，无标签，读错即 UB):         std::variant<TorqueCmd, EstopCmd> (带锁安全盒):
+----------------------------------+      +----------------------------------+-----------+
|     重叠共享载荷区 (max size)      |      |     重叠共享载荷区 (max size)      | 活跃类型号 |
+----------------------------------+      +----------------------------------+-----------+
                                           ^ 自动析构旧成员、构造新成员，编译期核对类型标签！
```

在尚未学习第 09 章异常处理之前，我们全程使用**零异常、百分百安全的指针探测与访问器接口**操作 `std::variant`。请逐行精读下面三个核心用法：

#### 1. 定义、初始化与切换活跃类型

默认构造时，`std::variant` 会自动初始化列表中的**第一个类型**；后续直接用 `=` 赋入任意候选类型对象，它会自动销毁旧成员并在原地构造新成员：

```cpp
#include <iostream>
#include <string>
#include <variant>

struct VelocityCmd { double vx_mps; double wz_radps; };
struct SpeakCmd    { std::string text; };

// RobotAction 同一时刻要么是底盘速度指令，要么是语音播报指令（绝不发生堆指针逃逸）
using RobotAction = std::variant<VelocityCmd, SpeakCmd>;
```

#### 2. 安全查询与读取：`std::holds_alternative` 与 `std::get_if`

- **`std::holds_alternative<目标类型>(v)`**：返回 `bool`，判断当前盒子里装的是不是该类型。
- **`std::get_if<目标类型>(&v)`**：注意传入的是**变体对象的地址 `&v`**（呼应第 05 章指针）！如果当前活跃类型匹配，返回指向内部数据的有效指针；如果类型不匹配，安全返回空指针 **`nullptr`**，绝不会崩溃或抛异常（提示：标准库另有一个传引用的 `std::get<T>(v)`，类型不匹配时会抛出第 09 章才学的 `std::bad_variant_access` 异常，因此在实时分支探测中 **`std::get_if` 是更稳健的首选**）。

```cpp
void handle_with_pointer(const RobotAction& act) {
    if (const VelocityCmd* vel = std::get_if<VelocityCmd>(&act)) {
        std::cout << "Move base: vx=" << vel->vx_mps << " m/s\n";
    } else if (const SpeakCmd* spk = std::get_if<SpeakCmd>(&act)) {
        std::cout << "TTS speak: " << spk->text << '\n';
    }
}
```

#### 3. 编译期穷尽分发：重载 `operator()` 结构体配合 `std::visit`

如果未来团队新增了第三种指令 `GripperCmd`，手写的 `if / else if` 漏改一处也不会报错。更优雅的做法是写一个重载了函数调用运算符 `operator()` 的结构体（函数对象），交给 **`std::visit(访问器, 变体)`**——只要漏写任何一个候选类型的重载分支，**代码在编译阶段就会直接报错拦截**！

```cpp
struct ActionExecutor {
    void operator()(const VelocityCmd& vel) const {
        std::cout << "[Exec] vx=" << vel.vx_mps << ", wz=" << vel.wz_radps << '\n';
    }
    void operator()(const SpeakCmd& spk) const {
        std::cout << "[Exec] say: " << spk.text << '\n';
    }
};

// 调用方式：std::visit(ActionExecutor{}, act);
```

---

## 5. 连续内存 vs 指针链表：CPU 缓存局部性的降维打击

搞懂了单个复合对象，现在把成百上千个对象组织成线性序列。很多数据结构入门课会告诉你：*“数组中间插入删除是 `O(n)` 太慢，链表改一下指针只需 `O(1)` 更快！”* 但在现代真实硬件上做基准测试，哪怕包含频繁插入删除，元素规模在数千以内时连续数组往往把链表按在地上摩擦——为什么理论与现实反差如此剧烈？

### 5.1 链表在内存中到底长什么样？

所谓**单向链表（Singly Linked List）**，就是把每个元素装进一个带指针尾巴的节点结构体里（双向链表则再多一个指向前驱的 `prev` 指针）：

```cpp
struct ListNode {
    double joint_pos;          // 8 字节有效数据
    ListNode* next{nullptr};   // 8 字节指针：保存下一个节点在堆内存中的地址
};
```

每来一个新数据，链表就要向操作系统堆空间单独申请（`new`）一块节点内存。运行一段时间后，连续数组与指针链表在物理内存中的真实面貌如下：

```text
连续数组 (std::array / std::vector) —— 一条 64B CPU 缓存行一口气装下 8 个 double！
+--------+--------+--------+--------+--------+--------+--------+--------+
|  q[0]  |  q[1]  |  q[2]  |  q[3]  |  q[4]  |  q[5]  |  q[6]  |  q[7]  |  <-- 单次内存抓取全部命中 L1 Cache！
+--------+--------+--------+--------+--------+--------+--------+--------+

指针链表 (Linked List) —— 节点散落在堆内存天涯海角，每走一步都要“追指针 (Pointer Chasing)”：
[0x1040: q0 | next] ----(Cache Miss! 等80ns)----> [0x9F20: q1 | next] ----(Cache Miss! 等80ns)----> [0x3B10: q2 | null]
```

### 5.2 链表在现代硬件上的三重代价

1. **破坏空间局部性与硬件预取（Cache Miss 灾难）**：CPU 从主存读数据时，每次至少搬运整整一条 **`64` 字节的缓存行（Cache Line）**，且硬件预取器（Prefetcher）看到你在顺序读数组，会提前把后面几条缓存行悄悄搬进极速 L1 Cache（延迟约 `1 ns`）。而链表节点地址毫无规律，硬件预取器彻底失明，每次顺着 `node->next` 跳转都可能触发主存级 Cache Miss（停顿数十至上百纳秒）。
2. **高昂的指针税（Memory Overhead）**：存一个 `8` 字节的 `double`，双向链表 `std::list` 每个节点要额外背负 `prev` + `next` 两个指针（`16` 字节）外加堆分配器元数据头（`8~16` 字节），总占用 `32~40` 字节，空间膨胀至 **4~5 倍**！
3. **动态堆分配抖动**：每次新增节点都触发堆分配器加锁寻址，这在 `1 kHz` 机器人实时控制环中是绝对禁忌。

> **工程黄金准则**：在线性序列场景下，**95% 以上的情况默认首选连续内存（定长用 `std::array`，变长用预留好容量的 `std::vector`）**。只有当节点体积极其庞大、严禁任何元素地址移动、且需要在 `O(1)` 时间内把整段子链从容器 A 剪切嫁接到容器 B 时，链表才真正具备不可替代的价值。

### 5.3 具身利器手写实现：零堆分配定长环形缓冲区（Ring Buffer）

既然数组头部删除一个元素要把后面所有元素往前挪（`O(n)`），那机器人在处理高频传感器队列（“先进先出 FIFO”）时，怎样既享受 `std::array` 的极致连续缓存与零堆分配，又让“入队”和“出队”严格保持 **`O(1)`** 呢？

答案是控制工程师的看家法宝——**环形缓冲区（Ring Buffer / Circular Queue）**！

我们完全不需要挪动数组里的任何元素，只需维护三个无符号整数状态：**读游标 `head_`**（指向最老元素的下标）、**写游标 `tail_`**（指向下一个空位的下标）与 **当前元素数 `count_`**。每当游标走到数组尽头 `kCapacity - 1` 时，利用**取模运算 `(index + 1) % kCapacity`** 让它像钟表指针一样优雅地折返到下标 `0`：

```text
容量 kCapacity = 4 的线性数组在逻辑上首尾相接成环：
初始空队列:  [  -  |  -  |  -  |  -  ]   head_=0, tail_=0, count_=0
入队 A,B,C:  [  A  |  B  |  C  |  -  ]   head_=0, tail_=3, count_=3
出队 A:      [ (旧)|  B  |  C  |  -  ]   head_=1, tail_=3, count_=2  (无需搬移 B 和 C！只把 head_ 前移到 1)
入队 D,E:    [  E  |  B  |  C  |  D  ]   head_=1, tail_=1, count_=4  (tail_ 写完 3 后，(3+1)%4 = 0 折返开头写 E！)
```

下面用第 06 章学过的 `class` 写出一个标准的**满队安全拒绝型（无损指令队列）**定长环形缓冲区（注：到 [11 · 模板与泛型](./11-Templates.md) 学完类模板后，只需加一行 `template <typename T, std::size_t N>` 就能把它升级为支持任意类型和容量的通用库组件）：

```cpp
#include <array>
#include <cstddef>
#include <iostream>

class CommandRingQueue {
public:
    static constexpr std::size_t kCapacity = 4;

    // 尾部入队：若已满返回 false 拒绝写入，绝不触发动态扩容或异常
    bool push(double torque_cmd) {
        if (count_ == kCapacity) { return false; }
        data_[tail_] = torque_cmd;
        tail_ = (tail_ + 1) % kCapacity;
        ++count_;
        return true;
    }

    // 头部出队：若为空返回 false；成功则通过引用 out 带出最早的指令
    bool pop(double& out) {
        if (count_ == 0) { return false; }
        out = data_[head_];
        head_ = (head_ + 1) % kCapacity;
        --count_;
        return true;
    }

    std::size_t size() const { return count_; }
    bool empty() const { return count_ == 0; }

private:
    std::array<double, kCapacity> data_{};
    std::size_t head_{0}, tail_{0}, count_{0};
};
```

在具身系统中，环形缓冲区有两种经典满载策略：**下发关键控制指令时用“满则拒绝”（如上例 `push` 返回 `false` 报警）**；**采集高频 IMU/里程计做滑窗滤波时则用“满则自动覆盖最老采样”**（见本章第 7 节综合微核），两者均全程零堆分配、耗时恒定如钟表！

---

## 6. 栈、队列、树、图与哈希表：底层全景与选型矩阵

在下一章正式调用 C++ 标准模板库（STL）现成容器之前，我们先把计算机科学中最核心的五类非线性与受限数据结构的底层骨架一次打通（更系统的算法复杂度证明可延伸阅读 [数据结构与算法](../../cs-foundations/04-数据结构与算法.md)）：

### 6.1 栈（Stack）与队列（Queue）：访问契约而非特定存储

- **栈（后进先出 LIFO, Last-In First-Out）**：就像往弹匣里压子弹，最后压进去的最先弹出。用于函数调用栈帧、括号语法匹配、深度优先搜索（DFS）与机械臂动作撤销回滚。
- **队列（先进先出 FIFO, First-In First-Out）**：就像过安检通道，先排队的先处理。用于传感器消息管道、广度优先搜索（BFS）与异步日志落盘。

### 6.2 树（Tree）、二叉堆与三维空间划分树

- **二叉搜索树（BST）与平衡红黑树**：左子树所有键值 `<` 根节点 `<` 右子树。普通 BST 若按递增顺序插入会退化成一根细长链表（查找恶化至 `O(n)`）；工程上的**红黑树**通过旋转变色自平衡，严格保证树高不超过 `O(log n)`。
- **二叉堆（Binary Heap）**：服务于“每次都要瞬间取出优先级最高/代价最小元素”的**优先队列**。它的精妙之处在于**根本不用指针节点，而是直接趴在一块紧凑的连续数组里**！对于下标 `i` 的节点，其左孩子就在 `2 * i + 1`、右孩子在 `2 * i + 2`、父节点在 `(i - 1) / 2`，兼顾了 `O(log n)` 堆顶更新与极佳的 CPU 缓存局部性。
- **具身三维空间树（KD-Tree / Octree 八叉树）**：当激光雷达每帧扫出 10 万个三维点 `(x, y, z)` 时，机器人做碰撞检测或点云配准（ICP）不可能拿全部点暴力两两求距离（`O(n^2)`），而是递归切分三维空间构建 **KD-Tree** 或 **八叉树体素地图（OctoMap）**，在 `O(log n)` 量级内快速锁定机身周围最近的障碍物点。

### 6.3 图（Graph）的存储权衡与遍历直觉

机器人的室内导航拓扑路网、多连杆运动学树与 ROS 2 节点通信网本质都是图 $G = (V, E)$（顶点集 $V$ 与边集 $E$）：

- **邻接矩阵（`|V| × |V|` 二维数组）**：`O(1)` 判断任意两点是否相连，但固定消耗 `O(V^2)` 空间，仅适合顶点少而边极稠密的图。
- **邻接表（每个顶点维护自己的邻居 `vector`）**：仅消耗 `O(V + E)` 空间，遍历某路标的所有相邻通道极快，是机器人稀疏路网与栅格地图的绝对主力。
- **两种基础搜索**：借助队列层层向外水波扩散的 **BFS（广度优先）** 天然能算出无权图最少跳数路径；借助栈或递归一条路走到黑再回溯的 **DFS（深度优先）** 常用于检测依赖环路与拓扑排序。

### 6.4 哈希表（Hash Table）与实时系统的 Rehash 尖刺

哈希表通过**哈希函数 `hash(key) % bucket_count`** 把任意键（如关节名 `"left_knee_pitch"`）直接映射为底层桶数组的下标，在装载因子（$\alpha = \text{元素数} / \text{桶数}$）受控时，平均增删查均达惊人的 **`O(1)`**。

但在机器人实时编程中，必须警惕哈希表的两道暗门：

1. **拉链法 vs 开放寻址**：C++ 标准库 `std::unordered_map` 为保证元素引用不随扩容失效，采用“桶数组挂指针链表”的拉链法，缓存命中率中等；极致性能场景常采用键值平铺在单一数组里的开放寻址表（Flat Hash Map）。
2. **扩容重哈希（Rehash）延迟尖刺**：当元素塞满触发扩容时，哈希表会一次性申请更大的桶数组，并把成千上万个旧元素全部重算哈希搬家——这单次插入可能突然卡顿数毫秒，直接击穿 `1 ms` 控制周期！因此若必须在控制模块使用哈希表，**务必在启动初始化期提前调用 `.reserve(预计元素上限)` 锁死桶容量**。

### 6.5 核心数据结构工程选型矩阵

| 数据结构 | 按下标随机访问 | 头/中部插入删除 | 按键查找复杂度 | 缓存局部性与额外空间开销 | 具身智能典型应用场景 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **连续数组 (`array` / `vector`)** | **`O(1)`** | `O(n)`（尾部均摊 `O(1)`） | 无序 `O(n)` / 有序二分 `O(log n)` | **极佳**，零节点指针开销 | 关节状态向量、轨迹点序列、点云缓冲 |
| **定长环形缓冲区 (数组实现)** | `O(1)` | 尾入头出严格 **`O(1)`** | `O(n)` | **极佳**，全程零堆分配 | `1 kHz` IMU 滑窗滤波、串口/CAN 收发队列 |
| **双向链表 (`std::list`)** | 不支持（遍历 `O(n)`） | 已知迭代器位置 **`O(1)`** | `O(n)` | **极差**（每节点 +2 指针及堆头） | 极少使用；仅用于大对象频繁跨链剪切拼接 |
| **二叉堆 (`priority_queue`)** | 仅看堆顶 `O(1)` | 插入/弹出堆顶 `O(log n)` | 不支持通用查找 | **极佳**（底层为连续数组） | A* / Dijkstra 路径规划开放集最小代价调度 |
| **平衡红黑树 (`std::map`)** | 不支持 | `O(log n)` | 最坏严格 **`O(log n)`** | 较差（每节点 +3 指针及颜色位） | 需按时间戳范围截取的历史位姿插值表 |
| **哈希表 (`unordered_map`)** | 不支持 | 均摊 `O(1)`（扩容 `O(n)`） | 均摊 **`O(1)`**，最坏 `O(n)` | 中等（初始化须 `.reserve()`） | 启动期关节名称 `"hip_roll"` 到电机 ID 索引表 |

---

## 7. 具身综合实战：紧凑 IMU 帧环形滤波与安全指令分发微核

下面我们将本章所学全部串联，编写一段独立完整、零警告可编译运行的 C++20 具身底层微核程序：

1. 对比未优化结构体与按对齐降序排列的 `CompactImuFrame`，将单帧体积从 `32` 字节腰斩至 **`16` 字节**（一条 64B 缓存行刚好塞满 4 帧！）；
2. 手写零堆分配的 `ImuRingBuffer`，采用实时传感器专用的**满载自动覆盖最旧帧策略**，计算最近 4 帧 Z 轴重力加速度滑动均值；
3. 使用 `enum class DriveMode : std::uint8_t` 与 `std::variant` + `std::visit` 安全分发力矩闭环指令与足端失触急停事件。

```cpp
#include <array>
#include <cstddef>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <string_view>
#include <variant>

// 1. 内存对齐对比：随意穿插小字段 vs 按对齐要求从大到小紧凑排列
struct NaiveImuFrame {
    std::uint8_t sensor_id;     // 1B (+ 7B 填充)
    double timestamp_sec;       // 8B
    std::uint8_t status_bits;   // 1B (+ 3B 填充)
    float accel_z_mps2;         // 4B
    std::uint8_t crc8;          // 1B (+ 7B 尾部填充 -> 共 32B!)
};

struct CompactImuFrame {
    double timestamp_sec;       // 8B (offset 0)
    float accel_z_mps2;         // 4B (offset 8)
    std::uint8_t sensor_id;     // 1B (offset 12)
    std::uint8_t status_bits;   // 1B (offset 13)
    std::uint8_t crc8;          // 1B (offset 14, + 1B 尾部填充 -> 共 16B!)
};

// 2. 强作用域枚举：底层锁定为 1 字节无符号整数，可直接对应电机驱动器控制字
enum class DriveMode : std::uint8_t { Idle = 0, Position = 1, ClosedLoopTorque = 2, SafeDamping = 3 };

// 3. 类型安全多选一控制事件：彻底告别裸 union 的未定义行为风险
struct TorqueCommand { std::uint16_t joint_id; double target_tau_nm; DriveMode mode; };
struct EmergencyStop { std::uint8_t error_code; std::string_view reason; };
using ControlEvent = std::variant<TorqueCommand, EmergencyStop>;

// 4. 零堆分配定长环形缓冲区（专用于 1 kHz 传感器滑动窗口）
class ImuRingBuffer {
public:
    static constexpr std::size_t kCapacity = 4;

    // 推入最新采样：满载时自动推进 head_ 覆盖最老一帧，确保 1 kHz 生产者永不阻塞
    void push_latest(const CompactImuFrame& frame) {
        buffer_[tail_] = frame;
        tail_ = (tail_ + 1) % kCapacity;
        if (count_ < kCapacity) {
            ++count_;
        } else {
            head_ = (head_ + 1) % kCapacity;
        }
    }

    // 弹出滑窗内最早一帧：通过引用带出结果，空窗时安全返回 false
    bool pop_oldest(CompactImuFrame& out) {
        if (count_ == 0) { return false; }
        out = buffer_[head_];
        head_ = (head_ + 1) % kCapacity;
        --count_;
        return true;
    }

    // 连续内存顺序扫描：计算当前窗口内 Z 轴加速度均值
    double mean_accel_z() const {
        if (count_ == 0) { return 0.0; }
        double sum = 0.0;
        for (std::size_t i = 0; i < count_; ++i) {
            const std::size_t idx = (head_ + i) % kCapacity;
            sum += static_cast<double>(buffer_[idx].accel_z_mps2);
        }
        return sum / static_cast<double>(count_);
    }

    std::size_t size() const { return count_; }

private:
    std::array<CompactImuFrame, kCapacity> buffer_{};
    std::size_t head_{0}, tail_{0}, count_{0};
};

// 5. 函数对象访问器：若新增事件类型但漏写分支，std::visit 将在编译期直接报错拦截
struct EventDispatcher {
    void operator()(const TorqueCommand& cmd) const {
        std::cout << "[Dispatch] Joint #" << cmd.joint_id
                  << " | mode=" << static_cast<int>(cmd.mode)
                  << " | tau=" << std::fixed << std::setprecision(2)
                  << cmd.target_tau_nm << " N*m\n";
    }

    void operator()(const EmergencyStop& estop) const {
        std::cout << "[ESTOP] code=0x" << std::hex << std::uppercase
                  << static_cast<int>(estop.error_code) << std::dec
                  << " | reason=" << estop.reason << '\n';
    }
};

int main() {
    std::cout << "sizeof(NaiveImuFrame)   = " << sizeof(NaiveImuFrame) << " bytes\n";
    std::cout << "sizeof(CompactImuFrame) = " << sizeof(CompactImuFrame)
              << " bytes (align=" << alignof(CompactImuFrame) << ")\n";

    ImuRingBuffer imu_window;
    // 连续到达 5 帧 Z 轴采样：容量为 4，首帧 9.70f 将被第 5 帧 9.84f 无缝回绕覆盖
    const std::array<float, 5> z_samples{9.70f, 9.80f, 9.82f, 9.78f, 9.84f};
    for (std::size_t i = 0; i < z_samples.size(); ++i) {
        imu_window.push_latest(
            CompactImuFrame{0.001 * static_cast<double>(i), z_samples[i], 1, 0x01, 0xAA});
    }

    std::cout << std::fixed << std::setprecision(3)
              << "Window count=" << imu_window.size()
              << " | Filtered accel_z=" << imu_window.mean_accel_z() << " m/s^2\n";

    CompactImuFrame oldest{};
    if (imu_window.pop_oldest(oldest)) {
        std::cout << "Oldest timestamp in window = " << oldest.timestamp_sec << " s\n";
    }

    const ControlEvent ev1 = TorqueCommand{2, 14.50, DriveMode::ClosedLoopTorque};
    const ControlEvent ev2 = EmergencyStop{0xE1, "Foot contact lost"};
    std::visit(EventDispatcher{}, ev1);
    std::visit(EventDispatcher{}, ev2);
    return 0;
}
```

编译并运行上述程序，终端输出如下：

```text
sizeof(NaiveImuFrame)   = 32 bytes
sizeof(CompactImuFrame) = 16 bytes (align=8)
Window count=4 | Filtered accel_z=9.810 m/s^2
Oldest timestamp in window = 0.001 s
[Dispatch] Joint #2 | mode=2 | tau=14.50 N*m
[ESTOP] code=0xE1 | reason=Foot contact lost
```

---

## 8. 具身连接点：从本章通往机器人技术栈

- **手写底层结构 → 工业级标准容器与通用算法**：理解了数组、二叉堆、红黑树与哈希表的底层物理脾气后，进入下一章 [08 · 标准模板库（STL）：容器、迭代器与算法](./08-STL.md)，你将如虎添翼地驾驭 `std::vector`、`std::priority_queue` 与 `<algorithm>`，并一眼看穿所有迭代器失效陷阱。
- **特定类型 `ImuRingBuffer` → 任意类型泛型组件**：在 [11 · 模板与泛型](./11-Templates.md) 中，我们将把本章手写的环形队列升级为编译期参数化的 `RingBuffer<T, Capacity>`，复用于 IMU、关节编码器与力控传感器。
- **`std::variant` 运行期标签联合 → 现代 C++ 类型增强体系**：在现代分册 [03 · 运行期强化](../modern/03-Runtime-Enhancements.md) 与 [04 · 容器扩展](../modern/04-Containers.md) 中，你将进一步掌握 `std::variant`、`std::optional`、`std::any` 三剑客的完整生态。
- **结构体对齐、`alignas(64)` 与定长环形队列 → 无锁实时通信架构**：直接通往具身核心课 [实时控制与现代 C++20 工程实践](../../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 与 [ROS 2、DDS 通信中间件与控制框架](../../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 中的单生产者单消费者（SPSC）无锁环形队列与零拷贝共享内存消息。

---

## 9. 常见误区

- **误以为 `sizeof(struct)` 恒等于各字段 `sizeof` 之和**：忽略了成员自然对齐与结构体尾部补齐产生的填充字节（Padding），导致估算缓存容量或解析原始硬件字节流时严重错位。
- **用 `std::memcmp` 直接比较两个结构体是否相等**：填充字节中的未初始化栈垃圾会导致字段完全相同的两个对象比对失败；C++20 应使用 `bool operator==(const T&) const = default;`。
- **继续在新代码中写传统无作用域 `enum`**：不仅枚举名会泄漏污染外层命名空间，还会静默隐式转成 `int` 与无关整数混算；应一律改用 `enum class`。
- **用裸 `union` 写入成员 A 后直接读取成员 B**：这在 C++ 中属于典型未定义行为（UB）；表达“多选一”异构数据应首选 `std::variant` 配合 `std::get_if` 或 `std::visit`。
- **盲目迷信教科书“链表插入 `O(1)` 比数组快”**：忽视了现代 CPU 64 字节缓存行与硬件预取机制，导致高频循环陷入严重的指针追逐（Pointer Chasing）与堆分配抖动。

---

## 小结

- CPU 按自然对齐网格高效访存，编译器会在 `struct` 成员间与尾部插入填充字节；将成员按 `alignof` **从大到小**声明可显著压缩对象体积、提升单条缓存行装载密度。
- **`enum class`** 隔离了枚举作用域并阻断向整数的隐式转换，配合 `: std::uint8_t` 等底层类型声明可直接安全映射硬件状态字节。
- **`std::variant`** 为重叠复用的栈内存加上了编译期与运行期双重类型锁，通过 `std::holds_alternative`、`std::get_if`（零异常指针探测）或 `std::visit` 实现安全多态分发。
- 在多级缓存硬件体系下，**连续内存（`std::array` / `std::vector` / 数组环形缓冲区）**凭借极佳的空间局部性碾压指针离散的链表；选型时需综合权衡访问模式、缓存命中率与实时扩容延迟。

---

## 练习与参考答案

1. **在 64 位平台上（`alignof(double) == 8`、`alignof(int) == 4`、`alignof(char) == 1`），`struct A { char c1; double d; int i; char c2; };` 与重排后的 `struct B { double d; int i; char c1; char c2; };` 各自的 `sizeof` 是多少字节？**
   - **参考答案**：`sizeof(A)` 为 **`24` 字节**：`c1`(1B) 占偏移量 0，随后补 7B 填充使 `d`(8B) 对齐到偏移量 8~15；`i`(4B) 紧接在偏移量 16~19，`c2`(1B) 占偏移量 20；因整个结构体最大对齐要求为 `alignof(double) == 8`，尾部再补 3B（偏移量 21~23）凑够 `24` 字节。而按对齐降序重排后的 `sizeof(B)` 仅为 **`16` 字节**（0~7 为 `d`，8~11 为 `i`，12 为 `c1`，13 为 `c2`，14~15 仅补 2B 即凑够 16B），体积立减三分之一。
2. **为什么用 `std::uint8_t` 作为底层类型的 `enum class FaultCode : std::uint8_t { OverTemp = 1 };` 不能直接写 `if (code == 1)`？如果确实需要把 `code` 打印成十进制整数，应该怎么写？**
   - **参考答案**：`enum class` 严禁向整数类型发生隐式转换，因此 `code == 1` 会在编译期直接报错，从而防止将故障码与普通整数编号混为一谈。若需打印十进制数值，应显式使用 `static_cast<int>(code)`（注意转成 `int` 而非 `std::uint8_t`，避免 `std::cout` 将 `unsigned char` 当作不可见字符输出）。
3. **从 `std::variant<TorqueCommand, EmergencyStop> ev` 中尝试读取 `TorqueCommand` 时，为什么在实时控制代码中推荐使用 `std::get_if<TorqueCommand>(&ev)` 而不是裸 `union`？**
   - **参考答案**：裸 `union` 不记录当前活跃成员，若当前实际存放的是 `EmergencyStop` 却强行按 `TorqueCommand` 读取，将触发未定义行为（把错误码和字符串指针当成力矩浮点数下发给电机！）。而 `std::get_if<TorqueCommand>(&ev)` 会先安全核对内部类型标签：匹配则返回有效指针，不匹配则确定性地返回 `nullptr` 且不抛任何异常。
4. **某四足机器人需要在内存中维护最近 500 帧关节编码器采样以做毫秒级滑动滤波，在 `std::list` 与基于 `std::array` 的定长环形缓冲区之间应选哪个？请给出两个核心硬件理由。**
   - **参考答案**：应果断选择基于 `std::array` 的定长环形缓冲区。第一，**零动态堆分配**：环形缓冲区在启动时一次性就位，通过 `(idx + 1) % 500` 游标回绕实现严格 `O(1)` 更新，彻底消除了 `std::list` 每次新建/释放节点引起的实时延迟毛刺；第二，**极佳的 CPU 缓存局部性**：500 帧采样在物理内存中紧密相邻，顺序滤波扫描能高度命中 L1 Cache 与硬件步长预取器，避免链表指针追逐导致的大量 Cache Miss。

---

## 参考与来源

- [cppreference — Object alignment (`alignof`, `alignas`, Padding)](https://en.cppreference.com/w/cpp/language/object#Alignment)
- [cppreference — Enumeration declaration (`enum class`)](https://en.cppreference.com/w/cpp/language/enum)
- [cppreference — `std::variant` (C++17)](https://en.cppreference.com/w/cpp/utility/variant)
- [C++ Core Guidelines — Enum.3: Prefer class enums over "plain" enums](https://isocpp.github.io/CppCoreGuidelines/CppCoreGuidelines#Renum-class)
- [C++ Core Guidelines — C.181: Avoid "naked" unions; use `variant` instead](https://isocpp.github.io/CppCoreGuidelines/CppCoreGuidelines#Rc-union-naked)
