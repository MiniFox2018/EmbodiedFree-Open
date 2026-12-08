# 05 · 指针、引用与现代所有权

> **学习目标**：从零建立物理内存字节地址心智模型，彻底区分 `&` 与 `*` 在声明与表达式中的双重语义，严守 `nullptr`、悬空指针与“尾后一位置（One-Past-The-End）”指针算术边界；熟练掌握指针 `T*` 与引用 `T&` 的接口契约分工及顶层/底层 `const` 从右向左读法；认清栈与堆差异及裸 `new`/`delete` 四大工程惨案，建立以 `std::unique_ptr`、`std::shared_ptr`、`std::weak_ptr` 为核心的现代所有权阶梯，并用 C++20 `std::bit_cast` 规避严格别名未定义行为。

> **前置建议**：请先完成 [03 · 函数与参数传递](./03-Functions.md)（左值引用 `T&` 与 `const T&` 基础）与 [04 · 数组、连续视图与字符串](./04-Arrays-and-Strings.md)（连续内存排布与数组退化现象）。

---

## 1. 推开物理内存的大门：为什么脊髓级控制离不开地址？

### 1.1 把内存看作按字节编号的超长街道

不少从 Python 转学 C++ 的同学听到“指针（Pointer）”三个字会本能发怵，觉得它是某种深奥的玄学。其实只要把计算机主存（RAM）还原成一条**一维连续编号的信箱长街**，指针连五分钟都不用就能看透：

在现代计算机里，内存被均匀切分成无数个 **1 字节（8 比特）**的小格子，每个格子都有一个独一无二的十六进制门牌号——这就是**内存地址（Memory Address）**。当你在代码里写下 `double q_rad{1.57};` 时，因为一个 `double` 占 8 个字节，系统就在栈内存长街上划出连续 8 个相邻格子（例如从 `0x1000` 到 `0x1007`）把二进制数据放进去，并把**起始首字节的门牌号 `0x1000`** 当作变量 `q_rad` 的地址：

```text
内存字节长街（每个小格 1 字节，门牌号递增）：
  地址:   0x1000  0x1001  0x1002  0x1003  0x1004  0x1005  0x1006  0x1007
        +-------+-------+-------+-------+-------+-------+-------+-------+
  内容: |             double q_rad = 1.57（共占据连续 8 字节）           |
        +-------+-------+-------+-------+-------+-------+-------+-------+
            ^
            |  q_rad 的首字节地址就是 0x1000！
            |
  如果另拿一个 8 字节变量 p 专门把 "0x1000" 这个门牌号记下来：
        +---------------------------------------------------------------+
  指针: |  double* p = 0x1000  （“写着 q_rad 家门牌号的导航纸条”）       |
        +---------------------------------------------------------------+
```

**一句话定义指针：普通变量装的是“数据本身”，而指针变量装的是“另一个对象的内存门牌号”！**

### 1.2 跨语言心智跃迁：从 Python 幕后 `id()` 到 C++ 硬件直连

回想 [Python 基础与具身运行模型](../../python-core/01-Fundamentals.md)，我们曾调用内置函数 `id(obj)` 观察对象的唯一身份编号——在 CPython 解释器内部，那个 `id` 其实就是对象在堆内存中的真实地址！只不过 Python 作为“高层前额叶”，把地址严密包裹在解释器幕后，不允许你直接拿着地址算加减法。

而在扮演**“1 kHz 脊髓反射弧”**的 C++ 底层世界中，传感器网卡通过 DMA（直接内存访问）把一帧激光雷达点云直接刷进物理内存缓冲区、多进程通过共享内存零拷贝传递相机图像、控制器直接读写微控制器硬件状态寄存器——这一切都要求语言能精准说出**“去哪个地址读、往后跨几个字节取下一帧、这块内存归谁负责释放”**。这正是指针与现代所有权机制不可替代的价值。

---

## 2. 取地址 `&`、解引用 `*` 与空指针 `nullptr` 手把手精讲

### 2.1 破解初学者头号迷雾：双面符号 `&` 与 `*`

C++ 指针之所以让初学者眼花，90% 的原因不是概念难，而是 C++ 让 **`&` 和 `*` 这两个符号在不同位置兼职了两份完全不同的工作**！在写第一行代码前，请先对照下面这张认知消歧表把窗户纸彻底捅破：

| 符号 | 出现在**声明语句的类型旁**（造变量时） | 出现在**普通表达式的值前面**（用变量时） |
| :--- | :--- | :--- |
| **`&`** | **引用声明符**：`double& ref = q;`（给 `q` 起个绑定别名，第 03 章已学） | **取地址运算符（Address-of）**：`&q`（查出 `q` 在内存里的门牌号） |
| **`*`** | **指针声明符**：`double* ptr = &q;`（声明 `ptr` 是专门存门牌号的指针变量） | **解引用运算符（Dereference）**：`*ptr`（顺着 `ptr` 上写的门牌号找上门，读写目标对象本尊！） |

我们立刻用一段零门槛代码亲眼见证“查门牌号（`&`）”与“顺着门牌号上门改值（`*`）”的全过程：

