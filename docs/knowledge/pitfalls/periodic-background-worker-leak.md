---
kind: pitfall
title: Periodic refresh must not start lifelong workers
status: active
owns:
  - apps/station/frame/core/plugin/native/registry/
  - .golangci-resource.yml
  - .github/workflows/pr-check.yml
related:
  - docs/station/frame-layer.md
  - .golangci-resource.yml
  - .github/workflows/pr-check.yml
detected: 2026-11-26
owner: Station
review-cadence: on-change
---

# Periodic refresh must not start lifelong workers

## Symptom

Long-running Station and Relay instances accumulated hundreds of thousands of
goroutines blocked in `nativeRegistry.retryBackoff`. Goroutine stacks alone
consumed gigabytes of memory and contributed to machine load.

## Root cause

`bootstrap` calls `connectActiveBootstraps` initially and on every refresh
(default interval: two seconds). The connection helper started `retryBackoff`
through `rb := r.retryBackoff; go rb(ctx)`. Each worker creates a minute ticker
and exits only when the shared root context is cancelled. Consequently even
an empty peer list creates another permanent worker on each refresh.

## Mitigation

The bootstrap lifecycle starts the backoff worker once, before its initial
connection attempt. The connection helper only performs bounded attempts.
Backoff scheduling, promotion after success, and root-context cancellation
retain their existing behavior.

`TestConnectActiveBootstraps_DoesNotStartWorkers` checks that repeated
connection refreshes create no workers. Using a real loopback libp2p host and
DHT, `TestBootstrap_WorkersRemainBoundedAndExit` uses
[`go.uber.org/goleak`](https://github.com/uber-go/goleak) to check that recurring
refreshes add no unexpected workers after startup and cancellation retires
the bootstrap workers. Check while the root context is still alive:
cancelling it before the assertion would hide duplicated workers.
The registry package also calls `goleak.VerifyTestMain` after all tests finish,
so future tests cannot leave untracked workers behind.

The `go-worker-lifecycle` PR Check job runs these tests with the race detector.
The separate `go-resource-lint` job uses the official
[`golangci-lint-action`](https://github.com/golangci/golangci-lint-action),
with a pinned Go-compatible golangci-lint version, across Station's three
workspace modules: App, Frame, and Native. It enables `govet` (including
lost-cancel analysis),
`staticcheck`, `bodyclose`, `sqlclosecheck`, `rowserrcheck`, `noctx`,
`contextcheck`, and `fatcontext` through `.golangci-resource.yml`.
These modules reuse the tracked `go.work`, including its local dependency bindings.

Static lint blocks new issues relative to the PR base; existing issues remain
visible when running without the baseline filter. Test sources are checked by
the runtime job rather than this resource lint profile. Static analysis covers
specific supported misuse patterns, and goleak covers exercised lifecycles.
Neither passing check proves that every resource leak in Station is absent.
Do not replace these maintained tools with a custom AST worker classifier.

## How to detect a recurrence

Run from the repository root:

```sh
(cd apps/station/frame/core/plugin/native && go test -race -count=1 ./registry)
(cd apps/station/frame/core/plugin/native && golangci-lint run \
  --config=../../../../../../.golangci-resource.yml ./...)
```

In a running process, inspect goroutine stacks for
`(*nativeRegistry).retryBackoff`. There must be one per active bootstrap
lifecycle, independent of refresh count. Deploy the fixed binary and restart
affected processes to release workers accumulated by the old binary.
