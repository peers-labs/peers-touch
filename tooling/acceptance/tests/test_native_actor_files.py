"""Execute the actor file owner and its remote binding against real files."""

import base64
import hashlib
import os
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from tooling.acceptance.core.errors import DriverError
from tooling.acceptance.drivers.native.runtime import (
    LocalLinuxRuntimeBinding, LocalMacOSRuntimeBinding, RemoteNativeDesktopRuntimeBinding,
)
from tooling.acceptance.provisioners.native_actor_files import actor_file_request


class LocalMacOSActorFileTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name).resolve() / "actor"
        self.storage = self.root / "storage"
        self.storage.mkdir(parents=True)
        with patch("sys.platform", "darwin"), patch.dict(os.environ, {
            "PT_ACCEPTANCE_NATIVE_DEV": "1",
            "PT_ACCEPTANCE_DESKTOP_INPUT_MODE": "semantic-nonintrusive",
            "PT_ACCEPTANCE_DESKTOP_INPUT_ISOLATION": "shared-user-session",
        }):
            self.binding = LocalMacOSRuntimeBinding()
        self.binding._sessions_by_client["actor"] = SimpleNamespace(storage_root=str(self.storage))

    def test_creates_and_reads_exact_fixture_bytes_inside_bound_actor(self):
        target = self.root / "document.txt"
        content = b"native fixture\x00\xff"
        self.binding.create_native_fixture_file("actor", target, content)
        self.assertEqual(self.binding.read_native_file("actor", target), content)
        self.assertEqual(target.stat().st_mode & 0o777, 0o600)
        self.assertIsNone(self.binding.read_native_file("actor", self.root / "absent"))

    def test_refuses_existing_file_and_foreign_or_symlink_paths(self):
        target = self.root / "document.txt"
        self.binding.create_native_fixture_file("actor", target, b"original")
        with self.assertRaises(FileExistsError):
            self.binding.create_native_fixture_file("actor", target, b"replacement")
        link = self.root / "link"
        link.symlink_to(target)
        for path in (self.root.parent / "foreign", self.storage / ".." / "file", link):
            with self.subTest(path=path):
                with self.assertRaises(ValueError):
                    self.binding.create_native_fixture_file("actor", path, b"unexpected")
                with self.assertRaises(ValueError):
                    self.binding.read_native_file("actor", path)
        self.assertEqual(target.read_bytes(), b"original")

    def test_refuses_file_operations_without_a_bound_actor(self):
        for action in (
            lambda: self.binding.read_native_file("other", self.root / "absent"),
            lambda: self.binding.create_native_fixture_file("other", self.root / "absent", b"data"),
        ):
            with self.assertRaises(DriverError):
                action()
        self.assertFalse((self.root / "absent").exists())

    def test_resolves_bound_root_alias_before_choosing_a_fixture_path(self):
        alias = self.root.parent / "actor-alias"
        alias.symlink_to(self.root, target_is_directory=True)
        self.binding._sessions_by_client["actor"].storage_root = str(alias / "storage")
        root = self.binding.native_actor_root("actor")
        self.assertEqual(root, self.root)
        self.binding.create_native_fixture_file("actor", root / "document.txt", b"canonical")
        self.assertEqual((self.root / "document.txt").read_bytes(), b"canonical")

    def test_rejects_oversized_fixture_before_creating_a_file(self):
        target = self.root / "document.txt"
        with patch("tooling.acceptance.provisioners.native_actor_files.MAX_FILE_BYTES", 4):
            with self.assertRaises(ValueError):
                self.binding.create_native_fixture_file("actor", target, b"large")
        self.assertFalse(target.exists())


class NativeActorFileTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name).resolve() / "actor"
        self.storage = self.root / "storage"
        self.storage.mkdir(parents=True)
        self.file = self.storage / "original.png"
        self.file.write_bytes(b"\x89PNG\x00original")
        self.file.chmod(0o600)
        self.cell = Mock()
        self.cell.actor_file_request.side_effect = (
            lambda actor, operation, path, argument="":
            actor_file_request(self.root, operation, path, argument)
        )
        self.binding = RemoteNativeDesktopRuntimeBinding(
            "synthetic-cell", "linux", "synthetic-gate", "source", self.cell,
        )

    def test_local_linux_translates_original_security_errors_at_driver_boundary(self):
        with patch("tooling.acceptance.drivers.native.runtime.sys.platform", "linux"), patch.dict(
            os.environ, {"PT_ACCEPTANCE_EXECUTION_POLICY": "development"},
        ), patch("tooling.acceptance.drivers.native.local_x11_session.LocalX11Session") as display:
            display.return_value.display_name = ":owned"
            binding = LocalLinuxRuntimeBinding()
        binding._sessions_by_client["actor"] = SimpleNamespace(storage_root=str(self.storage))
        target = self.root / "linux.md"
        binding.create_native_fixture_file("actor", target, b"# Linux original\r\n")
        self.assertEqual(binding.read_native_file("actor", target), b"# Linux original\r\n")
        with self.assertRaisesRegex(DriverError, "bound actor"):
            binding.read_native_file("actor", self.root.parent / "foreign")
        link = self.root / "link"
        link.symlink_to(target)
        with self.assertRaisesRegex(DriverError, "symlinked path"):
            binding.read_native_file("actor", link)
        with self.assertRaisesRegex(DriverError, "original changed"):
            binding.replace_native_fixture_file("actor", target, b"replacement", expected=b"wrong")
        self.assertEqual(target.read_bytes(), b"# Linux original\r\n")
        with self.assertRaises(FileExistsError):
            binding.create_native_fixture_file("actor", target, b"replacement")
        self.assertIsNone(binding.read_native_file("actor", self.root / "absent"))

    def test_byte_observation_and_exact_search_use_actor_storage(self):
        self.assertEqual(self.binding.read_native_file("actor", self.file), self.file.read_bytes())
        self.assertEqual(
            self.binding.find_native_files("actor", self.storage, "original.png"), (self.file,),
        )
        self.assertIsNone(self.binding.read_native_file("actor", self.storage / "absent"))
        self.assertEqual(self.binding.find_native_files("actor", self.storage, "*.png"), ())

    def test_missing_file_fault_restores_original_bytes_and_mode_after_failure(self):
        original = self.file.read_bytes()
        error = RuntimeError("original Journey failure")
        with self.assertRaises(RuntimeError) as caught:
            with self.binding.temporarily_remove_native_file("actor", self.file):
                self.assertFalse(self.file.exists())
                raise error
        self.assertIs(caught.exception, error)
        self.assertEqual(self.file.read_bytes(), original)
        self.assertEqual(self.file.stat().st_mode & 0o777, 0o600)
        self.assertEqual(list(self.storage.iterdir()), [self.file])

    def test_rejects_foreign_path_traversal_and_symlink(self):
        link = self.storage / "link"
        link.symlink_to(self.file)
        for path in (self.root.parent / "foreign", self.storage / ".." / "file", link):
            with self.subTest(path=path), self.assertRaises(ValueError):
                actor_file_request(self.root, "read", str(path))

    def test_rejects_junction_before_reading_or_creating_a_fixture(self):
        with patch.object(Path, "is_junction", return_value=True, create=True):
            for operation in ("read", "write"):
                with self.subTest(operation=operation), self.assertRaises(ValueError):
                    actor_file_request(self.root, operation, str(self.file))
        self.assertEqual(self.file.read_bytes(), b"\x89PNG\x00original")

    def test_fault_cannot_overwrite_a_file_created_during_absence(self):
        with self.assertRaises(ValueError):
            with self.binding.temporarily_remove_native_file("actor", self.file):
                self.file.write_bytes(b"new content")
        self.assertEqual(self.file.read_bytes(), b"new content")
        retained, = self.storage.glob("*.retained")
        self.assertEqual(retained.read_bytes(), b"\x89PNG\x00original")

    def test_rejects_changed_transport_content(self):
        self.cell.actor_file_request.side_effect = None
        self.cell.actor_file_request.return_value = {
            "found": True, "content": base64.b64encode(b"altered").decode(),
            "sha256": hashlib.sha256(b"original").hexdigest(),
        }
        with self.assertRaises(DriverError):
            self.binding.read_native_file("actor", self.file)

    def test_cell_rejects_inactive_actor_without_transport(self):
        from tooling.acceptance.core.errors import ProvisioningError
        from tooling.acceptance.provisioners.native_desktop_linux import NativeDesktopLinuxProvisioner

        owner = NativeDesktopLinuxProvisioner.__new__(NativeDesktopLinuxProvisioner)
        owner._require_state = Mock(return_value={"containerName": "owned"})
        owner._actors = {"actor": SimpleNamespace(released=True)}
        owner._retained_file_actors = set()
        owner.transport = Mock()
        with self.assertRaises(ProvisioningError):
            owner.actor_file_request("actor", "read", str(self.file))
        owner.transport.run_argv.assert_not_called()

    def test_directory_fixture_preserves_nested_inputs_and_empty_directories(self):
        source = self.root.parent / "input"
        (source / "nested").mkdir(parents=True)
        (source / "empty").mkdir()
        (source / "nested" / "brief.md").write_bytes(b"actual fixture input")
        self.binding._sessions_by_client["actor"] = SimpleNamespace(storage_root=str(self.storage))
        staged = self.binding.stage_native_directory("actor", source)
        self.assertNotEqual(staged, source)
        self.assertEqual(self.binding.read_native_file("actor", staged / "nested/brief.md"), b"actual fixture input")
        self.assertTrue((staged / "empty").is_dir())
        self.binding.create_native_fixture_file("actor", staged / "result.md", b"actual tool output")
        self.assertFalse((source / "result.md").exists())
        self.assertEqual(self.binding.read_native_file("actor", staged / "result.md"), b"actual tool output")

    def test_fixture_creation_and_replacement_cannot_overwrite_unexpected_bytes(self):
        original = self.file.read_bytes()
        with self.assertRaises(FileExistsError):
            self.binding.create_native_fixture_file("actor", self.file, b"unexpected")
        with self.assertRaises(ValueError):
            self.binding.replace_native_fixture_file("actor", self.file, b"unexpected", expected=b"wrong original")
        self.assertEqual(self.file.read_bytes(), original)
        self.binding.replace_native_fixture_file("actor", self.file, b"owner edit", expected=original)
        self.assertEqual(self.file.read_bytes(), b"owner edit")
        self.assertEqual(self.file.stat().st_mode & 0o777, 0o600)
        self.assertEqual(list(self.storage.iterdir()), [self.file])

    def test_directory_staging_rejects_symlink_before_transport(self):
        source = self.root.parent / "input"
        source.mkdir()
        (source / "foreign").symlink_to(self.file)
        with self.assertRaises(DriverError):
            self.binding.stage_native_directory("actor", source)
        self.cell.actor_file_request.assert_not_called()

    def test_cell_access_after_stop_requires_verified_retention(self):
        from tooling.acceptance.provisioners.native_desktop_linux import NativeDesktopLinuxProvisioner

        owner = NativeDesktopLinuxProvisioner.__new__(NativeDesktopLinuxProvisioner)
        owner._actors = {"actor": SimpleNamespace(
            released=False, gateway_tunnel=None, webdriver_tunnel=None, log_path=self.file,
        )}
        owner._retained_file_actors = set()
        owner._actor_port_slots = {"actor": (1, 2)}
        owner._read_state = Mock(return_value={"remoteControl": "/owned", "runId": "run", "containerName": "owned"})
        owner._require_state = owner._read_state
        owner._stop_remote_actor = Mock(return_value={"statePreserved": True})
        owner.transport = Mock()
        owner.transport.run_argv.return_value.stdout = '{"found":false}'
        owner.release_actor("actor", preserve_state=True)
        self.assertNotIn("actor", owner._actors)
        self.assertEqual(owner.actor_file_request("actor", "read", str(self.file)), {"found": False})
        owner._retained_file_actors.clear()
        owner.transport.run_argv.reset_mock()
        from tooling.acceptance.core.errors import ProvisioningError
        with self.assertRaises(ProvisioningError):
            owner.actor_file_request("actor", "read", str(self.file))
        owner.transport.run_argv.assert_not_called()

    def test_unverified_retention_never_grants_file_access(self):
        from tooling.acceptance.provisioners.native_desktop_linux import NativeDesktopLinuxProvisioner
        from tooling.acceptance.core.errors import ProvisioningError

        owner = NativeDesktopLinuxProvisioner.__new__(NativeDesktopLinuxProvisioner)
        owner._actors = {"actor": SimpleNamespace(
            released=False, gateway_tunnel=None, webdriver_tunnel=None, log_path=self.file,
        )}
        owner._retained_file_actors = set()
        owner._read_state = Mock(return_value={"remoteControl": "/owned", "runId": "run", "containerName": "owned"})
        owner._stop_remote_actor = Mock(return_value={"statePreserved": False})
        with self.assertRaises(ProvisioningError):
            owner.release_actor("actor", preserve_state=True)
        self.assertEqual(owner._retained_file_actors, set())
        owner._read_state.return_value = {}
        owner._stop_remote_actor.reset_mock()
        with self.assertRaises(ProvisioningError):
            owner.release_actor("actor", preserve_state=True)
        owner._stop_remote_actor.assert_not_called()
        self.assertEqual(owner._retained_file_actors, set())


