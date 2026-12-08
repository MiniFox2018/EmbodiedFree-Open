# 06 · 正则表达式

> **学习目标**：从零掌握 C++11 原始字符串字面量 `R"(...)"` 与自定义定界符语法，彻底理解 `<regex>` 默认 ECMAScript 文法、元字符与贪婪/惰性量词；熟练运用 `std::regex` 预编译与 `std::regex_error` 异常捕获，精准区分 `std::regex_match`（全串校验）与 `std::regex_search`（子串检索）；吃透 `std::smatch` / `std::cmatch` 内部迭代器内存布局，严防临时 `std::string` 悬空迭代器未定义行为（UB）；掌握 `std::sregex_iterator`、`std::sregex_token_iterator` 与 `std::regex_replace` 批量处理技术，并建立灾难性回溯（ReDoS）防护意识，具备结合 `std::string_view` 与 `<charconv>` `std::from_chars` 编写零拷贝机器人硬件拓扑与串口诊断帧解析器的工程能力。

> **前置建议**：请先完成 [02 · 类型推导与编译期表达](./02-Language-Usability.md)、[04 · 现代容器与非拥有视图](./04-Containers.md)、[04 · 数组与字符串](../core/04-Arrays-and-Strings.md) 与 [09 · 异常处理](../core/09-Exception-Handling.md)；跨语言对照可参考 [05 · 字符串、编码与正则表达式](../../python-core/05-Strings.md)。

---

## 1. 告别双反斜杠地狱：原始字符串字面量与正则语法基石

### 1.1 正则表达式解决哪四类问题？

在工程开发中，手写大量的 `find()`、`substr()` 与 `if-else` 字符逐位判断，不仅代码冗长易错，而且一旦文本格式微调就得推倒重写。**正则表达式（Regular Expression）** 是一套专门用于描述文本结构规律的微型声明式语言，核心解决四类任务：

1. **全串格式校验（Validation）**：判断一整串标识符是否严丝合缝符合命名契约（例如校验关节名是否形如 `joint_left_1`）。
2. **子串模式检索（Searching）**：在成千上万行混杂噪声的串口日志中，定位出符合报警格式的那几行片段。
3. **结构化捕获提取（Extraction）**：从匹配成功的片段里，把设备名、序列号、温度数值按括号分组精准剥离出来。
4. **模板化批量改写（Replacement）**：将日志中所有敏感 IP 地址或旧版话题前缀按统一模板脱敏替换。

C++11 正式将正则表达式纳入标准库头文件 `<regex>`，默认采用 **Modified ECMAScript（修改版 JavaScript 正则文法）**——这与你在 Python `re` 模块中学到的核心语法高度相通，无需重新背诵一套陌生规则。

### 1.2 第一阶精讲：C++11 原始字符串字面量 `R"(...)"`

在正式动用 `<regex>` 之前，我们必须先扫清 C++ 历史上最令初学者崩溃的语法障碍——**双重转义（Double Escaping）**。

假设你想匹配一个带小数点的浮点数（如 `48.5`），在正则表达式语法里：

- `\d` 表示任意十进制数字（`0`–`9`）；
- `.` 本身是匹配任意字符的通配符，所以想匹配字面小数点必须加反斜杠写成 `\.`。

因此，正则表达式本身长这样：`\d+\.\d+`。但如果你直接把它塞进传统 C++ 双引号字符串 `"\d+\.\d+"` 里，编译器会立刻发出警告甚至曲解语义！原因在于：**C++ 编译器自己也用反斜杠 `\` 当转义符**（如 `\n` 换行、`\t` 制表）。为了让正则引擎真正收到一个反斜杠 `\`，你必须在普通字符串里连敲两个反斜杠 `"\\"`：

```cpp
// 传统 C++ 普通字符串字面量：双反斜杠视觉灾难！
// 若想匹配一个 Windows 路径反斜杠，甚至需要连写四个 "\\\\"！
const char* ugly_pattern = "\\d+\\.\\d+";
```

为了彻底终结这种反人类体验，C++11 引入了 **原始字符串字面量（Raw String Literal）**，语法格式为 **`R"(内容)"`**：

- 以大写字母 `R` 紧跟双引号和左圆括号 `R"(` 开场，以右圆括号加双引号 `)"` 收尾；
- **括号内部的一切字符（包括 `\`、`"`、`\n`）全部按字面原样保留，C++ 编译器不做任何转义解析！**

如果正则表达式内部恰好需要包含 `)"` 这两个连续字符（例如匹配函数调用文本 `"call()"`），直接写 `R"("call()")"` 会导致编译器误以为中间的 `)"` 就提前结束了字符串。此时只需在引号与圆括号之间加上**前后完全对称的自定义定界符**（最长 16 个非空白/非括号/非反斜杠字符，如 `re` 或 `delim`），语法为 **`R"re(内容)re"`**：

```cpp
#include <iostream>
#include <string>

int main() {
    // 1. 基础原始字符串：所见即所得，彻底告别双反斜杠
    std::string float_pat = R"(\d+\.\d+)";
    std::string win_path  = R"(C:\robot\config\calib.yaml)";

    // 2. 自定义定界符 R"re(...)re"：安全容纳内部的 )" 序列
    std::string func_pat  = R"re(set_mode\("auto"\))re";

    std::cout << "float_pat : " << float_pat << "\n";
    std::cout << "win_path  : " << win_path << "\n";
    std::cout << "func_pat  : " << func_pat << "\n";
    return 0;
}
```

### 1.3 第二阶心智模型：双阶段转义流水线与跨语言对比

