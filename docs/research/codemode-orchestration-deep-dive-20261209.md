# Code Mode 编排运行时细研与 Peers 选型

> **Status**: draft
> **Created**: 2026-12-09
> **Owner**: Agent / Tooling
> **Scope**: 在《agent-tool-capability-benchmark-20261209.md》第 6 节基础上，深入评估“工具编排层”在 Peers/Station（Go）中的技术选型与最小闭环。是技术预研与选型建议，不是已接受架构，也不含已实现代码。

## 1. 要解决的问题与非目标

### 1.1 问题

当前 Peers 的 agent 循环是“模型发一个工具调用 → Station 派发 → 结果回灌模型 → 再决定下一个”。对确定性多步链条（例如：搜索 → 抓取 N 个结果 → 提取/去重 → 汇总 → 写文件 → 跑测试），每一步都消耗一次模型往返与上下文中的完整工具输出，延迟与 token 成本随步数线性增长，且中间数据反复经过模型。

Code Mode 让模型产出一段**编排程序**，在运行时内部组合工具调用，只把最终结果（或有界摘要）交回模型。OpenCode 与 Codex 都已落地该模式。

### 1.2 非目标

- 不替代 sandbox/docker 的副作用隔离。shell、构建、依赖安装仍在 OCI 沙箱或 Desktop 能力会话中执行。
- 不在本期追求完整 JavaScript/TypeScript 兼容、npm 生态或任意计算。
- 不绕过、不弱化 Peers 现有的能力绑定、审批、风险分级与审计。

### 1.3 不可妥协的约束（来自对标结论）

1. 编排内的**每一次工具调用都必须回流统一工具权威**：同一套 admission、approval、risk class、audit、幂等键。Codex 的 `CodeModeDispatchBroker`（`codex-rs/core/src/tools/code_mode/delegate.rs:36-48`）是直接参照——嵌套调用被重新投递进核心工具运行时，而不是在脚本运行时里私开执行通道。
2. 编排运行时本身**不直接拥有 FS/网络/进程能力**；这些只能以“工具”形式、经授权获得。OpenCode Code Mode 的 `psychoscript` 明确不暴露这些全局（`packages/codemode/README.md:7-18`）。
3. 必须有执行预算（时间、调用数、输出字节）与可取消。
4. 工具返回内容是不可信数据（可能含提示注入），不能被当作代码求值。

## 2. 两个参考实现的关键事实（已核源码）

### 2.1 OpenCode：受限语言解释器 + 宿主工具桥

- 语言是第三方 `psychoscript`（JavaScript 子集的纯解释器/VM），不是通用 JS 引擎；不支持的语法返回带位置的 `UnsupportedSyntax`。
- 程序通过注入的命名空间调用工具：`await tools.orders.lookup({...})`；参数/结果按纯数据拷贝跨边界，函数/Promise 不能入参。
- 每次调用经 `tool.before/after` 钩子；`before` 失败即拒绝，宿主函数不执行。授权在工具 `execute` 内。
- 预算：`timeoutMs`、`maxToolCalls`、`maxOutputBytes`。
- 长任务语义：`plain` / `Tool.idempotent`（同 key 重跑）/ `Tool.durable({start,wait,cancel})`；支持快照挂起与恢复，调用稳定键 `<runId>:<callId>`。
- 提供 `catalog()`/`search()` 生成精确调用签名，以及 `OpenAPI.fromSpec` 把 OpenAPI 变成工具。
- 上层 `packages/core/src/tool/plugin/codemode-agents.ts`、`codemode-worker.ts` 负责接入；`tool/model-policy.ts` 决定工具直连还是进 Code Mode。

### 2.2 Codex：V8 + 独立进程 + 嵌套调用回流

