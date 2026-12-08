# 06 · 容器编排、Kubernetes 与 etcd

> **学习目标**：从零建立 Kubernetes 声明式闭环调谐（Reconciliation Loop）心智模型，系统掌握控制平面与工作节点架构、Pod 最小调度单元、五大工作负载（Deployment/StatefulSet/DaemonSet/Job/CronJob）、Service 与 Gateway API 流量路由、ConfigMap/Secret、PV/PVC/CSI 存储解耦、三种健康探针与 HPA 扩缩容、`etcd` 的 Raft 多数派共识边界，以及云端万局具身仿真评测与边缘单机机器人的架构选型法则。

> **前置建议**：建议先学习[Compose 与多容器应用](./04-Compose与多容器应用.md)与[底层实现与容器生态](./05-底层实现与容器生态.md)；若对控制论闭环反馈感兴趣，可对照阅读[实时控制与现代 C++20 工程实践](../../embodied-core/09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md)。

---

## 1. 为什么单机 Docker Compose 撑不起跨机集群？

### 1.1 从“单机手工作坊”到“百机算力农场”的八道鸿沟

在一台工作站或单台机器人机载工控机上，一份 `compose.yaml` 足以优雅地拉起相机、SLAM、策略推理与可视化四个容器。然而，当你走进具身智能实验室的云端训练与仿真机房——面前摆着 **16 台 8 卡 GPU 服务器，既要 24 小时并发跑上万局随机地形仿真评测，又要对外提供多版本 VLA（视觉-语言-动作）模型在线推理接口**——单机 Docker 立刻捉襟见肘：

1. **算力装箱调度**：新提交一个需要 `2` 张显卡和 `64 GB` 内存的评测任务，16 台机器里哪一台刚好有空闲碎片？难道每次靠人工 SSH 登上去挨个敲 `nvidia-smi` 找空位？
2. **硬件故障自愈**：半夜三点，3 号服务器电源烧毁宕机，上面跑着的 8 个关键服务瞬间消失，谁来自动把它们迁移到其他健康机器上重新拉起？
3. **动态地址与服务发现**：容器重调度到另一台机器后 IP 地址变了，上游调用方怎么在不改配置、不断连的前提下找到新地址？
4. **无感滚动升级与秒级回滚**：推理模型从 `v1.2` 升级到 `v1.3` 时，如何一批批平滑替换，一旦发现新模型报错率飙升立刻退回旧版？
5. **配置、密钥与跨机存储解耦**：如何统一向几百个容器安全下发对象存储密钥，并让不同机器上的评测容器挂载同一个共享数据集卷？

解决上述跨机器调度、自愈、发现与生命周期治理的系统工程，就叫做**容器编排（Container Orchestration）**，而 **Kubernetes（简称 K8s）** 正是这一领域的全球工业标准。

### 1.2 跨学科心智模型：Kubernetes 就是一台离散状态版“机器人闭环负反馈控制器”

许多初学者被 Kubernetes 繁多的 YAML 名词吓退，是因为把它误当成了“远程批量执行 `docker run` 的脚本工具”。事实上，对于学习机器人的同学而言，Kubernetes 的核心灵魂是你最熟悉的老朋友——**闭环负反馈控制系统（Closed-Loop Negative Feedback Control）**！

在机器人关节电机控制中，你绝不会写开环指令“给电机通电 0.3 秒祈祷它刚好转到 90 度”，而是设定目标角 `q_ref = 1.57 rad`，由编码器持续测量实际角 `q(t)`，控制器根据误差 $e(t) = q_{\text{ref}} - q(t)$ 实时输出修正力矩，哪怕有人伸手推了一把机械臂（外部扰动），闭环也会自动把它拉回目标角。

Kubernetes 的**声明式调谐回路（Reconciliation Loop）**在数学结构上与之**完全同构**：

```text
  期望状态 YAML (Spec: replicas=4)          外部物理扰动 (如 GPU 节点断电宕机!)
               │ r(t)                                      │ d(t)
               ▼    e(t) = r(t) - y(t)                     ▼
          ┌─────────┐    偏差=+1    ┌──────────────────┐   ┌────────────────────┐
 ───────▶ │ 比较器  │ ────────────▶ │ 控制器与调度器   │──▶│ 工作节点群 kubelet │──┬─▶ 实际运行集群
          └─────────┘               │ (创建/驱逐指令)  │   │  + containerd 执行 │  │
               ▲                    └──────────────────┘   └────────────────────┘  │
               │                    y(t): 观测状态 Status (当前仅存活 3 个 Pod)     │
               └────────────────────────── 状态传感器持续上报 ─────────────────────┘
```

把两套工程话语放在同一张表里对照，你将瞬间打通整个云原生设计哲学：

| 控制论核心要素 | 机器人关节闭环控制器（1000 Hz 连续量） | Kubernetes 调谐控制回路（事件驱动离散态） |
| :--- | :--- | :--- |
| **设定值 `r(t)`** | 目标关节角 `q_target = 1.57 rad` | 用户提交进 `etcd` 的 YAML **`spec`（期望状态）** |
| **测量值 `y(t)`** | 光电编码器测得的当前角度 `q_curr` | 各节点 `kubelet` 持续上报的 **`status`（实际观测状态）** |
| **控制器 `K`** | PID / 阻抗控制律算出补充电流 | **`Controller Manager` + `Scheduler`** 比对差异生成增删动作 |
| **执行器 Actuator** | 驱动器逆变桥与无刷电机出力 | 目标节点上的 **`kubelet` 调用 `containerd` / `runc`** 起停容器 |
| **抗扰自愈能力** | 外力推拽机械臂后自动出力复位 | 物理机宕机使存活数跌至 `3` 后，控制器测得 `+1` 偏差自动在别处补齐！ |

记住这句黄金口诀：**命令式（Imperative）是交代“每一步动作怎么做”，一旦中途断电就卡死在半路；声明式（Declarative）是交代“最终世界应该长什么样”，由后台死循环控制器不知疲倦地把现实拉回理想目标。**

