# 08 · Shell 脚本、自动化与终端效率

> **学习目标**：从零掌握编写生产级安全 Bash 脚本的核心工程规范，透彻理解 `#!/usr/bin/env bash`、`set -Eeuo pipefail` 严格模式及其边界、双引号防分词裂变（`"$path"`）、数组安全传参、`IFS= read -r` 逐行读取、`mktemp` 与 `trap cleanup EXIT INT TERM` 子进程生命周期守护，并掌握幂等性、`flock` 并发锁、原子发布及终端效率工具链。

> **前置建议**：建议先学习本专题前序章节[命令行、文件、文本与正则](./02-命令行-文件-文本-正则.md)与[进程、systemd 与任务调度](./04-进程-systemd-任务调度.md)；若已阅读[Python 基础、环境与具身运行模型](../../python-core/01-Fundamentals.md)，对比两种语言的传参模型效果更佳。

---

## 1. Shell 脚本的工程定位与“先展开、后传参”心智模型

### 1.1 什么时候写 Shell，什么时候果断切回 Python？

在具身智能与 Linux 工程栈中，Shell 脚本扮演的是**“系统胶水与进程总调度员”**：

- **最适合 Shell 的主战场**：开机硬件预检（检查网卡、串口、GPU 驱动是否就绪）、串联多个现成命令行工具、拉起与守护仿真器/ROS 2 节点组、CI/CD 构建打包与轻量文件归档。
- **应当立即移交 Python / C++ / Go 的边界**：一旦脚本里开始出现浮点数运算、多层嵌套字典/JSON 状态维护、超过 150 行的复杂分支恢复逻辑，或者需要严格单元测试，请果断改用 Python（调用 `subprocess.run([...], check=True)`）。硬拿几百行 `sed`/`awk` 拼凑复杂业务，只会写出全实验室无人敢改的天书。

| 工程评估维度 | Bash 脚本舒适区 | 建议切回 Python / C++ 的越界信号 |
| :--- | :--- | :--- |
| **核心操作对象** | 进程启停、文件目录挂载、管道流重定向、退出码编排 | 浮点数计算、多维张量、嵌套 JSON/YAML 结构、网络协议解析 |
| **数据结构需求** | 简单字符串与一维参数数组 | 字典嵌套、集合去重运算、自定义类与状态机 |
| **错误处理粒度** | 任一环节失败即整体清理熔断退出 | 需要按异常类型精细分级捕获、局部重试与断点续跑 |
| **代码规模与测试** | 约 `20`–`120` 行的清晰线性流程 | 超过 `150` 行或需要 `pytest` 自动化单元测试覆盖 |

### 1.2 认知脚手架：看懂 Shell 的“文本展开 → 拆槽传参”两步曲

为什么刚学过 Python 的同学写 Shell 脚本时总是频繁踩坑？因为在 Python 里写 `shutil.copy(src, dst)`，无论变量 `src` 里包含多少空格或星号 `*`，它都会原封不动地作为第 1 个对象传进去；**而 Shell 在调用任何外部程序前，会先把整行命令做一轮纯文本展开，再按空白字符切碎塞进 `argv[]` 参数槽里！**

看下面这张参数槽对比图，假设变量存着带空格的路径 `log_dir="run 01"`：

```text
  【危险写法：不加双引号】 rm -rf $log_dir
    第 1 步（变量文本替换） ---> rm -rf run 01
    第 2 步（按空格分词拆槽）---> argv[0]="rm", argv[1]="-rf", argv[2]="run", argv[3]="01"
    后果：试图删除当前目录下根本无关的 "run" 和 "01" 两个目录！

  【致命灾难：变量拼错为空】 rm -rf $typo_dir/*
    第 1 步（未定义变量变空串）-> rm -rf /*
    后果：若未开启严格模式且拥有高权限，直接指向系统根目录！

  【安全写法：双引号 + 非空断言】 rm -rf "${log_dir:?}/"*
    第 1 步（断言非空并锁死边界）-> 若 log_dir 为空或未定义，当场报错退出，绝不执行 rm！
    第 2 步（保住空格完整槽位）  -> argv[0]="rm", argv[1]="-rf", argv[2]="run 01/..."
```

牢记这张图：**在 Shell 里，未加引号的变量不是一个盒装对象，而是一把撒向命令行的散沙**。接下来我们一层层装上安全护栏。

---

## 2. 脚本起手式：`#!/usr/bin/env bash` 与救命护栏 `set -euo pipefail`

### 2.1 Shebang（`#!`）的内核装载原理与两个常见暗礁

每一份可执行 Bash 脚本的第 1 行第 1 列，都应当顶格写下 **Shebang** 声明：

```bash
#!/usr/bin/env bash
```

当你在终端执行 `./bringup.sh` 时，Linux 内核的 `execve()` 系统调用读到文件开头两个字节 `#!`（十六进制 `0x23 0x21`），就会明白这不是二进制机器码，而是调用后面的解释器来运行该文件。为什么推荐 `#!/usr/bin/env bash` 而非写死 `#!/bin/sh`？

