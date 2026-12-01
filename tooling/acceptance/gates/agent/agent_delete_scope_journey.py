"""U21: reviewed ownership, retained versions and same-dialog cleanup recovery."""

from __future__ import annotations

import secrets
from threading import Event
from typing import Any

from tooling.acceptance.gates.agent.chat_dashboard_session import ChatDashboardSession
from tooling.acceptance.gates.agent.chat_profile_scenarios import create_profile, prepare_prompt_fixture
from tooling.acceptance.gates.agent.chat_topic_scenarios import prepare_topics, topic
from tooling.acceptance.gates.agent.native_agent_runner import AgentNativeJourney, require, wait_until
from tooling.acceptance.gates.agent.external_runtime_e2e import _audit_external_runtime
from tooling.acceptance.gates.agent.workspace_artifact_journey import (
    WRITE_TOOL, _sha256, prepare_artifact_workspace, _stage_workspace, _native_file_bytes,
)
from tooling.acceptance.gates.agent.workspace_stop_journey import completed_write, launch, turn_diagnostics


def _workspace_hashes(runner: AgentNativeJourney, workspace: Any) -> dict[str, str]:
    return {path.name: _sha256(_native_file_bytes(runner, path)) for path in
            runner.runtime_binding.list_native_files(runner.client["id"], workspace)}


def preview(runner: AgentNativeJourney, agent_id: str) -> dict[str, Any]:
    value = runner.invoke_readback_command("agents_delete_preview", {"id": agent_id})
    return {
        **value,
        "scopeHash": value["scope_hash"],
        "cleanedSessionIds": value["cleaned_session_ids"],
        "pendingSessionIds": value["pending_session_ids"],
    }


def open_review(runner: AgentNativeJourney, agent_id: str) -> str:
    runner.click_agent_action(agent_id, "delete")
    confirm = runner.lifecycle_selector("confirm_delete", agent_id=agent_id)
    runner.wait_visible_element(confirm + ":not([disabled])", "reviewed deletion ready")
    runner.driver.execute_script(
        "window.__u21DeleteDialog=document.querySelector(arguments[0]).closest('.ant-modal');", confirm,
    )
    return confirm


def same_dialog(runner: AgentNativeJourney, confirm: str) -> bool:
    return bool(runner.driver.execute_script(
        "return document.querySelector(arguments[0])?.closest('.ant-modal')===window.__u21DeleteDialog;",
        confirm,
    ))


