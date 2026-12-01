"""U08: switch native Topics and Profile actors while Station still owns the work."""

from __future__ import annotations

import secrets
from threading import Event
from typing import Any

from tooling.acceptance.gates.agent.chat_dashboard_session import ChatDashboardSession
from tooling.acceptance.gates.agent.chat_profile_scenarios import create_profile
from tooling.acceptance.gates.agent.chat_topic_scenarios import (
    prepare_topics, row_selector, select_topic, topic,
)
from tooling.acceptance.gates.agent.governed_tool_development import (
    OpenAIProviderFixture, RemoteProviderBridge,
)
from tooling.acceptance.gates.agent.native_agent_runner import (
    AgentNativeJourney, model_capability_config, now_iso, require, wait_until,
)


COMPOSER = "[data-pt-agent-composer-input]"
STOP = "[data-pt-agent-stop]"
SEND = "[data-pt-agent-composer-send]"


def prepare_provider(runner: AgentNativeJourney, marker: str) -> str:
    provider_id = f"u08-isolation-{marker}"
    fixture = OpenAIProviderFixture(terminal_only=True)
    runner.minimum_provider_fixture = fixture
    fixture.start()
    bridge = RemoteProviderBridge(
        runner.profile_env["PT_STATION_DEPLOY_ENV"], artifact_prefix="u08-isolation-provider",
    )
    runner.minimum_provider_bridge = bridge
    endpoint = bridge.start(fixture.port, runner.runtime_manifest["runId"])
    runner.dashboard = ChatDashboardSession(runner)
    runner.dashboard.start()
    runner.dashboard.create_fixture(provider_id, "U08 隔离验证连接", endpoint, fixture.api_key, {
        "model_id": "u08-isolation", "display_name": "U08 隔离验证模型",
        "context_window": 8192, "enabled": True,
        "capabilities": model_capability_config({
            "text-input": True, "text-output": True, "streaming": True,
        }),
    })
    models = runner.harness("reconcileChatSuiteModelProjection")
    require(all(
        {"providerId": provider_id, "modelId": "u08-isolation", "enabled": True} in models[key]
        for key in ("authorityModels", "storeModels")
    ), "The actor's owned fixture model is not selectable")
    return provider_id


def visible_conversation(runner: AgentNativeJourney, result: str) -> bool:
    return runner.driver.execute_script(
        """return [...document.querySelectorAll('[data-pt-agent-message="assistant"]')]
          .some(row => row.getClientRects().length && row.innerText.includes(arguments[0]));""",
        result,
    )


def observe_draft(
    runner: AgentNativeJourney, actor: str, topic_id: str, draft: str, absent: str,
) -> dict[str, Any]:
    snapshot = runner.runtime_snapshot()
    require(snapshot["actorId"] == actor and snapshot["currentSessionKey"] == topic_id,
            "Another actor or Topic took the selected scope")
    value = runner.driver.find_element("css selector", COMPOSER).get_attribute("value")
    require(value == draft and not visible_conversation(runner, absent),
            "Switch changed the unsent draft or exposed another Topic's result")
    require(runner.visible_element_state(STOP) is None,
            "A different Topic's running action appeared in the current composer")
    return {"actorId": actor, "topicId": topic_id, "draft": value, "foreignResultVisible": False}


def hold_turn(
    runner: AgentNativeJourney, topic_id: str, provider_id: str, prompt: str, result: str,
) -> tuple[Event, dict[str, Any]]:
    fixture = runner.minimum_provider_fixture
    gate = Event()
    with fixture.server.request_lock:
        fixture.server.response_gate = gate
        fixture.server.response_gate_timeout_seconds = 90
        fixture.server.terminal_content = result
        fixture.server.response_sent.clear()
        first_request = len(fixture.server.requests)
    previous = (runner.runtime_snapshot().get("operation") or {}).get("turnId")

    def admitted() -> dict[str, Any] | None:
        operation = runner.runtime_snapshot().get("operation") or {}
        requests = [
            row for row in fixture.snapshot()[first_request:]
            if not row["followUpRequest"] and row["authorizationPresent"]
        ]
        if (operation.get("conversationId") == topic_id and operation.get("turnId")
                and operation["turnId"] != previous and requests):
            require(len(requests) == 1, "Expected one authorized Provider request before release")
            return {
                "turnId": operation["turnId"], "topicId": topic_id,
                "initialRequest": requests[0], "admittedAt": now_iso(),
            }
        return None

    try:
        runner.click_visible("[data-pt-agent-model-picker]", "open Topic model picker")
        runner.click_visible(
            f'[data-pt-agent-model-provider="{provider_id}"][data-pt-agent-model-id="u08-isolation"]',
            "select the owned model",
        )
        runner.set_input_value(COMPOSER, prompt, "Topic isolation request")
        runner.click_visible(SEND, "send the actual native request")
        runner.wait_visible_element(STOP, "owned running Turn")
        return gate, wait_until(admitted, "owned Turn and real held Station request", timeout=30)
    except BaseException:
        gate.set()
        raise


