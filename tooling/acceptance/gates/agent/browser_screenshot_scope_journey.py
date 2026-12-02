"""U22: original signed screenshot, safe preview, device/Station recovery and native Save."""

from __future__ import annotations

import base64
import hashlib
import io
import json
import os
import secrets
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from PIL import Image, ImageDraw, ImageFont
from urllib.parse import parse_qs

from tooling.acceptance.gates.agent.browser_dock_fixture import (
    admit_browser_topic, close_browser_tab, open_browser_tab, send_browser_topic_turn,
)
from tooling.acceptance.gates.agent.mcp_binding_revocation_journey import inventory
from tooling.acceptance.gates.agent.chat_topic_scenarios import row_selector, select_topic
from tooling.acceptance.gates.agent.native_agent_runner import AgentNativeJourney, require, wait_until
from tooling.acceptance.gates.agent.workspace_stop_journey import turn_diagnostics
from tooling.acceptance.gates.agent.workspace_artifact_journey import ARTIFACT_VIEW, _save_download


def run_browser_screenshot_scope(runner: AgentNativeJourney) -> None:
    marker = secrets.token_hex(5)
    page_path = f"/u22-{marker}"
    page_title = f"U22 Screenshot {marker}"
    rgb = (21, 91, 147)
    body = f"""<!doctype html><html lang="en"><title>{page_title}</title>
    <style>html{{background:rgb{rgb};color:white}} h1{{padding:40px;font:32px sans-serif}}</style>
    <h1>{page_title}</h1></html>""".encode()
    visited = []

    class FixturePage(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            if self.path != page_path:
                self.send_error(404)
                return
            visited.append(self.path)
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *_args: object) -> None:
            pass

    with ThreadingHTTPServer(("127.0.0.1", 0), FixturePage) as server:
        worker = Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            test_browser(runner, f"http://127.0.0.1:{server.server_port}{page_path}",
                         page_path, page_title, rgb, visited)
        finally:
            server.shutdown()
            worker.join(timeout=5)
            require(not worker.is_alive(), "The scoped Browser test page did not stop")


