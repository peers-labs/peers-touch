# Material Atlas — Design Decisions

> **Status**: draft
> **Version**: v0.1
> **Created**: 2026-12-10 · **Updated**: 2026-12-10
> **Owner**: Architecture / Acceptance Infrastructure

> Note: `D-01…D-11` are **architecture decision records (ADR)** — the
> justified design choices made while designing this program. They are **not
> tasks and not acceptance requirements**. Work items are tracked separately
> (the `requirement.*` ledger, `P5/P7/V/LARK` source labels, and execution
> plans). A decision ID explains *why* a choice is locked; it does not represent
> work to execute.

---

## 决策索引

| ID | 决策 | 状态 |
| --- | --- | --- |
| D-01 | Full-hierarchy ontology; requirements are first-class materials | proposed |
| D-02 | Federated projection plus thin cards; no new master registry | proposed |
| D-03 | Three registration tiers: universal expression, graded certification | proposed |
| D-04 | Canonical-only active IDs with a ratchet baseline for legacy debt | proposed |
| D-05 | Implement tooling in Node ESM with node:test | proposed |
| D-06 | Canonical ID grammar is kind-first | proposed |
| D-07 | Product availability and internal proof state are separate fields | proposed |
| D-08 | Public Atlas is generated inside `apps/official-site` | proposed |
| D-09 | Runtime instance and evidence IDs are immutable and never renamed | proposed |
| D-10 | Requirements get a business-owned tracked ledger; atlas consumes it | proposed |
| D-11 | Neutral `tooling/design-registry` root with domain packs; material is pack 1 | accepted |
| D-12 | Six role classes are the primary taxonomy trunk; building metaphor is analogy-only | accepted |
| D-13 | Unit-first composition lens answers "what materials does Desktop contain"; role classes group within a unit | accepted |

---

## D-01: Full-hierarchy ontology; requirements are first-class materials

**Status**: proposed
**Date**: 2026-12-10

### Context

The owner stated that every module and every requirement must be expressible as
materials, using the building / floor / room / furniture metaphor. The first
inventory design modeled capabilities, features, gates, and modules but had no
requirement node, so the 134-item acceptance handoff and the Lark `LARK-J*`
matrix had no canonical home in the graph.

### Decision

Adopt the campus → building → floor → room → furniture containment hierarchy
(see `design.md` §3). Add `requirement` and `design-doc` as first-class kinds.
Every known module and requirement must have a graph node; completeness is a
measured gate. Existing requirement IDs (`requirement.*`, `P5-*`, `P7-*`,
`V01–V15`, `LARK-J*`) are mapped to canonical requirement nodes with
`sourceRefs` preserved.

### Rationale

Without the requirement layer the atlas cannot answer "which requirement does
this gate prove" and cannot merge the scattered acceptance ledgers into one
backlog. The containment tree gives a stable, intuitive ownership path that
matches how the repository and the product are actually organized.

### Alternatives Considered

- Model only code/contract materials and keep requirements in reports: rejected,
  because reports are not machine-closed and the same-name/traceability problem
  persists.
- Make every requirement a hand-authored card: rejected, because it duplicates
  IDs already declared in `gates.yaml` and execution plans.

### Consequences

The scanner must extract requirement IDs from gates/plans/handoff ledgers and
map legacy working numbers. Coverage reporting must include requirements.
Historical reports keep their original numbering.

---

## D-02: Federated projection plus thin cards; no new master registry

**Status**: proposed
**Date**: 2026-12-10

### Context

The repository already has authoritative registries for modules, acceptance
contracts, gates, proto, routes, and skills. A separate hand-maintained BOM
would become a second source of truth and drift (the project explicitly rejects
chimney registries).

### Decision

Existing registries and source files remain authoritative. The scanner
federates them into a generated graph. Hand-authored cards under
`tooling/design-registry/packs/material/cards/` assert only what sources cannot
derive: confirmed owner, semantic parent/relationship, technique, and
non-testable rationale. Generated artifacts live under
`tooling/design-registry/packs/material/generated/` and are deterministic. The
scanner/gate code itself lives in `tooling/material-atlas/`.

### Rationale

Single source of truth plus a reproducible projection removes drift and avoids
a large duplicate data-entry migration. Cards stay small and reviewable.

### Alternatives Considered

- One unified registry that all owners edit: rejected, because it requires
  migrating every existing registry and creates a split-brain transition.
