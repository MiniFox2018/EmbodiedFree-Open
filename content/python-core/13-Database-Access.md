# 13 · 数据库访问、事务契约与具身实验存储全景

> **学习目标**：从零掌握关系型数据库基础与 Python DB-API 2.0 六步访问模型，熟练使用内置 `sqlite3` 完成建表约束（`PRIMARY KEY`、`UNIQUE`、`NOT NULL`、`CHECK`）、CRUD 增删改查与 `sqlite3.Row` 读取；严守参数化查询（`?`）防 SQL 注入铁律与 ACID 事务原子回滚契约；掌握大结果集游标流式拉取、现代 SQLAlchemy 2.0 核心范式（防范 N+1 查询与迁移审查），并建立具身智能“关系型元数据索引 + HDF5 / Zarr / Parquet / MCAP 轨迹容器”的全景存储架构能力。

> **前置建议**：无需任何数据库或 SQL 基础。建议先熟悉文件读写、JSON/CSV 局限性、异常处理与 `with` 上下文管理器，可参考[08 · 文件、目录、CSV、JSON 与二进制](./08-File-Handling.md)与[09 · 异常、断言与调试](./09-Exceptions-and-Debugging.md)。

---

## 1. 为什么几千个散乱 JSON 会失控？从“卡片柜与胶片仓”认识数据库

### 1.1 散装文件的三大工程崩溃时刻

在第 08 章学会读写 `JSON` 和 `CSV` 后，几乎每位同学在刚开始做机器人实验时，都会自然而然地用文件夹管理记录：`episode_0001.json`、`episode_0002_retry.json`、`eval_summary_final_v3.csv`……当实验只有几十次时，这套土办法看似轻松愉快；可一旦你的双臂遥操作数据集突破 **10,000 条演示回合（Episodes）**，灾难就会接踵而至：

1. **多条件检索慢如大海捞针**：你想找出*“所有由策略 `v2.1` 执行、任务是抓红色马克杯、成功完成且耗时少于 `6.0` 秒的回合”*——没有索引，Python 只能挨个打开一万个 JSON 文件逐一解析比对（时间复杂度 `O(n)` 且伴随海量小文件磁盘寻道开销）。
2. **多进程并发写入直接撞毁文件**：当两台评测进程同时往同一个 `summary.csv` 末尾追加结果时，操作系统不保证文本行级互斥，两行字符极易交错混写成乱码，整份表格当场报废。
3. **断电或报错留下“半截脏账”**：代码刚改完明细文件，还没来得及更新总计数字典就因断电或异常退出，从此两份文件的数据永远对不上账。

**关系型数据库（Relational Database）**正是人类计算机工业历经半个世纪锤炼出的解药：它用严格校验的结构化表格、毫秒级 `O(log n)` B-Tree 索引、并发锁以及“要么全成功、要么全撤销”的事务日志，彻底终结了散装文件的混乱。

### 1.2 跨学科隐喻：图书馆检索卡片柜 ＋ 高密度冷库胶片仓

在具身智能系统中，数据库扮演着什么角色？最精准的心智模型是**国家级影像档案馆的双层架构**：

- **前厅的“结构化检索卡片柜”（关系型数据库：`SQLite` / `PostgreSQL`）**：每张卡片格式严谨统一，记录着每条机器人轨迹的编号、自然语言指令、采集时间、机械臂型号、是否成功、总耗时以及**对应的轨迹文件存放路径**。馆员通过分类索引，能在 1 毫秒内从百万张卡片里精准抽出符合任意组合条件的实验清单。
- **后院的“恒温高密度冷库胶片仓”（科学张量与流媒体容器：`Zarr` / `HDF5` / `Parquet+MP4` / `MCAP`）**：几百兆的高频关节角度张量与多路高清相机视频流绝不硬塞进卡片格子里，而是紧致打包存放在后院冷库中，训练模型时按卡片柜给出的坐标直接高速批量读取！

### 1.3 Python DB-API 2.0：一套接口通吃主流关系型数据库

对零基础学习者而言，Python 数据库生态有一个天大的好消息：官方早在 **PEP 249（Python Database API Specification v2.0）** 中制定了统一的访问标准。无论你今天学习零配置内置的 `sqlite3`，还是未来连接大型服务器级的 `PostgreSQL`（如 `psycopg`）或 `MySQL`，核心交互流程都严格遵循相同的**六步契约**：

1. **建立连接（`connect`）**：打开通往数据库文件或网络服务的通信管道（`Connection`）；
2. **获取游标或会话（`Cursor` / `Session`）**：拿到执行查询与遍历结果的工作句柄；
3. **发送参数化 SQL 语句（`execute`）**：将“SQL 语法指令”与“纯数据参数”分离提交；
4. **读取或修改记录（`fetchone` / `fetchmany` / 迭代）**：按需提取结果行；
5. **提交或回滚事务（`commit` / `rollback`）**：确认整组修改永久落盘，或在出错时一键恢复原状；
6. **关闭释放连接（`close`）**：归还文件句柄或网络连接池资源。

---

## 2. 零配置内置利器 `sqlite3` 与 SQL 核心手把手入门

### 2.1 认识数据表、四大守护约束与 `CREATE TABLE`

