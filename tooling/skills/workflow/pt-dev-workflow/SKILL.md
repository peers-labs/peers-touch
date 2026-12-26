---
name: pt-dev-workflow
description: Runs one non-trivial Peers-Touch development lifecycle from verified intake through implementation, current-source proof, delivery, and owned-resource release. Plans and task progress are optional inputs, not execution authority.
stage: cross-stage
requires: ["explicit request", "canonical worktree", "applicable product/architecture sources"]
produces: ["implemented result", "verification evidence", "delivery state", "resource disposition"]
---

# Peers-Touch Development Workflow

Human operating standard: `docs/global/workflow.md`.

Apply [the P0 protected-primary-worktree rule](../../../../docs/global/workflow.md#p0-worktree)
at intake, every resumed step, and before every command. Preserve the explicit
non-primary task worktree, set Shell cwd explicitly, and verify temporary
scripts and build/runtime inputs use that root. A primary-worktree selection
in a restored summary or existing script is invalid and must not execute.
Profile capability, old proof, and Hook allowance do not waive the rule.

This Skill organizes work. It does not create a second lifecycle beside the
seven-step standard and does not derive authority from Hook, chat identity,
Plan, task state, or a receipt.

## North Star

At intake, identify:

- the inherited product or engineering north star;
- this request's observable contribution;
- completion obligations and non-goals;
- the exact canonical worktree and allowed scope.

Plan completion, Task count, Gate count, and progress percentage never replace
the outcome.

## Plan Policy

- Honor explicit `no plan` / `不要 plan` / equivalent instructions.
- Small and ordinary work does not create a Plan or task record.
- Use product and architecture methodology before implementation when a new
  decision is required.
- Create a frozen Plan Version only for complex work that needs durable
  dependency/closure structure and has received required confirmation.
- Every new complex Plan uses the current unversioned contract and a
  digest-bound `outcome-comparison.md`; never emit `schemaVersion` or a `vN`
  label. Inspect its user, product, architecture, technology, and
  quality/operations effects before implementation.
- Read an explicit Plan directly with `planctl inspect`; never require or
  create PlanMount.
- Never create, switch, remove, or prune a worktree unless the user explicitly
  requested that exact operation.

## Optional Task Progress

Create progress only when cross-session recovery is useful:

```bash
node tooling/scripts/local-dev/dev-work.mjs start \
  --workspace-root "$PWD" \
  --task <taskId> \
  --north-star-ref <ref> \
  --contribution '<observable contribution>' \
  --goal '<task goal>'
```

Task records live under:

```text
.dev-workflow/tasks/<taskId>/task.json
```

Select `taskId` explicitly. Do not infer it from mtime, branch, chat, Plan
count, or historical active-work. A corrupt task affects only that task.
Updating or closing uses revision/CAS on one checksum-protected atomic
snapshot. Status queries are read-only.

Task progress does not authorize writes, runtime operations, delivery, or
formal evidence.

## Lifecycle

### 1. Intake

Confirm north star, contribution, completion obligations, scope, worktree, and
separately governed operations. Ask only when a missing fact changes behavior
or authorization.

For UI feedback or visible adjustments, resolve one surface through pre-edit
`uiSurfaces` and immediately call this workflow's
`dev-work.mjs intake --kind ui-feedback`. Follow prototype ledger §4.2 for exact
arguments. Registration atomically marks the existing ledger drafting and
clears prior confirmation. It needs no Plan or Task. Missing coverage must be
resolved before product edits; do not silently downgrade UI feedback.

### 2. Research

Read governing sources and operational knowledge. Follow actual call paths.
Separate source facts, runtime observations, and hypotheses. Reproduce bugs or
collect equivalent evidence before fixing.

Use the [module development guides](../../modules/README.md) to select
guides for participating business domains. Discover metadata first, then read
the matched Skill bodies and path-required contracts/knowledge. Keep platform
and shared-capability owners intact; domain guides do not create another
workflow or replace this Skill's impact and resource aggregation.
This workflow chooses phase/order, Plan policy and delivery coordination.
Module guides provide source entrypoints, implementation constraints and
verification requirements within the current phase; they do not reroute the
request or repeat Intake. Invoke specialists for the relevant design, review,
Acceptance, environment or deployment operation.

### 3. Design

For any UI feedback or visible adjustment, including "UI 不对", invoke
`pt-prototype-sync-guardian` before production edits. Resolve the surface from
pre-edit `uiSurfaces`, review/show the prototype, adjust it when needed, and
record user confirmation or philosophy-based Agent admission before production integration.
Follow ledger §4.2 even for implementation defects or small fixes. A correct
existing prototype can be confirmed unchanged; prior status cannot waive this
feedback's review and confirmation. Use this workflow's `ui-review` to bind the
rendered target and source digest. Use `ui-admit` when current design philosophy,
product contracts and rendered evidence support proceeding; record the Agent's
judgment and rule snapshot without claiming user acceptance. Use `ui-confirm`
only for actual user confirmation, and never request that confirmation twice.
Explicitly required user review remains required; register it at Intake with
`--require-user-confirmation true`. User rejection returns to Intake, revokes
admission, and updates the owning philosophy from concrete feedback before
repair and re-verification. These actions delegate to the prototype ledger owner;
they do not create another workflow or store.

Choose the owning layer, behavior, data/contracts, failure semantics, and
verification. Use existing SDKs and components. Obtain user confirmation before
implementing a new product/architecture/accepted execution design when
required.

### 4. Prepare

Verify canonical root, branch, current HEAD, dirty state, and allowed paths.
Preserve unrelated changes. Prepare only runtime resources needed for the next
verification slice.

Before every preparation or retry, decide separately for dependency installation,
protocol generation, frontend build, native build, deployment and launch. Use
each original owner's content/tool/configuration identity and verified output
bytes. Record `RUN | REUSE`, its reason and duration in the existing preparation
observation; missing or invalid output reruns only its stage and affected
dependents. A new round, changed HEAD, directory existence or mtime alone cannot
decide reuse. An embedded commit is a real build input and must remain current.
Keep stable worktree/platform targets and compiler caches; never clean them as
routine preparation. Preserve source, resource lease and post-lock checks.

### 5. Implement

For registered UI work, run `dev-work.mjs before-implement --surface <id>`
before production edits. A stale digest or another feedback round returns to
Design. Continue verification and delivery through this same lifecycle.

Invoke `pt-read-before-edit` and applicable coding/domain Skills. Keep changes
inside scope and at the owning layer. Structural replacement must remove the
old active path and update governing docs/knowledge in the same change.

Create a local checkpoint commit autonomously at any useful coherent boundary
for traceability, rollback, integration, or exact-source runtime. Stage only
task-owned files and run checkpoint-appropriate source and secret checks. A
checkpoint is source addressability, not proof, completion, or delivery.

Hook context is advisory. Missing identity, unknown event, or Hook failure does
not stop ordinary work.

### 6. Verify

For an explicit E2E request, dispatch through the shared Acceptance runner's
preparation phase before expensive setup. Read its resolved Journey,
implementation refs, dependencies and gaps. Enhance the referenced original
owner before repeating the same selection. Development and formal policies
use this one mechanism; optional Host Hooks do not trigger or authorize it.
Source-only checks and `make desktop` stay outside E2E classification.

Keep these evidence classes separate:

- `SOURCE_CHECK`
- `STRUCTURAL_CHECK`
- `UX_REVIEW`
- `FUNCTIONAL_CHECK`
- `ACCEPTANCE_PROOF`

Choose exactly one execution mode for each verification pass:

- `DEVELOPMENT_ITERATION`: run affected source checks and one focused
  exact-source functional Journey. Do not run formal Acceptance,
  `--require-proven`, completion, or full/release.
- `CLOSURE`: after the functional Journey passes, run the current formal
  closure or explicitly selected Gate set once.
- `COMPLETION`: run completion Gates only when the request is entering
  delivery and its completion obligations are explicit.
- `FULL_RELEASE`: run only when the current user request explicitly asks for
  release or full Acceptance.

Tier-specific and unfiltered aggregate commands are alternative selectors, not
an ordered sequence. Never run tier targets and then rerun the same closure
through unfiltered `acceptance-run`. Unrun Gates remain `UNPROVEN`; gaps,
reports, or available environments do not trigger automatic backfill.

Current-source evidence must bind the current commit/workspace digest. A stale
or caller-authored PASS is not proof. Fix failures and rerun affected evidence.
For an incremental pass, map the actual changes to tested implementation,
interfaces, dependencies, verification code and runtime conditions. List the
affected scenarios to run and previously passed unaffected scenarios to skip,
with original evidence references and reasons. Keep skipped results as reused
historical evidence, not a new current-source PASS. Reuse valid existing smoke
evidence when its inputs and runtime still match; run smoke for a new or changed
runtime. Missing, failed, stale or explicitly required evidence cannot be
skipped into a passing result. A user-stopped scope retains its failure or
`UNPROVEN` status and is not resumed merely to validate framework changes.
Until the selected delivery obligations cover current source, report only
implementation/checkpoint progress, failures, or blockers; do not present a
candidate as a staged delivery.

When a Plan declares an outcome comparison, update its actual results from the
same evidence. Use only `PASS | PARTIAL | BLOCKED | UNPROVEN |
NOT_APPLICABLE`; `PASS/PARTIAL` requires current source identity and evidence.
Never edit the digest-bound planned section during execution.

### 7. Deliver

Run findings-first completion review from explicit obligations and current
source. Only after required verification and Acceptance may the Agent present
the result as staged delivery. Report implemented, proven, unverified, and
blocked scope separately. Push, PR, merge, publish/release, history rewrite,
worktree lifecycle, and source/business-data destruction remain separately
governed. Current-worktree compilation cache cleanup follows the existing
development authority in the human operating standard.

For a Plan with an outcome comparison, deliver the completed report and bind
its full-file SHA-256 in the completion or aggregate evidence. Call out every
deviation from the planned user, product, architecture, technology, and
quality/operations effects.

Release only resources owned by this request. Explicitly retained resources
must name their owner and purpose. Do not close unrelated services or seal the
worktree.

## Runtime Operations

Use canonical Local Dev / Acceptance entrypoints. Runtime admission requires:

- authoritative workspace binding;
- reviewed Profile and required capability;
- exact normalized target or reset scope;
- current prepared Git source identity;
- tracked-clean topology;
- OS-held lease and post-lock revalidation;
- separately governed authority for collaboration delivery operations.

Task declarations, OWNER, PlanMount, resource-plan receipts, Hook receipts, and
task completion neither grant nor block runtime acquisition.

iOS resource work follows the [existing Local Dev owner](../../../../docs/architecture/engineering/local-dev/integration.md#9-resource-dependency-cutover).
Resolve count/purpose/readable selection to machine IDs and show shared
references/current content. No fixed client-role allocation or human UUID
memorization. Mobile entries are Station connect-only; Acceptance uses explicit
Profile resource references. End-of-Suite release preserves installed content.
A conflicting overwrite has one concrete impact, one force/decline decision
and post-lock revalidation; it never authorizes another operation or bypasses
an OS-held lock.

An existing reviewed Profile (including a `stable` suffix) authorizes selection,
registration, runtime provisioning, deploy, restart, and exact-scope reset when
the workspace binding grants the capability and the task allocated/bound that
Profile. A worktree-local Profile may be created with `make profile-init`.
Remote topology must remain tracked source and may not be invented from ambient
hosts or credentials.
Profile-authorized source sync may update a namespaced ref in the internal
deployment transport repository. That is not a collaboration push or delivery
publication.

For development and test Profiles, this authority is complete:

- a reviewed Profile (including `stable`) plus the matching workspace capability
  is sufficient authorization for fixture, account, device, PreKey, cache,
  database, and product-state reset within an exact reviewed scope;
- the Agent must execute the canonical reset owner without asking again;
- Plan tasks, task progress, declarations, authorization refs, and receipts
  may be required as generated audit inputs, but the Agent creates or updates
  them automatically and must never treat them as additional human permission;
- a missing capability, an unknown target/scope, topology creation or change,
  or a real external side effect may require user input;

For compilation cache maintenance, apply `docs/global/workflow.md` section
“编译缓存与开发环境清理” through `pt-debug-space-clean`. Clean verified
rebuildable caches in the current worktree autonomously, including complete
profiles when disk pressure requires a cold rebuild. Recheck exact paths,
artifact role, active writers, open files and build locks; preserve sources,
evidence and unrelated resources. Missing optional task metadata or a scanner's
report-only cleanup mode does not add a human permission requirement.
After cleanup, rebuild the affected output and continue the authorized Journey
and delivery work without another prompt. Other-worktree cleanup needs its
own scope grant; honor an existing grant without asking again.

## Goal And Concurrency

For a Goal-driven request, derive a bounded work graph from accepted scope.
Schedule by actual dependencies, write overlap, generated outputs, runtime
resources, verification isolation, and integration order.

Parallel workers receive the exact canonical worktree and disjoint ownership.
They never create worktrees, stage/commit, deploy, mutate tracking, run broad
generators, or claim final completion. One integrator owns shared files,
generated artifacts, commits, deployments, and final product Gates.

A blocked action is parked while independent work continues. The Goal is
blocked only when the ready frontier is empty and the remaining condition
requires external input or state.

## Resume And Status

Resume from:

1. the explicit current request;
2. current Git and runtime facts;
3. one explicit optional `taskId`;
4. an explicit Plan path/taskId when supplied;
5. current evidence.

Do not resume from chat history, project memory, newest mtime, OWNER state,
PlanMount, declaration, Session, active-work, or a close receipt.

`pt-context-anchor` may render a read-only checkpoint. Missing optional task
progress is reported as `none`, not as a blocked worktree.

## Completion

Before a non-trivial readiness claim:

1. Re-read completion obligations.
2. Confirm changed paths and removed old paths.
3. Run current-source completion review.
4. Reconcile every outcome criterion with actual effect, evidence, and
   deviation when the Plan declares an outcome comparison.
5. Verify functional and formal proof at the required strength.
6. Confirm task-owned resource disposition.
7. Run applicable `pt-code-structure-review`, security, frontend, prototype,
   and Acceptance gap checks.

Close optional task progress only after evidence references are current and
task-owned resources are `released` or explicitly `retained`.

## Anti-Patterns

- Create a Plan/task/worktree to satisfy tooling.
- Require `dev-start`, OWNER, PlanMount, Session, active-work, or close receipt
  for ordinary work.
- Treat Hook as a shell sandbox or permission owner.
- Infer authorization from Plan existence, task state, or test success.
- Ask for confirmation before resetting an exact reviewed-Profile scope
  already granted by the workspace capability and lease, regardless of the
  Profile name.
- Ask again for current-worktree rebuildable compilation cache cleanup, or
  stop the development run after authorized cache/data maintenance.
- Use stale builds, another worktree, mocks, or arbitrary PASS files as current
  product proof.
- Stop after analysis when implementation is authorized and feasible.
- Hand deterministic verification to the user before Agent verification.
- Auto-promote a development iteration into closure, completion, or full
  Acceptance.
- Backfill every `UNPROVEN` Gate merely because it appears in impact or
  coverage output.
- Claim overall completion while required product/runtime proof remains
  unverified.
- Treat Task/Gate completion as automatic proof of the human-readable outcome.
