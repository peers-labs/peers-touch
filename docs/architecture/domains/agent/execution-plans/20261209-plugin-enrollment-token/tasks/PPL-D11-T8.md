# PPL-D11-T8：知识/模块布局/治理收口与证据回填

## Task Slice

```json
{
  "kind": "peers-touch-task-slice",
  "planId": "PPL-D11-20261209",
  "taskId": "PPL-D11-T8",
  "workstreamId": "PPLD11-CLOSE",
  "title": "登记 enrollment 知识不变量与 module-layout、更新导航与 legacy 计数口径，跑全量聚焦检查与架构治理门，独立评审并按证据回填 outcome-comparison",
  "workClass": "documentation",
  "completionClass": "source",
  "executionMode": "build",
  "journeyId": "ppl-d11-j08-close",
  "closureId": "ppl-d11-t8-knowledge-governance-close",
  "runtimeClass": "source-only",
  "writeSet": [
    "docs/knowledge/invariants/provider-plugin-enrollment-token.md",
    "docs/knowledge/invariants/provider-plugin-contract-and-process-owner.md",
    "docs/architecture/domains/agent/provider-plugin-lifecycle/module-layout.md",
    "docs/architecture/domains/agent/provider-plugin-lifecycle/README.md",
    "docs/architecture/domains/agent/execution-plans/20261209-plugin-enrollment-token/outcome-comparison.md",
    "docs/architecture/README.md"
  ],
  "readSet": [
    "docs/knowledge/README.md",
    "docs/knowledge/_TEMPLATE.md",
    "docs/architecture/domains/agent/provider-plugin-lifecycle/enrollment-token.md",
    "docs/architecture/domains/agent/provider-plugin-lifecycle/data-model.md"
  ],
  "budgets": { "focusedCheckSeconds": 2400, "functionalRunSeconds": 1800, "cleanupSeconds": 600 },
  "checks": [
    { "id": "ppl-d11-t8-document-index", "command": "node tooling/scripts/architecture/document-index.mjs --check", "verificationClass": "STRUCTURAL_CHECK" },
    { "id": "ppl-d11-t8-module-governance", "command": "node tooling/scripts/architecture/module-governance.mjs validate", "verificationClass": "STRUCTURAL_CHECK" },
    { "id": "ppl-d11-t8-diagram-render", "command": "node tooling/scripts/architecture/diagram-render.mjs --check", "verificationClass": "STRUCTURAL_CHECK" },
    { "id": "ppl-d11-t8-plan-validate", "command": "make plan-validate PLAN=docs/architecture/domains/agent/execution-plans/20261209-plugin-enrollment-token/plan.md", "verificationClass": "STRUCTURAL_CHECK" },
    { "id": "ppl-d11-t8-acceptance-structure", "command": "env -u CI python3.10 tooling/scripts/acceptance-validate.py", "verificationClass": "SOURCE_CHECK" }
  ],
  "doneWhen": [
    "新增 enrollment token knowledge invariant（YAML frontmatter owns 覆盖 token 模型/verifier/manager gate/proto 路径），写明 hash+ciphertext 双列、二态 mode、gate 先于 Describe、卸载终结、KEK AAD 等不可违背规则；必要时在既有 provider-plugin invariant 追加反向链接",
    "module-layout.md 登记新增 enrollment 文件/端口与职责（EnrollmentVerifier/Gate/Repo/secret Purpose），不把 PPL 子域 decisionIds 塞进 architecture-modules.json 派生投影",
    "lifecycle README 与 docs/architecture 索引反映实现状态（D11 从 proposed 转 implemented/accepted 的条件是 T7 证据齐全）；document-index 重新生成且 --check 通过",
    "legacy live 计数口径（probing/active/degraded 且 enrollment_required=false）写入运维/舰队快照说明或脚本注释；不删除 legacy 分支；控制面密码归 D12 的边界在文档保留",
    "汇总各切片聚焦检查结果；在 outcome-comparison.md 结果区仅按 current-source evidence 把有证据项改为 PASS/PARTIAL 并填 evidenceRefs，其余保持 UNPROVEN；sourceIdentity 绑定当前 commit/workspace digest",
    "独立 plan/完成评审 findings 修复并重审；go test 受影响包、dashboard check/test、locale parity 全部通过；提交前密钥扫描干净"
  ],
  "failureBehavior": [
    "不在本切片伪造 T7 Journey 结果或把设计评审当实现证据",
    "不更新 architecture-modules.json 的 PPL decisionIds（实测会触发 AGENT_DECISION_INVALID）",
    "不创建第二套 active plan/status 文件或 Context Anchor 段",
    "不自动 push/PR；交付动作按用户后续授权执行"
  ],
  "updatedAt": "2026-12-09T14:40:00.000Z"
}
```

## 完整闭环

架构知识与治理在实现后同变更收口，使新环境/新工程师自动获得 enrollment 不变量与发现路径；结果区如实反映证据，完成判定不依赖计划或评审自述。
