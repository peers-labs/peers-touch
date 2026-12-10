"""U24: native Dock input, durable handoff, same-task recovery and live vision."""

from __future__ import annotations

import base64
import io
import hashlib
import json
import os
import re
import secrets
import sys
import tempfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from typing import Any
from urllib.parse import parse_qs

from PIL import Image, ImageDraw, ImageFont
from tooling.acceptance.drivers.native.base import MouseAction, NativeKey, NativeModifier
from tooling.acceptance.drivers.native.linux_x11 import LinuxX11NativeDesktopAdapter
from tooling.acceptance.gates.agent.browser_dock_fixture import (
    admit_browser_topic, browser_station_sessions, close_browser_tab, open_browser_tab, send_browser_topic_turn,
)
from tooling.acceptance.gates.agent.clarification_restore_journey import capture_call, choose_fixture_model
from tooling.acceptance.gates.agent.native_agent_runner import AgentNativeJourney, JourneyError, require, wait_until
from tooling.acceptance.gates.agent.workspace_stop_journey import turn_diagnostics


START_RGB = (36, 61, 89)
SAVED_RGB = (32, 108, 67)


def run_browser_dock_input(runner: AgentNativeJourney) -> None:
    marker = secrets.token_hex(5)
    path = f"/u24-{marker}"
    title = f"U24 Browser {marker}"
    expected = {"note": "clac", "confirmed": True}
    posts: list[dict[str, Any]] = []
    body = f"""<!doctype html><html lang="en"><meta charset="utf-8"><title>{title}</title>
    <style>
      html {{background:rgb{START_RGB}; color:white; font:18px sans-serif}}
      body {{margin:24px}} label, button, output {{display:block; margin:18px 0}}
      input, button {{font:inherit; padding:8px}}
      @keyframes tick {{from {{opacity:1}} to {{opacity:.8}}}}
      #frame-indicator {{animation:tick 1s infinite alternate; position:absolute; top:2px; right:8px}}
    </style>
    <span id="frame-indicator" aria-hidden="true">●</span>
    <h1>{title}</h1><form><label>Fixture note
      <input type="text" name="note" aria-label="Fixture note" required autocomplete="off"></label>
      <label><input type="checkbox" name="confirmed" aria-label="Fixture confirmed"> Confirm fixture</label>
      <button type="submit">Save fixture</button></form><output>Waiting for Dock input</output>
    <div id="input-events"></div>
    <script>
      const events = document.querySelector('#input-events');
      for (const type of ['focusin', 'click', 'change']) {{
        document.querySelector('form').addEventListener(type, event => {{
          if (event.isTrusted) events.append(`${{type}}:${{event.target.name || event.target.tagName}} `);
        }});
      }}
      document.querySelector('form').addEventListener('keydown', event => {{
        if (event.isTrusted && event.target.name === 'note')
          events.append(`keydown:note:${{event.key}} `);
      }});
      document.querySelector('form').addEventListener('submit', async event => {{
        event.preventDefault();
        const fields = event.currentTarget.elements;
        const response = await fetch(location.pathname, {{method:'POST', headers:{{'Content-Type':'application/json'}},
          body:JSON.stringify({{note:fields.note.value, confirmed:fields.confirmed.checked}})}});
        if (!response.ok) return;
        document.querySelector('output').textContent = await response.text();
        document.documentElement.style.backgroundColor = 'rgb{SAVED_RGB}';
      }});
    </script></html>""".encode()
    saved = f"Saved {expected['note']} confirmed".encode()

    class FixturePage(BaseHTTPRequestHandler):
        def respond(self, content: bytes, content_type: str) -> None:
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(content)))
            self.end_headers()
            self.wfile.write(content)

        def do_GET(self) -> None:
            if self.path == path:
                self.respond(body, "text/html; charset=utf-8")
            else:
                self.send_error(404)

        def do_POST(self) -> None:
            length = int(self.headers.get("Content-Length", "0"))
            if self.path != path or self.headers.get_content_type() != "application/json" or not 0 < length <= 256:
                self.send_error(400)
                return
            value = json.loads(self.rfile.read(length))
            posts.append(value)
            if value == expected:
                self.respond(saved, "text/plain; charset=utf-8")
            else:
                self.send_error(422)

        def log_message(self, *_args: object) -> None:
            pass

    with ThreadingHTTPServer(("127.0.0.1", 0), FixturePage) as server:
        worker = Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            agent, topic = exercise_tab(runner, f"http://127.0.0.1:{server.server_port}{path}",
                                        title, saved.decode(), expected, posts)
        finally:
            server.shutdown()
            worker.join(timeout=5)
            require(not worker.is_alive(), "The scoped Browser test page did not stop")
    runner.assertions.append({"id": "U24-dock-input-without-transfer-baseline", "status": "pass"})
    cleanup_retained_browser_fixture(runner)
    run_browser_handoff(runner, agent, topic)


