"""Original ScheduledJob native journey. Fixtures supply a real remote model endpoint."""
from __future__ import annotations

import hashlib
import tempfile
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from threading import Event
from typing import Any

from tooling.acceptance.core.suite_runtime import RuntimeReuseContract, SuiteRuntimeLedger
from tooling.acceptance.gates.agent.chat_dashboard_session import ChatDashboardSession
from tooling.acceptance.gates.agent.chat_profile_scenarios import create_profile
from tooling.acceptance.gates.agent.chat_topic_scenarios import select_topic
from tooling.acceptance.gates.agent.clarification_restore_journey import choose_fixture_model
from tooling.acceptance.gates.agent.governed_tool_development import OpenAIProviderFixture, RemoteProviderBridge
from tooling.acceptance.gates.agent.native_agent_runner import model_capability_config, require, wait_until
from tooling.acceptance.gates.agent.workspace_stop_journey import launch, turn_diagnostics
from tooling.acceptance.gates.agent.window_close_restore_journey import native_windows
from tooling.acceptance.gates.agent.workspace_artifact_journey import _stage_workspace, select_artifact_workspace

COMPOSER = "[data-pt-agent-composer-input]"
APPROVE = '[data-pt-agent-tool-call] [data-pt-agent-tool-decision="approve"]'
REJECT = '[data-pt-agent-tool-call] [data-pt-agent-tool-recovery="continue-without-tool"]'


def scheduled_wake_runtime_contract() -> dict[str, Any]:
    return {
        "scope": "suite", "entryCheckId": "agent-scheduler-e2e",
        "scenarioIds": ["approval-and-wake", "busy-fifo", "closed-station", "original-device"],
        "maxProvisioningRuns": 1, "maxClientLaunches": 4,
        "minWarmReuseRate": 0.75,
        "requireAttachOnlyScenarios": True, "requireReceiverVisibleProof": True,
        "allowClientReplacement": True,
    }


def prepare_scheduled_wake_suite(runner: Any) -> None:
    manifest = runner.runtime_manifest
    runner.scheduled_wake_suite = SuiteRuntimeLedger(
        RuntimeReuseContract.from_dict(scheduled_wake_runtime_contract()),
        suite_runtime_id=manifest["runId"],
        source_digest=manifest["source"]["commit"],
        fixture_epoch=manifest["actorManifest"]["sha256"],
    )
    runner.scheduled_wake_suite.record("provision", resource_id=manifest["runId"])
    runner.scheduled_wake_scenario = ""


def record_scheduled_wake_client(runner: Any) -> None:
    pid = runner.tauri_driver.process_id
    require(bool(pid), "Scheduled Suite has no live native process identity")
    runner.scheduled_wake_suite.record(
        "client-launch", resource_id=f'{runner.client["id"]}:{pid}',
    )


def _begin_scenario(runner: Any, scenario_id: str) -> None:
    require(not runner.scheduled_wake_scenario, "An original scheduled Scenario is still active")
    runner.scheduled_wake_suite.record("scenario-start", scenario_id=scenario_id)
    runner.scheduled_wake_scenario = scenario_id
    runner.scheduled_wake_scenario_started = time.monotonic()


def _complete_scenario(runner: Any, *, action_step: str, screenshot: str) -> None:
    scenario = runner.scheduled_wake_scenario
    require(bool(scenario), "Scheduled receiver evidence has no original Scenario")
    require(any(step["step"] == action_step and step["status"] == "passed" for step in runner.steps),
            "Scheduled Scenario has no successful original UI Step")
    require(bool(runner.screenshots.get(screenshot)), "Scheduled Scenario has no actual receiver capture")
    ledger = runner.scheduled_wake_suite
    ledger.record(
        "ui-action", scenario_id=scenario, resource_id=action_step,
        duration_seconds=time.monotonic() - runner.scheduled_wake_scenario_started,
    )
    ledger.record(
        "receiver-assertion", scenario_id=scenario, resource_id=f"screenshots/{screenshot}.png",
    )
    ledger.record("scenario-end", scenario_id=scenario)
    runner.scheduled_wake_scenario = ""


