# 14 · 多线程与同步

> **学习目标**：从零掌握 C++ 原生多线程模型（`std::thread` 与 C++20 `std::jthread`）的生命周期铁律与 `std::ref` 引用传参规则，严格区分数据竞争（Data Race，语言级未定义行为 UB）与逻辑竞态，熟练运用 `std::mutex`、三类 RAII 锁守卫（`lock_guard` / `unique_lock` / 防死锁 `scoped_lock`）、带谓词的 `std::condition_variable`、`std::atomic` 原子原语及 `<future>` 异步通道；具备构建 50 Hz 视觉规划与 1000 Hz 关节伺服跨频安全协同控制器的实战能力。

> **前置建议**：请先完成 [03 · 函数与作用域](./03-Functions.md)、[09 · 异常处理](./09-Exception-Handling.md) 与 [13 · 内存管理与对象生命周期](./13-Memory-Management.md)；跨语言对照可参考 [12 · 并发与异步编程](../../python-core/12-Concurrency.md) 及 [03 · 并发并行与编程语言](../../cs-foundations/03-并发并行与编程语言.md)。

---

## 1. 突破单核壁垒：C++ 真并行模型与线程生命周期

### 1.1 跨语言双生认知：从 Python 的“单麦克风轮流发言”到 C++ 多核真并行

在 [Python 并发与异步编程](../../python-core/12-Concurrency.md) 中，你一定还记得标准 CPython 解释器里那把著名的 **GIL（全局解释器锁）**：同一时刻，无论你的服务器拥有 8 核还是 64 核 CPU，同一个 Python 进程内最多只有一个线程能握住麦克风执行字节码。这种设计保护了解释器内部的引用计数不被写坏，却也让纯 Python 多线程无法吃满多核计算吞吐。

而一台现代具身智能机器人的机载计算单元里，四条核心流水线必须在**同一微秒**各自独占物理 CPU 核心全速狂奔：

- **核 0（30–60 Hz）**：双目相机与视觉策略推理；
- **核 1（100 Hz）**：激光雷达里程计与局部避障规划；
- **核 2（200 Hz）**：全身模型预测控制（MPC）矩阵求解；
- **核 3（1000 Hz）**：底层关节力矩插值与 CAN / EtherCAT 总线收发。

C++ 标准库 `<thread>` 创建的每一个线程，都是**真正的操作系统内核级线程（OS Native Thread）**，完全没有 GIL 束缚——四个线程同时在四颗物理核心上全速执行机器指令，并**直接共享同一个虚拟地址空间中的所有堆内存与全局内存**。无穷算力被彻底释放的同时，内存安全的重担也 100% 落在了程序员肩上。

### 1.2 启动第一个 `std::thread` 与生死契约（`join` / `detach`）

使用 C++ 标准线程只需包含头文件 `<thread>`，构造一个 `std::thread` 对象并传入要执行的函数及其实参，操作系统就会立刻在后台拉起一条新执行流：

```cpp
#include <iostream>
#include <thread>

void read_imu_batch(int sensor_id, int count) {
    std::cout << "IMU #" << sensor_id << " 完成 " << count << " 帧采样\n";
}

int main() {
    std::thread worker(read_imu_batch, 0, 200); // 立即启动新线程执行 read_imu_batch(0, 200)
    worker.join();                              // 主线程在此阻塞等待，直到 worker 执行完毕回收资源
    std::cout << "主线程确认采样收工\n";
    return 0;
}
```

请打起十二分精神，牢记 `std::thread` 与 Python `threading.Thread` 截然不同的**生死底线**：

一旦构造了一个关联着实际执行流的 `std::thread` 对象，它的成员函数 `worker.joinable()` 就返回 `true`（称为“可连接状态”）。**在该 `std::thread` 对象离开作用域被析构之前，你必须在以下两条路中明确二选一**：

1. **调用 `worker.join()`（汇合，99% 场景的唯一正道）**：当前线程暂停等待，直到目标子线程的函数彻底运行结束，随后回收内核线程句柄，并将 `worker.joinable()` 置为 `false`。
2. **调用 `worker.detach()`（分离，高危慎用！）**：斩断 `worker` 对象与后台操作系统线程之间的控制脐带，`worker.joinable()` 变为 `false`，后台线程变成不受控的“野线程”自生自灭。**致命陷阱**：如果后台线程持有指向主线程局部栈变量的指针或引用，主线程一旦提前退出销毁栈帧，后台线程下一微秒再去读写就会引爆 Use-After-Free 内存踩踏！

```text
构造 std::thread t(fn)
         |
         v
 [ joinable() == true ]  --(若此时未经处理直接触发 ~thread() 析构)--> 立即调用 std::terminate() 强杀全进程！
    /              \
t.join()         t.detach() (慎用：极易悬垂访问已销毁的主调栈帧)
    \              /
     v            v
 [ joinable() == false ] --> 安全析构，平安无事
```