def run_partial_cleanup(runner: AgentNativeJourney, marker: str) -> None:
    provider = runner.dashboard.api("provider/get", {"provider_id": "external-agent"})["provider"]
    require(int(provider["version"]) == 0 and not provider["enabled"],
            "The external runtime fixture must own an unconfigured catalog Provider")
    runner.chat_provider_restore["external-agent"] = {
        "version": 0, "enabled": False, "runtime_config": provider["runtime_config"],
        "last_mutation_version": 1,
    }
    configured = runner.dashboard.api("provider/update", {
        "provider_id": "external-agent", "version": 0, "enabled": True,
    })["provider"]
    require(int(configured["version"]) == 1 and configured["enabled"],
            "The original managed Provider was not materialized")
    access = runner.dashboard.api("access/get", {"provider_id": "external-agent"})["access"]
    require(not access["grants"], "A new managed Provider unexpectedly has existing grants")
    runner.dashboard.api("access/set", {**access, "grants": [{
        "actor_ptid": runner.actor_ptid, "all_actors": False,
        "model_id": "default", "all_models": False,
    }]})
    preparation = runner.step("prepare_actual_external_sessions", lambda: runner.harness(
        "prepareExternalRuntimeLifecycle", {"sampleId": marker, "armCleanupFailure": False}, timeout=180,
    ))
    require(preparation.get("ok") is True, f"External session preparation failed: {preparation}")
    fixture = preparation["fixture"]
    runner.station_readback["externalDeletionPreparation"] = preparation
    agent_id = fixture["agentId"]
    runner.lifecycle_fixture_ids.append(agent_id)
    armed = runner.step("arm_last_actual_cleanup_failure", lambda: runner.harness(
        "armExternalRuntimeDeletionFailure", {"fixture": fixture}, timeout=90,
    ))
    ordered = sorted([
        (fixture["primaryConversationId"], fixture["primaryHomeRef"], fixture["primarySessionId"]),
        (fixture["secondaryConversationId"], fixture["secondaryHomeRef"], fixture["secondarySessionId"]),
    ])
    require(armed["conversationId"] == ordered[-1][0], "Cleanup failure must follow the first real cleanup")
    before = preview(runner, agent_id)
    runner.station_readback["externalDeletionPreview"] = before
    require(not before.get("blockers") and len(before.get("pendingSessionIds", [])) == 2,
            "Both actual external sessions must be eligible for reviewed deletion")
    confirm = open_review(runner, agent_id)
    for topic_id, _home, session_id in ordered:
        runner.wait_visible_element(
            f'[data-pt-agent-delete-impact-kind="topic"][data-pt-agent-delete-impact-id="{topic_id}"]',
            "exact owned Topic in deletion impact",
        )
        runner.wait_visible_element(
            f'[data-pt-agent-delete-impact-kind="runtime"][data-pt-agent-delete-impact-id="{session_id}"]',
            "exact external session in deletion impact",
        )
    runner.screenshots["external-delete-reviewed"] = runner.driver.get_screenshot_as_png()

    # A real concurrent Topic edit invalidates the user's open review. It must
    # be rejected before the original external cleanup owner is invoked.
    original = topic(runner, ordered[0][0])
    changed_title = f"Changed deletion scope {marker}"
    runner.invoke_readback_command("agent_conversation_update", {
        "conversation_id": ordered[0][0], "expected_version": int(original["version"]),
        "title": changed_title, "description": original.get("description", ""),
        "meta": original.get("meta", {}), "model_name": original.get("model_name", ""),
        "provider_id": original.get("provider_id", ""),
        "active_branch_message_id": original.get("active_branch_message_id", ""),
    })
    runner.click_visible(confirm, "reject stale reviewed scope before cleanup")
    wait_until(lambda: (state if changed_title in state.get("text", "") else None)
               if (state := runner.visible_element_state("[data-pt-agent-delete-impact]")) else None,
               "same dialog shows actual changed Topic scope")
    runner.wait_visible_element("[data-pt-agent-delete-error]", "stale scope rejection stays visible")
    refreshed = preview(runner, agent_id)
    require(same_dialog(runner, confirm) and before["scopeHash"] != refreshed["scopeHash"]
            and not refreshed.get("cleanedSessionIds") and len(refreshed["pendingSessionIds"]) == 2,
            "Stale confirmation closed the dialog or partially cleaned the runtime")
    runner.station_readback["changedDeletionScope"] = {"before": before, "after": refreshed}
    runner.screenshots["external-delete-scope-changed"] = runner.driver.get_screenshot_as_png()
    frozen_topics = [topic(runner, topic_id) for topic_id, _home, _session in ordered]

    runner.wait_visible_element(confirm + ":not([disabled])", "new scope ready for confirmation")
    runner.click_visible(confirm, "confirm the updated scope and observe actual partial cleanup")
    runner.wait_visible_element("[data-pt-agent-delete-cleaned]", "completed original cleanup member", timeout=45)
    runner.wait_visible_element("[data-pt-agent-delete-pending]", "failed original cleanup member")
    runner.wait_visible_element(confirm + ":not([disabled])", "same dialog retry becomes available")
    failed = preview(runner, agent_id)
    require(same_dialog(runner, confirm) and failed["scopeHash"] == refreshed["scopeHash"]
            and failed["cleanedSessionIds"] == [ordered[0][2]]
            and failed["pendingSessionIds"] == [ordered[1][2]]
            and runner.station_agent(agent_id)["id"] == agent_id,
            "Partial cleanup lost its original scope, completion marker or Agent")
    fenced = [topic(runner, topic_id) for topic_id, _home, _session in ordered]
    for old, current in zip(frozen_topics, fenced):
        require(current["version"] == old["version"]
                and current["runtime_binding"]["external_session_id"] == old["runtime_binding"]["external_session_id"]
                and current["runtime_binding"]["state"] in (3, 4),
                "Partial cleanup changed identity or released an original deletion fence")
    first_audit = _audit_external_runtime(runner.runtime_manifest, [row[1] for row in ordered])
    require([row["attemptCount"] for row in first_audit["entries"]] == [1, 1]
            and [row["successCount"] for row in first_audit["entries"]] == [1, 0]
            and [row["failureCount"] for row in first_audit["entries"]] == [0, 1]
            and first_audit["runtimeHomeCount"] == 1,
            "The real adapter did not clean A once before failing B")
    runner.station_readback["partialDeletionFailure"] = {"preview": failed, "topics": fenced, "audit": first_audit}
    runner.screenshots["external-delete-partial-cleanup"] = runner.driver.get_screenshot_as_png()

    runner.click_visible(confirm, "retry only the unfinished original cleanup in the same dialog")
    wait_until(lambda: runner.visible_element_state(confirm) is None, "successful retry closes the same dialog")
    wait_until(lambda: runner.station_agent_absent(agent_id), "exact external Agent deleted")
    final_audit = _audit_external_runtime(runner.runtime_manifest, [row[1] for row in ordered])
    require([row["attemptCount"] for row in final_audit["entries"]] == [1, 2]
            and [row["successCount"] for row in final_audit["entries"]] == [1, 1]
            and [row["failureCount"] for row in final_audit["entries"]] == [0, 1]
            and final_audit["runtimeHomeCount"] == 0 and final_audit["unexpectedEntryCount"] == 0,
            "Retry repeated completed cleanup A or left an external runtime home")
    listed = runner.invoke_readback_command("agent_conversation_list", {
        "agent_id": agent_id, "page": 1, "page_size": 30,
    }).get("conversations", [])
    require(not listed, "Successful retry retained a deleted target Topic")
    runner.lifecycle_fixture_ids.remove(agent_id)
    runner.station_readback["partialDeletionRetry"] = {"audit": final_audit, "listedTargetTopics": listed}
    runner.screenshots["external-delete-retry-completed"] = runner.driver.get_screenshot_as_png()
    runner.assertions.extend([
        {"id": "U21-native-real-scope-change-before-cleanup", "status": "pass"},
        {"id": "U21-native-same-dialog-partial-cleanup-retry-A1-B2", "status": "pass"},
    ])


