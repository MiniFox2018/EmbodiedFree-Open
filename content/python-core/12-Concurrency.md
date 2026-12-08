# 12 · 线程、进程与异步并发

> **学习目标**：从零厘清“并发 vs 并行”与“I/O 密集 vs CPU 密集”两大基础坐标，掌握 `threading` 多线程、竞态条件图解、锁同步原语与 `queue.Queue` 安全通信；透彻理解 CPython GIL 机制、C++/CUDA 算子释放 GIL 的原理及 Python 3.13/3.14 Free-Threaded 演进边界；熟练运用 `multiprocessing`、`shared_memory` 零拷贝内存、`concurrent.futures` 统一执行器以及现代 `asyncio`（`TaskGroup` 与 `timeout` 结构化并发），并能设计机器人最新帧缓冲与多模态超时降级系统。

> **前置建议**：无需任何并发编程经验。建议先掌握异常处理、`with` 上下文管理器与生成器基础，可参考[09 · 异常、断言与调试](./09-Exceptions-and-Debugging.md)与[10 · 迭代器、上下文管理器、描述符与元类](./10-Advanced-Features.md)。

---

## 1. 破除并发迷雾：从“餐厅后厨协作”看懂四组核心概念

### 1.1 并发 vs 并行，I/O 密集 vs CPU 密集

第一次接触并发编程的同学，最容易把“并发、并行、多线程、多进程、异步协程”混成一团。在写下第一行代码之前，我们先建立两个决定一切技术选型的基础坐标轴。

**第一组概念：并发（Concurrency）与并行（Parallelism）——怎么管事 vs 几个人干活**

- **并发（Concurrency，单核也能实现）**：指在同一时间段内**交替统筹推进多件事**的任务组织能力。哪怕后厨只有 **1 位主厨**，他先把牛排下锅煎上，趁牛排受热的 2 分钟空档转身切好蔬菜沙拉，再回头给牛排翻面——从顾客视角看，两道菜在同一个时间窗口内都在向前推进。
- **并行（Parallelism，必须靠多核硬件）**：指在**同一物理纳秒内真正齐头并进执行多个计算**。后厨站着 **4 位厨师**，每人守着一口灶台在同一瞬间挥铲颠勺，对应多核 CPU 或 GPU 上的物理同时运算。

一句话总结（Rob Pike 经典名言）：**并发是同时应对（Dealing with）很多事的结构设计；并行是同时执行（Doing）很多事的物理加速。**

**第二组概念：I/O 密集型（I/O-Bound）与 CPU 密集型（CPU-Bound）——时间到底花在哪了？**

- **I/O 密集型**：“95% 以上的时间都在苦等外部设备回话”——例如等待远端视觉语言大模型（VLA）HTTP 接口返回 JSON、等待硬盘读取几百兆文件、等待串口激光雷达或网络相机把数据包传回内存。在等待期间，昂贵的 CPU 核心完全处于空闲陪等状态。
- **CPU 密集型**：“CPU 运算单元从头到尾满负荷运转”——例如用纯 Python 循环对十万个三维空间点做碰撞几何筛查、计算轨迹多项式插值或图像逐像素变换。此时瓶颈不在外部设备，而在于算力本身。

### 1.2 跨学科心智模型：餐厅后厨的三种协作体制

Python 标准库提供了三套截然不同的并发武器（`asyncio`、`threading`、`multiprocessing`）。用**餐厅后厨**打比方，你就能在十秒钟内看穿它们的本质脾气：

1. **`asyncio`（异步协程）＝ 一位极度敏捷的主厨同时照看三口炖锅**：只有 1 个线程、1 把菜刀，完全没有“多位厨师交接撞车”的烦恼。汤没沸腾（等待网络/串口 I/O）时主厨绝不干站着，立刻切到下一口锅备菜（`await` 主动让出控制权）。唯一死穴是：主厨绝不能站在案板前闭眼睡大觉（误调同步阻塞函数），否则整间厨房瞬间停摆。
2. **`threading`（多线程）＝ 同一间厨房雇多位厨师共享食材架，但默认只有一把主菜刀（GIL）**：所有厨师共享同一张操作台（共享进程内存，拿食材零拷贝），但传统 CPython 规定同一时刻只能有一个人握住主菜刀切纯 Python 食材（全局解释器锁 GIL）。当厨师 A 把披萨塞进烤箱等待（I/O 阻塞或底层 C++ 算子运算）时，他会松开菜刀让厨师 B 切菜，因此 I/O 效率极高；但必须小心两个人同时往同一碗汤里撒两次盐（**竞态条件**）。
3. **`multiprocessing`（多进程）＝ 并排开四间完全独立的中央厨房**：每间厨房都有独立的厨师、独立的食材架和独立的菜刀，四把刀真正同时剁肉（绕过 GIL 跑满多核 CPU）。代价是建厨房开销大，且厨房之间隔着水泥墙（内存隔离）——如果每次传菜都要打包成快递箱寄过去（`pickle` 序列化拷贝）会很慢，遇到超大食材盘就需要在墙上开一扇直通传菜窗（**`shared_memory` 零拷贝共享内存**）。

### 1.3 具身视角：机器人天生就是一座多速率并发交响乐团

一台真实的具身机器人绝不可能用“从上到下一条直线顺序执行”的单循环跑起来：RGB-D 相机以 `30 Hz` 吐出图像，语音与高层大模型以 `5~10 Hz` 规划语义子目标，IMU 惯导以 `200 Hz` 更新机身倾角，而关节电机底层安全环必须以 `500~1000 Hz` 持续输出阻尼力矩。如果因为等一次 `200 ms` 的云端大模型回包，就把关节控制环也卡停 `200 ms`，四足机器人当场就会双腿一软瘫倒在地！掌握并发边界，正是让机器人“眼观六路、手脚不停”的基本功。

