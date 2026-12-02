"""U09: native queue commands and original AS-F02 readback, with one held Provider request."""

from __future__ import annotations

import hashlib
from threading import Event
from typing import Any

from tooling.acceptance.gates.agent.chat_dashboard_session import ChatDashboardSession
from tooling.acceptance.gates.agent.chat_topic_scenarios import select_topic
from tooling.acceptance.gates.agent.clarification_restore_journey import choose_fixture_model
from tooling.acceptance.gates.agent.governed_tool_development import OpenAIProviderFixture, RemoteProviderBridge
from tooling.acceptance.gates.agent.native_agent_runner import model_capability_config, require, wait_until
from tooling.acceptance.gates.agent.window_close_restore_journey import native_windows
from tooling.acceptance.gates.agent.workspace_artifact_journey import prepare_artifact_workspace, _stage_workspace
from tooling.acceptance.gates.agent.workspace_read_journey import COMPOSER, WORKSPACE
from tooling.acceptance.gates.agent.workspace_stop_journey import launch, turn_diagnostics


QUEUE = "[data-pt-agent-composer-queue]"
TERMINAL_RESPONSE = "Queued input reached the held Provider endpoint."


def _model(runner: Any, gate: Event) -> dict[str, str]:
    run = runner.runtime_manifest["runId"]
    fixture = OpenAIProviderFixture(terminal_only=True, terminal_content=TERMINAL_RESPONSE)
    fixture.server.response_gate = gate
    fixture.server.response_gate_timeout_seconds = 180
    runner.minimum_provider_fixture = fixture
    fixture.start()
    bridge = RemoteProviderBridge(runner.profile_env["PT_STATION_DEPLOY_ENV"], artifact_prefix="u09-queue")
    runner.minimum_provider_bridge = bridge
    endpoint = bridge.start(fixture.port, run)
    runner.dashboard = ChatDashboardSession(runner)
    runner.dashboard.start()
    provider_id, model_id = f"u09-queue-{run}", "u09-queue"
    runner.dashboard.create_fixture(provider_id, "U09 队列验证", endpoint, fixture.api_key, {
        "model_id": model_id, "display_name": "U09 队列验证", "enabled": True, "context_window": 8192,
        "capabilities": model_capability_config({"streaming": True, "native-tools": True}),
    })
    runner.harness("reconcileChatSuiteModelProjection")
    return {"providerId": provider_id, "modelId": model_id}


def _requests(runner: Any) -> list[dict[str, Any]]:
    return [row for row in runner.minimum_provider_fixture.snapshot()
            if row["stream"] and not row["followUpRequest"]]


def _queue(runner: Any, conversation_id: str) -> dict[str, Any]:
    return runner.harness("getFoundationQueueEditEvidence", {"conversationId": conversation_id})


def _value(runner: Any, selector: str) -> str | None:
    return runner.driver.execute_script("return document.querySelector(arguments[0])?.value ?? null;", selector)

def _committed_edit(runner: Any, conversation_id: str, text: str) -> dict[str, Any] | None:
    value = _queue(runner, conversation_id)
    entries = value["queue"]["entries"]
    return value if len(entries) == 1 and entries[0]["user_input"] == text and not value["drafts"] else None


def _reopen(runner: Any, agent_id: str, conversation_id: str) -> None:
    session = runner.tauri_driver
    pid = session.process_id
    windows = native_windows(runner, pid)
    require(len(windows) == 1, "U09 requires one owned native window")
    binding, actor = runner.runtime_binding, runner.client["id"]
    binding.native_adapter.close_window(windows[0])
    wait_until(lambda: not native_windows(runner, pid) and not binding.native_webdriver_listener_open(actor),
               "original native window and actual listener close", timeout=15)
    session.stop(preserve_state=True)
    runner.tauri_driver = runner.driver = None
    runner.start(require_initial_route=False)
    if runner.runtime_snapshot().get("actorId") != runner.actor_ptid:
        runner.login()
    runner.navigate_and_configure()
    runner.select_agent_chat(agent_id)
    select_topic(runner, conversation_id)
    require(runner.tauri_driver.process_id != pid, "U09 did not reopen a new native process")
    runner.journey_evidence["physicalReopen"] = {"previousPid": pid, "pid": runner.tauri_driver.process_id}