Python 标准库自带了 **`sqlite3` 模块**——它无需安装任何外部软件、无需启动后台数据库服务器，整座功能完备的 SQL 数据库就是一个普通的单文件（如 `experiments.db`），甚至可以直接传入特殊名字 **`":memory:"`** 在内存中秒开一座实验库（程序结束自动清空，极适合教学演练与高速单元测试）！

关系型数据库把数据组织成二维的**表（Table）**：每一列（Column / 字段）有固定的名字与类型（SQLite 核心支持 `INTEGER` 整数、`REAL` 浮点数、`TEXT` 文本字符串、`BLOB` 二进制字节、`NULL` 空值）；每一行（Row / 记录）代表一条具体的业务实体。

更重要的是，建表时我们可以用 **SQL（结构化查询语言）** 立下四道铁面无私的**完整性约束（Constraints）**，把脏数据挡在门外：

- **`PRIMARY KEY`（主键）**：整张表每行唯一的数字或编码身份证，自带高速索引；
- **`NOT NULL`（非空约束）**：强制必填字段，一旦试图写入 Python 的 `None` 就会立刻报错拦截；
- **`UNIQUE`（唯一约束）**：保证该列绝不出现重复值（如防止同一个轨迹文件被重复入库两次）；
- **`CHECK (...)`（业务规则校验）**：自定义布尔表达式守门员，例如 `CHECK (duration_s > 0.0)` 绝不允许负数耗时混入数据集！（此外还有关联两张表的 `FOREIGN KEY` 外键约束，在 SQLite 中可通过执行 `PRAGMA foreign_keys = ON` 激活外键级联保护。）

### 2.2 完整 CRUD（增删改查）与 `sqlite3.Row` 实战

数据库最基础的四项操作统称为 **CRUD**：**C**reate（`INSERT` 插入）、**R**ead（`SELECT` 查询）、**U**pdate（`UPDATE` 修改）与 **D**elete（`DELETE` 删除）。让我们在一段零依赖代码中把建表与 CRUD 一次跑通：

```python
from contextlib import closing
import sqlite3

# closing(...) 确保离开 with 缩进块时自动调用 conn.close() 彻底释放连接！
with closing(sqlite3.connect(":memory:")) as conn:
    # 将行工厂设为 sqlite3.Row：查询结果不仅支持下标，还能像字典一样按列名读取！
    conn.row_factory = sqlite3.Row

    # 1. 建表（CREATE TABLE IF NOT EXISTS 保证重复运行也不会报“表已存在”错误）
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS episodes (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            ep_code     TEXT    UNIQUE NOT NULL,
            task_name   TEXT    NOT NULL,
            success     INTEGER NOT NULL CHECK (success IN (0, 1)),
            duration_s  REAL    NOT NULL CHECK (duration_s > 0.0)
        )
        """
    )

    # 2. C - 插入数据：单条用 execute，批量多条用 executemany
    conn.executemany(
        "INSERT INTO episodes (ep_code, task_name, success, duration_s) VALUES (?, ?, ?, ?)",
        [
            ("ep_001", "pick_cube", 1, 4.2),
            ("ep_002", "pick_cube", 0, 8.5),
            ("ep_003", "open_drawer", 1, 5.1),
        ],
    )

    # 3. U - 更新数据（铁律：UPDATE 必须带精确的 WHERE 条件，否则会改掉整张表！）
    conn.execute(
        "UPDATE episodes SET duration_s = ? WHERE ep_code = ?",
        (4.0, "ep_001"),
    )

    # 4. D - 删除数据（清理作废回合 ep_002）
    conn.execute("DELETE FROM episodes WHERE ep_code = ?", ("ep_002",))
    conn.commit()  # 显式提交事务，使上述增删改正式生效

    # 5. R - 条件查询与排序读取
    rows = conn.execute(
        """
        SELECT ep_code, task_name, duration_s
        FROM episodes
        WHERE success = ?
        ORDER BY duration_s ASC
        """,
        (1,),
    ).fetchall()

    for r in rows:
        print(f"回合={r['ep_code']} | 任务={r['task_name']} | 耗时={r['duration_s']:.1f}s")
```

运行输出清晰明了：

```text
回合=ep_001 | 任务=pick_cube | 耗时=4.0s
回合=ep_003 | 任务=open_drawer | 耗时=5.1s
```

### 2.3 关系型数据库的灵魂：外键关联（`JOIN`）与索引加速（`INDEX`）

为什么它叫“**关系型**”数据库？因为真实系统不会把“机械臂机身档案（自由度数、固件版本）”在每一万条轨迹记录里重复抄写一万遍——那样既浪费空间，升级一次固件还得改一万行！正确的做法是拆成两张表：一张存硬件档案（父表 `robots`），另一张存实验回合（子表 `runs`），只存一个指向硬件编号的**外键（`FOREIGN KEY`）**，查询时用 **`JOIN`（连接）**按需拼合，并为高频搜索列建立 **`INDEX`（B-Tree 索引）**：

