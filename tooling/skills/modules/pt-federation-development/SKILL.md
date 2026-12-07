---
name: pt-federation-development
description: Develop Federation membership, ledger, discovery scope, and integration. Use for Federation domain changes and keep generic transport with Node Connectivity.
---

# Federation Development

Apply inside `pt-dev-workflow`. Read the
[Federation contract](../../../../docs/architecture/domains/federation/README.md)
and its current design/decisions, then select the affected sub-contract.

## Select Sources

- Ledger, membership or governance roles: Data Model and Wire Protocol.
- Owner placement or dependency changes: Module Layout and Integration.
- Actor discovery: Identity's Federation Catalog and Unified Actor System.
- Station admission: Station Access.
- Enrollment, relay, routes, Circuit or transport: Node Connectivity.

The last three are linked by the Federation entry. Read their contracts only
when the actual change crosses those boundaries. Use current Chat/Messaging
contracts for social message delivery; historical Federated IM is not a
current authority.

Run `module-governance.mjs context --changed-file <repo-relative-path>` for
actual paths and read its required documents and knowledge. Federation
currently lacks a domain module registration; record that coverage gap and
trace the current implementation from Module Layout. Do not use missing
registration as permission to skip contracts.

## Implement And Verify

1. Identify the governance fact being changed, its authoritative owner and the
   relevant ledger/scope behavior in the current contract.
2. Trace producers, persistence, validation, replication and consumers through
   actual callers. Change proto before wire or domain-model consumers.
3. Select verification from Wire Protocol, Integration and the task's current
   Acceptance declarations. Verify the affected authorized/denied scopes and
   ledger or membership transition, using real participants where required.
4. Return owners, changed contracts, focused results, coverage gaps and
   remaining proof to `pt-dev-workflow`.

For visible changes, apply current prototypes and
[craft quality](../../../../docs/client/common/ui-identity/craft-quality.md).

## Avoid

Do not make Federation a transport owner, use ordinary social actions as
governance ledger entries, invent an Account identity beside ActorRef, or turn
an architecture's active status into runtime readiness.
