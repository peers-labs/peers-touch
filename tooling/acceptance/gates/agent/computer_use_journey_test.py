"""Reject substituted or foreign native-action evidence in the original Journey."""
from copy import deepcopy
from types import SimpleNamespace
import threading
import subprocess
import json
from pathlib import Path
import tempfile
import time
import unittest
from unittest.mock import Mock, patch

from tooling.acceptance.gates.agent.computer_use_journey import (
    _editor_focus_before_control, _resume_by_keyboard, _stop_turn, _verify_images,
    _verify_native_actions, _verify_stop, _observe_running_monitor,
)
from tooling.acceptance.gates.agent.native_agent_runner import JourneyError
from tooling.acceptance.drivers.native.base import (
    LocalNativeInputIdentity, NativeControlSnapshot, NativeInputIsolation, NativeInputMode, NativeKey,
    NativeOperatorObservation, NativeWindowBounds, NativeWindowSnapshot, NativeWindowStack,
)

class NativePermissionResponsibilityTests(unittest.TestCase):
    def test_permission_readback_retains_denial_and_exact_application_responsibility(self):
        from tooling.acceptance.gates.agent.computer_use_journey import _record_native_permissions
        runner = Mock()
        runner.journey_evidence = {}
        runner.runtime_binding.native_adapter.platform = "macos"
        runner.tauri_driver.process_id = 42
        runner.tauri_driver.launcher.metadata.application_identity = {
            "processId": 42, "responsibleProcessId": 42,
            "identifier": "com.peers.touch.desktop.dev2",
        }
        status = {"available": False, "reason": "COMPUTER_OS_PERMISSION_REQUIRED",
                  "macPermissions": {"accessibility": False, "screenRecording": False}}
        runner.invoke_readback_command.return_value = status
        self.assertIs(_record_native_permissions(runner), status)
        self.assertEqual(runner.journey_evidence["computerPermissions"]["macPermissions"],
                         status["macPermissions"])
        runner.invoke_readback_command.assert_called_once_with("agent_computer_use_status", {})
        runner.click_visible.assert_not_called()
        runner.tauri_driver.launcher.metadata.application_identity["responsibleProcessId"] = 99
        with self.assertRaisesRegex(JourneyError, "responsibility"):
            _record_native_permissions(runner)


class NativePermissionRequestTests(unittest.TestCase):
    def setUp(self):
        self.runner = Mock()
        self.identity = {"processId": 42, "responsibleProcessId": 42,
                         "identifier": "com.peers.touch.desktop.dev2"}
        self.runner.runtime_binding.native_adapter.platform = "macos"
        self.runner.tauri_driver.launcher.metadata.application_identity = self.identity
        self.initial = self.status(False, False)
        self.runner.journey_evidence = {
            "computerPermissions": {"application": dict(self.identity),
                                    "macPermissions": dict(self.initial["macPermissions"])}
        }
        self.runner.screenshots = {}
        self.runner.driver.get_screenshot_as_png.return_value = b"original-native-png"
        self.runner.visible_element_state.return_value = None
        self.runner.wait_visible_element.return_value = {"visible": True, "text": "OS grants"}

    def status(self, accessibility, recording):
        return {"available": accessibility and recording,
                "reason": None if accessibility and recording else "COMPUTER_OS_PERMISSION_REQUIRED",
                "sessions": [],
                "macPermissions": {"accessibility": accessibility, "screenRecording": recording,
                                   "directCaptureConsent": "not_checked"}}

    def request(self, reads):
        from tooling.acceptance.gates.agent.computer_use_journey import (
            _request_original_mac_permissions,
        )
        self.runner.invoke_readback_command.side_effect = reads
        # Observe pending and granted states without waiting for an OS in unit tests.
        def bounded_wait(predicate, *_args, **_kwargs):
            for _ in range(3):
                value = predicate()
                if value:
                    return value
            raise JourneyError("OS grant did not arrive")
        with patch("tooling.acceptance.gates.agent.computer_use_journey.wait_until",
                   side_effect=bounded_wait):
            return _request_original_mac_permissions(self.runner, self.initial)

    def test_real_ui_requests_preserve_denial_then_each_distinct_os_grant(self):
        granted = self.status(True, True)
        self.assertIs(self.request([self.initial, self.status(True, False), granted]), granted)
        self.runner.runtime_binding.native_adapter.require_exclusive_input.assert_called_once()
        actions = [call.args[0] for call in self.runner.click_visible.call_args_list]
        self.assertEqual(actions.count('[data-action-id="computer.authorize"]'), 2)
        evidence = self.runner.journey_evidence["computerPermissions"]
        self.assertEqual(evidence["macPermissions"], self.initial["macPermissions"])
        self.assertEqual([row["permission"] for row in evidence["requests"]],
                         ["accessibility", "screenRecording"])
        self.assertEqual(evidence["afterGrant"]["application"], self.identity)
        self.assertEqual(evidence["afterGrant"]["macPermissions"], granted["macPermissions"])

    def test_existing_grants_never_request_or_allocate_another_task(self):
        from tooling.acceptance.gates.agent.computer_use_journey import (
            _request_original_mac_permissions,
        )
        self.initial = self.status(True, True)
        self.assertIs(_request_original_mac_permissions(self.runner, self.initial), self.initial)
        self.runner.click_visible.assert_not_called()
        self.runner.invoke_readback_command.assert_not_called()

    def test_unchanged_denial_expires_without_replaying_the_ui_action(self):
        with self.assertRaisesRegex(JourneyError, "OS grant did not arrive"):
            self.request([self.initial] * 3)
        actions = [call.args[0] for call in self.runner.click_visible.call_args_list]
        self.assertEqual(actions.count('[data-action-id="computer.authorize"]'), 1)
        self.assertNotIn("afterGrant", self.runner.journey_evidence["computerPermissions"])

    def test_changed_application_or_new_task_cannot_supply_a_grant(self):
        for changed_identity in (True, False):
            with self.subTest(changed_identity=changed_identity):
                self.setUp()
                granted = self.status(True, True)
                if changed_identity:
                    self.runner.tauri_driver.launcher.metadata.application_identity = {
                        **self.identity, "responsibleProcessId": 99,
                    }
                else:
                    granted["sessions"] = [{"sessionRef": "foreign-task"}]
                with self.assertRaisesRegex(JourneyError, "identity changed|task appeared"):
                    self.request([granted])
                self.assertNotIn("afterGrant", self.runner.journey_evidence["computerPermissions"])


