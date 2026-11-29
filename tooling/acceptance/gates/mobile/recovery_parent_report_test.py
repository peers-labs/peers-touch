"""Negative contracts for the parent-only Recovery report and work guard."""
from __future__ import annotations

import json
import dataclasses
import http.server
import threading
import time
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from tooling.acceptance.core import ArtifactRef, ClientRuntime, EphemeralCapabilityBlocked, GateError
from tooling.acceptance.gates.mobile.recovery_parent_report import (
    project_recovery_cleanup, project_recovery_report,
)
from tooling.acceptance.gates.mobile.simulator_e2e import (
    SimulatorAppiumSession, SimulatorOperationCancelled, UrllibAppiumTransport,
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
        return SimulatorSocialGate._result_base(gate, "PASS")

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


if __name__ == "__main__":
    unittest.main()
