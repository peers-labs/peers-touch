"""U13 Development journey for a real 429 and an explicit same-Turn retry."""

from __future__ import annotations

import json
import os
import re
import secrets
import time
from pathlib import Path
from typing import Any

from tooling.acceptance.gates.agent.chat_dashboard_session import ChatDashboardSession
from tooling.acceptance.gates.agent.chat_profile_scenarios import create_profile, prepare_prompt_fixture
from tooling.acceptance.gates.agent.clarification_restore_journey import choose_fixture_model
from tooling.acceptance.gates.agent.chat_topic_scenarios import select_topic
from tooling.acceptance.gates.agent.native_agent_runner import AgentNativeJourney, require, wait_until
from tooling.acceptance.gates.agent.workspace_stop_journey import turn_diagnostics


def visible_retry_reading(runner: AgentNativeJourney, turn_id: str, expected: str) -> dict[str, Any]:
    return runner.driver.execute_script("""
        const root = [...document.querySelectorAll('[data-pt-agent-ordered-reading]')]
          .find(node => node.dataset.ptAgentOrderedReading === arguments[0] && node.getClientRects().length);
        const rows = root ? [...root.querySelectorAll('[data-pt-agent-ordered-reading-kind="text"]')]
          .filter(node => node.getClientRects().length).map(node => node.innerText) : [];
        return {
          visible: !!root,
          phase: root?.dataset.ptAgentOrderedReadingState ?? null,
          attemptId: root?.dataset.ptAgentOrderedReadingAttempt ?? null,
          rows,
          answerVisible: rows.join('').trim() === arguments[1],
        };
    """, turn_id, expected)


def verify_credential_dashboard_entry(
    runner: AgentNativeJourney, fixture: dict[str, str],
) -> None:
    """Observe the real OS browser action; never replace open_external_url."""
    receipt_name = os.environ.get("PT_U13_DASHBOARD_BROWSER_RECEIPT", "")
    if not receipt_name:
        return
    receipt = Path(receipt_name)
    require(not receipt.exists(), "Dashboard browser receipt must be new for this run")
    runner.click_visible("[data-pt-agent-session-start]", "new credential configuration Topic")
    choose_fixture_model(runner, fixture)
    prompt = f"Keep the input when a credential is missing {runner.runtime_manifest['runId']}."
    runner.set_input_value("[data-pt-agent-composer-input]", prompt, "credential configuration input")
    status = runner.dashboard.api("credential/status", {"provider_id": fixture["providerId"]})["status"]
    runner.dashboard.api("credential/delete", {
        "provider_id": fixture["providerId"], "version": status["version"],
    })
    try:
        before = runner.minimum_provider_fixture.snapshot()
        runner.click_visible("[data-pt-agent-composer-send]", "submit with the missing credential")
        recovery = '[data-pt-agent-message-error-recovery="configure-credential"]'
        runner.wait_visible_element(recovery, "credential Dashboard recovery action")
        runner.screenshots["credential-dashboard-action"] = runner.driver.get_screenshot_as_png()
        runner.click_visible(recovery, "open the bound Station's Dashboard in the actual OS browser")
        observation = wait_until(
            lambda: json.loads(receipt.read_text()) if receipt.exists() else None,
            "actual browser renders Dashboard administrator login", timeout=25,
        )
        runner.journey_evidence["credentialDashboardEntry"] = observation
        runner.screenshots["credential-dashboard-login"] = Path(observation["screenshotPath"]).read_bytes()
        require(observation["requestedUrl"] == f"{runner.station_url.rstrip('/')}/dashboard/#ai"
                and observation["actualUrl"] == observation["requestedUrl"]
                and observation["httpStatus"] == 200 and observation["usernameVisible"]
                and observation["administratorNotice"],
                "Credential recovery opened a wrong destination or bypassed administrator login")
        require(runner.minimum_provider_fixture.snapshot() == before,
                "Missing credential or opening Dashboard dispatched a Provider request")
        runner.dom_evidence["credentialDashboardFeedback"] = runner.visible_element_state(
            '.pt-toast[data-tone="success"]',
        )
        runner.assertions.append({"id": "U13-credential-opens-bound-dashboard", "status": "pass"})
    finally:
        runner.dashboard.api("credential/set", {
            "provider_id": fixture["providerId"], "api_key": runner.minimum_provider_fixture.server.api_key,
        })


