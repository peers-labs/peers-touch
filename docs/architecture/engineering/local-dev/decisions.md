# Local Dev Control Plane - Architecture Decisions

> **Status**: active
> **Version**: v2.1
> **Created**: 2026-09-13 | **Updated**: 2026-11-15
> **Owner**: Platform Team
> **Module**: `tooling/scripts/local-dev/`

---

## Decision Index

| ID | Decision | Status |
|----|----------|--------|
| LDCP-D01 | Use `~/.peers-touch/dev/` as machine control-plane root | accepted |
| LDCP-D02 | Key worktree bindings by canonical `workspaceId` | accepted |
| LDCP-D03 | Separate environment definition from machine allocation | accepted |
| LDCP-D04 | Allocate local slots per workspace, not per profile | accepted |
| LDCP-D05 | Split Station connect, deploy, and reset capabilities | accepted |
| LDCP-D06 | Bootstrap with a non-authoritative observed snapshot | accepted |
| LDCP-D07 | Place Acceptance Evidence under the machine Dev root | accepted |
| LDCP-D08 | Registration is explicit and activity is runtime-derived | accepted |
| LDCP-D09 | Require human authorization for environment creation | superseded by LDCP-D21 |
| LDCP-D10 | Declare Agent control mode in each profile | superseded by LDCP-D15 |
| LDCP-D11 | Provide one read-only Development Control Plane dashboard | superseded by LDCP-D19 |
| LDCP-D12 | Run one machine-wide Peers Dev application | superseded by LDCP-D19 |
| LDCP-D13 | Project Plan progress separately from environment health | accepted |
| LDCP-D14 | Reserve immutable workspace Plan ownership under the machine Dev root | superseded by DWF-D38 |
| LDCP-D15 | Derive reset protection from the canonical Profile ID | superseded by LDCP-D21 |
| LDCP-D16 | Bootstrap minimum registration from explicit Profile selection | accepted |
| LDCP-D17 | Separate durable workspace binding from current Git HEAD | accepted |
| LDCP-D18 | Require committed resource-plan provenance for planner-owned leases | superseded by DWF-D46 |
| LDCP-D19 | Retire the Peers Dev browser service and keep Workflow Snapshot read-only | accepted |
| LDCP-D20 | Unregister environments only through coordinated Development close | superseded by DWF-D46 |
| LDCP-D21 | Let reviewed Profiles authorize development operations; terminal stable-suffix protection superseded by LDCP-D28 | accepted |
| LDCP-D22 | Use one Desktop install orchestrator with platform adapters | accepted |
| LDCP-D23 | Declare peer Profile resource dependencies under the existing Machine Dev owner | accepted |
| LDCP-D24 | Reuse iOS simulators within one machine-wide capacity budget | superseded by LDCP-D26 |
| LDCP-D25 | Recover and verify cleanup through the resource instance owner | accepted |
| LDCP-D26 | Let users assign resource IDs per Profile, expose sharing and confirm overwrites | accepted |
| LDCP-D27 | Discover readable resources for users and resolve IDs internally | accepted |
| LDCP-D28 | Capability and lease own reset authority for every Profile, including stable | accepted |

## LDCP-D01: Machine Control-Plane Root

**Status**: accepted
**Date**: 2026-09-13

### Context

The machine has no global development configuration owner. Existing worktrees
hold private `.local` directories despite documentation claiming a shared root.
`~/.peers-touch` already exists as the Peers Touch user-level data root.

### Decision

Create `~/.peers-touch/dev/` as the machine-global development control-plane
root.

### Rationale

It is user-scoped, outside every worktree, survives branch/worktree deletion,
and does not require choosing one repository clone as the machine owner.

### Alternatives Considered

- `~/Library/Application Support/PeersTouch/acceptance`: rejected because the
  Application Support namespace is reserved for formal product data.
- A primary worktree `.local`: rejected because deleting or switching that
  worktree would remove the machine authority.
- The `env` repository: rejected because environment topology is reviewable
  source, while worktree/process allocation is machine-local mutable state.

### Consequences

The root needs one platform resolver and explicit separation from product data.

## LDCP-D02: Canonical Workspace Identity

**Status**: accepted
**Date**: 2026-09-13

### Context

Worktree names and branches can change or collide, so machine allocation needs a stable identity derived from the actual root.

### Decision

Bind profile and slot by `workspaceId = sha256(realpath(root))[0:16]`.

### Rationale

Worktree basename and branch are mutable and non-unique. Canonical path identity
matches existing worktree and Acceptance isolation conventions.

### Alternatives Considered

- Key allocations by branch or basename: rejected because both are mutable and may be shared by multiple worktrees.

### Consequences

Moving a worktree creates a new machine identity and requires explicit
re-registration. The old record remains stale until cleaned.

## LDCP-D03: Definition And Allocation Separation

**Status**: accepted
**Date**: 2026-09-13

### Context

Shared environment topology and one machine's live allocation state have different owners, review boundaries, and lifecycles.

### Decision

The sibling `env` repository owns deployable topology definitions.
`~/.peers-touch/dev/` owns local worktree bindings, slot allocation, leases and
observed runtime state.

### Rationale

Environment definitions are shared and reviewable; machine allocations are
mutable and private to one developer machine.

### Alternatives Considered

- Store machine allocations in the environment repository: rejected because private mutable state would become shared source.

### Consequences

Commands must resolve both sources and reject dirty/untracked definitions for
deployment authority.

## LDCP-D04: Workspace-Owned Local Slot

**Status**: accepted
**Date**: 2026-09-13

### Context

Profiles currently carry `PT_DEV_SLOT`, and several distinct profiles reuse the
same slot. A remote Station profile and local client port allocation are
independent concerns.

### Decision

Allocate slot per workspace in the machine registry. Treat profile
`PT_DEV_SLOT` as legacy migration metadata only.

### Rationale

Two worktrees may connect to the same Station while requiring different local
Desktop/Mobile ports.

### Alternatives Considered

- Reuse the Profile-declared slot as authority: rejected because multiple worktrees and Profiles can collide on one local port range.

### Consequences

Port computation moves behind machine binding resolution. Existing profile
files must eventually stop declaring authoritative slots.

## LDCP-D05: Station Capability Classes

**Status**: accepted
**Date**: 2026-09-13

### Context

