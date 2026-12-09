"""Concrete original-model Mobile Journeys; every mutation uses the installed UI."""
from __future__ import annotations

import json
from collections.abc import Mapping
from datetime import datetime
from typing import Any
from urllib.parse import urlsplit

from tooling.acceptance.core import ArtifactSession, DriverError, RuntimeReuseContract, REPO_ROOT, SuiteRuntimeAction
from tooling.acceptance.core.provisioner import resolve_machine_profile_environment
from tooling.acceptance.core.redaction import redact_text
from tooling.acceptance.gates.agent.chat_dashboard_session import ChatDashboardSession
from tooling.acceptance.gates.agent.mobile_agent_journey import MobileAgentDirectoryGate
from tooling.acceptance.gates.agent.mobile_artifacts_native import MobileAgentArtifactJourney
from tooling.acceptance.gates.agent.mobile_materials_native import MobileAgentMaterialJourney
from tooling.acceptance.gates.chat.mobile_device_search import require
from tooling.acceptance.gates.mobile.simulator_e2e import _redacted_markup

GATE_ID = "mobile-agent-turns-native-e2e"
FIELD = 'textarea[aria-label="给 Agent 的请求"]'
SCENARIOS = tuple(
    f"{platform}-{operation}" for platform in ("ios", "android")
    for operation in (
        "directory", "model", "queue", "run-now", "clarification",
        "approval-create", "approval-reject", "material-cancel", "material-model",
        "artifact-versions",
    )
)


def original_turn(readback: dict, conversation: str, agent: str, turn: str) -> dict:
    replay = readback.get("turn", {}).get("replay") or {}
    require((replay.get("conversationId"), replay.get("agentId"), replay.get("turnId"))
            == (conversation, agent, turn), "Original Turn identity changed")
    return replay


def queued_request(entry: dict) -> dict:
    require(entry.get("queueEntryId") and entry.get("admittedTurnId"),
            "A pending request lacks its original queue or bound Turn identity")
    request = entry.get("requestSnapshot") or {}
    require(request.get("userInput") == entry.get("userInput"),
            "Queue text and its immutable request snapshot disagree")
    return request


