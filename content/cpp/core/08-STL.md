# 08 · 标准模板库（STL）：容器、迭代器与算法

> **学习目标**：从零掌握 STL“容器 + 迭代器 + 算法 + 函数对象”正交架构与 `[first, last)` 半开区间规则；精通序列容器（`vector`/`deque`/`list`）、有序红黑树容器（`map`/`set`）、无序哈希容器（`unordered_map`/`unordered_set`）与容器适配器（`stack`/`queue`/`priority_queue` 最小堆定制）；熟记边遍历边增删的迭代器失效规则，并熟练运用 Lambda 表达式与 `<algorithm>` 核心算法（`sort`、`find_if`、`transform`、`clamp`、`erase_if` 与 `accumulate`）。

> **前置建议**：建议先完成 [04 · 数组与字符串](./04-Arrays-and-Strings.md)、[05 · 指针与引用](./05-Pointers.md) 与 [07 · 复合类型、内存对齐与核心数据结构](./07-Advanced-Data-Structures.md)；可对照 [Python 内置数据结构与常用容器](../../python-core/04-Data-Structures.md) 体会动态容器与编译期零开销泛型的设计差异。

---

## 1. STL 正交设计哲学：为什么“容器 + 迭代器 + 算法”能以一当百？

### 1.1 从 $M \times N$ 爆炸到 $M + N$ 解耦

在 Python 中，排序常写成列表自带的方法 `scores.sort()`。但如果一门语言拥有 $M=10$ 种容器（动态数组、双端队列、链表、红黑树……）和 $N=80$ 种常用算法（排序、查找、去重、变换、限幅……），若把每种算法都塞进每个容器里重写一遍成员函数，标准库就要维护 $10 \times 80 = 800$ 份高度雷同的代码！

C++ 标准模板库（Standard Template Library, **STL**）之父 Alexander Stepanov 给出了软件工程史上最优雅的解耦方案——通过一层统一的**迭代器（Iterator）**充当桥梁，将四大支柱正交分离：

1. **容器（Containers）**：只管“数据在内存里怎么存”（如连续的 `std::vector`、红黑树 `std::map`）。
2. **迭代器（Iterators）**：扮演“统一的智能游标”，对外暴露和第 05 章指针几乎一模一样的移动（`++it`）与取值（`*it`）接口，屏蔽底层是连续数组还是树节点的差异。
3. **算法（Algorithms）**：如 `std::sort`、`std::find_if`，完全不知道自己操作的是什么容器，只管在两个迭代器圈定的区间上高速奔跑。
4. **函数对象与 Lambda（Functors / Lambdas）**：把“按什么规则比大小、按什么公式变换”作为可插拔零件传给算法，且编译器能将其完全内联，实现**零虚函数开销**。

凭借这套正交设计，$M$ 种容器与 $N$ 种算法只需编写 $M + N$ 份代码即可自由组合！

### 1.2 手把手认识迭代器与左闭右开半开区间 `[first, last)`

初学者第一次看到 `v.begin()` 和 `v.end()` 时，最容易犯的致命错误就是误以为 `v.end()` 指向“最后一个元素”。请立刻在脑海中刻下这张**尾后哨兵（Past-the-End）内存图**：

```text
std::vector<int> v{10, 20, 30, 40};
         +----+----+----+----+ - - - - - +
内存槽位: | 10 | 20 | 30 | 40 | (禁止读写!)|
         +----+----+----+----+ - - - - - +
           ^                   ^
        v.begin()           v.end()  <-- 指向最后一个元素“再往后一格”的尾后边界！
```

所有 STL 容器与算法一律采用**左闭右开区间 `[first, last)`**（包含起点 `first`，**绝不包含终点 `last`**）：

- **如何用迭代器遍历？** 语法与指针如出一辙——`auto it = v.begin()` 拿到起点，`it != v.end()` 判断是否到头，`*it` 解引用读写当前元素，`++it` 前进一格（注：尽量写前置递增 `++it` 而非 `it++`，避免产生无谓的旧迭代器临时副本）。
- **为什么这样设计？** 三大数学美感：① 当容器为空时，`v.begin() == v.end()` 天然成立，无需特殊处理空指针；② 元素个数恒等于 `last - first`；③ 查找算法若没找到目标，直接返回 `last`（即 `end()`）即可明确表示“查无此人”！
- **绝对红线**：`end()` 仅用于相等比较（`it == v.end()`）或充当区间右界，**对 `v.end()` 执行 `*v.end()` 解引用属于严重未定义行为（UB），会立刻读脏内存或令程序崩溃！**

此外，不同容器的迭代器“腿脚灵活度”分为五层递进契约（算法会按需索取）：**Input / Output**（单遍流式读写）→ **Forward**（单向 `++`，如单向链表 `forward_list`）→ **Bidirectional**（双向 `++` / `--`，如 `list`、`map`）→ **Random Access**（支持 `it + 5` 跨步跳跃与 `<` 比较，如 `deque`；**`std::sort` 要求至少达到这一层！**）→ **Contiguous**（C++20 新增，不仅随机访问，而且保证底层物理内存严丝合缝连续，如 `array`、`vector`、`string`、`span`）。