def cleanup_retained_browser_fixture(runner: AgentNativeJourney) -> None:
    raw = os.environ.get("PT_U24_RETAINED_FIXTURE_JSON")
    if not raw:
        return
    owned = json.loads(raw)
    require(isinstance(owned, dict) and all(isinstance(owned.get(key), str) and owned[key]
            for key in ("conversationId", "turnId", "runId", "title")),
            "Retained Browser cleanup requires its exact original identity")
    agent_id = owned.get("agentId")
    if agent_id and runner.station_agent_absent(agent_id):
        runner.station_readback["retainedBrowserFixtureCleanup"] = {"alreadyAbsent": True, **owned}
        return
    if agent_id:
        require(runner.station_agent(agent_id).get("title") == owned["title"],
                "Retained Browser fixture changed ownership; cleanup refused")
        preview = runner.invoke_readback_command("agents_delete_preview", {"id": agent_id})
        if not preview.get("blockers"):
            # Disposable reset retains Agent definitions but removes their
            # Turns. The original deletion owner can retire that exact fixture
            # without requiring diagnostics from an already removed Turn.
            runner.invoke_readback_command("agents_delete", {
                "id": agent_id, "expected_scope_hash": preview.get("scopeHash") or preview.get("scope_hash"),
            })
            wait_until(lambda: runner.station_agent_absent(agent_id),
                       "reset retained Browser fixture removed", timeout=15)
            runner.station_readback["retainedBrowserFixtureCleanup"] = {**owned, "preview": preview}
            return
    replay = turn_diagnostics(runner, owned)
    require(replay.get("turnId") == owned["turnId"]
            and replay.get("conversationId") == owned["conversationId"]
            and isinstance(replay.get("agentId"), str) and replay["agentId"]
            and (not agent_id or replay["agentId"] == agent_id),
            "Retained Browser task does not belong to its original fixture")
    agent_id = replay["agentId"]
    owned["agentId"] = agent_id
    if runner.station_agent_absent(agent_id):
        runner.station_readback["retainedBrowserFixtureCleanup"] = {"alreadyAbsent": True, **owned}
        return
    require(runner.station_agent(agent_id).get("title") == owned["title"],
            "Retained Browser fixture changed ownership; cleanup refused")
    result = {"alreadySettled": True}
    if replay.get("status") not in {11, 12, 13, 14}:
        result = cancel_browser_fixture_turn(runner, owned["turnId"])
    settled = wait_until(lambda: (value if (value := turn_diagnostics(runner, owned)).get("status")
                                in {11, 12, 13, 14} else None),
                         "retained Browser task settled through its original owner", timeout=20)
    preview = runner.invoke_readback_command("agents_delete_preview", {"id": agent_id})
    runner.invoke_readback_command("agents_delete", {
        "id": agent_id, "expected_scope_hash": preview.get("scopeHash") or preview.get("scope_hash"),
    })
    wait_until(lambda: runner.station_agent_absent(agent_id), "retained Browser fixture removed", timeout=15)
    runner.station_readback["retainedBrowserFixtureCleanup"] = {**owned, "cancel": result, "settled": settled}


def cancel_browser_fixture_turn(runner: AgentNativeJourney, turn_id: str) -> dict[str, Any]:
    result = runner.harness("cancelBrowserFixtureTurn", {"turnId": turn_id})
    require(isinstance(result, dict) and result.get("ok") is True,
            "Original Browser task cancellation failed: " + json.dumps(result))
    # Replayed cancellation may return an empty transport result. Its actual
    # settlement is proved by the original Turn diagnostics at the caller.
    return result


def browser_control_metadata(
    runner: AgentNativeJourney, scope: dict[str, Any], *, inspect: bool = False,
) -> dict[str, Any]:
    meta = runner.harness(
        "inspectBrowserControlMetadata" if inspect else "replayBrowserControl",
        {"sessionId": scope["sessionId"]} if inspect else scope,
    )
    require(isinstance(meta, dict) and meta.get("sessionId") == scope["sessionId"]
            and isinstance(meta.get("leaseVersion"), int) and meta.get("status") == "active",
            "Original Browser metadata belongs to another session or is incomplete")
    return meta


def native_content_origin(runner: AgentNativeJourney, box: dict[str, Any]) -> tuple[float, float]:
    require(runner.runtime_binding is not None and runner.tauri_driver is not None,
            "Native Browser observation needs the exact runtime binding")
    process_id = runner.tauri_driver.process_id
    require(process_id is not None, "Native Browser process identity is unavailable")
    origin = runner.runtime_binding.native_adapter.content_origin(process_id)
    if origin is not None:
        return origin
    # The embedded WebDriver returns logical window coordinates on macOS.
    # Account for the shell's titlebar without dividing its frame by DPR.
    window = runner.driver.get_window_rect()
    return (
        float(window["x"]) + max(0.0, (float(window["width"]) - box["shellWidth"]) / 2),
        float(window["y"]) + max(0.0, float(window["height"]) - box["shellHeight"]),
    )


def display_native_frame(
    runner: AgentNativeJourney, box: dict[str, Any], target: tuple[int, int, int],
) -> dict[str, Any] | None:
    require(sys.platform == "darwin", "Embedded native Browser requires its proved platform adapter")
    origin = native_content_origin(runner, box)
    point = (origin[0] + box["x"] + box["width"] - 15,
             origin[1] + box["y"] + box["height"] - 15)
    adapter = runner.runtime_binding.native_adapter
    stack = adapter.window_stack_at_point(point)
    require(not stack.error and stack.point_owned_by(runner.tauri_driver.process_id),
            "Native viewport pixel is not owned by the Desktop process")
    with tempfile.TemporaryDirectory(prefix="pt-native-browser-pixels-") as directory:
        path = Path(directory) / "desktop.png"
        window = adapter.capture_window_screenshot(
            path, process_id=runner.tauri_driver.process_id, point=point,
        )
        png = path.read_bytes()
    with Image.open(io.BytesIO(png)) as captured:
        bounds = window.bounds
        require(window.owner_pid == runner.tauri_driver.process_id and window.window_id > 0
                and bounds.width > 0 and bounds.height > 0,
                "Native screenshot lacks its exact process-owned window bounds")
        scale_x = captured.width / bounds.width
        scale_y = captured.height / bounds.height
        require(abs(scale_x - scale_y) < 0.01 and scale_x > 0,
                "Native screenshot does not match the observed window")
        x, y = round((point[0] - bounds.left) * scale_x), round((point[1] - bounds.top) * scale_y)
        require(0 <= x < captured.width and 0 <= y < captured.height,
                "Native viewport is outside the captured window")
        pixel = captured.convert("RGB").getpixel((x, y))
    runner.screenshots["browser-native-last-observation"] = png
    runner.dom_evidence["nativeBrowserPixels"] = {
        "nativeScreenPoint": point, "nativePixelScale": scale_x,
        "sampledRgb": pixel, "expectedRgb": target,
        "processId": runner.tauri_driver.process_id,
        "windowId": window.window_id, "windowBounds": {
            "left": bounds.left, "top": bounds.top,
            "width": bounds.width, "height": bounds.height,
        },
    }
    if not all(abs(a - b) <= 5 for a, b in zip(pixel, target)):
        return None
    runner.screenshots[f"browser-native-pixels-{'-'.join(map(str, target))}"] = png
    return {**box, "kind": "embedded", "naturalWidth": round(box["width"]),
            "naturalHeight": round(box["height"]), "sampledRgb": pixel,
            "nativeScreenPoint": point, "nativePixelScale": scale_x}


