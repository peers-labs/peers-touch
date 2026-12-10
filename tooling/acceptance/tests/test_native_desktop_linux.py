from __future__ import annotations

import base64
import hashlib
import importlib.util
import io
import json
import os
import shlex
import socket
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

REMOTE_CONTROL_PATH = (
    Path(__file__).resolve().parents[1]
    / "images/desktop-linux/remote_control.py"
)
SPEC = importlib.util.spec_from_file_location(
    "desktop_linux_remote_control",
    REMOTE_CONTROL_PATH,
)
if SPEC is None or SPEC.loader is None:
    raise RuntimeError(f"failed to load {REMOTE_CONTROL_PATH}")
remote_control = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(remote_control)


class NativeDesktopLinuxActorTest(unittest.TestCase):
    def test_selects_exact_debug_process_window(self) -> None:
        self.assertEqual(
            remote_control._select_actor_window_process(
                "  92   92\n",
                "0x01  0 92 runtime Peers\n",
                92,
            ),
            92,
        )

    def test_selects_packaged_child_window_from_process_group(self) -> None:
        self.assertEqual(
            remote_control._select_actor_window_process(
                "  92   92\n  93   92\n 120  120\n",
                (
                    "0x01  0 120 runtime Other\n"
                    "0x02  0 93 runtime Peers\n"
                ),
                92,
            ),
            93,
        )

    def test_rejects_window_outside_actor_process_group(self) -> None:
        self.assertEqual(
            remote_control._select_actor_window_process(
                "  92   92\n 120  120\n",
                "0x01  0 120 runtime Other\n",
                92,
            ),
            0,
        )

    def test_cleanup_terminates_group_leader_not_window_child(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            run_root = Path(temporary)
            actor_root = run_root / "actors/alice"
            actor_root.mkdir(parents=True)
            (actor_root / "app.log").write_text("started\n", encoding="utf-8")
            completed = [
                mock.Mock(returncode=0),
                mock.Mock(returncode=1),
            ]
            with mock.patch.object(
                remote_control.subprocess,
                "run",
                side_effect=completed,
            ) as run:
                result = remote_control._stop_actor_record(
                    "desktop-linux",
                    run_root,
                    {
                        "actor": "alice",
                        "processId": 93,
                        "processGroupId": 92,
                    },
                )

        self.assertIn("kill -TERM -- -92", run.call_args_list[0].args[0][-1])
        self.assertIn("kill -0 -- -92", run.call_args_list[1].args[0][-1])
        self.assertEqual(result["processId"], 93)
        self.assertEqual(result["processGroupId"], 92)


class NativeDesktopLinuxAdapterInputTest(unittest.TestCase):
    def setUp(self) -> None:
        self.content = bytes(range(256)) * 2048
        self.request = {
            "content": base64.b64encode(self.content).decode("ascii"),
            "mimeType": "image/png",
            "display": ":77",
        }
        self.serialized = json.dumps(self.request, sort_keys=True)
        self.args = SimpleNamespace(
            runtime_root="synthetic-runtime",
            cell_id="synthetic-cell",
            run_id="synthetic-run",
            container_name="synthetic-container",
            operation="write_clipboard_content",
            timeout=7,
        )

    def test_provisioner_sends_complete_large_request_on_stdin(self) -> None:
        from tooling.acceptance.provisioners.native_desktop_linux import (
            NativeDesktopLinuxProvisioner,
        )

        provisioner = NativeDesktopLinuxProvisioner.__new__(
            NativeDesktopLinuxProvisioner,
        )
        provisioner.profile = SimpleNamespace(
            display=":77", runtime_root="synthetic-runtime",
        )
        provisioner.contract = SimpleNamespace(cell_id="synthetic-cell")
        provisioner._require_state = mock.Mock(return_value={
            "remoteControl": "/synthetic/remote_control.py",
            "runId": "synthetic-run",
            "containerName": "synthetic-container",
        })
        provisioner.transport = mock.Mock()
        provisioner.transport.run_argv.return_value = subprocess.CompletedProcess(
            (), 0, stdout="{}", stderr="",
        )
        request = {**self.request, "display": ":foreign"}
        self.assertEqual(
            provisioner.execute_adapter("write_clipboard_content", request), {},
        )
        call = provisioner.transport.run_argv.call_args
        self.assertLess(len(" ".join(call.args[0])), 4096)
        self.assertNotIn("--payload", call.args[0])
        self.assertEqual(json.loads(call.kwargs["input_text"]), self.request)

    def test_container_pipe_preserves_large_unicode_input(self) -> None:
        actual_run = subprocess.run
        serialized = json.dumps(
            {"content": self.serialized, "text": "完整输入\n$HOME `literal`"},
            ensure_ascii=False,
        )

        def run(argv, **kwargs):
            self.assertEqual(argv[:4], (
                "docker", "exec", "-i", "synthetic-container",
            ))
            return actual_run(argv[4:], **kwargs)

        with mock.patch.object(remote_control.subprocess, "run", side_effect=run):
            completed = remote_control._container_command(
                "synthetic-container", sys.executable, "-c",
                "import sys; sys.stdout.write(sys.stdin.read())",
                input_text=serialized, timeout=7,
            )
        self.assertEqual(completed.stdout, serialized)

    def test_remote_adapter_decodes_complete_original_bytes_from_stdin(self) -> None:
        actual_run = subprocess.run
        digest = hashlib.sha256(self.content).hexdigest()
        bootstrap = f"""
import hashlib
from types import SimpleNamespace
import tooling.acceptance.drivers.native.linux_x11 as native
def write(content, *, mime_type):
    assert hashlib.sha256(content).hexdigest() == {digest!r}
    assert mime_type == "image/png"
def create(display):
    assert display == ":77"
    return SimpleNamespace(write_clipboard_content=write)
native.LinuxX11NativeDesktopAdapter = create
"""

        def container(name, *argv, **kwargs):
            self.assertEqual(name, "synthetic-container")
            if argv[0] == "sed":
                return subprocess.CompletedProcess(
                    (), 0, stdout="unix:path=/synthetic/dbus\n", stderr="",
                )
            self.assertLess(len(" ".join(argv)), 8192)
            self.assertEqual(argv[-1], "write_clipboard_content")
            return actual_run(
                [sys.executable, "-c", bootstrap + remote_control._ADAPTER_SCRIPT,
                 "write_clipboard_content"],
                input=kwargs["input_text"], text=True, capture_output=True,
                timeout=kwargs["timeout"], check=True,
            )

        with (
            mock.patch.object(remote_control, "_runtime_root", return_value=Path("/synthetic")),
            mock.patch.object(remote_control, "_owned_lease"),
            mock.patch.object(remote_control, "_container_command", side_effect=container),
            mock.patch.object(sys, "stdin", io.StringIO(self.serialized)),
            mock.patch.object(sys, "stdout", new_callable=io.StringIO) as output,
        ):
            self.assertEqual(remote_control.adapter(self.args), 0)
        self.assertEqual(json.loads(output.getvalue()), {})

    def test_invalid_input_fails_before_container_execution(self) -> None:
        for serialized in ("[]", "null", "{invalid"):
            with (
                self.subTest(serialized=serialized),
                mock.patch.object(remote_control, "_runtime_root", return_value=Path("/synthetic")),
                mock.patch.object(remote_control, "_owned_lease"),
                mock.patch.object(remote_control, "_container_command") as container,
                mock.patch.object(sys, "stdin", io.StringIO(serialized)),
            ):
                with self.assertRaises(ValueError):
                    remote_control.adapter(self.args)
                container.assert_not_called()

    def test_foreign_lease_is_rejected_before_reading_input(self) -> None:
        with (
            mock.patch.object(remote_control, "_runtime_root", return_value=Path("/synthetic")),
            mock.patch.object(
                remote_control, "_owned_lease",
                side_effect=RuntimeError("runtime-cell lease ownership mismatch"),
            ),
            mock.patch.object(remote_control, "_container_command") as container,
            mock.patch.object(sys, "stdin") as input_stream,
        ):
            with self.assertRaisesRegex(RuntimeError, "lease ownership mismatch"):
                remote_control.adapter(self.args)
            input_stream.read.assert_not_called()
            container.assert_not_called()


class NativeDesktopLinuxHostPreflightTest(unittest.TestCase):
    def setUp(self) -> None:
        from tooling.acceptance.provisioners.native_desktop_linux import (
            NativeDesktopLinuxProvisioner,
        )

        self.provisioner = NativeDesktopLinuxProvisioner.__new__(
            NativeDesktopLinuxProvisioner,
        )
        self.provisioner.contract = SimpleNamespace(cell_id="desktop-linux-native")
        self.provisioner.profile = SimpleNamespace(
            deploy_environment="acceptance-linux",
        )
        self.provisioner.transport = mock.Mock()

    def test_host_distribution_is_independent_of_container_userland(self) -> None:
        for distribution in ("Ubuntu 20.04.6 LTS", "Ubuntu 22.04.5 LTS", "Debian GNU/Linux 12"):
            with self.subTest(distribution=distribution):
                self.provisioner.transport.run_argv.return_value = subprocess.CompletedProcess(
                    [], 0, f"{distribution}\n5.15.0-203-generic\nx86_64\n", "",
                )
                observed = self.provisioner._host_preflight()
                self.assertEqual(observed["distribution"], distribution)
                self.assertEqual(observed["architecture"], "x86_64")

    def test_rejects_failed_host_probes_and_invalid_identity(self) -> None:
        from tooling.acceptance.core.errors import BlockedError

        for exit_code, output in (
            (1, "Ubuntu 22.04.5 LTS\n5.15.0-203-generic\nx86_64\n"),
            (0, "Ubuntu 22.04.5 LTS\n5.15.0-203-generic\naarch64\n"),
            (0, "Ubuntu 22.04.5 LTS\n\nx86_64\n"),
            (0, "Ubuntu 22.04.5 LTS\n5.15.0-203-generic\n"),
        ):
            with self.subTest(exit_code=exit_code, output=output):
                self.provisioner.transport.run_argv.return_value = subprocess.CompletedProcess(
                    [], exit_code, output, "",
                )
                with self.assertRaises(BlockedError):
                    self.provisioner._host_preflight()


class NativeDesktopLinuxTransportScopeTest(unittest.TestCase):
    def test_cell_transport_does_not_consume_another_environment_connection(self) -> None:
        from tooling.acceptance.provisioners.native_desktop_linux import (
            NativeDesktopLinuxProvisioner,
        )
        from tooling.acceptance.transports.ssh import SSH_CONNECTIONS_ENV

        station_connection = '[{"target":{"host":"station.example","user":"station"}}]'
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            known_hosts = root / "known_hosts"
            known_hosts.write_text("", encoding="utf-8")
            (root / "acceptance-linux.env").write_text(
                "PT_ACCEPTANCE_CELL_DEPLOY_ENV=cell\n"
                "PT_ACCEPTANCE_CELL_IMAGE=cell:latest\n"
                "PT_ACCEPTANCE_CELL_IDENTITY=computer-use-cua\n",
                encoding="utf-8",
            )
            (root / "cell.env").write_text(
                "PT_DEPLOY_HOST=cell.example\n"
                "PT_DEPLOY_USER=cell\n"
                f"PT_DEPLOY_KNOWN_HOSTS_FILE={known_hosts}\n",
                encoding="utf-8",
            )
            with mock.patch.dict(os.environ, {
                SSH_CONNECTIONS_ENV: station_connection,
                "PT_ACCEPTANCE_CELL_PROFILE_FILE": "",
            }):
                provisioner = NativeDesktopLinuxProvisioner(
                    profile_root=root, deploy_root=root,
                )
                command = provisioner.transport.command_prefix()
                self.assertIn("StrictHostKeyChecking=yes", command)
                self.assertIn(f"UserKnownHostsFile={known_hosts}", command)
                self.assertIn("ControlPath=none", command)
                self.assertEqual(provisioner.transport.target.destination, "cell@cell.example")
                self.assertEqual(
                    provisioner.transport._source_guarded_argv(["true"]), ["true"],
                )
                from tooling.acceptance.core.source_sync import SourceSyncRequest

                request = SourceSyncRequest(
                    environment_name="cell", source_root=root, branch="main",
                    host="cell.example", user="cell", deploy_path="runtime/cell",
                    source_mode="direct",
                )
                provisioner.state_path = root / "cell-state.json"
                provisioner.tunnel_state_path = root / "cell-tunnels.json"
                module = "tooling.acceptance.provisioners.native_desktop_linux"
                with (
                    mock.patch(f"{module}.SourceSyncRequest.from_env_files", return_value=request),
                    mock.patch(f"{module}.RemoteGitSourceLease") as lease_factory,
                    mock.patch(f"{module}.RemoteSourceSynchronizer") as synchronizer,
                    mock.patch.object(provisioner, "_host_preflight"),
                    mock.patch.object(provisioner, "_stop_tunnel_supervisor"),
                    mock.patch.object(provisioner, "_write_state") as write_state,
                ):
                    synchronizer.return_value.sync.side_effect = RuntimeError("source sync probe")
                    with self.assertRaisesRegex(RuntimeError, "source sync probe"):
                        provisioner.ready()
                    self.assertEqual(
                        synchronizer.call_args.kwargs["connection_environment"], {},
                    )
                    self.assertTrue(synchronizer.call_args.kwargs["source_lease_held"])
                    preparing = write_state.call_args_list[0].args[0]
                    self.assertEqual(preparing["containerName"], "pt-acceptance-computer-use-cua")
                    self.assertEqual(preparing["buildContainerName"], "pt-acceptance-computer-use-cua-build")
                    self.assertTrue(
                        synchronizer.call_args.kwargs["source_lease_owner"].startswith(
                            "runtime-cell:desktop-linux-native:",
                        ),
                    )
                    lease_factory.return_value.acquire.assert_called_once_with()
                    lease_factory.return_value.release.assert_called_once_with()
                    self.assertFalse(provisioner.state_path.exists())
                self.assertEqual(os.environ[SSH_CONNECTIONS_ENV], station_connection)


class NativeDesktopLinuxProfileIdentityTest(unittest.TestCase):
    def test_default_and_isolated_identity_use_the_same_platform_contract(self) -> None:
        from tooling.acceptance.core import RuntimeCellContract, RUNTIME_CELLS_DIR
        from tooling.acceptance.provisioners.native_desktop_linux import LinuxCellProfile
        from tooling.acceptance.core.errors import ProvisioningError

        contract = RuntimeCellContract.from_yaml(RUNTIME_CELLS_DIR / "desktop-linux-native.yaml")
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            path = root / "acceptance-linux.env"
            baseline = "PT_ACCEPTANCE_CELL_DEPLOY_ENV=cell\nPT_ACCEPTANCE_CELL_IMAGE=cell:latest\n"
            with mock.patch.dict(os.environ, {"PT_ACCEPTANCE_CELL_PROFILE_FILE": ""}):
                path.write_text(baseline)
                self.assertEqual(LinuxCellProfile.load(contract, profile_root=root).identity, contract.cell_id)
                path.write_text(baseline + "PT_ACCEPTANCE_CELL_IDENTITY=computer-use-cua\n")
                self.assertEqual(LinuxCellProfile.load(contract, profile_root=root).identity, "computer-use-cua")
                for invalid in ("../other", "other;stop", "-other", "other/identity"):
                    path.write_text(baseline + f"PT_ACCEPTANCE_CELL_IDENTITY={invalid}\n")
                    with self.subTest(identity=invalid), self.assertRaises(ProvisioningError):
                        LinuxCellProfile.load(contract, profile_root=root)


class NativeDesktopLinuxDisplayPreflightTest(unittest.TestCase):
    def test_occupied_or_unverifiable_display_is_blocked(self) -> None:
        from tooling.acceptance.core.errors import BlockedError
        from tooling.acceptance.provisioners.native_desktop_linux import (
            NativeDesktopLinuxProvisioner,
        )

        provisioner = NativeDesktopLinuxProvisioner.__new__(NativeDesktopLinuxProvisioner)
        provisioner.contract = SimpleNamespace(cell_id="desktop-linux-native")
        provisioner.profile = SimpleNamespace(display=":199")
        provisioner.transport = mock.Mock()
        for detail in (
            "Display :199 already has an X server listener",
            "Cannot verify display :199 availability: Permission denied",
        ):
            with self.subTest(detail=detail):
                provisioner.transport.run_argv.return_value = subprocess.CompletedProcess(
                    [], 1, "", detail,
                )
                with self.assertRaises(BlockedError) as caught:
                    provisioner._assert_remote_display_free()
                self.assertIn(detail, str(caught.exception))

    @unittest.skipUnless(sys.platform.startswith("linux"), "Linux abstract Unix sockets")
    def test_listener_is_rejected_without_requiring_x_authentication(self) -> None:
        from tooling.acceptance.provisioners.native_desktop_linux import (
            _DISPLAY_AVAILABILITY_PROBE_SCRIPT,
        )

        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as listener:
            for number in range(9000, 10000):
                try:
                    listener.bind(f"\0/tmp/.X11-unix/X{number}")
                except OSError:
                    continue
                break
            else:
                self.fail("No isolated temporary display socket is available")
            listener.listen(1)
            command = [
                sys.executable, "-c", _DISPLAY_AVAILABILITY_PROBE_SCRIPT, f":{number}",
            ]
            occupied = subprocess.run(command, capture_output=True, text=True, timeout=5)
            self.assertNotEqual(occupied.returncode, 0)
            self.assertIn("already has an X server listener", occupied.stderr)
            self.assertGreaterEqual(listener.fileno(), 0)
        released = subprocess.run(command, capture_output=True, text=True, timeout=5)
        self.assertEqual(released.returncode, 0, released.stderr)


class NativeDesktopLinuxTunnelSupervisorTest(unittest.TestCase):
    def setUp(self) -> None:
        from tooling.acceptance.provisioners.native_desktop_linux import (
            NativeDesktopLinuxProvisioner,
        )

        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.provisioner = NativeDesktopLinuxProvisioner.__new__(
            NativeDesktopLinuxProvisioner,
        )
        self.provisioner.tunnel_state_path = Path(self.temporary.name) / "tunnels.json"
        self.provisioner.target = SimpleNamespace(
            host="cell.example", user="cell", port=22,
            known_hosts_file="", destination="cell@cell.example",
        )
        self.provisioner.profile = SimpleNamespace(
            webdriver_port=19500, observer_port=19501,
        )

    def test_supervisor_uses_its_cli_target_despite_station_connection_environment(self) -> None:
        from tooling.acceptance.provisioners import local_tunnel_supervisor as supervisor
        from tooling.acceptance.transports.ssh import SSH_CONNECTIONS_ENV, SshTransport

        def observe_forward(transport, *, remote_port):
            self.assertEqual(transport.target.destination, "cell@cell.example")
            self.assertIn("ControlPath=none", transport.command_prefix())
            self.assertEqual(remote_port, 19500)
            raise RuntimeError("forward probe reached")

        station_connection = '[{"target":{"host":"station.example","user":"station"}}]'
        args = [
            "supervisor", "--state-path", str(self.provisioner.tunnel_state_path),
            "--host", "cell.example", "--user", "cell", "--expires-at", "1",
            "--forward", "webdriver:19500",
        ]
        with (
            mock.patch.dict(os.environ, {SSH_CONNECTIONS_ENV: station_connection}),
            mock.patch.object(sys, "argv", args),
            mock.patch.object(supervisor.signal, "signal"),
            mock.patch.object(
                SshTransport, "start_local_forward", autospec=True,
                side_effect=observe_forward,
            ),
        ):
            self.assertEqual(supervisor.main(), 1)
            self.assertEqual(os.environ[SSH_CONNECTIONS_ENV], station_connection)
        state = json.loads(self.provisioner.tunnel_state_path.read_text())
        self.assertEqual(state["error"], "forward probe reached")
        self.assertTrue(state["cleanupComplete"])

    @unittest.skipUnless(hasattr(os, "WNOWAIT"), "requires unreaped child observation")
    def test_failed_start_reaps_the_owned_child_before_pid_liveness_checks(self) -> None:
        from tooling.acceptance.core.errors import ProvisioningError

        process = subprocess.Popen(
            [sys.executable, "-c", "raise SystemExit(7)"],
            start_new_session=True,
        )
        self.addCleanup(process.wait)
        os.waitid(os.P_PID, process.pid, os.WEXITED | os.WNOWAIT)
        state = {
            "status": "FAILED", "supervisorPid": process.pid,
            "tunnels": [], "error": "forward startup failed", "cleanupComplete": True,
        }

        def read_state():
            self.provisioner.tunnel_state_path.write_text(json.dumps(state))
            return state

        original_popen = subprocess.Popen

        def spawn(command, *args, **kwargs):
            if any(str(value).endswith("local_tunnel_supervisor.py") for value in command):
                return process
            return original_popen(command, *args, **kwargs)

        module = "tooling.acceptance.provisioners.native_desktop_linux"
        with (
            mock.patch(f"{module}.subprocess.Popen", side_effect=spawn),
            mock.patch.object(self.provisioner, "_read_tunnel_state", side_effect=read_state),
            mock.patch(f"{module}.os.killpg") as kill,
        ):
            with self.assertRaisesRegex(ProvisioningError, "forward startup failed"):
                self.provisioner._start_tunnel_supervisor(1)
            self.assertEqual(process.returncode, 7)
            kill.assert_not_called()
        self.assertFalse(self.provisioner.tunnel_state_path.exists())

    def test_start_without_state_stops_and_reaps_its_owned_child(self) -> None:
        process = subprocess.Popen(
            [sys.executable, "-c", "import time; time.sleep(30)"],
            start_new_session=True,
        )
        self.addCleanup(process.wait)
        try:
            self.provisioner._stop_tunnel_supervisor(process=process)
            self.assertIsNotNone(process.returncode)
            self.assertFalse(self.provisioner.tunnel_state_path.exists())
        finally:
            if process.poll() is None:
                process.terminate()

    def test_owned_child_rejects_a_different_recorded_pid(self) -> None:
        from tooling.acceptance.core.errors import ProvisioningError

        process = mock.Mock(pid=123)
        self.provisioner.tunnel_state_path.write_text(json.dumps({
            "supervisorPid": 456, "tunnels": [],
        }))
        module = "tooling.acceptance.provisioners.native_desktop_linux"
        with mock.patch(f"{module}.os.killpg") as kill:
            with self.assertRaisesRegex(ProvisioningError, "identity"):
                self.provisioner._stop_tunnel_supervisor(process=process)
            kill.assert_not_called()
            process.wait.assert_not_called()
        self.assertTrue(self.provisioner.tunnel_state_path.exists())

    def test_recovered_supervisor_still_requires_verified_process_identity(self) -> None:
        from tooling.acceptance.core.errors import ProvisioningError

        self.provisioner.tunnel_state_path.write_text(json.dumps({
            "supervisorPid": 123, "tunnels": [],
        }))
        module = "tooling.acceptance.provisioners.native_desktop_linux"
        with (
            mock.patch(f"{module}._pid_alive", return_value=True),
            mock.patch(f"{module}.subprocess.run", return_value=SimpleNamespace(stdout="other app")),
            mock.patch(f"{module}.os.killpg") as kill,
        ):
            with self.assertRaisesRegex(ProvisioningError, "unverified"):
                self.provisioner._stop_tunnel_supervisor()
            kill.assert_not_called()
        self.assertTrue(self.provisioner.tunnel_state_path.exists())


class NativeDesktopLinuxMouseBoundsTest(unittest.TestCase):
    def setUp(self) -> None:
        from tooling.acceptance.drivers.native.linux_x11 import (
            LinuxX11NativeDesktopAdapter,
        )

        self.adapter = LinuxX11NativeDesktopAdapter(":99")
        self.display = mock.MagicMock()
        self.display.screen.return_value.root.get_geometry.return_value = (
            SimpleNamespace(width=1280, height=720)
        )

    def test_offscreen_input_is_rejected_before_xtest_can_clamp_it(self) -> None:
        from tooling.acceptance.core.errors import DriverError
        from tooling.acceptance.drivers.native.base import MouseAction

        with (
            mock.patch.object(self.adapter, "_open_display", return_value=self.display),
            mock.patch("Xlib.ext.xtest.fake_input") as post,
        ):
            for point in (
                (1941.0, 177.0), (1280.0, 0.0), (0.0, 720.0),
                (-1.0, 0.0), (1279.6, 0.0), (float("nan"), 0.0),
            ):
                with self.subTest(point=point), self.assertRaises(DriverError):
                    self.adapter.post_mouse((MouseAction.LEFT_DOWN,), point)
            post.assert_not_called()

    def test_valid_input_uses_actual_screen_dimensions(self) -> None:
        from tooling.acceptance.drivers.native.base import MouseAction

        with (
            mock.patch.object(self.adapter, "_open_display", return_value=self.display),
            mock.patch("Xlib.ext.xtest.fake_input") as post,
        ):
            self.adapter.post_mouse((MouseAction.LEFT_DOWN,), (1279.0, 719.0))
            self.assertEqual(post.call_count, 2)
            self.assertEqual(post.call_args.kwargs, {"x": 1279, "y": 719})
            self.display.sync.assert_called_once()
            self.display.close.assert_called_once()

    def test_offscreen_probe_reports_error_without_inspecting_windows(self) -> None:
        with (
            mock.patch.object(self.adapter, "_open_display", return_value=self.display),
            mock.patch.object(self.adapter, "_client_windows") as windows,
        ):
            stack = self.adapter.window_stack_at_point((1941.0, 177.0))
            self.assertIn("outside screen 1280x720", stack.error)
            windows.assert_not_called()


class NativeDesktopLinuxImageBuildTest(unittest.TestCase):
    def setUp(self) -> None:
        from tooling.acceptance.core import RuntimeCellContract, RUNTIME_CELLS_DIR
        from tooling.acceptance.provisioners.native_desktop_linux import (
            LinuxCellProfile, NativeDesktopLinuxProvisioner,
        )

        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.contract = RuntimeCellContract.from_yaml(
            RUNTIME_CELLS_DIR / "desktop-linux-native.yaml",
        )
        self.path = self.root / "acceptance-linux.env"
        self.baseline = "PT_ACCEPTANCE_CELL_DEPLOY_ENV=cell\nPT_ACCEPTANCE_CELL_IMAGE=cell:latest\n"
        self.path.write_text(self.baseline)
        self.provisioner = NativeDesktopLinuxProvisioner.__new__(NativeDesktopLinuxProvisioner)
        with mock.patch.dict(os.environ, {"PT_ACCEPTANCE_CELL_PROFILE_FILE": ""}):
            self.provisioner.profile = LinuxCellProfile.load(self.contract, profile_root=self.root)
        self.provisioner.transport = mock.Mock()
        self.log_path = self.root / "logs/run/image-build.log"
        self.ids = (
            subprocess.CompletedProcess([], 0, "1000\n", ""),
            subprocess.CompletedProcess([], 0, "1000\n", ""),
        )

    def test_mirror_is_optional_and_rejects_non_https_configuration(self) -> None:
        from tooling.acceptance.core.errors import ProvisioningError
        from tooling.acceptance.provisioners.native_desktop_linux import LinuxCellProfile

        self.assertEqual(self.provisioner.profile.ubuntu_mirror_url, "")
        with mock.patch.dict(os.environ, {"PT_ACCEPTANCE_CELL_PROFILE_FILE": ""}):
            for url in ("https://mirror.example/ubuntu/", "http://mirror.example/ubuntu", "file:///tmp/ubuntu", "https://mirror.example\nother"):
                self.path.write_text(self.baseline + "PT_ACCEPTANCE_CELL_UBUNTU_MIRROR_URL=" + json.dumps(url) + "\n")
                with self.subTest(url=url):
                    if url.startswith("https://") and "\n" not in url:
                        profile = LinuxCellProfile.load(self.contract, profile_root=self.root)
                        self.assertEqual(profile.ubuntu_mirror_url, url.rstrip("/"))
                    else:
                        with self.assertRaises(ProvisioningError):
                            LinuxCellProfile.load(self.contract, profile_root=self.root)

    def test_build_retains_full_output_before_inspecting_image_digest(self) -> None:
        self.provisioner.transport.run_argv.side_effect = (
            *self.ids,
            subprocess.CompletedProcess([], 0, "o" * 6000, "e" * 6000),
            subprocess.CompletedProcess([], 0, "sha256:" + "a" * 64, ""),
        )
        digest = self.provisioner._build_image(Path("/remote/source"), log_path=self.log_path)
        self.assertEqual(digest, "a" * 64)
        self.assertEqual(self.log_path.read_text(), "o" * 6000 + "e" * 6000)

    def test_timeout_retains_partial_bytes_and_does_not_inspect_image(self) -> None:
        from tooling.acceptance.core.errors import BlockedError

        self.provisioner.transport.run_argv.side_effect = (
            *self.ids,
            subprocess.TimeoutExpired("docker build", 1800, output=b"cached\n", stderr="下载失败\n".encode()),
        )
        with self.assertRaises(BlockedError) as raised:
            self.provisioner._build_image(Path("/remote/source"), log_path=self.log_path)
        self.assertIn(str(self.log_path), str(raised.exception))
        self.assertEqual(self.log_path.read_text(), "cached\n下载失败\n")
        self.assertEqual(self.provisioner.transport.run_argv.call_count, 3)

    def test_failed_build_retains_both_streams_and_does_not_inspect_image(self) -> None:
        from tooling.acceptance.core.errors import BlockedError

        self.provisioner.transport.run_argv.side_effect = (
            *self.ids, subprocess.CompletedProcess([], 1, "o" * 6000, "e" * 6000),
        )
        with self.assertRaises(BlockedError):
            self.provisioner._build_image(Path("/remote/source"), log_path=self.log_path)
        self.assertEqual(self.log_path.read_text(), "o" * 6000 + "e" * 6000)
        self.assertEqual(self.provisioner.transport.run_argv.call_count, 3)


class NativeDesktopLinuxBinaryEquipmentTest(unittest.TestCase):
    def setUp(self) -> None:
        from tooling.acceptance.provisioners.native_desktop_linux import NativeDesktopLinuxProvisioner

        self.provisioner = NativeDesktopLinuxProvisioner.__new__(NativeDesktopLinuxProvisioner)
        self.provisioner.profile = SimpleNamespace(
            identity="computer-use-cua", cache_root="cache", cargo_registry_index="sparse+https://index.crates.io/",
            image_ref="synthetic-image",
        )
        self.provisioner.contract = SimpleNamespace(cell_id="desktop-linux-native")
        self.provisioner.deploy_values = {"PT_DEPLOY_PATH": "source"}
        self.provisioner._prepare_remote_build_paths = mock.Mock()
        self.provisioner.transport = mock.Mock()
        self.helper = {
            "os": "linux", "arch": "amd64",
            "output": "/workspace/run/lib/peers-touch-desktop/native-runtime/native-cli-runtime",
            "resources": {
                "../../../tooling/distribution/build/native-runtime/linux-amd64/native-cli-runtime":
                    "native-runtime/native-cli-runtime",
            },
            "sha256": "a" * 64,
        }

    def build(self, output: str) -> str:
        self.provisioner.transport.run_argv.side_effect = (
            subprocess.CompletedProcess([], 0, "1000\n", ""),
            subprocess.CompletedProcess([], 0, "1000\n", ""),
            subprocess.CompletedProcess([], 0, output, ""),
        )
        return self.provisioner._build_binary(
            remote_source=Path("/remote/source"), run_root=Path("/remote/run"),
            build_container_name="pt-acceptance-computer-use-cua-build",
            artifact_kind="acceptance-binary",
        )

    def test_build_binds_copied_canonical_helper_before_cargo(self) -> None:
        digest = self.build("PT_NATIVE_RUNTIME_HELPER " + json.dumps(self.helper) + "\n" + "b" * 64 + "  desktop\n")
        self.assertEqual(digest, "b" * 64)
        self.assertEqual(self.provisioner._native_runtime_helper, self.helper)
        argv = self.provisioner.transport.run_argv.call_args.args[0]
        self.assertEqual(argv[argv.index("--name") + 1], "pt-acceptance-computer-use-cua-build")
        words = shlex.split(argv[-1])
        script = words[words.index("--eval") + 1]
        self.assertIn("prepareNativeRuntime", script)
        self.assertIn("nativeRuntimeResource(process.cwd(),'linux','x64')", script)
        self.assertIn("original.equals(copy)", script)
        completed = subprocess.run(
            ["node", "--input-type=module", "--check"], input=script,
            text=True, capture_output=True, timeout=10,
        )
        self.assertEqual(completed.returncode, 0, completed.stderr)
        self.assertLess(words.index("--eval"), words.index("cargo"))
        self.assertIn("PT_NATIVE_RUNTIME_HELPER=" + self.helper["output"], words)

    def test_missing_or_foreign_helper_cannot_publish_build_identity(self) -> None:
        from tooling.acceptance.core.errors import ProvisioningError

        for metadata in (None, {**self.helper, "arch": "arm64"},
                         {**self.helper, "output": "/foreign/helper"},
                         {**self.helper, "sha256": "invalid"}):
            with self.subTest(metadata=metadata):
                output = "" if metadata is None else "PT_NATIVE_RUNTIME_HELPER " + json.dumps(metadata) + "\n"
                with self.assertRaises(ProvisioningError):
                    self.build(output + "b" * 64 + "  desktop\n")


class NativeDesktopLinuxManifestContainerTest(unittest.TestCase):
    def setUp(self) -> None:
        from tooling.acceptance.provisioners.native_desktop_linux import NativeDesktopLinuxProvisioner
        from tooling.acceptance.core import RuntimeCellContract, RUNTIME_CELLS_DIR

        self.provisioner = NativeDesktopLinuxProvisioner.__new__(NativeDesktopLinuxProvisioner)
        self.provisioner.contract = RuntimeCellContract.from_yaml(RUNTIME_CELLS_DIR / "desktop-linux-native.yaml")
        self.provisioner.profile = SimpleNamespace(
            identity="computer-use-cua", name="synthetic-profile", display=":199", webdriver_port=19500,
        )
        self.provisioner.target = SimpleNamespace(host="cell.example", known_hosts_file="")
        self.provisioner.transport = mock.Mock()
        self.provisioner.transport.run_argv.return_value = subprocess.CompletedProcess(
            [], 0, "Ubuntu 24.04\nx86_64\n", "",
        )

    def manifest(self, container: str):
        from datetime import datetime, timezone

        with mock.patch(
            "tooling.acceptance.provisioners.native_desktop_linux.subprocess.run",
            return_value=SimpleNamespace(stdout="pinned synthetic host key"),
        ):
            return self.provisioner._manifest(
                gate_id="runtime-cell-preflight", run_id="synthetic-run",
                expires_at=datetime.now(timezone.utc),
                host={"distribution": "Debian", "kernel": "6.1", "architecture": "x86_64"},
                source=SimpleNamespace(commit="c" * 40, remote_source_digest="d" * 64, remote_checkout_clean=True),
                image_digest="e" * 64, binary_sha256="f" * 64, artifact_kind="acceptance-binary",
                container_name=container, ready={"webkitVersion": "4.1"},
                adapter={"input": True, "focus": True, "pointOwnership": True, "screenshot": True},
                webdriver_local_port=19500,
            )

    def test_custom_container_readback_retains_separate_contract_identity(self) -> None:
        manifest = self.manifest("pt-acceptance-computer-use-cua")
        self.assertEqual(manifest.cell_id, "desktop-linux-native")
        self.assertEqual(manifest.platform.distribution, "Ubuntu 24.04")
        self.assertEqual(
            self.provisioner.transport.run_argv.call_args.args[0][:3],
            ("docker", "exec", "pt-acceptance-computer-use-cua"),
        )

    def test_foreign_container_is_refused_before_any_readback(self) -> None:
        from tooling.acceptance.core.errors import ProvisioningError

        with self.assertRaisesRegex(ProvisioningError, "owned Profile identity"):
            self.manifest("pt-acceptance-desktop-linux-native")
        self.provisioner.transport.run_argv.assert_not_called()


if __name__ == "__main__":
    unittest.main()
