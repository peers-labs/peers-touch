# Material Atlas — Architecture Design

> **Status**: design origin, v0.1 (2026-12-10). The landed subset — canonical
> identity gate, material planner/executor, build-input identity, cost ledger,
> and failure classification — is **active** in
> [`../acceptance/README.md`](../acceptance/README.md#material-atlas-and-costreuse-landing-2026-12)
> and `tooling/acceptance/core/`. Cross-domain Phase 2 migration and the full
> public projection remain incomplete; this document is not a second status board.
> **Version**: v0.1
> **Created**: 2026-12-10 · **Updated**: 2026-12-13 (landing status only)
> **Owner**: Architecture / Acceptance Infrastructure
> **Module**: graph/public builders in `tooling/material-atlas/` (`.mjs`);
> identity/planning/execution in `tooling/acceptance/core/material_*.py`;
> design registry in `tooling/design-registry/`.

---

## 1. Core principles

1. **Every module and every requirement is materialized.** The graph must be
   complete by construction: no product module, requirement, capability,
   surface, or load-bearing part exists outside the atlas. Completeness is a
   measured gate, not an aspiration.
2. **One canonical identity, one source of truth.** Each active material has
   exactly one canonical ID. Existing registries (`architecture-modules.json`,
   acceptance YAML, `gates.yaml`, proto, code selectors) remain authoritative;
   the atlas federates them into one graph instead of becoming a second
   hand-maintained registry.
3. **Containment is the backbone; traceability is the cross-links.** A
   building → floor → room → furniture tree answers "where does this belong";
   typed edges answer "what implements, verifies, or proves it".
4. **Express everything, certify by tier.** Every material is represented in the
   graph. Only semantically load-bearing materials carry a hand-authored ID
   card; large derived populations are extracted and identified by the
   scanner. Full expression must not mean tens of thousands of manual cards.
5. **Immutable facts are never renamed.** Runs, evidence, messages, leases,
   devices, Gitea numbers, protobuf field numbers, and historical reports keep
   their point-in-time IDs. New runs bind canonical IDs.

## 2. Problem and scope

The repository already contains strong partial registries: 25 architecture
modules, 43 architecture capabilities, 12 acceptance domains, 131
capabilities, 137 features, 341 gates, 128 journeys, 47 skills, 2,104 proto
messages, 143 static UI actions, and 164 canonical Station API routes
(`api-governance/station-api-capabilities.yaml` at review HEAD; the earlier
"155" figure was stale). The 2026-12-10 inventory extracted 3,559 identifiers
from 12,224 tracked files.

The verified defects are:

- 87 acceptance capabilities and features share one string although they are
  different material kinds;
- the same base name (`agent`, `chat`, `search`, `x-config`) denotes different
  materials across architecture, acceptance, and UI;
- dynamic templates (`computer.${action}`) are counted as static IDs;
- the three interrupted acceptance lines (PR #5, PR #7, PR #15) and the Lark
  line use scattered requirement labels (`P5-*`, `P7-*`, `V01–V15`,
  `LARK-J*`, local-report `requirement.*`) with no single tracked graph mapping
  to features/gates; most labels exist only in gitignored reports (see D-10);
- changing a contract or selector cannot mechanically reveal the affected
  features, gates, and evidence.

This design defines the target material graph, identity contract, lifecycle,
CLI, and gates. The acceptance process refactor
([`acceptance-process.md`](./acceptance-process.md)) and projections
([`projections.md`](./projections.md)) are consumers of this graph.

### Defines

- the material ontology and containment hierarchy;
- canonical identity grammar and ID-card/graph schema;
- source-of-truth ownership and the generated-vs-authored boundary;
- material lifecycle and retirement semantics;
- scanner, query, and gate behavior;
- completeness and quality outcomes.

### Does not define

- business Gate logic or Acceptance Core internals (owned by the acceptance
  engineering skills);
- the technique-card runtime schema in detail (see
  [`acceptance-process.md`](./acceptance-process.md));
- the public website visual design (see [`projections.md`](./projections.md));
- execution sequencing (owned by the execution methodology / plan).

## 3. Material taxonomy: six role classes (primary trunk)

The canonical atlas is a **faceted ontology with one primary classification
tree**, not a literal city/building/room ladder. The building metaphor
(campus → building → floor → room → furniture) is retained only as an
explanatory analogy for *containment depth*; it is **not** the UI taxonomy and
its labels are not user-facing (decision D-12).

A valid classification rank must split its siblings by **one differentia**, be
mutually exclusive and collectively exhaustive (MECE), and keep a uniform grain.
Three structures that were previously collapsed into one drill ladder are kept
separate:

- **Taxonomy (`is-a`)** — the role class of a material; the primary trunk.
- **Mereology (`part-of`)** — strict containment BOM; one parent per node.
- **Relation graph** — `realizes` / `verifiedBy` / `visibleOn` / `implements` /
  `dependsOn`, many-to-many; never rendered as a containment depth.
- **Facets** — orthogonal single/multi-valued descriptors (`runtimeLayer`,
  `domain`, `platforms`, `characteristics`, status); used for the secondary
  partition inside a class and for filtering, never as competing tree ranks.

The only axis that is single-valued and exhaustive for every material kind is
**ontological role**; it also matches the identity grammar whose first segment
is always `kind`. The closed kind set is therefore grouped into six disjoint
role classes. Every node belongs to exactly one class.

```text
Peers-Touch material全集 (root/campus:peers-touch)
├─ C1 Contract 契约与语义      contract · api-route · error-code · i18n-key · event-topic
├─ C2 Structure 结构与运行单元  app · module · driver · external-service · config-profile
│     secondary rank = runtimeLayer: client · contract-build · station-frame ·
│                       station-app · relay · external · control
├─ C3 Capability 产品能力与体验 domain · capability · feature · ui-surface · ui-action
│     secondary rank = domain → capability → feature → surface/action
├─ C4 Intent 意图与决策        requirement · journey · decision · design-doc · plan
├─ C5 Verification 验证与证据  gate · technique · fixture · test · run/evidence(instance)
└─ C6 Control 工程治理         skill · registry/tooling · workflow · release
```

Counts at the 2026-12-11 public projection (schema 1.1, 771 nodes): C2 = 30
(app 5 + module 25), C3 = 368 (domain 13 + capability 131 + feature 137 +
surface 78 + action 9), C4 = 116 (requirement), C5 = 256 (gate); C1 and C6
are defined but not yet projected into the public graph and render an explicit
"not projected yet" state rather than fake nodes.

### 3.0 Why runtime boundary is not the global trunk

`architecture.md` defines the Client / Model / Station-Frame / Station-App /
Relay / External topology, but a capability or requirement is inherently
cross-runtime (Direct messaging is realized by Client chat, Station App chat and
the Model contract). Assigning such nodes to one runtime boundary would violate
MECE or force duplication. Runtime boundary is therefore the **first secondary
partition of C2 (Structure)** and a `runtimeLayer` facet on every realizing
node; the architecture topology diagram is a **viewpoint projection** over C2
plus `implements` edges, not a second taxonomy tree. This stays consistent
with the accepted `docs/architecture/{domains,platform,shared,engineering}`
split: `platform/*` maps to C2 runtime layers, `domains/*` to the C3 domain
facet, `engineering/*` to C6, and `shared/*` to C1/C2.

### 3.1 Corrections enforced by the taxonomy

The schema-1.1 `contains` transitions mixed ranks and relations; the taxonomy
removes those category errors:

- `root` must not contain `app` and `domain` as same-rank siblings. App/module
  belong to C2; domain/capability/feature belong to C3. The root links to the six
  class hubs; classes link to their secondary partitions.
- `requirement` is intent (C4), **not** a structural part of `domain`. The
  `domain → requirement contains` edge is removed; requirements carry a
  `domain` facet and connect to features/gates via `realizes`/`verifiedBy`.
- `gate`, `surface`, `action` are not a fourth containment depth of a feature.
  They stay on typed `verifiedBy` / `visibleOn` / `controls` edges and are
  explored through the C5/C3 class views and the evidence lane.
- The public explorer's four real-estate tabs (城市/小区/房间/陈设) are
  replaced by the six role classes plus the canonical secondary drill; the
  real-estate words are removed from UI copy and generated root text.

### 3.2 Building metaphor (analogy only)

| Analogy | Material kind |
| --- | --- |
| Campus | `campus`/root `peers-touch` (the whole product portfolio) |
| Building | `app` (C2 deployable/runtime unit) |
| Floor | `module` (C2) or `domain` (C3 functional partition) — these are different facets, not one rank |
| Room | `capability` / `feature` / `ui-surface` (C3) |
| Furniture | `ui-action`, `contract`, `api-route`, `gate`, `journey`, `fixture`, `driver`, `technique`, `skill`, `decision` (C1/C4/C5/C6) |
| Construction drawing | `requirement`, `design-doc`, `plan` (C4) |
| Acceptance certificate | `evidenceRefs` / run instances (immutable, not canonical kinds) |
| Property ledger | the atlas graph / BOM itself |

The metaphor explains containment to a first-time reader in prose only; the
graph, IDs, gates and UI use the role taxonomy and architecture vocabulary.

### 3.3 Requirements are first-class materials

A requirement is the drawing that authorizes a room and its furniture.
Requirements become `requirement.<domain>.<slug>` nodes. A review of the
tracked tree found that **no canonical `requirement.*` IDs currently exist in
`gates.yaml`**; strings such as `requirement.cancel-recovery.*` appear only in
local handoff reports, and the `P5-*`/`P7-*`/`V01–V15` numbers live in
gitignored `.local/reports` while `LARK-J*` live in the tracked Lark matrix.
Therefore the requirement layer cannot be federated from an existing tracked
registry; it needs a tracked home (decision D-10):

- create a business-owned tracked requirement ledger under
  `tooling/acceptance/requirements/` (owned by `pt-acceptance-engineering`);
- seed it once by a reviewed import from the unified handoff, the Lark matrix,
  and the Mobile V checklist, assigning canonical IDs and keeping the old
  numbers as `sourceRefs`;
- the atlas scanner reads this ledger as an authoritative source; the atlas
  does not own requirement semantics;
- a requirement must link to at least one feature/capability and one gate or an
  explicit non-testable rationale.

This is the link that turns the 134-item handoff and the Lark matrix into a
queryable, completeness-checked acceptance backlog. Until the ledger exists,
requirement coverage is reported as "source missing", not 100%.

### 3.2 Three registration tiers (expression is universal; certification is graded)

| Tier | Meaning | ID card | Gate treatment |
| --- | --- | --- | --- |
| T1 load-bearing | cross-layer contract, owned product promise, Gate/requirement anchor, rename-destructive | required authored/confirmed card | hard failures |
| T2 derived | large complete populations machine-extracted from an authoritative source (proto messages/enums, i18n keys, selectors, routes) | scanner-generated identity record | reference closure + grammar only |
| T3 internal | private functions, local variables, transient IDs | none | not modeled as nodes; reachable through code search and the owning furniture's implementation index |

The T1/T2 boundary is an explicit allowlist per kind, recorded in
[`data-model.md`](./data-model.md). Promoting a T2 kind to T1 is a decision, not
a silent change.

## 4. Canonical graph model

The graph is a directed, typed, versioned multigraph.

- **Node**: one material with `id`, `kind`, `status`, `owner`,
  `sourceOfTruth`, tier, and provenance.
- **Edge**: typed relationship with optional cardinality and evidence.

Containment backbone (one tree, every node has at most one `partOf` parent):

```text
app ─contains─ module ─contains─ capability/feature/surface
                       ─contains─ action/contract/route/gate/…
```

Cross-links (many-to-many, do not form a second hierarchy):

| Edge | Direction | Meaning |
| --- | --- | --- |
| `implements` | furniture/module → capability/requirement | code or contract realizes a promise |
| `realizes` | requirement → feature/capability | drawing is built by a room |
| `visibleOn` | action/control → surface | control is rendered on a surface |
| `verifiedBy` | requirement/feature → gate/journey | verification entry |
| `usesTechnique` | gate/feature → technique | declared test method |
| `dependsOn` | any → any | build/runtime/contract dependency |
| `produces` | module/driver → artifact/contract | outputs |
| `supersedes` | material → material | lifecycle replacement |
| `sourcesFrom` | card/node → authoritative file/registry | provenance |

Full schema and cardinality live in [`data-model.md`](./data-model.md).

## 5. Sources of truth and ownership

The atlas is a **federated projection plus a thin assertion layer**, never a
new master registry:

| Material | Authoritative source | Atlas role |
| --- | --- | --- |
| module / arch capability / decision | `architecture-modules.json`, decisions ledgers | extract + validate |
| domain / capability / feature / gate / journey | `tooling/acceptance/**`, `gates.yaml`, `registry.yaml` | extract + validate closure |
| proto contract | `model/domain/**/*.proto` | extract (nesting-aware) |
| API route | `station_api_ownership` Go JSON report + `api-governance/station-api-capabilities.yaml` (164 routes) | consume report; do not reparse Hertz |
| UI surface/action/selector | code (`data-action-id`, `data-pt-*`, `data-testid`) + ui-identity docs | extract static + pattern |
| skill | `tooling/skills/*/SKILL.md` | extract |
| requirement | business-owned tracked ledger `tooling/acceptance/requirements/` (D-10) | extract + validate mapping |
| owner / semantic relationship / technique | ID cards in `tooling/design-registry/packs/material/cards/` | **authored assertion only** |

A card may assert what no source can express (confirmed owner, semantic
parent, technique, non-testable rationale). It must not duplicate fields the
scanner already derives. Generated output is deterministic and committed under
`tooling/design-registry/packs/material/generated/`; cards are reviewed source.
The scanner/gate code lives in `tooling/material-atlas/`; the neutral data
store is `tooling/design-registry/`.

Owner resolution: T1 cards carry an explicit owner token that must exist in
the domain→owner map (seeded from `architecture-modules.json` owners and
`CODEOWNERS`). Free-text registry owners are accepted as extracted display
values but mapped to a resolvable token before a T1 card is accepted; the gate
does not hard-fail T2 records on free-text owner strings.

## 6. Identity grammar

The first segment is always the kind; standard segments are lowercase kebab,
with special character rules for proto type and decision tokens. The closed
kind set, per-kind layout, and conformance examples are normative in
[`data-model.md`](./data-model.md#1-identity-grammar) and summarized in
[`id-contract.md`](./id-contract.md). Decision D-06 fixes the previously open
dot-form question: canonical form is kind-first; legacy all-dotted
architecture capability strings (e.g. `acceptance.core.execution`) migrate to
`capability.arch.acceptance-core-execution` inside their domain migration.

Dynamic UI identities are **patterns** (`ui-action-pattern.<domain>.<name>`)
with a parameter enum and per-parameter tests, never static IDs.

## 7. Lifecycle

Material status follows a state machine; the gate enforces legal transitions
and reference handling:

```text
proposed ──active──▶ active ──deprecate──▶ deprecated ──retire──▶ retired
   │                   │                      │
   └─ reject           └─ supersede ─▶ active replacement
```

- `proposed`: card exists, not yet wired; allowed only with an owner and a
  target introduction reference.
- `active`: referenced and valid.
- `deprecated`: still resolvable for one migration window inside an unmerged
  branch only; active source must not contain deprecated IDs after the domain
  migration merges.
- `retired`: no active references; retained in the immutable graph history and
  evidence, removed from active BOM.
- retirement requires a reference-count check; a material with active
  `verifiedBy`/`implements` edges cannot be retired without resolving them.

## 8. CLI and impact analysis

`tooling/material-atlas` ships a Node ESM CLI (`material-atlas`):

```text
material-atlas scan [--root .] [--out generated/] [--check]
material-atlas validate [--strict]
material-atlas gate [--baseline generated/baseline.json]
material-atlas baseline update
material-atlas show <id>
material-atlas impact <id> [--direction forward|reverse|both]
material-atlas coverage [--kind requirement|module|all]
material-atlas project --locale en|zh --out <path>
```

- `impact <id>` returns the typed subgraph: changing a proto message lists
  contracts, features, gates, and requirements that consume it; changing a UI
  action lists surfaces, gates, and technique cards.
- `coverage` reports module/requirement containment completeness; the target
  is 100% of known modules and requirements represented.
- `scan --check` fails when generated BOM is not reproducible from the
  current tree (determinism gate).

## 9. Gate and存量 ratchet

The hard gate implements the ten checks in [`id-contract.md`](./id-contract.md)
plus graph closure, owner resolution, tier allowlist, and public-projection
redaction. Check 7 is subclass-aware: only `gateClass: product` gates must map
to a feature/capability; engineering/unit/infra gates are exempt. Because the
current tree already contains 87 collisions and many legacy IDs, enforcement
uses a **ratchet baseline**:

- new/changed materials must be fully compliant (zero new violations);
- existing violations are fingerprinted by `rule + stableIdentity` into a
  reviewed baseline and may only decrease;
- the baseline changes only through an explicit `material-atlas baseline update`
  (never as a scan side effect); CI rejects added fingerprints or increased
  per-rule counts versus the target branch;
- when a violation class reaches zero, that class is promoted to full blocking;
- the baseline is generated and reviewed, not hand-edited to hide violations.

The gate runs locally via `make material-id-gate` and in PR CI. A fast
incremental check may run in pre-commit; full scan runs in CI. It composes
with `module-governance validate` and `acceptance-validate` rather than
replacing them. Every gate rule ships synthetic positive/negative fixtures.

## 10. Quality outcomes

The architecture is falsifiable by:

- module and requirement graph coverage = 100% (measured by `coverage`);
- dangling references and duplicate canonical IDs = 0 in active source;
- T1 cards valid and owner-resolvable = 100%;
- scanner determinism: two clean runs produce byte-identical BOM;
- full scan time budget: ≤ 60 s cold, incremental ≤ 10 s;
- impact query returns a correct result on a seeded synthetic graph;
- gate negative fixtures catch every declared violation class;
- public projection passes the internal-field/secret allowlist test.

These prove the atlas itself. Acceptance time-to-first-assertion and proof
quality are outcomes of the process refactor and are measured separately.

## 11. Diagrams

The ontology tree in §3 and data-flow in §1 are draft viewpoint sketches. The
accepted Module Map (containment) and Authority Map (owner/source-of-truth)
will be authored as module-local `*.diagram.json` and rendered by
`tooling/scripts/architecture/diagram-render.mjs` into standalone SVG, embedded
here as finished assets per the architecture diagram contract.
