"""U11: stop after one admitted workspace write and keep its exact output."""

from __future__ import annotations

import json
import secrets
import time
from pathlib import Path
from threading import Event
from typing import TYPE_CHECKING, Any

from tooling.acceptance.gates.agent.chat_dashboard_session import ChatDashboardSession
from tooling.acceptance.gates.agent.governed_tool_development import (
    FIXTURE_LOOP_MARKER, OpenAIProviderFixture, RemoteProviderBridge,
)
from tooling.acceptance.gates.agent.workspace_artifact_journey import (
    ARTIFACT_VIEW, WRITE_TOOL, _artifact_rows, _click_artifact_action,
    _ensure_artifact_station_copy, _read_editor, _save_download, _sha256, prepare_artifact_workspace,
    _native_file_bytes, _native_file_exists, _native_download_target, _stage_workspace,
)
from tooling.acceptance.gates.agent.workspace_read_journey import (
    COMPOSER, DESKTOP_OWNER, SEND, SUCCEEDED,
)

if TYPE_CHECKING:
    from tooling.acceptance.gates.agent.native_agent_runner import AgentNativeJourney


def managed_write_model(runner: AgentNativeJourney, marker: str, initial: bytes) -> dict[str, str]:
    from tooling.acceptance.gates.agent.native_agent_runner import model_capability_config

    provider_id, model_id = f"u11-workspace-{marker}", "u11-write"
    fixture = OpenAIProviderFixture(
        tool_name=WRITE_TOOL, expected_tool_result="after_hash",
        tool_arguments={"path": "stop/summary.md", "content": initial.decode("utf-8")},
    )
    fixture.server.continuation_tool_arguments = {
        "path": "not-created.md", "content": "This output must never be created.\n",
    }
    fixture.server.response_gate_phase = "continuation"
    fixture.server.response_gate_timeout_seconds = 90
    runner.minimum_provider_fixture = fixture
    fixture.start()
    bridge = RemoteProviderBridge(
        runner.profile_env["PT_STATION_DEPLOY_ENV"], artifact_prefix="u11-workspace-write",
    )
    runner.minimum_provider_bridge = bridge
    endpoint = bridge.start(fixture.port, runner.runtime_manifest["runId"])
    runner.dashboard = ChatDashboardSession(runner)
    runner.dashboard.start()
    runner.dashboard.create_fixture(provider_id, "U11 部分成果", endpoint, fixture.api_key, {
        "model_id": model_id, "display_name": "U11 部分成果",
        "context_window": 8192, "enabled": True,
        "capabilities": model_capability_config({"streaming": True, "native-tools": True}),
    })
    runner.harness("reconcileChatSuiteModelProjection")
    return {"providerId": provider_id, "modelId": model_id}


def turn_diagnostics(runner: AgentNativeJourney, turn: dict[str, Any]) -> dict[str, Any]:
    result = runner.harness("getFoundationTurnEvidence", {
        "conversationId": turn["conversationId"], "turnId": turn["turnId"],
    })
    return result["diagnostics"]["replay"]


def launch(runner: AgentNativeJourney, prompt: str, wait_until: Any, *, budget: bool = False) -> dict[str, Any]:
    previous = (runner.runtime_snapshot().get("operation") or {}).get("turnId")
    runner.journey_evidence["requestStarted"] = True
    if budget:
        # Budget scope is admitted through the existing Store send lifecycle.
        runner.harness("sendMessage", {"content": prompt, "requestedBudget": {"max_tool_calls": 1}})
    else:
        runner.set_input_value(COMPOSER, prompt, "two real workspace writes")
        runner.click_visible(SEND, "start owned workspace task")

    def admitted() -> dict[str, Any] | None:
        operation = runner.runtime_snapshot().get("operation") or {}
        return operation if operation.get("turnId") not in {None, "", previous} else None

    return wait_until(admitted, "Station's admitted root")


