# Experience Design Control Plane - Integration

> **Status**: active
> **Version**: v1.3
> **Created**: 2026-10-18 | **Updated**: 2026-10-22
> **Owner**: Developer Experience / Product Design

---

## 1. Existing Source Mapping

The table below is the active integration. Architecture, client methodology,
UI Grammar, Rule Catalog, evaluator, calibration, review validation and the
three Skill consumers are one source cut.

| Existing source | Retained responsibility | Target integration |
|---|---|---|
| `pt-product-design-methodology` | Product thesis, Journey, visible state, acceptance | Produces the Experience Contract layers and path budgets |
| `ux-design-methodology.md` | Case-to-contract diagnosis | Delegates prospective interaction design to the new methodology |
| `ui-identity/*` | Visual, spatial, interaction and accessibility truth | Owns machine-readable grammar bindings |
| `pt-prototype-design` | Runnable prototype and L1-L4 evidence | Requires traced Wireflow and evaluator run before high fidelity |
| `pt-quality-check` | Evidence aggregation | Reports experience findings and missing review/evidence cells |
| `pt-github-review` | Final review judgment | Consumes findings; no new merge authority is introduced |

No existing Skill or contract is replaced. The integration removes implicit
ownership gaps between Product and Prototype.

## 2. Product Design Integration

For material UI, Product Design additionally emits:

1. content concept inventory and per-scope occurrence budgets;
2. surface main-subject and region contract;
3. Journey path cost budget;
4. state/recovery/readback requirements;
5. semantic action roles;
6. required evidence levels.

These fields are product semantics, not implementation sequencing. Product
review must resolve conflicts before architecture or prototype work proceeds.

## 3. Prototype Integration

Prototype Design follows:

```text
accepted Experience Contract
  -> author Wireflow candidate
  -> run deterministic evaluator
  -> remediate blocking findings
  -> independent Wireflow review
  -> bind UI Grammar
  -> implement high fidelity
  -> collect L1-L4 evidence
  -> rerun evaluator and independent craft review
```

The prototype README records the case path, findings artifact and exact
`UNPROVEN` cells. A screenshot path without inspection metadata is not evidence.

## 4. UI Identity Integration

UI System 的 [Quiet Internet 风格北极星](../../platform/client/ui-system/prototype/README.md)
为当前 Draft V2：统一 Shell 下的风格指导、主入口、内容/对话和设置样板。
它只作为高保真设计输入；未获用户确认前，不修改 active token、不替换生产消费者。
130项目录、使用合同、可运行样本和证据边界见 [UI System](../../platform/client/ui-system/README.md)。

The JSON grammar binding is reviewed with the human-readable UI Identity
documents. Its roles are stable semantic names, not library component names.

Module UI contracts may:

- narrow allowed roles;
- select one allowed platform adapter;
- require additional confirmation or evidence.

They may not:

- change the meaning of `primary`, `destructive`, `recovery` or trust roles;
- introduce an unregistered action representation;
- silently relax accessibility or evidence requirements.

## 5. Review And Quality Integration

Quality evidence for material UI records:

- case path and source digests;
- evaluator disposition and findings;
- source-fenced `ReviewResult`, primary Finding tuple and scoped unproven cells;
- calibration suite status;
- independent review status;
- L1-L4 cells run and not run;
- contract drift status;
- product/runtime non-claims.

Zero deterministic findings means only `ready-for-independent-review`.

Final `review-admission` requires the same explicit repository, package,
envelope, case, manifest and rubric arguments as `review-verify`; it recomputes
their current links and source bytes. A prior validation cannot be reused as
freshness authority. Calibration promotion also validates the reciprocal blind
chain when invoked separately from `check`.
`pt-github-review` remains the final code-review owner.

The Reasoning Kernel is invoked by the same canonical CLI and consumes the
same accepted Experience Case. It must not maintain a second Product contract,
UI Grammar, Rule Catalog or Skill-level admission procedure. Quality owns fresh
holdout sealing, exposure, scoring and retirement; the evaluator owns only
deterministic validation and findings.

## 6. Finding Routing