- `code-mode-runtime` 用 `rusty_v8` 执行 JS（`code-mode-runtime/src/lib.rs:5-12`），含 globals/callbacks/module_loader/timers/cell_actor。
- `code-mode-host` 是独立宿主进程，stdio/gRPC 与 runtime 通信；`code-mode-protocol` 定义消息。
- 脚本内工具调用经 `code-mode` crate 的 remote session / grpc session 回到 core，再由 `CodeModeDispatchBroker` 注入正常 `StepContext` 与工具运行时；因此审批、沙箱、历史记录与普通调用一致。
- 模型元数据用 `tool_mode: "code_mode_only"` 等字段声明适配要求。
- OS 级隔离另由 `linux-sandbox`（bwrap）承担，与 Code Mode 分层。

### 2.3 对 Peers 的直接启示

- OpenCode 证明：**安全的关键不是“用多强的沙箱跑任意 JS”，而是“只提供受控语言子集 + 所有副作用走宿主工具”**。他们没有直接嵌入通用 Node/V8，而是自建解释器，因为通用 JS 的攻击面与能力边界最难收敛。
- Codex 证明：即使使用完整 V8，也必须把工具调用收回核心权威；进程边界服务于隔离与崩溃隔离，而不是授权旁路。
- Peers 是 Go/Station 单体为主、强审计、已有成熟 sandbox 与能力权威，因此不应照搬 V8+多进程的重量，也不应在容器里放任任意脚本后再补审计。

## 3. Go 侧选型空间

| 方案 | 形态 | 优点 | 代价/风险 | 与 Peers 约束的契合 |
| --- | --- | --- | --- | --- |
| **A. 结构化计划 DSL（推荐 Phase 0）** | 模型产出类型化 `ToolPlan`（步骤、绑定、条件、有界循环），Station 逐步执行 | 零新运行时/供应链；每步天然过权威与审批；可静态校验、可审计、可回放；实现最快 | 表达力受限：无任意计算/递归/动态分支，复杂数据处理需下沉到工具或沙箱 | 最高，先拿 80% 往返收益 |
| **B. CEL-go 表达式**（已间接依赖 `cel.dev/expr`、`google/cel-go`，见 `apps/station/app/go.mod:50,89`） | 用 CEL 做条件、映射、过滤、字段提取 | 纯 Go、成熟、沙箱化表达式、无副作用、易测 | 不是编排语言：难表达“调用工具并按结果分支/循环”、异步与错误处理弱 | 适合作为 A 的表达式子语言（条件/绑定），不单独承担编排 |
| **C. goja / Sobek（纯 Go JS 引擎）** | 嵌入 ES5.1/部分 ES6 | 无 cgo、交叉编译简单、可注入宿主函数 | 异步/async-await 与现代 ES 支持不完整，需自建事件循环与 Promise 桥；语言能力边界要自行裁剪；需安全审计 | 可作为 Phase 1 的“受限脚本”候选，但要先做 spike |
| **D. modernc.org/quickjs（QuickJS 纯 Go 移植）** | 纯 Go、较新 ES | 无 cgo、ES 支持好于 goja | 内存占用大、移植层维护与性能需评估 | Phase 1 候选 |
| **E. quickjs-go / v8go（cgo）** | 完整现代 JS/V8 | 能力最全、性能好 | 需要 C 工具链，破坏 Station 静态/交叉编译与镜像构建简单性；部署成本高 | 不建议在 Station 主路径采用 |
| **F. wazero + WASM 版 JS 引擎** | 纯 Go WASM 运行时执行 QuickJS/Javy 等 | 强隔离、无 cgo、能力以 WASI/宿主函数显式授予 | 桥接复杂、调试与可观测性差、体积与学习成本高 | 适合未来“第三方不可信插件代码”，不适合内部编排一期 |
| **G. Tengo / Risor 等纯 Go 脚本语言** | Go 风格脚本，可绑 Go 函数 | 嵌入简单、为宿主设计 | 生态小、模型对语言熟悉度低（模型更会 JS/Python）、长期维护不确定 | 备选，不优先 |
| **H. 直接在 OCI sandbox 跑 Python/Shell 脚本** | 复用现有 docker runner | 完整语言与依赖、隔离成熟 | 脚本内多工具绕过 Station 逐调用审批/审计；egress/镜像工具链/资源治理成本高 | 作为“重计算/构建”执行通道保留，不作为通用编排主路径 |