- Pure read-only inventory with no cards: rejected, because semantic ownership
  and technique cannot be extracted reliably.

### Consequences

The gate must verify generated output is up to date and that cards never
contradict authoritative extracted fields. Card schema must distinguish
asserted vs derived fields.

---

## D-03: Three registration tiers: universal expression, graded certification

**Status**: proposed
**Date**: 2026-12-10

### Context

There are 2,104 proto messages and thousands of i18n keys. Requiring a manual
ID card for every object would create registration noise and be abandoned.
Conversely, excluding small parts would violate the "every furniture has its
material" requirement.

### Decision

- T1 load-bearing materials get canonical IDs plus cards and hard gates.
- T2 derived populations get scanner-generated identity records and closure
  checks, no manual cards.
- T3 private functions/locals are not graph nodes; they remain reachable via
  code search under their owning furniture.

The T1/T2 classification is an explicit per-kind allowlist in `data-model.md`.

### Rationale

It preserves universal graph expression while concentrating human
certification where rename damage and cross-layer contracts justify it.

### Alternatives Considered

- Cards for every symbol: rejected as unusable.
- Only T1 objects in the graph: rejected by D-01 completeness requirement.

### Consequences

"Every material is expressible" is satisfied by scanner coverage; gate rigor is
proportional to tier. Promoting a kind requires an explicit decision.

---

## D-04: Canonical-only active IDs with a ratchet baseline for legacy debt

**Status**: proposed
**Date**: 2026-12-10

### Context

The owner decided active source must not retain aliases or compatibility maps.
But day-one enforcement over 87 collisions and thousands of legacy IDs would
make CI permanently red and block all work.

### Decision

Target state is canonical-only with no aliases. Enforcement uses a reviewed
ratchet baseline of existing violation fingerprints: new/changed materials must
be clean; legacy violations may only decrease; a zero class is promoted to full
blocking. Domain migrations delete temporary maps before merge.

### Rationale

It honors the no-legacy end state while keeping the gate effective immediately
and making progress measurable.

### Alternatives Considered

- Big-bang rename of all IDs before any gate: rejected, high risk and blocks
  acceptance work.
- Advisory-only gate: rejected, because advisory checks are ignored and the
  original chaos returns.

### Consequences

The baseline file is generated and reviewed; it must never be hand-edited to
erase violations. Each domain migration must shrink the baseline.

---

## D-05: Implement tooling in Node ESM with node:test

**Status**: proposed
**Date**: 2026-12-10

### Context

Existing governance tooling (`module-governance.mjs`, `document-index.mjs`,
`diagram-render.mjs`, experience-design) and the official site are Node/TypeScript.
Acceptance runtime tooling is Python. The atlas mostly parses JSON/YAML,
Markdown, TS/TSX, and proto and feeds an Astro site.

### Decision

Implement `tooling/material-atlas` in Node ESM (`.mjs`) with `node:test`, reusing
existing governance parsing conventions. Do not add a Python dependency.

### Rationale

Same ecosystem as the registries it reads and the website projection it
generates; easiest JSON/TS/Astro integration and consistent test tooling.

### Alternatives Considered

- Python to match acceptance-runner: rejected for this governance/projection
  surface; it would split the parsing stack.
- TypeScript compiled package: deferred until the schema stabilizes; plain ESM
  avoids a build step for a fast-moving contract tool.

### Consequences

The gate is invoked through `make` and CI via Node; Python acceptance tools call
it as a subprocess where needed.

---

## D-06: Canonical ID grammar is kind-first

**Status**: proposed
**Date**: 2026-12-10

### Context

`id-contract.md` left open whether legacy all-dotted IDs such as
`acceptance.core.execution` are preserved or migrated, and the first grammar
draft mixed domain-first examples (`chat.feature.*`) with kind-first rules, so
several examples did not parse. The inventory also found cross-kind same-base
names.

### Decision

The first segment is always the kind. Standard segments are lowercase kebab;
proto type and decision tokens have their own allowed character sets. The closed
kind set and per-kind layouts are normative in `data-model.md` §1. Examples:
`gate.chat.native-two-client`, `capability.arch.acceptance-core-execution`,
`contract.chat.receipt.DeviceConsumptionReceipt`, `decision.EDX-EVT-D01`.
Legacy all-dotted architecture capability strings migrate to the kind-first
form inside their domain migration; both forms must not coexist in active
source.

