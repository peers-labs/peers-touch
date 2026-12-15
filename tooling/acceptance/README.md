# Acceptance Framework Operations

`tooling/acceptance/` is the executable product-proof layer. This guide is the
current operating entry point for humans and Agents. Architecture authority is
in [`docs/architecture/engineering/acceptance/`](../../docs/architecture/engineering/acceptance/README.md).

For scenario capabilities, preparation and quick start, read the
[product-developer overview](../../docs/architecture/engineering/acceptance/overview.md).

## What It Proves

Acceptance answers four separate questions:

1. What product capability was requested?
2. Which current-source operations and observations ran?
3. Did cleanup and evidence sealing complete?
4. Which scope is formally proven, unproven, failed, or blocked?

Framework self-tests prove framework conformance only. Harness observations,
API success, command exit zero, prerequisite reuse, and Suite lifecycle
conformance do not substitute for required UI or receiver-visible evidence.

Swift resource packaging has a separate source Feature and Capability in
`features/mobile-swift-resource-packaging.yaml` and
`capabilities/mobile-swift-resource-packaging.yaml`. Its Gate is selected for
packaging script changes. The native Mobile domain profile retains its own
receiver proof; packaging script tests do not change that profile's proof claim.

## Ownership Map

- `capabilities/`: business capabilities and required proof.
- `features/`: feature contracts, visible surfaces, and required Gates.
- `registry.yaml`: changed-path impact mapping.
- `domains/`: domain status and validation profiles.
- `gates.yaml`: Gate commands, dependencies, inputs, timeouts, tiers, cells,
  and explicit E2E Journeys with references to existing implementations.
- `external_journeys.yaml`: canonical registry of Journeys owned by external
  plugin repositories (for example `peers-plugins/llmbox`); the main repo only
  provides the generic injection entry `gates/agent/external_plugin_journey.py`.
- `gates/`: stable product and framework evidence producers.
- `search_capture.py`: shared Search capture scripts for Messaging and Social
  Desktop/Mobile Gates and source-contract replays; domain-neutral Core owns no
  Search selectors.
- `behavior-rules/`: operation-language behavior rules.
- `environments/`: typed environment and service requirements.
- `runtime-cells/`: platform-cell contracts.
- `provisioners/`: resource lifecycle adapters.
- `drivers/dom.py`: one rendered-target qualification shared by Native
  geometry and Mobile semantic operations, plus document-scoped passive frame
  observation. It never dispatches input or supplies business assertions.
- `provisioners/relay_attachment.py`: shared Relay CA, invitation and Station
  attachment preparation; callers retain service/source leases and supply their
  own reverse-cleanup registration.
- `fixtures/`: business-owned setup and reset operations.
- `input_owners/`: read-only execution-input observers.
- `core/`: domain-neutral scope, lifecycle, evidence, proof, and reporting logic.
- `templates/`: contract and human-summary templates.
- `playbooks/`: bounded operational procedures.
- `reports/`: ignored convenience output; not the canonical Evidence Store.

Business modules own the meaning of an operation and its Oracle. Core owns
execution mechanics and must return `BUSINESS_INJECTION_REQUIRED` or
`UNPROVEN` when those semantics are absent.

## Execution Flow

```text
selection
  -> scope and dependency closure
  -> read-only E2E implementation preflight
  -> execution-input qualification
  -> environment and runtime-cell provisioning
  -> bounded Gate operation
  -> assertions and immutable artifacts
  -> cleanup and required finalizers
  -> sealed EvidenceReport
  -> formal proof reading and report projection
```

The Runner is the execution authority. Execution Plans are optional inputs:
use one when a reviewed task supplies an explicit scope, or select Gates
directly. Ordinary requests resolve the current change's unit scope; Gates,
completion, and global scope remain explicit selections. Plan Versions require
`--closure <id> --range <base>...HEAD`; completion/full require
`--execution-plan <plan.md>` and the current range.
The Plan is a declaration, not completion evidence. Development self-checks use
`--execution-policy development` and focused Gates. Empty obligations are
`NOT_APPLICABLE`; unmapped declared product owners require business injection.

