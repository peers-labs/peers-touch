---
kind: invariant
title: Provider plugins use the managed install ledger and a single lifecycle owner
status: active
created: 2026-12-09
detected: 2026-12-09
owns:
  - apps/station/app/subserver/agent/service/providerplugin/
  - apps/station/app/subserver/agent/service/providerplugin_activator.go
  - apps/station/app/subserver/agent/infrastructure/persistence/provider_plugin_installation.go
  - apps/station/app/subserver/agent/infrastructure/persistence/provider_plugin_index_migration.go
  - apps/station/app/subserver/agent/infrastructure/persistence/migrations/018_provider_plugin_installations.sql
  - apps/station/app/subserver/dashboard/handler_ai_plugin.go
  - apps/station/app/subserver/dashboard/handler_ai_plugin_enrollment.go
  - apps/station/app/subserver/extensibility/gateway/hertzadapter/dashboard_ai.go
  - packages/ui/composite/src/ai-provider-settings/provider-plugin.types.ts
  - packages/ui/composite/src/ai-provider-settings/ProviderPluginManagerSurface.tsx
  - packages/prototypes/dashboard/station-dashboard/src/ProviderPluginManagerPrototype.tsx
  - packages/locales/en/dashboard.json
  - packages/locales/zh-CN/dashboard.json
  - model/domain/agent/provider.proto
  - tooling/docker/compose.yml
  - tooling/docker/station.Dockerfile
---

# Provider plugin managed lifecycle

External Provider plugins (kind `model` HTTP backends and kind `runtime`
native agents) are installed, versioned, activated, supervised and removed
through the managed lifecycle introduced by PPL-20261208.

## Rules that must hold

1. **Single registration truth.** The install ledger
   (`agent_provider_plugin_installations`) plus immutable package directories
   are the source of truth for what is installed. Adapter/catalog registries
   and running processes are derived projections rebuilt by
   `providerplugin.Manager.Reconcile` at Station startup. The removed
   `PT_PROVIDER_PLUGINS` environment array and `LoadConfiguredProviderPlugins`
   must not be reintroduced; there is no dual registration path.

   The per-plugin mutation lock covers the existing-version/digest check,
   exclusive directory publication and ledger insert together. Publication
   cannot replace an existing directory, including an empty one; copy fallback
   is limited to a newly reserved destination. A failed ledger insert removes
   only that operation's unpublished directory while the same lock is held.

2. **Admin-only installation authority.** Install/upload/activate/deactivate/
   restart/uninstall are Dashboard super/admin session operations. Actor JWTs
   and the Actor-side `/agent/provider/*` API never authorize plugin
   installation or supply an executable path. The raw multipart upload repeats
   the role check inside the handler because it bypasses the typed endpoint
   generic.

3. **Validate before activation, fail closed.** A package must pass archive
   safety checks (quotas, zip-slip, symlink/device rejection),
   `provider-plugin.json` lint, and the stdio `initialize` + `Describe` +
   `providerv1.ValidateDescriptor` capability allow-list with exact
   `plugin_id`/`version` identity. A drifted package (for example the
   2026-12-02 LLMBox binary declaring `prepare_backend`/`backendProtocols`)
   is rejected at install/probe and must not block other plugins or the Agent
   subserver start.

4. **One live generation per plugin.** The partial unique indexes enforce at
   most one `active`/`degraded` row and at most one `probing` row per
   `plugin_id`. Hot switch uses the fixed-order transaction
   (`ActivateVersion`: other live generations → disabled, target → active);
   the protocol anchor stays `plugin:<plugin_id>` and Provider records,
   grants and history are unchanged across versions.

