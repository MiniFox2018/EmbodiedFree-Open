# 05 · 字符串、正则、文本与 Unicode

> **学习目标**：彻底厘清抽象文本 `str` 与原始字节 `bytes` 的边界及 UTF-8 编解码机制，掌握不可变字符串的 `O(n)` 拼接策略、进阶切分清理方法、四类格式化语法全景、零基础友好的正则表达式 `re` 体系，以及 Unicode 规范化在机器人串口协议与运行日志流水线中的工程应用。

> **前置建议**：建议先完成 [01 · Python 基础、环境与具身运行模型](./01-Fundamentals.md)（字符串索引切片与基础方法）与 [04 · 内置数据结构与常用容器](./04-Data-Structures.md)（列表、元组、字典与 `Counter`）。

---

## 1. `str` 与 `bytes` 的本质边界：乐谱音符与磁带电信号

### 1.1 什么是 `str`，什么是 `bytes`？

在第 01 章中，我们已经熟悉了用引号包裹的字符串 `str`。但一旦你的 Python 程序开始与真实物理世界对话——无论是通过串口读取一枚激光测距仪的报文，还是通过网络接收另一台机器人的遥测帧——你立刻会撞见它的孪生兄弟：**`bytes`（字节序列）**。

初学者最容易混淆两者的定位，请从第一性原理记住这道分水岭：

- **`str`（文本字符串）**：面向**人类语义**的抽象 Unicode 字符序列。它只关心“这是汉字 `中`、希腊字母 `θ` 还是火箭符号 `🚀`”，不关心底层用几个字节存储。
- **`bytes`（原始字节串）**：面向**硬件存储与通信线缆**的原始二进制序列。它的每一个元素都是 `0` 到 `255`（即 8 比特 `0x00`–`0xFF`）之间的整数。

在代码中，`bytes` 字面量以前缀 `b` 开头（只允许直接书写 ASCII 字符或 `\x` 十六进制转义）：

```python
text = "arm_01"          # str：6 个抽象字符
raw = b"arm_01"          # bytes：6 个原始字节

print(type(text), type(raw))   # <class 'str'> <class 'bytes'>
print(text[0])                 # 'a' —— 索引 str 得到长度为 1 的子字符串
print(raw[0])                  # 97  —— 索引 bytes 得到 0~255 的整数（'a' 的 ASCII 码）！
print(raw[0:3])                # b'arm' —— 对 bytes 切片仍返回 bytes

# 十六进制报文双向转换神器：bytes.fromhex() 与 .hex()
can_frame = bytes.fromhex("AA 55 01 FF")
print(can_frame, can_frame.hex(" "))  # b'\xaaU\x01\xff' aa 55 01 ff
```

注意一个极易踩坑的细节：Python 不会隐式把 `str` 和 `bytes` 混在一起比较或拼接——`b"arm_01" == "arm_01"` 的结果直接是 **`False`**，而 `"id=" + b"01"` 会立即报 `TypeError`。（此外，`bytes` 和 `str` 一样是不可变对象；若在底层协议拼包时需要原地修改某个字节，可使用可变版本 `buf = bytearray(b"\x01\x02")`，支持 `buf[0] = 0xFF`。）

### 1.2 编码（Encode）与解码（Decode）：乱码是怎么产生的？

如果把 **`str` 比作五线谱上抽象的音符**（中央 C、升 F），那么 **`bytes` 就是录音磁带上实实在在的电磁脉冲信号**。音符本身不能顺着铜线传输，必须先按照一套录制规则压制成电信号；接收端拿到电信号后，再用同一套规则还原回五线谱——这套双向翻译规则就是**字符编码（Character Encoding，如 `UTF-8`、`ASCII`、`GBK`）**：

- **编码（`.encode()`）**：人类文本 `str` → 机器字节 `bytes`（把音符录进磁带）；
- **解码（`.decode()`）**：机器字节 `bytes` → 人类文本 `str`（把磁带放回音符）。

```python
msg = "关节θ正常🚀"

# 1. 编码：将抽象 Unicode 文本按 UTF-8 规则翻译为原始字节流
payload = msg.encode("utf-8")
print(payload)
# 输出: b'\xe5\x85\xb3\xe8\x8a\x82\xce\xb8\xe6\xad\xa3\xe5\xb8\xb8\xf0\x9f\x9a\x80'

print(len(msg), len(payload))  # 6 18 —— 6 个字符在 UTF-8 下占了 18 个字节！

# 2. 解码：接收端用相同的 UTF-8 规则将字节流还原为文本
restored = payload.decode("utf-8")
print(restored == msg)         # True
```

为什么 `len(msg)` 是 `6`，而 `len(payload)` 却是 `18`？因为现代互联网与机器人系统的绝对主力编码 **UTF-8 是一种变长编码**：英文数字占 1 字节，希腊字母 `θ` 占 2 字节，常用汉字（`关`、`节`、`正`、`常`）各占 3 字节，而 Emoji `🚀` 占 4 字节（$2 + 3 \times 4 + 4 = 18$）。

现在，困扰无数新手的**“乱码（Mojibake）”**之谜瞬间迎刃而解——**乱码不是数据坏了，而是发送端“编码用的密码本”与接收端“解码用的密码本”不一致**：

```python
raw_utf8 = "正常".encode("utf-8")     # 发送端用 UTF-8 编出 6 个字节: b'\xe6\xad\xa3\xe5\xb8\xb8'
wrong_text = raw_utf8.decode("gbk")   # 接收端误按老式中文编码 GBK（每 2 字节一拆）强行解码
print(wrong_text)                     # 姝ｅ父 —— 典型的错位乱码！
```

