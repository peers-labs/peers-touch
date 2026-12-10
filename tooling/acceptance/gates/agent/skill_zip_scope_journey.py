"""U19: personal ZIP library, immutable pins and explicit same-binding upgrade."""

from __future__ import annotations

import base64
import hashlib
import json
import re
import secrets
import zipfile
from typing import Any

from tooling.acceptance.gates.agent.chat_dashboard_session import ChatDashboardSession
from tooling.acceptance.gates.agent.chat_identity_scenarios import click_text
from tooling.acceptance.gates.agent.chat_model_scenarios import settings_section
from tooling.acceptance.gates.agent.chat_profile_scenarios import create_profile, prepare_prompt_fixture
from tooling.acceptance.gates.agent.clarification_restore_journey import choose_fixture_model
from tooling.acceptance.gates.agent.mcp_binding_revocation_journey import open_extensions, inventory
from tooling.acceptance.gates.agent.native_agent_runner import AgentNativeJourney, require, wait_until
from tooling.acceptance.gates.agent.workspace_read_journey import reveal_native_message
from tooling.acceptance.gates.agent.workspace_stop_journey import launch, turn_diagnostics


PERSONAL = 2
PRIVATE = 1


def personal_input(**values: Any) -> dict[str, Any]:
    return {"library_scope": PERSONAL, **values}


def foreign_skill_read_denials(
    runner: AgentNativeJourney, skill_id: str, owner_agent: str,
) -> dict[str, Any]:
    denied: dict[str, Any] = {}
    for command, values in (
        ("skills_get", personal_input(id=skill_id)),
        ("skills_versions", personal_input(id=skill_id)),
        ("skills_get", {"agent_id": owner_agent, "library_scope": PRIVATE, "id": skill_id}),
    ):
        rejection = runner.invoke_readback_command(command, values, expect_error=True)
        error = rejection.get("error")
        details = error.get("details") if isinstance(error, dict) else None
        require(
            rejection.get("rejected") is True and isinstance(error, dict)
            and error.get("code") == "NOT_FOUND" and isinstance(details, dict)
            and details.get("status") == 404 and details.get("error_code") == "AGENT_4004",
            f"{command} did not return the Skill owner's foreign-source rejection: {rejection}",
        )
        denied[command + ":" + str(values["library_scope"])] = rejection
    require(len(denied) == 3, "Other-account denial checks are incomplete")
    return denied


def matching_skill(
    runner: AgentNativeJourney, name: str, *, agent_id: str | None = None,
) -> dict[str, Any] | None:
    scope = personal_input() if agent_id is None else {
        "library_scope": PRIVATE, "agent_id": agent_id,
    }
    rows = runner.invoke_readback_command("skills_list", scope)["skills"]
    matches = [row for row in rows if row.get("name") == name]
    require(len(matches) <= 1, "Test Skill identity is ambiguous")
    return next(iter(matches), None)


def skill_reply(payload: dict[str, Any]) -> str:
    """Use only the actual last tool receipt; prompt text cannot supply the rule."""
    messages = payload.get("messages")
    if not isinstance(messages, list):
        raise ValueError("missing Provider messages")
    receipt = next((row for row in reversed(messages)
                    if isinstance(row, dict) and row.get("role") == "tool"), None)
    if receipt is None or not receipt.get("tool_call_id"):
        raise ValueError("missing actual skill_view receipt")
    content = str(receipt.get("content") or "")
    labels = set(re.findall(r"PRICE-[A-F0-9]+-V[12]", content))
    versions = set(re.findall(r"\*\*Version\*\*: ([12])", content))
    if len(labels) != 1 or len(versions) != 1:
        raise ValueError("missing or ambiguous rule in skill_view")
    label = next(iter(labels))
    if not label.endswith("-V" + next(iter(versions))):
        raise ValueError("Skill body differs from its pinned version")
    return label


def reveal_result(
    runner: AgentNativeJourney, turn_id: str, expected: str, phase: str,
) -> None:
    visible = wait_until(
        lambda: reveal_native_message(
            runner, f'[data-pt-agent-ordered-reading="{turn_id}"]',
        ),
        f"{phase}: actual completed Turn is visible", timeout=15,
    )
    require(expected in visible["text"], f"{phase}: native result does not display the actual label")
    runner.dom_evidence[phase] = visible


