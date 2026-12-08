# 07 · 并发、同步与内存模型

> **学习目标**：深化掌握 C++11–C++20 标准并发原语（`std::thread` / `std::jthread`、`std::scoped_lock`、带谓词 `std::condition_variable`、`std::future` / `std::promise` / `std::packaged_task`）的 RAII 生命周期契约；从编译器重排与多核 ARM/x86 写缓冲硬件本质出发，吃透 Data Race 未定义行为判据与 `volatile` 误区；全面掌握 `std::atomic`、进度保证三层级（Blocking / Lock-Free / Wait-Free）、CAS（`compare_exchange_weak/strong`）重试范式，以及基于“信箱投递隐喻”的 C++ 内存模型（`relaxed`、`acquire/release` Happens-Before 屏障与默认 `seq_cst`），亲手实现零互斥锁阻塞的实时控制单生产者—单消费者（SPSC）无锁环形队列。

> **前置建议**：请先完成 [03 · Lambda、移动语义与完美转发](./03-Runtime-Enhancements.md)、[05 · 智能指针与内存管理](./05-Smart-Pointers-and-Memory.md)、[13 · 内存管理与对象生命周期](../core/13-Memory-Management.md) 与 [14 · 多线程基础](../core/14-Multithreading.md)；跨学科背景可参考 [12 · 并发、异步与多进程](../../python-core/12-Concurrency.md)、[02 · 计算机体系结构与操作系统](../../cs-foundations/02-计算机体系结构与操作系统.md) 与 [03 · 并发并行与编程语言](../../cs-foundations/03-并发并行与编程语言.md)。

---

## 1. 跨越“在我的电脑上能跑”：真并行线程与 RAII 生命周期

### 1.1 跨语言双生认知：告别 GIL 温室，直面多核裸金属

在 Python 篇中你学过，标准 CPython 解释器内部有一把**全局解释器锁（GIL）**——同一时刻只允许一个线程执行 Python 字节码，这虽然限制了纯 Python 多线程榨干多核 CPU 的能力，却也在无意间替初学者挡住了大量底层内存撕裂事故。

踏入 C++ 的世界，一切温室保护全部撤除：**每一个 `std::thread` 都是一条由操作系统内核直接调度的原生硬件执行流**，真正同时运行在不同的物理 CPU 核心上。在现代人形机器人车载计算单元（如搭载 12 核 ARM64 CPU 的 **NVIDIA Jetson AGX Orin**）中，C++ 并发架构承担着生死攸关的异构协同：

- **感知与推理线程（30–60 Hz）**：预处理多路深度相机点云与视觉编码特征；
- **全身运动规划线程（100–200 Hz）**：在线求解模型预测控制（MPC）或全身逆动力学轨迹；
- **实时关节伺服线程（1000 Hz 硬实时）**：每 `1 ms` 准时向 EtherCAT / CAN-FD 总线收发全部关节力矩指令，绝不允许被任何锁争用挂起超过数十微秒！

### 1.2 第一阶深化：`std::thread` 铁律与 C++20 `std::jthread`

回顾 `core/14` 的线程基础，`std::thread` 有一条极其严厉的析构铁律：**如果一个 `std::thread` 对象在析构时仍处于 `joinable() == true` 状态（即既没调 `.join()` 等待汇合，也没调 `.detach()` 分离），标准库会无条件立即调用 `std::terminate()` 强杀整个进程**——哪怕后台线程函数其实早已跑完了最后一行代码！

为什么不能为了省事随手调 `.detach()`？因为脱离管控的后台线程极易在主调函数返回弹栈后，继续通过引用访问早已销毁的局部栈变量（致命 Use-After-Free）。为了把线程本身也彻底纳入 RAII 轨道，**C++20 正式引入了 `<thread>` 中的 `std::jthread`（Joining Thread）**：

1. **析构自动汇合**：离开作用域时若仍 `joinable()`，析构函数会自动先发出停止请求，再调用 `join()` 安全等待线程退出，彻底告别异常分支漏写 `join()` 引发的崩溃；
2. **内建协作式停止令牌（`std::stop_token`）**：线程入口函数若在首个参数位置声明接收 `std::stop_token`，外部调用 `worker.request_stop()`（或 `jthread` 析构）时，线程内部即可优雅感知退出信号并安全收尾：

```cpp
#include <chrono>
#include <iostream>
#include <thread>

int main() {
    {
        // C++20 std::jthread：自动注入 stop_token，离开花括号自动 request_stop() + join()
        std::jthread watchdog([](std::stop_token stoken) {
            int beat = 0;
            while (!stoken.stop_requested() && beat < 3) {
                std::cout << "[Watchdog] heartbeat #" << ++beat << "\n";
                std::this_thread::sleep_for(std::chrono::milliseconds(5));
            }
        });
    } // 此处确定性自动阻塞等待 watchdog 安全跑完，绝不触发 std::terminate！
    std::cout << "[Main] Watchdog joined cleanly.\n";
    return 0;
}
```

---

## 2. RAII 阻塞同步深化：多锁防死锁、条件变量与异步 `future`

### 2.1 第一阶精讲：锁守卫三剑客的精准选型

永远不要在业务代码里手写裸 `mtx.lock()` 与 `mtx.unlock()`——一旦临界区中间发生提前 `return` 或抛出异常，未释放的互斥锁就会让整台机器人永久死锁。标准库提供了三款职责分明的 RAII 锁守卫模板：

