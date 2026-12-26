# Turn Execution Projection Contract（DM / CLI 双模 · Desktop / Mobile 统一）

- 状态：`DRAFT — 原型契约先行，待生产晋升`
- 日期：2026-12-21
- 代码真源：[turn-projection.ts](../../../../packages/prototypes/shared/ui-system/agent/turn-projection/turn-projection.ts)（纯类型 + `foldTurnEvent`，框架无关，带 7 个单测）
- 上游协议：[turn_stream.proto](../../../../model/domain/agent/turn_stream.proto)、[agent.proto `RuntimeKind`](../../../../model/domain/agent/agent.proto#L1154-L1156)（`DIRECT_MODEL=1` / `EXTERNAL_AGENT=2`）
- 生产现状：Desktop [store/streaming/types.ts](../../../../apps/desktop/src/store/streaming/types.ts) + `handler.ts`；Mobile 仅有生成的 `turn_stream_pb.ts`，无独立投影层。

## 1. 要解决的问题

用户提交一个 Query 后，前端要实时投影「思考 → 阶段/工具 → 产出物 → 结论」的完整过程。该过程有两种执行模式，前端不能按 provider 名字写两套 UI：

| 模式 | RuntimeKind | 谁跑模型 | 谁执行工具 | 典型来源 |
|---|---|---|---|---|
| **DM** 直连模型 | `DIRECT_MODEL` | Station/Host 调模型 | **Host 执行**（`owner=host`） | 官方 provider、OpenAI/Ark 等 SSE |
| **CLI** 外部 agent | `EXTERNAL_AGENT` | CLI/AgentRuntime 自带循环 | **Provider 运行时执行**（`owner=provider_runtime`，常带 native 透传/子任务） | Claude Code、Codex、OpenCode、ACP/JSONL adapter |

调研结论（2026-12-21，最新代码）：

- **OpenCode（dev）**：规范事件 `SessionEvent`（`session.text/reasoning/tool.* /permission.asked/artifact.updated/execution.*`），消息读模型是 `content: (text|reasoning|tool)[]` 块 + `ordinal`；DM 经 `publish-stream-event` 归一，CLI（`claude-agent`）把 Claude SDK 流映射成同一 `LanguageModelV3StreamPart`；diff/terminal/todo 走 `metadata` 约定而非新事件；desktop(Rust SSE)/TUI 消费同一契约。
- **LobeHub（canary db7de52）**：三层归一——DM SSE chunk、内置 AgentRuntime 进程事件、CLI/外部 agent 经 `heterogeneous-agents` adapter（claudeCode/codex/opencode 等 15 个）1:1 映射到 `AgentStreamEvent`，再 fold 成同一个 `UIChatMessage`；reasoning 与 content 是两条独立通道，首正文/工具到达时 `endReasoningIfNeeded()`；审批有 batchId/去重/Stop 竞争规则；产物用 `fileList/PortalArtifact/works` 引用化 + 懒回读。
- 共同铁律：**思考/正文边界必须由显式 start/end 事件驱动**，不能用「收到第一个 chunk」判定；delta 易失、started/ended+seq 持久且幂等；产物只传引用。

## 2. 契约分层

1. **传输层（已有）**：`TurnStreamEvent`（proto）/ SSE / WS / CLI JSONL。保留 `sequence`、`attempt_id`、`source_event_type`、`source_payload`（原始信封，未来事件也计入 fence）。
2. **归一事件层（本契约）**：`TurnProjectionEvent`，传输/运行时无关；CLI adapter 与 DM 归一器都产出它。
3. **投影读模型层**：`TurnProjection`（有序 `TurnBlock[]` + artifacts + usage + status），由纯函数 `foldTurnEvent` 折叠；Desktop/Mobile/原型共用，React/Vue/原生只负责渲染 block。

> 生产晋升时，本模块应提升到共享包（建议 `packages/turn-projection` 或并入 `packages/types`），Desktop `store/streaming` 与 Mobile 共用同一 fold；当前先在原型验证交互。

## 3. 核心事件（接口级）

信封字段：`turnId, conversationId?, agentId?, seq, eventId?, occurredAt?, attemptId?, runtime, source?{provider,adapterId,sourceEventType}`。

- 生命周期：`run.started` / `run.completed|cancelled|failed`（含 `terminalReason`、`error`、`followUps`、`usage`）。
- 步骤：`step.started{stepId,ordinal,phase?}` / `step.ended{stepId,llmCalls?,tokens?,cost?}`。**step = 一次 LLM 调用**，turn 可含多 step。
- 内容块（边界显式）：
  - `reasoning.started{blockId,ordinal}` → `reasoning.delta{blockId,delta}`* → `reasoning.ended{blockId,text?,durationMs?}`
  - `text.started` → `text.delta`* → `text.ended`（同构）
  - 规则：reasoning 与 text 是不同 `blockId/kind`；**只有收到对应 ended 或另一类 started 才算边界**，delta 不改变思考状态。
- 工具（统一状态机）：
  - `tool.input_delta{toolCallId,delta}`（CLI 参数 JSON 流式，可先于 started）
  - `tool.started{toolCallId,name,arguments?,owner:host|provider_runtime,native?}`
  - `tool.progress{toolCallId,progress?}`（`progress.kind=shell|diff|read|todo|generic`，承载终端行/diff 文件/todo）
  - `tool.approval_required{approvalId,toolCallId,toolName,arguments,decisionRevision?,expiresAt?,payloadHash?,context?}`
  - `tool.approval_decision{approvalId,toolCallId,approved,decision?:once|always|reject,decisionRevision?}`
  - `tool.completed|failed|cancelled{toolCallId,result?,resultView?,error?,owner}`
  - 状态：`input_streaming → pending → awaiting_approval → running → completed|failed|cancelled`。
- 产物：`artifact.updated{artifact:ArtifactRef}`（`id,title,url?,path?,mime?,presentation,inaccessible?`）；文件改动可由 step.ended/tool.progress.files 投影。
- 其它：`usage.updated{usage}`、`notice{tone,text}`、`snapshot{TurnProjection}`、`run.cancelled`。

## 4. DM / CLI 兼容要点（前端不得按 provider 名分支）

1. **执行归属**：每个 tool block 带 `owner`。DM 默认 `host`（Host 执行并回传结果）；CLI 默认 `provider_runtime`（CLI 已执行，UI 展示其结果与 `native`，可能含 `parent_tool_use_id` 子任务）。
2. **异构溯源**：`source.adapterId/sourceEventType` 仅用于调试/能力降级；UI 行为由规范化后的 `kind/state/interactionKind` 决定（LobeHub 教训：禁止按 identifier 猜行为）。
3. **审批同通道**：DM 与 CLI 的 permission/human-intervention 都归约为 `tool.approval_required/decision` + 独立 requestId；决议幂等（`decisionRevision`/`idempotencyKey`），并处理 Stop 与审批的竞争（Stop 优先终止不可逆动作）。
4. **seq + snapshot/catchup**：delta 易失可丢；断线按 `after_sequence` 补放或用 `snapshot` 整体替换；fold 对 `seq<=lastSeq` 与终态后 `run.*` 幂等。
5. **产物引用化 + 懒加载**：列表只存 `ArtifactRef`/URL/墓碑（`inaccessible`），正文/二进制按需回读；Mobile 尤其只拉引用与缩略。
6. **可解释阶段 ≠ 私有 CoT**：reasoning 投影模型允许展示的思考/阶段；加密/私有 reasoning（如 OpenAI `encrypted_content`）只存引用/签名，不强行渲染原文。

## 5. 与现有 proto / Desktop 类型的映射缺口

`turn_stream.proto` 已有 TEXT/THINKING(done)/TOOL_CALL/TOOL_RESULT/APPROVAL/DECISION/PROGRESS/IMAGE/ERROR/DONE/CANCELLED/SNAPSHOT/CATCHUP，且带 sequence/attempt/source 信封，方向正确。落地时建议**增量**补齐（不改既有字段号）：

- `ThinkingPayload`/`TextPayload` 增 `block_id`、`ordinal`、`delta`/终值、`duration_ms`（或新增 Block 事件），解决多段思考与显式边界。
- 工具拆为 `tool_input_delta / tool_started / tool_progress / tool_finished`，补 `owner`（host/provider_runtime）、结构化 `ToolResultView`（terminal/diff/read/todo metadata）。
- 新增 `step_started/ended`、`artifact_updated`、`usage_updated`。
- `RuntimeKind` 已在 `agent.proto`；事件信封透传 `runtime` 与 adapter 溯源。

Desktop `store/streaming/types.ts` 的 `Operation/RunState/PendingApproval` 与本契约状态机一致，可保留为运行时/连接层；本契约成为其**事件→视图**的统一 fold，Mobile 复用同一 fold。

## 6. 原型落地状态与下一步

- 已完成：流式思考逐行 + 正文 chunk + 光标 + Stop（[turn-stream.ts](../../../../packages/prototypes/shared/ui-system/agent/conversation/turn-stream.ts)），真机验证。
- 已完成：本契约 + fold + 7 单测（边界事件驱动、DM/CLI owner、审批状态机、CLI 先到参数 delta、seq/终态幂等、snapshot、artifact 去重）。
- 下一步（按价值）：
  1. 让原型模拟器改为**发射规范事件**并经 `foldTurnEvent` 生成 blocks（替换当前直接改 message 的接线），UI 从 `TurnBlock` 渲染。
  2. 增加**活的工具阶段**脚本（shell/diff/read/todo + 审批）与**产物卡**投影，覆盖「产出物/整体流程」。
  3. 补 composer：拖拽/粘贴图片、@提及、上下文用量。
  4. 生产晋升时把契约提升为共享包，Desktop handler 与 Mobile 共用，并按 §5 增量扩 proto。