---

## 2. 集群解剖图：控制平面（大脑）与工作节点（四肢）

一套标准 Kubernetes 集群由两类角色组成：**控制平面（Control Plane，负责全局决策与记账，通常不直接跑重业务负载）** 与 **工作节点（Worker Nodes，插满 CPU/GPU 真正干活的服务器）**。

```text
┌─────────────────────────── Control Plane (集群大脑) ───────────────────────────┐
│                                                                                │
│   [ Scheduler ] ──(监听未绑定Pod，打分挑选最优节点)──┐                         │
│                                                      ▼                         │
│   [ kubectl / CI ] ──HTTPS──▶ [ kube-apiserver ] ◀──读写唯一账本──▶ [ etcd ]   │
│                                      ▲  │                                      │
│   [ Controller Manager ] ────────────┘  │ (所有组件只准与 API Server 通信！)   │
└─────────────────────────────────────────┼──────────────────────────────────────┘
                                          │ Watch 状态与下发绑定结果
        ┌─────────────────────────────────┴─────────────────────────────────┐
        ▼                                                                   ▼
┌───────┴─────── Worker Node 01 ────────┐   ┌─────────────── Worker Node 02 ┴────┐
│ [ kubelet ] ──CRI──▶ [ containerd ]   │   │ [ kubelet ] ──CRI──▶ [ containerd ]│
│ [ kube-proxy / CNI 网络数据平面 ]     │   │ [ kube-proxy / CNI 网络数据平面 ]  │
│ ┌───────────────┐  ┌───────────────┐  │   │ ┌───────────────────────────────┐  │
│ │   Pod A       │  │   Pod B       │  │   │ │   Pod C (独占 1 张 GPU)       │  │
│ └───────────────┘  └───────────────┘  │   │ └───────────────────────────────┘  │
└───────────────────────────────────────┘   └────────────────────────────────────┘
```

各核心组件的职责边界极其纯粹，注意**整个集群只有 `kube-apiserver` 有资格直接读写 `etcd` 数据库**，其他所有组件一律通过 API Server 订阅（Watch）变更，绝不私下串联：

- **`kube-apiserver`（中枢总前台）**：整个集群唯一的 REST API 入口，统一负责身份认证（Authentication）、RBAC 权限审查（Authorization）、准入控制（Admission Control）与对象持久化。
- **`etcd`（分布式强一致记忆体）**：基于 Raft 共识算法的键值存储，保存集群里每一份 Deployment、Pod、ConfigMap 的期望与当前状态。大脑若丢了它，整个集群就会失忆。
- **`kube-scheduler`（算力装箱规划师）**：一旦发现新创建的 Pod 还没有分配物理节点（`nodeName` 为空），立刻经过**过滤（Filtering，剔除内存/GPU 不足或有污点的机器）**与**打分（Scoring，挑选资源最均衡或已缓存镜像的机器）**两步，决定把 Pod 派给哪台 Worker。
- **`kube-controller-manager`（闭环巡检官军团）**：内部打包了 Deployment 控制器、Job 控制器、节点存活控制器等数十个独立调谐死循环。
- **Worker 节点三剑客**：**`kubelet`** 是驻守每台物理机的车间主任，收到 API Server 派单后通过 **CRI 接口**命令 **`containerd`**（注意：早已无需安装 Docker Engine！）拉起容器并执行健康探针；**CNI 插件**（如 Cilium、Calico）负责跨机容器网络互通；**`kube-proxy`**（或 eBPF 等效数据平面）负责维护 Service 虚拟 IP 的转发规则。

如果你刚学完第 04 章的 Docker Compose，可以用下面这张对照表一键完成概念平移：

| 单机 Docker Compose 概念 | Kubernetes 集群级对应物 | 升级后获得的核心跨机超能力 |
| :--- | :--- | :--- |
| `service`（容器组定义） | `Pod` + `Deployment` / `StatefulSet` | 跨机自动装箱调度、节点死机自动漂移重建、无感滚动发布 |
| `networks`（桥接网络） | `Service` + `CNI` + `NetworkPolicy` | 固定虚拟 IP 与集群 DNS 服务发现、细粒度跨命名空间防火墙 |
| `ports`（端口映射） | `Service (LoadBalancer)` / `Gateway API` | 七层域名路径路由、TLS 卸载、灰度流量切分 |
| `environment` / `.env` | `ConfigMap`（明文）+ `Secret`（敏感凭据） | 配置与镜像彻底解耦，支持按环境动态挂载与 RBAC 访问审计 |
| `volumes`（本地卷） | `PV` + `PVC` + `StorageClass`（CSI） | 应用只管写“我要 100G 高速盘”，底层自动对接云盘或分布式存储 |
| `healthcheck` | `startupProbe` / `readinessProbe` / `livenessProbe` | 严格区分“慢启动预热”、“临时摘除流量”与“死锁强制重启” |

---

## 3. Pod 与五大工作负载：从“连体太空舱”到舰队编队

### 3.1 为什么最小调度原子是 Pod 而不是裸容器？

初学者常问：*“为什么 Kubernetes 不直接调度单个容器，非要发明一层叫 **Pod（豆荚）** 的外壳？”*

请把一个 **Pod** 想象成一座**共享同一根氧气管与同一个储物柜的双人连体太空舱**。当你创建一个 Pod 时，`kubelet` 首先会悄悄启动一个体积极小、什么业务也不干的 **`pause`（基础设施根容器）**，由它先把 **Network Namespace（独立 Pod IP 与端口空间）** 和 **IPC Namespace（`/dev/shm` 共享内存）** 建好；随后启动的业务容器全部直接加入这个 `pause` 容器的命名空间！

这意味着在同一个 Pod 内部：

- 两个容器可以直接通过 `localhost:端口` 零网络跳数通信，且天然共享 `/dev/shm`（无需冒险打开整台宿主机的 `--ipc=host`！）；
- 两个容器可以按各自声明挂载同一个 Pod 级存储卷（Volume），一个写文件另一个实时读；
- 它们永远被调度在同一台物理机上，同生共死。