| RAII 锁守卫类型 | 引入标准 | 核心能力与底层开销 | 工程选型黄金法则 |
| :--- | :--- | :--- | :--- |
| `std::lock_guard<M>` | C++11 | 构造即上锁、析构即解锁；不可移动、不可中途解锁，**零额外状态开销** | **单把锁、整段作用域保护**时的极简首选 |
| `std::scoped_lock<Ms...>` | C++17 | 支持传入 `0` 到任意多把互斥锁；多锁时底层调用**免死锁回退算法 `std::lock()`** | **同时锁两把及以上互斥锁**时的唯一标准写法（亦可替代单锁 `lock_guard`） |
| `std::unique_lock<M>` | C++11 | 内部多存一个 `bool owns` 标志；支持延迟加锁 `defer_lock`、中途手动 `unlock()`、移动转移所有权 | **配合 `std::condition_variable`** 或需在耗时的非共享 I/O 前提前手动解锁时使用 |

看一个经典的多锁死锁拯救场景：若线程 1 先锁 `imu_mtx` 再锁 `odom_mtx`，而线程 2 先锁 `odom_mtx` 再锁 `imu_mtx`，高并发下必会互相卡死。改用 C++17 **`std::scoped_lock`** 一行即可根除死锁：

```cpp
// 无论两个线程传入互斥锁的参数顺序如何，std::scoped_lock 内部均采用免死锁探测协议原子获取双锁！
std::scoped_lock guard{imu_mtx, odom_mtx};
```

### 2.2 第一阶精讲：为什么 `condition_variable::wait` 必须带谓词？

当后台日志落盘线程等待新数据时，如果写 `while (!ready) {}` 死循环空转，会白白吃满一颗 CPU 核心并导致机载散热风扇狂转。**`std::condition_variable`（条件变量）** 允许线程在条件未满足时让出 CPU 进入内核睡眠，直到生产端拍醒它。

标准工程写法只有一种——**搭配 `std::unique_lock` 并传入布尔谓词 Lambda**：

```cpp
#include <condition_variable>
#include <iostream>
#include <mutex>
#include <string>
#include <thread>

int main() {
    std::mutex mtx;
    std::condition_variable cv;
    std::string shared_map_path;
    bool map_ready = false;

    std::jthread loader([&] {
        std::unique_lock<std::mutex> lock{mtx};
        // 必须传入谓词 Lambda！内部等价于：while (!pred()) { wait(lock); }
        cv.wait(lock, [&] { return map_ready; });
        std::cout << "[Loader] Map loaded from: " << shared_map_path << "\n";
    });

    {
        std::scoped_lock lock{mtx};
        shared_map_path = "/opt/robot/maps/lab_floor1.pcd";
        map_ready = true;
    } // 最佳实践：先离开作用域释放互斥锁，再调用 notify_one()！
    cv.notify_one();
    return 0;
}
```

初学者最容易犯的大忌是不传第二个谓词参数，直接写裸 `cv.wait(lock);`。这在真实操作系统上会踩中两颗大雷：

1. **错过早期通知（Lost Wakeup）**：如果生产端手快，在消费端还没执行到 `cv.wait(lock)` 之前就已经修改了 `map_ready = true` 并调用完了 `notify_one()`，信号在空气中消散，后到的无谓词 `cv.wait(lock)` 将**永远沉睡死锁**！而带谓词版本进门先查 `map_ready`，发现已是 `true` 就直接放行，根本不睡。
2. **操作系统虚假唤醒（Spurious Wakeup）**：出于 Linux `futex` 与 POSIX 内核调度的性能优化设计，睡眠中的线程即使在**没有任何人调用 `notify`** 的情况下，也可能偶尔被内核信号意外拍醒！带谓词版本醒来重获锁后会立刻在 `while` 循环里复核 `map_ready`，若仍为 `false` 自动继续回去睡觉，坚不可摧。

（小技巧：生产端修改完 `map_ready = true` 后，**先合上花括号释放锁，再调用 `cv.notify_one()`**，能避免消费端刚被唤醒就撞上尚未松开的互斥锁而又被迫二次挂起。）

### 2.3 第一阶精讲：单次异步结果通道 `future`、`promise` 与 `packaged_task`

如果你不想手动维护一套 `mutex + condition_variable + bool + 结果变量` 四件套，只是想让后台线程算出一个值（比如离线碰撞网格预热或逆运动学批量初值求解）并传回主线程，`<future>` 提供了干净的**单次单向管道**：

- **`std::promise<T>`（写端承诺契约）** 与 **`std::future<T>`（读端提货凭据）**：通过 `auto fut = prom.get_future();` 配对生成；工作线程调用 `prom.set_value(val)`（或捕获异常填入 `prom.set_exception(...)`），主线程调用 **`fut.get()`** 阻塞等待并提走结果（注：`fut.get()` 采用移动语义提取，**一生只能调用一次**！）。
- **`std::packaged_task<R(Args...)>`**：自动把任意可调用函数包装成自带 `promise` 的任务对象，任务内若抛出未捕获异常会自动存进共享状态，待主线程调 `fut.get()` 时在主线程原样重抛！
- **`std::async(std::launch::async, fn)`**：一行启动异步任务并返回 `future`。**务必显式写明 `std::launch::async` 策略**——若省略首参，默认策略是 `async | deferred`，标准库有权偷懒不开新线程，直到你调 `.get()` 那一刻才在当前线程同步阻塞计算！

看一段 `std::packaged_task` 搭配 `std::jthread` 实现跨线程任务移交与异常透传的完整示范：

