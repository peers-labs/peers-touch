"""Live native editor Journey through Station's original device tool loop."""

from __future__ import annotations

import base64
from collections import Counter
import hashlib
import io
import json
import secrets
import sys
import threading
import time
from PIL import Image

from tooling.acceptance.drivers.native import NativeKey, NativeWindowBounds
from tooling.acceptance.drivers.native.macos_documents import (
    native_window_exists, process_document_window, run_document_script,
)
from tooling.acceptance.gates.agent.native_agent_runner import (
    AgentNativeJourney, JourneyError, OpenAIProviderFixture, RemoteProviderBridge, require, wait_until,
)
from tooling.acceptance.gates.agent.workspace_read_journey import _send_and_read
from tooling.acceptance.gates.agent.workspace_artifact_journey import _open_native_file, _screen

COMPOSER = "[data-pt-agent-composer-input]"
SEND = "[data-pt-agent-composer-send]"
CONTROL = '[data-entity="computer-use"]'
EXPAND = '[data-action-id="computer.expand"]'
MENU = '.ptc-computer-menu'
MIRROR = '.ptc-computer-mirror'
MIRROR_IMAGE = '.ptc-computer-mirror__image'


def _status(runner: AgentNativeJourney) -> dict:
    return runner.invoke_readback_command("agent_computer_use_status", {})


def _record_native_permissions(runner: AgentNativeJourney) -> dict:
    status = _status(runner)
    identity = runner.tauri_driver.launcher.metadata.application_identity
    runner.journey_evidence["computerPermissions"] = {
        "application": identity, "available": status.get("available"),
        "reason": status.get("reason"), "macPermissions": status.get("macPermissions"),
    }
    if runner.runtime_binding.native_adapter.platform == "macos":
        require(isinstance(identity, dict)
                and identity.get("processId") == runner.tauri_driver.process_id
                and identity.get("responsibleProcessId") == runner.tauri_driver.process_id,
                "Native permission responsibility does not belong to the original application")
    return status


def _request_original_mac_permissions(runner: AgentNativeJourney, status: dict) -> dict:
    """Use the existing authenticated UI and wait for actual own-app OS grants."""
    if runner.runtime_binding.native_adapter.platform != "macos":
        return status
    permissions = status.get("macPermissions")
    require(isinstance(permissions, dict)
            and all(type(permissions.get(key)) is bool for key in (
                "accessibility", "screenRecording",
            )), "The original application has no qualified macOS permission readback")
    if all(permissions[key] for key in ("accessibility", "screenRecording")):
        return status
    adapter = runner.runtime_binding.native_adapter
    adapter.require_exclusive_input("request the original application's macOS permissions")
    require(not status.get("sessions"),
            "Initial macOS permission setup cannot replace an existing native task")
    evidence = runner.journey_evidence["computerPermissions"]
    identity = dict(evidence["application"])
    requests = evidence["requests"] = []
    authorize = '[data-action-id="computer.authorize"]'
    rows = '.ptc-computer-permissions__rows'

    def show_permissions():
        if not runner.visible_element_state(rows):
            runner.click_visible('[data-action-id="computer.permissions"]',
                                 "open the original application permission status")
        runner.wait_visible_element(rows, "original application permission status")

    for permission in ("accessibility", "screenRecording"):
        if status["macPermissions"][permission]:
            continue
        show_permissions()
        request = {"permission": permission, "observations": []}
        requests.append(request)
        runner.screenshots[f"computer-permission-{permission}-before"] = (
            runner.driver.get_screenshot_as_png()
        )
        # Request each missing OS grant once. The external OS response must
        # arrive inside this bound; denial cannot replay a possibly issued action.
        runner.click_visible(authorize, f"request the original {permission} OS grant")
        request["actionIssued"] = True

        def granted():
            observed_identity = runner.tauri_driver.launcher.metadata.application_identity
            require(observed_identity == identity,
                    "Original application identity changed during macOS permission setup")
            current = _status(runner)
            require(not current.get("sessions"),
                    "A native task appeared during initial macOS permission setup")
            observed = current.get("macPermissions")
            require(isinstance(observed, dict)
                    and all(type(observed.get(key)) is bool for key in (
                        "accessibility", "screenRecording",
                    )), "Original macOS permission response became unavailable")
            observation = {"available": current.get("available"),
                           "reason": current.get("reason"), "macPermissions": dict(observed)}
            if not request["observations"] or request["observations"][-1] != observation:
                request["observations"].append(observation)
            return current if observed[permission] else None

        status = wait_until(granted, f"the original application's {permission} OS grant",
                            timeout=180, interval=0.75)
        request["granted"] = True
    require(status.get("available"),
            "The original native worker remains unavailable after macOS grants")
    show_permissions()
    wait_until(lambda: not runner.visible_element_state(authorize),
               "the original permission surface acknowledges both OS grants")
    evidence["afterGrant"] = {
        "application": dict(runner.tauri_driver.launcher.metadata.application_identity),
        "available": status.get("available"), "reason": status.get("reason"),
        "macPermissions": dict(status["macPermissions"]),
        "surface": runner.wait_visible_element(rows, "granted original permission surface"),
    }
    runner.screenshots["computer-permissions-granted"] = runner.driver.get_screenshot_as_png()
    return status


def _control_window(runner: AgentNativeJourney, main: str, *, active: bool = False) -> str | None:
    if runner.runtime_binding.native_adapter.platform != "macos":
        runner.driver.switch_to.window(main)
        return main if runner.visible_element_state(CONTROL) else None
    for handle in runner.driver.window_handles:
        if handle == main:
            continue
        runner.driver.switch_to.window(handle)
        if runner.visible_element_state('.ptc-computer-control') and (
            not active or runner.visible_element_state(EXPAND)
        ):
            return handle
    runner.driver.switch_to.window(main)
    return None


def _expand_control(runner: AgentNativeJourney) -> None:
    if runner.runtime_binding.native_adapter.platform != "macos":
        return
    if not runner.visible_element_state(MENU):
        runner.click_visible(EXPAND, "open the target window Computer Use menu")
        runner.wait_visible_element(MENU, "target-attached Computer Use menu")

def _wrapper_destroyed(runner: AgentNativeJourney, facts: dict) -> bool:
    require(bool(facts.get("wrapperHandle")) and bool(facts.get("wrapperWindowId")),
            "Native wrapper lifetime identity is missing")
    handles = list(runner.driver.window_handles)
    native_exists = native_window_exists(runner.tauri_driver.process_id, facts["wrapperWindowId"])
    observation = {
        "wrapperHandle": facts["wrapperHandle"], "wrapperWindowId": facts["wrapperWindowId"],
        "processId": runner.tauri_driver.process_id, "windowHandles": handles,
        "webdriverHandlePresent": facts["wrapperHandle"] in handles, "nativeWindowExists": native_exists,
    }
    facts.setdefault("wrapperLifetime", []).append(observation)
    return not observation["webdriverHandlePresent"] and not native_exists


def _wrapper_anchor(target: dict) -> dict:
    visible = target["screen"]["visibleFrame"]
    above = target["y"] - 36 >= visible["y"]
    x = target["x"] + (0 if above else 80)
    y = target["y"] - 36 if above else target["y"] + 4
    if not above and target["width"] < 144:
        y = visible["y"]
    return {
        "x": min(max(x, visible["x"]), visible["x"] + visible["width"] - 244),
        "y": min(max(y, visible["y"]), visible["y"] + visible["height"] - 36),
    }

