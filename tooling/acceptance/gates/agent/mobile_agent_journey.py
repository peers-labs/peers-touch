"""Business-owned Mobile Agent directory and reusable native Suite lifecycle."""
from __future__ import annotations

import secrets
from collections.abc import Mapping
from typing import Any

from tooling.acceptance.core import (
    ArtifactSession, DriverError, RuntimeReuseContract, SuiteRuntimeAction,
    SuiteRuntimeLedger,
)
from tooling.acceptance.fixtures.chat_native_actors import ACTOR_PASSWORD
from tooling.acceptance.gates.chat.mobile_device_search import MobileDeviceSearchGate, require
from tooling.acceptance.gates.mobile.messaging_journey import MobileMessagingJourney
from tooling.acceptance.gates.mobile.simulator_e2e import (
    _validate_runtime_identity, _validate_source_identity,
)

GATE_ID = "mobile-agent-directory-native-e2e"
SCENARIOS = ("ios-directory", "ios-create", "android-directory", "android-create")
REUSE = RuntimeReuseContract.from_dict({
    "scope": "suite", "entryCheckId": "mobile-agent-directory",
    "scenarioIds": list(SCENARIOS), "maxProvisioningRuns": 1,
    "maxClientLaunches": 2, "minWarmReuseRate": 0.75,
    "requireAttachOnlyScenarios": True, "requireReceiverVisibleProof": True,
    "allowClientReplacement": False,
})