def test_browser(
    runner: AgentNativeJourney, url: str, page_path: str, title: str, rgb: tuple[int, int, int],
    visited: list[str],
) -> None:
    agent, topic = admit_browser_topic(runner)
    provider = runner.minimum_provider_fixture
    tab_id = open_browser_tab(runner, url)
    tab_closed = False
    try:
        wait_until(lambda: page_path in visited, "Chromium requested our isolated page", timeout=20)
        shot = runner.step("capture_raw_png", lambda: runner.harness(
            "getBrowserScreenshotBaseline", {"conversationId": topic, "tabId": tab_id},
        ))
        data = base64.b64decode(shot["image"]["dataB64"], validate=True)
        with Image.open(io.BytesIO(data)) as png:
            dimensions = [png.width, png.height]
            pixel = png.convert("RGB").getpixel((png.width - 10, png.height - 10))
            png_format = png.format
        session_id = shot["station"]["sessionId"]
        runner.station_readback["nativeBrowser"] = {
            "topicId": topic, "sessionId": session_id, "tabId": tab_id,
            "dimensions": dimensions, "mime": shot["image"]["mime"],
            "format": png_format, "sampledRgb": pixel,
            "tabMatches": shot["tab"]["url"] == url and shot["tab"]["title"] == title,
            "byteSize": len(data), "sha256": hashlib.sha256(data).hexdigest(),
        }
        runner.screenshots["isolated-page-actual-png"] = data
        require(png_format == "PNG" and shot["image"]["mime"] == "image/png" and pixel == rgb,
                "Raw PNG does not contain the known fixture pixels")
        require(runner.station_readback["nativeBrowser"]["tabMatches"],
                "Captured PNG metadata does not match the exact registered browser tab")
        authority = inventory(runner, agent)
        manifests = [{"version": row["version"], "sourceInstanceId": row["sourceInstanceId"]}
                     for row in authority["manifests"]
                     if row["capabilityId"] == "browser.observe" and not row.get("retiredAt")]
        bindings = [{"bindingId": row["bindingId"], "enabled": row["enabled"]}
                    for row in authority["bindings"]
                    if row["capabilityId"] == "browser.observe" and not row.get("tombstonedAt")]
        caps = runner.harness("debugCapabilitySnapshot")["station"]["sessions"]
        browser_advertised = any(
            row.get("ptid") == runner.actor_ptid and row.get("device_id") == shot["station"]["deviceId"]
            and any(cap["capability_id"] == "browser.observe" for cap in row.get("typed_capabilities", []))
            for row in caps
        )
        offset = len(provider.snapshot())
        probe = runner.step("ask_agent_for_browser_screenshot", lambda: send_browser_topic_turn(runner,
            "Capture the page currently open in the Browser Dock and give me the screenshot.",
        ))
        actual = [row for row in provider.snapshot()[offset:]
                  if row["stream"] and not row["followUpRequest"]]
        artifacts = runner.harness("getWorkspaceArtifactEvidence", {
            "conversationId": topic, "turnId": probe["turnId"],
        })
        replay = turn_diagnostics(runner, probe)
        tool_calls = [row["toolName"] for row in replay.get("toolCalls", [])]
        runner.station_readback["screenshotRequest"] = {
            "turnId": probe["turnId"], "topicId": probe["conversationId"], "providerRequests": len(actual),
            "offeredTools": actual[0]["toolNames"] if actual else [], "stationToolCalls": tool_calls,
            "browserAdvertised": browser_advertised, "browserManifests": manifests,
            "browserBindings": bindings, "turnArtifacts": artifacts,
        }
        runner.dom_evidence["browserDock"] = runner.driver.execute_script("""
          const viewport = document.querySelector('[data-pt-browser-frame]');
          const image = viewport?.querySelector('[data-pt-browser-frame-img]');
          return {
            present: !!viewport,
            viewportWidth: viewport?.clientWidth ?? 0,
            viewportHeight: viewport?.clientHeight ?? 0,
            frameLoaded: !!image?.naturalWidth,
          };
        """)
        runner.screenshots["browser-workbench-no-turn-artifact"] = runner.driver.get_screenshot_as_png()
        require(probe["conversationId"] == topic and replay["turnId"] == probe["turnId"]
                and replay["conversationId"] == topic and len(actual) == 1
                and "browser_screenshot" not in actual[0]["toolNames"] and tool_calls == []
                and artifacts["artifacts"] == [] and browser_advertised and manifests
                and not any(row["enabled"] for row in bindings),
                "Current Browser ToolCall availability changed; inspect the actual configured capability")
        runner.assertions.append({"id": "U22-browser-png-boundary-baseline", "status": "pass"})
        scope, png, managed_path = verify_signed_screenshot(
            runner, agent, topic, session_id, tab_id, rgb,
        )
        runner.click_visible("[data-pt-agent-portal-close]", "close the PNG preview before returning to Browser")
        runner.step("close_original_browser_session", lambda: close_browser_tab(runner, topic, tab_id))
        tab_closed = True
        verify_retained_original(runner, agent, topic, scope, png, managed_path)
        if os.environ.get("PT_U23_REAL_VISION") == "1":
            run_real_browser_vision(runner, agent, topic)
        if os.environ.get("PT_U23_IMAGE_FAILURES") == "1":
            verify_browser_image_failures(runner, topic, url)
    finally:
        if not tab_closed:
            close_browser_tab(runner, topic, tab_id)


