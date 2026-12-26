# 工具集与授权体系长期对齐方案（DM 模型 + CLI Agent，2026-12-23 v1.0 交接版）

> 状态：**设计定稿，移交独立 worktree / 独立 agent 执行**。本文件是唯一权威设计与任务来源；执行 agent 不得在未更新本文件的情况下变更范围或安全默认。
> 触发：S4a files-changed 真机取证标 UNPROVEN 时暴露——profile two 会话里模型称「没有 `local_file_write`，只有 `platform_file_*`」。owner 要求完整、长期对齐 LobeHub/OpenCode 的工具能力、UIUX 与底层授权，覆盖 DM 模型与 CLI Agent 两类 provider。
> 设计 worktree：`peers-ark`（分支 `feat/agent-turn-streaming`，PR #102）。**执行请另开 worktree，不要在本分支直接做实现**；主 worktree `peers-touch` 禁止改动。
> 决策快照：D1 默认 `accept_edits`；D2 分 P0–P7 连续交付；D3 CLI 采用分层桥接（方案 A）；D4 浏览器「导航/读取默认放行、交互改动再问」。详见 §8。

## 0. 给执行 agent 的交接摘要（先读这里）

- **一句话目标**：让 Peers 小派在桌面端「工具默认在场、授权多级且一键、DM 与 CLI 两类 runtime 体验一致、安全 fail-closed」，UIUX 与底层机制都对齐 LobeHub/OpenCode，而不是只补按钮。
- **你要交付的不是一个 patch，而是一条长期能力线**：契约（proto additive）→ Station 策略内核与 grant → RuntimeAdapter（DM + 多 CLI）→ 默认工作区 → composite UI → 双路由安全 → DM/CLI 双真机 → 后续工具缺口。严格按 §5 的 P0–P7 与每阶段 DoD（§9.2）推进。
- **必读上下文**：本文件 §1（源码事实，含路径行号）、§3.6/§3.8（底层架构与 provider 矩阵）、[20261209 工具对标研究](../../../../../docs/research/agent-tool-capability-benchmark-20261209.md)、[20261222 原型覆盖总计划](../../../../../docs/architecture/domains/agent/execution-plans/20261222-agent-prototype-coverage-and-landing.md)。
- **铁律**：⓪ 开工先 `pt-god-view` → `pt-dev-workflow`，按项目标准流程执行；文档只写 `docs/` 树内，**禁止在 worktree 根目录建任何 md**。① 只在你新建的非主 worktree 工作；② 全部 additive，不改 generated、不破坏旧客户端（scope 缺省=ONCE）；③ 安全黑名单/越根/fail-closed 不可被任何模式或 grant 绕过；④ UI 先做 P0 原型并拿到 owner 对截图的确认，再晋升生产；⑤ 每个新 composite surface 必须登记 `ui-surface-authority` roots/protectedClasses 并重走 CAS admit；⑥ 证据不伪造，跑不了的标 UNPROVEN。
- **环境与取证**：Station two 在远端 `10.37.118.48:18080`，PG 容器在远端主机（本地无 `pt-station-two-postgres-1`）；桌面真机用 `Xvfb + PT_PROFILE=two + PT_PLAYWRIGHT_SOCKET`，驱动用 `apps/desktop/node_modules/@srsholmes/tauri-playwright`；原型 portal 在 `packages/prototypes/portal`（:3200）。详见 §10 runbook。
- **与 PR #102 的边界**：S0–S4a 对话呈现晋升已完成并推送（HEAD `d996ec001`），其 files-changed 真机像素缺口由本方案 P6 的 DM 默认工作区 journey 顺带闭环；不要回头重做 UI 晋升，只复用其 composite 与台账模式。

## 1. 研究结论（均已核源码）

### 1.1 `local_file_write` 是内置一等工具，不是缺失

