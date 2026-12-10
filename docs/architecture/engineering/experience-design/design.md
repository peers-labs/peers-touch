# Experience Design Control Plane - Architecture

> **Status**: active
> **Version**: v1.3
> **Created**: 2026-10-18 | **Updated**: 2026-10-22
> **Owner**: Developer Experience / Product Design

---

## 1. Core Principles

1. **Semantics before pixels.** Content meaning, information hierarchy and task
   flow are frozen before component composition or visual styling.
2. **One owner per layer.** Product contracts own user outcomes; UI Identity
   owns grammar; platform contracts own adaptation; tooling validates but does
   not redefine any of them.
3. **Trace or fail closed.** A material UI decision without a product,
   Wireflow, grammar and evidence trace remains `UNPROVEN`.
4. **Calibrate both sides.** A rule is enforceable only when positive,
   negative and boundary fixtures show what it accepts, rejects and deliberately
   leaves to judgment.
5. **Findings, not self-approval.** Deterministic evaluation emits findings and
   evidence readiness. An independent review owner decides acceptance.
6. **Paired outcomes before parity.** Comparative review uses one frozen
   Outcome Oracle and two identity-neutral Journey observations before product
   identity, owner or disposition is revealed.

## 2. Evidence Ledger

| Claim | Class | Evidence | Confidence | Missing proof |
|---|---|---|---|---|
| Current prospective design guidance does not define concept budgets, Journey-owned path vectors or a mandatory Wireflow gate | `verified_fact` | `docs/client/common/ux-design-methodology.md`; `tooling/skills/design/pt-product-design-methodology/SKILL.md`; `tooling/skills/design/pt-prototype-design/SKILL.md` | high | none |
| Mobile Station entry repeats one selection concept through `Connect Your Station`, `Choose Station`, `Station` and `Required` | `verified_fact` | `packages/prototypes/mobile/chat/src/pages/LaunchScreen.tsx`; `packages/prototypes/mobile/chat/src/components/StationSelector.tsx` | high | rendered severity remains a review judgment |
| Lark accepted product flow says Add enters scanning directly, while the prototype inserts a Dialog, mode tabs and a managed-app form | `verified_fact` | `docs/architecture/agent/lark/experience-contract.md`; `docs/architecture/agent/lark/prototype/README.md` | high | production behavior is outside this control-plane claim |
| Visual/token conformance alone can leave semantic and path defects undetected | `inference` | the two verified regressions plus the absence of prospective semantic/path contracts | medium | blind cases must test generalization |
| A structured contract stack and deterministic evaluator should become the shared control plane | `proposal` | this document set | n/a | independent architecture review and implementation proof |

The known regressions are calibration inputs. They are not blind evidence that
the proposed rules generalize.

## 3. System Architecture

```text
Product contract
  capability / journey / visible state / acceptance
                    |
                    v
Experience Contract Stack
  Product Intent
  Content Semantics
  Information Architecture
  Task + Path Cost
  State + Recovery
  Action Representation
                    |
                    v
Prototype Compiler
  Wireflow -> UI Grammar Binding -> High-fidelity prototype
                    |
                    v
Evidence Harness
  L1 contract -> L2 render -> L3 dynamic -> L4 runtime quality
                    |
                    v
Finding Router
  product | content | IA | path | state | action | grammar |
  prototype | platform | implementation | evidence owner

Machine evaluator -----------------------------------------------+
  validates closed schemas, trace, budgets, drift and evidence   |
  Reasoning Kernel source-fences Journey/trust/recovery findings |
  emits findings only; cannot mutate contracts or approve them   +
```

## 4. Contract Stack

### 4.1 Product Intent

The product owner supplies stable capability and Journey IDs, target actor,
starting context, promised outcome, non-goals and trust constraints. The
control plane rejects a case that invents product intent locally.

### 4.2 Content Semantics

Content is modeled as concepts, not strings alone. Each copy node declares:

- concept ID and semantic role;
- scope and hierarchy level;
- whether the concept is introduced, clarified or acted upon;
- a per-scope occurrence budget where repetition can create noise;
- an explicit exception when repetition is required for safety, accessibility
  or separated navigation context.