### 1.3 编码错误处理：为什么生产管道严禁无声 `ignore`？

当串口受到电磁干扰混入了损坏字节（例如 `b"temp=42\xffC"` 中的 `\xff` 在 UTF-8 中是非法字节）时，调用 `.decode("utf-8")` 可以通过 `errors` 参数指定三种应对策略：

```python
noisy_bytes = b"temp=42\xffC"

# 1. errors="strict"（默认）：遇到非法字节立即报错中断，绝不放过脏数据
# noisy_bytes.decode("utf-8")  # 触发 UnicodeDecodeError

# 2. errors="replace"：将损坏字节替换为官方占位码点 U+FFFD（\ufffd，终端显示为问号菱形）
replaced = noisy_bytes.decode("utf-8", errors="replace")
print(ascii(replaced))  # 'temp=42\ufffdC'

# 3. errors="ignore"：悄悄丢弃损坏字节，假装无事发生（高危！）
print(noisy_bytes.decode("utf-8", errors="ignore"))  # temp=42C
```

在工程实践中，很多新手为了“让报错赶紧消失”随手加上 `errors="ignore"`。**在生产数据与机器人遥测管道中，无声 `ignore` 是严格禁止的反模式**：它不仅掩盖了硬件波特率配错或线缆接触不良的真实故障，更可能把原本的关键负号或分隔符连带吞掉，造成静默数据失真。若需容错展示日志，应使用 `errors="replace"` 保留损坏现场（`U+FFFD` 标记），并记录原始字节供排查。

### 1.4 具身融合：解析串口传感器 ASCII 协议帧（NMEA 报文）

在野外移动机器人与无人机上，GPS 模块和激光测距仪广泛采用 **NMEA 0183 串口协议**：传感器通过线缆发来的是一串以 `$` 开头、以 `*校验和\r\n` 结尾的 `bytes` 字节帧（例如 `$GPGGA` 定位帧）。其中 `*` 后面的两位十六进制数，是 `$` 与 `*` 之间所有字节依次做**按位异或（`^`）**算出的校验码，用于拦截传输途中的比特翻转。

我们直接用刚学的 `bytes` 迭代（每次取出整数直接算异或）与 `.decode("ascii")` 写出零依赖硬件解包函数：

```python
def parse_gpgll_frame(raw_frame: bytes) -> dict[str, str | float] | None:
    """校验并解析串口发来的 GPS 简明定位字节帧（格式：$GPGLL,纬度,N/S,经度,E/W*校验和\\r\\n）。"""
    # 1. 在字节层检查起止标志并剥离末尾 \r\n
    clean_bytes = raw_frame.strip()
    if not clean_bytes.startswith(b"$") or b"*" not in clean_bytes:
        return None

    # 2. 切分数据体与十六进制校验和，在 bytes 层逐字节计算异或（XOR）校验
    body_bytes, _, checksum_bytes = clean_bytes[1:].partition(b"*")
    calc_xor = 0
    for byte_val in body_bytes:       # 遍历 bytes 直接得到 0~255 的 int！
        calc_xor ^= byte_val

    expected_hex = checksum_bytes.decode("ascii", errors="replace")
    if f"{calc_xor:02X}" != expected_hex.upper():
        return None                   # 校验不通过，拒绝被电磁干扰污染的帧

    # 3. 校验通过！安全解码为 str 并按逗号拆解字段
    fields = body_bytes.decode("ascii").split(",")
    return {
        "talker": fields[0],
        "lat_raw": float(fields[1]),
        "lat_dir": fields[2],
        "lon_raw": float(fields[3]),
        "lon_dir": fields[4],
    }


sample_packet = b"$GPGLL,3114.520,N,12129.460,E*60\r\n"
print(parse_gpgll_frame(sample_packet))
# 输出: {'talker': 'GPGLL', 'lat_raw': 3114.52, 'lat_dir': 'N', 'lon_raw': 12129.46, 'lon_dir': 'E'}
```

注意看这段代码的层次感：**传输校验留在 `bytes` 层处理比特，语义拆解升入 `str` 层处理文本**——这就是“边界解码、内部统一 Unicode、出口再编码”的黄金工程准则。

---

## 2. 不可变字符串的拼接性能与进阶文本手术

### 2.1 为什么循环拼接上千个片段必须用 `"".join(parts)`？

第 01 章讲过，`str` 是**不可变对象**——就像烧制定型的陶瓷，一旦创建，内存里的字符一个都不能改。那么当你在循环里对成千上万行传感器数据反复执行 `report += line` 时，底层会发生什么？

从理论模型看，因为旧字符串无法原地扩容，每次 `+` 拼接都必须向内存申请一块更大的新空间，把旧内容和新内容完整抄写一遍。如果有 `n` 个片段，第 1 次抄 1 份，第 2 次抄 2 份……第 `n` 次抄 `n` 份，总拷贝工作量高达 $1 + 2 + \dots + n = \frac{n(n+1)}{2}$，时间复杂度退化为平方级 **`O(n^2)`**！（注：CPython 解释器在局部无额外引用的极特殊情形下做过原地扩容偷懒优化，但一旦该字符串同时被字典或另一变量引用，或换到其他运行时，立刻打回 `O(n^2)` 原形，工程上绝不可依赖。）