```cpp
#include <future>
#include <iostream>
#include <stdexcept>
#include <thread>

int main() {
    std::packaged_task<double(double)> ik_task([](double target_x) {
        if (target_x > 0.80) {
            throw std::out_of_range("Target exceeds workspace radius!");
        }
        return target_x * 1.5;
    });

    // 1. 必须在 std::move 移交任务之前提前取出 future 提货凭据
    std::future<double> fut = ik_task.get_future();
    std::jthread worker(std::move(ik_task), 0.95);

    try {
        // 2. 阻塞等待结果；工作线程内部抛出的异常会在此处跨线程原样重抛！
        //    且得益于 std::jthread，即使异常跳入 catch 块，工作线程依然会被安全自动 join！
        double q = fut.get();
        std::cout << "Solved q = " << q << "\n";
    } catch (const std::out_of_range& e) {
        std::cout << "[FutureException] Caught on main thread: " << e.what() << "\n";
    }
    return 0;
}
```

### 2.4 第三阶具身禁令：为什么 1 kHz 实时环严禁碰 `std::mutex`？

既然 `std::mutex` 这么稳妥，为什么机器人 1 kHz 关节伺服控制环里把 `mutex.lock()` 视为洪水猛兽？因为操作系统互斥锁会导致致命的**优先级反转（Priority Inversion）与不可预测调度抖动**——一旦低优先级的日志打印线程恰好拿走了锁并被操作系统时间片切走，高优先级的 1 kHz 电机实时线程撞上这把锁就会被内核挂起数毫秒，轻则关节力矩断流剧烈震颤，重则直接触发驱动器看门狗急停抱闸！

要在**零锁挂起**的前提下跨线程安全交换最新传感器与控制数据，我们必须深入硬件底层，解锁 `std::atomic` 与 C++ 内存模型。

---

## 3. 硬件乱序真相、Data Race 与 `volatile` 迷思

### 3.1 预测误差冲击：一段在 x86 上跑十万次全对、在机器人 ARM 上却崩盘的代码

请仔细审视下面这段直觉上无比自然的跨线程代码——线程 1 先填好传感器读数 `torque_nm = 12.5`，再立起标志 `ready = true`；线程 2 等看到 `ready == true` 后读取 `torque_nm`：

```cpp
// 灾难反例：普通非原子变量跨线程无锁通信（100% 未定义行为 UB！）
double torque_nm = 0.0;
bool ready = false;

void sensor_thread() {
    torque_nm = 12.5; // (1) 先写数据
    ready = true;     // (2) 后置就绪标志
}

void servo_thread() {
    while (!ready) {} // (3) 等待就绪标志
    // (4) 惊悚时刻：在多核 ARM64（如 Jetson Orin）上，这里完全可能读出 torque_nm == 0.0！
}
```

几乎所有初学者看到这个结论都会难以置信：*“代码明明白纸黑字先写了第 `(1)` 行再写第 `(2)` 行，怎么可能已经看到了 `ready == true`，却读出旧的 `torque_nm == 0.0`？！”*

### 3.2 第二阶体系结构真相：编译器重排与多核 CPU 写缓冲器（Store Buffer）

罪魁祸首来自现代计算机追求极致单核速度的两层合法“障眼法”：

1. **编译器的单线程 `as-if` 重排**：在编译器眼里，`torque_nm` 和 `ready` 是两个毫无数据依赖的独立变量。只要不改变**当前单个线程自己**的观察结果，开启 `-O2`/`-O3` 优化时编译器完全有权把第 `(2)` 行提前到第 `(1)` 行前面生成汇编指令，甚至把 `while (!ready)` 优化成只读一次寄存器的死循环 `if (!ready) while (true) {}`！
2. **多核 CPU 硬件写缓冲与弱内存序架构**：就算编译器一行都没重排，现代每颗物理 CPU 核心与 L1 缓存之间都隔着私有的高速**写缓冲器（Store Buffer）**与失效队列（Invalidation Queue）：

```text
  [Core 0: 传感器线程]                          [Core 1: 伺服控制线程]
   1. 写 torque_nm=12.5 (卡在 Store Buffer 排队等缓存行所有权)
   2. 写 ready=true     (缓存行恰好在本地，抢先刷入共享缓存！)
              │                                        │
              ▼                                        ▼
  ════════════╩══════════ 共享 L2/L3 缓存互连 ══════════╩════════════
                                                       │
                                        3. Core 1 先看到了 ready == true！
                                        4. Core 1 读 torque_nm -> 拿到旧值 0.0！
```

> **为什么 x86 笔记本是“温柔的陷阱”？** Intel/AMD 的 x86-64 架构采用较严格的 **TSO（Total Store Order）** 硬件模型，硬件自动按先进先出顺序排空写缓冲，不会在硬件层发生“写-写（Store-Store）乱序”，所以你在个人电脑上测试十万次可能都碰巧正确；而机器人与嵌入式领域统治级的 **ARM64（Jetson Orin、树莓派、RK3588）与 RISC-V 采用弱内存序（Weakly Ordered）硬件架构**，为了省电与高吞吐，硬件原生允许不同地址的读写指令乱序穿越！不按 C++ 内存模型写同步，上真机必出幽灵故障！

### 3.3 第一阶严格定义：Data Race（数据竞争）与为什么 `volatile` 毫无用处

C++11 标准为此划下了铁面无私的红线——当两个及以上线程访问**同一内存位置**，且同时满足以下三条：

1. 至少有一个线程在执行**写操作**；
2. 至少有一个访问是**非原子操作**（即普通变量而非 `std::atomic`）；
3. 两次访问之间没有通过锁或原子屏障建立 **Happens-Before（先行发生）** 关系；