Lexical similarity is an investigation signal only. A finding requires
concept-level evidence. This catches semantic duplication such as repeating
the same Station-selection idea through title, subtitle, field label and badge,
while allowing the product name in genuinely separate accessibility or shell
contexts.

### 4.3 Information Architecture

Each surface declares exactly one main subject, its parent scope, content rail,
action rail, trust rail, floating layer and recovery layer. Secondary regions
must support the main subject or link to another surface; decorative or
ownerless regions are rejected.

### 4.4 Task And Path Cost

Journeys use a cost vector rather than a universal click count:

```text
commitments       irreversible or externally visible decisions
contextSwitches   route, modal, application or mental-model changes
decisionLoad      choices that require understanding before continuing
interruptions     permission, auth or setup breaks in the primary task
recoveryDebt      user work at risk if the next operation fails
```

Each Journey owns its own budget based on frequency, risk and reversibility.
The evaluator compares vectors component-wise and never converts them to an
averaged score. A high-risk destructive flow may legitimately exceed a
frequent low-risk flow.

### 4.5 State And Recovery

Every material Journey defines reachable visible states and transitions.
Recoverable failure must name:

- preserved input and durable state;
- retry, cancel or alternate action;
- focus/return destination;
- authority readback when outcome is uncertain.

The evaluator rejects terminal-looking success without authoritative evidence
and recoverable failure without a recovery transition.

### 4.6 Action Representation

Every action binds intent, risk and frequency to one representation:

- one primary commitment per surface;
- icon-only only for canonical, repeated, low-risk actions with tooltip and
  accessible label;
- destructive actions are never icon-only;
- the same action keeps one representation across equivalent surfaces;
- option sets use menus, tabs or segmented controls; binary state uses a
  switch/checkbox; numeric input uses the appropriate bounded control.

These are semantic roles. Visual geometry remains owned by UI Identity.

## 5. UI Grammar Binding

`docs/client/common/ui-identity/grammar-bindings.json` is the machine-readable
bridge from semantic roles to shared component roles and platform adapters.
It records:

- action, surface, state and navigation roles;
- allowed component roles;
- required labels, confirmation or recovery properties;
- Desktop and Mobile adapter families;
- source document for the human-readable rule.

The binding does not freeze CSS values, component imports or page-specific
markup. Unknown roles fail closed; module contracts may narrow a binding but
cannot redefine global meaning.

## 6. Prototype Compiler

The compiler is a process boundary, not a code generator:

```text
accepted Experience Contract
  -> Wireflow: nodes, transitions, copy concepts, actions and states
  -> trace validation
  -> UI Grammar binding
  -> high-fidelity prototype
```

High-fidelity work cannot compensate for a missing or failing Wireflow. The
prototype must preserve stable IDs from Product through Evidence. Any
intentional deviation is a contract amendment, not an implementation detail.

### 6.1 Reasoning Kernel Admission

The subordinate [Reasoning Kernel](./reasoning-kernel.md) source-fences the
accepted contract, candidate Journey graph and supplied evidence before high
fidelity. It separates facts, accepted contracts, inferences and unproven
cells; validates trust and recovery projections; and deterministically ranks
eligible findings.

The Kernel does not replace the Contract Stack or Prototype Compiler. Its
`ReviewResult` is one evaluator projection and must bind the same stable
Product, Wireflow and evidence IDs used by the canonical Experience Case.

### 6.2 Comparative Experience Review

[Comparative Experience Review](./comparative-experience-review.md) is a
subsystem of this control plane, not a second design workflow:

```text
frozen Outcome Oracle + Comparison Context
  -> JourneyObservation A + JourneyObservation B
  -> independently reviewed leg evaluations
  -> deterministic paired differential
  -> blind semantic delta review
  -> sealed identity reveal
  -> Peers owner + adopt/adapt/reject/defer review
  -> proposal-only Target Contract projection
```

The shared observation shape contains visible facts, states, actions, recovery
and evidence only. It does not contain Peers UI Grammar or product identity.
The Peers EDX binding is sealed outside both blind legs and becomes readable
only after blind review.