这种设计催生了经典的 **Sidecar（边车辅助容器）模式**——例如主容器专心跑 C++ 运动规划服务，旁边配一个轻量级边车容器专门负责双向 mTLS 流量加密、配置热更新或将本地遥测文件增量同步上云。但请守住工程边界：**只有真正需要共享 `localhost`/本地存储且必须同生共死的紧耦合辅助进程才放进同一个 Pod**；前后端、模型推理与数据库这类独立服务，必须拆成不同的 Pod 各自扩缩容！

### 3.2 五大工作负载控制器与资源契约（`requests` vs `limits`）

生产中我们几乎从不直接手写孤零零的裸 Pod（裸 Pod 一旦所在机器宕机就彻底阵亡，没人帮它重建），而是把 Pod 模板交给以下**五类高层工作负载控制器**托管：

| 工作负载类型 | 核心调度特征 | 典型云原生与具身智能应用场景 |
| :--- | :--- | :--- |
| **`Deployment`** | 底层管理 `ReplicaSet`，所有副本无差别，支持扩缩容、滚动更新与一键回滚 | 无状态 VLA 策略推理 HTTP/gRPC 服务、数据标注平台后端 |
| **`StatefulSet`** | 每个 Pod 拥有**固定编号身份**（如 `db-0`, `db-1`）、按序启停与独立持久卷模板 | 分布式元数据数据库、消息队列（注：应用级复制与备份仍需单独配置） |
| **`DaemonSet`** | 保证集群每台（或带特定标签的每台）节点上**精确驻留 1 个副本** | 节点级 `nvidia-device-plugin` GPU 驱动发现、日志采集与节点监控代理 |
| **`Job`** | 批处理任务：驱动一个或多个并发 Pod 运行直至达到指定成功完成次数（`Exit 0`） | **大规模并行强化学习/模仿学习策略千局仿真评测（Rollout）**、数据清洗转换 |
| **`CronJob`** | 按标准 Cron 时间表周期性自动创建 `Job` | 每晚定时拉取当日真机遥操作 `rosbag2` 包执行自动质检与特征提取 |

编写工作负载 YAML 时，必须为容器明确填写两档资源契约——切勿混淆它们的作用阶段：

- **`resources.requests`（调度保底预留量）**：写给 **Scheduler（调度器）** 看的“最低工位面积要求”。只有当某台节点尚未分配出去的账面剩余资源满足 `requests` 时，Pod 才允许落户该节点。
- **`resources.limits`（运行期硬天花板）**：写给第 05 章学过的内核 **Cgroups v2** 看的“高压断路器”。CPU 超出 `limits` 会触发 CFS 周期冻结（Throttling），内存超出 `limits` 会直接招来内核 OOM Killer 强杀（注：对于 `nvidia.com/gpu: 1` 这类独占物理硬件，Kubernetes 要求 `requests` 与 `limits` 相等且不支持超卖）。

---

## 4. 三种健康探针与生产 YAML：别让错误探针引爆全集群雪崩！

来看一份浓缩了生产级最佳实践的 **VLA 推理服务 `Deployment` 清单**，重点观察其中三种健康探针（Probes）的精妙配合：

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: vla-policy-server
spec:
  replicas: 2
  strategy:
    type: RollingUpdate
    rollingUpdate:
      maxUnavailable: 0       # 滚动升级时先起新副本就绪，再摘除旧副本，确保服务零中断
      maxSurge: 1
  selector:
    matchLabels:
      app: vla-policy
  template:
    metadata:
      labels:
        app: vla-policy
    spec:
      containers:
        - name: inference
          image: registry.example.com/embodied/openvla-server:v1.4.0
          ports:
            - containerPort: 8000
          resources:
            requests:
              cpu: "4"
              memory: "24Gi"
              nvidia.com/gpu: "1"
            limits:
              cpu: "8"
              memory: "32Gi"
              nvidia.com/gpu: "1"
          # 1. 启动探针：给 14GB 大模型权重从磁盘加载进显存留足最多 12 * 5 = 60 秒预热窗口！
          startupProbe:
            httpGet: { path: /healthz/startup, port: 8000 }
            periodSeconds: 5
            failureThreshold: 12
          # 2. 就绪探针：若推理队列已满或下游特征库暂不可达，仅从负载均衡摘除流量，绝不杀进程！
          readinessProbe:
            httpGet: { path: /healthz/ready, port: 8000 }
            periodSeconds: 5
            failureThreshold: 2
          # 3. 存活探针：仅检查本进程事件循环与 CUDA 上下文是否彻底死锁；连续失败才重启容器！
          livenessProbe:
            httpGet: { path: /healthz/live, port: 8000 }
            periodSeconds: 10
            failureThreshold: 3