Station connection, source deployment, and destructive reset have different exclusivity and authorization requirements.

### Decision

Represent Station use as:

- shared `station.connect`;
- exclusive `station.deploy`;
- exclusive `station.reset`.

### Rationale

Connecting a client is not equivalent to replacing Station source or
destructively resetting fixtures. One generic profile lock cannot express the
risk boundary.

### Alternatives Considered

- Use one generic Station lock: rejected because read-only connections would be serialized with deployment and reset.

### Consequences

Deployment and reset commands require stronger leases and explicit owner
identity. Read-only client work may share a Station safely.

## LDCP-D06: Diagnostic Bootstrap

**Status**: accepted
**Date**: 2026-09-13

### Context

The current machine state must be inventoried before architecture implementation
or migration.

### Decision

Create `~/.peers-touch/dev/registry.json` with
`authority: observed-snapshot`. Existing runtime scripts do not read it.

### Rationale

This gives one visible ledger immediately without changing active profile,
process, deploy, or reset behavior before architecture review.

### Alternatives Considered

- Promote the first inventory directly to authority: rejected because observed state may be incomplete or stale.

### Consequences

The snapshot can become stale and must not authorize runtime actions. Promotion
to authority requires a reviewed implementation and atomic migration.

## LDCP-D07: Acceptance Evidence Belongs To Dev Control

**Status**: accepted
**Date**: 2026-09-13

### Context

D-11 correctly moved runtime evidence outside the repository, but selected
`~/Library/Application Support/PeersTouch/acceptance` on macOS. That separates
evidence from source while still placing development artifacts inside the
formal product namespace.

### Decision

The local developer default becomes:

```text
~/.peers-touch/dev/acceptance
```

The old Application Support path is a legacy migration source only.

### Rationale

Acceptance evidence is generated by development, CI, and validation workflows.
It belongs beside machine-level development registry and leases, while retaining
its own immutable child namespace and lifecycle.

### Alternatives Considered

- Keep the Application Support path: rejected because it pollutes product data
  ownership and makes product cleanup/accounting ambiguous.
- Use `~/.peers-touch/acceptance`: rejected because it does not identify the
  data as part of the development control plane.
- Create a separate `~/.peers-touch-acceptance`: rejected because it creates a
  second machine-level development root.
- Symlink the old product path to the new root: rejected because path
  ownership, cleanup, and resolver behavior remain split.

### Consequences

- The Evidence Store resolver default and platform tests must change.
- Existing evidence must be moved and verified before the old root is removed.
- `PT_ACCEPTANCE_ARTIFACT_ROOT` remains available for CI and isolated tests.
- Machine-global leases remain independent of artifact-root override.
- No dual-read, dual-write, fallback, or compatibility symlink is permitted.
- Every current Git worktree must prove the canonical resolver contract before
  cutover or be removed from the Git worktree registry.
- The migration state, legacy-root registry fields, and active migration
  instructions are deleted after closure; `legacy-removed` is not a permanent
  runtime state.
- Only a closed ADR and an inert completion receipt retain historical context.

## LDCP-D08: Explicit Registration And Derived Activity

**Status**: accepted
**Date**: 2026-09-13

### Context

`git worktree list` exposes every retained worktree, including abandoned,
detached, experimental, and inactive paths. Existing profile pointers may also
be stale. Treating either source as registration or activity overstates actual
environment use.

### Decision

Only an explicit Owner-approved registration enrolls a worktree in the machine
control plane. Activity is derived from a matching live process/listener or
lease identity.

### Rationale

Discovery answers what exists. Registration answers what is managed. Activity
answers what currently consumes resources. They are different facts and must
not share one status field.

### Alternatives Considered

- Register every Git worktree: rejected because retained worktrees are not
  evidence of current ownership or intended environment use.
- Treat an active profile pointer as active use: rejected because pointers
  survive after processes and tasks stop.
- Use repository `active_work`: rejected because project delivery status is
  not machine runtime allocation evidence.
- Use filesystem mtime or recent commit date: rejected because both are
  indirect and nondeterministic.

### Consequences

- The initial cohort must be supplied by the Owner.
- Unregistered observations cannot acquire managed slots or Station mutation
  capabilities.
- A registered worktree with no live resource is reported as `idle`.
- Migration audits may inspect every Git worktree without registering it.

## LDCP-D09: Human-Authorized Environment Creation

**Status**: superseded by LDCP-D21
**Date**: 2026-09-13

### Context

Agent workflows could previously interpret a missing profile as permission to
run `make profile-init`, create an `env/peers-touch/<name>/` definition, or
retain a local-only `.local` fallback. That silently created topology and
destructive-operation authority outside developer review.

### Decision

An AI agent may inspect or select an existing approved environment, but may not
create, copy, derive, or register a profile or deploy environment without
explicit human developer approval for the exact environment name and target.
Missing topology fails closed and is reported as a blocker.

For machine-local compose profiles, approval is represented by a short-lived
machine grant bound to the exact `workspaceId + profile + mode + slot` tuple.
`profile-init` consumes it once and stores a receipt bound to the generated
profile digest. The grant command is human-only; an Agent may not mint approval.

### Rationale

An environment definition controls hosts, ports, databases, compose projects,
deployment, restart, and reset behavior. Creating one is an infrastructure
ownership decision, not an implementation convenience.

### Alternatives Considered

- Let agents create distinctly named environments: rejected because a unique
  name does not prove host ownership or operational approval.
- Allow local-only profiles: rejected because they bypass the reviewable env
  repository and create hidden machine state.
- Infer approval from an Acceptance plan or available host: rejected because
  neither grants topology mutation authority.

### Consequences

- `make profile-authorize` is human-only and requires interactive exact-tuple
  confirmation.
- `make profile-init` fails without a matching unexpired grant and never
  overwrites an existing profile.
- Untracked env-repository definitions and unauthorized local definitions
  cannot authorize selection, deployment, restart, or reset.
- Agent workflows stop and report the missing environment instead of creating
  one.

## LDCP-D10: Profile-Declared Agent Control

**Status**: superseded by LDCP-D15
**Date**: 2026-09-17

### Context

This decision introduced a second profile policy field to distinguish levels of
Agent operation.

### Decision

Superseded. No runtime reader or environment definition may consume the former
control metadata. LDCP-D15 is the sole reset-policy contract.