---

## 2. 序列容器精讲：`vector` 容量模型、`deque` 分段块与 `list`

序列容器按你插入的先后顺序排布元素。虽然第 04 章已初步见过 `std::array` 与 `std::vector`，但进入工程实战前，必须把 `vector` 与 `deque` 最隐蔽的内存脾气彻底摸清。

### 2.1 `std::vector`：彻底分清 `size()`/`capacity()` 与 `reserve()`/`resize()`

`std::vector<T>` 在堆上维护**唯一一整块连续内存**。为了避免每次 `push_back` 都重新向操作系统申请内存，它采用“成倍预留”策略，内部同时维护两个尺寸：

- **`v.size()`**：当前盒子里**真正已经构造出来的有效元素个数**（合法下标范围严格为 `0` 到 `size() - 1`）。
- **`v.capacity()`**：在不重新搬家扩容的前提下，当前这块内存**最多能容纳的元素上限**（恒满足 `capacity() >= size()`）。

```text
执行 std::vector<double> v; v.reserve(6); v.push_back(1.5); v.push_back(2.5); 后的真实内存：
+-------+-------+ - - - - - - - - - - - - - - - +
|  1.5  |  2.5  | (未构造的原始荒地，严禁 v[2]!) |
+-------+-------+ - - - - - - - - - - - - - - - +
|<--- size=2 --->|
|<----------------- capacity=6 ---------------->|
```

请务必区分两个长得很像但语义天差地别的成员函数：

1. **`v.reserve(N)`（只圈地、不盖房）**：仅把底层缓冲区 `capacity()` 扩大到至少 `N`，**此时 `v.size()` 丝毫不变！** 对空 `vector` 调用 `v.reserve(100)` 后直接写 `v[0] = 3.14;` 是新手头号 **未定义行为（UB）**——因为槽位 `0` 上根本还没有对象！此时应配合 `v.push_back(...)` 或**原地直接构造的 `v.emplace_back(...)`**（省去一次临时对象搬运）逐个填入元素。
2. **`v.resize(N)`（既圈地、又盖满 `N` 栋默认房）**：直接将 `v.size()` 变成 `N`，多出来的位置全部立刻默认构造好（如 `double` 填为 `0.0`），此后可直接安全读写 `v[0]` 至 `v[N - 1]`（提示：`v[i]` 为极致性能不做越界检查；若需运行期边界检查可使用 `v.at(i)`，越界时会抛出下一章 [09 · 异常处理、RAII 栈展开与实时容错契约](./09-Exception-Handling.md) 将学习的 `std::out_of_range` 异常）。

```cpp
#include <iostream>
#include <vector>

struct Pose2D { double x; double y; };

int main() {
    std::vector<Pose2D> path;
    path.reserve(100);               // 仅预分配 100 个槽位的原始容量，此时 path.size() == 0！
    path.emplace_back(0.5, 1.2);     // 直接在尾部槽位原地构造 Pose2D{0.5, 1.2}，零临时拷贝

    std::vector<double> zeros;
    zeros.resize(6, 0.0);            // 真正构造出 6 个 0.0 元素，此时 zeros[5] 读写完全合法
    zeros[5] = 3.14;
    std::cout << "path.size=" << path.size() << ", cap=" << path.capacity()
              << ", zeros[5]=" << zeros[5] << '\n';
    return 0;
}
```

### 2.2 `std::deque` 与 `std::list`：何时才轮到它们出场？

- **`std::deque<T>`（双端队列，头文件 `<deque>`）**：`vector` 在尾部增删是均摊 `O(1)`，但在头部 `insert` 却要把所有元素往后挪（`O(n)`）。`std::deque` 则同时支持 **`push_front`（头插）与 `push_back`（尾插）均为 `O(1)`**，且支持 `d[i]` 随机访问！秘密在于它底层并非单一连续大数组，而是由**中控指针表串联起多块固定大小的小连续内存块**。代价是：**`std::deque` 物理内存整体不连续，因此没有 `.data()` 成员函数**，绝不能把 `&d[0]` 当作整块连续缓冲区传给底层 C 硬件驱动。
- **`std::list<T>`（双向链表，头文件 `<list>`）**：如第 07 章所析，节点离散、不支持 `[]` 下标访问，甚至连全局 `std::sort(l.begin(), l.end())` 都不能调（因为不满足随机访问迭代器要求，只能调自带成员函数 `l.sort()`）。除非你需要 `l.splice(...)` 在 `O(1)` 内无拷贝转移节点且保证所有指针永不失效，否则日常序列一律优先选 `std::vector`。

---

## 3. 关联与无序容器：红黑树 `map`/`set` vs 哈希表 `unordered_map`

当我们需要像 Python `dict` 和 `set` 那样“按键高速查值”或“自动去重判存在”时，STL 提供了两大家族——**有序关联容器**与**无序哈希容器**。

### 3.1 从零上手 `map`/`set` 与 `unordered_map`/`unordered_set`