def verify_signed_screenshot(
    runner: AgentNativeJourney, agent: str, topic: str, session_id: str, tab_id: str,
    rgb: tuple[int, int, int],
) -> tuple[dict, bytes, Path]:
    bindings = runner.harness("prepareWorkspaceArtifactFixture", {
        "agentId": agent, "includeWrite": False, "includeBrowserScreenshot": True,
    })
    require(len(bindings) == 1 and bindings[0]["capabilityId"] == "browser.observe"
            and bindings[0]["enabled"], "Screenshot must have exactly its browser binding")
    require(not any(row["enabled"] and row["capabilityId"] in {"filesystem.write", "filesystem.edit"}
                    for row in inventory(runner, agent)["bindings"] if not row.get("tombstonedAt")),
            "Screenshot must not receive filesystem write authority")
    provider = runner.minimum_provider_fixture
    provider.server.terminal_only = False
    provider.server.tool_name = "browser_screenshot"
    provider.server.tool_arguments = {"session_id": session_id, "tab_id": tab_id}
    provider.server.selected_tool_name = ""
    offset = len(provider.snapshot())
    try:
        turn = runner.step("signed_browser_screenshot", lambda: send_browser_topic_turn(
            runner, "Capture this exact open browser page as a screenshot artifact.",
        ))
    finally:
        runner.station_readback["signedScreenshotDispatch"] = {
            "providerRequests": provider.snapshot()[offset:],
            "operation": runner.runtime_snapshot().get("operation"),
        }

    def original_artifact() -> dict | None:
        evidence = runner.harness("getWorkspaceArtifactEvidence", {
            "conversationId": topic, "turnId": turn["turnId"], "includeReadScope": True,
        })
        return evidence if len(evidence["artifacts"]) == 1 else None

    evidence = wait_until(original_artifact, "one original screenshot receipt persisted")
    artifact, = evidence["artifacts"]
    scope, = evidence["readScopes"]
    source = artifact["browserSource"]
    replay = turn_diagnostics(runner, turn)
    calls = replay.get("toolCalls", [])
    require(len(calls) == 1 and calls[0]["toolName"] == "browser_screenshot"
            and artifact["toolCallId"] == calls[0]["toolCallId"]
            and source["conversationId"] == topic and source["turnId"] == turn["turnId"]
            and source["browserSessionId"] == session_id and source["tabId"] == tab_id
            and source["attemptId"] and source["capabilitySessionId"]
            and source["deviceId"] == artifact["locator"]["clientDeviceId"]
            and artifact["mimeType"] == "image/png" and not artifact.get("changeType")
            and not artifact.get("unifiedDiff"),
            "Original screenshot source does not match its signed browser receipt")
    rows = provider.snapshot()[offset:]
    require(any("browser_screenshot" in row["toolNames"] for row in rows)
            and not any("data:image" in json.dumps(row) for row in rows),
            "Fixture diagnostics must keep private PNG bytes out of request metadata")
    artifact_id = artifact["artifactId"]
    row_selector = f'[data-pt-agent-turn-artifact="{artifact_id}"]'
    runner.wait_visible_element(row_selector, "screenshot entry at the original tool result")
    position = runner.driver.execute_script("""
      const rows = [...document.querySelectorAll(arguments[0])];
      return rows.map(row => ({
        kind: row.dataset.ptAgentTurnArtifactKind,
        parent: row.closest('[data-pt-agent-ordered-reading-kind]')?.dataset.ptAgentOrderedReadingKind,
        call: row.closest('[data-pt-agent-ordered-reading-kind]')?.dataset.ptAgentOrderedReadingCall,
      }));
    """, row_selector)
    runner.dom_evidence["originalScreenshotPosition"] = position
    require(position == [{"kind": "image", "parent": "tool_result", "call": artifact["toolCallId"]}],
            "Screenshot entry is duplicated or outside its original ordered tool result")
    runner.click_visible(f'[data-pt-agent-turn-artifact-open="{artifact_id}"]', "open original screenshot")
    runner.wait_visible_element(f'[data-pt-agent-artifact-preview="{artifact_id}"]', "verified PNG preview")
    preview_data = wait_until(lambda: runner.driver.execute_script("""
      const image = document.querySelector(arguments[0]);
      return image?.complete && image.naturalWidth > 0 ? image.src.split(',')[1] : null;
    """, f'[data-pt-agent-artifact-preview="{artifact_id}"]'), "native PNG decoded pixels")
    require(bool(preview_data), "The native screenshot preview has no decoded pixels")
    preview_layout = runner.driver.execute_script("""
      const chat = document.querySelector('[data-pt-agent-chat-frame]');
      const portal = document.querySelector('[data-pt-agent-portal]');
      return {chatWidth: chat?.getBoundingClientRect().width ?? 0,
              portalWidth: portal?.getBoundingClientRect().width ?? 0};
    """)
    require(preview_layout["chatWidth"] >= 400 and preview_layout["portalWidth"] >= 320,
            "Opening the original screenshot squeezed the chat or preview below its usable width")
    runner.dom_evidence["originalScreenshotLayout"] = preview_layout
    png = base64.b64decode(preview_data, validate=True)
    require(len(png) == int(artifact["size"]) and hashlib.sha256(png).hexdigest() == artifact["sha256"],
            "Preview bytes differ from the signed original screenshot")
    with Image.open(io.BytesIO(png)) as image:
        require(image.format == "PNG" and image.convert("RGB").getpixel((image.width - 10, image.height - 10)) == rgb,
                "The signed screenshot does not contain the actual page pixels")
    runner.screenshots["original-screenshot-preview"] = runner.driver.get_screenshot_as_png()
    for name, wrong in [
        ("foreign-topic", {**scope, "conversation_id": "unrelated-topic"}),
        ("forged-source", {**scope, "expected_browser_source": []}),
    ]:
        rejected = runner.invoke_readback_command("agent_turn_artifact_preview", wrong, expect_error=True)
        require(rejected["rejected"], f"Screenshot accepted {name} read scope")
    target = runner.runtime_binding.native_actor_root(runner.client["id"]) / "u22-original.png"
    saved = runner.step("save_original_png", lambda: _save_download(
        runner, target, "original-screenshot-native-save", wait_until,
    ))
    require(saved == png, "Native Save did not preserve exact original PNG bytes")
    binding = runner.runtime_binding
    actor = runner.client["id"]
    managed = binding.find_native_files(
        actor, Path(runner.tauri_driver.storage_root), f"{artifact_id}.png",
    )
    require(len(managed) == 1 and binding.read_native_file(actor, managed[0]) == png,
            "Original managed device PNG was not found")
    managed_path = managed[0]
    station = wait_until(lambda: (
        (found := original_artifact()) and found["artifacts"][0]["locator"].get("stationObjectRef") and found
    ), "receipt automatically linked the original screenshot copy", timeout=35)
    station_scope, = station["readScopes"]
    images = [image for row in rows for image in row.get("imageInputs", [])]
    require(len(images) == 1 and images[0]["sha256"] == hashlib.sha256(png).hexdigest()
            and images[0]["byteSize"] == len(png) and images[0]["role"] == "user"
            and images[0]["precedingToolCallIds"][-1] == artifact["toolCallId"],
            "The next provider request must consume this exact PNG after its matching tool receipt")
    uploaded = runner.harness("uploadBrowserTurnArtifact", station_scope)
    require(uploaded.get("artifactId") == artifact_id
            and uploaded.get("stationObjectRef") == station["artifacts"][0]["locator"]["stationObjectRef"],
            "The original protobuf upload API did not return the same linked screenshot")
    replayed = original_artifact()
    require(replayed["artifacts"][0]["locator"]["stationObjectRef"]
            == station["artifacts"][0]["locator"]["stationObjectRef"],
            "Replayed upload replaced the original Station copy")
    object_ref = station["artifacts"][0]["locator"]["stationObjectRef"]
    with binding.temporarily_remove_native_file(actor, managed_path):
        runner.invoke_readback_command("oss_delete_file", {"key": object_ref})
        try:
            unavailable = runner.invoke_readback_command("agent_turn_artifact_preview", station_scope,
                                                         expect_error=True)
            runner.station_readback["bothCopiesMissingRejection"] = unavailable
            missing_reason = json.dumps(unavailable["error"], ensure_ascii=False)
            require(unavailable["rejected"] and "original screenshot is unavailable" in missing_reason
                    and "capture a new screenshot in this task" in missing_reason,
                    "Missing originals must explain the actual same-task recovery action")
        finally:
            runner.invoke_readback_command("oss_restore_file", {"key": object_ref})
        restored = runner.invoke_readback_command("agent_turn_artifact_preview", station_scope)
        require(base64.b64decode(restored["base64"], validate=True) == png,
                "Owner restore changed the retained Station PNG")
    with binding.temporarily_remove_native_file(actor, managed_path):
        recovered = runner.invoke_readback_command("agent_turn_artifact_preview", station_scope)
        require(base64.b64decode(recovered["base64"], validate=True) == png,
                "Station recovery changed the original PNG")
        saved_station = runner.step("save_station_png", lambda: _save_download(
            runner, binding.native_actor_root(actor) / "u22-station.png", "station-screenshot-native-save", wait_until,
        ))
        require(saved_station == png, "Native Save from Station changed original PNG bytes")
    runner.station_readback["signedScreenshot"] = {
        "artifact": artifact, "stationArtifact": station["artifacts"][0], "toolCalls": calls,
        "sha256": hashlib.sha256(png).hexdigest(), "byteSize": len(png),
        "previewMatches": True, "deviceSaveMatches": True, "stationSaveMatches": True,
        "automaticUploadMatches": True, "replayedUploadRetainsOriginal": True,
        "receiptImageInputs": images, "foreignTopicRejected": True, "forgedSourceRejected": True,
        "bothCopiesMissingRejected": True, "bothCopiesMissingReason": unavailable["error"],
        "stationOriginalRestoredMatches": True,
        "noFilesystemWriteBinding": True, "orderedPosition": position,
        "previewLayout": preview_layout,
    }
    runner.assertions.append({"id": "U22-original-screenshot-byte-chain", "status": "pass"})
    return station_scope, png, managed_path