> **血泪预测误差**：许多初学者以为“只要子线程里的函数很短、在 CPU 上早就跑完了，不调 `join()` 也没事”。**大错特错！** 哪怕 `fn` 里只有一行赋值、早在 10 毫秒前就跑完了，只要你没显式调过 `t.join()` 或 `t.detach()`，`t.joinable()` 依然是 `true`；一旦 `t` 离开花括号（比如中间某行抛异常触发栈展开），`~thread()` 析构函数会毫不留情地调用 **`std::terminate()`** 当场轰掉整个机器人控制进程！此外，**如果子线程入口函数内部抛出了未捕获的异常**，它不会自动传回主线程，同样会直接触发 `std::terminate()`！

### 1.3 传参按值拷贝机制与 `std::ref` 引用陷阱

看下面这段试图让子线程把结果写回主线程局部变量的常见新手代码：

```cpp
#include <functional> // 提供 std::ref 与 std::cref
#include <iostream>
#include <thread>

void calibrate_zero_offset(int axis_id, double& out_offset_rad) {
    out_offset_rad = (axis_id == 0) ? 0.015 : -0.020;
}

int main() {
    double offset = 0.0;
    // 错误写法（直接编译失败！）：std::thread t(calibrate_zero_offset, 0, offset);
    // 正确写法：必须用 std::ref 显式包装左值引用（只读引用则用 std::cref）
    std::thread t(calibrate_zero_offset, 0, std::ref(offset));
    t.join();
    std::cout << "标定零偏 = " << offset << " rad\n";
    return 0;
}
```

为什么已经把函数形参写成了 `double& out_offset_rad`，直接传 `offset` 还会编译报错？因为 `std::thread` 构造函数在创建新线程时，为了防止主调方临时参数提前销毁，**默认会把你传入的所有实参无条件按值拷贝（Decay-copy）一份存进新线程自己的独立内部存储空间**，然后再把那份内部副本以右值形式转发给目标函数；而非 `const` 左值引用 `double&` 根本无法绑定临时副本，于是编译器直接拦截报错！只有包上 `<functional>` 中的 **`std::ref(offset)`**（生成一个轻量的引用包装器 `std::reference_wrapper`），才能明确告诉 `std::thread`：“别拷贝值，我确认 `offset` 活得比线程久，请把它的真实引用传过去！”

### 1.4 C++20 `std::jthread`：把 RAII 注入线程管理

既然忘记 `join()` 会导致进程暴毙，按照上一章学过的 RAII 哲学，为什么不让线程对象在析构时自动 `join()` 呢？C++20 标准正式在 `<thread>` 中补上了这块拼图——**`std::jthread`（Joining Thread，自动汇合线程）**！

`std::jthread` 拥有两大现代升级：

1. **析构自动汇合**：离开作用域时，若 `joinable()` 为真，`~jthread()` 会自动先发出停止请求、再调用 `join()` 等待子线程稳妥收尾，彻底终结异常分支漏写 `join()` 引发的 `terminate` 事故。
2. **内建协作式停止令牌（`std::stop_token`）**：如果线程入口函数的第一个形参声明为 `std::stop_token st`，外部调用 `jt.request_stop()`（或 `jt` 析构时）会自动将该令牌置位，线程循环只需优雅检查 `while (!st.stop_requested())` 即可安全收工（注意这是礼貌的**协作式通知**，不会野蛮强杀正在阻塞的系统调用）：

```cpp
#include <iostream>
#include <stop_token>
#include <thread>

void heartbeat_worker(std::stop_token st, int node_id) {
    int beats = 0;
    while (!st.stop_requested() && beats < 3) {
        ++beats;
    }
    std::cout << "节点 #" << node_id << " 发送了 " << beats << " 次心跳后安全退出\n";
}

int main() {
    std::jthread jt(heartbeat_worker, 1); // 自动注入 stop_token，离开 main 作用域自动 join！
    return 0;
}
```

---

## 2. 并发世界的头号杀手：Data Race（UB）与逻辑竞态

### 2.1 双核碰撞解剖：为什么并发 `++counter` 直接是未定义行为？

假设全局变量 `int counter = 0;`，核 0 和核 1 上的两个线程同时各执行 100,000 次 `++counter;`。初学者往往以为最终结果一定是 `200,000`——哪怕偶尔撞车，顶多也就是少加了几次变成 `198,500` 吧？

看一眼底层 CPU 机器指令的真实执行三步曲（**Load 读取 → Add 寄存器加一 → Store 写回**），你就会明白碰撞是如何发生的：

```text
时刻   物理核 0 (线程 A)                     物理核 1 (线程 B)                     内存 counter
------------------------------------------------------------------------------------------------
 t1    Load: 从内存读出 0 放入寄存器 R0       Load: 同时从内存读出 0 放入寄存器 R1       0
 t2    Add : R0 = 0 + 1 = 1                  Add : R1 = 0 + 1 = 1                     0
 t3    Store: 将 R0(1) 写回内存               Store: 将 R1(1) 写回内存（覆盖了 A 的成果！） 1 (本该是 2！)
```