| Rule | Default owner |
|---|---|
| `ED-CONTRACT-001` | Product or architecture source owner |
| `ED-SEM-001` | Content/Product |
| `ED-IA-001` | Product information architecture |
| `ED-PATH-001` | Product Journey |
| `ED-STATE-001` | Product state owner; runtime owner if authority is missing |
| `ED-ACTION-001` | Product interaction contract |
| `ED-GRAMMAR-001` | UI Identity |
| `ED-TRACE-001` | Prototype compiler |
| `ED-EVIDENCE-001` | Evidence/runtime owner |
| `ED-DRIFT-001` | The owner of the accepted contract, never the downstream symptom |

## 7. Known Regression Integration

The initial calibration set includes:

- semantic repetition in Mobile Station entry: repeated product/Station
  concepts across brand, title, subtitle, field and status;
- Lark connection drift: accepted direct-scan Journey versus prototype
  Dialog/Tab/form steps;
- positive and boundary controls that preserve legitimate brand,
  accessibility and safety repetition.

These are calibration fixtures, not the future blind acceptance set.

## 8. Cutover

Atomic cutover requires:

1. architecture and client methodology accepted;
2. grammar binding and evaluator landed together;
3. calibrated fixtures passing;
4. Product, Prototype and Quality Skills pointing to the canonical source;
5. known regressions detected;
6. no second active rule table in Skills or evaluator code.

Only after all six conditions hold may the architecture registry add the
evaluator source path, Skill consumers and `experience.design.evaluate`
capability. The current registry contains that capability because the canonical
CLI, calibration fixtures, digest-bound review validation and all three consumers
land together. `experience-design.mjs check` is the source-only cutover check.

Rollback is a VCS revert of the atomic source change. No compatibility mode or
dual evaluator is retained.

Tomorrow's real Peers/user examples remain outside calibration. Their first
blind result must be content-addressed and frozen before an independent review
or any promoted calibration case is created.

## 9. Comparative Review Integration

Product Design invokes CER only after a bounded Journey and product thesis
exist. Benchmark discovery may propose an Oracle amendment, but paired
evaluation begins only after Product freezes the Outcome Oracle and Comparison
Context.

Prototype / runtime / browser owners produce evidence. CER tooling only reads
explicit metadata and artifacts:

```text
Product: Oracle + Context
  -> Evidence owner: Observation A/B + ledgers
  -> CER: Leg validation + paired evaluation
  -> Independent blind review
  -> Identity reveal
  -> Independent Product disposition review
  -> Target Contract proposal
  -> Product acceptance
  -> existing ExperienceCase / Prototype / Quality lifecycle
```

The reference leg never consumes Peers UI Grammar. The Peers leg binds its
current EDX case/result/review only after blind review, so CER can classify
product-contract absence, candidate drift, implementation gap and platform
adaptation without leaking identity into materiality.

Quality runs CER calibration as part of the canonical source check. Calibration
proves schema and failure behavior only. Framework incremental value requires a
separate Quality-owned sealed A/B and remains `UNPROVEN` until that evidence
exists.

## 10. External Calibration Sources

External evidence informs the design but does not own Peers contracts:

- Figma MCP and Code Connect: structured design context and component binding;
- Vercel v0 Design System Skills: reusable design-system instruction;
- Anthropic evaluator-optimizer: explicit evaluator/producer separation;
- Nielsen Norman Group wireflows: task flow before visual detail;
- Storybook, Playwright and WCAG 2.2: state, interaction and accessibility
  evidence.

References are evidence inputs only. The repository contracts and Peers
product intent remain authoritative.

## 11. Proposed Event-Binding Integration

> **Status**: accepted architecture, EDX-EVT-D01..04
> **Date**: 2026-12-09
>
> This section inventories the accepted owner correction, not an execution Plan
> or a new approval flow. Sections 1-10 retain shared and synchronous contracts.
> No code, production surface, Case, `requiredFor` or historical evidence is
> changed by authoring this proposal.

### 11.1 Binding-First API And Dependency Order

The current-source API is owned by the existing `source-fence.mjs`:

