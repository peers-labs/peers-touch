from __future__ import annotations

import math
import os
import signal
import subprocess
import time
from pathlib import Path
from typing import Any

from tooling.acceptance.core.errors import DriverError
from tooling.acceptance.drivers.native.base import (
    MouseAction,
    NativeControlSnapshot,
    NativeDesktopAdapter,
    NativeKey,
    NativeModifier,
    NativeWindowBounds,
    NativeWindowSnapshot,
    NativeWindowStack,
)


_KEY_SYMBOLS = {
    NativeKey.A: "a",
    NativeKey.C: "c",
    NativeKey.G: "g",
    NativeKey.L: "l",
    NativeKey.SLASH: "slash",
    NativeKey.V: "v",
    NativeKey.DELETE: "Delete",
    NativeKey.ENTER: "Return",
    NativeKey.SPACE: "space",
    NativeKey.TAB: "Tab",
    NativeKey.ESCAPE: "Escape",
    NativeKey.HOME: "Home",
    NativeKey.END: "End",
    NativeKey.ARROW_UP: "Up",
    NativeKey.ARROW_DOWN: "Down",
}
_MODIFIER_SYMBOLS = {
    NativeModifier.PRIMARY: "Control_L",
    NativeModifier.SHIFT: "Shift_L",
}
_CONTROL_KINDS = {
    "entry": "text-field",
    "text": "text-field",
    "list": "list",
    "file chooser": "application-dialog",
}
_FILE_CHOOSER_NAVIGATION_ROLES = frozenset(
    {"list", "list item", "scroll pane"}
)
_FILE_CHOOSER_FOCUS_STEPS = 8
_FILE_CHOOSER_FOCUS_TIMEOUT_SECONDS = 1.0
_CLIPBOARD_OWNER_READY_TIMEOUT_SECONDS = 2.0
_CLIPBOARD_OWNER_PID_FILE = "native-clipboard-owner.pid"