class NativeMirrorFocusTests(unittest.TestCase):
    def exercise(self, states, *, pixel_error=None):
        from tooling.acceptance.gates.agent.computer_use_journey import _open_native_mirror

        adapter = Mock()
        adapter.snapshot_operator_state.side_effect = states
        adapter.observe_operator.side_effect = lambda **kwargs: NativeOperatorObservation(adapter)
        adapter.window_ids.return_value = ["43"]
        runner = Mock()
        runner.runtime_binding.native_adapter = adapter
        runner.tauri_driver.process_id = 42
        runner.driver.execute_script.return_value = {"width": 460, "height": 420}
        facts = {"editorPid": 41}
        self.adapter, self.facts = adapter, facts
        with patch("tooling.acceptance.gates.agent.computer_use_journey.wait_until",
                   side_effect=lambda predicate, *_args, **_kw: predicate()), patch(
            "tooling.acceptance.gates.agent.computer_use_journey._mirror_window",
            return_value="mirror",
        ), patch("tooling.acceptance.gates.agent.computer_use_journey._mirror_pixels",
                 return_value={"sequence": 1}, side_effect=pixel_error), patch(
            "tooling.acceptance.gates.agent.computer_use_journey._screen",
        ):
            return _open_native_mirror(runner, facts)

    def state(self, pid=42, focus="a"):
        return {"frontmostPid": pid, "keyboardFocusSha256": focus * 64,
                "pointerX": 10, "pointerY": 20}

    def test_immediate_controller_or_editor_baseline_is_preserved_in_one_scope(self):
        for pid in (41, 42):
            with self.subTest(pid=pid):
                original = self.state(pid)
                result = self.exercise([original] * 4)
                self.assertEqual(result, ("mirror", {"sequence": 1}))
                self.assertEqual(list(self.facts["mirrorFocus"]),
                                 ["beforeMenu", "afterMenu", "afterPixels", "afterScreen"])
                self.adapter.observe_operator.assert_called_once()
                self.adapter.close_operator_observation.assert_called_once()
                self.adapter.press_status_item_menu.assert_called_once()
                self.adapter.focused_control.assert_not_called()
                self.adapter.activate_process.assert_not_called()

    def test_same_pid_with_changed_focus_and_foreign_frontmost_fail_at_each_phase(self):
        for phase in range(1, 4):
            for changed in (self.state(focus="b"), self.state(pid=99)):
                with self.subTest(phase=phase, changed=changed), self.assertRaisesRegex(
                    JourneyError, "changed immediate operator focus",
                ):
                    self.exercise([self.state()] * phase + [changed])
                self.assertEqual(len(self.facts["mirrorFocus"]), phase + 1)
                self.adapter.close_operator_observation.assert_called_once()
                self.adapter.press_status_item_menu.assert_called_once()

    def test_native_object_refusal_is_retained_without_rebaselining_or_replaying(self):
        from tooling.acceptance.core.errors import DriverError
        failure = DriverError("native operator focus changed from its frozen baseline")
        with self.assertRaises(DriverError) as observed:
            self.exercise([self.state(), failure])
        self.assertIs(observed.exception, failure)
        self.assertIn("frozen baseline", self.facts["mirrorFocus"]["afterMenu"]["error"])
        self.adapter.snapshot_operator_state.assert_has_calls([unittest.mock.call()] * 2)
        self.adapter.observe_operator.assert_called_once()
        self.adapter.close_operator_observation.assert_called_once()
        self.adapter.press_status_item_menu.assert_called_once()

    def test_pixel_failure_still_closes_original_focus_scope(self):
        with self.assertRaisesRegex(JourneyError, "foreign pixels"):
            self.exercise([self.state()] * 2, pixel_error=JourneyError("foreign pixels"))
        self.adapter.close_operator_observation.assert_called_once()
        self.assertEqual(list(self.facts["mirrorFocus"]), ["beforeMenu", "afterMenu"])

    def test_initial_ax_refusal_retains_typed_diagnostic_before_any_native_action(self):
        from tooling.acceptance.core.errors import BlockedError
        from tooling.acceptance.core.resource_diagnostic import ResourceDiagnostic

        diagnostic = ResourceDiagnostic.observed(
            owner="macos-native-driver", resource="runtime-cell-operator-focus",
            expected={"operation": "operator", "timeoutSeconds": 3},
            observed={"errorType": "NativeFocusUnavailable", "windowPresent": False},
            recovery_action="Repair the original observation.",
        )
        failure = BlockedError(reason="macOS scoped native observation failed",
                               resource="runtime-cell-operator-focus", diagnostic=diagnostic)
        with self.assertRaises(BlockedError) as observed:
            self.exercise([failure])
        self.assertIs(observed.exception, failure)
        self.assertEqual(self.facts["mirrorFocus"]["beforeMenu"]["diagnostic"], diagnostic.to_dict())
        self.adapter.press_status_item_menu.assert_not_called()
        self.adapter.observe_operator.assert_called_once()


class NativeRunningMonitorTests(unittest.TestCase):
    def test_only_native_title_during_the_same_admitted_call_establishes_running_monitor(self):
        original = {
            "sessionRef": "computer_A", "conversationId": "topic", "turnId": "turn",
            "attemptId": "attempt", "state": "running", "toolName": "computer_observe",
            "appName": "Editor", "lastAdmittedToolCallId": "call",
        }
        for title, change, expected in (
            ("观察窗口", {}, True),
            ("暂无工具运行", {}, False),
            ("观察窗口", {"lastAdmittedToolCallId": "next-call"}, False),
            ("观察窗口", {"state": "paused"}, False),
            ("观察窗口", {"attemptId": "other-attempt"}, False),
        ):
            with self.subTest(title=title, change=change):
                runner = Mock()
                runner.runtime_binding.native_adapter.platform = "macos"
                monitor = SimpleNamespace(title=title, size=(80, 24), to_dict=lambda: {"title": title})
                runner.runtime_binding.native_adapter.status_item_snapshot.return_value = monitor
                facts = {}
                with patch("tooling.acceptance.gates.agent.computer_use_journey._status",
                           side_effect=[{"sessions": [original]}, {"sessions": [{**original, **change}]}]):
                    _observe_running_monitor(runner, facts, {"turnId": "turn", "conversationId": "topic"})
                self.assertEqual(bool(facts.get("runningMenuMonitor")), expected)
                self.assertEqual(len(facts["runningMonitorObservations"]), 1)

    def test_unavailable_and_paused_resources_cannot_prove_a_running_tool(self):
        runner = Mock()
        runner.runtime_binding.native_adapter.platform = "macos"
        for state in ("paused", "unavailable", "stopped"):
            with self.subTest(state=state), patch(
                "tooling.acceptance.gates.agent.computer_use_journey._status",
                return_value={"sessions": [{"turnId": "turn", "conversationId": "topic", "state": state}]},
            ):
                facts = {}
                _observe_running_monitor(runner, facts, {"turnId": "turn", "conversationId": "topic"})
                self.assertFalse(facts.get("runningMenuMonitor"))
        runner.runtime_binding.native_adapter.status_item_snapshot.assert_not_called()


class NativeAutomaticFocusFailureTests(unittest.TestCase):
    def test_failed_focus_retains_actual_observation_without_replaying_native_actions(self):
        from tooling.acceptance.gates.agent.computer_use_journey import _control_cycle

        for focus in (
            NativeControlSnapshot(actual_frontmost_pid=7, frontmost=False,
                                  platform_role="AXButton"),
            NativeControlSnapshot(actual_frontmost_pid=42, frontmost=True,
                                  error="AXError -25211 (kAXErrorAPIDisabled)"),
        ):
            with self.subTest(focus=focus):
                runner = Mock()
                adapter = runner.runtime_binding.native_adapter
                adapter.focused_control.return_value = focus
                session = {"sessionRef": "original-session",
                           "lastAdmittedToolCallId": "original-admission"}
                facts = {"editorPid": 42}
                owner = "tooling.acceptance.gates.agent.computer_use_journey."
                with patch(owner + "_observe_running_monitor"), patch(
                    owner + "_control_window", return_value="original-controller",
                ), patch(owner + "_native_session", return_value=session), patch(
                    owner + "_expand_control",
                ) as expand:
                    with self.assertRaisesRegex(JourneyError, "stole editor focus"):
                        _control_cycle(runner, "main", facts, {"operation": {}})
                self.assertEqual(facts["automaticFocus"], focus.to_dict())
                self.assertEqual(facts["nativeSession"], session)
                adapter.focused_control.assert_called_once_with(42)
                adapter.activate_process.assert_not_called()
                runner.click_visible.assert_not_called()
                expand.assert_not_called()
                runner.driver.switch_to.window.assert_called_once_with("main")
                self.assertNotIn("finished", facts)