1. **集合家族（只存唯一键 Key）**：`#include <set>` 提供按键自动升序排列的 **`std::set<K>`**（底层红黑树，增删查严格 `O(log n)`）；`#include <unordered_set>` 提供不排序但平均查找 **`O(1)`** 的 **`std::unordered_set<K>`**（底层哈希桶）。若允许重复键，另有 `std::multiset` 与 `std::unordered_multiset`。
2. **键值映射家族（存键值对 `std::pair<const K, V>`）**：`#include <map>` 提供按键有序的 **`std::map<K, V>`**；`#include <unordered_map>` 提供哈希高速映射 **`std::unordered_map<K, V>`**。

遍历 `map` 时，每个元素都是一个 `std::pair`（用 `it->first` 取键、`it->second` 取值），而在现代 C++17 范围 `for` 循环中，直接用**结构化绑定 `const auto& [key, val]`** 最清晰直观：

```cpp
#include <iostream>
#include <map>
#include <string>

int main() {
    // std::map 会自动按字符串字典序（"elbow" -> "shoulder" -> "wrist"）维护红黑树
    std::map<std::string, double> home_angles{
        {"wrist", 0.0},
        {"shoulder", -0.5},
        {"elbow", 1.2}
    };

    // C++17 try_emplace：仅当键不存在时才原地构造插入，不会意外覆盖已有配置！
    home_angles.try_emplace("gripper", 0.04);

    for (const auto& [joint_name, angle_rad] : home_angles) {
        std::cout << joint_name << " -> " << angle_rad << " rad\n";
    }
    return 0;
}
```

两大家族该怎么选？看这张核心对比表（更多扩展见 [现代 C++ 容器扩展](../modern/04-Containers.md)）：

| 选型维度 | `std::map` / `std::set`（红黑树） | `std::unordered_map` / `set`（哈希表） |
| :--- | :--- | :--- |
| **元素顺序** | **严格按键升序排列**（天然支持区间范围截取） | **无序**（遍历顺序随扩容重哈希改变） |
| **时间复杂度** | 最坏与平均均为严格 **`O(log n)`**，耗时可预测 | 平均 **`O(1)`**，极端哈希冲突或扩容重哈希时退化 `O(n)` |
| **键类型要求** | 键类型必须支持 `<` 小于比较 | 键类型必须支持 `std::hash<K>` 与 `==` 判等 |
| **机器人工程建议** | 时间戳轨迹插值表（需 `lower_bound` 找相邻时刻） | 启动期关节名/传感器名快速字典（记得提前 `.reserve(N)`！） |

### 3.2 高频隐蔽大坑：`map::operator[]` 的“无中生有”副作用！

在 Python 字典里，读一个不存在的键 `d["missing"]` 会立刻报错提醒你键写错了。但在 C++ 的 `std::map` 和 `std::unordered_map` 中，**如果你只是想查询 `m["missing"]`，一旦 `"missing"` 不存在，`m["missing"]` 不仅不报错，反而会悄悄在表里凭空插入一条 `{"missing", 默认零值}` 的新垃圾记录！**

这会导致两个严重后果：① 只读函数接收 `const std::map<...>& m` 时，写 `m["knee"]` **直接编译报错**（因为 `operator[]` 会修改容器，根本不是 `const` 成员函数！）；② 在非 `const` 表上误用 `if (m["hip_yaw"] != 0.0)` 探测键是否存在，每次没查到都会污染字典、令 `m.size()` 莫名其妙暴涨！

**安全查询铁律**：

- 只判断“键存不存在”：使用 C++20 新增的 **`m.contains(key)`**（返回 `bool`，干净利落、零副作用！）；
- 既判断存在又要读取它的值：使用 **`m.find(key)`** 配合 C++17 带初始化的 `if` 语句：

```cpp
if (auto it = home_angles.find("elbow"); it != home_angles.end()) {
    std::cout << "Found elbow = " << it->second << '\n'; // 命中！安全读取 it->second
}
```

---

## 4. 容器适配器：`stack`、`queue` 与 `priority_queue` 最小堆定制

`<stack>` 与 `<queue>` 中的三种**容器适配器（Container Adapters）**自己不重新发明内存结构，而是“套”在 `deque` 或 `vector` 外面，把接口故意收窄，防止团队成员违规乱插乱取：

1. **`std::stack<T>`（栈，默认基于 `deque`）**：`s.push(x)` 压栈，`s.top()` 查看栈顶，`s.pop()` 弹出栈顶。**切记：C++ 的 `pop()` 返回类型是 `void`（只负责删，不返回值）！** 要拿走栈顶元素必须先 `auto val = s.top();` 再 `s.pop();`。
2. **`std::queue<T>`（FIFO 队列，默认基于 `deque`）**：`q.push(x)` 队尾入队，`q.front()` 读队首，`q.pop()` 队首出队。
3. **`std::priority_queue<T>`（优先队列 / 二叉堆，头文件也在 `<queue>`，默认基于连续内存 `vector`！）**：无论按什么乱序 `push` 进去，`pq.top()` 永远在 `O(1)` 内指向优先级最高的元素，`pq.pop()` 在 `O(log n)` 内弹出堆顶。

