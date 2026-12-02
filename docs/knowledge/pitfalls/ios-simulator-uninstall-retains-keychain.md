---
kind: pitfall
title: iOS Simulator uninstall does not clear Keychain
status: active
owns:
  - tooling/acceptance/provisioners/mobile_simulator.py
  - tooling/acceptance/tests/test_mobile_simulator_provisioner.py
  - tooling/acceptance/gates/mobile/simulator_social_e2e.py
  - tooling/acceptance/gates/mobile/messaging_journey.py
  - tooling/acceptance/gates/mobile/messaging_journey_test.py
  - tooling/acceptance/gates/station_access/
  - tooling/acceptance/environments/chat-mixed-native.yaml
  - tooling/acceptance/environments/station-access-native.yaml
  - apps/mobile/src-tauri/src/domain/crypto/identity_keys.rs
referenced-by: []
related:
  - docs/architecture/engineering/acceptance/design.md
  - docs/knowledge/invariants/acceptance-suite-runtime-reuse.md
  - docs/knowledge/invariants/mobile-session-device-identity.md
detected: 2026-10-17
---

# iOS Simulator uninstall does not clear Keychain

## Symptom

Independent Mobile Acceptance runs selected the same machine-global iOS
Simulator and treated application uninstall as a complete client-storage
reset. That lifecycle could not prove a fresh installation because secure
storage may survive uninstall in the Simulator Keychain.

## Root cause

`simctl uninstall` removes the application container but does not reliably
remove Keychain state from a reused Simulator. The Provisioner selected fixed,
machine-global Simulator devices across independent runs, so application
uninstall was not a storage-isolation boundary.

Suite-scoped client reuse remains valid within one declared Suite Runtime.
Independent runs may explicitly share a resource ID, but must not describe its
retained storage as fresh.

## Mitigation

### What was done in code

- Base, selected-client and layout Provisioners consume explicit Profile
  assignments through the canonical Machine Dev owner.
- A Profile's fresh-data requirement rejects previously used or unknown devices.
  Explicit creation produces an empty device; exact reset requires its own
  impact/decision and actual provider/data readback.
- Installation preserves app data and Keychain. Suite cleanup releases sessions
  and locks while retaining devices and contents. Detach is not deletion.
- Same-Station Chat and Social use the parent's retained preset Actor seed.
  A random per-run seed combined with a retained Messaging certificate fails
  Actor continuity. Native acceptance import permits only absent or identical
  seeds and refuses a different retained identity. Keep already affected
  devices and their data; an unrecoverable seed requires an explicitly created
  empty pair through Machine Dev, then stable seed reuse across Gates.
- Retained native cursors and consumer epochs also require retained Station
  queue lanes, device enrollment and sessions. Same-Station Mobile setup and
  cleanup must not invoke the global Desktop fixture reset. Prepare accepted
  contacts through the existing contact owner and reset recovery relationships
  only for the selected pair, keeping the target check and live reset lease.
- Same-Station mixed Desktop/Mobile preparation follows the same retention
  rule. Desktop identity files and Mobile imports consume the original preset
  Actor fixture; a new Desktop storage directory does not authorize a new seed.
  Gate-specific actor bindings must match the retained device's actual actor.
- Retained access may return `ACCESS_DECISION_STATE_GRANTED` from the original
  access-start action. The shared Messaging Journey must verify that returned
  session against the selected Station and Actor, then use its existing Shell
  activation. Submitting login again has no current login Gate and fails with
  `acceptance.mobile.accessGateNotReady`. A missing or foreign retained session
  remains a failure; login is used only when the decision still requires it.
- The Station Access authentication Journey first verifies any retained
  session, logs out that session with `draftDisposition: retain`, then records
  the actual unauthenticated scope before password login. Its original
  pre-authentication assertion remains mandatory. Scope-isolation logout also
  retains drafts.
- Recovery's replacement Alice is a separate archive-phase installation
  admitted through Machine Dev. It must not be Bob, a reinstalled retained
  device, or another participant in the retained-identity preparation loop.
  Freeze the source's persisted message/event/head fields before backup; consume
  the destination's committed one-shot observation before activation/live
  replay. A post-sync transcript or a freshness boolean cannot replace this
  storage and provider evidence.
- Run-created archive devices and disposable mixed Desktop enrollments also
  belong to their original Journey owner. After the final receiver capture,
  revoke only that exact enrollment before releasing its session and deleting
  its run storage or Simulator. A failed restore still retires its known
  destination. A missing enrollment requires authoritative absence; it must
  not select a retained device instead. Revocation failure remains failed
  cleanup. Stopping the process or deleting a Simulator alone leaves an active
  Station device that cannot replenish its exhausted MLS KeyPackages.

### What guards against regression

`MobileSimulatorProvisionerTests` forbids direct per-run creation and uninstall,
and requires shared-content projections and release-only cleanup. Native/data
proof separately verifies preserved Keychain and explicit reset effects.
The single-Station fixture regressions forbid global reset at preparation and
cleanup. The relationship fixture regression runs its actual SQL against
retained queue/device rows and an unrelated Actor pair, and verifies rollback
when scoped cleanup is incomplete.
The shared Messaging Journey regressions cover already-granted access without
another login, reject missing/foreign retained sessions, and retain the
original unauthenticated login and runtime activation checks.
Station Access regressions execute the original mixed preparation, seed reader
and authentication owner. They reject global actor reset, identity drift,
foreign retained sessions and draft discard while preserving the authentication
Journey's unauthenticated precondition.

## How to detect a recurrence

```bash
rg -n '_create_isolated_ios|simctl", "(create|delete|uninstall)"' \
  tooling/acceptance/provisioners/mobile_simulator.py
```

The search must return no matches.

```bash
PATH="$PWD/.local/acceptance/python-venv/bin:$PATH" \
  python3 -m unittest \
  tooling.acceptance.tests.test_mobile_simulator_provisioner \
  tooling.acceptance.gates.mobile.messaging_journey_test \
  tooling.acceptance.gates.station_access.provisioning_contract_test \
  tooling.acceptance.gates.station_access.scope_isolation_e2e_test
```

Run the selected resource native Gate. Its provider/data oracle must distinguish
retained sharing, explicit fresh creation/reset and physical deletion. A released
lease or a missing app container does not prove Keychain erasure.

The archive-tail and mixed-client regressions require exact-device retirement
after receipt capture and before runtime release, including failed restore and
failed retirement. Preset-actor release tests reject foreign actor/Station
bindings and any changed retained device status. Run the original native
Recovery and mixed Gates to prove actual Station enrollment release.

## Crosswalks

- `docs/knowledge/invariants/acceptance-suite-runtime-reuse.md`
- `docs/knowledge/invariants/mobile-session-device-identity.md`
