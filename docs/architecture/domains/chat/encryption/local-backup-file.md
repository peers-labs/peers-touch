# Local Encrypted Backup File

> **Status**: active
> **Created**: 2026-12-16
> **Owner**: Desktop Runtime
> **Related**: [Chat Encryption](README.md), `packages/messaging-core/src/recovery/`

## Purpose

The Security → Encrypted backup & recovery surface already uploads the same
encrypted recovery envelope to the Home Station. This change adds an
offline destination: the user can write that envelope to a file they choose
(USB drive, disk, folder). The file is protected by the same 24-word recovery
phrase and the same Argon2id + AES-256-GCM format as the Station revision.

The local file path is never persisted. The product status is independent of
where the file was written.

## Format

The exported file bytes are exactly `EncodedRecoveryRevision.bytes` from
`messaging-core::recovery::codec` — a self-contained JSON envelope containing
the KDF parameters, recovery epoch, and encrypted manifest sections
(actor identity seed, message history projection, attachment metadata, trust
records). A unit acceptance test
(`exported_file_with_canonical_kdf_round_trips_from_disk`) writes the envelope
to disk and decrypts it with the canonical KDF and the same phrase.

The standalone file uses recovery epoch `1`; the epoch is bound inside the
envelope and is sufficient for offline decode.

## Local progress markers

`application/recovery_local_state.rs` stores non-secret markers at
`<profile>/data/meta/recovery-local/<sha256(actor-scope)>.json` (0600):

- `phraseGeneratedAtUnixMs`: set once when a phrase is generated;
- `backupFileSavedAtUnixMs`, `lastExportRevisionId`, `lastExportSha256`: set
  after a successful file write.

The phrase, master key, and chosen destination path are never stored. The
markers are profile- and actor-scoped. `messaging_recovery_status` returns
them as `localRecovery`.

## UI state

Two local rows are shown only by hosts that provide `model.local` (Desktop):

- Recovery phrase on this device: `Not generated yet` / `Generated`;
- Encrypted backup file: `Not saved yet` / `Saved` (with time).

The "Save encrypted backup file…" action is gated on a current 24-word phrase
and the explicit "I have saved these 24 words safely" confirmation, matching the
upload gate. It does not require Station or the Secure Content supervisor.

## Cross-device recovery

- Cloning the whole `~/Library/Application Support/peers-touch/` data root
  (`active-profile.json` + the active profile directory, especially
  `data/db` and `data/secure-store`) works because SQLCipher and identity keys
  are file-backed and not machine- or signature-bound.
- The encrypted file + phrase is the portable disaster-recovery unit. Restoring
  from a local file is a separate command/UI increment; today the Restore
  dialog reads the latest Station revision. The exported format is identical
  so that increment only needs a file reader and the existing decode/install
  path. Attachment binaries are not part of the archive (metadata only) and
  are re-fetched from Station/object storage.

## Acceptance

- `cargo test --bin peers-touch-desktop recovery_local_state`
- `cargo test -p messaging-core exported_file_with_canonical_kdf_round_trips_from_disk`
- `vitest run src/recovery/RecoverySurface.test.tsx`
- Desktop `tsc --noEmit` and Recovery settings/service tests.
