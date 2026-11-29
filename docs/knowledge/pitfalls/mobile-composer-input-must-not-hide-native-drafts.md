---
kind: pitfall
title: New composer input must not hide unsent native drafts
status: active
owns:
  - apps/mobile/src/pages/ChatPage.tsx
  - apps/mobile/src/features/chat/chatDraftPersistence.test.ts
  - apps/mobile/src/features/chat/chatAttachmentDraftState.ts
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

## Mitigation

New input owns the current text, reply and pending-send fields. Apply that
condition only to saved-field replacement; still restore every unsent native
stage through the existing attachment owner and merge it into the composer.
The original discarded-stage set prevents an attachment removed during loading
from returning. Route-generation cancellation still rejects obsolete work and
releases any preview grants acquired before that cancellation.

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

Then run the original `mobile-simulator-recovery-e2e` through the selected
reviewed Profile. Keep its exact draft identities and count, normal restart,
SIGKILL, Station restart, native media playback, receiver delivery, real voice
and final discard checks. Source tests alone do not establish these native
outcomes or archive restoration.