class LinuxX11NativeDesktopAdapter(NativeDesktopAdapter):
    """Native Desktop adapter for an X11 session with XTest and EWMH."""

    def __init__(self, display_name: str | None = None) -> None:
        self.display_name = display_name or os.environ.get("DISPLAY", "")
        if not self.display_name:
            raise DriverError("Linux Native adapter requires DISPLAY")
        self._clipboard_process: subprocess.Popen[bytes] | None = None

    @property
    def platform(self) -> str:
        return "linux"

    def activate_process(self, process_id: int) -> None:
        process_id = self._validated_process_id(process_id)
        display = self._open_display()
        try:
            root = display.screen().root
            target = next(
                (
                    window
                    for window in reversed(self._client_windows(display))
                    if self._window_pid(display, window) == process_id
                ),
                None,
            )
            if target is None:
                raise DriverError(
                    f"Linux Native actor process {process_id} has no EWMH window"
                )
            active = display.intern_atom("_NET_ACTIVE_WINDOW")
            from Xlib import X, protocol

            event = protocol.event.ClientMessage(
                window=target,
                client_type=active,
                data=(32, [2, X.CurrentTime, 0, 0, 0]),
            )
            root.send_event(
                event,
                event_mask=X.SubstructureRedirectMask
                | X.SubstructureNotifyMask,
            )
            target.set_input_focus(X.RevertToParent, X.CurrentTime)
            display.sync()
        except DriverError:
            raise
        except Exception as error:
            raise DriverError(
                f"Linux Native activation failed for process {process_id}: {error}"
            ) from error
        finally:
            display.close()

    def post_mouse(
        self,
        actions: tuple[MouseAction, ...],
        point: tuple[float, float],
    ) -> None:
        display = self._open_display()
        try:
            from Xlib import X
            from Xlib.ext import xtest

            x, y = self._screen_point(display, point)
            if actions:
                xtest.fake_input(display, X.MotionNotify, x=x, y=y)
            for action in actions:
                if action == MouseAction.LEFT_DOWN:
                    xtest.fake_input(display, X.ButtonPress, 1, x=x, y=y)
                elif action == MouseAction.LEFT_UP:
                    xtest.fake_input(display, X.ButtonRelease, 1, x=x, y=y)
                elif action not in {MouseAction.MOVE, MouseAction.LEFT_DRAG}:
                    raise DriverError(
                        f"unsupported Linux mouse action: {action.value}"
                    )
            display.sync()
        except DriverError:
            raise
        except Exception as error:
            raise DriverError(f"Linux Native mouse input failed: {error}") from error
        finally:
            display.close()

    @staticmethod
    def _screen_point(
        display: Any, point: tuple[float, float],
    ) -> tuple[int, int]:
        if not all(math.isfinite(value) for value in point):
            raise DriverError("Linux Native mouse point must be finite")
        geometry = display.screen().root.get_geometry()
        x, y = (int(round(value)) for value in point)
        if not (
            0 <= point[0] < geometry.width
            and 0 <= point[1] < geometry.height
            and 0 <= x < geometry.width
            and 0 <= y < geometry.height
        ):
            raise DriverError(
                f"Linux Native mouse point {point} is outside screen "
                f"{geometry.width}x{geometry.height}"
            )
        return x, y

    def post_key(
        self,
        key: NativeKey,
        *,
        modifiers: tuple[NativeModifier, ...] = (),
        text: str = "",
        private_source: bool = False,
    ) -> None:
        if text:
            raise DriverError("Linux native text requires replace_text_to_process")
        del private_source
        display = self._open_display()
        try:
            from Xlib import X, XK
            from Xlib.ext import xtest

            modifier_codes = [
                self._keycode(display, XK.string_to_keysym(_MODIFIER_SYMBOLS[item]))
                for item in modifiers
            ]
            key_code = self._keycode(
                display,
                XK.string_to_keysym(_KEY_SYMBOLS[key]),
            )
            for modifier_code in modifier_codes:
                xtest.fake_input(display, X.KeyPress, modifier_code)
            xtest.fake_input(display, X.KeyPress, key_code)
            xtest.fake_input(display, X.KeyRelease, key_code)
            for modifier_code in reversed(modifier_codes):
                xtest.fake_input(display, X.KeyRelease, modifier_code)
            display.sync()
        except KeyError as error:
            raise DriverError(f"unsupported Linux key input: {key.value}") from error
        except DriverError:
            raise
        except Exception as error:
            raise DriverError(f"Linux Native key input failed: {error}") from error
        finally:
            display.close()

    def replace_text_to_process(self, process_id: int, value: str) -> None:
        self.require_exclusive_input("replace Linux native focused text")
        process_id = self._validated_process_id(process_id)
        if not isinstance(value, str) or not value or any(
            not 32 <= ord(character) <= 126 for character in value
        ):
            raise DriverError("Linux native text replacement requires printable ASCII")
        display = self._open_display()
        grabbed = False
        keyboard_grabbed = False
        try:
            from Xlib import X, XK
            from Xlib.ext import xtest
            from tooling.acceptance.drivers.native.linux_xkb import read_keyboard, require_default_state

            # Read actual server mappings, not Xlib's possibly stale key cache.
            first = display.display.info.min_keycode
            rows = display.get_keyboard_mapping(
                first, display.display.info.max_keycode - first + 1,
            )

            keyboard = read_keyboard(display)
            bindings = display.get_modifier_mapping()
            keys = [keyboard.mapped(ord(character)) for character in value]
            select, shifted = keyboard.mapped(XK.string_to_keysym("a"))
            if shifted:
                raise DriverError("Linux native select-all has no unshifted mapping")
            control = keyboard.modifier(XK.string_to_keysym("Control_L"), X.ControlMapIndex, bindings)
            shift = keyboard.modifier(XK.string_to_keysym("Shift_L"), X.ShiftMapIndex, bindings)
            self.activate_process(process_id)
            display.grab_server()
            grabbed = True
            display.sync()
            # The grab prevents another client's focus or mapping mutation during
            # this bounded native sequence. Refuse held keys/locks and groups.
            target = self._active_window(display)
            if target is None or self._window_pid(display, target) != process_id:
                raise DriverError("Linux native text target is not the original process")
            focus = display.get_input_focus().focus
            if (
                not hasattr(focus, "id")
                or not self._focus_belongs_to_window(display, focus, target)
            ):
                raise DriverError("Linux native keyboard focus is outside the target window")
            if display.screen().root.query_pointer().mask & 0x60FF or any(
                display.query_keymap()
            ):
                raise DriverError("Linux native text requires released keys and default group")
            require_default_state(display)
            if (
                rows != display.get_keyboard_mapping(first, len(rows))
                or bindings != display.get_modifier_mapping()
                or keyboard.wire != read_keyboard(display).wire
            ):
                raise DriverError("Linux native text key mapping changed before input")
            if focus.grab_keyboard(False, X.GrabModeAsync, X.GrabModeAsync, X.CurrentTime) != X.GrabSuccess:
                raise DriverError("Linux native text keyboard is already grabbed")
            keyboard_grabbed = True
            # A grab would deliver events to this connection instead of GTK.
            # Release the probe before typing. The server grab prevents another
            # client from acquiring a keyboard grab between this check and input.
            display.ungrab_keyboard(X.CurrentTime)
            keyboard_grabbed = False
            self._require_ungrabbed_key_routes(
                display, focus,
                {(select, X.ControlMask), (control, 0), (shift, 0)}
                | {(code, X.ShiftMask if shifted else 0) for code, shifted in keys},
            )

            def press_pair(code: int, modifier: int | None = None) -> None:
                if modifier is not None:
                    xtest.fake_input(display, X.KeyPress, modifier)
                try:
                    try:
                        xtest.fake_input(display, X.KeyPress, code)
                    finally:
                        xtest.fake_input(display, X.KeyRelease, code)
                finally:
                    if modifier is not None:
                        xtest.fake_input(display, X.KeyRelease, modifier)

            press_pair(select, control)
            for code, shifted in keys:
                press_pair(code, shift if shifted else None)
            display.sync()
        except DriverError:
            raise
        except Exception as error:
            raise DriverError(f"Linux native text replacement failed: {type(error).__name__}") from error
        finally:
            try:
                try:
                    if keyboard_grabbed:
                        display.ungrab_keyboard(X.CurrentTime)
                finally:
                    if grabbed:
                        display.ungrab_server()
                        display.sync()
            finally:
                display.close()

    @staticmethod
    def _focus_belongs_to_window(display: Any, focus: Any, target: Any) -> bool:
        root_id = display.screen().root.id
        for _ in range(32):
            if focus.id == target.id:
                return True
            if focus.id == root_id:
                return False
            parent = focus.query_tree().parent
            if parent is None or parent.id == focus.id:
                return False
            focus = parent
        return False

    @staticmethod
    def _require_ungrabbed_key_routes(
        display: Any, focus: Any, combinations: set[tuple[int, int]],
    ) -> None:
        from Xlib import X

        # XGrabKey can activate on the focus ancestry or on a pointer descendant
        # of focus. Probe both complete paths, including the root and WM frames.
        root = display.screen().root
        windows = {root.id: root}
        current = focus
        for _ in range(32):
            windows[current.id] = current
            if current.id == root.id:
                break
            current = current.query_tree().parent
            if current is None:
                raise DriverError("Linux native keyboard focus ancestry is unavailable")
        else:
            raise DriverError("Linux native keyboard focus ancestry exceeds its bound")
        current = root
        for _ in range(32):
            child = current.query_pointer().child
            if not hasattr(child, "id") or not child.id:
                break
            if child.id in windows and child.id == current.id:
                raise DriverError("Linux native keyboard pointer ancestry is invalid")
            windows[child.id] = child
            current = child
        else:
            raise DriverError("Linux native keyboard pointer ancestry exceeds its bound")

        errors = []
        probes = []

        def rejected(error, request):
            del request
            errors.append(error)
            return True

        try:
            for window in windows.values():
                for code, modifiers in sorted(combinations):
                    probes.append((window, code, modifiers))
                    # BadAccess proves another client already owns this route,
                    # including overlapping AnyKey/AnyModifier registrations.
                    window.grab_key(
                        code, modifiers, False, X.GrabModeAsync, X.GrabModeAsync,
                        onerror=rejected,
                    )
            display.sync()
            if errors:
                raise DriverError("Linux native text has a conflicting passive keyboard grab")
        finally:
            # This fresh connection owns no prior passive grabs. UngrabKey only
            # removes its own probes; existing foreign registrations survive.
            for window, code, modifiers in reversed(probes):
                window.ungrab_key(code, modifiers)
            display.sync()

    def reveal_file_chooser_location(self) -> None:
        display = self._open_display()
        try:
            active_window = self._active_window(display)
            active_pid = (
                self._window_pid(display, active_window)
                if active_window is not None
                else -1
            )
        finally:
            display.close()
        if active_pid <= 0:
            raise DriverError(
                "Linux Native file chooser has no active process"
            )

        focused = self._focused_accessible(active_pid)
        for _ in range(_FILE_CHOOSER_FOCUS_STEPS):
            if focused.get("kind") == "text-field":
                return
            if focused.get("role") in _FILE_CHOOSER_NAVIGATION_ROLES:
                self.post_key(NativeKey.SLASH)
                return

            previous = (
                str(focused.get("role") or ""),
                str(focused.get("title") or ""),
            )
            self.post_key(NativeKey.TAB)
            deadline = time.monotonic() + _FILE_CHOOSER_FOCUS_TIMEOUT_SECONDS
            while time.monotonic() < deadline:
                focused = self._focused_accessible(active_pid)
                current = (
                    str(focused.get("role") or ""),
                    str(focused.get("title") or ""),
                )
                if current != previous:
                    break
                time.sleep(0.02)

        raise DriverError(
            "Linux Native file chooser did not expose a navigation control: "
            f"{focused}"
        )

    def _save_dialog_window(self, display: Any, process_id: int) -> Any | None:
        self.require_exclusive_input("observe Linux native Save dialog")
        self._validated_process_id(process_id)
        windows = self._client_windows(display)
        if not any(self._window_pid(display, window) == process_id for window in windows):
            raise DriverError("Native Save target has no process-owned window")
        candidates = [
            window for window in windows
            if self._is_native_dialog(display, window)
            and (
                self._window_pid(display, window) == process_id
                or self._is_descendant_process(self._window_pid(display, window), process_id)
                or "xdg-desktop-portal-gtk" in self._window_class(window).lower().split(".")
            )
        ]
        if len(candidates) > 1:
            raise DriverError("Native Save dialog is ambiguous on the isolated display")
        return candidates[0] if candidates else None

    def save_file_dialog_present(self, process_id: int) -> bool:
        display = self._open_display()
        try:
            return self._save_dialog_window(display, process_id) is not None
        finally:
            display.close()

    def select_save_file_path_to_process(self, process_id: int, path: str) -> None:
        self.require_exclusive_input("select Linux native Save destination")
        if not Path(path).is_absolute():
            raise DriverError("Native Save destination must be absolute")
        display = self._open_display()
        try:
            window = self._save_dialog_window(display, process_id)
            if window is None:
                raise DriverError("Native Save dialog is absent")
            window_id = str(window.id)
        finally:
            display.close()
        # GTK's portal is a separate DBus process. Activate that exact observed
        # window, rather than reactivating the application behind its dialog.
        environment = {**os.environ, "DISPLAY": self.display_name}
        for arguments in (
            ("windowactivate", "--sync", window_id),
            ("key", "--clearmodifiers", "ctrl+l"),
            ("key", "--clearmodifiers", "ctrl+a"),
            ("type", "--clearmodifiers", "--", path),
            ("key", "--clearmodifiers", "Return"),
        ):
            subprocess.run(
                ("xdotool", *arguments), env=environment,
                capture_output=True, check=True, timeout=8,
            )

    def window_ids(self, *, process_id: int | None = None, title: str = "") -> tuple[str, ...]:
        self.require_exclusive_input("observe Linux native windows")
        if process_id is not None:
            self._validated_process_id(process_id)
        elif not title:
            raise DriverError("Native window enumeration requires an owner or title")
        display = self._open_display()
        try:
            return tuple(str(window.id) for window in self._client_windows(display) if (
                (process_id is None or self._window_pid(display, window) == process_id)
                and (not title or title in self._window_title(display, window))
            ))
        finally:
            display.close()

    def _checked_window_id(self, window_id: str) -> str:
        try:
            value = int(window_id, 16 if window_id.startswith("0x") else 10)
        except ValueError as error:
            raise DriverError("Native window id is invalid") from error
        display = self._open_display()
        try:
            if value <= 0 or not any(window.id == value for window in self._client_windows(display)):
                raise DriverError("Native window is absent from the bound display")
        finally:
            display.close()
        return str(value)

    def copy_window_text(self, window_id: str) -> bytes:
        self.require_exclusive_input("copy Linux native document text")
        window_id = self._checked_window_id(window_id)
        self._run(("xdotool", "windowactivate", "--sync", window_id), operation="activate document")
        self.write_clipboard(b"")
        self._run(
            ("xdotool", "key", "--clearmodifiers", "ctrl+a", "ctrl+c"),
            operation="copy document",
        )
        deadline = time.monotonic() + 2
        content = b""
        while time.monotonic() < deadline:
            content = self.read_clipboard()
            if content:
                break
            time.sleep(0.02)
        self._run(("xdotool", "key", "--clearmodifiers", "Left"), operation="clear document selection")
        return content

    def close_window(self, window_id: str) -> None:
        self.require_exclusive_input("close Linux native window")
        window_id = self._checked_window_id(window_id)
        self._run(("wmctrl", "-ic", window_id), operation="close owned window")

    def minimize_window(self, window_id: str) -> None:
        self.require_exclusive_input("minimize Linux native window")
        window_id = self._checked_window_id(window_id)
        self._run(("xdotool", "windowminimize", window_id), operation="minimize owned window")

    def open_file_to_process(self, process_id: int, path: str) -> None:
        self.require_exclusive_input("open Linux native file")
        environment = self._process_file_environment(process_id, (path,))
        subprocess.Popen(
            ("xdg-open", path),
            env={**os.environ, **environment, "DISPLAY": self.display_name},
            cwd=environment["PT_ACTOR_ROOT"],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )

    def _process_file_environment(
        self, process_id: int, paths: tuple[str, ...],
    ) -> dict[str, str]:
        self._validated_process_id(process_id)
        if not paths or len(paths) > 32 or len(set(paths)) != len(paths):
            raise DriverError("Native file input requires 1–32 distinct actor files")
        environment = {}
        for entry in Path(f"/proc/{process_id}/environ").read_bytes().split(b"\0"):
            key, separator, value = entry.partition(b"=")
            if separator and key in {
                b"HOME", b"XDG_CONFIG_HOME", b"XDG_DATA_HOME", b"XDG_RUNTIME_DIR",
                b"DBUS_SESSION_BUS_ADDRESS", b"PT_ACTOR_ROOT",
            }:
                environment[key.decode()] = value.decode()
        root = Path(environment.get("PT_ACTOR_ROOT", ""))
        for path in paths:
            selected = Path(path)
            if (
                not root.is_absolute() or not selected.is_absolute()
                or root not in selected.parents or ".." in selected.parts
                or any(item.is_symlink() for item in (selected, *selected.parents))
                or not selected.is_file()
            ):
                raise DriverError("Native file input requires process-owned actor files")
        return environment

    def drop_files_to_process(
        self, process_id: int, paths: tuple[str, ...], point: tuple[float, float],
    ) -> None:
        self.require_exclusive_input("drop Linux native files to process")
        if len(point) != 2 or any(
            not math.isfinite(value) or not 0 <= value <= 65535 for value in point
        ):
            raise DriverError("Native file drop point is invalid")
        self._process_file_environment(process_id, paths)
        self.activate_process(process_id)
        stack = self.window_stack_at_point(point)
        if stack.error or not stack.point_owned_by(process_id):
            raise DriverError("Native file drop point is not owned by the actor")
        from tooling.acceptance.drivers.native.linux_xdnd import drop_files

        display = self._open_display()
        try:
            target = next(
                (
                    window for window in reversed(self._client_windows(display))
                    if self._window_pid(display, window) == process_id
                    and self._point_inside(self._window_bounds(display, window), point)
                ), None,
            )
            if target is None:
                raise DriverError("Native file drop has no process-owned target")
            self.post_mouse((MouseAction.MOVE,), point)
            drop_files(display, target, tuple(Path(path).as_uri() for path in paths), point)
        finally:
            display.close()

    @staticmethod
    def _point_inside(bounds: NativeWindowBounds, point: tuple[float, float]) -> bool:
        return (
            bounds.left <= point[0] < bounds.left + bounds.width
            and bounds.top <= point[1] < bounds.top + bounds.height
        )

    def verify_focused_text(
        self,
        expected: str,
        *,
        timeout_seconds: float,
    ) -> bool:
        if timeout_seconds <= 0:
            raise ValueError("Native focused text timeout must be positive")
        self.require_exclusive_input("verify focused native text")
        expected_bytes = expected.encode("utf-8")
        injected_owner = self._clipboard_selection_owner()
        if injected_owner <= 0:
            return False

        deadline = time.monotonic() + timeout_seconds
        owner_changed = False
        while time.monotonic() < deadline:
            self.post_key(
                NativeKey.A,
                modifiers=(NativeModifier.PRIMARY,),
            )
            selection_deadline = min(deadline, time.monotonic() + 0.5)
            while time.monotonic() < selection_deadline:
                if self._read_selection("primary") == expected_bytes:
                    return True
                time.sleep(0.02)
            self.post_key(
                NativeKey.C,
                modifiers=(NativeModifier.PRIMARY,),
            )
            copy_deadline = min(deadline, time.monotonic() + 0.5)
            while time.monotonic() < copy_deadline:
                owner = self._clipboard_selection_owner()
                owner_changed = owner_changed or (
                    owner > 0 and owner != injected_owner
                )
                if owner_changed and self.read_clipboard() == expected_bytes:
                    return True
                time.sleep(0.02)
        return False

    def focused_control(self, process_id: int) -> NativeControlSnapshot:
        process_id = self._validated_process_id(process_id)
        display = self._open_display()
        try:
            windows = tuple(
                window
                for window in self._client_windows(display)
                if self._window_pid(display, window) == process_id
            )
            active_window = self._active_window(display)
            active_pid = (
                self._window_pid(display, active_window)
                if active_window is not None
                else -1
            )
            focused_window = display.get_input_focus().focus
            focused_pid = (
                self._window_pid(display, focused_window)
                if getattr(focused_window, "id", 0)
                else -1
            )
            owned_dialog_count = sum(
                self._is_dialog(display, window) for window in windows
            )
            active_descendant_dialog = bool(
                active_window is not None
                and active_pid != process_id
                and self._is_descendant_process(active_pid, process_id)
                and self._is_native_dialog(display, active_window)
            )
            dialog_count = owned_dialog_count + int(active_descendant_dialog)
            actor_frontmost = active_pid == process_id or active_descendant_dialog
            actor_focused = (
                focused_pid == process_id
                or (
                    active_descendant_dialog
                    and self._is_descendant_process(focused_pid, process_id)
                )
            )
            accessible = self._focused_accessible(
                active_pid if actor_frontmost else process_id
            )
            accessible_kind = str(accessible.get("kind") or "")
            descendant_control_kind = (
                accessible_kind
                if (
                    active_descendant_dialog
                    and actor_focused
                    and accessible_kind in {"list", "text-field"}
                )
                else "application-dialog"
            )
            return NativeControlSnapshot(
                kind=(
                    descendant_control_kind
                    if active_descendant_dialog
                    else accessible_kind or (
                        "application-dialog"
                        if owned_dialog_count > 0 and active_pid == process_id
                        else "application"
                    )
                ),
                title=str(accessible.get("title") or ""),
                value=str(accessible.get("value") or ""),
                window_count=len(windows) + int(active_descendant_dialog),
                dialog_count=dialog_count,
                frontmost=actor_frontmost,
                main_window=active_pid == process_id and dialog_count == 0,
                focused_window=actor_focused,
                actual_frontmost_pid=active_pid,
                platform_role=str(accessible.get("role") or ""),
                platform_subrole=str(accessible.get("subrole") or ""),
                error=str(accessible.get("error") or ""),
            )
        except Exception as error:
            return NativeControlSnapshot(
                actual_frontmost_pid=-1,
                error=f"Linux X11 focus probe failed: {error}",
            )
        finally:
            display.close()

    def window_stack_at_point(
        self,
        point: tuple[float, float],
    ) -> NativeWindowStack:
        display = self._open_display()
        try:
            x, y = self._screen_point(display, point)
            snapshots: list[NativeWindowSnapshot] = []
            for index, window in enumerate(
                reversed(self._client_windows(display))
            ):
                bounds = self._window_bounds(display, window)
                if not (
                    bounds.left <= x < bounds.left + bounds.width
                    and bounds.top <= y < bounds.top + bounds.height
                ):
                    continue
                snapshots.append(
                    NativeWindowSnapshot(
                        index=index,
                        owner_pid=self._window_pid(display, window),
                        owner_name=self._window_class(window),
                        window_name=self._window_title(display, window),
                        layer=0,
                        alpha=1.0,
                        bounds=bounds,
                    )
                )
            return NativeWindowStack(windows=tuple(snapshots[:16]))
        except Exception as error:
            return NativeWindowStack(error=f"Linux X11 window probe failed: {error}")
        finally:
            display.close()

    def content_origin(
        self,
        process_id: int,
    ) -> tuple[float, float]:
        process_id = self._validated_process_id(process_id)
        display = self._open_display()
        try:
            window = next(
                (
                    candidate
                    for candidate in reversed(self._client_windows(display))
                    if self._window_pid(display, candidate) == process_id
                ),
                None,
            )
            if window is None:
                raise DriverError(
                    f"Linux Native actor process {process_id} has no EWMH window"
                )
            root = display.screen().root
            origin = root.translate_coords(window, 0, 0)
            return float(origin.x), float(origin.y)
        except DriverError:
            raise
        except Exception as error:
            raise DriverError(
                f"Linux Native content origin failed for process "
                f"{process_id}: {error}"
            ) from error
        finally:
            display.close()

    def mouse_button_down(self) -> bool:
        display = self._open_display()
        try:
            from Xlib import X

            pointer = display.screen().root.query_pointer()
            return bool(pointer.mask & X.Button1Mask)
        except Exception as error:
            raise DriverError(
                f"Linux Native mouse state probe failed: {error}"
            ) from error
        finally:
            display.close()

    def capture_screenshot(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        self._run(
            ("scrot", "--overwrite", str(path)),
            operation="desktop screenshot",
        )
        if not path.is_file() or path.stat().st_size == 0:
            raise DriverError(
                f"Linux Native desktop screenshot was not created: {path}"
            )

    def read_clipboard(self) -> bytes:
        return self._read_selection("clipboard")

    def _read_selection(self, selection: str) -> bytes:
        if self._selection_owner(selection) <= 0:
            return b""
        completed = self._run(
            ("xclip", "-selection", selection, "-out"),
            operation=f"{selection} selection read",
            text=False,
        )
        return bytes(completed.stdout)

    def write_clipboard(self, value: bytes) -> None:
        self._write_clipboard(value)

    def write_clipboard_content(self, value: bytes, *, mime_type: str) -> None:
        self.require_exclusive_input("write Linux native clipboard content")
        if mime_type != "image/png":
            super().write_clipboard_content(value, mime_type=mime_type)
            return
        import io
        from PIL import Image

        if not value or len(value) > 32 * 1024 * 1024:
            raise DriverError("Native PNG clipboard content must be 1–33554432 bytes")
        try:
            with Image.open(io.BytesIO(value), formats=("PNG",)) as image:
                image.verify()
        except Exception as error:
            raise DriverError("Native PNG clipboard content is invalid") from error
        self._write_clipboard(value, target="image/png")

    def _write_clipboard(self, value: bytes, *, target: str = "UTF8_STRING") -> None:
        owner_path = self._clipboard_owner_path()
        self._stop_managed_clipboard_owner(owner_path)
        if self._clipboard_process is not None:
            try:
                self._clipboard_process.wait(timeout=2)
            except subprocess.TimeoutExpired:
                self._clipboard_process.kill()
                self._clipboard_process.wait(timeout=2)
            self._clipboard_process = None
        if not value:
            return

        # X11 may reuse the released owner's resource ID. Compare against the
        # live selection after the managed process has relinquished it.
        previous_owner = self._clipboard_selection_owner()
        environment = os.environ.copy()
        environment["DISPLAY"] = self.display_name
        process: subprocess.Popen[bytes] | None = None
        try:
            process = subprocess.Popen(
                (
                    "xclip",
                    "-quiet",
                    "-selection",
                    "clipboard",
                    "-in",
                    "-loops",
                    "0",
                    "-target",
                    target,
                ),
                stdin=subprocess.PIPE,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                env=environment,
                start_new_session=True,
            )
            if process.stdin is None:
                raise DriverError("Linux Native clipboard owner has no stdin")
            process.stdin.write(value)
            process.stdin.close()
            deadline = (
                time.monotonic() + _CLIPBOARD_OWNER_READY_TIMEOUT_SECONDS
            )
            while time.monotonic() < deadline:
                if process.poll() is not None:
                    raise DriverError(
                        "Linux Native clipboard owner exited before registration"
                    )
                owner = self._clipboard_selection_owner()
                if owner > 0 and owner != previous_owner:
                    owner_path.write_text(f"{process.pid}\n", encoding="utf-8")
                    self._clipboard_process = process
                    return
                time.sleep(0.02)
            raise DriverError("Linux Native clipboard owner registration timed out")
        except Exception as error:
            if process is not None:
                try:
                    if process.stdin is not None and not process.stdin.closed:
                        process.stdin.close()
                except OSError as cleanup:
                    error.add_note(f"Native clipboard pipe close failed: {type(cleanup).__name__}")
                finally:
                    if process.poll() is None:
                        process.terminate()
                    try:
                        process.wait(timeout=2)
                    except subprocess.TimeoutExpired:
                        process.kill()
                        process.wait(timeout=2)
            if isinstance(error, DriverError):
                raise
            raise DriverError(
                f"Linux Native clipboard write failed: {error}"
            ) from error

    def _open_display(self) -> Any:
        try:
            from Xlib import display as xdisplay

            return xdisplay.Display(self.display_name)
        except Exception as error:
            raise DriverError(
                f"cannot connect to Linux X11 display {self.display_name!r}: {error}"
            ) from error

    def _clipboard_selection_owner(self) -> int:
        return self._selection_owner("clipboard")

    def _selection_owner(self, selection: str) -> int:
        display = self._open_display()
        try:
            atom = display.intern_atom(selection.upper())
            owner = display.get_selection_owner(atom)
            return int(getattr(owner, "id", 0) or 0)
        except Exception as error:
            raise DriverError(
                f"Linux Native {selection} selection owner probe failed: {error}"
            ) from error
        finally:
            display.close()

    @staticmethod
    def _clipboard_owner_path() -> Path:
        runtime_root = (
            os.environ.get("PT_CELL_RUN_ROOT")
            or os.environ.get("XDG_RUNTIME_DIR")
        )
        if not runtime_root:
            raise DriverError(
                "Linux Native clipboard owner requires a runtime directory"
            )
        return Path(runtime_root) / _CLIPBOARD_OWNER_PID_FILE

    @staticmethod
    def _stop_managed_clipboard_owner(owner_path: Path) -> None:
        try:
            process_id = int(owner_path.read_text(encoding="utf-8").strip())
            command = Path(f"/proc/{process_id}/cmdline").read_bytes().split(b"\0")
            if command[:4] != [
                b"xclip",
                b"-quiet",
                b"-selection",
                b"clipboard",
            ]:
                raise DriverError(
                    "Linux Native clipboard owner identity mismatch"
                )
            os.kill(process_id, signal.SIGTERM)
            deadline = time.monotonic() + _CLIPBOARD_OWNER_READY_TIMEOUT_SECONDS
            while Path(f"/proc/{process_id}/cmdline").read_bytes():
                if time.monotonic() >= deadline:
                    raise DriverError("Linux Native clipboard owner did not stop")
                time.sleep(0.02)
        except FileNotFoundError:
            pass
        except ProcessLookupError:
            pass
        except ValueError as error:
            raise DriverError(
                "Linux Native clipboard owner PID is invalid"
            ) from error
        owner_path.unlink(missing_ok=True)

    @staticmethod
    def _validated_process_id(process_id: int) -> int:
        try:
            value = int(process_id)
        except (TypeError, ValueError) as error:
            raise DriverError("Native process ID must be a positive integer") from error
        if value <= 0:
            raise DriverError("Native process ID must be a positive integer")
        return value

    @staticmethod
    def _is_descendant_process(process_id: int, ancestor_id: int) -> bool:
        current = process_id
        for _ in range(32):
            if current <= 1:
                return False
            try:
                stat = Path(f"/proc/{current}/stat").read_text(encoding="utf-8")
                parent_id = int(stat.rsplit(")", 1)[1].split()[1])
            except (IndexError, OSError, ValueError):
                return False
            if parent_id == ancestor_id:
                return True
            if parent_id == current:
                return False
            current = parent_id
        return False

    @staticmethod
    def _keycode(display: Any, key_symbol: int) -> int:
        code = int(display.keysym_to_keycode(key_symbol))
        if code <= 0:
            raise DriverError("Linux X11 key symbol has no keycode")
        return code

    @staticmethod
    def _property(display: Any, window: Any, name: str, property_type: str) -> Any:
        atom = display.intern_atom(name)
        expected_type = display.intern_atom(property_type)
        return window.get_full_property(atom, expected_type)

    def _client_windows(self, display: Any) -> tuple[Any, ...]:
        root = display.screen().root
        value = self._property(
            display,
            root,
            "_NET_CLIENT_LIST_STACKING",
            "WINDOW",
        )
        if value is None:
            return ()
        return tuple(display.create_resource_object("window", item) for item in value.value)

    def _active_window(self, display: Any) -> Any | None:
        value = self._property(
            display,
            display.screen().root,
            "_NET_ACTIVE_WINDOW",
            "WINDOW",
        )
        if value is None or not len(value.value) or int(value.value[0]) == 0:
            # Openbox can publish no active window while the only actor window
            # is minimized. Resource 0 is the X root/none sentinel, not a window.
            return None
        return display.create_resource_object("window", value.value[0])

    def _window_pid(self, display: Any, window: Any) -> int:
        from Xlib.error import BadWindow

        root_id = display.screen().root.id
        current = window
        for _ in range(32):
            try:
                value = self._property(
                    display,
                    current,
                    "_NET_WM_PID",
                    "CARDINAL",
                )
            except BadWindow:
                return -1
            if value is not None and len(value.value):
                return int(value.value[0])
            try:
                tree = current.query_tree()
            except BadWindow:
                return -1
            parent = tree.parent
            if parent is None or parent.id in (current.id, root_id):
                break
            current = parent
        return -1

    def _is_dialog(self, display: Any, window: Any) -> bool:
        value = self._property(
            display,
            window,
            "_NET_WM_WINDOW_TYPE",
            "ATOM",
        )
        if value is None:
            return False
        dialog = display.intern_atom("_NET_WM_WINDOW_TYPE_DIALOG")
        return dialog in value.value

    def _is_native_dialog(self, display: Any, window: Any) -> bool:
        return (
            self._is_dialog(display, window)
            or self._window_class(window).lower() == "zenity.zenity"
        )

    def _window_title(self, display: Any, window: Any) -> str:
        value = self._property(display, window, "_NET_WM_NAME", "UTF8_STRING")
        if value is None:
            return ""
        raw = value.value
        return (
            raw.decode("utf-8", errors="replace")
            if isinstance(raw, bytes)
            else str(raw)
        )

    @staticmethod
    def _window_class(window: Any) -> str:
        try:
            value = window.get_wm_class() or ()
        except Exception:
            return ""
        return ".".join(str(item) for item in value)

    def _window_bounds(self, display: Any, window: Any) -> NativeWindowBounds:
        geometry = window.get_geometry()
        root = display.screen().root
        translated = root.translate_coords(window, 0, 0)
        frame = self._property(
            display,
            window,
            "_NET_FRAME_EXTENTS",
            "CARDINAL",
        )
        extents = (
            tuple(float(value) for value in frame.value[:4])
            if frame is not None and len(frame.value) >= 4
            else (0.0, 0.0, 0.0, 0.0)
        )
        left, right, top, bottom = extents
        return NativeWindowBounds(
            left=float(translated.x) - left,
            top=float(translated.y) - top,
            width=float(geometry.width) + left + right,
            height=float(geometry.height) + top + bottom,
        )

    @staticmethod
    def _focused_accessible(process_id: int) -> dict[str, object]:
        previous_handler = signal.getsignal(signal.SIGALRM)

        def timeout_handler(_signum: int, _frame: object) -> None:
            raise TimeoutError("AT-SPI focus probe timed out")

        try:
            signal.signal(signal.SIGALRM, timeout_handler)
            signal.setitimer(signal.ITIMER_REAL, 2.0)
            import pyatspi

            desktop = pyatspi.Registry.getDesktop(0)
            applications = [
                desktop[index]
                for index in range(desktop.childCount)
                if int(desktop[index].get_process_id()) == process_id
            ]
            active_windows = [
                application[index]
                for application in applications
                for index in range(application.childCount)
                if application[index].getState().contains(pyatspi.STATE_ACTIVE)
            ]
            stack = list(reversed(active_windows or applications))
            focused: dict[str, object] = {}
            while stack:
                node = stack.pop()
                state = node.getState()
                if state.contains(pyatspi.STATE_FOCUSED):
                    role = str(node.getRoleName() or "")
                    kind = _CONTROL_KINDS.get(role.lower(), "unknown")
                    value = ""
                    try:
                        text = node.queryText()
                        value = text.getText(0, text.characterCount)
                    except Exception:
                        pass
                    focused = {
                        "kind": kind,
                        "title": str(getattr(node, "name", "") or ""),
                        "value": value,
                        "role": role,
                        "subrole": "",
                    }
                try:
                    stack.extend(reversed([node[index] for index in range(node.childCount)]))
                except Exception:
                    continue
            return focused
        except Exception as error:
            return {"error": f"Linux AT-SPI probe failed: {error}"}
        finally:
            signal.setitimer(signal.ITIMER_REAL, 0)
            signal.signal(signal.SIGALRM, previous_handler)
        return {}

    def _run(
        self,
        command: tuple[str, ...],
        *,
        operation: str,
        input_bytes: bytes | None = None,
        text: bool = True,
    ) -> subprocess.CompletedProcess[Any]:
        environment = os.environ.copy()
        environment["DISPLAY"] = self.display_name
        completed = subprocess.run(
            command,
            input=input_bytes,
            capture_output=True,
            text=text,
            env=environment,
            timeout=10,
            check=False,
        )
        if completed.returncode != 0:
            detail = completed.stderr or completed.stdout
            if isinstance(detail, bytes):
                detail = detail.decode("utf-8", errors="replace")
            raise DriverError(
                f"Linux Native {operation} failed: {str(detail).strip()[-2000:]}"
            )
        return completed
