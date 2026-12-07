# 开发流程工具设计决策

> **Status**: active
> **Created**: 2026-09-13 | **Updated**: 2026-10-17
> **Owner**: Platform Team

DWF-D46、DWF-D47 与 DWF-D48 已确认，定义当前目标设计。被其替代的旧决定在
索引和正文中标记为 `superseded`；保留内容仅用于历史追溯，不再约束新实现。master 上
2026-10-07/09 合并的 DWF-D42–D45（stable Plan in-place amendments、Agent 创建 worktree
的 main-session provenance、单次 OWNER 动作单 workspace、machine-ledger schema 按
workspace 隔离）所依附的 PlanMount/OWNER/active-work 准入链由同一硬切退役，统一标记
为 `superseded by DWF-D46`。设计接受不代表代码已经实施或运行验收通过，也不更新机器
旧任务、运行权限或资源状态。

---

## Decision Index

| ID | Decision | Status |
|---|---|---|
| DWF-D01 | Keep the outer stage pipeline and add an EXECUTE state machine | superseded by DWF-D46 |
| DWF-D02 | Make a product Journey the unit of development progress | accepted |
| DWF-D03 | Require functional pass before formal Acceptance execution | accepted |
| DWF-D04 | Share business Journey semantics across Dev and Acceptance runners | accepted |
| DWF-D05 | Use local checkpoint commits for exact-source runtime iteration | superseded by DWF-D47 |
| DWF-D06 | Separate Development records from Acceptance Evidence | accepted |
| DWF-D07 | Stop on the first actionable failure under explicit budgets | accepted |
| DWF-D08 | Keep plans compact and store transient execution state outside Git | accepted |
| DWF-D09 | Reserve `PROVEN` for formal Acceptance interpretation | accepted |
| DWF-D10 | Pilot the original control plane in Chat | accepted |
| DWF-D11 | Publish resource intent to one machine-wide work ledger | superseded by DWF-D46 |
| DWF-D12 | Upgrade `pt-dev-workflow`; do not add another orchestrator Skill | accepted |
| DWF-D13 | Make Plan Package + Task Slice the active-plan source | superseded by DWF-D46 |
| DWF-D14 | Separate source completion from functional and formal proof | accepted |
| DWF-D15 | Make a Task-closing Progress Slice the continuation unit | superseded by DWF-D46 |
| DWF-D16 | Bind tracked declarations to an explicit Plan locator | superseded by DWF-D46 |
| DWF-D17 | Bind the current worktree, not the sibling inventory | accepted |
| DWF-D18 | Bind each workspace to one immutable current Plan generation | superseded by DWF-D38 |
| DWF-D19 | Keep advancing source identity outside tracked Plan content | superseded by DWF-D46 |
| DWF-D20 | Make an authorized Plan Run continuous across Tasks and agent review gates | accepted |
| DWF-D21 | Keep orchestration and runtime verification host-neutral | accepted |
| DWF-D22 | Separate workflow distribution from consuming-worktree runtime state | accepted |
| DWF-D23 | Keep the internal Development Workflow unversioned | accepted |
| DWF-D24 | Reopen frozen source through one Plan-declared invalidation owner | superseded by DWF-D46 |
| DWF-D25 | Keep user Skill overlays machine-local and interaction-only | accepted |
| DWF-D26 | Bind workflow enforcement to one immutable conversation execution root | superseded by DWF-D46 |
| DWF-D27 | Project workflow status through one read-only Workflow Snapshot | superseded by DWF-D46 |
| DWF-D28 | Require independent current-source Completion Review | superseded by DWF-D46 |
| DWF-D29 | Derive agent activity from bounded Action Receipts | superseded by DWF-D46 |
| DWF-D30 | Make documentation claims executable through Workflow Doctor | superseded by DWF-D46 |
| DWF-D31 | Advance completed workspace bindings by explicit Plan generation | superseded by DWF-D38 |
| DWF-D32 | Aggregate module impacts before resource acquisition | superseded by DWF-D46 |
| DWF-D33 | Root workflow authority in one owner binding with assigned child lineage | superseded by DWF-D46 |
| DWF-D34 | Separate live integration install from global-idle cleanup | superseded by DWF-D46 |
| DWF-D35 | Project one canonical TRAE hook into every participating workspace root | superseded by DWF-D46 |
| DWF-D36 | Bootstrap non-destructive integration projection outside the Hook grant cycle | superseded by DWF-D46 |
| DWF-D37 | Make Completion Review a repository-native reviewer handoff | superseded by DWF-D46 |
| DWF-D38 | Separate frozen Plan versions from execution worktree mounts | superseded by DWF-D46 |
| DWF-D39 | Permit only native Desktop runtime and product proof | accepted |
| DWF-D40 | Preserve explicit user no-Plan intent | accepted |
| DWF-D41 | Coordinate Development close with one resumable receipt | superseded by DWF-D46 |
| DWF-D42 | Keep one stable Plan and record in-place amendments | superseded by DWF-D46 |
| DWF-D43 | Persist main-session provenance for Agent-created worktrees | superseded by DWF-D46 |
| DWF-D44 | Select one workspace per mutating OWNER action | superseded by DWF-D46 |
| DWF-D45 | Isolate machine-ledger schema adoption by workspace | superseded by DWF-D46 |
| DWF-D46 | 普通工作、可选任务记录、真实运行保护分别负责 | accepted |
| DWF-D47 | Profile 授权开发运行，本地 commit 属于流程内部检查点 | accepted |
| DWF-D48 | Complex Plans bind a human-readable outcome comparison | accepted |

## DWF-D46：普通工作、可选任务记录、真实运行保护分别负责

**Status**: accepted
**Date**: 2026-10-13

### Context

普通修改、IDE 身份、机器任务总账、计划挂载、运行权限和通用关闭记录连接成
共同准入链。某一环缺失或 schema 不兼容可以阻止没有真实冲突的工作。
只调整 Hook 的拒绝输出不能解除命令、Skill、安装和审查内部的旧依赖。

### Decision

以[规范研发流程](../../../global/workflow.md)为唯一操作正文：

- 产品或工程北极星是流程上游输入。每项工作说明本次贡献；Plan、Task、Gate、
  进度和关闭记录均不能成为北极星替代品。
- 已明确授权的普通修改依据目标、canonical worktree 和范围执行；
  不要求 Hook、OWNER、work.json、PlanMount 或关闭回执。
- worktree 由用户管理和选择。只有用户显式要求创建 worktree 才允许创建；
  Plan、Task、冲突、脏状态、验证和流程恢复都不能提供隐式创建授权。
- 复杂任务按需记录进度，复用 worktree 内已忽略目录、事件和原子快照；
  多任务明确选择，记录错误只影响对应恢复。
- Hook 只注入提示。解释器、身份、配置或事件故障不得阻断普通工具与 Stop；
  安装使用绝对解释器和落盘命令原文自检。
- 实际运行入口保留已评审 Profile、capability、操作权限、目标一致性、
  stable 保护、OS-held lock、进程身份及归属清理；与开发登记解耦。
- 审查与正式证据使用明确范围、当前源码和有效结果；任务记录不授予权限，
  任意 PASS 文件不建立正式证明。
- 实现留在本仓库，复用现有入口和 Skill；不新增外部流程引擎、
  总账或快任务 Make 入口，不更新目标外工作区或全局配置。

### 替代范围

确认 D46 后，在代码迁移和对应文档更新中明确执行以下替代，不自动重写旧记录：

- **完整替代 DWF-D01、D11、D16、D26、D33、D38、D41 中的通用准入机制**：
  必选内层状态机、登记、会话 authority、PlanMount 占用与全工作区关闭守卫。
  D18、D31 已被 D38 取代的工作区单计划机制不重新启用。
- **调整 DWF-D13、D15、D19、D24**：正式方案仍可拆分、冻结和按依赖推进；
  使用为可选，恢复读取当前源码，不再依赖一个机器计划 owner。
- **调整 DWF-D27、D29、D30**：只读状态和可执行文档继续保留；
  取消 OWNER/Action Receipt 的必要输入及缺少可选提示等于整体不健康的判定。
- **调整 DWF-D28、D37**：当前源码独立审查继续保留；
  不强制每次普通工作创建 Session、review capability 和关闭回执。
- **调整 DWF-D32**：共享环境仍统一准备与清理；
  取消全机源码声明及 PlanResourcePlan 作为实际资源操作前提。
- **调整 DWF-D34、D35、D36**：安装继续检查路径和配置；
  取消机器任务锁、OWNER grant 及跨所有参与根自动投影，只处理选定范围。

继续保留产品结果导向、功能先验证、正式证据分离、适量预算、宿主可替换、
工作区明确、用户授权复用、Native Desktop 证明和明确 no-Plan 边界。
本地 checkpoint 与环境操作权限由后续 DWF-D47 统一澄清。

### Rationale

任务进度、实际权限和资源占用是不同事实。分开处理能让记录或提示故障局部降级，
同时把安全检查留在真正执行副作用的入口。

### Alternatives Considered

- 只把 DENY 改为 WARN：命令内部仍有准入链，不能解决问题。
- 全部删除锁，只检查 PID 或端口：存在检查与执行间竞争，不能采用。
- 引入外部流程引擎或另建 Python 引擎：增加依赖与状态系统，不符合自包含目标。
- 为小任务增加专用 Make 入口：复制流程，不能消除旧入口的内部耦合。

### Consequences

所有消费者必须按能力完成迁移，旧模块在无活引用后删除，不能长期并行两套权限路径。
提示层不提供任意 shell 沙箱；同机运行资源保护继续由实际入口持有。
历史机器记录保留。目标外 worktree 的实现版本、报错和状态不作为本次设计输入，
也不在本次切换范围。

验收必须覆盖无 Hook 工作、多 worktree、记录恢复、真实权限与锁、证据新鲜度和
选定范围安装。D46 的 proposed 状态及当前草稿不能支持实施完成声明。

## DWF-D47：Profile 授权开发运行，本地 Commit 属于流程内部检查点

**Status**: accepted
**Date**: 2026-10-15

### Context

内部研发环境是可重复准备的工作资源。已评审 Profile 已经声明拓扑与 capability，
但旧流程仍要求环境创建、部署、reset 和每次本地 commit 再获得聊天或 Plan 授权，
造成重复确认，并把 exact-source 验证所需的 checkpoint 变成人工阻塞点。

### Decision

- 已评审且名称不以 `stable` 结尾的 Profile 直接授权 capability 覆盖的环境选择、
  注册、运行实例创建、部署、重启和精确范围 reset。
- stable 判断采用大小写不敏感的 terminal suffix；stable reset 始终拒绝，stable
  deploy/restart 需要用户明确指令和显式 capability binding。
- 本地 Profile 可通过 `make profile-init` 直接创建，不再使用环境创建授权回执。
- 本地 commit 是 Development Workflow 内部检查点。Agent 可在任何有用的完整边界
  自主提交，以便追踪、合并、回滚或进行 exact-source runtime 验证；每次只暂存本任务
  文件，并完成适合该 checkpoint 的源码与敏感信息检查。
- checkpoint commit 不表示验证、Acceptance、阶段性交付或任务完成。只有所需验证与
  Acceptance 覆盖当前源码后，才能把结果作为阶段性交付展示给用户。
- push、PR、merge、release/publish、历史改写和 worktree 生命周期仍是独立授权动作。
- Profile 驱动的 source sync 更新内部部署传输 ref，不属于协作分支 push 或历史发布；
  协作远端 push 仍是独立授权动作。
- Profile 权限不取消目标、源码身份、tracked-clean remote topology、数据范围和
  OS-held lease 等实际运行守卫。

### Rationale

Profile、Git scope 和真实资源锁已经分别持有环境能力、源码边界和并发安全。重复的
聊天授权与 receipt 不增加这些保证，只会中断持续研发。

### Alternatives Considered

- 每次 deploy、reset、环境创建和 commit 都询问：拒绝，因为与已评审 Profile、
  明确任务范围和持续执行合同重复。
- 删除 capability、stable 与 lease：拒绝，因为它们分别保护操作范围、长期环境和
  真实资源竞争。
- 自动 push 或创建 PR：拒绝，因为它们改变共享交付状态，不是本地研发检查点。

### Consequences

Agent 能独立完成从实现到 exact-source runtime 验证所需的环境准备和 checkpoint，
同时只有验收后的结果才进入用户可见阶段性交付。未知主机、凭据、stable mutation、
协作远端交付及历史操作仍然失败关闭或等待授权。

## DWF-D48：复杂 Plan 绑定人类可读的执行前后效果对比

**Status**: accepted
**Date**: 2026-10-17

### Context

`plan.md`、Task Slice 和 Acceptance Execution 能约束实现与证明，却不能让人直接看清
执行前后的使用体验、产品能力、架构和技术变化。过去的 amendment 文本只解释计划
文件如何变化，不回答“实施后用户和工程究竟得到什么”。独立 companion report 又
没有进入 Plan digest，目标内容可以在执行过程中漂移。

### Decision

- 所有新建的复杂正式 Plan 在当前未发布合同内包含 `outcome-comparison.md`；
  不新增 `schemaVersion`、`v2` 或其它合成版本标签。
