---
kind: playbook
title: Cut over plugin tool registry to the UEA projection and delete application/plugins
status: active
owns:
  - apps/desktop/src-tauri/src/application/extensibility/
  - apps/desktop/src-tauri/src/application/tools/mod.rs
  - apps/desktop/src-tauri/src/application/desktop_executor_worker/
  - apps/desktop/src-tauri/src/application/skills_market/plugin_package.rs
referenced-by:
  - ../pitfalls/node-esm-entry-guard-canonical-path.md
related:
  - ../../architecture/shared/extensibility/execution-plans/2026-12-13-uea-complete-landing.md
  - ../../architecture/shared/extensibility/design.md
detected: 2026-12-14
---

# UEA plugin registry cutover and atomic deletion

## When to use

Use this only when the owner authorizes changing the active Desktop tool
projection (C7 final cutover). The UEA projection already reproduces the legacy
`application/plugins` output and executor identity; this playbook moves the
consumer over and then atomically deletes the old module. Do **not** start it
while the constraint "short-term do not change the existing runtime" is in force.

## Pre-conditions

- [ ] The two live-equivalence gates pass on the tip:
  `projected_entry_matches_live_legacy_registry_output` and
  `projected_capability_identity_matches_live_legacy_capabilities`
  (`cargo test --bin peers-touch-desktop extensibility`).
- [ ] The real stdio discovery Journey passes with a canonical plugins home:
  `PEERS_PLUGINS_HOME=<peers-plugins> cargo test --bin peers-touch-desktop real_github_readonly_stdio_tools_list_projects_through_loader -- --ignored`.
  See pitfall `node-esm-entry-guard-canonical-path.md` for the symlink/spawn rule.
- [ ] `cd apps/desktop && pnpm run check` exits 0 and `cargo test --bin peers-touch-desktop`
  has no new failures.
- [ ] A reviewed rollback commit/revert point exists (the cutover is one atomic
  commit per phase so revert is `git revert`).

### Phase 0 — trust fidelity (must be solved before the read switch)

The forward projector consumes **new-kernel** inputs (`InstalledRecord` + live
MCP/B0 discovery), never the legacy store (depending on `application/plugins`
from `extensibility` in production reverses the intended layer direction). The
current `InstalledRecord` stores identity/version/state/runtimes but **not
trust/risk**, and `peers.plugin/v1` trust is derived from signature/catalog,
not a self-asserted `trustLevel` in `plugin.json` (trusting that would let a
plugin claim L0). Therefore before switching `tools_list`:

- Persist an **operator/verifier-supplied** trust tier + default risk on the
  record (optional serde field, defaulting to the fail-safe L3/medium), populated
  either by signature verification (track B) or by the verified Station catalog
  registration response (`/plugins/install` already carries `trust`).
- Provide a legacy→v1 import for existing `application/plugins` installs that
  preserves the operator-observed `trustLevel`/`riskLevel` as the initial
  verifier-supplied value; do not re-derive it from the manifest alone.
- The shadow comparator must assert **trustLevel/riskLevel** equality too, not
  only keys, or official L0 plugins would silently lose trust after cutover.

## Landed seam (batches 18–19)

The concrete implementation now exists behind a fail-safe flag and is wired to
both listing and dispatch, but the **default is still legacy**:

- Flag `PEERS_UEA_PLUGIN_SOURCE=kernel|v1|new` selects the kernel source; any
  unset/unknown value resolves to `legacy` (case/space tolerant). Single seam:
  `application/extensibility/cutover.rs` (`current_source`/`entries_for`).
- `tools_list` and `tools_list_entries` call `cutover::plugin_tool_entries()`.
- `LocalExecutor` plugin arm branches on `cutover::current_source()`: kernel
  routes to `migration::legacy_executor::execute_imported_capability` with the
  same control cancellation/budget checks and side-effect barrier point as
  `plugins::execute_capability`; legacy keeps the old call.
- Kernel mode lazily runs the idempotent one-time import
  (`migration/import.rs`) guarded by `<data>/plugins/legacy-import.sha256`; it
  writes `records.json` + `installed/<canonical-id>/<content-sha>/
  legacy-manifest.json` and never deletes the legacy store.
- The registry parity gate
  (`cutover::tests::kernel_entries_are_json_equal_to_live_legacy_entries` and
  `import::tests::projected_imported_tools_match_live_legacy_registry_entries`)
  proves JSON equality against the live legacy function through the real
  redirected storage root. Kernel static execution + HTTP refusal
  (`PLUGIN_HTTP_RETIRED_REAUTHOR_D17`) are unit-proven.
