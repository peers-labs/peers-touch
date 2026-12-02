---
kind: pitfall
title: Native keyboard targeting must focus without activating
status: active
owns:
  - tooling/acceptance/gates/agent/native_agent_runner.py
  - tooling/acceptance/gates/agent/native_agent_runner_test.py
related:
  - docs/architecture/engineering/acceptance/decisions.md
detected: 2026-11-30
---

# Native key targeting activates a disclosure twice

The shared Agent native key helper clicked its target to obtain focus before
posting a key. For an expanded disclosure, that click collapsed it and Enter
expanded it again. The conversation Journey timed out waiting for keyboard
collapse even though the product's standard button activation was working.
Checkboxes and other toggle controls can suffer the same double activation.

The existing D-22 input contract owns the interaction boundary. After checking
the process-owned hit target, focus that exact WebView element without a
pointer click and verify `document.activeElement`. Send the requested native
key once. Reject disconnected, disabled or unfocusable targets before posting
the key; do not replace native key delivery with a synthetic product click.

The embedded `tauri-plugin-wdio-webdriver` 1.3.0 serializes raw DOM nodes
returned by Execute Script as `null`. Returning a node inside a geometry
object therefore does not produce a reusable WebElement, even when the
textarea already has focus. Obtain the registered reference with the
standard Find Elements command, then use that same reference as the geometry
and focus script argument. Keep geometry results limited to JSON values.

## How to detect a recurrence

The original conversation Gate retains its keyboard-collapse assertion. The
runner regression additionally requires one disclosure activation, no pointer
click, the same registered reference for geometry and focus, and no key emission
for another actor's window or an unfocusable target.

```bash
python3 -m unittest tooling.acceptance.gates.agent.native_agent_runner_test
```

Unit tests prove the targeting boundary; the original native conversation
Journey proves actual WebView focus and native key delivery.

Standard WebDriver Element Click scrolls a rendered target into view before
clicking. A shared selector must not reject that target merely because its
rectangle currently lies outside the viewport. The conversation file-tool
card exposed this error by moving the activity disclosure above the viewport.
Let the existing element-click driver own scrolling and hit qualification.
Hidden elements and mismatched text remain inadmissible. Visibility-only
probes and the explicit pointer-event path retain their viewport requirement.
Do not add a conversation-specific scroll or bypass a failed driver click.

The offscreen regression executes the actual selector script with DOM geometry
and requires one driver click. Negative cases retain hidden/text mismatch,
offscreen pointer refusal and failed-click refusal. This follows
[Selenium element interactions](https://www.selenium.dev/documentation/webdriver/elements/interactions/);
the equipped Linux native driver retains its exact-PID and hit-target checks.
