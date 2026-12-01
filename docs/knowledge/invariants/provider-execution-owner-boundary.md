---
kind: invariant
title: Provider execution preserves resource and actor ownership
status: active
owns:
  - apps/station/app/subserver/agent/agent.go
  - apps/station/app/subserver/agent/catalog/providers.default.yaml
  - apps/station/app/subserver/agent/service/provider_authority.go
  - apps/station/app/subserver/agent/service/provider_management_service.go
  - apps/station/app/subserver/agent/service/provider_service.go
  - apps/station/app/subserver/agent/service/provider_secret.go
  - apps/station/app/subserver/agent/service/credential_config_service.go
  - apps/station/app/subserver/agent/service/runtime_admission_service.go
  - apps/station/app/subserver/agent/service/cli/
  - apps/station/app/subserver/agent/handler/provider_handler.go
  - apps/station/app/subserver/agent/handler/runtime_default_handler.go
  - apps/station/app/subserver/agent/handler/turn_handler.go
  - apps/station/app/subserver/agent/handler/error_mapper.go
  - apps/station/app/subserver/dashboard/handler_ai.go
  - apps/station/app/subserver/dashboard/handler_federation.go
  - apps/station/app/subserver/dashboard/web/src/api/client.ts
  - apps/station/app/subserver/dashboard/web/src/hooks/useControlPlaneAction.ts
  - apps/desktop/src/store/provider.ts
  - model/domain/agent/provider.proto
  - tooling/docker/compose.yml
  - tooling/acceptance/gates/agent/chat_dashboard_session.mjs
  - tooling/acceptance/gates/agent/chat_model_scenarios.py
  - tooling/acceptance/gates/agent/chat_live_model_scenarios.py
referenced-by: []
related:
  - docs/architecture/domains/agent/provider-control-plane.md
  - docs/architecture/domains/agent/provider-managed-cli-install.md
detected: 2026-10-30
owner: Agent domain
review-cadence: annual
next-review: 2027-10-30
---

# Provider execution preserves resource and actor ownership

## What must hold

Apply the accepted [control-plane contract](../../architecture/domains/agent/provider-control-plane.md)
and [managed CLI contract](../../architecture/domains/agent/provider-managed-cli-install.md)
whenever changing Provider lookup, dispatch, discovery or management. Resource
ownership MUST remain separate from the requesting actor. Denied shared identity
MUST NOT fall back to a personal same-named Provider; storage UUIDs MUST NOT
bypass the effective owner. Each subsequent dispatch MUST revalidate current
model and grant authority, including tool continuations.

Shared credentials MUST remain owner-bound encrypted envelopes and write-only
in management projections. Actor JWTs MUST NOT authorize shared mutations or
installation. Late asynchronous completions MUST NOT publish or mutate state
for a different actor or administrator session.

Desktop must apply the consumer projection lifecycle in the control-plane
contract. Authorization is not a health check. Reconciliation must refresh
selected models, and failed list/detail reads must not leave stale authority
actionable. Personal view replacement or policy withdrawal invalidates pending
effects independently of account changes. Default saves use an observed
revision and invalidate older reads.

The installer MUST own shared binaries independently of invocation state.
Machine PATH and managed binaries MUST use the same private environment.
Availability checks MUST resolve structured catalog argv through the same
managed PATH as execution; formatted display commands are not executable names.
Installation success MUST NOT be interpreted as authentication or task success.
An adapter's declared static model directory must come from its installed
version without inheriting an account login. TRAE uses the registered
`traecli debug models --bundled` command; its default remote refresh can return
an empty directory in private discovery state. An observed directory does not
establish account access or model-call success.
Domain rejection statuses and readable error envelopes must reach the client;
the successful protobuf response serializer must not erase JSON errors.
Revoked administrator sessions return a serialized 401 through Dashboard's
existing private-response boundary.
The runtime host MUST satisfy the managed CLI contract's orphan-reaping
boundary. Process-group cancellation alone does not reap descendants; the
Station container requires its standard init process.

