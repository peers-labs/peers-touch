from __future__ import annotations

import base64
import json
import os
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import Mock, patch

from tooling.acceptance.provisioners.windows_desktop_broker import (
    BrokerError,
    InteractiveTaskScheduler,
    ScheduledTask,
    WindowsDesktopBroker,
    _powershell_failure_detail,
    _windows_path,
)


def _decode_script(command: tuple[str, ...]) -> str:
    return base64.b64decode(command[-1]).decode("utf-16le")


class _RecordingRunner:
    def __init__(self, returncode: int = 0) -> None:
        self.returncode = returncode
        self.commands: list[tuple[str, ...]] = []

    def __call__(self, command: tuple[str, ...], **_: object) -> subprocess.CompletedProcess[str]:
        self.commands.append(command)
        return subprocess.CompletedProcess(
            command,
            self.returncode,
            stdout="",
            stderr="" if self.returncode == 0 else "failed",
        )


class _RecordingScheduler:
    def __init__(self) -> None:
        self.registered: list[tuple[ScheduledTask, datetime | None]] = []
        self.started: list[str] = []
        self.unregistered: list[str] = []

    def register_interactive(
        self,
        task: ScheduledTask,
        *,
        start_at: datetime | None = None,
    ) -> None:
        self.registered.append((task, start_at))

    def start(self, task_name: str) -> None:
        self.started.append(task_name)

    def stop(self, task_name: str) -> None:
        self.started = [
            current for current in self.started if current != task_name
        ]

    def unregister(self, task_name: str) -> None:
        self.unregistered.append(task_name)

    def exists(self, task_name: str) -> bool:
        return task_name not in self.unregistered


class InteractiveTaskSchedulerTest(unittest.TestCase):
    def test_registration_uses_interactive_token_without_password(self) -> None:
        runner = _RecordingRunner()
        scheduler = InteractiveTaskScheduler(
            user_id="sixwin\\administrator",
            runner=runner,
        )
        scheduler.register_interactive(
            ScheduledTask(
                name="PeersTouch-Acceptance-run-actor-alice",
                executable="python.exe",
                arguments=("worker.py", "a b"),
                user_id="sixwin\\administrator",
            )
        )

        script = _decode_script(runner.commands[0])
        self.assertIn("[Console]::OutputEncoding=$utf8", script)
        self.assertIn("-LogonType Interactive", script)
        self.assertNotIn("-LogonType InteractiveToken", script)
        self.assertIn("-RunLevel Highest", script)
        self.assertIn("Register-ScheduledTask", script)
        self.assertNotIn("Password", script)

    def test_registration_failure_is_not_silently_ignored(self) -> None:
        scheduler = InteractiveTaskScheduler(
            user_id="administrator",
            runner=_RecordingRunner(returncode=1),
        )
        with self.assertRaisesRegex(BrokerError, "register scheduled task failed"):
            scheduler.register_interactive(
                ScheduledTask(
                    name="PeersTouch-Acceptance-run-probe",
                    executable="python.exe",
                    arguments=("worker.py",),
                    user_id="administrator",
                )
            )

    def test_idempotent_stop_and_unregister_end_with_explicit_success(
        self,
    ) -> None:
        runner = _RecordingRunner()
        scheduler = InteractiveTaskScheduler(
            user_id="administrator",
            runner=runner,
        )

        scheduler.stop("PeersTouch-Acceptance-run-actor-alice")
        scheduler.unregister("PeersTouch-Acceptance-run-actor-alice")

        self.assertEqual(len(runner.commands), 2)
        for command in runner.commands:
            self.assertTrue(_decode_script(command).endswith("; exit 0"))


