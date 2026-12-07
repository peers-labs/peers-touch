"""Real inline clarification with Provider continuation and Station readback."""

from __future__ import annotations

import hashlib
import json
import threading
import time
from pathlib import Path
from typing import Any

from selenium.webdriver.common.by import By

from tooling.acceptance.drivers.native import NativeKey, NativeModifier
from tooling.acceptance.gates.agent.chat_model_scenarios import select_model
from tooling.acceptance.gates.agent.native_agent_runner import (
    AgentNativeJourney, REPO_ROOT, require, wait_until,
)
from tooling.acceptance.gates.agent.workspace_artifact_journey import (
    ARTIFACT_VIEW, WRITE_TOOL, _artifact_rows, _native_file_bytes,
    _read_artifact_original, _reveal_artifact_element, _stage_workspace,
    select_artifact_workspace,
)
from tooling.acceptance.gates.agent.workspace_read_journey import DESKTOP_OWNER, SUCCEEDED


def assert_tool_recovery(
    before: dict[str, Any], evidence: dict[str, Any],
    readback: dict[str, Any], model: dict[str, str], prompt: str, draft: str,
) -> dict[str, Any]:
    """Require original denied identity, one recovery attempt and zero execution."""
    original = before["diagnostics"]["replay"]
    replay = evidence["diagnostics"]["replay"]
    require(replay["turnId"] == original["turnId"]
            and replay["conversationId"] == original["conversationId"],
            "Tool recovery changed the original Turn or Topic")
    original_tools = original.get("toolCalls") or []
    require(len(original_tools) == 1 and original_tools[0]["status"] == 2,
            "The original skills call was not waiting for approval")
    tool_id = original_tools[0]["toolCallId"]
    tools = replay.get("toolCalls") or []
    require(len(tools) == 1 and tools[0]["toolCallId"] == tool_id
            and tools[0]["status"] == 4 and bool(tools[0].get("decisionId")),
            "The original denied tool identity was lost or proposed again")
    tool = tools[0]
    execution_facts = [key for key in (
        "resultId", "executionClaimId", "sideEffectReceiptId",
        "stationEffectStartedAt",
        "stationReceiptStatus", "terminalReceiptPayloadHash",
    ) if tool.get(key)]
    # Protobuf uint64 diagnostics use decimal strings, including the zero default.
    execution_facts.extend(key for key in ("dispatchSequence", "executionAttemptCount")
                           if tool.get(key) not in (None, 0, "0"))
    require(not execution_facts,
            "Denied tool has execution or successful receipt facts: " + ", ".join(execution_facts))
    attempts = replay.get("attempts") or []
    source_attempts = original.get("attempts") or []
    require(len(source_attempts) == 1 and len(attempts) == 2
            and attempts[0]["attemptId"] == source_attempts[0]["attemptId"],
            "Explicit recovery did not create exactly one successor attempt")
    recovery = (attempts[1].get("runtimeSnapshot") or {}).get("toolApprovalRecovery") or {}
    require(recovery.get("sourceAttemptId") == attempts[0]["attemptId"]
            and recovery.get("toolBatchId") == tool["toolBatchId"]
            and recovery.get("decisionId") == tool["decisionId"]
            and len(recovery.get("deniedTools") or []) == 1
            and recovery["deniedTools"][0]["toolCallId"] == tool_id,
            "Recovery snapshot is not bound to the original denied decision")
    for attempt in attempts:
        snapshot = attempt.get("runtimeSnapshot") or {}
        require(attempt["turnId"] == replay["turnId"]
                and snapshot.get("providerId") == model["providerId"]
                and snapshot.get("modelId") == model["modelId"],
                "Tool recovery changed the pinned Provider/model")
    messages = readback.get("messages") or []
    feedback_ids = recovery.get("feedbackMessageIds") or []
    feedback_content = (
        f"[{tool['toolName']}] Tool execution denied by the user. "
        "Continue answering without this tool; do not invoke it again in this attempt."
    )
    # Tool feedback is a context sibling, not necessarily in the selected
    # display branch. Turn diagnostics read the original persisted message fact.
    feedback = [row for row in (replay.get("messages") or [])
                if row.get("messageId") in feedback_ids]
    require(len(feedback_ids) == 1 and len(feedback) == 1
            and feedback[0].get("role") == 4
            and feedback[0].get("contentHash")
            == hashlib.sha256(feedback_content.encode()).hexdigest(),
            "The original denial feedback is not durable")
    require(sum(row["role"] == "user" and row["content"] == prompt for row in messages) == 1
            and all(row["content"] != draft for row in messages),
            "Recovery added hidden user input or consumed the unsent draft")
    entry = evidence["trace"]["entry"]
    require(entry["turn"]["turn_id"] == replay["turnId"]
            and bool(entry["turn"].get("final_response")),
            "Original Turn has no persisted continuation response")
    require(any(row["role"] == "assistant" and row.get("turnId") == replay["turnId"]
                and row["content"] == entry["turn"]["final_response"] for row in messages),
            "Continuation response is absent from the original Topic history")
    return {"toolCallId": tool_id, "feedbackFact": feedback[0],
            "feedbackContent": feedback_content, "recovery": recovery}


def assert_recovery_provider_input(
    requests: list[dict[str, Any]], recovery: dict[str, Any],
    tool_name: str, prompt: str, draft: str,
) -> None:
    prompt_hash = hashlib.sha256(prompt.encode()).hexdigest()
    # Review requests can reuse tool history but append their own user prompt.
    # Count only requests continuing the original user input.
    continuations = [
        row for row in requests
        if row["hasToolResult"] and not row["followUpRequest"]
        and row.get("lastUserContentSha256") == prompt_hash
    ]
    require(len(continuations) == 1 and tool_name not in continuations[0]["toolNames"],
            "Recovery repeated dispatch or retained the denied tool definition")
    inputs = continuations[0].get("inputMessages") or []
    require(any(row.get("role") == "tool"
                and row.get("tool_call_id") == recovery["toolCallId"]
                and row.get("content") == recovery["feedbackContent"] for row in inputs),
            "Provider did not consume the original call's denial feedback")
    require(all(row.get("content") != draft for row in inputs),
            "Provider consumed the unsent approval draft")