**标准且恒定 `O(n)` 的做法**是：先把所有片段收集进可变列表 `parts: list[str]`，最后调用一次 **`"".join(parts)`**——`join` 会先快速扫一遍列表算出精确总长度，**只向操作系统申请一次内存**，再把所有片段顺序填入：

```python
# 推荐写法：列表收集 + 一次性 join（严格 O(n)，零中间废弃字符串）
chunks: list[str] = []
for joint_id in range(4):
    chunks.append(f"J{joint_id}:OK")

summary = " | ".join(chunks)
print(summary)  # J0:OK | J1:OK | J2:OK | J3:OK
```

### 2.2 超越基础切分：五个高频进阶文本方法

除了第 01 章学过的 `split`、`strip`、`replace`，工程清洗中还有五把更精准的手术刀：

#### 1. `partition(sep)` 与 `rpartition(sep)`：只切一刀的安全三元组

当解析 `"url=http://10.0.0.1:8080/status?raw=1"` 这类自身值里也含 `=` 的配置项时，直接 `.split("=")` 会切碎成三段导致解包报错。而 `.partition("=")` 只在**第一个** `=` 处切一刀，且**永远固定返回 `(前缀, 分隔符本身, 后缀)` 三元组**（即使找不到分隔符，也安全返回 `(原串, "", "")`）：

```python
line = "endpoint=http://10.0.0.1:8080?raw=1"
key, sep, value = line.partition("=")
print(key)    # endpoint
print(value)  # http://10.0.0.1:8080?raw=1
```

#### 2. `splitlines()`：跨平台换行切分器

Windows 或硬件串口文本常以 `\r\n` 换行，Linux/macOS 以 `\n` 换行。若硬写 `text.split("\n")`，每行末尾会残留看不见的幽灵字符 `\r`；改用 `text.splitlines()` 可自动识别并干净剥离所有换行符，且末尾空换行不会多出空串元素：

```python
serial_log = "boot_ok\r\nimu_ready\narm_homed\r\n"
print(serial_log.splitlines())  # ['boot_ok', 'imu_ready', 'arm_homed']
```

#### 3. `removeprefix()` / `removesuffix()`：别再误用 `strip(chars)` 删词缀！

新手十大高频惨案之一，是想去掉文件名开头的 `"sensor_"` 时写了 `"sensor_s1.csv".lstrip("sensor_")`——结果竟变成了 `"1.csv"`，连 `"s"` 都被吞了！因为 **`strip(chars)` 接收的是“无序字符黑名单集合”，只要首尾字符落在这个集合里就会一路狂删，直到撞见不在集合里的字符为止**。精确剥离固定前缀或后缀，请务必使用 Python 3.9+ 的 `removeprefix` 与 `removesuffix`：

```python
filename = "sensor_s1.csv"
print(filename.lstrip("sensor_"))                  # '1.csv' —— 惨烈误删！
print(filename.removeprefix("sensor_").removesuffix(".csv"))  # 's1' —— 精准剥离！
```

#### 4. `find()` vs `index()` 与 `-1` 真值陷阱

两者都返回子串首次出现的起始索引；区别在于找不到子串时，`find()` 返回 `-1`，而 `index()` 直接报 `ValueError`。**切忌写 `if text.find("ERR"):`**——因为找不到时返回的 `-1` 是非零整数，在布尔判断中为 `True`！仅仅判断子串是否存在，永远写最清晰的 **`if "ERR" in text:`**。

#### 5. `isdigit()` / `isalpha()` 的局限性

`"42".isdigit()` 为 `True`，但只要带上负号或小数点，`"-42".isdigit()` 和 `"3.14".isdigit()` 全是 **`False`**；反之，上标字符 `"²".isdigit()` 却是 **`True`**！因此，`isdigit()` 只适合判断纯正整数编号（如 `"007"`），判断真实物理读数不能单靠它，需结合后续的正则表达式或数值解析。

---

## 3. 字符串格式化体系全景：从遥测仪表盘到受限模板

### 3.1 `f-string` 格式规范迷你语言（Format Spec Mini-Language）

日常拼接变量首选 `f-string`。除了基础的 `{val:.2f}`，冒号 `:` 后面其实支持一套完整的**格式规范迷你语言**，语法顺序为 **`[填充字符][对齐方式][正负号][总宽度][千分位][.精度][类型码]`**：

| 格式写法 | 含义说明 | 代码示例（设 `x = -12.345`, `n = 255`） | 输出结果 |
| :--- | :--- | :--- | :--- |
| `:<10` / `:>10` / `:^10` | 左对齐 / 右对齐 / 居中对齐至 10 列宽 | `f"[{'IDLE':^10}]"` | `[   IDLE   ]` |
| `:*^9` | 用指定字符 `*` 填充并居中至 9 列宽 | `f"{'ARM':*^9}"` | `***ARM***` |
| `:+8.2f` | 强制显示 `+`/`-` 号，总宽 8 列，2 位小数 | `f"{x:+8.2f}"` | `  -12.35` |
| `:,` / `:_` | 千分位逗号或下划线分隔大整数 | `f"{1250000:,}"` | `1,250,000` |
| `:.1%` / `:.2e` | 百分比格式（自动乘 100）/ 科学计数法 | `f"{0.876:.1%}"` | `87.6%` |
| `:08b` | 转为二进制并补零至 8 位（查硬件状态位神器） | `f"{n:08b}"` | `11111111` |
| `:#06x` / `:02X` | 带 `0x` 前缀的小写十六进制 / 2 位大写十六进制 | `f"{n:#06x}"` | `0x00ff` |

