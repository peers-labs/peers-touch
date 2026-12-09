---
kind: pitfall
title: Generic credential resolution must preserve Core diagnostics
status: active
owns:
  - tooling/acceptance/core/errors.py
  - tooling/acceptance/core/gate.py
  - tooling/acceptance/core/provisioner.py
  - tooling/acceptance/drivers/native/base.py
  - tooling/acceptance/provisioners/home_station.py
  - tooling/acceptance/provisioners/native_desktop_macos.py
  - tooling/acceptance/tests/test_resource_diagnostic.py
referenced-by: []
related:
  - docs/architecture/engineering/acceptance/execution-budget.md
detected: 2026-10-22
---

# Generic credential resolution must preserve Core diagnostics

## Symptom

A concrete Provisioner can return an opaque credential refusal even when Core
already records the resolver failure and actual environment-variable presence.
An ordinary command failure can also carry an unusable owner `__main__` when
its Gate is executed as a script.
The generic Profile/source lease owner can independently discard its actual
failure when converting a lease exception to BlockedError.

## Root cause

Home Station copied Core's generic CredentialRef loop. Its override raised a
new BlockedError without a diagnostic, so improving the canonical Core owner
did not reach this business Provisioner.

## Mitigation

Home Station inherits the Core resolver. Concrete overrides are reserved for
different, business-owned credential sources; they must preserve their actual
observations and the canonical safe-redaction contract.
Ordinary Gate failure ownership uses the actual `run` implementation file and
Gate class, so script invocation does not erase the source location.
Canonical lease conversion records the acquired/failed result and safe
configured target fields. A remote handshake timeout leaves source verification
`NOT_EVALUATED`; it does not establish a remote holder or source mismatch.
Profile resolution consumes Machine Dev's effective `profile.profile`, including
an explicit operation target. The shared `binding.profile` remains registration
metadata and must not override the target's file, identity or allocated ports.

## How to detect a recurrence

Run:

```bash
python3 -m unittest tooling.acceptance.tests.test_resource_diagnostic
python3 -m unittest tooling.acceptance.tests.test_profile_bindings
```

The Home Station case must retain owner `environment-provisioner:home-station`
and the observed absence of the required variable. Review any concrete
`_resolve_credentials` override for a real source difference; copying the
generic CredentialRef loop creates a second owner.
The actual subprocess script case must retain its absolute source path and
`ScriptGate` identity through the ordinary command failure report.
The real subprocess handshake timeout must survive Runner sealing and Reporter
projection with no missing diagnostic fields, failed lease acquisition and
unevaluated source verification. Product proof remains `UNPROVEN`.
Station health probes must retain their actual endpoint, HTTP status or safe
exception type/cause/errno, and timeout. A boolean alone discards the evidence
needed by the concrete Provisioner. Native Tauri consumes the same Core probe
and records the assigned service, Profile, deployment and recovery action.
Health failure before attestation leaves source identity `NOT_EVALUATED`;
it cannot establish source drift or a missing device. Real loopback HTTP and
connection-refusal regressions must survive Runner sealing and Reporter
validation without recording response bodies or private headers.
Native input refusals must retain the actual operation, mode/isolation
observation, expected capability and `native-input-policy` recovery action.
`NativeInputBlocked` requires this owner-produced diagnostic at construction.
The real semantic adapter refusal must survive command reporting, Runner
sealing and Reporter verification while remaining `BLOCKED/UNPROVEN`.
Missing or invalid input declarations are not evidence of missing hardware.
A Station Profile cannot supply an isolated desktop GUI session.
The committed disposable Actor password is public fixture data. Home Station
retains its CredentialRef and login value without passing that exact public
value to global substring redaction. Private Profile passwords, Provider keys
and Core credentials still use the unchanged safe-redaction contract.
Run `tooling.acceptance.tests.test_home_station_credentials` to verify public
fixture recognition, private-password redaction and short private-value denial.
macOS operator-focus refusal must likewise retain the observed frontmost PID
or bounded Accessibility probe failure, without private window titles. The
recovery keeps the same semantic Cell and non-interference assertion.
