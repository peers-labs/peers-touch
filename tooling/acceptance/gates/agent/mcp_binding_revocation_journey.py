"""U20: bind one native MCP tool and revoke it while a call is running."""

from __future__ import annotations

import base64
import hashlib
import json
import secrets
import time
from pathlib import Path
from typing import Any

from tooling.acceptance.drivers.native import MouseAction
from tooling.acceptance.drivers.native.element_click import NativeElementClick
from tooling.acceptance.gates.agent.chat_dashboard_session import ChatDashboardSession
from tooling.acceptance.gates.agent.chat_identity_scenarios import click_text
from tooling.acceptance.gates.agent.chat_model_scenarios import settings_section
from tooling.acceptance.gates.agent.chat_profile_scenarios import create_profile, prepare_prompt_fixture
from tooling.acceptance.gates.agent.chat_topic_scenarios import select_topic
from tooling.acceptance.gates.agent.clarification_restore_journey import choose_fixture_model
from tooling.acceptance.gates.agent.native_agent_runner import AgentNativeJourney, REPO_ROOT, require, wait_until
from tooling.acceptance.gates.agent.workspace_stop_journey import launch, turn_diagnostics
from tooling.acceptance.gates.agent.workspace_read_journey import (
    COMPOSER, DESKTOP_OWNER, SEND, _native_code_readback, _read_result,
)
from tooling.acceptance.gates.agent.workspace_artifact_journey import ARTIFACT_VIEW
from tooling.acceptance.gates.agent.mcp_binding_fixture import (
    SAMPLE_AUDIO_DURATION_SECONDS, sample_resources,
)


TOOL = "read_sample_label"


def action(runner: AgentNativeJourney, name: str, description: str) -> None:
    runner.click_visible(f'[data-action-id="{name}"]', description)


def approve_call(runner: AgentNativeJourney, turn: dict[str, Any], waiting: dict[str, Any]) -> None:
    call_id = waiting["toolCallId"]
    item = f'[data-pt-agent-tool-call="{call_id}"]'
    approve = f'{item} [data-pt-agent-tool-decision="approve"]'
    if not runner.visible_element_state(approve):
        runner.click_visible(f"{item} [data-pt-agent-tool-call-toggle]", "inspect the pending MCP call")

    def ready():
        state = runner.visible_element_state(approve, ("disabled", "aria-disabled"))
        runner.dom_evidence[f"mcpApprovalControl-{call_id}"] = state
        return state if (
            state and state["attributes"]["disabled"] is None
            and state["attributes"]["aria-disabled"] != "true"
        ) else None

    wait_until(ready, "the original MCP approval control is enabled", timeout=30)
    runner.screenshots[f"mcp-before-approval-{call_id}"] = runner.driver.get_screenshot_as_png()
    observation_key = f"mcpApprovalInput-{call_id}"
    runner.driver.execute_script(
        """
        const [selector, key] = arguments;
        const observation = {selector, events: []};
        const receive = event => {
          if (observation.events.length >= 12) return;
          const target = event.target instanceof Element ? event.target : null;
          const expected = document.querySelector(selector);
          const rect = expected?.getBoundingClientRect();
          observation.events.push({
            type: event.type, trusted: event.isTrusted,
            x: event.clientX, y: event.clientY,
            tag: target?.tagName ?? null,
            toolCallId: target?.closest('[data-pt-agent-tool-call]')
              ?.getAttribute('data-pt-agent-tool-call') ?? null,
            decision: target?.closest('[data-pt-agent-tool-decision]')
              ?.getAttribute('data-pt-agent-tool-decision') ?? null,
            expectedTarget: !!expected && (target === expected || expected.contains(target)),
            expectedRect: rect ? {
              left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom,
            } : null,
          });
        };
        const types = ['pointerdown', 'pointerup', 'click'];
        for (const type of types) document.addEventListener(type, receive, true);
        window[key] = {observation, receive, types};
        """,
        approve, observation_key,
    )

    def committed():
        replay = turn_diagnostics(runner, turn)
        call = next((row for row in replay.get("toolCalls", []) if row["toolCallId"] == call_id), None)
        runner.station_readback[f"mcpApprovalAfterClick-{call_id}"] = call
        if call and call.get("decisionId"):
            require(call.get("approved") is True
                    and int(call.get("decisionRevision") or 0) == int(waiting.get("decisionRevision") or 0) + 1,
                    "The native approval did not commit the original decision exactly once")
            return call
        require(not call or call.get("status") not in {7, 8, 9, 10},
                "The original MCP request ended without accepting the native approval")
        return None

    try:
        runner.click_visible(approve, "approve exactly the original MCP tool call")
        runner.screenshots[f"mcp-after-approval-click-{call_id}"] = runner.driver.get_screenshot_as_png()
        wait_until(committed, "Station accepts the original native MCP approval", timeout=30)
    finally:
        try:
            runner.dom_evidence[observation_key] = runner.driver.execute_script(
                """
                const key = arguments[0], state = window[key];
                if (!state) return null;
                for (const type of state.types) document.removeEventListener(type, state.receive, true);
                delete window[key];
                return state.observation;
                """,
                observation_key,
            )
        except Exception as error:
            runner.dom_evidence[observation_key] = {"observationError": str(error)}