class PowerShellCleanupTest(unittest.TestCase):
    def test_exited_process_is_not_live_despite_retained_process_record(self) -> None:
        completed = subprocess.CompletedProcess(
            ("powershell.exe",), 3, stdout="", stderr="",
        )
        with patch(
            "tooling.acceptance.provisioners.windows_desktop_broker.subprocess.run",
            return_value=completed,
        ) as observed:
            self.assertFalse(WindowsDesktopBroker._process_alive(42))
        script = _decode_script(observed.call_args.args[0])
        self.assertIn("$null -ne $process", script)
        self.assertIn("-not $process.HasExited", script)

    def test_progress_only_clixml_is_not_reported_as_a_failure_detail(
        self,
    ) -> None:
        completed = subprocess.CompletedProcess(
            ("powershell.exe",),
            1,
            stdout="",
            stderr=(
                "#< CLIXML\n"
                '<Objs xmlns="http://schemas.microsoft.com/powershell/2004/04">'
                '<Obj S="progress"><S N="Message">'
                "Preparing modules for first use."
                "</S></Obj></Objs>"
            ),
        )

        self.assertEqual(_powershell_failure_detail(completed), "exit code 1")

    def test_process_absence_closes_cleanup_despite_progress_clixml(
        self,
    ) -> None:
        completed = subprocess.CompletedProcess(
            ("powershell.exe",),
            1,
            stdout="",
            stderr=(
                "#< CLIXML\n"
                '<Objs xmlns="http://schemas.microsoft.com/powershell/2004/04">'
                '<Obj S="progress"><S N="Message">'
                "Preparing modules for first use."
                "</S></Obj></Objs>"
            ),
        )
        with (
            patch(
                "tooling.acceptance.provisioners.windows_desktop_broker."
                "subprocess.run",
                return_value=completed,
            ) as stop,
            patch.object(
                WindowsDesktopBroker,
                "_process_alive",
                return_value=False,
            ),
        ):
            WindowsDesktopBroker._stop_process(42)
        script = _decode_script(stop.call_args.args[0])
        self.assertIn("$env:SystemRoot\\System32\\taskkill.exe", script)
        self.assertIn("/PID 42 /T /F", script)
        self.assertNotIn("Stop-Process", script)

    def test_live_process_keeps_cleanup_fail_closed(self) -> None:
        completed = subprocess.CompletedProcess(
            ("powershell.exe",),
            1,
            stdout="",
            stderr=(
                "#< CLIXML\n"
                '<Objs xmlns="http://schemas.microsoft.com/powershell/2004/04">'
                '<Obj S="progress"><S N="Message">'
                "Preparing modules for first use."
                "</S></Obj></Objs>"
            ),
        )
        with (
            patch(
                "tooling.acceptance.provisioners.windows_desktop_broker."
                "subprocess.run",
                return_value=completed,
            ),
            patch.object(
                WindowsDesktopBroker,
                "_process_alive",
                return_value=True,
            ),
            patch(
                "tooling.acceptance.provisioners.windows_desktop_broker."
                "time.monotonic",
                side_effect=(0.0, 16.0),
            ),
        ):
            with self.assertRaisesRegex(
                BrokerError,
                "process 42 remains alive; exit code 1",
            ):
                WindowsDesktopBroker._stop_process(42)


