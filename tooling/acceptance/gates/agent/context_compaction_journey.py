"""U16: original history, durable epoch reuse and atomic publication failure."""

from __future__ import annotations

import hashlib
import json
import secrets
from threading import Lock
from typing import Any, Mapping

from tooling.acceptance.gates.agent.chat_dashboard_session import ChatDashboardSession
from tooling.acceptance.gates.agent.chat_profile_scenarios import create_profile
from tooling.acceptance.gates.agent.chat_topic_scenarios import select_topic
from tooling.acceptance.gates.agent.clarification_restore_journey import choose_fixture_model
from tooling.acceptance.gates.agent.context_window_fixture import ContextWindowFixture
from tooling.acceptance.gates.agent.workspace_read_journey import reveal_native_message
from tooling.acceptance.gates.agent.governed_tool_development import OpenAIProviderFixture, RemoteProviderBridge
from tooling.acceptance.gates.agent.native_agent_runner import (
    AgentNativeJourney, model_capability_config, require, wait_until,
)

WINDOW = 4096
FINAL_PROMPT = "Format the amount 45 using the rule from the start of this topic."


class ContextProbe:
    def __init__(self, nonce: str) -> None:
        self.raw_rule = f"RULE-{nonce}: display all totals with exactly two decimal digits."
        self.nonce = nonce
        self.generation = 0
        self.lock = Lock()

    def __call__(self, payload: Mapping[str, Any]) -> tuple[str, dict[str, Any]]:
        messages = payload["messages"]
        texts = [str(message.get("content") or "") for message in messages]
        stream = payload.get("stream") is True
        summary = not stream and any(
            text.startswith("You are a summarization assistant.") for text in texts
        )
        has_early_rule = any(self.raw_rule in text for text in texts)
        with self.lock:
            prior = [gen for gen in range(1, self.generation + 1)
                     if any(f"[window-{self.nonce}-{gen}]" in text for text in texts)]
            result_gen = None
            if summary:
                self.generation += 1
                result_gen = self.generation
        if summary:
            reply = f"[window-{self.nonce}-{result_gen}]"
            if has_early_rule or prior:
                reply += " Report all totals to exactly two decimal places."
        elif any(text.startswith("Generate exactly three brief follow-up questions") for text in texts):
            return "[]", {"kind": "follow-up"}
        elif stream and FINAL_PROMPT in texts:
            reply = "Total: 45.00" if has_early_rule or prior else "Total: 45"
        else:
            reply = "Received."
        return reply, {
            "kind": "summary" if summary else "answer" if stream else "auxiliary",
            "model": payload.get("model"),
            "messageCount": len(messages),
            "hasOriginalRule": has_early_rule,
            "presentGenerations": prior,
            "newGeneration": result_gen,
            "hasFinalPrompt": FINAL_PROMPT in texts,
            "requestBodyDigest": hashlib.sha256(json.dumps(messages, sort_keys=True).encode()).hexdigest(),
        }


