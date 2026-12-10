---
kind: pitfall
title: Fresh Mobile Direct must restore its public activation checkpoint
status: active
owns:
  - apps/mobile/src-tauri/src/messaging/engine.rs
  - apps/mobile/src-tauri/src/messaging/lifecycle.rs
  - apps/mobile/src-tauri/src/messaging/transport.rs
  - apps/desktop/src-tauri/src/messaging/engine.rs
  - apps/desktop/src-tauri/src/messaging/store.rs
  - packages/messaging-core/src/inbox/direct_checkpoint.rs
  - packages/messaging-core/src/store/direct_checkpoint.rs
referenced-by: []
related:
  - docs/architecture/domains/chat/messaging/design.md
  - docs/knowledge/invariants/mobile-session-device-identity.md
  - docs/knowledge/pitfalls/messaging-runtime-consumer-epoch-is-not-a-checkpoint.md
detected: 2026-12-09
---

# Fresh Mobile Direct must restore its public activation checkpoint

## Symptom

Two fresh iOS clients authenticate and enroll against a Station that preserves
Actor continuity. Messaging is ready, but the conversation list remains empty
and opening an accepted contact reports `mobile.contacts.conversationPreparing`.
The original `mobile-simulator-chat-e2e` Journey times out before typing.

## Root cause

Reopening an existing deterministic Direct returns its identity without
committing another genesis event. A device enrolled after genesis receives
future endpoint payloads, not historical live queue items. Mobile only repaired
authority scope on existing local projections; an empty local list caused that
repair to return without reading the Station catalog. It also lacked Desktop's
fresh sender and receiver activation checkpoint path.

## Mitigation

The Native worker discovers missing Directs through the authenticated catalog.
Reopening a Direct uses the same Native restoration entrypoint. Both clients
use Messaging Core to verify public history from sequence one against the exact
authority plan. A Native transaction installs the projection and head together
only when committed state is empty. Existing state is compared and never
replaced. The receiver hook targets the previous head of its first ciphertext,
leaving normal receive, receipt and ACK ownership unchanged.

Public replay never creates old plaintext, ratchet sessions, messages, receipts
or lane cursors. Recovery remains the only owner of historical private content.
No UI retry, fabricated queue item, longer timeout or compatibility path is used.

## How to detect a recurrence

Run Messaging Core with `--features native-sqlite`; require the Direct checkpoint
regressions to reject wrong actors, hashes, chain gaps, stalled/oversized pages,
conflicting heads and contradictory member projections. Verify that a fresh
store gets the public projection and head with zero historical deliveries.
Run Desktop's existing Direct authority checkpoint and fresh receiver tests to
exercise the same shared implementation through its production adapter.

Then run the original `mobile-simulator-chat-e2e` and mixed-client Journey on
current clean source with fresh client installations and the reviewed Station
fixture. Require contact Direct convergence, bidirectional messages, typing,
receipts and original product teardown. Source regressions alone do not prove
the native Journey.