用一张 ASCII 流水线图，就能一眼看透为什么普通字符串需要双写 `\\` 而 `R"(...)"` 只需单写 `\`：

```text
【普通字面量】 源码 "\\d+\\.\\d+" ──(1. C++ 词法转义剥离一层 \)──> 内存字符 \d+\.\d+ ──(2. <regex> 引擎解析)──> 数字+小数点+数字
【原始字面量】 源码 R"(\d+\.\d+)" ──(1. 零转义直通拷贝到内存!)──> 内存字符 \d+\.\d+ ──(2. <regex> 引擎解析)──> 数字+小数点+数字
```

> **跨语言认知对比（Python `r"..."` vs C++ `R"(...)"`）**：在 Python 中你学过 `r"\d+\.\d+"`，但 Python 的原始字符串有一个著名暗坑——**结尾不能是奇数个反斜杠**（写 `r"C:\robot\"` 会直接报 `SyntaxError`，因为 `\"` 仍会吞掉闭合引号）。而 C++ 的 `R"(...)"` 采用括号配对定界，写 `R"(C:\robot\)"` 100% 合法，是真正纯粹的零转义定界机制！

在此基础上，我们用一张结构化速查表梳理 `<regex>` 默认 ECMAScript 文法的核心构造块：

| 语法类别 | 常用符号 | 精确匹配语义 | 示例模式（`R"(...)"` 内部） |
| :--- | :--- | :--- | :--- |
| **边界锚点** | `^` / `$` / `\b` | 字符串开头 / 字符串结尾 / 单词边界 | `^joint_`（必须以 `joint_` 开头） |
| **简写字符类** | `\d` / `\w` / `\s` | 数字 `[0-9]` / 单词字符 `[A-Za-z0-9_]` / 空白符（大写 `\D` `\W` `\S` 为取反） | `\w+\s*=\s*\d+` |
| **通配与集合** | `.` / `[abc]` / `[^abc]` | 除换行符外的任意单字符 / 集合内任一字符 / 排除集合内字符 | `[+-]?[0-9A-Fa-f]+` |
| **贪婪量词** | `*` / `+` / `?` / `{n,m}` | 尽可能多地匹配：0或多次 / 1或多次 / 0或1次 / `n` 到 `m` 次 | `\d{2,4}`（2 到 4 位数字） |
| **惰性量词** | `*?` / `+?` / `??` | 在上述量词后加 `?`，变为**尽可能少**地匹配（最短匹配） | `\[.+?\]`（匹配首个闭合方括号块） |
| **分组与分支** | `(...)` / `(?:...)` / `\|` | **编号捕获组**（记录子串位置） / **非捕获分组**（仅组合优先级，不占捕获槽） / 或分支 | `(left\|right)_(?:hip\|knee)` |

### 1.4 第三阶具身融合：前额叶配置期 vs 1 kHz 脊髓热路径

在具身智能软件架构中，请从第一小节就划清一条不可逾越的实时红线：**`<regex>` 专属于启动初始化期、离线工具链与低频诊断线程，绝对禁止出现在 1 kHz 关节伺服实时闭环内部！**

原因很直接：正则引擎在编译与回溯匹配期间可能涉及动态内存分配且最坏耗时受输入文本形态影响，违反硬实时控制的微秒级确定性契约。启动时用 `<regex>` 严密核验 URDF 关节名与串口传感器握手帧，进入 1 kHz 控制环后只传递解析完毕的强类型整数 ID 与紧凑浮点数组——这就是 C++ 精密工程的分层智慧。

---

## 2. `std::regex` 预编译成本、缓存复用与异常防线

### 2.1 第一阶精讲：构造模式对象与捕获 `std::regex_error`

在 `<regex>` 中，正则表达式字符串并不能直接拿去匹配文本，必须先构造为一个 **`std::regex`** 对象（即 `std::basic_regex<char>` 的类型别名）：

```cpp
#include <iostream>
#include <regex>

int main() {
    try {
        // 第二个可选参数可组合语法标志，如 std::regex_constants::icase（忽略大小写）
        std::regex ok_re{R"(^sensor_[0-9]+$)", std::regex_constants::icase};

        // 故意传入缺少右方括号的非法正则，触发运行期语法异常！
        std::regex broken_re{R"([0-9+)"};
    } catch (const std::regex_error& e) {
        // std::regex_error 继承自 std::runtime_error，额外提供 .code() 错误枚举
        std::cerr << "[RegexCompileError] code=" << e.code()
                  << " | msg=" << e.what() << "\n";
    }
    return 0;
}
```

为什么语法错误不在 C++ 编译期报错，而是抛出运行期异常 `std::regex_error`？因为对 C++ 编译器而言，`R"([0-9+)"` 只是一串合法的普通字符数组；只有程序运行到 `std::regex` 构造函数内部时，标准库自带的正则编译器才开始对这串字符做词法扫描、语法树解析，并在堆内存上构建**非确定性有限状态自动机（NFA 状态转移图）**。

常用构造标志（位于 `std::regex_constants` 命名空间，也直接映射在 `std::regex::` 静态成员下）包括：

- `std::regex::ECMAScript`：默认文法标志；
- `std::regex::icase`：匹配时忽略英文字母大小写；
- `std::regex::nosubs`：将所有圆括号 `(...)` 都当作非捕获分组处理，只需返回真假而无需提取子串时可节省匹配结果开销；
- `std::regex::optimize`：提示引擎花更多构造时间优化状态机，换取更快的后续重复匹配速度。

### 2.2 第二阶底层本质：为什么严禁在循环内重复构造 `std::regex`？

许多刚从脚本语言转过来的开发者会随手写出下面这样的函数：