```cpp
#include <iostream>

int main() {
    double torque_nm{12.5};

    // 1. 声明指针 ptr，并用取地址符 & 把 torque_nm 的门牌号存进去
    double* ptr{&torque_nm};

    std::cout << "torque_nm address = " << ptr << '\n';
    // 2. 解引用 *ptr：顺着地址读出目标房间里的数值（12.5）
    std::cout << "Read via *ptr     = " << *ptr << '\n';

    // 3. 对 *ptr 赋值：顺着地址直接推门进去修改 torque_nm 本尊！
    *ptr = 18.0;
    std::cout << "Updated torque_nm = " << torque_nm << '\n'; // 变成 18.0！
    return 0;
}
```

### 2.2 为什么所有指针都是 8 字节，却必须区分 `int*` 与 `double*`？

在任何 64 位操作系统（macOS arm64、Linux x86_64、Windows x64）上，无论你测试 `sizeof(char*)`、`sizeof(int*)` 还是 `sizeof(double*)`，结果**统统都是 `8` 字节（64 比特）**！道理非常直观：不管门牌号背后是一间 1 平米的小报亭（`char`）还是一栋 8 平米的别墅（`double`），印在信封上的街道门牌号本身长度是一样的。

既然大小都是 8 字节，为什么 C++ 不干脆发明一种万能的 `pointer` 类型，非要严格区分 `char*`、`int*` 和 `double*` 呢？因为编译器在两件事上绝对离不开目标类型 `T`：

1. **决定解引用 `*ptr` 时读取几字节、按什么编码解释**：看到 `int*`，CPU 去该地址读 4 字节按补码整数解释；看到 `double*`，CPU 去同一地址读 8 字节按 IEEE 754 浮点数解释。
2. **决定指针加减一步（`ptr + 1`）要跨多少字节**：第 3 节马上揭晓！

顺便认识一个超常用的语法糖——**箭头运算符 `->`**：当指针指向一个拥有成员函数或字段的对象（例如 `std::string`）时，如果每次都写 `(*s_ptr).size()`，圆括号配星号既繁琐又容易因为运算符优先级写错（漏括号写成 `*s_ptr.size()` 会编译报错，因为点号 `.` 优先级高于 `*`！）。于是 C++ 提供了直观的箭头写法 **`s_ptr->size()`**，它与 `(*s_ptr).size()` **100% 等价**：

```cpp
#include <iostream>
#include <string>

int main() {
    std::string joint_name{"fl_hip_joint"};
    const std::string* name_ptr{&joint_name};

    // name_ptr->size() 完全等价于 (*name_ptr).size()，读作“顺着指针调用目标的 size()”
    std::cout << "Length = " << name_ptr->size() << '\n';
    return 0;
}
```

### 2.3 空指针 `nullptr` 与三大致命失效指针

一张门牌号纸条，只有在“上面写着真实有效且尚未拆迁的房屋地址”时才能按图索骥。C++ 工程中必须严防死守**三类绝不可解引用的失效指针**：

#### 1. 未初始化的野指针（Wild Pointer）

局部裸指针如果不加 `{}` 初始化（如直接写 `double* p;`），它内部残留的是栈上随机比特垃圾。一旦执行 `*p`，程序就会随机射向未知内存地址，当场触发未定义行为（UB）。**铁律：声明裸指针时若暂无目标，必须初始化为空指针 `double* p{nullptr};`！**

为什么现代 C++（自 C++11 起）强制要求写关键字 **`nullptr`**（专属类型为 `std::nullptr_t`），而彻底淘汰旧时代的 `0` 和宏 `NULL`？因为在许多平台上 `NULL` 其实就是整数 `0`——如果代码里同时存在重载函数 `void set_target(int pos)` 和 `void set_target(int* ptr)`，调用 `set_target(0)` 会意外跑去调用整数版本而非指针版本！而 `nullptr` 天生只属于指针家族，绝不会与整数发生丝毫混淆。

#### 2. 空指针（Null Pointer）解引用

`nullptr` 的物理含义是“这张纸条明确留白，目前不指向任何对象”。在指针可能为空的场景下，**解引用前必须先做非空检查 `if (p != nullptr)`（或简写为 `if (p)`）**；对 `nullptr` 执行 `*p` 或 `p->...` 属于 UB，通常立即触发段错误（Segmentation Fault）停机。

#### 3. 悬空指针（Dangling Pointer）——连 `p != nullptr` 都防不住的隐形杀手！

这是初学者最大的认知盲区：**许多人误以为只要写了 `if (p != nullptr)`，解引用 `*p` 就绝对安全！** 请看下面这段致命反例的内存演变图：

```text
第 1 步：进入内层花括号块 { double temp_q = 0.8; p = &temp_q; }
  外层指针 p [ 0x7ffe08 ] -----> 内层栈变量 temp_q (地址 0x7ffe08, 值 0.8)

第 2 步：遇到右花括号 }，temp_q 生命周期结束，栈房间原地回收作废！
  外层指针 p [ 0x7ffe08 ] ----X  废墟 (0x7ffe08 已不属于任何合法对象！)
               ^^^^^^^^
  致命真相：temp_q 销毁时，没有任何人会自动去把外层的 p 擦成 nullptr！
  此时判断 (p != nullptr) 结果依然是 true，但解引用 *p 已是彻头彻尾的未定义行为（UB）！
```

