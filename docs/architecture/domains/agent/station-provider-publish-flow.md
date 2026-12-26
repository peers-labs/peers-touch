# Station publish-time Agent provider and host-CLI flow

Status: proposed → implementation. Last updated: 2026-12-19.

This document governs the `make station` publish flow for Agent runtime
configuration on reviewed remote Profiles (canonical target: `four`). It
extends the existing Provider Control Plane
([provider-control-plane.md](provider-control-plane.md)) and Managed CLI
installation ([provider-managed-cli-install.md](provider-managed-cli-install.md));
it does not introduce a new runtime component.

## 1. Verified problem statement

The Desktop Agent surface showed `chat.model.unavailable.unset` and
`Station readiness unknown`. Investigation on `four`
(`10.37.245.247`, compose project `pt-station`) established three independent
facts.

| Claim | Class | Evidence |
|---|---|---|
| Profile declares Ark entity vars (`PT_AGENT_PROVIDER_ID/API_KEY/BASE_URL/DEFAULT_MODEL_ID`) but only the acceptance toolchain consumes them | verified_fact | `tooling/acceptance/gates/agent/foundation_scenario_runner.py:823-902`; zero references in `apps/desktop`, `apps/station`, `tooling/devctl`, `tooling/scripts` outside acceptance |
| `make station` passes profile env into the container but Compose does not map `PT_AGENT_PROVIDER_*` into the Station service | verified_fact | `tooling/devctl/profile.mjs:454-479` spreads the profile; `tooling/docker/compose.yml:71-204` has no `PT_AGENT_PROVIDER_*` mapping; live `docker exec pt-station-station-1 env` shows none |
| Station already owns a station-scoped provider catalog and management service; `agent_providers` / `agent_runtime_defaults` are empty on four | verified_fact | `catalog/providers.default.yaml:2-31` defines builtin `ark` including `ep-20260623145021-n4xdm` (context 256000); four DB rows = 0 |
| The actor HTTP provider routes are always actor-owned; station-scope providers are only created in-process via `StationProviderOwner()` | verified_fact | `handler/provider_handler.go:92-95` uses `ActorProviderOwner(subjectActorPTID(ctx))`; `agent/agent.go:249-250` uses core actor JWT; `service/provider_authority.go:36-38` |
| Provider credentials are sealed with `PT_SECRET_KEK` / `PT_SECRET_KEK_FILE`; without KEK sealing fails closed | verified_fact | `service/provider_secret.go:69`, `channel/secret/envelope.go:171-197` (`ErrKEKNotConfigured`) |
| The baked `apps/station/app/conf/actor.yml` sets `dev_seed_enabled: true` despite its "production must set false" comment; entrypoint has no env override | verified_fact | `apps/station/app/conf/actor.yml:1-6`; container `/app/conf/actor.yml` shows `dev_seed_enabled: true`; `frame/touch/setup.go:44-51` gates seeding on it |
| four's only `actor_devices` row is alice's `Mobile` device (`JK36DRxc…`, label `Mobile`); the Desktop local seed does not match the Station continuity record | verified_fact | four DB `actor_devices`; client error `identity continuity conflict: no local identity seed matches the Station continuity record` |
| Host CLI inventory on four: `traecli`/`traex` are static musl ELF; `claude`/`codex` are devbox bash wrappers requiring host Node/devbox; `cursor-agent`/`opencode` binaries absent; `~/.claude` has no `.credentials.json`, `~/.codex` has no `auth.json` | verified_fact | remote `readlink -f`, wrapper head, `ls`; station image has no `node` (`station.Dockerfile:105`) |
| The Ark key is restricted to the ByteDance internal network: public `ark.cn-beijing.volces.com` returns 403 `AccessDenied ... via public network`; `ark-cn-beijing.bytedance.net` returns HTTP 200 with a valid completion from four | verified_fact | live `chat/completions` probe from the four host, 2026-12-19 |

## 2. Scope and non-goals

In scope:

1. `make station` publishes the Profile's Ark HTTP provider entity into the
   Station dashboard provider store (station-owned), seals the key, ensures the
   catalog model, and sets the station runtime default — idempotently.
2. The deploy flow provisions a persistent `PT_SECRET_KEK` for remote runtime
   env so credential sealing works.
3. The dev-preset seed gate is env-overridable and reviewed Profiles declare
   the intended value; fresh environments do not silently create server-only
   identities that conflict with a real client.
4. Host CLI discovery/mount is generalized for self-contained binaries; the
   existing TRAE bridge is retained.

Non-goals:

- Rebuilding the Desktop-local provider store or adding a Desktop
  `make provider` step. The Station-side provider is the publish target.