```cpp
// 反面教材：每次调用都在函数栈上重新解析语法并堆分配构建整张 NFA 状态图！
bool bad_check(const std::string& topic) {
    std::regex re{R"(^/robot_[0-9]+/imu$)"}; // 极其昂贵！比实际匹配本身慢数十至上百倍！
    return std::regex_match(topic, re);
}
```

> **跨语言认知对比**：Python 的 `re.match(r"...", text)` 之所以在循环里写也没彻底崩盘，是因为 Python 标准库底层偷偷维护了一个容量为 512 条的全局 LRU 字典缓存（`_cache`），第二次看到相同字符串直接查表复用已编译对象。**而 C++ 秉持“不为未请求的特性暗中加全局锁缓存”的零开销原则**——你每构造一次 `std::regex`，它就老老实实重跑一遍词法语法编译与 `new` 堆分配！

正确做法非常简单——将固定不变的模式声明为 **`static const std::regex`**（或作为类的成员变量在构造函数中初始化一次）：

```cpp
// 标准工程范式：利用 C++11 Magic Statics，首次调用时线程安全地编译一次，后续零编译开销复用！
bool fast_check(const std::string& topic) {
    static const std::regex kTopicRegex{R"(^/robot_[0-9]+/imu$)"};
    return std::regex_match(topic, kTopicRegex);
}
```

（注：根据 C++11 标准第 6.7 节规定，函数局部 `static` 变量的首次初始化由编译器底层插入轻量级原子双检锁保证线程安全，通称 *Magic Statics*。）

### 2.3 第三阶具身融合：守护动态日志过滤参数

在 ROS 2 诊断节点中，运维工程师可能通过命令行动态下发一个正则参数（如 `ros2 param set /diag_node filter_regex "..."`）来筛选实时串口报警。如果直接把外部传入的字符串喂给 `std::regex{user_param}` 而不加 `try-catch`，手滑少打半个括号就会导致整个诊断守护进程因未捕获的 `std::regex_error` 当场调用 `std::terminate()` 殉职。凡接收外部配置文件或运行时参数的 `std::regex` 构造，必须置于 `try-catch` 保护伞内，编译失败时拒绝更新参数并保留上一版合法状态机继续运行。

---

## 3. 全串校验 vs 子串搜索：捕获组与悬空迭代器生死线

### 3.1 第一阶精讲：`regex_match`、`regex_search` 与 `match_results` 家族

手握编译好的 `std::regex` 后，最核心的两个匹配函数外观极其相似，语义却有天壤之别：

- **`std::regex_match(target, [match,] re)`**：要求**整段输入文本从第 1 个字符到最后 1 个字符 100% 契合模式**才返回 `true`（相当于引擎自动在模式首尾强制锁死了 `^` 与 `$`）。只要多出一个无关前缀或后缀空格，立即返回 `false`！
- **`std::regex_search(target, [match,] re)`**：只要输入文本的**任意局部位置存在一段子串**符合模式，即刻返回 `true` 并停止在首个匹配位置。

当我们需要把圆括号 `(...)` 捕获到的内容取出来时，需要传入一个匹配结果容器 `std::match_results<BidirectionalIterator>`。标准库按输入文本底层迭代器的不同，预定义了两个最常用的类型别名：

1. **`std::smatch`**（即 `std::match_results<std::string::const_iterator>`）：专门搭配 `std::string` 使用；
2. **`std::cmatch`**（即 `std::match_results<const char*>`）：专门搭配原生字符指针区间 `[const char*, const char*)`（以及 `std::string_view`！）使用。

在匹配成功后（`regex_match` 或 `regex_search` 返回 `true`），结果对象 `m` 像数组一样按编号保存着一个个 **`std::sub_match`** 子匹配视图：

- **`m[0]`**：永远代表**本次完整匹配到的整段区域**；
- **`m[1]`、`m[2]`、...**：按模式中**左圆括号 `(` 从左到右出现的先后顺序**，依次对应第 1、第 2 号捕获组（注：`( ?: ... )` 非捕获组不参与编号）；
- **`m.prefix()` 与 `m.suffix()`**：分别代表本次匹配区域**之前**的前缀与**之后**的剩余后缀；
- 每个子匹配元素 `m[i]` 都支持 `.matched`（布尔值，可选捕获组如 `(\d+)?` 未命中时为 `false`）、`.str()`（拷贝构造出独立 `std::string`）、`.length()`（字符长度）以及 `m.position(i)`（相对原串起点的偏移下标）。

我们用一段完整示例直观对比 `regex_match` 与 `regex_search` 及捕获组提取：

```cpp
#include <iostream>
#include <regex>
#include <string>

int main() {
    const std::string line = "[WARN] motor_id=04 temp=81.5C";
    static const std::regex kMotorPat{R"(motor_id=(\d+)\s+temp=([0-9.]+)C)"};

    // 1. regex_match 要求全串匹配：因为开头多了 "[WARN] "，全串匹配返回 false！
    std::cout << "regex_match  : " << std::boolalpha
              << std::regex_match(line, kMotorPat) << "\n";

    // 2. regex_search 搜索局部子串：成功命中并填入 std::smatch！
    std::smatch m;
    if (std::regex_search(line, m, kMotorPat)) {
        std::cout << "regex_search : true\n";
        std::cout << "  m[0] (whole) : " << m[0].str()
                  << " (pos=" << m.position(0) << ", len=" << m.length(0) << ")\n";
        std::cout << "  m[1] (id)    : " << m[1].str() << "\n";
        std::cout << "  m[2] (temp)  : " << m[2].str() << "\n";
        std::cout << "  prefix       : '" << m.prefix().str() << "'\n";
    }
    return 0;
}
```

### 3.2 第二阶底层本质：`std::smatch` 的非拥有内存布局与致命 UB 陷阱

