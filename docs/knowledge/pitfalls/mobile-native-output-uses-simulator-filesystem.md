---
kind: pitfall
title: iOS native evidence must read simulator files and application logs
status: active
owns:
  - tooling/acceptance/gates/mobile/simulator_native_output.py
  - tooling/acceptance/gates/mobile/simulator_social_e2e.py
referenced-by: []
related:
  - docs/client/mobile/acceptance-setup.md
detected: 2026-11-28
owner: Mobile
---

# iOS native evidence must read simulator files and application logs

`simctl launch --stdout/--stderr` interprets paths inside the simulator
filesystem. A host TemporaryDirectory does not contain those output files.
Resolve the device data directory through `SIMULATOR_SHARED_RESOURCES_DIRECTORY`
and read the corresponding device path. Preserve the path spelling passed to
simctl; resolving the host `/var` symlink changes it.

Tauri's iOS Stdout target forwards to the system unified logger. Empty
stdout/stderr files therefore do not imply missing application logs. The
existing session capture also reads unified logs for the launched PID, launch
time range and application subsystem. Filtering only by PID includes WebKit and
Accessibility noise; a bounded tail can then discard worker startup and failure
records. Keep capture failures explicit, redact the bounded reads, and remove
only the capture's device directory after its evidence has been written.

## How to detect a recurrence

Run the original selected Mobile Journey through `acceptance-run.py`. Verify
both clients' native output identity and immutable artifact references. Read
their unified logs and require actual `messaging-lifecycle` startup and stop
records from the bound process; empty files or a manifest role alone are
insufficient. Diagnose missing records before repeating a failed Journey.