看一段四行就能排出的工整机器人终端遥测面板：

```python
joints = [("shoulder_pan", 0.0512, 0b0000_0001), ("elbow_flex", -1.2489, 0b0000_1001)]

for name, pos_rad, status_byte in joints:
    print(f"{name:<14} | pos={pos_rad:+8.4f} rad | flag=0b{status_byte:08b} ({status_byte:#04x})")
# 输出:
# shoulder_pan   | pos= +0.0512 rad | flag=0b00000001 (0x01)
# elbow_flex     | pos= -1.2489 rad | flag=0b00001001 (0x09)
```

### 3.2 `str.format()`、`%` 延迟日志与 `string.Template`

既然 `f-string` 这么强，为什么工程代码里还会见到另外三种格式化工具？因为它们各有一块不可替代的领地：

#### 1. `str.format()`：适合“先存模板，稍后渲染”

`f-string` 在定义的那一瞬间就会立刻求值变量；如果格式模板是预先写在配置字典里的静态字符串，稍后才拿到传感器数据填入，就该用 `.format()`：

```python
alert_tpl = "[{level}] 节点 {node} 温度达到 {temp:.1f}°C"
print(alert_tpl.format(level="WARN", node="wrist_motor", temp=76.42))
```

#### 2. 百分号 `%` 占位符：日志系统的延迟求值（Lazy Evaluation）

在使用标准库 `logging` 记录高频控制循环日志时，老手会写 `logger.debug("step=%d q=%.4f", step, q)`，而**不写** `logger.debug(f"step={step} q={q:.4f}")`。原因很实在：当线上机器人将日志级别设为 `INFO`（不输出 `DEBUG`）时，如果用了 `f-string`，Python 依然会在每秒 500 次的控制循环里白白耗费算力把字符串拼好再扔掉；而用 `%s`/`%d`/`%.4f` 把参数分开传给日志函数，未开启该级别时**根本不执行字符串拼接**，实现零性能损耗！

#### 3. `string.Template`：语法受限的极简用户模板与安全真相

标准库 `string.Template` 使用美元符（如 `$robot` 或消除紧邻字母歧义的 `${robot}_v2`）作占位符，故意不支持算术运算或属性读取：

```python
from string import Template

prompt_tpl = Template("请指挥 ${robot} 前往 $target 区域，限速 $limit_mps m/s。")
# substitute 缺参数会报 KeyError；safe_substitute 缺参数则原样保留 $limit_mps 不崩溃
print(prompt_tpl.safe_substitute(robot="Go2", target="B3货架"))
# 输出: 请指挥 Go2 前往 B3货架 区域，限速 $limit_mps m/s。
```

> **安全边界澄清**：常有人误传“把用户输入放进 `f-string` 会导致代码执行漏洞”。请分清**数据值**与**模板本身**：若 `user_name` 是外部传来的普通字符串变量，写 `f"Hello {user_name}"` **绝不会**把 `user_name` 里的文本当成 Python 代码执行；真正引发漏洞的，是让不可信用户直接控制 `str.format` 的模板字符串（如恶意传入 `"{cfg.__init__.__globals__}"` 偷看内部字典），或是把未转义的外部文本拼进 `eval()`、SQL 语句、Shell 命令与 HTML 中。`Template` 的核心价值是“给非程序员配置模板时语法足够简单且不暴露对象属性”，而非免除下游转义的万能安全沙箱。

---

## 4. 正则表达式 `re` 零基础入门：文本世界的微型状态机

### 4.1 什么是正则表达式？为什么必须写原始字符串 `r"..."`？

当你要在文本里找固定的 `"ERROR"` 时，用 `"ERROR" in line` 就够了；但如果你要找的是**“任意两位大写字母 + 连字符 + 四位数字（如 `AB-1234`、`JT-0098`）”**，总不能把一万种组合全列出来。**正则表达式（Regular Expression，简称 Regex）**就是一套用来描述“字符串长什么结构规律”的浓缩检索公式，在 Python 中由内置模块 `re` 提供支持。