这是整章最关键的底层安全防线：**`std::smatch` 和 `std::cmatch` 自己根本不拷贝保存匹配到的字符，它的每个 `sub_match` 槽位内部仅仅存了一对指向原始输入缓冲区的半开区间迭代器 `[first, second)`！**

请看内存布局示意图：

```text
原字符串 std::string line 堆/SSO 缓冲区:
  [ '[' | 'W' | 'A' | 'R' | 'N' | ']' | ' ' | 'm' | ... | '=' | '0' | '4' | ' ' | ... ]
                                               ▲                 ▲         ▲
                                               │                 │         │
std::smatch m 内部槽位（仅存迭代器指针，零字符拷贝！）:
  m[0]: first ─────────────────────────────────┘                 │         │
  m[1]: first ───────────────────────────────────────────────────┘  second ┘
```

正是因为这种零拷贝迭代器设计，一旦**原始字符串比 `m` 先一步销毁，或者原始字符串发生了扩容搬迁**，`m` 里面的所有迭代器就会瞬间变成指向废墟的**悬空迭代器（Dangling Iterators）**！具体有两颗高频地雷：

#### 1. 临时右值 `std::string` 陷阱（编译器主动帮你拦截一半）

如果有人试图写 `std::regex_search(get_log_line(), m, re)`，其中 `get_log_line()` 按值返回一个临时 `std::string`，那么在这行分号 `;` 结束瞬间，临时 `std::string` 就析构释放了，下一行读 `m[1].str()` 必踩 Use-After-Free！好在自 C++14 起，标准委员会专门把接收右值临时字符串的 `regex_match` / `regex_search` 重载显式声明为 **`= delete`**：

```cpp
// 编译期直接报错（Call to deleted function），救你一命！
// std::smatch m;
// std::regex_search(std::string{"motor_id=04"}, m, kMotorPat); // ERROR!
```

#### 2. 编译器拦不住的隐蔽杀手：按值传参返回 `std::smatch`

许多初学者为了封装工具函数，写出下面这段**看似能顺利通过编译、实则 100% 触发未定义行为（UB）**的灾难代码：

```cpp
// 致命 UB 反例：编译器不会报错，但返回的 smatch 内部全是指向已销毁参数 input 的悬空迭代器！
std::smatch broken_extract(std::string input) {
    static const std::regex kPat{R"(id=(\d+))"};
    std::smatch m;
    std::regex_search(input, m, kPat);
    return m; // 函数返回瞬间，按值传入的局部对象 input 析构，m 彻底变成悬空炸弹！
}
```

**安全铁律**：永远不要把 `std::smatch` / `std::cmatch` 当作跨生命周期的数据包裹向外返回！应当在源字符串存活的作用域内，当场通过 `m[1].str()` 拷贝提取所需结果（放入业务结构体或 `std::optional<std::string>` 返回）。

### 3.3 进阶技巧：如何对 `std::string_view` 进行零拷贝正则匹配？

你在第 04 章学过零拷贝只读字符串视图 `std::string_view`；但 `<regex>` 诞生于 C++11，早于 C++17 的 `string_view`，因此标准库没有提供直接接收 `(std::string_view, std::smatch&, ...)` 的重载。千万别为了调正则而傻傻写 `std::string{sv}` 白白触发一次堆拷贝！

由于 `std::string_view` 底层是连续内存 `[sv.data(), sv.data() + sv.size())`，我们只需搭配指针版的 **`std::cmatch`** 调用双迭代器重载，就能实现 **100% 零堆拷贝匹配与子视图提取**：

```cpp
#include <regex>
#include <string_view>

std::string_view extract_topic_ns(std::string_view topic) {
    static const std::regex kNsPat{R"(^/([a-zA-Z0-9_]+)/)"};
    std::cmatch m;
    // 直接传入首尾字符指针 [begin, end)，全程零 std::string 构造！
    if (std::regex_search(topic.data(), topic.data() + topic.size(), m, kNsPat)) {
        // 用捕获组的起止指针直接构造子 string_view（注意其生命周期绑定在原 topic 底层内存上）
        return std::string_view{m[1].first, static_cast<std::size_t>(m[1].length())};
    }
    return {};
}
```

---

## 4. 批量提取与模板重写：正则迭代器与 `regex_replace`

### 4.1 第一阶精讲：`sregex_iterator`、`sregex_token_iterator` 与 `regex_replace`

当一行串口报文包含**多个**相同格式的键值对（如 `"j1=0.12 j2=-0.45 j3=1.08"`）时，单次 `regex_search` 只会找到第一个 `"j1=0.12"`。若想优雅遍历全串中的所有匹配项，标准库提供了两个惰性推进的输入迭代器（及其指针版搭档 `cregex_iterator` / `cregex_token_iterator`）：

#### 1. `std::sregex_iterator`：逐个产出一个完整的 `std::smatch`

构造传入 `(str.begin(), str.end(), re)` 即自动定位到第 1 处匹配；每次 `++it` 自动在剩余后缀上继续调用 `regex_search`；当遍历完毕时，它会与**默认构造的尾后哨兵 `std::sregex_iterator{}`** 相等。

#### 2. `std::sregex_token_iterator`：直接抽取指定子组或充当正则切分器 `split`

它在构造时额外接收第 4 个参数 `submatch`：

- 传入正整数（如 `1`）或列表 `{1, 2}`：每次解引用直接产出对应编号捕获组的 `sub_match`；
- **传入特殊值 `-1`（反向逆匹配模式！）**：专门提取**所有匹配项之间的空隙片段**——这正是 C++ 标准库中最地道的多分隔符 `split()` 工具！

#### 3. `std::regex_replace(target, re, fmt)`：非原地生成替换后的新字符串