def _wrapper_follows(runner: AgentNativeJourney, facts: dict, previous: dict) -> bool:
    target = process_document_window(facts["editorPid"], window_id=facts["editorWindowId"])
    if target is None or all(target[key] == previous[key] for key in ("x", "y")):
        return False
    anchor = _wrapper_anchor(target)
    rect = runner.driver.get_window_rect()
    return abs(rect["x"] - anchor["x"]) <= 2 and abs(rect["y"] - anchor["y"]) <= 2


def _wrapper_restored(runner: AgentNativeJourney, facts: dict, baseline: dict) -> bool:
    """Complete the issued restoration without sending another native action."""
    target = process_document_window(facts["editorPid"], window_id=facts["editorWindowId"])
    if target is None or any(abs(target[key] - baseline[key]) > 2
                             for key in ("x", "y", "width", "height")):
        return False
    rect = runner.driver.get_window_rect()
    anchor = _wrapper_anchor(target)
    if (runner.visible_element_state(MENU)
            or rect["width"] > 64 or rect["height"] > 36
            or any(abs(rect[key] - anchor[key]) > 2 for key in ("x", "y"))):
        return False
    # Closing the explicitly focused controller can hand focus to the main
    # WebView after its geometry has settled. Complete that issued transition
    # before the mirror freezes its independent, unchanged AX baseline.
    process_id = runner.tauri_driver.process_id
    focus = runner.runtime_binding.native_adapter.focused_control(process_id)
    facts.setdefault("targetRestorationFocus", []).append({
        key: value for key, value in focus.to_dict().items() if key in (
            "actualFrontmostPid", "frontmost", "focusedWindow",
            "controlWindowMatchesFocused", "platformRole", "error",
        )
    })
    require(not focus.error and focus.actual_frontmost_pid > 0,
            "Native target restoration focus readback is unavailable")
    return (focus.actual_frontmost_pid != process_id
            or focus.frontmost and focus.focused_window
            and focus.control_window_matches_focused and bool(focus.platform_role))


def _native_session_retired(runner: AgentNativeJourney, facts: dict) -> bool:
    target = facts["nativeSession"]
    updates = runner.driver.execute_script("return window.__ptComputerLifetime?.updates || [];")
    scope = ("sessionRef", "conversationId", "turnId", "attemptId")
    local = [row["local"] for row in updates if isinstance(row.get("local"), dict)
             and all(row["local"].get(key) == target[key] for key in scope)]
    sessions = _status(runner)["sessions"]
    matching = [row for row in sessions if row.get("turnId") == target["turnId"]]
    confirmed = bool(local and local[-1]["state"] == "stopped" and not local[-1].get("error"))
    facts.setdefault("nativeSessionLifetime", []).append({
        "target": target, "matchingSessions": matching, "updates": local, "confirmed": confirmed,
    })
    return not matching and confirmed

def _wrapper_geometry(runner: AgentNativeJourney, facts: dict, *, expanded: bool) -> None:
    """Read actual native frames and pixels; renderer state cannot prove attachment."""
    if runner.runtime_binding.native_adapter.platform != "macos":
        return
    target = process_document_window(facts["editorPid"], window_id=facts["editorWindowId"])
    require(target is not None, "The exact editor window disappeared")
    rect = runner.driver.get_window_rect()
    viewport = runner.driver.execute_script("""
const box = selector => {
  const element = document.querySelector(selector);
  if (!element?.getClientRects().length) return null;
  const {x, y, width, height} = element.getBoundingClientRect();
  return {x, y, width, height};
};
return {width: innerWidth, height: innerHeight, button: box(arguments[0]), menu: box(arguments[1])};
""", EXPAND, MENU)
    require(viewport["width"] <= (244 if expanded else 64)
            and viewport["height"] <= (340 if expanded else 36),
            "The native wrapper retained a standalone card-sized input area")
    # Tauri's screen-space rect and CGWindow readback must agree at the target,
    # including the title-bar fallback when the editor reaches the screen top.
    anchor = _wrapper_anchor(target)
    require(abs(rect["x"] - anchor["x"]) <= 2 and (expanded or abs(rect["y"] - anchor["y"]) <= 2),
            f"Computer Use is detached from its target: target={target}, control={rect}")
    visible = target["screen"]["visibleFrame"]
    require(rect["x"] >= visible["x"] - 2 and rect["y"] >= visible["y"] - 2
            and rect["x"] + rect["width"] <= visible["x"] + visible["width"] + 2
            and rect["y"] + rect["height"] <= visible["y"] + visible["height"] + 2,
            "Native wrapper extends outside its selected screen")
    frames = facts.setdefault("wrapperFrames", [])
    baseline = next((row for row in reversed(frames) if not row["expanded"]
                     and all(row["target"][key] == target[key] for key in (
                         "processId", "windowId", "x", "y", "width", "height",
                     ))), None)
    require(viewport["button"] is not None, "Native wrapper trigger is missing")
    button = {**viewport["button"], "x": rect["x"] + viewport["button"]["x"],
              "y": rect["y"] + viewport["button"]["y"]}
    frame = {
        "target": target, "control": rect, "viewport": viewport, "expanded": expanded,
        "button": button,
    }
    with Image.open(io.BytesIO(runner.driver.get_screenshot_as_png())) as pixels:
        require(pixels.mode == "RGBA", "Native wrapper transparency is not observable")
        frame["cornerAlpha"] = [pixels.getpixel(point)[3] for point in (
            (0, 0), (pixels.width - 1, 0), (0, pixels.height - 1),
            (pixels.width - 1, pixels.height - 1),
        )]
        require(max(frame["cornerAlpha"]) < 32, "Native wrapper retains an opaque rectangular backdrop")
    frames.append(frame)
    if expanded:
        menu = viewport["menu"]
        require(menu is not None, "Native wrapper menu is missing")
        require(baseline is not None and all(abs(button[key] - baseline["button"][key]) <= 2
                for key in ("x", "y", "width", "height")), "Native menu moved its button anchor")
        require(menu["y"] + menu["height"] <= viewport["button"]["y"] + 2
                or menu["y"] >= viewport["button"]["y"] + viewport["button"]["height"] - 2,
                "Expanded native menu covers its trigger")
        require(menu["y"] >= -2 and menu["y"] + menu["height"] <= viewport["height"] + 2,
                "Native wrapper clips its menu")