- 契约：[catalog.json:1250](../../../../../packages/agent-tool-contracts/catalog.json#L1250)（`local_file_write`，`executionOwner=desktop-rust`，`capabilityId=filesystem.write`，`needs_approval=true`）。
- 同族已实现：`local_file_read/edit/patch/glob/search`、`local_workspace_list`、`local_shell_exec/safe`、`local_process_start/read/wait/stop`；Rust 实现见 [filesystem.rs](../../../../../apps/desktop/src-tauri/src/application/tools/filesystem.rs)、[tools/mod.rs](../../../../../apps/desktop/src-tauri/src/application/tools/mod.rs)。
- 全量 catalog 共 **126 个工具**：desktop-rust 50、station 76。文件/编辑/补丁/搜索/shell/进程/浏览器/Computer Use/记忆/技能/MCP/定时任务齐备，目录广度已超过 OpenCode、LobeHub（见 [20261209 对标研究](../../../../../docs/research/agent-tool-capability-benchmark-20261209.md)）。

### 1.2 d19「没有该工具」的真正根因：能力未 READY + 未授权工作区

- `desktop-rust` 工具只有能力 **READY** 才进入模型 schema：[capability_readiness_authority_service.go:41-46](../../../../../apps/station/app/subserver/agent/service/capability_readiness_authority_service.go#L41-L46)（非 READY「never enters the authorized tool set or the model schema」）。
- READY 需：agent 能力绑定启用 + 在线能力会话 + 已授权工作区根。Rust 执行强制路径落在批准根内，无 `workspace_root` 直接失败：[filesystem.rs:60-86](../../../../../apps/desktop/src-tauri/src/application/tools/filesystem.rs#L60-L86)。
- d19 驱动脚本 [/tmp/d19-write.mjs](/tmp/d19-write.mjs) 只建会话+发 prompt，**从未选择/激活文件夹**，故本地能力不 READY；模型只能看到 Station 恒可用的 OSS `platform_file_*`（[catalog.json:84](../../../../../packages/agent-tool-contracts/catalog.json#L84)）。
- 结论：安全门禁按设计生效，但**首次体验把工具藏到「模型谎称没有」**，与主流编码 agent 的「工具默认在场 + 动作级/分级授权」差距明显。

### 1.3 Peers 已有的授权底座（必须复用，禁止另起炉灶）

- 能力审批策略枚举已有 5 档：`CapabilityApprovalPolicy { UNSPECIFIED, MANUAL, ALLOW_LIST, AUTO, DENY }`（[capability.proto:39-44](../../../../../model/domain/agent/capability.proto#L39-L44)）。
- 桌面 [WorkspaceSelector.tsx](../../../../../apps/desktop/src/components/composer/WorkspaceSelector.tsx) 已有「Standard(MANUAL) / Full Access(AUTO)」切换：`convergeToolApprovals(fullAccess)` 把 9 个本地能力在 MANUAL/AUTO 间收敛（L123-166），并有 shell full-access 二次确认。
- Rust 已有 `ShellMode::{..., FullAccess}` 与超时/控制：[tools/mod.rs:87-108](../../../../../apps/desktop/src-tauri/src/application/tools/mod.rs#L87-L108)；工作区命令 `agent_workspace_list/activate/set_shell_access`（[main.rs:897-902](../../../../../apps/desktop/src-tauri/src/main.rs#L897-L902)、[http_gateway/mod.rs:4513-4664](../../../../../apps/desktop/src-tauri/src/interface/http_gateway/mod.rs#L4513-L4664)）。
- Station 另有沙箱路由 `executeSandboxLocalTool`（[turn_service.go:6671](../../../../../apps/station/app/subserver/agent/service/turn_service.go#L6671)），可在 Station provisioned 工作区执行同一批 local-* 工具。
- **缺口**：① 没有默认工作区，首启不 READY；② 授权只有「每次一问 / 全放行」粗粒度，缺「编辑自动、命令询问」中间档；③ 审批决策 [SubmitToolApprovalDecisionRequest](../../../../../model/domain/agent/agent_config.proto#L21-L33) 只有单次 `approved`，**没有 grant scope（一次/会话/目录）与可记忆模式**；④ 审批卡无「本会话始终允许 / 信任此目录」一键动作；⑤ 无按目录记忆的模式。

### 1.4 OpenCode / LobeHub 的授权做法（已核源码）

- **OpenCode**：Effect `Permission` 规则集（action/resource/effect = ask/allow/deny），工具内 `permission.assert(...)`（如 `opencode/packages/core/src/tool/plugin/shell.ts`、write/edit 用 `permission:"edit"`）；有 `permission/saved.ts` 持久化已保存授权、`permission/policy.ts` 路径动作、`Unattended` 无人值守策略。项目 cwd 即默认工作区，读写改工具默认注册、写操作走权限。
- **LobeHub**：多级模式直接采用 Claude Code 五档（`lobehub/packages/types/src/heteroPermissionMode.ts`）：`default`（每次编辑/命令都问）、`acceptEdits`（编辑自动、命令仍问）、`auto`（分类器决定）、`plan`（只读直到计划批准）、`bypassPermissions`（全放行；root/云沙箱会降级为 acceptEdits+常用工具预批）。模式**按 设备+目录 记忆**（`heteroPermissionModeDirs`，上限 200，L42-70）。桌面 LocalSystem 另有 intervention 审批弹窗与「写前确认」system rule。
- 对照 owner 描述的 TRAE：多级 + 每个弹窗都有一键授权。**共识模式 = 工具默认在场 + 分级模式 + 弹窗内一键升级 + 按目录记忆。**

## 2. 目标与非目标

### 2.1 目标（本次对齐的「完整」范围）

1. **默认可用**：桌面 Agent 首轮即具备本地编码工具（自动供给 app 私有默认工作区根），不再出现「模型说没有工具」；用户自选真实目录时同样一键就绪。
2. **多级授权 + 一键授权**：在现有 `CapabilityApprovalPolicy` 与单次审批之上，新增 grant scope（一次 / 本会话 / 本目录长期）与四档呈现模式（询问 / 编辑自动·命令询问 / 信任工作区 / 只读计划），审批卡提供一键升级。
3. **按目录记忆**：模式按 canonical 工作区根记忆（对齐 Lobe），可在设置/工作区选择器查看与撤销。
4. **安全不降级**：路径 containment、shell allowlist、审批收据/幂等/修订 CAS、Station 权威、模型不可自行提权全部保留；AUTO 不等于无边界。
5. **真实工具缺口补齐（同程序第二阶段）**：核验并打通 MCP Resources、图像生成、轻量 Artifact 多文件、结构化多问、受控 cd/worktree 提议、审批卡 hunk/增删行；演进「模型能力 × 工具可见性」。
6. **真机验收**：用带工作区的真实会话跑通写/改/搜/shell/分级授权，顺带把 S4a files-changed 像素证据由 UNPROVEN 转 confirmed。

### 2.2 非目标

- 不重写已有 126 个工具、不新建第二套审批/工作区体系（S4b 已裁决 `TurnArtifactBar` 为超集不合并）。
- v1 不做 Lobe 的 `auto` 分类器模式（依赖模型分类，列为 P2）；不提供裸 `bypassPermissions` 全局开关（如需要仅在高级设置 + 显式风险确认，且远程 Station/root 强制降级）。
- 不做 merge/发布；PR #102 仅累积提交，合并另走治理。

## 3. 目标授权模型（在现有枚举上扩展）

### 3.1 呈现模式 → 现有策略映射（无需新建并行权威）

| 模式（UI） | filesystem.* | shell.*/process | 等价参照 |
| --- | --- | --- | --- |
| 询问 `ask`（默认 for 用户自选目录） | MANUAL | MANUAL/ALLOW_LIST | Lobe default |
| 编辑自动 `accept_edits`（推荐 for app 默认根） | AUTO | MANUAL（或 ALLOW_LIST） | Lobe acceptEdits / TRAE 编辑放行 |
| 信任工作区 `trusted_workspace` | AUTO | AUTO（含 FullAccess shell，仍受 allowlist/超时/根约束） | TRAE 一键 Full Access |
| 只读计划 `plan` | 读/glob/grep=MANUAL 或放行只读；写/改/patch=DENY（计划批准前） | DENY | Lobe plan |

实现上把「模式」解析为对 9 个本地 capability 的 `CapabilityApprovalPolicy` 组合（`WorkspaceSelector.convergeToolApprovals` 已具备逐能力写入能力，只需从「一刀切」改为按组）。

### 3.2 授权范围 grant scope（新增，additive proto + 持久化）

在审批决策上新增 `scope`：

- `ONCE`：仅本次调用（= 现有行为，默认，向后兼容）。
- `SESSION`：本会话内，对「同 capability + 同资源前缀/命令指纹」免再问。
- `WORKSPACE`：按 账号 + agent? + canonical 工作区根 + capability 族 长期记住（可撤销），并把该目录模式置为对应档。

匹配规则：文件类按 capability + 规范化路径前缀（必须仍在授权根内，不能用授权扩大根）；shell 按 `shell.allowlist`/argv 指纹而非任意字符串；任何 grant 不得提升 `allowed_roots`。

### 3.3 一键授权交互规格（对齐 TRAE / Lobe，核心是减少点击）

设计原则：**「选择/激活一个文件夹」本身就是一次显式信任动作**，此后不应再为每个编辑反复弹窗。审批卡只在真正有风险的动作（shell、越界、覆盖、删除）打断。

审批卡（复用 [ToolCallCard.tsx:552](../../../../../apps/desktop/src/components/messages/ToolCallCard.tsx#L552) 审批区，新增 scope 行）按工具类型给不同的一键项：

- **文件写/改/patch**：主按钮「允许」（本次）；勾选/次按钮「本会话不再询问此类编辑」（=SESSION）与「信任此文件夹的编辑」（=WORKSPACE + acceptEdits）。默认焦点落在一键放行，弹窗内最多 1 次点击即可继续。
- **shell/进程**：主按钮「允许此命令」；次按钮「本会话始终允许该命令（同 argv+根）」「信任此文件夹并允许白名单命令」。非白名单命令仍需显式批准，不提供全局绕过。
- **只读（read/glob/grep/list）**：在已激活根内**默认不弹窗**（MANUAL 策略对只读等价于放行），只在结果卡可见；越根读取才询问。
- 卡片固定展示 diff hunk 与 `+N/-M`（复用 `bounded_unified_diff`）、目标路径与根归属，让「一键」是知情决策；提供「拒绝」与「进入计划模式」。
- 审批卡右上角提供模式切换（询问 / 编辑自动 / 信任工作区 / 只读计划），与 [WorkspaceSelector.tsx](../../../../../apps/desktop/src/components/composer/WorkspaceSelector.tsx) 双向同步；当前模式、根目录、grant 列表与「撤销全部授权」在设置/选择器可见。

**点击预算（验收硬指标）**：在 `accept_edits` 模式下完成「新建文件→编辑→glob/grep→跑一条白名单测试命令」的典型编码任务，文件类动作 **0 次弹窗**，shell 仅首次同类命令 1 次确认；`ask` 模式保持每次可审计。

### 3.4 默认工作区与默认模式（定稿建议，owner 可在批准时改）

- 桌面为每个账号维护 app 私有默认根（应用数据目录下 `agent-workspaces/<account-key>`），首次进入桌面 Agent 且无激活根时自动激活（Rust `agent_workspace_*` 增加 `ensure_default`），让本地工具首轮即 READY，根治「模型说没有工具」。
- **默认模式定稿为 `accept_edits`**：无论 app 托管根还是用户主动选择的真实文件夹，激活即进入「编辑自动、只读不问、shell 首次/非白名单询问」。理由：选文件夹已是显式边界授予，再逐编辑询问正是 owner 指出的「切西瓜」摩擦；Lobe `acceptEdits` 与 TRAE 多级授权同范式。
- 用户可在 WorkspaceSelector 一键升到「信任工作区」（shell 白名单内也自动，等同现有 Full Access/AUTO）或降到「询问」/「只读计划」；模式按 canonical 根记忆（对齐 Lobe `heteroPermissionModeDirs`），重启沿用，可随时撤销。
- 安全兜底不变：任何模式都受 containment、shell allowlist、超时、收据与审计约束；grant 不扩大根；远程 Station/root 场景不提供裸 `bypassPermissions`。
- Station 沙箱路径作为无桌面/远端场景的等价兜底（已有 `executeSandboxLocalTool`，需确认 two 部署启用与默认工作区），保证纯 Station agent 也有可写工作区。

### 3.5 grant 数据模型（additive）

新增 Station 表 `agent_tool_grants`（迁移 additive、可回滚）：`id, actor_id, agent_id, capability_id, scope(SESSION/WORKSPACE), resource_prefix, command_fingerprint, mode, conversation_id(nullable), expires_at(nullable), revision, revoked_at, created_at`。SESSION 绑定 conversation；WORKSPACE 绑定 canonical root + actor，不绑定具体 agent 以便同账号多 agent 复用（若治理要求按 agent 隔离，批准时调整）。决策表/审批记录新增 `grant_id` 与 `scope`，复用既有幂等键与 `expected_revision` CAS。

### 3.6 底层执行架构对标（LobeHub 已验证的关键机制，必须照搬思想）

LobeHub 有两套体系：自有 runtime（manual/allow-list/auto/headless + InterventionChecker）与 hetero（五模式本质是 Claude Code 参数，edit/command 区分在 CC 进程内）。我们不接 CC，因此在 **Station 权威 + Rust 硬边界** 内原生实现同等语义。以下机制逐条落地，不允许只做 UI：

1. **纯判定 + 多 audit 取最严**：新增纯函数 `DecideIntervention(call, {mode, grants, audits})`，判定序固定为 安全黑名单 → 动态 path/command audit → grant(WORKSPACE/SESSION) → 模式策略 → 默认 ask；多来源取最严（always > required > never）。安全黑名单（`rm -rf /`、写系统目录、凭据文件等）**最先且任何模式/grant 都不可绕过**。参考 `lobehub/packages/agent-runtime/src/core/InterventionChecker.ts`。
2. **边界事实只来自宿主，模型参数永不决定 fence**：剥离模型传入的 `cwd/sandboxRoot`，工作根只取自激活的 workspace session；路径安全由桌面主进程对 canonicalize/realpath 后的真实磁盘结果审计注入（对标 `createPathScopeAudit` + `auditSafePaths`）。`/tmp` 等候选默认仍问，只有宿主实测 allSafe 才放行，混合不安全仍问。Rust 端 `resolve_guarded_path` 已是硬边界，需把「决策审计」与「I/O  containment」对齐成同一 root 集合。
3. **Fail-closed**：沙箱/执行器不可用、无在线宿主、workspace root 缺失时 → 拒绝或 503 + 明确恢复动作，**绝不静默回退到桌面或裸执行**（对标 `onUnavailable:'deny'`、无 cwd 直接拒）。
4. **批量审批与兄弟调用覆盖**：模型一轮可能并行发多个工具；审批以 `batchId` 聚合。「记住」生效后，对同批**已审计但尚未决策的兄弟调用重跑 audit**，被覆盖者自动批准，未覆盖仍问（fail-closed）。必须消除「刚说不再问，同批下一张又弹」的问题（对标 `isCoveredByRemember`）。
5. **拒绝可带理由并让模型换路**：拒绝时内联理由（可选）以 note 回灌模型（「不要写该路径，改用 platform_file / 先询问」），走既有 `continue-without-tool` 恢复，而不是整轮失败；用户永不被卡死（reject 始终可提交，approve 在无法展示内容时才禁用）。
6. **持久 pending + 跨进程恢复**：审批挂起写持久行（`waiting_for_human`、batchId/operationId、payload_hash、revision、过期），复用现有 `ToolApprovalRecoverySnapshot` 与幂等/CAS；桌面重启、Station 重连后审批卡可重绑、决策不重放副作用。
7. **grant 粒度与「不可记忆」例外**：文件按 capability+规范化前缀，shell 按 argv 指纹+根；`ONCE/SESSION/WORKSPACE` 三级。命中安全黑名单、`always` 动态策略、凭据/表单类授权时**不提供 remember**（记住工具会连带批准没看过的兄弟卡）。
8. **沙箱组合策略**：Station sandbox 与桌面 Full Access 都采用 presets 思想——writableRoots = 激活根 + tmp；读默认放开；网络默认禁，开启时仅包管理器/ forge 域名白名单且**显式排除模型 provider**；env 仅白名单键；realpath 校验；fence 配置带 fingerprint，不在运行中热换。收据必须回传真实 `sandboxed / exitCode / signal / stdout/stderr 截断 / sha256 / diff +N/-M`，不可观测即视为不可信。

### 3.7 UI/UX 对标规格（LobeHub 水准，原型先行门禁）

目标不是「加两个按钮」，而是复刻 LobeHub 已验证的审批与工具呈现范式，并用 Peers 自己的中性纸感/松绿 token 落地。**遵循 owner 既定原则：先在 `packages/prototypes` 做可交互原型 + 明暗/窄宽截图，owner 确认后再晋升为 composite + 桌面生产实现。**

**A. 审批载体：双形态（记录卡 + 输入区替换托盘）**
- ** transcript 内工具卡**：保留为持久记录与事后查看（现有 `ToolCallCard`/`ToolCallPresentation` 升级），承载状态、diff、结果、技术细节、文件跳转。
- **活动审批托盘 InterventionBar**：当存在 pending 审批时，在 composer 位置用审批面板整体替换输入区（对标 Lobe InterventionBar），顶部批量 Tab：`1/N`、当前工具名、右侧「全部批准 (N)」；多张可切换。无审批时输入区原样回归。桌面 Tauri 窗口与窄窗（<600px）做容器查询降级。
- 不做阻塞式 Modal（LobeHub 全仓无审批 Modal），避免打断对话上下文与丢失输入。

**B. 决策控件：编号单选行 + 键盘流（核心手感）**
- 三行 radio（minHeight 40px、序号 18px tabular-nums）：
  `1 允许`（默认高亮；**点该行即提交批准**）；
  `2 允许，且相似操作不再询问`（remember，仅在可记忆时出现）；
  `3 拒绝并告诉 Agent 怎么做`（选中后展开内联输入框，placeholder「告诉 agent 你希望怎么做」；拒绝只选中不立即提交，便于写理由）。
- 底部 footer：`停止`（ghost，停止本轮后续）、上下文出现的 `切换到自动批准`（Zap，批准本卡并把模式切到 auto/trust，必须先持久化模式再续跑）、主按钮 `提交 ↵`。
- 键盘：`Enter` 提交、`1/2/3` 选择、`↑/↓` 移动；多卡并发时全局 hotkey 仲裁只作用于当前卡；焦点环可见（focus-visible 2px primary outline），符合 a11y（radiogroup 语义、aria-live 状态播报）。

**C. 按工具类型的审批正文（知情决策）**
- 写文件：`目录 › 文件名` 面包屑 chip + 字符数 + 高亮预览（maxHeight ~400，超长滚动）；越界时 `OutOfScopeWarning`（warning Alert，列出工作目录与越界路径）。
- 编辑：split 视图 `CodeDiff`（variant=borderless）+ `+N/-M`；同路径多处匹配时 warning「匹配 N 处」。
- Shell：命令等宽高亮胶囊 + `timeout` + 可选 env 块；命中黑名单时红色 `SecurityBlacklistWarning` 且无 remember/自动项。
- 只读：根内默认不打断；如出现审批，正文为路径+行数+摘要。

**D. 模式选择器（composer ControlBar）**
- 在输入区底部控制条放模式 chip：图标 + 当前模式名 + ChevronDown；下拉项为「图标盒 32px + 标题(500) + 12px 描述 + 选中 Check」：询问（Hand，每次调用前问）/ 编辑自动（FilePen，编辑放行、命令仍问）/ 信任工作区（ShieldCheck/Zap，白名单命令自动）/ 只读计划（ClipboardList）。异常/降级（root、执行器不可用、切换待确认）图标换警示色并在顶部插 disabled 说明。窄屏隐藏文字仅留图标。
- 与 WorkspaceSelector 的目录/Full Access 状态双向同步；模式按 canonical 根记忆并在重开后回显。

**E. 工具结果与状态语法（对齐 StatusIndicator / 结果卡）**
- 状态图标语义统一：pending=Hand 蓝、running=Spin、success=Check 绿、rejected=Ban 灰、error=X 红、expired/unknown_side_effect=Warning 橙、aborted=Pause 灰，均带 Tooltip 文案。
- 读文件：12px 次要路径、hover 浮现「面板打开/外部打开/在文件夹显示」、代码高亮 + CSS 计数器行号（不可复制）、maxHeight 240、图片预览、Markdown/HTML 分流、骨架屏。
- 写文件结果：新文件给全绿 PatchDiff；编辑给真实 diff；截断显式「已截断 / 还有 N 条结果」。
- 模型回复中的本地路径渲染为 `<localFile>` chip（FileIcon+文件名，hover Popover：预览/打开/在文件夹中显示；键盘可达），复用并升级我们已有的文件定位能力。

**F. 设计与质量门禁**
- 全部使用 `@peers-touch/ui` / composite 原子与既有 cssVar token（success/error/warning/info、fillTertiary、radiusLG），松绿仅作品牌连接色；明暗双主题、120/200ms 克制动效、流式微光。
- 所有文案进 `packages/locales`（en+zh 同步），key 命名 `chat.tool.intervention.*` / `chat.permissionMode.*` / `chat.localFile.*`。
- 验收矩阵：明/暗 × 宽/窄 × 键盘/鼠标 × 单卡/批量卡 × 各工具正文；原型截图与 LobeHub 对照归档到 docs 证据；新增 composite 带 `data-pt-*`/`data-pt-intervention-*` 钩子与 Python 契约。

### 3.8 Provider / Runtime 类型适配（DM 模型 vs CLI Agent，必须一等设计）

owner 指出的关键维度：同一套授权/UI 必须同时覆盖**直连 DM 模型**与 **CLI Agent**。代码里已有明确的两层枚举与桥接，不能只按「我们自己的 tool loop」设计。

**现状（源码事实）**
- `ExecutionSelectionKind { MODEL=1, CLI=2 }`（[execution_selection.proto:7-11](../../../../../model/domain/agent/execution_selection.proto#L7-L11)）→ `RuntimeKind { DIRECT_MODEL=1, EXTERNAL_AGENT=2 }`（[agent.proto:1153-1157](../../../../../model/domain/agent/agent.proto#L1153-L1157)）。
- MODEL：Station 跑 provider native tool loop，每次调用经 `ToolDispatch → proposeAuthorizedBatch`，能力策略/grant/人工审批全在 Station。
- CLI：trae/codex/claude/cursor/opencode 子进程（`executeExternalRuntimeTurn`，[external_runtime_turn.go:16](../../../../../apps/station/app/subserver/agent/service/external_runtime_turn.go#L16)）。又分两条路径：
  1. **Peers 工具通道**（`peers_turn` MCP）：CLI 以 `approval_mode="approve"` 发起，但注释明确「Native approval only admits reaching Station. The original tool's policy, grant and human approval are still enforced there」（[native_tool_launch.go:50-52](../../../../../apps/station/app/subserver/agent/service/cli/native_tool_launch.go#L50-L52)）——Station 仍是权威，grant 内核可直接复用。
  2. **CLI 自带工具**（Read/Write/Bash/Edit…）：在 CLI 进程内由其自有 permission mode/sandbox 执行；Peers 通过启动参数收紧（`ValidateNativeReviewArgs` 禁止用户自带 `--permission-mode/--yolo/--dangerously-skip-permissions` 等绕过参数，[native_review.go:106-131](../../../../../apps/station/app/subserver/agent/service/cli/native_review.go#L106-L131)），并经 native app server 的 `NativeApprovalRequest` 回调把审批送回 Station（[native_app_server.go:17](../../../../../apps/station/app/subserver/agent/service/cli/native_app_server.go#L17)、[native_approval.go:152](../../../../../apps/station/app/subserver/agent/service/native_approval.go#L152)）。**当前回调只回 `bool`，无法表达 once/session/remember**——这是要补的契约。

**统一架构：Station 单一策略权威 + RuntimeAdapter 翻译层**

```text
                 模式(mode) + grants(scope) + 黑名单/audit   ← Station 唯一事实源
                                   │
              ┌────────────────────┴────────────────────┐
      DIRECT_MODEL 适配器                      EXTERNAL_CLI 适配器（per vendor）
  dispatch 内联强制 DecideIntervention     启动参数/配置翻译 + 审批通道回传决策
  desktop-rust / station-sandbox 执行      claude / trae / codex / cursor / opencode
```

- 新增 `PermissionRuntime` 端口（Go 接口 + 前端能力描述）：`Kind()`、`SupportsMode(mode)`、`BuildPermissionArgs(mode, grants)`、`ResolveApprovalDecision(req, choice)`、`AuditPaths(target)`、`Capabilities()`。**adapter 只翻译，不拥有策略**（延续「Review permissions belong to the Runtime owner, never startup args」原则）。
- 一个 `RuntimeCapabilityMatrix`（带版本探测与 fail-closed），逐 vendor 标注可强制的档位与 scope：

| 运行时 | 模式映射（初版，需按实装版本核验） | session 记忆回传 | 不可强制时 |
| --- | --- | --- | --- |
| DIRECT_MODEL（native tools） | 直接由 Station 策略组合强制，四档全支持 | 我们的 `agent_tool_grants` | 不支持 native tools 的模型降级 code-mode/CLI（见下） |
| Claude Code | `default/acceptEdits/plan/bypassPermissions` + `--allowedTools`；root 降 acceptEdits | permission-prompt 决策 `allow_session` | 版本/通道不符 → 拒绝放松并提示 |
| TRAE CLI（traecli 0.213.1 已验证词表） | `-c` 配置 `model_tool_modes`/`approval_mode`/`--disallowed-tool` | 经 peers 通道 approval 决策 | 非核验版本 → `NativeReviewUnavailable` 式 fail-closed |
| Codex | sandbox/approval/full-auto 参数字典 | 视版本 | Lobe 实测 codex 协作模式可能全放行，**保守处理：不提供 bypass，文件/shell 优先走 Peers 通道** |
| Cursor agent | 自有 approval 配置 | 待核验 | 未核验仅允许 Peers 工具通道 |
| OpenCode | Permission Ruleset（ask/allow/deny + saved rules） | saved rule / session | 映射其 config；不可映射的档位不展示 |

- 任何 adapter **核验不过就只允许「Peers 工具通道 + Station 审批」**，绝不暴露无法兑现的「自动/信任」承诺（对标 `NativeReviewUnavailableError`）。

**审批事件统一与 scope 回传**
- 把 CLI 的 `NativeApprovalRequest` 与 DM 的 `ToolApprovalRequiredPayload` 归一到同一 Intervention 模型，payload 增加 `runtime_kind`、`adapter`、`source`（`peers_capability` / `cli_builtin` / `mcp`）、`resource`（工具/路径/命令）、`scope_options`。
- 扩展审批决策契约：现有 `SubmitToolApprovalDecisionRequest` 增 `scope` 已覆盖 DM；CLI 回调从 `(bool,error)` 扩为 `(Decision{approved, scope, reason}, error)`，adapter 把 `SESSION` 翻译成该 CLI 的会话级允许（如 CC `allow_session`），`WORKSPACE` 写我们的 grant + 目录模式并尽量同步 CLI 目录配置；**adapter 不支持某 scope 时不下发该选项**（UI 不承诺）。
- 同一 InterventionBar/编号行/热键/批量 UI 服务两种来源，但正文与「记住」文案按 source/adapter 定制（CLI 原生工具显示 vendor 名与原始命令/diff）。

**模型能力维度（DM 内部再分）**
- `DIRECT_MODEL` 还要按模型能力细分：`agentic.native_tools=true` 走原生 function call；不支持 native tools 或弱模型走 `run_tool_plan`/Code Mode 式受限编排或建议改用 CLI（呼应 12/09 研究的 model-policy）。工具可见集按「模型能力 × 运行时 × 模式」裁剪，避免 126 工具塞进弱模型上下文。
- 选择器在用户切换 provider/model/runtime 时，模式下拉的可选项与默认值随之变化并给出说明（如该 CLI 不支持 plan）。

**执行落点与路径审计按 target 区分**
- `ExecutionSelection.target_id` 指向桌面设备 / managed runtime 节点 / Station 沙箱；默认工作区供给与 `auditSafePaths` 必须在**实际执行 target** 上做（本地桌面走 Rust realpath，远端 managed 走节点审计，Station 走 sandbox presets），不能假设都在本机。

**业界「包工头 / 宿主包裹 CLI」模式（2026-12 核对官方文档与本地参考实现）**

结论：**CLI 类不能不管，但包工头产品从不重写 CLI 的工具/权限引擎，而是「外层围栏 + 官方权限桥接 + 宿主统一 UI/审计」**。

- **Claude Agent SDK**：宿主通过 `canUseTool` 回调成为审批主体（工具名+入参 → 宿主弹 UI → allow/deny），配合 `permission_mode`（default/acceptEdits/plan/bypassPermissions）、`allowed_tools/disallowed_tools`；CLI 官方另有 `--permission-prompt-tool`（MCP）把权限请求发到宿主。LobeHub hetero 正是这套：拼 `--permission-mode/--permission-prompt-tool stdio`，在 `request.ts/responder.ts` 里把请求转成自己的 Intervention 卡，再把决策（含 `allow_session`、plan 拓宽/keepPlanning）回灌。来源：Claude Code「Handle approvals and user input」、Agent SDK reference。
- **Codex CLI**：用 `sandbox_mode`（read-only/workspace-write/danger-full-access）+ `approval_policy`（untrusted/on-failure/on-request/never）+ `shell_environment_policy`/网络白名单做外层强制；交互审批走 app-server/JSON 事件。安全白皮书明确「只允许改 approved project 目录、网络默认受限、env 白名单」。
- **OpenCode**：`Permission` 规则集（ask/allow/deny + saved rules）+ server 权限事件流，宿主可订阅并代答；cwd/Location 即工作区。
- 反例对照：Cline/Roo/Aider 不是「包 CLI」，它们自己就是 tool loop 所有者，所以权限引擎自研。**Peers 的 DM 模型属于这一类（要自研到底）；CLI 选择器属于包工头类（应桥接，不应复制）。**

由此定 **CLI 支持分层（tiered），而不是一次性全做或干脆不管**：
- **Tier 0 不管原生权限、只做外层围栏**：未核验/无官方桥的 vendor，以 `plan/read-only + 激活工作区沙箱 + 禁用一切 bypass 参数` 启动，文件/shell 优先走 Peers 通道；不暴露任何「自动/记住」承诺。
- **Tier 1 官方桥接（首批）**：TRAE（已有 `peers_turn`/native app server 通道与 0.213.1 词表）+ Claude Code（`canUseTool`/permission-prompt-tool）。统一 Intervention UI，scope 映射 once/session/workspace。
- **Tier 2 事件/app-server 桥接**：Codex（app-server + sandbox/approval）、OpenCode（permission 事件）、Cursor（核验其 agent 协议后）。
- 无论哪层，**外层 workspace/网络/env 围栏与审计收据由 Peers 持有**，CLI 内部策略只做纵深，不做唯一防线。

**待 owner 拍板 D3（CLI 自带工具策略）**
- 方案 A（推荐，分层桥接）：DM 模型全量自研授权；CLI 按 Tier 分级——能官方桥的进统一 Intervention 体验，不能桥的锁进沙箱或引导走 Peers 通道。一致性与安全可控，工作量按 adapter 增量。
- 方案 B：完全对标 Lobe hetero，所有 CLI 都做原生模式映射+审批中转（覆盖面广但要逐 vendor 追版本，审计/跨端一致性弱）。
- 方案 C：本期 CLI 完全不管权限，只保留现状布尔审批。**不建议**：CLI 默认权限（可能 full-auto/同构放行）与 Peers 的承诺不一致，且已有 CLI 选择器和审批回调在链路上，留白等于安全/体验缺口。
- 计划默认按 A 实现，B 作为 Tier 2+ 的演进方向。

**Proto / 契约（additive，先 codegen）**
- [agent_config.proto](../../../../../model/domain/agent/agent_config.proto)：`SubmitToolApprovalDecisionRequest` 增加 `GrantScope scope` 与可选 `ToolPermissionMode mode`；新增 grant 记录/查询/撤销消息。
- [capability.proto](../../../../../model/domain/agent/capability.proto)：复用 `CapabilityApprovalPolicy`；新增工作区授权/模式（若不放 agent.proto）。
- [turn_stream.proto](../../../../../model/domain/agent/turn_stream.proto)：`ToolApprovalRequiredPayload` 增加可选 `grant_options`（可用 scope/模式/资源摘要/diff 统计）。
- `model/build.sh` 重新生成 Go/TS/Rust；不改 generated 手改。

**Station（Go）**
- 新增 `agent/service/intervention/` 纯判定包：`DecideIntervention` + 安全黑名单 + audit 注册/取最严 + grant 匹配 + 批量兄弟覆盖；纯函数便于单测与双端契约对齐。
- 新增 grant 持久化（additive migration：`agent_tool_grants`，含 actor/agent/capability/resource_prefix/command_fingerprint/scope/expires/revision/revoked）。
- [capability_readiness_authority_service.go](../../../../../apps/station/app/subserver/agent/service/capability_readiness_authority_service.go)、`authorized_capability_set.go`：把有效 SESSION/WORKSPACE grant 与模式纳入 READY/授权工具集判定。
- [tool_dispatch_service.go](../../../../../apps/station/app/subserver/agent/service/tool_dispatch_service.go)、[turn_service.go](../../../../../apps/station/app/subserver/agent/service/turn_service.go)：决策写入 scope、grant 匹配、单次幂等/修订 CAS 复用；batchId 聚合与兄弟重审；拒绝 note 回灌；dispatch 前校验；沙箱与桌面两路一致。
- grant 撤销/列表 API（含审计）；沙箱 presets（根/网络/env 白名单 + 真实收据字段）。
- 新增 `service/permissionruntime/` 适配端口与 per-vendor 实现（`direct_model.go`、`claude.go`、`trae.go`、`codex.go`、`cursor.go`、`opencode.go`）+ `RuntimeCapabilityMatrix` 版本探测；扩展 [external_runtime_turn.go](../../../../../apps/station/app/subserver/agent/service/external_runtime_turn.go) 的 `ApprovalDispatch` 与 [native_approval.go](../../../../../apps/station/app/subserver/agent/service/native_approval.go) 回调返回 scope/reason；模式→各 CLI 启动参数/配置翻译复用 [cli/native_review.go](../../../../../apps/station/app/subserver/agent/service/cli/native_review.go)、[native_tool_launch.go](../../../../../apps/station/app/subserver/agent/service/cli/native_tool_launch.go) 的既有收紧与校验。

**Desktop Rust**
- `application/tools/workspace_path.rs`、`tools/filesystem.rs`、`agent_workspace_fs.rs`、[contracts.rs:1625](../../../../../apps/desktop/src-tauri/src/contracts.rs#L1625)：默认根 `ensure_default`、canonicalize/realpath、containment；新增宿主 `audit_safe_paths` 实测注入；`ShellMode` 与 allowlist 联动 SESSION/WORKSPACE grant；fail-closed。
- capability session 上报默认根与能力集，使 readiness READY。

**Prototype（P0，先于生产）**
- `packages/prototypes` 新增 intervention/permission-mode 交互原型（复用 portal 3200 与本地 playwright 截图脚本），产出明暗/宽窄对照证据并经 owner 确认。

**Desktop TS / UI（P3 晋升）**
- 新增 composite `packages/ui/composite/src/agent-intervention/`（`InterventionBar`、`ApprovalChoiceRows`、`InterventionBody`、键盘状态机、批量 Tab；`ptc-intervention-*` + `data-pt-intervention-*`）与 `agent-permission-mode/`（模式下拉），各自 CSS + 测试 + 子路径 export + 台账登记。
- [WorkspaceSelector.tsx](../../../../../apps/desktop/src/components/composer/WorkspaceSelector.tsx)：模式四档 UI、默认根、按目录记忆、撤销；`convergeToolApprovals` 改按 capability 组收敛。
- [ToolCallCard.tsx:552](../../../../../apps/desktop/src/components/messages/ToolCallCard.tsx#L552) 接入 composite 决策区与升级后的状态/结果卡；composer 挂载 InterventionBar；`toolRuntime.ts` 决策携带 scope/reason；`desktop_api.ts` 新接口类型。
- 升级 `<localFile>` chip 与结果 diff/高亮（优先复用 `@peers-touch/ui` 现有 Code/Highlighter）。
- `packages/locales/{en,zh-CN}/chat.json` 新增 `tool.intervention.*` / `permissionMode.*` / `localFile.*` 文案（禁硬编码），跑 `check:locales`。

**验收 / 台账**
- `tooling/acceptance/gates/agent/*workspace*`、`agent_contract_test.py` 增加 scope/模式契约；新增授权粒度 Python/Rust/TS 用例。
- 新/改 composite surface 走 `ui-surface-authority` CAS 重认（本次既有教训：roots/protectedClasses 要登记）。

## 5. 依赖顺序的执行阶段（一个计划，连续交付，不逐段问批准）

- **P0 原型与交互基线（UIUX 门禁）**：在 `packages/prototypes` 做 Lobe 对标可交互原型——InterventionBar 托盘 + 编号单选行 + 键盘流 + 批量 Approve all + 模式下拉 + 写/编辑/shell 三种正文 + 状态卡/localFile chip；用本地 playwright 出明/暗 × 宽/窄对照截图。**owner 确认原型后才进 P1**（沿用「先确认原型再晋升」红线）。
- **P1 契约与 grant 内核**：proto additive + codegen → Station grant 表/迁移 + `DecideIntervention` 纯判定（黑名单/audit/grant/模式取最严）+ 决策 scope + 匹配/撤销 + 批量兄弟重审 + Go 单测。
- **P2 RuntimeAdapter 与双运行时**：定义 `PermissionRuntime` 端口 + `RuntimeCapabilityMatrix`；先落地 DIRECT_MODEL 与 TRAE/Claude 两个已核验适配器，扩展 CLI 审批回调回传 scope/reason 与模式参数翻译；未核验 vendor fail-closed 到 Peers 通道；按 target 的工作区/路径审计。
- **P3 默认工作区与就绪**：Rust `ensure_default` + 宿主 realpath 路径审计注入 + capability session 上报 → 桌面激活默认根；Station sandbox 与 managed target 同等供给；打通「首轮工具在场」与 fail-closed。
- **P4 生产 UI 晋升**：把确认的原型实现为 composite（`agent-intervention`/`agent-permission-mode`，`ptc-*` + `data-pt-intervention-*`），桌面接入 InterventionBar/ToolCallCard/ControlBar 模式选择器；编号行/热键/批量/理由 note/diff 正文/i18n/按目录记忆/撤销；按 runtime/source 显示来源徽标与可用 scope；TS/composite 测试与 a11y。
- **P5 双路由一致性与安全**：桌面 Rust 与 Station 沙箱执行同一 grant/审计语义；CLI 适配器在真实 vendor 上验证模式/scope 回传；沙箱 presets 与真实收据；负向安全测试（越根/命令指纹/黑名单/提权/执行器不可用/伪造启动参数）。
- **P6 真机与台账**：重建二进制 + 真实 Ark 跑 d20 journey，**分别覆盖 DM 模型与一个 CLI Agent（trae）两种 runtime**（含键盘/批量/明暗）；补 S4a；台账 digest 重认；证据/文档提交 push 到 PR #102。
- **P7 真实工具缺口（同计划第二波）**：先核验 MCP Resources / `artifact_create` / `web_search` 端到端现状，再补图像生成、结构化多问、cd/worktree 提议、审批 hunk、模型×工具裁剪与异步 job 协议；每项自带测试与真机证据。

每阶段独立 checkpoint commit/push，但**不再切片式打断 owner**；仅 P0 原型确认门、以及遇到本计划未覆盖的安全姿态变更或外部依赖时升级。

## 6. 验证

- 桌面：`npx tsc --noEmit` 0；`vitest run src/components/messages src/components/composer src/runtimes`；`pnpm run check:locales`。
- Composite：`pnpm --filter @peers-touch/ui-composite run check` + 新 surface 测试（编号选择/热键/批量覆盖/模式映射）。
- Station：`go test ./app/subserver/agent/...`（DecideIntervention 取最严/grant/批量兄弟/恢复/permissionruntime 各 vendor 参数翻译与能力矩阵）；`gofmt -l` 干净。
- Runtime 适配契约：用 `cli/testdata` 与现有 `native_*_test.go` 模式，对 claude/trae/codex/opencode 的模式参数、scope 回传、版本不符 fail-closed 建表驱动测试；确认用户自带绕过参数仍被 `ValidateNativeReviewArgs` 拒绝。
- Rust：`cargo test -p peers-touch-desktop`（workspace containment / realpath 审计 / shell mode / grant / fail-closed），`cargo build --features acceptance-playwright`。
- 契约：`python3 tooling/acceptance/gates/agent/agent_contract_test.py` 全绿并扩 scope/模式/黑名单用例；workspace read/write/coding/diff journey。
- UIUX 验收（对照 LobeHub 截图矩阵）：明/暗 × 1600/1024/<600 宽 × 鼠标/纯键盘 × 单卡/3 连批卡 × 写/编辑/shell/越界/黑名单正文；校验 `Enter/1/2/3/↑↓`、焦点环、aria、`Approve all`、拒绝理由回灌、模式记忆。
- 真机（profile two + 真实模型，Xvfb + tauri-playwright）：
  1. 全新会话不选目录 → 默认根激活，`local_file_write/edit/glob` 出现在工具表并成功写文件（转 S4a confirmed）；
  2. `accept_edits` 下连续编辑 0 弹窗，典型任务点击预算达标；
  3. 审批卡「本会话不再询问」后同批/后续同类写不再打断（含兄弟覆盖）；
  4. 「信任此目录」后重启会话模式仍记忆；
  5. `plan` 模式写被拒、只读可用；shell 非白名单被拒、越根路径被拒、黑名单无 remember；
  6. 拒绝带理由后模型改路而非整轮失败；
  7. **CLI runtime 对照**：用 `EXECUTION_SELECTION_KIND_CLI`（trae，已核验版本）跑同一编码任务，确认 CLI 审批经 `NativeApprovalRequest` 进同一 InterventionBar、scope 决策正确回传、模式下拉只显示该 runtime 可强制档；不可核验 vendor 验证其 fail-closed 到 Peers 通道；
  8. 证据截图/JSON 落 `/tmp` 并把结论写入 docs（不入库临时文件）。

## 7. 风险与处理

- **AUTO/accept_edits 弱化审批**：默认 `accept_edits` 只放行激活根内文件类；shell 默认仍问/白名单；黑名单与 always-audit 任何模式不可绕过；grant 不扩大根；提供撤销与审计。真实目录激活即视为边界授予，但首次 shell 仍显式确认。
- **UI 对标沦为形似**：用 P0 原型门 + 截图矩阵 + 键盘/a11y 验收兜底，不以「有按钮」为完成；交互状态机与 Lobe `approvalGate` 对齐（行点击即批、reject 需理由、remember 例外）。
- **Station/桌面双端语义漂移**：以 Station 纯判定+grant 权威，Rust/沙箱各自执行同一策略；用契约测试锁定；宿主 realpath 审计是路径事实唯一来源。
- **proto/迁移兼容**：全部 additive、新表可空/有默认；旧客户端不传 scope=ONCE，行为不变。
- **126 工具上下文膨胀**：P7 做模型能力裁剪与工具签名目录，不在 P1-P6 扩张工具数量。
- **CLI vendor 行为不一致/版本漂移**：用 `RuntimeCapabilityMatrix` + 版本探测，未核验即 fail-closed 到 Peers 通道，绝不展示无法兑现的模式；Codex 等可能默认全放行的 runtime 不提供 bypass；所有绕过类启动参数继续由 `ValidateNativeReviewArgs` 拒绝。
- **台账历史漂移**：strict `ui-surface-authority verify` 现有 38/40 无关 STALE 是分支既有问题；本计划只诚实重认自己改动的 surface，不替无关面补证。

## 8. 已收敛的默认决策（如无异议即按此执行）

- **D1 默认姿态 = `accept_edits`**：激活任意工作区（含自动供给的托管根）即「文件编辑/补丁自动、根内只读不问、shell 首次与非白名单询问」；审批卡可一键升到「信任工作区」或降到「询问/计划」，模式按目录记忆。这是对「不要每个都逐次点」的直接回应，同时保留 shell 与越界/删除的硬闸门。若 owner 更保守，可改为「用户自选目录默认 ask、仅托管根 accept_edits」。
- **D2 范围 = 一个计划多阶段连续交付**：P0–P6（原型门 + grant 内核 + RuntimeAdapter + 默认工作区 + UI 晋升 + 双路由安全 + DM/CLI 双真机）为本次必须闭环；P7（MCP Resources 端到端、图像生成、轻量 Artifact、结构化多问、cd/worktree、审批 hunk、模型×工具裁剪）作为同计划第二波，按 12/09 缺口表与现有 catalog 核验结果推进。批准后连续执行、不再逐片打断；仅 P0 原型确认、安全姿态变更或外部依赖才升级。
- **D3 CLI 策略 = 方案 A 分层桥接（推荐）**：DM 模型全量自研；CLI 按 Tier 0/1/2 处理——未核验只给外层沙箱围栏+Peers 通道，TRAE/Claude 首批走官方权限桥进统一 Intervention，Codex/OpenCode/Cursor 后续按 app-server/事件桥接。不选 C（完全不管，会留下默认权限与承诺不一致的缺口）；B（全 vendor 原生中转）作为 Tier 2+ 演进。
- **D4 浏览器默认姿态 = 导航/读取自动、交互改动再问（owner 2026-12-24 拍板）**：本机一方系统 Peer + 桌面 host 就绪（`browser_host_info.available=true`）时，**不再要求手工 capability binding**，默认向模型投影并放行 `browser.observe` 族（`browser_navigate/browser_snapshot/browser_tabs/browser_screenshot/browser_console_messages/browser_network_requests/browser_history` 等只读/导航能力）；`browser.interact` 族（`browser_click/browser_fill/browser_submit/browser_mutate/browser_evaluate` 等会改页面或执行脚本的能力）默认 `ask`（首次或 SESSION 范围确认，审批卡可升 SESSION/WORKSPACE）。理由：agent 打开浏览器是编码/调研的常规动作，默认全拒会让模型「谎称没有工具」；但浏览器承载真实登录态/SSO 且有网页 prompt-injection 面，写操作必须保留知情闸门。远端 managed 节点、第三方/子 agent、CLI runtime 不享受本默认，仍按 D1/D3 与既有 binding 判定。落地必须复用 §3.2/§3.5 的 grant 与 `DecideIntervention`，**不要新增浏览器专用旁路**；实现方式见 §8.1。

### 8.1 浏览器能力的默认供给机制（D4 落地要求，归属 §3 授权模型）

- **根因（已核源码 + 真机复现）**：模型可见工具集来自 per-turn readiness 快照里 READY 且能追溯到 enabled `agent_capability_bindings` 的能力（`authorized_capability_set.go`）。桌面仅在 `browser::host_is_available()` 时广告 `browser.observe/interact`（`desktop_executor_worker/supervisor.rs`），但「广告」≠「授权」；two profile 的 Peer 当时 68 条 binding 中 0 条 browser，故模型工具清单无 `browser_*`。这是**默认策略缺口**，不是浏览器功能缺陷（手动 Browser 面板与 CDP 均正常，PR #109 已修地址栏/视口）。
- **默认供给机制（二选一，实现时在本文件记录采用项）**：
  1. **策略默认（优先，改动小）**：在 `DecideIntervention`/工具投影处对「本机 + 一方系统 Peer + host READY + observe 族」应用隐式 allow（等价一条内置 AUTO binding），不落库或落一条 `source=system_default` 的只读默认；interact 族仍走 ask。用户显式切到 `plan/ask-all` 或对该 agent 禁用时收缩。
  2. **启动/首轮机 seed binding**：系统 Peer 在 host 首次 READY 时幂等 upsert `browser.observe@1`（AUTO/SESSION）默认 binding；interact 不自动 seed。需处理 host 后就绪、多设备、撤销与「用户已手动拒绝」不被 seed 覆盖。
- **分级映射**：observe = 只读/导航（低风险，默认 AUTO）；interact = 状态改变/脚本执行（默认 ASK，对齐 `needs_approval/riskLevel`，catalog 中 browser_click/fill/submit 已标注 capabilityId `browser.interact`）。对导航到凭据/内网/非公开域或出现登录/支付/授权动作的页面，即便 observe 也在结果卡提示；interact 的审批正文展示目标 URL、元素 ref 与动作。
- **不可绕过项**：安全黑名单、fail-closed、realpath/宿主事实边界、审计收据全部沿用 §3.6；浏览器默认放行**不**扩展到 shell/文件写，也不放宽 CLI/远端。
- **验收**：全新账号/无手工 binding 的本机桌面，首轮 Prompt「用 browser_navigate 打开 example.com 并 snapshot」应直接出现工具卡并成功（0 手工授权）；`browser_click` 首次应弹 Intervention 卡且可「本会话允许」；切到 ask-all/计划模式后 observe 也需确认。two profile 已手工补的两条 binding（`capability-binding_25c294d7…`/`…79ed07f6…`，AUTO）仅为本次验收证据，不作为产品默认实现。

## 9. 长期架构与演进路线（North Star，跨多个迭代）

### 9.1 目标态分层

```text
┌──────────────────────────────────────────────────────────────┐
│ UX 层：统一 InterventionBar / 模式选择器 / 工具结果卡 / localFile │  composite(ptc-intervention*)
├──────────────────────────────────────────────────────────────┤
│ 策略层（Station 唯一权威）：DecideIntervention + grants + 黑名单 │  Go 纯函数包，可单测/可契约
│   mode(ask/acceptEdits/trust/plan) × scope(once/session/ws)    │
├───────────────────────────────┬──────────────────────────────┤
│ RuntimeAdapter 端口            │ 模型能力目录(native/code/CLI) │
│  direct-model / claude / trae │  model×runtime×mode 工具裁剪  │
│  codex / opencode / cursor    │                               │
├───────────────────────────────┴──────────────────────────────┤
│ 执行/边界层：desktop-rust(realpath) / station-sandbox /        │
│  managed-node；workspace roots + 网络/env 白名单 + 真实收据     │
└──────────────────────────────────────────────────────────────┘
```

长期原则：**策略与 UI 单源、执行边界多端、vendor 差异收敛在 adapter**。新增一个 CLI vendor = 新增一个 adapter + 能力矩阵行 + 契约测试，不改策略内核与 UI。

### 9.2 阶段 DoD（完成定义，逐阶段验收，不允许口头完成）

- **P0 原型**：`packages/prototypes` 有可点击的 DM 与 CLI 两种审批态 + 4 模式下拉 + 批量/键盘；playwright 产出明暗×宽窄截图；owner 明确回复确认。DoD：截图入 docs 证据、交互状态机与 `approvalGate.ts` 对齐、无生产代码改动。
- **P1 内核**：proto 生成通过；`DecideIntervention` 纯函数覆盖黑名单/取最严/grant/模式/批量兄弟；grant 迁移 additive 且可回滚；Go 单测全绿；旧客户端缺省 ONCE 行为不变（兼容测试）。
- **P2 Adapter**：`PermissionRuntime` 端口 + 矩阵；DIRECT_MODEL 与 TRAE/Claude 可跑；CLI 审批回调返回 scope/reason；表驱动参数映射测试 + 版本不符 fail-closed 测试。
- **P3 默认工作区**：桌面 `ensure_default` 与 realpath 审计生效；全新会话（不选目录）本地工具 READY；Station/managed target 等价供给；无 root 时 fail-closed 用例通过。
- **P4 UI 晋升**：两个 composite surface + 测试 + 子路径 export + 台账 CAS admit；桌面接入且旧审批路径删除（无双栈）；locale en/zh parity；a11y/键盘/批量通过；`tsc`/vitest/composite check 全绿。
- **P5 安全一致性**：桌面/沙箱/adapter 三路同一策略契约；越根、命令指纹、黑名单、提权、伪造启动参数、执行器不可用负测全过；收据字段真实。
- **P6 真机**：DM + TRAE 双 runtime d20 journey 全过，截图/JSON 证据归档；S4a files-changed 转 confirmed；PR 更新。
- **P7 工具缺口**：每项（MCP Resources、图像生成、Artifact、结构化多问、cd/worktree、模型裁剪、异步 job）独立 DoD 与真机证据；按 12/09 优先级 P0→P2。

### 9.3 长期指标（衡量是否真对标）

- 摩擦：典型编码任务文件类弹窗数（acceptEdits 目标 0）、shell 确认次数、键盘可完成率。
- 安全：越权/越根拦截率 100%（负测）、fail-closed 覆盖率、黑名单绕过用例 0。
- 一致性：DM 与各 CLI 在同一模式下的可观测行为差异数（趋近 0；不可消除项必须在 UI 显式说明）。
- 上下文效率：126 工具按模型能力裁剪后的平均 schema token 与选择准确率（P7）。

## 10. 交接 Runbook（新 worktree / 新 agent 照做）

0. **先进入项目标准流程，再动手**：新会话/新 worktree 第一步加载 `pt-god-view` 重新分类意图与阶段，再由其路由到 `pt-dev-workflow`（或对应的 design/quality/delivery skill）；不得用宿主自带 plan-mode 替代项目 `tooling/skills` 标准流程。所有产出文档只能落在 `docs/` 对应层级，**严禁在任何 worktree 根目录新建 md/文档**；临时脚本放 `/tmp`，不得入库。
1. **建 worktree（非主 worktree）**。把 `$PEERS_MAIN` 设为本机 Peers 主 worktree 的仓库根（仅用于 git 元数据，不在其中改代码；当前机器为 `peers-some/peers-touch`）：
   ```bash
   cd "$PEERS_MAIN"
   git fetch central
   git worktree add ../peers-tool-permission -b feat/tool-permission-longterm central/master
   # 取本设计文档（已推到 central/feat/agent-turn-streaming）：
   cd ../peers-tool-permission
   git checkout central/feat/agent-turn-streaming -- \
     docs/architecture/domains/agent/execution-plans/20261223-local-tool-default-access-and-permission-modes.md
   ```
   执行分支基于最新 `central/master`；若希望设计文档先入 master，可先开一个仅含本文件的 docs PR。
2. **装依赖与基线**：`cd apps/desktop && pnpm install`（如需）；先跑一次基线 `npx tsc --noEmit`、`go test ./app/subserver/agent/...`、composite `pnpm run check`，记录基线。
3. **按 P0→P7 执行**，每阶段一个 commit；P0 原型截图先给 owner 确认；每完成一阶段更新本文件状态与证据链接。
4. **真机取证**：起 Xvfb，`PT_PROFILE=two PEERS_STATION_URL=http://10.37.118.48:18080 PT_PLAYWRIGHT_SOCKET=/tmp/peers-dNN.sock apps/desktop/src-tauri/target/debug/peers-touch-desktop`；驱动用 tauri-playwright；证据放 `/tmp` 并把结论（非临时文件）写入 docs。
5. **台账**：新增 composite 后用 `node tooling/scripts/review/ui-surface-authority.mjs` 与 `updateSurfaceFeedback/review/admit` CAS 流程登记；不要手改 digest。
6. **提交/推送**：只 push 自己的新分支并开 PR；**不要 merge**；PR 描述引用本方案与 D1–D3。
7. **交接回传**：遇到需 owner 决策（新 vendor 权限语义、安全默认变更、跨端 placement）时，在本文件「开放问题」记录并升级，不要自行放宽。

### 10.1 开放问题（执行中需证据/决策）

- Codex/Cursor/OpenCode 当前实装版本的权限事件与 scope 回传精确能力（需真机/官方文档核验后填矩阵）。
- `agent_tool_grants` 的 WORKSPACE 是否按 agent 隔离（当前默认 actor+root 跨 agent 复用，见 §3.5）。
- managed runtime 节点上路径审计的接口与信任模型（target_id 远端）。
- 模式热切换在各 CLI 是否支持（不支持则仅在下一 turn/进程生效，UI 需如实提示）。
- **profile one 缺 `profile.env`/密钥（P0 不需要，P6 阻塞项）**：执行按 owner 指令固定 profile `one`（Station `http://10.37.246.80:18080`，与 two 的 `10.37.118.48` 隔离）；P0 为浏览器原型，不触 Station/密钥。P6 DM/CLI 真机 + Ark 取证前需 owner 提供 one 配置/密钥或指引（禁止入库、入命令参数或日志）；真机显示用常驻 `Xvfb :91` + `/tmp/peers-one.sock`。
- **P0 视觉/交互裁决点**：编号行 2 默认 scope（原型默认「本会话」，行内可切「此文件夹长期」）、选中态用中性 `--pt-subtle` + 松绿描边/序号（遵循 Agent UI ID「Pine never fills a selection」）、以及是否保留卡右上角与 composer ControlBar 两个同步模式入口。

## 11. P0 原型交付与标准对齐记录（2026-12-24 修订）

> 状态：**P0 已按项目原型标准重做，停在 owner 截图确认门；未进入 P1**。
> 版本：分支 `feat/tool-permission-longterm` 已 rebase 到 Gitea `central/master` `585faab55`（含 PR #102 agent-turn-streaming）。设计文档本身在 #102 中已并入 master。

### 11.1 第一次交付的偏差与纠正（如实记录）

第一版（rebase 前 `ef97da6a8`，曾开 PR #105）把原型做成了
`packages/prototypes/desktop/features/tool-permission/` 的**独立 Vite 工程 + 私有 :3317 端口 + 手写基础件/手工镜像 token**，并从私有页面截图。Owner 指出不符合原型标准后核查确认违反：

- `pt-prototype-design` §6.5 / §4.1：Desktop 只允许**一张** Shell 可见入口，feature 不得新建可见卡片；
- §3 硬约束 / UI Identity §7：禁止重复造基础件，原型复用 `@peers-touch/ui`，页面层只组合原语；
- §5.8.3 / 原型总账 §3：必须登记总账 + 模块 `prototype/README.md` 并走确认门；
- 设计 §3.8/P0 DoD：复用标准 Portal 与 Playwright 截图。

纠正：删除该独立工程（纯内核保留并迁入共享模块，旧提交在 git 历史可查），改为标准 Shell 内 surface。

### 11.2 标准对齐后的交付物

- 共享物料：`packages/prototypes/shared/ui-system/agent/intervention/`
  - `intervention-model.ts` + `intervention.test.ts` + `fixtures.ts`：判定序/grant/批量覆盖/键盘/adapter 矩阵（与第一版同一已验证内核）。
  - `ToolPermissionScene.tsx` + `intervention.css`：通用动作/模式选择用 `@peers-touch/ui` 的 `Button`/`Select`（Select 经 Popover portal，不被卡片裁切）；领域组合类仅 `pa-iv-*`，无 `.pt-*` 覆写；颜色用 `--pt-*` token + `color-mix` 主题派生，明暗自适应。
  - 在 `DesignDirections.tsx` 以 `?surface=tool-permission` 挂载到唯一 North Star Desktop Shell（与 `computer-use`/`event-bus` 同模式），并把该 surface 钉到 agent pane。**没有新增 Portal 可见卡片/manifest**。
- 总账登记：`docs/architecture/engineering/prototypes/README.md` 新增 `agent-tool-permission` 行（pending-review，注明是 Shell surface）。
- 模块入口：`docs/architecture/domains/agent/tool-permission/prototype/README.md`。
- 标准证据：`docs/architecture/domains/agent/execution-plans/assets/20261224-p0-tool-permission-standard/`（12 张 @2x 实拍 + `p0-interaction-checks.json`）。

### 11.3 如何复现 / 证据矩阵

```bash
VITE_PROTOTYPE_PORT=3320 make -w run-prototype
# http://127.0.0.1:3320/?site=desktop&surface=tool-permission&theme=light
# 参数：scenario=write|edit|shell|outofroot|blacklist|batch，runtime=dm|cli，batch=2|3|4，theme=light|dark，lang=zh|en
```

截图由 Playwright 驱动**标准 Portal → 全屏 North Star Shell** 实拍（脚本在 `/tmp/iv2-capture.mjs`，临时脚本不入库），并断言页面/场景无横向溢出（有意的单行省略除外，已给 `title`）。

| 维度 | 结果 |
| --- | --- |
| 纯内核逻辑 | Node 直接运行 10 组断言全过（同字节文件；Vitest 用例已随模块落地，标准 ui-system vitest 配置默认只收 search/extensibility，故未并入其默认 `pnpm test`，见 README 已知差异） |
| 浏览器 L3 交互 | **15/15 PASS，pageerror=0**：三编号行、数字 3 展开理由、Enter 提交完成、批量 remember 覆盖 2 个兄弟并 done、黑名单无 remember + hard-reject、越根无 remember、宽/窄横向溢出断言 |
| L2 视觉 | 12 帧覆盖 明/暗 × 1440/520 × DM/CLI × write/edit/shell/batch/menu/reject/oor/blacklist；已逐张打开检查，修复了深色 `*-subtle` token 未桥接导致的选中行低对比、嵌套 button、窄宽代码溢出 |
| 文案 | 原型内 zh/en 字典，键名对齐 `chat.tool.intervention.*`/`chat.permissionMode.*`；未改 `packages/locales`，`apps/desktop` `check:locales` 此前 PASS（3515 引用 parity） |
| 原型标准 | 共享宿主 + peers-ui 原语 + 总账 + 模块 README + 标准 Portal 截图；`primitive-layer-guard` 未新增 app 层 `.pt-*` 覆写 |
| ui-surface-authority CAS | P0 无 `packages/ui` composite，按规则不产生 surface/不做 admit；P4 建 `agent-intervention`/`agent-permission-mode` 时登记 roots/protectedClasses 并重走 feedback→review→admit |
| craft/experience 重型门 | `evaluate-specimens` craft suite 与 Experience Case/独立评审 receipt **未接入，标 UNPROVEN**（属 P4 material 准入） |
| DM/CLI 真机 Native | **UNPROVEN / 未执行**（P6，且 one 缺 profile.env）；不以浏览器证据冒充 Native |

### 11.4 请 Owner 确认后再进 P1

1. 标准 Shell 内 surface 的整体形态与视觉是否过审（含选中态中性化处理）。
2. 行 2 默认 scope（本会话 / 此文件夹长期）与行内切换。
3. 是否保留卡右上与 composer ControlBar 两个同步模式入口（P4 收敛）。
4. 确认后 P1 开工：proto additive（`GrantScope`/`mode`/`grant_options`）+ Station `service/intervention` 纯判定包 + `agent_tool_grants` additive 迁移与 Go 单测；旧客户端缺省 `scope=ONCE` 不变。

## 12. P1 契约与 grant 内核交付记录（2026-12-24，Owner 已确认 P0「还行，开搞」）

> 状态：**P1 已完成并本地提交**；热路径接线/适配器回传属 P2/P5，不在本提交强行改既有 dispatch。

### 12.1 交付物

- 纯判定内核（无 I/O、无生成代码依赖）：`apps/station/app/subserver/agent/domain/intervention/`
  - `types.go`：`Mode/Scope/Verdict/RuntimeKind/AdapterID/Request/Grant/Decision/PolicyContext`。
  - `policy.go`：固定判定序 **黑名单 → 越根边界 → 动态 audit（strictest）→ grant → 模式策略 → 默认 ask**；含 root 词法包含、shell argv 指纹、黑名单规则、`BuildGrant`、`Rememberable`、`LegacyScope`（空/未知 scope ⇒ `ONCE`）。
  - `batch.go`：`CoverBatchSiblings` 同批兄弟重审，黑名单/越根/`always` audit 不覆盖（fail-closed）。
  - `adapter.go`：`RuntimeCapability` 矩阵 + 未知 vendor fail-closed（ask + once + unverified）。
- 持久化：`infrastructure/persistence/agent_tool_grant.go`（GORM `AgentToolGrant` + `ToolGrantStore.Put/ActiveForRoot/Revoke`），已登记进 `AllModels()`；生产迁移 `migrations/021_agent_tool_grants.sql`（Up/Down，Postgres，additive）。
- 契约源（**仅 proto 源，未改任何 generated**）：`model/domain/agent/tool_permission.proto`，新增 `ToolPermissionMode/ToolGrantScope/InterventionVerdict/ToolRuntimeKind` 枚举与 `DecideIntervention*`、`CoverBatchSiblings*` 消息。按铁律未运行/提交 codegen；`protoc` 语法校验通过。生成绑定由 `make model-gen MODEL_DOMAIN=agent` 在接线阶段统一产出（基线探测发现 #102 合入后 TS 生成件本就有漂移，故更不能在本阶段混入 generated churn）。

### 12.2 门禁证据（本机实跑）

- `go test ./subserver/agent/domain/intervention/`：**PASS**（14 个用例：全模式黑名单拒绝、越根写拒/读问、acceptEdits/plan/trusted 策略、WORKSPACE 不扩根、SESSION 前缀、批量覆盖与危险兄弟排除、shell 指纹、strictest audit 压过 grant/模式、LegacyScope=ONCE、未知 adapter fail-closed、矩阵、root 包含）。
- `go test ./subserver/agent/infrastructure/persistence/ -run 'AgentToolGrant|AllModels'`：**PASS**（sqlite 内存库往返、scope 决策联动、撤销、过期排除、`AllModels()` 注册）。
- `go test ./subserver/agent/infrastructure/persistence/`（整包）：**PASS**。
- `go build ./...`（`apps/station/app` 模块，go1.26）：**PASS**；`go vet` 两包：**PASS**；`gofmt` 干净。
- proto：`protoc -I model --descriptor_set_out` 编译 `tool_permission.proto`：**OK**（产物在 /tmp，未入库）。

### 12.3 兼容性

- 旧客户端不带 `scope`：领域层 `LegacyScope("") = ONCE`，迁移列 `scope` 虽有 CHECK 但写入侧一律经 `LegacyScope`；`ONCE` 不产生持久 grant。兼容测试 `TestLegacyScopeDefaultsToOnce` 锁定。
- 既有 `native_approval` / `engine_policy` / `client_resource_grant` 热路径**本阶段未改**，零回归面；新内核为 additive，P2/P5 再接 `ToolDispatchService`。

### 12.4 待办/升级

- P2 需把 `intervention.Decide` 接进 `ToolDispatchService.proposeAuthorizedBatch*` 与 CLI 审批回调，并做真实 TRAE/Claude 版本能力核验（矩阵中两者 `Verified=true` 目前依据设计/桥接存在性，真机版本核验在 P6）。
- P1 的 proto 生成绑定待统一 codegen；在生成件落地前，RPC handler 暂不能引用新 pb 类型（P2 任务）。

## 13. P2 Runtime 端口与厂商映射记录（2026-12-24）

- 新增 `domain/intervention/runtime_mapping.go`：`PermissionRuntime` 端口 + `MappedRuntime` 表驱动实现；把 canonical 四模式翻译为 Claude-Code 词表（ask→`default`、acceptEdits→`acceptEdits`、plan→`plan`、trustedWorkspace→`acceptEdits` + 显式 `--allowedTools`，**永不输出 bypass 标志**）；回调 `ParseCallbackDecision` 归一 allow/deny/once/session/always，未知 verdict 报错（调用方 fail-closed 为 ask），adapter 不支持的 scope 降级 ONCE。
- fail-closed：未知 vendor → `peers-prompt` 通道（ask/once）；版本低于映射下限或版本串非法 → 降级 Peers 通道；模式/scope 超出矩阵 → `ErrUnsupportedRuntime`。
- 测试 `runtime_mapping_test.go`：表驱动映射、禁用 bypass 断言、版本漂移/坏版本降级、semver 比较、回调解析与 scope 降级，全部 PASS。
- 边界（诚实标注）：本提交交付的是**纯映射/端口与测试**；把 `PlanInvocation` 真正接入 `service/cli`、`externalruntime` 进程启动与审批回调，以及 TRAE/Claude 真机 flag/版本核验，属 P5/P6。仓库现有 `service/cli/native_review.go` 只做危险 flag 剥离，尚无模式映射，故无现成实现可复用。

## 14. 隔夜自主推进总状态与交接（2026-12-24）

Owner 已确认 P0（「还行，开搞吧」）并授权按标准连续推进、测完验收后再汇报。以下为**当前源码事实**，未完成项一律不标 PASS。

| 阶段 | 状态 | 证据 / 落点 |
| --- | --- | --- |
| P0 原型 | ✅ 完成并过 owner 初确认 | `packages/prototypes/shared/ui-system/agent/intervention/`，标准 Shell `?surface=tool-permission`；15/15 浏览器检查；commit `925cea5f0` |
| P1 契约+内核 | ✅ 完成（本地提交 `902c07cfa`） | `domain/intervention` 14 测试；`agent_tool_grant` GORM+迁移 021+sqlite 测试；`tool_permission.proto`（仅源，未动 generated）；`go build ./...`/`go test` PASS |
| P2 Runtime 端口+映射 | ✅ 纯映射完成（本地提交 `23596fa94`） | `runtime_mapping.go` 表驱动+fail-closed，测试 PASS；进程接线/真机核验留 P5/P6 |
| P3 默认工作区+realpath | ✅ **单测与 one 真机默认根写文件已证（merge `f63de915e`，2026-12-25 证据 `assets/20261225-p6-native-harness/05-*`）** | 默认根按 §3.4 落在应用数据 `application_data_root()/agent-workspaces/<SHA256(actor\\0device)前32位>/default`（修正了早先 `$HOME/.peers-touch` 方案）；仅 `workspace-choices.json` 不存在时创建并写 active locator，文件存在但 active 为空/失效、损坏 JSON、占位文件、symlink 逃逸均 fail-closed/不覆盖；注册循环把 root 传入 `ActiveWorker::register`，经既有 workspace grants 上报 capability session。复跑 `cargo test --bin peers-touch-desktop workspace` **37 passed**、`desktop_executor_worker -- --test-threads=1` **63 passed**、`cargo check` 通过。2026-12-25 已在 profile one 真机完成默认根真实写文件 journey（见 §14.0d）。Station/managed target 等价供给未覆盖。 |
| P4 生产 UI 晋升 | 🟡 **复合件 + 桌面特性开关接线已完成并验证；CAS admit 与 scope 持久化待 P5** | 新增桌面桥接 `components/messages/interventionMapping.ts`（`ToolCallInfo→InterventionRequest` 纯映射 + 决策→intent + 开关 `pt:tool-permission-v2`，默认关）、`ToolInterventionBlock.tsx`，并在 `ToolCallItem` 中开关命中时以新 `AgentInterventionBar` 替换旧 approve/continue 按钮；决策走现有 `agent_submit_tool_decision`（允许一次 `approved:true`；拒绝+理由走 `continueAgentWithoutTool(id, answer)`，`answer` 已被 Rust `AgentToolDecisionIntentInput` 支持）。wrapper 增加可选 `answer`（向后兼容）。**当前边界**：`grant_scope` 已贯穿 TS→Rust→Station，Station 侧 root/opaque grant 写入与准入已合并；但 UI 仍保持 `rememberable=false`、隐藏第 2 行，直到新 Station 部署并完成真机 remember 验证。门禁：桌面 `tsc --noEmit` 0 error；新增 mapper 10 + block 3 测试，`messages`+`toolRuntime` 共 **189 passed**；composite 212 passed。**文案已入仓（commit `de9a33fcb`）**：36 键迁入 `packages/locales` 的 `chat.tool.intervention.*`（en/zh-CN parity，metadata 0.5.20），复合件新增可选 `t` 注入且内置字典回退（不反向依赖 locales 包），桌面 `ToolInterventionBlock` 经 `useTranslation('chat')` 注入；`check:locales` PASS（3551 引用=基线 3515+36）、composite 212、block 3、桌面 tsc 0 error。CAS 作用域 Agent admit 已完成（surface `agent-intervention`，feedback revision 6，非用户验收）；剩余：放开第 2 行并验证 React 链路、删原型双栈、dist 重建后原生点击取证；拒绝理由代码链路见 §14.0e，真机仍待部署。 |
| P4-legacy 备注 | 复合件本体已完成并验证；CAS admit/桌面接线待决策 | 新增 `packages/ui/composite/src/agent-intervention/`：纯策略 `intervention-policy.ts`（P0 内核的生产归属副本）、`AgentInterventionBar.tsx`（`ptc-iv-*` + `@peers-touch/ui` Button/Select/Icon，无 lucide 依赖）、`i18n.ts`（zh/en，可被宿主覆盖）、CSS、`index.ts`、5 个组件测试；`package.json` 增加 `./agent-intervention` 子路径。`tsc --noEmit` 全包 0 error；`vitest run` 29 文件 / **212 passed**。**未完成（闸口）**：① ui-surface-authority CAS 登记/admit——`verify` 因 `dashboard/web/src/pages/` 整目录缺失全局失败，需 owner 决定迁移/删除后才能绿；② composite-layer-guard 有 4 条**既有**失败（#102 的 `unified-work-rail` 引用 `@dnd-kit/*`），与本目录无关；③ 桌面 ToolCallCard/ControlBar 接线、locale 并入 packages/locales、删除原型双栈，待 CAS 与真机阶段。 |
| P5 双路由一致性+负测 | ✅ **SESSION 与文件夹级 WORKSPACE remember 均已真机闭环；CLI/沙箱三进程集成仍缺** | 新增 `p5_negative_security_test.go`、`agent_tool_grant_p5_test.go`、`service/cli/native_review_p5_test.go`（19 顶层用例+50 子用例）。并按负测契约最小硬化内核：① shell grant 指纹由「前 3 token」改为**完整 argv**（参数/管道/重定向任一不同即不命中，fail-closed）；② 新增 `pipe_to_shell` 黑名单（curl/wget/base64 直灌 sh/bash 等，任何 mode/scope 不可 remember）；③ `audit_required` 判定移到 grant 之前，严格审计压过任何 grant；④ `grantCoversRequest` 仅接受 SESSION/WORKSPACE，ONCE/空/未知 scope 一律不覆盖后续调用；⑤ 批量兄弟覆盖排除所有非 `AuditNever` 审计，ONCE/legacy 不产生覆盖。集成验证：`PEERS_AUTH_SECRET=<本地测试值> go test ./subserver/agent/...` **12 包全 ok**，gofmt 干净（裸跑缺 `PEERS_AUTH_SECRET` 时既有 `TestBrowserHandoff...` 基线失败，与本特性无关）。**grant_scope 线协议已贯通传输层（commits `452a9e180`/`378651fd0`）**：proto additive 字段 10（`ONCE`/`SESSION`/`WORKSPACE`），Go/TS 经 `model/build.sh` 正规生成（剔除无关 protoc 版本注释漂移）；Go 与 Rust 双端 canonical hash 仅在非默认 scope 时追加 `\0grant_scope\0<scope>`，旧客户端 hash 不变（Rust `tool_decision_hash_matches_station_canonical_contract` 过、Go 新增 scope hash 兼容测试过）；TS `desktop_api`/`toolRuntime`/`ToolInterventionBlock` 已透传 scope。**写入→准入闭环已落地（merge 见 `feat/tp-grant-closure`）**：`MapToolCall` 纯映射（file/shell、坏 JSON 保守失败、删除模型 cwd/root 回退）；审批事务仅对 approved+SESSION/WORKSPACE 写 grant，迁移 `022` 增加 `conversation_id` 并在 batch 钉住 host `workspace_root`；SESSION 绑定 conversation，WORKSPACE 跨会话，空 conversation/无 host root fail-closed 且一次性审批仍提交；共享 `proposeCallTx` 准入加载 grants 并 `Decide`，grant_match 可放行，黑名单/越根/审计优先。集成 `go test ./subserver/agent/...` 12 包全 ok。**桌面主路径已改为 opaque resource 方案，不再要求 `TurnConfig.WorkspaceRoot` 到达 Station**（见 §14.0d）；root 模式仍保留给 server sandbox/managed placement。**2026-12-25 晚更新**：owner 已确认 WORKSPACE 采用“整个文件夹”粒度；实现用设备声明的共享 `permission_grant_id` 作为 `workspace_ref`，覆盖同文件夹所有 file capability/目标，Rust 仍负责 realpath 越根硬边界。迁移 `026` 与 `workspace_ref` 已在 one 库验证；SESSION 精确指纹、shell 完整 argv 语义不变，shell UI 不放出 WORKSPACE。SESSION 与 WORKSPACE 真机均已闭环（见 §14.0f）。剩余：桌面 Rust↔Station 沙箱↔CLI adapter 三进程级集成负测与真实收据。 |
| P6 真机+台账 | 🟡 **ONCE、拒绝理由、SESSION、文件夹 WORKSPACE 均已证；TRAE 与矩阵仍缺** | 2026-12-25 在 profile one 用 `pt-perm-p6@p.t` 完成真实 DM 旅程：Ark `ep-20260623145021-n4xdm` 发起 `local_file_write`，Allow 后文件落在默认根并核实 SHA-256；拒绝理由恢复、SESSION 同文件自动放行、WORKSPACE 跨文件/跨 capability/跨会话自动放行均已取证（§14.0f，截图 `06`–`13`）。注意：personal assistant 默认未绑定 `filesystem.*`，本次经 `/agent/capability/binding/upsert` 给测试 agent 绑定只读/写入/编辑/glob/search 后才入工具 schema；未手写业务数据。**仍 UNPROVEN**：跨会话 SESSION 负向对照（文件夹 WORKSPACE 会覆盖同一工作区，故未做对照）、TRAE CLI 旅程、明/暗/宽窄矩阵、生产构建与 CAS admit。 |
| P7 工具缺口 | ⬜ 第二波 | MCP Resources/图像/Artifact/多问/cd-worktree/审批 hunk/模型裁剪/异步 job，按 12/09 表 P0→P2，独立 DoD+真机证据。 |

### 14.0 P6 真机驱动关键事实（2026-12-24 实测）

- 启动（one 隔离）：`source "$HOME/peers-some/env/peers-touch/one/profile.env"`（600，仓库外）→ `PT_PROFILE=one PEERS_STATION_URL=http://10.37.246.80:18080 PT_PLAYWRIGHT_SOCKET=/tmp/peers-one.sock DISPLAY=:91 apps/desktop/src-tauri/target/debug/peers-touch-desktop`（需 `cargo build --features acceptance-playwright`）。常驻 `Xvfb :91`。
- **驱动协议**：`@srsholmes/tauri-playwright` 0.4.1 的 `TauriPage.evaluate` 经其打包 client 会触发 Rust 端 `missing field script`；但**直接对 Unix socket 发 newline JSON 完全正常**：`{"type":"ping"}\n`→pong；`{"type":"eval","script":"document.title"}\n`→`"Peers Touch Desktop"`；`{"type":"native_screenshot"}\n`→`{ok,data:{base64,size}}`。可用原语见插件 `commands.rs`（click/fill/type_text/press/wait_for_selector/...）。最小驱动在 `/tmp/p6-raw.mjs`、`/tmp/p6-shot2.mjs`（本机临时，未入库）。
- one Station 账号自助：`POST http://10.37.246.80:18080/actor/sign-up {name,email,password}` 实测 200；已建专用测试号 `pt-perm-p6@p.t / Test-1234`（仅 one，用于 DM 旅程）。
- **已实测打通原生绑定+登录（2026-12-24）**：账号选择器 →「Choose a Station」→ Suggested `http://10.37.246.80:18080`（env 预填，解析出 peer 名 `node-c`，`Connection check passed`）→ `button.ptc-auth-station-row` 选中 →「Add this Station」→「Return to sign in」→「Use another account」→ email/password（React 受控输入须用原生 value setter + input 事件）→ 密码框 Enter 提交 → 登录成功（`ptperm / pt-perm-p6@p.t`）→「Skip for now」跳过 PIN → 进入主界面（Recent/No conversations）。证据：`assets/20261224-p6-native-harness/02-one-station-resolved-node-c.png`、`03-authenticated-main-profile-one.png`。全程仅连 one（10.37.246.80），未点 two 账号。
- 待办：① 在 one profile 内配置 Ark provider（`PT_AGENT_PROVIDER_*` 不被 apps/desktop 源码直接读取；验收框架经 dev Tauri 命令 `runDevelopmentProvider*` 注入 `providerBaseUrl/providerApiKey`，正式路径走 Settings/provider 配置或等价 dev 注入；key 在 one/profile.env，可经驱动读取注入，不入日志）；② 新建会话并触发真实本地工具调用；③ P4 ToolCallCard 接线已完成（commit `9bccb3d05`，开关默认关；dev 构建已含），原生 d20 仍需：置 `pt:tool-permission-v2=1` + 一个真实 pending 审批（依赖①provider 或 trae 桥接），以及 P5 scope 纵向放开第 2 行。
- **trae-cli 腿不依赖 Ark（2026-12-24 实测）**：`$HOME/.local/bin/trae-cli` = traecli 0.213.1（installation: internal），已登录，`trae-cli models` 列出 Seed-Code-UltraFast/DeepSeek/GPT-6/Kimi 等；在空 git 目录 `/tmp/trae-p6` 跑 `trae-cli exec --permission-mode auto "Reply OK"`（stdin 重定向 `/dev/null`）**rc=0 真实返回 OK**，运行头 `model: Seed-Code-UltraFast provider: trae approval: on-request sandbox: workspace-write`。注意真实 `--permission-mode` 枚举只有 **`default | auto | bypass_permissions`**（`default`=workspace 内可读写/命令、联网或越界编辑需批准；`auto`=同 workspace-write 但 on-request 走 auto-reviewer；`bypass_permissions`=全放行）。**已据此修正 P2 映射（commit `a0edcdd85`）**：`runtime_mapping.go` 改为适配器感知——trae 仅 `trustedWorkspace→auto` 走原生档；`ask/acceptEdits/plan` 因无法无损表达而降级 Peers 审批通道逐调用裁决；任何适配器都**永不输出 `bypass_permissions`**（含测试锁定）。后续 P5 若要让 trae 原生表达 acceptEdits，需要按调用 body 区分并配合其 sandbox，当前保守走 Peers 通道。
- **P6 基础设施缺口（2026-12-24 只读排查）**：`10.37.246.80` 即本机；18080 由 docker 容器 `pt-station-c-station-1`（peer `node-c`，完整 peer id `12D3KooWQZwHCzezsjLCSYpAm2wvwDL5xD4iZ48MjWKL7TXbKC1B`，库 `pt-station-c-postgres-1` / db `peers_station_c` / role `peers`）提供，正是桌面绑定的 one Station。只读查询：`agent_providers` **0 行**、`agent_provider_policy` **0 行**，仅有 1 条指向已删 provider 的孤儿 grant（actor `carol`）。provider key 存于 `agent_providers.key_vaults`（加密），**不能**手写明文 INSERT；需经 Station provider 创建 API（正确加密）+ provider policy/access grant。
- **P6 Provider 复核（2026-12-25，可执行路径已打通）**：用 one 账号 `pt-perm-p6@p.t` 经 `/actor/access/start` → `/actor/access/submit` 的 protobuf access gate 取得 actor JWT 后，`/sub-agent/agent/model/available` 已返回内置 catalog 的 `ark` 模型 `ep-20260623145021-n4xdm`（Station 策略 `personal_providers_enabled=false`，故 actor 级 provider/credential 写入被 403；但 catalog 投影与既有凭据解析可用）。`POST /sub-agent/agent/quick-completion`（provider=`ark`，model=`ep-20260623145021-n4xdm`，prompt=`Reply with exactly OK`）实测 **HTTP 200、2.1s、content=`OK`**；并已为 `pt-perm-p6@p.t` 设置 actor runtime default（revision 1）。结论：DM 模型腿不再被 provider 供给阻塞，下一步可跑真实本地工具审批 Journey；个人 provider 管理仍关闭，不需要也不允许手写 key_vaults。
- **迁移 021/022 真库预检（2026-12-25）**：当前 one Postgres 的 `agent_tool_grants` 表与 `agent_tool_batches.workspace_root` 均不存在（旧容器/GORM 状态未应用本特性迁移）。已在 `pt-station-c-postgres-1` 的 `peers_station_c` 上用单个事务仅执行 021/022 的 `-- +migrate Up` 段：建表、索引、`conversation_id`、`workspace_root` 全部成功，随后 `ROLLBACK`，未持久化 schema 变更。正式迁移/部署仍需通过 profile one 的受管 Station 发布路径执行，不能把预检当作正式迁移完成。

### 14.0d 桌面 opaque-resource grant 与 DM 真机闭环（2026-12-25）

- **隐私边界修正**：桌面资源授权底座（`ClientResourceRef` / `agent_client_capability_resource_grants`）明确不向 Station 发送本地绝对路径。因此「主聊天路径补 `TurnConfig.WorkspaceRoot`」不能作为桌面主路径的安全解法；已改为 **opaque resource-scoped grant**（commit `d07b46b9c`，merge `1dad9cd65`）：Station 只绑定 actor + authenticated device + `resource_ref` + capability + 目标参数指纹，不存 root/prefix；真实路径 containment 仍由 Rust `resolve_registered_workspace` / realpath 硬边界执行。
- **语义选择（安全收窄）**：opaque 文件 grant 对目标路径做 SHA-256 指纹并精确匹配，shell 仍用完整 argv 指纹；WORKSPACE 与 SESSION 的差异仅在 conversation 绑定（WORKSPACE 跨会话），不把同一 `resource_ref` 放宽为任意文件。这是当前最保守实现；若 owner 要让 WORKSPACE「信任整个文件夹」覆盖该 resource 下所有文件，需要明确把文件指纹省略、以 resource_ref+device+capability 为域（Rust 仍是最终硬边界），并同步调整 UI 文案/测试。UI 第 2 行在该语义与新 Station 真机验证完成前继续隐藏。
- **迁移与测试**：新增 additive `023_agent_tool_grant_resource_ref.sql`（`resource_ref` + actor/resource 索引，Down 可回滚）；021/022/023 的 Up 段已在 one Postgres 同一事务演练成功并 `ROLLBACK`。主 worktree 复跑 `PEERS_AUTH_SECRET=local-test-only-0000 go test -count=1 ./subserver/agent/...` 12 包全 ok；Rust workspace/worker 回归此前为 37 + 63 passed（本次未改 Rust）。
- **真机旅程**：one Station 的 personal assistant 初始未绑定 `filesystem.*`，首次模型回复「没有本地文件工具」。通过既有 `/sub-agent/agent/capability/binding/upsert` API（非手写 SQL）为测试 agent 绑定 `filesystem.read/list/write/edit/glob/search`（MANUAL 策略）后，下一条真实 Ark DM 触发 `local_file_write`；新干预条正确出现（截图 `assets/20261225-p6-native-harness/04-dm-filesystem-approval-once.png`）。点击一次 Allow 后 Station/Rust 执行成功，默认根中的 `p6-permission.txt` 内容与 SHA-256 均核实（截图 `05-dm-filesystem-write-success.png`）。当前在跑的 one Station 镜像仍是旧版本且数据库未应用 021–023，因此本次只证明 ONCE 人工批准与执行；SESSION/WORKSPACE remember 的真机自动放行保持 UNPROVEN，直到通过受管 profile 发布新 Station。
- **受管发布阻塞（2026-12-25）**：已把 `peers-agent` worktree 的 Machine Dev 分支绑定显式更新为 `feat/tool-permission-longterm`，`make station-check` 通过；`make station` 进入 `remote ready closure` 后在 `[0/5] Synchronizing exact Git source` 失败：`shuxian@10.37.246.80: Permission denied (publickey,...)`。未绕过 SSH、未手改数据库、未手工 `docker compose up`。当前实际容器为 `pt-station-c-station-1` / `pt-station-c-postgres-1`，与 `env/peers-touch/one/topology.yml` 中 `pt-station-1` / `peers_touch` 命名也存在差异；需要环境负责人修复 source-sync SSH/授权或明确该本机容器的受管发布路径后，才能部署 021–023 并验证 remember 真机。

### 14.0e 拒绝理由链路与 CAS Agent admit（2026-12-25）

- **拒绝理由修复**：真机暴露的 `answer` 与 recovery 互斥缺口已在 `21710c153` 修复。Station 新增 `agent_tool_calls.denial_reason`（迁移 `024`，启动 `migrateToolCallColumns` 也会幂等加列）；非 clarification 工具仅在 `approved=false` 时接受 trim 后 ≤4000 字节理由，并在同一决策事务持久化。recovery admission 生成拒绝 feedback 时追加明确标注「guidance only; this is not a tool result」的理由；空理由文案保持逐字节不变。TS 新增 `rejectAgentToolWithReason`，空白理由归一为 `undefined`，Rust 允许 recovery 携带 answer 但仍拒绝 approved，Go/Rust canonical hash 顺序不变。
- **验证**：合并后主 worktree 复跑 Go `./subserver/agent/...` 12 包全 ok；desktop `toolRuntime`/`ToolInterventionBlock`/`interventionMapping`/`ToolCallCard` 共 68 tests passed、`tsc --noEmit` 0 error；Rust `tool_decision` 8 tests passed（含理由 hash golden 绑定）；`agent_contract_test.py` 41 tests ok（并把 grantScope 后新增的第五参数纳入正则）。迁移 021–024 已在 one Postgres 同一事务演练 Up 成功并 `ROLLBACK`。
- **后续更新**：拒绝理由与 SESSION remember 已在新 Station 部署后完成真机验证，见 §14.0f；WORKSPACE 仍待粒度决策。
- **CAS**：`agent-intervention` surface 已由脚本完成 Agent admit（非用户验收）；当前 feedback revision、sourceDigest 与 philosophy digest 以 `docs/architecture/engineering/prototypes/README.md` 台账记录为准。全局 `verify` 仍被无关的已删 `dashboard/web` 台账条目阻断；本面的作用域 adapter/style/philosophy 校验通过。
- **新挂载浏览器复核**：在 `packages/prototypes/portal` 3201 端口打开 `?site=desktop&preview=fullscreen&surface=agent-intervention`，确认渲染的是 composite 而非旧 `ToolPermissionScene`；write/edit/shell/blacklist/batch fixture 可切换，第 3 行理由输入无 console error。证据：`assets/20261225-p6-native-harness/prototype-01-write-light.jpg`、`prototype-02-blacklist.jpg`、`prototype-03-batch.jpg`。原型按设计展示完整第 2 行（SESSION/WORKSPACE 选择）；生产 mapper 自 §14.0f 起只展示已验证的 SESSION。已知缺口：薄 prototype scene 目前只渲染 `requests[0]`，未实现批量 Tab；浏览器工具不支持暗/窄视口切换，故明暗/窄宽矩阵仍 UNPROVEN。

### 14.0f 受管部署恢复、拒绝理由与 SESSION 真机闭环（2026-12-25）

- **SSH 部署阻塞恢复**：在 owner 明确授权后停止 Warren outpost SSH gate 守护进程，并将测试公钥从 Warren forced-command 行恢复为普通 `ssh-ed25519` 公钥；原有其他 authorized keys 未删除。随后直连 one 成功，`make station` 完成 source-sync、镜像构建与容器替换，`pt-station-c-station-1` 重启后 healthy。未连接或部署 two。
- **Schema 漂移修复**：首次新 Station 启动后，GORM AutoMigrate 已按历史模型把 `agent_tool_grants.actor_id/device_id/source_request_id/batch_id` 建成 `varchar(64)`，而 `021` SQL 定义为 TEXT；真实 PTID 长度为 97，SESSION grant 写入报 `value too long for type character varying(64)`。修复提交 `72ec075cd`：Go 模型对齐 TEXT，新增 `025_agent_tool_grant_identity_columns.sql`，并在 AutoMigrate 前启动幂等 widening。重新 `make station` 后四个列均为 TEXT，容器 healthy。
- **拒绝理由真机**：在会话 `conv_86b089e8497eff99189aed32` 触发 `local_file_write`（`tool_call_f3e567de3205d4fc32338030`），选择第 3 行并填写“不要写这个文件；请先只读取当前目录列表，然后改用说明方式回答，不要执行写入。”Station 持久化 `status=denied, approved=false, denial_reason=<原文>`；模型随后调用 `local_workspace_list`，人工 Allow ONCE 后模型读取目录并明确停止写入。目标 `p6-reject2.txt` 不存在，截图 `assets/20261225-p6-native-harness/06-reject-reason-input.png`、`07-reject-reason-recovery-list.png`、`08-reject-reason-recovery-done.png`。
- **SESSION remember 真机**：该阶段 mapper 只放出已验证的 SESSION scope（composite 按 `scopeOptions` 过滤，WORKSPACE 按钮暂不渲染；文件夹 WORKSPACE 随后见下条）。同一会话中选择第 2 行后，`tool_call_533cfc4dab744fe062055c93` 成功，`agent_tool_grants` 写入一条 active `SESSION` grant，绑定 `conv_86b089e8497eff99189aed32` 与 opaque `resource_ref=wks-e2a40333...`。第二次以同路径 `p6-session.txt` 写入时无审批卡，`tool_call_cea0428380c7b0c28d002b4c` 直接 succeeded，文件内容更新为 `session-second`，截图 `09-session-remember-option.png`、`10-session-grant-auto-allow.png`。
- **文件夹级 WORKSPACE 真机**：owner 确认采用“整个文件夹”粒度后，`8ea225693` 新增 `workspace_ref`（迁移 `026`），用设备声明中跨 capability 共享的 `permission_grant_id` 作为文件夹身份；WORKSPACE file grant 忽略具体 resource_ref/path/capability，shell 仍保留完整 argv 指纹且 UI 不放出 shell WORKSPACE。真机先批准 `p6-ws-a.txt` 的“此文件夹长期”，随后 `p6-ws-b.txt`（不同文件）以及 `local_workspace_list`、`local_file_read`（不同 capability/resource_ref）均无审批自动成功；在另一个 UI 会话 `conv_5aa38ee8e95027216912f0fa` 创建 `p6-cross.txt` 也自动成功，验证跨会话且 folder grant 的 `conversation_id` 为空。截图 `11-workspace-folder-option.png`、`12-workspace-grant-cross-capability.png`、`13-workspace-grant-cross-conversation.png`。
- **部署后 runtime 冲突恢复**：Station 重启导致旧会话 capability/config tuple 漂移时，`POST /sub-agent/agent/conversation/runtime/rebind` 以当前 version 14 成功清空绑定（version 15），下一条 turn 重新 admission；这是既有受支持恢复路径，不是手工改业务数据。后续再次部署后用同一受支持接口将 version 23 重绑到 24。
- **本轮检查**：`AgentInterventionBar.test.tsx` 6 passed、desktop `interventionMapping` + `ToolInterventionBlock` 20 passed、`toolRuntime.test.ts` 48 passed、desktop `tsc --noEmit` 0 error；Station `domain/intervention`、`infrastructure/persistence` 与 `service` 包测试通过。跨会话 SESSION 负向对照、TRAE CLI、暗/窄宽矩阵继续记为 UNPROVEN。

### 14.0g 审批卡密度收敛（2026-12-25）

- **Owner 反馈**：审批卡抢占整个会话视觉。根因是生产 `ToolCallCard` 内又挂载了一个带大标题、三行高卡片、常驻 hint 与独立 footer 的完整 composite，且 opaque 桌面模式下还渲染了空的 `Workspace root:` 占位；生产宿主未传 `onModeChange/onStop`，模式选择和 Stop 是不可用控件。
- **修复层**：直接收敛共享 composite（原型 adapter 与生产复用同一导出），不是在 Desktop 页面复制一套样式。改为 32px 头部、单行目标摘要、`auto-fit` 三列决策轨；拒绝理由仅在选择第 3 项后以单行输入条展开；未接线的 mode/Stop 仅在宿主提供 handler 时渲染；root 为空时不显示 chip，路径缺失时回退到工具名。
- **验证**：composite `AgentInterventionBar` 6 tests、desktop mapper/block 16 tests、`check:locales` 3551 references 且 en/zh parity、desktop tsc 0 error。Portal 1600px 与 390px 实拍确认高度显著下降；首次在真实小派页测量发现消息列宽 835px 时 Remember 单元格内容溢出 177px，随后缩短行动文案（Allow once / Remember / Reject，会话 / 文件夹）并允许 flex 收缩，复测 `.ptc-iv *` 横向溢出为空。真实小派页（非 Portal 独立全屏）证据：`assets/20261225-p6-native-harness/17-real-peer-page-compact.png`、`18-real-peer-reject.png`；Portal 对照：`14-compact-intervention-default.png`、`15-compact-intervention-reject.png`、`16-compact-intervention-narrow.png`。

### 14.0h 决策竖排（2026-12-26）

- **Owner 反馈**：横排决策轨不像既有 agent harness；若未来有七八个选项，横排也不成立。最终交互改为竖排 radio 列表，与常见审批 harness 的决策菜单一致。
- **布局规则**：`.ptc-iv-choices` 固定为纵向 flex；每个决策整行可点，编号/标题左对齐，Remember 的 scope 分段控件靠右。选项区最大高度 232px（窄屏 260px），超过 6 个选项时在区域内滚动，不把整卡无限撑高；禁止横向排列或横向溢出。当前协议仍只有 3 个主决策 + 最多 2 个 scope，四档权限模式继续归 WorkspaceSelector，不混入决策列表。
- **验证**：真实小派页默认竖排卡实测 `flex-direction=column`、卡片高 250px、`.ptc-iv *` 横向溢出为空（`assets/20261225-p6-native-harness/19-real-peer-vertical.png`）。在真实页面 DOM 中注入到 8 个选项做 CSS 压力验证：列表高 232px、`scrollHeight=301`、内部滚动且无横向溢出（`21-vertical-eight-options-stress.png`；注入节点仅用于布局压力测试，不是产品新增 8 个协议选项）。composite 213 tests、desktop mapper/block 16 tests 通过。

### 14.0i PR #105 合并前审查与 master 同步（2026-12-26）

- 已将 `central/master`（`58410f19f`）合入 `feat/tool-permission-longterm`（merge `bc210e744`），冲突按并集处理：`DesignDirections.tsx` 同时保留 master `content-reel` 与本分支 `tool-permission/agent-intervention`；`packages/locales/metadata.json` 保留 `pluginMarket` namespace；master 的 Browser 核查章节顺延为本文 §15。合并后 PR 相对 master 为 55 ahead / 0 behind。
- 合并后实测：Go `./subserver/agent/...` 18 个包全 ok；desktop messages/composer/runtime 209 tests、`tsc --noEmit` 0 error；composite 224 tests；`check:locales` 通过；Rust `tool_decision` 8 tests；Python agent contract 41 tests；CAS 58 tests。
- 审查结论：安全内核、opaque grant、迁移 additive、旧客户端 ONCE 兼容与已真机 Journey 成立；但**不建议把“整个设计 P0–P7 已完成”作为合并声明**。仍有已知缺口：grant 列表/撤销 RPC 未接线、D1 四档模式与 WorkspaceSelector 同步未接线、P2 CLI 仅纯映射、diff hunk/批量 Tab/越根 Warning UI 未完整接线、TRAE CLI 与明暗/窄宽矩阵未真机、Rust↔Station↔CLI 三进程负测未跑。`prototype-portal` production build 还被 master 既有 Lynx worker `format=iife` 配置阻断；该问题在 9272 modules transformed 后失败，不属于本次冲突解算。
- 合并决策：分支已具备同步与定向回归证据，但是否实际 merge PR #105 到 master 仍需 owner 明确确认；正式 Acceptance 与上述缺口应在 PR 描述中列为 follow-up，不能由 CAS Agent admit 或开发测试替代。

### 14.0j 授权管理、diff 投影与模式接线（2026-12-26）

- **授权列表/撤销**：新增 additive `ListToolGrants` / `RevokeToolGrant` 契约（`agent_config.proto`）与 Station 路由 `/agent/tool/grant/list`、`/revoke`。actor 来自 coreauth，device 来自 `X-Device-ID`；存储层强制 actor+device 隔离，跨 actor/不存在统一 404，撤销幂等。响应只含 scope、capability、短 `resource_label`、时间与状态，不外发 root、prefix、fingerprint 或原始 opaque resource_ref。Rust 增加 `agent_tool_grant_list/revoke` 命令与 HTTP gateway arm；桌面 WorkspaceSelector 新增“记住的授权”弹窗，支持单条/全部撤销。提交 `47916a558`。
- **审批内容投影**：`interventionMapping.ts` 从 `old_string/new_string`、`patch`、write content 等参数生成真实的 snippet diff/preview/charCount/timeout；无法解析时降级为 preview，不伪造行号。`executionOwner` 优先于 source 判定 DM/CLI；删除从模型自报 cwd/root 派生 root 的逻辑，模型参数不再参与越根判定。提交 `640df6a3d`。
- **四档模式最小闭环**：`ExecuteTurnRequest.permission_mode`（field 28，additive）承载 `ASK/ACCEPT_EDITS/TRUSTED_WORKSPACE/PLAN`；Rust 将模式持久化到 `workspace-choices.json`，Tauri/gateway 执行 turn 时以设备持久化值覆盖 renderer 输入，Station 在唯一 admission 点运行内核。空值保持旧客户端行为；未知非空值 fail-closed 到 ASK。DENY、黑名单、越根、audit 与既有 grant 优先；模式放行 reason 使用 `permission_mode_*`，不伪造 grant。delete/remove/rename/move 等 destructive 操作不被 accept_edits/trusted 自动放行。TS 用共享 store 连接 WorkspaceSelector 与审批卡。提交 `cd15fb749`。
- **验证**：Go `./subserver/agent/...` 18 packages ok；desktop 相关 vitest（composer/messages/store/runtimes）1299 tests passed（本轮 selector 修正后 30 focused tests 复跑通过）、`tsc --noEmit` 0 error、`check:locales` 3620 refs/en-zh parity；composite 226 tests；Rust workspace/mode 与 symlink containment tests 41+6+4 passed，`cargo check --features acceptance-playwright` 通过；Python agent contract 45 tests OK。
- **仍未闭环**：上述均为当前源码/单测与编译证据，尚未做真机四档切换、真实 turn 自动放行和授权撤销 E2E；`TRUSTED_WORKSPACE` 的 shell 自动放行仍未接宿主 allowlist 事实（UI 文案已如实改为“命令仍会询问”）；批量 Tab/兄弟调用 UI、CLI 原生 scope/reason 回调与 TRAE 真机仍待下一切片。

### 14.0b 构建门实测（2026-12-24）

- 桌面 `tsc --noEmit`：**0 error**（含新 mapper/block/wiring）。
- `npx vite build --mode development`（跳过仅 production 启用的 authority 插件）：**rc=0，built in ~67s**，新复合件/样式正常进 bundle。
- `npx vite build`（production）：**失败于既有 CAS 台账漂移**——`[peers-ui-surface-authority] UI_SURFACE_SOURCE_MISSING: apps/station/app/subserver/dashboard/web/src/pages/AIPage.tsx`。已核实 `git ls-files apps/station/app/subserver/dashboard/web` = **0**、`central/master` 也无该文件：dashboard/web 前端已整体移除，但 `docs/architecture/engineering/prototypes/README.md` 的 surface ledger 仍保留其 entryChain。这是 #102 合入后 master 上**与本特性无关的全量 production 构建/CI 阻断**。`ui-surface-authority.mjs` 仅提供 verify/inspect/context，`dev-work.mjs` 的 CAS 是逐 surface feedback/review/admit，**无批量 prune**；按项目「不得手改 digest/台账」纪律，未擅自删除这些治理记录。建议另开一个 chore：对已删除的 dashboard/web surfaces 走 CAS retire/admit（或由 dashboard 移除 PR 补台账清理）。在该清理前，本特性的 production `vite build`/`tauri build` 会被同一既有问题阻断；本地原生取证用 `--mode development` dist + `PT_DESKTOP_E2E` 通道。

### 14.1 复现命令（均在 `peers-agent` worktree）

```bash
cd apps/station/app
go test ./subserver/agent/domain/intervention/ ./subserver/agent/infrastructure/persistence/
go build ./...
# Rust 审计内核（缓存已热，约 35s）
cd ../../apps/desktop/src-tauri && cargo test --lib workspace_identity
# 标准原型
VITE_PROTOTYPE_HOST=0.0.0.0 VITE_PROTOTYPE_PORT=3200 pnpm --filter @peers-touch/prototype-portal run dev
# http://10.37.246.80:3200/?site=desktop&preview=fullscreen&surface=tool-permission
```

### 14.2 需要 Owner 的两个决定（不阻塞 P1/P2 成果）

1. 授权后是否允许 `git push --force-with-lease central feat/tool-permission-longterm`（因已按要求 rebase 到 `585faab55`，旧远端 `ef97da6` 需 lease 更新；本地提交：`57552283f/925cea5f0/902c07cfa/23596fa94`）。未获明确授权前不 force push。
2. 提供 profile `one` 的配置/密钥以解除 P6；并确认 P3 默认根路径策略（建议复用 `~/.peers-touch/workspaces/default`，与 `agent_workspace_home` 同根）。

## 15. Browser 全盘能力业界核查（源码级，2026-12-24，纠正「想当然」）

> 目的：不只看权限点，而是核查 LobeHub / OpenCode「browser 能力如何支持到位」的完整栈。以下均为本地仓库实读证据，路径相对各自仓库根；子代理初查中与源码不符的推断已由主代理逐条复核纠正。

### 15.1 结论先行

两家都**没有**把 browser 做成「每个 agent 手工绑定一条 capability」。共同范式是：**浏览器是设备侧能力，「本地执行就绪 / 桌面浏览器 attach 到会话」本身就是授权门槛**；工具在就绪前对模型不可见，就绪后对会话内 agent 在场，显式 deny 仍最高优先，`ask` 按规则弹窗。这与 D4 一致，并把 D4 的「默认供给」进一步精确为 **readiness/attach = 隐式 grant**（§8.1 机制 1 的业界实证）。

### 15.2 LobeHub（`$HOME/some-projects/lobehub`）

- **两套 Web 能力，勿混淆**：
  - `packages/builtin-tool-web-browsing` = 云端 `search` + `crawlSinglePage/crawlMultiPage`（HTTP 抓取/搜索，非真实浏览器），由 `isSearchEnabled` 门控（`packages/mecha/src/toolSet/resolveToolRules.ts:119`）。
  - `packages/builtin-tool-browser`（identifier `lobe-browser`）= 真实浏览器，12 个工具（`src/manifest.ts:12-201`）：`navigate / snapshot / click / fill / press / scroll / setViewport / screenshot / readPage / listTabs / switchTab / closeTab`。
- **双执行后端**（manifest `deviceClients:['cli','desktop']`、`executors:['client','server']`，`manifest.ts:205-206`）：
  - 桌面：`client/executor/index.ts` 经 **Electron IPC** 驱动主进程拥有的应用内浏览器（Electron webview/sidebar），**不是 Playwright**；页面按 `topic:<topicId>` 隔离、tab 键 `topic:<id>:tab:<tabId>`，后台 topic 不抢用户眼前页面（`index.ts:40-52` 注释与实现）。
  - CLI/云/`lh connect`：`packages/device-control/src/agentBrowser.ts` 把每个 API 调用编译成一次 `agent-browser --session <s> --json batch --bail`，命令以 argv 数组经 stdin 传入（不经 shell），模型 ref `e12/@e12/[ref=e12]` 归一为 `@e12`（`agentBrowser.ts:37-110`）。即真实浏览器由外部 `agent-browser`（Playwright 系）进程提供。
- **启用门控（关键）**：`packages/mecha/src/toolSet/resolveToolRules.ts:106`
  `[BrowserManifest.identifier]: runtimeMode === 'local' && request.localExecutionReady`
  —— 本地 runtime 且本地执行就绪即启用，**无 per-agent 手工授权**；与 `LocalSystem` 同一条件（`:81-82,:104`）。
- **动作审批**：工具 manifest 本身不带 risk/needsApproval；由 `agent-runtime/src/core/InterventionChecker.ts` 判定：安全黑名单最先且在 auto-run 下也 `required`（`:70-75`）；无 config 视为 `never`（自动）；字符串策略直接用；规则数组取首条命中；**无规则匹配默认 `required`（安全兜底，`:92-93`）**。即「工具在场」与「单次动作是否干预」是两层。
- **支持到位的机制**：a11y snapshot + 稳定 `ref=e12` 驱动 click/fill；fill 支持 contenteditable/Monaco 且回读校验；`setViewport` 设备模拟；screenshot 以 dataUrl/文件引用回灌并对用户可见；按会话/tab 的状态复用与上限（`MAX_BROWSER_TABS_PER_CONVERSATION`）；桌面侧栏是用户可实时观看/接管的同一页面。

### 15.3 OpenCode（本地为 anomalyco/opencode v2.6.7「Rune」桌面分支，非上游经典 TUI 形态）

- **核心不含浏览器自动化**：`packages/core/src/tool/` 只有 `webfetch.ts`、`websearch.ts`（HTTP 抓取/搜索），`core/src` 全目录无 playwright/puppeteer 引用。真实浏览器在独立包 **`packages/plugin-browser`**（`@opencode/plugin-browser@2.6.7`，「OpenCode's desktop browser plugin」）。
- **架构分工（README 原文）**：「The server owns tools, invocation scope, and permissions; the desktop owns tabs, CDP, captured traffic, evaluations, and capture files. Core only registers the plugin. Neither endpoint imports the other's implementation.」桌面实现位于 `packages/desktop`（`apps/desktop/src/surfaces/browser`、`crates/browser-pane`、`crates/browser-policy`）。
- **工具全集（`plugin-browser/README.md` + `src/tools.ts` + `src/rpc.ts` 的 `Browser.Operations` 为唯一事实源）**：
  - Tabs：`tabs.list/open/focus/close`；导航：`navigate/back/forward/reload/stop/frames`；
  - 观察：`snapshot/find/evaluate/wait/screenshot`；输入：`click/hover/drag/fill/fill_form/select/check/press/scroll/dialog`；
  - 文件：`files.upload/drop/list/get`；诊断：`console`、`network.list/get`；
  - 性能：`trace.start/stop/analyze`、`cpu.start/stop/analyze`；内存：`heap.snapshot/summary/query/object/compare`；审计：`lighthouse`。
  - 每个页面操作都要显式 `tabID`（来自 `tabs.open/list`）；`snapshot` 返回 a11y 树（仅 interactive 标 `interactive:true`）+ 归属于单 tab、文档变更即失效的 refs；内置 `browser` skill（`src/skill.ts`）教模型 tab/ref/wait/调试/恢复流程，**skill 与工具同样在 desktop attach 后才对 agent 可见**。
- **授权模型（最值得抄）**：`src/connection.ts:88-130`
  - 启动时给每个 agent 的规则追加 browser `ACCESS` 的 **deny**（`:95`），无配置 agent 的兜底是 `action:"*",resource:"*",effect:"deny"`（`:100`）——默认隐藏/拒绝；
  - 桌面 `attach`（version 4，attachment 长连，`attached` 是就绪屏障）后写入**会话级 grant 规则**；权限 hook 在 browser 动作上复核 agent/config/session 规则：显式 deny 仍拒绝并给原因，grant 使核心把调用解析为 allow 并把工具+skill 列给该会话所有 agent；`ask` 在 attached 会话不拦截（同 dev），无匹配规则即允许（`:103-129`）。
  - 即：**「用户把桌面浏览器接到这个会话」这个可见动作本身就是授权**，不需要逐 agent 绑定；断连/被新 desktop `replaced`/会话移动/卸载都会使在途调用失败且不自动重放（README RPC 节）。
- **纵深围栏（「支持到位」的另一半，Peers 目前缺）**：
  - `packages/desktop/crates/browser-policy`：URL/`file:`/`view-source:`/`blob:`  scheme 封禁（`has_banned_scheme`）、workspace root 约束、`oc-preview://`/`workspace://` 隔离 scheme、预览响应严格 CSP（`ARTIFACT_CSP/WORKSPACE_PREVIEW_CSP`，sandbox + 禁 object/form/frame）。
  - `plugin-browser/src/egress-policy.ts`：出口地址分级 `public/loopback/private/metadata/reserved`，主机名 pin（公网 65536 / 本地 4096 上限、失败闭合），解析 OS hosts 做 loopback 别名授权；`proxy.ts/tunnel*.ts` 经认证 RPC 中继 TCP/HTTP-CONNECT/WS，网络字节不进全局事件流，页面流量继承 server 网络可达性（含 loopback/LAN，明确不做逐请求过滤）。
  - 文件传输限 5MiB、server-local 路径、图片额外附给模型；所有页面派生数据视为不可信（README 末）。

### 15.4 对 Peers 的增量要求（在 D4 之上，#105 / 后续 P 波次吸收）

Peers 已有：CDP 托管 Chrome、按会话/tab、a11y 风格工具（browser_navigate/snapshot/click/fill/... 见 `packages/agent-tool-contracts/catalog.json`）、右侧实时 Dock、能力 CAS。对照两家，补齐顺序建议：

1. **把 D4 的「隐式默认」改成 OpenCode 式 attach/readiness grant**：桌面 browser worker/host 对某会话 READY（Peers 已有 `browser_host_info` + session 事件）即生成会话级授权与工具投影，免去手工 `agent_capability_bindings`；显式 agent deny / ask 规则仍优先（复用 `DecideIntervention`，不新增旁路）。
2. **强制显式 `tabID` + ref 生命周期**：所有交互工具以 `tabs.open/list` 返回的 tab 为目标；ref 绑定单 tab、文档变更失效、stale ref 报错（Peers 合约已有类似描述，需在执行侧强校验）。
3. **内置 browser skill/playbook**：把「先 snapshot 再动作、ref 过期重取、wait 用条件而非固定 sleep、失败恢复」做成随工具下发的 skill（对齐 OpenCode `skill.ts` / Lobe systemRole），显著降低弱模型多工具链式失败（two 上 Seed 只 navigate 不 snapshot 的问题）。
4. **安全围栏补齐**：URL scheme/域名与 workspace `file://`  confinement、CSP 预览、出口地址分级（防 169.254.169.254 云元数据/内网）、页面数据不可信标记；这些是 browser 能放开默认的前提。
5. **可观测/诊断面（P7 候选）**：network/console 读取、trace/heap/lighthouse 等可作为第二波；不必首期全做，但工具契约与事件通道要预留。
6. **双后端一致性**：桌面 CDP（对标 OpenCode desktop / Lobe Electron）与 CLI/远端 `agent-browser`/MCP（对标 Lobe `lh connect`）共用同一 `Browser.Operations` 契约与 tab/ref 语义，避免两套能力漂移。