def connect(runner: AgentNativeJourney, name: str, root: Path, fixture: Path, marker: str) -> dict[str, Any]:
    require(all(row["name"] != name for row in runner.invoke_readback_command("mcp_list_servers")["servers"]),
            "Refusing to replace a pre-existing MCP connection")
    settings_section(runner, "mcp")
    runner.chat_mcp_fixture_names.append(name)
    action(runner, "mcp-import-open", "open native MCP import")
    runner.set_input_value("textarea.sc-mcp-import-area, .sc-mcp-import-area textarea", json.dumps({
        "mcpServers": {name: {
            "command": "/usr/bin/python3", "args": [str(fixture), str(root), marker],
            "executionOwner": "client", "enabled": True,
        }},
    }), "one local read-only MCP server")
    action(runner, "mcp-import-confirm", "import the scoped Desktop MCP connection")
    runner.wait_visible_element(f'[data-pt-mcp-server="{name}"]', "owned MCP card")
    action(runner, f"mcp-test-{name}", "test the actual Desktop stdio connection")

    def ready() -> dict[str, Any] | None:
        server = runner.invoke_readback_command("mcp_get_server", {"name": name})
        require(server.get("executionOwner") == "client", "Fixture must never start on Station")
        return server if server.get("status") == "connected" and len(server.get("tools") or []) == 1 else None

    server = wait_until(ready, "Station's exact connected MCP descriptor", timeout=60)
    tool = server["tools"][0]
    require(tool["name"] == TOOL and tool["inputSchema"]["properties"]["sample"]["enum"] == [marker]
            and tool["providerToolName"] and tool["capabilityId"] and tool["capabilityVersion"],
            "The real tool descriptor did not match the stdio server schema")
    runner.screenshots["connected-mcp"] = runner.driver.get_screenshot_as_png()
    return server


def open_extensions(runner: AgentNativeJourney, agent: str) -> None:
    runner.click_primary_navigation("agent", "open Agent")
    runner.select_agent_chat(agent)
    runner.click_visible("[data-pt-agent-topic-profile]", "open the bound Agent Profile")
    runner.wait_visible_element(runner.lifecycle_selector("profile", agent_id=agent), "owned Agent Profile")
    labels = json.loads((REPO_ROOT / "packages/locales/en/agent.json").read_text())
    click_text(runner, '[data-pt-agent-profile-editor] [role="tab"]', labels["agent.profile.tab.extensions"])


def inventory(runner: AgentNativeJourney, agent: str) -> dict[str, Any]:
    return runner.harness("getChatSuiteCapabilityInventory", {"agentId": agent})


def binding_for(runner: AgentNativeJourney, agent: str, tool: dict[str, str]) -> dict[str, Any] | None:
    return next((row for row in inventory(runner, agent)["bindings"]
                 if row["capabilityId"] == tool["capabilityId"]
                 and row["capabilityVersion"] == tool["capabilityVersion"]
                 and not row.get("tombstonedAt")), None)


def bind(runner: AgentNativeJourney, agent: str, tool: dict[str, str]) -> dict[str, Any]:
    runner.harness("reconcileChatSuiteCapabilityProjection")
    open_extensions(runner, agent)
    manifest = next((row for row in inventory(runner, agent)["manifests"]
                     if row["capabilityId"] == tool["capabilityId"]
                     and row["version"] == tool["capabilityVersion"] and not row.get("retiredAt")), None)
    require(manifest and manifest["sourceInstanceId"] == tool["providerToolName"],
            "MCP connector and Agent capability manifest do not share one tool identity")
    require(manifest["executionOwner"] == DESKTOP_OWNER and manifest.get("inputSchemaRef"),
            "Agent capability manifest does not describe a Desktop tool schema")
    runner.station_readback["manifest"] = manifest
    runner.click_visible('[data-pt-agent-extension-add="mcp"]', "open MCP capability picker")
    click_text(runner, ".ant-modal button strong", manifest["displayMetadata"]["name"])
    binding = wait_until(lambda: binding_for(runner, agent, tool), "owned MCP binding committed")
    require(binding["enabled"], "MCP binding was never authorized")
    runner.screenshots["bound-mcp"] = runner.driver.get_screenshot_as_png()
    runner.click_visible("[data-pt-agent-profile-back]", "return to Agent Chat")
    return binding


def fixture_file(runner: AgentNativeJourney, path: Path) -> bytes | None:
    if runner.runtime_binding is not None:
        return runner.runtime_binding.read_native_file(runner.client["id"], path)
    return path.read_bytes() if path.exists() else None


def release_fixture(runner: AgentNativeJourney, root: Path) -> None:
    path = root / "u20-release"
    if runner.runtime_binding is not None:
        runner.runtime_binding.create_native_fixture_file(runner.client["id"], path, b"")
    else:
        path.touch()


def actual_calls(runner: AgentNativeJourney, root: Path) -> list[dict[str, Any]]:
    path = root / "u20-calls.jsonl"
    content = fixture_file(runner, path)
    return [json.loads(row) for row in content.decode("utf-8").splitlines()] if content is not None else []


def wait_for_native_admission(runner: AgentNativeJourney, tool: dict[str, Any]) -> dict[str, Any]:
    def matching_desktop() -> dict[str, Any] | None:
        snapshot = runner.harness("debugCapabilitySnapshot", timeout=8)
        local = snapshot["local"].get("sessions") or []
        station = [row for row in snapshot["station"].get("sessions", [])
                   if row.get("ptid") == runner.actor_ptid]
        runner.station_readback["desktopPublication"] = {
            "local": [{"platform": row["platform"], "capabilityIds": row["capability_ids"]} for row in local],
            "station": [{
                "deviceId": row["device_id"], "capabilities": [
                    [cap["capability_id"], cap["schema_version"]] for cap in row["typed_capabilities"]
                ],
            } for row in station],
            "localReadSucceeded": "error" not in snapshot["local"],
            "stationReadSucceeded": "error" not in snapshot["station"],
        }
        for session in station:
            session_hash = hashlib.sha256(session["session_id"].encode()).hexdigest()
            if (any(row["capability_session_id_hash"] == session_hash for row in local)
                    and any(row["capability_id"] == tool["capabilityId"]
                            and str(row["schema_version"]) == tool["capabilityVersion"]
                            for row in session["typed_capabilities"])):
                return session
        return None

    session = wait_until(matching_desktop, "native Desktop publishes the exact MCP capability",
                         timeout=55, interval=1)
    runner.set_input_value(COMPOSER, "Read the sample catalogue label, then read it once more.", "MCP prompt")
    refresh = "[data-pt-agent-readiness-refresh]"
    if runner.visible_element_state(refresh):
        runner.click_visible(refresh, "refresh the composer's current runtime readiness")

    def send_ready() -> bool:
        facts = runner.driver.execute_script(
            """const send = document.querySelector(arguments[0]);
            const row = document.querySelector('[data-pt-agent-readiness-state]');
            return {enabled: Boolean(send && !send.disabled && send.getAttribute('aria-disabled') !== 'true'),
                    state: row?.dataset.ptAgentReadinessState ?? null,
                    reason: row?.dataset.ptAgentReadinessReason ?? null};""",
            SEND,
        )
        runner.dom_evidence["admissionReadiness"] = facts
        return facts["enabled"]

    wait_until(send_ready, "native send enabled for the connected, bound Desktop tool", timeout=40)
    return session