这就构成了 **Data Race（数据竞争）**。在 C++ 中，**Data Race 不是“偶尔读到脏数据”，而是直接触发未定义行为（UB）**！工程中务必养成在测试流水线开启 **`-fsanitize=thread`（ThreadSanitizer，简称 TSan）** 的习惯，它能精准揪出潜伏的每一处数据竞争。

> **彻底破除远古谣言：`volatile bool ready` 能解决并发同步吗？绝对不能！**
> 在标准 C++ 中，关键字 `volatile` **唯一合法的职责是操作内存映射硬件寄存器（MMIO）**——它只告诉编译器“每次读写都老老实实生成内存访存指令，别缓存在寄存器里合并优化”；但它**既不保证读改写是原子的，也绝不会向多核 ARM/x86 CPU 发射任何硬件内存屏障指令**，因此写 `volatile` 跨线程传状态依然是 100% 的 Data Race 未定义行为！（注：切勿被早期 MSVC 私有的非标准方言扩展误导。）

---

## 4. `std::atomic`、无锁进度层级与 CAS 原子原语

### 4.1 第一阶精讲：`std::atomic<T>` 与并发进度三阶梯

头文件 `<atomic>` 提供的模板 **`std::atomic<T>`**，可以为任意**平凡可复制（Trivially Copyable，如 `bool`、整数、浮点、裸指针或纯标量小结构体）**的类型提供硬件级不可分割的原子操作——绝不会出现一个线程刚写完 64 位整数高 32 位就被另一个线程读走“半新半旧撕裂值”的惨剧。

注意语法细节：**`std::atomic<T>` 故意禁用了拷贝构造与拷贝赋值（`= delete`）**！因为拷贝涉及“先原子读源对象、再原子写目标对象”两步独立动作，拼在一起整体并不是原子的。日常请统一使用显式成员函数 `.load()`、`.store()`、`.exchange()` 与整数专用的 `.fetch_add()` / `.fetch_sub()`。

在实时机器人系统设计中，请严格区分三个常被混为一谈的并发进度保证概念：

1. **Blocking（阻塞）**：如 `std::mutex`，拿不到锁的线程会被内核挂起睡眠；持锁线程一旦卡顿，所有等待者陪葬。
2. **Lock-Free（无锁）**：系统不依赖互斥锁（可通过编译期常量 `std::atomic<T>::is_always_lock_free` 核验——注意若塞入几百字节的大结构体，编译器可能退化为内部偷偷加锁，返回 `false`！）。无锁保证**任意时刻全系统至少有一个线程在有限步内成功推进**，但某个倒霉线程可能在 CAS 循环中因别人不断插队而多次重试。
3. **Wait-Free（无等待）**：无锁金字塔尖的最高境界——**每一个线程自身都严格保证在固定常数步机器指令内完成操作，绝不因其他线程的快慢而无限重试**！我们将在第 6 节亲手写出的 SPSC 环形队列正是纯正的 **Wait-Free** 结构。

### 4.2 第一阶手把手拆解：CAS（`compare_exchange_weak` vs `strong`）

几乎所有复杂无锁算法的地基，都建立在一颗名为 **CAS（Compare-And-Swap，比较并交换）** 的硬件原子指令之上。C++ 将其命名为 `compare_exchange_weak(expected, desired)` 与 `compare_exchange_strong(expected, desired)`。

请重点盯住第一个参数 **`T& expected` 是按非 `const` 引用传入的**！这一行调用在硬件层面不可分割地一气呵成完成以下分支：

- **若当前原子变量的真值 `== expected`**：将原子变量更新为 `desired`，函数返回 `true`（抢占更新成功！）；
- **若当前原子变量的真值 `!= expected`**：保持原子变量不动，**并自动将内存里的最新真值覆写回你的局部变量 `expected` 中**，函数返回 `false`（别人刚改过了，把最新值带回来给你重算！）。

为什么会有 `weak` 和 `strong` 两个双胞胎版本？这同样源于 ARM 等架构的底层硬件机制（`LDREX` / `STREX` 独占监视器指令对）：在缓存行受到外部中断或邻近地址干扰时，即使内存值明明等于 `expected`，硬件也可能保守地判定写入失败——称为**伪失败（Spurious Failure）**。

- **`compare_exchange_weak`**：允许发生伪失败，在 ARM 上直接映射为最精简的单轮指令，**只要你的代码本来就包在 `while` 重试循环里，一律优先用 `weak`，性能更优**；
- **`compare_exchange_strong`**：内部自带微型硬件循环屏蔽了伪失败，只有真值确实不等时才返回 `false`，适合**不写 `while` 循环、只做单次状态跃迁试探**的场景。

下面看一段用 CAS 无锁原子更新“电机历史峰值电流”的教科书级范式（标准库没有原生的浮点 `atomic_max`，全靠这四行 CAS 循环实现）：

```cpp
#include <atomic>
#include <iostream>

void update_peak_current(std::atomic<double>& peak_amp, double sample_amp) noexcept {
    // 1. 先读取当前观察到的历史峰值放入 expected
    double expected = peak_amp.load(std::memory_order_relaxed);

    // 2. 若新采样更大，尝试用 CAS 原子写入；
    //    一旦被其他线程抢先改过，compare_exchange_weak 会返回 false 并自动把最新峰值刷进 expected！
    while (sample_amp > expected &&
           !peak_amp.compare_exchange_weak(expected, sample_amp, std::memory_order_relaxed)) {
        // 循环体完全为空！因为 expected 已被硬件自动刷新为最新值，直接回到 while 条件重判即可！
    }
}

int main() {
    std::atomic<double> max_current{8.5};
    update_peak_current(max_current, 14.2);
    update_peak_current(max_current, 11.0);
    std::cout << "Peak motor current: " << max_current.load() << " A\n";
    return 0;
}
```