牢记这条底层铁律：**`p != nullptr` 只能检验“纸条是不是空白的”，绝不能检验“纸条上的房子拆没拆”！** 绝不能把局部栈变量的地址传出它的作用域（正如第 03 章绝不能返回局部变量的引用一样）。

---

## 3. 指针算术与“尾后一位置（One-Past-The-End）”边界铁律

### 3.1 步长自动按 `sizeof(T)` 缩放

当一个指针指向**连续数组**（如 `std::array`、`std::vector` 或原生数组）内部的某个元素时，C++ 允许对指针执行整数加减（`p + k`、`p - k`、`++p`、`--p`）以及两指针相减（`p2 - p1`）。

这里最精妙的规则是：**`p + 1` 前进的不是 1 个字节，而是整整 1 个 `T` 元素的宽度（`sizeof(T)` 字节）！** 对 `const double* p` 执行 `p + 1`，底层硬件地址自动加上 $8$ 字节，精准跨到下一个相邻 `double` 元素的首字节：

```text
std::array<double, 3> buf{10.0, 20.0, 30.0}; （假设起始地址为 0x2000，每个 double 占 8B）

  0x2000          0x2008          0x2010          0x2018 (尾后哨兵位！)
  +---------------+---------------+---------------+
  |     10.0      |     20.0      |     30.0      |  (严禁读写的数组外边界)
  +---------------+---------------+---------------+
  ^               ^               ^               ^
  p (即 &buf[0])   p + 1           p + 2           p + 3 (end = buf.data() + 3)
```

同时，第 04 章熟悉的数组下标语法 `p[i]`，在编译器眼里其实就是指针算术 **`*(p + i)`**（从 `p` 向后跨 `i` 个元素并解引用）的等义简写；而指向同一数组的两个指针相减 `end - p`，返回的是有符号整数类型 **`std::ptrdiff_t`**，表示两者之间相隔的**元素个数**（上图中 `0x2018` 与 `0x2000` 相差 24 字节，但 `end - p` 算出来精准等于 `3` 个元素！）。

### 3.2 合法算术范围与“尾后哨兵”红线

为了支持左闭右开区间 `[begin, end)` 的简洁循环，C++ 标准为连续数组特批了一个特殊的合法地址——紧贴最后一个元素屁股后面的**“尾后一位置（One-Past-The-End，即 `arr + N`）”**，但立下了三条严苛军规：

1. **尾后指针 `end = arr + N` 可以合法计算出地址、用于判等比较（`it != end`）和做差（`end - begin`），但绝对禁止解引用 `*end`！**（那里没有你的元素，解引用即 UB。）
2. **绝不允许越过尾后位或退到首元素之前**：哪怕你根本没有写 `*` 解引用，仅仅算出 `arr + N + 1` 或 `arr - 1` 这个越界地址本身，在标准中就已经构成未定义行为！
3. **禁止对不指向同一连续数组对象的两个无关指针做减法或 `<` / `>` 大小比较**。

```cpp
#include <array>
#include <cstddef>
#include <iostream>

int main() {
    const std::array<double, 4> wheel_vel{1.2, 1.3, 1.2, 1.3};

    const double* const begin = wheel_vel.data();              // 指向首元素 [0]
    const double* const end   = begin + wheel_vel.size();      // 合法尾后哨兵位 (+4)
    const std::ptrdiff_t count = end - begin;                  // 相隔元素数 = 4

    double sum{0.0};
    for (const double* it = begin; it != end; ++it) {          // 标准左闭右开遍历
        sum += *it;
    }
    std::cout << "Count=" << count << ", Mean=" << (sum / 4.0) << '\n';
    return 0;
}
```

看懂上面这个 `for (const double* it = begin; it != end; ++it)` 循环，你就提前参透了第 08 章整个 C++ 标准模板库（STL）迭代器设计的物理灵魂！

---

## 4. 指针 `T*` vs 引用 `T&` 全维对比与 `const` 从右向左读法

### 4.1 指针与引用的工程契约分水岭

在底层汇编指令里，引用（`T&`）通常也是靠传递地址实现的；但在 C++ 语言契约上，指针和引用分工极为分明——**千万不要因为学了指针就把函数形参全改回裸指针**！请对照下表掌握选型准则：

| 对比维度 | 左值引用 `T&` / `const T&` | 裸指针 `T*` / `const T*` |
| :--- | :--- | :--- |
| **声明时必须初始化吗？** | **必须**，出生即须绑定到有效对象 | 语法不强制，但工程铁律必须初始化（如 `{nullptr}`） |
| **允许表示“空/缺失”吗？** | **不允许**（不存在合法的空引用） | **允许**（`nullptr` 明确表达“当前无对象/传感器未插接”） |
| **中途能改绑到别的对象吗？** | **绝不能**（后续写 `r = b;` 是在改原对象的值！） | **可以**（写 `p = &b;` 让纸条改记 `b` 的门牌号） |
| **支持步进算术与多级间接？** | 不支持算术，无“引用的引用” | 支持 `p + k` 步进，支持 `T**` 多级指针 |
| **现代函数接口语义契约** | **“入参必定存在，且函数不接管所有权”**（首选！） | **“入参可能为空（可选），且函数只借用观察、绝不负责释放”** |

我们把“必填引用”与“可空指针”放在同一个机器人关节清零场景里并排对比，调用点的语义差异一目了然：