```python
from contextlib import closing
import sqlite3

with closing(sqlite3.connect(":memory:")) as conn:
    conn.execute("PRAGMA foreign_keys = ON")  # 关键：在 SQLite 中显式开启外键完整性强制检查！
    conn.executescript(
        """
        CREATE TABLE robots (
            robot_id TEXT PRIMARY KEY,
            dof      INTEGER NOT NULL
        );
        CREATE TABLE runs (
            run_id   INTEGER PRIMARY KEY,
            robot_id TEXT NOT NULL REFERENCES robots(robot_id),
            score    REAL NOT NULL
        );
        -- 为高频过滤列建立 B-Tree 索引：百万行按 robot_id 查找从全表扫描降为 O(log n)！
        CREATE INDEX IF NOT EXISTS idx_runs_robot ON runs(robot_id);
        """
    )
    conn.execute("INSERT INTO robots VALUES (?, ?)", ("aloha_dual", 14))
    conn.execute("INSERT INTO runs VALUES (?, ?, ?)", (1, "aloha_dual", 0.92))
    conn.commit()

    # INNER JOIN 将两张表按共同的 robot_id 拼成宽视图返回
    joined = conn.execute(
        """
        SELECT runs.run_id, robots.robot_id, robots.dof, runs.score
        FROM runs
        INNER JOIN robots ON runs.robot_id = robots.robot_id
        """
    ).fetchone()
    print(f"关联查询结果 -> 回合#{joined[0]} | 机型={joined[1]} ({joined[2]}自由度) | 得分={joined[3]}")
```

---

## 3. 安全铁律：参数化查询（`?`）如何根除 SQL 注入与引号崩溃

仔细看上一节的每一句 `execute`，我们都没有把变量直接塞进 SQL 字符串里，而是写了问号 **`?` 占位符**，再把真实数据装进元组作为第二个参数传进去（注意：**只有一个参数时必须写成单元素元组 `(1,)`，漏掉逗号就不是元组了！**）。

初学者最常问：*“我第 01 章刚学会超级好用的 `f-string`，为什么不能直接写 `f"SELECT * FROM episodes WHERE task_name = '{task}'"`？”*

因为**用字符串拼接 SQL 会同时引爆“语法崩溃”与“致命安全漏洞（SQL 注入）”两颗炸弹**！

- **日常炸弹（单引号语法崩溃）**：假设遥操作员录入的任务描述里恰好带一个英文撇号，比如 `task = "pick user's cup"`。一旦用 `f-string` 拼接，生成的语句就变成了 `WHERE task_name = 'pick user's cup'`——中间多出来的单引号直接截断了字符串，SQLite 当场抛出 `OperationalError: near "s": syntax error`！
- **毁灭级炸弹（SQL 注入攻击 SQL Injection）**：如果外部攻击者在搜索框里故意输入一段精心构造的文本 `"' OR '1'='1"`，拼接后的 SQL 竟然变成了：

```sql
-- 灾难现场：f-string 把外部数据当成了 SQL 逻辑关键字执行！
SELECT * FROM episodes WHERE task_name = '' OR '1'='1'
```

由于 `'1'='1'` 永远为真，`WHERE` 过滤瞬间彻底失效，整张表的全部私密记录被洗劫一空；若对方传入恶意多语句甚至可能删库篡改！

而使用**参数化查询（Parameterized Query）**时，数据库引擎的工作机制截然不同：**它先把含 `?` 的 SQL 模板编译成固定锁死的语法结构树，再把元组里的参数当作 100% 纯粹的字面值填入槽位**——参数里哪怕写满单引号、分号或 `OR '1'='1'`，也只会被当成普通字符串去比对名字叫不叫这个怪名字，绝无可能篡改 SQL 逻辑！我们用代码亲手验证：

```python
from contextlib import closing
import sqlite3

with closing(sqlite3.connect(":memory:")) as conn:
    conn.execute("CREATE TABLE notes (id INTEGER PRIMARY KEY, tag TEXT)")
    # 含单引号的合法业务文本：用 ? 绑定丝滑写入，绝不报引号错！
    conn.execute("INSERT INTO notes (tag) VALUES (?)", ("robot's_left_gripper",))
    conn.commit()

    # 模拟恶意注入字符串：在参数化查询面前沦为普通文本，查出 0 条记录，稳如泰山！
    malicious_input = "' OR '1'='1"
    leaked = conn.execute(
        "SELECT tag FROM notes WHERE tag = ?", (malicious_input,)
    ).fetchall()
    print("恶意注入查出的行数:", len(leaked))  # 0

    normal = conn.execute(
        "SELECT tag FROM notes WHERE tag = ?", ("robot's_left_gripper",)
    ).fetchone()
    print("含撇号文本安全读出:", normal[0])      # robot's_left_gripper
```

> **多数据库占位符小贴士**：`sqlite3` 支持位置问号 `?` 和字典命名占位符 `:key`（如 `WHERE tag = :t` 配 `{"t": val}`）；而未来使用 PostgreSQL 的 `psycopg` 驱动时，它的参数化占位符长成 `%s`——注意那依然是传第二个元组参数 `cur.execute("... WHERE id = %s", (uid,))`，**千万不要写成 Python 字符串取模 `"..." % uid`**！核心铁律放之四海皆准：**SQL 语法骨架与数据载荷永远分离。**

---

## 4. 事务（Transaction）与 ACID 原子性契约

在真实工程中，一次完整的业务动作往往需要连续修改两三张表。例如：每当机械臂完成一轮新评测，既要向 `episodes` 表插入单回合详情，又要向 `model_summary` 表累加该策略的总测试次数。

