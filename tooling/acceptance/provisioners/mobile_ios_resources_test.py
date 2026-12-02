from concurrent.futures import ThreadPoolExecutor
import copy
import json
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
            name: {"id": name, "observation": {"state": "Shutdown"}}
            for name in ("first", "second")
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

    def install_context(self):
        bridge = self.bridge()
        source = {"branch": "candidate", "head": "current-head", "workspaceDigest": "current-source"}
        target = {"artifactDigest": "exact-package", "bundleId": "com.peers.touch.mobile",
                  "purpose": "Acceptance", "source": source}
        bridge.bindings["first"]["source"] = source
        bridge.env["PT_IOS_ACCEPTANCE_INSTALL_TARGETS_JSON"] = json.dumps({
            "first": {"profile": "test", "selector": "first", "target": target},
        })
        operation = {
            "id": "one-operation", "status": "pending", "action": "install",
            "profile": "test", "impactDigest": "current-impact",
            "impact": {"resourceId": "first", "targetContent": target,
                       "holders": [], "sessions": [], "sharedProfiles": [{"profile": "test"}]},
        }
        return bridge, operation

    def test_exact_install_grant_decides_and_executes_under_same_lease(self):
        bridge, operation = self.install_context()
        bridge.call = Mock(side_effect=[
            operation, {**operation, "status": "ready"}, {"installed": True},
        ])
        self.assertEqual(bridge.mutate("first", "install"), {"installed": True})
        self.assertEqual([call.args[0] for call in bridge.call.call_args_list], [
            "resource-propose", "resource-decide", "resource-mutate",
        ])
        decision = bridge.call.call_args_list[1]
        self.assertIn("current-impact", decision.args)
        self.assertIn("force", decision.args)
        self.assertTrue(all(call.kwargs["lease"] is bridge.leases["first"]
                            for call in bridge.call.call_args_list))

    def test_install_grant_does_not_cover_changed_or_foreign_impact(self):
        for mutation in ("package", "source", "holder", "session", "shared-profile", "stable"):
            with self.subTest(mutation=mutation):
                bridge, operation = self.install_context()
                operation = copy.deepcopy(operation)
                impact = operation["impact"]
                if mutation == "package":
                    impact["targetContent"]["artifactDigest"] = "different-package"
                elif mutation == "source":
                    impact["targetContent"]["source"]["head"] = "different-head"
                elif mutation == "holder":
                    impact["holders"] = [{"owner": "foreign"}]
                elif mutation == "session":
                    impact["sessions"] = [{"owner": "foreign"}]
                elif mutation == "shared-profile":
                    impact["sharedProfiles"].append({"profile": "another"})
                else:
                    bridge.selections["first"]["profile"] = "teststable"
                    grants = json.loads(bridge.env["PT_IOS_ACCEPTANCE_INSTALL_TARGETS_JSON"])
                    grants["first"]["profile"] = "teststable"
                    bridge.env["PT_IOS_ACCEPTANCE_INSTALL_TARGETS_JSON"] = json.dumps(grants)
                    operation["profile"] = "teststable"
                    impact["sharedProfiles"] = [{"profile": "teststable"}]
                bridge.call = Mock(return_value=operation)
                with self.assertRaises(BlockedError):
                    bridge.mutate("first", "install")
                self.assertEqual(bridge.call.call_count, 1)

    def shutdown_context(self):
        bridge, install = self.install_context()
        target = copy.deepcopy(install["impact"]["targetContent"])
        bridge.bindings["first"]["providerId"] = "owned-device"
        bridge._booted_clients.add("first")
        operation = {
            "id": "shutdown-operation", "status": "pending", "action": "use",
            "activity": "shutdown", "profile": "test", "target": None,
            "source": target["source"], "impactDigest": "shutdown-impact",
            "impact": {
                "resourceId": "first", "providerId": "owned-device",
                "targetContent": None, "currentContent": {**target, "verified": True},
                "observedInstallation": {
                    key: target[key] for key in ("bundleId", "artifactDigest")
                },
                "holders": [], "sessions": [{"bundleId": target["bundleId"], "pid": 123}],
                "sharedProfiles": [{"profile": "test"}],
            },
        }
        return bridge, operation

    def test_owned_booted_device_shutdown_decides_exact_impact_under_lease(self):
        bridge, operation = self.shutdown_context()
        bridge.call = Mock(side_effect=[
            operation, {**operation, "status": "ready"}, {"state": "Shutdown"},
        ])
        self.assertEqual(bridge.mutate("first", "shutdown"), {"state": "Shutdown"})
        self.assertEqual([call.args[0] for call in bridge.call.call_args_list], [
            "resource-propose", "resource-decide", "resource-mutate",
        ])
        self.assertIn("shutdown-impact", bridge.call.call_args_list[1].args)
        self.assertTrue(all(call.kwargs["lease"] is bridge.leases["first"]
                            for call in bridge.call.call_args_list))

    def test_shutdown_refuses_unowned_or_changed_impact(self):
        for mutation in ("running-before", "source", "provider", "package", "holder",
                         "foreign-session", "shared-profile", "stable", "unverified"):
            with self.subTest(mutation=mutation):
                bridge, operation = self.shutdown_context()
                impact = operation["impact"]
                if mutation == "running-before":
                    bridge._booted_clients.clear()
                elif mutation == "source":
                    operation["source"] = {"head": "foreign"}
                elif mutation == "provider":
                    impact["providerId"] = "foreign-device"
                elif mutation == "package":
                    impact["observedInstallation"]["artifactDigest"] = "foreign-package"
                elif mutation == "holder":
                    impact["holders"] = [{"owner": "foreign"}]
                elif mutation == "foreign-session":
                    impact["sessions"][0]["bundleId"] = "foreign.app"
                elif mutation == "shared-profile":
                    impact["sharedProfiles"].append({"profile": "another"})
                elif mutation == "stable":
                    bridge.selections["first"]["profile"] = "teststable"
                    operation["profile"] = "teststable"
                    impact["sharedProfiles"] = [{"profile": "teststable"}]
                else:
                    impact["currentContent"]["verified"] = False
                bridge.call = Mock(return_value=operation)
                with self.assertRaises(BlockedError):
                    bridge.mutate("first", "shutdown")
                self.assertEqual(bridge.call.call_count, 1)