初学正则的**第一条铁律**：**永远在正则模式引号前加上字母 `r`，写成原始字符串 `r"..."`！**
为什么？因为普通字符串和正则表达式都把反斜杠 `\` 当作特殊转义符。比如正则里用 `\d` 表示数字、用 `\b` 表示单词边界；如果忘了写 `r`，在普通字符串 `"\b"` 里，Python 会先把它解释成 ASCII 退格控制符（Backspace），传给正则引擎时早就面目全非了！加上 `r`（如 `r"\b\d+\b"`），Python 就原封不动地把每一个反斜杠交给正则引擎，彻底告别“双重反斜杠风暴”。

### 4.2 核心元字符与贪婪/非贪婪匹配

零基础学正则切忌死背天书，先掌握以下最核心的四组积木，就能读懂 90% 的工程正则：

| 类别 | 正则符号 | 精确匹配含义 | 直观示例与命中效果 |
| :--- | :--- | :--- | :--- |
| **单字符类** | `.` | 除换行符 `\n` 外的任意单个字符 | `r"a.c"` 匹配 `"abc"`、`"a_c"` |
| | `\d` / `\D` | 单个数字 `[0-9]` / 单个**非**数字字符 | `r"\d\d"` 匹配 `"42"` |
| | `\w` / `\W` | 单个单词字符（字母、数字、下划线 `_`）/ 取反 | `r"\w+"` 匹配 `"joint_1"` |
| | `\s` / `\S` | 单个空白字符（空格、`\t`、`\n`、`\r`）/ 取反 | `r"\s+"` 匹配连续多个空格 |
| | `[abc]` / `[^abc]` | 方括号内任选一字符（支持范围 `[A-Za-z]`）/ `^` 在首位表取反 | `r"[+-]?\d+"` 匹配 `"-15"`、`"8"` |
| **位置锚点** | `^` / `$` | 匹配字符串开头 / 匹配字符串结尾（不消耗字符） | `r"^OK$"` 仅匹配整串 `"OK"` |
| | `\b` | 单词边界（`\w` 与非 `\w` 的交界缝隙） | `r"\barm\b"` 匹配 `"arm"` 但不误伤 `"farm"` |
| **重复量词** | `*` / `+` / `?` | 前面元素重复：`0` 或多次 / **`1` 或多次** / `0` 或 `1` 次（可选） | `r"\d+\.\d+"` 匹配小数 `"3.14"` |
| | `{m}` / `{m,n}` | 恰好重复 `m` 次 / 重复 `m` 到 `n` 次 | `r"[0-9A-F]{2}"` 匹配两位十六进制 |
| **逻辑或** | `\|` | 左右两个子模式二选一 | `r"INFO\|WARN\|ERROR"` |

> **关键细节：匹配字面小数点请写 `\.`！** 单独写 `.` 会匹配任何字符（`r"3.14"` 连 `"3X14"` 都会放行！），只有加反斜杠转义成 `r"3\.14"` 才专指真正的小数点。

同时必须搞懂量词的**贪婪（Greedy）与非贪婪（Lazy）**：默认情况下，`*` 和 `+` 都是“贪婪”的——在保证整体能匹配成功的前提下，它们会尽可能往后多吞字符；如果在量词后面多加一个问号写成 **`*?`** 或 **`+?`**，就会变成“非贪婪”——只要遇到第一个能收尾的位置就立刻停手：

```python
import re

xml_snippet = "<link>base</link><link>wrist</link>"

print(re.findall(r"<link>.*</link>", xml_snippet))   # 贪婪 .* 一口吞到底: ['<link>base</link><link>wrist</link>']
print(re.findall(r"<link>.*?</link>", xml_snippet))  # 非贪婪 .*? 逐个停手: ['<link>base</link>', '<link>wrist</link>']
```

### 4.3 普通组、非捕获组与命名捕获组 `(?P<name>...)`

圆括号 `(...)` 在正则中有三大进阶形态，工程可读性天差地别：

1. **普通捕获组 `(...)`**：把括号里匹配到的子串单独“抠”出来，按左括号出现顺序用 `match.group(1)`、`match.group(2)` 或 `match.groups()` 提取（注：`group(0)` 代表整个正则匹配到的完整文本）。
2. **非捕获组 `(?:...)`**：当你只想把几个字符打包起来加量词或写 `|`（如 `r"(?:rad|deg)"`），但**不希望它占用捕获编号**时使用。
3. **命名捕获组 `(?P<name>...)`（工程强烈推荐！）**：直接给括号里的内容起个字段名！一旦模式变长，再也不用眯着眼睛数第 5 个括号是谁，直接用 `match.groupdict()` 就能拿到干净的 Python 字典：

```python
import re

log_line = "WARN node=arm_ctrl latency=2.45ms"
pattern = r"^(?P<level>INFO|WARN|ERROR)\s+node=(?P<node>\w+)\s+latency=(?P<ms>\d+(?:\.\d+)?)ms$"

m = re.fullmatch(pattern, log_line)
if m is not None:
    print(m.group("node"))   # arm_ctrl
    print(m.groupdict())     # {'level': 'WARN', 'node': 'arm_ctrl', 'ms': '2.45'}
```

看看上面模式里的 `(?:\.\d+)?`：外层 `(?:...)?` 表示“小数部分整体可选（整数如 `3ms` 也能过）”，同时因为用了 `?:` 非捕获组，完全不会污染 `groupdict()` 输出字典！

### 4.4 `re` 八大核心函数逐一辨析

很多初学者分不清 `search`、`match`、`fullmatch`、`findall` 的脾气，我们用同一段测试文本逐一对比：

```python
import re

# 1. search vs match vs fullmatch（未命中时均返回 None，务必先判 is not None！）
text = "cmd: J1=1.57, J2=-0.42"
print(re.search(r"J\d=[-+]?\d+\.\d+", text).group(0))  # 'J1=1.57'（扫描全串，找第 1 个）
print(re.match(r"J\d", text))                          # None！（match 只看字符串最开头！）
print(re.fullmatch(r"[A-Z]\d", "J1") is not None)      # True（fullmatch 要求整串一字不差匹配）

# 2. findall vs finditer：提取全部命中项
# 注意陷阱：若模式中含捕获组 ()，findall 只返回组内子串/元组，不再返回整串！
pairs = re.findall(r"(J\d)=([-+]?\d+\.\d+)", text)
print(pairs)  # [('J1', '1.57'), ('J2', '-0.42')] —— 直接可喂给 dict(pairs)！

# finditer 惰性产出 Match 对象，省内存且能拿到每个匹配项的起止索引 span() 与命名组
for hit in re.finditer(r"(?P<joint>J\d)=(?P<val>[-+]?\d+\.\d+)", text):
    print(hit.group("joint"), "位于索引", hit.span())