def verify_retained_original(
    runner: AgentNativeJourney, agent: str, topic: str, scope: dict, png: bytes, managed_path: Path,
) -> None:
    artifact_id = scope["artifact_id"]
    runner.click_visible(f'[data-pt-agent-turn-artifact-open="{artifact_id}"]',
                         "reopen the retained PNG after closing Browser")
    runner.wait_visible_element(f'[data-pt-agent-artifact-preview="{artifact_id}"]',
                                "retained original PNG remains visibly available")
    local = runner.invoke_readback_command("agent_turn_artifact_preview", scope)
    require(base64.b64decode(local["base64"], validate=True) == png,
            "Closing the original Browser discarded or changed its private PNG")
    with runner.runtime_binding.temporarily_remove_native_file(runner.client["id"], managed_path):
        station = runner.invoke_readback_command("agent_turn_artifact_preview", scope)
        require(base64.b64decode(station["base64"], validate=True) == png,
                "Closed Browser original cannot be recovered from its same-account Station copy")
    runner.screenshots["closed-browser-retained-original"] = runner.driver.get_screenshot_as_png()
    runner.click_visible("[data-pt-agent-portal-close]", "close retained preview before switching account")
    runner.assertions.append({"id": "U22-closed-browser-original-retention", "status": "pass"})

    rejections = {}
    try:
        runner.step("switch_to_foreign_screenshot_actor", lambda: runner.switch_topic_isolation_actor(secondary=True))
        runner.step("open_foreign_actor_workspace", lambda: runner.navigate_and_configure(secondary_topic_actor=True))
        require(runner.visible_element_state(row_selector(topic)) is None,
                "The foreign account can see the private screenshot Topic")
        require(runner.visible_element_state(f'[data-pt-agent-artifact-preview="{artifact_id}"]') is None,
                "The previous account's private PNG survived Session teardown")
        for command in ("agent_turn_artifact_preview", "agent_turn_artifact_download", "agent_turn_artifact_upload"):
            rejected = runner.invoke_readback_command(command, scope, expect_error=True)
            require(rejected["rejected"] and rejected.get("error"),
                    f"Foreign account was not explicitly rejected by {command}")
            rejections[command] = rejected
        runner.screenshots["foreign-account-private-original-absent"] = runner.driver.get_screenshot_as_png()
    finally:
        runner.step("restore_screenshot_owner", lambda: runner.switch_topic_isolation_actor(secondary=False))
        runner.navigate_and_configure()
        runner.select_agent_chat(agent)
        select_topic(runner, topic)
    owned = runner.invoke_readback_command("agent_turn_artifact_preview", scope)
    require(base64.b64decode(owned["base64"], validate=True) == png,
            "Account switching changed the retained original screenshot")
    runner.station_readback["retainedScreenshot"] = {
        "closedBrowserDeviceMatches": True, "closedBrowserStationMatches": True,
        "foreignAccountRejections": rejections, "ownerRestoredMatches": True,
        "sha256": hashlib.sha256(png).hexdigest(),
    }
    runner.assertions.append({"id": "U22-foreign-account-private-original", "status": "pass"})


