"""Negative contracts for the parent-only Recovery report and work guard."""
from __future__ import annotations

import json
import hashlib
import copy
import dataclasses
import http.server
import threading
import time
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from tooling.acceptance.core import ArtifactRef, ClientRuntime, EphemeralCapabilityBlocked, GateError, DriverError
from tooling.acceptance.gates.mobile.recovery_parent_report import (
    project_recovery_cleanup, project_recovery_report,
    require_archive_readback, require_archive_preserved, require_settings_backup_ready,
    require_archive_tail, ARCHIVE_ASSERTION_NAMES, ARCHIVE_CAPTURE_CLIENTS,
    _JOURNEY_IDS, _JOURNEY_FLAGS, _JOURNEY_OBSERVATIONS,
)
from tooling.acceptance.gates.mobile.simulator_e2e import (
    SimulatorAppiumSession, SimulatorOperationCancelled, UrllibAppiumTransport,
    SimulatorClientSpec, SimulatorDeviceTarget, SimulatorBuildTarget,
    AppiumStaleElementError,
)
from tooling.acceptance.gates.mobile.simulator_social_e2e import SimulatorSocialGate
from tooling.acceptance.gates.mobile.simulator_native_output import ios_native_output_callbacks
from tooling.acceptance.provisioners.mobile_simulator import MobileSimulatorAppiumCapabilityHandler


