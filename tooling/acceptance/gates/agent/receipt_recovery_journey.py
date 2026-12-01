"""U13: recover one real file write after a native process cold restart."""

from __future__ import annotations

import json
import os
import secrets
import time
import uuid
from threading import Event
from pathlib import Path
from collections.abc import Mapping
from typing import TYPE_CHECKING, Any

from tooling.acceptance.gates.agent.chat_topic_scenarios import select_topic
from tooling.acceptance.gates.agent.queued_turn_oracle import (
    assert_fifo_progress, assert_queued_execution,
)
from tooling.acceptance.gates.agent.workspace_artifact_journey import (
    WRITE_TOOL, _read_editor, _sha256, prepare_artifact_workspace,
    _native_file_bytes, _native_file_exists, _open_native_file, _stage_workspace,
)
from tooling.acceptance.gates.agent.workspace_read_journey import DESKTOP_OWNER, SUCCEEDED
from tooling.acceptance.gates.agent.workspace_stop_journey import (
    launch, managed_write_model, turn_diagnostics,
)

if TYPE_CHECKING:
    from tooling.acceptance.gates.agent.native_agent_runner import AgentNativeJourney


def _effect_count(runner: AgentNativeJourney, tool_call_id: str) -> int | None:
    snapshot = runner.harness("controlGovernedToolReceiptScenario", {"action": "snapshot"})
    matches = [
        row for session in snapshot.get("sessions", [])
        for row in session.get("tool_call_side_effect_counts", [])
        if row.get("tool_call_id") == tool_call_id
    ]
    if len(matches) > 1:
        raise RuntimeError("The write has ambiguous device receipt counters")
    return matches[0]["side_effect_count"] if matches else None


def _timestamp_ns(value: Mapping[str, Any] | None) -> int:
    if not value or "seconds" not in value:
        raise RuntimeError("The original persisted event timestamp is missing")
    return int(value["seconds"]) * 1_000_000_000 + int(value.get("nanos", 0))


def _check_unknown_inspection(
    runner: AgentNativeJourney,
    turn: dict[str, Any],
    tool_id: str,
    output: Path,
    edited: bytes,
) -> None:
    from tooling.acceptance.gates.agent.native_agent_runner import require, wait_until

    before = turn_diagnostics(runner, turn)
    topic_before = runner.conversation_readback(turn["conversationId"])
    attempts = [row["attemptId"] for row in before["attempts"]]
    requests = runner.minimum_provider_fixture.snapshot()
    runner.station_readback["unknownReceiptBeforeInspectClick"] = before
    message_id = runner.driver.execute_script(
        "return document.querySelector(arguments[0]).closest('[data-pt-agent-message-id]')"
        ".dataset.ptAgentMessageId",
        f'[data-pt-agent-tool-call="{tool_id}"]',
    )
    message_selector = f'[data-pt-agent-message-id="{message_id}"]'
    runner.driver.execute_script(
        "document.querySelector(arguments[0])?.scrollIntoView({block:'center'})",
        f'{message_selector} [data-pt-agent-unknown-receipt-paused]',
    )
    pause = runner.wait_visible_element(
        f'{message_selector} [data-pt-agent-unknown-receipt-paused]',
        "explicit paused state with retained output",
    )
    require(bool(pause["text"].strip()), "Unknown receipt has no user guidance")
    controls = runner.driver.execute_script(
        """return [...document.querySelector(arguments[0]).querySelectorAll(
            '[data-pt-message-action]')].map(e => e.dataset.ptMessageAction);""",
        message_selector,
    )
    require("turnDetails" in controls and not set(controls).intersection({
        "retry", "regenerate", "delAndRegenerate", "delete", "continue", "branch",
    }), "Unknown receipt still offers a mutating message action")
    runner.dom_evidence["unknownReceiptReadOnlyControls"] = {
        "messageId": message_id, "turnId": turn["turnId"],
        "actions": controls, "pausedText": pause["text"],
    }
    portal_selector = f'[data-agent-turn-details="{turn["turnId"]}"]'
    runner.click_visible(
        f'{message_selector} [data-pt-agent-message-error-recovery="inspect-receipt"]',
        "Review original receipt on the interrupted Turn",
    )
    ready = runner.wait_visible_element(
        f'{portal_selector} [data-turn-details-state="ready"]',
        "Station readback of the exact original Turn",
    )
    require(turn["turnId"] in ready["text"], "Receipt details substituted another Turn")
    receipt_selector = (
        f'{portal_selector} [data-turn-details-receipt="{tool_id}"]'
        '[data-turn-details-receipt-status="unknown_side_effect"]'
    )
    receipt = runner.wait_visible_element(
        receipt_selector, "original ToolCall's persisted unknown receipt",
        attributes=("data-turn-details-receipt-result-id",),
    )
    require(receipt["attributes"]["data-turn-details-receipt-result-id"] is None,
            "Inspection fabricated a confirmed result")
    runner.dom_evidence["unknownReceiptInspectDetails"] = {
        "turn": ready, "receipt": receipt,
    }
    runner.screenshots["unknown-receipt-inspect-details"] = runner.driver.get_screenshot_as_png()
    runner.click_visible(f'{portal_selector} [data-pt-agent-portal-close]',
                         "Close the read-only receipt details")
    runner.driver.execute_script(
        "document.querySelector(arguments[0]).scrollIntoView({block:'center'})",
        f'{message_selector} [data-pt-message-action="turnDetails"]',
    )
    runner.click_visible(f'{message_selector} [data-pt-message-action="turnDetails"]',
                         "Read the same original receipt from the message footer")
    footer = runner.wait_visible_element(
        f'{portal_selector} [data-turn-details-state="ready"]',
        "original Turn readback from the message footer",
    )
    require(turn["turnId"] in footer["text"], "Footer substituted another Turn")
    runner.wait_visible_element(receipt_selector, "same persisted unknown receipt from the footer")
    # The product action above remains read-only. This supporting native BFF
    # check proves that a caller cannot bypass it and replay the physical write.
    retry_input = {
        "conversation_id": turn["conversationId"],
        "source_turn_id": turn["turnId"],
        "client_idempotency_key": f"unknown-receipt-{uuid.uuid4()}",
        "expected_conversation_version": topic_before["conversation"]["version"],
    }
    denials = [
        runner.invoke_readback_command("agent_retry_turn", retry_input, expect_error=True)
        for _ in range(2)
    ]
    runner.journey_evidence["unknownReceiptNativeRetryDenials"] = {
        "input": retry_input, "responses": denials, "evidenceRole": "supporting-native-bff",
    }
    for denial in denials:
        error = json.dumps(denial.get("error"), sort_keys=True)
        require(denial.get("rejected") is True and "INVALID_SOURCE_STATE" in error
                and "unknown tool side effect" in error,
                "Station did not reject retry using the original unknown receipt")
    started = time.monotonic()
    observations: list[dict[str, Any]] = []
    violations: set[str] = set()

    def observe() -> bool:
        replay = turn_diagnostics(runner, turn)
        topic = runner.conversation_readback(turn["conversationId"])
        calls = replay.get("toolCalls") or []
        current = {
            "attemptIds": [row["attemptId"] for row in replay["attempts"]],
            "toolCallIds": [row["toolCallId"] for row in calls],
            "toolStatuses": [row["status"] for row in calls],
            "providerRequests": runner.minimum_provider_fixture.snapshot(),
            "sideEffectCount": _effect_count(runner, tool_id),
            "fileSha256": _sha256(_native_file_bytes(runner, output)),
            "conversationVersion": topic["conversation"]["version"],
        }
        runner.station_readback["unknownReceiptAfterInspectClick"] = replay
        if not observations or observations[-1]["state"] != current:
            observations.append({"elapsedMs": int((time.monotonic() - started) * 1000),
                                 "state": current})
        if current["attemptIds"] != attempts:
            violations.add("Inspection admitted another attempt")
        if current["toolCallIds"] != [tool_id] or current["toolStatuses"] != [11]:
            violations.add("Inspection changed or created a ToolCall")
        if current["providerRequests"] != requests:
            violations.add("Inspection called the Provider again")
        if current["sideEffectCount"] != 1 or current["fileSha256"] != _sha256(edited):
            violations.add("Inspection repeated the effect or overwrote the owner's edit")
        if topic != topic_before:
            violations.add("Inspection or denied retry mutated the original Topic")
        return time.monotonic() - started >= 15

    wait_until(observe, "bounded no-replay observation after receipt inspection", timeout=25, interval=0.5)
    runner.journey_evidence["unknownReceiptInspectClick"] = {
        "observationSeconds": time.monotonic() - started,
        "observations": observations, "violations": sorted(violations),
    }
    runner.dom_evidence["unknownReceiptRuntimeAfterInspect"] = runner.runtime_snapshot()
    runner.screenshots["unknown-receipt-after-inspect"] = runner.driver.get_screenshot_as_png()
    require(not violations, "; ".join(sorted(violations)))