---

## 2. `threading` 多线程：共享内存、竞态图解与安全队列

### 2.1 从零创建线程：`Thread`、`start()` 与 `join()`

在操作系统中，一个运行起来的 Python 程序是一个**进程（Process）**，而**线程（Thread）**是进程内部的一条执行流。默认情况下程序只有一条“主线程”；借助标准库 `threading.Thread`，我们可以派生出多条子线程并发处理阻塞式 I/O（这里用 `time.sleep` 模拟耗时的传感器硬件自检回包）：

```python
from threading import Thread
import time


def check_sensor(name: str, delay_s: float) -> None:
    print(f"[{name}] 发送自检指令...")
    time.sleep(delay_s)  # 模拟等待硬件串口响应（期间会自动释放 GIL！）
    print(f"[{name}] 自检通过 ({delay_s}s)")


t0 = time.perf_counter()

# 注意细节 1：target 传函数对象名 check_sensor（千万别加括号写成 check_sensor(...)！）
# 注意细节 2：args 接收元组，若只有一个参数必须写末尾逗号，如 ("IMU",)
t_imu = Thread(target=check_sensor, args=("IMU", 0.05), name="imu-worker")
t_cam = Thread(target=check_sensor, args=("Camera", 0.05), name="cam-worker")

t_imu.start()  # 正式向操作系统申请启动子线程并发运行
t_cam.start()

t_imu.join()   # 主线程在此阻塞等待 t_imu 执行完毕（可传 timeout=1.0 防无限卡死）
t_cam.join()

elapsed = time.perf_counter() - t0
print(f"全部自检汇合完成，总耗时约 {elapsed:.2f}s（串行需 0.10s，并发减半！）")
```

（补充小贴士：创建线程时若设置 `daemon=True` 称为**守护线程**，意味着一旦主线程结束退出，守护线程会被直接随进程终止；但工程中涉及写文件或硬件停机的后台线程，绝不要依赖暴力强杀，而应使用后文的 `Event` 通知其优雅收尾后再 `join()`。）

### 2.2 共享内存的暗礁：一张图看懂竞态条件（Race Condition）

同一进程下的所有线程共享全局变量与堆内存对象。这让线程间交换数据极其轻快，却也埋下了并发编程头号隐患——**竞态条件（Race Condition，结果取决于多个线程不可预测的抢占先后顺序）**。

许多新手以为 `count += 1` 只有一行代码，应该是一气呵成的“原子操作”。殊不知在 CPU 与字节码层面，它至少拆成**“① 读取旧值 → ② 加一算出新值 → ③ 写回内存”**三步！看看当线程 A 和线程 B 同时对初始为 `0` 的 `count` 各加一次时，操作系统恰好在半途切换时间片会发生什么灾难：

```text
时间轴    线程 A (目标: count += 1)           线程 B (目标: count += 1)        内存中的 count
------   ---------------------------------   ------------------------------   --------------
 t1      ① 读取 count 得到 0                                                       0
 t2      ── 操作系统切换时间片！A 暂停 ──>   ① 读取 count 也得到 0！               0
 t3                                          ② 计算 0 + 1 = 1                      0
 t4                                          ③ 将 1 写回 count                     1
 t5      <── 切换回线程 A 继续往下走 ──                                            1
 t6      ② 拿着刚才读到的旧 0 算 0 + 1 = 1                                         1
 t7      ③ 将手里的 1 覆写回 count！                                               1  (丢了一次累加！)
```

明明两个线程各加了 `1`，最终结果却是 `1` 而不是 `2`！如何彻底消除这种交错踩踏？答案是给共享状态配一把**互斥锁（`threading.Lock`）**。

### 2.3 `with Lock():` 临界区铁律、同步原语家族与死锁防范

`Lock` 就像单人卫生间的门锁：谁进去就反锁，别人只能在门外排队等他出来。在 Python 中，**永远使用 `with lock:` 上下文管理器加锁**，这样即便锁内代码抛出异常，离开缩进块时也会 100% 自动解锁，绝不会把门反锁在里面导致全员卡死：

```python
from threading import Lock, Thread

counter = 0
counter_lock = Lock()


def safe_add(repeats: int) -> None:
    global counter
    for _ in range(repeats):
        # 临界区最小化原则：只锁住真正读写共享变量的那一行！切勿在 with lock 内做慢速网络 I/O！
        with counter_lock:
            counter += 1


workers = [Thread(target=safe_add, args=(5000,)) for _ in range(4)]
for w in workers:
    w.start()
for w in workers:
    w.join()

print("4 线程安全累加结果:", counter)  # 永远精确输出 20000
```

除了最基础的互斥锁 `Lock`，`threading` 还提供了三件专门应对特定工程场景的同步利器：

- **`RLock`（可重入锁）**：普通 `Lock` 如果被**同一个线程**连续获取两次（例如加锁函数 `outer()` 内部又调用了加同一把锁的 `inner()`），该线程会永远等自己放锁而当场自锁！换成 `RLock` 后，同一线程可安全嵌套获取多次（进几次退几次即可）。
- **`Event`（线程安全事件旗语）**：内部维护一个布尔标志（`set()` 升旗、`clear()` 降旗、`is_set()` 查看、`wait(timeout)` 阻塞等旗升起）。它是**向所有后台传感器线程广播“全局急停 / 优雅退出”信号**的最佳工具！
- **`Semaphore(k)` / `BoundedSemaphore(k)`（计数信号量）**：允许最多 `k` 个线程同时进入受保护区域（例如限制最多 2 个线程同时请求本地受限的 USB 机械臂网关）。