原字符串保持不变，函数按格式模板 `fmt` 将所有命中片段替换后返回新 `std::string`。在 ECMAScript 默认格式模板中，常用占位符有：

- `$&`：代表本次匹配到的完整原串（即第 0 组）；
- `$1`、`$2`、...：代表第 1、第 2 号圆括号捕获组的内容；
- `$$`：输出一个字面意义上的美元符号本身。

下面通过一段完整代码一次性跑通三大批处理利器：

```cpp
#include <iostream>
#include <regex>
#include <string>

int main() {
    // 1. sregex_iterator：批量提取一行遥测中的所有 <关节名, 角度>
    const std::string telemetry = "j1=0.12, j2=-0.45; j3=1.08";
    static const std::regex kKvPat{R"((j\d)=([+-]?\d+\.\d+))"};

    for (std::sregex_iterator it{telemetry.begin(), telemetry.end(), kKvPat}, end{};
         it != end; ++it) {
        const std::smatch& m = *it;
        std::cout << "[Iter ] joint=" << m[1].str() << " -> rad=" << m[2].str() << "\n";
    }

    // 2. sregex_token_iterator 传入 -1：按逗号、分号及任意空白组合切分字段（正则 split）
    static const std::regex kSepPat{R"(\s*[,;]\s*)"};
    for (std::sregex_token_iterator tok{telemetry.begin(), telemetry.end(), kSepPat, -1}, end{};
         tok != end; ++tok) {
        std::cout << "[Split] token='" << tok->str() << "'\n";
    }

    // 3. regex_replace：用 $1 保留端口捕获组，脱敏机器人局域网日志中的 IPv4 地址
    const std::string net_log = "DDS peer connected at 192.168.123.161:7400";
    static const std::regex kIpPat{R"(\b\d{1,3}(?:\.\d{1,3}){3}:(\d+)\b)"};
    const std::string masked = std::regex_replace(net_log, kIpPat, "<REDACTED_IP>:$1");
    std::cout << "[Mask ] " << masked << "\n";
    return 0;
}
```

### 4.2 第二阶认知整理：`<regex>` 四大核心工具变易对比表

| 标准库组件 | 匹配范围语义 | 返回值 / 产出物 | 源文本生命周期依赖 | 典型工程定位 |
| :--- | :--- | :--- | :--- | :--- |
| `std::regex_match` | **全串从头到尾 100% 匹配** | `bool`（可附带填充 `smatch`/`cmatch`） | 若使用 `smatch`/`cmatch`，强依赖源串存活 | 校验关节 ID、话题路径、固件版本号格式 |
| `std::regex_search` | **寻找首个匹配的局部子串** | `bool`（可附带填充 `smatch`/`cmatch`） | 若使用 `smatch`/`cmatch`，强依赖源串存活 | 判断日志行是否命中特定故障特征并提取字段 |
| `sregex_iterator` / `cregex_iterator` | **从左向右遍历全部不重叠匹配** | 解引用得 `const smatch&` / `const cmatch&` | **整个迭代期间源串及 `std::regex` 均须存活！** | 单帧多传感器键值对批量扫描提取 |
| `std::regex_replace` | **扫描全串并按模板替换匹配项** | 全新拥有的 `std::string` 副本 | 返回独立拷贝，调用结束后不再依赖源串 | 日志敏感信息脱敏、旧版配置键名批量迁移 |

> **特别警惕迭代器第二个悬空坑**：`std::sregex_iterator` 内部同时保存了源字符串迭代器**和指向 `std::regex` 对象的指针**！因此不仅不能传临时 `std::string`，也绝不能写 `std::sregex_iterator(s.begin(), s.end(), std::regex{R"(\d+)"})` 传入临时 `std::regex` 右值（C++14 同样已将该重载 `= delete` 禁用）。

---

## 5. 性能悬崖与工程边界：ReDoS 防护与 `<charconv>` 黄金搭档

### 5.1 第二阶底层剖析：灾难性回溯（ReDoS）是如何卡死 CPU 的？

为什么各大安全规范反复警告：**绝不能拿未经审查的复杂正则直接去跑不可信的超长外部输入**？

因为 C++ 标准库 `<regex>` 为了支持捕获组反向引用（如 `\1`）等丰富特性，各主流标准库实现（libstdc++、libc++、MSVC STL）底层普遍采用**深度优先回溯型 NFA（Backtracking NFA）**引擎，而非有限自动机教科书里的纯线性确定性 DFA。

看看当模式中含有**嵌套模糊重复量词**——例如经典的病态正则 `R"(^(a+)+b$)"`——遇到一串末尾不匹配的输入 `"aaaaaaaaaaaaaaaaaaaa!"`（20 个 `'a'` 加 `'!'`）时会发生什么：

```text
模式 ^(a+)+b$ 匹配 "aaaa!" 的回溯搜索树（仅 4 个 'a' 就需穷举 2^(4-1) = 8 条划分路径！）：
  ├─ 内层第1轮吃 "aaaa" -> 期望 'b' 撞上 '!' 失败！回退 1 个 'a'：
  ├─ 内层吃 "aaa" + 第2轮吃 "a" -> 撞上 '!' 失败！继续回退拆分：
  ├─ "aa" + "aa" / "aa" + "a" + "a" / "a" + "aaa" / ... 全部穷举完毕才敢返回 false！
```

对于长度为 `n` 的全 `'a'` 恶意文本，外层与内层的 `+` 共有 $N_{\text{paths}} = 2^{n-1}$ 种切分组合，时间复杂度从理想的 `O(n)` 陡然爆炸为指数级 `O(2^n)`！短短 35 个字符就能让一颗高性能 CPU 核心 100% 满载卡死数秒——这就是著名的 **ReDoS（正则表达式拒绝服务攻击）**。

