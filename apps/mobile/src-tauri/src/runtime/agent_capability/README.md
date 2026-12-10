# Mobile Agent capability host

This host composes `client-capability-core` under the original OAuth, native
lifecycle, Messaging device identity and encrypted reliability scope. It does
not issue approvals, claims, leases, new execution placements or device keys.

`identity.rs` binds the exact account, Session, auth revision, foreground
generation, Messaging engine instance and reliability lifetime. `worker.rs`
consumes signed original Station registration, renewal, pull, Stop and revoke;
one execution thread keeps pull control observable while an OS callback runs.
Every exit cancels and drains the thread before reliability close/reset.
Startup and redelivery use the original signed terminal receipt recovery.
Unavailable recovery retains the original row; it cannot authorize a repeat.

`executor.rs` supplies the installed Android/iOS clipboard read/write
methods through the original native clipboard owner. The native main thread
checks its current foreground sequence and a deadline bounded by the signed
dispatch, then consumes one process-local cancellation observation through
`native_gate.rs`. The plugin's `native_action_control.rs` owns that observation,
including live Stop, worker shutdown, lease expiry and execution budget.
Its random opaque handle is single-use; timeout/unwind removes it, so a late
or duplicate callback cannot perform another OS operation. It is neither a
device key nor another permission grant. The synchronous account publication guard spans that bounded OS
operation. A callback timeout after the durable effect latch becomes unknown.
Linux advertises no Mobile methods. `camera.rs` composes the original native
picker and shared artifact registry; `share.rs` reads the exact original
Conversation Artifact/version through Station and composes the existing
system file action. Neither accepts local paths or arbitrary URLs as model
arguments. Camera and share advertisements observe current native readiness.
The authored builtin catalog remains metadata; bindings and manual approval
are still required.

`native_presentation.rs` is the single bounded wait for both user-controlled
presentations. No OAuth, foreground or Messaging lock is held while waiting.
Stop, worker retirement, lease expiry and execution budget are observed
independently of a paused OS callback. The original native action handle
allows one launch and only read-only live observation after that launch.
Retired requests/controllers cannot resolve another presentation.
System share returns `handed_off` with external delivery unconfirmed. A lost
callback after a URI read retains the private copy under the original bounded
capacity/24h handoff policy, while the original ledger settles uncertainty
without replay.

Terminal submission uses the shared original `LiveReceiptReporter` gate and
recovery signer. App Exit explicitly stops/drains this host and releases its
retained AppHandle. Worker/runtime Drop also fences and joins owned threads.

`message.rs` composes separately approved conversation selection, bounded text
read, plain-text send and exact status under the original Message engine.
Network preparation holds no account, active-engine or send lock. Publication
orders the account/foreground/active-engine guard before the send lock and
uses the original atomic Direct/MLS commit callback. The original outbox owns
stable command/message identity and the approved input digest. The original
worker owns submission/retry and projection events; a status read cannot resend.
COMMITTED proves original authority consumption and leaves recipient delivery
unconfirmed. Missing or corrupt readback cannot create another send.

The Agent lifecycle descriptor starts this host after Messaging and Command
readiness and fences it on suspension and teardown. Native background and
reliability scope-exit paths fence it independently of renderer callbacks.
Source tests prove cancellation/drain and the shared unknown/replay behavior;
actual OS effects and original Station readback still need native Journeys.
