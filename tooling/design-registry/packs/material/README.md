# Pack: material

> Status: draft · Owner: Architecture / Acceptance Infrastructure
> Grammar/contract: [`data-model.md`](../../../../docs/architecture/engineering/material-atlas/data-model.md)
> Pack manifest: [`pack.json`](./pack.json) · Generic schema: [`../../registry.schema.json`](../../registry.schema.json)

The **material** pack is the first domain pack of the neutral Design Entity
Registry. It uses the building metaphor (campus → app/building → module/domain/
floor → capability/feature/surface/room → action/contract/gate/furniture) and
treats requirements as construction drawings. "Material" is vocabulary local
to this pack; other packs use their own terms.

## Seeded shards

| kind | file | mode | count |
| --- | --- | --- | ---: |
| `campus` | [`entities/campus.json`](./entities/campus.json) | authored | 1 |
| `app` | [`entities/app.json`](./entities/app.json) | authored | 7 |
| `domain` | [`entities/domain.json`](./entities/domain.json) | authored | 12 |

All other shards are declared in `pack.json` with `present:false` and are
populated by the Material Atlas scanner.

## Paths

- `entities/<kind>.json` and `entities/<kind>/<domain>.json` — committed identity shards.
- `relations.json` — typed edges (generated).
- `cards/` — authored T1 assertion cards (created with the scanner slice).
- `generated/` — deterministic BOM and ratchet baseline.

Rules and the multi-pack extension model are defined in the registry root
[`README.md`](../../README.md).
