---
kind: pitfall
title: Hertz SSE writer retained caller buffers after Write
status: active
owns:
  - apps/station/frame/core/plugin/server/hertz/
referenced-by:
  - docs/station/subserver-standard.md
related: []
detected: 2026-12-06
---

# Hertz SSE writer retained caller buffers after Write

## Symptom

A public concurrent fixture using the original HTTP wrapper, EventStreamService,
ConversationService and Hertz router received changed first chunks and missing
event identities. A deterministic real listener test wrote 61,440 bytes, reused
the caller buffer before Flush, and received the reused bytes.

## Root cause

The selected Hertz chunk writer retains its input until Flush succeeds. The
Station adapter exposed it directly through Response.Write and the net/http
adapter, whose io.Writer contract allows the caller to reuse the buffer after
Write returns. For example, fmt.Fprintf returns its formatting buffer to a pool
before a later Flush. Large netpoll writes retain that buffer without copying.

This demonstrates a response buffer lifetime defect. It does not establish
the cause of the separately observed Go garbage-collector crash.

## Mitigation

The existing Hertz Response.Write owns a copy when the response is streaming.
Ordinary buffered responses keep their existing write path; SetBodyStream keeps
the existing reader ownership transfer. The transport stays responsible for
the buffer rather than adding lifetime rules to individual business handlers.

## How to detect a recurrence

Run the real listener regression and existing transport lifecycle checks:

```bash
go test -race -count=1 -run '^TestHertz' \
  ./apps/station/frame/core/plugin/server/hertz
```

TestHertzStreamingWriteDoesNotRetainCallerBuffer must receive the original
payload even when the caller overwrites its buffer before Flush. The test also
stops the original server and rebinds the same port.
