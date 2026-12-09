# Agent 数据模型

> **Status**: active
> **Version**: v1.1
> **Created**: 2026-10-02 | **Updated**: 2026-10-03
> **Owner**: Peers-Touch Agent Team

---

## 1. 权威实体

共享 wire 类型仍以 proto 为真源；内建工具的 JSON 参数 Schema 是静态
[工具合同资产](modern-chat-agent/unified-tool-contracts.md)，不是第二套 wire
类型或权限存储。

| 实体 | 权威 owner | 稳定身份 |
|---|---|---|
| Agent | Station Agent subserver | `agent_id` |
| Conversation | Station Agent subserver | `conversation_id` |
| Turn | Station Agent subserver | `turn_id` |
| Message | Station Agent subserver | `message_id` |
| Capability Binding | Station Agent subserver | Agent + capability identity |
| ToolCall | Station Agent subserver | `tool_call_id` + attempt |
| MCP Server | Station Agent subserver | actor + `server_id` + revision |
| MCP Tool Manifest | Station Agent subserver | Server revision + tool schema digest |
| MCP Runtime Secret | Declared execution owner | `secret_ref` |
| MCP Process | Declared execution owner | Server revision + runtime epoch |

完整字段与 proto 定义以 `model/domain/agent/` 为唯一跨层合同真源；本文不复制
字段级 schema。

普通 Chat 的模型选择属于 Conversation（产品名 Topic）。覆盖以完整
Provider/Model 对保存；两个空值恢复 Settings 默认继承，字段缺省保持原值。
Conversation 更新使用 `expected_version` 防止丢失并发修改。Agent 的历史
模型字段不参与普通 Chat 默认解析；Profile 文档和扩展仍归 Agent 持有。

### 原 Agent 全局检索

`agent_search.proto` 定义原 Conversation 查询与打开合同。JWT Actor 限定
可访问 Agent 定义及自己的未删除 Conversation（含归档）。原 user/assistant
消息沿已选 display branch，排除 tombstone、system/tool 和未选 sibling。
查询使用原表，不产生第二个会话索引或权限存储。

每页默认 50、最多 100 项；literal query 最多 128 Unicode 字符；
kind/原 ID keyset cursor 绑定精确 query 和 actor。命中保留原 Agent、
Conversation、message、Turn、seq 和 message revision，snippet 有界。
Resolve 在原事务锁定 Agent/Conversation，复核权限、版本、branch 与原消息
revision；变化或撤权不能被替换成别的消息。这个定位引用本身不授予资源访问。

### Conversation 可靠命令

Mobile 的 `AgentCommand.conversation` 包装原创建、稀疏更新、归档、恢复和批量
删除合同。`ConversationService` 的原事务函数同时供普通 API 和该可靠入口使用；
可靠包装不持有另一套会话、队列或删除实现。原 `RevisionCommand` 表以认证 Actor、
command kind 和幂等键保存确定性 payload hash 与不可变结果。

创建、更新、归档、恢复及其结果在同一个事务提交；Topic 模型与 Provider 仍须
成对替换。结果包含当时的对象版本和原 ChatTaskService 在该事务内读出的 Task ID。
之后对象改名、归档或删除不能改写旧回执。`agent/command/lookup` 仅按原 Actor
查询该回执，不重建已删除对象，也不执行请求；不同内容复用同一键得到冲突。

批量删除仍经下面的原两阶段清理流程。在清理前，原 `RevisionCommand` 保存
精确请求 hash，空结果表示尚未提交可见删除。查询此状态返回无回执；原请求
可以沿原 reset fence 重试，异内容和异 scope 在不可逆清理前被拒绝。最终删除
事务只允许一次写入结果，包括全部 tombstone；已完成 cleanup 不被再次执行。
ExternalRuntime reset 的原版本增加也保留在结果中。Native 对原对象 ID、Actor、
状态、版本及整批成员校验后才接受回执；只恢复原回执，不提交新的请求身份。

### 内置个人助手

MA-C01/MP-J06 的小派（英文 Peer）由原 AgentService 持有。认证后的
`personal-assistant/ensure` 不接受 actor、Agent ID 或核心定义；Station 以
账号 PTID 和固定产品 namespace 的摘要生成稳定 ID，数据库主键仲裁并发创建，
事务锁定并读回原对象。重试得到同一个对象，跨账号得到独立个人工作上下文。
`builtin_key` 与 `core_revision` 只由 Station 设置；名称不作为内置身份证据。
已存在的用户 `assistant` 或 `Peer` 不被接管。普通 Agent 的名称唯一性只检查
普通 Agent，内置显示名称不占用个人名称。

核心名称、标题、说明、private 可见性及 identity prompt 由产品维护；原更新
入口拒绝修改，省略字段保留核心。删除及删除预览在任何清理之前拒绝内置对象，
事务内再次检查。个人 instructions、模型配置、偏好与记忆沿各原 Owner 更新。
核心升级锁定该对象，只更新产品字段并增加 Agent version，原能力绑定同步
rebase；历史 Turn pin 和个人数据不重写，发布原 authority invalidation。
当前定义不自动授予任何工具权限。

此选择对应 MAP-F07/G02：按名称接管会误认个人对象；客户端各自补建会产生
双端重复。代价是首次初始化需要一次认证的写操作；无写准入时不得伪造本地
小派。模型默认仍沿 Settings/Conversation，而非固化在内置定义。
设计复核覆盖账号隔离、并发主键仲裁、核心保护、升级与个人数据分离；
真实双端初始化及原生页面证明仍待执行。

### 删除事务

