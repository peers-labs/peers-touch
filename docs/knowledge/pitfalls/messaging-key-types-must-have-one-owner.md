---
kind: pitfall
title: Messaging identity keys and wire admission need one owner
status: active
owns:
  - packages/messaging-core/src/crypto/
  - packages/messaging-core/src/identity/
  - packages/messaging-core/src/ports/
  - apps/station/app/subserver/key_exchange/infrastructure/canonical_store.go
  - apps/desktop/src-tauri/src/domain/crypto/error.rs
  - apps/desktop/src-tauri/src/interface/tauri_commands/key_exchange.rs
  - apps/desktop/src-tauri/src/interface/http_gateway/mod.rs
related:
  - ../../architecture/domains/chat/messaging/module-layout.md
  - ../../architecture/domains/federation/hardening.md
detected: 2026-12-07
owner: Messaging Platform / Key Exchange
review-cadence: on-change
---

# Messaging identity keys and wire admission need one owner

Enrollment and Direct encryption previously had separate IK, DSK and X25519
implementations. Fixing certificate construction in one copy could leave the
other unchanged. An unused Direct crypto port also declared a second wire DTO.
Station's stored-version decoder silently dropped invalid elements or returned
version 0 for missing data, despite current publication rejecting that version.
Two existing Desktop upload adapters also hard-coded the old version, and the
host error conversion did not cover the new invalid-DH rejection.

The module layout defines the sole cryptographic owner and the current hard
cut. Keep the public enrollment API as a facade over those exact types; do not
add a second implementation. Stored-version admission uses the domain validator
inside the fetch transaction before OPK consumption. Rejection must roll back
the receipt and preserve key inventory, so the same request can retry after
valid material is installed.
Every publishing adapter must consume the shared wire-version constant.
Compile the actual host error and ratchet adapters against the shared API to
catch enum changes; this check remains a source harness, not a native Journey.

## How to detect a recurrence

```sh
cargo test --manifest-path packages/messaging-core/Cargo.toml --features native-sqlite
cargo test --manifest-path packages/messaging-core/Cargo.toml --test desktop_crypto_boundary_test
go -C apps/station/app test ./subserver/key_exchange/infrastructure \
  -run 'TestDirectFetchRejectsInvalidStoredVersionsWithoutConsumingKeys|TestMigrateCreatesCurrentFederatedClaimIdentity' \
  -count=1
```

Search all Rust consumers before replacing key types or wire DTOs. There must
be one implementation for each type and no unused protocol port. The Go
regression uses temporary SQLite and checks missing/obsolete/malformed versions,
unchanged OPKs, a current-material retry and exact receipt replay.
These checks do not establish native or cross-Station product proof.