守住机器人通信与 Web 诊断接口的四条防线：

1. **入口硬截断长度**：进正则引擎前先检查 `input.size() <= kMaxAllowedBytes`（例如单行串口帧上限 512 字节），一键掐死超长攻击载荷；
2. **杜绝嵌套重叠量词**：绝不写 `(a+)+`、`(\w*)*`、`(a|aa)+` 这类对同一字符有多种等价划分方式的歧义量词；
3. **不越俎代庖解析递归语法**：正则表达式在形式语言层级中属于 3 型正则文法，无法安全解析任意深度括号/标签嵌套的 XML（URDF/MJCF）、JSON 或 YAML——遇到这些格式一律使用专用词法/语法解析库（如 `tinyxml2`、`nlohmann::json`）；
4. **高吞吐不可信流量改用线性引擎**：若业务确实需要对海量外部不可信文本做极速正则过滤，工程中可引入 Google **RE2** 库（基于 Thompson NFA 算法，严格保证最坏 `O(n)` 线性时间，天生免疫 ReDoS）。

### 5.2 第一阶精讲：从捕获子串到数值——为什么首选 `std::from_chars`？

正则捕获提取出来的永远是字符片段（如 `"1042"` 或 `"76.25"`）。把文本转成 `int` 或 `double` 时，传统教程常教你用 `std::stoi` / `std::stod` 或 `std::istringstream`，但它们在机器人底层工程中有三大硬伤：

1. **必须先构造以 `\0` 结尾的 `std::string`**（无法直接消费零拷贝的 `std::string_view` 或 `cmatch` 子区间，强行触发堆分配风险）；
2. **转换失败直接抛异常**（`std::invalid_argument` / `std::out_of_range`），在异常敏感路径上代价高昂；
3. **受全局 C/C++ Locale（区域设置）互斥锁影响**（例如在欧洲德语环境下小数点可能被解析为逗号 `,`！）。

C++17 在头文件 **`<charconv>`** 中带来了现代数值转换的终极武器——**`std::from_chars`**！它直接接收半开字符指针区间 `[first, last)`，**零堆分配、零异常、完全独立于 Locale（固定按经典 `'C'` 格式解析），吞吐速度比 `stod`/`stringstream` 快数倍至十余倍**：

```cpp
#include <charconv>
#include <iostream>
#include <string_view>
#include <system_error>

int main() {
    std::string_view raw = "1042";
    int seq = 0;

    // 返回结构体 from_chars_result { const char* ptr; std::errc ec; }，直接结构化绑定！
    const char* begin = raw.data();
    const char* end   = begin + raw.size();
    auto [ptr, ec] = std::from_chars(begin, end, seq);

    // 判成功双准则：ec == std::errc{}（无格式/溢出错误）且 ptr == end（整段字符被完整消费，无残留垃圾后缀）
    if (ec == std::errc{} && ptr == end) {
        std::cout << "Parsed seq = " << seq << "\n";
    }
    return 0;
}
```

> **细节提醒**：按 C++17 标准规范，`std::from_chars` 识别前导负号 `'-'`，但**不接受显式前导正号 `'+'`**（这是它与 `strtod` 的刻意差异）。若传感器报文带 `"+48.50"`，只需在调用 `from_chars` 前加一行 `if (!sv.empty() && sv.front() == '+') sv.remove_prefix(1);` 剥掉正号即可完美兼容！

---

## 6. 综合实战微核：机器人硬件拓扑校验与串口传感器诊断帧解析器

现在，我们将本章全部精髓——**原始字符串字面量 `R"(...)"`**、**`static const std::regex` 单次预编译**、**输入长度门卫**、**`std::string_view` + `std::cregex_iterator` 零拷贝批量扫描**以及 **`<charconv>` `std::from_chars` 无异常数值转换**——融合成一个完整独立可运行的机器人底层诊断解析微核！

保存为 `sensor_diag_parser.cpp`：