def _check_unknown_abandon(
    runner: AgentNativeJourney, turn: dict[str, Any], tool_id: str,
    output: Path, edited: bytes, agent_id: str,
) -> None:
    from tooling.acceptance.gates.agent.native_agent_runner import require, wait_until

    before = turn_diagnostics(runner, turn)
    topic_before = runner.conversation_readback(turn["conversationId"])
    requests_before = runner.minimum_provider_fixture.snapshot()
    portal = f'[data-agent-turn-details="{turn["turnId"]}"]'
    runner.click_visible(f'{portal} [data-turn-details-abandon-unknown]',
                         "End unknown receipt handling and retain the file")

    def abandoned() -> dict[str, Any] | None:
        current = turn_diagnostics(runner, turn)
        calls = current.get("toolCalls") or []
        require(len(calls) == 1 and calls[0]["toolCallId"] == tool_id,
                "Ending handling substituted the original receipt")
        return current if calls[0].get("unknownReceiptAbandonedAt") else None

    after = wait_until(abandoned, "Station's persisted original receipt owner decision", timeout=20)
    decision = after["toolCalls"][0]["unknownReceiptAbandonedAt"]
    receipt_selector = (
        f'{portal} [data-turn-details-receipt="{tool_id}"] '
        '[data-turn-details-receipt-abandoned="true"]'
    )
    runner.wait_visible_element(receipt_selector, "ended handling with retained unknown outcome")
    require(not runner.driver.find_elements("css selector", f'{portal} [data-turn-details-abandon-unknown]'),
            "Ended receipt still offers an unresolved decision")
    runner.screenshots["unknown-receipt-ended-details"] = runner.driver.get_screenshot_as_png()
    runner.click_visible(f'{portal} [data-pt-agent-portal-close]', "Close ended receipt details")
    runner.wait_visible_element('[data-pt-agent-unknown-receipt-ended]',
                                "original message projects retained output after handling ended")
    runner.screenshots["unknown-receipt-ended-message"] = runner.driver.get_screenshot_as_png()
    # Repeated delivery uses the same original BFF owner and cannot re-execute.
    acknowledgements = [
        runner.invoke_readback_command("agent_cancel_turn", {"turn_id": turn["turnId"]})
        for _ in range(2)
    ]
    runner.journey_evidence["unknownReceiptRepeatedEndAcknowledgements"] = acknowledgements
    runner.step("reopen_after_unknown_receipt_end", runner.restart_native_runtime)
    runner.navigate_and_configure()
    runner.select_agent_chat(agent_id)
    select_topic(runner, turn["conversationId"])
    runner.wait_visible_element('[data-pt-agent-unknown-receipt-ended]',
                                "persisted ended handling after another process cold restart")
    runner.screenshots["unknown-receipt-ended-after-reopen"] = runner.driver.get_screenshot_as_png()
    started = time.monotonic()
    observations: list[dict[str, Any]] = []

    def no_replay() -> bool:
        current = abandoned()
        require(current is not None, "Reopening lost the original owner decision")
        call = current["toolCalls"][0]
        require(call["status"] == 11 and not call.get("resultId") and not call.get("result")
                and call["unknownReceiptAbandonedAt"] == decision,
                "Ending handling changed the unknown receipt or duplicated its decision")
        require(current["attempts"] == before["attempts"] and current["status"] == before["status"]
                and current.get("terminalReason") == before.get("terminalReason"),
                "Ending handling rewrote original terminal execution history")
        require(runner.conversation_readback(turn["conversationId"]) == topic_before,
                "Ending handling rewrote original Topic history")
        requests = runner.minimum_provider_fixture.snapshot()
        require(requests == requests_before and _effect_count(runner, tool_id) == 1
                and _native_file_bytes(runner, output) == edited,
                "Ending handling replayed execution or overwrote retained user files")
        observations.append({"elapsedMs": int((time.monotonic() - started) * 1000),
                             "fileSha256": _sha256(edited), "sideEffectCount": 1,
                             "providerRequestCount": len(requests)})
        runner.station_readback["unknownReceiptAfterEndAndReopen"] = current
        return time.monotonic() - started >= 15

    wait_until(no_replay, "no effects after ending and reopening receipt handling", timeout=25, interval=1)
    runner.journey_evidence["unknownReceiptSafeAbandon"] = {
        "decision": decision, "observations": observations,
        "originalTurnId": turn["turnId"], "originalToolCallId": tool_id,
    }
    runner.journey_evidence["userExitUnverified"] = False
    runner.assertions.append({"id": "U13-unknown-safe-abandon-retains-file", "status": "pass"})