class RecoveryParentBoundaryTests(unittest.TestCase):
    evidence_run_id = "20261129T194621784952Z-11111111111111111111111111111111"

    def report(self):
        # Existing producer's real fixed report fields, with no new constructor.
        gate = SimpleNamespace(scenario="recovery", scenario_metadata=SimulatorSocialGate.scenario_metadata,
                               gate_id="mobile-simulator-recovery-e2e", environment_id="mobile-direct-simulator")
        # Projection tests describe partial observations, not a complete PASS.
        return SimulatorSocialGate._result_base(gate, "FAIL")

    def project(self, report):
        return project_recovery_report(
            report, source={"commit": "a" * 40, "workspaceDigest": "clean", "worktree": "/private-source"},
            provisioning_run_id="provisioning-original", evidence_run_id=self.evidence_run_id,
            evidence_workspace_id="a" * 16,
        )

    def handler(self):
        return MobileSimulatorAppiumCapabilityHandler(
            manifest={"mobileSimulator": {"clients": {}}},
            artifact_writer=SimpleNamespace(gate_id="mobile-simulator-recovery-e2e"),
            session_factory=Mock(), harness_actions=(), child_harness_actions=(),
            recovery_dependencies={"mobile.social.actor-identity": Mock()},
            recovery_source_check=Mock(),
        )

    def test_native_input_probe_refuses_unqualified_xctest_before_prompt_or_text(self):
        handler = self.handler()
        handler._recovery_deadline = time.monotonic() + 10
        handler.assert_recovery_source = Mock()
        session = SimpleNamespace(client_id="sim-ios", session_id="original")
        handler._sessions["sim-ios"] = session
        with patch(
            "tooling.acceptance.provisioners.mobile_recovery_native_policy.verify_recovery_wda_runtime",
            return_value={"xctest": {"suppressionBeforeFormatting": False}},
        ):
            with self.assertRaisesRegex(Exception, "XCTest.*not qualified"):
                handler.probe_native_recovery_input(session)
        self.assertEqual(handler._native_recovery_prompt_clients, set())

    def test_native_source_reacquires_only_a_completed_stale_read(self):
        handler = self.handler()
        session = SimpleNamespace(
            switch_to_native=Mock(),
            get_page_source=Mock(side_effect=[
                AppiumStaleElementError("Application element changed"),
                "<AppiumAUT/>",
            ]),
        )
        cancellation = Mock(is_set=Mock(return_value=False))
        tree = handler._native_recovery_tree(
            session, deadline_monotonic=time.monotonic() + 5, cancellation=cancellation,
        )
        self.assertEqual(tree.tag, "AppiumAUT")
        self.assertEqual(session.get_page_source.call_count, 2)
        cancellation.wait.assert_called_once()

    def test_native_source_reacquisition_keeps_failure_and_cancellation_bounds(self):
        for error, cancelled, expected_calls in (
            (DriverError("invalid session"), False, 1),
            (AppiumStaleElementError("still stale"), False, 3),
            (AppiumStaleElementError("stale before cancellation"), True, 1),
        ):
            with self.subTest(error=type(error).__name__, cancelled=cancelled):
                handler = self.handler()
                cancellation = threading.Event()
                session = SimpleNamespace(switch_to_native=Mock(), get_page_source=Mock())
                def fail_read():
                    if cancelled:
                        cancellation.set()
                    raise error
                session.get_page_source.side_effect = fail_read
                with self.assertRaises(EphemeralCapabilityBlocked if cancelled else type(error)):
                    handler._native_recovery_tree(
                        session, deadline_monotonic=time.monotonic() + 5,
                        cancellation=cancellation,
                    )
                self.assertEqual(session.get_page_source.call_count, expected_calls)

    def test_native_scope_uses_bound_webview_while_prompt_hides_discovery(self):
        from tooling.acceptance.gates.mobile.simulator_runtime_binding_test import scope

        for previous, changed_actor in (
            ("WEBVIEW_original", False), ("NATIVE_APP", False),
            ("WEBVIEW_original", True), ("NATIVE_APP", True),
        ):
            with self.subTest(context=previous, changed_actor=changed_actor):
                handler = self.handler()
                handler._native_secret_transport_check = Mock()
                observed = scope(actor_ptid="ptid:alice")
                session = SimpleNamespace(
                    session_id="original-session", current_context="WEBVIEW_original",
                    device=SimpleNamespace(identifier="owned-simulator"),
                    call_action=Mock(return_value=observed),
                    switch_context=Mock(),
                    switch_to_app_webview=Mock(return_value="WEBVIEW_original"),
                )
                session.switch_context.side_effect = (
                    lambda context: setattr(session, "current_context", context)
                )
                handler._sessions["sim-ios"] = session
                handler._binding_generations["sim-ios"] = 1
                handler._active_binding_roles["sim-ios"] = "station"
                expected = handler._native_recovery_scope("sim-ios")
                handler._native_recovery_scopes["sim-ios"] = expected
                handler._native_recovery_prompt_clients.add("sim-ios")
                session.current_context = previous
                session.switch_to_app_webview.reset_mock()
                session.switch_to_app_webview.side_effect = DriverError(
                    "Native prompt hides WebView discovery",
                )
                if changed_actor:
                    observed["activeActorPtid"] = "ptid:foreign"
                    with self.assertRaises(EphemeralCapabilityBlocked):
                        handler._assert_native_recovery_scopes()
                    self.assertEqual(handler._native_recovery_scopes, {})
                else:
                    handler._assert_native_recovery_scopes()
                    self.assertEqual(handler._native_recovery_scopes["sim-ios"], expected)
                session.switch_to_app_webview.assert_not_called()
                self.assertEqual(session.call_action.call_count, 2)
                session.call_action.assert_called_with("lifecycle.scope.read")
                handler._native_secret_transport_check.assert_called_once_with(session)
                self.assertEqual(session.current_context, previous)

    def test_raw_native_probe_checks_every_stream_without_export_or_tail_truncation(self):
        for contaminated in (None, "stdout", "stderr", "unified"):
            with self.subTest(stream=contaminated), tempfile.TemporaryDirectory() as raw:
                device_root = Path(raw) / "device"
                device_root.mkdir()
                directory = Path(raw) / "native-output"
                native_directory = device_root / directory.absolute().relative_to("/")
                writer = Mock()
                launch, capture = ios_native_output_callbacks(
                    directory=directory, client_id="sim-ios", device="owned",
                    application_id="app", writer=writer,
                )
                marker = "pt-native-test-00"

                def native(command, **kwargs):
                    if command[2] == "getenv":
                        return SimpleNamespace(returncode=0, stdout=str(device_root))
                    if command[2] == "launch":
                        return SimpleNamespace(returncode=0, stdout="app: 123")
                    self.assertIn("processID == 123", command)
                    return SimpleNamespace(
                        returncode=0, stdout=(marker if contaminated == "unified" else "clean").encode(),
                    )

                with patch(
                    "tooling.acceptance.gates.mobile.simulator_native_output.subprocess.run",
                    side_effect=native,
                ):
                    launch()
                    native_directory.mkdir(parents=True)
                    for stream in ("stdout", "stderr"):
                        (native_directory / f"1-{stream}.log").write_bytes(
                            (marker.encode("utf-16-le") if contaminated == stream else b"clean")
                            + b"x" * (8 * 1024 * 1024 + 1),
                        )
                    if contaminated:
                        with self.assertRaises(DriverError):
                            capture.inspect_native_input_output((marker,))
                    else:
                        result = capture.inspect_native_input_output((marker,))
                        self.assertTrue(result["rawStreamsInspected"])
                        self.assertEqual(set(result["launches"]["1"]["streams"]), {"stdout", "stderr", "unified"})
                self.assertTrue(native_directory.exists())
                writer.write_json.assert_not_called()
                writer.write_bytes.assert_not_called()

    def test_raw_native_probe_inspects_current_launch_after_restart_capture(self):
        for contaminated in (None, "stdout", "stderr", "unified", "missing"):
            with self.subTest(stream=contaminated), tempfile.TemporaryDirectory() as raw:
                device_root = Path(raw) / "device"
                device_root.mkdir()
                directory = Path(raw) / "native-output"
                native_directory = device_root / directory.absolute().relative_to("/")
                writer = Mock()
                launch, capture = ios_native_output_callbacks(
                    directory=directory, client_id="sim-ios", device="owned",
                    application_id="app", writer=writer,
                )
                marker = "pt-native-test-00"
                generation = 0
                inspected = []

                def native(command, **kwargs):
                    nonlocal generation
                    if command[2] == "getenv":
                        return SimpleNamespace(returncode=0, stdout=str(device_root))
                    if command[2] == "launch":
                        generation += 1
                        native_directory.mkdir(parents=True, exist_ok=True)
                        for stream in ("stdout", "stderr"):
                            (native_directory / f"{generation}-{stream}.log").write_bytes(
                                marker.encode() if generation == 2 and contaminated == stream else b"clean",
                            )
                        return SimpleNamespace(returncode=0, stdout=f"app: {100 + generation}")
                    if hasattr(kwargs.get("stdout"), "write"):
                        kwargs["stdout"].write("clean")
                        return SimpleNamespace(returncode=0, stderr="")
                    inspected.append(command[-1])
                    return SimpleNamespace(
                        returncode=0,
                        stdout=marker.encode() if contaminated == "unified" else b"clean",
                    )

                with patch(
                    "tooling.acceptance.gates.mobile.simulator_native_output.subprocess.run",
                    side_effect=native,
                ):
                    with self.assertRaises(DriverError):
                        capture.inspect_native_input_output((marker,))
                    launch()
                    capture()
                    self.assertFalse(native_directory.exists())
                    with self.assertRaises(DriverError):
                        capture.inspect_native_input_output((marker,))
                    launch()
                    if contaminated == "missing":
                        (native_directory / "2-stdout.log").unlink()
                    if contaminated:
                        with self.assertRaises(DriverError):
                            capture.inspect_native_input_output((marker,))
                    else:
                        result = capture.inspect_native_input_output((marker,))
                        self.assertEqual(set(result["launches"]), {"2"})
                        self.assertEqual(result["launches"]["2"]["processId"], 102)
                        self.assertTrue(native_directory.exists())
                        capture()
                        self.assertFalse(native_directory.exists())
                        self.assertEqual(writer.write_bytes.call_count, 6)
                        self.assertEqual(writer.write_json.call_count, 2)
                    self.assertNotIn("processID == 101", inspected)

    def test_allocation_reads_device_from_real_simulator_resource_projection(self):
        handler = self.handler()
        runtime = ClientRuntime(
            id="sim-ios", actor="alice", runtime="tauri-ios-simulator",
            worktree=str(Path.cwd()), gateway_port=8101, renderer_port=8102,
            webdriver_port=8103, profile="sim-ios", storage_root="/private/owned",
        )
        client = dataclasses.asdict(runtime)
        self.assertNotIn("device", client)
        device = SimpleNamespace(identifier="owned-device", role="primary-simulator")
        spec = SimpleNamespace(
            client_id="sim-ios", device=device, build=object(), platform="ios",
            ports={"wda-local": 8101, "mjpeg": 8102, "webview": 8103},
        )
        handler._manifest = {
            "clients": [client],
            "mobileSimulator": {"clients": {"sim-ios": {
                "device": device.identifier, "platform": "ios",
                "deviceRole": device.role, "ports": dict(spec.ports),
            }}},
        }
        handler._recovery_deadline = time.monotonic() + 10
        session = SimpleNamespace(
            client_id=spec.client_id, device=device, build=spec.build, session_id="",
            transport=SimpleNamespace(), capture_native_output=None, start=Mock(),
        )
        handler._session_factory.return_value = session
        self.assertIs(handler.allocate_recovery_session(spec), session)
        self.assertIs(handler._sessions[spec.client_id], session)
        session.start.assert_not_called()
        with self.assertRaises(ValueError):
            handler.allocate_recovery_session(spec)
        handler._sessions.clear()
        handler._manifest["mobileSimulator"]["clients"]["sim-ios"]["device"] = "foreign-device"
        with self.assertRaises(ValueError):
            handler.allocate_recovery_session(spec)
        self.assertEqual(handler._session_factory.call_count, 1)

    def test_archive_spec_uses_original_creation_and_never_changes_pair_or_allocates(self):
        handler = self.handler()
        handler._artifact_writer.source = {"commit": "a" * 40, "workspaceDigest": "clean"}
        handler._recovery_deadline = time.monotonic() + 10
        handler._manifest = {
            "source": {"commit": "a" * 40, "workspaceDigest": "clean"},
            "clients": [{"id": "sim-ios-recovery", "actor": "alice"}],
            "mobileSimulator": {
                "clients": {"sim-ios": {"device": "source"}, "sim-ios-peer": {"device": "bob"}},
                "archiveClients": {"sim-ios-recovery": {
                    "device": "fresh", "platform": "ios", "deviceRole": "archive-simulator",
                    "ports": {"wda-local": 8101, "mjpeg": 8102, "webview": 8103},
                }},
                "archivePreparation": {
                    "provenance": "machine-created", "progress": "present", "content": None,
                    "providerId": "fresh", "source": {"head": "a" * 40, "workspaceDigest": "clean"},
                    "preparation": {"beforeProviderIds": ["source", "bob"]},
                    "observation": {"providerId": "fresh", "sessions": []},
                },
            },
        }
        source = SimulatorClientSpec(
            "sim-ios", "ios", "XCUITest", SimulatorDeviceTarget("ios", "source", "primary-simulator"),
            SimulatorBuildTarget("ios", Path("/synthetic/app"), "com.peers.touch.mobile"),
            "peers-touch", {"wda-local": 8001, "mjpeg": 8002, "webview": 8003}, (),
        )
        pair = copy.deepcopy(handler._manifest["mobileSimulator"]["clients"])
        target = handler.recovery_archive_spec(source)
        self.assertEqual(target.client_id, "sim-ios-recovery")
        self.assertEqual(target.device.identifier, "fresh")
        self.assertIs(target.build, source.build)
        self.assertEqual(handler._manifest["mobileSimulator"]["clients"], pair)
        handler._session_factory.assert_not_called()
        for field, value in (("content", {"retained": True}), ("providerId", "source")):
            previous = handler._manifest["mobileSimulator"]["archivePreparation"][field]
            handler._manifest["mobileSimulator"]["archivePreparation"][field] = value
            with self.assertRaises(ValueError):
                handler.recovery_archive_spec(source)
            handler._manifest["mobileSimulator"]["archivePreparation"][field] = previous

    def test_native_channel_is_available_only_inside_running_original_parent(self):
        handler = self.handler()
        handler._recovery_deadline = time.monotonic() + 10
        handler.assert_recovery_source = Mock()
        handler._invoke_native_recovery = Mock(return_value={"clientId": "sim-ios", "completed": True})
        with self.assertRaises(ValueError):
            handler.recovery_native_operation("native_recovery_begin_backup", {"clientId": "sim-ios"})
        handler._recovery_terminal = True
        handler._recovery_settled.clear()
        handler.recovery_native_operation("native_recovery_begin_backup", {"clientId": "sim-ios"})
        handler._invoke_native_recovery.assert_called_once()
        for operation in ("execute_script", "call_action", "run_recovery_journey"):
            with self.assertRaises(ValueError):
                handler.recovery_native_operation(operation, {})
        with self.assertRaises(EphemeralCapabilityBlocked):
            handler.invoke(
                "native_recovery_begin_backup", {"clientId": "sim-ios"},
                deadline_monotonic=time.monotonic() + 10, cancellation=threading.Event(),
            )

    def test_private_native_authority_is_digest_only(self):
        report = self.report()
        report["journey"] = {
            "scenario": "recovery", "conversationId": "conversation-1",
            "initialDevice": {"deviceId": "private-device", "sessionId": "private-session"},
            "normalProcessRestart": {"processId": 8765, "deviceIdentifier": "private-device"},
            "draftDiscarded": True,
        }
        projected = self.project(report)
        encoded = json.dumps(projected)
        for private in ("private-device", "private-session", "deviceId", "sessionId", "/private-source"):
            self.assertNotIn(private, encoded)
        self.assertEqual(projected["journey"]["conversationId"], "conversation-1")
        self.assertTrue(projected["journey"]["draftDiscarded"])
        self.assertEqual(len(projected["journey"]["initialDevice"]["observationDigest"]), 64)

    def test_digest_binds_source_and_run(self):
        report = self.report()
        report["journey"] = {"initialDevice": {"deviceId": "private-device"}}
        baseline = self.project(report)["journey"]["initialDevice"]
        other = project_recovery_report(
            report, source={"commit": "a" * 40, "workspaceDigest": "clean"},
            provisioning_run_id="another-run", evidence_run_id=self.evidence_run_id,
            evidence_workspace_id="a" * 16,
        )["journey"]["initialDevice"]
        self.assertNotEqual(baseline, other)

    def test_unknown_top_and_journey_fields_fail(self):
        for field in ("sessionId", "renamedAuthority"):
            report = self.report()
            report[field] = "private-value"
            with self.assertRaises(GateError):
                self.project(report)
            report = self.report()
            report["journey"] = {field: "private-value"}
            with self.assertRaises(GateError):
                self.project(report)

    def test_failed_original_assertion_is_retained(self):
        report = self.report()
        report["assertions"] = [{"name": "recovery:receiver-visible", "passed": False}]
        self.assertEqual(self.project(report)["assertions"], report["assertions"])
        report["assertions"][0]["deviceId"] = "private-value"
        with self.assertRaises(GateError):
            self.project(report)

    def test_known_native_startup_failure_keeps_closed_diagnostic_without_raw_text(self):
        report = self.report()
        report.update(
            status="FAIL", completionStatus="PARTIAL", proofStatus="UNPROVEN",
            reason="Recovery WDA installed executable differs from its original build",
            errorType="ProvisioningError",
        )
        projected = self.project(report)
        self.assertEqual(projected["failure"], {
            "stage": "native-runtime", "code": "native-build-bytes-mismatch",
        })
        self.assertNotIn("errorType", projected)
        self.assertNotIn(report["reason"], json.dumps(projected))

    def test_failure_text_and_cleanup_never_echo_native_input(self):
        report = self.report()
        report.update(status="FAIL", completionStatus="PARTIAL", proofStatus="UNPROVEN",
                      reason="private-native-input", errorType="private-native-input")
        report["cleanup"] = [{"clientId": "sim-ios", "resource": "appium-session",
                              "status": "failed", "reason": "private-native-input"}]
        encoded = json.dumps(self.project(report))
        self.assertNotIn("private-native-input", encoded)
        self.assertIn("Recovery cleanup operation failed", encoded)
        with self.assertRaises(GateError):
            project_recovery_cleanup([{"resource": "private-native-input", "status": "passed"}])

    def test_archive_enrollment_cleanup_retains_status_without_private_errors(self):
        for status in ("passed", "failed"):
            with self.subTest(status=status):
                report = self.report()
                report["cleanup"] = [{
                    "resource": "archive-destination-enrollment",
                    "status": status,
                    "errorType": "private-native-error",
                    "reason": "private-native-input",
                }]
                cleanup = self.project(report)["cleanup"]
                expected = {
                    "resource": "archive-destination-enrollment", "status": status,
                }
                if status == "failed":
                    expected["reason"] = "Recovery cleanup operation failed"
                self.assertEqual(cleanup, [expected])
                self.assertNotIn("private-native", json.dumps(cleanup))

    def test_recovery_child_has_no_raw_session_operations(self):
        handler = self.handler()
        self.assertEqual(handler.allowed_operations, ("run_recovery_journey",))
        with self.assertRaises(EphemeralCapabilityBlocked):
            handler.invoke("create_bound_session", {"clientId": "sim-ios"},
                           deadline_monotonic=time.monotonic() + 1, cancellation=threading.Event())
        handler._session_factory.assert_not_called()

    def test_extra_payload_and_terminal_replay_refuse_before_allocation(self):
        handler = self.handler()
        for payload in ({"clientId": "sim-ios"}, {"script": "private-script"}):
            with self.assertRaises(EphemeralCapabilityBlocked):
                handler.invoke("run_recovery_journey", payload,
                               deadline_monotonic=time.monotonic() + 1, cancellation=threading.Event())
        handler._recovery_terminal = True
        with self.assertRaises(EphemeralCapabilityBlocked):
            handler.invoke("run_recovery_journey", {},
                           deadline_monotonic=time.monotonic() + 1, cancellation=threading.Event())
        handler._session_factory.assert_not_called()

    def test_cancel_escapes_driver_retries_and_cleanup_uses_separate_allowance(self):
        handler = self.handler()
        handler._recovery_deadline = time.monotonic() + 10
        handler._recovery_cancellation.set()
        with self.assertRaises(SimulatorOperationCancelled):
            handler.recovery_guard()
        handler.begin_recovery_cleanup()
        self.assertGreater(handler.recovery_guard(), 0)
        handler._recovery_cleanup_deadline = time.monotonic() - 1
        with self.assertRaises(SimulatorOperationCancelled):
            handler.recovery_guard()

    def test_native_prompt_blocks_capture_before_http(self):
        session = SimpleNamespace(
            export_guard=Mock(side_effect=EphemeralCapabilityBlocked(
                "Native prompt cannot be exported", resource="mobile.simulator.appium-session",
            )),
            _request=Mock(),
        )
        for operation in (SimulatorAppiumSession.screenshot_bytes, SimulatorAppiumSession.get_webview_source):
            with self.assertRaises(EphemeralCapabilityBlocked):
                operation(session)
        session._request.assert_not_called()

    def test_fixed_metadata_cannot_carry_renamed_authority(self):
        for name in ("phase", "gate", "observedScope", "spec"):
            report = self.report()
            report[name] = "private-native-input"
            with self.assertRaises(GateError):
                self.project(report)

    def test_capture_refs_bind_workspace_gate_run_and_original_path(self):
        report = self.report()
        capture = {"clientId": "sim-ios"}
        for name, media in (("screenshot", "image/png"), ("dom", "text/html")):
            capture[name] = ArtifactRef(
                workspace_id="a" * 16, gate_id=report["gateId"], run_id=self.evidence_run_id,
                path=f"mobile-simulator-social/recovery/sim-ios/{name}", sha256="a" * 64,
                media_type=media,
            ).to_dict()
        report["captures"] = {"sim-ios": capture}
        self.assertEqual(self.project(report)["captures"], report["captures"])
        for field, value in (
            ("workspaceId", "b" * 16), ("gateId", "another-gate"),
            ("runId", "20261129T194621784952Z-22222222222222222222222222222222"),
            ("path", "another-report/dom"),
            ("mediaType", "text/plain"),
        ):
            with self.subTest(field=field):
                modified = json.loads(json.dumps(report))
                modified["captures"]["sim-ios"]["dom"][field] = value
                with self.assertRaises(GateError):
                    self.project(modified)

    def test_cleanup_allowance_cannot_be_renewed_and_quarantine_does_not_race_worker(self):
        handler = self.handler()
        handler.begin_recovery_cleanup()
        original_end = handler._recovery_cleanup_deadline
        handler.begin_recovery_cleanup()
        self.assertEqual(handler._recovery_cleanup_deadline, original_end)
        handler._recovery_settled.clear()
        handler._stop_all = Mock()
        self.assertFalse(handler.quarantine("cancel", deadline_monotonic=time.monotonic()))
        self.assertFalse(handler.close().closed)
        handler._stop_all.assert_not_called()

    def test_quarantine_aborts_real_io_before_waiting_for_worker(self):
        handler = self.handler()
        session = SimpleNamespace(session_id="owned-session", stop=Mock())
        handler._sessions["sim-ios"] = session
        handler._session_order.append("sim-ios")
        handler._recovery_settled.clear()
        events = []

        def abort(deadline):
            self.assertGreater(deadline, time.monotonic())
            events.append("native-stopped")
            handler._recovery_settled.set()
            return True

        handler._recovery_native_io_abort = abort
        self.assertTrue(handler.quarantine("cancel", deadline_monotonic=time.monotonic() + 1))
        self.assertEqual(events, ["native-stopped"])
        session.stop.assert_not_called()
        self.assertEqual(session.session_id, "")
        self.assertFalse(handler._sessions)

    def test_settled_socket_does_not_qualify_native_cleanup(self):
        handler = self.handler()
        handler._sessions["sim-ios"] = SimpleNamespace(session_id="owned-session", stop=Mock())
        handler._session_order.append("sim-ios")
        handler._recovery_native_io_abort = Mock(return_value=False)
        self.assertTrue(handler._recovery_settled.is_set())
        self.assertFalse(handler.quarantine("cancel", deadline_monotonic=time.monotonic() + 1))
        self.assertIn("sim-ios", handler._sessions)
        self.assertFalse(handler._closed)
        self.assertFalse(handler.close().closed)
        handler._sessions["sim-ios"].stop.assert_not_called()

    def test_failed_work_cleanup_aborts_instead_of_dismissing_or_exporting(self):
        handler = self.handler()
        handler._recovery_deadline = time.monotonic() - 1
        handler._native_recovery_prompt_clients.add("sim-ios")
        handler._sessions["sim-ios"] = SimpleNamespace(session_id="owned-session")
        handler._recovery_native_io_abort = Mock(return_value=True)
        handler._cancel_native_recovery_prompts = Mock()
        handler.begin_recovery_cleanup()
        handler._recovery_native_io_abort.assert_called_once()
        handler._cancel_native_recovery_prompts.assert_not_called()
        self.assertLessEqual(handler._recovery_cleanup_deadline - time.monotonic(), 4)
        self.assertIn("sim-ios", handler._native_recovery_prompt_clients)

    def test_native_output_export_is_denied_before_any_capture_command(self):
        with tempfile.TemporaryDirectory() as directory:
            writer = SimpleNamespace(write_bytes=Mock(), write_json=Mock())
            _, capture = ios_native_output_callbacks(
                directory=Path(directory), client_id="sim-ios", device="owned-device",
                application_id="com.test", writer=writer,
                capture_guard=Mock(side_effect=EphemeralCapabilityBlocked(
                    "Native prompt cannot be exported", resource="mobile.simulator.appium-session",
                )),
            )
            with patch("tooling.acceptance.gates.mobile.simulator_native_output.subprocess.run") as run:
                with self.assertRaises(EphemeralCapabilityBlocked):
                    capture()
                run.assert_not_called()
            writer.write_bytes.assert_not_called()
            writer.write_json.assert_not_called()

    def test_native_launch_uses_remaining_work_and_rechecks_after_command(self):
        with tempfile.TemporaryDirectory() as directory:
            guard = Mock(side_effect=[0.25, SimulatorOperationCancelled()])
            launch, _ = ios_native_output_callbacks(
                directory=Path(directory), client_id="sim-ios", device="owned-device",
                application_id="com.test", writer=Mock(), execution_guard=guard,
            )
            with patch("tooling.acceptance.gates.mobile.simulator_native_output.subprocess.run") as run:
                with self.assertRaises(SimulatorOperationCancelled):
                    launch()
                self.assertEqual(run.call_args.kwargs["timeout"], 0.25)
                self.assertEqual(run.call_count, 1)

    def test_failed_capture_after_physical_stop_does_not_leave_a_second_stopper(self):
        handler = self.handler()
        session = SimpleNamespace(session_id="owned-session")

        def stop():
            session.session_id = ""
            raise RuntimeError("capture failed after native stop")

        session.stop = stop
        handler._sessions["sim-ios"] = session
        handler._session_order.append("sim-ios")
        with self.assertRaises(RuntimeError):
            handler._stop_session("sim-ios")
        self.assertEqual(handler._sessions, {})
        self.assertEqual(handler._session_order, [])

    def test_session_creation_obeys_guard_before_any_native_or_http_launch(self):
        session = SimpleNamespace(
            platform="ios", automation_name="XCUITest", device=SimpleNamespace(identifier="owned"),
            build=SimpleNamespace(artifact="/tmp/test.app", application_id="com.test"),
            _required_port=Mock(return_value=1234), ios_launch=Mock(),
            _request=Mock(side_effect=SimulatorOperationCancelled()),
        )
        with self.assertRaises(SimulatorOperationCancelled):
            SimulatorAppiumSession.start(session)
        session.ios_launch.assert_not_called()

    def test_cancel_real_http_header_wait_closes_socket_and_settles_caller(self):
        accepted = threading.Event()
        server_saw_close = threading.Event()
        cancelled = threading.Event()

        class WaitingServer(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                accepted.set()
                self.connection.settimeout(2)
                try:
                    if not self.connection.recv(1):
                        server_saw_close.set()
                except OSError:
                    pass

            def log_message(self, *_args):
                pass

        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), WaitingServer)
        server_thread = threading.Thread(target=server.serve_forever, daemon=True)
        server_thread.start()
        transport = UrllibAppiumTransport(f"http://127.0.0.1:{server.server_port}")

        def guard():
            if cancelled.is_set():
                raise SimulatorOperationCancelled()
            return 10.0

        transport.execution_guard = guard
        outcome = []

        def request():
            try:
                transport.request("GET", "/session/owned/contexts")
            except BaseException as error:
                outcome.append(type(error))

        caller = threading.Thread(target=request)
        try:
            caller.start()
            self.assertTrue(accepted.wait(1))
            cancelled.set()
            caller.join(1)
            self.assertFalse(caller.is_alive())
            self.assertEqual(outcome, [SimulatorOperationCancelled])
            self.assertTrue(server_saw_close.wait(1))
        finally:
            cancelled.set()
            caller.join(2)
            server.shutdown()
            server.server_close()
            server_thread.join(1)