def settle(
    runner: AgentNativeJourney, turn: dict[str, Any], tool: dict[str, str],
    binding: dict[str, Any], expected: str,
) -> dict[str, Any]:
    def ended() -> dict[str, Any] | None:
        replay = turn_diagnostics(runner, turn)
        return replay if replay.get("status") in {11, 12, 13, 14} else None

    replay = wait_until(ended, "original root and first receiver result reach terminal state", timeout=90)
    runner.station_readback["settled"] = replay
    calls = replay.get("toolCalls", [])
    require(1 <= len(calls) <= 2 and all(row["toolName"] == tool["providerToolName"] for row in calls)
            and calls[0].get("status") == 7
            and calls[0].get("resultId") and calls[0].get("sideEffectReceiptId")
            and calls[0].get("executionOwner") == DESKTOP_OWNER
            and calls[0].get("manifestId") == tool["capabilityId"]
            and calls[0].get("manifestVersion") == tool["capabilityVersion"]
            and calls[0].get("bindingId") == binding["bindingId"]
            and int(calls[0].get("bindingRevision") or 0) == int(binding["revision"])
            and expected in calls[0].get("result", ""),
            "Already dispatched MCP did not settle with its real exact result")
    if len(calls) == 2:
        blocked = calls[1]
        require(blocked.get("errorCode") in {"TOOL_UNKNOWN", "TOOL_INVALID_STATE", "CAPABILITY_STATE_INVALID"}
                and not blocked.get("dispatchCommittedAt")
                and int(blocked.get("executionAttemptCount") or 0) == 0,
                "Second MCP ToolCall crossed the disabled binding")
    else:
        require(replay.get("status") == 12
                and replay.get("terminalReason") == "tool continuation processing failed",
                "Station did not reject the repeated tool during continuation processing")
    return replay


def expose_first_receipt(runner: AgentNativeJourney, turn: dict[str, Any], call_id: str, expected: str) -> None:
    group = f'[data-pt-agent-tool-call-group="{turn["turnId"]}"]'
    item = f'[data-pt-agent-tool-call="{call_id}"]'
    group_toggle = f"{group} [data-pt-agent-tool-call-group-toggle]"
    groups = runner.driver.find_elements("css selector", group_toggle)
    require(len(groups) <= 1, "The original MCP Turn has duplicate disclosures")
    if groups:
        runner.driver.execute_script("arguments[0].scrollIntoView({block:'center'})", groups[0])
        if groups[0].get_attribute("aria-expanded") != "true":
            runner.click_visible(group_toggle, "expand real Turn tool calls")
    toggle = f"{item} [data-pt-agent-tool-call-toggle]"
    calls = runner.driver.find_elements("css selector", toggle)
    require(len(calls) == 1, "The original MCP receipt has no unique disclosure")
    runner.driver.execute_script("arguments[0].scrollIntoView({block:'center'})", calls[0])
    state = runner.wait_visible_element(toggle, "first physical tool receipt", attributes=("aria-expanded",))
    if state["attributes"]["aria-expanded"] != "true":
        runner.click_visible(toggle, "open the result from the first exact MCP call")
    typed = f'{item} [data-pt-tool-contents="{call_id}"]'
    contents = f"{typed} pre.sc-tool-pre"
    blocks = runner.driver.find_elements("css selector", contents)
    require(bool(blocks), "The original MCP receipt has no typed text contents")
    runner.driver.execute_script("arguments[0].scrollIntoView({block:'center'})", blocks[0])
    row = runner.wait_visible_element(contents, "first typed MCP receipt contents")
    evidence = runner.driver.execute_script(
        "return Array.from(document.querySelectorAll(arguments[0])).map(e => e.textContent);",
        contents,
    )
    require(any(expected in block for block in evidence), "Native card lost the first actual result")
    runner.dom_evidence["firstReceipt"] = {"callId": call_id, "row": row, "blocks": evidence}
    runner.screenshots["first-mcp-receipt"] = runner.driver.get_screenshot_as_png()


