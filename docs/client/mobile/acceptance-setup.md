# Mobile Acceptance Setup

> **Status**: active
> **Version**: v2.0
> **Updated**: 2026-10-16
> **Owner**: Mobile Team

---

## 1. Scope

This document describes Mobile Acceptance prerequisites and execution. The
architecture contract is
[Mobile Acceptance Environment](../../architecture/platform/client/mobile/mobile-acceptance-environment.md).

## 2. Common Prerequisites

- project-pinned Node.js and pnpm;
- Python 3.11+ project environment;
- Appium 2.19.0;
- generated Station/shared contracts;
- generated Mobile TypeScript contracts;
- exact-source build identity and workspace digest;
- source-attested Station dependencies required by the selected Gate.

```bash
./model/build.sh
./tooling/scripts/proto-gen-mobile.sh web
pnpm mobile:check
```

## 3. iOS Prerequisites

- current Xcode and required Simulator runtimes;
- Appium XCUITest driver pinned by the environment;
- pinned Simulator identities for isolated-client Gates;
- physical iOS device lease, signing, and provider/browser account leases when
  the Gate requires physical behavior.

Current iOS environment definitions are under
`tooling/acceptance/environments/mobile-*.yaml`.

## 4. Android Prerequisites

- Android SDK, platform/build tools, NDK, and emulator tooling;
- Appium UiAutomator2 driver pinned by the environment;
- compatible Chromedriver for WebView context switching;
- declared emulator host routing;
- USB-authorized physical device lease when the Gate requires physical
  behavior;
- FCM/provider configuration and accounts when the Gate asserts provider
  delivery.

Current physical Android environment definitions:

- `tooling/acceptance/environments/mobile-android-physical.yaml`
- `tooling/acceptance/environments/mobile-android-physical-runtime.yaml`

Missing general Android Mobile Shell Gates remain `UNPROVEN`.

## 5. Environment Validation

Before a Gate starts, verify:

- source revision and workspace digest;
- selected release target;
- build artifact identity;
- driver and device/simulator identity;
- isolated profile, ports, and storage root;
- Station/Relay runtime identity where required;
- provider/browser/device leases where required;
- cleanup actions and resource ownership.

## 6. Running Gates

Shared source:

```bash
pnpm mobile:check
```

Run one registered Gate:

```bash
python3 tooling/scripts/acceptance-run.py --gate <gate-id>
```

Examples of existing iOS-oriented Gates:

```bash
python3 tooling/scripts/acceptance-run.py --gate mobile-native-build
python3 tooling/scripts/acceptance-run.py --gate mobile-simulator-access-e2e
python3 tooling/scripts/acceptance-run.py --gate mobile-simulator-runtime-lifecycle-e2e
python3 tooling/scripts/acceptance-run.py --gate mobile-simulator-whole-product-usability-e2e
```

Existing platform-specific Social Gates:

```bash
python3 tooling/scripts/acceptance-run.py --gate mobile-social-ios-native
python3 tooling/scripts/acceptance-run.py --gate mobile-social-android-native
```

Gate names define scope. `mobile-native-build` currently builds iOS Simulator
and does not prove Android.

## 7. Multi-Client Gates

Cross-session, receiver, call, and cross-device scenarios require independent:

- installations;
- driver sessions;
- runtime/device identities;
- actor/session scopes;
- profiles, ports, and storage roots.

Do not reuse one session to simulate both sides.

Same-Station Chat and Social Gates prepare Actor identities through the
parent-owned `mobile.social.actor-identity` capability. It reuses the retained
preset seed for the verified Station and Actor. Installing a package preserves
device storage, so preparation must never generate another seed for that Actor
or overwrite a different retained seed. The native import rejects that conflict.
Keep the affected device's contents; select an explicitly created empty
Acceptance pair through Machine Dev when its original seed is unavailable.

The same retained lifecycle applies to Station state. Same-Station Mobile
fixtures preserve Actor roots, devices, sessions, Key Exchange material and
device queue lanes through setup and cleanup. Clearing the Station queue while
retaining the native database leaves its cursor and consumer epoch ahead of the
new lane. Chat prepares only the selected accepted contact. Recovery resets only
the selected pair's requests, command results, effects, relationship projections,
`friend_chat_friendships` rows and follow edges under the existing verified
Profile reset lease. The transaction checks that each selected relation is
absent before it commits. Its cleanup
repeats that scoped operation and retains messaging state. The Social Suite
prepares committed Content PreKey inventory through its existing owner.

The iOS layout Provisioner uses the same source-bound build cache as the other
simulator Provisioners. Every run stages its own copy of the sealed application;
unchanged source, inputs and configuration retain the original build identity
and package digest. Cleanup removes the run copy and releases device leases,
while the sealed build and installed device contents remain available.

## 8. Network Setup

- iOS Simulator uses host networking but still verifies signed Station
  identity.
- Android Emulator reaches host services through the environment's declared
  host alias or forwarding; device `localhost` is not host `localhost`.
- Physical devices require reachable TLS endpoints and explicit device/network
  leases.
- Relay-backed scenarios declare Relay explicitly.

## 9. Evidence Requirements

Required artifacts include:

- build and runtime identity;
- release target and runtime mode;
- driver/device identity;
- typed action and projection evidence;
- Station owner readback for durable claims;
- receiver-side evidence for delivery claims;
- screenshots and accessibility trees for visible claims;
- redacted logs and timing for performance claims;
- deterministic cleanup result.

Evidence from one OS cannot satisfy the other OS.

Chat composer checks use the same two native sessions for default, keyboard,
emoji, attachment and conversation-sheet states in Direct and Group Chat.
Before capturing the emoji state, read the native accessibility tree and wait
until no visible iOS keyboard remains. Browser input blur and browser animation
frames do not prove that the system keyboard has finished closing. Preserve the
native tree reference with the state; malformed or failed native reads remain
failures.

Chat and profile-image Journeys use the same native photo selection operation.
PhotoKit grid images may report `visible=false` while rendered; select the
semantic grid element by tapping its observed native center. Require the native
picker to close before reading the application. Chat's multiple-item picker
requires its enabled Add/Done control; the single-item avatar and cover picker
closes after selection. Profile proof additionally requires the authoritative
revision and decoded image, then retained-image readback after native restart.
The Mobile avatar adapter supplies the renderable `src` from its authenticated
asset runtime to shared Avatar. The asset's `source` remains its identity
locator and is not an image download substitute.

Profile cancellation selects the system picker's visible, enabled Cancel
button outside the WebView, reacquires it after capture and observes closure.
Before opening or selecting an image, settle write admission through the
original Messaging Journey. The connection-recovery notice's Cancel button
cannot serve as native photo cancellation evidence.

Moments navigation retains the Feed/Audiences pane. Return through the visible
Feed control before opening the public, circle-audience or recovery composer,
and before selecting Home/Explore. A primary-route action alone does not expose
the Feed's composer button.

## 10. Failure Handling

- Missing required environment or lease: `BLOCKED`.
- Missing registered Gate or artifact: `UNPROVEN`.
- Source/build/runtime mismatch: `FAILED`.
- Stale evidence: `STALE`.
- Mocked or injected success: invalid evidence.
- Cleanup failure: Gate failure.

## 11. Current Gaps

- General Mobile Shell acceptance is predominantly iOS Simulator based.
- Android whole-product, lifecycle, OAuth, recovery, layout, accessibility,
  and performance parity Gates are not complete.
- Push, background, media, secure-storage, and provider claims require
  capability-specific Android/iOS physical evidence.

No whole-Mobile readiness claim is valid until the required platform matrix is
complete.