> **死锁（Deadlock）成因与防坑铁律**：假设线程 1 先锁住“左臂锁 A”再去等“右臂锁 B”，而线程 2 偏偏先锁住“右臂锁 B”再去等“左臂锁 A”——两人各执一锁互不相让，程序将永久冻结！防范死锁的黄金纪律是：**第一，若必须同时持有多把锁，全项目严格按统一固定顺序加锁（如一律先锁 A 再锁 B，或按对象名称升序加锁）；第二，尽量别手搓多把锁，优先改用线程安全队列传递消息！**

### 2.4 `queue.Queue` 与具身实战 ①：只取最新帧，果断丢弃残影

在多线程工程中，“让线程 A 生产数据、线程 B 消费数据”根本不需要自己拿 `Lock` 苦苦保护列表——标准库 **`queue.Queue`** 底层早已把锁与唤醒条件封装得滴水不漏。

更妙的是，结合机器人真实痛点看：**当 `30 Hz` 相机采集线程把图像喂给推理或控制线程时，如果用无限长队列排队，一旦下游偶尔卡顿 100 毫秒，队列里就会积压好几帧历史旧图，导致机械臂永远在追着“过去时的残影”抓空！** 在 ROS 2 中，传感器话题专门为此设计了 `KeepLast(1)` 质量服务策略。在纯 Python 中，我们只需用容量为 `1` 的 `Queue(maxsize=1)` 就能写出十行优雅的**“单槽最新帧邮箱”**：

```python
import queue
from threading import Event, Thread
import time


def push_latest(mailbox: queue.Queue, item) -> None:
    """线程安全地写入最新传感器帧；若槽已满，果断弹出过期旧帧再放入新帧。"""
    try:
        mailbox.put_nowait(item)
    except queue.Full:
        try:
            mailbox.get_nowait()  # 丢弃无人消费的陈旧帧
        except queue.Empty:
            pass
        try:
            mailbox.put_nowait(item)
        except queue.Full:
            pass


frame_box: queue.Queue[int] = queue.Queue(maxsize=1)
stop_flag = Event()


def fast_camera_producer() -> None:
    frame_id = 0
    while not stop_flag.is_set() and frame_id < 5:
        frame_id += 1
        push_latest(frame_box, frame_id)
        time.sleep(0.005)  # 模拟高速连续产出第 1..5 帧


cam_thread = Thread(target=fast_camera_producer)
cam_thread.start()
cam_thread.join()  # 等高速相机连拍完 5 帧

# 慢速消费者此时才来取帧：旧帧 1~4 已被自动淘汰，拿到的一定是最新鲜的第 5 帧！
latest_frame = frame_box.get_nowait()
print("控制环读到的最新鲜相机帧编号:", latest_frame)  # 5
```

---

## 3. 深入浅出讲透 GIL 与现代无 GIL（Free-Threaded）演进

### 3.1 什么是 GIL？为什么传统 CPython 需要这把大锁？

聊 Python 并发，绕不开面试与工程第一高频词——**GIL（Global Interpreter Lock，全局解释器锁）**。

用零基础大白话拆解它的来龙去脉：CPython 解释器底层采用**引用计数**管理内存——每当一个变量指向某个对象，该对象头部的计数器就 `+1`；变量销毁就 `-1`；归零瞬间立刻释放内存。设想如果没有保护，两个 CPU 核心上的线程同时对同一个 Python 对象的引用计数器做增减，计数器一错乱，整个解释器就会发生底层内存崩溃（Segmentation Fault）。为了保持单线程执行速度最快且方便集成 C 语言扩展库，传统 CPython 设计了一把全局互斥锁：**在同一个进程内，同一时刻最多只允许一个线程持有 GIL 来解释执行 Python 字节码。**

这意味着：如果你写一段**100% 纯 Python 的 `for` 循环重度算术代码**，开 4 个线程放在 8 核 CPU 上跑，这 4 个线程只能轮流排队借用同一把 GIL 菜刀，无法吃满多核实现 4 倍提速。

### 3.2 破除两大认知误区：为什么 NumPy / PyTorch 多线程照样飞快？

围绕 GIL，初学者最容易跌进两个极端误区，必须一次性彻底澄清：

1. **误区一：“既然有 GIL 同一时刻只跑一个线程，那我写多线程不用加 `Lock` 了吧？”——错！** GIL 只保护 CPython 内部引用计数不崩，解释器每隔极短时间（默认 `sys.getswitchinterval()` 为 `5` 毫秒）就会强制让当前线程交出 GIL 换别人上场，而切换点恰好可能卡在 `counter += 1` 的读取与写回之间！业务共享状态依然必须加 `Lock`。
2. **误区二：“因为有 GIL，Python 多线程在机器人与 AI 里全是摆设？”——大错特错！** GIL 锁住的仅仅是“Python 字节码解释循环”。一旦线程进入底层 C / C++ / Rust / CUDA 代码，扩展库完全可以通过一行 `Py_BEGIN_ALLOW_THREADS` 宏**主动释放 GIL**！在以下具身高频场景中，多线程是实打实并行的：
   - **一切操作系统级 I/O 等待**（网络收发、磁盘读写、串口通信、`time.sleep`）；
   - **释放了 GIL 的科学计算与仿真 C++/GPU 算子**——如 `NumPy` 矩阵分解、OpenCV 图像编解码、`PyTorch` / `ONNX Runtime` 神经网络前向推理以及原生 MuJoCo C 动力学步进！

### 3.3 现代演进边界：Python 3.13 / 3.14 Free-Threaded（PEP 703）

