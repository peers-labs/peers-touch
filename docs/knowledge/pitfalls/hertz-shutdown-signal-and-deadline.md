---
kind: pitfall
title: Hertz shutdown must join the listener under the Station signal owner
status: active
owns:
  - apps/station/frame/core/plugin/server/hertz/
referenced-by:
  - docs/station/subserver-standard.md
related: []
detected: 2026-12-06
---

# Hertz shutdown must join the listener under the Station signal owner

## Failure and cause

The Hertz adapter used `Spin`, which installs its own process signal handler,
while Station already handles termination through its native runtime. Both
paths could close the same HTTP transport.

The adapter's `Stop` called `Engine.Close`, then unconditionally waited for a
fresh five-second context to expire and returned a timeout. The selected
transport implements `Close` as shutdown with a zero deadline, so an outstanding
connection can also cause an immediate deadline error. A real listener test
observed that immediate error before the repair; the unconditional timeout was
confirmed by reading the original control flow.

## Required behavior

Run the listener with `Run`. Station owns signals and calls the adapter's
serialized, repeatable `Stop`. Use bounded `Shutdown`, join the listener, and
return successful completion immediately. Preserve actual shutdown errors and
prevent a stopped instance from starting or initializing again.

A client that retains a connection differs from a listener with no remaining
requests. Do not label every deadline as artificial or suppress an actual
connection-drain failure. This defect also does not establish the cause of a
separate Go garbage-collector failure.

## How to detect a recurrence

Run the real network regressions with the race detector:

```bash
go test -race -count=1 ./apps/station/frame/core/plugin/server/hertz
```

The tests serve an HTTP request, release the client connection, stop the server
and rebind the same port. Concurrent callers must all receive successful
shutdown, and stopping before initialization must be safe. Inspect the adapter
for `Spin`, duplicate signal handlers, or an unconditional wait for the shutdown
deadline.
