from __future__ import annotations

import importlib.util
import json
import sys
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(ROOT / "tooling/scripts"))
SPEC = importlib.util.spec_from_file_location(
    "bounded_agent_acceptance_plan", ROOT / "tooling/scripts/acceptance-plan.py",
)
assert SPEC is not None and SPEC.loader is not None
PLANNER = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(PLANNER)

# Each row names a real producer, native consumer, protocol and original oracle.
CELLS = [
    ("agent-first-turn-native-e2e", "service/turn_service.go", "runtimes/chatRuntime.ts", "turn_stream.proto", "native_agent_runner.py"),
    ("agent-workspace-read-native-e2e", "host/tools/workspace_file.rs", "host/agent_turn/artifact_reader.rs", "agent.proto", "workspace_read_journey.py"),
    ("agent-workspace-artifact-native-e2e", "host/tools/workspace_file.rs", "services/artifactDocument.ts", "agent.proto", "workspace_artifact_journey.py"),
    ("agent-workspace-diff-native-e2e", "host/tools/workspace_file.rs", "services/toolWorkspacePresentation.ts", "agent.proto", "workspace_diff_oracle.py"),
    ("agent-workspace-command-native-e2e", "host/tools/shell_process.rs", "host/desktop_executor_worker/supervisor.rs", "agent.proto", "workspace_command_journey.py"),
    ("agent-workspace-order-native-e2e", "store/streaming/handler.ts", "components/messages/AssistantMessage.tsx", "turn_stream.proto", "workspace_order_journey.py"),
    ("agent-topic-isolation-native-e2e", "service/conversation_service.go", "runtimes/agentTopicRuntime.ts", "agent.proto", "topic_isolation_journey.py"),
    ("agent-clarification-restore-native-e2e", "runtimes/toolRuntime.ts", "components/messages/ClarificationQuestion.tsx", "agent_config.proto", "clarification_restore_journey.py"),
    ("agent-mcp-binding-revocation-native-e2e", "service/tool_dispatch_service.go", "runtimes/agentCapabilityRuntime.ts", "capability.proto", "mcp_binding_revocation_journey.py"),
    ("agent-rate-limit-retry-native-development", "service/tool_dispatch_service.go", "runtimes/toolRuntime.ts", "agent_config.proto", "receipt_recovery_journey.py"),
    ("agent-queue-edit-native-development", "service/turn_queue_edit_service.go", "store/chat.ts", "agent.proto", "queue_edit_journey.py"),
    ("agent-topic-model-scope-native-development", "service/turn_model_selection.go", "store/chat.ts", "agent.proto", "topic_model_scope_journey.py"),
    ("agent-browser-screenshot-scope-native-development", "service/browser_session_service.go", "host/browser/agent_tools.rs", "browser_session.proto", "browser_screenshot_scope_journey.py"),
    ("agent-browser-dock-input-native-development", "service/browser_session_service.go", "components/agent/workbench/browser/BrowserDock.tsx", "browser_session.proto", "browser_dock_input_journey.py"),
    ("agent-skill-zip-scope-native-development", "service/skill_service.go", "components/SkillsTab.tsx", "capability.proto", "skill_zip_scope_journey.py"),
    ("agent-context-compaction-native-development", "service/context_window_service.go", "store/streaming/handler.ts", "agent.proto", "context_compaction_journey.py"),
    ("agent-delete-scope-native-development", "service/agent_deletion_preview.go", "components/agent/workbench/browser/BrowserDock.tsx", "agent.proto", "agent_delete_scope_journey.py"),
    ("agent-window-close-restore-native-development", "host/agent_turn/mod.rs", "runtimes/agentTopicRuntime.ts", "turn_stream.proto", "window_close_restore_journey.py"),
    ("agent-workspace-stop-native-e2e", "host/desktop_executor_worker/supervisor.rs", "components/messages/AssistantMessage.tsx", "agent.proto", "workspace_stop_journey.py"),
]


def source_path(path: str) -> str:
    if path.startswith("service/"):
        return "apps/station/app/subserver/agent/" + path
    if path.startswith("host/"):
        return "apps/desktop/src-tauri/src/application/" + path.removeprefix("host/")
    return "apps/desktop/src/" + path


