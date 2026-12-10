---
name: pt-bot-development
description: Develop Bot identity, lifecycle, avatars, and publishing-grant integration. Use for Bot module implementation or fixes and follow Conversation-owned delivery contracts.
---

# Bot Development

Apply this guide inside `pt-dev-workflow`. Start with the
[Bot contract](../../../../docs/architecture/domains/bot/README.md), then use
actual changed paths to obtain module context:

```bash
node tooling/scripts/architecture/module-governance.mjs context \
  --changed-file <repo-relative-path>
```

## Choose The Owner

Read Bot's product definition, design, data model and integration through its
entry above. For message ingestion, publishing credentials, idempotency or
delivery, follow the linked Message Publishing architecture and Public API.
Bot lifecycle and avatar work stays with Bot; delivery changes require the
Conversation owner as well.

Locate the implementation through the `bot` registry entry and actual callers.
Read all context-required contracts and matching `owns:` knowledge before
editing. For visible changes, apply the existing prototype and UI Identity
contracts, including [craft quality](../../../../docs/client/common/ui-identity/craft-quality.md).

## Develop And Verify

1. Trace the owner-scoped command from client to Bot application/domain and
   persistence, including hidden Actor identity and publishing-grant effects.
2. Read the current proto before changing a request or stored contract. Change
   the owning model first and regenerate consumers through existing tooling.
3. Exercise the affected lifecycle or avatar behavior and its scope boundary.
   If publishing changes, verify the Conversation-owned grant and delivery
   path through the relevant business Acceptance declarations.
4. Return changed owners, contracts, focused checks, required Journeys and
   unproven behavior to `pt-dev-workflow`. Do not count successful Bot creation
   as message-delivery proof.

## Avoid

Do not move ingress or delivery into Bot, treat Bot as a required identity for
all service publishing, or substitute a brand/account avatar for the Bot's
own asset. Preserve the current Bot and Conversation contracts when deciding
these behaviors.