def run_receipt_recovery(runner: AgentNativeJourney) -> None:
    from tooling.acceptance.gates.agent.native_agent_runner import require, wait_until

    cell = os.environ.get("PT_U13_RECEIPT_CELL", "")
    require(cell in {"CR-04N", "CR-05"}, "Select exactly one U13 receipt boundary")
    require(runner.approved_profile == "two", "Receipt fault control requires Profile two")
    run_id = os.environ.get("PT_ACCEPTANCE_RUN_ID", "").strip()
    require(bool(run_id), "Receipt fault control requires its parent deployment run identity")
    direction_unknown = os.environ.get("PT_U14_DIRECTION_CASE") == "unknown"
    require(not direction_unknown or cell == "CR-04N", "Unknown direction requires the unknown receipt boundary")
    runner.journey_evidence["selectedReceiptBoundary"] = cell
    runner.journey_evidence["receiptRunId"] = run_id
    marker = secrets.token_hex(8)
    workspace = runner.run_root / f"u13-receipt-{marker}"
    (workspace / "stop").mkdir(parents=True)
    workspace = _stage_workspace(runner, workspace)
    output = workspace / "stop/summary.md"
    original = f"# Receipt fixture {marker}\n\nWritten by the tool.\n".encode()
    edited = f"# Receipt fixture {marker}\n\nEdited by the owner while Desktop was stopped.\n".encode()

    def setup_model() -> dict[str, str]:
        model = managed_write_model(runner, marker, original)
        # This Journey makes one write and then ends. The U11 continuation
        # fixture is not part of the receipt recovery assertion.
        runner.minimum_provider_fixture.server.continuation_tool_arguments = None
        if direction_unknown:
            runner.minimum_provider_fixture.server.continuation_tool_arguments = _direction_arguments
            runner.minimum_provider_fixture.server.repeat_tool_once_after_result = True
        return model

    device = runner.step("prepare_receipt_workspace", lambda: prepare_artifact_workspace(
        runner, workspace, wait_until, require, setup_model=setup_model, thinking_mode="auto",
    ))
    [agent_id] = runner.lifecycle_fixture_ids
    scenario: dict[str, Any] | None = None
    pending: dict[str, Any] | None = None
    try:
        scenario = runner.step("arm_original_receipt_boundary", lambda: runner.harness(
            "controlGovernedToolReceiptScenario", {
                "action": "prepare", "runId": run_id,
                "scenarioExecutionId": str(uuid.uuid4()), "cell": cell,
            },
        ))
        handle = scenario["prepared"]["scenarioHandle"]
        barrier = scenario["armed"]["barrier"]
        require(barrier == {
            "CR-04N": "executor-effect-before-applied",
            "CR-05": "executor-applied-before-result",
        }[cell], "The armed hook is not the selected receipt boundary")
        turn = launch(
            runner,
            'Call local_file_write once with {"path":"stop/summary.md","content":'
            f'{json.dumps(original.decode())}}}. Reply only Done after the tool result.',
            wait_until,
        )
        reached = runner.step("wait_for_physical_write_boundary", lambda: runner.harness(
            "controlGovernedToolReceiptScenario",
            {"action": "wait", "scenarioHandle": handle, "barrier": barrier},
            timeout=45,
        ))
        require(reached["reached"] is True and _native_file_bytes(runner, output) == original,
                "The actual file write did not reach the controlled receipt boundary")
        before = turn_diagnostics(runner, turn)
        [call] = before["toolCalls"]
        tool_id = call["toolCallId"]
        require(call["toolName"] == WRITE_TOOL and call["executionOwner"] == DESKTOP_OWNER
                and call["targetDeviceId"] == device["device_id"]
                and not call.get("resultId") and not call.get("result"),
                "Station accepted a result before the controlled process interruption")
        runner.station_readback["receiptBeforeColdRestart"] = before
        runner.journey_evidence["receiptScenario"] = scenario
        runner.screenshots["write-before-cold-restart"] = runner.driver.get_screenshot_as_png()
        if direction_unknown:
            direction_text = json.dumps({
                "path": "stop/revised.md", "content": f"Must remain unapplied after unknown A {marker}.",
            })
            runner.set_input_value("[data-pt-agent-composer-input]", direction_text,
                                   "new direction while A has no confirmed receipt")
            runner.click_visible("[data-pt-agent-turn-direction-submit]", "adjust original A before interruption")

            def received_direction() -> dict[str, Any] | None:
                value = runner.harness("getTurnDirectionEvidence", {
                    "conversationId": turn["conversationId"], "turnId": turn["turnId"],
                })
                rows = value["response"]["directions"]
                return rows[0] if len(rows) == 1 and rows[0]["text"] == direction_text else None

            pending = wait_until(received_direction, "original direction durably received before native kill", timeout=20)
            _retained_direction(runner, turn, pending)
            runner.station_readback["unknownDirectionBeforeRestart"] = pending
            runner.screenshots["unknown-direction-before-interruption"] = runner.driver.get_screenshot_as_png()

        def edit_while_stopped() -> None:
            require(runner.driver is None and runner.tauri_driver is None,
                    "The owner edit must occur after the original native runtime stopped")
            runner.runtime_binding.replace_native_fixture_file(
                runner.client["id"], output, edited, expected=original,
            )
            runner.journey_evidence["fileBytes"] = {
                "toolSha256": _sha256(original), "ownerEditSha256": _sha256(edited),
            }

        restart = runner.step("cold_restart_with_owner_edit", lambda: runner.restart_native_runtime(
            while_stopped=edit_while_stopped,
        ))
        runner.journey_evidence["nativeRestart"] = restart
        require(restart["restarted"] and restart["storageRootPreserved"],
                "Cold restart did not retain the native receipt storage")

        def reopen_original_topic() -> None:
            runner.navigate_and_configure()
            runner.select_agent_chat(agent_id)
            select_topic(runner, turn["conversationId"])

        runner.step("reopen_original_topic", reopen_original_topic)
        runner.harness("controlGovernedToolReceiptScenario", {
            "action": "release", "scenarioHandle": handle, "barrier": barrier,
        })
        expected_status = SUCCEEDED if cell == "CR-05" else 11

        def recovered() -> dict[str, Any] | None:
            replay = turn_diagnostics(runner, turn)
            calls = replay.get("toolCalls") or []
            require(len(calls) == 1 and calls[0]["toolCallId"] == tool_id,
                    "Recovery created or substituted a ToolCall")
            runner.station_readback["receiptAfterColdRestart"] = replay
            return replay if calls[0]["status"] == expected_status else None

        after = runner.step("recover_original_receipt", lambda: wait_until(
            recovered, "original file receipt settles after cold restart", timeout=70,
        ))
        effect_count = wait_until(lambda: _effect_count(runner, tool_id),
                                  "device's durable per-ToolCall effect counter", timeout=20)
        require(effect_count == 1 and _native_file_bytes(runner, output) == edited,
                "Recovery repeated the write or overwrote the owner's subsequent edit")
        runner.journey_evidence["sideEffectCount"] = effect_count
        receipt = after["toolCalls"][0]
        requests = runner.minimum_provider_fixture.snapshot()
        continuations = [row for row in requests if row["hasToolResult"] and not row["followUpRequest"]]
        runner.journey_evidence["providerRequests"] = requests
        if cell == "CR-05":
            require(receipt["sideEffectReceiptId"] and receipt["resultId"]
                    and _sha256(original) in receipt["result"] and len(continuations) == 1,
                    "APPLIED recovery did not submit the original stored result once")
        else:
            require(not receipt.get("resultId") and not receipt.get("result") and not continuations,
                    "Unknown side effect must not produce a result or model continuation")
        tool_selector = f'[data-pt-agent-tool-call="{tool_id}"]'
        receipt_selector = f'{tool_selector} [data-pt-agent-tool-receipt-status]'
        runner.wait_visible_element(receipt_selector, "original receipt in native Topic")
        visible = runner.driver.execute_script(
            "return document.querySelector(arguments[0]).dataset.ptAgentToolReceiptStatus",
            receipt_selector,
        )
        require(visible == ("success" if cell == "CR-05" else "unknown_side_effect"),
                "Native ToolCall status disagrees with the recovered Station receipt")
        if cell == "CR-04N":
            runner.dom_evidence["unknownReceiptRuntime"] = runner.runtime_snapshot()
            runner.dom_evidence["unknownReceiptControls"] = runner.driver.execute_script(
                """const card = document.querySelector(arguments[0]);
                const visible = e => Boolean(e.getClientRects().length)
                    && getComputedStyle(e).visibility !== 'hidden';
                const action = e => ({
                    text: e.textContent.trim(), label: e.getAttribute('aria-label'),
                    disabled: e.disabled, attributes: Object.fromEntries(
                        [...e.attributes].filter(a => a.name.startsWith('data-pt-'))
                            .map(a => [a.name, a.value])),
                });
                return {
                    toolActions: [...card.querySelectorAll('button')].filter(visible).map(action),
                    stop: [...document.querySelectorAll('[data-pt-agent-stop]')]
                        .filter(visible).map(action),
                    terminalStates: [...document.querySelectorAll('[data-pt-agent-terminal-status]')]
                        .filter(visible).map(e => e.dataset.ptAgentTerminalStatus),
                };""",
                tool_selector,
            )
        runner.screenshots["receipt-after-cold-restart"] = runner.driver.get_screenshot_as_png()
        opened = _read_editor(runner, lambda: _open_native_file(runner, output),
                              "receipt-owner-edit-in-system-editor", wait_until)
        require(opened == edited, "The owner's retained file is not readable in the system editor")
        runner.journey_evidence["userExitUnverified"] = True
        runner.assertions.append({"id": f"U13-{cell}-cold-file-recovery", "status": "pass"})
        if cell == "CR-04N":
            if pending is not None:
                runner.station_readback["unknownDirectionAfterRestart"] = _retained_direction(runner, turn, pending)
            runner.step("unknown_receipt_inspection_must_not_replay", lambda: _check_unknown_inspection(
                runner, turn, tool_id, output, edited,
            ))
            runner.step("unknown_receipt_safe_abandon_retains_file", lambda: _check_unknown_abandon(
                runner, turn, tool_id, output, edited, agent_id,
            ))
            if pending is not None:
                retained = _retained_direction(runner, turn, pending)
                current = turn_diagnostics(runner, turn)
                requests = runner.minimum_provider_fixture.snapshot()
                require(len(current["toolCalls"]) == 1 and current["toolCalls"][0]["toolCallId"] == tool_id
                        and not _native_file_exists(runner, workspace / "stop/revised.md")
                        and not any(row.get("hasToolResult") and not row.get("followUpRequest") for row in requests)
                        and not any(message.get("content") == pending["text"]
                                    for request in requests for message in request.get("inputMessages", [])),
                        "Unknown A applied the pending direction or dispatched B after inspection or abandonment")
                runner.station_readback["unknownDirectionAfterAbandonAndReopen"] = retained
                runner.screenshots["unknown-direction-retained-after-abandon"] = runner.driver.get_screenshot_as_png()
                runner.assertions.append({"id": "U15-unknown-A-retains-unapplied-direction-and-no-B", "status": "pass"})
    finally:
        if scenario is not None:
            cleanup = runner.harness("controlGovernedToolReceiptScenario", {
                "action": "cleanup", "scenarioHandle": scenario["prepared"]["scenarioHandle"],
            })
            runner.journey_evidence["receiptScenarioCleanup"] = cleanup