# 输出:
# J1 位于索引 (5, 12)
# J2 位于索引 (14, 22)

# 3. sub（模式替换）与 split（多分隔符智能切分）
masked = re.sub(r"\d+\.\d+\.\d+\.\d+", "<IP_REDACTED>", "connect 192.168.1.25:9090")
print(masked)  # connect <IP_REDACTED>:9090

messy_csv = "hip, knee;  ankle   wrist"
print(re.split(r"[,;\s]+", messy_csv))  # ['hip', 'knee', 'ankle', 'wrist']
```

如果你要在循环里对上万行日志重复使用同一个正则表达式，请先在循环外调用 **`PATTERN = re.compile(r"...")`** 将模式预编译为正则对象，随后直接调用 `PATTERN.fullmatch(line)`——既省去重复解析模式字符串的开销，又能把复杂正则定义成名字清晰的模块级常量。

### 4.5 认知边界：什么时候绝不该用正则表达式？

在计算机科学的形式语言理论（乔姆斯基谱系）中，标准正则表达式等价于**有限状态自动机（Finite Automaton）**——它没有无限深度的记忆栈，因此**天生无法可靠解析任意深度嵌套的结构**！

请守住三条工程底线：

- **绝不用正则解析完整的机器人 URDF / XML / HTML 或 JSON**：XML 标签允许嵌套、注释、CDATA 和属性换行，用正则硬抠一旦遇到注释掉的 `<joint>` 标签就会彻底算错；请使用专门的语法解析器（如标准库 `xml.etree.ElementTree` 或第 08 章的 `json`）。
- **能用内置字符串方法一步搞定的，不用正则**：判断前缀用 `.startswith()`、按固定字符切分用 `.split(",")`，比调动正则引擎更快也更易读。
- **警惕病态回溯（ReDoS）**：避免写出类似 `r"(a+)+b"` 这样嵌套重复量词的模式，面对超长不匹配文本时会触发指数级回溯卡死 CPU。

---

## 5. Unicode 码点、规范化（`NFC`）与无大小写折叠

### 5.1 码点查询（`ord` / `chr`）与 Unicode 转义

Unicode 标准为全世界十多万个文字和符号分配了全球唯一的整数身份证号，称为**码点（Code Point）**，通常写作 `U+XXXX`（十六进制）。在 Python 中，内置函数 `ord()` 和 `chr()` 负责在单个字符与它的十进制码点之间双向转换，同时支持 `\uXXXX`（4 位十六进制）与 `\UXXXXXXXX`（8 位十六进制，注意大写 `U` 必须写满 8 位！）转义：

```python
print(ord("A"), chr(65))        # 65 A
print(ord("θ"), "\u03b8")       # 952 θ  （机器人学常用希腊字母 theta）
print("\U0001F680", ord("🚀"))  # 🚀 128640 （8 位 Unicode 转义表示 Emoji）
```

### 5.2 肉眼一模一样的两个词，为什么 `==` 却是 `False`？

来看一个在多平台采集数据时极隐蔽的“幽灵 Bug”：macOS 文件系统与某些网页表单倾向于把带重音的拉丁字母拆成“基础字母 + 组合重音符”两个码点存储，而 Linux/Windows 习惯存成单个预组合码点：

```python
import unicodedata

s_composed = "Caf\u00e9"         # 'Café'：单码点 é（共 4 个字符）
s_decomposed = "Cafe\u0301"      # 'Café'：字母 'e' + 组合锐音符（共 5 个字符）

print(s_composed, s_decomposed)          # Café Café —— 屏幕上长得一模一样！
print(len(s_composed), len(s_decomposed))  # 4 5
print(s_composed == s_decomposed)        # False！作字典键时会被当成两个不同的键！

# 用 unicodedata.normalize("NFC", ...) 统一合并为标准预组合形态
norm_1 = unicodedata.normalize("NFC", s_composed)
norm_2 = unicodedata.normalize("NFC", s_decomposed)
print(norm_1 == norm_2, len(norm_2))     # True 4
```

在多源文本进入去重、哈希对比或大模型分词（Tokenizer）流水线前，做一步 **`unicodedata.normalize("NFC", text)`** 是极佳的防御习惯。（注：标准库还提供带兼容折叠的 `NFKC`，它会把全角字母 `"Ａ"` 折成半角 `"A"`、把平方号 `"²"` 折成普通数字 `"2"`——适合模糊搜索，但可能改变数学公式或密码的原始语义，切勿盲目在保真场景滥用。）

### 5.3 `.casefold()`：比 `.lower()` 更彻底的跨语言大小写归一化

做不区分大小写的关键词匹配或词频统计时，优先用 `.casefold()` 代替 `.lower()`（例如德语字符 `"ß".lower()` 仍是 `"ß"`，而 `"ß".casefold()` 能正确展开为等价的 `"ss"`）：

```python
import re
import unicodedata
from collections import Counter


def count_tokens(raw_text: str) -> Counter[str]:
    """执行 NFC 规范化、casefold 大小写折叠并统计单词词频。"""
    normalized = unicodedata.normalize("NFC", raw_text).casefold()
    words = re.findall(r"\w+", normalized)
    return Counter(words)


