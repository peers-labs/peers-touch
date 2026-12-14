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
    "Reproduced from preserved artifacts and located the owning layer by evidence: the freshRun/other-failure vocabulary exists nowhere in current code; the real defect is material_gate_runner.normalize_run_artifact reading only top-level errorType/reason while the 20261211T091326 run carries TimeoutException + failedStep conversation.open in reports/<gate>.json error_type and diagnostic.resourceChecks[].observed. Fixed at that owner with recover_failure_view.",
    "A terminal failure always resolves to a typed category: top-level fields win; otherwise the gate report/diagnostic recover errorType and a meaningful reason/phase (failed step); if no type is recoverable the outcome carries the explicit UnclassifiedGateFailure sentinel plus failureEvidence source list instead of a silent null.",
    "Regression tests are built from the real preserved artifact shape (faithful fixture) and assert recovery, sentinel, and top-level precedence deterministically; the real Timeout run now types TimeoutException at conversation.open and the real focus ValueError run stays blocked/GATE_BLOCKED.",
    "No guard is weakened: native operator focus/baseline mismatch (ValueError/NativeFocusUnavailable wrapped in BlockedError) remains a hard blocked failure, never reclassified as pass.",
    "Observed pre-existing unrelated red: tooling/scripts/acceptance-run-test.py fails 7 failures + 8 errors on clean master df2d0fb7c under both interpreters (isolated single test also fails; evidence latest.json pointer not published). This is orthogonal to classification and is tracked as a separate slice, not folded into MAT-T2."
  ],
  "failureBehavior": [
    "If the failure artifact schema cannot be parsed, record other-failure with the artifact path and raw reason; do not synthesize a root cause.",
    "If the snapshot cannot be read, fail the run with a typed snapshot error rather than reporting a clean attempt.",
    "The shared macOS GUI focus contention itself is an environment/resource blocker, not something this task masks."
  ],
  "updatedAt": "2026-12-11T12:10:00.000Z"
}
```