更重要的时代变化是：**“Python 线程永远无法并行跑纯 Python CPU 计算”这句老话，如今必须加上明确的版本与构建边界！**

- 自 **Python 3.13** 起，官方正式合入了具有里程碑意义的 **PEP 703**，提供可选的 **Free-Threaded（自由线程 / 无 GIL）构建**（常见可执行文件名为 `python3.13t` / `python3.14t`）；到了 **Python 3.14**，Free-Threaded 支持已摆脱早期纯实验探索，进入正式支持阶段（Phase II）。
- 在代码中，你甚至可以随时查询当前解释器是否启用了 GIL（Python 3.13+ 提供 `sys._is_gil_enabled()`）。
- **严谨的工程落地态度**：① 目前主流操作系统与虚拟环境的**默认标准构建通常仍默认开启 GIL**；② 切换到 Free-Threaded 构建后，单线程字节码存在小幅性能折损，且部分老旧第三方 C 扩展若曾暗中依赖 GIL 偷懒不加锁，在无 GIL 环境下可能暴露并发 Bug。因此，在默认生产环境中，纯 Python 多核计算依然优先依靠下一节的**多进程**；若引入无 GIL 构建，务必针对目标依赖栈做完整的线程安全与压测验证。

---

## 4. `multiprocessing` 多进程与零拷贝共享内存

### 4.1 独立进程绕过 GIL 与阿姆达尔定律，为何必写 `__main__` 守卫？

既然 GIL 是“每个进程一把”，那么只要启动 $N$ 个独立的 Python **进程（Process）**，操作系统就会把它们分配到 $N$ 颗物理 CPU 核心上，各自握着自己的解释器与 GIL 真正并行狂奔！（注：并行加速上限受软件工程经典的**阿姆达尔定律**约束：若程序中可并行比例为 $p$，串行比例为 $1-p$，则 $N$ 核理论最大加速比为 $S(N) = \frac{1}{(1 - p) + p / N}$——串行瓶颈越重，盲目堆核收益越低。）

使用标准库 `multiprocessing` 时，有一条跨平台生死铁律：**任何启动子进程的代码，都必须包裹在 `if __name__ == "__main__":` 保护块内部！**

为什么？在 Windows 与 macOS 上，Python 默认采用 **`spawn`（全新孵化）模式**创建子进程：子进程启动后会从头重新 `import` 你的 `.py` 脚本文件，以便找到你要执行的任务函数。如果你把 `Process(...).start()` 或进程池顶格裸写在文件最外层，子进程一导入该文件就会再次执行启动语句生出孙进程，陷入无限克隆风暴直到内存耗尽！而加上 `if __name__ == "__main__":` 后，只有你亲手运行的那个主进程满足条件，子进程导入时 `__name__` 不是 `"__main__"`，便会自动跳过启动逻辑。

下面用一段纯 Python CPU 密集计算（批量检验多条候选轨迹是否发生边界碰撞）演示 `multiprocessing.Pool` 的标准写法。注意：**跨进程传递的任务函数必须定义在模块顶层**（不能是局部 `lambda` 或嵌套函数），否则 `pickle` 无法按名字找到它：

```python
from multiprocessing import Pool


def count_safe_points(seed_offset: int) -> int:
    """顶层纯函数：在独立子进程中执行纯 Python 几何安全点筛查（CPU 密集）。"""
    safe = 0
    for i in range(20_000):
        x = ((i + seed_offset) % 100) * 0.01
        y = ((i * 3 + seed_offset) % 100) * 0.01
        if x * x + y * y <= 1.0:
            safe += 1
    return safe


# 跨平台多进程铁律：必须在 __main__ 守卫块内创建并调用进程池！
if __name__ == "__main__":
    with Pool(processes=2) as proc_pool:
        counts = proc_pool.map(count_safe_points, [0, 10, 20, 30])
    print("各批次安全轨迹点数:", counts)
```

> **进程粒度边界**：启动新进程与跨进程通信存在毫秒级固有开销。切勿为“算一次 `2 + 2`”这种微秒级碎任务开进程池——**要把几十万次循环聚合成几大块（Chunk）再分发给各个子进程**，才能让多核收益远大于通信成本。

### 4.2 具身架构实战 ②：用 `shared_memory` 免除多进程百万像素拷贝税

多进程天然隔离内存（安全，一个子进程崩溃不会直接污染主进程内存），但代价是常规进程间通信（如 `multiprocessing.Queue`）必须先把 Python 对象用 **`pickle` 序列化成字节流、跨内核拷贝、再反序列化还原**。传几个状态标量毫无压力，但如果双臂机器人每秒要把 3 路 `640x480x3` 的图像传给独立的视觉日志进程，光序列化拷贝就会吃掉巨量延迟。

自 Python 3.8 起，标准库提供了 **`multiprocessing.shared_memory`**——直接在操作系统内存中开辟一块跨进程共用的物理内存窗，读写双方通过零拷贝的 `memoryview`（或在科学计算中直接映射为 `numpy.ndarray(..., buffer=shm.buf)`）原地读写字节！

下面我们用纯标准库 `struct` + `SharedMemory` 在单进程内完整演示“创建共享内存 → 按名称跨句柄零拷贝附着读取 → 安全关闭与释放”的标准生命周期契约：

