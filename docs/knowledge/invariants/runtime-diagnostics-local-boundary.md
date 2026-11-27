---
kind: invariant
title: Runtime diagnostics must preserve local observation boundaries
status: active
owns:
  - apps/desktop/src/kernel/runtimeDiagnostics
  - apps/desktop/src/components/LogsTab.tsx
  - apps/desktop/src-tauri/src/infrastructure/runtime_diagnostics/
  - apps/desktop/src-tauri/src/application/runtime_diagnostics.rs
  - apps/desktop/src-tauri/src/application/system/mod.rs
  - apps/desktop/src-tauri/src/interface/tauri_commands/runtime_diagnostics.rs
  - apps/desktop/src-tauri/src/interface/command_dispatch.rs
  - apps/desktop/src-tauri/src/application/station_runtime/client.rs
  - apps/desktop/src-tauri/src/infrastructure/logger/
  - tooling/acceptance/gates/desktop/runtime_diagnostics_e2e.py
  - tooling/acceptance/gates/desktop/settings_preferences.py
referenced-by: []
related:
  - docs/architecture/platform/client/desktop/runtime-diagnostics.md
  - docs/knowledge/pitfalls/desktop-ipc-main-thread-blocking.md
detected: 2026-11-27
owner: Client Platform
review-cadence: on-change
---

# Runtime diagnostics must preserve local observation boundaries

The [Desktop diagnostic contract](../../architecture/platform/client/desktop/runtime-diagnostics.md)
owns the policy and resource limits. Any change to the named paths must keep
recording independent of business waits, preserve explicit operation identity,
and leave unavailable observations visible.

A recent click is insufficient evidence that a background request belongs to
that click. A generic SDK event is insufficient evidence of panic capture.
A sample completed after recovery is useful only when its stack was collected
during the fault. These mistakes can produce plausible diagnostic reports that
point to the wrong operation or claim a missing capture succeeded.

Settings log-resume verification exposed a persisted first record disappearing
from incremental reads. The linked contract owns the line-boundary rule;
changing a byte cursor must not silently discard a complete new record.
The Native resume action also exposed a fresh record being evicted by other
runtime logs before the next periodic read. The linked contract owns immediate
resume reading and the bounded-history limit. Preserve that action at the page
owner; neither enlarge the buffer nor reinterpret a filter as full-file search
to satisfy a single fixture.

The same executable's offline export must remain available before Profile,
Station, window and SDK initialization. It exports this component's saved
records under the original limits; a stalled WebView must not be needed to
flush or read them. No ambient SDK setting may enable cloud upload or add
business payloads to this store.

To verify a change:

- Run `pnpm --dir apps/desktop exec vitest run src/kernel/runtimeDiagnostics.test.ts`;
  the active-event test must distinguish user action from later background work.
- Run `cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml --test runtime_diagnostics -- --test-threads=1`;
  pressure, rotation, context restoration and private export must remain covered.
- Run the `runtime_diagnostics_requests` integration target; EOF, body errors,
  abandonment and transport failures must have distinct, non-duplicated terminal
  records. A zero-length read is not EOF. Owned worker metadata must remain linked
  without retaining request or response contents.
- Run `cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml log_tail_tests`.
  Incremental resume and a bounded snapshot beginning at a newline must retain
  their first complete record; oversized and truncated files remain covered.
- Execute `desktop-runtime-diagnostics-native-e2e` through the original Runner.
  Require the fault's application stack, a Fatal event tagged by the panic
  integration, and matching original command IDs. Export during the JS stall
  and retain the native observer's distinct response ages.
- Review SDK filtering, no-follow file access, live-writer retention and
  cleanup against the linked contract. Unit tests and development checks do
  not replace current-source Native Acceptance proof.
