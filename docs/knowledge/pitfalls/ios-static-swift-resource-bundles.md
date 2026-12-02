---
kind: pitfall
title: iOS static Swift plugins need their resource bundles
status: active
owns:
  - apps/mobile/src-tauri/gen/apple/scripts/
  - apps/mobile/src-tauri/plugins/secure-input/ios/
referenced-by: []
related:
  - docs/client/mobile/native-plugin-layer.md
detected: 2026-11-30
---

# iOS static Swift plugins need their resource bundles

## Symptom

Opening Recovery native secure input crashed the App with
`EXC_BREAKPOINT` in SwiftPM's `resource_bundle_accessor.swift`, reached through
`SecureInputPlugin.localized`. The installed App contained no `.bundle`.

## Root cause

Cargo and SwiftPM compiled the static plugin and its localizations. The Xcode
Rust build phase copied only `libapp.a`. Static linking does not embed SwiftPM
resources, and `Bundle.module` terminates the process when its bundle is absent.

## Mitigation

The existing `build-rust-code.sh` consumes Cargo's JSON build messages and calls
`copy-swift-resources.mjs` before signing. It copies bundles from the actual
linked Swift products to the Xcode App resource root. Cargo reports cached
build-script outputs too; old build hashes and host outputs are not substitutes.
Both secure-input localizations must exist in the linked products and match
the packaged copies. Keep `Bundle.module`; do not mask omissions with strings
from another bundle.

## How to detect a recurrence

Run `node --test apps/mobile/src-tauri/gen/apple/scripts/copy-swift-resources.test.mjs`.
Then run the original `mobile-simulator-recovery-e2e` Journey against the current
native build. It must open the secure-input dialog and complete Cancel without
crashing. Source tests alone do not prove the native result.
