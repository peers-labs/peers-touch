# MAT-T5 Journey 投影上图、消除 material-id-gate 警告

## Task Slice

```json
{
  "kind": "peers-touch-task-slice",
  "planId": "MAT-ACCEPT-COST-20261211",
  "taskId": "MAT-T5",
  "workstreamId": "mat-acceptance-cost",
  "title": "Project referenced acceptance journeys into the material atlas graph so the three gate warnings become zero",
  "workClass": "infrastructure",
  "completionClass": "source",
  "executionMode": "build",
  "closureId": "MAT-C5",
  "journeyId": "atlas-journey-projection",
  "runtimeClass": "source-only",
  "writeSet": [
    "tooling/material-atlas/build-atlas-graph.mjs",
    "tooling/material-atlas/build-public-atlas.mjs",
    "tooling/acceptance/core/material_id_gate.py",
    "tooling/material-atlas/build-atlas-graph.test.mjs",
    "apps/official-site/src/data/product-atlas-graph.zh.json",
    "apps/official-site/src/data/product-atlas-graph.en.json",
    "apps/official-site/src/data/product-atlas.zh.json",
    "apps/official-site/src/data/product-atlas.en.json"
  ],
  "readSet": [
    "tooling/acceptance/requirements/index.json",
    "tooling/acceptance/gates.yaml",
    "apps/official-site/src/data/product-atlas.zh.json",
    "apps/official-site/src/data/product-atlas.en.json"
  ],
  "budgets": {
    "focusedCheckSeconds": 300,
    "functionalRunSeconds": 600,
    "cleanupSeconds": 60
  },
  "checks": [
    {
      "id": "MAT-T5-C1",
      "command": "node --test tooling/material-atlas/build-atlas-graph.test.mjs",
      "verificationClass": "SOURCE_CHECK"
    },
    {
      "id": "MAT-T5-C2",
      "command": "/opt/homebrew/bin/python3.13 tooling/scripts/material-id-gate.py --json",
      "verificationClass": "STRUCTURAL_CHECK"
    }
  ],
  "doneWhen": [
    "Every journey referenced by a mapped/partial requirement or Gate is emitted as a graph node with canonical ID and at least one resolvable edge; computer_use_journey, mobile_agent_journey and mobile_turns_native no longer produce projection warnings.",
    "Graph projection remains deterministic and generated artifacts are regenerated through the existing build path; no hand-edited graph JSON.",
    "material-id-gate reports 0 blockers and 0 projection warnings without lowering the baseline or acknowledging new unmapped requirements.",
    "Generator unit tests cover journey node emission, edge resolution and duplicate-ID handling."
  ],
  "failureBehavior": [
    "If a referenced journey has no authoritative definition, emit it as an explicit unresolved node and report BUSINESS_INJECTION_REQUIRED rather than inventing a journey.",
    "If regeneration diff is non-deterministic, fail the check and fix ordering before merge."
  ],
  "updatedAt": "2026-12-11T10:10:00.000Z"
}
```