def retained_resources(
    turn: dict[str, Any], call: dict[str, Any], artifacts: list[dict[str, Any]], marker: str,
) -> list[tuple[dict[str, Any], dict[str, Any]]]:
    """Join only the receipt's typed refs to its original retained resources."""
    output = _read_result(call["result"])
    items = (output.get("contents") or {}).get("items") or []
    refs = [item["resource"] for item in items if isinstance(item, dict) and "resource" in item]
    expected = sample_resources(marker)
    if len(refs) != len(expected) or len({ref.get("artifact_id") for ref in refs}) != len(expected):
        raise ValueError("the real MCP receipt did not retain four distinct content resources")
    resolved = []
    for original in expected:
        matches = [ref for ref in refs if ref.get("name") == original["name"]]
        if len(matches) != 1:
            raise ValueError("the real MCP receipt lost an original resource")
        ref = matches[0]
        rows = [row for row in artifacts if row.get("artifactId") == ref.get("artifact_id")]
        if len(rows) != 1:
            raise ValueError("MCP resource has no unique Station artifact")
        artifact = rows[0]
        source = artifact.get("toolSource") or {}
        digest = hashlib.sha256(original["bytes"]).hexdigest()
        if (artifact.get("conversationId") != turn["conversationId"]
                or artifact.get("turnId") != turn["turnId"]
                or artifact.get("toolCallId") != call["toolCallId"]
                or source.get("conversationId") != turn["conversationId"]
                or source.get("turnId") != turn["turnId"]
                or source.get("toolCallId") != call["toolCallId"] or source.get("role") != 6
                or source.get("deviceId") != call.get("targetDeviceId")
                or artifact.get("browserSource")
                or ref.get("mime_type") != original["mime"] or artifact.get("mimeType") != original["mime"]
                or int(ref.get("size", -1)) != len(original["bytes"])
                or int(artifact.get("size", -1)) != len(original["bytes"])
                or ref.get("sha256") != digest or artifact.get("sha256") != digest):
            raise ValueError("MCP content changed its original dispatch, bytes or MIME identity")
        resolved.append((artifact, original))
    return resolved


def assert_original_model_media(
    requests: list[dict[str, Any]], originals: list[dict[str, Any]], call_id: str, *, media_input: bool,
) -> None:
    """Check the actual provider wire observations against original receipt bytes."""
    if not requests:
        raise ValueError("there is no actual provider request to qualify")
    if not media_input:
        if any(request.get("imageInputs") or request.get("audioInputs") for request in requests):
            raise ValueError("unsupported model received original MCP image or audio bytes")
        return
    for key, mime in [("imageInputs", "image/png"), ("audioInputs", "audio/wav")]:
        original, = [item for item in originals if item["mime"] == mime]
        observed = [item for request in requests for item in request.get(key, [])]
        if (len(observed) != 1 or observed[0].get("sha256") != hashlib.sha256(original["bytes"]).hexdigest()
                or observed[0].get("byteSize") != len(original["bytes"])
                or observed[0].get("precedingToolCallIds", [])[-1:] != [call_id]):
            raise ValueError(f"model continuation did not consume the original {mime} after its receipt")


def click_original_audio_play(runner: AgentNativeJourney, selector: str) -> None:
    """Click the visible Play control in the selected Linux WebKit Runtime Cell."""
    require(runner.runtime_binding is not None and runner.tauri_driver is not None,
            "Original audio Play requires the bound native Desktop")
    adapter = runner.runtime_binding.native_adapter
    process_id = runner.tauri_driver.process_id
    require(adapter.platform == "linux", "Audio Play geometry is qualified only for Linux WebKit")
    runner.wait_visible_element(selector, "original native audio player")
    media = runner.driver.find_element("css selector", selector)
    NativeElementClick(adapter, lambda: process_id).target_point(runner.driver, media.id)
    # The observed WebKit controls start with rewind, then Play at 56 CSS px.
    # The host center is the seek slider and cannot be used as a Play action.
    script = """
      const media = document.querySelector(arguments[0]);
      if (!media?.isConnected || media.tagName !== 'AUDIO' || !media.controls
          || !navigator.userAgent.includes('AppleWebKit')) return null;
      const rect = media.getBoundingClientRect();
      const x = rect.left + 56, y = rect.top + rect.height / 2;
      if (rect.width <= 112 || rect.height <= 0
          || x < 0 || x >= innerWidth || y < 0 || y >= innerHeight) return null;
      const hit = document.elementFromPoint(x, y);
      if (hit !== media && !media.contains(hit)) return null;
      const bounds = value => ({
        left: value.left, top: value.top, right: value.right, bottom: value.bottom,
      });
      const rail = document.querySelector('[data-pt-workbench-rail]');
      const railRect = rail?.getBoundingClientRect();
      const railStyle = rail ? getComputedStyle(rail) : null;
      const railVisible = railRect && railRect.width > 0 && railRect.height > 0
        && railStyle.display !== 'none' && railStyle.visibility !== 'hidden';
      const workbenchRailOverlapsMedia = !!railVisible
        && railRect.left < rect.right && railRect.right > rect.left
        && railRect.top < rect.bottom && railRect.bottom > rect.top;
      return {
        x, y, dpr: devicePixelRatio, mediaRect: bounds(rect),
        workbenchRailRect: railVisible ? bounds(railRect) : null,
        workbenchRailOverlapsMedia,
      };
    """
    geometry = runner.driver.execute_script(script, selector)
    require(isinstance(geometry, dict), "Original native audio Play is clipped or unavailable")
    runner.dom_evidence["mcpAudioPlayTarget"] = {"selector": selector, **geometry}
    require(geometry.get("workbenchRailOverlapsMedia") is False,
            "Workbench rail overlaps the original native audio controls")
    origin = adapter.content_origin(process_id)
    require(origin is not None, "Original audio Play has no native content origin")
    point = (
        origin[0] + geometry["x"] * geometry["dpr"],
        origin[1] + geometry["y"] * geometry["dpr"],
    )
    stack = adapter.window_stack_at_point(point)
    require(not stack.error and stack.point_owned_by(process_id),
            "Original audio Play is not owned by this Desktop")
    require(runner.driver.execute_script(script, selector) == geometry,
            "Original audio Play moved before native input")
    runner.screenshots["mcp-audio-before-play"] = runner.driver.get_screenshot_as_png()
    adapter.post_mouse((MouseAction.MOVE, MouseAction.LEFT_DOWN, MouseAction.LEFT_UP), point)