`make acceptance-coverage-report` publishes the current projection as the external
`acceptance-coverage-report` / `report` artifact. It preserves tracked source;
the committed coverage report is a reviewed declaration snapshot.

## External plugin Journeys

Plugin-specific Journeys live in the plugin repository (for example
`peers-plugins/llmbox/acceptance/`), not here. This repository owns only the
registry and the generic injection entry. An Acceptance agent enumerates all
injected Journeys without being told a path:

```bash
python3 -m tooling.acceptance.gates.agent.external_plugin_journey --list
```

The command reads `external_journeys.yaml`, checks each registered `gateId`
exists in `gates.yaml`, resolves the external manifest
(`--manifest` / `PEERS_PLUGIN_JOURNEY_MANIFEST` / `PEERS_PLUGINS_HOME` /
sibling `../peers-plugins`), and reports scenario/env/readiness and the plugin
commit. Execute a registered Journey through its Gate
(`acceptance-run.py --gate agent-provider-llmbox-journey`) or the adapter with
`--plugin llmbox`; the runner exit code maps to PASS/FAIL/BLOCKED and the product
evidence remains in the plugin repo. See
`docs/architecture/engineering/acceptance/external-plugin-journeys.md`.

## Setup

Use the repository Acceptance environment when present:

```bash
export PATH="$PWD/.local/acceptance/python-venv/bin:$PATH"
```

Rendered DOM self-validation explicitly requires Playwright and its Chromium
equipment. Run `PT_DOM_BROWSER_SELF_TEST=1 python3 -m unittest
tooling.acceptance.tests.test_dom_rendered_browser` after preparing that test
equipment. The synthetic receiver covers modal obstruction, disabled/readonly
input, clipping, ambiguity, transient paint, expiry and navigation. A skipped
equipment test is not a passed check, and these tests supply no product proof.

Do not install dependencies implicitly during a Gate. Input owners qualify the
actual selected tools and fail closed when required equipment is absent or has
drifted.

Select iOS devices through `PT_IOS_RESOURCE_SELECTIONS_JSON`, mapping each
client to its reviewed Profile and readable selector. A selection does not
authorize overwriting installed content. When the current request explicitly
authorizes a concrete non-stable Acceptance installation, the caller may supply
`PT_IOS_ACCEPTANCE_INSTALL_TARGETS_JSON`. Each selected client maps to
`{profile, selector, target}`, where `target` is the complete observed Machine
Dev `impact.targetContent`, including the exact package digest, bundle ID,
purpose and current source identity. The original iOS Provisioner consumes only
that exact target, refuses foreign holders/sessions or cross-Profile sharing,
and makes a fresh `resource-decide` for the current impact before the original
`resource-mutate` revalidates the held lease. Stable targets remain protected.
Omitting the grant preserves the existing specific-overwrite decision path.
Installation preserves app data and Keychain; this grant covers no other
resource operation.

## Select Scope

Run the current change's smallest complete injected requirement set:

```bash
make acceptance-unit
make acceptance-single-station FEATURE=chat-mixed-client-same-station
make acceptance-cross-station FEATURE=<registered-feature>
make acceptance-multi-federation FEATURE=<registered-feature>
make acceptance-global
```

