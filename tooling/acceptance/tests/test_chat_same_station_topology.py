from __future__ import annotations

import copy
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from tooling.acceptance.core import BlockedError, EnvironmentContract
from tooling.acceptance.core._paths import ENVIRONMENTS_DIR
from tooling.acceptance.provisioners import get_provisioner
from tooling.acceptance.provisioners.mobile_simulator import (
    MobileSimulatorProvisioner,
    SelectedMobileSimulatorProvisioner,
)


GATE_ID = "chat-lifecycle-mixed-client-same-station-e2e"


class ChatSameStationTopologyTest(unittest.TestCase):
    def provisioner(self):
        return get_provisioner(
            EnvironmentContract.from_yaml(ENVIRONMENTS_DIR / "chat-mixed-native.yaml"),
            station_profiles={"station-primary": "fiveArm"},
        )

    def test_bound_gate_limits_resources_before_fixture_authority(self):
        provisioner = self.provisioner()
        provisioner.bind_evidence_run(SimpleNamespace(gate_id=GATE_ID))
        with patch(
            "tooling.acceptance.core.provisioner.EnvironmentProvisioner.prepare_fixture_authority",
            return_value={},
        ):
            provisioner.prepare_fixture_authority(budget_seconds=1)
        self.assertEqual(set(provisioner.contract.services), {"station-primary"})
        self.assertEqual(
            {client.id for client in provisioner.contract.clients},
            {"desktop-alice", "sim-ios-peer"},
        )
        self.assertEqual(provisioner._cleanup_handlers, [])
        with patch(
            "tooling.acceptance.provisioners.mobile_simulator.resolve_service_profiles",
            return_value={"station-primary": "fiveArm"},
        ):
            self.assertEqual(
                provisioner._required_station_profiles(),
                {"station-primary": "fiveArm"},
            )
        # Repeated client resolution still validates the full catalog, including
        # unrelated cross-Station variants, without preparing those resources.
        selected = provisioner._clients_for_gate(GATE_ID, provisioner._load_overlay())
        self.assertEqual({client.id for client in selected}, {"desktop-alice", "sim-ios-peer"})
        base = provisioner._new_base_provisioner(
            EnvironmentContract.from_yaml(ENVIRONMENTS_DIR / "mobile-simulator.yaml"),
            "a" * 40,
        )
        self.assertIsInstance(base, SelectedMobileSimulatorProvisioner)
        self.assertEqual([client.id for client in base.selected_clients], ["sim-ios-peer"])
        desktop = provisioner._desktop_clients("run", clients=selected)
        try:
            self.assertEqual([client.id for client in desktop], ["desktop-alice"])
        finally:
            provisioner.cleanup()

    def test_other_gate_keeps_existing_resource_topology(self):
        provisioner = self.provisioner()
        provisioner.bind_evidence_run(SimpleNamespace(
            gate_id="chat-lifecycle-mixed-client-cross-station-e2e",
        ))
        self.assertEqual(
            set(provisioner.contract.services), {"station-primary", "station-secondary"},
        )
        base = provisioner._new_base_provisioner(
            EnvironmentContract.from_yaml(ENVIRONMENTS_DIR / "mobile-simulator.yaml"),
            "a" * 40,
        )
        self.assertIs(type(base), MobileSimulatorProvisioner)

    def test_same_actor_gate_prepares_only_secondary_station_and_one_mobile(self):
        gate_id = "chat-lifecycle-mixed-client-multi-device-e2e"
        provisioner = get_provisioner(
            EnvironmentContract.from_yaml(ENVIRONMENTS_DIR / "chat-mixed-native.yaml"),
            station_profiles={"station-secondary": "fiveArm"},
        )
        provisioner.bind_evidence_run(SimpleNamespace(gate_id=gate_id))
        with patch(
            "tooling.acceptance.core.provisioner.EnvironmentProvisioner.prepare_fixture_authority",
            return_value={},
        ):
            provisioner.prepare_fixture_authority(budget_seconds=1)
        self.assertEqual(set(provisioner.contract.services), {"station-secondary"})
        self.assertEqual(provisioner.required_mobile_client_count, 1)
        selected = provisioner._clients_for_gate(gate_id, provisioner._load_overlay())
        self.assertEqual(
            {client.id: client.actor for client in selected},
            {"desktop-alice": "alice", "desktop-bob": "bob", "sim-ios": "bob"},
        )
        self.assertEqual(
            {client.service_bindings["station"].service_id for client in selected},
            {"station-secondary"},
        )
        base = provisioner._new_base_provisioner(
            EnvironmentContract.from_yaml(ENVIRONMENTS_DIR / "mobile-simulator.yaml"),
            "a" * 40,
        )
        self.assertEqual([client.id for client in base.selected_clients], ["sim-ios"])
        self.assertEqual(
            provisioner.allowed_desktop_client_sets,
            (frozenset({"desktop-alice", "desktop-bob"}),),
        )
        self.assertEqual(provisioner._cleanup_handlers, [])

    def test_same_actor_gate_rejects_second_station_before_resource_preparation(self):
        gate_id = "chat-lifecycle-mixed-client-multi-device-e2e"
        provisioner = self.provisioner()
        overlay = copy.deepcopy(provisioner._load_overlay())
        overlay["gate_client_service_bindings"][gate_id]["desktop-alice"] = "station-primary"
        with patch.object(provisioner, "_load_overlay", return_value=overlay):
            provisioner.bind_evidence_run(SimpleNamespace(gate_id=gate_id))
            with self.assertRaises(BlockedError):
                provisioner.prepare_fixture_authority(budget_seconds=1)
        self.assertEqual(provisioner._cleanup_handlers, [])
        self.assertEqual(
            set(provisioner.contract.services), {"station-primary", "station-secondary"},
        )

    def test_extra_client_cannot_enter_same_station_resource_scope(self):
        provisioner = self.provisioner()
        overlay = copy.deepcopy(provisioner._load_overlay())
        overlay["gate_client_ids"][GATE_ID].append("desktop-bob")
        with patch.object(provisioner, "_load_overlay", return_value=overlay):
            provisioner.bind_evidence_run(SimpleNamespace(gate_id=GATE_ID))
            with self.assertRaises(BlockedError):
                provisioner.prepare_fixture_authority(budget_seconds=1)
        self.assertEqual(provisioner._cleanup_handlers, [])
        self.assertEqual(
            set(provisioner.contract.services), {"station-primary", "station-secondary"},
        )


if __name__ == "__main__":
    unittest.main()
