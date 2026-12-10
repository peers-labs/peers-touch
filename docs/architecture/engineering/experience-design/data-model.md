# Experience Design Control Plane - Data Model

> **Status**: active
> **Version**: v1.3
> **Created**: 2026-10-18 | **Updated**: 2026-10-22
> **Owner**: Developer Experience / Product Design

---

This document owns the canonical Experience Case, contract, candidate and
evidence model. The source-fenced evaluator projection is defined separately
in [review-result.md](./review-result.md) and must reference the stable IDs
defined here rather than creating another Product or Wireflow contract.

## 1. Shared Types

```ts
type StableId = string;
type Digest = `sha256:${string}`;
type Platform = "desktop" | "mobile" | "browser" | "dashboard";
type Claim = "wireflow" | "prototype" | "production";
type Calibration = "positive" | "negative" | "boundary" | "blind";

type CopyRole =
  | "brand"
  | "title"
  | "subtitle"
  | "section-heading"
  | "field-label"
  | "helper"
  | "status"
  | "action"
  | "error"
  | "accessible-name";

type RegionRole =
  | "content"
  | "action"
  | "trust"
  | "floating"
  | "recovery"
  | "navigation";

type StateKind =
  | "entry"
  | "empty"
  | "loading"
  | "waiting"
  | "pending"
  | "partial-success"
  | "success"
  | "failure"
  | "unknown-outcome"
  | "recovery"
  | "cancelled"
  | "offline"
  | "degraded"
  | "restored"
  | "long-content"
  | "narrow";
```

`entry` is the canonical default state. There are no aliases in case JSON.
Platform adaptation may present the same state differently but must retain the
same `StateKind`.

## 2. Experience Case

```ts
type ExperienceCase = {
  kind: "peers-touch-experience-case";
  schemaVersion: 1;
  id: StableId;
  title: string;
  calibration: Calibration;
  claim: Claim;
  authorship: {
    contractAuthorId: StableId;
    candidateAuthorId: StableId;
    evidenceAuthorIds: StableId[];
    expectationAuthorId?: StableId;
  };
  contract: ExperienceContract;
  candidate: ExperienceCandidate;
  expected?: ExpectedCalibration;
  promotedFromBlind?: {
    holdoutId: StableId;
    caseDigest: Digest;
    firstResultDigest: Digest;
    reviewReceiptDigest: Digest;
  };
};
```

Rules:

- `expected` is required for positive/negative/boundary fixtures.
- `expected`, `expectationAuthorId` and `promotedFromBlind` are
  forbidden for blind holdouts.
- A promoted calibration fixture is a new immutable case with a new ID and
  requires a valid independent blind-review receipt digest.
- `expectationAuthorId` differs from contract, candidate and evidence author
  IDs.
- Author IDs are stable workflow principals supplied by the active Agent host.
  They are attribution and separation identifiers, not cryptographic identity
  proofs.
- Material cases contain at least one evidence author ID. Every
  `inspectedById` is a member of that evidence-author set; the later reviewer
  ID differs from every author and inspector.
- A case with `expected` requires an expectation author ID. A case without
  `expected` forbids it.
- The loader recomputes contract, candidate, evidence, expectation and complete
  case digests. The candidate digest excludes `candidate.evidence`; the
  evidence array has its own digest, avoiding a circular source digest.
- Content-addressed storage and exact digest binding establish immutability.
  Independent workflow execution establishes author/reviewer separation. No
  user-managed key, signature, issuer registry or unsigned compatibility mode
  exists.

## 3. Experience Contract

```ts
type ExperienceContract = {
  productIntent: ProductIntent;
  semantics: {
    concepts: ConceptContract[];
  };
  informationArchitecture: {
    surfaces: SurfaceContract[];
  };
  actions: ActionContract[];
  platformDifferences: PlatformDifference[];
  pathBudgets: PathBudget[];
  stateRequirements: StateRequirement[];
  acceptedTrace: AcceptedTrace[];
  requiredEvidence: EvidenceRequirement[];
  performanceBudgets: PerformanceBudget[];
};

type ProductIntent = {
  capabilityIds: StableId[];
  journeyIds: StableId[];
  visibleStateIds: StableId[];
  acceptanceIds: StableId[];
  actor: string;
  startingContext: string;
  promisedOutcome: string;
  firstUsefulResult: string;
  recurringValue: string;
  trustConstraints: string[];
  privacyConstraints: string[];
  authorityConstraints: string[];
  nonGoals: string[];
};
```

All stable IDs are unique in their collection. Every reference must resolve in
the same case or in the canonical UI Grammar.

Material cases are total, not sparse:

- capability, Journey, visible-state and acceptance ID arrays are non-empty;
- contract concepts, surfaces, actions, path budgets, state requirements,
  accepted traces and required evidence are non-empty;
- each Journey ID has exactly one path budget, one state requirement and one
  accepted trace;
- each visible-state ID appears in one state requirement and one accepted
  trace;
- each acceptance ID appears in one accepted trace and at least one evidence
  requirement;
- each contract surface and action is referenced by a trace or is rejected as
  an orphan;
- candidate copy, surfaces, actions, states, transitions, journeys and traces
  are non-empty, resolve to contract entities, and contain no orphan;
- candidate authority assertions and recovery branches exactly cover the
  contract conditions that require them and contain no orphan;
- every accepted Journey has exactly one candidate Journey and complete trace;
- Wireflow claims require L1 cells; Prototype claims require L1-L3 cells;
  Production claims require L1-L4 cells.
- Prototype and Production claims require at least one performance budget and
  a metric-bearing evidence requirement for each budget. Missing observations
  remain `ED-EVIDENCE-001`; a nominal L4 record without the budget metric is
  insufficient.

Any omission, duplicate owner or orphan is `ED-CONTRACT-001`, never an empty
success.

Candidate states and transitions must belong to their Journey and be reachable
from its start, even when every ID appears in a TraceLink.

## 4. Semantic Concepts

```ts
type ConceptContract = {
  id: StableId;
  meaning: string;
  scope: StableId;
  maxOccurrences: number;
  allowedRoles: CopyRole[];
  exceptionReasons: Array<
    "accessibility" | "safety" | "separate-navigation-context"
  >;
};

type CopyNode = {
  id: StableId;
  surfaceId: StableId;
  scope: StableId;
  conceptId: StableId;
  role: CopyRole;
  text: string;
  exceptionReason?:
    | "accessibility"
    | "safety"
    | "separate-navigation-context";
};
```

Occurrence is counted by `(conceptId, scope)`. An exception is legal only when
the concept allows that exact reason. String similarity is not a verdict.

## 5. Information Architecture

```ts
type SurfaceContract = {
  id: StableId;
  contextId: StableId;
  mainSubjectId: StableId;
  allowedRegionRoles: RegionRole[];
};

type SurfaceCandidate = {
  id: StableId;
  contextId: StableId;
  mainSubjectIds: StableId[];
  regions: Array<{
    id: StableId;
    role: RegionRole;
    supportsSubjectId?: StableId;
  }>;
};
```

`mainSubjectIds` contains exactly one item and matches the accepted surface.
Every non-navigation region resolves to the main subject.

## 6. Actions