def _exercise_target_geometry(runner: AgentNativeJourney, facts: dict) -> None:
    """Move only the isolated editor document, then restore its original frame."""
    adapter = runner.runtime_binding.native_adapter
    if adapter.platform != "macos":
        return
    baseline = process_document_window(facts["editorPid"], window_id=facts["editorWindowId"])
    require(baseline is not None, "The isolated editor has no native frame")
    controls = adapter.window_ids(process_id=runner.tauri_driver.process_id, title="Computer Use")
    require(len(controls) == 1, "The target wrapper has no unique native window")
    control_id = controls[0]

    def change(**values):
        try:
            adapter.change_document_window(facts["editorPid"], facts["editorTitle"], **values)
        except Exception as error:
            # This callback runs inside an observation waiter. An ambiguous
            # native mutation must escape that waiter rather than be replayed.
            raise JourneyError(f"Native target geometry change failed: {error}") from error

    primary_failure = None
    try:
        x, y = baseline["x"] + 28, baseline["y"] + 32
        change(position=(x, y), size=(baseline["width"] + 40, baseline["height"] + 24))
        wait_until(lambda: _wrapper_follows(runner, facts, baseline),
                   "wrapper follows the moved and resized target", timeout=3)
        _wrapper_geometry(runner, facts, expanded=False)
        runner.screenshots["computer-target-moved"] = runner.driver.get_screenshot_as_png()
        _screen(runner, "computer-target-moved-screen")
        change(minimized=True)
        wait_until(lambda: control_id not in adapter.window_ids(
            process_id=runner.tauri_driver.process_id, title="Computer Use"),
            "minimizing the target hides its native wrapper", timeout=3)
        facts["targetMinimizedHidesWrapper"] = True
        require(native_window_exists(runner.tauri_driver.process_id, control_id),
                "Minimizing prematurely destroyed the task wrapper")
        change(minimized=False)
        wait_until(lambda: control_id in adapter.window_ids(
            process_id=runner.tauri_driver.process_id, title="Computer Use"),
            "restoring the target restores the same wrapper", timeout=3)
        visible = baseline["screen"]["visibleFrame"]
        bottom_y = visible["y"] + visible["height"] - 160
        moved = process_document_window(facts["editorPid"], window_id=facts["editorWindowId"])
        require(moved is not None, "Restored target native frame is unavailable")
        change(position=(baseline["x"], bottom_y))
        wait_until(lambda: _wrapper_follows(runner, facts, moved),
                   "wrapper follows the target at the screen bottom", timeout=3)
        _wrapper_geometry(runner, facts, expanded=False)
        _expand_control(runner)
        _wrapper_geometry(runner, facts, expanded=True)
        rect = runner.driver.get_window_rect()
        require(rect["y"] + rect["height"] <= visible["y"] + visible["height"],
                "Expanded wrapper extends below the screen")
        trigger = runner.driver.find_element("css selector", EXPAND)
        menu = runner.driver.find_element("css selector", MENU)
        require(runner.driver.execute_script(
            "return arguments[1].getBoundingClientRect().bottom <= arguments[0].getBoundingClientRect().top;",
            trigger, menu,
        ), "The expanded menu covers its own trigger")
        _screen(runner, "computer-target-bottom-menu-screen")
        runner.click_visible(EXPAND, "collapse bottom-edge menu")
        wait_until(lambda: not runner.visible_element_state(MENU),
                   "bottom-edge menu closes", timeout=3)
        _wrapper_geometry(runner, facts, expanded=False)
    except JourneyError as error:
        primary_failure = error
        raise
    finally:
        try:
            change(minimized=False, position=(baseline["x"], baseline["y"]),
                   size=(baseline["width"], baseline["height"]))
            wait_until(lambda: _wrapper_restored(runner, facts, baseline),
                       "original target frame and collapsed wrapper restore", timeout=3)
            _wrapper_geometry(runner, facts, expanded=False)
            facts["targetGeometryRestored"] = True
        except JourneyError as restoration_failure:
            if primary_failure is not None:
                raise JourneyError(
                    f"{primary_failure}; native target restoration failed: {restoration_failure}"
                ) from primary_failure
            raise


def _native_session(runner: AgentNativeJourney, operation: dict) -> dict:
    sessions = [session for session in _status(runner).get("sessions", [])
                if session.get("turnId") == operation.get("turnId")
                and session.get("conversationId") == operation.get("conversationId")]
    require(len(sessions) == 1, "The original native Turn does not have exactly one session")
    return sessions[0]


def _hold_paused(runner: AgentNativeJourney, main: str, operation: dict, facts: dict) -> None:
    paused = _native_session(runner, operation)
    require(paused.get("state") == "paused" and paused.get("lastAdmittedToolCallId"),
            "Pause has no original admitted native call")

    def pending_call():
        control = runner.driver.current_window_handle
        try:
            # Only the main renderer installs the original readback harness.
            # WebDriver selection does not activate either native window.
            runner.driver.switch_to.window(main)
            readback = runner.harness("getFoundationTurnEvidence", {
                "conversationId": operation["conversationId"], "turnId": operation["turnId"],
            })
        finally:
            runner.driver.switch_to.window(control)
        calls = readback["diagnostics"]["replay"]["toolCalls"]
        return next((call for call in calls
                     if call.get("toolName", "").startswith("computer_")
                     and call.get("toolCallId") != paused["lastAdmittedToolCallId"]
                     and call.get("status") in {3, 5, 6}), None)

    pending = wait_until(pending_call, "next original native call waits at pause", timeout=30)
    observations = []
    started = time.monotonic()
    while time.monotonic() - started < 1:
        current = _native_session(runner, operation)
        require(all(current.get(key) == paused.get(key) for key in (
            "sessionRef", "conversationId", "turnId", "attemptId", "lastAdmittedToolCallId", "state",
        )), "Native input crossed the acknowledged pause barrier")
        call = pending_call()
        require(call and call["toolCallId"] == pending["toolCallId"],
                "The pending original call settled while native input was paused")
        observations.append({"native": current, "pending": call})
        time.sleep(0.1)
    facts["pauseBarrier"] = {"seconds": time.monotonic() - started, "observations": observations}


def _post_control_key(runner: AgentNativeJourney, key: NativeKey) -> dict:
    """Wait for native delivery and default focus traversal before another key."""
    observation = "__ptControlKey_" + secrets.token_hex(8)
    code = {NativeKey.TAB: "Tab", NativeKey.ENTER: "Enter"}[key]
    try:
        runner.driver.execute_script("""
const [name, code] = arguments;
const state = window[name] = {down: null, up: null, settled: false};
const action = () => document.activeElement?.closest('[data-action-id]')?.dataset.actionId || '';
state.listen = event => {
  if (!event.isTrusted || event.code !== code || event.repeat) return;
  const record = {code: event.code, trusted: event.isTrusted, action: action()};
  if (event.type === 'keydown' && !state.down) state.down = record;
  if (event.type === 'keyup' && state.down && !state.up) {
    state.up = record;
    requestAnimationFrame(() => {
      state.action = action();
      state.settled = true;
    });
  }
};
window.addEventListener('keydown', state.listen, true);
window.addEventListener('keyup', state.listen, true);
""", observation, code)
        runner.runtime_binding.native_adapter.post_key(key)
        return wait_until(lambda: runner.driver.execute_script("""
const state = window[arguments[0]];
return state?.settled ? {down: state.down, up: state.up, action: state.action} : null;
""", observation), f"native {code} key-up and control focus settlement", timeout=3)
    finally:
        runner.driver.execute_script("""
const name = arguments[0], state = window[name];
if (state) {
  window.removeEventListener('keydown', state.listen, true);
  window.removeEventListener('keyup', state.listen, true);
  delete window[name];
}
""", observation)


def _resume_by_keyboard(runner: AgentNativeJourney, facts: dict) -> None:
    adapter = runner.runtime_binding.native_adapter
    focus = adapter.focused_control(runner.tauri_driver.process_id)
    require(not focus.error and focus.frontmost and focus.focused_window,
            "Explicit reopen did not focus the native control")
    facts["explicitFocus"] = focus.to_dict()
    adapter.require_exclusive_input("resume the native control with keyboard")
    for _ in range(8):
        action = runner.driver.execute_script(
            "return document.activeElement?.closest('[data-action-id]')?.dataset.actionId || '';",
        )
        if action == "computer.resume":
            delivered = _post_control_key(runner, NativeKey.ENTER)
            facts.setdefault("keyboardEvents", []).append(delivered)
            require(delivered["down"]["action"] == "computer.resume",
                    "Native Enter did not reach Resume")
            runner.wait_visible_element(
                f'{CONTROL}[data-state="ready"], {CONTROL}[data-state="running"]',
                "native keyboard resumes the original task",
            )
            facts["keyboardResume"] = True
            return
        facts.setdefault("keyboardEvents", []).append(_post_control_key(runner, NativeKey.TAB))
    require(False, "Native keyboard navigation did not reach Resume")


