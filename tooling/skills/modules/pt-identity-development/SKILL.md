---
name: pt-identity-development
description: Develop Actor identity, discovery, presence, OAuth handoff, and scan login. Use for Identity changes and keep Station access admission and deployment with their existing owners.
---

# Identity Development

Use within `pt-dev-workflow`. Read the
[Identity map](../../../../docs/architecture/domains/identity/README.md),
then select the contract for this task.

## Select Sources

| Behavior | Contract |
| --- | --- |
| Stable identity, profile reference or Actor kinds | Unified Actor System |
| Remote identity lookup | Federation Catalog |
| Online/offline state | Presence Supervisor |
| OAuth callback, durable login result and identity handoff | OAuth Login Broker |
| Desktop code and Mobile authorization | Mobile Scan Login; preserve its draft status |
| Station admission, binding or device session | [Station Access](../../../../docs/architecture/platform/station/access/README.md) |

Resolve actual paths with `module-governance.mjs context --changed-file
<repo-relative-path>` and read all required contracts and matching knowledge.
`oauth-login-broker`, `mobile-scan-login` and `station-access-lifecycle` are
separate registry entries. Use the business and platform owners together when
the flow crosses their boundary.

## Trace Before Editing

Follow identity acquisition, durable result storage, client consumption,
admission and restored session through current code. Locate the owner of
each transition and its failure behavior. A returned profile or successful
scan alone does not prove an admitted client session.

Change shared proto contracts first. Keep deployment of `apps/oauth2-client`
on the existing `pt-oauth2-client-2-vercel` path when deployment is in scope;
the deployment Skill does not replace Identity development contracts.

Visible login/profile changes also follow current prototypes, the relevant
client Runtime guide and
[craft quality](../../../../docs/client/common/ui-identity/craft-quality.md).

## Verification And Output

Choose checks and Journeys from the relevant Identity and Access contracts.
For login changes, verify the affected acquisition-to-admission transition,
failure recovery and durable reopen behavior. Report any external provider
or user interaction still required.

Return changed owners, contracts, affected clients, focused results and
unproven session behavior to `pt-dev-workflow`.

## Avoid

Do not create parallel Account identity, move admission into the renderer, or
claim a draft scan-login contract is already accepted.
