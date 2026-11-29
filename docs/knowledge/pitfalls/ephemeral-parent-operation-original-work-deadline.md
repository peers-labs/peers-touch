---
kind: pitfall
title: Parent operations must use the original Gate work deadline
status: active
owns:
  - tooling/acceptance/core/launch_context.py
  - tooling/scripts/acceptance-run.py
  - tooling/acceptance/tests/test_launch_work_budget.py
related:
  - docs/architecture/engineering/acceptance/execution-budget.md
  - docs/knowledge/pitfalls/ephemeral-gate-cleanup-reset-lease-projection.md
detected: 2026-11-29
owner: Acceptance Infra
---

# Parent operations must use the original Gate work deadline

## Symptom

Architecture review found that a whole parent-owned Journey would be capped by
the context's unrelated single-request limit. Merely increasing that limit
would still let later requests compute a fresh allowance after preparation
had already consumed part of the Gate's work. This was a source-level
integration gap, not a measured product timeout.

## Root cause

The broker knew only child deadlines and its per-request limit. It did not
receive the absolute work end already fixed by the original Runner.

## Mitigation

`prepare_gate_launch_context` returns the context before the fallible binding.
The Runner takes cleanup ownership, then binds the existing
`GateExecution.ends["work"]` once in `launch-work-bind` before sealing; the Core
broker consumes that same end for every request. Binding rejection or the
original work alarm must still reach the Runner's context cleanup.
The exact calculation and unchanged transport/cleanup boundaries are owned by
`execution-budget.md`, not by concrete Provisioners or this knowledge entry.

Already elapsed bindings must remain elapsed. Rebinding, replacing the end with
`now + workSeconds`, or using an expired work token for cleanup recreates the
failure. Unbound callers retain the original request limit.

## How to detect a recurrence

```bash
python3 -B -m unittest -v tooling.acceptance.tests.test_launch_work_budget
```

The tests execute the real preparation helper and broker with synthetic
handlers. They check request/Gate clamping, repeated requests, expired work,
child-clock translation, cancellation, unchanged exit tails, foreign Gate
rejection, binding rejection/work-alarm cleanup ownership, and the original
Runner call site. They do not qualify any
concrete handler's nested waits, native input, or product report publication.
