---
kind: pitfall
title: iOS native evidence must read simulator files and application logs
status: active
owns:
  - tooling/acceptance/gates/mobile/simulator_native_output.py
  - tooling/acceptance/gates/mobile/simulator_social_e2e.py
  - tooling/acceptance/provisioners/mobile_recovery_native_policy.py
  - tooling/acceptance/tests/test_mobile_recovery_native_policy.py
referenced-by: []
related:
  - docs/client/mobile/acceptance-setup.md
detected: 2026-11-28
owner: Mobile
---

# iOS native evidence must read simulator files and application logs

`simctl launch --stdout/--stderr` interprets paths inside the simulator
filesystem. A host TemporaryDirectory does not contain those output files.
Resolve the device data directory through `SIMULATOR_SHARED_RESOURCES_DIRECTORY`
and read the corresponding device path. Preserve the path spelling passed to
simctl; resolving the host `/var` symlink changes it.

Tauri's iOS Stdout target forwards to the system unified logger. Empty
stdout/stderr files therefore do not imply missing application logs. The
existing session capture also reads unified logs for the launched PID, launch
time range and application subsystem. Filtering only by PID includes WebKit and
Accessibility noise; a bounded tail can then discard worker startup and failure
records. Keep capture failures explicit, redact the bounded reads, and remove
only the capture's device directory after its evidence has been written.

Parent-owned Recovery output uses the original work or cleanup allowance for
each subprocess and checks it again after return. Its export guard runs before
capture and before evidence writes. An open native recovery prompt must refuse
capture; ordinary log redaction does not authorize recording its words.
These guards bound the capture dependency. They do not qualify Appium/WDA
logging or establish archive restore.

Disconnecting a guarded HTTP request leaves the native command uncertain.
Recovery cancels the original work and its original resource owner force-stops
the owned Appium process tree, WDA runner and product process on the bound
devices before allowing disposal. Python worker settlement alone is not native
termination. A failed physical stop keeps cleanup failed and the session
registered. Aborted sessions cannot issue another DELETE or export native
output through the dead transport.

Appium and its installed XCUITest driver can hold different logger instances.
Muting only Appium leaves the driver's history cache active. Recovery's preload
qualifies each actual instance and suppresses its logger before formatting and
retention; main cannot restore the sink. WDA's original text-event producer also
names events using input text and sets `shouldRedact:NO`. Its isolated Recovery
copy uses a fixed event name and `shouldRedact:YES`, drops native and XCTest debug
logging, and disables automatic screenshots, recordings and MJPEG output.
The original shared installation remains unchanged. Qualification must bind the
running WDA status marker to these staged bytes before real recovery input.
The original session startup checks that marker on its assigned WDA port before
launching the product and checks the staged bytes before and after the response.
Restarts repeat this check. A missing or foreign compiled marker fails startup;
this producer check alone still does not qualify actual secret input and output.

The host executable and WDA framework are not the whole producer inventory.
`UITestingUITests.m` installs the XCTest safeguards inside
`WebDriverAgentRunner.xctest`. The existing verifier derives that product from
the original project and build metadata, then compares its installed bytes and
actual process mapping as well as the host and framework. A framework marker
cannot qualify a missing, unmapped or different test bundle.

Foundation's bundle lookup can report a build-directory framework path for the
WDA class. The status producer instead resolves the loaded policy function's
image with `dladdr`. The original verifier still requires that reported image
to be the installed original framework, mapped in the actual listening process,
and byte-identical to the original build. A build-directory copy cannot qualify
even when its bytes match. The framework may be embedded inside the original
test bundle; derive its location from the original build inventory.

Appium's protocol error handler also formats a stack in a diagnostic-only
temporary before choosing the real wire error. Dropping its final log call
leaves that formatting active. The pinned AST transform removes the temporary
and its conditional while preserving `ProxyRequestError.getActualError()` and
W3C error conversion. Qualification exercises success and error handlers in
both installed protocol copies; loading a module or checking proxy calls alone
does not exercise this error branch.

The parent Cancel probe uses the registered production recovery command with
the app's own authenticated scope. Its test text is deliberately non-BIP39;
only typed cancellation, masked input and unchanged scope/runtime are accepted.
The original raw-output inspector reads complete streams up to its bound,
checks UTF-8 and both UTF-16 encodings before redaction, and retains the files
for the existing final capture owner. A leak outside an eight-megabyte tail
must still fail qualification.

Native restart exports and removes the preceding launch's output files.
The raw-input inspector must inspect every unexported launch in the current
capture generation. It must refuse an empty scope, missing launch identity or
missing current stream, while leaving those files for the original final
capture. Rereading the exported generation fails on deleted paths and cannot
qualify the restarted process. The parent regression exercises
launch → capture → launch → inspect → final capture, including a leak in each
current stream.

XCTest formats `_XCINFLog` arguments before invoking the debug delegate.
Dropping delegate forwarding therefore does not establish suppression before
formatting. The isolated policy instruments imported diagnostic functions and
XCTestLog formatters, checks a compiled description sentinel, and disables
activity reporting and OS-log emission. Imported calls and framework-internal
direct calls are different boundaries. XCTest loads its test bundle after
process startup, so an interpose section in that late-loaded library can leave
the existing diagnostic imports unchanged. The isolated runner scheme loads
the same installed WDA library through `DYLD_INSERT_LIBRARIES` at startup,
preserving inherited and XCTest-generated inserts. Xcode's
`DYLD_FRAMEWORK_PATH` can redirect even that insert to the build-directory
framework. The isolated scheme prefixes this search path with the original
installed test bundle's framework directory while retaining the inherited path.
The live image, installed file, original build and process mapping must still
agree; matching build-directory bytes do not satisfy the installed-image rule.
The synthetic calls remain
in the original test bundle because dyld excludes the interposing library's
own imports. Both C calls and the XCTestLog method must increase the suppression
count while the description-formatting count stays zero; compilation alone
does not establish that result.
The native JSON projection must box the combined qualification expression as
`BOOL`. Objective-C logical expressions otherwise box as integer `1`, which
the original strict boolean admission rejects. Keep that admission strict;
a numeric marker must not qualify native recovery input.

The Cancel probe and these source
checks must not enable the native secret callback until actual compiler/build,
live Appium, XCTest result/internal output, temporary files and stop closure
have also been qualified.

## How to detect a recurrence

Run the original selected Mobile Journey through `acceptance-run.py`. Verify
both clients' native output identity and immutable artifact references. Read
their unified logs and require actual `messaging-lifecycle` startup and stop
records from the bound process; empty files or a manifest role alone are
insufficient. Diagnose missing records before repeating a failed Journey.
The parent boundary regressions additionally check denial before a capture
command and cancellation after a deadline-capped native command:

```bash
python3 -B -m unittest tooling.acceptance.gates.mobile.recovery_parent_report_test
python3 -B -m unittest tooling.acceptance.tests.test_mobile_recovery_native_policy
```
