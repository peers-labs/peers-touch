# Material Atlas Program

> Status: baseline design (2026-12-11). The identity gate, planner/executor,
> build-input identity, cost ledger and failure classification landed and are
> active; see the
> [Acceptance README landing section](../acceptance/README.md#material-atlas-and-costreuse-landing-2026-12)
> for the authoritative module map. Cross-domain migration (Phase 2) and the
> full public projection (Phase 4) are not complete.
> Owner: Architecture / Acceptance Infrastructure
> Last updated: 2026-12-13 (landing status only)

## Purpose

Material Atlas turns Peers-Touch into an auditable construction graph. Every
load-bearing product capability, module, contract, surface, action, Gate,
Fixture, Driver, and test technique has one canonical identity, one owner, and
explicit relationships to the contracts, implementation, verification, and
evidence that prove it.

The program is not a documentation portal only. It is the source model for:

- canonical material IDs and mandatory ID cards;
- reverse traceability from code to product promise and evidence;
- Acceptance process selection and technique contracts;
- local resource/task visualization;
- the public Product Atlas on the official site.

## Source hierarchy

| Layer | Source of truth | Audience |
| --- | --- | --- |
| Product and architecture meaning | `docs/architecture/` | Engineers, agents, reviewers |
| Entity registry, ID cards and graph schema | `tooling/design-registry/` (material pack); scanner code `tooling/material-atlas/` | Tooling, CI, agents |
| Acceptance contracts and evidence | `tooling/acceptance/`, Evidence Store | Acceptance owners and runners |
| Operational resource state | machine registry and OS leases | Local operators and agents |
| Public Product Atlas | Generated projection in `apps/official-site/` | Product users and public readers |

The official site must not become a second source of truth. It renders a
redacted, public projection generated from the canonical material graph.

## Documents

- [Architecture design: ontology, graph, lifecycle, CLI, gates](./design.md)
- [Design decisions (ADR-lite)](./decisions.md)
- [Data model: ID grammar, card/graph schema, tiers, ratchet](./data-model.md)
- [Git-managed entity registry storage](../../../../tooling/design-registry/README.md)
- [ID contract and no-legacy migration](./id-contract.md)
- [Acceptance process refactor and technique matrix](./acceptance-process.md)
- [Website and dashboard projections](./projections.md)
- [Execution sequence (draft phases)](./execution-plan.md)
- [Frozen Plan Version: acceptance cost and reuse `MAT-ACCEPT-COST-20261211`](./execution-plans/20261211-acceptance-cost-reuse/plan.md)

The ontology is a building hierarchy — campus → app/building → module/floor →
capability·feature·surface/room → action·contract·gate/furniture — with
requirements as first-class construction drawings. Every module and
requirement is represented; certification is graded by tier.

## 2026-12-10 inventory baseline

The first read-only inventory ran against `0d305da8b340125c95bb62cd39682f71d5714fb3`
and scanned 12,224 tracked files. It found 3,559 extracted identifiers:

- 12 Acceptance domains;
- 131 capabilities;
- 137 features;
- 341 Gates;
- 128 declared journeys;
- 25 architecture modules;
- 43 architecture capabilities;
- 47 project skills;
- 143 static UI actions, 134 `data-pt-*` IDs, and 22 test IDs;
- 2,104 proto messages, 292 enums, 1 service, and 7 RPCs in the scanned contract
  tree;
- 24 decision IDs and 8 official routes.

The existing Capability/Feature-to-Gate references have no missing targets in
the first closure analysis. The main migration debt is namespace collision: 87
Acceptance capabilities and features currently share the same string even though
they are different material kinds. There are also dynamic UI ID templates that
must be represented as patterns rather than static IDs.

The raw inventory is a working artifact under `.local/reports/` during
discovery. Once the canonical scanner exists, the reproducible baseline and
graph will be promoted into `tooling/design-registry/packs/material/generated/`
and the federated entity shards into `packs/material/entities/`.

## Non-goals

- Do not assign stable IDs to every private function or local variable.
- Do not retain aliases or compatibility ID mappings in active source.
- Do not rewrite immutable evidence, Run IDs, message IDs, lease IDs, device IDs,
  or historical reports.
- Do not expose internal paths, owners, credentials, lease state, or UNPROVEN
  claims on the public site.
- Do not replace business Acceptance ownership with a generic registry.