def tool_approval(
    runner: AgentNativeJourney, agent_id: str, fixture: dict[str, str],
    *, live_model: dict[str, str] | None = None,
) -> dict[str, Any]:
    """Exercise the original approval cases and an opt-in real vendor rejection."""
    setup = runner.harness("prepareChatSuiteToolApproval", {"agentId": agent_id})
    server = runner.minimum_provider_fixture.server
    marker = runner.runtime_manifest["runId"]
    with server.request_lock:
        server.terminal_only = False
        server.tool_name = setup["toolName"]
        server.selected_tool_name = ""
        server.tool_arguments = {}
        server.expected_tool_result = ""
        terminal_content = f"Approval continuation {marker}"
        server.terminal_content = lambda _payload: terminal_content
        server.follow_up_suggestions = []
    runner.select_agent_chat(agent_id)
    cases = {}
    for decision in (("cancel", "approve", "live-cancel") if live_model else ("cancel", "approve")):
        live = decision == "live-cancel"
        model = live_model if live else fixture
        require(model is not None, "Live approval model is absent")
        runner.click_visible("[data-pt-agent-session-start]", f"new {decision} Topic")
        select_model(runner, model)
        request_start = len(runner.minimum_provider_fixture.snapshot())
        prompt = (
            f"First call skills_list once to list your available skills. "
            f"If its approval is denied, do not call any other tool; "
            f"answer with 'Tool rejection continued {marker}'."
            if live else f"List skills for approval acceptance {decision} {marker}."
        )
        runner.driver.find_element(
            By.CSS_SELECTOR, "[data-pt-agent-composer-input]",
        ).send_keys(prompt)
        runner.press_native_key(
            NativeKey.ENTER,
            selector="[data-pt-agent-composer-input]",
        )
        cancel = runner.wait_visible_element(
            '[data-pt-agent-tool-recovery="continue-without-tool"]', "inline cancellation",
        )
        wait_until(lambda: runner.driver.execute_script(
            "return document.activeElement === document.querySelector("
            "'[data-pt-agent-tool-recovery=\"continue-without-tool\"]');"
        ), "safe cancellation focus")
        require(cancel, "approval lacks cancellation action")
        snapshot = runner.runtime_snapshot()
        conversation_id = snapshot["currentSessionKey"]
        turn_id = snapshot["operation"]["turnId"]
        before = runner.harness("getFoundationTurnEvidence", {
            "conversationId": conversation_id, "turnId": turn_id,
        })
        draft = f"Draft {decision}"
        runner.set_input_value("[data-pt-agent-composer-input]", draft, "approval draft")
        runner.screenshots[f"approval-{decision}-waiting"] = runner.driver.get_screenshot_as_png()
        selector = (
            '[data-pt-agent-tool-recovery="continue-without-tool"]'
            if decision != "approve" else '[data-pt-agent-tool-decision="approve"]'
        )
        runner.click_visible(selector, f"{decision} tool execution")
        receipt = runner.wait_visible_element(
            "[data-pt-agent-tool-receipt]", f"{decision} system receipt",
        )
        require(receipt["text"], "system receipt has no readable outcome")
        if not live:
            wait_until(lambda: runner.driver.execute_script(
                """
                return [...document.querySelectorAll('[data-pt-agent-message-id]')]
                  .some(e => e.getClientRects().length && e.innerText.includes(arguments[0]));
                """, terminal_content,
            ), f"{decision} Agent continuation")
        completed = wait_until(lambda: runner.completed_snapshot(conversation_id),
                               f"{decision} original Turn completion")
        require(completed["operation"]["turnId"] == turn_id,
                "Tool decision continued a different Turn")
        require(runner.visible_element_state(
            '[data-pt-agent-tool-decision="approve"]',
        ) is None, "terminal tool still exposes approval")
        require(runner.driver.find_element(
            By.CSS_SELECTOR, "[data-pt-agent-composer-input]",
        ).get_attribute("value") == draft, "approval discarded draft")
        readback = runner.conversation_readback(conversation_id)
        evidence = runner.harness("getFoundationTurnEvidence", {
            "conversationId": conversation_id, "turnId": turn_id,
        })
        requests = runner.minimum_provider_fixture.snapshot()[request_start:]
        runner.station_readback[f"toolApproval-{decision}"] = {
            "before": before, "turnEvidence": evidence, "stationReadback": readback,
            "providerRequests": requests, "draft": draft, "liveVendor": live,
        }
        if not live:
            require(any(row["hasToolResult"] and row["authorizationPresent"] for row in requests),
                "Agent continuation omitted authorized tool settlement")
        recovery = None
        if decision != "approve":
            recovery = assert_tool_recovery(before, evidence, readback, model, prompt, draft)
            if not live:
                assert_recovery_provider_input(
                    requests, recovery, setup["toolName"], prompt, draft,
                )
            else:
                calls = evidence["trace"]["entry"]["trace"].get("provider_calls") or []
                require(len(calls) >= 2 and all(row.get("provider") == model["providerId"]
                                               and row.get("model") for row in calls),
                        "Live rejection did not resume through the approved vendor")
                require(f"Tool rejection continued {marker}" in completed["assistant"]["content"],
                        "Live vendor did not answer the original rejection request")
        else:
            tools = evidence["diagnostics"]["replay"].get("toolCalls") or []
            require(len(tools) == 1 and tools[0]["status"] == 7 and bool(tools[0].get("resultId")),
                    "Approved tool did not execute and persist its original result")
        runner.screenshots[f"approval-{decision}-continued"] = runner.driver.get_screenshot_as_png()
        cases[decision] = {
            "receipt": receipt,
            "before": before, "turnEvidence": evidence, "recovery": recovery,
            "stationReadback": readback, "providerRequests": requests,
            "draft": draft, "liveVendor": live,
            "terminalCard": runner.driver.execute_script(
                "return [...document.querySelectorAll('[data-pt-agent-tool-call]')]"
                ".filter(e => e.getClientRects().length).map(e => e.innerText);"
            ),
        }
    return {
        "uiAction": "send governed skill requests, cancel first approval and run second",
        "receiverAssertion": "Cancel owns initial focus; terminal receipts and real Agent continuation preserve draft",
        "cases": cases,
        "liveModelRequired": live_model is not None,
        "liveModelStatus": "PASS" if live_model else "NOT_RUN",
        "operationIds": [
            "approval.cancel", "approval.safe-focus", "approval.run",
            "approval.system-receipt", "approval.continue",
        ],
    }


