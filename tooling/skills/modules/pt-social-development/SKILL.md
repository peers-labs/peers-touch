---
name: pt-social-development
description: Develop Social content, client projections, access, and cross-station activity. Use for Social module implementation or fixes while preserving source ownership and current design status.
---

# Social Development

Use within `pt-dev-workflow`. Read the
[Social map](../../../../docs/architecture/domains/social/README.md) and select
the relevant contract before reading implementation.

## Select Sources

- Product content and authoritative state: follow Core.
- Client projection, caching and lifecycle: follow Runtime and the applicable
  client contract.
- Visibility and access-policy changes: follow Access and current content-owner
  permissions.
- Remote activity: read [Cross-Station Social](../../../../docs/architecture/domains/social/cross-station/README.md)
  and the applicable Federation integration. For actor-owned Moments, follow
  the existing [development guide](../../../../docs/architecture/domains/social/federation/actor-owned-moments-development.md).

Preserve each source's status. The domain map contains draft/design sources;
resolve decisions against current accepted contracts and implementation
evidence instead of treating the entire collection as accepted.

Run `module-governance.mjs context --changed-file <repo-relative-path>` for
actual paths, then read all required documents and matching knowledge. Use the
`cross-station-social` registry entry where matched. Mobile parity is a
separate platform entry, not the Social source of truth.

## Implementation Discipline

Trace content authority, access checks, remote propagation and client
projection through their current owners. Reuse Shared Secure Content for
encryption mechanics and Node Connectivity for transport. Social remains
responsible for its source-domain actions.

For visible changes, resolve the current prototype and
[craft quality](../../../../docs/client/common/ui-identity/craft-quality.md)
contracts; apply the relevant client Runtime guide. Change domain proto first
when a shared data contract changes.

## Verification And Output

Use the affected contract's current Acceptance declarations to choose checks
and Journeys. Visibility changes need authorized and denied observations;
cross-station changes need the declared remote participants. Report source
truth, client projection and delivery observations separately.

Return owners, changed contracts, affected clients, focused results and
remaining product proof to `pt-dev-workflow`. Do not inherit historical
cross-station or Mobile evidence as current-source proof.
