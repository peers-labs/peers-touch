"""A listening SSH forward cannot supply native Desktop liveness evidence."""
import json
import socket
import subprocess
import sys
import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock

from tooling.acceptance.core.errors import DriverError, ProvisioningError
from tooling.acceptance.drivers.native.runtime import RemoteNativeDesktopRuntimeBinding
from tooling.acceptance.provisioners.native_desktop_linux import NativeDesktopLinuxProvisioner


class NativeListenerTests(unittest.TestCase):
    def cell(self, port):
        cell = NativeDesktopLinuxProvisioner.__new__(NativeDesktopLinuxProvisioner)
        cell._require_state = MagicMock(return_value={"containerName": "owned-cell"})
        cell._retained_file_actors = set()
        cell._actors = {"owner": SimpleNamespace(released=False, webdriver_remote_port=port)}
        cell.transport = MagicMock()
        cell.transport.run_argv.side_effect = lambda args, **options: subprocess.run(
            [sys.executable, *args[4:]], capture_output=True, text=True,
            timeout=options["timeout"], check=options["check"],
        )
        return cell

    def test_closed_remote_port_stays_closed_with_live_local_forward(self):
        with socket.socket() as forwarded, socket.socket() as native:
            forwarded.bind(("127.0.0.1", 0))
            forwarded.listen()
            native.bind(("127.0.0.1", 0))
            native.listen()
            native_port = native.getsockname()[1]
            cell = self.cell(native_port)
            self.assertTrue(cell.actor_webdriver_listener_open("owner"))
            native.close()
            self.assertFalse(cell.actor_webdriver_listener_open("owner"))
            with socket.create_connection(forwarded.getsockname(), timeout=2):
                pass
            call = cell.transport.run_argv.call_args
            self.assertEqual(call.args[0][:5], ("docker", "exec", "owned-cell", "python3", "-c"))
            self.assertEqual(call.args[0][-1], str(native_port))

    def test_only_verified_retained_actor_can_be_observed_after_stop(self):
        cell = self.cell(4401)
        cell._actors.clear()
        with self.assertRaisesRegex(ProvisioningError, "owned actor"):
            cell.actor_webdriver_listener_open("owner")
        cell._retained_file_actors.add("owner")
        self.assertFalse(cell.actor_webdriver_listener_open("owner"))
        with self.assertRaises(ProvisioningError):
            cell.actor_webdriver_listener_open("foreign")
        cell.transport.run_argv.assert_not_called()

    def test_missing_port_and_invalid_remote_observation_fail_closed(self):
        cell = self.cell(0)
        with self.assertRaisesRegex(ProvisioningError, "remote WebDriver port"):
            cell.actor_webdriver_listener_open("owner")
        cell._actors["owner"].webdriver_remote_port = 4401
        cell.transport.run_argv.side_effect = None
        for value in ({"open": "false"}, {"open": None}, [], {}):
            cell.transport.run_argv.return_value = SimpleNamespace(stdout=json.dumps(value))
            with self.assertRaisesRegex(ProvisioningError, "invalid evidence"):
                cell.actor_webdriver_listener_open("owner")

    def test_binding_requires_original_cell_listener_owner(self):
        binding = RemoteNativeDesktopRuntimeBinding.__new__(RemoteNativeDesktopRuntimeBinding)
        binding._cell = SimpleNamespace()
        with self.assertRaises(DriverError):
            binding.native_webdriver_listener_open("owner")
        binding._cell.actor_webdriver_listener_open = MagicMock(return_value=False)
        self.assertFalse(binding.native_webdriver_listener_open("owner"))
        binding._cell.actor_webdriver_listener_open.assert_called_once_with("owner")
        binding._cell.actor_webdriver_listener_open.return_value = "false"
        with self.assertRaises(DriverError):
            binding.native_webdriver_listener_open("owner")
