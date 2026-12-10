# Experience Design Control Plane - Review Result Model

> **Status**: active
> **Version**: v1.0
> **Created**: 2026-10-19 | **Updated**: 2026-10-19
> **Owner**: Experience Design

---

`ReviewResult` is the source-fenced semantic review projection used by the
control plane evaluator and independent review boundary. It supplements the
canonical Experience Case model in [data-model.md](./data-model.md); it is not
a second case schema or workflow entrypoint.

## 1. Shared Types

```ts
type StableId = string;
type Digest = string;
type Verdict = "FINDINGS" | "NO_BLOCKING_FINDING";
type Severity = "blocking" | "major" | "minor";
type Confidence = "high" | "medium" | "low";
type EvidenceLevel =
  | "L1_CONTRACT"
  | "L2_VISUAL"
  | "L3_DYNAMIC"
  | "L4_RUNTIME";
type AdmissionStage = "review" | "high-fidelity" | "production";
```

Stable IDs are case-local unless a contract explicitly declares a repository
identity. All ID arrays are unique. Every reference must resolve inside the
same frozen result or its EvaluationBinding.

Envelope, case, manifest and rubric digests use
`sha256:<64 lowercase hex>`. Source blob digests are bare lowercase hex values
whose width is determined by `sourceBlobAlgorithm`.

## 2. Evaluation Binding

```ts
type SourceBlobRef = {
  path: string;
  digest: Digest;
};

type EvaluationBinding = {
  packageId: StableId;
  runEnvelopeDigest: Digest;
  caseDigest: Digest;
  sourceHead: string;
  manifestDigest: Digest;
  rubricDigest: Digest;
  sourceBlobAlgorithm: "git-sha1" | "sha256";
  sourceBlobs: SourceBlobRef[];
};
```

Rules:

- `sourceBlobs` is sorted by path and paths are unique.
- Every cited source path exists in `sourceBlobs`.
- The run envelope binds the exact package, case and source inputs.
- A validator reads source blobs from the explicit repository root and package
  files from a separate explicit package root. It recomputes every digest and
  resolves the repository's actual Git HEAD; it does not trust a
  caller-supplied HEAD or another worktree.
- Any mismatch invalidates the result; stale reports cannot be reclassified.

Supported package files are closed JSON contracts:

```ts
type ReviewEnvelope = {
  kind: "peers-touch-experience-review-envelope";
  schemaVersion: 1;
  packageId: StableId;
  sourceHead: string;
  manifest: { path: string; digest: Digest };
  rubric: { path: string; digest: Digest };
  cases: Array<{ id: StableId; path: string; digest: Digest }>;
};

type ReviewManifest = {
  kind: "peers-touch-experience-review-manifest";
  schemaVersion: 1;
  packageId: StableId;
  sourceHead: string;
  sourceBlobAlgorithm: "git-sha1" | "sha256";
  cases: Array<{
    id: StableId;
    path: string;
    format: "source-backed-markdown" | "experience-case-json";
    digest: Digest;
    sourceBlobs: SourceBlobRef[];
    canonicalDigests?: { case: Digest; contract: Digest; candidate: Digest };
  }>;
};
```

Paths are package-relative and resolve inside that package. Case IDs and paths
are unique; envelope and manifest inventories agree. Package/source identities,
manifest/rubric references and the selected case's digest/source inventory must
equal EvaluationBinding. Case digests here hash exact file bytes. JSON cases
are also loaded through the canonical Case validator and require matching case
identity plus canonical case/contract/candidate digests. Markdown cases remain
source-backed semantic review inputs and forbid canonicalDigests. Derived
states retain source references; graph identity is not imposed on independent
semantic review. Historical Quality seals remain historical artifacts rather
than current admission packages.

## 3. Facts, Contracts And Inferences

