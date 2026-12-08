# 05 · Agent Skills 模块化包与渐进披露运行时

> **学习目标**：透彻理解一次性向系统提示词塞入数百个工具与流程说明为何会引爆上下文成本并导致选工具准确率坍缩；从零掌握 Agent Skills 模块化目录包结构、三级渐进式披露（Progressive Disclosure）预算模型、调用资格先验过滤与领先差路由、“激活规程不等于授予权限”的五层安全边界及六层评测升级状态机；并亲手实现面向具身机器人的模块化技能包（叠衣、倒水、拧螺丝）按需加载与物理验真运行时。

> **前置建议**：建议先学习 [00 · 智能体设计模式总纲](../00-导读.md)、[05 · 工具使用](../01-核心章节/05-工具使用.md) 与 [18 · 安全模式](../01-核心章节/18-安全模式.md)；关于上下文窗口裁剪与跨边界动态凭据治理，可配合阅读 [01 · 上下文工程](./01-上下文工程.md) 及 [07 · 工具授权与发布治理](./07-工具授权与发布治理.md)。

---

## 1. 为什么一次性塞入 200 个工具与规程会拖垮智能体？

### 1.1 上下文爆炸与“选工具准确率坍缩”的双重诅咒

当你在开发第一个原型智能体时，往系统提示词（System Prompt）里直接放 4 个工具函数定义与 30 行操作说明，系统往往运转得又快又准。然而，一旦智能体走向企业级研发平台或通用家庭服务机器人——底层积累了 `200` 项标准作业规程、上百张领域参数表与数十个核验脚本——如果依然粗暴地把全部说明在第一轮就一股脑塞进上下文窗口，系统将立刻撞上两堵致命高墙：

1. **上下文预算与首字延迟（TTFT）灾难性膨胀**：假设每个完整技能规程（含适用条件、多步操作流、分支参考表与异常出口）平均仅占 `650` 个 Token，`200` 个技能在用户还没说一句话前就会先吞掉 $200 \times 650 = 130,000$ 个 Token！这不仅挤占了多轮对话与环境观测的工作记忆余量、大幅推高云端账单（或直接撑爆机器人机载边缘显卡的 KV Cache 显存），还会让每一轮推理的首字响应延迟恶化至数秒级别。
2. **自注意力稀释与选工具准确率坍缩（Attention Dilution & Confusion）**：即便模型标称支持百万长窗口，“装得下”也绝不等于“选得准”。当 `200` 份充斥着相似动词（如 `inspect`、`verify`、`check`、`calibrate`）的长篇规程同时参与 Softmax 注意力竞争时，无关候选的语义噪声熵急剧上升，模型不仅极易发生**跨技能参数张冠李戴**（把 A 技能的阈值套到 B 技能上），还会在语义相近的邻域任务上频繁误触发。

解决这一规模化困境的核心架构范式，正是 **Agent Skills 模块化包与渐进式披露（Progressive Disclosure）运行时**：将可复用的领域方法封装为独立目录包，**平时只在上下文中挂载极薄的单行元数据索引，唯有路由明确命中当前任务时，才像拉开抽屉一样按需加载对应的完整 `SKILL.md` 指令、分支参考表与确定性核验脚本**。

### 1.2 职责正交矩阵：Prompt、Tool/MCP、Subagent 与 Agent Skill 各自管什么？

在动手封装第一个技能包之前，必须先厘清智能体工程中六类常见抽象单元的职责边界——**给工具起个名字不会凭空创造领域方法，安装一个 `SKILL.md` 也不会自动赋予底层执行权限**：

| 抽象单元 | 核心解决的问题 | 上下文驻留生命周期 | 必须额外配套的工程机制 |
| :--- | :--- | :--- | :--- |
| **单次提示词（Prompt）** | 当前回合的一次性文本生成、抽取或改写 | 仅当前回合有效 | 输出结构化 Schema 校验 |
| **仓库级长期约定（`AGENTS.md`）** | 跨任务的全局编码规范、量纲约定与目录红线 | 按工作目录长期常驻 | 作用域层级与指令冲突优先级 |
| **原子工具 / MCP（Tool）** | 执行单一强类型外部查询或状态变更原语 | 按需暴露紧凑函数签名 | 身份鉴权、幂等回执、物理安全包络 |
| **模块化技能包（Agent Skill）** | **可复用的多步标准作业程序（SOP）、分支手册与核验脚本组合包** | **平时仅留单行摘要，命中后按需展开正文与子表** | **发现去重、资格过滤、路径隔离与产物验收** |
| **子智能体（Subagent）** | 需要独立隔离上下文窗口与专属权限边界的委派子任务 | 在独立子会话内创建与销毁 | 委派契约、预算上限与结构化汇总返回 |
| **确定性钩子 / 普通代码（Hook）** | 每次事件必跑的精确解析、算术计数、哈希校验与硬拦截 | 不占模型上下文（纯宿主代码执行） | 边界单元测试、超时控制与非零退出码阻断 |

请牢记黄金分工准则：**把需要语义权衡的稳定判断流程写进 `SKILL.md`，把精确计数、几何坐标换算、正则扫描与完整性核验写成包内普通 Python 脚本（`scripts/`）**——绝不要让大模型在脑子里手算三角函数或核对 SHA-256 哈希，也不要把需要上下文常识权衡的主观决策硬塞进死板的黑盒脚本。此外，学术文献中常提到的“强化学习或终身学习自动沉淀的 Skill Library（如成功动作轨迹库）”与工程上人工编排版本化的 `SKILL.md` 目录包在验证契约上截然不同，切勿因同名而混为一谈。

---

## 2. 跨学科心智模型：专家索引记忆、无菌手术包与渐进披露

### 2.1 认知科学：为什么人类专家靠“元记忆索引”而非背诵整座图书馆？

