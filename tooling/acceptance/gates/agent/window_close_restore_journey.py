"""U12: non-terminal snapshot reload restores the tail; closing does not stop Station."""

from __future__ import annotations

import secrets
import time
from datetime import datetime, timezone
from threading import Event
from typing import Any

from tooling.acceptance.gates.agent.chat_dashboard_session import ChatDashboardSession
from tooling.acceptance.gates.agent.chat_topic_scenarios import select_topic
from tooling.acceptance.gates.agent.clarification_restore_journey import choose_fixture_model
from tooling.acceptance.gates.agent.governed_tool_development import (
    OpenAIProviderFixture, RemoteProviderBridge,
)
from tooling.acceptance.gates.agent.native_agent_runner import (
    AgentNativeJourney, model_capability_config, now_iso, require, wait_until,
)
from tooling.acceptance.gates.agent.workspace_artifact_journey import (
    WRITE_TOOL, _sha256, prepare_artifact_workspace, _stage_workspace, _native_file_bytes,
)
from tooling.acceptance.gates.agent.workspace_stop_journey import (
    completed_write, launch, open_partial_artifact, turn_diagnostics,
)
from tooling.acceptance.gates.agent.workspace_order_journey import _reader, _matches, ordered_facts


def native_windows(runner: AgentNativeJourney, pid: int) -> tuple[str, ...]:
    return runner.runtime_binding.native_adapter.window_ids(process_id=pid)