### 4.1 手把手攻克难点：如何把 `priority_queue` 变成“最小代价优先”的最小堆？

新手第一次用 `std::priority_queue<int> pq;` 时常会踩坑：**C++ 默认构造的是最大堆（Max-Heap，底层默认比较器为 `std::less<T>`，数值最大的排在最上面先出来）！**

而在机器人 A* / Dijkstra 路径规划中，我们恰恰需要**最小堆（Min-Heap）**——每次先弹出综合路径代价 `f_cost` **最小**的航点！这里有一条初看反直觉、想通后终生不忘的规则：

> **心智口诀**：`priority_queue` 的比较器 `comp(a, b)` 若返回 `true`，代表**“`a` 的优先级低于 `b`（让 `a` 沉下去、让 `b` 浮上堆顶）”**！因此，想让**较小者**浮上堆顶，比较器里就要写 **`>`（大于号）**！

掌握以下两种标准最小堆写法，走遍天下都不怕：

```cpp
#include <functional> // 提供 std::greater
#include <iostream>
#include <queue>
#include <vector>

struct Waypoint {
    int id;
    double cost;
};

// 自定义结构体最小堆比较器：a.cost > b.cost 为真时 a 下沉，从而让最小 cost 浮在 top()！
struct HigherCost {
    bool operator()(const Waypoint& a, const Waypoint& b) const {
        return a.cost > b.cost;
    }
};

int main() {
    // 写法 1：内置数值类型最小堆 —— 显式传入底层容器 vector 与 std::greater<double>
    std::priority_queue<double, std::vector<double>, std::greater<double>> min_scores;
    min_scores.push(5.2);
    min_scores.push(1.8);
    min_scores.push(3.4);
    std::cout << "Smallest score = " << min_scores.top() << '\n'; // 输出 1.8

    // 写法 2：自定义航点结构体最小堆 —— 传入自定义比较器结构体 HigherCost
    std::priority_queue<Waypoint, std::vector<Waypoint>, HigherCost> open_list;
    open_list.push(Waypoint{101, 12.5});
    open_list.push(Waypoint{102, 4.0});
    std::cout << "Best waypoint id = " << open_list.top().id << '\n'; // 输出 102
    return 0;
}
```

---

## 5. 致命暗礁：迭代器失效规则与循环安全删除

这是 C++ 面试与工程事故发生率最高的一节。当你在遍历一个容器的同时往里 `push_back` 或 `erase` 元素时，手里的迭代器、指针甚至引用可能在一瞬间变成指向废墟的**悬空炸弹**！

### 5.1 为什么边遍历 `vector` 边增删会直接崩溃？

试想你正在遍历 `std::vector<int> v{1, 2, 3, 4}`，中途调了一次 `v.push_back(5)` 触发了容量不足扩容：

```text
扩容前旧堆块 [0x2000]:  [ 1 | 2 | 3 | 4 ]  <-- 你的循环迭代器 it 还指着 0x2004，但这整块内存已被立即释放归还！
扩容后新堆块 [0x8A00]:  [ 1 | 2 | 3 | 4 | 5 | - | - | - ]  (元素已整体搬去新家，继续读 *it 立即触发悬空内存 UB！)
```

同理，即使没扩容，对 `vector` 执行 `v.erase(it)` 会把被删点后面的所有元素整体向前挪动一格，导致**被删位置及其后面的所有迭代器、指针与引用全部失效**！下面这张全容器失效速查表务必熟记：

| 容器类型 | 插入操作（`insert` / `push_back` 等） | 删除操作（`erase`） |
| :--- | :--- | :--- |
| **`std::vector` / `string`** | **一旦触发扩容，全部迭代器/指针/引用失效**；未扩容则插入点及之后失效 | 被删点及**其后所有**迭代器、指针、引用全部失效 |
| **`std::deque`** | 头尾插入使**所有迭代器失效**（元素引用仍有效）；中间插入全部失效 | 头尾删除仅被删项失效；中间删除使全部迭代器与引用失效 |
| **`std::list`** | **绝不失效** | **仅被删节点自身**失效，其余节点丝毫无损 |
| **`std::map` / `set`** | **绝不失效** | **仅被删节点自身**失效，其余节点丝毫无损 |
| **`std::unordered_map` / `set`** | 若触发扩容 `rehash`，**全部迭代器失效**（元素指针与引用仍有效） | **仅被删节点自身**失效 |

### 5.2 循环中安全删除元素的两种标准姿势

**绝对禁止**写成 `for (auto it = v.begin(); it != v.end(); ++it) { if (*it < 0) v.erase(it); }`——删完后 `it` 已经作废，外层 `for` 头部的 `++it` 直接踩爆未定义行为！正确写法只有以下两种（**现代工程强烈首选方式二**）：