### Rationale

The extra field duplicated intent already encoded in canonical Profile identity
and produced contradictory policy, repeated permission prompts, and stalled
execution.

### Alternatives Considered

- Retain the field as a compatibility alias: rejected because it preserves two
  policy sources.
- Migrate old values into registry state: rejected because it moves the
  contradiction instead of removing it.

### Consequences

- All definitions and readers remove the old metadata in one hard cut.
- Historical values have no fallback or compatibility meaning.

## LDCP-D11: Read-Only Development Control Plane Dashboard

**Status**: accepted
**Date**: 2026-09-17

### Context

Environment topology, machine registrations, development declarations and
leases are separately queryable. There is no single view showing which
requirements and Journeys each worktree is executing together with the
profiles, slots, Stations, Relays, databases, fixtures and leases they use.

### Decision

Add a lightweight application under `apps/dev/`. Its server joins redacted
profile definitions with registry, declaration and live lease projections and
serves the Peers Dev UI locally.

The primary projection is worktree-centric: one row groups a workspace's active
requirements and Journeys with its declared and held runtime resources. Profile
occupancy remains a secondary capacity view. Unregistered declaration owners
remain visible by `workspaceId` and branch instead of being silently dropped.

The dashboard is read-only and has no mutation controls.

### Rationale

Operators and Agents need one current development picture without making the
env repository or UI a second workflow or allocation authority.

### Alternatives Considered

- Store occupancy in the env repository: rejected because occupancy is
  machine-local mutable state.
- Build a separate worktree/project board: rejected because it would split
  delivery intent and runtime-resource truth into two operator surfaces.
- Build a full management application: rejected as unnecessary for the current
  operational need.
- Show only `registry.json`: rejected because it omits work intent, live leases
  and profile trust/policy.

### Consequences

- The dashboard can disappear without affecting runtime authority.
- Status generation must redact secrets by selecting fields, not by returning
  raw profile contents.
- Runtime claims may identify Relay and database intent for visibility, but
  adding those claim kinds does not create lease or mutation authority.
- Any future write action requires a separate accepted control-plane decision.

## LDCP-D12: One Machine-Wide Peers Dev Application

**Status**: accepted
**Date**: 2026-09-17

### Context

Every worktree contains the same launch command. Without a machine-wide
exclusivity contract, concurrent starts can create duplicate servers, bind
different ports, or silently replace the source instance that other worktrees
are observing.

### Decision

Peers Dev has one fixed endpoint: `http://127.0.0.1:4177`. The operating
system's exclusive TCP listener is the live ownership authority.

`make dev-ui` follows one idempotent ensure protocol:

1. Probe `GET /api/server`.
2. If a compatible Peers Dev server responds, report its source identity and
   exit successfully without starting another process.
3. If no listener exists, bind `127.0.0.1:4177`.
4. If a concurrent start wins the bind race, re-probe and accept only a
   compatible Peers Dev identity.
5. If any unrelated or incompatible listener owns the port, fail with
   `DEV_SERVER_PORT_CONFLICT`.

The server projects `workspaceId`, branch, source HEAD, and whether the serving
worktree is dirty, but never its canonical filesystem root or changed paths.
There is no host or port override in the public launcher.

### Rationale

TCP bind exclusivity is kernel-enforced, atomic and tied to the real process
lifetime. It cannot become stale like PID or lock metadata. The identity probe
makes repeat launches idempotent while rejecting unrelated listeners.

### Alternatives Considered

- PID or lock file: rejected because stale metadata cannot prove a live owner.
- One port per worktree: rejected because it creates multiple competing
  management surfaces.
- Kill and replace the existing process: rejected because a worktree must not
  steal machine-global ownership implicitly.
- Dynamic fallback ports: rejected because they violate the single-entry-point
  contract.

### Consequences

- The first compatible process owns the server until it exits.
- Other worktrees reuse that process and can see which source identity owns it.
- Switching the serving source requires an explicit stop followed by a start.
- `apps/dev/` is the only app implementation; the env-repository UI and
  tooling-local server are deleted in the same cutover.

## LDCP-D13: Plan-Aware Work And Independent Environment Health

**Status**: accepted
**Date**: 2026-09-17

### Context

Peers Dev currently filters the ledger to live declarations, shows no Plan
progress, and derives one worktree state from registration, profile, slot,
declaration, and lease conditions. An expired heartbeat can make in-progress
work disappear, while an unreviewed profile can label valid source execution as
blocked.

### Decision

Peers Dev projects two independent dimensions:

- `workState`: declaration lifecycle plus resolved Plan/Task lifecycle;
- `environmentHealth`: registration, profile, slot, lease, and source-identity
  diagnostics.

Active declarations are primary. The newest stale declaration for a work item
remains visible as historical operational state but never authorizes mutation
or possession. Tracked declarations resolve their repository-relative
`planPath` under the registered canonical root and use the canonical Plan
Package parser. Missing, legacy, invalid, mismatched, or inaccessible plans are
typed progress states.

The public snapshot selects safe fields and never returns a canonical root or
absolute Plan path.

### Rationale

Task progress and environment readiness answer different questions. Collapsing
them loses causal information: dirty topology can block deployment without
making source work fail, and an expired declaration can be an observability
problem without erasing the task.

### Alternatives Considered

- Keep one aggregate `blocked` state: rejected because it misclassifies task
  execution and hides the actionable environment cause.
- Hide stale declarations: rejected because heartbeat failure then removes
  active work from the operator surface.
- Parse legacy Markdown heuristically: rejected because it creates a second
  plan model and unreviewable percentages.

### Consequences

- The dashboard displays task progress and environment warnings together but
  does not merge their semantics.
- Stale work is visible and clearly non-live.
- Legacy or unsynchronized worktrees remain visible with typed unavailable
  progress until they adopt the declaration and Plan Package contracts.

## LDCP-D14: Reserve Immutable Workspace Plan Ownership Under The Machine Dev Root

**Status**: superseded by DWF-D38
**Date**: 2026-09-18

### Context

Profile/slot registration and Development declarations are mutable for valid
operational reasons, while Plan ownership must not change when another
worktree's commits are synchronized into the same repository or PR branch.

### Decision