```ts
type VerifiedContextInputs =
  | {
      kind: "case";
      repoRoot: string;
      casePath: string;         // explicit absolute current/contained Case path
      ruleCatalogPath: string;  // explicit current source files
      grammarPath: string;
      evaluatorVersionDigest: Digest;
    }
  | {
      kind: "review";
      repoRoot: string;
      packageRoot: string;
      runEnvelopePath: string; // these four paths are package-relative
      casePath: string;
      manifestPath: string;
      rubricPath: string;
      parsedResult: ReviewResultStructure;
      ruleCatalogPath: string;
      grammarPath: string;
      evaluatorVersionDigest: Digest;
    };

type VerifiedExperienceContext = Readonly<{
  repoRoot: string;            // resolved actual root, never ambient cwd
  sourceHead: string;          // independently read from that root
  evaluatorVersionDigest: Digest;
  ruleCatalog: RuleCatalog;
  grammar: Grammar;
  ruleCatalogDigest: Digest;
  grammarDigest: Digest;
  caseInput: Readonly<{
    id: StableId;
    path: string;
    byteDigest: Digest;
    format: "experience-case-json" | "source-backed-markdown";
    canonicalDigests?: { case: Digest; contract: Digest; candidate: Digest };
    value: ExperienceCaseStructure | string;
  }>;
  packageBinding?: Readonly<{
    packageRoot: string;
    evaluationBinding: EvaluationBinding;
    reviewResultDigest: Digest; // exact structurally parsed result for this call
    inputPaths: {
      runEnvelopePath: string;
      casePath: string;
      manifestPath: string;
      rubricPath: string;
    };
  }>;
  sourceIndex: VerifiedSourceIndex; // complete bytes, digests and line ranges
}>;                              // opaque, non-serializable owner provenance

type VerifiedSourceIndex = ReadonlyArray<Readonly<{
  path: string;
  sha256Digest: Digest;
  bindingDigest?: string;      // declared git-sha1/SHA-256 blob digest, if bound
  lineCount: number;
  text: string;               // read-only source text; original bytes kept private
}>>;

function loadVerifiedExperienceContext(
  inputs: VerifiedContextInputs,
): VerifiedExperienceContext;
```

This is an identity/source context, not an accepted Case or a causal success.
Only this IO owner mints it after verification. Raw Case values, caller
`ok:true`, serialized contexts and manually assembled context-shaped objects
are not valid substitutes. Registration is private to `source-fence.mjs` and
occurs only after its complete IO verification. There is no exported context
mint or generic registrar. `canonical.mjs` retains the shared consuming
verification APIs and exact digest matching, consulting the IO owner's pure
identity check without rereading files or invoking an IO callback. Context reuse is restricted to
the same exact Case/result inputs, rules/grammar, evaluator source version and
repository/package identity in one evaluation. No ambient cache or mutable
global current-Case slot is introduced.

The verification phase order is:

1. `schema.mjs` / `review-result-schema.mjs` / the structural part of
   `validator.mjs` parse closed field sets and primitive references. They do
   not call ordering, candidate eligibility, causal validation or admission.
   A shape-only parse has no successful evaluation/ranking summary.
2. `source-fence.mjs` reads explicit repo/package inputs, verifies actual
   HEAD, envelope/manifest/rubric/selected-Case bytes and linked inventories,
   computes canonical digests, and verifies every cited source and range.
   It reads rules/grammar from their explicit paths and recomputes the
   control-plane source version from the actual repo root; supplied version
   or catalog digests are expectations, not trusted verification outputs.
   Case-only inputs verify their exact Case bytes and event sources directly;
   review inputs additionally require the original full EvaluationBinding.
   EventSourceRef SHA-256 and EvaluationBinding's declared blob algorithm are
   recomputed from the same original bytes; their paths/inventories must agree.
   Its `verifyPackageLinks` uses structural Case parsing and canonical
   digest primitives, **not** the live semantic Case validator.
3. The IO owner returns the immutable context. `schema.mjs`'s
   `loadExperienceCase(path, {ruleCatalog, grammar, context})` and
   `validateExperienceCaseValue(value, {..., context})` require exact context
   matching for event-aware live validation and return the semantically
   validated Case with that context. They never construct it themselves.