（工程警示：当 CAS 操作的对象是**裸指针**并伴随着节点内存回收复用时，需警惕经典的 **ABA 问题**——指针从 `A` 被改成 `B` 释放后，新分配的另一个对象恰巧又落在地址 `A`，CAS 只看地址相等误以为从未变过；复杂多生产者无锁链表通常需附带递增版本号标签破解。）

---

## 5. 邮局信箱隐喻：彻底读懂 C++ 内存模型（`std::memory_order`）

`std::atomic` 的每个函数最后一个参数都接收一个 `std::memory_order` 枚举（不填则默认为最严格的 `std::memory_order_seq_cst`）。别被晦涩的形式化术语吓退，**请把跨线程传数据想象成「往郊外信箱塞包裹并竖起信箱外的小黄旗」**：

- **信箱里的包裹**：一大块普通的非原子业务结构体（比如 6 轴力控读数 `WrenchData`）；
- **信箱外的小黄旗**：一个轻巧的 `std::atomic<bool> flag{false}`。

### 5.1 三大核心内存序的物理屏障画面

#### 1. `memory_order_relaxed`（松散序：只管旗杆不折断，不管箱里有没有货）

仅保证对该原子变量自身的读写是不可撕裂的原子的，**对它前后的任何其他内存读写不设任何防线**——编译器和 ARM CPU 依然可以把“塞包裹”重排到“竖小黄旗”后面！因此 `relaxed` **绝不能用于同步附属数据**，专用于独立的统计计数器（如统计累计收到了多少个 CAN 报文 `rx_count.fetch_add(1, std::memory_order_relaxed)`）。

#### 2. `memory_order_release`（发布封箱） + `memory_order_acquire`（获取拆箱）

这是实时系统跨线程交付数据的黄金搭档，像单向防盗闸门一样成对工作：

- **写端调用 `flag.store(true, std::memory_order_release)`（封箱贴封条竖旗）**：立下一道**防下沉屏障**——在此语句**之前**写下的所有普通变量和原子变量（塞进箱子的全部包裹），**绝对禁止被编译器或 CPU 重排越过这道屏障掉到后面去**！
- **读端调用 `flag.load(std::memory_order_acquire)`（见旗拆封验货）**：立下一道**防上浮屏障**——在此语句**之后**的所有普通变量和原子变量读取（伸手掏包裹动作），**绝对禁止被提前猜测重排到这道屏障前面去**！

请看这张直击灵魂的跨线程 **Happens-Before（先行发生）** 同步时间轴图：

```text
  [生产者线程 Producer]                              [消费者线程 Consumer]
   1. wrench.fz = -45.2;  (普通写)
   2. wrench.seq = 99;    (普通写)
  ──────── ▲ 禁止向下穿越越过 release! ────────
   3. flag.store(true, memory_order_release); ════(Synchronizes-With 跨核同步!)════> 4. while (!flag.load(memory_order_acquire)) {}
                                                                                    ──────── ▼ 禁止向上提前越过 acquire! ────────
                                                                                     5. 读 wrench.fz 与 wrench.seq (100% 保证拿到 -45.2 与 99!)
```

C++ 内存模型给出数学级铁律：**只要读端对同一个原子变量的 `acquire` 加载读到了写端 `release` 存储写入的值，双方就正式缔结 *Synchronizes-With* 同步契约；进而写端在 `release` 之前完成的一切内存写入，都严格 *Happens-Before* 读端在 `acquire` 之后的一切读取，彻底消灭 Data Race！**

#### 3. `memory_order_acq_rel` 与默认 `memory_order_seq_cst`

- **`memory_order_acq_rel`**：专用于 `exchange`、`fetch_sub`、CAS 等“既读旧值又写新值”的读改写（RMW）操作（例如 `std::shared_ptr` 析构递减控制块引用计数时，归零前的最后一次递减必须看见其他线程销毁前对对象的修改），一举兼备 `acquire` 与 `release` 双屏障。
- **`memory_order_seq_cst`（顺序一致性，所有原子操作的默认值）**：在拥有 `acquire`/`release` 全部保障的基础上，额外强制所有 CPU 核心对全程序所有 `seq_cst` 操作看到**完全一致的唯一全局先后时间剧本**。它最符合人类直觉，但在多核架构上需插入更重的全局同步指令；日常先用默认 `seq_cst` 写对逻辑，仅在 1 kHz 实时队列等明确单向通道中精准降级为 `acquire`/`release`。
- （至于历史遗留的 `memory_order_consume`，因编译器难以安全追踪指针数据依赖链，C++17 起官方明确不推荐使用，主流编译器均直接将其当成 `acquire` 处理。）

| 内存序枚举 | 适用操作类型 | 重排屏障语义 | 典型机器人工程场景 |
| :--- | :--- | :--- | :--- |
| `memory_order_relaxed` | 读 / 写 / RMW | **无跨变量屏障**，仅保证自身原子性 | 独立丢包计数器、线程自身私有侧的环形队列游标读取 |
| `memory_order_release` | 写（`store`） | 屏障**上方**的一切读写绝不下沉到下方 | 生产者填妥传感器帧 / 控制指令槽位后，发布新写游标 |
| `memory_order_acquire` | 读（`load`） | 屏障**下方**的一切读写绝不上浮到上方 | 消费者读取对方发布的游标，确认就绪后安全读取槽位数据 |
| `memory_order_acq_rel` | 读改写（RMW） | 同时具备上方防下沉 + 下方防上浮 | 引用计数递减归零析构、双/三缓冲槽位原子交换 `exchange` |
| `memory_order_seq_cst` | 读 / 写 / RMW | `acq_rel` + **全核唯一全局全序**（默认） | 急停状态机多标志交叉协调、未经性能剖析证明瓶颈的通用原子状态 |