Development Workflow owns one immutable
`workspaces/<workspaceId>/workflow/plan-binding.json` record under the machine
Dev root. Local Dev supplies the workspace-scoped namespace but does not infer,
replace, or mutate the Plan binding. Profile, slot, capability, and branch
updates leave it unchanged.

### Rationale

The machine Dev root is the only workspace-keyed state namespace shared across
all synchronized source versions. Keeping Plan ownership separate from the
mutable environment registry preserves both concerns' lifecycle.

### Alternatives Considered

- Add Plan fields to the environment registration: rejected because allocation
  and branch updates are mutable and must not gain Plan-rebind semantics.
- Store the binding in the repository: rejected because synchronized files are
  shared content, not machine workspace identity.

### Consequences

- Removing a worktree's machine state is the only way to retire its Plan
  binding; no normal command rebinding path exists.
- Local Dev status may project the binding but cannot use it as environment or
  runtime authority.

**Supersession**: DWF-D38 replaces the permanent workspace binding with Project
Ledger PlanMount. The machine Dev root remains the storage boundary, but normal
completion releases the mount without removing the reusable environment
registration.

## LDCP-D15: Canonical Profile-ID Reset Protection

**Status**: superseded by LDCP-D21
**Date**: 2026-09-21

### Context

The superseded profile control field created a second policy source and blocked
reset on existing development Profiles even when the operator's naming rule was
already clear: only Profiles whose canonical ID contains `stable` are protected.
The resulting capability failure was incorrectly surfaced as a request for
human authorization and interrupted autonomous Plan execution.

### Decision

The canonical Profile ID is the sole reset-policy input. After the environment
directory name and `PT_DEV_PROFILE` value match exactly, the control plane
applies an ASCII case-insensitive substring test:

```text
lowercase(profileId) contains "stable"
  -> stable-protected
otherwise
  -> agent-resettable
```

A `stable-protected` Profile rejects `station.reset` with
`PROFILE_RESET_PROTECTED`. An `agent-resettable` Profile allows the Agent to
choose and bind `station.reset` without human involvement.

Reset execution still requires all independent runtime guards:

- `station.reset` in the current workspace binding;
- the same scope at the command boundary;
- matching tracked-clean remote topology and source identity;
- one OS-held reset lease.

Missing capability returns `WORKSPACE_CAPABILITY_MISSING`; a scope mismatch
returns `RESET_SCOPE_MISMATCH`. Neither is an authorization request.

### Rationale

One visible naming convention gives operators an immediate safety signal and
eliminates policy drift between environment metadata, skills, dashboards, and
runtime code. Independent intent and lease guards continue to bound every
actual mutation.

### Alternatives Considered

- Keep both the name rule and a field: rejected as split-brain policy.
- Infer from Station mode or deploy environment: rejected because those fields
  describe topology, not reset protection.
- Make all Profiles resettable: rejected because stable daily-use environments
  need a durable, visible protection boundary.

### Consequences

- Renaming a Profile across the `stable` boundary is a reviewed topology
  change.
- Existing non-stable Profiles can progress through reset without an approval
  loop.
- Existing stable Profiles remain usable for non-reset operations under their
  normal capability and declaration guards.

## LDCP-D16: Explicit Profile Selection Bootstraps Minimum Registration

**Status**: accepted
**Date**: 2026-09-28

### Context

`make profile <name>` is the canonical selection action, but previously
delegated to the update-only registry operation. A newly cloned or newly created worktree
therefore failed with `WORKSPACE_UNREGISTERED` and required callers to discover
the separate registration command, slot, capabilities, purpose, and owner
fields before they could select an existing reviewed Profile.

Remote `make station` also invoked deployment before checking whether the
configured Station was already healthy, contradicting its documented
idempotent ensure behavior. Any nested deployment failure was then rewritten as
`DEVCTL_START_TIMEOUT`, even when the actual cause was a missing capability,
dirty remote source, or missing runtime environment file.

### Decision

`make profile <name>` is the explicit registration boundary for normal Profile
selection:

- an unregistered worktree atomically receives the lowest available local slot;
- a reviewed non-stable remote Profile receives only `station.connect` and
  `station.deploy`;
- a stable remote Profile receives only `station.connect`;
- a local or compose Profile receives only `station.connect`;
- `station.reset` is never granted implicitly;
- an existing registration keeps its slot, owner, and purpose while switching
  Profile and retaining only capabilities valid for the selected Profile.

`make env-register` remains the advanced command for callers that need an
explicit slot, purpose, or capability set. Discovery, observation, branch
names, and legacy profile pointers still cannot register a worktree.

Remote `make station` probes health and `/app-meta/version` before deployment.
It returns as reused without acquiring a deploy lease only when the endpoint is
healthy and its live build commit matches the current local Git HEAD. A stale,
missing, or malformed build identity enters the normal exact-source deployment
path, whose result is verified again after health recovery. Typed downstream
failures are preserved; only a real elapsed timeout is reported as
`DEVCTL_START_TIMEOUT`.

When deployment is required, `make station` acquires only the exact bound
`station.deploy` lease. Registry capability, deploy-target matching, prepared
source identity, post-lock revalidation, and OS lease exclusion remain
mandatory. Task declarations, PlanMount, resource-plan receipts, OWNER
bindings, and Hook receipts are not runtime admission inputs.

`make desktop` is the complete Native Desktop developer entrypoint. It resolves
runtime values from the selected Profile, prepares missing workspace packages
from the committed `pnpm-lock.yaml` with frozen-lockfile semantics, and runs the
source-aware Station ready closure before starting Tauri. Desktop Web mode has
been retired; profile definitions do not duplicate source package graphs, and
source manifests and lockfiles remain their owner.

### Rationale

Explicit Profile selection is sufficient user intent for minimum safe registration, while destructive authority remains separately granted.

### Alternatives Considered

- Require every user to run the low-level registration command first: rejected because it exposes control-plane internals for the common path.

### Consequences

- A fresh worktree can select an existing reviewed Profile with one command.
- Automatic slot allocation remains registry-locked and cannot duplicate a
  live allocation.
- Profile selection cannot create topology or grant destructive reset.
- Repeated `make station` is an idempotent health and source-identity
  confirmation.
- An operator can ready the selected Station with one command without learning
  internal Development declaration commands.
- An operator can start Desktop from a fresh checkout without a separate
  dependency-install or Station-preparation command.
