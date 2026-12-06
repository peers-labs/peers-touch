"""Native probe failures preserve their origin without private AX values."""

import ast
from contextlib import redirect_stdout
import ctypes
import io
import json
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from tooling.acceptance.core import BlockedError
from tooling.acceptance.core.errors import DriverError
from tooling.acceptance.core.resource_diagnostic import ResourceDiagnostic
from tooling.acceptance.drivers.native.base import NativeOperatorObservation
from tooling.acceptance.drivers.native.macos_ax import (
    AXAttributeNoValue, AXReadSession, NativeAXReadUnavailable,
)
from tooling.acceptance.drivers.native.macos import (
    MacOSNativeDesktopAdapter, _FILE_CHOOSER_SELECTION_PROBE,
    _NATIVE_AX_SUPPORT, _NATIVE_OBSERVATION_BODY, _NATIVE_OBSERVATION_PROBE,
)


def shared_reads(ax, cf, clock):
    session = object.__new__(AXReadSession)
    session.ax, session.cf = ax, cf
    session.deadline = clock.monotonic() + 2.5
    session.read_budget_seconds = 1.5
    session.read_deadline = clock.monotonic() + 1.5
    session.string = lambda name: name

    def invoke(method, *args, **kwargs):
        with patch("tooling.acceptance.drivers.native.macos_ax.time", clock):
            return getattr(session, method)(*args, **kwargs)

    return SimpleNamespace(
        copy_attribute=lambda *a, **kw: invoke("copy_attribute", *a, **kw),
        copy_attribute_or_no_value=lambda *a, **kw: invoke("copy_attribute_or_no_value", *a, **kw),
        window_is_focused=lambda *a, **kw: invoke("window_is_focused", *a, **kw),
        begin_observation=lambda: invoke("begin_observation"),
    )


def control_probe(replies=None, *, started=0.0):
    """Run actual AX decoding and observation with a controlled OS boundary."""
    clock = SimpleNamespace(now=started)
    clock.monotonic = lambda: clock.now
    clock.sleep = lambda seconds: setattr(clock, "now", clock.now + seconds)
    reads, releases, timeouts, applications = [], [], {}, []
    defaults = {
        "AXFocusedUIElement": (0, 23, 0.0),
        "AXWindows": (0, 22, 0.0),
        "AXSheets": (-25205, 0, 0.0),
    }
    defaults.update(replies or {})

    def native_id(element):
        return element.value if isinstance(element, ctypes.c_void_p) else element

    def read_attribute(element, name, output):
        status, value, elapsed = defaults.get(name, (0, 44, 0.0))
        reads.append((name, clock.now, timeouts.get(native_id(element), timeouts.get(42))))
        clock.now += elapsed
        output._obj.value = value
        return status

    def decode_string(value, buffer, size, encoding):
        buffer.value = b"AXTextArea"
        return True

    def create_application(pid):
        applications.append(pid)
        return 42

    namespace = {
        "ctypes": ctypes, "CFRef": ctypes.c_void_p, "UTF8": 0x08000100,
        "time": clock, "create_string": lambda name: name,
        "frontmost_pid": lambda: 41,
        "pointer_location": lambda: {"x": 100.0, "y": 200.0},
        "applications": applications,
        "application_services": SimpleNamespace(
            AXUIElementCreateApplication=create_application,
            AXUIElementSetMessagingTimeout=lambda element, seconds: (
                timeouts.__setitem__(native_id(element), seconds) or 0
            ),
            AXUIElementCopyAttributeValue=read_attribute,
        ),
        "core_foundation": SimpleNamespace(
            CFEqual=lambda left, right: native_id(left) == native_id(right),
            CFRelease=lambda item: releases.append(
                item.value if isinstance(item, ctypes.c_void_p) else item,
            ),
            CFGetTypeID=lambda item: 2 if item.value == 22 else 1,
            CFStringGetTypeID=lambda: 1, CFBooleanGetTypeID=lambda: 1,
            CFBooleanGetValue=lambda item: True,
            CFArrayGetTypeID=lambda: 2, CFArrayGetCount=lambda item: 1,
            CFArrayGetValueAtIndex=lambda item, index: 33,
            CFStringGetLength=lambda item: 10,
            CFStringGetMaximumSizeForEncoding=lambda *args: 40,
            CFStringGetCString=decode_string,
        ),
        "NativeAXReadUnavailable": NativeAXReadUnavailable,
        "AXAttributeNoValue": AXAttributeNoValue,
    }
    namespace["reads"] = shared_reads(
        namespace["application_services"], namespace["core_foundation"], clock,
    )
    names = {
        "copy_attribute_result", "copy_attribute", "decode_text", "array_items",
        "copied_text", "copied_boolean", "read_control", "NativeAXReadUnavailable",
    }
    selected = ast.Module(
        body=[
            node for node in ast.parse(_NATIVE_AX_SUPPORT).body
            if getattr(node, "name", "") in names
        ],
        type_ignores=[],
    )
    exec(compile(selected, "<native-ax-support>", "exec"), namespace)
    exec(_NATIVE_OBSERVATION_BODY, namespace)
    return namespace, reads, releases


class ControlWindowOwnershipTests(unittest.TestCase):
    def test_actual_control_reader_checks_window_identity_and_releases_the_copy(self):
        for status, window, expected in (
            (0, 46, True), (0, 45, False), (-25212, 0, False), (-25205, 0, False),
        ):
            with self.subTest(status=status, window=window):
                probe, reads, releases = control_probe({
                    "AXFocusedWindow": (0, 46, 0.0), "AXWindow": (status, window, 0.0),
                })
                result = probe["read_control"](41, deadline=1.0)
                self.assertEqual(result["controlWindowMatchesFocused"], expected)
                self.assertEqual(sum(name == "AXWindow" for name, *_ in reads), 1)
                self.assertEqual(releases.count(window), 3 if window == 46 else bool(window))

    def test_control_window_refusal_and_late_reply_remain_failed_reads(self):
        for status, window, elapsed in ((-25200, 45, 0.0), (0, 45, 1.1)):
            with self.subTest(status=status, elapsed=elapsed):
                probe, reads, releases = control_probe({"AXWindow": (status, window, elapsed)})
                with self.assertRaises(NativeAXReadUnavailable) as caught:
                    probe["read_control"](41, deadline=1.0)
                self.assertEqual(caught.exception.observed["axAttribute"], "AXWindow")
                self.assertEqual(caught.exception.observed["actualControlRequestPid"], 41)
                self.assertEqual(releases.count(45), sum(name == "AXWindow" for name, *_ in reads))
                self.assertEqual(releases.count(23), 1)
                self.assertEqual(releases.count(42), 1)

    def test_absent_or_untyped_relation_cannot_supply_a_match(self):
        from tooling.acceptance.drivers.native.macos_operator_probe import control_fields
        for value in (None, False, 1, "true"):
            with self.subTest(value=value):
                self.assertFalse(control_fields({
                    "controlWindowMatchesFocused": value,
                })["control_window_matches_focused"])
        self.assertFalse(control_fields({})["control_window_matches_focused"])
        self.assertTrue(control_fields({
            "controlWindowMatchesFocused": True,
        })["control_window_matches_focused"])


