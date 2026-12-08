---
kind: pitfall
title: Production OpenMLS must not enable test utilities
status: active
owns:
  - packages/messaging-core/Cargo.toml
  - packages/messaging-core/src/mls/group.rs
  - apps/desktop/src-tauri/Cargo.toml
  - apps/mobile/src-tauri/Cargo.toml
referenced-by: []
related:
  - docs/architecture/domains/chat/messaging/design.md
  - docs/architecture/domains/chat/messaging/decisions.md
detected: 2026-12-08
owner: Messaging
review-cadence: on-change
---

# Production OpenMLS must not enable test utilities

## Symptom

Alice Desktop and Bob iOS completed direct messages, typing, read receipts and
attachment readback, then timed out creating a Group. Station preparation
completed in 76 ms with four endpoints and three reserved KeyPackages.
The native creation thread remained in:

```text
GroupGenesisPreparer.prepare
  MlsGroupManager.create_group
    OpenMLS add_members_internal
      LibraryError::custom
        backtrace::Backtrace::new
          gimli Mach-O object lookup
            mmap -> __open
```

The independent Rust group tests passed. They did not reproduce the native
process's blocked filesystem access.

## Root cause

The production OpenMLS dependency enabled `test-utils`, which enables
`backtrace`. OpenMLS 0.8.1's `add_members_internal` uses
`ok_or(LibraryError::custom(...))` to extract an already-generated Welcome.
The error is constructed eagerly even when the Welcome exists. Backtrace
symbol resolution therefore reads debug object files on a successful Group
creation path, and native filesystem authorization can stall that path.

Production used test-only convenience methods for Welcome conversion, protocol
message conversion and GroupContext export. Those uses kept the feature enabled.

## Mitigation

Production OpenMLS uses its default features. Welcome extraction uses
`MlsMessageIn::extract`; protocol messages use `try_into_protocol_message`.
The basic credential dependency explicitly enables only `clonable`, preserving
the existing signer snapshots and persisted key format.

Public Group heads read the exact committed GroupContext through OpenMLS's
StorageProvider. They require the live Group ID and epoch before applying the
original TLS serialization and SHA-256. Missing or mismatched context fails
closed; a reconstructed context or weaker hash is not equivalent proof.

The regression `public_head_requires_the_exact_committed_stored_context`
checks agreement with the recipient, exact serialized-context hashing, and
missing, stale-epoch and foreign-group storage rejection.

## How to detect a recurrence

Run from the repository root:

```bash
cargo test --manifest-path packages/messaging-core/Cargo.toml --offline
cargo tree --manifest-path apps/desktop/src-tauri/Cargo.toml --offline \
  --no-default-features --features acceptance-webdriver -e features -i openmls
cargo tree --manifest-path apps/mobile/src-tauri/Cargo.toml --offline \
  --target aarch64-apple-ios-sim --features acceptance-harness -e features -i openmls
```

Both OpenMLS feature graphs must exclude `test-utils` and `backtrace`.
Then run the original `chat-lifecycle-mixed-client-same-station-e2e` on the
selected native clients. Require all seven assertions, including bidirectional
Group text and draft isolation, plus successful cleanup. Build, dependency and
unit results cannot replace that native Gate.

## Crosswalks

Messaging design and decisions retain the authority-committed MLS transition,
public-head and persistence contracts. This correction changes dependency
features and public API use without changing those contracts.
