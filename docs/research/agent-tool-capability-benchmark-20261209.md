# Agent 工具能力与 Code Mode 对标研究（OpenCode / Codex）

> **Status**: draft
> **Created**: 2026-12-09
> **Owner**: Agent / Tooling
> **Scope**: 基于实际源码的能力走查与外部开源 Agent 对标，作为 `agent-tools` 工作流的架构输入。不是运行验收报告，不证明任何能力已在 Peers 落地。

## 0. 证据基线与边界

| 对象 | 基线 | 说明 |
| --- | --- | --- |
| Peers-Touch | `ddf947738`（分支 `agent-tools`，= Gitea `central/master`） | 全部 Peers 结论以此为准 |
| OpenCode（本地参考克隆） | `7c5e2aa5` | TypeScript/Bun monorepo，含新版 `packages/core` 与 `packages/codemode` |
| Codex（本地参考克隆） | `f3da3861c5` | Rust workspace，含 `code-mode*` 与 `models-manager` |
| models.dev 目录 | 2026-12-09 实时拉取 `https://models.dev/api.json` | 329 个 provider；外部数据，会变化 |

本文区分三类陈述：**源码事实**（带仓库相对路径与行号）、**外部数据**（注明抓取时间）、**设计推论**（明确标注为建议）。未启动任何运行时 Journey，未验证远程 Station 的实际配置与数据库内容。Codex/OpenCode 的行业通行做法中，Claude Code、Gemini CLI 部分来自公开产品机制的一般性认知，未在本次逐行核对其源码。

---

## 1. 核心判断

1. **截图中的“模型不支持图片”是 Peers 静态能力表的假阴性，不是模型真实能力。** 选中的 `Doubao Seed 2.1 Pro (Ark endpoint)` 在 `apps/station/app/subserver/agent/catalog/providers.default.yaml:16-22` 的能力清单缺少 `image-input`，服务端因此把 `input.image` 解析为 `false`，前端在 `apps/desktop/src/components/composer/agentCapabilityWarning.ts:15-23` 硬拦。models.dev 在 2026-12-09 的实时目录中明确把同代模型 `volcengine/doubao-seed-2-1-pro-260628` 标为 `input: [text, image, video, pdf]`、`attachment: true`。
2. **手写 `providers.default.yaml` 维护能力位是上一代做法。** OpenCode 已转为“远程动态目录（models.dev v2 镜像）+ 构建期捆绑快照 + KV 缓存 + 用户配置覆盖”；Codex 对未知模型采用“乐观默认支持图片”。Peers 当前“默认仅文本、缺标即拒绝”的策略会持续制造同类误判。
3. **Web search 是真实能力缺口，但只是工具缺口之一。** Peers 只有需要精确 URL 的 Station `web_fetch`，没有 `web_search`；OpenCode 的答案是“一等 `websearch` 工具 + 可插拔搜索供应商注册表”，Codex 的答案是“厂商托管 `web_search` 工具 + provider/模型/配置三重闸门”。
4. **Peers 的工具覆盖面并不窄**：109 个工具契约加上 Go 注册表，在文件、shell、进程、浏览器、Computer Use、记忆、技能、MCP 管理、定时任务、社交/消息原生能力上比两个参考项目更厚。真正的缺口集中在：联网搜索、图像/视频生成、轻量可渲染 Artifact、MCP Resources 原语、事件触发自动化。
5. **Code Mode 与 Peers 的 sandbox/docker tool runner 解决的是两个正交问题**：Code Mode 解决“模型一轮只发一个工具调用、多步编排往返昂贵”的**编排问题**；sandbox 解决“命令与文件副作用在哪里被隔离执行”的**隔离问题**。OpenCode/Codex 的 Code Mode 都不是容器：前者是无直接副作用的受限语言解释器，后者是 V8 运行时 + 独立进程，且两者都把脚本内部发起的工具调用**回流到宿主统一工具/审批链路**。Peers 应借鉴编排层，但必须坚持“嵌套调用仍过同一套能力准入与审批”，不应把编排和容器隔离混成一件事。

---

## 2. 问题起点：DM Provider 场景的能力集与误判链路

### 2.1 一轮 DM 对话的工具集如何形成

工具不是单一静态列表，而是四层取交集：

