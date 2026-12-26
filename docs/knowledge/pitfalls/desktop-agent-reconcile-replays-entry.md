---
kind: pitfall
title: Agent background reconciliation must not replay page entry
status: active
owns:
  - apps/station/app/subserver/agent/handler/event_stream_handler.go
  - apps/station/app/subserver/agent/handler/event_stream_handler_test.go
  - apps/desktop/src/runtimes/agentCapabilityRuntime.ts
  - apps/desktop/src/runtimes/agentTopicRuntime.ts
  - apps/desktop/src/runtimes/chatTurnReading.ts
  - apps/desktop/src/store/agent.ts
  - apps/desktop/src/store/agentTopics.ts
  - apps/desktop/src/store/chat.ts
  - apps/desktop/src/components/AgentSidebar.tsx
  - apps/desktop/src/components/ChatInput.tsx
referenced-by:
  - docs/client/desktop/runtime-projections.md
related:
  - docs/client/common/ui-identity/frontend-component-tree.md
detected: 2026-11-01
---

# Agent reconciliation replays entry

## Symptom

An idle Native Agent workbench feels periodically refreshed even though its
document and page root survive. Topic actions disappear into synchronization
feedback and current history is repeatedly republished.

A background process can also complete a fresh Turn while the viewport still
shows its producing Turn. Station has committed the reply, but periodic-only
Topic discovery leaves it absent until the next timer tick.

## Root cause

Capability and evaluation timers both reload the Agent roster. Allocating an
equal roster array triggers a Topic runtime subscriber that mistakes allocation
for Agent selection. Alongside its own timer, that runtime replays cache
bootstrap, background history sync and authoritative message refresh. Equal
Topic/message arrays invalidate renderer selectors, and the loading flag
replaces the established Topic action strip.

Composer feedback also overrode the ready admission state with checking while
warmup read capabilities for an Agent with no enabled bindings. Missing
readiness snapshots made each background request toggle the badge color.

The existing Agent event stream carried Turn lifecycle events, but its consumer
only refreshed capability authority. Queue polling covered visible pending
operations, so a new background Turn that quickly left FIFO had no immediate
message-discovery path. Joining an in-flight read without marking invalidation
could also swallow a completion that occurred after that read's snapshot.

The native POST subscription wrote connection and event frames without flushing
the existing HTTP response. Its command returned a stream identity, but the
consumer received no event before the proxy returned 502. A working separate
GET transport did not prove the POST transport used by Desktop.

## Mitigation

Use TanStack Query structural sharing at JSON projection commit boundaries.
Compare canonical selected-Agent identity, coalesce same-Agent reconciliation
and reserve cache bootstrap for cold entry. Keep established actions and
accepted empty content during background reads. Selection invalidation refreshes
capability authority without reloading global directories. Draft reconciliation
must preserve local rejection and composer state. Retain periodic/event recovery
and publish actual authoritative changes.

Checking feedback applies only when admission is unresolved or a save is in
progress. A ready model-only composer retains its admission state while
capability discovery runs.

The original session-owned Actor directory stream now replaces the former
selected-first per-Agent stream set. It publishes scoped Topic invalidations
for Turn lifecycle, committed Conversation changes and connection events.
The Topic runtime refreshes the affected Agent without selecting its Topic;
message and artifact reads stay on the current selection. The original reading runtime consumes the
synchronized Turn's original events. An invalidation during a read requires one
trailing read. Capture Actor, Station and Session epoch values before awaiting;
Agent selection generations retire A → B → A work. Keep periodic recovery,
without additional page effects, per-row streams, synthetic messages or admissions.

An accepted Topic model save retains Station's new Conversation version and
update time. The existing Topic runtime projects that advancing revision into
the selected chat session synchronously; retry must not wait for a timer or
reload the whole history to obtain it. Account/reset fences, current Agent/Topic
ownership, revision ordering and subscription lifetime remain mandatory.
The Native update boundary omits untouched optional fields so a model-only save
does not send unrelated title, description, metadata or branch updates.

The reading owner keeps reasoning and other unchanged-row events in the same
bounded publication buffer as text. Replaying an event burst must retain all
original sequences without dispatching a React update for each thinking token.
Changed rows, attempt/lifecycle boundaries and replay fences flush the buffer.

The original POST handler uses the existing checked SSE writer for connection,
error, replay and live frames, and flushes idle heartbeats. A failed write or
flush returns immediately and releases the original subscription. Keep the
same event serialization, native channel and bounded consumer ownership.

## How to detect a recurrence

Run the Agent native Topic Journey across at least two real reconciliation
periods without invoking Harness reconciliation during observation. Compare
document/page/message/action identity, reading position, focused composer and
draft; observe a real changed Topic after background refresh. Capture Native
screenshots and command names/counts without prompts, credentials or arguments.
Assert settled composer readiness across warmup and periodic requests, including
the no-enabled-bindings case; attribute-only color changes can flash without
replacing a node or changing its geometry.
Check `agentTopicRuntime.test.ts`, `agent.test.ts`, `agentTopics.test.ts` and
`chatMerge.test.ts` for duplicate reads and unchanged projection identity.
Source checks alone do not prove Native continuity.