```python
from multiprocessing import shared_memory
import struct

# 准备打包 3 个双精度浮点关节角 (格式 '3d' 固定占 3 * 8 = 24 字节)
fmt = "3d"
byte_size = struct.calcsize(fmt)

# 1. 生产者进程：申请一块 24 字节的操作系统级共享内存块
shm_writer = shared_memory.SharedMemory(create=True, size=byte_size)
try:
    # 直接向共享内存缓冲区写入关节角，零 pickle 序列化开销！
    struct.pack_into(fmt, shm_writer.buf, 0, 0.15, -0.80, 1.25)

    # 2. 消费者进程（仅需拿到字符串名称 shm_writer.name 即可直接附着同一块物理内存！）
    shm_reader = shared_memory.SharedMemory(name=shm_writer.name)
    try:
        joints = struct.unpack_from(fmt, shm_reader.buf, 0)
        print(f"共享内存 [{shm_writer.name}] 零拷贝读出关节角:", joints)
    finally:
        shm_reader.close()  # 每个使用方结束时都必须 close() 断开自身映射
finally:
    shm_writer.close()
    shm_writer.unlink()     # 极其关键：由创建方调用 unlink() 通知操作系统彻底销毁该内存块！
```

---

## 5. 现代统一执行器首选：`concurrent.futures`

在实际工程中，很少有人手动创建几十个 `Thread` 或 `Process` 对象再去挨个 `join()`。Python 标准库 `concurrent.futures` 提供了一套高度统一的**池化执行器（Executor）接口**：

- **`ThreadPoolExecutor(max_workers=...)`**：复用固定数量的工作线程，专治阻塞式网络/磁盘/硬件 I/O；
- **`ProcessPoolExecutor(max_workers=...)`**：复用固定数量的工作进程，专治可分块的 CPU 密集计算（记得放在 `if __name__ == "__main__":` 内）。

两者的方法名一模一样！既可以用 `pool.map(fn, items)` 按原顺序批量拿结果，也可以用 **`pool.submit(fn, *args)`** 拿到代表未来结果的 **`Future`（期物）对象**，再配合 **`as_completed()`** 实现“谁先跑完就立刻先处理谁”，并支持超时与异常透传：

```python
from concurrent.futures import ThreadPoolExecutor, as_completed
import time


def query_lidar_zone(zone_id: int, delay_s: float) -> tuple[int, float]:
    if zone_id < 0:
        raise ValueError("非法扇区编号")
    time.sleep(delay_s)
    return zone_id, round(2.5 - 0.3 * zone_id, 2)


# 使用 with 自动管理线程池生命周期：退出缩进块时自动等待池内任务收尾并释放线程
with ThreadPoolExecutor(max_workers=3) as pool:
    tasks = [
        pool.submit(query_lidar_zone, 1, 0.04),
        pool.submit(query_lidar_zone, 2, 0.01),  # 2 号扇区响应最快！
        pool.submit(query_lidar_zone, -1, 0.02), # 故意传入非法编号触发异常
    ]

    # as_completed 按“实际完成先后”而非提交顺序逐个产出 Future（可设整体 timeout）
    for fut in as_completed(tasks, timeout=1.0):
        try:
            zid, dist_m = fut.result()  # 调用 .result() 时若子线程曾抛异常，会在此原样重抛！
            print(f"扇区 {zid} 先行返回: 距离={dist_m} m")
        except ValueError as err:
            print(f"捕获子任务异常，系统未崩溃: {err}")
```

运行可见：未进入睡眠就立刻报错的非法扇区最先被捕获，随后耗时仅 `0.01s` 的扇区 `2` 先于耗时 `0.04s` 的扇区 `1` 打印出来，异常在调用 `fut.result()` 时被精准拦截，绝不会悄无声息地被吞没！

---

## 6. `asyncio` 异步协程从零入门与 `TaskGroup` 结构化并发

### 6.1 零基础拆解：`async def`、`await` 与事件循环如何运转？

当你需要同时维持成百上千条高并发网络连接（如多机器人集群 WebSocket 遥测网关、异步调用多个大模型微服务），开几千个操作系统线程会白白耗尽数 GB 栈内存与上下文切换开销。此时，单线程协作式并发——**`asyncio` 异步协程**正式登场（注：早期 Python 曾用生成器 `yield` 模拟协程，现代工程一律使用原生的 `async` / `await` 语法）。

初学者只需抓住**三个核心词**，就能彻底看懂异步代码：

1. **`async def`（声明协程函数）**：在 `def` 前加上 `async`，调用它**不会立刻执行内部代码**，而是返回一个“待执行的协程配方对象（Coroutine）”。
2. **`asyncio.run(main())`（启动事件循环主厨）**：在程序入口启动单线程**事件循环（Event Loop）**，由它集中调度所有协程。
3. **`await`（主动礼让挂起点）**：只能在 `async def` 内部使用。当代码写下 `await asyncio.sleep(0.05)` 或异步读取套接字时，当前协程是在主动对事件循环说：*“我等的数据还没到，先把 CPU 控制权让给别的就绪协程去跑吧；等数据到了再从这一行唤醒我接着往下走！”*

正因为所有协程都跑在**同一个线程**里，且只有在明确标出 `await` 的地方才可能发生切换，两行普通赋值语句之间绝不会被半路打断，从而大幅减少了锁竞争的烦恼。先通过一个零门槛最小示例亲眼看看协程是如何交错运行的：

```python
import asyncio


async def ping_node(node_name: str, wait_s: float) -> str:
    print(f"[{node_name}] 发出异步心跳...")
    await asyncio.sleep(wait_s)  # 主动挂起让出控制权，事件循环立刻去跑别的协程！
    print(f"[{node_name}] 收到心跳回执")
    return f"{node_name}:OK"


async def demo_entry() -> None:
    # gather 同时把两个协程排入事件循环并发推进
    replies = await asyncio.gather(
        ping_node("左机械臂", 0.03),
        ping_node("头部相机", 0.01),
    )
    print("汇总状态:", replies)


asyncio.run(demo_entry())
```

