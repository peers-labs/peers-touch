---
name: pt-search-development
description: Develop Search contributors, query coordination, indexes, permissions, caching, and result opening. Use for Search module changes while preserving source-domain ownership.
---

# Search Development

Apply inside `pt-dev-workflow`. Start with the
[Search entry](../../../../docs/architecture/domains/search/README.md) and its
current reading order. Preserve the exact current implementation and proof
scope recorded there.

## Select The Affected Contract

| Change | Read from the Search entry |
| --- | --- |
| User task, result states or recovery | Product, current prototype and client Acceptance |
| Coordinator, trust boundary or shared client behavior | Design and Module Layout |
| Source descriptor, query/hydrate/resolve or permissions | Data Model and Extensions |
| Reuse, cancellation, expiry or invalidation | Product S-18, Design §4.1 and Data Model §7 |
| New source or result opening | Integration and the source domain's read/open contracts |

Use `module-governance.mjs context --changed-file <repo-relative-path>` for
actual paths; read all required contracts and matching knowledge. The `search`
registry entry supplies current governed paths and capabilities. Add the
source-domain guide when a contributor or opener changes.

## Implementation Discipline

Trace query/hydrate/resolve, authorization, cancellation and opening through
the existing shared core and domain contributors. Search owns derived
retrieval; original domains retain content, permission and write authority.
Preserve the closed Peers-Touch retrieval scope and D/S/F trust boundaries
defined by current contracts.

Change proto first for shared data contracts. For visible changes, apply the
current Search prototype, relevant client Runtime guide and
[craft quality](../../../../docs/client/common/ui-identity/craft-quality.md).

## Verification And Output

Select checks and Journeys from Integration, Desktop/Mobile Acceptance and the
affected source declaration. For authorization/cache changes, include denied,
revoked, expired and cancelled cases relevant to the change. Verify result
opening at the original object's owner and retain declared coverage limits.

Return changed owners, contracts, affected clients/sources, focused results and
unproven behavior to `pt-dev-workflow`. Component experiments and historical
native evidence cannot prove a new source or current mixed-source Journey.

## Avoid

Do not add a second index or cache path to bypass current contracts, claim
unreceived private content is indexed, or transfer business writes to Search.