```

为什么一定要把健康检查拆成三把尺子？用上面这个“加载 14 GB 权重需 45 秒”的推理容器推演一遍你就全懂了：

1. **若漏配 `startupProbe`**：`livenessProbe` 从第 1 秒就开始查岗，到第 30 秒发现 HTTP 端口还没响应，立刻判定容器卡死并强行杀掉重启；重启后又加载到第 30 秒再次被杀——容器永远困在 `CrashLoopBackOff` 死循环里起不来！配了 `startupProbe` 后，只要它在 60 秒窗口内通过一次，就功成身退，再把接力棒交给 `readiness` 和 `liveness`。
2. **混淆 `readinessProbe` 与 `livenessProbe` 的雪崩惨剧**：如果新手在 `/healthz/live` 接口里写了一句“顺便去 `ping` 一下共享 Redis 或 Postgres 数据库”，当数据库因网络抖动卡顿 15 秒时，全集群所有原本健康的推理容器（每个肚子里都装着好不容易加载好的 14 GB 显存权重！）会被 `kubelet` **同时判定死亡并集体强杀重启**！等数据库恢复那一秒，几十个容器同时冷启动抢读磁盘和重建连接池，瞬间把存储和数据库二次冲垮。请死死记住铁律：**`liveness` 只查“我自己有没有死锁脑死亡”，外部依赖波动一律归 `readiness` 管（临时挂免战牌拒接新流量，等依赖恢复立刻满血复工）！**

至于 **HPA（Horizontal Pod Autoscaler，水平自动扩缩容）**，它能根据 CPU 利用率或自定义队列长度指标动态调整 `Deployment` 的 `replicas` 数量。但工程设计时切忌迷信“自动加 Pod 等于无限容量”：大模型镜像拉取与显存预热动辄耗时一两分钟，远水救不了毫秒级突发流量，且盲目翻倍扩容前端无状态 Pod 极易直接把下游数据库连接池耗尽。

---

## 5. 网络路由、配置密钥与持久化存储解耦

### 5.1 Service、DNS 与 Gateway API

由于 Pod 随时可能因节点故障或滚动更新而销毁重建，**Pod IP 是朝生暮死的临时工牌，业务代码里严禁写死任何 Pod IP**。Kubernetes 用两层网络抽象解决流量寻址：

- **东西向集群内互通（`Service` + `CoreDNS`）**：创建一个名为 `vla-svc` 的 `Service` 对象，通过标签选择器（`selector: app=vla-policy`）自动追踪后端所有通过了 `readinessProbe` 的健康 Pod。集群为该 Service 分配一个永不改变的虚拟 IP（`ClusterIP`）及内部域名 `vla-svc.<namespace>.svc.cluster.local`，任何内部客户端直接访问这个域名即可获得自动负载均衡。
- **南北向集群外入口（从 `Ingress` 到 `Gateway API`）**：外部用户请求进入集群时，早期多使用 `Ingress`，但不同控制器的高级路由全靠五花八门的私有注解（Annotations）拼凑。新一代系统推荐理解并采用官方演进标准 **`Gateway API`**——它将基础设施运维管理的网关实例（`GatewayClass` / `Gateway`）与应用开发者编写的路由规则（`HTTPRoute` / `GRPCRoute`）按角色清晰解耦，原生支持权重灰度切流与跨命名空间安全治理。

下面是一份将上节 `vla-policy-server` 暴露为集群内稳定域名并声明共享评测数据集存储卷的最小闭环 YAML：

```yaml
apiVersion: v1
kind: Service
metadata:
  name: vla-svc
spec:
  selector:
    app: vla-policy          # 自动绑定所有带 app=vla-policy 标签且 readinessProbe 通过的 Pod
  ports:
    - port: 80               # 调用方访问 http://vla-svc:80 即可，无需关心后端真实 Pod IP
      targetPort: 8000
---
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: embodied-dataset-pvc
spec:
  accessModes: [ReadWriteMany]       # 允许数十个并发评测 Pod 跨节点同时挂载读取场景资产
  storageClassName: juicefs-shared   # 由 CSI 插件自动对接底层分布式文件系统动态划拨 PV
  resources:
    requests:
      storage: 500Gi
