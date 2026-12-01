"""U18 Development: exact Topic/default routing, model repair and retained history."""

from __future__ import annotations

import json
import os
from contextlib import ExitStack
from pathlib import Path
from typing import Any

from tooling.acceptance.drivers.native.base import NativeKey
from tooling.acceptance.gates.agent.chat_dashboard_session import ChatDashboardSession
from tooling.acceptance.gates.agent.chat_profile_scenarios import create_profile
from tooling.acceptance.gates.agent.chat_topic_scenarios import select_topic
from tooling.acceptance.gates.agent.clarification_restore_journey import choose_fixture_model
from tooling.acceptance.gates.agent.governed_tool_development import OpenAIProviderFixture, RemoteProviderBridge
from tooling.acceptance.gates.agent.native_agent_runner import AgentNativeJourney, model_capability_config, require, wait_until
from tooling.acceptance.gates.agent.workspace_artifact_journey import (
    _artifact_rows, _sha256, _stage_workspace, _native_file_bytes,
)
from tooling.acceptance.gates.agent.workspace_read_journey import (
    DESKTOP_OWNER, SUCCEEDED, WORKSPACE, reveal_native_message,
)
from tooling.acceptance.gates.agent.workspace_stop_journey import open_partial_artifact, turn_diagnostics


MODEL = "u18-shared-model"
COMPOSER = "[data-pt-agent-composer-input]"
SEND = "[data-pt-agent-composer-send]"


def press_isolated_enter(runner: AgentNativeJourney) -> None:
    """Send a real Enter through the original native runtime's input owner."""
    require(runner.runtime_binding is not None, "Native Enter requires the bound runtime")
    observed = runner.driver.execute_script("""
      const input = document.querySelector(arguments[0]);
      if (!input) return false;
      input.__u18NativeEnter = null;
      input.addEventListener('keydown', event => {
        input.__u18NativeEnter = {key: event.key, trusted: event.isTrusted};
      }, {once: true});
      return true;
    """, COMPOSER)
    require(observed, "The original composer is unavailable for native Enter observation")
    runner.dom_evidence["disabledModelNativeEnter"] = {"class": "runtime-native-input"}
    runner.press_native_key(NativeKey.ENTER, selector=COMPOSER)
    event = wait_until(
        lambda: runner.driver.execute_script(
            "return document.querySelector(arguments[0])?.__u18NativeEnter;", COMPOSER,
        ), "the original composer receives real native Enter", timeout=5,
    )
    require(event == {"key": "Enter", "trusted": True}, "Native Enter was not delivered as trusted input")
    runner.driver.execute_async_script("""
      const done = arguments[arguments.length - 1];
      requestAnimationFrame(() => requestAnimationFrame(() => done(true)));
    """)
    runner.dom_evidence["disabledModelNativeEnter"]["event"] = event


def prepare_connection(
    runner: AgentNativeJourney, stack: ExitStack, label: str,
) -> tuple[dict[str, str], OpenAIProviderFixture]:
    run = runner.runtime_manifest["runId"]
    display = f"U18 endpoint {label} {run}"
    provider_id = f"u18-{label.lower()}-{run}"
    provider = OpenAIProviderFixture(
        tool_name="local_file_write", expected_tool_result="after_hash",
        terminal_only=True, terminal_content=f"Response from {display}",
    )
    stack.callback(provider.stop)
    provider.start()
    bridge = RemoteProviderBridge(
        runner.profile_env["PT_STATION_DEPLOY_ENV"], artifact_prefix=f"u18-model-{label.lower()}",
    )

    def close_bridge() -> None:
        audit = bridge.stop()
        runner.station_readback.setdefault("endpointTeardown", {})[label] = audit
        require(audit.get("status") == "clean", f"U18 endpoint {label} bridge retained resources")

    stack.callback(close_bridge)
    endpoint = bridge.start(provider.port, run)
    runner.dashboard.create_fixture(provider_id, display, endpoint, provider.api_key, {
        "model_id": MODEL, "display_name": display, "enabled": True, "context_window": 8192,
        "capabilities": model_capability_config({"streaming": True, "native-tools": True}),
    })
    return {"providerId": provider_id, "modelId": MODEL, "displayName": display}, provider