```ts
type SourceLocation = {
  path: string;
  lineStart: number;
  lineEnd: number;
  symbol?: string;
};

type Fact = {
  id: StableId;
  stateId: StableId;
  source: SourceLocation;
  statement: string;
  visibleAction?: string;
  visibleResponse?: string;
};

type ContractAuthority =
  | "accepted-product"
  | "accepted-client"
  | "rubric";

type ContractRef = {
  id: StableId;
  authority: ContractAuthority;
  caseCoverage: "explicit" | "supporting";
  source: SourceLocation;
  clause: string;
  statement: string;
};

type Inference = {
  id: StableId;
  factIds: StableId[];
  contractIds: StableId[];
  statement: string;
};

type UnprovenPoint = {
  id: StableId;
  contractIds: StableId[];
  requirement: string;
  reason: string;
  requiredEvidenceLevel: EvidenceLevel;
  requiredFor: AdmissionStage[];
};
```

Rules:

- Facts cite concrete source or inspected behavior.
- Accepted Product / Client contracts outrank rubric clauses.
- A rubric that contradicts an accepted contract makes the case invalid.
- Inferences reference at least one fact and one contract.
- An unsupported inference may be recorded for review, but cannot support an
  eligible Finding candidate.

## 4. Journey State Graph

```ts
type StateOrigin = "starting" | "explicit" | "derived";

type JourneyState = {
  id: StableId;
  origin: StateOrigin;
  inScope: boolean;
  explicitOrder?: number;
  source: SourceLocation;
  visibleMeaning: string;
};

type JourneyEdge = {
  id: StableId;
  fromStateId: StableId;
  toStateId: StableId;
  actionFactId: StableId;
  responseFactId: StableId;
  sourceRefs: SourceLocation[];
};

type JourneyStateGraph = {
  entryStateId: StableId;
  states: JourneyState[];
  edges: JourneyEdge[];
};

type OrderedState = {
  stateId: StableId;
  distance: number;
  ordinal: number;
};
```

Graph rules:

- Exactly one state has `origin=starting`; it equals `entryStateId`.
- Every edge endpoint and fact reference resolves.
- An edge represents a source-backed visible action and response.
- Reachability is computed from `entryStateId`.
- Unreachable and out-of-scope states cannot support a primary Finding.

Ordering:

1. Run breadth-first search from entry over visible action/response edges.
2. Order by shortest action distance.
3. At equal distance, explicit states precede derived states, and explicit
   states use `explicitOrder`.
4. Remaining ties use source path, line, then state ID in ASCII order.
5. Assign contiguous ordinals beginning at `0`.

Cycles do not add distance or duplicate a state.

## 5. Trust Boundary Check

```ts
type TrustBoundaryCheck = {
  id: StableId;
  contractTransitionRefs: StableId[];
  beforeScope: string;
  candidateTarget: string;
  diagnosticEvidenceKinds: string[];
  requiredIdentityEvidenceKinds: string[];
  scopeEffectMeaning: string;
  nextGateMeaning: string;
  failureMeaning: string;
  visibleConsequences: string[];
  previousScopeExposure: string;
};
```

The fields are projections of accepted Product / Client contracts. They do not
define a runtime protocol.

Rules:

- Every `contractTransitionRef` resolves to an accepted Product / Client
  contract, not only a rubric.
- Diagnostic evidence cannot satisfy required identity evidence unless the
  accepted contract explicitly says they are equivalent.
- Scope effect, next Gate and failure meaning must have visible facts or remain
  unproven.
- If the accepted contract omits a required transition semantic, the Kernel
  records a contract gap. It does not invent generation, quiesce, rollback or
  commit behavior.

## 6. Recovery Path

```ts
type RecoveryDistance =
  | "same-surface"
  | "named-adjacent"
  | "implicit";

type ReturnTarget =
  | {
      kind: "keyboard-focus";
      targetId: StableId;
    }
  | {
      kind: "touch-anchor";
      targetId: StableId;
    }
  | {
      kind: "navigation";
      targetId: StableId;
    };

type RecoveryPath = {
  id: StableId;
  contractIds: StableId[];
  sourceStateId: StableId;
  reason: string;
  entryActionVisible: boolean;
  distance: RecoveryDistance;
  preservedState: StableId[];
  returnStateId: StableId;
  returnTarget: ReturnTarget | null;
  notApplicableReason?: string;
  namedAdjacentPointerFactId?: StableId;
};
```

Rules:

- `implicit` is never an acceptable recovery path.
- `contractIds` includes at least one accepted Product / Client recovery
  contract.