4. `evaluator.mjs` and `validator.mjs` consume the same context and validated
   Case. Pure all-path/guard validation derives a canonical causal graph.
   `validateReviewResult(result, {context})` resolves **every** mixed-graph
   edge and the exact per-Journey root inventory against that Case before
   reachability, recovery or eligibility. Each root starts independently with
   empty live/capture/outcome slots and source-backed current generation;
   every node/edge/recovery path stays within its canonical Journey.
5. `ranking.mjs` consumes only that validated causal graph for event-aware
   ordering. It cannot derive a valid event graph from raw labels or run a
   pre-binding ranking path. Ledger, primary/secondary and checked-state
   summaries are recomputed from the same graph/context, including the total
   union of root-reachable states, not one selected component.
   Causal registration is private to `event-model.mjs` and occurs only after
   complete canonical mapping and analysis. Its consuming check also verifies
   the original context and proof-input integrity; supplied graphs, distance
   Maps, copied analyses and caller-created tokens cannot register themselves.
6. `validateIndependentReviewDecision(result, decision, {context})` and
   `validateReviewReceipt(receipt, {loadedCase, result, context})` bind the
   same current evaluation and original author/reviewer separation.
7. `admission.mjs` reacquires the context from explicit source inputs on
   **every final admission**, validates Case/Reasoning before the independent
   decision, then applies the original verdict/evidence/`requiredFor` rules.
   A previous verification summary is not final admission authority.

SourceFence no longer calls semantic `validateReviewResult` before package
verification. Its existing `validateSourceFence` entrypoint composes
the context loader followed by semantic validation and returns its existing
summary; it does not create a second evaluator. Schema/source primitives have
no dependency on SourceFence. Validator/ranking have no repository/package IO
or SourceFence dependency. CLI, calibration, current reevaluation and admission
are composition owners that call the IO boundary first, then pure consumers.
This corrects the current pre-binding order without introducing a
SourceFence -> validator -> SourceFence cycle.
Rules/grammar path defaults are resolved by the CLI composition owner from
the explicit repo root, with existing `--rules` / `--grammar` overrides
forwarded. They never come from cwd. Context outputs supply the loaded sources
to every nested consumer; independent preloaded values must match their
digests. No additional CLI command or source-authority field is introduced.

Standalone `review-validate` keeps the exact synchronous-only behavior.
For event-aware results it requires the **existing** explicit `--repo-root`,
`--package-root`, `--run-envelope`, `--case`, `--manifest` and `--rubric`
options, invokes the context loader, then semantic validation. Missing any
input fails with `EDX_BINDING_INVALID`; no shape-only success, skipped source
check or new command is offered. An event-aware canonical Case or any
trigger/`caseTransitionId` edge or closed `case-journey-graph` arm selects
Case-bound mode; a caller cannot
downgrade it to synchronous mode. `review-verify` and `review-admission` use
the same order and inputs, without their current pre-fence validation.
Case `validate`, `evaluate` and `validate-review` require explicit `repoRoot`
for event-aware input; their synchronous source defaults remain unchanged.

### 11.2 Exact Impacted Consumers

The implementation uses `tooling/scripts/experience-design/event-model.mjs`
as a pure helper inside this existing module for the closed union, bounded
guarded traversal, recovery chains and Case-to-Reasoning mapping.
`canonical.mjs` owns the shared consuming verification APIs and pure integrity
digests. Context registration is private to the IO owner `source-fence.mjs`;
causal registration is private to the canonical mapped-graph validator in
`event-model.mjs`. Both consuming checks detect mutation of catalog Maps and
proof inputs. These modules import consuming checks across their existing
boundaries; no validation runs during module initialization, and semantic
validation never calls back into IO. The phase order above, rather than an
import-graph claim, defines the binding-before-semantics obligation.
`source-version.mjs` includes the event helper. No event helper owns IO,
Product authority, storage or another runtime.

Paths below are relative to `tooling/scripts/experience-design/` unless shown
otherwise. The inventory includes direct field consumers and boundaries that
load, bind or serialize their results.

