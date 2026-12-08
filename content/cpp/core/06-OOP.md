# 06 · 类、继承与运行时多态

> **学习目标**：从零掌握 C++ `class` 与 `struct` 的语法细节及默认权限差异，运用封装守卫类不变量（Class Invariant）；吃透构造函数成员初始化列表（严防“按声明顺序而非列表顺序初始化”陷阱）、`explicit` 防隐式转换、析构函数、`this` 指针、`const` 成员函数与拷贝控制初识（零法则与 `= delete`）；理解“组合优于深继承”与对象切片风险，洞悉 `virtual`/`override`/`final`、纯虚接口类、`vptr`/`vtable` 虚表内存布局及多态基类虚析构铁律，实现仿真电机与真实总线电机的多态安全切换。

> **前置建议**：请先完成 [03 · 函数与参数传递](./03-Functions.md) 与 [05 · 指针、引用与现代所有权](./05-Pointers.md)（特别是引用传参与 `std::unique_ptr` 独占所有权）；若熟悉 Python 类机制，可对照 [Python 面向对象编程](../../python-core/07-OOP.md) 理解静态编译期封装与虚函数表的底层差异。

---

## 1. 从“裸露数据包”到“自守卫机械模组”：`struct`、`class` 与类不变量

### 1.1 为什么散装变量管不好一台物理电机？

在上一章末尾，我们曾用一个简单的聚合包 `struct ImuChannel` 把传感器数据捆在一起。但如果我们要表示一台**带机械限位的机器人膝关节电机**，要求它的目标角度 `target_rad` **在任何时刻都绝对不能超出 `[-0.5, +2.1]` 弧度的安全范围**，否则就会撞断碳纤维连杆——如果继续把字段全部敞开暴露在外面，工程中任何一处代码随手写一句 `knee.target_rad = 9.9;`，灾难就会瞬间发生。

这就是面向对象编程（OOP）中**封装（Encapsulation）**的真正使命：封装绝不是机械地给每个变量配一对毫无校验的 `get_x()` / `set_x()`，而是像给精密谐波减速器套上一层金属防尘装甲——**把脆弱的内部状态锁进私有舱室，只对外留出经过严格安检的操作旋钮，确保对象从诞生的第一刻直到销毁，永远满足“类不变量（Class Invariant）”**！

### 1.2 从零手写第一个 C++ `class`（牢记右花括号后的分号！）

我们手把手用 C++ 写出第一个带物理限位保护的关节类 `SafeJoint`，并逐行拆解刚从 Python 转来时最容易忽略的语法规则：

```cpp
#include <algorithm>
#include <iostream>

class SafeJoint {
public: // 公有区：外部代码允许直接调用的“安全控制面板”
    SafeJoint(double min_rad, double max_rad)
        : min_rad_(std::min(min_rad, max_rad)),
          max_rad_(std::max(min_rad, max_rad)),
          current_rad_(std::clamp(0.0, min_rad_, max_rad_)) {}

    void set_target(double desired_rad) {
        // 唯一修改入口强制执行 std::clamp 裁剪，誓死捍卫类不变量！
        current_rad_ = std::clamp(desired_rad, min_rad_, max_rad_);
    }

    double position() const { return current_rad_; }

private: // 私有区：外部代码绝对无法直接触碰的“内部机芯”（主流约定加尾部下划线 _）
    double min_rad_;
    double max_rad_;
    double current_rad_;
}; // <-- 初学者头号语法铁律：class / struct 右花括号末尾必须写英文分号 ; ！

int main() {
    SafeJoint knee{-0.5, 2.1};
    knee.set_target(5.0); // 外部误发超限指令 5.0 rad，内部自动安全截断至 2.1 rad
    // knee.current_rad_ = 5.0; // 编译直接报错：'current_rad_' is a private member!
    std::cout << "Safe knee pos = " << knee.position() << " rad\n";
    return 0;
}
```

请立刻把上面代码里的三个核心语法细节记牢：

1. **访问说明符（Access Specifiers）**：`public:` 下方声明的成员全程序可见；`private:` 下方声明的成员只有本类自己的成员函数能读写——不像 Python 的 `_attr` 只是君子协定，C++ 编译器对越权访问 `private` 会直接拒绝编译！第 4 节继承中还会见到第三种 `protected:`。
2. **成员变量命名约定**：为了在成员函数里一眼分清“哪个是类自己的成员变量、哪个是外部传进来的局部参数”，Google 与 ROS 2 等主流 C++ 规范普遍在私有成员变量名末尾加下划线（如 `current_rad_`）。
3. **右花括号末尾的分号 `};`**：函数定义 `{ ... }` 末尾不需要分号，但 **`class { ... };` 和 `struct { ... };` 末尾必须写分号**！漏掉这颗分号会产生一长串看似莫名其妙的编译报错。

### 1.3 揭秘 `struct` 与 `class` 的唯一语言差异

很多初学者以为“C++ 的 `struct` 不能写成员函数或不能继承，只有 `class` 才是真正的类”——这是一个流传极广的误解！

在标准 C++ 语法层面，**`struct` 与 `class` 的能力 100% 等价，`struct` 照样能写构造函数、析构函数和虚函数；两者全语言唯一的区别仅仅是“没写访问说明符时的默认权限”**：

