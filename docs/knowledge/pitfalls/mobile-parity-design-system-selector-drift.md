---
kind: pitfall
title: Mobile parity harness must follow design-system DOM, not Ant classes
status: active
owns:
  - tooling/acceptance/gates/mobile/simulator_social_e2e.py
  - tooling/acceptance/gates/mobile/simulator_social_e2e_test.py
  - tooling/acceptance/gates/mobile/moments_cutover.py
  - tooling/acceptance/gates/mobile/moments_cutover_test.py
  - tooling/acceptance/gates/mobile/android_social_e2e.py
  - tooling/acceptance/gates/social/cross_station_mobile_desktop_e2e.py
  - tooling/acceptance/gates/social/test_cross_station_mobile_desktop_e2e.py
  - packages/ui/web/src/actions.tsx
  - packages/ui/web/src/selection.tsx
  - apps/mobile/src/pages/moments/SocialSearchPage.tsx
  - apps/mobile/src/pages/moments/SocialCircleMemberPickerPage.tsx
  - apps/mobile/src/components/designSystemRadioGroup.test.tsx
referenced-by: []
related:
  - docs/architecture/engineering/acceptance/design.md
detected: 2026-11-10
---

# Mobile parity harness must follow design-system DOM, not Ant classes

## Symptom

The `mobile-social-ios-native` parity Gate failed inside the search-profile
scenario with an Appium element-not-found, then with a Federation selection
that "did not converge", even though the Station had an active seeded
Federation and every runtime reported ready.

## Root cause

The peers-ui landing replaced Ant Design controls with the in-house
`@peers-touch/ui` design system, but the parity harness still targeted Ant
markup and native control semantics that no longer exist:

- Radios moved from `label.ant-radio-wrapper > input` to
  `label.pt-check-label > input` inside a `.pt-choice-group`.
- Selects moved from `.ant-select` / `.ant-select-item-option` to a
  `.pt-select-trigger` button opening a `.pt-select-options[role="listbox"]`
  of `.pt-select-option[role="option"]` buttons.
- Submit affordances moved from an Ant `.ant-input-search-btn` to design-system
  Buttons/IconButtons carrying `data-action-id`.
- TextField spreads `data-acceptance-id` onto the input itself, so a
  descendant `... input` selector never matched.
- Design-system Buttons intentionally omit the native `disabled` attribute
  (B19) and signal unavailability through `aria-disabled`; a check on
  `element.disabled === false` therefore never converged.
- One-shot native `find_element`/`click_element` calls do not reliably drive
  controlled React inputs inside the WKWebView; in-page polling JS clicks do.

## Mitigation

Selectors target stable design-system hooks: acceptance ids,
`data-action-id`, `.pt-*` classes, and ARIA roles. Availability is read from
`aria-disabled`, never the native disabled attribute. Radio and Select
operations poll through in-page JS that clicks the actual input/option and
only converge once the controlled state (`checked`, selected index, enabled
affordance) is observed. Each structural change is asserted in the gate unit
tests so a future component migration fails fast without a device run.
Federation radios are waited for before selection so an empty directory is
distinguished from a failed click, and convergence failures emit the live
radio/fieldset/button state instead of a generic timeout.

Mixed Social navigation uses `button[data-route-id="tab:moments"]` and observes
`aria-current="page"` before proving the mounted feed. Shared `MobileTabBar`
emits `.pt-mobile-tabbar` and ARIA current state; the former `.mobile-tabbar`
and `.active` selectors cannot identify its controls.

## Follow-up defect: RadioGroup inputs rendered without a value attribute

A later "radios absent" failure looked like an empty Federation directory, but
the data was loaded the whole time. Two DOM facts exposed the real defect:

- The page rendered one `fieldset` with as many radios as active Federations,
  yet every radio reported `value: "on"` (the browser default for a value-less
  radio input), never the `federationId`. The harness selector
  `input[type="radio"][value="<federationId>"]` therefore could not match.
- The visible "no active federation" text was not the empty-directory notice.
  With several Federations and no manual selection, the computed
  `federationId` is empty, so the submit Button is unavailable and renders its
  `availability.reason` inside a `.pt-sr-only` span (see `actions.tsx`). That
  screen-reader text enters `textContent` even while the Federation fieldset is
  fully rendered. Do not equate that string with an empty store.

Root cause: `RadioGroup` (`packages/ui/web/src/selection.tsx`) passed `name`,
`checked`, `disabled` and `onChange` to each `Radio` but never bound
`option.value` onto the underlying input. Beyond breaking value-based
selection, this is an HTML/forms and accessibility defect — an unvalued radio
serializes as `"on"` and cannot be selected programmatically by value. The fix
binds `value={String(option.value)}`; numeric options are stringified to the
input value contract.

When triaging a "radios absent" GateError, read the radio `value` attributes and
the fieldset count first: radios present with `value="on"` point at this
component defect, whereas zero radios plus a real empty notice point at the
data layer.

