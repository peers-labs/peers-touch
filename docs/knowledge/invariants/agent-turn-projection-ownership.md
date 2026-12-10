---
kind: invariant
title: Agent turn projections retain admission and operation ownership
status: active
owns:
  - apps/desktop/src/store/chat.ts
  - apps/desktop/src/store/chatTurnIdentity.ts
  - apps/desktop/src/components/ChatInput.tsx
  - apps/desktop/src/components/composer/SendControl.tsx
  - apps/station/app/subserver/agent/service/turn_service.go
  - apps/station/app/subserver/agent/service/turn_runtime_budget_test.go
  - apps/station/app/subserver/agent/service/turn_evidence_service.go
  - apps/station/app/subserver/agent/service/turn_evidence_test.go
  - apps/station/app/subserver/agent/service/error_classifier_service.go
  - apps/station/app/subserver/agent/errcode/error.go
  - apps/desktop/src/services/desktop_api.ts
  - tooling/acceptance/gates/agent/chat_conversation_scenarios.py
  - apps/station/app/subserver/agent/service/tool_dispatch_service.go
  - apps/station/app/subserver/agent/service/revision_tool_recovery.go
  - apps/station/app/subserver/agent/service/runtime_authority_service.go
  - apps/station/app/subserver/agent/service/turn_direction_service.go
  - apps/desktop/src/runtimes/toolRuntime.ts
  - apps/desktop/src/services/appRuntime.ts
  - packages/client-chat-core/src/orderedTurnReading.ts
  - apps/mobile/src/runtimes/agentEvents.ts
  - apps/mobile/src/runtimes/agentRuntime.ts
  - apps/mobile/src/features/agent/agentProjection.ts
  - apps/station/app/subserver/agent/service/conversation_service.go
  - apps/station/app/subserver/agent/handler/conversation_handler.go
referenced-by: []
related:
  - docs/architecture/domains/agent/modern-chat-agent/design.md
  - docs/architecture/domains/agent/execution-plans/20261025-agent-usability-depth/plan.md
detected: 2026-10-29
---

# Agent turn projection ownership

## What must hold

Admission binds the exact optimistic message before a turn-based snapshot match.
When a folded snapshot arrives first, the identified optimistic row is absorbed
into its authoritative row, including when that row already matches by ID.
One admitted turn must not leave an unbound loading assistant behind.

Accepted composer cleanup belongs to the chat Store's submitted Topic,
Session/reset generation and draft revision. Clearing the currently mounted
input from a delayed callback can erase another Topic or a later edit. Draft
promotion moves the revision with its content. Only accepted attachment
references are detached; later references remain staged. An attachment mirror
cannot publish a rendered list already replaced by a Topic-switch effect.

The composer keeps Send and Stop as separate actions while running. Readiness,
content and attachment state qualify Send; a running turn alone does not disable
it. Button and keyboard submissions share the Station-owned FIFO admission path.

Stop resolves a running operation from the conversation's operation entries,
including recovered entries under parallel keys. It cancels only that operation
and settles only its assistant. Sibling operations, queued requests and their
buffers retain their state.

A pre-bound queued Turn leaving the pending list is not proof of completion.
Queue synchronization retains the original operation and requests its replay
until Station's terminal fact clears both the waiting message and admission
state. A running predecessor keeps its recovery slot; later sync retries the
departed Turn without replacing that predecessor or a sibling.

New tool batches that project chat messages lock their admitted turn before
capability, batch, message and conversation writes. Terminal settlement uses
the same turn-first order. Pinned batch replay retains its existing replay
contract and does not repeat projection.

A no-text terminal assistant extends the admitted turn's persisted chain and
inherits its branch and model. The currently selected conversation head is not
its parent authority. Settlement advances the selected head only when that head
still equals the terminal message's parent. Selecting another sibling while the
turn runs must not detach the admitted user message or switch the user back.

The native editor Journey exposed a completed final observation followed by an
empty failed answer: a matching call count at its limit was treated as a reason
to terminate before the next model response. Apply the admission boundary in
`modern-chat-agent/design.md` §10; retain the original counters and reject an
over-limit matching proposal rather than declaring its preceding receipt
terminal.

