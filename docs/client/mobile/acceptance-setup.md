# Mobile Acceptance Setup

> **Status**: active
> **Version**: v2.1
> **Updated**: 2026-11-29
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

`messaging.projection.read` returns only the requested conversation when
`conversationId` is supplied. Conversation-state observations use
`includeMessages: false`, which skips history reads and returns an empty
`messages` map. Message observations select `messageId` or exact `messageText`;
supplying both requires both to match. The query returns every matching row,
including duplicates, so uniqueness assertions still detect repeated messages.
Unfiltered reads retain the complete history. Mixed Chat observers use these
selectors to keep retained history out of the bounded child response without
changing stored data, transport limits, or visible receiver assertions.

Private Moments observations use `postId` on `moments.private.snapshot` and
`moments.private.reconcile` to select the current Post's publication, reads,
Comment drafts, Reaction commands and read-state history. Publication detection
before the Post ID exists uses `publishOnly: true`; it returns the publication
collection and omits Post detail. Both selectors affect only the sanitized
response. Reconciliation still runs the complete Native operation, preserves
the global readiness report, and leaves retained data unchanged. Calls without
selectors retain the complete snapshot. Mixed Social observers use these
selectors within the existing child-frame limit and retain every original UI
action, receiver assertion and terminal-revocation check.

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

Recovery runs the original `SimulatorSocialGate` orchestration inside the
existing parent Appium capability. Its child is admitted by the original Gate
constructor and invokes only `run_recovery_journey` with an empty payload.
The parent uses the original runtime manifest and evidence `RunHandle`,
registers sessions before starting them, and calls the already registered
identity and Station outage owners directly. It permits one terminal Journey
per run. The Runner retains work-budget, finalization and publication ownership.

The existing session and HTTP transport consume that parent's remaining work.
Cancellation closes the actual local HTTP socket even while it waits for
response headers; session creation and native-output subprocesses check the
same allowance. Identity preparation uses a separate, guarded transport adapter
for the already active Appium session, so its cleanup cannot clear the live
Journey object's session ID. Cleanup has one bounded allowance, never renews it,
and records a failed operation while continuing disposal of the remaining pair.
An interrupted HTTP request cancels the original work. The original resource
owner force-stops its Appium process tree, WDA and product processes on the
bound devices before disposal. Quarantine performs that physical abort before
waiting for worker settlement; it does not send a competing native command.
If termination fails or the worker remains active, cleanup remains failed.
The cancellation path uses at most four seconds of its one cleanup allowance
so the original broker can observe settlement. It cannot capture output or
send DELETE through an aborted native transport.

For Recovery, the original Appium startup owner qualifies the installed
Appium, XCUITest and WDA logger instances and suppresses formatting, history
retention, sinks and process output before main starts. The original session
uses an isolated copy of the installed WDA source. Its typing event has a fixed
name and asks XCTest to redact text; its native logger arguments and XCTest
debug forwarding are discarded, automatic screenshots/recordings and the MJPEG
broadcaster are disabled. The staged policy digest is compiled into the
original WDA status response. Staged-source checks alone do not establish that
this binary is running: native admission must check its actual status and the
original output producers before any recovery words are handled.

The original parent handler's `probe_native_recovery_input` exercises the
registered `messaging_recover_identity_with_native_input` command through
`recovery.nativeInput.cancelProbe`. The app supplies its authenticated scope
internally. The parent types twenty-four deliberately non-BIP39 tokens into
the native secure field, requires masked input, presses Cancel and waits for
`MOBILE_SECURE_INPUT_CANCELLED` with unchanged session and messaging runtime.
The existing export guard fences the prompt until closure. The original native
output callback inspects complete bounded raw stdout, stderr and unified output
before redaction; it returns digests without exporting the tested text.
The original archive continuation invokes this probe before preparing backup
and validates its Cancel, masking, bound producer and complete output observations.
The mandatory archive report retains those observations inside its source/run-bound
digest; an absent or failed probe cannot produce a Recovery PASS.

The isolated WDA additionally instruments imported XCTest diagnostic functions
before formatting and the original XCTestLog formatters, and disables activity
reporting and OS-log emission. A compiled sentinel checks that the instrumented
calls do not format its arguments. These checks are prerequisites, not complete
transport qualification: native admission still needs the actual compiler and
build inputs, Appium's live producers, XCTest internal/result output, temporary
files and owned stop closure. Import interposition alone does not cover direct
calls within a framework. Do not enable real-word handling solely from the
Cancel probe or its source tests.

The Recovery predicates run on full parent observations. Before writing the
canonical result, the parent projects native device, process and session
observations into source/run-bound digests; message identities, original
assertion results and capture references remain explicit. Failure and cleanup
reports use fixed categories instead of native error text. Captures remain
denied while an owned native recovery prompt is open. Capture references must
match the original workspace, Gate, evidence run, canonical path and media type.
Fixed metadata cannot carry arbitrary failure text; failure observations are
digested before they are written, not only before their reference is returned.

Archive proof additionally requires a source observation before backup and a
one-shot native destination observation after the restore transaction commits,
before engine activation and live replay. These observations retain original
and edited body hashes separately, timestamps, reply/root links and local
authority event/head identity. Host observer tests do not prove native restore.
The archive phase must qualify unlogged native input and a genuinely fresh
Alice installation through Machine Dev, keep Bob unchanged, and complete the
original Recovery checks before it can claim PASS.

Before arming that observation, read `recovery.archive.observation` with action
`scope`. The native command authenticates the current session and OS generation,
then reads the retained engine's profile, Station, origin, Actor, device,
positive activation generation and pending enrollment. Identity continuity
failure can stop the worker while retaining this engine for restore, so a
live-worker status is not a valid prerequisite. Only an absent engine returns
null and permits another read within the original deadline; foreign scope,
enrolled devices and native read failures stop the Journey. This read neither
arms nor consumes the observer. The original arm, native restore and committed
pre-activation capture each still execute once.

The engine origin is the current native route's transport origin, which can
differ from the public Station URL. The Gate reads `station.route.snapshot`,
requires the selected Station and its unique public registry entry to match
the approved Station, and compares the engine origin with that binding's
`transportOrigin`. A missing or foreign binding, wrong public origin or failed
route read stops before arming; it is not an absent engine.

The parent recomputes the original eleven pair assertions and the eight archive
assertions through the same Gate producer. Every original Journey observation
and completed restart, draft and receiver step remains required. Missing, failed
or duplicate assertions cannot be replaced by archive-only results.
The original capture owner records twelve UI stages: Settings READY; restored
edit and quote, quote target and thread; five search states; retraction; and both
visibly decrypted continuation receipts. Each stage requires native PNG and DOM
references from its declared client and original evidence run. The public report
keeps these references explicit while digesting private native observations.
The currently installed observer and parent-input seams are source-level
dependencies. Until startup/output qualification, fresh-destination admission
and the original archive tail run successfully, they are not Native archive
evidence and must not be described as a completed archive recovery.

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
