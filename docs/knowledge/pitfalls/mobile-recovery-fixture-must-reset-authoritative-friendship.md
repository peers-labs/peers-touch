---
kind: pitfall
title: Mobile Recovery fixture must reset the authoritative friendship
status: active
owns:
  - tooling/acceptance/fixtures/chat_native_reset.py
  - tooling/acceptance/tests/test_mobile_retained_relationship_fixture.py
related:
  - docs/client/mobile/acceptance-setup.md
  - apps/station/app/subserver/social/infrastructure/federated_friend_request_store.go
detected: 2026-11-28
owner: acceptance
review-cadence: on-change
---

# Mobile Recovery fixture must reset the authoritative friendship

The Recovery Journey sends a new friend request and loses its dispatch response
before restarting the native client. If the retained actor pair is already
accepted, Station correctly rejects that new request. The durable command then
returns `failed-terminal` when restart reconciliation reads the result.

Clearing requests, effects, relationship projections and follows alone does not
prepare this scenario. `LoadReceiverFriendRequestPolicy` also reads accepted
`friend_chat_friendships` rows. The fixture must delete both directions of that
exact pair and include this table in the transaction's remaining-row check.
The governing reset boundary is
[Mobile Acceptance setup](../../client/mobile/acceptance-setup.md).

## How to detect a recurrence

Run `python3 -m unittest tooling.acceptance.tests.test_mobile_retained_relationship_fixture`.
Its repeatable reset check seeds both accepted directions and an unrelated
relationship, then requires only the unrelated row to remain. The same check
preserves device queue lanes, messages, devices, sessions and actor keys.
The rollback check leaves all pair mutations uncommitted when a required
relation cannot be removed. Native Recovery proof still requires the original
Journey to complete against the selected Station and retained devices.