class MobileAgentDirectoryGate(MobileDeviceSearchGate):
    SEARCH_SCENARIO = "agent-directory"
    scenario_gates = {SEARCH_SCENARIO: GATE_ID}
    scenario_metadata = {SEARCH_SCENARIO: {
        "phase": "Mobile Agent directory",
        "bom": ["V01", "V02"], "spec": ["MA-A01", "MA-A07 subset", "MA-A10 subset"],
    }}
    scenario_ids = SCENARIOS
    runtime_reuse = REUSE
    evidence_namespace = "mobile-agent-directory"
    unproven_scope = [
        "real-model", "queue", "decision-competition", "native-physical-behavior",
        "artifacts", "extensions", "reminders", "platform-tools", "accessibility",
    ]

    @staticmethod
    def snapshot(session: Any) -> dict:
        value = session.call_action("agent.snapshot")
        require(isinstance(value, dict) and isinstance(value.get("scope"), Mapping),
                "Original Mobile Agent snapshot is unavailable")
        return value

    def ready(self, session: Any) -> dict:
        def read() -> dict | None:
            try:
                value = self.snapshot(session)
            except DriverError as error:
                if "acceptance.mobile.agent.scopeUnavailable" in str(error):
                    return None
                raise
            return value if value.get("phase") == "ready" else None
        return self._wait_for_value(read, "original Mobile Agent readiness")

    @staticmethod
    def control(action: str) -> str:
        # IDs originate in the original product, never from model text.
        require(action and all(character.isalnum() or character in ".:_-" for character in action),
                "Agent control ID contains unexpected characters")
        return f'[data-action-id="{action}"]'

    def observe(self, artifacts: ArtifactSession, session: Any, name: str) -> dict:
        native = self._capture_client(artifacts, session, f"{session.client_id}/{name}")
        snapshot = self.snapshot(session)
        reference = artifacts.write_json(
            f"{self.evidence_namespace}/{session.client_id}/{name}.json",
            snapshot, role=f"mobile-agent-observation/{session.client_id}/{name}",
        )
        return {"native": native, "projection": reference.to_dict()}

    def directory(self, artifacts: ArtifactSession, session: Any, token: str) -> dict:
        self.click(session, '[data-route-id="tab:agent"]')
        initial = self.ready(session)
        peer = [row for row in initial["agents"] if row.get("builtinKey") == "peer"]
        require(len(peer) == 1 and peer[0].get("ownerActorPtid") == initial["scope"]["actorPtid"],
                "First-login Peer must be one original account-owned Agent")
        self.wait(session, """
const bar = document.querySelector('.mobile-tabbar-host');
const routes = bar && [...bar.querySelectorAll('[data-route-id]')].map(row => row.dataset.routeId);
return routes && routes.length === 4 && routes.includes('tab:agent') && !bar.hidden;
""", "four real Mobile primary entries")
        self.click(session, self.control("segment.agents"))
        self.click(session, self.control("agent.create"))
        self.click(session, self.control("agent.create.task"))
        self.click(session, self.control("agent.task.cancel"))
        require(len(self.snapshot(session)["conversations"]) == len(initial["conversations"]),
                "Canceling new Task must not create a Conversation")
        self.click(session, self.control("agent.create"))
        self.click(session, self.control("agent.create.task"))
        self.click(session, self.control(f"agent.task.choose.{peer[0]['agentId']}"))
        opened = self._wait_for_value(
            lambda: (value if (value := self.ready(session)).get("selectedConversationId")
                     and len(value["conversations"]) == len(initial["conversations"]) + 1 else None),
            "one original empty Peer conversation",
        )
        conversation = opened["selectedConversationId"]
        require(not opened["messages"], "A new empty conversation must have no fabricated answer")
        field = 'textarea[aria-label="给 Agent 的请求"]'
        self._wait_ui(session, field, "real Agent composer")
        session.send_keys(session.find_element("css selector", field), token)
        self.wait(session, "return document.querySelector(arguments[0])?.value === arguments[1];",
                  "native unsent Agent draft", field, token)
        self.click(session, '[aria-label="返回 Agent"]')
        self.click(session, self.control("segment.tasks"))
        self.click(session, self.control(f"agent.topic.{conversation}"))
        self.wait(session, "return document.querySelector(arguments[0])?.value === arguments[1];",
                  "Return restores the same unsent draft", field, token)
        original = session.call_action("agent.station.readback", {
            "agentId": peer[0]["agentId"], "conversationId": conversation,
        })
        require(original.get("conversation", {}).get("conversation", {}).get("conversationId") == conversation,
                "Native topic must retain the original Station Conversation ID")
        require(not original.get("messages", {}).get("messages"),
                "Unsent native draft must not become a Station message")
        original_ref = artifacts.write_json(
            f"mobile-agent-directory/{session.client_id}/empty-original.json", original,
            role=f"mobile-agent-station-readback/{session.client_id}",
        )
        capture = self.observe(artifacts, session, "draft-return")
        self.click(session, '[aria-label="返回 Agent"]')
        return {
            "uiAction": f"{session.client_id}:directory-cancel-native-input-return",
            "receiverAssertion": f"{session.client_id}:same-empty-conversation-and-unsent-draft",
            "supportingObservation": f"{session.client_id}:original-station-object",
            "peerId": peer[0]["agentId"], "conversationId": conversation,
            "original": original_ref.to_dict(), "capture": capture,
        }

    def create(self, artifacts: ArtifactSession, session: Any, token: str) -> dict:
        before = self.ready(session)
        self.click(session, self.control("agent.create"))
        self.click(session, self.control("agent.create.agent"))
        session.send_keys(session.find_element("css selector", 'input[aria-label="Agent 名称"]'), token)
        session.send_keys(session.find_element("css selector", 'input[aria-label="Agent 用途"]'), "验收创建与原对象读回")
        self.click(session, self.control("agent.new-agent.save"))
        def read_created() -> dict | None:
            value = self.ready(session)
            return value if any(row.get("name") == token for row in value["agents"]) else None
        created = self._wait_for_value(read_created, "ordinary Agent created through native form")
        row = next(row for row in created["agents"] if row.get("name") == token)
        require(len(created["conversations"]) == len(before["conversations"]),
                "Independent Agent creation must not create a Conversation")
        require(created["view"]["page"] == "home" and created["view"]["homePane"] == "agents",
                "Create must return to the real Agents directory")
        self.wait(session, "return !!document.querySelector(arguments[0]);",
                  "new Agent visible in directory", self.control(f"agent.open.{row['agentId']}"))
        original = session.call_action("agent.station.readback", {"agentId": row["agentId"]})
        persisted = original.get("agent", {}).get("agent") or {}
        require(persisted.get("agentId") == row["agentId"] and persisted.get("name") == token
                and persisted.get("version") == row["version"],
                "Native-created Agent must match original Station ID, name and version")
        capture = self.observe(artifacts, session, "created-agent")
        reference = artifacts.write_json(
            f"mobile-agent-directory/{session.client_id}/created-original.json", original,
            role=f"mobile-agent-created-original/{session.client_id}",
        )
        return {
            "uiAction": f"{session.client_id}:ordinary-agent-native-form",
            "receiverAssertion": f"{session.client_id}:original-agent-directory-return",
            "supportingObservation": f"{session.client_id}:original-agent-version",
            "agentId": row["agentId"], "original": reference.to_dict(), "capture": capture,
        }

    def _run_social_journey(self, artifacts: ArtifactSession, manifest: Mapping[str, Any]) -> dict:
        return self.run_suite(artifacts, manifest)

    def run_scenario(self, scenario_id: str, artifacts: ArtifactSession, session: Any, token: str) -> dict:
        operation = self.directory if scenario_id.endswith("directory") else self.create
        return operation(artifacts, session, token)

    def run_suite(self, artifacts: ArtifactSession, manifest: Mapping[str, Any]) -> dict:
        source = _validate_source_identity(manifest)
        resources = self._required_object(manifest, "mobileSimulator", "Mobile Agent runtime")
        self._reject_credentials(manifest, resources)
        runtime = _validate_runtime_identity(resources, self.expected_clients)
        specs = self._client_specs(resources)
        sessions = {
            spec.client_id: self._start_social_session(
                artifacts, resources["appium"]["serverUrl"], spec,
            ) for spec in specs
        }
        identities = {
            spec.client_id: self._verify_build_identity(
                sessions[spec.client_id], resources["applications"][spec.platform]["buildIdentity"],
                f"{spec.client_id} original Mobile Agent build",
            ) for spec in specs
        }
        actors = self._load_actors(artifacts, manifest)
        journey = MobileMessagingJourney(timeout_seconds=90)
        for client_id, actor in actors.items():
            seed = bytearray(secrets.token_bytes(32))
            try:
                self._prepare_search_actor_identity(sessions[client_id], actor, seed)
            finally:
                seed[:] = b"\x00" * len(seed)
            sessions[client_id].require_harness(["agent.snapshot", "agent.station.readback"])
            journey.authenticate(sessions[client_id], actor, password=ACTOR_PASSWORD)
        ledger = SuiteRuntimeLedger(
            self.runtime_reuse, suite_runtime_id=f"{self.evidence_namespace}-{artifacts.run_id}",
            source_digest=source["workspaceDigest"], fixture_epoch=manifest["runId"],
        )
        self.suite_runtime_ledger = ledger
        ledger.record(SuiteRuntimeAction.PROVISION, resource_id=self.environment_id)
        ledger.record(SuiteRuntimeAction.ACCOUNT_PROVISION, resource_id="actors:alice,bob")
        for client_id in sessions:
            ledger.record(SuiteRuntimeAction.CLIENT_LAUNCH, resource_id=client_id)
            ledger.record(SuiteRuntimeAction.LOGIN, resource_id=client_id)
        self.prepare_suite(artifacts, manifest, sessions)
        results = []
        for scenario_id in self.scenario_ids:
            client_id = "sim-ios" if scenario_id.startswith("ios") else "sim-android"
            session = sessions[client_id]
            ledger.record(SuiteRuntimeAction.SCENARIO_START, scenario_id=scenario_id)
            try:
                result = self.run_scenario(
                    scenario_id, artifacts, session, f"Agent验收-{artifacts.run_id[-8:]}-{scenario_id}",
                )
                for action, field in (
                    (SuiteRuntimeAction.UI_ACTION, "uiAction"),
                    (SuiteRuntimeAction.RECEIVER_ASSERTION, "receiverAssertion"),
                    (SuiteRuntimeAction.SUPPORTING_OBSERVATION, "supportingObservation"),
                ):
                    ledger.record(action, scenario_id=scenario_id, resource_id=result[field])
                results.append({"id": scenario_id, **result})
            finally:
                ledger.record(SuiteRuntimeAction.SCENARIO_END, scenario_id=scenario_id)
        peers = [row["peerId"] for row in results if "peerId" in row]
        require(len(set(peers)) == 2, "Two accounts must not share a personal Peer object")
        for session, foreign in ((sessions["sim-ios"], peers[1]), (sessions["sim-android"], peers[0])):
            try:
                session.call_action("agent.station.readback", {"agentId": foreign})
            except DriverError as error:
                require(any(f"originalReadDenied.{code}" in str(error) for code in (403, 404)),
                        "Foreign Peer must be denied by the original Station resource owner")
            else:
                require(False, "Foreign private Peer was readable")
        return {
            **self._result_base("PASS"), "source": source, "runtime": runtime,
            "buildIdentity": identities, "journey": results,
            "unproven": self.unproven_scope,
        }