1. **契约目录**：`packages/agent-tool-contracts/catalog.json` 共 109 个工具。按 `executionOwner` 与类别统计：Station 侧 54 个 agent 工具、7 个 applet、4 个 memory、2 个 social、2 个 settings、1 个 schedule；Desktop-Rust 侧 9 个 computer、7 个 filesystem、6 个 shell、6 个 browser、4 个 messaging、3 个 social、2 个 clipboard，以及 camera/share 各 1。
2. **能力绑定与审批策略**：`apps/station/app/subserver/agent/service/capability_backfill_service.go:893-909` 把 `web_fetch` 归为 `external-read`，把 `browser_*` 归为 `client-browser` 且默认 `CAPABILITY_APPROVAL_POLICY_MANUAL`；Desktop-Rust 工具标记为 `CLIENT_NATIVE` / `TOOL_EXECUTION_OWNER_CLIENT_CAPABILITY`。
3. **模型能力快照**：模型声明的输入模态决定图片、协议特性与工具形态（见第 3 节）。
4. **Live Desktop capability session**：`browser_*`、`computer_*`、`local_*` 依赖 Desktop 执行器租约在线；投影与预热在 `apps/desktop/src/runtimes/agentCapabilityRuntime.ts:189-242`。

端到端链路：

```text
ChatInput.handleSend (apps/desktop/src/components/ChatInput.tsx:412-447)
  → startAgentTurnStream (apps/desktop/src/services/desktop_api.ts:7138-7151, Tauri invokeRust)
  → src-tauri/src/interface/tauri_commands/agent_turn.rs
  → Station TurnAdmissionService / 编排与工具派发
  → ToolRegistryService + capability authority + 可选 Desktop capability session / sandbox
```

### 2.2 “查今天新闻”为什么做不到稳定闭环

- 全仓没有 `web_search` 工具；`web_search` 字符串仅出现在 CLI 输出解析（`apps/station/app/subserver/agent/service/cli/native_exec_output.go:54` 等）。
- Station `web_fetch`（`apps/station/app/subserver/agent/service/web_fetch_tool.go:200-235`）只接受单个精确 HTTPS URL，15 秒超时、512 KiB 上限，带 SSRF 边界（`web_fetch_tool.go:25-78`）。它不能发现 URL，模型只能凭记忆猜门户地址。
- 唯一能“搜索”的路径是 Desktop `browser_navigate/snapshot/...`（catalog 中 6 个 `browser.*`）：开浏览器访问搜索引擎/新闻站再读 DOM。它要求 capability session 在线、能力绑定、逐次人工审批，是重型自动化而非信息检索工具。
- MCP / Provider 插件可以补搜索，但默认未安装；新合入的 Provider plugin 生命周期（Gitea PR #9）提供了挂载位，不提供搜索后端。

结论：这是**一等信息检索能力缺失**，不是模型能力问题。截图中 `1+1=3` 属于 “Fake Counter” 测试 Agent 的模型/配置问题，与工具链无关。

### 2.3 图片误判的完整证据链

前端闸门：`apps/desktop/src/components/composer/agentCapabilityWarning.ts:15-23`

```ts
const hasImage = attachments.some(a => a.mime_type.toLowerCase().startsWith('image/'));
if (hasImage && readiness?.modelCapabilities?.input?.image === false) { /* blocking */ }
```

服务端事实来源：`apps/station/app/subserver/agent/service/runtime_admission_service.go:484-513` 的 `resolveModelCapabilityFacts` 默认只置 `text-input/text-output = true`；`image-input` 仅在 catalog 模型能力或数据库 `CapabilitiesJSON` 覆盖中出现时为真。`capability_readiness_authority_service.go:301-312` 把该快照放进 `CapabilityReadinessSnapshot.modelCapabilities`。

被选中的模型恰好在默认目录中漏标：`apps/station/app/subserver/agent/catalog/providers.default.yaml:16-22`

```yaml
- id: ep-20260623145021-n4xdm
  display_name: Doubao Seed 2.1 Pro (Ark endpoint)
  capabilities: [text-input, text-output, streaming, reasoning, structured-output, native-tools, parallel-tools]
  # 无 image-input
```

git 归属（本分支历史）：条目由 `64a3ed4d5c`（printfcoder，2026-08-01）加入，能力行最后由 `46af4b6139`（Author: Acceptance Test，2026-09-03）修改，始终未加视觉。同一标志还会在服务端拦截附件与浏览器截图观察（`turn_artifact_service.go:97-100`）。

**即时止血**：在模型设置中开启 “Support Vision”（文案见 `packages/locales/en/provider.json:124-125`），写入数据库 `CapabilitiesJSON` 覆盖 catalog（`runtime_admission_service.go:502-512`）。根治需要第 3 节的目录机制。

---

## 3. 模型能力元数据：三种代际与目标形态

### 3.1 Peers：手写静态 YAML + 保守默认

特征：能力位随代码发布、手工维护；未知字段缺失即 `false`；数据库覆盖可修正但依赖用户手动。优点是确定、可审计；缺点是模型迭代快、端点 ID 与模型版本多，清单必然滞后，且一次漏标直接造成功能封锁。

