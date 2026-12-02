---
kind: pitfall
title: WebKit native file input can lack DOM Files
status: active
owns:
  - apps/desktop/src/components/composer/useAgentAttachmentDrafts.ts
  - apps/desktop/src/components/ChatInput.tsx
  - apps/desktop/src/components/composer/useNativeFileDrop.ts
  - apps/desktop/src/components/chat/ChatComposer.tsx
  - apps/desktop/src/components/chat/composer/useChatAttachmentDrafts.ts
  - tooling/acceptance/drivers/native/linux_xdnd.py
related:
  - docs/knowledge/playbooks/desktop-debug-runtime-with-qualified-chooser.md
  - docs/client/desktop/runtime-projections.md
detected: 2026-11-30
owner: Client Platform
review-cadence: on-change
---

# WebKit image paste can expose an empty DataTransfer

## Symptom and root cause

The original native Models Journey copied the complete screenshot PNG into
the Linux X11 clipboard. OS readback matched its bytes, and the original
textarea received trusted Ctrl+V and paste events. That paste event exposed
no types, items or files, so a files-only handler never staged the image.
A read through `navigator.clipboard.read()` during the same real gesture
returned the original PNG even when additional permission requests were denied.

## Mitigation

The existing attachment draft component consumes directly exposed files first.
Only a trusted paste with empty types, items and files may read the system
clipboard during that original gesture. It selects PNG items and wraps their
unchanged Blob in a File for the existing admission and upload path. It leaves
normal text and rich-text paste alone and never changes platform permissions.

Clipboard extraction blocks Send while pending. Topic/account/reset generation
and unmount fences cancel late reads, including A → B → A. A current read
failure supplies a localized recovery message; retired reads cannot upload or
report errors in the next Topic.

## How to detect a recurrence

Run `pnpm --dir apps/desktop exec vitest run
src/components/composer/useAgentAttachmentDrafts.test.tsx`. These source tests
check original bytes, text paste, trusted-event scope and retired callbacks.

Then run the original `agent-chat-models-native` Journey in its declared native
cell. Require the original PNG paste, staged attachment and actual model reply
with its complete bytes and original clipboard cleanup. Source tests or an OS
clipboard diagnostic alone cannot establish this product proof.

## Native file drops

That same Journey exposed two separate failures. The Xdnd sender refused
selection reads before XdndDrop, but WebKit requests the offered URIs during
entry before acknowledging XdndStatus. Permit reads from the qualified target's
X client after entry; still require accepted Copy status before Drop and an
accepted Copy completion with a successful transfer. The real GTK prefetch
receiver verifies URI reads before acceptance, original file bytes and cleanup.

After repairing the handshake, WebKitGTK 2.50.4 still exposed URI/HTML text
without DOM Files. This is the restriction recorded in WebKit bugs
[323277](https://bugs.webkit.org/show_bug.cgi?id=323277) and
[320301](https://bugs.webkit.org/show_bug.cgi?id=320301). An accepted XdndFinished
cannot prove that the composer received an attachment. Linux now enables
Tauri's original OS drag-drop event and its per-drop asset grants. The shared
composer adapter reads actual file bytes only for a visible composer hit, then
passes Files to the existing draft owner. It does not synthesize DOM drops,
replace the upload API, grant arbitrary-path reads or navigate to the file URI.

Run `useNativeFileDrop.test.tsx` for exact bytes, physical/CSS coordinates,
hidden/outside/disabled targets, stale Topic/account/reset/unmount reads, denied
reads and delayed listener cleanup. Run the opted-in X11 prefetch/drop tests,
then the original Models Journey. Preserve its PNG paste, text-file drop,
Topic isolation, original attachment identity and actual model-response checks.
Neither a GTK receiver nor component mocks substitute for that product proof.
