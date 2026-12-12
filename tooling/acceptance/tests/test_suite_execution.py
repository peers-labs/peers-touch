"""Real ownership over synthetic resources; never substitute for product proof."""

from dataclasses import replace
import unittest

from tooling.acceptance.core.execution_budget import ExecutionBudgetError
from tooling.acceptance.core.suite_execution import SuiteExecution
from tooling.acceptance.core.suite_runtime import RuntimeReuseContract, validate_suite_runtime_report


def identity(step="entry"):
    return {
        "sourceDigest": "a" * 64, "actor": "actor", "client": "client",
        "station": "station", "generation": "generation", "fixtureEpoch": "fixture",
        "stateEpoch": "state", "keyEpoch": "key", "stepContract": step,
    }


class SuiteExecutionTest(unittest.TestCase):
    def setUp(self):
        self.contract = RuntimeReuseContract("entry", ("entry", "consume"), 1, 2, 0.5)
        self.suite = SuiteExecution(
            self.contract, suite_runtime_id="synthetic-suite",
            source_digest="a" * 64, fixture_epoch="fixture", attempt_id="attempt",
        )
        self.events = []
        self.runtime = object()
        self.suite.prepare(
            lambda: self.events.append("prepare") or self.runtime,
            lambda runtime: self.events.append(("cleanup", runtime)),
        )

    def produce(self, scenario, *, consumer="gate", prerequisites=(), bound=None, fail=False):
        def operation(runtime):
            self.assertIs(runtime, self.runtime)
            self.events.append(scenario)
            return [{
                "assertionId": f"{scenario}/visible", "passed": not fail,
                "evidenceClass": "UI", "artifactRefs": ["synthetic-original-observation"],
            }]
        return self.suite.produce(
            scenario, consumer_id=consumer, identity=bound or identity(scenario),
            inputs_digest="input-digest", assertion_ids=[f"{scenario}/visible"],
            operation=operation, prerequisites=prerequisites,
        )

    def test_one_prepare_one_producer_multiple_consumers_and_one_cleanup(self):
        entry = self.produce("entry")
        second_consumer = self.produce("entry", consumer="another-gate")
        self.assertIs(entry, second_consumer)
        self.produce("consume", prerequisites=[(entry[0], identity("entry"))])
        self.suite.close()
        publications = []
        self.suite.seal(lambda report, assertions: publications.append((report, assertions)))
        self.assertEqual(self.events, ["prepare", "entry", "consume", ("cleanup", self.runtime)])
        self.assertEqual(self.suite.diagnostics()["uniqueProducerCount"], 2)
        self.assertEqual(self.suite.diagnostics()["consumerCount"], 3)
        self.assertEqual(len(publications), 1)
        validate_suite_runtime_report(publications[0][0], expected_contract=self.contract)
        with self.assertRaises(ExecutionBudgetError):
            self.suite.seal(lambda *_: publications.append("duplicate"))

    def test_failed_suite_cleans_once_and_never_seals_partial_pass(self):
        self.produce("entry")
        with self.assertRaises(ExecutionBudgetError):
            self.produce("consume", fail=True)
        self.suite.close()
        self.suite.close()
        with self.assertRaises(ExecutionBudgetError):
            self.suite.seal(lambda *_: self.fail("partial successful publication"))
        self.assertEqual(self.events.count(("cleanup", self.runtime)), 1)
        self.assertEqual(self.suite.diagnostics()["state"], "FAILED")

    def test_replacement_generation_and_foreign_private_observations_are_rejected(self):
        entry = self.produce("entry")
        with self.assertRaisesRegex(ExecutionBudgetError, "foreign"):
            self.produce("consume", prerequisites=[(replace(entry[0]), identity("entry"))])
        changed = {**identity("entry"), "generation": "new-generation"}
        with self.assertRaisesRegex(ExecutionBudgetError, "stale"):
            self.produce("consume", prerequisites=[(entry[0], changed)])
        with self.assertRaisesRegex(ExecutionBudgetError, "generation"):
            self.produce("entry", bound=changed)
        self.suite.close()

    def test_cleanup_failure_prevents_seal_and_reuse(self):
        self.produce("entry")
        self.produce("consume")
        def failed_cleanup(_):
            raise OSError("synthetic cleanup failure")
        self.suite._cleanup = failed_cleanup
        with self.assertRaises(OSError):
            self.suite.close()
        with self.assertRaises(ExecutionBudgetError):
            self.suite.seal(lambda *_: self.fail("cleanup failure published"))
        with self.assertRaises(ExecutionBudgetError):
            self.produce("consume")


if __name__ == "__main__":
    unittest.main()
