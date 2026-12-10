"""Exercise Station equipment through the current-Profile provisioner."""

from __future__ import annotations

import os
import unittest
from unittest.mock import patch

from tooling.acceptance.core._paths import ENVIRONMENTS_DIR, REPO_ROOT
from tooling.acceptance.core.errors import BlockedError, EphemeralLaunchCleanupFailed
from tooling.acceptance.core.provisioning import EnvironmentContract, ProvisioningState
from tooling.acceptance.provisioners.home_station import HomeStationProvisioner
from tooling.acceptance.tests import test_provisioner_runtime as runtime_fixtures


class HomeStationEquipmentTests(unittest.TestCase):
    def setUp(self):
        self.provisioner = HomeStationProvisioner(
            EnvironmentContract.from_yaml(ENVIRONMENTS_DIR / "home-station.yaml")
        )
        self.commit = "a" * 40
        self.profile = runtime_fixtures.ProvisionerBlockingTests._one_profile()
        self.events = []

        def start(target):
            active = target.start()
            self.addCleanup(target.stop)
            return active

        start(patch.dict(os.environ, {}, clear=True))
        start(patch(
            "tooling.acceptance.provisioners.home_station.AGENT_V2_PROFILE", "one",
        ))
        start(patch.object(
            self.provisioner, "_git_commit", return_value=self.commit,
        ))
        start(patch.object(
            self.provisioner, "_git_workspace_digest", return_value="clean",
        ))
        self.resolve = start(patch.object(
            self.provisioner, "_resolve_active_profile", return_value=self.profile,
        ))
        start(patch.object(self.provisioner, "acquire_profile_lease"))
        self.equipment = start(patch(
            "tooling.acceptance.provisioners.home_station.equip_station_profile",
            side_effect=lambda *args, **kwargs: self.events.append("equip"),
        ))
        self.source_lease = start(patch.object(
            self.provisioner, "acquire_remote_git_source_lease",
            side_effect=lambda *args: self.events.append("source-lease"),
        ))
        self.health = start(patch.object(
            self.provisioner, "_station_ready",
            side_effect=lambda *args: self.events.append("health") or True,
        ))
        self.attestation = start(patch(
            "tooling.acceptance.provisioners.home_station.produce_station_attestation",
            side_effect=lambda **kwargs: (
                self.events.append("attestation")
                or runtime_fixtures.ProvisionerBlockingTests._station_attestation(self.commit)
            ),
        ))
        start(patch(
            "tooling.acceptance.provisioners.home_station.source_proto_digest",
            return_value="proto-digest",
        ))
        self.clients = start(patch.object(
            self.provisioner, "_agent_v2_foundation_manifest",
            side_effect=lambda manifest, **kwargs: (
                self.events.append("clients") or manifest
            ),
        ))

    def test_healthy_remote_station_equips_before_retained_source_and_clients(self):
        manifest = self.provisioner.provision("agent-v2-kernel-foundation-e2e")

        self.assertEqual(manifest.state, ProvisioningState.FIXTURE_READY)
        self.assertEqual(
            self.events, ["equip", "source-lease", "health", "attestation", "clients"],
        )
        self.equipment.assert_called_once_with(
            "one", self.commit, repo_root=REPO_ROOT,
        )
        self.source_lease.assert_called_once_with(
            "station-1",
            f"acceptance:agent-v2-kernel-foundation-e2e:{manifest.run_id}",
        )

    def test_equipment_failure_stops_before_source_health_and_clients(self):
        failure = BlockedError("original deployment failure", "station-equipment:one")
        self.equipment.side_effect = failure

        manifest = self.provisioner.provision("agent-v2-kernel-foundation-e2e")

        self.assertEqual(manifest.state, ProvisioningState.BLOCKED)
        self.assertEqual(manifest.blocked_reason, failure.reason)
        self.assertEqual(manifest.blocked_resource, failure.resource)
        self.source_lease.assert_not_called()
        self.health.assert_not_called()
        self.attestation.assert_not_called()
        self.clients.assert_not_called()

    def test_equipment_cleanup_failure_propagates_original_typed_error(self):
        failure = EphemeralLaunchCleanupFailed("equipment child still alive")
        self.equipment.side_effect = failure

        with self.assertRaises(EphemeralLaunchCleanupFailed) as raised:
            self.provisioner.provision("agent-v2-kernel-foundation-e2e")

        self.assertIs(raised.exception, failure)
        self.source_lease.assert_not_called()
        self.health.assert_not_called()

    def test_deployment_drift_after_equipment_still_rejects_clients(self):
        self.attestation.side_effect = None
        self.attestation.return_value = runtime_fixtures.ProvisionerBlockingTests._station_attestation("b" * 40)

        manifest = self.provisioner.provision("agent-v2-kernel-foundation-e2e")

        self.equipment.assert_called_once()
        self.source_lease.assert_called_once()
        self.assertEqual(manifest.state, ProvisioningState.BLOCKED)
        self.assertEqual(manifest.blocked_resource, "source-identity:commit")
        self.clients.assert_not_called()

    def test_local_station_keeps_its_existing_prepare_path(self):
        profile = (*self.profile[:3], {**self.profile[3], "PT_STATION_MODE": "local"})
        self.resolve.return_value = profile
        with patch.object(self.provisioner, "_validate_agent_profile"):
            manifest = self.provisioner.provision("agent-v2-kernel-foundation-e2e")

        self.assertEqual(manifest.state, ProvisioningState.FIXTURE_READY)
        self.equipment.assert_not_called()
        self.source_lease.assert_not_called()
        self.assertEqual(self.events, ["health", "attestation", "clients"])

    def test_special_deployments_are_not_overwritten_by_ordinary_equipment(self):
        cases = (
            ("agent-v2-capability-binding-e2e", {}, "_deploy_agent_v2_scenario_control"),
            ("agent-context-compaction-native-development", {}, "_deploy_agent_v2_scenario_control"),
            ("agent-rate-limit-retry-native-development",
             {"PT_U13_SCENARIO": "receipt-cold-restart"}, "_deploy_agent_v2_scenario_control"),
            ("agent-v2-external-runtime-e2e", {}, "_deploy_agent_v2_external_runtime"),
            ("agent-delete-scope-native-development", {}, "_deploy_agent_v2_external_runtime"),
        )
        for gate, environment, deploy_method in cases:
            with self.subTest(gate=gate):
                self.equipment.reset_mock()
                self.source_lease.reset_mock()
                self.resolve.return_value = runtime_fixtures.ProvisionerBlockingTests._two_profile()
                self.health.side_effect = BlockedError("health boundary", "test:health")
                with patch.dict(os.environ, environment), patch.object(
                    self.provisioner, "_validate_agent_profile",
                ), patch.object(self.provisioner, deploy_method) as deploy:
                    manifest = self.provisioner.provision(gate)

                self.assertEqual(manifest.blocked_resource, "test:health")
                deploy.assert_called_once()
                self.equipment.assert_not_called()
                self.source_lease.assert_called_once()


if __name__ == "__main__":
    unittest.main()
