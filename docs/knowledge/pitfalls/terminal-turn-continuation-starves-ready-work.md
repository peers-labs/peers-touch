---
kind: pitfall
title: Terminal Turn continuation must not return to ready
status: active
owns:
  - apps/station/app/subserver/agent/service/turn_service.go
  - apps/station/app/subserver/agent/service/tool_dispatch_service.go
related:
  - docs/architecture/domains/agent/modern-chat-agent/design.md
detected: 2026-11-25
---

# Terminal Turn continuation must not return to ready

## Symptom and cause

A native cancellation preserved the original successful tool receipt. Its
continuation remained ready after the Turn became cancelled. The worker
claimed the oldest ready item, rejected the non-waiting Turn and released the
claim back to ready. Every subsequent worker pass selected that same item;
later tasks stayed waiting even though their physical receipt had succeeded.

The U14 revocation Journey exposed this when two earlier cancelled fixture
Turns occupied the ready queue. Read-only runtime metadata and the repeated
worker error established the starvation; no queue row was manually removed.

## Mitigation

`ResumeReadyToolContinuation` checks the persisted terminal Turn before loading
runtime authority. It closes the claim through `CompleteContinuation` with the
original lease and fencing token. It preserves the terminal Turn, receipts and
pending directions and permits the next worker pass to select later work.
Nonterminal authority failures keep their independent failure semantics.

## How to detect a recurrence

Run `go test ./subserver/agent/service -run
'TestTerminalTurnContinuationDoesNotStarveNextTask'` from `apps/station/app`.
The original worker must close each completed/failed/cancelled/interrupted
claim without emitting a Provider request, retain the original pending
direction, and next select the later ready item.

Native cancellation followed by another task must also reach actual terminal
results. A source regression alone does not prove the native result.
