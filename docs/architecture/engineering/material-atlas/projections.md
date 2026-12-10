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
