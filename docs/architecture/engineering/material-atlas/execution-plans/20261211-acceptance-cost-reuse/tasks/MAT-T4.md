# MAT-T4 Chat 新流程唯一真实闭环试点

## Task Slice

```json
{
  "kind": "peers-touch-task-slice",
  "planId": "MAT-ACCEPT-COST-20261211",
  "taskId": "MAT-T4",
  "workstreamId": "mat-acceptance-cost",
  "title": "Run the new materialized acceptance flow once for the Chat two-client native gate on a quiet macOS GUI session and record current-source proof",
  "workClass": "infrastructure",
  "completionClass": "acceptance-aggregate",
  "executionMode": "build",
  "closureId": "MAT-C4",
  "journeyId": "chat-native-current-profile-two-client-e2e",
  "runtimeClass": "source-only",
  "writeSet": [
    "docs/architecture/engineering/material-atlas/execution-plans/20261211-acceptance-cost-reuse/outcome-comparison.md"
  ],
  "readSet": [
    "tooling/acceptance/gates.yaml",
    "tooling/acceptance/gates/chat",
    "tooling/acceptance/requirements/chat.json",
    "tooling/acceptance/core/material_executor.py"
  ],
  "budgets": {
    "focusedCheckSeconds": 300,
    "functionalRunSeconds": 3600,
    "cleanupSeconds": 300
  },
  "checks": [
    {
      "id": "MAT-T4-C0",
      "command": "/opt/homebrew/bin/python3.13 tooling/scripts/material-id-gate.py --json",
      "verificationClass": "SOURCE_CHECK"
    },
    {
      "id": "MAT-T4-C1",
      "command": "make profile chat-native-disposable && .local/acceptance/python-venv/bin/python3 tooling/scripts/acceptance-material-execute.py --execute --confirm --gate chat-native-current-profile-two-client-e2e --work-item chat-pilot --runtime-cell desktop-macos-native --summary --out .local/reports/chat-pilot/mat-t4-report.json",
      "verificationClass": "ACCEPTANCE_PROOF"
    },
    {
      "id": "MAT-T4-C2",
      "command": ".local/acceptance/python-venv/bin/python3 tooling/scripts/desktop-acceptance-build-probe.py --json --expect VERIFIED_BUILD",
      "verificationClass": "ACCEPTANCE_PROOF"
    }
  ],
  "doneWhen": [
    "The canonical Profile binding is explicitly selected with `make profile chat-native-disposable` before the run and the report/evidence records the resolved profile id and Station URL; the run does not silently inherit an unrelated active profile.",
    "The exact-source Chat two-client native gate reaches FUNCTIONAL_PASS on a quiet, unshared macOS GUI session with the current worktree commit and the profile Station aligned to that source.",
    "Judgment is based solely on the `--out` report JSON status (the CLI intentionally returns 0 even when a Gate fails, because Gate failure is evidence); a zero shell exit is never treated as PASS.",
    "The report contains a costLedger separating preparation (build/deploy/login) from product actions/readback and carries the build stage timings; the C1 gate run supplies the cold observation and C2 immediately proves the warm builder-only probe returns VERIFIED_BUILD with a lower preparation duration, giving a falsifiable cold+warm pair.",
    "Both clients perform the real product path and the receiver-visible Chat assertion is read back from the receiver; no mock and no screenshot-coordinate substitution.",
    "Actual Outcome Results are backfilled only from current-source evidence with source identity; any missing business recipe/readback is recorded as BUSINESS_INJECTION_REQUIRED, not passed."
  ],
  "failureBehavior": [
    "A native operator focus/baseline mismatch caused by shared GUI contention is a resource blocker: stop retrying, preserve evidence, and request a dedicated GUI session or an agreed quiet window; never weaken the focus guard.",
    "A product failure is a real defect: keep the gate failed and route to the Chat owner; do not relabel it as infrastructure.",
    "If the run is not executed, the criterion stays UNPROVEN; synthetic tests and prior failed attempts never establish FUNCTIONAL_PASS."
  ],
  "updatedAt": "2026-12-11T10:10:00.000Z"
}
```