- Operators receive the real failure code and remediation boundary instead of
  a misleading timeout.

## LDCP-D17: Stable Workspace Binding And Live Source Identity

**Status**: accepted
**Date**: 2026-09-28

### Context

The machine registry persisted Git HEAD inside a durable workspace
registration. A normal commit, merge, rebase, or pull then made every command
that resolved the binding fail with `WORKTREE_IDENTITY_MISMATCH`. A later
runtime-only reconciliation made selected start commands work, but left
`config`, `env-check`, status, and other consumers on a contradictory model.

### Decision

The registry remains schema v1 and removes `head` from the authoritative
registration. This is a development-stage contract correction, not a versioned
migration. The stable binding contains canonical root, derived `workspaceId`,
registered branch, Profile, slot, capabilities, and Owner metadata.

Every operation captures current Git branch and HEAD directly from the
worktree. Root, workspace ID, and registered branch remain fail-closed binding
checks. Runtime acquisition snapshots branch and HEAD before lock acquisition
and revalidates them after the OS lock is held; deployment `build_commit`
remains the exact-source runtime readback.

Runtime accepts only the corrected schema-v1 shape and does not migrate or
silently normalize incompatible registrations. Machine-local files produced by
the superseded development code must be explicitly rewritten before using the
corrected runtime.

### Rationale

Stable workspace identity and advancing source identity change independently and therefore require separate owners.

### Alternatives Considered

- Refresh registry HEAD before selected runtime commands: rejected because it
  leaves other binding consumers stale and keeps two owners for current source.
- Bump the schema version and add a compatibility reader: rejected because this
  development-stage correction has no supported mixed-version deployment and a
  second schema would add lifecycle machinery without a product requirement.
- Ignore a mismatched stored HEAD: rejected because dead authority would remain
  persisted and invite future readers.
- Remove the branch guard too: rejected because changing a worktree's intended
  branch remains an explicit binding update, unlike advancing that branch.

### Consequences

- Same-branch Git updates require no machine-registry write and immediately work
  across config, check, status, Station, Desktop, and Mobile entrypoints.
- Runtime acquisition fails when the prepared branch or HEAD no longer equals
  the current worktree identity.
- Root or branch drift still returns `WORKTREE_IDENTITY_MISMATCH`.
- `env-update` changes explicit binding fields; it no longer refreshes source
  commit identity.

## LDCP-D18: Require Committed Resource-Plan Provenance For Planner-Owned Leases

**Status**: superseded by DWF-D46
**Date**: 2026-09-30

This decision is retained as historical context only. Runtime admission no
longer reads Development declarations or PlanResourcePlan receipts.

### Context

DWF-D32 can atomically add concrete runtime claims to a Development
declaration, but declaration publication and the machine-local resource-plan
receipt are separate durable writes. A process interruption after declaration
publication must not let a `RESERVING` plan authorize a physical lease.

### Decision

`machine-dev-registry.mjs` remains the physical Local Dev admission owner. When
a requested claim was introduced by a `PlanResourcePlan`, lease admission also
requires that plan to be `COMMITTED`, current for the workspace source, and
matched by allocation digest and fencing token.

The resource-plan receipt records `baseRuntimeClaims` separately from
`plannedRuntimeClaims`. A claim that existed before planning keeps declaration
authority and is never silently adopted or removed by the planner.

### Rationale

This closes the cross-file interruption window without creating a second lease
manager. The existing machine declaration remains intent, the resource plan
provides planning provenance, and the OS-held lease remains physical
possession.

### Alternatives Considered

- Roll back declaration claims after a receipt-write failure: rejected because
  rollback can fail or race after the original atomic update.
- Treat every matching claim as planner-owned: rejected because replanning
  would steal and later remove explicit pre-existing intent.
- Move physical leases into Dev Workflow: rejected because it duplicates Local
  Dev and Acceptance Suite Runtime ownership.

### Consequences

- `RESERVING` plans are visible and retryable but non-authorizing.
- Runtime admission reads the plan receipt only when the selected declaration
  claim is planner-owned.
- Existing explicit `make station` owner actions and non-planned declarations
  retain their current behavior.

## LDCP-D19: Retire The Peers Dev Browser Service And Keep Workflow Snapshot Read-Only

**Status**: accepted
**Date**: 2026-10-04
**Supersedes**: LDCP-D11, LDCP-D12

### Context

The Peers Dev dashboard introduced a machine-wide HTTP server, fixed port 4177,
browser assets, source-freshness logic, a dedicated profile, a provisioner, and
three formal Gates for a read-only workflow projection. This created a strong
global runtime conflict and made workflow proof depend on browser automation,
even though the same authoritative state is already available from repository
CLI and library projections.

### Decision

- Delete the Peers Dev web application, HTTP server, fixed 4177 endpoint,
  `make dev-ui`, `dev-ui-local` profile, provisioner, environments, Gates, and
  registry entries.
- Keep Workflow Snapshot as a read-only repository CLI/API projection over the
  existing Plan, mount, declaration, Session, active-work, and evidence owners.
- Workflow Snapshot never starts a service, opens a browser, reserves a port,
  or becomes a mutable control-plane owner.
- Machine inspection remains on-demand. Consumers that need a current view
  invoke the CLI or library directly and receive one bounded snapshot.
- No compatibility server, redirect, command alias, or port probe remains.

### Rationale

A read-only projection does not justify a machine-wide resident product or
exclusive port. Removing that layer eliminates a strong conflict resource and
keeps authority with the underlying workflow stores.

### Alternatives Considered

- Keep the dashboard but move it to a dynamic port: rejected because browser
  runtime and source-freshness lifecycle still remain.
- Keep 4177 as an optional convenience: rejected because optional registered
  products and Gates continue to impose maintenance and proof obligations.
- Embed the dashboard in Desktop: rejected because workflow inspection is an
  operator projection, not an end-user Desktop feature.

### Consequences

- Port 4177 is no longer a declared resource in Peers Touch.
- `apps/dev` contains no browser UI or server owner after the hard cut.
- Workflow status remains scriptable and host-neutral through Workflow
  Snapshot.

## LDCP-D20: Unregister Environments Only Through Coordinated Development Close

**Status**: superseded by DWF-D46
**Date**: 2026-10-05

