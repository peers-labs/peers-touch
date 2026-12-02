---
kind: pitfall
title: Native image decoder contention rejects valid previews
status: active
owns:
  - packages/messaging-native-filesystem/src/file_access.rs
  - packages/messaging-native-filesystem/src/file_access/
related:
  - docs/architecture/domains/chat/lifecycle/attachment-viewing.md
detected: 2026-11-30
owner: Chat Product Team
---

# Native image decoder contention rejects valid previews

## Symptom

Concurrent requests with valid image grants can return an empty 404 response.
The WebView finishes loading the image with zero natural dimensions. A bounded
capture wait cannot recover an image whose request has already failed.

## Root cause

The Engine allowed one image decoder at a time but used `try_lock`. While one
request decoded, another returned `FILE_PREVIEW_BUSY`, which the native asset
route converted to 404. Ordinary concurrent reads became terminal failures.

## Mitigation

`AttachmentFileAccess::read_image_preview` waits for the existing decoder mutex,
then validates the grant through `with_grant` before reading bytes. It keeps
one decoder per Engine and preserves release, suspension and revocation fences.
The decoder never holds the grant registry mutex during its work.

## How to detect a recurrence

Run `cargo test --manifest-path packages/messaging-native-filesystem/Cargo.toml
--locked image_preview_tests`. The tests use verified PNG bytes, concurrent
grants and queued release/scope revocation. Both tests fail with the original
`try_lock` implementation.

The original `mobile-simulator-chat-e2e` Journey also checks actual visible
image decoding after conversation reopen. That native result remains a
separate obligation from these source tests.
