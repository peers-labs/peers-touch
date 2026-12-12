---
kind: invariant
title: Multi-scenario Acceptance reuses one Suite Runtime
status: active
owns:
  - AGENTS.md
  - docs/architecture/engineering/acceptance/
  - tooling/acceptance/
  - tooling/scripts/plan/
  - tooling/skills/acceptance/pt-acceptance-engineering/
  - tooling/skills/acceptance/pt-acceptance-infra-engineering/
  - tooling/skills/acceptance/pt-acceptance-pipeline-auditor/
  - tooling/development/
  - tooling/scripts/windows-desktop-build.ps1
  - tooling/skills/workflow/pt-dev-workflow/
  - tooling/skills/runtime/pt-dev-runtime-handoff/
referenced-by:
  - docs/architecture/engineering/acceptance/decisions.md
related:
  - docs/architecture/engineering/acceptance/design.md
  - docs/architecture/shared/security/secure-content/decisions.md
detected: 2026-09-29
---

# Multi-scenario Acceptance Reuses One Suite Runtime

## What must hold

A functional Task with two or more Scenarios that share services, actors,
clients, devices, storage, or login state MUST declare a closed `runtimeReuse`
contract.

Build, deployment, service attestation, account provisioning, client/device
launch, isolated storage, and login belong to Task or Suite scope. After the
first Scenario starts, every Scenario is attach-only. It may reset namespaced
business data, execute real product actions, assert receiver-visible outcomes,
and collect supporting diagnostics. It must not recreate an expensive runtime
resource to simulate isolation.

Repeated preparation must also reuse independent build stages. Dependency
installation, protocol generation and frontend/native compilation each compare
their actual source, tools, configuration and verified output inventory. Keep
stage action, reason and elapsed time in the original producer observation.
A failed stage publishes no reusable receipt; successful earlier stages remain
eligible. Output deletion, modification or an extra file invalidates reuse.
Preserve stable compiler targets and caches across rounds. Source cleanup may
retain only declared build outputs, which are verified again before use.
An embedded HEAD/branch remains an actual frontend input; Rust-only changes
under the same HEAD do not invalidate the frontend.

Incremental verification selects affected scenarios from changed implementation,
interfaces, dependencies, verification code and runtime conditions. Previously
passed unaffected scenarios may be skipped with original evidence references.
Skipped evidence retains its original source and status; it is never a newly
executed or cross-source formal PASS. Failed, missing or stale evidence remains
failed or unproven. User-stopped scope is not resumed for framework validation.

One Suite Runtime report binds:

- one Suite Runtime ID;
- one exact source digest;
- one Fixture Epoch;
- declared Scenario IDs and resource budgets;
- lifecycle events and reuse metrics;
- a terminal cleanup result.

`core/suite_execution.py::SuiteExecution` owns the actual prepared handle and
one cleanup. A Case producer key includes source/runtime/security/Step
identity, inputs and attempt. Multiple consumers reference that same private
production; they do not repeat prepare or edit the original observations.
Private predecessors require the original in-memory result and its explicitly
expected complete identity. They cannot stand in for an external formal Gate
proof. Failed or cleanup-incomplete Suites cannot invoke the seal writer;
successful Suites invoke it only once.

Windows Cell release terminates the registered actor's process tree with the
system `taskkill /T /F` before stopping and unregistering its interactive task.
A parent-only forced exit can leave a private native worker alive, locking the
resource executable needed by the next build. Keep the existing bounded
live-process check and fail cleanup when the registered actor remains alive.
Windows can retain a terminated process record while a handle is held; check
`HasExited` rather than treating that record as a live process.

Scenario-owned state must remain available until the Suite owner has captured
the required UI action and receiver-visible assertion. Scenarios must not clear
client state before returning; the Suite owner performs inter-scenario reset
after evidence capture and final cleanup after the last Scenario.

Child results remain unpublished in an owner-private transaction area until
every Scenario has completed its declared original evidence contract, final
cleanup has succeeded, and the Suite Runtime report is valid. When
`requireReceiverVisibleProof` is true, every Scenario requires its UI action
and receiver assertion. A producer whose original assertions are HARNESS must
retain that evidence class; it cannot claim UI or receiver-visible proof.
The Suite owner
then publishes the complete result generation atomically. A failed or retried
Suite must expose no partial child set at the aggregate-visible path.

Register launched clients before readiness, binding, or login checks can fail.
Partial preparation still unwinds through the same owner. If cleanup also
fails, retain the original business failure and record cleanup failure without
sealing successful children.

Selected Mobile builds reuse the original build-identity producer. Development
diagnostics may bind an exact dirty workspace digest; they must never label it
clean or substitute a caller's commit for the observed HEAD. Check the selected
runtime commit and workspace digest before resource preparation and again after
compilation, and compare the original build-input digest before installing.
Source drift fails closed. Formal proof retains its existing clean-source rule.
The canonical input owner excludes generated Tauri web copies under the exact
Apple `gen/apple/assets` output path. Source asset catalogs, native project
configuration and input assets stay in the digest; the copied web output has
its separate packaged build-identity and artifact checks.

Harness and API observations are supporting evidence only. A required UI action
or receiver-visible assertion cannot be satisfied by directly invoking a
Harness action, reading a private Store, or checking only an API response.

