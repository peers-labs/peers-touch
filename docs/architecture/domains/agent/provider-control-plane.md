# AI Provider Control Plane

Station's existing Dashboard is the administrator entry point for Provider,
model, credential, access and CLI installation management. Agent remains the
business owner. Dashboard authenticates administrators with its own session
and delegates through an Agent management port; actor JWTs never authorize
shared resource mutations.

Surface projections (Web / OpenAPI / CLI / optional Bot) and the first CLI
implementation (`cmd/provider-cli`) are covered by
[provider-surface-projections.md](./provider-surface-projections.md).

ProviderService dispatches single model calls through its adapter registry.
Complete CLI Agents execute through Agent Runtime with the same original
configuration, ownership, grants and deadline checks. External contracts and the shared Channel/Provider
process owner are defined in [the public SDK contract](provider-station-ownership/integration.md#public-sdk).
External Provider plugins are installed as immutable, manifest-described
packages through the Dashboard admin lifecycle (upload → validation → ledger →
supervised launch → hot registration), with restart reconciliation and
per-plugin fault isolation. The former `PT_PROVIDER_PLUGINS` environment array
and startup-only loader were removed; there is no dual registration path.
Installing a vendor adapter does not add a second Provider service or authorize
a model. See [Provider plugin lifecycle](provider-plugin-lifecycle/README.md).

## Resource ownership

Provider, model and credential records have explicit `actor` or `station`
ownership. Station records have no actor owner. Existing personal records
remain private and are consumed only when the administrator enables personal
Providers. Managed deployments disable that policy by default.

Shared and personal resources use the same Provider services and model
contracts. A shared Provider ID takes precedence over a personal record with
the same ID; preferences continue to use `(provider_id, model_id)`. No
credentials, commands or installation details belong in the ordinary
consumer projection.

Dashboard selects an installed adapter and its named connection profiles.
HTTP model and native Agent contracts follow
[the Provider design](provider-station-ownership/design.md); executor/profile structure
follows [the adaptation contract](provider-cli-authentication/cli-executor-adaptation.md).
DM (Direct Model / HTTP) selects a model connection. CLI selects an installed
adapter, then a named Provider profile belonging to it. One searchable dropdown
selects the adapter; selecting a missing automatically installable CLI starts its installation. That dropdown
item's background carries real download/install progress, with a text percentage,
keyboard selection and retry on failure. Installed options select their existing
configuration without reinstalling. There is no separate installer list or
installation card.

Only the selected Provider has an editor. Connection, models, user access and
actual-call verification are compact sections of that editor. A connection draft
survives section changes and install polling; another Provider or administrator
session discards it. Installation, account connection and actual model response
remain distinct facts. Account connection follows
[the CLI authentication contract](provider-cli-authentication/README.md).

The Station Provider policy also owns a global AI user allow list, independent
of per-Provider/model grants. Both must permit an actor before catalog exposure,
default selection or dispatch. An explicit empty list denies every actor;
revocation is checked on the next dispatch including tool continuations.
Existing Stations retain their per-Provider grants when the new global policy
has not been configured. Updating the personal-provider switch alone preserves
the global user allow list. Actor policy reads omit that administrator list.

The administrator's actual-call verification names an authorized actor and a
model, then invokes the same ProviderService used by consumers with a bounded
short request and no tools. It returns only whether a text response was
received plus model identity and observation time. It cannot bypass grants,
return raw vendor response bodies, or serve as a durable availability promise.

Administrators configure an allow list per Provider. Each grant names a model
or all models and a specific actor PTID or all authenticated actors. No grant
means no use. Provider disable, model disable and grant revocation are checked
again before each dispatch, including resumed and committed tool
continuations. A running upstream request may finish; later dispatches cannot
reuse revoked authority.

Unconfigured catalog entries remain readable in the administrator editor with
empty grants and revision zero. Reads never materialize a Provider. Save the
Provider configuration before writing its access grants.

Custom model configuration requires a supported context window greater than
one token. Zero is a catalog inheritance marker only when that exact catalog
model supplies a valid window. Invalid explicit create or update values fail
before persistence; partial updates preserve the existing context. The
administrator model editor requires the model's supported token count rather
than silently creating an unusable model.

## Execution authority

The consumer catalog, runtime admission and Provider dispatch resolve the same
effective owner. Models, runtime discovery snapshots and credential records
are loaded for that owner. Session, conversation, workspace and preferences
always retain the requesting actor.

Runtime snapshots retain the effective Provider revision and capability
source. Provider and credential changes invalidate stale snapshots. Access is
revalidated separately so revocation does not depend on a client refresh.
Queries by storage UUID must verify both the logical Provider identity and
the authorized owner.

Provider default selection and quick completion preserve domain rejection
statuses through Agent's existing HTTP error mapper. Their error envelopes are
JSON independently of the successful protobuf response type. Dashboard's
private-response wrapper serializes authentication failures before they reach
the server adapter; a revoked administrator session returns 401 with a readable
body. New Dashboard logins revoke that administrator's earlier sessions.

Credentials are write only in the control plane and encrypted at rest using
the existing Station secret envelope and KEK provider. Agent owns persistence
of its encrypted envelopes. Neither administrator read projections nor actor
APIs return decrypted shared credentials. Missing or unusable KEK fails closed.

Container deployments explicitly pass `PT_SECRET_KEK` or `PT_SECRET_KEK_FILE`
through the Station Compose service. The deployment secret store owns stable
key material outside source control; a configured file must be available in a
persistent or secret mount. Preserve the same key across recreation and database
restoration. Startup migrates legacy Provider credentials to encrypted envelopes
and refuses to start if that migration requires an unavailable key.

## CLI ownership

`AgentProvider.cli_adapter_id` explicitly binds the registered adapter while
the Provider ID continues to identify the named configuration, grants and
historical turns. Existing CLI rows receive that binding during startup without
changing their IDs or versions. Unknown bindings fail admission.

A CLI's internal model connection and account belong to its provider. Agent
Runtime does not bind a platform HTTP Provider or prepare an endpoint/proxy for
the CLI. The original `backend_provider_id` database column is only a migration
marker. A marked record remains unavailable until its owner saves valid native
configuration through the original record/version CAS. That save retires the
old binding and preserves the original UUID, grants and defaults.

Native model selection is optional. An owner can enter a known provider model
ID without discovering it; a blank value uses the CLI's own configuration.
Literal model IDs are passed unchanged. Native model options are read-only
observations from Runtime, cached by the existing owner/record/config/adapter
version. They do not become HTTP models or inherit HTTP context-window checks.
Discovery uses the original account resource and `RunProcess`, not the Station
account or requesting actor's same-named Provider.

An unrestricted grant is required for an unspecified native model. A restricted
grant remains attached to its explicit model ID even when discovery is absent.
Model disablement and hidden-model restrictions continue to apply. Installation,
directory discovery, login readiness and actual execution remain separate facts.

Owner + adapter defaults live in `agent_cli_profile_defaults`, with a revision
and immutable Provider pointer. The management list projects them, and the
default update uses CAS. Profile deletion clears its default in the same
transaction and increments the preference revision. These defaults only
preselect new management operations; actor defaults and historical choices
retain their explicit identities.

One Station installation owns the managed Node runtime, tool packages and
executable wrappers. Installation is independent of actor identity and
authorization. Only administrators start jobs. Jobs are deduplicated per
adapter, report monotonic phase progress, verify staged binaries and activate
them atomically. Failed installation preserves the previously active version.

Execution and discovery use isolated HOME, XDG, tool configuration, cache and
temporary directories. Shared wrappers do not set HOME. The executor builds
an explicit environment and never inherits the Station account's login or
Provider credentials. Machine PATH binaries follow the same execution
isolation rules. These directories isolate application state; they do not
constitute an operating system sandbox against hostile executable code.

The administrator UI retains TRAE CLI, Codex, Cursor and Claude Code. Missing
adapters expose install actions, the option background shows progress, and
failure exposes retry plus an official installation link. TRAE remains manual
until an accepted installer is available.

Profile global prompt, native model, argv, environment and timeout use the
existing runtime configuration. Advanced fields cannot override Runtime-owned
session identity, event protocol or private state. Corrupt stored runtime JSON fails execution rather than silently
switching to a default configuration.

## Desktop and Federation

Ordinary Desktop Settings exposes models and the account default. Provider
management has no ordinary Desktop navigation or settings module. Default
model and session parameters are personal. Existing actor-owned configuration
remains subject to Station policy through its management contract.
Installation, shared credential editing and access management have no
ordinary Desktop command path.

The consumer projection carries a typed selection of the original model
connection or CLI record/target, with optional native model and supported
capabilities. Being authorized does not mean a successful upstream call.
Consumer Settings presents execution choices and the account default, without
secrets or administration controls.

Provider list, selected detail and default reads have separate failure and
request lifecycles. Reconciliation refreshes the selected detail so a
model-specific revocation removes that model even when its Provider remains
visible. Failed authority reads clear the affected projection and expose a
plain-language retry. Session reset, view replacement and policy withdrawal
invalidate pending work. Default saves serialize against the last observed
account revision and cannot be overwritten by an older read.
An empty Provider/model pair clears that account's default using the same
observed revision. Revision zero applies only before the account's first write.
A partial pair is invalid; clearing a deleted or unavailable Provider does not
require that Provider to remain selectable.

Federation management belongs in Dashboard. Desktop's internal Federation
runtime may consume topology and identity projections for communication, but
Settings exposes no Federation management section.

The existing Station runtime default is the account scoped authority.
Desktop's app global `model-registry.json` must not remain a default selection
source. Account switches clear stale projections and discard late responses.

## Verification obligations

Apply [AC-PRODUCT-01](../../engineering/acceptance/product-acceptance-criteria.md):
configuration and install output must be consumed by real model execution,
grants by the client catalog and dispatch, and model results by the user.

Verify only affected functionality: administrator authentication and mutation,
consumer allow lists, actual shared Provider dispatch, UUID ownership,
model-specific denial, grant revocation, stale revision rejection, personal
policy, account defaults, CLI HOME/cache separation, installer progress and
failure recovery, and wide/narrow management layouts. Source checks and
functional observations are reported separately.