输出顺序会先打印两句“发出异步心跳”，接着等待更短的“头部相机”先打印回执，最后 `gather` 按传入顺序返回 `['左机械臂:OK', '头部相机:OK']`。

### 6.2 头号工程死穴：严禁在 `async def` 中直接调同步阻塞函数！

初学 `asyncio` 最惨痛的翻车现场，就是在 `async def` 函数里顺手写了传统的 `time.sleep(1)` 或同步 HTTP 库 `requests.get(url)`：

- **`await asyncio.sleep(1)`（正确，异步非阻塞）**：礼貌挂起当前协程，事件循环立刻转身去执行其他几十个任务；
- **`time.sleep(1)`（致命错误，同步硬阻塞）**：没有 `await` 让出控制权，直接把**唯一的事件循环主线程**原地冻僵 1 秒钟，所有其他协程全部陪葬卡死！

**工程救急锦囊**：如果你确实必须在 `asyncio` 程序里调用某个没有异步版本的遗留阻塞函数（例如厂家只提供了同步 C 驱动接口 `read_can_bus_sync()`），请使用 Python 3.9+ 内置的 **`await asyncio.to_thread(...)`**——它会自动把这次阻塞调用丢进后台工作线程池执行，等跑完了再异步唤醒事件循环，完美保住主循环的丝滑响应：

```python
import asyncio
import time


def legacy_blocking_sdk(port: str) -> str:
    """厂家提供的老旧同步硬件函数：内部硬阻塞，无法直接改写成 async。"""
    time.sleep(0.02)
    return f"{port}_READY"


async def safe_bridge() -> None:
    # 用 asyncio.to_thread 将同步阻塞调用安全卸载到后台线程，绝不卡死事件循环！
    status = await asyncio.to_thread(legacy_blocking_sdk, "/dev/ttyUSB0")
    print("遗留硬件桥接返回:", status)


asyncio.run(safe_bridge())
```

### 6.3 结构化并发首选：`asyncio.TaskGroup` 与 `asyncio.timeout`

只写一串顺序的 `await a(); await b()` 仍然是串行等待；要让多个协程真正并发跑起来，需要把它们包装成**任务（Task）**。

早期教程常教你随手写 `asyncio.create_task(coro)`，但这就像放出断了线的风筝（孤儿任务）：一旦忘了保存它的引用或忘了 `await`，里面的异常可能丢失，外层函数报错退出时后台任务还在乱跑。自 **Python 3.11** 起，官方强烈推荐使用 **`asyncio.TaskGroup`（结构化并发）** 配合 **`asyncio.timeout`**：

- **强生命周期绑定**：保证在离开 `async with asyncio.TaskGroup() as tg:` 缩进块之前，组内创建的所有任务必定全部汇合完毕（与 `asyncio.gather` 相比，`TaskGroup` 对失败传播和取消生命周期的约束更严密）。
- **故障自动联动取消**：组内任意一个任务抛异常或外层触发 `asyncio.timeout` 超时，`TaskGroup` 会第一时间自动向其余仍在运行的兄弟任务发送取消信号（注入 `asyncio.CancelledError`），清理干净后再统一向上汇报异常！

> **取消信号纪律**：当协程被超时取消时，它当前停靠的 `await` 语句会抛出 `asyncio.CancelledError`。如果你在协程里写了 `try ... finally:` 做收尾清理是完全正确的；但**千万不要用宽泛的异常捕获把 `CancelledError` 吞掉不重抛**，否则外部超时控制器将永远等不到它退出！

（补充工程常识：在写机器人高频周期循环时，切勿靠简单的 `while True: do_work(); await asyncio.sleep(0.02)` 硬算时间，因为 `do_work()` 自身也耗时，累加会导致频率漂移；应使用单调递增硬件时钟 `time.monotonic()` 计算下一拍的精确剩余睡眠时间。而对于“每天凌晨两点清理并归档遥测数据”这类跨天关键任务，则应交给操作系统的 `systemd timer` 或 `cron` 配合文件锁执行，避免单进程意外退出后彻底停摆。）

---

## 7. Python 并发模型全景选型与具身综合实战

### 7.1 四大并发武器一表选型

在动手写并发代码前，先对照下表花 5 秒钟确认你的瓶颈类型：

| 任务瓶颈与场景特征 | Python 标准首选方案 | 具身机器人典型应用场景 | 核心避坑铁律 |
| :--- | :--- | :--- | :--- |
| **少量阻塞式 I/O** 或遗留同步 SDK | `ThreadPoolExecutor` / `threading` + `Queue` | 串口 IMU 读取、相机采集最新帧缓冲、并发拉取少量配置 | 共享状态加 `with Lock:`；生产者-消费者用 `Queue` |
| **高并发原生异步 I/O** 与实时多路汇合 | `asyncio` + `TaskGroup` + `timeout` | 同时请求视觉/语音/VLA 服务并设严格毫秒级超时看门狗 | 严禁调同步 `time.sleep`；遗留阻塞函数套 `to_thread` |
| **纯 Python CPU 密集计算**（默认有 GIL） | `ProcessPoolExecutor` / `multiprocessing` | 离线批量解析数千个轨迹包、纯 Python 采样路径搜索 | 必写 `if __name__ == "__main__":`；大数组走 `shared_memory` |
| **底层释放 GIL 的 C++/GPU 重算子** | `ThreadPoolExecutor` 或框架原生批处理 | NumPy 矩阵运算、ONNX/PyTorch 推理线程与控制环并行 | 控制线程数勿超物理核数，防止底层 OpenMP 线程过度争抢 |

### 7.2 综合实战：100 ms 预算下的多模态感知并发汇聚与超时安全降级

