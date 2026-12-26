from __future__ import annotations

import json
import unittest

from tooling.acceptance.core import ENVIRONMENTS_DIR, EnvironmentContract
from tooling.acceptance.provisioners import (
    DesktopPrimaryNavigationNativeProvisioner,
    get_provisioner,
)


ENVIRONMENT_ID = "desktop-primary-navigation-native"
GATE_ID = "desktop-primary-navigation-e2e"


class DesktopPrimaryNavigationAcceptanceTests(unittest.TestCase):
    def test_environment_resolves_registered_native_provisioner(self) -> None:
        contract = EnvironmentContract.from_yaml(
            ENVIRONMENTS_DIR / f"{ENVIRONMENT_ID}.yaml"
        )

        provisioner = get_provisioner(contract)

        self.assertIsInstance(
            provisioner,
            DesktopPrimaryNavigationNativeProvisioner,
        )
        self.assertEqual(
            [(client.id, client.runtime) for client in contract.clients],
            [("alice", "native-tauri")],
        )
        self.assertEqual(
            contract.clients[0].required_service_roles,
            ("station",),
        )

    def test_gate_declares_native_runtime_cell(self) -> None:
        gates = json.loads(
            (ENVIRONMENTS_DIR.parent / "gates.yaml").read_text(
                encoding="utf-8"
            )
        )["gates"]

        gate = gates[GATE_ID]
        self.assertEqual(gate["environment"], ENVIRONMENT_ID)
        self.assertEqual(gate["provisioner"], ENVIRONMENT_ID)
        # The journey is platform-strategic: the same assertions run on the
        # macOS and Linux native cells, each selecting its companion driver.
        self.assertEqual(
            gate["requiredRuntimeCells"],
            ["desktop-macos-native", "desktop-linux-native"],
        )
        self.assertEqual(gate["tier"], "env-evidence")

    def test_runtime_cell_resolver_is_platform_strategic(self) -> None:
        try:
            from tooling.acceptance.gates.desktop.primary_navigation_e2e import (
                resolve_runtime_cell,
            )
        except ImportError:
            self.skipTest("selenium acceptance dependencies unavailable")

        self.assertEqual(
            resolve_runtime_cell("desktop-linux-native"),
            "desktop-linux-native",
        )
        self.assertEqual(
            resolve_runtime_cell("", platform="linux"),
            "desktop-linux-native",
        )
        self.assertEqual(
            resolve_runtime_cell("", platform="darwin"),
            "desktop-macos-native",
        )
        with self.assertRaises(Exception):
            resolve_runtime_cell("desktop-freebsd-native")

    def test_journey_supports_non_intrusive_and_native_input_evidence(
        self,
    ) -> None:
        source = (
            ENVIRONMENTS_DIR.parent
            / "gates"
            / "desktop"
            / "primary_navigation_e2e.py"
        ).read_text(encoding="utf-8")

        for contract in (
            "resolve_runtime_cell",
            "SUPPORTED_RUNTIME_CELLS",
            "desktop-linux-native",
            "resolve_native_desktop_runtime",
            "create_bound_session",
            "NativeInputMode.SEMANTIC_NON_INTRUSIVE",
            "session.semantic_click",
            "adapter.post_mouse",
            "native_adapter.capture_screenshot",
            "desktop-primary-navigation-native-screenshot",
            "primary_navigation_has_exact_destinations",
            "primary_navigation_rejects_dynamic_injection",
            "agent_module_nav_removed",
            "moments_primary_navigation_works",
            "official_note_applet_launchable",
            "discover_owned_by_settings_ai",
            "memory_owned_by_settings_ai",
            "selected_only_stops_hidden_cron_polling",
            "command_palette_uses_one_global_overlay",
            "my_files_controls_available_in_settings",
            "channel_management_controls_available_in_settings",
        ):
            with self.subTest(contract=contract):
                self.assertIn(contract, source)
        self.assertNotIn("chromium", source.lower())
        self.assertNotIn("playwright", source.lower())


if __name__ == "__main__":
    unittest.main()
