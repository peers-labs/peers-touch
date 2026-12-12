"""Synthetic owner/failure checks; these do not prove the native product Journey."""

from __future__ import annotations

from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from tooling.acceptance.core import EnvironmentContract, GateError, REPO_ROOT
from tooling.acceptance.core.evidence import ActorRuntime, new_report
from tooling.acceptance.gates.chat.lifecycle_mixed_client_same_station import (
    MixedClientSameStationGate, REQUIRED_ASSERTIONS,
)
from tooling.acceptance.gates.chat.mixed_native_runtime import MixedNativeRuntime
from tooling.acceptance.gates.chat.native_support import NativeClientLifecycleLedger
from tooling.acceptance.provisioners.mobile_simulator import (
    ChatMixedNativeProvisioner, SelectedMobileSimulatorProvisioner,
)


class MixedSameStationSuiteTests(unittest.TestCase):
    def gate(self, *, omitted: str = "", cleanup_failure: bool = False):
        runtime = Mock()
        runtime.manifest = {"source": {"commit": "a" * 40}, "runId": "suite-attempt"}
        runtime.identities = {
            key: SimpleNamespace(
                ptid=f"ptid:{key}", device_id=f"device:{key}",
                station_peer_id="station-primary",
            )
            for key in ("desktop-alice", "sim-ios-peer")
        }
        runtime.actor_runtime.side_effect = lambda key: ActorRuntime(name=key)
        runtime.cleanup.return_value = {"cleanupErrors": ["stop failed"] if cleanup_failure else []}
        gate = object.__new__(MixedClientSameStationGate)
        gate.runtime = runtime
        gate.report = new_report(gate.gate_id)
        gate.save_app_log = Mock()
        gate.verify_entry = Mock(return_value=[{
            "assertionId": "station_login_chat_entry", "passed": True,
            "evidenceClass": "UI", "artifactRefs": [{"path": "entry.png"}],
        }])

        def messaging():
            for name in sorted(REQUIRED_ASSERTIONS - {omitted}):
                gate.report.add_assertion(name, True, "original observation")
            return {"sourceIdentity": {"commit": "a" * 40}}

        gate._run_messaging = Mock(side_effect=messaging)
        return gate, runtime

    @patch("tooling.acceptance.gates.chat.lifecycle_mixed_client_same_station.current_artifact_ref")
    @patch("tooling.acceptance.gates.chat.lifecycle_mixed_client_same_station.write_current_artifact")
    def test_complete_original_producer_seals_after_one_cleanup(self, write, reference):
        reference.return_value.to_dict.return_value = {"path": "observations.json"}
        gate, runtime = self.gate()
        gate.run()
        self.assertEqual(runtime.start_client.call_count, 2)
        self.assertEqual(gate._run_messaging.call_count, 1)
        runtime.cleanup.assert_called_once()
        report = gate.report.runtime["suiteRuntime"]
        self.assertEqual(report["metrics"]["clientLaunches"], 2)
        self.assertEqual(report["metrics"]["provisioningRuns"], 1)
        self.assertEqual(report["metrics"]["completedScenarios"], 2)
        evidence = gate.report.runtime["requirementEvidence"]
        self.assertEqual(
            {value["assertionName"] for value in evidence.values()},
            REQUIRED_ASSERTIONS | {"station_login_chat_entry"},
        )
        for name in REQUIRED_ASSERTIONS:
            observation = next(value for value in evidence.values() if value["assertionName"] == name)
            self.assertEqual(observation["evidenceClass"], "HARNESS")
        self.assertEqual(report["events"][-1]["action"], "cleanup-complete")

    def test_missing_original_assertion_cannot_seal_partial_results(self):
        gate, runtime = self.gate(omitted="attachment_preview_parity")
        with self.assertRaisesRegex(GateError, "complete original assertion"):
            gate.run()
        runtime.cleanup.assert_called_once()
        self.assertNotIn("requirementEvidence", gate.report.runtime)
        self.assertNotIn("suiteRuntime", gate.report.runtime)
        self.assertEqual(gate.report.runtime["suiteDiagnostics"]["proofStatus"], "UNPROVEN")

    @patch("tooling.acceptance.gates.chat.lifecycle_mixed_client_same_station.current_artifact_ref")
    @patch("tooling.acceptance.gates.chat.lifecycle_mixed_client_same_station.write_current_artifact")
    def test_cleanup_failure_cannot_publish_complete_observations(self, write, reference):
        reference.return_value.to_dict.return_value = {"path": "observations.json"}
        gate, runtime = self.gate(cleanup_failure=True)
        with self.assertRaisesRegex(GateError, "cleanup failed"):
            gate.run()
        runtime.cleanup.assert_called_once()
        self.assertNotIn("requirementEvidence", gate.report.runtime)
        self.assertNotIn("suiteRuntime", gate.report.runtime)

    def test_dirty_source_blocks_before_any_expensive_resource(self):
        contract = EnvironmentContract.from_yaml(
            REPO_ROOT / "tooling/acceptance/environments/chat-mixed-native.yaml",
        )
        provisioner = ChatMixedNativeProvisioner(contract)
        manifest = SimpleNamespace(workspace_digest="dirty", source_commit="a" * 40)
        with (
            patch.object(provisioner, "_new_base_manifest", return_value=manifest),
            patch.object(provisioner, "_blocked", return_value=manifest) as blocked,
            patch("tooling.acceptance.provisioners.mobile_simulator._MobileTwoActorSimulatorProvisioner.provision") as parent,
        ):
            result = provisioner.provision("chat-lifecycle-mixed-client-same-station-e2e")
        self.assertIs(result, manifest)
        self.assertEqual(set(provisioner.contract.services), {"station-primary"})
        self.assertEqual(set(provisioner.station_profile_keys), {"station-primary"})
        parent.assert_not_called()
        self.assertEqual(blocked.call_args.kwargs["resource"], "source-identity:workspace")
        provisioner._selected_mobile_ids = ("sim-ios-peer",)
        base_contract = EnvironmentContract.from_yaml(
            REPO_ROOT / "tooling/acceptance/environments/mobile-simulator.yaml",
        )
        selected = provisioner._new_base_provisioner(base_contract, "a" * 40)
        self.assertIsInstance(selected, SelectedMobileSimulatorProvisioner)
        self.assertEqual({client.id for client in selected.selected_clients}, {"sim-ios-peer"})

    def test_partial_prepare_unwinds_original_owner(self):
        gate, runtime = self.gate()
        runtime.start_client.side_effect = [None, GateError("Mobile login failed")]
        with self.assertRaisesRegex(GateError, "Mobile login failed"):
            gate.run()
        runtime.cleanup.assert_called_once()
        gate.verify_entry.assert_not_called()
        gate._run_messaging.assert_not_called()
        self.assertNotIn("requirementEvidence", gate.report.runtime)

    def test_cleanup_failure_keeps_the_original_business_failure(self):
        gate, runtime = self.gate(omitted="attachment_preview_parity", cleanup_failure=True)
        with self.assertRaisesRegex(GateError, "complete original assertion") as raised:
            gate.run()
        runtime.cleanup.assert_called_once()
        self.assertTrue(any("cleanup also failed" in note for note in raised.exception.__notes__))
        self.assertEqual(gate.report.runtime["suiteDiagnostics"]["cleanupStatus"], "failed")
        self.assertNotIn("requirementEvidence", gate.report.runtime)

    def test_desktop_readiness_failure_still_releases_launched_client(self):
        runtime = object.__new__(MixedNativeRuntime)
        runtime.desktop_binding = Mock()
        session = runtime.desktop_binding.create_bound_session.return_value
        session.get_current_url.side_effect = GateError("native readiness failed")
        runtime.desktop_instances = []
        runtime.desktop_sessions = {}
        runtime.desktop_lifecycles = NativeClientLifecycleLedger()
        runtime.mobile_clients = []
        runtime.mobile_binding = None
        runtime.client_specs = {"desktop-alice": {"storage_root": "isolated-fixture"}}
        runtime.desktop_binding.finalize_cleanup.return_value = {"cleanupErrors": []}
        with self.assertRaisesRegex(GateError, "native readiness failed"):
            runtime._start_desktop(
                "desktop-alice", {"ptid": "ptid:alice"}, window_slot=0, window_count=2,
            )
        runtime.cleanup()
        session.stop.assert_called_once()
        runtime.desktop_binding.finalize_cleanup.assert_called_once_with(
            [session], runtime.client_specs,
        )


if __name__ == "__main__":
    unittest.main()