def configure_clarification_fixture(runner: AgentNativeJourney, agent_id: str) -> None:
    """Suite setup uses the already registered real Direct endpoint."""
    runner.harness("prepareChatSuiteToolApproval", {
        "agentId": agent_id, "toolName": "ask_user",
    })
    fixture = runner.minimum_provider_fixture
    with fixture.server.request_lock:
        fixture.server.terminal_only = False
        fixture.server.tool_name = "ask_user"
        fixture.server.selected_tool_name = ""
        fixture.server.tool_arguments = {
            "prompt": "Choose the acceptance destination.",
            "choices": ["First choice", "Second choice"],
        }
        fixture.server.expected_tool_result = "Own destination"
        fixture.server.terminal_content = f"Clarification accepted {runner.runtime_manifest['runId']}"
    runner.harness("reconcileChatSuiteModelProjection")


def enter_clarification_answer(runner: AgentNativeJourney, answer: str) -> dict[str, Any]:
    """Enter the real controlled input before claiming a restorable draft."""
    require(runner.runtime_binding is not None, "clarification input needs the bound Native runtime")
    adapter = runner.runtime_binding.native_adapter
    original_clipboard = adapter.read_clipboard()
    try:
        adapter.write_clipboard(answer.encode("utf-8"))
        runner.press_native_key(
            NativeKey.A, selector="[data-pt-agent-clarification-input]",
            modifiers=(NativeModifier.PRIMARY,),
        )
        runner.press_native_key(NativeKey.V, modifiers=(NativeModifier.PRIMARY,))

        def admitted() -> dict[str, Any] | None:
            input_value = runner.driver.find_element(
                By.CSS_SELECTOR, "[data-pt-agent-clarification-input]",
            ).get_attribute("value")
            enabled = runner.driver.find_element(
                By.CSS_SELECTOR, "[data-pt-agent-clarification-submit]",
            ).is_enabled()
            return {"value": input_value, "submitEnabled": True} if input_value == answer and enabled else None

        return wait_until(admitted, "controlled clarification answer and enabled Submit")
    finally:
        adapter.write_clipboard(original_clipboard)


def observe_clarification_drafts(runner: AgentNativeJourney, tool_id: str) -> list[dict[str, Any]]:
    """Read only the original question's local intent, without changing it."""
    return runner.driver.execute_script(
        """
        const records = [];
        for (let index = 0; index < localStorage.length; index++) {
          const key = localStorage.key(index);
          try {
            const record = JSON.parse(localStorage.getItem(key));
            if (record?.domain === 'agent.composer-draft'
                && record.key?.startsWith('question:')
                && record.key.includes(JSON.stringify(arguments[0]))) {
              records.push({key: record.key, scope: record.scope, value: record.value});
            }
          } catch { /* Unrelated storage is not a question record. */ }
        }
        return records;
        """, tool_id,
    )


def observe_clarification_question(runner: AgentNativeJourney, tool_id: str) -> dict[str, Any]:
    """Read the question separately from its restored textarea's DOM text."""
    question = runner.driver.execute_script(
        """
        const root = document.querySelector(
          `[data-pt-agent-clarification="${arguments[0]}"]`);
        if (!root) return null;
        return {
          toolCallId: root.dataset.ptAgentClarification,
          prompt: root.querySelector('.sc-clarify__prompt')?.textContent ?? '',
          choices: [...root.querySelectorAll('[data-pt-agent-clarification-choice]')]
            .map(element => ({
              value: element.dataset.ptAgentClarificationChoice,
              label: element.textContent,
            })),
          other: root.querySelector('[data-pt-agent-clarification-other]')?.textContent ?? null,
        };
        """, tool_id,
    )
    require(isinstance(question, dict) and bool(question.get("prompt")),
            "The visible clarification lacks its original question")
    return question