### 5.2 第三阶具身模式：三缓冲无锁最新状态槽（`LatestStateSlot`）

在机器人实时架构中，跨线程无锁通信主要有两种经典拓扑：**一种是“帧帧必达不丢包”的环形队列**（第 6 节实战），**另一种是“只关心最新一帧状态、旧帧自动淘汰”的最新状态槽**（直接对应 `ros2_control` 中 `RealtimeBuffer` 的核心职责，如遥操作摇杆期望速度或 IMU 最新姿态）。

为什么不能只开 2 个槽位做无锁交替？因为若快写端连续写两次，可能一头撞进慢读端正在读取的那个槽位！开辟 **3 个槽位（写端私有槽 `write_idx_` + 原子中转槽 `shared_` + 读端私有槽 `read_idx_`）**，配合 **`exchange(..., std::memory_order_acq_rel)`** 即可用 30 行代码实现零锁、零等待的最新值乒乓交换：

```cpp
template <typename T>
class LatestStateSlot {
public:
    explicit LatestStateSlot(const T& init = T{}) noexcept : buffers_{init, init, init} {}

    // 唯一写端发布最新帧：覆写无人读的旧中转槽，永不阻塞
    void publish(const T& state) noexcept {
        buffers_[write_idx_] = state;
        const std::uint8_t prev = shared_.exchange(
            static_cast<std::uint8_t>(write_idx_ | kDirtyBit), std::memory_order_acq_rel);
        write_idx_ = static_cast<std::uint8_t>(prev & kIdxMask);
    }

    // 唯一读端（1 kHz 伺服环）提取最新帧：若有新帧则用 acq_rel 换回手头旧槽
    const T& read_latest() noexcept {
        if ((shared_.load(std::memory_order_relaxed) & kDirtyBit) != 0U) {
            const std::uint8_t prev = shared_.exchange(read_idx_, std::memory_order_acq_rel);
            read_idx_ = static_cast<std::uint8_t>(prev & kIdxMask);
        }
        return buffers_[read_idx_];
    }

private:
    static constexpr std::uint8_t kDirtyBit = 0x80U;
    static constexpr std::uint8_t kIdxMask  = 0x03U;
    std::array<T, 3> buffers_;
    std::uint8_t write_idx_{0};
    std::atomic<std::uint8_t> shared_{1};
    std::uint8_t read_idx_{2};
};
```

---

## 6. 综合实战微核：零互斥锁阻塞的实时控制 SPSC 无锁环形队列

在 ROS 2 实时控制框架 `ros2_control` 的底层核心中，非实时规划线程向 1 kHz 硬实时伺服环下发轨迹指令时，严禁使用 `std::mutex`，而是采用基于 `acquire`/`release` 的无锁通道（如 `RealtimeBuffer` 或单生产者—单消费者无锁环形队列 **SPSC Ring Buffer**）。

现在，我们用不到 80 行现代 C++20 代码，亲手打造一个**零互斥锁、零运行期堆分配、纯正 Wait-Free 且可通过 ThreadSanitizer 严苛核验**的 `SpscRingBuffer`！请重点品味其中 `relaxed`、`acquire` 与 `release` 的教科书级配对艺术。

保存为 `realtime_spsc_queue.cpp`：