def _verify_withdrawn_workspace(runner: Any, gate: Event, completed: dict[str, Any]) -> None:
    """Use the same native client and Provider to withdraw the queued folder grant."""
    snapshot = completed["attempts"][0]["runtimeSnapshot"]
    runner.click_visible("[data-pt-agent-session-start]", "new workspace withdrawal Topic")
    choose_fixture_model(runner, {
        "providerId": snapshot["providerId"], "modelId": snapshot["modelId"], "displayName": "U09 队列验证",
    })
    gate.clear()
    requests_before = len(_requests(runner))
    marker = runner.runtime_manifest["runId"]
    active = launch(runner, f"U09 withdrawal active {marker}", wait_until)
    conversation_id = active["conversationId"]
    wait_until(lambda: len(_requests(runner)) == requests_before + 1,
               "one original active request holds the withdrawal boundary", timeout=25)
    queued_text = f"U09 retained original workspace input {marker}"
    runner.set_input_value(COMPOSER, queued_text, "input authorized for the original workspace")
    runner.click_visible(QUEUE, "queue the original workspace input")
    before = wait_until(lambda: (
        value if len((value := _queue(runner, conversation_id))["queue"]["entries"]) == 1 else None
    ), "one pending input precedes workspace withdrawal")
    entry = before["queue"]["entries"][0]
    target = {"conversationId": conversation_id, "turnId": entry["admitted_turn_id"]}
    evidence = {"before": before, "active": active, "target": target}
    runner.station_readback["withdrawnWorkspaceQueue"] = evidence
    runner.click_visible(WORKSPACE, "withdraw the selected project folder grant")
    runner.click_visible('[role="menuitem"][data-menu-id$="-sandbox"]', "return to the private Sandbox")
    wait_until(lambda: runner.driver.execute_script("""
        const button = document.querySelector(arguments[0]);
        return !!button && button.getClientRects().length > 0
          && /Sandbox|沙盒/.test(button.innerText)
          && ![...button.querySelectorAll('svg')].some(svg => svg.style.animation.includes('spin'));
    """, WORKSPACE), "native workspace control confirms the completed Sandbox switch", timeout=20)
    wait_until(lambda: runner.invoke_readback_command("agent_workspace_list").get("currentRoot") is None,
               "the original project grant is withdrawn")
    runner.screenshots["original-folder-grant-withdrawn"] = runner.driver.get_screenshot_as_png()
    gate.set()

    def settled() -> dict[str, Any] | None:
        value = turn_diagnostics(runner, target)
        evidence["lastQueuedTurn"] = value
        evidence["lastActiveTurn"] = turn_diagnostics(runner, active)
        evidence["lastQueue"] = _queue(runner, conversation_id)
        return value if value["status"] in (11, 12, 13, 14) else None

    try:
        rejected = wait_until(settled, "Station settles the original input against withdrawn authority", timeout=50)
        evidence["rejected"] = rejected
    except Exception:
        runner.screenshots["withdrawn-input-settlement-failed"] = runner.driver.get_screenshot_as_png()
        evidence["providerRequestsOnFailure"] = _requests(runner)
        # Preserve the failed oracle before asking the original native queue
        # control to release only this scenario's pending work.
        try:
            pending = _queue(runner, conversation_id)
            evidence["queueBeforeCleanup"] = pending
            if any(row["queue_entry_id"] == entry["queue_entry_id"] for row in pending["queue"]["entries"]):
                runner.click_visible(
                    f'[data-pt-agent-queue-cancel="{entry["queue_entry_id"]}"]',
                    "cancel the failed withdrawal scenario's original pending input",
                )
                evidence["queueAfterCleanup"] = wait_until(
                    lambda: value if not (value := _queue(runner, conversation_id))["queue"]["entries"] else None,
                    "owned withdrawal scenario pending work is released",
                    timeout=20,
                )
        except Exception as cleanup_error:
            evidence["cleanupError"] = str(cleanup_error)
        raise
    require(rejected["status"] == 13 and not rejected["attempts"] and not rejected["toolCalls"]
            and rejected["terminalReason"] == (
                "queued turn rejected at admission: [INVALID_SOURCE_STATE] "
                "queued device or workspace authority is unavailable"
            )[:100],
            "Withdrawn workspace scope dispatched or acquired invented execution evidence")
    wait_until(lambda: not _queue(runner, conversation_id)["queue"]["entries"], "withdrawn input leaves pending work")
    require(len(_requests(runner)) == requests_before + 1,
            "Provider received the input after its original folder grant was withdrawn")
    wait_until(lambda: runner.driver.execute_script("""
        return !document.querySelector(arguments[0])
          && !document.querySelector(arguments[1]);
    """, f'[data-pt-agent-queue-cancel="{entry["queue_entry_id"]}"]',
        f'[data-pt-agent-message-queue-entry="{entry["queue_entry_id"]}"]'),
        "native receiver removes the withdrawn input's waiting state", timeout=20)
    wait_until(lambda: not runner.driver.execute_script(
        "return !!document.querySelector('[data-pt-agent-stop]');"),
        "native composer clears Stop after both original Turns settle", timeout=20)
    evidence["settledReceiver"] = _queue(runner, conversation_id)["receiver"]
    require(evidence["settledReceiver"]["streaming"] is False
            and all(row["runState"] in ("completed", "failed", "cancelled", "interrupted")
                    for row in evidence["settledReceiver"]["operations"]),
            "Original settled Turns left an active native operation")
    runner.screenshots["withdrawn-input-has-zero-attempts"] = runner.driver.get_screenshot_as_png()
    runner.assertions.append({"id": "U09-queue-withdrawn-workspace", "status": "pass",
                              "detail": "Visible folder withdrawal rejects the original queued Turn with zero Provider attempts."})


