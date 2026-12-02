---
kind: pitfall
title: Private Social Suites require canonical schema before publication
status: active
owns:
  - tooling/development/secure_content/runtime_schema.py
  - tooling/development/secure_content/activation_transport.py
  - tooling/development/secure_content/test_activation_transport.py
  - tooling/development/secure_content/test_runtime_schema.py
  - tooling/acceptance/provisioners/chat_storage_native.py
  - tooling/acceptance/provisioners/mobile_search.py
  - tooling/acceptance/provisioners/native_tauri_embedded_webdriver.py
  - tooling/development/secure_content/prepared_native.py
  - tooling/development/secure_content/runtime_owner.py
  - tooling/development/secure_content/test_runtime_owner.py
  - tooling/acceptance/gates/social/cross_station_support.py
  - tooling/acceptance/tests/test_private_social_native_provisioner.py
  - apps/station/app/subserver/social/infrastructure/secure_content_reset_types.go
  - apps/station/app/subserver/social/infrastructure/secure_content_reset_store.go
  - apps/station/app/subserver/social/infrastructure/secure_content_reset_store_test.go
related:
  - docs/architecture/shared/security/secure-content/decisions.md
  - docs/global/local-dev-environment.md
referenced-by: []
detected: 2026-10-24
---

# Private Social Suites require canonical schema before publication

## Symptom

An exact-source native Suite repeatedly observes `UNKNOWN_COMMIT` for one
immutable private draft. Station returns HTTP 500 and PostgreSQL reports a
not-null violation on the retired `social_private_posts.id` column.

## Root cause

Ordinary migration adds canonical encrypted columns but preserves historical
plaintext columns. A current binary does not establish current physical schema.
Chat actor reset does not own private Social schema activation.

## Mitigation

Before client launch, the Social Suite provisioner invokes the existing Secure
Content reset owner through `prepare_private_social_runtime`. It clears the
closed private scope, rebuilds the canonical Post table, preserves public state,
redeploys exact source and verifies the completed journal and schema attestation.
Never add legacy IDs, arbitrary SQL drops or a second mutation implementation.

A reviewed non-stable Profile and exact `station.reset` lease authorize the
operation. Planless schema activation uses an empty `plan_id` and generated
source-bound audit metadata. Stable Profiles, unknown targets, final-cut intent,
and process-binding drift remain rejected.

Schema preparation precedes retained service/source leases. A separate actor
reset, when already owned by another Suite, remains with that parent. The
profile/deployment child obtains its own deployment lease;
its environment must omit `PT_MACHINE_LEASE_*` metadata for the unrelated
parent descriptor. Python closes that descriptor across exec, so forwarding
its number causes the deployment bridge to fail with `EBADF`. Do not mutate
the parent environment or forward reset authority to a deployment child.

Two-Station preparation supplies an explicit target Profile and expected source
commit. `env-check`, both deployments and the reset lease retain that target
without changing the workspace's selected Profile or slot. Deployment children
also omit parent Acceptance runtime and Agent external-runtime fields.
Checkpoint cleanliness covers Station, its local Note service replacement,
protocol inputs and the remote reset code. Unrelated site or generated Mobile
work cannot supply or invalidate the deployed Station checkpoint. Dirty covered
inputs, a different current commit, unknown target or missing reset capability
fail before the reset owner is invoked.

Physical schema service IDs come from the reset allowlist. A Suite's logical
Station role maps to that physical owner; it never rewrites attestation bytes.
The Evidence Run ID and provisioning epoch are different. Actor/schema
inventories bind the provisioning epoch inside original current-run ArtifactRefs.
Consumer manifests must preserve both identities and retain successful cleanup.
Historical activation ancestry cannot replace that current binding.
The private consumer must carry the original producer's sealed provisioning
manifest into its evidence report. The Suite lifecycle summary intentionally
omits the full source/worktree identity; using it as the consumer's runtime
manifest passes local labels but fails the canonical formal proof reader.

### Historical Poll audit guidance (retired)

Public Poll rows use `encoding/json` of the canonical
`model.CreatePollPostRequest`. The reset owner's strict attachment audit must
decode that same model. A duplicate five-field Poll struct rejected valid
`min_choices`, `max_choices` and `expires_at_unix_ms`, blocking both private
Social and Search preparation before mutation. Unknown object fields, wrong
field types and trailing JSON still fail the audit. Duration and deadline Poll
rows participate in the original byte-equal public snapshot across the reset.