def run_real_browser_vision(runner: AgentNativeJourney, agent: str, topic: str) -> None:
    """The vendor must read pixels, choose a tool and change this same page."""
    from tooling.acceptance.gates.agent.clarification_restore_journey import choose_fixture_model

    code = f"{secrets.randbelow(900000) + 100000}"
    image = Image.new("RGB", (360, 120), "white")
    font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 64)
    ImageDraw.Draw(image).text((35, 20), code, font=font, fill="black")
    encoded_image = io.BytesIO()
    image.save(encoded_image, format="PNG")
    visual_png = encoded_image.getvalue()
    path = "/vision-" + secrets.token_hex(8)
    body = f"""<!doctype html><html lang="en"><title>Visual verification</title>
    <style>body{{margin:16px;font:18px sans-serif}}canvas{{max-width:100%}}
    input,button{{display:block;margin:16px 0;padding:12px;font:18px sans-serif}}</style>
    <h1>Visual verification</h1>
    <canvas id="challenge" width="360" height="120" aria-label="Visual confirmation challenge"></canvas>
    <form><label>Confirmation code<input name="code" aria-label="Confirmation code"></label>
    <button type="submit">Verify code</button></form><p id="outcome">Waiting for verification</p>
    <script>const picture=new Image();picture.onload=()=>document.getElementById('challenge')
    .getContext('2d').drawImage(picture,0,0);picture.src='{path}/visual.png';
    document.querySelector('form').onsubmit=async event=>{{event.preventDefault();
    const response=await fetch('{path}/submit',{{method:'POST',body:new URLSearchParams(new FormData(event.target))}});
    const result=await response.json();document.getElementById('outcome').textContent=
    result.verified?'Verification succeeded':'Verification failed';}};</script></html>""".encode()
    require(code not in body.decode(), "The random marker leaked into the page source")
    submissions = []
    fetched = []

    class VisionPage(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            content = body if self.path == path else visual_png if self.path == path + "/visual.png" else None
            if content is None:
                self.send_error(404)
                return
            fetched.append(self.path)
            self.send_response(200)
            self.send_header("Content-Type", "image/png" if self.path.endswith(".png") else "text/html")
            self.send_header("Content-Length", str(len(content)))
            self.end_headers()
            self.wfile.write(content)

        def do_POST(self) -> None:
            if self.path != path + "/submit":
                self.send_error(404)
                return
            value = parse_qs(self.rfile.read(int(self.headers.get("Content-Length", "0"))).decode()).get("code", [""])[0]
            submissions.append(value)
            response = json.dumps({"verified": value == code}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(response)))
            self.end_headers()
            self.wfile.write(response)

        def log_message(self, *_args: object) -> None:
            pass

    provider = runner.minimum_provider_fixture
    original = runner.dashboard.api("provider/get", {"provider_id": "ark"})["provider"]
    model_id = "ep-20260623145021-n4xdm"
    require(original["base_url"].startswith("https://"), "The live vendor endpoint is not configured")
    runner.harness("prepareWorkspaceArtifactFixture", {
        "agentId": agent, "includeWrite": False, "includeBrowserInteract": True,
    })
    server = ThreadingHTTPServer(("127.0.0.1", 0), VisionPage)
    worker = Thread(target=server.serve_forever, daemon=True)
    worker.start()
    tab_id = None
    turn = None
    offset = len(provider.snapshot())
    try:
        url = f"http://127.0.0.1:{server.server_port}{path}"
        tab_id = open_browser_tab(runner, url)
        wait_until(lambda: path + "/visual.png" in fetched, "the same tab loads the visual-only challenge", timeout=15)
        baseline = runner.harness("getBrowserScreenshotBaseline", {"conversationId": topic, "tabId": tab_id})
        session_id = baseline["station"]["sessionId"]
        readback = {"sessionId": session_id, "tabId": tab_id}
        untouched = runner.invoke_readback_command("browser_snapshot", readback)
        require(code not in json.dumps(untouched) and code not in url,
                "The marker leaked through URL, elements or page text")
        provider.server.live_upstream_url = original["base_url"]
        endpoint = runner.dashboard.api("provider/get", {
            "provider_id": f"profile-fixture-{runner.runtime_manifest['runId'].lower()}",
        })["provider"]["base_url"]
        with runner.dashboard.live_image_model_probe("ark", model_id, endpoint) as selected:
            runner.harness("reconcileChatSuiteModelProjection")
            choose_fixture_model(runner, selected)
            turn = runner.step("real_model_reads_pixels_and_submits", lambda: send_browser_topic_turn(
                runner,
                f"On the existing browser session {session_id}, tab {tab_id}, complete visual verification. "
                "First use browser_snapshot to learn element refs, then browser_screenshot to see the canvas. "
                "Read the six-digit code from that image, use browser_fill to enter it in Confirmation code, "
                "then browser_click to press Verify code. Keep this same tab. Use one browser tool at a time, "
                "refresh snapshot refs after actions if needed. Check the page for Verification succeeded "
                "and finish. The code is visible only in the screenshot; never guess it.",
                timeout=180,
            ))
        rows = [row for row in provider.snapshot()[offset:] if row["stream"] and not row["followUpRequest"]]
        replay = turn_diagnostics(runner, turn)
        artifacts = runner.harness("getWorkspaceArtifactEvidence", {
            "conversationId": topic, "turnId": turn["turnId"], "includeReadScope": True,
        })
        outcome = runner.invoke_readback_command("browser_snapshot", readback)
        runner.station_readback["realBrowserVision"] = {
            "providerId": "ark", "modelId": model_id, "candidateImageDeclaration": True,
            "configurationRestored": True, "topicId": topic, "sessionId": session_id, "tabId": tab_id,
            "providerRequests": rows, "turnReplay": replay, "artifacts": artifacts,
            "originalPage": untouched, "outcomePage": outcome, "serverSubmissions": submissions,
            "visualMarkerSha256": hashlib.sha256(code.encode()).hexdigest(),
        }
        runner.screenshots["real-vision-browser-outcome"] = runner.driver.get_screenshot_as_png()
        require(rows and not rows[0].get("imageInputs"), "An old screenshot entered the new turn")
        before_image = []
        for row in rows:
            require(row.get("liveUpstream") and row.get("upstreamStatus") == 200,
                    "The response did not come from the configured live model")
            before_image.append(row["nonImageInputs"])
            if row.get("imageInputs"):
                break
        require(code not in json.dumps(before_image), "The marker leaked before the model received its image")
        require(submissions == [code] and outcome["tab"]["tabId"] == tab_id
                and outcome["tab"]["url"] == url and "Verification succeeded" in outcome["text"],
                "The live model did not complete the one same-tab server-verified action")
        image_inputs = [item for row in rows for item in row.get("imageInputs", [])]
        require(image_inputs and artifacts["artifacts"], "The live model received no original screenshot")
        for artifact, scope in zip(artifacts["artifacts"], artifacts["readScopes"], strict=True):
            require(artifact["browserSource"]["tabId"] == tab_id
                    and artifact["browserSource"]["browserSessionId"] == session_id,
                    "The live observation came from a different page")
            preview = runner.invoke_readback_command("agent_turn_artifact_preview", scope)
            png = base64.b64decode(preview["base64"], validate=True)
            require(any(item["sha256"] == hashlib.sha256(png).hexdigest()
                        and item["byteSize"] == len(png)
                        and item["precedingToolCallIds"][-1] == artifact["toolCallId"] for item in image_inputs),
                    "The vendor's image input did not match the original signed screenshot")
            runner.screenshots[f'real-vision-original-{artifact["artifactId"]}'] = png
        runner.assertions.append({"id": "U23-live-model-image-action-same-tab", "status": "pass"})
    finally:
        runner.station_readback.setdefault("realBrowserVision", {}).update({
            "providerRequests": provider.snapshot()[offset:],
            "serverSubmissions": submissions,
            "operation": runner.runtime_snapshot().get("operation"),
        })
        provider.server.live_upstream_url = None
        try:
            if tab_id:
                close_browser_tab(runner, topic, tab_id)
        finally:
            server.shutdown()
            server.server_close()
            worker.join(timeout=5)
            require(not worker.is_alive(), "The visual-only page server did not stop")


