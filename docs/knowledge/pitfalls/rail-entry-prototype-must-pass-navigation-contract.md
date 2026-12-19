---
kind: pitfall
title: Prototype rail entry must not bypass the locked navigation contract
status: active
owns:
  - apps/desktop/src/components/AppSideNav.tsx
  - apps/desktop/src/modules/navigationOwnership.test.ts
referenced-by:
  - docs/knowledge/pitfalls/extensions-settings-must-compose-ui-primitives.md
related:
  - packages/prototypes/shared/ui-system/DesignDirections.tsx
  - packages/prototypes/shared/ui-system/settings/sections/PluginsGovernanceSection.tsx
  - packages/prototypes/shared/ui-system/extensibility/plugin-entry-pref.ts
detected: 2026-12-17
owner: Client Navigation
review-cadence: on-change
---

# Prototype rail entry must not bypass the locked navigation contract

## Symptom

Commit `8f0dd0ad9` added a conditional `PrimaryNavAnchor pageId="applets"` to
the fixed bottom rail plus a Settings → Extensions "Show plugin entry in the
rail" switch. `navigationOwnership.test.ts` then failed two assertions:

- the primary-rail order must equal exactly
  `['search','peer','chat','agent','moments','settings']`; the extra
  `applets` anchor (inserted immediately before `settings`) made the actual
  array one element longer;
- `AppSideNav.tsx` must not contain `pageId="applets"`.

The feature was justified by the D21 North Star prototype
(`PluginsGovernanceSection` + `plugin-entry-pref`), which does render a
gated bottom-rail plugin/store button.

## Root cause

A prototype direction was treated as authority over the owner-locked
production navigation contract. The contract
(`navigationOwnership.test.ts`, owner-mandated order 2026-12-11, commit
`cd1b08754`) fixes the rail to six entries and explicitly keeps Applets under
**Settings → Advanced → applets**. The prototype rail button targets
`railTab='market'` — a **storefront** surface that does not exist in
production yet — not the existing `applets` page. Wiring it to
`pageId="applets"` both violated the contract and pointed the entry at the
wrong destination. The accompanying Settings switch therefore had no
contract-compliant consumer once the anchor was removed.

## Mitigation

### What was done in code

- `fd90a7bef` removed the `pageId="applets"` anchor and the
  `usePluginEntryStore` subscription from `AppSideNav.tsx`.
- Deleted the orphaned `PluginEntrySection.tsx`, its test, and
  `store/pluginEntry.ts`; removed its mount in `ExtensionsSettingsTab.tsx`
  and the added `layout.nav.applets` / `settings.extensions.entry*` keys.
- Shrunk `extensionsControls.test.ts` to the surviving Field/Alert
  assertions. The full D21 slice remains recoverable in history at
  `8f0dd0ad9`.

### What guards against regression

- `navigationOwnership.test.ts` pins the exact rail order and bans
  `pageId="applets"` / `pageId="marketplace"` in `AppSideNav.tsx`. It runs in
  the normal desktop `vitest` job.
- The contract also keeps Applets reachable: `CORE_PAGE_LIST` contains
  `applets` and the Advanced group `sectionKeys` contains `'applets'`.

## How to detect a recurrence

```bash
cd apps/desktop && npx vitest run src/modules/navigationOwnership.test.ts
rg -n 'PrimaryNavAnchor pageId=' src/components/AppSideNav.tsx
```

The anchor list must be exactly `search peer chat agent moments settings`
(moments is host-policy gated at render time but still part of the locked
order).

## Landing the D21 rail entry correctly

Do **not** re-add the anchor by editing the test. A real rail plugin/store
entry requires, in order:

1. an explicit product/owner decision to amend the 2026-12-11 rail contract
   (new order + the navigation owner doc and this test updated together);
2. the storefront destination the prototype calls `market` (the installed
   `peers.storefront` plugin surface), not the generic Applets page;
3. the prototype confirmation ledger entry for the affected shell;
4. the visibility preference wired to that entry with a working effect.

Until then, Applets stays reachable from Settings → Advanced → Applets and
the installed Peers Plugin Store from Settings → Extensions.