def conversation(runner: AgentNativeJourney, topic_id: str) -> dict[str, Any]:
    return runner.invoke_readback_command(
        "agent_conversation_get", {"conversation_id": topic_id},
    )["conversation"]


def ensure_choice(runner: AgentNativeJourney, topic_id: str, provider_id: str) -> dict[str, Any]:
    return wait_until(
        lambda: (
            row if (row := conversation(runner, topic_id)).get("provider_id") == provider_id
            and row.get("model_name") == MODEL else None
        ),
        "Station Topic stores the exact Provider and shared model ID",
        timeout=12,
    )


def observe_send(
    runner: AgentNativeJourney, providers: dict[str, OpenAIProviderFixture], label: str,
    preserved_prompt: str | None = None,
) -> tuple[dict[str, Any], dict[str, list[dict[str, Any]]], str]:
    before = {key: len(provider.snapshot()) for key, provider in providers.items()}
    previous = (runner.runtime_snapshot().get("operation") or {}).get("id")
    prompt = preserved_prompt or f"Model scope {label} {runner.runtime_manifest['runId']}."
    runner.set_input_value(COMPOSER, prompt, "enter the unique model scope probe")
    runner.click_visible(SEND, f"send {label} through the native composer")

    def new_terminal() -> dict[str, Any] | None:
        state = runner.runtime_snapshot()
        op = state.get("operation") or {}
        return state if op.get("id") and op["id"] != previous and op.get("runState") in {
            "completed", "failed", "cancelled", "interrupted",
        } else None

    state = wait_until(new_terminal, f"native send settled: {label}", timeout=45)
    requests = {
        key: [row for row in provider.snapshot()[before[key]:] if row["stream"] and not row["followUpRequest"]]
        for key, provider in providers.items()
    }
    runner.journey_evidence.setdefault("observations", {})[label] = {
        "operation": state["operation"], "assistant": state["assistant"], "endpointRequests": requests,
    }
    return state, requests, prompt


def successful_turn(
    runner: AgentNativeJourney, providers: dict[str, OpenAIProviderFixture],
    fixture: dict[str, str], expected: str, label: str,
    preserved_prompt: str | None = None,
) -> tuple[str, dict[str, Any]]:
    state, requests, prompt = observe_send(runner, providers, label, preserved_prompt)
    op = state["operation"]
    topic_id = state["currentSessionKey"]
    content = providers[expected].server.terminal_content
    require(
        op["runState"] == "completed" and op["conversationId"] == topic_id and op["turnId"]
        and state["assistant"]["content"].strip() == content,
        f"Expected the real response from endpoint {expected} for {label}",
    )
    require(
        len(requests[expected]) == 1
        and all(not calls for key, calls in requests.items() if key != expected)
        and requests[expected][0]["authorizationPresent"] and requests[expected][0]["model"] == MODEL,
        f"{label} did not route one authenticated streaming request to endpoint {expected}",
    )
    visible = wait_until(
        lambda: reveal_native_message(
            runner, f'[data-pt-agent-ordered-reading="{op["turnId"]}"]',
        ),
        f"scroll to the original completed Turn: {label}", timeout=15,
    )
    runner.dom_evidence.setdefault("routedResponseVisibility", {})[label] = visible
    visible_text = wait_until(
        lambda: runner.driver.execute_script("""
          const [turnId, expected] = arguments;
          const root = [...document.querySelectorAll('[data-pt-agent-ordered-reading]')]
            .find(node => node.dataset.ptAgentOrderedReading === turnId);
          const rows = root ? [...root.querySelectorAll('[data-pt-agent-ordered-reading-kind="text"]')] : [];
          const text = rows.filter(node => node.getClientRects().length > 0)
            .map(node => node.innerText).join('\\n').trim();
          return text === expected ? text : null;
        """, op["turnId"], content),
        f"original Turn's ordered response is visibly rendered: {label}", timeout=15,
    )
    runner.dom_evidence.setdefault("routedResponses", {})[label] = visible_text
    history = runner.conversation_readback(topic_id)["messages"]
    messages = [row for row in history if row["turnId"] == op["turnId"]]
    replay = turn_diagnostics(runner, op)
    attempts = replay["attempts"]
    saved = {"messages": messages, "replay": replay, "operation": op}
    runner.station_readback.setdefault("turns", {})[label] = saved
    require(
        [(row["role"], row["content"].strip()) for row in messages] == [
            ("user", prompt), ("assistant", content),
        ] and replay["status"] == 11 and len(attempts) == 1
        and attempts[0]["runtimeSnapshot"]["providerId"] == fixture["providerId"]
        and attempts[0]["runtimeSnapshot"]["modelId"] == MODEL,
        f"Station did not persist the exact routed turn for {label}",
    )
    return topic_id, saved