Dashboard journeys consume the control-plane contract's searchable adapter
and named-profile pickers and separate connection, models, and access tabs.
Refresh the existing catalog UI after API fixture setup, then select and verify
the exact editor identity. Installation state is observed in the adapter's
picker option. CLI arguments and environment entries use the current form's
line-based format. Removed lists, headings, and JSON editors must not replace
real selection, saving, discovery, and Native consumer assertions.
Select each option from its combobox's associated list. A previous dropdown
may still be visible during its closing animation; searching all visible
dropdowns can confuse an adapter with a same-named profile. Failed Dashboard
actions retain a screenshot with credential and runtime-input fields hidden
and a bounded error category, without Playwright input dumps or vendor errors.
Native Models Settings uses the shared Select's combobox-associated listbox,
search input in its visible panel, and Provider/model data attributes on each
enabled option. Application option classes and an input inside the trigger
are not its DOM contract. Retain real selection, authoritative default save
and new-Topic consumer checks when updating the Journey.
Availability denial retains the saved Provider/model pair and unsent text and
attachment identities. The Native availability Journey must start with that
nonempty draft, observe disabled Send and readable recovery guidance, and
verify Enter adds no Provider request. Disabled entries leave the picker;
automatic fallback is not recovery. Restoring authority must enable an actual
send through the original pair with the retained attachment.
Live vendor proof is explicitly enabled by `PT_ACCEPTANCE_CHAT_LIVE_MODELS=1`
in the original Models Suite. Its setup configures the approved existing
Provider through the reused authenticated Dashboard, rereads the revision after
credential mutation, and grants the actual Suite actor before reconciling the
consumer projection. Cleanup restores the temporary grant. The Scenario only
selects and sends; it never provisions another runtime or changes model
capabilities. A file-only marker, original attachment checksum/object/size,
included Attachment ContextLedger, exact Provider/model trace and matching
completed visible/history response must all pass. Controlled fixture responses
leave live scope `NOT_RUN` and cannot be described as vendor proof.
Verify the requested Provider/model pair from each original attempt's immutable
RuntimeSnapshot. ProviderCallRecord stores the vendor-reported response model
name when supplied (`turn_service.go`), so it may differ from Ark's requested
endpoint ID. Keep all traced Providers pinned and record those response names;
never reject a correct endpoint request solely because the names differ.
Selecting the same Dashboard Provider retains its current editor tab. A
Provider availability action must open Connection and use its labelled
Provider switch; the first switch on Models changes a model instead. Reload
the Connection draft through its existing visible action when a model mutation
advances the Provider revision. Await the response and UI operation together
so a failed operation cannot leave an
unhandled response promise that terminates the Suite's Dashboard process.

## Why this is non-negotiable

Resource IDs alone cannot distinguish shared configuration from an actor's
private same-named resource. Cached admission alone also cannot revoke a grant.
Mixing these identities creates owner bypasses and permits stale continuations.

Sharing an installed executable does not authorize sharing the Station account's
HOME, login files, caches or credentials. A separate binary lookup in the UI
handler can incorrectly reject a managed executable even while dispatch finds it.
Keep lookup and installation facts in the Agent owner.

## How to verify

- Run affected service tests from `apps/station/app`:
  `go test ./subserver/agent/service -run 'Test(ProviderControlPlane|ProviderManagement|QuickCompletion|RuntimeDefaultCAS)'`.
- Run `go test ./subserver/agent/handler -run 'TestProvider(Management|Consumer)'`.
- Run Desktop `vitest run src/store/provider.session.test.ts` for overlapping
  reads, selected-model revocation, failed-read recovery, policy withdrawal,
  reset/session fences and serialized defaults.
- Run `go test ./subserver/agent/service/cli/...` for environment, process
  cancellation, structured argv, activation rollback and archive boundaries.
- Run the registered discovery command in the real private discovery state,
  then verify Dashboard's read-only directory and the original Native consumer.
  Retain any prior empty-directory failure; directory JSON alone is supporting
  evidence, not proof of the remaining model-call journey.
- On the reviewed Station container, verify init is enabled and cancelled
  owned process groups leave neither running descendants nor zombies.
- Run `go test ./subserver/dashboard -run TestAIControlPlane` for live
  administrator, Actor JWT, role and revoked-session denial.
- Verify a real current-source journey: configure and grant a shared model,
  call as its allowed actor, revoke, and observe the next dispatch rejected.
  Exercise real installation and actor HOME separation separately. Unit tests
  and version probes alone do not prove these product outcomes.
