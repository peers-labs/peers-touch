---
kind: pitfall
title: Event unsubscribe must preserve published recipient lists
status: active
owns:
  - apps/station/app/subserver/agent/service/event_stream_service.go
  - apps/station/app/subserver/agent/service/event_stream_snapshot_test.go
referenced-by: []
related:
  - ../../architecture/domains/agent/modern-chat-agent/design.md
detected: 2026-12-06
owner: Agent domain
review-cadence: annual
next-review: 2027-12-06
---

# Event unsubscribe must preserve published recipient lists

## Root cause

`dispatch` takes a recipient slice under its read lock, then releases the lock
before delivering events. `unsubscribe` previously removed a recipient with
`append(streams[:i], streams[i+1:]...)`. This moves pointers in the same backing
array while a dispatcher may still read it. The write lock protects the map,
but cannot protect readers that already released their lock.

The original functions reproduced a race between `runtime.slicecopy` in
`unsubscribe` and the recipient read in `dispatch`. An affected snapshot can
also deliver the same event twice to the last recipient. This demonstrates
the subscription defect; it does not establish the cause of a separate Station
garbage-collector crash.

## Required behavior

Publish a replacement recipient list when removing a subscription. Preserve
the old list for in-flight dispatch, retain the remaining recipient order,
close the removed subscription, and remove an empty Agent entry. Dispatch
still sends without holding the service lock. Do not zero, compact, or reuse
the old backing array while it may be observed.

## How to detect a recurrence

Run the original owner regressions with the race detector:

```bash
go test -race -count=1 -run '^TestEventStream' ./apps/station/app/subserver/agent/service
```

The concurrent test requires one delivery per original dispatch to each
remaining recipient. The retained-list test requires a removed subscription
to close without changing a previously published recipient list.