def replace_expired_credential(
    runner: AgentNativeJourney, agent_id: str, fixture: dict[str, str],
) -> None:
    provider = runner.minimum_provider_fixture
    provider.server.reject_invalid_credentials_with_401 = True
    new_key = secrets.token_urlsafe(32)
    provider.server.api_key = new_key
    provider.server.terminal_content = f"Credential restored {runner.runtime_manifest['runId']}"
    runner.click_visible("[data-pt-agent-session-start]", "new credential recovery Topic")
    choose_fixture_model(runner, fixture)
    prompt = f"Keep the original input across credential repair {runner.runtime_manifest['runId']}."
    runner.set_input_value("[data-pt-agent-composer-input]", prompt, "original credential recovery input")
    before_send = len(provider.snapshot())
    runner.click_visible("[data-pt-agent-composer-send]", "send one request with the now-expired credential")

    def failed() -> dict[str, Any] | None:
        s = runner.runtime_snapshot()
        return s if (s.get("operation") or {}).get("runState") == "failed" and (s.get("assistant") or {}).get("error") else None

    operation = wait_until(failed, "real 401 reaches the original Desktop Turn", timeout=40)["operation"]
    conversation_id, turn_id = operation["conversationId"], operation["turnId"]
    history = runner.conversation_readback(conversation_id)["messages"]
    original = next(row for row in history if row["role"] == "user")
    assistant = next(row for row in history if row["role"] == "assistant")
    diagnostics = turn_diagnostics(runner, operation)
    expired = [r for r in provider.snapshot()[before_send:] if not r["followUpRequest"]]
    runner.station_readback["beforeRepair"] = {
        "diagnostics": diagnostics, "messages": history, "requests": expired,
    }
    require(0 < len(expired) <= 3 and all(not r["authorizationPresent"] for r in expired)
            and diagnostics["status"] == 12 and not diagnostics["toolCalls"]
            and original["content"] == prompt and original["turnId"] == turn_id,
            "Expired credential must produce bounded actual auth failures and preserve the original input")
    runner.screenshots["expired-provider-credential"] = runner.driver.get_screenshot_as_png()
    admin_screenshot = runner.run_root / "dashboard-credential-saved.png"
    rotation = runner.dashboard.call("replace-fixture-credential", {
        "providerId": fixture["providerId"], "key": new_key, "screenshotPath": str(admin_screenshot),
    })
    require(rotation["providerId"] == fixture["providerId"], "Dashboard changed another Provider")
    runner.screenshots["dashboard-credential-saved"] = admin_screenshot.read_bytes()
    runner.journey_evidence["repairRevision"] = rotation
    runner.navigate_and_configure()
    runner.select_agent_chat(agent_id)
    select_topic(runner, conversation_id)
    retry = f'[data-pt-agent-message-id="{assistant["messageId"]}"] [data-pt-message-action="retry"]'
    before_retry = len(provider.snapshot())
    runner.click_visible(retry, "retry the original failed reply")

    def recovered() -> dict[str, Any] | None:
        s = runner.runtime_snapshot()
        current = s.get("operation") or {}
        runner.dom_evidence["retryAfterRepair"] = {
            "operation": current,
            "assistantError": (s.get("assistant") or {}).get("error"),
            "runtimeRebindOffered": bool(runner.visible_element_state(
                '[data-pt-agent-message-error-recovery="rebind-runtime"]',
            )),
        }
        reading = visible_retry_reading(runner, turn_id, provider.server.terminal_content)
        runner.dom_evidence["credentialRetryReading"] = reading
        return s if current.get("runState") == "completed" and (
            s.get("assistant") or {}
        ).get("content") == provider.server.terminal_content and (
            reading["phase"] == "ready" and reading["answerVisible"]
        ) else None

    try:
        final = wait_until(recovered, "original Turn succeeds with the repaired credential", timeout=15)
    except Exception:
        runner.journey_evidence["providerAfterRepair"] = provider.snapshot()[before_retry:]
        runner.station_readback["oldTurnAfterRepair"] = runner.conversation_readback(conversation_id)
        runner.station_readback["credentialRetryReadingDiagnostics"] = runner.harness(
            "getWorkspaceOrderReadingDiagnostics", {"conversationId": conversation_id, "turnId": turn_id},
        )
        try:
            runner.station_readback["oldTurnTraceAfterRepair"] = runner.invoke_readback_command(
                "agent_turn_trace_get", {"turn_id": turn_id},
            )
        except Exception as error:
            runner.station_readback["oldTurnTraceAfterRepair"] = {"readbackError": str(error)}
        runner.screenshots["original-turn-after-repair"] = runner.driver.get_screenshot_as_png()
        # Positive control: prove the newly saved key really works, without
        # counting a new Topic as recovery of the original Turn.
        runner.click_visible("[data-pt-agent-session-start]", "separate positive-control Topic")
        choose_fixture_model(runner, fixture)
        runner.set_input_value("[data-pt-agent-composer-input]",
                               f"New Topic credential control {runner.runtime_manifest['runId']}.",
                               "separate control input")
        control_before = len(provider.snapshot())
        runner.click_visible("[data-pt-agent-composer-send]", "verify repaired connection in a separate Topic")
        control = wait_until(lambda: runner.runtime_snapshot()
                             if runner.driver.execute_script("""
          return [...document.querySelectorAll('[data-pt-agent-message="assistant"]')]
            .some(row => row.getClientRects().length && row.innerText.includes(arguments[0]));
        """, provider.server.terminal_content) else None,
                             "new Topic's real result with the repaired credential", timeout=25)
        control_calls = [row for row in provider.snapshot()[control_before:]
                         if row["stream"] and not row["followUpRequest"]]
        require(control["currentSessionKey"] != conversation_id and len(control_calls) == 1
                and control_calls[0]["authorizationPresent"], "Control did not use the same repaired connection")
        runner.journey_evidence["freshTopicControl"] = {
            "topicId": control["currentSessionKey"], "requests": control_calls,
        }
        runner.screenshots["fresh-topic-after-repair"] = runner.driver.get_screenshot_as_png()
        raise
    else:
        runner.journey_evidence["providerAfterRepair"] = provider.snapshot()[before_retry:]
    history = runner.conversation_readback(conversation_id)["messages"]
    diagnostics = turn_diagnostics(runner, operation)
    main = [r for r in provider.snapshot()[before_retry:] if r["stream"] and not r["followUpRequest"]]
    runner.station_readback["afterRepair"] = {
        "diagnostics": diagnostics, "messages": history, "requests": main,
    }
    require(final["operation"]["turnId"] == turn_id and final["currentSessionKey"] == conversation_id
            and [row for row in history if row["role"] == "user"] == [original]
            and diagnostics["status"] == 11 and len(diagnostics["attempts"]) == 2
            and not diagnostics["toolCalls"] and len(main) == 1 and main[0]["authorizationPresent"],
            "Repair must continue the same durable input through the original Provider once")
    runner.screenshots["same-turn-after-credential-repair"] = runner.driver.get_screenshot_as_png()
    runner.assertions.append({"id": "U13-same-provider-credential-baseline", "status": "pass"})


