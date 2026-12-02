---
kind: pitfall
title: Independently rendered table headers drift from row meaning and columns
status: active
owns:
  - packages/prototypes/shared/ui-system/settings/
  - packages/ui/web/src/data.tsx
  - tooling/scripts/ui-system/craft-battery.mjs
related:
  - docs/client/common/ui-identity/components.md
  - docs/architecture/platform/client/ui-system/specs/content.md
  - docs/knowledge/playbooks/ui-primitive-promotion.md
detected: 2026-11-17
owner: Client Platform / UI System
review-cadence: on-change
---

# Table headers and cells must share a schema

The global scheduled-task list placed task names under an “Owner Agent”
header, with Agent names as secondary text. Other settings lists independently
defined header grids and row grids. Narrow CSS hid the schedule or log message
cell while leaving a header in the wrong track; the tool list hid approval.
The file inventory had five independent columns without corresponding headers.

Use the existing DataTable owner and one column definition for header and cell.
Task, Agent, schedule and state each have a correctly named column. Embedded
tables use the parent card; the renderer owns the header and cell insets.
The owner may summarize secondary values in the first cell at a narrow
container width, but must retain every collapsed value. Header and cell
visibility change together. Message bodies, approval and actions stay visible.
Headless capability rows remain simpler lists with common layout tracks.

## How to detect a recurrence

The geometry battery checks shared column IDs, resolved positions, alignment,
retained compact summaries and the absence of a second embedded surface.
The settings logs and cron scenarios run that battery. Also verify file
deletion/restoration, device paging/removal/linking, log filters, and capability
import/enable/tool expansion through the built preview. A rendered prototype
does not establish production scheduling, storage or native runtime behavior.
