"""Direct-route fault qualification for the declared local Agent Journeys."""

import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

from tooling.acceptance.gates.agent.native_agent_runner import AgentNativeJourney, JourneyError


class NativeAgentFaultTests(unittest.TestCase):
    def runner(self, journey="queue-edit", binding=None):
        runner = object.__new__(AgentNativeJourney)
        runner.journey = journey
        runner.runtime_binding = binding
        runner.tauri_driver = MagicMock()
        runner.client = {"id": "desktop"}
        runner.direct_fault_proxy = None
        runner.direct_station_transport_override = None
        runner.direct_station_local_override = False
        runner.station_readback = {}
        return runner

    def test_local_fault_uses_and_clears_the_original_verified_route_command(self):
        for journey in ("queue-edit", "window-close-restore"):
            with self.subTest(journey=journey):
                self.assert_local_route_lifecycle(journey)

    def assert_local_route_lifecycle(self, journey):
        runner = self.runner(journey)
        proxy = MagicMock(multiaddr="/ip4/127.0.0.1/tcp/12345/http", port=12345)
        with patch(
            "tooling.acceptance.gates.agent.native_agent_runner.active_direct_station_multiaddr",
            return_value="/ip4/192.0.2.1/tcp/18080/http",
        ), patch(
            "tooling.acceptance.gates.agent.native_agent_runner.TcpFaultProxy.from_multiaddr",
            return_value=proxy,
        ):
            runner.bind_direct_station_fault_route()
        runner.tauri_driver.invoke_app_result.assert_any_call(
            "acceptance_station_direct_route_override", {"input": {"dial_multiaddr": proxy.multiaddr}},
        )
        self.assertTrue(runner.direct_station_local_override)
        self.assertFalse(runner.station_readback["faultTransport"]["opaqueOverrideApplied"])
        runner.release_direct_station_fault_route()
        runner.tauri_driver.invoke_app_result.assert_called_with(
            "acceptance_station_direct_route_override", {"input": {"dial_multiaddr": None}},
        )
        proxy.close.assert_called_once()
        self.assertIsNone(runner.direct_fault_proxy)
        self.assertFalse(runner.direct_station_local_override)

    def test_another_journey_without_runtime_binding_cannot_inject_a_route(self):
        runner = self.runner("core-lifecycle")
        with self.assertRaises(JourneyError):
            runner.bind_direct_station_fault_route()
        runner.tauri_driver.invoke_app_result.assert_not_called()

    def test_runtime_bound_fault_keeps_opaque_owner_and_release(self):
        binding = MagicMock()
        runner = self.runner("core-lifecycle", binding)
        proxy = MagicMock(multiaddr="/ip4/127.0.0.1/tcp/12345/http", port=12345)
        with patch(
            "tooling.acceptance.gates.agent.native_agent_runner.active_direct_station_multiaddr",
            return_value="/ip4/192.0.2.1/tcp/18080/http",
        ), patch(
            "tooling.acceptance.gates.agent.native_agent_runner.TcpFaultProxy.from_multiaddr",
            return_value=proxy,
        ):
            runner.bind_direct_station_fault_route()
        handle = binding.create_transport_override.return_value
        binding.apply_verified_direct_route_override.assert_called_once_with("desktop", "station", handle)
        self.assertFalse(runner.direct_station_local_override)
        runner.release_direct_station_fault_route()
        binding.clear_verified_direct_route_override.assert_called_once_with("desktop", "station", handle)
        runner.tauri_driver.invoke_app_result.assert_called_once_with("station_list")
        proxy.close.assert_called_once()


class NativeAgentFixtureRootTests(unittest.TestCase):
    def cleanup_runner(self, root):
        runner = object.__new__(AgentNativeJourney)
        runner.run_root = root
        runner.cleanup_minimum_usable_resources = MagicMock(return_value=[])
        runner.cleanup_lifecycle_fixtures = MagicMock(return_value=[])
        runner.first_turn_provider_fixture = None
        runner.direct_fault_proxy = None
        runner.direct_station_transport_override = None
        runner.chat_station_origin = None
        runner.station_readback = {}
        runner.runtime_sessions = []
        runner.client = {"id": "desktop"}
        runner.proxy = None
        runner.runtime_binding = MagicMock()
        runner.runtime_binding.finalize_cleanup.return_value = {
            key: True for key in (
                "portsReleased", "processesReleased", "storageReleased", "logsReleased",
            )
        }
        return runner

    def test_native_cleanup_releases_local_fixture_inputs(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / "owned-run"
            root.mkdir()
            (root / "input.zip").write_bytes(b"fixture bytes")
            sibling = Path(directory) / "unrelated"
            sibling.write_bytes(b"preserved")
            result = self.cleanup_runner(root).cleanup()
            self.assertFalse(root.exists())
            self.assertEqual(sibling.read_bytes(), b"preserved")
            self.assertTrue(result["localFixtureRootReleased"])
            self.assertEqual(result["status"], "passed")

    def test_native_cleanup_retains_inputs_when_process_release_is_unproven(self):
        for failure in ("live-process", "audit-error"):
            with self.subTest(failure=failure), tempfile.TemporaryDirectory() as directory:
                root = Path(directory) / "owned-run"
                root.mkdir()
                (root / "input.zip").write_bytes(b"retained fixture bytes")
                runner = self.cleanup_runner(root)
                if failure == "live-process":
                    runner.runtime_binding.finalize_cleanup.return_value["processesReleased"] = False
                else:
                    runner.runtime_binding.finalize_cleanup.side_effect = RuntimeError("audit failed")
                result = runner.cleanup()
                self.assertEqual((root / "input.zip").read_bytes(), b"retained fixture bytes")
                self.assertFalse(result["localFixtureRootReleased"])
                self.assertEqual(result["status"], "failed")

    def test_local_fixture_cleanup_failure_remains_failed(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / "owned-run"
            root.mkdir()
            runner = self.cleanup_runner(root)
            with patch(
                "tooling.acceptance.gates.agent.native_agent_runner.shutil.rmtree",
                side_effect=OSError("fixture cleanup denied"),
            ):
                result = runner.cleanup()
            self.assertTrue(root.exists())
            self.assertFalse(result["localFixtureRootReleased"])
            self.assertEqual(result["status"], "failed")
            self.assertTrue(any("fixture cleanup denied" in value for value in result["failures"]))

    def test_bound_launch_prepares_fixture_input_and_preserves_it_on_restart(self):
        with tempfile.TemporaryDirectory() as directory:
            runner = object.__new__(AgentNativeJourney)
            runner.journey = "queue-edit"
            runner.run_root = Path(directory) / "owned-run"
            runner.storage_root = runner.run_root / "storage"
            runner.runtime_binding = MagicMock()
            runner.runtime_sessions = []
            runner.client = {"id": "desktop"}
            runner.fresh_actor_fixture = True
            runner.proxy = None
            runner._restore_public_station_origin = MagicMock()

            with patch.dict("os.environ", {"PT_ACCEPTANCE_RUNTIME_CELL": "desktop-linux-native"},
                            clear=True):
                runner.start()
                workspace = runner.run_root / "u09-queue"
                workspace.mkdir()
                source = workspace / "brief.md"
                source.write_bytes(b"original fixture input")
                runner.start(require_initial_route=False)

            self.assertEqual(source.read_bytes(), b"original fixture input")
            self.assertFalse(runner.storage_root.exists())
            options = [
                call.args[1] for call in runner.runtime_binding.create_bound_session.call_args_list
            ]
            self.assertEqual([option.restore_session for option in options], [False, True])
            self.assertEqual(len(runner.runtime_sessions), 2)
