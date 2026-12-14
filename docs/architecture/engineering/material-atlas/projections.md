# Material Atlas Projections

> Status: proposed
> Scope: internal engineering dashboard and public official-site Product Atlas

## 1. One graph, multiple projections

The canonical material graph is internal. Different consumers receive different
read models:

| Projection | Consumer | Content | Authority |
| --- | --- | --- | --- |
| Engineering BOM | Agents, engineers, CI | IDs, owners, paths, relationships, gates, evidence refs | Canonical graph |
| Local Operations Dashboard | Operator/agent on this machine | Profiles, leases, tasks, heartbeats, runs, timing | Machine state + graph |
| Public Product Atlas | Website visitors | Product capabilities, journeys, platforms, public status | Redacted graph projection |
| Acceptance report | Reviewers | Gate results, technique, evidence, source identity | Evidence Store |

## 2. Internal operations dashboard

The local dashboard answers:

1. Which Profile/Slot/Station is in use?
2. Which worktree, task, Agent host, and PID owns it?
3. Which resource leases are live versus stale?
4. Which Gate/Step is running and what technique is used?
5. Where is time spent: build, deploy, install, login, action, assertion, cleanup?
6. Which materials are blocked or interrupted?

Data sources already exist:

- machine registry: `~/.peers-touch/dev/registry.json`;
- OS-held leases: `~/.peers-touch/dev/leases/`;
- worktree observations and task records: `.dev-workflow/`;
- Acceptance runs and Evidence Store;
- Suite Runtime ledger and stage timing.

The dashboard must be loopback-only, read-only, redacted, and must not expose
tokens, environment values, full command lines with secrets, or home paths in
committed artifacts.

## 3. Public Product Atlas

The official site is Astro and already has bilingual architecture pages and
architecture JSON. Add a Product Atlas route rather than a separate application:

- English: `/en/atlas`
- Chinese: `/zh/atlas`

The page should provide:

- search by product capability, journey, platform, or material name;
- domain/capability/feature tree;
- user journey diagrams;
- Desktop, Mobile, Station, Federation, and Applet platform indicators;
- product status and verification status;
- links to public architecture and documentation pages.

The public projection is generated from the canonical graph with an explicit
`public: true` allowlist. It must exclude:

- internal owner identities;
- local and absolute paths;
- Profile/host names that are not public;
- credentials and endpoint secrets;
- lease, task, and run identifiers;
- raw evidence and screenshots unless explicitly published;
- internal `UNPROVEN` details that could be mistaken for product claims.

`UNPROVEN` engineering state must not be displayed as product availability.
Public status must be derived from product release/design state separately from
internal proof state.

## 4. Generation contract

A future generator should produce:

```text
tooling/design-registry/packs/material/generated/bom.json
tooling/design-registry/packs/material/generated/public-atlas.en.json
tooling/design-registry/packs/material/generated/public-atlas.zh.json
```

The official-site build consumes the public JSON through a stable import or a
build-time copy step. Generated files must be deterministic and validated by
the material gate.

## 5. Search and indexing

The `pt-material-atlas` skill maintains the index of:

- canonical ID namespaces;
- design and contract documents;
- generator and gate commands;
- acceptance technique matrix;
- dashboard commands;
- website routes and generated data;
- active pilot acceptance ledgers.

The website search index should include only public fields. Agent-side lookup
uses the full internal graph and skill index.

## 6. Recipe explorer and role lenses (core product requirement)

The atlas is not a static directory. Every material node — a product area,
domain, capability, feature, surface, action, contract, module, or gate — must
be openable into its **recipe (composition BOM)**: the exact set of materials
that compose it, their relationships, and recursive recipes for each
constituent. This is the product-line foundation; a flat list or one-level
tree does not satisfy the requirement.

### 6.1 Role lenses

One graph, multiple readings. A role lens changes grouping, emphasis, and
vocabulary, never the underlying graph:

| Lens | Audience | What the recipe emphasizes |
| --- | --- | --- |
| `user` | End users / product | What people can do: journeys, visible surfaces and controls, platforms, user-visible outcomes |
| `developer` | Engineers | Modules/packages, proto contracts and API routes, data/events, runtime/driver, extension points |
| `quality` | QA / acceptance | Requirements, gates/journeys, techniques, coverage and (internal only) evidence state |
| `architect` | Architecture / ops | Apps/services, deployment profiles, trust/federation boundaries, dependency graph |

The public site exposes `user` and `developer` (and a structural `quality`
composition view without proof claims). Internal/agent projections may expose
all four plus `proofState`.

### 6.2 Recipe panel contract

Selecting any node opens a detail surface (drawer or dedicated route) with:

1. Identity: canonical id, human name, description, domain, platform badges,
   product release state (never acceptance proof).
2. Breadcrumb / containment path and role switcher.
3. **Composition groups** for the active lens: each constituent material is a
   chip/row with kind icon, name, and a count; clicking it navigates to that
   node's recipe (graph traversal, with back/history).
4. A visual composition graph (nodes + `contains`/`implements`/`verifiedBy`
   edges), readable at a glance and explorable; dense graphs collapse by kind
   with expand-on-demand.
5. Source links to public architecture/product docs (no internal paths,
   owners, commits, or evidence on the public build).
6. Search and filter that jumps directly to a node and opens its recipe.

### 6.3 Public graph payload

The generator must emit not only a hierarchy but a bounded public graph:

```json
{
  "nodes": [{ "id", "kind", "name": {"en","zh"}, "summary": {"en","zh"},
              "domain", "platforms": [], "releaseState": "active", "counts": {} }],
  "edges": [{ "from", "to", "type": "contains|implements|verifiedBy|visibleOn|dependsOn" }]
}
```

Edges are public-safe and endpoint-complete; the generator drops edges that
point to non-public or redacted nodes rather than leaking them. Large kinds
(proto messages, i18n keys) are aggregated as counts/expandable collections in
v1 and exposed individually only where meaningful. The recipe must remain
deterministic and SSR-rendered; client interactivity enhances navigation and
graph layout, not data availability.

### 6.4 Graph-first exploration (city → neighborhood → room → furnishing)

The default Atlas experience is a Neo4j/Bloom-style reference graph, not a
flat list. A shared root (`campus:peers-touch`) is the city; platform apps and
product domains are districts; capabilities/features are buildings/rooms;
gates/requirements/surfaces/actions/modules are furnishings. The graph opens
on the high-level root+apps+domains view and drills down on click/level
control; the complete list remains a secondary view.

- `root` structurally contains apps/domains for navigation; these root-contains
  edges are excluded from real-reference degree.
- `serves` edges connect a platform app to a domain only when declared
  platforms intersect (evidence-backed).
- `orphans[]` lists nodes with zero real reference edges. An unreferenced
  material is surfaced as "confirm ownership or remove", never hidden; the
  graph also reports connected components.
- The graph payload is schema 1.1 (`root`, `orphans`, typed edges). Large
  populations are aggregated and expanded on demand so the first screen is a
  readable overview, never a 770-node hairball.