如果第一条 `INSERT` 成功了，第二条 `UPDATE` 却因为触发了约束错误、磁盘满或进程崩溃而失败，怎么办？这就是数据库最伟大的发明——**事务（Transaction）**登场的时刻。事务提供著名的 **ACID 契约**（原子性 Atomicity、一致性 Consistency、隔离性 Isolation、持久性 Durability），其中对程序员最核心的承诺就是**原子性：“同一事务内的多步写入是一个不可分割的原子，要么全部成功生效（`commit`），要么在任何一步出错时时光倒流、全部撤销回起点（`rollback`），绝不留下半截脏数据！”**

> **细抠 Python `sqlite3` 连接对象的易错细节**：很多教程会写 `with sqlite3.connect("a.db") as conn:`。请注意：在 `sqlite3` 中，`conn` 自带的上下文管理器只负责**“块正常结束时自动 `commit()`、块抛异常时自动 `rollback()`”**，它**并不会自动关闭数据库连接**！因此在函数内管理显式事务时，用外层 `closing(sqlite3.connect(...))` 管关闭、内层 `with conn:`（或显式 `try ... commit() / except ... rollback()`）管事务边界，是最干净无死角的工程范式：

```python
from contextlib import closing
import sqlite3

with closing(sqlite3.connect(":memory:")) as conn:
    conn.execute("CREATE TABLE ledger (model TEXT PRIMARY KEY, runs INTEGER CHECK (runs >= 0))")
    conn.execute("CREATE TABLE logs (id INTEGER PRIMARY KEY, msg TEXT NOT NULL)")
    conn.execute("INSERT INTO ledger VALUES ('act_v1', 10)")
    conn.commit()

    # 故意制造一场半途失败的多步更新，检验事务原子回滚！
    try:
        conn.execute("INSERT INTO logs (msg) VALUES (?)", ("新增第 11 轮评测日志",))
        # 第二步故意传入违反 CHECK (runs >= 0) 的非法负数 -5，触发 IntegrityError！
        conn.execute("UPDATE ledger SET runs = ? WHERE model = ?", (-5, "act_v1"))
        conn.commit()
    except sqlite3.IntegrityError as err:
        conn.rollback()  # 一键时光倒流：把刚才第一步已写入的 logs 也彻底撤销！
        print("检测到数据违约，事务已安全回滚:", err)

    log_count = conn.execute("SELECT COUNT(*) FROM logs").fetchone()[0]
    curr_runs = conn.execute("SELECT runs FROM ledger WHERE model = 'act_v1'").fetchone()[0]
    print(f"回滚后账本核验 -> 日志条数={log_count}, 模型计数={curr_runs}")
    # 输出: 日志条数=0, 模型计数=10 —— 滴水不漏，毫无脏残留！
```

---

## 5. 海量结果集流式读取与生产数据库边界

### 5.1 内存防爆铁律：拒绝对大表无脑 `.fetchall()`

在学习小例子时，随手调 `.fetchall()` 把所有结果转成列表很方便；但如果你的机器人遥测异常表经过一个月运行积累了 **500 万行**，写下一句 `conn.execute("SELECT * FROM telemetry").fetchall()`，Python 会在一瞬间试图把 500 万个元组全部塞进内存，轻则卡顿数秒，重则直接触发 `MemoryError` 撑爆边缘计算盒内存！

面对大规模数据表，请恪守三条黄金工程习惯：

1. **把过滤与聚合计算下推给数据库引擎**：想算成功率均值或筛选高误差回合，直接写 SQL 的 `WHERE`、`GROUP BY`、`COUNT()`、`AVG()`——数据库底层用紧凑 C 代码与索引瞬间算完，只把最终那几行统计数字传回 Python，绝不“把百万行全拉进 Python 再写 `for` 循环过滤”。
2. **直接迭代游标（`for row in cursor:`）或用 `fetchmany(size)` 分批流式消费**：每次只在内存驻留一小批记录，处理完一批即释放一批：

```python
from contextlib import closing
import sqlite3

with closing(sqlite3.connect(":memory:")) as conn:
    conn.execute("CREATE TABLE steps (step_id INTEGER PRIMARY KEY, torque REAL)")
    conn.executemany("INSERT INTO steps (torque) VALUES (?)", [(float(i),) for i in range(7)])
    conn.commit()

    cursor = conn.execute("SELECT step_id, torque FROM steps ORDER BY step_id")
    # 每次只从游标拉取最多 3 行作为一个微批次（Micro-batch），内存占用恒定为 O(batch_size)！
    while batch := cursor.fetchmany(3):
        ids = [r[0] for r in batch]
        print("流式分批处理 step_id:", ids)
```

终端依次打印三个微批次，哪怕总表有上千万行，Python 内存里同一时刻也只驻留 3 行数据：

```text
流式分批处理 step_id: [1, 2, 3]
流式分批处理 step_id: [4, 5, 6]
流式分批处理 step_id: [7]
```

### 5.2 从单机 `SQLite` 到中心化 `PostgreSQL` 与文档存储

在实际研发阶段如何选择数据库引擎？