```cpp
#include <iostream>
#include <vector>

int main() {
    std::vector<int> cmds{10, -1, -2, 20, -3};

    // 方式一（传统手写接力）：erase 会返回指向“紧跟在被删元素之后的下一个新元素”的有效迭代器！
    // 注意：删元素分支绝不能再写 ++it，否则会漏检紧挨着的第二个负数 -2！
    for (auto it = cmds.begin(); it != cmds.end(); ) {
        if (*it == -1) {
            it = cmds.erase(it); // 用返回值接力刷新 it
        } else {
            ++it;                // 没删元素时才正常前进一步
        }
    }

    // 方式二（C++20 现代首选）：直接调用 std::erase_if（或按值删 std::erase），一行搞定且零失效风险！
    std::erase_if(cmds, [](int x) { return x < 0; });

    for (int x : cmds) { std::cout << x << ' '; } // 输出: 10 20
    std::cout << '\n';
    return 0;
}
```

---

## 6. `<algorithm>` 与 `<numeric>` 核心利器：从 Lambda 入门到批量限幅

### 6.1 三分钟零基础看懂 C++ Lambda 表达式

上面 `std::erase_if` 第二个参数 `[](int x) { return x < 0; }` 就是 **Lambda 表达式（匿名内联函数）**——它让你无需跑到外面专门定义一个函数或结构体，当场就能捏出一个小巧的判断规则（谓词 Predicate）塞给 STL 算法。它的语法由三块积木拼成：

```text
  [捕获外部变量列表] (形参列表) { 函数体 return ...; }
  ^^^^^^^^^         ^^^^^^^^^   ^^^^^^^^^^^^^^^^^^^^
  []       不借用外部局部变量     (double x) 接收算法传来的当前元素
  [limit]  按值拷贝外部的 limit
  [&total] 按引用读写外部的 total
```

例如局部变量有 `double max_temp = 75.0;`，写 `[max_temp](double t) { return t > max_temp; }` 就造出了一个“判断温度 `t` 是否超过 `max_temp`”的检测器！（Lambda 的进阶底层原理将在 [15 · 现代 C++ 核心特性概览](./15-Modern-Features.md) 与 [现代 C++ 语言可用性强化](../modern/02-Language-Usability.md) 继续深挖。）

### 6.2 五把必会算法利剑与两大经典暗坑

包含头文件 `<algorithm>`（累加需 `<numeric>`）后，你立刻拥有了经过极致优化的工业级算法武器库：

#### 1. 排序与有序二分检索（`sort` / `lower_bound` / `binary_search`）

`std::sort(v.begin(), v.end())` 默认升序排列，时间复杂度 `O(n log n)`（亦可传入 Lambda 自定义排序规则；若要求相等元素严格保留原本先后次序则用 `std::stable_sort`）。**排好序后**，千万别再用 `O(n)` 从头傻找，直接用 `O(log n)` 二分检索：`std::binary_search(v.begin(), v.end(), target)` 返回是否存在的 `bool`；`std::lower_bound(v.begin(), v.end(), target)` 返回指向**第一个 `>= target` 元素**的迭代器（常用于在有序时间戳序列中定位轨迹插值区间！）：

```cpp
std::vector<double> keyframe_times{0.40, 0.10, 0.30, 0.20};
std::sort(keyframe_times.begin(), keyframe_times.end()); // 升序排列: 0.10, 0.20, 0.30, 0.40

// 二分寻找第一个 >= 0.25 秒的关键帧时刻：瞬间定位到 0.30！
auto next_kf = std::lower_bound(keyframe_times.begin(), keyframe_times.end(), 0.25);
if (next_kf != keyframe_times.end()) {
    std::cout << "Next keyframe at t = " << *next_kf << " s\n";
}
```

#### 2. 条件查找（`std::find_if`）

寻找第一个满足条件的元素，返回其迭代器；**用前务必先检查 `it != v.end()`**：

```cpp
auto hot_it = std::find_if(temps.begin(), temps.end(),
                           [](double t) { return t >= 80.0; });
if (hot_it != temps.end()) { /* 发现首个过温关节 *hot_it */ }
```

#### 3. 批量映射变换与安全限幅（`std::transform` + `std::clamp`）

C++17 引入的 **`std::clamp(val, lo, hi)`** 是机器人安全控制的标配函数：若 `val < lo` 返回 `lo`，若 `val > hi` 返回 `hi`，否则原样返回 `val`（前置要求 `lo <= hi`）。配合 **`std::transform(输入起, 输入止, 输出起, 变换函数)`**，无需手写易错的下标循环即可批量将整组电机力矩锁死在安全包络内！

#### 4. 看懂历史名梗：Erase-Remove 惯用法（为什么 `std::remove` 删不掉元素？）

阅读 C++17 及更早的机器人代码（如 ROS 2 源码）时，你一定会遇到这句经典组合：

```cpp
// 先 sort，再用 unique 把相邻不重复元素往前挤，最后必须调 v.erase 真正裁掉尾巴！
std::sort(v.begin(), v.end());
v.erase(std::unique(v.begin(), v.end()), v.end());
```