def run_agent_delete_scope(runner: AgentNativeJourney) -> None:
    marker = secrets.token_hex(5)
    workspace = runner.run_root / "u21-workspace"
    workspace.mkdir()
    sample = f"# Work completed before deletion\n{marker}\n".encode()
    (workspace / "keep.md").write_bytes(b"Owner input must stay unchanged.\n")
    workspace = _stage_workspace(runner, workspace)
    output = workspace / "summary.md"
    gate = Event()

    def configure_owned_provider() -> dict[str, str]:
        runner.dashboard = ChatDashboardSession(runner)
        runner.dashboard.start()
        setup = prepare_prompt_fixture(runner)
        provider = runner.minimum_provider_fixture.server
        provider.terminal_only = False
        provider.tool_name = WRITE_TOOL
        provider.tool_arguments = {"path": output.name, "content": sample.decode()}
        provider.expected_tool_result = "after_hash"
        provider.response_gate = gate
        provider.response_gate_phase = "continuation"
        provider.response_gate_timeout_seconds = 90
        runner.harness("reconcileChatSuiteModelProjection")
        return setup

    device = prepare_artifact_workspace(
        runner, workspace, wait_until, require, setup_model=configure_owned_provider, thinking_mode="auto",
    )
    victim = runner.lifecycle_fixture_ids[-1]
    provider = runner.minimum_provider_fixture
    turn = runner.step("start_real_owned_work", lambda: launch(
        runner, f"Write the disposable summary.md fixture {marker} using {WRITE_TOOL}.", wait_until,
    ))
    try:
        write = wait_until(lambda: completed_write(runner, turn, output, sample, device, require),
                           "one settled workspace write")
        wait_until(lambda: any(row["hasToolResult"] for row in provider.snapshot()),
                   "Station begins the held continuation", timeout=30)
        original_topic = topic(runner, turn["conversationId"])
        frozen = _workspace_hashes(runner, workspace)
        runner.click_agent_action(victim, "delete")
        confirm = runner.lifecycle_selector("confirm_delete", agent_id=victim)
        runner.wait_visible_element(confirm, "exact owned Agent delete confirmation")
        blocker = runner.wait_visible_element(
            f'[data-pt-agent-delete-blockers] [data-pt-agent-delete-impact-id="{turn["turnId"]}"]',
            "the actual active Turn blocks deletion",
        )
        disabled = runner.visible_element_state(confirm, ("disabled",))
        require(disabled is not None and disabled.get("attributes", {}).get("disabled") is not None,
                "The reviewed active Turn did not disable destructive confirmation")
        runner.screenshots["delete-blocked-while-active"] = runner.driver.get_screenshot_as_png()
        still_running = turn_diagnostics(runner, turn)
        require(still_running["status"] not in {11, 12, 13, 14}
                and not provider.server.response_sent.is_set()
                and runner.station_agent(victim)["id"] == victim
                and topic(runner, turn["conversationId"]) == original_topic,
                "Rejected deletion partially changed the Agent, Topic, or running Turn")
        runner.station_readback["deleteRejection"] = {
            "agentId": victim, "topic": original_topic, "active": still_running, "write": write,
        }
        runner.dom_evidence["deleteRejection"] = {"blocker": blocker, "confirm": disabled}
        runner.click_visible(".ant-modal-close", "close the blocked review before settling work")

        runner.click_visible("[data-pt-agent-stop]", "settle the exact active Turn")
        terminal = wait_until(lambda: row if (row := turn_diagnostics(runner, turn))["status"] == 13 else None,
                              "Station settles the explicit Stop", timeout=30)
        require(terminal["toolCalls"] == still_running["toolCalls"],
                "Stopping or attempting deletion changed the settled write")
        runner.station_readback["stoppedBeforeDelete"] = terminal
        runner.journey_evidence["workspaceTurnSettled"] = True
    finally:
        gate.set()

    survivor = runner.step("create_other_owned_agent", lambda: create_profile(runner))["agentId"]
    survivor_topics = prepare_topics(runner, survivor)
    retained = [topic(runner, topic_id) for topic_id in survivor_topics]
    version = runner.step("retain_original_owned_artifact_version", lambda: runner.harness(
        "prepareAgentDeletionRetainedVersion", {"conversationId": turn["conversationId"], "body": sample.decode()},
    ))
    before = {row["id"] for row in runner.station_agent_roster()["agents"]}
    before_requests = provider.snapshot()
    confirm = open_review(runner, victim)
    version_impact = runner.wait_visible_element(
        f'[data-pt-agent-delete-impact-kind="version"][data-pt-agent-delete-impact-id="{version["versionId"]}"]',
        "original immutable version in actual retained impact",
    )
    runner.dom_evidence["retainedVersionImpact"] = version_impact
    runner.screenshots["stopped-agent-reviewed-retention"] = runner.driver.get_screenshot_as_png()
    runner.step("delete_only_stopped_owned_agent", lambda: runner.click_visible(confirm, "delete the reviewed stopped Agent"))
    wait_until(lambda: runner.station_agent_absent(victim), "reviewed stopped Agent removed")
    wait_until(lambda: runner.visible_element_state(confirm) is None, "successful deletion closes review")
    runner.lifecycle_fixture_ids.remove(victim)
    remaining = {row["id"] for row in runner.station_agent_roster()["agents"]}
    listed = runner.invoke_readback_command("agent_conversation_list", {
        "agent_id": victim, "page": 1, "page_size": 30,
    }).get("conversations", [])
    after = _workspace_hashes(runner, workspace)
    version_after = runner.harness("readAgentDeletionRetainedVersion", {
        "artifactId": version["artifactId"], "versionId": version["versionId"],
    })
    require(remaining == before - {victim} and not listed
            and [topic(runner, topic_id) for topic_id in survivor_topics] == retained
            and frozen == after and provider.snapshot() == before_requests and version_after == version,
            "Deletion changed retained version IDs/body/hash, unrelated Topics, files or Provider work")
    runner.select_agent_chat(survivor)
    runner.screenshots["other-agent-topics-after-delete"] = runner.driver.get_screenshot_as_png()
    runner.station_readback["scopedDeletion"] = {
        "deletedAgentId": victim, "listedTargetTopics": listed, "retainedAgentId": survivor,
        "retainedTopics": retained, "workspaceBefore": frozen, "workspaceAfter": after,
        "providerRequestsBefore": len(before_requests), "providerRequestsAfter": len(provider.snapshot()),
        "retainedVersionBefore": version, "retainedVersionAfter": version_after,
    }
    runner.assertions.extend([
        {"id": "U21-native-active-work-impact-and-explicit-settlement", "status": "pass"},
        {"id": "U21-native-retained-original-version-and-user-files", "status": "pass"},
    ])
    runner.step("recover_actual_partial_deletion_in_original_dialog", lambda: run_partial_cleanup(runner, marker))
    require(frozen == _workspace_hashes(runner, workspace)
            and [topic(runner, topic_id) for topic_id in survivor_topics] == retained,
            "External cleanup changed retained user files or another Agent's Topics")