1. **`sh` 不等于 `bash`**：在 Ubuntu / Debian（机器人的主力系统）中，`/bin/sh` 默认软链接到轻量级的 `dash`。如果你脚本里用了数组、`[[ ... ]]` 或 `pipefail` 等 Bash 专属特性，用 `/bin/sh` 运行会直接报语法错误。
2. **跨平台查找灵活性**：`/usr/bin/env bash` 会在环境变量 `$PATH` 中寻找优先匹配的 `bash`（例如 macOS 用户通过 Homebrew 安装的新版 Bash 位于 `/opt/homebrew/bin/bash`，而非系统老旧的 `/bin/bash`）。若在高度受控的系统级守护服务中追求绝对确定路径，再固定为 `#!/bin/bash`。
3. **警惕 Windows 回车符暗礁**：若在 Windows 编辑器保存成了 `CRLF`（`\r\n`）换行再传上机器人，内核会把行尾的 `\r` 当成解释器名字的一部分，报出令人一头雾水的 `env: ‘bash\r’: No such file or directory`——用 `sed -i 's/\r$//' script.sh` 或编辑器切换为 `LF` 即可秒解。

### 2.2 救命四字真言：`set -Eeuo pipefail`

令人震惊的默认事实是：**默认情况下，Bash 脚本就算中间某一行命令彻底报错崩溃，它也会装作无事发生，继续往下执行剩余的每一行！** 想象一下：脚本第 1 行 `cd /mnt/nvme/old_bags` 因为固态盘没挂载而失败了，脚本没有停，紧接着执行第 2 行 `rm -rf ./*`——你当前所在的源码工作区瞬间灰飞烟灭！

因此，在 Shebang 正下方第 2 行，请养成肌肉记忆写下严格模式护栏：

```bash
#!/usr/bin/env bash
set -Eeuo pipefail
```

四个开关各自守住一道防线：

| 选项开关 | 等价全称 | 拦截什么致命事故？ |
| :--- | :--- | :--- |
| **`-e`** | `set -o errexit` | 只要任意一条普通命令返回非 `0` 失败退出码，**立刻中止整个脚本**，绝不带着错误状态往下裸奔 |
| **`-u`** | `set -o nounset` | 一旦引用了未定义或拼错名字的变量（如把 `$bag_dir` 敲成 `$bag_dri`），**立刻报错退出**而非静默替换为空字符串 |
| **`-o pipefail`** | 管道失败传播 | 默认管道 `cmd1 \| cmd2 \| tee run.log` 只看最后一级 `tee` 的退出码（永远是 `0`）；开启后**只要管道中任一环节非零退出，整条管道即判为失败** |
| **`-E`** | `set -o errtrace` | 让后文设置的 `ERR` 信号捕获钩子能够穿透进入自定义函数与子 shell 内部，不留监控死角 |

### 2.3 零盲区进阶：看清 `set -e` 的三个特殊边界

开启 `set -Eeuo pipefail` 绝不意味着高枕无忧，初学者必须认清它的三条脾气，否则脚本会“莫名其妙提前退场”：

1. **算术自增归零陷阱**：在 Bash 中，`(( ... ))` 算术块若计算结果数值为 `0`，其命令退出码会被设为 `1`（代表逻辑假）！如果 `count=0`，紧接着写 `((count++))`，后置自增表达式求值结果仍是 `0`，会当场触发 `set -e` 把脚本杀掉！**安全写法是统一用赋值展开 `count=$((count + 1))`（或前置自增 `((++count))`）**。
2. **“正常未命中”也会返回非零码**：像 `grep "ERROR" app.log` 在日志完全健康（一行都没匹配到）时，会按约定返回退出码 `1`。若你期望“没搜到也是正常情况”，应显式放在 `if grep -q "ERROR" app.log; then ... fi` 条件中，或写成 `grep "ERROR" app.log || true`。
3. **条件上下文自动豁免 `-e`**：凡是出现在 `if`、`while` 条件位置，或 `&&`、`||` 左边的命令（甚至包裹了它的整个函数！），内部 `-e` 会暂时失效——因此核心校验逻辑仍应做显式判断并输出清晰日志。

---

## 3. 变量、引号法则、参数与数组安全边界

### 3.1 变量赋值、三种引号状态与防御性展开

Bash 变量赋值有一个铁律：**等号 `=` 左右两侧绝对不能敲空格！** 如果写成 `robot = "go2"`，Shell 会以为你要运行一个名叫 `robot` 的程序，并把 `"="` 和 `"go2"` 当参数传给它。

在读取变量时，单引号、双引号与裸写有着本质区别：

| 引用形态 | 语法示例 | 是否展开 `$var` 与 `$(...)` | 是否触发空格拆词与 `*` 通配展开 | 典型工程用途 |
| :--- | :--- | :--- | :--- | :--- |
| **单引号** | `'$robot *'` | 否（绝对字面量保险箱） | 否 | 传给 `awk`、`sed` 或正则引擎的字面规则文本 |
| **双引号** | `"$robot *"` | **是**（替换为真实值） | **否（完美保住空格与星号字面量）** | **99% 变量与路径引用的默认标准态！** |
| **不加引号** | `$robot *` | 是 | **是（极易炸裂成多个意外参数！）** | 几乎禁止用于路径变量；仅在明确期望通配匹配 `*.mcap` 时使用字面通配符 |

