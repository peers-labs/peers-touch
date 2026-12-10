# Native browser backend

This module owns macOS WKWebView objects on the AppKit main thread. The original
`application/browser` registry owns session/tab identity, control and generation.
It is also the only Agent browser execution owner.

`macos.rs` handles view creation, frame synchronization, Promise evaluation,
snapshots and confirmed data-store deletion. Session tabs share an isolated UUID
store. `geometry.rs` fences stale mounts/detaches and expired heartbeats.
`delegates.rs` maps navigation, popup, dialog and crash callbacks.
`dialogs.rs` retains native sheets/completion blocks and one-shot Agent responses.
`input.rs` enforces original human control and forwards browser chrome shortcuts.
`page_bridge.js` records bounded untrusted diagnostics and reversible DOM edits.

No native page receives the shell's Tauri IPC. Cancellation cannot claim arbitrary
JavaScript termination through WebKit's public stop-loading API; the browser owner
retains an unknown outcome until explicit reload. Hidden views cannot be captured
as product screenshot proof.

Governing contract: `docs/architecture/domains/agent/task-workbench/embedded-browser-design.md`.