- Bind-mounting host `~/.claude` / `~/.codex` as the agent runtime HOME or
  reusing host logins. The governed execution model isolates per-actor state
  and accepts credentials only through the encrypted owner-bound resource /
  native account-file store
  ([provider-managed-cli-install.md:103-118](provider-managed-cli-install.md)).
- Automating interactive OAuth logins for Claude/Codex; those require the
  account owner.

## 3. Source of truth and ownership

| Concern | Owner / truth | Mutation authority |
|---|---|---|
| HTTP provider catalog (ark, models, context) | Station `catalog/providers.default.yaml` | Code/PR |
| Station provider entity + sealed credential + runtime default | Station agent DB (`agent_providers`, key vaults, `agent_runtime_defaults`) | Station startup reconciler (station owner) and dashboard management API |
| Profile provider values | Reviewed Profile env (`env` repo templates + git-crypt secret manifest; worktree `.local/dev/profiles`) | Operator/reviewed Profile; deploy reconciles |
| KEK | Host runtime env file (`$HOME/peers-touch/station.env`, chmod 600) | Deploy secret preparation (Class A, host-local, never git) |
| CLI binaries / auth | Managed CLI installer + encrypted credential/account files (governed); static host binary bridge only for self-contained CLIs | Dashboard admin / managed installer; deploy discovery for static binaries |
| Preset actors / seed gate | `peers.actor.dev_seed_enabled` config + env overlay | Reviewed Profile/config |

The Desktop remains a consumer of Station state; it does not own the
published provider entity.

## 4. Decision A — env-driven Station provider reconciliation

**Decision.** Add a Station startup reconciler that reads the existing
`PT_AGENT_PROVIDER_*` Profile contract and upserts a station-owned provider
through the in-process management service. The deploy path maps these vars
into the Station container environment.

**Why not a post-deploy dashboard API script.** The agent provider routes
derive an *actor* owner from the core actor JWT and cannot create the
station-shared provider. The dashboard super-user is a separate admin realm
and is not accepted as the agent actor JWT. In-process `StationProviderOwner()`
is the supported station-scope authority and needs no interactive login.

**Contract.**

- If `PT_AGENT_PROVIDER_API_KEY` is empty, the reconciler is a no-op.
- `PT_AGENT_PROVIDER_ID` defaults to `ark`; base URL defaults to the catalog
  value when empty; model id defaults to the catalog Ark endpoint.
- Reconcile is idempotent: the station provider row is materialized/reused, the
  credential is upserted under the station owner, and drift in base URL or
  enabled state is corrected. Catalog models (including the Ark endpoint
  model) are projected by the provider directory, so no model rows are
  duplicated.
- **Per-provider access grant is required.** The global AI policy
  (`agent_provider_policy.ai_all_actors=true`) only gates AI use; a
  station-scope provider additionally needs a row in
  `agent_provider_access_grants` matching the actor
  (`all_actors=true OR actor_ptid=?`) and the model
  (`all_models=true OR model_id=?`). Without that grant the provider passes
  credential/admission checks but is filtered out of `/model/available`, so
  the Desktop picker shows `No matching models` and capability readiness
  returns `409 AgentInvalidSourceState`. The reconciler therefore ensures one
  `all_actors=true, all_models=true` grant (`EnsureEnvProviderOpenAccess`).
  This step is additive: it inserts the broad grant only when absent and
  never rewrites or deletes grants an operator configured for narrower
  access. It bumps `access_revision` only when it inserts.
- Runtime defaults are **actor-scoped** (`agent_runtime_defaults.actor_ptid`,
  `RuntimeDefaultService`); there is no global station default row. The
  reconciler therefore does not write one. Once the open grant exists, the
  published station provider is listable/usable by every actor; a
  client/actor selects the model once and may persist its own default
  through the existing runtime-default API/UI. (Verified on four with a
  fresh actor: `/model/available` lists the Ark endpoint and a real
  `turn/stream` completed with `PEERS_STATION_VERIFIED`.)
- A reconciliation failure is logged with context and must not block Station
  boot, except the deploy gate ensures KEK before restart where feasible.
  Secrets are never logged.

**Failure semantics.** Missing KEK → sealing returns `ErrKEKNotConfigured`;
the reconciler logs an explicit actionable error and leaves any prior valid
provider untouched. Deploy ensures `PT_SECRET_KEK` exists in the runtime env
(generate 32-byte material, chmod 600, upsert) before `up -d`.

## 5. Decision B — host CLIs: static bridge generalized; Node CLIs via managed install