def audio_source_released(value: dict[str, Any]) -> bool:
    # WebKit's no-source selection branch empties network/decoder state without
    # clearing currentSrc. That cached URL is not a remaining source candidate.
    return (
        value.get("connected") is False and value.get("paused") is True
        and value.get("sourceAttributePresent") is False
        and value.get("sourceObjectPresent") is False and value.get("sourceChildren") == 0
        and value.get("readyState") == 0 and value.get("networkState") == 0
    )


def inspect_audio_resource(
    runner: AgentNativeJourney, selector: str, artifact_id: str,
) -> dict[str, Any]:
    """Observe the original native player through playback and portal closure."""
    key = f"mcpAudio-{artifact_id}"
    runner.driver.execute_script(
        """
        const [selector, key] = arguments;
        const media = document.querySelector(selector);
        if (!media || media.tagName !== 'AUDIO') throw new Error('Original audio absent');
        const read = () => ({
          connected: media.isConnected, paused: media.paused, ended: media.ended,
          currentTime: media.currentTime, duration: media.duration,
          readyState: media.readyState, networkState: media.networkState,
          errorCode: media.error?.code ?? null,
          sourceAttributePresent: media.hasAttribute('src'),
          sourceObjectPresent: media.srcObject != null,
          sourceChildren: media.querySelectorAll('source').length,
          currentSourcePresent: !!media.currentSrc,
          focused: document.activeElement === media,
        });
        const observation = {initial: read(), events: [], playbackInput: []};
        const receive = event => {
          if (observation.events.length < 64) {
            observation.events.push({type: event.type, trusted: event.isTrusted, ...read()});
          }
        };
        const receiveInput = event => {
          if (observation.playbackInput.length < 8) {
            observation.playbackInput.push({
              type: event.type, x: event.clientX, y: event.clientY,
              trusted: event.isTrusted, targetMatches: event.target === media,
            });
          }
        };
        const types = ['play', 'playing', 'timeupdate', 'pause', 'ended', 'emptied', 'error'];
        for (const type of types) media.addEventListener(type, receive);
        const inputTypes = ['pointerdown', 'pointerup', 'click'];
        for (const type of inputTypes) document.addEventListener(type, receiveInput, true);
        window[key] = {media, read, observation, receive, receiveInput, types, inputTypes};
        """, selector, key,
    )

    def observe() -> dict[str, Any]:
        value = runner.driver.execute_script(
            "const state = window[arguments[0]];"
            "return state ? {...state.read(), playbackInput: state.observation.playbackInput} : null;",
            key,
        )
        require(isinstance(value, dict), "Original audio observation was lost")
        runner.dom_evidence[key] = value
        return value

    failed = False
    try:
        click_original_audio_play(runner, selector)
        runner.dom_evidence[f"{key}-playTarget"] = runner.dom_evidence["mcpAudioPlayTarget"]
        playing = wait_until(
            lambda: value if (
                (value := observe())["connected"] and not value["paused"]
                and not value["ended"] and value["errorCode"] is None
                and any(item["trusted"] and item["targetMatches"]
                        for item in value["playbackInput"])
            ) else None,
            "trusted native Play click starts the original audio", timeout=5,
        )
        progressed = wait_until(
            lambda: value if (
                (value := observe())["currentTime"] > playing["currentTime"] + 0.15
                and not value["paused"] and not value["ended"] and value["errorCode"] is None
            ) else None,
            "native audio playback time advances", timeout=5,
        )
        runner.screenshots[f"mcp-resource-{artifact_id}"] = runner.driver.get_screenshot_as_png()
        runner.click_visible("[data-pt-agent-portal-close]", "close the playing original MCP audio")
        released = wait_until(
            lambda: value if (
                audio_source_released(value := observe())
            ) else None,
            "closed audio is detached, paused and source-released", timeout=5,
        )
        closed_at = time.monotonic()

        def stationary() -> dict[str, Any] | None:
            value = observe()
            require(audio_source_released(value)
                    and abs(value["currentTime"] - released["currentTime"]) < 0.001,
                    "closed original audio continued playing or retained its source")
            return value if time.monotonic() - closed_at >= 0.3 else None

        stopped = wait_until(stationary, "audio time remains stopped after close", timeout=5)
        return {"playing": playing, "progressed": progressed, "released": stopped}
    except Exception:
        failed = True
        raise
    finally:
        try:
            runner.dom_evidence[key] = runner.driver.execute_script(
                """
                const key = arguments[0], state = window[key];
                if (!state) return null;
                for (const type of state.types) {
                  state.media.removeEventListener(type, state.receive);
                }
                for (const type of state.inputTypes) {
                  document.removeEventListener(type, state.receiveInput, true);
                }
                delete window[key];
                return {...state.observation, final: state.read()};
                """, key,
            )
        except Exception as error:
            runner.dom_evidence[f"{key}-cleanupError"] = str(error)
            if not failed:
                raise