def consume(
    runner: AgentNativeJourney, fixture: dict[str, str], name: str,
    skill_id: str, version: int, rule: str, expected: str, phase: str,
) -> dict[str, Any]:
    provider = runner.minimum_provider_fixture
    runner.click_visible("[data-pt-agent-session-start]", "start an independent Skill Topic")
    choose_fixture_model(runner, fixture)
    with provider.server.request_lock:
        offset = len(provider.server.requests)
        provider.server.terminal_only = False
        provider.server.tool_name = "skill_view"
        provider.server.selected_tool_name = ""
        provider.server.tool_arguments = {"name": name}
        provider.server.expected_tool_result = rule
        provider.server.expected_system_documents = {"skillIndex": name, "skillBody": rule}
        provider.server.terminal_content = skill_reply
    turn = launch(runner, f"Call skill_view for {name} and apply its displayed rule.", wait_until)

    def terminal() -> dict[str, Any] | None:
        state = runner.runtime_snapshot()
        assistant = state.get("assistant") or {}
        if assistant.get("typedError") or (state.get("operation") or {}).get("runState") == "failed":
            raise RuntimeError(f"Skill consumption failed: {state}; requests={provider.snapshot()[offset:]}")
        return state if assistant.get("content") == expected and not assistant.get("loading") else None

    try:
        state = wait_until(terminal, f"{phase}: real skill_view result", timeout=40)
    except Exception:
        replay = turn_diagnostics(runner, turn)
        runner.station_readback[f"{phase}Failure"] = {
            "operation": turn, "runtime": runner.runtime_snapshot(), "replay": replay,
            "requests": provider.snapshot()[offset:],
        }
        runner.screenshots[f"{phase}-failed"] = runner.driver.get_screenshot_as_png()
        agent_id = replay["agentId"]
        require(agent_id in runner.lifecycle_fixture_ids, "Failed Skill Turn must belong to this fixture")
        runner.station_readback[f"{phase}FailureCleanup"] = runner.harness(
            "cancelWorkspaceReadFixtureTurn", {"agentId": agent_id}, timeout=30,
        )
        raise
    reveal_result(runner, turn["turnId"], expected, phase)
    requests = provider.snapshot()[offset:]
    runner.station_readback[f"{phase}ProviderObservation"] = {
        "operation": turn, "requests": requests,
    }
    # Background review and follow-up requests are not the streaming Turn.
    calls = [row for row in requests if row["stream"] and not row.get("followUpRequest")]
    require(len(calls) == 2 and all(row["authorizationPresent"] for row in calls)
            and calls[0]["selectedToolName"] == "skill_view"
            and calls[0]["systemDocuments"] == {"skillIndex": True, "skillBody": False}
            and calls[1]["hasExpectedToolResult"],
            "Skill consumption did not follow index -> actual skill_view -> Provider result")
    replay = turn_diagnostics(runner, turn)
    tools = replay.get("toolCalls") or []
    require(len(tools) == 1 and tools[0]["toolName"] == "skill_view"
            and tools[0]["status"] == 7 and rule in str(tools[0].get("result") or ""),
            "Original successful Skill tool receipt or its pinned bytes are missing")
    body_ref = f"skill:{skill_id}:version={version}"
    segments = [segment for ledger in replay.get("contextLedgers", [])
                for segment in ledger.get("segments", [])]
    require(any(body_ref in segment.get("sourceRefs", []) for segment in segments),
            "Original ContextLedger lost the exact Skill body pin")
    result = {"operation": turn, "requests": calls, "replay": replay, "label": expected,
              "skillId": skill_id, "version": version}
    runner.station_readback[phase] = result
    runner.screenshots[phase] = runner.driver.get_screenshot_as_png()
    return result


