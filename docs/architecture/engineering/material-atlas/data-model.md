# Material Atlas Data Model

> **Status**: draft
> **Version**: v0.1
> **Created**: 2026-12-10 · **Updated**: 2026-12-10
> **Owner**: Architecture / Acceptance Infrastructure

This file is the implementable contract for the scanner, cards, graph, and
gate. The narrative ontology is in [`design.md`](./design.md); identity rules
and migration are in [`id-contract.md`](./id-contract.md).

## 1. Identity grammar

The **first segment is always the kind**. This removes the domain-first vs
kind-first contradiction. Segments are dot-separated; the allowed character
set depends on position.

```text
kebab-segment := [a-z0-9]+ ( "-" [a-z0-9]+ )*
type-segment  := [A-Za-z_] [A-Za-z0-9_]*          # proto identifiers (PascalCase allowed)
token-segment := [A-Za-z0-9]+ ( "-" [A-Za-z0-9]+ )*  # stable opaque tokens (decision ids)
```

Per-kind canonical layout (every example is accepted by the conformance test):

| kind | layout | valid example |
| --- | --- | --- |
| `campus` | `campus.<name>` | `campus.peers-touch` |
| `domain` | `domain.<name>` | `domain.chat` |
| `app` | `app.<name>` | `app.desktop` |
| `module` | `module.<name>` | `module.messaging-core` |
| `capability` | `capability.<domain>.<name>` | `capability.chat.device-search` |
| `feature` | `feature.<domain>.<name>` | `feature.chat.direct-receipt` |
| `requirement` | `requirement.<domain>.<slug>` | `requirement.agent.computer-use-stop-readback` |
| `journey` | `journey.<domain>.<name>` | `journey.mobile.turn-queue` |
| `gate` | `gate.<domain>.<name>` | `gate.chat.native-two-client` |
| `api-route` | `api-route.<domain>.<slug>` | `api-route.station.conversation-create` |
| `ui-surface` | `ui-surface.<domain>.<name>` | `ui-surface.chat.composer` |
| `ui-action` | `ui-action.<domain>.<name>` | `ui-action.agent.stop-retry` |
| `ui-action-pattern` | `ui-action-pattern.<domain>.<name>` | `ui-action-pattern.agent.computer-action` |
| `fixture` | `fixture.<domain>.<name>` | `fixture.chat.native-actors` |
| `driver` | `driver.<platform>.<name>` | `driver.macos.ax` |
| `technique` | `technique.<platform>.<name>` | `technique.tauri-webdriver.real-input` |
| `skill` | `skill.<name>` | `skill.material-atlas` |
| `decision` | `decision.<token-segment>` | `decision.EDX-EVT-D01` |
| `route` | `route.<locale>.<name>` | `route.en.atlas` |
| `contract` | `contract.<domain>.<type-segment>(.<type-segment>)*` | `contract.chat.receipt.DeviceConsumptionReceipt` |
| `error-code` | `error-code.<code>` | `error-code.10001` |
| `i18n-key` | `i18n-key.<domain>.(<kebab-segment>.)*<key>` | `i18n-key.chat.send-button` |

Reserved kinds accepted by the closed kind set but not emitted by scanner v1:
`event-topic`, `db-migration`, `permission`, `config-profile`, `plan`,
`design-doc`. Enabling extraction is a separate decision.

`run` and `evidence` are **not** canonical material kinds: they are immutable
instance references with their own IDs, carried as `evidenceRefs` / run
projections and never renamed.

Pattern IDs cover dynamic templates and carry a parameter enum, e.g.
`ui-action-pattern.agent.computer-action` covers `computer.${action}`.

Instance IDs (run/task/lease/message/device/evidence/PR/proto field number)
are not canonical material IDs and are never rename targets.

## 2. Node record