This decision is retained as historical context only. Unregister now checks
the exact registration owner and actual live OS leases; optional task,
active-work, PlanMount, and close records do not occupy a workspace binding.

### Context

Environment registration, Development declaration, active-work, PlanMount, and
OS-held leases have different owners. Removing a worktree or registry row while
one remains live leaves machine state orphaned or makes later owner cleanup
impossible.

### Decision

- Normal task completion retains the environment registration for reuse.
- Explicit worktree removal selects `environmentPolicy=unregister` on
  `dev-close`.
- Unregister requires the exact registration owner and rejects any live
  declaration, active-work, PlanMount, or lease.
- A deleted-worktree recovery path may use exact `workspaceId`, but only after
  the Development close coordinator has released every workflow owner.
- Discovery, branch, basename, stale profile pointer, and direct registry-file
  editing cannot unregister a workspace.

### Rationale

Registration is durable machine allocation, not task state. Keeping it after
normal work avoids needless profile/slot churn, while coordinated unregister
prevents worktree deletion from bypassing live lifecycle owners.

### Alternatives Considered

- Unregister after every task: rejected because registration and slot
  allocation are reusable machine state, not work-item state.
- Let worktree deletion implicitly remove registration: rejected because it
  bypasses live declaration, PlanMount, active-work, and lease checks.
- Permit direct registry-file cleanup: rejected because it has no exact owner,
  lifecycle fence, or readback proof.

### Consequences

- `make env-unregister [WORKSPACE_ID=<id>]` is a terminal cleanup primitive.
- Worktree removal remains an explicit Owner operation.
- Tests must prove PlanMount blocks unregister and exact identity recovery works
  after the source root is gone.

## LDCP-D21: Reviewed Profiles Authorize Development Operations

**Status**: accepted (the terminal `stable`-suffix protection in this
decision is superseded by LDCP-D28; the reviewed-Profile capability authority
remains in force)
**Date**: 2026-10-15

### Context

The internal development environment is intentionally disposable. Requiring a
separate human receipt for local Profile creation, then another prompt for
deploy or reset, duplicated authority already present in the reviewed Profile
and interrupted exact-source verification.

The old reset matcher also protected any ID containing `stable`, although the
operator convention is a terminal `stable` suffix.

### Decision

- A reviewed Profile and its workspace binding capabilities authorize
  selection, registration, runtime provisioning, deploy, restart, and reset.
- A worktree-local Profile may be created directly with `make profile-init`.
  The environment-creation authorization receipt and `profile-authorize`
  command are removed.
- Profile IDs ending in `stable`, case-insensitively, are
  `stable-protected`; every other Profile is `agent-resettable`.
- Canonical first selection grants a stable Profile only `station.connect`.
  Stable deploy/restart requires a user-directed explicit `station.deploy`
  binding; stable reset remains forbidden.
- A non-stable operation still requires exact target or reset scope, current
  source identity, clean topology where remote deployment is involved, and the
  matching OS-held lease.
- Remote Profile definitions remain tracked source in the sibling environment
  repository. Runtime code may not invent a host, credential, or dirty
  topology definition.
- Source synchronization may force-update a namespaced ref in an internal
  deployment transport repository. That ref is not a collaboration branch,
  delivery push, or authorization to publish to origin/GitHub.
- Explicit operation `targetProfile` uses the same reviewed definition and
  workspace capability without changing the active binding or slot. It is
  frozen into post-lock validation and inherited command projection. Stable
  deployment requires an explicit binding to that stable Profile.
- Acceptance equips a Station through the canonical Local Dev readiness owner
  before retaining the remote source lease, then re-attests under that lease.
  It must not invent a deployment adapter, switch the active Profile, or hold
  the source lease while nested source-sync tries to acquire it again.

### Rationale

The Profile is the reviewed capability boundary. Removing duplicate chat and
receipt authorization keeps routine development autonomous without weakening
target identity, stable protection, source fencing, or resource exclusion.

### Alternatives Considered

- Keep the human receipt for local Profile creation: rejected because it
  duplicates worktree scope and blocks disposable development setup.
- Treat every Profile as mutable: rejected because stable environments need a
  visible protection boundary.
- Remove capabilities or leases: rejected because they still own operation
  scope and real resource exclusion.
- Switch active Profiles to equip multiple Station roles: rejected because
  selection mutates durable workspace state and conflicts with live leases.
- Add a Provisioner-specific deploy path: rejected because deployment,
  readiness and source synchronization already have canonical owners.

### Consequences

- Non-stable development environments can be prepared and reset as part of an
  ordinary verification loop.
- A non-terminal `stable` token no longer protects a Profile.
- Stable reset remains rejected before lease acquisition; stable deployment is
  absent from default selection and exists only through an explicit binding.
- Push, PR, merge, release, history rewrite, and worktree lifecycle remain
  separately governed operations. Internal deployment transport ref updates
  are part of Profile-authorized source synchronization, not collaboration
  publication.

## LDCP-D22: One Desktop Install Orchestrator With Platform Adapters

**Status**: accepted
**Date**: 2026-10-20

### Context

`make desktop-install` embedded macOS bundle resolution, codesign and atomic
replacement directly in its orchestration. Linux therefore failed as an
unsupported mode even though Tauri already defines an AppImage build target.
Copying that orchestration into a Linux branch would create two dependency,
source-identity, applet, build and rollback owners.

### Decision

- `installDesktop` is the sole orchestrator for dependency preparation,
  generated sources, applet preparation, frozen source identity, Tauri build,
  source recheck, platform installation and result projection.
- A closed platform registry selects `darwin` or `linux`.
- The macOS adapter owns only `.app` bundle selection, ad-hoc codesign,
  signature verification and atomic application-directory replacement.
- The Linux adapter owns only AppImage selection, user-scoped XDG paths,
  launcher, icon, desktop entry, source receipt, protocol registration and
  transactional file replacement.
- Linux replacement stages and fsyncs every target in its destination
  directory before rename. Verification failure restores all previous files
  and the previous `peers-touch-dev` association.
- A running old AppImage process continues from its old inode; no process kill
  or in-place overwrite is part of install.
- Missing Linux build prerequisites fail before build with exact
  `pkg-config` module evidence and package hints. devctl never invokes a system
  package manager, asks for root or falls back to an unbundled binary.
- Windows remains a Native development runtime only; no persistent installer
  is implied.

