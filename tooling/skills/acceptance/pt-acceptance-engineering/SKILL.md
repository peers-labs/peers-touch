---
name: "pt-acceptance-engineering"
description: "Adds, completes, or audits business-domain Acceptance injection and proof. Invoke for Domain, Feature, Gate, Environment, Fixture, or product evidence work."
stage: "cross-stage"
requires: ["Acceptance request or coverage gap", "governing product and architecture sources"]
produces: ["classified Acceptance work", "contract and coverage gap matrix", "stage dispatch", "gates and evidence when execution is authorized"]
---

# Acceptance Engineering

Before scope inventory or any preparation, apply
[the P0 protected-primary-worktree rule](../../../../docs/global/workflow.md#p0-worktree).
Use the selected non-primary worktree for the catalog, Runner, build, clients,
and source-bound evidence. Check temporary orchestration scripts as well as
command cwd. Do not launch or replay Acceptance from the primary worktree,
and do not transfer its Gate results to the selected worktree.

Use this skill as the deterministic entry point for business-owned Acceptance
injection and proof. Acceptance Infra optimization is owned by
`pt-acceptance-infra-engineering`.

It is governed by:

- `docs/architecture/engineering/acceptance/domain-onboarding.md`
- `docs/architecture/engineering/acceptance/design.md`
- `docs/architecture/engineering/acceptance/decisions.md`
- `tooling/acceptance/README.md`

Do not infer a local onboarding process when these sources define one.

## Invoke When

Invoke when the user asks to:

- Add Acceptance for a new module, domain, feature, capability, or journey.
- Complete missing, partial, stale, or unproven Acceptance coverage.
- Audit whether a module is properly covered by Acceptance.
- Add or change an Acceptance Gate, domain profile, capability contract,
  feature contract, registry rule, concrete Environment/Provisioner/Fixture, or
  product evidence report.

Do not use this Skill to optimize Acceptance Core, generic planner, validator,
runner, Evidence Store, registration mechanism, lifecycle, or framework
self-validation. Route those requests to `pt-acceptance-infra-engineering`.

`pt-god-view` must route all such requests here before choosing a stage skill.

If classification reveals an Infra concern, emit `ACCEPTANCE_INFRA_REQUIRED`
with the generic contract/lifecycle defect and dispatch
`pt-acceptance-infra-engineering`; do not repair Infra from this workflow.

## Core Rule

Acceptance work follows:

```text
Product promise and receiver journey
  -> Feature contract
  -> Capability proof contract
  -> Domain profile
  -> Impact mapping
  -> Stable Gate definition
  -> Runtime and fixture provisioning
  -> Gate execution
  -> Source-bound evidence
  -> Proven / Unproven judgment
  -> Coverage and knowledge update
```

Never start from "write a Gate." A Gate is executable evidence for an accepted
product assertion; it is not the source of product meaning.

Business modules inject concrete content through Infra-defined contracts. This
Skill must not modify Infra readiness semantics to make a Domain pass.

## Work Modes

Classify the request before editing.

| Mode | Entry condition | First action | Stage rule |
|------|-----------------|--------------|------------|
| `ADD` | A module/domain/feature has no Acceptance contract | Inventory product journeys and existing coverage | Missing journeys or receiver assertions -> `PRODUCT`; new runtime/ownership/contract boundary -> `DESIGN`; otherwise `PLAN` |
| `COMPLETE` | Contracts exist but coverage is partial, stale, or unproven | Build a coverage gap matrix from current contracts and evidence | Undefined product assertion -> `PRODUCT_AMENDMENT_REQUIRED`; undefined architecture semantic -> `DESIGN_AMENDMENT_REQUIRED`; known closure -> `PLAN` or `EXECUTE` |
| `UPGRADE` | A business Domain changes its concrete Gate, Environment, Provisioner, Fixture, or proof path | Inventory the Domain contract and accepted product assertion | Undefined product/architecture semantics require amendment; known injection closure enters PLAN/EXECUTE |
| `AUDIT` | User asks what is covered, missing, valid, or proven | Run read-only structural and evidence audit | Stay in review/audit; do not edit unless the user asks to fix findings |

Do not treat a new source file as a new Domain. Use the smallest valid scope:

```text
existing Feature update
  < new Feature in an existing Capability
  < new Capability in an existing Domain
  < new Domain
```

## Required Source Pass

Before classification, read:

1. `docs/architecture/engineering/acceptance/domain-onboarding.md`
2. `docs/architecture/engineering/acceptance/design.md`
3. `docs/architecture/engineering/acceptance/decisions.md`
4. `tooling/acceptance/domains/index.yaml`
5. The target Domain profile, Capability file, and Feature contracts when they
   exist.
6. `tooling/acceptance/registry.yaml`
7. `tooling/acceptance/gates.yaml`
8. `tooling/acceptance/external_journeys.yaml` and
   `docs/architecture/engineering/acceptance/external-plugin-journeys.md`
   when the scope touches a capability delivered by an external plugin repo
   (for example `peers-plugins/<plugin>`).
9. Relevant product, architecture, platform, execution-plan, and operational
   knowledge sources for the target module.
10. Current Acceptance reports when the request concerns completion or proof.

### External / injected Journey discovery (no path guessing)

Journeys owned by external plugin repositories are enumerated from the
committed registry, never from a user hint or a guessed checkout path. During
Step 1 (scope and ownership) run the stdlib discovery command and include every
returned journey in the coverage gap matrix, even when `manifestResolved=false`
on the current machine (that is an environment/source availability gap, not
an absence of coverage):

```bash
python3 -m tooling.acceptance.gates.agent.external_plugin_journey --list
```

The report binds each registered `journeyId` to its in-repo `gateId`
(closure checked by `external_plugin_journey_test.py`), owner repository,
manifest resolution, scenarios, required env presence and plugin commit. A
registered gate missing from `gates.yaml` is reported on stderr as
`EXTERNAL_JOURNEY_REGISTRY_WARNING` and must be fixed. To execute one, use the
registered Gate (`acceptance-run.py --gate <gateId>`) or the adapter with
`--plugin <name>`; the adapter delegates to the plugin-repo runner and the
product proof stays in that repository's source-bound evidence. Adding a new
external Journey requires a registry entry plus a `gates.yaml` entry; do not
copy plugin-specific steps into the main repository.

Inspect code and runtime entrypoints. Do not trust document file counts or
coverage claims without repository evidence.

## Mandatory Procedure Manual

Before acting on an Acceptance request, read
[`PROCEDURES.md`](./PROCEDURES.md) in full. It is the executable part of this
Skill and defines all nine steps using the required shape:

```text
Inputs
Procedure
Commands
Artifacts
Failure states
Exit criteria
```

No step is complete because its command returned zero. Its artifacts and exit
criteria must also be satisfied. Stop on any named failure state instead of
improvising a workaround.

The mandatory execution order is:

```text
1. Identify scope and ownership
2. Build the coverage gap matrix
3. Dispatch the correct project stage
4. Connect or update Acceptance contracts
5. Define the runtime scenario and resource manifest
6. Plan Gates from the actual change surface
7. Provision runtime, Fixture, Harness, credentials, and isolation
8. Execute Gates and judge structure separately from proof
9. Report, release resources, and update coverage
```

Between Steps 6 and 7, consume the shared Runner's read-only E2E preparation
before any build, Fixture reset, client launch or login. Declare the existing
Journey and implementation refs in the selected Gate's `e2e` field. Enhance
missing actions at their original owner and repeat the same selected dependency
closure. Implementation availability never qualifies a resource or product proof.
The exact contract is `docs/architecture/engineering/acceptance/e2e-execution-hook.md`.

When two or more Scenarios share expensive services, actors, clients, devices,
or login state, the owning Task must declare `runtimeReuse` and pass
`pt-acceptance-pipeline-auditor`. Build, deploy, account provisioning, client
launch, and login belong to Task or Suite scope. Scenario execution is
attach-only and owns only namespaced business data, reset, real product actions,
and receiver-visible assertions.

On every reviewed Profile (including a `stable` suffix), the workspace
Profile capability plus the matching OS lease fully authorizes exact-scope
Fixture reset. Acceptance Provisioners
must prepare repeatable state themselves, including actor/device cleanup and
PreKey replenishment when encrypted product Journeys consume one-time
material. Do not ask the user for another reset confirmation. Required reset
refs, manifests, declarations, and receipts are generated audit records, not
human authorization sources.

Step 6 produces an impact projection. The development workflow selects the
verification mode and focused Gates from actual changes; the Runner owns that
closed requested scope. A formal Plan is optional. When selected, provide its
declared closure and current Git range explicitly and validate drift against
its Acceptance Execution contract. Candidate environment Gates do not upgrade
the workflow mode or authorize wider execution.

Steps 1 through 3 are always required. `AUDIT` may stop after Step 3 or continue
read-only through Steps 6, 8, and 9. `ADD`, `COMPLETE`, and `UPGRADE` continue
only through the stage skill selected by Step 3.

## Scenario Calibration

After reading the procedure manual, read
[`SCENARIOS.md`](./SCENARIOS.md) before the first invocation in a session. It
calibrates the procedure against:

- Native two-actor Chat Acceptance.
- Station Dashboard service and web Acceptance.
- Applet local-evidence Acceptance.

The scenarios are examples of applying the procedure, not alternate sources of
truth. If a scenario conflicts with the current Gate Catalog, profile,
architecture, or code, current sources win and the mismatch is reported as
`ACCEPTANCE_SCENARIO_STALE`.

## Lifecycle Checkpoints

These are workflow checkpoints, not application event-bus messages. The Agent
records them in the execution plan progress table, Gate report, or handoff
report as specified below.

| Checkpoint | Producer | Required record | Next action |
|------------|----------|-----------------|-------------|
| `ACCEPTANCE_REQUEST_CLASSIFIED` | Procedure Step 1 | Mode, target Domain, current stage, reason | Inventory source ownership |
| `ACCEPTANCE_SCOPE_INVENTORIED` | Procedure Step 1 | Existing IDs, truth source, receiver, surfaces, Gates, evidence | Build gap matrix |
| `ACCEPTANCE_GAP_MATRIX_READY` | Procedure Step 2 | Every assertion/runtime cell and proof state | Dispatch owning stage |
| `ACCEPTANCE_STAGE_DISPATCHED` | Procedure Step 3 | Stage skill and blocking/amendment status | Run selected stage skill |
| `ACCEPTANCE_CONTRACTS_CONNECTED` | Procedure Step 4 | Feature -> Capability -> Domain -> Registry -> Gate traceability | Define runtime scenario |
| `ACCEPTANCE_PLAN_SELECTED` | Procedure Step 6 | Changed paths, impacted Features, selected Gates, environments | Provision selected environments |
| `ACCEPTANCE_RUNTIME_PREFLIGHTED` | Procedure Step 7 | Profile, services, actors, ports, storage, credential variable names, cleanup policy | Prepare Fixture |
| `ACCEPTANCE_FIXTURE_READY` | Procedure Step 7 | Setup/reset target, authorization, initial-state assertion | Load clients and Harness |
| `ACCEPTANCE_HARNESS_READY` | Procedure Step 7 | Namespace, production actions, runtime identity | Start proof Gate |
| `ACCEPTANCE_GATE_FINISHED` | Procedure Step 8 | Gate status, duration, first failed step, log | Validate evidence |
| `ACCEPTANCE_EVIDENCE_EMITTED` | Procedure Step 8 | Source artifacts, redaction, receiver/runtime/build identity | Judge proof |
| `ACCEPTANCE_PROOF_JUDGED` | Procedure Step 8 | Proven / Partial / Unproven / Blocked per Capability and runtime cell | Release resources |
| `ACCEPTANCE_RESOURCES_RELEASED` | Procedure Step 9 | Processes, ports, storage, sessions, Fixture cleanup | Update reports |
| `ACCEPTANCE_COVERAGE_UPDATED` | Procedure Step 9 | Final coverage matrix and remaining gaps | Quality/review handoff |

For non-trivial work, progress reports must name the latest completed checkpoint
and the next checkpoint.

## Output Contract

Every invocation returns:

```markdown
**Acceptance Mode**
- ADD | COMPLETE | UPGRADE | AUDIT

**Sources**
- Governing product, architecture, onboarding, and plan paths

**Coverage Gap Matrix**
- Journey/assertion rows with proof states

**Stage Decision**
- PRODUCT | DESIGN | PLAN | EXECUTE | REVIEW
- Skill dispatched and reason

**Execution / Evidence**
- Commands and evidence, or NOT RUN with reason

**Claim**
- Strongest claim supported by current evidence

**Next Checkpoint**
- Exact lifecycle checkpoint and required input
```

## Verification

For contract or framework changes, run:

```bash
make acceptance-validate
make acceptance-coverage-report
make acceptance-plan ACCEPTANCE_RANGE=<base>...<head>
git diff --check -- tooling/acceptance docs/architecture/engineering/acceptance tooling/skills AGENTS.md
```

Run selected cheap/local Gates. Environment-backed Gates remain `UNPROVEN`
unless the declared environment was actually provisioned and exercised.

## Anti-Patterns

Never:

- Write a Gate before locating its Feature and Capability assertion.
- Create a new Domain for a single implementation file or component.
- Put product truth, visible-state semantics, or negative constraints in
  Registry or Gate Catalog.
- Let a Gate redefine its own success after seeing available evidence.
- Treat type-check, dry-run, smoke, screenshot, API response, or structural
  validation as proof of a stronger receiver journey.
- Rebuild accounts, clients, devices, or login state for every Scenario when
  the Task declares a reusable Suite Runtime.
- Reuse depleted or historically contaminated development fixtures across
  Suites when the selected Profile (including `stable`) authorizes exact reset
  through its binding capability and lease.
- Use Harness actions or internal Store assertions to satisfy a required real
  UI action or receiver-visible assertion.
- Attempt any fixture reset without Profile capability, exact scope, target
  verification, and lease (the Profile name is not a protection boundary).
- Hide missing environment, credentials, runtime cells, or evidence.
- Add permanent compatibility paths during framework upgrades.
- Modify Acceptance Core, generic lifecycle, validator, runner, Evidence Store,
  or Infra readiness semantics; dispatch `pt-acceptance-infra-engineering`.
- Make a business Domain pass by weakening Infra validation or self-evidence.
- Claim a Domain `active` before its onboarding artifacts and structural
  validation pass.
- Claim a Capability `PROVEN` before proof validation passes for every required
  Gate and claimed runtime/platform cell.