A narrow recurrence is the in-flow `topicSyncing` line. `loadTopicsForAgent`
used to set `loadingAgentIds[agentId] = true` on every 60s periodic and
turn-event read, even after an accepted list existed. `AgentSidebar` then passed
`syncingLabel`, and `AgentTopicRail` rendered a `role="status"` `Text` at the top
of the topic `ScrollArea`, pushing the active row (e.g. `# 3`) down for the
whole request window and back when it resolved — perceived as the Topics panel
"refreshing" once per minute. The fix splits first projection from background
refetch: a module-level `loadedTopicAgents` set gates the loading flag (only a
never-loaded Agent shows loading), background success/failure leaves
`loadingAgentIds` untouched, and `AgentSidebar` suppresses `syncingLabel` while
rows exist. Detect recurrence by sampling the active topic row's viewport y
across two real 60s periods: it must stay constant and no in-flow status line
may mount on an established rail. The store test asserts a background read
never flips `loadingAgentIds` to `true`; the sidebar test asserts no sync label
with a populated list.

The request dot navigator went through two interaction revisions. The first
hover-scrub magnifier moved the emphasized dot/row with every pointer move
(the "乱跳" complaint) and was replaced by a click card. The final contract
(`ConversationIndex` in `packages/ui/composite/src/conversation/conversation-index.tsx`):
mouse HOVER on the rail reveals a stable native-scroll `listbox` card (no
scrub mapping; touch/pen and keyboard use click/ArrowDown), with a 200ms
leave delay bridged across rail→card. The card OVERLAPS the rail: Popover
`overlapAnchor` + `gap={0}` aligns the popover border-box left/top to the
rail's left/top (AX-verified 736==736) so it covers the dots starting at the
rail's left boundary; `centerAlong` centers the card on the rail cross-axis so
the tall card shares the dots' horizontal centerline (AX cy 487==487). The
rail fades out while `data-open` (opacity-only so the anchor rect never
changes). Edge flicker at the rail/card boundary had two causes and both are
fixed: never set `pointer-events:none` on the fading rail (it retargets the
pointer and oscillates enter/leave; the portal card already paints above and
covers it), and the hover enter/leave surface must cover the WHOLE popover —
move the 6px padding onto `.pt-conversation-index-list` (popover padding 0)
so the former padding ring keeps the card alive, with a 200ms close bridge.

Bottom-end spy trap ("最后一个滚动不到/到底会卡一下才到最后点", dot stuck on
second-to-last): the reading index is found from the first virtual item crossing
a top line (`scrollOffset + 20`). A tall final assistant reply can keep that top
line inside the PREVIOUS turn even at scroll end — with the math
`line = scrollHeight - clientHeight + 20`, the line still lands in the prior
tall answer. A fixed near-bottom distance snap (e.g. 24px) is not a real fix:
the virtualizer reserves `bottomClearance=28px` padding, so a manual "visual
bottom" stop can sit outside the window and the switch lands late with a
catch-up jump. The correct, size-driven signal is geometry:
`isLastPromptInView` measures the last prompt row's real rect against the scroll
viewport and `resolveReadingMessageId` activates the last prompt as soon as it
enters past a 16px bottom tolerance — i.e. while scrolling INTO the last turn,
not at the end. The id is pushed to the parent in `useLayoutEffect` so the dot
commits before paint with no one-frame lag. A `distanceFromEnd <= 24px` branch
remains only as a fallback when the row is unmeasured; `null` for
absent/zero-height hosts (jsdom/hidden) disables both. Regression tests are in
`MessageList.locator.test.tsx`; verified both directions on-device (early switch
on entering the last prompt, and switching back after scrolling up).

All floating surfaces must share ONE entrance motion. The primitive
`pt-surface-in` in `packages/ui/web/src/styles.css` drives every
`.pt-overlay.pt-popover/.pt-menu/.pt-dialog/.pt-drawer`; its timing comes from
the single tokens `--pt-motion-overlay` (240ms) and
`--pt-motion-overlayEase` (`cubic-bezier(.22,1,.36,1)`) added to
`packages/ui/tokens/src/index.ts`. Bespoke flyouts must consume the same
tokens/keyframe family rather than hardcode their own duration/easing: the
chat search drawer (`pt-conversation-search-in`), bottom sheet
(`pt-sheet-in`) and composite global search (`ptc-search-in`) were aligned.
Do not reintroduce per-component entrance animations or a fast 140ms
`--pt-motion-surface` timing for surfaces (that read as "闪快"). Tooltips stay
instant by design (hover hints, not surfaces).

The model-save tests require an advancing accepted version before immediate
Retry and reject older or retired responses without another history read.
The native Conversation update test inspects the actual transport request:
absent fields stay absent and explicitly supplied empty values remain in the
request. Station retains ownership of mutation semantics.
The reading-owner burst test requires one publication for the full reasoning
burst, complete original events and the subsequent text/terminal flush.
The original first-turn native Journey must repair its same Provider, select
the model and Retry the unchanged failed Turn without reloading the Topic.

The original U05 process-exit follow-up must become visible within its unchanged
30-second native wait without a user send. Preserve original process output,
fresh Turn identity and zero user-message creation. The Topic/runtime tests
require immediate and trailing reads, reject foreign and retired scopes, and
retain the 60-second dropped-event backstop.

`TestAgentSubscribeFlushesConnectionAndOriginalTurnEvents` must observe the
connection and original lifecycle frames while the subscription remains open.
The invalid-request and disconnected-transport tests require flushed errors
and immediate release. Run these with `go test -race`; a native subscription
command's successful return is insufficient evidence of event delivery.