为什么单调 `std::remove`、`std::remove_if` 或去重算法 `std::unique` 不能直接缩短 `vector`？因为第一章讲过：**通用算法手里只有两个迭代器，根本拿不到容器对象 `v` 本身，无权修改 `v.size()`！** 它们只能把所有“该留下的好元素”紧凑地往前覆盖搬移，然后返回一个指向“新逻辑末尾”的迭代器 `new_end`，最后必须由容器自己调用 `v.erase(new_end, v.end())` 咔嚓一刀剪掉尾部残余元素。对于按条件删除，C++20 直接用前文 **`std::erase_if(v, pred)`** 一步到位，彻底告别漏写 `.erase` 的隐患；而排序去重至今仍常用 `sort` + `unique` + `erase` 三连招。

#### 5. `<numeric>` 中 `std::accumulate` 的静默整数截断大坑！

调用 `std::accumulate(v.begin(), v.end(), init)` 求和时，**内部累加器与返回值的类型 100% 由第三个初始值参数 `init` 决定！**

```cpp
const std::vector<double> currents{0.4, 0.7, 0.8};
double bug_sum  = std::accumulate(currents.begin(), currents.end(), 0);   // 灾难！结果竟是 0！
double safe_sum = std::accumulate(currents.begin(), currents.end(), 0.0); // 正确！结果是 1.9
```

为什么 `bug_sum` 算出荒唐的 `0`？因为传了整数 `0`，累加器类型被锁死为 `int`：第一步 `0 + 0.4` 截断成 `0`，第二步 `0 + 0.7` 截断成 `0`，第三步 `0 + 0.8` 还是 `0`！累加浮点数时，第三个参数必须雷打不动写 **`0.0`**！

> **C++20 `std::ranges` 现代预览**：总写 `.begin(), .end()` 觉得啰嗦？C++20 在 `<algorithm>` 中新增了 `std::ranges` 命名空间，支持直接把整个容器传进去：`std::ranges::sort(v);`（将在 [现代 C++20 核心特性](../modern/10-Cpp20.md) 系统展开）。

---

## 7. 具身综合实战：栅格 A* 航点优先队列与批量关节力矩限幅微核

现在我们将本章容器、适配器、安全查找与核心算法融会贯通，编写一段独立可编译运行的 C++20 具身导航与安全控制微核：

1. **高层路径规划**：在 `4 × 4` 带障碍物栅格地图上，用定制最小堆 `std::priority_queue` 驱动 **A*（A-Star）开放集搜索**，每次以 `O(log n)` 弹出综合代价 $f = g + h$（已走步数 + 曼哈顿启发距离）最小的候选航点，绕过障碍柱抵达目标 `(2, 3)`；
2. **底层配置查询与安全限幅**：用预先 `reserve` 的 `std::unordered_map` 配合 `find` / `contains` 安全读取膝关节额定力矩上限，通过 `std::erase_if` 滤除异常通信尖峰，再用 `std::transform` + `std::clamp` 批量饱和限幅并以 `std::accumulate(..., 0.0, ...)` 统计总输出力矩负荷。