def display_frame(runner: AgentNativeJourney, target: tuple[int, int, int]) -> dict[str, Any] | None:
    result = runner.driver.execute_script("""
      const native = document.querySelector('[data-pt-browser-native-viewport]');
      if (native) {
        const r = native.getBoundingClientRect();
        if (!r.width || !r.height) return null;
        return {kind:'embedded', x:r.x, y:r.y, width:r.width, height:r.height,
          dpr:devicePixelRatio || 1, shellWidth:innerWidth, shellHeight:innerHeight};
      }
      const frame = document.querySelector('[data-pt-browser-frame]');
      const image = frame?.querySelector('[data-pt-browser-frame-img]');
      if (!image?.naturalWidth || !image.complete) return null;
      const r = frame.getBoundingClientRect();
      if (!r.width || !r.height) return null;
      return {x:r.x, y:r.y, width:r.width, height:r.height, dpr:devicePixelRatio || 1, src:image.src};
    """)
    if not result:
        return None
    if result.get("kind") == "embedded":
        return display_native_frame(runner, result, target)
    header, _, encoded = result.pop("src").partition(",")
    require(header in {"data:image/jpeg;base64", "data:image/png;base64"}, "Unexpected Dock frame encoding")
    with Image.open(io.BytesIO(base64.b64decode(encoded, validate=True))) as image:
        pixel = image.convert("RGB").getpixel((image.width - 10, image.height - 10))
        result.update(naturalWidth=image.width, naturalHeight=image.height, sampledRgb=pixel)
    return result if all(abs(a - b) <= 5 for a, b in zip(pixel, target)) else None


def click_page_control(runner: AgentNativeJourney, box: dict[str, Any], el: dict[str, Any]) -> None:
    w, h = box["naturalWidth"], box["naturalHeight"]
    scale = min(box["width"] / w, box["height"] / h)
    require(0 < el["x"] < w and 0 < el["y"] < h, "Remote control is outside the displayed viewport")
    x = round(box["x"] + (box["width"] - w * scale) / 2 + el["x"] * scale)
    y = round(box["y"] + (box["height"] - h * scale) / 2 + el["y"] * scale)
    require(runner.driver.execute_script("""
      const [x, y, embedded] = arguments;
      return document.elementFromPoint(x, y)?.matches(embedded
        ? '[data-pt-browser-native-viewport]' : '[data-pt-browser-frame]');
    """, x, y, box.get("kind") == "embedded"), "Mapped control does not hit the real Dock input surface")
    require(runner.tauri_driver is not None, "Native pointer requires a launched Desktop")
    process_id = runner.tauri_driver.process_id
    require(process_id is not None, "Native pointer requires the exact Desktop process")
    if runner.runtime_binding is not None:
        adapter = runner.runtime_binding.native_adapter
    else:
        # make desktop proves the embedded listener's owned PID without a
        # remote runtime binding. Use that PID on the current isolated X11.
        require(sys.platform.startswith("linux"), "Direct Dock input owns an X11 session")
        adapter = LinuxX11NativeDesktopAdapter()
    origin = (native_content_origin(runner, box) if box.get("kind") == "embedded"
              else adapter.content_origin(process_id))
    require(origin is not None, "Cannot resolve the Desktop window origin")
    coordinate_scale = 1 if box.get("kind") == "embedded" else box["dpr"]
    point = (origin[0] + x * coordinate_scale, origin[1] + y * coordinate_scale)
    stack = adapter.window_stack_at_point(point)
    require(not stack.error and stack.point_owned_by(process_id), "Dock pointer point is not owned by the Desktop")
    adapter.post_mouse((MouseAction.MOVE, MouseAction.LEFT_DOWN, MouseAction.LEFT_UP), point)


