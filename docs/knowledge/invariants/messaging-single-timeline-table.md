---
kind: invariant
title: Messaging timeline has one content table, messaging_messages
status: active
detected: 2026-12-17
owns:
  - packages/messaging-core/src/store/schema.rs
  - packages/messaging-core/src/store/projection.rs
  - packages/messaging-core/src/store/repository.rs
  - packages/messaging-core/src/store/direct_checkpoint.rs
  - packages/messaging-core/src/recovery/sqlite.rs
  - apps/desktop/src-tauri/src/messaging/
  - apps/mobile/src-tauri/src/messaging/
related:
  - ../../architecture/domains/chat/messaging/projection-read-kernel.md
  - ../../architecture/domains/chat/messaging/execution-plans/20261217-single-message-timeline/plan.md
  - ./recovery-head-before-prekey-pool.md
---

# Messaging timeline has one content table, `messaging_messages`

A chat message has exactly one local content row, keyed by
`(conversation_id, message_id)`. Send admission inserts that row; the
authoritative event promotes the **same row** with `event_id`,
`event_sequence`, `committed_at_unix_ms`, content/moderation fields. There is
no second `messaging_pending_messages` or `messaging_message_projections`
content table, no timeline `UNION` of the two, and no `pending_rank` merge.
`messaging_command_outbox`, `messaging_command_attempts`,
`messaging_send_intents`, `messaging_message_delivery_devices`, reactions,
pins, read cursors and attachment tables remain separate transport/derived
ledgers. `messaging_service_messages` is a separate non-E2EE service-message
read model and is not part of this timeline.

The single lifecycle/verdict column is `delivery_state`. The legacy
`pending.state` values were already read as `delivery_state`; persist them
verbatim (`pending`, `draft`, `submitted`, `retry_wait`, `failed`,
`accepted`, `delivered`, `read`, `restored`). Retry counters and error code
stay orthogonal columns. A promotion must never downgrade an authoritative
state to a stale transport state.

## Ordering and pagination

Both clients order the timeline by one key:
`COALESCE(committed_at_unix_ms, created_at_unix_ms)`, with deterministic
tie-breaks `event_sequence IS NULL`, `event_sequence`, `message_id`. Desktop
and Mobile must return the same relative order; Mobile no longer groups
pending rows after committed rows. Pagination uses a composite keyset cursor
`(timeline_at, event_sequence, message_id)` because local rows have NULL
`event_sequence`; a bare numeric `before_sequence` cursor is invalid after the
merge. The Rust DTO, Desktop TypeScript consumers and the acceptance harness
must evolve together.

Optional identity columns use `''` as the NOT NULL sentinel in storage but
read as `None` at contract boundaries (`NULLIF(col, '')`), especially the
format-6 recovery archive which requires explicit nulls. Never read a
nullable column directly as a non-optional integer.

## Schema migration is one-way and needs a snapshot

The canonical baseline is `20261217`. A `20261029` store is rebuilt inside one
transaction: authority rows backfill first, pending-only rows insert, the rare
overlap merges transport columns only, the FTS index rebuilds with the live
indexer semantics (`COALESCE(edited_text, plaintext)`, excluding
retracted/hidden/moderated rows), row-count reconciliation passes, then the two
old tables are dropped and the baseline table is rebuilt with the new CHECK
(a plain `UPDATE identity` violates the old `CHECK(identity = 20261029)` and
rolls the migration back). Unknown baseline identities still fail closed with
"reset the local database".

The application must take a one-time pre-migration snapshot
(`VACUUM INTO` preferred; a raw file copy requires a `wal_checkpoint`)
**before** calling `ensure_messaging_schema` and therefore before the
destructive drop. The migration is irreversible by an older binary; rollback
is restoring that snapshot or an encrypted recovery archive plus the prior
build. Do not reintroduce dual writes or a long-lived dual-table transition.

## Recovery boundary stays format 6

The encrypted recovery archive remains `MESSAGING_RECOVERY_FORMAT_VERSION = 6`
and its AAD binds that version; this migration does not bump the format or
change the codec/AAD. Export reads authority-backed rows
(`event_id <> ''`, joined to `messaging_authority_events`) from
`messaging_messages`. In-flight uncommitted rows are not part of the archive,
matching the historical `INNER JOIN authority_events` boundary; carrying them
across devices requires a separate format-7/AAD decision. The Direct
checkpoint empty-state count counts only committed rows so local in-flight
rows cannot reject a bootstrap.

## How to verify

```sh
cargo test --manifest-path packages/messaging-core/Cargo.toml \
  --features native-sqlite --lib
cargo test --manifest-path packages/messaging-core/Cargo.toml \
  --features native-sqlite --test single_timeline_migration
```

The migration matrix must cover fresh install, authority-only, pending-only,
overlap, idempotent re-run, FTS edited/redacted semantics and reconciliation.
Desktop and Mobile messaging suites must pass against the new table, the
MP-D33 static gate must assert `uidx_messaging_messages_send_intent`, and
exact-source native Journeys must prove send-admission → promotion → verdict/
retry → edit/retract → search/thread on the current source. Unit tests do not
replace the native Journey.