### Rationale

The invariant is lifecycle ownership, not common syntax. One orchestrator
prevents dependency, source and build drift, while thin adapters preserve the
platform-specific artifact and registration contracts.

### Alternatives Considered

- Add a Linux branch inside the macOS installer: rejected because the
  orchestration remains platform-owned and accumulates split lifecycle logic.
- Maintain separate macOS and Linux commands: rejected because preparation,
  source fencing and result semantics would drift.
- Install missing Linux packages automatically: rejected because package
  mutation requires host ownership and root outside this command.
- Reuse the release binary without AppImage packaging: rejected because it
  bypasses runtime resources, desktop integration and package identity.

### Consequences

- `make desktop-install` is supported on macOS and Linux and fail-closed on
  other platforms.
- The Linux default is rootless and XDG-compliant.
- Adapter unit tests prove path, dependency, inode and rollback semantics;
  `desktop-linux-install-native-e2e` owns installed-process and deep-link
  product evidence.

## LDCP-D23: Peer Profile Resource Dependencies

**Status**: accepted
**Date**: 2026-11-14

### Context

LDCP-D03 separates shared environment definitions from machine allocation.
Station has reviewed targets and capabilities; Mobile launchers and
Provisioners prepare simulator devices independently of that machine owner.

### Decision

Station and Simulator are peer Profile resource requirements. Extend the
existing Machine Dev control plane with requirements, physical instances and
operation contracts; platform adapters execute provider operations.
Shared Profile source owns logical needs; UUID/PID/path, possession, assignments
and retention stay under the machine Dev root. Current source is captured and
revalidated per operation, not made the permanent physical device identity.
Connect-only Mobile requests never trigger Station deploy or reset.

### Rationale

Peer dependency declaration closes resource ownership without changing
Station authority, Fixture data ownership or the existing definition/allocation split.

### Alternatives Considered

- Skill-only simulator advice: cannot fence concurrency or reconcile crashes.
- Shared Profiles with fixed machine UUIDs: violates LDCP-D03 and portability.
- Counts as resource identity: cannot distinguish shared IDs from unrelated devices.
- A separate simulator control plane: creates competing allocation and status owners.

### Consequences

Provider adapters and durable preparation/recovery need implementation.
Generic resource operations cannot flatten remote deployment, user data and
disposable simulator cleanup into one destructive operation. Runtime support
remains unproven until native/provider evidence.

## LDCP-D24: One Machine-Wide Simulator Budget

**Status**: superseded by LDCP-D26
**Date**: 2026-11-14

This quantity-oriented proposal was replaced by the user's explicit
2026-11-15 ID-assignment and visible-sharing model. The following body is
historical and does not define current defaults, roles or allocation limits.

### Context

An isolated device per run avoids some data collisions but allows physical
resource growth. Per-runtime or per-Profile limits do not bound machine usage.

### Decision

Default managed iOS simulator capacity is at most two per machine. Ordinary
requests allocate/reuse main; peer is requested only for a two-client scenario.
Compatibility and safe data scope both gate reuse. All runtime/device-type,
workspace, Profile and run partitions share this single total.
Reservations and owned instances occupy capacity until verified removal.
Exhaustion fails with holder/purpose/recovery information, never a hidden third device.
Capacity expansion requires an explicit machine policy decision.

### Rationale

Capacity follows physical cost and real ownership, while logical compatibility
remains a matching constraint.

### Alternatives Considered

- Eager main/peer per environment: wastes the second device and multiplies usage.
- Grow on incompatibility or contention: hides the actual resource conflict.
- Clear user data to force reuse: violates data and retention ownership.

### Consequences

A retained user device can block a two-client run. Waiting is an intentional
cost; simultaneous retained/manual and multi-client demands require a reviewed
budget, not implicit expansion. External and unknown devices are not silently
adopted or deleted. Android capacity/cleanup is outside initial proof.

## LDCP-D25: Instance-Owned Recovery And Verified Cleanup

**Status**: accepted
**Date**: 2026-11-14
**Updated**: 2026-11-15 — aligned with user-directed ID sharing in LDCP-D26

### Context

Memory cleanup callbacks and lease expiry cannot prove provider deletion or
recover creation interrupted before UUID writeback.

### Decision

The existing resource owner persists preparation intent/nonce before create,
holds physical locks during mutations, and reconciles OS/provider evidence on
retry, failure, cancellation and abnormal exit. Prefix matching alone never
proves ownership. Ambiguous creation stays ownership-unknown.
Creation retries serialize only on the persisted preparation's resource ID
until a UUID exists. Provider calls and native artifact checks run outside
global registry transactions; the original owner revalidates instance,
operation and source before publication. Running operations freeze changes
to their Profile references. Independent UUIDs and Station resolution must
not wait for another device's provider work.
Releasing an operation preserves user assignments and shared contents.
Detach does not delete another Profile's reference or physical device.
Explicitly requested provider deletion is complete only after scoped device/
directory absence is verified. Conflicting replacement follows LDCP-D26's
specific user notice and force decision; unknown ownership must first be resolved.
Cleanup failures preserve identity and failure reason. Lease release and
instance availability/removal are separate state machines and results.

### Rationale

Durable instance identity and independent observation close crash recovery
without pretending that supervision or metadata guarantees device cleanup.

### Alternatives Considered

- Treat lease timeout as deletion: leaves live devices or destroys retained data.
- Delete registry records first: loses retry and ownership evidence on failure.
- Sweep devices by name: cannot distinguish owned, external or manually retained resources.

### Consequences

Recovery requires persistent intentions and failure records; cleanup must be
idempotent and bounded. Historical adoption/cleanup needs its own explicit
classification and authorization. This decision grants none.

## LDCP-D26: User-Directed Resource IDs And Explicit Overwrite

**Status**: accepted
**Date**: 2026-11-15
**Source**: user's explicit correction in the current conversation
**Supersedes**: LDCP-D24

### Context

The user specified: “由用户指定需要给每个profile分配几台，profile内自由安排。
按id来区分，不是按数量，因为可能多profile共用，彼此知道在共用即可，
覆盖时显式通知用户是否强制覆盖。”

### Decision

- Users choose each Profile's allocation through count/purpose or readable
  device selection; Agent/control plane resolves the resulting internal ID set.
  Profile-local purposes and labels remain freely arranged.