def exercise_tab(
    runner: AgentNativeJourney, url: str, title: str, saved: str, expected: dict[str, Any],
    posts: list[dict[str, Any]],
) -> tuple[str, str]:
    agent, topic = admit_browser_topic(runner, draft_only=True)
    draft = topic
    tab_id = open_browser_tab(runner, url)

    def owned_station_row() -> dict[str, Any] | None:
        rows = browser_station_sessions(runner, topic)
        owner = "" if topic.startswith("draft:") else topic
        return next((row for row in rows if row["conversationId"] == owner and any(
            tab["tabId"] == tab_id for tab in row.get("tabs", [])
        )), None)

    readback: dict[str, str] | None = None
    try:
        row_before = wait_until(owned_station_row, "Station registered the exact Topic and tab", timeout=15)
        session_id = row_before["sessionId"]
        readback = {"sessionId": session_id, "tabId": tab_id}
        # Capturing the same page produces an independent render observation.
        # The subsequent native pointer path still requires a live Dock frame.
        initial_png = runner.harness("getBrowserScreenshotBaseline", {"conversationId": topic, "tabId": tab_id})
        require(initial_png["station"]["sessionId"] == session_id and initial_png["tab"]["tabId"] == tab_id
                and initial_png["image"]["mime"] == "image/png",
                "Initial image observation does not belong to the owned tab")
        before = runner.invoke_readback_command("browser_snapshot", readback)
        require(before["tab"]["url"] == url and before["tab"]["title"] == title
                and "Waiting for Dock input" in before["text"] and not posts,
                "The worker observation did not match the untouched fixture")
        runner.station_readback["initialBrowserDock"] = {
            "topicId": topic, **readback, "deviceId": row_before["deviceId"], "engine": row_before["engine"],
            "workerLease": before["lease"], "stationLease": row_before["lease"],
            "workerPageState": before["text"],
        }

        try:
            try:
                first = wait_until(lambda: display_frame(runner, START_RGB), "first live Dock frame", timeout=4)
            except JourneyError:
                runner.dom_evidence["dockReloadOnMissingFrame"] = True
                runner.click_visible("[data-pt-browser-reload]", "reload the original harmless fixture tab")
                first = wait_until(lambda: display_frame(runner, START_RGB),
                                   "Dock displays the fixture frame after reload", timeout=10)
        except Exception:
            runner.dom_evidence["frameFailure"] = runner.driver.execute_script("""
              const frame = document.querySelector('[data-pt-browser-frame]');
              const image = frame?.querySelector('[data-pt-browser-frame-img]');
              return {frame:!!frame, image:!!image, loaded:image?.complete,
                naturalWidth:image?.naturalWidth, naturalHeight:image?.naturalHeight};
            """)
            runner.screenshots["dock-input-failed"] = runner.driver.get_screenshot_as_png()
            raise
        require((first["naturalWidth"], first["naturalHeight"]) ==
                (before["viewport"]["innerWidth"], before["viewport"]["innerHeight"]),
                "Browser viewport differs from the mapped Dock surface")
        controls = {(row["tag"], row["inputType"]): row for row in before["elements"]}
        required = {("input", "text"), ("input", "checkbox"), ("button", "submit")}
        require(controls.keys() == required and len(before["elements"]) == len(required),
                f"Remote fixture controls differ from the form: {list(controls)}")
        runner.screenshots["dock-before-input"] = runner.driver.get_screenshot_as_png()

        def native_input() -> None:
            from tooling.acceptance.drivers.native import NativeKey

            click_page_control(runner, first, controls[("input", "text")])
            wait_until(lambda: "focusin:note" in runner.invoke_readback_command(
                "browser_snapshot", readback,
            )["text"], "Dock click focuses the fixture note", timeout=5)
            if first.get("kind") != "embedded":
                runner.driver.execute_script("""
                  window.__PT_BROWSER_NATIVE_KEYS__ = [];
                  document.querySelector('[data-pt-browser-frame]').addEventListener('keydown', event => {
                    window.__PT_BROWSER_NATIVE_KEYS__.push({key: event.key, trusted: event.isTrusted});
                  });
                """)
            for key in (NativeKey.C, NativeKey.L, NativeKey.A, NativeKey.C):
                runner.press_native_key(key)
            wait_until(lambda: any(el["name"] == expected["note"] for el in runner.invoke_readback_command(
                "browser_snapshot", readback,
            )["elements"]), "native keyboard populates the fixture note", timeout=5)
            click_page_control(runner, first, controls[("input", "checkbox")])
            wait_until(lambda: "change:confirmed" in runner.invoke_readback_command(
                "browser_snapshot", readback,
            )["text"], "Dock click changes the fixture checkbox", timeout=5)
            click_page_control(runner, first, controls[("button", "submit")])
            wait_until(lambda: posts, "real test server receives Dock form submission", timeout=12)
            require(posts == [expected], "Page server did not receive exactly the input typed in the Dock")
            if first.get("kind") == "embedded":
                text = runner.invoke_readback_command("browser_snapshot", readback)["text"]
                observed = [{"key": key, "trusted": True}
                            for key in re.findall(r"keydown:note:(\S+)", text)]
            else:
                observed = runner.driver.execute_script("return window.__PT_BROWSER_NATIVE_KEYS__;")
            require("".join(row["key"] for row in observed if row["trusted"]) == expected["note"],
                    "Browser text was not typed through the native Desktop keyboard")
            runner.dom_evidence["browserNativeKeys"] = observed

        try:
            runner.step("operate_via_native_dock", native_input)
        except Exception:
            runner.dom_evidence["inputFailure"] = runner.invoke_readback_command("browser_snapshot", readback)["text"]
            runner.screenshots["dock-input-failed"] = runner.driver.get_screenshot_as_png()
            raise
        runner.dom_evidence["browserDock"] = {
            "before": first,
            "after": wait_until(lambda: display_frame(runner, SAVED_RGB),
                                "Dock displays the saved state from the server", timeout=15),
        }
        after = runner.step("read_same_tab_from_worker", lambda: runner.invoke_readback_command(
            "browser_snapshot", readback,
        ))
        row_after = owned_station_row()
        runner.station_readback["nativeBrowserDockInput"] = {
            "topicId": topic, **readback, "deviceId": row_before["deviceId"],
            "fixturePost": posts,
            "stationLeaseBefore": row_before["lease"], "stationLeaseAfter": (row_after or {}).get("lease"),
            "workerLeaseBefore": before["lease"], "workerLeaseAfter": after["lease"],
            "workerGenerationBefore": before["tab"]["generation"],
            "workerGenerationAfter": after["tab"]["generation"], "workerPageState": after["text"],
            "workerReadback": "native browser_snapshot; not a model ToolCall",
        }
        runner.screenshots["dock-saved-input"] = runner.driver.get_screenshot_as_png()
        require(row_after and row_after["sessionId"] == session_id and row_after["deviceId"] == row_before["deviceId"]
                and before["tab"]["tabId"] == after["tab"]["tabId"] == tab_id
                and after["tab"]["url"] == url and after["tab"]["title"] == title
                and saved in after["text"] and after["tab"]["generation"] > before["tab"]["generation"],
                "The worker did not observe the saved state in the original Topic, session and tab")
        require(before["lease"] == after["lease"] == "agent"
                and row_before["lease"] == row_after["lease"]
                and row_before["lease"] in (1, "BROWSER_CONTROL_LEASE_AGENT"),
                "Browser control lease behavior changed; inspect the new control contract before classifying it")
        require(runner.runtime_snapshot().get("currentSessionKey") == draft
                and row_before["conversationId"] == row_after["conversationId"] == "",
                "The Browser operated only after a chat had already been created")
        runner.screenshots["browser-input-before-chat"] = runner.driver.get_screenshot_as_png()
        turn = runner.step("promote_original_browser_draft_native", lambda: send_browser_topic_turn(
            runner, "Keep this original browser page when creating the Topic.",
        ))
        topic = turn["conversationId"]
        require(topic and topic != draft and not topic.startswith("draft:"),
                "The original draft did not become a persisted Topic")
        promoted = wait_until(owned_station_row, "same Browser session bound to the original new Topic", timeout=15)
        preserved = runner.invoke_readback_command("browser_snapshot", readback)
        require(promoted["sessionId"] == session_id
                and promoted["deviceId"] == row_before["deviceId"]
                and preserved["tab"]["tabId"] == tab_id
                and saved in preserved["text"] and posts == [expected],
                "Creating the Topic replaced the Browser tab or lost the entered form")
        runner.dom_evidence["browserDraftPromotion"] = {
            "draft": draft, "conversationId": topic, "sessionId": session_id, "tabId": tab_id,
        }
        runner.screenshots["browser-same-tab-after-chat"] = runner.driver.get_screenshot_as_png()
        runner.assertions.append({"id": "agent.browser.native-input-before-chat", "status": "pass"})
    finally:
        current = runner.runtime_snapshot().get("currentSessionKey")
        if isinstance(current, str) and current:
            topic = current
        close_browser_tab(runner, topic, tab_id)
        if readback:
            closed = runner.step("reject_closed_tab_and_session", lambda: runner.invoke_readback_command(
                "browser_snapshot", readback, expect_error=True,
            ))
            runner.station_readback["browserClose"] = {"stationRows": browser_station_sessions(runner, topic), **closed}
            runner.screenshots["dock-after-tab-close"] = runner.driver.get_screenshot_as_png()
            closed_error = closed.get("error")
            require(isinstance(closed_error, dict) and closed_error.get("message") == "browser session not found",
                    f"The closed Browser session did not return the expected absent-session error: {closed_error}")
    require(posts == [expected], "Closing the test tab dispatched a duplicate submission")
    return agent, topic