但更致命的真相在于 C++ 语言标准层面：**这不只是“结果少算了一点”，而是整个程序直接坠入了未定义行为（UB）深渊！**

请背熟 **Data Race（数据竞争）** 的严格标准定义（深入内存模型见 [07 · 并发与内存模型](../modern/07-Concurrency-and-Memory-Model.md)）：

> 当两个或更多线程访问**同一个内存位置**，其中**至少有一个是写操作**、**至少有一个是非原子（Non-atomic）操作**，且两个访问之间**没有通过锁或原子操作建立先后同步顺序（Happens-before）**时，即构成 **Data Race**。在 C++ 中，任何包含 Data Race 的程序都是**未定义行为（UB）**！

为什么标准把它定为 UB？因为现代编译器在优化代码时，合法假设“普通变量不会被别的线程凭空篡改”——比如编译器看到 `while (!done) {}` 循环体内没改过 `done`，在 `-O2` 优化下会直接把 `!done` 缓存在寄存器里变成死循环 `while (true) {}`，哪怕另一线程把内存里的 `done` 改成了 `true`，当前线程也一辈子看不见！

### 2.2 严格区分 Data Race 与 Race Condition，并破除 `volatile` 迷信

在并发工程面试与架构设计中，请务必分清两个常被混为一谈的术语：

- **Data Race（数据竞争，底层内存级 UB）**：多核在无同步下同时读写同一块非原子内存，程序直接违法。
- **Race Condition（竞态条件 / 逻辑竞态，高层业务级错误）**：哪怕你给队列的每个成员函数都加了锁（彻底消除了底层 Data Race），如果你在线程里分两步写：`if (!task_queue.empty()) { task = task_queue.pop(); }`——在你刚查完 `empty()` 解锁、还没来得及调 `pop()` 的微秒间隙，另一个消费者线程插队把唯一的元素抢走了，你紧接着调 `pop()` 依然会抽空崩溃！这说明**多步骤复合不变式必须合并在同一个锁保护的事务里完成**。

同时请彻底破除一个从单片机裸机编程带过来的顽固误区：**绝对不能用 `volatile` 关键字做多线程同步！** 在 C++ 中，`volatile` 的唯一作用是告诉编译器“这是硬件外设寄存器映射地址，每次读写都别省掉访存指令”；它**既不保证 `++x` 的不可分割原子性，也不阻止 CPU 多核乱序执行与缓存延迟刷新**。跨线程同步只认 `std::mutex` 与 `std::atomic`！

在日常开发中，千万别凭“在我电脑上跑了十遍都没崩”来判断线程安全，务必在编译测试时开启 **ThreadSanitizer（线程消毒器，TSan）**：

```bash
clang++ -std=c++20 -g -O1 -fsanitize=thread app.cpp -o app
```

TSan 会在运行时监控每一处内存读写，一旦发现未同步的并发冲突，立即精准报错并给出冲突双方的调用栈。

---

## 3. 互斥锁 `std::mutex` 与 RAII 锁守卫家族

### 3.1 告别裸 `lock()`：三大 RAII 锁守卫（`<mutex>`）

为了保护共享数据不被多线程同时踩踏，最直观的工具是 `<mutex>` 头文件中的**互斥量 `std::mutex`（Mutual Exclusion）**：同一时刻只允许一个线程成功上锁进入**临界区（Critical Section）**，其余试图加锁的线程会自动挂起等待，直到持锁者解锁。

但正如第 13 章所强调的，**业务代码严禁直接手写 `mtx.lock()` 和 `mtx.unlock()`**——万一临界区中间提前 `return` 或抛异常，互斥锁将永远无法解开，所有等待线程当场永久卡死！我们一律使用标准库提供的**三大 RAII 锁守卫**：

| RAII 锁守卫类型 | 核心能力与开销 | 工程首选场景 |
| :--- | :--- | :--- |
| **`std::lock_guard<std::mutex>`** | 极简零额外开销：构造即 `lock()`，析构即 `unlock()`；不可复制、不可移动、不可中途提前解锁 | 90% 的常规单锁临界区保护（配合局部 `{}` 块控制锁粒度） |
| **`std::unique_lock<std::mutex>`** | 灵活全能：支持中途手动 `unlock()` 提前放锁、延迟加锁（`std::defer_lock`）及所有权移动 | **配合 `std::condition_variable` 睡眠等待**，或拷贝出数据后需在耗时计算前提前释放锁 |
| **`std::scoped_lock`（C++17）** | 变参多锁守卫：内置防死锁退避算法，**一次性安全锁住任意多把互斥量**（单锁时亦可直接写 `std::scoped_lock lock(mtx);`） | 需要同时操作两个独立受锁保护的对象（如双臂协同状态交换、跨缓冲区搬移） |

### 3.2 死锁（Deadlock）是怎么炼成的？用 `std::scoped_lock` 一招化解

设想双臂协作机器人需要把左臂 `left_arm` 的负载配额转移给右臂 `right_arm`，两只手臂各有一把互斥锁：