```cpp
#include <charconv>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <optional>
#include <regex>
#include <string>
#include <string_view>
#include <system_error>
#include <vector>

struct DiagFrame {
    std::string device_id;
    std::uint32_t seq{0};
    double temp_celsius{0.0};
    std::uint16_t error_mask{0};
};

// 1. 启动期校验：硬件拓扑关节命名契约 joint_<arm>_<1~9>
bool is_valid_joint_id(std::string_view id) {
    static constexpr std::size_t kMaxIdLen = 64;
    if (id.size() > kMaxIdLen) {
        return false;
    }
    static const std::regex kJointPattern{R"(^joint_(left|right|torso)_[1-9]$)"};
    std::cmatch match;
    return std::regex_match(id.data(), id.data() + id.size(), match, kJointPattern);
}

// 辅助函数：基于 <charconv> 的零堆分配、零异常数值转换（支持十进制与十六进制整数）
template <typename T>
bool parse_number(std::string_view sv, T& out, int base = 10) {
    if (!sv.empty() && sv.front() == '+') {
        sv.remove_prefix(1); // std::from_chars 不接受前导 '+' 号
    }
    const char* begin = sv.data();
    const char* end = begin + sv.size();
    const auto [ptr, ec] = std::from_chars(begin, end, out, base);
    return ec == std::errc{} && ptr == end;
}

bool parse_double(std::string_view sv, double& out) {
    if (!sv.empty() && sv.front() == '+') {
        sv.remove_prefix(1);
    }
    const char* begin = sv.data();
    const char* end = begin + sv.size();
    const auto [ptr, ec] = std::from_chars(begin, end, out);
    return ec == std::errc{} && ptr == end;
}

// 2. 诊断日志批解析：预编译正则 + cregex_iterator 零拷贝扫描 + from_chars 数值提取
std::vector<DiagFrame> parse_diagnostic_stream(std::string_view raw_log) {
    static constexpr std::size_t kMaxLogBytes = 4096;
    if (raw_log.size() > kMaxLogBytes) {
        raw_log = raw_log.substr(0, kMaxLogBytes); // 长度截断，阻断超长恶意输入
    }

    static const std::regex kFrameRegex{
        R"(\[DIAG\]\s+dev=([a-z0-9_]+)\s+seq=(\d+)\s+temp_c=([+-]?\d+(?:\.\d+)?)\s+err=0x([0-9A-Fa-f]{1,4}))"
    };

    std::vector<DiagFrame> frames;
    std::cregex_iterator it{raw_log.data(), raw_log.data() + raw_log.size(), kFrameRegex};
    const std::cregex_iterator end{};

    for (; it != end; ++it) {
        const std::cmatch& m = *it;
        auto sub_view = [&m](std::size_t idx) -> std::string_view {
            return std::string_view{m[idx].first, static_cast<std::size_t>(m[idx].length())};
        };

        DiagFrame frame{};
        if (!parse_number(sub_view(2), frame.seq, 10)) continue;
        if (!parse_double(sub_view(3), frame.temp_celsius)) continue;
        if (!parse_number(sub_view(4), frame.error_mask, 16)) continue;

        frame.device_id = std::string{sub_view(1)};
        frames.push_back(std::move(frame));
    }
    return frames;
}

int main() {
    std::cout << std::fixed << std::setprecision(2);

    // 验证硬件拓扑 ID 全串匹配
    for (std::string_view id : {"joint_left_3", "joint_head_1", "joint_torso_2_extra"}) {
        std::cout << "[TopoCheck] " << std::left << std::setw(20) << id
                  << " -> " << (is_valid_joint_id(id) ? "VALID" : "REJECTED") << "\n";
    }

    // 模拟混杂噪声的串口多传感器诊断缓冲区
    constexpr std::string_view serial_buffer =
        "BOOT noise...\n"
        "[DIAG] dev=imu_torso_01 seq=1042 temp_c=+48.50 err=0x0000\n"
        "[WARN] malformed frame seq=NaN\n"
        "[DIAG] dev=knee_drv_r2 seq=1043 temp_c=76.25 err=0x0008\n";

    const auto frames = parse_diagnostic_stream(serial_buffer);
    for (const auto& f : frames) {
        const bool over_temp = (f.error_mask & 0x0008U) != 0U;
        std::cout << "[DiagFrame] dev=" << f.device_id
                  << " | seq=" << f.seq
                  << " | temp=" << f.temp_celsius << " C"
                  << " | over_temp=" << (over_temp ? "ALERT" : "OK") << "\n";
    }
    return 0;
}
```

在终端中编译并运行验证：

```bash
clang++ -std=c++20 -Wall -Wextra -Wpedantic sensor_diag_parser.cpp -o sensor_diag_parser
./sensor_diag_parser
```

终端精确输出：

```text
[TopoCheck] joint_left_3         -> VALID
[TopoCheck] joint_head_1         -> REJECTED
[TopoCheck] joint_torso_2_extra  -> REJECTED
[DiagFrame] dev=imu_torso_01 | seq=1042 | temp=48.50 C | over_temp=OK
[DiagFrame] dev=knee_drv_r2 | seq=1043 | temp=76.25 C | over_temp=ALERT
```

观察这段实战代码：`serial_buffer` 从头到尾没有被拷贝成一整份临时 `std::string`，损坏的噪声帧被自然滤除，十六进制故障字 `0x0008` 与带正号温度 `+48.50` 全部以无异常方式精准落地！

---

## 7. 具身连接点：从本章通往机器人技术栈