class NativeGeometryTimeoutTests(unittest.TestCase):
    def test_restoration_requires_exact_target_frame_closed_menu_and_native_anchor(self):
        from tooling.acceptance.gates.agent.computer_use_journey import _wrapper_restored
        baseline = {"x": 100, "y": 200, "width": 600, "height": 400,
                    "screen": {"visibleFrame": {"x": 0, "y": 30, "width": 1600, "height": 870}}}
        for target_change, rect_change, menu, expected in (
            ({}, {}, None, True),
            ({"width": 640}, {}, None, False),
            ({"y": 700}, {}, None, False),
            ({}, {"y": 700}, None, False),
            ({}, {"width": 244}, None, False),
            ({}, {}, {"visible": True}, False),
        ):
            with self.subTest(target_change=target_change, rect_change=rect_change, menu=menu):
                runner = Mock()
                runner.tauri_driver.process_id = 7
                runner.runtime_binding.native_adapter.focused_control.return_value = NativeControlSnapshot(
                    actual_frontmost_pid=7, frontmost=True, focused_window=True,
                    control_window_matches_focused=True,
                    platform_role="AXPopUpButton",
                )
                runner.visible_element_state.return_value = menu
                runner.driver.get_window_rect.return_value = {
                    "x": 100, "y": 164, "width": 64, "height": 36, **rect_change,
                }
                with patch(
                    "tooling.acceptance.gates.agent.computer_use_journey.process_document_window",
                    return_value={**baseline, **target_change},
                ):
                    self.assertEqual(_wrapper_restored(
                        runner, {"editorPid": 42, "editorWindowId": "31"}, baseline,
                    ), expected)
                runner.runtime_binding.native_adapter.change_document_window.assert_not_called()

    def test_geometry_ready_does_not_finish_pending_controller_focus_transfer(self):
        from tooling.acceptance.gates.agent.computer_use_journey import _wrapper_restored
        baseline = {"x": 100, "y": 200, "width": 600, "height": 400,
                    "screen": {"visibleFrame": {"x": 0, "y": 30, "width": 1600, "height": 870}}}
        runner = Mock()
        runner.tauri_driver.process_id = 7
        runner.visible_element_state.return_value = None
        runner.driver.get_window_rect.return_value = {"x": 100, "y": 164, "width": 64, "height": 36}
        adapter = runner.runtime_binding.native_adapter
        adapter.focused_control.side_effect = [
            NativeControlSnapshot(actual_frontmost_pid=7, frontmost=True, focused_window=True),
            NativeControlSnapshot(actual_frontmost_pid=7, frontmost=True, focused_window=True,
                                  control_window_matches_focused=True,
                                  platform_role="AXPopUpButton"),
        ]
        facts = {"editorPid": 42, "editorWindowId": "31"}
        with patch("tooling.acceptance.gates.agent.computer_use_journey.process_document_window",
                   return_value=baseline):
            self.assertFalse(_wrapper_restored(runner, facts, baseline))
            self.assertTrue(_wrapper_restored(runner, facts, baseline))
        self.assertEqual([row["platformRole"] for row in facts["targetRestorationFocus"]],
                         ["", "AXPopUpButton"])
        adapter.change_document_window.assert_not_called()
        adapter.activate_process.assert_not_called()
        adapter.observe_operator.assert_not_called()

    def test_stale_control_in_another_window_does_not_finish_restoration(self):
        from tooling.acceptance.gates.agent.computer_use_journey import _wrapper_restored
        baseline = {"x": 100, "y": 200, "width": 600, "height": 400,
                    "screen": {"visibleFrame": {"x": 0, "y": 30, "width": 1600, "height": 870}}}
        runner = Mock()
        runner.tauri_driver.process_id = 7
        runner.visible_element_state.return_value = None
        runner.driver.get_window_rect.return_value = {"x": 100, "y": 164, "width": 64, "height": 36}
        adapter = runner.runtime_binding.native_adapter
        adapter.focused_control.side_effect = [
            NativeControlSnapshot(actual_frontmost_pid=7, frontmost=True, focused_window=True,
                                  platform_role="AXPopUpButton"),
            NativeControlSnapshot(actual_frontmost_pid=7, frontmost=True, focused_window=True,
                                  control_window_matches_focused=True, platform_role="AXButton"),
        ]
        facts = {"editorPid": 42, "editorWindowId": "31"}
        with patch("tooling.acceptance.gates.agent.computer_use_journey.process_document_window",
                   return_value=baseline):
            self.assertFalse(_wrapper_restored(runner, facts, baseline))
            self.assertTrue(_wrapper_restored(runner, facts, baseline))
        self.assertEqual([row["controlWindowMatchesFocused"] for row in facts["targetRestorationFocus"]],
                         [False, True])
        adapter.activate_process.assert_not_called()
        adapter.post_key.assert_not_called()
        adapter.observe_operator.assert_not_called()

    def test_restoration_does_not_focus_an_external_operator_or_hide_failed_reads(self):
        from tooling.acceptance.gates.agent.computer_use_journey import _wrapper_restored
        baseline = {"x": 100, "y": 200, "width": 600, "height": 400,
                    "screen": {"visibleFrame": {"x": 0, "y": 30, "width": 1600, "height": 870}}}
        for focus, expected in (
            (NativeControlSnapshot(actual_frontmost_pid=42), True),
            (NativeControlSnapshot(actual_frontmost_pid=7, frontmost=False,
                                   focused_window=True, platform_role="AXPopUpButton"), False),
            (NativeControlSnapshot(actual_frontmost_pid=7, frontmost=True,
                                   focused_window=False, platform_role="AXPopUpButton"), False),
            (NativeControlSnapshot(actual_frontmost_pid=-1), None),
            (NativeControlSnapshot(error="read failed"), None),
        ):
            with self.subTest(focus=focus):
                runner = Mock()
                runner.tauri_driver.process_id = 7
                runner.visible_element_state.return_value = None
                runner.driver.get_window_rect.return_value = {
                    "x": 100, "y": 164, "width": 64, "height": 36,
                }
                adapter = runner.runtime_binding.native_adapter
                adapter.focused_control.return_value = focus
                with patch("tooling.acceptance.gates.agent.computer_use_journey.process_document_window",
                           return_value=baseline):
                    if expected is None:
                        with self.assertRaisesRegex(JourneyError, "focus readback"):
                            _wrapper_restored(runner, {"editorPid": 42, "editorWindowId": "31"}, baseline)
                    else:
                        self.assertEqual(_wrapper_restored(
                            runner, {"editorPid": 42, "editorWindowId": "31"}, baseline), expected)
                adapter.activate_process.assert_not_called()
                adapter.observe_operator.assert_not_called()

    def test_successful_geometry_waits_for_collapse_and_restoration_before_returning(self):
        from tooling.acceptance.gates.agent.computer_use_journey import _exercise_target_geometry
        baseline = {"x": 100, "y": 200, "width": 600, "height": 400,
                    "screen": {"visibleFrame": {"x": 0, "y": 30, "width": 1600, "height": 870}}}
        for restored in (True, False):
            with self.subTest(restored=restored):
                runner = Mock()
                runner.screenshots = {}
                runner.runtime_binding.native_adapter.platform = "macos"
                runner.runtime_binding.native_adapter.window_ids.return_value = ["31"]
                runner.visible_element_state.return_value = None
                runner.driver.get_window_rect.return_value = {"y": 700, "height": 36}
                runner.driver.execute_script.return_value = True
                facts = {"editorPid": 42, "editorWindowId": "31", "editorTitle": "isolated"}
                observations = []

                def complete(predicate, description, *, timeout):
                    observations.append(description)
                    if not predicate():
                        raise JourneyError(description + " did not complete")

                module = "tooling.acceptance.gates.agent.computer_use_journey."
                with patch(module + "process_document_window", return_value=baseline), patch(
                    module + "_wrapper_follows", return_value=True,
                ), patch(module + "_wrapper_restored", return_value=restored), patch(
                    module + "_wrapper_geometry",
                ) as geometry, patch(module + "_expand_control"), patch(module + "_screen"), patch(
                    module + "native_window_exists", return_value=True,
                ), patch(module + "wait_until", side_effect=complete):
                    # The minimized state must be absent on its own read.
                    runner.runtime_binding.native_adapter.window_ids.side_effect = [
                        ["31"], [], ["31"],
                    ]
                    if restored:
                        _exercise_target_geometry(runner, facts)
                    else:
                        with self.assertRaisesRegex(JourneyError, "original target frame"):
                            _exercise_target_geometry(runner, facts)
                    self.assertEqual(facts.get("targetGeometryRestored", False), restored)
                    self.assertEqual(observations[-2:], [
                        "bottom-edge menu closes",
                        "original target frame and collapsed wrapper restore",
                    ])
                    self.assertEqual(geometry.call_args.kwargs["expanded"], False)
                    self.assertEqual(
                        runner.runtime_binding.native_adapter.change_document_window.call_count, 5,
                    )

    def test_unknown_native_callback_failure_is_not_replayed_or_replaced_by_focus_failure(self):
        from selenium.common.exceptions import WebDriverException
        from tooling.acceptance.gates.agent.native_agent_runner import require, wait_until
        from tooling.acceptance.gates.agent.workspace_read_journey import _send_and_read

        for callback_name in ("before_observe", "on_progress"):
            with self.subTest(callback=callback_name):
                runner = Mock()
                runner.journey_evidence = {}
                runner.runtime_snapshot.return_value = {}
                original = WebDriverException("native menu target became stale")
                callback = Mock(side_effect=[
                    original,
                    JourneyError("Automatic native control presentation stole editor focus"),
                ])
                with self.assertRaises(JourneyError) as failure:
                    _send_and_read(
                        runner, "original request", "native control",
                        wait_until, require, terminal_timeout=1,
                        **{callback_name: callback},
                    )
                self.assertIs(failure.exception.__cause__, original)
                self.assertIn("WebDriverException", str(failure.exception))
                self.assertIn("native menu target became stale", str(failure.exception))
                self.assertNotIn("stole editor focus", str(failure.exception))
                callback.assert_called_once()

    def test_original_shared_lease_refusal_keeps_timeout_terminal_through_cleanup(self):
        from tooling.acceptance.core.lease import NativeConsoleLease
        from tooling.acceptance.drivers.native.macos import MacOSNativeDesktopAdapter
        from tooling.acceptance.gates.agent.computer_use_journey import _exercise_target_geometry
        from tooling.acceptance.gates.agent.native_agent_runner import require, wait_until
        from tooling.acceptance.gates.agent.workspace_read_journey import _send_and_read

        admitted_at = time.time()
        expires_at = admitted_at + 60
        with tempfile.TemporaryDirectory() as directory, patch(
            "tooling.acceptance.core.lease.native_console_lease_path",
            side_effect=lambda resource: Path(directory) / f"{resource}.lock",
        ), patch("tooling.acceptance.core.lease.time.time", return_value=admitted_at) as clock:
            with NativeConsoleLease("geometry-timeout-regression", expires_at) as lease:
                mode = NativeInputMode.EXCLUSIVE_NATIVE_INPUT
                identity = LocalNativeInputIdentity(
                    mode, NativeInputIsolation.SHARED_USER_SESSION, "development",
                    "test:original-shared-console-grant", json.dumps(lease.reference),
                )
                adapter = MacOSNativeDesktopAdapter(mode, input_identity=identity)
                runner = Mock()
                runner.journey_evidence = {}
                runner.runtime_binding.native_adapter = adapter
                runner.tauri_driver.process_id = 43
                runner.runtime_snapshot.return_value = {}
                facts = {"editorPid": 42, "editorWindowId": "31", "editorTitle": "isolated document"}
                progress = Mock(side_effect=lambda _: _exercise_target_geometry(runner, facts))

                def timeout_after_original_admission(*args, **kwargs):
                    clock.return_value = expires_at + 1
                    raise subprocess.TimeoutExpired("osascript", 10)

                with patch(
                    "tooling.acceptance.gates.agent.computer_use_journey.process_document_window",
                    return_value={"x": 10, "y": 20, "width": 600, "height": 400},
                ), patch.object(adapter, "window_ids", return_value=["31"]), patch(
                    "tooling.acceptance.drivers.native.macos.subprocess.run",
                    side_effect=timeout_after_original_admission,
                ) as scripts:
                    with self.assertRaises(JourneyError) as failure:
                        _send_and_read(runner, "original request", "geometry lease refusal",
                                       wait_until, require, on_progress=progress, terminal_timeout=1)
                self.assertIn("document-window change timed out", str(failure.exception))
                self.assertIn("Native console lease is changed or expired", str(failure.exception))
                self.assertEqual(progress.call_count, 1)
                self.assertEqual(scripts.call_count, 1)
                self.assertEqual(scripts.call_args.kwargs["timeout"], 10)
                self.assertIs(adapter._local_input_identity, identity)

    def test_progress_waiter_never_replays_a_timed_out_geometry_or_restoration(self):
        from tooling.acceptance.drivers.native.macos import MacOSNativeDesktopAdapter
        from tooling.acceptance.gates.agent.computer_use_journey import _exercise_target_geometry
        from tooling.acceptance.gates.agent.native_agent_runner import require, wait_until
        from tooling.acceptance.gates.agent.workspace_read_journey import _send_and_read

        for restoration_timeout in (False, True):
            with self.subTest(restoration_timeout=restoration_timeout):
                mode = NativeInputMode.EXCLUSIVE_NATIVE_INPUT
                adapter = MacOSNativeDesktopAdapter(mode, input_identity=LocalNativeInputIdentity(
                    mode, NativeInputIsolation.ISOLATED_GUI_SESSION, "acceptance", "", "null",
                ))
                runner = Mock()
                runner.journey_evidence = {}
                runner.runtime_binding.native_adapter = adapter
                runner.tauri_driver.process_id = 43
                runner.runtime_snapshot.return_value = {}
                facts = {"editorPid": 42, "editorWindowId": "31", "editorTitle": "isolated document"}
                dispatch_error = subprocess.TimeoutExpired("osascript", 10)
                restoration = dispatch_error if restoration_timeout else SimpleNamespace(
                    returncode=0, stdout="", stderr="",
                )
                progress = Mock(side_effect=lambda _: _exercise_target_geometry(runner, facts))
                baseline = {"x": 10, "y": 20, "width": 600, "height": 400}
                with patch(
                    "tooling.acceptance.gates.agent.computer_use_journey.process_document_window",
                    return_value=baseline,
                ), patch.object(adapter, "window_ids", return_value=["31"]), patch(
                    "tooling.acceptance.drivers.native.macos.subprocess.run",
                    side_effect=[dispatch_error, restoration],
                ) as scripts:
                    with self.assertRaisesRegex(JourneyError, "geometry change failed"):
                        _send_and_read(runner, "original request", "geometry failure",
                                       wait_until, require, on_progress=progress, terminal_timeout=1)
                self.assertEqual(progress.call_count, 1)
                self.assertEqual(scripts.call_count, 2)  # original action + guarded restoration
                for call in scripts.call_args_list:
                    self.assertEqual(call.kwargs["timeout"], 10)
                runner.runtime_snapshot.assert_called()