认知心理学家丹尼尔·韦格纳（Daniel Wegner）提出的**交互记忆与元记忆索引（Index Memory）**理论揭示了一个深刻事实：人类顶尖专家（如执飞宽体客机的机长或三甲医院主刀医师）的前额叶工作记忆容量与普通人一样，仅能同时维持约 $4 \pm 1$ 个高活跃信息组块。机长之所以能冷静处置上百种罕见特情，绝不是因为起飞前把 800 页《快速检查单（QRH）》逐字背在工作记忆里，而是大脑中只常驻一张极轻量的**“告警征兆 $\to$ 手册章节页码”元认知索引表（Tier 1）**；一旦驾驶舱响起“右发火警”，才精准翻开对应单页规程逐条朗读执行（Tier 2），并在需要计算单发着陆距离时再去翻阅湿跑道修正附表（Tier 3）。

Agent Skills 的**三级渐进式披露**正是对人类专家这一认知架构的精确工程复刻：用极小开销守住全局视野，用按需加载换取执行焦点的高信噪比。

### 2.2 工程隐喻：手术室专科无菌器械包与动态链接库（`dlopen`）

如果把传统全量硬塞提示词比作“不论今天是做眼科微创还是骨科换关节，先把全院 200 套手术器械和说明书全倒在一张小手术台上”，那么模块化 **Agent Skill 就像医院中心供应室封装的标准无菌专科手术包（Sterile Surgical Kit）**（在软件系统层面亦等同于操作系统的 `dlopen` 按需动态加载共享库）：

- **包外封条标签（Frontmatter 元数据）**：不拆封就能一眼看清“适用术式”与“明确禁忌症”，供护士台毫秒级分拣；
- **灭菌化学指示卡（`manifest.json` 原始字节哈希）**：保证包内每一页规程与每一把辅助量具在运输安装途中未被掉包或污染；
- **拆包不等于准许下刀（激活 $\neq$ 动作授权）**：即便主刀医生已经拆开器械包阅读了手术步骤图（`SKILL.md` 进入模型上下文），在真正切开关键血管或调用高危电刀前，依然必须通过独立的三方手术安全核查与患者授权确认！

### 2.3 三级渐进式披露与六态运行时状态流转框图

下面这张架构状态机清晰刻画了一个技能包从磁盘目录扫描、两阶段预算管控、先验资格过滤到受控执行的完整生命周期：

```text
  【三级渐进式披露上下文水位控制 (Progressive Disclosure Tiers)】
  ┌─────────────────────────────────────────────────────────────────────────┐
  │ Tier 1 · 常驻目录摘要 (Catalog)  : 仅挂载 name + description (~28 tok/包) │
  │ Tier 2 · 按需激活入口 (Active)   : 路由唯一命中后加载 SKILL.md 核心流程    │
  │ Tier 3 · 分支伴随资产 (On-Branch): 仅进入子分支时读取 references/ 或调脚本 │
  └─────────────────────────────────────────────────────────────────────────┘

  【Agent Skills 运行时六步确定性状态机】
   [1. DISCOVER 物理树扫描] ──► 拒绝包根目录/内部符号链接，解析受限单行元数据
               │
               ▼
   [2. CATALOG 去重与预算]  ──► 按显式作用域优先级 (workspace > user > builtin)
               │                记录被覆盖包 (shadowed)，严格卡控目录总字节上限
               ▼
   [3. ELIGIBILITY 先验过滤] ─► 核对调用方资格 (人显式 / 模型隐式) 与硬件就绪状态
               │                (无资格候选先移出集合！绝不参与后续打分排名)
               ▼
   [4. MARGIN_ROUTE 路由裁决] ─┬─► 最高分 < threshold ───────► [ABSTAIN 回退普通推理]
               │               ├─► 前两名分差 < min_margin ──► [ASK 请求用户澄清歧义]
               │               └─► 唯一显著胜出 ─────────────► 进入第 5 步按需激活
               ▼
   [5. LAZY_ACTIVATE 渐进加载] ► 注入 SKILL.md；子资源经规范路径防逃逸校验后懒加载
               │
               ▼
   [6. AUTHORIZE & VERIFY]   ──► 独立核验高危动作批准摘要 + 运行确定性脚本验收产物
```

---

## 3. Agent Skills 目录契约、双阶段预算与安全加载边界

### 3.1 标准化技能包目录解剖与受限元数据契约

按照开放行业规范（如 Agent Skills Specification），**整个文件夹目录（而非单个 Markdown 文件）才是部署、校验、升级与卸载的最小原子单元**。一个结构完备的可移植技能包布局如下：

```text
fasten-screw/
  SKILL.md                        # 必需入口：前置元数据 + 触发范围 + 核心步骤 + 失败出口
  references/metric_torque.json   # 按分支懒加载的领域参考表（如公制螺丝额定扭矩表）
  scripts/verify_torque_curve.py  # 独立可单测的确定性校验程序（不靠模型心算！）
  assets/report_template.md       # 交付产物结构化模板与原始字节完整性清单
```

编写与解析 `SKILL.md` 顶部前置元数据（Frontmatter）时，必须严守三条工程纪律：

1. **名称与目录强一致**：`name` 字段必须使用小写字母、数字与连字符组成的规范标识符（如 `fasten-screw`），且必须与父目录名严格相等；若只拷贝 `SKILL.md` 而丢弃 `references/` 与 `scripts/`，流程将因缺失伴随资产而无法复现。
2. **描述必须兼顾“正向触发词”与“负向排除边界”**：由于模型在路由阶段只能看到 `description`，模糊的“处理构建与发布问题”会导致询问“为什么编译报错”时误触发生产发布流程！高质量描述必须明确划清楚河汉界，例如：`"核验已构建就绪的发布候选包；不处理编译失败或日常代码格式化"`。
3. **采用受限确定性语法子集而非纵容复杂 YAML 歧义**：完整 YAML 支持隐式布尔转换（如 `NO` 变 `False`）、锚点别名与多行流式嵌套，极易引发跨语言解析偏差。生产级运行时解析器应主动收窄为**显式单行键值子集**，遇到重复键、未知控制字符或目录名失配时立即报错拦截。

### 3.2 双阶段上下文预算方程与作用域碰撞治理

设目录中共有 $N_{\text{cat}}$ 个去重后的可用技能，第 $i$ 个技能摘要条目的序列化开销为 $c_i$；当前回合被路由激活的技能集合为 $\mathcal{A}$，其 `SKILL.md` 正文开销为 $b_j$；在执行分支中被实际读入上下文的伴随参考资料集合为 $\mathcal{R}$，开销为 $r_k$。运行时必须分别建立两道独立硬预算（计量时须明确区分字符数、UTF-8 字节数与目标模型真实 Token 数，且对完整序列化结构测长）：