`traex` is a static musl binary and already works through the host-binary
mount + entrypoint symlink. The deploy discovery is generalized into a
per-adapter table (binary candidates + config dir) but only **self-contained
executables** are bind-mounted. Node-distributed CLIs (Claude Code, Codex,
Cursor, OpenCode) must be installed by the Station managed installer inside
`PEERS_AGENT_WORKSPACE_BASE` (pinned Node included); their authentication is
provisioned through the encrypted credential / native account-file path, not a
host HOME bind mount. On `four` the host Claude/Codex configs contain no
credential files, so they cannot be authenticated by mount even if the
runtime were present.

This keeps the isolation invariant in
[provider-managed-cli-install.md](provider-managed-cli-install.md) intact.

### Systemic vs four-specific (verified 2026-12-19)

The Node-CLI problem is **not four-specific**: the shared
`tooling/docker/station.Dockerfile` installs no Node for any profile, and the
existing host-CLI bridge is hardcoded to TRAE
(`PEERS_HOST_CLI_BIN/HOME_MOUNT`, entrypoint symlink `traecli`/`~/.trae`,
deploy.sh trae-only discovery). No real profile except four (via remote
auto-discovery) sets those mounts. four merely has devbox-wrapped
`claude`/`codex` on the host. The Ark work is a generic flow fix
(profile-agnostic reconciler/compose/deploy/secret channel); only the key and
internal base URL are four configuration data.

### Decision D — reuse host CLIs by projection (no Node install)

Decision (operator): CLI providers are **reused from the host**, not
reinstalled in the image via managed Node. Verified feasible on `four`
(Debian 10 / glibc 2.28 host; Ubuntu 22.04 / glibc 2.35 container — host
binaries run on the newer container glibc; the image already has
libstdc++/libgcc_s). In a throwaway `pt-station-station` container with the
host Node and `~/.local` tree bind-mounted at their original paths:

- `/usr/bin/node --version` → `v22.16.0`
- `node …/@openai/codex/bin/codex.js --version` → `codex-cli 0.177.4`
- `…/@anthropic-ai/claude-code/bin/claude.exe --version` → `2.1.347`

The publish flow generalizes the existing TRAE host bridge into a declarative
host-CLI projection: deploy discovery probes each catalog adapter
(self-contained binary or Node entry), the host Node binary and the npm global
tree (`~/.local/lib/node_modules`) are mounted read-only, and entrypoint emits
PATH shims (`codex`, `claude`, …) that invoke the projected runtime/entry.
Config homes (`~/.claude`, `~/.codex`, `~/.trae`, `~/.cursor`,
`~/.config/opencode`) are projected for the host-reuse bridge, mirroring the
existing `~/.trae` handling. Nothing is downloaded or installed into the
image; absent adapters mount `/dev/null` and are skipped. The managed-install
path remains available for isolated/multi-tenant deployments but is not the
`make station` default for host-reuse Profiles.

Irreducible input: actual authentication. `four` currently has no
`~/.claude/.credentials.json` / `~/.codex/auth.json`, so binaries run but
authenticated turns still require a host login or an injected key/account
file. Per-actor HOME isolation in the CLI executor is unchanged; host account
projection is the explicit operator bridge used by this publish flow.

## 6. Decision C — seed gate and identity coherence

- Add an entrypoint config overlay projecting `PEERS_ACTOR_DEV_SEED_ENABLED`
  into `peers.actor.dev_seed_enabled`, so reviewed remote Profiles can disable
  preset seeding without editing the baked YAML.
- The baked YAML keeps development defaults for local/acceptance; remote
  reviewed Profiles set the value explicitly.
- The four Desktop identity conflict is resolved through the standard product
  enrollment path (a fresh account on `four` becomes the canonical device) or
  the canonical paired reset that clears Station identity and the client seed
  together — never by manual SQL deletion. The flow fix (env gate + paired
  reset owner) prevents recurrence on new environments.

## 7. Verification gates

- Go unit tests for the reconciler: no-key no-op; full env creates station
  provider + sealed credential + the open all-actors/all-models grant and
  authorizes a brand-new actor for listing and execution; second run is
  idempotent (no duplicate provider/grant); the additive grant step preserves
  operator narrower grants; missing KEK explicit failure.
- `gofmt`, `go test ./app/subserver/agent/service/ -run 'EnvProvider|EnsureEnvProviderOpenAccess'`,
  `go build ./...`.
- Shell/deploy tests for discovery and KEK preparation; `bash -n`.
- On `four` after deploy: dashboard provider list contains station `ark` with
  credential configured; `agent_provider_access_grants` has the broad row; the
  catalog endpoint model is selectable for a fresh actor; policy allows all
  actors; a real Ark model turn succeeds from that actor
  (`PEERS_STATION_VERIFIED`, evidence in `.local/reports/four-desktop-e2e-20261219/`).
  Static TRAE CLI still visible in container.
- Identity: a fresh `four` account reaches `engines` ready and completes a
  real Agent turn; screenshot/log evidence bound to current commit.