- **`struct` 默认是 `public`**（成员默认公开，继承时默认也是 `public` 继承）；
- **`class` 默认是 `private`**（成员默认私有，继承时默认也是 `private` 继承）。

在现代机器人工程中，我们按清晰的**语义分工**使用它们：当各个字段彼此独立、随便改哪个都不会破坏自洽性时（例如三维坐标 `struct Vec3 { double x{}; double y{}; double z{}; };` 或传感器原始帧），用 **`struct`**；一旦字段之间存在必须联动守卫的不变量（例如 `min_rad_ <= current_rad_ <= max_rad_`）或持有硬件资源句柄时，一律用 **`class`**！

---

## 2. 构造函数、成员初始化列表、`explicit` 与声明顺序陷阱

### 2.1 成员初始化列表 vs 函数体内赋值

**构造函数（Constructor）**是与类同名、**没有返回类型**的特殊成员函数，专门负责在对象诞生那一刻建立合法初始状态（若你一个构造函数都没写，编译器会自动合成无参默认构造函数；一旦你写了有参构造，默认构造就不再自动生成，若仍需要可显式写 `ClassName() = default;`）。

请仔细观察 1.2 节构造函数参数括号后面紧跟的那串冒号语法：`: min_rad_(...), max_rad_(...), current_rad_(...) {}`——它叫作**成员初始化列表（Member Initializer List）**。很多有 Python `__init__` 习惯的同学喜欢把冒号省掉，进花括号 `{}` 里面再写 `min_rad_ = min_rad;`。**在 C++ 中，请养成一律使用成员初始化列表的铁律**，原因有二：

1. **三类特殊成员别无选择**：`const` 常量成员、引用成员（`T&`）以及本身没有无参默认构造函数的类类型成员，在进入 `{` 左花括号之前就必须完成初始化，写在 `{}` 里赋值会直接编译报错！
2. **消除无谓的二次返工**：对于 `std::string` 或 `std::vector` 成员，写在初始化列表里是**一步到位直接构造**；若留到 `{}` 函数体里再赋值，编译器会先在 `{` 之前调一次默认构造造出空对象，进 `{}` 后再调一次赋值运算符覆盖它，白白浪费一次操作。

此外，如果一个类提供多个重载构造函数，可以使用 C++11 **委托构造（Delegating Constructor）**让简化版构造函数直接转调主构造函数，避免把校验逻辑抄写两遍；若写了有参构造后仍希望保留无参默认构造，可显式声明 `= default`：

```cpp
#include <iostream>

class PdGainConfig {
public:
    // 1. 主构造函数：用成员初始化列表一步到位初始化 const 成员与增益参数
    PdGainConfig(int joint_id, double kp, double kd)
        : joint_id_(joint_id), kp_(kp), kd_(kd) {}

    // 2. 委托构造：只传 joint_id 时，直接转调上面的三参主构造函数赋予默认安全增益
    explicit PdGainConfig(int joint_id) : PdGainConfig(joint_id, 25.0, 1.2) {}

    double kp() const { return kp_; }
    double kd() const { return kd_; }
    int id() const { return joint_id_; }

private:
    const int joint_id_; // const 成员必须在成员初始化列表中初始化！
    double kp_{0.0};
    double kd_{0.0};
};

int main() {
    const PdGainConfig hip_cfg{3}; // 触发委托构造 -> kp=25.0, kd=1.2
    std::cout << "Joint " << hip_cfg.id() << " kp = " << hip_cfg.kp() << '\n';
    return 0;
}
```

### 2.2 高频隐蔽 UB：成员初始化永远按“声明顺序”，绝不按列表书写顺序！

这是 C++ 面试与工程排障中排名第一的构造函数陷阱，请对比下面错误的声明顺序与正确的修复写法：

```cpp
#include <cstddef>
#include <vector>

// 致命反例（切勿模仿！）：如果 private 区把 std::vector<double> data_ 声明在 step_count_ 前面，
// 哪怕初始化列表写成 : step_count_(n), data_(step_count_, 0.0) {}，
// 编译器依然会先执行排在第 1 顺位的 data_(step_count_, 0.0)，读到未初始化的随机垃圾值触发 UB！

class SafeTrajectoryBuffer {
public:
    explicit SafeTrajectoryBuffer(std::size_t n)
        : step_count_(n), data_(step_count_, 0.0) {} // 书写顺序与下方声明顺序严格一致！

    std::size_t steps() const { return step_count_; }
    std::size_t buf_size() const { return data_.size(); }

private:
    std::size_t step_count_;   // 第 1 顺位声明：先算好步数！
    std::vector<double> data_; // 第 2 顺位声明：再安全依赖 step_count_ 分配内存！
};
```

为什么 C++ 标准非要规定**“严格按照成员在类体内声明的上下顺序初始化，完全无视初始化列表里的书写顺序”**？答案是为了保证析构安全！因为一个类可能有三四个不同的构造函数（各自列表顺序可能不同），但**析构函数只有一个**——为了确保析构函数永远能按确定唯一的逆序安全销毁成员，构造顺序就必须死死绑定在唯一的“类内声明顺序”上！

**防坑双保险**：① 永远让初始化列表的书写顺序与 `private:` 声明顺序保持 100% 一致；② 编译时始终开启 `-Wall`（GCC/Clang 的 `-Wreorder` 检查一旦发现顺序倒置会立刻发出醒目警告！）。