行业引擎现状（2026-12 公开资料）：纯 Go 路线有 goja/Sobek 与 modernc QuickJS；cgo 路线性能与兼容性好但构建负担重；WASM 路线隔离最强但桥接重。该结论用于选型，具体版本与性能需在 spike 中以 Peers 场景实测。

## 4. 推荐路线：先计划、后语言，分层演进

### Phase 0：结构化编排计划（不引入语言运行时）

定义一个**类型化、可校验、可回放**的编排计划（proto-first，落在 `model/domain/agent/`），而不是任意代码：

```text
ToolPlan {
  plan_id, run_id
  steps: [
    ToolStep {
      id, tool_name,
      arguments: 静态值 | 引用前序输出的绑定表达式(CEL/路径),
      when: 条件表达式(可选),
      on_error: fail | continue | retry(n),
      approval: inherit | require,
      bounded_map: { over: <前序列表引用>, max_items: N, concurrency: C }  # 有界并行
    }
  ]
  final_projection: 对步骤结果的裁剪/摘要表达式
  budgets: { timeout_ms, max_tool_calls, max_output_bytes }
}
```

执行器在 Station 内**逐步**调用现有 `ToolRegistryService` / dispatch / admission：

- 每个 `ToolStep` 生成与普通调用同构的 `ToolCall/ToolBatch` 记录与审计，审批策略不变；需要人工审批的步骤在计划级暂停，复用现有 turn/queue/approval 恢复。
- `bounded_map` 提供“对 N 个搜索结果并行抓取”这类最常见组合，`max_items` 强制上限，防止放大。
- 绑定表达式用 CEL-go（已在依赖树）做纯数据投影，不提供任何宿主副作用函数。
- 计划本身做 schema 校验、深度/数量限制；模型只产出数据，不产出可执行代码，因此不存在“工具返回被当代码执行”。

收益：覆盖搜索→抓取→汇总、批量读文件、并行查询等主场景；零新信任面；每一步仍可在 UI/审计中归因。这一步就能拿到 Code Mode 的大部分往返收益。

### Phase 1：受限脚本运行时（仅当 Phase 0 表达力被证伪）

若真实任务反复需要递归、任意控制流或动态组合，再引入脚本层，且遵循 OpenCode 原则：

- 优先纯 Go、无 cgo：在 **goja/Sobek 与 modernc QuickJS** 间做一个最小 spike（异步桥、超时中断、内存上限、CPU 限制、调用预算）。
- 只注入**工具桥**（同步可等待的宿主函数）与极简内置；不暴露 `process/net/fs`；所有工具调用走 Phase 0 同一 dispatch 入口与审批。
- 实现 `tool.before/after` 钩子用于审批与审计；调用带 `<runId>:<callId>` 幂等键。
- 预算与取消在运行时强制；超时必须能中断工具调用与忙循环。
- 不追求完整 JS 兼容；不支持的语法明确报错（对齐 psychoscript 的诊断思路）。

### Phase 2：持久化与长任务

- 把 `idempotent/durable` 语义映射到 Peers 既有 turn/queue/scheduled-job：只读步骤幂等重跑；长任务（构建、批量生成）走 durable job（start/wait/cancel）+ 完成通知。
- 脚本级快照/恢复缓做：先保证“可取消 + 可从计划/幂等键重放”，确有跨挂起恢复需求再引入快照。

### 与 sandbox 的分工

- **编排层（Phase 0/1）**决定“按什么顺序、对哪些数据、调用哪些工具”，所有调用可审计、可审批。
- **Sandbox/Desktop 通道**执行其中的 `local_shell_*`、文件、构建等副作用；编排器把这类调用作为普通工具投递到既有 placement（WORKSPACE_SANDBOX / DESKTOP_CAPABILITY）。
- 重计算脚本（数据分析、编译）可整体放进 OCI sandbox（路线 H），但其结果通过既有 artifact/文件契约回传；不允许其内部私调其他 Station 工具以绕过审批。

