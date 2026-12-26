---
name: pt-native-gate-triage
description: >-
  Layered, evidence-first triage for a failed native acceptance Gate across
  desktop macOS/Linux/Windows and mobile iOS/Android cells. Use when a native
  Gate fails with AX/UIA/X11 eligibility errors (-25204, open_panel, DISPLAY,
  SendInput), drawer/control hit=false with geometry valid, rAF paint barriers
  ("Window painting paused"), pointer/held-drag not following, restart
  Station binding stuck at access_gate, SSH/source-lease timeouts, ENOSPC, or
  flaky direct probes. Separates host/resource/network drift from driver
  fidelity, gate timing and product regression before any code or guard
  change. Never weakens AX/focus/pointer/binding assertions or substitutes
  synthetic events to green a Gate.
---

# PT Native Gate Triage

Read-only-first layered diagnosis for native Gate failures. The goal is to
classify the failure with run-bound evidence **before** editing product or
acceptance code, and to stop the retry spiral on a contested shared host.

This skill is platform-neutral. The decision layers are identical on every
cell; only the OS probes, eligibility adapter and named error signatures
change (see [Platform adapters](#platform-adapters)).

## When to use

- A native Gate (`desktop-macos-native`, `desktop-linux-native`,
  `desktop-windows-native`, `mobile-ios`, `mobile-android`) fails and the
  cause is ambiguous between environment and code.
- Signatures: `NativeAXWindowsUnavailable ... -25204` / `open_panel`;
  `Linux Native ... requires DISPLAY` / X11 activation or focus failures;
  Win32 `SendInput accepted 0/N` / screen-metric failures;
  `geometryEverValid:false`, controls `hit:false` while in bounds;
  `showBootError: Window painting paused`; `pointerDown:1` but drag width does
  not follow; restart binding `phase=access_gate`; SSH/source-lease
  `TimeoutExpired`; `OSError [Errno 28] No space left`; intermittent
  `STATION_UNREACHABLE` while curl works.

## Inputs

- A Gate report JSON and/or artifact run directory
  (`.../artifacts/<workspace>/<gateId>/<runId>/`), or a run id / gate id.
- Optional profile (default `chat-native-disposable`) and target host.
- If only a material report is available, resolve the nested gate `runId`
  from `results[].evidenceRefs[]` / `path.runId`.

## Non-negotiable rules

1. Every conclusion needs run-bound evidence: runId, log line, clause JSON,
   or command output. Never infer "environment" from a single failed run.
2. Do **not** relax AX/focus/visibility/pointer/binding predicates,
   tolerances, hit-tests or time budgets to force green.
3. Do **not** replace real W3C/native input with JS-dispatched synthetic
   events as a fallback. Synthetic probes may diagnose, never certify.
4. Do **not** delete Profile topology definitions or shared mainline data
   volumes during triage. Creating, deleting, or renaming a Profile requires
   explicit human authorization; destructive reset of an existing Profile
   follows the workspace capability, exact project/volume scope, and OS lease
   checks first.
5. Same root cause failing 2–3 times stops retries; switch to a control
   experiment (ref/DB/load matrix) instead of repeating the same run.
6. Acceptance Infra fixes mechanism/timing/driver fidelity only. Business
   access-gate, identity and scenario injection stay with
   `pt-acceptance-engineering` / the owning domain; report
   `BUSINESS_INJECTION_REQUIRED` rather than patching product logic.

## Layered decision tree

Work top-down. A lower layer is only relevant after the layer above is clear.
Collect the matching evidence in one pass, then classify.

### 0. Locate the real failure point

- Read the gate report `status/proofStatus/assertions[]`; find the first
  `passed:false` assertion and the top-level `error`.
- If `reports/execution-failure.json` exists, read `errorType`, `reason`,
  `phase`, `primaryFailure`, `diagnostic.resourceChecks[].observed`.
- Note the cost ledger (`buildSeconds`, `wallSeconds`, `productSeconds`) and
  whether the run was a cold build (high buildSeconds).

### 1. Resource layer (disk / memory)

Signals: `OSError [Errno 28]`, write failures on `observation.json`,
`ENOSPC`, build killed.

- macOS/Linux: `df -h /`, `df -h <workspace>`, `memory_pressure` (mac) or
  `free -m` / `/proc/meminfo` (linux).
- Windows: `Get-PSDrive C` / `Get-CimInstance Win32_LogicalDisk`,
  `Get-CimInstance Win32_OperatingSystem`.
- Clean only verified regenerable caches via `pt-debug-space-clean`
  (current-worktree rebuildable target/profiles). Never delete an active
  warm Cargo target while rust-analyzer/builds run.
- Classification: `RESOURCE`.

### 2. Host contention / strays layer

Signals: load well above core count, multi-user host, other agents'
compilers, stuck crash reporters, orphan drivers.

- macOS: `uptime`, `ps -Aceo pcpu,etime,comm -r | head`,
  `pgrep -fl ReportCrash`, `xcrun simctl list devices booted`.
- Linux: `uptime`, `top -b -n1 | head`, `ps -eo pcpu,etime,comm -r`.
- Windows: `Get-CimInstance Win32_ProcessorLoad`,
  `Get-Process | Sort-Object CPU -Descending | Select -First 12`.
- Look for orphan `tauri-driver` / `.local/acceptance` / gate processes from
  your own runs; clean only those. A hung `ReportCrash`/crash reporter that
  has run for days and pins a core is safe to terminate. Do not kill the
  user's installed app or a retained warm-pool device/simulator.
- If sustained contention coincides with the failure window, classify
  `ENVIRONMENT_DRIFT` and prefer a quiet/isolated session or a host reboot
  over more runs.

### 3. Eligibility / OS-input layer

The native eligibility probe reads the OS accessibility/input state under a
tight budget. Under load or an occluded/locked session it times out; this is
not a selector defect.

- macOS AX: `NativeAXWindowsUnavailable axStatus=-25204
  failureFunction=open_panel axReadElapsedSeconds≈1.5`. The AX read budget is
  exhausted; check foreground app / focus (`macos_operator_probe.py`).
  Do not widen the budget or disable the guard.
- Linux X11: `Linux Native adapter requires DISPLAY`, activation/focus
  failures from `linux_x11.py`; verify `DISPLAY`, the X server, active PID
  focus ancestry and XKB/grab state (`local_x11_session.py`). Wayland is not
  the XTest path.
- Windows: `Win32 ... could not determine screen metrics`,
  `SendInput accepted 0/N` (`windows.py`); verify an interactive desktop
  session and UAC/secure-desktop state.
- Mobile: iOS simulator/device eligibility and Android adb/emulator state;
  verify the target is booted/authorized and not contended.
- Classification: `ENVIRONMENT_ELIGIBILITY` (load/session) unless the same
  error reproduces on an idle, focused host, then `DRIVER_FIDELITY` or
  `PRODUCT_REGRESSION`.

### 4. Paint / geometry layer

Signals: drawer/control geometry in bounds but every control `hit:false`,
`geometryEverValid:false`, `phase=idle`, plus app log
`showBootError: Window painting paused; retry when the window is visible`.

- This is the rAF/two-frame surface barrier being starved under load or
  occlusion, not bad geometry and not a wrong selector.
- Use the #51 clauses (`drawer_rect_signature`, `drawer_settle_ready`,
  `drawer_timeout_clauses`) to confirm geometry was valid.
- Re-run in a visible, foreground, low-load window; do not patch layout to
  compensate for a paused painter.
- Classification: `PAINT_STARVATION` (environment/timing) vs a real layout
  regression only if it persists on an idle host across runs.

### 5. Pointer / input-delivery layer

Signals: `driverInput={pointerDown:1,mouseDown:0}`, pointerdown reaches the
handle but a held move does not change width.

- First prove event delivery with a small in-app WKWebView/Chromium probe:
  script-dispatched `PointerEvent` does not join the active-pointer set, so
  `setPointerCapture()` does not retarget later moves (`hasPointerCapture`
  stays false). Thin hit strips (e.g. 10px) lose moves once the pointer leaves
  the strip because the embedded WebDriver targets `elementFromPoint`.
- The acceptance embedded WebDriver (`tauri-plugin-wdio-webdriver`,
  `acceptance-webdriver` feature) gained capture retargeting in #57
  (vendored `pointer_input.rs` records `window.__wdioPointerCaptureEl` and
  retargets move/up). Confirm the built binary actually contains the patch
  marker before blaming product code.
- Product Pointer Events + capture contract and keyboard scaling are usually
  correct; do not relax the `-16`/±0.75 assertion or synthesize events.
- Classification: `DRIVER_FIDELITY` (fixed by driver patch) vs
  `PRODUCT_REGRESSION`.

### 6. Session / binding / network layer

Signals: after native restart `bindingState.phase=access_gate` (or
`Connecting/Failed`), `station_binding_complete OK` earlier but phase
regresses, SSH source-lease `TimeoutExpired`, intermittent
`STATION_UNREACHABLE` while direct curl works, persistent
`federation_resolve UNAVAILABLE`, route `route_revision` churn.

- Read the restart-generation app log: locate `renderer_generation=2` (or
  process restart) and the timeline of `access_start`,
  `access_submit_login`, `station_binding_complete`, then any route
  reconciliation. A complete-OK followed by `access_gate` indicates route/
  attestation re-verification downgrading the binding under network/load
  churn.
- Distinguish client vs server with controls:
  - same client ref against c2c9 vs master Station;
  - populated DB vs freshly wiped disposable project volumes;
  - loaded vs quiet windows.
  A failure that also hits the previously-green ref on a fresh DB after the
  host has drifted is host/network drift, not a code regression.
- Check remote Station health/version and direct reachability
  (`/app-meta/version`, `/sub-oss/healthz`); SSH latency and remote load.
- Source-lease timeouts are often transient during a remote docker build;
  confirm no holder (`fuser <lease>.lock`) and no sync/deploy process before
  retrying.
- Classification: `NETWORK_DRIFT` / `ENVIRONMENT_DRIFT` vs
  `BUSINESS_INJECTION_REQUIRED` (real access-gate/session-restore change).

## Control experiments (preferred over repeated identical runs)

When the cause is ambiguous, run the smallest matrix and record it:

| Axis | Control |
| --- | --- |
| Ref | previously PROVEN ref vs current master |
| Data | existing volumes vs authorized wipe of the disposable project volumes |
| Load | contended window vs quiet/isolated GUI session |
| Binary | confirm patch marker/version in the actual built artifact |
| Network | direct curl/SSH vs the probe path that failed |

A clean-machine (or host reboot) run is the authoritative way to distinguish
drift from a current-code regression.

## Classification codes

- `RESOURCE` — disk/memory exhaustion.
- `ENVIRONMENT_DRIFT` — host contention, stale strays, session/visibility,
  network/route drift affecting a previously-green configuration.
- `ENVIRONMENT_ELIGIBILITY` — OS accessibility/input probe budget/session.
- `PAINT_STARVATION` — rAF/surface barrier under load/occlusion.
- `DRIVER_FIDELITY` — acceptance driver/WebDriver/input delivery defect.
- `GATE_TIMING` — async projection sampled before convergence (fix with
  contract-bound waits, not weaker predicates).
- `PRODUCT_REGRESSION` — reproduces on an idle healthy host across refs.
- `BUSINESS_INJECTION_REQUIRED` — needs the domain owner's Gate/fixture/access
  logic; acceptance Infra does not implement it.

## Output

Produce a short triage record:

1. **Conclusion code** and one-sentence root cause.
2. **Evidence**: runId/artifact dir, first failing assertion, key clauses and
   log lines with timestamps, commands + output.
3. **Control matrix** if used.
4. **Safe action taken** (cache/stray cleanup) vs **blocked action**
   (destructive reset / business change) and why.
5. **Next step**: quiet/isolated rerun command, or the owning domain/PR.

Do not mark a Gate `PROVEN` from a run that failed the target assertion;
missing evidence stays `UNPROVEN`.

## Platform adapters

| Layer | macOS | Linux desktop | Windows desktop | Mobile |
| --- | --- | --- | --- | --- |
| Cell | `desktop-macos-native` | `desktop-linux-native` | `desktop-windows-native` | `mobile-ios`, `mobile-android` |
| Eligibility driver | `drivers/native/macos_ax.py`, `macos_operator_probe.py` | `linux_x11.py`, `local_x11_session.py`, `linux_xkb.py` | `windows.py` (Win32 ctypes/SendInput) | simctl / adb + device authorization |
| Focus/input | AX + HID private-source events, TIS key layout | XTest/EWMH, XKB, server grab, focus ancestry | SendInput, screen metrics, interactive desktop | device input adapters |
| Typical timeout signature | `-25204 open_panel`, AX read budget | `requires DISPLAY`, activation/grab failure | `could not determine screen metrics`, `SendInput accepted 0` | boot/authorization/installation |
| Load probes | `uptime`, `ps`, `memory_pressure`, `ReportCrash` | `uptime`, `top`, `/proc` | `Get-CimInstance`, `Get-Process` | host + device load |
| OS observations | WindowServer ID capture, CoreSimulator | X11 window bounds/EWMH | Win32 window rect | simulator/device screenshots |

The embedded WebDriver pointer-capture fix (#57) is in the shared Tauri
driver path and applies wherever that embedded backend runs; OS-native
operator input remains platform-adapter owned.

## References

- Pitfall: `docs/knowledge/pitfalls/acceptance-native-load-masquerades-as-input-failure.md`
- Playbook: `docs/knowledge/playbooks/desktop-debug-runtime-with-qualified-chooser.md`
- Evidence/control matrix:
  `docs/architecture/engineering/material-atlas/execution-plans/20261211-acceptance-cost-reuse/outcome-comparison.md`
- Driver contract: `tooling/acceptance/drivers/native/README.md`
- Related skills: `pt-debug-space-clean`, `pt-dev-runtime-handoff`,
  `pt-acceptance-gap-detector`, `pt-quality-check`.