class NativeSaveDialogTests(unittest.TestCase):
    def test_zenity_child_dialog_is_found_behind_actor_and_foreign_dialog_is_rejected(self):
        from tooling.acceptance.drivers.native.linux_x11 import LinuxX11NativeDesktopAdapter

        adapter = LinuxX11NativeDesktopAdapter(":99")
        actor, dialog, foreign = Mock(), Mock(), Mock()
        actor.get_wm_class.return_value = ("peers", "Peers")
        dialog.get_wm_class.return_value = ("zenity", "Zenity")
        foreign.get_wm_class.return_value = ("zenity", "Zenity")
        adapter._window_pid = lambda display, window: {
            actor: 31, dialog: 32, foreign: 50,
        }[window]
        adapter._is_dialog = lambda display, window: False
        adapter._is_descendant_process = lambda child, parent: child == 32 and parent == 31
        adapter._client_windows = lambda display: (dialog, foreign, actor)
        self.assertIs(adapter._save_dialog_window(Mock(), 31), dialog)
        adapter._client_windows = lambda display: (foreign, actor)
        self.assertIsNone(adapter._save_dialog_window(Mock(), 31))

    def test_portal_class_tuple_is_detected_and_ambiguity_is_rejected(self):
        from tooling.acceptance.drivers.native.linux_x11 import LinuxX11NativeDesktopAdapter

        adapter = LinuxX11NativeDesktopAdapter(":99")
        actor = Mock()
        portal = Mock()
        actor.get_wm_class.return_value = ("peers", "Peers")
        portal.get_wm_class.return_value = ("xdg-desktop-portal-gtk", "xdg-desktop-portal-gtk")
        adapter._window_pid = lambda display, window: 31 if window is actor else 32
        adapter._is_dialog = lambda display, window: window is portal
        adapter._client_windows = lambda display: (actor, portal)
        self.assertIs(adapter._save_dialog_window(Mock(), 31), portal)
        adapter._client_windows = lambda display: (actor, portal, portal)
        with self.assertRaises(DriverError):
            adapter._save_dialog_window(Mock(), 31)

    def test_portal_selection_targets_observed_dialog_and_uses_remote_display(self):
        from unittest.mock import patch
        from tooling.acceptance.drivers.native.linux_x11 import LinuxX11NativeDesktopAdapter

        adapter = LinuxX11NativeDesktopAdapter(":99")
        adapter._open_display = Mock()
        adapter._save_dialog_window = Mock(return_value=SimpleNamespace(id=72))
        with patch("tooling.acceptance.drivers.native.linux_x11.subprocess.run") as run:
            adapter.select_save_file_path_to_process(31, "/remote/actor/actual.png")
        self.assertEqual(run.call_args_list[0].args[0], (
            "xdotool", "windowactivate", "--sync", "72",
        ))
        self.assertEqual(run.call_args_list[-1].args[0], (
            "xdotool", "key", "--clearmodifiers", "Return",
        ))
        self.assertTrue(all(call.kwargs["env"]["DISPLAY"] == ":99" for call in run.call_args_list))