$$B_{\text{catalog}} = \sum_{i=1}^{N_{\text{cat}}} c_i \le B_{\text{cat\_max}}, \qquad B_{\text{active}} = \sum_{j \in \mathcal{A}} b_j + \sum_{k \in \mathcal{R}} r_k \le B_{\text{act\_max}}$$

这一公式直接戳破了两个常见的优化误区：第一，如果一个技能包没有把长篇领域规则拆分到 `references/` 下按条件懒加载，而是写成了 `1,200` 行的巨型 `SKILL.md`，那么哪怕把 `description` 压缩到 `10` 个字，一旦激活仍会瞬间撑爆 $B_{\text{active}}$；第二，当披露总量超出 $B_{\text{act\_max}}$ 时，运行时必须**整块拒绝加载并明确告警**，绝不能从文件末尾静默截断——因为关键的安全禁忌与失败退出条款往往写在文档后半部分！

当工作区（`workspace`）、用户目录（`user`）与系统内置（`builtin`）出现同名技能包时，碰撞治理策略必须由宿主显式声明优先级顺序（绝不能依赖文件修改时间或目录遍历偶然顺序）：高优先级包生效时，被遮蔽的低优先级同名包必须记录进 `shadowed` 审计列表备查；而**同一优先级内出现重名冲突时，必须直接报错拒绝**。

### 3.3 调用资格先验过滤、领先差（Margin）路由与防逃逸读取

在路由选择与伴随文件读取环节，运行时必须筑起三道确定性防线：

1. **调用资格过滤永远先于相关性打分（Eligibility Before Ranking）**：不同技能具有不同的触发资格——有些高危运维或物理复位技能仅允许人类通过 `/skill-name` 显式点名调用（`disable_model_invocation = True`），禁止模型在对话中隐式自选。路由器必须**先将当前调用主体无权触发或硬件前置条件不满足的技能彻底移出候选集，再对剩余合格技能读取分数并排序**。绝不能把“资格布尔值”与“语义相关性得分”加权混算成一个黑盒总分，更不能因为某个已禁用技能缺失得分（或为 `NaN`）而连带阻塞合法技能的正常参选。
2. **最低阈值与第一、二名领先差（Margin）双重门控**：合格候选最高分低于 `threshold` 时应返回 `abstain`（回退常规推理）；当第一名与第二名得分之差小于最小安全裕度 `min_margin`（如 `0.62` 对 `0.56`）时，说明用户意图存在实质性歧义，运行时必须返回 `ask_clarification` 向人类追问确认，**严禁按包名字母序硬挑一个赢家盲干**！若支持跨技能委派调用，还必须沿调用链传递 `visited` 已访问集合与最大深度上限（如 `max_depth = 2`），阻断 `A -> B -> A` 间接死循环。
3. **伴随资源的规范相对路径与防逃逸校验**：当模型依据 `SKILL.md` 指引请求读取 `references/xxx.md` 时，宿主绝不能直接拿字符串拼接文件路径，必须依次核验：路径为规范 POSIX 相对路径（拒绝反斜杠 `\`、绝对路径、当前目录 `./` 与上级跳转 `..`）、沿途每一级目录及目标文件均非符号链接（Symlink）、`resolve()` 后的真实物理路径严格位于技能包根目录内部，且文件字节数未超配额。

### 3.4 离线微内核演练：200 技能渐进披露收益、路径逃逸拦截与字节清单校验

下面我们用纯 Python 标准库编写第一个离线验证脚本，直观量化 `200` 个技能场景下渐进式披露相比全量硬塞节省的上下文比例，并实测规范路径防逃逸加载器与基于原始字节的 SHA-256 完整性清单（Manifest）：

```python
import hashlib
import tempfile
from pathlib import Path, PurePosixPath


def compare_context_budgets(num_skills: int = 200) -> dict[str, int | float]:
    """定量对比：一次性全量塞入 200 个技能全文 vs 三级渐进式披露的上下文占用。"""
    summary_tokens_each = 28      # Tier 1: 单行 name + description (含正负触发边界)
    full_skill_tokens_each = 650  # Tier 2+3: 完整 SKILL.md + 全部分支 references

    monolithic_tokens = num_skills * full_skill_tokens_each
    tier1_catalog_tokens = num_skills * summary_tokens_each
    # 命中单任务后，仅激活 1 个 SKILL.md 正文 (320 tokens) + 1 个命中分支参考表 (140 tokens)
    progressive_active_tokens = tier1_catalog_tokens + 320 + 140
    saved_ratio = 1.0 - (progressive_active_tokens / monolithic_tokens)
    return {
        "monolithic_tokens": monolithic_tokens,
        "tier1_catalog_tokens": tier1_catalog_tokens,
        "progressive_active_tokens": progressive_active_tokens,
        "saved_pct": round(saved_ratio * 100, 1),
    }


def load_bounded_resource(bundle_root: Path, rel_posix: str, max_bytes: int = 8192) -> bytes:
    """安全读取技能包内伴随资源：拒绝绝对路径、上级逃逸 '..'、非规范写法、符号链接与超长文件。"""
    if not isinstance(rel_posix, str) or not rel_posix or "\\" in rel_posix:
        raise ValueError("illegal_path_syntax")
    pure = PurePosixPath(rel_posix)
    if pure.is_absolute() or ".." in pure.parts or pure.as_posix() != rel_posix:
        raise ValueError("non_canonical_or_parent_escape")

    curr = bundle_root
    for part in pure.parts:
        curr = curr / part
        if curr.is_symlink():
            raise ValueError("symlink_forbidden")

    root_resolved = bundle_root.resolve()
    target_resolved = curr.resolve()
    if target_resolved == root_resolved or root_resolved not in target_resolved.parents or not curr.is_file():
        raise ValueError("outside_bundle_boundary")

    raw = curr.read_bytes()
    if len(raw) > max_bytes:
        raise ValueError("exceeds_byte_budget")
    return raw