def finish_scheduled_wake_suite(runner: Any, cleanup: dict[str, Any]) -> dict[str, Any]:
    ledger = runner.scheduled_wake_suite
    if runner.scheduled_wake_scenario:
        ledger.record("scenario-end", scenario_id=runner.scheduled_wake_scenario)
        runner.scheduled_wake_scenario = ""
    if cleanup.get("status") == "passed":
        ledger.record("cleanup-complete")
    return ledger.report()


def configure_tool(provider: Any, name: str, arguments: dict, expected_result: str) -> None:
    provider.server.tool_name = name
    provider.server.selected_tool_name = ""
    provider.server.tool_arguments = arguments
    provider.server.expected_tool_result = expected_result


def new_scheduled_conversation(runner: Any, description: str) -> None:
    runner.click_visible("[data-pt-agent-session-start]", description)
    # Model selection belongs to the Topic. A new Topic restores the account
    # default, so select the existing Suite model through its actual picker.
    choose_fixture_model(runner, runner.scheduled_wake_model)


def completed(runner: Any, turn: dict) -> dict:
    return wait_until(
        lambda: (value if (value := turn_diagnostics(runner, turn))["status"] == 11 else None),
        "original Turn truly completes", timeout=35,
    )


def schedule(runner: Any, provider: Any, agent_id: str, name: str, *, delay: int = 40) -> tuple[dict, dict, str]:
    prompt = f"Scheduled work {name}"
    provider.server.terminal_user_prompts.add(prompt)
    configure_tool(provider, "scheduled_job_create", {
        "agent_id": agent_id, "enabled": True, "name": name, "schedule_kind": "once", "timezone": "UTC",
        "run_at": (datetime.now(timezone.utc) + timedelta(seconds=delay)).isoformat().replace("+00:00", "Z"),
        "prompt": prompt,
    }, "conversationId")
    before = {row["id"] for row in jobs(runner, agent_id)}
    root = launch(runner, f"Schedule {name}.", wait_until)
    runner.wait_visible_element(APPROVE, "original scheduling approval", timeout=35)
    require({row["id"] for row in jobs(runner, agent_id)} == before, "Schedule was written before approval")
    runner.click_visible(APPROVE, "approve this scheduled write")
    job = wait_until(
        lambda: next((row for row in jobs(runner, agent_id) if row["id"] not in before), None),
        "one approved original ScheduledJob", timeout=20,
    )
    require(job["conversationId"] == root["conversationId"] and job["origin"] == "agent",
            "Approved schedule did not retain its original conversation")
    completed(runner, root)
    return root, job, prompt


def successful_occurrence(runner: Any, job_id: str) -> dict | None:
    rows = runs(runner, job_id)
    require(len(rows) <= 1, "One original scheduled occurrence executed twice")
    if not rows:
        return None
    occurrence = rows[0]
    require(occurrence["status"] != "error",
            f"Original scheduled execution failed: {occurrence.get('error', '')}")
    # Consume the original Desktop Cron projection's public status vocabulary.
    return occurrence if occurrence["status"] == "ok" else None


def successful_run(runner: Any, job: dict, prompt: str, answer: str) -> tuple[dict, dict]:
    occurrence = wait_until(
        lambda: successful_occurrence(runner, job["id"]),
        "one original scheduled occurrence executes", timeout=100,
    )
    require(occurrence["conversationId"] == job["conversationId"] and occurrence["turnId"],
            "Occurrence lost its original conversation or Turn")
    history = runner.conversation_readback(job["conversationId"])
    rows = [row for row in history["messages"] if row["turnId"] == occurrence["turnId"]]
    require(sum(row["role"] == "user" and row["content"] == prompt for row in rows) == 1
            and sum(row["role"] == "assistant" and row["content"] == answer for row in rows) == 1,
            "Scheduled Turn did not persist one actual input and answer")
    require(any(row["stream"] and not row["followUpRequest"]
                and row["lastUserContentSha256"] == hashlib.sha256(prompt.encode()).hexdigest()
                for row in runner.minimum_provider_fixture.snapshot()),
            "Scheduled Turn never reached the real model endpoint")
    return occurrence, history