class NativeWrapperLifetimeTests(unittest.TestCase):
    def test_primary_lifetime_failure_survives_both_cleanup_failures(self):
        from tooling.acceptance.gates.agent.computer_use_journey import _cleanup_native_editor
        runner = Mock()
        runner.journey_evidence = {}
        runner.driver.switch_to.window.side_effect = JourneyError("main unavailable")
        adapter = Mock()
        adapter.window_ids.return_value = ["editor"]
        adapter.close_window.side_effect = JourneyError("document unavailable")
        primary = JourneyError("settled task did not release attached control")
        with self.assertRaises(JourneyError) as failure:
            try:
                raise primary
            finally:
                _cleanup_native_editor(runner, adapter, "main", "editor", "fixture", {})
        self.assertIs(failure.exception, primary)
        adapter.close_window.assert_called_once_with("editor")
        self.assertEqual(runner.journey_evidence["computerCleanup"]["errors"],
                         ["control observer cleanup: main unavailable",
                          "native editor cleanup: document unavailable"])

    def test_cleanup_failure_cannot_turn_success_into_a_pass(self):
        from tooling.acceptance.gates.agent.computer_use_journey import _cleanup_native_editor
        runner = Mock()
        runner.journey_evidence = {}
        adapter = Mock()
        adapter.window_ids.side_effect = JourneyError("native window query failed")
        controls = {"lifetimeObserver": True}
        runner.driver.execute_async_script.return_value = [{"local": {"state": "stopped"}}]
        with self.assertRaisesRegex(JourneyError, "native window query failed"):
            _cleanup_native_editor(runner, adapter, "main", "editor", "fixture", controls)
        self.assertEqual(controls["retirementUpdates"], [{"local": {"state": "stopped"}}])
        adapter.close_window.assert_not_called()

    def test_lifetime_records_both_operands_when_renderer_handle_remains(self):
        from tooling.acceptance.gates.agent.computer_use_journey import _wrapper_destroyed
        runner = Mock()
        runner.driver.window_handles = ["main", "control"]
        runner.tauri_driver.process_id = 42
        facts = {"wrapperHandle": "control", "wrapperWindowId": "31"}
        with patch("tooling.acceptance.gates.agent.computer_use_journey.native_window_exists",
                   return_value=False) as probe:
            self.assertFalse(_wrapper_destroyed(runner, facts))
        probe.assert_called_once_with(42, "31")
        self.assertTrue(facts["wrapperLifetime"][0]["webdriverHandlePresent"])
        self.assertFalse(facts["wrapperLifetime"][0]["nativeWindowExists"])

    def test_selected_visible_monitor_clamps_right_edge_and_keeps_title_controls_clear(self):
        from tooling.acceptance.gates.agent.computer_use_journey import _wrapper_anchor
        target = {"x": 1550, "y": 200, "width": 600,
                  "screen": {"visibleFrame": {"x": 0, "y": 30, "width": 1600, "height": 870}}}
        self.assertEqual(_wrapper_anchor(target), {"x": 1356, "y": 164})
        target.update(x=-1400, y=-500)
        target["screen"]["visibleFrame"] = {"x": -1600, "y": -500, "width": 1600, "height": 900}
        self.assertEqual(_wrapper_anchor(target), {"x": -1320, "y": -496})

    def test_hidden_renderer_cannot_supply_native_destruction_proof(self):
        from tooling.acceptance.gates.agent.computer_use_journey import _wrapper_destroyed
        runner = Mock()
        runner.driver.window_handles = ["main"]
        runner.runtime_binding.native_adapter.platform = "macos"
        facts = {"wrapperHandle": "control", "wrapperWindowId": "31"}
        with patch("tooling.acceptance.gates.agent.computer_use_journey.native_window_exists", return_value=True):
            self.assertFalse(_wrapper_destroyed(runner, facts))
        with patch("tooling.acceptance.gates.agent.computer_use_journey.native_window_exists", return_value=False):
            self.assertTrue(_wrapper_destroyed(runner, facts))
            runner.driver.window_handles.append("control")
            self.assertFalse(_wrapper_destroyed(runner, facts))