- 报告计划区至少覆盖 `user-experience`、`product-capability`、`architecture`、
  `technology`、`quality-operations` 五个维度。没有直接终端用户变化时，必须明确
  记录无直接变化及开发者/运维影响。
- 每个变化项有稳定 criterion ID，并映射到一个或多个 Task；Plan 声明的每个 Gate
  也必须被至少一个 criterion 覆盖。
- 计划区写明执行前事实及其依据、目标态、预期用户效果、架构变化、技术变化、明确
  不变项和风险。其规范化摘要进入 `planVersionDigest`；冻结后修改计划区必须形成新
  Plan Version。
- 实际结果区不进入 Plan digest，允许执行期间按当前源码证据回填。状态只允许
  `PASS | PARTIAL | BLOCKED | UNPROVEN | NOT_APPLICABLE`；`PASS/PARTIAL`
  必须绑定源码身份和证据引用。
- Completion Review 逐项核对实际效果和偏差。最终 Acceptance aggregate 或 completion
  evidence 记录完整报告 SHA-256，使交付结论与人类可读结果快照一致。
- 既有未带比较报告的 Plan 继续只读可验证，不批量伪造比较报告；任何后续正式修订
  仍使用当前合同，并从当时可验证的 baseline 建立报告。

### Rationale

Plan digest 应冻结“预期改变什么”，而不是冻结执行日志；执行结果必须能随着真实证据
更新，又不能反向篡改原目标。一个分区报告同时满足人类评审、Task/Gate 可追踪和
实施后偏差审计，不需要第二套任务状态或外部流程服务。

### Alternatives Considered

- 只在交付消息中写总结：拒绝，因为跨会话不可审计，也无法在实施前确认预期。
- 把整个报告放入 Plan digest：拒绝，因为实际结果回填会无意义地改变冻结 Plan。
- 仅保存机器 JSON：拒绝，因为不能满足产品、用户体验和架构效果的人类评审。
- 仅要求 UX 变化：拒绝，因为基础设施和架构 Plan 仍需解释产品能力、技术与运维影响。

### Consequences

Plan authoring、validator、review prompt 和 Completion Review 都增加同一份 outcome
contract。报告不是实现完成证明；没有 current-source evidence 的项目保持
`UNPROVEN`。计划区变更会使旧 Plan digest 失效，结果区变更只使其先前完成证据失效。

## DWF-D01: EXECUTE Owns A Mandatory Inner State Machine

**Status**: superseded by DWF-D46
**Date**: 2026-09-13

### Context

The outer pipeline groups implementation, verification and evidence without
ordered transition guards.

### Decision

Keep `PRODUCT -> DESIGN -> PLAN -> EXECUTE -> DELIVER`; add the Development
state machine inside `EXECUTE`.

### Rationale

This fixes the missing control boundary without renaming every project stage.

### Alternatives Considered

- Add top-level `DEVELOP` and `VERIFY`: rejected due migration cost and no
  stronger ownership.
- Leave `EXECUTE` informal: rejected because Acceptance can expand too early.

### Consequences

Every active Task/Journey records one machine-owned inner state.

## DWF-D02: Journey Is The Progress Unit

**Status**: accepted
**Date**: 2026-09-13

### Context

Progress was previously inferred from task, file, or test counts without a stable receiver-visible completion boundary.

### Decision

Track product work by named Journey and receiver-visible result. Infrastructure,
refactor and documentation use an equivalent real functional boundary.

### Rationale

File, test and Gate counts measure activity, not a user outcome.

### Alternatives Considered

- Count tasks/tests: rejected as implementation activity.
- Track only formal capability proof: rejected as too expensive for each edit.

### Consequences

Every Task Slice declares one Journey or functional boundary.

## DWF-D03: Functional Pass Precedes Formal Acceptance

**Status**: accepted
**Date**: 2026-09-13

### Context

Formal Acceptance is broad and costly, while implementation needs a fast exact-source feedback loop before product proof is meaningful.

### Decision

Define Acceptance before implementation, but inject or execute broad formal
Acceptance only after exact-source `FUNCTIONAL_PASS`.

### Rationale

Focused checks stay fast while unstable product paths do not generate evidence churn.

### Alternatives Considered

- Acceptance-first implementation: rejected for red-loop diagnosis.
- Defer all tests: rejected; focused source and contract checks remain mandatory.

### Consequences

An exception requires an accepted architecture decision.

## DWF-D04: One Business Journey, Two Execution Policies

**Status**: accepted
**Date**: 2026-09-13

### Context

Development checks and formal Acceptance had separate scenario definitions, allowing the same business behavior to drift between runners.

### Decision

Dev Runner and Acceptance Runner consume one business-owned Journey. Provisioning,
persistence, completeness and publication policy remain runner-specific.

### Rationale

Duplicated smoke and Acceptance scripts drift in action and assertion semantics.

### Alternatives Considered

- Maintain separate Journey definitions per runner: rejected because duplicated behavior and assertions diverge.

### Consequences

Existing Gates that mix behavior with provisioning must separate those concerns.

## DWF-D05: Checkpoint Commits Are Development Infrastructure

**Status**: superseded by DWF-D47
**Date**: 2026-09-13

### Context

Remote runtime iteration requires Git-addressable exact source, while a checkpoint must not imply delivery authority.

### Decision

A plan carries scoped local checkpoint authorization. Push, PR, reset and history
rewrite remain separate capabilities.

### Rationale

Remote runtimes need Git-addressable exact source without treating checkpoint as delivery.

### Alternatives Considered

- Dirty source overlay: rejected as non-reproducible.
- Per-commit prompts: rejected as repeated administration within accepted scope.

### Consequences

Plans must state authorization; no capability is inferred from another.

## DWF-D06: Development State Is Not Acceptance Evidence

**Status**: accepted
**Date**: 2026-09-13

### Context

Machine-local resume records and formal product evidence have different trust, retention, and publication requirements.

### Decision

Development records live under the machine Dev workspace. Evidence Store receives
only formal Acceptance runs.

### Rationale

Resume data and immutable product proof have different retention and trust semantics.

### Alternatives Considered

- Publish every development attempt as Acceptance evidence: rejected because transient or failed iterations are not product proof.

### Consequences

Development records can diagnose but cannot prove product readiness.

## DWF-D07: First Failure And Explicit Budgets

**Status**: accepted
**Date**: 2026-09-13

### Context

Long-running verification matrices continued after an actionable causal failure and obscured the shortest repair path.

### Decision

Every command/Journey has a purpose and timeout. The red loop stops on the first
actionable failure.

### Rationale

One causal failure is more useful than a matrix of downstream failures.

### Alternatives Considered

- Continue every check after failure: rejected because derivative failures add cost without improving diagnosis.

### Consequences

Independent failures may surface after the first failure is fixed.

## DWF-D08: Compact Plan, External Session Ledger

**Status**: accepted
**Date**: 2026-09-13

### Context

Tracked plans accumulated per-attempt logs and narrative state, making current work expensive and ambiguous to recover.

### Decision

Git retains current plan state and durable evidence references; per-attempt logs,
screenshots and events stay under the machine Dev root.

### Rationale

Append-only execution diaries obscure the current dependency frontier.

### Alternatives Considered

- Keep all attempt history in the Plan: rejected because durable intent and transient execution have different lifecycles.

### Consequences

Current snapshots replace prior snapshots. Durable conclusions must be promoted
before session cleanup.

## DWF-D09: `PROVEN` Is A Formal Proof Term

**Status**: accepted
**Date**: 2026-09-13

### Context

Development checks and formal Acceptance reused completion language even when they established different levels of evidence.

### Decision

Development uses `PASS/FAIL/BLOCKED/NOT_RUN` plus verification class. `PROVEN`
is reserved for Acceptance capability interpretation.

### Rationale

A static Gate can pass without proving a Native product Journey.

### Alternatives Considered

- Treat every passing check as proven: rejected because source checks cannot establish a product Journey.

### Consequences

Status renderers always show verification class beside result.

## DWF-D10: Chat Is The Original Control-Plane Pilot

**Status**: accepted
**Date**: 2026-09-13

### Context

The control-plane model needed a representative path spanning UI, native clients, Station, encryption, and multiple actors.

### Decision

Validate Journey and exact-source rules with Direct and three-client Group Chat
before generic rollout.

### Rationale

Chat exercises UI, native, Station, encryption, actor and multi-client boundaries.

### Alternatives Considered

- Generalize before a demanding pilot: rejected because untested abstractions would hide real lifecycle requirements.

### Consequences

Generalization requires measured pilot evidence, not speculative abstractions.

## DWF-D11: Public Resource Declaration Before Development

**Status**: superseded by DWF-D46
**Date**: 2026-09-13

### Context

Concurrent worktrees previously had no pre-mutation machine-wide view of source and runtime intent.

### Decision

After read-only intake and before first write/runtime acquisition, atomically
publish `DevelopmentResourceDeclaration` to `~/.peers-touch/dev/work.json`.

### Rationale

All worktrees need one pre-mutation view of source and runtime intent.

### Alternatives Considered

- Worktree-local or Git-tracked state: rejected as undiscoverable or noisy.
- Infer intent from processes/branches: rejected because observed state is late.

### Consequences

Lock, schema, conflict, heartbeat, expiry, release and digest readback fail closed.
Declarations advertise intent but never grant runtime leases.

## DWF-D12: One Workflow Skill Orchestrator

**Status**: accepted
**Date**: 2026-09-13

### Context

Adding orchestration entrypoints for each workflow refinement would split lifecycle authority and user expectations.

### Decision

Upgrade `pt-dev-workflow` as the sole intake-to-close orchestrator. Delegate
execution, defect, runtime, Acceptance and delivery work to specialist Skills.

### Rationale

A second `pt-dev-loop` would create ambiguous entrypoints and split lifecycle truth.

### Alternatives Considered

- Add a second orchestration Skill: rejected because two intake owners create ambiguous state and recovery behavior.

### Consequences

All specialist Skills reference one Development Workflow state model.

## DWF-D13: Plan Package And Task Slice Are The Active Plan Source

**Status**: superseded by DWF-D46
**Date**: 2026-09-16

### Context

The current single Markdown plan format mixes stable scope/DAG with current
execution state and historical run narratives. Mobile Shell has grown beyond
4,000 lines, and Context Anchor must parse a large document to recover one task.
`active_work.current_step` then duplicates that state as free text.

### Decision

Replace the active single-file plan with a Plan Package:

```text
<date>-<slug>/
├── plan.md
├── tasks/<task-id>.md
└── archive/<historical-input>.md
```

- `plan.md` owns stable goal, scope, architecture traceability, DAG, task index,
  Task lifecycle/current selection, authorization and the sole Acceptance
  Execution contract.
- Each Task Slice owns one independently resumable execution closure and compact
  specification plus durable snapshot; it does not own Task lifecycle status.
- The machine Session journal owns current transition, attempts and first failure;
  `session.json` is its replayable projection.
- `active_work` mirrors `current_task_id`, `current_task_path` and `dev_state`;
  it removes `current_step` and never overrides manifest/Session truth.
- Context Anchor reads only `active_work`, manifest, current Task and Session.
- Manifest and Task bounds are enforced by `planctl`, not reviewer convention.
- A migrated legacy plan moves under `archive/`, is excluded from discovery and
  cannot remain a live status owner.

New plans use Plan Package immediately. Existing inactive/completed plans remain
historical. An active legacy plan hard-cuts under a plan migration lock/journal:
create and validate a prepared package, verify byte-identical archive and live
reference inventory, atomically replace prepared files, then verify one active
plan. Interrupted migration completes or rolls back from the journal before
readers resume.

DWF-D13 bootstraps inside the current active Mobile Shell legacy plan:

1. the plan adds one bounded `DWF-B` workstream and makes it the current closure;
2. W6A returns to its honest partial status while DWF-B owns tooling,
   package-aware Skill implementation, migration and both reviews;
3. no second DWF plan is activated;
4. DWF-B stages and validates the Mobile Plan Package under a migration lock;
5. the final transaction performs the Skill/reference hard cut, verifies and
   journals the reviewed `active_work NONE -> NONE` disposition, marks DWF-B
   done, archives the legacy plan and publishes the Mobile package as `blocked`
   with typed exhaustion and no current Task because the source/runtime proof
   roots recorded by the package remain incomplete.

Migration recovery is serialized by an owner-token lock plus an exclusive
recovery claim. B4 approves one exact PREPARED journal digest; commit preserves
that input as `migration.json.reviewed` and every later phase must derive from
it. The implementation also re-observes the declared `active_work` registry,
verifies actual root/branch/workspace/HEAD identity and the formal Gate
`workspaceDigest` before mutation, and rehashes every applied target before
COMMITTED and backup deletion. The reviewed crosswalk digest and old-path
reference inventory remain mandatory. Public discovery derives the fixed
`workflow/plan-migration` locator from repository/workspace identity, rejects
locator overrides and malformed phases, while migration writers reject a
caller-selected workspace that differs from canonical `repoRoot` before
journal access. Replacement target/prepared/backup paths are globally unique;
each existing-target mutation materializes an after-image carrier, persists one
`pendingOperation` with hash, device/inode and size/mtime/ctime snapshots before
the syscall, then atomically exchanges the carrier and target and verifies the
resulting file objects. Absent targets use atomic no-replace creation, and
legacy removal and rollback use the same journal-before-syscall protocol. The
engine proves both required primitives on the package and journal filesystems
before taking the lock.