5. **Manager is the sole Exited subscriber.** The private activation probe
   starts/handshakes/validates and prepares unpublished projections. The
   Manager leaves the healthy generation registered throughout that probe,
   and the durable activation transaction, then explicitly attaches the
   candidate after that transaction commits. Failed probes or ledger commits
   never detach or reattach the old generation. Publication failure restores
   the old ledger generation before reattachment, within a bounded compensation
   context independent of admin-request cancellation. Failed compensation
   removes that plugin's projections/handle and marks its rows failed.
   Direct `LoadProviderPlugin` callers use that same probe followed by attach.
   The activation primitive no longer
   spawns an exit→Close self-unregister goroutine. The Manager owns exit
   handling, bounded backoff restarts (1/2/4/8/16s, cap 30s, at most 5 per
   10 minutes), degraded projection retention with fast `unavailable`
   dispatch, and terminal `failed` after budget exhaustion.

   Successful automatic recovery must retain the same rolling crash budget
   and increasing backoff attempt. Only an explicit successful admin activation
   or restart resets that policy. `Manager.Close` closes mutation admission
   before draining admitted operations, cancels timers and old-generation
   retirement waits, removes current projections, and joins its handles and
   watchers. A planned Station stop preserves the installation's durable
   activation intent for the next startup; late callbacks cannot restart it.

6. **Fault isolation and topology.** Reconcile processes ledger rows
   independently; one bad row is marked `failed(category)` and never fails
   Agent startup. v1 supports single-replica Station only
   (`PEERS_STATION_CLUSTER_MODE=single`); non-single modes fail the mutation
   control plane and skip reconciliation rather than letting local package
   state overwrite the shared ledger.

7. **Uninstall is resource-scoped.** Uninstall removes the handle, package
   directory and ledger row only. `agent_providers` connections, encrypted
   credentials, grants, conversations and call records are preserved; a
   dangling `plugin:<id>` reference fails closed until the package is
   reinstalled.

8. **Credential boundary unchanged.** Plugin processes receive a scrubbed
   environment (private HOME, no `PT_SECRET_KEK`/DSN/inherited secrets);
   connection credentials arrive only in per-RPC `Connection` snapshots via
   the existing encrypted credential owner. Manager/handler diagnostics carry
   only plugin id/version and bounded category codes, never plugin stderr,
   remote bodies or secrets.

9. **Planned closes are not crashes; exit supervision is serialized.**
   `Manager.handleExited` must run the identity check, the ACTIVE→DEGRADED
   CAS, budget accounting and backoff timer under the same per-plugin mutex
   used by Activate/Deactivate/Restart/Uninstall. A Manager-initiated
   `Handle.Close` (explicit restart/deactivate/uninstall or old-generation
   retirement) can fire `Exited` while the mutation critical section is still
   inside `Close` (production handles reap the child); the callback must only
   treat the exit as a crash after the handle has been removed/replaced, where
   the identity guard suppresses it. Otherwise a planned Deactivate is
   overwritten by DEGRADED + a competing restart (Profile two incident
   2026-12-09, fixed in `0e394569e`; regression
   `TestManagerDeactivateFencesPlannedExit` fails on the unlocked code).

10. **Dashboard wire contract and embedded artifact.** The plugin panel talks
    to the control plane through the axios baseURL `/dashboard/api`, so API
    modules must use relative paths (`/ai/provider-plugin/...`); a full
    `/dashboard/api/...` constant doubles the prefix and 404s
    (`732322c4b`). Enum fields are protojson `UseProtoNames` name strings
    (`PROVIDER_PLUGIN_STATUS_ACTIVE`, …), not numeric values; the TS enum
    maps and `ai.plugins.status|kind|error` locale keys must use those exact
    names (`a923c9607`). The legacy antd Dashboard SPA and its `//go:embed`
    `dashboard/web/dist` artifact were removed; the management UI is now the
    cross-repo `peers.dashboard` Lynx applet in the separate peers-plugins
    repository, whose own check, test and parity verifier owns the frontend
    contract. `tooling/docker/station.Dockerfile` still builds only the Go
    binary, so Go changes under `dashboard/` and the hertzadapter dashboard BFF
    require no committed frontend dist rebuild; applet changes are verified in
    the applet repository.

