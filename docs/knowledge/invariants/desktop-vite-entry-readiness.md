---
kind: invariant
title: Desktop Vite readiness includes a dependency canary
status: active
owns:
  - tooling/devctl/desktop.mjs
  - tooling/devctl/test/desktop.test.mjs
referenced-by:
  - docs/knowledge/README.md
related:
  - docs/architecture/engineering/toolchain/design.md
detected: 2026-09-29
---

# Desktop Vite readiness includes a dependency canary

## What must hold

Desktop startup MUST treat Vite as ready only after a dependency canary that
imports generated protocol bindings succeeds, the transformed local module graph
has been fetched, and the canary succeeds again. Startup itself is complete only
after the WebView reports that React mounted. An open TCP port, root document
response, or shallow renderer entry transform is insufficient.
The graph includes both absolute and relative same-origin imports. Vite's
optimized dependencies import shared chunks through `./chunk-…`; omitting those
edges leaves their first transforms on the WebView's startup path. Bare package
names and foreign origins remain excluded, and missing chunks or the original
graph bound still fail startup.
Import edges come from the existing TypeScript parser, including literal
dynamic imports. Comments and vendor error messages containing import examples
are not graph edges; invalid transformed JavaScript remains a startup failure.

The Vite dev server MUST send `Cache-Control: no-store` for every runtime mode.
WebKit otherwise retains transformed module responses across Vite restarts and
can reject a new entry graph even when every current HTTP request succeeds.

Lynx runtime JS/CSS assets MUST remain available when dependencies resolve
outside the workspace through package-manager links. Vite may add the exact
resolved SDK static directory to its serving allowlist; it MUST NOT disable
filesystem restrictions or allow an arbitrary external directory.

## Why this is non-negotiable

Vite can successfully transform `/src/main.tsx` before its transitive imports
have completed their first transform. Starting Tauri at that boundary lets the
WebView fail its one-shot entry request when a dependency such as
`desktop_api.ts` cannot yet resolve a generated protocol module, leaving the
window on the boot error surface after Vite recovers.

Startup and status reuse must share the same dependency canary. Startup must
also fail closed and stop its managed processes when the receiver-side mount
signal is missing or the early boot bridge reports a resource failure.

## How to verify

- `node --test tooling/devctl/test/desktop.test.mjs` passes.
- `rg -n "desktopViteReadinessUrl|waitForDesktopVite" tooling/devctl/desktop.mjs`
  shows the dependency canary, module-graph warm-up, and second startup probe.
- `rg -n "waitForDesktopFrontend|React app mounted" tooling/devctl/desktop.mjs`
  shows the receiver-side startup gate.
- `rg -n "Cache-Control.*no-store" apps/desktop/vite.config.ts` shows the
  normal dev runtime does not reuse stale transformed modules.
- A cold `make desktop` reaches `shell:end` and `identity:end` without
  `RESOURCE LOAD ERROR` or `React did not mount`.

## Crosswalks

- Developer Toolchain lifecycle: `docs/architecture/engineering/toolchain/design.md`.