- There is no default machine simulator cap, mandatory client role, or
  count-based resource identity. A requested count is allocation input;
  the authoritative assignment is its explicit ID set.
- Multiple Profiles may reference the same ID. One machine-owned instance
  resolves that ID; every Profile sees other references, current contents,
  source/last writer and observed active holders.
- Merely sharing/inspecting an ID needs no overwrite decision. Replacing
  conflicting installed content, provider binding, data or active session
  requires a readable device notice bound to the exact ID, affected Profiles, before/after contents,
  data scope and interruption effects, then the user's explicit force decision.
- Decline/cancel/no response preserves existing contents and references.
  Force is specific to the confirmed operation; no blanket force default,
  inferred approval from sharing or non-stable policy, or automatic overwrite.
- Revalidate reference/content/binding/holder state after physical-lock
  acquisition. Changed impact requires a fresh notice. Force cannot bypass
  the OS lock, classify unknown resources as owned or grant Station mutation.
  An active-user process stop requires explicit stop permission in the notice.
- Release and detach preserve shared resources. Physical delete is a distinct
  authorized operation with visible affected references and provider readback.

### Rationale

Identity and visible references express real sharing. User-directed assignment
allows different Profile arrangements without treating an arbitrary device
count as the ownership or conflict policy.

### Alternatives Considered

- Fixed machine count and automatic pool roles: rejected by the user.
- Allocate distinct devices to every Profile: hides intentional sharing.
- Treat a shared ID as permission to overwrite: hides effects on other Profiles.
- Prompt on every reference/read: adds friction without an overwrite conflict.
- Persistent force flag or bypassing live locks: loses operation scope and fencing.

### Consequences

Assignment and sharing are ordinary supported states. Profiles sharing an ID
also observe its actual current contents; sharing does not imply isolated
copies of credentials or installations. Overwrite can invalidate another
Profile's expected source and must be projected immediately.
Actual allocation may fail on provider compatibility or unavailable host
resources, but not on a hardcoded simulator count. Initial proof remains iOS-only.

## LDCP-D27: Readable Discovery With Internal Identity

**Status**: accepted
**Date**: 2026-11-15
**Source**: user's explicit correction that IDs are unreadable and humans cannot remember them
**Refines**: LDCP-D26

### Context

Internal IDs distinguish shared resources, but are not a usable human
selection interface. The Agent can inspect OS inventory and canonical
assignments; requiring a user to find/copy UUIDs transfers that work incorrectly.

### Decision

- User input is count, purpose, readable device name or a choice from an
  observed list. Count-only requests are valid.
- Agent/control plane discovers devices, presents readable name/label,
  model/runtime, state and shared Profiles, and resolves internal IDs.
- If selection is delegated, show selected/recommended names and shared
  effects. Do not infer ownership from provider names or hide unknown references.
- Duplicate names receive meaningful context or a temporary list choice
  bound to the current inventory. Refresh cannot silently remap that choice.
- Renaming labels never rekeys identity, assignments or physical locks.
- Overwrite prompts name the device and affected Profiles/content. Raw UUIDs
  are optional diagnostics; the exact ID/revision remains internally fenced.

### Rationale

Humans work with recognizable resources and intent; stable identifiers retain
machine correctness independently of display names.

### Alternatives Considered

- Require raw UUID input: rejected by the user.
- Make readable names identity keys: ambiguous and unstable under renaming.
- Persist list numbers as IDs: silently changes selection after list refresh.

### Consequences

Discovery and readable descriptors become required entrypoint behavior.
Unknown or ambiguous resources remain clearly identified; no extra Profile
schema or independent allocator is introduced.

## LDCP-D28: Capability and Lease Own Reset Authority for Every Profile

**Status**: accepted
**Date**: 2026-12-24
**Source**: user directive that allocation of a Profile at any point in a task
authorizes full deployment/reset, including `stable`; repeated per-conversation
authorization is incorrect
**Supersedes the stable-suffix protection in**: LDCP-D21

### Context

LDCP-D21 made reviewed Profiles authoritative but retained a terminal
`stable` suffix protection: stable Profiles defaulted to `station.connect`,
deploy/restart required a separate user-directed binding, and reset was blocked
with `PROFILE_RESET_PROTECTED`. The separate `env` repository AGENTS rule still
carried the older LDCP-D09 per-conversation human grant and was injected into
every session, so Agents re-asked for authorization even after the task had
allocated the exact Profile. The name is not an ownership or data-safety
boundary; the binding capability, exact scope, source identity, and OS lease
already provide the real guards.

### Decision

- The canonical Profile ID never derives deploy or reset policy. Every reviewed
  Profile, including a `stable` suffix, projects the uniform
  `agent-resettable` value.
- Deploy, restart, and reset are authorized by the workspace binding
  capability (`station.deploy` / `station.reset`), the exact target or reset
  scope, current source identity, tracked-clean remote topology, and the
  matching OS-held lease. Allocation or binding during the task is sufficient;
  no per-conversation human confirmation is required.
- `PROFILE_RESET_PROTECTED`, `stable-protected`, the stable cross-Profile
  explicit-binding check, and the name-based shell/mobile guards are removed.
- The capability, scope, source fencing, and lease guards remain and fail
  closed as typed control-plane errors. Creating or copying a new remote
  environment definition still requires explicit human authorization (LDCP-D09
  topology-creation guard remains in `env/AGENTS.md`); this decision relaxes
  operations on existing reviewed Profiles only.

### Rationale

The development environment is intentionally disposable, and the reviewed
Profile plus its binding is the authority. A suffix-based exception created a
second policy source, contradicted the capability model, and interrupted
autonomous work without adding a real safety boundary.

### Alternatives Considered

- Keep stable reset forbidden while opening deploy: rejected by the user, who
  requested full authority for allocated Profiles including stable.
- Remove capability/lease/scope guards as well: rejected; that would permit
  unscoped destructive operations and break concurrency protection.

### Consequences

- Node registry, resource store, Python readiness/fixtures, reset shell, and
  ephemeral mobile-resource predicates no longer branch on the Profile name.
- `resetPolicy` remains as a uniform readiness/schema projection; it carries
  no protection semantics.
- The `env` repository `AGENTS.md` is aligned to this model; it still governs
  creation of new topology separately.
