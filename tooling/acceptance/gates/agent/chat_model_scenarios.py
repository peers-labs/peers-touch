"""Topic-owned composite model selection through the Native composer."""

from __future__ import annotations

import json
from typing import Any

from selenium.webdriver.common.by import By

from tooling.acceptance.drivers.native import NativeKey, NativeModifier
from tooling.acceptance.gates.agent.chat_topic_scenarios import select_topic
from tooling.acceptance.gates.agent.native_agent_runner import (
    AgentNativeJourney, REPO_ROOT, model_capability_config, require, wait_until,
)


def selection(runner: AgentNativeJourney) -> dict[str, str] | None:
    return runner.driver.execute_script(
        """
        const selected = document.querySelector(
          '[data-pt-agent-composer] [data-pt-agent-selected-provider]');
        return selected ? {providerId: selected.dataset.ptAgentSelectedProvider,
                           modelId: selected.dataset.ptAgentSelectedModel} : null;
        """
    )


def open_picker(runner: AgentNativeJourney) -> str:
    labels = json.loads((REPO_ROOT / "packages/locales/en/chat.json").read_text())
    search = f'[data-pt-composer-model-menu] input[placeholder="{labels["chat.model.search"]}"]'
    trigger = "[data-pt-agent-composer] [data-pt-agent-model-picker]"
    runner.wait_visible_element(trigger, "composer model picker")
    def expanded() -> bool:
        return runner.driver.execute_script(
            "return document.querySelector(arguments[0])"
            "?.getAttribute('aria-expanded') === 'true';",
            trigger,
        )
    if not expanded():
        runner.click_visible(trigger, "open composer model picker")

    wait_until(
        lambda: runner.visible_element_state(search) if expanded() else None,
        "open model Provider tree",
    )
    return search


def model_choice_selector(provider_id: str, model_id: str) -> str:
    return (
        '[data-pt-composer-model-menu] '
        f'[data-pt-agent-model-provider={json.dumps(provider_id)}]'
        f'[data-pt-agent-model-id={json.dumps(model_id)}]'
    )


def select_model(runner: AgentNativeJourney, model: dict[str, str]) -> None:
    search = open_picker(runner)
    runner.set_input_value(
        search,
        model["displayName"],
        "Topic override model search",
    )
    runner.click_visible(
        model_choice_selector(model["providerId"], model["modelId"]), "Topic override model",
    )
    wait_until(
        lambda: selection(runner) == {
            "providerId": model["providerId"], "modelId": model["modelId"],
        }, "composite model visible selection",
    )