```ts
type ActionContract = {
  id: StableId;
  intent: string;
  risk: "routine" | "sensitive" | "destructive";
  frequency: "frequent" | "periodic" | "rare";
  mutation: "none" | "local" | "external-reversible" | "external-irreversible";
  optionCardinality: "none" | "binary" | "multiple" | "numeric";
  canonicalIconMeaning: boolean;
  repeatedTool: boolean;
  reversible: boolean;
  decisionCost: 0 | 1 | 2;
  interruption: "none" | "permission" | "authentication" | "setup";
  confirmationPolicy:
    | "none"
    | "required"
    | "required-when-irreversible"
    | "server-authoritative";
  authoritativeOwner?: StableId;
  readbackContract?: string;
  expectedAuthorityResultId?: StableId;
  grammarRole: StableId;
  allowedPlatformAdapters: {
    desktop: StableId[];
    mobile: StableId[];
    browser: StableId[];
    dashboard: StableId[];
  };
  equivalentSurfaceIds: StableId[];
};

type ActionCandidate = {
  id: StableId;
  contractActionId: StableId;
  surfaceId: StableId;
  grammarRole: StableId;
  representation: StableId;
  platformAdapter: StableId;
  primary: boolean;
  accessibleLabel?: string;
  tooltip?: string;
  confirmation: "none" | "user-confirmed" | "server-authorized";
};

type PlatformDifference = {
  actionContractId: StableId;
  left: {
    platform: Platform;
    surfaceId: StableId;
    representation: StableId;
    adapter: StableId;
  };
  right: {
    platform: Platform;
    surfaceId: StableId;
    representation: StableId;
    adapter: StableId;
  };
  rationale: string;
};

type AuthorityAssertion = {
  id: StableId;
  actionCandidateId: StableId;
  transitionId: StableId;
  authoritativeOwner: StableId;
  readbackContract: string;
  expectedAuthorityResultId: StableId;
  evidenceRequirementId: StableId;
  minimumEvidenceLevel: "L3_DYNAMIC" | "L4_RUNTIME";
};
```

An empty `allowedPlatformAdapters` array means that the action is unsupported
on that platform. At least one platform must have an adapter. The candidate's
selected platform and adapter still require a matching contract and UI Grammar
entry; platform-specific work must not invent adapters for other clients.

Icon-only is legal only when the grammar representation allows it and the
contract says both `canonicalIconMeaning` and `repeatedTool`. Mutating tabs are
illegal because `mode_selector` representations require `mutation=none`.
`platformAdapter` must belong to the case platform's adapter list.
Confirmation is checked against both the grammar policy and the accepted
`confirmationPolicy`; `contract-owned` in grammar never means unspecified.
The complete tuple is validated:

- `risk=destructive` requires `grammarRole=destructive_command`;
- `external-irreversible` requires destructive risk and an explicit user
  confirmation;
- `server-authoritative` requires all three authority fields on the contract,
  `confirmation=server-authorized`, one candidate `AuthorityAssertion` bound to
  the exact action and transition, and an exact observed evidence record at or
  above its required runtime level;
- the complete authority fields can also declare **post-request result
  readback** independently of the initiating confirmation policy. For example,
  cancellation Retry retains `confirmationPolicy=none` and
  `confirmation=none`, while its successful completion requires the original
  cancellation acknowledgement. This does not authorize dispatch or discount
  an external mutation's commitment cost. The assertion must identify that
  action's exact readback transition, and its evidence requirement must include
  both the assertion ID and destination state. For an asynchronous action this
  is the completion of its named live start, never the start or a pending
  observation. A successful recovery path carries that same assertion and
  completion destination. Missing, stale or lower-level
  evidence remains blocking. Authority assertions without an accepted complete
  authority tuple are forbidden;
- role, representation and adapter must be allowed by both UI Grammar and the
  contract's platform adapter allowlist;
- equivalent surfaces use the same representation/adapter unless an accepted
  `PlatformDifference` names both surfaces, platforms, representations,
  adapters and rationale.

## 7. States And Transitions

```ts
type StateRequirement = {
  journeyId: StableId;
  productStateIds: StableId[];
  requiredKinds: StateKind[];
  preserveOnFailure: StableId[];
  authoritativeReadbackOnUnknown: boolean;
  recoveryRequirements: RecoveryRequirement[];
};

type RecoveryRequirement = {
  sourceKind: "failure" | "unknown-outcome";
  allowedRecoveryActionContractIds: StableId[];
  requiredFocusTargetId: StableId;
  allowedReturnKinds: StateKind[];
  requiresAuthorityReconciliation: boolean;
};

type StateNode = {
  id: StableId;
  journeyId: StableId;
  surfaceId: StableId;
  kind: StateKind;
  visibleMeaning: string;
};

type Transition = {
  id: StableId;
  journeyId: StableId;
  fromStateId: StableId;
  toStateId: StableId;
  candidateActionId: StableId;
  preserves: StableId[];
  authoritativeReadback: boolean;
};

type RecoveryBranch = {
  sourceStateId: StableId;
  recoveryTransitionId: StableId;
  recoveryActionCandidateId: StableId;
  preserves: StableId[];
  focusTargetId: StableId;
  returnStateId: StableId;
  authorityAssertionId?: StableId;
};
```

Required kinds are reachable from an `entry` state. `failure` and
`unknown-outcome` require outgoing recovery. An unknown outcome requires an
authoritative readback edge when its requirement says so. Every reachable
`failure` or `unknown-outcome` state maps to exactly one `RecoveryBranch`.
The branch must preserve all required IDs, use an allowed recovery action,
restore the exact focus target, return to an allowed state kind and resolve the
required authority assertion. Retry, cancel and alternate actions are modeled
as ordinary action contracts referenced by the recovery requirement.

## 8. Journey And Derived Path Cost

```ts
type PathCost = {
  commitments: number;
  contextSwitches: number;
  decisionLoad: number;
  interruptions: number;
  recoveryDebt: number;
};

type PathBudget = {
  journeyId: StableId;
  frequency: "frequent" | "periodic" | "rare";
  risk: "low" | "medium" | "high";
  max: PathCost;
};

type JourneyStep = {
  id: StableId;
  transitionId: StableId;
};

type JourneyCandidate = {
  journeyId: StableId;
  startStateId: StableId;
  successStateId: StableId;
  steps: JourneyStep[];
};
```

The step list is one contiguous ordered path:

- the first transition starts at `startStateId`;
- each transition's `toStateId` equals the next transition's `fromStateId`;
- the final transition ends at `successStateId`;
- a transition appears at most once;
- cycles are forbidden in the selected success path;
- every mutating candidate action reachable before success appears in the
  selected path or the case is `ED-CONTRACT-001`;
- each transition's `candidateActionId` resolves to one `ActionCandidate`,
  which resolves to one `ActionContract`.

The evaluator derives cost from that chain; the candidate cannot supply an
aggregate:

- `commitments`: count actions whose mutation is
  `external-irreversible`, plus unconfirmed `external-reversible` actions.
- `contextSwitches`: count adjacent state surfaces whose accepted
  `contextId` differs.
- `decisionLoad`: sum the referenced action contract's `decisionCost`.
- `interruptions`: count actions whose `interruption` is not `none`.
- `recoveryDebt`: for each mutating transition, inspect every reachable
  failure/recovery branch before success and count each branch that omits any
  required preserved ID. One preserving branch never masks another losing
  branch.

Each derived field is compared independently with the Journey budget.

## 9. Trace

```ts
type AcceptedTrace = {
  capabilityId: StableId;
  journeyId: StableId;
  productStateIds: StableId[];
  acceptanceIds: StableId[];
  orderedStateKinds: StateKind[];
  requiredActionIds: StableId[];
};

type TraceLink = {
  capabilityId: StableId;
  journeyId: StableId;
  surfaceIds: StableId[];
  stateIds: StableId[];
  actionIds: StableId[];
  wireflowNodeIds: StableId[];
  evidenceIds: StableId[];
};
```

