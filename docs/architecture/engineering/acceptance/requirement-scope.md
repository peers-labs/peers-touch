# 单位集、拓扑关系与 Suite 生产合同

> **Status**: active
> **Owner**: Acceptance Infra / 各业务 Feature owner
> **Updated**: 2026-11-26

本合同落实已确认的默认单位集选择。唯一入口仍为
`tooling/scripts/acceptance-run.py`；不创建 PlanMount、审批链、第二个
Session 或另一个资源调度器。业务注入的完整度、实际运行和性能是不同状态。

## 请求与范围

无 Gate/Plan/completion/full/catalog 选择器的普通请求，直接读取本次 Git
变更，经原 `acceptance-plan.py::plan` 的 Registry 与 behavior-rules
产生影响集合，再由 `core/requirement_scope.py` 编译必要义务闭包。
不会隐式加载历史 Plan。显式 Plan 和旧 Gate 入口保留其选择合同。

```bash
make acceptance-unit
make acceptance-single-station FEATURE=<registered-feature>
make acceptance-cross-station FEATURE=<registered-feature>
make acceptance-multi-federation FEATURE=<registered-feature>
make acceptance-global
python3 tooling/scripts/acceptance-run.py --coverage unit \
  --feature <registered-feature> --max-resource stations=2 --dry-run
```

`--coverage unit|global` 决定功能范围，`--topology-group` 决定所需关系，
`--level 1|2|3` 只是 single-station/cross-station/multi-federation 的别名。
`--max-resource stations|federations|relays|desktop|mobile|actors=N` 是硬上限。
`scaleHint` 只给参考布局；不得为了凑数启动未消费的资源。
平台通过 `--platform-cell` 显式选择，不能以一个 OS 核销另一个 OS。
`--changed-file` 可供精确源范围验证；实际整轮来源保留在 scope 中。

### 快捷范围与一级、二级、三级

| 用户选择 | CLI | Make 入口 | 当前选择或校验条件 |
|---|---|---|---|
| 默认：验收本次改动 | `--coverage unit --topology-group auto` | `make acceptance-unit` | 从本次改动和依赖选择必要 Case，再选择可行拓扑 |
| 一级：单 Station 验收 | `--coverage unit --level 1` | `make acceptance-single-station` | variant 声明恰好一个 Station |
| 二级：双 Federation（跨站）验收 | `--coverage unit --level 2` | `make acceptance-cross-station` | 当前仅检查 variant 声明至少两个 Station |
| 三级：多 Federation 验收 | `--coverage unit --level 3` | `make acceptance-multi-federation` | variant 声明至少两个 Federation |
| 显式全局验收 | `--coverage global` | `make acceptance-global` | 选择全部适用产品要求，保留业务接入缺口 |

前三个级别只选择拓扑关系。功能范围仍由本次改动、显式 Feature 和必要依赖决定；
每个生产者保留原完整断言。资源数量来自实际 Case，表中的级别不会固定客户端、
Actor 或 Relay 数量。`--tier` 另行筛选检查类型或执行阶段。

产品侧统一命名为：一级单 Station，二级双 Federation（跨站），三级多 Federation。
二级当前沿用 `cross-station` 参数名。`requirement_scope.py` 的二级筛选只检查
Station 数量，三级筛选只检查至少两个 Federation，尚未完整区分双 Federation
与多 Federation 的业务约定。表中的“当前筛选条件”记录实现现状，业务关系仍须由
Case 声明和断言验证。

当前单位集注入只有 `chat-mixed-client-same-station` 的两个 Case 和
`chat-details-panel-boundary` 的一个 Case，均为单站。二级、三级的选择参数已经
实现，但尚无对应已注入 Case；旧指定 Gate 按其原合同执行。全局仍须列出未注入要求，
不能将已接入的单站 Case 当作全部产品范围。

### 每个级别具体验哪些业务

三个级别使用同一个业务候选集合：Federation、Station Access、Desktop Shell、
Mobile、Chat、Social、**Agent**、Applet、Station Dashboard、Channel、
OAuth Login Broker、X Config。先按改动或显式 Feature 选目标，再补已声明的消费方、
必要前序和依赖；级别没有固定模块套餐，也不表示这些模块每次全部执行。

