---
kind: pitfall
title: Interrupted native console cleanup retains registered actor obligations
status: active
owns:
  - tooling/acceptance/core/lease.py
  - tooling/acceptance/provisioners/native_desktop_macos.py
  - tooling/acceptance/tests/test_profile_lease.py
  - tooling/acceptance/tests/test_native_desktop_macos.py
related:
  - docs/architecture/engineering/acceptance/decisions.md
detected: 2026-12-09
owner: Acceptance Infra
---

# Interrupted native console cleanup

An original macOS business child finished its assertions and cleanup, but its
parent was interrupted before publishing the Gate result and releasing the
Native Cell. The console record retained the already exited qualifier. An
actorless-only recovery refused that record, while a fresh Cell stop could
delete a LEASED state without checking its console obligation.

The original console owner now recovers only a matching original reference,
file device/inode and free OS lock after owner exit. Every registered actor
must have an exact positive integer PID binding and that process must be absent.
Pending, malformed, live or reused PID bindings remain fenced. Recovery never
sends a termination signal, and its durable record retains the exited bindings.
Failed persistence restores the original record.

A fresh Cell stop reads matching durable console cleanup before retiring an
interrupted shared-console state. The live owner retains its lease object until
Cell state deletion succeeds, so a failed deletion remains retryable.

## How to detect a recurrence

Run the original `NativeConsoleRecoveryTests`, `ProfileLeaseTests` and
`test_native_desktop_macos` suite. Check live/pending/unknown bindings, reference
drift, durable-write failure and both LEASED/CLEANUP_FAILED state refusal.
Recovery evidence does not replace an interrupted parent Gate result; repeat
the original Gate to obtain a complete current-source result.