### 3.2 Codex：精选随版目录 + 未知模型乐观默认

- 自家模型元数据在 `codex-rs/models-manager/models.json`，每条含 `input_modalities`、`web_search_tool_type`、`supports_parallel_tool_calls`、`context_window` 等（如 `gpt-6-astra` 为 `["text","image"]`）。
- 未知/自定义模型走 fallback：`codex-rs/models-manager/src/model_info.rs:125-138` 标记 `used_fallback_model_metadata: true`，而默认模态在 `codex-rs/protocol/src/openai_models.rs:190-192`：

```rust
pub fn default_input_modalities() -> Vec<InputModality> {
    vec![InputModality::Text, InputModality::Image]
}
```

即对自定义 OpenAI 兼容端点默认按“可看图”处理，把最终裁决交给真实 API；元数据仍用于决定是否挂载图像相关工具（`codex-rs/core/src/tools/spec_plan.rs:723-725`）。

### 3.3 OpenCode：models.dev 动态目录 + 捆绑快照 + 覆盖

`packages/core/src/models-dev.ts` 的机制：

- 默认数据源 `https://models.opencode.ai`（models.dev v2 镜像，`models-dev.ts:762`），解码 `modalities.input/output`、`capabilities.tools/reasoning`、价格、上下文等（`models-dev.ts:102-116`）；未知字段/模型跳过而不是让整份目录失败。
- 三级可用：远程目录 → KV 缓存（5 分钟 TTL、版本化 key，`models-dev.ts:853-908`）→ 构建期 gzip 捆绑快照 `packages/core/src/models-dev/snapshot.txt` 与 `models-dev/bundled.ts`。
- 用户配置可部分覆盖能力，未设字段回落目录再回落默认（`packages/schema/src/config/provider.ts:86-89`）。
- 图片在 prompt 管线中做归一化/压缩而非入口硬封锁（`packages/core/src/session/prompt.ts:149-159`）。

models.dev 实时数据（2026-12-09 抓取）已包含：

```text
volcengine / doubao-seed-2-1-pro-260628   input=[text,image,video,pdf] attachment=true
volcengine / doubao-seed-2-1-pro-260628（byteplus 镜像同名系列） input=[text,image,video]
volcengine-coding-plan / doubao-seed-2.1-pro input=[text,image,video]
```

**关键陷阱**：截图模型 ID 是方舟推理端点 `ep-20260623145021-n4xdm`，models.dev 记录的是模型版本号 `doubao-seed-2-1-pro-260628`。因此目录匹配必须支持“provider + 模型族/名称归一化模糊匹配”，并保留用户对具体 `ep-*` 端点的显式覆盖，不能只做 ID 精确相等。

### 3.4 建议的目标形态（设计推论）

1. 能力元数据从“发版 YAML”升级为**外部版本化目录**，三层合并：签名远程目录 → 本地捆绑快照/缓存 → 用户与数据库覆盖。
2. 信任来源优先复用 Peers 已有的 **x-config 签名 channel catalog** 发布/验签链，而不是让 Station 直接信任第三方 JSON；可同步 models.dev 中 `volcengine/byteplus/deepseek/zhipu` 等国产子集作为初始数据。官方运营签名与发行面职责一致，Station 只做出站拉取与验签。
3. 未知模型默认策略从“保守拒绝”改为 **Codex 式乐观默认（text+image）或首次使用显式确认**；真实 API 报错再反馈。把“模型是否支持”的裁决从静态表下移到“目录声明 + 端点实测/用户确认”。
4. 保留并强化数据库覆盖作为逃生口；覆盖需要可审计、可在 UI 中看到“目录值/覆盖值/来源”。

---

## 4. Web Search / Web Fetch 的行业形态

| 方案 | 代表 | 机制 | 对 Peers 的适配 |
| --- | --- | --- | --- |
| 厂商托管搜索 | Codex、Claude Code、Gemini CLI | 在模型请求中挂 `web_search`/grounding 工具，由厂商执行检索 | 仅对支持的 provider/协议有效；Codex 用 `provider.capabilities().web_search` + `model.supports_search_tool` + 用户模式三闸门（`core/src/tools/spec_plan.rs:612-630`，工具结构见 `tools/src/tool_spec.rs:39-53`） |
| 独立搜索 API + 可插拔供应商 | OpenCode | 一等 `websearch` 工具，后端注册 Exa/Tavily/Firecrawl/Parallel/TinyFish 与 MCP；首次使用选供应商、权限确认、冷却/故障转移 | **最适配 Peers**：provider 插件生命周期 + Station secret manifest + 统一审批 |
| 仅 URL 抓取 | Peers `web_fetch`、OpenCode `webfetch` | 给定 URL 抓正文并转 Markdown | Peers 已有且带 SSRF，保留为 search 的下游 |