Public package reads fence journal/lock digests across the complete
manifest/Task/crosswalk read window, not only at discovery entry. Lock and
recovery-claim liveness binds PID to boot/start identity so PID reuse cannot
impersonate an owner. Stale takeover atomically captures the exact observed
inode before validation. Terminal backup cleanup captures the complete batch,
revalidates all terminal targets/archive and captured versions, writes
`VALIDATED`, and only then deletes captures; a pre-validation mismatch restores
the whole batch. A changed or missing COMMITTED archive fails closed instead of
being reconstructed. Rollback first rehashes every restored target before
`ROLLED_BACK` and uses the same batch cleanup protocol.

The plan being migrated is therefore also the only execution authority for the
migration. At no point are two plans active for the worktree.

### Rationale

This preserves stable reviewable contracts while making resume cost proportional
to the current Task, not project history. It also gives state transitions a
machine owner and removes chat/prose as recovery truth.

### Alternatives Considered

- Keep one Markdown file and periodically truncate it: rejected because current
  state and history remain coupled.
- One file per test or command: rejected because it destroys execution closure.
- Store all task truth in machine files: rejected because durable scope and
  progress would not be reviewable in Git.
- Support old and new live formats indefinitely: rejected as split-brain.

### Consequences

- Tooling must validate package bounds, DAG, current Task and task/session identity.
- `planctl advance` atomically owns Task status/current selection in the manifest.
- Acceptance plan discovery must understand package manifests.
- Context Anchor and workflow Skills must switch atomically to stable task pointers.
- Migration requires updating every live path reference.
- Source-only, runtime-backed and documentation Tasks require different legal
  completion paths and claim vocabulary.
- Historical narrative remains available, but no resume path reads it.
- The first migration is the current Mobile Shell plan in `peers-social`.

### Review / Reversal Trigger

Reject or revise DWF-D13 if the pilot cannot:

- preserve all legacy content without a second active truth;
- resume from at most manifest + current Task + current Session;
- drive current-closure Acceptance without archive reads; or
- deterministically reject invalid packages and transitions.

## DWF-D14: Source Completion Is Not Functional Proof

**Status**: accepted
**Date**: 2026-09-16

### Context

The Mobile pilot splits implementation source from runtime proof. Treating both
as ordinary functional Tasks either makes source work depend on unavailable
physical proof or mislabels unit/static checks as product-functional evidence.
Embedding an automatically allocated Gate run ID after execution also changes
the source digest that the evidence claims to prove.

### Decision

- Every Task declares `completionClass: source | functional |
  acceptance-aggregate`.
- A `source` Task uses `runtimeClass=source-only`, owns no Acceptance Gate, and
  terminates at `SOURCE_READY` after focused source/structural/UX checks. It
  makes no product-functional claim.
- A non-documentation source Task must have exactly one direct downstream
  `functional` proof Task in the same workstream. Documentation source Tasks
  terminate without inventing runtime proof. Source successors depend on
  predecessor source Tasks; proof successors retain predecessor proof
  dependencies.
- A functional runtime Task reaches `FUNCTIONAL_PASS` through the development
  execution policy for its Journey. Formal `ACCEPTANCE_PROOF` remains a
  separate later transition through the Acceptance policy.
- An `acceptance-aggregate` Task owns no new functional claim; it validates the
  proof set and may run formal Acceptance without fabricating
  `FUNCTIONAL_PASS`.
- Development execution may reuse Acceptance provisioning and Journey adapters,
  but writes only machine Dev artifacts and never publishes an Acceptance
  latest pointer or `PROVEN` result.
- A formal single-Gate run may receive one format-valid, previously unused
  preallocated run ID. The immutable evidence URI is written before source
  capture, so a passing run attests the exact reviewed workspace without a
  post-run source edit. Collision fails closed; the runner never substitutes
  another identity.

### Rationale

Source readiness, functional behavior, and formal proof are different facts
with different owners. Modeling them explicitly preserves implementation-first
iteration without weakening exact-source evidence.

### Alternatives Considered

- Mark source tests as `FUNCTIONAL_CHECK`: rejected because they do not execute
  the product Journey.
- Route every source dependency through physical proof: rejected because
  unavailable evidence would block independent source work.
- Update Task evidence with a generated run ID after the Gate: rejected because
  it invalidates the Gate's source digest.

### Consequences

- `SOURCE_READY` is terminal for one source Task Session but not product
  completion.
- Plan Package validation rejects source closures with Gate ownership or no
  same-workstream functional successor.
- The runner must keep development artifacts outside the repository and outside
  the Acceptance latest namespace.

## DWF-D15: A Progress Slice Is The Continuation Unit

**Status**: superseded by DWF-D46
**Date**: 2026-09-17

### Context

Context Anchors currently expose an unstructured `Next action`. Agents can
execute that action successfully while only reading state, obtaining
authorization, changing a profile, or running a diagnostic. The next Anchor
then reports the same completed/total count, so a succession of valid local
actions produces no visible project progress.

### Decision

- Overall progress is completed Task closures divided by total Task closures.
- `planctl status` derives the current Task's exact completion effect:
  `in_progress -> done`, `+1` closure, post-Next completed count and
  percentage, percentage-point delta, and newly unlocked Task IDs.
- The post-Next percentage is recalculated from integer Task counts. Consumers
  cannot add rounded percentages or treat newly unlocked Tasks as completed.
- Context Anchor replaces `Next action` with one `Next Progress Slice` that
  targets that completion effect.
- Goal orchestration may schedule several supporting actions inside the Slice,
  but Dev Workflow continues through them until the Task closes or reaches a
  hard boundary.
- Successful setup, status, authorization, diagnostic, checkpoint, deploy, or
  focused-check actions cannot by themselves end the user-facing continuation.
- A zero-delta handoff is valid only for a source-backed hard boundary after
  the complete ready frontier is exhausted.

### Rationale

This makes every normal continuation predictably increase durable progress
without turning each command into a Task or duplicating the plan DAG in chat.

### Alternatives Considered

- Add arbitrary percentage weights to Tasks: rejected because weights are
  subjective and hide poorly sliced work.
- Treat every command or Session transition as progress: rejected because it
  rewards activity instead of outcomes.
- Keep free-text `Next action` and rely on prompt quality: rejected because no
  machine contract links the action to durable progress.

### Consequences

- Task Slices must remain meaningful and independently closable.
- Long-running Goals are bounded by Task closure, not by one command.
- Context Anchors become smaller while carrying a stronger continuation
  contract.
- A large Task that repeatedly cannot close must be amended or split rather
  than reporting artificial partial percentages.

## DWF-D16: Tracked Declarations Carry An Explicit Plan Locator

**Status**: superseded by DWF-D46
**Date**: 2026-09-17

### Context

The machine work ledger identifies `workItemId` and Journey but does not identify
the Plan Package that owns progress. `workItemId` is not a Plan or Task key and
may intentionally differ from both. Consumers therefore cannot join a live
Development Run to `planctl status` without guessing from repository contents.

### Decision

Every post-rollout declaration stores `planPath`, `planId`, and `taskId`. The
three fields are either all non-null for tracked work or all null for explicitly
untracked work. During rollout, legacy records may omit the tuple and remain
readable without bulk rewrite. `planPath` is repository-relative and
containment-checked. On publication or update, tracked declarations must match
the package identity, binding, and single current Task.

Task handoff, commit, merge, rebase, or other source-identity change requires
one declaration update. Heartbeat extends liveness only; it does not change the
Plan locator or source identity.

### Rationale

An explicit foreign key is the only deterministic join. Inferring a Plan from
`workItemId`, active-work prose, branch, directory names, or a repository scan
creates ambiguous progress and can attach one task to another plan.

### Alternatives Considered

- Infer Plan from `workItemId`: rejected because work item and Task IDs are
  independent identities.
- Scan for the only active Plan: rejected because repositories may contain
  multiple packages and historical legacy plans.
- Read `active_work` directly in Peers Dev: rejected because the dashboard
  consumes the machine declaration contract and must not gain another mutable
  workflow authority.

### Consequences

- Existing ledger records remain byte-compatible until their worktree adopts
  the new writer; new readers project missing fields as a null locator.
- Tracked workflow commands publish and refresh all three fields atomically.
- Peers Dev can resolve progress through the canonical Plan Package parser and
  expose typed unavailable/mismatch states without filesystem-path leakage.

## DWF-D17: Bind The Current Worktree, Not The Sibling Inventory

**Status**: accepted
**Date**: 2026-09-17

### Context

The execution binding included a digest of every path returned by
`git worktree list`. Adding, removing or pruning an unrelated sibling worktree
therefore invalidated every active task in the repository even when the bound
root, branch, workspace and HEAD were unchanged. The digest also made one
worktree's progress depend on machine topology owned by other tasks.

### Decision

- Immutable execution identity consists of the explicitly selected canonical
  root, current working directory, branch, `workspaceId`, initial HEAD and
  expected HEAD.
- The sibling worktree inventory is operational topology, not identity. It is
  neither emitted nor compared by the verifier, Plan Package, new migration
  journals, `active_work`, Goal, or Context Anchor.
- A pre-DWF-D17 migration may retain the old field only inside its immutable
  reviewed snapshot. Recovery normalizes that reviewed input and removes the
  field from the live journal on its next write.
- Root, branch, workspace or expected-HEAD drift remains fail-closed with
  `WORKTREE_IDENTITY_MISMATCH`.
- Adding, removing or pruning an unrelated sibling worktree does not require a
  binding migration or user authorization for the current task.
- The old digest field is removed as a hard cut; readers and writers do not
  maintain a compatibility alias.

### Rationale

An identity field must describe the selected execution object. Repository-wide
worktree membership describes mutable shared topology and cannot establish
whether the current worktree changed. Canonical root plus `workspaceId` already
distinguishes sibling worktrees, while branch and HEAD fence source state.

### Alternatives Considered

- Automatically refresh the digest after sibling churn: rejected because it
  preserves the false invariant and still interrupts unrelated work.
- Keep the digest as optional persisted telemetry: rejected because persisted
  topology invites callers to treat it as authority again.
- Ignore only known temporary paths: rejected because path allowlists encode
  environment accidents rather than the ownership model.

### Consequences

- Existing Plan Package and `active_work` records must remove the obsolete
  field when they adopt this contract. The `active_work` rewrite preserves
  current-worktree identity and appends an auditable schema-migration record.
- Worktree add/remove authorization remains required for the operation itself;
  it no longer mutates another task's identity.
- Regression coverage must prove that unrelated sibling worktree churn leaves
  capture and verification output unchanged.

## DWF-D18: Bind Each Workspace To One Immutable Current Plan Generation

**Status**: superseded by DWF-D38
**Date**: 2026-09-18

### Context

Independent Agent and Chat worktrees synchronize into the same PR branch. That
branch can therefore contain multiple active Plan Packages with different
workspace owners. Branch-wide discovery treated repository contents as
execution ownership and returned `MULTIPLE_ACTIVE_EXECUTION_PLANS`, or attached
a synchronized foreign Plan to the current worktree.

### Decision

- A repository and PR may contain any number of active Plan Packages.
- Each workspace has exactly one machine-local current Plan generation
  identified by
  `workspaceId + generation + planId + repository-relative planPath`.
- The binding lives at
  `~/.peers-touch/dev/workspaces/<workspaceId>/workflow/plan-binding.json`.
  Generation 1 is created explicitly and is idempotent for the same tuple.
  A different tuple cannot replace an unfinished generation.
- Starting another Plan in the same workspace follows DWF-D31's explicit,
  completed-and-quiescent generation advance. There is no unbind operation.
- Local Plan discovery resolves the binding directly. It never scans by branch,
  active status, latest timestamp, directory order, or PR contents.
- Plan manifest, tracked declaration, `active_work`, Session and Context Anchor
  must match the immutable binding. They are projections or consumers, not
  alternative binding owners.
- A Plan-bound workspace cannot publish untracked work.
- CI has no machine workspace binding and must receive an explicit Plan path.
  Missing input returns `EXECUTION_PLAN_INPUT_REQUIRED`.

### Rationale

PR synchronization is source transport, not execution ownership. A
workspace-keyed immutable foreign key keeps parallel worktrees independent
while allowing all of their commits and Plan files to coexist in one branch.
Separating the binding from mutable Plan and declaration state prevents either
artifact from silently switching the workspace owner.

### Alternatives Considered

- Filter a branch scan by `Workspace ID`: rejected because the Plan file would
  still define its own selector and two files could claim the same workspace.
- Use the newest live declaration: rejected because declarations expire and are
  mutable intent, not durable ownership.
- Read `active_work` as the runtime binding: rejected because it is a
  repository/cloud projection and can be synchronized from another worktree.
- Overwrite or delete the binding after Plan completion: rejected because it
  destroys resume history; DWF-D31 retains immutable generation records.