Drift detection compares the candidate's reachable ordered state kinds and
required action IDs with `AcceptedTrace`. A missing or inserted commitment,
decision surface or mode choice is `ED-DRIFT-001`.
`orderedStateKinds` contains at least entry and result phases. It is a
sequence: distinct states may repeat the same kind.
The selected path remains the exact sequence used for cost derivation.
Reachable alternatives before success are additionally checked for non-recovery
decisions: positive decision cost, option choice, mode selection or interruption
requires accepted action intent. Zero-decision navigation and explicit recovery
remain legal supporting branches; a candidate trace alone cannot accept them.
Capability, Journey, product state and acceptance IDs must all resolve from
`ProductIntent`; evidence `claimId` resolves to one acceptance ID.

## 10. Evidence Requirements And Records

```ts
type EvidenceLevel =
  | "L1_CONTRACT"
  | "L2_VISUAL"
  | "L3_DYNAMIC"
  | "L4_RUNTIME";

type PerformanceBudget = {
  id: StableId;
  claimId: StableId;
  platform: Platform;
  runtimeProfile: string;
  metric: {
    name: string;
    comparator: "<=" | ">=";
    threshold: number;
    unit: string;
    environment: string;
    workload: string;
    measurementMethod: string;
    samplePolicy: string;
    percentile: "p50" | "p75" | "p95" | "p99" | "single";
  };
  evidenceRequirementId: StableId;
};

type EvidenceRequirement = {
  id: StableId;
  claimId: StableId;
  level: EvidenceLevel;
  platform: Platform;
  runtimeProfile: string;
  inputMode:
    | "source"
    | "pointer"
    | "keyboard"
    | "touch"
    | "assistive-technology"
    | "reduced-motion";
  locale: string;
  viewport: {
    widthCssPx: number;
    heightCssPx: number;
    devicePixelRatio: number;
  };
  resolvedTheme: "light" | "dark";
  contentMode:
    | "default"
    | "empty"
    | "long"
    | "localization-expansion"
    | "failure"
    | "recovery";
  stateIds: StableId[];
  assertionIds: StableId[];
  metric?: {
    name: string;
    comparator: "<=" | ">=";
    threshold: number;
    unit: string;
    environment: string;
    workload: string;
    measurementMethod: string;
    samplePolicy: string;
    percentile: "p50" | "p75" | "p95" | "p99" | "single";
  };
};

type EvidenceRecord = {
  id: StableId;
  requirementId: StableId;
  level: EvidenceLevel;
  status: "observed" | "unproven";
  sourceDigest: Digest;
  artifact?: string;
  artifactDigest?: Digest;
  inspectedById?: StableId;
  observedAt?: string;
  platform: Platform;
  runtimeProfile: string;
  inputMode: EvidenceRequirement["inputMode"];
  locale: string;
  viewport: EvidenceRequirement["viewport"];
  requestedTheme: "light" | "dark" | "system";
  resolvedTheme: EvidenceRequirement["resolvedTheme"];
  contentMode: EvidenceRequirement["contentMode"];
  stateIds: StableId[];
  assertionIds: StableId[];
  metricObservation?: {
    name: string;
    value: number;
    unit: string;
    environment: string;
    workload: string;
    measurementMethod: string;
    samplePolicy: string;
    percentile: "p50" | "p75" | "p95" | "p99" | "single";
  };
};
```

Exact matching requires equality for requirement ID, level, platform, runtime,
input mode, locale, all viewport dimensions/DPR, resolved theme, content mode,
state IDs and assertion IDs. `sourceDigest` must equal the current candidate
digest. A satisfying record has `status=observed`; observed L2-L4 records
require artifact path, artifact digest, inspector and canonical timestamp.
When the requirement contains `metric`, `metricObservation` is mandatory.
Metrics must exactly match name, unit, environment, workload, method, sample
policy and percentile, then satisfy the requirement comparator.

## 11. Complete Candidate Aggregate

```ts
type ExperienceCandidate = {
  platform: Platform;
  copyNodes: CopyNode[];
  surfaces: SurfaceCandidate[];
  actions: ActionCandidate[];
  authorityAssertions: AuthorityAssertion[];
  states: StateNode[];
  transitions: Transition[];
  recoveryBranches: RecoveryBranch[];
  journeys: JourneyCandidate[];
  traces: TraceLink[];
  evidence: EvidenceRecord[];
};
```

This is the only candidate shape. Validators do not accept partial aggregates.

## 12. Findings And Rule Catalog

```ts
type LoadedRuleCatalog = Record<StableId, {
  severity: "blocking" | "unproven" | "warning";
  disposition:
    | "changes-required"
    | "unproven"
    | "ready-for-independent-review";
  exitCode: number;
  owner: string;
}>;

type RuleId = keyof LoadedRuleCatalog;

type ExperienceFinding = {
  id: StableId;
  ruleId: RuleId;
  severity: "blocking" | "unproven" | "warning";
  owner:
    | "product"
    | "content"
    | "information-architecture"
    | "journey"
    | "state"
    | "ui-identity"
    | "prototype"
    | "platform"
    | "implementation"
    | "evidence";
  location: string;
  observed: string;
  consequence: string;
  correction: string;
};
```

`rules.json` is the only source for valid IDs, severity, disposition, exit
behavior and default owner. The schema validates each finding against the
loaded catalog; fixtures and evaluator code cannot override those fields.

## 13. Evaluation Result

```ts
type EvaluationResult = {
  kind: "peers-touch-experience-findings";
  schemaVersion: 1;
  caseId: StableId;
  evaluatedAt: string;
  evaluatorVersionDigest: Digest;
  caseDigest: Digest;
  contractDigest: Digest;
  candidateDigest: Digest;
  disposition:
    | "changes-required"
    | "ready-for-independent-review"
    | "unproven";
  derivedPathCosts: Record<StableId, PathCost>;
  findings: ExperienceFinding[];
  unprovenEvidenceRequirementIds: StableId[];
};
```

Disposition precedence:

1. any blocking finding -> `changes-required`;
2. otherwise any unproven evidence -> `unproven`;
3. otherwise -> `ready-for-independent-review`.

`passed` is not legal.

## 14. Review Receipt

```ts
type ReviewReceipt = {
  kind: "peers-touch-experience-review";
  schemaVersion: 1;
  caseId: StableId;
  caseDigest: Digest;
  contractDigest: Digest;
  candidateDigest: Digest;
  resultDigest: Digest;
  reviewerId: StableId;
  reviewedAt: string;
  decision: "accepted" | "changes-required" | "unproven";
  findingIds: StableId[];
  reviewerFindings: IndependentReviewFinding[];
};

type IndependentReviewFinding = {
  id: StableId;
  category:
    | "product"
    | "content"
    | "information-architecture"
    | "journey"
    | "state"
    | "ui-identity"
    | "accessibility"
    | "performance"
    | "evidence";
  severity: "blocking" | "warning";
  location: string;
  evidence: string;
  observed: string;
  consequence: string;
  correction: string;
};
```

The receipt is valid only when:

- all digests match current immutable inputs/result;
- `reviewerId` differs from contract, candidate, evidence and expectation
  author IDs and every evidence inspector ID;
- timestamp is canonical.
- `findingIds` is the exact set of evaluator result finding IDs; no current
  finding may be omitted and no stale finding may be added.
- the complete receipt remains content-addressable through its canonical
  digest; any changed reviewer, decision, finding or input binding produces a
  different receipt digest.

