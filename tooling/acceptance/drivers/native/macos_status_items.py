"""Fresh, exact-process status-item reads and one-shot native menu actions."""

from __future__ import annotations

import ctypes
import math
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


def status_item(native: dict, pid: int, help_text: str, menu_title: str = "") -> dict:
    """Resolve the current AXExtrasMenuBar, never System Events' cached tree."""
    cf = native["core_foundation"]
    app = native["application_services"].AXUIElementCreateApplication(pid)
    retained = []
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
            # Each AXPress is sent once. A failed reply retains its original
            # outcome; it never authorizes another press or a global click.
            native["perform_action"](item, "AXPress")
            # The acknowledged action may consume the first tree-read phase.
            # Begin the menu read within the unchanged operation deadline.
            native["reads"].begin_observation()
        while True:
            menus = _children(native, item)
            retained.extend(menus)
            menus = [menu for menu in menus
                     if native["copied_text"](menu, "AXRole") == "AXMenu"]
            if len(menus) > 1:
                raise RuntimeError("status-item menu identity is ambiguous")
            if menus or not menu_title:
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
            native["perform_action"](target, "AXPress")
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
        for value in reversed(retained):
            cf.CFRelease(value)
        cf.CFRelease(app)