OpenCode 的 `websearch` 描述明确要求用于“知识截止后的当前信息”，并把当前年份写入描述（`packages/core/src/tool/plugin/websearch.ts:21-27`）；供应商注册表与选择/故障转移在 `packages/core/src/websearch.ts:74-150`，内置供应商清单在 `packages/core/src/plugin/websearch/index.ts:7-13`，Exa 通过 `EXA_API_KEY` 凭证（`exa.ts:33`）。

**建议**：在 Station 新增 `web_search` 内置工具，与 `web_fetch` 并列；定义 `SearchProvider` 接口，首批接 Tavily/Exa/Brave 一类独立搜索 API，key 进 Station secret 体系；对 OpenAI Responses / Anthropic / 方舟联网等托管能力再加 provider-native 通道与能力闸门；MCP 搜索作为兜底。去中心化不受影响：自部署 Station 各自配置 key；未来若向无 key 用户提供官方搜索，应单独立项为无状态搜索网关，不存消息、不持用户关系。

---

## 5. 内置工具全量对标与缺口分级

### 5.1 Peers 已具备或更强（不建议照搬）

文件读写改/patch/glob/搜索、shell 与后台进程生命周期、剪贴板、摄像头、浏览器 6 工具、Computer Use 9 工具、`todo_write`、`ask_user`（已含 `choices`，`clarification.go:13-17`）、`delegate_task` 与完整 Agent 管理、会话搜索、技能库、MCP 管理面、记忆（含 review/freeze）、定时任务 11 工具 + worker + 通知、原生消息/社交能力。这些是 Peers 相对两个参考项目的纵深，应继续沿用统一能力权威与审批面。

### 5.2 值得借鉴的缺口（按优先级）

| 优先级 | 能力 | OpenCode/Codex 参照 | Peers 现状与落点 |
| --- | --- | --- | --- |
| P0 | `web_search` 供应商注册表 | `tool/plugin/websearch.ts`、`plugin/websearch/*` | 仅有 `web_fetch`；Station 新增工具 + Provider 插件 + secret |
| P0 | 模型能力动态目录与乐观默认 | `models-dev.ts`、`models.json` + fallback | 静态 YAML 漏标；见第 3 节 |
| P1 | `generate_image` / `edit_image`（后台作业+完成通知） | `tool/plugin/image-generate.ts:44-50` | 仅有 `image-output` 能力位，109 契约无生成工具；可走 provider images API/插件 + OSS + 通知 |
| P1 | 轻量可渲染 Artifact（多文件 map + 入口 + art ID + read/update） | `tool/plugin/artifact.ts:11-31` | 有 Artifact/OSS/`local_artifact_share`/Applet，但缺 agent 直接产出可预览页面的轻量通道 |
| P1 | MCP Resources 原语 `list/read_mcp_resource` | `tool/plugin/mcp-resource.ts:19-58` | MCP 只接了 tools 与管理面，未暴露 resources |
| P2 | 事件驱动自动化（MCP event / webhook 触发） | `tool/plugin/mcp-events.ts:33-37`、`automation.ts` | `scheduled_job` 时间触发已很强，缺事件触发维度 |
| P2 | 受控 `cd` / worktree 提议工具 | `tool/plugin/cd.ts:36-37`、`opencode.ts:19-43` | 工作目录由用户授予；worktree 受 P0 治理，只能“提议→用户确认→走既有流程”，不能模型自治 |
| P2 | 结构化多问 `ask_user`（批量问题/多选/推荐项排序） | `tool/plugin/question.ts` | 已有单问 + choices，可扩批量与多选 |

### 5.3 比单个工具更值得抄的机制

- **按模型裁剪工具集**：OpenCode `packages/core/src/tool/model-policy.ts` 与 `tool/runtime.ts` 的 `defaultCodeMode` 决定哪些工具直连、哪些进 Code Mode；弱模型/不支持 native tools 的模型自动降级。Peers 已有 capability admission，可演进为统一的“模型能力 × 工具可见性”策略层。
- **异步长任务 + 完成通知，禁止轮询**：图像生成、subagent、durable tool 都用“立即返回 job → 后台完成 → 事件通知”。Peers 的事件流、定时任务、通知体系可承载，建议抽成通用 tool job 协议。
- **结构化 diff 进审批卡**：`tool/plugin/file-diff.ts` 产出 `patch + additions/deletions`。Peers 有 patch 审批，应核对审批 UI 是否稳定呈现 hunk 与增删行数。
- **工具目录/签名即模型上下文**：Code Mode 的 `catalog()`/`search()` 生成精确调用签名（`packages/codemode/README.md:387-397`），对 Peers 控制大量工具（109+）的上下文体积与选择准确率有参考价值。