def inspect_retained_resources(
    runner: AgentNativeJourney, turn: dict[str, Any], call: dict[str, Any], marker: str,
    *, provider_offset: int = 0, media_input: bool = True,
) -> None:
    def original_artifacts():
        result = runner.harness("getWorkspaceArtifactEvidence", {
            "conversationId": turn["conversationId"], "turnId": turn["turnId"],
        })
        return result if len([row for row in result["artifacts"]
                              if (row.get("toolSource") or {}).get("role") == 6]) == 4 else None

    evidence = wait_until(original_artifacts, "four original MCP resources published by their receipt")
    resources = retained_resources(turn, call, evidence["artifacts"], marker)
    runner.station_readback["mcpResources"] = evidence
    views = []
    positions = []
    labels = json.loads((REPO_ROOT / "packages/locales/en/chat.json").read_text())
    for artifact, original in resources:
        artifact_id = artifact["artifactId"]
        row = f'[data-pt-agent-turn-artifact="{artifact_id}"]'
        runner.wait_visible_element(row, "original MCP resource at its ToolCall")
        position = runner.driver.execute_script("""
          return [...document.querySelectorAll(arguments[0])].map(row => ({
            call: row.closest('[data-pt-agent-tool-call]')?.dataset.ptAgentToolCall,
            typed: row.closest('[data-pt-tool-contents]')?.dataset.ptToolContents,
          }));
        """, row)
        positions.append({"artifactId": artifact_id, "positions": position})
        runner.station_readback["mcpResourcePositions"] = positions.copy()
        require(position == [{"call": call["toolCallId"], "typed": call["toolCallId"]}],
                "MCP resource was duplicated or detached from its original typed result")
        runner.click_visible(f'[data-pt-agent-turn-artifact-open="{artifact_id}"]',
                             "inspect the original MCP resource")
        runner.wait_visible_element(f'{ARTIFACT_VIEW} [data-pt-agent-artifact-preview-state="ready"]',
                                    "authorized original bytes available to the common reader")
        if original["mime"] in {"image/png", "audio/wav"}:
            media = f'[data-pt-agent-artifact-preview="{artifact_id}"]'
            def decoded():
                return runner.driver.execute_script("""
                  const host = document.querySelector(arguments[0]);
                  const media = host?.tagName === 'IMG' ? host : host?.querySelector('audio');
                  if (!media) return null;
                  const ready = media.tagName === 'IMG'
                    ? media.complete && media.naturalWidth === 24 && media.naturalHeight === 24
                    : media.readyState >= 1 && Math.abs(media.duration - arguments[1]) < 0.001 && !media.error;
                  return ready ? {source: media.currentSrc || media.src, tag: media.tagName} : null;
                """, media, SAMPLE_AUDIO_DURATION_SECONDS)

            observed = wait_until(decoded, "real PNG pixels or WAV metadata decoded in native WebKit")
            prefix = f'data:{original["mime"]};base64,'
            require(observed["source"].startswith(prefix)
                    and base64.b64decode(observed["source"][len(prefix):], validate=True) == original["bytes"],
                    "native media reader did not decode the original retained resource bytes")
            view = {"artifactId": artifact_id, "kind": observed["tag"], "sha256": artifact["sha256"]}
            if original["mime"] == "audio/wav":
                view["playback"] = inspect_audio_resource(runner, f"{media} audio", artifact_id)
                views.append(view)
                continue
        else:
            reader = f"{ARTIFACT_VIEW} [data-pt-artifact-text-reader]"
            runner.wait_visible_element(f'{reader}[data-pt-artifact-text-reader="preview"]',
                                        "complete original document in format preview")
            if original["mime"] == "text/csv":
                table = runner.wait_visible_element(f'{reader} table', "inert CSV data table")
                require(f"maple,{marker}" in table["text"] and "2" in table["text"],
                        "CSV reader lost the original quoted cell")
            else:
                code = _native_code_readback(runner, f"{reader} pre code", "formatted original JSON")
                runner.dom_evidence[f"mcpResourcePreview-{artifact_id}"] = code
                require(json.loads(code["text"]) == json.loads(original["bytes"]),
                        "JSON reader changed the original data")
            click_text(runner, f"{reader} .pt-segmented button", labels["chat.artifact.reader.source"])
            source = _native_code_readback(
                runner, f'{reader}[data-pt-artifact-text-reader="source"] pre code',
                "original resource source mode",
            )
            runner.dom_evidence[f"mcpResourceSource-{artifact_id}"] = source
            require(source["text"] == original["bytes"].decode(),
                    "source switch changed the retained document bytes")
            view = {"artifactId": artifact_id, "source": source, "sha256": artifact["sha256"]}
        runner.screenshots[f"mcp-resource-{artifact_id}"] = runner.driver.get_screenshot_as_png()
        views.append(view)
        runner.click_visible("[data-pt-agent-portal-close]", "return to the original MCP ToolCall")
    requests = runner.minimum_provider_fixture.snapshot()[provider_offset:]
    assert_original_model_media(
        requests, [original for _, original in resources], call["toolCallId"], media_input=media_input,
    )
    if not media_input:
        runner.dom_evidence[f'mcpRetainedViews-{turn["turnId"]}'] = views
        return
    runner.dom_evidence["mcpResourceViews"] = views
    runner.assertions.extend([
        {"id": "G04-complete-mcp-document-readers", "status": "pass"},
        {"id": "G10-original-mcp-resource-location", "status": "pass"},
        {"id": "G13-generic-mcp-resource-consumers", "status": "pass"},
    ])


