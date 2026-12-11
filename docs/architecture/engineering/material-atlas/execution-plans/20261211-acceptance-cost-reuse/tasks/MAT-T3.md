# MAT-T3 Suite 级暖构建/登录复用与共享编译缓存

## Task Slice

```json
{
  "kind": "peers-touch-task-slice",
  "planId": "MAT-ACCEPT-COST-20261211",
  "taskId": "MAT-T3",
  "workstreamId": "mat-acceptance-cost",
  "title": "Add suite-scoped warm build/login reuse contracts and an opt-in shared read-only compile cache so repeated scenarios pay preparation once",
  "workClass": "infrastructure",
  "completionClass": "source",
  "executionMode": "build",
  "closureId": "MAT-C3",
  "journeyId": "suite-warm-reuse-and-shared-cache",
  "runtimeClass": "source-only",
  "writeSet": [
    "tooling/acceptance/provisioners/desktop_acceptance_build.py",
    "tooling/acceptance/provisioners/desktop_build_stages.py",
    "tooling/acceptance/core/material_executor.py",
    "tooling/acceptance/core/execution_cost_ledger.py",
    "tooling/make/acceptance.mk",
    "tooling/acceptance/tests/test_suite_runtime_reuse.py"
  ],
  "readSet": [
    "tooling/acceptance/core/material_executor.py",
    "tooling/acceptance/core/execution_cost_ledger.py"
  ],
  "budgets": {
    "focusedCheckSeconds": 600,
    "functionalRunSeconds": 1800,
    "cleanupSeconds": 120
  },
  "checks": [
    {
      "id": "MAT-T3-C1",
      "command": "/opt/homebrew/bin/python3.13 -m unittest tooling.acceptance.tests.test_suite_runtime_reuse tooling.acceptance.tests.test_execution_cost_ledger tooling.acceptance.tests.test_desktop_acceptance_build tooling.acceptance.tests.test_runtime_source_snapshot",
      "verificationClass": "SOURCE_CHECK"
    },
    {
      "id": "MAT-T3-C2",
      "command": "python3 tooling/scripts/acceptance-infra-boundary-test.py",
      "verificationClass": "STRUCTURAL_CHECK"
    }
  ],
  "doneWhen": [
    "A multi-scenario suite can own build, station deploy, account and login once and attach scenarios reuse them; reuse scope, entry check, max provisioning/client launches and warm reuse rate are expressed through the existing runtime reuse contract rather than a second ledger.",
    "The shared compile cache (sccache or a read-only shared cargo target cache) is opt-in via existing Profile/tool configuration, is safe for concurrent worktrees, and never weakens the exact-source identity or receipt verification.",
    "Cost ledger reports preparation reuse count and warm share at suite scope so the before/after 'fire the stove versus eat' ratio is measurable from evidence.",
    "Synthetic tests prove attach-only scenarios do not provision their own runtime, reuse is invalidated by source identity change, and cache misconfiguration fails closed with a typed error.",
    "Real wall-clock speedup is not claimed in this source task; it is measured by MAT-T4 current-source evidence."
  ],
  "failureBehavior": [
    "If a shared cache cannot be proven concurrency-safe or identity-safe, ship the suite reuse contract without the cache backend and leave cache enablement blocked with a typed reason.",
    "If suite reuse would let one scenario mutate another's state, keep provisioning per scenario and report the reuse path as unsafe.",
    "Do not modify business scenario assertions or account fixtures; those remain business injection owned by pt-acceptance-engineering."
  ],
  "updatedAt": "2026-12-11T10:10:00.000Z"
}
```
