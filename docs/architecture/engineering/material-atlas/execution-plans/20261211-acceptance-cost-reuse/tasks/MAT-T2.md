# MAT-T2 运行器失败分类快照修复

## Task Slice

```json
{
  "kind": "peers-touch-task-slice",
  "planId": "MAT-ACCEPT-COST-20261211",
  "taskId": "MAT-T2",
  "workstreamId": "mat-acceptance-cost",
  "title": "Fix material executor attempt-5 fresh-failure classification so every failed attempt yields a typed failure or explicit other-failure",
  "workClass": "infrastructure",
  "completionClass": "source",
  "executionMode": "fix",
  "closureId": "MAT-C2",
  "journeyId": "material-runner-failure-classification",
  "runtimeClass": "source-only",
  "writeSet": [
    "tooling/acceptance/core/material_executor.py",
    "tooling/acceptance/core/material_gate_runner.py",
    "tooling/scripts/acceptance-run.py",
    "tooling/scripts/acceptance-run-test.py",
    "tooling/acceptance/tests/test_material_executor.py",
    "tooling/acceptance/tests/test_material_gate_runner.py"
  ],
  "readSet": [
    "tooling/acceptance/core/material_gate_runner.py"
  ],
  "budgets": {
    "focusedCheckSeconds": 300,
    "functionalRunSeconds": 300,
    "cleanupSeconds": 60
  },
  "checks": [
    {
      "id": "MAT-T2-C1",
      "command": "/opt/homebrew/bin/python3.13 -m unittest tooling.acceptance.tests.test_material_executor tooling.acceptance.tests.test_material_gate_runner",
      "verificationClass": "SOURCE_CHECK"
    },
    {
      "id": "MAT-T2-C2",
      "command": "python3 tooling/scripts/acceptance-infra-boundary-test.py",
      "verificationClass": "STRUCTURAL_CHECK"
    },
    {
      "id": "MAT-T2-C3",
      "command": "/opt/homebrew/bin/python3.13 tooling/scripts/acceptance-run-test.py",
      "verificationClass": "SOURCE_CHECK"
    }
  ],
  "doneWhen": [
    "Reproduce from the preserved attempt artifacts first and locate the owning layer by evidence: the historical freshRun/other-failure vocabulary is absent from core material_gate_runner.py, so determine whether the empty classification is produced by the scripts/acceptance-run.py wrapper, the core classifier, or a stale artifact read path before editing.",
    "The before-run failure snapshot detects a newly produced failure artifact on every attempt, including the observed attempt-5 case where status became other-failure with freshRun=null and null failure fields.",
    "A failed attempt always resolves to a typed error category with source-backed function/line when available, or an explicit other-failure record that names the unparsed artifact and its owner layer instead of silently dropping the failure.",
    "Regression tests are built from the real preserved artifact shape (or a faithful fixture captured from it) and assert deterministic classification across repeated attempts at the layer that actually owns it.",
    "No guard is weakened: native operator focus/baseline mismatch remains a hard failure, never reclassified as pass."
  ],
  "failureBehavior": [
    "If the failure artifact schema cannot be parsed, record other-failure with the artifact path and raw reason; do not synthesize a root cause.",
    "If the snapshot cannot be read, fail the run with a typed snapshot error rather than reporting a clean attempt.",
    "The shared macOS GUI focus contention itself is an environment/resource blocker, not something this task masks."
  ],
  "updatedAt": "2026-12-11T10:10:00.000Z"
}
```