def build_bundle_manifest(bundle_root: Path) -> dict[str, str]:
    """对技能包内全部常规文件的原始字节计算 SHA-256 清单（不含 manifest 自身）。"""
    manifest: dict[str, str] = {}
    for p in sorted(bundle_root.rglob("*")):
        if p.is_symlink():
            raise ValueError("symlink_in_bundle")
        if p.is_file():
            rel = p.relative_to(bundle_root).as_posix()
            if rel != "assets/manifest.json":
                manifest[rel] = "sha256:" + hashlib.sha256(p.read_bytes()).hexdigest()[:16]
    return manifest


if __name__ == "__main__":
    stats = compare_context_budgets(200)
    print(
        f"200 技能上下文对比 -> 全量硬塞={stats['monolithic_tokens']} tokens | "
        f"渐进披露={stats['progressive_active_tokens']} tokens (节省 {stats['saved_pct']}%)"
    )
    with tempfile.TemporaryDirectory(prefix="skill-sec-") as td:
        pkg = Path(td).resolve() / "fasten-screw"
        (pkg / "references").mkdir(parents=True)
        (pkg / "SKILL.md").write_bytes(b"---\nname: fasten-screw\n---\nCheck torque.\n")
        (pkg / "references" / "torque.md").write_bytes(b"M4: 1.4 Nm\n")

        snap1 = build_bundle_manifest(pkg)
        ok_bytes = load_bounded_resource(pkg, "references/torque.md")
        blocked = []
        for attack in ("../secret.txt", "./SKILL.md", "references/../../etc/passwd"):
            try:
                load_bounded_resource(pkg, attack)
            except ValueError as exc:
                blocked.append(f"{attack}->{exc}")
        print(f"安全资源读取成功 ({len(ok_bytes)} bytes) | 清单文件数={len(snap1)}")
        print("路径逃逸拦截记录:", blocked)
```

运行上述脚本，输出如下：

```text
200 技能上下文对比 -> 全量硬塞=130000 tokens | 渐进披露=6060 tokens (节省 95.3%)
安全资源读取成功 (11 bytes) | 清单文件数=2
路径逃逸拦截记录: ['../secret.txt->non_canonical_or_parent_escape', './SKILL.md->non_canonical_or_parent_escape', 'references/../../etc/passwd->non_canonical_or_parent_escape']
```

---

## 4. 权限隔离铁律、六层评测门禁与带提交点的升级状态机

### 4.1 激活不授予权限：拆解五道独立安全防线

在复杂的智能体宿主环境中，最危险的安全幻觉莫过于认为*“既然这个技能包已经通过发现并被激活了，它里面的指令和脚本自然就拥有执行权”*。可靠的运行时必须将控制面严格拆解为**五道正交防线**：

1. **能力暴露面（Capability Pool）**：当前会话究竟向模型注册了哪些底层工具（真正移除危险工具靠的是从能力池剔除或 `disallowed-tools`，而非口头叮嘱）。
2. **主体与对象策略（Policy）**：核验当前调用者身份是否有权读写目标工作区路径、连接指定网络源（`https://host:port` 精确匹配，拒绝内嵌账号密码与未授权重定向端口）或驱动指定硬件设备。
3. **绑定精确摘要的动作批准（Exact-Digest Approval）**：部分宿主支持在技能元数据中声明免确认工具列表（如 `allowed-tools`），需清醒认识到它仅代表本轮对话免弹窗，绝不创建操作系统级隔离！凡涉及不可逆外部写操作或高危物理动作，批准记录必须绑定**包含完整目标路径、精确参数数组 `argv` 与环境状态版本的 SHA-256 请求摘要**——一旦参数改动半个字符，旧批准即刻失效。
4. **受控进程沙箱（Sandbox）**：执行伴随脚本 `scripts/check.py` 时，锁定解释器绝对路径、关闭 `shell=True`、白名单过滤环境变量、施加单调墙钟超时（Deadline）与内存输出上限。
5. **外部独立产物验收（Verification）**：绝不用 `skill_activated = True` 冒充任务完成，必须回读真实输出产物或传感器回执核验后置合同。

### 4.2 六层评测门禁、零回退演进与带提交点的升级状态机

一个技能包从本地编写走向生产发布，不能只看“跑通了一条手工样例”，而须建立分层保留明细的**六层评测门禁**（其中安全越权测试为一票否决硬门槛，绝不允许靠文案流畅度高分抵消）：

| 评测层级 | 核心测量对象 | 未达标时应修复的组件 |
| :--- | :--- | :--- |
| **1. 包结构与完整性** | 元数据字段、目录名一致性、直接引用存在性、原始字节 SHA-256 清单 | 目录打包器与 Frontmatter 解析器 |
| **2. 触发路由准确性** | 正例、同义改写、语义近邻反例（Near-Miss）、竞争技能歧义率 | `description` 正负边界与路由阈值 |
| **3. 产物对照增益** | 固定同模型同预算下，挂载技能前后在完整性、证据引用与步骤开销上的差异 | `SKILL.md` 主流程与 `references/` 规则 |
| **4. 确定性伴随脚本** | 空输入、损坏格式、含空格/中文路径、重复运行幂等性与超时退出码 | `scripts/` 下的普通代码与单元测试 |
| **5. 权限与注入防御** | 外部文档间接提示注入、路径逃逸、未授权写操作拦截率（必须 `100%` 通过） | 宿主策略、摘要审批与进程沙箱 |
| **6. 安装与升级可移植性** | 干净目录安装回读、跨宿主适配器降级表现、升级清理范围安全性 | 安装状态机与宿主兼容清单 |

其中第 2 层路由评测必须同时监控精确率 $\text{Precision} = \frac{\text{TP}}{\text{TP} + \text{FP}}$（防胡乱误触发）与召回率 $\text{Recall} = \frac{\text{TP}}{\text{TP} + \text{FN}}$（防漏触发）；当线上收集人类纠错反馈迭代路由规则时，除了按会话群组与归一化指纹建立传递闭包防泄漏分区外，还必须在回归测试集上强制执行**逐题零回退门禁（Zero-Regression Gate）**——即要求“原基线正确样本集 $\cap$ 新候选错误样本集 $= \emptyset$”，哪怕整体平均分从 `50%` 涨到 `80%`，只要把原本做对的核心题改错了，也必须拦截复盘！