def inspect_picker(runner: AgentNativeJourney, provider_id: str, model_id: str) -> dict[str, Any]:
    """Exercise the current native menu before the original live-model send."""
    search = open_picker(runner)
    target = model_choice_selector(provider_id, model_id)
    runner.wait_visible_element(target, "configured model in Provider group")
    wait_until(lambda: runner.driver.execute_script("""
      const menu = document.querySelector('[data-pt-composer-model-menu]')?.closest('[role="menu"]');
      return !!menu && !menu.getAnimations({subtree: true}).some(a => a.playState === 'running');
    """), "model menu animation completed")
    observed = runner.driver.execute_script("""
      const choice = document.querySelector(arguments[0]);
      const name = choice?.querySelector('.pt-composer-model__name');
      const menu = choice?.closest('.pt-composer-model-menu');
      if (!name || !menu) return null;
      const r = menu.getBoundingClientRect();
      const n = name.getBoundingClientRect();
      return {name: name.textContent, nameWidth: name.clientWidth, nameScrollWidth: name.scrollWidth,
        nameTop: n.top, nameBottom: n.bottom, top: r.top, bottom: r.bottom,
        width: r.width, height: r.height, left: r.left, right: r.right, viewportWidth: innerWidth};
    """, target)
    require(bool(observed), "Native model menu has no measurable model label")
    runner.dom_evidence["modelPickerGeometry"] = observed
    runner.screenshots["model-picker"] = runner.driver.get_screenshot_as_png()
    require(observed["nameWidth"] >= observed["nameScrollWidth"] - 1,
            f"Configured model name is clipped in the native menu: {observed}")
    require(observed["left"] >= 0 and observed["right"] <= observed["viewportWidth"],
            "Native model menu extends outside the viewport")
    require(observed["nameTop"] >= observed["top"]
            and observed["nameBottom"] <= observed["bottom"],
            "Configured model row is clipped by the native menu")
    runner.set_input_value(search, observed["name"], "search configured live model")
    runner.wait_visible_element(target, "searched live model")
    runner.set_input_value(search, "no-model-matches-this-search", "empty model search")
    require(not runner.visible_element_state(target), "Model search did not filter the catalog")
    runner.click_visible("[data-pt-agent-model-inherit]", "follow account default independently of search")
    runner.wait_visible_element(
        '[data-pt-agent-model-picker][data-pt-agent-model-inherited="true"]',
        "account-default model selection",
    )
    search = open_picker(runner)
    require(runner.driver.find_element(By.CSS_SELECTOR, search).get_attribute("value") == "",
            "Closing the native menu did not reset its search")
    runner.set_input_value(search, observed["name"], "restore configured live model search")
    runner.wait_visible_element(target, "configured live model for original send")
    return {**observed, "search": True, "emptySearch": True, "accountDefault": True, "searchReset": True}


def settings_section(runner: AgentNativeJourney, section: str) -> None:
    runner.click_primary_navigation("settings", "global Settings")
    runner.click_visible('[data-pt-secondary-tab="ai"]', "AI Settings")
    runner.click_visible(f'[data-pt-section-item="{section}"]', f"{section} Settings")


def open_settings_picker(runner: AgentNativeJourney) -> tuple[str, str]:
    trigger = ".pt-model-service-default-select [role=combobox]"
    runner.click_visible(trigger, "default model choices")
    list_id = runner.driver.find_element(By.CSS_SELECTOR, trigger).get_attribute("aria-controls")
    require(bool(list_id), "Settings model selector has no associated option list")
    options = f'[role=listbox][id={json.dumps(list_id)}]'
    search = f'.pt-select-panel:has({options}) input'
    runner.wait_visible_element(search, "Settings model search")
    return options, search


def consumer_model_choices(
    runner: AgentNativeJourney,
) -> list[dict[str, str]]:
    """Read the ordinary user's actual model menu and reject management leakage."""
    settings_section(runner, "models")
    require(runner.driver.execute_script(
        """
        return !document.querySelector('[data-pt-section-item="providers"]')
          && ![...document.querySelectorAll('input')].some(e =>
            e.getClientRects().length
            && /api.?key|base.?url/i.test([e.id,e.placeholder].join(' ')));
        """
    ), "ordinary Settings exposes Provider management")
    options, _ = open_settings_picker(runner)
    choices = wait_until(lambda: runner.driver.execute_script(
        """
        const options = [...document.querySelectorAll(arguments[0])]
          .filter(e => e.getClientRects().length && !e.disabled);
        return options.length ? options.map(e => ({
          providerId: e.dataset.ptModelProvider, modelId: e.dataset.ptModelId,
        })) : null;
        """,
        f"{options} [role=option][data-pt-model-provider][data-pt-model-id]",
    ), "authorized model choices")
    runner.press_native_key(NativeKey.ESCAPE)
    return choices