```cpp
#include <iostream>

// 引用形参：契约声明“关节变量必定存在”，内部无需写 nullptr 检查，直接安全清零
void zero_required_joint(double& q_rad) {
    q_rad = 0.0;
}

// 裸指针形参：契约声明“外接夹爪可能并未安装（允许传入 nullptr）”，必须先判空！
void zero_optional_gripper(double* gripper_rad) {
    if (gripper_rad != nullptr) {
        *gripper_rad = 0.0;
    }
}

int main() {
    double elbow_rad{1.25};
    zero_required_joint(elbow_rad);       // 直接传变量名，干净利落
    zero_optional_gripper(&elbow_rad);    // 已安装：显式用 & 传入地址
    zero_optional_gripper(nullptr);       // 未安装：显式传入 nullptr，平稳跳过！
    std::cout << "elbow_rad = " << elbow_rad << '\n';
    return 0;
}
```

### 4.2 一招破解顶层与底层 `const`：**从右向左读声明**

当 `const` 和星号 `*` 组合在一起时，`const double* p` 和 `double* const p` 到底谁不准改值、谁不准改指向？死记硬背最容易记反，学会 **“以 `*` 为分界线、从右向左念英文/中文语法”** 一辈子都不会错：

1. **底层 `const`（Low-level `const`，`const` 在 `*` 左边）**：`const double* p = &x;`（等价于 `double const* p`）
   - 从右向左读：`p` 是一个指针（`*`），指向一个不可变的 `double const`。
   - 效果：**不能通过 `*p = 2.0` 修改所指数值**（只读观察窗口），但 **`p = &y` 可以随时改指别的变量**！
2. **顶层 `const`（Top-level `const`，`const` 在 `*` 右边）**：`double* const p = &x;`
   - 从右向左读：`p` 本身是一个常量（`const`）指针（`*`），指向一个可变的 `double`。
   - 效果：**`p` 这张纸条焊死了不能改指别处**（`p = &y` 编译报错），但**可以通过 `*p = 2.0` 修改所指变量的值**！
3. **双重锁定**：`const double* const p = &x;`
   - 从右向左读：`p` 是常量指针，指向常量 `double`——**既不能改指向，也不能通过 `p` 改值**。

```cpp
int main() {
    double q1{0.5}, q2{1.2};

    const double* p_read_only{&q1};      // 左定值（底层 const）：只读观察指针
    p_read_only = &q2;                   // 合法：可以换观察目标
    // *p_read_only = 0.0;               // 编译错误：禁止通过只读指针改值！

    double* const p_fixed_target{&q1};   // 右定向（顶层 const）：焊死指向的指针
    *p_fixed_target = 0.9;               // 合法：可以修改目标 q1 的值
    // p_fixed_target = &q2;             // 编译错误：禁止更改指针指向！
    return (q1 > 0.0 && *p_read_only > 0.0) ? 0 : 1;
}
```

---

## 5. 栈 vs 堆动态存储期，以及裸 `new` / `delete` 的四大惨案

### 5.1 栈（Stack）与堆（Heap）的物理分工

到目前为止我们声明的局部变量都住在**调用栈（Stack，自动存储期）**上；而当我们需要“在函数内部创建一个对象，让它在函数退出后依然存活”，或者“分配几兆字节的大型点云地图”时，就必须动用**堆内存（Heap / Free Store，动态存储期）**：

```text
进程虚拟地址空间核心两区对比：
  +-------------------------------------------------------------------+
  | 栈区（Stack，自动存储期）                                           |
  |  - 分配/释放仅需 CPU 栈顶指针寄存器加减一条指令，耗时 ~1 纳秒！        |
  |  - 严格后进先出（LIFO），离开花括号 {} 自动销毁，零泄漏风险            |
  |  - 空间狭小（通常每线程仅 1 MB ~ 8 MB），超大数组会直接爆栈崩溃       |
  +-------------------------------------------------------------------+
  | 堆区（Heap，动态存储期）                                            |
  |  - 容量巨大（可达数 GB 乃至数十 GB），寿命完全不受函数作用域限制        |
  |  - 分配需查空闲链表甚至向 OS 申请页，耗时不确定（禁止放进 1 kHz 热环！）|
  |  - 若不妥善归还，内存将永久滞留直至进程结束（内存泄漏 Memory Leak）    |
  +-------------------------------------------------------------------+
```

### 5.2 认识传统裸 `new` / `delete` 与它的四大工程惨案

在早期 C++ 中，程序员手动用 `new` 在堆上造对象（返回裸指针），用完再手动调 `delete` 销毁（如 `int* p = new int{42}; delete p;`；数组则是 `double* arr = new double[10]{}; delete[] arr;`）。

你在阅读历史遗留代码时必须认得它们，但在自己编写现代 C++ 业务代码时，**请彻底告别手写裸 `new` 和 `delete`**！因为过去三十年工业界无数血泪教训证明，靠人脑手工配对释放必然酿成以下**四大惨案**：

