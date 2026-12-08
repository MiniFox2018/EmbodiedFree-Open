# 11 · Notebook 实验与可复现分析

> **学习目标**：从底层理清 `.ipynb` JSON 文档、前端交互界面与 Python 计算内核（Kernel）的三体解耦架构，彻底根治乱序执行导致的“幽灵全局变量污染”，掌握虚拟环境绑核、IPython Magic 语法边界、隐藏内存泄漏排障、`Restart & Run All` 验收铁律，以及将探索逻辑下沉为 `.py` 纯函数模块并固化随机种子、依赖快照与实验元数据的完整工程闭环。

> **前置建议**：建议先学习 [01 · Python 基础、环境与具身运行模型](../python-core/01-Fundamentals.md)、[06 · 模块、包、虚拟环境与依赖管理](../python-core/06-Modules-and-Packages.md) 以及本专栏 [05 · Python 数据处理与数据准备](./05-Python数据处理与数据准备.md)。

---

## 1. 撕开 Notebook 的外壳：文档、界面与内核的三体解耦

### 1.1 为什么昨晚跑出完美图表的 Notebook，今天发给队友却第一格就报错？

几乎每位数据科学与机器人学习者都经历过这样的尴尬时刻：你在 Jupyter Notebook 里反复调试了三个小时，终于画出了漂亮的机械臂轨迹跟踪误差图，`Ctrl+S` 保存后兴冲冲发给导师或队友；结果对方打开一运行，第 3 格直接抛出鲜红的 `NameError: name 'calib_bias' is not defined`，或者算出来的成功率数字与你截图里的结果截然不同。

要根治这类事故，第一步是彻底推翻“`.ipynb` 就像 `.py` 脚本一样从头到尾保存程序”的直觉误解。如果你用普通文本编辑器打开任意一个 `.ipynb` 文件，会发现它根本不是直接可执行的 Python 源码，而是一份**记录了单元格文本与历史静态快照的 JSON 账本**：

```text
{
  "cells": [
    {
      "cell_type": "code",
      "execution_count": 7,
      "source": ["result = raw_vel * calib_bias\n", "print(result)"],
      "outputs": [{"output_type": "stream", "text": ["0.85\n"]}]
    }
  ],
  "metadata": {"kernelspec": {"display_name": "Python 3 (embodied-env)", "name": "embodied-env"}}
}
```

### 1.2 三体解耦架构：谁管字面、谁管点击、谁管内存？

当你使用 JupyterLab、经典 Notebook 或 VS Code 打开 `.ipynb` 时，实际上有**三个彼此独立的组件**在协同工作：

```text
+-----------------------+       读写 JSON       +---------------------------+
| 1. 磁盘文档 (.ipynb)  | <===================> | 2. 交互界面 (Frontend UI) |
| - 单元格源码文本      |                       | - JupyterLab / VS Code    |
| - 上次运行的静态输出  |                       | - 渲染表格、Markdown与图片|
| - 不保存任何内存变量! |                       +-------------+-------------+
+-----------------------+                                     |
                                                 ZeroMQ 消息  | 发送当前选中格代码
                                                 异步通信     v 返回文本/图像结果
                                                +-------------+-------------+
                                                | 3. 计算内核 (Kernel 进程) |
                                                | - 独立的后台 Python 进程  |
                                                | - 持续驻留 globals() 内存 |
                                                | - 只按你点击的先后顺序改变|
                                                +---------------------------+
```

理解这张图，就能瞬间看透三个反直觉真相：

1. **保存文档不保存内存**：按下保存键只把文字和屏幕上已有的旧输出图片写回 JSON，后台 Kernel 进程内存字典 `globals()` 里的变量寿命只存在于当次会话中。
2. **删掉单元格不等于擦除内存**：你在界面上把定义 `calib_bias = 0.05` 的单元格按删除键删掉了，只要没重启 Kernel，变量 `calib_bias` 依然像幽灵一样活在后台 Python 进程的内存里！
3. **代码文本与下方输出可能属于两个平行宇宙**：把单元格里的 `scale = 10` 手动改写成 `scale = 100` 但忘记按 `Shift+Enter` 重新执行，直接保存文件时，代码写着 `100`，底下紧挨着的图表却是按 `10` 算出来的历史遗骸。

### 1.3 跨学科心智模型：化学实验台的“未洗烧杯”与“错位成片”

不妨把 **Kernel 内存**想象成你面前真实的**化学实验台烧杯**，把 **`.ipynb` 文档**想象成手边的**纸质实验记录本**。

整洁的 `.py` 脚本每次运行都会拿出一只刚洗净烘干的新烧杯，严格按说明书第 1 步到第 10 步依次滴加试剂；而在 Notebook 里交互探索时，你往往先往烧杯里倒了试剂 A（运行第 1 格），接着在纸上涂掉了试剂 A 那一行，又回头往同一只脏烧杯里重复倒了两次试剂 C（反复点击第 3 格），最后拍下烧杯沉淀物的照片贴在本子上。别人拿到你的纸质记录本，拿一只干净烧杯按纸上仅存的步骤重做，自然无论如何也复现不出照片里的颜色！

