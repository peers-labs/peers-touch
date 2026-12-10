---
kind: playbook
title: Desktop Debug Runtime and Qualified Native Chooser
status: active
owns:
  - AGENTS.md
  - apps/desktop/
  - apps/applets/
  - tooling/scripts/applet-
  - tooling/acceptance/
referenced-by:
  - AGENTS.md
related:
  - docs/client/desktop/runtime-projections.md
  - docs/architecture/engineering/acceptance/decisions.md
detected: 2026-10-24
---

# Desktop Debug Runtime

## When to use

Use for live Desktop behavior, applet and page lifecycle, or Native Acceptance
observations. Packaging is reserved for explicitly requested release,
installer, signing, or package-only validation.

## Steps

1. Start development through `make desktop`; there is no Desktop browser shell.
   Do not use a manual `.app` launch or `tauri build` for ordinary debugging.
   Formal Acceptance uses its declared parent Runtime Cell and the canonical
   source-bound build producer. A prepared child consumes that executable;
   it does not build again or select an installed app.
   Launch profile selection is `PT_PROFILE` → last identity-verified profile
   (`<storage-root>/active-profile.json`) → `desktop`; an envless installed-app
   launch that empties the chat surface is a profile mismatch, not data loss —
   see `pitfalls/desktop-gui-launch-profile-pointer.md`.
2. Read the owning runtime/page contract before editing those surfaces.
   Keep the live runtime, logs and current-source identity available.
3. Use embedded WebDriver semantic input by default. Do not activate the app,
   move the physical pointer, redirect keyboard focus, or force window stacking.
4. A process-scoped macOS file chooser requires the parent Cell's real
   open/select/close/owned-stop qualification. Binding consumes the closed
   descriptor from the same source and Cell. Driver owns AX selection and
   operator sampling; shared picker owns visible triggering and closure.
   Use the Driver's shared exact-PID panel finder to observe absent/present/
   absent. Do not infer native panel state from AX window or sheet counts.
   Preserve one prelaunch operator baseline across all sampled phases.
   A mismatch stays failed even if the operator later returns.
5. Permission sheets, physical hover/drag, focus and global-input chooser
   mechanisms require `exclusive-native-input`. Formal proof requires a reviewed
   `isolated-gui-session`. D-22 permits an explicitly operator-authorized shared
   console for `development` only: hold the console lease, record the actual
   shared identity and authorization, and retain `FUNCTIONAL_CHECK`. A Profile
   or platform name cannot supply isolation or operator authorization.
6. Keep equipment, framework checks, product Journey and formal Acceptance
   evidence distinct. Native panel selection alone does not prove receiver
   content or product closure. Product assertions remain with their Gate.
   Linux acceptance-only clipboard permission handling uses WebKit's actual
   permission request on the native app origin. Keep the original clipboard
   write and browser read oracle; replacing the API or its returned bytes
   cannot supply proof. The equipped exclusive Linux binding routes the
   original Selenium element click through X11 after DOM hit and exact-PID
   window checks. The hit point must lie within the intersection of the
   element, viewport and every ancestor overflow clip. An empty intersection
   permits one immediate scroll and a fresh geometry read; continued clipping
   fails closed. Partial visibility uses its actual visible center. Foreign
   DOM occlusion remains a refusal and never triggers a scroll workaround.
   Re-read the original element geometry after the native window probes:
   remote probes can span a real layout transition. A moved target permits
   at most three pre-input qualifications, with scrolling only on the first
   geometry read. Continued movement, lost visibility or occlusion fails
   before input. Post the native action once; never replay an unknown outcome.
   DOM click alone cannot establish WebKit transient activation.
   Input failure must not fall back to synthetic events. Shared Harness timeouts must restore script and
   transport values after every call, including failure, before DOM polling
   after navigation.
   Native sizing belongs to `application/window_sizing.rs`. On platforms with
   asynchronous configure events, calculate placement from the requested
   content size plus existing decoration extents before queuing the resize.
   Reading `outer_size` immediately after `set_size` can still return the
   compact login width and place the expanded ready shell outside the screen.
   The Linux Driver must reject points outside the actual root-window bounds
   before window qualification or XTest input; X11 otherwise clamps the point
   and can deliver a trusted click to the wrong element. Verify auth-to-ready
   and reload/reentry through the original native Journey, alongside the
   window-sizing and native screen-bounds regression tests.
   Linux slot setup must not resize or position an unmapped GTK frame. The
   original scheduled-wake run reported a GTK nonpositive-size assertion and
   later content origin `(541, -60)`, placing its top control above the screen.
   Record slot metadata before visibility; apply the original horizontal
   anchor after GTK configures its frame and wait for native placement within
   the original 350 ms configure budget before starting surface motion.
   Preserve the observed vertical center and apply the slot once. Run the
   unconfigured-frame and slot regressions plus the same Native Journey;
   the X11 offscreen-input refusal must remain intact.