class WindowsDesktopBrokerLeaseTest(unittest.TestCase):
    def test_acquire_persists_ttl_and_registers_independent_cleanup(self) -> None:
        scheduler = _RecordingScheduler()
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / "runtime"
            broker = WindowsDesktopBroker(
                root,
                desktop_user="administrator",
                scheduler=scheduler,  # type: ignore[arg-type]
                now=lambda: 1_000.0,
            )
            result = broker.acquire(
                {
                    "runId": "run-1",
                    "expiresAtEpoch": 2_000,
                }
            )

            lease = json.loads(
                (root / "lease.json").read_text(encoding="utf-8")
            )
            self.assertEqual(lease["runId"], "run-1")
            self.assertEqual(lease["expiresAtEpoch"], 2_000)
            self.assertEqual(result["desktopUser"], "administrator")
            self.assertEqual(len(scheduler.registered), 1)
            task, trigger = scheduler.registered[0]
            self.assertIn("ttl-cleanup", task.name)
            self.assertEqual(task.user_id, "administrator")
            self.assertEqual(
                int(trigger.astimezone(timezone.utc).timestamp()),  # type: ignore[union-attr]
                2_000,
            )
            request = json.loads(
                base64.b64decode(task.arguments[-1], validate=True)
            )
            self.assertEqual(request["operation"], "cleanup")
            self.assertTrue(request["expired"])

    def test_acquire_rejects_expired_ttl(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            broker = WindowsDesktopBroker(
                Path(directory),
                desktop_user="administrator",
                scheduler=_RecordingScheduler(),  # type: ignore[arg-type]
                now=lambda: 1_000.0,
            )
            with self.assertRaisesRegex(BrokerError, "expiry"):
                broker.acquire(
                    {"runId": "run-1", "expiresAtEpoch": 1_000}
                )

    def test_prepare_display_freezes_auto_resize_and_persists_restore_state(
        self,
    ) -> None:
        scheduler = _RecordingScheduler()
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / "runtime"
            broker = WindowsDesktopBroker(
                root,
                desktop_user="administrator",
                scheduler=scheduler,  # type: ignore[arg-type]
                now=lambda: 1_000.0,
            )
            broker.acquire({"runId": "run-1", "expiresAtEpoch": 2_000})
            adapter = Mock(
                side_effect=(
                    {"width": 1919, "height": 952},
                    {
                        "previous": {"width": 1919, "height": 952},
                        "current": {"width": 1920, "height": 1080},
                    },
                )
            )

            with (
                patch.object(broker, "execute_adapter", adapter),
                patch.object(
                    broker,
                    "_service_running",
                    return_value=True,
                ),
                patch.object(broker, "_set_service_running") as service,
            ):
                result = broker.prepare_display(
                    {
                        "runId": "run-1",
                        "sourceRoot": r"C:\runtime\source",
                        "width": 1920,
                        "height": 1080,
                    }
                )

            lease = json.loads(
                broker.lease_path.read_text(encoding="utf-8")
            )
            self.assertTrue(result["prepared"])
            self.assertEqual(
                lease["displayLease"]["restoreGeometry"],
                {"width": 1919, "height": 952},
            )
            self.assertEqual(
                lease["displayLease"]["targetGeometry"],
                {"width": 1920, "height": 1080},
            )
            self.assertTrue(lease["displayLease"]["prepared"])
            self.assertFalse(lease["displayLease"]["restored"])
            service.assert_called_once_with("vdservice", False)

    def test_cleanup_restores_display_and_service_before_release(self) -> None:
        scheduler = _RecordingScheduler()
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / "runtime"
            broker = WindowsDesktopBroker(
                root,
                desktop_user="administrator",
                scheduler=scheduler,  # type: ignore[arg-type]
                now=lambda: 1_000.0,
            )
            broker.acquire({"runId": "run-1", "expiresAtEpoch": 2_000})
            lease = json.loads(
                broker.lease_path.read_text(encoding="utf-8")
            )
            lease["displayLease"] = {
                "autoResizeService": "vdservice",
                "serviceWasRunning": True,
                "sourceRoot": r"C:\runtime\source",
                "restoreGeometry": {"width": 1919, "height": 952},
                "targetGeometry": {"width": 1920, "height": 1080},
                "prepared": True,
                "restored": False,
            }
            broker._write_json(broker.lease_path, lease)
            adapter = Mock(
                return_value={
                    "previous": {"width": 1920, "height": 1080},
                    "current": {"width": 1919, "height": 952},
                }
            )

            with (
                patch.object(broker, "execute_adapter", adapter),
                patch.object(
                    broker,
                    "_service_running",
                    side_effect=(False, True),
                ),
                patch.object(broker, "_set_service_running") as service,
            ):
                result = broker.cleanup({"runId": "run-1"})

            self.assertTrue(result["clean"])
            self.assertFalse(root.exists())
            service.assert_called_once_with("vdservice", True)
            adapter.assert_called_once()
            self.assertTrue(adapter.call_args.kwargs["allow_expired"])
            self.assertEqual(
                adapter.call_args.args[0]["payload"],
                {"width": 1919, "height": 952},
            )

    def test_cleanup_retains_lease_when_display_restore_fails(self) -> None:
        scheduler = _RecordingScheduler()
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / "runtime"
            broker = WindowsDesktopBroker(
                root,
                desktop_user="administrator",
                scheduler=scheduler,  # type: ignore[arg-type]
                now=lambda: 1_000.0,
            )
            broker.acquire({"runId": "run-1", "expiresAtEpoch": 2_000})

            with patch.object(
                broker,
                "_restore_display",
                side_effect=BrokerError("restore failed"),
            ):
                with self.assertRaisesRegex(
                    BrokerError,
                    "display: restore failed",
                ):
                    broker.cleanup({"runId": "run-1"})

            self.assertTrue(broker.lease_path.is_file())
            self.assertNotIn(
                "PeersTouch-Acceptance-run-1-ttl-cleanup",
                scheduler.unregistered,
            )

    def test_cleanup_releases_actors_after_lease_expiry(self) -> None:
        scheduler = _RecordingScheduler()
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / "runtime"
            actor_root = root / "actors" / "run-1" / "alice"
            storage_root = actor_root / "storage"
            log_path = actor_root / "desktop.log"
            storage_root.mkdir(parents=True)
            log_path.write_text("actor log", encoding="utf-8")
            broker = WindowsDesktopBroker(
                root,
                desktop_user="administrator",
                scheduler=scheduler,  # type: ignore[arg-type]
                now=lambda: 2_000.0,
            )
            broker._write_json(
                broker.lease_path,
                {
                    "artifactKind": "windows-desktop-broker-lease",
                    "runId": "run-1",
                    "desktopUser": "administrator",
                    "expiresAtEpoch": 1_000,
                    "actors": {
                        "alice": {
                            "taskName": "PeersTouch-Acceptance-run-1-actor-alice",
                            "processId": 42,
                            "webdriverPort": 4645,
                            "gatewayPort": 3230,
                            "storageRoot": str(storage_root),
                            "logPath": str(log_path),
                            "statePath": str(actor_root / "state.json"),
                            "profile": "chat-native-alice",
                        }
                    },
                },
            )

            with (
                patch.object(broker, "_stop_process"),
                patch.object(broker, "_process_alive", return_value=False),
                patch.object(broker, "_port_listening", return_value=False),
            ):
                result = broker.cleanup({"runId": "run-1", "expired": True})

            self.assertTrue(result["clean"])
            self.assertTrue(result["expired"])
            self.assertFalse(root.exists())
            self.assertIn(
                "PeersTouch-Acceptance-run-1-actor-alice",
                scheduler.unregistered,
            )
            self.assertIn(
                "PeersTouch-Acceptance-run-1-ttl-cleanup",
                scheduler.unregistered,
            )

    def test_stop_actor_preserves_durable_state_outside_control_directory(
        self,
    ) -> None:
        scheduler = _RecordingScheduler()
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / "runtime"
            actor_root = root / "actors" / "run-1" / "alice"
            storage_root = root / "state" / "run-1" / "alice"
            log_path = actor_root / "logs" / "desktop.log"
            storage_file = storage_root / "chat.main.db"
            storage_file.parent.mkdir(parents=True)
            storage_file.write_text("durable", encoding="utf-8")
            log_path.parent.mkdir(parents=True)
            log_path.write_text("actor log", encoding="utf-8")
            broker = WindowsDesktopBroker(
                root,
                desktop_user="administrator",
                scheduler=scheduler,  # type: ignore[arg-type]
                now=lambda: 1_000.0,
            )
            broker._write_json(
                broker.lease_path,
                {
                    "artifactKind": "windows-desktop-broker-lease",
                    "runId": "run-1",
                    "desktopUser": "administrator",
                    "expiresAtEpoch": 2_000,
                    "actors": {
                        "alice": {
                            "taskName": "PeersTouch-Acceptance-run-1-actor-alice",
                            "processId": 42,
                            "webdriverPort": 4645,
                            "gatewayPort": 3230,
                            "storageRoot": str(storage_root),
                            "logPath": str(log_path),
                            "statePath": str(actor_root / "state.json"),
                            "profile": "chat-native-alice",
                        }
                    },
                },
            )

            with (
                patch.object(broker, "_stop_process"),
                patch.object(broker, "_process_alive", return_value=False),
                patch.object(broker, "_port_listening", return_value=False),
            ):
                result = broker.stop_actor(
                    {
                        "runId": "run-1",
                        "actor": "alice",
                        "preserveState": True,
                    }
                )

            self.assertTrue(result["storageReleased"])
            self.assertTrue(storage_file.is_file())
            self.assertFalse(actor_root.exists())
            lease = json.loads(
                broker.lease_path.read_text(encoding="utf-8")
            )
            self.assertEqual(lease["actors"], {})

    def test_persistent_storage_survives_final_stop_and_broker_cleanup(
        self,
    ) -> None:
        scheduler = _RecordingScheduler()
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / "runtime"
            actor_root = root / "actors" / "run-1" / "alice"
            storage_root = Path(directory) / "persistent-state" / "alice"
            storage_file = storage_root / "identity.seed"
            storage_file.parent.mkdir(parents=True)
            storage_file.write_text("durable", encoding="utf-8")
            log_path = actor_root / "logs" / "desktop.log"
            log_path.parent.mkdir(parents=True)
            broker = WindowsDesktopBroker(
                root,
                desktop_user="administrator",
                scheduler=scheduler,  # type: ignore[arg-type]
                now=lambda: 1_000.0,
            )
            broker._write_json(
                broker.lease_path,
                {
                    "artifactKind": "windows-desktop-broker-lease",
                    "runId": "run-1",
                    "desktopUser": "administrator",
                    "expiresAtEpoch": 2_000,
                    "actors": {
                        "alice": {
                            "taskName": "PeersTouch-Acceptance-run-1-actor-alice",
                            "processId": 42,
                            "webdriverPort": 4645,
                            "gatewayPort": 3230,
                            "storageRoot": str(storage_root),
                            "storageLifecycle": "persistent",
                            "logPath": str(log_path),
                            "statePath": str(actor_root / "state.json"),
                            "profile": "chat-native-alice",
                        }
                    },
                },
            )

            with (
                patch.object(broker, "_stop_process"),
                patch.object(broker, "_process_alive", return_value=False),
                patch.object(broker, "_port_listening", return_value=False),
            ):
                result = broker.stop_actor(
                    {"runId": "run-1", "actor": "alice"}
                )
                cleanup = broker.cleanup({"runId": "run-1"})

            self.assertTrue(result["storageReleased"])
            self.assertEqual(result["storageLifecycle"], "persistent")
            self.assertEqual(result["storageDisposition"], "retained")
            self.assertTrue(cleanup["clean"])
            self.assertFalse(root.exists())
            self.assertEqual(
                storage_file.read_text(encoding="utf-8"),
                "durable",
            )

    def test_actor_control_directory_is_scoped_by_run(self) -> None:
        scheduler = _RecordingScheduler()
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / "runtime"
            broker = WindowsDesktopBroker(
                root,
                desktop_user="administrator",
                scheduler=scheduler,  # type: ignore[arg-type]
                now=lambda: 1_000.0,
            )
            broker.acquire({"runId": "run-1", "expiresAtEpoch": 2_000})

            with patch.object(
                broker,
                "_wait_for_state",
                return_value={"status": "RUNNING", "processId": 42},
            ):
                broker.launch_actor(
                    {
                        "runId": "run-1",
                        "actor": "alice",
                        "executable": "C:\\runtime\\desktop.exe",
                        "storageRoot": "C:\\runtime\\storage",
                        "logPath": "C:\\runtime\\desktop.log",
                        "webdriverPort": 4645,
                        "gatewayPort": 3230,
                    }
                )

            self.assertTrue(
                (root / "actors" / "run-1" / "alice" / "control" / "launch.json").is_file()
            )
            self.assertFalse((root / "actors" / "alice").exists())

    @unittest.skipUnless(os.name == "nt", "Windows path contract")
    def test_restart_preserves_nested_storage_and_final_stop_removes_it(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            broker = WindowsDesktopBroker(
                Path(directory) / "runtime",
                desktop_user="administrator",
                scheduler=_RecordingScheduler(),
                now=lambda: 1_000.0,
            )
            broker.acquire({"runId": "run-1", "expiresAtEpoch": 2_000})
            actor_root = broker.root / "actors" / "run-1" / "client"
            storage = actor_root / "storage"
            storage.mkdir(parents=True)
            session = storage / "session.bin"
            session.write_bytes(b"preserved-session")
            payload = {
                "runId": "run-1",
                "actor": "client",
                "executable": r"C:\runtime\desktop.exe",
                "storageRoot": str(storage),
                "logPath": str(actor_root / "logs" / "desktop.log"),
                "webdriverPort": 4645,
                "gatewayPort": 3230,
            }
            with (
                patch.object(broker, "_wait_for_state",
                             return_value={"status": "RUNNING", "processId": 42}),
                patch.object(broker, "_stop_process"),
                patch.object(broker, "_process_alive", return_value=False),
                patch.object(broker, "_port_listening", return_value=False),
            ):
                broker.launch_actor(payload)
                result = broker.stop_actor({
                    "runId": "run-1", "actor": "client", "preserveState": True,
                })
                self.assertTrue(result["storageReleased"])
                self.assertEqual(session.read_bytes(), b"preserved-session")
                self.assertFalse((actor_root / "control").exists())
                broker.launch_actor(payload)
                self.assertEqual(session.read_bytes(), b"preserved-session")
                broker.stop_actor({"runId": "run-1", "actor": "client"})
                self.assertFalse(actor_root.exists())

    @unittest.skipUnless(os.name == "nt", "Windows path contract")
    def test_failed_relaunch_retains_storage_for_lease_cleanup(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            broker = WindowsDesktopBroker(
                Path(directory) / "runtime",
                desktop_user="administrator",
                scheduler=_RecordingScheduler(),
                now=lambda: 1_000.0,
            )
            broker.acquire({"runId": "run-1", "expiresAtEpoch": 2_000})
            actor_root = broker.root / "actors" / "run-1" / "client"
            storage = actor_root / "storage"
            storage.mkdir(parents=True)
            session = storage / "session.bin"
            session.write_bytes(b"preserved-session")
            with patch.object(broker, "_wait_for_state", side_effect=BrokerError("launch failed")):
                with self.assertRaisesRegex(BrokerError, "launch failed"):
                    broker.launch_actor({
                        "runId": "run-1",
                        "actor": "client",
                        "executable": r"C:\runtime\desktop.exe",
                        "storageRoot": str(storage),
                        "logPath": str(actor_root / "logs" / "desktop.log"),
                        "webdriverPort": 4645,
                        "gatewayPort": 3230,
                    })
            self.assertEqual(session.read_bytes(), b"preserved-session")
            self.assertFalse((actor_root / "control").exists())
            broker.cleanup({"runId": "run-1"})
            self.assertFalse(broker.root.exists())

    def test_focus_probe_uses_selected_console_free_interpreter_and_preserves_result(self) -> None:
        scheduler = _RecordingScheduler()
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            interpreter = root / "python.exe"
            windowless = root / "pythonw.exe"
            interpreter.touch()
            windowless.touch()
            broker = WindowsDesktopBroker(
                root / "broker", desktop_user="administrator", scheduler=scheduler,
            )
            broker._require_lease = Mock(return_value={"runId": "run-1"})
            observed = {"frontmost": True, "actualFrontmostPid": 42}
            with patch(
                "tooling.acceptance.provisioners.windows_desktop_broker.sys.executable",
                str(interpreter),
            ), patch.object(broker, "_wait_for_state", return_value={
                "status": "OK", "result": observed,
            }):
                result = broker.execute_adapter({
                    "adapterOperation": "focused_control", "requestId": "focus-probe",
                    "payload": {"processId": 42}, "sourceRoot": "C:/source",
                })
            self.assertEqual(result, observed)
            task, _ = scheduler.registered[0]
            self.assertEqual(task.executable, str(windowless))
            self.assertEqual(scheduler.unregistered, scheduler.started)
            self.assertFalse((broker.root / "adapter" / "focus-probe").exists())

    def test_missing_console_free_interpreter_refuses_before_task_or_request_allocation(self) -> None:
        scheduler = _RecordingScheduler()
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            interpreter = root / "python.exe"
            interpreter.touch()
            broker = WindowsDesktopBroker(
                root / "broker", desktop_user="administrator", scheduler=scheduler,
            )
            broker._require_lease = Mock(return_value={"runId": "run-1"})
            with patch(
                "tooling.acceptance.provisioners.windows_desktop_broker.sys.executable",
                str(interpreter),
            ), self.assertRaisesRegex(BrokerError, "requires pythonw.exe"):
                broker.execute_adapter({
                    "adapterOperation": "focused_control", "requestId": "focus-probe",
                    "payload": {"processId": 42}, "sourceRoot": "C:/source",
                })
            self.assertEqual(scheduler.registered, [])
            self.assertFalse((broker.root / "adapter").exists())

    def test_adapter_worker_binds_synced_source_before_import(self) -> None:
        worker = WindowsDesktopBroker._adapter_worker_script()
        error_boundary = worker.index("try:")
        source_binding = worker.index('sys.path.insert(0, request["sourceRoot"])')
        adapter_import = worker.index(
            "from tooling.acceptance.drivers.native.windows import"
        )
        self.assertLess(error_boundary, source_binding)
        self.assertLess(source_binding, adapter_import)

    def test_file_entry_imports_actor_file_owner_outside_source_directory(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            working_directory = Path(directory)
            broker_root = str(working_directory / "broker") if os.name == "nt" else "C:/broker"
            lease_root = working_directory / Path(_windows_path(broker_root, "broker root"))
            lease_root.mkdir(parents=True)
            (lease_root / "lease.json").write_text(json.dumps({
                "runId": "run-1", "actors": {},
                "expiresAtEpoch": int(datetime.now(timezone.utc).timestamp()) + 60,
            }), encoding="utf-8")
            request = base64.b64encode(json.dumps({
                "root": broker_root, "desktopUser": "administrator", "runId": "run-1",
                "operation": "adapter", "adapterOperation": "open_file_to_process",
                "payload": {"processId": 42, "path": "C:/foreign.txt"},
            }).encode()).decode()
            environment = dict(os.environ)
            environment.pop("PYTHONPATH", None)
            completed = subprocess.run(
                [sys.executable, str(Path(__file__).resolve().parents[1]
                                    / "provisioners/windows_desktop_broker.py"),
                 "--request", request],
                cwd=working_directory, env=environment, capture_output=True,
                encoding="utf-8", check=False, timeout=10,
            )
            self.assertEqual(completed.returncode, 1, completed.stderr)
            self.assertEqual(json.loads(completed.stdout), {
                "status": "ERROR",
                "error": "native file open requires a live registered actor",
            })
            self.assertFalse((lease_root / "adapter").exists())

    def test_document_open_rejects_foreign_actor_or_file_before_allocating_a_task(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            storage = root / "actor" / "storage"
            storage.mkdir(parents=True)
            foreign = root / "foreign.txt"
            foreign.write_text("private")
            broker = WindowsDesktopBroker(
                root / "broker", desktop_user="administrator",
                scheduler=_RecordingScheduler(), now=lambda: 1_000.0,
            )
            broker._require_lease = Mock(return_value={
                "runId": "run-1", "actors": {
                    "bob": {"processId": 42, "storageRoot": str(storage)},
                },
            })
            request = {
                "runId": "run-1", "adapterOperation": "open_file_to_process",
                "payload": {"processId": 42, "path": str(foreign)},
            }
            with patch.object(broker, "_process_alive", return_value=True), patch(
                "tooling.acceptance.provisioners.windows_desktop_broker._windows_path",
                side_effect=lambda value, name: value,
            ):
                with self.assertRaises(ValueError):
                    broker.execute_adapter(request)
                request["payload"]["processId"] = 43
                with self.assertRaises(BrokerError):
                    broker.execute_adapter(request)
            self.assertEqual(broker.scheduler.registered, [])
            self.assertFalse((broker.root / "adapter").exists())

    def test_adapter_worker_exposes_display_geometry_lifecycle(self) -> None:
        worker = WindowsDesktopBroker._adapter_worker_script()
        geometry = worker[
            worker.index('elif operation == "display_geometry":'):
            worker.index('elif operation == "post_mouse":')
        ]

        self.assertIn("adapter.display_geometry()", geometry)
        self.assertIn("adapter.set_display_geometry(", geometry)
        self.assertIn('int(payload["width"])', geometry)
        self.assertIn('int(payload["height"])', geometry)

    def test_screenshot_probe_compresses_bitmap_control_payload(self) -> None:
        worker = WindowsDesktopBroker._adapter_worker_script()
        probe = worker[
            worker.index('elif operation == "probe_screenshot":'):
            worker.index('elif operation == "capture_screenshot":')
        ]

        self.assertIn('"captured": True', probe)
        self.assertIn('"byteLength": len(content)', probe)
        self.assertIn(
            "base64.b64encode(\n                zlib.compress(content)",
            probe,
        )
        self.assertIn('"contentEncoding": "zlib"', probe)
        self.assertIn(
            '"sha256": hashlib.sha256(content).hexdigest()',
            probe,
        )
        self.assertNotIn("base64.b64encode(content)", probe)

    def test_activation_observes_focus_in_the_same_worker(self) -> None:
        worker = WindowsDesktopBroker._adapter_worker_script()
        activation = worker.index("adapter.activate_process(process_id)")
        observation = worker.index(
            "adapter.focused_control(process_id).to_dict()"
        )

        self.assertLess(activation, observation)

    def test_targeted_mouse_activation_and_delivery_share_one_worker(self) -> None:
        worker = WindowsDesktopBroker._adapter_worker_script()
        targeted = worker[
            worker.index('elif operation == "post_mouse_to_process":'):
            worker.index('elif operation == "post_key":')
        ]
        activation = targeted.index("adapter.activate_process(process_id)")
        delivery = targeted.index("adapter.post_mouse(")
        observation = targeted.index(
            "adapter.focused_control(process_id).to_dict()"
        )

        self.assertLess(activation, delivery)
        self.assertLess(delivery, observation)

    def test_targeted_key_activation_and_delivery_share_one_worker(self) -> None:
        worker = WindowsDesktopBroker._adapter_worker_script()
        targeted = worker[
            worker.index('elif operation == "post_key_to_process":'):
            worker.index('elif operation == "post_key_sequence_to_process":')
        ]
        activation = targeted.index("adapter.activate_process(process_id)")
        delivery = targeted.index("adapter.post_key(")
        observation = targeted.index(
            "adapter.focused_control(process_id).to_dict()"
        )

        self.assertLess(activation, delivery)
        self.assertLess(delivery, observation)

    def test_targeted_key_sequence_uses_one_worker_and_bounded_intervals(self) -> None:
        worker = WindowsDesktopBroker._adapter_worker_script()
        targeted = worker[
            worker.index('elif operation == "post_key_sequence_to_process":'):
            worker.index('elif operation == "reveal_file_chooser_location":')
        ]
        activation = targeted.index("adapter.activate_process(process_id)")
        sequence = targeted.index("for index, key in enumerate(keys):")
        delivery = targeted.index("adapter.post_key(", sequence)
        interval = targeted.index("time.sleep(interval_seconds)", delivery)
        observation = targeted.index(
            "adapter.focused_control(process_id).to_dict()"
        )

        self.assertIn("if not keys:", targeted)
        self.assertIn(
            "if interval_seconds < 0 or interval_seconds > 1:",
            targeted,
        )
        self.assertLess(activation, sequence)
        self.assertLess(sequence, delivery)
        self.assertLess(delivery, interval)
        self.assertLess(interval, observation)

    def test_targeted_file_chooser_reveal_uses_one_worker(self) -> None:
        worker = WindowsDesktopBroker._adapter_worker_script()
        targeted = worker[
            worker.index(
                'elif operation == "reveal_file_chooser_location_to_process":'
            ):
            worker.index('elif operation == "focused_control":')
        ]
        reveal = targeted.index(
            "adapter.reveal_file_chooser_location_to_process("
        )
        observation = targeted.index(").to_dict()", reveal)

        self.assertLess(reveal, observation)
        self.assertNotIn("adapter.activate_process(process_id)", targeted)
        self.assertNotIn("adapter.focused_control(process_id)", targeted)


if __name__ == "__main__":
    unittest.main()