def completed_write(
    runner: AgentNativeJourney, turn: dict[str, Any], file: Path, expected: bytes,
    device: dict[str, Any], require: Any,
) -> dict[str, Any] | None:
    replay = turn_diagnostics(runner, turn)
    calls = replay.get("toolCalls") or []
    require(len(calls) <= 1, "A second workspace ToolCall reached Station")
    if not calls or calls[0].get("status") != SUCCEEDED:
        if replay.get("status") in (11, 12, 13, 14):
            runner.station_readback["earlyTerminal"] = replay
            runner.journey_evidence["providerRequestsOnFailure"] = (
                runner.minimum_provider_fixture.snapshot()
            )
            runner.dom_evidence["runtimeOnFailure"] = runner.runtime_snapshot()
            require(False, f"Turn ended before a successful physical write: {replay.get('terminalReason')}")
        return None
    call = calls[0]
    require(
        call["toolName"] == WRITE_TOOL and call["executionOwner"] == DESKTOP_OWNER
        and call["targetDeviceId"] == device["device_id"]
        and call.get("sideEffectReceiptId") and call.get("dispatchCommittedAt")
        and _native_file_bytes(runner, file) == expected
        and json.loads(call["result"])["output"]["after_hash"] == _sha256(expected),
        "The single settled write did not produce these bytes on this device",
    )
    return call


def open_partial_artifact(
    runner: AgentNativeJourney, turn: dict[str, Any], call: dict[str, Any], body: bytes,
    wait_until: Any, require: Any, *, phase: str, download: bool = False,
) -> dict[str, Any]:
    rows = wait_until(lambda: _artifact_rows(runner, turn), "actual partial file persisted as TurnArtifact")
    require(len(rows) == 1, "Present only the real partial output")
    artifact = rows[0]
    artifact_id = artifact["artifactId"]
    require(
        artifact["toolCallId"] == call["toolCallId"]
        and artifact["turnId"] == turn["turnId"] and artifact["name"] == "summary.md"
        and artifact["sha256"] == _sha256(body),
        "Artifact does not point to the receipt's exact partial output",
    )
    button = f'[data-pt-agent-turn-artifact-open="{artifact_id}"]'
    wait_until(
        lambda: runner.driver.execute_script(
            """const e = document.querySelector(arguments[0]);
            if (e) e.scrollIntoView({block:'center'});
            return Boolean(e?.getClientRects().length);""", button,
        ),
        "partial output visible on the stopped Turn",
    )
    runner.click_visible(button, "open partial output from the actual Turn")
    runner.wait_visible_element(ARTIFACT_VIEW, "partial output details")
    opened = _read_editor(
        runner, lambda: _click_artifact_action(runner, "open"), f"{phase}-native-open", wait_until,
    )
    require(opened == body, "The system editor opened different bytes")
    result = {"artifact": artifact, "nativeOpenSha256": _sha256(opened)}
    if download:
        result["stationCopy"] = _ensure_artifact_station_copy(
            runner, turn, artifact, wait_until, require,
        )
        target = _native_download_target(runner, "summary.md")
        saved = _save_download(runner, target, f"{phase}-native-save", wait_until)
        require(saved == body, "Native Save changed the partial output bytes")
        runner.workspace_downloads["stopped-summary.md"] = saved
        result["nativeDownloadSha256"] = _sha256(saved)
    return result