def _editor_focus_before_control(runner: AgentNativeJourney, main: str, facts: dict) -> None:
    if facts.get("editorBaseline"):
        return
    recorder = runner.minimum_provider_fixture
    gate = recorder.server.response_gate
    require(gate is not None and not gate.is_set(), "The initial live request has no focus barrier")
    request = wait_until(lambda: next((
        row for row in recorder.snapshot()
        if row.get("liveUpstream") and row.get("stream") and not row.get("followUpRequest")
        and not row.get("hasToolResult")
        and row.get("lastUserContentSha256") == facts["requestPromptSha256"]
    ), None), "original live request waits before native control", timeout=20)
    require(not _status(runner).get("sessions") and not _control_window(runner, main),
            "The native control appeared before the editor focus baseline")
    # This is the operator returning to their document while the model prepares.
    # It happens once before automatic presentation, never as focus restoration.
    adapter = runner.runtime_binding.native_adapter
    adapter.activate_process(facts["editorPid"])

    def observe_editor_focus():
        focus = adapter.focused_control(facts["editorPid"])
        sessions = _status(runner).get("sessions")
        control = _control_window(runner, main)
        facts.setdefault("editorFocusPreparation", []).append({
            "focus": focus.to_dict(), "sessions": sessions, "controlWindow": control,
        })
        require(not focus.error, f"The real editor focus observation failed: {focus.error}")
        require(not sessions and not control,
                "The native control appeared before the editor focus baseline")
        return focus if focus.frontmost and focus.focused_window else None

    # AppKit application activation and document focus settle separately.
    focus = wait_until(observe_editor_focus,
                       "real editor focus before automatic control presentation", timeout=3)
    if adapter.platform == "macos":
        window = process_document_window(facts["editorPid"], window_id=facts["editorWindowId"])
        require(window is not None and window["processId"] == facts["editorPid"],
                "The real editor has no readable native window bounds")
        bounds = NativeWindowBounds(
            window["x"], window["y"], window["width"], window["height"],
        )
        facts["editorWindowBaseline"] = window
    else:
        origin = adapter.content_origin(facts["editorPid"])
        require(origin is not None, "The real editor has no native content origin")
        windows = adapter.window_stack_at_point(origin)
        editor_window = next((window for window in windows.windows
                              if window.owner_pid == facts["editorPid"]), None)
        require(not windows.error and editor_window is not None,
                "The real editor has no readable native window bounds")
        bounds = editor_window.bounds
    point = (bounds.left + bounds.width / 2, bounds.top + bounds.height / 2)
    stack = adapter.window_stack_at_point(point)
    require(not stack.error and stack.point_owned_by(facts["editorPid"]),
            "The focused native editor is covered at its input point")
    facts["editorPointerBaseline"] = {"point": list(point), "stack": stack.to_dict()}
    facts["editorBaseline"] = focus.to_dict()
    facts["initialRequest"] = {
        key: request[key] for key in ("model", "lastUserContentSha256", "requestBodySha256")
    }
    gate.set()


def _observe_running_monitor(runner: AgentNativeJourney, facts: dict, operation: dict) -> None:
    """Read the real status item while the same original ToolCall is active."""
    adapter = runner.runtime_binding.native_adapter
    if adapter.platform != "macos" or facts.get("runningMenuMonitor"):
        return
    sessions = _status(runner).get("sessions") or []
    before = next((row for row in sessions if row.get("turnId") == operation.get("turnId")
                   and row.get("conversationId") == operation.get("conversationId")
                   and row.get("state") in {"running", "pausing"}
                   and row.get("appName") and row.get("lastAdmittedToolCallId")), None)
    if before is None:
        return
    try:
        monitor = adapter.status_item_snapshot(runner.tauri_driver.process_id, expected_help="电脑操作")
    except Exception as error:
        # The native projection queues on AppKit. Retain the observation and
        # await another active call instead of substituting renderer state.
        facts.setdefault("runningMonitorObservations", []).append({"error": str(error)})
        return
    after = next((row for row in (_status(runner).get("sessions") or [])
                  if row.get("sessionRef") == before.get("sessionRef")), None)
    stable = after is not None and all(after.get(key) == before.get(key) for key in (
        "sessionRef", "conversationId", "turnId", "attemptId", "state",
        "lastAdmittedToolCallId", "toolName",
    ))
    expected = {
        "computer_observe": "观察窗口", "computer_click": "点击",
        "computer_type_text": "输入文字", "computer_press_key": "按键",
        "computer_hotkey": "快捷键", "computer_scroll": "滚动", "computer_drag": "拖动",
    }.get(before.get("toolName"), before.get("toolName"))
    observed = {"before": before, "after": after, "native": monitor.to_dict(), "stable": stable}
    facts.setdefault("runningMonitorObservations", []).append(observed)
    if stable and expected and monitor.title == expected and all(value > 0 for value in monitor.size):
        facts["runningMenuMonitor"] = observed


def _control_cycle(runner: AgentNativeJourney, main: str, facts: dict, snapshot: dict) -> None:
    """Real control buttons; supporting reads do not manufacture tool actions."""
    _observe_running_monitor(runner, facts, snapshot.get("operation") or {})
    if facts.get("finished"):
        return
    control = _control_window(runner, main)
    if not control:
        return
    try:
        operation = snapshot.get("operation") or {}
        session = _native_session(runner, operation)
        if not session.get("lastAdmittedToolCallId"):
            return
        focus = runner.runtime_binding.native_adapter.focused_control(facts["editorPid"])
        # Preserve the actual observation even when the unchanged focus oracle
        # rejects it. An AX read error must remain distinguishable from activation.
        facts["automaticFocus"] = focus.to_dict()
        facts["nativeSession"] = session
        require(not focus.error and focus.frontmost and focus.focused_window,
                "Automatic native control presentation stole editor focus")
        if runner.runtime_binding.native_adapter.platform != "macos":
            runner.click_visible('[data-action-id="computer.pause"]', "pause original task native actions")
            runner.wait_visible_element(f'{CONTROL}[data-state="paused"]', "native pause acknowledged")
            facts["pause"] = _status(runner)
            _hold_paused(runner, main, operation, facts)
            listening = runner.driver.execute_async_script("""
const done = arguments[arguments.length - 1];
const listen = window.__TAURI__?.event?.listen;
if (!listen) { done(false); return; }
const observation = {updates: [], unlisten: null};
window.__ptComputerLifetime = observation;
listen('computer-use:status', event => observation.updates.push(event.payload)).then(
  unlisten => { observation.unlisten = unlisten; done(true); }, () => done(false));
""")
            require(listening is True, "Native retirement observer is unavailable")
            facts["lifetimeObserver"] = True
            runner.click_visible('[data-action-id="computer.resume"]', "resume same task native actions")
            runner.wait_visible_element(f'{CONTROL}[data-state="ready"], {CONTROL}[data-state="running"]',
                                        "native actions resumed")
            resumed = _native_session(runner, operation)
            require(all(resumed[key] == session[key] for key in (
                "sessionRef", "conversationId", "turnId", "attemptId",
            )), "Task Resume changed the native session")
            facts["finished"] = True
            return
        facts["wrapperHandle"] = control
        if runner.runtime_binding.native_adapter.platform == "macos":
            ids = runner.runtime_binding.native_adapter.window_ids(
                process_id=runner.tauri_driver.process_id, title="Computer Use",
            )
            require(len(ids) == 1, "The task wrapper native identity is ambiguous")
            facts["wrapperWindowId"] = ids[0]
        _wrapper_geometry(runner, facts, expanded=False)
        runner.screenshots["computer-target-button"] = runner.driver.get_screenshot_as_png()
        _screen(runner, "computer-target-button-screen")
        _expand_control(runner)
        _wrapper_geometry(runner, facts, expanded=True)
        _screen(runner, "computer-target-menu-screen")
        runner.click_visible('[data-action-id="computer.pause"]', "pause native actions")
        runner.wait_visible_element(f'{CONTROL}[data-state="paused"]', "native pause acknowledged")
        facts["pause"] = _status(runner)
        _hold_paused(runner, main, operation, facts)
        runner.screenshots["computer-paused"] = runner.driver.get_screenshot_as_png()
        runner.click_visible(EXPAND, "collapse the target menu")
        wait_until(lambda: not runner.visible_element_state(MENU), "target menu is collapsed", timeout=3)
        _exercise_target_geometry(runner, facts)
        _mirror_cycle(runner, main, facts, operation)
        _return_with_draft(runner, main, operation)
        runner.click_visible('[data-action-id="computer.open"]', "reopen the original attached control")
        wait_until(lambda: _control_window(runner, main), "same target control reopened", timeout=15)
        _expand_control(runner)
        runner.click_visible('[data-action-id="computer.hide"]', "hide paused control")
        runner.driver.switch_to.window(main)
        runner.click_visible('[data-action-id="computer.open"]', "reopen original control")
        wait_until(lambda: _control_window(runner, main), "original control reopened", timeout=15)
        runner.wait_visible_element(f'{CONTROL}[data-state="paused"]', "same paused task reopened")
        _wrapper_geometry(runner, facts, expanded=False)
        _expand_control(runner)
        _resume_by_keyboard(runner, facts)
        facts["finished"] = True
        runner.screenshots["computer-resumed"] = runner.driver.get_screenshot_as_png()
    finally:
        runner.driver.switch_to.window(main)


