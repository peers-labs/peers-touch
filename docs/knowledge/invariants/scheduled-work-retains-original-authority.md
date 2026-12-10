---
kind: invariant
title: Scheduled work retains its original execution and authority
status: active
owns:
  - apps/station/app/subserver/agent/service/scheduled_job_service.go
  - apps/station/app/subserver/agent/service/scheduled_job_scope.go
  - apps/station/app/subserver/agent/service/scheduled_job_tools.go
  - apps/station/app/subserver/agent/service/turn_admission_queue.go
  - apps/station/app/subserver/agent/service/turn_admission_service.go
  - apps/station/app/subserver/agent/service/tool_dispatch_queue_authority.go
  - apps/station/app/subserver/agent/service/tool_dispatch_service.go
  - apps/station/app/subserver/agent/scheduled_notifications.go
  - apps/desktop/src/services/serviceNotificationGate.ts
  - apps/desktop/src/services/scheduledWakePresentation.ts
  - tooling/acceptance/gates/agent/scheduled_wake_journey.py
referenced-by: []
related:
  - docs/architecture/domains/agent/scheduled-session-wake/decisions.md
detected: 2026-12-08
---

# Scheduled work retains its original execution and authority

SSW-D02–D10 define the governing decisions. A scheduling write cannot create
another approval owner. A due occurrence cannot replace its conversation,
queued Turn, immutable request, signed device scope or sandbox volume. Admission
is not execution success; the original Turn terminal outcome decides the Run.

An offline device can wait only with its retained authority. Explicit
revocation, changed bindings, a changed workspace or a replacement sandbox
cannot be treated as temporary absence. Notification recovery cannot dispatch
the Turn again or change its execution outcome.

Desktop confirmation copy must describe the actual create, update, cancel or
trigger action. Absent update/cancel fields cannot be filled with create defaults.
Cold-start notification history cannot become a new due-time window wake.

## How to verify

Run the `scheduled_job_*` Station tests for original approval, FIFO identity,
failure, scope denial and recovery. Then run `agent-scheduler-e2e` in the declared
native cell for actual approval, background wake, closed Station execution,
original-device reopen and retained history. Source tests and model fixtures
alone cannot prove native behavior.
