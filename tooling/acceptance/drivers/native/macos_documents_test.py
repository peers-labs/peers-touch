from __future__ import annotations

import subprocess
import io
import sys
import tempfile
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from tooling.acceptance.core.errors import DriverError, NativeInputBlocked
from tooling.acceptance.drivers.native.base import (
    LocalNativeInputIdentity, NativeInputIsolation, NativeInputMode,
)
from tooling.acceptance.drivers.native.macos import MacOSNativeDesktopAdapter
from tooling.acceptance.drivers.native import macos_documents as documents


_DOCUMENT_OWNER = r"""
import sys
from pathlib import Path
import AppKit
root, windows_count, fields_count = Path(sys.argv[1]), int(sys.argv[2]), int(sys.argv[3])
app = AppKit.NSApplication.sharedApplication()
app.setActivationPolicy_(AppKit.NSApplicationActivationPolicyAccessory)
windows = []
for index in range(windows_count):
    window = AppKit.NSWindow.alloc().initWithContentRect_styleMask_backing_defer_(
        ((160 + index * 10, 160), (300, 180)),
        AppKit.NSWindowStyleMaskTitled | AppKit.NSWindowStyleMaskClosable,
        AppKit.NSBackingStoreBuffered, False,
    )
    window.setTitle_("Native document regression " + root.name)
    for field in range(fields_count):
        text = AppKit.NSTextView.alloc().initWithFrame_(((10, 10 + field * 70), (280, 60)))
        text.setString_("原生\n\n " if field == 0 else "second text area")
        window.contentView().addSubview_(text)
    window.orderBack_(None)
    windows.append(window)
(root / "ready").touch()
app.run()
"""