## 5. 最小纵向闭环（建议作为第一个可验证切片）

1. Proto：新增 `ToolPlan` / `ToolStep` / `ToolPlanResult`（proto-first，生成 TS/Go）。
2. Station：`orchestration_plan_service.go`（或并入 orchestration service）实现校验、CEL 绑定、有界 map、预算、逐步派发；复用 `ToolRegistryService.Dispatch` 与 admission。
3. 工具：先用已规划的 `web_search` + `web_fetch` 作为被编排工具，跑通“搜索 → 有界并行抓取前 K 条 → CEL 投影摘要”。
4. 审批：至少一个高风险步骤（如写文件）验证计划级/步骤级审批不被绕过。
5. 测试（hermetic）：计划校验、绑定、条件、有界循环上限、预算中断、错误策略、幂等键、审批拒绝；用 httptest/假工具，不依赖真实搜索 key。
6. 可观测：计划 ID、步骤 ID、每次嵌套调用进入既有 trace/事件流；前端先以只读“计划步骤时间线”呈现，不新增复杂交互。

验收口径：源码检查 + Go 单测 + 一个 exact-source 开发 Journey；不宣称跨设备/远程 Station 已验。

## 6. 风险与对策

| 风险 | 对策 |
| --- | --- |
| 模型生成的计划过大/过深导致调用放大 | 步骤数、`bounded_map.max_items`、总调用数、超时、输出字节多重上限；超限直接诊断失败 |
| 计划/工具数据中的提示注入改变执行意图 | 计划是结构化数据而非代码；表达式无副作用；高风险动作仍需审批；工具内容标记为不可信数据 |
| 嵌套调用绕过审批/审计 | 唯一 dispatch 入口；计划步骤与普通调用同构落 ToolCall/ToolBatch；测试断言审批不可被计划继承绕过 |
| CEL/JS 引擎自身漏洞或资源耗尽 | Phase 0 无引擎；Phase 1 选纯 Go 成熟引擎、锁版本、设 CPU/内存/超时，必要时 WASM 隔离 |
| 与既有 turn/queue/方向纠偏语义冲突 | 编排运行在单个 turn 内；取消/队列/纠偏沿用现有 turn 权威，不另起生命周期 |
| 多语言/跨端不一致 | 编排权威放 Station；Desktop/Mobile 只承担其能力工具与呈现，不各自实现编排 |

## 7. 待决策点（建议，不需额外调研即可定）

- 采纳 **Phase 0 结构化计划先行**，把通用 JS 引擎推迟到有明确表达力缺口证据后再 spike。
- 编排权威位于 Station；proto-first；不做历史兼容层，旧的“单工具往返”保留为默认路径，计划是新增能力而非替换。
- 审批模型沿用“每工具风险分级 + 绑定”，不为编排新开授权旁路。

## 8. 证据索引

- OpenCode：`packages/codemode/README.md`、`packages/codemode/src/codemode/codemode.ts:50-90`、`packages/core/src/tool/plugin/codemode-agents.ts`、`packages/core/src/tool/model-policy.ts`
- Codex：`codex-rs/code-mode-runtime/src/lib.rs:5-12`、`codex-rs/core/src/tools/code_mode/delegate.rs:36-70`、`codex-rs/core/src/tools/code_mode/{execute_handler.rs,wait_handler.rs}`
- Peers：`apps/station/app/go.mod:50,89`（CEL 间接依赖）、`apps/station/app/subserver/agent/service/sandbox/tool_runner.go`、`executor.go`、`wiring.go`、`tool_dispatch_service.go`
- 选型外部资料：2026-12 公开技术文章对 goja/Sobek、modernc-quickjs、quickjs-go/v8go、wazero 的分类（仅作时效性参考，版本指标需自测）。