def follow_default(runner: AgentNativeJourney) -> None:
    runner.click_visible("[data-pt-agent-model-picker]", "open Topic model selection")
    runner.click_visible("[data-pt-agent-model-inherit]", "follow the actual account default")
    runner.wait_visible_element(
        '[data-pt-agent-model-picker][data-pt-agent-model-inherited="true"]',
        "Topic visibly inherits the account default",
    )


def set_account_default(runner: AgentNativeJourney, fixture: dict[str, str]) -> dict[str, Any]:
    runner.click_primary_navigation("settings", "open the actual account model Settings")
    runner.click_visible('[data-settings-group="ai"]', "AI Settings group")
    runner.click_visible('[data-settings-section="models"]', "account model Settings section")
    picker = ".pt-model-service-default-select [role=combobox]"
    runner.click_visible(picker, "choose the account default through Settings")
    runner.click_visible(
        f'[data-pt-model-provider="{fixture["providerId"]}"][data-pt-model-id="{MODEL}"]',
        "select the exact account Provider/model",
    )
    selected = wait_until(
        lambda: row if (
            (row := runner.invoke_readback_command("provider_runtime_default_get")["runtimeDefault"])
            .get("providerId") == fixture["providerId"] and row.get("modelId") == MODEL
        ) else None,
        "Station persists the account default selected in Settings", timeout=15,
    )
    runner.screenshots[f'account-default-{fixture["providerId"].split("-")[1]}'] = runner.driver.get_screenshot_as_png()
    runner.click_primary_navigation("agent", "return from account Settings to the actual Agent workbench")
    return selected


def ensure_inherited(runner: AgentNativeJourney, topic_id: str) -> dict[str, Any]:
    return wait_until(
        lambda: row if not (
            (row := conversation(runner, topic_id)).get("provider_id") or row.get("model_name")
        ) else None,
        "Station keeps both Topic override fields empty", timeout=12,
    )


def set_model_enabled(runner: AgentNativeJourney, fixture: dict[str, str], enabled: bool) -> None:
    models = runner.dashboard.api("model/list", {"provider_id": fixture["providerId"]})["models"]
    runner.station_readback.setdefault("modelManagementReads", []).append(models)
    matches = [row for row in models if row.get("model_id") == MODEL and row.get("provider_id") == fixture["providerId"]]
    require(len(matches) == 1, "Exact owned Provider/model management identity is unavailable")
    model = matches[0]
    require(int(model.get("version") or 0) > 0, "Owned fixture model has no observed management revision")
    runner.station_readback.setdefault("modelToggles", []).append({
        "providerId": fixture["providerId"], "before": model, "enabled": enabled,
    })
    runner.dashboard.api("model/update", {
        "provider_id": fixture["providerId"], "model_id": MODEL,
        "version": model["version"], "enabled": enabled,
    })
    runner.harness("reconcileChatSuiteModelProjection")