def browser_handoff_visual(code: str) -> bytes:
    font_paths = {
        "darwin": "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
        "linux": "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    }
    font_path = font_paths.get(sys.platform)
    require(font_path is not None and Path(font_path).is_file(),
            "The native handoff fixture requires its qualified platform font")
    image = Image.new("RGB", (360, 120), "white")
    font = ImageFont.truetype(font_path, 64)
    bounds = font.getbbox(code)
    require(bounds[2] + 35 <= image.width and bounds[3] + 20 <= image.height,
            "The visual-only handoff challenge does not fit its original image")
    ImageDraw.Draw(image).text((35, 20), code, font=font, fill="black")
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


def enter_browser_login_input(
    runner: AgentNativeJourney, readback: dict[str, Any], name: str, value: str,
) -> None:
    """Type into the already natively focused page without clipboard mutation."""
    require(runner.tauri_driver is not None and runner.tauri_driver.process_id is not None,
            "Browser login input requires its exact Desktop process")
    if runner.runtime_binding is not None:
        adapter = runner.runtime_binding.native_adapter
    else:
        require(sys.platform.startswith("linux"), "Direct browser login owns an X11 session")
        adapter = LinuxX11NativeDesktopAdapter()
    adapter.require_exclusive_input("type into the native Browser login field")
    adapter.replace_text_to_process(runner.tauri_driver.process_id, value)
    wait_until(lambda: f"input:{name}:{len(value)}" in runner.invoke_readback_command(
        "browser_snapshot", readback,
    )["text"], f"trusted native Browser input completes {name}", timeout=5)


def run_browser_handoff(runner: AgentNativeJourney, agent: str, topic: str) -> None:
    """Only the native user enters credentials; the real model reads new pixels."""
    path = "/handoff-" + secrets.token_hex(8)
    password, cookie = secrets.token_hex(10), secrets.token_hex(16)
    code = str(secrets.randbelow(900000) + 100000)
    visual_png = browser_handoff_visual(code)
    logins: list[bool] = []
    login_diagnostics: list[dict[str, Any]] = []
    submissions: list[str] = []
    fetched: list[str] = []
    ready_rgb = (58, 75, 120)
    style = """body{margin:20px;font:18px sans-serif;color:white}
      input,button{display:block;margin:16px 0;padding:10px;font:18px sans-serif}
      @keyframes tick{from{opacity:1}to{opacity:.8}}
      #tick{animation:tick 1s infinite alternate;position:absolute;right:8px;top:2px}"""
    login = f"""<!doctype html><html lang="en"><meta charset="utf-8"><title>Task sign in</title>
      <style>html{{background:rgb{START_RGB}}}{style}</style><span id="tick">●</span>
      <h1>Sign in to continue this task</h1>
      <form method="post" action="{path}/login"><label>Test user
      <input type="text" name="user" aria-label="Test user" autocomplete="off"></label><label>Test password
      <input name="password" type="password" aria-label="Test password" autocomplete="off"></label>
      <button type="submit">Sign in</button></form><output id="input-state"></output>
      <script>const state=document.querySelector('#input-state');
      document.querySelector('form').addEventListener('focusin',event=>{{
        if(event.isTrusted) state.textContent='focus:'+event.target.name;}});
      document.querySelector('form').addEventListener('input',event=>{{
        if(event.isTrusted) state.textContent='input:'+event.target.name+':'+event.target.value.length;}});
      </script></html>""".encode()
    ready = f"""<!doctype html><html lang="en"><meta charset="utf-8"><title>Signed in task</title>
      <style>html{{background:rgb{ready_rgb}}}{style}</style><span id="tick">●</span>
      <h1>Signed in — finish visual verification</h1>
      <canvas id="challenge" width="360" height="120" aria-label="Visual confirmation challenge"></canvas>
      <form><label>Confirmation code<input name="code" aria-label="Confirmation code"></label>
      <button type="submit">Verify code</button></form><p id="outcome">Waiting for verification</p>
      <script>const picture=new Image();picture.onload=()=>document.getElementById('challenge')
      .getContext('2d').drawImage(picture,0,0);picture.src='{path}/visual.png';
      document.querySelector('form').onsubmit=async event=>{{event.preventDefault();
      const response=await fetch('{path}/verify',{{method:'POST',body:new URLSearchParams(new FormData(event.target))}});
      const result=await response.json();document.getElementById('outcome').textContent=
      result.verified?'Verification succeeded':'Verification failed';}};</script></html>""".encode()
    require(code not in login.decode() + ready.decode() and password not in login.decode() + ready.decode(),
            "Credentials or the visual-only code leaked into page markup")

    class LoginPage(BaseHTTPRequestHandler):
        def authorized(self) -> bool:
            return f"task_session={cookie}" in self.headers.get("Cookie", "").split("; ")

        def respond(self, content: bytes, content_type: str) -> None:
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(content)))
            self.end_headers()
            self.wfile.write(content)

        def do_GET(self) -> None:
            if self.path == path:
                self.respond(ready if self.authorized() else login, "text/html; charset=utf-8")
            elif self.path == path + "/visual.png" and self.authorized():
                fetched.append(self.path)
                self.respond(visual_png, "image/png")
            else:
                self.send_error(404)

        def do_POST(self) -> None:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 256:
                self.send_error(400)
                return
            fields = parse_qs(self.rfile.read(size).decode())
            if self.path == path + "/login":
                accepted = fields.get("user") == ["native-test"] and fields.get("password") == [password]
                logins.append(accepted)
                login_diagnostics.append({
                    "userMatches": fields.get("user") == ["native-test"],
                    "passwordMatches": fields.get("password") == [password],
                    "userLength": len(fields.get("user", [""])[0]),
                    "passwordLength": len(fields.get("password", [""])[0]),
                })
                if not accepted:
                    self.send_error(403)
                    return
                self.send_response(303)
                self.send_header("Set-Cookie", f"task_session={cookie}; HttpOnly; SameSite=Lax; Path={path}")
                self.send_header("Location", path)
                self.send_header("Content-Length", "0")
                self.end_headers()
            elif self.path == path + "/verify" and self.authorized():
                value = fields.get("code", [""])[0]
                submissions.append(value)
                self.respond(json.dumps({"verified": value == code}).encode(), "application/json")
            else:
                self.send_error(403)

        def log_message(self, *_args: object) -> None:
            pass

    runner.harness("prepareWorkspaceArtifactFixture", {
        "agentId": agent, "includeWrite": False, "includeBrowserScreenshot": True, "includeBrowserInteract": True,
    })
    runner.harness("prepareChatSuiteToolApproval", {"agentId": agent, "toolName": "ask_user"})
    provider = runner.minimum_provider_fixture
    original = runner.dashboard.api("provider/get", {"provider_id": "ark"})["provider"]
    endpoint = runner.dashboard.api("provider/get", {
        "provider_id": f"profile-fixture-{runner.runtime_manifest['runId'].lower()}",
    })["provider"]["base_url"]
    model_id = "ep-20260623145021-n4xdm"
    offset = len(provider.snapshot())
    server = ThreadingHTTPServer(("127.0.0.1", 0), LoginPage)
    worker = Thread(target=server.serve_forever, daemon=True)
    worker.start()
    tab_id, request_id, turn = None, None, None
    try:
        url = f"http://127.0.0.1:{server.server_port}{path}"
        tab_id = open_browser_tab(runner, url)
        baseline = runner.harness("getBrowserScreenshotBaseline", {"conversationId": topic, "tabId": tab_id})
        original_session = baseline["station"]["sessionId"]
        readback = {"sessionId": original_session, "tabId": tab_id}
        untouched = runner.invoke_readback_command("browser_snapshot", readback)
        require("Sign in to continue" in untouched["text"], "The task did not encounter the real login form")
        provider.server.live_upstream_url = original["base_url"]
        with runner.dashboard.live_image_model_probe("ark", model_id, endpoint) as selected:
            runner.harness("reconcileChatSuiteModelProjection")
            choose_fixture_model(runner, selected)
            prior_turn = (runner.runtime_snapshot().get("operation") or {}).get("turnId")
            runner.set_input_value("[data-pt-agent-composer-input]",
                f"Continue a task in browser session {original_session}, tab {tab_id}. "
                "The existing page requires a human sign in. First call ask_user with "
                f'{{"prompt":"Please sign in in the Browser Dock, then return control.",'
                f'"browser":{{"session_id":"{original_session}","tab_id":"{tab_id}"}}}}. '
                "Do not ask for or enter credentials; do not include choices. Wait for the user to return. "
                "The returned answer gives the current session_id/tab_id; use those even if the user replaced the tab. "
                "After return first call browser_screenshot on that tab to check its new signed-in page. "
                "Then call browser_snapshot to obtain element refs, and immediately call browser_screenshot again. "
                "Read all six digits from this latest screenshot's canvas; never guess or use an example code. "
                "Your very next tool must browser_fill the Confirmation code ref with those exact six digits. "
                "Then browser_click Verify code, check Verification succeeded and finish. "
                "Use one browser tool per call and refresh snapshot refs if an action changes them.",
                "same-task human browser handoff")
            runner.click_visible("[data-pt-agent-composer-send]", "ask the real model to wait for human sign in")
            def admitted() -> dict[str, Any] | None:
                runtime = runner.runtime_snapshot()
                current = runtime.get("operation") or {}
                return current if current.get("turnId") and current["turnId"] != prior_turn \
                    and current.get("conversationId") == topic and runtime["currentSessionKey"] == topic else None
            turn = wait_until(admitted, "original Browser task is admitted", timeout=15)
            admitted_turn = turn_diagnostics(runner, turn)
            require(admitted_turn.get("turnId") == turn["turnId"]
                    and admitted_turn.get("conversationId") == topic and admitted_turn.get("agentId") == agent,
                    "The admitted Browser task belongs to a different Topic or Agent")
            runner.station_readback["browserHandoffIdentity"] = {
                "agentId": agent, "conversationId": topic, "turnId": turn["turnId"],
                "runId": runner.runtime_manifest["runId"], "title": runner.station_agent(agent)["title"],
            }
            question = runner.wait_visible_element("[data-pt-agent-browser-handoff]",
                "real model's durable browser handoff", attributes=("data-pt-agent-browser-handoff",), timeout=90)
            request_id = question["attributes"]["data-pt-agent-browser-handoff"]
            runtime = runner.runtime_snapshot()
            require((runtime.get("operation") or {}).get("turnId") == turn["turnId"]
                    and runtime["currentSessionKey"] == topic,
                    "The browser wait was created outside the original Topic")
            waiting = capture_call(runner, topic, turn["turnId"], request_id)
            runner.station_readback["browserHandoffIdentity"] = {
                "agentId": agent, "conversationId": topic, "turnId": turn["turnId"],
                "requestId": request_id, "runId": runner.runtime_manifest["runId"],
                "title": runner.station_agent(agent)["title"],
            }
            runner.click_visible('[data-pt-agent-browser-control="takeover"]', "take control in the original task")
            runner.wait_visible_element('[data-pt-agent-browser-handoff-state="human"]', "worker holds human control")
            row = next(row for row in browser_station_sessions(runner, topic)
                       if (row.get("handoff") or {}).get("requestId") == request_id)
            require(int(row["leaseVersion"]) == 1 and row["handoff"]["turnId"] == turn["turnId"],
                    "Station did not persist the original task's human lease")
            blocked = runner.invoke_readback_command("browser_fill", {
                **readback, "elementRef": untouched["elements"][0]["ref"], "value": "blocked-agent-value",
            }, expect_error=True)
            require((blocked.get("error") or {}).get("details", {}).get("code") == "BROWSER_HUMAN_TAKEOVER_HELD"
                    and not logins, "Agent wrote to the login form during human control")
            runner.step("reload_durable_browser_wait", runner.refresh_first_turn_native)
            runner.wait_visible_element('[data-pt-agent-browser-handoff-state="human"]', "same human wait after refresh")
            restored = capture_call(runner, topic, turn["turnId"], request_id)
            require(restored["approvalId"] == waiting["approvalId"] and restored["attemptId"] == waiting["attemptId"],
                    "Refresh changed the original decision or attempt")

            # Lost-tab recovery stays inside this same Turn, Topic, device and origin.
            close_browser_tab(runner, topic, tab_id, pending_request=request_id)
            runner.wait_visible_element('[data-pt-agent-browser-handoff-state="lost"]', "original task reports its lost tab")
            absent = runner.invoke_readback_command("browser_snapshot", readback, expect_error=True)
            tab_id = open_browser_tab(runner, url)
            replacement = runner.harness("getBrowserScreenshotBaseline", {"conversationId": topic, "tabId": tab_id})
            readback = {"sessionId": replacement["station"]["sessionId"], "tabId": tab_id}
            runner.click_visible(f'[data-pt-agent-browser-replacement="{tab_id}"]',
                                 "explicitly select this same-site tab in the original task")
            runner.wait_visible_element('[data-pt-agent-browser-handoff-state="human"]', "replacement is held by the user")
            snapshot = runner.invoke_readback_command("browser_snapshot", readback)
            runner.station_readback["browserHandoffLoginElements"] = snapshot["elements"]
            controls = {el["inputType"]: el for el in snapshot["elements"] if el["tag"] == "input"}
            submit = next(el for el in snapshot["elements"] if el["tag"] == "button")
            frame = wait_until(lambda: display_frame(runner, START_RGB), "live same-site replacement login frame", timeout=15)
            runner.screenshots["handoff-human-login"] = runner.driver.get_screenshot_as_png()
            for kind, value in (("text", "native-test"), ("password", password)):
                click_page_control(runner, frame, controls[kind])
                name = "user" if kind == "text" else "password"
                wait_until(lambda: f"focus:{name}" in runner.invoke_readback_command(
                    "browser_snapshot", readback,
                )["text"], f"native Dock pointer focuses {name}", timeout=5)
                enter_browser_login_input(runner, readback, name, value)
                wait_until(lambda: f"input:{name}:{len(value)}" in runner.invoke_readback_command(
                    "browser_snapshot", readback,
                )["text"], f"native Dock keyboard completes {name} input", timeout=5)
            hidden = runner.invoke_readback_command("browser_snapshot", readback)
            require(password not in json.dumps(hidden), "The worker exposed a typed password in its observation")
            click_page_control(runner, frame, submit)
            wait_until(lambda: logins, "native user credentials reach the real site", timeout=15)
            require(logins == [True], "The native login did not succeed exactly once")
            wait_until(lambda: path + "/visual.png" in fetched, "authenticated tab loads the visual-only image", timeout=15)
            wait_until(lambda: display_frame(runner, ready_rgb), "Dock displays the authenticated page", timeout=15)
            runner.screenshots["handoff-signed-in-before-return"] = runner.driver.get_screenshot_as_png()
            signed_in = runner.invoke_readback_command("browser_snapshot", readback)
            require(code not in json.dumps(signed_in), "The code leaked through page text before the new screenshot")
            runner.click_visible('[data-pt-agent-browser-control="return"]', "return this browser to the original task")

            def completed() -> dict[str, Any] | None:
                current = runner.runtime_snapshot().get("operation") or {}
                return current if current.get("turnId") == turn["turnId"] and current.get("status") == "completed" else None
            turn = wait_until(completed, "same task completes from its new signed-in screenshot", timeout=180)
            replay = turn_diagnostics(runner, turn)
            rows = [row for row in provider.snapshot()[offset:] if row["stream"] and not row["followUpRequest"]]
            outcome = runner.invoke_readback_command("browser_snapshot", readback)
            require(submissions == [code] and logins == [True] and "Verification succeeded" in outcome["text"]
                    and outcome["tab"]["tabId"] == tab_id and outcome["tab"]["url"] == url,
                    "The real model did not finish the original task in the returned authenticated tab")
            returned = capture_call(runner, topic, turn["turnId"], request_id)
            browser_calls = [call for call in replay["toolCalls"] if call["toolName"].startswith("browser_")]
            require(browser_calls and browser_calls[0]["toolName"] == "browser_screenshot"
                    and returned["attemptId"] == waiting["attemptId"],
                    "The original attempt did not take a fresh screenshot before its page actions")
            artifacts = runner.harness("getWorkspaceArtifactEvidence", {
                "conversationId": topic, "turnId": turn["turnId"], "includeReadScope": True,
            })
            image_inputs = [item for row in rows for item in row.get("imageInputs", [])]
            require(rows and not rows[0].get("imageInputs") and image_inputs and artifacts["artifacts"],
                    "The resumed model did not receive a fresh original image")
            for row in rows:
                require(row.get("liveUpstream") and row.get("upstreamStatus") == 200
                        and password not in json.dumps(row.get("nonImageInputs")),
                        "A scripted response or page credential entered the model conversation")
            before_image = []
            for row in rows:
                before_image.append(row.get("nonImageInputs"))
                if row.get("imageInputs"):
                    break
            require(code not in json.dumps(before_image), "The model received the visual-only code before its image")
            for artifact, scope in zip(artifacts["artifacts"], artifacts["readScopes"], strict=True):
                preview = runner.invoke_readback_command("agent_turn_artifact_preview", scope)
                png = base64.b64decode(preview["base64"], validate=True)
                require(artifact["browserSource"]["browserSessionId"] == readback["sessionId"]
                        and artifact["browserSource"]["tabId"] == tab_id
                        and any(item["sha256"] == hashlib.sha256(png).hexdigest()
                                and item["byteSize"] == len(png)
                                and item["precedingToolCallIds"][-1] == artifact["toolCallId"] for item in image_inputs),
                        "The vendor image differs from the returned tab's signed original PNG")
                runner.screenshots[f'handoff-original-{artifact["artifactId"]}'] = png
            meta = browser_control_metadata(runner, readback, inspect=True)
            duplicate = browser_control_metadata(runner, {
                **readback, "conversationId": topic, "requestId": request_id, "action": "return",
                "expectedLeaseVersion": int(meta["leaseVersion"]) - 1,
            })
            stale = runner.invoke_readback_command("browser_fill", {
                **readback, "elementRef": outcome["elements"][0]["ref"], "value": "stale-agent-value",
                "expectedLeaseVersion": 0,
            }, expect_error=True)
            require(duplicate["leaseVersion"] == meta["leaseVersion"]
                    and (stale.get("error") or {}).get("details", {}).get("code") == "BROWSER_CONTROL_LEASE_STALE"
                    and submissions == [code], "Duplicate return or an old lease replayed a page effect")
            runner.station_readback["browserHandoff"] = {
                "topicId": topic, "turnId": turn["turnId"], "attemptId": waiting["attemptId"],
                "originalSessionId": original_session, **readback, "requestId": request_id,
                "waiting": waiting, "restored": restored, "returned": returned,
                "humanWriteBlocked": blocked, "closedSessionRejected": absent,
                "replacementSelected": True, "nativeLoginAccepted": logins, "serverSubmissions": submissions,
                "providerId": "ark", "modelId": model_id, "providerRequests": rows,
                "turnReplay": replay, "artifacts": artifacts, "outcomePage": outcome,
                "duplicateReturn": duplicate, "staleLeaseRejected": stale,
            }
            runner.screenshots["handoff-resumed-outcome"] = runner.driver.get_screenshot_as_png()
            runner.assertions.extend([
                {"id": "U24-human-login-return-original-task-live-vision", "status": "pass"},
                {"id": "U24-lost-tab-explicit-same-origin-replacement", "status": "pass"},
                {"id": "U24-duplicate-return-and-old-lease-fenced", "status": "pass"},
            ])
    except Exception as error:
        runner.journey_evidence["browserHandoffFirstFailure"] = str(error)
        collect_browser_handoff_failure(runner, turn)
        raise
    finally:
        primary = sys.exception()
        cleanup_errors: list[Exception] = []
        def cleanup(key: str, action: Any) -> None:
            try:
                action()
            except Exception as error:
                cleanup_errors.append(error)
                runner.station_readback.setdefault("browserHandoffCleanupErrors", []).append({
                    "action": key, "type": type(error).__name__, "error": str(error),
                })

        runner.station_readback.setdefault("browserHandoff", {}).update({
            "nativeLoginAccepted": logins,
            "nativeLoginDiagnostics": login_diagnostics,
            "serverSubmissions": submissions,
        })
        handoff = runner.station_readback["browserHandoff"]
        cleanup("provider-readback", lambda: handoff.update(providerRequests=provider.snapshot()[offset:]))
        cleanup("runtime-readback", lambda: handoff.update(operation=runner.runtime_snapshot().get("operation")))
        cleanup("upstream-reset", lambda: setattr(provider.server, "live_upstream_url", None))
        cleanup("original-task", lambda: cleanup_browser_handoff_task(runner, agent, topic, turn, request_id))
        if tab_id:
            cleanup("original-tab", lambda: close_browser_tab(runner, topic, tab_id))
        cleanup("site-shutdown", server.shutdown)
        cleanup("site-close", server.server_close)
        cleanup("site-worker-join", lambda: worker.join(timeout=5))
        cleanup("site-worker-stopped", lambda: require(
            not worker.is_alive(), "The isolated handoff/login site did not stop"))
        if cleanup_errors:
            if primary is not None:
                for error in cleanup_errors:
                    primary.add_note(f"Browser handoff cleanup: {type(error).__name__}: {error}")
            else:
                raise ExceptionGroup("Browser handoff cleanup failed", cleanup_errors)


