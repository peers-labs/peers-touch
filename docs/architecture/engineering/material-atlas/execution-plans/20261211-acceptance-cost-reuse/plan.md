# MAT-ACCEPT-COST 验收物料化与执行成本重构计划

> **Plan ID**: MAT-ACCEPT-COST-20261211
> **Version ID**: acceptance-cost-reuse-20261211-v5
> **Created**: 2026-12-11T09:50:00.000Z
> **Owner**: Peers-Touch Acceptance Infra

> Revision v5: MAT-T2 evidence relocated the classification defect to
> `material_gate_runner` nested-artifact recovery (not acceptance-run.py). Adds
> `recover_failure_view` + `UnclassifiedGateFailure` sentinel with real-artifact
> regression tests. Records a pre-existing unrelated red in
> `acceptance-run-test.py` (7F+8E on clean master) as a separate slice. v4 digest
> `1a9b40fd…` is superseded.
>
> Revision v4: implementation exposed a source-backed correction to the v3
> identity wording. `apps/desktop/vite.config.ts` embeds `git rev-parse HEAD`
> and branch into the bundle, and the active suite-reuse invariant treats
> HEAD/branch as a real frontend input, so commit/tree/branch stay in the REUSE
> key. Only the over-broad whole-repo `workspaceDigest` is replaced by a
> closure-scoped `closureDigest`; this removes unrelated *uncommitted*
> website/docs/tooling noise (verified on the real worktree: workspaceDigest
> moved while closureDigest stayed `clean`) while a new commit still
> legitimately invalidates. Timings now flow through a mirrored
> `desktop-build-timings.json` read by `material_gate_runner`. T1 code and
> tests are green; v3 digest `900bed77…` is superseded.
>
> Revision v3: fold the three non-blocking re-review MINORs into the frozen
> model — define the probe `--expect` exit contract, add the standalone
> `acceptance-run-test.py` to MAT-T2 writeSet/checks, and list the regenerated
> legacy `product-atlas.*.json` in MAT-T5 writeSet. v2 digest
> `08f917846099e5a06472dd6b403131fcb853ecbeab4ff9cf755b4592d52197c3` passed
> independent re-review (9/9 CLOSED); v1 digest
> `150ca44c1370f5fd96233dd7d94894ec9d4efc935381a5ebe22c11515a184b6c` is superseded.
>
> Revision v2: independent plan review returned 1 BLOCKING + 5 MAJOR + 3 MINOR,
> all source-verified. v1 digest `150ca44c1370f5fd96233dd7d94894ec9d4efc935381a5ebe22c11515a184b6c`
> is superseded. v2 adds the official-site generated graph data and
> `tooling/scripts` to scope, extends MAT-T1 to the adapter/timings wiring and a
> builder-only reuse probe, preserves tool/SDK/env dimensions in the REUSE key,
> serializes the shared-`material_executor.py` write overlap, makes O04
> falsifiable with a cold+warm pair in MAT-T4, and binds the pilot report to
> `--out` JSON plus explicit Profile activation.

本计划只冻结实施模型，不表示任务已完成，也不授权 push、PR 合并、发布、历史改写或
stable Profile 操作。允许切片内本地 checkpoint commit（不 amend）。推送与建 PR 在
既有授权信封内按切片进行；合并、发布与 worktree 生命周期另行授权。运行时操作在具体
入口接受 Profile 能力、当前源码身份与 OS 租约守卫。

## 目标与完成口径

把验收从“每次全量烧火”改造成“物料可追踪、准备可复用、成本可量化、结果不造假”，
并以 Chat 作为唯一一次真实闭环试点：

1. Desktop 构建 receipt 身份只绑定真实输入闭包；无关路径（官网、文档、无关工具）
   改动不再使已验证构建失效，真实输入变化必冷构建（MAT-T1）。
2. 构建阶段耗时与 REUSE/COLD 决策进入 Gate timings 与 costLedger，准备 vs 产品
   时间占比可从证据读出（MAT-T1）。
3. 运行器任何失败尝试都得到类型化分类或显式 other-failure，不再出现空失败字段
   静默丢失（MAT-T2）。
4. 多场景 Suite 共享一次构建/部署/登录，共享编译缓存 opt-in 且不破坏身份与隔离
   （MAT-T3）。
5. 被引用的 journey 全部投影为图谱节点，material-id-gate 投影警告清零（MAT-T5）。
6. 在安静的原生 macOS GUI 会话用新流程跑唯一一次 Chat 双客户端真实闭环并取得
   current-source 证据；焦点竞争不被弱化，未跑则保持 UNPROVEN（MAT-T4）。

人类可读执行前后差异见 [outcome-comparison.md](./outcome-comparison.md)。计划区进入
Plan Version digest；实际结果区初始全部 UNPROVEN，仅按 current-source evidence 回填。

## 已落地基线（不在本 Plan 写集内）

以下已 squash 入主干，作为本计划的既有事实与依赖，不重复建设：

- 物料编排 → Gate owner 子进程适配器桥 + 产物归一 + 证据复查。
- 六类角色分类（D-12）与单元优先物料 BOM（D-13）、产品物料图谱与浅色主题。
- ephemeral/venv Gate 身份保留修复（Gate venv 不再报 isolated environment required）。
- material-id-gate 准入棘轮 + 基线 + make target：116 需求 0 blocker，3 个 journey 警告。
- execution costLedger（准备 vs 产品）接入 material executor 报告。

## 范围与非目标

