# Desktop Client Capability Host

This directory composes the original shared client execution owner with
Desktop services. `supervisor.rs` owns the existing Station session and worker
lifecycle, `station_transport.rs` sends original requests and receipts, and
`local_executor.rs` delegates admitted methods to Desktop resource owners.

`storage.rs` provides the original L2 SQLCipher connection specs and platform
key provider. Receipt schema 2 remains under `agent-client-capability` and
resource schema 1 under `agent-client-resources`; profile, actor/device hashes
and key references retain their existing values. The Browser artifact
directory also retains its original scoped path.

The only fence, ledger, resource, live receipt reporter and recovery implementations live in
`packages/client-capability-core`. Desktop consumers import those owners
directly. `tests.rs` verifies real shell, workspace, plugin and process behavior
through the shared fence. The original startup readiness guard remains in
`mod.rs`; extracting the library cannot release that guard.

`computer_use/executor_tests.rs` exercises this same Desktop executor and bridge
with the pinned Cua SDK's real private pipe worker and the original durable
ledger. Both observation and input calls preserve an unknown completion across
ledger reopen without redispatch; an OS-grant refusal precedes the effect latch.
Only the grant is modeled in those tests, and the finite worker never accesses
the OS desktop. Native input, current grants and Station continuation still
require their original product Journey.
