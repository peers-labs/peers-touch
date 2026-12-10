---
kind: pitfall
title: iOS Simulator uninstall does not clear Keychain
status: active
owns:
  - tooling/acceptance/provisioners/mobile_simulator.py
  - tooling/acceptance/provisioners/native_tauri_embedded_webdriver.py
  - tooling/acceptance/tests/test_native_preset_actor_identity.py
  - tooling/acceptance/tests/test_mobile_simulator_provisioner.py
  - tooling/acceptance/gates/mobile/simulator_social_e2e.py
  - tooling/acceptance/gates/mobile/simulator_settings_e2e.py
  - tooling/acceptance/gates/mobile/simulator_settings_e2e_test.py
  - tooling/acceptance/gates/social/same_station_mobile_desktop_e2e.py
  - tooling/acceptance/gates/social/test_same_station_mobile_desktop_e2e.py
  - tooling/acceptance/gates/mobile/messaging_journey.py
  - tooling/acceptance/gates/mobile/messaging_journey_test.py
  - tooling/acceptance/gates/agent/mobile_agent_journey.py
  - tooling/acceptance/gates/agent/mobile_agent_journey_test.py
  - tooling/acceptance/provisioners/mobile_search.py
  - tooling/acceptance/provisioners/mobile_social_identity.py
  - tooling/acceptance/provisioners/preset_actor.py
  - tooling/acceptance/tests/test_preset_actor_identity.py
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
- The preset Actor fixture owner initializes a protected identity once when the
  canonical Access client verifies that Station has no Actor identity authority.
  It derives the actual Ed25519 fingerprint, validates and syncs the private
  staging fixture, and publishes the complete directory atomically. Concurrent
  initial preparers consume the same published identity. An established
  authority without its retained key still requires the matching reviewed
  import; failed or invalid imports never fall back to generation. This
  preparation does not overwrite a retained device key or prove enrollment.
- Mobile Agent directory and Turn Suites consume that same parent identity
  capability before login. The Search provisioner binds Alice to its selected
  iOS session and Bob to its selected Android session. A foreign role, device,
  Evidence Run or provisioning epoch fails before private seed access.
  The Gate neither generates a per-run seed nor receives the retained secret.
- Station-bound settings consume that same protected preset seed. Their
  preparation and cleanup retain Station Actor/device/queue continuity; the
  lifecycle Fixture's global reset is not a settings Fixture operation.
  Reusing a Simulator after the global reset leaves a retained local device
  certificate pointing at a deleted Station enrollment, so later Chat may
  fail its peer-key preparation before reaching the actual Journey.
- Device preferences are local to the device **and** scoped to Station/Actor.
  Authenticate before capturing either device's baseline. Arm restoration only
  immediately before a mutation; an authentication failure must not write an
  unauthenticated default snapshot. Restore and read back the first device's
  preferences before the second same-account login replaces its write
  admission. Once a replacement login is granted, shared Profile/Notification
  cleanup belongs to that session even if its runtime readiness later fails.
- Retained native cursors and consumer epochs also require retained Station
  queue lanes, device enrollment and sessions. Same-Station Mobile setup and
  cleanup must not invoke the global Desktop fixture reset. Prepare accepted
  contacts through the existing contact owner and reset recovery relationships
  only for the selected pair, keeping the target check and live reset lease.
- Same-Station mixed Desktop/Mobile preparation follows the same retention
  rule. Desktop identity files and Mobile imports consume the original preset
  Actor fixture; a new Desktop storage directory does not authorize a new seed.
  Gate-specific actor bindings must match the retained device's actual actor.
- Native Desktop fixture preparation also reuses the original Station/Actor
  identity. A disposable Station reset removes enrollment authority; it does
  not authorize a new random seed in the next temporary Desktop directory.
  Resolve the protected preset fixture after reset and before launch, then copy
  it into each client's owned identity directory. Same-actor clients copy the
  same seed. Register cleanup before copying and preserve the machine fixture.
  Otherwise one Desktop registration replaces the expected test identity and
  blocks later iOS preparation. The observed Bob enrollment at
  `2026-12-09T10:28:51.927651Z` matched that run's Desktop login and differed from
  the retained fixture. Identity mismatch remains a failure; do not replace
  metadata or import another seed to silence it.
- Same-Station private Social must prepare both native recovery pools before
  the first publication Scenario. Reuse the original cross-Station Desktop
  recovery preparation and the Mobile backup fixture once at Suite scope.
  The Desktop test fixture commits a real new recovery revision; Recovery keeps
  previous immutable revisions. Omitting this preparation leaves the disposable
  Desktop without its current recovery master and can make recipient readiness
  fail. Do not use a global Station reset to obtain those keys.
- The mixed Social Gate's shared wait retries observation exceptions. A
  publication refusal raised inside its predicate is therefore swallowed and
  eventually reported as a readiness timeout. Return the authoritative
  terminal snapshot from the predicate and reject outside the wait, for both
  preparation and submission. Keep the real composer actions and canonical
  post checks. Regression coverage must invoke the actual shared wait and
  require the exact error after one terminal observation.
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
Preset identity regressions derive real fingerprints and verify first
publication, concurrent preparation, unchanged cross-Gate reuse, established
authority refusal, and removal of staging after failed publication.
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
  tooling.acceptance.tests.test_native_preset_actor_identity \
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