class NativeQueuedKeyboardTests(unittest.TestCase):
    def setUp(self):
        self.actions = ["", "computer.hide", "computer.stop", "",
                        "computer.hide", "computer.resume", "computer.stop"]
        self.position = 0
        self.pending = []
        self.posts = []
        self.observation = None
        self.listener_installed = False
        self.polls = 0
        self.resumed = False
        self.adapter = Mock()
        self.adapter.focused_control.return_value = SimpleNamespace(
            error=None, frontmost=True, focused_window="control", to_dict=lambda: {},
        )
        self.adapter.post_key.side_effect = self.post_key
        self.runner = SimpleNamespace(
            runtime_binding=SimpleNamespace(native_adapter=self.adapter),
            tauri_driver=SimpleNamespace(process_id=42),
            driver=SimpleNamespace(execute_script=self.execute_script),
            wait_visible_element=Mock(side_effect=self.assert_resumed),
        )

    def post_key(self, key):
        self.posts.append(key)
        self.pending.append(key)

    def execute_script(self, script, *_args):
        if "window.addEventListener" in script:
            self.listener_installed = True
            self.observation = None
            self.polls = 0
        elif "window.removeEventListener" in script:
            self.listener_installed = False
            self.observation = None
        elif "state?.settled" in script:
            self.polls += 1
            if self.polls == 1:
                return None  # CGEventPost returned before the native event arrived.
            key = self.pending.pop(0)
            down = {"code": key.value.title(), "trusted": True,
                    "action": self.actions[self.position]}
            if key == NativeKey.TAB:
                self.position += 1
            else:
                self.resumed = down["action"] == "computer.resume"
            self.observation = {
                "down": down, "up": {**down, "action": self.actions[self.position]},
                "action": self.actions[self.position],
            }
            return self.observation
        else:
            return self.actions[self.position]

    def assert_resumed(self, *_args):
        self.assertTrue(self.resumed, "Enter activated the queued Stop button")

    def settle(self, predicate, _description, **_kwargs):
        self.assertEqual(len(self.pending), 1, "Another key was posted before delivery")
        self.assertIsNone(predicate())
        return predicate()

    def test_waits_for_queued_tabs_before_native_enter(self):
        facts = {}
        with patch("tooling.acceptance.gates.agent.computer_use_journey.wait_until",
                   side_effect=self.settle):
            _resume_by_keyboard(self.runner, facts)
        self.assertEqual(self.posts, [NativeKey.TAB] * 5 + [NativeKey.ENTER])
        self.assertEqual(self.pending, [])
        self.assertTrue(facts["keyboardResume"])
        self.assertEqual(facts["keyboardEvents"][-1]["down"]["action"], "computer.resume")

    def test_missing_delivery_stops_without_posting_another_key(self):
        with patch("tooling.acceptance.gates.agent.computer_use_journey.wait_until",
                   side_effect=JourneyError("native key-up absent")):
            with self.assertRaisesRegex(JourneyError, "key-up absent"):
                _resume_by_keyboard(self.runner, {})
        self.assertEqual(self.posts, [NativeKey.TAB])
        self.assertIsNone(self.observation)
        self.assertFalse(self.listener_installed)
        self.runner.wait_visible_element.assert_not_called()

    def test_lost_install_reply_cleans_up_without_posting_a_key(self):
        original_execute = self.execute_script

        def lose_reply(script, *args):
            value = original_execute(script, *args)
            if "window.addEventListener" in script:
                raise JourneyError("observer install reply lost")
            return value

        self.runner.driver.execute_script = lose_reply
        with self.assertRaisesRegex(JourneyError, "install reply lost"):
            _resume_by_keyboard(self.runner, {})
        self.assertFalse(self.listener_installed)
        self.assertEqual(self.posts, [])
        self.runner.wait_visible_element.assert_not_called()

    def test_refuses_enter_delivered_to_another_control(self):
        self.position = 5
        original_post = self.post_key

        def move_before_delivery(key):
            original_post(key)
            self.position = 6

        self.adapter.post_key.side_effect = move_before_delivery
        with patch("tooling.acceptance.gates.agent.computer_use_journey.wait_until",
                   side_effect=self.settle):
            with self.assertRaisesRegex(JourneyError, "Enter did not reach Resume"):
                _resume_by_keyboard(self.runner, {})
        self.assertEqual(self.posts, [NativeKey.ENTER])
        self.runner.wait_visible_element.assert_not_called()