### 2.3 单参数构造函数的隐式转换惊魂与 `explicit`

在 C++ 中，任何**只需传入一个实参就能调用**的构造函数（包括第 2、3 个参数带有默认值的多参构造），如果不加特殊修饰，编译器会自作主张把它当成一条**“从参数类型悄悄变成该类对象的隐式转换通道”**！

想象你写了 `class CanFrameBuffer { public: CanFrameBuffer(int byte_capacity); };`，又有一个发送函数 `void transmit(const CanFrameBuffer& buf);`。某天同事手滑写错了参数：`transmit(16);`——本意想发编号 16，结果编译器一声不吭地把整数 `16` 隐式构造成了一个“容量 16 字节的空临时缓冲包”发上了总线！

消除这一隐患只需在构造函数前加上关键字 **`explicit`**：

```cpp
class CanFrameBuffer {
public:
    // 加上 explicit：彻底封死“整数悄悄变缓冲对象”的隐式转换暗门！
    explicit CanFrameBuffer(int byte_capacity) : capacity_(byte_capacity) {}
    int capacity() const { return capacity_; }

private:
    int capacity_;
};

void transmit(const CanFrameBuffer& buf) { (void)buf; }

int main() {
    // transmit(16);                     // 编译报错拦截！不允许从 int 隐式转换
    transmit(CanFrameBuffer{16});        // 合法：程序员显式写出意图，清清楚楚！
    return 0;
}
```

**工程铁律：所有单参数可调用的构造函数，除非你刻意设计数学包装类型，否则一律默认加上 `explicit`！**

---

## 3. 析构函数、`this` 指针、`const` 成员函数与拷贝控制初识

### 3.1 析构函数 `~ClassName()`：确定性谢幕与自动抱闸

与构造函数相对，**析构函数（Destructor）**名字写作波浪号加类名 `~ClassName()`，同样无返回值且**绝不接受任何参数**。当栈对象离开花括号 `{}` 作用域，或者托管它的 `std::unique_ptr` 销毁时，C++ 保证在**精确到微秒的那一瞬间**自动执行析构函数，并按与构造**严格相反的顺序**逐一销毁各个成员变量！

这正是 C++ 在具身真机控制中封神的 **RAII（资源获取即初始化，第 13 章将全面升华）** 根基：在真实机器人电机类中，我们只需在析构函数里写下“下发零电流并锁死电磁机械抱闸”——此后哪怕上层逻辑提前 `return` 退出，机械臂也绝不会因为没人发停机指令而软塌砸向实验台！

### 3.2 祛魅 `this` 指针、`const` 成员函数、`static` 与 `friend`

在 Python 里写类方法，第一个参数必须显式敲出 `def position(self):`。在 C++ 里为什么不用写 `self` 就能直接访问 `current_rad_`？因为编译器在幕后给每个非静态成员函数悄悄塞了一个隐藏指针参数 **`this`**（指向当前调用该方法的那个对象实例，写 `this->current_rad_` 与直接写 `current_rad_` 等价）。

理解了隐藏的 `this`，你就能瞬间顿悟初学者最常漏写的**尾部 `const` 成员函数**：

```cpp
class ImuReading {
public:
    explicit ImuReading(double pitch) : pitch_rad_(pitch) {}

    // 关键！小括号后面的 const 实际上是在修饰隐藏的 this 指针（变成 const ImuReading* const this），
    // 郑重向编译器承诺：“调用我只读数据，绝不修改对象的逻辑状态！”
    double pitch() const { return pitch_rad_; }

private:
    double pitch_rad_;
};

// 下游控制函数按第 03 章规范接收只读引用 const ImuReading&
double check_tilt(const ImuReading& imu) {
    // 如果上面 pitch() 末尾漏写了 const，这里会直接编译报错！
    // 因为编译器不敢在一个承诺只读的 const 对象上调用“未承诺不改状态”的普通方法！
    return imu.pitch();
}
```

同时顺带掌握三个精准辅助机制：

- **`mutable` 成员**：极少数情况下，一个逻辑只读的 `const` 方法内部需要锁一下互斥量或累加一次调试查询次数，可给该特定辅助成员标上 `mutable`，允许它在 `const` 成员函数中被修改。
- **`static` 静态成员**：属于**整个类大家庭共享**而非某个单独对象（静态成员函数没有 `this` 指针，直接用 `类名::函数名()` 调用）。C++17 起可直接在类内写 `inline static int count_{0};` 完成定义与初始化。
- **`friend` 友元**：在类内声明 `friend` 可特批某个外部函数（如自定义流输出 `operator<<`）访问本类 `private` 成员；由于它会捅破封装墙壁，工程中应极度克制使用。

### 3.3 拷贝控制初识：零法则（Rule of Zero） vs `= delete` 禁拷贝

如果定义了对象 `SafeJoint j1{-1.0, 1.0};`，接着写 `SafeJoint j2 = j1;`，编译器默认会自动生成“逐个成员依次拷贝”的**拷贝构造函数**与**拷贝赋值运算符**。面对拷贝，现阶段只需牢记两条极具威力的准则（完整的五法则与移动构造将在 [13 · 内存管理与 RAII](./13-Memory-Management.md) 深入）：