## How to detect a recurrence

Run `python3 -m unittest tooling.acceptance.gates.mobile.simulator_social_e2e_test`.
A selector or control-semantics regression fails the radio, Select and
Federation-before-submit tests. On a real run, a "radios absent" or
"did not converge" GateError now carries the observed DOM, including radio
values/checked state, fieldset count and visible page text, so the drift can
be classified without attaching a debugger. The input value contract itself is
guarded by `apps/mobile/src/components/designSystemRadioGroup.test.tsx`, which
renders `RadioGroup` to static markup and asserts each radio carries its option
value (never the browser default `"on"`).

## Follow-up defect: retained pages supplied hidden readback

The native receiver showed Explore and the newly published post, but the Gate
failed with `Moments explore readback did not converge`. The captured DOM
contained a hidden Home frame before the active Explore frame. Both retained
pages carried `social-moments-page`; `document.querySelector` read Home.

Read attributes, text and receiver posts from the visible matching node.
Exclude ancestors marked `hidden` or `inert`, empty client rectangles and
computed hidden visibility. Use the same selection rule for the initial scope
read and its final readback, so revisiting Explore cannot toggle it back to Home.
Receiver proof must also exclude hidden cards with the same post ID.

The Journey regression executes the actual JavaScript readers against retained
frames. It rejects hidden receiver proof and checks each visibility exclusion.
The old readers fail those regressions. A passing source test still requires
the original native Journey and its receiver screenshots.

The public-composer helper must receive its caller's screenshot operation.
The iOS Appium session exposes `screenshot_bytes`; its Gate writes that native
image and DOM through `_capture_client`. The Android actor-scoped adapter
exposes `capture_screenshot`. Calling the Android method on the iOS session
raises before the evidence report is written. Keep capture with each existing
owner and let capture failures fail the Journey. Unexpected adapter exceptions
must preserve the failure capture before session cleanup and remain UNPROVEN.

Selecting the primary Moments route retains its Feed/Audiences pane. After
editing a circle, the composer button belongs to the hidden Feed header.
Use the visible `segment.feed` control before opening a composer or selecting
a feed scope. The shared Moments navigation helper owns this step; the circle
regression requires returning to Feed before its original publish action.

The native profile-image Journey uses that same iOS `screenshot_bytes` method;
`get_screenshot` is not part of its session contract. Its original-image
restoration must first return to the application WebView, including when
capture or picker interaction fails in native context. A restoration error must
retain the original failure as its cause and include both failures in the Gate
reason. The regression invokes the original Journey with only the real session
methods and checks native capture, context transition, restoration and failure
preservation. Native picker cancellation, selection and restart readback still
require the current-source Contacts Gate.

The profile image buttons are native HTML buttons. Their busy state uses
`disabled` and `aria-disabled`; they do not emit `data-execution`. After
cancellation, require the original button to become available. Native restart
or picker return can also reveal the retained-draft decision overlay. The
Contacts Journey observes its visible frame, reads the current durable draft
identities and delegates to the original Restore action and identity check.
It preserves those drafts before continuing; it does not discard them or click
the underlying profile control through the overlay.

PhotoKit's virtual grid images can report `visible=false` while their pixels are
on screen. The original profile-image Journey used `click_element` on such an
image; Appium returned success but the picker remained open and the profile
revision did not change. Chat already handled this native behavior by tapping
the semantic grid element at its observed center. Both Journeys now use that
single selection operation. Chat requires enabled Add/Done confirmation;
the profile's single-item picker closes automatically after selection.
Both require native closure, and profile checks retain their owner revision,
decoded image and restart assertions. The regression executes the original
profile Journey with a virtual element whose ordinary click has no effect;
it must reach the owner commit through the native tap.

Navigation intent completion is a Store projection, not a mounted-page receipt.
After the four native text directions, the photo Journey cleared an input before
the requested Direct page had settled. Its retained draft then showed Send
instead of More, so the tools action never appeared. The original conversation
helper now waits for that exact active navigation frame and its visible composer.
The original input helper dispatches its usual input event, then observes the
same connected, visible input after rendering; a replaced or reverted input
cannot report success from the transient native value setter. No product draft
is discarded through Harness, and no production visibility rule changes.
The JavaScript regressions cover delayed mounting and controlled-value rollback.
Native photo cancellation must still retain the entered text, and selection,
decoding, delivery and playback still require the original Chat Journey.

The connection-recovery notice also exposes a native-accessible `Cancel`
button inside the WebView. A global label match accepted it as the profile
photo picker's cancel action. Profile cancellation must select a visible,
enabled native button outside every `XCUIElementTypeWebView`, reacquire it
after capture, and observe picker closure. Before either opening or selecting
an image, use the original Messaging Journey's settled write-admission check.
The regression rejects the WebView button; current native evidence must show
the system picker for both avatar and cover cancellation.