def run_skill_zip_scope(runner: AgentNativeJourney) -> None:
    marker = secrets.token_hex(6)
    name = f"u19-workspace-{marker}"
    labels = [f"PRICE-{marker.upper()}-V{version}" for version in (1, 2)]
    rules = [f"Display the harmless label {label}." for label in labels]
    docs = [f"---\nname: {name}\ndescription: Temporary U19 fixture\n---\n\n{rule}\n"
            for rule in rules]
    archive = runner.run_root / f"{name}.zip"
    with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_DEFLATED) as bundle:
        bundle.writestr("SKILL.md", docs[0])
    runner.step("sign_in", runner.login)
    runner.step("open_agent", runner.navigate_and_configure)
    runner.harness("setFoundationLocale", {"locale": "en"})
    target = runner.step("create_the_owned_agent", lambda: create_profile(runner))["agentId"]
    require(not matching_skill(runner, name) and not matching_skill(runner, name, agent_id=target),
            "This run must never overwrite an existing Skill")
    settings_section(runner, "skills")
    search = 'input[placeholder="Search by name, keyword, description..."]'
    runner.set_input_value(search, name, "show only the owned test Skill in Settings")
    runner.click_visible('[data-action-id="skills-upload-zip"]', "open actual Settings ZIP import")
    for action in ("validate", "import"):
        blocked = runner.wait_visible_element(
            f'[data-action-id="skill-zip-{action}"][aria-disabled="true"]',
            f"{action} before choosing a ZIP", attributes=("title",),
        )
        require(bool(blocked["attributes"].get("title")), f"Disabled {action} has no actionable reason")
    # Original WebKit upload bridge carries these actual archive bytes. Product
    # validation and import still run through the visible Settings controls.
    runner.driver.execute_script("""
      const input = document.querySelector('input[type="file"][accept=".zip"]');
      const bytes = Uint8Array.from(atob(arguments[1]), byte => byte.charCodeAt(0));
      const selection = new DataTransfer();
      selection.items.add(new File([bytes], arguments[0], {type: 'application/zip'}));
      input.files = selection.files;
      input.dispatchEvent(new Event('change', {bubbles: true}));
    """, archive.name, base64.b64encode(archive.read_bytes()).decode())
    runner.click_visible('[data-action-id="skill-zip-validate"]', "validate the actual ZIP")
    ready = '[data-action-id="skill-zip-import"]:not(:disabled):not([aria-disabled="true"])'
    runner.wait_visible_element(ready, "valid ZIP can be imported")
    runner.screenshots["validated-text-skill-zip"] = runner.driver.get_screenshot_as_png()
    runner.step("import_text_archive_through_settings", lambda: runner.click_visible(ready, "import fixture"))
    owned = wait_until(lambda: matching_skill(runner, name), "personal Settings library import", timeout=25)
    skill_id = owned["id"]
    runner.chat_skill_fixture_ids.append({"agentId": "", "skillId": skill_id, "libraryScope": PERSONAL})
    detail = runner.invoke_readback_command("skills_get", personal_input(id=skill_id))
    require(owned["libraryScope"] == PERSONAL and owned["ownerPtid"] == runner.actor_ptid
            and owned["agentId"] != target and rules[0] in detail["content"]
            and not matching_skill(runner, name, agent_id=target),
            "ZIP bytes or verified personal ownership differ from the accepted scope")
    runner.station_readback["import"] = {
        "skillId": skill_id, "name": name, "version": owned["version"],
        "libraryScope": PERSONAL, "ownerPtid": owned["ownerPtid"],
        "sourceContainer": owned["agentId"], "targetAgentId": target, "privateCopy": False,
        "zipSha256": hashlib.sha256(archive.read_bytes()).hexdigest(),
    }
    runner.wait_visible_element(f'[data-action-id="skill-delete-trigger-{skill_id}"]', "personal library row")
    runner.screenshots["settings-library-shows-import"] = runner.driver.get_screenshot_as_png()

    runner.harness("reconcileChatSuiteCapabilityProjection")
    open_extensions(runner, target)
    capability_id = f"skill:{skill_id}"
    manifest = next(row for row in inventory(runner, target)["manifests"]
                    if row["capabilityId"] == capability_id and row["version"] == "1")
    require(manifest["ownerPtid"] == runner.actor_ptid, "Catalog must carry verified personal owner")
    runner.click_visible('[data-pt-agent-extension-add="skill"]', "open actual Agent Skill picker")
    runner.set_input_value(".ant-modal input", name, "search the imported personal Skill")
    click_text(runner, ".ant-modal button strong", name)
    binding = wait_until(lambda: next(
        (row for row in inventory(runner, target)["bindings"]
         if row["capabilityId"] == capability_id and row["enabled"] and not row.get("tombstonedAt")), None,
    ), "actual personal Skill binding")
    require(binding["capabilityVersion"] == "1", "New binding must pin imported v1")
    runner.station_readback["initialBinding"] = binding
    runner.screenshots["imported-skill-bound"] = runner.driver.get_screenshot_as_png()
    runner.click_visible("[data-pt-agent-profile-back]", "return to owned Agent chat")
    runner.dashboard = ChatDashboardSession(runner)
    runner.dashboard.start()
    fixture = prepare_prompt_fixture(runner)
    runner.harness("reconcileChatSuiteModelProjection")
    runner.step("consume_pinned_v1", lambda: consume(
        runner, fixture, name, skill_id, 1, rules[0], labels[0], "consumed-v1",
    ))

    settings_section(runner, "skills")
    runner.set_input_value(search, name, "find the exact personal library row to publish")
    runner.click_visible(
        f'.sc-skill-card:has([data-action-id="skill-delete-trigger-{skill_id}"]) .sc-skill-card__identity',
        "open original personal Skill detail",
    )
    current = runner.wait_visible_element(
        '[data-action-id^="skill-rollback-trigger-"][aria-disabled="true"]',
        "actual current version cannot be rolled back to itself", attributes=("title",),
    )
    require(bool(current["attributes"].get("title")), "Current-version rollback has no actionable reason")
    runner.click_visible('[data-action-id="skill-detail-edit"]', "edit personal Skill body")
    runner.set_input_value("textarea.sc-skill-code-area, .sc-skill-code-area textarea", docs[1],
                           "publish the next version's rule")
    runner.click_visible('[data-action-id="skill-detail-save"]', "publish v2 through Settings")
    published = wait_until(lambda: (
        row if (row := matching_skill(runner, name)) and row["version"] == "2" else None
    ), "same personal Skill identity now publishes v2")
    runner.screenshots["published-library-v2"] = runner.driver.get_screenshot_as_png()
    runner.click_visible('[data-action-id="dialog.close"]', "close original Skill detail")
    runner.harness("reconcileChatSuiteCapabilityProjection")
    open_extensions(runner, target)
    pinned = next(row for row in inventory(runner, target)["bindings"]
                  if row["bindingId"] == binding["bindingId"] and not row.get("tombstonedAt"))
    require(pinned["capabilityVersion"] == "1" and pinned["revision"] == binding["revision"],
            "Publication silently changed the existing binding")
    row = f'[data-pt-agent-extension="{capability_id}"]'
    runner.wait_visible_element(row + '[data-pt-agent-extension-version="1"]', "Profile retains explicit v1")
    upgrade = f'[data-pt-agent-extension-upgrade="{capability_id}"][data-pt-agent-extension-target-version="2"]'
    runner.wait_visible_element(upgrade, "same bound row offers explicit v1 -> v2 upgrade")
    runner.screenshots["v1-binding-offers-v2-upgrade"] = runner.driver.get_screenshot_as_png()
    runner.click_visible("[data-pt-agent-profile-back]", "keep v1 before explicit upgrade")
    runner.step("consume_v1_after_v2_publication", lambda: consume(
        runner, fixture, name, skill_id, 1, rules[0], labels[0], "still-consumed-v1",
    ))
    open_extensions(runner, target)
    runner.click_visible(upgrade, "explicitly upgrade the same original binding to v2")
    upgraded = wait_until(lambda: next(
        (item for item in inventory(runner, target)["bindings"]
         if item["bindingId"] == binding["bindingId"] and item["capabilityVersion"] == "2"
         and not item.get("tombstonedAt")), None,
    ), "original binding revision commits v2")
    require(int(upgraded["revision"]) == int(binding["revision"]) + 1,
            "Upgrade must use the same binding under the original revision CAS")
    runner.screenshots["explicit-same-binding-upgrade"] = runner.driver.get_screenshot_as_png()
    runner.station_readback["publicationAndUpgrade"] = {
        "published": published, "beforeUpgrade": pinned, "afterUpgrade": upgraded,
    }
    runner.click_visible("[data-pt-agent-profile-back]", "use the upgraded binding")
    runner.step("consume_explicit_v2", lambda: consume(
        runner, fixture, name, skill_id, 2, rules[1], labels[1], "consumed-v2",
    ))

    runner.step("switch_to_other_reviewed_account", lambda: runner.switch_topic_isolation_actor(secondary=True))
    try:
        runner.navigate_and_configure(secondary_topic_actor=True)
        other = runner.harness("getCoreLifecycleAgentState")["agent"]
        other_agent = other["id"]
        require(not matching_skill(runner, name)
                and not any(item["capabilityId"] == capability_id
                            for item in inventory(runner, other_agent)["manifests"]),
                "Other account sees a foreign personal Skill or bindable catalog entry")
        denied = foreign_skill_read_denials(runner, skill_id, owned["agentId"])
        adopt = runner.invoke_readback_command("agent_capability_binding_upsert", {
            "binding": {
                "agentId": other_agent, "capabilityId": capability_id, "capabilityVersion": "2",
                "enabled": True, "approvalPolicy": manifest["defaultApprovalPolicy"],
                "expectedAgentVersion": int(runner.station_agent(other_agent)["version"]),
            },
            "expectedBindingRevision": 0, "idempotencyKey": f"u19-denied-{marker}",
        }, expect_error=True)
        require(adopt["rejected"] and adopt.get("error")
                and not any(row["capabilityId"] == capability_id
                            for row in inventory(runner, other_agent)["bindings"]),
                "Another account adopted the foreign personal version")
        runner.station_readback["otherAccountDenial"] = {
            "actorId": runner.secondary_actor["ptid"], "catalogAbsent": True, "reads": denied,
            "adopt": adopt,
        }
        runner.screenshots["other-account-personal-library-isolated"] = runner.driver.get_screenshot_as_png()
    finally:
        runner.switch_topic_isolation_actor(secondary=False)
    runner.navigate_and_configure()
    open_extensions(runner, target)
    runner.click_visible(f'[data-pt-agent-extension-remove="{capability_id}"]', "remove only this Skill binding")
    wait_until(lambda: not any(row["capabilityId"] == capability_id and not row.get("tombstonedAt")
                              for row in inventory(runner, target)["bindings"]), "binding is removed")
    retained = matching_skill(runner, name)
    history = runner.invoke_readback_command("skills_versions", personal_input(id=skill_id))
    require(retained and retained["id"] == skill_id and retained["version"] == "2"
            and any(int(row["version"]) == 1 for row in history["versions"]),
            "Unbinding deleted the personal Skill or immutable v1 history")
    runner.station_readback["unboundLibraryRetained"] = {"skill": retained, "history": history}
    runner.screenshots["unbound-profile-library-retained"] = runner.driver.get_screenshot_as_png()
    runner.click_visible("[data-pt-agent-profile-back]", "leave the unbound Profile")
    provider = runner.minimum_provider_fixture
    with provider.server.request_lock:
        offset = len(provider.server.requests)
        provider.server.terminal_only = True
        provider.server.terminal_content = f"Unbound control {marker}"
        provider.server.expected_system_documents = {"skillIndex": name, "skillBody": rules[1]}
    runner.harness("reconcileChatSuiteModelProjection")
    runner.click_visible("[data-pt-agent-session-start]", "start the unbound control Topic")
    choose_fixture_model(runner, fixture)
    turn = launch(runner, "Verify this fresh unbound Topic.", wait_until)
    state = wait_until(lambda: (
        row if ((row := runner.runtime_snapshot()).get("assistant") or {}).get("content")
        == provider.server.terminal_content and not row["assistant"].get("loading") else None
    ), "unbound model result")
    reveal_result(runner, turn["turnId"], provider.server.terminal_content, "unbound-control")
    calls = [row for row in provider.snapshot()[offset:]
             if row["stream"] and not row.get("followUpRequest")]
    replay = turn_diagnostics(runner, turn)
    require(len(calls) == 1 and calls[0]["systemDocuments"] == {"skillIndex": False, "skillBody": False}
            and not replay.get("toolCalls") and skill_id not in json.dumps(replay)
            and not any(label in state["assistant"]["content"] for label in labels),
            "Unbound Topic consumed the old Skill rule, tool or ContextLedger reference")
    runner.station_readback["unboundControl"] = {"requests": calls, "replay": replay, "operation": turn}
    runner.screenshots["unbound-control-passed"] = runner.driver.get_screenshot_as_png()
    runner.assertions.append({"id": "U19-personal-library-version-binding", "status": "pass"})