- **Not yet done before A4 flip**: a real dispatched exact-source Journey through
  `LocalExecutor` under the flag (static + a real stdio MCP), flipping the
  default, and the atomic deletion in step 5. Do not treat the unit/parity
  gates as the step-4 FUNCTIONAL_PASS Journey.

## Steps

1. **Shadow dual-read (no behavior change).** Add a debug/observability-only
   comparator at the `tools_list` assembly site
   (`application/tools/mod.rs` → `plugins::plugin_tool_registry_entries`) that
   also computes the UEA `ProjectedTool` entries and logs/diffs divergence, but
   still returns the legacy entries. Keep it behind an env/config flag default-off.
   Add a unit test that feeds the same seeded store through both paths.
2. **Confirm zero divergence on real installs.** Run the focused executor/tool
   Journeys against real R0–R3/R2 packages and confirm the shadow diff is empty
   (the two parity tests already lock this for the sample plugin).
3. **Switch the read source.** Change `tools_list` to source from the UEA
   projection (`project_registry_entries` over installed records + the MCP bridge
   `project_discovered_mcp_tools`). Keep `capabilities()` selection semantics
   identical; the identity gate proves `capability_id`/`tool_name` match. Do not
   delete the old module yet.
4. **Executor exact-source Journey (FUNCTIONAL_PASS).** Run a real installed
   static tool and a real stdio MCP tool through `LocalCapabilityExecutor` /
   `desktop_executor_worker`, asserting dispatch, audit and result. Source checks
   and unit tests alone do not satisfy this gate.
5. **Atomic deletion.** Once the live Journey passes, delete `application/plugins`
   and its now-dead consumers in one commit, after a reference search proves no
   remaining callers: `desktop_executor_worker/supervisor.rs`,
   `local_executor.rs`, `tools/mod.rs`, `skills_market/{mod,plugin_package,trusted_catalog}.rs`.
   Remove the shadow comparator in the same commit. Update directory READMEs.
6. **Full verification.** Desktop `pnpm run check`, full Rust bin tests,
   `go test ./subserver/extensibility/...`, Conformance 20/20, and a fresh
   exact-source Journey. Mark cross-platform/official builds UNPROVEN unless run.

## Rollback

- Each phase is a separate commit; revert the switch commit to restore the
  legacy registry. The old module is deleted only in step 5, so steps 1–4 are
  fully reversible without data migration (records.json is the Host SoT and is
  unchanged).
- If the executor Journey fails after switch, revert step 3 and keep the shadow
  comparator to capture the divergence.

## Verification

Completed 2026-12-14: the kernel is the only projection/dispatch source and
`application/plugins` was atomically deleted (parser/types moved to
`extensibility/migration/legacy_manifest.rs`).

- [x] `cargo test --bin peers-touch-desktop extensibility` — 64 passed / 5 ignored
  (the 5 ignored are the real `PEERS_PLUGINS_HOME` node/Journey tests).
- [x] Full bin suite `-- --test-threads=1`: 1164 passed; the only 2 failures are
  pre-existing environment/platform tests unrelated to plugins
  (`storage::active_profile::production_root_honours_pointer_and_explicit_env`
  seeds a macOS `Library/Application Support` pointer but Linux resolves
  `~/.local/share`; `browser::debug_tools::first_cdp_evaluation_*` requires a
  launchable browser). Both fail in isolation on untouched modules.
- [x] Exact-source Journeys now run as ordinary tests:
  `imported_static_plugin_dispatches_through_kernel_executor` (fence + receipt
  covered by `installed_plugin_executes_only_through_original_fence_and_reuses_receipt`)
  and `signed_market_plugin_installs_and_uninstalls_through_kernel`; the real
  stdio MCP Journey `real_github_readonly_stdio_tools_list_projects_through_loader`
  passes under `--ignored` with `PEERS_PLUGINS_HOME`.
- [x] `rg "application::plugins|PEERS_UEA_PLUGIN_SOURCE|ProjectionSource"
  apps/desktop/src-tauri/src` returns no code references after deletion (only
  historical prose in comments/docs).
- [x] `module-governance` 37/37 and the knowledge `owns` validator resolve the
  new `extensibility/` ownership paths.

The retired custom HTTP connector executor is intentionally removed; HTTP
tools remain projected for shape parity but the kernel refuses them with
`PLUGIN_HTTP_RETIRED_REAUTHOR_D17` until D17 independent backends land.