def utc(value: Any) -> datetime:
    if isinstance(value, dict) and value.get("seconds") is not None:
        return datetime.fromtimestamp(int(value["seconds"]) + int(value.get("nanos", 0)) / 1e9,
                                      tz=timezone.utc)
    require(isinstance(value, str) and bool(value), "Station trace has no end timestamp")
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def reconnect_running_turn(runner, provider, gate, workspace, device, marker) -> None:
    """Keep the real continuation pending until the native reload has restored a tail."""
    path = workspace / "reconnect.md"
    body = f"断流后保留原文件 {marker}\n".encode()
    answer = f"快照重载后继续输出 {marker}"
    provider.server.tool_arguments = {"path": path.name, "content": body.decode()}
    provider.server.terminal_content = answer
    runner.step("bind_reconnect_transport_fault", runner.bind_direct_station_fault_route)
    try:
        turn = runner.step("submit_reconnect_turn", lambda: launch(
            runner, f"Write reconnect.md for {marker} with {WRITE_TOOL}.", wait_until,
        ))
        call = runner.step("reconnect_original_write", lambda: wait_until(
            lambda: completed_write(runner, turn, path, body, device, require),
            "reconnect Turn's original durable write",
        ))
        wait_until(lambda: any(row["hasToolResult"] for row in provider.snapshot()),
                   "reconnect continuation held by Provider", timeout=25)
        before = turn_diagnostics(runner, turn)
        original_operation = runner.runtime_snapshot()["operation"]
        message = (
            f'[data-pt-agent-message="assistant"][data-pt-agent-turn-id="{turn["turnId"]}"]'
            '[data-pt-turn-tail="true"]'
        )
        reload_button = f'{message} [data-pt-message-action="reloadSnapshot"]'
        runner.station_readback["reconnectOriginal"] = {
            "turn": turn, "receipt": call, "diagnostics": before,
        }
        runner.dom_evidence["reconnectBeforeLoss"] = original_operation
        runner.screenshots["reconnect-before-loss"] = runner.driver.get_screenshot_as_png()
        runner.step("cut_reconnect_transport", runner.direct_fault_proxy.cut)
        runner.step("disconnect_original_live_reader", lambda: runner.harness(
            "disconnectWorkspaceOrderTransport", {
                "conversationId": turn["conversationId"], "turnId": turn["turnId"],
            },
        ))

        failed_since = None

        def recovery_failure_visible():
            nonlocal failed_since
            runner.dom_evidence["reconnectDuringLoss"] = {
                "runtime": runner.runtime_snapshot(), "reader": _reader(runner, turn["turnId"]),
                "reload": runner.visible_element_state(reload_button),
                "messageActions": runner.driver.execute_script("""
                    return [...document.querySelectorAll('[data-pt-agent-turn-id]')]
                      .filter(node => node.dataset.ptAgentTurnId === arguments[0])
                      .map(node => ({
                        messageId: node.dataset.ptAgentMessageId ?? null,
                        tail: node.dataset.ptTurnTail ?? null,
                        actions: [...node.querySelectorAll('[data-pt-message-action]')]
                          .map(action => action.dataset.ptMessageAction),
                      }));
                """, turn["turnId"]),
            }
            observation = runner.dom_evidence["reconnectDuringLoss"]
            if (observation["runtime"].get("recovery") or {}).get("phase") == "RECOVERY_FAILED":
                failed_since = failed_since or time.monotonic()
                require(bool(observation["reload"]) or time.monotonic() - failed_since < 5,
                        "Recovery is failed but its native reload action is missing: "
                        + str(observation["runtime"]))
            return runner.dom_evidence["reconnectDuringLoss"]["reload"]

        runner.step("recovery_failure_visible", lambda: wait_until(
            recovery_failure_visible, "same-Turn snapshot reload after actual transport loss", timeout=100,
        ))
        runner.screenshots["reconnect-failed"] = runner.driver.get_screenshot_as_png()
        runner.dom_evidence["reconnectFailure"] = runner.runtime_snapshot()
        runner.direct_fault_proxy.restore()
        runner.step("restore_reconnect_transport", runner.release_direct_station_fault_route)
        require(not provider.server.response_sent.is_set(),
                "Provider finished before the non-terminal snapshot reload")
        runner.step("reload_running_snapshot_native_ui", lambda: runner.click_visible(
            reload_button, "reload the still-running original Turn's Station snapshot",
        ))

        def tail_restored():
            state = runner.runtime_snapshot()
            operation = state.get("operation") or {}
            if (operation.get("turnId") == turn["turnId"]
                and operation.get("runState") == "streaming"
                and operation.get("streamGeneration", 0) > original_operation.get("streamGeneration", 0)):
                return state
            return None

        restored = runner.step("nonterminal_tail_connected", lambda: wait_until(
            tail_restored, "fresh original-Turn tail after snapshot reload", timeout=35,
        ))
        snapshot = runner.harness("getWorkspaceOrderReadingDiagnostics", {
            "conversationId": turn["conversationId"], "turnId": turn["turnId"],
        })
        source = snapshot["snapshot"]
        require(source["rawPayload"]["data"]["status"] in {"running", "waiting_local_tool"}
                and source["turnId"] == turn["turnId"] and not provider.server.response_sent.is_set(),
                "Reload did not bind a non-terminal original Station snapshot")
        cursor = source["sequence"]
        runner.station_readback["reconnectBeforeRelease"] = {
            "turn": turn, "receipt": call, "diagnostics": before, "reading": snapshot,
        }
        runner.dom_evidence["reconnectTailRestored"] = restored
        runner.screenshots["reconnect-running-reloaded"] = runner.driver.get_screenshot_as_png()
        runner.step("release_reconnect_continuation", gate.set)
        require(provider.server.response_sent.wait(15), "Reconnect continuation was not sent")

        def visible_completion():
            reader = _reader(runner, turn["turnId"])
            return reader if (reader and reader["phase"] == "ready"
                and "".join(row["text"] for row in reader["rows"] if row["kind"] == "text").strip() == answer
                and any(row["sequence"] > cursor for row in reader["rows"] if row["kind"] == "text")) else None

        reader = runner.step("reconnect_later_text_visible", lambda: wait_until(
            visible_completion, "later original events visible after non-terminal reload", timeout=45,
        ))
        after = turn_diagnostics(runner, turn)
        replay = runner.harness("getWorkspaceOrderReplay", {
            "conversationId": turn["conversationId"], "turnId": turn["turnId"],
        })
        _matches(reader, ordered_facts(replay), require)
        requests = provider.snapshot()
        streams = [row for row in requests if row["stream"] and not row["followUpRequest"]]
        require(after["status"] == 11 and after["toolCalls"] == before["toolCalls"]
                and len(streams) == 2 and streams[1]["hasExpectedToolResult"]
                and _native_file_bytes(runner, path) == body,
                "Snapshot recovery duplicated original Provider work or the physical write")
        runner.station_readback["reconnectCompleted"] = {
            "diagnostics": after, "replay": replay, "providerRequests": requests,
            "workspaceSha256": _sha256(body),
        }
        runner.dom_evidence["reconnectLaterReading"] = reader
        runner.screenshots["reconnect-later-output"] = runner.driver.get_screenshot_as_png()
        runner.assertions.append({"id": "U12-nonterminal-reload-tail", "status": "pass"})
    finally:
        gate.set()
        if runner.direct_fault_proxy is not None:
            runner.direct_fault_proxy.restore()
            runner.release_direct_station_fault_route()


