---
kind: invariant
title: Reset authority is owned by capability binding, lease, and exact scope — never the Profile name
status: active
owns:
  - AGENTS.md
  - docs/architecture/engineering/local-dev/
  - docs/global/local-dev-environment.md
  - tooling/devctl/
  - tooling/scripts/local-dev/
  - tooling/skills/runtime/pt-local-dev-env/
referenced-by:
  - docs/architecture/engineering/local-dev/decisions.md
related:
  - docs/knowledge/invariants/station-profile-only-start.md
detected: 2026-09-21
updated: 2026-12-24
---

# Reset authority is owned by capability binding, lease, and exact scope

## What must hold

After the Profile directory name and `PT_DEV_PROFILE` value match exactly, the
Profile name must not influence deploy or reset authority. Every reviewed
Profile — including an ID ending in `stable` — is uniformly
`agent-resettable` in readiness evidence.

Deploy, restart, and reset require:

- the authoritative workspace binding with the matching
  `station.deploy` / `station.reset` capability;
- the exact normalized deploy target or reset scope;
- current prepared Git source identity and tracked-clean remote topology;
- the matching OS-held lease and post-lock revalidation.

Allocation or binding of the Profile at any point in a task is the authority;
the Agent must not re-ask per conversation or per operation. No environment
field, registry field, Plan field, Station mode, worktree name, or legacy cache
may override the capability/lease decision.

The reset authority includes disposable product and Acceptance state:
fixtures, accounts, devices, sessions, one-time Content PreKey pools, private
domain data, caches, databases, and generated test products. A Plan task,
declaration, authorization ref, manifest, or receipt may record and fence the
operation, but none is a second permission source. The Agent generates missing
audit metadata and continues through the canonical owner.

Distinct failures remain typed: missing binding capability is
`WORKSPACE_CAPABILITY_MISSING`, and command scope mismatch is
`RESET_SCOPE_MISMATCH`. None may be translated into an authorization request.
`PROFILE_RESET_PROTECTED` is removed and must not be emitted.

Local-source reset retains these guards at the bound slot's exact loopback
origin. It uses Machine Dev's workspace runtime directory, never a retired
worktree-local data path, and checks the live process and source digest before
mutation. Local authority cannot grant remote deploy or reset another Profile.

## Why this is non-negotiable

A name-derived protection (`stable` suffix) created a second policy source that
contradicted the reviewed-Profile capability model, interrupted continuous
Plan execution, and forced repeated human authorization even after a Profile
was allocated during the task. The name is not an ownership or data-safety
boundary; capability, exact scope, source fencing, and the OS-held lease are.

## How to verify

- `rg -n 'stable-protected|PROFILE_RESET_PROTECTED|endsWith\("stable"\)' tooling`
  returns no enforcement or test of a name-based protection (historical ADR
  prose excepted).
- A mixed-case `stable` suffix Profile accepts `station.deploy` /
  `station.reset` when the workspace binding grants the capability and the
  operation holds the matching lease and scope.
- Any Profile still requires matching workspace binding, exact scope, current
  Git identity, and lease; missing capability fails closed with
  `WORKSPACE_CAPABILITY_MISSING`.
- The local-source regression holds a real reset lease, rejects changed
  workspace bytes after preparation, and preserves foreign-origin and
  wrong-scope refusals. Fixture target regression rejects foreign or escaped
  runtime directories before reading process or version.
- A depleted PreKey or stale actor-device Fixture on an allocated Profile is
  reset by the Agent without another user prompt.
- Missing audit metadata is reported as an implementation defect, never as a
  request for human reset authorization.
- Machine Dev status projects the uniform `resetPolicy`, never a stored control
  mode.
- An Acceptance Fixture's `station.reset:<scope>` is resolved before resource
  provisioning by the canonical Machine Dev lease owner. Validation alone does
  not acquire a lease. The parent holds the real descriptor through reverse
  resource cleanup and releases it last; post-lock validation failure releases
  the descriptor and clears metadata. Verify with the bounded
  `tooling.acceptance.tests.test_fixture_authority_lifecycle` regression.
- Station reset exclusion uses the normalized Station origin plus exact
  Fixture scope. Different origins must proceed concurrently; Profile aliases
  of one origin must conflict. Preparation-to-acquisition target drift must
  reject mutation and release the old descriptor. Verify the real-process
  `Station reset` cases in `machine-dev.test.mjs`; a Fixture-only filename
  creates false conflicts across independent Stations.

## Crosswalks

- Architecture: `docs/architecture/engineering/local-dev/decisions.md`
  (LDCP-D28 supersedes the stable-suffix protection in LDCP-D21).
- Environment contract: `docs/global/local-dev-environment.md`.