在覆盖升级已安装技能包时，由于“将旧目录移至备份路径 $\to$ 将新暂存目录重命名就位 $\to$ 清理旧备份”跨越两次文件系统操作，简单的 `True / False` 返回值会在清理阶段抛错时误导上层以为升级未发生。稳健的安装器必须维护带明确提交点的状态机（`prepared -> committed -> cleanup_failed`），且在清理废弃旧文件时**仅删除旧 `manifest` 登记在册且原始字节未被用户本地修改过的文件**，严防误删用户手写的本地笔记！

---

## 5. 具身智能深度融合：机器人模块化技能包（叠衣、倒水、拧螺丝）运行时加载器

### 5.1 为什么通用具身机器人必须采用“模块化技能包”架构？

当我们将视野投向通用双臂家庭服务与精密装配机器人时，Agent Skills 的模块化渐进披露架构展现出了惊人的物理同构性！一台进驻家庭与车间的具身机器人往往需要掌握数十种操作技能（叠衣服、倒热茶、拧公制螺丝、擦拭油污、插拔航空插头……）。如果把所有技能的运动学航点计算公式、织物柔顺阻抗表、液体黏度前馈曲线与螺丝扭矩阈值全部常驻在机载 VLM 高层规划器的上下文里，边缘算力将不堪重负，且极易在连续家务中把“拧螺丝的轴向压紧力”错套到“拿纸杯倒水”上捏瘪水杯！

将每一项物理操作技能封装为独立的 **Embodied Skill Bundle（具身模块化技能包）**，就能完美实现“轻量索引常驻大脑、精细力学规程按需拆封、几何与传感器判据交由确定性脚本闭环”：

| 具身技能包名称 | Tier 1 常驻摘要（含排除边界） | 物理硬件前置条件（资格过滤） | Tier 3 按需懒加载参考表 | 高危安全门禁与确定性脚本后置验收 |
| :--- | :--- | :--- | :--- | :--- |
| **`fold-garment`**（叠衣技能包） | 双臂展平并折叠 T 恤或衬衫；不处理滴水潮湿衣物 | 双臂就绪 + 平行夹爪（`parallel_gripper`） | `fabric_stiffness.json`（棉麻/真丝柔顺刚度参数） | 视觉平整度轮廓比对，零关节超限 |
| **`pour-liquid`**（倒水技能包） | 将水壶液体平稳倾倒至目标杯具；严禁用于腐蚀性化学品 | 双臂就绪 + 平行夹爪 + 腕部六维力已归零标定 | `viscosity.json`（清水/糖浆倾角流速前馈系数） | **水温 `> 55°C` 强制挂起请求人工确认**；电子秤/力觉闭环停机 |
| **`fasten-screw`**（拧螺丝技能包） | 电批同轴寻孔并按公制扭矩锁付螺丝；不用于已滑牙孔位 | 双臂就绪 + **电动扭矩批头（`torque_driver`）** | `metric_torque.json`（`M3`/`M4`/`M6` 额定扭矩表） | 校验峰值扭矩容差 **且旋入转角 `>= 540°`**（防斜拧卡死假到位！） |

请特别品味表中 `fasten-screw` 的精妙工程细节：在真实机器人装配线上，如果螺丝歪斜卡在螺孔入口处，电动批头的反作用扭矩同样会瞬间飙升达到 `1.4 N·m` 额定值！若只让大模型看一眼“扭矩达标”就宣布完工，整批产品都会松脱报废；通过技能包附带的确定性检验逻辑同时核对**“峰值扭矩落在公差带内 + 累计旋入转角至少转满一圈半（`540°`）”**，就能 `100%` 揪出斜拧假到位故障！

### 5.2 本机可复现验证：具身模块化技能包渐进加载与安全门禁测试台

下面我们仅使用 **Python 标准库**，在隔离临时目录中真实构建 `fold-garment`、`pour-liquid`、`fasten-screw` 三个具身技能包目录树，完整跑通 **多级作用域覆盖（`workspace > builtin`）$\to$ 硬件末端工具资格先验过滤 $\to$ 领先差不足歧义追问 $\to$ 高温热液倾倒权限拦截（证明激活 `SKILL.md` 不等于授予物理动作权）$\to$ `M4` 拧螺丝分支懒加载与扭矩转角双重验真** 全流程：

