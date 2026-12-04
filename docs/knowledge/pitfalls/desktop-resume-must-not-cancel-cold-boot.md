---
kind: pitfall
title: Initial native resume cancelled Desktop cold boot
status: active
owns:
  - apps/desktop/src-tauri/src/application/wake_watchdog.rs
  - apps/desktop/src/kernel/wakeRecovery.ts
  - apps/desktop/src/kernel/wakeRecovery.test.ts
  - apps/desktop/src/kernel/loadingSurface.ts
related:
  - docs/client/desktop/runtime-projections.md
detected: 2026-11-23
owner: Client Platform
review-cadence: on-change
---

# Initial native resume cancelled Desktop cold boot

The native U01 journey reported intermittent Lynx CSS and dynamic-module load
errors even though the corresponding Vite responses were available. Native
logs showed a watchdog reload at three seconds, immediately before the
unfinished resource requests failed. Initial `RunEvent::Resumed` had armed
recovery before the renderer's event listener existed.

The boot and resume boundary is defined in
[runtime-projections.md](../../client/desktop/runtime-projections.md#63-boot-pipeline).
The existing wake acknowledgement now also confirms listener registration.
Native recovery starts only after that confirmation; frontend resume events
acknowledge liveness but do not reload a shell that has never painted.

The loading node is now retained to preserve its animation phase. Its owner
releases it through `data-hidden`; wake recovery must read that release state
and observe attribute changes. Requiring node removal would leave first paint
undetected and prevent recovery after later lost content. Each installation
initializes first-paint observation from the current document so an earlier
installation cannot authorize recovery during a fresh cold boot.

## How to detect a recurrence

Verify the cold boot and painted-shell recovery paths together:

```sh
pnpm --dir apps/desktop exec vitest run src/kernel/wakeRecovery.test.ts
```

Run the current-source native journey as well. Its initial launch and process
restart must mount the real UI and preserve the selected Topic. Inspect native
logs for watchdog reloads before React mounts. An HTTP resource probe alone
cannot prove WebView readiness.
