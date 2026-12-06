---
kind: pitfall
title: Station health must wait for startup hooks
status: active
owns:
  - apps/station/frame/core/plugin/native/node/
referenced-by: []
related:
  - docs/station/subserver-standard.md
detected: 2026-12-06
---

# Station health must wait for startup hooks

The native Runtime previously admitted HTTP requests after cluster admission,
before node registration and `AfterStart` hooks completed. The canonical
Local Dev health probe therefore returned success while development preset
accounts were still being created. The original Linux CLI Journey then failed
at its exactly-one-actor fixture read before reaching a native client.

The diagnostic Station log showed preset creation after the failed fixture
preparation. A controlled startup hook reproduced HTTP 200 while initialization
was blocked and after an initialization failure. This establishes the startup
ordering defect; it does not explain the separate foreground GC fatal or the
earlier Review with zero tool calls.

The native Runtime keeps its existing request-admission flag false until
cluster admission, node registration and every startup hook have succeeded.
Failed or cancelled startup stays unready. The transport-ready channel still
means the listener is available for the Runtime's internal startup sequence.

## How to detect a recurrence

Verify with:

```bash
go test -race -count=1 -run TestNativeAdmissionWaitsForStartupHooks ./apps/station/frame/core/plugin/native/node
```

Then run the original selected Journey through canonical `make station` and
fixture reset. Do not add a fixed sleep, bypass actor resolution, or inject
replacement accounts to conceal incomplete initialization.
