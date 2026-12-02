---
kind: pitfall
title: Mobile archive scope must use the native route transport origin
status: active
owns:
  - tooling/acceptance/gates/mobile/simulator_social_e2e.py
  - tooling/acceptance/gates/mobile/simulator_social_e2e_test.py
  - docs/client/mobile/acceptance-setup.md
referenced-by: []
related:
  - docs/client/mobile/acceptance-setup.md
detected: 2026-12-01
---

# Mobile archive scope must use the native route transport origin

## Symptom

The original native Recovery Journey completed backup, then rejected the fresh
installation before arming its archive observer. Profile, Station, Actor and
device matched; only the engine's `stationOrigin` differed.

## Root cause

The Gate compared the engine origin with the public Station URL.
`authenticated_native_session_inner` obtains its transport origin from
`active_transport_origin`; Messaging uses that same native route address.
The original `station.route.snapshot` already exposes this address as
`binding.transportOrigin`.

## Mitigation

Follow the [native Recovery contract](../../client/mobile/acceptance-setup.md).
Read the existing route snapshot after observing the pending engine. Verify its
selected Station, unique public registry entry and bound Station, then compare
the engine origin with the binding's transport origin.

Do not remove origin comparison, substitute the public URL into the engine,
invent a route, retry a failed route read, or arm before scope qualification.
Only native engine absence permits another read. The one-shot restore capture
and original receiver assertions remain unchanged.

## How to detect a recurrence

```bash
python3 -B -m unittest \
  tooling.acceptance.gates.mobile.simulator_social_e2e_test.RecoveryArchivePendingEngineTests \
  tooling.acceptance.gates.mobile.simulator_social_e2e_test.RecoveryArchiveTailExecutionTests
```

These tests execute the original Gate with distinct public and transport
origins. They reject missing or foreign route bindings, wrong public origins,
duplicate registry entries, different transport ports and failed route reads.
Then run the original `mobile-simulator-recovery-e2e` on the selected remote
Profile. Unit checks alone do not prove native restore or archive preservation.
