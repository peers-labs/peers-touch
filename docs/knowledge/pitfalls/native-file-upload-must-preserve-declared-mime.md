---
kind: pitfall
title: Native file upload must preserve declared MIME
status: active
owns:
  - apps/desktop/src-tauri/src/application/oss/mod.rs
  - apps/desktop/src-tauri/src/application/station_runtime/client.rs
related:
  - docs/architecture/domains/agent/modern-chat-agent/data-model.md
detected: 2026-11-29
owner: Client Platform / Agent
review-cadence: on-change
---

# Native file upload must preserve declared MIME

## Symptom

The original native workspace Diff Journey selected a snapshot line correctly,
but its feedback attachment never appeared in the composer. Desktop logged an
OSS upload followed by `INVALID_ARGUMENT / agent.errors.attachmentRejected`.

## Root cause

OSS calculated the declared `text/plain` MIME, then discarded it when calling
the file-path multipart method. Its builder always sent
`application/octet-stream`. Station therefore inferred a different type from
the preserved `.md` filename, and the existing Agent completion check correctly
rejected the mismatch.

## Mitigation

The original `StationClient.upload_multipart` and `MultipartBody::open` now take
an optional declared MIME. OSS passes its resolved MIME into that same streaming
owner. Generic callers keep the default. The original reader uploads, bucket,
visibility, chat scope, progress, authentication and Never replay remain owned
by the existing transport. No Station validation or original metadata is relaxed.

## How to detect a recurrence

Run from the repository root with supported native dependencies:

```bash
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml \
  --bin peers-touch-desktop application::station_runtime::client::tests::multipart_
```

`multipart_file_preserves_declared_type_original_bytes_and_upload_scope`
checks a real `.md` file, explicit `text/plain`, the generic default, exact CRLF
bytes, upload scope, length and header-injection rejection. Then run the
original `agent-workspace-diff-native-e2e` Journey on committed Native source:
both before and after mouse selections must enter the original composer and
retain their source identity through actual submission. Builder tests alone
cannot prove that the OSS caller forwarded its declaration.

## Crosswalks

The data-model original-resource contract requires exact MIME, size and digest
at completion. Do not fix this failure by weakening that contract, rewriting
object metadata, using another upload method, or filling the composer manually.