The user-facing levels are single Station, dual Federation (cross-station),
and multi-Federation. Their current CLI group names are `single-station`,
`cross-station`, and `multi-federation`; `--level 1|2|3` aliases those groups.
The current level-2 filter checks Station count, while level 3 checks at least
two Federations; the dual/multi-Federation distinction is not fully enforced.
See [scope levels and current gaps](../../docs/architecture/engineering/acceptance/requirement-scope.md#快捷范围与一级二级三级).
Concrete Case declarations
determine actual resources. Missing business injection is reported as a gap,
and a selected Case retains its original producer's complete assertion set.
Global coverage is opt-in and does not make uninjected requirements proven.

Inspect a concrete selection without starting resources:

```bash
python3 tooling/scripts/acceptance-run.py --coverage unit \
  --feature chat-mixed-client-same-station --topology-group single-station \
  --temperature warm --max-resource stations=1 --dry-run
```

Use `--platform-cell` for a requirement platform and `--max-resource` for
hard resource limits. See [the scope contract](../../docs/architecture/engineering/acceptance/requirement-scope.md)
for matrix accounting, role bindings, Suite ownership, and defaults.

For the Settings regression requested with level-one topology, explicitly include
Desktop↔Mobile communication on the same Station:

```bash
make acceptance-settings-single-station PROFILE=fiveArm DRY_RUN=1
make acceptance-settings-single-station PROFILE=fiveArm
```

This task scope selects command-dispatch source checks, native primary navigation
and Settings, and `chat-lifecycle-mixed-client-same-station-e2e`. It selects no
Agent business Gate. Level one describes a single-Station topology; it does not
define a fixed package of business domains for unrelated tasks.

The Chat producer binds only `station-primary`, Desktop Alice and iOS Simulator
Charlie before Fixture authority and equipment. Its original seven assertions
remain required: Direct and Group delivery in both directions through the native
composers and visible sender/receiver rows, read receipts, typing, supporting
Mobile→Desktop attachment byte readback, conversation lists and isolated Desktop
drafts. This is macOS/iOS Simulator coverage; Android, physical devices and
cross-Station behavior require their own selected scope.

The dry run confirms selection only. A passed source check, prepared Fixture or
blocked native Cell does not prove communication. Select the simulator through
the Machine Dev resource owner described above before execution.

Plan the current diff:

```bash
python3 tooling/scripts/acceptance-plan.py \
  --root tooling/acceptance \
  --range HEAD
```

Select explicit Gates:

```bash
python3 tooling/scripts/acceptance-run.py \
  --gate acceptance-plan-self \
  --gate acceptance-infra-validation
```

Run completion or explicit full scope:

```bash
python3 tooling/scripts/acceptance-run.py --completion
python3 tooling/scripts/acceptance-run.py --full
```

Consume a reviewed plan when one exists:

```bash
python3 tooling/scripts/acceptance-run.py --plan <plan.json>
```

Use `--dry-run` before an expensive or remote scope to inspect the resolved
closure. A path match alone does not authorize resources outside the selected
scope.

For an explicit E2E Gate, humans and Agents use the same entry:

```bash
python3 tooling/scripts/acceptance-run.py \
  --gate chat-lifecycle-onboarding-e2e \
  --runtime-cell desktop-macos-native --dry-run
python3 tooling/scripts/acceptance-run.py \
  --gate chat-lifecycle-onboarding-e2e \
  --runtime-cell desktop-macos-native \
  --execution-policy development --work-item onboarding-check
```

Omit the development options for formal Acceptance. Preview allocates no
Evidence Store and starts no product resources. The runner reads declared
public Python symbols without importing business modules, then returns
`REUSE_IMPLEMENTATION`, `ENHANCE_REQUIRED`, and `QUALIFY_AT_OWNER`.
Repair a gap at the referenced original owner and repeat the same selection.
Only selected Gates and their explicit `dependsOn` closure execute.

No IDE is required. Independent Python Gate entries recheck the same contract;
entry code calls `preflight_gate_entry` before resource preparation outside
`AcceptanceGate.run`. Source-only Gates have no inferred E2E classification.
The preparation artifact is supporting information with `UNPROVEN` proof.
See [the E2E contract](../../docs/architecture/engineering/acceptance/e2e-execution-hook.md).

## Execution Modes

- Unit mode resolves changed requirements and their complete necessary closure.
- Global coverage explicitly selects all injected requirements and reports gaps.
- Direct Gate mode runs the named Gates plus declared prerequisites.
- Completion mode resolves the current completion contract.
- Full mode is explicit and must not be inferred from an ordinary change.
- Tier filters select registered cost classes without changing proof meaning.
- Runtime-cell selection binds a platform-specific product claim.
- Resume requires the original durable session reference and revalidates source,
  input closure, artifacts, equipment, and cleanup eligibility.

Planning, preparation, actions, observations, cleanup, publication, and return
share one request deadline. Lifecycle budgets reserve cleanup and publication
within it. Warm/cached/cold unit targets are 180/600/900 seconds; global targets
3600 seconds. These defaults require product measurement and are not achieved
performance claims. A clean request-work expiry alone permits explicit bounded
continuation with revalidated original proof; business and cleanup failures
require owner repair. See [execution-budget.md](../../docs/architecture/engineering/acceptance/execution-budget.md).
Timeouts must not be enlarged merely to manufacture a pass.

## Reports And Evidence

Generate the report for the latest or selected sealed run:

```bash
python3 tooling/scripts/acceptance-report.py
python3 tooling/scripts/acceptance-report.py --run <run-id>
```

The machine contract is `core/evidence.py::EvidenceReport`. The canonical
runtime store defaults to `~/.peers-touch/dev/acceptance` and can be isolated
with `PT_ACCEPTANCE_ARTIFACT_ROOT`.

For a review note, start from
[`templates/gate-execution-summary.md`](templates/gate-execution-summary.md).
That file is a human projection only. It defaults to `UNPROVEN`, cites immutable
run and artifact references, and must never be edited to manufacture `PROVEN`.

Formal proof is read through `core/proof.py`. It validates original inventory,
source identity, execution inputs, required assertions, scans, terminal cleanup,
finalizer authority, and evidence freshness. Labels and copied summaries carry
no proof authority.

## Add Or Change A Product Gate

1. Define or update the Capability and Feature contract.
2. Declare the exact user effect, operation, Oracle, negative constraints, and
   required evidence surface.
3. Register impact mapping separately from business semantics.
4. Add the Gate command, dependencies, input owner, timeout, tier, environment,
   runtime cells, artifacts, and finalizer requirement to `gates.yaml`.
5. Reuse an existing Driver, Provisioner, Fixture, and service binding.
6. Emit structured assertions and immutable artifact references.
7. Prove failure, timeout, cleanup, and stale-evidence rejection paths.
8. Update domain coverage and run structural validation.

Do not put product assertions in Core or Provisioners. Do not infer service
topology from client order or raw URLs. Use typed service IDs from the runtime
manifest. Do not let one platform cell prove another.

## Add Or Change Framework Infrastructure

Keep Core domain-neutral. A framework change must preserve:

- explicit closed scope and dependency ordering;
- current-source execution identity and owner-observed inputs;
- finite lock wait and hold diagnostics;
- bounded processes, cleanup, and publication reserve;
- immutable evidence and atomic latest pointers;
- no secrets or raw handles in manifests, arguments, environment, or reports;
- rejection of stale, partial, fabricated, or mismatched proof;
- `UNPROVEN` product scope when business providers are absent.

Validate the infrastructure slice:

```bash
python3 tooling/scripts/acceptance-docs-test.py
python3 tooling/scripts/acceptance-validate-test.py
python3 tooling/scripts/acceptance-validate.py --infra
python3 tooling/scripts/acceptance-report-test.py
```

The registered structural Gate is:

```bash
python3 tooling/scripts/acceptance-run.py \
  --gate acceptance-infra-validation
```

## Diagnose A Failure

Classify the first failed owner before changing code:

- scope or registry;
- input qualification or source identity;
- environment, equipment, lease, or provisioning;
- Driver, Fixture, operation, or Oracle;
- product behavior;
- evidence, cleanup, finalizer, or publication;
- framework contract or toolchain overhead.

Preserve raw evidence and immutable references. Do not convert an infrastructure
failure into a product failure, and do not inherit prior `PASS` after source or
contract drift. Unexecuted scope remains `UNPROVEN`.

## Required Knowledge

Read path-matched entries in `docs/knowledge/` before editing. Common entries:

- `invariants/acceptance-scope-is-runner-owned.md`
- `invariants/acceptance-suite-runtime-reuse.md`
- `invariants/acceptance-fixed-scope-continuation.md`
- `pitfalls/acceptance-core-transport-import-cycle.md`
- `pitfalls/acceptance-mutable-artifact-rewrite.md`
- `pitfalls/acceptance-active-docs-must-not-promote-drafts.md`

## Nonclaims

An Infra validation pass does not prove a product domain. A domain aggregate
does not prove undeclared platforms or topologies. A historical report does not
prove current source. Missing immutable references, required observations,
cleanup, or authority leaves the affected scope `UNPROVEN`.
