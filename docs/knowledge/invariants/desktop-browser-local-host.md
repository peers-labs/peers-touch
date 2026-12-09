---
kind: invariant
title: Desktop Browser runs as a real local window
status: superseded-by:desktop-embedded-browser.md
owns:
  - apps/desktop/src-tauri/src/application/browser/
  - apps/desktop/src/store/browserSessions.ts
  - apps/desktop/src/components/agent/workbench/
referenced-by: []
related:
  - docs/architecture/domains/agent/task-workbench/design.md
detected: 2026-12-08
owner: desktop-agent-runtime
review-cadence: on-change
---

# Desktop Browser runs as a real local window

本条保留旧 CDP 产品路径的历史。Owner 已选择原生内嵌与同标签页调试；
当前约束见 [desktop-embedded-browser.md](desktop-embedded-browser.md)。

## What must hold

The Agent Browser capability MUST run a Chromium/Chrome process on the user's
own device, attached over CDP to the Desktop Rust worker, and by default it
MUST map a real, visible local browser window (headful). It MUST NOT run the
browser on the Station/remote host and present the user with a remote
desktop or a cast-only surface as the browser itself. The in-workbench
screencast is the agent's observation/input stream over the same local Page,
not a substitute for the local window. Headless is allowed only as an
explicit CI/acceptance mode (`PT_BROWSER_HEADLESS=1`).

Host discovery MUST include the standard per-OS install locations that are
absent from a GUI app's minimal `PATH` — on macOS the
`/Applications/<Browser>.app/Contents/MacOS/<binary>` and
`~/Applications/...` bundles (Chrome/Chromium/Edge/Brave/Arc) — in addition
to `PT_BROWSER_BIN` and `PATH` bare names. Readiness (`browser_host_info`)
is the only advertisement proof; config or MCP presence is not readiness.

## Why this is non-negotiable

A remote/cast browser breaks the product's device-local trust and UX model:
users expect the agent to drive the browser on their machine with their
device context, and a headless cast-only panel is indistinguishable from a
remote browser ("你远端打开，变成投屏了？没有哪家 agent 是这么做的"). It also
mislocates credentials/profile isolation and makes human takeover unnatural.
The 2026-12-08 corpstable acceptance reproduced the concrete failure: on a
Mac with Chrome in `/Applications`, the old resolver only searched `PATH`
bare names and defaulted to `--headless=new`, so the panel showed
"No verified browser host on this device" and, after a `PT_BROWSER_BIN`
workaround, only a headless screencast. The Station already stores session
metadata only (`agent_browser_session`); moving execution remote would
violate the task-workbench device-attachment contract.

## How to verify

- `cargo test --bin peers-touch-desktop application::browser::` — includes
  `standard_candidates_include_system_chrome_bundle`,
  `resolver_prefers_existing_forced_binary`,
  `path_lookup_finds_named_executable_in_path_dir`,
  `headless_flag_is_opt_in_only`; all must pass.
- On a Mac with Chrome in `/Applications` and NO `PT_BROWSER_BIN`, launch the
  installed Desktop, open the Browser panel / run a browser task: a real
  Google Chrome window must appear (process args must NOT contain
  `--headless=new` unless `PT_BROWSER_HEADLESS=1`), and the panel stream must
  still render.
- `rg -n "headless is the only mode|never needs an OS window" apps/desktop/src-tauri/src/application/browser`
  must return zero hits (old cast-only wording removed).

## Crosswalks

- Related acceptance evidence:
  `.local/development/agent-capability-acceptance-20261208/acceptance-report.md`
  (worktree-local, not committed).