11. **One shared management surface and identity-bound replies.** The accepted
    lifecycle design §6 places the whole panel and wire types in
    `packages/ui/composite/src/ai-provider-settings`. The existing Dashboard
    prototype and production adapter consume that public surface; the app
    must not retain its old panel DOM or CSS. The complete surface is registered
    as `dashboard-provider-plugins` in the prototype ledger.

    Install polling is serial: schedule the next request only after the
    current request settles. A response must still match the original job ID,
    job generation, mounted lifetime and Dashboard authentication epoch before
    changing the projection. Timer cleanup alone does not fence an already
    in-flight promise. Starting another upload immediately invalidates the
    old job, including an idempotent upload returning the same ID. Terminal
    `done`, `staged` and `failed` results stop polling and running progress.
    List refreshes accept only the latest request, so an old refresh cannot
    overwrite the post-mutation list. Multipart upload binds the same
    original admin token and auth epoch as the typed control-plane calls.
    The canonical Dashboard token setter updates both memory and persisted
    storage before notifying authentication listeners. Otherwise a logout or
    current-token 401 can reload the outgoing token through `getAuthToken`
    and start requests in the new epoch with the old credential.

    `ProviderPluginManager.lifecycle.test.tsx` drives the rendered shared
    panel through the real axios adapter and public file input: slow polling,
    job A completing after job B, terminal failure, account switching,
    map-backed persisted logout/current-token 401, rejected uninstall retaining
    the original confirmation, post-mutation list order, repeated job IDs and
    unmount. Preserve these
    assertions alongside the original wire-enum and URL tests. Prototype
    replay and jsdom tests do not prove the real Station installation Journey.

## How to verify

Run the `providerplugin` race suite and persistence migration/CAS tests from
`apps/station/app`, including `TestManagerDeactivateFencesPlannedExit`; run the
Dashboard provider plugin API and manager contract suites. Archive/descriptor,
real upload, restart reconciliation and real generation require the reviewed
Profile Journey described in Evidence; unit and jsdom tests do not prove that
delivery path.

## Evidence

- Unit/race tests: `service/providerplugin` (manifest/archive kernel, Manager
  orchestration, swap rollback, crash restart, reconcile isolation, topology),
  `infrastructure/persistence` (partial-index blue/green invariants, CAS,
  switch transaction).
- Existing `service` Provider/Runtime plugin tests pass with `-race` after the
  activation-primitive refactor.
- The rebased `peers-provider-llmbox` 0.1.0 passes the current SDK Describe
  validator, the Station package kernel accepts the built zip, and
  `LLMBOX_LIVE=1` passes discovery (10 models) + Responses/Anthropic
  one-shot/stream/tool-continuation/cancellation against the real gateway.
- Deployed Profile `two` (`pt-station-two` @10.37.118.48) exact-source Journey
  passed on 2026-12-09 from commit `851c58cb8`: package upload/install/hot
  registration, `plugin:llmbox` connection + bytecloud_jwt, 10-model
  discovery, a real verified generation (glm-5.3-flash), and restart
  reconciliation. Evidence:
  `deliverables/provider-plugin-lifecycle-20261209/profile-two-journey.md`.
- The same environment later passed a real-Chromium Dashboard panel Journey
  (17/17): localized enum tags, refresh, restart, deactivate (`已停用`),
  activate (`运行中`), Popconfirm uninstall, empty state, and a real
  19 MB zip upload that reinstalled `llmbox 0.1.0` ACTIVE; post-cycle
  discovery (10 models) and verified generation passed again. Evidence:
  `evidence/ppl-ui-journey-evidence.json`,
  `evidence/ppl-ui-postcycle-verify.json`, `evidence/ui-0*.png` under the
  same deliverable directory.
- Frontend contract regressions: `dashboard/web/src/api/providerPlugins.test.ts`
  (single-prefix URLs + multipart fields) and
  `dashboard/web/src/components/ProviderPluginManager.contract.test.tsx`
  (proto-name enum rendering/action branching); dashboard web suite 22/22.
  The exit-race regression `TestManagerDeactivateFencesPlannedExit` is
  deterministic and fails on the pre-`0e394569e` unlocked `handleExited`;
  `go test -race ./subserver/agent/service/providerplugin/...` is green.
