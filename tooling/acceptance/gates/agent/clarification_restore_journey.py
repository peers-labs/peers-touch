"""U10: reopen a real waiting question and verify the same Station decision."""

from __future__ import annotations

import os
import re
import secrets
from datetime import datetime, timezone
from typing import Any

from tooling.acceptance.gates.agent.chat_conversation_scenarios import clarification
from tooling.acceptance.gates.agent.chat_dashboard_session import ChatDashboardSession
from tooling.acceptance.gates.agent.chat_profile_scenarios import create_profile, prepare_prompt_fixture
from tooling.acceptance.gates.agent.native_agent_runner import AgentNativeJourney, require, wait_until


def capture_call(runner: AgentNativeJourney, conversation_id: str, turn_id: str, tool_id: str) -> dict[str, Any]:
    evidence = runner.harness("getFoundationTurnEvidence", {
        "conversationId": conversation_id, "turnId": turn_id,
    })
    calls = [call for call in evidence["diagnostics"]["replay"]["toolCalls"]
             if call["toolCallId"] == tool_id and call["toolName"] == "ask_user"]
    require(len(calls) == 1 and bool(calls[0].get("approvalId")),
            "Station does not expose exactly one authoritative clarification request")
    return calls[0]


def decision_input(waiting: dict[str, Any], decision_id: str, answer: str) -> dict[str, Any]:
    return {
        "approval_id": waiting["approvalId"], "tool_call_id": waiting["toolCallId"],
        "decision_id": decision_id, "expected_revision": int(waiting.get("decisionRevision") or 0),
        "idempotency_key": decision_id, "approved": True, "answer": answer,
    }


def replay_decision(runner: AgentNativeJourney, request: dict[str, Any]) -> dict[str, Any]:
    return runner.invoke_readback_command("agent_submit_tool_decision", request)


def question_presentation(runner: AgentNativeJourney, tool_id: str) -> dict[str, Any]:
    card = f'[data-pt-agent-tool-call="{tool_id}"]'
    title = runner.wait_visible_element(f"{card} .ptc-agent-tool-call-name", "readable question title")
    require(title["text"] == "Answer a question", "Question title exposed an internal tool name")
    toggle = f"{card} [data-pt-agent-tool-governance-toggle]"
    closed = runner.wait_visible_element(toggle, "question technical details", attributes=("aria-expanded",))
    require(closed["attributes"]["aria-expanded"] == "false"
            and runner.visible_element_state(f"{card} [data-pt-agent-tool-governance]") is None,
            "Question technical metadata competes with the answer by default")
    runner.click_visible(toggle, "inspect original question technical details")
    details = runner.wait_visible_element(
        f"{card} [data-pt-agent-tool-governance]", "original governed invocation metadata",
    )
    require("Station" in details["text"] and "Manual approval" in details["text"],
            "Question disclosure removed the original authority or policy")
    runner.screenshots["question-technical-details"] = runner.driver.get_screenshot_as_png()
    runner.click_visible(toggle, "return to the question and answer")
    return {"title": title["text"], "defaultExpanded": False, "details": details["text"]}


def tool_effect(call: dict[str, Any]) -> dict[str, Any]:
    # Retries are counted by Station, even when they cannot alter the decision.
    return {key: value for key, value in call.items() if key != "duplicateDeliveryCount"}


def choose_fixture_model(runner: AgentNativeJourney, fixture: dict[str, str]) -> None:
    picker = "[data-pt-agent-model-picker]"
    runner.click_visible(picker, "open the actual composer model picker")
    runner.click_visible(
        f'[data-pt-agent-model-provider="{fixture["providerId"]}"]'
        f'[data-pt-agent-model-id="{fixture["modelId"]}"]', "select the exact Station model",
    )
    selected = runner.wait_visible_element(
        f'{picker}[data-pt-agent-selected-provider="{fixture["providerId"]}"]'
        f'[data-pt-agent-selected-model="{fixture["modelId"]}"]',
        "selected model on the composer",
    )
    require(fixture["displayName"] in selected["text"],
            "The selected composer model lost its visible display name")