---

## 2. 头号隐形杀手：乱序执行与“幽灵全局变量污染”

### 2.1 三类最高发的“幽灵状态（Hidden State）”事故

软件工程学者 Pimentel 等人曾对 GitHub 上超过 140 万份公开 Jupyter Notebook 进行自动化复现审计，结果令人警醒：**超过 `75%` 的 Notebook 无法从头正常跑通，而在勉强跑通的极少数文件中，又有相当比例无法复现原作者保存的同款输出结果**。罪魁祸首集中在以下三类乱序操作：

| 污染类型 | 典型操作轨迹（左侧方括号执行号暴露真相） | 导致的静默后果或报错 |
| :--- | :--- | :--- |
| **删格留魂** | 先跑 `[1]` 定义变量 → 界面删掉第 1 格 → 跑 `[2]` 引用该变量 | 当晚一切正常；次日重启内核立刻报 `NameError` |
| **原地倍增穿越** | `[1]` 加载列表/DataFrame → `[2]` 原地乘系数 `df["v"] *= 2` → 再点一次 `[3]`（仍是第 2 格） | 关节速度被静默放大 `4` 倍甚至 `8` 倍，离线特征彻底失真 |
| **逆向未来穿越** | 在第 8 格对 `df` 做了测试集过滤或归一化 → 跳回第 3 格重画探索分布图 | 第 3 格读到的是被下游第 8 格篡改后的变量，因果顺序倒置 |

### 2.2 本机实证：亲手模拟 Kernel 幽灵污染与 `Restart & Run All` 排雷

我们无需打开浏览器，直接用 35 行纯 Python 代码构建一个微型内核模拟器 `MiniKernel`（其内部 `self.ns` 字典与真实 IPython Kernel 维护全局命名空间的机制完全同构），亲眼看看“删格留魂”与“重复执行原地修改”如何一步步扭曲机器人关节速度标定数据：

```python
class MiniKernel:
    """模拟 Jupyter Kernel 持续驻留的全局内存命名空间。"""

    def __init__(self) -> None:
        self.ns: dict[str, object] = {}
        self.exec_count: int = 0

    def run_cell(self, cell_name: str, code: str) -> None:
        self.exec_count += 1
        exec(code, self.ns)
        has_ghost = "calib_bias" in self.ns
        print(f"[In {self.exec_count}] 运行 {cell_name} -> 内存关键状态: vel={self.ns.get('vel_rad_s')}, has_ghost={has_ghost}")


cells = {
    "Cell_A_临时标定(随后在界面被误删)": "calib_bias = 0.05",
    "Cell_B_加载原始位移": "vel_rad_s = [0.20, 0.40]",
    "Cell_C_原地换算并叠加偏置": "vel_rad_s[:] = [round(v * 2.0 + calib_bias, 3) for v in vel_rad_s]",
}

# 事故现场：跑完 A -> B -> C 后删掉 A，又顺手多按了一次 C
kernel = MiniKernel()
kernel.run_cell("Cell_A", cells["Cell_A_临时标定(随后在界面被误删)"])
kernel.run_cell("Cell_B", cells["Cell_B_加载原始位移"])
kernel.run_cell("Cell_C", cells["Cell_C_原地换算并叠加偏置"])
kernel.run_cell("Cell_C(重复运行)", cells["Cell_C_原地换算并叠加偏置"])

# 排雷铁律：开启全新干净内核，按界面现存的 B -> C 从头顺序跑（Restart & Run All）
fresh_kernel = MiniKernel()
fresh_kernel.run_cell("Cell_B", cells["Cell_B_加载原始位移"])
try:
    fresh_kernel.run_cell("Cell_C", cells["Cell_C_原地换算并叠加偏置"])
except NameError as exc:
    print(f"[Restart & Run All 拦截成功] 捕获幽灵变量缺失: NameError: {exc}")
```

运行输出：

```text
[In 1] 运行 Cell_A -> 内存关键状态: vel=None, has_ghost=True
[In 2] 运行 Cell_B -> 内存关键状态: vel=[0.2, 0.4], has_ghost=True
[In 3] 运行 Cell_C -> 内存关键状态: vel=[0.45, 0.85], has_ghost=True
[In 4] 运行 Cell_C(重复运行) -> 内存关键状态: vel=[0.95, 1.75], has_ghost=True
[In 1] 运行 Cell_B -> 内存关键状态: vel=[0.2, 0.4], has_ghost=False
[Restart & Run All 拦截成功] 捕获幽灵变量缺失: NameError: name 'calib_bias' is not defined
```

请仔细观察 `[In 3]` 与 `[In 4]`：仅仅因为多按了一次 `Shift+Enter` 重新运行 `Cell_C`，原本正常的 `[0.45, 0.85]` 弧度/秒瞬间膨胀成了 `[0.95, 1.75]`！而当我们模拟 **`Restart & Run All`（重启干净内核并从第一格顺序运行全部）** 时，幽灵变量 `calib_bias` 无处遁形，第一秒就被当场拦截。

