---
name: pt-chat-development
description: Develop Chat lifecycle, Conversation delivery, local storage, encryption, calling, and message search. Use for Chat module changes and locate the responsible contract before editing.
---

# Chat Development

Apply this guide inside `pt-dev-workflow`. Read the
[Chat map](../../../../docs/architecture/domains/chat/README.md), then choose
the contract for the affected behavior.

## Choose The Contract

| Change | Read from the Chat map |
| --- | --- |
| Send, receive, membership, read state or end-to-end recovery | Lifecycle and Messaging |
| Device persistence, retention, backup or restore | Storage Governance, then affected Lifecycle contracts |
| Direct/group encryption or key lifecycle | Encryption and the affected Messaging contract |
| Voice/video and group calls | Calling and its group contract when applicable |
| Local message lookup | Message Search, then the Search domain's current contributor/open contract |

Resolve actual paths with `module-governance.mjs context --changed-file
<repo-relative-path>`; repeat the option for every participating path. The
registry has `chat-storage-governance` and `chat-group-calling` entries, but
absence of another Chat module match is a coverage gap. Use the Chat map to
find its owner and read all context-required documents and knowledge.

## Develop At The Owning Layer

Trace Conversation truth, device delivery and local projection independently
through current callers. Follow the current storage and encryption owners for
device state. For Desktop projection changes, also use
`pt-desktop-runtime-projections`; for visible behavior, use prototype and
[craft quality](../../../../docs/client/common/ui-identity/craft-quality.md)
contracts. Generic network transport belongs to Node Connectivity; shared
content security belongs to Secure Content.

Change proto contracts first when wire or domain models change. Reuse current
shared client cores and native storage paths rather than introducing a second
renderer-owned implementation.

## Verification And Output

Select focused checks and business Journeys from the affected current contract
and Acceptance declarations. A storage change needs the relevant save/reopen
or restore behavior; a delivery change needs the declared participants and
failure recovery. Encryption and calling require their own relevant proof.

Return owners, changed contracts, affected clients, focused results and
remaining proof requirements to `pt-dev-workflow`. Preserve the exact source
and environment scope of reused evidence.

## Avoid

Do not develop against superseded Federated IM, assume one client's check
proves all clients, or use a working local projection as delivery proof.
