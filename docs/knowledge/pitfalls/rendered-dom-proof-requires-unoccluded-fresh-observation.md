---
kind: pitfall
title: Rendered DOM proof requires unoccluded targets and fresh observation
status: active
owns:
  - tooling/acceptance/drivers/dom.py
  - tooling/acceptance/drivers/native/element_click.py
  - tooling/acceptance/provisioners/mobile_simulator.py
  - tooling/acceptance/gates/mobile/simulator_runtime_binding.py
  - tooling/acceptance/gates/mobile/draft_restore.py
  - tooling/acceptance/gates/mobile/simulator_social_e2e.py
  - tooling/acceptance/gates/mobile/simulator_e2e.py
  - tooling/acceptance/gates/mobile/simulator_e2e_test.py
  - tooling/acceptance/gates/mobile/native_typing_diagnostics.py
  - tooling/acceptance/gates/chat/mixed_native_text.py
related:
  - docs/architecture/engineering/acceptance/operation-language-design.md
  - docs/knowledge/pitfalls/mobile-deferred-draft-restore-reopens-modal.md
referenced-by: []
detected: 2026-12-09
owner: Acceptance Infra and Mobile Chat
---

# Rendered DOM proof requires unoccluded targets and fresh observation

The PR5 Mobile replay wrote into a composer while the visible unsaved-drafts
decision covered it. The preceding failed typing check had left an unsent
durable draft, so process restart legitimately renewed the restore choice.
The semantic Driver checked CSS visibility and nonzero size, then dispatched
events without modal or hit qualification. A successful write response could
therefore not prove an accessible control.

The original typing helper wrote once and only then polled the receiver.
Passive replay observed short rendered intervals, demonstrating that this
design can miss a pulse. The first historical failure had no contemporaneous
native-submit or ingress record; a later replay cannot establish its unique
event-level cause.

`drivers/dom.py` now owns the shared target qualification. It requires the
current visible document, viewport/scroll intersection, centre hit ownership
and modal/inert scope, with separate observation/click/write eligibility.
Native activation and input ownership remain in the original adapter.
`DOMObservation` arms before input, rejects stale positives and retains actual
receiver frame transitions inside a bounded scope. It closes on every exit;
navigation, expiry or a hidden receiver cannot supply success.

The original Mobile draft-restoration business owner is shared by the existing
Recovery Journey and Chat entry. It performs visible Restore, requires actual
modal absence and preserves the exact existing draft identities. Never
suppress the dialog, discard retained data, widen typing TTL or repeat sender
input until a positive appears.

The existing two-iOS native text Journey uses the same before-input helper in
both Direct and Group directions. Its reverse sender retains the previously
asserted draft, so the Journey clears that sender's composer and requires an
idle receiver before arming the new observation. The Mobile value waiter accepts
`False` as a result; boolean typing predicates must translate it to `None` to
keep waiting. Missing start or clear fails before the normal message send.

When those frames fail to converge, the original two-iOS Journey now retains
bounded supporting records around each input attempt. It observes the existing
native realtime event fanout; it does not open another Station stream. Decode
with the current original protobuf schema and export only typing frames and
stream metadata. Start before
either retained draft is written and close both listeners on partial startup
or Journey failure. A supporting artifact or cleanup failure must not replace
the original visible-typing error. An IPC success alone does not prove Station
acceptance or receiver visibility.

The current Tauri `core.js` defines `__TAURI_INTERNALS__.invoke` as a
non-writable property. Assigning a diagnostic wrapper silently failed in the
real iOS WebView; a later equality check returned only `cleanupError`, and the
Python reader then raised `KeyError` instead of preserving the records.
Native diagnostics now use the existing event subscription without replacing
IPC. Subscription teardown retains the snapshot and removes its callback and
scope even when native unlisten fails. Incomplete snapshots are explicit Driver
errors. Test the real read-only property descriptor, failed subscription and
unsubscription, and unchanged command promises; a writable mock cannot cover
this boundary. Submission results are not captured by this observer and must
not be inferred from its records.

The full two-iOS follow-up reached both Direct typing directions but then
failed with `EvidenceConflict: artifact role already exists:
supporting-native-typing`. Each direction had its own artifact path; the
observer incorrectly assigned all four Direct/Group observations the same
run-wide role. The observer now uses the original Evidence Store's default
path identity. It neither replaces the first observation nor relaxes immutable
inventory checks. The regression borrows a real parent `ArtifactSession`,
records all four directions, finalizes the original run and verifies every
inventory reference. Mock writers alone cannot detect this conflict.

The native follow-up exposed a second boundary gap: the full public reliability
snapshot includes a storage identifier named `key`. The generic secret-field
refusal correctly rejects exporting that unqualified field. The Mobile business
contract now validates the current full draft metadata and exports only
kind/targetId/payloadSha256 through the original parent. Raw storage identifiers,
payloads and command ordering fields stay parent-local; no global secret-key
exception is added. Empty-array fixtures alone cannot cover this boundary.
The paired recovery snapshot likewise keeps admission and public state
kind/count/actions while leaving internal `draftKeys` in the parent. Preserve
revoked writes and pending reconciliation; omitting internal details cannot
turn either into ready state.

The subsequent formal Chat run completed all four text and typing directions
but failed at native PhotoKit Cancel. The original Appium log showed a new
predicate lookup after the picker capture, followed immediately by a stale
element error in `FBElementCache.elementForUUID:checkStaleness:`. Reacquiring
the same native handle did not establish a usable XCTest query root.
The installed WebDriverAgent's `FBResponsePayload.m` stores the original
XCTest query object under its default native caching strategy. Its supported
`useNativeCachingStrategy=false` path instead resolves the same observed
element UID through the application's current query before caching the handle.
The iOS session now selects that strategy for native controls. WDA still
validates staleness in the original click handler; disappeared controls and
transport failures still fail. No click retry, coordinate fallback or PhotoKit
assertion exception is added. The normal current-source native Chat Gate must
verify cancellation, draft retention and all four media directions.

## How to detect a recurrence

Run the affected Native/Mobile owner regressions and explicitly equipped
`PT_DOM_BROWSER_SELF_TEST=1 python3 -m unittest
tooling.acceptance.tests.test_dom_rendered_browser`. Require unoccluded hit
qualification, fresh observation arming, stale-positive rejection and bounded
receiver-frame evidence. Real-browser synthetic success proves the Driver
defect closure only. The original current-source Mobile Journey and selected
Native Gate still supply separate product proof; keep the first failure and
every unexecuted assertion unproven.