| 级别 | 本级业务范围 | 依赖与平台范围 |
|---|---|---|
| 一级：单 Station | 所选业务的本站操作、持久化、可见结果和恢复；包括受影响的 Agent 功能 | 保留实际需要的 Station 选择、登录、配置、权限及客户端生命周期；平台按 Case 声明 |
| 二级：双 Federation（跨站） | 所选业务的两 Federation 关系、发现、授权、投递与接收，以及合同规定的拒绝 | 保留各参与端所需前序和依赖；客户端方向、角色和撤权等条件逐项声明 |
| 三级：多 Federation | 所选业务的多个上下文、成员重叠、上下文切换、无共享或多共享关系及隔离 | 保留关系变化前后的必要状态、身份和观察端；不能用一个上下文的结果核销另一个 |
| 显式全局 | 上述全部业务域的全部适用产品要求与平台、角色、关系、状态组合 | 未接入、未声明适用关系或设备不足的要求保留缺口；不以已接入 Case 数充当完整分母 |

以下列出各域已有合同中的功能候选及关系边界，**不是已接入、可执行或已通过清单**。
每行仅在本次影响、显式选择或必要依赖命中时纳入。具体操作和断言以链接中的
Capability、Feature 及原生产者为准。

| 业务域与合同 | 一级的功能候选 | 二级、三级的业务关联与边界 |
|---|---|---|
| [Federation](../../../../tooling/acceptance/capabilities/federation.yaml) | 账本、治理和本端上下文投影 | 成员加入、退出、重新加入、归档与各端投影；成员关系由 Case 明确 |
| [Station Access](../../../../tooling/acceptance/capabilities/station-access.yaml) | Station 身份、Access Gate、登录与权限作用域 | Federation context、发现和搜索范围、Direct/Group 创建的上下文一致性及访问隔离 |
| [Desktop Shell](../../../../tooling/acceptance/capabilities/desktop-shell.yaml) | 启动、窗口、菜单、托盘、焦点、安装与清理 | 所需 Desktop 的入口与生命周期；跨站业务命中不自动要求重验全部安装场景 |
| [Mobile](../../../../tooling/acceptance/capabilities/mobile.yaml) | 所选移动端导航、鉴权、生命周期及业务界面 | 所选跨站业务在对应移动平台上的操作与接收；iOS、Android、真机不能相互替代 |
| [Chat](../../../../tooling/acceptance/capabilities/chat.yaml) | Direct/Group、消息、详情、多设备、恢复及通话中的受影响功能 | 发现、建会话、投递、接收及权限变化；无共享或多个共享 Federation 时按 Direct 合同验证拒绝 |
| [Social](../../../../tooling/acceptance/capabilities/social.yaml) | Moments 发布、受众、互动及可见结果 | 跨站私有投递、受众和撤权边界；跨 Federation 私有投递仍未证明，不能套用 Chat 判定 |
| [Agent](../../../../tooling/acceptance/capabilities/agent.yaml) | Provider/Model、对话与 Turn、工具批准和执行、MCP、Connector、知识/记忆、工作区及恢复 | 只有明确声明本级关系的 Agent Case 才能证明本级；现无单位集注入，不能从多节点或外部工具名称推断 Federation 适用性 |
| [Applet](../../../../tooling/acceptance/capabilities/applet.yaml) | 打开、A→B 切换、关闭、唤醒与运行时存活 | 现有合同为本地 Desktop 生命周期；跨 Federation 业务关系尚无已注入 Case |
| [Station Dashboard](../../../../tooling/acceptance/capabilities/station-dashboard.yaml) | 管理面只读投影与页面入口 | 只验证所需 Station 的管理投影；不向普通客户端添加治理或拓扑操作 |
| [Channel](../../../../tooling/acceptance/capabilities/channel.yaml) | Lark 连接、请求者授权、工具调用批准、投递与撤销 | 按 Actor、连接、租户和授权边界验收；这些隔离维度不能替代 Federation 关系声明 |
| [OAuth Login Broker](../../../../tooling/acceptance/capabilities/oauth-login-broker.yaml) | 登录代理、持久化记录、刷新、密钥轮换及操作员投影 | 在所选登录或授权链路中作为目标或依赖；不会因 Federation 数量增加而自动全跑 |
| [X Config](../../../../tooling/acceptance/capabilities/x-config.yaml) | 会话、签名配置发布及客户端配置投影中的受影响功能 | 在所选配置消费链路中验证；发布渠道与 Federation 上下文分别按原合同判定 |

二级、三级不是累加执行前一级所有模块。现行实现会对每个选中 Case 校验拓扑；
Case 只有单站 variant 时，二级或三级返回拓扑不满足，不会自动改成跨站 Case。
既有跨 Station Gate 也不能仅凭名称算作“双 Federation”证明。

### Agent 是否要验

**要纳入影响选择，不能默认排除；是否执行哪些 Agent 功能由实际合同决定。**