### Rationale

A uniform grammar makes IDs parseable, sortable, and unambiguous across kinds.
The kind prefix resolves the 87 collisions without renaming domains.

### Alternatives Considered

- Preserve arbitrary dotted IDs and add a separate kind field: rejected,
  because the same string remains ambiguous and tooling cannot infer kind.
- UUIDs: rejected, because human-readable traceability is a core goal.

### Consequences

Domain migrations are atomic and update YAML, code selectors, tests, and docs
together. Historical evidence keeps old strings.

---

## D-07: Product availability and internal proof state are separate fields

**Status**: proposed
**Date**: 2026-12-10

### Context

Internal `UNPROVEN` is an engineering verification state. Displaying it on the
public site as product availability would mislead visitors; hiding it entirely
would lose the verification story.

### Decision

Public projection derives two independent fields: `releaseState` (product
design/release truth) and `proofState` (internal evidence, never emitted raw).
The public atlas shows product capability and platform availability from
release/design state, not from acceptance proof state. Internal-only details are
allowlist-filtered.

### Rationale

Prevents an UNPROVEN gate from being read as "feature does not exist" while
keeping the public page truthful about releases.

### Consequences

The generator needs an explicit public allowlist and a redaction test. Proof
status is available only in the internal engineering BOM.

---

## D-08: Public Atlas is generated inside `apps/official-site`

**Status**: proposed
**Date**: 2026-12-10

### Context

`peers-touch-show/apps/official-site` is a real Astro app with bilingual pages
and an existing `AtlasPreview.astro` component. A separate `peers-official-site`
worktree also exists as the published-site checkout.

### Decision

Generate `public-atlas.en.json` / `public-atlas.zh.json` from the canonical
graph and add `/en/atlas` and `/zh/atlas` routes in `apps/official-site` inside
the canonical worktree. The separate published-site worktree consumes the
released artifact through its normal sync/deploy path; its scope is confirmed
when delivery reaches deployment.

### Rationale

Co-locating the generator, data, and route lets CI validate the public build
against the graph and keeps one source. The existing `AtlasPreview.astro` is a
hardcoded architecture narrative canvas, not a data-driven atlas; it may share
visual primitives but the new route consumes generated JSON rather than
reusing that component as the data source.

### Consequences

Public JSON must be deterministic and pass redaction. Deployment to the live
site remains a separately authorized step.

---

## D-09: Runtime instance and evidence IDs are immutable and never renamed

**Status**: proposed
**Date**: 2026-12-10

### Context

Run, task, lease, message, device, Evidence ArtifactRef, Gitea PR number, and
protobuf field number are point-in-time facts or wire identities.

### Decision

These identifiers are excluded from canonical renaming and from the
old-ID-residue gate. New runs bind canonical material IDs; old evidence retains
original IDs. Proto package/message/field numbers are wire compatibility facts.

### Rationale

Rewriting evidence would destroy provenance and break wire compatibility.

### Consequences

The scanner/gate must distinguish stable material IDs from instance IDs and
must not flag the latter inside immutable Evidence Store and historical reports.

---

## D-10: Requirements get a business-owned tracked ledger; atlas consumes it

**Status**: proposed
**Date**: 2026-12-10

### Context

The design initially assumed `requirement.*` IDs already existed in
`gates.yaml`. Independent review and a direct search disproved this: zero
`requirement.` IDs exist in tracked gates, and the `P5-*`/`P7-*`/`V01–V15`
working numbers live only in gitignored `.local/reports` handoffs, while
`LARK-J*` live in the tracked Lark acceptance matrix. A federated scanner
cannot extract a requirement layer from reports that are not tracked.

### Decision

Create a tracked, business-owned requirement ledger at
`tooling/acceptance/requirements/` (YAML), owned by `pt-acceptance-engineering`
(the atlas program does not own requirement semantics). Seed it once through a
reviewed import that assigns canonical `requirement.<domain>.<slug>` IDs and
preserves every old number in `sourceRefs`. The atlas scanner reads this ledger
as the authoritative requirement source and validates its links to features
and gates. Until the ledger exists, `coverage --kind requirement` reports the
source as missing rather than claiming 100%.

### Rationale