- **`SQLite`（本地单文件首选）**：零配置、跨平台单文件拷贝即可备份，极其适合个人工作站实验追踪、边缘机器人机载配置与中小型评测库（提示：当存在单写多读并发时，连接后执行一句 `PRAGMA journal_mode=WAL;` 开启预写式日志模式，可显著减少读写互锁等待）。
- **`PostgreSQL`（团队中心化并发首选）**：当实验室有 20 台遥操作采集工位和 GPU 训练节点需要通过局域网**同时高频并发写入**同一座中心实验注册库时，单文件的 SQLite 写锁不再适用，应升级为客户端/服务器架构的 `PostgreSQL`。在生产连接中切记两条底线：① **绝不在源码中硬编码数据库密码**（一律从环境变量或密钥管理服务读取）；② **使用连接池（Connection Pool）**复用长连接并设置查询超时（`statement_timeout`），避免每次请求反复经历昂贵的 TCP 与鉴权握手。
- **非关系型文档数据库（如 `MongoDB`）边界**：当存储对象是层级深浅不一、字段随硬件改版频繁增减的异构传感器标定 JSON 树时，文档库允许按文档（BSON）存取并通过如 `$set` 等局部更新操作符修改嵌套字段。但请牢记：**“无固定表结构（Schema-less）”绝不等于“不需要数据契约”**——写入前依然应在 Python 应用层用 `Pydantic` 或 `dataclass` 严格校验字段类型与物理量纲！

---

## 6. ORM 思想与现代 SQLAlchemy 2.0 核心范式

### 6.1 为什么引入 ORM？它的收益与“N+1 查询风暴”陷阱

当项目包含十几张关联表时，到处手写冗长的 SQL 字符串容易出现列名拼写错误且缺乏编辑器自动补全。**ORM（Object-Relational Mapping，对象关系映射）**应运而生：它把数据库里的“表”映射为 Python 的“类”，把“一行记录”映射为一个带类型注解的“Python 对象”。

但成熟工程师从不把 ORM 当作逃避 SQL 的拐杖，因为滥用 ORM 有两大著名暗礁：

1. **抽象泄漏与索引盲区**：无论 Python 代码写得多优雅，如果在百万行表的无索引列上做过滤，底层生成的 SQL 一样会触发全表扫描；性能调优永远要开启 SQL 日志查看真实查询计划（`EXPLAIN`）。
2. **头号性能杀手——N+1 查询风暴（N+1 Query Problem）**：假设一个实验批次 `Run` 关联了多条轨迹 `Episode`。你先执行 **1** 条查询拿到了 `100` 个 `Run` 对象，随后写循环 `for run in runs: print(len(run.episodes))`。在默认的惰性加载（Lazy Loading）下，每次点开 `.episodes` 属性，ORM 都会偷偷向数据库再发一条 `SELECT ... WHERE run_id = ?`——结果短短两行循环竟在网络上连发了 **`1 + 100 = 101` 次数据库请求**！解决之道是显式指定预加载策略（如 SQLAlchemy 的 `selectinload` 或 `joinedload`），用 1～2 条批量 SQL 一次性带回关联数据。

### 6.2 现代 SQLAlchemy 2.0 声明式模型与迁移纪律

Python 生态最主流的工业级数据库工具链是 **SQLAlchemy**（注：以下示意代码依赖第三方包，在本地环境需先执行 `python3 -m pip install sqlalchemy` 安装；下一节的综合实战则使用内置 `sqlite3` 可直接运行）。请注意区分版本演进：早期 1.x 教程常见的 `session.query(User)` 已属旧式写法，**现代 SQLAlchemy 2.0 全面采用强类型 `Mapped` 声明式模型配合 `select()` 语句与短生命周期 `Session` 上下文**：

```python
# 现代 SQLAlchemy 2.0 标准范式示意（运行需安装 sqlalchemy>=2.0）
from sqlalchemy import String, create_engine, select
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column


class Base(DeclarativeBase):
    pass


class RobotRun(Base):
    __tablename__ = "robot_runs"

    id: Mapped[int] = mapped_column(primary_key=True)
    run_tag: Mapped[str] = mapped_column(String(64), unique=True)
    success_rate: Mapped[float]


# create_engine 内部自带连接池（生产环境常配 pool_pre_ping=True 自动剔除断连句柄）
engine = create_engine("sqlite:///:memory:")
Base.metadata.create_all(engine)

# Session 是单次任务的工作单元（Unit of Work），切勿做成永不关闭的全局变量！
with Session(engine) as session:
    session.add(RobotRun(run_tag="dp_pusht_seed42", success_rate=0.88))
    session.commit()

with Session(engine) as session:
    stmt = select(RobotRun).where(RobotRun.success_rate >= 0.80)
    top_runs = session.scalars(stmt).all()
```

此外，当线上或团队共享数据库的表结构随研发迭代需要加列、改约束时，切忌手敲野生 SQL 直接改线上库，而应使用 **Alembic** 等版本化数据库迁移（Schema Migration）工具。请牢记**迁移人工审查铁律**：自动生成的迁移脚本只是起点，执行前必须人工核查是否会导致大表长时间锁表、新增 `NOT NULL` 列是否提供了历史行默认回填策略，以及回滚脚本是否真正可逆。

---

## 7. 具身智能多模态轨迹存储选型全景

现在，让我们站在真实具身智能实验室的数据架构师高度，回答一个核心工程问题：**采集一万条双臂灵巧操作或人形行走数据时，为什么绝对不能把高频关节张量和相机画面一行行塞进 SQLite，那到底该怎么存？**

