from __future__ import annotations

import unittest
from contextlib import nullcontext
from unittest import mock

from tooling.acceptance.gates.agent.chat_operation_contract import (
    coverage_report,
    operation_contract,
    RETIRED_PROVIDER_OPERATIONS,
    RETIRED_TURN_OPERATIONS,
)


class LayoutSuiteEvidenceTest(unittest.TestCase):
    def run_layout(self, *, fail_motion=False):
        from tooling.acceptance.core.suite_runtime import SuiteRuntimeLedger
        from tooling.acceptance.gates.agent.chat_native_suite import run_layout, suite_contract

        runner = mock.MagicMock()
        runner.screenshots = {}
        artifacts = mock.MagicMock()
        artifacts.write_bytes.return_value.to_dict.return_value = {"role": "native-layout-recording"}
        completed = {}

        def execute(scenario_id, operation):
            result = operation()
            completed[scenario_id] = result
            return result

        runner.step.side_effect = execute
        runner.driver.get_screenshot_as_png.return_value = b"native-capture"
        ledger = SuiteRuntimeLedger(
            suite_contract("layout"), suite_runtime_id="layout-suite",
            source_digest="a" * 40, fixture_epoch="fixture",
        )
        ledger.record("provision", resource_id="layout-suite")
        ledger.record("client-launch", resource_id="dashboard")
        ledger.record("client-launch", resource_id="native")
        narrow_operations = [
            row["operationId"] for row in operation_contract()
            if row["gateId"] == "agent-chat-layout-native"
            and row["scenarioId"] == "workspace-narrow"
        ]
        outcomes = {
            "wide": {}, "compact": {},
            "narrow": {"operationIds": narrow_operations},
            "reduced_motion": {"operationIds": ["motion.reduced"]},
            "conversation_index": {"operationIds": [
                "conversation.index.list", "conversation.index.reveal",
                "conversation.index.locate", "conversation.index.bounded",
            ]},
        }
        for outcome in outcomes.values():
            outcome.update(uiAction="native action", receiverAssertion="visible outcome")
        with mock.patch.multiple(
            "tooling.acceptance.gates.agent.chat_native_suite",
            history_fixture=mock.Mock(side_effect=lambda _: nullcontext({})),
            record_layout=mock.Mock(side_effect=lambda _: nullcontext({"content": b"native-recording"})),
            **{name: mock.Mock(return_value=outcome) for name, outcome in outcomes.items()},
        ):
            if fail_motion:
                with mock.patch(
                    "tooling.acceptance.gates.agent.chat_native_suite.reduced_motion",
                    side_effect=RuntimeError("motion action failed"),
                ):
                    with self.assertRaisesRegex(RuntimeError, "motion action failed"):
                        run_layout(runner, ledger, {}, artifacts)
                observations = {
                    row["operationId"]: completed[row["scenarioId"]]
                    for row in operation_contract()
                    if row["gateId"] == "agent-chat-layout-native"
                    and row["scenarioId"] in completed
                }
            else:
                observations = run_layout(runner, ledger, {}, artifacts)
                artifacts.write_bytes.assert_called_once_with(
                    "recordings/task-index.gif", b"native-recording",
                    media_type="image/gif", role="native-layout-recording",
                )
        ledger.record("cleanup-complete")
        return runner, observations, ledger.report()

    def test_all_five_scenarios_complete_and_bind_layout_operations(self) -> None:
        from tooling.acceptance.core.proof import require_report_proof
        from tooling.acceptance.gates.agent.chat_native_suite import (
            stamp_observations, suite_validation_report,
        )

        runner, observations, lifecycle = self.run_layout()
        self.assertEqual(lifecycle["result"], "PASS")
        self.assertEqual(lifecycle["metrics"]["completedScenarios"], 5)
        self.assertEqual(lifecycle["metrics"]["provisioningRuns"], 1)
        self.assertEqual(lifecycle["metrics"]["clientLaunches"], 2)
        self.assertEqual(lifecycle["metrics"]["warmReuseRate"], 0.8)
        self.assertEqual(observations["conversation.index.locate"]["scenarioId"], "workspace-task-index")
        self.assertIn("workspace-task-index", runner.screenshots)
        self.assertEqual(observations["motion.reduced"]["scenarioId"], "workspace-reduced-motion")
        self.assertIn("workspace-reduced-motion", runner.screenshots)
        stamped = stamp_observations(
            observations, gate_id="agent-chat-layout-native",
            source_commit="a" * 40, runtime_id="layout-suite",
            artifact_refs=[{"role": "native-capture"}], lifecycle=lifecycle,
            cleanup={"status": "passed"}, failure="",
        )
        layout_rows = [
            row for row in coverage_report(stamped)["operations"]
            if row["gateId"] == "agent-chat-layout-native"
        ]
        self.assertTrue(layout_rows)
        self.assertTrue(all(row["proofStatus"] == "PROVEN" for row in layout_rows))
        report = suite_validation_report(
            area="layout", gate_id="agent-chat-layout-native",
            coverage=coverage_report(stamped), lifecycle=lifecycle,
            cleanup={"status": "passed"}, failure="",
        )
        self.assertEqual(report["missingOperations"], [])
        self.assertEqual(
            {assertion["name"] for assertion in report["assertions"]},
            {row["operationId"] for row in layout_rows},
        )
        require_report_proof(report, "agent-chat-layout-native")

    def test_failed_fourth_action_cannot_complete_suite_or_publish_children(self) -> None:
        from tooling.acceptance.core.proof import ProofIncomplete, require_report_proof
        from tooling.acceptance.gates.agent.chat_native_suite import (
            stamp_observations, suite_validation_report,
        )

        _, observations, lifecycle = self.run_layout(fail_motion=True)
        self.assertEqual(lifecycle["result"], "FAIL")
        self.assertNotIn("motion.reduced", observations)
        self.assertTrue(any(
            finding["code"] == "UI_ACTION_EVIDENCE_MISSING"
            for finding in lifecycle["findings"]
        ))
        stamped = stamp_observations(
            observations, gate_id="agent-chat-layout-native",
            source_commit="a" * 40, runtime_id="layout-suite",
            artifact_refs=[{"role": "native-capture"}], lifecycle=lifecycle,
            cleanup={"status": "passed"}, failure="motion action failed",
        )
        self.assertTrue(stamped)
        self.assertTrue(all(row["suiteProofStatus"] == "UNPROVEN" for row in stamped.values()))
        report = suite_validation_report(
            area="layout", gate_id="agent-chat-layout-native",
            coverage=coverage_report(stamped), lifecycle=lifecycle,
            cleanup={"status": "passed"}, failure="motion action failed",
        )
        self.assertIn("motion.reduced", report["missingOperations"])
        self.assertTrue(all(not assertion["passed"] for assertion in report["assertions"]))
        with self.assertRaises(ProofIncomplete):
            require_report_proof(report, "agent-chat-layout-native")