class MobileIOSReclaimCreatedTests(unittest.TestCase):
    def bridge(self):
        bridge = MobileIOSResources(Path("/repo"), {
            "ephemeral": {"profile": "fiveArm", "selector": "archive device"},
        }, {})
        bridge.bindings = {
            "ephemeral": {
                "id": "ios-ephemeral", "providerId": "DEVICE-1",
                "profile": "fiveArm", "provenance": "machine-created",
                "preparation": {"requestId": "archive-run-1"},
                "sharedProfiles": [{"profile": "fiveArm", "purpose": "archive device"}],
            },
        }
        bridge.leases = {"ephemeral": Mock()}
        return bridge

    def test_reclaim_drives_owner_delete_then_detach_under_one_lease(self):
        bridge = self.bridge()
        lease = bridge.leases["ephemeral"]
        bridge.call = Mock(side_effect=[
            {"id": "op-1", "impactDigest": "impact-1"},
            {"id": "op-1", "status": "ready"},
            {"progress": "removed", "observation": {"directoryExists": False}},
            {"detached": "ios-ephemeral"},
        ])
        result = bridge.reclaim_created("ephemeral", preparation_id="archive-run-1")
        self.assertEqual(result["status"], "RECLAIMED")
        self.assertEqual([call.args[0] for call in bridge.call.call_args_list], [
            "resource-propose", "resource-decide", "resource-mutate",
            "resource-detach",
        ])
        decide = bridge.call.call_args_list[1]
        self.assertIn("force", decide.args)
        self.assertIn("impact-1", decide.args)
        self.assertTrue(all(
            call.kwargs.get("lease") is lease
            for call in bridge.call.call_args_list[:3]
        ))
        lease.release.assert_called_once()
        self.assertNotIn("ephemeral", bridge.leases)
        self.assertNotIn("ephemeral", bridge.bindings)

    def test_reclaim_is_a_noop_for_an_unbound_client(self):
        bridge = self.bridge()
        bridge.call = Mock()
        result = bridge.reclaim_created("never-bound", preparation_id="archive-run-1")
        self.assertEqual(result, {"status": "UNBOUND", "client": "never-bound"})
        bridge.call.assert_not_called()

    def test_reclaim_refuses_non_machine_provenance(self):
        bridge = self.bridge()
        bridge.call = Mock()
        bridge.bindings["ephemeral"]["provenance"] = "external"
        with self.assertRaises(BlockedError):
            bridge.reclaim_created("ephemeral", preparation_id="archive-run-1")
        bridge.call.assert_not_called()
        bridge.leases["ephemeral"].release.assert_not_called()

    def test_reclaim_requires_the_caller_lease(self):
        bridge = self.bridge()
        bridge.call = Mock()
        del bridge.leases["ephemeral"]
        with self.assertRaises(BlockedError):
            bridge.reclaim_created("ephemeral", preparation_id="archive-run-1")
        bridge.call.assert_not_called()

    def test_failed_delete_readback_keeps_lease_and_skips_detach(self):
        bridge = self.bridge()
        bridge.call = Mock(side_effect=[
            {"id": "op-1", "impactDigest": "impact-1"},
            {"id": "op-1", "status": "ready"},
            {"progress": "removed", "observation": {"directoryExists": True}},
        ])
        with self.assertRaises(BlockedError):
            bridge.reclaim_created("ephemeral", preparation_id="archive-run-1")
        bridge.leases["ephemeral"].release.assert_not_called()
        self.assertNotIn("resource-detach",
                         [call.args[0] for call in bridge.call.call_args_list])
        self.assertIn("ephemeral", bridge.leases)
        self.assertIn("ephemeral", bridge.bindings)

    def test_reclaim_refuses_another_runs_device_or_shared_profile(self):
        for field, value in (
            ("preparation", {"requestId": "another-run"}),
            ("sharedProfiles", [{"profile": "other", "purpose": "retained"}]),
        ):
            with self.subTest(field=field):
                bridge = self.bridge()
                bridge.bindings["ephemeral"][field] = value
                bridge.call = Mock()
                with self.assertRaises(BlockedError):
                    bridge.reclaim_created("ephemeral", preparation_id="archive-run-1")
                bridge.call.assert_not_called()

    def test_missing_deletion_observation_cannot_release_lease(self):
        for observation in (None, {}, {"directoryExists": None}):
            with self.subTest(observation=observation):
                bridge = self.bridge()
                bridge.call = Mock(side_effect=[
                    {"id": "op-1", "impactDigest": "impact-1"},
                    {"id": "op-1", "status": "ready"},
                    {"progress": "removed", "observation": observation},
                ])
                with self.assertRaises(BlockedError):
                    bridge.reclaim_created("ephemeral", preparation_id="archive-run-1")
                bridge.leases["ephemeral"].release.assert_not_called()


if __name__ == "__main__":
    unittest.main()