def remove_owned_failed_fixture(runner: AgentNativeJourney) -> None:
    # Retained identities must come from the failed run's source-bound report.
    agent_id = os.environ.get("PT_U10_RETAINED_AGENT", "")
    failed_run = os.environ.get("PT_U10_RETAINED_RUN", "")
    if not agent_id:
        return
    require(bool(re.fullmatch(r"agent_[0-9a-f]{24}", agent_id))
            and bool(re.fullmatch(r"[0-9a-f]{16}", failed_run)),
            "Retained clarification fixture ID and run must be precise")
    if runner.station_agent_absent(agent_id):
        return
    require(runner.station_agent(agent_id)["title"] == f"Profile {failed_run}",
            "The retained Agent is not the failed U10 test fixture")
    turn_id = os.environ.get("PT_U10_RETAINED_TURN", "")
    conversation_id = os.environ.get("PT_U10_RETAINED_CONVERSATION", "")
    cancellation = None
    if turn_id or conversation_id:
        require(bool(re.fullmatch(r"turn_[0-9a-f]{24}", turn_id))
                and bool(re.fullmatch(
                    r"[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}", conversation_id,
                )), "The retained turn and Conversation identities must be precise")
        evidence = runner.harness("getFoundationTurnEvidence", {
            "conversationId": conversation_id, "turnId": turn_id,
        })
        diagnostics = evidence.get("diagnostics")
        replay = diagnostics.get("replay") if isinstance(diagnostics, dict) else None
        require(isinstance(replay, dict) and replay.get("agentId") == agent_id
                and replay.get("conversationId") == conversation_id
                and replay.get("turnId") == turn_id,
                "The retained turn does not belong to the failed U10 fixture")
        cancellation = runner.invoke_readback_command("agent_cancel_turn", {"turn_id": turn_id})
    preview = runner.invoke_readback_command("agents_delete_preview", {"id": agent_id})
    runner.invoke_readback_command("agents_delete", {
        "id": agent_id, "expected_scope_hash": preview.get("scopeHash") or preview.get("scope_hash"),
    })
    absent = wait_until(lambda: runner.station_agent_absent(agent_id), "failed run's Agent fixture cleared")
    runner.station_readback["retainedClarificationCleanup"] = {
        "agentId": agent_id, "turnId": turn_id, "conversationId": conversation_id,
        "cancellation": cancellation, "agentAbsent": absent,
    }


def expired_question(runner: AgentNativeJourney, agent_id: str, fixture: dict[str, str]) -> None:
    provider = runner.minimum_provider_fixture
    start = len(provider.snapshot())
    unique_answer = f"too late {secrets.token_hex(5)}"
    with provider.server.request_lock:
        provider.server.expected_tool_result = unique_answer
        provider.server.terminal_content = "Agent processed an upstream continuation"
    runner.select_agent_chat(agent_id)
    runner.click_visible("[data-pt-agent-session-start]", "create a new Topic for natural approval expiration")
    choose_fixture_model(runner, fixture)
    runner.set_input_value("[data-pt-agent-composer-input]", "Ask me another destination.", "expiration request")
    runner.click_visible("[data-pt-agent-composer-send]", "submit natural expiration request")
    question = runner.wait_visible_element("[data-pt-agent-clarification]", "new waiting question",
                                           attributes=("data-pt-agent-clarification",))
    runtime = runner.runtime_snapshot()
    conversation_id = runtime["currentSessionKey"]
    turn_id = runtime["operation"]["turnId"]
    tool_id = question["attributes"]["data-pt-agent-clarification"]
    waiting = capture_call(runner, conversation_id, turn_id, tool_id)
    runner.dom_evidence["questionPresentation"] = question_presentation(runner, tool_id)
    deadline = runner.harness("getChatSuiteClarificationDeadline", {"toolCallId": tool_id, "turnId": turn_id})
    require(deadline["approvalId"] == waiting["approvalId"], "Deadline belongs to another request")
    expiry = datetime.fromisoformat(deadline["expiresAt"].replace("Z", "+00:00"))
    wait_until(lambda: datetime.now(timezone.utc) >= expiry, "actual Station request deadline",
               timeout=135, interval=0.5)
    request = decision_input(waiting, f"u10-expired-{secrets.token_hex(6)}", unique_answer)
    reply = replay_decision(runner, request)
    require(reply.get("accepted") is False
            and reply.get("error_code") == "TOOL_APPROVAL_DECISION_ERROR_CODE_EXPIRED",
            "Station did not reject the answer to the expired clarification")
    prior = capture_call(runner, conversation_id, turn_id, tool_id)
    repeated = replay_decision(runner, request)
    after = capture_call(runner, conversation_id, turn_id, tool_id)
    require(reply == repeated and tool_effect(prior) == tool_effect(after)
            and int(after.get("dispatchSequence") or 0) == 0
            and int(after.get("executionAttemptCount") or 0) == 0
            and not after.get("decisionId") and not after.get("resultId")
            and not any(row["hasExpectedToolResult"] for row in provider.snapshot()[start:]),
            "Expired or duplicate answer dispatched a tool or was supplied to the Provider")
    history = runner.conversation_readback(conversation_id)
    require(all(unique_answer not in row["content"] for row in history["messages"]),
            "Expired answer entered normal conversation history")
    runner.station_readback["naturalExpiration"] = {
        "waiting": waiting, "deadline": deadline, "decision": reply, "after": after,
    }
    card = f'[data-pt-agent-tool-call="{tool_id}"]'
    failure = runner.wait_visible_element(
        f'{card} [data-pt-agent-tool-error="agent.errors.toolApprovalExpired"]',
        "original expired question reason",
    )
    recovery = runner.wait_visible_element(
        f'{card} [data-pt-agent-tool-recovery="request-again"]', "expired question recovery",
    )
    error_text = runner.wait_visible_element(
        "[data-pt-agent-message-error-text]", "readable terminal message error",
    )
    require("expired" in failure["text"].lower() and "Request again" in recovery["text"]
            and error_text["text"] != "tool_batch_blocked"
            and not error_text["text"].startswith("agent.errors."),
            "Expired request lacks a readable reason or original recovery action")
    runner.dom_evidence["expiredQuestionPresentation"] = {
        "toolReason": failure["text"], "recovery": recovery["text"], "messageError": error_text["text"],
    }
    runner.screenshots["expired-question"] = runner.driver.get_screenshot_as_png()