1. **提前返回或分支遗漏导致慢性内存泄漏**：在 `new` 和末尾的 `delete` 之间，只要后续维护的同事加了一句 `if (!sensor_ok) return;`（或第 09 章某处抛出异常），程序就会直接跳过 `delete`！一台巡检机器人每秒泄漏 4 KB，跑满一晚就会耗尽工控机内存当场死机。
2. **配对错乱（Mismatched Free）触发 UB**：用 `new double[100]` 申请了数组，释放时却少写了方括号写成 `delete arr;`（正确应为 `delete[] arr;`），直接破坏堆分配器头部账本，属于未定义行为。
3. **双重释放（Double Free）炸毁进程**：两个裸指针 `p1`、`p2` 指向同一块堆内存，模块 A 执行了 `delete p1;`，模块 B 不知情又执行了一次 `delete p2;`，操作系统堆管理器检测到重复归还立即强制中止整个机器人控制进程。
4. **函数签名所有权黑盒**：看到一个旧函数 `LidarScan* read_lidar();`，调用者彻底抓瞎——*“返回的这个指针，到底是驱动内部缓存借我看一眼（绝不能 `delete`），还是专门为我 `new` 出来的（不 `delete` 就泄漏）？”*

---

## 6. 现代 C++ 智能指针所有权阶梯与严格别名规则

### 6.1 用类型系统宣告主权：`<memory>` 智能指针三剑客

现代 C++ 给出了根治四大惨案的终极方案：**把裸指针锁进一个栈上自动管理壳（智能指针）里——当这个智能指针离开花括号作用域时，它的析构机制会自动、确定、分毫不差地释放底层堆内存！**（其完整底层原理即第 13 章将深入剖析的 RAII 机制，进阶细节见 [modern/05 · 智能指针与内存管理](../modern/05-Smart-Pointers-and-Memory.md)。）

引入 `#include <memory>` 后，按所有权归属清晰分为四级阶梯：

#### 1. `std::unique_ptr<T>`（独占所有权——90% 动态对象默认首选！）

`std::unique_ptr<T>` 的铁律是：**同一时刻全世界只能有一个 `unique_ptr` 拥有这块堆内存！**

- **安全创建**：一律使用工厂函数 **`std::make_unique<T>(构造参数...)`**，全程不见一个 `new` 字；
- **零额外开销**：大小与裸指针完全一样（8 字节），无任何引用计数负担，离开 `{}` 瞬间确定释放；
- **编译期根除双重释放**：它**严禁拷贝**（写 `auto p2 = p1;` 直接编译报错！）；若确实要把所有权正式移交给下游模块，必须引入 `#include <utility>` 显式调用 **`std::move(p1)`**——移交瞬间 `p2` 接管堆对象，而原 `p1` 自动归零变为 `nullptr`；
- **借出观察权**：调用 `p1.get()` 可取出底层裸指针借给不接管所有权的普通函数观察；调用 `p1.reset()` 可提前主动销毁对象。

```text
std::unique_ptr 独占所有权转移（std::move）内存示意：
  移交前： owner_a [ 0x9000 ] ----------> 堆上激光雷达帧对象 (地址 0x9000)
          owner_b [ nullptr ]

  执行 owner_b = std::move(owner_a); 瞬间：
          owner_a [ nullptr ]  (自动清空，绝无双重释放风险！)
          owner_b [ 0x9000 ] ----------> 堆上激光雷达帧对象 (地址 0x9000)
```

我们用一段短小精悍的代码亲手走一遍 `make_unique` 创建、`.get()` 借出观察与 `std::move` 移交主权的全流程：

```cpp
#include <iostream>
#include <memory>
#include <string>
#include <utility>

void print_tag_if_any(const std::string* obs) {
    if (obs != nullptr) {
        std::cout << "Observed tag = " << *obs << '\n';
    }
}

int main() {
    // 1. 在堆上安全创建字符串并由 u1 独占持有
    std::unique_ptr<std::string> u1 = std::make_unique<std::string>("lidar_front");
    print_tag_if_any(u1.get()); // .get() 仅借出裸地址观察，u1 依然握有所有权

    // 2. 显式通过 std::move 将独占所有权移交给 u2
    std::unique_ptr<std::string> u2 = std::move(u1);
    std::cout << "After move, u1 is null? " << (u1 == nullptr)
              << ", u2 length = " << u2->size() << '\n';
    return 0; // u2 离开 main 作用域，堆内存自动确定释放！
}
```

#### 2. `std::shared_ptr<T>`（共享所有权——仅在多模块真实共管寿命时使用）

当一块大型地图配置同时被“全局规划线程”和“可视化日志线程”异步持有，谁先结束完全不确定时，使用 **`std::make_shared<T>(...)`** 创建 `std::shared_ptr<T>`。它在堆上维护一个原子**强引用计数器**：每多拷贝一份 `shared_ptr` 计数 `+1`，每销毁一份计数 `-1`，**直到最后一个强引用归零的那一刻才真正释放对象**。注意：原子增减计数有微小的多核同步开销，切勿无脑把所有指针都写成 `shared_ptr`。

#### 3. `std::weak_ptr<T>`（不续命的弱观察者——专破循环引用死锁）

如果父节点里存着子节点的 `shared_ptr`，子节点里又存着父节点的 `shared_ptr`，两者的强引用计数永远降不到 `0`，就会发生永不释放的循环引用泄漏！把其中一方（通常是“子指父”或缓存观察方）改为 **`std::weak_ptr<T>`**：它只旁观、**不增加强引用计数**；需要读取时必须调用 **`.lock()`** 尝试升级为临时 `shared_ptr`——若目标还活着就安全使用，若目标已销毁则返回空指针：