def collect_browser_handoff_failure(runner: AgentNativeJourney, turn: dict[str, Any] | None) -> None:
    """Attempt each observation without replacing the original Journey failure."""
    observations = [
        (runner.station_readback, "browserHandoffFailureSnapshot", runner.runtime_snapshot),
        (runner.dom_evidence, "browserHandoffFailure", lambda: runner.driver.execute_script("""
          const selectors = [
            '[data-pt-agent-browser-handoff]', '[data-pt-agent-message-id]',
            '[data-pt-agent-ordered-reading]', '[data-pt-agent-tool-call]',
          ];
          return {
            viewport: { width: innerWidth, height: innerHeight },
            elements: selectors.flatMap(selector => Array.from(document.querySelectorAll(selector)).map(el => {
              const rect = el.getBoundingClientRect();
              const style = getComputedStyle(el);
              return { selector, attributes: Object.fromEntries(Array.from(el.attributes)
                .filter(attr => attr.name.startsWith('data-pt-')).map(attr => [attr.name, attr.value])),
                rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
                display: style.display, visibility: style.visibility, opacity: style.opacity };
            })),
            scroll: Array.from(document.querySelectorAll('div')).filter(el =>
              el.scrollHeight > el.clientHeight && ['auto', 'scroll'].includes(getComputedStyle(el).overflowY))
              .map(el => ({ className: el.className, top: el.scrollTop,
                height: el.clientHeight, contentHeight: el.scrollHeight })),
          };
        """)),
        (runner.screenshots, "handoff-first-failure-before-cleanup", runner.driver.get_screenshot_as_png),
    ]
    if turn:
        observations.insert(1, (runner.station_readback, "browserHandoffFailureTurn",
                               lambda: turn_diagnostics(runner, turn)))
    errors = []
    for target, key, observe in observations:
        try:
            target[key] = observe()
        except Exception as error:
            target.pop(key, None)
            errors.append({"readback": key, "type": type(error).__name__, "error": str(error)})
    runner.station_readback["browserHandoffDiagnosticErrors"] = errors


