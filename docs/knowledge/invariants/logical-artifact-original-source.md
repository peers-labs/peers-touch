---
kind: invariant
title: Logical artifact versions preserve original bytes and claim identity
status: active
owns:
  - apps/station/app/subserver/agent/service/logical_artifact_service.go
  - apps/station/app/subserver/agent/service/logical_artifact_source.go
  - apps/station/app/subserver/agent/service/logical_artifact_source_test.go
  - apps/station/app/subserver/agent/infrastructure/persistence/logical_artifact.go
  - apps/desktop/src/store/taskArtifacts.ts
  - apps/desktop/src/components/portal/views/ArtifactDetailView.tsx
related:
  - docs/architecture/domains/agent/task-workbench/data-model.md
  - docs/architecture/domains/agent/task-workbench/design.md
detected: 2026-11-25
---

# Original artifact source

A completed assistant message may describe a file without containing that
file's bytes. Saving its text cannot claim the original file's provenance.

The existing version Owner reads `source_turn_artifact_id` through the original
OSS authorization owner. It validates owned Topic/Agent, successful device
write receipt, exact name/size/hash and UTF-8 bytes before storing immutable
body and derived Turn/tool provenance. Source-less caller text never supplies
file provenance. Unchanged bytes retain the existing version and its origin.

Replay must compare the same actor's actual material, source, target and base,
not just find an idempotency key. A new key cannot duplicate an already claimed
file. A feedback revision consumes owned feedback on its exact current base
only after exact replay is resolved. Stale base or missing source preserves
feedback and original versions.

## How to verify

Run `go test ./subserver/agent/service -run 'TestLogicalArtifact|TestWorkspaceOSS'`
from `apps/station/app`. The native Journey must separately prove Save as Version
from the real file, equal download bytes, feedback v2, adoption/reopen and
explicit selected-version consumption. Source checks alone are not that proof.