def verify_mcp_media_denial(
    runner: AgentNativeJourney, agent: str, tool: dict[str, str], model: dict[str, str],
    root: Path, marker: str, expected: str,
) -> None:
    """Reuse the actual connection and model, retaining original resources on denial."""
    provider = runner.minimum_provider_fixture
    models = runner.dashboard.api("model/list", {"provider_id": model["providerId"]})["models"]
    original, = [row for row in models if row.get("model_id") == model["modelId"]]
    original_caps = original["capabilities"]
    owned = original
    open_extensions(runner, agent)
    extension = f'[data-pt-agent-extension="{tool["capabilityId"]}"]'
    before = binding_for(runner, agent, tool)
    require(before and not before["enabled"], "media denial must reuse the binding revoked above")
    runner.click_visible(f'{extension} [role="switch"]', "enable the same MCP binding for media qualification")
    enabled = wait_until(
        lambda: (value if (value := binding_for(runner, agent, tool)) and value["enabled"] else None),
        "the original MCP binding re-enabled",
    )
    require(enabled["bindingId"] == before["bindingId"] and int(enabled["revision"]) > int(before["revision"]),
            "media qualification replaced the original binding")
    runner.click_visible("[data-pt-agent-profile-back]", "return to the original MCP Chat")
    try:
        for phase, image_input, reason in [
            ("text-only", False, "select an image-capable model"),
            ("audio-unsupported", True, "select an audio-capable model"),
        ]:
            denied_caps = {**original_caps, "flags": {
                **original_caps.get("flags", {}), "image-input": image_input, "audio-input": False,
            }}
            runner.dashboard.api("model/update", {
                "provider_id": model["providerId"], "model_id": model["modelId"],
                "version": owned["version"], "capabilities": denied_caps,
            })
            rows = runner.dashboard.api("model/list", {"provider_id": model["providerId"]})["models"]
            owned, = [row for row in rows if row.get("model_id") == model["modelId"]]
            require(owned["capabilities"] == denied_caps, "Suite model did not persist media qualification")
            runner.harness("reconcileChatSuiteModelProjection")
            runner.click_visible("[data-pt-agent-session-start]", "new Topic for the declared media capability")
            choose_fixture_model(runner, model)
            device = wait_for_native_admission(runner, tool)
            with provider.server.request_lock:
                provider.server.terminal_only = False
                provider.server.repeat_tool_once_after_result = False
            offset, calls_before = len(provider.snapshot()), len(actual_calls(runner, root))
            turn = launch(runner, "Read the sample catalogue once; explain unsupported model media.", wait_until)

            def pending_or_terminal():
                replay = turn_diagnostics(runner, turn)
                pending = [call for call in replay.get("toolCalls", []) if call.get("status") == 2]
                return ("pending", pending[0]) if pending else (
                    ("terminal", replay) if replay.get("status") in {11, 12, 13, 14} else None
                )

            state, value = wait_until(pending_or_terminal, "media call approval or terminal denial", timeout=90)
            if state == "pending":
                approve_call(runner, turn, value)
                value = wait_until(
                    lambda: (replay if (replay := turn_diagnostics(runner, turn)).get("status") in {11, 12, 13, 14}
                             else None),
                    "original media receipt retained after model denial", timeout=90,
                )
            requests = provider.snapshot()[offset:]
            streamed = [request for request in requests if request["stream"] and not request["followUpRequest"]]
            calls = value.get("toolCalls", [])
            require(value["status"] == 12 and len(calls) == 1 and calls[0].get("status") == 7
                    and calls[0].get("targetDeviceId") == device["device_id"]
                    and calls[0].get("executionOwner") == DESKTOP_OWNER
                    and calls[0].get("manifestId") == tool["capabilityId"]
                    and calls[0].get("manifestVersion") == tool["capabilityVersion"]
                    and calls[0].get("bindingId") == enabled["bindingId"]
                    and int(calls[0].get("bindingRevision") or 0) == int(enabled["revision"])
                    and calls[0].get("resultId") and calls[0].get("sideEffectReceiptId")
                    and calls[0].get("toolName") == tool["providerToolName"]
                    and len(actual_calls(runner, root)) == calls_before + 1
                    and len(streamed) == 1,
                    "unsupported media lost its successful original receipt or reached model continuation")
            visible = wait_until(
                lambda: (text if reason in (text := runner.driver.execute_script("return document.body.innerText;"))
                         else None),
                "current model denial gives its concrete media recovery reason",
            )
            runner.station_readback[f"mcpMediaDenied-{phase}"] = {
                "model": owned, "turn": turn, "replay": value, "requests": requests, "visibleText": visible,
            }
            expose_first_receipt(runner, turn, calls[0]["toolCallId"], expected)
            inspect_retained_resources(runner, turn, calls[0], marker, provider_offset=offset, media_input=False)
            runner.screenshots[f"mcp-{phase}-retained-originals"] = runner.driver.get_screenshot_as_png()
            # A later text request in the same Topic must not inherit media.
            with provider.server.request_lock:
                provider.server.terminal_only = True
            later_offset = len(provider.snapshot())
            later = launch(runner, "Continue with text only; do not call any tools.", wait_until)
            later_replay = wait_until(
                lambda: (replay if (replay := turn_diagnostics(runner, later)).get("status") in {11, 12, 13, 14}
                         else None),
                "later text-only Turn completes without historical media", timeout=45,
            )
            later_requests = provider.snapshot()[later_offset:]
            require(later["conversationId"] == turn["conversationId"] and later["turnId"] != turn["turnId"]
                    and later_replay["status"] == 11 and not later_replay.get("toolCalls")
                    and later_requests
                    and not any(request.get("imageInputs") or request.get("audioInputs") for request in later_requests),
                    "historical MCP media leaked into the later text-only request")
            runner.station_readback[f"mcpHistoricalMediaExcluded-{phase}"] = {
                "turn": later, "requests": later_requests, "replay": later_replay,
            }
            runner.assertions.append({"id": f"G13-{phase}-retains-originals-and-excludes-later-media", "status": "pass"})
    finally:
        with provider.server.request_lock:
            provider.server.terminal_only = True
        rows = runner.dashboard.api("model/list", {"provider_id": model["providerId"]})["models"]
        current, = [row for row in rows if row.get("model_id") == model["modelId"]]
        if current["capabilities"] != original_caps:
            require(current["version"] == owned["version"] and current["capabilities"] == owned["capabilities"],
                    "media qualification model changed outside its Suite owner")
            runner.dashboard.api("model/update", {
                "provider_id": model["providerId"], "model_id": model["modelId"],
                "version": current["version"], "capabilities": original_caps,
            })