本计划只做 Acceptance Infra 与物料图谱机制。Chat 的业务 Gate 注入（feature recipe 的
actualTechnique、接收端 readback 断言）属于业务注入，由 `pt-acceptance-engineering`
在独立任务/PR 交付；MAT-T4 只运行并在缺口时返回 BUSINESS_INJECTION_REQUIRED。

非目标：Chat 产品代码重构；远程/sccache 服务端；重写 Runner 状态机；stable Profile；
生产发布；为历史数据做兼容层；新增第二套 plan/status 文件。

## Task 依赖 DAG

```text
MAT-T1 构建身份闭包 + 构建耗时入账 + 复用探针
  └──> MAT-T2 失败分类修复（与 T1 共用 material_executor/gate_runner，串行）
          └──> MAT-T3 Suite 暖复用 + 共享缓存（继续串行，避免同文件写冲突）
                  └──> MAT-T4 Chat 真实试点（冷构建 + 暖复用一对证据）
MAT-T5 Journey 投影上图（写集与其余任务零重叠，独立并行）
```

T1/T2/T3 都写 `core/material_executor.py`，T1/T2 还共用
`core/material_gate_runner.py`，因此用依赖边串行化，不做并行调度；T5 写集只含
atlas 生成器与官网图谱数据，可独立。每个 Task Slice 是一个纵向闭包，doneWhen 与
检查见 `tasks/`。Source 切片只交付机制与合成证据；真实提速只由 MAT-T4 的
costLedger 冷/暖一对观测判定。

## Plan Version

```json
{
  "kind": "peers-touch-plan-version",
  "planId": "MAT-ACCEPT-COST-20261211",
  "versionId": "acceptance-cost-reuse-20261211-v5",
  "createdAt": "2026-12-11T09:50:00.000Z",
  "workClass": "infrastructure",
  "outcomeComparison": {
    "path": "outcome-comparison.md"
  },
  "architecture": {
    "sources": [
      "docs/architecture/engineering/material-atlas/acceptance-process.md",
      "docs/architecture/engineering/material-atlas/decisions.md",
      "docs/architecture/engineering/material-atlas/execution-plan.md"
    ],
    "decisions": ["D-12", "D-13"]
  },
  "scope": {
    "sourceClaims": [
      { "pathPrefix": "tooling/acceptance", "mode": "exclusive-write" },
      { "pathPrefix": "tooling/material-atlas", "mode": "exclusive-write" },
      { "pathPrefix": "tooling/scripts", "mode": "exclusive-write" },
      { "pathPrefix": "tooling/make", "mode": "exclusive-write" },
      { "pathPrefix": "apps/official-site/src/data", "mode": "exclusive-write" },
      { "pathPrefix": "docs/architecture/engineering/material-atlas", "mode": "exclusive-write" },
      { "pathPrefix": "apps/desktop", "mode": "shared-read" },
      { "pathPrefix": "packages", "mode": "shared-read" }
    ],
    "nonGoals": [
      "Chat 业务 Gate/feature/capability 注入与接收端 readback 实现（业务侧独立任务）",
      "Chat 产品代码或 Chat 架构重构（Chat 仅为完成后的首个试点）",
      "远程编译缓存服务或跨机器缓存后端",
      "重写 Acceptance Runner 状态机或新增第二套执行/状态台账",
      "stable Profile 的部署、重置或任何自主 reset",
      "生产发布、版本发布、历史改写与 force push",
      "历史数据兼容层或临时双实现",
      "在本 Plan 内合并 PR（合并按单独授权执行）"
    ]
  },
  "tasks": [
    { "id": "MAT-T1", "workstreamId": "mat-acceptance-cost", "path": "tasks/MAT-T1.md", "dependsOn": [] },
    { "id": "MAT-T2", "workstreamId": "mat-acceptance-cost", "path": "tasks/MAT-T2.md", "dependsOn": ["MAT-T1"] },
    { "id": "MAT-T3", "workstreamId": "mat-acceptance-cost", "path": "tasks/MAT-T3.md", "dependsOn": ["MAT-T1", "MAT-T2"] },
    { "id": "MAT-T4", "workstreamId": "mat-acceptance-cost", "path": "tasks/MAT-T4.md", "dependsOn": ["MAT-T1", "MAT-T2", "MAT-T3"] },
    { "id": "MAT-T5", "workstreamId": "mat-acceptance-cost", "path": "tasks/MAT-T5.md", "dependsOn": [] }
  ],
  "authorization": {
    "checkpoint": { "localCommit": "allowed", "amend": "denied" },
    "delivery": { "push": "allowed", "pullRequest": "allowed" },
    "runtime": {
      "deployProfiles": ["chat-native-disposable"],
      "destructiveResetScopes": ["chat-native-disposable"]
    },
    "history": { "rewrite": "denied" }
  }
}
```

## Acceptance Execution

```json
{
  "closures": {
    "MAT-C1": [],
    "MAT-C2": [],
    "MAT-C3": [],
    "MAT-C4": ["chat-native-current-profile-two-client-e2e"],
    "MAT-C5": []
  },
  "completion": [],
  "full": []
}
```

MAT-C1/C2/C3/C5 为 Source 闭包，以聚焦源码/结构检查与合成测试为证，不持有运行时
Gate。MAT-C4 是唯一真实产品闭包，持有 Chat 双客户端原生 Gate；在安静 GUI 会话取得
current-source FUNCTIONAL_PASS 前保持 UNPROVEN。