class RecoveryArchiveObservationTests(unittest.TestCase):
    selection = {"conversationId": "conversation", "messageIds": ["root", "reply"]}

    def observation(self):
        message = {
            "eventId": "root-event", "messageId": "root", "eventSequence": 2,
            "eventHash": "01" * 32, "committedAtUnixMs": 1000,
            "senderPtid": "alice", "senderDeviceId": "source-device",
            "originalPlaintextSha256": "02" * 32, "editedTextSha256": None,
            "editedAtUnixMs": None, "replyToMessageId": None, "threadRootMessageId": None,
            "retracted": False, "hiddenForActor": False,
        }
        reply = {
            **message, "eventId": "reply-event", "messageId": "reply", "eventSequence": 3,
            "editedTextSha256": "03" * 32, "editedAtUnixMs": 2000,
            "replyToMessageId": "root", "threadRootMessageId": "root",
        }
        return {
            "profileId": "profile", "stationPeerId": "station", "actorPtid": "alice",
            "deviceId": "source-device", "capturePhase": "source_persisted_before_backup",
            "rows": {
                "conversationId": "conversation",
                "authorityHead": {"eventSequence": 4, "eventHash": "04" * 32},
                "messages": [message, reply],
            },
        }

    def restored(self):
        return {
            **self.observation(), "deviceId": "fresh-device",
            "capturePhase": "after_restore_commit_before_activate",
        }

    def preserved(self, source=None, after=None, restored=None):
        destination = self.restored()
        require_archive_preserved(
            source or self.observation(), after or self.observation(), restored or destination,
            selection=self.selection,
            destination_scope={key: destination[key]
                               for key in ("profileId", "stationPeerId", "actorPtid", "deviceId")},
        )

    def test_exact_committed_source_and_pre_activation_rows_pass(self):
        self.preserved()

    def test_every_lost_persisted_field_is_rejected_not_defaulted(self):
        baseline = self.observation()
        for field in baseline["rows"]["messages"][1]:
            with self.subTest(field=field):
                changed = self.restored()
                del changed["rows"]["messages"][1][field]
                with self.assertRaises(GateError):
                    self.preserved(restored=changed)

    def test_sender_and_consumed_edit_changes_cannot_pass_with_matching_ids(self):
        for field, value in {
            "senderPtid": "other", "senderDeviceId": "other", "eventId": "other-event",
            "originalPlaintextSha256": "05" * 32, "editedTextSha256": "05" * 32,
            "editedAtUnixMs": 3000, "replyToMessageId": None, "threadRootMessageId": None,
        }.items():
            with self.subTest(field=field):
                changed = self.restored()
                changed["rows"]["messages"][1][field] = value
                with self.assertRaises(GateError):
                    self.preserved(restored=changed)

    def test_backup_source_drift_in_message_or_head_invalidates_the_freeze(self):
        for field in ("head", "message"):
            changed = self.observation()
            if field == "head":
                changed["rows"]["authorityHead"]["eventHash"] = "06" * 32
            else:
                changed["rows"]["messages"][1]["editedTextSha256"] = "06" * 32
            with self.assertRaisesRegex(GateError, "source changed"):
                self.preserved(after=changed)

    def test_missing_duplicate_wrong_order_or_extra_rows_fail(self):
        for action in ("missing", "duplicate", "reverse", "extra"):
            changed = self.restored()
            rows = changed["rows"]["messages"]
            if action == "missing":
                rows.pop()
            elif action == "duplicate":
                rows[1] = copy.deepcopy(rows[0])
            elif action == "reverse":
                rows.reverse()
            else:
                rows.append(copy.deepcopy(rows[0]))
            with self.assertRaises(GateError):
                self.preserved(restored=changed)

    def test_wrong_capture_phase_scope_or_reused_installation_fail(self):
        for field, value in {
            "capturePhase": "source_persisted_before_backup", "actorPtid": "bob",
            "stationPeerId": "other", "deviceId": "source-device",
        }.items():
            changed = self.restored()
            changed[field] = value
            with self.assertRaises(GateError):
                self.preserved(restored=changed)

    def test_bad_types_empty_authority_and_half_edit_fail(self):
        for field, value in {
            "eventSequence": True, "committedAtUnixMs": 0, "retracted": 0,
            "eventHash": "00" * 32, "editedTextSha256": None, "editedAtUnixMs": None,
        }.items():
            changed = self.observation()
            changed["rows"]["messages"][1][field] = value
            with self.assertRaises(GateError):
                require_archive_readback(
                    changed, selection=self.selection, phase="source_persisted_before_backup",
                )

    def test_ready_requires_the_visible_result_and_positive_same_epoch_inventory(self):
        result = {
            "operationId": "settings/1", "lifecycleGeneration": 3,
            "result": {"state": "ready", "revisionId": "revision-7", "recoveryEpoch": 7},
        }
        inventory = {
            "revisionId": "revision-7", "recoveryEpoch": 7,
            "endpointPrekeysAvailable": 4, "recoveryPrekeysAvailable": 4,
        }
        require_settings_backup_ready(result, inventory)
        for invalid in (
            None, True, {"completed": True},
            {**result, "result": {"state": "ready"}},
            {**result, "result": {**result["result"], "state": "no_pending_revision"}},
            {**result, "result": {**result["result"], "recoveryEpoch": True}},
        ):
            with self.assertRaises(GateError):
                require_settings_backup_ready(invalid, inventory)
        for field, value in {
            "revisionId": "other", "recoveryEpoch": 8,
            "endpointPrekeysAvailable": 0, "recoveryPrekeysAvailable": False,
        }.items():
            with self.assertRaises(GateError):
                require_settings_backup_ready(result, {**inventory, field: value})