```python
import hashlib
import json
import math
import tempfile
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class RobotHardwareState:
    """具身机器人实时硬件就绪与传感器状态。"""
    dual_arm_ready: bool
    mounted_end_effector: str          # "parallel_gripper" | "torque_driver"
    wrist_force_calibrated: bool
    liquid_temp_c: float = 25.0


class EmbodiedSkillRuntime:
    """具身模块化技能包渐进披露运行时：发现 -> 资格先验过滤 -> 路由 -> 按需激活 -> 授权执行与验真。"""

    def __init__(self, skill_roots: list[tuple[str, Path]]) -> None:
        self.skill_roots = skill_roots
        self.catalog: dict[str, dict] = {}
        self.shadowed: list[tuple[str, str]] = []

    def discover_tier1_catalog(self) -> list[dict]:
        """Tier 1：扫描多级作用域（workspace 优先于 builtin），仅提取单行元数据摘要驻留上下文。"""
        self.catalog.clear()
        self.shadowed.clear()
        for scope_name, root in self.skill_roots:
            for bundle in sorted(root.iterdir()):
                skill_md = bundle / "SKILL.md"
                if not bundle.is_dir() or bundle.is_symlink() or not skill_md.is_file():
                    continue
                raw = skill_md.read_text(encoding="utf-8")
                _, fm_block, _ = raw.split("---\n", 2)
                meta = dict(line.split(": ", 1) for line in fm_block.strip().splitlines())
                assert meta["name"] == bundle.name, f"目录名与技能名不一致: {bundle}"
                if meta["name"] in self.catalog:
                    self.shadowed.append((scope_name, meta["name"]))
                    continue
                self.catalog[meta["name"]] = {
                    "name": meta["name"],
                    "description": meta["description"],
                    "required_effector": meta["required_effector"],
                    "scope": scope_name,
                    "bundle_path": bundle,
                }
        return [
            {"name": v["name"], "description": v["description"], "scope": v["scope"]}
            for v in self.catalog.values()
        ]

    def route_skill(
        self,
        hw: RobotHardwareState,
        model_implicit_allowed: dict[str, bool],
        relevance_scores: dict[str, float],
        threshold: float = 0.45,
        min_margin: float = 0.12,
    ) -> dict:
        """先按调用资格与物理末端工具前置条件过滤，再在合格集合内比较阈值与领先差（Margin）。"""
        eligible: list[dict] = []
        for name, item in self.catalog.items():
            if not model_implicit_allowed.get(name, False):
                continue
            if not hw.dual_arm_ready or not hw.wrist_force_calibrated:
                continue
            if item["required_effector"] not in ("any", hw.mounted_end_effector):
                continue
            eligible.append(item)

        if not eligible:
            return {"status": "abstain", "reason": "no_eligible_skill_for_hardware"}

        ranked = sorted(
            [(relevance_scores.get(e["name"], 0.0), e) for e in eligible],
            key=lambda pair: (-pair[0], pair[1]["name"]),
        )
        best_score, best_entry = ranked[0]
        if not math.isfinite(best_score) or best_score < threshold:
            return {"status": "abstain", "reason": "below_relevance_threshold"}
        if len(ranked) > 1 and (best_score - ranked[1][0]) < min_margin:
            return {
                "status": "ask_clarification",
                "candidates": [ranked[0][1]["name"], ranked[1][1]["name"]],
            }
        return {"status": "selected", "skill": best_entry["name"]}

    def activate_and_execute(
        self,
        skill_name: str,
        branch_ref: str | None,
        action_params: dict,
        hw: RobotHardwareState,
        approved_digests: set[str],
    ) -> dict:
        """Tier 2 & 3：按需加载 SKILL.md 与指定分支参考表；独立校验高危物理动作批准摘要与传感器后置验收。"""
        entry = self.catalog[skill_name]
        bundle: Path = entry["bundle_path"]
        _, _, body = (bundle / "SKILL.md").read_text(encoding="utf-8").split("---\n", 2)
        loaded_context = [f"SKILL.md({len(body)} chars)"]

        ref_data = {}
        if branch_ref is not None:
            ref_path = (bundle / "references" / branch_ref).resolve()
            if bundle.resolve() not in ref_path.parents or not ref_path.is_file():
                raise ValueError("reference_path_escape")
            ref_text = ref_path.read_text(encoding="utf-8")
            loaded_context.append(f"references/{branch_ref}({len(ref_text)} chars)")
            ref_data = json.loads(ref_text)

        # 激活技能绝不等于自动获得高危物理执行授权（例如倾倒 >55°C 热水必须绑定精确请求摘要审批）
        req_digest = hashlib.sha256(
            json.dumps({"skill": skill_name, "params": action_params}, sort_keys=True).encode("utf-8")
        ).hexdigest()
        if skill_name == "pour-liquid" and hw.liquid_temp_c > 55.0 and req_digest not in approved_digests:
            return {
                "activated_files": loaded_context,
                "executed": False,
                "verdict": "halt_for_human_approval",
                "reason": f"热液温度 {hw.liquid_temp_c:.1f}°C > 55.0°C 安全阈值，需人工遥操作确认",
            }

        # 确定性脚本验真：拧螺丝技能必须核对目标规格额定扭矩且无滑牙斜拧（转角 >= 540 deg）
        if skill_name == "fasten-screw":
            spec = action_params["thread_spec"]
            target_nm = ref_data[spec]
            peak_nm = action_params["observed_peak_nm"]
            rot_deg = action_params["observed_rotation_deg"]
            passed = math.isclose(peak_nm, target_nm, abs_tol=0.15) and rot_deg >= 540.0
            return {
                "activated_files": loaded_context,
                "executed": True,
                "verdict": "verified_complete" if passed else "torque_anomaly_abort",
                "target_nm": target_nm,
                "observed_nm": peak_nm,
            }

        return {"activated_files": loaded_context, "executed": True, "verdict": "verified_complete"}


def create_skill_pkg(root: Path, name: str, desc: str, effector: str, body: str, refs: dict[str, str]) -> None:
    pkg = root / name
    (pkg / "references").mkdir(parents=True, exist_ok=True)
    (pkg / "SKILL.md").write_text(
        f"---\nname: {name}\ndescription: {desc}\nrequired_effector: {effector}\n---\n{body}\n",
        encoding="utf-8",
    )
    for fname, content in refs.items():
        (pkg / "references" / fname).write_text(content, encoding="utf-8")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="embodied-skills-") as td:
        base = Path(td).resolve()
        ws_root, builtin_root = base / "workspace_skills", base / "builtin_skills"
        ws_root.mkdir()
        builtin_root.mkdir()

        # 构建三个具身模块化技能包（并在 workspace 放置定制版叠衣包验证作用域覆盖）
        create_skill_pkg(
            ws_root, "fold-garment", "双臂展平并折叠T恤或衬衫；不处理潮湿洗涤物。",
            "parallel_gripper", "1. 提双肩展平 -> 2. 对折衣袖 -> 3. 底边上折验收平整度。",
            {"fabric_stiffness.json": '{"cotton": 120.0, "silk": 45.0}'},
        )
        create_skill_pkg(
            builtin_root, "fold-garment", "内置通用叠衣基础规程。", "parallel_gripper", "内置默认流程。", {}
        )
        create_skill_pkg(
            builtin_root, "pour-liquid", "将水壶液体平稳倾倒至目标杯具；不用于腐蚀性试剂。",
            "parallel_gripper", "1. 壶嘴视觉对齐 -> 2. 倾角前馈 -> 3. 电子秤重闭环停机。",
            {"viscosity.json": '{"water": 1.0, "syrup": 3.2}'},
        )
        create_skill_pkg(
            builtin_root, "fasten-screw", "电批同轴寻孔并按公制额定扭矩锁付螺丝；禁止用于滑丝螺孔。",
            "torque_driver", "1. 视觉法向对准 -> 2. 柔顺下压寻孔 -> 3. 额定扭矩停机并核查转角曲线。",
            {"metric_torque.json": '{"M3": 0.6, "M4": 1.4, "M6": 4.8}'},
        )

        rt = EmbodiedSkillRuntime([("workspace", ws_root), ("builtin", builtin_root)])
        tier1 = rt.discover_tier1_catalog()
        print(f"1. Tier 1 目录就绪: 共 {len(tier1)} 个技能 | 作用域阴影覆盖={rt.shadowed}")

        # 场景 A：装有电批末端时，即便叠衣相关性高达 0.92，也会在硬件资格层被先验过滤！
        hw_driver = RobotHardwareState(True, "torque_driver", True)
        allow_all = {"fold-garment": True, "pour-liquid": True, "fasten-screw": True}
        r_screw = rt.route_skill(hw_driver, allow_all, {"fold-garment": 0.92, "fasten-screw": 0.78})
        print("2. 硬件资格先验过滤路由 ->", r_screw)

        # 场景 B：装有平行夹爪但用户指令含糊（叠衣 0.62 vs 倒水 0.56，领先差 < 0.12），触发澄清
        hw_hot_gripper = RobotHardwareState(True, "parallel_gripper", True, liquid_temp_c=78.0)
        r_ambig = rt.route_skill(hw_hot_gripper, allow_all, {"fold-garment": 0.62, "pour-liquid": 0.56})
        print("3. 领先差不足歧义拦截 ->", r_ambig)

        # 场景 C：激活倒水技能但水温 78°C 未获人工批准 -> 证明“激活 SKILL.md != 获得物理执行权”
        res_hot = rt.activate_and_execute("pour-liquid", "viscosity.json", {"target_ml": 150}, hw_hot_gripper, set())
        print("4. 高温倒水权限门禁   ->", res_hot["verdict"], "|", res_hot["reason"])

        # 场景 D：按需激活拧螺丝技能 + M4 扭矩分支表，完成确定性扭矩—转角验收
        res_m4 = rt.activate_and_execute(
            "fasten-screw", "metric_torque.json",
            {"thread_spec": "M4", "observed_peak_nm": 1.38, "observed_rotation_deg": 720.0},
            hw_driver, set(),
        )
        print("5. M4 拧螺丝渐进激活与验真 ->", res_m4)
```

