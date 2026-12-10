# Acceptance Process Refactor and Technique Matrix

> Status: proposed implementation contract
> Owner: Acceptance Infrastructure and business Domain owners

## 1. Problem

The current Acceptance system already has strong contracts for domains,
capabilities, features, gates, evidence, Suite Runtime, leases, and source
identity. The operational problem is that agents often choose the most
convenient observation technique at execution time: screenshots, coordinate
guesses, ad hoc scripts, or direct state inspection. This produces slow,
fragile, and sometimes non-proof evidence.

The refactor must make the correct technique a declared material property and a
gate-time validation, not an agent preference.

## 2. Process target

```text
Candidate SHA and changed paths
→ Material impact selection
→ Runtime readiness
→ Technique card selection
→ Suite/resource reuse plan
→ Real Driver execution
→ Receiver-visible readback
→ Source-bound evidence
→ Proven / Partial / Unproven / Blocked
→ Dashboard and resume projection
```

### Readiness before expensive execution

A read-only readiness stage must classify failures before launching a full Gate:

- `READY`
- `SOURCE_DRIFT`
- `BUILD_INPUT_DRIFT`
- `CREDENTIAL_MISSING`
- `RESOURCE_LOCKED`
- `DEVICE_UNAVAILABLE`
- `OS_PERMISSION_REQUIRED`
- `HARNESS_MISSING`

Readiness checks must be provided by the owning Provisioner/Driver. Generic
Acceptance Core defines the contract; it must not hardcode macOS TCC, iOS
Keychain, Android AVD, or business selectors.

## 3. Technique hierarchy

Choose the strongest real-user technique available:

1. Stable semantic identity: `data-action-id`, `data-testid`, ARIA role/name,
   AX identifier, Appium accessibility ID.
2. Real input: WebDriver click/keys, Appium tap/input, macOS AX/HID, native
   dialogs, OS file pickers.
3. Receiver-visible readback: second client UI, Station readback, event frames,
   file bytes, OS process/track state.
4. Read-only instrumentation: event listeners, SSE/WebSocket frame capture,
   DOM/AX geometry, timing.
5. Visual evidence: screenshots, pixel/geometry comparison, theme and layout
   proof.
6. Coordinate/image interaction: only when semantic access is unavailable and
   the exception is recorded with fresh observability and operability checks.

Screenshots are evidence and diagnostics. They are not the default action
authority.

## 4. Injection rules

### Allowed instrumentation injection

Read-only scripts may listen to events, capture frames, read DOM/AX state,
collect timing, and verify geometry. Example:

```js
window.__ptObservation = { events: [] };
window.__TAURI__.event.listen('computer-use:status', event => {
  window.__ptObservation.events.push(event.payload);
});
```

### Conditional Driver injection

WebDriver/CDP scripts may read state, wait for conditions, or collect geometry.
Clicks should use semantic WebDriver element operations or the equipped native
input owner rather than synthetic `element.click()`.

### Forbidden for formal proof

- direct Store/React/Zustand state mutation;
- calling private business functions to emulate an action;
- mocking `fetch`, WebSocket, Provider, or Station responses;
- inserting a value into an input without real input events;
- fabricating permission, message, receipt, file, or model evidence;
- using a screenshot coordinate click on an occluded or unfocused target.

## 5. Technique card

Each Feature/Journey/Gate must declare a technique card:

```yaml
technique:
  action:
    driver: tauri-webdriver
    method: real-click
    identity: data-action-id
  observation:
    - dom-accessibility-readback
    - station-readback
    - event-frame-capture
  evidence:
    - ax-tree
    - window-screenshot
  instrumentation:
    mode: read-only
  visual:
    geometry: dom-bounds
    screenshot: required-for-layout
  exceptions:
    coordinate-click: forbidden-unless-semantic-unavailable
```

The material gate validates that the technique card is present, the declared
driver/technique IDs exist in the registry, and the schema is well-formed. It
cannot statically prove that a Gate implementation uses the declared
technique; actual technique use is recorded at runtime and enforced by the
Runner plus `pt-acceptance-gap-detector` (see §8).

## 6. Functional technique matrix

| Function class | Preferred action | Required readback | Screenshot role |
| --- | --- | --- | --- |
| Desktop message send | Tauri WebDriver real input/click | Receiver DOM/AX + Station readback + input cleared | Final state |
| Mobile chat | Appium semantic tap/input | Receiver UI + Station readback + hash | Failure/final evidence |
| Typing | Real keyboard input; pre-input listener | Receiver typing frame/UI | Supporting only |
| Receipts | Real send and event observation | Delivery/read event and receiver state | Supporting only |
| Draft restore | Real input, restart, restore action | Draft hash/storage + Station absence | Restore dialog evidence |
| Call permissions | macOS AX/TCC/System Settings | Permission readback + media track state | Permission surface |
| Call failure card | Real close/dismiss action | Card absent and resources stopped | Before/after evidence |
| Photo picker | iOS/Android OS picker Driver | Attachment bytes/hash + receiver decode | Picker evidence |
| Recording | Real microphone/OS permission | Audio bytes/duration/playback | UI evidence |
| File save/drop | Native dialog/Xdnd/Document Driver | Exact saved bytes and path | Dialog evidence |
| Agent turn | Real Provider via Profile/Station | SSE/event chain + Turn readback | Result evidence |
| Queue/stop/retry | Real controls | Station queue/cancel/decision readback | State evidence |
| Approval race | Both clients real decisions | Idempotent Station decision result | Conflict evidence |
| Browser/CDP | Real CDP/WebDriver navigation | Network/DOM/worker receipt | Page evidence |
| Computer Use | AX/native document Driver first | Window/AX/file lineage + mirror pixels | Mirror and layout evidence |
| Layout/a11y | Bounding rect/AX frame/token checks | Geometry and computed style | PNG proof |
| Search | Real query input | Result DOM + index/Station readback | Result evidence |
| Recovery | Real kill/restart/Station stop | Process/source/storage/network recovery | Failure evidence |

## 7. Time and reuse instrumentation

The Runner should emit stage timestamps for:

```text
candidate-resolved
preflight-ready
build-start/end
deploy-start/end
install-start/end
login-start/end
first-product-action
first-receiver-assertion
gate-finished
cleanup-finished
```

The local dashboard projects these timestamps and Suite Runtime reuse metrics.
This separates build/environment time from real product verification time.

## 8. Enforcement

- `material-id-gate` checks that every Feature/Gate has a technique card.
- `acceptance-validate` checks Gate references and contract closure.
- `pt-acceptance-gap-detector` flags screenshot-only proof, mock injection,
  Store mutation, missing receiver readback, and stale source evidence.
- Pipeline audit checks Suite reuse and resource ownership.
- A runtime step records the actual technique used; mismatches fail the Gate.

## 9. Pilot workload

The new process will first be piloted by the interrupted acceptance lines:

- PR #5 Chat/Recovery/mixed/macOS;
- PR #7 Browser/Computer Use/Stop/Retry and baseline ledgers;
- Mobile Agent Directory/Turns/Queue/Media/Recovery.

These are pilot consumers of the process, not permission to mix business repair
with Infra refactoring. Business failures remain owned by
`pt-acceptance-engineering`; generic process defects remain owned by
`pt-acceptance-infra-engineering`.
