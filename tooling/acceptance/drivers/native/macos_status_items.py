"""Fresh, exact-process status-item reads and one-shot native menu actions."""

from __future__ import annotations

import ctypes
import math
import threading
import time


class _Pair(ctypes.Structure):
    _fields_ = [("first", ctypes.c_double), ("second", ctypes.c_double)]


def _geometry(native: dict, item, name: str, kind: int) -> list[float]:
    ax = native["application_services"]
    cf = native["core_foundation"]
    ax.AXValueGetValue.argtypes = [
        ctypes.c_void_p, ctypes.c_int32, ctypes.c_void_p,
    ]
    ax.AXValueGetValue.restype = ctypes.c_bool
    value = native["copy_attribute"](item, name, required=True)
    try:
        pair = _Pair()
        if not ax.AXValueGetValue(value, kind, ctypes.byref(pair)):
            raise RuntimeError("status-item geometry has an invalid native type")
        result = [pair.first, pair.second]
        if not all(math.isfinite(number) for number in result):
            raise RuntimeError("status-item geometry is not finite")
        return result
    finally:
        cf.CFRelease(value)


def _children(native: dict, item):
    value = native["copy_attribute"](item, "AXChildren")
    try:
        children = native["array_items"](value)
        if len(children) > 128:
            raise RuntimeError("status-item children exceed the native read bound")
        return [native["core_foundation"].CFRetain(child) for child in children]
    finally:
        if value:
            native["core_foundation"].CFRelease(value)


class _MenuPress:
    """One menu-tracking AXPress, with its own retained native reference."""

    def __init__(self, native: dict, item) -> None:
        self.native = native
        self.done = threading.Event()
        self.error = None
        owned = native["core_foundation"].CFRetain(item)

        def press():
            try:
                native["perform_action"](owned, "AXPress")
            except BaseException as error:
                self.error = error
            finally:
                native["core_foundation"].CFRelease(owned)
                self.done.set()

        self.thread = threading.Thread(target=press, daemon=True)
        try:
            self.thread.start()
        except BaseException:
            native["core_foundation"].CFRelease(owned)
            raise

    def check(self) -> None:
        if self.done.is_set() and self.error is not None:
            raise self.error

    def finish(self) -> None:
        self.thread.join(max(0, self.native["reads"].deadline - time.monotonic()))
        if not self.done.is_set():
            raise RuntimeError("status-item opening action did not finish within its deadline")
        self.check()


def status_item(native: dict, pid: int, help_text: str, menu_title: str = "") -> dict:
    """Resolve the current AXExtrasMenuBar, never System Events' cached tree."""
    cf = native["core_foundation"]
    app = native["application_services"].AXUIElementCreateApplication(pid)
    retained = []
    opening = None
    try:
        bar = native["copy_attribute"](app, "AXExtrasMenuBar", required=True)
        retained.append(bar)
        items = _children(native, bar)
        retained.extend(items)
        matches = [item for item in items
                   if native["copied_text"](item, "AXHelp") == help_text]
        if len(matches) != 1:
            raise RuntimeError("status-item identity is absent or ambiguous")
        item = matches[0]
        if native["copied_text"](item, "AXRole") != "AXMenuBarItem":
            raise RuntimeError("status-item has an invalid native role")
        if menu_title:
            # AppKit tracks an opened menu synchronously until selection.
            # Observe that same one-shot action while it is in flight; waiting
            # for its reply first prevents the selection that ends tracking.
            opening = _MenuPress(native, item)
        while True:
            if opening:
                # Each fresh menu scan shares its read cap, while opening
                # retains the original total action deadline.
                native["reads"].begin_observation()
                opening.check()
            menus = _children(native, item)
            retained.extend(menus)
            menus = [menu for menu in menus
                     if native["copied_text"](menu, "AXRole") == "AXMenu"]
            if len(menus) > 1:
                raise RuntimeError("status-item menu identity is ambiguous")
            # A persistently bound NSMenu exposes children even when closed.
            # Require the system's selected status item before sending input.
            if not menu_title or (menus and native["copied_boolean"](
                item, "AXSelected", required=True,
            )):
                break
            if time.monotonic() >= native["reads"].read_deadline:
                raise RuntimeError("status-item menu did not open within its deadline")
            time.sleep(0.02)
        menu_items = _children(native, menus[0]) if menus else []
        retained.extend(menu_items)
        if menu_title:
            targets = [entry for entry in menu_items
                       if native["copied_text"](entry, "AXTitle") == menu_title]
            if len(targets) != 1:
                raise RuntimeError("status-item menu action is absent or ambiguous")
            target = targets[0]
            if not native["copied_boolean"](target, "AXEnabled", required=True):
                raise RuntimeError("status-item menu action is disabled")
            opening.check()
            native["perform_action"](target, "AXPress")
            opening.finish()
            return {"pressed": True}
        return {
            "role": native["copied_text"](item, "AXRole"),
            "subrole": native["copied_text"](item, "AXSubrole"),
            "title": native["copied_text"](item, "AXTitle"),
            "help": native["copied_text"](item, "AXHelp"),
            "position": _geometry(native, item, "AXPosition", 1),
            "size": _geometry(native, item, "AXSize", 2),
            "menuItems": [title for entry in menu_items
                          if (title := native["copied_text"](entry, "AXTitle"))],
        }
    finally:
        if opening:
            opening.thread.join(max(0, native["reads"].deadline - time.monotonic()))
        for value in reversed(retained):
            cf.CFRelease(value)
        cf.CFRelease(app)