- `entryActionVisible` must be true.
- `same-surface` requires a visible action fact in the source state.
- `named-adjacent` requires `namedAdjacentPointerFactId` and an explicit return
  state/target.
- `returnStateId` is reachable and in scope.
- The return is reachable from the blocked source, not only from graph entry.
- `returnTarget=null` requires a contract-backed `notApplicableReason`.
- Preserved state is checked against the owning contract; the Kernel does not
  define what business state must survive.

## 7. Finding Candidates

```ts
type ImpactClass =
  | "unsafe-trust-or-data-loss"
  | "outcome-blocked"
  | "recovery-absent"
  | "visible-contradiction"
  | "material-ambiguity"
  | "accessibility-or-platform-parity"
  | "implementation-risk"
  | "polish";

type FindingCandidate = {
  id: StableId;
  stateId: StableId;
  factIds: StableId[];
  contractIds: StableId[];
  inferenceIds: StableId[];
  severity: Severity;
  impact: ImpactClass;
  confidence: Confidence;
  brokenPromise: string;
  causalMechanism: string;
  userImpact: string;
  ownerLayer: string;
  correctionDirection: string;
};

type IneligibleReason =
  | "out-of-scope"
  | "unreachable"
  | "visible-action-missing"
  | "visible-response-missing"
  | "accepted-support-missing"
  | "reference-invalid";

type CandidateLedgerEntry = {
  candidate: FindingCandidate;
  eligible: boolean;
  ineligibleReasons: IneligibleReason[];
  priorityTuple: PrimaryRankingTuple | null;
};
```

Eligibility requires:

- the candidate state is in scope and reachable;
- referenced facts include a visible action and visible response;
- all references close;
- at least one accepted Product / Client or rubric contract supports the
  candidate;
- every inference is supported by its referenced facts and contracts.

The validator can prove reference and ranking consistency. It cannot prove that
the authored semantic classification is true.

## 8. Primary Ranking Tuple

```ts
type PrimaryRankingTuple = [
  contractStrength: 0 | 1,
  impactRank: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7,
  stateOrdinal: number,
  explicitCoverageRank: 0 | 1,
  severityRank: 0 | 1 | 2,
  confidenceRank: 0 | 1 | 2,
  candidateId: StableId,
];
```

Derived values:

```text
contractStrength
  0 accepted-product or accepted-client
  1 rubric only

impactRank
  0 unsafe-trust-or-data-loss
  1 outcome-blocked
  2 recovery-absent
  3 visible-contradiction
  4 material-ambiguity
  5 accessibility-or-platform-parity
  6 implementation-risk
  7 polish

explicitCoverageRank
  0 candidate references at least one contract with caseCoverage=explicit
  1 candidate references supporting contracts only

severityRank
  0 blocking
  1 major
  2 minor

confidenceRank
  0 high
  1 medium
  2 low
```

Comparison is lexicographic and ascending. `candidateId` uses ASCII lexical
order. No field is weighted or averaged.

Primary selection:

1. Recompute every eligible tuple.
2. Partition material candidates (`blocking`, `major`) from `minor`.
3. The first material candidate is primary.
4. Remaining material candidates are secondary in tuple order.
5. Minor candidates become minor observations and do not change the verdict.

## 9. Findings And Review Result

```ts
type Finding = {
  candidateId: StableId;
  factIds: StableId[];
  contractIds: StableId[];
  inferenceIds: StableId[];
  severity: Severity;
  earliestStateId: StableId;
  brokenPromise: string;
  causalMechanism: string;
  userImpact: string;
  ownerLayer: string;
  correctionDirection: string;
  confidence: Confidence;
  priorityBasis: PrimaryRankingTuple;
};

type SecondaryFinding = Finding & {
  deprioritizedBecause: string;
};

type ExitAndRetryPath = {
  id: StableId;
  kind: "exit" | "retry" | "recovery";
  sourceStateId: StableId;
  actionFactId: StableId;
  destinationStateId: StableId;
  recoveryPathId?: StableId;
};

type ReviewResult = {
  kind: "peers-touch-experience-review-result";
  schemaVersion: 1;
  authorId: StableId;
  verdict: Verdict;
  evaluationBinding: EvaluationBinding;
  contracts: ContractRef[];
  facts: Fact[];
  inferences: Inference[];
  journeyStateGraph: JourneyStateGraph;
  trustBoundaryChecks: TrustBoundaryCheck[];
  recoveryPaths: RecoveryPath[];
  candidateLedger: CandidateLedgerEntry[];
  primaryFinding: Finding | null;
  secondaryFindings: SecondaryFinding[];
  minorObservations: Finding[];
  statesChecked: StableId[];
  exitAndRetryPaths: ExitAndRetryPath[];
  unproven: UnprovenPoint[];
};
```