```bash
robot="go2_pro"
bag_path="/mnt/nvme/robot logs/run_01.mcap"

printf '%s\n' '$robot'              # 输出字面量: $robot
printf '%s\n' "$robot"              # 输出变量值: go2_pro
printf '%s\n' "${bag_path##*/}"     # 纯内置剥离目录前缀（免调 basename）: run_01.mcap
printf '%s\n' "${bag_path%.mcap}"   # 纯内置剥离扩展名后缀: /mnt/nvme/robot logs/run_01
```

善用 Bash 内置的**防御性参数展开语法**，能让脚本在 `-u` 严格模式下既优雅又防呆：

- **提供安全默认值 `${var:-default}`**：当 `var` 未定义或为空串时使用默认值，例如 `domain_id="${ROS_DOMAIN_ID:-42}"`。
- **空值熔断报警 `${var:?error_msg}`**：在做删除或覆盖动作前强制校验非空，例如 `rm -rf "${target_dir:?错误：target_dir 不能为空}/"*`。
- **内置路径裁剪 `${path##*/}` 与 `${path%/*}`**：无需频繁拉起外部子进程 `basename` 或 `dirname`，在循环处理上万个传感器帧文件时速度可快上百倍。
- **命令替换与整数算术**：捕获子命令输出一律使用现代语法 `now=$(date +%Y%m%d_%H%M%S)`（支持清晰嵌套，彻底淘汰易与单引号混淆的反引号 `...`）；整数计数使用 `step=$((step + 1))`。

### 3.2 位置参数表与 Bash 数组：彻底告别 `eval` 拼接

向脚本或函数传递命令行参数时，Bash 通过一组特殊内置变量接收它们：

| 特殊变量 | 精确含义 | 实战使用铁律 |
| :--- | :--- | :--- |
| `$0` | 当前执行的脚本路径名 | 常用于打印帮助信息：`Usage: $0 <bag_path>` |
| `$1` .. `$9`, `${10}` | 第 1 个至第 N 个位置参数 | 第 10 个及以上参数必须加花括号 `${10}`，否则会被解析成 `$1` 拼字符 `0` |
| `$#` | 传入的位置参数总个数 | 用于开篇校验参数数量：`[[ $# -ge 1 ]]` |
| `"$@"` | 全部参数，**各自独立保留原本边界** | 遍历或透传参数给下游程序时，**100% 永远写带双引号的 `"$@"`**（等价于 `"$1" "$2" ...`） |
| `"$*"` | 全部参数合并为**单一字符串** | 仅用于拼接一条日志文本打印，切勿用于向下游程序转发参数 |
| `$?` | 上一条前台命令的退出状态码 | `0` 表示成功，`1`–`255` 表示各类错误或信号终止 |
| `$$` / `$!` | 当前 Shell 自身 PID / **最近一个后台子进程 PID** | 刚执行 `sim_server &` 后立刻用 `sim_pid=$!` 记下子进程号，供后续精准关停！ |

当你需要动态拼装一串包含空格或可选开关的复杂启动命令时，新手常把所有参数塞进一个普通字符串再调 `eval "$cmd"`——这不仅会在空格处炸裂，更是严重的代码注入漏洞！**唯一正解是使用 Bash 数组（Array）**：

```bash
# 用圆括号定义数组，每个元素严格独立
ros_args=(--ros-args -p "robot_desc:=go2 室内版" -p "control_hz:=500")
if [[ "${ENABLE_SIM_TIME:-0}" == "1" ]]; then
    ros_args+=(-p "use_sim_time:=true")
fi

# 用 "${数组名[@]}" 展开：完美保留 "go2 室内版" 中间的空格作为一个独立参数！
ros2 run locomotion controller "${ros_args[@]}"
```

---

## 4. 条件测试、流控与安全逐行读取

### 4.1 优先使用 `[[ ... ]]` 双中括号与文件测试算子

在 Bash 脚本中，请始终使用关键字 **`[[ ... ]]`** 代替古老的 POSIX 单中括号 `[ ... ]`：双中括号是语法级结构，内部变量即使忘了双引号也不会发生分词或通配符爆炸，且原生支持 `&&`、`||` 与正则匹配 `=~`。

机器人预检脚本最常用的文件与设备测试算子如下：

- `[[ -e "$dev" ]]`：路径存在（无论是普通文件、目录还是 `/dev/ttyUSB0` 硬件设备节点）；
- `[[ -f "$cfg" ]]` / `[[ -d "$dir" ]]`：存在且是普通文件 / 目录；
- `[[ -L "/dev/imu_usb" ]]`：存在且是符号链接（常用于核验 `udev` 固定硬件别名规则是否生效）；
- `[[ -s "$bag" ]]`：文件存在且**字节大小大于 `0`**（排查是否录出了 0 字节损坏空包！）；
- **区分字符串与整数比较符**：字符串判等用 `==` / `!=`、判空用 `-z "$s"`、非空用 `-n "$s"`；而**整数比大小在 `[[ ... ]]` 中必须用 `-eq`、`-ne`、`-lt`、`-le`、`-gt`、`-ge`**（千万别在 `[[ ... ]]` 里拿 `>` 比两个数字，`[[ 9 > 10 ]]` 按字典序比较竟是真！）。

