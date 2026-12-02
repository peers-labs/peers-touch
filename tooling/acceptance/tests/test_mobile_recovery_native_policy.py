"""Native producer policy regressions; these do not claim native product proof."""
from __future__ import annotations

import tempfile
import unittest
import json
import copy
import plistlib
import threading
import xml.etree.ElementTree as ET
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from tooling.acceptance.core import ProvisioningError
from tooling.acceptance.provisioners.mobile_recovery_native_policy import (
    prepare_recovery_wda, verify_recovery_wda_sources, verify_recovery_wda_runtime,
    _suppress_wda_log_expressions,
    _verify_recovery_wda_executable,
)


class RecoveryNativeProducerPolicyTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.source = Path(self.temporary.name) / "original"
        self.destination = Path(self.temporary.name) / "isolated"
        self.sources = {
            "WebDriverAgent.xcodeproj/project.pbxproj":
                "WDA = {isa = PBXFileReference; explicitFileType = wrapper.framework; "
                "includeInIndex = 0; path = WebDriverAgentLib.framework; sourceTree = BUILT_PRODUCTS_DIR; };\n"
                "TEST = {isa = PBXFileReference; explicitFileType = wrapper.cfbundle; "
                "includeInIndex = 0; path = WebDriverAgentRunner.xctest; sourceTree = BUILT_PRODUCTS_DIR; };\n"
                + 'OTHER_LDFLAGS = "";\n' * 4
                + (
                    'OTHER_LDFLAGS = (\n  "$(inherited)",\n  "-all_load",\n);\n'
                    'PRODUCT_BUNDLE_IDENTIFIER = com.facebook.WebDriverAgentRunner;\n'
                ) * 2,
            "WebDriverAgent.xcodeproj/xcshareddata/xcschemes/WebDriverAgentRunner.xcscheme":
                '<Scheme><TestAction shouldUseLaunchSchemeArgsEnv="YES" />\n'
                "<LaunchAction>\n      <EnvironmentVariables>\n"
                '<EnvironmentVariable key="USE_PORT" value="$(USE_PORT)" isEnabled="YES" />\n'
                "</EnvironmentVariables></LaunchAction></Scheme>",
            "WebDriverAgentLib/Categories/XCUIElement+FBTyping.m":
                "  NSString *name = text.length <= MAX_TEXT_ABBR_LEN\n"
                "    ? [NSString stringWithFormat:@\"Type '%@'\", text] : text;\n"
                "  XCSynthesizedEventRecord *eventRecord;\nshouldRedact:NO\n",
            "WebDriverAgentLib/Utilities/FBDebugLogDelegateDecorator.m":
                "+ (void)decorateXCTestLogger\n{\n}\n"
                "- (void)logDebugMessage:(NSString *)logEntry\n{\n"
                "  [self.debugLogger logDebugMessage:logEntry];\n}\n@end\n",
            "WebDriverAgentLib/Routing/FBWebServer.m":
                "  [self initScreenshotsBroadcaster];\n"
                "  [FBLogger verboseLog:routeParams.description];\n",
            "WebDriverAgentRunner/UITestingUITests.m":
                "  [FBDebugLogDelegateDecorator decorateXCTestLogger];\n"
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
        project = (self.destination / "WebDriverAgent.xcodeproj/project.pbxproj").read_text()
        self.assertEqual(project.count('"-Wl,-U,__XCTASLog"'), 6)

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
        self.assertNotIn(
            "routeParams.description",
            (self.destination / "WebDriverAgentLib/Routing/FBWebServer.m").read_text(),
        )

    def test_native_probe_uses_original_runner_imports_and_retains_zero_formatting_assertion(self):
        self.prepare()
        library = (self.destination / "WebDriverAgentLib/Utilities/FBDebugLogDelegateDecorator.m").read_text()
        runner = (self.destination / "WebDriverAgentRunner/UITestingUITests.m").read_text()
        for call in ('_XCINFLog(@"%@", sentinel);', '_XCTASLog(@"%@", sentinel);'):
            self.assertNotIn(call, library)
            self.assertIn(call, runner)
        self.assertIn("PTDiagnosticCalls >= before + 3", library)
        self.assertIn("PTDiagnosticFormatting == 0", library)
        self.assertIn(
            "[FBDebugLogDelegateDecorator decorateXCTestLogger];\n  PTProbeNativeDiagnostics();",
            runner,
        )
        self.assertIn("PTCompleteNativeDiagnosticProbe(before);", runner)
        self.assertIn("__interpose", library)

    def test_unknown_runner_linker_contract_is_rejected_before_build(self):
        project = self.source / "WebDriverAgent.xcodeproj/project.pbxproj"
        project.write_text(project.read_text().replace('"-all_load"', '"-foreign-linker"'))
        with self.assertRaisesRegex(ProvisioningError, "runner linker contract"):
            self.prepare()

    def test_runner_preloads_the_installed_original_library_and_preserves_inherited_environment(self):
        policy = self.prepare()
        scheme_path = Path("WebDriverAgent.xcodeproj/xcshareddata/xcschemes/WebDriverAgentRunner.xcscheme")
        scheme = ET.fromstring((self.destination / scheme_path).read_text())
        variables = {
            item.get("key"): item.get("value")
            for item in scheme.findall("LaunchAction/EnvironmentVariables/EnvironmentVariable")
        }
        self.assertEqual(variables["USE_PORT"], "$(USE_PORT)")
        self.assertEqual(
            variables["DYLD_INSERT_LIBRARIES"],
            "$(DYLD_INSERT_LIBRARIES):@executable_path/PlugIns/WebDriverAgentRunner.xctest/"
            "Frameworks/WebDriverAgentLib.framework/WebDriverAgentLib",
        )
        self.assertEqual(
            variables["DYLD_FRAMEWORK_PATH"],
            "@executable_path/PlugIns/WebDriverAgentRunner.xctest/Frameworks:"
            "$(DYLD_FRAMEWORK_PATH)",
        )
        self.assertIn(str(scheme_path), policy["files"])
        verify_recovery_wda_sources(policy)
        (self.destination / scheme_path).write_text(self.sources[str(scheme_path)])
        with self.assertRaisesRegex(ProvisioningError, "source changed"):
            verify_recovery_wda_sources(policy)

    def test_disabled_runner_environment_inheritance_is_rejected_before_build(self):
        scheme = self.source / "WebDriverAgent.xcodeproj/xcshareddata/xcschemes/WebDriverAgentRunner.xcscheme"
        scheme.write_text(scheme.read_text().replace('shouldUseLaunchSchemeArgsEnv="YES"', 'shouldUseLaunchSchemeArgsEnv="NO"'))
        with self.assertRaisesRegex(ProvisioningError, "launch contract changed"):
            self.prepare()

    def test_existing_runner_library_injection_is_not_overwritten(self):
        scheme = self.source / "WebDriverAgent.xcodeproj/xcshareddata/xcschemes/WebDriverAgentRunner.xcscheme"
        scheme.write_text(scheme.read_text().replace('key="USE_PORT"', 'key="DYLD_INSERT_LIBRARIES"'))
        with self.assertRaisesRegex(ProvisioningError, "launch contract changed"):
            self.prepare()

    def test_existing_runner_framework_override_is_not_overwritten(self):
        scheme = self.source / "WebDriverAgent.xcodeproj/xcshareddata/xcschemes/WebDriverAgentRunner.xcscheme"
        scheme.write_text(scheme.read_text().replace('key="USE_PORT"', 'key="DYLD_FRAMEWORK_PATH"'))
        with self.assertRaisesRegex(ProvisioningError, "launch contract changed"):
            self.prepare()

    def test_diagnostic_arguments_are_removed_including_nested_expressions_and_strings(self):
        original = (
            '[FBLogger logFmt:@"message [ \\" ]", [input description]];\n'
            '[FBLogger log:[NSString stringWithFormat:@"input %@", value]];\n'
            '[FBLogger verboseLog:/* [] */ input.description];\n'
            '[application send:value];\n'
        )
        suppressed = _suppress_wda_log_expressions(original)
        self.assertEqual(suppressed.count("((void)0);"), 3)
        self.assertNotIn("description", suppressed)
        self.assertNotIn("stringWithFormat", suppressed)
        self.assertIn("[application send:value]", suppressed)

    def test_unrecognized_unclosed_log_message_is_refused(self):
        with self.assertRaises(ProvisioningError):
            _suppress_wda_log_expressions('[FBLogger log:[input description];')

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
        policy = {**policy, "derivedDataPath": str(self.destination / "DerivedData")}
        return SimpleNamespace(
            ios_native_policy=policy, platform="ios", session_id="original-session",
            ports={"wda-local": 8101}, execution_guard=lambda: 5.0,
            transport=SimpleNamespace(cancel_native_io=lambda: None),
            device=SimpleNamespace(identifier="original-device"),
            ios_wda_bundle_id="com.facebook.WebDriverAgentRunner",
            _request=Mock(), _path=lambda suffix: "/session/original-session" + suffix,
        )

    def runtime_status(self, policy):
        return {
            "ready": True, "ptNativeInputPolicy": policy["digest"],
            "ptNativeXCTestPolicy": {
                "suppressionBeforeFormatting": True, "diagnosticFormatting": 0,
                "suppressedDiagnosticCalls": 3, "reportActivities": False, "emitOSLogs": False,
            },
            "ptNativeProducer": {
                "pid": 4241, "simulatorDevice": "original-device", "sessionId": "wda-session",
                "runnerExecutable": "/original/runner", "libraryExecutable": "/original/library",
            },
        }

    def bind_runtime_session(self, session, status):
        session._request.return_value = {"ptRecoveryWda": {
            "appiumSessionId": session.session_id, "wdaSessionId": "wda-session",
            "udid": session.device.identifier,
            "bootstrapPath": session.ios_native_policy["root"],
            "derivedDataPath": session.ios_native_policy["derivedDataPath"],
            "downstream": {"server": "127.0.0.1", "port": session.ports["wda-local"],
                           "scheme": "http", "base": ""},
            "status": status,
        }}

    def test_runtime_requires_compiled_digest_from_bound_wda_port(self):
        policy = self.prepare()
        with patch("tooling.acceptance.gates.mobile.simulator_e2e.UrllibAppiumTransport") as transport, patch(
            "tooling.acceptance.provisioners.mobile_recovery_native_policy._verify_recovery_wda_executable",
            return_value={"runner": "a" * 64, "library": "b" * 64},
        ):
            status = self.runtime_status(policy)
            transport.return_value.request.return_value = status
            session = self.runtime_session(policy)
            self.bind_runtime_session(session, status)
            result = verify_recovery_wda_runtime(session)
            self.assertEqual(result["compiledPolicyDigest"], policy["digest"])
            self.assertEqual(transport.call_args.args, ("http://127.0.0.1:8101",))
            self.assertIs(transport.return_value.execution_guard, session.execution_guard)
            self.assertIs(transport.return_value.cancel_native_io, session.transport.cancel_native_io)
            transport.return_value.request.assert_called_once_with("GET", "/status")

    def test_same_native_producer_accepts_advancing_suppression_counter(self):
        policy = self.prepare()
        with patch("tooling.acceptance.gates.mobile.simulator_e2e.UrllibAppiumTransport") as transport, patch(
            "tooling.acceptance.provisioners.mobile_recovery_native_policy._verify_recovery_wda_executable",
            return_value={"runner": "a" * 64, "library": "b" * 64, "test": "c" * 64},
        ) as executable:
            status = self.runtime_status(policy)
            status["ptNativeXCTestPolicy"]["suppressedDiagnosticCalls"] = 10
            later = copy.deepcopy(status)
            later["ptNativeXCTestPolicy"]["suppressedDiagnosticCalls"] = 12
            transport.return_value.request.return_value = status
            session = self.runtime_session(policy)
            self.bind_runtime_session(session, later)
            self.assertTrue(verify_recovery_wda_runtime(session)["runningProducerChecked"])
            executable.assert_called_once()

    def test_counter_progress_cannot_hide_changed_producer_or_unqualified_output(self):
        policy = self.prepare()
        for section, key, replacement in (
            ("ptNativeXCTestPolicy", "suppressedDiagnosticCalls", 9),
            ("ptNativeXCTestPolicy", "suppressedDiagnosticCalls", True),
            ("ptNativeXCTestPolicy", "suppressionBeforeFormatting", False),
            ("ptNativeXCTestPolicy", "suppressionBeforeFormatting", 1),
            ("ptNativeXCTestPolicy", "diagnosticFormatting", 1),
            ("ptNativeXCTestPolicy", "reportActivities", True),
            ("ptNativeXCTestPolicy", "emitOSLogs", True),
            ("ptNativeProducer", "pid", 4242),
            ("ptNativeProducer", "runnerExecutable", "/foreign/runner"),
        ):
            with self.subTest(section=section, key=key), patch(
                "tooling.acceptance.gates.mobile.simulator_e2e.UrllibAppiumTransport",
            ) as transport, patch(
                "tooling.acceptance.provisioners.mobile_recovery_native_policy._verify_recovery_wda_executable",
            ) as executable:
                status = self.runtime_status(policy)
                status["ptNativeXCTestPolicy"]["suppressedDiagnosticCalls"] = 10
                later = copy.deepcopy(status)
                later["ptNativeXCTestPolicy"]["suppressedDiagnosticCalls"] = 12
                later[section][key] = replacement
                transport.return_value.request.return_value = status
                session = self.runtime_session(policy)
                self.bind_runtime_session(session, later)
                with self.assertRaises(ProvisioningError):
                    verify_recovery_wda_runtime(session)
                executable.assert_not_called()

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
            return self.runtime_status(policy)
        with patch("tooling.acceptance.gates.mobile.simulator_e2e.UrllibAppiumTransport") as transport, patch(
            "tooling.acceptance.provisioners.mobile_recovery_native_policy._verify_recovery_wda_executable",
            return_value={},
        ):
            transport.return_value.request.side_effect = read
            session = self.runtime_session(policy)
            self.bind_runtime_session(session, self.runtime_status(policy))
            with self.assertRaises(ProvisioningError):
                verify_recovery_wda_runtime(session)

    def test_runtime_status_uses_concrete_guarded_http_transport(self):
        policy = self.prepare()
        requests = []
        status = self.runtime_status(policy)
        class StatusHandler(BaseHTTPRequestHandler):
            def do_GET(self):
                requests.append(self.path)
                body = json.dumps({"value": status}).encode()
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
            self.bind_runtime_session(session, status)
            with patch(
                "tooling.acceptance.provisioners.mobile_recovery_native_policy._verify_recovery_wda_executable",
                return_value={},
            ):
                self.assertTrue(verify_recovery_wda_runtime(session)["runningProducerChecked"])
            self.assertEqual(requests, ["/status"])
        finally:
            server.shutdown()
            server.server_close()
            thread.join(1)

    def test_same_marker_foreign_downstream_device_session_or_build_is_rejected(self):
        policy = self.prepare()
        for key, replacement in (
            ("appiumSessionId", "foreign"), ("wdaSessionId", "foreign"),
            ("udid", "foreign"), ("bootstrapPath", "/foreign"),
            ("derivedDataPath", "/foreign"),
            ("downstream", {"server": "127.0.0.1", "port": 8999, "scheme": "http", "base": ""}),
        ):
            with self.subTest(key=key), patch(
                "tooling.acceptance.gates.mobile.simulator_e2e.UrllibAppiumTransport",
            ) as transport, patch(
                "tooling.acceptance.provisioners.mobile_recovery_native_policy._verify_recovery_wda_executable",
            ) as executable:
                status = self.runtime_status(policy)
                transport.return_value.request.return_value = status
                session = self.runtime_session(policy)
                self.bind_runtime_session(session, status)
                session._request.return_value["ptRecoveryWda"][key] = replacement
                with self.assertRaises(ProvisioningError):
                    verify_recovery_wda_runtime(session)
                executable.assert_not_called()

    def test_running_installed_executables_must_match_original_build_and_actual_listener(self):
        policy = self.prepare()
        session = self.runtime_session(policy)
        installed, built, producer, replies = self.executable_fixture(session)
        library = "Frameworks/WebDriverAgentLib.framework/WebDriverAgentLib"
        def responses(values):
            return [SimpleNamespace(returncode=0, stdout=value) for value in values]
        with patch(
            "tooling.acceptance.provisioners.mobile_recovery_native_policy.subprocess.run",
            side_effect=responses(replies),
        ):
            self.assertEqual(set(_verify_recovery_wda_executable(session, producer)), {"runner", "library", "test"})
        for values in (["9999"], ["4241", "/foreign/Runner"]):
            with patch(
                "tooling.acceptance.provisioners.mobile_recovery_native_policy.subprocess.run",
                side_effect=responses(values),
            ), self.assertRaises(ProvisioningError):
                _verify_recovery_wda_executable(session, producer)
        (built / library).write_bytes(b"foreign-build-same-marker")
        with patch(
            "tooling.acceptance.provisioners.mobile_recovery_native_policy.subprocess.run",
            side_effect=responses(replies),
        ), self.assertRaises(ProvisioningError):
            _verify_recovery_wda_executable(session, producer)

    def test_framework_embedded_in_original_test_bundle_retains_full_executable_checks(self):
        session = self.runtime_session(self.prepare())
        library = "PlugIns/WebDriverAgentRunner.xctest/Frameworks/WebDriverAgentLib.framework/WebDriverAgentLib"
        installed, built, producer, replies = self.executable_fixture(session, library=library)
        with patch(
            "tooling.acceptance.provisioners.mobile_recovery_native_policy.subprocess.run",
            side_effect=[SimpleNamespace(returncode=0, stdout=value) for value in replies],
        ):
            self.assertEqual(set(_verify_recovery_wda_executable(session, producer)), {"runner", "library", "test"})
        producer["libraryExecutable"] = str(built / library)
        with patch(
            "tooling.acceptance.provisioners.mobile_recovery_native_policy.subprocess.run",
            side_effect=[SimpleNamespace(returncode=0, stdout=value) for value in replies],
        ), self.assertRaisesRegex(ProvisioningError, "selected a different executable"):
            _verify_recovery_wda_executable(session, producer)

    def executable_fixture(self, session, *, library="Frameworks/WebDriverAgentLib.framework/WebDriverAgentLib"):
        installed = Path(self.temporary.name) / "installed.app"
        built = Path(session.ios_native_policy["derivedDataPath"]) / "Build/Products/Debug/runner.app"
        test = "PlugIns/WebDriverAgentRunner.xctest/WebDriverAgentRunner"
        for path in (installed, built):
            (path / library).parent.mkdir(parents=True)
            (path / test).parent.mkdir(parents=True, exist_ok=True)
            (path / "Frameworks").mkdir(exist_ok=True)
            (path / "Runner").write_bytes(b"synthetic-nonsecret-runner")
            (path / library).write_bytes(b"synthetic-nonsecret-library")
            (path / test).write_bytes(b"synthetic-nonsecret-xctest")
            (path / "Frameworks/Auxiliary").write_bytes(b"synthetic-nonsecret-auxiliary")
            (path / "Info.plist").write_bytes(plistlib.dumps({
                "CFBundleIdentifier": "com.facebook.WebDriverAgentRunner.xctrunner",
                "CFBundleExecutable": "Runner",
            }))
            (path / library).parent.joinpath("Info.plist").write_bytes(plistlib.dumps({
                "CFBundleIdentifier": "com.facebook.WebDriverAgentLib",
                "CFBundleName": "WebDriverAgentLib", "CFBundleExecutable": "WebDriverAgentLib",
                "CFBundlePackageType": "FMWK",
            }))
            (path / test).parent.joinpath("Info.plist").write_bytes(plistlib.dumps({
                "CFBundleIdentifier": "com.facebook.WebDriverAgentRunner",
                "CFBundleName": "WebDriverAgentRunner", "CFBundleExecutable": "WebDriverAgentRunner",
                "CFBundlePackageType": "BNDL",
            }))
        producer = {
            "pid": 4241, "runnerExecutable": str(installed / "Runner"),
            "libraryExecutable": str(installed / library),
        }
        replies = ["4241", str(installed / "Runner"), str(installed),
                   f"p4241\nn{installed / 'Runner'}\nn{installed / library}\n"
                   f"n{installed / 'Frameworks/Auxiliary'}\nn{installed / test}", "4241"]
        return installed, built, producer, replies

    def test_xctest_missing_foreign_metadata_unmapped_or_mismatching_bytes_are_rejected(self):
        session = self.runtime_session(self.prepare())
        installed, built, producer, replies = self.executable_fixture(session)
        test = installed / "PlugIns/WebDriverAgentRunner.xctest/WebDriverAgentRunner"
        metadata = test.parent / "Info.plist"
        original_bytes, original_metadata = test.read_bytes(), metadata.read_bytes()
        for defect in ("missing", "foreign-metadata", "unmapped", "mismatching"):
            with self.subTest(defect=defect):
                values = list(replies)
                if defect == "missing":
                    test.unlink()
                elif defect == "foreign-metadata":
                    value = plistlib.loads(original_metadata)
                    value["CFBundleName"] = "Foreign"
                    metadata.write_bytes(plistlib.dumps(value))
                elif defect == "unmapped":
                    values[3] = values[3].replace(f"\nn{test}", "")
                else:
                    test.write_bytes(b"foreign-test-same-host-framework")
                with patch(
                    "tooling.acceptance.provisioners.mobile_recovery_native_policy.subprocess.run",
                    side_effect=[SimpleNamespace(returncode=0, stdout=value) for value in values],
                ), self.assertRaises(ProvisioningError):
                    _verify_recovery_wda_executable(session, producer)
                test.write_bytes(original_bytes)
                metadata.write_bytes(original_metadata)

    def test_unknown_test_product_is_rejected_before_build(self):
        project = self.source / "WebDriverAgent.xcodeproj/project.pbxproj"
        project.write_text(project.read_text().replace("WebDriverAgentRunner.xctest", "Foreign.xctest"))
        with self.assertRaisesRegex(ProvisioningError, "test product declaration"):
            self.prepare()

    def test_same_marker_responder_cannot_choose_runner_or_auxiliary_library(self):
        policy = self.prepare()
        session = self.runtime_session(policy)
        installed, built, producer, replies = self.executable_fixture(session)
        library = "Frameworks/WebDriverAgentLib.framework/WebDriverAgentLib"
        (installed / library).write_bytes(b"synthetic-foreign-wda")
        for selection in ("Runner", "Frameworks/Auxiliary"):
            with self.subTest(selection=selection), patch(
                "tooling.acceptance.gates.mobile.simulator_e2e.UrllibAppiumTransport",
            ) as transport, patch(
                "tooling.acceptance.provisioners.mobile_recovery_native_policy.subprocess.run",
                side_effect=[SimpleNamespace(returncode=0, stdout=value) for value in replies],
            ):
                status = self.runtime_status(policy)
                status["ptNativeProducer"].update(producer, libraryExecutable=str(installed / selection))
                self.bind_runtime_session(session, status)
                transport.return_value.request.return_value = status
                with self.assertRaises(ProvisioningError):
                    verify_recovery_wda_runtime(session)