> **铁律**：任何一份 `.ipynb` 在提交 Git、生成汇报图表或发给他人之前，**必须执行一次完整的 `Restart Kernel and Run All Cells`**，并肉眼核验从第一格到最后一格左侧的执行编号严格为连续递增的 `[1], [2], ..., [N]`，中间绝无跳号、倒序或未执行空框 `[ ]`！

### 2.3 揭秘 `.ipynb` 的 Git 冲突顽疾与自动化提交门禁

既然 `.ipynb` 本质上只是普通 JSON 文本，为什么团队协作时一合并 Notebook 分支就会爆发几千行的红色冲突？因为每当你运行画图单元格，Jupyter 都会把生成的 PNG 图片编码成数千字符长的 `Base64` 字符串直接塞进 `outputs` 字段——哪怕你只改了一行坐标轴字号，重跑后整块编码字符串与 `execution_count` 都会面目全非。

在工程团队中，有两条配套治理准则：

1. **代码评审看无输出纯净版，归档报告看冻结版**：向主代码库提交探索脚本时，清理冗长二进制输出（或仅提交配对的 `.py` 模块），将最终定稿的图表显式调用 `fig.savefig()` 导出为独立文件。
2. **用 Python 直接解析 `.ipynb` 做提交前自动体检**：下面这段纯标准库脚本读取 `.ipynb` JSON 结构，自动拦截“跳号乱序执行”、“未执行格残留旧图表”以及新手最常犯的“写死个人电脑桌面绝对路径”三大隐患：

```python
import json


def audit_notebook_json(nb_json_str: str) -> list[str]:
    """解析 .ipynb JSON 结构，自动审计乱序执行、残留旧输出与硬编码绝对路径。"""
    nb = json.loads(nb_json_str)
    issues: list[str] = []
    counts: list[int] = []

    for idx, cell in enumerate(nb.get("cells", []), start=1):
        if cell.get("cell_type") != "code":
            continue
        cnt = cell.get("execution_count")
        outputs = cell.get("outputs", [])
        src = "".join(cell.get("source", []))

        if cnt is None and outputs:
            issues.append(f"第{idx}格: 代码未执行(count=None)却残留旧输出快照!")
        if cnt is not None:
            counts.append(cnt)
        if "/Users/" in src or "C:\\Users\\" in src:
            issues.append(f"第{idx}格: 检测到个人电脑硬编码绝对路径，异机必报错!")

    expected = list(range(1, len(counts) + 1))
    if counts != expected:
        issues.append(f"执行序号异常: 实际={counts} != 期望从1连续递增={expected}")
    return issues


bad_ipynb = json.dumps({
    "cells": [
        {"cell_type": "code", "execution_count": 1, "source": ["df_path = '/Users/bob/Desktop/teleop.csv'"], "outputs": []},
        {"cell_type": "code", "execution_count": 4, "source": ["scale = 2.0"], "outputs": []},
        {"cell_type": "code", "execution_count": None, "source": ["print(scale)"], "outputs": [{"text": ["1.0"]}]},
    ]
})

for msg in audit_notebook_json(bad_ipynb):
    print("[审计告警]", msg)
```

运行输出：

```text
[审计告警] 第1格: 检测到个人电脑硬编码绝对路径，异机必报错!
[审计告警] 第3格: 代码未执行(count=None)却残留旧输出快照!
[审计告警] 执行序号异常: 实际=[1, 4] != 期望从1连续递增=[1, 2]
```

---

## 3. 虚拟环境绑核、IPython Magic 边界与内存排障

### 3.1 为什么终端 `pip` 装好了库，Notebook 里 `import` 却找不到？

初学者第二大痛点是**多环境错位**：启动 JupyterLab 服务的 Python、系统终端默认 `PATH` 里的 Python，以及当前 Notebook 右上角选中的 Kernel 解释器，完全可能指向电脑上三个不同的目录！

将项目专属虚拟环境（如 `.venv`）注册为明确命名的独立内核只需三步终端命令：

```bash
# 激活你的项目虚拟环境后，使用 python3 -m 确保装入当前解释器
python3 -m pip install jupyterlab ipykernel
python3 -m ipykernel install --user --name embodied-ds --display-name "Python (embodied-ds)"
python3 -m jupyterlab
```

建议在每份实验 Notebook 的**第 1 格固定放置三行“环境探针”**，不要凭界面显示名称猜测，直接让内核打印它真实的物理路径与当前工作目录：

```python
import sys
from pathlib import Path

print("当前内核解释器:", sys.executable)
print("当前工作目录  :", Path.cwd())
```

### 3.2 IPython Magic 命令与 `!shell` 子进程的语法边界

在 Notebook 单元格里常见的 `%timeit`、`%pip` 或感叹号 `!ls` **并不是标准 Python 语法**，而是 IPython 内核在把代码交给 Python 编译器之前先行拦截转换的扩展指令（Magic Commands）。直接把它们复制进 `.py` 文件运行会立刻触发 `SyntaxError`！

常见交互指令的正确用法与高频踩坑点对照如下：

