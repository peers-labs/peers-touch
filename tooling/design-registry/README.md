# Design Entity Registry

> Status: draft · Owner: Architecture / cross-domain design governance
> Schema: [`registry.schema.json`](./registry.schema.json) · Manifest: [`index.json`](./index.json)

This is the **git-managed, domain-neutral catalog of canonical design
entities**. It answers one question for any design domain: *which entities
exist, what is their stable ID, where is their source of truth, and what
contains or relates to them?*

It is deliberately **not named after one business vocabulary**. "Material /
物料" is only the first domain pack. Other scenarios add their own packs and
terms — events/topics, API catalogs, config schemas, permission models, and so
on — without calling their entities "materials".

## Layout

```text
tooling/design-registry/
  index.json                 # root manifest: registers all packs
  registry.schema.json       # generic shard envelope + entity + edge schema
  packs/
    material/                # pack: Peers-Touch materials (building metaphor)
      pack.json              # material shard manifest (modes, authorities, counts)
      README.md
      entities/<kind>.json   # shards, e.g. campus/app/domain; large kinds shard by domain
      relations.json         # typed edges (generated)
      cards/                 # authored T1 assertion cards (later)
      generated/             # BOM + ratchet baseline (later, deterministic)
    <future-pack>/
      pack.json
      entities/ ...
```

## Core model (shared by every pack)

- Every entity has a stable `id`, `kind`, `status`, `tier`, and optional
  `owner` / `partOf` / `sourceOfTruth` / `sourceRefs` / `attributes`.
- IDs are **kind-first** and grammar-validated per pack; the material pack
  grammar is defined in
  `docs/architecture/engineering/material-atlas/data-model.md`.
- Shards are JSON files with an envelope
  `{ schemaVersion, pack, kind, mode, authority?, entities[] }`.
- Shard `mode`:
  - `authored` — no other authoritative home; reviewed directly;
  - `federated` — generated as a lockfile-style projection of an existing
    registry/source and committed; drift fails CI;
  - `generated` — large derived sets.
- The registry stores identity/containment/ownership only. Rich facts stay in
  the authoritative source; proof state and run/evidence IDs are not stored
  here.

## Adding a new domain pack

1. Create `packs/<pack-id>/pack.json` declaring shards, modes, authorities.
2. Add pack-specific kind/ID rules and, if needed, a pack schema referenced
   from `pack.json`; core fields reuse `registry.schema.json`.
3. Register the pack in root `index.json`.
4. Keep the pack's vocabulary in its own README; do not generalize the material
   metaphor onto unrelated domains.
5. Wire a scanner/validator for the pack and synthetic fixtures before relying
   on it.

## Rules

- No home absolute paths, tokens, credentials, or secrets.
- Federated shards must not be hand-edited; change the authority and regenerate.
- Registering an entity does not verify it; runtime proof still needs a
  source-bound Gate/Journey where applicable.
