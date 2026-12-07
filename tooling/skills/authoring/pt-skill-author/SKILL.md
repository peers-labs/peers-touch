---
name: pt-skill-author
description: Governs Peers-Touch project skill creation and cleanup. Use when adding, renaming, reviewing, or updating any pt-* project skill.
---

# PT Skill Author

Use this project skill after the generic `skill-creator` when creating or
editing Peers-Touch skills. It defines Peers-Touch-specific skill governance,
not the generic SKILL.md format.

Use [pt-text-authoring](../pt-text-authoring/SKILL.md) when drafting,
rewriting, or reviewing the Skill's prose. It checks the main point, execution
order, sentence relationships, and reader comprehension. The naming,
ownership, and verification rules below remain applicable.

## Invoke When

- Creating a new Peers-Touch project skill.
- Renaming, splitting, merging, or deleting a project skill.
- Reviewing whether a project skill is too broad, redundant, stale, or overlaps
  another skill.
- Updating skill references in docs, scripts, gates, or other skills.

## Naming

- Every Peers-Touch project skill name and directory must start with `pt-`.
- Canonical hub: `tooling/skills/`. Use `<group>/pt-<name>/SKILL.md` under
  `workflow`, `design`, `modules`, `quality`, `acceptance`, `runtime`,
  `delivery`, `hosts`, or `authoring`, according to the owning responsibility.
- Use exactly one grouping level and unique names across the entire hub.
  Put each Skill in one group; express composition through references.
  Keep module implementation guides together, including platform guides.
  Do not scatter them into business source directories or add root `pt-*`.
- Host-private locations such as `.trae/skills`, `.cursor/skills`, and
  `.agents/skills` are runtime projections only; never edit them as sources.
- Do not use unprefixed project skill names.
- Avoid duplicated branding such as `pt-peers-touch-*`; use `pt-*`.

## Authoring Rules

- Make the `description` action-oriented and trigger-oriented: what it does,
  and when to invoke it.
- Discovery reads only frontmatter metadata. Put current domain contracts and
  conditional reading order in a thin body; reference architecture and
  `owns:` knowledge instead of copying their rules or history.
- Keep the body focused on execution rules, not background explanation.
- Keep workflow and module responsibilities separate. Workflow Skills own
  phase/order, Plan policy and delivery coordination; module guides own source
  entrypoints, implementation constraints and required verification inputs.
  A module guide must not select a new workflow or reproduce its lifecycle.
- Treat design, review, Acceptance, deployment and environment Skills as
  specialists where applicable, not as complete development workflows.
- Prefer hard choices, workflows, and output requirements over prose.
- Do not duplicate generic `skill-creator` instructions.
- Do not create a skill when an existing `pt-*` skill already owns the behavior;
  update or narrow the existing skill instead.
- State explicit non-goals when they prevent misuse.

## Required Shape

Use this compact structure unless a skill genuinely needs more:

- `Invoke When`
- `Core Rule` or `Required Discipline`
- `Workflow`
- `Verification` or `Output`
- `Anti-Patterns`

## Reference Hygiene

When a skill is added, renamed, or removed, update all relevant references:

- `AGENTS.md` group navigation when a group or governing responsibility changes.
- `tooling/skills/README.md` and the relevant group index.
- Other `tooling/skills/**` files.
- Live architecture navigation, quality gates, scripts and executable fixtures
  that mention the Skill name or path, including split paths and imports.
- Preserve frozen snapshots, commit-bound evidence, historical plans and
  retired-path negative cases. Their original paths identify the historical
  source; do not rewrite them as current-source proof. Update live navigation
  separately when it points readers to the current Skill.

Resolve document links from the document directory and script imports from
their owning script/root. Check supporting-file paths and host projections as
well as `SKILL.md`. Source instructions must point to the canonical hub, not
host-private copies. Machine-specific absolute source paths are forbidden;
generated local links, discovered absolute interpreters and recorded evidence
paths retain their existing installation or provenance contracts.

## Product And Craft Skill Governance

When a `pt-*` skill creates, reviews, or implements user-facing experience:

- Reference `docs/client/common/ui-identity/craft-quality.md` instead of
  embedding a second craft framework.
- Require evidence-backed positive and negative calibration.
- Cover keyboard, touch, assistive technology, localization expansion,
  reduced motion, visible states, recovery, layout stability, and available
  performance evidence.
- Use findings and explicit `UNPROVEN` cells. Never instruct the agent to
  promise an award, label work "FWA-level", or produce an averaged self-score.
- Keep design authority in product/UI contracts and prototypes. A review Skill
  evaluates evidence; it does not invent a parallel visual system.
- Keep component/token specifics in UI Identity or module contracts. Do not
  freeze transient pixel values inside a methodology Skill.

## Verification

Run these checks before reporting:

- Verify each supported host projects `tooling/skills/` into its own
  discoverable runtime location, flat by Skill name even for grouped sources,
  without introducing a second tracked copy.
- Run `python3 tooling/scripts/agent-integration-control.py catalog --root
  "$PWD"`; confirm metadata identity and references without loading all bodies.
- `git diff --check -- tooling/skills AGENTS.md`
- Search for stale unprefixed names when renaming a skill.
- For product/craft skills, search for duplicated award language, numeric
  self-scoring, and hardcoded visual tables outside owning UI contracts.

Report only the exact scope changed and any remaining stale references.

## Anti-Patterns

Never:

- Add a Peers-Touch skill without the `pt-` prefix.
- Leave `name:` frontmatter different from the directory name.
- Edit a host-private projection instead of `tooling/skills`.
- Add long background sections that do not change agent behavior.
- Hide a skill rename from scripts or quality gates that hardcode the old path.
- Duplicate the client craft contract in another Skill.
- Treat award criteria, benchmark brands, or checklist totals as a readiness
  verdict.
