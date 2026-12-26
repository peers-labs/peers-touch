---
kind: pitfall
title: antd/LobeHub residue must not be reintroduced into client surfaces
status: active
owns:
  - tooling/scripts/review/antd-residue-guard.mjs
  - apps/desktop/src/
  - packages/prototypes/
  - packages/applets/
  - apps/x-config/console/
related:
  - docs/knowledge/invariants/client-ui-identity-before-edit.md
  - docs/knowledge/invariants/app-layer-must-not-restyle-primitives.md
  - docs/client/common/ui-identity/components.md
detected: 2026-12-26
owner: Client UI
review-cadence: on-change
---

# antd/LobeHub residue must not be reintroduced

## Symptom

Desktop, prototypes, official applets and the x-config console carried a second
component stack (`antd` v5/v6, `@ant-design/icons`, `@lobehub/ui`,
`antd-style`, `react-layout-kit`) alongside `@peers-touch/ui`. It produced
foreign blue-purple tokens, per-page `theme.useToken()` color lookups, static
`message`/`toast` channels, `.ant-*` CSS overrides, and acceptance selectors
bound to antd DOM (`.ant-modal-confirm`, `.ant-select-item-option`,
`.ant-drawer-close`). Mobile had already reached zero and its
`check-presentation-boundaries.mjs` baseline was 0, but the other surfaces had
no equivalent ratchet, so the residue could grow again.

## Root cause

The UI Identity contract historically allowed "LobeUI first, antd fallback",
and page-level migration happened incrementally without a tree-wide
dependency/import gate. Each migrated surface used peers-ui while legacy
pages kept antd, creating split-brain components, tokens and feedback
channels. Removing only imports in one app leaves antd in the lockfile while
applets or consoles still consume it.

## Mitigation

- `@peers-touch/ui` and `@peers-touch/ui-composite` are the only allowed
  implementation; the rule is stated in
  `docs/client/common/ui-identity/components.md` §1-2 and
  `docs/global/coding-standards.md`.
- `tooling/scripts/review/antd-residue-guard.mjs` is a shrink-only inventory
  (imports, `vi.mock`, production/harness `.ant-*` selectors, forbidden
  `package.json` dependencies) with `antd-residue.baseline.json`. New
  residue fails; migrated keys must be removed. It runs in
  `tooling/scripts/review/run.sh`.
- Replacing antd behavior never creates a page-local twin: missing
  primitives are promoted once in `packages/ui` (e.g. `Popconfirm`),
  feedback goes through the window-local `createFeedbackChannel()` /
  `feedbackChannel`, and tables use `DataTable` with one column schema.
- Query selectors in acceptance/e2e move to peers classes (`pt-select-*`,
  `pt-alert`, `pt-spinner`, `data-action-id`) or stable `role`/`data-*`
  markers, preserving assertion intent.

## How to detect a recurrence

```sh
node tooling/scripts/review/antd-residue-guard.mjs
rg -n "from ['\"](antd|@ant-design/|@lobehub/ui|antd-style)" apps packages apps/x-config
```

The guard baseline must only shrink and end empty. A new dependency in any
`package.json` or a new `.ant-*` selector fails review. Do not add a
compatibility alias or keep both stacks "for now"; migrate every consumer in
the same cut and delete the dependency.
