"""Real OS protocol self-tests, independent of any product Gate or proof."""
from __future__ import annotations

import hashlib
import json
import os
import select
import signal
import shutil
import subprocess
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock
from contextlib import contextmanager

from tooling.acceptance.core.errors import DriverError
from tooling.acceptance.drivers.native.base import NativeKey, NativeModifier
from tooling.acceptance.drivers.native.linux_x11 import LinuxX11NativeDesktopAdapter
from tooling.acceptance.drivers.native.linux_xdnd import drop_files
from tooling.acceptance.tests.test_native_file_input import png_bytes


_GTK_RECEIVER = """
import hashlib, json, pathlib, sys, urllib.parse
import gi
gi.require_version("Gtk", "3.0")
gi.require_version("GdkX11", "3.0")
from gi.repository import Gtk, Gdk, GdkX11, GLib

mode, destination = sys.argv[1:]
window = Gtk.Window()
window.set_default_size(240, 160)
window.move(20, 20)
entry = Gtk.DrawingArea() if mode == "prefetch" else Gtk.Entry()
window.add(entry)

def persist(value):
    pathlib.Path(destination).write_text(json.dumps(value))

def pasted(widget, event):
    if event.keyval in (Gdk.KEY_v, Gdk.KEY_V) and event.state & Gdk.ModifierType.CONTROL_MASK:
        clipboard = Gtk.Clipboard.get(Gdk.SELECTION_CLIPBOARD)
        selection = clipboard.wait_for_contents(Gdk.Atom.intern("image/png", False))
        content = selection.get_data() if selection is not None else b""
        persist({"sha256": hashlib.sha256(content).hexdigest(), "byteSize": len(content)})
        Gtk.main_quit()
        return True
    return False

def keyboard(widget, event):
    if event.keyval == Gdk.KEY_space:
        persist({"key": Gdk.keyval_name(event.keyval),
                 "hardwareKeycode": event.hardware_keycode,
                 "synthetic": bool(event.send_event)})
        Gtk.main_quit()
        return True
    return False

text_events = []

def typed(widget, event):
    text_events.append({"hardwareKeycode": event.hardware_keycode,
                        "synthetic": bool(event.send_event)})
    if event.keyval == Gdk.KEY_Return:
        persist({"text": widget.get_text(), "events": text_events})
        Gtk.main_quit()
        return True
    return False

prefetched_uris = []
drop_requested = False

def motion(widget, context, x, y, timestamp):
    widget.drag_get_data(context, Gdk.Atom.intern("text/uri-list", False), timestamp)
    return True

def request_drop(widget, context, x, y, timestamp):
    global drop_requested
    drop_requested = True
    widget.drag_get_data(context, Gdk.Atom.intern("text/uri-list", False), timestamp)
    return True

def dropped(widget, context, x, y, selection, info, timestamp):
    uris = selection.get_uris() or []
    if mode == "prefetch" and not drop_requested:
        prefetched_uris.extend(uris)
        Gdk.drag_status(context, Gdk.DragAction.COPY if uris else 0, timestamp)
        return
    files = []
    for uri in uris:
        path = pathlib.Path(urllib.parse.unquote(urllib.parse.urlsplit(uri).path))
        value = path.read_bytes()
        files.append({"name": path.name, "sha256": hashlib.sha256(value).hexdigest(),
                      "byteSize": len(value), "uri": uri})
    persist({"files": files, **({"prefetchedUris": prefetched_uris} if mode == "prefetch" else {})})
    Gtk.drag_finish(context, bool(files), False, timestamp)
    GLib.timeout_add(50, lambda: Gtk.main_quit() or False)

if mode == "clipboard":
    entry.connect("key-press-event", pasted)
elif mode == "keyboard":
    entry.connect("key-press-event", keyboard)
elif mode in ("text", "blocked-text"):
    entry.set_text("original field")
    entry.connect("key-press-event", typed)
elif mode == "settings":
    settings = Gtk.Settings.get_default()
    def settings_changed(*args):
        persist({"animations": settings.get_property("gtk-enable-animations")})
    settings.connect("notify::gtk-enable-animations", settings_changed)
    settings_changed()
else:
    mime = "image/png" if mode == "refuse" else "text/uri-list"
    defaults = Gtk.DestDefaults(0) if mode == "prefetch" else Gtk.DestDefaults.ALL
    entry.drag_dest_set(defaults,
                       [Gtk.TargetEntry.new(mime, 0, 0)], Gdk.DragAction.COPY)
    if mode == "prefetch":
        entry.connect("drag-motion", motion)
        entry.connect("drag-drop", request_drop)
    entry.connect("drag-data-received", dropped)
window.show_all()
entry.grab_focus()
while Gtk.events_pending():
    Gtk.main_iteration()
print(json.dumps({"window": window.get_window().get_xid()}), flush=True)
if mode == "blocked-text":
    def refused_snapshot():
        persist({"text": entry.get_text(), "events": text_events})
        Gtk.main_quit()
        return False
    GLib.timeout_add_seconds(2, refused_snapshot)
GLib.timeout_add_seconds(8, lambda: Gtk.main_quit() or False)
Gtk.main()
""".strip()