CER distinguishes observed difference, evidence-supported mechanism and
intervention-confirmed causality. Only the last may be called a proven causal
mechanism. Missing comparability, evidence, independent review or current
digest binding remains `UNPROVEN`.

## 7. Evidence Harness

### 7.1 Evidence Levels

- `L1_CONTRACT`: source paths, IDs, grammar bindings and reachable state map.
- `L2_VISUAL`: inspected renders for required viewport, theme, content and
  state cells.
- `L3_DYNAMIC`: real transitions, recovery, input preservation, focus, touch
  and reduced-motion paths.
- `L4_RUNTIME`: semantics, assistive technology, contrast, target size,
  performance and exact runtime cells.

The harness validates metadata, source binding and coverage. It cannot infer
visual quality from artifact existence. Missing cells remain `UNPROVEN`.

### 7.2 Independent Review Boundary

The evaluator returns:

```text
changes-required | ready-for-independent-review | unproven
```

It never returns `passed`, updates a contract, changes a fixture expectation or
marks an evidence cell accepted. A reviewer must be different from the
contract, candidate, evidence and expectation authors for an acceptance
decision. Review receipts bind all input digests and are validated separately;
the evaluator never creates them. Stable author and reviewer IDs come from the
active workflow and are checked for non-overlap. Canonical digests bind the
case, contract, candidate, evaluator result and complete receipt. This boundary
provides deterministic attribution and stale-input detection without requiring
users or Agents to provision cryptographic keys.

## 8. Components

All components are pure, process-local functions invoked by the CLI. They have
no background lifecycle, concurrency, network, persistence or mutation owner.

| Component | Inputs | Outputs | Dependencies | Source access | Forbidden behavior |
|---|---|---|---|---|---|
| Contract validator | case JSON | typed case or schema error | schema module | read explicit case only | infer product meaning, repair input |
| Semantic validator | concepts, copy nodes | `ED-SEM-001` findings | validated case | none | judge prose taste or edit copy |
| IA validator | surface contracts/candidates | `ED-IA-001` findings | validated case, grammar | read grammar | infer pixel layout |
| Path validator | accepted action contracts, states, steps | derived vector and `ED-PATH-001` | validated case | none | trust candidate aggregate cost, use universal threshold |
| State validator | taxonomy, state graph, requirements | `ED-STATE-001` findings | validated case | read grammar state roles | invent backend truth or transitions |
| Action validator | action contracts/candidates | `ED-ACTION-001` findings | validated case, grammar | read grammar | style components or redefine grammar |
| Grammar validator | grammar JSON, candidate roles | `ED-GRAMMAR-001` findings | schema module | read canonical grammar only | accept unknown roles |
| Trace/drift detector | accepted trace, candidate trace | `ED-TRACE-001`/`ED-DRIFT-001` | validated case | none | amend either trace |
| Evidence matcher | requirement cells, evidence records | exact matches and `ED-EVIDENCE-001` | digest helper | verify explicit artifact paths | inspect visuals automatically or relabel evidence |
| Calibration runner | fixture directories | coverage and expectation mismatch | evaluator | read fixtures and grammar | author expected findings, consume holdout |
| Review receipt validator | case/result/receipt digests | valid receipt or independence error | digest helper | read explicit receipt | create receipt or approve findings |
| Reasoning Kernel | accepted contract, Journey graph, source fence | source-bound ReviewResult and ranked findings | review-result schema | read explicit package and source blobs | define Product truth or admit high fidelity |
| Comparative schema validator | Oracle, Context, observations, leg results and pair | closed addressed package or stable error | canonical digest helper | read explicit package root only | infer missing product meaning or repair input |
| Comparative evaluator | independently reviewed pair | assertion differentials, path costs and earliest divergence | comparative schema | read blind legs only | read IdentityMap or assign Peers owner |
| Blind delta validator | paired evaluation and blind report/review | current accepted blind result or finding | comparative evaluator | read blind artifacts only | reveal brand, owner or disposition |
| Disposition validator | blind result, IdentityMap, current Peers EDX binding | reviewed CausalDelta | EDX evaluator/review validation | read identity only after blind acceptance | mutate Product contract |
| Target projector | accepted adopt/adapt decisions | digest-bound Target Contract proposals | disposition validator | none | approve or apply proposals |
| Finding router | rule catalog findings | owner-grouped projection | rule catalog | none | patch downstream symptoms |