---

## 6. 专项：Code Mode 对 Peers sandbox/docker tool runner 的借鉴

### 6.1 先区分两个正交问题

- **编排（orchestration）**：一个任务需要顺序/分支/并发地调用多个工具并处理中间结果。普通 function calling 下，每个工具结果都要绕回模型一次，往返次数与 token 成本高。Code Mode 让模型写一段程序，在运行时内组合工具调用。
- **隔离（isolation）**：shell、文件、依赖安装等副作用在哪里执行，如何限制 FS/网络/进程/权限。Peers 的 sandbox/docker tool runner 解决的是这一层。

Code Mode 不替代隔离；Sandbox 也不提供可编程编排。OpenCode 与 Codex 的实践恰好证明二者可以分层组合。

### 6.2 OpenCode Code Mode：受限语言解释器，而非容器

`packages/codemode/README.md` 与 `src/codemode/codemode.ts` 的事实：

- 语言是第三方 `psychoscript`，一个 JavaScript 子集的纯解释器/VM；**程序不能直接访问网络、文件系统、进程或应用 API**，只能通过宿主提供的工具与扩展与外部交互（README 第 7-9、14-18 行）。这与 Cloudflare Code Mode 的 isolate 思路同源，但选择了“只实现受支持语言特性”的轻路线。
- 工具以命名空间注入（`tools.orders.lookup(...)`），参数/结果按纯数据拷贝跨边界，函数/Promise 不能进入参数（README 第 47-57、111-116 行）。
- 每次调用经过 `tool.before/after` 钩子；`before` 失败即拒绝，宿主函数不会被调用（README 第 103-109 行）。授权放在工具 `execute` 内，描述/schema 只是模型可见契约。
- 预算独立执行：`timeoutMs`、`maxToolCalls`、`maxOutputBytes`（`codemode.ts:50-64`、README 第 399-410 行）。
- 支持**挂起/恢复快照**与三类工具：plain、`Tool.idempotent`（同 key 重跑）、`Tool.durable({start,wait,cancel})`（长任务跨挂起存活）；每次宿主调用有稳定 key `<runId>:<callId>`（README 第 118-220 行）。
- 提供 `search`/catalog/TypeScript 签名与 `OpenAPI.fromSpec`（把 OpenAPI 文档变成工具），见 README 第 318-397 行。
- 上层 `packages/core/src/tool/plugin/codemode-agents.ts`、`codemode-worker.ts` 把它接成内置工具与 agent；`model-policy.ts` 决定工具进 Code Mode 还是保持 provider 原生直连。

### 6.3 Codex Code Mode：V8 运行时 + 独立进程 + 嵌套调用回流

- `code-mode-runtime` 依赖 `rusty_v8` 并在 `src/lib.rs:5-12` 暴露 `initialize_v8`；运行时包含 `runtime/globals.rs`、`callbacks.rs`、`module_loader.rs`、`timers.rs` 与 `cell_actor/`，即 V8 执行 JS、注入全局与回调、按 cell 管理并发上下文。
- `code-mode-host` 是独立宿主进程，`transport.rs` / `grpc_transport.rs` 用 stdio 或 gRPC 与 runtime 通信；`code-mode-protocol` 定义 host/runtime 消息与 JSON schema。
- 关键安全边界在核心侧：`codex-rs/core/src/tools/code_mode/delegate.rs:36-48` 的 `CodeModeDispatchBroker` / `CodeModeCellDelegate` 把脚本内部发起的嵌套工具调用**重新投递到核心工具运行时**（`submit_nested_tool`、`StepContext`、`ExecutedToolCalls`），因此嵌套调用与普通调用走同一套审批、沙箱与记录；`execute_handler.rs`、`wait_handler.rs` 处理执行与异步等待。
- 模型侧用 `tool_mode: "code_mode_only"` 等元数据要求 Code Mode（`models-manager/models.json`），说明该能力与模型/协议适配绑定。
- Codex 另有 `linux-sandbox`（bwrap）承担 OS 级隔离；Code Mode 是其上的编排层，不取代 bwrap。

### 6.4 Peers 现状：成熟的隔离执行面，缺编排层

Station sandbox 体系（`apps/station/app/subserver/agent/service/sandbox/`）：