### Consequences

- Existing active worktrees require one explicit initial `plan-bind`.
- Synchronizing a foreign Plan into a branch has no effect on local execution.
- Deleting or corrupting the bound Plan fails closed; no other Plan is selected.
- Tests must cover same-branch multi-Plan isolation, idempotent same binding,
  unfinished-generation replacement denial, missing binding, missing bound
  Plan, and explicit CI input. DWF-D31 adds advance tests.

## DWF-D19: Keep Advancing Source Identity Outside Tracked Plan Content

**Status**: superseded by DWF-D46
**Date**: 2026-09-18

### Context

`Plan Package.binding.expectedHead` made every authorized checkpoint commit
immediately invalidate the tracked Plan that produced it. Updating that field
inside `plan.md` made the worktree dirty again, so exact-source deployment could
never converge on a clean commit without another self-referential Plan edit.

### Decision

- `Plan Package.binding` contains only immutable `branch`, `workspaceId`, and
  `initialHead`.
- Git owns the current physical HEAD.
- `DevelopmentResourceDeclaration.sourceHead` owns the source identity
  authorized for the current mutation slice.
- `DevelopmentSession.source.commit` owns the clean checkpoint used by a
  runtime or formal proof.
- `active_work.expected_head` remains the durable resume projection and is
  refreshed only after an authorized commit, merge, or rebase.
- Plan validation compares immutable Plan identity to the workspace binding;
  declaration and Session validation compare their source identity directly to
  Git. No component writes an advancing HEAD back into tracked Plan content.
- The old Plan `expectedHead` field and Markdown metadata are rejected and
  removed as a hard cut. No compatibility alias or fallback remains.

### Rationale

Stable intent and advancing source identity have different lifecycles. Keeping
the mutable commit outside the tracked Plan removes the clean-checkpoint
self-reference while preserving fail-closed resume, mutation, and runtime
identity checks at their actual owners.

### Alternatives Considered

- Persist advancing HEAD in tracked Plan content: rejected because every checkpoint would immediately dirty and invalidate its own source.

### Consequences

- Existing live Plan Packages remove `expectedHead` before using the new parser.
- `planctl status` no longer projects an advancing HEAD.
- Dev declarations and Sessions must continue to reject any mismatch with the
  actual worktree HEAD.
- Context Anchor reports expected/verified HEAD from the workspace-owned
  active-work record plus the worktree verifier, not from `plan.md`.

## DWF-D20: Plan Run Is The User-Facing Continuation Boundary

**Status**: accepted
**Date**: 2026-09-19

### Context

DWF-D15 made one Task-closing Progress Slice larger than an individual command,
but `continue` still returned control after each Task. Review prompts were also
handed to the user when repository Skills and accepted sources could decide
them, turning a large accepted Plan into many short interactions. Agents also
re-requested checkpoint, deploy, reset, merge, or similar permission solely
because the operation category was sensitive, even when the user or accepted
Plan had already granted the exact operation.

### Decision

- One explicit `continue`, `resume`, `execute the plan`, or equivalent request
  authorizes one Plan Run over the current Plan's accepted scope and
  authorization envelope.
- Dev Workflow repeatedly schedules one Task-bounded Goal Slice, executes it,
  runs agent review and remediation, closes or parks the Task, activates a
  dependency-ready successor and continues.
- Goal Slice remains a single-Task recoverable scheduler unit. It is not the
  user interaction boundary.
- Context Anchor may report at meaningful boundaries, but it does not request
  confirmation or pause an authorized Plan Run.
- An exact authorization granted by the user or recorded as allowed in the
  accepted Plan remains valid for the full Plan Run. Task/Goal transitions,
  retries, context compaction, and host changes do not consume it.
- A sensitive operation category never overrides an existing exact grant.
  `OPERATION_AUTHORIZATION_REQUIRED` is legal only when the action is denied or
  outside every explicit grant. After admission, a permission question is legal
  only when the attempted operation returns an actual external permission,
  credential, or scope failure.
- Plan existence and public declarations do not imply authorization; only
  explicit user grants and the Plan's explicit authorization fields do.
- Human escalation is limited to denied or missing authority, destructive or
  irreversible operations, unresolved product/architecture/security/privacy/
  compatibility/rollout choices, unavailable external resources or
  fixed-point exhaustion.

### Rationale

A Plan Run preserves user intent across bounded Task slices while retaining owner-controlled checkpoints and stop conditions.

### Alternatives Considered

- Pause for confirmation after every Task or review: rejected because it repeats already granted authority without improving safety.

### Consequences

- `pt-dev-workflow` owns the Plan Run loop and successor activation.
- `pt-goal-orchestrator` schedules one Task at a time.
- Ordinary review findings, failed checks, mechanical Plan repairs, Task
  handoff and non-destructive retries remain internal Run work.
- Dev Workflow and Guardian must reject repeat-confirmation behavior for an
  already-authorized operation and preserve the evidence source of the grant.
- Durable Plan, Task, Session, declaration and workspace active-work state
  remain the recovery inputs across context windows.

## DWF-D21: Host Tools Are Replaceable Transport Adapters

**Status**: accepted
**Date**: 2026-09-19

### Context

The Development Workflow named a TRAE-specific scheduler and debugger path as
mandatory. That made project progress depend on one IDE host even though the
repository already owns stronger Make, Session, Journey, WebDriver, Appium and
Acceptance contracts.

### Decision

- `pt-goal-orchestrator` is the single host-neutral scheduler.
- `pt-dev-runtime-handoff` owns runtime launch, product interaction policy,
  deterministic Journey interpretation, Session result commit and cleanup.
- Repository-native drivers are preferred and determine proof strength.
- TRAE, Cursor, Codex and future hosts are optional narrow adapters selected
  only after scheduling and Guardian admission.
- An adapter cannot mutate Plan, Task, Session, active-work state, evidence,
  authorization, scheduling or Journey assertions.
- Missing optional worker capability degrades to safe serial/hybrid execution.
  Missing required UI capability parks only its dependent Task when no
  repository-native driver exists.
- A failed host side effect receives one idempotent cleanup attempt and then a
  bounded quarantine; it cannot recursively retry cleanup or block unrelated
  ready Tasks.
- Deterministic functional PASS and the matching Session transition are
  committed through one owner-controlled result slice.

### Rationale

Host-neutral owners preserve workflow semantics across IDEs while narrow adapters keep optional automation replaceable.

### Alternatives Considered

- Make one IDE scheduler authoritative: rejected because repository workflows must remain portable and independently verifiable.

### Consequences

- The old `pt-trae-goal-orchestrator` source is deleted after references move.
- Host adapters stay intentionally narrow and capability-discovered.
- Rollout is worktree-scoped semantic integration followed by source and host
  projection audit, never raw cross-worktree patching.

## DWF-D22: Workflow Distribution Is Not Runtime-State Ownership

**Status**: accepted
**Date**: 2026-09-19

### Context

`peers-dev-workflow` is the development and distribution source for workflow
scripts and Skills. Treating that repository, or a shared
`project_memory.md ## active_work` table, as the mutable progress owner would
make independent worktrees overwrite one another.

### Decision

- `peers-dev-workflow` owns canonical source, tests, rollout control and release
  metadata only.
- Every consuming worktree executes the distributed implementation in its own
  canonical root and derives its own `workspaceId`.
- Each workspace exclusively writes
  `~/.peers-touch/dev/workspaces/<workspaceId>/workflow/active-work.json`.
- The record is revisioned, CAS-protected, digest-protected and derived only
  from Plan binding, Plan/Task, declaration, Session and Git owners.
- Project memory, Context Anchor and Peers Dev are read-only aggregators. No
  normal runtime path writes a shared cross-workspace progress table.
- Legacy Markdown is readable only by the bounded Plan migration flow and has
  no compatibility writer.

### Rationale

Canonical source can be shared, but mutable execution state must remain isolated by consuming workspace identity.

### Alternatives Considered

- Store all worktree progress in one shared project record: rejected because concurrent worktrees would overwrite each other.

### Consequences

- Concurrent Goals in different worktrees never write the same active-work
  file.
- Corruption in one workspace record is reported for that workspace and does
  not hide healthy workspaces.
- Rollout tests must prove the same distributed code derives disjoint paths in
  at least two consuming roots.

## DWF-D23: The Internal Development Workflow Is Unversioned

**Status**: accepted
**Date**: 2026-09-19

### Context

Development Workflow docs claimed `v1.3/v1.4`, Plan Packages claimed
`schemaVersion: 2`, and rollout receipts claimed `schemaVersion: 3`. These
numbers described unrelated file revisions but appeared to be competing
versions of one unstable internal workflow.

### Decision

- The internal Development Workflow has no project-stage or release version.
- Git history and accepted `DWF-D*` decisions identify the current state.
- Plan Package, Task Slice, Acceptance Execution and rollout receipt contracts
  use `kind` plus one strict current shape and contain no version field.
- Existing machine Session, ledger, registry and active-work format guards may
  remain while they participate in live digest/replay chains. They are
  integrity details, not workflow versions, and must not be surfaced as one.
- External protocol, framework, package and formal Acceptance evidence versions
  retain their own independently governed semantics.

### Rationale

A single current internal contract avoids compatibility machinery for development-only formats that are deployed atomically.

### Alternatives Considered

- Version every internal workflow artifact independently: rejected because unrelated version numbers imply unsupported compatibility promises.

### Consequences

- Workflow documents no longer publish `vN` metadata.
- New workflow contracts cannot introduce `version`, `schemaVersion`,
  `_v2`, `_v3`, `next-gen` or equivalent labels.
- A future incompatible workflow change replaces the current internal shape
  atomically instead of adding a parallel workflow version.

## DWF-D24: Reopen Frozen Source Through One Plan-Declared Invalidation Owner

**Status**: superseded by DWF-D46
**Date**: 2026-09-21

### Context

A functional Task can expose a source defect after its source-owning predecessor
has completed. Reopening by hand would make the Plan manifest, immutable
evidence, Session, declaration, and workspace projection disagree. The generic
blocked/reactivate transition cannot select a completed predecessor or
invalidate a transitive functional closure.

### Decision

- A Plan that supports source reopening declares one closed
  `Source Invalidation Policy` block with one `sourceOwnerTaskId` and one or
  more `rootTaskIds`.
- `planctl invalidate-source` accepts only the current failed Task and its first
  failure reference. It derives the source owner and complete transitive
  invalidation closure from the Plan policy.
- The caller must quiesce and release the failed Session, runtime resources,
  leases, and declaration through their existing owners before invalidation.
- The command atomically returns every Task in the affected closure to
  `pending`, makes the completed source owner the sole `in_progress` Task, and
  clears package exhaustion.
- Before Plan replacement, the command creates one immutable machine-local
  proof containing the prior manifest digest and every invalidated durable
  evidence reference. Evidence files are never rewritten or relabeled.
- Plans without the policy fail closed. Callers cannot supply a source owner,
  invalidation root, or affected Task list.

### Rationale

The Plan remains the single source of dependency and invalidation scope, while
runtime cleanup and evidence stores retain their existing owners. The
transition is explicit and recoverable without introducing a second Plan
implementation or allowing arbitrary lifecycle rewrites.

### Alternatives Considered

- Reopen completed Tasks manually: rejected because Plan, Session, declaration, and evidence owners would diverge.

### Consequences

- Source-owning Tasks may be replayed only after all failed runtime ownership is
  quiescent.
- A reopened source owner must produce a new checkpoint and all source-bound
  runtime activation required by its Task.
- Old evidence remains immutable history but cannot satisfy the reopened
  closure.

## DWF-D25: User Skill Overlays Are Machine-Local Interaction Policy

**Status**: accepted
**Date**: 2026-09-21

### Context

`pt-ew` embedded one contributor's English-learning policy in a canonical
project Skill. Every consumer therefore received translation, correction, and
English-response behavior even when they did not want it. Adding user files to
the canonical Skill projection would create the opposite problem: machine
preferences would become repository content or host-specific state.

### Decision

- `pt-ew` is a shared Overlay host that always delegates project routing to
  `pt-god-view`.
- Optional user behavior is installed into a machine-local registry under
  `~/.peers-touch/dev/skill-overlays/`.
- Installation validates a closed unversioned manifest, rejects symlinks,
  copies the source into a digest-addressed immutable store, and atomically
  updates the registry.
- The registry is the only enable/disable source. Runtime resolution verifies
  the installed digest and returns enabled overlays in deterministic priority
  and name order.
- Overlays may transform interaction wording, language, response structure, or
  coaching only. They cannot alter task intent, Plan scope, authorization,
  owner selection, execution, verification, Acceptance, or stop conditions.
- Canonical `make skills` remains limited to repository-owned
  `tooling/skills/<group>/pt-*` and supported host hooks; user overlays never enter
  `.trae/skills`, `.cursor/skills`, or `.agents/skills`.
- Overlay resources are treated as data. The host reads the resolved
  `SKILL.md` and never executes scripts or hooks shipped by an overlay.

### Rationale

This keeps shared methodology deterministic while allowing opt-in personal
work habits. A content-addressed installed copy prevents later edits or
symlink retargeting in the source directory from changing active behavior
without an explicit replacement operation.