```json
{
  "id": "feature.chat.direct-receipt",
  "kind": "feature",
  "tier": "T1",
  "status": "active",
  "owner": "chat",
  "displayName": "Direct message delivery receipt",
  "sourceOfTruth": {
    "product": ["docs/architecture/domains/chat/design.md"],
    "contract": ["model/domain/chat/receipt.proto"],
    "implementation": ["packages/client-chat-core", "apps/desktop/src"],
    "registry": ["tooling/acceptance/features/chat-direct-delivered-receipt.yaml"]
  },
  "introducedIn": "0d305da8b340125c95bb62cd39682f71d5714fb3",
  "sourceRefs": ["chat-direct-delivered-receipt", "P5-09"],
  "platforms": ["desktop", "mobile", "station"],
  "public": true,
  "proofState": "unproven",
  "card": "tooling/design-registry/packs/material/cards/chat/feature-direct-receipt.yaml",
  "extracted": false
}
```

Required fields for T1: `id`, `kind`, `tier`, `status`, `owner`,
`sourceOfTruth` (at least one existing path/registry), `introducedIn`.
`extracted: true` records are scanner-derived (T2) and omit `card`.

`proofState` is internal only and belongs to the evidence projection; it is
never emitted to the public JSON. `public` controls the allowlist projection.

## 3. Edge record

```json
{ "from": "feature.chat.direct-receipt", "to": "domain.chat", "type": "partOf", "cardinality": "many-to-one" }
```

Allowed edge types and cardinality:

| type | from → to | cardinality |
| --- | --- | --- |
| `partOf` | any → parent (app/module/domain/room) | many-to-one, single containment tree |
| `contains` | parent → child | one-to-many (inverse of `partOf`) |
| `realizes` | requirement → feature/capability | many-to-many |
| `implements` | module/contract/furniture → capability/requirement | many-to-many |
| `visibleOn` | ui-action → ui-surface | many-to-one |
| `verifiedBy` | requirement/feature → gate/journey | many-to-many |
| `usesTechnique` | gate/feature → technique | many-to-many |
| `dependsOn` | any → any | many-to-many |
| `produces` | module/driver → contract/artifact | many-to-many |
| `sourcesFrom` | node → authoritative registry/path | many-to-one |
| `supersedes` | new material → old material | many-to-one |

Graph closure rules: every edge endpoint must exist; `partOf` cycles and
multiple parents are forbidden; a requirement with no `realizes` target and no
explicit non-testable rationale fails.

## 4. ID card schema (T1 authored)

```yaml
id: feature.chat.direct-receipt
kind: feature
status: active
owner: chat
tier: T1
introducedIn: 0d305da8b340125c95bb62cd39682f71d5714fb3
sourceOfTruth:
  product: docs/architecture/domains/chat/design.md
  contract: model/domain/chat/receipt.proto
  implementation:
    - packages/client-chat-core
    - apps/desktop/src
relationships:
  partOf: domain.chat
  realizes:
    - requirement.chat.direct-delivery
  verifiedBy:
    - gate.chat.native-two-client
  usesTechnique:
    - technique.tauri-webdriver.real-input
technique:
  action:
    driver: tauri-webdriver
    method: real-click
    identity: data-action-id
  observation: [dom-accessibility-readback, station-readback]
  evidence: [window-screenshot]
  instrumentation: { mode: read-only }
  exceptions:
    coordinate-click: forbidden-unless-semantic-unavailable
nonTestableRationale: null
public: true
```

The card asserts only non-derivable fields. Values the scanner extracts from an
authoritative registry must match the card or the gate reports drift.

## 5. Tier allowlist (initial)

| kind | tier | extraction source |
| --- | --- | --- |
| app, module, domain | T1 | architecture-modules.json + workspaces |
| capability, feature, journey, gate | T1 | acceptance YAML/gates + registries |
| requirement | T1 | **tracked requirement ledger** `tooling/acceptance/requirements/` (business-owned), seeded once by reviewed import from handoff/Lark/V lists; see D-10 |
| decision, skill | T1 | decisions ledgers / SKILL.md |
| api-route | T1 | Station API ownership Go report (`station_api_ownership`) and `api-governance/station-api-capabilities.yaml` (164 canonical routes at review HEAD) |
| ui-surface, ui-action (static), driver, fixture (reused), technique | T1 | code + contracts + cards |
| contract service/rpc | T1 | proto |
| contract message/enum, error-code, i18n-key, data-pt/testid | T2 | scanner extraction |
| ui-action-pattern / dynamic selector | T2 pattern card | template + parameter enum |
| event-topic, db-migration, permission, config-profile, plan, design-doc | reserved | not emitted by scanner v1 |
| private function/local | T3 | not modeled |