class NativeDocumentWindowTests(unittest.TestCase):
    def test_remote_operations_keep_window_owner_and_actual_clipboard_bytes(self):
        from tooling.acceptance.drivers.native.runtime import RemoteNativeDesktopAdapter

        cell = Mock()
        cell.execute_adapter.side_effect = [
            {"windowIds": ["72"]},
            {"content": base64.b64encode(b"actual editor bytes").decode()},
            {}, {},
        ]
        adapter = RemoteNativeDesktopAdapter(cell, "linux")
        self.assertEqual(adapter.window_ids(process_id=31), ("72",))
        self.assertEqual(adapter.copy_window_text("72"), b"actual editor bytes")
        adapter.close_window("72")
        adapter.open_file_to_process(31, "/remote/actor/summary.md")
        self.assertEqual([call.args for call in cell.execute_adapter.call_args_list], [
            ("window_ids", {"processId": 31, "title": ""}),
            ("copy_window_text", {"windowId": "72"}),
            ("close_window", {"windowId": "72"}),
            ("open_file_to_process", {"processId": 31, "path": "/remote/actor/summary.md"}),
        ])

    def test_linux_filters_process_windows_and_rejects_absent_window_before_input(self):
        from tooling.acceptance.drivers.native.linux_x11 import LinuxX11NativeDesktopAdapter

        adapter = LinuxX11NativeDesktopAdapter(":99")
        actor, foreign = SimpleNamespace(id=72), SimpleNamespace(id=73)
        adapter._open_display = Mock()
        adapter._client_windows = lambda display: (actor, foreign)
        adapter._window_pid = lambda display, window: 31 if window is actor else 32
        adapter._window_title = lambda display, window: "summary.md - Editor"
        adapter._run = Mock()
        self.assertEqual(adapter.window_ids(process_id=31), ("72",))
        self.assertEqual(adapter.window_ids(title="summary.md"), ("72", "73"))
        with self.assertRaises(DriverError):
            adapter.close_window("74")
        adapter._run.assert_not_called()
        adapter.close_window("72")
        self.assertEqual(adapter._run.call_args.args[0], ("wmctrl", "-ic", "72"))

    def test_remote_minimize_operation_uses_adapter_dispatch(self):
        from tooling.acceptance.drivers.native.runtime import RemoteNativeDesktopAdapter

        cell = Mock()
        adapter = RemoteNativeDesktopAdapter(cell, "linux")

        adapter.minimize_window("72")

        cell.execute_adapter.assert_called_once_with(
            "minimize_window", {"windowId": "72"},
        )

    def test_linux_minimize_uses_xdotool(self):
        from tooling.acceptance.drivers.native.linux_x11 import LinuxX11NativeDesktopAdapter

        adapter = LinuxX11NativeDesktopAdapter(":99")
        adapter._checked_window_id = Mock(return_value="72")
        adapter._run = Mock()

        adapter.minimize_window("0x48")

        self.assertEqual(
            adapter._run.call_args.args[0],
            ("xdotool", "windowminimize", "72"),
        )

    def test_linux_active_window_treats_zero_sentinel_as_absent(self):
        from tooling.acceptance.drivers.native.linux_x11 import LinuxX11NativeDesktopAdapter

        adapter = LinuxX11NativeDesktopAdapter(":99")
        display = Mock()
        property_value = SimpleNamespace(value=[0])
        adapter._property = Mock(return_value=property_value)

        self.assertIsNone(adapter._active_window(display))

    def test_linux_document_copy_clears_previous_clipboard(self):
        from tooling.acceptance.drivers.native.linux_x11 import LinuxX11NativeDesktopAdapter

        adapter = LinuxX11NativeDesktopAdapter(":99")
        adapter._checked_window_id = Mock(return_value="72")
        adapter._run = Mock()
        adapter.write_clipboard = Mock()
        adapter.read_clipboard = Mock(side_effect=[b"", b"actual current document"])
        self.assertEqual(adapter.copy_window_text("72"), b"actual current document")
        adapter.write_clipboard.assert_called_once_with(b"")
