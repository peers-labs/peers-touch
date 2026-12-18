---
kind: pitfall
title: Extensions settings must compose peers-ui primitives
status: active
owns:
  - apps/desktop/src/components/settings/PluginSourcesSection.tsx
  - apps/desktop/src/components/settings/ExtensionsInstalledPanel.tsx
  - apps/desktop/src/components/settings/ExtensionsSettingsTab.tsx
  - apps/desktop/src/components/settings/extensionsControls.test.ts
referenced-by:
  - docs/knowledge/invariants/client-ui-identity-before-edit.md
related:
  - docs/client/common/ui-identity/components.md
  - apps/desktop/src/components/settings/channels/channelControls.test.ts
detected: 2026-12-17
owner: Client UI
review-cadence: on-change
---

# Extensions settings must compose peers-ui primitives

## Symptom

During the UEA plugin settings work, the Extensions surface shipped hand-rolled
control chrome even though `@peers-touch/ui` primitives exist and other settings
panels use them:

- the add-source form used native `<input>` elements with a local
  `fieldStyle` (`border: 1px solid #d7ddd9; borderRadius: 8; padding…`) instead
  of `Field` + `TextField`;
- errors/success were hand-painted `<p>`/`<span style={{ color: '#b42318' }}>`
  and one path rendered the raw backend `cause.message`;
- row actions were first reduced to ambiguous icon-only buttons
  (`server` / `unplug`), which the reviewer could not interpret.

The reviewer flagged this as a process failure: the UI Identity guidelines did
not drive component choice.

## Root cause

The edits were made inside a fast acceptance→fix loop and the agent anchored on
the pre-existing hand-written pattern already in the same file (the UEA slice
was itself built before the conformance gate existed). The path-based
`client-ui-identity-before-edit` invariant / `pt-read-before-edit` skill was not
loaded before editing `apps/desktop/src/components/settings/`. Two machine gates
also missed it: `primitive-layer-guard.mjs` scans `packages/prototypes` by
default and only covers `apps/desktop/src/components` under `--all` with a
shrinking baseline, and only the channel panel had a source-level primitive
conformance test. `tsc`/unit/locale checks validate behavior, not component
conformance, so they stayed green.

## Mitigation

### What was done in code

- `PluginSourcesSection.AddSourceForm` now composes `Field` + `TextField`; the
  local `labelStyle`/`fieldStyle` hard-coded chrome was deleted.
- Extensions errors/status render through the shared `Alert`
  (`tone="danger|success"`, `variant="inline"`); raw backend strings are mapped
  to localized messages (`registrationFailureText` maps the stable
  `DESIGN_AMENDMENT_REQUIRED` / no-actor-device-engine token).
- Installed-row actions are consistent compact icon+text `Button`s (the
  icon-only experiment was reverted because the glyphs were not expressive).

### What guards against regression

- `apps/desktop/src/components/settings/extensionsControls.test.ts` reads the
  Extensions sources and fails on any native `<input>/<select>/<textarea>`,
  missing `TextField`/`Alert` imports, or hand-painted `#b42318` error text.
  It runs in the normal desktop `vitest` job.
- The global ratchet `tooling/scripts/review/native-control-guard.mjs`
  (wired into `tooling/scripts/review/run.sh`, with a node:test) covers ALL of
  `apps/desktop/src` and `apps/mobile/src`: every native control is in an
  exact reason-coded approved inventory; new/unlisted controls fail and
  migrated entries must be removed (only shrinks). The inventory doubles as the
  global migration backlog.
- `tooling/scripts/review/ui-standards-guard.mjs` + `ui-standards.baseline.json`
  extend the ratchet to native `<button>` growth, hand-painted semantic danger
  hex, and hardcoded CJK JSX/prop literals (comment/protocol-aware). The CJK
  rule is intentionally precise; a full no-hardcoded-English-strings rule needs
  an AST check and stays on the i18n review path.
- The broader pattern is `channels/channelControls.test.ts`; new settings
  subtrees should add the same source-conformance test rather than rely on the
  opt-in primitive guard.

## How to detect a recurrence

```bash
node tooling/scripts/review/native-control-guard.mjs
cd apps/desktop && npx vitest run src/components/settings/extensionsControls.test.ts
rg -n "<input|<select|#b42318" src/components/settings/PluginSourcesSection.tsx \
  src/components/settings/ExtensionsInstalledPanel.tsx
```

Both must be clean / the conformance test must pass.

## Crosswalks

- Invariant `invariants/client-ui-identity-before-edit.md` requires loading UI
  Identity before any `apps/desktop/src/components/` edit.
- `docs/client/common/ui-identity/components.md` §7 mandates `TextField`/`Field`
  for inputs and bounded rounded rectangles.