### Alternatives Considered

- Keep English behavior in canonical `pt-ew`: rejected because personal policy
  becomes mandatory for every user.
- Copy local overlays into the canonical or host Skill tree: rejected because
  it mixes ownership and makes project rollout machine-dependent.
- Resolve the mutable source directory on every turn: rejected because runtime
  behavior could change after installation without registry mutation.

### Consequences

- `pt-ew` has passthrough behavior when no overlay is enabled.
- Local overlay installation has its own control command and lifecycle.
- Existing English behavior moves entirely to the external `english` Overlay;
  no canonical compatibility copy remains.
- Malformed registry entries or modified installed copies fail closed instead
  of silently disabling user policy.

## DWF-D26: Bind Workflow Enforcement To The Conversation

**Status**: superseded by DWF-D46
**Date**: 2026-09-23

### Context

The first IDE guard derived the active worktree from every hook payload's
`cwd`. That value describes the current operation and can legitimately point
at a sibling worktree during read-only investigation. Reusing it as authority
let one chat silently change write identity. Regex command classification also
allowed shell composition to escape the intended admission boundary, and
`SessionStart` was treated as mandatory even though Cursor Cloud does not
provide it.

### Decision

- One stable host conversation ID maps to one machine-local, create-once
  `executionRoot` binding.
- `SessionStart` and prompt hooks only prewarm. The first blockable
  `PreToolUse` atomically creates or reads back the binding.
- The installed project integration is the preferred root hint. Tool paths and
  command working directories are separate `subjectRoot` inputs and never
  rebind the conversation.
- Cross-worktree reads are allowed. Every cross-worktree write is denied before
  workflow state inspection.
- Shell commands are parsed into a Tool Intent AST. Multiline, substitution,
  unknown operators, and parse failures fail closed; regular expressions do
  not decide command authority.
- The Kernel validates declaration, immutable Plan binding, active-work,
  Development Session, Git identity and declared source scope without changing
  those owners.
- A host without a stable conversation ID or blockable pre-tool hook is
  explicitly `OBSERVE_ONLY`.
- Stop renders a machine-owned Context Anchor receipt. Active Plans continue;
  terminal or blocked conversations receive a create-once release receipt only
  after the exact rendered Anchor is observable in the response/transcript.
- TRAE, Cursor and Codex adapters only normalize payloads and render native
  responses. Cursor project hooks set `failClosed: true`.

### Rationale

Conversation-bound execution authority prevents command working directories from silently changing the active worktree or workflow owner.

### Alternatives Considered

- Rebind from each tool call cwd: rejected because legitimate cross-worktree reads could change mutation authority.

### Consequences

- Conversation binding is not a worktree lease and does not serialize other
  agents or worktrees.
- The old `workflow-guard.mjs` and cwd-derived authority path are deleted with
  no compatibility wrapper.
- Machine-local conversation records contain the hashed host conversation key,
  never the raw conversation ID.
- Core owner commands remain the final state-transition authority; the Kernel
  is an earlier admission and handoff-completeness boundary.

**Supersession**: DWF-D33 replaces this decision's identity, lifecycle,
review-selection, and rollout contracts. DWF-D26 remains registered only
because immutable completed Plan Packages reference its original safety
boundary.

## DWF-D27: Project Workflow Status Through One Snapshot

**Status**: superseded by DWF-D46
**Date**: 2026-09-26

### Context

CLI, UI, and handoff paths independently joined workflow state and could report contradictory progress or freshness.

### Decision

One read-only Workflow Snapshot joins Plan, Task, Session, declaration,
active-work, Git, runtime, review, and Action Receipt owner state. CLI, Context
Anchor, Workflow Doctor, and Peers Dev consume that projection instead of
reimplementing joins.

### Rationale

Independent status joins produced contradictory progress and allowed logs or
prose to stand in for owner state.

### Alternatives Considered

- Keep one state join per consumer: rejected because projection rules and failure semantics would continue to drift.

### Consequences

The Snapshot never repairs or advances state. Progress remains Task closure
progress from the Plan; activity and freshness remain diagnostic projections.

## DWF-D28: Completion Requires Independent Current-Source Review

**Status**: superseded by DWF-D46
**Date**: 2026-09-26

### Context

Passing implementation checks did not independently verify that the current source satisfied every declared obligation and deletion.

### Decision

Every Task completion and final Plan completion requires a create-once
Completion Review receipt with `PASS`, bound to current source and obligation
digests. Dev Workflow must delegate the immutable request to an independent
reviewer. The machine owner proves request-scoped delegation and assessment
provenance; it does not claim to prove cognitive independence.

### Rationale

Successful implementation checks prove what was exercised, not that all
required work, deletions, and claim boundaries were included.

### Alternatives Considered

- Let the implementation context self-approve completion: rejected because it cannot provide independent coverage judgment.

### Consequences

Missing, failed, undelegated, or stale receipts reject lifecycle completion.
Source or obligation drift reopens the affected closure through the existing
source-invalidation owner.

## DWF-D29: Derive Agent Activity From Bounded Action Receipts

**Status**: superseded by DWF-D46
**Date**: 2026-09-26

### Context

Process presence and chat narration could not distinguish productive execution from waiting, repetition, or drift.

### Decision

The Workflow Kernel emits redacted, bounded Action Receipts. The Workflow
Snapshot reduces those receipts into working, waiting, blocked, stalled,
looping, drift, and complete projections.

### Rationale

Process lists and chat prose cannot reliably distinguish useful progress from
repetition or inactivity.

### Alternatives Considered

- Infer activity from processes or prose: rejected because neither is bounded, structured, or owner-authenticated.

### Consequences

Receipts never contain raw prompts, unrestricted tool arguments, or secrets.
Activity is diagnostic and cannot advance Plan, Task, Session, or Acceptance
state.

## DWF-D30: Make Workflow Documentation Executable

**Status**: superseded by DWF-D46
**Date**: 2026-09-26

### Context

Human workflow documentation described operational guarantees that could drift from repository-enforced behavior.

### Decision

`docs/global/workflow.md` is the concise human operating guide. Every public
operational promise maps to a `workflow-doctor` check or is explicitly marked
as a non-machine policy.

### Rationale

A guide that describes absent hooks or unenforced gates creates false trust.

### Alternatives Considered

- Rely on manual documentation review: rejected because absent enforcement can still appear trustworthy.

### Consequences

Documentation drift fails the Peers Dev product Gate. Architecture documents
retain design detail and do not duplicate the operating manual.

## DWF-D31: Advance Completed Workspace Bindings By Plan Generation

**Status**: superseded by DWF-D38
**Date**: 2026-09-26

### Context

DWF-D18 correctly removed branch-wide Plan discovery, but its permanent
workspace-to-Plan restriction made a long-lived canonical owner worktree
single-use. That rule encouraged an Agent to create a new worktree merely to
start the next owner Plan, contradicting the explicit worktree authorization
boundary.

### Decision

- A workspace binding is immutable for the lifetime of one active Plan
  generation.
- `plan-bind` creates generation 1 and remains idempotent only for the same
  `planId + planPath`.
- A different Plan never replaces an active, blocked, prepared, or otherwise
  unfinished generation.
- An explicit owner command may advance `N -> N+1` only when the current Plan is
  `completed`, no live Development declaration or active-work projection
  remains, and the workspace holds no runtime lease.
- Every generation is retained as an immutable machine-local record; the
  current pointer changes atomically with generation compare-and-swap.
- A new worktree is created only for user-selected isolation or concurrency.
  An Agent must not create one to bypass a binding or lifecycle failure.

### Rationale

Plan ownership must remain fail-closed during execution without turning a
stable owner worktree into disposable infrastructure.

### Alternatives Considered

- Keep one permanent Plan per workspace: rejected because canonical owner
  worktrees necessarily execute sequential maintenance Plans.
- Delete or overwrite `plan-binding.json`: rejected because it destroys
  lineage and permits silent reassignment.
- Auto-select the next repository Plan: rejected because source contents are
  not execution ownership.

### Consequences

- Existing bindings are generation 1 on read and migrate only during an
  explicit successful advance.
- Callers must provide the expected current generation.
- Old generation declarations and Sessions remain historical records and
  cannot authorize mutation after the current pointer advances.
- Binding generation and quiescence checks are covered by focused concurrency,
  migration, tamper, and resource-release tests.

## DWF-D32: Aggregate Module Impacts Before Resource Acquisition

**Status**: superseded by DWF-D46
**Date**: 2026-09-30

### Context

Domain Skills can identify their own affected components and proof
invalidation, but they cannot see the complete Plan dependency graph, machine
capacity, or resource demand from other modules. Letting each module directly
select deployment targets, accounts, services, clients, devices, Fixtures, or
automation sessions creates duplicated provisioning and cross-module
deadlocks.

### Decision

- Each affected module emits one closed `ModuleImpact` containing change kinds,
  module dependencies, focused checks, logical target selectors, Journeys,
  Gates, proof invalidation, and optional logical resource requirements.
- `pt-dev-workflow` is the sole Plan-level aggregator. It resolves target
  dependencies, execution waves, requirement deduplication, and peak concurrent
  capacity into one `PlanResourcePlan`.
- Concrete resource selection uses owner-supplied inventory and
  source/artifact/runtime/health identity to choose
  `REUSE | RESTART | BUILD | PROVISION`.
- Mandatory demand is solved across each complete execution wave with
  deterministic rematching. When total capacity cannot satisfy every target,
  constrained targets are considered before flexible targets.
- The idempotency key is
  `planId + lifecycleScope + requirementId + compatibilityKey`.
- Resource claims for one target are published to the existing machine work
  ledger all-or-none and in canonical order. A capacity conflict parks only
  that target and its dependents; independent targets remain runnable.
- Resource-plan persistence uses the existing workspace lifecycle lock and an
  explicit non-authorizing `RESERVING -> COMMITTED` transition so receipt and
  declaration updates are recoverable after interruption. The reserving receipt
  keeps prior and proposed planner claims until commit, preventing provenance
  loss during replacement.
- Physical lease admission checks the matching committed resource-plan fence
  for planner-owned claims. Claims that predate planning retain explicit base
  provenance and are never removed or silently adopted by a later plan. A
  shared `resource.plan:<workItemId>` declaration marker makes a missing
  receipt fail closed.
- The resource-plan receipt carries a monotonic fencing token. Runtime Owner
  results must match its source identity, allocation digest, owner, resource
  identity, exact idempotency requirement keys, and expected digests.
- Local Dev and Acceptance Suite Runtime remain the physical lifecycle owners.
  The plan does not start, log in, reset, clean, or quarantine resources.
- Business Gates are attach-only and consume the prepared runtime manifest.

### Rationale

The workflow needs one cross-module view to avoid duplicate allocation and
unnecessary deployment, while domain-specific impact knowledge and physical
resource lifecycle must remain with their existing owners.

### Alternatives Considered

- Let every module Skill provision its own resources: rejected because it
  creates parallel orchestration and cannot compute aggregate capacity.
- Use one global execution lock: rejected because unrelated targets and Plans
  would block each other.
- Let each business Gate build and provision: rejected because repeated Gates
  duplicate setup and cannot safely reuse Suite resources.
- Treat declarations as physical leases: rejected because intent, process
  possession, health, and cleanup have different owners.

### Consequences

- Module Skills no longer emit concrete deployment targets.
- Resource planning extends the existing `dev-work` owner and machine ledger;
  no second workflow Skill or scheduler is introduced.
- Fine-grained declaration conflicts and Runtime Owner leases replace a global
  lock. The acquisition contract forbids hold-and-wait.
- Quarantined resources remain unavailable until their physical owner records a
  valid replacement or recovery; the workflow cannot clear quarantine.
- Planner tests must cover multi-module closure, account/service reuse,
  parallel capacity shortage, all-or-none target claims, fencing, quarantine
  replacement, and cross-Plan conflicts.

## DWF-D33: Root Workflow Authority In One Owner Binding With Assigned Child Lineage

**Status**: superseded by DWF-D46
**Date**: 2026-10-01

### Context

TRAE exposes a stable visible-chat `chat_session_id` and may expose a different
`session_id` for reviewer, retry, or subtask execution. The existing generic
adapter treated `conversation_id`, `conversationId`, `session_id`, and
`sessionId` as interchangeable owner keys. Every internal execution could
therefore create another peer owner binding for the same worktree.

The binding store considered every record without a release receipt active.
Completion Review first tried a recent Action Receipt and then fell back to a
global `candidates.length === 1` check. In the reproduced high-chat workspace,
twenty old records remained active by that definition even though most latest
RUNNING receipts had expired. The review path was blocked by persistence
history rather than a live ownership conflict.

### Decision

- A visible development chat owns exactly one immutable OWNER binding. TRAE
  derives it only from `chat_session_id`; `session_id` never creates owner
  authority. Cursor and Codex use only their documented host-specific fields.
- Internal WORKER and REVIEWER sessions require a create-once assignment from
  an existing OWNER or child. The assignment records role, root and parent
  binding digests, Development Session identity, operation identity, and a
  bounded lease.
