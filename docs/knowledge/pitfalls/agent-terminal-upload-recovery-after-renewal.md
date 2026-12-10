---
kind: pitfall
title: Agent terminal upload recovery after lease renewal
status: active
owns:
  - apps/desktop/src-tauri/src/application/desktop_executor_worker/
  - apps/desktop/src-tauri/src/application/agent_turn/mod.rs
  - packages/client-capability-core/
related:
  - ../../architecture/domains/agent/modern-chat-agent/design.md
  - ../../architecture/domains/agent/modern-chat-agent/decisions.md
detected: 2026-11-29
owner: Peers-Touch Agent Team
review-cadence: on-change
---

# Agent terminal upload recovery after lease renewal

## Symptom

A ToolCall displayed Succeeded, but its Turn remained running after
`agent.turnArtifactUploadFailed`. Subsequent worker ticks reported
`CLIENT_CAPABILITY_AUTHORITY_MISMATCH`.
After live recovery was restored, the same Journey instead reached repeated
`agent.turnArtifactUploadCompleteFailed` errors.

## Root cause

The executor committed its terminal receipt before submission and original
artifact upload. Upload failure left that receipt durable without advancing the
pull cursor. Live redelivery applied the renewed execution lease to the original
envelope before entering receipt recovery; only startup reached recovery.
The original upload entry reused already-linked images but re-uploaded other
tool-source artifacts. After part of a multi-artifact upload completed, recovery
created another object for an already-linked immutable original. Station's
original-copy contract correctly refused that replacement.

## Mitigation

### What was done in code

The live execution thread first asks the fenced executor whether the original
ledger contains an identical terminal receipt. Startup and live redelivery
derive the same retired receipt lease, then use the existing fenced consume and
signed submission path. Current actor/device and logical Station identity remain
mandatory. Upload stays in the owned execution thread; the supervisor continues
polling. Submission failure retains the original receipt and cursor.
The original artifact upload entry now reuses the scope-verified Station copy
for images and tool-source artifacts alike. Still-unlinked originals retain the
existing upload path. Ordinary mutable workspace files are unchanged; neither
Station's immutable-object check nor the original-source validation is relaxed.

### What guards against regression

`terminal_upload_failure_recovers_after_renewal_without_another_effect` checks
two failed terminal submissions, recovery under a renewed lease, an unchanged
durable result and exactly one effect. It also rejects recovery after expiry.
`live_terminal_recovery_refuses_missing_prepared_and_conflicting_records`
checks that missing, PREPARED, changed-envelope and foreign identity cases cannot
use terminal recovery.
`linked_tool_originals_reuse_verified_station_copy_without_reupload` drives the
public Rust upload entry repeatedly for JSON, CSV, WAV and PNG. It requires the
same verified artifact response and no multipart or completion request, even
without a local file. `linked_original_reuse_preserves_tool_scope_and_mutable_file_boundary`
rejects a changed request source and prevents unlinked or mutable files from
using that reuse path.

## How to detect a recurrence

Run from `apps/desktop/src-tauri` with isolated test storage:

```bash
cargo test --manifest-path ../../../packages/client-capability-core/Cargo.toml \
  fenced_executor::
cargo test --bin peers-touch-desktop application::desktop_executor_worker::
cargo test --bin peers-touch-desktop application::agent_turn::
```

Then run the original native MCP media Journey and inspect receipt retention,
original upload, Turn settlement and cleanup. Source tests alone do not prove
real upload or product closure.

## Crosswalks

The accepted MCA-D19A decision separates result settlement from tool execution.
An unknown or PREPARED request must never become executable merely because
receipt recovery is available.
