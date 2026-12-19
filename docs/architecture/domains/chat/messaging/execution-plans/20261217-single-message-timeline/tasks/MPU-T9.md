# MPU-T9：知识/治理/文档收口与独立评审

## Task Slice

```json
{
  "kind": "peers-touch-task-slice",
  "planId": "MPU-20261217",
  "taskId": "MPU-T9",
  "workstreamId": "MPU-CLOSE",
  "title": "新增单表迁移/快照回滚 knowledge invariant，更新 messaging README/导航与模块登记，跑治理门，回填 outcome 结果区并完成独立 findings-first 评审闭环",
  "workClass": "documentation",
  "completionClass": "source",
  "executionMode": "build",
  "journeyId": "mpu-j09-governance-close",
  "closureId": "mpu-t9-governance-close",
  "runtimeClass": "source-only",
  "writeSet": [
    "docs/knowledge/invariants/messaging-single-timeline-table.md",
    "docs/architecture/domains/chat/messaging/README.md",
    "docs/architecture/domains/chat/messaging/projection-read-kernel.md",
    "docs/architecture/domains/chat/messaging/execution-plans/20261217-single-message-timeline/outcome-comparison.md"
  ],
  "readSet": [
    "docs/knowledge/README.md",
    "docs/architecture/engineering/architecture-governance/architecture-modules.json"
  ],
  "budgets": { "focusedCheckSeconds": 1200, "functionalRunSeconds": 300, "cleanupSeconds": 200 },
  "checks": [
    { "id": "mpu-t9-plan-validate", "command": "bash -lc 'node tooling/scripts/plan/planctl.mjs validate --plan docs/architecture/domains/chat/messaging/execution-plans/20261217-single-message-timeline/plan.md'", "verificationClass": "STRUCTURAL_CHECK" },
    { "id": "mpu-t9-module-governance", "command": "bash -lc 'node tooling/scripts/architecture/module-governance.mjs validate'", "verificationClass": "STRUCTURAL_CHECK" },
    { "id": "mpu-t9-doc-index", "command": "bash -lc 'node tooling/scripts/architecture/document-index.mjs --check'", "verificationClass": "STRUCTURAL_CHECK" }
  ],
  "doneWhen": [
    "新增 knowledge invariant，frontmatter owns 覆盖 packages/messaging-core/src/store/schema.rs、recovery/sqlite.rs 与双端 messaging store/adapter 路径；写明单表唯一真源、禁止复活双表/UNION、迁移单向与 .bak/备份回滚步骤",
    "messaging README 登记新计划与 §11 终态设计；全仓文档中把“pending+projections 双表”描述更新为历史/已迁移，旧执行计划保留为历史但不被当作现状",
    "module-governance 与 document-index 通过（如涉及 registry/链接）；planctl validate 通过且 digest 已冻结",
    "按当前证据把 outcome-comparison 实际结果区从 UNPROVEN 回填为 PASS/PARTIAL/BLOCKED（含 evidenceRefs 与 sourceIdentity），计划区 digest 不被改动",
    "独立 Agent findings-first 评审（架构/迁移/双端/证据）完成，BLOCKING/MAJOR 修复并重审；剩余 UNPROVEN 项显式列出"
  ],
  "failureBehavior": [
    "不把评审结论或命令退出码当成 PASS 证据回填",
    "不删除历史 ADR/旧计划（append-only 治理）",
    "不自行宣称合并/发布；push/PR/合并另需授权"
  ],
  "updatedAt": "2026-12-17T05:00:00.000Z"
}
```

## 完整闭环

把这次结构变更沉淀为机器可查的 invariant 与导航，独立评审兜底，并让计划结果区与当前
源码证据一致；交付时清楚区分已证明、部分证明与 UNPROVEN。