- Child claim binds a hashed execution-session identity to one assignment.
  Child liveness comes only from assignment/lease/terminal receipts. OWNER
  liveness has no generic TTL.
- One pure `BindingProjection` joins host identity, owner or child binding,
  role, lineage, release state, execution root, and per-event subject/tool/
  target roots. Hook context, status, readiness, handoff, Stop, Action Receipt,
  and worker result consume that projection.
- Completion Review originally selected the exact OWNER or assigned REVIEWER
  from the current owner-command Action Receipt. DWF-D37 supersedes this path
  with a repository-native reviewer capability and no binding fallback.
- `CROSS_WORKTREE_WRITE_DENIED` remains unchanged: all lineage members inherit
  the OWNER execution root, may read sibling roots, and cannot write them.
- TRAE multi-root hook projection was originally limited to one workspace
  bootstrap. DWF-D35 supersedes this projection detail without changing the
  single OWNER binding or canonical Kernel authority defined here.
- Rollout originally combined projection with a hard cut. DWF-D34 and DWF-D36
  supersede that command boundary: ordinary projection is non-destructive and
  ungranted, while explicit `skills-hard-cut` alone proves global idle and deletes
  `~/.peers-touch/dev/conversations/` and every
  `~/.peers-touch/dev/workspaces/*/workflow/actions/` directory.
  Plan/Session/Review/Acceptance stores remain. No legacy schema reader,
  importer, alias, fallback, or dual-write is allowed.

### Rationale

The visible chat is the authorization boundary; internal execution sessions are
bounded delegates. Persisting this distinction prevents stale review activity
from becoming owner authority and makes completion identity exact instead of
heuristic.

### Alternatives Considered

- Treat every host `session_id` as an owner: rejected because retries,
  reviewers, and subtasks create false peer owners.
- Keep worktree-wide enumeration but add TTL: rejected because OWNER
  authorization must not silently expire and history is not identity.
- Accept old and new schemas during migration: rejected because it preserves
  ambiguous ownership and leaves two active truth models.
- Add adapter routes around Completion Review only: rejected because status,
  handoff, Stop, and worker attribution would remain inconsistent.

### Consequences

- Internal worker launchers must issue and terminalize assignments. DWF-D37
  owns Completion Review handoff separately.
- A child without a valid assignment cannot claim independent worker or
  reviewer authority.
- Machine-local conversation and Action Receipt history is intentionally
  discarded at rollout; closed Plan/Session/evidence owners remain unchanged.
- Multi-root hook projection is a separately declared cross-root rollout
  operation and is not performed implicitly by source implementation.
- Tests must cover one owner plus child roles, nested parent linkage, expired
  and terminal child behavior, compaction/task switching, subject-root
  projection, Completion Review independence from stale children, and
  wrong-binding status/final claims.

## DWF-D34: Separate Live Integration Install From Global-Idle Cleanup

**Status**: superseded by DWF-D46
**Date**: 2026-10-04

### Context

The DWF-D33 rollout installer combined two operations with different safety
boundaries:

- projecting current Skills, plugins, and host hooks into one selected
  worktree; and
- deleting machine-wide legacy conversation and Action Receipt stores.

Because the second operation is destructive and machine-wide, the combined
command required every worktree declaration, child assignment, Action Receipt,
and Action Store lock to be idle. A live but unrelated worktree therefore
blocked a source-local integration update. This can prevent the update needed
to emit the exact OWNER Action Receipt required to close another workflow.

### Decision

- `make skills IDE=<host>` is a non-destructive projection operation. DWF-D36
  supersedes its original OWNER grant requirement; the machine ledger lock and
  strict projection validation remain. It does not require unrelated worktrees
  to be idle and never deletes workflow stores.
- `make skills-hard-cut IDE=<host>` is the sole owner of legacy conversation
  and Action Receipt store deletion. It requires an exact current OWNER
  `skills-hard-cut` grant and global-idle proof before deleting anything.
- `make skills-gc IDE=<host>` is the sole owner of retired project integration
  cleanup. It requires an exact current OWNER `skills-gc` grant and
  global-idle proof.
- Each command has a distinct OWNER_CONTROL operation label. Destructive
  cleanup grants are create-once, exact-workspace, exact-root, and single-use.
  One cleanup command cannot consume another command's grant.
- Short machine-lock serialization remains because host projections and the
  machine receipt are shared mutation surfaces. Lock possession is not
  workflow-idle proof and cannot reject unrelated live declarations.

### Rationale

Authorization answers who may perform one control action. Global-idle proof
answers whether a machine-wide destructive cleanup is safe. Keeping those
checks separate preserves precise authority without turning unrelated
worktrees into a global upgrade lock.

### Alternatives Considered

- Remove all installer grants: rejected for destructive cleanup. DWF-D36 later
  removes only the self-referential grant from non-destructive projection.
- Keep the combined command and shorten declaration leases: rejected because
  unrelated liveness would still control source-local upgrades.
- Let ordinary install opportunistically purge when the machine appears idle:
  rejected because one command would retain two safety contracts and race with
  newly admitted work.

### Consequences

- Ordinary integration updates can proceed while independent worktrees are
  active.
- Legacy stores and retired projections persist until their explicit cleanup
  commands run during a globally idle window.
- Tests and audit output must distinguish projection success from hard-cut or
  GC completion; installation success no longer claims machine cleanup.

## DWF-D35: Project One Canonical TRAE Hook Into Every Participating Workspace Root

**Status**: superseded by DWF-D46
**Date**: 2026-10-04

### Context

TRAE can open any folder from a multi-root workspace as an independent window.
Limiting the managed Hook to the descriptor's first root leaves another source
root unable to create its OWNER binding or exact `skills` grant. The installer
then requires a grant that the current window can never emit, so the projection
needed to repair the workflow is permanently self-blocked.

The descriptor's folder order is not authority, and multiple transport entries
do not imply multiple workflow owners. Every entry dispatches to the same
worktree-local plugin and host-neutral Kernel, which resolves the execution
root from explicit event evidence before creating one immutable OWNER binding.

### Decision

- TRAE projects an equivalent canonical managed Hook into the selected source
  root, the descriptor bootstrap root, and every descriptor root that already
  participates in TRAE through a real `.trae` directory.
- The installer does not create `.trae` in otherwise untouched descriptor
  roots. This bounds cross-root mutation while ensuring the current source
  window and existing TRAE roots can authorize and enforce their own work.
- All projected entries call the selected source root's same canonical plugin,
  carry the same workspace descriptor, preserve unrelated Hook entries, and
  remain transport only. They do not own binding, Plan, Session, or action
  state.
- Audit derives the same projection-root set, requires one exact managed entry
  per event in each participating root, rejects managed entries outside that
  set, and probes the selected source root directly.
- Descriptor order, Hook file location, current editor, and Hook `cwd` never
  select authority. The Kernel still requires an explicit declared task root
  or a unique target-root resolution and otherwise returns
  `WORKTREE_SELECTION_REQUIRED`.

### Rationale

A Hook is an event ingress, not an owner. Replicating the same fail-closed
ingress at every participating root removes the bootstrap dependency without
duplicating workflow truth or weakening exact root selection.

### Alternatives Considered

- Keep one descriptor-first bootstrap: rejected because independently opened
  roots cannot trigger it and cannot bootstrap their required grant.
- Create `.trae` in every descriptor root: rejected because it expands
  cross-root mutation into folders that have not opted into TRAE projection.
- Hand-write a receipt or bypass the grant for repair: rejected because it
  would forge workflow authority and hide the broken bootstrap contract.

### Consequences

- A source root can repair or refresh its integration without IDE reload or
  dependence on another workspace window.
- Existing TRAE roots receive equivalent canonical Hook updates; untouched
  roots remain untouched until they participate.
- Tests must prove source/bootstrap/existing-root projection, untouched-root
  preservation, folder-order neutrality, exact audit behavior, and direct
  source-root callback proof.

## DWF-D36: Bootstrap Non-Destructive Integration Projection Outside The Hook Grant Cycle

**Status**: superseded by DWF-D46
**Date**: 2026-10-04

### Context

After DWF-D35 projected a canonical Hook into the current source root, the
already-running TRAE window did not dynamically load the new project Hook.
`make skills` still required an exact grant emitted only by `PreToolUse`, but
that event could not reach the integration until `make skills` had installed
the Hook and a new host session loaded it. The installer therefore depended on
its own output and remained impossible to execute without Reload, a new
session, or forged host identity.

`skills` is non-destructive: it validates and projects repository-owned Skills,
plugins, and merged project Hooks, preserves unrelated entries, and writes one
installation lifecycle receipt. It never deletes workflow state. The two
cleanup commands have materially different risk because they delete
machine-local stores or retired projections.

### Decision

- `make skills IDE=<host>` does not require or consume a Workflow Action Grant.
  It remains serialized by the machine ledger lock and fails closed on invalid
  source, workspace descriptor, host root, symlink boundary, Hook merge, or
  callback proof.
- `skills` remains an `OWNER_CONTROL` label when observed through an active
  Hook so activity and root-write enforcement stay visible. The Kernel and
  Action Store do not issue a grant for that label.
- `make skills-hard-cut` and `make skills-gc` remain the only grant-bearing
  integration controls. Both require exact create-once OWNER grants and
  global-idle proof before deletion.
- Installation lifecycle receipts are evidence of projection outcome, not
  authorization receipts. They may never substitute for cleanup grants.

### Rationale

A control cannot require authorization exclusively from the transport that
the control installs. Removing that circular dependency from the bounded,
non-destructive operation makes fresh installation and repair possible while
retaining strict authority on every destructive path.

### Alternatives Considered

- Reload or open a new TRAE session after writing the Hook: rejected because
  host restart is not a repository workflow primitive and can interrupt an
  active Development Run.
- Derive `chat_session_id` from `ICUBE_CODEMAIN_SESSION`: rejected because it
  violates the host identity contract and would manufacture OWNER authority.
- Keep a special bootstrap grant file: rejected because it creates a second
  authorization truth and still needs an independent issuer.

### Consequences

- A clean worktree can run `make skills` before any Hook or OWNER binding
  exists, and an active window can repair stale projection without Reload.
- The ordinary projection command cannot authorize hard cut or GC.
- Tests must prove ungranted projection success, no `skills` grant issuance,
  exact grants for both cleanup labels, invalid-path fail closed behavior, and
  truthful installation receipts.

## DWF-D37: Make Completion Review A Repository-Native Reviewer Handoff

**Status**: superseded by DWF-D46
**Date**: 2026-10-04

### Context

Completion Review preparation and submission required exact live
`completion-review-prepare` and `completion-review-submit` Action Receipts.
Those receipts are emitted only by an already-loaded IDE Hook. A source repair
could install the canonical Hook without reload under DWF-D36, but the current
host session still could not prepare its required review. The completion Gate
therefore depended on host transport that the repository does not control and
could deadlock a valid Plan Run after all source and functional proof passed.

Completion Review needs independently delegated judgment and immutable
current-source input. It does not need IDE write authorization:
preparation only reads canonical Plan, Session, Git, and evidence state and
writes an owner-private machine record; submission only consumes that bounded
handoff and writes an immutable receipt.

### Decision

- Completion Review is a repository-native owner. `prepare` derives
  implementation context digests from the successful Development Session and
  inherited Task review records, not from a host binding.
- `prepare` writes one immutable request and one owner-private, review-scoped
  capability. The request stores only the capability digest. The handoff
  returns the capability path for delivery to one independent reviewer.
- `submit` requires that capability plus the owner-only assessment. It verifies
  exact review and capability digests, derives delegation provenance
  internally, and records an HMAC proof over the immutable request and
  assessment. Callers cannot supply or override delegation provenance.
- Request, capability, and receipt are create-once closed-shape records in the
  `completion-reviews-v3` namespace. Earlier namespaces are inert history and
  are never read, imported, migrated, or dual-written.
- Current source, obligation, candidate Plan, evidence, mandatory finding,
  derived-verdict, and immutable-receipt checks remain unchanged. Independent
  reviewer launch remains an orchestration obligation because a repository
  capability cannot prove cognitive or process independence.
- DWF-D33 continues to govern IDE Hook authorization, OWNER/WORKER lineage,
  cross-worktree writes, Action Receipts, status, handoff, and compaction. This
  decision supersedes only its Completion Review binding and assignment path.

### Rationale

Independent review is a quality boundary, while host bindings are a tool
authorization boundary. Binding the former to the latter made repository
progress depend on whether an IDE dynamically reloaded integration files.
A narrow cryptographic handoff keeps delegation provenance non-overridable and
request-bound without making any host the Completion Review authority. It
proves delegated assessment provenance, not reviewer independence.

### Alternatives Considered

- Require IDE reload or a new host session: rejected because host lifecycle is
  not a repository workflow primitive and breaks continuous Plan Runs.
- Let an OWNER binding submit review directly: rejected because it weakens the
  independent-review boundary.
- Keep Action Receipt binding as an optional fallback: rejected because it
  leaves two review identity authorities and preserves host-dependent behavior.
- Accept a caller-provided reviewer digest: rejected because arbitrary strings
  do not prove possession of a request-scoped handoff.