def _direction_arguments(payload: Mapping[str, Any]) -> dict[str, Any]:
    """B is derived from the actual latest user input received by the Provider."""
    messages = payload.get("messages")
    if not isinstance(messages, list):
        raise ValueError("missing original model messages")
    users = [row for row in messages if isinstance(row, Mapping) and row.get("role") == "user"]
    if not users:
        raise ValueError("missing direction message")
    arguments = json.loads(users[-1].get("content") or "")
    if not isinstance(arguments, dict) or set(arguments) != {"path", "content"}:
        raise ValueError("the actual direction is not a file instruction")
    if not isinstance(arguments["path"], str) or not isinstance(arguments["content"], str):
        raise ValueError("invalid file instruction")
    return arguments


def _retained_direction(
    runner: AgentNativeJourney, turn: dict[str, Any], pending: dict[str, Any],
) -> dict[str, Any]:
    from tooling.acceptance.gates.agent.native_agent_runner import require

    value = runner.harness("getTurnDirectionEvidence", {
        "conversationId": turn["conversationId"], "turnId": turn["turnId"],
    })
    retained = next((row for row in value["response"]["directions"]
                     if row["directionId"] == pending["directionId"]), None)
    require(retained is not None and retained["status"] == "pending"
            and retained["text"] == pending["text"] and not retained.get("appliedAt"),
            "Blocked continuation lost or applied the original pending direction")
    visible = runner.wait_visible_element(
        f'[data-pt-agent-turn-directions="{turn["turnId"]}"] '
        f'[data-pt-agent-turn-direction="{pending["directionId"]}"]'
        '[data-pt-agent-turn-direction-state="pending"]',
        "unapplied direction remains readable on its original task",
    )
    require(pending["text"] in visible["text"], "Native UI lost the retained direction bytes")
    return value