def prepare_retained_workspace(runner: AgentNativeJourney, agent_id: str) -> tuple[Path, dict[str, Any]]:
    workspace = runner.run_root / "u18-workspace"
    workspace.mkdir()
    workspace = _stage_workspace(runner, workspace)
    device = runner.harness("getFoundationCapabilitySessions", timeout=195)["selectedStationSession"]
    require(device.get("ptid") == runner.actor_ptid and device.get("device_id"),
            "U18 retained output requires the original registered Desktop device")
    bindings = runner.harness("prepareWorkspaceArtifactFixture", {"agentId": agent_id})
    require({row["capabilityId"]: row["approvalPolicy"] for row in bindings} == {
        "filesystem.read": 3, "filesystem.write": 3,
    } and all(row["agentId"] == agent_id and row["enabled"] for row in bindings),
        "Retained-output fixture must only bind the original owned Agent")
    runner.invoke_readback_command("agent_workspace_add_directory", {"path": str(workspace)})
    runner.invoke_readback_command("agent_workspace_activate", {"locator": None})
    runner.click_visible(WORKSPACE, "select the owned retained-output workspace")
    runner.click_visible(f'[title="{workspace}"]', "activate the original fixture directory")
    runner.wait_visible_element(
        f'{WORKSPACE}[title="{workspace}"][aria-expanded="false"]:not(:has(.lucide-loader-circle))',
        "retained-output workspace activation committed",
    )
    return workspace, device


def create_retained_artifact(
    runner: AgentNativeJourney, providers: dict[str, OpenAIProviderFixture],
    workspace: Path, device: dict[str, Any],
) -> dict[str, Any]:
    body = f"# Retained U18 output\nSource {runner.runtime_manifest['runId']}\n".encode()
    server = providers["A"].server
    server.tool_arguments = {"path": "summary.md", "content": body.decode()}
    server.expected_tool_result = "after_hash"
    server.terminal_only = False
    try:
        state, requests, _ = observe_send(runner, providers, "original-file-before-model-switch")
    finally:
        server.terminal_only = True
    op = state["operation"]
    replay = turn_diagnostics(runner, op)
    runner.station_readback["originalFileTurn"] = replay
    calls = replay.get("toolCalls") or []
    require(op["runState"] == "completed" and len(requests["A"]) == 2 and not requests["B"]
            and all(row["authorizationPresent"] and row["model"] == MODEL for row in requests["A"])
            and len(calls) == 1, "The original endpoint did not settle one real file write")
    call = calls[0]
    require(call["toolName"] == "local_file_write" and call["status"] == SUCCEEDED
            and call["executionOwner"] == DESKTOP_OWNER and call["targetDeviceId"] == device["device_id"]
            and call.get("sideEffectReceiptId") and call.get("dispatchCommittedAt")
            and _native_file_bytes(runner, workspace / "summary.md") == body
            and json.loads(call["result"])["output"]["after_hash"] == _sha256(body),
            "Original file bytes do not match the owned successful receipt")
    before = open_partial_artifact(runner, op, call, body, wait_until, require, phase="before-model-switch")
    saved = {
        "operation": op, "replay": replay, "call": call, "before": before,
        "messages": runner.conversation_readback(op["conversationId"])["messages"],
    }
    runner.station_readback["originalFile"] = saved
    runner.workspace_downloads["original-u18-summary.md"] = body
    runner.click_visible('[data-pt-agent-portal-close]', "close original file details before model switching")
    return saved