- 修改 Agent 自身路径，或显式选择 Agent Feature：纳入对应 Agent 目标和完整生产者。
- 修改公共鉴权、配置或传输：沿已声明消费关系纳入受影响 Agent；当前 Agent 缺少
  `execution.consumes`，不能声称公共改动已自动完整覆盖它。
- 只修改 Chat Details 分隔线，且没有 Agent 消费关系：不扩展为 Agent 全量回归。
- 显式全局：包含全部适用 Agent 要求，接入缺口也必须列出。

例：选择 [`agent-minimum-usable-chat`](../../../../tooling/acceptance/features/agent-minimum-usable-chat.yaml)，
原合同要求选定 Direct Model Agent、完成受治理的 MCP 调用、显示并持久化最终回答，
以及 Desktop 重启后恢复同一对话和结果。工具调用成功不能独自核销整条合同。
其旧指定入口为 `--gate agent-minimum-usable-chat-native-e2e`，按原 Home Station
环境合同执行，不受一级、二级、三级快捷入口替代。

[`node-connectivity-agent-fencing`](../../../../tooling/acceptance/features/node-connectivity-agent-fencing.yaml)
验证共享 PostgreSQL 下两个执行节点的租约到期接管、旧执行者拒写、唯一终态和外部
效果恢复。**多节点执行权不等于双 Federation 或多 Federation 业务验收。**

2026-11-26 按当前声明核对：Agent 有 44 个 Feature，单位集 `execution` 注入为 0。
三个级别显式选择 `agent-minimum-usable-chat` 的只读预览均保留该目标及旧 Gate，
但 `matrix` 为空、`ready=false`，返回 `agent-minimum-usable-chat.execution` 的
`BUSINESS_INJECTION_REQUIRED`。因此目前只能按已有指定 Gate 合同验证对应范围，
不能报告“一级/二级/三级已经覆盖 Agent”。二级参考数量仍显示一个 Federation，
也不能当作用户约定的双 Federation 实际资源清单。

### 影响传播的边界

反向消费传播仅从受影响目标扩展。随后向前补充依赖，不能把补进来的公共
鉴权当成新的受影响根，再扩散到它的全部消费方。能力消费环允许有限固定点
闭包；只有明确 temporal/proof 边进入执行 DAG，执行环仍拒绝。
未映射路径、未注册 Feature 或缺少执行声明产生
`BUSINESS_INJECTION_REQUIRED`，不会把它解释成“无需验收”。

## Feature 注入

Feature 可增加一个 `execution` 对象：

```text
execution.consumes[]                 # 实际消费的 Feature ID
execution.cases[]:
  id                                # Feature 内稳定 Case ID
  producerGate                      # 原 Catalog 生产者
  sourcePaths[]                     # 该 Case 的变更路径
  steps[] / assertions[]             # 原业务合同引用
  dependencies[{kind, case}]         # temporal / spatial / proof；完整 Feature/Case
  unitVariants[]                    # 单位集适用的 variant ID
  minimumSeconds                    # 必要观察时间下界；不是性能实测
  variants[]:
    id / runtimeCell / evidenceClass / conditions[]
    topology:
      stations[] / relays[] / actors[]
      federations[{id, members: {station: active|pending|removed}}]
      clients[{id, kind, platform, deviceKind, device, actor, station}]
```

声明必须来自业务 Feature、Step、Fixture 和原判定合同。Infra 只验证
引用结构、角色绑定、关系、数量和预算；不能编造产品断言或缩减原 Gate。
不同设备不可占用同一 device role；同 Actor 多设备与多个 Actor 保持不同。
Federation 成员允许重叠；正向、无共享、多共享、撤销等条件由 Case 声明。

当前默认保持完整生产者粒度：选中原 Gate 的一个 Case 时，包含同生产者
全部声明的 Case。业务 owner 提供单独完整的较小生产者后才能缩小；
不得把文本互发的切片发布为完整 mixed Chat Gate PASS。
未声明的旧业务 Feature 保留执行注入缺口，显式旧 Gate 可按原完整合同运行。

每个矩阵单元绑定 Feature/Case/variant、Step、断言、平台、角色和条件。
所选生产者只有在匹配单元平台并获得原始、清理完整的正式证明时才能核销该行。
`steps` 与 `assertions` 使用 `path.py#Class.method` 或
`path.py#REQUIRED_ASSERTIONS:member` 引用；canonical 结构校验解析原符号。
原业务报告在 `runtime.requirementEvidence` 中逐引用注入
`{assertionName, passed, evidenceClass, artifactRefs}`。`assertionName`
必须对应原报告中通过的断言，证据类别必须匹配该 variant，非空证据引用
必须属于原 producer 的不可变 inventory。Runner 从原 manifest 和报告读取
这些观察；仅传入 `PROVEN` 字样不能增加 V，Harness 观察不能核销 UI 要求。