def clarification(
    runner: AgentNativeJourney, agent_id: str, fixture: dict[str, str],
    *,
    restart: Any = None,
    decision_observer: Any = None,
    choose_model: Any = select_model,
    send_by_button: bool = False,
) -> dict[str, Any]:
    runner.select_agent_chat(agent_id)
    runner.click_visible("[data-pt-agent-session-start]", "new clarification Topic")
    choose_model(runner, fixture)
    composer = runner.driver.find_element(By.CSS_SELECTOR, "[data-pt-agent-composer-input]")
    composer.send_keys("Ask me for an acceptance destination.")
    if send_by_button:
        runner.click_visible("[data-pt-agent-composer-send]", "send clarification request")
    else:
        runner.press_native_key(
            NativeKey.ENTER,
            selector="[data-pt-agent-composer-input]",
        )
    card = runner.wait_visible_element(
        "[data-pt-agent-clarification]", "inline clarification question",
        attributes=("data-pt-agent-clarification",),
    )
    runtime = runner.runtime_snapshot()
    conversation_id = runtime["currentSessionKey"]
    tool_id = card["attributes"]["data-pt-agent-clarification"]
    turn_id = runtime["operation"]["turnId"]
    lineage = {
        "conversationId": conversation_id, "turnId": turn_id,
        "runtimeBefore": runtime,
        "turnBefore": runner.harness("getFoundationTurnEvidence", {
            "conversationId": conversation_id, "turnId": turn_id,
        }),
    }
    if decision_observer is not None:
        lineage.update({
            "decisionBefore": decision_observer(conversation_id, turn_id, tool_id),
            "questionBefore": observe_clarification_question(runner, tool_id),
            "cardTextBefore": card["text"],
        })
        runner.screenshots["waiting-clarification"] = runner.driver.get_screenshot_as_png()
    runner.journey_evidence["clarificationRestore"] = lineage
    # The original Chat Suite publishes dom_evidence on failure as well as
    # success; its observations receive a Scenario only after that Scenario ends.
    runner.dom_evidence["clarificationRestore"] = lineage
    pending_answer = "Own unfinished destination"
    runner.click_visible(
        '[data-pt-agent-clarification-choice="First choice"]', "clarification option",
    )
    require(
        runner.driver.find_element(
            By.CSS_SELECTOR, "[data-pt-agent-clarification-submit]",
        ).is_enabled(),
        "clarification option did not enable Submit",
    )
    runner.click_visible("[data-pt-agent-clarification-other]", "begin an unsubmitted answer")
    lineage["draftInput"] = enter_clarification_answer(runner, pending_answer)
    lineage["draftBefore"] = observe_clarification_drafts(runner, tool_id)
    runner.screenshots["unsubmitted-clarification-draft"] = runner.driver.get_screenshot_as_png()
    if restart is not None:
        restart()
    else:
        runner.restart_native_runtime()
    # The Harness can precede the ready shell, and cold restart may open Chat
    # rather than Agent. Qualify the shell before deciding whether to navigate.
    runner.wait_visible_element(
        '[data-pt-primary-nav="agent"] button', "restored application navigation",
    )
    restored = runner.runtime_snapshot()
    lineage["runtimeRestored"] = restored
    # Reuse an already visible original Topic. Off-page persisted Topic state
    # is not evidence that its Agent surface has mounted.
    if (restored["currentSessionKey"] != conversation_id
            or runner.visible_element_state("[data-pt-agent-composer-input]") is None):
        runner.harness("navigateToAgent", timeout=120)
        runner.select_agent_chat(agent_id)
        from tooling.acceptance.gates.agent.chat_topic_scenarios import select_topic
        select_topic(runner, conversation_id)
    runner.wait_visible_element(
        "[data-pt-agent-composer-input]", "restored Agent chat ready",
    )
    lineage["turnRestored"] = runner.harness("getFoundationTurnEvidence", {
        "conversationId": conversation_id, "turnId": turn_id,
    })
    lineage["visibleRestored"] = runner.driver.execute_script(
        """
        const card = document.querySelector(
          `[data-pt-agent-tool-call="${arguments[0]}"]`);
        return {
          toolCard: card?.outerHTML ?? null,
          currentTopic: document.querySelector(
            '[data-pt-agent-session-item][aria-current="page"]')?.outerHTML ?? null,
        };
        """, tool_id,
    )
    try:
        runner.wait_visible_element(
            "[data-pt-agent-clarification-submit]", "waiting clarification restored after restart",
        )
    except Exception:
        runner.screenshots["after-native-clarification-restart"] = runner.driver.get_screenshot_as_png()
        raise
    finally:
        lineage["runtimeAfterApprovalWait"] = runner.runtime_snapshot()
        lineage["runtimeSelected"] = lineage["runtimeAfterApprovalWait"]
    if decision_observer is not None:
        lineage["decisionRestored"] = decision_observer(conversation_id, turn_id, tool_id)
    lineage["draftRestored"] = observe_clarification_drafts(runner, tool_id)
    runner.wait_visible_element(
        "[data-pt-agent-clarification-input]", "unsubmitted Other answer restored",
    )
    wait_until(lambda: runner.driver.find_element(
        By.CSS_SELECTOR, "[data-pt-agent-clarification-input]",
    ).get_attribute("value") == pending_answer, "exact unsubmitted answer restored", timeout=20)
    lineage["unsubmittedDraft"] = pending_answer
    # These names describe the same unchanged restored surface. Capture it
    # once before answering; remote PNG transport consumes the real deadline.
    restored_png = runner.driver.get_screenshot_as_png()
    for name in (
        "after-native-clarification-restart", "restored-waiting-clarification",
        "restored-unsubmitted-clarification-draft",
    ):
        runner.screenshots[name] = restored_png
    if decision_observer is not None:
        restored = runner.wait_visible_element(
            f'[data-pt-agent-clarification="{tool_id}"]', "same question after restart",
        )
        lineage["questionRestored"] = observe_clarification_question(runner, tool_id)
        lineage["cardTextRestored"] = restored["text"]
        require(lineage["questionRestored"] == lineage["questionBefore"]
                and lineage["decisionRestored"] == lineage["decisionBefore"],
                "Reload changed the pending question or its Station decision")
        runner.screenshots["restored-clarification"] = restored_png
    # Other and its exact draft are already restored. Edit that real input
    # directly instead of selecting and replacing the restored presentation.
    enter_clarification_answer(runner, "Own destination")
    runner.click_visible("[data-pt-agent-clarification-submit]", "submit clarification")
    require(runner.invoke_readback_command(
        "agent_conversation_get", {"conversation_id": conversation_id},
    )["conversation"]["conversation_id"] == conversation_id,
            "restart changed the waiting Topic identity")
    response = f"Clarification accepted {runner.runtime_manifest['runId']}"
    wait_until(
        lambda: runner.driver.execute_script(
            """
            return [...document.querySelectorAll('[data-pt-agent-message-id]')]
              .some(element => element.getClientRects().length
                && element.innerText.includes(arguments[0]));
            """, response,
        ), "actual Provider continuation after answer",
    )
    group = f'[data-pt-agent-tool-call-group="{turn_id}"] [data-pt-agent-tool-call-group-toggle]'
    item = f'[data-pt-agent-tool-call="{tool_id}"] [data-pt-agent-tool-call-toggle]'
    # After the answer settles, the ordinary tool controls are collapsed.
    # Reopen the original question as a user would to verify persisted text.
    for selector in (group, item):
        control = runner.wait_visible_element(selector, "settled clarification detail",
                                              attributes=("aria-expanded",))
        if control["attributes"]["aria-expanded"] == "false":
            runner.click_visible(selector, "open the settled clarification detail")
    answer = runner.wait_visible_element(
        f'[data-pt-agent-clarification="{tool_id}"] [data-pt-agent-clarification-answer]',
        "saved answer of the original request",
    )["text"]
    require("Own destination" in answer, "The original clarification displayed another answer")
    requests = runner.minimum_provider_fixture.snapshot()
    require(
        any(request["hasExpectedToolResult"] for request in requests),
        "Provider continuation did not consume the committed clarification answer",
    )
    readback = runner.conversation_readback(conversation_id)
    lineage.update({
        "visibleAnswer": answer, "providerRequests": requests, "stationReadback": readback,
    })
    require(any(row["role"] == "assistant" and row["content"] == response
                for row in readback["messages"]), "Station omitted Provider continuation")
    if decision_observer is not None:
        lineage["decisionAfter"] = decision_observer(conversation_id, turn_id, tool_id)
        runner.screenshots["clarification-continuation"] = runner.driver.get_screenshot_as_png()
        # The conversation readback is a message projection. The answer is a
        # tool result, so read it by the original ToolCall ID from the ledger.
        settled = lineage["decisionAfter"]
        require(settled.get("resultId") and settled.get("result") == "Own destination",
                "The original Station ToolCall did not persist the exact clarification answer")
    else:
        # Tool results are context siblings and need not be in the selected
        # display branch. Read the original persisted ToolCall, not history text.
        lineage["turnAfter"] = runner.harness("getFoundationTurnEvidence", {
            "conversationId": conversation_id, "turnId": turn_id,
        })
        original = lineage["turnBefore"]["diagnostics"]["replay"]
        settled = lineage["turnAfter"]["diagnostics"]["replay"]
        original_calls = [row for row in original.get("toolCalls") or []
                          if row.get("toolCallId") == tool_id and row.get("toolName") == "ask_user"]
        settled_calls = [row for row in settled.get("toolCalls") or []
                         if row.get("toolCallId") == tool_id and row.get("toolName") == "ask_user"]
        require(settled.get("conversationId") == conversation_id
                and settled.get("turnId") == turn_id
                and len(original_calls) == 1 and len(settled_calls) == 1,
                "Station clarification result changed its original ToolCall identity")
        call = settled_calls[0]
        lineage["decisionAfter"] = call
        require(call.get("approvalId") == original_calls[0].get("approvalId")
                and call.get("status") == 7 and bool(call.get("decisionId"))
                and int(call.get("decisionRevision") or 0)
                == int(original_calls[0].get("decisionRevision") or 0) + 1
                and bool(call.get("resultId")) and call.get("result") == "Own destination",
                "The original Station ToolCall did not persist the exact clarification answer")
        runner.screenshots["clarification-continuation"] = runner.driver.get_screenshot_as_png()
    return {
        "uiAction": "send, choose option and draft Other without submitting, restart, restore exact draft and Topic, edit Other, then Submit",
        "receiverAssertion": "inline answer becomes terminal and actual Provider continuation is visible",
        "question": card, "answer": answer,
        "stationReadback": readback, "providerRequests": requests,
        **lineage,
        "operationIds": [
            "ask.option", "ask.other", "ask.submit", "ask.continue",
            "ask.answer.persisted", "ask.restart-continuation",
        ],
    }