Default reading is the `chatRuntime`-owned attempt-scoped event projection.
Desktop and Mobile adapt their authenticated source envelopes to the one reducer
in `packages/client-chat-core/src/orderedTurnReading.ts`. Mobile retains the raw
Station envelope in generated TurnStreamEvent fields, including hidden/future
events and explicitly authorized source attempts. Its encrypted cache stores
those original events with the cursor; an incomplete cache resumes from zero.
No snapshot-text merge supplies missing reading rows.
The folded final message retains final-response bytes/ID for artifact and
feedback identity; its body and snapshot text cannot replace ordered reading.
Live and recovery source envelopes retain the Station and Session-epoch fence.
History completeness requires the authorized first/last/count snapshot.
Only verified eventless history has an explained legacy view.

The text/message transaction assigns the original message ID to both the
durable and live text event. Public process and final-answer anchors retain
that ID; matching content never supplies identity. A cold reading checkpoint
retains the exact user/assistant ID instead of replacing it with the Turn's
user request. Legacy messages without a Turn remain identified read-only
messages, and an assistant-only page still consumes its original Turn replay.

Trailing native activity updates retain the last model text as the answer when
the last non-native reading row is text. An intervening ToolCall/result still
keeps preceding text in process. Splitting never reorders or mutates the
original rows; late native items remain in the process/export sequence.

Tool presentation compares canonical decision revisions numerically with BigInt
before applying status or device enrichment. A newer decimal revision crossing
a digit boundary must not be rejected by string ordering. Same-terminal device
enrichment retains the original receipt arguments/result bytes.

The reading runtime consumes every original sequence before publishing UI state.
Live text publication is bounded to a 16 ms paint budget; tool, attempt, terminal
and replay fences flush the preceding buffered text. Replay reconciliation reads
the buffered latest record so an older snapshot cannot discard newer characters.
Session teardown cancels publication and drops former-account buffers. This
buffer is owned by the existing reading runtime and never supplies a second
source of history or substitutes flattened message text.

The original send-message Store also reduces every delivered text/thinking event
in sequence while publishing at most once per 16 ms text interval. Non-text,
completion and failure boundaries flush preceding text. Stop flushes delivered
text and its cursor before cancellation; reset/account epochs discard it.
Deferred publication resolves the original operation/idempotency key against
current message IDs and the submitted Topic buffer, never a captured message list.

Revision retry admission supplies the original Turn and a new attempt; it does
not supply a model tuple. Before runtime admission, restore Provider/model from
the owned original attempt's integrity-checked runtime snapshot. A changed Topic
override or account default cannot replace that identity. Current Provider and
capability authority must still be revalidated for the new attempt.
The original retry command carries the current owned Desktop capability session
through its typed request and revision executor config. Desktop uses the same
live-session resolver as Send; Station revalidates ownership, lease and capability
authority. Historical snapshots and Topic defaults cannot supply a device pin.

Provider recovery exhaustion preserves the final classification, retry decision
and wrapped cause through the existing terminal ErrorPayload. Desktop requires
the localized Provider failure contract before offering Retry; a generic
diagnostic cannot grant it. Wrapped EOF, network and deadline errors use standard
Go error identity rather than message matching. The Native recovery Journey must
observe Station admission clearing the submitted draft before typing the next
draft, and hold the Provider response with the existing fixture barrier until
that draft is visible. An optimistic Stop button alone does not prove admission.

The replay transport retains its last delivered sequence across failed read
connections. Subsequent read requests, reconnect controls and exhausted-retry
failure all use that cursor, including when a connection advanced beyond its
initial `afterSequence`. A confirmed recovery failure may follow CONNECTED
directly at the same cursor; it changes transport state without declaring the
Station execution terminal. Older sequences and retired transport generations
remain rejected. Reloading a nonterminal snapshot restarts the original Turn's
tail from the confirmed snapshot cursor.