Result invariants:

- Every nested reference resolves.
- Candidate ledger entries are unique and exhaustive.
- Every eligible tuple equals the recomputed tuple.
- Findings are projections of eligible candidates, not rewritten copies.
- `FINDINGS` requires a `blocking` or `major` primary equal to the first
  material tuple.
- `NO_BLOCKING_FINDING` requires `primaryFinding=null` and no eligible material
  candidate.
- Secondary findings preserve tuple order and explain why they are not primary.
- Minor observations contain only `minor` severity and never change verdict.
- Every unproven point references the contract that requires its evidence.
- `kind=exit` never references a `RecoveryPath`; it leaves the requested
  outcome rather than recovering it.
- `kind=retry|recovery` requires a referenced `RecoveryPath`, and every
  `RecoveryPath` is referenced by at least one such path.
- Every exit/retry/recovery realizes a graph edge with the same source,
  visible action fact and immediate destination. Retry/recovery starts at the
  referenced recovery source; its destination may be an intermediate surface
  but must reach the eventual return. Named-adjacent entry uses the declared
  pointer fact. Preserved state and return targets retain business/input IDs.
- An unproven point blocks each stage named by `requiredFor` even when the
  verdict is `NO_BLOCKING_FINDING`.

## 10. Independent Review

```ts
type IndependentReviewDecision = {
  resultDigest: Digest;
  reviewerId: StableId;
  decision: "accepted" | "changes-required" | "unproven";
  findingCandidateIds: StableId[];
  reviewNotes: string[];
};
```

The minimal architecture requires digest binding and reviewer separation at the
workflow boundary. It does not introduce cryptographic reviewer signatures.
`reviewerId` must differ from `ReviewResult.authorId`, and every
`findingCandidateId` must resolve to the frozen result.

Prototype admission requires:

- current EvaluationBinding;
- `NO_BLOCKING_FINDING`;
- `decision=accepted`;
- no unproven point whose `requiredFor` contains `review` or `high-fidelity`.

The public admission API and CLI require explicit repository/package/input
paths and recompute SourceFence at admission. A prior `review-verify` summary
does not authorize a later admission after input drift.

## 11. Holdout Lifecycle

```ts
type HoldoutRunState =
  | "sealed"
  | "running"
  | "frozen"
  | "scoring"
  | "scored"
  | "retired"
  | "aborted"
  | "invalidated";
```

Legal transitions:

```text
sealed -> running -> frozen -> scoring -> scored -> retired
              \-> aborted

sealed | running | frozen | scoring | scored -> invalidated
```

`retired`, `aborted` and `invalidated` are terminal. A post-hoc defect does not
rewrite a retired run; it appends a promotion revocation.

Transition rules:

- `sealed`: one Quality-owned compare-and-swap atomically creates the frozen
  manifest/rubric/source envelope and appends every case digest to Exposure
  Ledger. Partial sealing is invalid.
- `running`: the runner may read rubric and one case at a time, never the key.
- `frozen`: every required report exists and the complete report manifest hash
  verifies.
- `scoring`: only now may the reviewer read the answer key.
- `scored`: score artifact and hard-failure result are immutable.
- `retired`: one Quality-owned compare-and-swap records score digest,
  promotion decision and terminal state atomically.
- `aborted`: the run did not finish, but every exposed case remains burned.
- `invalidated`: integrity drift or leakage occurred; no promotion is created.

## 12. Exposure And Promotion Ledgers