- `executor.go:12-71`：`Executor` 从不本地执行、不回退 Desktop；通过 `Allocator` 做 per-(actor,agent,workspace) 配额（默认每 actor 8 个，`wiring.go:61`），经 HTTP provisioner sidecar（`PEERS_SANDBOX_PROVISIONER_URL`，默认 `http://workspace-sandbox-provisioner:8090`，bearer token）分配 `oci_linux` 容器；镜像必须是 allowlist 内 digest-pinned，未配置则 fail-closed（`wiring.go:35-40`、`executor.go:23-29`）。
- `tool_runner.go:16-81`：`ToolRunner` 只把 `local_shell_exec/safe`、`local_file_read/write/edit` 映射进沙箱；shell 走 argv 直执（无 `/bin/sh -c` 字符串拼接）、有命令 allowlist（find/grep/rg/cat/ls/make/pnpm/npm/go/cargo/git），写内容走 stdin，输出与文件内容有界（64 KiB/256 KiB），结果带真实 exit code、stderr、前后 SHA 与 changed 事实（`tool_runner.go:39-52,116-120`）。
- `terminal_bridge.go` + `pty_client.go` 提供交互式 PTY，`EnsureByRefForActor`（`executor.go:80-103`）在任何 provisioner 接触前校验 ref 归属，released/FAILED 沙箱不可复活。
- 另有 `service/externalruntime/`（`native_workspace.go`、`native_workspace_docker_test.go`、`manager.go`、`plugin.go`）承载 native workspace / Docker 与外部 runtime 插件路径。

现状的编排特征：**模型循环每一轮发起一个工具调用，Station 派发执行后把结果回灌模型，再决定下一个调用**。沙箱保证单次副作用受控，但“先 grep 三个文件 → 读命中文件 → 汇总 → 写 patch → 跑测试”这类确定性链条会产生多轮模型往返，且中间数据（大段命令输出）反复进出模型上下文。

### 6.5 对照表

| 维度 | OpenCode Code Mode | Codex Code Mode | Peers sandbox/docker runner（现状） |
| --- | --- | --- | --- |
| 解决的问题 | 多工具编排/省往返 | 同左，且面向重型 agent 任务 | 单次副作用隔离 |
| 代码运行时 | psychoscript 受限 JS 子集解释器 | V8（rusty_v8） | 容器内真实 shell/进程 |
| 直接副作用 | 无（无 FS/Net/process globals） | V8 内无直接宿主能力，经回调 | 有，限容器 + allowlist + 边界 |
| 工具调用路径 | 解释器 → host tools → 同一 Tool 服务 | V8 → host/gRPC → core delegate → 同一工具/审批/沙箱 | 模型 → Station dispatch → ToolRunner |
| 审批/权限 | `before` 钩子 + execute 内授权 + Permission 服务 | 嵌套调用回流核心，复用审批与沙箱 | capability admission + binding + MANUAL 审批 |
| 预算 | timeout/maxToolCalls/maxOutputBytes | 有 deadline/取消/cell 门禁 | 输出/内容字节上限、命令超时、配额 |
| 长任务/恢复 | idempotent/durable + 快照挂起恢复 | wait handler、grpc session/reconnect | turn/queue/scheduled job/PTY（无脚本级快照） |
| 审计粒度 | 每次 admitted tool call 有序保留 | nested tool calls 进入 ExecutedToolCalls/历史 | ToolCall/ToolBatch/artifact/sha 链 |

### 6.6 对 Peers 的借鉴建议（设计推论）

**总原则：把“编排层”和“隔离层”分开建设，且编排层的每一次工具调用都必须回流 Peers 现有的统一能力权威、审批与审计——这是从 Codex `CodeModeDispatchBroker` 得到的最重要一条。**

1. **优先做“受控编排运行时”，而不是先在容器里放开任意脚本。** 两条可选路线：
   - **路线 A（推荐先评估）：受限编排语言/计划运行时，OpenCode 模式。** 在 Station 内引入无直接副作用的执行内核（受限 JS 子集解释器，或更保守的结构化工具计划/表达式 DSL）。它只能调用已注册工具，所有调用经 `ToolRegistryService` + `agent_hook_tool_admission` + 审批；天然复用 Peers 的能力绑定、风险分级、审计与队列。需要新增的是语言运行时选型（Go 生态可评估嵌入 JS 引擎或自研小型计划 DSL）、工具签名/catalog 投影、预算与钩子。
   - **路线 B：容器内代码执行，强化现有 sandbox。** 让模型生成 Python/Shell 在 OCI 沙箱内跑完整脚本。隔离已经具备，但脚本内部的多工具行为绕过 Station 工具派发，难以对“每一步”做 Peers 级审批与逐调用审计；需要补 egress 网络策略、镜像内工具链、资源限额与输出边界。适合“构建/测试/数据处理”这类真正需要完整语言与依赖的场景，不适合作为通用 agent 编排主路径。
   - 推荐组合：**A 负责确定性多工具编排与审批可见性；B 继续负责不可信命令/构建/依赖执行**。编排层可把 `local_shell_exec` 作为其中一个工具调用投递到 sandbox，形成“脚本决定序列、容器执行副作用”的分层。
