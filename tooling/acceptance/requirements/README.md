# Acceptance Requirements Ledger

> Status: draft
> Owner: Acceptance Engineering (`pt-acceptance-engineering`)
> Material Atlas relationship: this is the authoritative tracked source for
> `requirement.*` material nodes. The atlas scanner reads this ledger; it does
> not own requirement semantics.

## Purpose

This ledger is the single tracked home for product requirements that must be
verified. It replaces scattered requirement labels living in gitignored local
handoff reports (`P5-*`, `P7-*`, `V01–V15`, `requirement.*` prose) and
consolidates them with the tracked Lark matrix (`LARK-J*`).

A requirement is the "construction drawing" that authorizes a Feature/Capability
and its Gates. It is not a Gate and not proof. Every record keeps the original
working labels in `sourceRefs` so historical reports remain traceable.

## Layout

- `requirements.schema.json` — machine schema for domain files.
- `index.json` — domain files, counts, and import provenance.
- `<domain>.json` — one file per acceptance domain
  (`chat`, `agent`, `mobile`, `channel`, `social`, `federation`, ...).

Files are JSON (the acceptance contract convention stores JSON content under
`.yaml`; new ledger files use explicit `.json` so Node and Python parse them
natively).

## Record semantics

- `id` — canonical Material Atlas id `requirement.<domain>.<slug>`
  (grammar in `docs/architecture/engineering/material-atlas/data-model.md`).
- `sourceRefs` — original labels and the source document they came from. These
  are provenance, never aliases used in active code.
- `assertions` — concrete receiver-visible must-verify statements, copied or
  faithfully condensed from the source checklist.
- `links` — only populate `featureIds` / `capabilityIds` / `gateIds` /
  `journeyIds` when the source document or the current contracts explicitly
  name them. Do not invent mappings.
- `mappingStatus` — `mapped` (at least one explicit contract link),
  `partial` (some links), `unmapped` (no verified link yet).
- `proofState` — always `unproven` for the 2026-12-10 import; historical
  source-check or old-commit PASS must not be promoted.
- `priority` — `P0` / `P1` / `P2` as stated in the handoff; `P3` if unstated.

## Rules

1. No home directories, tokens, credentials, or absolute machine paths.
2. No fabricated Gate/Feature IDs. Uncertain links stay empty and the item is
   `unmapped`.
3. One canonical requirement may aggregate several source labels; list all in
   `sourceRefs`. Do not duplicate the same assertion across records.
4. Adding a requirement does not prove it. Proof still requires a current
   source-bound Gate/Journey run.
5. Changes to this ledger are business acceptance changes; route them through
   `pt-acceptance-engineering`, not the Material Atlas Infra skill.

## Import provenance (2026-12-10)

- Unified handoff: `.local/reports/acceptance-handoff-20261210/ACCEPTANCE-HANDOFF.md`
  (logical worktree `peers-touch-show`; local report, not tracked).
- Mobile Agent paused checklist: `peers-android/.local/reports/mobile-agent-pr2-round3-20261209/PAUSED-CHECKLIST.md` (`V01–V15`).
- Lark contract: `docs/architecture/domains/agent/lark/acceptance-matrix.md`
  (`LARK-J01…`, `LARK-JAUTH`).

Counts and per-domain mapping status are recorded in `index.json`.