def _mirror_window(runner: AgentNativeJourney) -> str | None:
    for handle in runner.driver.window_handles:
        runner.driver.switch_to.window(handle)
        if runner.visible_element_state(MIRROR):
            return handle
    return None


def _mirror_pixels(runner: AgentNativeJourney, facts: dict, name: str) -> dict | None:
    frame = runner.invoke_readback_command("agent_computer_use_frame", {})
    require(frame.get("sessionRef") == facts["nativeSession"]["sessionRef"],
            "Mirror cache belongs to a different original native task")
    rendered = runner.driver.execute_script("""
const image = document.querySelector(arguments[0]);
return image && image.complete && image.naturalWidth > 0
  ? {url: image.src, width: image.naturalWidth, height: image.naturalHeight} : null;
""", MIRROR_IMAGE)
    if frame.get("status") != "live" or not rendered or rendered["url"] != frame.get("url"):
        facts.setdefault("mirrorPending", []).append({key: frame.get(key)
            for key in ("sequence", "targetRevision", "status", "reason")})
        return None
    png = base64.b64decode(frame["url"].split(",", 1)[1], validate=True)
    with Image.open(io.BytesIO(png)) as image:
        require(0 < image.width <= 960 and 0 < image.height <= 960
                and len(image.convert("RGB").getcolors(image.width * image.height) or []) > 10,
                "The native mirror does not contain real window pixels")
    facts.setdefault("mirrorFrames", []).append({
        "name": name, "sequence": frame["sequence"], "targetRevision": frame["targetRevision"],
        "sha256": hashlib.sha256(png).hexdigest(), "size": len(png),
    })
    runner.screenshots[f"computer-mirror-source-{name}"] = png
    runner.screenshots[f"computer-mirror-{name}"] = runner.driver.get_screenshot_as_png()
    return frame


def _open_native_mirror(runner: AgentNativeJourney, facts: dict) -> tuple[str, dict]:
    """Preserve the immediate operator's actual AX objects while opening the mirror."""
    adapter = runner.runtime_binding.native_adapter
    focus = facts["mirrorFocus"] = {}

    def record_error(phase, error):
        diagnostic = getattr(error, "diagnostic", None)
        focus[phase] = {
            "error": f"{type(error).__name__}: {error}",
            "diagnostic": diagnostic.to_dict() if diagnostic is not None else None,
        }

    # The wrapper's preceding explicit controls may have focused the controller.
    # Use the original bounded AX scope, whose reads reject changed retained
    # window/control objects. Core's distinct-target semantic launch rule is
    # unrelated to this exclusive-input product action and remains unchanged.
    try:
        observation = adapter.observe_operator(deadline_monotonic=time.monotonic() + 30)
    except Exception as error:
        record_error("beforeMenu", error)
        raise
    with observation:
        baseline = focus["beforeMenu"] = dict(observation.baseline)

        def sample(phase):
            try:
                current = adapter.snapshot_operator_state()
            except Exception as error:
                record_error(phase, error)
                raise
            focus[phase] = dict(current)
            require(all(current.get(key) == baseline[key] for key in (
                "frontmostPid", "keyboardFocusSha256",
            )), f"Opening the native mirror changed immediate operator focus at {phase}")

        adapter.require_exclusive_input("open the existing native task mirror from the menu bar")
        adapter.press_status_item_menu(runner.tauri_driver.process_id,
            expected_help="电脑操作", menu_item_title="查看镜像")
        sample("afterMenu")
        mirror = wait_until(lambda: _mirror_window(runner),
                           "native menu opens the existing task mirror", timeout=10)
        facts["mirrorHandle"] = mirror
        ids = adapter.window_ids(process_id=runner.tauri_driver.process_id, title="Computer Use Mirror")
        require(len(ids) == 1, "Mirror native identity is ambiguous")
        facts["mirrorWindowId"] = ids[0]
        first = wait_until(lambda: _mirror_pixels(runner, facts, "opened"),
                           "the exact native target renders in its mirror", timeout=12)
        rect = runner.driver.get_window_rect()
        viewport = runner.driver.execute_script("return {width: innerWidth, height: innerHeight};")
        facts["mirrorGeometry"] = {"rect": rect, "viewport": viewport}
        require(viewport == {"width": 460, "height": 420},
                f"The native mirror changed its fixed content viewport: {viewport}")
        sample("afterPixels")
        _screen(runner, "computer-three-surfaces-screen")
        sample("afterScreen")
    return mirror, first