- **线程 1** 先锁住了 `left.mtx`，正准备去锁 `right.mtx`；
- 同一微秒，**线程 2** 反向转账，先锁住了 `right.mtx`，正准备去锁 `left.mtx`。

结果双方各攥着对方急需的钥匙互不相让，永远停摆——这就是致命的**死锁（Deadlock）**！

在 C++17 中，只需把分步加锁替换为一行 **`std::scoped_lock lock(from.mtx, to.mtx);`**，标准库底层会自动采用死锁避免协议（尝试加锁失败时主动退让重来），无论两个线程传参顺序如何颠倒都绝不会死锁：

```cpp
#include <cassert>
#include <iostream>
#include <mutex>
#include <thread>

struct ArmQuota {
    std::mutex mtx;
    int power_watts{100};
};

void transfer_power(ArmQuota& from, ArmQuota& to, int watts) {
    // C++17 std::scoped_lock：一次性原子化锁住两把互斥锁，彻底免疫加锁顺序颠倒引发的死锁！
    std::scoped_lock lock(from.mtx, to.mtx);
    if (from.power_watts >= watts) {
        from.power_watts -= watts;
        to.power_watts += watts;
    }
}

int main() {
    ArmQuota left, right;
    {
        std::jthread t1([&left, &right] {
            for (int i = 0; i < 200; ++i) transfer_power(left, right, 1);
        });
        std::jthread t2([&left, &right] {
            for (int i = 0; i < 200; ++i) transfer_power(right, left, 1); // 反向加锁依然绝对安全！
        });
    }
    assert(left.power_watts + right.power_watts == 200);
    std::cout << "总功率守恒 = " << (left.power_watts + right.power_watts) << " W\n";
    return 0;
}
```

（小提示：上面示例里 `std::jthread` 参数中写的 `[&left, &right] { ... }` 是 C++ 的就地匿名小函数——**Lambda 表达式**，方括号里的 `&left` 表示按引用借用外部变量 `left` 供花括号内的代码使用；下一章 [15 · 现代 C++ 常用特性](./15-Modern-Features.md) 将为你完整拆解它的全部语法！）

### 3.3 实时并发工程的防死锁与低抖动四准则

1. **多锁必用 `std::scoped_lock`**：绝不分多行先后锁多把锁；若受限于接口无法一次锁完，全系统必须严格按固定全局顺序加锁。
2. **临界区极度精简（纳秒级进出）**：锁里面只做纯粹的内存字段读写或指针交换！**严禁攥着互斥锁去做磁盘写日志、网络收发、睡眠等待或复杂矩阵求逆**——否则低优先级日志线程一旦抱住锁去写硬盘，会把等待同一把锁的 1 kHz 实时控制线程拖死几十毫秒！
3. **严禁持锁调用未知外部回调**：外部函数内部可能反过来再次请求当前这把锁（普通 `std::mutex` 不允许同一线程重复加锁，二次加锁即当场自死锁或 UB）或违反全局锁序。
4. **能用局部副本就提前放锁**：在临界区里把共享数据拷到栈上局部变量后，立刻结束 `{}` 块或调 `unique_lock::unlock()`，随后无锁执行重计算。

---

## 4. 线程间唤醒协作：`std::condition_variable` 与虚假唤醒防护

### 4.1 告别空烧 CPU 的死循环轮询

假设日志落盘线程正在等待上游传感器推入新数据。如果消费者写一个死循环不停加锁查队列是否为空，这颗 CPU 核心的使用率会瞬间飙到 100% 白白发热，还疯狂争抢互斥锁阻碍生产者写入。

`<condition_variable>` 头文件中的**条件变量 `std::condition_variable`** 专为“条件尚未满足时让出 CPU 安静休眠，条件满足时被精准叫醒”而生。它的标准配合搭档必须是 **`std::unique_lock<std::mutex>`**（因为睡眠瞬间需要底层自动临时解开互斥锁，醒来返回前又要自动重新锁上，`lock_guard` 没有中途解锁能力）：

```cpp
// 消费者端标准黄金模板
std::unique_lock<std::mutex> lock(mtx);
cv.wait(lock, [&queue, &stopped] { return !queue.empty() || stopped; });
```

让我们手把手看清 `cv.wait(lock, predicate)` 在底层自动完成的精妙三步曲：

1. 先调用后面的判断小函数（称为**谓词 Predicate**）：如果队列里已经有数据（返回 `true`），根本不睡觉，直接往下走！
2. 如果队列为空（返回 `false`），`wait` **在同一个原子步骤内解开 `lock` 并把当前线程挂起睡眠**（此时生产者才能顺利拿到 `mtx` 往队列里塞数据，随后调用 `cv.notify_one()` 敲铃唤醒一个睡眠线程，或 `cv.notify_all()` 唤醒全部等待线程）。
3. 睡眠线程被铃声叫醒后，`wait` 先自动重新锁住 `lock`，**再次运行谓词检查条件是否真的满足**——若仍不满足则继续回去睡，只有真满足时才带着已上锁的 `lock` 安全返回！

