---
kind: pitfall
title: Native Review cannot infer procedures from final chat replies alone
status: active
owns:
  - apps/station/app/subserver/agent/service/native_review_evidence.go
  - apps/station/app/subserver/agent/service/native_review_evidence_test.go
  - apps/station/app/subserver/agent/service/external_runtime_review.go
  - apps/station/app/subserver/agent/service/cli/prompt.go
referenced-by:
  - docs/knowledge/invariants/provider-execution-owner-boundary.md
related:
  - docs/architecture/domains/agent/provider-station-ownership/integration.md
detected: 2026-12-06
owner: Agent domain
review-cadence: annual
next-review: 2027-12-06
---

# Native Review omits completed item history

## Symptom

The original Linux Journey completed native report creation and dependency
recovery. Background Review completed and saved Memory, but no new Skill.
The public original-owner regression independently showed a definite input
gap: the persisted native event contained the complete report command, output
and integer extension fields, while the Review prompt contained only the
user request and final assistant reply.

That source defect does not establish why the real model omitted Skill.
Actual conditional Memory/Skill growth still needs the unchanged product Journey.

## Root cause

Native item activity belongs to the original Turn event store. The chat
message reader does not manufacture assistant ToolCalls for those activities.
Review serialized only chat messages and therefore lost concrete native
steps. Serializing NativeItemEvent directly would also encode its byte
parameters as base64 rather than present readable original JSON.

## Mitigation

The original Runtime reads completed native events under the accepted
[Review contract](../../architecture/domains/agent/provider-station-ownership/integration.md).
It supplements completed conversation data without another history store,
chat message, ToolCall, permission or execution path. Original parameters,
event sequence and source hashes remain intact. Current Review instructions
follow all completed data. Saving a Skill remains conditional on worthwhile
reusable evidence.

## How to detect a recurrence

From the repository root:

```bash
go test -race -count=1 ./apps/station/app/subserver/agent/service \
  -run '^TestNativeReviewOriginalHistoryIncludesItemEvidence$'
```

The original native artifact fixture must supply the actual command, output
and lossless numeric fields to Review while retaining exactly two chat
messages and one original native event. Foreign actor, Agent, Conversation,
snapshot, event identity, item identity and location must refuse. Unselected
or tombstoned Turn steps must remain absent.

Run the selected original Linux CLI Journey separately to verify real Skill
persistence, original Review provenance, budget, deadline and cleanup.