The CLI owns process exit and serialization only. Validators do not execute
commands, import Skills, read Git history or write artifacts.

## 9. Allowed And Forbidden Relationships

Allowed:

- Product Design writes product and experience contracts.
- Prototype Design consumes accepted contracts and produces Wireflow/evidence.
- UI Identity supplies grammar bindings.
- Review and Quality consume findings and evidence readiness.
- CER consumes accepted Product Journey semantics and externally produced
  evidence, then returns reviewed proposal deltas to Product ownership.

Forbidden:

- Evaluator edits or approves its own input.
- Prototype defines a new product Journey or business authority.
- Skill duplicates the canonical contract stack or UI Grammar.
- Screenshot-only evidence proves dynamic, accessibility or runtime claims.
- A negative fixture alone creates a universal rule.
- High-fidelity implementation starts while a required contract conflicts.
- Candidate-authored aggregate cost or verdict is treated as authority.
- Calibration expectations are derived from the same evaluator output.
- Holdout/blind cases are read by the calibration runner.
- A reference leg consumes Peers UI Grammar or is treated as a Peers Product
  contract candidate.
- IdentityMap, Peers EDX binding, owner or disposition appears in a blind leg
  or pre-reveal delta.
- A supported mechanism is relabeled intervention-confirmed without exact
  intervention evidence.
- Target projection mutates an active Product / Client contract.

## 10. Rule Catalog And Failure Semantics

`rules.json` is the canonical machine source for rule ID, severity,
disposition, exit behavior and default owner. The table below is a
human-readable projection and is validated against that file.

| Condition | Rule/code | Severity | Disposition | CLI exit |
|---|---|---|---|---|
| Missing/invalid layer or unresolved reference | `ED-CONTRACT-001` | blocking | `changes-required` | 1 |
| Concept budget exceeded without legal exception | `ED-SEM-001` | blocking | `changes-required` | 1 |
| Main subject/region ownership invalid | `ED-IA-001` | blocking | `changes-required` | 1 |
| Derived path vector exceeds Journey budget | `ED-PATH-001` | blocking | `changes-required` | 1 |
| Required state, recovery or readback missing | `ED-STATE-001` | blocking | `changes-required` | 1 |
| Action representation illegal or inconsistent | `ED-ACTION-001` | blocking | `changes-required` | 1 |
| Unknown grammar role/adapter | `ED-GRAMMAR-001` | blocking | `changes-required` | 1 |
| Required trace link incomplete | `ED-TRACE-001` | blocking | `changes-required` | 1 |
| Required evidence cell has no exact current match | `ED-EVIDENCE-001` | unproven | `unproven` | 2 |
| Candidate differs from accepted Journey trace | `ED-DRIFT-001` | blocking | `changes-required` | 1 |
| Calibration class/expectation missing | `CALIBRATION_INCOMPLETE` | blocking | command failure | 1 |
| Receipt author overlaps an input author or digest is stale | `INDEPENDENT_REVIEW_REQUIRED` | blocking | review invalid | 1 |

Disposition precedence is deterministic:

1. any blocking finding -> `changes-required`;
2. otherwise any unmatched evidence requirement -> `unproven`;
3. otherwise -> `ready-for-independent-review`.

Warnings may add context but never change precedence. Schema/fixture/review
receipt command errors are not findings and always exit non-zero.

Validation is deterministic and side-effect free. Invalid input produces a
non-zero exit and structured error; it never rewrites the input.

## 11. Quality Gates