- **从后台诊断线程通往无锁并发实时通信**：串口诊断线程解析出传感器健康度后，如何零阻塞地把故障位同步给 1 kHz 伺服主线程？这正是下一章 [07 · 并发、同步与内存模型](./07-Concurrency-and-Memory-Model.md) 的主场。
- **从 URI 模式识别通往文件系统安全加载**：URDF 模型常包含形如 `package://go2_desc/meshes/thigh.stl` 的资源描述符，结合 [08 · 文件系统](./08-Filesystem.md) 的 `weakly_canonical` 路径规范化，才能构建既识别语法又防御路径穿越的资源加载器。
- **衔接 ROS 2 话题重映射与具身实时架构**：ROS 2 启动系统中的节点/话题通配过滤规则以及实时线程内严禁调用 `<regex>` 的工程边界，将在具身核心课 [02 · 实时控制与 C++20](../../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 与 [03 · ROS 2、DDS 与控制框架](../../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 中深入落地。

---

## 8. 常见误区

- **在普通双引号字符串里手写正则漏掉双反斜杠**：写 `"\d+"` 会触发编译器未知转义序列警告；编写正则表达式应一律养成使用原始字符串 `R"(...)"`（内部含 `)"` 时用 `R"re(...)re"`）的肌肉记忆。
- **在循环或高频回调函数内反复构造 `std::regex`**：C++ 不会像 Python `re` 那样暗中缓存编译结果，每次构造都会重跑语法解析与 NFA 堆分配；固定模式必须提升为 `static const std::regex` 或类成员。
- **混淆 `std::regex_match` 与 `std::regex_search`**：拿 `regex_match` 去一整行日志里找某个关键词会永远返回 `false`，因为它要求从首字符到尾字符全串匹配；局部查找必须用 `regex_search`。
- **返回局部字符串的 `std::smatch` 或在匹配后修改原字符串**：`smatch` 内部仅存指向原字符串缓冲区的迭代器，源串一旦析构或扩容重分配，读取 `m[i].str()` 即触发致命未定义行为（UB）。
- **无长度限制地对外部输入运行含嵌套重复量词的正则**：形如 `(a+)+` 的模式在回溯型 NFA 引擎上可能触发 `O(2^n)` 指数级 ReDoS 卡死；务必先限制输入长度并简化固定前缀/分隔逻辑为 `std::string_view` + `std::from_chars`。

---

## 小结

- C++11 **原始字符串字面量 `R"(...)"`** 让反斜杠直通 `<regex>` 引擎，彻底消除了双反斜杠堆叠；若模式内含 `)"` 则使用对称自定义定界符 `R"delim(...)delim"`。
- **`std::regex`** 构造开销高昂且遇到语法错误会抛出 `std::regex_error`；固定模式应通过 `static const` 编译一次终身复用，动态外部模式必须包裹 `try-catch`。
- 严格区分全串校验 **`regex_match`** 与子串检索 **`regex_search`**；牢记 `std::smatch` / `std::cmatch` 是非拥有迭代器容器，搭配 `[sv.data(), sv.data() + sv.size())` 与 `std::cmatch` 可在源内存存活期内实现零拷贝匹配。
- 多匹配遍历使用 **`sregex_iterator` / `cregex_iterator`**，多分隔符切分使用 `sregex_token_iterator(..., -1)`，模板化脱敏重写使用 **`regex_replace`**；提取出的数字子串优先交由 C++17 **`<charconv>` `std::from_chars`** 完成零分配无异常转换，并始终将 `<regex>` 隔离在 1 kHz 硬实时控制热路径之外。

---

## 练习与参考答案

1. **为什么模式 `R"(([a-z]+).txt)"` 不仅能匹配 `"calib.txt"`，还会意外匹配 `"calibXtxt"`？若要匹配带 `)"` 的文本 `cmd("stop")` 应如何书写原始字符串？**
   - **参考答案**：在 ECMAScript 正则文法中，未转义的句点 `.` 是匹配除换行外任意单个字符的元字符，因此 `'X'` 也能通过；必须加反斜杠写成 `R"(([a-z]+)\.txt)"` 才表示字面小数点。当文本内部本身含有闭合序列 `)"` 时，应使用自定义对称定界符，例如写成 `R"re(cmd\("stop"\))re"`。
2. **审阅函数 `std::smatch parse_id(std::string line) { std::regex re(R"(id=(\d+))"); std::smatch m; std::regex_search(line, m, re); return m; }`，指出其中隐藏的致命内存缺陷与严重性能问题，并给出正确重构方案。**
   - **参考答案**：① **致命悬空迭代器（UB）**：`m` 内部仅保存指向按值传入的局部参数 `line` 的迭代器，函数 `return` 时 `line` 立即销毁，调用方访问 `m[1].str()` 将读取已释放内存；② **重复编译状态机**：每次调用都在函数体内重新构造 `std::regex`。修复方案是将 `re` 声明为 `static const std::regex`，入参改为 `std::string_view`，用 `std::cmatch` 匹配后在函数内直接提取结果并以 `std::optional<std::string>`（或经 `std::from_chars` 转换后的 `std::optional<int>`）按值返回。
3. **已知日志文本 `std::string s = "err=0x04; err=0x10";` 与模式 `static const std::regex re{R"(err=0x([0-9A-Fa-f]+))"};`，调用一次 `std::regex_match(s, re)` 和一次 `std::regex_search(s, re)` 分别返回什么？若要提取全部两个十六进制错误码应改用什么工具？**
   - **参考答案**：`std::regex_match(s, re)` 返回 `false`（因为 `s` 包含两段错误码及中间的 `"; "`，不满足单次模式从头到尾全串匹配）；`std::regex_search(s, re)` 返回 `true` 并停在第一处 `"err=0x04"`。若要提取全部匹配项，应构造 `std::sregex_iterator(s.begin(), s.end(), re)` 循环遍历直到等于默认构造的 `std::sregex_iterator{}`。
4. **在高频串口诊断解析器中，把正则捕获到的数字子区间转为整数或浮点数时，为什么 `std::from_chars` 显著优于 `std::stoi` / `std::stod`？调用 `std::from_chars` 时有哪些必查边界？**
   - **参考答案**：`std::stoi` / `std::stod` 要求传入以 `\0` 结尾的 `std::string`（迫使子区间发生拷贝与潜在堆分配）、失败时抛异常且受全局 Locale 锁影响；而 `<charconv>` 的 `std::from_chars` 直接在 `[first, last)` 指针区间上原地解析，零堆分配、不抛异常、无视 Locale 且速度极快。必查边界包括：① 同时核验 `ec == std::errc{}` 且 `ptr == last`（确认整段子串无残余非法后缀）；② `std::from_chars` 不支持前导 `'+'` 号，遇到如 `"+48.5"` 需先手动剥除首字符 `'+'`。

---

## 参考与来源

- [cppreference — Regular expressions library (`<regex>`, C++11)](https://en.cppreference.com/w/cpp/regex)
- [cppreference — Modified ECMAScript regular expression grammar](https://en.cppreference.com/w/cpp/regex/ecmascript)
- [cppreference — String literal (Raw string literals `R"(...)"`)](https://en.cppreference.com/w/cpp/language/string_literal)
- [cppreference — `std::from_chars` (`<charconv>`, C++17)](https://en.cppreference.com/w/cpp/utility/from_chars)
- [C++ Core Guidelines — SL.str: String and View Guidelines](https://isocpp.github.io/CppCoreGuidelines/CppCoreGuidelines#S-string)
