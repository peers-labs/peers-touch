---
status: active
owner: Client Platform Team
updated: 2026-12-24
review-cadence: on-change
related:
  - docs/client/common/ui-identity/component-architecture.md
  - docs/architecture/platform/client/ui-system/component-bom.json
---

# Component Deletion Register

Every local UI component/export that is deleted or merged is recorded here.
Git history is the implementation record; this ledger is the human-facing
account of what disappeared, why, and what replaces it. Entries are append-only
for shipped removals; do not silently delete a public symbol without a row.

## 2026-12-24 — Module gantry unification

The five module top bars (Settings groups, Plugin Apps/Agent, Moments/Circles,
Chat Messages/People, Agent Tasks/Agents) had converged on the same compact
`Segmented` but used three different outer frames with divergent padding and
geometry. They are now one component, `ModuleGantry`
(`packages/ui/composite/src/frame/ModuleGantry.tsx`), with `bar` and `rail`
presets. Modules inject `tabs` / `search` / `actions`; the frame owns
geometry and the search swap.

| Removed symbol / path | Was | Successor | Reason |
|---|---|---|---|
| `ScopeBar` — `packages/ui/web/src/scope-bar.tsx` | Generic bar frame (`SubBar` + `Segmented` + one search + one action) | `ModuleGantry` preset `bar` | Two frame implementations; action was single-only and lived in the base package. Merged into the single frame. |
| `MomentScopeBar` — `packages/ui/web/src/moment-scope-bar.tsx` | Moments-specific wrapper adding `sk-*` hooks/copy | `ModuleGantry` preset `bar` with `className="sk-moments-subbar"` + injected search/action | Thin duplicate composition; business copy/hooks now injected at the call site. |
| `CatalogRailHeader` — `packages/ui/composite/src/catalog-rail/CatalogRailHeader.tsx` | Rail frame with search-swap + compact node | `ModuleGantry` preset `rail` | Same frame concern as `ScopeBar`; merged so bar/rail are presets of one component. |
| `catalog-rail-header.css` | Rail geometry | `packages/ui/composite/src/frame/module-gantry.css` | Geometry moved with the canonical component. |
| `CatalogRailHeader.test.tsx` | Rail contract test | `packages/ui/composite/src/frame/ModuleGantry.test.tsx` | Test renamed/expanded for both presets. |

Call sites migrated in the same change: `SettingsPage`, `MomentsApp`,
`ChatSessionList`, `PeerUnifiedWorkRail`, `market-apps-home` (production), and
the `ChatRail` / `NavRailHeader` / `MomentsFeature` / `ElementSamples`
prototypes plus the source-contract tests that asserted the old paths.

The inner `Segmented` primitive (`packages/ui/web/src/selection.tsx`) is
retained unchanged as the single tab control; unifying the outer frame does not
replace it.

## 2026-12-24 — Domain composites leave the base package

The base package `@peers-touch/ui` (`packages/ui/web/src`) was the single home
for primitives but also carried product/domain composites. Those modules are
now physically moved into `@peers-touch/ui-composite` under `src/<domain>` and
the corresponding named/type exports are REMOVED from the `@peers-touch/ui`
barrel. There is no deprecated re-export shim: consumers import the symbols
from `@peers-touch/ui-composite`. The BOM location gate enforces that no
`domain`/`frame` module remains under `packages/ui/web`.

| Removed from `@peers-touch/ui` (old path) | New home (`@peers-touch/ui-composite`) |
|---|---|
| `moment-card`, `moment-circles`, `moment-comments`, `moment-composer`, `moment-sharing`, `feed-sort-float`, `moments.css` (`web/src/`) | `src/moments/` |
| `identity-card` (+css), `profile-cover` (+css) | `src/identity/` |
| `composer-model-picker` (+css), `composer-resource-controls` (+css) | `src/composer/` |
| `conversation-index` (+css), `piano-conversation-index` (+css) | `src/conversation/` |
| `turn-transcript` (+css), `thinking-view` (+css), `terminal` | `src/transcript/` |
| `browser-surface` (+css) | `src/browser/` |

Every exported symbol (including types and constants such as
`ConversationIndex`, `PianoConversationRail`, `ComposerModelPicker`,
`TerminalSurface`, `IdentityCard`, `MomentCard`, and their props/types) keeps
its name; only the package/path changes. The moved modules import base
primitives and the shared contracts/tokens/assets re-exported by the
`@peers-touch/ui` barrel, so `@peers-touch/ui-composite` keeps its closed
dependency boundary (react + `@peers-touch/ui` + relative modules, enforced by
`composite-layer-guard`). Call sites in `apps/desktop`, `apps/mobile`,
`packages/prototypes`, and the ui contracts/catalogue were migrated in the same
change.