The owner requires every requirement to be materialized. A tracked ledger makes
that completeness measurable and gives the acceptance process a single
requirement contract, while respecting the ownership firewall between generic
atlas infra and business acceptance content.

### Alternatives Considered

- Keep requirements only in `.local/reports`: rejected, gitignored and not
  reviewable or CI-visible.
- Let the atlas own requirement prose: rejected, it crosses into business
  acceptance ownership and duplicates the acceptance skill's contract.

### Consequences

The first Chat/Lark pilot includes a one-time reviewed import task. The ledger
must be reviewed by the acceptance business owner; the atlas gate validates
structure and closure only.

---

## D-11: Neutral design-registry root with domain packs

**Status**: accepted (owner chose option B on 2026-12-10)
**Date**: 2026-12-10

### Context

The owner needs a git-managed data store that uniformly records which entities
exist, expects future non-material business domains to store design data the
same way (they will not call their entities "materials"), and does not require
one JSON file. D-02 already makes existing registries authoritative, so a
hand-maintained master file would duplicate them. The initial proposal placed
the store under `tooling/material-atlas/registry/`; the owner directed a
neutral root now rather than waiting for a second domain.

### Decision

Create the domain-neutral **Design Entity Registry** at
`tooling/design-registry/`:

- root `index.json` registers packs; `registry.schema.json` is the generic
  shard envelope/entity/edge schema; `README.md` states the naming boundary.
- the first pack is `packs/material/` with `pack.json` (shard manifest),
  `entities/<kind>.json` (or `entities/<kind>/<domain>.json` for large kinds),
  `relations.json`, `cards/`, `generated/`.
- Each shard has a mode: `authored` (atlas-owned, e.g. campus/app/domain),
  `federated` (scanner-generated identity projection of an authoritative
  registry, committed lockfile-style), or `generated`.
- Future domains add `packs/<domain>/` with their own vocabulary and optional
  pack schema, reusing the core envelope.
- The Material Atlas scanner/gate **code** stays in `tooling/material-atlas/`;
  the neutral data lives in `tooling/design-registry/`.
- Seed v0.1 contains campus (1), app (7), domain (12). Remaining material
  shards are declared in `packs/material/pack.json` and populated by scanner.

### Rationale

A neutral root prevents the generic mechanism from being semantically locked to
the material metaphor; pack sharding keeps files reviewable and merge-safe;
committing federated shards gives a uniform git-visible inventory while drift
checks prevent divergent copies. Because all files were untracked at decision
time, the rename was cheap.

### Alternatives Considered

- One giant `entities.json`: rejected for 3,559+ IDs, poor diff/merge.
- Generated-only `bom.json` not committed: rejected; the owner wants a
  git-managed place to inspect entities.
- Keep `tooling/material-atlas/registry/` and promote later (option A):
  rejected by the owner in favor of the neutral root now.

### Consequences

The scanner reads authorities and writes/refresh federated pack shards; CI
verifies freshness and schema. Owners in the seed are `provisional` pending
the domain→owner map. The `channel` domain missing from `domains/index.yaml` is
recorded as an `indexGap` for the acceptance owner. Cross-references in design
docs and the skill point at `tooling/design-registry/`.

---

## D-12: Six role classes are the primary taxonomy trunk; building metaphor is analogy-only

**Status**: accepted
**Date**: 2026-12-11

### Context

The first public GraphExplorer exposed four depth tabs labelled
城市 / 小区 / 房间 / 陈设 (City / Neighborhood / Room / Furnishing), taken
literally from the campus→building→floor→room→furniture analogy in D-01 and
`design.md §3`. The owner corrected that the real-estate sequence was only an
illustration of hierarchical decomposition, not Peers-Touch's classification.
An audit of the generated schema-1.1 `contains` transitions showed the tree was
not a valid taxonomy: root mixed `app` (deployable unit) with `domain`
(business function) at one rank; `domain` contained both `capability` and
`requirement` (intent) and a few `feature` nodes; and `gate`/`surface`/`action`
were rendered as a fourth containment depth even though they are connected by
`verifiedBy`/`visibleOn`/`controls` relation edges.

### Decision