class OperationEvidenceTest(unittest.TestCase):
    def test_confirmed_baseline_and_production_authority_are_separate(self) -> None:
        rows = operation_contract()
        baseline = [row for row in rows if row["origin"] == "confirmed-prototype"]
        self.assertEqual(len(baseline), 136 - len(RETIRED_PROVIDER_OPERATIONS | RETIRED_TURN_OPERATIONS))
        self.assertEqual(len({row["journey"] for row in baseline}), 11)
        self.assertEqual(len({row["operationId"] for row in rows}), len(rows))
        self.assertIn("profile.documents.provider-consumption", {
            row["operationId"] for row in rows
        })
        self.assertFalse(RETIRED_PROVIDER_OPERATIONS.intersection(
            row["operationId"] for row in rows))
        self.assertIn("dashboard.provider.dm-create-consumed", {
            row["operationId"] for row in rows})
        operations = {row["operationId"] for row in rows}
        self.assertFalse(RETIRED_TURN_OPERATIONS.intersection(operations))
        self.assertTrue({"turn.queue-visible", "turn.queue-serial-successor"} <= operations)

    def test_mapping_alone_cannot_prove_any_operation(self) -> None:
        report = coverage_report({})
        self.assertEqual(report["status"], "unproven")
        self.assertEqual(len(report["missingOperations"]), report["operationCount"])

    def test_api_or_source_check_cannot_replace_receiver_proof(self) -> None:
        row = operation_contract()[0]
        observation = {
            "status": "passed",
            "sourceCommit": "a" * 40,
            "runtimeId": "native-suite",
            "artifactRefs": [{"role": "station-readback"}],
            "gateId": row["gateId"],
        }
        report = coverage_report({row["operationId"]: observation})
        self.assertIn(row["operationId"], report["missingOperations"])
        observation.update(uiAction="row click", receiverAssertion="Chat visible")
        observation.update(
            operationId=row["operationId"],
            scenarioId=row["scenarioId"],
            suiteProofStatus="PROVEN",
            cleanupStatus="passed",
        )
        report = coverage_report({row["operationId"]: observation})
        self.assertNotIn(row["operationId"], report["missingOperations"])
        observation["gateId"] = "different-gate"
        report = coverage_report({row["operationId"]: observation})
        self.assertIn(row["operationId"], report["missingOperations"])

    def test_unknown_operation_cannot_enter_coverage(self) -> None:
        with self.assertRaisesRegex(ValueError, "unknown operation"):
            coverage_report({"invented": {}})

    def test_each_operation_maps_to_an_approved_task_scenario(self) -> None:
        import json
        import re
        from tooling.acceptance.gates.agent.chat_native_suite import (
            DEPTH_PLAN_ROOT,
            PLAN_ROOT,
            TASK_BY_AREA,
        )

        for row in operation_contract():
            if row["gateId"] == "agent-slash-command-native-e2e":
                source = (DEPTH_PLAN_ROOT / "tasks" / "ADL-03.md").read_text()
            elif row["gateId"] == "agent-context-projection-native-e2e":
                source = (DEPTH_PLAN_ROOT / "tasks" / "ADL-04.md").read_text()
            else:
                area = (
                    row["gateId"]
                    .removeprefix("agent-chat-")
                    .removesuffix("-native")
                )
                source = (
                    PLAN_ROOT / "tasks" / f"{TASK_BY_AREA[area]}.md"
                ).read_text()
            contract = json.loads(re.findall(r"```json\n([\s\S]*?)\n```", source)[0])
            self.assertIn(row["scenarioId"], contract["runtimeReuse"]["scenarioIds"])

    def test_failed_cleanup_and_foreign_operation_cannot_prove(self) -> None:
        row = operation_contract()[0]
        evidence = dict(
            status="passed", uiAction="click", receiverAssertion="visible",
            sourceCommit="a" * 40, runtimeId="suite", artifactRefs=[{"role": "dom"}],
            gateId=row["gateId"], scenarioId=row["scenarioId"],
            operationId=row["operationId"], suiteProofStatus="PROVEN",
            cleanupStatus="failed",
        )
        self.assertIn(row["operationId"], coverage_report({
            row["operationId"]: evidence,
        })["missingOperations"])
        evidence.update(cleanupStatus="passed", operationId="other")
        self.assertIn(row["operationId"], coverage_report({
            row["operationId"]: evidence,
        })["missingOperations"])

    def test_partial_suite_publishes_no_proven_children(self) -> None:
        from tooling.acceptance.gates.agent.chat_native_suite import stamp_observations

        row = operation_contract()[0]
        stamped = stamp_observations(
            {row["operationId"]: {
                "scenarioId": row["scenarioId"],
                "uiAction": "row click", "receiverAssertion": "Chat visible",
            }},
            gate_id=row["gateId"], source_commit="a" * 40, runtime_id="suite",
            artifact_refs=[{"role": "dom"}], lifecycle={"result": "PASS"},
            cleanup={"status": "passed"}, failure="",
        )
        self.assertEqual(stamped[row["operationId"]]["suiteProofStatus"], "UNPROVEN")
        self.assertEqual(
            len(coverage_report(stamped)["missingOperations"]),
            len(operation_contract()),
        )

    def test_workspace_contract_covers_all_child_scenarios(self) -> None:
        from tooling.acceptance.gates.agent.chat_native_suite import suite_contract

        contract = suite_contract("workspace")
        depth_gates = {
            "agent-slash-command-native-e2e",
            "agent-context-projection-native-e2e",
        }
        self.assertTrue({
            row["scenarioId"] for row in operation_contract()
            if row["gateId"] not in depth_gates
        }.issubset(contract.scenario_ids))
        self.assertEqual(contract.max_provisioning_runs, 1)
        self.assertEqual(contract.max_client_launches, 4)

    def test_depth_gate_traceability_binds_task_and_operations(self) -> None:
        from tooling.acceptance.gates.agent.chat_native_suite import (
            suite_traceability,
        )

        trace = suite_traceability(
            "commands",
            "agent-slash-command-native-e2e",
        )
        self.assertEqual(trace["phase"], "ADL-03")
        self.assertEqual(
            trace["gate"],
            "agent-slash-command-native-e2e",
        )
        self.assertIn(
            "composer.command.narrow-palette",
            trace["bom"],
        )
        self.assertTrue(
            trace["spec"][0].endswith("/tasks/ADL-03.md")
        )

    def test_workspace_children_retain_owning_gates(self) -> None:
        from tooling.acceptance.core.proof import require_report_proof
        from tooling.acceptance.gates.agent.chat_native_suite import (
            stamp_observations, suite_validation_report,
        )

        observations = {
            row["operationId"]: {
                "scenarioId": row["scenarioId"],
                "uiAction": "production control click",
                "receiverAssertion": "actual output visible",
            }
            for row in operation_contract()
            if row["gateId"] not in {
                "agent-slash-command-native-e2e",
                "agent-context-projection-native-e2e",
            }
        }
        stamped = stamp_observations(
            observations, gate_id="agent-chat-workspace-native",
            source_commit="a" * 40, runtime_id="suite",
            artifact_refs=[{"role": "dom"}], lifecycle={"result": "PASS"},
            cleanup={"status": "passed"}, failure="",
        )
        for row in operation_contract():
            if row["gateId"] in {
                "agent-slash-command-native-e2e",
                "agent-context-projection-native-e2e",
            }:
                continue
            self.assertEqual(stamped[row["operationId"]]["gateId"], row["gateId"])
        missing = coverage_report(stamped)["missingOperations"]
        self.assertEqual(
            set(missing),
            {
                row["operationId"] for row in operation_contract()
                if row["gateId"] in {
                    "agent-slash-command-native-e2e",
                    "agent-context-projection-native-e2e",
                }
            },
        )
        report = suite_validation_report(
            area="workspace", gate_id="agent-chat-workspace-native",
            coverage=coverage_report(stamped), lifecycle={"result": "PASS"},
            cleanup={"status": "passed"}, failure="",
        )
        self.assertEqual(report["missingOperations"], [])
        self.assertEqual(
            {assertion["name"] for assertion in report["assertions"]},
            set(observations),
        )
        require_report_proof(report, "agent-chat-workspace-native")


if __name__ == "__main__":
    unittest.main()