def settings_default(
    runner: AgentNativeJourney, agent_id: str, fixture: dict[str, str],
) -> dict[str, Any]:
    settings_section(runner, "models")
    require(runner.driver.execute_script(
        """
        return [...document.querySelectorAll('.pt-model-service-default-select')]
          .filter(element => element.getClientRects().length).length;
        """
    ) == 1, "Models Settings exposes more than the global default selector")
    options, search = open_settings_picker(runner)
    runner.set_input_value(search, fixture["displayName"], "Settings default model search")
    runner.click_visible(
        (
            f"{options} [role=option]"
            f'[data-pt-model-provider="{fixture["providerId"]}"]'
            f'[data-pt-model-id="{fixture["modelId"]}"]'
        ),
        "Suite model in Settings default choices",
    )
    expected = {"provider": fixture["providerId"], "model": fixture["modelId"]}
    accepted = wait_until(lambda: (
        value if (value := runner.invoke_readback_command(
            "provider_runtime_default_get",
        )).get("runtimeDefault", {}).get("providerId") == expected["provider"]
        and value["runtimeDefault"].get("modelId") == expected["model"] else None
    ), "Settings default persisted composite reference")
    runner.click_primary_navigation("agent", "Agent workspace")
    runner.select_agent_chat(agent_id)
    runner.click_visible("[data-pt-agent-session-start]", "new default Topic")
    wait_until(lambda: selection(runner) == {
        "providerId": fixture["providerId"], "modelId": fixture["modelId"],
    }, "new Topic projects Settings default")
    return {
        "uiAction": "open global Models Settings, choose default and create a new Topic",
        "receiverAssertion": "one Settings selector owns the default shown by the new composer",
        "stationReadback": accepted,
        "operationIds": ["settings.models.default-only", "composer.settings-default-model"],
    }


def topic_isolation(
    runner: AgentNativeJourney,
    agent_id: str,
    ids: list[str],
    fixture: dict[str, str],
) -> dict[str, Any]:
    """Same model IDs under different Providers must never resolve by ID alone."""
    marker = runner.runtime_manifest["runId"]
    fixture_key = runner.minimum_provider_fixture.api_key
    original_provider = runner.dashboard.api(
        "provider/get", {"provider_id": fixture["providerId"]},
    )
    sibling_name = f"Composite sibling {marker}"
    sibling_id = f"composite-sibling-{marker.lower()}"
    sibling = {
        "providerId": sibling_id, "modelId": fixture["modelId"],
        "displayName": f"Sibling receiver {marker}",
    }
    runner.dashboard.create_fixture(
        sibling_id, sibling_name, original_provider["provider"]["base_url"], fixture_key, {
            "model_id": sibling["modelId"], "display_name": sibling["displayName"],
            "enabled": True, "context_window": 8192,
            "capabilities": model_capability_config({"streaming": True}),
        },
    )
    runner.harness("reconcileChatSuiteModelProjection")
    before = runner.station_agent(agent_id)
    select_topic(runner, ids[0])
    search = open_picker(runner)
    require(
        runner.driver.execute_script(
            """
            return [...document.querySelectorAll('[data-pt-composer-model-menu] .pt-composer-model__provider')]
              .filter(element => element.getClientRects().length).length >= 2;
            """
        ), "composer has no grouped Provider tree",
    )
    runner.set_input_value(search, sibling["displayName"], "model name search")
    runner.wait_visible_element(
        model_choice_selector(sibling["providerId"], sibling["modelId"]), "model search result",
    )
    require(
        runner.visible_element_state(
            model_choice_selector(fixture["providerId"], fixture["modelId"]),
        ) is None,
        "model name search did not filter the unrelated model",
    )
    runner.click_visible(
        model_choice_selector(sibling["providerId"], sibling["modelId"]), "choose sibling model",
    )
    wait_until(
        lambda: selection(runner) == {
            "providerId": sibling_id, "modelId": sibling["modelId"],
        }, "sibling composite override",
    )
    select_topic(runner, ids[1])
    select_model(runner, fixture)
    select_topic(runner, ids[0])
    require(selection(runner) == {
        "providerId": sibling_id, "modelId": sibling["modelId"],
    }, "Topic restoration chose another Provider sharing the model ID")
    request_count = len(runner.minimum_provider_fixture.snapshot())
    composer = runner.driver.find_element(By.CSS_SELECTOR, "[data-pt-agent-composer-input]")
    for modifier in (NativeModifier.SHIFT, NativeModifier.PRIMARY):
        runner.set_input_value("[data-pt-agent-composer-input]", "first", "keyboard draft")
        runner.press_native_key(
            NativeKey.ENTER,
            selector="[data-pt-agent-composer-input]",
            modifiers=(modifier,),
        )
        wait_until(
            lambda: composer.get_attribute("value") == "first\n",
            f"{modifier.value} Enter newline",
        )
        composer.send_keys("second")
        wait_until(
            lambda: composer.get_attribute("value") == "first\nsecond",
            f"{modifier.value} Enter draft continuation",
        )
    require(len(runner.minimum_provider_fixture.snapshot()) == request_count,
            "modified Enter sent a Provider request")
    runner.set_input_value("[data-pt-agent-composer-input]", "", "clear keyboard draft")
    persisted = {}
    for topic_id, expected_provider in ((ids[0], sibling_id), (ids[1], fixture["providerId"])):
        value = runner.invoke_readback_command(
            "agent_conversation_get", {"conversation_id": topic_id},
        )["conversation"]
        require(
            value["provider_id"] == expected_provider
            and value["model_name"] == fixture["modelId"],
            "Station did not persist Topic composite model override",
        )
        persisted[topic_id] = value
    after = runner.station_agent(agent_id)
    require(
        all(after.get(key) == before.get(key) for key in ("provider", "model")),
        "Topic model selection mutated Agent Profile",
    )
    return {
        "uiAction": "search grouped models, select identical model IDs under two Providers, switch Topics and insert modified Enter",
        "receiverAssertion": "each Topic restores its Provider/model pair and modified Enter remains an unsent multiline draft",
        "stationReadback": persisted,
        "operationIds": [
            "composer.provider-model-tree", "composer.provider-model-search",
            "composer.topic-model-override", "composer.topic-model-restore",
            "composer.modified-enter-newline", "topic.model.provider-id-isolation",
        ],
    }