Decision is exhaustive:

| Evaluator disposition | Independent blocking finding | Legal decision |
|---|---|---|
| `ready-for-independent-review` | no | `accepted` |
| `ready-for-independent-review` | yes | `changes-required` |
| `changes-required` | any | `changes-required` |
| `unproven` | no | `unproven` |
| `unproven` | yes | `changes-required` |

`accepted` therefore requires a ready evaluator result, complete finding
binding and zero blocking reviewer findings. Warnings may remain but are
preserved in the digest-bound receipt.

The evaluator never creates this receipt.

## 15. Calibration And Blind Holdouts

```ts
type ExpectedCalibration = {
  disposition: EvaluationResult["disposition"];
  expectedRuleIds: RuleId[];
  expectedFindingIds: StableId[];
};

type HoldoutLedgerRecord = {
  kind: "peers-touch-experience-holdout-record";
  schemaVersion: 1;
  holdoutId: StableId;
  caseDigest: Digest;
  firstResultDigest: Digest;
  reviewReceiptDigest: Digest;
  evaluatorSnapshotDigest: Digest;
  promotedCaseId?: StableId;
  promotedCaseDigest?: Digest;
};
```

Calibration suite rules:

- each enforceable rule has a positive, negative and boundary fixture;
- expectation author is independent of all input authors;
- `expectedRuleIds` and `expectedFindingIds` are exact unique sets emitted by
  evaluation; any missing or additional rule or finding fails the fixture.
- fixture expectations are compared with evaluator output, never generated by
  the runner;
- `fixtures/holdout/` is excluded from calibration discovery;
- first blind evaluation produces a result only;
- independent review creates a `ReviewReceipt`;
- promotion creates a new calibration case that references the immutable blind
  receipt digest; the original holdout remains unchanged.
- holdout cases, first results, receipts and ledger records use their content
  digest as filename; loaders verify path/digest equality.
- one holdout ID resolves to exactly one sealed case/result/review chain across
  the complete ledger. A changed, duplicated or reused ID is rejected.
- promotion resolves the original case, first result and digest-bound receipt
  before accepting the new calibration case.
- every promoted calibration case resolves a reciprocal ledger promotion
  identity and digest, including when calibration is invoked separately.
- ledger records bind a content-addressed `evaluator-snapshots/` object with
  kind `peers-touch-experience-evaluator-snapshot`, schemaVersion `1`,
  sourceDigest, frozen rules and frozen grammar. Original result version is
  the canonical digest of source/rules/grammar digests. Historical integrity
  validates content addresses, case/contract/candidate bindings, frozen rule
  consistency and independent receipt; it does not rerun new code as old code.
- current reevaluation is separately returned as `currentResultDigest`. It
  never rewrites the immutable first result and does not inherit its review
  approval or claim historical deterministic replay.
- historical Case integrity does not apply new graph validation retroactively.
  If current validation/evaluation rejects an old addressed case, the chain
  remains historically valid and currentEvaluationStatus is `unproven`, with
  a null currentResultDigest and the current error. Frozen findings still
  determine their own legal disposition; no blocking result may be relabeled
  ready. Calibration IDs are unique and cannot reuse any sealed holdout ID.
- `calibrate`, `validate-holdouts` and `check` consume `--package-root` as the
  explicit external fixture/ledger root; omitted means repository calibration
  fixtures. Unsupported command options fail rather than being ignored.
- holdout promotion discovery ignores calibration files that cannot yet be
  parsed. The calibration manifest remains the owner that executes
  `validation-error` fixtures and compares their exact expected error code.

## 16. Lifecycle

```text
draft contract
  -> schema-valid
  -> independent contract review
  -> accepted contract
  -> Wireflow candidate
  -> deterministic findings
  -> candidate remediation
  -> independent Wireflow review receipt
  -> high fidelity
  -> exact evidence-cell matching
  -> independent prototype review receipt
  -> production verification
```

The tool stores no mutable lifecycle state. Git sources and explicit
digest-bound artifacts remain authoritative.

## 17. Comparative Experience Review Supplement

The canonical comparative types and lifecycle are defined in
[comparative-experience-review.md](./comparative-experience-review.md). They
supplement rather than replace the single-candidate model in this document.

Boundary:

- `ExperienceCase` remains the canonical Peers contract/candidate/evidence
  aggregate.
- `JourneyObservation` is the identity-neutral comparison projection and does
  not contain Peers UI Grammar or product identity.
- `PairedExperienceCase` binds one frozen Outcome Oracle, one Comparison
  Context and two independently reviewed blind legs.
- `ComparisonEvaluation` contains only deterministic assertion differential,
  observed path cost, earliest divergence and `UNPROVEN` cells.
- `BlindedDeltaReport` adds authored mechanism, consequence, falsifier and
  causal level before identity reveal.
- `IdentityMap` and the current Peers EDX binding are sealed until the blind
  review is accepted.
- `CausalDeltaReport` adds Peers direction, owner, delta kind and Product
  disposition after reveal.
- `TargetContractDelta` is a reviewed proposal. It does not mutate
  `ExperienceContract`.

Every comparative artifact uses canonical SHA-256 binding. A changed Oracle,
Context, observation, leg evaluation/review, pair evaluation, blind review,
identity map or disposition review invalidates all dependent artifacts.

## 18. Proposed Event-Aware Case Contract

