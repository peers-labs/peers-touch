# Material ID Contract

> Status: the canonical-ID ingress gate is implemented and enforced as
> [`tooling/acceptance/core/material_id_gate.py`](../../../../tooling/acceptance/core/material_id_gate.py)
> (`make material-id-gate`); the contract below remains the design specification.
> Domain-wide ID migration (execution-plan Phase 2) is incomplete.
> Applies to: active source, contracts, tests, Gates, skills, docs, and generated projections

## 1. Canonical identity principle

Every load-bearing material has exactly one active canonical ID. Active source
must not contain old IDs, aliases, legacy maps, or compatibility redirects.

Historical evidence remains immutable. A Run, Evidence ArtifactRef, message,
lease, device, or historical report may contain an old identifier because it is
a point-in-time fact. It is not an active alias and must not be rewritten.

## 2. ID namespaces

IDs are lowercase, DNS-like hierarchical identifiers with the **kind as the
first segment**. The full per-kind layout, character rules, and conformance
examples are normative in [`data-model.md`](./data-model.md#1-identity-grammar).
The canonical forms are:

| Material kind | Canonical layout | Example |
| --- | --- | --- |
| Domain | `domain.<name>` | `domain.chat` |
| App / module | `app.<name>` / `module.<name>` | `module.messaging-core` |
| Capability | `capability.<domain>.<name>` | `capability.chat.device-search` |
| Feature | `feature.<domain>.<name>` | `feature.chat.direct-receipt` |
| Requirement | `requirement.<domain>.<slug>` | `requirement.agent.computer-use-stop-readback` |
| Journey scenario | `journey.<domain>.<name>` | `journey.mobile.turn-queue` |
| Gate | `gate.<domain>.<name>` | `gate.chat.native-two-client` |
| API route | `api-route.<domain>.<slug>` | `api-route.station.conversation-create` |
| Contract package/message | `contract.<domain>.<type>(.<nested>)*` | `contract.chat.receipt.DeviceConsumptionReceipt` |
| UI surface | `ui-surface.<domain>.<name>` | `ui-surface.chat.composer` |
| UI action / pattern | `ui-action.<domain>.<name>` / `ui-action-pattern.*` | `ui-action.agent.stop-retry` |
| Fixture | `fixture.<domain>.<name>` | `fixture.chat.native-actors` |
| Driver / technique | `driver.<platform>.<name>` / `technique.<platform>.<name>` | `driver.macos.ax` |
| Skill / decision / public route | `skill.<name>` / `decision.<token>` / `route.<locale>.<name>` | `skill.material-atlas` |
| Error code / i18n key | `error-code.<code>` / `i18n-key.<domain>.<key>` | `error-code.10001` |

Existing dotted architecture capability IDs such as
`acceptance.core.execution` are migrated to the canonical
`capability.arch.acceptance-core-execution` form during their domain migration.
The canonical grammar (see [`data-model.md`](./data-model.md) and
[`decisions.md`](./decisions.md) D-06) is kind-first; the old and new forms
must not coexist in active source after a domain migration.

## 3. ID card

Each new T1 material requires a machine-readable YAML card under
`tooling/design-registry/packs/material/cards/` (one card per material or a validated grouped
registry). The card schema is frozen in [`data-model.md`](./data-model.md#4-id-card-schema-t1-authored);
a machine JSON Schema ships with the scanner. Field names are canonical and
must match that document exactly (`introducedIn`, singular `partOf`,
`usesTechnique`).

Required fields:

```yaml
id: feature.chat.direct-receipt
kind: feature
tier: T1
status: active
owner: chat
introducedIn: <full-or-short-sha>
sourceOfTruth:
  product: docs/architecture/domains/chat/...
  contract: model/domain/chat/receipt.proto
  implementation:
    - packages/client-chat-core
    - apps/desktop/src
    - apps/mobile/src
relationships:
  partOf: domain.chat
  realizes:
    - requirement.chat.direct-delivery
  implements:
    - contract.chat.receipt.SubmitReceipt
  visibleOn:
    - ui-surface.chat.conversation
  verifiedBy:
    - gate.chat.native-two-client
  usesTechnique:
    - technique.tauri-webdriver.real-input
```

Optional fields include platform support, deprecation/replacement metadata,
`public` projection visibility, `sourceRefs`, and evidence requirements.

## 4. New material gate

A new material cannot merge without its ID card. The future
`make material-id-gate` command must fail on:

1. missing or malformed ID card (T1);
2. duplicate canonical IDs;
3. unknown parent or relationship references;
4. active references to removed or non-canonical IDs;
5. missing owner or nonexistent source-of-truth path (owner must resolve via
   the domain→owner map / `CODEOWNERS` / card owner token);
6. product Feature/Capability without a Gate or an explicit non-testable
   rationale;
7. **product** Gate without an owning Feature/Capability. Engineering/unit/infra
   gates (e.g. `desktop-check`, `station-messaging-unit`) are classified
   `gateClass: engineering` and are exempt; the gate must not false-positive
   the ~86 standalone engineering gates in the baseline. `gateClass` is declared
   on the gate contract (`product` by default); gates without the field are
   classified once into the ratchet baseline by reference analysis, not guessed
   per run;
8. UI action without an owner and verification plan;
9. generated BOM/index out of date or non-reproducible;
10. public projection containing internal-only fields.

The ten items above are the canonical Material ID Gate. Technique-card presence
and driver existence are additional checks owned by the acceptance process
(see [`acceptance-process.md`](./acceptance-process.md)); actual technique use
is verified at runtime, not by static scan.

The gate must run locally and in CI. It must be a hard PR check for paths that
introduce new material, not an advisory report. Existing violations are
handled by the ratchet baseline in [`data-model.md`](./data-model.md#7-generated-bom-and-ratchet-baseline).

## 5. Dynamic UI identifiers

Template-derived attributes such as `computer.${action}` are ID patterns, not
static IDs. They require:

- a static prefix and controlled parameter enum;
- a pattern card or owner;
- tests covering every allowed parameter;
- no unconstrained string interpolation.

The scanner must output static IDs and dynamic patterns separately.

## 6. Migration without legacy

Migration is domain-by-domain but each domain must finish canonical-only.

1. Generate an inventory and old-to-new proposal.
2. Review semantic collisions, especially same-name Capability/Feature/Gate.
3. Update ID cards and all active references in one atomic domain migration.
4. Regenerate derived indexes and projections.
5. Run focused tests and `material-id-gate`.
6. Delete temporary mapping tables and migration-only aliases.
7. Merge the domain migration.

A temporary mapping may exist inside an unmerged migration branch, but it must
not be committed to `master` as a permanent compatibility layer.

## 7. What must not be renamed

- immutable Run, task instance, lease, message, device, Evidence ArtifactRef;
- Gitea PR/issue numbers;
- protobuf field numbers and wire-compatible schema identities;
- operational Profile/host/resource names unless their own environment migration
  is explicitly authorized;
- historical reports and Evidence Store contents.

These remain historical facts. New runs bind canonical IDs; old evidence keeps
its original identifier.
