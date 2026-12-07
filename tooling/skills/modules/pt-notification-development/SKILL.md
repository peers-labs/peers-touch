---
name: pt-notification-development
description: Develop Notification lifecycle, preferences, aggregation, and delivery orchestration. Use for Notification changes and trace source events and platform delivery separately.
---

# Notification Development

Use within `pt-dev-workflow`. Read the
[Notification entry](../../../../docs/architecture/domains/notification/README.md)
and its Notification Architecture before choosing implementation paths.

## Find The Transition

Locate the affected source action, derived notification entity, preference or
aggregation decision, persistence, delivery orchestration and client rendering
through the current architecture and callers. Read the source domain contract
when changing action semantics; read the platform contract when changing
delivery transport or rendering.

Run `module-governance.mjs context --changed-file <repo-relative-path>` for
every actual participating path. Read the required contracts and `owns:`
knowledge. Notification currently lacks a domain module registration; retain
that coverage gap and resolve owners from its architecture and source code.
Historical execution plans do not establish current implementation status.

## Develop At The Owner

Keep source-domain actions with their originating domains, derived entity
lifecycle with Notification, and transport/client rendering with their
platform owners. Change domain proto first when shared models change, then
update the affected generated consumers.

For visible changes, use current prototypes, relevant client Runtime rules
and [craft quality](../../../../docs/client/common/ui-identity/craft-quality.md).
Reuse existing notification surfaces and delivery capabilities as required
by those contracts.

## Verification And Output

Choose focused checks and Journeys from the affected architecture and current
Acceptance declarations. Observe the affected production, preference,
aggregation, delivery or read-state transition at its owner. Test declared
negative/recovery behavior where the change affects suppression or delivery.

Return owners, changed contracts, focused results, registration gaps and
unproven behavior to `pt-dev-workflow`. Keep entity persistence, transport
delivery and rendered client observations distinct; one cannot prove the
other two.

## Avoid

Do not reconstruct source business truth in Notification, introduce a second
platform push mechanism, or treat an old phase plan as current-source proof.