| 交互指令 | 底层真实行为 | 具身与数据科学场景典型陷阱 |
| :--- | :--- | :--- |
| `%pip install pkg` | 强制绑定当前 `sys.executable` 对应的环境装包 | **严禁用 `!pip install`**！感叹号会唤起外部默认 shell，常把包装进系统全局环境而非当前内核 |
| `!cd data && ls` | 拉起临时子进程执行完立刻销毁 | 子进程里的 `cd` **不会改变当前 Python 内核的工作目录**；确需持久切换目录须用 `%cd`（工程上更推荐保持根目录不变，用 `Path` 相对路径读文件） |
| `%timeit expr` | 自动循环执行成百上千次求耗时统计 | **严禁放入写文件、发硬件串口指令或付费 API 请求**，否则会被重复轰炸数千次！ |
| `%load_ext autoreload` + `%autoreload 2` | 每次运行单元格前自动热重载已修改的本地 `.py` 模块 | 配合第 4 节“代码下沉”使用，改完外部 `.py` 函数无需重启内核即可在 Notebook 里立即生效 |

### 3.3 性能微基准（Benchmarking）与隐藏内存泄漏排障

在 Notebook 中对比两段数据处理代码快慢或排查内核突然崩溃（`Kernel Restarting: appears to have died`，十有八九是物理内存或显存耗尽被操作系统 OOM Killer 强杀）时，需要避开两大盲区：

1. **公平微基准四前提**：第一，先用 `np.allclose()` 验证优化前后数值结果严格一致（算错的代码再快也毫无意义）；第二，控制同等边界（双方要么都包含数组构造耗时，要么都在 `setup` 阶段提前建好输入）；第三，用 `timeit.repeat()` 多轮测量取**最小值或中位数**以剔除后台进程抖动；第四，若测试 PyTorch GPU 算子，计时前后必须调用设备同步（如 `torch.cuda.synchronize()`），否则测到的只是异步排队的微秒级假耗时。
2. **为什么执行了 `del big_df` 甚至 `gc.collect()`，内存依然纹丝不动？** 因为在 Notebook 单元格末尾直接裸写 `big_df` 预览表格时，IPython 会自动把该返回对象塞进隐藏的全局历史字典 `Out[k]`（以及快捷变量 `_`、`__`、`___` 与 `_k`）中！只要 `Out` 字典还拽着引用，垃圾回收器就绝不会释放那几个 GB 的数组。同理，循环画上百张轨迹诊断图若只存盘而不调用 `plt.close(fig)`，Matplotlib 全局图形管理器会一直驻留所有画布内存。

> **云端 Notebook 额外防线**：使用 Colab、Kaggle 等托管云平台时，分配的实例磁盘与内存属于**临时会话资源**，闲置断连后本地生成的未归档数据会彻底清零；切勿将唯一原始数据或 API 密钥明文写在云端单元格内。

---

## 4. 从探索草稿下沉至 `.py` 模块：纯函数重构流水线

### 4.1 双层分工法则：Notebook 写“故事”，`.py` 模块写“机器”

成熟的具身研究团队从不在一个长达两千行的巨无霸 Notebook 里塞满正则表达式、四元数转换和清洗细节，而是遵循**“探索在 Notebook，沉淀在 `.py` 模块”**的双层协同范式：

```text
[探索期：Notebook 草稿] 尝试单条轨迹时间戳对齐与滤波参数
          |
          |  当逻辑超过 20 行 / 被复制第 2 次 / 确认清洗规则稳定时
          v
[下沉期：src/teleop_qc.py] 提炼为纯函数（显式参数 + 类型提示 + 输入只读不原地改 + pytest 测试）
          |
          |  from src.teleop_qc import align_teleop_streams
          v
[交付期：01_report.ipynb] 仅用十余行干净代码加载配置、调用模块函数、绘制误差带图表并撰写结论
```

将单元格代码改造为高质量模块函数时，请守住**纯函数（Pure Function）三条铁律**：

- **零隐式全局读取**：函数运行所需的阈值、采样率、标定偏置一律通过函数参数显式传入，绝不伸手去抓外部单元格遗留的全局变量；
- **零原地入参篡改**：收到外部传入的 `DataFrame` 或 `ndarray` 如需增删修改，入口第一行先执行 `df = df.copy()`，通过 `return` 返回新对象，保证同一单元格就算重复运行十次结果也分毫不差；
- **零交互专属语法**：剥离 `%magic` 与 `display()`，使同一函数既能在 Notebook 里画图调用，也能在夜间无界面服务器批处理流水线与 `pytest` 单元测试中直接运行。

### 4.2 用 Python `ast` 语法树自动揪出函数里的“幽灵全局依赖”

把一段在 Notebook 里跑熟的函数剪切进 `.py` 文件前，怎样一秒钟查出它有没有偷偷引用外部单元格的全局变量？利用 Python 标准库自带的 `ast`（抽象语法树）模块加上 [第 01 章学过的 LEGB 作用域规则](../python-core/01-Fundamentals.md)，20 行代码就能写出一个静态扫描体检器：