def archive_tail_fixture():
    """Synthetic authority rows for the original parent's negative contracts."""
    ids = {kind: kind for kind in ("root", "quote", "thread", "edited", "control")}
    texts = {"root": "roottext", "quote": "quotetext", "thread": "threadtext",
             "edited": "originaltoken", "control": "controltoken"}
    digest = lambda text: hashlib.sha256(text.encode()).hexdigest()
    known = {identity: {"originalPlaintextSha256": digest(texts[identity]),
                        "editedTextSha256": digest("editedtoken") if identity == "edited" else None}
             for identity in ids}
    messages = [{
        "eventId": f"{identity}-event", "messageId": identity, "eventSequence": index + 1,
        "eventHash": "01" * 32, "committedAtUnixMs": 1000 + index,
        "senderPtid": "alice", "senderDeviceId": "source-device", **known[identity],
        "editedAtUnixMs": 2000 if identity == "edited" else None,
        "replyToMessageId": "root" if identity in {"quote", "thread"} else None,
        "threadRootMessageId": "root" if identity == "thread" else None,
        "retracted": False, "hiddenForActor": False,
    } for index, identity in enumerate(ids)]
    source = {
        "profileId": "profile", "stationPeerId": "station", "actorPtid": "alice",
        "deviceId": "source-device", "capturePhase": "source_persisted_before_backup",
        "rows": {"conversationId": "conversation",
                 "authorityHead": {"eventSequence": 10, "eventHash": "02" * 32},
                 "messages": messages},
    }
    restored = copy.deepcopy(source)
    restored.update(deviceId="fresh-device", capturePhase="after_restore_commit_before_activate")
    redaction = copy.deepcopy(restored)
    redaction["capturePhase"] = "source_persisted_before_backup"
    redaction["rows"]["messages"][3].update(
        retracted=True, originalPlaintextSha256=digest(""),
        editedTextSha256=None, editedAtUnixMs=None,
    )
    searches = {
        key: {"nativeMessageIds": expected,
              "visible": {"query": token, "messageIds": expected, "coverage": ["1"]}}
        for key, token, expected in (
            ("edited", "editedtoken", ["edited"]), ("original", "originaltoken", []),
            ("redactedEdited", "editedtoken", []), ("redactedOriginal", "originaltoken", []),
            ("control", "controltoken", ["control"]),
        )
    }
    return {
        "nativeInputProbe": {
            "cancelled": True, "maskedInputObserved": True, "scopeDigest": "03" * 32,
            "producer": {
                "compiledPolicyDigest": "04" * 32, "runningProducerChecked": True,
                "executableDigests": {"runner": "05" * 32, "library": "06" * 32, "test": "07" * 32},
                "xctest": {
                    "suppressionBeforeFormatting": True, "diagnosticFormatting": 0,
                    "suppressedDiagnosticCalls": 3, "reportActivities": False, "emitOSLogs": False,
                },
            },
            "applicationOutput": {
                "rawStreamsInspected": True,
                "launches": {"1": {"processId": 123, "streams": {
                    stream: "08" * 32 for stream in ("stdout", "stderr", "unified")
                }}},
            },
        },
        "selection": {"conversationId": "conversation", "messageIds": list(ids.values())},
        "messageIds": ids, "knownMessages": known, "source": source,
        "afterBackup": copy.deepcopy(source), "restored": restored,
        "destinationScope": {key: restored[key] for key in (
            "profileId", "stationPeerId", "actorPtid", "deviceId",
        )},
        "destinationPreparation": {
            "provenance": "machine-created", "progress": "present", "content": None,
            "providerId": "fresh-simulator", "preparation": {"beforeProviderIds": ["old-simulator"]},
            "observation": {"providerId": "fresh-simulator", "sessions": []},
            "source": {"head": "a" * 40, "workspaceDigest": "clean"},
        },
        "destinationAuthentication": {"stationPeerId": "station", "actorPtid": "alice"},
        "destinationBuildIdentity": {"sourceCommit": "a" * 40},
        "backupCompletion": {"operationId": "settings/1", "lifecycleGeneration": 1,
                             "result": {"state": "ready", "revisionId": "revision", "recoveryEpoch": 7}},
        "inventory": {"revisionId": "revision", "recoveryEpoch": 7,
                      "endpointPrekeysAvailable": 4, "recoveryPrekeysAvailable": 4},
        "visibleHistory": {
            "editedMessageId": "edited", "editedTextSha256": digest("editedtoken"), "editedLabel": "Edited",
            "quoteMessageId": "quote", "quoteTargetMessageId": "root", "quotePreview": "roottext",
            "thread": {"rootMessageId": "root", "replyMessageId": "thread",
                       "visibleMessageIds": ["root", "thread"]},
        },
        "search": searches, "redaction": redaction,
        "redactionUi": {"messageId": "edited", "controlMessageId": "control",
                        "bodyAbsent": True, "controlVisible": True},
        "continuation": {direction: {"messageId": f"continued-{direction}",
                                    "expectedPlaintextSha256": digest(direction),
                                    "plaintextSha256": digest(direction), "eventSequence": 20,
                                    "senderPtid": "alice" if direction == "forward" else "bob"}
                         for direction in ("forward", "reverse")},
        "receiverScopeBefore": {"appiumSessionId": "bob-appium", "providerId": "bob-simulator",
                               "scope": {"phase": "ACTIVE", "deviceId": "bob-device", "generation": 1,
                                         "activeActorPtid": "bob", "activeStationPeerId": "station"}},
        "receiverScopeAfter": {"appiumSessionId": "bob-appium", "providerId": "bob-simulator",
                              "scope": {"phase": "ACTIVE", "deviceId": "bob-device", "generation": 1,
                                        "activeActorPtid": "bob", "activeStationPeerId": "station"}},
        "captures": {
            stage: {
                "clientId": f"archive/{client}/{stage}",
                **{name: ArtifactRef(
                    workspace_id="a" * 16, gate_id="mobile-simulator-recovery-e2e",
                    run_id=RecoveryParentBoundaryTests.evidence_run_id,
                    path=f"mobile-simulator-social/recovery/archive/{client}/{stage}/{filename}",
                    sha256="b" * 64, media_type=media_type,
                ).to_dict() for name, media_type, filename in (
                    ("screenshot", "image/png", "screenshot.png"),
                    ("dom", "text/html", "web-dom.html"),
                )},
            } for stage, client in ARCHIVE_CAPTURE_CLIENTS.items()
        },
    }