def _stop(process: subprocess.Popen) -> None:
    if process.poll() is None:
        process.terminate()
    try:
        process.wait(timeout=2)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait(timeout=2)


@unittest.skipUnless(
    os.environ.get("PT_NATIVE_X11_SELF_TEST") == "1",
    "opt in to isolated X11/GTK framework self-tests",
)
class NativeFileInputX11Test(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        if not all(shutil.which(name) for name in ("Xvfb", "xclip")):
            raise RuntimeError("X11 self-tests require Xvfb and xclip")
        cls.temporary = tempfile.TemporaryDirectory(prefix="native-file-input-")
        cls.root = Path(cls.temporary.name)
        read_fd, write_fd = os.pipe()
        cls.server_log = (cls.root / "xserver.log").open("wb")
        cls.server = subprocess.Popen(
            ("Xvfb", "-displayfd", str(write_fd), "-screen", "0", "640x480x24",
             "-nolisten", "tcp", "-noreset"),
            pass_fds=(write_fd,), stdout=subprocess.DEVNULL, stderr=cls.server_log,
            env={key: value for key, value in os.environ.items()
                 if key not in {"LD_LIBRARY_PATH", "LD_PRELOAD"}},
        )
        os.close(write_fd)
        try:
            if not select.select([read_fd], [], [], 4)[0]:
                raise RuntimeError("Isolated X11 server did not become ready")
            cls.display_name = ":" + os.read(read_fd, 64).decode().strip()
            if cls.server.poll() is not None:
                raise RuntimeError("Isolated X11 server exited during startup")
            from Xlib import display

            deadline = time.monotonic() + 2
            while True:
                try:
                    cls.control = display.Display(cls.display_name)
                    break
                except Exception:
                    if time.monotonic() >= deadline or cls.server.poll() is not None:
                        cls.server_log.flush()
                        raise RuntimeError((cls.root / "xserver.log").read_text())
                    time.sleep(0.02)
        except BaseException:
            _stop(cls.server)
            cls.server_log.close()
            cls.temporary.cleanup()
            raise
        finally:
            os.close(read_fd)

    @classmethod
    def tearDownClass(cls) -> None:
        cls.control.close()
        _stop(cls.server)
        cls.server_log.close()
        cls.temporary.cleanup()

    def setUp(self) -> None:
        from Xlib import display

        self.case = tempfile.TemporaryDirectory(dir=self.root)
        self.actor_root = Path(self.case.name)
        self.environment = mock.patch.dict(os.environ, {
            "DISPLAY": self.display_name, "PT_CELL_RUN_ROOT": str(self.actor_root),
        })
        self.environment.start()
        self.adapter = LinuxX11NativeDesktopAdapter(self.display_name)
        self.display = display.Display(self.display_name)
        self.receivers: list[subprocess.Popen] = []
        self.receiver_logs = []

    def tearDown(self) -> None:
        try:
            self.adapter.write_clipboard(b"")
            for process in self.receivers:
                _stop(process)
                if process.stdout is not None:
                    process.stdout.close()
            for log in self.receiver_logs:
                log.close()
            self.display.close()
        finally:
            self.environment.stop()
            self.case.cleanup()

    def receiver(self, mode: str) -> tuple[subprocess.Popen, Path]:
        from Xlib import Xatom

        destination = self.actor_root / f"{mode}.json"
        log = (self.actor_root / f"{mode}.stderr").open("wb")
        self.receiver_logs.append(log)
        process = subprocess.Popen(
            ("/usr/bin/python3", "-c", _GTK_RECEIVER, mode, str(destination)),
            stdout=subprocess.PIPE, stderr=log,
            env={**{key: value for key, value in os.environ.items()
                    if key not in {"LD_LIBRARY_PATH", "LD_PRELOAD"}},
                 "PT_ACTOR_ROOT": str(self.actor_root)},
        )
        self.receivers.append(process)
        if process.stdout is None or not select.select([process.stdout], [], [], 4)[0]:
            self.fail("Real GTK receiver did not expose its window")
        line = process.stdout.readline()
        if not line:
            log.flush()
            self.fail((self.actor_root / f"{mode}.stderr").read_text())
        window_id = json.loads(line)["window"]
        self.display.screen().root.change_property(
            self.display.intern_atom("_NET_CLIENT_LIST_STACKING"),
            Xatom.WINDOW, 32, [window_id],
        )
        self.display.sync()
        return process, destination

    def result(self, process: subprocess.Popen, path: Path) -> dict:
        process.wait(timeout=5)
        self.assertEqual(process.returncode, 0)
        self.assertTrue(path.is_file(), "Real native receiver observed no content")
        return json.loads(path.read_text())

    def test_text_clipboard_can_replace_and_restore_a_managed_owner(self) -> None:
        original = b"Original clipboard"
        self.adapter.write_clipboard(original)
        first_process = self.adapter._clipboard_process
        self.assertIsNotNone(first_process)
        self.adapter.write_clipboard(b"Own unfinished destination")
        self.assertEqual(self.adapter.read_clipboard(), b"Own unfinished destination")
        self.assertIsNot(self.adapter._clipboard_process, first_process)
        self.assertIsNotNone(first_process.poll())
        replacement = LinuxX11NativeDesktopAdapter(self.display_name)
        replacement.write_clipboard(b"Next native operation")
        self.assertEqual(replacement.read_clipboard(), b"Next native operation")
        self.adapter.write_clipboard(original)
        replacement._clipboard_process.wait(timeout=2)
        self.assertEqual(self.adapter.read_clipboard(), original)

    def test_png_roundtrip_through_x_selection_and_real_ctrl_v(self) -> None:
        value = png_bytes()
        process, destination = self.receiver("clipboard")
        self.adapter.write_clipboard_content(value, mime_type="image/png")
        wire = subprocess.run(
            ("xclip", "-selection", "clipboard", "-out", "-target", "image/png"),
            capture_output=True, check=True, timeout=2,
        ).stdout
        self.assertEqual(wire, value)
        self.adapter.post_key_to_process(
            process.pid, NativeKey.V, modifiers=(NativeModifier.PRIMARY,),
        )
        self.assertEqual(self.result(process, destination), {
            "sha256": hashlib.sha256(value).hexdigest(), "byteSize": len(value),
        })
        self.adapter.write_clipboard(b"")
        self.assertEqual(self.adapter._clipboard_selection_owner(), 0)

    def test_space_reaches_the_original_process_through_real_x11_input(self) -> None:
        receiver, destination = self.receiver("keyboard")
        self.adapter.post_key_to_process(receiver.pid, NativeKey.SPACE)
        observed = self.result(receiver, destination)
        self.assertEqual(observed["key"], "space")
        self.assertGreater(observed["hardwareKeycode"], 0)
        self.assertFalse(observed["synthetic"])

    @contextmanager
    def window_manager(self):
        if not shutil.which("openbox"):
            self.fail("Native text X11 self-test requires a real Openbox window manager")
        log = (self.actor_root / "openbox.stderr").open("wb")
        manager = subprocess.Popen(
            ("openbox", "--sm-disable"), stdout=log, stderr=log,
            env={key: value for key, value in os.environ.items()
                 if key not in {"LD_LIBRARY_PATH", "LD_PRELOAD"}},
        )
        try:
            deadline = time.monotonic() + 3
            while True:
                value = self.display.screen().root.get_full_property(
                    self.display.intern_atom("_NET_SUPPORTING_WM_CHECK"), 0,
                )
                if value is not None and len(value.value) and value.value[0]:
                    break
                if manager.poll() is not None or time.monotonic() >= deadline:
                    log.flush()
                    self.fail("Openbox did not establish EWMH ownership: " + (
                        self.actor_root / "openbox.stderr"
                    ).read_text())
                time.sleep(0.02)
            yield
        finally:
            _stop(manager)
            log.close()

    def test_native_text_replaces_field_and_preserves_image_only_clipboard(self) -> None:
        with self.window_manager():
            self.check_native_text_replacement()

    def test_passive_root_grab_refuses_before_delivery_to_foreign_client_or_target(self) -> None:
        from Xlib import X, display

        with self.window_manager():
            receiver, destination = self.receiver("blocked-text")
            self.adapter.activate_process(receiver.pid)
            deadline = time.monotonic() + 2
            while True:
                target = self.adapter._active_window(self.display)
                if target is not None and self.adapter._window_pid(self.display, target) == receiver.pid:
                    break
                if time.monotonic() >= deadline:
                    self.fail("Openbox did not activate the original receiver")
                time.sleep(0.02)
            foreign = display.Display(self.display_name)
            try:
                from tooling.acceptance.drivers.native.linux_xkb import read_keyboard

                code, shifted = read_keyboard(foreign).mapped(ord("a"))
                self.assertFalse(shifted)
                setup_errors = []

                def rejected(error, request):
                    del request
                    setup_errors.append(error)
                    return True

                # Openbox already owns unrelated root shortcuts. A wildcard
                # request would fail atomically, leaving no foreign test grab.
                # Own the exact planned Ctrl+A route and require real success.
                foreign.screen().root.grab_key(
                    code, X.ControlMask, False, X.GrabModeAsync, X.GrabModeAsync,
                    onerror=rejected,
                )
                foreign.sync()
                self.assertEqual(setup_errors, [], "foreign passive-grab fixture was not established")
                with self.assertRaisesRegex(DriverError, "passive keyboard grab"):
                    self.adapter.replace_text_to_process(receiver.pid, "native-test0A")
                observed = self.result(receiver, destination)
                self.assertEqual(observed, {"text": "original field", "events": []})
                foreign.sync()
                keyboard_events = []
                while foreign.pending_events():
                    event = foreign.next_event()
                    if event.type in (X.KeyPress, X.KeyRelease):
                        keyboard_events.append(event.type)
                self.assertEqual(keyboard_events, [], "native keys reached the foreign grab owner")
            finally:
                foreign.close()

    def check_native_text_replacement(self) -> None:
        value = png_bytes()
        self.adapter.write_clipboard_content(value, mime_type="image/png")
        owner = self.adapter._clipboard_selection_owner()
        receiver, destination = self.receiver("text")
        self.adapter.activate_process(receiver.pid)
        deadline = time.monotonic() + 2
        while True:
            target = self.adapter._active_window(self.display)
            if target is not None and self.adapter._window_pid(self.display, target) == receiver.pid:
                break
            if time.monotonic() >= deadline:
                self.fail("Openbox did not activate the original receiver")
            time.sleep(0.02)
        self.adapter.replace_text_to_process(receiver.pid, "native-test0A")
        self.adapter.post_key_to_process(receiver.pid, NativeKey.ENTER)
        observed = self.result(receiver, destination)
        self.assertEqual(observed["text"], "native-test0A")
        self.assertTrue(observed["events"])
        self.assertTrue(all(event["hardwareKeycode"] > 0 and not event["synthetic"]
                            for event in observed["events"]))
        self.assertEqual(self.adapter._clipboard_selection_owner(), owner)
        wire = subprocess.run(
            ("xclip", "-selection", "clipboard", "-out", "-target", "image/png"),
            capture_output=True, check=True, timeout=2,
        ).stdout
        self.assertEqual(wire, value)

    def test_actual_gtk_animation_preference_updates_and_restores(self) -> None:
        if not shutil.which("xsettingsd"):
            self.fail("GTK settings self-test requires xsettingsd")
        receiver, destination = self.receiver("settings")
        config = self.actor_root / "xsettings.conf"
        config.write_text("Gtk/EnableAnimations 1\n")
        log = (self.actor_root / "xsettings.stderr").open("wb")
        self.receiver_logs.append(log)
        daemon = subprocess.Popen(
            ("xsettingsd", "--config", str(config)),
            env={key: value for key, value in os.environ.items()
                 if key not in {"LD_LIBRARY_PATH", "LD_PRELOAD"}},
            stdout=log, stderr=log,
        )
        self.receivers.append(daemon)
        selection = self.display.intern_atom("_XSETTINGS_S0")
        deadline = time.monotonic() + 3
        while not self.display.get_selection_owner(selection):
            if time.monotonic() >= deadline or daemon.poll() is not None:
                log.flush()
                self.fail((self.actor_root / "xsettings.stderr").read_text())
            time.sleep(0.02)

        for value in (False, True):
            config.write_text(f"Gtk/EnableAnimations {int(value)}\n")
            daemon.send_signal(signal.SIGHUP)
            deadline = time.monotonic() + 3
            while True:
                try:
                    observed = json.loads(destination.read_text())
                except (FileNotFoundError, json.JSONDecodeError):
                    observed = None
                if observed == {"animations": value}:
                    break
                self.assertIsNone(receiver.poll(), "GTK receiver exited before observing settings")
                if time.monotonic() >= deadline:
                    self.fail(f"GTK did not observe animations={value}: {observed}")
                time.sleep(0.02)
        _stop(daemon)
        self.assertFalse(self.display.get_selection_owner(selection))

    def test_real_gtk_drop_reads_exact_actor_files_and_closes_selection(self) -> None:
        files = (self.actor_root / "a space.txt", self.actor_root / "图.png")
        contents = (b"unchanged original bytes\n", png_bytes())
        for path, content in zip(files, contents):
            path.write_bytes(content)
        process, destination = self.receiver("drop")
        self.adapter.drop_files_to_process(
            process.pid, tuple(str(path) for path in files), (100, 35),
        )
        result = self.result(process, destination)
        self.assertEqual(result["files"], [
            {"name": path.name, "sha256": hashlib.sha256(value).hexdigest(),
             "byteSize": len(value), "uri": path.as_uri()}
            for path, value in zip(files, contents)
        ])
        owner = self.display.get_selection_owner(self.display.intern_atom("XdndSelection"))
        self.assertFalse(owner)

    def test_foreign_file_is_refused_before_native_transfer(self) -> None:
        process, destination = self.receiver("drop")
        with tempfile.NamedTemporaryFile() as foreign:
            with self.assertRaisesRegex(DriverError, "process-owned"):
                self.adapter.drop_files_to_process(process.pid, (foreign.name,), (100, 35))
        self.assertFalse(destination.exists())
        self.assertFalse(self.display.get_selection_owner(
            self.display.intern_atom("XdndSelection"),
        ))

    def test_real_gtk_reads_offered_files_before_accepting_native_drop(self) -> None:
        files = (self.actor_root / "a space.txt", self.actor_root / "图.png")
        contents = (b"unchanged original prefetch bytes\n", png_bytes())
        for path, content in zip(files, contents):
            path.write_bytes(content)
        process, destination = self.receiver("prefetch")
        self.adapter.drop_files_to_process(
            process.pid, tuple(str(path) for path in files), (100, 35),
        )
        result = self.result(process, destination)
        self.assertEqual(result["files"], [
            {"name": path.name, "sha256": hashlib.sha256(value).hexdigest(),
              "byteSize": len(value), "uri": path.as_uri()}
            for path, value in zip(files, contents)
        ])
        self.assertEqual(result["prefetchedUris"], [path.as_uri() for path in files])
        self.assertFalse(self.display.get_selection_owner(
            self.display.intern_atom("XdndSelection"),
        ))

    def test_refused_mime_does_not_become_success(self) -> None:
        path = self.actor_root / "text.txt"
        path.write_bytes(b"must not be consumed")
        process, destination = self.receiver("refuse")
        with self.assertRaisesRegex(DriverError, "refused"):
            self.adapter.drop_files_to_process(process.pid, (str(path),), (100, 35))
        self.assertFalse(destination.exists())
        self.assertFalse(self.display.get_selection_owner(
            self.display.intern_atom("XdndSelection"),
        ))

    def test_timeout_releases_xdnd_source_and_selection(self) -> None:
        from Xlib import X, Xatom

        root = self.display.screen().root
        target = root.create_window(0, 0, 20, 20, 0, X.CopyFromParent)
        target.change_property(
            self.display.intern_atom("XdndAware"), Xatom.ATOM, 32, [5],
        )
        self.display.sync()
        before = {window.id for window in root.query_tree().children}
        try:
            with self.assertRaisesRegex(DriverError, "timed out"):
                drop_files(self.display, target, ("file:///actor/a",), (10, 10),
                           timeout_seconds=0.15)
            self.assertEqual({window.id for window in root.query_tree().children}, before)
            self.assertFalse(self.display.get_selection_owner(
                self.display.intern_atom("XdndSelection"),
            ))
        finally:
            target.destroy()
            self.display.sync()

    def test_drop_preserves_an_existing_selection_owner(self) -> None:
        from Xlib import X, Xatom

        root = self.display.screen().root
        target = root.create_window(0, 0, 20, 20, 0, X.CopyFromParent)
        target.change_property(
            self.display.intern_atom("XdndAware"), Xatom.ATOM, 32, [5],
        )
        selection = self.display.intern_atom("XdndSelection")
        target.set_selection_owner(selection, X.CurrentTime)
        self.display.sync()
        try:
            with self.assertRaisesRegex(DriverError, "already owned"):
                drop_files(self.display, target, ("file:///actor/a",), (10, 10))
            self.assertEqual(self.display.get_selection_owner(selection).id, target.id)
        finally:
            target.destroy()
            self.display.sync()


if __name__ == "__main__":
    unittest.main()