```python
import ast
import builtins
import numpy as np


def find_external_globals(func_source: str) -> list[str]:
    """静态扫描函数源码，揪出既非参数也非局部赋值的外部全局依赖名。"""
    tree = ast.parse(func_source)
    func_node = next(n for n in ast.walk(tree) if isinstance(n, ast.FunctionDef))
    arg_names = {arg.arg for arg in func_node.args.args}
    local_assigned = {
        n.id for n in ast.walk(func_node)
        if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store)
    }
    builtin_names = set(dir(builtins))
    external = {
        n.id for n in ast.walk(func_node)
        if isinstance(n, ast.Name)
        and isinstance(n.ctx, ast.Load)
        and n.id not in (arg_names | local_assigned | builtin_names)
    }
    return sorted(external)


dirty_cell_fn = "def scale_torque(tau):\n    return [t * GLOBAL_GAIN + BIAS_NM for t in tau]\n"
clean_module_fn = "def scale_torque(tau, gain, bias_nm):\n    return [t * gain + bias_nm for t in tau]\n"

print("脏函数外部幽灵依赖:", find_external_globals(dirty_cell_fn))
print("纯函数外部幽灵依赖:", find_external_globals(clean_module_fn))

# 顺带核验向量化重构前提：用 np.allclose 确保 NumPy 差分与原生循环数值完全等价
q_rad = np.linspace(-1.5, 1.5, 1001)
dt_s = 0.02
py_vel = [(q_rad[i + 1] - q_rad[i]) / dt_s for i in range(len(q_rad) - 1)]
np_vel = np.diff(q_rad) / dt_s
print(f"差分长度={len(np_vel)}, 数值容差内完全一致={bool(np.allclose(py_vel, np_vel, atol=1e-12))}")
```

运行输出：

```text
脏函数外部幽灵依赖: ['BIAS_NM', 'GLOBAL_GAIN']
纯函数外部幽灵依赖: []
差分长度=1000, 数值容差内完全一致=True
```

---

## 5. 可复现分析的四大支柱与具身综合实战

### 5.1 为什么只写一句全局 `np.random.seed(42)` 依然会漂移？

许多同学以为在第一格写句 `np.random.seed(42)` 就万事大吉了。殊不知旧版全局随机数发生器是**全进程共享的单一状态流**：如果你在第 3 格新增了一句随机抽 5 个点画散点抖动图，它就会提前消耗掉全局随机数序列里的 5 个数，导致后面第 6 格做 **Bootstrap 自助重采样置信区间**时抽到的样本组合全部错位！

先把 Bootstrap 置信区间的数学原理讲清楚：假设我们对某策略做了 $n = 20$ 次真机抓取，观测结果为二值序列 $x_1, \dots, x_n$。为了不依赖正态分布假设评估不确定性，我们从这 `n` 个结果中**有放回地随机抽取 `n` 个样本**，计算均值 $\hat{\theta}^{*(b)} = \frac{1}{n}\sum_{i=1}^{n} x_i^{*(b)}$；独立重复这一抽样 $B = 2000$ 次，将得到的 `2000` 个重采样均值从小到大排序，取第 2.5% 与第 97.5% 分位点：

$$\text{CI}_{95\%}^{\text{Bootstrap}} = \left[\hat{\theta}^*_{(0.025)}, \; \hat{\theta}^*_{(0.975)}\right]$$

在现代 NumPy 工程规范中，应当摒弃全局状态，改用 **`rng = np.random.default_rng(seed)`** 创建**局部隔离的随机数生成器实例**并传入函数——无论上游单元格增删了多少次画图抽样，该函数内部产出的 Bootstrap 区间永远逐位恒定！

### 5.2 科学计算全栈随机源与依赖快照治理清单

在真实的具身智能与深度学习项目中，随机性与环境漂移往往藏在四个不同层级，单锁一层仍会出现跨机器复现偏差：

| 控制层级 | 常见不确定性来源 | 推荐工程固定手段 | 残余边界说明 |
| :--- | :--- | :--- | :--- |
| **Python 标准层** | `random` 采样、无序 `set` 遍历顺序 | 使用独立实例 `random.Random(seed)`；集合转列表一律加 `sorted()` | 跨进程字符串哈希受环境变量 `PYTHONHASHSEED` 影响 |
| **NumPy 数值层** | 数组打乱、Bootstrap 抽样、噪声注入 | 显式传递 `np.random.default_rng(seed)` 实例 | 不同 CPU 架构 SIMD 指令集在 $10^{-15}$ 尾数位可能有极微舍入差 |
| **深度学习算子层** | 权重初始化、Dropout、GPU 原子累加 | 锁定框架种子并开启确定性算子模式（如禁用非确定性卷积寻优） | 部分稀疏原子加操作开启严格确定性会有约 `5%–15%` 速度折损 |
| **第三方依赖层** | 仅写 `pandas` 未锁版本号导致跨年大改版 | 提交精确锁文件（`uv.lock` / `requirements.lock`）并在运行时记录 `importlib.metadata` | 操作系统底层动态库（如 FFmpeg 视频解码器）版本差异也需留痕 |