class MacOSDocumentContractTests(unittest.TestCase):
    def test_geometry_probe_selects_exact_window_without_hiding_ambiguity(self):
        frame = SimpleNamespace(origin=SimpleNamespace(x=0, y=0),
                                size=SimpleNamespace(width=1600, height=900))
        screen = SimpleNamespace(frame=lambda: frame, visibleFrame=lambda: frame,
                                 deviceDescription=lambda: {"NSScreenNumber": 1})
        rows = [
            {"pid": 123, "id": 31, "alpha": 1, "bounds": {"X": 10, "Y": 20, "Width": 600, "Height": 400}},
            {"pid": 123, "id": 32, "alpha": 1, "bounds": {"X": 30, "Y": 40, "Width": 500, "Height": 300}},
            {"pid": 456, "id": 31, "alpha": 1, "bounds": {"X": 80, "Y": 90, "Width": 500, "Height": 300}},
        ]
        quartz = SimpleNamespace(
            kCGWindowOwnerPID="pid", kCGWindowNumber="id", kCGWindowAlpha="alpha",
            kCGWindowBounds="bounds", kCGWindowListOptionOnScreenOnly=1,
            kCGWindowListExcludeDesktopElements=2, kCGNullWindowID=0,
            CGWindowListCopyWindowInfo=lambda *_: rows, CGMainDisplayID=lambda: 1,
            CGDisplayBounds=lambda _: frame,
        )
        appkit = SimpleNamespace(NSScreen=SimpleNamespace(screens=lambda: [screen]))

        def original_probe(argv, **_):
            output = io.StringIO()
            with mock.patch.dict(sys.modules, Quartz=quartz, AppKit=appkit), \
                 mock.patch.object(sys, "argv", ["probe", *argv[3:]]), \
                 mock.patch.object(sys, "stdout", output):
                try:
                    exec(argv[2], {})
                except SystemExit as error:
                    return SimpleNamespace(returncode=1, stdout="", stderr=str(error))
            return SimpleNamespace(returncode=0, stdout=output.getvalue(), stderr="")

        with mock.patch.object(documents.subprocess, "run", side_effect=original_probe):
            selected = documents.process_document_window(123, window_id="31")
            self.assertEqual((selected["processId"], selected["windowId"], selected["x"]), (123, 31, 10))
            self.assertIsNone(documents.process_document_window(123, window_id="99"))
            with self.assertRaisesRegex(documents.GateError, "ambiguous"):
                documents.process_document_window(123)
            rows.append(rows[0].copy())
            with self.assertRaisesRegex(documents.GateError, "ambiguous"):
                documents.process_document_window(123, window_id="31")

    def test_geometry_probe_rejects_invalid_window_identity_before_dispatch(self):
        with mock.patch.object(documents.subprocess, "run") as probe:
            for window_id in ("", "0", "-1", "３１", "other", 31):
                with self.assertRaises(documents.GateError):
                    documents.process_document_window(123, window_id=window_id)
            probe.assert_not_called()

    def setUp(self):
        self.adapter = MacOSNativeDesktopAdapter(
            NativeInputMode.EXCLUSIVE_NATIVE_INPUT,
            input_identity=LocalNativeInputIdentity(
                NativeInputMode.EXCLUSIVE_NATIVE_INPUT,
                NativeInputIsolation.ISOLATED_GUI_SESSION, "acceptance", "", "null",
            ),
        )
        self.rows = ({"id": "31", "pid": 123, "title": "owned.txt"},
                     {"id": "32", "pid": 456, "title": "foreign.txt"})

    def test_window_filters_preserve_exact_process_and_title(self):
        with mock.patch("tooling.acceptance.drivers.native.macos.native_document_windows",
                        return_value=self.rows) as windows:
            self.assertEqual(self.adapter.window_ids(process_id=123), ("31",))
            self.assertEqual(self.adapter.window_ids(title="foreign.txt"), ("32",))
            self.assertEqual(self.adapter.window_ids(process_id=123, title="foreign.txt"), ())
            with self.assertRaises(DriverError):
                self.adapter.window_ids()
            self.assertTrue(all(row.kwargs == {"include_auxiliary": True}
                                for row in windows.call_args_list))

    def test_visible_auxiliary_identity_does_not_expand_document_actions(self):
        rows = [
            {"id": 31, "pid": 123, "title": "document", "layer": 0, "alpha": 1},
            {"id": 32, "pid": 123, "title": "Computer Use Mirror", "layer": 3, "alpha": 1},
            {"id": 33, "pid": 456, "title": "Computer Use Mirror", "layer": 3, "alpha": 1},
            {"id": 34, "pid": 123, "title": "invisible", "layer": 3, "alpha": 0},
        ]
        quartz = SimpleNamespace(
            kCGWindowNumber="id", kCGWindowOwnerPID="pid", kCGWindowName="title",
            kCGWindowLayer="layer", kCGWindowAlpha="alpha",
            kCGWindowListOptionOnScreenOnly=1, kCGWindowListExcludeDesktopElements=2,
            kCGNullWindowID=0, CGWindowListCopyWindowInfo=lambda *_: rows,
        )

        def original_probe(argv, **_):
            output = io.StringIO()
            with mock.patch.dict(sys.modules, Quartz=quartz), \
                 mock.patch.object(sys, "argv", ["probe", *argv[3:]]), \
                 mock.patch.object(sys, "stdout", output):
                exec(argv[2], {})
            return SimpleNamespace(returncode=0, stdout=output.getvalue(), stderr="")

        with mock.patch.object(documents.subprocess, "run", side_effect=original_probe):
            self.assertEqual([row["id"] for row in documents.native_document_windows()], ["31"])
            self.assertEqual(self.adapter.window_ids(process_id=123, title="Computer Use Mirror"), ("32",))
            with self.assertRaisesRegex(DriverError, "absent"):
                documents.native_window_document("", "32", "read")

    def test_lifetime_readback_includes_hidden_window_objects(self):
        with mock.patch.object(documents, "run_native_document_probe", return_value=True) as probe:
            self.assertTrue(documents.native_window_exists(123, "31"))
            self.assertIn("kCGWindowListOptionAll", probe.call_args.args[0])
        with mock.patch.object(documents, "run_native_document_probe", return_value=False):
            self.assertFalse(documents.native_window_exists(123, "31"))
        with mock.patch.object(documents, "run_native_document_probe", return_value=None):
            with self.assertRaises(DriverError):
                documents.native_window_exists(123, "31")
    def test_read_preserves_unicode_and_whitespace_without_input(self):
        adapter = MacOSNativeDesktopAdapter()
        with mock.patch("tooling.acceptance.drivers.native.macos.native_window_document",
                        return_value={"text": "原生\n\n "}) as probe:
            self.assertEqual(adapter.copy_window_text("31"), "原生\n\n ".encode())
            self.assertEqual(probe.call_args.args[1:], ("31", "read"))

    def test_shared_session_refuses_mutation_before_native_calls(self):
        adapter = MacOSNativeDesktopAdapter()
        with mock.patch.object(documents.subprocess, "run") as run:
            for operation in (lambda: adapter.close_window("31"),
                              lambda: adapter.open_file_to_process(123, "/tmp/owned.txt")):
                with self.assertRaises(NativeInputBlocked):
                    operation()
            run.assert_not_called()

    def test_open_checks_real_file_and_visible_actor_before_launch(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            owned = root / "owned.txt"
            owned.write_text("seed")
            link = root / "link.txt"
            link.symlink_to(owned)
            with mock.patch.object(self.adapter, "window_ids", return_value=("31",)), \
                 mock.patch.object(documents.subprocess, "run") as run:
                for path in (str(link), str(root / ".." / "owned.txt"), "relative.txt"):
                    with self.assertRaises(DriverError):
                        self.adapter.open_file_to_process(123, path)
                run.assert_not_called()
                self.adapter.open_file_to_process(123, str(owned))
                self.assertEqual(run.call_args.args[0], ("/usr/bin/open", "--", str(owned)))
            with mock.patch.object(self.adapter, "window_ids", return_value=()):
                with self.assertRaises(DriverError):
                    self.adapter.open_file_to_process(123, str(owned))

    def test_window_read_refuses_foreign_missing_and_malformed_handles(self):
        with mock.patch.object(documents, "native_document_windows", return_value=self.rows), \
             mock.patch.object(documents, "run_native_document_probe") as probe:
            for handle in ("0", "-1", "missing", "999"):
                with self.assertRaises(DriverError):
                    documents.native_window_document("", handle, "read")
            probe.assert_not_called()
            probe.return_value = {"text": ""}
            self.assertEqual(documents.native_window_document("", "31", "read"), {"text": ""})
            self.assertEqual(probe.call_args.args[1:], ("123", "31", "read"))
            probe.return_value = {"closed": True}
            self.assertEqual(documents.native_window_document("", "31", "close"), {"closed": True})

    def test_invalid_native_shapes_and_timeouts_cannot_become_empty_success(self):
        for result in (None, {}, [{"id": "31", "pid": True, "title": "owned"}],
                       [self.rows[0], self.rows[0]]):
            with self.subTest(result=result), \
                 mock.patch.object(documents, "run_native_document_probe", return_value=result):
                with self.assertRaises(DriverError):
                    documents.native_document_windows()
        for failure in (subprocess.TimeoutExpired("probe", 3),
                        subprocess.CalledProcessError(1, "probe")):
            with mock.patch.object(documents.subprocess, "run", side_effect=failure):
                with self.assertRaises(DriverError):
                    documents.run_native_document_probe("probe")


@unittest.skipUnless(sys.platform == "darwin", "requires actual macOS AX")
class MacOSRealDocumentReadTests(unittest.TestCase):
    def observe(self, *, windows=1, fields=1):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name)
        output = (root / "native-owner.log").open("w+")
        self.addCleanup(output.close)
        process = subprocess.Popen(
            (sys.executable, "-c", _DOCUMENT_OWNER, str(root), str(windows), str(fields)),
            stdout=output, stderr=subprocess.STDOUT,
        )
        def stop():
            if process.poll() is None:
                process.terminate()
            process.wait(timeout=5)
        self.addCleanup(stop)
        deadline = time.monotonic() + 8
        while not (root / "ready").is_file():
            if process.poll() is not None:
                output.seek(0)
                self.fail("native fixture did not initialize:\n" + output.read())
            self.assertLess(time.monotonic(), deadline, "native fixture startup exceeded its budget")
            time.sleep(0.02)
        adapter = MacOSNativeDesktopAdapter()
        ids = adapter.window_ids(process_id=process.pid)
        self.assertEqual(len(ids), windows)
        return adapter, ids

    def test_reads_actual_unicode_and_whitespace_from_background_window(self):
        adapter, ids = self.observe()
        self.assertEqual(adapter.copy_window_text(ids[0]), "原生\n\n ".encode())

    def test_multiple_actual_text_areas_are_not_mistaken_for_one_document(self):
        adapter, ids = self.observe(fields=2)
        with self.assertRaises(DriverError):
            adapter.copy_window_text(ids[0])

    def test_duplicate_actual_window_titles_are_not_mistaken_for_unique_identity(self):
        adapter, ids = self.observe(windows=2)
        with self.assertRaises(DriverError):
            adapter.copy_window_text(ids[0])


if __name__ == "__main__":
    unittest.main()