def check_topic_switch(
    runner: AgentNativeJourney, agent_id: str,
    fixtures: dict[str, dict[str, str]], providers: dict[str, OpenAIProviderFixture],
) -> None:
    runner.click_visible("[data-pt-agent-profile-back]", "return from the created Profile to its workbench")
    workspace, device = prepare_retained_workspace(runner, agent_id)
    default_a = set_account_default(runner, fixtures["A"])
    runner.station_readback["accountDefaultA"] = default_a
    runner.select_agent_chat(agent_id)
    runner.click_visible("[data-pt-agent-session-start]", "new inherited Topic for endpoint A")
    follow_default(runner)
    topic_a, original = successful_turn(runner, providers, fixtures["A"], "A", "inherited-a-1")
    successful_turn(runner, providers, fixtures["A"], "A", "inherited-a-2")
    runner.station_readback["originalTopicChoice"] = ensure_inherited(runner, topic_a)
    runner.screenshots["fresh-topic-a"] = runner.driver.get_screenshot_as_png()
    original_file = create_retained_artifact(runner, providers, workspace, device)

    runner.click_visible("[data-pt-agent-session-start]", "separate Topic with an explicit endpoint B override")
    choose_fixture_model(runner, fixtures["B"])
    topic_b, _ = successful_turn(runner, providers, fixtures["B"], "B", "explicit-b-1")
    successful_turn(runner, providers, fixtures["B"], "B", "explicit-b-2")
    require(topic_a != topic_b, "Explicit Topic reused the inherited Topic")
    ensure_choice(runner, topic_b, fixtures["B"]["providerId"])
    runner.screenshots["fresh-topic-b"] = runner.driver.get_screenshot_as_png()

    select_topic(runner, topic_a)
    choose_fixture_model(runner, fixtures["B"])
    ensure_choice(runner, topic_a, fixtures["B"]["providerId"])
    for key in ("A", "B"):
        provider = runner.dashboard.api("provider/get", {"provider_id": fixtures[key]["providerId"]})["provider"]
        require(provider["enabled"] and any(row["id"] == MODEL and row["enabled"] for row in provider["models"]),
                f"The {key} catalogue tuple must still be enabled during the switch")
    for label in ("switch-a-to-b-1", "switch-a-to-b-2"):
        routed_topic, _ = successful_turn(runner, providers, fixtures["B"], "B", label)
        require(routed_topic == topic_a, "Model switch created another Topic")
    runner.screenshots["existing-topic-switch"] = runner.driver.get_screenshot_as_png()

    # Today's default changes both inherited Topics and explicitly cleared
    # overrides, while the other Topic's complete override remains pinned.
    runner.station_readback["accountDefaultB"] = set_account_default(runner, fixtures["B"])
    runner.select_agent_chat(agent_id)
    select_topic(runner, topic_b)
    for label in ("explicit-b-after-default-b-1", "explicit-b-after-default-b-2"):
        successful_turn(runner, providers, fixtures["B"], "B", label)
    runner.station_readback["accountDefaultLatestA"] = set_account_default(runner, fixtures["A"])
    runner.select_agent_chat(agent_id)
    select_topic(runner, topic_b)
    for label in ("explicit-b-after-default-a-1", "explicit-b-after-default-a-2"):
        successful_turn(runner, providers, fixtures["B"], "B", label)
    select_topic(runner, topic_a)
    follow_default(runner)
    ensure_inherited(runner, topic_a)
    for label in ("cleared-to-latest-default-a-1", "cleared-to-latest-default-a-2"):
        routed_topic, _ = successful_turn(runner, providers, fixtures["A"], "A", label)
        require(routed_topic == topic_a, "Clearing an override created another Topic")
    runner.station_readback["changedInheritedDefaultB"] = set_account_default(runner, fixtures["B"])
    runner.select_agent_chat(agent_id)
    select_topic(runner, topic_a)
    for label in ("inherited-default-b-1", "inherited-default-b-2"):
        successful_turn(runner, providers, fixtures["B"], "B", label)
    ensure_inherited(runner, topic_a)
    runner.screenshots["following-latest-default"] = runner.driver.get_screenshot_as_png()

    choose_fixture_model(runner, fixtures["B"])
    ensure_choice(runner, topic_a, fixtures["B"]["providerId"])
    set_model_enabled(runner, fixtures["B"], False)
    retained_draft = f"Preserved disabled-model draft {runner.runtime_manifest['runId']}"
    runner.set_input_value(COMPOSER, retained_draft, "keep the exact input while the selected model is disabled")
    before_counts = {key: len(provider.snapshot()) for key, provider in providers.items()}
    before_messages = runner.conversation_readback(topic_a)["messages"]
    reason = runner.wait_visible_element("[data-pt-agent-model-unavailable]", "specific model-unavailable reason")
    disabled = runner.driver.execute_script("return document.querySelector(arguments[0])?.disabled;", SEND)
    require(disabled is True, "An unavailable override silently selected a different model")
    # Keyboard uses the same original send owner and must reject before admission.
    press_isolated_enter(runner)
    runner.dom_evidence["disabledSelection"] = {
        "reason": reason, "disabled": disabled,
        "draft": runner.driver.execute_script("return document.querySelector(arguments[0])?.value;", COMPOSER),
    }
    require(runner.dom_evidence["disabledSelection"]["draft"] == retained_draft
            and runner.conversation_readback(topic_a)["messages"] == before_messages
            and all(len(provider.snapshot()) == before_counts[key] for key, provider in providers.items()),
            "Disabled selection altered the input/history or dispatched another model")
    runner.screenshots["disabled-override-preserved-draft"] = runner.driver.get_screenshot_as_png()
    choose_fixture_model(runner, fixtures["A"])
    require(runner.driver.execute_script("return document.querySelector(arguments[0])?.value;", COMPOSER) == retained_draft,
            "Explicit repair discarded the editable draft")
    for label in ("explicit-repair-a-1", "explicit-repair-a-2"):
        successful_turn(runner, providers, fixtures["A"], "A", label,
                        retained_draft if label.endswith("-1") else None)
    set_model_enabled(runner, fixtures["B"], True)

    replay = turn_diagnostics(runner, original["operation"])
    old_facts, now_facts = (
        {key: value for key, value in row.items() if key != "generatedAt"}
        for row in (original["replay"], replay)
    )
    require(now_facts == old_facts, "Model changes altered the original Turn's snapshot, usage or event history")
    now = runner.conversation_readback(topic_a)["messages"]
    require([item for item in now if item["turnId"] == original["operation"]["turnId"]] == original["messages"],
            "Model changes altered the old persisted dialogue")
    runner.station_readback["originalTurnAfterAllChanges"] = replay
    file_replay = turn_diagnostics(runner, original_file["operation"])
    require({key: value for key, value in file_replay.items() if key != "generatedAt"} == {
        key: value for key, value in original_file["replay"].items() if key != "generatedAt"
    }, "Model changes mutated the original file Turn's receipt, usage or snapshot")
    file_turn_id = original_file["operation"]["turnId"]
    require([row for row in now if row["turnId"] == file_turn_id] == [
        row for row in original_file["messages"] if row["turnId"] == file_turn_id
    ] and _artifact_rows(runner, original_file["operation"]) == [original_file["before"]["artifact"]],
        "Model changes altered the original file messages or exact artifact identity")
    # The original file precedes the subsequent model probes. Scroll the real
    # virtualized transcript back to its beginning before opening that row.
    runner.driver.execute_async_script("""
      const done = arguments[arguments.length - 1];
      let parent = document.querySelector('[data-pt-agent-message-id]')?.parentElement;
      while (parent && getComputedStyle(parent).overflowY !== 'auto') parent = parent.parentElement;
      if (!parent) { done(false); return; }
      parent.scrollTop = 0;
      requestAnimationFrame(() => requestAnimationFrame(() => done(true)));
    """)
    after_file = open_partial_artifact(
        runner, original_file["operation"], original_file["call"],
        runner.workspace_downloads["original-u18-summary.md"], wait_until, require, phase="after-model-switch",
    )
    require(after_file == original_file["before"],
            "The same original file could not be opened with unchanged bytes after model switching")
    runner.station_readback["originalFileAfterAllChanges"] = {"replay": file_replay, "opened": after_file}
    runner.screenshots["model-repair-and-retained-history"] = runner.driver.get_screenshot_as_png()
    runner.assertions.extend([
        {"id": "U18-native-account-default-inheritance", "status": "pass"},
        {"id": "U18-native-existing-topic-consecutive-model-switch", "status": "pass"},
        {"id": "U18-native-disabled-override-preserves-draft-and-explicit-repair", "status": "pass"},
        {"id": "U18-native-original-history-and-usage-retained", "status": "pass"},
        {"id": "U18-native-original-file-artifact-and-bytes-retained", "status": "pass"},
    ])