多分支命令路由（如 `bringup`、`calibrate`、`stop`）与短选项解析（如 `-r <rate> -d`）是机载启动脚本的标配。与其手写脆弱的 `if-elif` 和 `shift` 计数，不如直接套用内置 **`getopts` + `case ... esac`** 黄金组合：

```bash
rate_hz=500
dry_run=0

# "r:dh" 中字母后的冒号 ":" 表示 -r 后面必须紧跟一个参数值（存入内置变量 OPTARG）
while getopts "r:dh" opt; do
    case "$opt" in
        r) rate_hz="$OPTARG" ;;
        d) dry_run=1 ;;
        h) printf '用法: %s [-r 频率] [-d] <start|stop>\n' "$0"; exit 0 ;;
        *) printf '未知选项，请加 -h 查看帮助\n' >&2; exit 2 ;;
    esac
done
shift $((OPTIND - 1))   # 剥离已解析的短选项，使 $1 精准指向剩余的子命令

action="${1:-}"
case "$action" in
    start) printf '启动控制环: %s Hz (dry_run=%d)\n' "$rate_hz" "$dry_run" ;;
    stop)  printf '下发零力矩保护并停机\n' ;;
    *)     printf '错误: 必须指定 start 或 stop 子命令\n' >&2; exit 2 ;;
esac
```

### 4.2 安全逐行读文件与“管道子 Shell 失忆症”

读取配置文件或传感器清单时，切勿写 `for line in $(cat list.txt)`（遇到空格立刻断成多行！）。标准工业级逐行读取模板如下：

```bash
count=0
while IFS= read -r line || [[ -n "$line" ]]; do
    count=$((count + 1))
    printf '第 %d 行: %s\n' "$count" "$line"
done < "$input_file"
```

这短短一行凝聚了三处防坑智慧：

1. **`IFS=`（临时清空分隔符）**：防止每行首尾有意义的缩进空格被 `read` 自动削掉；
2. **`-r`（Raw 原始模式）**：防止文本里的反斜杠 `\` 被当作转义符吞掉；
3. **`|| [[ -n "$line" ]]`**：当文件最后一行末尾没敲换行符 `\n` 时，`read` 读完内容会返回非零退出码——加上这半句兜底，最后一行数据绝不会静默丢失（这也是为什么 `wc -l` 只数 `\n` 个数会漏算无换行末行）。
4. **用重定向 `< "$input_file"` 而非 `cat "$input_file" | while ...`**：管道符 `|` 右侧的 `while` 循环默认运行在独立的**子 Shell（Subshell）**中，循环里算出的 `count` 一出循环就会彻底归零（子进程无法反向修改父进程内存）！同理，批量遍历含空格的文件名时，应禁止 `for f in $(find ...)`，改用 NUL 字节分隔：`while IFS= read -r -d '' f; do ...; done < <(find . -name '*.mcap' -print0)`。

---

## 5. 函数、`mktemp` 与 `trap cleanup`：给具身仿真装上“自动刹停闸”

### 5.1 函数局部作用域（`local`）、日志流分离与 Here-Doc

编写函数时有两个必守习惯：第一，函数内所有临时变量一律加 **`local`** 声明（否则 Bash 默认把函数内赋值的变量全变成全局变量，极易污染外层同名状态！）；第二，所有人类可读的提示日志一律重定向写入**标准错误 `>&2`**，把干净的标准输出 `stdout` 留给真正的返回值或下游管道：

```bash
log_info() {
    local msg="$*"
    printf '[%s] [INFO] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$msg" >&2
}
```

如果需要在初始化脚本中生成一段 `udev` 串口绑定规则、`systemd` 单元或 YAML 配置，务必使用给分界符加上单引号的 **Here-Document（`<<'EOF'`）**——单引号能锁死内部所有的 `$` 与 `%` 符号，防止模板文本被当前 Shell 提前误替换：

```bash
# 为电机串口生成固定别名 /dev/motor_right，避免重启后 ttyUSB0 与 ttyUSB1 互换错乱
sudo tee /etc/udev/rules.d/99-robot-serial.rules >/dev/null <<'EOF'
SUBSYSTEM=="tty", ATTRS{idVendor}=="10c4", ATTRS{serial}=="ARM_R_01", SYMLINK+="motor_right", MODE="0660", GROUP="dialout"
EOF
```

当脚本同时调用编译构建工具（会产生海量杂乱屏幕输出），你又想单独输出一份纯净的验收摘要时，可以开启**自定义文件描述符（如 `3` 号通道）**把审计流与普通输出物理隔离：

```bash
exec 3>"$report_path"                    # 打开 3 号描述符指向独立报告文件
printf 'hardware_check=PASS\n' >&3       # 仅将结构化结论精准送入 3 号通道
exec 3>&-                                # 写完显式关闭 3 号描述符
```

### 5.2 具身深潜：`trap cleanup EXIT INT TERM` 终结孤儿仿真器与显存泄漏

来看看机器人实验室里极其痛心的一幕：同学写了一个一键评估脚本 `eval_policy.sh`，在后台拉起了无头 Isaac Sim / MuJoCo 仿真服务（占用 18 GB 显存）和 `ros2 bag record` 录包进程，接着在前台跑 Python 策略测试。跑了一半发现参数不对，同学随手按下 `Ctrl+C` 中断了脚本，改完参数又跑了一次、两次……第三次直接报 `CUDA out of memory`！打开 `nvidia-smi` 一看，前两次被按掉的脚本留下的**孤儿仿真器子进程**全还活生生霸占着显存，而且之前录到一半的 ROS 2 Bag 因为没收到优雅退出信号，尾部索引 `metadata.yaml` 根本没写入，整包数据全部损坏！

解决办法就是为脚本装上类似高铁司机的**“失能安全闸（Dead-Man's Switch）”——`trap` 信号捕获钩子**，再配合 `mktemp -d` 创建无冲突随机临时目录：

```text
   正常跑完最后一行 ──┐
   触发 set -e 报错 ──┼──> 统一汇聚触发 EXIT / INT / TERM 钩子 ──> cleanup() 函数：
   用户按下 Ctrl+C  ──┤                                           1. 向后台仿真器与录包 PID 发送 SIGTERM
   外部服务发 kill  ──┘                                           2. wait 等待子进程刷盘落袋退出
                                                                  3. 安全擦除 mktemp 临时锁与缓存目录