print(count_tokens("IMU_Ready imu_ready Cafe\u0301 Café"))
# 输出: Counter({'imu_ready': 2, 'café': 2})
```

---

## 6. 最小综合演练：机器人控制器日志解析与实时延迟诊断

现在，我们把本章学到的**跨平台换行切分 `splitlines()`、Unicode `NFC` 规范化、预编译命名捕获组正则 `re.compile`、容器聚合 `Counter` 以及 `f-string` 对齐报表**串联起来，构建一条零外部依赖的**机器人实时控制日志诊断流水线**！

假设机器人在 `500 Hz`（控制周期预算 `2.00 ms`）下运行，内存缓冲区收到了一批混有串口 `\r\n`、空行、注释行与偶发超时故障码的原始字节流日志，我们要自动提取有效记录、找出超时节点并生成工整的巡检报告：

```python
import re
import unicodedata
from collections import Counter

# 预编译结构化日志正则：提取时间戳、日志级别、节点名、控制延迟(ms)及可选十六进制错误码
LOG_PATTERN = re.compile(
    r"^\[(?P<ts>\d+\.\d+)\]\s+"
    r"(?P<level>INFO|WARN|ERROR)\s+"
    r"node=(?P<node>[a-zA-Z0-9_]+)\s+"
    r"latency=(?P<latency>\d+(?:\.\d+)?)ms"
    r"(?:\s+err=(?P<err>0x[0-9A-Fa-f]+))?$"
)

RAW_SERIAL_STREAM = (
    b"# --- Unitree Legged Controller Telemetry ---\r\n"
    b"[102.002] INFO  node=state_est latency=0.45ms\r\n"
    b"[102.004] INFO  node=wbc_ctrl  latency=1.32ms\n"
    b"\r\n"
    b"[102.006] WARN  node=wbc_ctrl  latency=2.68ms err=0x04\r\n"
    b"[102.008] ERROR node=can_bus   latency=3.95ms err=0x1A\r\n"
    b"[102.010] INFO  node=state_est latency=0.51ms\n"
)


def analyze_controller_logs(raw_bytes: bytes, budget_ms: float = 2.0) -> str:
    """解码并解析控制器字节流日志，汇总级别分布、延迟峰值与超时告警。"""
    # 1. 边界安全解码 + Unicode NFC 规范化
    text = unicodedata.normalize("NFC", raw_bytes.decode("utf-8", errors="replace"))

    level_counts: Counter[str] = Counter()
    latencies: list[float] = []
    overrun_alerts: list[str] = []

    # 2. 跨平台切行，跳过空行与 # 注释行，用命名捕获组精准提取字段
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue

        match = LOG_PATTERN.fullmatch(line)
        if match is None:
            continue

        info = match.groupdict()
        level = info["level"]
        node = info["node"]
        lat_ms = float(info["latency"])
        err_code = info["err"] or "NONE"

        level_counts[level] += 1
        latencies.append(lat_ms)

        if lat_ms > budget_ms:
            overrun_alerts.append(
                f"  - t={info['ts']}s | {node:<10} | {lat_ms:6.2f} ms | err={err_code}"
            )

    avg_ms = sum(latencies) / len(latencies) if latencies else 0.0
    max_ms = max(latencies) if latencies else 0.0

    # 3. 用列表收集报表行并一次性 "\n".join 输出
    report_lines = [
        f"=== 实时控制巡检报告 (样本={len(latencies)} 帧, 预算={budget_ms:.2f} ms) ===",
        f"级别统计 : INFO={level_counts['INFO']}, WARN={level_counts['WARN']}, ERROR={level_counts['ERROR']}",
        f"控制延迟 : 平均={avg_ms:.2f} ms | 峰值={max_ms:.2f} ms",
        f"超时帧数 : {len(overrun_alerts)} 帧",
    ]
    report_lines.extend(overrun_alerts)
    return "\n".join(report_lines)


print(analyze_controller_logs(RAW_SERIAL_STREAM))
```

运行结果清晰直观：

```text
=== 实时控制巡检报告 (样本=5 帧, 预算=2.00 ms) ===
级别统计 : INFO=3, WARN=1, ERROR=1
控制延迟 : 平均=1.78 ms | 峰值=3.95 ms
超时帧数 : 2 帧
  - t=102.006s | wbc_ctrl   |   2.68 ms | err=0x04
  - t=102.008s | can_bus    |   3.95 ms | err=0x1A
