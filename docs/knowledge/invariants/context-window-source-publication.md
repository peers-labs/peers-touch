---
kind: invariant
title: Context windows preserve original sources and atomic publication
status: active
owns:
  - apps/station/app/subserver/agent/service/context_window_service.go
  - apps/station/app/subserver/agent/service/turn_service.go
  - apps/station/app/subserver/agent/infrastructure/persistence/context_window.go
  - tooling/acceptance/gates/agent/context_compaction_journey.py
referenced-by: []
related:
  - docs/architecture/domains/agent/modern-chat-agent/design.md
  - docs/architecture/domains/agent/modern-chat-agent/data-model.md
detected: 2026-11-25
---

# Context window source and publication

An in-memory summary is not a durable effective history. Reconstructing input
from all original bodies after restart repeats compression and discards the
published source boundary.

The Direct opt-in input owner pins the original Turn's admitted head and branch.
Covered rows are verified through owner-maintained metadata; retained and new
rows come from original persistence, including status, attachments and lineage.
Never hash a provider projection in place of the original row. JSONB references
must be canonicalized before computing a window checksum.

Publish summary, coverage, retention and epoch atomically after revalidating the
original Turn, Topic version/head, references and previous epoch. A failed
publication must preserve the complete old window and never dispatch its
uncommitted summary. Current-Turn rows and unresolved tool pairs stay exact.
Overflow cannot replace an already committed tool continuation request.
History-view APIs retain original messages, and deleted Topics cannot supply
execution input.

## How to verify

Run the affected `TestContextWindow*` and
`TestContextOverflowRetainsCommittedContinuationInput` service tests. The native
U16 Journey must independently observe the first answer after Desktop restart
using the original epoch without covered history, a second published epoch,
actual transaction failure, unchanged history and same-Topic recovery.
Database reads and source checks alone do not prove the visible result.