1. **普通数据与标准容器类遵循“零法则（Rule of Zero）”**：只要你的类成员全是 `int`/`double`、`std::array`、`std::vector`、`std::string` 或 `std::unique_ptr`，**请不要手写任何自定义析构函数或拷贝函数**，编译器自动合成的默认行为已经完美无缺！
2. **独占物理硬件句柄的类显式用 `= delete` 封杀拷贝**：如果一个类封装了真实世界里的 `can0` 总线第 1 号电机通道，在物理宇宙中你不可能靠一行赋值把这台铁疙瘩电机“复印成两台同时发报文抢总线”！只需在 `public:` 区写下两行：
   `CanMotor(const CanMotor&) = delete;` 与 `CanMotor& operator=(const CanMotor&) = delete;`，任何误拷贝都会在编译期被当场击毙！

我们通过一段可运行实验，亲眼观察**“先构造的后析构（严格逆序）”**以及 `= delete` 如何守卫独占硬件安全：

```cpp
#include <iostream>

class BrakeChannelGuard {
public:
    explicit BrakeChannelGuard(int id) : channel_id_(id) {
        std::cout << "Unlock brake #" << channel_id_ << '\n';
    }
    ~BrakeChannelGuard() {
        std::cout << "Engage brake #" << channel_id_ << '\n';
    }

    // 严禁拷贝物理抱闸通道句柄
    BrakeChannelGuard(const BrakeChannelGuard&) = delete;
    BrakeChannelGuard& operator=(const BrakeChannelGuard&) = delete;

private:
    int channel_id_;
};

int main() {
    BrakeChannelGuard shoulder{1}; // 第 1 个构造（大臂底座）
    BrakeChannelGuard wrist{2};    // 第 2 个构造（末端手腕）
    // BrakeChannelGuard dup = wrist; // 若取消注释则编译直接报错拦截！
    return 0; // 离开作用域时严格逆序析构：先锁死 #2 手腕，再锁死 #1 大臂底座！
}
```

---

## 4. 继承、组合优于深继承与“对象切片（Object Slicing）”惨案

### 4.1 公有继承与三级访问控制边界

当多个具体硬件确实共享同一套抽象行为契约（严格的 **is-a，“是一个”** 关系，如“仿真电机是一个执行器”、“CAN 电机也是一个执行器”）时，我们使用**公有继承**：`class Derived : public Base`（切记不要漏写 `public` 关键字，否则 `class` 默认变成 `private` 继承！）。

此时类内三级权限边界一清二楚：

- **`public`**：基类内部、派生类内部、外部调用者**全员可见**；
- **`protected`**：基类内部与**派生类内部可见**，但对外部调用者保密（建议仅将确需供子类调用的受保护辅助函数设为 `protected`，数据成员仍尽量保持 `private`）；
- **`private`**：**唯独基类自己可见**，连亲生派生类也不能直接触碰。

### 4.2 工程铁律：组合（`has-a`）优先于深层继承（`is-a`）

很多刚学完 OOP 的同学容易陷入“万物皆继承”的狂热：写机械臂类时让 `RobotArm` 去继承 `PidController`，再去继承 `SafetyLogger`，叠出五六层摇摇欲坠的继承塔，牵一发而动全身。

请牢记软件工程黄金准则——**组合优于继承（Composition over Inheritance）**：机械臂**并不是**一个 PID 控制器，机械臂只是**拥有（`has-a`）**6 个关节限位器和 1 个日志器！优先把功能模块作为 `private` 成员变量组合进宿主类里，仅在需要“把不同实现统一装进抽象接口切换调用”时才动用一层扁平清晰的接口继承。

### 4.3 致命值传递陷阱：对象切片（Object Slicing）

在 Python 中，所有变量本质上都是对象引用，把子类实例传给任何函数都不会弄丢子类属性。**但在值语义主导的 C++ 中，如果你把派生类对象“按值”赋给基类变量，或者传给按值接收 `void process(Base b)` 的函数，就会发生著名的“对象切片（Object Slicing）”惨案！**

```text
派生类对象 Derived d 在内存中的完整身躯（含基类部分 + 派生类独有字段）：
  +--------------------------+------------------------------+
  | Base 基类子对象部分 (16B)  | Derived 新增独有成员 (24B)     |
  +--------------------------+------------------------------+
               |
               v  一旦执行按值拷贝：Base b = d; （栈上 b 只有 16B 的小格子！）
  +--------------------------+
  | Base 基类子对象部分 (16B)  |   <-- 咔嚓一刀！右半边派生类独有数据与派生身份被彻底切掉丢弃！
  +--------------------------+
```

**铁律：操作具有继承多态关系的对象时，函数形参一律使用基类引用（`Base&` / `const Base&`）或基类指针，容器存储一律使用智能指针（如 `std::unique_ptr<Base>`），绝对禁止按值传递或按值装入 `std::vector<Base>`！**

---

## 5. 虚函数、纯虚接口、`vtable` 虚表内存模型与虚析构铁律

### 5.1 `virtual`、纯虚接口 `= 0`、`override` 与 `final`

在 C++ 中，普通成员函数默认采用**编译期静态绑定**（不为不需要的动态查找付费）：如果基类函数没加特殊标记，当你拿着基类引用 `Base& ref = derived_obj;` 调用 `ref.step()` 时，编译器只看 `ref` 表面类型是 `Base`，永远死板地去调基类的 `Base::step()`！

