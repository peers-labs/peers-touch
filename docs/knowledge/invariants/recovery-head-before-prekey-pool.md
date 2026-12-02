---
kind: invariant
title: Recovery head admission precedes the PreKey pool lock
status: active
detected: 2026-11-24
owns:
  - apps/station/app/subserver/recovery/
  - apps/station/app/subserver/key_exchange/infrastructure/content_prekey_store.go
  - packages/secure-content-core/src/operation/prekey_maintenance.rs
  - packages/messaging-core/src/recovery/
  - apps/mobile/src-tauri/src/messaging/backup.rs
  - apps/desktop/src-tauri/src/interface/tauri_commands/messaging_recovery.rs
related:
  - ../../architecture/platform/client/mobile/social-parity/native-write-and-recovery-proposal.md
  - ../../architecture/shared/security/secure-content/data-model.md
---

# Recovery head admission precedes the PreKey pool lock

One actor may have several active devices. Only Station may advance the actor
backup head; a local master keyring cannot allocate its next epoch. An immutable
revision and its head publish in one transaction, which takes the actor's
Recovery head lock before the device lock. Initial publication and refill of
actor-recovery PreKeys take the same head lock before inventory and device
locks. Completed command replay does not mutate those pools.

The initial publication or a refill must reference the exact committed
revision ID and epoch. The revision ID participates in the signed command
digest, and Key Exchange checks both values under the actor head lock.
Legacy keyring material can decrypt but cannot authorize a new publication
until a verified revision binds it.

The backup and live inventory are separate facts. Preserve a previous pool
while publication of the new epoch is pending. A receiver must separately read
the active inventory and compare both the expected epoch and positive key
count before announcing recovery readiness. Never advance through unpublished
epochs one by one: only the committed head admits fresh pool publication.

During data migration, a legacy archive remains readable when its epoch is
ambiguous or inconsistent with an existing pool. Do not infer the epoch from
the pool or allow a new backup to overwrite the pointer in that case.

Native writers reserve one pending request per Station, actor, and device in
the encrypted Messaging database before submission. The reservation keeps the
exact request bytes and the unpublished master, but never the recovery words.
An ambiguous transport result leaves the reservation intact; a second action
cannot replace it. Persist receipt verification separately so the UI can
distinguish a pending upload from pending PreKeys after restarting. Install
the master into the live keyring only after verifying the receipt and current
head under the active Native session fence.

Only authority-backed, visible messages above local retention floors can be
archived. Attachment references use the same selection, so a hidden or
pruned message cannot leave behind attachment keys. Both hosts use the shared
snapshot and history staging rules, including native voice metadata.

Message history retains original plaintext separately from consumed edits, edit
timestamps, reply targets and thread roots. Restore must not replace the original
body with the effective body or reset those relations. Rebuild search from the
effective edited body. Redaction removes both original and edited plaintext.
Reply targets may be outside the archive when retention has pruned the parent.

New archives use format 6; Native reads formats 5 and 6 only. The v5 decoder
retains every original v5 field and does not invent the edit/reply metadata that
v5 never stored. The v6 decoder requires those fields, including explicit nulls;
it must not interpret a truncated v6 message as v5. Section authentication uses
the manifest's supported format version. Pending v5 requests keep their original
bytes and master for exact replay; upgrading does not replace the reservation.

Restore applies verified post-backup redactions before exposing history.
This does not advance the live event cursor: unreplayed events may still
carry other state transitions. Until the cursor reaches those redactions,
a new archive excludes the affected message rows and their attachments and
retains the real head. It does not export a tombstone past that head or
invent a newer checkpoint. The next restore checks the authority again.

## How to verify

Run the original Recovery persistence and Key Exchange tests:

```sh
go -C apps/station/app test ./subserver/recovery/... ./subserver/key_exchange/... -count=1
```

Require exact replay, conflicting revisions, revoked-device admission and
legacy-archive preservation to remain covered. PostgreSQL cases require their
declared database fixture; a skipped case is not concurrency proof.

```sh
cargo test --manifest-path packages/messaging-core/Cargo.toml \
  --features native-sqlite recovery::
```

The snapshot/codec/staging regression must preserve a consumed edit and reply,
original event identity/hash, committed authority head, retention and attachments.
It must search the effective body and remove edited material during reconciliation.

Run the shared `messaging-core` recovery and `secure-content-core`
PreKey-maintenance tests, then the original
`mobile-simulator-recovery-e2e` Journey. Verify the committed revision and epoch,
positive current inventory, retained historical messages and attachments, and
restart recovery of pending requests. Unit tests do not replace Native proof.