```

### 5.2 ConfigMap、Secret 与 PV/PVC 存储解耦

为了让同一份不可变容器镜像能在开发、测试和生产集群无缝复用，配置与有状态数据必须彻底剥离到容器外部：

1. **`ConfigMap` 与 `Secret`**：`ConfigMap` 以环境变量或挂载文件形式注入非敏感配置（如话题名、超时阈值、YAML 参数表）；`Secret` 专门存放 API Token、数据库密码与 TLS 证书。**高危安全提醒**：当你打开一份 `Secret` YAML 看到一串乱码字符时，千万别以为它已经加密了——**那仅仅是零门槛的 Base64 编码，`echo "..." | base64 -d` 一秒就能还原明文！** 真正的生产级机密保护，必须同时开启 `etcd` 静态落盘加密（Encryption at Rest）、严格收紧 RBAC 读取权限，或使用 `External Secrets Operator` 对接专业密钥管理服务（KMS / Vault）。
2. **`PV`、`PVC`、`StorageClass` 与 `CSI`**：Kubernetes 用一套精妙的“商业地产租赁模型”把应用开发者与底层存储硬件彻底解耦——开发者只需提交一张 **`PVC`（PersistentVolumeClaim，租房申请单）**；集群里的 **`StorageClass`** 会通过标准存储插件接口 **`CSI`（Container Storage Interface）** 自动调用底层云盘、Ceph 或并行文件系统，动态划出一块真实的 **`PV`（PersistentVolume，物理房源）** 与之绑定。请特别留意边界：本地盘（Local PV）与普通云块存储（`ReadWriteOnce`）不支持跨节点多写，只有底层存储后端真正支持并发共享时才能声明 `ReadWriteMany`。

### 5.3 Helm 包管理、Pod Security 与多云可移植边界

当一个机器人云平台包含几十份 YAML 清单且需向开发、预发、生产多套环境分发时，手改 YAML 极易出错：

- **Helm（Kubernetes 包管理器）**：将一组关联 YAML 打包为参数化的 **Chart**，通过 `values.yaml` 注入不同环境的镜像版本、副本数与域名。工程铁律是**保持模板克制**——只把真正随环境变化的参数抽出来，切忌在 YAML 模板里堆砌复杂的条件编程逻辑。
- **Pod Security 最小权限契约**：在多团队共享的 GPU 集群中，应在 Pod/容器级配置 `securityContext`（设置 `runAsNonRoot: true`、`allowPrivilegeEscalation: false`、`readOnlyRootFilesystem: true` 并 `drop: ["ALL"]` 默认内核能力），严禁业务容器随意开启 `privileged`、`hostNetwork` 或挂载宿主机根目录 `hostPath`。
- **多云架构的务实边界**：跨公有云与本地自建机房设计时，不要幻想“把所有云厂商做成一模一样”，而应锚定真正具备标准可移植性的契约层——**OCI 镜像、Kubernetes 核心 API、OpenTelemetry 可观测性协议与对象存储 S3 接口**；至于托管数据库、专有网络和 IAM 身份体系，往往才是跨云迁移隐性成本最高的地方。

此外，初入集群实操时，只需掌握下面**五条只读/运维 `kubectl` 高频指令**，就能定位 90% 的调度与崩溃现场：

```bash
kubectl get pods -o wide                        # 查看 Pod 状态 (Pending/Running/CrashLoopBackOff) 及落户节点
kubectl describe pod <pod-name>                 # 排障头号神器：查看底部 Events 调度失败原因、拉取报错或探针超时！
kubectl logs <pod-name> --previous              # 查看刚刚崩溃重启前“上一世”容器遗留的临终报错日志
kubectl rollout status deployment/vla-policy-server  # 实时追踪滚动升级进度
kubectl rollout undo deployment/vla-policy-server    # 发现新模型异常，1 秒一键回滚至上一稳定版本！
```

---

## 6. 集群记忆中枢 `etcd` 与 Raft 多数派共识直觉

如果整个 Kubernetes 集群是一支庞大的自动化舰队，`etcd` 就是存放全舰队海图与军令的唯一保险柜。为了防止单台控制节点硬盘损坏导致全军瘫痪，生产级 `etcd` 总是部署成多节点集群。但多台机器同时记账，立刻会撞上分布式系统最凶险的幽灵——**脑裂（Split-Brain）**：万一机房交换机故障把 4 台 `etcd` 切成左右各 2 台的孤岛，两边都自封为王接受写入，账本彻底分叉，集群就会陷入精神分裂！

`etcd` 使用经典的 **Raft 分布式共识算法** 从数学上根除脑裂，只需三步即可建立核心直觉：

1. **任期（Term）与唯一主节点（Leader）**：集群在任意逻辑任期内最多选出一个 **Leader**，所有写请求统一由 Leader 受理，其余节点作为 **Follower** 同步日志。
2. **多数派法定人数（Quorum）铁律**：任何一条状态变更（例如“新建一个评测 Job”），Leader 绝不能自己写完磁盘就宣布成功，而必须把日志广播给 Followers，收到**严格过半数节点（包含 Leader 自身）**落盘确认后，才允许提交生效！对于总节点数为 `N` 的 `etcd` 集群，多数派法定人数 `Q` 与最大可容忍故障节点数 `F` 严格满足：

$$Q = \left\lfloor \frac{N}{2} \right\rfloor + 1, \qquad F = N - Q = \left\lfloor \frac{N - 1}{2} \right\rfloor$$

只要网络分区发生，总数为 `N` 的集合**不可能同时切出两个互不重叠且各自凑够至少 `Q` 个节点的子集**（抽屉原理：$Q + Q = 2\lfloor N/2 \rfloor + 2 > N$）！人数不足 `Q` 的少数派孤岛会自动拒绝写入并退回只读保护状态，从而在数学上 100% 封死了双主脑裂的可能。

3. **为什么生产 `etcd` 永远选 3 或 5 个奇数节点？** 把公式代入算一笔账，答案一目了然：

| `etcd` 总节点数 `N` | 法定多数派 `Q` | 最大容忍宕机数 `F` | 工程架构点评 |
| :---: | :---: | :---: | :--- |
| **1** | 1 | **0** | 单点裸奔，仅限本地实验（Kind / 单节点开发机），硬盘坏即全毁 |
| **2** | 2 | **0** | **最差反模式！** 任意坏 1 台就凑不够 2 票直接停摆，可用性比单机还低！ |
| **3** | 2 | **1** | **中小型生产集群黄金起点**：允许坏 1 台，跨 2 节点确认写延迟低 |
| **4** | 3 | **1** | **无效偶数浪费**：比 3 节点多花一台服务器钱、多等一票网络确认，容错却依然只是 1 台！ |
| **5** | 3 | **2** | **大型关键生产集群标准配置**：从容应对“1 台计划内升级维护 + 1 台突发硬件故障” |
| **7** | 4 | **3** | 极少需要；注意节点越多，每次写入需等待确认的跨机节点越多，**写延迟反而上升而非提升吞吐** |

---

## 7. 具身深度融合：云端万局并行评测 Job vs 边缘机载选型红线

### 7.1 云端利器：用 Indexed Job 并发跑通 1000 局机器人仿真评测

在强化学习步态控制或灵巧手操作研发中，每次训练出新策略权重后，我们需要在 `1000` 种不同地面摩擦系数、负载质量与随机障碍物种子（Seed `0..999`）下跑仿真评测统计成功率。单卡串行跑完要整整两天，而在 Kubernetes GPU 集群上，只需提交一份 **`Indexed Job`（带索引并发批处理任务）**，15 分钟即可全部收割完毕：

```yaml
apiVersion: batch/v1
kind: Job
metadata:
  name: locomotion-policy-eval-v4
spec:
  completions: 1000          # 总共需要成功跑完 1000 个独立评测分片 (索引 0 到 999)
  parallelism: 32            # 集群最多同时并发拉起 32 个 GPU Pod 全速推进
  completionMode: Indexed    # 自动向每个 Pod 注入环境变量 JOB_COMPLETION_INDEX (0..999)
  backoffLimit: 4            # 单个分片偶发显存报错时允许自动重试，无需重跑整个千局任务
  template:
    spec:
      restartPolicy: OnFailure
      containers:
        - name: isaac-eval
          image: registry.example.com/embodied/isaaclab-eval:2.1
          # 脚本直接读取系统注入的分片编号作为随机地形种子，跑完将 JSON 结果写入共享卷或对象存储
          command: ["python3", "/workspace/eval_rollout.py", "--seed-from-env", "JOB_COMPLETION_INDEX"]
          resources:
            limits:
              cpu: "4"
              memory: "16Gi"
              nvidia.com/gpu: "1"
