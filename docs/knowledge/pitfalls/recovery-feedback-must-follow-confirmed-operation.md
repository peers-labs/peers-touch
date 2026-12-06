---
kind: pitfall
title: Recovery feedback must follow the confirmed operation
status: active
owns:
  - apps/desktop/src-tauri/src/interface/tauri_commands/messaging_recovery.rs
  - apps/desktop/src/services/messaging-recovery-service.ts
  - apps/desktop/src/store/messagingRecovery.ts
  - apps/desktop/src/components/settings/RecoverySettings.tsx
  - packages/ui/composite/src/recovery/
related:
  - docs/client/desktop/recovery-interaction-contract.md
  - docs/knowledge/invariants/recovery-head-before-prekey-pool.md
  - docs/knowledge/pitfalls/fresh-recovery-cannot-require-active-engine.md
detected: 2026-12-06
---

# Recovery feedback must follow the confirmed operation

## Symptom

After following a Recovery error prompt, the error remained and the action still
said “Continue”. A later status outage also made a confirmed backup disappear.
The same generic failure could mean an unconfirmed upload or unfinished
recovery protection, although the user needed a different next action.

## Root cause

Native protection failures were collapsed to a boolean. The service discarded
failure details, while the store used one error field for status reads and
writes. A failed read replaced confirmed values with empty values. Write errors
could be re-applied after reconciliation had already proved the write complete.

The same read flag also entered the shared surface's command-busy state on
every periodic query. It changed the pending Restore reason to a generic busy
reason, removing the explanation below the backup action until the read
finished. That changed page height and flashed every control's disabled style.

## Mitigation

The [interaction contract](../../client/desktop/recovery-interaction-contract.md)
owns the current states and actions. Native commands retain the failed stage
and pending revision; the scoped store keeps read and operation failures
separate. The shared surface presents the corresponding retry. Phrase drafts
are transient and remount on actor, Session or Station/reset changes.

Read failures never prove that a backup is absent. A newer revision does not
prove an older failed write succeeded. A committed Restore is not repeated
because its subsequent status read failed.

After an acquired result, a status read remains transport state rather than a
page-wide command lock. Keep action availability and the pending explanation
unchanged. Manual status retry owns progress on that button alone. The Desktop
command adapter must use the same initial-read distinction, and confirmed
commands keep the existing sequence fence against older reads.

The shared surface also declares its Settings card material explicitly.
Prototype Settings supplied inherited white-card tokens that masked an
omission in the native host, where the list fell back to its default grey well.
Verify the component in a host with the default inherited well as well as in
the full Settings prototype; the card must keep the theme's Settings material.

## How to detect a recurrence

Run the focused behavioral checks:

```sh
pnpm --dir apps/desktop exec vitest run \
  src/store/messagingRecovery.test.ts \
  src/services/messaging-recovery-service.test.ts \
  src/runtimes/messagingRecoveryRuntime.test.ts \
  src/components/settings/RecoverySettings.test.tsx
pnpm --dir packages/ui/composite exec vitest run \
  src/recovery/RecoverySurface.test.tsx
```

These checks cover stale reads, exact-revision reconciliation, pending retry,
saved-phrase admission, scoped generation, fresh-device Restore, unchanged
background-read markup/focus and actionable saved drafts during revalidation.
The Portal's `recoveryReview=refresh` fixture accelerates unchanged reads for
frame-by-frame geometry, style, node-identity and screenshot comparison.
These checks do not
prove real encrypted backup or restoration; use a disposable authenticated
fixture for that journey and keep personal-account verification visual-only.
