---
kind: pitfall
title: Continuation recovery must exclude existing queue records
status: active
owns:
  - apps/station/app/subserver/agent/service/tool_dispatch_service.go
  - apps/station/app/subserver/agent/service/receipt_recovery_service.go
  - apps/station/app/subserver/agent/service/tool_continuation_recovery_test.go
related:
  - docs/architecture/domains/agent/modern-chat-agent/design.md
detected: 2026-11-30
---

# Continuation recovery locks settled history

The worker selected every `ready_for_continuation` batch and opened a locking
transaction even when its continuation already existed. With 535 historical
batches an idle recovery pass executed 1,071 reads and reported 535 repairs.
PostgreSQL row-lock writes and transaction commits generated continuous WAL
and disk activity without new business results.

The owning receipt/continuation contract is design rule 7. Normal result
transactions create the continuation and acknowledgement atomically. Recovery
repairs only missing unique tuples, bounds each pass, skips held locks, and
counts actual inserts. Existing ready, claimed, completed and
reconciliation-required records remain untouched.
Controlled acceptance waits run after the batch locks are released. Revalidate
readiness after release; otherwise a cancellation cannot settle during the
barrier and may be followed by an unwanted continuation.

## How to detect a recurrence

Run from `apps/station/app`:

```bash
go test ./subserver/agent/service -run 'TestContinuationRecovery|TestFinalReceiptContinuationFailure' -count=1
NCP_AGENT_POSTGRES_DSN='<private fixture connection>' go test ./subserver/agent/service -run 'TestPostgres.*Continuation(Recovery|Barrier)' -count=1
```

The PostgreSQL tests use the existing private-schema fixture and remove only
their schema. They prove concurrent insertion and progress past held locks;
SQLite tests cannot establish PostgreSQL locking behavior. Native recovery
Journeys must still retain original result identity and reject ambiguous
Provider replay.
