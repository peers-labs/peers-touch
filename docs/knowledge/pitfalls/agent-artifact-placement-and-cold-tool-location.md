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