要开启**运行时多态（Runtime Polymorphism）**——让程序在运行期根据引用背后“真实站着的是仿真电机还是 CAN 电机”自动调用对应版本——需要四把精密钥匙配合：

1. **基类标 `virtual`**：在基类成员函数声明前加上 `virtual`，开启运行期动态分派；
2. **纯虚函数 `= 0` 定义纯接口契约**：如果基类本身只是一个抽象概念（例如“通用电机接口”，不存在一种既不仿真也不接总线的裸电机），直接写成 **`virtual double read_pos() const = 0;`**。含有纯虚函数的类称为**抽象类（Abstract Class）**——编译器禁止任何人直接创建它的实例（`ActuatorInterface a;` 直接报错），并强制所有具体子类必须把 `= 0` 的纯虚函数全部实现出来，否则子类自己也无法实例化！
3. **派生类强制标 `override`**：派生类覆写虚函数时，必须在函数签名末尾写上 **`override`**！如果基类是 `double read_pos() const`，你在子类不小心漏了 `const` 写成 `double read_pos()`，没标 `override` 时编译器会悄无声息地把它当成一个毫不相干的新函数（多态彻底失效，排查到怀疑人生！）；加上 `override` 后，但凡签名差一个字母或一个 `const`，编译器当场报错帮你揪出来！
4. **叶子实现类标 `final`**：确认某个具体驱动类（如 `class CanBusActuator final : public ActuatorInterface`）不再需要被继续往下继承时，标上 `final`——不仅防止误继承，还能帮助编译器在已知具体类型的上下文中执行**去虚拟化（Devirtualization）**优化，直接消掉虚表跳转恢复内联极速！

下面用一个 20 行的极简对照实验，直观感受“不加 `virtual` 的静态绑定”与“加 `virtual` + `override` 的动态多态分派”的天壤之别：

```cpp
#include <iostream>
#include <string_view>

class SensorBase {
public:
    std::string_view static_tag() const { return "BaseStatic"; }          // 普通函数：静态绑定
    virtual std::string_view dynamic_tag() const { return "BaseDynamic"; } // 虚函数：动态分派
    virtual ~SensorBase() = default;
};

class LidarSensor final : public SensorBase {
public:
    std::string_view static_tag() const { return "LidarStatic"; }
    std::string_view dynamic_tag() const override { return "LidarDynamic"; }
};

int main() {
    const LidarSensor lidar;
    const SensorBase& base_ref = lidar; // 通过基类只读引用观察子类实例
    std::cout << base_ref.static_tag()  << " vs "
              << base_ref.dynamic_tag() << '\n'; // 输出: BaseStatic vs LidarDynamic
    return 0;
}
```

### 5.2 掀开机盖看本质：`vptr` 与 `vtable` 虚函数表内存布局

C++ 到底是怎样在运行期瞬间找到正确子类函数的？绝不是靠慢吞吞的字符串名字查字典，而是靠极其精巧的 **`vptr`（虚表指针）+ `vtable`（虚函数表）** 二级硬件寻址模型：

只要一个类拥有至少一个 `virtual` 函数，编译器就会在编译期为每个类在只读数据段生成一张静态函数地址表 **`vtable`**，并在该类的**每一个对象实例头部隐式塞入一个占 8 字节的隐藏指针 `vptr`**，指向所属类的那张 `vtable`：

```text
栈/堆上的具体对象实例                      只读静态区的类虚函数表 (vtable)
+------------------------+              +----------------------------------------+
| SimActuator 实例        |              | SimActuator 的 vtable:                 |
|  [ vptr (隐藏 8B) ] ----+------------->|  槽0: &SimActuator::~SimActuator       |
|  [ pos_rad_ = 0.5 ]    |              |  槽1: &SimActuator::position_rad       |
+------------------------+              |  槽2: &SimActuator::command_torque_nm  |
                                        +----------------------------------------+
+------------------------+              +----------------------------------------+
| CanBusActuator 实例     |              | CanBusActuator 的 vtable:              |
|  [ vptr (隐藏 8B) ] ----+------------->|  槽0: &CanBusActuator::~CanBusActuator |
|  [ max_torque_nm_ ]    |              |  槽1: &CanBusActuator::position_rad    |
|  [ pos_rad_ = 0.2 ]    |              |  槽2: &CanBusActuator::command_torque  |
+------------------------+              +----------------------------------------+
```

当你通过 `ActuatorInterface& act` 调用 `act.command_torque_nm(5.0)` 时，CPU 只做干净利落的两步机器指令：**① 读出对象头部的 `vptr` 找到它的专属 `vtable` → ② 取出表里第 2 号槽位的函数地址直接跳转执行**！时间复杂度严格为常数 `O(1)`。

### 5.3 多态生命周期两条生死线（虚析构铁律！）

在多态类体系中，有两条一旦违背就会酿成严重事故的生死铁律：

