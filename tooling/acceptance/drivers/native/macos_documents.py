"""Bounded macOS document observations for source-bound file actions."""

from __future__ import annotations

import json
import math
import subprocess
import sys
from pathlib import Path

from tooling.acceptance.core import GateError
from tooling.acceptance.core.errors import BlockedError, DriverError


_WINDOW_LIST_PROBE = r"""
import json
import sys
import Quartz
document_only = sys.argv[1] == "document"
windows = Quartz.CGWindowListCopyWindowInfo(
    Quartz.kCGWindowListOptionOnScreenOnly | Quartz.kCGWindowListExcludeDesktopElements,
    Quartz.kCGNullWindowID,
)
print(json.dumps([
    {"id": str(row[Quartz.kCGWindowNumber]),
     "pid": int(row[Quartz.kCGWindowOwnerPID]),
     "title": str(row.get(Quartz.kCGWindowName, ""))}
    for row in windows
    if (not document_only or int(row.get(Quartz.kCGWindowLayer, -1)) == 0)
    and float(row.get(Quartz.kCGWindowAlpha, 0)) > 0
]))
"""


_WINDOW_DOCUMENT_BODY = r"""
import Quartz
pid, window_id, operation = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3]
rows = Quartz.CGWindowListCopyWindowInfo(
    Quartz.kCGWindowListOptionOnScreenOnly | Quartz.kCGWindowListExcludeDesktopElements,
    Quartz.kCGNullWindowID,
)
rows = [row for row in rows if int(row[Quartz.kCGWindowNumber]) == window_id
        and int(row[Quartz.kCGWindowOwnerPID]) == pid]
if len(rows) != 1 or not rows[0].get(Quartz.kCGWindowName):
    raise RuntimeError("document window identity is absent")
title = str(rows[0][Quartz.kCGWindowName])
application = application_services.AXUIElementCreateApplication(pid)
windows_value = None
try:
    windows_value = copy_attribute(application, "AXWindows", required=True)
    windows = [window for window in array_items(windows_value)
               if copied_text(window, "AXTitle") == title]
    if len(windows) != 1:
        raise RuntimeError("document AX window identity is ambiguous or absent")
    window = windows[0]
    if operation == "close":
        button = copy_attribute(window, "AXCloseButton", required=True)
        try:
            perform_action(button, "AXPress")
        finally:
            core_foundation.CFRelease(button)
        print(json.dumps({"closed": True}))
    elif operation == "read":
        texts = []
        visited = 0
        def collect(element, depth=0):
            global visited
            visited += 1
            if visited > 512 or depth > 14:
                raise RuntimeError("document AX traversal exceeded its bound")
            if copied_text(element, "AXRole") == "AXTextArea":
                value = copy_attribute(element, "AXValue", required=True)
                try:
                    if core_foundation.CFGetTypeID(value) != core_foundation.CFStringGetTypeID():
                        raise RuntimeError("document text is not a string")
                    if core_foundation.CFStringGetLength(value) > 1048576:
                        raise RuntimeError("document text exceeds its bound")
                    texts.append(decode_text(value))
                finally:
                    core_foundation.CFRelease(value)
                return
            children = copy_attribute(element, "AXChildren")
            try:
                for child in array_items(children):
                    collect(child, depth + 1)
            finally:
                if children:
                    core_foundation.CFRelease(children)
        collect(window)
        if len(texts) != 1:
            raise RuntimeError("document text area is ambiguous or absent")
        print(json.dumps({"text": texts[0]}))
    else:
        raise RuntimeError("unsupported document operation")
finally:
    if windows_value:
        core_foundation.CFRelease(windows_value)
    core_foundation.CFRelease(application)
"""


def run_native_document_probe(script: str, *arguments: str) -> object:
    """Reap each fresh observation or one-shot action within a fixed budget."""
    try:
        result = subprocess.run(
            (sys.executable, "-c", script, *arguments),
            capture_output=True, text=True, check=True, timeout=3,
        )
        return json.loads(result.stdout)
    except (OSError, subprocess.SubprocessError, ValueError) as error:
        raise DriverError("macOS document operation failed") from error


def native_document_windows(*, include_auxiliary: bool = False) -> tuple[dict, ...]:
    """Document actions use normal-tier windows; general identity reads include auxiliaries."""
    value = run_native_document_probe(
        _WINDOW_LIST_PROBE, "visible" if include_auxiliary else "document",
    )
    if not isinstance(value, list) or any(
        not isinstance(row, dict) or set(row) != {"id", "pid", "title"}
        or not isinstance(row["id"], str) or not row["id"].isdigit()
        or int(row["id"]) <= 0 or type(row["pid"]) is not int or row["pid"] <= 0
        or not isinstance(row["title"], str) for row in value
    ) or len({row["id"] for row in value}) != len(value):
        raise DriverError("macOS document windows returned an invalid identity")
    return tuple(value)