def _check_blocked_direction(
    runner: AgentNativeJourney, turn: dict[str, Any], call_a: dict[str, Any],
    pending: dict[str, Any], workspace: Path, original: bytes, kind: str,
) -> None:
    from tooling.acceptance.gates.agent.native_agent_runner import require, wait_until

    terminal_status = 13 if kind == "cancel" else 12

    def settled() -> dict[str, Any] | None:
        value = turn_diagnostics(runner, turn)
        runner.station_readback["directionBlockedLastTurn"] = value
        calls = value.get("toolCalls") or []
        require(len(calls) == 1 and calls[0]["toolCallId"] == call_a["toolCallId"],
                "Blocked original task dispatched or substituted a tool")
        return value if value["status"] == terminal_status and calls[0]["status"] == SUCCEEDED else None

    final = wait_until(settled, "original A settles without a B after " + kind, timeout=70)
    receipt = final["toolCalls"][0]
    require(receipt.get("resultId") and _sha256(original) in receipt.get("result", "")
            and receipt["executionAttemptCount"] == 1,
            "Blocking the next step damaged or repeated A's actual receipt")
    retained = _retained_direction(runner, turn, pending)
    attempts = [row["attemptId"] for row in final["attempts"]]
    started = time.monotonic()
    observations: list[dict[str, Any]] = []

    def no_b() -> bool:
        value = turn_diagnostics(runner, turn)
        rows = value.get("toolCalls") or []
        requests = runner.minimum_provider_fixture.snapshot()
        effect_count = _effect_count(runner, call_a["toolCallId"])
        state = {
            "status": value["status"], "attemptIds": [row["attemptId"] for row in value["attempts"]],
            "callIds": [row["toolCallId"] for row in rows], "effectCount": effect_count,
            "providerRequests": len(requests),
            "fileSha256": _sha256(_native_file_bytes(runner, workspace / "stop/summary.md")),
        }
        if not observations or observations[-1]["state"] != state:
            observations.append({"elapsedMs": int((time.monotonic() - started) * 1000), "state": state})
        require(state["status"] == terminal_status and state["attemptIds"] == attempts
                and state["callIds"] == [call_a["toolCallId"]] and effect_count == 1
                and state["fileSha256"] == _sha256(original),
                "Blocked direction replayed A, admitted another attempt or changed the original file")
        require(not any(_native_file_exists(runner, workspace / "stop" / name)
                        for name in ("revised.md", "planned.md", "withdrawn.md")),
                "Blocked direction produced a B or a superseded file")
        require(not any(message.get("content") == pending["text"]
                        for request in requests for message in request.get("inputMessages", [])),
                "Unapplied direction leaked into a Provider request on this or another task")
        current = runner.harness("getTurnDirectionEvidence", {
            "conversationId": turn["conversationId"], "turnId": turn["turnId"],
        })
        require(current["response"]["directions"] == retained["response"]["directions"],
                "The retained direction changed after original task settlement")
        return time.monotonic() - started >= 15

    wait_until(no_b, "bounded no-replay and no-direction-leak observation", timeout=25, interval=0.5)
    runner.station_readback["directionBlockedFinal"] = {"turn": final, "directions": retained}
    runner.journey_evidence["directionBlockedObservation"] = {
        "kind": kind, "seconds": time.monotonic() - started, "observations": observations,
    }
    runner.dom_evidence["directionBlockedRuntime"] = runner.runtime_snapshot()
    if kind == "revoke":
        runner.station_readback["directionRevocationConversation"] = runner.conversation_readback(turn["conversationId"])
        message = f'[data-pt-agent-message="assistant"][data-pt-agent-turn-id="{turn["turnId"]}"]'
        runner.dom_evidence["directionRevocationBeforeTypedAssertion"] = runner.driver.execute_script(
            "return Array.from(document.querySelectorAll(arguments[0])).map(el => ({"
            "text:el.textContent, attributes:Object.fromEntries(Array.from(el.attributes)"
            ".filter(a=>a.name.startsWith('data-pt-')).map(a=>[a.name,a.value]))}))", message,
        )
        runner.driver.execute_script(
            "document.querySelector(arguments[0])?.scrollIntoView({block:'center'})", message,
        )
        typed = runner.wait_visible_element(
            f'{message}[data-pt-agent-error-type="INVALID_SOURCE_STATE"]',
            "original task retains the typed permission denial",
            attributes=("data-pt-agent-error-type",),
        )
        toggle = f'{message} [data-pt-agent-message-error-toggle]'
        runner.click_visible(toggle, "Read the original task's concrete revoked-binding reason")
        detail = runner.wait_visible_element(
            f'{message} [data-pt-agent-message-error-text]',
            "concrete revoked-binding error on the original task",
        )
        require("READY capability binding is stale or unavailable" in detail["text"],
                "Revocation still displays only a generic continuation failure")
        runner.dom_evidence["directionRevocationTypedError"] = {"message": typed, "detail": detail}
    if kind == "cancel":
        def queue_settled() -> dict[str, Any] | None:
            value = runner.runtime_snapshot()
            operations = value.get("scopedOperations") or []
            successors = [row for row in operations if row.get("turnId") != turn["turnId"]]
            return value if len(successors) == 1 and successors[0].get("runState") == "completed" \
                and not value.get("isStreaming") else None

        runner.dom_evidence["directionBlockedRuntime"] = wait_until(
            queue_settled, "independent FIFO successor completes after original task cancellation", timeout=25,
        )
    runner.screenshots[f"direction-{kind}-retained-no-B"] = runner.driver.get_screenshot_as_png()
    runner.assertions.append({"id": f"U14-U15-{kind}-retains-A-and-unapplied-direction", "status": "pass"})


def _check_late_direction(
    runner: AgentNativeJourney, turn: dict[str, Any], late_text: str,
) -> None:
    from tooling.acceptance.gates.agent.native_agent_runner import require, wait_until

    def provider_dispatched() -> list[dict[str, Any]] | None:
        rows = runner.minimum_provider_fixture.snapshot()
        return rows if any(row.get("hasToolResult") and not row.get("followUpRequest") for row in rows) else None

    requests = wait_until(
        provider_dispatched,
        "actual next Provider request has consumed the original boundary", timeout=25,
    )
    evidence = wait_until(
        lambda: value if (value := runner.harness("getTurnDirectionEvidence", {
            "conversationId": turn["conversationId"], "turnId": turn["turnId"],
        }))["response"]["boundaryState"] == "unavailable" else None,
        "Station confirms the original boundary is already consumed", timeout=15,
    )
    runner.set_input_value("[data-pt-agent-composer-input]", late_text, "late direction remains an editable draft")
    button = runner.wait_visible_element(
        "[data-pt-agent-turn-direction-submit]", "closed boundary explains why adjustment cannot be applied",
        attributes=("aria-disabled", "title"),
    )
    require(button["attributes"]["aria-disabled"] == "true" and bool(button["attributes"]["title"]),
            "Consumed boundary lacks a disabled adjustment control and concrete guidance")
    runner.set_input_value("[data-pt-agent-composer-input]", late_text + " edited", "edit the retained late draft")
    runner.set_input_value("[data-pt-agent-composer-input]", late_text, "retain the original late draft")
    denial = runner.harness("getTurnDirectionEvidence", {
        "conversationId": turn["conversationId"], "turnId": turn["turnId"], "lateText": late_text,
    })
    rejected = denial["lateSubmission"]
    require(rejected["rejected"] is True and "already started" in json.dumps(rejected),
            "Native BFF failed to reject a fresh command at the exact consumed original boundary")
    after = runner.harness("getTurnDirectionEvidence", {
        "conversationId": turn["conversationId"], "turnId": turn["turnId"],
    })
    require(after["response"]["directions"] == evidence["response"]["directions"],
            "Late submission created or changed a direction")
    runner.station_readback["directionLateDenied"] = {"before": evidence, "denial": denial, "after": after}
    runner.journey_evidence["directionProviderAtLateAttempt"] = requests
    runner.dom_evidence["directionLateDisabledControl"] = button
    runner.screenshots["direction-late-editable-draft"] = runner.driver.get_screenshot_as_png()


