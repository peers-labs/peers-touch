"""Native producer policy regressions; these do not claim native product proof."""
from __future__ import annotations

import tempfile
import unittest
import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from tooling.acceptance.core import ProvisioningError
from tooling.acceptance.provisioners.mobile_recovery_native_policy import (
    prepare_recovery_wda, verify_recovery_wda_sources, verify_recovery_wda_runtime,
)


class RecoveryNativeProducerPolicyTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.source = Path(self.temporary.name) / "original"
        self.destination = Path(self.temporary.name) / "isolated"
        self.sources = {
            "WebDriverAgentLib/Categories/XCUIElement+FBTyping.m":
                "  NSString *name = text.length <= MAX_TEXT_ABBR_LEN\n"
                "    ? [NSString stringWithFormat:@\"Type '%@'\", text] : text;\n"
                "  XCSynthesizedEventRecord *eventRecord;\nshouldRedact:NO\n",
            "WebDriverAgentLib/Utilities/FBDebugLogDelegateDecorator.m":
                "- (void)logDebugMessage:(NSString *)logEntry\n{\n"
                "  [self.debugLogger logDebugMessage:logEntry];\n}\n@end\n",
            "WebDriverAgentLib/Routing/FBWebServer.m":
                "  [self initScreenshotsBroadcaster];\n",
            "WebDriverAgentRunner/UITestingUITests.m":
                '  if (NSProcessInfo.processInfo.environment[@"ENABLE_AUTOMATIC_SCREEN_RECORDINGS"]) {\n'
                "    [FBConfiguration enableScreenRecordings];\n}\n"
                "  [super setUp];\n",
            "WebDriverAgentLib/Commands/FBSessionCommands.m":
                '      @"ready" : @YES,\n',
            "WebDriverAgentLib/Utilities/FBLogger.m":
                'NSLog(@"%@", message);\nNSLogv(format, args);\n',
        }
        for name, value in self.sources.items():
            file = self.source / name
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_text(value)

    def prepare(self):
        return prepare_recovery_wda(source=self.source, destination=self.destination)

    def test_original_source_is_unchanged_and_xctest_event_contains_no_input_name(self):
        policy = self.prepare()
        verify_recovery_wda_sources(policy)
        for name, value in self.sources.items():
            self.assertEqual((self.source / name).read_text(), value)
        typing = (self.destination / "WebDriverAgentLib/Categories/XCUIElement+FBTyping.m").read_text()
        self.assertNotIn("stringWithFormat", typing)
        self.assertNotIn("shouldRedact:NO", typing)
        self.assertIn("shouldRedact:YES", typing)
        status = (self.destination / "WebDriverAgentLib/Commands/FBSessionCommands.m").read_text()
        self.assertIn(policy["digest"], status)

    def test_no_automatic_recording_or_debug_logger_forwarding_remains(self):
        self.prepare()
        runner = (self.destination / "WebDriverAgentRunner/UITestingUITests.m").read_text()
        self.assertNotIn("enableScreenRecordings", runner)
        self.assertNotIn("ENABLE_AUTOMATIC", runner)
        self.assertIn("disableScreenshots", runner)
        self.assertNotIn(
            "[self.debugLogger logDebugMessage:",
            (self.destination / "WebDriverAgentLib/Utilities/FBDebugLogDelegateDecorator.m").read_text(),
        )
        self.assertNotIn(
            "[self initScreenshotsBroadcaster]",
            (self.destination / "WebDriverAgentLib/Routing/FBWebServer.m").read_text(),
        )

    def test_changed_producer_or_added_source_invalidates_qualification(self):
        policy = self.prepare()
        producer = self.destination / "WebDriverAgentLib/Utilities/FBLogger.m"
        original = producer.read_text()
        producer.write_text(original + "NSLog(input);\n")
        with self.assertRaises(ProvisioningError):
            verify_recovery_wda_sources(policy)
        producer.write_text(original)
        (producer.parent / "NewLogger.m").write_text("NSLog(input);\n")
        with self.assertRaises(ProvisioningError):
            verify_recovery_wda_sources(policy)

    def test_unknown_typing_contract_is_refused_before_use(self):
        typing = self.source / "WebDriverAgentLib/Categories/XCUIElement+FBTyping.m"
        typing.write_text(typing.read_text() + "shouldRedact:NO\n")
        with self.assertRaises(ProvisioningError):
            self.prepare()

    def test_reusing_an_existing_policy_destination_is_refused(self):
        self.prepare()
        with self.assertRaises(ProvisioningError):
            self.prepare()

    def runtime_session(self, policy):
        return SimpleNamespace(
            ios_native_policy=policy, platform="ios", session_id="original-session",
            ports={"wda-local": 8101}, execution_guard=lambda: 5.0,
            transport=SimpleNamespace(cancel_native_io=lambda: None),
        )

    def test_runtime_requires_compiled_digest_from_bound_wda_port(self):
        policy = self.prepare()
        with patch("tooling.acceptance.gates.mobile.simulator_e2e.UrllibAppiumTransport") as transport:
            transport.return_value.request.return_value = {
                "ready": True, "ptNativeInputPolicy": policy["digest"],
            }
            session = self.runtime_session(policy)
            result = verify_recovery_wda_runtime(session)
            self.assertEqual(result["compiledPolicyDigest"], policy["digest"])
            self.assertEqual(transport.call_args.args, ("http://127.0.0.1:8101",))
            self.assertIs(transport.return_value.execution_guard, session.execution_guard)
            self.assertIs(transport.return_value.cancel_native_io, session.transport.cancel_native_io)
            transport.return_value.request.assert_called_once_with("GET", "/status")

    def test_original_unmodified_or_foreign_running_wda_is_rejected(self):
        policy = self.prepare()
        for status in [
            {"ready": True}, {"ready": True, "ptNativeInputPolicy": "other-policy"},
            {"ready": False, "ptNativeInputPolicy": policy["digest"]}, None,
        ]:
            with self.subTest(status=status), patch(
                "tooling.acceptance.gates.mobile.simulator_e2e.UrllibAppiumTransport",
            ) as transport:
                transport.return_value.request.return_value = status
                with self.assertRaises(ProvisioningError):
                    verify_recovery_wda_runtime(self.runtime_session(policy))

    def test_policy_change_during_status_read_is_rejected(self):
        policy = self.prepare()
        def read(*args):
            (self.destination / "WebDriverAgentLib/Utilities/FBLogger.m").write_text("changed")
            return {"ready": True, "ptNativeInputPolicy": policy["digest"]}
        with patch("tooling.acceptance.gates.mobile.simulator_e2e.UrllibAppiumTransport") as transport:
            transport.return_value.request.side_effect = read
            with self.assertRaises(ProvisioningError):
                verify_recovery_wda_runtime(self.runtime_session(policy))

    def test_runtime_status_uses_concrete_guarded_http_transport(self):
        policy = self.prepare()
        requests = []
        class StatusHandler(BaseHTTPRequestHandler):
            def do_GET(self):
                requests.append(self.path)
                body = json.dumps({"value": {
                    "ready": True, "ptNativeInputPolicy": policy["digest"],
                }}).encode()
                self.send_response(200)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            def log_message(self, *args):
                pass
        server = HTTPServer(("127.0.0.1", 0), StatusHandler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            session = self.runtime_session(policy)
            session.ports["wda-local"] = server.server_port
            self.assertTrue(verify_recovery_wda_runtime(session)["runningProducerChecked"])
            self.assertEqual(requests, ["/status"])
        finally:
            server.shutdown()
            server.server_close()
            thread.join(1)
