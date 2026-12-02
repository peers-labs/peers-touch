---
kind: pitfall
title: Synchronous application IPC must not wait on the native event loop
status: active
owns:
  - apps/desktop/src-tauri/src/main.rs
  - apps/desktop/src-tauri/src/interface/
related:
  - docs/architecture/platform/client/desktop/runtime.md
referenced-by: []
detected: 2026-11-26
---

# Desktop IPC main-thread blocking

The installed Desktop's native sample showed AppKit's main thread entering the
generated application handler, `messaging_recovery_status`, Station transport,
and `recv_timeout`. Similar synchronous Station calls exist in account, auth,
profile and messaging commands. Periodic recovery and foreground refresh can
therefore delay clicks even when JavaScript and the DOM still respond.
This observation does not establish the cause of every long-suspension symptom.

The single application command dispatcher moves the generated business handler
to Tauri's blocking worker pool. Do not restore direct business execution or
solve this by adding background execution to individual commands. Preserve
device-link admission before scheduling, the original Invoke/ACL/window
identity, and domain-owned identity-transition locks.

Native capabilities marshal AppKit work to the main queue. The two
acceptance-only activation commands are the explicit main-thread exception;
network, storage and lock waits may never be added to that exception.

To detect recurrence, run the command-dispatch source tests and an exact-source
native Journey with a Station request deliberately pending. Observe independent
command completion and UI interaction while the request remains pending; sample
the native main thread and verify no command-to-Station wait there. Verify
unknown commands terminate, native geometry still applies and device-link
create/cancel keeps admission ordering. A JS heartbeat is insufficient proof of
native input responsiveness. Keep semantic and physical-input evidence distinct.