def run_mcp_binding_revocation(runner: AgentNativeJourney) -> None:
    marker = secrets.token_hex(6)
    name = f"u20-sample-{marker}"
    root = runner.run_root / "u20-mcp"
    root.mkdir()
    expected = f"Label: maple-{marker}"
    runner.step("login", runner.login)
    runner.step("open_agent", runner.navigate_and_configure)
    runner.harness("setFoundationLocale", {"locale": "en"})
    runner.dashboard = ChatDashboardSession(runner)
    runner.dashboard.start()
    model = prepare_prompt_fixture(runner)
    runner.harness("reconcileChatSuiteModelProjection")
    baseline = runner.harness("getFoundationCapabilitySessions", timeout=40)["selectedStationSession"]
    require(baseline["ptid"] == runner.actor_ptid, "The baseline Desktop device session is not owned")
    runner.station_readback["baselineDesktopDevice"] = baseline["device_id"]
    agent = create_profile(runner)["agentId"]
    fixture_source = Path(__file__).with_name("mcp_binding_fixture.py")
    # The script, call log and release marker belong to the same native actor
    # filesystem. Stage once through the existing Cell owner for remote runs.
    if runner.runtime_binding is not None:
        (root / fixture_source.name).write_bytes(fixture_source.read_bytes())
        root = runner.runtime_binding.stage_native_directory(runner.client["id"], root)
        fixture_path = root / fixture_source.name
    else:
        fixture_path = fixture_source.resolve(strict=True)
    server = runner.step("import_and_connect_one_desktop_mcp", lambda: connect(runner, name, root, fixture_path, marker))
    tool = server["tools"][0]
    before = runner.step("bind_exact_tool_manifest", lambda: bind(runner, agent, tool))
    runner.station_readback.update(mcp=server, bindingBefore=before)
    provider = runner.minimum_provider_fixture
    with provider.server.request_lock:
        provider.server.terminal_only = False
        provider.server.selected_tool_name = ""
        provider.server.tool_name = tool["providerToolName"]
        provider.server.tool_arguments = {"sample": marker}
        provider.server.expected_tool_result = expected
        provider.server.terminal_content = "Processed the owned catalogue label"
        # Add this bounded test option only for U20. The fixture emits a
        # repeat request once even if Station no longer exposes the schema.
        provider.server.repeat_tool_once_after_result = True
    runner.select_agent_chat(agent)
    runner.click_visible("[data-pt-agent-session-start]", "start test Topic")
    choose_fixture_model(runner, model)
    device = runner.step("await_native_composer_admission", lambda: wait_for_native_admission(runner, tool))
    turn = launch(runner, "Read the sample catalogue label, then read it once more.", wait_until)
    try:
        if int(before["approvalPolicy"]) == 1:
            def pending() -> dict[str, Any] | None:
                return next((row for row in turn_diagnostics(runner, turn).get("toolCalls", [])
                             if row["toolName"] == tool["providerToolName"] and row.get("status") == 2), None)

            call = wait_until(pending, "Station's pending first MCP call")
            approve_call(runner, turn, call)
        started, = wait_until(lambda: actual_calls(runner, root), "actual stdio tool call entered the server")
        require(started["sample"] == marker, "Server received another call payload")
        active = turn_diagnostics(runner, turn)
        require(len(active.get("toolCalls", [])) == 1 and active["toolCalls"][0].get("status") in {5, 6}
                and active["toolCalls"][0].get("dispatchCommittedAt")
                and active["toolCalls"][0].get("targetDeviceId") == device["device_id"],
                "Station did not durably dispatch the first MCP call before revocation")
        runner.station_readback["inFlight"] = active
        runner.screenshots["running-mcp"] = runner.driver.get_screenshot_as_png()
        open_extensions(runner, agent)
        row = f'[data-pt-agent-extension="{tool["capabilityId"]}"]'
        runner.click_visible(f'{row} [role="switch"]', "disable this binding while the first call is running")

        def disabled() -> dict[str, Any] | None:
            current = binding_for(runner, agent, tool)
            return current if current and not current["enabled"] else None

        after = wait_until(disabled, "Station confirms the disabled binding")
        require(after["bindingId"] == before["bindingId"] and int(after["revision"]) > int(before["revision"]),
                "The native switch did not revise the one admitted binding")
        require(fixture_file(runner, root / "u20-release") is None and len(actual_calls(runner, root)) == 1,
                "The receiver settled or repeated before revocation was confirmed")
        runner.station_readback["bindingAfter"] = after
        runner.journey_evidence["bindingRevokedAtNs"] = time.time_ns()
        runner.screenshots["revoked-mcp-while-running"] = runner.driver.get_screenshot_as_png()
    except Exception:
        runner.journey_evidence["providerRequestsOnFailure"] = provider.snapshot()
        runner.journey_evidence["serverCallsOnFailure"] = actual_calls(runner, root)
        runner.station_readback["readbackOnFailure"] = turn_diagnostics(runner, turn)
        raise
    finally:
        release_fixture(runner, root)
    try:
        replay = settle(runner, turn, tool, before, expected)
    finally:
        requests = [row for row in provider.snapshot() if row["stream"] and not row["followUpRequest"]]
        calls = actual_calls(runner, root)
        runner.journey_evidence.update(providerRequests=requests, serverCalls=calls)
    require(len(calls) == 1 and len(requests) >= 2
            and tool["providerToolName"] in requests[0]["toolNames"]
            and requests[0]["responseToolName"] == tool["providerToolName"]
            and any(row["hasExpectedToolResult"] and row["authorizationPresent"]
                    and row.get("responseToolName") == tool["providerToolName"] for row in requests[1:]),
            "The exact second request never reached Station, or a repeat reached the Desktop tool")
    runner.click_visible("[data-pt-agent-profile-back]", "open the original native ToolCall result")
    select_topic(runner, turn["conversationId"])
    expose_first_receipt(runner, turn, replay["toolCalls"][0]["toolCallId"], expected)
    runner.step("inspect_original_generic_mcp_resources",
                lambda: inspect_retained_resources(runner, turn, replay["toolCalls"][0], marker))
    runner.assertions.append({"id": "U20-mcp", "status": "pass"})
    runner.step(
        "qualify_original_mcp_media_on_text_only_and_image_only_models",
        lambda: verify_mcp_media_denial(runner, agent, tool, model, root, marker, expected),
    )