def _prepare_follow_up_artifact(
    runner: AgentNativeJourney, agent_id: str, body: str, content: str,
    suggestions: list[str],
) -> Path:
    """The existing Agent writes one real file in run-owned native storage."""
    source = runner.run_root / "conversation-artifact"
    source.mkdir()
    workspace = _stage_workspace(runner, source)
    bindings = runner.harness("prepareWorkspaceArtifactFixture", {"agentId": agent_id})
    require(
        {row["capabilityId"]: row["approvalPolicy"] for row in bindings}
        == {"filesystem.read": 3, "filesystem.write": 3}
        and all(row["agentId"] == agent_id and row["enabled"] for row in bindings),
        "Conversation artifact fixture did not grant its original Agent's file tools",
    )
    select_artifact_workspace(runner, workspace, wait_until, require)
    path = workspace / "conversation.py"
    server = runner.minimum_provider_fixture.server
    with server.request_lock:
        server.terminal_only = False
        server.tool_name = WRITE_TOOL
        server.selected_tool_name = ""
        server.tool_arguments = {"path": path.name, "content": body}
        server.expected_tool_result = "after_hash"
        server.terminal_content = content
        server.follow_up_suggestions = suggestions
    return path


def _open_follow_up_artifact(
    runner: AgentNativeJourney, readback: dict[str, Any], path: Path,
    body: str, content: str,
) -> dict[str, Any]:
    """Bind the visible immutable original to its actual write receipt."""
    responses = [row for row in readback["messages"]
                 if row.get("role") == "assistant" and row.get("content") == content]
    turn_ids = {row.get("turnId") for row in responses}
    require(len(turn_ids) == 1 and None not in turn_ids,
            "Conversation artifact has no unique original response Turn")
    turn_id, = turn_ids
    conversation_id = runner.runtime_snapshot()["currentSessionKey"]
    turn = {"conversationId": conversation_id, "turnId": turn_id}
    foundation = runner.harness("getFoundationTurnEvidence", turn)
    runner.station_readback["followUpArtifactTurn"] = foundation
    writes = [row for row in foundation["diagnostics"]["replay"]["toolCalls"]
              if row.get("toolName") == WRITE_TOOL]
    require(len(writes) == 1, "Conversation artifact must retain one original write")
    write = writes[0]
    require(write["status"] == SUCCEEDED and write["executionOwner"] == DESKTOP_OWNER
            and write.get("sideEffectReceiptId") and write.get("targetDeviceId"),
            "Conversation artifact has no successful Desktop write receipt")
    original = _native_file_bytes(runner, path)
    require(original == body.encode("utf-8"), "Conversation workspace file bytes differ")
    digest = hashlib.sha256(original).hexdigest()
    output = json.loads(write["result"])["output"]
    require(output["after_hash"] == digest and output["path"].endswith("/" + path.name),
            "Conversation write receipt differs from the original file")
    artifacts = wait_until(lambda: _artifact_rows(runner, turn), "original conversation TurnArtifact")
    require(len(artifacts) == 1, "Conversation must produce one real file artifact")
    artifact = artifacts[0]
    require(artifact["turnId"] == turn_id and artifact["toolCallId"] == write["toolCallId"]
            and artifact["name"] == path.name and artifact["sha256"] == digest
            and int(artifact["size"]) == len(original)
            and artifact["locator"]["clientDeviceId"] == write["targetDeviceId"],
            "Conversation TurnArtifact differs from its original write receipt")
    artifact_id = artifact["artifactId"]
    button = f'[data-pt-agent-turn-artifact-open="{artifact_id}"]'
    _reveal_artifact_element(runner, button, "open generated conversation file")
    runner.click_visible(button, "open generated conversation file")
    runner.wait_visible_element(ARTIFACT_VIEW, "original file detail")
    displayed = _read_artifact_original(runner, artifact_id)
    require(displayed == original, "Conversation Portal original file bytes differ")
    return {"record": artifact, "writeReceipt": write, "original": displayed.decode("utf-8")}


def _open_follow_up_message_menu(
    runner: AgentNativeJourney, artifact: dict[str, Any],
) -> dict[str, Any]:
    turn_id = artifact["record"].get("turnId")
    require(isinstance(turn_id, str) and bool(turn_id), "Message menu lacks its original Turn")
    selector = (
        f'[data-pt-agent-message="assistant"][data-pt-agent-turn-id="{turn_id}"] '
        '[data-pt-message-actions-more]'
    )
    runner.click_visible(selector, "ordinary message menu")
    return runner.wait_visible_element('[role="menu"]', "opened ordinary message menu")