算一笔简单的物理带宽账：假设双臂机器人以 `50 Hz` 采集 14 维关节状态与动作，同时配 3 路 `640x480` 相机，每条演示长 20 秒（1,000 帧）。10,000 条轨迹就是 **1,000 万帧多模态张量，总原始体积高达数 TB**！关系型数据库是为“高选择性结构化检索与事务一致性”设计的，不是为流式吞吐几 TB 连续浮点张量与视频编码设计的。

现代具身智能工业界标准采用 **“关系型元数据账本 + 专用多模态轨迹容器”** 协同架构，五大核心组件分工如下表所示：

| 存储技术 / 格式 | 核心角色定位 | 最擅长的具身数据类型 | 典型代表框架与工程优势 |
| :--- | :--- | :--- | :--- |
| **`SQLite` / `PostgreSQL`** | **结构化实验账本与检索大脑** | 任务自然语言指令、硬件型号、超参种子、成功率、耗时及**外部轨迹文件路径与帧区间索引** | 实验注册中心（Experiment Registry）；支持毫秒级多条件 SQL 过滤、事务防脏账与精确切分训练子集 |
| **`HDF5`（`.hdf5`）** | **层级式单回合科学容器** | 中小规模演示轨迹的 `/observations/qpos`、`/action` 与压缩图像字节 | **ACT / ALOHA** 经典格式；单文件目录树结构直观，按回合切片读取极方便 |
| **`Zarr`** | **分块高并发张量仓库** | 大规模多维状态、动作与特征张量（切分为独立压缩 Chunks） | **Diffusion Policy** 标准格式；支持多进程 DataLoader 无锁高并发读取与云端对象存储流式加载 |
| **`Parquet` + `MP4`** | **现代开放具身数据集标准** | `Parquet` 列式表存高频低维状态/动作时间戳；`MP4` 硬件编码存多路视频流 | **HuggingFace LeRobot** 标准格式；视频压缩比极高（省 90%+ 空间），列式表支持极速跨回合扫描 |
| **`MCAP`（`.mcap`）** | **机载多传感器原始录包容器** | 异步不同频的激光雷达点云、200 Hz IMU、TF 坐标树与原始相机流 | **ROS 2 默认新一代 Bag 格式**；按纳秒时间戳追加写入、抗断电损坏，采集后再离线清洗转入 LeRobot / Zarr |

看懂这张全景图，你未来搭建机器人数据底座时就有了清晰的章法：**真机实时录制用 `MCAP` → 离线对齐切分后将张量与视频存入 `Parquet + MP4` 或 `Zarr` → 同时在 `SQLite / PostgreSQL` 账本中原子登记每条轨迹的元数据卡片与文件路径！**

---

## 8. 综合实战：构建零依赖机器人抓取实验账本（Experiment Registry）

下面，我们仅使用 Python 内置标准库 `sqlite3`（内存库 `:memory:`，无需安装任何外部依赖即可直接运行），亲手构建一套完整的**机器人抓取实验注册与统计中心**：涵盖建表约束、`?` 参数化防注入、跨表原子事务保护与回滚验证，以及按任务分组的 SQL 聚合报表！