def run_clarification_restore(runner: AgentNativeJourney) -> None:
    runner.step("sign_in", runner.login)
    runner.step("open_agent", runner.navigate_and_configure)
    runner.step("clean_previous_owned_fixture", lambda: remove_owned_failed_fixture(runner))
    runner.step("select_english_locale", lambda: runner.harness("setFoundationLocale", {"locale": "en"}))
    runner.dashboard = ChatDashboardSession(runner)
    runner.step("open_fixture_dashboard", runner.dashboard.start)
    fixture = runner.step("prepare_direct_model", lambda: prepare_prompt_fixture(runner))
    provider = runner.minimum_provider_fixture
    with provider.server.request_lock:
        provider.server.terminal_only = False
        provider.server.tool_name = "ask_user"
        provider.server.selected_tool_name = ""
        provider.server.tool_arguments = {
            "prompt": "Choose the acceptance destination.",
            "choices": ["First choice", "Second choice"],
        }
        provider.server.expected_tool_result = "Own destination"
        provider.server.terminal_content = f"Clarification accepted {runner.runtime_manifest['runId']}"
    runner.harness("reconcileChatSuiteModelProjection")
    agent_id = runner.step("create_owned_agent", lambda: create_profile(runner))["agentId"]
    binding = runner.step("bind_only_existing_clarification_capability", lambda: runner.harness(
        "prepareChatSuiteToolApproval", {"agentId": agent_id, "toolName": "ask_user"},
    ))
    require(binding["toolName"] == "ask_user" and binding["binding"]["agentId"] == agent_id
            and binding["binding"]["approvalPolicy"] == 1 and binding["binding"]["enabled"],
            "Fixture must bind only the owned Agent to the registered manual clarification")
    runner.station_readback["clarificationBinding"] = binding["binding"]
    try:
        result = runner.step("restore_pending_question_and_submit", lambda: clarification(
            runner, agent_id, fixture, choose_model=choose_fixture_model, send_by_button=True,
            restart=runner.refresh_first_turn_native,
            decision_observer=lambda conversation_id, turn_id, tool_id: (
                capture_call(runner, conversation_id, turn_id, tool_id)
            ),
        ))
    except Exception:
        runner.journey_evidence["providerRequestsOnFailure"] = provider.snapshot()
        runtime = runner.runtime_snapshot()
        runner.dom_evidence["runtimeOnFailure"] = runtime
        raise
    runner.station_readback["restoredClarification"] = result
    before, after = result["decisionBefore"], result["decisionAfter"]
    require(int(after["decisionRevision"]) == int(before.get("decisionRevision") or 0) + 1
            and after["approvalId"] == before["approvalId"]
            and after["toolCallId"] == before["toolCallId"]
            and after.get("decisionId"),
            "The existing Station decision was not committed exactly once")
    request = decision_input(before, after["decisionId"], "Own destination")
    first, second = replay_decision(runner, request), replay_decision(runner, request)
    conflict = replay_decision(runner, {**request, "answer": "Do not apply this conflicting replay"})
    after_replay = capture_call(runner, result["conversationId"], result["turnId"], before["toolCallId"])
    continuations = [row for row in provider.snapshot()
                     if row["stream"] and not row["followUpRequest"] and row["hasExpectedToolResult"]]
    require(first == second and first.get("accepted") is True
            and conflict.get("accepted") is False and tool_effect(after_replay) == tool_effect(after)
            and len(continuations) == 1 and continuations[0]["authorizationPresent"],
            "The same decision did not replay once, or a conflicting answer caused a second continuation")
    runner.station_readback["duplicateDecision"] = {
        "originalReplay": first, "conflictingReplay": conflict, "toolUnchanged": True,
        "authorizedContinuedRequests": len(continuations),
    }
    runner.step("submit_to_naturally_expired_request", lambda: expired_question(runner, agent_id, fixture))
    runner.assertions.append({
        "id": "U10-answer", "status": "pass",
        "detail": "Reload preserves the same request and revision. One native answer reaches Station and "
                  "the Provider once; duplicate, conflicting and naturally expired submissions cause no second effect.",
    })
