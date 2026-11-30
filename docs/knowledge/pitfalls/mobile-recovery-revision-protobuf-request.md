---
kind: pitfall
title: Mobile Recovery revision requests must select protobuf
status: active
owns:
  - apps/mobile/src-tauri/src/messaging/recovery.rs
related:
  - docs/knowledge/pitfalls/fresh-recovery-cannot-require-active-engine.md
detected: 2026-11-30
owner: Mobile Recovery
---

# Mobile Recovery revision requests must select protobuf

The native Recovery Journey completed its visible backup, then the replacement
installation's backup check failed and its Restore control remained disabled.
The native request regression reproduced an invalid revision response.

`fetch_latest_revision` sent `Accept: application/protobuf` without a request
`Content-Type`. Station's existing `ContentNegotiator` chooses the response
serializer from request `Content-Type`; the missing value selects JSON. Mobile
then attempted to decode that JSON as binary protobuf. The same fetch function
also supplies the actual restore, so enabling the control cannot fix decoding.

The original request now sends `Content-Type: application/protobuf` alongside
`Accept` and the authenticated Bearer header. It keeps the existing route,
body limits, missing-backup handling and native identity validation. It does
not add JSON fallback parsing or another recovery transport.

## How to detect a recurrence

Run the existing native module tests:

```bash
cargo test --offline --manifest-path apps/mobile/src-tauri/Cargo.toml \
  messaging::recovery::tests
```

The HTTP regression uses the real client and models Station's observed format
selection. Without the request header it returns JSON and decoding fails;
with the header the original protobuf revision is recovered. Its bounded test
transport is source evidence. The original `mobile-simulator-recovery-e2e`
must still prove the visible backup, fresh native restore and encrypted
continuation on current source.

The format owner is
`apps/station/frame/core/server/negotiator.go`; Recovery registration remains in
`apps/station/app/subserver/recovery/subserver.go`.