```

注意在同时挂载 `EXIT`、`INT`（`Ctrl+C`）与 `TERM`（`kill` 默认信号）时，收到 `INT` 处理完退出时还会再触发一次 `EXIT`——因此专业的 `cleanup()` 函数内部都会设一个 `cleaned_up=1` 防重入布尔锁，确保子进程只被优雅关停一次！

在真实机器人联调脚本中，设计这套清理链还需遵循三项黄金细节：

1. **绝不手写固定临时路径 `/tmp/robot_tmp`**：多用户或双开实验时固定名字会相互覆盖甚至遭遇符号链接劫持攻击；一律调用 `work_dir=$(mktemp -d)` 由系统原子创建权限为 `0700` 的唯一随机目录。
2. **按硬件与数据安全逆序停机**：先向 `ros2 bag record` 发送 `kill -INT "$bag_pid"`（ROS 2 录包节点专门监听 `SIGINT` 完成尾部 `metadata.yaml` 索引封口），再向电机桥接节点与物理仿真器发送 `kill -TERM "$sim_pid"` 触发零力矩卸力与显存释放。
3. **带超时的渐进式兜底**：发出优雅信号后轮询 `kill -0 "$pid"` 最多等待数秒（给足刷盘时间），只有真遇上底层驱动死锁超时未退出的顽固进程，最后才补发 `kill -KILL` 强行兜底：

```bash
stop_child_gracefully() {
    local pid="$1"
    local sig="${2:-TERM}"
    local waited=0

    if [[ -z "$pid" ]] || ! kill -0 "$pid" 2>/dev/null; then
        return 0
    fi
    kill "-$sig" "$pid" 2>/dev/null || true
    while kill -0 "$pid" 2>/dev/null && [[ "$waited" -lt 30 ]]; do
        sleep 0.1
        waited=$((waited + 1))
    done
    if kill -0 "$pid" 2>/dev/null; then
        kill -KILL "$pid" 2>/dev/null || true
    fi
}
```

---

## 6. 幂等性、并发锁、原子发布、调试规范与终端效率

### 6.1 幂等性（Idempotency）、`flock` 并发锁与有界退避重试

一套可靠的机载初始化或定时任务脚本必须具备**幂等性**：**运行 1 次与重复运行 10 次，系统最终收敛到完全一致的目标状态，既不会中途报错，也不会堆积重复配置**：

- 创建目录统一用 `mkdir -p "$dir"`；更新软链接统一用 `ln -sfn "$target" "$link"`；
- 向配置文件追加条目时先判重：`grep -qxF "$rule_line" "$conf" || printf '%s\n' "$rule_line" >> "$conf"`；
- **排他锁防任务叠罗汉（`flock`）**：若 `cron` 定时任务每 5 分钟同步一次机载日志，遇到弱网一次传了 8 分钟，第 2 轮任务无锁盲起就会写坏同一批文件。在 Linux 主机上使用 `flock -n /run/lock/bag_sync.lock ./sync_bags.sh`（`-n` 非阻塞模式，锁已被占则本轮安静跳过，注意确保锁所在本机目录存在且权限受控）。

此外，机器狗冷启动时以太网激光雷达往往需要几秒钟才能完成自检响应，切忌写死无限 `while true` 死循环把系统拖死，应封装**限定次数与指数退避（Exponential Backoff）的重试函数**：

```bash
wait_for_sensor() {
    local host="$1"
    local max_attempts=4
    local delay_sec=1
    local attempt=1

    while [[ "$attempt" -le "$max_attempts" ]]; do
        if ping -c 1 -W 1 "$host" >/dev/null 2>&1; then
            printf '[READY] 传感器 %s 已在线 (第 %d 次探测)\n' "$host" "$attempt" >&2
            return 0
        fi
        printf '[WAIT] 第 %d/%d 次探测未响应，等待 %d 秒重试...\n' "$attempt" "$max_attempts" "$delay_sec" >&2
        sleep "$delay_sec"
        delay_sec=$((delay_sec * 2))
        attempt=$((attempt + 1))
    done
    printf '[ERROR] 传感器 %s 超时离线，中止启动！\n' "$host" >&2
    return 1
}
```

### 6.2 机载软件包原子软链接发布与零停机回滚

升级机载控制程序或策略模型权重包时，**严禁直接把新压缩包解压覆盖到正在运行的目录里**（一旦解压到一半断电，或者新版动态库缺失，整台机器人瞬间变砖）。工业标准做法是采用 **`releases/` 多版本共存 + `current` 软链接原子切换**结构：

```text
  /opt/robot_controller/
  ├── releases/
  │   ├── 20261110_v1.4.1/      <-- 保留上一版完好镜像，随时 1 秒切回
  │   └── 20261117_v1.4.2/      <-- 1. 先完整解压并做 sha256sum 与自检校验
  └── current -> releases/20261117_v1.4.2   <-- 2. 校验通过后先建临时链接，再 mv -Tf 原子切换指针！
