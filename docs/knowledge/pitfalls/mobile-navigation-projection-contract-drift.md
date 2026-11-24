---
kind: pitfall
title: Mobile navigation scope must follow the production projection
status: active
owns:
  - tooling/acceptance/provisioners/mobile_simulator.py
  - tooling/acceptance/gates/mobile/simulator_runtime_binding.py
  - tooling/acceptance/gates/mobile/simulator_runtime_binding_test.py
  - tooling/acceptance/gates/mobile/simulator_lifecycle_e2e.py
  - tooling/acceptance/gates/mobile/simulator_lifecycle_e2e_test.py
  - tooling/acceptance/tests/test_mobile_simulator_provisioner.py
related:
  - docs/architecture/platform/client/mobile/northstar-realignment/design.md
  - apps/mobile/src/app/navigation/navigationStore.ts
referenced-by: []
detected: 2026-11-24
owner: Mobile Team
review-cadence: on-change
---

# Mobile navigation scope must follow the production projection

## Symptom

The original mixed-client same-Station Chat Journey reached a qualified native
Desktop Cell, then blocked with `Mobile navigation scope is invalid` while
binding its iOS client. No Chat assertion ran.

## Root cause

`readMobileNavigationProjection` includes the Messages and Moments pane
identities. The parent capability sanitizer and child binding validator still
accepted only the older navigation fields. The standalone lifecycle validator
also omitted the Moments pane. Synthetic fixtures repeated those old shapes,
so they could pass while rejecting the actual production projection.

The projection and pane types remain owned by
[`navigationStore.ts`](../../../apps/mobile/src/app/navigation/navigationStore.ts).
Acceptance adapters consume that contract; they must not redefine navigation
state or strip current pane identities to make a binding pass.

## Mitigation

The existing parent, child and lifecycle boundaries preserve the current pane
fields and validate their closed values. Exact field-set validation still
rejects missing and unknown fields, and malformed pane values remain failures.
No optional legacy shape or default pane is accepted.

`simulator_runtime_binding_test` exercises both real scope validators against
the same current projection and checks every pane combination, missing fields,
invalid values and an extra field. Provisioner and lifecycle fixtures use that
same production shape.

## How to detect a recurrence

```bash
.local/acceptance/python-venv/bin/python -m unittest \
  tooling.acceptance.gates.mobile.simulator_runtime_binding_test \
  tooling.acceptance.gates.mobile.simulator_lifecycle_e2e_test \
  tooling.acceptance.tests.test_mobile_simulator_provisioner
```

After these source checks, run the original mixed-client Journey through
`acceptance-run.py` with the selected native Cell and explicit iOS resources.
Passing scope validation is not message-delivery or formal product proof.

## Crosswalks

- [Mobile north-star design](../../architecture/platform/client/mobile/northstar-realignment/design.md)
  owns pane selection and return behavior.
- [Suite runtime reuse](../invariants/acceptance-suite-runtime-reuse.md)
  keeps client binding and authentication at the Suite boundary.
