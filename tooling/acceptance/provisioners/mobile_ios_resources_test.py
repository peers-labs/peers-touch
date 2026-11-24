from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import threading
import unittest
from unittest.mock import Mock

from tooling.acceptance.core import BlockedError
from tooling.acceptance.provisioners.mobile_ios_resources import MobileIOSResources


class MobileIOSMutationTests(unittest.TestCase):
    def bridge(self):
        bridge = MobileIOSResources(Path("/repo"), {
            name: {"profile": "test", "selector": name}
            for name in ("first", "second")
        }, {})
        bridge.bindings = {
            name: {"id": name} for name in ("first", "second")
        }
        bridge.leases = {name: object() for name in bridge.bindings}
        return bridge

    def test_suite_mutations_keep_proposal_and_execution_together(self):
        bridge = self.bridge()
        first_entered = threading.Event()
        second_started = threading.Event()
        second_proposed = threading.Event()
        release_first = threading.Event()
        calls = []

        def call(action, profile, *args, lease=None, **kwargs):
            if action == "resource-propose":
                resource = args[args.index("--resource-id") + 1]
                calls.append((action, resource))
                self.assertIs(lease, bridge.leases[resource])
                if resource == "first":
                    first_entered.set()
                    if not release_first.wait(5):
                        raise AssertionError("first mutation was not released")
                else:
                    second_proposed.set()
                return {"id": resource, "status": "ready"}
            operation = args[args.index("--operation-id") + 1]
            calls.append((action, operation))
            self.assertIs(lease, bridge.leases[operation])
            return {"operation": operation}

        def second():
            second_started.set()
            return bridge.boot("second")

        bridge.call = call
        with ThreadPoolExecutor(max_workers=2) as pool:
            first_result = pool.submit(bridge.boot, "first")
            try:
                self.assertTrue(first_entered.wait(5))
                second_result = pool.submit(second)
                self.assertTrue(second_started.wait(5))
                self.assertFalse(second_proposed.wait(.1))
            finally:
                release_first.set()
            self.assertEqual(first_result.result(), {"operation": "first"})
            self.assertEqual(second_result.result(), {"operation": "second"})
        self.assertEqual(calls, [
            ("resource-propose", "first"), ("resource-mutate", "first"),
            ("resource-propose", "second"), ("resource-mutate", "second"),
        ])

    def test_pending_overwrite_is_not_executed_and_releases_queue(self):
        bridge = self.bridge()
        bridge.call = Mock(side_effect=[
            {"id": "first", "status": "pending"},
            {"id": "second", "status": "ready"},
            {"operation": "second"},
        ])
        with self.assertRaises(BlockedError):
            bridge.boot("first")
        self.assertEqual(bridge.boot("second"), {"operation": "second"})
        self.assertEqual([call.args[0] for call in bridge.call.call_args_list], [
            "resource-propose", "resource-propose", "resource-mutate",
        ])

    def test_execution_failure_releases_queue_without_replay(self):
        bridge = self.bridge()
        bridge.call = Mock(side_effect=[
            {"id": "first", "status": "ready"},
            BlockedError(reason="machine owner rejected mutation", resource="test"),
            {"id": "second", "status": "ready"},
            {"operation": "second"},
        ])
        with self.assertRaises(BlockedError):
            bridge.boot("first")
        self.assertEqual(bridge.boot("second"), {"operation": "second"})
        self.assertEqual(bridge.call.call_count, 4)


if __name__ == "__main__":
    unittest.main()
