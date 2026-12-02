---
kind: pitfall
title: Messaging runtime epoch differs from the durable checkpoint
status: active
owns:
  - apps/mobile/src-tauri/src/messaging/lifecycle.rs
  - apps/mobile/src-tauri/src/messaging/engine.rs
  - apps/desktop/src-tauri/src/messaging/lifecycle.rs
  - apps/desktop/src-tauri/src/messaging/engine.rs
referenced-by: []
related:
  - ../../client/mobile/lifecycle.md
  - ../../architecture/domains/chat/messaging/design.md
detected: 2026-11-28
---

# Messaging runtime epoch differs from the durable checkpoint

## Symptom

A retained iOS installation reached the authenticated shell but failed Messaging
reconciliation before opening Chat. Native diagnostics reported an active worker
with `current_epoch=40` and `observed_epoch=1`; dependent Chat and Social runtimes
then failed.

## Root cause

Mobile initialized a new worker from the durable lane checkpoint's consumer epoch.
That epoch describes the last committed item, while the engine creates a new
consumer ID and starts its runtime epoch at zero. Combining the old checkpoint
with the new consumer made a valid Claim response fail the shared lifecycle's
epoch regression check. Desktop already initialized its worker from the engine's
runtime epoch.

## Mitigation

### What was done in code

Mobile worker startup and Claim preparation read the same engine-owned
`runtime_consumer_epoch`. Claim responses update that runtime value through the
existing observer. Startup does not delete or rewrite the durable cursor,
consumption markers or device identity. The shared active-phase, generation and
epoch regression checks remain unchanged.

### What guards against regression

`reopening_worker_does_not_inherit_the_durable_consumer_epoch` commits a real
encrypted-store checkpoint at epoch 40, reopens the engine, and starts its worker.
It requires an initial runtime epoch of zero, accepts the new instance's epoch 1,
rejects regression, and confirms the checkpoint and marker remain intact.

## How to detect a recurrence

```bash
cargo test --manifest-path apps/mobile/src-tauri/Cargo.toml \
  --features acceptance-harness --lib \
  messaging::lifecycle::tests::reopening_worker_does_not_inherit_the_durable_consumer_epoch \
  -- --exact
```

Then run the original `mobile-simulator-chat-e2e` Journey on retained native
clients against the reviewed Station Profile. Require successful Messaging
readiness and receiver-visible messages; the host regression alone does not
prove native behavior.

## Crosswalks

The receive path in Messaging design §7 preserves the commit/ACK boundary.
Mobile lifecycle §7 defines restart and reconciliation. Neither allows a new
consumer to reuse the historical checkpoint as its active epoch.