| Current path | Required integration after acceptance |
| --- | --- |
| `schema.mjs` | Separate structural parsing from live semantics; explicit context at both loaders/value validator; closed arm/source/identity/outcome/pending/trace totality |
| `evaluator.mjs` | Require matching context before guarded all-path occurrence checks, cost/recovery/authority resolution and off-path effect/drift checks |
| `validator.mjs`, `review-result-schema.mjs` | Closed Case-bound root arm, total Journey/state/transition inventory, no cross-root behavior/recovery; exact mapping for every mixed-graph edge |
| `ranking.mjs` | Consume all validated root-reachable configurations, settle minimum local activation/phase distances, then deterministic global ordinals/ledger; no root-order weights |
| `source-fence.mjs` | Sole context loader; verify whole package/Case/source links before semantics; collect source locations from every root/component, not selected branches |
| `evidence.mjs` | Retain exact requirement/assertion/state/profile/source matching and observed L3/L4 minimums; no inference from a causal token |
| `canonical.mjs`, `source-version.mjs` | Existing canonical bytes/digests; all changed executable owners are already in `CONTROL_PLANE_SOURCE_FILES` |
| `experience-design.mjs` | Explicit context first at all live validate/evaluate/review/compare-current paths; existing commands, serialization and stable errors |
| `review-receipt.mjs`, `admission.mjs` | Same context and current evaluation at receipts; fresh IO/context before final decision/admission; authority and `requiredFor` unchanged |
| `calibration.mjs` | Context loader before both validation-error and evaluate fixtures; new independent public expectations, existing synchronous expectations retained |
| `holdout.mjs` | Thread explicit current context only through `currentEvaluation`; historical addressed integrity never uses the current source fence |
| `comparative-review.mjs` | `validateCurrentPeersBinding` verifies addressed artifacts then current Case context before loading/evaluating and validating its receipt |
| `comparative-schema.mjs`, `comparative-evaluator.mjs`, `comparative-calibration.mjs` | Independent blind observations have their own action-bearing graph/cost; regression-protect, do not silently reinterpret their schema or fake observed passive controls |
| `comparative-test-fixture.mjs`, `test-fixture.mjs` | Keep genuine synchronous builders unchanged; new public async examples use the same owner, not a PR7-specific kernel |
| `tooling/skills/pt-product-design-methodology/SKILL.md` | Produce accepted event/outcome and trace requirements, not fabricated actions |
| `tooling/skills/pt-prototype-design/SKILL.md` | Bind actual activation, pending and completion/external events; preserve declared evidence obligations |
| `tooling/skills/pt-quality-check/SKILL.md` | Report current source/evaluator/independent review and each unproven cell; no alternative admission |
| `docs/client/common/interaction-design-methodology.md` | Reference the canonical event model after acceptance rather than duplicating it |
| `docs/architecture/engineering/experience-design/reasoning-kernel.md`, `review-kernel-layout.md`, `review-kernel-integration.md` | Update accepted graph/ordering description and source projection in the same implementation; no second component |
| `docs/architecture/engineering/architecture-governance/architecture-modules.json` | Project accepted EDX-EVT decision IDs at the existing module; preserve owners, capability IDs, paths and dependencies |
| `tooling/scripts/architecture/module-governance.mjs`, `module-governance.test.mjs` | Consume the updated accepted registry/docs; no draft-as-active declaration |

Existing tests requiring direct coverage are `schema.test.mjs`,
`evaluator.test.mjs`, `evaluator-regression.test.mjs`,
`graph-regression.test.mjs`, `review-result-schema.test.mjs`,
`ranking.test.mjs`, `validator.test.mjs`, `source-version.test.mjs`,
`evidence.test.mjs`, `review-receipt.test.mjs`, `review-result-cli.test.mjs`,
`integration.test.mjs`, `calibration.test.mjs`, `holdout.test.mjs`,
`holdout-regression.test.mjs`, and
`comparative-{schema,evaluator,review,calibration,cli}.test.mjs`.
Existing assertions stay effective; only new public event-aware fixtures need
the new arm fields. No bulk migration is justified by extending a valid union.