```python
from contextlib import closing
import sqlite3


def init_registry(conn: sqlite3.Connection) -> None:
    """初始化实验回合明细表与策略统计汇总表。"""
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS policy_stats (
            policy_ver   TEXT PRIMARY KEY,
            total_eps    INTEGER NOT NULL DEFAULT 0 CHECK (total_eps >= 0)
        );

        CREATE TABLE IF NOT EXISTS grasp_episodes (
            ep_uid       TEXT PRIMARY KEY,
            task_prompt  TEXT NOT NULL,
            policy_ver   TEXT NOT NULL,
            success      INTEGER NOT NULL CHECK (success IN (0, 1)),
            duration_s   REAL NOT NULL CHECK (duration_s > 0.0),
            dataset_uri  TEXT UNIQUE NOT NULL
        );
        """
    )


def register_episode(
    conn: sqlite3.Connection,
    *,
    ep_uid: str,
    task_prompt: str,
    policy_ver: str,
    success: bool,
    duration_s: float,
    dataset_uri: str,
) -> bool:
    """在单个原子事务中登记回合明细并同步更新策略累计评估数。"""
    try:
        # 1. 确保策略名存在于汇总表（INSERT OR IGNORE 幂等初始化）
        conn.execute(
            "INSERT OR IGNORE INTO policy_stats (policy_ver, total_eps) VALUES (?, 0)",
            (policy_ver,),
        )
        # 2. 先累加策略总场次
        conn.execute(
            "UPDATE policy_stats SET total_eps = total_eps + 1 WHERE policy_ver = ?",
            (policy_ver,),
        )
        # 3. 再插入单回合明细（若此处违反 CHECK 或 UNIQUE 约束，第 2 步的 +1 必须一同回滚！）
        conn.execute(
            """
            INSERT INTO grasp_episodes
                (ep_uid, task_prompt, policy_ver, success, duration_s, dataset_uri)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (ep_uid, task_prompt, policy_ver, int(success), duration_s, dataset_uri),
        )
        conn.commit()
        return True
    except sqlite3.IntegrityError as exc:
        conn.rollback()
        print(f"[事务已回滚] 拒绝脏数据 ep_uid={ep_uid}: {exc}")
        return False


with closing(sqlite3.connect(":memory:")) as db:
    db.row_factory = sqlite3.Row
    init_registry(db)

    # 正常写入 4 条多模态评测记录（注意包含带单引号的自然语言指令，参数化查询安全无虞！）
    samples = [
        ("ep_101", "pick user's mug", "dp_v2", True, 4.5, "zarr://mug/chunk_01"),
        ("ep_102", "pick user's mug", "dp_v2", True, 5.5, "zarr://mug/chunk_02"),
        ("ep_103", "pick user's mug", "dp_v2", False, 8.0, "zarr://mug/chunk_03"),
        ("ep_104", "fold towel", "dp_v2", True, 11.2, "zarr://towel/chunk_01"),
        # 第 5 条故意传入非法负耗时 -2.0，验证 CHECK 约束拦截与汇总表原子回滚！
        ("ep_999", "fold towel", "dp_v2", False, -2.0, "zarr://towel/bad_chunk"),
    ]
    for uid, prompt, ver, ok, dur, uri in samples:
        register_episode(
            db, ep_uid=uid, task_prompt=prompt, policy_ver=ver,
            success=ok, duration_s=dur, dataset_uri=uri,
        )

    # 核对策略汇总表计数：5 次尝试中第 5 次回滚，total_eps 必须精准等于 4 而非 5！
    stat = db.execute("SELECT * FROM policy_stats WHERE policy_ver = ?", ("dp_v2",)).fetchone()
    print(f"策略 [{stat['policy_ver']}] 有效入库总场次: {stat['total_eps']}")

    # 将聚合统计下推给 SQL：按任务分组计算总场次、成功率与平均耗时
    report = db.execute(
        """
        SELECT
            task_prompt,
            COUNT(*)                AS runs,
            AVG(success) * 100.0    AS win_rate_pct,
            AVG(duration_s)         AS avg_dur_s
        FROM grasp_episodes
        GROUP BY task_prompt
        ORDER BY win_rate_pct DESC
        """
    ).fetchall()

    print("\n=== 具身抓取评测排行榜 ===")
    for row in report:
        print(
            f"任务: {row['task_prompt']:<16} | 场次: {row['runs']} | "
            f"成功率: {row['win_rate_pct']:5.1f}% | 均耗: {row['avg_dur_s']:.2f}s"
        )
```

运行这段脚本，终端将输出完整的数据一致性验证与统计报表：

```text
[事务已回滚] 拒绝脏数据 ep_uid=ep_999: CHECK constraint failed: duration_s > 0.0
策略 [dp_v2] 有效入库总场次: 4

=== 具身抓取评测排行榜 ===
任务: fold towel       | 场次: 1 | 成功率: 100.0% | 均耗: 11.20s
任务: pick user's mug  | 场次: 3 | 成功率:  66.7% | 均耗: 6.00s
```

短短几十行纯标准库代码，已经为你搭起了一座防注入、防脏数据、防断电烂账且自带毫秒级多维聚合分析的实验元数据底座！

---

## 9. 具身连接点：从本章通往机器人技术栈

- **本地结构化文本与二进制序列化基础**：本章的关系型账本与第 08 章学习的 `pathlib`、`JSON`、`struct` 二进制帧相辅相成，可回看[08 · 文件、目录、CSV、JSON 与二进制](./08-File-Handling.md)。
- **批量筛选后的探索性统计与可视化**：从 SQLite / Parquet 中按条件导出实验指标表后，如何用 `pandas` 与 `Matplotlib` 绘制训练收敛曲线与消融对比图，将在[15 · NumPy、pandas、可视化与统计](./15-Data-Science.md)中深入展开。
- **索引底层原理、事务隔离级别与列式存储理论**：想进一步深挖 B+ 树索引、MVCC 并发控制及 OLTP 与 OLAP 列存引擎的底层差异，请衔接阅读数据科学专题[04 关系型、非关系型存储与查询](../data-science/04-关系型-非关系型存储与查询.md)。
- **ROS 2 `MCAP` 录包与模仿学习数据集管线**：本章第 7 节梳理的 `MCAP -> Zarr / HDF5 / LeRobot` 多模态轨迹工程链路，将在具身核心课[ROS2 DDS 实时通信、`ros2_control` 与 TF2 坐标树](../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md)与[ACT / Diffusion Policy 低成本双臂灵巧操作与模仿学习](../embodied-core/14-Visuomotor-Imitation-ACT-and-Diffusion.md)中直接投入实战。

---

## 10. 常见误区