7. Release only owned processes, staging directories, storage and leases.
   Diagnose cleanup failure before further dispatch.
   The local Linux development binding owns its Xvfb display, window manager,
   private session bus, unlocked ephemeral keyring and file portal processes.
   Native actors consume that bus and runtime directory. A shared host portal
   can place Save on another display; removing the shared bus without supplying
   its own keyring makes Station identity loading fail. Qualify both service
   ownership and readiness, keep keyring data under the session's temporary
   root, and reap services in reverse order on startup failure and owned stop.
   Do not redirect or stop the host's bus, portal or keyring. Equipment checks
   remain distinct from actual native Save, downloaded-byte and reopen proof.

## Station Candidate Catalog (login surface)

The login Station switcher renders one candidate catalog built from three
source tiers, ordered by proximity to the local runtime
(architecture decision NCP-D22..D24, module `node-connectivity`):

1. `environment` — the Profile/environment-repository Station, delivered through
   the source-tagged `PEERS_PROFILE_STATION_URL` that `tooling/devctl/desktop.mjs`
   derives from the selected Profile's `PT_STATION_URL`. Packaged builds never
   set this tier.
2. `injected` — a process-level `PEERS_STATION_URL` supplied by a shell,
   operator/MDM launch, or an E2E/Acceptance harness.
3. `xconfig` — direct-Station suggestions from the accepted signed snapshot.

Ordering is `environment > injected > xconfig`; identical normalized origins
collapse into one row keeping the highest-priority source label. Verified
registry entries never reappear as suggestions.

Operational rules:

- Packaged builds and the `injected`/`xconfig` tiers never auto-select. On a
  clean Profile storage the picker shows the ordered catalog and waits for a
  click.
- Development convenience: the `environment` tier (`PEERS_PROFILE_STATION_URL`,
  present only under `make desktop`) is activated automatically on the login
  surface by `ensureDevStationActive` (guarded by `import.meta.env.DEV`). With no
  active Station it re-runs signed discovery `station_add` to refresh route
  attestations, picks the freshest healthy direct route (falls back to relay),
  then `station_set_active`. Re-discovery is mandatory because a persisted route
  with an expired attestation is rejected by activation. It is idempotent, never
  touches the other two tiers, and logs `failed` instead of blocking the card.
- Selecting any candidate manually uses the existing `station_probe` read-only
  discovery and displays a preview. Cloud suggestions also pass their `seed_id`;
  the original X Config owner supplies current signed connection material.
  An expired seed, changed origin or invalid signature fails before any registry
  write. Explicit confirmation uses `station_add` with the same input, seed and
  expected previewed Station identity; it repeats verification before storing.
  Only verified routes enter `stations.json`; an environment variable can never
  bypass discovery or extend auth identity-migration origins (NCP-D23).
- After activation the active Station id persists in `stations.json` and is
  restored automatically on later launches (`already-active` short-circuit); no
  second click is needed. Removing the active Station returns to the unpicked
  catalog.
- X Config being unavailable never blocks the local catalog; cloud rows simply
  stay absent or nonactionable.

Quick triage when `make desktop` still shows "No stations configured":

```bash
# Is the Profile channel actually exported to the running app?
pgrep -af peers-touch | tr ' ' '\n' | grep PEERS_PROFILE_STATION_URL
# Read-only projection of the two local tiers (no discovery, no storage write)
# through the station_local_candidates command; the renderer catalog merges it
# with station_list and the x_config projection.
```

If the variable is missing, the machine registry is not bound to the expected
Profile — fix the Profile binding, not the client. If it is present but the row
is missing, check origin normalization (http/https only, trailing slash trimmed).

## Verification

Run the focused source and Driver/Cell checks, then the exact-source native
Journey. Inspect current Cell/run/source/binary binding, actual native window,
file identity, panel closure, distinct operator PID and unchanged operator
pointer/focus through owned stop. Reject stale descriptors, missing phases,
restored baselines, hidden windows and any physical fallback in semantic mode.

Use `test_file_chooser_qualification`, `test_native_desktop_macos`,
`test_native_runtime_binding` and `native_file_picker_test` for synthetic
contract coverage. Their PASS is framework evidence only.

## Crosswalks

- Pitfall `desktop-gui-launch-profile-pointer` — why an envless GUI launch must
  resolve the last identity-verified profile instead of the hardcoded
  `desktop` fallback, and how to diagnose continuity conflicts.