The preceding Poll-specific model and row-preservation guidance is historical,
retired by [Social D-08](../../architecture/domains/social/federation/decisions.md#d-08-评论点赞与投票延伸原交互权威).
Do not recreate that removed model, a Poll decoder or a Poll schema to prepare a
current Suite. The original `extractLegacyAttachmentKeys` owner strictly audits
the retained IMAGE, VIDEO and LOCATION attachment shapes; a nonempty retired
Poll definition is an unreviewed shape and must fail before reset mutation.
Unknown object fields, invalid types, trailing JSON, ambiguous object references
and public snapshot equality remain required. Retirement does not authorize
dropping an unreviewed public row or relaxing the reset audit.

Private delivery capability preparation reads the independent Actor manifest
through `RuntimeManifest.actor_manifest_ref` and the bound Evidence Store.
`RuntimeManifest` has no `actors` field. Require the current Evidence Run,
environment and provisioning epoch before using the receiver and outsider
identities. Regression must use the real RuntimeManifest and ActorManifest
types; adding `actors` to a permissive runtime substitute hides this failure.

Private delivery and public notification must receive SSH transports for the
attested deployment targets from the Suite parent. Raw deployment files do
not contain the Chat reset projection `PT_ACCEPTANCE_ENVIRONMENT`. Calling the
Chat reset transport from these handlers therefore failed before private
delivery could even inspect its Station. Use the reviewed transport resolver,
which binds the deployment resource and its configured SSH port. Keep this
projection in the parent and do not forward reset authority or read an
ambient Profile. The regression runs the original launch-context builders
with files lacking the Chat reset field and checks each role's SSH binding.

The cross-Station private Suite starts its FOLLOWERS relationship baseline
after the original bound Actor producer, inside the same reset-profile context.
Chat reset seeds preset follows; those can target local accounts without an
enrolled content-key identity and reject the later mixed FOLLOWERS publication
with `RECIPIENT_KEY_UNAVAILABLE`. Group the manifest's exact Actor PTIDs by their
bound Station and call `reset_fixture_follow_edges` once per target before
readiness. Keep friendship preparation, live reset lease and target verification
with their original owners. Other Gates retain their original follow baseline.
The private provisioner regressions require both exact subsets, ordering within
the reset context, and refusal to mark ready after a reset failure.

Federation fixture preparation receives both deployment environments from the
prepared Stations' attestations. It must not combine current Station URLs with
fixed `fedlab-a` / `fedlab-b` deployment definitions: the reset owner rejects
that host and URL mismatch before seeding. Seeding and cleanup retain the same
two explicit targets, and the regression uses non-fedlab targets.

## How to detect a recurrence

- Run the Social Search Desktop or Mobile native Suite against a reviewed
  development Profile through the canonical Acceptance provisioner.
- Inspect its immutable `social-private-schema-attestation` artifact: source,
  Profile, scope and runtime must match; `retired_columns_absent` must be true.
- Run `go test ./subserver/social/infrastructure -run
  'TestResetTaskAllowlistMatchesIntentAndProfile|TestPlanlessResetRejectsProcessBindingDrift'`
  from `apps/station/app`.
- Confirm schema preparation occurs once at Suite scope, before the first
  scenario; public snapshot equality is checked by the reset owner.
- Run `go test ./subserver/social/infrastructure -run
  'TestExtractLegacyAttachmentKeysIsolatesFallbackDecodeState|TestGORMSecureContentResetStoreCommitDatabase'`
  from `apps/station/app`; retain exact canonical Image key extraction, canonical
  private-schema activation, public Post snapshot equality, and public comments
  and reactions. Separately cover strict retained attachment shapes and rejected
  nonempty retired Poll definitions before mutation; no removed Poll model is needed.
- Run `python3 -m unittest
  tooling.development.secure_content.test_activation_transport`; profile and
  deploy children must omit parent lease metadata while the parent retains it.
- Run `python3 -m unittest
  tooling.development.secure_content.test_runtime_schema`; explicit secondary
  targets survive both deployments and the lease, source/target/capability
  drift fails before reset, and unrelated site work remains untouched.
- Run `python3 -m unittest
  tooling.acceptance.tests.test_private_social_native_provisioner
  tooling.development.secure_content.test_prepared_native
  tooling.acceptance.gates.social.test_cross_station_support`; both schemas
  prepare before retained leases, physical bytes and adjacent provenance remain
  unchanged, foreign source/run/epoch is rejected, and failed logout still
  stops owned processes without publishing a Suite PASS.