```

### 7.2 架构师清醒剂：千万别往单台机器狗肚子里硬塞标准 Kubernetes！

学会了 Kubernetes 的强大威力后，最考验工程师成熟度的一课恰恰是**克制“拿着锤子看什么都是钉子”的冲动**。在具身智能全栈架构中，请严守**云—边—端三层编排选型红线**：

- **终端机载层（单台四足机器狗、人形机器人、机械臂工控机，如 Jetson Orin NX）→ 坚决不用标准 Kubernetes，首选 `systemd` + Docker Compose / Podman**：
  1. **算力与闪存税太重**：标准 Kubernetes 控制平面（API Server + `etcd` + Controller + `kubelet`）即使什么业务都不跑，常驻也会吃掉 `2~4 GB` 宝贵机载内存，且 `etcd` 高频刷盘会加速机载工业 SD/eMMC 闪存磨损。
  2. **硬实时安全冲突**：机器人行走与力控闭环运行在 `500~1000 Hz` 硬实时边界上。如果在户外弱网断联或内存吃紧时，`kubelet` 触发节点压力驱逐（Node-pressure Eviction）擅自杀掉并重调度电机控制 Pod，机器人会当场失去关节阻尼瘫软砸地！
- **场端/边缘车队层（智慧工厂车间 100 台 AMR 物流小车、门店服务机器人集群）→ 选用轻量级 K3s 或云边协同框架（KubeEdge / OpenYurt）**：仅将**非实时的上层模块**（地图分发、VLA 离线模型包 OTA 灰度升级、遥测日志回传）纳入边缘轻量编排，且必须开启**边缘自治模式**（云边断网时车端本地容器照常运行绝不驱逐），底层 1 kHz 运动控制依然交由机载原生实时守护进程稳固接管。
- **云端数据与算力中心层（百卡大模型训练、万局并行仿真评测、在线推理 API）→ 标准托管 Kubernetes + Helm / Kubeflow / Ray**：充分发挥弹性装箱、故障漂移与多团队 GPU 配额治理优势。

### 7.3 零成本本地实验台：`kubeadm`、`K3s` 与 `Kind` 怎么选？

学习本章时，你完全不需要购买昂贵的云端集群，只需分清三种主流集群搭建工具的定位即可在个人电脑上动手实验：

- **`Kind`（Kubernetes in Docker，学习与 CI 首选）**：把每一个 Kubernetes 节点当成本地的一个普通 Docker 容器来运行，30 秒即可在笔记本上拉起一套真刀真枪的多节点集群，用完一行命令销毁不留任何系统垃圾。
- **`K3s`（边缘与小型实验室单机/多机首选）**：CNCF 认证的轻量级发行版，将控制面组件打包进不到 100 MB 的单一二进制文件，适合闲置工作站或车间边缘服务器快速建群。
- **`kubeadm`（底层架构教学与自建生产基石）**：官方标准引导工具，适合需要亲手配置证书、CNI 插件与高可用 `etcd` 拓扑的基础设施工程师。

在已安装 Docker 的电脑上装好 `kind` 与 `kubectl` 后，敲下以下四行命令即可开启你的本地编排沙盘：

```bash
kind create cluster --name embodied-lab      # 30 秒在 Docker 容器内拉起一套完整单节点 K8s 集群
kubectl cluster-info                         # 验证 kube-apiserver 与 CoreDNS 就绪状态
kubectl get nodes                            # 查看虚拟节点状态是否为 Ready
kind delete cluster --name embodied-lab      # 实验完毕一键彻底清理
```

---

## 8. 最小综合演练：闭环负反馈调谐器与 `etcd` 多数派防脑裂仿真

下面我们用一段纯 Python 3 标准库代码，亲手实现一个微缩版 **Kubernetes GPU 评测副本调谐控制器 + `etcd` Raft 多数派状态机**。运行它将清晰展现四个经典时刻：初始装箱部署、某台 GPU 节点突发掉线后的闭环纠偏与算力不足挂起（`Pending`）、扩容新机器后的自动自愈，以及当 `etcd` 跌破多数派时拒绝变更的防脑裂保护：

```python
from dataclasses import dataclass, field


