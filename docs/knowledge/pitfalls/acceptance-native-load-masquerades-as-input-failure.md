---
kind: pitfall
title: Loaded shared Mac masquerades as native Gate input/paint failure
status: active
owns:
  - tooling/acceptance/drivers/native/
  - tooling/acceptance/drivers/tauri.py
  - tooling/acceptance/gates/chat/drawer_layout.py
  - apps/desktop/src-tauri/vendor/tauri-plugin-wdio-webdriver/src/platform/pointer_input.rs
referenced-by:
  - docs/knowledge/playbooks/desktop-debug-runtime-with-qualified-chooser.md
related:
  - docs/architecture/engineering/material-atlas/execution-plans/20261211-acceptance-cost-reuse/outcome-comparison.md
  - tooling/acceptance/gates/chat/drawer_layout.py
detected: 2026-12-13
owner: acceptance-infra
review-cadence: annual
next-review: 2027-12-13
---

# Loaded shared Mac masquerades as native Gate input/paint failure

## Symptom

A macOS native Chat Gate (`chat-native-current-profile-two-client-e2e`)
produced a sequence of apparently unrelated failures on one shared Mac:

- cell writing `observation.json` failed with `OSError [Errno 28] No space
  left on device`;
- the file-chooser AX qualification failed with
  `NativeAXWindowsUnavailable axStatus=-25204 failureFunction=open_panel`,
  always after `axReadElapsedSeconds ≈ 1.50` (the probe budget);
- the drawer geometry was valid and all 11 controls were in bounds, yet every
  control reported `hit:false`; the bob log carried
  `showBootError: Window painting paused; retry when the window is visible`;
- a pointer drag delivered `pointerdown` once (`driverInput={pointerDown:1,
  mouseDown:0}`) but the held `-16` move never changed the catalog width;
- after a native restart the Station binding stayed at `phase=access_gate`
  instead of `bound`, even though the restarted renderer had a canonical PTID
  and `auth_validate_token OK`.

The host `load average` was 15–21 on an 18-core machine during these runs
(TRAE renderer, `fseventsd`, Defender scan, CorpLink and another task's
parallel Station deploy), and dropped to ~6.6 when the decisive run passed
36/36 PROVEN.

## Root cause

There are two distinct layers, and conflating them sends debugging down the
wrong path:

1. **Environmental starvation.** Under sustained load / disk pressure /
   occluded windows, AX reads hit their budget, requestAnimationFrame is
   starved so the two-frame surface release never happens and the boot/paint
   veil keeps intercepting hits, and asynchronous post-restart projections
   (`bindingState`) are sampled before they converge. These are scheduling
   artifacts of a shared console, not product or selector defects.
2. **A real driver fidelity gap exposed by the pointer step.** The embedded
   WebDriver (`tauri-plugin-wdio-webdriver` 1.5.1, `acceptance-webdriver`
   feature only) dispatches every pointer event at
   `document.elementFromPoint(x,y)` via a script-constructed `PointerEvent`.
   Synthetic events do not join the browser active-pointer set, so the
   product's `setPointerCapture(pointerId)` does **not** retarget later moves
   (`hasPointerCapture()` stays false even though the call does not throw).
   On a 10px resize handle (half-width 5), a 16px drag lands outside the
   strip; the move is dispatched to the catalog underneath and the handle's
   `onPointerMove` never fires. A real WKWebView probe quantified this:
   upstream targeting delivered 0 moves to the handle, explicit
   capture-retarget delivered move/up once each.

High load is what made the earlier layers (AX, paint veil) fail first and
prevented the run from even reaching the pointer step in most attempts; the
pointer gap itself is deterministic and independent of load.

## Mitigation

Diagnose in layers before touching product code or weakening a guard:

1. Check `df -h /`, `uptime`, `xcrun simctl list devices booted`, top CPU and
   parallel deploys. Free regenerable caches via `pt-debug-space-clean`
   (never the active warm Cargo cache while rust-analyzer/builds run). Prefer
   a quiet window (`load` near/below core count) or an isolated GUI session.
2. Read the #51 clauses first: `geometryEverValid`, `phase`, `catalogWidth`,
   per-control `hit`/bounds, and the app log `showBootError`. In-bounds +
   `hit:false` with a paint-paused log is the rAF/veil barrier, not bad
   geometry.
3. For pointer failures, record `pointerdown`/`pointermove`/`mousedown` counts
   **and** verify capture. `pointerDown:1, mouseDown:0` with no width follow
   points at event targeting/capture, not the resizer. Do not replace the
   gesture with JS-synthesized events or relax the `-16`/±0.75 assertion.
4. Keep strict predicates but wait for convergence of asynchronous
   projections (drawer restoration, restart binding) instead of one sample;
   a genuine non-recovery must still time out and fail.

The pointer gap is fixed in PR #57 (vendored plugin records the press target
and retargets move/up while connected); the convergence waits are PR #58.
After both, run `chat-native-current-profile-two-client-e2e` in a quiet
window: run `20261212T171650535687Z-59c0cfc5…` reached 36/36 PROVEN with exact
width follow (176→160, 289→274). AX/load sensitivity remains: the qualified
pointer/AX backend or isolated GUI session is still required for deterministic
runs on a contested shared Mac.

## How to verify

- `cargo test -p tauri-plugin-wdio-webdriver pointer_input` in
  `apps/desktop/src-tauri` — capture-routing tests pass.
- `python3 -m pytest tooling/acceptance/tests/test_drawer_layout_settle.py`
  and `tooling/acceptance/gates/chat/native_two_client_e2e_test.py` — pass.
- A quiet-window material run reports `status=PASS`, `proofStatus=PROVEN`,
  and both `drawer_compressed_pointer_continuity` assertions true with
  `pointer[].after.catalog.width` equal to `before - 16`.
- A high-load run that fails AX `-25204` or paint `hit:false` is classified as
  environment/eligibility, not counted as a product regression.
