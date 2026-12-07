---
kind: pitfall
title: TURN shutdown must have one process signal owner
status: active
owns:
  - apps/station/frame/core/plugin/native/subserver/turn/
referenced-by: []
related:
  - docs/station/subserver-standard.md
detected: 2026-12-06
---

# TURN shutdown must have one process signal owner

Station already handles process signals in its native Runtime. TURN previously
registered its own SIGTERM/SIGINT listener and called `Stop` independently.
A fixture restart therefore closed the same Pion listeners concurrently,
raced on the TURN status string, and returned duplicate-close errors that
`BaseServer.Stop` turned into a panic.

The Linux diagnostic run captured the status race in the real Station.
`TestTURNStopConcurrentReleasesListenersOnce` reproduced both the race and
duplicate-close errors with real UDP/TCP listeners before the fix.
This establishes the shutdown defect; it does not establish the origin of a
separate GC `found pointer to free object` failure during a foreground Turn.

TURN delegates process signals to the native Runtime. Its own lifecycle
serializes initialization, status access, start and stop. Shutdown closes
resources once and returns the same genuine close error to repeated callers.
A stopped instance cannot reactivate.

## How to detect a recurrence

Verify with:

```bash
go test -race -count=1 ./apps/station/frame/core/plugin/native/subserver/turn
```

The tests require repeated and concurrent shutdown to release real listeners,
safe shutdown before initialization, and concurrent start/stop to end stopped.
Then run the original selected native Journey through its canonical fixture
restart. Do not bypass fixture readiness or infer GC repair from this check.
