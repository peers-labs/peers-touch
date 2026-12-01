# Managed task browser

`mod.rs` owns the browser process, tabs, control lease and observation generations.
Agent tools and the user panel use this same session; no second browser is launched
for takeover. `agent_tools.rs` validates the signed task/device/session scope and
reports the original Station browser-session projection.

`agent_execution.rs` consumes the original worker stop signal and signed deadline.
A stopped CDP future releases its Page lock before `mod.rs` sends `Page.stopLoading`
and `Runtime.terminateExecution`, while the original agent control guard remains held.
Cleanup refreshes location/title, invalidates old refs and requires a fresh screenshot.
The tab, cookies and form data remain. Missing stop acknowledgement is an explicit
failure; no action is retried and cancellation does not claim a successful side effect.

Station acknowledgement remains through the original authenticated client.
Cancellation during it is checked before any following action and before publishing
the tool result; it cannot launch a detached network or CDP worker.