def run_topic_model_scope(runner: AgentNativeJourney) -> None:
    runner.step("login", runner.login)
    runner.step("open_agent", runner.navigate_and_configure)
    runner.dashboard = ChatDashboardSession(runner)
    runner.dashboard.start()
    # The selected Gate's reviewed existing principal is the disposable charlie
    # fixture. Its empty initial choice may be restored through the original CAS;
    # a retained revision is audit history, not a fabricated missing row.
    from tooling.acceptance.provisioners.home_station import ACTOR_ACCOUNTS
    require(runner.email == ACTOR_ACCOUNTS["charlie"],
            "U18 account-default writes require the selected disposable charlie fixture")
    before = runner.invoke_readback_command("provider_runtime_default_get")["runtimeDefault"]
    stale_owned_provider = os.environ.get("PT_U18_STALE_DEFAULT_PROVIDER")
    if stale_owned_provider:
        require(before.get("providerId") == stale_owned_provider and before.get("modelId") == MODEL,
                "Previous U18 fixture default differs from the explicitly selected cleanup target")
        runner.station_readback["previousOwnedFixtureDefault"] = before
        runner.invoke_readback_command("provider_runtime_default_set", {
            "provider_id": "", "model_id": "", "expected_revision": before["revision"],
        })
        before = runner.invoke_readback_command("provider_runtime_default_get")["runtimeDefault"]
        require(not before.get("providerId") and not before.get("modelId"),
                "Previous owned U18 default was not cleared through its original CAS")
    runner.station_readback["runtimeDefaultBefore"] = before
    with ExitStack() as resources:
        fixtures, providers = {}, {}
        for key in ("A", "B"):
            fixtures[key], providers[key] = runner.step(
                f"create_owned_endpoint_{key.lower()}",
                lambda: prepare_connection(runner, resources, key),
            )
        models = runner.harness("reconcileChatSuiteModelProjection")
        for fixture in fixtures.values():
            row = {"providerId": fixture["providerId"], "modelId": MODEL, "enabled": True}
            require(row in models["authorityModels"] and row in models["storeModels"],
                    "Both shared model IDs must resolve under their own Provider")
        agent_id = runner.step("create_owned_agent", lambda: create_profile(runner))["agentId"]
        try:
            runner.step("verify_actual_topic_routing", lambda: check_topic_switch(runner, agent_id, fixtures, providers))
        finally:
            current = runner.invoke_readback_command("provider_runtime_default_get")["runtimeDefault"]
            if (current.get("providerId"), current.get("modelId")) != (before.get("providerId"), before.get("modelId")):
                owned_providers = {fixture["providerId"] for fixture in fixtures.values()}
                require(current.get("providerId") in owned_providers,
                        "Account default changed outside this Suite; restoration refused")
                runner.invoke_readback_command("provider_runtime_default_set", {
                    "provider_id": before.get("providerId") or "",
                    "model_id": before.get("modelId") or "",
                    "expected_revision": current["revision"],
                })
            after = runner.invoke_readback_command("provider_runtime_default_get")["runtimeDefault"]
            runner.station_readback["runtimeDefaultAfter"] = after
            require((after.get("providerId"), after.get("modelId")) == (before.get("providerId"), before.get("modelId")),
                    "U18 did not restore the disposable fixture's original account model choice")
