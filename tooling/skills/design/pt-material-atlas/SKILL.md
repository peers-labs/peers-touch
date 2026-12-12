---
name: pt-material-atlas
description: Coordinate Peers-Touch material IDs, the canonical BOM/traceability graph, Material ID Gate, Acceptance technique contracts, local operations dashboard, and public Product Atlas projection. Invoke for ID inventory, material naming/migration, missing ID cards, graph traceability, or Material Atlas documentation/index work.
---

# PT Material Atlas

## Invoke When

- Creating, renaming, migrating, auditing, or indexing a stable material ID.
- Adding a Feature, Capability, Module, Contract, UI Action, Gate, Journey,
  Fixture, Driver, or test technique.
- Checking whether code, contracts, tests, docs, Gates, evidence, or website
  projections are traceable to one canonical material.
- Planning the Acceptance process refactor or technique matrix.
- Building the internal engineering BOM, local Profile/Task dashboard, or public
  Product Atlas.
- Resolving same-name IDs across architecture, Acceptance, UI, Proto, and Gate
  namespaces.

Do not use this skill to implement business Gate logic or Acceptance Core
internals. Route those to `pt-acceptance-engineering` and
`pt-acceptance-infra-engineering`.

## Core Rule

Every active load-bearing material has one canonical ID and one ID card. Active
source must not retain aliases, legacy ID maps, or compatibility redirects.
Immutable evidence and runtime instance IDs remain historical facts and are not
rewritten.

The canonical material graph is the single queryable projection over the
existing authoritative registries (`architecture-modules.json`, acceptance
YAML/gates, proto, route ownership, code selectors). Those registries and
source files remain the source of truth; the atlas federates them and adds
thin ID cards only for non-derivable assertions. Documentation, dashboards,
official-site pages, tests, and reports are projections or consumers of the
graph and must not fork it into a second registry.

## Canonical Index

- Program overview: `docs/architecture/engineering/material-atlas/README.md`
- Git-managed neutral entity registry and the material pack:
  `tooling/design-registry/` (`packs/material/`)
- Requirement ledger (canonical requirement material decisions) and the
  ratchet baseline: `tooling/acceptance/requirements/*.json` and
  `tooling/acceptance/requirements/material-baseline.json`
- Material identity ingress gate and CLI:
  `tooling/acceptance/core/material_id_gate.py`,
  `tooling/scripts/material-id-gate.py` (`make material-id-gate`)
- Unit-first composition BOM lens and role taxonomy (D-12/D-13):
  `apps/official-site/src/components/atlas/graph-explorer.model.ts`
  (`resolveUnitBom`, `UNITS`) and `docs/.../material-atlas/decisions.md`
- ID contract and no-legacy migration:
  `docs/architecture/engineering/material-atlas/id-contract.md`
- Acceptance process and technique matrix:
  `docs/architecture/engineering/material-atlas/acceptance-process.md`
- Dashboard and public website projections:
  `docs/architecture/engineering/material-atlas/projections.md`
- Execution plan:
  `docs/architecture/engineering/material-atlas/execution-plan.md`
- Architecture module registry:
  `docs/architecture/engineering/architecture-governance/architecture-modules.json`
- Acceptance contracts: `tooling/acceptance/domains/`,
  `tooling/acceptance/capabilities/`, `tooling/acceptance/features/`
- Gate catalog: `tooling/acceptance/gates.yaml`
- Official site Atlas route target: `apps/official-site/src/pages/[lang]/atlas.astro`

## Workflow

1. Classify the object as domain, capability, feature/journey, module, contract,
   UI surface/action, Gate, fixture, driver, technique, skill, decision, or
   route.
2. Resolve the canonical namespace and check the graph for collisions. Same base
   name in different material kinds requires a kind prefix.
3. Create or update the ID card with owner, source of truth, parent,
   relationships, verification, and techniques.
4. Update all active references in the same migration domain.
5. Regenerate BOM/index/projection artifacts.
6. Run the Material ID Gate and focused tests.
7. Route implementation work:
   - Acceptance business injection: `pt-acceptance-engineering`.
   - Runner/Core/Evidence/Provisioner generic changes:
     `pt-acceptance-infra-engineering`.
   - Multi-Scenario reuse audit: `pt-acceptance-pipeline-auditor`.
   - Architecture boundaries and ADRs:
     `pt-architecture-design-methodology`.
   - Skill creation/cleanup: `pt-skill-author`.
   - UI/product prototype admission: existing prototype and UI identity skills.
8. Update this index when new canonical commands, generated artifacts, or
   projections are introduced.

## ID Card Requirements

A new card must include:

- canonical `id` and `kind`;
- `status` and `owner`;
- source-of-truth paths;
- parent and relationship IDs;
- implementation/contract/UI references where applicable;
- Gate or explicit non-testable rationale;
- technique contract for verifiable product behavior;
- introduction commit/PR or another immutable reference.

Missing cards are merge blockers for new materials.

## Migration Discipline

- Inventory first, then migrate by domain.
- A temporary old-to-new map may exist only inside an unmerged migration branch.
- Delete the map and all active old IDs before merging the domain.
- Do not rename Run IDs, Evidence IDs, message IDs, lease IDs, device IDs,
  Gitea numbers, protobuf field numbers, or historical reports.
- Keep old IDs only inside immutable historical evidence.

## Technique Selection

Prefer semantic real-user operations in this order:

1. stable selector / ARIA / AX / Appium identity;
2. real Driver input and native actions;
3. receiver-visible and Station/file/OS readback;
4. read-only event/DOM/AX instrumentation;
5. screenshot and geometry evidence;
6. coordinate interaction only with proven semantic absence and operability
   checks.

Screenshots do not authorize clicks. Direct Store mutation, mock fetch/WebSocket,
fabricated permissions, and synthetic state are not formal proof.

## Verification

When changing this program, run the relevant subset of:

```bash
make acceptance-validate
node tooling/scripts/architecture/module-governance.mjs validate
python3 tooling/scripts/acceptance-validate.py --infra
git diff --check
```

After the Material ID Gate exists, run:

```bash
make material-id-gate
```

For website projection changes, run the official-site package checks from
`apps/official-site`.

## Output Contract

Return:

- Material classes and canonical IDs involved;
- collisions or broken relationships found;
- files/cards/projections changed;
- gate/test commands and exact results;
- historical IDs intentionally preserved;
- next domain or pilot Acceptance item.

## Anti-Patterns

- Creating another documentation portal that duplicates the canonical graph.
- Keeping aliases or legacy ID maps "just in case".
- Assigning stable IDs to every private function or local variable.
- Treating dynamic template IDs as static IDs.
- Using screenshots as the primary action or proof mechanism.
- Exposing internal paths, credentials, leases, owners, or UNPROVEN state on the
  public site.
- Mixing Material Atlas Infra refactors with business bug fixes in one PR.
