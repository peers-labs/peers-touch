---
kind: pitfall
title: Acceptance production Desktop bundle crashes at UIProvider (null useState dispatcher)
status: active
owns:
  - apps/desktop/vite.config.ts
  - packages/ui/web/src/provider.tsx
  - tooling/acceptance/drivers/native/runtime.py
related:
  - docs/architecture/platform/runtime/service-coordination.md
detected: 2026-12-12
---

# Acceptance production Desktop bundle crashes at UIProvider

## Symptom

Every native macOS acceptance Gate that launches the prepared
`desktop-macos-native` cell fails at the first visible-navigation step with
`timed out waiting for visible Chat navigation`. The captured renderer
diagnostic is:

```
document.visibilityState = "hidden"
document.querySelector('[data-pt-primary-nav="chat"]') === null
location.href = tauri://localhost#/chat
```

The client app log shows a deterministic boot crash (~455 ms after launch,
every run):

```
showBootError: UI failed to start: null is not an object (evaluating 'I.H.useState')
[frontend] React render crash tag=app
```

Sourcemap maps the crashing component to
`packages/ui/web/src/provider.tsx:41` (`UIProvider`), first `useState`, and the
dispatcher access to `react@19.2.8/cjs/react.production.js`.

## Root cause class (confirmed 2026-12-12)

The decisive cause in the `peers-touch-show` worktree was **pnpm symlink
leakage into a temporary conflict-analysis install**:

```
apps/desktop/node_modules/react ->
  ../../../../../../../../../private/tmp/peers-touch-conflict-analysis-20261210/node_modules/.pnpm/react@19.2.8/node_modules/react
```

23 top-level links under `apps/desktop/node_modules` and 14 under the root
pointed into `/private/tmp/peers-touch-conflict-analysis-20261210`, while
`packages/ui` resolved React to the worktree's own
`node_modules/.pnpm/react@19.2.8`. Two physical React instances reached the
production bundle, so `UIProvider`'s `useState` ran against a null dispatcher
for its instance (`ReactSharedInternals.H === null`). Sourcemap mapped the
crash to `packages/ui/web/src/provider.tsx:41` ->
`react@19.2.8/cjs/react.production.js:526`.

Repair: `pnpm install --frozen-lockfile` at the repo root relinked every
dependency to the worktree store (29 s); afterward
`realpathSync(require.resolve('react',{paths:['apps/desktop']}))` points back
into `peers-touch-show/node_modules/.pnpm`, the boot crash count went to 0,
`shell:end` completed, and the nav step advanced.

A separate residual failure is the shared macOS session frame barrier
`Window painting paused; retry` / `visibilityState=hidden`; the project
already documents that shared-desktop semantic checks cannot be relabelled
isolated and the frame assertion must not be disabled.

## Why it matters

This is the common root cause behind the long-standing Chat pilot
`enter_chat_page` / visible-navigation timeouts and the federation lifecycle
Gate's final UI assertion. Backend/Tauri harness actions still succeed
(create/join/converge) because they invoke commands directly; only the React
visual shell is down, so Selenium `is_displayed()`/DOM navigation cannot find
the side nav. Do not misclassify these as federation or selector defects.

## How to verify

- Reproduce via any `--runtime-cell desktop-macos-native` Gate; inspect
  `evidence/*-app-log.log` for `React render crash` / `showBootError`.
- Decode with the build sourcemap (`dist/assets/index-*.js.map`,
  `source-map` `originalPositionFor` at the minified column).
- A correct fix must make the boot log reach `shell:end` without
  `React render crash` and the Gate's `[data-pt-primary-nav="chat"]` wait pass.

## Mitigation / interim

Federation backend behavior is verified independently of this crash
(API + real-client `federation_resolve OK` + 5 lifecycle backend assertions).
Native UI visibility assertions remain UNPROVEN until this production boot
crash is fixed or an isolated GUI session with a healthy build is used.