Explicit rejection and continuation is one original decision command. Its full
source/version tuple participates in the decision hash; a replay keeps the
original tuple even after a lost acknowledgement. RevisionService admits the
new attempt inside that decision transaction. Denial, original-ID feedback,
snapshot, Topic CAS, revision event and new queue key commit together. The old
batch remains blocked and ordinary denial creates no continuation.
The worker requires every original member to be denied or genuinely APPLIED,
consumes original denial feedback and excludes denied tool/capability identities
before proposal. Its lease and emission fence remain the existing dispatch
owner. A blocked-batch scan must recheck its original attempt under the Turn lock
before interruption, so an old scan cannot settle the newly admitted attempt.
Desktop requires the typed acknowledgement and publishes its owned Agent/Turn/
new-attempt identity through `AGENT_TURN_ADMITTED`; the existing reading runtime
replaces the old tail. Composer drafts never become recovery input.
The recovery reading fence follows the integrity-checked source-attempt chain
from that committed snapshot. It retains original event IDs, sequences and call
IDs so the denied call remains visible. First/last/count cover these retained
events; the snapshot explicitly names their source attempts. Current status,
terminal detection and final text still belong to the active attempt. A retained
source error cannot close its new tail. Ordinary Retry has no recovery lineage,
and live callbacks from old attempts remain rejected.
The authenticated boot owner initializes `agent-tool` before `agent-chat`.
An idle ToolRuntime bootstrap must not erase original approvals restored by Chat
recovery or Topic history. Session/actor replacement retains the normal reset
and stale-read fences.
An assistant tool-call message completing does not settle its ToolCalls. A cached
proposal without an explicit tool status seeds an unresolved projection even
when its message-derived `pending` flag is false. Original replay and Turn
diagnostics then restore its approval identity. Only an explicit terminal tool
status fences later approval replay; a completed message is not an execution
receipt.
Live `tool_result` events and actor-scoped diagnostics retain the complete
accepted `bounded_result` envelope. Applying a second raw-text preview cap can
split JSON and discard real file counts, even when the file's own diff preview
is correctly bounded. `result_ref` keeps its independent preview role.
`TestTurnServicePublishesCompleteBoundedClientToolResult` checks the original
event publisher; `TestTurnServiceExportTurnDiagnostics` checks exact structured
readback beyond the text preview cap and retains its cross-actor refusal.
The runtime snapshot hash covers the entire recovery tuple, denied identities
and feedback message IDs. Changing any of those fields without updating the
committed hash invalidates both source reading and model dispatch. Snapshots
without recovery keep their original hash representation.
Denial feedback belongs to model context and may be outside the selected display
branch. Native proof uses the original Turn diagnostic message ID, tool role and
exact content hash; controlled Provider input must also contain the original
call ID and exact denial text. Display lineage must not be rewritten to satisfy
a feedback assertion.
Recovery request counts use the original last-user-content hash. Background
review may reuse tool history with a different final user prompt; merely seeing
a tool result does not identify a recovery dispatch. A second request for the
original input remains a failure. Failed native assertions retain their original
Turn/diagnostic/history and Provider request readback before validation.

## How to verify

- `TestToolLoopBudgetAllowsContinuationAtIdenticalBound` retains a permitted
  continuation, rejects the next matching call without changing its counters,
  and permits a different call. The existing total-bound and pre-dispatch
  budget regressions must still pass. The original native Computer Use Journey
  must complete its final answer after observing the saved editor state.
- `TestToolDecisionRecovery*` checks explicit admission, exact replay, invalid
  source/version/authority, transaction rollback, old-scan fencing, original
  denial feedback and a restarted worker's single dispatch. The original native
  Conversation Journey must also prove the visible continued answer, draft and
  denied original call under the same Turn, without any tool execution.
- `toolRuntime.test.ts` checks one rejection/recovery command, retained retry
  input, missing/foreign acknowledgement rejection, actor-scope fencing and the
  existing new-attempt reading event. It also seeds a completed assistant
  tool-call leg without a tool status and requires the original pending approval
  to recover, while a persisted execution receipt remains terminal.
- `appRuntime.test.ts` drives the original critical and idle boot owners with
  the real ToolRuntime. The original waiting approval and revision must remain
  intact after both phases, with one diagnostic read. The Native Conversation
  Journey must restore the same waiting question and its unsubmitted answer.