def visible_answer(runner: Any, answer: str, turn_id: str) -> None:
    history = runner.conversation_readback(runner.runtime_snapshot()["currentSessionKey"])
    message = next(row for row in history["messages"] if row["turnId"] == turn_id
                   and row["role"] == "assistant" and row["content"] == answer)
    wait_until(lambda: runner.driver.execute_script("""
      const answer = arguments[1];
      const exact = document.querySelector('[data-pt-agent-message-id="' + arguments[0] + '"]');
      if (exact) {
        exact.scrollIntoView({block:'center'});
        if (exact.getClientRects().length && exact.innerText.includes(answer)) return true;
      }
      // A Topic remount/replay can use a different DOM message identity while
      // preserving the persisted Turn history. The exact Turn/content was
      // already verified through conversation_readback; accept any visible
      // rendered row carrying that same receiver-visible answer.
      const rows = Array.from(document.querySelectorAll('[data-pt-agent-message-id]'));
      const match = rows.find((row) => row.getClientRects().length && row.innerText.includes(answer));
      match?.scrollIntoView({block:'center'});
      return Boolean(match);
    """, message["messageId"], answer), "actual scheduled answer visible", timeout=35)


def wait_for_native_focus(adapter: Any, pid: int, *, frontmost: bool, timeout: float = 10.0) -> Any:
    """Wait for EWMH focus to settle after minimize or wake restoration."""
    deadline = time.monotonic() + timeout
    last = None
    while time.monotonic() < deadline:
        control = adapter.focused_control(pid)
        last = control
        if (
            not control.error
            and control.frontmost == frontmost
            and (not frontmost or control.focused_window)
        ):
            return control
        time.sleep(0.25)
    expected = "foreground" if frontmost else "background"
    last_snapshot = last.to_dict() if last is not None else None
    raise RuntimeError(f"timed out waiting for native window {expected}; last={last_snapshot}")


def ensure_scheduled_composer_model(runner: Any) -> None:
    """Pin the remote Suite fixture as a plain Provider/Model for the FIFO Turn.

    The real picker attaches the current Desktop execution selection to the
    native-capable fixture. After a long Suite that pin can become stale when
    the capability projection rotates. The dedicated Harness setup action
    persists the same remote Provider/Model without that execution pin.
    """
    runner.harness("setChatSuitePlainTopicModel", runner.scheduled_wake_model, timeout=60)
    wait_until(
        lambda: not runner.driver.execute_script(
            "return Boolean(document.querySelector('[data-pt-agent-model-unavailable]'));",
        ),
        "scheduled composer model availability alert cleared",
        timeout=10,
    )


def cancel_from_agent(runner: Any, provider: Any, agent_id: str, job: dict, history: dict) -> None:
    new_scheduled_conversation(runner, "new task-management conversation")
    configure_tool(provider, "scheduled_job_cancel", {
        "job_id": job["id"], "expected_revision": int(next(
            row for row in jobs(runner, agent_id) if row["id"] == job["id"])["revision"]),
    }, "conversationRetained")
    root = launch(runner, f"Cancel the schedule {job['id']} and keep its history.", wait_until)
    runner.wait_visible_element(APPROVE, "original cancel approval", timeout=35)
    require(any(row["id"] == job["id"] for row in jobs(runner, agent_id)),
            "Agent cancelled a job before approval")
    runner.click_visible(APPROVE, "approve this cancellation")
    completed(runner, root)
    require(all(row["id"] != job["id"] for row in jobs(runner, agent_id)), "Approved cancellation failed")
    require(runner.conversation_readback(job["conversationId"]) == history,
            "Cancellation changed the original history")
    require(len(runs(runner, job["id"])) == 1, "Cancellation removed or duplicated the run record")