```cpp
#include <iostream>
#include <memory>

int main() {
    std::weak_ptr<double> observer;
    {
        auto shared_map = std::make_shared<double>(99.5);
        observer = shared_map; // 弱观察：强引用计数仍为 1
        if (std::shared_ptr<double> locked = observer.lock()) {
            std::cout << "Alive value = " << *locked << '\n';
        }
    } // shared_map 离开作用域，强计数归 0，堆对象立即销毁！

    if (observer.lock() == nullptr) {
        std::cout << "Target safely expired, no dangling dereference!\n";
    }
    return 0;
}
```

#### 4. 现代所有权与借用契约四级速查表

| 指针/引用形态 | 是否拥有寿命 | 能否为空 | 运行期额外开销 | 具身系统标准角色定位 |
| :--- | :--- | :--- | :--- | :--- |
| `std::unique_ptr<T>` | **独占拥有** | 可空 | **零额外开销**（等同裸指针） | 传感器驱动实例、大帧点云消息移交默认首选 |
| `std::shared_ptr<T>` | **共享拥有** | 可空 | 控制块 + 原子引用计数加减 | 跨异步线程共同持有且结束次序未知的全局配置/地图 |
| `std::weak_ptr<T>` | 不拥有（弱观察） | 可失效 | 需调 `.lock()` 升级检查 | 缓存索引、打破父子节点 `shared_ptr` 强引用死锁环 |
| `T&` / `T*`（现代接口） | **绝不拥有** | `T&` 非空；`T*` 可空 | **零额外开销** | 1 kHz 高频控制内环零成本借用观察（**严禁对其 `delete`**） |

### 6.2 严格别名规则（Strict Aliasing）与 C++20 `std::bit_cast`

在机器人硬件通信中，电机驱动器常通过 CAN 总线发来 4 个字节拼成的无符号整数 `std::uint32_t raw = 0x3FC00000u;`，协议手册告诉你：“这 32 个比特按 IEEE 754 `float` 标准解释就是角速度 $+1.5\,\text{rad/s}$”。

许多写过旧式单片机 C 代码的人会随手写出下面这行惊天雷区代码：
`float bad = *reinterpret_cast<float*>(&raw);` —— **当场触发严重未定义行为（UB）！**

原因在于 C++ 编译器开启 `-O2` / `-O3` 高性能指令重排的基石——**严格别名规则（Strict Aliasing Rule）**：标准规定，除了 `char*`、`unsigned char*` 和 `std::byte*` 允许合法逐字节审视任意对象的存储表示之外，**绝对禁止通过无关类型 `U*` 的指针去解引用读写一个真实类型为 `T` 的对象**！编译器会理所当然地假设 `float*` 和 `uint32_t*` 绝不可能指向同一块内存，从而颠倒读写顺序产出极其诡异的乱码。

现代 C++20 给出了既 100% 合规、又在汇编层零开销（直接编译成一条寄存器传送指令）的优雅正解——引入 `#include <bit>` 使用 **`std::bit_cast<目标类型>(源变量)`**（C++20 之前则使用 `std::memcpy`，深入底层细节见 [modern/09 · 底层与精细特性](../modern/09-Minor-Low-Level-Features.md)）：

```cpp
#include <bit>
#include <cstdint>
#include <iostream>

int main() {
    constexpr std::uint32_t raw_bits = 0x3FC00000u; // IEEE 754 binary32 的 +1.5f
    // 编译期自动静态校验两者同为 4 字节且平凡可拷贝，合规零开销重解释比特！
    const float omega_rads = std::bit_cast<float>(raw_bits);
    std::cout << "Decoded float = " << omega_rads << " rad/s\n";
    return 0;
}
```

---

## 7. 具身综合实战微核：传感器独占托管、`bit_cast` 解码与 1 kHz 观察指针控环

现在我们把本章全部核心武器融会贯通，构建一段真实具身机器人硬件管理层的标准架构微核！

在四足机器人或人形机器人的控制系统（如 `ros2_control` 硬件层）中，**外层系统管理器**在启动时用 `std::unique_ptr` **独占持有**各路 IMU 传感器驱动状态；而在每秒跑 1000 次的**实时阻尼控制函数**里，绝不传递 `shared_ptr` 去反复做原子引用计数加减，而是通过 `.get()` 传入**只读裸观察指针 `const ImuChannel*`**（因为备用冗余 IMU 可能并未插接，对应指针合法为 `nullptr`，恰好利用裸指针表达“可选非拥有借用”！）。我们先用一个三字段纯数据结构体 `struct ImuChannel` 打包单路传感器读数（下一章将正式展开类的完整封装）：