def native_window_exists(process_id: int, window_id: str) -> bool:
    """All WindowServer objects, including hidden/minimized windows."""
    if (type(process_id) is not int or process_id <= 0 or not isinstance(window_id, str)
            or not window_id.isascii() or not window_id.isdigit() or int(window_id) <= 0):
        raise DriverError("Native window ownership is invalid")
    value = run_native_document_probe(r"""
import Quartz
import sys
import json
rows = Quartz.CGWindowListCopyWindowInfo(Quartz.kCGWindowListOptionAll, Quartz.kCGNullWindowID)
if rows is None:
    raise RuntimeError("Native window lifetime observation is unavailable")
print(json.dumps(any(int(row.get(Quartz.kCGWindowOwnerPID, -1)) == int(sys.argv[1])
    and int(row.get(Quartz.kCGWindowNumber, -1)) == int(sys.argv[2]) for row in rows)))
""", str(process_id), window_id)
    if type(value) is not bool:
        raise DriverError("Native window lifetime observation is invalid")
    return value


def native_window_document(ax_support: str, window_id: str, operation: str) -> dict:
    if operation not in {"read", "close"}:
        raise DriverError("Native document operation is invalid")
    if not isinstance(window_id, str) or not window_id.isdigit() or int(window_id) <= 0:
        raise DriverError("Native window id is invalid")
    rows = [row for row in native_document_windows() if row["id"] == window_id]
    if len(rows) != 1 or not rows[0]["title"]:
        raise DriverError("Native document window is absent")
    value = run_native_document_probe(
        ax_support + _WINDOW_DOCUMENT_BODY, str(rows[0]["pid"]), window_id, operation,
    )
    if not isinstance(value, dict) or (
        operation == "read" and (set(value) != {"text"} or not isinstance(value["text"], str))
    ) or (operation == "close" and value != {"closed": True}):
        raise DriverError("macOS document operation returned an invalid result")
    return value


def run_document_script(script: str) -> str:
    result = subprocess.run(
        ("/usr/bin/osascript", "-e", script),
        capture_output=True, text=True, check=False, timeout=10,
    )
    if result.returncode:
        raise GateError("Native document observation failed")
    return result.stdout.strip()


def document_windows(pid: int) -> list[str]:
    # `exists (application process whose unix id is ...)` returns
    # errAEEventFailed (-1728) on current macOS releases even when the
    # process exists; resolve the process reference directly instead.
    value = run_document_script(f"""
        tell application "System Events"
          set targetProcess to missing value
          try
            set targetProcess to first application process whose unix id is {pid}
          end try
          if targetProcess is missing value then return ""
          set titles to name of every window of targetProcess
          set AppleScript's text item delimiters to linefeed
          return titles as text
        end tell
    """)
    return value.splitlines() if value else []


