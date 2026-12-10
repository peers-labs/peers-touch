# Message engine consumers

`agent_action.rs` is the narrow approved Agent text-operation port of the
existing `MobileMessagingEngine`. Network preparation uses its original
transports; publication uses its existing send lock, shared Direct/MLS
preparers and atomic Store callback. Original IDs, outbox and lifecycle remain
the only message and retry owners.