```

`systemd` 守护单元永远只指向固定路径 `/opt/robot_controller/current/bin/control_node`。一旦新版实机表现异常，只需在同目录下创建临时软链接并用 GNU `mv -Tf` 通过 `rename(2)` 系统调用原子替换（注意：直接执行 `ln -sfn` 内部会先删除旧链接再重建，存在极短的 `ENOENT` 空窗，并非严格原子操作）：`ln -sfn releases/20261110_v1.4.1 /opt/robot_controller/current.tmp && mv -Tf /opt/robot_controller/current.tmp /opt/robot_controller/current && sudo systemctl restart robot-control`，三秒内即可无损回滚到稳定版。

### 6.3 管道工具分工边界、密钥卫生与 `ShellCheck` 调试工作流

组合命令行管道应遵循“先用最简命令看清原貌 → 逐级只读过滤验证 → 最后才接写入或删除动作”的渐进法则，并让合适的工具干合适的事：

| 工具名称 | 核心职责定位 | 何时停止折腾、换下一层工具？ |
| :--- | :--- | :--- |
| **`grep`** | 按行快速筛选或正则匹配关键字 | 需要按列切分计算或解析嵌套结构时 |
| **`sed`** | 单行简单文本模式替换或删除特定行 | 跨多行状态机替换（可读性骤降且 GNU/BSD `-i` 参数不兼容） |
| **`awk`** | 按空白/分隔符切列、数值累加求均值 | 字段内部本身含有逗号、引号或转义符（如复杂 CSV） |
| **`jq` / `yq`** | 精准读写结构化 JSON / YAML 配置与指标 | **绝不用 `grep`/`sed` 硬抠 JSON 字段！** 缩进一换行立刻抓错 |
| **Python 3** | 复杂异常恢复、矩阵统计、HTTP 请求与并发编排 | 超过 100 行胶水逻辑或涉及精密控制安全校验时 |

在安全与代码质量审查上，坚守三条底线：

1. **绝不在命令行参数或追踪日志中暴露秘密**：命令行参数对同机所有用户的 `ps aux` 完全透明；读取交互口令用 `read -r -s -p "Token: " token`，凭证优先走最小权限文件（`chmod 600`）或标准输入。
2. **语法检查与局部追踪**：上线前先跑 `bash -n script.sh`（只检查语法错误，绝不真正执行命令）；需要排查某几行变量展开异常时，只在局部包裹 `set -x` 与 `set +x`（确认该段不含密钥！），而非全局裸开 `-x`。
3. **静态检查门禁 `ShellCheck`**：养成用 `shellcheck script.sh` 自检的习惯，它能像编译器一样秒级标出漏加双引号（`SC2086`）、管道子 Shell 变量失效（`SC2030`）等隐蔽陷阱，再配合 `shfmt` 统一缩进格式。

### 6.4 终端效率肌肉记忆与最小生存工具集

在没有图形界面的远程服务器或机器人串口终端里，练就以下两组指尖本能可让排障效率翻倍：

1. **Readline 行编辑快捷键（Bash / Zsh 通用）**：`Ctrl+R` 反向模糊搜索历史命令；`Ctrl+A` / `Ctrl+E` 瞬间跳到行首/行尾；`Ctrl+W` 删掉光标前一个词；`Ctrl+U` / `Ctrl+K` 剪切至行首/行尾；`Tab` 自动补全路径防止手敲拼错。
2. **Vim 远程救急最小生存集**：打开文件默认处于普通模式，按 `i` 进入插入模式改字，按 `Esc` 退回普通模式；敲 `:wq` 保存退出，敲 `:q!` 放弃一切修改安全脱身；普通模式下敲 `/关键词` 搜索（`n`/`N` 翻上下条），`u` 撤销上一步，`dd` 删整行，`yy` / `p` 复制粘贴整行。

最后谨记**交互态与脚本态严格隔离原则**：个人的 `oh-my-zsh` 主题插件、花哨 `alias`（如 `alias rm='rm -i'`）只服务于你手工敲键盘的交互终端；自动化脚本必须写明确的 `#!/usr/bin/env bash` 与标准命令参数，绝不假设生产机或队友机器上装了个人别名配置。

---

## 7. 综合实战：带子进程自动回收的具身仿真安全启动器