1. **生死线一：任何多态基类的析构函数必须声明为 `virtual`（`virtual ~Base() = default;`）！**
   设想你用 `std::unique_ptr<ActuatorInterface> p = std::make_unique<CanBusActuator>(...);` 持有真机电机。当作用域结束、`p` 准备销毁对象时，如果基类 `ActuatorInterface` 的析构函数**没有加 `virtual`**，C++ 标准明确规定这属于**未定义行为（UB）**——实际运行时往往只会调用基类空壳析构，而 `CanBusActuator` 自己的析构函数（负责清零电流、锁紧电磁抱闸、释放总线句柄）会被**彻底跳过泄漏**！加上 `virtual ~ActuatorInterface() = default;` 后，析构函数进入上面的 `vtable` 槽位，`p` 销毁时就能顺着虚表精准先调子类析构抱闸、再调基类析构收尾！
2. **生死线二：绝不在基类构造函数或析构函数内部指望虚函数调到派生类实现！**
   当正在执行基类 `Base` 的构造函数时，派生类 `Derived` 的成员变量根本还没开始初始化（地基刚打一半，二楼还没盖！）；如果在此时跳去执行派生类覆写的虚函数读取派生成员，读到的全是未初始化废墟。因此 C++ 语言强制规定：**在基类构造与析构期间，`vptr` 暂时只指向当前基类自己的 `vtable`，虚函数调用一律静态落回基类自身版本！**

---

## 6. 运行时多态 vs 编译期多态：具身控制器的架构分层

既然 `virtual` 虚函数这么优雅，为什么不在机器人的三维向量加法 `Vec3::operator+` 里也全用虚函数呢？

看回 5.2 节的 `vtable` 内存图你就明白了：每个含虚函数的对象平白多出 8 字节 `vptr`（让原本 24 字节的 `Vec3` 膨胀 33% 破坏紧凑数组排布！），更重要的是**跨编译单元的虚表间接跳转会阻断编译器内联（Inlining）与 SIMD 向量化指令优化**。为此，C++ 工程将多态清晰划分为上下两层（编译期模板多态将在 [11 · 模板与泛型编程](./11-Templates.md) 正式解锁）：

| 决策维度 | 运行时多态（`virtual` 纯虚接口） | 编译期多态（函数/类模板与 C++20 Concepts） |
| :--- | :--- | :--- |
| **分派决定时机** | 程序运行期通过 `vptr` 查 `vtable` 决定 | 编译期完全静态展开确定 |
| **异构集合存储** | **天然支持**（如 `array<unique_ptr<ActuatorInterface>, 6>` 混装仿真与真机） | 同一数组不能直接混装不同具体类型（需借助 `std::variant`） |
| **运行期与内联代价** | 每个实例 `+8B`；一次间接跳转，跨文件难内联 | **零额外字节、零跳转开销**，100% 可内联与自动 SIMD 矢量化 |
| **具身机器人典型定位** | **粗粒度硬件抽象层（HAL）**、传感器驱动插件、高层任务状态机 | **细粒度数学热路径**：刚体运动学矩阵、四元数旋转、高频滤波器 |

一句话总结架构智慧：**每毫秒只调几次的“外层硬件驱动边界”大胆用 `virtual` 纯虚接口换取极致解耦；每毫秒跑上万次的“内层数学算子”坚决保持无虚函数值类型！**

---

## 7. 具身综合实战微核：基于 `ActuatorInterface` 的 Sim-to-Real 多态安全切换

现在，我们将本章所有核心知识凝练成一段**工业级机器人硬件抽象层（HAL）微核**！

在真实的具身智能研发流程（Sim-to-Real）中，控制算法工程师编写的比例控制器 `run_proportional_step` **只认纯虚接口 `ActuatorInterface&`**，一行算法代码都不用改，就能同时驱动轻量级 `SimActuator`（仿真关节）与带硬件力矩限幅不变量及 **RAII 断电自动机械抱闸**的 `CanBusActuator`（真机总线关节）：