相同 Gate 的多平台执行保留原 `id`，以 `dispatchId = id::runtimeCell`
区分 Session 义务。平台顺序保留业务声明顺序。前置证明优先绑定所需
同平台单元；跨平台前置没有同平台候选时消费其全部显式适用单元，
不能按 Gate ID 取最后一条 PASS。解析单元同时传给准备 owner 与实际 Gate
子进程。矩阵 digest 进入续跑上下文，范围或数量变化不能沿用旧请求。
总账分列 `E/N`（本请求执行）、`V/N`（有效原证明）、`K/N`（结果记账）；
阻塞或其他平台的 PASS 不增加 V。未注入的产品要求单列缺口，
其未知 Case 数不能伪称完整的全局分母。

## Suite 的实际所有权

`core/suite_execution.py::SuiteExecution` 持有一次准备得到的真实 runtime，
Scenario 回调只获得已准备的 handle。每次 attempt 的 producer key 包含
Suite、Case、完整执行身份、输入、断言集合和证据级别；相同 key 生产一次，
多个 consumer 引用原私有观察。改变 generation、Actor、Fixture 或合同
不能在原 Suite 中重绑后复用。

私有断言身份包含 source、Actor、client、Station、generation、Fixture、
state/key epoch、Step 合同。后继显式声明所消费前序的完整身份。
它可用于同 Suite 的后继动作，不是已发布 Gate proof；同生产者的正式
proof 依赖会造成封存等待环，编译时拒绝。

所有所需 Scenario 完成、观察完整、反向清理成功且原
`SuiteRuntimeLedger` 校验通过后，才调用原生产者的封存 writer 一次。
任意失败不发布部分成功子项。该通用接口的合成验证只证明生命周期与
身份约束；真实业务 proof 仍由业务实现和 Runner 原证明校验产生。

当前业务注入示例为 `chat-mixed-client-same-station`。它从原 mixed-client
Feature 中划出原本独立的同站 Gate；原 Capability 的五个必需 Gate 不变。
单位集包含 `entry`、`messaging` 两个 Case，共用 1 Station、1 Federation
context、1 macOS Desktop、1 iOS Simulator、2 个不同 Actor。
`entry` 通过原生语义控件选择 Station、填写账户密码并进入 Chat；
`messaging` 保留原六项断言和 HARNESS 类别。后者不能证明消息操作或渲染的
可见 UI 行为。跨站、多设备、恢复及通话 Gate 保留原 Feature 和完整合同；
其他 Feature 缺少 execution 注入时仍报告缺口。

`chat-details-panel-boundary` 复用原同站 Direct Gate 的完整合同，用
1 Station、2 Desktop、2 Actor 检查 Details 打开及重开后的整高边界与截图
像素。该 Case 的 UI 观察引用原截图，不把原消息 Harness 断言改标为 UI。
群聊在原 Group Gate 内使用同一观察器；未执行的主题、自聊和窗口尺寸
状态继续保持未证明。

该单位集的 Runtime Topology 如下；箭头仅表示客户端到 Station 的业务网络流：

![同站 Chat 单位集的产品运行拓扑](same-station-runtime.svg)

Desktop 在启动后立即登记清理所有权，登录中途失败也会释放进程和存储。
同站登录后直接读取已认证 Actor 身份，不重复水合或重启客户端。
业务失败与清理失败同时发生时保留原业务错误，并附加清理错误；
任一失败都不能封存成功的 Suite 子项。

## 预算与证据

预算遵守 [execution-budget.md](execution-budget.md)。默认热态 180 秒、
缓存改动 600 秒、冷态 900 秒，显式全局 3600 秒；使用
`--temperature warm|cached|cold`。这些是待实测目标，不是已取得的性能结论。
必要观察下界超过预算时保持矩阵，报告不可行；不删除长时用例。

准备、排队、动作、观察、清理、封存和返回共享同一总期限。资源与构建
复用不等于跨请求 proof 复用；后者继续要求清洁预算耗尽、同源码、图、
上下文、政策、原 manifest 与成功清理。业务失败或修复后的新源码不能
直接继承旧 PASS。
聚合报告与 Session 封存在发布阶段使用该总期限内的保留时间，
不再次按工作阶段扣留一段清理尾部，也不创建额外请求期限。