def _mirror_cycle(runner: AgentNativeJourney, main: str, facts: dict, operation: dict) -> None:
    """Use the actual status item and mirror; both borrow the paused task."""
    adapter = runner.runtime_binding.native_adapter
    original = _native_session(runner, operation)
    monitor = adapter.status_item_snapshot(runner.tauri_driver.process_id, expected_help="电脑操作")
    facts["menuMonitor"] = monitor.to_dict()
    require(monitor.title == "暂无工具运行" and monitor.size[0] > 0 and monitor.size[1] > 0,
            "The native menu bar retained a running tool after acknowledged pause")
    mirror, first = _open_native_mirror(runner, facts)
    baseline = process_document_window(facts["editorPid"], window_id=facts["editorWindowId"])
    require(baseline is not None, "The mirror has no exact native target")
    try:
        adapter.change_document_window(facts["editorPid"], facts["editorTitle"], minimized=True)
        wait_until(lambda: not runner.visible_element_state(MIRROR_IMAGE),
                   "minimizing the original target clears mirror pixels", timeout=5)
        hidden = runner.invoke_readback_command("agent_computer_use_frame", {})
        require(hidden.get("status") != "live" and not hidden.get("url"),
                "Hidden-target pixels remained in the mirror cache")
        facts["mirrorHiddenTarget"] = hidden
    finally:
        adapter.change_document_window(facts["editorPid"], facts["editorTitle"], minimized=False)
    restored = wait_until(lambda: _mirror_pixels(runner, facts, "restored"),
                          "restoring the original target resumes the mirror", timeout=12)
    require(restored["sequence"] > first["sequence"], "Mirror restoration reused an obsolete frame")
    runner.click_visible('[data-action-id="computer.hide"]', "hide the mirror without cancelling the task")
    runner.driver.switch_to.window(main)
    current = _native_session(runner, operation)
    require(all(current.get(key) == original.get(key) for key in (
        "sessionRef", "conversationId", "turnId", "attemptId", "state", "lastAdmittedToolCallId")),
        "Opening or hiding the mirror changed original task authority")
    runner.click_visible('[data-action-id="computer.mirror"]', "reopen the same original task mirror")
    reopened = wait_until(lambda: _mirror_window(runner), "same native mirror reopened", timeout=10)
    require(reopened == mirror, "Mirror reopen replaced its borrowed window")
    wait_until(lambda: _mirror_pixels(runner, facts, "reopened"),
               "reopened mirror receives a fresh native frame", timeout=12)
    runner.click_visible('[data-action-id="computer.hide"]', "close the reopened mirror view")
    runner.driver.switch_to.window(main)
    runner.assertions.append({"id": "computer-native-monitor-and-mirror", "status": "pass"})


def _verify_images(runner: AgentNativeJourney, turn: dict, requests: list[dict]) -> None:
    actual = []
    runner.station_readback["computerImages"] = {"originals": actual, "providerRequests": requests}
    replay = turn["readback"]["diagnostics"]["replay"]
    require(turn.get("state") == "completed",
            f"Native computer Turn did not complete: {replay.get('terminalReason') or turn.get('state')}")
    evidence = runner.harness("getWorkspaceArtifactEvidence", {
        "conversationId": turn["conversationId"], "turnId": turn["turnId"], "includeReadScope": True,
    })
    images = [image for row in requests for image in row.get("imageInputs", [])]
    require(images and evidence["artifacts"], "No screenshot reached the live model")
    scopes = {scope["artifact_id"]: scope for scope in evidence["readScopes"]}
    calls = {
        call["toolCallId"]: call
        for call in turn["readback"]["diagnostics"]["replay"]["toolCalls"]
    }
    for artifact in evidence["artifacts"]:
        if not artifact.get("mimeType", "").startswith("image/"):
            continue
        source = artifact.get("toolSource") or {}
        call = calls.get(artifact["toolCallId"]) or {}
        require(call.get("toolName") == "computer_observe" and source.get("turnId") == turn["turnId"]
                and source.get("toolCallId") == artifact["toolCallId"]
                and source.get("deviceId") == call.get("targetDeviceId")
                and call.get("executionOwner") == 2 and call.get("status") == 7
                and call.get("sideEffectReceiptId"),
                "Screenshot did not originate from this native observation")
        preview = runner.invoke_readback_command(
            "agent_turn_artifact_preview", scopes[artifact["artifactId"]],
        )
        png = base64.b64decode(preview["base64"], validate=True)
        sha = hashlib.sha256(png).hexdigest()
        require(any(image["sha256"] == sha and image["byteSize"] == len(png)
                    and image["precedingToolCallIds"][-1] == artifact["toolCallId"] for image in images),
                "The live request image differs from the original signed screenshot")
        actual.append({"artifactId": artifact["artifactId"], "sha256": sha, "size": len(png)})
        runner.screenshots[f'computer-original-{artifact["artifactId"]}'] = png
    require(actual, "The native Turn retained no original screenshot")
    runner.assertions.append({"id": "computer-original-image-live-model", "status": "pass"})


def _verify_native_actions(
    runner: AgentNativeJourney, turn: dict, device: dict, controls: dict,
) -> None:
    replay = turn["readback"]["diagnostics"]["replay"]
    require(replay.get("turnId") == turn["turnId"]
            and replay.get("conversationId") == turn["conversationId"],
            "Native diagnostics belong to a different original Turn")
    attempts = {
        row["attemptId"]: row for row in replay.get("attempts", []) if row.get("attemptId")
    }
    paused = [row for row in controls.get("pause", {}).get("sessions", [])
              if row.get("turnId") == turn["turnId"]
              and row.get("conversationId") == turn["conversationId"]]
    require(len(paused) == 1 and paused[0].get("attemptId") in attempts,
            "The native control has no matching durable Turn attempt")
    attempt_id = paused[0]["attemptId"]
    require(attempts[attempt_id].get("turnId") == turn["turnId"],
            "The native control's attempt belongs to another Turn")
    calls = replay.get("toolCalls", [])
    allowed = {
        "computer_list_apps", "computer_list_windows", "computer_observe",
        "computer_click", "computer_scroll", "computer_type_text", "computer_hotkey",
        "computer_press_key", "computer_drag",
    }
    require(calls and all(call.get("toolName") in allowed for call in calls),
            "Native editing used a shell, file, browser or substitute Tool")
    require(device.get("ptid") == runner.actor_ptid
            and device.get("device_id") and device.get("session_id"),
            "The original Desktop capability session is not registered to the fixture actor")
    ids, receipts = set(), set()
    for call in calls:
        require(call.get("attemptId") == attempt_id
                and call.get("targetDeviceId") == device["device_id"]
                and call.get("capabilitySessionId") == device["session_id"]
                and call.get("executionOwner") == 2
                and call.get("status") == 7
                and call.get("executionAttemptCount") == 1
                and call.get("sideEffectReceiptId")
                and call.get("terminalReceiptPayloadHash"),
                "A native action lacks its original attempt/device/session/single-execution receipt")
        require(call.get("toolCallId") and call["toolCallId"] not in ids
                and call["sideEffectReceiptId"] not in receipts,
                "Native action identity or original receipt was reused")
        ids.add(call["toolCallId"])
        receipts.add(call["sideEffectReceiptId"])
    counts = Counter(call["toolName"] for call in calls)
    require(counts["computer_list_windows"] >= 1 and counts["computer_observe"] >= 2
            and counts["computer_click"] >= 1 and counts["computer_type_text"] >= 1
            and counts["computer_hotkey"] >= 2,
            "Native discovery, observation, focus, editing or save actions are missing")
    require(paused[0].get("lastAdmittedToolCallId") in ids,
            "The paused admission is not one of this Turn's original native actions")
    runner.station_readback["computerActions"] = {
        "actorPtid": device["ptid"], "deviceId": device["device_id"],
        "capabilitySessionId": device["session_id"], "attemptId": attempt_id,
        "sessionRef": paused[0]["sessionRef"], "calls": calls,
    }
    runner.assertions.append({"id": "computer-original-native-action-lineage", "status": "pass"})