def follow_up(runner: AgentNativeJourney, agent_id: str, fixture: dict[str, str]) -> dict[str, Any]:
    """Suggestions must originate in a real authorized Station Provider call."""
    agent_labels = json.loads((REPO_ROOT / "packages/locales/en/agent.json").read_text())
    marker = runner.runtime_manifest["runId"]
    suggestions = [f"Explain {marker}", f"Compare {marker}", f"Next step {marker}"]
    body = f"print('{marker}')\n"
    content = f"Conversation artifact {marker}\n\n```python\n{body}```"
    runner.select_agent_chat(agent_id)
    runner.click_visible("[data-pt-agent-session-start]", "new follow-up Topic")
    select_model(runner, fixture)
    path = _prepare_follow_up_artifact(runner, agent_id, body, content, suggestions)
    runner.driver.find_element(
        By.CSS_SELECTOR, "[data-pt-agent-composer-input]",
    ).send_keys(
        f"Write {path.name} in the selected workspace for {marker}.",
    )
    runner.press_native_key(
        NativeKey.ENTER,
        selector="[data-pt-agent-composer-input]",
    )
    suggestion_selector = (
        f'[data-pt-agent-follow-up="{suggestions[0]}"]'
    )
    runner.click_visible(suggestion_selector, "expand follow-up suggestion")
    time.sleep(0.5)
    stable_chip = runner.driver.execute_script(
        """
        const element = document.querySelector(arguments[0]);
        if (!element) return {exists: false};
        const style = getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        let scroller = element.parentElement;
        while (scroller && scroller.scrollHeight <= scroller.clientHeight) {
          scroller = scroller.parentElement;
        }
        return {
          exists: true,
          visible: element.getClientRects().length > 0
            && style.display !== 'none'
            && style.visibility !== 'hidden'
            && Number(style.opacity) > 0
            && rect.width > 0
            && rect.height > 0
            && rect.right > 0
            && rect.bottom > 0
            && rect.left < window.innerWidth
            && rect.top < window.innerHeight,
          rect: {
            left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom,
            width: rect.width, height: rect.height,
          },
          viewport: {width: window.innerWidth, height: window.innerHeight},
          scroller: scroller ? {
            scrollTop: scroller.scrollTop,
            scrollHeight: scroller.scrollHeight,
            clientHeight: scroller.clientHeight,
          } : null,
        };
        """,
        suggestion_selector,
    )
    if stable_chip.get("visible") is not True:
        conversation_id = runner.runtime_snapshot()["currentSessionKey"]
        store_messages = runner.harness("getMessages")
        station_messages = runner.invoke_readback_command(
            "agent_conversation_messages",
            {"conversation_id": conversation_id, "limit": 200},
        )
        require(
            False,
            "follow-up suggestion did not remain reachable: "
            f"{json.dumps({'dom': stable_chip, 'store': store_messages, 'station': station_messages})}",
        )
    chip = runner.wait_visible_element('button[aria-expanded="true"]', "expanded suggestion")
    require(chip, "suggestion did not expand")
    runner.set_input_value("[data-pt-agent-composer-input]", "Preserved draft", "existing draft")
    runner.click_visible(
        '[data-pt-agent-follow-up-action="add"]',
        "Add suggestion to input",
    )
    draft = wait_until(lambda: (
        value if suggestions[0] in (value := runner.driver.find_element(
            By.CSS_SELECTOR, "[data-pt-agent-composer-input]",
        ).get_attribute("value")) else None
    ), "suggestion appended to composer")
    require("Preserved draft" in draft, "Add suggestion replaced existing draft")
    conversation_id = runner.runtime_snapshot()["currentSessionKey"]
    readback = runner.conversation_readback(conversation_id)
    require(content in json.dumps(readback, ensure_ascii=False).replace("\\n", "\n"),
            "Provider artifact absent from Station history")
    runner.click_visible("[data-pt-agent-activity-toggle]", "expand turn activity")
    runner.wait_visible_element(
        '[data-pt-agent-activity-toggle][aria-expanded="true"]', "expanded turn activity",
    )
    runner.press_native_key(
        NativeKey.ENTER,
        selector="[data-pt-agent-activity-toggle]",
    )
    runner.wait_visible_element(
        '[data-pt-agent-activity-toggle][aria-expanded="false"]', "activity keyboard collapse",
    )
    search_trigger = '[data-pt-workbench-rail-item="search"]'
    runner.wait_visible_element(search_trigger, "named conversation search button")
    rail = runner.driver.execute_script(
        """
        const root = document.querySelector('[data-pt-workbench-rail]');
        const trigger = document.querySelector(arguments[0]);
        const a = root.getBoundingClientRect(), b = trigger.getBoundingClientRect();
        return {header: Boolean(document.querySelector('[data-pt-agent-conversation-header]')),
                first: root.querySelector('button') === trigger, rightGap: a.right - b.right,
                controls: [...root.querySelectorAll('button,[role="button"]')]
                  .map(e => e.title || e.getAttribute('aria-label') || e.innerText),
                inputs: root.querySelectorAll('input').length};
        """, search_trigger,
    )
    require(not rail["header"] and rail["first"] and rail["rightGap"] < 40 and rail["inputs"] == 0,
            "conversation must have one first-in-rail search and no duplicate title header")
    require(not runner.driver.execute_script(
        "return [...document.querySelectorAll('[data-pt-workbench-rail] button')]"
        ".some(e => /export|share|subscribe|skill|quick/i.test(e.title || e.innerText));"
    ), "conversation rail exposes excluded actions")
    runner.click_visible(search_trigger, "search conversation content")
    runner.set_input_value(
        f'input[aria-label="{agent_labels["agent.chat.search.placeholder"]}"]',
        marker, "search marker",
    )
    match = runner.wait_visible_element(
        '[data-pt-agent-search-match="active"]', "search navigates to actual message",
    )
    drawer = runner.driver.execute_script(
        """
        const panel=document.querySelector('.pt-conversation-search-drawer').getBoundingClientRect();
        const button=document.querySelector(arguments[0]).getBoundingClientRect();
        return {leftOfTrigger:panel.right<=button.left,
          results:document.querySelectorAll('[data-pt-agent-search-result]').length};
        """, search_trigger,
    )
    require(drawer["leftOfTrigger"] and drawer["results"] > 0,
            "conversation search did not open a left-side drawer with real results")
    runner.click_visible('[data-pt-agent-search-result]', "locate original search result")
    runner.press_native_key(
        NativeKey.ENTER,
        selector=f'[data-pt-agent-search] input[aria-label="{agent_labels["agent.chat.search.placeholder"]}"]',
    )
    runner.click_visible(
        '[data-pt-agent-search] '
        f'button[aria-label="{agent_labels["agent.chat.search.close"]}"]',
        "close content search",
    )
    wait_until(lambda: runner.driver.execute_script(
        "return document.activeElement === document.querySelector(arguments[0]);",
        search_trigger,
    ), "search focus restored")
    runner.click_visible(
        '[data-pt-agent-message="assistant"] [data-pt-message-action="copy"]',
        "copy actual assistant response",
    )
    copied = runner.driver.execute_async_script(
        "const done = arguments[arguments.length - 1];"
        "navigator.clipboard.readText().then(done, error => done({error: String(error)}));"
    )
    require(isinstance(copied, str) and marker in copied, "Copy did not write assistant response")
    artifact = _open_follow_up_artifact(runner, readback, path, body, content)
    runner.click_visible("[data-pt-agent-artifacts-list]", "all Topic artifacts")
    runner.wait_visible_element(
        '[data-pt-agent-portal-view="artifacts"]', "basic artifact list",
    )
    require(not runner.driver.execute_script(
        "const panel = document.querySelector('[data-pt-agent-portal]');"
        "return Boolean(panel.querySelector('input,[data-pt-agent-portal-tab]'));"
    ), "basic artifacts exposed search or working inspector tabs")
    runner.click_visible("[data-pt-agent-portal-close]", "close artifact detail")
    message_menu = _open_follow_up_message_menu(runner, artifact)
    require(not runner.driver.execute_script(
        "return [...document.querySelectorAll('[data-pt-message-action=\"turnDetails\"]')]"
        ".some(e => e.getClientRects().length);"
    ), "ordinary message menu exposes developer turn inspector")
    runner.press_native_key(NativeKey.ESCAPE)
    with runner.minimum_provider_fixture.server.request_lock:
        runner.minimum_provider_fixture.server.terminal_only = True
    runner.click_visible(suggestion_selector, "reopen follow-up suggestion")
    runner.click_visible(
        '[data-pt-agent-follow-up-action="send"]',
        "Reply now",
    )
    wait_until(lambda: runner.driver.execute_script(
        "return [...document.querySelectorAll('[data-pt-agent-message=\"user\"]')]"
        ".some(e => e.getClientRects().length && e.innerText.includes(arguments[0]));",
        suggestions[0],
    ), "quick reply becomes real user message")
    require(runner.driver.find_element(
        By.CSS_SELECTOR, "[data-pt-agent-composer-input]",
    ).get_attribute("value") == draft, "Reply now consumed existing draft")
    requests = runner.minimum_provider_fixture.snapshot()
    require(any(row.get("followUpRequest") and row["authorizationPresent"] for row in requests),
            "suggestions bypassed authorized Station Provider request")
    return {
        "uiAction": "send code request, expand suggestion, append, search, copy, open artifact, Reply now",
        "receiverAssertion": "actual Provider output renders searchable artifact and suggestions; quick reply preserves draft",
        "suggestions": suggestions, "draft": draft, "searchMatch": match,
        "artifact": artifact, "messageMenu": message_menu,
        "stationReadback": readback, "providerRequests": requests,
        "operationIds": [
            "header.search.content", "header.search.navigate", "header.search.close-focus",
            "turn.activity", "turn.copy", "quick-reply.expand", "quick-reply.add-to-input",
            "quick-reply.reply-now", "quick-reply.preserve-draft", "artifact.open", "artifact.detail",
            "header.topic-title", "header.search.right-aligned", "header.no-fake-roster-search",
            "header.no-ai-quick-tools", "header.no-export-share-link",
            "artifact.basic-scope-only",
            "turn.no-developer-inspectors",
        ],
    }