class RecoveryMandatoryArchiveTailTests(unittest.TestCase):
    def test_tail_rejects_incomplete_native_input_observations(self):
        for path, value in (
            (("cancelled",), False), (("maskedInputObserved",), False),
            (("scopeDigest",), "invalid"), (("producer", "runningProducerChecked"), False),
            (("producer", "executableDigests", "test"), "invalid"),
            (("producer", "xctest", "suppressionBeforeFormatting"), 1),
            (("producer", "xctest", "diagnosticFormatting"), 1),
            (("producer", "xctest", "suppressedDiagnosticCalls"), 2),
            (("producer", "xctest", "reportActivities"), True),
            (("producer", "xctest", "emitOSLogs"), True),
            (("applicationOutput", "rawStreamsInspected"), False),
            (("applicationOutput", "launches"), {}),
            (("applicationOutput", "launches", "1", "streams"), {"stdout": "08" * 32}),
        ):
            with self.subTest(path=path):
                tail = archive_tail_fixture()
                node = tail["nativeInputProbe"]
                for key in path[:-1]:
                    node = node[key]
                node[path[-1]] = value
                with self.assertRaises(GateError):
                    require_archive_tail(tail)

    def complete_report(self):
        """Use the original assertion producer; this fixture is not product proof."""
        boundary = RecoveryParentBoundaryTests()
        report = boundary.report()
        report.update(status="PASS", completionStatus="DONE", proofStatus="PROVEN")
        report["journey"] = {
            "scenario": "recovery",
            **{key: f"synthetic-{key}" for key in _JOURNEY_IDS},
            **{key: True for key in _JOURNEY_FLAGS},
            **{key: {"syntheticObservation": True} for key in _JOURNEY_OBSERVATIONS},
            "archiveRecovery": archive_tail_fixture(),
            "commandRecoveryMode": "automatic", "postRecoveryReceiverElapsedMs": 1,
        }
        report["source"] = {"commit": "a" * 40, "workspaceDigest": "clean"}
        report["runtime"] = {"runtimeIdentityVerified": True}
        report["authentication"] = {
            client: {"stationPeerId": "station", "actorPtid": actor}
            for client, actor in (("sim-ios", "alice"), ("sim-ios-peer", "bob"))
        }
        report["actorIdentityPreparation"] = {
            client: {"prepared": True} for client in report["authentication"]
        }
        report["captures"] = {}
        for client in report["authentication"]:
            report["captures"][client] = {"clientId": client}
            for name, media_type, filename in (
                ("screenshot", "image/png", "screenshot.png"),
                ("dom", "text/html", "web-dom.html"),
            ):
                report["captures"][client][name] = ArtifactRef(
                    workspace_id="a" * 16, gate_id=report["gateId"],
                    run_id=boundary.evidence_run_id,
                    path=f"mobile-simulator-social/recovery/{client}/{filename}",
                    media_type=media_type, sha256="b" * 64,
                ).to_dict()
        report["assertions"] = SimulatorSocialGate._assertions_from_social_evidence(
            report_base=report,
            source_identity=report["source"], runtime_identity=report["runtime"],
            authentication=report["authentication"],
            actor_identity_preparation=report["actorIdentityPreparation"],
            captures=report["captures"], journey_result=report["journey"],
        )
        return report

    def test_complete_observations_validate_and_project_without_private_authority(self):
        report = self.complete_report()
        require_archive_tail(report["journey"]["archiveRecovery"])
        boundary = RecoveryParentBoundaryTests()
        result = boundary.project(report)
        encoded = json.dumps(result)
        self.assertNotIn("fresh-device", encoded)
        self.assertNotIn("originaltoken", encoded)
        self.assertEqual(result["status"], "PASS")
        self.assertEqual(
            result["journey"]["archiveRecovery"]["captures"],
            report["journey"]["archiveRecovery"]["captures"],
        )

    def test_archive_assertions_cannot_replace_the_original_pair_obligations(self):
        boundary = RecoveryParentBoundaryTests()
        report = self.complete_report()
        original_names = [
            item["name"] for item in report["assertions"]
            if not item["name"].startswith("recovery:archive:")
        ]
        self.assertEqual(len(original_names), 11)
        for name in original_names:
            for mode in ("missing", "failed", "duplicate"):
                with self.subTest(name=name, mode=mode):
                    changed = copy.deepcopy(report)
                    item = next(a for a in changed["assertions"] if a["name"] == name)
                    if mode == "missing":
                        changed["assertions"].remove(item)
                    elif mode == "failed":
                        item["passed"] = False
                    else:
                        changed["assertions"].append(dict(item))
                    with self.assertRaises(GateError):
                        boundary.project(changed)

    def test_archive_cannot_replace_or_downgrade_an_original_journey_step(self):
        boundary = RecoveryParentBoundaryTests()
        for field in _JOURNEY_IDS | _JOURNEY_FLAGS | _JOURNEY_OBSERVATIONS:
            for mode in ("missing", "null", "false"):
                with self.subTest(field=field, mode=mode):
                    report = self.complete_report()
                    if mode == "missing":
                        report["journey"].pop(field)
                    else:
                        report["journey"][field] = None if mode == "null" else False
                    with self.assertRaises(GateError):
                        boundary.project(report)

    def test_original_pair_observations_and_captures_are_required_for_pass(self):
        boundary = RecoveryParentBoundaryTests()
        for field in ("runtime", "source", "authentication", "actorIdentityPreparation", "captures"):
            with self.subTest(field=field):
                report = self.complete_report()
                report.pop(field)
                with self.assertRaises(GateError):
                    boundary.project(report)
        for field in ("authentication", "actorIdentityPreparation", "captures"):
            for client in ("sim-ios", "sim-ios-peer"):
                with self.subTest(field=field, client=client):
                    report = self.complete_report()
                    report[field].pop(client)
                    with self.assertRaises(GateError):
                        boundary.project(report)

    def test_every_archive_ui_stage_requires_current_run_native_and_dom_refs(self):
        boundary = RecoveryParentBoundaryTests()
        for stage in ARCHIVE_CAPTURE_CLIENTS:
            for mutation in ("missing", "foreign-run", "wrong-client", "wrong-media", "wrong-stage"):
                with self.subTest(stage=stage, mutation=mutation):
                    report = self.complete_report()
                    captures = report["journey"]["archiveRecovery"]["captures"]
                    if mutation == "missing":
                        captures.pop(stage)
                    elif mutation == "foreign-run":
                        captures[stage]["screenshot"]["runId"] = "20261129T194621784952Z-" + "2" * 32
                    elif mutation == "wrong-client":
                        captures[stage]["clientId"] = "archive/another-client/" + stage
                    elif mutation == "wrong-media":
                        captures[stage]["screenshot"]["mediaType"] = "text/plain"
                    else:
                        captures[stage]["dom"]["path"] = "mobile-simulator-social/recovery/unrelated/web-dom.html"
                    with self.assertRaises((GateError, ValueError)):
                        boundary.project(report)

    def test_every_missing_tail_observation_or_boolean_substitute_is_rejected(self):
        for field in archive_tail_fixture():
            for replacement in (None, True):
                with self.subTest(field=field, replacement=replacement):
                    archive = archive_tail_fixture()
                    archive[field] = replacement
                    with self.assertRaises((GateError, TypeError)):
                        require_archive_tail(archive)

    def test_pass_without_tail_or_mandatory_assertions_is_rejected(self):
        boundary = RecoveryParentBoundaryTests()
        for journey in (None, {"scenario": "recovery"}, {"archiveRecovery": True}):
            report = boundary.report()
            report.update(status="PASS", completionStatus="DONE", proofStatus="PROVEN", journey=journey)
            with self.assertRaises(GateError):
                boundary.project(report)
        report["journey"] = {"archiveRecovery": archive_tail_fixture()}
        report["assertions"] = [{"name": f"recovery:archive:{name}", "passed": True}
                                for name in ARCHIVE_ASSERTION_NAMES[:-1]]
        with self.assertRaises(GateError):
            boundary.project(report)

    def test_false_ready_partial_search_redaction_loss_and_bob_replacement_fail(self):
        mutations = (
            lambda a: a["backupCompletion"]["result"].update(state="no_pending_revision"),
            lambda a: a["inventory"].update(recoveryEpoch=8),
            lambda a: a["search"]["original"]["nativeMessageIds"].append("edited"),
            lambda a: a["search"]["redactedEdited"]["visible"].update(coverage=["2"]),
            lambda a: a["redaction"]["rows"]["messages"][3].update(editedTextSha256="03" * 32),
            lambda a: a["redaction"]["rows"]["messages"][4].update(retracted=True),
            lambda a: a["continuation"]["reverse"].update(plaintextSha256="04" * 32),
            lambda a: a["receiverScopeAfter"].update(appiumSessionId="replacement-bob"),
            lambda a: a["destinationPreparation"].update(content={"retained": True}),
            lambda a: a["destinationPreparation"]["observation"].update(sessions=["retained"]),
        )
        for mutate in mutations:
            archive = archive_tail_fixture()
            mutate(archive)
            with self.assertRaises(GateError):
                require_archive_tail(archive)


if __name__ == "__main__":
    unittest.main()