### 4.2 为什么绝不能用裸 `if` 代替谓词？（虚假唤醒与信号截胡）

许多新手图省事写成：`if (queue.empty()) { cv.wait(lock); }`，这在多核生产环境中是一颗必爆雷，原因有二：

1. **操作系统虚假唤醒（Spurious Wakeup）**：出于 Linux `futex` 等底层内核原语的性能设计，POSIX 与 C++ 标准明确允许处于 `wait` 睡眠中的线程**在没有任何人调用 `notify` 的情况下偶尔无故醒来**！
2. **多消费者并发截胡**：生产者推入 1 帧数据并敲铃，在被唤醒的线程 A 排队重抢互斥锁的微秒间隙，刚刚路过的线程 B 抢先一步拿锁把那唯一 1 帧取走了——等线程 A 终于拿到锁从裸 `wait(lock)` 往下走时，队列早已再次变空！

坚持使用带谓词重载 `cv.wait(lock, pred)`（底层等价于 `while (!pred()) cv.wait(lock);`），就能一劳永逸地免疫这两大陷阱。此外，生产者在修改完共享状态后，既可以在持锁时也可以在花括号放锁后调用 `cv.notify_one()`；先放锁再 `notify` 能避免消费者刚醒来又立刻撞上尚未解开的锁而二次休眠。

---

## 5. 轻量级无锁基石：`std::atomic` 与异步任务通道

### 5.1 `std::atomic<T>`（`<atomic>`）：硬件级不可分割读写

如果跨线程共享的不是复杂容器，仅仅是一个急停布尔开关 `bool`、一个帧序号 `uint64_t` 或状态枚举，动用 `std::mutex` 让内核挂起线程就显得杀鸡用牛刀了。`<atomic>` 头文件提供的 **`std::atomic<T>`** 直接映射到 CPU 硬件底层的原子机器指令（如 ARM64 的 `LDAPR`/`STLR` 或 x86 的 `LOCK XADD`），无需互斥锁即可彻底根除 Data Race：

```cpp
#include <atomic>
#include <cassert>
#include <iostream>

int main() {
    std::atomic<bool> emergency_stop{false};
    std::atomic<int> packet_count{0};

    packet_count.fetch_add(1);     // 原子加 1（等价于 ++packet_count），返回修改前的旧值 0
    emergency_stop.store(true);    // 原子写入新状态
    bool halted = emergency_stop.load(); // 原子读取当前状态

    assert(packet_count.load() == 1 && halted == true);
    std::cout << "包计数=" << packet_count.load() << ", 急停=" << halted << "\n";
    return 0;
}
```

注意：**`std::atomic<T>` 不可拷贝也不可移动**（因为“读源原子变量再写目标原子变量”无法合并成单条硬件原子指令），跨函数传递时必须按引用 `std::atomic<bool>&` 传递。此外，`std::atomic` 还提供无锁数据结构的核心基石 **`compare_exchange_weak` / `compare_exchange_strong`（CAS，比较并交换）**：只有当内存当前值等于预期旧值时才原子替换为新值，否则更新预期值并返回 `false`。

### 5.2 内存序（Memory Order）三层直观入门

调用 `load()` 和 `store()` 时，底层默认使用最严格、最省心的 **`std::memory_order_seq_cst`（顺序一致性）**——保证全局所有线程看到一致的操作先后顺序，零心智负担。在对纳秒延迟锱铢必较的硬实时控制环中，你还会见到两档轻量级内存序（详见 [07 · 并发与内存模型](../modern/07-Concurrency-and-Memory-Model.md)）：

- **`std::memory_order_relaxed`**：只保证当前这一个变量自身的读写不可撕裂，不附带跨变量的指令防重排屏障，适合单纯的监控指标累加器。
- **配对使用的 `memory_order_release`（写入端）与 `memory_order_acquire`（读取端）**：生产者先把传感器结构体填好，最后用 `ready.store(true, std::memory_order_release)` 插下发布旗帜；消费者用 `if (ready.load(std::memory_order_acquire))` 看到旗帜为真时，硬件保证生产者此前写入的所有传感器字段对消费者 100% 完整可见！

### 5.3 单次异步结果与异常回传：`<future>` 家族速览

前文提到普通 `std::thread` 无法直接拿到函数的 `return` 返回值，且线程内未捕获异常会直接轰掉进程。若需要启动一个后台一次性重计算任务（如全局地图构建或逆运动学批量离线求解）并取回返回值或异常，可使用 `<future>` 头文件：

```cpp
#include <future>
#include <iostream>

double compute_path_cost(double dist_m) {
    if (dist_m < 0.0) {
        throw -1; // 异步任务内抛出的异常会被自动捕获封存进 future 通道！
    }
    return dist_m * 1.25;
}

int main() {
    // 显式指定 std::launch::async 强制立即在后台新线程启动执行！
    std::future<double> fut = std::async(std::launch::async, compute_path_cost, 4.0);
    // 主线程可在此并行做其他初始化工作...
    double cost = fut.get(); // 阻塞等待结果就绪并取回（若后台抛了异常，会在 get() 处原样重新抛出；只能调一次 get！）
    std::cout << "规划路径代价 = " << cost << "\n";
    return 0;
}
```