```cpp
#include <algorithm>
#include <array>
#include <cmath>
#include <iomanip>
#include <iostream>
#include <numeric>
#include <queue>
#include <string>
#include <unordered_map>
#include <vector>

struct AStarNode {
    int x;
    int y;
    int g_cost; // 起点到当前格的实际代价
    int f_cost; // 综合评估代价 f = g + h（越小越优先弹出！）
};

// 最小堆比较器：当 a.f_cost > b.f_cost 时让 a 下沉，使最小 f_cost 稳居 top()
struct MinFComparator {
    bool operator()(const AStarNode& a, const AStarNode& b) const {
        if (a.f_cost != b.f_cost) { return a.f_cost > b.f_cost; }
        return a.g_cost > b.g_cost;
    }
};

int manhattan_dist(int x1, int y1, int x2, int y2) {
    return std::abs(x1 - x2) + std::abs(y1 - y2);
}

int plan_grid_astar(int goal_x, int goal_y) {
    // 4x4 室内栅格地图：0 表示可通行地面，1 表示激光雷达扫到的障碍物柱子
    const std::array<std::array<int, 4>, 4> obstacle_grid{{
        {{0, 0, 0, 0}},
        {{0, 1, 1, 0}},
        {{0, 0, 1, 0}},
        {{0, 0, 0, 0}}
    }};

    constexpr int kInf = 1000000;
    std::array<std::array<int, 4>, 4> best_g{};
    for (auto& row : best_g) { row.fill(kInf); }

    std::priority_queue<AStarNode, std::vector<AStarNode>, MinFComparator> open_set;
    best_g[0][0] = 0;
    open_set.push(AStarNode{0, 0, 0, manhattan_dist(0, 0, goal_x, goal_y)});

    const std::array<int, 4> dx{1, -1, 0, 0};
    const std::array<int, 4> dy{0, 0, 1, -1};
    int popped_count = 0;

    while (!open_set.empty()) {
        const AStarNode curr = open_set.top();
        open_set.pop();
        if (curr.g_cost > best_g[curr.x][curr.y]) { continue; }
        ++popped_count;

        if (curr.x == goal_x && curr.y == goal_y) {
            std::cout << "[A* Planner] Reached (" << goal_x << "," << goal_y
                      << ") | min_steps=" << curr.g_cost
                      << " | expanded_nodes=" << popped_count << '\n';
            return curr.g_cost;
        }

        for (std::size_t dir = 0; dir < 4; ++dir) {
            const int nx = curr.x + dx[dir];
            const int ny = curr.y + dy[dir];
            if (nx < 0 || nx >= 4 || ny < 0 || ny >= 4) { continue; }
            if (obstacle_grid[nx][ny] == 1) { continue; }

            const int next_g = curr.g_cost + 1;
            if (next_g < best_g[nx][ny]) {
                best_g[nx][ny] = next_g;
                const int next_f = next_g + manhattan_dist(nx, ny, goal_x, goal_y);
                open_set.push(AStarNode{nx, ny, next_g, next_f});
            }
        }
    }
    return -1;
}

int main() {
    // 1. 运行 A* 最小堆航点规划器
    plan_grid_astar(2, 3);

    // 2. 预留桶位的哈希表安全读取额定力矩（绝不用 operator[] 污染原表）
    std::unordered_map<std::string, double> torque_limits;
    torque_limits.reserve(8);
    torque_limits.try_emplace("knee_pitch", 25.0);
    torque_limits.try_emplace("ankle_pitch", 15.0);

    double knee_limit = 10.0;
    if (auto it = torque_limits.find("knee_pitch"); it != torque_limits.end()) {
        knee_limit = it->second;
    }
    std::cout << "[Config] has_hip_yaw=" << std::boolalpha
              << torque_limits.contains("hip_yaw")
              << " | map_size=" << torque_limits.size() << '\n';

    // 3. std::erase_if 安全剔除通信毛刺 + std::transform 配合 std::clamp 批量限幅
    std::vector<double> raw_torques{18.5, -42.0, 999.0, 12.0, -28.4};
    const std::size_t dropped = std::erase_if(raw_torques, [](double tau) {
        return std::abs(tau) > 500.0;
    });

    std::vector<double> safe_torques(raw_torques.size());
    std::transform(raw_torques.begin(), raw_torques.end(), safe_torques.begin(),
                   [knee_limit](double tau) {
                       return std::clamp(tau, -knee_limit, knee_limit);
                   });

    // 4. 传入浮点初值 0.0 精确统计输出力矩绝对值总和
    const double abs_effort = std::accumulate(
        safe_torques.begin(), safe_torques.end(), 0.0,
        [](double acc, double tau) { return acc + std::abs(tau); });

    std::cout << std::fixed << std::setprecision(1)
              << "[Safety] dropped=" << dropped << " | clamped_tau=[ ";
    for (double tau : safe_torques) { std::cout << tau << ' '; }
    std::cout << "] | total_abs_effort=" << abs_effort << " N*m\n";
    return 0;
}
```

编译运行后，终端输出如下：

```text
[A* Planner] Reached (2,3) | min_steps=5 | expanded_nodes=9
[Config] has_hip_yaw=false | map_size=2
[Safety] dropped=1 | clamped_tau=[ 18.5 -25.0 12.0 -25.0 ] | total_abs_effort=80.5 N*m
```

---

## 8. 具身连接点：从本章通往机器人技术栈

