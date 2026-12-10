# Material Atlas — Architecture Design

> **Status**: draft
> **Version**: v0.1
> **Created**: 2026-12-10 · **Updated**: 2026-12-10
> **Owner**: Architecture / Acceptance Infrastructure
> **Module**: `tooling/material-atlas/` (planned)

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

## 3. Material ontology: campus, building, floor, room, furniture

The building metaphor is the primary viewpoint (Module Map + Authority Map).
Every material answers four questions: what it is, where it is contained, who
owns it, and how it is proven.

```text
Campus        Peers-Touch product portfolio
└─ Building   deployable app / runtime unit
   apps/desktop · apps/mobile · apps/station · apps/official-site · packages/*
   └─ Floor   domain / architecture module
      chat · agent · lark · federation · social · acceptance · identity …
      └─ Room   capability / feature / UI surface / requirement area
         Lark binding dialog · conversation page · agent queue · …
         └─ Furniture   independently referenceable parts
            action/control · input · gate · fixture · driver · technique
            · proto message/RPC · API route · error code · i18n key · ADR · skill
```

Construction documents and acceptance records are first-class materials too:

| Metaphor | Material kind | Examples |
| --- | --- | --- |
| Construction drawings | `requirement`, `design-doc`, `plan` | `LARK-JAUTH`, `V04`, `P5-08` as sourceRefs; canonical `requirement.agent.computer-use-stop-readback` |
| Building | `app` | `app.desktop`, `app.station` |
| Floor | `module` / `domain` | `module.messaging-core`, `domain.chat` |
| Room | `capability`, `feature`, `ui-surface` | `capability.chat.device-search`, `ui-surface.chat.composer` |
| Furniture | `ui-action`, `contract`, `api-route`, `gate`, `journey`, `fixture`, `driver`, `technique`, `skill`, `decision` | `ui-action.agent.stop-retry`, `gate.chat.native-two-client` |
| Building materials / utilities | `contract` message, `i18n-key`, `error-code`, shared crate/package | `contract.chat.receipt.DeviceConsumptionReceipt` |
| Acceptance certificate | `evidenceRefs` / run instances (immutable, not canonical kinds) | Evidence Store ArtifactRef, Run ID |
| Property ledger | the atlas graph itself | BOM, ID cards |

### 3.1 Requirements are first-class materials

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