下面是一份完整可运行的标准模板 `safe_sim_runner.sh`。它集成了 **`#!/usr/bin/env bash`、`set -Eeuo pipefail`、数组保边界传参、`mktemp -d` 临时空间、后台仿真子进程 PID 追踪、`trap cleanup EXIT INT TERM` 防重入回收，以及兼容无换行末行的 `IFS= read -r` 遥测解析**：

```bash
#!/usr/bin/env bash
set -Eeuo pipefail

scene_name="${1:-Go2 坡道仿真}"
work_dir=$(mktemp -d)
sim_pid=""
cleaned_up=0

cleanup() {
    local exit_code=$?
    if [[ "$cleaned_up" -eq 1 ]]; then
        return
    fi
    cleaned_up=1

    if [[ -n "$sim_pid" ]] && kill -0 "$sim_pid" 2>/dev/null; then
        kill -TERM "$sim_pid" 2>/dev/null || true
        wait "$sim_pid" 2>/dev/null || true
        printf '[CLEANUP] 已优雅关停后台仿真器子进程\n'
    fi

    rm -rf "${work_dir:?}"
    printf '[CLEANUP] 已安全清理临时工作目录 (退出码=%d)\n' "$exit_code"
}
trap cleanup EXIT INT TERM

# 1. 使用数组保存参数，严守包含空格的场景名边界
sim_args=(--headless --scene "$scene_name" --dt 0.002)
printf '[BOOT] 启动参数共 %d 项: %s\n' "${#sim_args[@]}" "${sim_args[*]}"

# 2. 启动模拟后台物理仿真守护进程（独立重定向标准流防止阻塞管道关闭）
sleep 30 >/dev/null 2>&1 &
sim_pid=$!
printf '[RUN] 后台仿真器已就绪\n'

# 3. 写入遥测日志（末尾故意不带换行符）并安全逐行解析
log_file="$work_dir/telemetry 01.log"
printf 'step=1 reward=0.42\nstep=2 reward=0.85\nstep=3 reward=0.96' > "$log_file"

line_count=0
while IFS= read -r line || [[ -n "$line" ]]; do
    line_count=$((line_count + 1))
done < "$log_file"

printf '[REPORT] 场景 "%s" 共解析遥测记录: %d 条\n' "$scene_name" "$line_count"
```

保存后运行 `bash safe_sim_runner.sh`，不到 1 秒即完成解析并自动回收后台长达 30 秒的模拟进程，精确输出如下：

```text
[BOOT] 启动参数共 5 项: --headless --scene Go2 坡道仿真 --dt 0.002
[RUN] 后台仿真器已就绪
[REPORT] 场景 "Go2 坡道仿真" 共解析遥测记录: 3 条
[CLEANUP] 已优雅关停后台仿真器子进程
[CLEANUP] 已安全清理临时工作目录 (退出码=0)
```

你可以亲自做一个破坏性实验：在脚本中间故意插一行 `false` 模拟训练报错崩溃，你会看到 `set -e` 瞬间熔断，同时 `cleanup` 钩子依然分毫不差地把后台子进程杀干净并擦除临时目录，退出码准确变为 `1`！

---

## 8. 具身连接点：从本章通往机器人技术栈

本章锻造的安全自动化能力，是你驾驭真实机器人软硬件工作流的骨架：

- **从一次性启动脚本 → 远程长周期强化学习训练保活**：当你的启动脚本需要跨 SSH 跑十几个小时的策略训练时，立刻衔接下一章[09 · 远程实验、进程与日志管理](./09-远程实验进程与日志管理.md)，结合 `tmux` 会话保活与结构化实验清单留存。
- **从脚本级 `trap` 守护 → 开机无人值守守护服务**：在真机出厂自启动场景下，将遵循严格模式的预检包装脚本交给[进程、systemd 与任务调度](./04-进程-systemd-任务调度.md)中的 `systemd` 单元托管，实现断电重连后的硬件自检与自动拉起。
- **从数组传参 → 万环境并行仿真批量超参扫描**：在[Isaac Lab 大规模并行仿真](../../embodied-core/11-Isaac-Lab-Parallel-Sim-and-Randomization.md)与[足式运动强化学习：PPO 与 AMP](../../embodied-core/12-RL-Locomotion-PPO-RMA-and-AMP.md)中，你将用安全的 Bash 包装脚本按随机种子排队调度多组消融实验，绝不因孤儿进程泄漏耗尽整卡显存。
- **从 Shell 胶水边界 → Python 工程化工具链**：当参数校验与报表聚合变复杂时，平滑过渡到[文件读写、路径与序列化](../../python-core/08-File-Handling.md)与[异常机制、断言与调试技术](../../python-core/09-Exceptions-and-Debugging.md)。

---

## 9. 常见误区