### Consequences

- Completion Review works identically from TRAE, Cursor, Codex, CI, or a plain
  shell after repository state is valid.
- Reviewer launch remains agent-led; the owner passes only the bounded
  capability path and immutable request to the independent reviewer.
- Tests must prove operation without Hook receipts, wrong/missing capability
  rejection, caller identity rejection, immutable concurrent submission,
  inherited Plan contexts, source drift, and inert legacy namespaces.

## DWF-D38: Separate Frozen Plan Versions From Execution Worktree Mounts

**Status**: superseded by DWF-D46
**Date**: 2026-10-04
**Supersedes**: DWF-D18, DWF-D31

### Context

DWF-D18 and DWF-D31 stored execution ownership as a permanent
workspace-to-Plan generation binding. That joined two different lifecycles:
the reviewed project design and one worktree selected to execute it. Long Plans
could not move from an authoring worktree to an execution worktree, while a
completed Plan required generation-specific replacement machinery before the
same worktree could accept later work.

### Decision

- A `PlanVersion` is immutable reviewed source in Git. It contains product,
  architecture, scope, Task DAG, authorization, and Acceptance contracts, but
  no execution worktree identity.
- The machine Project Ledger owns `PlanMount`. Mounting explicitly binds one
  frozen `planId + planVersionDigest` to one `workspaceId`.
- A worktree has at most one live mount. It remains occupied for the complete
  Plan Run and becomes reusable only after Plan completion, cancellation, or an
  explicit owner-authorized unmount.
- Starting a run copies the frozen PlanVersion and its mount into one immutable
  `ExecutionPlanSnapshot`. Its `executionBinding` contains `mountId`,
  `workspaceId`, branch, and initial source HEAD.
- Agents may execute a mounted snapshot but may not amend the PlanVersion,
  switch its worktree, unmount it, or manufacture another binding. Those are
  explicit owner actions.
- Plan authoring and execution may occur in different worktrees. Branch scans,
  directory order, active-work, Sessions, and expiring declarations never
  infer or replace a mount.
- Existing workspace Plan binding and generation-advance owners are deleted in
  the hard cut. There is no dual reader, migration fallback, or alias.

### Rationale

The Plan is durable intent; the mount is resource allocation; the snapshot is
the exact execution input. Separating them preserves long-running ownership
without making Plan content depend on the worktree that happened to author it.

### Alternatives Considered

- Keep permanent workspace generations: rejected because it makes worktrees
  disposable or requires binding mutation after every Plan.
- Put the worktree back into Plan source: rejected because execution placement
  is machine state and changes independently of reviewed design.
- Infer the mount from a declaration or Session: rejected because both are
  attempt-scoped and may expire or be replaced.

### Consequences

- `plan-bind`, `plan-binding`, and `plan-binding-advance` are replaced by
  explicit mount/status/unmount operations.
- Mount is the only long-lived worktree occupancy authority. Runtime lease and
  atomic lock remain separate resource classes with shorter lifecycles.
- Tests must cover authoring/execution worktree separation, one-live-mount
  exclusion, immutable snapshots, explicit unmount, and crash-safe ledger
  updates.

## DWF-D39: Permit Only Native Desktop Runtime And Product Proof

**Status**: accepted
**Date**: 2026-10-04

### Context

Desktop browser mode and Chromium-based Gates exercised a different process,
transport, storage, focus, window, input, and lifecycle topology from the
shipped Tauri application. They could pass while native users still failed,
and maintaining both paths expanded every product matrix without establishing
the required native behavior.

### Decision

- `runtimeClass` has no `browser` member. Desktop Tasks use
  `native-desktop`; source-only and non-Desktop service Tasks retain their
  existing classes.
- Desktop functional checks and Acceptance proofs launch a native Tauri
  application through an approved native runtime cell and use real window,
  input, screenshot, and receiver-visible evidence.
- `make desktop-web`, devctl web mode, browser-only Desktop provisioners,
  environments, Gates, feature clients, and product matrix variants are
  deleted. Browser evidence cannot satisfy or supplement Desktop closure.
- Peers Dev browser Gates are removed under LDCP-D19.
- Tauri's internal WebView remains the native renderer. Opening a system
  browser for OAuth and operating an independently owned Web product are not
  Desktop browser mode and remain supported.
- Historical evidence and completed Plans may describe removed browser runs,
  but no current schema, registry, command, or proof path may execute them.

### Rationale

One supported Desktop topology aligns development, proof, and the user-facing
application. Native evidence covers the behaviors that browser execution
cannot represent.

### Alternatives Considered

- Keep browser mode for faster debugging: rejected because it repeatedly
  became substitute product proof and retained a second runtime contract.
- Keep browser Gates as optional diagnostics: rejected because registry
  presence preserves dependencies and matrix obligations.
- Rename browser mode to WebView mode: rejected because an external Chromium
  process is not the embedded native WebView lifecycle.

### Consequences

- Browser-only failures no longer block Desktop delivery.
- Native runtime capacity and permissions become explicit prerequisites for
  Desktop product proof.
- Browser compatibility code is removed rather than hidden behind flags or
  deprecated aliases.

## DWF-D40: Preserve Explicit User No-Plan Intent

**Status**: accepted
**Date**: 2026-10-05

### Context

The workflow treated every non-trivial mutation as a path toward a persisted
Plan Version. An Agent could therefore create a Plan package to satisfy its own
orchestration and delivery checks even after the user intended an immediate
standalone task. That substituted internal process preference for user intent
and introduced PlanMount, Task, Session, active-work, and proof obligations the
user had not requested.

Standalone PR admission already distinguishes an absent mount from malformed or
incomplete tracked work. Intake and stage routing need the same distinction.

### Decision

- An explicit user instruction such as `no plan`, `不要 plan`, or equivalent
  binds the current request to standalone execution.
- God View and Dev Workflow preserve that policy before task-size or stage
  classification. They may not dispatch Plan modeling or Plan persistence for
  that request.
- `pt-plan-and-document` rejects Plan persistence when the request carries
  explicit no-Plan intent.
- Standalone work may publish an untracked Development declaration and perform
  implementation, focused verification, review, commit, push, and standalone
  PR delivery without Plan, Task, Session, active-work, or Context Anchor
  state.
- Missing product or architecture decisions remain a real execution boundary.
  The Agent reports that boundary instead of manufacturing a Plan.
- An existing live PlanMount remains authoritative tracked work and cannot be
  silently downgraded to standalone. Resolving that conflict requires an
  explicit owner action.

### Rationale

A Plan is an accepted execution artifact, not a mandatory receipt generated to
make tooling pass. Respecting explicit no-Plan intent keeps immediate work
proportional while retaining declaration, source ownership, verification,
review, and cleanup controls.

### Alternatives Considered

- Always create a minimal placeholder Plan: rejected because it fabricates
  acceptance and lifecycle obligations and directly contradicts user intent.
- Treat only small changes as standalone: rejected because size does not
  override an explicit interaction boundary.
- Skip every workflow control in standalone mode: rejected because resource
  declaration, source safety, testing, review, and honest evidence remain
  necessary.

### Consequences

- Stage routing has two legal execution paths: tracked Plan execution and
  explicit standalone no-Plan execution.
- Plan-backed commands remain fail-closed for malformed or incomplete mounts.
- Tests use isolated generated fixtures instead of a live repository execution
  Plan.

## DWF-D41: Coordinate Development Close With One Resumable Receipt

**Status**: superseded by DWF-D46
**Date**: 2026-10-05

### Context

Plan completion, Session termination, active-work removal, declaration release,
PlanMount release, runtime cleanup, and environment registration have separate
owners. The workflow exposed those owner commands independently but had no
cross-owner close transaction. An interruption could therefore leave a
terminal or stale owner blocking the next task, and deleting the worktree made
root-derived mount recovery impossible.

The prior Completion Auditor also required released declarations before every
readiness claim, creating a loop: review had to pass before close, while review
required close to have already happened.

### Decision

- `dev-close` is the sole normal close coordinator. Existing stores remain the
  state owners; the coordinator invokes them under the workspace lifecycle
  fence.
- It writes one machine-local, revisioned `DevelopmentCloseReceipt` under the
  selected workspace/work-item after every completed stage.
- Close order is runtime leases, Session archive, active-work, declaration,
  PlanMount, then optional environment unregister.
- `completed`, `cancelled`, and `owner-abandon` are distinct close reasons.
  Normal reasons require matching terminal semantics. `owner-abandon` requires
  explicit Owner intent and may archive a non-terminal Session without
  changing its state to success.
- Normal completion retains the reusable environment registration. Explicit
  worktree removal uses `environmentPolicy=unregister` after every live
  workflow/resource owner is gone.
- `planctl cancel` is the exact-owner Execution Run cancellation command.
  PlanMount release requires the exact `mountedBy`.
- A deleted worktree can release only the exact
  `workspaceId + mountId + mountedBy` mount. Repository scans and branch names
  are not recovery selectors.
- New declaration and PlanMount admission reject unfinished close receipts.
  Dev Workflow resumes the internal close instead of asking the user to run
  owner commands manually.
- Completion audit separates `implementation-ready`, `delivery-ready`, and
  `close-ready`. Only `close-ready` requires the exact closed receipt.

### Rationale

The workflow needs one application transaction without moving source-of-truth
ownership into another monolith. A resumable receipt records cross-owner
progress and makes retries deterministic while each owner preserves its own
validation and atomic write.

Readiness stages have different resource expectations. Delivery review occurs
before resource release; close readiness occurs after. Separating the claims
removes the review/release cycle without weakening final cleanup proof.

### Alternatives Considered

- Keep documenting a manual command sequence: rejected because interruption
  and owner mismatch remain untracked.
- Make declaration release cascade-delete every owner: rejected because the
  declaration does not own Session, active-work, PlanMount, leases, or
  environment registration.
- Auto-unregister every completed workspace: rejected because registrations
  and slots are reusable machine resources and worktree removal is a separate
  Owner decision.

### Consequences

- `DevelopmentCloseReceipt=CLOSED` is the only lifecycle evidence for a
  `close-ready` claim.
- A blocked receipt names the exact remaining owner and can be retried
  idempotently.
- Low-level release commands remain available to their owners and recovery
  tooling, but normal workflow closure does not call them independently.
- Tests cover interruption, exact owner checks, standalone/tracked modes,
  cancellation, and deleted-worktree mount recovery.

---

## Master-Era Decisions Retired By The 2026-10-15 Hard Cut

The following sections preserve DWF-D42 through DWF-D45 exactly as merged on
master (2026-10-07/09). Their PlanMount / OWNER-binding / active-work /
machine-ledger machinery is retired together by DWF-D46 and DWF-D47. The bodies
are retained verbatim for historical traceability; they no longer constrain
new implementation.

## DWF-D42: Keep One Stable Plan And Record In-Place Amendments

**Status**: superseded by DWF-D46 (2026-10-15 hard cut; see DWF-D46)
**Date**: 2026-10-07
**Supersedes**: the frozen-version and remount requirements of DWF-D38

### Context

Execution regularly discovers mechanical omissions after a Plan starts:
missing write paths, stale command paths, incomplete dependency edges, or
required Gates that were not listed. The frozen `PlanVersion` model treated
each correction as a new user-visible version and forced cancellation,
unmount, remount, and reauthorization even when the accepted outcome did not
change. Mobile Shell demonstrated this failure directly: sequential versions
represented one Plan whose only differences were execution metadata repairs.

The version number did not protect the product goal. It exposed an internal
snapshot identity as project intent and made the user approve routine
bookkeeping that the Agent could validate deterministically.

### Decision

- A Plan has one stable `planId` for its lifetime. It declares a machine-readable
  `northStar` containing the objective and stable, source-backed success
  criteria.
- Plan authoring produces a candidate with `northStarApproval=null`. It cannot
  mount or execute until `planctl approve-north-star` records an explicit user
  decision bound to the canonical `planId + northStar` digest.
- `criterionCoverage` maps each success criterion to exact Task, closure, and
  Gate IDs. It is mutable execution detail and does not participate in the
  North Star digest.
- Scope, Task decomposition/order, dependencies, paths, commands, and
  Acceptance Gate mappings are mutable execution details.
- Every accepted edit appends one `PlanAmendment` with actor, time, reason,
  human-readable changes, affected Task/Gate IDs, approval class, and the
  before/after content digests.
- `planctl amend` is the only amendment owner. It validates the complete
  candidate package, verifies append-only history, writes the audit entry, then
  advances the Execution Run to a new immutable internal snapshot using CAS.
- `PlanMount` binds stable `planId + planPath` to one workspace. Amendments do
  not cancel, unmount, remount, or create another run.
- A changed/new Task and its transitive dependents are reset to `pending`.
  Unchanged Task states remain intact. The updated DAG and Acceptance contract
  are fully revalidated before execution may resume.
- An Agent may authorize an amendment when `northStar` is unchanged and the
  operation authorization envelope is not expanded.
- Changing any accepted `northStar` content makes its prior approval stale.
  Mount/execution returns `NORTH_STAR_APPROVAL_REQUIRED` until the user
  explicitly approves the new digest. Publishing that change also requires an
  owner-approved amendment with the same decision reference; otherwise it
  returns `OWNER_DECISION_REQUIRED`.