```ts
type ExposureLedgerEntry = {
  caseDigest: Digest;
  firstRunId: StableId;
  exposedAtState: "sealed";
  disposition:
    | "exposed"
    | "training"
    | "retired"
    | "aborted"
    | "invalidated";
};

type PromotionDecision = {
  runId: StableId;
  scoreArtifactDigest: Digest;
  promoted: boolean;
  reason: string;
};

type PromotionRevocation = {
  promotionRunId: StableId;
  discoveredAt: string;
  reason: string;
  evidenceDigest: Digest;
};
```

Exposure Ledger is append-only. A case present anywhere in exposure, training,
retired, aborted or invalidated history is ineligible for fresh promotion proof.

Promotion Ledger is append-only. A revocation removes the promotion's authority
for current admission and requires a completely new holdout; it does not mutate
the historical score.

## 13. Promotion Contract

```ts
type ChallengeClass =
  | "primary-visible-blocker"
  | "trust-boundary-propagation"
  | "recovery-locality"
  | "positive-control-non-finding"
  | "evidence-boundary"
  | "platform-semantic-parity";
```

A run may promote only when:

- score is at least `80`;
- hard-failure count is zero;
- every required hidden challenge class is satisfied;
- positive controls contain no blocking false positive;
- every primary tuple is recomputable;
- all report and score hashes verify;
- no case digest is reused from prior exposure or training.

The current B01-B06 package is permanently excluded.

## 14. Stable Validation Errors

The ReviewResult validator uses stable error codes:

- `EDX_BINDING_INVALID`
- `EDX_REFERENCE_INVALID`
- `EDX_GRAPH_INVALID`
- `EDX_TRUST_PROJECTION_INVALID`
- `EDX_RECOVERY_INVALID`
- `EDX_RANK_INVALID`
- `EDX_RESULT_INVALID`
- `EDX_HOLDOUT_STATE_INVALID`
- `EDX_EXPOSURE_REUSE`
- `EDX_PROMOTION_INVALID`

Validation errors identify the failing path and invariant. They never repair or
rewrite the supplied result.

## 15. Proposed Event-Aware Reasoning Projection