Full149's external `experience-cua-repaired/author-package.mjs`, Case and
ReviewResult are later author consumers, not part of the Kernel's source.
They must retain the original independent findings and full evidence scope
while re-authoring a truthful pending/conditional chain after implementation.
`feedback149-wireflow.md`, `computerUseControl.ts`,
`ComputerUseSettingsSection.tsx` and `ComputerUseSurface.tsx` are source
evidence/behavior owners, not targets for this infrastructure correction.
The field inventory does not authorize production changes.

The exact live call sites requiring context threading are:

| Current caller / location | Proposed sequence and context |
| --- | --- |
| `schema.mjs:1840,2009` value validator / loader | Event-aware input requires the already verified context; exact Case digest match before semantics |
| `source-fence.mjs:102,177,190-232` package links / SourceFence | Shape parse -> complete linked digest/source IO -> context -> semantic Case/ReviewResult; delete pre-binding validation |
| `evaluator.mjs:1014` public evaluator | Matching context + validated Case before guarded paths, costs, recovery or current result |
| `validator.mjs:224,859,1031` graph / result / independent decision | Closed roots -> exact whole-Case inventory/mapping -> per-root causality -> global ranking/decision; no nested context-free validation |
| `experience-design.mjs:107-135` `loadInputs`, `validateCase`, `evaluateCase` | Resolve explicit event repo root and rules/grammar/version -> context loader -> Case loader -> evaluator |
| `experience-design.mjs:360-369,471` result validation / verification dispatch | Existing options -> context loader for event mode -> result validator; no pre-fence ranking |
| `experience-design.mjs:373-378` review admission | Explicit review inputs -> final admission's fresh context; decision parsing alone grants nothing |
| `experience-design.mjs:381-409` `validateReview` | Case context -> Case loader -> current evaluator -> exact supplied result digest -> same-context receipt |
| `experience-design.mjs` comparative disposition/target dispatch | Forward explicit current repo root/rules/grammar/version to `validateCurrentPeersBinding`, distinct from blind package roots |
| `admission.mjs:4-6` `evaluatePrototypeAdmission` | Fresh review context before Case/result and decision validation; no decision-before-fence path |
| `review-receipt.mjs` `validateReviewReceipt` | Context/loadedCase/current-result match before current receipt acceptance; historical receipt validation stays separate |
| `calibration.mjs:256,288,311` validation-error / ordinary fixtures | Explicit fixture path and repo root -> same context loader -> live loader/evaluator; expected structural errors remain observable |
| `holdout.mjs:309-310` `currentEvaluation` | Explicit addressed Case path, current repo root/rules/grammar/version -> context -> live value validator/evaluator; source drift returns current `unproven` only |
| `comparative-review.mjs:667,671,685` current Peers binding | Contained artifact bytes/digests -> current Case context -> live loader/evaluator -> same-context receipt |

Current-only wrappers must carry the context to their nested consumers, not
merely verify it at entry and call an unchecked validator underneath.
Direct event-aware library callers without context fail closed. Shared source
and digest helpers may be pure; an unverified caller-supplied Case cannot
become a context by passing its own digest. Tests must spy on call order as
well as output: no event-aware ranking/eligibility runs before context and
canonical causal validation at any listed path.
The new graph arm stays inside `ReviewResult.journeyStateGraph`; no additional
CLI, Case file, module, partial receipt or per-component admission is added.
Existing single-entry synchronous-only inputs retain their exact field shape.
All consumers walking graph states/edges, source locations, checked states,
recovery or candidate ledgers must handle the complete root inventory and
total bounds, including direct `orderJourneyStates`/`recomputeCandidateLedger`
callers and final decision summaries. A virtual behavior edge cannot be used
to reuse the old BFS. Accepted trigger/cost semantics stay per original
Journey; global ordinal order is review order, not combined user chronology.

Historical `historicalCase`, frozen first-result/evaluator-snapshot/receipt
and reciprocal promotion checks continue to validate addressed bytes and
their frozen authority. They neither mint a current context nor call live
event-source validation. Only separate `currentEvaluation` uses current
sources. Current drift cannot rewrite a historical Case, snapshot or result,
or make valid historical bytes fail their historical integrity check.

### 11.3 Registry And Activation Boundary