def run_context_compaction(runner: AgentNativeJourney) -> None:
    marker = secrets.token_hex(5)
    probe = ContextProbe(marker)
    fixture = OpenAIProviderFixture(terminal_only=True)
    fixture.server.context_probe = probe
    runner.minimum_provider_fixture = fixture
    fixture.start()
    bridge = RemoteProviderBridge(
        runner.profile_env["PT_STATION_DEPLOY_ENV"], artifact_prefix="u16-context-provider",
    )
    runner.minimum_provider_bridge = bridge
    endpoint = bridge.start(fixture.port, runner.runtime_manifest["runId"])
    runner.step("sign_in", runner.login)
    runner.step("open_agent", runner.navigate_and_configure)
    runner.dashboard = ChatDashboardSession(runner)
    runner.dashboard.start()
    provider_id, model_id, title = f"u16-window-{marker}", "u16-window", f"U16 Context {marker}"
    runner.dashboard.create_fixture(provider_id, title, endpoint, fixture.api_key, {
        "model_id": model_id, "display_name": title, "context_window": WINDOW, "enabled": True,
        "capabilities": model_capability_config({"text-input": True, "text-output": True, "streaming": True}),
    })
    selected = {"providerId": provider_id, "modelId": model_id, "displayName": title}
    runner.harness("reconcileChatSuiteModelProjection")
    agent_id = runner.step("create_owned_agent", lambda: create_profile(runner))["agentId"]
    runner.select_agent_chat(agent_id)
    runner.click_visible("[data-pt-agent-session-start]", "create owned U16 Topic")
    choose_fixture_model(runner, selected)

    def send(prompt: str, *, allow_failure: bool = False) -> dict[str, Any]:
        previous = (runner.runtime_snapshot().get("operation") or {}).get("turnId")
        runner.set_input_value("[data-pt-agent-composer-input]", prompt, "actual Topic message")
        runner.click_visible("[data-pt-agent-composer-send]", "send through the real native composer")

        def settled() -> dict[str, Any] | None:
            state = runner.runtime_snapshot()
            op = state.get("operation") or {}
            if not op.get("turnId") or op["turnId"] == previous:
                return None
            if op.get("runState") == "failed":
                runner.dom_evidence["turnFailure"] = state
                require(allow_failure, "Station failed the actual compaction probe Turn")
                return state
            return state if op.get("runState") == "completed" else None

        return wait_until(settled, "new Station-backed result", timeout=40)

    def batch(index: int) -> str:
        return (f"Synthetic ledger batch {index}. "
                + "entry department cost account synthetic no action. " * 41)

    def visible_total(state: dict[str, Any]) -> dict[str, Any]:
        turn_id = state["operation"]["turnId"]
        selector = (f'[data-pt-agent-message="assistant"][data-pt-agent-turn-id="{turn_id}"] '
                    '[data-pt-agent-ordered-reading-kind="text"]')
        value = wait_until(
            lambda: reveal_native_message(runner, selector),
            "original ordered answer after compaction", timeout=25,
        )
        require("Total: 45.00" in value["text"], "The original native reading lost the formatting rule")
        return value

    runner.step("establish_original_formatting_rule", lambda: send(probe.raw_rule))
    previous = None
    for index in range(1, 9):
        previous = runner.step(f"send_fixture_history_{index}", lambda index=index: send(batch(index)))
        requests = fixture.snapshot()
        if any(r.get("kind") == "answer" and r["presentGenerations"] for r in requests):
            break
    runner.journey_evidence["providerBeforeRestart"] = requests
    summaries = [r for r in requests if r["kind"] == "summary"]
    answered = [r for r in requests if r["kind"] == "answer" and r["presentGenerations"]]
    require(summaries and answered and summaries[-1]["hasOriginalRule"]
            and not answered[-1]["hasOriginalRule"],
            "The first real summary did not replace the original rule for the answer")
    turn = previous["operation"]
    topic_id = turn["conversationId"]
    window_fixture = ContextWindowFixture(runner, topic_id, agent_id)
    runner.context_window_fixture = window_fixture
    first_window = window_fixture.snapshot()
    runner.station_readback["firstWindowPublication"] = {
        "topicId": topic_id, "turnId": turn["turnId"], "window": first_window,
    }
    require(first_window is not None and first_window["epoch"] == 1
            and f'[window-{marker}-{summaries[-1]["newGeneration"]}]' in first_window["summary"],
            "The actual summary was not atomically published as the first epoch")
    first_generation = summaries[-1]["newGeneration"]
    oracle = runner.invoke_readback_command("agent_turn_trace_get", {"turn_id": turn["turnId"]})
    event = oracle["entry"]["trace"]["compression_event"]
    require(int(event["tokens_before"]) > int(event["tokens_after"]), "Station recorded no compression")
    baseline = runner.conversation_readback(topic_id)["messages"]
    runner.station_readback["compressedBeforeRestart"] = {
        "topicId": topic_id, "turnId": turn["turnId"], "window": first_window,
        "compressionEvent": event, "messageIds": [m["messageId"] for m in baseline],
    }
    runner.screenshots["compressed-topic-before-restart"] = runner.driver.get_screenshot_as_png()
    old_pid = runner.tauri_driver.process_id
    runner.step("cold_restart_desktop", runner.restart_native_runtime)
    require(runner.tauri_driver.process_id != old_pid, "Verification requires a new native Desktop process")
    if runner.runtime_snapshot().get("actorId") != runner.actor_ptid:
        runner.login()
    runner.navigate_and_configure()
    runner.select_agent_chat(agent_id)
    select_topic(runner, topic_id)
    require(runner.conversation_readback(topic_id)["messages"] == baseline,
            "Reading the original Topic after restart changed durable history")
    before = len(fixture.snapshot())
    final = runner.step("reuse_published_rule_after_restart", lambda: send(FINAL_PROMPT))
    after = fixture.snapshot()[before:]
    final_calls = [r for r in after if r["kind"] == "answer" and r["hasFinalPrompt"]]
    require(final["currentSessionKey"] == topic_id and len(final_calls) == 1
            and not any(r["kind"] == "summary" for r in after)
            and final_calls[0]["presentGenerations"] == [first_generation]
            and not final_calls[0]["hasOriginalRule"] and window_fixture.snapshot() == first_window,
            "First execution after restart did not reuse the exact published epoch")
    runner.journey_evidence["providerAfterRestart"] = after
    runner.dom_evidence["afterRestartVisibleAnswer"] = visible_total(final)
    runner.screenshots["answer-after-native-restart"] = runner.driver.get_screenshot_as_png()

    before = len(fixture.snapshot())
    second_window = None
    for index in range(20, 29):
        runner.step(f"extend_original_window_{index}", lambda index=index: send(batch(index)))
        second_window = window_fixture.snapshot()
        if second_window["epoch"] > first_window["epoch"]:
            break
    after = fixture.snapshot()[before:]
    resummaries = [r for r in after if r["kind"] == "summary"]
    require(second_window["id"] == first_window["id"] and second_window["epoch"] == 2
            and len(resummaries) == 1 and not resummaries[0]["hasOriginalRule"]
            and resummaries[0]["presentGenerations"] == [first_generation],
            "Recompression reloaded covered originals or changed the window identity")
    second_generation = resummaries[0]["newGeneration"]
    runner.station_readback["extendedWindow"] = second_window
    runner.journey_evidence["providerRecompression"] = after

    window_fixture.fail_next_publication(second_window["epoch"] + 1)
    before = len(fixture.snapshot())
    failed = None
    for index in range(40, 49):
        state = runner.step(f"force_window_commit_failure_{index}",
                            lambda index=index: send(batch(index), allow_failure=True))
        if state["operation"]["runState"] == "failed":
            failed = state
            break
    after = fixture.snapshot()[before:]
    failed_summaries = [r for r in after if r["kind"] == "summary"]
    require(failed is not None and len(failed_summaries) == 1
            and not failed_summaries[0]["hasOriginalRule"]
            and failed_summaries[0]["presentGenerations"] == [second_generation]
            and window_fixture.snapshot() == second_window,
            "Actual publication failure did not retain the previous complete epoch")
    failed_generation = failed_summaries[0]["newGeneration"]
    require(not any(failed_generation in r.get("presentGenerations", [])
                    for r in after if r["kind"] == "answer"),
            "An uncommitted summary reached a Provider answer")
    failed_turn_id = failed["operation"]["turnId"]
    failed_selector = (f'[data-pt-agent-message="assistant"][data-pt-agent-turn-id="{failed_turn_id}"]'
                       '[data-pt-agent-error-type="INVALID_SOURCE_STATE"]')
    runner.dom_evidence["atomicPublicationFailure"] = wait_until(
        lambda: reveal_native_message(runner, failed_selector),
        "original task reports the rejected window publication", timeout=25,
    )
    preserved = runner.conversation_readback(topic_id)["messages"]
    require(preserved[:len(baseline)] == baseline, "Publication failure damaged original history")
    runner.station_readback["failedPublication"] = {
        "window": window_fixture.snapshot(), "turnId": failed_turn_id,
        "originalHistoryPreserved": True,
    }
    runner.journey_evidence["providerFailedPublication"] = after
    runner.screenshots["atomic-window-failure-retains-history"] = runner.driver.get_screenshot_as_png()
    runner.step("restore_exact_window_publication", window_fixture.restore_publication)
    before = len(fixture.snapshot())
    recovered = runner.step("continue_same_topic_after_commit_failure", lambda: send(FINAL_PROMPT))
    after = fixture.snapshot()[before:]
    recovered_answers = [r for r in after if r["kind"] == "answer" and r["hasFinalPrompt"]]
    require(recovered["currentSessionKey"] == topic_id and len(recovered_answers) == 1
            and not recovered_answers[0]["hasOriginalRule"]
            and not any(failed_generation in r.get("presentGenerations", []) for r in after),
            "Recovery consumed an uncommitted epoch or lost the original Topic")
    runner.dom_evidence["afterFailureVisibleAnswer"] = visible_total(recovered)
    runner.station_readback["afterRecovery"] = {
        "topicId": topic_id, "window": window_fixture.snapshot(),
        "oldProcessId": old_pid, "newProcessId": runner.tauri_driver.process_id,
        "originalHistoryPreserved": True, "result": "Total: 45.00", "durableWindowProved": True,
    }
    runner.journey_evidence["providerAfterFailureRecovery"] = after
    runner.screenshots["same-topic-after-publication-recovery"] = runner.driver.get_screenshot_as_png()
    runner.assertions.append({"id": "U16-durable-window-reuse-atomic-publication-recovery", "status": "pass"})