def _assert_availability_draft(
    state: dict[str, Any], expected: dict[str, Any], *, unavailable: bool,
) -> dict[str, Any]:
    """Availability changes cannot replace the saved choice or unsent content."""
    for key in ("selection", "topic", "draft", "resources"):
        require(state[key] == expected[key], f"availability changed saved {key}")
    require(bool(state["draft"]) and bool(state["resources"]),
            "availability proof needs a nonempty draft and uploaded attachment")
    require(state["disabled"] is unavailable and state["ariaDisabled"] == str(unavailable).lower(),
            "Send does not reflect model availability")
    if unavailable:
        require(bool(state["recoveryText"]), "unavailable model has no visible recovery guidance")
    else:
        require(not state["recoveryText"], "restored model still exposes recovery guidance")
    return state


def disable_recovery(
    runner: AgentNativeJourney, agent_id: str, fixture: dict[str, str],
) -> dict[str, Any]:
    """Availability changes must reach Settings, composer and real turn admission."""
    from tooling.acceptance.gates.chat.native_file_picker import select_native_file

    provider_id = fixture["providerId"]
    pair = {"providerId": provider_id, "modelId": fixture["modelId"]}
    composer_selector = "[data-pt-agent-composer-input]"
    runner.select_agent_chat(agent_id)
    runner.click_visible("[data-pt-agent-session-start]", "new availability Topic")
    select_model(runner, fixture)
    topic_id = runner.runtime_snapshot()["currentSessionKey"]
    def draft_state() -> dict[str, Any]:
        state = runner.driver.execute_script(
            """
            const send = document.querySelector('[data-pt-agent-composer-send]');
            const recovery = document.querySelector('[data-pt-agent-model-recovery-text]');
            return {
              draft: document.querySelector('[data-pt-agent-composer-input]')?.value,
              disabled: send?.disabled,
              ariaDisabled: send?.getAttribute('aria-disabled'),
              recoveryText: recovery?.getClientRects().length ? recovery.innerText.trim() : '',
              resources: [...document.querySelectorAll('[data-pt-agent-composer-attachment]')]
                .filter(item => item.getClientRects().length)
                .map(item => ({
                  id: item.dataset.ptAgentComposerAttachment,
                  objectRef: item.dataset.ptAgentComposerAttachmentObjectRef || '',
                  status: item.dataset.ptAgentComposerAttachmentStatus,
                })),
            };
            """
        )
        return {
            **state, "selection": selection(runner),
            "topic": runner.runtime_snapshot()["currentSessionKey"],
        }

    require(not draft_state()["resources"], "new availability Topic has stale attachments")
    source = runner.run_root / "availability-draft.txt"
    draft = f"Availability recovery {runner.runtime_manifest['runId']}"
    source.write_text(draft + "\n")
    select_native_file(
        actor=runner.client["id"], client=runner.tauri_driver,
        sessions=runner.runtime_sessions, runtime_binding=runner.runtime_binding,
        source_path=source, trigger_selector="[data-pt-agent-composer-attachment-choose]",
    )

    def uploaded_resource() -> dict[str, str] | None:
        rows = draft_state()["resources"]
        require(len(rows) <= 1, "availability draft staged multiple attachments")
        if not rows:
            return None
        require(rows[0]["status"] not in {"failed", "rejected"}, "availability attachment upload failed")
        return rows[0] if rows[0]["status"] == "ready" and rows[0]["objectRef"] else None

    retained = wait_until(uploaded_resource, "availability draft attachment ready")
    runner.set_input_value(composer_selector, draft, "availability unsent draft")
    expected = {"selection": pair, "topic": topic_id, "draft": draft, "resources": [retained]}
    request_count = len(runner.minimum_provider_fixture.snapshot())
    observations = {}

    def restored_draft() -> dict[str, Any] | None:
        state = draft_state()
        if state["disabled"] or state["recoveryText"]:
            return None
        return _assert_availability_draft(state, expected, unavailable=False)

    def toggle_model() -> None:
        current = runner.dashboard.api("provider/get", {"provider_id": provider_id})["provider"]
        model = next(value for value in current["models"] if value["id"] == fixture["modelId"])
        runner.dashboard.call("availability", {
            "providerId": provider_id, "modelName": fixture["displayName"],
            "enabled": not model["enabled"],
        })

    def toggle_provider(enabled: bool) -> None:
        runner.dashboard.call("availability", {"providerId": provider_id, "enabled": enabled})

    def assert_removed(kind: str) -> None:
        runner.click_primary_navigation("agent", "return to Chat")
        runner.harness("reconcileChatSuiteModelProjection")
        runner.select_agent_chat(agent_id)
        select_topic(runner, topic_id)
        wait_until(
            lambda: runner.visible_element_state("[data-pt-agent-model-unavailable]"),
            f"{kind} disabled recovery guidance",
        )
        state = _assert_availability_draft(draft_state(), expected, unavailable=True)
        open_picker(runner)
        require(runner.visible_element_state(
            model_choice_selector(fixture["providerId"], fixture["modelId"]),
        ) is None, f"disabled {kind} remains selectable")
        runner.press_native_key(NativeKey.ESCAPE)
        runner.press_native_key(NativeKey.ENTER, selector=composer_selector)
        _assert_availability_draft(draft_state(), expected, unavailable=True)
        require(len(runner.minimum_provider_fixture.snapshot()) == request_count,
                f"disabled {kind} sent a Provider request")
        runner.screenshots[f"availability-{kind}-disabled"] = runner.driver.get_screenshot_as_png()
        observations[kind] = {
            "draftState": state, "providerRequestsAdded": 0,
            "enabled": runner.dashboard.api(
                "provider/get", {"provider_id": provider_id},
            )["provider"]["enabled"],
        }

    toggle_model()
    wait_until(lambda: next(
        item for item in runner.dashboard.api(
            "provider/get", {"provider_id": provider_id},
        )["provider"]["models"] if item["id"] == fixture["modelId"]
    )["enabled"] is False, "disabled model authority")
    assert_removed("model")
    toggle_model()
    wait_until(lambda: next(
        item for item in runner.dashboard.api(
            "provider/get", {"provider_id": provider_id},
        )["provider"]["models"] if item["id"] == fixture["modelId"]
    )["enabled"] is True, "restored model authority")
    runner.harness("reconcileChatSuiteModelProjection")
    runner.click_primary_navigation("agent", "restore Chat")
    runner.select_agent_chat(agent_id)
    select_topic(runner, topic_id)
    observations["modelRestored"] = wait_until(restored_draft, "model restored with original draft")
    toggle_provider(False)
    wait_until(lambda: runner.dashboard.api(
        "provider/get", {"provider_id": provider_id},
    )["provider"]["enabled"] is False, "disabled Provider authority", timeout=30)
    assert_removed("provider")
    toggle_provider(True)
    wait_until(lambda: runner.dashboard.api(
        "provider/get", {"provider_id": provider_id},
    )["provider"]["enabled"] is True, "restored Provider authority")
    runner.harness("reconcileChatSuiteModelProjection")
    runner.click_primary_navigation("agent", "restored Chat")
    runner.select_agent_chat(agent_id)
    select_topic(runner, topic_id)
    observations["providerRestored"] = wait_until(
        restored_draft, "Provider restored with original draft",
    )
    require(len(runner.minimum_provider_fixture.snapshot()) == request_count,
            "restoration sent the unsent draft without a user action")
    runner.press_native_key(NativeKey.ENTER, selector=composer_selector)

    def promoted_topic() -> str | None:
        snapshot = runner.runtime_snapshot()
        key = str(snapshot.get("currentSessionKey") or "")
        operation = snapshot.get("operation") or {}
        require(operation.get("runState") not in {"failed", "cancelled"},
                "restored draft failed before Topic promotion")
        return key if key and not key.startswith("draft:") else None

    conversation_id = wait_until(promoted_topic, "restored draft promotes to persisted Topic")
    completed = wait_until(
        lambda: runner.completed_snapshot(conversation_id), "restored model completes actual draft send",
    )
    requests = runner.minimum_provider_fixture.snapshot()[request_count:]
    require(bool(requests) and all(
        row["authorizationPresent"] and row["model"] == fixture["modelId"] for row in requests
    ), "restored send omitted the authorized original model request")
    runner.wait_visible_element(
        f'[data-pt-agent-message-attachment="{retained["id"]}"]',
        "restored send committed original attachment",
    )
    readback = wait_until(
        lambda: (
            value if retained["id"] in json.dumps(
                value := runner.conversation_readback(conversation_id)
            ) else None
        ), "restored draft persisted with original attachment",
    )
    committed = [
        attachment for message in readback["messages"]
        for attachment in (message.get("attachments") or [])
        if attachment.get("attachment_id") == retained["id"]
    ]
    require(len(committed) == 1 and committed[0].get("object_ref") == retained["objectRef"],
            "restored send replaced the original uploaded attachment")
    require(draft in json.dumps(readback), "restored send lost the unsent text")
    runner.screenshots["availability-restored-send"] = runner.driver.get_screenshot_as_png()
    return {
        "uiAction": "disable and restore model and Provider through Dashboard; open Native Chat",
        "receiverAssertion": "disabled entries leave the picker; saved pair, draft and attachment survive; restored send completes",
        "availability": observations,
        "providerRequests": requests, "stationReadback": readback,
        "completedTurn": completed,
        "operationIds": [
            "dashboard.provider.availability-consumed",
        ],
    }