```cpp
#include <array>
#include <atomic>
#include <cstddef>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <optional>
#include <thread>

// 机器人单关节伺服指令帧（满足 Trivially Copyable 平凡可复制）
struct ServoCommand {
    std::uint32_t seq{0};
    double pos_rad{0.0};
    double ff_torque_nm{0.0};
};

// 单生产者—单消费者（SPSC）无锁有界环形队列（Capacity 须至少为 2，实际最大存量 Capacity - 1）
template <typename T, std::size_t Capacity>
class SpscRingBuffer {
    static_assert(Capacity >= 2, "Ring buffer capacity must be at least 2");

public:
    // 仅由唯一生产者线程（如 200 Hz 轨迹规划器）调用：Wait-Free 零阻塞写入
    bool try_push(const T& item) noexcept {
        // 1. write_idx_ 仅有本生产者线程会修改，用最轻量的 relaxed 读取自身游标即可
        const std::size_t w = write_idx_.load(std::memory_order_relaxed);
        const std::size_t next_w = (w + 1) % Capacity;

        // 2. 用 acquire 读取消费者维护的 read_idx_，同步感知消费者已腾出的槽位
        if (next_w == read_idx_.load(std::memory_order_acquire)) {
            return false; // 队列已满，不挂起等待，立即返回 false 交由上层策略处理
        }

        slots_[w] = item; // 3. 先把完整的关节指令包裹塞入环形数组槽位

        // 4. 用 release 竖起新写游标“小黄旗”，保证此前 slots_[w] 的写入对消费者 100% 可见！
        write_idx_.store(next_w, std::memory_order_release);
        return true;
    }

    // 仅由唯一消费者线程（如 1 kHz 实时伺服环）调用：Wait-Free 零阻塞读取
    std::optional<T> try_pop() noexcept {
        // 1. read_idx_ 仅有本消费者线程会修改，用 relaxed 读取自身游标
        const std::size_t r = read_idx_.load(std::memory_order_relaxed);

        // 2. 用 acquire 读取生产者发布的 write_idx_；若不相等，必与生产者的 release 缔结同步！
        if (r == write_idx_.load(std::memory_order_acquire)) {
            return std::nullopt; // 当前无新指令到达，1 kHz 伺服环可继续保持上一周期力矩
        }

        T item = slots_[r]; // 3. 在 acquire 屏障保护下安全拆箱读取，零 Data Race！

        // 4. 用 release 更新读游标，确保消费端读完 slots_[r] 后才允许生产端下一轮覆写该槽位
        read_idx_.store((r + 1) % Capacity, std::memory_order_release);
        return item;
    }

private:
    std::array<T, Capacity> slots_{};
    // 进阶伏笔：第 09 章学习 alignas(64) 后，可为两个游标隔离 CPU 缓存行以消除伪共享！
    std::atomic<std::size_t> write_idx_{0};
    std::atomic<std::size_t> read_idx_{0};
};

int main() {
    std::cout << std::fixed << std::setprecision(3);
    std::cout << "atomic<size_t> lock-free: " << std::boolalpha
              << std::atomic<std::size_t>::is_always_lock_free << "\n";

    SpscRingBuffer<ServoCommand, 8> cmd_channel;
    constexpr std::size_t kTotalFrames = 4;
    std::array<ServoCommand, kTotalFrames> received_log{};

    {
        // 启动 1 kHz 伺服消费线程（C++20 std::jthread 离开作用域自动安全汇合）
        std::jthread servo_consumer([&] {
            std::size_t count = 0;
            while (count < kTotalFrames) {
                if (auto cmd = cmd_channel.try_pop(); cmd.has_value()) {
                    received_log[count++] = *cmd;
                } else {
                    std::this_thread::yield();
                }
            }
        });

        // 启动运动规划生产线程，依次无锁投递 4 帧关节目标与前馈力矩
        std::jthread planner_producer([&] {
            constexpr std::array<ServoCommand, kTotalFrames> kTrajectory{{
                {1, 0.150, 1.200},
                {2, 0.300, 2.450},
                {3, 0.420, 1.800},
                {4, 0.500, 0.000},
            }};
            for (const auto& frame : kTrajectory) {
                while (!cmd_channel.try_push(frame)) {
                    std::this_thread::yield();
                }
            }
        });
    } // 两个 jthread 在此处确定性自动 join()，随后主线程零竞争输出核验日志

    for (const auto& cmd : received_log) {
        std::cout << "[ServoRx] seq=" << cmd.seq
                  << " | pos=" << cmd.pos_rad << " rad"
                  << " | ff_tau=" << cmd.ff_torque_nm << " N*m\n";
    }
    return 0;
}
```

编译并开启 ThreadSanitizer（`-fsanitize=thread`）运行验证：

```bash
clang++ -std=c++20 -Wall -Wextra -Wpedantic -fsanitize=thread realtime_spsc_queue.cpp -o realtime_spsc_queue
./realtime_spsc_queue
```

终端精确输出（零编译警告、零 TSan 数据竞争报警）：

```text
atomic<size_t> lock-free: true
[ServoRx] seq=1 | pos=0.150 rad | ff_tau=1.200 N*m
[ServoRx] seq=2 | pos=0.300 rad | ff_tau=2.450 N*m
[ServoRx] seq=3 | pos=0.420 rad | ff_tau=1.800 N*m
[ServoRx] seq=4 | pos=0.500 rad | ff_tau=0.000 N*m
```

---

## 7. 具身连接点：从本章通往机器人技术栈