> **Status**: accepted architecture, EDX-EVT-D01..04
> **Date**: 2026-12-09
>
> This is subordinate to [data-model section 18](./data-model.md#18-proposed-event-aware-case-contract).
> Sections 1-14 remain active. New arms are not executable until the existing
> owner implementation and independent architecture review complete.

### 15.1 Closed Edge And Fact Arms

The original `JourneyEdge` field set remains the synchronous action/response
arm for **synchronous-only** packages, including `actionFactId`,
`responseFactId` and `sourceRefs`. A Case-bound event-aware graph uses a
separate closed union in which every behavior edge has `caseTransitionId`,
including genuine synchronous action/response edges:

```ts
type CaseBoundSynchronousEdge = JourneyEdge & {
  caseTransitionId: StableId;   // resolves to a SynchronousTransition only
};

type TriggeredJourneyEdge = {
  id: StableId;
  fromStateId: StableId;
  toStateId: StableId;
  responseFactId: StableId;
  sourceRefs: SourceLocation[];
  caseTransitionId: StableId;   // exact bound canonical Case transition
  trigger:
    | { kind: "action-start"; actionFactId: StableId }
    | {
        kind: "action-completion";
        startEdgeId: StableId;
        occurrenceRef: StableId; // same Case live occurrence binding
        outcomeId: StableId;
      }
    | {
        kind: "external-event";
        eventFactId: StableId;
        eventContractId: StableId;
        outcomeId: StableId;
      };
};

type EventAwareJourneyEdge = CaseBoundSynchronousEdge | TriggeredJourneyEdge;

type CaseJourneyRoot = {
  journeyId: StableId;          // exact verified Case Journey
  entryStateId: StableId;       // its actual Reasoning starting StateNode
};

type CaseBoundJourneyGraph = {
  kind: "case-journey-graph";
  roots: CaseJourneyRoot[];
  states: JourneyState[];       // one globally unique inventory
  edges: EventAwareJourneyEdge[];
};

type EventAwareJourneyStateGraph = JourneyStateGraph | CaseBoundJourneyGraph;

type EventFact = {
  id: StableId;
  stateId: StableId;
  source: SourceLocation;
  statement: string;
  visibleEvent: string;
  eventContractId: StableId;    // bound Case ExternalEventContract
};

type EventAwareFact = Fact | EventFact;
```

A Case-bound synchronous edge forbids `trigger`. A triggered edge forbids
top-level `actionFactId`. Completion has no new action
fact; its original activation fact resolves through `startEdgeId`. An
EventFact forbids `visibleAction` and `visibleResponse`; the destination retains
its own response Fact. A proposed external response cannot be relabeled a
button to satisfy the current validator. All fact, contract, outcome, source
and Case references remain closed.

The existing `ReviewResult.journeyStateGraph` field is a closed union:
the exact original `JourneyStateGraph` arm for synchronous-only independent
packages, or `CaseBoundJourneyGraph` for Case-bound graphs. The latter has
no global `entryStateId`; `kind`, `roots`, `states` and `edges` are its exact
fields. Mixing the arms or treating roots as behavior edges is invalid.
Event-aware input requires this Case-bound arm even with one Journey; a
Case-bound synchronous multi-Journey projection may also use it. Unchanged
synchronous-only packages do not acquire new fields, roots or Case identity.

Case-bound graphs require a source-fenced `experience-case-json` manifest
entry with canonical digests and the explicit verified context in
[integration section 11.1](./integration.md#111-binding-first-api-and-dependency-order).
Mode is derived from the bound Case's event-aware contract or any
trigger/`caseTransitionId` edge; it is not a caller-supplied downgrade flag.
Every edge's `caseTransitionId` resolves to exactly one transition in that
Case and has the same closed arm. An unmapped old-shaped action edge cannot
coexist in this mode. A completion's `startEdgeId` resolves to an action-start edge
mapped to the Case's exact `startTransitionId`; its occurrence, outcome,
identity and publication predicates come from that same binding.

The validator derives a single global map `canonicalState(reasoningStateId)`
from all incident mapped endpoints and exact root bindings. Each Reasoning ID
maps to exactly one canonical StateNode; conflicting assignments at joins or
roots are invalid. Each root maps to its canonical Journey entry. Distinct
Reasoning IDs may map to one canonical state, but their `visibleMeaning` must equal that
StateNode's meaning and their cited facts must support the same state.
The mapped StateNode supplies Journey, surface, product trace, kind, identity
and pending/outcome constraints; Reasoning does not author a second state
registry or guess these from label similarity.

For every reachable configuration, mapping the Reasoning walk must produce
a contiguous legal Case walk with the same live occurrences and finite guard
environment. A synchronous edge resolves its initiating candidate action
through its mapped synchronous Case transition, never through `actionFactId`
text. Action facts remain source-backed presentations of that exact action;
destination facts belong to the mapped target and outcome. A synchronous
Retry edge mapped to the canonical async start, or an unknown-to-confirmed
shortcut absent from the Case, is invalid even if mapped completion edges
exist elsewhere. All paths, not just the chosen recovery, satisfy this rule.

Incoming and outgoing edges at a join must agree on canonical state, immutable
request/resource/generation identity, pending membership and outcome meaning.
Different live-set/guard configurations remain legal only when that canonical
state and its source-backed variant admit each one; a join cannot merge
foreign starts or hide a missing pending phase. Required conditional recovery
and completion coverage is checked on the mapped graph, not inferred from
the fact that the complete Case was valid. Source/meaning inspection remains
independent review work; hashing sources alone proves none of these mappings.

### 15.2 Total Per-Journey Roots And Coverage

`roots` is a non-empty, exact inventory of the verified Case's
`contract.productIntent.journeyIds` and `candidate.journeys`, once each.
There is exactly one root for each Journey. Its `entryStateId` is a distinct
Reasoning node with `origin=starting`; starting nodes equal the root inventory,
and that node maps to the same candidate Journey's exact `startStateId`.
Duplicate Journey roots, shared/conflicting entry nodes, missing roots or
roots outside that Case fail closed. A root is analysis metadata, not a new
Product Journey, visible surface, control, activation or transition.

Every graph node and behavior edge has exactly one Journey owner derived from
its canonical mapping. Endpoints, initiating/completion edges, recovery and
exit/retry paths must stay within that Journey. Even shared device permission
channels or equivalent surfaces cannot link roots, transfer live tokens, or
combine their state identities. No synthetic super-entry, aggregate action,
membership edge or inter-Journey behavior is created.

All bound Case StateNodes and Transitions must appear in the graph's canonical
mapping inventory, including every actual entry presentation and off-path
conditional branch; legitimate multiple Reasoning IDs may still map to one
Case state/transition. No extra behavior is legal. All graph nodes are
reachable from their own root, in the bound Case's scope; an `inScope:false`
flag cannot hide a required canonical state. The same totality applies to
accepted state/trigger traces, declared conditional outcomes and recovery
regions. Validating the whole Case separately cannot compensate for an
omitted Reasoning component.

Each root independently initializes `(entryStateId, empty live-start set,
empty guardEnvironment)` and expands only its Journey-owned component.
`empty guardEnvironment` means all capture/outcome slots are absent with
the source-backed entry generation current, never a fabricated fresh reply.
Only the original source capture/update steps can establish further guards.
Alternative root contexts are not simultaneous runtime executions; numeric
epochs, occurrence tokens and callback settlement are not shared between them.
Unproven entry-generation/source initialization fails closed.

The state/transition/start-definition limits and 65,536 reachable configuration
budget apply to the **total result across all roots**, including guard
valuations and capture/update closure. Eight simultaneous live starts remains
the maximum in any one configuration. Root count is bounded by the total
256-state inventory and must equal the original Case Journey count, not a
new product limit. A budget cannot reset for each component, and one valid
component cannot admit the remaining unproven components.

Accepted EventSourceContracts project to existing `ContractRef` entries with
the same ID, authority, clause, source and statement; none may become
rubric-only. An EventFact must expose its actual entry/lifecycle/publication
signal at the edge's source and cite its original producer. Responses remain
visible target facts. Proposed content may be inspected as L1; a callback or
runtime occurrence is not reported observed without its actual evidence.

Synchronous Markdown packages remain supported unchanged. They do not gain
an implicit Case or new contract from this proposal. A Markdown-only package
needing these new causal arms first needs an explicit canonical Case binding;
until then the reviewer records the representation gap/unproven boundary.
This bounded integration does not rewrite every existing Markdown package.

### 15.3 Causal Validation, Recovery And Ranking

Reasoning applies the Case's all-path live-token and finite publication-guard
rules to the mapped edge graph, not just ordinary state reachability.
Every behavior edge participates, including the Case-bound synchronous arm.
Reusing a fact whose state is the
initiating unknown state does not invent an activation in pending. Every
completion inherits the original scope and consumes only its live occurrence.
External events cannot create or settle an action occurrence. All graph paths,
joins and cycles are subject to the same budgets and fail-closed limits.

Existing ExitAndRetryPath fields remain unchanged. A retry/recovery realizes
the initiating action edge and its immediate pending destination, then
reaches the declared eventual return through a complete, identity-bound chain.
Every source-possible conditional outcome has a satisfiable guarded route;
equal-current and superseded branches are not simultaneously applicable.
An unknown return stays
unresolved and retains recovery. Exit remains exit, never a RecoveryPath.
No extra focus command, automatic grant or local cancellation success is
introduced.

Ordering uses the minimum lexicographic path distance
`(activationDistance, phaseDistance)` from each state's own Journey root:

- A synchronous/action-start edge adds `(1, 1)`.
- A completion/external-event edge adds `(0, 1)`, only after causal validation.
- Compute distances over reachable `(state, live-start set, guardEnvironment)`
  configurations initialized independently per root; take each visible
  state's minimum valid pair. Sort the **union** of validated reachable
  states by that pair, then apply explicit-order, source-path/line and
  ASCII-ID ties exactly as today. Assign contiguous global ordinals once.
  Explicit orders retain their current uniqueness across the entire graph.
- `OrderedState.distance` remains activation distance; phase distance is a
  recomputable sorting intermediate, not a caller-supplied priority.
- Every actual root begins at `(0, 0)` without a synthetic edge, activation
  or charge. Root/Journey array order adds no priority or new weight.

Positive phase distance prevents event cycles from improving a state's
priority. Repeated visits do not duplicate states, and permutation of arrays
does not change the result. For synchronous-only graphs both distances are
equal, so original ordering and tuples remain unchanged. A state reached
through an invalid completion cannot participate in ranking.
The worklist settles minimum lexicographic distances with relaxation, not
first FIFO discovery. Source-only capture/update guard steps add `(0, 0)`:
they do not create visible states or priority, and closure is visited under
the same finite configuration budget. Each visible event edge still adds
positive phase distance. Ranking receives a validated causal graph from the
pure validator, not a raw graph plus a claimed `ok` flag.
Cross-Journey ordering is deterministic review order, not asserted user
chronology or a combined path. The global candidate ledger, primary/secondary
tuple rules and `statesChecked` use this total union. `statesChecked` covers
every reachable graph state across all roots exactly once. Permuting roots,
states or edges cannot change ordered findings or turn a missing component
into successful coverage. Costs and recovery remain per canonical Journey.

An eligible event-driven Finding needs a validated reachable event/response
pair and accepted Product/Client support; an arbitrary `visibleEvent` string
does not replace `visible-action-missing`. Completion-driven Findings resolve
their initiating action and exact completion response through the live
binding. Existing action-driven eligibility remains effective. The
non-weighted primary tuple, candidate-ledger completeness and evidence-only
unproven separation are retained.

### 15.4 Source And Admission Boundary

SourceFence includes every Case event basis/binding and Reasoning event fact,
response and source range. Current package/Case/source digest checks,
reviewer non-overlap and original report binding remain mandatory; a
`review-verify` summary never becomes later admission authority.
Closed shape parsing precedes IO verification, which returns the explicit
context; pure Case/mapped-Reasoning validation then precedes ranking and
independent decision validation. Final admission reloads current context
before validating that decision. Missing context at any live nested consumer
fails closed. Validator does not import SourceFence or perform repository IO.
The context and final result bind the whole original Case and root inventory,
not a separate Case, report or accepted receipt per component. One global
independent decision and final admission retain all original `requiredFor`
obligations; a clean Journey cannot bypass another Journey's blocking cell.

Original `AuthorityAssertion` and observed L3/L4 matching remain in the
canonical Case owner. A valid causal graph is not an acknowledgement.
Unproven points retain every original `requiredFor` entry, including full149's
review/high-fidelity/production authority and sample obligations. Neither a
clean candidate ledger nor infrastructure architecture acceptance admits that
Case. Historical holdout bytes, first results and evaluator snapshots are
untouched; current reevaluation remains separately bound.

### 15.5 Delivery And Fence Projection

**Status: accepted architecture amendment, 2026-12-10, same original reviewer.**
The exact fields and source semantics are in [data model section 19](./data-model.md#19-delivery-and-independent-fence-correction).

Reasoning retains `caseTransitionId` and the existing closed trigger arms.
It does not duplicate raw/presentation mappings or channel guards. Every
mapped edge imports the same canonical transition's presentation outcome,
publication conditions, epoch advances, and binding capture group. The global
state map must still agree with its exact destination kind/visible meaning
through the canonical Case. A raw class alone cannot support a visible
response fact, eligibility, ordering or authority assertion.

The shared finite analysis carries per-channel captured relations and a
contract raw input at delivery. The current source state's unique applicable
presentation supplies the visible edge; missing or ambiguous projection is
a non-admitting error before ranking. Missing-start/replay checks precede
every diagnostic/publication condition. Internal capture/input closure has
zero distance, visible responses retain positive phase distance, and global
relaxation/permutation rules remain unchanged.
An admitted capture-free task handler has no read capture/initiation closure:
its advance accompanies its own visible delivery atomically.

All original root/state/behavior coverage, checked inventory, candidate
ledger, independent decision, source/context identity and `requiredFor` are
whole-Case obligations. Neither a successful raw read nor an infrastructure
correction admits full149, or clears an unobserved L3/L4 cell.