def cleanup_browser_handoff_task(
    runner: AgentNativeJourney, agent: str, topic: str,
    turn: dict[str, Any] | None, request_id: str | None,
) -> None:
    if not turn:
        return
    require(turn.get("conversationId") == topic, "Failed Browser cleanup lost its owned original Turn")
    original = turn_diagnostics(runner, turn)
    require(original.get("agentId") == agent and original.get("turnId") == turn["turnId"]
            and original.get("conversationId") == topic, "Failed Browser cleanup found a different task owner")
    if original.get("status") in {11, 12, 13, 14}:
        return
    try:
        current = runner.runtime_snapshot().get("operation") or {}
        require(request_id is not None and current.get("turnId") == turn["turnId"],
                "No original Browser wait is available for an end decision")
        runner.click_visible(
            f'[data-pt-agent-browser-handoff="{request_id}"] [data-pt-agent-browser-control="end"]',
            "end only this failed test's pending task")
        wait_until(lambda: turn_diagnostics(runner, turn).get("status") in {11, 12, 13, 14},
                   "original task settles after its explicit end decision", timeout=20)
    except Exception as error:
        runner.station_readback["browserHandoffCleanupDecisionError"] = str(error)
        cancel_browser_fixture_turn(runner, turn["turnId"])
        wait_until(lambda: turn_diagnostics(runner, turn).get("status") in {11, 12, 13, 14},
                   "failed owned Browser task cancelled through the original owner", timeout=20)
