---
kind: pitfall
title: Mobile attachment ownership must survive data container relocation
status: active
owns:
  - apps/mobile/src-tauri/src/messaging/engine.rs
  - apps/mobile/src-tauri/src/messaging/adapter/attachment_stages.rs
related:
  - docs/architecture/domains/chat/messaging/design.md
referenced-by: []
detected: 2026-11-28
---

# Mobile attachment ownership must survive data container relocation

## Symptom

The retained iOS Contacts Journey kept its entered text but never rendered a Send
button. Two old Recovery attachments appeared with retry controls and
`FILE_CACHE_UNAVAILABLE`; both clients and their write admission were ready.

## Root cause

Completed composer sources were registered with absolute paths in SQLCipher.
When a retained application data directory moved, startup cleanup compared its
new paths with the stored old paths. It deleted completed files as unowned
incomplete streams, leaving the durable stage records. Restoring those records
then failed because their bytes were gone.

The real engine regression moves the database and completed source together.
The previous implementation deletes that source during reopen.

## Mitigation

Before source cleanup and worker startup, the existing Store rebinds all four
managed path columns in one transaction: composer sources, transfer sources,
transfer partials and projected caches. Only paths under
`attachments/<same-profile>/sources` or `cache` participate. Stable stage and
message identities, hashes and transfer state stay unchanged.

Other Profiles, external paths and traversal paths stay outside the operation.
A uniqueness conflict rolls back the transaction. Rebinding cannot recover
bytes already deleted by an earlier build; retain their failure evidence and
handle any task-owned fixture cleanup separately through the existing owner.

## How to detect a recurrence

```bash
cargo test --manifest-path apps/mobile/src-tauri/Cargo.toml \
  --features acceptance-harness --lib completed_composer_source_survives_data_container_relocation
cargo test --manifest-path apps/mobile/src-tauri/Cargo.toml \
  --features acceptance-harness --lib messaging::adapter::attachment_stages::tests
```

The tests require byte-identical preview after relocation, complete path
rebinding, unchanged transfer state, repeatable startup, foreign-path exclusion
and transaction rollback. The original native Contacts and Recovery Journeys
must additionally prove visible sending and retained media restoration.
