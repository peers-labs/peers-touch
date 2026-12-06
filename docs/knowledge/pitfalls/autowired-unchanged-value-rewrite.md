---
kind: pitfall
title: Repeated config reads must not race on shared state
status: active
owns:
  - apps/station/frame/core/config/config_autowired.go
  - apps/station/frame/core/config/autowired_unchanged_race_test.go
  - apps/station/frame/core/option/option.go
  - apps/station/frame/core/option/root_options_concurrency_test.go
  - apps/station/frame/core/auth/config.go
  - apps/station/frame/core/auth/config_concurrency_test.go
referenced-by: []
related:
  - docs/global/coding-guide/station/config.md
detected: 2026-12-06
---

# Repeated config reads must not race on shared state

## Symptom

The original Linux Station diagnostic run reported races between periodic
`bindAutowiredValue` writes and startup or OAuth request readers. Later requests
also raced in `option.GetOptions` and `auth.Get`.

Public regression fixtures reproduced these exact owners. An unchanged
autowired refresh could expose an incompletely filled string slice. Concurrent
root-option reads rewrote the same global pointer. Concurrent lazy defaults
rewrote an empty previous-secret field on every read.

These observations establish shared-state races. They do not establish the
cause of a separate GC crash.

## Root cause

Methods used as reads and periodic refreshes performed unnecessary shared writes
without coordinating consumers. Composite configuration values were published
before construction completed.

## Mitigation

Autowired refreshes skip unchanged scalars and collections, and construct
composite candidates before publishing a change. Actual live configuration
changes still require consumer synchronization; unchanged-refresh protection
does not establish safe arbitrary live mutation.

The root context's existing lock protects pointer reads; `WithRootCtx` remains
its publication owner. `auth.Init` and lazy default resolution use one mutex
and return the original value snapshot.

## How to detect a recurrence

```bash
go test -race -count=1 -run \
  '^Test(AutowiredUnchangedRefreshDoesNotRewritePublishedOptions|AutowiredChangedValuesStillApply|RootOptionsConcurrentReadRetainsOriginalContext|AuthConfigConcurrentDefaultsReturnOneSnapshot)$' \
  ./apps/station/frame/core/config \
  ./apps/station/frame/core/option \
  ./apps/station/frame/core/auth
```

Then run the original selected native Journey. A source regression pass does
not classify the normal runtime, the separate GC failure, or product delivery.