class NativeObservationDiagnosticTests(unittest.TestCase):
    def test_scoped_no_value_retains_exact_state_and_actual_focused_window(self):
        probe, calls, releases = control_probe({
            "AXFocusedUIElement": (-25212, 0, 0.0),
            "AXFocusedWindow": (0, 34, 0.0),
        })
        refs = []
        result = probe["read_control"](41, deadline=1.0, focus_refs=refs)
        self.assertEqual(result["focusState"], "no-value")
        self.assertEqual(result["role"], "")
        self.assertIsNone(refs[0])
        self.assertEqual(refs[1].value, 34)
        self.assertTrue(result["focusedWindow"] and result["frontmost"])
        self.assertEqual([name for name, _, _ in calls], [
            "AXFocusedUIElement", "AXFocusedWindow", "AXFrontmost", "AXMain", "AXFocusedWindow",
        ])
        self.assertEqual(releases.count(34), 1)
        probe["core_foundation"].CFRelease(refs[1])
        self.assertEqual(releases.count(34), 2)
        self.assertEqual(releases.count(42), 1)

    def test_scoped_absence_rejects_unsupported_errors_null_success_and_late_no_value(self):
        for status, value, elapsed in (
            (-25205, 0, 0.0), (-25202, 23, 0.0), (-25204, 0, 0.1),
            (0, 0, 0.0), (-25212, 23, 0.0), (-25212, 0, 1.0),
        ):
            with self.subTest(status=status, value=value, elapsed=elapsed):
                probe, calls, releases = control_probe({
                    "AXFocusedUIElement": (status, value, elapsed),
                })
                refs = []
                with self.assertRaises(NativeAXReadUnavailable) as caught:
                    probe["read_control"](41, deadline=1.0, focus_refs=refs)
                self.assertEqual(caught.exception.observed["axStatus"], status)
                self.assertEqual(caught.exception.observed["valuePresent"], bool(value))
                self.assertFalse(refs)
                self.assertTrue(all(name == "AXFocusedUIElement" for name, _, _ in calls))
                self.assertEqual(releases.count(42), 1)
                if value:
                    self.assertEqual(releases.count(value), 1)

    def test_focus_window_change_or_failed_recheck_cannot_report_focused(self):
        for status, second_window in ((0, 35), (-25202, 35), (0, 0)):
            with self.subTest(status=status, second_window=second_window):
                probe, _, releases = control_probe({
                    "AXFocusedWindow": (0, 34, 0.0),
                })
                original = probe["application_services"].AXUIElementCopyAttributeValue
                samples = 0

                def copy(element, name, output):
                    nonlocal samples
                    result = original(element, name, output)
                    if name == "AXFocusedWindow":
                        samples += 1
                        if samples == 2:
                            output._obj.value = second_window
                            return status
                    return result

                probe["application_services"].AXUIElementCopyAttributeValue = copy
                refs = []
                if status != 0 or second_window == 0:
                    with self.assertRaises(NativeAXReadUnavailable) as caught:
                        probe["read_control"](41, deadline=1.0, focus_refs=refs)
                    self.assertEqual(caught.exception.observed["axAttribute"], "AXFocusedWindow")
                    self.assertEqual(caught.exception.observed["axStatus"], status)
                    self.assertFalse(refs)
                else:
                    result = probe["read_control"](41, deadline=1.0, focus_refs=refs)
                    self.assertFalse(result["focusedWindow"])
                    for ref in refs:
                        probe["core_foundation"].CFRelease(ref)
                self.assertEqual(samples, 2)
                self.assertEqual(releases.count(34), 1)
                self.assertEqual(releases.count(35), bool(second_window))
                self.assertEqual(releases.count(42), 1)

    def test_scoped_no_value_requires_window_and_readable_boolean_flags_without_main_fallback(self):
        for attribute in ("AXFocusedWindow", "AXFrontmost", "AXMain"):
            for status, value in ((-25212, 0), (-25205, 0), (-25202, 34), (0, 0)):
                with self.subTest(attribute=attribute, status=status, value=value):
                    probe, calls, releases = control_probe({
                        "AXFocusedUIElement": (-25212, 0, 0.0),
                        "AXFocusedWindow": (0, 34, 0.0),
                        attribute: (status, value, 0.0),
                    })
                    refs = []
                    with self.assertRaises(NativeAXReadUnavailable) as caught:
                        probe["read_control"](41, deadline=1.0, focus_refs=refs)
                    self.assertEqual(caught.exception.observed["axAttribute"], attribute)
                    self.assertFalse(refs)
                    self.assertNotIn("AXMainWindow", [name for name, _, _ in calls])
                    self.assertEqual(releases.count(42), 1)

    def test_scoped_no_value_rejects_non_boolean_identity_flags_and_releases_window(self):
        for attribute in ("AXFrontmost", "AXMain"):
            with self.subTest(attribute=attribute):
                probe, _, releases = control_probe({
                    "AXFocusedUIElement": (-25212, 0, 0.0),
                    "AXFocusedWindow": (0, 34, 0.0),
                    attribute: (0, 45, 0.0),
                })
                probe["core_foundation"].CFGetTypeID = lambda value: 7 if value.value == 45 else 1
                refs = []
                with self.assertRaises(NativeAXReadUnavailable) as caught:
                    probe["read_control"](41, deadline=1.0, focus_refs=refs)
                self.assertEqual(caught.exception.observed["axAttribute"], attribute)
                self.assertFalse(refs)
                self.assertEqual(releases.count(45), 1)
                self.assertEqual(releases.count(34), 1)
                self.assertEqual(releases.count(42), 1)

    def test_panel_lookup_returns_the_sheet_without_traversing_its_webview_sibling(self) -> None:
        support = ast.Module(body=[
            node for node in ast.parse(_NATIVE_AX_SUPPORT).body
            if getattr(node, "name", "") in {
                "find_path", "release_path", "open_panel", "NativeAXWindowsUnavailable",
            }
        ], type_ignores=[])
        for default_button, refusal in ((True, False), (False, False), (True, True)):
            with self.subTest(default_button=default_button, refusal=refusal):
                windows, sheets = [1], [3]
                arrays, retained, released, calls = [], [], [], []
                failure = NativeAXReadUnavailable("AXSheets", -25202, False, 0.01)

                class NativeArray(list):
                    def __bool__(self):
                        return True

                def attribute(element, name, **kwargs):
                    calls.append((element, name))
                    if name == "AXWindows":
                        return windows
                    if name == "AXSheets":
                        if refusal:
                            raise failure
                        return sheets if element == 1 else None
                    if name == "AXDefaultButton":
                        return 4 if default_button else None
                    self.assertEqual(name, "AXChildren")
                    if element in (1, 2):
                        raise NativeAXReadUnavailable(name, -25202, False, 0.01)
                    children = NativeArray({3: [4, 5], 4: [], 5: []}[element])
                    arrays.append(children)
                    return children

                def retain(value):
                    retained.append(value)
                    return value

                namespace = {
                    "time": SimpleNamespace(monotonic=lambda: 0.0),
                    "copy_attribute": attribute,
                    "copied_text": lambda element, name: "OKButton" if element == 4 else "",
                    "reads": SimpleNamespace(begin_observation=lambda: None),
                    "NativeAXReadUnavailable": NativeAXReadUnavailable,
                    "array_items": lambda value: value or [],
                    "core_foundation": SimpleNamespace(CFRetain=retain, CFRelease=released.append),
                }
                exec(compile(support, "<native-sheet-panel-lookup>", "exec"), namespace)
                if refusal:
                    with self.assertRaises(NativeAXReadUnavailable) as caught:
                        namespace["open_panel"](42)
                    self.assertIs(caught.exception, failure)
                else:
                    panel = namespace["open_panel"](42)
                    self.assertEqual(panel, 3)
                    namespace["core_foundation"].CFRelease(panel)
                    self.assertNotIn((1, "AXChildren"), calls)
                    self.assertNotIn((2, "AXChildren"), calls)
                expected_arrays = [windows, *([] if refusal else [sheets]), *arrays]
                self.assertEqual(
                    sorted(id(value) for value in released if isinstance(value, list)),
                    sorted(id(value) for value in expected_arrays),
                )
                # Default-button reads own a copied reference in addition to
                # references explicitly retained by the path finder.
                copied_buttons = sum(name == "AXDefaultButton" for _, name in calls) if default_button else 0
                self.assertEqual(
                    sorted(value for value in released if isinstance(value, int)),
                    sorted([*retained, *([4] * copied_buttons)]),
                )

    def test_panel_default_button_uses_actual_reader_with_original_budget(self) -> None:
        names = {"find_path", "release_path", "open_panel", "NativeAXWindowsUnavailable"}
        support = ast.Module(body=[
            node for node in ast.parse(_NATIVE_AX_SUPPORT).body
            if getattr(node, "name", "") in names
        ], type_ignores=[])
        for scenario in ("wide-tree", "unsupported", "wrong-button", "refusal", "late"):
            with self.subTest(scenario=scenario):
                clock = SimpleNamespace(now=0.1)
                clock.monotonic = lambda: clock.now
                clock.sleep = lambda seconds: setattr(clock, "now", clock.now + seconds)
                arrays = {101: [1], 102: list(range(2, 42)), 103: [42]}
                values = {201: "", 202: "OKButton", 203: "OtherButton"}
                children = {1: 102, 2: 103} if scenario == "wide-tree" else {1: 103}
                calls, releases, retained = [], [], []

                def reference(value):
                    return value.value if isinstance(value, ctypes.c_void_p) else value

                def copy(element, name, output):
                    element = reference(element)
                    calls.append((element, name))
                    clock.now += 0.05
                    status, value = -25205, 0
                    if name == "AXWindows":
                        self.assertEqual(element, 50)
                        status, value = 0, 101
                    elif name == "AXDefaultButton":
                        self.assertEqual(element, 1)
                        status, value = {
                            "wide-tree": (0, 42), "unsupported": (-25212, 0),
                            "wrong-button": (0, 43), "refusal": (-25202, 43),
                            "late": (0, 42),
                        }[scenario]
                        if scenario == "late":
                            clock.now = 1.6
                    elif name == "AXIdentifier":
                        status, value = 0, 202 if element == 42 else 203 if element == 43 else 201
                    elif name == "AXChildren" and element in children:
                        status, value = 0, children[element]
                    output._obj.value = value
                    return status

                cf = SimpleNamespace(CFRelease=lambda value: releases.append(reference(value)))
                ax = SimpleNamespace(
                    AXUIElementSetMessagingTimeout=lambda *_: 0,
                    AXUIElementCopyAttributeValue=copy,
                )
                session = object.__new__(AXReadSession)
                session.ax, session.cf = ax, cf
                session.deadline, session.read_budget_seconds = 3.0, 1.5
                session.read_deadline = 1.6
                session.string = lambda name: name

                def text(element, name):
                    value = session.copy_attribute(element, name)
                    try:
                        return values[reference(value)] if value else ""
                    finally:
                        if value:
                            cf.CFRelease(value)

                def retain(value):
                    value = reference(value)
                    retained.append(value)
                    return value

                cf.CFRetain = retain
                namespace = {
                    "time": clock, "reads": session, "copy_attribute": session.copy_attribute,
                    "copied_text": text, "NativeAXReadUnavailable": NativeAXReadUnavailable,
                    "array_items": lambda value: arrays[reference(value)] if value else [],
                    "core_foundation": cf,
                }
                exec(compile(support, "<native-panel-default-button>", "exec"), namespace)
                with patch("tooling.acceptance.drivers.native.macos_ax.time", clock):
                    if scenario in ("refusal", "late"):
                        with self.assertRaises(NativeAXReadUnavailable) as caught:
                            namespace["open_panel"](50)
                        observed = caught.exception.observed
                        self.assertEqual(observed["axAttribute"], "AXDefaultButton")
                        self.assertEqual(observed["axStatus"], -25202 if scenario == "refusal" else 0)
                        self.assertEqual(observed["focusDeadlineExceeded"], scenario == "late")
                        self.assertEqual(observed["selectorLookupPhase"], "default-button")
                        self.assertEqual(observed["selectorRootKind"], "window")
                        self.assertEqual(observed["selectorRootIndex"], 0)
                        self.assertEqual(releases.count(43 if scenario == "refusal" else 42), 1)
                    else:
                        panel = namespace["open_panel"](50)
                        self.assertEqual(panel, 1)
                        cf.CFRelease(panel)
                        self.assertLess(clock.now, session.read_deadline)
                        if scenario == "wide-tree":
                            self.assertFalse(any(name == "AXChildren" for _, name in calls))
                            self.assertEqual(releases.count(42), 1)
                        else:
                            self.assertIn((1, "AXChildren"), calls)
                            if scenario == "wrong-button":
                                self.assertEqual(releases.count(43), 1)
                self.assertEqual(session.deadline, 3.0)
                self.assertEqual(session.read_deadline, 1.6)
                self.assertEqual(releases.count(101), 1)
                self.assertEqual(releases.count(1), retained.count(1))

    def test_panel_lookup_finds_shallow_controls_before_file_list_descendants(self) -> None:
        names = {"find_path", "release_path", "open_panel"}
        support = ast.Module(body=[
            node for node in ast.parse(_NATIVE_AX_SUPPORT).body
            if getattr(node, "name", "") in names
        ], type_ignores=[])
        for scenario in ("direct-panel", "shallow-button", "absent", "unreadable", "predicate-error"):
            with self.subTest(scenario=scenario):
                tree = {1: [2], 2: [3, 4], 3: [5], 4: [], 5: [6],
                        6: [7], 7: [8], 8: []}
                arrays, released, retained, reads = [], [], [], []
                failure = RuntimeError("original native refusal")
                windows = [1]

                class NativeArray(list):
                    def __bool__(self):
                        return True

                def children(element, name, **kwargs):
                    if name == "AXWindows":
                        return windows
                    if name in ("AXDefaultButton", "AXSheets"):
                        return None
                    self.assertEqual(name, "AXChildren")
                    reads.append(element)
                    if element == 8 and scenario in ("shallow-button", "unreadable"):
                        raise failure
                    value = NativeArray(tree[element])
                    arrays.append(value)
                    return value

                def identifier(element, name):
                    self.assertEqual(name, "AXIdentifier")
                    if scenario == "predicate-error" and element == 4:
                        raise failure
                    if scenario == "direct-panel" and element == 1:
                        return "open-panel"
                    return "OKButton" if scenario == "shallow-button" and element == 4 else ""

                def retain(element):
                    retained.append(element)
                    return element

                namespace = {
                    "time": SimpleNamespace(monotonic=lambda: 0.0),
                    "copy_attribute": children, "copied_text": identifier,
                    "reads": SimpleNamespace(begin_observation=lambda: None),
                    "NativeAXReadUnavailable": NativeAXReadUnavailable,
                    "array_items": lambda value: value,
                    "core_foundation": SimpleNamespace(
                        CFRetain=retain, CFRelease=released.append,
                    ),
                }
                exec(compile(support, "<native-panel-lookup>", "exec"), namespace)
                if scenario in ("unreadable", "predicate-error"):
                    with self.assertRaises(RuntimeError) as caught:
                        namespace["open_panel"](42)
                    self.assertIs(caught.exception, failure)
                else:
                    panel = namespace["open_panel"](42)
                    self.assertEqual(
                        panel, 1 if scenario in ("direct-panel", "shallow-button") else None,
                    )
                    if panel is not None:
                        namespace["core_foundation"].CFRelease(panel)
                if scenario == "shallow-button":
                    self.assertNotIn(8, reads)
                    self.assertIn(4, retained)
                if scenario == "direct-panel":
                    self.assertEqual(reads, [])
                self.assertEqual(
                    sorted(item for item in released if isinstance(item, int)),
                    sorted(retained),
                )
                self.assertEqual(
                    sorted(id(item) for item in released if isinstance(item, list)),
                    sorted(id(item) for item in [windows, *arrays]),
                )

    def test_panel_lookup_checks_all_owner_windows_before_deeper_subtrees(self) -> None:
        names = {"find_path", "release_path", "open_panel"}
        support = ast.Module(body=[
            node for node in ast.parse(_NATIVE_AX_SUPPORT).body
            if getattr(node, "name", "") in names
        ], type_ignores=[])
        tree = {1: [3], 2: [4], 3: [5], 4: [], 5: []}
        arrays, retained, released = [], [], []
        windows = [1, 2]
        failure = RuntimeError("deeper unrelated subtree is unreadable")

        class NativeArray(list):
            def __bool__(self):
                return True

        def attribute(element, name, **kwargs):
            if name == "AXWindows":
                return windows
            if name in ("AXDefaultButton", "AXSheets"):
                return None
            self.assertEqual(name, "AXChildren")
            if element == 3:
                raise failure
            value = NativeArray(tree[element])
            arrays.append(value)
            return value

        def identifier(element, name):
            self.assertEqual(name, "AXIdentifier")
            return "OKButton" if element == 4 else ""

        def retain(element):
            retained.append(element)
            return element

        namespace = {
            "time": SimpleNamespace(monotonic=lambda: 0.0),
            "copy_attribute": attribute, "copied_text": identifier,
            "reads": SimpleNamespace(begin_observation=lambda: None),
            "NativeAXReadUnavailable": NativeAXReadUnavailable,
            "array_items": lambda value: value,
            "core_foundation": SimpleNamespace(CFRetain=retain, CFRelease=released.append),
        }
        exec(compile(support, "<native-multiwindow-panel-lookup>", "exec"), namespace)
        panel = namespace["open_panel"](42)
        self.assertEqual(panel, 2)
        namespace["core_foundation"].CFRelease(panel)
        self.assertEqual(sorted(value for value in released if isinstance(value, int)), sorted(retained))
        self.assertEqual(
            sorted(id(value) for value in released if isinstance(value, list)),
            sorted(id(value) for value in [windows, *arrays]),
        )

    def test_home_lookup_reads_only_sidebar_text_and_preserves_failures(self) -> None:
        selector = ast.parse(_FILE_CHOOSER_SELECTION_PROBE)
        predicate = next(
            node.value.args[0] for node in ast.walk(selector)
            if isinstance(node, ast.Assign)
            and any(isinstance(target, ast.Name) and target.id == "home_path"
                    for target in node.targets)
        )
        support = ast.Module(body=[
            node for node in ast.parse(_NATIVE_AX_SUPPORT).body
            if getattr(node, "name", "") in {"find_path", "release_path"}
        ], type_ignores=[])
        for sidebar, text, failed_attribute in (
            (True, "operator", None), (True, "other", None),
            (False, "operator", None), (True, "operator", "AXRole"),
            (True, "operator", "AXValue"),
        ):
            with self.subTest(sidebar=sidebar, text=text, failure=failed_attribute):
                reads, retained, released = [], [], []
                tree = {1: [2], 2: [3], 3: []}
                failure = RuntimeError("native attribute failure")

                def read_text(element, name):
                    reads.append((element, name))
                    if name == failed_attribute and element == 3:
                        raise failure
                    if name == "AXRole":
                        return {1: "AXWindow", 2: "AXOutline", 3: "AXStaticText"}[element]
                    if name == "AXDescription":
                        return "sidebar" if sidebar and element == 2 else ""
                    if name == "AXValue":
                        if element == 2 and sidebar and not failed_attribute:
                            raise RuntimeError("AXOutline value system failure")
                        return text if element == 3 else ""
                    raise AssertionError(name)

                def retain(element):
                    retained.append(element)
                    return element

                namespace = {
                    "home": SimpleNamespace(name="operator"), "copied_text": read_text,
                    "NativeAXReadUnavailable": NativeAXReadUnavailable,
                    "copy_attribute": lambda element, name: tree[element],
                    "array_items": lambda children: children,
                    "core_foundation": SimpleNamespace(
                        CFRetain=retain, CFRelease=released.append,
                    ),
                }
                exec(compile(support, "<native-ax-support>", "exec"), namespace)
                lookup = eval(compile(ast.Expression(predicate), "<home-predicate>", "eval"), namespace)
                if failed_attribute:
                    with self.assertRaises(RuntimeError) as caught:
                        namespace["find_path"](1, lookup)
                    self.assertIs(caught.exception, failure)
                    self.assertFalse(retained)
                else:
                    path = namespace["find_path"](1, lookup)
                    expected = (1, 2, 3) if sidebar and text == "operator" else None
                    self.assertEqual(path, expected)
                    self.assertEqual(retained, list(expected or ()))
                    namespace["release_path"](path)
                    self.assertEqual([item for item in released if isinstance(item, int)],
                                     list(expected or ()))
                self.assertEqual(
                    [(element, name) for element, name in reads if name == "AXValue"],
                    [(3, "AXValue")] if sidebar and failed_attribute != "AXRole" else [],
                )

    def test_tree_failure_retains_structural_position_without_native_contents(self) -> None:
        support = ast.Module(body=[
            node for node in ast.parse(_NATIVE_AX_SUPPORT).body
            if getattr(node, "name", "") == "find_path"
        ], type_ignores=[])
        for phase in ("predicate", "children"):
            with self.subTest(phase=phase):
                failure = NativeAXReadUnavailable("AXIdentifier", -25204, False, 0.5)
                released = []

                class NativeArray(list):
                    def __bool__(self):
                        return True

                def predicate(element, path):
                    if phase == "predicate" and element == 3:
                        raise failure
                    return False

                def children(element, name):
                    if phase == "children" and element == 3:
                        raise failure
                    return NativeArray({1: [2, 3], 2: [], 3: []}[element])

                namespace = {
                    "NativeAXReadUnavailable": NativeAXReadUnavailable,
                    "copy_attribute": children, "array_items": lambda value: value,
                    "core_foundation": SimpleNamespace(CFRelease=released.append),
                }
                exec(compile(support, "<native-tree-diagnostics>", "exec"), namespace)
                with self.assertRaises(NativeAXReadUnavailable) as caught:
                    namespace["find_path"](1, predicate)
                self.assertIs(caught.exception, failure)
                self.assertEqual(failure.observed["selectorTraversalPhase"], phase)
                self.assertEqual(failure.observed["selectorDepth"], 1)
                self.assertEqual(failure.observed["selectorSiblingIndex"], 1)
                self.assertEqual(failure.observed["selectorLevelWidth"], 2)
                self.assertIn([2, 3], released)
                if phase == "children":
                    self.assertIn([], released)

    def test_control_reads_distinguish_optional_absence_and_native_failure(self) -> None:
        for name, status, value in (
            ("AXFocusedUIElement", -25204, 0),
            ("AXFocusedUIElement", -25202, 23),
            ("AXFocusedUIElement", 0, 0),
            ("AXWindows", -25205, 0),
            ("AXWindows", -25212, 0),
            ("AXWindows", 0, 0),
            ("AXRole", -25204, 44),
        ):
            with self.subTest(attribute=name, status=status, value=value):
                probe, reads, releases = control_probe({name: (status, value, 0.1)})
                with self.assertRaises(RuntimeError) as caught:
                    probe["read_control"](41)
                self.assertEqual(caught.exception.observed["axAttribute"], name)
                self.assertEqual(caught.exception.observed["axStatus"], status)
                self.assertEqual(caught.exception.observed["valuePresent"], bool(value))
                elapsed = caught.exception.observed["axReadElapsedSeconds"]
                self.assertGreaterEqual(elapsed, 1.5 if status == -25204 else 0.1)
                self.assertEqual(reads[-1][0], name)
                self.assertEqual(releases.count(42), 1)
                if value:
                    self.assertGreaterEqual(releases.count(value), 1)
                self.assertEqual(caught.exception.observed["actualControlRequestPid"], 41)
        for status in (-25205, -25212):
            with self.subTest(optional_status=status):
                probe, _, releases = control_probe({
                    "AXFocusedUIElement": (status, 0, 0.0),
                })
                control = probe["read_control"](41)
                self.assertEqual(control["role"], "")
                self.assertEqual(control["windowCount"], 1)
                self.assertEqual(control["sheetCount"], 0)
                self.assertTrue(control["frontmost"])
                self.assertEqual(releases.count(22), 1)
                self.assertEqual(releases.count(42), 1)
        probe, _, releases = control_probe()
        result = probe["read_control"](41, deadline=1.0)
        self.assertEqual(result["role"], "AXTextArea")
        self.assertEqual(releases.count(23), 1)
        self.assertEqual(releases.count(22), 1)
        self.assertEqual(releases.count(42), 1)

    def test_operator_window_identity_does_not_depend_on_window_enumeration(self) -> None:
        states = []
        for windows in ((33, 34), (34, 33)):
            with self.subTest(windows=windows):
                probe, _, releases = control_probe({
                    "AXFocusedWindow": (0, 34, 0.0),
                })
                cf = probe["core_foundation"]
                cf.CFArrayGetCount = lambda value: len(windows)
                cf.CFArrayGetValueAtIndex = lambda value, index: windows[index]
                probe["copied_boolean"] = lambda element, name, **kwargs: (
                    name == "AXFrontmost"
                    or (element.value if isinstance(element, ctypes.c_void_p) else element) == 34
                )
                refs = []
                control = probe["read_control"](41, deadline=1.0, focus_refs=refs)
                self.assertTrue(control["mainWindow"])
                self.assertTrue(control["focusedWindow"])
                states.append((control, [ref.value for ref in refs]))
                self.assertEqual(releases.count(34), 1)
                for ref in refs:
                    cf.CFRelease(ref)
                self.assertEqual(releases.count(34), 2)
                self.assertEqual(releases.count(22), 0)
                self.assertEqual(releases.count(42), 1)
        self.assertEqual(len(states), 2)
        self.assertEqual(states[0], states[1])

    def test_scoped_focus_reads_only_object_identity_within_original_deadline(self) -> None:
        identity = (
            "AXFocusedUIElement", "AXFocusedWindow", "AXRole", "AXSubrole",
            "AXFrontmost", "AXMain", "AXFocusedWindow",
        )
        incidental = ("AXWindows", "AXSheets", "AXTitle", "AXValue")
        for attribute in incidental:
            with self.subTest(unavailable_attribute=attribute):
                probe, reads, releases = control_probe({
                    attribute: (-25204, 0, 0.1),
                    "AXFocusedWindow": (0, 34, 0.0),
                })
                references = []
                control = probe["read_control"](41, deadline=1.0, focus_refs=references)
                self.assertEqual(control["role"], "AXTextArea")
                self.assertEqual([ref.value for ref in references], [23, 34])
                self.assertNotIn(attribute, [name for name, _, _ in reads])
                for ref in references:
                    probe["core_foundation"].CFRelease(ref)
                self.assertEqual(releases.count(23), 1)
                self.assertEqual(releases.count(34), 2)
                self.assertEqual(releases.count(42), 1)
                full, _, _ = control_probe({attribute: (-25204, 0, 0.1)})
                with self.assertRaises(NativeAXReadUnavailable) as caught:
                    full["read_control"](41, deadline=1.0)
                self.assertEqual(caught.exception.observed["axAttribute"], attribute)

        # Two real shared-reader samples fit the same one-second deadline.
        # Slow display values and counts are unrelated to CFEqual identity.
        probe, reads, releases = control_probe({
            **{name: (0, 23 if name == "AXFocusedUIElement" else 44, 0.02)
               for name in identity},
            **{name: (0, 22 if name == "AXWindows" else 44, 0.2)
               for name in incidental},
        })
        for _ in range(2):
            references = []
            probe["read_control"](41, deadline=1.0, focus_refs=references)
            for ref in references:
                probe["core_foundation"].CFRelease(ref)
        self.assertEqual([name for name, _, _ in reads], list(identity) * 2)
        self.assertEqual(releases.count(42), 2)

    def test_scoped_focus_still_propagates_every_required_identity_failure(self) -> None:
        for attribute in (
            "AXFocusedUIElement", "AXFocusedWindow", "AXRole", "AXSubrole",
            "AXFrontmost", "AXMain",
        ):
            with self.subTest(attribute=attribute):
                probe, _, releases = control_probe({
                    attribute: (-25204, 44, 0.1),
                })
                references = []
                with self.assertRaises(NativeAXReadUnavailable) as caught:
                    probe["read_control"](41, deadline=1.0, focus_refs=references)
                self.assertEqual(caught.exception.observed["axAttribute"], attribute)
                self.assertEqual(caught.exception.observed["actualControlRequestPid"], 41)
                self.assertFalse(references)
                self.assertEqual(releases.count(42), 1)

    def test_missing_focused_window_uses_only_the_authoritative_main_window(self) -> None:
        for main_status, main_value in ((0, 34), (-25212, 0)):
            with self.subTest(main_status=main_status):
                probe, reads, releases = control_probe({
                    "AXFocusedWindow": (-25212, 0, 0.0),
                    "AXMainWindow": (main_status, main_value, 0.0),
                })
                control = probe["read_control"](41, deadline=1.0)
                self.assertEqual(control["mainWindow"], bool(main_value))
                self.assertFalse(control["focusedWindow"])
                self.assertIn("AXMainWindow", [read[0] for read in reads])
                self.assertEqual(releases.count(34), bool(main_value))
                self.assertEqual(releases.count(42), 1)

    def test_window_focus_read_failure_preserves_status_deadline_and_release(self) -> None:
        for attribute in ("AXFocusedWindow", "AXMainWindow"):
            replies = {attribute: (-25204, 34, 0.1)}
            if attribute == "AXMainWindow":
                replies["AXFocusedWindow"] = (-25212, 0, 0.0)
            with self.subTest(attribute=attribute):
                probe, reads, releases = control_probe(replies)
                with self.assertRaises(NativeAXReadUnavailable) as caught:
                    probe["read_control"](41, deadline=1.0)
                self.assertEqual(caught.exception.observed["axAttribute"], attribute)
                self.assertEqual(caught.exception.observed["actualControlRequestPid"], 41)
                self.assertTrue(caught.exception.observed["focusDeadlineExceeded"])
                self.assertEqual(reads[-1][0], attribute)
                self.assertEqual(releases.count(42), 1)
                self.assertEqual(releases.count(22), 1)
                self.assertEqual(releases.count(23), 1)
                self.assertGreaterEqual(releases.count(34), 1)

    def test_control_failure_retains_queried_pid_through_probe_and_adapter(self) -> None:
        suffix = _NATIVE_OBSERVATION_PROBE.removeprefix(
            _NATIVE_AX_SUPPORT + _NATIVE_OBSERVATION_BODY,
        )
        for mode, caller_pid, recipient_pid, name, status, value in (
            ("control", 41, 41, "AXFocusedUIElement", -25204, 0),
            ("control", 41, 41, "AXWindows", -25205, 0),
            ("control", 59, 59, "AXRole", -25204, 44),
            ("control", 41, 41, "AXFrontmost", -25202, 44),
        ):
            with self.subTest(mode=mode, pid=caller_pid, attribute=name):
                probe, reads, releases = control_probe({name: (status, value, 0.1)})
                probe.update({
                    "sys": SimpleNamespace(
                        argv=["probe", mode, str(caller_pid), "1.0", "0.05"],
                    ),
                    "json": json,
                    "NativeAXWindowsUnavailable": type(
                        "NativeAXWindowsUnavailable", (RuntimeError,), {},
                    ),
                })
                output = io.StringIO()
                with redirect_stdout(output):
                    exec(suffix, probe)
                payload = json.loads(output.getvalue())
                observed = payload["error"]["observed"]
                self.assertEqual(observed["errorType"], "NativeAXReadUnavailable")
                self.assertEqual(observed["failureFunction"], "copy_attribute")
                self.assertIsInstance(observed["failureLine"], int)
                self.assertEqual(observed["axAttribute"], name)
                self.assertEqual(observed["axStatus"], status)
                self.assertEqual(observed["valuePresent"], bool(value))
                self.assertGreaterEqual(
                    observed["axReadElapsedSeconds"], 1.0 if status == -25204 else 0.1,
                )
                self.assertEqual(observed["focusDeadlineExceeded"], status == -25204)
                self.assertEqual(probe["applications"], [recipient_pid])
                self.assertEqual(reads[-1][0], name)
                self.assertEqual(releases.count(42), 1)
                self.assertEqual(set(observed), {
                    "errorType", "failureFunction", "failureLine", "axAttribute",
                    "axStatus", "valuePresent", "axReadElapsedSeconds",
                    "focusDeadlineExceeded", "actualControlRequestPid",
                })
                self.assertEqual(observed["actualControlRequestPid"], recipient_pid)
                with patch(
                    "tooling.acceptance.drivers.native.macos.subprocess.run",
                    return_value=SimpleNamespace(stdout=output.getvalue()),
                ) as run:
                    with self.assertRaises(BlockedError) as caught:
                        MacOSNativeDesktopAdapter._native_observation(mode, caller_pid)
                check = caught.exception.diagnostic.to_dict()["resourceChecks"][0]
                self.assertEqual(check["expected"]["processId"], caller_pid)
                self.assertEqual(
                    check["observed"],
                    {**observed, "adapterErrorType": "ValueError", "returnCode": None},
                )
                self.assertEqual(run.call_args.args[0][3:5], (mode, str(caller_pid)))
                self.assertEqual(run.call_args.kwargs["timeout"], 3.0)
        for started, elapsed, expected_status, expected_present, expected_reads in (
            (1.0, 0.0, None, False, []),
            (0.0, 1.0, 0, True, ["AXFocusedUIElement"]),
        ):
            with self.subTest(started=started, elapsed=elapsed):
                probe, reads, releases = control_probe(
                    {"AXFocusedUIElement": (0, 23, elapsed)}, started=started,
                )
                with self.assertRaises(probe["NativeAXReadUnavailable"]) as caught:
                    probe["read_control"](59, deadline=1.0)
                observed = caught.exception.observed
                self.assertEqual(observed["axStatus"], expected_status)
                self.assertEqual(observed["valuePresent"], expected_present)
                self.assertEqual(observed["axReadElapsedSeconds"], elapsed)
                self.assertTrue(observed["focusDeadlineExceeded"])
                self.assertEqual([item[0] for item in reads], expected_reads)
                self.assertEqual(probe["applications"], [59])
                self.assertEqual(releases.count(42), 1)
                self.assertEqual(releases.count(23), bool(expected_reads))
                self.assertEqual(observed["actualControlRequestPid"], 59)

    def test_operator_attribute_reads_consume_one_deadline(self) -> None:
        for started, replies, expected_reads, expected_limits in (
            (1.0, {}, [], []),
            (0.0, {"AXFocusedUIElement": (0, 23, 1.1)},
             ["AXFocusedUIElement"], [0.5]),
            (0.0, {
                "AXFocusedUIElement": (0, 23, 0.35),
                "AXFocusedWindow": (0, 34, 0.35),
                "AXRole": (0, 44, 0.31),
            }, ["AXFocusedUIElement", "AXFocusedWindow", "AXRole"], [0.5, 0.5, 0.3]),
        ):
            with self.subTest(started=started, replies=replies):
                probe, reads, releases = control_probe(replies, started=started)
                with self.assertRaises(Exception):
                    probe["read_control"](41, deadline=1.0, focus_refs=[])
                self.assertEqual([item[0] for item in reads], expected_reads)
                for actual, expected in zip(reads, expected_limits):
                    self.assertAlmostEqual(actual[2], expected)
                    self.assertLess(actual[1], 1.0)
                self.assertEqual(releases.count(23), bool(expected_reads))
                self.assertEqual(releases.count(34), len(expected_reads) == 3)

    def test_actual_ax_window_read_preserves_status_and_releases_ownership(self) -> None:
        tree = ast.parse(_NATIVE_AX_SUPPORT)
        names = {
            "copy_attribute_result", "copy_attribute",
            "NativeAXWindowsUnavailable", "NativeAXReadUnavailable", "open_panel",
        }
        selected = ast.Module(
            body=[node for node in tree.body if getattr(node, "name", "") in names],
            type_ignores=[],
        )
        for status, value, windows, identifier, expected in (
            (-25204, 0, [], "", "failure"),
            (-25202, 22, [], "", "failure"),
            (0, 0, [], "", "failure"),
            (0, 22, [], "", "failure"),
            (0, 22, [33], "", "absent"),
            (0, 22, [33], "open-panel", "present"),
        ):
            with self.subTest(status=status, value=value, expected=expected):
                namespace, _, released = control_probe({
                    "AXWindows": (status, value, 0.1),
                    "AXDefaultButton": (-25212, 0, 0.0),
                    "AXSheets": (-25212, 0, 0.0),
                })
                namespace.update({
                    "array_items": lambda item: windows,
                    "copied_text": lambda item, name: identifier,
                    "find_path": lambda element, predicate, *, roots: (
                        (roots[0],) if predicate(roots[0], (roots[0],)) else None
                    ),
                    "release_path": lambda path: [
                        namespace["core_foundation"].CFRelease(item) for item in path
                    ],
                })
                namespace["core_foundation"].CFRetain = lambda item: item
                exec(compile(selected, "<native-ax-support>", "exec"), namespace)
                if expected == "failure":
                    with self.assertRaises(namespace["NativeAXWindowsUnavailable"]) as caught:
                        namespace["open_panel"](42)
                    observed = caught.exception.observed
                    self.assertEqual(observed["axStatus"], status)
                    self.assertEqual(observed["valuePresent"], bool(value))
                    self.assertEqual(
                        observed["ownerWindowCount"], 0 if status == 0 and value else None,
                    )
                    self.assertGreaterEqual(observed["axReadElapsedSeconds"], 0.1)
                else:
                    panel = namespace["open_panel"](42)
                    self.assertEqual(panel, 33 if expected == "present" else None)
                self.assertGreaterEqual(released.count(22), bool(value))
                released.clear()
                namespace["reads"].begin_observation()
                if status == 0 and value:
                    copied = namespace["copy_attribute"](42, "AXWindows", required=True)
                    self.assertEqual(copied.value, value)
                else:
                    with self.assertRaises(namespace["NativeAXReadUnavailable"]):
                        namespace["copy_attribute"](42, "AXWindows", required=True)
                self.assertGreaterEqual(
                    released.count(22), bool(status != 0 and value),
                )

    def test_chooser_failure_retains_original_phase_and_stays_sticky(self) -> None:
        for phase, kind in (
            ("chooser-before", "diagnostic"),
            ("chooser-open", "diagnostic"),
            ("chooser-selected", "diagnostic"),
            ("chooser-open", "blocked"),
            ("chooser-selected", "driver"),
        ):
            with self.subTest(phase=phase, kind=kind):
                diagnostic = ResourceDiagnostic(
                    owner="macos-native-driver", recovery_action="Repair exact-PID read",
                    resource_checks=[
                        {"resource": "native-file-chooser", "state": "OBSERVED",
                         "expected": {"processId": 42},
                         "observed": {"axStatus": -25204, "axReadElapsedSeconds": 1.25}},
                        {"resource": "native-selection", "state": "NOT_EVALUATED",
                         "expected": {"selected": True}, "reason": "Panel read failed"},
                    ],
                )
                original = diagnostic.to_dict()
                error = (
                    DriverError("Native read failed") if kind == "driver"
                    else BlockedError(
                        "Native read failed", "native-file-chooser",
                        diagnostic=diagnostic if kind == "diagnostic" else None,
                    )
                )
                reads = []

                def read_panel(pid):
                    reads.append(pid)
                    raise error

                observation = NativeOperatorObservation(SimpleNamespace(
                    snapshot_operator_state=lambda: {},
                    snapshot_operator_and_file_chooser=read_panel,
                ))
                for current_phase in (phase, "later-phase"):
                    with self.assertRaises(type(error)) as caught:
                        observation.file_chooser(
                            current_phase, target_process_id=42, present=True,
                        )
                    self.assertIs(caught.exception, error)
                self.assertEqual(reads, [42])
                self.assertEqual(diagnostic.to_dict(), original)
                if kind == "diagnostic":
                    expected = diagnostic.to_dict()
                    expected["resourceChecks"][0]["observed"]["observationPhase"] = phase
                    self.assertEqual(error.diagnostic.to_dict(), expected)

    def test_adapter_preserves_probe_error_and_failure_site(self) -> None:
        payload = {
            "error": {
                "reason": "macOS native observation failed",
                "expected": {},
                "observed": {
                    "errorType": "RuntimeError",
                    "failureFunction": "open_panel",
                    "failureLine": 123,
                },
            },
        }
        with patch(
            "tooling.acceptance.drivers.native.macos.subprocess.run",
            return_value=SimpleNamespace(stdout=json.dumps(payload)),
        ) as run:
            with self.assertRaises(BlockedError) as caught:
                MacOSNativeDesktopAdapter._native_observation("panel", 42)
        check = caught.exception.diagnostic.to_dict()["resourceChecks"][0]
        self.assertEqual(check["observed"]["errorType"], "RuntimeError")
        self.assertEqual(check["observed"]["adapterErrorType"], "ValueError")
        self.assertEqual(check["observed"]["failureFunction"], "open_panel")
        self.assertEqual(check["observed"]["failureLine"], 123)
        self.assertEqual(check["expected"]["processId"], 42)
        self.assertEqual(run.call_args.kwargs["timeout"], 3.0)
        self.assertEqual(caught.exception.resource, "native-file-chooser")

    def test_decode_failure_remains_the_observed_origin(self) -> None:
        with patch(
            "tooling.acceptance.drivers.native.macos.subprocess.run",
            return_value=SimpleNamespace(stdout="{"),
        ):
            with self.assertRaises(BlockedError) as caught:
                MacOSNativeDesktopAdapter._native_observation("pointer", 0)
        observed = caught.exception.diagnostic.to_dict()["resourceChecks"][0]["observed"]
        self.assertEqual(observed["errorType"], "JSONDecodeError")
        self.assertEqual(observed["adapterErrorType"], "JSONDecodeError")

    def test_actual_probe_failure_wrapper_emits_code_site_without_private_text(self) -> None:
        private_text = "private AX control contents"

        def read_private_control(*args):
            raise RuntimeError(private_text)

        class ObservationFailure(Exception):
            pass

        suffix = _NATIVE_OBSERVATION_PROBE.removeprefix(
            _NATIVE_AX_SUPPORT + _NATIVE_OBSERVATION_BODY,
        )
        namespace = {
            "observe_native": read_private_control,
            "ObservationFailure": ObservationFailure,
            "NativeAXWindowsUnavailable": type("NativeAXWindowsUnavailable", (RuntimeError,), {}),
            "NativeAXReadUnavailable": type("NativeAXReadUnavailable", (RuntimeError,), {}),
            "sys": SimpleNamespace(
                argv=["probe", "operator-panel", "42", "1.0", "0.05"],
            ),
            "json": json,
        }
        output = io.StringIO()
        with redirect_stdout(output):
            exec(suffix, namespace)
        payload = json.loads(output.getvalue())
        observed = payload["error"]["observed"]
        self.assertEqual(observed["errorType"], "RuntimeError")
        self.assertEqual(observed["failureFunction"], "read_private_control")
        self.assertIsInstance(observed["failureLine"], int)
        self.assertNotIn(private_text, output.getvalue())
        self.assertNotIn("Traceback", output.getvalue())


if __name__ == "__main__":
    unittest.main()