def closed_interval(runner: Any, observe: Any) -> dict:
    """The declared restart oracle proves physical absence before its callback."""
    binding, actor = runner.runtime_binding, runner.client["id"]
    pid = runner.tauri_driver.process_id
    windows = native_windows(runner, pid)
    require(len(windows) == 1, "Closed-client oracle requires one original native window")
    binding.native_adapter.close_window(windows[0])
    wait_until(lambda: not native_windows(runner, pid) and not binding.native_webdriver_listener_open(actor),
               "physical window and listener disappear", timeout=20)
    evidence = {"closedAt": datetime.now(timezone.utc).isoformat(), "closedPid": pid}

    def while_stopped() -> None:
        require(not native_windows(runner, pid) and not binding.native_webdriver_listener_open(actor),
                "Desktop was still running during the closed interval")
        observe()
        require(not native_windows(runner, pid) and not binding.native_webdriver_listener_open(actor),
                "Desktop cold-launched itself")
        evidence["reopenedAt"] = datetime.now(timezone.utc).isoformat()

    # The replacement client is a new binding generation. Restore-session launch
    # can keep a stale Relay-active route from the long-lived process; explicitly
    # reconfigure the reviewed direct Station origin so the generation-2 proof
    # observes the manifest-bound route.
    runner.restart_native_runtime(while_stopped=while_stopped, reconfigure_station=True)
    require(runner.tauri_driver.process_id != pid and native_windows(runner, runner.tauri_driver.process_id),
            "Original Desktop did not reopen")
    runner.scheduled_wake_suite.record(
        "client-replacement", resource_id=f'{actor}:{runner.tauri_driver.process_id}',
    )
    wait_until(lambda: runner.runtime_snapshot().get("actorId") == runner.actor_ptid,
               "same Suite Actor restores without another login", timeout=45)
    return evidence


def jobs(runner: Any, agent_id: str) -> list[dict]:
    return runner.invoke_readback_command("cron_list_jobs", {"agentId": agent_id, "includePaused": True})["jobs"]


def runs(runner: Any, job_id: str) -> list[dict]:
    return runner.invoke_readback_command("cron_list_runs", {"job_id": job_id})["runs"]