现在，我们用 Python 3.11+ 最地道的 **`asyncio.TaskGroup` + `asyncio.timeout`** 编写一段贴近真机架构的**多模态感知协调器**！

场景设定：移动机器人在每个决策步只有 **100 ms（`0.10 s`）** 的硬实时预算，必须同时拿到**“视觉障碍检测”、“语音口令解析”与“底盘里程计”**三路结果才允许下发前进速度；一旦任何一路（如云端语音接口）超时未归，必须自动取消未完请求、回收通信句柄，并立即输出 **`0.0 m/s` 安全悬停指令**：

```python
import asyncio


async def fetch_modality(name: str, latency_s: float, result_val):
    """模拟单路异步传感器查询，演示被超时取消时的优雅资源清理。"""
    try:
        await asyncio.sleep(latency_s)
        return result_val
    except asyncio.CancelledError:
        print(f"  -> [{name}] 收到超时取消信号，已安全释放通信通道！")
        raise  # 铁律：清理完毕后必须原样重新抛出 CancelledError！


async def step_perception_cycle(voice_latency_s: float) -> dict:
    """在 100ms 硬实时预算内并发汇聚三路感知；超时则自动触发零速悬停降级。"""
    try:
        async with asyncio.timeout(0.10):  # 设定 100ms 铁血看门狗截止期
            async with asyncio.TaskGroup() as tg:
                t_vis = tg.create_task(
                    fetch_modality("视觉检测", 0.035, {"clear": True})
                )
                t_odom = tg.create_task(
                    fetch_modality("里程计", 0.015, {"vx": 0.4})
                )
                t_asr = tg.create_task(
                    fetch_modality("语音解析", voice_latency_s, "GO_FORWARD")
                )

        # 能走到这里，说明三路任务在 100ms 内全部成功汇合！
        vis, odom, cmd = t_vis.result(), t_odom.result(), t_asr.result()
        target_vx = 0.6 if (vis["clear"] and cmd == "GO_FORWARD") else 0.0
        return {"mode": "NORMAL", "cmd_vx_mps": target_vx, "odom": odom["vx"]}

    except TimeoutError:
        # 任一慢节点超时：TaskGroup 已在离开上下文前自动取消并等待慢任务清理完毕！
        return {"mode": "DEGRADED_HOVER", "cmd_vx_mps": 0.0, "odom": None}


async def main() -> None:
    print("=== 第 1 拍：网络通畅（三路耗时 35ms / 15ms / 45ms，并发仅需 ~45ms）===")
    res_ok = await step_perception_cycle(voice_latency_s=0.045)
    print("控制决策:", res_ok)

    print("\n=== 第 2 拍：语音云端抖动卡顿 250ms（触发 100ms 超时看门狗）===")
    res_slow = await step_perception_cycle(voice_latency_s=0.250)
    print("控制决策:", res_slow)


if __name__ == "__main__":
    asyncio.run(main())
```

运行这段脚本，终端将精准输出两拍截然不同的安全响应：

```text
=== 第 1 拍：网络通畅（三路耗时 35ms / 15ms / 45ms，并发仅需 ~45ms）===
控制决策: {'mode': 'NORMAL', 'cmd_vx_mps': 0.6, 'odom': 0.4}

=== 第 2 拍：语音云端抖动卡顿 250ms（触发 100ms 超时看门狗）===
  -> [语音解析] 收到超时取消信号，已安全释放通信通道！
控制决策: {'mode': 'DEGRADED_HOVER', 'cmd_vx_mps': 0.0, 'odom': None}
```

看，在没有写一行繁琐锁代码的前提下，我们实现了**并行省时（45 ms < 35+15+45=95 ms）**、**硬性毫秒截止期保护**、**未完成协程自动取消回收**与**故障零速悬停兜底**——这就是现代结构化并发赋予具身系统的工程确定性！

---

## 8. 具身连接点：从本章通往机器人技术栈

- **操作系统线程调度、缓存一致性与内存模型**：若想从计算机体系结构底层深挖进程页表隔离、上下文切换成本与硬件原子指令（CAS），请衔接阅读[03｜并发、并行与编程语言](../cs-foundations/03-并发并行与编程语言.md)。
- **异常链与上下文资源契约**：本章 `with Lock():`、`SharedMemory` 的 `try/finally` 与 `ExceptionGroup` 异常处理，直接建立在[09 · 异常、断言与调试](./09-Exceptions-and-Debugging.md)与[10 · 迭代器、上下文管理器、描述符与元类](./10-Advanced-Features.md)的基础之上。
- **ROS 2 执行器（Executors）、回调组与 `KeepLast(1)` QoS**：本章手写的单槽最新帧 `Queue(maxsize=1)` 与并发回调隔离思想，正是理解[ROS2 DDS 实时通信、`ros2_control` 与 TF2 坐标树](../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md)中 `MultiThreadedExecutor` 与 `ReentrantCallbackGroup` 的最佳跳板。
- **真机高频控制环与异步大模型快慢双系统（System 1 / System 2）**：将慢速视觉语言推理与高频电机安全闭环解耦并配以看门狗降级，将在[全身遥操作与 Sim-to-Real 零样本真机部署](../embodied-core/13-Whole-Body-Teleop-and-Sim2Real-Safety.md)中全面落地。

---

## 9. 常见误区