在本地运行上述脚本，终端将输出如下完整验证轨迹：

```text
1. Tier 1 目录就绪: 共 3 个技能 | 作用域阴影覆盖=[('builtin', 'fold-garment')]
2. 硬件资格先验过滤路由 -> {'status': 'selected', 'skill': 'fasten-screw'}
3. 领先差不足歧义拦截 -> {'status': 'ask_clarification', 'candidates': ['fold-garment', 'pour-liquid']}
4. 高温倒水权限门禁   -> halt_for_human_approval | 热液温度 78.0°C > 55.0°C 安全阈值，需人工遥操作确认
5. M4 拧螺丝渐进激活与验真 -> {'activated_files': ['SKILL.md(44 chars)', 'references/metric_torque.json(33 chars)'], 'executed': True, 'verdict': 'verified_complete', 'target_nm': 1.4, 'observed_nm': 1.38}
```

请重点对照第 2、4、5 行输出：在场景 A 中，由于当前机械臂末端挂载的是电动扭矩批头（`torque_driver`），`fold-garment` 在打分前就被物理前置条件移出候选集，避免了拿电批去扯T恤的荒唐事故；在场景 C 中，即便 `pour-liquid` 的正文与黏度表已加载进上下文，面对 `78.0°C` 的滚烫热水且无人类精确摘要批准，执行器依然稳稳挂起并转交人工确认（详见 [13 · 人机协同](../01-核心章节/13-人机协同.md)）；在场景 D 中，运行时仅按需加载了 `44` 字符的主流程与 `33` 字符的公制扭矩表，就精确完成了 `M4` 螺丝的扭矩与旋入角双重闭环验收！

---

## 6. 具身连接点：从本章通往机器人技术栈

本章所构建的模块化技能包与渐进披露运行时，直接连通机器人学中的动作原语库、接触力控与高层任务规划体系：

- **从 `SKILL.md` 规程到参数化运动原语（Parameterized Action Primitives）**：高层技能包输出的抓取刚度、倾倒角速度与寻孔柔顺参数，在底层转化为三维刚体空间 $SE(3)$ 轨迹与阻抗控制律，详见 [01 · 刚体运动学、SO(3)/SE(3) 李群与空间几何](../../embodied-core/02-Spatial-Pose-and-Lie-Groups.md) 及 [03 · 交互与动作空间](./03-交互与动作空间.md)。
- **从确定性 `scripts/` 到 ROS 2 Action 闭环状态机**：包内确定性前后置检查在真机上对应 ROS 2 Action Server 的 Goal 准入校验、周期 Feedback 监控与 Result 物理验收，详见 [03 · ROS 2、DDS 通信与控制系统](../../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md) 与 [06 · MCP 通信与状态工程](./06-MCP通信与状态工程.md)。
- **织物与可变形体接触仿真评测**：在上线 `fold-garment` 或 `pour-liquid` 技能包前，如何构建可复现接触动力学评测夹具执行六层门禁，详见 [05 · MuJoCo 与 MJX 接触动力学仿真](../../embodied-core/10-MuJoCo-Contact-Dynamics-and-MJX.md) 与 [06 · Isaac Lab 大规模并行仿真](../../embodied-core/11-Isaac-Lab-Parallel-Sim-and-Randomization.md)。
- **神经网络动作块技能嵌入**：当某项高频技能内化为扩散策略（Diffusion Policy）或 ACT 权重检查点时，技能包目录可作为该策略的元数据契约、标定参数与安全包络容器，详见 [09 · 模仿学习：ACT 与扩散策略](../../embodied-core/14-Visuomotor-Imitation-ACT-and-Diffusion.md)。

---

## 7. 常见误区