> **Status**: accepted architecture, EDX-EVT-D01..04
> **Date**: 2026-12-09
>
> Exact accepted fields follow. Sections 1-17 retain shared and synchronous
> semantics; this section extends those fields at the same executable owner.
> Architecture acceptance is not runtime or product admission. Integration
> follows [integration section 11](./integration.md#11-proposed-event-binding-integration).
>
> The separately accepted correction in section 19 was reviewed by the same
> original independent reviewer on 2026-12-10. Its plural fields below replace
> the initial singular representation; historical addressed bytes are unchanged.

### 18.1 Accepted Sources And Bindings

The model adds optional, non-empty `eventSources`, `asyncActions` and
`externalEvents` collections to `ExperienceContract`, and optional, non-empty
`asyncBindings` and `eventBindings` collections to `ExperienceCandidate`.
Only used collections are present; IDs are unique, references total, and every
entry is used. A synchronous-only Case keeps its existing field sets and
`schemaVersion: 1`. This is one structural union, not a legacy decoder or
fallback. New source semantics are bound by the current evaluator source
digest; older binaries reject the new fields rather than silently misread them.

```ts
type EventSourceRef = {
  path: string;                 // repository-relative regular source file
  blobDigest: Digest;           // SHA-256 of its complete supplied bytes
  lineStart: number;            // positive inclusive lines
  lineEnd: number;
  symbol?: string;
};

type EventSourceContract = {
  id: StableId;
  authority: "accepted-product" | "accepted-client";
  source: EventSourceRef;
  clause: string;
  statement: string;
};

type PublicationPolicy = {
  channelId: StableId;
  generationKey: StableId;
  capturedEpochKey: StableId;   // captured at the original owner's read/start
  currentEpochKey: StableId;    // latest owner fence, not a reply revision
  freshness: "captured-epoch-equality";
  sourceRefs: EventSourceRef[];
};

type PublicationCapture = {
  channelId: StableId;
  capturedEpochRef: StableId;
  currentEpochRef: StableId;
  currentEpochEffect: "retain" | "advance";
  sourceRefs: EventSourceRef[]; // original capture and any pre-capture advance
};

type EventOutcome = {
  id: StableId;
  resultKind: StateKind;
  meaning: string;
  sourceRefs: EventSourceRef[];
  publicationEffects: PublicationEffect[];
  rawOutcomeId?: StableId;      // required iff the owner declares rawOutcomes
};

type AsyncActionContract = {
  id: StableId;
  journeyId: StableId;
  actionContractId: StableId;
  sourceContractIds: StableId[]; // EventSourceContract, never rubric-only
  completionOwner: StableId;    // original callback/readback owner
  identityKeys: StableId[];     // exact immutable request-scope keys
  occurrenceKey: StableId;      // original per-activation execution identity
  pendingProductStateId: StableId;
  outcomes: EventOutcome[];     // exhaustive declared conditional outcomes
  publicationPolicies?: PublicationPolicy[];
  rawOutcomes?: RawEventOutcome[];
};

type ExternalEventContract = {
  id: StableId;
  journeyId: StableId;
  kind: "entry" | "lifecycle" | "publication";
  sourceContractIds: StableId[];
  producerOwner: StableId;
  eventName: string;            // actual mount/lifecycle/publication signal
  identityKeys: StableId[];
  recurring: boolean;
  outcomes: EventOutcome[];
  publicationPolicies?: PublicationPolicy[];
  rawOutcomes?: RawEventOutcome[];
};

type IdentityBinding = {
  key: StableId;
  valueRef: StableId;           // symbolic identity lineage, not live proof
  source: EventSourceRef;
};

type AsyncActionBinding = {
  id: StableId;
  asyncActionContractId: StableId;
  identityBindings: IdentityBinding[];
  occurrenceRef: StableId;      // symbol instantiated freshly at each start
  occurrenceSource: EventSourceRef;
  pendingStateIds: StableId[];  // includes start destination and live variants
  sourceRefs: EventSourceRef[];
  publicationCaptures?: PublicationCapture[];
  epochAdvances?: EpochAdvance[];
};

type ExternalEventBinding = {
  id: StableId;
  eventContractId: StableId;
  identityBindings: IdentityBinding[];
  sourceRefs: EventSourceRef[];
  publicationCaptures?: PublicationCapture[];
  epochAdvances?: EpochAdvance[];
};

type PublicationCondition =
  | {
      channelId: StableId;
      kind: "captured-epoch-equality";
      capturedEpochRef: StableId;
      currentEpochRef: StableId;
      generationRelation: "same-generation";
      epochRelation: "equal-current" | "superseded";
      currentEpochEffect: "retain" | "advance";
      sourceRefs: EventSourceRef[];
    }
  | {
      channelId: StableId;
      kind: "foreign-generation";
      sourceRefs: EventSourceRef[];
    };
```

The source loader verifies explicit bytes, digest, containment and line ranges
before pure evaluation. A basis clause must actually be an accepted owning
requirement, not merely a resolvable document or proposed mechanism.
Independent review checks that semantic acceptance; a digest proves identity,
not truth. All event sources also enter the existing SourceFence inventory.

Every binding supplies exactly its contract's identity keys, once each. A
symbol names the same source-defined identity on every connected edge; it
cannot alias a different request, resource or generation. Request identity and
device-permission publication identity are separate. A session/Turn/attempt
completion cannot bind only a conversation. Publication-policy keys must be
source-backed; identical channel IDs must declare identical policy. This
model deliberately narrows freshness to the verified captured-epoch fence.
It does not define owner-monotonic response revisions: that distinct mechanism
would require its own accepted source and closed policy arm, not an alias.
Reset or generation change terminates the old lineage. Epochs are never
compared numerically across generations.
`occurrenceKey` is separate from immutable request keys: retrying the same
cancellation request still creates a distinct local execution instance.
`occurrenceSource` must show how the original owner correlates that instance
and rejects older callbacks. A request ID or method name alone is insufficient;
if the source lacks an occurrence discriminator, that binding remains a gap.

Each policy channel is covered exactly once by a binding capture or a
source-backed initiation advance. Policy-free bindings have neither.
Capture and condition refs resolve to that binding's
source-defined capture slot and the same channel's current epoch. Captured
epoch is immutable for that occurrence even while current epoch advances.
`advance` means the actual owner increments its current fence; `retain` means
it does not. Neither invents a reply revision or assigns `r+1` to a response.
An advance before capture establishes equality for the new capture and
supersedes earlier captures in that channel.

`PublicationCondition` declares a guarded source predicate, not an observation:

| Condition | Legal publication effect | Legal current-epoch effect |
| --- | --- | --- |
| Same generation, captured epoch equals current epoch | `publish-current`, or source-backed `none`/`retain-current` | Publish retains or advances exactly as the owner; none/retain retains |
| Same generation, captured epoch has been superseded | `retain-current` | `retain` only |
| Foreign generation | `retain-current` on a source-backed discarded external observation only | No comparison or update fields |

An async completion requires same-generation occurrence/request identity
before applying freshness. A superseded completion may consume only its own
live occurrence while retaining current facts. A foreign callback cannot
publish or consume a successor; it is not a legal completion arm. A discarded
external observation cannot settle any request. A source-backed `none`
diagnostic may have an equal-current/retain condition and leaves channel
facts and epochs unchanged; policy-free outcomes have `publicationEffects:[]`.
An uncaptured channel publishes only as an independently guarded source
consequence or an admitted atomic capture-free handler, as defined in section
19. Missing, contradictory or unsupported source predicates
fail closed. No predicate or source binding clears an observed requirement.

The permission owner supplies the concrete distinction:
`computerUseControl.ts:254-263` advances task and captures the advanced Authorize permission epoch;
`:267-270` publishes on permission equality without advancing that permission epoch.
The background read at `:141-149` captures both channels without advancing, tests permission equality,
then advances before publication. Thus a fresh reply at `r == current r`
publishes; `r+1` is not its identity. A successful background observation
can supersede that request's capture without clearing its pending occurrence.
The generation check and disposal boundary are separate from epoch equality.

### 18.2 Closed Transition Union

```ts
type TransitionCommon = {
  id: StableId;
  journeyId: StableId;
  fromStateId: StableId;
  toStateId: StableId;
  preserves: StableId[];
  authoritativeReadback: boolean;
};

// Exactly the current atomic action/response shape.
type SynchronousTransition = TransitionCommon & {
  candidateActionId: StableId;
};

type TransitionTrigger =
  | {
      kind: "action-start";
      candidateActionId: StableId;
      bindingId: StableId;      // AsyncActionBinding
    }
  | {
      kind: "action-completion";
      startTransitionId: StableId;
      occurrenceRef: StableId;  // initiating binding's same live instance
      outcomeId: StableId;      // initiating AsyncActionContract outcome
      publicationConditions?: PublicationCondition[];
      epochAdvances?: EpochAdvance[];
    }
  | {
      kind: "external-event";
      bindingId: StableId;      // ExternalEventBinding
      outcomeId: StableId;
      publicationConditions?: PublicationCondition[];
      epochAdvances?: EpochAdvance[];
    };

type TriggeredTransition = TransitionCommon & {
  trigger: TransitionTrigger;
};

type EventAwareTransition = SynchronousTransition | TriggeredTransition;
```

Each object matches exactly one closed arm. Top-level `candidateActionId` and
`trigger` together, unknown keys, a candidate action on a completion, or
unresolved source/outcome/binding references are invalid. The start's candidate
must bind the AsyncActionContract's action and Journey; its destination is a
declared `pending` StateNode. Every declared pending state remains visible in
the trace and maps to `pendingProductStateId` through the existing product
state/trace coverage. A response cannot bypass pending.

A completion's target kind and meaning match its declared outcome. Its
original callback/readback is the contract's `completionOwner`; the initiating
source edge determines the action and identity. An external-event target
matches its own outcome and original producer. External events may start an
owner status observation but never request permission, cancellation, new
Agent work or another action effect. They cannot stand in for completion of a
named request; such a signal uses the completion arm and its initiating token.

### 18.3 All-Path Causality And Replay

Every traversal of `action-start` creates a fresh proof-local occurrence token
for that start definition and identity binding. Stable IDs identify the
definition, not the number of activations. A second traversal after settlement
is a second activation and receives a new token; no control-ID deduplication
is allowed. Starting the same definition while its token is live is invalid.
The live exclusion is also keyed by `(actionContractId, identityBindings)`,
so a second start definition or alias cannot bypass pending disablement for
the same request. Independent source-backed identities are not conflated.
An event-aware Journey cannot use an atomic synchronous arm to bypass an
AsyncActionContract for the same action intent; every use of that action in
that Journey follows its declared asynchronous lifecycle.

Explore reachable configurations `(stateId, liveStartIds, guardEnvironment)`
from entry with an empty live set. `guardEnvironment` is the finite
source-backed abstraction defined below, not a numeric revision history.
A completion is legal only if its named start is live in **every applicable**
configuration reaching its source. Applicability is evaluated from that
configuration's guards; the completion cannot guard on token presence to
exclude an otherwise possible bypass. It consumes exactly that token.
Merely finding the start somewhere in the graph, ordinary state dominance, or
proving one selected path is insufficient. A join that can be reached without
the initiator, a foreign binding, or a duplicate completion after consumption
fails closed. A non-completion edge cannot clear a token.
Missing-start and replay checks precede freshness filtering: an absent
capture/token cannot make a completion silently inapplicable. If any
reachable source configuration lacks the named start, reject that completion
edge, even if the author assigned an equal/superseded predicate. For
configurations with a valid live occurrence, guards then distinguish its
actual possible publication outcomes. This preserves all-path dominance.

`occurrenceRef` resolves to the initiating binding's freshly instantiated
token, not to any earlier invocation with the same static ID. The completion
predicate requires equality of the original `occurrenceKey` and immutable
request keys with that live token. A late completion of occurrence N cannot
consume N+1 after another activation. Actual source must establish that fence;
observed runtime claims additionally bind the concrete occurrence identity in
their original evidence. The finite live-set analysis checks causal structure,
not an unobserved callback's actual identity.

External events preserve live tokens and cannot replace their request identity.
They can update independent permission facts while a request stays pending;
completion of a stale reply only settles that request and retains newer facts.
All declared outcomes need a reachable completion branch while the token is
live under their satisfiable source guards. Every pending configuration has
a route to each source-possible completion class, including explicit
failed/unknown outcomes where defined. An equal-current publication is not
required or counted as available in a superseded configuration. A successful
terminal state cannot retain a live token.

The guard abstraction has these exact finite components:

- One channel lineage per used PublicationPolicy: `current` or `ended`.
- One capture group per live start and per used external-event read binding,
  with independent `equal-current`, `superseded` or `foreign-generation`
  relations for its captured channels. A start group exists only with its
  live token. External groups describe the original read, not a fabricated
  activation. An atomic capture-free handler has no read group.
- One incoming raw class from the complete contract raw domain, or an exact
  direct outcome when no raw domain exists, at a delivery boundary. Owner
  alternatives are finite inputs, not simultaneous observations.

Each canonical Journey starts from its own `startStateId` with an empty live
set and empty capture/outcome slots in its source-backed current generation.
Case-bound Reasoning must retain one exact root for every such Journey as
defined in [review-result section 15.2](./review-result.md#152-total-per-journey-roots-and-coverage).
Neither the Case nor its Reasoning projection adds a combined user Journey
or a transition between disjoint entries. Token, identity, guard and recovery
paths cannot cross Journey ownership. Total original Case state/transition
and root coverage is mandatory; a valid single component is not complete proof.

Slots derive from used bindings/transitions, already bounded by 16 start
definitions and 1,024 transitions. The reachable configuration budget of
65,536 includes **all** guard valuations and source capture/update steps;
it is shared across all Journey components, not restarted at each entry.
The state/transition/start-definition limits likewise apply to the total
Case/result; eight live starts is a per-configuration maximum. There is no
separate unlimited guard search. The abstract domains do not
store integer epochs, arbitrary occurrence counts or new runtime IDs.

Only the following source-backed guard updates are legal. Initiation advances
run before captures; each capture applies its declared advance/retain, then
the group stores equality for every captured channel in the current generation.
A channel advance marks every existing same-generation
capture `superseded`; retain changes none. Completion removes its own capture
with its live token. External delivery retires its read capture and preserves
all action tokens. An external owner's actual read-initiation/capture is an
internal guard step at its cited source boundary, not a visible behavior edge,
action, cost or accepted trace step. Its initiation/in-flight exclusion and
allowed rescheduling must match the original producer. It cannot create
success or act as request completion. Missing capture/update source is an
unsupported binding, not nondeterministic permission to assign a guard.

Generation end marks outstanding captures foreign and ends that analysis
lineage without success. A successor starts at its own entry with an empty
live set; no edge carries old tokens into it. Discarded foreign observations
are non-effects, never completion routes. All configuration guards, visible
pending variants and endpoint outcomes must agree. A declared pending-newer
state with an equal-current capture, or an edge publishing under superseded
guards, is contradictory and invalid.

For a delivered outcome, the verifier samples its raw input when declared,
requires exactly one applicable presentation in the current state, evaluates
every condition in the same pre-delivery configuration, and then
applies the declared update. It checks complete outcome coverage over those
guarded routes. It never treats relation text as verified freshness, counts
mutually exclusive guards as simultaneously enabled, or restores equality
after supersession without a new source capture. Model replay/dominance
challenges therefore include the guard environment as well as live tokens.

This proves the legality and coverage of modeled events, not that a network
reply eventually arrives. Infinite waiting is not silently called success.
Missing timeout/failure semantics remain an upstream gap, not an invented
timer. Duplicate or stale observations are rejected or represented as
source-backed non-effects; they do not replay the original OS input.

The budgets in design section 12.4 apply only to event-aware graphs. Causal
validation visits each complete configuration once; ranking separately settles
minimum distances and may relax an earlier tentative distance. Neither
expands arbitrary activation counts.
Recurring event-only cycles require `recurring:true` and its accepted source
basis. They preserve liveness and cannot contain a completion without a fresh
start. Selected success chains are acyclic; a recovery chain may end at its
original unknown state after token consumption. Bounds or an illegal reachable
configuration produce a non-admitting validation error with the exact path,
not a weaker rule or a partial result.

### 18.4 Exact Accepted Trace And Cost

Event-aware Journeys add a required `triggerTrace` to their existing
`AcceptedTrace`. Synchronous-only Journeys do not need the field.

```ts
type AcceptedTriggerStep =
  | { kind: "synchronous-action"; actionContractId: StableId }
  | { kind: "action-start"; asyncActionContractId: StableId }
  | {
      kind: "action-completion";
      startStepIndex: number;   // earlier action-start in this same trace
      outcomeId: StableId;
    }
  | { kind: "external-event"; eventContractId: StableId; outcomeId: StableId };
```

The selected transition sequence exactly matches `triggerTrace` and all
`orderedStateKinds`, including repeated kinds. `requiredActionIds` equals the
ordered synchronous/start action projection, retaining repetitions for real
activations; it has no completion or synthetic event controls. There are not
two independently editable action truths.

Action commitment, decision load and action-interruption cost apply once at
each synchronous/start traversal. Completion never adds those action costs.
Context switches still count on **every** transition using accepted surface
contexts, including actual external OS return. Recovery debt is attributed
once to each initiating mutating traversal over all its reachable conditional
failure/recovery branches, not charged again on completion. The existing
component-wise budget, mutation/confirmation semantics and evidence rules
remain unchanged.

Every reachable off-path activation of a mutating action is still blocking
unless it is the declared recovery entry under the original recovery contract.
The complete recovery chain is inspected; naming a recovery entry cannot hide
another effect. Passive completion is excluded from a *new* mutation charge
only after all-path causal proof. Non-mutating decisions retain accepted-action
drift checks. External events require accepted event intent and outcome
coverage rather than a fabricated ActionContract.

### 18.5 Recovery With Intermediate States

The original direct `RecoveryBranch` remains valid for synchronous recovery.
An asynchronous branch retains every original field and adds:

```ts
type RecoveryCompletionPath = {
  outcomeId: StableId;
  transitionIds: StableId[];    // whole entry -> pending -> outcome chain
  returnStateId: StableId;
  authorityAssertionId?: StableId;
};

type AsyncRecoveryBranch = RecoveryBranch & {
  completionPaths: RecoveryCompletionPath[];
};
```

`recoveryTransitionId` is the initiating start; its candidate remains
`recoveryActionCandidateId`. Each completion path starts with that edge,
contains the same start's completion, and ends at its exact declared return.
Every edge's guard must be satisfiable along that path; paths under
contradictory equal/superseded guards cannot satisfy outcome coverage.
Intermediate external-event edges are allowed only when bound to the original
owner. The successful path ends at the branch's original `returnStateId`;
all unsuccessful outcomes retain their explicit failure/unknown state and
its recovery entry. Returning to unknown is unresolved recovery, not successful
authority reconciliation or a substitute allowed-success state.

Each traversed edge preserves the union of the branch's original input and
the Journey's required durable identities. The declared eventual return retains
the original focus/return contract; no new focus action is invented. Validation
starts at every reachable configuration produced by this recovery start and
inspects all outgoing edges until the exact return for its delivered outcome.
This includes optional observations, loops, and intermediate edges after the
completion. An observation binds the original immutable request keys and values
and shares an accepted source contract with the recovery owner; matching a
producer's name is not ownership proof.

All declared completion outcomes have complete satisfiable paths. The separate
finite recovery-region traversal checks every reached edge, not just the
author's path list, and rejects any additional activation or foreign occurrence
consumption. Each reached configuration must retain a route to its declared
return; generation disposal may instead end that lineage without success.
Every authored path remains contiguous and contains exactly one consumption of
its initiating occurrence. A chain may repeat the source state only as its final
unresolved return; recurring passive observations are checked as source-backed
loops rather than requiring infinitely many authored path entries.
Cycles do not justify omitting an outcome; a repeat Retry is a separate start
traversal and is separately charged if selected.

`AuthorityAssertion` fields and evidence minimums are unchanged. For an async
action, `actionCandidateId` still identifies the initiating action and
`transitionId` identifies its exact authority-bearing completion. The evaluator
resolves that action through the live start; it no longer requires a new
candidate action on the completion. The branch's successful assertion and
successful completion path name the same assertion. An external event cannot
satisfy an assertion belonging to an initiating action.

Existing `authoritativeReadbackOnUnknown`, `requiresAuthorityReconciliation`,
the accepted action's authority tuple and exact observed L3/L4 evidence still
apply. Every authority-bearing completion must pass the existing evidence
matcher. Unknown, missing, wrong-scope or simulated responses never become
confirmed success. The representation fix neither populates an assertion nor
changes full149's `requiredFor`.

### 18.6 Full149 Binding Example And Non-Claims

This is an example projection for owner review, not a replacement Case or an
accepted Product contract. Source clauses and field meanings are concrete;
new event/outcome IDs below are proposed design IDs only.

| Proposed binding | Original source and identity | Conditional states/outcomes |
| --- | --- | --- |
| `async.cancel-retry` binds existing `action.cancel-recovery` / `computer.retry` | `computerUseControl.ts:194-249`, `sameNativeScope`; request keys `sessionRef`, `conversationId`, `turnId`, `attemptId`; occurrence key `execution` (the captured object matched against `activeCommand.current`) | Unknown -> start -> pending -> `cancel.confirmed` only on matching original acknowledgement, or `cancel.unknown` on missing/wrong/lost reply; local retirement remains retired |
| `async.settings-authorize` binds `computer.settings.authorize` | `ComputerUseSettingsSection.tsx:12-76`; `computerUseControl.ts:251-283`; device permission scope and mounted generation; occurrence/captured epoch key `permissionRequestPublication`, current epoch `permissionPublication.current`; capture advances, equal-current publication retains epoch | Start -> pending; equal-current `permissions.current` permits still-missing grants after decline; `permissions.read-unavailable` retains previous confirmed facts; superseded `permissions.reply-superseded` settles only the same-generation request |
| `event.settings-entry` and `event.settings-return` | Settings Tools mount; existing focus/visibility handlers at `computerUseControl.ts:178-180` | Checking -> current or read unavailable; no new Authorize activation |
| `event.permission-publication` | Existing reconciliation/publication fence at `computerUseControl.ts:138-169`; capture `observedPermissions`, current `permissionPublication.current`; capture retains epoch, equal-current publication advances it | Latest known grant/missing/revoked facts replace older facts; while Authorize is live, its capture becomes superseded and target remains a pending variant until that occurrence completes |

Actual `EventSourceRef` digests/ranges must bind supplied original files, and
accepted source clauses must support each outcome before the example can
become a legal Case. Symbolic occurrence and publication predicates do not
attest an OS grant, exact acknowledgement or rendered pending sample.
Full149's existing review/high-fidelity/production `requiredFor` sets and
original unproven cells are copied unchanged by later authoring, not inferred
from this table or reduced to obtain a ready evaluator result.

## 19. Delivery And Independent Fence Correction

> **Status**: accepted amendment to EDX-EVT-D01/D02/D04, 2026-12-10.
> The same original independent reviewer accepted ready digest `537795fb...`
> in `event-correction-independent-rereview.md/.json`, architecture only.
> Original acceptance and frozen expectations remain immutable.

### 19.1 Raw Class And Exact Presentation

The raw result of a read is not a complete visible state. Reconcile may
capture while Authorize is pending, deliver after Authorize settles, and
present the same granted/missing/error class differently. The raw class must
not be tied to the state at capture or manufactured from the current edge.

```ts
type RawEventOutcome = {
  id: StableId;
  meaning: string;              // source-defined payload/error classification
  sourceRefs: EventSourceRef[];
};

type PublicationEffect = {
  channelId: StableId;
  effect: "none" | "publish-current" | "retain-current";
};

```

`EventOutcome` in section 18 is the exact presentation: its `resultKind`
equals the destination kind and its `meaning` equals `visibleMeaning`.
Both existing event contract types gain optional non-empty `rawOutcomes`.
If present, EVERY outcome supplies one resolving `rawOutcomeId`, every raw
class is used, and the contract defines a closed one-to-many mapping from raw
class to presentation IDs. If absent, `rawOutcomeId` is forbidden and the
outcome is already a complete direct result. This distinction describes
source semantics; it is not a legacy loader or permissive target arm.
The trigger still selects exactly one `outcomeId`; the destination must
match that presentation's literal kind and meaning. Outcome source references
justify both raw classification and contextual rendering.

At an external read's delivery boundary, the finite incoming input is its
`rawOutcomeId` when a raw domain exists. Sample EVERY class in that contract
domain independently of outgoing edges. Resolve it at the CURRENT source
state and current captured-fence relations. Exactly one matching presentation
edge must be applicable for each reachable context/raw class. Zero matches
is incomplete coverage; two matches is ambiguous publication. Neither is
silently filtered. A capture cannot store a pending presentation ID and later
force it into a settled state. No inference from outcome names, source text
or state kinds replaces the explicit mapping.

### 19.2 One Independent-Channel Representation

Section 18 contains ONE plural representation with the original leaf types.
There is no old/new decoder, alias or singular fallback. The established
synchronous action shape and all historical addressed bytes remain unchanged.

```ts
type EpochAdvance = {
  channelId: StableId;
  currentEpochRef: StableId;
  sourceRefs: EventSourceRef[];
};

```

The initial singular event fields are absent from live shapes and rejected,
not decoded. Every optional array is non-empty when present and unique by channel.
`publicationEffects` is exactly the owning policy's channel inventory; a
policy-free contract uses `[]`. All channel policies are identical wherever
their channel is shared. The same channel's current-epoch reference must
agree across bindings; capture slots remain per occurrence/read.

Every policy channel is accounted for by a binding capture or a source-backed
start/read-initiation advance. A capture and a separate advance must not
double-charge the same boundary's update. `EpochAdvance` means a real
increment of that channel's owner fence without requiring a fictional capture
of it. Its current reference and source range must resolve to that channel.
No numeric reply revision is added. Apply initiation advances before captures;
each capture then applies its own declared retain/advance and stores equality
for that channel. These steps belong to ONE read/occurrence, not multiple
independent reads.

All delivery conditions are tested against the SAME pre-delivery
configuration. A condition resolves only to that read/occurrence's captured
channel and the current channel reference. Then apply each declared advance
once, and supersede only captures of the advanced channel. A separate delivery
advance cannot duplicate a condition's advance. A channel without a predicate
may advance only as a source-backed consequence of the branch's actual
guard, for example Authorize's task advance under permission equality.
Publishing current facts requires a source-backed current guard; a superseded
condition cannot publish or advance its own channel. Foreign-generation
conditions permit only discarded external non-effects, never publication,
advance or completion.

A capture-free external binding with `epochAdvances` describes an immediate
admitted handler, not an awaited read. Its initiation and visible delivery
are one atomic boundary: apply its advance only when that handler accepts
the original payload/scope, then project the response. No internal capture
or interleaving step exists for it. The source's mounted generation and exact
scope match are required identity evidence; this is not a fictitious epoch
equality. Captured/awaited bindings cannot use this immediate interpretation.
The original `computer-use:status` handler at `:167-172` advances only task
after its `:135-137,168` scope checks; it never advances permission or settles
an Authorize occurrence, and does not imply unmatched Settings reception.

The corrected condition matrix is:

| Predicate | Channel effect | Epoch update |
| --- | --- | --- |
| Equal-current and same generation | `publish-current`, or source-backed `none`/`retain-current` | Publish follows the source's retain/advance; none/retain does not advance that channel |
| Superseded and same generation | `retain-current` | Retain only |
| Foreign generation | `retain-current` on discarded external observation | No comparison/update |
| No predicate | `none`, or an independently guarded consequence explicitly established by the owning source | No unguarded facts publication or invented update |

`none` with equal-current/retain is a guarded diagnostic: it may change the
visible reason but publishes no current channel facts. This does not equate an
error with missing permission, grant, revocation or authority readback.
If another channel in the same branch publishes, that channel keeps its own
effect and source guard. Suppression is a retained non-effect, not a fresh
error with its predicate removed.

### 19.3 Concrete Source Attribution

The read-only source is `apps/desktop/src/services/computerUseControl.ts`.
Exact file hashes are supplied in the separate architecture-ready artifact;
these line references describe its present source, not runtime observations.

| Boundary | Captures and actual updates | Result guard and effect |
| --- | --- | --- |
| Authorize `:254-263` | Task fence advances without a task capture; permission fence advances and is captured; mounted generation/scope retained | `current()` tests permission equality plus concrete scope/generation |
| Authorize result `:267-270` | Task advances; permission epoch is retained | Current permission guard permits facts/reason update; not a task-equality check |
| Authorize error `:272-276` | No channel advance or facts publication | Current permission guard permits diagnostic reason only; stale error cannot overwrite it |
| Authorize finally `:277-282` | No publication; generation check at `:279` | Same-generation settlement clears only that request's pending state |
| Reconcile capture `:141-142` | Task AND permission captured, neither advanced | One singleton read, two independent captured relations |
| Reconcile permission result `:146-149`, task/reason `:151-157` | Permission equality publishes/advances permission; task equality separately permits task/reason projection | A task-stale read may still publish current permission facts; permission staleness does not replace the task guard |
| Reconcile error `:158-161` | Neither channel advances or publishes facts | Task equality gates the diagnostic; permission equality is not its substitute |
| Reconcile finally `:162-165` | Own read retired, loading settled if not disposed | Does not settle an Authorize occurrence or fabricate a stale read for the next capture |

Successful reconciliation therefore declares the source-possible combinations
of task and permission relations, with a literal presentation outcome for
each raw class/current visible context. This singleton captures both channels
together and excludes another reconcile until retirement. Its incoming
same-generation pairs are task-current/permission-current,
task-superseded/permission-current, and task-superseded/permission-superseded.
An intervening permission advance is an Authorize start that also advances
task. Thus task-current/permission-superseded is not an incoming configuration
of this source. The read's own permission increment occurs during delivery,
after the incoming conditions were evaluated; it must not be sampled as a
fourth incoming pair. Other sources may support that pair only with their
own concrete update sequence. The generic independent-channel algebra is
not restricted to this source's reachable subset.

A raw error has a task-current
diagnostic presentation and, only where source-possible, a task-stale retained
presentation. Authorize's current read-error uses permission equality/retain
and none effects. The model must not demand that same current error from
superseded configurations. Conditional coverage remains complete over
satisfiable source predicates, not over contradictory labels.

### 19.4 Finite Causality And Integration

A capture group retains separate finite relations per channel in the SAME
configuration. Advancing task never supersedes permission captures, or the
reverse. External delivery removes its entire own group and its raw input;
it never removes an action occurrence. Completion removes only its own token
and group. Missing-start/replay checks still precede all conditions.
Generation end terminates all channels in the same source generation lineage;
foreign callbacks cannot compare epochs or consume a successor.

Current-state raw presentation is part of causal coverage, not an independent
ranking shortcut. Internal capture/input steps cost `(0,0)`; each visible
transition still adds one phase. Minimum-distance relaxation, global
determinism, total per-Journey roots and every canonical behavior mapping
remain unchanged. TOTAL 256 states / 1024 edges / 16 starts / 65536 reached
configurations and live 8 remain inclusive and unchanged. All raw inputs,
channel relations and internal closure count in that SAME global budget.
No limit is raised to fit full149.

The one helper, schema/evaluator, mapped Reasoning, ranking provenance, opaque
context, SourceFence and all 17 existing live consumer boundaries integrate
together after review. All original authority tuples, exact observed L3/L4
matching and full149 `requiredFor` remain mandatory. Historical integrity is
not rerun through the new schema and immutable artifacts are not migrated.
