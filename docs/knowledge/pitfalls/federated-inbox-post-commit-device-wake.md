---
kind: pitfall
title: Federated inbox writes need a post-commit device wake
status: active
owns:
  - apps/station/app/subserver/conversation/production_federation.go
  - apps/station/app/subserver/conversation/production_federation_device_wake_test.go
related:
  - docs/architecture/domains/chat/messaging/design.md
  - docs/architecture/domains/chat/messaging/decisions.md
referenced-by: []
detected: 2026-11-24
owner: Conversation
review-cadence: on-change
---

# Federated inbox writes need a post-commit device wake

## Symptom

Production receiver regressions persisted fresh remote Device Inbox items and
authority results but registered zero device-wake callbacks. A committed queue
row alone did not notify the connected consumer.

This omission does not explain a consumer that already claims the same item
repeatedly. Diagnose that separate transaction or validation failure before
attributing a blocked receipt lane to missing wake.

## Root cause

The two Federation receivers enqueued through the transaction-bound adapter
but did not call the existing post-commit publisher. Federation owns the outer
transaction; publishing inline would expose uncommitted rows or a rolled-back
delivery.

## Mitigation

### What was done in code

`ProductionComposition.deferFederationDeviceWake` uses the original
`productionFederationPostCommitPublisher` and the outer transaction's
`AfterCommitRegistrar`. Both fresh authority results and fresh Device Inbox
deliveries register the exact recipient and event. Replays do not register a
second wake. Missing registration fails the transaction rather than publishing
inline or silently dropping the wake.

### What guards against regression

The production receiver tests require a durable queue row, no publication
before outer commit, exactly one registered callback, and the exact device and
event when that callback runs. The replay test requires no additional wake;
the missing-registrar test requires queue rollback and no publication.

## How to detect a recurrence

```bash
cd apps/station/app
go test ./subserver/conversation -run 'TestProduction(DeviceDelivery|AuthorityResult)' -count=1
```

The original cross-Station Chat Gate separately proves receiver-visible
delivery and read receipts; these callback tests are Store/receiver evidence.

## Crosswalks

- MP-D13/MP-D14 retain the atomic authority event, queue and post-commit receive
  boundaries.
- `device-inbox-poison-item-head-of-line-blocking.md` covers an item already
  being claimed but failing client consumption.