```cpp
#include <array>
#include <bit>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <memory>
#include <utility>

// 纯数据聚合包（第 06 章将深入类与不变量）：记录单路 IMU 传感器的实时状态
struct ImuChannel {
    int bus_id;
    float gyro_z_rads;
    bool healthy;
};

// 1 kHz 控制内环：通过只读裸观察指针借用传感器（允许备用传感器为 nullptr）
double compute_yaw_damping_nm(const ImuChannel* primary_obs,
                              const ImuChannel* backup_obs,
                              double kd_gain) {
    if (primary_obs != nullptr && primary_obs->healthy) {
        return -kd_gain * static_cast<double>(primary_obs->gyro_z_rads);
    }
    if (backup_obs != nullptr && backup_obs->healthy) {
        return -kd_gain * static_cast<double>(backup_obs->gyro_z_rads);
    }
    return 0.0; // 双路均缺失或离线时输出安全零力矩
}

int main() {
    // 1. 使用 C++20 std::bit_cast 合规解码 CAN 总线 32 位 IEEE 754 原始字节
    constexpr std::uint32_t raw_can_payload = 0x3FC00000u; // 对应 +1.50f rad/s
    const float decoded_omega = std::bit_cast<float>(raw_can_payload);

    // 2. 硬件管理器通过 std::unique_ptr 独占持有主 IMU 实例；备用 IMU 未插接（为空）
    std::unique_ptr<ImuChannel> primary_owner =
        std::make_unique<ImuChannel>(ImuChannel{1, decoded_omega, true});
    std::unique_ptr<ImuChannel> backup_owner{nullptr};

    // 3. 通过 .get() 向高频控制环借出非拥有裸观察指针（零引用计数开销）
    const double torque_step1 =
        compute_yaw_damping_nm(primary_owner.get(), backup_owner.get(), 4.0);
    const double torque_fallback =
        compute_yaw_damping_nm(nullptr, backup_owner.get(), 4.0);

    // 4. 指针算术与合法“尾后一位置（one-past-the-end）”区间遍历力矩缓存
    const std::array<double, 3> history_nm{torque_step1, -2.0, torque_fallback};
    const double* const begin = history_nm.data();
    const double* const end = begin + history_nm.size(); // 仅作终止哨兵，绝不解引用
    double sum_nm{0.0};
    for (const double* it = begin; it != end; ++it) {
        sum_nm += *it;
    }

    // 5. 显式移动移交独占所有权给停机归档模块，原 owner 自动置为 nullptr
    std::unique_ptr<ImuChannel> archived_imu = std::move(primary_owner);

    std::cout << std::fixed << std::setprecision(2) << std::boolalpha;
    std::cout << "Decoded_gyro=" << decoded_omega
              << " rad/s | Torque_active=" << torque_step1
              << " N*m, Torque_fallback=" << torque_fallback << " N*m\n";
    std::cout << "Span_count=" << (end - begin)
              << ", Sum_torque=" << sum_nm
              << " N*m | Old_owner_null=" << (primary_owner == nullptr)
              << ", Archived_bus=" << archived_imu->bus_id << '\n';
    return 0;
}
```

使用 `clang++ -std=c++20 -Wall -Wextra -Wpedantic` 编译并运行，终端输出如下：

```text
Decoded_gyro=1.50 rad/s | Torque_active=-6.00 N*m, Torque_fallback=0.00 N*m
Span_count=3, Sum_torque=-8.00 N*m | Old_owner_null=true, Archived_bus=1
```

---

## 8. 具身连接点：从本章通往机器人技术栈

掌握了指针、引用与现代所有权，你就拿到了通往系统级 C++ 与真机驱动架构的钥匙：

