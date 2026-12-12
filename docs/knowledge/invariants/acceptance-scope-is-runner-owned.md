---
kind: invariant
title: Acceptance scope belongs to the runner that executes it
status: active
owns:
  - tooling/scripts/acceptance-run.py
  - tooling/acceptance/core/e2e_preflight.py
  - tooling/acceptance/core/requirement_scope.py
  - tooling/acceptance/core/gate.py
  - tooling/acceptance/gates/chat/native_support.py
  - tooling/acceptance/tests/test_e2e_preflight.py
  - tooling/scripts/acceptance-gap-detect.py
  - tooling/scripts/review/
  - tooling/make/acceptance.mk
  - tooling/make/review.mk
referenced-by:
  - docs/architecture/engineering/development-workflow/decisions.md
related:
  - docs/architecture/engineering/development-workflow/design.md
  - docs/architecture/engineering/acceptance/design.md
  - docs/architecture/engineering/acceptance/e2e-execution-hook.md
detected: 2026-10-14
---

# Acceptance scope belongs to the runner that executes it

## What must hold

The Acceptance runner resolves its explicit Gate, Plan, completion, or full
selection before creating a run. Ordinary requests without those selectors
compile the current change's unit scope through the existing impact planner.
Global product coverage requires an explicit request. Topology groups are
relations, scale hints are advisory, and user resource maxima are hard limits.
The default and diff-selector entries use the existing Planner; `--gate`
narrows that projection or an explicit plan and cannot replace it with Catalog
selection. Declared prerequisites remain required and must belong to the plan.
Standalone manual Gate selection remains explicit. The exact entry contract
is defined in `acceptance/design.md §1`, principle 10.
An empty or invalid selection fails before Gate execution; for explicit plans
and fixed Sessions it fails closed, while ordinary incremental selection with
no affected Gates returns a skip without allocating resources, publishing a run
or claiming PASS. The Gap Detector resolves changed paths plus its explicit or
canonical Plan and run inputs directly.
Formal Plan Version selection names the closure and real Git range explicitly;
staged, unstaged and untracked changes cannot disappear from drift checks.
Explicit paths only validate that range. An empty obligation set is
`NOT_APPLICABLE`, never `PROVEN`; declared Feature owners missing Registry
mapping remain `UNPROVEN` with `BUSINESS_INJECTION_REQUIRED`.
The Gap Detector also rebuilds the selected mode's prerequisite closure from
the current formal plan. A cached projection cannot replace those obligations;
`candidate_gates` records diff impact and does not prove completion or full scope.
Submit passes the generated Plan and its CI Runner's exact emitted ArtifactRef
to Reporter. The final Gap Detector uses that Plan and the explicitly supplied
complete original Run, or the current CI Run if none was supplied. Invalid
explicit proof blocks submission; latest pointers do not bind submit inputs.
Gap's historical proof check cannot replace Runner's current-input and
prerequisite validation for fixed-session reuse.

No separate Acceptance Admission state, adapter, Development Session, task
record, or Hook receipt may select or authorize the scope. Functional
readiness remains a workflow ordering rule and must not be manufactured by
formal proof.

The runner's E2E preparation follows the resolved dependency graph before
resource allocation. Implementation references never dispatch another Gate.
Independent entries recheck the same source-bound selection; preparation
is a work description, not authorization. Gaps return to their original owner.
The exact declaration and preview contract belongs to `e2e-execution-hook.md`.

Reverse impact traverses only affected roots. Forward prerequisite closure
must not make shared auth/config consumers all become affected roots.
Missing mapping/injection remains an explicit gap. Spatial cycles are legal;
only authored temporal/proof edges enter the execution DAG. A smaller Case
cannot publish the complete original Gate's PASS. Frozen matrix accounting
keeps execution, valid original proof and accounted outcomes separate.

## Why this is non-negotiable

A generic admission wrapper duplicates the actual runner's selection logic and
can validate a synthetic scope before the runner has resolved the real Plan.
Keeping scope ownership at the execution owner removes that split without
weakening Gate assertions, current-source evidence, or runtime admission.

## How to verify

- `python3 tooling/scripts/acceptance-run-test.py` passes.
- `python3 -m unittest tooling.acceptance.tests.test_e2e_preflight` verifies
  manual execution, owner repair, child scope, mode separation and pure preview.
- `python3 tooling/scripts/acceptance-gap-detect-test.py` passes.
- `python3 tooling/scripts/acceptance-flow-consistency-test.py` verifies real
  formal CLI selection, staged drift, frozen baselines, Make forwarding,
  empty obligations and missing business injection in independent Git repos.
  Submit cases use the real Reporter, reject missing or incomplete original
  proof, and preserve complete obligations beyond the current CI tier.
- `rg -n 'acceptance[_-]admission|require_acceptance_admission' tooling`
  finds no live implementation or import.
- Broad Acceptance with no executable selected Gate fails before a run begins.
- `python3 -m unittest tooling.acceptance.tests.test_requirement_scope` verifies
  unit defaults, impact closure, cycles, hard maxima and platform proof isolation.
- Real incremental CLI tests use an independent Git fixture: unchanged Gates
  do not execute, declared dependencies do, empty diffs allocate no evidence,
  and Gate filtering cannot expand a plan. Fixed-session selectors cannot be
  combined with diff selectors.

## Crosswalks

- DWF-D46 removes auxiliary workflow state from ordinary and formal admission.
- Acceptance Infra still owns Gate execution and evidence semantics.