使用 `<future>` 请留意两个工程细节：**第一**，调用 `std::async` 时若省略第一个策略参数，标准库可能选择惰性策略 `std::launch::deferred`（直到你调 `fut.get()` 时才在当前线程同步算，根本没开新线程），因此需要真并发时务必写明 **`std::launch::async`**；**第二**，如果把 `std::async(...)` 的返回值丢弃不赋给变量，该临时 `future` 在当前语句分号处析构时会立刻阻塞等待任务跑完，瞬间退化成串行执行！若需在自定义线程中手动兑现结果，则可配对使用 `std::promise<T>`（写入端 `set_value`）与 `std::future<T>`（读取端 `get`）。

---

## 6. 具身综合实战微核：50 Hz 视觉规划与 1000 Hz 关节插值双线程控制器

现在，我们将本章全部核心武器——**C++20 `std::jthread` 自动汇合、`std::ref` 引用传参、`std::mutex` 极短临界区快照、带谓词的 `std::condition_variable` 跨线程握手，以及 `std::atomic<bool> estop` 无锁硬件级急停标志**——融合成一套经典的**具身机器人双频异步协同控制微核**！

在真实机器人中，视觉大模型或相机跟踪跑在较慢的 `50 Hz`（每 `20 ms` 产出一个离散目标角），而底层电机伺服环必须跑在平滑的 `1000 Hz`（每 `1 ms` 推进一步限速插值，即每帧视觉周期内跑 `20` 个插值微步）。一旦激光雷达或视觉在第 3 帧突然发现障碍物闯入 `0.25 m` 禁区，立刻拨动原子急停开关 `estop.store(true)`，1000 Hz 伺服线程在微秒内感知并原地锁死关节！

```cpp
#include <algorithm>
#include <atomic>
#include <condition_variable>
#include <functional>
#include <iomanip>
#include <iostream>
#include <mutex>
#include <thread>

struct SharedTargetBuffer {
    std::mutex mtx;
    std::condition_variable cv;
    double target_q_rad{0.0};
    int published_frame{0};
    int processed_frame{0};
    bool vision_done{false};
};

// 1. 50 Hz 视觉目标规划线程：发布目标关节角，遇近距障碍物立即触发原子急停
void vision_planner_thread(SharedTargetBuffer& buf, std::atomic<bool>& estop) {
    const double targets_rad[3] = {0.10, 0.30, 0.50};
    const double obstacle_dist_m[3] = {1.20, 0.85, 0.12}; // 第 3 帧障碍物仅距 0.12 m！

    for (int frame = 1; frame <= 3; ++frame) {
        if (obstacle_dist_m[frame - 1] < 0.25) {
            estop.store(true, std::memory_order_release); // 原子拉响急停！
            {
                std::lock_guard<std::mutex> guard(buf.mtx);
                buf.vision_done = true;
                // 教学演示借锁保证终端输出行序确定；真实高频热路径应使用异步无锁日志队列
                std::cout << "[Vision 50Hz] 第 " << frame << " 帧检测到近距障碍 ("
                          << obstacle_dist_m[frame - 1] << " m)，已触发原子急停 estop=true！\n";
            }
            buf.cv.notify_all();
            return;
        }

        {
            std::lock_guard<std::mutex> guard(buf.mtx);
            buf.target_q_rad = targets_rad[frame - 1];
            buf.published_frame = frame;
            std::cout << "[Vision 50Hz] 发布第 " << frame << " 帧目标角: "
                      << buf.target_q_rad << " rad\n";
        }
        buf.cv.notify_one();

        // 同步等待 1000 Hz 伺服线程跑完本帧对应的 20 个 1 ms 微步
        std::unique_lock<std::mutex> lock(buf.mtx);
        buf.cv.wait(lock, [&buf, frame, &estop] {
            return buf.processed_frame >= frame || estop.load(std::memory_order_acquire);
        });
    }
}

// 2. 1000 Hz 关节伺服插值线程：拷贝目标快照后立刻放锁，无锁执行 20 次限速微步插值
void servo_interpolator_thread(SharedTargetBuffer& buf,
                               std::atomic<bool>& estop,
                               double& q_curr_rad) {
    const double max_step_rad = 0.004; // 单步 1 ms 最大允许转动 0.004 rad（即限速 4.0 rad/s）
    int last_frame = 0;

    while (true) {
        double local_target = 0.0;
        {
            std::unique_lock<std::mutex> lock(buf.mtx);
            buf.cv.wait(lock, [&buf, last_frame, &estop] {
                return buf.published_frame > last_frame ||
                       buf.vision_done ||
                       estop.load(std::memory_order_acquire);
            });

            if (estop.load(std::memory_order_acquire)) {
                std::cout << "[Servo  1kHz] 捕获急停信号！立即切断输出，锁死在 q="
                          << q_curr_rad << " rad\n";
                return;
            }
            if (buf.vision_done && buf.published_frame == last_frame) {
                return;
            }
            local_target = buf.target_q_rad;
            last_frame = buf.published_frame;
        } // 关键工程细节：拷贝出 local_target 后立即退出临界区释放锁，插值运算全程不持锁！

        for (int tick = 0; tick < 20; ++tick) {
            if (estop.load(std::memory_order_acquire)) {
                return;
            }
            double err = local_target - q_curr_rad;
            double delta = std::clamp(err, -max_step_rad, max_step_rad);
            q_curr_rad += delta;
        }

        {
            std::lock_guard<std::mutex> guard(buf.mtx);
            buf.processed_frame = last_frame;
            std::cout << "[Servo  1kHz] 完成第 " << last_frame
                      << " 帧 (20 ticks) 插值 -> 当前 q=" << q_curr_rad << " rad\n";
        }
        buf.cv.notify_one();
    }
}

int main() {
    std::cout << std::fixed << std::setprecision(4);
    SharedTargetBuffer buffer;
    std::atomic<bool> estop{false};
    double joint_q_rad = 0.0;

    {
        // C++20 std::jthread 离开花括号自动安全 join；左值引用参数必须用 std::ref 包装
        std::jthread servo(servo_interpolator_thread,
                           std::ref(buffer), std::ref(estop), std::ref(joint_q_rad));
        std::jthread vision(vision_planner_thread,
                            std::ref(buffer), std::ref(estop));
    }

    std::cout << "[System     ] 双线程已安全汇合，最终关节角=" << joint_q_rad
              << " rad | estop=" << std::boolalpha << estop.load() << "\n";
    return 0;
}
```