class NativeActionLineageTests(unittest.TestCase):
    def setUp(self):
        self.runner = SimpleNamespace(actor_ptid="ptid:actor", station_readback={}, assertions=[])
        self.device = {"ptid": "ptid:actor", "device_id": "device", "session_id": "cap-session"}
        methods = [
            "computer_list_windows", "computer_observe", "computer_click",
            "computer_hotkey", "computer_type_text", "computer_hotkey", "computer_observe",
        ]
        self.calls = [{
            "toolCallId": f"call-{index}", "toolName": method, "attemptId": "attempt",
            "targetDeviceId": "device", "capabilitySessionId": "cap-session",
            "executionOwner": 2, "status": 7, "executionAttemptCount": 1,
            "sideEffectReceiptId": f"receipt-{index}", "terminalReceiptPayloadHash": "hash",
        } for index, method in enumerate(methods)]
        self.turn = {"turnId": "turn", "conversationId": "topic", "readback": {
            "diagnostics": {"replay": {
                "turnId": "turn", "conversationId": "topic",
                "attempts": [{"attemptId": "attempt", "turnId": "turn"}], "toolCalls": self.calls,
            }},
        }}
        self.controls = {"pause": {"sessions": [{
            "turnId": "turn", "conversationId": "topic", "attemptId": "attempt",
            "lastAdmittedToolCallId": "call-1", "sessionRef": "computer_original",
        }]}}

    def verify(self):
        _verify_native_actions(self.runner, self.turn, self.device, self.controls)

    def test_keeps_original_native_action_receipts(self):
        self.verify()
        self.assertEqual(self.runner.station_readback["computerActions"]["calls"], self.calls)
        self.assertEqual(self.runner.assertions[0]["status"], "pass")

    def test_rejects_foreign_missing_failed_or_reexecuted_action(self):
        valid = deepcopy(self.calls[2])
        changes = {
            "attemptId": "other", "targetDeviceId": "other", "capabilitySessionId": "other",
            "executionOwner": 1, "status": 8, "executionAttemptCount": 2,
            "sideEffectReceiptId": "", "terminalReceiptPayloadHash": "",
            "toolCallId": "call-0",
        }
        for field, value in changes.items():
            with self.subTest(field=field):
                self.calls[2] = {**valid, field: value}
                with self.assertRaises(JourneyError):
                    self.verify()
        self.calls[2] = {**valid, "sideEffectReceiptId": "receipt-0"}
        with self.assertRaises(JourneyError):
            self.verify()

    def test_rejects_shell_file_browser_and_missing_native_edit(self):
        for method in ["local_shell_exec", "file_write", "browser_click", "computer_observe"]:
            with self.subTest(method=method):
                self.calls[4]["toolName"] = method
                with self.assertRaises(JourneyError):
                    self.verify()

    def test_rejects_foreign_actor_turn_and_control_admission(self):
        self.device["ptid"] = "ptid:other"
        with self.assertRaises(JourneyError):
            self.verify()
        self.device["ptid"] = "ptid:actor"
        self.turn["readback"]["diagnostics"]["replay"]["attempts"][0]["turnId"] = "other"
        with self.assertRaises(JourneyError):
            self.verify()
        self.turn["readback"]["diagnostics"]["replay"]["attempts"][0]["turnId"] = "turn"
        self.controls["pause"]["sessions"][0]["lastAdmittedToolCallId"] = "foreign"
        with self.assertRaises(JourneyError):
            self.verify()


