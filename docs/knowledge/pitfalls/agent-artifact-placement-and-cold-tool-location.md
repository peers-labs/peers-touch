---
kind: pitfall
title: Agent artifacts repeated and restored tool locations lacked runtime receipts
status: active
owns:
  - apps/desktop/src/components/messages/TurnArtifactBar.tsx
  - apps/desktop/src/components/messages/ToolCallCard.tsx
  - apps/desktop/src/components/messages/AssistantMessage.tsx
  - apps/desktop/src/components/messages/TurnOrderedReading.tsx
  - apps/desktop/src/store/workspaceFs.ts
  - apps/desktop/src-tauri/src/interface/tauri_commands/agent_workspace_fs.rs
  - tooling/acceptance/gates/agent/workspace_artifact_journey.py
  - tooling/acceptance/gates/agent/workspace_artifact_journey_test.py
related:
  - docs/client/desktop/runtime-projections.md
  - docs/client/common/ui-identity/modules/agent/README.md
detected: 2026-11-29
---

# Repeated artifacts and cold tool locations

Tool cards and the final assistant node both rendered ordinary file and command
artifacts. Ordered result rows added a third location for images. Excluding
BEFORE snapshots or MCP content IDs did not establish one place for the remaining
originals.

`TurnArtifactBar` owns placement. AFTER workspace files and untyped historical
files/images belong to the final assistant node. OUTPUT, STDOUT, STDERR, MCP
and Browser originals belong to their original ToolCall. BEFORE remains stored
for inspection. Typed contents select exact validated resource IDs and the
general lists exclude those IDs. Ordered result rows retain their chronology
without another artifact renderer. Do not hide duplicate DOM rows in an oracle
with a Set.

Native CLI OUTPUT belongs to its original native item and attempt, without
inventing a Peers ToolCall. Native AFTER files use the same final-node placement;
BEFORE remains inspection-only. Started, completed and late-capture events
update one item row in the original ordered reading, while the event map keeps
every original sequence. Retry reads the original event, never executes the
command again or rewrites its outcome.

Native capture retry opens the exact item card in ordered reading. That card
is independent of the message's general diagnostics disclosure. The original
CLI Journey timed out on that unrelated disclosure after creating the expected
pending HTML source. Reveal the original item toggle before checking visibility,
then use its real expansion and retry controls. Keep the unique pending source,
original event hashes, complete entry bytes and recovered-reader checks; neither
an internal capture call nor opening general diagnostics supplies that proof.

After a cold restart, Provider history can contain only the ToolCall ID, name
and arguments. The original `toolRuntime` restores result and device identity
from Station diagnostics. The card consumed that projection, while the
workspace opener read only the incomplete message cache and refused the same
visible location.

The workspace opener consumes the same original resolver after checking the
message's Turn, ToolCall and tool name. It still checks the current device,
native authorized root and Topic/Session generation and reads actual native
bytes. A restored receipt is location evidence; its old content is not the
current file.

Opening an applied write/edit/patch uses that same original receipt resolver
and native root-bound reader. A patch exposes each applied path separately;
unapplied members and joined labels cannot grant a location. Before reading,
the opener adopts the already verified native root listing and marks it loaded.
Otherwise File dock's first bootstrap can clear the newly opened file when it
discovers that root. The verified listing also supplies Git capability for the
current diff; an unopened dock cannot infer it from its empty cache.

A live receipt can complete before its device identity arrives in diagnostics.
When a location requires a device, terminal status must not exclude an
incomplete device projection from the original diagnostic reconciliation.
Ordinary terminal reconciliation still skips complete execution receipts.
The shared resolver retains the terminal
message's result and arguments while filling missing device/owner fields from
the same tool's matching terminal projection. A click that precedes hydration
awaits that original reconciliation and rechecks Topic/Session before native
access; a late or foreign projection cannot grant access.

The native directory listing must also project write/edit/patch root identities.
Each identity uses its own original capability ID through `workspace_grants`;
read/list identities cannot translate those receipts. Reusing a physical path
in a unit fixture misses this boundary, because actual receipts contain opaque
capability-specific locators. The Native Journey must click the actual receipt.

## How to detect a recurrence

Run the real component and Store regressions:

```sh
pnpm --dir apps/desktop exec vitest run \
  src/components/messages/AssistantMessage.resources.test.tsx \
  src/store/workspaceFs.test.ts
```

They cover ordinary writes, logs, images, typed resources, multiple legacy
assistant nodes, cold Provider-only history, foreign projections and native
read boundaries. The original diff and artifact Native Journeys separately
verify rendered ID multiplicity and reopening a current file after version
history is restored. Source checks alone do not prove those Journeys.

## Prose file mentions reuse receipts; they are not a second artifact renderer

A file name in the answer becomes a link when a real TurnArtifact or the
original matching read/list/applied-write receipt backs that name. Read/list
files are existing resources, not fabricated TurnArtifact records. Only files
mentioned in the answer join the below-answer result references. Duplicate
names for different paths remain plain text unless the full path disambiguates.
The shared Markdown renderer links sanitized text and exact filename code
spans. An existing local Markdown link binds only an exact receipt-backed
target; an external URL retains its original owner regardless of its label.
The below-answer references select the same rendered links, so filename
substrings, ambiguous basenames and fenced code cannot add another file.
Raw HTML cannot assign a
receipt index or click handler. Each href identifies its original resource;
click dispatches through `openTurnArtifact` or `openToolFileLocation`, whose
original owners validate the current conversation and native location.
The mention is navigation to the existing owner: it does not change placement
(AFTER/untyped stay at the turn tail; OUTPUT/STDOUT/STDERR/MCP resources stay
at their ToolCall) and it must never extract artifacts from message text. The
turn-tail card gives each artifact exactly one open entry: the file name link
carries the `data-pt-agent-turn-artifact-open` selector the Native Journeys
click, so no second button is rendered beside it.

Run `tooling.acceptance.gates.agent.workspace_artifact_journey_test` for the
original item reveal and refusal to depend on the unrelated diagnostics header.
Reprove pending capture, native retry and complete recovered bytes through the
same `agent-cli-provider-primary-native-e2e` Journey.
