---
status: active
owner: Client Platform Team
updated: 2026-12-24
review-cadence: on-change
related:
  - docs/client/common/ui-identity/layout.md
  - docs/architecture/platform/client/ui-system/component-bom.json
  - docs/client/common/ui-identity/component-deletions.md
  - tooling/scripts/review/component-bom.mjs
---

# Component Architecture — Base / Frame / Domain

This document fixes where each kind of UI component lives. It is the
architectural companion to [layout.md §4.1 Module Gantry Symmetry](./layout.md#41-module-gantry-symmetry)
and the machine-enforced Bill of Materials
[`component-bom.json`](../../architecture/platform/client/ui-system/component-bom.json).

## 1. The three layers

| Layer | Meaning | Canonical home | Package | May import |
|---|---|---|---|---|
| `base` | Product-agnostic primitives and layout atoms (Button, Icon, Segmented, TextField, Dialog, Menu, ScrollArea, Flex/Grid, tokens, generic rich renderers such as Markdown/Terminal) | `packages/ui/web/src` | `@peers-touch/ui` | tokens/contracts/assets only |
| `frame` | Application/module **frame chrome** — the Module Gantry and its rail/bar presets, shell headers that compose base controls and own geometry/axes | `packages/ui/composite/src/frame` | `@peers-touch/ui-composite` | `base` (`@peers-touch/ui`) |
| `domain` | Product/domain composites (Moments, Agent, Chat, Plugin, Settings, Search surfaces) | `packages/ui/composite/src/<domain>` | `@peers-touch/ui-composite` | `base`, `frame` |

Dependency direction is one-way: `domain → frame → base`. `base` MUST NOT
import `@peers-touch/ui-composite` (enforced by `component-bom.mjs --check`).

Product composites (Moment*, IdentityCard, ProfileCover, ConversationIndex,
Transcript/Terminal, BrowserSurface, Composer pickers, …) live in
`packages/ui/composite/src/<domain>` and consumers import them from
`@peers-touch/ui-composite`. `packages/ui/web/src` contains only base
primitives/layout atoms. The BOM records each module's layer from its physical
location and the check fails on an unregistered, missing, layer-drifted, or
wrong-location module (a `domain`/`frame` module under `ui/web` is rejected).

## 2. The module gantry is the only frame

The hierarchy is fixed:

```
App shell → global SideNav → Module Gantry (one or more per module) → module content
```

`ModuleGantry` (`packages/ui/composite/src/frame/ModuleGantry.tsx`) is the
single frame component for every module top bar. It owns geometry, skin,
axes, search-open swap and narrow collapse. Business modules inject only:

- `tabs` — any number of scope tabs (label / icon / count);
- `search` — absent, inline, or toggle-to-field, with the module's copy;
- `actions` — any number of extension buttons/menus;
- `compactNode` — the declared rail slot for a current-tab menu;
- `density` — `default` or `chrome`; `chrome` is the verified denser geometry
  for a rail sharing a row with the native traffic-light band.

Rail and bar are two owned **presets** of the same component, not two
implementations. Bar box geometry is the base `SubBar` / `.pt-subbar` atom
(`padding-block: 8px 10px; padding-inline: 14px`); rail default is 52px with
`12px 2px 4px` padding, and rail `chrome` is 48px with `6px 8px` padding.

A module MUST NOT re-declare frame box geometry (height/padding/overflow) in
page CSS or re-implement tabs/search/actions with page-private
`*__subbar` / `*rail-header` classes. Those class names survive only as
surface/e2e hooks. The sole allowed page-level skin is a narrow **state**
rule on the hook class (for example the chat `data-rail-tools-compact`
padding/centering); it changes density for an explicit interaction state and
is covered by a source contract. Context-driven density differences go through
the `density` prop, never through competing CSS.

`SubBar` remains a generic base layout atom (the geometry primitive the
gantry composes); it is not itself a module frame.

## 3. Bill of Materials

Every non-test component module under `packages/ui/*/src` is enumerated in
[`component-bom.json`](../../architecture/platform/client/ui-system/component-bom.json)
with its layer and exports.

```sh
node tooling/scripts/review/component-bom.mjs --write  # regenerate after adding/moving modules
node tooling/scripts/review/component-bom.mjs         # CI check
```

Adding a component without a BOM entry fails the check. Removing/merging a
component additionally requires a row in
[component-deletions.md](./component-deletions.md).

## 4. Deletion registry

Every local component/export that is deleted or merged is recorded in
[component-deletions.md](./component-deletions.md) with the reason, the
successor, and the change/commit. History in git is not the registry; the
ledger is the human-facing record of what disappeared and why.
