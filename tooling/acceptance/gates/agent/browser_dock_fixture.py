"""Shared native Browser Dock setup for owned development Topics."""

from __future__ import annotations

from typing import Any

from tooling.acceptance.gates.agent.chat_dashboard_session import ChatDashboardSession
from tooling.acceptance.gates.agent.chat_profile_scenarios import create_profile, prepare_prompt_fixture
from tooling.acceptance.gates.agent.clarification_restore_journey import choose_fixture_model
from tooling.acceptance.gates.agent.native_agent_runner import AgentNativeJourney, require, wait_until


def admit_browser_topic(runner: AgentNativeJourney) -> tuple[str, str]:
    runner.step("sign_in", runner.login)
    runner.step("open_agent", runner.navigate_and_configure)
    runner.dashboard = ChatDashboardSession(runner)
    runner.dashboard.start()
    model = prepare_prompt_fixture(runner)
    runner.harness("reconcileChatSuiteModelProjection")
    agent = runner.step("create_owned_agent", lambda: create_profile(runner))["agentId"]
    runner.select_agent_chat(agent)
    runner.click_visible("[data-pt-agent-session-start]", "create owned Browser Topic")
    choose_fixture_model(runner, model)
    turn = runner.step("admit_original_topic", lambda: send_browser_topic_turn(
        runner, "Prepare an empty test Topic for browser observation.",
    ))
    return agent, turn["conversationId"]


def send_browser_topic_turn(runner: AgentNativeJourney, text: str, *, timeout: int = 35) -> dict[str, Any]:
    prior = (runner.runtime_snapshot().get("operation") or {}).get("turnId")
    runner.set_input_value("[data-pt-agent-composer-input]", text, "owned browser test input")
    runner.click_visible("[data-pt-agent-composer-send]", "send on the native conversation")

    def complete() -> dict[str, Any] | None:
        turn = runner.runtime_snapshot().get("operation") or {}
        return turn if turn.get("status") == "completed" and turn.get("turnId") != prior else None

    return wait_until(complete, "new completed native Turn", timeout=timeout)


def open_browser_tab(runner: AgentNativeJourney, url: str) -> str:
    options = '[data-pt-workbench-rail-item="browser"],[data-pt-workbench-tab="browser"]'
    if not runner.visible_element_state(options):
        runner.click_visible("[data-pt-workbench-add-toggle]", "open workbench tool selection")
        options = '[data-pt-workbench-add="browser"]'
    runner.click_visible(options, "open the real Browser Dock")
    runner.wait_visible_element("[data-pt-browser-start-url]", "new browser address")
    runner.click_visible("[data-pt-browser-start-url]", "focus the Browser address field")
    runner.driver.execute_script("""
      const field = document.querySelector('[data-pt-browser-start-url]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, arguments[0]);
      field.dispatchEvent(new Event('input', {bubbles: true}));
    """, url)
    require(runner.driver.execute_script("""
      const field = document.querySelector('[data-pt-browser-start-url]');
      if (document.activeElement !== field || field.value !== arguments[0]) return false;
      field.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
      return true;
    """, url), "Browser address is not the focused scoped fixture")
    tab = runner.wait_visible_element("[data-pt-browser-tab]", "managed Chromium tab",
                                      attributes=("data-pt-browser-tab",), timeout=25)
    return tab["attributes"]["data-pt-browser-tab"]


def browser_station_sessions(runner: AgentNativeJourney, topic: str) -> list[dict[str, Any]]:
    return runner.harness("getBrowserScreenshotBaseline", {"conversationId": topic})["station"]


def close_browser_tab(
    runner: AgentNativeJourney, topic: str, tab_id: str, *, pending_request: str | None = None,
) -> None:
    if not runner.visible_element_state(f'[data-pt-browser-tab-close="{tab_id}"]'):
        runner.click_visible(
            '[data-pt-workbench-rail-item="browser"],[data-pt-workbench-tab="browser"]',
            "reopen the existing Browser Dock after native refresh",
        )
    runner.click_visible(f'[data-pt-browser-tab-close="{tab_id}"]', "close this owned test tab and session")
    runner.wait_visible_element("[data-pt-browser-start-url]", "owned tab is closed")
    if pending_request:
        def retained_wait() -> bool:
            rows = browser_station_sessions(runner, topic)
            return any(row.get("handoff", {}).get("requestId") == pending_request
                       and row["status"] in (2, "BROWSER_SESSION_STATUS_CLOSED") for row in rows)
        wait_until(retained_wait, "Station retains the original wait after its tab closes", timeout=10)
    else:
        wait_until(lambda: not browser_station_sessions(runner, topic),
                   "Station removed the owned Browser session", timeout=10)