class NativeFocusBaselineTests(unittest.TestCase):
    def setUp(self):
        self.gate = threading.Event()
        self.request = {
            "liveUpstream": True, "stream": True, "followUpRequest": False,
            "hasToolResult": False, "lastUserContentSha256": "original-prompt",
            "requestBodySha256": "original-wire", "model": "live",
        }
        self.focus = SimpleNamespace(
            error=None, frontmost=True, focused_window="editor",
            to_dict=lambda: {
                "frontmost": self.focus.frontmost,
                "focusedWindow": self.focus.focused_window,
                "error": self.focus.error,
            },
        )
        self.adapter = Mock()
        self.adapter.platform = "linux"
        self.adapter.focused_control.return_value = self.focus
        self.adapter.content_origin.return_value = (85, 78)
        self.editor_window = NativeWindowSnapshot(
            index=0, owner_pid=42, owner_name="editor", window_name="document",
            layer=0, alpha=1, bounds=NativeWindowBounds(85, 78, 1186, 617),
        )
        self.stack = NativeWindowStack(windows=(self.editor_window,))
        self.adapter.window_stack_at_point.return_value = self.stack
        self.runner = SimpleNamespace(
            minimum_provider_fixture=SimpleNamespace(
                server=SimpleNamespace(response_gate=self.gate),
                snapshot=lambda: [
                    {**self.request, "lastUserContentSha256": "foreign-prompt"},
                    self.request,
                ],
            ),
            runtime_binding=SimpleNamespace(native_adapter=self.adapter),
        )
        self.facts = {"editorPid": 42, "editorWindowId": "31",
                      "requestPromptSha256": "original-prompt"}

    def test_macos_document_bounds_do_not_require_optional_content_origin(self):
        self.adapter.platform = "macos"
        self.adapter.content_origin.return_value = None
        document = {"processId": 42, "windowId": 31, "x": 85, "y": 78,
                    "width": 1186, "height": 617}
        with patch("tooling.acceptance.gates.agent.computer_use_journey._status",
                   return_value={"sessions": []}), patch(
            "tooling.acceptance.gates.agent.computer_use_journey._control_window",
            return_value=None,
        ), patch(
            "tooling.acceptance.gates.agent.computer_use_journey.process_document_window",
            return_value=document,
        ) as observation:
            _editor_focus_before_control(self.runner, "main", self.facts)
        observation.assert_called_once_with(42, window_id="31")
        self.adapter.content_origin.assert_not_called()
        self.adapter.window_stack_at_point.assert_called_once_with((678, 386.5))
        self.assertEqual(self.facts["editorWindowBaseline"], document)
        self.assertTrue(self.gate.is_set())

    def test_macos_missing_or_foreign_document_does_not_release_request(self):
        self.adapter.platform = "macos"
        for document in (None, {"processId": 99}):
            with self.subTest(document=document), patch(
                "tooling.acceptance.gates.agent.computer_use_journey._status",
                return_value={"sessions": []},
            ), patch(
                "tooling.acceptance.gates.agent.computer_use_journey._control_window",
                return_value=None,
            ), patch(
                "tooling.acceptance.gates.agent.computer_use_journey.process_document_window",
                return_value=document,
            ):
                with self.assertRaisesRegex(JourneyError, "window bounds"):
                    _editor_focus_before_control(self.runner, "main", self.facts)
            self.assertFalse(self.gate.is_set())
            self.assertNotIn("editorBaseline", self.facts)
            self.adapter.window_stack_at_point.assert_not_called()

    def test_macos_document_bounds_still_refuse_a_covered_editor(self):
        self.adapter.platform = "macos"
        covering = NativeWindowSnapshot(
            index=0, owner_pid=99, owner_name="Desktop", window_name="Peers",
            layer=0, alpha=1, bounds=self.editor_window.bounds,
        )
        self.adapter.window_stack_at_point.return_value = NativeWindowStack(
            windows=(covering, self.editor_window),
        )
        with patch("tooling.acceptance.gates.agent.computer_use_journey._status",
                   return_value={"sessions": []}), patch(
            "tooling.acceptance.gates.agent.computer_use_journey._control_window",
            return_value=None,
        ), patch(
            "tooling.acceptance.gates.agent.computer_use_journey.process_document_window",
            return_value={"processId": 42, "windowId": 31, "x": 85, "y": 78,
                          "width": 1186, "height": 617},
        ):
            with self.assertRaisesRegex(JourneyError, "covered"):
                _editor_focus_before_control(self.runner, "main", self.facts)
        self.assertFalse(self.gate.is_set())
        self.assertNotIn("editorBaseline", self.facts)

    def test_matching_original_request_releases_only_after_real_editor_baseline(self):
        def before_release(*_args):
            self.assertFalse(self.gate.is_set())
            return {"sessions": []}

        self.adapter.activate_process.side_effect = before_release
        with patch("tooling.acceptance.gates.agent.computer_use_journey._status",
                   side_effect=before_release), patch(
            "tooling.acceptance.gates.agent.computer_use_journey._control_window",
            return_value=None,
        ):
            _editor_focus_before_control(self.runner, "main", self.facts)
            _editor_focus_before_control(self.runner, "main", self.facts)
        self.adapter.activate_process.assert_called_once_with(42)
        self.adapter.focused_control.assert_called_once_with(42)
        self.assertEqual(self.facts["initialRequest"], {
            "model": "live", "lastUserContentSha256": "original-prompt",
            "requestBodySha256": "original-wire",
        })
        self.assertTrue(self.gate.is_set())

    def test_existing_native_resource_refuses_focus_restoration_and_request_release(self):
        with patch("tooling.acceptance.gates.agent.computer_use_journey._status",
                   return_value={"sessions": [{"turnId": "existing"}]}):
            with self.assertRaisesRegex(JourneyError, "before the editor focus baseline"):
                _editor_focus_before_control(self.runner, "main", self.facts)
        self.adapter.activate_process.assert_not_called()
        self.assertFalse(self.gate.is_set())

    def test_failed_editor_focus_does_not_release_the_live_request(self):
        self.focus.frontmost = False
        with patch("tooling.acceptance.gates.agent.computer_use_journey._status",
                   return_value={"sessions": []}), patch(
            "tooling.acceptance.gates.agent.computer_use_journey._control_window",
            return_value=None,
        ):
            with self.assertRaisesRegex(JourneyError, "editor focus before"):
                _editor_focus_before_control(self.runner, "main", self.facts)
        self.assertNotIn("editorBaseline", self.facts)
        self.assertFalse(self.gate.is_set())

    def test_document_focus_can_settle_after_one_application_activation(self):
        pending = SimpleNamespace(
            error=None, frontmost=True, focused_window=None,
            to_dict=lambda: {"frontmost": True, "focusedWindow": None},
        )

        def focus_reads(process_id):
            self.assertEqual(process_id, 42)
            self.assertFalse(self.gate.is_set())
            return next(reads)

        reads = iter((pending, self.focus))
        self.adapter.focused_control.side_effect = focus_reads
        with patch("tooling.acceptance.gates.agent.computer_use_journey._status",
                   return_value={"sessions": []}), patch(
            "tooling.acceptance.gates.agent.computer_use_journey._control_window",
            return_value=None,
        ):
            _editor_focus_before_control(self.runner, "main", self.facts)
        self.adapter.activate_process.assert_called_once_with(42)
        self.assertEqual(self.adapter.focused_control.call_count, 2)
        self.assertEqual(
            [row["focus"]["focusedWindow"] for row in self.facts["editorFocusPreparation"]],
            [None, "editor"],
        )
        self.assertTrue(self.gate.is_set())

    def test_focus_read_error_is_not_retried_or_released(self):
        self.focus.error = "native AX read failed"
        with patch("tooling.acceptance.gates.agent.computer_use_journey._status",
                   return_value={"sessions": []}), patch(
            "tooling.acceptance.gates.agent.computer_use_journey._control_window",
            return_value=None,
        ):
            with self.assertRaisesRegex(JourneyError, "focus observation failed"):
                _editor_focus_before_control(self.runner, "main", self.facts)
        self.adapter.activate_process.assert_called_once_with(42)
        self.adapter.focused_control.assert_called_once_with(42)
        self.assertFalse(self.gate.is_set())
        self.assertNotIn("editorBaseline", self.facts)

    def test_control_appearing_while_focus_settles_fails_before_release(self):
        self.adapter.focused_control.return_value = SimpleNamespace(
            error=None, frontmost=True, focused_window=None,
            to_dict=lambda: {"frontmost": True, "focusedWindow": None},
        )
        with patch("tooling.acceptance.gates.agent.computer_use_journey._status",
                   side_effect=[
                       {"sessions": []}, {"sessions": []},
                       {"sessions": [{"turnId": "premature"}]},
                   ]), patch(
            "tooling.acceptance.gates.agent.computer_use_journey._control_window",
            return_value=None,
        ):
            with self.assertRaisesRegex(JourneyError, "before the editor focus baseline"):
                _editor_focus_before_control(self.runner, "main", self.facts)
        self.adapter.activate_process.assert_called_once_with(42)
        self.assertEqual(self.adapter.focused_control.call_count, 2)
        self.assertFalse(self.gate.is_set())
        self.assertNotIn("editorBaseline", self.facts)

    def test_focused_editor_covered_by_another_window_does_not_release_request(self):
        covering = NativeWindowSnapshot(
            index=0, owner_pid=99, owner_name="Desktop", window_name="Peers",
            layer=0, alpha=1, bounds=self.editor_window.bounds,
        )
        self.adapter.window_stack_at_point.side_effect = [
            self.stack, NativeWindowStack(windows=(covering, self.editor_window)),
        ]
        with patch("tooling.acceptance.gates.agent.computer_use_journey._status",
                   return_value={"sessions": []}), patch(
            "tooling.acceptance.gates.agent.computer_use_journey._control_window",
            return_value=None,
        ):
            with self.assertRaisesRegex(JourneyError, "covered"):
                _editor_focus_before_control(self.runner, "main", self.facts)
        self.assertNotIn("editorBaseline", self.facts)
        self.assertFalse(self.gate.is_set())

    def test_unreadable_native_window_stack_does_not_release_request(self):
        self.adapter.window_stack_at_point.return_value = NativeWindowStack(error="OS read failed")
        with patch("tooling.acceptance.gates.agent.computer_use_journey._status",
                   return_value={"sessions": []}), patch(
            "tooling.acceptance.gates.agent.computer_use_journey._control_window",
            return_value=None,
        ):
            with self.assertRaisesRegex(JourneyError, "window bounds"):
                _editor_focus_before_control(self.runner, "main", self.facts)
        self.assertFalse(self.gate.is_set())