def run_rate_limit_retry(runner: AgentNativeJourney) -> None:
    scenario = os.environ.get("PT_U13_SCENARIO", "rate-limit")
    require(scenario in {"rate-limit", "receipt-cold-restart", "turn-direction-boundary"}, "Unknown original receipt scenario selection")
    if scenario == "turn-direction-boundary":
        from tooling.acceptance.gates.agent.receipt_recovery_journey import run_turn_direction_boundary

        run_turn_direction_boundary(runner)
        return
    if scenario == "receipt-cold-restart":
        from tooling.acceptance.gates.agent.receipt_recovery_journey import run_receipt_recovery

        run_receipt_recovery(runner)
        return
    runner.step("login", runner.login)
    runner.step("open_agent", runner.navigate_and_configure)
    runner.dashboard = ChatDashboardSession(runner)
    runner.dashboard.start()
    fixture = runner.step("prepare_owned_provider", lambda: prepare_prompt_fixture(runner))
    provider = runner.minimum_provider_fixture
    retry_after_seconds = 8
    provider.server.failure_status = 429
    provider.server.rate_limit_retry_after_seconds = retry_after_seconds
    runner.harness("reconcileChatSuiteModelProjection")
    agent_id = runner.step("create_owned_agent", lambda: create_profile(runner))["agentId"]
    runner.select_agent_chat(agent_id)
    provider.server.failure_status = None
    runner.step("verify_credential_dashboard_entry",
                lambda: verify_credential_dashboard_entry(runner, fixture))
    provider.server.failure_status = 429
    runner.click_visible("[data-pt-agent-session-start]", "start a new rate-limit Topic")
    runner.step("select_owned_model", lambda: choose_fixture_model(runner, fixture))
    prompt = f"Preserve the original rate-limit input {runner.runtime_manifest['runId']}."
    runner.set_input_value("[data-pt-agent-composer-input]", prompt, "original native input")
    runner.step("send_real_rate_limited_request", lambda: runner.click_visible(
        "[data-pt-agent-composer-send]", "send one request through Station",
    ))
    error = '[data-pt-agent-error-type="PROVIDER_RATE_LIMIT"]'
    retry = f'{error} [data-pt-agent-message-error-recovery="retry-later"]'
    runner.wait_visible_element(error, "typed 429 projected into the native conversation")
    failure_visible_at = time.monotonic()
    runner.wait_visible_element(retry, "explicit rate-limit retry action")
    reception = runner.driver.execute_script("""
        const root = document.querySelector(arguments[0]);
        const button = document.querySelector(arguments[1]);
        return {
          retryAfterMs: Number(root.dataset.ptAgentErrorRetryAfterMs),
          retryEnabled: !(button.disabled || button.getAttribute('aria-disabled') === 'true'),
          retryLabel: button.innerText,
        };
    """, error, retry)
    operation = runner.runtime_snapshot()["operation"]
    conversation_id, turn_id = operation["conversationId"], operation["turnId"]
    failure = turn_diagnostics(runner, operation)
    initial = provider.snapshot()
    rejected_at = provider.server.last_rate_limit_sent_monotonic
    runner.journey_evidence["observedRateLimit"] = reception
    runner.station_readback["rateLimitBeforeRetry"] = failure
    runner.screenshots["rate-limit-original-turn"] = runner.driver.get_screenshot_as_png()
    require(reception["retryAfterMs"] == retry_after_seconds * 1000 and failure["status"] == 12
            and not failure["toolCalls"] and len(failure["attempts"]) == 1
            and len(initial) == 1 and initial[0]["authorizationPresent"] and rejected_at is not None,
            "Expected one real authenticated 429, one failed attempt, and no tool call")
    # Make the fixture available before the click; a premature dispatch would
    # succeed and must fail the assertion instead of looking like another 429.
    provider.server.failure_status = None
    early_clicked_at = time.monotonic()
    require(early_clicked_at < rejected_at + retry_after_seconds,
            "Native test did not reach the early-click control before the window closed")
    runner.step("retry_inside_rate_limit_window", lambda: runner.click_visible(
        retry, "try the original Turn before Station allows it",
    ))

    def retry_wait_notice() -> dict[str, Any] | None:
        notice = runner.visible_element_state('.pt-toast[data-tone="warning"]')
        match = re.search(r"(?:Try again in (\d+) s|请在 (\d+) 秒后重试)", notice["text"]) if notice else None
        if not match:
            return None
        return {**notice, "seconds": int(match.group(1) or match.group(2))}

    notice = wait_until(retry_wait_notice, "Station's remaining wait shown by native Desktop", timeout=4)
    runner.screenshots["early-retry-still-rate-limited"] = runner.driver.get_screenshot_as_png()
    early = turn_diagnostics(runner, operation)
    early_requests = provider.snapshot()
    runner.station_readback["rateLimitAfterEarlyClick"] = early
    runner.journey_evidence["earlyRetry"] = {
        "clickMonotonic": early_clicked_at, "notice": notice, "requests": early_requests,
    }
    require(0 < notice["seconds"] <= retry_after_seconds and early["status"] == 12
            and early["attempts"] == failure["attempts"] and not early["toolCalls"]
            and early_requests == initial,
            "Early retry must keep the original attempt and cause no provider execution")
    runner.assertions.append({"id": "U13-station-rejects-early-retry", "status": "pass"})
    # The visible failure follows Station's durable error; use it as a
    # conservative anchor so clock skew cannot cause another early click.
    remaining = failure_visible_at + retry_after_seconds - time.monotonic()
    if remaining > 0:
        time.sleep(remaining)
    before_retry = provider.snapshot()
    require(before_retry == initial, "Station automatically reissued the 429 before user action")
    runner.journey_evidence["providerBeforeExplicitRetry"] = before_retry
    clicked_at = time.monotonic()
    runner.step("retry_same_input_in_native_chat", lambda: runner.click_visible(retry, "retry original Turn"))

    def completed() -> dict[str, Any] | None:
        state = runner.runtime_snapshot()
        current = state.get("operation") or {}
        assistant = state.get("assistant") or {}
        reading = visible_retry_reading(runner, turn_id, provider.server.terminal_content)
        runner.dom_evidence["rateLimitRetryReading"] = reading
        if (current.get("runState") == "completed" and assistant.get("content") == provider.server.terminal_content
                and reading["phase"] == "ready" and reading["answerVisible"]):
            return state
        return None

    try:
        final = runner.step("receive_result_in_same_topic", lambda: wait_until(
            completed, "real result after user-initiated retry", timeout=70,
        ))
    except Exception:
        runner.station_readback["rateLimitRetryReadingDiagnostics"] = runner.harness(
            "getWorkspaceOrderReadingDiagnostics", {"conversationId": conversation_id, "turnId": turn_id},
        )
        raise
    history = runner.conversation_readback(conversation_id)["messages"]
    complete = turn_diagnostics(runner, operation)
    requests = provider.snapshot()
    runner.station_readback["rateLimitAfterRetry"] = {"diagnostics": complete, "messages": history}
    runner.journey_evidence["requestsAfterRetry"] = requests
    runner.journey_evidence["timing"] = {"429SentMonotonic": rejected_at, "clickMonotonic": clicked_at}
    main = [row for row in requests if row["stream"] and not row["followUpRequest"]]
    users = [row for row in history if row["role"] == "user"]
    require(final["operation"]["turnId"] == turn_id and final["currentSessionKey"] == conversation_id
            and len(users) == 1 and users[0]["content"] == prompt and users[0]["turnId"] == turn_id
            and complete["status"] == 11 and len(complete["attempts"]) == 2
            and not complete["toolCalls"] and len(main) == 2
            and main[1]["receivedMonotonic"] >= clicked_at >= rejected_at + retry_after_seconds,
            "The native retry did not complete the original durable input with exactly one new request")
    runner.screenshots["same-turn-after-rate-limit"] = runner.driver.get_screenshot_as_png()
    runner.assertions.append({"id": "U13-explicit-rate-limit-baseline", "status": "pass"})
    runner.step("replace_expired_credential_and_retry_original_turn",
                lambda: replace_expired_credential(runner, agent_id, fixture))
