---
kind: pitfall
title: Agent retry must replace the previous attempt's terminal snapshot
status: active
owns:
  - apps/desktop/src/store/chat.ts
  - apps/desktop/src/store/chat.lifecycleStaleVersion.test.ts
  - apps/desktop/src/runtimes/chatRuntime.ts
  - apps/desktop/src/runtimes/chatTurnReading.ts
referenced-by:
  - docs/client/desktop/runtime-projections.md
related:
  - docs/knowledge/invariants/agent-turn-projection-ownership.md
detected: 2026-11-23
---

# Retry retains a failed projection

## Symptom

After fixing a model connection and retrying, Station persists the answer on
the original Turn, but Desktop keeps the old failure and failed operation.

## Root cause

Retry reuses the original Turn and terminal assistant row. A previous
`station-snapshot` cache entry outranks a later message-list entry at the same
sequence. Optional error fallback can also retain the previous attempt's error.
Refreshing without invalidation therefore restores the old terminal projection.
Updating the bubble alone leaves its operation failed.
The attempt-scoped ordered reading cache also retains a verified terminal
record when only the folded message list changes. A successful Store result
can therefore coexist with an empty visible answer.
Station's proto JSON uses original field names (`attempt_id`). Parsing retry
as an untyped record leaves `attemptId` undefined, preventing the new attempt
from reaching the runtime even when camel-case test doubles pass.
The persisted retry `message_revision` may contain `turn_id` without a Topic
field. The Rust live transport binds missing identity, but the replay emitter
previously omitted that same binding. The reading owner then dropped the
revision's empty Topic and correctly rejected the incomplete event count.

## Mitigation

After a successful retry command, the existing chat revision owner invalidates
the exact conversation cache before reading the revised Station list. A terminal
result reconciles through `reconcileRecoveredTurn`, preserving the original
operation identity and clearing its error on completion. Station remains the
owner of the durable input, Turn and immutable attempt history.
The successful command publishes the returned attempt through the existing
Turn admission event. `chatRuntime` restarts the original Turn's replay from
sequence zero and refreshes its ordered reading through the Station fence.
Superseded reading requests settle before the replacement read; original
verified rows survive until newer original events prove the new attempt.
Neither snapshot text nor folded assistant content becomes reading fallback.
The original Desktop API decodes `RetryTurnResponseSchema` through its existing
protobuf boundary before the Store publishes the attempt.
The original Rust replay emitter uses the same identity binding as the live
transport before forwarding any event. It retains explicit Station fields and
fills absent Turn/Topic fields from the authorized replay stream. Frontend
source envelopes do not substitute caller identity for missing source fields.

Terminal recovery must also carry the original typed failure payload into its
cache reconciliation and projected snapshot. A later FIFO task can advance
the selected Topic branch while the original task fails; its history page then
contains the original completed tool-call leg without the terminal assistant.
Promoting that leg to a status-only failed snapshot loses the original error
when the authoritative merge replaces the live projection. Preserve the
source event's error type and concrete reason on this local snapshot. Do not
infer an error from the sibling branch or retain a prior attempt's failure
after a successful retry.

Successful `done` and completed snapshots clear all prior failure fields,
including typed error, detail, recovery action and budget notice. Terminal cache
reconciliation writes an explicit empty `errorJson` on success so the existing
optional-field cache merge cannot restore a former attempt's failure. The native
ordered-reading Journey requires completed pixels without error text/type and
readable code-action labels, alongside the original source and feedback identity.
The original same-Turn assistant-leg folder applies that same successful
settlement when a later completed content leg follows an earlier failed attempt.
It retains the stable bubble ID and the final leg's byte-provenance ID, but
cannot inherit the former attempt's optional failure fields.

## How to detect a recurrence

Run `chat.lifecycleStaleVersion.test.ts`: its retry regression merges a newer
completed list row against an older failed snapshot using the actual cache
merger. It requires one original user/assistant pair, unchanged Turn and
operation identity, completed operation and no residual error.

Run the `agent-first-turn-native-e2e` Development Journey with a configured
model. Observe a real invalid-credential failure, restore the normal connection,
retry the original input and inspect both native pixels and Station readback.
The failed attempt must remain in history and a later attempt must complete
with the configured provider/model. Unit checks alone do not prove recovery.

The rate-limit/credential Development Journey requires the original Turn's
visible ordered text, ready state and attempt alongside completed execution.
Its DOM oracle must not accept assistant Store content alone.
`chatTurnReading.test.ts` covers a terminal cache refresh and late superseded
callbacks; `chatRuntime.test.ts` proves renewed same-Turn tail delivery and
rejection of callbacks from the retired recovery stream.
`desktop_api.retryTurn.test.ts` supplies the real proto-name JSON and binary
contract to the original API. Both must expose the same canonical attempt.
`replay_revision_retains_sequence_and_binds_its_authorized_topic` checks the
persisted revision shape through the original SSE parser and identity binder.
The native reading diagnostics compare the complete replay, including the
non-rendered revision, with Station's first/last/count snapshot.

`chat.recoveredToolProjection.test.ts` checks a real Store reconciliation
with the original terminal row absent and a completed FIFO successor present.
It retains the original tool identity, typed error and cached payload without
changing the successor. `chatRuntime.test.ts` exercises the original flat and
outcome error envelopes through live-tail closure into reconciliation.