- **从数据聚合包到面向对象硬件抽象层（HAL）**：刚刚我们用 `std::unique_ptr<ImuChannel>` 托管了单个结构体——进入下一章 [06 · 类、继承与运行时多态](./06-OOP.md)，你将看到 `std::unique_ptr<ActuatorInterface>` 如何指向纯虚基类，实现仿真电机与真实总线电机的无缝多态切换！
- **从使用智能指针到亲手构建 RAII 与移动语义**：在 [13 · 内存管理与 RAII](./13-Memory-Management.md) 与 [modern/05 · 智能指针与内存管理](../modern/05-Smart-Pointers-and-Memory.md) 中，你将深入剖析 `unique_ptr` 背后的移动构造函数与自定义硬件释放器（Custom Deleter）。
- **零拷贝点云移交与实时控制内存模型**：在 [ROS 2 架构、DDS 通信与 ros2_control](../../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 中，ROS 2 同进程节点间传递百万点激光雷达消息而不产生内存拷贝的核心武器，正是直接发布并移交 `std::unique_ptr<PointCloud2>` 所有权！同时栈/堆分配性能边界直接对应 [计算机体系结构与操作系统](../../cs-foundations/02-计算机体系结构与操作系统.md) 的虚拟内存管理原理。

---

## 9. 常见误区

- **误以为 `if (p != nullptr)` 能识别一切坏指针**：`nullptr` 检查只能排除显式置空的指针，对于未初始化的野指针以及目标栈变量已离开作用域、或目标 `unique_ptr` 已 `.reset()` 销毁的**悬空指针**，`p != nullptr` 依然为 `true`，解引用照样触发致命 UB！
- **混淆声明与表达式中的 `*` 和 `&`**：记住类型后面的 `T*` / `T&` 是在规定变量身份（指针/引用），而表达式前面的 `*p` / `&x` 是在执行动作（上门解引用/查询门牌号）。
- **把 `const int* p` 当成“指针不能改指别处”**：按从右向左读法，`const` 在 `*` 左侧修饰的是目标 `int`（底层 `const`），意思是不能通过 `*p` 改值，但 `p` 本身可以自由改指其他地址；`int* const p` 才是焊死指向的顶层 `const`。
- **对尾后指针 `arr + N` 解引用，或先越界算到 `arr + N + 1` 再减回来**：尾后位仅允许比较和相减；任何超出 `[arr, arr + N]` 的指针加减本身即属 UB。
- **拿到 `.get()` 借出的裸观察指针后对其执行 `delete`**：`.get()` 仅借出观察地址而未转移所有权，若外部对其 `delete`，等原 `unique_ptr` 离开作用域再次释放时就会引爆 Double Free 崩溃！
- **用 `*reinterpret_cast<float*>(&u32)` 解析通信协议字节**：直接违反严格别名规则（Strict Aliasing），在开启编译器优化后极易产生乱码，务必改用 C++20 `std::bit_cast<float>(u32)` 或 `std::memcpy`。

---

## 小结

- 指针是存放内存地址的变量：用 `&obj` 获取地址，用 `*ptr` 解引用读写目标，用 `ptr->member` 访问复合对象成员；空指针一律写作 **`nullptr`**，局部裸指针必须显式初始化。
- 指针算术步长自动按 `sizeof(T)` 缩放，且严格限制在同一连续数组的 `[begin, end]`（含尾后一位置哨兵 `end`）内进行；`end` 仅可比较与做差，绝不可解引用。
- 严守现代接口契约：**“必填且不接管”用引用 `T&` / `const T&`**；**“可空可选且不接管”用裸观察指针 `T*` / `const T*`**；按从右向左读法清晰区分 `const T*`（左定值）与 `T* const`（右定向）。
- 彻底摒弃裸 `new`/`delete`：**独占动态资源首选零额外开销的 `std::unique_ptr`（配合 `std::make_unique` 与 `std::move`）**，多方共享寿命用 `std::shared_ptr`，破除循环引用用 `std::weak_ptr::lock()`；底层字节重解释遵守严格别名规则，优先采用 `std::bit_cast`。

---

## 练习与参考答案

1. **对于 `std::array<double, 4> q{0.1, 0.2, 0.3, 0.4};`，令 `const double* end = q.data() + 4;`。请问 `end - q.data()` 的值是多少（8 字节机器上为何不是 32）？对 `end` 允许做哪些操作、严禁做哪些操作？**
   - **参考答案**：`end - q.data()` 的值是 `4`（类型为 `std::ptrdiff_t`），因为指针相减自动按 `sizeof(double)`（8 字节）折算为相隔的元素个数而非字节差。`end` 作为合法尾后一位置指针，允许与指向同一数组的指针判等/比较（如 `it != end`）及相减，但**严禁解引用 `*end`，也严禁继续向后加到 `q.data() + 5`**。
2. **已有 `int a = 10, b = 20; const int* p1 = &a; int* const p2 = &a;`，请判断以下四条语句哪些合法、哪些编译报错：`*p1 = 30;`、`p1 = &b;`、`*p2 = 30;`、`p2 = &b;`。**
   - **参考答案**：从右向左读声明，`p1` 是指向 `const int` 的可变指针（底层 `const`），因此 `p1 = &b;` 合法，而 `*p1 = 30;` 编译报错；`p2` 是指向可变 `int` 的常量指针（顶层 `const`），因此 `*p2 = 30;` 合法，而 `p2 = &b;` 编译报错。
3. **为什么将 `auto u1 = std::make_unique<int>(5);` 直接赋值给 `auto u2 = u1;` 会编译失败？若要把独占所有权正式转交给 `u2` 应怎么写，转交后还能解引用 `*u1` 吗？**
   - **参考答案**：`std::unique_ptr` 代表独占所有权，为了在编译期彻底杜绝两个智能指针同时析构同一块堆内存（Double Free），它的拷贝操作被显式禁止。正式移交所有权必须写 `auto u2 = std::move(u1);`；移交完成后 `u1` 自动变为空指针 `nullptr`，绝对不能再解引用 `*u1`！
4. **在嵌入式 CAN 报文解析中，收到 `std::uint32_t raw = 0x40000000u;`，为什么写 `float v = *reinterpret_cast<float*>(&raw);` 在 `-O2` 优化下非常危险？请写出 C++20 标准零开销替代方案。**
   - **参考答案**：通过 `float*` 强转指针去解引用读取真实类型为 `std::uint32_t` 的内存直接违反 C++ **严格别名规则（Strict Aliasing）**，属于未定义行为，优化器可能重排读写指令导致读出脏值。C++20 标准替代方案是引入 `<bit>` 并调用 `float v = std::bit_cast<float>(raw);`。

---

## 参考与来源

- [cppreference — Pointer declarations & Pointer arithmetic](https://en.cppreference.com/w/cpp/language/pointer)
- [cppreference — Reference declarations](https://en.cppreference.com/w/cpp/language/reference)
- [cppreference — `std::unique_ptr`](https://en.cppreference.com/w/cpp/memory/unique_ptr)
- [cppreference — `std::shared_ptr` & `std::weak_ptr`](https://en.cppreference.com/w/cpp/memory/shared_ptr)
- [cppreference — `std::bit_cast` (C++20)](https://en.cppreference.com/w/cpp/numeric/bit_cast)
- [C++ Core Guidelines — R: Resource Management](https://isocpp.github.io/CppCoreGuidelines/CppCoreGuidelines#r-resource-management)