Disposable Actor reset can remove Provider records and credentials. A live
Journey that consumes an optional approved-profile Key must prepare its model
through its original setup owner after reset and before its first Scenario.
Register the supplied Key with Core's existing credential redaction recorder
before reset. The Key's presence does not transfer ownership of deterministic
Suite fixtures or require a Key from Journeys that reuse an existing model.
Shared live models are configured through the authenticated Dashboard owner;
personal Provider creation cannot configure Station-managed models. Read the
Provider revision after setting its credential, then grant the actual Suite
actor through the existing grant owner and reconcile its selectable projection.
Later live-image probes reuse that same actor/model grant through its original
owner. Reuse checks the complete grant set and its expected revision before
returning; a different actor, model or external access change must fail without
another mutation. The existing cleanup owner retains the original pre-mutation
snapshot, including when the first grant response was lost.
Provider-neutral live fixtures use automatic thinking; explicit modes require
the selected model's declared support.
Tool-generated file delivery reads the immutable AFTER original through the
visible Portal reader and compares its complete bytes with the write receipt.
Native Save and opening the actual downloaded file remain separate proofs.
The Portal reader may appear asynchronously below the diff viewport. Within
one bounded wait, scroll the exact immutable reader after it appears and check
its actual visibility before reading it. Reveal the original source line and
feedback or download controls before their native actions. Accepted tool receipts automatically upload
their originals. Consume the matching private locator when present; click the
original upload control at most once when it is visible and still needed.
Delivery must retain the original receipt, snapshot, size and hash identity.
For byte-paged originals, preview bytes can commit before the read callback
releases a temporarily disabled navigation control. Wait for a mid-file next
control to become available; only the original total byte boundary can mean EOF.
Keep every page's exact byte comparison and the final disabled-control assertion.
The Linux Cell image supplies Chinese fonts for native receiver captures.
Its system Python also supplies Pillow for the original PNG clipboard verifier.
Installing the runner's requirements locally cannot equip that remote interpreter.
The Containerfile checks PNG encoding and decoding before an image can be used;
keep this dependency with the image owner rather than installing it per Scenario.

The remote Linux Native adapter carries its complete JSON request on stdin at
both the SSH and Docker exec hops. Image content stays base64 inside that JSON,
but the request itself must not be encoded again into a command argument:
an ordinary native screenshot can exceed the host's per-argument limit.
Keep the existing Cell/run/container lease and operation checks before Docker
execution. The same transport preserves complete bytes for text and image
operations; shrinking the screenshot or changing the clipboard oracle cannot
repair transport. Run `test_native_desktop_linux.NativeDesktopLinuxAdapterInputTest`
for large input, Unicode, exact decoded bytes and malformed-request refusal.

The original Native Journey's `wait_visible_element` and
`visible_element_state` return visible-state dictionaries, not Selenium
elements. After a native action changes a view, observe its current attributes
through the same visibility owner; neither a stale snapshot nor element methods
on that dictionary can prove the new view. The original models Journey on
`032d72dab8ea4217f66f3493ea296c327b2b7132` displayed `/help` but failed by calling
`get_attribute` on its palette snapshot. Keep the real help click and current
help-view assertion, and run `chat_composer_scenarios_test` for dictionary state,
view transition and stale-snapshot refusal.

## Why this is non-negotiable

Scenario-owned provisioning multiplies build, launch, login, cleanup, evidence,
and Agent inspection cost while making retries slower. Harness-only actions can
still pass while the visible product is on the wrong page or the receiver never
observes the outcome. Combining both patterns produces expensive false
confidence.

Suite-scoped reuse removes repeated infrastructure work without weakening Actor
or storage isolation. Scenario namespaces and bounded reset own business-data
isolation; client recreation is reserved for a declared replacement or a
Journey whose product assertion is restart behavior.

## How to verify

```bash
python3 -m unittest tooling.acceptance.tests.test_suite_runtime
python3 -m unittest tooling.acceptance.tests.test_suite_execution
python3 -m unittest tooling.acceptance.tests.test_desktop_build_stages \
  tooling.acceptance.tests.test_desktop_acceptance_build \
  tooling.acceptance.tests.test_native_desktop_windows
python3 -m unittest tooling.acceptance.tests.test_mobile_simulator_provisioner.MobileSimulatorProvisionerTests
python3 -m unittest tooling.acceptance.gates.agent.chat_dashboard_session_test.ModelGrantReuseTests
python3 tooling/scripts/acceptance-pipeline-audit-test.py
python3 tooling/scripts/acceptance-pipeline-audit.py \
  --plan <plan.md> \
  --tasks <task-id[,task-id...]>
```

For a completed runtime Suite, pass every immutable report through
`--runtime-report`. Verify:

- `provisioningRuns` and `clientLaunches` remain within the Task budget;
- `warmReuseRate` meets the declared floor;
- no expensive event follows the first `scenario-start`;
- every declared Scenario has `scenario-end` and its original required evidence;
- with `requireReceiverVisibleProof=true`, every Scenario has `ui-action` and
  `receiver-assertion`; HARNESS observations never satisfy those events;
- no Scenario clears client state before its UI evidence is captured;
- a failed Suite leaves no aggregate-visible child results, and retries cannot
  create duplicate child results for one generation;
- the final event is `cleanup-complete`.

Any missing or invalid runtime report keeps lifecycle proof `UNPROVEN`.

## Crosswalks

- Acceptance Framework `D-21` owns the generic Suite Runtime contract.
- Secure Content `SC-D22` requires owner-produced attach-only runtimes and
  receiver-visible proof.