交付任何实验分析报告前，可按如下**七步起飞前检查单**逐项打钩：

1. **环境对齐**：首格打印确认 `sys.executable` 指向项目隔离环境，依赖锁文件已同步更新；
2. **相对路径**：全篇零个人电脑绝对路径，所有输入输出统一基于项目根目录与 `pathlib.Path` 构造；
3. **代码下沉**：超过 20 行的清洗、对齐与统计逻辑已迁入 `src/*.py` 纯函数并通过单元测试；
4. **种子隔离**：所有含随机抽样的函数均显式接收 `seed` 参数并在内部实例化局部 `Generator`；
5. **从零重跑**：执行 `Restart Kernel and Run All Cells` 一次跑通，左侧编号从 `[1]` 严丝合缝递增至末尾；
6. **独立归档**：本次实验输出的图表与 `run_manifest.json` 写入带唯一实验标识的子目录，不静默覆盖历史证据；
7. **脱敏审查**：清除单元格输出里可能包含的内部服务器 IP、访问令牌（Token）及超长原始调试日志。

### 5.3 本机综合实战：遥操作多流对齐、VLA 误差带出图与实验元数据固化

下面我们将本章全部工程准则融会贯通为一个**本机可直接运行的具身评测分析闭环**（使用 `tempfile.TemporaryDirectory` 演示按 `run_id` 独立建目录防覆盖，零垃圾文件残留）：

1. 用纯函数 `align_teleop_streams` 将 `25 Hz` 相机帧时间戳对齐到高频关节编码器序列，自动标记超差丢帧（`skew > 10 ms`）且绝不修改原数组；
2. 用局部隔离种子 `np.random.default_rng(2026)` 计算基线策略与 VLA 微调策略的 95% Bootstrap 误差带，验证两次独立调用结果 100% 恒等；
3. 绘制带上下非对称误差棒（Error Bars）的对比柱状图，落盘后立即调用 `plt.close(fig)` 杜绝内存泄漏；
4. 自动采集对齐表 `SHA-256` 摘要与 `importlib.metadata` 精确库版本，生成可审计的实验元数据记录！

```python
import hashlib
import importlib.metadata
import json
import tempfile
from pathlib import Path
import numpy as np
import pandas as pd
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt


def align_teleop_streams(
    cam_times_s: np.ndarray,
    joint_times_s: np.ndarray,
    joint_pos_rad: np.ndarray,
    max_skew_s: float = 0.010,
) -> pd.DataFrame:
    """纯函数：将高频关节状态按最近邻对齐至相机帧时间戳（不原地修改输入数组）。"""
    idx = np.searchsorted(joint_times_s, cam_times_s, side="left")
    idx = np.clip(idx, 1, len(joint_times_s) - 1)
    left_diff = np.abs(cam_times_s - joint_times_s[idx - 1])
    right_diff = np.abs(joint_times_s[idx] - cam_times_s)
    best_idx = np.where(left_diff <= right_diff, idx - 1, idx)
    skew_s = np.abs(cam_times_s - joint_times_s[best_idx])
    return pd.DataFrame({
        "cam_time_s": cam_times_s.copy(),
        "matched_joint_time_s": joint_times_s[best_idx],
        "skew_ms": np.round(skew_s * 1000.0, 3),
        "q0_rad": np.round(joint_pos_rad[best_idx], 4),
        "is_aligned": skew_s <= max_skew_s,
    })


def bootstrap_grasp_ci(outcomes: np.ndarray, seed: int = 2026, n_boot: int = 2000) -> dict[str, float]:
    """使用局部隔离随机数生成器计算抓取成功率及 95% Bootstrap 置信区间。"""
    rng = np.random.default_rng(seed)
    resamples = rng.choice(outcomes, size=(n_boot, len(outcomes)), replace=True)
    boot_means = resamples.mean(axis=1)
    lo, hi = np.percentile(boot_means, [2.5, 97.5])
    return {
        "mean": round(float(outcomes.mean()), 4),
        "ci95_low": round(float(lo), 4),
        "ci95_high": round(float(hi), 4),
    }


with tempfile.TemporaryDirectory() as tmpdir:
    run_dir = Path(tmpdir) / "exp_2026_grasp_v1"
    run_dir.mkdir(parents=True, exist_ok=True)

    cam_t = np.array([0.00, 0.04, 0.08, 0.12, 0.16])
    jnt_t = np.array([0.001, 0.020, 0.039, 0.060, 0.082, 0.100, 0.145, 0.161])
    jnt_q = np.array([0.10, 0.15, 0.21, 0.28, 0.34, 0.40, 0.52, 0.58])

    aligned_df = align_teleop_streams(cam_t, jnt_t, jnt_q, max_skew_s=0.010)
    raw_csv_bytes = aligned_df.to_csv(index=False).encode("utf-8")
    input_sha256 = hashlib.sha256(raw_csv_bytes).hexdigest()[:16]

    outcomes_baseline = np.array([1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 1])
    outcomes_vla_lora = np.array([1, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1, 1, 1, 0, 1])
    stats_base = bootstrap_grasp_ci(outcomes_baseline, seed=2026)
    stats_vla = bootstrap_grasp_ci(outcomes_vla_lora, seed=2026)
    assert stats_vla == bootstrap_grasp_ci(outcomes_vla_lora, seed=2026)

    fig, ax = plt.subplots(figsize=(5, 3.2))
    means = [stats_base["mean"], stats_vla["mean"]]
    yerr_low = [stats_base["mean"] - stats_base["ci95_low"], stats_vla["mean"] - stats_vla["ci95_low"]]
    yerr_high = [stats_base["ci95_high"] - stats_base["mean"], stats_vla["ci95_high"] - stats_vla["mean"]]
    ax.bar(["ACT Baseline", "VLA + LoRA"], means, yerr=[yerr_low, yerr_high], capsize=6)
    ax.set_ylim(0.0, 1.05)
    ax.set_ylabel("Grasp Success Rate")
    chart_path = run_dir / "grasp_comparison.png"
    fig.savefig(chart_path, dpi=120, bbox_inches="tight")
    plt.close(fig)

    summary = {
        "aligned_frames": int(aligned_df["is_aligned"].sum()),
        "dropped_frames": int((~aligned_df["is_aligned"]).sum()),
        "sha256_prefix": input_sha256,
        "baseline": stats_base,
        "vla_lora": stats_vla,
        "chart_saved": chart_path.exists() and chart_path.stat().st_size > 0,
        "has_pkg_versions": bool(importlib.metadata.version("numpy") and importlib.metadata.version("pandas")),
    }
    print(aligned_df.to_string(index=False))
    print("实验元数据摘要:", json.dumps(summary, ensure_ascii=False))
```