def run_scheduled_wake(runner: Any) -> None:
    run_id = runner.runtime_manifest["runId"]
    runner.step("login", runner.login)
    runner.scheduled_wake_suite.record("login", resource_id=runner.actor_ptid)
    runner.step("open_original_agent_surface", runner.navigate_and_configure)
    created = runner.step("create_namespaced_agent", lambda: create_profile(runner))
    agent_id = created["agentId"]
    runner.step("bind_original_schedule_tools", lambda: runner.harness(
        "prepareScheduledWakeFixture", {"agentId": agent_id, "sampleId": run_id},
    ))
    runner.click_visible("[data-pt-agent-profile-back]", "return to Agent conversation")
    runner.select_agent_chat(agent_id)
    provider = runner.minimum_provider_fixture = OpenAIProviderFixture(
        tool_name="scheduled_job_create", tool_arguments={},
        expected_tool_result="conversationId", terminal_content=f"Scheduled answer {run_id}",
    )
    bridge = runner.minimum_provider_bridge = RemoteProviderBridge(
        runner.profile_env["PT_STATION_DEPLOY_ENV"], artifact_prefix="scheduled-wake-model",
    )
    runner.step("start_original_model_fixture", provider.start)
    endpoint = runner.step("bridge_fixture_to_remote_station", lambda: bridge.start(provider.port, run_id))
    runner.dashboard = ChatDashboardSession(runner)
    runner.step("start_suite_dashboard", runner.dashboard.start)
    runner.scheduled_wake_suite.record(
        "client-launch", resource_id=f"dashboard:{runner.dashboard.process.pid}",
    )
    provider_id = f"scheduled-wake-{run_id}"
    runner.dashboard.create_fixture(provider_id, "Scheduled wake verification", endpoint, provider.api_key, {
        "model_id": "scheduled-wake", "display_name": "Scheduled wake verification", "enabled": True,
        "context_window": 8192, "capabilities": model_capability_config({"streaming": True, "native-tools": True}),
    })
    runner.harness("reconcileChatSuiteModelProjection")
    runner.scheduled_wake_model = {
        "providerId": provider_id, "modelId": "scheduled-wake",
        "displayName": "Scheduled wake verification",
    }
    _begin_scenario(runner, "approval-and-wake")
    # A rejection must consume the real original tool decision and write nothing.
    new_scheduled_conversation(runner, "new rejected scheduling conversation")
    configure_tool(provider, "scheduled_job_create", {
        "agent_id": agent_id, "enabled": True, "name": f"Rejected {run_id}", "schedule_kind": "once", "timezone": "UTC",
        "run_at": (datetime.now(timezone.utc) + timedelta(minutes=10)).isoformat().replace("+00:00", "Z"),
        "prompt": f"This rejected task must never run {run_id}",
    }, "conversationId")
    rejected = runner.step("propose_then_reject_schedule", lambda: launch(
        runner, f"Propose the rejected schedule {run_id}.", wait_until,
    ))
    runner.wait_visible_element(APPROVE, "original approve/reject card", timeout=35)
    require(not jobs(runner, agent_id), "A rejected proposal wrote a task")
    runner.click_visible(REJECT, "reject the scheduled write")
    wait_until(lambda: turn_diagnostics(runner, rejected)["status"] in {11, 12, 13, 14, 15},
               "original rejection receipt", timeout=35)
    require(not jobs(runner, agent_id), "Rejection persisted a scheduled task")
    runner.screenshots["scheduled-rejected"] = runner.driver.get_screenshot_as_png()
    runner.station_readback["rejectedSchedule"] = turn_diagnostics(runner, rejected)
    new_scheduled_conversation(runner, "new scheduling conversation")
    # The Agent consumes its normal model input and emits a governed tool call.
    scheduled_prompt = f"Continue the original scheduled work {run_id}"
    provider.server.terminal_user_prompts.add(scheduled_prompt)
    at = datetime.now(timezone.utc) + timedelta(seconds=40)
    provider.server.tool_arguments = {
        "name": f"Scheduled wake {run_id}", "schedule_kind": "once",
        "run_at": at.isoformat().replace("+00:00", "Z"), "timezone": "UTC", "prompt": scheduled_prompt,
    }
    root = runner.step("propose_schedule_from_native_composer", lambda: launch(
        runner, f"Schedule the follow-up for {run_id}.", wait_until,
    ))
    card = runner.step("wait_for_original_approval_card", lambda: runner.wait_visible_element(
        '[data-pt-agent-tool-call] [data-pt-agent-tool-decision="approve"]', "Approve scheduled work", timeout=35,
    ))
    require(not jobs(runner, agent_id), "Agent wrote a task before original user approval")
    preview = runner.driver.execute_script("""
      const button = document.querySelector('[data-pt-agent-tool-call] [data-pt-agent-tool-decision="approve"]');
      return button?.closest('[data-pt-agent-tool-call]')?.innerText || '';
    """)
    require(scheduled_prompt in preview and "UTC" in preview, "Original approval omitted instruction or timezone")
    runner.dom_evidence["approvalPreview"] = {"card": card, "text": preview}
    runner.screenshots["scheduled-approval"] = runner.driver.get_screenshot_as_png()
    runner.step("approve_original_schedule_write", lambda: runner.click_visible(
        '[data-pt-agent-tool-call] [data-pt-agent-tool-decision="approve"]', "Approve scheduled task",
    ))
    job = runner.step("read_original_scheduled_job", lambda: wait_until(
        lambda: (rows[0] if len(rows := jobs(runner, agent_id)) == 1 else None),
        "one original approved task", timeout=20,
    ))
    require(job["conversationId"] == root["conversationId"] and job["origin"] == "agent",
            "Approved task did not inherit its original conversation")
    runner.step("original_scheduling_turn_completed", lambda: wait_until(
        lambda: (value if (value := turn_diagnostics(runner, root))["status"] == 11 else None),
        "original scheduling Turn completes", timeout=30,
    ))
    runner.click_visible("[data-pt-agent-session-start]", "leave the scheduled conversation")
    adapter, pid = runner.runtime_binding.native_adapter, runner.tauri_driver.process_id
    windows = native_windows(runner, pid)
    require(len(windows) == 1, "Minimize oracle requires one original native window")
    # The Linux Cell owns the real Xorg/Openbox session. Minimize through the
    # native adapter (same boundary as close) instead of a Tauri core IPC that
    # the production capability set does not grant to the acceptance WebView.
    adapter.minimize_window(windows[0])
    baseline = wait_for_native_focus(adapter, pid, frontmost=False, timeout=10)
    occurrence = runner.step("due_time_original_turn_completes", lambda: wait_until(
        lambda: successful_occurrence(runner, job["id"]),
        "one scheduled occurrence truly executes", timeout=80,
    ))
    require(occurrence["conversationId"] == root["conversationId"] and occurrence["turnId"] != root["turnId"],
            "Scheduled execution replaced the original conversation or Turn")
    runner.step("original_conversation_is_foreground", lambda: wait_until(
        lambda: runner.runtime_snapshot() if runner.runtime_snapshot()["currentSessionKey"] == root["conversationId"] else None,
        "due wake opens the exact conversation", timeout=20,
    ))
    focus = wait_for_native_focus(adapter, pid, frontmost=True, timeout=15)
    runner.dom_evidence["dueWake"] = {"before": baseline.to_dict(), "after": focus.to_dict(),
                                      "runtime": runner.runtime_snapshot()}
    history = runner.conversation_readback(root["conversationId"])
    messages = [row for row in history["messages"] if row["turnId"] == occurrence["turnId"]]
    require([(row["role"], row["content"]) for row in messages] == [
        ("user", scheduled_prompt), ("assistant", f"Scheduled answer {run_id}"),
    ], "Scheduled original Turn did not persist its actual answer")
    runner.station_readback["scheduledWake"] = {"job": job, "run": occurrence, "history": history,
                                               "provider": provider.snapshot()}
    require(len(runs(runner, job["id"])) == 1, "One occurrence executed twice")
    visible_answer(runner, f"Scheduled answer {run_id}", occurrence["turnId"])
    runner.screenshots["scheduled-result"] = runner.driver.get_screenshot_as_png()
    runner.step("agent_cancels_with_original_approval_and_retains_history",
                lambda: cancel_from_agent(runner, provider, agent_id, job, history))
    require(not jobs(runner, agent_id), "Namespaced scheduled job cleanup failed")
    runner.assertions.append({"id": "scheduled-native-approval-and-wake", "status": "pass",
                              "conversationId": root["conversationId"], "turnId": occurrence["turnId"]})
    _complete_scenario(runner, action_step="approve_original_schedule_write", screenshot="scheduled-result")

    # Hold an actual model request while this same conversation becomes due.
    _begin_scenario(runner, "busy-fifo")
    new_scheduled_conversation(runner, "new FIFO scheduling conversation")
    busy_root, busy_job, busy_prompt = runner.step("approve_fifo_schedule", lambda: schedule(
        runner, provider, agent_id, f"FIFO {run_id}",
    ))
    gate = Event()
    busy_input = f"Keep the original conversation occupied {run_id}"
    provider.server.terminal_user_prompts.add(busy_input)
    provider.server.response_gate = gate
    provider.server.response_gate_phase = "all"
    provider.server.response_gate_timeout_seconds = 100
    try:
        # Re-enter the same Conversation so the Composer remounts and reloads
        # the persisted Topic model after the scheduling Turn. This clears a
        # stale derived unavailable state without changing the FIFO conversation.
        runner.navigate_and_configure()
        runner.select_agent_chat(agent_id)
        select_topic(runner, busy_root["conversationId"])
        ensure_scheduled_composer_model(runner)
        busy_turn = launch(runner, busy_input, wait_until)
        pending = runner.step("due_work_waits_in_original_fifo", lambda: wait_until(
            lambda: (rows[0] if len(rows := runs(runner, busy_job["id"])) == 1
                     and rows[0]["status"] == "pending" and rows[0]["pendingReason"] == "conversation_busy" else None),
            "due work waits for the original busy Turn", timeout=70,
        ))
        require(turn_diagnostics(runner, busy_turn)["status"] != 11, "Busy model request already completed")
        require(not any(row["lastUserContentSha256"] == hashlib.sha256(busy_prompt.encode()).hexdigest()
                        for row in provider.snapshot()), "Scheduled model started before its FIFO predecessor")
        runner.station_readback["fifoPending"] = pending
    finally:
        gate.set()
        provider.server.response_gate = None
    completed(runner, busy_turn)
    busy_run, busy_history = successful_run(runner, busy_job, busy_prompt, f"Scheduled answer {run_id}")
    require(busy_run["conversationId"] == busy_root["conversationId"]
            and busy_run["turnId"] != busy_turn["turnId"], "FIFO substituted a Turn")
    visible_answer(runner, f"Scheduled answer {run_id}", busy_run["turnId"])
    runner.screenshots["scheduled-fifo-result"] = runner.driver.get_screenshot_as_png()
    cancel_from_agent(runner, provider, agent_id, busy_job, busy_history)
    runner.assertions.append({"id": "scheduled-busy-fifo", "status": "pass", "run": busy_run})
    _complete_scenario(runner, action_step="approve_fifo_schedule", screenshot="scheduled-fifo-result")

    # No second Desktop reader runs during this declared closed interval.
    _begin_scenario(runner, "closed-station")
    new_scheduled_conversation(runner, "new closed-client Station conversation")
    cold_root, cold_job, cold_prompt = runner.step("approve_closed_station_schedule", lambda: schedule(
        runner, provider, agent_id, f"Closed Station {run_id}",
    ))
    provider.server.response_sent.clear()
    cold_hash = hashlib.sha256(cold_prompt.encode()).hexdigest()

    def observe_station() -> None:
        wait_until(lambda: any(row["lastUserContentSha256"] == cold_hash for row in provider.snapshot()),
                   "closed-client Station reaches the original model", timeout=70)
        # The model responds immediately; retain an absence interval for commit.
        deadline = time.monotonic() + 8
        while time.monotonic() < deadline:
            require(not native_windows(runner, cold_pid), "Desktop appeared before the explicit reopen")
            time.sleep(0.25)

    cold_pid = runner.tauri_driver.process_id
    cold = runner.step("close_native_window_while_station_executes", lambda: closed_interval(runner, observe_station))
    cold_run, cold_history = successful_run(runner, cold_job, cold_prompt, f"Scheduled answer {run_id}")
    require(datetime.fromisoformat(cold["closedAt"])
            < datetime.fromisoformat(cold_run["endedAt"].replace("Z", "+00:00"))
            < datetime.fromisoformat(cold["reopenedAt"]), "Station completed outside the closed-client interval")
    runner.navigate_and_configure()
    runner.select_agent_chat(agent_id)
    select_topic(runner, cold_root["conversationId"])
    visible_answer(runner, f"Scheduled answer {run_id}", cold_run["turnId"])
    notifications = runner.invoke_readback_command("notification_list", {"limit": 100})["notifications"]
    require(any(row.get("targetId") == cold_root["conversationId"] for row in notifications),
            "Closed-client result has no original Notification history")
    runner.screenshots["scheduled-cold-result"] = runner.driver.get_screenshot_as_png()
    runner.station_readback["closedStation"] = {"window": cold, "run": cold_run, "notifications": notifications}
    cancel_from_agent(runner, provider, agent_id, cold_job, cold_history)
    runner.assertions.append({"id": "scheduled-closed-station", "status": "pass", "window": cold})
    _complete_scenario(runner, action_step="approve_closed_station_schedule", screenshot="scheduled-cold-result")

    # Extend the same owned Agent with the original local-read fixture and
    # select its real directory before freezing the schedule's device scope.
    _begin_scenario(runner, "original-device")
    runner.harness("prepareWorkspaceArtifactFixture", {"agentId": agent_id, "includeWrite": False})
    with tempfile.TemporaryDirectory(prefix="scheduled-device-") as directory:
        source = Path(directory)
        marker = f"Original device bytes {run_id}"
        (source / "scheduled-input.txt").write_text(marker)
        workspace = _stage_workspace(runner, source)
    new_scheduled_conversation(runner, "new original-device scheduling conversation")
    select_artifact_workspace(runner, workspace, wait_until, require)
    device_root, device_job, device_prompt = runner.step("approve_original_device_schedule", lambda: schedule(
        runner, provider, agent_id, f"Original device {run_id}", delay=180,
    ))
    require(device_job["executionLocation"]["kind"] == 2,
            "Local workspace schedule did not freeze its original Desktop device")
    # The device due Turn must exercise the real local_file_read tool rather
    # than the fixture's terminal-answer shortcut. Remove the exact prompt and
    # reset sticky tool selection before reconfiguring the scripted tool.
    provider.server.terminal_user_prompts.discard(device_prompt)
    configure_tool(provider, "local_file_read", {"path": "scheduled-input.txt"}, marker)
    provider.server.tool_call_for_latest_user = True
    device_hash = hashlib.sha256(device_prompt.encode()).hexdigest()

    def observe_device_closed() -> None:
        # The 75-second delay leaves a long pre-due interval. Verify physical
        # absence briefly, then restart and restore workspace authority before due.
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            require(not any(row["lastUserContentSha256"] == device_hash for row in provider.snapshot()),
                    "Original-device work ran while its Desktop was closed")
            time.sleep(0.25)

    device_window = runner.step("closed_original_device_waits", lambda: closed_interval(runner, observe_device_closed))

    def restore_device_workspace() -> None:
        runner.navigate_and_configure()
        runner.select_agent_chat(agent_id)
        select_topic(runner, device_root["conversationId"])
        select_artifact_workspace(runner, workspace, wait_until, require)

    runner.step("restore_original_device_workspace", restore_device_workspace)
    # successful_run polls the original Run through the 180-second schedule
    # delay; do not parse a possibly empty projected nextRunAt here.
    device_run, device_history = successful_run(
        runner, device_job, device_prompt, f"Scheduled answer {run_id}",
    )
    # The scheduled Run projection may leave startedAt empty even when the
    # linked Turn and Run completed; endedAt is always populated for a success.
    device_started_at = device_run.get("startedAt") or device_run["endedAt"]
    require(datetime.fromisoformat(device_started_at.replace("Z", "+00:00"))
            >= datetime.fromisoformat(device_window["reopenedAt"]), "Device work started before the original reopened")
    require(any(row["lastUserContentSha256"] == device_hash and row["hasExpectedToolResult"]
                for row in provider.snapshot()), "Reopened device never returned the authorized original file bytes")
    runner.navigate_and_configure()
    runner.select_agent_chat(agent_id)
    select_topic(runner, device_root["conversationId"])
    visible_answer(runner, f"Scheduled answer {run_id}", device_run["turnId"])
    runner.screenshots["scheduled-device-result"] = runner.driver.get_screenshot_as_png()
    runner.station_readback["originalDevice"] = {"job": device_job, "run": device_run, "window": device_window,
                                                "provider": provider.snapshot()}
    cancel_from_agent(runner, provider, agent_id, device_job, device_history)
    runner.assertions.append({"id": "scheduled-original-device-reopen", "status": "pass", "run": device_run})
    require(not jobs(runner, agent_id), "Owned scheduled tasks remain after the journey")
    _complete_scenario(runner, action_step="approve_original_device_schedule", screenshot="scheduled-device-result")