def run_window_close_restore(runner: AgentNativeJourney) -> None:
    marker = secrets.token_hex(5)
    workspace = runner.run_root / "u12-workspace"
    workspace.mkdir()
    workspace = _stage_workspace(runner, workspace)
    body = f"# 关窗继续\n批次 {marker}\n桌面重开后可读到同一份文件。\n".encode()
    path = workspace / "summary.md"
    terminal_content = f"关窗期间完成 {marker}"
    provider_id, model_id = f"u12-reopen-{marker}", "u12-reopen"
    model = {"providerId": provider_id, "modelId": model_id, "displayName": "U12 关窗验证模型"}
    provider = OpenAIProviderFixture(
        tool_name=WRITE_TOOL, tool_arguments={"path": path.name, "content": body.decode()},
        expected_tool_result="after_hash", terminal_content=terminal_content,
    )
    gate = Event()
    provider.server.response_gate = gate
    provider.server.response_gate_phase = "continuation"
    provider.server.response_gate_timeout_seconds = 180

    def setup_model() -> dict[str, str]:
        runner.minimum_provider_fixture = provider
        provider.start()
        bridge = RemoteProviderBridge(
            runner.profile_env["PT_STATION_DEPLOY_ENV"], artifact_prefix="u12-reopen-provider",
        )
        runner.minimum_provider_bridge = bridge
        endpoint = bridge.start(provider.port, runner.runtime_manifest["runId"])
        runner.dashboard = ChatDashboardSession(runner)
        runner.dashboard.start()
        runner.dashboard.create_fixture(provider_id, "U12 关窗验证连接", endpoint, provider.api_key, {
            "model_id": model_id, "display_name": model["displayName"], "enabled": True,
            "context_window": 8192,
            "capabilities": model_capability_config({"streaming": True, "native-tools": True}),
        })
        runner.harness("reconcileChatSuiteModelProjection")
        return model

    device = prepare_artifact_workspace(
        runner, workspace, wait_until, require, setup_model=setup_model, thinking_mode="auto",
    )
    agent_id = runner.lifecycle_fixture_ids[-1]
    runner.step("reconnect_running_original_turn", lambda: reconnect_running_turn(
        runner, provider, gate, workspace, device, marker,
    ))
    runner.click_visible("[data-pt-agent-session-start]", "new window-close Topic")
    choose_fixture_model(runner, model)
    provider.server.tool_arguments = {"path": path.name, "content": body.decode()}
    provider.server.terminal_content = terminal_content
    gate = Event()
    provider.server.response_gate = gate
    provider.server.response_sent.clear()
    close_requests_start = len(provider.snapshot())
    turn = runner.step("submit_native_turn", lambda: launch(
        runner, f"Write the summary.md fixture for {marker} with {WRITE_TOOL}.", wait_until,
    ))
    try:
        call = runner.step("wait_for_persisted_write_receipt", lambda: wait_until(
            lambda: completed_write(runner, turn, path, body, device, require),
            "first exact workspace write and durable ToolCall receipt",
        ))
        wait_until(lambda: any(row["hasToolResult"] for row in provider.snapshot()),
                   "Station opens the held continuation", timeout=25)
        prior = turn_diagnostics(runner, turn)
        require(prior["status"] not in {11, 12, 13, 14} and not provider.server.response_sent.is_set(),
                "The admitted Turn must still be active when Desktop closes")
        runner.station_readback["whileWindowOpen"] = {
            "turn": turn, "receipt": call, "diagnostics": prior,
            "workspaceSha256": _sha256(_native_file_bytes(runner, path)),
        }
        binding, actor = runner.runtime_binding, runner.client["id"]
        session = runner.tauri_driver
        pid = session.process_id
        require(isinstance(pid, int), "No managed Desktop process is bound to the WebDriver")
        windows = native_windows(runner, pid)
        require(len(windows) == 1 and binding.native_webdriver_listener_open(actor),
                "Expected one owned, live native window and actual WebDriver listener")
        runner.screenshots["before-native-close"] = runner.driver.get_screenshot_as_png()
        close = {"preClosePid": pid, "x11Window": windows[0], "closeRequestedAt": now_iso()}
        runner.journey_evidence["windowInterval"] = close
        binding.native_adapter.close_window(windows[0])
        wait_until(lambda: not native_windows(runner, pid) and not binding.native_webdriver_listener_open(actor),
                   "the physical window and its WebDriver listener to disappear", timeout=15)
        close["closedAt"] = now_iso()
        # Release the scoped make runtime only after verifying the native close.
        session.stop(preserve_state=True)
        runner.tauri_driver = runner.driver = None
        require(not native_windows(runner, pid) and not binding.native_webdriver_listener_open(actor)
                and not provider.server.response_sent.is_set(),
                "Native window was present or Provider replied before release")
        close["providerReleasedAt"] = now_iso()
        gate.set()
        require(provider.server.response_sent.wait(15), "Provider never sent the held continuation")
        close["providerResponseSentAt"] = now_iso()
        # Give Station time to commit without creating a second Desktop reader.
        deadline = time.monotonic() + 8
        while time.monotonic() < deadline:
            require(not native_windows(runner, pid) and not binding.native_webdriver_listener_open(actor),
                    "Desktop returned before relaunch")
            time.sleep(0.25)
        requests_before_launch = provider.snapshot()
        runner.journey_evidence["providerBeforeRelaunch"] = requests_before_launch
        close["relaunchedAt"] = now_iso()
    finally:
        gate.set()

    runner.step("reopen_native_desktop", lambda: runner.start(require_initial_route=False))
    reopened_pid = runner.tauri_driver.process_id
    require(reopened_pid != pid and bool(native_windows(runner, reopened_pid)),
            "The original closed native window was not replaced by a live instance")
    close["reopenedPid"] = reopened_pid
    snapshot = runner.runtime_snapshot()
    close["sessionAlreadyAuthenticated"] = snapshot.get("actorId") == runner.actor_ptid
    if not close["sessionAlreadyAuthenticated"]:
        runner.step("sign_in_again_after_reopen", runner.login)
    runner.step("return_to_agent", runner.navigate_and_configure)
    runner.select_agent_chat(agent_id)
    conversation_id, turn_id = turn["conversationId"], turn["turnId"]
    runner.step("open_the_original_topic", lambda: select_topic(runner, conversation_id))
    rows = runner.conversation_readback(conversation_id)["messages"]
    current_rows = [row for row in rows if row.get("turnId") == turn_id]
    trace = runner.invoke_readback_command("agent_turn_trace_get", {"turn_id": turn_id})["entry"]["turn"]
    runner.station_readback["reopenedTurn"] = {"trace": trace, "messages": rows}
    user_rows = [row for row in current_rows if row["role"] == "user"]
    result_rows = [row for row in current_rows if row["role"] == "assistant" and row["content"].strip()]
    # Station can persist an empty assistant row for the model leg that issued the tool.
    require(len(rows) == len(current_rows)
            and len(user_rows) == len(result_rows) == 1
            and result_rows[0]["content"] == terminal_content
            and str(result_rows[0]["status"]).lower() == "completed",
            "The original Topic does not contain exactly one durable input and completed result")
    ended = utc(trace.get("ended_at"))
    runner.station_readback["reopenedTurn"]["endedAt"] = ended.isoformat()
    require(trace["turn_id"] == turn_id and trace["conversation_id"] == conversation_id
            and trace["final_response"] == terminal_content
            and utc(close["closedAt"]) < ended < utc(close["relaunchedAt"]),
            "Station did not record this original Turn's completion inside the closed-window interval")
    wait_until(lambda: runner.driver.execute_script("""
      return [...document.querySelectorAll('[data-pt-agent-message="assistant"]')]
        .filter(row => row.getClientRects().length && row.innerText.includes(arguments[0])).length === 1;
    """, terminal_content), "one visible original result")
    runner.screenshots["reopened-original-topic"] = runner.driver.get_screenshot_as_png()
    output = open_partial_artifact(
        runner, turn, call, body, wait_until, require, phase="reopened", download=True,
    )
    runner.workspace_downloads["reopened-summary.md"] = runner.workspace_downloads.pop("stopped-summary.md")
    replay = turn_diagnostics(runner, turn)
    requests_after_restore = provider.snapshot()
    runner.station_readback["reopenedTurn"].update(diagnostics=replay, artifact=output)
    runner.journey_evidence["providerAfterRestoration"] = requests_after_restore
    streams = [row for row in requests_after_restore[close_requests_start:]
               if row["stream"] and not row["followUpRequest"]]
    require(replay["status"] == 11 and replay["toolCalls"] == prior["toolCalls"]
            and requests_after_restore == requests_before_launch
            and len(streams) == 2 and not streams[0]["hasToolResult"] and streams[1]["hasExpectedToolResult"]
            and _native_file_bytes(runner, path) == body,
            "Reopening or downloading changed the original file or started new Provider or Tool work")
    runner.assertions.append({"id": "U12-native-close-baseline", "status": "pass"})