运行输出：

```text
 cam_time_s  matched_joint_time_s  skew_ms  q0_rad  is_aligned
       0.00                 0.001      1.0    0.10        True
       0.04                 0.039      1.0    0.21        True
       0.08                 0.082      2.0    0.34        True
       0.12                 0.100     20.0    0.40       False
       0.16                 0.161      1.0    0.58        True
实验元数据摘要: {"aligned_frames": 4, "dropped_frames": 1, "sha256_prefix": "07f151911b1714b8", "baseline": {"mean": 0.6, "ci95_low": 0.4, "ci95_high": 0.8}, "vla_lora": {"mean": 0.8, "ci95_low": 0.6, "ci95_high": 0.95}, "chart_saved": true, "has_pkg_versions": true}
```

看上面第 4 行（`cam_time_s = 0.12`）：由于底层关节总线在 `0.100 s` 到 `0.145 s` 之间发生了一次短暂通信抖动，最近邻时间差达到了 `20.0 ms`，超出 `10 ms` 容限，被纯函数精准标记为 `is_aligned = False`；而实验摘要与图表均在固定种子与输入哈希保护下实现了逐字节级复现。

---

## 6. 具身连接点：从本章通往机器人技术栈

把交互式探索升级为可复现工程规范后，你将在以下机器人研发环节直接受益：