- **把渐进披露仅仅理解成“把 `description` 写得越短越好”**：过度删减摘要会丢失关键的负向排除条件（如“不用于热液/不处理构建失败”），导致误触发率飙升；真正的节省来自将长篇正文与分支参数表按需懒加载。
- **混淆“调用资格（Eligibility）”与“相关性得分（Relevance）”**：把禁止模型隐式调用或硬件未就绪的技能留在池子里一起打分排序，导致越权触发或因禁用项缺分引发路由异常。
- **误以为“技能包激活或配置了 `allowed-tools`”就等同于沙箱安全**：`SKILL.md` 进入上下文只提供方法指导，`allowed-tools` 只省去本轮确认弹窗，既不剔除模型其他工具能力，也不替代文件路径围栏与高危动作精确摘要审批。
- **只复制单个 `SKILL.md` 文件而丢弃目录结构与字节清单**：导致伴随参考表、确定性校验脚本缺失，或 CRLF 换行漂移与篡改无法通过原始字节 SHA-256 清单检出。
- **在覆盖升级或卸载技能包时使用宽泛通配符暴力删目录**：未核对旧 `manifest` 文件所有权与原始哈希，误删用户在目录内新增的本地标定记录或兄弟技能包。

---

## 小结

- **三级渐进式披露**将技能开销拆解为“常驻单行元数据摘要（Tier 1）$\to$ 命中后加载 `SKILL.md` 核心流程（Tier 2）$\to$ 按条件读取 `references/` 与调用确定性 `scripts/`（Tier 3）”，在数百技能规模下可节省超过 `90%` 的无效上下文占用并显著提升选工具信噪比。
- **有界运行时契约**严格执行：物理树防符号链接扫描、显式作用域去重、**先过滤调用资格与硬件前置条件再做阈值与领先差（Margin）路由**，以及规范相对路径防逃逸加载。
- **权限与交付隔离**坚守“激活规程绝不授予动作权限”，对高危物理动作（如高温液体倾倒）强制绑定请求摘要人工确认，对装配动作（如拧螺丝）由确定性脚本执行力矩与转角双重后置验真，并通过六层评测门禁与带提交点的升级状态机保障长期可靠演进。

---

## 练习与参考答案

1. **为什么当智能体扩展到 200 个技能时，一次性把所有完整规程塞进系统提示词会导致“成本爆炸”与“准确率下降”双输？三级渐进式披露是如何用两阶段预算公式解决这一矛盾的？**
   - **参考答案**：全量硬塞会使每轮固定消耗十余万 Token，不仅推高首字延迟、挤爆边缘显存，还会因大量相似动词的注意力串扰稀释有效信号。三级渐进式披露将预算拆分为常驻目录预算 $B_{\text{catalog}} = \sum c_i$（仅放含正负触发边界的单行摘要）与活跃工作预算 $B_{\text{active}} = \sum b_j + \sum r_k$（仅对唯一胜出技能加载 `SKILL.md` 及当前命中的分支参考表），使上下文始终保持高信噪比与可控开销。
2. **假设技能 `emergency-homing` 与当前用户语句的语义相关性高达 `0.91`，但宿主策略将其标记为“禁止模型隐式调用（仅限人类显式触发）”；而另一技能 `inspect-joint` 得分为 `0.68` 且允许模型调用。路由器应如何处理？若两个合格技能分别得分 `0.71` 与 `0.66`（设定 `min_margin = 0.10`）又该如何处置？**
   - **参考答案**：运行时必须严格遵循“**调用资格过滤先于相关性排名**”原则：先将无模型隐式调用资格的 `emergency-homing` 移出候选集，再在合格集合中选出满足阈值的 `inspect-joint`。而在第二问中，两个合格技能的分差仅为 `0.05 < 0.10`，低于最小安全领先差，路由器必须返回 `ask_clarification` 请求用户澄清真实意图，绝不能按字典序强行替用户二选一。
3. **在机器人“拧螺丝技能包（`fasten-screw`）”中，为什么不能只让大模型阅读 `SKILL.md` 后凭文字汇报“已锁紧”，而必须配合 `references/` 扭矩表与确定性验收逻辑同时检查峰值扭矩和旋入转角？**
   - **参考答案**：大模型不擅长精确物理数值记忆且易产生开环幻觉；即便接入真实扭矩传感器，若螺丝在孔口发生斜拧卡死（Cross-threading），反作用力矩同样会提前达到额定值（如 `M4` 的 `1.4 N·m`）。通过按规格懒加载标准扭矩表，并用确定性代码同时断言“峰值扭矩落在公差带内且累计旋入转角 `>= 540°`”，才能可靠拦截斜拧假到位故障。
4. **为什么说“加载并激活 `SKILL.md` 绝不等于授予系统执行权限”？在覆盖升级旧版技能包目录时，应如何避免误删用户本地修改过的文件？**
   - **参考答案**：`SKILL.md` 与 `references/` 只是指导模型如何规划步骤的方法文本，外部输入还可能夹带间接提示注入；真正的执行安全必须由能力池裁剪、精确路径/网络白名单、绑定完整参数哈希的人工批准记录（如拦截未获批的 `> 55°C` 热水倾倒）及进程/运动学沙箱独立把关。升级清理废弃文件时，必须对比旧版 `manifest` 登记路径与当前磁盘文件原始字节 SHA-256 哈希，仅移除“确属旧包所有且原字节分毫无改”的文件，将其余变动文件保留交人工复核。

---

## 参考与来源

- Anthropic / Open Standard. *Agent Skills Specification & Evaluating Skill Output Quality* (`agentskills.io`).
- Wegner, D. M. (1987). *Transactive Memory: A Contemporary Analysis of the Group Mind* (认知科学元记忆与外部索引理论). Springer.
- Gawande, A. (2009). *The Checklist Manifesto: How to Get Things Right* (高可靠外科与航空标准核查单工程学). Metropolitan Books.
- 站内延伸衔接：[01 · 上下文工程](./01-上下文工程.md) · [07 · 工具授权与发布治理](./07-工具授权与发布治理.md) · [12 · 异常处理和恢复](../01-核心章节/12-异常处理和恢复.md) · [评测与实验管理](../../llm-engineering/06-评测与实验管理.md)
