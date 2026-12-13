# Material Atlas Execution Plan

> Status: draft implementation sequence
> Decision: canonical-only IDs; no active aliases or legacy mappings

> Execution authority for the acceptance-cost/reuse workstream is the frozen
> Plan Version
> [`MAT-ACCEPT-COST-20261211`](./execution-plans/20261211-acceptance-cost-reuse/plan.md)
> (digest via `planctl inspect`). The phase list below is the historical
> sequence background; it is not a second active plan or status board.
> Landed modules and their authoritative mapping are recorded in the
> [Acceptance README landing section](../acceptance/README.md#material-atlas-and-costreuse-landing-2026-12).

## Phase 0 — Baseline and contract

- [x] Sync `peers-touch-show` to Gitea `central/master` `0d305da8`.
- [x] Preserve pre-sync workspace in local stash `pre-material-atlas-sync-20261210`.
- [x] Run first full ID inventory.
- [x] Write ID, Acceptance, Projection contracts.
- [x] Add `pt-material-atlas` skill. It landed at
      `tooling/skills/design/pt-material-atlas/SKILL.md`, is indexed in
      `tooling/skills/design/README.md` and the `design` count in
      `tooling/skills/README.md`, and is projected by `make skills IDE=trae`.
- [ ] Add the `pt-material-atlas` row to the curated `AGENTS.md` §13.1 table.
      (2026-12-13 reconciliation: the skill exists and the grouped
      `tooling/skills/README.md` index is canonical; the AGENTS.md table
      predates skill grouping and also omits several other newer grouped skills,
      so this is a broader table-sync item rather than a missing artifact.)
- [ ] Promote scanner into a reproducible canonical tool with tests.

Exit criteria: every planned namespace and gate behavior is documented; scanner
runs from a clean checkout and produces a stable baseline.

## Phase 1 — Material registry and gate

- [ ] Define card schema and canonical namespace rules.
- [ ] Generate initial BOM from architecture registry, Acceptance contracts,
      Gates, skills, UI selectors, Proto contracts, routes, and decisions.
- [ ] Classify static IDs versus dynamic ID patterns.
- [ ] Resolve cross-kind collisions by assigning kind-prefixed canonical IDs.
- [ ] Implement `material-id-gate` with synthetic fixtures and negative tests.
- [ ] Add the gate to Make/CI and pre-commit where appropriate.

Exit criteria: new material without an ID card fails; duplicate and dangling
IDs fail; generated BOM is deterministic.

## Phase 2 — Domain migration

Start with Chat because it contains the active PR #5/#7/Mobile pilot surface.

- [ ] Migrate Chat domain IDs atomically.
- [ ] Update active YAML, code selectors, tests, docs, and Gate references.
- [ ] Delete temporary migration maps.
- [ ] Run Chat-focused checks and `material-id-gate`.
- [ ] Repeat for Agent, Mobile, Social, Federation, Station Access, Applet,
      X-Config, and Desktop Shell.

Exit criteria: active source contains only canonical IDs; old IDs remain only
in immutable evidence/history.

## Phase 3 — Acceptance process refactor

- [ ] Add readiness contract and Provisioner health/readiness outputs.
- [ ] Add technique cards to Feature/Gate schema.
- [ ] Record actual runtime technique and stage timing.
- [ ] Add task heartbeat and machine dashboard aggregation.
- [ ] Extend Gap Detector for screenshot-only, mock, Store mutation, and
      missing receiver readback.
- [ ] Validate generic Infra with synthetic Suite fixtures.

Exit criteria: a newly created native Journey cannot pass by screenshot or
direct Store mutation; environment blockers stop before expensive execution.

## Phase 4 — Projections

- [ ] Build internal BOM/engineering projection.
- [ ] Build loopback operations dashboard for Profile/Task/Run visibility.
- [ ] Build redacted bilingual public Product Atlas JSON.
- [ ] Add `/en/atlas` and `/zh/atlas` to the official site.
- [ ] Add public search and ID indexing.

Exit criteria: internal graph and public site are generated from the same
canonical source; public build contains no internal-only data.

## Phase 5 — Pilot acceptance under the new process

Use the interrupted work as pilot workload after the process is operational:

- [ ] PR #5 Chat/Recovery/mixed/macOS ledger.
- [ ] PR #7 Stop/Retry, Browser/Computer Use, Rust/G3 baseline.
- [ ] Mobile Agent Directory/Turns/Queue/Media/Recovery.

These runs prove the new process and close business gaps; they do not block the
Material Atlas implementation from proceeding in separate commits/PRs.

## Commit and review boundaries

1. Docs/Skill contract.
2. Scanner/schema/gate with synthetic tests.
3. Chat migration.
4. Acceptance Infra refactor.
5. Dashboard/projection.
6. Domain-wide migration.
7. Pilot acceptance.

Each boundary must have its own verification and review. Do not combine
Acceptance business fixes with Material Atlas Infra refactors.