- **纯函数下沉与自动化回归测试 → 持续集成质量门禁**：衔接 [16 · 测试、类型检查与代码质量](../python-core/16-Testing.md)，将 `align_teleop_streams` 这类传感器预处理函数纳入 `pytest`，每次修改坐标系变换代码自动拦截符号反号事故。
- **多模态异步时间戳对齐 → ROS 2 Bag 与模仿学习数据管线**：在 [ROS 2 通信机制、DDS 与实时控制](../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 与 [遥操作数据采集与 Sim2Real 部署](../embodied-core/13-Whole-Body-Teleop-and-Sim2Real-Safety.md) 中，腕部相机、第三人称相机与关节力矩频率各异，基于 `np.searchsorted` 的容差对齐是离线导出训练集的标配第一步。
- **局部隔离 `default_rng` 与运行元数据卡片 → VLA 消融实验管理**：衔接 [评测与实验管理](../llm-engineering/06-评测与实验管理.md) 与 [机器学习系统与工程原则](../ai-foundations/13-机器学习系统与工程原则.md)，当对比不同 LoRA 秩或动作块长度时，规范记录 `run_manifest.json` 能保证数月后撰写论文返修意见时随时精准回溯每一组曲线。
- **单机输入哈希校验 → 大规模数据集版本控制**：本章在内存小表上计算了 `sha256_prefix`，下一章 [12 · 数据版本、缓存与流式处理](./12-数据版本缓存与流式处理.md) 将进一步扩展到百 GB 级多模态轨迹库的内容寻址存储与流式校验。

---

## 7. 常见误区

- **误以为按下保存键就把当前内核变量存进了 `.ipynb`**：`.ipynb` 仅存源码文本与历史静态输出快照，删格后残留的幽灵变量一旦重启内核就会暴露 `NameError`。
- **把同一原地修改单元格反复按 `Shift+Enter` 重跑**：诸如 `df["angle"] *= 180 / np.pi` 重复跑两次就会算出荒谬的平方倍角度；应坚持从不可变原始变量派生新变量或封装为纯函数。
- **在单元格里随手敲 `!pip install` 或 `!cd`**：`!pip` 极易把包装进错误的外部 Python 环境，而 `!cd` 随子进程结束即失效；应改用 `%pip install` 与 `pathlib.Path` 显式路径。
- **循环画大批量轨迹图不关画布、或在格尾直接打印巨型数组**：导致 Matplotlib 全局缓存与 IPython `Out` 历史字典死死占住数 GB 内存直至内核崩溃；应及时调用 `plt.close(fig)` 且只打印摘要统计。
- **以为把 `.ipynb` 单个文件发给别人就叫“开源可复现”**：缺失 Python 与依赖版本锁、缺失随机种子隔离、缺失输入数据指纹与工作目录说明的 Notebook 几乎注定无法在异机复现。

---

## 小结

- Jupyter 系统由磁盘 `.ipynb` JSON 文档、前端交互界面与后台持续驻留内存的 Kernel 进程三部分解耦构成；消除“幽灵全局变量污染”与图表错位的唯一铁律是交付前执行 **`Restart & Run All`** 并确认执行序号从 `[1]` 连续递增。
- 使用 `python3 -m ipykernel` 注册独立虚拟环境内核，在首格打印 `sys.executable` 验明正身，并用 `%pip` 替代 `!pip`；理解 Magic 命令仅限 IPython 交互层、不可直接混入标准 `.py` 脚本。
- 遵循“探索叙事留给 Notebook，稳定清洗与指标计算下沉至 `.py` 纯函数模块”的工程架构，拒绝隐式全局变量与原地入参篡改，配合 `plt.close(fig)` 防范内存泄漏。
- 借助 `np.random.default_rng(seed)` 隔离随机流、按唯一 `run_id` 归档产物，并在 `run_manifest.json` 中固化代码、依赖版本、输入数据 SHA-256 与置信区间，真正实现科学实验的可审计复现。

---

## 练习与参考答案

1. **在 Notebook 第 1 格运行 `offset = 0.12`，随后在界面上删掉第 1 格，接着运行第 2 格 `print(q + offset)` 成功输出了数字。此时保存文件发给同事，同事打开运行为什么会报错？你在发出前漏掉了哪一步必做检查？**
   - **参考答案**：界面删除单元格并不会清除当前后台 Kernel 进程内存命名空间中已存在的 `offset` 变量，而同事打开文件时启动的是全新空白 Kernel，内存中没有 `offset` 故抛出 `NameError`。发出前漏掉了必做的“重启内核并从头顺序运行全部单元格（`Restart & Run All`）”验收步骤。
2. **为什么在 Notebook 代码格里安装缺失第三方包时，强烈推荐写 `%pip install scipy` 而不是 `!pip install scipy`？**
   - **参考答案**：`!pip` 会派生系统外部 shell 子进程，调用的是系统环境变量 `PATH` 排第一位的 `pip`，极易把包装进与当前 Notebook 内核毫不相干的全局或其他虚拟环境中；而 `%pip` 是 IPython 内建专属指令，会精准绑定当前内核 `sys.executable` 解释器完成安装。
3. **在单元格中执行了 `del huge_trajectory_array` 并调用 `gc.collect()` 后，发现 Python 内核进程占用的几 GB 内存依然没有下降，最常见的两个 Notebook 特有原因是什么？**
   - **参考答案**：第一，此前某单元格末尾直接将该大数组作为表达式输出预览过，IPython 的历史输出字典 `Out[k]` 及 `_`、`__` 等隐藏变量仍持有对该数组对象的强引用；第二，绘图时创建了大量未显式调用 `plt.close(fig)` 的 Matplotlib `Figure` 对象驻留在全局图像管理器中。
4. **评估机器人策略的 Bootstrap 95% 置信区间时，为什么传入局部实例 `np.random.default_rng(2026)` 比在文件开头写一句全局 `np.random.seed(2026)` 更稳健？**
   - **参考答案**：全局 `np.random.seed()` 维护全进程共用的单一随机状态流，上游任何单元格只要增删一次随机可视化抽样或打乱操作，就会改变下游 Bootstrap 函数读取到的随机数位置导致区间漂移；而局部 `default_rng(2026)` 拥有完全独立封闭的状态流，不受外部单元格执行次数干扰。

---

## 参考与来源

- [Rule, A. et al. (2019) — Ten Simple Rules for Reproducible Research in Jupyter Notebooks (PLOS Computational Biology)](https://doi.org/10.1371/journal.pcbi.1007007)
- [Pimentel, J. F. et al. (2019) — A Large-Scale Study About Quality and Reproducibility of Jupyter Notebooks (MSR / IEEE)](https://doi.org/10.1109/MSR.2019.00077)
- [IPython 官方文档 — Built-in Magic Commands](https://ipython.readthedocs.io/en/stable/interactive/magics.html)
- [NumPy 官方文档 — Random Sampling (`numpy.random.default_rng` & NEP 19)](https://numpy.org/doc/stable/reference/random/generator.html)
