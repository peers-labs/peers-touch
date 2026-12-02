---
kind: pitfall
title: New composer input must not hide unsent native drafts
status: active
owns:
  - apps/mobile/src/pages/ChatPage.tsx
  - apps/mobile/src/features/chat/chatDraftPersistence.test.ts
  - apps/mobile/src/features/chat/chatAttachmentDraftState.ts
  - apps/mobile/src/runtimes/messagingRuntime.ts
  - tooling/acceptance/gates/mobile/simulator_social_e2e.py
related:
  - docs/architecture/platform/client/mobile/experience-contract.md
  - docs/knowledge/pitfalls/mobile-deferred-draft-restore-reopens-modal.md
referenced-by: []
detected: 2026-11-29
owner: Mobile Team
review-cadence: on-change
---

# New composer input must not hide unsent native drafts

## Symptom

The native Recovery Journey expected two newly staged attachments after restart
but observed four. Earlier unsent sources had disappeared from the composer and
then returned after process restart. They were still present in native storage.

## Root cause

`ChatPage` loads its saved envelope and native attachment stages asynchronously.
The restoration callback returned immediately when the user had already typed,
chosen a new attachment, or retained input in the current page. That preserved
new text but also skipped every older native stage. The page therefore hid
durable unsent sources without sending or discarding them.

The same retained page can also keep an expired preview after the native
Messaging Engine is replaced. Engine replacement revokes its file grants;
the account and conversation IDs may remain unchanged. An account-only
restoration marker therefore prevents the existing source from receiving a
current preview grant. The original Recovery Journey observed a real audio
click and a play event after Station restart, but playback stayed at time zero.
The production Effect regression reproduced the missing grant renewal.

## Mitigation

New input owns the current text, reply and pending-send fields. Apply that
condition only to saved-field replacement; still restore every unsent native
stage through the existing attachment owner and merge it into the composer.
The original discarded-stage set prevents an attachment removed during loading
from returning. Route-generation cancellation still rejects obsolete work and
releases any preview grants acquired before that cancellation.

Subscribe to the existing Messaging projection scope and include its
`activationGeneration` in the completed-restoration marker. Match Station,
actor and device before consuming that generation. Keep composer initialization
scoped to the account and conversation, so engine replacement renews grants
without clearing current text, reply or attachments. A missing active generation
waits for activation; a superseded restoration releases its acquired grants.
Resolve the attachment owner after grant acquisition. During message editing,
the unsent draft lives in `suspendedComposerRef`; renew its attachment grants
without putting them into the active edit. Editing may begin or finish while
renewal awaits, so the owner captured before that await is not authoritative.

Do not delete the hidden sources, clear the Profile, or weaken the expected
attachment count. A failed preview remains a removable item with its original
native identity.

## How to detect a recurrence

Run the existing production-callback regressions:

```bash
pnpm --dir apps/mobile exec vitest run \
  src/features/chat/chatDraftPersistence.test.ts
```

These tests extract and execute the real `ChatPage` Effect callback. New typing
and a concurrent picker upload must both preserve current input while revealing
the earlier native sources. Retained-page restoration, route cancellation,
preview-grant release and removal during loading must also remain correct.
The generation cases require fresh grants after engine replacement, no repeated
renewal for the same generation, retained input during suspension, and release
of a late grant from the previous generation.
Editing before or during renewal must update the suspended draft; finishing
editing during renewal must update the restored active draft. Each case keeps
the current text and reply, preserves attachment identities and releases the
replaced grants.

Then run the original `mobile-simulator-recovery-e2e` through the selected
reviewed Profile. Keep its exact draft identities and count, normal restart,
SIGKILL, Station restart, native media playback, receiver delivery, real voice
and final discard checks. Source tests alone do not establish these native
outcomes or archive restoration.