- `TestToolDecisionRecoveryReadingRetainsOriginalEvents` and
  `orderedTurnReading.test.ts` require the original denied call in recovery
  reading, current-only terminal state, explicit source authorization and
  ordinary Retry exclusion.
  Diagnostic `uint64` counters arrive as decimal strings. Zero execution
  assertions accept `0` and `"0"` and still reject nonzero or malformed counters
  and every execution/receipt identity.
- `TestToolDecisionRecoverySnapshotAuthenticatesRecoveryFields` changes each
  recovery identity with the committed hash unchanged and requires reading and
  dispatch refusal. `ToolRecoveryOracleTest` accepts durable diagnostic feedback
  outside display history and rejects missing facts, wrong roles or content.

- `chat.topicModelSelection.test.ts` checks inherited versus explicit command
  tuples, invalid-selection rejection, delayed Topic switching, edits that
  return to the same text, new attachments, draft promotion and retired
  account/reset callbacks. `agentTopics.test.ts` checks an old CAS response
  cannot retire a new same-Topic mutation.
- Desktop regression: `chat.admissionRecovery.test.ts` covers a snapshot before
  admission identity, an exact-ID snapshot with an additional correlated row,
  recovered Stop behind a completed primary, and preservation of siblings.
- `chat.turnQueueBinding.test.ts` covers an eventless departed Turn across
  repeated empty queue reads, original terminal cancellation, sibling retention
  and cessation of follow requests after terminal settlement. The original
  U09 Native Journey withdraws the selected folder grant and requires zero
  execution attempts plus removal of the visible waiting state.
- Station regression: `turn_terminal_message_test.go` verifies admitted
  lineage, retained sibling selection, terminal idempotency and pre-admission
  absence.
- PostgreSQL regression: `TestPostgresCancellationSerializesToolProjection`
  uses the existing `NCP_AGENT_POSTGRES_DSN` fixture input and a private schema.
  Its barrier forces cancellation to hold the turn while tool projection
  reaches that turn. Cancellation must commit, the late projection must observe
  the terminal fence, and history must contain one terminal assistant.
- Native Journey: send again through the visible Send button while a turn runs,
  observe FIFO, cancel the running recovered turn, and reload history. Inspect
  receiver-visible rows and Station lineage. Source checks and a skipped
  PostgreSQL fixture do not prove this Journey.
- `orderedTurnReading.test.ts` and `chatTurnReading.test.ts` check hidden-event
  gaps, contradictory duplicates, late prior-attempt terminal snapshots,
  bounded history replay, unchanged row identity and Session teardown.
  The runtime burst tests also retain every character/sequence with one bounded
  publication, flush tool/terminal/replay boundaries, and discard old-epoch work.
  `workspace_order_journey.py` compares actual native text/tool rows with the
  original Station events during streaming, terminal, transport recovery and
  physical Desktop reopening.
- `chat.admissionRecovery.test.ts` checks same-cursor live-tail failure, retained
  operation/message identity and rejection of older failure callbacks after a
  new transport generation. The native close/restore Journey first establishes
  a replay tail, receives a later original tool receipt, then cuts that transport,
  reloads the still-running snapshot and requires later ordered text without
  another execution.
- `TestTurnModelSelectionRetryHydratesOriginalAttempt` checks original identity
  after a Topic model change and rejects foreign actors, contradictory caller
  tuples and corrupted source snapshots. The native ordered-reading Journey
  retries a real failed continuation after an actual successful read.
- `TestErrorClassifierUsesWrappedTransportIdentity` rejects timeout text around
  EOF and retains real deadline identity. `TestProviderRetryExhaustionPreservesRecoveryAndCause`
  checks retryable disconnect and non-retryable format failure through terminal
  events and persisted error JSON. `desktop_api.providerFailed.test.ts` checks
  both stream envelopes and rejects incomplete recovery contracts. The original
  Conversation Native Gate must click Retry after disconnect, receive an actual
  Provider answer and retain the unsent draft.
