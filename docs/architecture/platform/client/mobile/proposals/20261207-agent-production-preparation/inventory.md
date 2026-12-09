# 现状与接线差距

> **Status**: draft
> **Updated**: 2026-12-07
> **Owner**: Mobile / Agent
> **Evidence**: 当前 `peers-agent` 工作树源码；仅源码核对，没有原生运行证明

路径均相对仓库根。下列 `verified_fact` 指源码中已观察到的行为或结构，
不表示端到端能力已经运行通过。HEAD 不包含当前未提交原型内容；
[源码记录](file:///home/shuxian/peers-some/peers-agent/deliverables/mobile-agent-landing-preparation-20261207/source-evidence.json)
保存相关文件摘要及工作树状态。

## 源码事实

| ID | 类别 | 观察与证据 | 实施含义 |
|---|---|---|---|
| MAP-F01 | verified_fact | `apps/mobile/src/components/MobileShell.tsx` 的 `TabId` 和 `app/navigation/navigationDescriptors.ts` 只有 chat、moments、settings | 新增 Agent 必须进入原导航描述、路由栈和 Shell；对话沿现有 detail 隐藏底栏策略 |
| MAP-F02 | verified_fact | `apps/mobile/src/runtimes/runtimeRegistry.ts::createMobileRuntimeDescriptors` 没有 Agent descriptor；`services/gateways/` 没有 Agent gateway | 需要原 registry 中的 Agent 运行时和类型化 gateway；页面不能拥有连接与恢复循环 |
| MAP-F03 | verified_fact | `apps/mobile/src/services/stationTransport.ts::StationTransportOperation` 尚无 Agent 操作；原 `createGatewayTransport` 把请求转换为已登记 operation | 不能仅往 UI 加 `/agent/*` 路径；必须补 TS/Rust 的具体 operation 适配及鉴权 |
| MAP-F04 | verified_fact | Rust `runtime/station_transport/mod.rs::open_realtime_response` 固定 GET `/events/stream`；`StationTransportRuntime.realtime` 是 `Mutex<Option<ActiveRealtime>>`，安装新流会 abort 旧流 | 原 Agent 两种 POST SSE 不能直接复用现有单槽 start；扩展原 transport 的隔离句柄和固定 operation，避免顶掉社交流 |
| MAP-F05 | verified_fact | `runtimes/mutationAdmission.ts` 的 domain 与 freshness 读者归 Social；同时核对 Session 和恢复投影 | 复用原 Session admission，但必须设计 Agent readiness 与 domain admission 的正确映射，不能把 Agent 当 Social 域或另造登录状态机 |
| MAP-F06 | verified_fact | `apps/mobile/src/contracts/agentV2Contract.test.ts` 已有 Agent、Turn、审批、执行、资源等 protobuf round-trip 检查 | 可复用 wire 类型及契约检查；它们不证明 Agent 网关、页面、工具执行和两端竞争 |
| MAP-F07 | verified_fact | Desktop `store/agent.ts::loadAgents` 空目录时 `createAgent({ name: 'assistant' })`；Station `service/agent_service.go` 现行创建为一般 Agent，ID 随机生成，名称按账号检查 | 不等于产品内置小派；不得凭 `assistant` 名称接管或迁移已有个人 Agent |
| MAP-F08 | verified_fact | Station `agent.go` 登记 `/agent/create`、`/agent/turn/queue/edit`、`/agent/conversation/events`、`/agent/events/subscribe`；现有 Agent/Conversation service 有账号及版本检查 | 复用原 Owner，逐项匹配响应及缺失语义，不从新 Mobile 服务重新实现业务 |
| MAP-F09 | verified_fact | `model/domain/agent/agent.proto::SubmitTurnRequest` 捕获文字、附件、模型、幂等 key；`ListQueuedTurnsResponse` 有容量、会话版本 | 默认 FIFO 发送可以沿原准入；容量、未知结果与版本仍由原 Owner 返回 |
| MAP-F10 | verified_fact | `EditQueuedTurnRequest` 只有新文字、entry revision、conversation version 和幂等 key；`service/turn_queue_edit_service.go::Edit` 明确保留附件、原 lease、Turn 和 FIFO 序号 | 原型完整编辑快照不能直接映射为当前文字编辑命令；现有公开队列操作不能证明暂停/排序/插队/全部停止 |
| MAP-F11 | verified_fact | `ConversationHandlers::HandleStreamConversationEvents` 接收 `StreamTurnEventsRequest`，要求 Conversation、Turn，支持 attempt fence 与 after_sequence；`EventStreamHandlers::HandleSubscribe` 接收 Agent、Task、after_event_seq | 两套序号与身份分别保存；前者不是无身份的全局 Conversation 监听，也不是 `/events/stream` 的 Last-Event-ID |
| MAP-F12 | verified_fact | `model/domain/agent/orchestration.proto::TaskRun` 有 `canonical_conversation_id`；Conversation handler 用 `enrichTaskIDs` 补原 Chat Task identity | Tasks 是原工作投影；新空 Conversation 与首个准入 Turn 的 Task 建立时机不能由手机凭空补 Task ID |
| MAP-F13 | verified_fact | `execution_target.proto::ExecutionPlacement` 有 target、sandbox_ref、capability/binding/revision，没有一个可直接用作手机标题的设备显示名 | 执行事实沿原 Task/Turn/能力投影组合；设备名、在线与只读需要完整 Owner 映射，不能从网络状态猜 |
| MAP-F14 | verified_fact | `packages/client-chat-core/src/agentChatCache.ts` 已有共享衍生 replica；`packages/client-storage/src/index.ts` 已登记 Agent cache、`agent.composer-draft`、actor-scoped `config.preference` | 有可复用缓存与存储域；仍需 native adapter、typed draft、scope 清理和 freshness，不能用 Web localStorage 保存敏感个人工作 |
| MAP-F15 | verified_fact | Desktop `store/agentSearch.ts` 按传入 topics 扫最多 50 个，最多返回 40 个内容结果；Station `session_search_service.go` 是当前 Agent 内的工具检索 | 都不能直接证明 Mobile 所需“账号全局、含归档、请求与回答定位”的搜索合同 |
| MAP-F16 | verified_fact | `packages/ui/composite/src/mobile-agent/` 已有目录、会话、队列、管理抽屉和过程呈现；原型 `agent-queue.ts` 本地改排序并把活动轮改为 stopped；`agent-state.ts` / `useMobileAgent.ts` 持有样例业务推进 | 复用呈现与纯语义；样例状态、计时器、关键词管理规划器不能进入生产调度路径 |
| MAP-F17 | verified_fact | `apps/mobile/package.json` 未依赖 `@peers-touch/ui-composite`；已依赖 client-chat-core / client-storage / ui | 接共享呈现时补 package consumer 和 exports/CSS 的实际构建验证 |
| MAP-F18 | verified_fact | `module-governance.mjs context --changed-file packages/ui/composite/src/mobile-agent/MobileAgentSurface.tsx` 返回 `uiSurfaces=[]`；总账 mobile-chat 仍 drafting | 当前没有完整原生 Agent surface 准入。需要真实源链、共享组件及 production adapter 登记；不能伪造已存在 adapter |
| MAP-F19 | verified_fact | `tooling/acceptance/domains/mobile.yaml` 没有 Agent capability；Mobile whole-product inventory 没有 Agent；已有 Agent event/offline features 主要面向 Desktop | 需要在原 Acceptance 体系接入 Mobile Agent；不新造证据系统，也不把 Desktop Gate 当作手机通过 |
| MAP-F20 | verified_fact | 现有 `offline_queue.proto` 的 op type 是 workspace/file、memory、Agent config，未声明普通 Turn 发送 | Agent 业务等待队列、Mobile 命令 ledger、旧 offline operations 是不同对象；不能按文件名误接“消息离线发送” |

## 归属与复用

| 内容 | 唯一业务 / 生命周期 Owner | Mobile 接入点 | 可复用与需补齐 |
|---|---|---|---|
| 小派、普通 Agent、核心文档 | Station Agent | Agent gateway + runtime +共享资料页 | 原 Agent CRUD；内置身份、初始化及保护需补 |
| Conversation、Turn、历史、分支 | Station Conversation / Turn | 原 Rust transport、Agent runtime、共享 Surface | 生成合同、共享 cache；实时 reducer 和受控命令适配需逐项核对 |
| TaskRun、电脑/沙盒工作 | 原 Task /执行 Owner | 同一 Tasks 投影与标题、等待状态 | canonical conversation、执行落点；readiness、设备名、读权限需完整映射 |
| 排队、取消、提升 | TurnAdmissionService / Turn Owner | 原 Mobile command admission 与 Agent 投影 | FIFO、文字 edit、cancel；完整控制语义需补原 Owner |
| 澄清、审批 | ToolCall decision Owner | 原命令 ledger、共享审批呈现 | decision revision/hash、幂等与 continuation；真实双端消费需接 |
| 模型目录与凭证 | 原 Provider / Settings；Topic override | 脱敏目录与共享 ModelPicker | 双字段模型身份、Topic CAS；无模型和授权失效恢复 |
| 草稿、阅读、展开、编辑快照 | 原 Mobile typed draft / storage /导航 | 原存储 adapter 与 navigation stack | 不等于业务队列；需按账号、Conversation、版本区分 |
| Tasks Pin/顺序 | 账号列表偏好 Owner | 原 `config.preference` 或其已授权持久化 adapter | 不改变 Task/Turn；持久化与多端策略需明确 |
| 材料、文件字节、成果版本 | 原资源、Artifact Owner；native port | picker、opaque ref、授权读、系统输出 | 未完成上传不提交；缓存不授予字节访问权限 |
| 呈现与触控 | packages/ui、Mobile Presentation Policy | 真实 Mobile adapter | 同一 UI；新业务 adapter 不复制样例 scheduler |

## 必须补的合同

| ID | 差距及证据 | 建议由原 Owner 完成的内容（proposal） | 解除条件 |
|---|---|---|---|
| MAP-G01 | 完整 surface 映射缺失（F18） | 原型入口、shared export、production adapter/source chain、保护类和本次确认绑定；区分接线前准入与接线后 native proof | 合法登记与源码确认可核验，不能用空文件占位造准入 |
| MAP-G02 | 内置初始化缺失（F07） | 账号隔离、并发幂等初始化、不可冒充的内置标记、核心定义升级与个人数据分离；检查 Desktop 空目录补建调用的相互影响 | 同账号双端只取得一份内置工作身份；个人旧 `assistant` 不被替换 |
| MAP-G03 | transport / admission 不覆盖 Agent（F02～F05） | typed read/write/stream operation；固定路由；session/generation fencing；句柄隔离、断开、限量及清理；原 admission 的 Agent freshness | TS/Rust/registry/Session 一致；Agent 与社交互不抢连接 |
| MAP-G04 | 完整队列控制不成立（F09～F10、F16） | 原 TurnAdmission 增补完整快照编辑、暂停/恢复、稳定 ID 排序、立即执行及停止全部；与 promotion/cancel 共用序列化、CAS、幂等结果 | 不丢已接受请求，不越过取消确认，不重复执行；编辑取消恢复原草稿 |
| MAP-G05 | 全局搜索和列表偏好未接（F14～F15） | 原 Agent 查询 Owner 的账号授权、归档与消息定位、分页；原偏好 Owner 的 Pin/顺序、归档恢复、删除及多端冲突策略 | 跨 Agent、旧页与归档均可查；重启保留顺序，事件更新不覆盖手排 |
| MAP-G06 | 小派管理工具覆盖尚未证明（F08、F16） | 对照 Agent/能力/任务/平台目录逐项追到注册工具和原 service；缺项沿原 ToolCall 预览、决定与 resource CAS 补齐 | 具体工具、目标对象和版本可回读；未接能力给真实原因 |
| MAP-G07 | 原生材料与成果输出尚未证明（F06、F13～F14） | Agent picker/上传/授权字节/版本/下载/share 的端口与 scope 映射；原地 revoked/unknown/cancel 处理 | 两 OS 原生实际操作；准确版本、真实字节、取消与撤权无泄漏 |
| MAP-G08 | Mobile Agent proof 未登记（F19） | 原 Domain/Feature/Journey/Gate/Environment/Fixture 扩展及 whole-product inventory；required cells 明确 Android/iOS | 原操作路径的接收读回与 UI 证据完整，不以合同 round-trip 代替 |

G01～G08 是准备项标识，不是已经登记或已经通过的 Acceptance Gate。
G04/G05/G06 含新合同，需要回到原架构 Owner 做补充设计；本提案仅记录依赖与
验收约束，没有决定最终 wire 字段或新增端点名称。
