# Managed task browser

`mod.rs` owns tabs, control lease and observation generations for native WebKit and
explicit CDP consumers. `embedded_browser` owns AppKit views; `debug_tools.rs`
executes diagnostics and edits against the same tab.
Agent tools and the user panel use this same session; no second browser is launched
for takeover. `agent_tools.rs` validates the signed task/device/session scope and
reports the original Station browser-session projection.

The Desktop `browserSessions` store owns the local create/close lifetime through
`browserSessionLifetime.ts`. Close retires pending creation before awaiting IPC.
A late worker or Station registration is cleaned by that original creation,
and close waits for its cleanup. A published creation and its close never both
remove the same worker. Older inventory reads cannot restore a retired session,
and late cleanup cannot clear a replacement session or its selected tab.
Registration and control leases continue to belong to Station; these local
fences do not create another session identity or lease owner. Cleanup failure
returns `BROWSER_SESSION_CLEANUP_FAILED` with the original failures.

`agent_execution.rs` consumes the original worker stop signal and signed deadline.
A stopped CDP future releases its Page lock before `mod.rs` sends `Page.stopLoading`
and `Runtime.terminateExecution`, while the original agent control guard remains held.
Cleanup refreshes location/title, invalidates old refs and requires a fresh screenshot.
The tab, cookies and form data remain. Missing stop acknowledgement is an explicit
failure; no action is retried and cancellation does not claim a successful side effect.

Station acknowledgement remains through the original authenticated client.
Cancellation during it is checked before any following action and before publishing
the tool result; it cannot launch a detached network or CDP worker.

Native WebKit awaits Promises through `callAsyncJavaScript`. Its public API cannot
confirm arbitrary JavaScript termination after Stop. That path returns
`BROWSER_STOP_UNCONFIRMED` and fences later mutations until explicit reload.
Native cleanup retains the original session until WebKit confirms data-store
deletion; failure remains retryable rather than losing its cleanup owner.

New Debug tools use independent `browser.debug.observe/interact` manifests.
The original Browser v1 grant never silently acquires new script/edit authority.
Full contract: `docs/architecture/domains/agent/task-workbench/embedded-browser-design.md`.