Adopt a **faceted role taxonomy** as the primary classification trunk. Every
material kind maps to exactly one of six MECE classes: C1 Contract, C2
Structure/Runtime units, C3 Capability/Experience, C4 Intent/Decision, C5
Verification/Evidence, C6 Control/Governance (mapping and counts in
`design.md §3`). The primary differentia is ontological role because it is the
only single-valued, exhaustive axis for every kind and matches the kind-first
canonical ID grammar. Each class uses its own single-criterion secondary rank
(runtime boundary for C2; domain→capability→feature for C3; etc.). Runtime
boundary, business domain and platform are facets; typed relations stay a
graph. The real-estate labels are removed from UI copy and generated text and
the building metaphor is kept only as a prose analogy.

### Rationale

A legal taxonomy rank splits siblings by one differentia and is MECE with a
uniform grain. Runtime boundary cannot be the global trunk because capabilities
and requirements are cross-runtime; making it the trunk would duplicate nodes or
break single-parent containment. Role is globally MECE and already encoded in
IDs, while the accepted `domains/platform/shared/engineering` documentation
split maps onto the same classes/facets.

### Alternatives Considered

- Runtime-boundary-first (Client/Model/Station/Relay/External/Control): most
  architecture-obvious, but cross-runtime capability/requirement/gate nodes have
  no single boundary; would force DAG multi-parent or duplication.
- Business-domain-first (chat/agent/…): best product exploration, but contract,
  platform, verification and governance materials have no single domain and
  require a catch-all bucket; cross-domain capabilities repeat.
- Keep the four real-estate tabs with renamed labels: rejected because it still
  conflates kind, placement and relation and does not expose the class
  distinction.

### Consequences

The generator projects `taxonomyClass` (and `runtimeLayer`/`domain` facets) and
stops emitting `domain → requirement contains`; requirements carry a domain
facet and remain linked through `verifiedBy`/`realizes`. The explorer's primary
navigation becomes the six classes with class-correct secondary drills; the
architecture topology is a viewpoint over C2 plus `implements`. Existing
`contains` counts and any snapshot assertions change by design; orphan counts
may rise because intent/verification nodes are no longer artificially
contained, which is the intended honest exposure.

---

## D-13: Unit-first composition lens; role classes group within a unit

**Status**: accepted
**Date**: 2026-12-11

### Context

D-12 made the six role classes the primary navigation. The owner pointed out
that this does not answer the central materialization question — "what
materials does **Desktop** contain?" — and that an entity can never consist of
only one or two materials. In the role-first explorer the Desktop app was a
single node with only its auto-derived `serves` edges; the 560+ materials that
actually belong to Desktop (11 domains, ~91 capabilities, 99 features, 71
surfaces, 9 actions, 210 gates, 67 requirements, client/cross-runtime modules)
were scattered across classes and unreachable from the unit.

### Decision

Separate **classification** from **composition/scope**:

- The six role classes remain the MECE classification of a material's nature
  (D-12).
- A new **product-unit lens** is the default entry: Desktop / Mobile /
  Station / Applets / Web. A unit is a runtime form; membership is
  many-to-many via platform facets, containment/visibility edges, gate
  runtime cells/verification and module runtime layers.
- Selecting a unit shows (a) a readable backbone of unit → its domains and
  (b) an exhaustive **Unit material BOM** grouped by role class with unique-key
  counts and an expandable member list that locates each material.
- The role-class lens stays as the cross-unit browse mode.

The BOM is a deterministic projection over the existing graph
(`resolveUnitBom` in `graph-explorer.model.ts`), not a second registry.

### Caliber and known coarseness

Membership uses the authoritative `platforms` facet and typed edges. Because
the domain-level platform facet is coarse, a unit BOM may include shared or
cross-platform materials (for example a domain tagged desktop that also holds
mobile-only features). The BOM explicitly labels these as many-to-many shared
materials; tightening to feature-level platform ownership is a later
refinement and must not be done by hand-editing the projection.

### Alternatives Considered

- Unit as the global MECE taxonomy trunk: rejected because capabilities and
  requirements are cross-runtime; a strict unit tree would duplicate nodes or
  break single-parent containment. Unit is a facet/projection, not the kind
  taxonomy.
- Keep role-first only and rely on search: rejected because it cannot produce
  the entity-scoped inventory the owner asked for.

### Consequences

The explorer defaults to the unit lens and opens a unit BOM on app-node click.
Counts are unique-key and class-MECE; Desktop currently resolves to ~610
materials including shared modules/gates. Contract (C1) and Control (C6)
remain unprojected in the public graph and show an explicit empty state.