def check_etcd_quorum(total_nodes: int, alive_nodes: int) -> tuple[bool, int]:
    """计算 etcd 集群 Raft 多数派法定人数 (Quorum) 与当前可写状态。"""
    quorum = (total_nodes // 2) + 1
    return (alive_nodes >= quorum, quorum)


@dataclass
class SimWorkerNode:
    name: str
    gpu_total: int
    online: bool = True
    pods: list[str] = field(default_factory=list)

    @property
    def gpu_free(self) -> int:
        return (self.gpu_total - len(self.pods)) if self.online else 0


def reconcile_rollout_pool(
    desired_replicas: int,
    nodes: list[SimWorkerNode],
    etcd_writable: bool,
    seq_start: int,
) -> tuple[str, int]:
    """单步执行 Kubernetes 闭环调谐：观测存活副本 -> 计算误差 -> 驱动节点增删 Pod。"""
    if not etcd_writable:
        return ("控制平面只读保护：etcd 失去多数派，暂停一切调度变更！", seq_start)

    # 1. 状态观测 (Observe)：汇总在线节点上的存活 Pod，计算偏差 e(t) = r(t) - y(t)
    active_pods = [pod for n in nodes if n.online for pod in n.pods]
    error = desired_replicas - len(active_pods)

    # 2. 调度与执行 (Actuate)：按正负偏差装箱新建或回收多余副本
    actions: list[str] = []
    next_id = seq_start
    if error > 0:
        for _ in range(error):
            target = next((n for n in nodes if n.gpu_free > 0), None)
            if target is None:
                actions.append("GPU不足挂起(Pending)")
                break
            pod_name = f"isaac-eval-{next_id:02d}"
            next_id += 1
            target.pods.append(pod_name)
            actions.append(f"创建 {pod_name}@{target.name}")
    elif error < 0:
        to_remove = -error
        for n in reversed(nodes):
            while n.online and n.pods and to_remove > 0:
                removed = n.pods.pop()
                to_remove -= 1
                actions.append(f"回收 {removed}@{n.name}")

    now_running = sum(len(n.pods) for n in nodes if n.online)
    summary = ", ".join(actions) if actions else "零偏差稳态保持"
    return (f"期望={desired_replicas}, 存活={now_running}, 偏差={error:+d} -> {summary}", next_id)


cluster = [
    SimWorkerNode("gpu-node-a", gpu_total=2),
    SimWorkerNode("gpu-node-b", gpu_total=2),
]
seq = 1

# T1：5 节点 etcd 全健康，提交期望运行 3 个 Isaac 仿真评测副本
writable, q = check_etcd_quorum(total_nodes=5, alive_nodes=5)
msg, seq = reconcile_rollout_pool(3, cluster, writable, seq)
print(f"[T1 初始部署 | etcd 5/5 (Quorum={q})] {msg}")

# T2：物理扰动——gpu-node-a 断电掉线，etcd 同时坏 1 台（剩 4/5 仍满足 >=3 多数派）
cluster[0].online = False
writable, q = check_etcd_quorum(total_nodes=5, alive_nodes=4)
msg, seq = reconcile_rollout_pool(3, cluster, writable, seq)
print(f"[T2 节点宕机 | etcd 4/5 (Quorum={q})] {msg}")

# T3：新服务器 gpu-node-c 接入集群，控制器在下一轮巡检自动将缺口副本补齐至 3！
cluster.append(SimWorkerNode("gpu-node-c", gpu_total=2))
msg, seq = reconcile_rollout_pool(3, cluster, writable, seq)
print(f"[T3 扩容自愈 | etcd 4/5 (Quorum={q})] {msg}")

# T4：机房光纤故障导致 etcd 仅剩 2/5 节点可达，自动触发防脑裂熔断保护
writable, _ = check_etcd_quorum(total_nodes=5, alive_nodes=2)
msg, seq = reconcile_rollout_pool(1, cluster, writable, seq)
print(f"[T4 多数派丢失 | etcd 2/5] {msg}")
```

运行该脚本，终端将输出完整的闭环自愈与共识保护轨迹：

```text
[T1 初始部署 | etcd 5/5 (Quorum=3)] 期望=3, 存活=3, 偏差=+3 -> 创建 isaac-eval-01@gpu-node-a, 创建 isaac-eval-02@gpu-node-a, 创建 isaac-eval-03@gpu-node-b
[T2 节点宕机 | etcd 4/5 (Quorum=3)] 期望=3, 存活=2, 偏差=+2 -> 创建 isaac-eval-04@gpu-node-b, GPU不足挂起(Pending)
[T3 扩容自愈 | etcd 4/5 (Quorum=3)] 期望=3, 存活=3, 偏差=+1 -> 创建 isaac-eval-05@gpu-node-c
[T4 多数派丢失 | etcd 2/5] 控制平面只读保护：etcd 失去多数派，暂停一切调度变更！
```

---

## 9. 具身连接点：从本章通往机器人技术栈

掌握声明式集群编排后，你已经打通了具身智能“云端工厂”与“边缘机群”之间的任督二脉：

- **Kubernetes `Indexed Job` + GPU 调度 → 大规模强化学习与仿真评测流水线**：衔接具身核心课[Isaac Lab 大规模并行仿真](../../embodied-core/11-Isaac-Lab-Parallel-Sim-and-Randomization.md)与[足式运动强化学习（PPO/AMP）](../../embodied-core/12-RL-Locomotion-PPO-RMA-and-AMP.md)，利用云端多卡并发评测自动筛选能抗极端地形扰动的最优 Checkpoint。
- **云—边—端选型边界 → 机载确定性部署与 Sim2Real 落地**：衔接[遥操作数据采集与 Sim2Real 真机部署](../../embodied-core/13-Whole-Body-Teleop-and-Sim2Real-Safety.md)及[进程、`systemd` 与任务调度](../08-Linux系统与运维/04-进程-systemd-任务调度.md)，坚持“云端重编排、机载轻守护”的分层架构原则。
- **DaemonSet + NVIDIA GPU Operator → 异构 AI 硬件资源池化**：在[AI 容器与硬件运行边界](./09-AI容器与硬件运行边界.md)中，你将进一步理解集群如何自动在每台新上架的 GPU 服务器上安装驱动插件并上报 `nvidia.com/gpu` 可调度容量。
- **VLA 模型服务滚动发布与探针防护 → 具身大模型高可用服务化**：衔接[VLA 基础模型（π₀ / OpenVLA）](../../embodied-core/15-VLA-Foundation-Models-OpenVLA-Pi0-RTC.md)，通过 `startupProbe` 保护数十 GB 权重预热并实现多版本策略灰度对比。

---

## 10. 常见误区

- **把 Pod 等同于“单个容器”，或者把所有微服务全塞进一个巨型 Pod**：Pod 是紧耦合容器共享网络与存储的最小原子封装；独立扩缩容的不同业务组件必须拆分为不同 Deployment 的独立 Pod。
- **把下游数据库/存储连通性写进 `livenessProbe`**：下游短暂抖动会导致全集群存活探针同时失败，引发所有健康业务容器集体自杀重启与冷启动连接风暴；外部依赖检查只应放入 `readinessProbe`。
- **误以为把密码放进 Kubernetes `Secret` 就完成了加密**：标准 `Secret` YAML 仅做了明文等价的 Base64 编码；必须开启 `etcd` 静态落盘加密、最小化 RBAC 权限并结合外部密钥管理服务。
- **给 `etcd` 部署偶数个节点（如 2 节点或 4 节点），或拿 `etcd` 当高速业务缓存**：4 节点与 3 节点一样只能容忍 1 台故障却增加了跨网确认延迟；且 `etcd` 专为控制平面元数据强一致设计，高频写入大体积遥测数据会直接拖垮整个集群控制面。
- **误以为创建了 `NetworkPolicy` YAML 流量就已经隔离，或以为 `StatefulSet` 自动自带数据库高可用备份**：`NetworkPolicy` 必须依赖支持策略执法的 CNI 插件（如 Cilium/Calico）才真正拦截数据包；`StatefulSet` 仅提供固定网络名与独立卷绑定，数据复制与容灾备份仍由数据库自身架构决定。
- **在单台机载嵌入式计算板上强行部署全套重型 Kubernetes**：平白消耗数 GB 内存与闪存寿命，且节点驱逐机制会危及实时电机控制安全。

---

## 小结

- Kubernetes 的本质是一套与机器人负反馈闭环同构的**声明式调谐控制系统（Reconciliation Loop）**：围绕 `API Server`、`etcd`、`Scheduler`、`Controller Manager` 与节点 `kubelet`/`containerd`（CRI），持续消除期望状态（`spec`）与实际观测状态（`status`）之间的偏差。
- **Pod** 是共享网络命名空间与存储卷的最小调度原子；`Deployment` 管无状态滚动升级，`StatefulSet` 管稳定拓扑与专属存储，`DaemonSet` 管每节点守护组件，`Job`/`CronJob` 管大规模批处理与并发仿真评测。
- 生产稳定性依赖精准的资源契约（`requests` 管调度装箱、`limits` 管 Cgroups 硬上限）与三探针分工（`startupProbe` 护冷启动、`readinessProbe` 切流量、`livenessProbe` 治死锁）；`Service`、`Gateway API`、`ConfigMap`/`Secret` 与 `PV`/`PVC`/`CSI` 则完成了网络、配置与存储的彻底解耦。
- `etcd` 依靠 Raft 多数派法定人数（$Q = \lfloor N/2 \rfloor + 1$）杜绝脑裂，生产常选 3 或 5 奇数节点；具身工程中应严守**“云端仿真训练用 K8s 弹性编排，单机机载实时控制用 `systemd`/Compose 精简守护”**的边界。

---

## 练习与参考答案

1. **某具身推理团队部署的 VLA 模型容器冷启动加载显存需 50 秒，且有人在 `livenessProbe`（每 10 秒检查一次，失败 3 次重启）中加入了共享对象存储的连通性检查。请指出这两处设计分别会酿成什么生产事故，以及如何用三探针正确重构？**
   - **参考答案**：第一，未配置 `startupProbe` 时，容器启动到第 30 秒尚未完成 50 秒显存加载就会被 `livenessProbe` 强杀重启，陷入无限 `CrashLoopBackOff` 死循环；第二，当对象存储短暂网络抖动 30 秒时，所有已加载好权重的健康推理 Pod 会因 `livenessProbe` 失败被集体强杀，恢复瞬间全量冷启动引发雪崩。重构方案：配置 `startupProbe` 给足 60 秒以上启动宽限窗口；`livenessProbe` 只检查进程自身事件循环是否死锁；将外部依赖就绪与队列满载检查移入 `readinessProbe`（仅临时摘除新流量而不重启容器）。
2. **对比 3 节点、4 节点与 5 节点 `etcd` 集群：它们达成 Raft 多数派提交分别需要几台节点存活？各自最多容忍几台节点宕机？把 `etcd` 扩到 7 节点能提高集群写入吞吐量吗？**
   - **参考答案**：按公式 $Q = \lfloor N/2 \rfloor + 1$ 计算：3 节点需至少 2 台存活（容忍 1 台宕机）；4 节点需至少 3 台存活（依然只能容忍 $4 - 3 = 1$ 台宕机，因此偶数节点性价比极低）；5 节点需至少 3 台存活（容忍 2 台宕机）。扩到 7 节点**不能**提高写入吞吐，反而因为每次写操作需要等待至少 4 个跨机节点落盘确认而增大写延迟，增加节点仅用于提升极端多机故障容忍度。
3. **在集群中执行 `kubectl apply -f deny-cross-ns.yaml` 创建了一条禁止跨命名空间访问的 `NetworkPolicy` 对象并返回成功，能否就此认定网络隔离已经生效？为什么？**
   - **参考答案**：不能。`kubectl apply` 成功仅代表 API Server 将该策略声明写入了 `etcd`；如果集群底层安装的 CNI 网络插件不支持 `NetworkPolicy` 控制器（如早期简单 Flannel 配置），该规则会被静默忽略而完全不拦截流量。必须选用支持策略执法的 CNI（如 Cilium、Calico）并通过真实跨命名空间连接测试加以验证。
4. **为什么在云端跑 2000 局 MuJoCo 强化学习策略评测非常适合用 Kubernetes `Indexed Job`，而在单台宇树四足机器狗的机载 Orin 板上却严禁部署标准 Kubernetes 来托管 1000 Hz 关节力控进程？**
   - **参考答案**：云端千局评测属于可并行的离散批处理无状态任务，`Indexed Job` 能自动按索引分片装箱到多台 GPU 服务器并在单点故障时自动重试补齐；而单机四足机载端内存与闪存资源受限，标准 K8s 控制面开销沉重，且一旦触发 `kubelet` 驱逐或容器重启，毫秒级失控就会导致机器狗物理摔倒受损，机载实时环应由轻量确定的 `systemd`（配合 `PREEMPT_RT` 与物理绑核）或单机精简容器直接守护。

---

## 参考与来源

- [Kubernetes Documentation — Cluster Architecture & Control Plane Components](https://kubernetes.io/docs/concepts/architecture/)
- [Kubernetes Documentation — Configure Liveness, Readiness and Startup Probes](https://kubernetes.io/docs/tasks/configure-pod-container/configure-liveness-readiness-startup-probes/)
- [Kubernetes Documentation — Indexed Jobs for Parallel Processing with Static Work Assignment](https://kubernetes.io/docs/tasks/job/indexed-parallel-processing-static/)
- [Kubernetes Gateway API Official Specification](https://gateway-api.sigs.k8s.io/)
- [etcd Documentation — Raft Consensus & Fault Tolerance Table](https://etcd.io/docs/v3.5/faq/)