def completed(runner: AgentNativeJourney, turn: dict[str, Any], expected: str) -> dict[str, Any]:
    def readback() -> dict[str, Any] | None:
        history = runner.conversation_readback(turn["topicId"])
        rows = [row for row in history["messages"] if row.get("turnId") == turn["turnId"]]
        result_is_durable = any(
            row["role"] == "assistant" and row["content"] == expected
            and str(row["status"]).lower() == "completed" for row in rows
        )
        if not result_is_durable:
            return None
        require(len([row for row in rows if row["role"] == "user"]) == 1,
                "Navigation produced a second durable input")
        trace = runner.invoke_readback_command("agent_turn_trace_get", {"turn_id": turn["turnId"]})
        root = trace["entry"]["turn"]
        runner.station_readback.setdefault("lastCompletedTurnTrace", {})[turn["turnId"]] = root
        # Conversation history and terminal trace use different receivers.
        # Background completion can persist the assistant row before settling the root.
        if root.get("final_response") != expected:
            return None
        return {"history": history, "trace": trace, "observedAt": now_iso()}

    return wait_until(readback, "original Topic's durable history and root completion", timeout=55)


def run_topic_isolation(runner: AgentNativeJourney) -> None:
    marker = secrets.token_hex(5)
    actor_a = runner.actor_ptid
    actor_b = runner.secondary_actor["ptid"]
    runner.step("sign_in_as_primary_actor", runner.login)
    runner.step("open_native_agent", runner.navigate_and_configure)
    provider_id = runner.step("prepare_owned_provider", lambda: prepare_provider(runner, marker))
    agent_id = runner.step("create_owned_agent", lambda: create_profile(runner))["agentId"]
    topic_a, topic_b = prepare_topics(runner, agent_id)
    runner.select_agent_chat(agent_id)
    b_before = runner.conversation_readback(topic_b)
    a_result = f"话题 A 的结果 {marker}"
    b_draft = f"话题 B 没发出的草稿 {marker}"
    select_topic(runner, topic_a)
    gate, turn = runner.step("hold_topic_a", lambda: hold_turn(
        runner, topic_a, provider_id, f"核对话题 A {marker}", a_result,
    ))
    runner.station_readback["topicAHeld"] = turn
    try:
        select_topic(runner, topic_b)
        runner.set_input_value(COMPOSER, b_draft, "unsent Topic B draft")
        b_waiting = observe_draft(runner, actor_a, topic_b, b_draft, a_result)
        runner.screenshots["topic-b-while-a-running"] = runner.driver.get_screenshot_as_png()
        gate.set()
        a_completed = runner.step("finish_a_with_b_selected", lambda: completed(runner, turn, a_result))
        b_after = runner.conversation_readback(topic_b)
        require(b_before["messages"] == b_after["messages"], "Selecting B created durable messages")
        runner.dom_evidence["topicBBeforeAndAfter"] = [
            b_waiting, observe_draft(runner, actor_a, topic_b, b_draft, a_result),
        ]
    finally:
        gate.set()
    runner.station_readback.update(topicBBefore=b_before, topicBAfter=b_after, topicAComplete=a_completed)
    select_topic(runner, topic_a)
    wait_until(lambda: visible_conversation(runner, a_result), "Topic A result restored on return")
    runner.screenshots["topic-a-completed"] = runner.driver.get_screenshot_as_png()
    select_topic(runner, topic_b)
    runner.dom_evidence["topicBDraftReopened"] = observe_draft(runner, actor_a, topic_b, b_draft, a_result)

    original = topic(runner, topic_a)
    runner.invoke_readback_command("agent_conversation_archive", {
        "conversation_id": topic_a, "expected_version": int(original["version"]), "permanent": False,
    })
    archived = topic(runner, topic_a)
    require(archived["status"] in (2, "CONVERSATION_STATUS_ARCHIVED", "archived")
            and archived["agent_id"] == agent_id, "Station did not archive the original owned Topic")
    select_topic(runner, topic_a)
    wait_until(lambda: visible_conversation(runner, a_result), "original archived Topic result")
    archive_history = runner.conversation_readback(topic_a)
    require(archive_history["messages"] == a_completed["history"]["messages"],
            "Archiving changed the original result bytes")
    runner.station_readback["archivedTopic"] = {"topic": archived, "history": archive_history}
    runner.screenshots["archived-topic-reopened"] = runner.driver.get_screenshot_as_png()

    # Use the second owned Topic for an independent authenticated scope transition.
    late_result = f"前一个账号迟到的结果 {marker}"
    select_topic(runner, topic_b)
    late_gate, late_turn = runner.step("hold_previous_actor_response", lambda: hold_turn(
        runner, topic_b, provider_id, f"核对账号切换 {marker}", late_result,
    ))
    runner.station_readback["previousActorHeld"] = late_turn
    try:
        switch = runner.step("switch_native_actor", lambda: runner.switch_topic_isolation_actor(secondary=True))
        runner.step("open_second_actor_agent", lambda: runner.navigate_and_configure(secondary_topic_actor=True))
        roster = runner.station_agent_roster()
        require(all(row["id"] != agent_id for row in roster["agents"]),
                "The second account's Agent roster contains the first account's private fixture")
        require(runner.visible_element_state(row_selector(topic_a)) is None
                and runner.visible_element_state(row_selector(topic_b)) is None,
                "The first account's Topics appeared in the second account")
        runner.click_visible("[data-pt-agent-session-start]", "start a local draft for the second account")
        actor_b_draft = f"第二个账号的草稿 {marker}"
        runner.set_input_value(COMPOSER, actor_b_draft, "second account draft")
        b_selected = runner.runtime_snapshot()["currentSessionKey"]
        before = observe_draft(runner, actor_b, b_selected, actor_b_draft, late_result)
        runner.driver.execute_script("""
          const marker = arguments[0];
          window.__ptU08ForeignResultSeen = false;
          window.__ptU08Observer = new MutationObserver(() => {
            const convo = document.querySelector('[data-pt-agent-conversation]');
            if (convo?.innerText.includes(marker)) window.__ptU08ForeignResultSeen = true;
          });
          window.__ptU08Observer.observe(document.body, {subtree:true,childList:true,characterData:true});
        """, late_result)
        late_gate.set()
        released_at = now_iso()
        # The fixture's upstream request completed after the change of identity.
        # Observe output after its response was written, before switching back to read A.
        try:
            wait_until(
                lambda: runner.minimum_provider_fixture.server.response_sent.is_set(),
                "real late Provider response transmitted after the actor switch", timeout=35,
            )
            roster_after = runner.station_agent_roster()
            require(roster["agents"] == roster_after["agents"], "The second actor's durable roster changed")
            after = observe_draft(runner, actor_b, b_selected, actor_b_draft, late_result)
            require(not runner.driver.execute_script("return window.__ptU08ForeignResultSeen;"),
                    "Foreign response appeared transiently in the second actor's conversation")
        finally:
            runner.driver.execute_script("window.__ptU08Observer?.disconnect();")
        runner.screenshots["second-actor-after-late-response"] = runner.driver.get_screenshot_as_png()
        runner.dom_evidence["secondActorBeforeAndAfter"] = [before, after]
        runner.station_readback["secondActor"] = {"switch": switch, "roster": roster, "releasedAt": released_at}
    finally:
        late_gate.set()
        runner.step("restore_primary_actor_for_readback_and_cleanup", lambda: (
            runner.switch_topic_isolation_actor(secondary=False)
        ))
    runner.step("reopen_primary_actor_agent", runner.navigate_and_configure)
    runner.station_readback["previousActorCompleted"] = completed(runner, late_turn, late_result)
    runner.select_agent_chat(agent_id)
    select_topic(runner, topic_b)
    wait_until(lambda: visible_conversation(runner, late_result), "late result under its original actor")
    runner.screenshots["original-actor-late-result-reopened"] = runner.driver.get_screenshot_as_png()
    runner.assertions.append({
        "id": "U08-isolation", "status": "pass",
        "detail": "Same Topic/root completed offscreen, B draft survived, and archived bytes reopened. "
                  "A real old-actor response arrived after second-actor sign-in and settled only for A.",
    })
