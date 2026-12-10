---
kind: invariant
title: Logical artifact versions preserve original bytes and claim identity
status: active
owns:
  - apps/station/app/subserver/agent/service/logical_artifact_service.go
  - apps/station/app/subserver/agent/service/logical_artifact_source.go
  - apps/station/app/subserver/agent/service/logical_artifact_source_test.go
  - apps/station/app/subserver/agent/service/logical_artifact_format.go
  - apps/station/app/subserver/agent/service/artifact_resource_bundle.go
  - apps/station/app/subserver/agent/service/native_artifact.go
  - apps/station/app/subserver/agent/service/native_artifact_source.go
  - apps/station/app/subserver/agent/service/native_artifact_test.go
  - apps/station/app/subserver/agent/service/native_artifact_retry.go
  - apps/station/app/subserver/agent/service/native_artifact_retry_test.go
  - apps/station/app/subserver/agent/service/native_html_artifact_test.go
  - apps/station/app/subserver/agent/service/attachment_source.go
  - apps/station/app/subserver/agent/service/attachment_artifact_version_test.go
  - apps/station/app/subserver/agent/infrastructure/persistence/logical_artifact.go
  - apps/desktop/src/store/taskArtifacts.ts
  - apps/desktop/src/store/chatArtifacts.ts
  - apps/desktop/src-tauri/src/application/agent_turn/artifact_bundle.rs
  - packages/client-chat-core/src/originalArtifact.ts
  - packages/client-chat-core/src/originalHtmlPreview.ts
  - packages/ui/composite/src/document-reader/
  - apps/desktop/src/components/agent/ArtifactDocumentReader.tsx
  - apps/desktop/src/components/agent/workbench/DocumentArtifactPanel.tsx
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
Checked patch outputs require the exact successful `filesystem.patch` dispatch
and its After source, including request/session/fencing identity. Before,
failed and partially failed calls cannot supply a completed document version.

Native After sources use the same version Owner with an original native
attempt/item/event/location, not an invented device ToolCall or dispatch.
The original execution location reads only structured candidate files; the
existing private OSS owner retains exact captured bytes. Capture metadata and
TurnArtifact references commit with their original activity event. Only a
completed native file-change item can supply a produced document version.
Failed/partial native files remain readable originals, not completed documents.
Exec JSONL sources retain their observed session, exact event and item under
the original attempt. That wire has no native Turn ID or file diff; consumers
MUST preserve their absence rather than invent app-server provenance. Missing
terminal outcomes produce no capture. Declined commands remain nonexecution
observations regardless of an attached exit-code field.
Changed capture replay, foreign Topic/Agent custody, changed original location
or missing item evidence must refuse without discarding retained bytes.
Late capture uses the original event/attempt/slot and current configuration and
workspace permission. It never starts or resumes the vendor. A new capture
event references its immutable producing event; both stay readable. Previously
observed entry/dependency bytes cannot change after an upload failure. Repeated
retry reuses the original artifact; another active Turn prevents recapture.
Desktop recapture consumes the same scoped reading event and original retry
endpoint. It updates the existing artifact projection and asks the original
reading runtime to replay the appended capture. Session/reset or changed source
callbacks cannot publish; an older file-list response cannot erase new captures.

HTML entry and explicitly referenced dependencies MUST form one immutable
bundle, captured at that same original location. HTML/CSS/SVG references are
parsed with bounded traversal; neither workspace scanning nor remote fetching
may fill missing dependencies. Unavailable or unsupported dependencies retain
pending capture, without a completed artifact. The same OSS owner stores and
reads all bytes. Durable events contain resource metadata, not another body
store. Bundle identity binds entry/path/type/size/hash and excludes upload keys.
Dependency-only changes create a new version; identical bundle bytes do not.
Human edits use the exact base's captured resources. Version reading verifies
current Topic/Agent custody and original bytes before returning resources.
Deleted or reassigned custody refuses reading while retaining immutable data.
Client caches publish entry and verified dependencies together under the exact
version ID, and retire both with their Session. Preview uses only captured
bytes in an inert document frame; scripts, forms and external requests remain
disabled. Complete HTML export retains all original relative paths and bytes
in one ZIP. Sanitized preview content never replaces the version or its export.

Replay must compare the same actor's actual material, source, target and base,
not just find an idempotency key. A new key cannot duplicate an already claimed
file. A feedback revision consumes owned feedback on its exact current base
only after exact replay is resolved. Stale base or missing source preserves
feedback and original versions.

Captured version inputs MUST retain the original immutable version ID and
exact bytes through the existing attachment source, draft, upload and native
input owners. Workspace paths, Git/tool sides and ranges cannot replace that
version identity. The original version Owner checks real bytes, size, MIME
and digest, not just matching metadata columns. Source and target require the
same actor's current custody; different owned Topics and Agents can consume an
owned input. The current version tip never replaces a selected historical body.
Actual launch rechecks its source through original attachment admission.

## How to verify

Run `go test ./subserver/agent/service -run 'TestLogicalArtifact|TestWorkspaceOSS'`
from `apps/station/app`. The native Journey must separately prove Save as Version
from the real file, equal download bytes, feedback v2, adoption/reopen and
explicit selected-version consumption. Source checks alone are not that proof.
`TestCapturedArtifactVersion*` covers original v1 after v2, cross-Topic input,
foreign custody, source corruption, mixed provenance and actual-launch refusal.
`TestLogicalArtifactBodyReadChecksActualImmutableMaterial` checks corrupted
bytes despite unchanged stored digest columns. Desktop's original
`taskArtifacts`, `agentAttachmentSource` and attachment tests retain version
provenance, exact bytes and Session fencing.

`TestNativeArtifact*` covers native capture to the original resource reader and
immutable version, without ToolCalls/outboxes/continuations; changed replay,
failed-file refusal, storage failure/retry, foreign custody and changed location
must retain honest outcomes. These source checks do not prove a vendor/client
Journey. `TestNativeArtifactLateRetry*` runs the original Manager reader after
Turn completion for missing files and upload failures, checks idempotency and
original failure retention, and refuses changed bytes, actor, location, config,
event and active-Turn authority. `TestNativeLocationLateCapture*` additionally
checks the original helper pipe without vendor launch or HOME creation.
`TestNativeHTML*` additionally covers explicit dependencies, immutable
v1 after dependency-only v2, unchanged material, edits on the exact base,
corrupt bytes, deleted/reassigned custody, pending uploads and the actual
separate helper transport. These do not prove client preview or full export.
`packages/client-chat-core/tests/original-artifact.test.mjs` checks real DOM
sanitization, local CSS/SVG references, missing/changed dependencies and exact
full ZIP bytes. Desktop's native bundle and read-scope tests check the actual
binary target, source fencing and archive paths. Store source checks verify
native provenance and Session reset. These do not replace rendered panel or
real vendor/client Journey proof.