```

---

## 7. 具身连接点：从本章通往机器人技术栈

- **内存编解码 → 磁盘日志、JSON 配置与二进制协议包**：本章聚焦内存中的 `str` 与 `bytes` 转换；在 [08 · 文件、目录、CSV、JSON 与二进制](./08-File-Handling.md) 中，你将学会显式指定 `encoding="utf-8"` 读写磁盘文件，并用 `struct` 模块直接解包激光雷达紧凑二进制点云。
- **切忌用正则硬抠 XML → 机器人 URDF / MJCF 模型树解析**：机械臂连杆与关节拓扑保存在 XML 格式的描述文件中，详见具身核心课 [URDF / Xacro / MJCF 动力学建模与惯量标定](../embodied-core/04-Rigid-Body-Dynamics-and-URDF-MJCF.md)。
- **`%` 延迟日志与运行诊断 → 工程级结构化日志与监控**：在 [17 · 自动化、CLI、日志、配置与部署](./17-DevOps.md) 与 [ROS2 DDS 实时通信、`ros2_control` 与 TF2 坐标树](../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 中，你将把日志提取升级为全链路节点可观测性系统。
- **UTF-8 字节流与 Unicode `NFC` 规范化 → 大模型分词器（BPE Tokenizer）**：视觉-语言-动作大模型（VLA）理解人类自然语言指令的第一步，正是将规范化后的 UTF-8 字节切分为词元（Token），详见 [02｜文本、Tokenizer 与 Embedding](../llm-foundations/02-文本-Tokenizer与Embedding.md)。

---

## 8. 常见误区

- **混淆 `str` 与 `bytes` 或不统一编码就强行解码**：牢记“I/O 边界尽早 `.decode('utf-8')`，程序内部纯用 `str`，写出外部前再 `.encode('utf-8')`”。
- **为了省事对脏数据使用 `errors="ignore"`**：静默丢弃字节会掩盖硬件通信故障并篡改原始数据，排查与展示应优先用 `errors="replace"`。
- **在长循环中反复用 `+=` 拼接大量字符串片段**：容易触发平方级拷贝开销，标准手法是先收集进 `list` 再调用 `"".join(parts)`。
- **把 `strip("prefix_")` 当作删前缀工具**：`strip(chars)` 按字符集合无序剥离首尾，精确删词缀务必使用 `.removeprefix()` 与 `.removesuffix()`。
- **写正则漏加原始字符串前缀 `r` 或误把 `re.match` 当整串校验**：漏写 `r` 会导致反斜杠被提前转义；`re.match` 只检查开头而不拦尾部多余字符，整串格式校验一律用 `re.fullmatch`。
- **企图用正则表达式解析完整 XML / URDF / HTML**：正则无法处理任意层级嵌套与注释，结构化标记语言必须交给专用解析器。

---

## 小结

- `str` 是面向语义的不可变 Unicode 码点序列，`bytes` 是 `0~255` 的原始字节序列；乱码源于编解码规则错配，硬件协议校验应在 `bytes` 层完成后再解码为 `str`。
- 批量拼接字符串坚持“列表收集 + `"".join()`”的 `O(n)` 模式；善用 `partition`、`splitlines` 与 `removeprefix`/`removesuffix` 消除边界隐患。
- 日常插值与对齐排版首选 `f-string` 格式迷你语言，高频 `logging` 调用保留 `%` 参数化延迟求值，受限外部占位模板可选 `string.Template`。
- 正则表达式一律写成 `r"..."`，优先采用 `re.compile` + 命名捕获组 `(?P<name>...)` + `re.fullmatch`/`re.finditer` 提取字段，并在多源文本比对前配合 `unicodedata.normalize("NFC", ...)` 与 `.casefold()` 消除同形异码差异。

---

## 练习与参考答案

1. **为什么 `len("🚀")` 的结果是 `1`，而 `len("🚀".encode("utf-8"))` 的结果却是 `4`？如果执行 `b"ok"[0]` 会返回 `"o"` 还是 `111`？**
   - **参考答案**：`str` 按抽象 Unicode 码点计长，`"🚀"` 是单个码点（`U+1F680`）故长度为 `1`；编码为 UTF-8 后该码点需要 4 个字节表示，故 `bytes` 长度为 `4`。对 `bytes` 取单个索引返回的是 `0~255` 的整数，因此 `b"ok"[0]` 返回 `'o'` 对应的 ASCII 整数 `111`。
2. **想要把文件名 `"joint_vel.log"` 末尾的 `".log"` 去掉，为什么不能写 `"joint_vel.log".rstrip(".log")`？正确的写法是什么？**
   - **参考答案**：`rstrip(".log")` 会把末尾所有属于字符集合 `{'.', 'l', 'o', 'g'}` 的字符统统删掉，连 `"joint_vel"` 末尾的 `'l'` 也会被误删（变成 `"joint_ve"`）！正确写法是使用 `"joint_vel.log".removesuffix(".log")`。
3. **验证输入字符串是否严格由“两个大写字母 + 连字符 + 三个数字”（如 `" J1-005"` 或 `"AB-1234"` 均算非法，只有 `"AB-123"` 合法）组成，应该用 `re.match` 还是 `re.fullmatch`？请写出对应的原始字符串正则。**
   - **参考答案**：必须使用 `re.fullmatch`（若用 `re.match(r"[A-Z]{2}-\d{3}", "AB-1234")`，它只匹配前 6 个字符就会判定成功，漏放末尾多余的 `"4"`）。对应正则为 `r"[A-Z]{2}-\d{3}"`。
4. **为什么视觉上完全相同的两个字符串 `"Caf\u00e9"` 与 `"Cafe\u0301"` 用 `==` 比较会返回 `False`？在进入词频统计或字典查找前应如何标准化？**
   - **参考答案**：前者是单码点预组合字符 `é`，后者是字母 `e` 加组合锐音符两个码点，`str` 按码点序列逐一比较因此不等。在比对前应调用 `unicodedata.normalize("NFC", text)` 将等价组合统一合并为标准形态（若忽略大小写可继续链式调用 `.casefold()`）。

---

## 参考与来源

- [Python 官方指南 — Unicode HOWTO](https://docs.python.org/3/howto/unicode.html)
- [Python 官方标准库 — 文本序列类型 `str` 与格式规范迷你语言](https://docs.python.org/3/library/stdtypes.html#text-sequence-type-str)
- [Python 官方指南 — 正则表达式 HOWTO](https://docs.python.org/3/howto/regex.html)
- [Python 官方标准库 — `re` 正则表达式操作](https://docs.python.org/3/library/re.html)
- [Python 官方标准库 — `unicodedata` Unicode 数据库](https://docs.python.org/3/library/unicodedata.html)