def process_document_window(pid: int, *, window_id: str | None = None) -> dict | None:
    """Read the on-screen window owned by a document process, including qlmanage."""
    if type(pid) is not int or pid <= 0:
        raise GateError("Native document process identity is invalid")
    if window_id is not None and (
        not isinstance(window_id, str) or not window_id.isascii()
        or not window_id.isdigit() or int(window_id) <= 0
    ):
        raise GateError("Native document window identity is invalid")
    probe = r"""
import json
import sys
import AppKit
import Quartz

windows = Quartz.CGWindowListCopyWindowInfo(
    Quartz.kCGWindowListOptionOnScreenOnly | Quartz.kCGWindowListExcludeDesktopElements,
    Quartz.kCGNullWindowID,
)
candidates = []
for window in windows:
    if int(window.get(Quartz.kCGWindowOwnerPID, -1)) != int(sys.argv[1]):
        continue
    if sys.argv[2] and int(window.get(Quartz.kCGWindowNumber, -1)) != int(sys.argv[2]):
        continue
    bounds = window.get(Quartz.kCGWindowBounds) or {}
    if float(window.get(Quartz.kCGWindowAlpha, 0)) <= 0:
        continue
    if float(bounds.get("Width", 0)) <= 1 or float(bounds.get("Height", 0)) <= 1:
        continue
    candidates.append({
        "processId": int(sys.argv[1]),
        "windowId": int(window[Quartz.kCGWindowNumber]),
        "x": float(bounds["X"]), "y": float(bounds["Y"]),
        "width": float(bounds["Width"]), "height": float(bounds["Height"]),
    })
if len(candidates) > 1:
    raise SystemExit("Native document window identity is ambiguous")
if candidates:
    display = Quartz.CGDisplayBounds(Quartz.CGMainDisplayID())
    candidates[0]["display"] = {
        "x": float(display.origin.x), "y": float(display.origin.y),
        "width": float(display.size.width), "height": float(display.size.height),
    }
    desktop_top = float(display.size.height)
    target = candidates[0]
    center_x = target["x"] + target["width"] / 2
    center_y = desktop_top - target["y"] - target["height"] / 2
    screens = list(AppKit.NSScreen.screens())
    def contains(screen):
        frame = screen.frame()
        return (frame.origin.x <= center_x < frame.origin.x + frame.size.width
                and frame.origin.y <= center_y < frame.origin.y + frame.size.height)
    screen = next((screen for screen in screens if contains(screen)),
                  screens[0] if screens else None)
    if screen is None:
        raise SystemExit("Native document screen observation is unavailable")
    def screen_rect(frame):
        return {
            "x": float(frame.origin.x),
            "y": desktop_top - float(frame.origin.y + frame.size.height),
            "width": float(frame.size.width), "height": float(frame.size.height),
        }
    target["screen"] = {
        "id": int(screen.deviceDescription()["NSScreenNumber"]),
        "frame": screen_rect(screen.frame()),
        "visibleFrame": screen_rect(screen.visibleFrame()),
    }
print(json.dumps(candidates[0] if candidates else None))
"""
    completed = subprocess.run(
        (sys.executable, "-c", probe, str(pid), window_id or ""),
        capture_output=True, text=True, check=False, timeout=2,
    )
    if completed.returncode:
        raise GateError(f"Native document window inspection failed: {completed.stderr.strip()}")
    value = json.loads(completed.stdout)
    if value is not None and (not isinstance(value, dict) or value.get("processId") != pid
                             or (window_id is not None and value.get("windowId") != int(window_id))):
        raise GateError("Native document window inspection returned an invalid identity")
    if value is not None:
        screen = value.get("screen")
        if not isinstance(screen, dict) or type(screen.get("id")) is not int or screen["id"] <= 0:
            raise GateError("Native document screen inspection returned an invalid identity")
        for key in ("frame", "visibleFrame"):
            frame = screen.get(key)
            if not isinstance(frame, dict) or any(
                type(frame.get(field)) not in (int, float) or not math.isfinite(frame[field])
                for field in ("x", "y", "width", "height")
            ) or frame["width"] <= 0 or frame["height"] <= 0:
                raise GateError("Native document screen inspection returned an invalid frame")
    return value


def text_editor_document(path: Path, operation: str = "read") -> str:
    commands = {
        "read": "return text of targetDocument",
        "close": "close targetDocument saving no",
        "edit": 'set text of targetDocument to "edited-by-external-application"\n'
                "save targetDocument",
    }
    return run_document_script(f"""
        tell application id "com.apple.TextEdit"
          set targetDocument to first document whose path is {json.dumps(str(path))}
          {commands[operation]}
        end tell
    """)


def text_editor_running() -> bool:
    # Direct process lookup works across macOS releases; the
    # `exists (application process whose bundle identifier is ...)`
    # predicate fails with -1728 on current System Events.
    return run_document_script("""
        tell application "System Events"
          return exists application process "TextEdit"
        end tell
    """) == "true"


def require_text_editor_default(source: Path) -> bool:
    script = """
        ObjC.import('AppKit');
        function run(args) {
            const file = $.NSURL.fileURLWithPath($(args[0]));
            const app = $.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL(file);
            if (!app) return '';
            return ObjC.unwrap($.NSBundle.bundleWithURL(app).bundleIdentifier);
        }
    """
    result = subprocess.run(
        ("/usr/bin/osascript", "-l", "JavaScript", "-e", script, str(source)),
        capture_output=True, text=True, check=True, timeout=10,
    )
    if result.stdout.strip() != "com.apple.TextEdit":
        raise BlockedError(
            reason="Native external-edit oracle requires the current text-file handler",
            resource="desktop-macos-native:default-text-application",
        )
    return text_editor_running()


def text_editor_pid() -> int:
    return int(run_document_script("""
        tell application "System Events"
          return unix id of first application process whose bundle identifier is "com.apple.TextEdit"
        end tell
    """))


def close_owned_text_editor_document(path: Path, already_running: bool) -> None:
    run_document_script(f"""
        if application id "com.apple.TextEdit" is running then
          tell application id "com.apple.TextEdit"
            set matchingDocuments to every document whose path is {json.dumps(str(path))}
            repeat with targetDocument in matchingDocuments
              close targetDocument saving no
            end repeat
            if not {str(already_running).lower()} and (count of documents) is 0 then quit
          end tell
        end if
    """)