# These entrypoints own receipt authority, immutable originals, recovered reading,
# cleanup progress and binding revisions. They are distinct from the UI entrypoints
# in CELLS and were independently found to miss their corresponding journeys.
ADDITIONAL_SOURCES = {
    "agent-first-turn-native-e2e": ["service/turn_admission_service.go"],
    "agent-workspace-artifact-native-e2e": [
        "service/logical_artifact_service.go",
        "service/logical_artifact_source.go",
        "service/tool_artifact_source.go",
        "service/turn_artifact_service.go",
        "apps/station/app/subserver/agent/infrastructure/persistence/turn_artifact.go",
        "components/messages/TurnArtifactBar.tsx",
        "components/portal/views/ArtifactDetailView.tsx",
        "store/taskArtifacts.ts",
    ],
    "agent-workspace-order-native-e2e": [
        "packages/client-chat-core/src/orderedTurnReading.ts",
        "components/messages/TurnOrderedReading.tsx",
    ],
    "agent-clarification-restore-native-e2e": ["service/tool_dispatch_service.go"],
    "agent-rate-limit-retry-native-development": [
        "service/receipt_recovery_service.go",
        "service/error_classifier_service.go",
    ],
    "agent-browser-screenshot-scope-native-development": [
        "service/turn_artifact_service.go",
        "service/turn_artifact_media.go",
    ],
    "agent-skill-zip-scope-native-development": [
        "services/skill-service.ts",
        "store/agentCapabilities.ts",
        "model/domain/agent/skill.proto",
    ],
    "agent-context-compaction-native-development": ["service/turn_service.go"],
    "agent-delete-scope-native-development": [
        "store/agent.ts",
        "services/desktop_api.ts",
        "host/agents/mod.rs",
        "apps/desktop/src-tauri/src/interface/tauri_commands/agents.rs",
        "service/external_runtime_reset_service.go",
        "apps/station/app/subserver/agent/infrastructure/persistence/external_runtime_reset.go",
    ],
}

# Actual fixture/byte-reader calls must retain each dependent journey, including
# prepare_artifact_workspace's dependency on workspace_read_journey.
SHARED_HELPERS = {
    "workspace_artifact_journey.py": [
        "agent-workspace-diff-native-e2e",
        "agent-workspace-command-native-e2e",
        "agent-workspace-order-native-e2e",
        "agent-workspace-stop-native-e2e",
        "agent-window-close-restore-native-development",
        "agent-rate-limit-retry-native-development",
    ],
    "workspace_read_journey.py": [
        "agent-workspace-artifact-native-e2e",
        "agent-workspace-diff-native-e2e",
        "agent-workspace-command-native-e2e",
        "agent-workspace-order-native-e2e",
        "agent-workspace-stop-native-e2e",
        "agent-window-close-restore-native-development",
        "agent-rate-limit-retry-native-development",
    ],
    "queued_turn_oracle.py": ["agent-rate-limit-retry-native-development"],
    "workspace_order_journey.py": [
        "agent-window-close-restore-native-development",
        "agent-rate-limit-retry-native-development",
    ],
    "chat_conversation_scenarios.py": ["agent-clarification-restore-native-e2e"],
}