## 6. Lifecycle state machine

```text
proposed -> active | retired
active   -> deprecated | retired
deprecated -> active (reactivation) | retired
retired  -> (terminal; retained in history)
```

- `proposed` requires owner + `introducedIn`; it cannot be the target of a
  `verifiedBy` edge from an active gate until active.
- `deprecated` IDs are allowed only inside an unmerged migration branch; the
  merged domain tree contains no deprecated active references.
- `retired` requires zero active incoming implementation/verification edges.

## 7. Generated BOM and ratchet baseline

`generated/bom.json`:

```json
{
  "schemaVersion": "1.0",
  "generatedAt": "<deterministic build timestamp source>",
  "source": { "head": "<git sha>", "workspaceDigest": "<digest>" },
  "countsByKind": { "feature": 137, "gate": 341 },
  "nodes": [ /* Node records */ ],
  "edges": [ /* Edge records */ ]
}
```

Determinism: the BOM content must be byte-identical for the same tree digest.
`source.head` is recorded for provenance but excluded from the comparability
hash; `generatedAt` is omitted or derived from the tree digest so regeneration
on the same source does not churn the committed file.

`generated/baseline.json` (ratchet fingerprints):

```json
{
  "schemaVersion": "1.0",
  "violations": [
    { "rule": "cross-kind-collision", "fingerprint": "sha256:...", "identity": "agent-computer-use", "firstSeenHead": "0d305da8" }
  ],
  "countsByRule": { "cross-kind-collision": 87 }
}
```

A fingerprint is `sha256(rule + "|" + stableIdentity)` where `stableIdentity`
is the canonical id or `file:symbol`; it must not include line numbers or
counts. Ratchet governance (fixes the "regenerate baseline to launder
violations" hole):

- the gate fails on any current fingerprint absent from the baseline;
- baseline changes are produced only by an explicit
  `material-atlas baseline update` command, never as a side effect of `scan`;
- CI diffs `baseline.json` against the target branch and rejects added
  fingerprints and increases in `countsByRule`; removals/decreases are allowed
  and encouraged;
- when a rule's fingerprint set reaches zero, the rule is promoted to full
  blocking and its baseline section is deleted in the same change.

## 8. Public projection

`generated/public-atlas.en.json` / `public-atlas.zh.json` contain only nodes
with `public: true` and only allowlisted fields: canonical id, display name,
kind, domain, platform support, `releaseState`, public journey/feature
description, public doc links. Forbidden keys: owner identities, absolute/local
paths, host/profile names, credentials, lease/task/run ids, `proofState`,
internal evidence refs. A redaction test asserts no forbidden key or home path
appears.

## 9. Git-managed entity registry storage

The uniform, reviewable catalog of which entities exist is the **domain-neutral
Design Entity Registry** at `tooling/design-registry/` (rules in
[`../../../../tooling/design-registry/README.md`](../../../../tooling/design-registry/README.md),
generic `registry.schema.json`, root `index.json`). "Material" is the first
pack at `tooling/design-registry/packs/material/` (`pack.json` manifest,
`entities/` shards); future domains add packs with their own vocabulary.

- Storage is **sharded JSON, not one giant file**: `entities/<kind>.json` for
  small kinds and `entities/<kind>/<domain>.json` for large ones; edges in
  `relations.json`. The pack manifest declares every shard, its mode,
  authority, and count.
- Each shard envelope is `{ schemaVersion, pack, kind, domain?, mode, authority?, entities[] }`.
  `mode` is `authored` (atlas-owned), `federated` (scanner projection of an
  authoritative registry, committed lockfile-style), or `generated`.
- The registry holds identity/containment/ownership only. Rich facts stay in
  the authority; the enriched graph/BOM and ratchet live under the pack's
  `generated/` directory, and authored T1 cards under the pack's `cards/`.
- The root manifest is **pack-based** so future domain design-data catalogs
  (event contracts, API design, config schema) add a pack without changing the
  convention (decision D-11).
- Seeded v0.1: `campus` (1), `app` (7), `domain` (12). All other shards are
  declared `present:false` and populated by the scanner.