- Changing Task/Gate mappings or `criterionCoverage` while the North Star
  digest is unchanged preserves approval. Expanding operation authority remains
  `OPERATION_AUTHORIZATION_REQUIRED`.
- Content and snapshot digests are internal integrity/CAS identities. They are
  observable diagnostics, never Plan versions and never user approval
  boundaries.
- Local execution status remains machine-owned. A completed run may publish one
  immutable repository `completions/<planDigest>.json` attestation. CI validates
  an explicit Plan and this digest-bound completion record without reading or
  reconstructing machine-local PlanMount state.
- Repository Plan sources are converted in the same source hard cut. Machine
  ledger adoption follows DWF-D45: the selected workspace may migrate while
  unrelated work remains live, and the bounded mixed envelope converges after
  the last legacy workspace releases its records.

### Rationale

The stable identity represents user intent; amendments represent how the work
will reach that intent; snapshots represent exact machine inputs. Keeping those
three concepts separate preserves reviewability and crash-safe execution
without turning every correction into a new Plan.

### Alternatives Considered

- Keep immutable versions but auto-approve new versions: rejected because it
  retains meaningless version churn and unnecessary mount transitions.
- Mutate Plan files without an amendment log: rejected because the reason and
  execution impact would be lost.
- Ask for approval on every amendment: rejected because implementation repair
  is Agent-owned and only changes to accepted outcomes need product judgment.
- Treat generated North Star text as implicitly accepted: rejected because
  Agent-authored distillation is a proposal, not evidence of user consent.
- Allow normal execution owners to run both Plan source formats: rejected
  because it creates two active Plan contracts and hides incomplete rollout.

### Consequences

- Plan authoring must state a source-backed North Star, complete criterion
  coverage, and an initially empty approval.
- `planctl validate` may report candidate or stale approval, but PlanMount and
  execution admission fail closed until the current digest is explicitly
  approved.
- `planctl status` exposes the current internal digest and amendment count, not
  a version ID.
- The mount ledger indexes live work by stable Plan ID.
- Snapshot history remains immutable while the Execution Run points at the
  current snapshot.
- Tests must cover candidate rejection, digest-bound approval, stale approval,
  ordinary autonomous amendments, North Star escalation, coverage validation,
  authorization expansion, Task/Gate invalidation, append-only history,
  restart after an interrupted amendment, and stable mount/run identity.

## DWF-D43: Persist Main-Session Provenance For Agent-Created Worktrees

**Status**: superseded by DWF-D46 (2026-10-15 hard cut; see DWF-D46)
**Date**: 2026-10-07

### Context

Git worktree metadata records only path, branch, and HEAD. The machine registry
and Development declaration also used a Git actor label as `owner`, while the
Workflow Kernel stored only a hash of the host root-chat identity. Another
Agent could therefore discover a worktree and its Plan/Task but could not
identify the main session that created or currently owned the work.

### Decision

- The host-native root identity remains canonical: TRAE `chat_session_id`,
  Cursor `conversation_id`, and Codex `session_id`.
- OWNER bindings persist that opaque root ID in owner-controlled machine-local
  storage. The existing hash remains the locator and authority input; adding
  the raw ID does not change the binding digest or child lineage.
- An explicitly authorized Agent creates a worktree only through
  `make worktree-create`. The command consumes the current live OWNER Action
  Receipt as execution provenance and writes immutable
  `worktree-creation.json` in the target workspace state. The receipt does not
  replace the user's explicit authorization.
- Worktree creation first resolves `START` to an exact commit and publishes an
  immutable transaction under the source workspace. A retry may finish Git
  creation or provenance publication only when target path, branch, commit,
  purpose, and OWNER are unchanged; path reuse and conflicting recovery fail
  closed.
- New machine registrations and Development declarations copy a verified
  `WorkflowOwnerReference`. Development Session and active-work projections
  carry the same reference.
- One repository-owned OWNER command policy defines recognized Make targets and
  CLI action labels. Mutating wrappers accept only a live root OWNER receipt
  whose `bindingDigest` equals `rootBindingDigest`; child receipts and
  ownerless state cannot authorize mutation.
- Workflow Snapshot joins creation provenance, current workflow ownership, and
  Plan/Task state. Git author/email remains an actor label and never substitutes
  for a main-session identity.
- Legacy hash-only OWNER bindings are upgraded in place only when the same host
  supplies the matching raw root ID. Their binding digest is preserved.
  Legacy worktree/declaration records without recoverable provenance remain
  readable but report `WORKFLOW_OWNER_SESSION_MISSING`; tooling does not guess
  from branch, path, Git identity, or process-global variables.

### Rationale

Git identity answers who authored source, not which user conversation owns the
work. Persisting a verified machine-local session reference makes creation and
current execution independently discoverable without weakening the existing
hash-based authority chain.

### Alternatives Considered

- Keep only `rootChatHash`: rejected because another Agent cannot recover the
  originating session ID from a one-way hash.
- Use Git author/email: rejected because it identifies a source actor, not a
  conversation.
- Infer from the newest declaration or branch name: rejected because both are
  mutable and can outlive or be reused across sessions.

### Consequences

- Other Agents can identify both who created a worktree and which main session
  owns its current Development Run.
- Raw host IDs remain local to mode-`0600` workflow state and are excluded from
  Git, telemetry, runtime logs, and Acceptance evidence.
- Tests cover immutable creation provenance, legacy OWNER upgrade without
  lineage change, declaration/Session/active-work propagation, and snapshot
  visibility.

## DWF-D44: Select One Workspace Per Mutating OWNER Action

**Status**: superseded by DWF-D46 (2026-10-15 hard cut; see DWF-D46)
**Date**: 2026-10-09

### Context

DWF-D26 and the original DWF-D33 wording conflated two different identities:
the visible chat that owns workflow authority and the worktree selected by one
tool action. The first mutating action therefore made its worktree the
conversation's permanent write root. A user could not continue the same chat
against another worktree or switch to another workspace-local Plan without
manufacturing a new host Task, even though PlanMount, declaration, Session,
and active-work are already isolated by `workspaceId`.

### Decision

- The host root-chat identity creates one immutable OWNER lineage. It does not
  permanently own one worktree.
- Every mutating OWNER action resolves exactly one action workspace in this
  order: unique mutation target root, explicit host task root, tool working
  directory, active editor root, then repository working directory.
- When the host supplies workspace roots, the selected action workspace must
  be one of them. One action with mutation targets in multiple worktrees fails
  closed with `WORKTREE_SELECTION_REQUIRED`.
- `BindingProjection.executionRoot` and `workspaceId` describe the selected
  action workspace for an OWNER event. The persisted OWNER binding keeps its
  original root fields only as a compatible default/origin; they are not
  permanent mutation authority.
- A target-less mutating event may use that stored default only when every
  resolved mutation path remains inside it. Shell actions that switch
  worktrees must also run with the selected worktree as `cwd`; a foreign cwd
  plus an absolute target is one multi-root action and is denied.
- The selected workspace's declaration, source claims, PlanMount,
  ExecutionRun, Session, active-work, and Git identity are revalidated for that
  action. Switching workspace never copies or rebinds those records.
- Cross-worktree reads remain legal. Cross-worktree writes are legal across
  separate, single-workspace OWNER actions. One action may write only inside
  its selected workspace and declared claims; escape fails with
  `ACTION_WORKSPACE_WRITE_DENIED`.
- Assigned WORKER and REVIEWER children remain fixed to the workspace in their
  assignment. A child cannot select another action workspace.

### Rationale

The visible chat is the stable authorization principal; a worktree is the
scope of one mutation. Keeping those identities separate lets one conversation
move intentionally between independent workspace-local Plans without weakening
single-action scope, declarations, or child isolation.

### Alternatives Considered

- Bind the chat to whichever worktree mutates first: rejected because host
  startup order is not durable user intent and forces artificial new Tasks.
- Rebind the persisted OWNER record on every action: rejected because it would
  mutate identity lineage and race concurrent child/session state.
- Permit one command to mutate multiple worktrees: rejected because no single
  declaration, PlanMount, or write set can authorize that action atomically.

### Consequences

- A user may execute worktree A, then worktree B, then return to A in one
  visible chat; each mutation independently passes B's or A's local guards.
- Context and Action Receipts report the selected action workspace, while OWNER
  and root binding digests remain stable.
- Tests must prove sequential OWNER switching, target precedence, multi-root
  rejection, shell cwd confinement, symlink escape denial, and immutable child
  assignment scope.

## DWF-D45: Isolate Machine-Ledger Schema Adoption By Workspace

**Status**: superseded by DWF-D46 (2026-10-15 hard cut; see DWF-D46)
**Date**: 2026-10-07
**Supersedes**: the machine-wide idle migration clause of DWF-D42

### Context

The stable Plan hard cut changed declaration field
`planVersionDigest -> planDigest` and mount index
`liveMountsByPlanVersion -> liveMountsByPlan`. Both files are machine-wide
coordination projections, but their first migration owner required every
Development declaration and PlanMount on the machine to close before either
file could advance.

On a machine with independent Mobile Social and Relay work, the current Mobile
Chat workspace held no conflicting Profile, Station, slot, source branch, or
Plan. It was still blocked solely because those foreign workspaces were live.
This conflated global visibility with global lifecycle ownership and
contradicted DWF-D11's claim-based conflict model.

### Decision

- `work.json` remains the single machine-wide resource-intent projection.
  Each declaration is independently classified as `legacy` or `stable`; the
  coordination reader validates the complete exact shape and digest for that
  record before using its common source/runtime claims.
- A normal writer creates and mutates only stable declarations owned by its
  current `workspaceId`. Foreign legacy declarations remain value-equivalent
  in the enclosing atomic replacement and continue to participate in
  source/runtime conflict detection.
- `plan-mounts/ledger.json` has one bounded migration envelope. During adoption
  it may contain disjoint `liveMountsByPlanVersion` and
  `liveMountsByPlan` indexes plus the shared workspace/run indexes. A mount ID
  appears in exactly one Plan index, and the union must equal
  `liveMountsByWorkspace`.
- `make plan-state-migrate` derives the selected workspace from its canonical
  root, acquires the existing short machine locks, rewrites only declarations
  for that workspace, preserves their lifecycle state, and preserves every
  foreign record and index entry.
- A selected pre-DWF-D43 declaration with no `workflowOwner` may adopt only
  the live OWNER reference carried by the exact Hook action that admitted the
  migration. Existing ownership must match or migration fails closed; foreign
  declarations are never adopted by another workspace.
- A legacy mount remains close-only after adoption. Stable execution never
  consumes its retired snapshot or trusts its terminal state. Only separately
  authorized exact-owner `owner-unmount` may close it; close validates the
  legacy mount/run digests and identity before removing only that workspace's
  legacy indexes.
- The migration owner removes `liveMountsByPlanVersion` as soon as its map is
  empty. That condition is the mandatory removal trigger; the mixed envelope is
  not a permanent second source of truth.
- Stable mount admission checks both stable Plan keys and the `projectId +
  planId` identity of foreign legacy mount records, so the migration window
  cannot create duplicate execution ownership.
- All writers retain lock plus compare-and-swap replacement. A stale
  pre-adoption writer may fail schema validation after another workspace
  adopts, but it cannot overwrite a newer ledger revision. It must synchronize
  workflow tooling before its next machine-state mutation.
- Global idle remains valid only for destructive machine-wide cleanup whose
  operation explicitly owns all affected records. It is forbidden for
  non-destructive projection, declaration, migration, status, or install work.

### Rationale

The shared ledger answers which resources and Plans are occupied across
worktrees. It does not make one workspace the lifecycle owner of another.
Record-level schema discrimination preserves coordination during rollout;
workspace-scoped mutation preserves ownership; the short machine lock and CAS
still serialize one physical file safely.

The bounded mixed envelope is necessary because active legacy mounts already
exist. Treating it as an explicit state with a mechanical deletion trigger is
safer than either rewriting foreign live ownership or keeping a hidden
compatibility reader indefinitely.

### Alternatives Considered

- Keep the all-machine idle hard cut: rejected because unrelated work can
  prevent any workspace from adopting the current workflow indefinitely.
- Rewrite every foreign live record from the current workspace: rejected
  because it transfers lifecycle ownership and can invalidate an active
  writer's digest.
- Ignore foreign legacy records during conflict checks: rejected because it can
  double-allocate source, runtime, workspace, or Plan ownership.
- Maintain two independent ledgers: rejected because split indexes cannot
  provide atomic conflict admission.

### Consequences

- Different worktrees no longer block schema adoption merely by being active.
- Actual same-branch, same-workspace, exclusive runtime, workspace mount, and
  Plan identity conflicts remain fail-closed.
- Tests must prove foreign-live migration, foreign-record preservation,
  selected live-declaration state preservation, close-only legacy mount
  release, mixed-index disjointness, cross-schema Plan conflict, retry after
  interruption, and stale-writer CAS rejection.
- Operational knowledge records the invariant that machine coordination state
  is global for visibility but workspace-scoped for lifecycle mutation.