The existing module ID is `experience-design`, owner
`Developer Experience / Product Design`; its subordinate schema/reasoning
owner is Experience Design. The current capability IDs remain
`experience.design.evaluate` and `experience.design.compare`, with the existing
`experience-design-control-plane` evidence Gate reference and all three thin
Skill consumers. No new module, capability, event service or registry is needed.

The original independent final architecture review accepted the source-bound
six-document revision. This integration projects `EDX-EVT-D01`,
`EDX-EVT-D02`, `EDX-EVT-D03` and `EDX-EVT-D04` to the existing module's
`decisionIds` and records the governing docs' accepted status. Existing
`characteristics`, `requiredDocuments`, `governedPaths`, `contractRoots`,
`consumers`, `allowedDependencies` and `evidenceGates` are retained: they
already cover every implementation path above. No inter-module runtime
dependency or public workflow API is added; the internal verified-context API
in section 11.1 stays within the existing owner.
Registry projection records accepted relationships, not proof that event
evaluation has product or runtime proof.

Executable activation additionally requires the schema/evaluator/Reasoning
integration, source-fence coverage and all direct consumers to land together
under the existing reviewed workflow. The current docs are reconciled in
place into one contract; no permanent parallel
draft decoder or old/new evaluator remains. Architecture acceptance is by
the existing independent Agent reviewer and is not surface, runtime or PR7
admission. This integration requests no user approval procedure or Plan.

### 11.4 Quality Challenges

Apply the existing EDX-G01 through G06 and review/calibration gates, with
independently authored expectations for these concrete cases:

| Challenge | Required result |
| --- | --- |
| Existing synchronous positive/boundary examples and array permutations | Same field shape, cost, ordinal and legitimate verdict |
| One Retry activation, pending, exact completion | One activation charge; visible pending; original request identity retained |
| Same request loses reply or gets wrong scope | Complete return-to-unknown chain; no authority success or repeated OS effect |
| Two genuine Retry activations | Two charges even with one control; new occurrence on each settled traversal |
| Completion without start, bypass join, duplicate completion or start while live | Exact non-admitting causal validation error |
| Later start followed by a stale earlier completion | Cannot consume the newer occurrence; original source occurrence fence required |
| Completion/external arm carries a candidate action or mixes field sets | Closed schema rejection, not cost deduplication |
| Off-path mutating branch disguised as publication/completion/recovery | Reject unsupported event or retain original mutation/drift finding |
| Settings entry/read failure/decline and granted-to-revoked OS return | Explicit checking/current/error states; automatic owner refresh; no invented refresh or grant |
| Equal captured/current Authorize epoch with no intervening update | Publish current facts without fictional reply increment; source-declared retain effect |
| Background read captures equal epoch, publishes and advances while Authorize stays pending | Supersede the request capture, preserve newer facts and separate liveness |
| Superseded completion / contradictory freshness routes | Settle only its same-generation occurrence, retain facts; never count equal-current branch as enabled |
| Generation reset and a late foreign callback | End old lineage; no numeric cross-generation comparison, publication or successor settlement |
| Foreign session/Turn/attempt, device generation or publication channel | Scope mismatch rejection; no transfer of acknowledgement |
| Recovery with intermediate surface and every conditional return | Entire chain preserves input/identity and original return target; unknown remains unresolved |
| Recurrent publication cycles, replay and bounded proof exhaustion | Stable causal ordering; no duplicate effect/success; limit exhaustion never admits a prefix |
| Missing accepted event basis, missing source bytes or stale binding | Fail closed; rubric/proposed text cannot manufacture authority |
| Missing context, wrong repo/package/Case or stale source at any live caller | Binding error before causal ranking; event `review-validate` requires all explicit inputs |
| Mixed graph adds old-shaped synchronous Retry from unknown to confirmed | Reject unmapped edge or mismatch with canonical async start/pending/completion |
| Two incident edges assign incompatible canonical states to one Reasoning join | Reject inconsistent global state/identity/pending/outcome lineage |
| Foreign `startEdgeId` mapped to another Case completion | Reject exact canonical start/occurrence mismatch, never label-based matching |
| Two disjoint Journeys, one synchronous and one asynchronous | Preserve both actual entry states, all canonical behavior and conditional outcomes; independent empty root initialization, one whole-Case result |
| Missing/duplicate/wrong Journey root or one entry mapped to two starts | Reject total-inventory/canonical-root conflict before ranking |
| Synthetic action/event linking entries or cross-root completion/recovery | Reject absent canonical behavior and foreign Journey ownership; shared permission channel is no exemption |
| Root/state/edge permutations across multiple components | Same minimum distances, global ordinals, candidate ledger and findings; no new weights or root-array priority |
| Total states/transitions/start definitions/configurations exceed a bound across components | Fail closed once for the whole result; no per-root budget reset or successful prefix |
| Context checked at wrapper but omitted in nested evaluator/receipt/decision | Fail closed; no successful partial summary or admission |
| Causal success with only L1 or simulated acknowledgement | Original L3/L4 assertion and full149 `requiredFor` remain blocking |
| Changed source/report after a valid result | Existing current-source admission rejection |
| Historical addressed holdout and comparative synchronous observations | Historical bytes/first results intact; separate current reevaluation, no silent schema reinterpretation |

