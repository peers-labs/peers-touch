---
name: pt-local-dev-env
description: Prepare worktree-isolated Peers-Touch development runtimes. Use for Profile selection, local setup, Station or client launch, deploy, restart, reset, status, and runtime contention.
---

# Local Dev Environment

Apply [the P0 protected-primary-worktree rule](../../../../docs/global/workflow.md#p0-worktree)
before inspecting or preparing this task's runtime. Use the explicitly
selected non-primary worktree for every command and build/source binding.
An existing primary-worktree Profile registration or any environment
capability does not authorize using the primary worktree as a task workspace.

Use the canonical Make and Machine Dev entrypoints. Detailed Profile fields,
mode behavior, port formulas, and command reference live in
[`docs/global/local-dev-environment.md`](../../../../docs/global/local-dev-environment.md).

## Invoke When

- Selecting or creating a development Profile.
- Starting, stopping, restarting, or inspecting Station, Desktop, or Mobile.
- Deploying exact source to a reviewed remote development environment.
- Resetting disposable development data.
- Resolving slot, target, process, or lease contention.

Do not use this Skill for release publication, CI/CD, worktree creation, or
inventing remote topology.

## Core Rule

Every reviewed Profile — including an ID ending in `stable` — and the current
workspace capability binding authorize environment selection, registration,
runtime provisioning, deploy, restart, and exact-scope reset without another
prompt. Allocation or binding of the Profile at any point in the task is the
authority; do not re-ask per conversation or per operation.

Admission still requires:

- the user-selected canonical worktree and authoritative workspace binding;
- a reviewed Profile whose directory and `PT_DEV_PROFILE` identities match;
- the required capability and exact deploy target or reset scope;
- current prepared Git source identity;
- tracked-clean remote Profile and deploy definitions;
- the matching OS-held lease and post-lock revalidation.

There is no name-based protection: no Profile suffix grants or denies deploy
or reset. The Agent may add `station.deploy` / `station.reset` capabilities when
the task needs them, but must still supply the exact scope and pass all
admission checks.

This covers all disposable development/test state owned by that Profile,
including actor fixtures, devices, sessions, Content PreKey pools, private
Social data, caches, databases, and test products. Do not ask the user to
re-authorize an exact reset after `make env-check` confirms the Profile and the
workspace has `station.reset`.

If a canonical reset owner requires a declaration, authorization reference,
manifest, or receipt, generate it as audit metadata under the current source
and scope. Those artifacts do not create authority and their absence is an
implementation gap to repair, not a reason to interrupt the user.

## Profile Sources

Remote topology comes only from:

```text
../env/peers-touch/<profile>/profile.env.example
../env/peers-touch/<profile>/deploy/<environment>.env.example
```

Both definitions must be Git-tracked and clean. Never invent hosts,
credentials, deploy definitions, or `.local/deploy` fallbacks.

`make profile-init PROFILE=<name> SLOT=<n>` may create one non-overwriting
worktree-local compose Profile. Runtime accepts it only as a non-symlink
regular file directly under `.local/dev/profiles/`, owned by the current user,
private to that user, and containing shell-safe literal assignments. A local
Profile never grants remote deploy or remote reset. A local-source Station reset
requires the bound Profile, exact slot loopback origin, current
workspace digest and live reset lease. The Fixture reads the Machine Dev runtime
directory and verifies the same process before mutation.
The resolver emits quoted exports;
normal development never executes the file with `source`.

## Two Desktop Clients On One Station

For IM messaging E2E between two users, run two desktop instances against the
same Station with separate storage roots, gateway ports, and bundle
identifiers, and register a second same-Station test account. For the common dev/reset case, a profile can carry
`PT_TEST_ACTOR` and `PT_TEST_RECOVERY_PHRASE_<USERNAME>`; `make desktop`
auto-injects the actor over the gateway (login + recovery restore), and
`make account-provision` forces it after a data reset. See the
[Dev Test Accounts playbook](../../../../docs/knowledge/playbooks/dev-test-accounts.md#profile-驱动的恢复词注入自动)
for exit codes and marker semantics. The full
two-instance procedure — including the `/actor/sign-up` password rules, Station-trust
seeding, the single-session rotation rule, and the headless-vs-GUI boundary —
is in
[`references/two-desktop-same-station-test-accounts.md`](references/two-desktop-same-station-test-accounts.md).

## iOS Resources

Use the existing [resource owner contract](../../../../docs/architecture/engineering/local-dev/integration.md#9-resource-dependency-cutover).
Discover readable device names, model/runtime, shared Profiles, contents and
holders. Resolve the user's count, purpose or name internally; never ask them
to supply UUIDs. Create only an explicitly requested count and preparation ID.
Use `resource-inspect` and `make mobile RESOURCE='<name-or-purpose>'`.
Mobile is Station connect-only. Both Make/pnpm entries hold the same slot and
physical UUID. Conflicting content requires that operation's notice and
force/decline decision; lease conflicts cannot be forced.

Reclaim interrupted-run simulator orphans only through the owner's
`resource-sweep`. It defaults to a read-only dry run and deletes solely
`external` devices that carry the `Peers ` machine naming signature, have no
OS-held lease and are not booted; managed instances, user/Xcode devices,
booted devices and lease holders are reported as `protected` and never removed.
Review the dry run, then use `--selector <readable name>` or `--confirm true`.
Never run raw `simctl delete` as a substitute, and never treat device age as
deletion authority.

## Workflow

1. Confirm the exact canonical worktree, then inspect current authority:

   ```bash
   make env-status-all
   make profiles
   ```

2. Reuse a reviewed Profile. Create a local compose Profile only when local
   topology is actually needed:

   ```bash
   make profile <name>
   make profile-init PROFILE=<name> SLOT=<n>
   ```

3. Use `make profile <name>` for normal selection. Use explicit registration
   or update only when slot or capability control is needed:

   ```bash
   make env-register PROFILE=<name> SLOT=<n> \
     CAPABILITIES='<csv>' PURPOSE='<text>'
   make env-update PROFILE=<name> CAPABILITIES='<csv>'
   ```

4. Preflight the binding, current source, Profile, target, and capabilities:

   ```bash
   make env-check
   make config
   ```

5. Execute through canonical owners:

   ```bash
   make station
   make desktop
   make mobile
   make status
   ```

   Desktop verification uses the native Tauri app. Do not substitute a
   browser shell or invoke Station binaries directly.

6. For reset, call the canonical lease wrapper with the exact same
   `resource-id` and `reset-scope`. Hold one lease across pre-audit, mutation,
   nested Station readiness, and post-audit.

7. On contention, inspect live leases, PID/process-start identity, target, and
   current task facts. Reuse, serialize, or choose a non-conflicting slot or
   target when deterministic. Ask the user only when ownership or safe ordering
   cannot be established.

8. Unregister only as part of an explicitly authorized worktree removal, after
   the exact workspace owns no live lease. Never edit registry rows by hand.

## Source Sync Boundary

Remote exact-source verification requires a commit because uncommitted changes
are not deployable. A local checkpoint commit may therefore precede Journey or
Acceptance verification and does not imply delivery.

`direct` and `central` source modes force-update only:

```text
refs/peers-touch/deploy/<environment>/<branch>
```

inside a dedicated deployment transport repository. This is Profile-authorized
source transport, not publication of a collaboration branch, delivery, or
permission to push origin/GitHub. Push, PR, merge, release, and history rewrite
remain separately governed.

## Service Coordination & Troubleshooting

When encountering cross-service issues (Circuit reservation rejected, DHT
seeds not connecting, federation resolve failing, session kicked after Station
redeploy), consult:

- **`docs/architecture/platform/runtime/service-coordination.md`** — dependency
  DAG, credential contracts (Relay invite → node enrollment →
  reservation/route), bootstrap node requirements, and troubleshooting index.

Key diagnostics:

- `curl <station>/actor/federation/health` — check DHT readiness and seed status.
- Station logs: inspect Relay enrollment, reservation, and route-publication
  errors.
- "Circuit reservation rejected" → verify node enrollment generation, ACL
  admission, Relay public address, and the current Station route (§6 of the
  coordination doc).

## Verification

- `make env-check` and `make config` pass for the selected worktree.
- The selected Profile reports the expected derived reset policy.
- Remote definitions are tracked and clean, and deploy host matches Station
  URL identity.
- `/app-meta/version` reports the current checkpoint commit after deploy.
- Required leases remain held through the full operation and release on every
  terminal path.
- `node --test tooling/scripts/local-dev/machine-dev.test.mjs` passes after
  control-plane changes.

## Anti-Patterns

Never:

- infer Profile or slot from another worktree, branch, basename, legacy active
  symlink, or task record;
- ask again for operations already covered by Profile capabilities;
- translate missing reset audit metadata into a human authorization request;
- attempt mutation without the binding capability, lease, or exact scope;
- source an unvalidated worktree-local Profile;
- bypass Make, capability checks, exact target/scope, source fencing, or lease;
- treat an internal deployment ref update as collaboration push or delivery;
- ask the user to resolve a resource conflict before inspecting facts and
  trying deterministic reuse or serialization.