Topic 单删与批量删除共用原 Conversation 删除 owner，普通入口为 Station
`conversation/delete-batch`，可靠入口包装同一批量合同，输入为
会话 ID 与调用方回读的版本。Station 按 ID 排序锁定全部成员，检查 Actor、
版本和活动/排队 Turn 后提交整组 tombstone；任何前置检查失败均不删除成员。

外部运行目录由 ExternalRuntimeService 的持久化 reset fence 管理。整组
fence 在一个事务内准备，再执行目录 cleanup，最后在一个事务内提交 reset
结果与全部 Topic 删除。目录清理不可逆；部分 cleanup 失败时全部 Topic
保留并受 recoverable fence 保护，不能把已清理目录恢复为可运行 binding。
删除重试沿用原 reset fence 和版本；通用启动 reset 恢复器跳过删除 fence，
避免单独提交一个成员而释放整批保护。进程中断后成员继续被 fence 阻止运行，
由原批量删除请求重试提交；当前不承诺后台自动完成整批删除。

Agent 删除复用上述删除 owner，同时检查活动 Evaluation，清理 Agent 的
Topic、capability/knowledge/skill 绑定及 workspace/file 元数据，再删除
Profile 记录。共享 OSS blob 保留在 OSS owner 下，不按 Agent 删除共享内容。其他 Actor
仍持有该 Agent 的 Topic 时拒绝删除。会话创建与新 Turn admission 锁定
Agent，以防与 Agent 删除并发产生孤儿会话。历史 Turn、Message、执行
receipt 和事件保留为审计数据，不作为活动 Topic 展示。共享 Skill、知识
资源和 MCP Server 不随 Agent 删除。

Desktop 仅在 Station 成功后清理对应 Topic、草稿、消息缓存和运行投影。
批量命令失败不做乐观删除，也不回滚整个 store 覆盖无关并发更新。

## 2. Turn 状态

```text
admitted
  -> running
  -> waiting_for_tool
  -> continuing
  -> completed

admitted|running|waiting_for_tool|continuing
  -> cancelled|failed
```

终态不可回退。重试创建受 fencing 约束的新 attempt，但不允许重复提交已认可的
side effect。

## 3. ToolCall 状态

```text
prepared -> dispatched -> succeeded
                     \-> failed
                     \-> cancelled
```

Station 持有 ToolCall 状态与 lineage。`STATION` ToolCall 由 Station executor
在本地记录 effect/receipt 后继续；`CLIENT_CAPABILITY` ToolCall 仅在有效
capability session 内由 Desktop 执行，并返回包含 attempt 与执行结果的
receipt。重复 receipt 必须幂等，过期或错误 fence 必须拒绝。

## 4. MCP Server 与 Tool Manifest

`McpServer` 至少包含 `server_id`、`ptid`、名称、transport、execution owner、
脱敏 transport 配置、secret refs、enabled、revision、runtime status 与
discovered tool snapshots。`stdio`、`http`、`sse` 不隐含执行位置。

每个 discovered tool 发布独立 `CapabilityManifest`：

```text
mcp server revision + tool name + input schema
  -> immutable MCP tool manifest version
  -> AgentCapabilityBinding
  -> CapabilityReadinessSnapshot
  -> ToolCall.execution_owner
```

ToolCall admission 后不得因 Server 更新、设备上线或模型参数改变 owner。Server
更新发布新 manifest version；旧 readiness snapshot 只能完成已提交调用，不能
接收新调用。

## 5. 能力绑定

`AgentCapabilityBinding` 表达 Agent 对版本化能力的选择；
`CapabilityReadinessSnapshot` 表达当前 actor/device/runtime 是否可执行。

Turn admission 同时要求：

- binding 存在且未撤销；
- manifest identity 与版本匹配；
- `CLIENT_CAPABILITY` 需要 actor/device capability session 有效；
- `STATION` 需要 Station MCP runtime readiness 有效；
- readiness 为 ready；
- 所需 executor 与 secret reference 在声明的 owner 边界内可解析。

## 6. 持久化与恢复

澄清问题复用 ToolCall 的 bounded arguments，答案保存于
`clarification_answer`。现有 `SubmitToolApprovalDecisionRequest.answer` 仅允许
用于 `ask_user`；同一决策的 payload hash 包含答案。空答案、超限答案、
非澄清工具携带答案，以及相同幂等键下的不同答案必须拒绝。
成功执行后答案通过既有 ToolResult/Message 投影进入时间线；重启回读恢复同一
问题、答案及 ToolBatch，不生成替代 Turn。人工等待仍受执行期限和原运行预算约束。

Station 持久化 Agent、Conversation、Turn、Message、MCP Server、
Tool Manifest、Binding 和 ToolCall 权威记录。Desktop 可缓存投影，但重启后
必须按稳定 ID 从 Station 重建；Desktop 本地只恢复 secret refs 对应的密文和
`CLIENT_CAPABILITY` runtime state。

最小可用 Journey 的恢复判定要求：

- 同一 Agent ID；
- 同一 Conversation ID；
- 同一最终 Assistant message ID；
- 相同内容 hash；
- 同一 MCP Server/Tool binding 可按 owner 重新建立 readiness；
- Station-local MCP 不依赖 Desktop capability session。

## 7. 类型映射

| 层 | 表示 |
|---|---|
| Model | `model/domain/agent/*.proto` |
| Station | 生成类型 + Agent domain/service/persistence |
| Desktop Rust | Tauri application/gateway DTO |
| Desktop TypeScript | Agent store/runtime projection |
| Acceptance | 只读 receiver 与 Station readback evidence |

任何层都不得以私有同名结构替代共享 proto 或 Station 权威身份。