- **写脚本不加 `set -Eeuo pipefail`**：导致前序 `cd`、挂载或编译命令失败后脚本依然带病往下执行，轻则产出错误实验结论，重则误删错目录。
- **展开路径变量时不加双引号（写 `$path` 而非 `"$path"`）**：一旦目录名或设备描述含空格与通配符 `*`，立刻引发分词裂变（Word Splitting）和路径误展开。
- **在 `set -e` 模式下对初值为 `0` 的变量写 `((count++))`**：算术表达式求值为 `0` 会返回退出码 `1`，触发 `errexit` 使脚本在第一轮循环就意外夭折；应改写为 `count=$((count + 1))`。
- **用 `cat file | while read line` 在循环内统计变量**：管道右侧默认运行在子 Shell 进程中，循环结束后父进程的统计变量依然是旧值；应改用 `done < "$file"` 输入重定向。
- **后台拉起仿真器或 `ros2 bag` 却不写 `trap` 退出清理**：按下 `Ctrl+C` 只中断了前台主命令，导致后台子进程变成长期霸占 GPU 显存的孤儿进程，或令录包索引文件损坏。
- **把多个带空格的参数拼成一个字符串再用 `eval` 执行**：既破坏参数边界又引入严重命令注入风险；动态参数组装一律使用 Bash 数组 `"${args[@]}"`。

---

## 小结

- Shell 脚本专精于进程编排与硬件预检胶水层；统一以 `#!/usr/bin/env bash` 与 **`set -Eeuo pipefail`** 开篇，同时留意算术块 `((...))` 归零与 `grep` 未命中在 `-e` 下的非零返回边界。
- 坚守“一切变量展开加双引号（`"$var"`）”与空值断言（`${var:?}`），遍历透传参数永远用 `"$@"`，动态命令组装使用 Bash 数组 `"${arr[@]}"` 替代危险字符串拼接。
- 逐行读取文本坚持 `while IFS= read -r line || [[ -n "$line" ]]; do ... done < "$file"`，既保住首尾空格、反斜杠与无换行末行，又避开管道子 Shell 变量丢失陷阱。
- 凡涉及创建临时文件（`mktemp -d`）或拉起后台仿真器、传感器录包等子进程，必须配套注册 **`trap cleanup EXIT INT TERM`**，并落实幂等操作、`flock` 防并发重入与 `ShellCheck` 静态检查。

---

## 练习与参考答案

1. **`set -e` 下算术自增陷阱：在开启 `set -Eeuo pipefail` 的脚本中，若 `count=0`，执行 `((count++))` 会发生什么现象？底层原因是什么，应如何安全改写？**
   - **参考答案**：脚本会在执行到 `((count++))` 时立刻异常退出（退出码为 `1`）。原因是后置自增表达式返回自增前的旧值 `0`，而在 Bash 的 `((...))` 算术复合命令中，求值结果为 `0` 代表逻辑假并返回退出码 `1`，直接触发 `set -e` 熔断；应改写为赋值算术展开 `count=$((count + 1))`（或前置自增 `((++count))`）。
2. **管道子 Shell 变量丢失：为什么运行 `count=0; cat topics.txt | while IFS= read -r line; do count=$((count + 1)); done; echo "$count"` 最终打印出的结果仍然是 `0`？应当怎么修正？**
   - **参考答案**：管道符号 `|` 右侧的 `while` 循环默认在操作系统 fork 出的独立子 Shell 进程中执行，子进程内递增的 `count` 无法回写到父 Shell 内存空间。应去掉 `cat` 管道，改为文件输入重定向 `while IFS= read -r line || [[ -n "$line" ]]; do count=$((count + 1)); done < "topics.txt"`（若上游是命令输出则可用进程替换 `done < <(cmd)`）。
3. **带空格与特殊字符的路径遍历：批量归档目录下所有 `.mcap` 录包文件时，为什么 `for f in $(find . -name '*.mcap')` 属于高危反模式？安全的替代写法是什么？**
   - **参考答案**：未加引号的命令替换 `$(...)` 会按 `$IFS`（空格、制表符、换行）强制分词并触发通配符展开，把形如 `./run 01/cam data.mcap` 的单个文件拆碎成多个不存在的碎片参数。安全写法是采用 NUL 空字节分隔：`while IFS= read -r -d '' f; do cp -- "$f" "$backup_dir/"; done < <(find . -name '*.mcap' -print0)`。
4. **具身子进程孤儿泄漏防护：编写一键脚本在后台启动了 MuJoCo 仿真器（`mujoco_srv &`）后在前台跑评测，用户中途按 `Ctrl+C` 退出脚本时如何确保后台仿真器一定被同步优雅关停？**
   - **参考答案**：在 `mujoco_srv &` 下一行立即用 `sim_pid=$!` 记录子进程 PID，编写带防重入标志的 `cleanup()` 函数（内部检查 `kill -0 "$sim_pid"` 后发送 `kill -TERM "$sim_pid"` 并 `wait "$sim_pid"`），并通过 `trap cleanup EXIT INT TERM` 同时捕获正常退出、报错退出、`Ctrl+C`（`SIGINT`）与终止信号（`SIGTERM`）。

---

## 参考与来源

- [GNU Bash Reference Manual — The Set Builtin & Quoting](https://www.gnu.org/software/bash/manual/bash.html)
- [ShellCheck Wiki — Static Analysis Rules for Shell Scripts (SC2086 / SC2155 / SC2030)](https://www.shellcheck.net/wiki/)
- [POSIX.1-2017 — Shell Command Language Specification](https://pubs.opengroup.org/onlinepubs/9699919799/utilities/V3_chap02.html)
- [Google Shell Style Guide](https://google.github.io/styleguide/shellguide.html)