def run_queue_edit(runner: Any) -> None:
    gate = Event()
    root = runner.run_root / "u09-queue"
    root.mkdir()
    root = _stage_workspace(runner, root)
    prepare_artifact_workspace(runner, root, wait_until, require, include_write=False,
                               setup_model=lambda: _model(runner, gate), thinking_mode="auto")
    agent_id = runner.lifecycle_fixture_ids[-1]
    marker = runner.runtime_manifest["runId"]
    active_text, first_text, second_text = (f"U09 {part} {marker}" for part in ("active", "first", "second"))
    edited_text, composer_text = f"U09 edited {marker}", f"U09 unsent draft {marker}"
    active = launch(runner, active_text, wait_until)
    conversation_id = active["conversationId"]
    try:
        wait_until(lambda: len(_requests(runner)) == 1, "one real active Provider request is held", timeout=25)
        for text, expected in ((first_text, 1), (second_text, 2)):
            runner.set_input_value(COMPOSER, text, "enter explicit queued input")
            runner.click_visible(QUEUE, "add input through the native queue button")
            wait_until(lambda: len(_queue(runner, conversation_id)["queue"]["entries"]) == expected,
                       f"Station retains {expected} pending inputs", timeout=20)
        before = _queue(runner, conversation_id)
        require(len(before["queue"]["entries"]) == 2, "The active boundary did not retain both pending entries")
        first, second = before["queue"]["entries"]
        first_id, second_id = first["queue_entry_id"], second["queue_entry_id"]
        require([row["user_input"] for row in (first, second)] == [first_text, second_text]
                and [row["queue_position"] for row in (first, second)] == [1, 2],
                "Explicit queue admission changed input bytes or FIFO order")
        runner.station_readback["queueBefore"] = before
        runner.screenshots["two-pending-inputs"] = runner.driver.get_screenshot_as_png()
        edit_input = f'[data-pt-agent-queue-edit-input="{first_id}"]'
        save = f'[data-pt-agent-queue-edit-save="{first_id}"]'
        runner.click_visible(f'[data-pt-agent-queue-edit="{first_id}"]', "edit the first original queued input")
        runner.set_input_value(edit_input, edited_text, "change pending input in its own editor")
        runner.step("bind_original_transport_fault", runner.bind_direct_station_fault_route)
        runner.direct_fault_proxy.cut()
        runner.click_visible(save, "save while the real Station transport is disconnected")
        wait_until(lambda: runner.visible_element_state(
            f'[data-pt-agent-queue-editor="{first_id}"][data-pt-agent-queue-edit-state="failed"]'),
            "offline edit stays visible with an unconfirmed result", timeout=25)
        runner.set_input_value(COMPOSER, composer_text, "keep an ordinary unsent offline composer draft")
        require(_value(runner, edit_input) == edited_text, "Offline submission erased the queue editor")
        runner.screenshots["offline-kept-drafts"] = runner.driver.get_screenshot_as_png()
        runner.direct_fault_proxy.restore()
        runner.release_direct_station_fault_route()
        offline = _queue(runner, conversation_id)
        require(offline["composerText"] == composer_text and len(offline["drafts"]) == 1
                and offline["drafts"][0]["text"] == edited_text and offline["drafts"][0].get("command"),
                "Original draft owners did not persist text and the exact retry command")
        original_command = offline["drafts"][0]["command"]
        runner.station_readback["offlineDraft"] = offline
        runner.click_visible(f'[data-pt-agent-queue-cancel="{second_id}"]', "cancel the second pending input")
        wait_until(lambda: len(_queue(runner, conversation_id)["queue"]["entries"]) == 1,
                   "only the first entry remains queued")
        # Cancellation advances Conversation version. The kept command is
        # intentionally stale; reopen must keep it and expose explicit rebase.
        _reopen(runner, agent_id, conversation_id)
        restored_workspace = runner.invoke_readback_command("agent_workspace_list")
        require(restored_workspace.get("currentRoot") == str(root),
                "Physical reopening changed the original selected workspace")
        renewed_device = runner.harness("getFoundationCapabilitySessions", timeout=195)["selectedStationSession"]
        require(renewed_device.get("ptid") == runner.actor_ptid
                and renewed_device.get("session_id") != first["client_capability_session_id"],
                "Reopened device did not register fresh Station capability authority")
        runner.station_readback["reopenedWorkspace"] = restored_workspace
        runner.station_readback["reopenedCapabilitySession"] = renewed_device
        wait_until(lambda: _value(runner, edit_input) == edited_text and _value(runner, COMPOSER) == composer_text,
                   "both original draft owners restore in the reopened Topic", timeout=30)
        reopened = _queue(runner, conversation_id)
        require(len(reopened["drafts"]) == 1 and len(reopened["queue"]["entries"]) == 1
                and reopened["drafts"][0]["command"] == original_command
                and reopened["queue"]["entries"][0]["queue_entry_id"] == first_id
                and len(_requests(runner)) == 1,
                "Reopening auto-submitted an edit or lost the original entry/command")
        runner.screenshots["reopened-kept-drafts"] = runner.driver.get_screenshot_as_png()
        runner.click_visible(save, "retry the exact original edit command")
        wait_until(lambda: runner.visible_element_state(
            f'[data-pt-agent-queue-editor="{first_id}"][data-pt-agent-queue-edit-state="stale"]'),
            "the old Conversation revision is rejected without losing text")
        require(_value(runner, edit_input) == edited_text, "Conflict rejection erased the local draft")
        runner.click_visible(f'[data-pt-agent-queue-edit-rebase="{first_id}"]', "explicitly read latest queue revision")
        wait_until(lambda: runner.visible_element_state(
            f'[data-pt-agent-queue-editor="{first_id}"][data-pt-agent-queue-edit-state="unsubmitted"]'),
            "latest revision keeps edited text without submitting it")
        runner.click_visible(save, "save edited text at its original pending position")
        edited = wait_until(lambda: _committed_edit(runner, conversation_id, edited_text),
                            "Station commits the edited original entry", timeout=25)
        row = edited["queue"]["entries"][0]
        require(row["queue_entry_id"] == first_id and row["admitted_turn_id"] == first["admitted_turn_id"]
                and row["revision"] == first["revision"] + 1 and row["queue_position"] == 1
                and row["client_capability_session_id"] == first["client_capability_session_id"]
                and len(_requests(runner)) == 1,
                "Editing replaced original admission/lease identity or executed while active")
        runner.station_readback["editedQueue"] = edited
        runner.screenshots["edited-original-position"] = runner.driver.get_screenshot_as_png()
        gate.set()
        queued_turn = {"conversationId": conversation_id, "turnId": first["admitted_turn_id"]}
        cancelled_turn = {"conversationId": conversation_id, "turnId": second["admitted_turn_id"]}
        completed = wait_until(lambda: (
            replay if (replay := turn_diagnostics(runner, queued_turn))["status"] in (11, 12, 13, 14) else None
        ), "the original edited Turn settles", timeout=65)
        require(completed["status"] == 11 and len(completed["attempts"]) == 1
                and not completed.get("toolCalls"), "Edited Turn did not execute exactly once")
        runner.station_readback["editedTurn"] = completed
        cancelled = turn_diagnostics(runner, cancelled_turn)
        require(not cancelled["attempts"], "Cancelled queued input reached a Provider attempt")
        requests = _requests(runner)
        require(len(requests) == 2 and requests[1]["authorizationPresent"]
                and requests[1]["lastUserContentSha256"] == hashlib.sha256(edited_text.encode()).hexdigest(),
                "Provider did not receive the exact edited bytes once")
        wait_until(lambda: not _queue(runner, conversation_id)["queue"]["entries"], "pending queue is empty")
        reply = wait_until(lambda: runner.visible_element_state(
            f'[data-pt-agent-message="assistant"][data-pt-agent-turn-id="{queued_turn["turnId"]}"]'),
            "original completed queued reply is visible")
        require(TERMINAL_RESPONSE in reply["text"], "The native reader did not show the actual completed reply")
        history = runner.conversation_readback(conversation_id)["messages"]
        users = [message for message in history if message["turnId"] == queued_turn["turnId"]
                 and message["role"] == "user"]
        require(len(users) == 1 and users[0]["content"] == edited_text
                and _value(runner, COMPOSER) == composer_text,
                "Receiver history kept stale input or execution consumed an unsent composer")
        runner.screenshots["edited-input-executed-once"] = runner.driver.get_screenshot_as_png()
        runner.station_readback.update(editedTurn=completed, cancelledTurn=cancelled, providerRequests=requests,
                                       finalHistory=history)
        runner.assertions.append({"id": "U09-queue", "status": "pass",
                                  "detail": "Native FIFO, offline conflict, original-position edit and reopen precede one exact input execution."})
        _verify_withdrawn_workspace(runner, gate, completed)
    except Exception:
        runner.journey_evidence["providerRequestsOnFailure"] = runner.minimum_provider_fixture.snapshot()
        runner.station_readback["activeTurnOnFailure"] = turn_diagnostics(runner, active)
        raise
    finally:
        gate.set()