These are source-behavior/calibration obligations, not runtime claims.
The public full149 packet cannot establish fresh holdout generalization.
Actual Settings/pending rendering and original identity-bound cancellation
evidence remain with their existing owners and original declared stages.

### 11.5 Source-Model Amendment Integration

**Status: accepted architecture amendment, 2026-12-10.** The same original
reviewer accepted the exact ready `537795fb...` revision and the separately
bound immediate-task analysis. Original acceptance remains immutable.
Exact author syntax is in [data model section 19](./data-model.md#19-delivery-and-independent-fence-correction).

The original helper uses one plural fence model and explicit raw-to-presentation
mapping. No new public API or alternate evaluator is introduced.
`schema.mjs` keeps strict outcome kind/meaning at presentation; the original
finite analyzer keeps raw class identity at delivery, two independent fences,
and source-backed non-publication diagnostics. Mapped Reasoning imports the
same canonical fields; ranking requires that validated provenance.

All LIVE-01 through LIVE-17 rows in section 11.2 remain required. The existing
opaque context loader and SourceFence bind the complete changed Case/source/
catalog/evaluator bytes before any live semantic consumer. CLI, calibration,
current holdout, comparative, receipt and admission cannot bypass an inner
context check. The immutable historical path does not consume this new schema.

Additional discriminating challenges:

| Challenge | Required result |
| --- | --- |
| Same raw granted/missing/error delivered while pending or after settlement | Current-state literal outcome selected; no forced pending target or fabricated raw class |
| Omitted or duplicated applicable presentation for a contract raw class | Reject incomplete/ambiguous delivery before ranking |
| Fresh Authorize error, no publication | Permission equality gates diagnostic; no facts/epoch update; own occurrence settles |
| Superseded Authorize error | Current error not required or enabled; source-backed retained settlement cannot overwrite newer facts |
| Task-stale, permission-current reconcile | Independent permission publication remains possible; task diagnostic/projection stays fenced |
| Task-current, permission-stale reconcile | Unattested/unreachable incoming pair for this singleton: Authorize advances both channels; its own permission increment is intra-delivery, not a new incoming valuation. Other sources require their own source-backed update sequence |
| Fresh reconcile error | Task equality with none effects; no permission publication |
| Stale error and singleton read retirement | Retained non-effect only where source possible; retire own read; do not fabricate another stale capture |
| Wrong channel/current reference, duplicate capture/advance, foreign callback | Exact rejection; no cross-channel or successor update |
| Capture-free matched task-status handler | Existing binding `epochAdvances`; no fictional task capture, interleavable read, duplicate delivery advance or unmatched Settings payload |
| Every new relation/raw-input/internal configuration | SAME TOTAL bounds, no raised cap, per-root reset or admitted prefix |

Registry remains the exact existing `experience-design` module projection
and existing EDX-EVT-D01..04 IDs. No additional module, capability, consumer
or broad generated registry change is needed. The decision status and governing
documents are reconciled in place; the existing positive projection is checked
for the same ownership/contracts/consumers. It is not product or runtime proof.