class NativeImageTerminalFailureTests(unittest.TestCase):
    def test_failed_turn_retains_original_requests_without_claiming_image_delivery(self):
        requests = [{"liveUpstream": True, "imageInputs": [{"sha256": "original"}]}]
        runner = SimpleNamespace(station_readback={}, assertions=[], harness=Mock())
        turn = {"state": "failed", "readback": {"diagnostics": {"replay": {
            "terminalReason": "max_identical_tool_calls_exhausted",
        }}}}
        with self.assertRaisesRegex(JourneyError, "max_identical_tool_calls_exhausted"):
            _verify_images(runner, turn, requests)
        self.assertIs(runner.station_readback["computerImages"]["providerRequests"], requests)
        self.assertEqual(runner.station_readback["computerImages"]["originals"], [])
        self.assertEqual(runner.assertions, [])
        runner.harness.assert_not_called()


class NativeStopRetirementTests(unittest.TestCase):
    def setUp(self):
        self.target = {
            "sessionRef": "computer_stop", "conversationId": "topic",
            "turnId": "new", "attemptId": "attempt", "state": "running",
        }
        self.terminal = {"operation": {
            "turnId": "new", "conversationId": "topic", "runState": "cancelled",
        }}
        self.runner = SimpleNamespace(station_readback={}, assertions=[])

    def test_confirmed_local_retirement_survives_registry_removal_after_settlement(self):
        local = {**self.target, "state": "stopped"}
        _verify_stop(self.runner, self.target, self.terminal, {"sessions": []}, [{"local": local}])
        self.assertEqual(self.runner.assertions[0]["status"], "pass")

    def test_station_cancellation_cannot_replace_matching_local_retirement(self):
        local = {**self.target, "state": "stopped"}
        invalid = [[], [{"local": {**local, "state": "stop_unconfirmed", "error": "shutdown failed"}}],
                   [{"local": {**local, "state": "unavailable"}}],
                   [{"local": local}, {"local": self.target}]]
        invalid += [[{"local": {**local, field: "foreign"}}]
                    for field in ("sessionRef", "conversationId", "turnId", "attemptId")]
        for updates in invalid:
            with self.subTest(updates=updates), self.assertRaises(JourneyError):
                _verify_stop(self.runner, self.target, self.terminal, {"sessions": []}, updates)
        self.assertEqual(self.runner.assertions, [])

    def test_confirmed_local_stop_requires_the_same_cancelled_station_turn(self):
        for field, value in (("turnId", "foreign"), ("conversationId", "foreign"),
                             ("runState", "completed")):
            with self.subTest(field=field), self.assertRaises(JourneyError):
                _verify_stop(self.runner, self.target, {
                    "operation": {**self.terminal["operation"], field: value},
                }, {"sessions": []}, [{"local": {**self.target, "state": "stopped"}}])

    def test_original_stop_journey_rejects_unconfirmed_result_and_releases_observer(self):
        for state in ("stopped", "stop_unconfirmed", "unavailable"):
            with self.subTest(state=state):
                runner = SimpleNamespace(
                    station_readback={}, assertions=[], set_input_value=Mock(),
                    runtime_binding=SimpleNamespace(native_adapter=SimpleNamespace(
                        platform="macos", window_ids=Mock(return_value=["43"]))),
                    tauri_driver=SimpleNamespace(process_id=42),
                    click_visible=Mock(), visible_element_state=Mock(return_value={"visible": True}),
                    runtime_snapshot=Mock(side_effect=[
                        {"operation": {"turnId": "previous"}},
                        {"operation": self.terminal["operation"]}, self.terminal,
                    ]),
                    driver=Mock(current_window_handle="control", window_handles=[]), screenshots={},
                )
                runner.driver.execute_async_script.side_effect = [
                    True, [{"local": {**self.target, "state": state}}],
                ]
                with patch("tooling.acceptance.gates.agent.computer_use_journey.wait_until",
                           side_effect=lambda predicate, *_args, **_kw: predicate()), patch(
                    "tooling.acceptance.gates.agent.computer_use_journey._control_window",
                    return_value="control",
                ), patch("tooling.acceptance.gates.agent.computer_use_journey._native_session",
                         return_value=self.target), patch(
                    "tooling.acceptance.gates.agent.computer_use_journey._status",
                    return_value={"sessions": []},
                ), patch("tooling.acceptance.gates.agent.computer_use_journey._mirror_window",
                         return_value="mirror"), patch(
                    "tooling.acceptance.gates.agent.computer_use_journey._mirror_pixels",
                    return_value={"sequence": 1},
                ), patch(
                    "tooling.acceptance.gates.agent.computer_use_journey.native_window_exists",
                    return_value=False,
                ):
                    if state == "stopped":
                        _stop_turn(runner, "main", "editor")
                        self.assertEqual(runner.assertions[0]["status"], "pass")
                    else:
                        with self.assertRaisesRegex(JourneyError, "retirement is not confirmed"):
                            _stop_turn(runner, "main", "editor")
                        self.assertEqual(runner.assertions, [])
                self.assertEqual(runner.driver.execute_async_script.call_count, 2)
                self.assertIn("unlisten", runner.driver.execute_async_script.call_args.args[0])
                self.assertEqual(runner.driver.switch_to.window.call_args.args, ("main",))


if __name__ == "__main__":
    unittest.main()