- **用 `f-string`、`+` 或 `%` 直接把外部变量拼进 SQL 字符串**：不仅遇到含单引号的正常文本就会语法崩溃，还会敞开致命的 **SQL 注入**大门；任何动态值都必须通过参数化占位符（如 `?`）绑定传递。
- **写单参数元组时漏掉末尾逗号**：写成 `conn.execute("... WHERE id = ?", (ep_id))` 会把括号当成普通算术分组而非元组，触发参数类型报错，正确写法必须是 `(ep_id,)`。
- **写 `UPDATE` 或 `DELETE` 时漏写 `WHERE` 条件**：一条无 `WHERE` 的更新或删除语句会瞬间覆写或清空整张表，执行破坏性语句前务必核对筛选条件与事务保护。
- **对百万行大表调用 `.fetchall()` 再用 Python 循环筛选**：既浪费网络/磁盘带宽又极易撑爆内存；应将 `WHERE` / `GROUP BY` 下推给数据库，并用游标迭代或 `fetchmany()` 分批消费。
- **误以为 `with sqlite3.connect(...) as conn:` 会自动关闭连接**：在 `sqlite3` 中它只管理事务提交与回滚，不负责 `close()`，建议搭配 `contextlib.closing` 或显式 `finally: conn.close()`。
- **迷信 ORM 而忽视 N+1 查询风暴与迁移脚本审查**：在循环中懒加载关联属性会产生百倍冗余查询；Alembic 等自动生成的表结构迁移脚本上线前必须人工审查锁表时间与数据兼容。
- **把高频相机视频帧或大型张量逐行塞进 SQLite / PostgreSQL**：关系表适合管元数据卡片与路径索引，大体量多维轨迹应交由 `Zarr`、`HDF5`、`Parquet + MP4` 或 `MCAP` 承载。

---

## 小结

- Python 通过 **DB-API 2.0** 统一了关系型数据库的“连接 → 游标/会话 → 参数化语句 → 读写 → 提交/回滚 → 关闭”六步访问模型；内置的 `sqlite3` 配合 `PRIMARY KEY`、`UNIQUE`、`NOT NULL`、`CHECK` 约束与 `sqlite3.Row`，无需额外部署即可构建高可靠的本地实验账本。
- **参数化查询（`?`）**将 SQL 语法结构与数据载荷彻底隔离，是根除引号语法错误与 SQL 注入的唯一正道；多步关联写入必须包裹在**事务**中，利用 `commit()` 与 `rollback()` 守护数据原子一致性。
- 处理海量记录时应坚持“SQL 端聚合过滤 + 游标 `fetchmany` 分批流式读取”；使用现代 **SQLAlchemy 2.0** 时应采用 `DeclarativeBase`、`select()` 与短生命周期 `Session`，主动防范 N+1 查询并人工审查数据库迁移脚本。
- 具身智能数据工程遵循 **“关系型数据库管实验元数据与路径索引，HDF5 / Zarr / Parquet+MP4 / MCAP 管高频张量与多模态视频流”** 的分层协作架构。

---

## 练习与参考答案

1. **为什么执行 `conn.execute(f"SELECT * FROM runs WHERE name = '{user_text}'")` 既不安全又容易出错？正确的 `sqlite3` 写法是什么？**
   - **参考答案**：字符串直接拼接无法隔离语法与数据——若 `user_text` 含有英文单引号会导致 SQL 语法报错，若含有 `' OR '1'='1` 等构造文本则会触发 SQL 注入泄漏全表数据。正确写法是使用 `?` 占位符并传入单元素元组：`conn.execute("SELECT * FROM runs WHERE name = ?", (user_text,))`。
2. **在一次评估入库流程中，需要先更新 `models` 表的总评估次数，再往 `episodes` 表插入明细记录。如果第二步因为违反 `CHECK` 约束报错，如何确保第一步已增加的计数不会变成脏账？**
   - **参考答案**：将两条语句放在同一个数据库事务中执行，用 `try ... except sqlite3.Error:` 捕获异常；当两步全部成功时才调用 `conn.commit()`，一旦第二步抛出 `IntegrityError` 立即在 `except` 分支调用 `conn.rollback()`，数据库会自动将第一步的计数修改原样撤回。
3. **什么是 ORM 中的“N+1 查询问题”，该如何避免？**
   - **参考答案**：指先用 `1` 条 SQL 查出 `N` 个主表对象（如 `100` 个实验批次），随后在循环遍历每个对象并访问其关联子表属性时，因默认惰性加载额外触发了 `N` 条单独的 `SELECT` 查询，导致性能骤降。可通过预加载策略（如 SQLAlchemy 的 `selectinload` / `joinedload`）或显式 SQL `JOIN` 将查询合并为 1～2 次批量读取。
4. **采集 5,000 条包含 50 Hz 双臂关节角与三路高清相机视频的模仿学习演示数据时，应如何搭配使用 `SQLite` 与 `Zarr` / `Parquet + MP4`？**
   - **参考答案**：不应把海量图像与高频浮点张量逐帧塞进关系表；应使用 `Parquet + MP4`（如 LeRobot 格式）或分块 `Zarr` 存储高密度时序张量与压缩视频流，同时用 `SQLite`（多机并发时用 `PostgreSQL`）作为实验元数据注册表，存储每条回合的任务指令、随机种子、成功率及指向底层轨迹文件的 URI 与帧区间索引。

---

## 参考与来源

- [PEP 249 — Python Database API Specification v2.0](https://peps.python.org/pep-0249/)
- [Python 官方标准库 — `sqlite3` SQLite 数据库 DB-API 2.0 接口](https://docs.python.org/3/library/sqlite3.html)
- [SQLAlchemy 2.0 官方文档 — Unified Tutorial](https://docs.sqlalchemy.org/en/20/tutorial/)
- [Zarr 官方文档 — Chunked, Compressed, N-dimensional Arrays](https://zarr.readthedocs.io/)
- [MCAP 官方规范 — Multimodal Log File Format for Robotics](https://mcap.dev/)