- **不看任务瓶颈，给纯 Python CPU 密集循环盲目开十几个普通 `Thread`**：在默认开启 GIL 的 CPython 中不仅无法多核提速，反而因线程频繁争抢 GIL 增加切换损耗；纯 Python 重计算应改用 `ProcessPoolExecutor` 或向量化 C 扩展。
- **误以为“有 GIL 就不会有线程安全问题”**：`counter += 1`、字典复合读写等操作在字节码间随时可能被切换打断，多线程共享可变状态依然必须使用 `with Lock():` 或 `queue.Queue`。
- **把“Python 3.13+ 支持 Free-Threaded”误解为“所有环境已默认无 GIL 且所有库绝对安全”**：是否无 GIL 取决于具体安装的解释器构建，生产启用前必须实测 C 扩展线程安全性。
- **在 `async def` 协程中直接调用 `time.sleep()` 或同步网络/串口阻塞库**：直接冻死整个单线程事件循环；应改用原生异步库，或用 `await asyncio.to_thread(...)` 卸载到工作线程。
- **跨平台写 `multiprocessing` 漏掉 `if __name__ == "__main__":`**：在 macOS / Windows 的 `spawn` 模式下会引发子进程无限递归创建风暴。
- **用普通 `multiprocessing.Queue` 高频传输数兆字节的原始相机大图**：`pickle` 序列化与跨内核拷贝会严重拖慢帧率，大体积张量应采用 `multiprocessing.shared_memory`。
- **持锁执行慢速网络请求，或在协程中捕获并吞掉 `asyncio.CancelledError`**：前者让所有等待该锁的线程退化为串行罚站，后者会导致 `asyncio.timeout` 超时取消彻底失效。

---

## 小结

- 先分清坐标再选工具：**并发**重在交替统筹多任务，**并行**重在多核物理同算；阻塞式硬件/网络等待选 `ThreadPoolExecutor` 或 `threading` + `queue.Queue`，高并发异步协调与超时控制选 `asyncio`，默认 CPython 下绕过 GIL 跑纯 Python 重计算选 `ProcessPoolExecutor`。
- 多线程共享内存但需警惕**竞态条件**，务必最小化 `with Lock():` 临界区并统一加锁顺序防死锁；针对高频传感器与控制环耦合，可用 `Queue(maxsize=1)` 非阻塞覆写实现“丢弃过期残影、只取最新帧”。
- 理解 **GIL** 的保护边界：I/O 等待及释放 GIL 的 NumPy / PyTorch C++ 算子在多线程下均可真正并行；同时客观看待 Python 3.13/3.14 Free-Threaded 构建的演进与验证要求。
- 多进程须严守 `__main__` 入口保护，大块字节/图像跨进程传递优先使用 **`shared_memory`** 零拷贝并在结束时配对调用 `close()` 与 `unlink()`；现代 `asyncio` 首选 **`TaskGroup` + `timeout`** 实现生命周期严密受控的结构化并发。

---

## 练习与参考答案

1. **为什么两个线程不加锁同时对初始为 `0` 的全局变量执行 10,000 次 `count += 1`，哪怕在有 GIL 的默认 CPython 中最终结果也常常小于 `20000`？**
   - **参考答案**：`count += 1` 并非不可分割的原子操作，它在底层拆分为“读取旧值、算术加一、写回新值”多条字节码；GIL 可能在读取与写回之间切换线程，导致后写回的线程用过期的计算结果覆盖另一线程已完成的递增。应使用 `with lock:` 保护该临界区。
2. **在 `async def` 协程里等待 50 毫秒，写 `time.sleep(0.05)` 和 `await asyncio.sleep(0.05)` 有什么本质区别？如果必须调用一个没有异步版本的阻塞硬件读取函数 `read_usb()` 该怎么办？**
   - **参考答案**：`time.sleep(0.05)` 会同步阻塞事件循环所在的唯一操作系统线程，导致同进程内所有其他协程全部停摆 50 毫秒；`await asyncio.sleep(0.05)` 则主动挂起当前协程并将控制权交还事件循环去调度其他就绪任务。调用遗留同步阻塞函数应使用 `await asyncio.to_thread(read_usb)`。
3. **在机器人视觉系统中，主进程每秒从工业相机拿到 60 帧 `1280x720x3` 的图像，需要传给独立的子进程做重度分析，为什么推荐 `multiprocessing.shared_memory` 而非普通 `multiprocessing.Queue`？使用时退出前要注意什么？**
   - **参考答案**：普通进程队列每次传递都需经过 `pickle` 序列化与内核管道内存拷贝，高频大图会耗尽 CPU 带宽；`shared_memory` 允许不同进程直接映射同一块物理内存实现零拷贝读写。退出时每个访问进程都需调用 `.close()`，且必须由负责生命周期的主进程调用一次 `.unlink()` 释放系统共享内存块，防止内存泄漏。
4. **相比在代码里零散调用 `asyncio.create_task()`，Python 3.11+ 的 `asyncio.TaskGroup` 带来了哪些工程安全收益？**
   - **参考答案**：`TaskGroup` 实现了结构化并发——保证离开 `async with` 代码块前组内所有子任务均已执行完毕，杜绝无人等待的“孤儿任务”；且一旦组内任一子任务抛出异常或外层超时，会自动取消其余兄弟任务并可靠传播异常，避免静默失败与后台状态泄漏。

---

## 参考与来源

- [Python 官方标准库 — `threading` 基于线程的并行](https://docs.python.org/3/library/threading.html)
- [Python 官方标准库 — `multiprocessing` 与 `shared_memory`](https://docs.python.org/3/library/multiprocessing.shared_memory.html)
- [Python 官方标准库 — `concurrent.futures` 启动并行任务](https://docs.python.org/3/library/concurrent.futures.html)
- [Python 官方标准库 — `asyncio` 协程与 `TaskGroup`](https://docs.python.org/3/library/asyncio-task.html)
- [PEP 703 — Making the Global Interpreter Lock Optional in CPython](https://peps.python.org/pep-0703/)