- **从无锁游标到 `alignas(64)` 缓存行防伪共享**：在上方 `SpscRingBuffer` 中，`write_idx_` 与 `read_idx_` 紧挨着存放在同一条 64 字节 CPU 缓存行内，双核高频读写会引发缓存行乒乓失效（False Sharing）；在第 09 章 [09 · 低层特性与对象表示](./09-Minor-Low-Level-Features.md) 中，你将学会加上 `alignas(64)` 把单次跨核延迟再压低一个数量级！
- **从线程阻塞等待到 C++20 无栈协程异步流水线**：对于大量非实时的网络遥测与磁盘异步 I/O，第 10 章 [10 · C++20 特性与适用边界](./10-Cpp20.md) 的协程将提供比多线程阻塞更轻量的挂起恢复范式。
- **直通 `ros2_control` 硬实时内核与 Linux `PREEMPT_RT`**：本章亲手构建的 `acquire/release` 无锁通道，将直接无缝衔接具身核心课 [02 · 实时控制与 C++20](../../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 与 [03 · ROS 2、DDS 与控制框架](../../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 中的 `RealtimeBuffer`、线程绑核（CPU Affinity）与内存锁页（`mlockall`）。

---

## 8. 常见误区

- **让 `joinable()` 的 `std::thread` 直接走出作用域析构**：哪怕后台函数已经执行完毕，未调用 `join()` 或 `detach()` 的 `std::thread` 析构必定触发 `std::terminate()` 强杀全进程；现代 C++20 代码应优先使用自动汇合的 `std::jthread`。
- **调用 `condition_variable::wait(lock)` 不传布尔谓词**：既无法防御操作系统内核的**虚假唤醒**，也会在通知早于等待到达时陷入**永久死锁**；永远坚持 `cv.wait(lock, [&] { return pred; })`。
- **迷信 `volatile bool` 可以替代 `std::atomic<bool>` 做跨线程标志**：`volatile` 只禁止编译器优化寄存器访问，既无原子性也不发多核硬件内存屏障，跨线程读写 `volatile` 属于未定义行为（Data Race）。
- **拿 `memory_order_relaxed` 去发布带附属载荷的就绪标志**：`relaxed` 不阻止前后普通数据读写发生重排，在 ARM64（如 Jetson Orin）弱内存序平台上极易导致消费端读出半截未初始化脏数据；发布—订阅配对必须用 `release` / `acquire`。
- **误以为“在 x86 机器上跑一万次不崩就代表无锁代码没 Bug”**：x86 强硬件内存模型掩盖了大量写-写乱序隐患；并发代码必须以语言标准的 Happens-Before 证明为准，并在 CI 中常规挂载 `-fsanitize=thread` 检测。

---

## 小结

- C++ 并发线程直接映射多核物理硬件：优先使用 **C++20 `std::jthread`** 托管线程生命周期，常规非实时临界区坚持使用 **`std::lock_guard` / `std::scoped_lock`**（多锁防死锁）与带谓词的 **`std::condition_variable`**。
- 编译器指令重排与多核 CPU 写缓冲器决定了无同步的跨线程共享读写必构成 **Data Race（未定义行为）**；`volatile` 仅面向硬件寄存器，多线程无锁同步必须依靠 **`std::atomic<T>`**。
- 区分 **Blocking**、**Lock-Free** 与 **Wait-Free** 进度层级；利用按引用自动回刷最新真值的 **CAS（循环重试用 `compare_exchange_weak`，单次判定用 `strong`）** 构建原子状态跃迁。
- 牢记“信箱投递隐喻”：**`relaxed`** 仅用于独立原子计数；生产端 **`release`**（禁止上方写入下沉）与消费端 **`acquire`**（禁止下方读取上浮）成对缔结跨线程 **Happens-Before** 同步屏障，是构建 1 kHz 机器人实时无锁通道的基石。

---

## 练习与参考答案

1. **为什么在多把互斥锁同时上锁时，分别按不同顺序连续写两行 `std::lock_guard` 会引发死锁，而改用一行 C++17 `std::scoped_lock lock{m1, m2};` 就能彻底免疫死锁？**
   - **参考答案**：若线程 A 先锁 `m1` 再等 `m2`，线程 B 同时先锁 `m2` 再等 `m1`，就会形成循环等待死锁。`std::scoped_lock` 在接收多把互斥锁时，底层调用标准免死锁算法 `std::lock(m1, m2)`（采用试探加锁 `try_lock` 与冲突自动释放回退机制），确保要么原子地同时拿齐所有锁，要么主动退让重来，打破了循环持有等待条件。
2. **如果把本章 `SpscRingBuffer::try_push` 中的 `write_idx_.store(next_w, std::memory_order_release)` 改成 `std::memory_order_relaxed`，在 x86 台式机上测试可能正常，部署到 Jetson Orin（ARM64）机器人上会酿成什么严重后果？为什么？**
   - **参考答案**：伺服消费线程会偶发读出全零或上一轮残留的错误关节指令（甚至触发未定义行为导致电机猛烈抽动）。因为 `relaxed` 不建立任何顺序屏障，编译器或 ARM64 弱内存序硬件完全允许将新游标 `write_idx_` 的更新抢先于 `slots_[w] = item` 刷出到共享缓存，导致消费端看到游标推进后读到了尚未写入完毕的槽位内存。
3. **在 `std::atomic<int>` 的 CAS 调用 `atom.compare_exchange_weak(expected, desired)` 中，为什么第一个参数 `expected` 被设计为非 `const` 引用？为什么在 `while` 循环里推荐用 `weak` 而非 `strong`？**
   - **参考答案**：当 `atom` 当前值不等于 `expected` 导致交换失败时，CAS 指令会在同一原子周期内自动将内存里的当前最新真值写回调用方的 `expected` 变量中，省去额外再调一次 `.load()`。在 ARM 等采用 `LDREX/STREX` 指令的平台上，硬件可能因缓存行干扰偶发伪失败；既然外层本就有 `while` 循环负责重试，使用无需内部额外分支屏蔽伪失败的 `weak` 版本生成的机器码更紧凑高效。
4. **为什么在机器人的 1 kHz 关节力矩实时控制环内部，应当用本章的 SPSC 无锁队列替代 `std::mutex` + `std::queue`？**
   - **参考答案**：`std::mutex` 属于阻塞同步原语（Blocking）。一旦低优先级的规划或日志线程持有该锁时被操作系统调度器抢占挂起，1 kHz 硬实时伺服线程调用 `lock()` 就会发生**优先级反转**并进入内核睡眠等待，产生毫秒级不可预测延迟，直接破坏 `1 ms` 控制周期确定性；而 SPSC 无锁队列的 `try_pop()` 是纯正的 **Wait-Free** 操作，常数条原子指令立即返回，永不因外部线程卡顿而阻塞实时环。

---

## 参考与来源

- [cppreference — Thread support library (`<thread>`, `<mutex>`, `<condition_variable>`, `<future>`)](https://en.cppreference.com/w/cpp/thread)
- [cppreference — Atomic operations library (`<atomic>`)](https://en.cppreference.com/w/cpp/atomic)
- [cppreference — `std::memory_order` & C++ Memory Model](https://en.cppreference.com/w/cpp/atomic/memory_order)
- [cppreference — `std::jthread` (C++20)](https://en.cppreference.com/w/cpp/thread/jthread)
- [C++ Core Guidelines — CP: Concurrency and Parallelism](https://isocpp.github.io/CppCoreGuidelines/CppCoreGuidelines#S-concurrency)