| Gate | Claim |
|---|---|
| `EDX-G01` | Architecture docs, module registry and grammar source validate |
| `EDX-G02` | Schema, semantic, IA, path, state, action, trace and drift tests pass |
| `EDX-G03` | Every enforceable rule has positive, negative and boundary calibration |
| `EDX-G04` | Product/Prototype/Quality skills reference the canonical control plane |
| `EDX-G05` | Known semantic-redundancy and Lark contract-drift regressions are detected |
| `EDX-G06` | CER positive/negative/boundary calibration plus source tests prove paired binding, blind/reveal separation, causal levels and proposal-only target projection |

These gates prove the control plane's source behavior. They do not prove a
future design is usable or a production UI is ready.

## 12. Proposed Event-Aware Transition Binding

> **Status**: accepted architecture; source implementation subject to independent review
> **Decision family**: EDX-EVT-D01..04
> **Date**: 2026-12-09
> **Owner**: Experience Design
>
> The original independent final review accepted this six-document architecture
> on 2026-12-09. Sections 1-11 retain shared and legitimate synchronous semantics;
> this section governs the event-aware extension at the same owner. Registry
> projection records accepted decisions, not product/runtime/PR admission.

### 12.1 Verified Problem And Scope

The control plane currently assumes that every visible transition is a new
action. A real request can instead have one activation, a pending presentation,
and a later response. Settings can also change on OS return or publication
without a button. The defect is in representation and evaluation, not missing
permission or cancellation authority.

| Claim | Class | Source | Limit |
| --- | --- | --- | --- |
| Case transitions require an action on every edge | verified_fact | `schema.mjs:1366-1401`; data model section 7 | No event/occurrence arm exists |
| Every selected edge incurs action costs and an action-trace entry | verified_fact | `evaluator.mjs:772-909` | Repeating the Retry control miscounts its completion |
| Recovery currently binds one direct action-to-return edge | verified_fact | `evaluator.mjs:628-678` | An intermediate pending phase cannot replace that direct edge |
| Reasoning requires an action fact at every edge's source | verified_fact | `validator.mjs:278-325` | The initiating unknown-state fact cannot be the pending-state activation |
| Ranking increments action distance on every edge | verified_fact | `ranking.mjs:45-87` | Passive response phases appear to be additional actions |
| Settings already refreshes automatically and fences older replies | verified_fact | `apps/desktop/src/services/computerUseControl.ts:138-180,251-283`; [UT-D05](../../domains/agent/modern-chat-agent/unified-tool-contracts.md) | Source is not observed TCC or rendered evidence |
| Authorize accepts captured/current permission-epoch equality and publishes without advancing that epoch; successful background read advances it | verified_fact | `computerUseControl.ts:142-149,255-272` | A response `r+1` would be fictional; generation and pending remain separate |
| SourceFence, CLI and admission currently validate/rank before supplying verified Case links; live loaders accept rules/grammar only | verified_fact | `source-fence.mjs:177,190-232`; `validator.mjs:859,1031`; `schema.mjs:2009`; `experience-design.mjs:360-390`; `admission.mjs:4-6` | Event-aware implementation requires explicit context and changed call order |
| Canonical Case owns multiple disjoint Journey entries, but current Reasoning has one starting graph node | verified_fact | `schema.mjs:1543-1570`; `validator.mjs:224-278`; `ranking.mjs:45-87`; original full149 has nine distinct entries | Collapsing entries contradicts global canonical state mapping; validating only one narrows scope |
| Full149 pending and Settings projections remain incomplete | verified_fact | Original independent review, EXPCUA-R01/R02; [feedback149 Wireflow](../../../../packages/prototypes/desktop/shell/src/computer-use/feedback149-wireflow.md) | Authoring defects remain; no admission |
| Typed causal binding can separate activation from completion | accepted architecture | EDX-EVT-D01 through D04 | Source implementation still requires independent review and product evidence |

In scope: the existing Case/Reasoning schemas, causal graph validation, derived
cost, trace, recovery, source binding and their direct consumers. Out of scope:
production code, cancellation protocol, OS permissions, UI Grammar, evidence
levels, `requiredFor`, Case reduction, Plan/North Star creation, and immutable
holdout or evaluator-snapshot changes. Full149 is a public regression input,
not fresh blind evidence.

### 12.2 Single Ownership And Data Flow