def _verify_stop(runner: AgentNativeJourney, target: dict, terminal: dict,
                 status: dict, updates: list[dict]) -> None:
    scope = ("sessionRef", "conversationId", "turnId", "attemptId")
    require(all(target.get(key) for key in scope), "The native stop target has incomplete identity")
    matching = [update["local"] for update in updates
                if isinstance(update.get("local"), dict)
                and all(update["local"].get(key) == target[key] for key in scope)]
    local = matching[-1] if matching else None
    runner.station_readback["computerStopped"] = {
        "target": target, "runtime": terminal, "native": status, "updates": updates,
    }
    operation = terminal.get("operation") or {}
    require(operation.get("turnId") == target["turnId"]
            and operation.get("conversationId") == target["conversationId"]
            and operation.get("runState") == "cancelled",
            "Station did not cancel the same native task")
    require(local is not None and local.get("state") == "stopped" and not local.get("error"),
            "The matching local native resource retirement is not confirmed")
    require(all(row.get("state") == "stopped" and not row.get("error")
                for row in status.get("sessions", [])
                if all(row.get(key) == target[key] for key in scope)),
            "The stopped native resource remains active or unconfirmed")
    runner.assertions.append({"id": "computer-same-turn-native-stop", "status": "pass"})


def _stop_turn(runner: AgentNativeJourney, main: str, title: str) -> None:
    previous = (runner.runtime_snapshot().get("operation") or {}).get("turnId")
    runner.set_input_value(COMPOSER, (
        f"Use computer_list_windows and repeatedly computer_observe the native editor {title}. "
        "Observe it at least 20 times, one call at a time. Do not edit or use any other tool."
    ), "request a cancellable native observation")
    runner.click_visible(SEND, "send the cancellable native task")
    operation = wait_until(lambda: (
        value if (value := runner.runtime_snapshot().get("operation") or {}).get("turnId")
        and value.get("turnId") != previous else None
    ), "new cancellable native Turn", timeout=60)
    wait_until(lambda: _control_window(runner, main, active=True), "native stop control", timeout=60)
    control = runner.driver.current_window_handle
    target = _native_session(runner, operation)
    # Observe from the original renderer because task settlement releases the
    # attached renderer. Resource lifetime cannot be extended just for a probe.
    runner.driver.switch_to.window(main)
    listening = runner.driver.execute_async_script("""
const done = arguments[arguments.length - 1];
const listen = window.__TAURI__?.event?.listen;
if (typeof listen !== 'function') { done(false); return; }
const observation = { updates: [], unlisten: null };
window.__ptComputerStopObservation = observation;
listen('computer-use:status', event => observation.updates.push(event.payload)).then(
  unlisten => { observation.unlisten = unlisten; done(true); },
  () => { delete window.__ptComputerStopObservation; done(false); },
);
""")
    require(listening is True, "The original native stop event observer is unavailable")
    try:
        runner.driver.switch_to.window(control)
        _expand_control(runner)
        mirror_facts = {"nativeSession": target}
        if runner.runtime_binding.native_adapter.platform == "macos":
            runner.click_visible('[data-action-id="computer.mirror"]', "open the cancellable task mirror")
            wait_until(lambda: _mirror_window(runner), "cancellable native mirror opens", timeout=10)
            mirror_facts["handle"] = runner.driver.current_window_handle
            ids = runner.runtime_binding.native_adapter.window_ids(
                process_id=runner.tauri_driver.process_id, title="Computer Use Mirror")
            require(len(ids) == 1, "Cancellable mirror native identity is ambiguous")
            mirror_facts["windowId"] = ids[0]
            wait_until(lambda: _mirror_pixels(runner, mirror_facts, "before-stop"),
                       "cancellable task mirror shows native pixels", timeout=12)
        runner.click_visible('[data-action-id="computer.stop"]', "stop the native task")
        runner.driver.switch_to.window(main)
        terminal = wait_until(lambda: (
            value if (value := runner.runtime_snapshot()).get("operation", {}).get("turnId")
            == target["turnId"]
            and value.get("operation", {}).get("runState") in {"cancelled", "interrupted", "failed", "completed"}
            else None
        ), "same Station Turn cancellation", timeout=60)
        status = _status(runner)
        runner.screenshots["computer-stop-result"] = runner.driver.get_screenshot_as_png()
        if mirror_facts.get("windowId"):
            wait_until(lambda: mirror_facts["handle"] not in runner.driver.window_handles
                and not native_window_exists(runner.tauri_driver.process_id, mirror_facts["windowId"]),
                "stopping releases the same native mirror", timeout=15)
            runner.station_readback["computerMirrorStopped"] = mirror_facts
    finally:
        try:
            runner.driver.switch_to.window(main)
            updates = runner.driver.execute_async_script("""
const done = arguments[arguments.length - 1];
const observation = window.__ptComputerStopObservation;
delete window.__ptComputerStopObservation;
Promise.resolve(observation?.unlisten?.()).then(() => done(observation?.updates || []));
""")
        finally:
            runner.driver.switch_to.window(main)
    _verify_stop(runner, target, terminal, status, updates)


def _return_with_draft(runner: AgentNativeJourney, main: str, turn: dict) -> None:
    draft = "Preserve this unsent native task draft."
    runner.driver.switch_to.window(main)
    runner.set_input_value(COMPOSER, draft, "preserve the original Topic draft")
    wait_until(lambda: _control_window(runner, main), "attached native control", timeout=15)
    _expand_control(runner)
    runner.click_visible('[data-action-id="computer.return"]', "return to the original task")
    runner.driver.switch_to.window(main)
    require(runner.runtime_snapshot()["currentSessionKey"] == turn["conversationId"]
            and runner.driver.find_element("css selector", COMPOSER).get_attribute("value") == draft,
            "Returning from the native control lost the original Topic or unsent draft")
    runner.screenshots["computer-return-preserved-draft"] = runner.driver.get_screenshot_as_png()
    runner.assertions.append({"id": "computer-native-return-preserves-draft", "status": "pass"})


def _cleanup_native_editor(runner: AgentNativeJourney, adapter, main: str,
                           editor: str, name: str, controls: dict) -> None:
    primary_error = sys.exc_info()[1]
    errors = []
    try:
        runner.driver.switch_to.window(main)
        if controls.get("lifetimeObserver"):
            controls["retirementUpdates"] = runner.driver.execute_async_script("""
const done = arguments[arguments.length - 1];
const observation = window.__ptComputerLifetime;
delete window.__ptComputerLifetime;
Promise.resolve(observation?.unlisten?.()).then(() => done(observation?.updates || []));
""")
    except Exception as error:
        errors.append(f"control observer cleanup: {error}")
    try:
        if editor in adapter.window_ids(title=name):
            adapter.close_window(editor)
    except Exception as error:
        errors.append(f"native editor cleanup: {error}")
    runner.journey_evidence["computerCleanup"] = {"errors": errors}
    if errors and primary_error is None:
        raise JourneyError("; ".join(errors))


