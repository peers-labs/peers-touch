# MAT-T1 构建输入闭包身份收窄 + 构建耗时入账

## Task Slice

```json
{
  "kind": "peers-touch-task-slice",
  "planId": "MAT-ACCEPT-COST-20261211",
  "taskId": "MAT-T1",
  "workstreamId": "mat-acceptance-cost",
  "title": "Narrow Desktop build identity to the real input closure and fold build stage timings into the cost ledger",
  "workClass": "infrastructure",
  "completionClass": "source",
  "executionMode": "build",
  "closureId": "MAT-C1",
  "journeyId": "desktop-build-reuse-identity",
  "runtimeClass": "source-only",
  "writeSet": [
    "tooling/acceptance/provisioners/desktop_acceptance_build.py",
    "tooling/acceptance/provisioners/desktop_build_stages.py",
    "tooling/acceptance/provisioners/native_desktop_macos.py",
    "tooling/acceptance/core/execution_cost_ledger.py",
    "tooling/acceptance/core/material_executor.py",
    "tooling/acceptance/core/material_gate_runner.py",
    "tooling/scripts/desktop-acceptance-build-probe.py",
    "tooling/acceptance/tests/test_desktop_acceptance_build.py",
    "tooling/acceptance/tests/test_desktop_build_stages.py",
    "tooling/acceptance/tests/test_execution_cost_ledger.py",
    "tooling/acceptance/tests/test_material_gate_runner.py",
    "tooling/acceptance/tests/test_desktop_build_identity_closure.py"
  ],
  "readSet": [
    "apps/desktop/package.json",
    "apps/desktop/src-tauri/Cargo.lock",
    "packages",
    "tooling/acceptance/provisioners/desktop_build_stages.py",
    "tooling/acceptance/tests/test_runtime_source_snapshot.py"
  ],
  "budgets": {
    "focusedCheckSeconds": 300,
    "functionalRunSeconds": 600,
    "cleanupSeconds": 60
  },
  "checks": [
    {
      "id": "MAT-T1-C1",
      "command": "/opt/homebrew/bin/python3.13 -m unittest tooling.acceptance.tests.test_desktop_acceptance_build tooling.acceptance.tests.test_desktop_build_stages tooling.acceptance.tests.test_execution_cost_ledger tooling.acceptance.tests.test_desktop_build_identity_closure tooling.acceptance.tests.test_runtime_source_snapshot",
      "verificationClass": "SOURCE_CHECK"
    },
    {
      "id": "MAT-T1-C2",
      "command": "python3 tooling/scripts/acceptance-infra-boundary-test.py",
      "verificationClass": "STRUCTURAL_CHECK"
    }
  ],
  "doneWhen": [
    "Two identity layers are explicit and never conflated: a full sourceBinding (commit, HEAD tree, whole-workspace digest, canonical worktree hash) is retained for evidence and the PT_BUILD_SOURCE_COMMIT projection guard; a narrower buildInputKey is the only REUSE equality key.",
    "buildInputKey covers the complete Desktop real-input closure: apps/desktop sources and build config, actually referenced packages/* and their manifests/locks, Cargo.lock/rust-toolchain, vite/tauri configuration and generated proto, plus every existing non-source dimension the current receipt hashes: tool binaries/versions, native installations/SDK, build environment configurationDigest, nativeRuntimeHelper bytes, tauriConfig/features, localInputs and frontend/applet identities.",
    "The over-broad whole-repo workspaceDigest is replaced in the REUSE key by a closure-scoped closureDigest (git diff/untracked limited to apps/desktop, packages, model, tooling/distribution and root manifests/toolchain); worktree path/canonicalWorktreeHash stay in the key to prevent cross-worktree receipt sharing under the shared .local state; unrelated uncommitted website/docs/tooling edits do not change buildInputKey (proven on the real worktree: workspaceDigest moved while closureDigest stayed clean).",
    "commit/tree/branch are deliberately RETAINED in the key: apps/desktop/vite.config.ts runs git rev-parse HEAD/abbrev-ref and injects __PT_DEV_BRANCH__/sourceCommit into the bundle, and the active suite-reuse invariant treats embedded HEAD/branch as a real frontend input; a new commit (even docs-only) therefore legitimately invalidates reuse and rebuilds the frontend. Cross-commit reuse via content-based version embedding is a separate architecture decision, not part of MAT-T1.",
    "Any real closure change forces COLD; byte-identical closure still REUSEs; receipt schema is versioned so an old v1 receipt cannot match the new key (one deliberate cold rebuild); binary sha256, frontend output inventory and bundle verification remain required and fail closed.",
    "Build observation ISO buildStartedAt/buildFinishedAt and REUSE/COLD decision are recorded by DesktopAcceptanceBuild and mirrored as desktop-build-timings.json into the current Gate run directory; material_gate_runner.normalize_run_artifact reads that optional document into extract_timings as build-start/build-end, then the costLedger build segment is computed on the same ISO clock without cross-domain subtraction.",
    "A builder-only read-only probe entry (tooling/scripts/desktop-acceptance-build-probe.py --json [--expect VERIFIED_BUILD|COLD_BUILD]) computes buildInputKey and reports REUSE/COLD plus stage timings without running product actions; with --expect it exits 0 only when the observed decision equals the expected value and nonzero otherwise; MAT-T4 uses it for the warm half of the cold+warm pair.",
    "Synthetic tests cover unrelated-path stability, real-input invalidation, tool/SDK/env dimension invalidation, cross-worktree isolation, old-receipt rejection, receipt mismatch fail-closed, TOCTOU drift on closure files, and build timing mapping; test_runtime_source_snapshot still passes; both supported interpreters where applicable.",
    "Infra boundary test remains 9/9 and no business Gate/feature/capability injection is modified."
  ],
  "failureBehavior": [
    "If the closure cannot be proven complete, keep the conservative whole-workspace digest and fail closed rather than risk a stale Desktop build.",
    "If build timings cannot be mapped, omit that segment and mark it unavailable; never fabricate durations or subtract across incompatible clocks.",
    "Any change that touches business injection is split out and returned as BUSINESS_INJECTION_REQUIRED instead of being folded into this Infra task."
  ],
  "updatedAt": "2026-12-11T11:20:00.000Z"
}
```

本切片只交付机制与合成证据，不宣称真实提速；冷/暖构建的实际收益由 MAT-T4 用
Gate 冷运行 + 只读复用探针暖调用的一对 current-source costLedger 观测度量。
