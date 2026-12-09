# Mobile reliability

This owner binds durable commands, drafts and local Agent capability storage
to the authenticated Station/PTID installation scope. The platform
`ReliabilityKeyVault` supplies device-only secure records; native session and
Messaging continue to own authentication and device signing.

`key_hierarchy.rs` authenticates install epoch and wrapped scope keys.
`runtime_owner.rs` owns activation, admission, scope exit and store close.
`root.rs`, `quarantine.rs` and `reset.rs` limit storage and cleanup to canonical
app-data children. `agent.rs` resolves the original generated Agent commands;
it does not execute an Agent device tool.

`capability_storage.rs` supplies encrypted connection factories to the original
`client-capability-core` receipt ledger and resource registry. Device and
receipt/resource domains have distinct HKDF keys and authenticated schemas.
Opening stores never grants an execution lease, Agent approval or OS
permission. The original command-ledger SQLCipher setup is reused. Scope close
retires retained factories; worker drain must precede that close. Background
fences preserve durable receipts for the original recovery owner.

The portable and native-host checks cover storage, cancellation and recovery
semantics. Real Android/iOS device operations and signed Station result
readback require their own source-bound Journeys.