def run_computer_use(runner: AgentNativeJourney) -> None:
    runner.step("login", runner.login)
    runner.step("open_agent", runner.navigate_and_configure)
    device = runner.step("verify_registered_native_capability_session", lambda: runner.harness(
        "getFoundationCapabilitySessions", timeout=195,
    ))["selectedStationSession"]
    require(device.get("ptid") == runner.actor_ptid
            and device.get("device_id") and device.get("session_id"),
            "Station has no registered native Desktop session for the fixture actor")
    status = runner.step("read_original_application_permission_responsibility",
                         lambda: _record_native_permissions(runner))
    status = runner.step("request_missing_original_application_os_permissions",
                         lambda: _request_original_mac_permissions(runner, status))
    require(status.get("available"), "The pinned native worker or OS session is unavailable")
    binding = runner.runtime_binding
    require(binding is not None, "Native editing requires the qualified bound filesystem")
    adapter = binding.native_adapter
    marker = f"CUA-{secrets.token_hex(5).upper()}"
    name = f"computer-use-{secrets.token_hex(5)}.txt"
    path = binding.native_actor_root(runner.client["id"]) / name
    seed = f"Native computer use verification\nConfirmation: {marker}\n"
    binding.create_native_fixture_file(runner.client["id"], path, seed.encode())
    runner.journey_evidence["computerFixture"] = {
        "fileName": name, "initialSha256": hashlib.sha256(seed.encode()).hexdigest(),
    }
    runner.click_visible(runner.lifecycle_selector("create"), "create the isolated Computer Use Agent")
    profile = wait_until(runner.selected_profile, "Computer Use Agent profile")
    agent_id = profile["agentId"]
    runner.lifecycle_fixture_ids.append(agent_id)
    policies = runner.harness("prepareWorkspaceArtifactFixture", {
        "agentId": agent_id, "includeWrite": False, "includeComputerUse": True,
    })
    require(len(policies) == 2 and {row["capabilityId"] for row in policies}
            == {"computer.observe", "computer.interact"} and all(row["enabled"] for row in policies),
            "The Agent did not receive exactly the intended native capabilities")
    runner.station_readback["computerBindings"] = policies
    runner.click_visible(runner.lifecycle_selector("profile_back"), "return to Agent chat")
    runner.click_visible("[data-pt-agent-session-start]", "new Computer Use Topic")
    runner.click_visible("[data-pt-agent-model-picker]", "open the original model picker")
    runner.click_visible(f'[data-pt-agent-model-provider="{runner.provider_id}"]'
                         f'[data-pt-agent-model-id="{runner.model_id}"]', "select the configured live model")
    main = runner.driver.current_window_handle
    runner.step("open_real_native_editor", lambda: _open_native_file(runner, path))
    windows = wait_until(lambda: adapter.window_ids(title=name), "native editor window", timeout=20)
    require(len(windows) == 1, "The document's native editor window is ambiguous")
    editor = windows[0]
    controls: dict = {}
    try:
        require(adapter.copy_window_text(editor).decode() == seed, "The real editor does not display fixture bytes")
        _screen(runner, "computer-native-editor-before")
        focus = adapter.focused_control(runner.tauri_driver.process_id)
        require(not focus.error and not focus.frontmost and focus.actual_frontmost_pid > 0,
                "The original native editor is not the foreground application")
        runner.minimum_provider_fixture = OpenAIProviderFixture(
            tool_name="", tool_arguments={}, expected_tool_result="", terminal_content="",
            thread_name="computer-use-live-model-audit",
        )
        recorder = runner.minimum_provider_fixture
        recorder.server.live_upstream_url = runner.provider_base_url
        # Hold the unchanged first live request until the operator's real
        # editor focus is observed. Model speed cannot race this baseline.
        recorder.server.response_gate = threading.Event()
        runner.minimum_provider_bridge = RemoteProviderBridge(
            runner.profile_env["PT_STATION_DEPLOY_ENV"], artifact_prefix="computer-use-live-model",
        )
        runner.step("start_live_model_request_recorder", recorder.start)
        endpoint = runner.step("bridge_live_model_audit", lambda: runner.minimum_provider_bridge.start(
            recorder.port, runner.runtime_manifest["runId"],
        ))
        # The original native run observed incomplete background typing.
        # Select the existing foreground route explicitly for this Journey;
        # retain the tool default, repeat budget and exact document oracles.
        prompt = (
            f"Use only computer tools to edit the open native text editor document {name}. "
            "First computer_list_windows, then computer_observe the matching window. "
            "Read its confirmation code. Focus its text area using computer_click with an observed "
            "element token or screenshot capture coordinates. Use computer_hotkey to select all, "
            "computer_type_text to replace the document with exactly VERIFIED:<confirmation code>, "
            "and computer_hotkey to save. Set delivery_mode to foreground on every "
            "computer_click, computer_hotkey and computer_type_text call in this task. "
            "Observe again to verify the real result. "
            "Use one tool call at a time. Do not use shell, files or browser tools. "
            "Finish by stating the exact saved text."
        )
        controls = {
            "editorPid": focus.actual_frontmost_pid,
            "editorWindowId": editor,
            "editorTitle": name,
            "requestPromptSha256": hashlib.sha256(prompt.encode()).hexdigest(),
        }
        runner.dom_evidence["computerControl"] = controls
        with runner.dashboard.live_image_model_probe(runner.provider_id, runner.model_id, endpoint):
            runner.harness("reconcileChatSuiteModelProjection")
            turn = runner.step("live_model_edits_native_document", lambda: _send_and_read(
                runner,
                prompt,
                "computer-use-edit", wait_until, require, terminal_timeout=240,
                before_observe=lambda: _editor_focus_before_control(runner, main, controls),
                on_progress=lambda snapshot: _control_cycle(runner, main, controls, snapshot),
            ))
            requests = [row for row in recorder.snapshot() if row["stream"] and not row["followUpRequest"]]
            require(requests and all(row.get("liveUpstream") and row.get("upstreamStatus") == 200
                                     for row in requests), "The model response was not from the live vendor")
            _verify_images(runner, turn, requests)
            _verify_native_actions(runner, turn, device, controls)
            expected = f"VERIFIED:{marker}"
            saved = binding.read_native_file(runner.client["id"], path)
            require(saved is not None and saved.decode().strip() == expected,
                    "The real model did not save the exact native editor result")
            require(adapter.copy_window_text(editor).decode().strip() == expected,
                    "The native editor does not display the saved result")
            require(controls.get("finished"), "Real native pause, hide, reopen and resume were not exercised")
            if adapter.platform == "macos":
                require(controls.get("runningMenuMonitor"),
                        "The actual menu bar was not observed displaying an active original tool")
                runner.assertions.append({"id": "computer-native-running-tool-monitor", "status": "pass"})
            _screen(runner, "computer-native-editor-after")
            runner.station_readback["computerDocument"] = {
                "savedSha256": hashlib.sha256(saved).hexdigest(), "matches": True,
            }
            runner.dom_evidence["computerControl"] = controls
            runner.assertions.extend([
                {"id": "computer-live-model-native-edit-save", "status": "pass"},
                {"id": "computer-native-pause-blocks-new-admission", "status": "pass"},
            ])
            if adapter.platform == "macos":
                runner.assertions.extend([
                    {"id": "computer-native-pause-hide-reopen-resume", "status": "pass"},
                    {"id": "computer-native-focus-and-keyboard-control", "status": "pass"},
                ])
                wait_until(lambda: _wrapper_destroyed(runner, controls),
                           "settled task releases its attached control", timeout=15)
                controls["wrapperDestroyed"] = True
                runner.assertions.append({"id": "computer-target-wrapper-lifetime", "status": "pass"})
                wait_until(lambda: controls["mirrorHandle"] not in runner.driver.window_handles
                    and not native_window_exists(runner.tauri_driver.process_id, controls["mirrorWindowId"]),
                    "settled task releases its borrowed mirror", timeout=15)
                runner.assertions.append({"id": "computer-mirror-window-lifetime", "status": "pass"})
            else:
                wait_until(lambda: _native_session_retired(runner, controls),
                           "settled task releases its original native session", timeout=15)
                runner.assertions.extend([
                    {"id": "computer-native-task-pause-resume", "status": "pass"},
                    {"id": "computer-task-native-session-lifetime", "status": "pass"},
                ])
            runner.step("stop_same_native_station_turn", lambda: _stop_turn(runner, main, name))
    finally:
        _cleanup_native_editor(runner, adapter, main, editor, name, controls)