def send_stop(runner: AgentNativeJourney, agent_id: str, fixture: dict[str, str]) -> dict[str, Any]:
    """Hold the real upstream request until the user cancels the admitted turn."""
    server = runner.minimum_provider_fixture.server
    gate = threading.Event()
    marker = f"Serial successor {runner.runtime_manifest['runId']}"
    with server.request_lock:
        server.terminal_only = True
        server.response_gate = gate
        server.failure_status = None
        server.terminal_content = marker
    try:
        runner.select_agent_chat(agent_id)
        runner.click_visible("[data-pt-agent-session-start]", "new stoppable Topic")
        select_model(runner, fixture)
        composer = runner.driver.find_element(By.CSS_SELECTOR, "[data-pt-agent-composer-input]")
        composer.send_keys("Wait for my cancellation.")
        runner.press_native_key(
            NativeKey.ENTER,
            selector="[data-pt-agent-composer-input]",
        )
        runner.wait_visible_element("[data-pt-agent-stop]", "reachable Stop")
        if runner.driver.execute_script(
            "return matchMedia('(prefers-reduced-motion: reduce)').matches;"
        ):
            motion = runner.driver.execute_script(
                """
                return [...document.querySelectorAll('[data-pt-agent-workbench] *')]
                  .filter(e => e.getClientRects().length)
                  .map(e => getComputedStyle(e).animationName);
                """
            )
            require(motion and all(name == "none" for name in motion),
                    "reduced-motion running turn still animates")
        admitted = wait_until(
            lambda: runner.active_snapshot(minimum_seq=1),
            "Station-admitted original turn before queuing",
        )
        conversation_id = admitted["currentSessionKey"]
        active = admitted["operation"]
        composer.send_keys("Draft during running turn")
        runner.press_native_key(
            NativeKey.ENTER,
            selector="[data-pt-agent-composer-input]",
        )
        runner.wait_visible_element("[data-pt-agent-queue-entry]", "visible serial successor")
        wait_until(lambda: composer.get_attribute("value") == "", "admitted input clears composer")
        snapshot = runner.runtime_snapshot()
        require(isinstance(snapshot.get("operation"), dict)
                and snapshot["operation"].get("conversationId") == conversation_id,
                "second Enter changed the active turn owner")
        require(snapshot["operation"]["turnId"] == active["turnId"],
                "queued input replaced the running turn")
        queue = runner.invoke_readback_command(
            "agent_turn_queue_list", {"conversation_id": conversation_id},
        )
        runner.station_readback["sendStopRunningQueue"] = queue
        require(len(queue.get("entries", [])) == 1
                and queue["entries"][0]["user_input"] == "Draft during running turn",
                "Station did not retain the original queued successor")
        queued_turn_id = queue["entries"][0].get("admitted_turn_id")
        require(bool(queued_turn_id) and queued_turn_id != active["turnId"],
                "queued successor lacks its own durable Turn identity")
        running_readback = runner.conversation_readback(conversation_id)
        runner.station_readback["sendStopRunningHistory"] = running_readback
        # Admission retains the queued Turn/input. ExecuteTurn writes its user
        # message only after promotion, while the original held Turn owns execution.
        running_users = [message for message in running_readback["messages"]
                         if message["role"] == "user"]
        require(len(running_users) == 1
                and running_users[0].get("turnId") == active["turnId"]
                and running_users[0].get("content") == "Wait for my cancellation.",
                "pending input changed the original execution history")
        composer.send_keys("Unsent draft retained by Stop")
        runner.click_visible("[data-pt-agent-stop]", "Stop running turn")
        terminal = runner.wait_visible_element(
            '[data-pt-agent-terminal-status="cancelled"], [data-pt-agent-error-type="EXECUTION_CANCELLED"]',
            "honest cancellation terminal",
        )
        require(composer.get_attribute("value") == "Unsent draft retained by Stop",
                "Stop discarded running draft")
        gate.set()

        def settled() -> dict[str, Any] | None:
            readback = runner.conversation_readback(conversation_id)
            messages = readback.get("messages", [])
            cancelled = any(message.get("role") == "assistant"
                            and message.get("turnId") == active["turnId"]
                            and message.get("status") == "cancelled" for message in messages)
            successor = any(message.get("role") == "assistant"
                            and message.get("turnId") == queued_turn_id
                            and message.get("status") == "completed"
                            and marker in str(message.get("content") or "") for message in messages)
            return readback if cancelled and successor else None

        readback = wait_until(settled, "durable cancellation and serial successor completion")
        settled_users = [message for message in readback["messages"]
                         if message["role"] == "user"]
        require(len(settled_users) == 2
                and [(message.get("turnId"), message.get("content")) for message in settled_users]
                == [(active["turnId"], "Wait for my cancellation."),
                    (queued_turn_id, "Draft during running turn")],
                "promoted successor lacks its exact durable user message")
        require(composer.get_attribute("value") == "Unsent draft retained by Stop",
                "serial completion consumed the unsent composer draft")
        return {
            "uiAction": "send through real Provider, type during running turn, second Enter, Stop",
            "receiverAssertion": "one running owner admits a visible FIFO successor; Stop cancels only the original turn and preserves the unsent draft",
            "terminal": terminal, "runningSnapshot": snapshot, "stationReadback": readback,
            "runningQueue": queue,
            "operationIds": [
                "turn.single-active-owner", "turn.running-draft-preserved",
                "turn.queue-visible", "turn.queue-serial-successor",
                "turn.stop-reachable", "turn.stop", "turn.stop.execution-cancelled", "turn.stop.topic-error",
            ],
        }
    except Exception:
        # Capture the original failed request before Suite cleanup removes it.
        failure: dict[str, Any] = {}
        runner.station_readback["sendStopFailure"] = failure
        try:
            snapshot = runner.runtime_snapshot()
            failure["runtime"] = snapshot
            operation = snapshot.get("operation") or {}
            if operation.get("turnId") and operation.get("conversationId"):
                foundation = runner.harness("getFoundationTurnEvidence", {
                    "conversationId": operation["conversationId"],
                    "turnId": operation["turnId"],
                })
                failure["foundation"] = foundation
                failure["turn"] = foundation["diagnostics"]["replay"]
        except Exception as diagnostic_error:
            failure["diagnosticError"] = str(diagnostic_error)
        raise
    finally:
        gate.set()
        server.response_gate = None
        try:
            runner.station_readback["sendStopProviderRequests"] = (
                runner.minimum_provider_fixture.snapshot()
            )
        except Exception as diagnostic_error:
            runner.station_readback["sendStopProviderRequestsError"] = str(diagnostic_error)