```cpp
#include <algorithm>
#include <array>
#include <iomanip>
#include <iostream>
#include <memory>
#include <string>
#include <string_view>

// 纯虚硬件抽象接口（HAL）：统一仿真电机与真机总线电机契约
class ActuatorInterface {
public:
    virtual std::string_view name() const = 0;
    virtual double position_rad() const = 0;
    virtual double command_torque_nm(double desired_nm) = 0;
    virtual ~ActuatorInterface() = default; // 多态基类铁律：必须声明虚析构函数！
};

// 派生实现 1：轻量级物理仿真电机（欧拉积分模拟位置响应）
class SimActuator final : public ActuatorInterface {
public:
    explicit SimActuator(std::string label, double init_rad)
        : label_(std::move(label)), pos_rad_(init_rad) {}

    std::string_view name() const override { return label_; }
    double position_rad() const override { return pos_rad_; }

    double command_torque_nm(double desired_nm) override {
        pos_rad_ += 0.05 * desired_nm; // 简化仿真步进响应
        return desired_nm;
    }

private:
    std::string label_;
    double pos_rad_;
};

// 派生实现 2：真机 CAN 总线电机（守卫力矩限幅不变量 + 析构自动抱闸 + 禁止拷贝）
class CanBusActuator final : public ActuatorInterface {
public:
    explicit CanBusActuator(std::string label, double max_nm, double init_rad)
        : label_(std::move(label)),
          max_torque_nm_(std::max(0.0, max_nm)),
          pos_rad_(init_rad) {
        ++online_bus_motors_;
    }

    // 物理电机通道具有唯一硬件身份，严禁拷贝复制
    CanBusActuator(const CanBusActuator&) = delete;
    CanBusActuator& operator=(const CanBusActuator&) = delete;

    ~CanBusActuator() override {
        --online_bus_motors_;
        std::cout << "[RAII Shutdown] " << label_
                  << " zeroed torque & engaged mechanical brake.\n";
    }

    std::string_view name() const override { return label_; }
    double position_rad() const override { return pos_rad_; }

    double command_torque_nm(double desired_nm) override {
        // 守卫类不变量：下发硬件前强制裁剪在 [-max_torque_nm_, +max_torque_nm_] 内
        const double safe_nm = std::clamp(desired_nm, -max_torque_nm_, max_torque_nm_);
        pos_rad_ += 0.04 * safe_nm;
        return safe_nm;
    }

    static int online_count() { return online_bus_motors_; }

private:
    // 严格按初始化依赖顺序声明成员
    std::string label_;
    double max_torque_nm_;
    double pos_rad_;
    inline static int online_bus_motors_{0};
};

// 上层控制器只面向抽象接口编程，完全不感知底层是仿真还是 CAN 真机
void run_proportional_step(ActuatorInterface& actuator, double target_rad) {
    constexpr double kp_gain = 20.0;
    const double error_rad = target_rad - actuator.position_rad();
    const double applied_nm = actuator.command_torque_nm(kp_gain * error_rad);
    std::cout << "[" << actuator.name() << "] applied=" << applied_nm
              << " N*m -> new_pos=" << actuator.position_rad() << " rad\n";
}

int main() {
    std::cout << std::fixed << std::setprecision(3);
    {
        std::array<std::unique_ptr<ActuatorInterface>, 2> joints{
            std::make_unique<SimActuator>("sim_elbow", 0.0),
            std::make_unique<CanBusActuator>("can_knee_01", 12.0, 0.0)};

        std::cout << "Online CAN motors=" << CanBusActuator::online_count() << '\n';
        for (const auto& joint_ptr : joints) {
            run_proportional_step(*joint_ptr, 1.0); // 期望走至 1.0 rad（原始请求 20 N*m）
        }
    } // 离开作用域：unique_ptr 通过虚析构函数精准触发 CanBusActuator 自动抱闸！

    std::cout << "After scope online CAN motors="
              << CanBusActuator::online_count() << '\n';
    return 0;
}
```

使用 `clang++ -std=c++20 -Wall -Wextra -Wpedantic` 编译并运行，终端输出如下：

```text
Online CAN motors=1
[sim_elbow] applied=20.000 N*m -> new_pos=1.000 rad
[can_knee_01] applied=12.000 N*m -> new_pos=0.480 rad
[RAII Shutdown] can_knee_01 zeroed torque & engaged mechanical brake.
After scope online CAN motors=0
```

观察这五条输出：同一套 `run_proportional_step` 计算出 $20.0\,\text{N}\cdot\text{m}$ 的原始控制量后，`sim_elbow` 原样执行，而 `can_knee_01` 依靠类不变量稳稳限幅在 $12.000\,\text{N}\cdot\text{m}$ 保护硬件；更妙的是，一旦离开内层控制花括号，基类 `unique_ptr` 透过虚析构函数自动调用了 `~CanBusActuator()` 完成清零力矩与机械抱闸，在线电机计数也精确归零！

---

## 8. 具身连接点：从本章通往机器人技术栈

本章所学的接口抽象、不变量守卫与虚表模型，正是工业级机器人软件框架的顶梁柱：