编译并开启 ThreadSanitizer 动态并发审计验证：

```bash
clang++ -std=c++20 -Wall -Wextra -Wpedantic -fsanitize=thread dual_rate_servo.cpp -o dual_rate_servo
./dual_rate_servo
```

终端精确输出（零竞争告警）：

```text
[Vision 50Hz] 发布第 1 帧目标角: 0.1000 rad
[Servo  1kHz] 完成第 1 帧 (20 ticks) 插值 -> 当前 q=0.0800 rad
[Vision 50Hz] 发布第 2 帧目标角: 0.3000 rad
[Servo  1kHz] 完成第 2 帧 (20 ticks) 插值 -> 当前 q=0.1600 rad
[Vision 50Hz] 第 3 帧检测到近距障碍 (0.1200 m)，已触发原子急停 estop=true！
[Servo  1kHz] 捕获急停信号！立即切断输出，锁死在 q=0.1600 rad
[System     ] 双线程已安全汇合，最终关节角=0.1600 rad | estop=true
```

---

## 7. 具身连接点：从本章通往机器人技术栈

- **谓词回调与现代闭包语法**：本章在 `cv.wait` 中初露锋芒的 `[&] { ... }` 语法，将在下一章 [15 · 现代 C++ 常用特性](./15-Modern-Features.md) 中系统展开捕获模式与悬垂陷阱剖析。
- **从互斥锁双缓冲迈向硬实时无锁 SPSC 双缓冲**：当 1 kHz 甚至 4 kHz 硬实时线程连互斥锁的极小优先级反转风险都不愿承担时，我们将升级为基于 `std::atomic` 索引切换的**无锁单生产者-单消费者（SPSC）双缓冲 / 环形队列**，详见 [实时控制与 C++20](../../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 与 [07 · 并发与内存模型](../modern/07-Concurrency-and-Memory-Model.md)。
- **多线程执行器与回调组调度**：在 [ROS 2、DDS 与控制架构](../../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 中，`MultiThreadedExecutor` 与 `MutuallyExclusive` / `Reentrant` 回调组正是对本章线程池、互斥锁与重入边界的框架级封装。

---

## 8. 常见误区

- **以为线程函数已经跑完了就不必调 `join()`**：只要未调用过 `join()` 或 `detach()`，`std::thread::joinable()` 就一直为 `true`，析构时 100% 触发 `std::terminate()` 强杀进程；局部线程请优先使用 C++20 `std::jthread`。
- **随手调 `detach()` 解决生命周期报错**：分离后的后台线程一旦解引用已退出的主调函数栈变量或已销毁对象成员 `this`，就会引发极难复现的随机崩溃。
- **向 `std::thread` 传递引用参数时漏写 `std::ref`**：`std::thread` 默认按值拷贝所有实参，漏写 `std::ref` 要么编译失败，要么在能绑定的场合静默修改了无关副本。
- **把 `volatile` 当成轻量级 `std::atomic` 用**：`volatile` 在 C++ 中完全不具备原子性与跨核内存同步语义，并发共享变量用 `volatile` 依然是 Data Race（UB）。
- **使用 `condition_variable::wait` 时不传谓词（或只在外层套 `if`）**：无法抵御操作系统虚假唤醒（Spurious Wakeup）与多消费者信号抢占，极易导致从空队列弹元素越界。
- **攥着 `std::mutex` 执行磁盘写文件或网络请求**：慢速 I/O 会把等待同一把锁的高频实时控制线程拖入毫秒级卡顿抖动。

---

## 小结

- C++ 线程直接映射为无 GIL 的操作系统内核线程，共享进程内存；`std::thread` 析构前必须消除 `joinable()` 状态，C++20 **`std::jthread`** 通过 RAII 自动请求停止并汇合，跨线程传引用需显式使用 `std::ref` / `std::cref`。
- 无同步并发读写同一非原子内存直接构成 **Data Race（语言级未定义行为 UB）**；开发测试应常规开启 `-fsanitize=thread`（TSan）动态排查。
- 临界区保护一律使用 RAII 锁守卫：单锁常规用 `std::lock_guard`，配合条件变量或提前放锁用 `std::unique_lock`，同时锁多把互斥量用 C++17 **`std::scoped_lock`** 根除死锁。
- 等待事件使用带谓词的 `cv.wait(lock, pred)` 防御虚假唤醒；简单状态标志与高频计数器优先采用无锁硬件原子类型 **`std::atomic<T>`**，单次异步结果与异常回传使用 `std::async(std::launch::async, ...)` 与 `std::future`。

---

## 练习与参考答案

1. **为什么创建 `std::thread t(work);` 后，哪怕 `work()` 早已执行结束，若主函数在调用 `t.join()` 前因某处 `if` 分支提前 `return`，整个程序也会立即崩溃？应如何根治？**
   - **参考答案**：`std::thread` 是否处于 `joinable()` 状态取决于是否显式调用过 `join()` 或 `detach()`，与底层线程函数是否执行完毕无关。提前 `return` 触发 `t` 析构时，因 `t.joinable() == true`，标准规定析构函数必定调用 `std::terminate()` 强行终止进程。根治方法是改用 C++20 `std::jthread`（析构时自动安全 `join`）。
2. **两个线程并发对普通 `int count = 0;` 执行 1000 次 `++count;`，本机连续运行 5 次碰巧都输出 `2000`，能否说明代码正确？改成 `volatile int count = 0;` 能修复吗？**
   - **参考答案**：均不能。无同步并发读写普通 `int` 属于 C++ 标准定义的 Data Race（未定义行为 UB），本机碰巧算出 `2000` 只是负载轻未发生流水线碰撞，高负载或开编译优化后随时会丢数甚至卡死。`volatile` 仅禁止编译器省略外设内存读写，既不能把“读—改—写”三步变成原子指令，也不提供多核缓存同步屏障；必须改用 `std::atomic<int>` 或 `std::mutex` 保护。
3. **消费者线程等待队列数据时写成 `if (q.empty()) { cv.wait(lock); } auto x = q.front();`，在真实多核系统上为什么会偶发崩溃？标准写法是什么？**
   - **参考答案**：操作系统内核允许发生无通知的**虚假唤醒（Spurious Wakeup）**，且在多消费者场景下其他线程可能抢先取走刚放入的元素；外层用 `if` 只检查一次，醒来后直接往下执行 `q.front()` 就会访问空队列触发 UB。标准写法是传入谓词 `cv.wait(lock, [&q] { return !q.empty(); });`，内部自动通过 `while` 循环复核条件。
4. **函数 `transfer(Account& a, Account& b)` 内部先后写了两行：`std::lock_guard<std::mutex> l1(a.mtx);` 和 `std::lock_guard<std::mutex> l2(b.mtx);`。当线程 1 调用 `transfer(x, y)` 的同时线程 2 调用 `transfer(y, x)` 会发生什么？如何用一行现代 C++ 代码修复？**
   - **参考答案**：会发生经典**死锁（Deadlock）**——线程 1 锁住 `x.mtx` 等 `y.mtx`，线程 2 锁住 `y.mtx` 等 `x.mtx`，双方永久卡死。修复方式是用一行 C++17 `std::scoped_lock lock(a.mtx, b.mtx);` 替换两行分步加锁，利用内置死锁避免算法一次性安全锁定两把互斥量。

---

## 参考与来源

- [cppreference — Thread support library (`std::thread`, `std::jthread`, `std::mutex`, `std::condition_variable`)](https://en.cppreference.com/w/cpp/thread)
- [cppreference — Memory model and data races](https://en.cppreference.com/w/cpp/language/memory_model)
- [cppreference — Atomic operations library (`std::atomic`)](https://en.cppreference.com/w/cpp/atomic)
- [cppreference — `std::scoped_lock` (C++17)](https://en.cppreference.com/w/cpp/thread/scoped_lock)
- [C++ Core Guidelines — CP: Concurrency and Parallelism](https://isocpp.github.io/CppCoreGuidelines/CppCoreGuidelines#S-concurrency)