def retry(runner: AgentNativeJourney, agent_id: str, fixture: dict[str, str]) -> dict[str, Any]:
    server = runner.minimum_provider_fixture.server
    marker = runner.runtime_manifest["runId"]
    gate = threading.Event()
    with server.request_lock:
        server.terminal_only = True
        server.disconnect_requests = True
        server.response_gate = gate
        server.response_gate_phase = "all"
        server.response_gate_timeout_seconds = 90
        server.terminal_content = f"Recovered network {marker}"
    runner.select_agent_chat(agent_id)
    runner.click_visible("[data-pt-agent-session-start]", "new recovery Topic")
    select_model(runner, fixture)
    composer = runner.driver.find_element(By.CSS_SELECTOR, "[data-pt-agent-composer-input]")
    try:
        composer.send_keys(f"Recover request {marker}.")
        runner.press_native_key(
            NativeKey.ENTER,
            selector="[data-pt-agent-composer-input]",
        )
        runner.wait_visible_element("[data-pt-agent-stop]", "network request started")
        wait_until(
            lambda: composer.get_attribute("value") == "",
            "Station admission cleared the submitted draft",
        )
        composer.send_keys("Draft retained after network failure")
        wait_until(
            lambda: composer.get_attribute("value") == "Draft retained after network failure",
            "controlled recovery draft",
        )
        gate.set()
        error = runner.wait_visible_element(
            '[data-pt-agent-message="assistant"][data-pt-agent-error-type]',
            "typed upstream transport failure",
        )
        conversation_id = runner.runtime_snapshot()["currentSessionKey"]
        failure_readback = runner.conversation_readback(conversation_id)
        require(any(message.get("errorJson") for message in failure_readback["messages"]),
                "transport failure was not persisted as typed error")
        require(composer.get_attribute("value") == "Draft retained after network failure",
                "transport failure discarded draft")
        server.disconnect_requests = False
        runner.click_visible('[data-pt-message-action="retry"]', "Retry actual failed turn")
        recovered = wait_until(lambda: runner.driver.execute_script(
            "return [...document.querySelectorAll('[data-pt-agent-message=\"assistant\"]')]"
            ".filter(e => e.getClientRects().length).map(e => e.innerText)"
            ".find(text => text.includes(arguments[0]));", f"Recovered network {marker}",
        ), "Provider response after Retry")
        require(composer.get_attribute("value") == "Draft retained after network failure",
                "Retry consumed unsent draft")
        readback = runner.conversation_readback(conversation_id)
        require(f"Recovered network {marker}" in json.dumps(readback),
                "Retry result absent from Station history")
        return {
            "uiAction": "send through disconnected upstream, type draft, Retry after recovery",
            "receiverAssertion": "typed failure and actual retried Provider response preserve draft and Topic",
            "error": error, "recovered": recovered, "stationReadback": readback,
            "operationIds": ["error.typed-network", "error.draft-preserved", "error.retry"],
        }
    finally:
        gate.set()
        server.disconnect_requests = False
        server.response_gate = None
