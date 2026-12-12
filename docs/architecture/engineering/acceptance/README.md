# Acceptance Framework

> **Status**: active
> **Version**: v2.4
> **Created**: 2026-06-03 | **Updated**: 2026-11-27
> **Owner**: Architecture Team
> **Module**: `tooling/acceptance/`

## Authority

This directory is the current architecture authority for product Acceptance.
Documents marked `active` describe implemented contracts. Documents under
`proposals/` are non-normative until their decisions are accepted and merged
into the active documents. Git history and completed execution plans preserve
historical context; they are not current operating instructions.

## Purpose

Acceptance proves selected product capabilities against current source,
runtime, equipment, operations, observations, cleanup, and immutable evidence.
It complements unit and integration tests; it does not turn framework
self-validation into product proof.

The framework separates two ownership domains:

- Business modules own Capability, Feature, Gate, operation, Oracle, Fixture,
  evidence-strength, and cleanup requirements.
- Acceptance Core owns scope closure, dependency ordering, execution identity,
  budgets, provisioning lifecycle, evidence storage, proof admission, reporting,
  bounded continuation, and fail-closed validation.

Missing business injection remains `UNPROVEN` or
`BUSINESS_INJECTION_REQUIRED`. Core must not invent product semantics.

## Current Lifecycle

1. Capability and Feature contracts declare required Gates and proof surfaces.
2. Registry and explicit selection produce a closed requested scope.
3. Runner resolves prerequisites, runtime cells, execution inputs, and budgets,
   then performs read-only E2E implementation preflight before resources.
4. Provisioners establish source-attested resources and typed service bindings.
5. Gates perform bounded operations and emit assertions plus immutable artifacts.
6. Cleanup and required finalizers complete before the run is sealed.
7. The formal proof reader validates source, identity, assertions, scans,
   cleanup, authority, and freshness.
8. Reporter publishes proven and unproven scope from the sealed run.

Plans may supply an explicit scope, but are optional. The Runner remains the scope and execution authority.
Ordinary changes select the complete necessary unit set; topology and platform declarations determine actual resources.
Global coverage, direct Gate, completion, and full modes remain explicit.
Plan Version callers provide a declared closure and current Git range explicitly; completion/full use the corresponding declared Plan set and the same real range.
Development self-checks select focused Gates with development policy. Registry impact cannot upgrade the workflow mode.
Empty obligations are `NOT_APPLICABLE`; unmapped declared product owners are `UNPROVEN`.

## Proof Boundary

`PASS`, command exit zero, a reusable prerequisite, or a valid Suite lifecycle
does not independently establish `PROVEN`. Formal product proof requires the
current `EvidenceReport` contract and all required observations. Old proof is
invalid after relevant source, runtime, provider, Oracle, action-plan, or
cleanup changes.

Runtime artifacts live outside the repository, normally under
`~/.peers-touch/dev/acceptance`. Repository files contain contracts, schemas,
templates, validators, and intentional fixtures only.

## Current Documents

- [overview.md](overview.md): product-developer entry for scenario capabilities, preparation, quick start and links to detailed rules.
- [product-acceptance-criteria.md](product-acceptance-criteria.md): 产品使用入口、产出消费、禁止孤岛功能、管理/消费边界与真实权限闭环的验收准则。
- [design.md](design.md): layers, contracts, runtime boundaries, and lifecycle.
- [decisions.md](decisions.md): accepted architecture decisions.
- [data-model.md](data-model.md): manifests, evidence, artifacts, and states.
- [module-layout.md](module-layout.md): implemented ownership and dependencies.
- [采集器与诊断边界](design.md#415-产品采集器与诊断边界)：前端、Rust、Station
  的现有采集组件、运行位置及 Settings / 日志覆盖缺口；源码位置见模块目录。
- [integration.md](integration.md): integration with Profiles, Fixtures, and Gates.
- [execution-budget.md](execution-budget.md): active budget and continuation rules.
- [requirement-scope.md](requirement-scope.md): unit/global selection, topology
  groups, concrete resource roles, matrix accounting, and private Suite production.
- [e2e-execution-hook.md](e2e-execution-hook.md): implementation reuse, fixed E2E selection, original-owner enhancement, and manual/Agent preparation.
- [domain-onboarding.md](domain-onboarding.md): business-domain onboarding.
- [coverage-report.md](coverage-report.md): reviewed declaration snapshot; generate the current proof projection with `make acceptance-coverage-report` and read its external `report` artifact.
- [operation-language-design.md](operation-language-design.md): operation-language authority and derived execution.

## Operational Entry Points

- [tooling/acceptance/README.md](../../../../tooling/acceptance/README.md):
  human and Agent operating guide.
- [gate-execution-summary.md](../../../../tooling/acceptance/templates/gate-execution-summary.md):
  human summary template; formal status still comes from sealed evidence.
- [pt-acceptance-engineering](../../../../tooling/skills/acceptance/pt-acceptance-engineering/SKILL.md):
  business injection and product proof.
- [pt-acceptance-infra-engineering](../../../../tooling/skills/acceptance/pt-acceptance-infra-engineering/SKILL.md):
  Core, Runner, Evidence Store, and framework validation.

## Proposed And Historical Material

- [空间与业务双维度提案](proposals/scope-dimensions/README.md)：
  独立组合空间级别、业务模块及覆盖深度，待确认，尚未成为执行合同。
- [Settings 与故障诊断设计](proposals/runtime-diagnostics/README.md) 记录已确认的
  补齐需求、SDK / 平台采集方案、接入位置和验收要求。自建采集进程只是备选，
  实现仍待落地，
  不代表现有模块全量入口已经包含这些检查。
- [Execution model proposal](proposals/execution-model/README.md) is a
  non-normative draft. Its landed portions are already represented in active
  documents; remaining ideas must not be used as current instructions.
- `execution-plans/` records bounded implementation intent and disposition.
- Git history is the source for superseded wording and implementation diaries.

## Reading Order

Product developers start with [overview.md](overview.md) for scenario usage
and preparation, then follow its links as needed.
For architecture work, read this file, `design.md`, `decisions.md`, and the
path-matched entries in `docs/knowledge/`. For execution, use the tooling guide
and the selected Gate contracts. For product readiness, inspect the generated
report and immutable evidence references; never infer readiness from framework
self-tests.