def verify_browser_image_failures(runner: AgentNativeJourney, topic: str, url: str) -> None:
    """Real screenshot receipts survive a model denial without leaking to later input."""
    from tooling.acceptance.gates.agent.clarification_restore_journey import choose_fixture_model

    provider = runner.minimum_provider_fixture
    provider_id = f"profile-fixture-{runner.runtime_manifest['runId'].lower()}"
    model_id = "profile-prompt"
    models = runner.dashboard.api("model/list", {"provider_id": provider_id})["models"]
    matches = [row for row in models if row.get("model_id") == model_id]
    require(len(matches) == 1, "Image denial needs the exact Suite-owned model")
    original = matches[0]
    original_caps = original["capabilities"]
    denied_caps = {**original_caps, "flags": {**original_caps.get("flags", {}), "image-input": False}}
    selected = {"providerId": provider_id, "modelId": model_id, "displayName": original["display_name"]}
    tab_id = None
    try:
        runner.dashboard.api("model/update", {
            "provider_id": provider_id, "model_id": model_id, "version": original["version"],
            "capabilities": denied_caps,
        })
        runner.harness("reconcileChatSuiteModelProjection")
        runner.click_visible("[data-pt-agent-session-start]", "create the image-denial scenario Topic")
        choose_fixture_model(runner, selected)
        provider.server.terminal_only = True
        initial = send_browser_topic_turn(
            runner, "Prepare this independent text-only Topic for screenshot capability checking.",
        )
        require(initial["conversationId"] != topic,
                "Image denial must start with its own namespaced Topic, not historical tool results")
        topic = initial["conversationId"]
        tab_id = open_browser_tab(runner, url)
        baseline = runner.harness("getBrowserScreenshotBaseline", {"conversationId": topic, "tabId": tab_id})
        provider.server.terminal_only = False
        provider.server.tool_name = "browser_screenshot"
        provider.server.selected_tool_name = ""
        provider.server.tool_arguments = {"session_id": baseline["station"]["sessionId"], "tab_id": tab_id}
        offset = len(provider.snapshot())
        prior = (runner.runtime_snapshot().get("operation") or {}).get("turnId")
        runner.set_input_value("[data-pt-agent-composer-input]",
                               "Capture this current page; report any unsupported image capability.",
                               "enter the text-only model screenshot request")
        runner.click_visible("[data-pt-agent-composer-send]", "request an image on the declared text-only model")

        def rejected_turn() -> dict[str, Any] | None:
            current = runner.runtime_snapshot().get("operation") or {}
            return current if current.get("turnId") != prior and current.get("status") in {
                "failed", "completed", "cancelled",
            } else None

        turn = wait_until(rejected_turn, "original screenshot continuation reports its image capability denial", timeout=45)
        replay = turn_diagnostics(runner, turn)
        artifacts = runner.harness("getWorkspaceArtifactEvidence", {
            "conversationId": topic, "turnId": turn["turnId"], "includeReadScope": True,
        })
        rows = [row for row in provider.snapshot()[offset:] if row["stream"] and not row["followUpRequest"]]
        text = runner.driver.execute_script("return document.body.innerText;")
        runner.station_readback["browserImageUnsupported"] = {
            "modelBefore": original, "declaredCapabilities": denied_caps,
            "turn": turn, "turnReplay": replay, "artifacts": artifacts,
            "providerRequests": rows, "visibleText": text,
        }
        runner.screenshots["unsupported-image-retained-original"] = runner.driver.get_screenshot_as_png()
        require(turn["status"] == "failed" and len(rows) == 1 and not rows[0].get("imageInputs")
                and "select an image-capable model" in text,
                "Unsupported model received image input or hid its actual recovery reason")
        require(len(artifacts["artifacts"]) == 1 and len(artifacts["readScopes"]) == 1
                and len(replay["toolCalls"]) == 1 and replay["toolCalls"][0]["toolName"] == "browser_screenshot"
                and artifacts["artifacts"][0]["toolCallId"] == replay["toolCalls"][0]["toolCallId"],
                "Image capability rejection lost the original successful screenshot receipt")
        artifact = artifacts["artifacts"][0]
        scope = artifacts["readScopes"][0]
        preview = runner.invoke_readback_command("agent_turn_artifact_preview", scope)
        png = base64.b64decode(preview["base64"], validate=True)
        require(hashlib.sha256(png).hexdigest() == artifact["sha256"] and len(png) == int(artifact["size"]),
                "The unsupported model's retained original changed bytes")
        runner.screenshots["unsupported-image-original-png"] = png
        artifact_id = artifact["artifactId"]
        runner.click_visible(f'[data-pt-agent-turn-artifact-open="{artifact_id}"]',
                             "open the original screenshot retained after model rejection")
        displayed = wait_until(lambda: runner.driver.execute_script("""
          const image = document.querySelector(arguments[0]);
          return image?.complete && image.naturalWidth > 0 ? image.src.split(',')[1] : null;
        """, f'[data-pt-agent-artifact-preview="{artifact_id}"]'),
            "the rejected model's retained screenshot displays actual pixels")
        require(base64.b64decode(displayed, validate=True) == png,
                "Native rejection preview differs from the retained original")
        runner.screenshots["unsupported-image-retained-preview"] = runner.driver.get_screenshot_as_png()
        runner.click_visible("[data-pt-agent-portal-close]", "close the retained screenshot preview")
        runner.assertions.append({"id": "U23-unsupported-model-retains-original-and-reason", "status": "pass"})

        provider.server.terminal_only = True
        offset = len(provider.snapshot())
        later = send_browser_topic_turn(runner, "Continue with text only; use no previous screenshot.")
        later_rows = [row for row in provider.snapshot()[offset:] if row["stream"] and not row["followUpRequest"]]
        require(later["conversationId"] == topic and later["turnId"] != turn["turnId"] and later_rows
                and not any(row.get("imageInputs") for row in later_rows),
                "A historical screenshot entered a later Turn on the same Topic")

        runner.click_visible("[data-pt-agent-session-start]", "create a separate native Topic for image scope denial")
        choose_fixture_model(runner, selected)
        offset = len(provider.snapshot())
        foreign = send_browser_topic_turn(runner, "Start an independent text-only task in this new Topic.")
        foreign_rows = [row for row in provider.snapshot()[offset:] if row["stream"] and not row["followUpRequest"]]
        rejected = runner.invoke_readback_command(
            "agent_turn_artifact_preview", {**scope, "conversation_id": foreign["conversationId"]}, expect_error=True,
        )
        require(foreign["conversationId"] != topic and foreign_rows
                and not any(row.get("imageInputs") for row in foreign_rows) and rejected["rejected"],
                "The other Topic received or opened the original Topic's image")
        runner.station_readback["browserHistoricalImageDenied"] = {
            "originalArtifact": artifact, "sameTopicTurn": later, "sameTopicProviderRequests": later_rows,
            "otherTopicTurn": foreign, "otherTopicProviderRequests": foreign_rows,
            "otherTopicReadDenied": rejected,
        }
        runner.screenshots["other-topic-no-original-image"] = runner.driver.get_screenshot_as_png()
        runner.assertions.extend([
            {"id": "U23-historical-image-not-reused-in-later-turn", "status": "pass"},
            {"id": "U23-other-topic-image-input-and-read-denied", "status": "pass"},
        ])
    finally:
        provider.server.terminal_only = True
        current_models = runner.dashboard.api("model/list", {"provider_id": provider_id})["models"]
        current, = [row for row in current_models if row.get("model_id") == model_id]
        if current.get("capabilities") != original_caps:
            require(int(current["version"]) == int(original["version"]) + 1
                    and current.get("capabilities") == denied_caps,
                    "The image-denial fixture model changed outside its owner")
            runner.dashboard.api("model/update", {
                "provider_id": provider_id, "model_id": model_id,
                "version": current["version"], "capabilities": original_caps,
            })
        if tab_id:
            select_topic(runner, topic)
            close_browser_tab(runner, topic, tab_id)