Product/Client contracts own which events and outcomes are legal, identity
scope, publication ordering and required evidence. Experience owns only their
closed design-time representation and deterministic checks. Prototype authors
bind concrete controls, callbacks and state presentations. Runtime/evidence
owners supply actual occurrence identities, acknowledgements and L1-L4 proof.
Independent review decides acceptance; Quality retains calibration/holdouts.

The control-plane data flow is binding-first: closed Case/ReviewResult shape
parse -> explicit repository/package/envelope/manifest/rubric/Case and source
verification -> opaque `VerifiedExperienceContext` -> pure canonical Case
and every-edge Reasoning causal/guard validation -> deterministic ranking and
current evaluation -> independent decision/receipt validation -> fresh-context
final admission. [Integration section 11.1](./integration.md#111-binding-first-api-and-dependency-order)
owns the exact API, private registration and binding-first phase order. This is validation data flow,
not runtime topology or a new workflow diagram.

There is no runtime event broker, new task store, protocol hop or second CLI.
An evaluator traversal token is a proof-local symbol, not a dispatched request
or a durable invocation ID. Source inspection can validate the declared
mechanism; it cannot establish that its runtime condition was observed.

### 12.3 Selected Structure

The exact union and field ownership are in [data-model.md section 18](./data-model.md#18-proposed-event-aware-case-contract).
The original synchronous action arm remains a legitimate atomic
activation/response pair. It is not reinterpreted as a deferred operation.
Triggered arms separately express action start, completion bound to that
start, and an external lifecycle/publication event. Mixing arms is invalid.
No completion owns an action tuple or may dispatch another effect.

Every path reaching a completion must carry the live token of its named
initiator with the same identity binding. The completion consumes that token.
A repeated activation after settlement creates a fresh token and incurs its
own cost; a duplicate while live is invalid. Identity is not inferred from
control label, conversation alone, graph reachability or a newer resource.
Settings facts and request liveness remain separate dimensions of the visible
state, including when newer OS facts win before an older request finishes.
Publication is source-backed captured-epoch equality, not an invented response
revision. Authorize capture advances the current fence, its equal-current
reply publishes without advancing it, and a successful background publication
advances the fence and supersedes live captures. A superseded completion
settles only its same-generation occurrence and retains current facts.
Foreign generation never publishes or settles a successor.

Every behavior edge in a Case-bound event-aware Reasoning graph maps to one
canonical transition, including synchronous actions. A global endpoint map
preserves canonical state/identity/pending/outcome lineage through joins.
Unmapped old-shaped Retry shortcuts cannot bypass a canonical async lifecycle.
The same Case-bound result has a closed per-Journey root arm with an exact
inventory of all original Case Journeys and actual entry states. Each root
initializes independent empty live/guard slots and expands only its canonical
Journey. No aggregate action, combined user Journey, synthetic entry/link or
cross-Journey behavior/recovery is added. Total state/transition/outcome
coverage precedes global ordering and whole-Case admission.
Synchronous-only packages retain their exact original arm and standalone
validation behavior; they do not acquire an implicit Case binding.

### 12.4 Bounds, Failure And Quality

The verifier explores `(state, live-start set, guardEnvironment)`
configurations, not arbitrary user histories. Source-backed capture slots
have finite absent/equal-current/superseded/foreign-generation classes; capture,
advance, retain and generation-end updates follow the original owner.
Outcome applicability is evaluated in that environment, so contradictory
freshness branches never count as valid routes. Event-aware graphs are
limited to 256 states, 1024 transitions, 16 start definitions, eight
simultaneously live starts and 65,536
reachable configurations. Exceeding a limit is a structured non-admitting
graph error, never truncation or a successful prefix. The configuration bound
includes guard valuations and source-only capture/update closure across
**all** roots. State/transition/start-definition budgets also cover the total
result, never separately multiplied components. Eight live starts is the
maximum per reachable configuration. These are
proposal implementation budgets, not new product limits or evidence thresholds.

Selected success paths remain contiguous and acyclic and settle every started
operation. Supporting recovery may revisit a visible unknown state after a
completion, then activate Retry again. Event-only cycles are permitted only
for contract-declared recurring publication/lifecycle observation; they cannot
consume a missing token, repeat a completion, perform an effect, or manufacture
success. The verifier proves possible legal outcomes and complete branches,
not eventual network response or OS scheduling fairness.
Each actual entry has zero path distance without a fabricated edge. The
validated union of states is ordered by minimum own-root activation/phase
distance then existing explicit/source/ASCII ties, with one global ordinal
and candidate ledger. This ordering introduces no Journey weight, runtime
chronology or cross-root path. Original authority/`requiredFor` remain one
whole-Case boundary, not independent admission of clean components.

Existing EDX-G01/G02/G03/G04/G05 cover the corrected contracts, graph/cost
regressions, positive/negative/boundary fixtures, thin consumers and known
failure detection. EDX-G06 protects comparative integration without changing
its independent observation contract. Required challenges are enumerated in
[integration.md section 11](./integration.md#11-proposed-event-binding-integration).
Code, source tests, visible samples and original authority evidence are
different gates. No source-only check clears full149's authority or native
`UNPROVEN` cells.

### 12.5 Consequences

The design removes the false choice between duplicating an action and hiding
pending. It also increases validation work: topology alone is insufficient,
source contracts and causal tokens must agree, and all direct consumers need
arm-aware handling. Bounded configuration exploration can reject a graph that
is too complex to prove. Such rejection remains explicit; it does not justify
dropping a required branch or widening limits merely to admit PR7.

The IO context owner and pure consumers must change together: no ranking
before binding, context-free nested revalidation, validator/SourceFence import
cycle or ambient current Case. Historical addressed integrity is separate
from current reevaluation; drift only makes the latter unproven.
Synchronous cases keep their existing serialized shape and meanings. One
closed evaluator handles every arm; there is no fallback evaluator, alias,
compatibility mode or bulk rewrite of immutable fixtures.

### 12.6 Source-Model Correction

**Status: accepted architecture amendment, 2026-12-10.**
The same original independent reviewer accepted ready digest `537795fb...`
and the separately bound immediate-handler analysis. Original acceptance and
frozen expectations remain unchanged; implementation review is separate.

Two verified source facts require a narrower separation of inputs and state:

| Claim | Class | Source | Consequence |
| --- | --- | --- | --- |
| Reconcile captures both task and permission fences; they guard different updates | verified_fact | `computerUseControl.ts:141-160` | A single captured channel cannot honestly represent the complete read |
| Authorize errors are current-only diagnostics with no facts publication/epoch increment | verified_fact | `computerUseControl.ts:255-282` | `none` must support the actual equality guard, not imply an unguarded stale error |
| A pending read may deliver after Authorize settles | inference | Await at `:146`, independent permission action at `:255-282` | Raw payload class must resolve to the current context's exact presentation |
| Independent channel arrays and explicit raw-to-presentation mapping | accepted_decision | [data model section 19](./data-model.md#19-delivery-and-independent-fence-correction) | One bounded model, no singular decoder or relaxed target comparison |

The source remains with its existing client owner. Experience only validates
its representation. Capture belongs to one read, even with two fences;
external delivery retires only that read, and completion settles only its
initiating occurrence. Task and permission advances affect independent capture
relations. No error is called permission publication and no delivery creates
a new action or synthetic control.

Raw results are finite contract inputs. The current source state and actual
captured relations select one literal presentation outcome. Missing or
ambiguous raw projection rejects; every required state and edge remains in
the whole Case. This increases authored branch detail but avoids inventing
payloads from outgoing graph labels. Limits, root independence, all-path
completion checks, exact authority evidence and source-first API order stay
unchanged.

Verification challenges delayed pending-to-settled reads, fresh and
stale diagnostics, the three source-possible incoming pairs and unsupported
converse, absent/duplicate
raw projection, and duplicate channel advances. Acceptance does not imply
full149 readiness. The capture-free task-status handler advances only at its
atomic matched delivery, not an interleavable read initiation. The same event
fields and every live consumer integrate atomically; no singular path remains.