def run_turn_direction_boundary(runner: AgentNativeJourney) -> None:
    """Extend the original receipt Journey at CR-06 or CR-05, with real A and B."""
    from tooling.acceptance.gates.agent.native_agent_runner import require, wait_until
    from tooling.acceptance.gates.agent.workspace_read_journey import COMPOSER

    cell = os.environ.get("PT_U14_DIRECTION_CELL", "")
    require(cell in {"CR-06", "CR-05"}, "Select one original Turn direction boundary")
    kind = os.environ.get("PT_U14_DIRECTION_CASE", "positive")
    require(kind in {"positive", "cancel", "revoke", "late"}, "Select an implemented original direction case")
    require(kind != "late" or cell == "CR-06", "Late submission uses the settled original boundary")
    require(kind != "cancel" or cell == "CR-06", "Cancellation preserves an already settled A receipt")
    require(kind != "revoke" or cell == "CR-05", "Revocation must occur while the original A is running")
    runner.journey_evidence["selectedDirectionCase"] = kind
    require(runner.approved_profile == "two", "Direction boundary control requires Profile two")
    run_id = os.environ.get("PT_ACCEPTANCE_RUN_ID", "").strip()
    require(bool(run_id), "Direction control requires the parent runtime identity")
    marker = secrets.token_hex(8)
    workspace = runner.run_root / f"turn-direction-{marker}"
    (workspace / "stop").mkdir(parents=True)
    workspace = _stage_workspace(runner, workspace)
    original = f"# Original tool A\nBatch {marker}\n".encode()
    revised = f"# Revised tool B\nBatch {marker}\nRule from the new user direction.\n".encode()
    direction_text = json.dumps({"path": "stop/revised.md", "content": revised.decode()}, ensure_ascii=False)
    late_text = json.dumps({"path": "stop/late.md", "content": f"Late draft {marker} must not execute."})
    next_request_gate = Event() if kind == "late" else None

    def setup_model() -> dict[str, str]:
        model = managed_write_model(runner, marker, original)
        fixture = runner.minimum_provider_fixture.server
        fixture.continuation_tool_arguments = _direction_arguments
        fixture.repeat_tool_once_after_result = True
        fixture.terminal_user_prompts = {"Retain this independent queued input."}
        if next_request_gate is not None:
            fixture.response_gate = next_request_gate
            fixture.response_gate_phase = "continuation"
            fixture.response_gate_timeout_seconds = 60
        return model

    device = runner.step("prepare_original_direction_workspace", lambda: prepare_artifact_workspace(
        runner, workspace, wait_until, require, setup_model=setup_model, thinking_mode="auto",
    ))
    [agent_id] = runner.lifecycle_fixture_ids
    scenario: dict[str, Any] | None = None
    turn: dict[str, Any] | None = None
    succeeded = False

    def directions() -> dict[str, Any]:
        return runner.harness("getTurnDirectionEvidence", {
            "conversationId": turn["conversationId"], "turnId": turn["turnId"],
        })

    try:
        scenario = runner.step("arm_original_direction_boundary", lambda: runner.harness(
            "controlGovernedToolReceiptScenario", {
                "action": "prepare", "runId": run_id,
                "scenarioExecutionId": str(uuid.uuid4()), "cell": cell,
            },
        ))
        handle, barrier = scenario["prepared"]["scenarioHandle"], scenario["armed"]["barrier"]
        turn = launch(runner, "Write stop/summary.md, then write stop/planned.md using local_file_write. "
                      "The second file's original rule is superseded if the user adds a new direction.", wait_until)
        reached = runner.step("wait_for_original_A_boundary", lambda: runner.harness(
            "controlGovernedToolReceiptScenario",
            {"action": "wait", "scenarioHandle": handle, "barrier": barrier}, timeout=45,
        ))
        before = turn_diagnostics(runner, turn)
        runner.station_readback["directionOriginalBoundary"] = {"barrier": reached, "turn": before}
        runner.journey_evidence["directionProviderAtOriginalBoundary"] = runner.minimum_provider_fixture.snapshot()
        output_a = workspace / "stop/summary.md"
        require(reached["reached"] and _native_file_bytes(runner, output_a) == original,
                "Original A did not produce its real bytes before the selected boundary: "
                + json.dumps(before.get("toolCalls") or [], sort_keys=True))
        [call_a] = before["toolCalls"]
        require(call_a["toolName"] == WRITE_TOOL and call_a["executionOwner"] == DESKTOP_OWNER
                and call_a["targetDeviceId"] == device["device_id"], "A has the wrong execution owner")
        expected_boundary = "settled" if cell == "CR-06" else "running_tool"
        wait_until(lambda: value if (value := directions())["response"]["boundaryState"] == expected_boundary else None,
                   "Station reports the actual eligible direction boundary", timeout=20)
        if cell == "CR-06":
            require(call_a["status"] == SUCCEEDED and call_a.get("resultId"),
                    "Settled boundary did not preserve A's actual result")
        else:
            require(not call_a.get("resultId"), "Running boundary fabricated A's result")

        runner.set_input_value(COMPOSER, "Retain this independent queued input.", "separate queued input")
        runner.click_visible("[data-pt-agent-composer-queue]", "keep a separate FIFO input")
        queue_before = wait_until(lambda: value if len((value := runner.harness(
            "getFoundationQueueEditEvidence", {"conversationId": turn["conversationId"]},
        ))["queue"]["entries"]) == 1 else None, "original independent queue identity", timeout=20)
        history_before = runner.conversation_readback(turn["conversationId"])["messages"]

        # Withdraw a real accepted direction first, preserving its original text.
        withdrawn_text = json.dumps({"path": "stop/withdrawn.md", "content": "This must not execute."})
        runner.set_input_value(COMPOSER, withdrawn_text, "direction explicitly withdrawn before continuation")
        runner.click_visible("[data-pt-agent-turn-direction-submit]", "adjust the original task")
        withdrawn = wait_until(lambda: value if len((value := directions())["response"]["directions"]) == 1
                               else None, "first retained direction", timeout=20)["response"]["directions"][0]
        runner.click_visible(f'[data-pt-agent-turn-direction-withdraw="{withdrawn["directionId"]}"]',
                             "withdraw only the first direction")
        runner.wait_visible_element(
            f'[data-pt-agent-turn-direction="{withdrawn["directionId"]}"][data-pt-agent-turn-direction-state="cancelled"]',
            "withdrawn direction remains readable with its original text",
        )
        runner.set_input_value(COMPOSER, direction_text, "new rule for actual tool B")
        runner.click_visible("[data-pt-agent-turn-direction-submit]", "send the actual revised direction")
        accepted = wait_until(lambda: value if len((value := directions())["response"]["directions"]) == 2
                              else None, "Station retains both direction identities", timeout=20)
        pending = accepted["response"]["directions"][1]
        require(pending["status"] == "pending" and pending["text"] == direction_text
                and accepted["response"]["directions"][0]["text"] == withdrawn_text,
                "Submission lost original direction bytes or state")
        runner.wait_visible_element(
            f'[data-pt-agent-turn-direction="{pending["directionId"]}"][data-pt-agent-turn-direction-state="pending"]',
            "new direction waits on the actual original tool boundary",
        )
        duplicate = runner.harness("getTurnDirectionEvidence", {
            "conversationId": turn["conversationId"], "turnId": turn["turnId"], "repeatOriginal": True,
        })
        require(duplicate["repeated"]["direction"]["directionId"] == pending["directionId"]
                and len(directions()["response"]["directions"]) == 2, "Duplicate created another direction")
        queue_held = runner.harness("getFoundationQueueEditEvidence", {"conversationId": turn["conversationId"]})
        require(assert_fifo_progress(queue_before["queue"]["entries"], queue_held["queue"]["entries"]) == 0,
                "Direction submission consumed the queue while its original boundary was held")
        runner.station_readback["directionBeforeContinuation"] = {
            "turn": before, "directions": accepted, "duplicate": duplicate, "queue": queue_before,
            "queueAfterDirectionsWhileHeld": queue_held, "history": history_before,
        }
        runner.screenshots["direction-pending-original-boundary"] = runner.driver.get_screenshot_as_png()

        if kind in {"cancel", "revoke"}:
            if kind == "cancel":
                runner.click_visible("[data-pt-agent-stop]", "cancel the original task with its pending direction")
                wait_until(lambda: value if (value := turn_diagnostics(runner, turn))["status"] == 13 else None,
                           "Station acknowledges the original task cancellation", timeout=20)
            else:
                from tooling.acceptance.gates.agent.mcp_binding_revocation_journey import inventory

                # Built-in filesystem bindings have no proactive Profile
                # switch. Revoke through the existing native authority API as
                # a supporting fault, retaining real UI direction submission
                # and receiver-visible no-B assertions as the product Journey.
                mutation = runner.step("revoke_exact_running_write_binding", lambda: runner.harness(
                    "revokeWorkspaceWriteFixtureBinding",
                    {"agentId": agent_id, "turnId": turn["turnId"]},
                ))
                binding = mutation["before"]

                def revoked() -> dict[str, Any] | None:
                    value = next(row for row in inventory(runner, agent_id)["bindings"]
                                 if row["bindingId"] == binding["bindingId"])
                    return value if not value["enabled"] and int(value["revision"]) > int(binding["revision"]) else None

                disabled = wait_until(revoked, "Station persists the exact binding revocation", timeout=20)
                runner.station_readback["directionRevokedBinding"] = {
                    "before": binding, "after": disabled, "mutation": mutation,
                }
                runner.screenshots["direction-revoked-while-A-running"] = runner.driver.get_screenshot_as_png()
            runner.harness("controlGovernedToolReceiptScenario", {
                "action": "release", "scenarioHandle": handle, "barrier": barrier,
            })
            runner.step("blocked_direction_retains_original_receipt", lambda: _check_blocked_direction(
                runner, turn, call_a, pending, workspace, original, kind,
            ))
            succeeded = True
            return

        if cell == "CR-05":
            runner.step("direction_native_cold_restart", runner.restart_native_runtime)
            runner.navigate_and_configure()
            runner.select_agent_chat(agent_id)
            select_topic(runner, turn["conversationId"])
            def restored_direction() -> dict[str, Any] | None:
                value = directions()
                retained = next((
                    row for row in value["response"]["directions"]
                    if row["directionId"] == pending["directionId"]
                    and row["text"] == direction_text
                    and row["status"] in {"pending", "applied"}
                ), None)
                return value if retained else None

            try:
                restored = wait_until(
                    restored_direction,
                    "original accepted direction retained after native cold restart", timeout=20,
                )
                retained = next(row for row in restored["response"]["directions"]
                                if row["directionId"] == pending["directionId"])
                runner.wait_visible_element(
                    f'[data-pt-agent-turn-direction="{pending["directionId"]}"]'
                    f'[data-pt-agent-turn-direction-state="{retained["status"]}"]',
                    "actual retained original direction state after native cold restart",
                )
            finally:
                runner.station_readback["directionAfterColdRestart"] = {
                    "turn": turn_diagnostics(runner, turn), "directions": directions(),
                }
                runner.station_readback["directionCapabilityAfterColdRestart"] = runner.harness(
                    "debugCapabilitySnapshot",
                )
                runner.journey_evidence["directionProviderAfterColdRestart"] = runner.minimum_provider_fixture.snapshot()
                runner.dom_evidence["directionRuntimeAfterColdRestart"] = runner.runtime_snapshot()
            require(directions()["originalRequest"] == duplicate["originalRequest"],
                    "Reopening changed the original idempotency request")
            runner.screenshots["direction-pending-after-reopen"] = runner.driver.get_screenshot_as_png()

        queue_after = runner.harness("getFoundationQueueEditEvidence", {"conversationId": turn["conversationId"]})
        runner.station_readback["directionQueueAfterReopen"] = queue_after
        after_reopen = turn_diagnostics(runner, turn)
        runner.station_readback["directionTurnAfterReopen"] = after_reopen
        require(after_reopen.get("status") not in (12, 13, 14),
                "Original task failed before FIFO comparison: " + str(after_reopen.get("terminalReason")))
        consumed = assert_fifo_progress(queue_before["queue"]["entries"], queue_after["queue"]["entries"])
        require(cell == "CR-05" or consumed == 0,
                "Queue advanced while the original settled boundary was still held")
        runner.journey_evidence["directionQueueConsumedPrefixAfterReopen"] = consumed
        runner.harness("controlGovernedToolReceiptScenario", {
            "action": "release", "scenarioHandle": handle, "barrier": barrier,
        })
        if next_request_gate is not None:
            try:
                runner.step("late_direction_at_consumed_original_boundary", lambda: _check_late_direction(
                    runner, turn, late_text,
                ))
            finally:
                next_request_gate.set()
                runner.minimum_provider_fixture.server.response_gate = None

        def finished() -> dict[str, Any] | None:
            value = turn_diagnostics(runner, turn)
            runner.station_readback["directionLastTurn"] = value
            calls = value.get("toolCalls") or []
            require(len(calls) <= 2, "The original task dispatched an extra tool")
            if value.get("status") in (12, 13, 14):
                raise RuntimeError(f"Original direction execution failed: {value.get('terminalReason')}")
            return value if len(calls) == 2 and all(row["status"] == SUCCEEDED for row in calls) else None

        completed = runner.step("direction_actual_B_effect", lambda: wait_until(
            finished, "original Turn writes actual B from the revised model input", timeout=70,
        ))
        calls = completed["toolCalls"]
        call_b = next(row for row in calls if row["toolCallId"] != call_a["toolCallId"])
        arguments_b = json.dumps(json.loads(direction_text), separators=(",", ":"), sort_keys=True).encode()
        require(call_b["argumentsHash"] == _sha256(arguments_b)
                and _native_file_bytes(runner, workspace / "stop/revised.md") == revised
                and not _native_file_exists(runner, workspace / "stop/planned.md")
                and not _native_file_exists(runner, workspace / "stop/withdrawn.md"),
                "B did not use the real revised direction, or a superseded file was written")
        requests = [row for row in runner.minimum_provider_fixture.snapshot() if not row["followUpRequest"]]
        first_continuation = next(row for row in requests if row["hasToolResult"])
        input_messages = first_continuation["inputMessages"]
        direction_index = next(index for index, row in enumerate(input_messages)
                               if row.get("role") == "user" and row.get("content") == direction_text)
        tool_index = next(index for index, row in enumerate(input_messages)
                         if row.get("role") == "tool" and _sha256(original) in str(row.get("content") or ""))
        require(tool_index < direction_index and not any(row.get("content") == withdrawn_text for row in input_messages),
                "Actual Provider input lost A's result order or applied a withdrawn direction")
        applied = directions()
        require(applied["response"]["directions"][1]["status"] == "applied"
                and applied["response"]["directions"][0]["status"] == "cancelled"
                and _effect_count(runner, call_a["toolCallId"]) == 1,
                "Continuation duplicated A or misreported applied/withdrawn directions")
        runner.wait_visible_element(
            f'[data-pt-agent-turn-direction="{pending["directionId"]}"][data-pt-agent-turn-direction-state="applied"]',
            "actual applied direction remains readable after queue advance",
        )
        settled_a = next(row for row in calls if row["toolCallId"] == call_a["toolCallId"])
        applied_direction = applied["response"]["directions"][1]
        chronology = {
            "acceptedNs": _timestamp_ns(pending.get("createdAt")),
            "originalReceiptNs": _timestamp_ns(settled_a.get("endedAt")),
            "appliedNs": _timestamp_ns(applied_direction.get("appliedAt")),
            "nextDispatchNs": _timestamp_ns(call_b.get("dispatchCommittedAt")),
        }
        require(chronology["originalReceiptNs"] <= chronology["appliedNs"] <= chronology["nextDispatchNs"]
                and chronology["acceptedNs"] <= chronology["appliedNs"],
                "The original receipt and accepted direction did not precede B's dispatch")
        require((chronology["originalReceiptNs"] <= chronology["acceptedNs"]) if cell == "CR-06"
                else (chronology["acceptedNs"] <= chronology["originalReceiptNs"]),
                "The accepted direction belongs to a different original receipt boundary")
        runner.journey_evidence["directionOriginalChronology"] = chronology
        runner.station_readback["directionAfterContinuation"] = {"turn": completed, "directions": applied}
        runner.station_readback["directionOriginalOrderBeforeReading"] = runner.harness(
            "getWorkspaceOrderReadingDiagnostics",
            {"conversationId": turn["conversationId"], "turnId": turn["turnId"]},
        )
        from tooling.acceptance.gates.agent.workspace_order_journey import _reader
        def observe_original_reader() -> dict[str, Any] | None:
            value = _reader(runner, turn["turnId"])
            runner.dom_evidence["directionOriginalToolOrder"] = value
            return value if value and [
                row["callId"] for row in value["rows"] if row["kind"] == "tool_call"
            ] == [call_a["toolCallId"], call_b["toolCallId"]] else None

        try:
            wait_until(observe_original_reader,
                       "default native reading shows original A before revised B", timeout=20)
        finally:
            runner.station_readback["directionOriginalOrder"] = runner.harness(
                "getWorkspaceOrderReadingDiagnostics",
                {"conversationId": turn["conversationId"], "turnId": turn["turnId"]},
            )
            runner.dom_evidence["directionRuntimeAtReading"] = runner.runtime_snapshot()
        def settled_execution() -> dict[str, Any] | None:
            value = runner.runtime_snapshot()
            runner.dom_evidence["directionExecutionSettlement"] = value
            original_ops = [op for op in value.get("scopedOperations", [])
                            if op.get("turnId") == turn["turnId"]]
            return value if len(original_ops) == 1 and original_ops[0].get("runState") == "completed" \
                and not value.get("isStreaming") and all(
                    op.get("runState") == "completed" for op in value.get("scopedOperations", [])
                ) else None

        wait_until(settled_execution, "original execution and FIFO successor settle in native UI", timeout=25)
        queued_entry = queue_before["queue"]["entries"][0]
        queued_turn = {"conversationId": turn["conversationId"], "turnId": queued_entry["admitted_turn_id"]}
        queued = turn_diagnostics(runner, queued_turn)
        settled = turn_diagnostics(runner, turn)
        final_queue = runner.harness("getFoundationQueueEditEvidence", {"conversationId": turn["conversationId"]})
        history_after = runner.conversation_readback(turn["conversationId"])["messages"]
        provider_requests = runner.minimum_provider_fixture.snapshot()
        runner.station_readback["directionOriginalQueueSettlement"] = {
            "turn": queued, "predecessor": settled, "queue": final_queue,
            "history": history_after, "providerRequests": provider_requests,
        }
        require(not final_queue["queue"]["entries"], "Settled original FIFO input remains pending")
        queue_execution = assert_queued_execution(
            queued_entry, queued, history_before, history_after, provider_requests,
            predecessor_turn_id=turn["turnId"],
            response=runner.minimum_provider_fixture.server.terminal_content,
        )
        require(settled["status"] == 11
                and _timestamp_ns(settled.get("endedAt")) <= _timestamp_ns(queued.get("startedAt"))
                <= _timestamp_ns(queued.get("endedAt")),
                "Original queued execution did not follow its completed FIFO predecessor")
        def completed_queued_reply() -> dict[str, Any] | None:
            value = runner.visible_element_state(
                f'[data-pt-agent-message="assistant"][data-pt-agent-turn-id="{queued_turn["turnId"]}"]',
            )
            runner.dom_evidence["directionOriginalQueuedReply"] = value
            return value if value and runner.minimum_provider_fixture.server.terminal_content in value["text"] else None

        wait_until(completed_queued_reply, "completed original queued reply in the native reader")
        runner.journey_evidence["directionOriginalQueuedExecution"] = queue_execution
        opened = _read_editor(runner, lambda: _open_native_file(runner, workspace / "stop/revised.md"),
                              "direction-revised-file-system-editor", wait_until, file_name="revised.md")
        require(opened == revised, "System editor opened different B bytes")
        runner.journey_evidence["turnDirectionBoundary"] = {
            "cell": cell, "turnId": turn["turnId"], "A": call_a["toolCallId"], "B": call_b["toolCallId"],
            "providerRequests": requests, "firstResultIndex": tool_index, "directionIndex": direction_index,
            "originalSha256": _sha256(original), "revisedSha256": _sha256(revised),
            "queueIdentityBefore": queue_before, "queueIdentityAfterReopen": queue_after,
        }
        runner.screenshots["direction-applied-real-B"] = runner.driver.get_screenshot_as_png()
        runner.assertions.append({"id": f"U14-U15-{cell}-original-input-and-real-B", "status": "pass"})
        if kind == "late":
            draft = runner.driver.execute_script(
                "return document.querySelector('[data-pt-agent-composer-input]').value",
            )
            require(draft == late_text and not _native_file_exists(runner, workspace / "stop/late.md"),
                    "Rejected late direction lost its draft or produced an unintended effect")
            runner.assertions.append({"id": "U14-late-boundary-retains-editable-draft", "status": "pass"})
        succeeded = True
    finally:
        if next_request_gate is not None:
            next_request_gate.set()
            runner.minimum_provider_fixture.server.response_gate = None
        runner.journey_evidence["directionProviderAtExit"] = runner.minimum_provider_fixture.snapshot()
        if turn is not None:
            try:
                runner.station_readback["directionTurnAtExit"] = turn_diagnostics(runner, turn)
                runner.dom_evidence["directionRuntimeAtExit"] = runner.runtime_snapshot()
            except Exception as error:
                runner.journey_evidence["directionExitDiagnosticError"] = str(error)
            if not succeeded:
                # Stop only this fixture's queue before its root, so failure
                # cleanup cannot promote the successor into another request.
                queue = runner.invoke_readback_command(
                    "agent_turn_queue_list", {"conversation_id": turn["conversationId"]},
                )
                cancelled = []
                for entry in queue["entries"]:
                    require(entry["agent_id"] == agent_id
                            and entry["conversation_id"] == turn["conversationId"],
                            "Failure cleanup encountered another fixture owner")
                    result = runner.invoke_readback_command("agent_turn_queue_cancel", {
                        "conversation_id": turn["conversationId"],
                        "queue_entry_id": entry["queue_entry_id"],
                        "expected_conversation_version": queue["conversation_version"],
                        "idempotency_key": f"direction-cleanup-{uuid.uuid4()}",
                    })
                    cancelled.append(result)
                    queue["conversation_version"] = result["conversation_version"]
                current = turn_diagnostics(runner, turn)
                if current["status"] not in (11, 12, 13, 14):
                    runner.invoke_readback_command("agent_cancel_turn", {"turn_id": turn["turnId"]})
                    current = wait_until(
                        lambda: value if (value := turn_diagnostics(runner, turn))["status"] in (11, 12, 13, 14)
                        else None,
                        "failed fixture root reaches durable terminal cleanup", timeout=25,
                    )
                runner.station_readback["directionFailureSettlement"] = {
                    "cancelledQueue": cancelled, "root": current,
                }
        if scenario is not None:
            runner.journey_evidence["directionScenarioCleanup"] = runner.harness(
                "controlGovernedToolReceiptScenario",
                {"action": "cleanup", "scenarioHandle": scenario["prepared"]["scenarioHandle"]},
            )