class BoundedJourneySelectionTest(unittest.TestCase):
    def assert_selected(self, gate: str, path: str) -> None:
        self.assertTrue((ROOT / path).is_file(), f"fixture must name real source: {path}")
        projection = PLANNER.plan(ROOT / "tooling/acceptance", [path])
        self.assertEqual(projection["changed_paths"], [path])
        self.assertIn(gate, {item["id"] for item in projection["selected_gates"]})
        dispatch = projection["execution_graph"]["dispatchGateIds"]
        self.assertEqual(dispatch.count(gate), 1)
        self.assertEqual(len(dispatch), len(set(dispatch)))
        self.assertIn(gate, projection["execution_graph"]["definitionDigests"])

    def test_actual_api_command_and_protocol_entrypoints_select_their_gates(self) -> None:
        for gate, paths in (
            ("agent-delete-scope-native-development", [
                "apps/desktop/src/services/desktop_api.ts",
                "apps/desktop/src/store/agent.ts",
                "apps/desktop/src-tauri/src/interface/tauri_commands/agents.rs",
            ]),
            ("agent-skill-zip-scope-native-development", [
                "apps/desktop/src/services/desktop_api.ts",
                "apps/desktop/src/services/skill-service.ts",
                "apps/desktop/src-tauri/src/interface/tauri_commands/skills.rs",
                "model/domain/agent/skill.proto",
            ]),
            ("agent-browser-dock-input-native-development", [
                "apps/desktop/src/services/desktop_api.ts",
                "apps/desktop/src-tauri/src/interface/tauri_commands/browser.rs",
            ]),
            ("agent-browser-screenshot-scope-native-development", [
                "apps/desktop/src-tauri/src/interface/tauri_commands/browser.rs",
            ]),
        ):
            for path in paths:
                with self.subTest(gate=gate, path=path):
                    self.assert_selected(gate, path)

    def test_shared_declared_implementations_select_every_dependent_journey_once(self) -> None:
        catalog = json.loads((ROOT / "tooling/acceptance/gates.yaml").read_text())["gates"]
        consumers: dict[str, set[str]] = {}
        for gate, *_ in CELLS:
            e2e = catalog[gate]["e2e"]
            refs = {
                ref for journey in e2e["journeys"] for ref in journey["uses"]
            } | {
                ref for implementation in e2e["implementations"]
                for ref in [implementation["ref"], *implementation["dependsOn"]]
            }
            for ref in refs:
                consumers.setdefault(ref.split("#", 1)[0], set()).add(gate)
        for path, required in consumers.items():
            with self.subTest(path=path, required=sorted(required)):
                self.assertTrue((ROOT / path).is_file())
                projection = PLANNER.plan(ROOT / "tooling/acceptance", [path])
                graph = projection["execution_graph"]
                self.assertTrue(required <= set(graph["dispatchGateIds"]))
                self.assertEqual(len(graph["dispatchGateIds"]), len(set(graph["dispatchGateIds"])))
                self.assertEqual(set(graph["dispatchGateIds"]), {
                    item["id"] for item in projection["selected_gates"]
                })
                for gate in required:
                    self.assertEqual(graph["dependencies"][gate], catalog[gate].get("dependsOn", []))
                    self.assertIn(gate, graph["definitionDigests"])

    def test_current_source_owners_retain_prior_broad_journey_selection(self) -> None:
        self.assert_selected(
            "agent-core-chat-e2e",
            "apps/station/app/subserver/agent/service/turn_service.go",
        )
        self.assert_selected(
            "agent-workspace-e2e",
            "apps/desktop/src-tauri/src/application/tools/workspace_file.rs",
        )

    def test_feature_capability_registry_and_architecture_retain_all_gates(self) -> None:
        expected = {cell[0] for cell in CELLS}
        feature = json.loads((ROOT / "tooling/acceptance/features/agent-chat-production.yaml").read_text())
        capabilities = json.loads((ROOT / "tooling/acceptance/capabilities/agent.yaml").read_text())
        capability = next(x for x in capabilities["capabilities"] if x["id"] == feature["id"])
        self.assertTrue(expected <= set(feature["required_gates"]))
        member_features = [
            json.loads((ROOT / f"tooling/acceptance/features/{feature_id}.yaml").read_text())
            for feature_id in capability["features"]
        ]
        member_gates = {gate for member in member_features for gate in member["required_gates"]}
        self.assertEqual(member_gates, set(capability["required_gates"]))
        self.assertEqual(set(capability["required_gates"]), set(capability["evidence"]["proven_by"]))
        for gate in feature["required_gates"]:
            self.assert_selected(gate, "tooling/acceptance/features/agent-chat-production.yaml")
        architecture = json.loads((ROOT / "docs/architecture/engineering/architecture-governance/architecture-modules.json").read_text())
        agent = next(x for x in architecture["modules"] if x["id"] == "agent")
        self.assertTrue(expected <= {
            gate for item in agent["capabilities"] for gate in item["evidenceGates"]
        })
        for path, gate in (
            ("agent-core-chat-loop", "agent-core-chat-e2e"),
            ("agent-workspace", "agent-workspace-e2e"),
        ):
            contract = json.loads((ROOT / f"tooling/acceptance/features/{path}.yaml").read_text())
            self.assertIn(gate, contract["required_gates"])

    def test_unrelated_sources_do_not_select_bounded_agent_journeys(self) -> None:
        projection = PLANNER.plan(ROOT / "tooling/acceptance", [
            "apps/station/app/subserver/conversation/application/interaction/service.go",
        ])
        self.assertFalse({cell[0] for cell in CELLS} & {
            item["id"] for item in projection["selected_gates"]
        })


def selection_test(cell: tuple[str, str, str, str, str], oracle: bool):
    def check(self: BoundedJourneySelectionTest) -> None:
        gate, producer, consumer, protocol, assertion = cell
        paths = (
            ["tooling/acceptance/gates/agent/" + assertion] if oracle else
            [source_path(producer), source_path(consumer), "model/domain/agent/" + protocol]
        )
        for path in paths:
            with self.subTest(path=path):
                self.assert_selected(gate, path)
    return check


for _cell in CELLS:
    for _oracle in (False, True):
        _name = "test_" + _cell[0].replace("-", "_") + ("_oracle_only" if _oracle else "_source_only")
        setattr(BoundedJourneySelectionTest, _name, selection_test(_cell, _oracle))


def entrypoint_test(gate: str, path: str):
    def check(self: BoundedJourneySelectionTest) -> None:
        self.assert_selected(gate, path)
    return check


for _gate, _paths in ADDITIONAL_SOURCES.items():
    for _index, _path in enumerate(_paths):
        _source = _path if _path.startswith(("apps/", "model/", "packages/")) else source_path(_path)
        _name = "test_entrypoint_" + _gate.replace("-", "_") + f"_{_index}"
        setattr(BoundedJourneySelectionTest, _name, entrypoint_test(_gate, _source))

for _helper, _gates in SHARED_HELPERS.items():
    for _gate in _gates:
        _name = "test_helper_" + Path(_helper).stem + "_" + _gate.replace("-", "_")
        setattr(
            BoundedJourneySelectionTest, _name,
            entrypoint_test(_gate, "tooling/acceptance/gates/agent/" + _helper),
        )


if __name__ == "__main__":
    unittest.main()