- **`ros2_control` 硬件插件体系的原型**：本章第 7 节的 `ActuatorInterface` 与真实 [ROS 2 架构、DDS 通信与 ros2_control](../../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 中的 `hardware_interface::SystemInterface` 设计思想完全同构——通过纯虚生命周期方法 `read()` / `write()` 将上层控制器与底层 MuJoCo 仿真或 EtherCAT 伺服驱动器彻底解耦，支撑 [遥操作数据采集与 Sim-to-Real 真机部署](../../embodied-core/13-Whole-Body-Teleop-and-Sim2Real-Safety.md)。
- **从虚函数运行时多态迈向零开销静态泛型**：在 [11 · 模板与泛型编程](./11-Templates.md) 与 [modern/10 · C++20 核心新特性](../modern/10-Cpp20.md) 中，你将学会用模板与 `Concepts` 消除 `vtable` 跳转，编写零开销的运动学算子。
- **从零法则迈向完整的自定义资源管理（五法则）**：当你需要亲自封装底层操作系统串口文件描述符或 DMA 内存池时，[13 · 内存管理与 RAII](./13-Memory-Management.md) 将系统讲解析构、拷贝构造、拷贝赋值、移动构造与移动赋值的完整协同机制。

---

## 9. 常见误区

- **定义 `class` 或 `struct` 后漏写右花括号末尾的分号 `};`**：这是从 Python/Java 转来最常见的语法报错，务必养成写完 `class Name { ... };` 顺手封上分号的肌肉记忆。
- **以为成员初始化列表写谁在前面就先初始化谁**：C++ 永远按成员在类内**声明的先后顺序**初始化！一旦在初始化列表里用排在后面声明的成员去计算排在前面声明的成员，就会直接读取未初始化垃圾值触发 UB。
- **给只读查询方法漏标尾部 `const`**：如将 `double position() const` 误写成 `double position()`，会导致所有接收 `const SafeJoint&` 的下游函数全部无法调用该方法。
- **把多态派生类对象按值赋给基类变量（`Base b = derived;`）**：直接引发**对象切片（Object Slicing）**，派生类新增成员与派生类 `vptr` 被无声切丢；多态传递必须用基类引用或智能指针。
- **多态基类漏写 `virtual ~Base() = default;`**：通过 `std::unique_ptr<Base>` 销毁派生对象时触发未定义行为，导致派生类析构函数（如硬件断电抱闸）被直接跳过！
- **派生类覆写虚函数时不写 `override`，或在基类构造函数中调用虚函数**：前者容易因签名微小差异静默退化为新函数使多态失效；后者因派生类尚未构造，只会静态调用基类版本。

---

## 小结

- `struct` 与 `class` 的唯一语言区别是默认访问与默认继承权限（`public` vs `private`）：纯数据聚合用 `struct`，维护**类不变量**或管理硬件生命周期用 `class`；单参可调用构造函数默认加 **`explicit`**。
- 构造函数优先采用**成员初始化列表**，且书写顺序必须严格对齐类内成员声明顺序；只读方法务必加尾部 `const`；普通业务类遵循**零法则**，物理唯一句柄类用 `= delete` 显式禁止拷贝。
- 架构设计坚持**组合（`has-a`）优于深继承（`is-a`）**；传递多态对象一律用引用或智能指针，严防按值切片。
- 运行时多态依靠 `virtual` + 纯虚函数 `= 0` + 派生类 `override` / `final` 实现，底层通过实例 `vptr` 查类 `vtable` 完成两跳分派；**任何多态基类必须提供 `virtual` 析构函数**，且构造/析构期内虚函数不做跨层动态分派。

---

## 练习与参考答案

1. **在类定义 `class SensorBuf { std::vector<double> buf_; std::size_t len_; public: explicit SensorBuf(std::size_t n) : len_(n), buf_(len_, 0.0) {} };` 中隐藏着什么严重未定义行为？应如何修复？**
   - **参考答案**：类体内 `buf_` 声明在 `len_` 之前，即使初始化列表把 `len_(n)` 写在前面，C++ 仍会先按声明顺序用尚未初始化的随机垃圾值 `len_` 去构造 `buf_`，直接触发未定义行为（内存暴涨崩溃）。修复方法是将成员变量声明顺序调整为先声明 `std::size_t len_;` 再声明 `std::vector<double> buf_;`（或直接写 `buf_(n, 0.0)`）。
2. **若将派生类 `CanBusActuator` 的对象按值传给 `void inspect(BaseActuator b)`（假设 `BaseActuator` 非抽象类），会发生什么现象？正确形参应怎么写？**
   - **参考答案**：会发生**对象切片（Object Slicing）**。栈上形参 `b` 只拷贝了 `BaseActuator` 基类子对象那一部分字节，`CanBusActuator` 独有的成员变量被截断丢弃，且 `b` 的 `vptr` 变回指向 `BaseActuator` 的虚函数表，多态行为彻底丢失。只读观察应改为 `const BaseActuator& b`，需调用修改方法应改为 `BaseActuator& b`。
3. **为什么多态接口类 `ActuatorInterface` 必须写出 `virtual ~ActuatorInterface() = default;`？如果删掉 `virtual` 关键字，本章第 7 节主程序退出花括号时会发生什么？**
   - **参考答案**：当通过基类指针 `std::unique_ptr<ActuatorInterface>` 销毁实际类型为 `CanBusActuator` 的派生对象时，若基类析构函数非 `virtual`，标准判定为未定义行为——运行期不会通过 `vtable` 查找并调用 `~CanBusActuator()`，导致 `[RAII Shutdown]` 清零力矩与机械抱闸逻辑被彻底漏掉，引发严重真机安全隐患与资源泄漏。
4. **为什么在 1 kHz 机器人控制软件中，推荐用 `virtual` 纯虚接口封装“电机/激光雷达驱动器”，却不推荐把底层的“三维向量点乘或矩阵乘法”写成虚函数？**
   - **参考答案**：电机驱动每控制周期仅在硬件读写边界调用寥寥数次，`vptr`/`vtable` 的一次间接跳转开销（纳秒级）完全可忽略，却能换来仿真与真机无缝切换的巨大解耦收益；而三维向量与矩阵元素运算每毫秒要执行数万至数百万次，若做成虚函数不仅让每个小向量多背负 8 字节 `vptr` 破坏连续缓存紧凑性，还会阻断编译器内联与 SIMD 向量化优化，导致严重算力损耗。

---

## 参考与来源

- [cppreference — Classes, Constructors & Member initializer lists](https://en.cppreference.com/w/cpp/language/constructor)
- [cppreference — `virtual` function specifier & Polymorphism](https://en.cppreference.com/w/cpp/language/virtual)
- [cppreference — `override` & `final` specifiers](https://en.cppreference.com/w/cpp/language/override)
- [cppreference — Abstract classes & Pure virtual functions](https://en.cppreference.com/w/cpp/language/abstract_class)
- [C++ Core Guidelines — C: Classes and Class Hierarchies](https://isocpp.github.io/CppCoreGuidelines/CppCoreGuidelines#c-classes-and-class-hierarchies)