def run_workspace_stop(runner: AgentNativeJourney, wait_until: Any, require: Any) -> None:
    marker = secrets.token_hex(6)
    initial = f"# 部分完成\n批次 {marker}\n第一份文件可以独立拿走。\n".encode()
    workspace = runner.run_root / "u11-workspace"
    workspace.mkdir()
    (workspace / "stop").mkdir()
    (workspace / "budget").mkdir()
    workspace = _stage_workspace(runner, workspace)
    model = {}

    def setup_model() -> dict[str, str]:
        model.update(managed_write_model(runner, marker, initial))
        return model

    # The managed fixture declares no reasoning capabilities. Station only
    # admits an explicit disabled mode for models that support its control.
    device = prepare_artifact_workspace(
        runner, workspace, wait_until, require, setup_model=setup_model, thinking_mode="auto",
    )
    fixture = runner.minimum_provider_fixture
    gate = Event()
    fixture.server.response_gate = gate
    first_path, second_path = workspace / "stop/summary.md", workspace / "not-created.md"
    task = f"Write summary.md and then not-created.md using {WRITE_TOOL}. {FIXTURE_LOOP_MARKER}"
    try:
        turn = launch(runner, task, wait_until)
        settled = wait_until(
            lambda: completed_write(runner, turn, first_path, initial, device, require),
            "first physical write and authoritative success receipt",
        )
        upstream = wait_until(
            lambda: next((
                row for row in fixture.snapshot()
                if row["hasToolResult"] and row["authorizationPresent"] and not row["followUpRequest"]
            ), None),
            "Station thinks about a second write while the provider waits",
        )
        require(not fixture.server.response_sent.is_set() and not _native_file_exists(runner, second_path),
                "Second write must not be offered to Station before Stop")
        runner.screenshots["cancel-before-second-write"] = runner.driver.get_screenshot_as_png()
        clicked_at = time.time()
        runner.click_visible("[data-pt-agent-stop]", "stop before the second workspace write")
        terminal = wait_until(
            lambda: item if (item := turn_diagnostics(runner, turn)).get("status") == 13 else None,
            "Station acknowledges cancellation of the admitted root",
        )
        runner.station_readback["stop"] = {
            "turnId": turn["turnId"], "clickTimeUnix": clicked_at, "receipt": settled,
            "upstreamBeforeStop": upstream, "terminal": terminal,
        }
    except Exception:
        runner.journey_evidence["providerRequestsOnFailure"] = fixture.snapshot()
        if "turn" in locals():
            runner.station_readback["turnAtStopFailure"] = turn_diagnostics(runner, turn)
        raise
    finally:
        gate.set()
        fixture.server.response_gate = None
    runner.wait_visible_element(
        '[data-pt-agent-terminal-status="cancelled"],[data-pt-agent-error-type="EXECUTION_CANCELLED"]',
        "visible honest stopped state",
    )
    runner.screenshots["stopped-turn"] = runner.driver.get_screenshot_as_png()
    opened = open_partial_artifact(runner, turn, settled, initial, wait_until, require,
                                   phase="stopped", download=True)
    after = turn_diagnostics(runner, turn)
    require(after["toolCalls"] == terminal["toolCalls"] and not _native_file_exists(runner, second_path)
            and _native_file_bytes(runner, first_path) == initial,
            "Stop allowed another dispatch or changed the completed file")
    runner.station_readback["stop"]["partialOutput"] = opened
    runner.assertions.append({"id": "U11-stop", "status": "pass"})

    # Reuse the same qualified native device and permission. New Topic and
    # new contained bytes distinguish this attempt from the cancelled turn.
    budget_path = workspace / "budget/summary.md"
    updated = f"# Reached the tool budget\nBatch {marker}\n".encode()
    with fixture.server.request_lock:
        fixture.server.tool_arguments = {"path": "budget/summary.md", "content": updated.decode()}
        fixture.server.response_sent.clear()
    runner.click_visible("[data-pt-agent-session-start]", "new budget-limited Topic")
    runner.click_visible("[data-pt-agent-model-picker]", "select the owned budget test model")
    runner.click_visible(
        f'[data-pt-agent-model-provider="{model["providerId"]}"][data-pt-agent-model-id="{model["modelId"]}"]',
        "select Station's scoped fixture model",
    )
    budget_turn = launch(runner, task + " One-call budget.", wait_until, budget=True)
    limited = wait_until(
        lambda: item if (item := turn_diagnostics(runner, budget_turn)).get("terminalReason")
        == "max_tool_calls_exhausted" else None,
        "typed Station budget cutoff after first tool",
    )
    saved = completed_write(runner, budget_turn, budget_path, updated, device, require)
    require(saved and not _native_file_exists(runner, second_path),
            "Budget rollback lost the saved output or dispatched another tool")
    require(limited.get("status") == 12, "A budget-limited task was falsely represented as complete")
    runner.station_readback["budget"] = {
        "turnId": budget_turn["turnId"], "receipt": saved, "terminal": limited,
    }
    runner.screenshots["tool-budget-exhausted"] = runner.driver.get_screenshot_as_png()
    budget_artifact = open_partial_artifact(
        runner, budget_turn, saved, updated, wait_until, require, phase="budget",
    )
    runner.station_readback["budget"]["partialOutput"] = budget_artifact
    runner.assertions.append({"id": "U11-budget", "status": "pass"})