2. **直接借用的协议设计**：
   - 每次编排内调用分配稳定幂等 key（Peers 已有命令幂等键与 queue idempotency，可对齐为 `<runId>:<callId>`），支持重放与去重。
   - 三类工具语义 plain / idempotent / durable：只读检索标 idempotent；镜像构建、测试、长任务标 durable（start/wait/cancel），映射到现有 turn artifact、scheduled job 与通知。
   - 执行预算 `timeout / maxToolCalls / maxOutputBytes` 必须有默认上限与可配置项，防止脚本放大工具调用。
   - 挂起/恢复优先复用 Peers 的 turn/queue 持久化，而非另建快照体系；先做“可取消 + 可重跑”，再做脚本级快照。
3. **审批 UX 必须表达嵌套来源**：用户应看到“某段编排脚本请求调用 X”，而不是一堆无法归因的工具调用；高风险工具（写、外发、shell）在编排内仍按原策略审批，不能因为包在脚本里就降级。
4. **安全与供应链**：工具返回数据可能含提示注入，编排语言不得把数据当代码 eval；解释器/依赖需要纳入供应链与版本治理。若走路线 B，按既有容器约束落地：digest-pinned 镜像、镜像源/构建缓存、egress 白名单、避免 Docker-in-Docker、provisioner sidecar 与 Station 间 bearer 隔离（参考既有 `PEERS_SANDBOX_PROVISIONER_TOKEN` 模式）。
5. **分期建议**：先以“结构化多步计划 + 服务端逐步执行”验证收益（不引入语言运行时），再决定是否上受限语言；Code Mode 与第 4/5 节的搜索、artifact 可以共用同一套 tool job/预算/审计底座。

---

## 7. 建议的落地顺序与门禁

本文件是研究输入，不构成已接受架构。落地应按项目阶段协议另出架构设计与执行计划。

1. **P0 止血（小改动）**：补齐 `providers.default.yaml` 中豆包 Seed 2.1 系列的 `image-input`（先核对具体 `ep-*` 端点背后的模型），并修复/增加针对能力合并的测试。
2. **P0 架构**：模型能力目录现代化（签名远程目录 + 捆绑快照 + 覆盖 + 乐观默认），先出 `docs/architecture/` 设计与 x-config 目录合同。
3. **P1 能力**：`web_search` + SearchProvider 注册表；`image_generate` 后台作业；轻量 Artifact；MCP Resources。
4. **P2 机制**：事件触发自动化、受控 cd/worktree 提议、批量 `ask_user`。
5. **专项预研**：Code Mode 编排运行时选型（路线 A/B），先做最小纵向闭环（编排 3 个只读工具 + 预算 + 审计），再决定语言运行时与快照能力。

每项落地前需明确：能力归属层（Station / Desktop-Rust / 插件）、审批与风险分级、幂等与审计、离线/远程 Station 降级、以及对应的 hermetic 测试与 exact-source Journey。

> **执行状态（2026-12-09）**：第 1 项“补 YAML 能力位”已被否决，改为第 2 项的归一化快照 + 乐观默认；
> `web_search` + SearchProvider 注册表已落地，默认后端为免-key 自托管 SearXNG（Tavily 因需 key 已移除）；
> 轻量 Artifact、MCP Resources、Code Mode Phase 0 已落地。**`image_generate` 曾实现但因依赖 key、当前不可用，
> 应用户要求删除并暂缓**，未来以免-key/自托管或厂商插件形式按同一 SPI 重新引入。

---

## 8. 证据索引

### Peers-Touch（基线 `ddf947738`）

- 工具契约：`packages/agent-tool-contracts/catalog.json`；生成契约 `apps/station/app/subserver/agent/service/builtin_tool_contracts.gen.go`
- 模型目录：`apps/station/app/subserver/agent/catalog/providers.default.yaml:16-33`
- 能力解析：`apps/station/app/subserver/agent/service/runtime_admission_service.go:467-569`
- 就绪快照：`apps/station/app/subserver/agent/service/capability_readiness_authority_service.go:261-332,458+`
- 前端图片闸门：`apps/desktop/src/components/composer/agentCapabilityWarning.ts`
- 能力运行时：`apps/desktop/src/runtimes/agentCapabilityRuntime.ts`
- WebFetch：`apps/station/app/subserver/agent/service/web_fetch_tool.go`；注册 `apps/station/app/subserver/agent/agent.go:204,494`
- 提示词工具指引：`apps/station/app/subserver/agent/service/prompt_assembly_service.go:51-55,176-179`
- 队列：`turn_admission_service.go`、`turn_admission_queue.go:176-235`、`turn_queue_control_service.go:45-162`、`apps/desktop/src/components/chat/TurnQueueTray.tsx`
- 任务纠偏：`turn_direction_service.go:20-90`、`apps/desktop/src/components/chat/TurnDirectionControls.tsx`
- Sandbox：`service/sandbox/{executor.go,tool_runner.go,wiring.go,allocator.go,terminal_bridge.go}`
- External runtime：`service/externalruntime/{manager.go,native_workspace.go,plugin.go}`