class MobileAgentTurnsGate(MobileAgentDirectoryGate):
    SEARCH_SCENARIO = "agent-turns"
    scenario_gates = {SEARCH_SCENARIO: GATE_ID}
    scenario_metadata = {SEARCH_SCENARIO: {
        "phase": "Mobile Agent original model and Turn",
        "bom": ["V03", "V04 subset", "V05", "V06 subset", "V07 photo subset", "V08 import/output subset", "V10 creation subset"],
        "spec": ["MA-A02 subset", "MA-A03 photo subset", "MA-A04 subset", "MA-A05 import/output subset", "MA-A07 navigation subset", "MA-A11 creation subset"],
    }}
    scenario_ids = SCENARIOS
    evidence_namespace = "mobile-agent-turns"
    runtime_reuse = RuntimeReuseContract.from_dict({
        "scope": "suite", "entryCheckId": "mobile-agent-turns", "scenarioIds": list(SCENARIOS),
        "maxProvisioningRuns": 1, "maxClientLaunches": 3, "minWarmReuseRate": 0.75,
        "requireAttachOnlyScenarios": True, "requireReceiverVisibleProof": True,
        "allowClientReplacement": False,
    })
    unproven_scope = [
        "queue-CAS-competition", "decision-competition", "other-write-approvals",
        "other-material-types-and-camera", "material-permission-refusal",
        "artifact-generation-and-external-share-receiver", "process-kill",
        "physical-lifecycle", "management", "extensions", "reminders",
        "cross-device-execution", "platform-tools", "accessibility",
    ]

    def run_scenario(self, scenario_id: str, artifacts: ArtifactSession, session: Any, token: str) -> dict:
        operation = {
            "directory": self.directory, "model": self.model_history,
            "queue": self.queue, "clarification": self.clarification,
            "run-now": self.run_now,
            "approval-create": self.approval_create, "approval-reject": self.approval_reject,
            "material-cancel": self.material_cancel,
            "material-model": self.material_model,
            "artifact-versions": self.artifact_versions,
        }[scenario_id.split("-", 1)[1]]
        return operation(artifacts, session, token)

    def model_selection(self) -> tuple[str, str]:
        _, _, _, profile = resolve_machine_profile_environment(REPO_ROOT)
        provider = profile.get("PT_AGENT_PROVIDER_ID", "").strip()
        model = profile.get("PT_AGENT_DEFAULT_MODEL_ID", "").strip()
        require(provider and model, "Original Profile real Provider/model selection is missing")
        return provider, model

    def prepare_suite(
        self, artifacts: ArtifactSession, manifest: Mapping[str, Any], sessions: Mapping[str, Any],
    ) -> None:
        """Prepare one original Dashboard and both Actor grants before scenarios."""
        actors = self._load_actors(artifacts, manifest)
        require(len({actor.station_url for actor in actors.values()}) == 1,
                "Mobile model Suite requires one original Station")
        self.station_url = next(iter(actors.values())).station_url
        self.runtime_manifest = manifest
        self.screenshots: dict[str, bytes] = {}
        self.dashboard = ChatDashboardSession(self)
        self.dashboard.start()
        self.suite_runtime_ledger.record(SuiteRuntimeAction.CLIENT_LAUNCH, resource_id="dashboard:operator")
        self.suite_runtime_ledger.record(SuiteRuntimeAction.LOGIN, resource_id="dashboard:operator")
        provider_id, model_id = self.model_selection()
        _, _, _, profile = resolve_machine_profile_environment(REPO_ROOT)
        expected_endpoint = profile.get("PT_AGENT_PROVIDER_BASE_URL", "").rstrip("/")
        expected = urlsplit(expected_endpoint)
        require(expected.scheme == "https" and expected.hostname
                and expected.hostname not in {"localhost", "127.0.0.1", "::1"}
                and not expected.username and not expected.password,
                "Original Profile real Provider endpoint is invalid")
        key = profile.get("PT_AGENT_PROVIDER_API_KEY", "").strip()
        if key:
            self.dashboard.prepare_existing_live_provider(provider_id, key, expected_endpoint)
        provider = self.dashboard.api("provider/get", {"provider_id": provider_id})["provider"]
        credential = self.dashboard.api("credential/status", {"provider_id": provider_id})["status"]
        endpoint = urlsplit(provider.get("base_url", ""))
        require(provider.get("runtime_kind") in {"http", ""}
                and endpoint.scheme == "https" and endpoint.hostname
                and endpoint.hostname not in {"localhost", "127.0.0.1", "::1"}
                and expected_endpoint and provider.get("base_url", "").rstrip("/") == expected_endpoint
                and not endpoint.username and not endpoint.password
                and credential.get("configured") and provider.get("enabled"),
                "Prepare the approved vendor Provider at its original owner after reset; no configured real model is available")
        self.dashboard.grant_existing_model(
            provider_id, model_id, actor_ptids=tuple(actor.ptid for actor in actors.values()),
        )
        artifacts.write_json(
            f"{self.evidence_namespace}/live-model-source.json",
            {"providerId": provider_id, "modelId": model_id, "endpointHost": endpoint.hostname,
             "actorPtids": [actor.ptid for actor in actors.values()], "credentialConfigured": True},
            role="mobile-agent-live-model-source",
        )
        # Before scenarios, the original lifecycle owner rebinds the same
        # authenticated runtime to the newly granted catalog. This Fixture
        # preparation does not prove native model-recovery UX.
        for session in sessions.values():
            session.call_action("lifecycle.suspend")
            session.call_action("lifecycle.resume")
            self.click(session, '[data-route-id="tab:agent"]')
            self.ready(session)
            require(any(row.get("providerId") == provider_id and row.get("id") == model_id
                        and row.get("enabled") for row in self.snapshot(session)["models"]),
                    "Original runtime did not reconcile the prepared model grant")
        self.material_journey = MobileAgentMaterialJourney(self)
        self.material_journey.prepare_suite(artifacts, dict(sessions))
        self.artifact_journey = MobileAgentArtifactJourney(self)
        self.artifact_journey.prepare_suite(artifacts, dict(sessions), actors)

    def _cleanup_sessions(self, artifacts: Any) -> None:
        try:
            try:
                try:
                    artifact = getattr(self, "artifact_journey", None)
                    if artifact is not None:
                        artifact.cleanup()
                finally:
                    material = getattr(self, "material_journey", None)
                    if material is not None:
                        material.cleanup()
            finally:
                super()._cleanup_sessions(artifacts)
        finally:
            dashboard = getattr(self, "dashboard", None)
            if dashboard is not None:
                try:
                    dashboard.stop()
                except Exception as error:
                    self.cleanup.append({"resource": "mobile-agent-dashboard-model-fixture",
                                         "status": "failed", "errorType": type(error).__name__,
                                         "reason": redact_text(str(error))})
                else:
                    self.cleanup.append({"resource": "mobile-agent-dashboard-model-fixture", "status": "passed"})

    def new_conversation(self, session: Any) -> tuple[str, str]:
        initial = self.ready(session)
        peer = next((row for row in initial["agents"] if row.get("builtinKey") == "peer"), None)
        require(peer is not None, "Original personal Peer is missing")
        self.click(session, self.control("agent.create"))
        self.click(session, self.control("agent.create.task"))
        self.click(session, self.control(f"agent.task.choose.{peer['agentId']}"))
        self._wait_ui(session, FIELD, "original native Agent composer")
        opened = self.ready(session)
        require(opened["selectedConversationId"] not in {
            row["conversationId"] for row in initial["conversations"]
        }, "New Task reused an existing Conversation")
        provider, model = self.model_selection()
        require(any(row.get("providerId") == provider and row.get("id") == model
                    and row.get("enabled") for row in opened["models"]),
                "Original Suite actor lacks its configured real model; prepare it at the Provider owner")
        self.click(session, self.control("composer.model"))
        selector = session.execute_script("""
const node = [...document.querySelectorAll('[data-pt-agent-model-provider]')]
  .find(row => row.dataset.ptAgentModelProvider === arguments[0]
    && row.dataset.ptAgentModelId === arguments[1]);
return node?.closest('[data-action-id]')?.dataset.actionId || '';
""", provider, model)
        require(selector, "Configured real model is absent from the original native picker")
        # Model IDs use the original JSON pair format, so pass the exact attribute
        # through JSON string escaping rather than treating it as an identifier.
        self.click(session, f"[data-action-id={json.dumps(selector, ensure_ascii=False)}]")
        self.wait(session, """
const picker = document.querySelector('[data-pt-agent-model-picker]');
return picker?.dataset.ptAgentSelectedProvider === arguments[0]
  && picker?.dataset.ptAgentSelectedModel === arguments[1]
  && picker?.dataset.ptAgentModelInherited === 'false';
""", "original native model selection", provider, model)
        return opened["selectedConversationId"], peer["agentId"]

    def input(self, session: Any, selector: str, value: str) -> None:
        self._wait_ui(session, selector, "native text field")
        element = session.find_element("css selector", selector)
        session.clear_element(element)
        session.send_keys(element, value)
        self.wait(session, "return document.querySelector(arguments[0])?.value === arguments[1];",
                  "native text acknowledgement", selector, value)

    def send(self, session: Any, text: str) -> str:
        before = {row["messageId"] for row in self.snapshot(session)["messages"]}
        self.input(session, FIELD, text)
        self.click(session, self.control("agent.send"))
        def accepted() -> str | None:
            rows = [row for row in self.snapshot(session)["messages"]
                    if row["messageId"] not in before and row["role"] == "user" and row["content"] == text]
            require(len(rows) <= 1, "Native send produced duplicate accepted user messages")
            return rows[0].get("turnId") if rows else None
        return self._wait_for_value(accepted, "one original accepted user message")

    def readback(self, session: Any, conversation: str, agent: str, turn: str = "") -> dict:
        return session.call_action("agent.station.readback", {
            "agentId": agent, "conversationId": conversation, **({"turnId": turn} if turn else {}),
        })

    def completed(self, session: Any, turn: str) -> str:
        script = """
const row = [...document.querySelectorAll('[data-mobile-agent-turn]')]
  .find(node => node.dataset.mobileAgentTurn === arguments[0]);
if (row && ['failed', 'stopped'].includes(row.dataset.phase))
  throw new Error('Original live-model Turn failed: ' + row.innerText);
return row?.dataset.phase === 'complete' && row.querySelector('.ptc-mobile-agent-answer')?.innerText;
"""
        value = self._wait_for_value(
            lambda: session.execute_script(script, turn) or None,
            "visible original model completion", timeout_seconds=150,
        )
        require(isinstance(value, str) and value.strip(), "Completed Turn has no visible answer")
        return value

    def proof(self, artifacts: ArtifactSession, session: Any, name: str, original: dict) -> dict:
        reference = artifacts.write_json(
            f"{self.evidence_namespace}/{session.client_id}/{name}-original.json", original,
            role=f"mobile-agent-station-readback/{session.client_id}/{name}",
        )
        return {
            "uiAction": f"{session.client_id}:{name}:native-input-and-click",
            "receiverAssertion": f"{session.client_id}:{name}:original-visible-result",
            "supportingObservation": f"{session.client_id}:{name}:original-station-readback",
            "original": reference.to_dict(), "capture": self.observe(artifacts, session, name),
        }

    def leave(self, session: Any) -> None:
        self.click(session, '[aria-label="返回 Agent"]')
        self.click(session, self.control("segment.tasks"))

    def model_history(self, artifacts: ArtifactSession, session: Any, token: str) -> dict:
        conversation, agent = self.new_conversation(session)
        turn = self.send(session, f"请计算 17×19，并在答案中原样保留标识 {token}。不要调用工具。")
        answer = self.completed(session, turn)
        require("323" in answer and token in answer, "The real model did not answer the original request")
        original = self.readback(session, conversation, agent, turn)
        replay = original_turn(original, conversation, agent, turn)
        require(replay.get("status") == "AGENT_TURN_STATUS_COMPLETED",
                "Visible model completion has no original completed Turn")
        calls = replay.get("trace", {}).get("providerCalls") or []
        provider, model = self.model_selection()
        require(calls and all(row.get("provider") == provider and row.get("model") for row in calls),
                "Original completed Turn has no pinned real Provider invocation")
        attempts = replay.get("attempts") or []
        require(attempts and all(
            (row.get("runtimeSnapshot") or {}).get("providerId") == provider
            and (row.get("runtimeSnapshot") or {}).get("modelId") == model
            for row in attempts
        ), "Original attempts did not retain the selected Provider/model endpoint")
        messages = original.get("messages", {}).get("messages") or []
        assistants = [row for row in messages if row.get("turnId") == turn
                      and row.get("role") == "MESSAGE_ROLE_ASSISTANT"]
        require(len(assistants) == 1 and token in assistants[0].get("content", "")
                and "323" in assistants[0].get("content", ""),
                "Native answer has no matching original persisted assistant message")
        persisted = assistants[0]
        require(any(row.get("messageId") == persisted["messageId"]
                    and row.get("role") == "assistant" and row.get("content") == persisted["content"]
                    for row in self.snapshot(session)["messages"]),
                "Native message content differs from the original persisted answer")
        self.wait(session, """
const row = [...document.querySelectorAll('[data-mobile-agent-turn]')]
  .find(node => node.dataset.mobileAgentTurn === arguments[0]);
return row?.querySelector('.ptc-mobile-agent-answer')?.dataset.mobileAgentMessage === arguments[1];
""", "visible original persisted assistant identity", turn, persisted["messageId"])
        draft = token + "-未发送"
        self.input(session, FIELD, draft)
        self.leave(session)
        self.click(session, self.control(f"agent.topic.{conversation}"))
        reopened = self.completed(session, turn)
        require(answer == reopened, "Reopening changed the original answer")
        self.wait(session, "return document.querySelector(arguments[0])?.value === arguments[1];",
                  "native draft alongside original history", FIELD, draft)
        result = self.proof(artifacts, session, "model-history", original)
        self.leave(session)
        return result

    def question(self, session: Any, turn: str) -> None:
        script = """
const row = [...document.querySelectorAll('[data-mobile-agent-turn]')]
  .find(node => node.dataset.mobileAgentTurn === arguments[0]);
return row?.dataset.phase === 'clarification' && !!row.querySelector('[aria-label="补充你的回答"]');
"""
        self._wait_for_value(
            lambda: session.execute_script(script, turn) or None,
            "original model-generated ask_user", timeout_seconds=150,
        )

    def queue(self, artifacts: ArtifactSession, session: Any, token: str) -> dict:
        conversation, agent = self.new_conversation(session)
        turn = self.send(session, f"必须先调用 ask_user 问我选甲还是乙；在我决定前等待。验收标识 {token}。")
        self.question(session, turn)
        texts = [f"只回答原样标识 {token}-排队-{index}。" for index in (1, 2)]
        for text in texts:
            self.input(session, FIELD, text)
            self.click(session, self.control("agent.send"))
            self._wait_for_value(
                lambda: next((row for row in (self.snapshot(session).get("queue") or {}).get("entries", [])
                              if row.get("userInput") == text), None),
                "original naturally queued request",
            )
        queued = self.readback(session, conversation, agent)["queue"].get("entries") or []
        require(len(queued) == 2, "Expected exactly two original pending requests")
        pinned = [queued_request(row) for row in queued]
        self.input(session, FIELD, token + "-独立草稿")
        self.click(session, self.control("agent.queue.expand"))
        self.click(session, self.control(f"agent.queue.edit.{queued[0]['queueEntryId']}"))
        self.wait(session, "return document.querySelector(arguments[0])?.value === arguments[1];",
                  "original queue editor request", FIELD, texts[0])
        edited_text = texts[0] + "-已编辑"
        self.input(session, FIELD, edited_text)
        self.click(session, self.control("agent.queue.edit.save"))
        self.wait(session, "return document.querySelector(arguments[0])?.value === arguments[1];",
                  "normal draft after editing queue", FIELD, token + "-独立草稿")
        def edited() -> dict | None:
            value = self.readback(session, conversation, agent)
            entries = value["queue"].get("entries") or []
            return value if len(entries) == 2 and entries[0].get("userInput") == edited_text else None
        updated = self._wait_for_value(edited, "original queue edit readback")
        entries = updated["queue"]["entries"]
        require([row["queueEntryId"] for row in entries] == [row["queueEntryId"] for row in queued]
                and [row["admittedTurnId"] for row in entries] == [row["admittedTurnId"] for row in queued]
                and int(entries[0].get("revision", 0)) > int(queued[0].get("revision", 0)),
                "Editing changed stable queue/Turn identity or lost its revision")
        after_request = queued_request(entries[0])
        require({key: value for key, value in pinned[0].items() if key != "userInput"}
                == {key: value for key, value in after_request.items() if key != "userInput"},
                "Text-only queue edit changed a pinned model, capability or attachment")
        self.click(session, self.control("agent.stop"))
        self.click(session, self.control("agent.stop.all"))
        def stopped() -> dict | None:
            value = self.readback(session, conversation, agent, turn)
            replay = original_turn(value, conversation, agent, turn)
            queue = value["queue"]
            return value if replay.get("status") == "AGENT_TURN_STATUS_CANCELLED" \
                and queue.get("paused") and not queue.get("pendingControlCommandId") else None
        stopped_original = self._wait_for_value(stopped, "original stop-all cancellation barrier")
        require([row["queueEntryId"] for row in stopped_original["queue"].get("entries", [])]
                == [row["queueEntryId"] for row in entries],
                "Stop all deleted or promoted an accepted pending request")
        stop_capture = self.proof(artifacts, session, "queue-stopped", stopped_original)
        self.click(session, self.control("agent.queue.pause"))
        completed = []
        for entry in entries:
            self.completed(session, entry["admittedTurnId"])
            value = self.readback(session, conversation, agent, entry["admittedTurnId"])
            original_turn(value, conversation, agent, entry["admittedTurnId"])
            matching = [row for row in value["messages"].get("messages", [])
                        if row.get("turnId") == entry["admittedTurnId"]
                        and row.get("role") == "MESSAGE_ROLE_USER"]
            require(len(matching) == 1 and matching[0].get("content") == entry["userInput"],
                    "Resume duplicated or changed the original promoted request")
            completed.append(value)
        final = self.readback(session, conversation, agent)
        require(not final["queue"].get("entries"), "Completed queue still has pending requests")
        result = self.proof(artifacts, session, "queue-resumed", {"final": final, "completed": completed})
        result["stop"] = stop_capture
        self.leave(session)
        return result

    def clarification(self, artifacts: ArtifactSession, session: Any, token: str) -> dict:
        conversation, agent = self.new_conversation(session)
        turn = self.send(session, f"先使用 ask_user 问我选择甲还是乙，等我回答后仅回复我的回答。标识 {token}。")
        self.question(session, turn)
        before = original_turn(self.readback(session, conversation, agent, turn), conversation, agent, turn)
        waiting = [row for row in before.get("toolCalls", [])
                   if row.get("toolName") == "ask_user" and row.get("status") == "TOOL_CALL_STATUS_WAITING_APPROVAL"]
        require(len(waiting) == 1, "Expected exactly one original pending model question")
        arguments = json.loads(waiting[0].get("redactedArguments") or "{}")
        choices = arguments.get("choices") or []
        require(isinstance(choices, list) and all(isinstance(value, str) for value in choices),
                "Original model question has malformed choices")
        response = choices[0] if choices else token + "-甲"
        self.input(session, 'input[aria-label="补充你的回答"]', response)
        self.click(session, self.control("agent.answer.submit"))
        answer = self.completed(session, turn)
        require(response in answer, "Original model continuation lost the actual user answer")
        original = self.readback(session, conversation, agent, turn)
        replay = original_turn(original, conversation, agent, turn)
        decided = [row for row in replay.get("toolCalls", []) if row.get("toolCallId") == waiting[0]["toolCallId"]]
        require(len(decided) == 1 and decided[0].get("decisionId") and decided[0].get("approved")
                and decided[0].get("status") == "TOOL_CALL_STATUS_SUCCEEDED",
                "Question continuation has no single original accepted decision")
        users = [row for row in original["messages"].get("messages", [])
                 if row.get("role") == "MESSAGE_ROLE_USER"]
        require(len(users) == 1, "Clarification answer incorrectly submitted another user Turn")
        result = self.proof(artifacts, session, "clarification", original)
        self.leave(session)
        return result

    def run_now(self, artifacts: ArtifactSession, session: Any, token: str) -> dict:
        """Interrupt the original Turn, run the selected request, retain pause."""
        conversation, agent = self.new_conversation(session)
        active = self.send(session, f"必须先调用 ask_user 问我选甲还是乙；在我决定前等待。标识 {token}。")
        self.question(session, active)
        for index in (1, 2):
            text = f"不调用工具，仅原样回答 {token}-插队-{index}。"
            self.input(session, FIELD, text)
            self.click(session, self.control("agent.send"))
            self._wait_for_value(
                lambda: next((row for row in (self.snapshot(session).get("queue") or {}).get("entries", [])
                              if row.get("userInput") == text), None),
                "original pending request before run-now",
            )
        self.click(session, self.control("agent.queue.pause"))
        before = self._wait_for_value(
            lambda: value if (value := self.readback(session, conversation, agent))["queue"].get("paused") else None,
            "original queue paused before run-now",
        )
        entries = before["queue"].get("entries") or []
        require(len(entries) == 2, "Run-now requires two distinct original pending requests")
        first, selected = entries
        requests = [queued_request(row) for row in entries]
        draft = token + "-插队保留草稿"
        self.input(session, FIELD, draft)
        self.click(session, self.control("agent.queue.expand"))
        self.click(session, self.control(f"agent.queue.run-now.{selected['queueEntryId']}"))
        answer = self.completed(session, selected["admittedTurnId"])
        require(token + "-插队-2" in answer, "Run-now did not render the selected original request's answer")
        stopped = self.readback(session, conversation, agent, active)
        selected_original = self.readback(session, conversation, agent, selected["admittedTurnId"])
        old_turn = original_turn(stopped, conversation, agent, active)
        new_turn = original_turn(selected_original, conversation, agent, selected["admittedTurnId"])
        require(old_turn.get("status") == "AGENT_TURN_STATUS_CANCELLED"
                and new_turn.get("status") == "AGENT_TURN_STATUS_COMPLETED",
                "Run-now lacks the original cancelled Turn and selected completed Turn")
        ended, started = old_turn.get("endedAt"), new_turn.get("startedAt")
        require(isinstance(ended, str) and isinstance(started, str)
                and datetime.fromisoformat(started.replace("Z", "+00:00"))
                >= datetime.fromisoformat(ended.replace("Z", "+00:00")),
                "Selected execution started before the original cancellation terminal")
        final_queue = selected_original["queue"]
        remaining = final_queue.get("entries") or []
        require(final_queue.get("paused") and not final_queue.get("pendingControlCommandId")
                and not final_queue.get("runNextQueueEntryId") and len(remaining) == 1
                and remaining[0]["queueEntryId"] == first["queueEntryId"]
                and remaining[0]["admittedTurnId"] == first["admittedTurnId"]
                and queued_request(remaining[0]) == requests[0],
                "Run-now lost pause, promoted another request or changed the remaining request")
        users = [row for row in selected_original["messages"].get("messages", [])
                 if row.get("turnId") == selected["admittedTurnId"] and row.get("role") == "MESSAGE_ROLE_USER"]
        require(len(users) == 1 and users[0].get("content") == requests[1]["userInput"],
                "Run-now changed or duplicated the selected accepted request")
        require(not any(row.get("turnId") == first["admittedTurnId"]
                        for row in selected_original["messages"].get("messages", [])),
                "The unselected paused request was admitted")
        self.wait(session, "return document.querySelector(arguments[0])?.value === arguments[1];",
                  "independent draft after run-now", FIELD, draft)
        self.wait(session, """
const queue = document.querySelector('[data-mobile-agent-queue]');
return queue?.dataset.paused === 'true'
  && !!queue.querySelector('[data-queue-request="' + arguments[0] + '"]')
  && !queue.querySelector('[data-queue-request="' + arguments[1] + '"]');
""", "visible paused remainder after selected execution", first["queueEntryId"], selected["queueEntryId"])
        result = self.proof(artifacts, session, "run-now", {
            "before": before, "stopped": stopped, "selected": selected_original,
        })
        self.leave(session)
        return result

    def approval_create(self, artifacts: ArtifactSession, session: Any, token: str) -> dict:
        return self.agent_creation_decision(artifacts, session, token, allow=True)

    def approval_reject(self, artifacts: ArtifactSession, session: Any, token: str) -> dict:
        return self.agent_creation_decision(artifacts, session, token, allow=False)

    def agent_creation_decision(
        self, artifacts: ArtifactSession, session: Any, token: str, *, allow: bool,
    ) -> dict:
        """Approve or refuse the model's original ordinary-Agent creation."""
        conversation, agent = self.new_conversation(session)
        baseline = {row["agentId"] for row in self.snapshot(session)["agents"]}
        expected = {"name": token, "description": "原生审批验收", "agent_config_prompt": "仅整理当前用户提供的材料。"}
        turn = self.send(session, "请使用 agent_create 创建一个普通私人 Agent，参数必须完全等于 "
                         + json.dumps(expected, ensure_ascii=False)
                         + "。调用前等待我的原操作审批；拒绝后不得重提或创建，直接说明未创建。")
        self._wait_for_value(lambda: session.execute_script("""
const row = [...document.querySelectorAll('[data-mobile-agent-turn]')]
  .find(node => node.dataset.mobileAgentTurn === arguments[0]);
return row?.dataset.phase === 'approval'
  && !!row.querySelector('[data-action-id="agent.approval.' + arguments[0] + '"]');
""", turn) or None, "original model-proposed Agent write approval", timeout_seconds=150)
        before = self.readback(session, conversation, agent, turn)
        replay = original_turn(before, conversation, agent, turn)
        proposals = [row for row in replay.get("toolCalls", []) if row.get("toolName") == "agent_create"]
        require(len(proposals) == 1 and proposals[0].get("status") == "TOOL_CALL_STATUS_WAITING_APPROVAL"
                and proposals[0].get("approvalId") and not proposals[0].get("decisionId")
                and json.loads(proposals[0].get("redactedArguments") or "{}") == expected,
                "The pending write does not match the original approved parameters")
        require({row["agentId"] for row in self.snapshot(session)["agents"]} == baseline,
                "Model proposal created an Agent before the actual approval")
        self.input(session, FIELD, token + "-审批保留草稿")
        self.click(session, self.control(f"agent.approval.{turn}"))
        self.click(session, '.ptc-mobile-agent-layer details > summary')
        self.wait(session, """
const layer = document.querySelector('[data-agent-layer-kind="approval"]');
const details = layer?.querySelector('details');
if (!details?.open) return false;
const value = JSON.parse(details.querySelector('pre')?.innerText || '{}');
return JSON.stringify(Object.entries(value).sort()) === JSON.stringify(Object.entries(arguments[0]).sort());
""", "visible exact original write parameters", expected)
        preview = self.proof(artifacts, session, "approval-preview-" + ("allow" if allow else "reject"), before)
        self.click(session, self.control("agent.approval.allow" if allow else "agent.approval.reject"))
        answer = self.completed(session, turn)
        original = self.readback(session, conversation, agent, turn)
        settled = original_turn(original, conversation, agent, turn)
        calls = [row for row in settled.get("toolCalls", []) if row.get("toolName") == "agent_create"]
        require(len(calls) == 1 and calls[0].get("toolCallId") == proposals[0]["toolCallId"]
                and calls[0].get("approvalId") == proposals[0]["approvalId"] and calls[0].get("decisionId")
                and int(calls[0].get("decisionRevision", 0)) > int(proposals[0].get("decisionRevision", 0))
                and bool(calls[0].get("approved")) == allow
                and calls[0].get("status") == ("TOOL_CALL_STATUS_SUCCEEDED" if allow else "TOOL_CALL_STATUS_DENIED"),
                "Write continuation has no single matching original approval decision")
        require(len([row for row in original["messages"].get("messages", [])
                     if row.get("role") == "MESSAGE_ROLE_USER"]) == 1,
                "Write approval submitted another user Turn")
        self.wait(session, "return document.querySelector(arguments[0])?.value === arguments[1];",
                  "independent draft after write decision", FIELD, token + "-审批保留草稿")
        created_original = None
        if allow:
            def created() -> dict | None:
                rows = [row for row in self.snapshot(session)["agents"] if row.get("name") == token]
                require(len(rows) <= 1, "Original creation produced duplicate named Agents")
                return rows[0] if rows and rows[0]["agentId"] not in baseline else None
            row = self._wait_for_value(created, "original created Agent event reconciliation")
            created_original = session.call_action("agent.station.readback", {"agentId": row["agentId"]})
            persisted = created_original["agent"].get("agent") or {}
            tool_result = json.loads(calls[0].get("result") or "{}")
            require(isinstance(tool_result, dict) and tool_result.get("agent") == persisted,
                    "Created Agent readback differs from the original ToolCall result")
            require(persisted.get("agentId") == row["agentId"] and persisted.get("name") == token
                    and persisted.get("description") == expected["description"]
                    and persisted.get("agentConfigPrompt") == expected["agent_config_prompt"]
                    and persisted.get("version") == row["version"]
                    and persisted.get("ownerActorPtid") == self.snapshot(session)["scope"]["actorPtid"]
                    and not persisted.get("builtinKey") and calls[0].get("resultId")
                    and {item["agentId"] for item in self.snapshot(session)["agents"]} - baseline == {row["agentId"]},
                    "Approved creation differs from the original private Agent and tool result")
        else:
            require(not calls[0].get("executionAttemptCount") and not calls[0].get("stationEffectStartedAt")
                    and not calls[0].get("resultId")
                    and {row["agentId"] for row in self.snapshot(session)["agents"]} == baseline,
                    "Refused creation executed a write or changed the Agent directory")
            require(answer.strip(), "Refused write has no visible model continuation")
        result = self.proof(artifacts, session, "approval-" + ("created" if allow else "refused"), original)
        result["preview"] = preview
        self.leave(session)
        self.click(session, self.control("segment.agents"))
        if allow:
            self.wait(session, "return document.querySelector(arguments[0])?.innerText.includes(arguments[1]);",
                      "created original Agent visible in native directory", self.control(f"agent.open.{row['agentId']}"), token)
        else:
            self.wait(session, """
return ![...document.querySelectorAll('[data-action-id^="agent.open."]')]
  .some(node => node.innerText.includes(arguments[0]));
""", "refused Agent absent from native directory", token)
        result["directory"] = self.observe(artifacts, session, "approval-directory-" + ("allow" if allow else "reject"))
        if created_original is not None:
            result["createdOriginal"] = artifacts.write_json(
                f"{self.evidence_namespace}/{session.client_id}/approval-created-agent.json",
                created_original, role=f"mobile-agent-created-original/{session.client_id}",
            ).to_dict()
        self.click(session, self.control("segment.tasks"))
        return result

    def material_cancel(self, artifacts: ArtifactSession, session: Any, token: str) -> dict:
        """Cancel the real OS photo picker; no synthetic picker callback."""
        conversation, agent = self.new_conversation(session)
        self.input(session, FIELD, token + "-选取取消后保留")
        def settled_draft() -> dict | None:
            draft = self.snapshot(session).get("draft") or {}
            return draft if draft.get("requestSnapshot", {}).get("userInput") == token + "-选取取消后保留" \
                and not draft.get("pendingModelChange") and not draft.get("pendingCommandId") else None
        draft = self._wait_for_value(settled_draft, "original durable material draft and settled model")
        self.click(session, self.control("agent.attach"))
        self.click(session, self.control("agent.picker.photo"))
        session.switch_to_native()

        def cancel_control() -> str | None:
            if session.platform == "ios":
                return self._find_native_photo_cancel(session)
            try:
                # Only an external OS picker control qualifies. A Close button
                # in our WebView cannot stand in for cancelling Photo Picker.
                return session.find_element("xpath", """
//*[(@class='android.widget.Button' or @class='android.widget.ImageButton')
 and @displayed='true' and @enabled='true'
 and (contains(@package,'providers.media') or contains(@package,'photopicker')
      or contains(@resource-id,'providers.media') or contains(@resource-id,'photopicker'))
 and (@text='Cancel' or @text='取消' or @content-desc='Cancel'
      or @content-desc='取消' or @content-desc='Close' or @content-desc='关闭')]
""".strip())
            except DriverError:
                return None

        self._wait_for_value(cancel_control, "real OS photo picker cancellation control")
        base = f"{self.evidence_namespace}/{session.client_id}/material-picker"
        native = artifacts.write_bytes(
            f"{base}.xml", _redacted_markup(session.get_page_source()),
            role=f"mobile-agent-os-picker/{session.client_id}", media_type="application/xml",
        )
        image = artifacts.write_bytes(
            f"{base}.png", session.screenshot_bytes(),
            role=f"mobile-agent-os-picker-image/{session.client_id}", media_type="image/png",
        )
        # Read the current control after capture; presentation can replace it.
        session.click_element(self._wait_for_value(cancel_control, "current OS picker Cancel"))
        self._wait_for_value(lambda: True if cancel_control() is None else None,
                             "OS photo picker dismissed by native Cancel")
        session.switch_to_app_webview()
        self.wait(session, "return document.querySelector(arguments[0])?.value === arguments[1];",
                  "visible original draft after OS cancellation", FIELD, token + "-选取取消后保留")
        after = self.snapshot(session)
        require(after.get("draft") == draft and after.get("selectedConversationId") == conversation,
                "Cancelling OS selection changed the encrypted draft or original Conversation")
        original = self.readback(session, conversation, agent)
        require(not original["messages"].get("messages") and not original["queue"].get("entries"),
                "Cancelling material selection submitted an original message or queued request")
        result = self.proof(artifacts, session, "material-cancel", original)
        result["nativePicker"] = {"accessibility": native.to_dict(), "screenshot": image.to_dict()}
        self.leave(session)
        return result

    def material_model(self, artifacts: ArtifactSession, session: Any, token: str) -> dict:
        return self.material_journey.select_and_read(artifacts, session, token)

    def artifact_versions(self, artifacts: ArtifactSession, session: Any, token: str) -> dict:
        return self.artifact_journey.run(artifacts, session, token)


if __name__ == "__main__":
    raise SystemExit(MobileAgentTurnsGate().execute())