- **边界异常与 `vector` 扩容移动契约 → 错误处理与异常安全**：前文提到 `v.at(i)` 越界会抛异常，且 `vector` 扩容搬家效率取决于移动构造是否承诺不抛异常——下一章 [09 · 异常处理、RAII 栈展开与实时容错契约](./09-Exception-Handling.md) 将彻底揭晓这套底层机制。
- **使用 STL 现成泛型容器 → 亲手编写零开销泛型模板**：在 [11 · 模板与泛型](./11-Templates.md) 中，你将从“STL 使用者”进阶为“泛型组件设计者”，看懂 `std::vector<T>` 与自定义比较器在编译期实例化的全过程。
- **传统 `[begin, end)` 算法 → C++20 `std::ranges` 与 `std::span` 视图管线**：衔接现代分册 [04 · 容器扩展](../modern/04-Containers.md) 与 [10 · C++20 核心特性](../modern/10-Cpp20.md)。
- **A* 优先队列与预分配缓冲 → 导航栈与实时控制器落地**：本章实战微核中的开放集最小堆正是 ROS 2 Nav2 全局规划器的核心骨架，而 `reserve` 预留内存与 `std::clamp` 力矩保护则直接服务于 [实时控制与现代 C++20 工程实践](../../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 与 [ROS 2、DDS 通信中间件与控制框架](../../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md)。

---

## 9. 常见误区

- **对 `std::vector` 调用 `reserve(N)` 后直接用 `v[i]` 下标赋值**：`reserve` 只分配原始容量而不构造元素，`v.size()` 仍为 `0`，此时访问 `v[i]` 属于未定义行为；需直接按索引读写应使用 `resize(N)`。
- **把 `v.end()` 当作“最后一个元素”解引用**：`end()` 是尾后哨兵，对其执行 `*v.end()` 必触发越界 UB；若容器非空，读取末尾元素应使用 `v.back()`。
- **用 `map[key]` 测试键是否存在**：键不存在时 `operator[]` 会静默插入默认零值节点污染字典；只读查询必须改用 `find(key)` 或 C++20 `contains(key)`。
- **在范围 `for` 或普通循环中直接 `v.erase(it)` 后继续 `++it`**：删除操作已令 `it` 失效，应使用 `it = v.erase(it)` 接力更新，或直接采用 C++20 `std::erase_if`。
- **误以为单调 `std::remove` / `std::unique` 就能缩短容器**：它们只向前覆盖保留元素并返回新逻辑尾迭代器，必须配合 `v.erase(new_end, v.end())` 才能真正裁减容器长度。
- **对浮点容器调用 `std::accumulate(v.begin(), v.end(), 0)`**：初值 `0` 会将累加器锁死为 `int` 导致每步小数全部截断丢失，务必传入 `0.0`。

---

## 小结

- STL 借助 **`[first, last)` 半开区间迭代器**实现容器与算法的 $M + N$ 正交复用，兼具高层表达力与编译期内联零开销。
- 序列容器默认首选连续内存的 **`std::vector`**（严分 `size` 与 `capacity`）；需头尾双向 `O(1)` 进出选分段连续的 `std::deque`；有序键值范围查询选红黑树 `std::map`，高速精确索引选预留好桶位的 `std::unordered_map`（严防 `operator[]` 静默插入）。
- `std::priority_queue` 默认是最大堆，机器人路径规划构建最小堆时需传入 `std::greater<T>` 或返回 `a.cost > b.cost` 的自定义比较器。
- 牢记各容器的**迭代器失效表**，善用 Lambda 配合 `std::sort`、`std::find_if`、`std::transform`、`std::clamp` 与 C++20 `std::erase_if` 写出无裸下标越界风险的声明式安全代码。

---

## 练习与参考答案

1. **对空容器 `std::vector<double> traj;` 先执行 `traj.reserve(50);`，再执行 `traj.push_back(1.2);` 后，`traj.size()` 和 `traj.capacity()` 分别是多少？此时执行 `double x = traj[10];` 合法吗？若随后继续 `push_back` 超过 50 个元素触发扩容，此前保存的首元素指针 `double* p = traj.data();` 还能继续读写吗？**
   - **参考答案**：此时 `traj.size()` 为 `1`，`traj.capacity()` 至少为 `50`。执行 `traj[10]` **不合法（属于未定义行为 UB）**，因为下标 `1` 到 `49` 尚未构造任何对象。一旦超过 `capacity()` 触发重新分配，旧堆内存块被立即释放，此前保存的 `p`、`traj.begin()` 及所有元素引用全部变成悬空指针/引用，绝不可继续使用。
2. **为什么在函数 `double get_limit(const std::unordered_map<std::string, double>& limits)` 内部写 `return limits["knee"];` 无法通过编译？应如何改写以在未找到键时安全返回默认值 `10.0`？**
   - **参考答案**：因为 `operator[]` 在键不存在时会向哈希表中插入新节点，属于非 `const` 成员函数，无法在 `const` 引用对象上调用。正确改写是使用 `find`：`if (auto it = limits.find("knee"); it != limits.end()) { return it->second; } return 10.0;`。
3. **在用 `std::priority_queue` 管理 A* 待探索航点时，若定义比较器结构体 `bool operator()(const Node& a, const Node& b) const { return a.f < b.f; }`，每次 `open_set.top()` 拿出来的是代价最小还是代价最大的航点？为什么？**
   - **参考答案**：拿出来的是代价**最大**的航点（写反了！）。因为 `priority_queue` 把比较器返回 `true` 的第一个参数 `a` 视为优先级更低并下沉，写 `a.f < b.f` 会让小代价沉底、大代价浮顶；要构建最小堆，必须改成 **`return a.f > b.f;`**。
4. **已知 `std::vector<int> data{1, -2, -3, 4};`，为什么写成 `for (auto it = data.begin(); it != data.end(); ++it) { if (*it < 0) { it = data.erase(it); } }` 虽然用了返回值赋值，却仍然漏删了 `-3`？最推荐的 C++20 替代写法是什么？**
   - **参考答案**：删掉 `-2` 时，`data.erase(it)` 返回的新 `it` 已经指向紧随其后的 `-3`；但本轮循环结束时 `for` 头部的 `++it` 又多走了一步，直接跨过 `-3` 跳到了 `4`，导致连续出现的第二个负数漏网！手写循环时应去掉 `for` 头部的 `++it`，仅在 `else` 未删除分支内递增；而在 C++20 中最推荐直接写一行 `std::erase_if(data, [](int x) { return x < 0; });`。

---

## 参考与来源

- [cppreference — Containers library & Iterator invalidation rules](https://en.cppreference.com/w/cpp/container)
- [cppreference — Algorithms library (`<algorithm>`)](https://en.cppreference.com/w/cpp/algorithm)
- [cppreference — `std::priority_queue`](https://en.cppreference.com/w/cpp/container/priority_queue)
- [cppreference — `std::erase`, `std::erase_if` (C++20)](https://en.cppreference.com/w/cpp/container/vector/erase2)
- [C++ Core Guidelines — SL.con: Standard Library Containers](https://isocpp.github.io/CppCoreGuidelines/CppCoreGuidelines#S-container)