### OpenCode（基线 `7c5e2aa5`，本地克隆）

- 模型目录：`packages/core/src/models-dev.ts`、`packages/core/src/models-dev/v1.ts`、`packages/core/src/models-dev/snapshot.txt`
- Web 搜索：`packages/core/src/tool/plugin/websearch.ts`、`packages/core/src/websearch.ts`、`packages/core/src/plugin/websearch/{index,exa,tavily,firecrawl,parallel,tinyfish,mcp}.ts`
- Web 抓取：`packages/core/src/tool/plugin/webfetch.ts`
- Code Mode：`packages/codemode/README.md`、`packages/codemode/src/codemode/{codemode.ts,tool-runtime.ts,tools.ts}`、`packages/core/src/tool/plugin/{codemode-agents.ts,codemode-worker.ts}`
- 工具策略：`packages/core/src/tool/model-policy.ts`、`packages/core/src/tool/runtime.ts`
- 其它工具：`packages/core/src/tool/plugin/{question,subagent,artifact,image-generate,video-generate,mcp-resource,mcp-events,automation,cd,opencode,file-diff}.ts`

### Codex（基线 `f3da3861c5`，本地克隆）

- 模型元数据：`codex-rs/models-manager/models.json`、`codex-rs/models-manager/src/model_info.rs:125-138`
- 默认模态：`codex-rs/protocol/src/openai_models.rs:190-192`
- Web 搜索规格：`codex-rs/tools/src/tool_spec.rs:33-67`、`codex-rs/core/src/tools/spec_plan.rs:609-630`
- Code Mode：`codex-rs/code-mode-runtime/src/lib.rs`、`code-mode-runtime/src/runtime/*`、`code-mode-host/src/{main.rs,transport.rs,grpc_transport.rs}`、`code-mode-protocol/src/*`
- 嵌套调用回流：`codex-rs/core/src/tools/code_mode/{delegate.rs,execute_handler.rs,wait_handler.rs,mod.rs}`

---

## 9. 实现更新（2026-12-09）：免 key 的 SearXNG 成为默认免费后端

针对“没有搜索 key”的约束，`web_search` 的 `SearchProvider` 注册表新增**零 key、开源自托管**的
[SearXNG](https://docs.searxng.org/) provider（`service/web_search_searxng.go`）。它聚合多个上游引擎、
AGPL-3.0、无用量限制，契合 Station 用户自部署拓扑。插件 SPI 位于 `service/search_provider.go`
（`RegisterSearchProvider`/`NewSearchProvider` 工厂注册中心），新增后端只需实现接口并自注册，不改工具/服务。

- 当前**唯一随版本交付**的后端是 SearXNG；`PEERS_WEB_SEARCH_PROVIDER` 缺省 `searxng`，
  `PEERS_SEARXNG_BASE_URL`（默认 `http://127.0.0.1:8080`）。
- 早期曾实现 Tavily（需 `TAVILY_API_KEY`），因当前无 key、不可用，按“用不了的不保留”已删除；
  未来需要时按同一 SPI 以独立插件加回。

注意 SearXNG 必须在 `settings.yml` 的 `search.formats` 开启 `json`，否则返回 403；provider 对该情况给出
可操作错误。公开实例通常关闭 JSON，因此推荐自行 Docker 部署：

```yaml
# /etc/searxng/settings.yml 覆盖片段
use_default_settings: true
server: { secret_key: "<change-me>", limiter: false }
search: { formats: [html, json] }
```

验证：`web_search_searxng_test.go` 用 httptest 覆盖 JSON 解析、403 引导、条数钳制、环境选择与
Dispatch；真实 `searxng/searxng:latest` 容器已验证 JSON API 契约返回 200 且信封正确。受当前 agent
Shell 沙箱的容器出站限制，容器内无法访问上游引擎（`Network is unreachable`），故未取得真实搜索结果；
在正常部署网络下由 SearXNG 聚合可达引擎。DuckDuckGo/DDGS 免 key 但易限流且国内网络受限，仅适合
兜底，未作为默认。

