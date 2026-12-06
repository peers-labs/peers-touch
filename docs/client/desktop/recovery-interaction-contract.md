# Desktop backup and recovery interaction

The recovery settings protect the actor encryption identity and eligible
message history in the existing encrypted recovery archive. Attachment
references and verified trust are included according to the archive owner.
This is not a backup of every chat file.

The user approved this repair with “按这个方案修复交互逻辑和状态提示”.
It changes feedback and command admission, not encryption or backup ownership.
`@peers-touch/ui-composite/recovery` is the single presentation used by the
Prototype Portal and Desktop. The old private prototype and Desktop rendering
are removed when the adapter lands.

Recovery uses the same themed card material, fine border and radius as the
other Settings groups. The shared surface declares the list-well tokens
explicitly, so a host without prototype Settings overrides cannot fall back
to the neutral grey well. Light and dark modes retain their theme palette.

| Observed state | Presentation and action |
| --- | --- |
| No confirmed backup | Neutral empty state. Generate a phrase, save it offline and explicitly acknowledge saving before upload. |
| Reserved upload without verified receipt | Upload confirmation pending. Retry the exact reserved revision without another phrase. Restore is disabled with the reason beside the action. |
| Verified upload with unfinished protection | Upload is confirmed; protection is pending. Show the failed stage and readable reason. “Finish recovery protection” retries the same revision. |
| Upload and current positive recovery inventory verified | Both statuses are complete. Clear the resolved operation error and pending notice. |
| Status read fails | Keep the last confirmed identity, backup and pending revision. Status retry only reads; it does not submit another operation. |
| Background status read after a confirmed result | Keep content, action availability, the pending-backup explanation, focus and scroll anchor. Do not enter a page-wide busy state or show manual-retry progress. |
| Restore fails | Preserve entered words inside the dialog, show the actual restore reason and permit corrected input and retry. |
| Restore commits but status reconciliation fails | Report restore success and a separate status-read problem. Do not request another restore. |
| Fresh device has an existing backup and no active engine | Restore remains available. Only phrase generation/new backup require a ready local identity. |

Native replies retain `details.recoveryStage` and `details.pendingRevision`
for failed commands, plus a bounded stage/message issue when upload succeeds
but protection preparation fails. Receipt and current-head verification precede
installing the master. Current epoch and positive inventory precede clearing the
pending record. Neither status polling nor retries regenerate a phrase.
Status reads observe protection without publishing keys or clearing the pending
record. An unavailable protection read retains the previous confirmed result
for the same backup and reports a separate status problem.

The runtime continues its 30-second and event-driven status reconciliation.
An in-flight read blocks commands only before the first confirmed result.
Background reads do not remove the pending-backup explanation or change page
height. A user-requested status check owns progress on that retry button alone;
the shared button preserves its geometry. Actual backup and Restore operations
still retain their command locks. A command started during revalidation fences
the older read through the existing scoped status sequence.

Status and operation errors have separate owners in the scoped store. Successful
status reads clear only status errors; they clear a backup error only when that
same pending revision is authoritatively complete. A newer backup does not prove
an old write succeeded. All results and phrase drafts are fenced by actor,
Session epoch and Station/reset scope. Words remain hidden by default and are
never logged, persisted or included in evidence.

Operation failures use the containing window's shared, dismissible process
notice at the bottom right. Dismissal hides the notice while preserving the
failed draft, pending revision and confirmed facts. Progress and input
validation stay beside their controls. An unchanged failure does not reappear
during background reads. This follows the user's choice “按公共规范使用浮层”.

Development proof covers pending upload, pending protection, retry routing,
resolved feedback, status failure preservation, saved acknowledgment, generation
concurrency and fresh-device Restore admission. Real backup/restore requires a
disposable authenticated fixture; personal accounts are visual-only during
verification. Source checks and fixture replay are not full Acceptance.
