---
kind: invariant
title: Canonical Profile ID solely owns reset policy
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
---

# Canonical Profile ID solely owns reset policy

## What must hold

After the Profile directory name and `PT_DEV_PROFILE` value match exactly,
reset policy is derived only from the canonical ID:

- case-insensitive ID ending in `stable` is `stable-protected`;
- every other reviewed ID is `agent-resettable`.

No environment field, registry field, Plan field, Station mode, worktree name,
or legacy cache may override this rule. Non-stable reset does not require human
confirmation. It still requires the authoritative workspace capability, exact
reviewed Profile and reset scope, matching current Git identity and
tracked-clean remote topology, and the OS-held reset lease.

The reset authority includes disposable product and Acceptance state:
fixtures, accounts, devices, sessions, one-time Content PreKey pools, private
domain data, caches, databases, and generated test products. A Plan task,
declaration, authorization ref, manifest, or receipt may record and fence the
operation, but none is a second permission source. The Agent generates missing
audit metadata and continues through the canonical owner.

Failures remain distinct: stable protection is `PROFILE_RESET_PROTECTED`,
missing binding capability is `WORKSPACE_CAPABILITY_MISSING`, and command
scope mismatch is `RESET_SCOPE_MISMATCH`. None may be translated into an
authorization request.

Local-source reset retains these guards at the bound slot's exact loopback
origin. It uses Machine Dev's workspace runtime directory, never a retired
worktree-local data path, and checks the live process and source digest before
mutation. Local authority cannot grant remote deploy or reset another Profile.

## Why this is non-negotiable

A second policy field previously contradicted the Profile naming contract,
blocked valid reset on development Profiles, and surfaced an internal
capability mismatch as a request for human authorization. That interrupted
continuous Plan execution without adding a real safety boundary.

## How to verify

- `rg -n 'AGENT_CONTROL|agentControl' AGENTS.md docs tooling` returns
  no reset-policy metadata readers.
- Mixed-case `stable` suffix fixtures reject a reset capability, while a
  non-terminal `stable` token remains Agent-resettable.
- Non-stable Profile fixtures accept reset only with matching workspace
  binding, exact scope, current Git identity, and lease.
- The local-source regression holds a real reset lease, rejects changed
  workspace bytes after preparation, and preserves stable, foreign-origin
  and wrong-scope refusals. Fixture target regression rejects foreign or escaped
  runtime directories before reading process or version.
- A depleted PreKey or stale actor-device Fixture on a non-stable Profile is
  reset by the Agent without another user prompt.
- Missing audit metadata is reported as an implementation defect, never as a
  request for human reset authorization.
- Machine Dev status projects `resetPolicy`, never a stored control mode.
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

- Architecture: `docs/architecture/engineering/local-dev/decisions.md#ldcp-d15-canonical-profile-id-reset-protection`.
- Environment contract: `docs/global/local-dev-environment.md`.
