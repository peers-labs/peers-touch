---
kind: pitfall
title: Complete Recovery must not inherit the outage timeout
status: active
owns:
  - tooling/acceptance/provisioners/mobile_simulator.py
  - tooling/acceptance/tests/test_mobile_social_identity.py
related:
  - docs/architecture/engineering/acceptance/execution-budget.md
  - docs/knowledge/pitfalls/ephemeral-parent-operation-original-work-deadline.md
detected: 2026-11-30
owner: Mobile Acceptance
---

# Complete Recovery must not inherit the outage timeout

## Symptom

The original native Recovery Journey completed its Cancel probe and visible
backup, then was cancelled while opening the fresh archive destination. The
outer result reported an ephemeral request timeout and failed quiescence.
The installed native image had no matching crash report.

## Root cause

The Direct provisioner selected a 720-second channel limit because Recovery
also uses the Station outage capability. Its single parent operation includes
the complete Journey and archive tail; the Catalog already declared 3600
seconds for that command. Without an execution budget, the Core uses the
channel limit as the request's upper bound, so it cut this operation short.

## Mitigation

The existing provisioner reads Recovery's channel timeout from its original
Catalog entry. The child can request only `run_recovery_journey`, and the
parent rejects a second invocation. The Runner's command protection remains
in force. Budgeted runs still bind their original absolute work end; other
channels retain their own operation limits. No product wait or assertion changes.

## How to detect a recurrence

Run `python3 -m unittest tooling.acceptance.tests.test_mobile_social_identity`
and `python3 -m unittest tooling.acceptance.tests.test_launch_work_budget`.
The factory regression requires the declared Recovery timeout and one complete
parent operation; the broker tests retain expired-work and no-extension checks.
Then run the original `mobile-simulator-recovery-e2e` Journey against current
native source. Source tests alone do not prove archive restoration or cleanup.
