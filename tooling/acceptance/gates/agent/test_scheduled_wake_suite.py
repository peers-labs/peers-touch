"""Synthetic lifecycle regression; this does not prove native product behavior."""
from types import SimpleNamespace
import unittest

from tooling.acceptance.core.errors import SuiteRuntimeError
from tooling.acceptance.core.suite_runtime import validate_suite_runtime_report
from tooling.acceptance.gates.agent.scheduled_wake_journey import (
    _begin_scenario,
    _complete_scenario,
    finish_scheduled_wake_suite,
    prepare_scheduled_wake_suite,
    scheduled_wake_runtime_contract,
)


class ScheduledWakeLifecycleTest(unittest.TestCase):
    def runner(self):
        runner = SimpleNamespace(
            runtime_manifest={
                "runId": "synthetic-wake",
                "source": {"commit": "a" * 40},
                "actorManifest": {"sha256": "b" * 64},
            },
            steps=[], screenshots={},
        )
        prepare_scheduled_wake_suite(runner)
        runner.scheduled_wake_suite.record("client-launch", resource_id="native:1")
        runner.scheduled_wake_suite.record("client-launch", resource_id="dashboard:2")
        return runner

    def test_reuse_retains_actions_receivers_replacements_and_cleanup(self):
        runner = self.runner()
        for scenario in scheduled_wake_runtime_contract()["scenarioIds"]:
            _begin_scenario(runner, scenario)
            if scenario in {"closed-station", "original-device"}:
                runner.scheduled_wake_suite.record("client-replacement", resource_id=scenario + ":3")
            runner.steps.append({"step": scenario, "status": "passed"})
            runner.screenshots[scenario] = b"synthetic capture"
            _complete_scenario(runner, action_step=scenario, screenshot=scenario)
        report = finish_scheduled_wake_suite(runner, {"status": "passed"})
        self.assertEqual(validate_suite_runtime_report(report)["result"], "PASS")
        self.assertEqual(report["metrics"]["clientLaunches"], 4)
        self.assertEqual(report["metrics"]["provisioningRuns"], 1)
        self.assertEqual(report["metrics"]["warmReuseRate"], 0.75)
        self.assertEqual(report["events"][-1]["action"], "cleanup-complete")

    def test_failure_does_not_manufacture_action_receiver_or_cleanup(self):
        runner = self.runner()
        _begin_scenario(runner, "approval-and-wake")
        report = finish_scheduled_wake_suite(runner, {"status": "failed"})
        self.assertEqual(report["result"], "FAIL")
        self.assertFalse(any(row["action"] in {"ui-action", "receiver-assertion", "cleanup-complete"}
                             for row in report["events"]))

    def test_missing_ui_step_or_receiver_cannot_complete_scenario(self):
        for has_action in (False, True):
            runner = self.runner()
            _begin_scenario(runner, "busy-fifo")
            if has_action:
                runner.steps.append({"step": "approve", "status": "passed"})
            with self.assertRaises(RuntimeError):
                _complete_scenario(runner, action_step="approve", screenshot="visible-result")
            self.assertFalse(any(row["action"] == "scenario-end"
                                 for row in runner.scheduled_wake_suite.report()["events"]))

    def test_late_provisioning_is_rejected(self):
        runner = self.runner()
        _begin_scenario(runner, "busy-fifo")
        with self.assertRaises(SuiteRuntimeError):
            runner.scheduled_wake_suite.record("provision", resource_id="second-runtime")


if __name__ == "__main__":
    unittest.main()
