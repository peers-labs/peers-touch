---
kind: invariant
title: Provider plugin enrollment token admission is generation-bound and fail-closed
status: active
owns:
  - model/domain/provider_plugin/provider_plugin.proto
  - model/domain/agent/provider.proto
  - packages/sdk/go/provider/v1/enrollment.go
  - apps/station/app/infrastructure/pluginruntime/supervisor.go
  - apps/station/app/subserver/agent/service/provider_plugin.go
  - apps/station/app/subserver/agent/service/enrollment_gate.go
  - apps/station/app/subserver/agent/service/enrollment_cipher.go
  - apps/station/app/subserver/agent/service/providerplugin/enrollment.go
  - apps/station/app/subserver/agent/service/providerplugin/enrollment_admin.go
  - apps/station/app/subserver/agent/infrastructure/persistence/provider_plugin_enrollment_token.go
  - apps/station/app/subserver/dashboard/handler_ai_plugin_enrollment.go
referenced-by:
  - docs/architecture/domains/agent/provider-plugin-lifecycle/enrollment-token.md
related:
  - docs/knowledge/invariants/provider-plugin-contract-and-process-owner.md
detected: 2026-12-09
owner: Agent domain and Station infrastructure
---

# Provider plugin enrollment token admission

PPL-D11 replaces implicit "local spawn + Describe self-report" trust for
required generations with an explicit `plugin.enroll` admission event. These
rules are mandatory for any change touching the listed paths.

- The package declaration is the single source of the gate switch:
  `provider-plugin.json` → `enrollment.mode` is only `off` (default/absent) or
  `required`. Enrollment is NOT a model `capabilities` entry; the closed
  capability allow-list rejects it. `enrollment_required` is persisted on the
  installation row and is the only predicate the runtime gate, state
  projection and legacy count read.
- A `required` generation MUST mint one active token in the install action and
  MUST NOT register adapters/catalog or become ACTIVE until a per-process
  generation `EnrollmentGate` resolves successfully after `initialize` and
  before `Describe`/registration. A missing verifier/token or gate timeout is
  fail-closed; it MUST NOT fall back to legacy admission.
- Host `plugin.enroll` handlers MUST be registered on the peer before
  `Serve()` starts (initial `ProcessConfig.HostHandlers`), so the first
  reverse call is structurally routable; SDK `-32601` retry is defense in
  depth only.
- Token storage is dual material: `token_hash` (sha256 of the secret segment)
  for constant-time lookup and `token_ciphertext` (channel/secret Envelope
  JSON under `PurposePluginEnrollment` with fixed AAD
  `(actorPTID="", purpose, secretID="enrollment-token:<installationID>:<tokenID>")`)
  so Manager/Reconcile can unseal and re-inject the same plaintext via
  `PEERS_PLUGIN_ENROLLMENT_TOKEN`. Hash-only storage is forbidden because it
  cannot restore injection after restart.
- Token status is the three-state vocabulary `active|rotated|revoked`; grace
  is `rotated + grace_until`, never a fourth status. At most one active token
  per installation is enforced by the partial unique index
  `(installation_id) WHERE status='active'`; rotate order is old→rotated then
  insert new inside one transaction. Installation-level revoke MUST also
  terminate in-grace rotated tokens.
- Tokens are bound to `(plugin_id, version, installation_id)`; verification
  also requires the installation row to exist and be in `probing|active|
  degraded`. Uninstall MUST delete/revoke all token rows for the generation;
  deactivate/swap retain them for rollback.
- Plaintext is returned at most once, only by synchronous Issue/Rotate
  responses (`no-store`); it never enters the async install job DTO, logs,
  audit detail, evidence or List/Info responses. Issue/Rotate/Revoke require
  Dashboard super/admin session and explicit `RecordAudit`.
- Enrollment failures use the typed `EnrollmentError.Kind`
  (`invalid|revoked|timeout|unsupported|unavailable`) → `enrollment_*`
  persistence category → proto `PROVIDER_PLUGIN_ERROR_ENROLLMENT=12` →
  `last_error_reason` → frontend i18n. Enrollment is a PROBING sub-stage, not
  a new plugin status enum.
- stdio token is not a defense against same-UID/host adversaries; its value is
  explicit admission, generation binding, audit and revocation. HTTPS
  enrollment is a future transport, not v1.

## How to verify

- SDK: `cd packages/sdk/go && go test ./provider/v1/... ./pluginrpc/... -race`.
- Station: from `apps/station/app`,
  `go test -race ./subserver/agent/service/providerplugin/...
  ./subserver/agent/infrastructure/persistence/...
  ./subserver/agent/service -run Enrollment` and
  `go test ./subserver/dashboard/ -run ProviderPluginHandlers`.
- The end-to-end claim is the peers-plugins `enrollment-lifecycle` Journey on
  a reviewed non-stable Profile (issue → enrolled → generate → revoke+restart
  rejected → rotate+restart recovered → uninstall rejected → KEK restart
  unseal). Unit tests do not substitute for that exact-source proof.
