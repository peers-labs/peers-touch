from __future__ import annotations

import ast
import hashlib
import json
import shutil
import subprocess
import tempfile
import unittest
from contextlib import ExitStack
from pathlib import Path
from types import SimpleNamespace
from unittest import mock


ROOT = Path(__file__).resolve().parents[4]
RUNNER = ROOT / "tooling/acceptance/gates/agent/native_agent_runner.py"
CHAT_SUITE = ROOT / "tooling/acceptance/gates/agent/chat_native_suite.py"
HARNESS = ROOT / "apps/desktop/src/acceptance/agent/harness.ts"
GATES = ROOT / "tooling/acceptance/gates.yaml"
MATRIX = (
    ROOT
    / "tooling/acceptance/matrices/agent-core-lifecycle-native.yaml"
)
CLI_MATRIX = (
    ROOT
    / "tooling/acceptance/matrices/agent-cli-provider-primary-native.yaml"
)

class BrowserNativeCoordinateTests(unittest.TestCase):
    def runner(self):
        runner = mock.Mock()
        runner.runtime_binding.native_adapter.content_origin.return_value = None
        runner.tauri_driver.process_id = 314
        runner.driver.get_window_rect.return_value = {
            "x": 100, "y": 200, "width": 1200, "height": 840,
        }
        runner.driver.execute_script.return_value = True
        stack = runner.runtime_binding.native_adapter.window_stack_at_point.return_value
        stack.error = ""
        stack.point_owned_by.return_value = True
        return runner

    def test_retina_window_rect_is_already_in_logical_points(self):
        from tooling.acceptance.gates.agent import browser_dock_input_journey as owner

        runner = self.runner()
        box = {"shellWidth": 1200, "shellHeight": 800, "dpr": 2}
        self.assertEqual(owner.native_content_origin(runner, box), (100, 240))

    def test_embedded_pointer_does_not_scale_native_points_twice(self):
        from tooling.acceptance.gates.agent import browser_dock_input_journey as owner

        runner = self.runner()
        box = {"kind": "embedded", "x": 20, "y": 100, "width": 600, "height": 400,
               "naturalWidth": 600, "naturalHeight": 400, "dpr": 2,
               "shellWidth": 1200, "shellHeight": 800}
        owner.click_page_control(runner, box, {"x": 200, "y": 150})
        adapter = runner.runtime_binding.native_adapter
        adapter.window_stack_at_point.assert_called_once_with((320, 490))
        self.assertEqual(adapter.post_mouse.call_args.args[1], (320, 490))

    def test_other_process_cannot_receive_the_browser_pointer(self):
        from tooling.acceptance.gates.agent import browser_dock_input_journey as owner

        runner = self.runner()
        adapter = runner.runtime_binding.native_adapter
        adapter.window_stack_at_point.return_value.point_owned_by.return_value = False
        box = {"kind": "embedded", "x": 20, "y": 100, "width": 600, "height": 400,
               "naturalWidth": 600, "naturalHeight": 400, "dpr": 2,
               "shellWidth": 1200, "shellHeight": 800}
        with self.assertRaises(owner.JourneyError):
            owner.click_page_control(runner, box, {"x": 200, "y": 150})
        adapter.post_mouse.assert_not_called()


class BrowserCloseDiagnosticTests(unittest.TestCase):
    def test_failed_diagnostics_do_not_block_owned_tab_cleanup(self):
        from tooling.acceptance.gates.agent import browser_dock_fixture as owner

        for failure in (None, OSError("readback unavailable")):
            with self.subTest(failure=failure):
                runner = mock.Mock()
                runner.dom_evidence = {}
                runner.driver.execute_script.side_effect = failure
                runner.driver.execute_script.return_value = {"observed": True}
                runner.visible_element_state.return_value = False
                with mock.patch.object(owner, "browser_station_sessions", return_value=[]):
                    owner.close_browser_tab(runner, "owned-topic", "owned-tab")
                self.assertEqual(runner.driver.execute_script.call_count, 4)
                self.assertEqual(runner.click_visible.call_args_list[-1].args[0],
                                 '[data-pt-browser-tab-close="owned-tab"]')
                runner.wait_visible_element.assert_any_call(
                    "[data-pt-browser-start-url]", "owned tab is closed",
                )
                if failure:
                    errors = runner.dom_evidence["browserCloseDiagnosticErrors"]
                    self.assertEqual(len(errors), 4)
                    self.assertTrue(all(row["tabId"] == "owned-tab" for row in errors))
                else:
                    self.assertEqual(len(runner.dom_evidence["browserCloseAttempts"]), 4)


class BrowserNativePixelTests(unittest.TestCase):
    def test_negative_display_origin_samples_the_exact_window_pixels(self):
        from PIL import Image
        from tooling.acceptance.drivers.native.base import NativeWindowBounds
        from tooling.acceptance.gates.agent import browser_dock_input_journey as owner

        runner = BrowserNativeCoordinateTests().runner()
        runner.screenshots, runner.dom_evidence = {}, {}
        runner.runtime_binding.native_adapter.content_origin.return_value = (-1000, 140)
        box = {"x": 20, "y": 100, "width": 600, "height": 400,
               "shellWidth": 800, "shellHeight": 560}
        capture_point = (-395, 625)
        window = SimpleNamespace(owner_pid=314, window_id=71,
                                 bounds=NativeWindowBounds(-1000, 100, 800, 600))
        adapter = runner.runtime_binding.native_adapter

        def capture(path, **kwargs):
            self.assertEqual(kwargs, {"process_id": 314, "point": capture_point})
            image = Image.new("RGB", (1600, 1200), "black")
            image.putpixel((1210, 1050), owner.START_RGB)
            image.save(path)
            return window

        adapter.capture_window_screenshot.side_effect = capture
        with mock.patch.object(owner.sys, "platform", "darwin"):
            result = owner.display_native_frame(runner, box, owner.START_RGB)
        self.assertEqual(result["sampledRgb"], owner.START_RGB)
        self.assertEqual(result["nativePixelScale"], 2)
        self.assertEqual(runner.dom_evidence["nativeBrowserPixels"]["windowId"], 71)
        adapter.capture_screenshot.assert_not_called()

    def test_incompatible_backing_dimensions_fail_before_color_sample(self):
        from PIL import Image
        from tooling.acceptance.drivers.native.base import NativeWindowBounds
        from tooling.acceptance.gates.agent import browser_dock_input_journey as owner

        runner = BrowserNativeCoordinateTests().runner()
        runner.screenshots, runner.dom_evidence = {}, {}
        window = SimpleNamespace(owner_pid=314, window_id=71,
                                 bounds=NativeWindowBounds(100, 200, 1200, 840))

        def capture(path, **_kwargs):
            Image.new("RGB", (1200, 600), owner.START_RGB).save(path)
            return window

        runner.runtime_binding.native_adapter.capture_window_screenshot.side_effect = capture
        box = {"x": 20, "y": 100, "width": 600, "height": 400,
               "shellWidth": 1200, "shellHeight": 800}
        with mock.patch.object(owner.sys, "platform", "darwin"):
            with self.assertRaises(owner.JourneyError):
                owner.display_native_frame(runner, box, owner.START_RGB)
        self.assertEqual(runner.dom_evidence, {})


class BrowserNativeLoginTests(unittest.TestCase):
    def test_page_observes_trusted_input_without_clipboard_access(self):
        from tooling.acceptance.gates.agent import browser_dock_input_journey as owner

        runner = mock.Mock()
        runner.tauri_driver.process_id = 314
        adapter = runner.runtime_binding.native_adapter
        order = []
        adapter.replace_text_to_process.side_effect = lambda *_: order.append(("native", "same-process"))
        runner.invoke_readback_command.side_effect = lambda *_args: (
            order.append(("observation", "trusted-length")) or {"text": "input:password:6"}
        )
        owner.enter_browser_login_input(runner, {"sessionId": "owned"}, "password", "secret")
        adapter.replace_text_to_process.assert_called_once_with(314, "secret")
        self.assertEqual(order, [
            ("native", "same-process"), ("observation", "trusted-length"),
        ])
        adapter.read_clipboard.assert_not_called()
        adapter.write_clipboard.assert_not_called()
        adapter.post_key_to_process.assert_not_called()
        runner.driver.assert_not_called()

    def test_native_failure_survives_without_clipboard_cleanup(self):
        from tooling.acceptance.gates.agent import browser_dock_input_journey as owner

        runner = mock.Mock()
        runner.tauri_driver.process_id = 314
        adapter = runner.runtime_binding.native_adapter
        original = OSError("native input failed")
        adapter.replace_text_to_process.side_effect = original
        with self.assertRaises(OSError) as caught:
            owner.enter_browser_login_input(runner, {"sessionId": "owned"}, "password", "secret")
        self.assertIs(caught.exception, original)
        adapter.read_clipboard.assert_not_called()
        adapter.write_clipboard.assert_not_called()
        runner.invoke_readback_command.assert_not_called()

    def test_input_refusal_touches_no_clipboard(self):
        from tooling.acceptance.gates.agent import browser_dock_input_journey as owner

        runner = mock.Mock()
        runner.tauri_driver.process_id = 314
        adapter = runner.runtime_binding.native_adapter
        adapter.require_exclusive_input.side_effect = OSError("native isolation unavailable")
        with self.assertRaises(OSError):
            owner.enter_browser_login_input(runner, {"sessionId": "owned"}, "password", "secret")
        adapter.read_clipboard.assert_not_called()
        adapter.write_clipboard.assert_not_called()
        adapter.post_key_to_process.assert_not_called()
        adapter.replace_text_to_process.assert_not_called()

    def test_image_and_multi_format_clipboards_are_never_read_or_replaced(self):
        from tooling.acceptance.gates.agent import browser_dock_input_journey as owner

        for original in (
            {"public.png": b"image-only"},
            {"public.utf8-plain-text": b"text", "public.rtf": b"rich", "public.png": b"image"},
        ):
            with self.subTest(types=list(original)):
                runner = mock.Mock()
                runner.tauri_driver.process_id = 314
                adapter = runner.runtime_binding.native_adapter
                adapter.read_clipboard.side_effect = AssertionError("clipboard read")
                adapter.write_clipboard.side_effect = AssertionError("clipboard write")
                runner.invoke_readback_command.return_value = {"text": "input:password:6"}
                owner.enter_browser_login_input(runner, {"sessionId": "owned"}, "password", "secret")
                adapter.replace_text_to_process.assert_called_once_with(314, "secret")
                adapter.read_clipboard.assert_not_called()
                adapter.write_clipboard.assert_not_called()

    def test_actual_macos_font_produces_original_size_visual_only_challenge(self):
        from PIL import Image
        from tooling.acceptance.gates.agent import browser_dock_input_journey as owner
        import io

        if owner.sys.platform != "darwin":
            self.skipTest("requires the actual qualified macOS font")
        with Image.open(io.BytesIO(owner.browser_handoff_visual("876543"))) as image:
            self.assertEqual(image.size, (360, 120))
            self.assertLess(image.convert("L").getextrema()[0], 255)


class NativeAgentInputRestorationTests(unittest.TestCase):
    def attempt(self, *, primary_error=None, cleanup_error=None):
        from tooling.acceptance.gates.agent import native_agent_runner as owner

        runner = owner.AgentNativeJourney.__new__(owner.AgentNativeJourney)
        runner.runtime_binding = mock.Mock()
        adapter = runner.runtime_binding.native_adapter
        adapter.read_clipboard.return_value = b"original clipboard"
        adapter.write_clipboard.side_effect = [None, cleanup_error]
        runner.click_visible = mock.Mock()
        runner.press_native_key = mock.Mock()
        with mock.patch.object(
            owner, "wait_until",
            side_effect=primary_error,
            return_value={"value": "new input", "focused": True},
        ):
            try:
                result = runner.replace_native_input("textarea", "new input")
            finally:
                self.assertEqual(adapter.write_clipboard.call_args_list, [
                    mock.call(b"new input"), mock.call(b"original clipboard"),
                ])
                self.assertEqual(runner.press_native_key.call_args_list, [
                    mock.call(owner.NativeKey.A, modifiers=(owner.NativeModifier.PRIMARY,)),
                    mock.call(owner.NativeKey.V, modifiers=(owner.NativeModifier.PRIMARY,)),
                ])
        return result

    def test_success_restores_exact_original_clipboard(self):
        self.assertEqual(self.attempt(), {"value": "new input", "focused": True})

    def test_clear_deletes_selection_without_pasting(self):
        from tooling.acceptance.gates.agent import native_agent_runner as owner

        runner = owner.AgentNativeJourney.__new__(owner.AgentNativeJourney)
        runner.runtime_binding = mock.Mock()
        adapter = runner.runtime_binding.native_adapter
        adapter.read_clipboard.return_value = b"original clipboard"
        runner.click_visible = mock.Mock()
        runner.press_native_key = mock.Mock()
        with mock.patch.object(owner, "wait_until", return_value={"value": "", "focused": True}):
            self.assertEqual(runner.replace_native_input("textarea", ""),
                             {"value": "", "focused": True})
        self.assertEqual(runner.press_native_key.call_args_list, [
            mock.call(owner.NativeKey.A, modifiers=(owner.NativeModifier.PRIMARY,)),
            mock.call(owner.NativeKey.DELETE),
        ])
        adapter.write_clipboard.assert_called_once_with(b"original clipboard")

    def test_input_failure_remains_original_when_restore_succeeds(self):
        original = RuntimeError("native input timeout")
        with self.assertRaises(RuntimeError) as caught:
            self.attempt(primary_error=original)
        self.assertIs(caught.exception, original)

    def test_both_failures_preserve_input_as_primary(self):
        original = RuntimeError("native input timeout")
        cleanup = OSError("clipboard restoration denied")
        with self.assertRaises(ExceptionGroup) as caught:
            self.attempt(primary_error=original, cleanup_error=cleanup)
        self.assertEqual(caught.exception.exceptions, (original, cleanup))
        self.assertIs(caught.exception.__cause__, original)

    def test_success_with_failed_restoration_is_not_reported_as_pass(self):
        cleanup = OSError("clipboard restoration denied")
        with self.assertRaises(OSError) as caught:
            self.attempt(cleanup_error=cleanup)
        self.assertIs(caught.exception, cleanup)


class NativeAgentRecoveryDiagnosticTests(unittest.TestCase):
    def test_both_recovery_handlers_keep_primary_and_attempt_each_readback(self):
        from tooling.acceptance.gates.agent import native_agent_runner as owner

        source = ast.parse(RUNNER.read_text())
        labels = (
            "receive_response_for_original_input",
            "receive_response_after_explicit_rebind",
        )
        for label in labels:
            blocks = [
                node for node in ast.walk(source)
                if isinstance(node, ast.Try)
                and isinstance(node.body[0], ast.Assign)
                and isinstance(node.body[0].value, ast.Call)
                and isinstance(node.body[0].value.func, ast.Attribute)
                and node.body[0].value.func.attr == "step"
                and node.body[0].value.args
                and isinstance(node.body[0].value.args[0], ast.Constant)
                and node.body[0].value.args[0].value == label
            ]
            self.assertEqual(len(blocks), 1)
            function = ast.parse(
                "def execute(self, conversation_id, turn_id):\n    pass\n",
            )
            function.body[0].body = blocks[0:1]
            namespace = {
                "JourneyError": owner.JourneyError,
                "LIVE_TURN_TIMEOUT": owner.LIVE_TURN_TIMEOUT,
                "wait_until": mock.Mock(),
                "recovered_or_rebind": mock.Mock(),
                "response_after_rebind": mock.Mock(),
            }
            exec(compile(ast.fix_missing_locations(function), str(RUNNER), "exec"), namespace)
            for conversation_failed, attempts_failed in ((False, False), (True, False), (False, True), (True, True)):
                with self.subTest(handler=label, conversation_failed=conversation_failed, attempts_failed=attempts_failed):
                    runner = owner.AgentNativeJourney.__new__(owner.AgentNativeJourney)
                    runner.station_readback = {
                        "connectionRecoveryObserved": {"stale": True},
                        "connectionRecoveryAttempts": {"stale": True},
                    }
                    primary = owner.JourneyError("original recovery timeout")
                    runner.step = mock.Mock(side_effect=primary)
                    runner.conversation_readback = mock.Mock(
                        side_effect=OSError("conversation unavailable") if conversation_failed else None,
                        return_value={"conversation": "original"},
                    )
                    runner.harness = mock.Mock(
                        side_effect=RuntimeError("attempts unavailable") if attempts_failed else None,
                        return_value={"turn": "original"},
                    )
                    with self.assertRaises(owner.JourneyError) as caught:
                        namespace["execute"](runner, "conversation-original", "turn-original")
                    self.assertIs(caught.exception, primary)
                    runner.conversation_readback.assert_called_once_with("conversation-original")
                    runner.harness.assert_called_once_with(
                        "getFoundationTurnEvidence",
                        {"conversationId": "conversation-original", "turnId": "turn-original"},
                    )
                    errors = runner.station_readback["connectionRecoveryDiagnosticErrors"]
                    self.assertEqual(errors, [
                        *([{"readback": "connectionRecoveryObserved", "type": "OSError",
                            "error": "conversation unavailable"}] if conversation_failed else []),
                        *([{"readback": "connectionRecoveryAttempts", "type": "RuntimeError",
                            "error": "attempts unavailable"}] if attempts_failed else []),
                    ])
                    self.assertEqual("connectionRecoveryObserved" in runner.station_readback, not conversation_failed)
                    self.assertEqual("connectionRecoveryAttempts" in runner.station_readback, not attempts_failed)


class CliCancellationAdmissionDiagnosticTests(unittest.TestCase):
    def test_harness_rechecks_original_turn_after_diagnostics_await(self):
        script = r"""
        const assert = require('node:assert/strict');
        const fs = require('node:fs');
        const path = require('node:path');
        const root = process.argv[1];
        const ts = require(require.resolve('typescript', {paths: [path.join(root, 'apps/desktop')]}));
        const filename = path.join(root, 'apps/desktop/src/acceptance/agent/harness.ts');
        const source = ts.createSourceFile(filename, fs.readFileSync(filename, 'utf8'),
          ts.ScriptTarget.Latest, true);
        const methods = [];
        function find(node) {
          if (ts.isMethodDeclaration(node)
            && node.name?.getText(source) === 'getCliProviderActiveTurn') methods.push(node);
          ts.forEachChild(node, find);
        }
        find(source);
        assert.equal(methods.length, 1);
        const code = ts.transpileModule(`const owner = {${methods[0].getText(source)}};`, {
          compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS},
        }).outputText;
        let state;
        let transition;
        let mismatch;
        let reads;
        const reset = () => {
          state = {operations: {conversation: {turnId: 'original-turn', status: 'running'}}};
          mismatch = '';
          reads = 0;
        };
        const api = {
          exportAgentTurnDiagnostics: async () => {
            reads++;
            state = {operations: transition === 'removed' ? {} : {conversation: {
              turnId: transition === 'replaced' ? 'successor-turn' : 'original-turn',
              status: transition === 'replaced' ? 'running' : transition,
            }}};
            return {replay: {
              turnId: mismatch === 'diagnostics' ? 'foreign-turn' : 'original-turn',
              conversationId: 'conversation',
              attempts: [{index: 1, runtimeSnapshot: {
                runtimeKind: 2, externalSessionId: 'original-session', externalSessionEpoch: 7n,
              }}],
            }};
          },
          getAgentConversation: async () => ({runtime_binding: {
            runtime_kind: 2,
            external_session_id: mismatch === 'binding' ? 'foreign-session' : 'original-session',
            external_session_epoch: '7',
          }}),
        };
        const owner = Function('useChatStore', 'api', 'evidenceValue', `${code}; return owner;`)(
          {getState: () => state}, api, value => value);
        (async () => {
          for (transition of ['completed', 'failed', 'cancelled', 'removed', 'replaced', 'running']) {
            reset();
            const observed = await owner.getCliProviderActiveTurn({conversationId: 'conversation'});
            assert.equal(observed.status, transition === 'removed' ? ''
              : transition === 'replaced' ? 'running' : transition);
            assert.equal(observed.turnId, transition === 'removed' ? ''
              : transition === 'replaced' ? 'successor-turn' : 'original-turn');
            assert.equal('runtimeSnapshot' in observed, transition === 'running');
          }
          for (mismatch of ['diagnostics', 'binding']) {
            const expected = mismatch;
            reset();
            mismatch = expected;
            transition = 'completed';
            await assert.rejects(
              owner.getCliProviderActiveTurn({conversationId: 'conversation'}),
              new RegExp(expected === 'diagnostics'
                ? 'cliActiveTurnDiagnosticsMismatch' : 'cliActiveTurnBindingMismatch'));
          }
          reset();
          state = {operations: {}};
          assert.deepEqual(await owner.getCliProviderActiveTurn({conversationId: 'conversation'}),
            {turnId: '', status: ''});
          assert.equal(reads, 0);
        })().catch(error => {console.error(error); process.exitCode = 1;});
        """
        result = subprocess.run(
            ["node", "-e", script, str(ROOT)],
            cwd=ROOT, capture_output=True, text=True, check=False,
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_timeout_retains_only_last_original_admission_metadata(self):
        from tooling.acceptance.gates.agent import native_agent_runner as owner

        runner = owner.AgentNativeJourney.__new__(owner.AgentNativeJourney)
        runner.station_readback = {"cliCancellationAdmission": {"stale": True}}
        runner.harness = mock.Mock(side_effect=[
            {"turnId": "", "status": "", "privateBody": "must not retain"},
            {"turnId": "original-turn", "status": "waiting_for_approval",
             "privateBody": "must not retain"},
        ])
        primary = owner.JourneyError("original CLI Turn admission timeout")

        def original_wait(predicate, description, timeout):
            self.assertEqual(description, "original CLI Turn admitted")
            self.assertEqual(timeout, 30)
            self.assertIsNone(predicate())
            self.assertIsNone(predicate())
            raise primary

        with mock.patch.object(owner, "wait_until", side_effect=original_wait):
            with self.assertRaises(owner.JourneyError) as caught:
                runner.wait_cli_cancellation_admission("original-conversation")
        self.assertIs(caught.exception, primary)
        self.assertEqual(runner.station_readback["cliCancellationAdmission"],
                         {"turnId": "original-turn", "status": "waiting_for_approval"})
        self.assertEqual(runner.harness.call_args_list, [
            mock.call("getCliProviderActiveTurn", {"conversationId": "original-conversation"}),
            mock.call("getCliProviderActiveTurn", {"conversationId": "original-conversation"}),
        ])

    def test_running_turn_still_requires_original_runtime_snapshot(self):
        from tooling.acceptance.gates.agent import native_agent_runner as owner

        runner = owner.AgentNativeJourney.__new__(owner.AgentNativeJourney)
        runner.station_readback = {}
        snapshot = {"runtimeKind": 2, "externalSessionId": "original-session",
                    "externalSessionEpoch": "7", "privateBody": "must not retain"}
        original = {"turnId": "original-turn", "status": "running",
                    "runtimeSnapshot": snapshot}
        runner.harness = mock.Mock(side_effect=[
            {"turnId": "original-turn", "status": "running"}, original,
        ])

        def original_wait(predicate, description, timeout):
            self.assertIsNone(predicate())
            return predicate()

        with mock.patch.object(owner, "wait_until", side_effect=original_wait):
            self.assertIs(runner.wait_cli_cancellation_admission("original-conversation"), original)
        self.assertEqual(runner.station_readback["cliCancellationAdmission"], {
            "turnId": "original-turn", "status": "running", "runtimeSnapshot": {
                "runtimeKind": 2, "externalSessionId": "original-session",
                "externalSessionEpoch": "7",
            },
        })

    def test_original_harness_error_removes_stale_observation_and_propagates(self):
        from tooling.acceptance.gates.agent import native_agent_runner as owner

        runner = owner.AgentNativeJourney.__new__(owner.AgentNativeJourney)
        runner.station_readback = {"cliCancellationAdmission": {"stale": True}}
        primary = owner.JourneyError("original harness failed")
        runner.harness = mock.Mock(side_effect=primary)
        with mock.patch.object(owner, "wait_until", side_effect=lambda predicate, *args, **kwargs: predicate()):
            with self.assertRaises(owner.JourneyError) as caught:
                runner.wait_cli_cancellation_admission("original-conversation")
        self.assertIs(caught.exception, primary)
        self.assertNotIn("cliCancellationAdmission", runner.station_readback)


class BrowserHandoffFailureTests(unittest.TestCase):
    def test_failed_initial_provider_read_acquires_no_site_resources(self):
        source = ast.parse((ROOT / "tooling/acceptance/gates/agent/browser_dock_input_journey.py").read_text())
        function = next(node for node in source.body if isinstance(node, ast.FunctionDef)
                        and node.name == "run_browser_handoff")
        start = next(index for index, node in enumerate(function.body)
                     if isinstance(node, ast.Assign) and isinstance(node.targets[0], ast.Name)
                     and node.targets[0].id == "offset")
        end = next(index for index, node in enumerate(function.body)
                   if isinstance(node, ast.Try) and node.finalbody)
        wrapped = ast.parse("def acquire():\n    pass\n")
        wrapped.body[0].body = function.body[start:end]
        provider, server, thread = mock.Mock(), mock.Mock(), mock.Mock()
        primary = OSError("initial provider read failed")
        provider.snapshot.side_effect = primary
        namespace = {"provider": provider, "ThreadingHTTPServer": server, "Thread": thread,
                     "LoginPage": mock.Mock()}
        exec(compile(ast.fix_missing_locations(wrapped), "browser-site-acquisition", "exec"), namespace)
        with self.assertRaises(OSError) as caught:
            namespace["acquire"]()
        self.assertIs(caught.exception, primary)
        server.assert_not_called()
        thread.assert_not_called()

    def test_each_failed_observation_is_attempted_and_stale_values_removed(self):
        from tooling.acceptance.gates.agent import browser_dock_input_journey as owner

        turn = {"turnId": "owned-turn", "conversationId": "owned-topic"}
        for failed in range(16):
            with self.subTest(failed=failed):
                runner = mock.Mock(station_readback={}, dom_evidence={}, screenshots={})
                outputs = [
                    (runner.station_readback, "browserHandoffFailureSnapshot", runner.runtime_snapshot),
                    (runner.station_readback, "browserHandoffFailureTurn", mock.Mock()),
                    (runner.dom_evidence, "browserHandoffFailure", runner.driver.execute_script),
                    (runner.screenshots, "handoff-first-failure-before-cleanup", runner.driver.get_screenshot_as_png),
                ]
                for index, (target, key, observe) in enumerate(outputs):
                    target[key] = "stale"
                    observe.return_value = "fresh"
                    observe.side_effect = RuntimeError(key) if failed & (1 << index) else None
                with mock.patch.object(owner, "turn_diagnostics", outputs[1][2]):
                    owner.collect_browser_handoff_failure(runner, turn)
                for index, (target, key, observe) in enumerate(outputs):
                    observe.assert_called_once()
                    self.assertEqual(target.get(key), None if failed & (1 << index) else "fresh")
                self.assertEqual(len(runner.station_readback["browserHandoffDiagnosticErrors"]), failed.bit_count())

    def test_cleanup_uses_owned_turn_even_when_another_task_is_visible(self):
        from tooling.acceptance.gates.agent import browser_dock_input_journey as owner

        turn = {"turnId": "owned-turn", "conversationId": "owned-topic"}
        for visible_turn in ("other-turn", "owned-turn"):
            for request_id in (None, "owned-request"):
                with self.subTest(visible_turn=visible_turn, request_id=request_id):
                    runner = mock.Mock(station_readback={})
                    runner.runtime_snapshot.return_value = {"operation": {"turnId": visible_turn, "status": "completed"}}
                    with mock.patch.object(owner, "turn_diagnostics", return_value={
                        **turn, "agentId": "owned-agent", "status": 1,
                    }), mock.patch.object(owner, "wait_until"), mock.patch.object(
                        owner, "cancel_browser_fixture_turn",
                    ) as cancel:
                        owner.cleanup_browser_handoff_task(runner, "owned-agent", "owned-topic", turn, request_id)
                    if visible_turn == "owned-turn" and request_id:
                        runner.click_visible.assert_called_once()
                        cancel.assert_not_called()
                    else:
                        runner.click_visible.assert_not_called()
                        cancel.assert_called_once_with(runner, "owned-turn")

    def test_cleanup_refuses_foreign_owner_and_leaves_settled_task_alone(self):
        from tooling.acceptance.gates.agent import browser_dock_input_journey as owner

        turn = {"turnId": "owned-turn", "conversationId": "owned-topic"}
        for agent, topic, status in (("foreign-agent", "owned-topic", 1),
                                     ("owned-agent", "foreign-topic", 1), ("owned-agent", "owned-topic", 11)):
            runner = mock.Mock(station_readback={})
            with mock.patch.object(owner, "turn_diagnostics", return_value={
                **turn, "conversationId": topic, "agentId": agent, "status": status,
            }), mock.patch.object(owner, "cancel_browser_fixture_turn") as cancel:
                if status == 11:
                    owner.cleanup_browser_handoff_task(runner, "owned-agent", "owned-topic", turn, "request")
                else:
                    with self.assertRaises(owner.JourneyError):
                        owner.cleanup_browser_handoff_task(runner, "owned-agent", "owned-topic", turn, "request")
            runner.click_visible.assert_not_called()
            cancel.assert_not_called()

    def test_primary_failure_survives_observations_and_all_cleanup_attempts(self):
        from tooling.acceptance.gates.agent import browser_dock_input_journey as owner

        source = ast.parse((ROOT / "tooling/acceptance/gates/agent/browser_dock_input_journey.py").read_text())
        function = next(node for node in source.body if isinstance(node, ast.FunctionDef)
                        and node.name == "run_browser_handoff")
        block = next(node for node in function.body if isinstance(node, ast.Try) and node.finalbody)
        wrapped = ast.parse("def exercise():\n    pass\n")
        wrapped.body[0].body = [ast.Try(
            body=ast.parse("if injected_primary is not None:\n    raise injected_primary").body,
            handlers=block.handlers, orelse=[], finalbody=block.finalbody,
        )]
        for primary in (None, owner.JourneyError("original wait timed out")):
            with self.subTest(primary=primary):
                runner = mock.Mock(station_readback={}, journey_evidence={})
                runner.runtime_snapshot.side_effect = OSError("runtime disconnected")
                provider, server, worker = mock.Mock(), mock.Mock(), mock.Mock()
                provider.snapshot.side_effect = OSError("provider readback failed")
                worker.is_alive.return_value = True
                task_cleanup = mock.Mock(side_effect=OSError("owned cancellation failed"))
                tab_cleanup = mock.Mock(side_effect=OSError("owned tab close failed"))
                namespace = {
                    "sys": __import__("sys"), "injected_primary": primary, "runner": runner,
                    "provider": provider, "server": server, "worker": worker, "offset": 0,
                    "agent": "owned-agent", "topic": "owned-topic", "turn": None,
                    "tab_id": "owned-tab", "request_id": None, "logins": [],
                    "login_diagnostics": [], "submissions": [],
                    "require": owner.require,
                    "collect_browser_handoff_failure": mock.Mock(),
                    "cleanup_browser_handoff_task": task_cleanup, "close_browser_tab": tab_cleanup,
                }
                exec(compile(ast.fix_missing_locations(wrapped), str(function.name), "exec"), namespace)
                with self.assertRaises(ExceptionGroup if primary is None else owner.JourneyError) as caught:
                    namespace["exercise"]()
                if primary is not None:
                    self.assertIs(caught.exception, primary)
                    self.assertEqual(runner.journey_evidence["browserHandoffFirstFailure"], str(primary))
                    self.assertEqual(len(primary.__notes__), 5)
                else:
                    self.assertEqual(len(caught.exception.exceptions), 5)
                self.assertIsNone(provider.server.live_upstream_url)
                task_cleanup.assert_called_once()
                tab_cleanup.assert_called_once()
                server.shutdown.assert_called_once()
                server.server_close.assert_called_once()
                worker.join.assert_called_once_with(timeout=5)


class NativeAgentElementClickTests(unittest.TestCase):
    def runner(self, *, top=-80, visibility="visible", text="activity"):
        from tooling.acceptance.gates.agent import native_agent_runner as owner

        runner = owner.AgentNativeJourney.__new__(owner.AgentNativeJourney)
        element = mock.Mock()

        def execute(script, target, *arguments):
            self.assertIs(target, element)
            payload = {
                "script": script,
                "arguments": list(arguments),
                "top": top,
                "visibility": visibility,
                "text": text,
            }
            result = subprocess.run(
                ["node", "-e", """
                const fs = require('fs');
                const fixture = JSON.parse(fs.readFileSync(0, 'utf8'));
                global.window = { innerWidth: 800, innerHeight: 600 };
                global.getComputedStyle = () => ({
                  display: 'block', visibility: fixture.visibility, opacity: '1',
                });
                const element = {
                  textContent: fixture.text,
                  getClientRects: () => [{}],
                  getBoundingClientRect: () => ({
                    left: 100, right: 200, top: fixture.top,
                    bottom: fixture.top + 20, width: 100, height: 20,
                  }),
                };
                console.log(JSON.stringify(
                  new Function(fixture.script)(element, ...fixture.arguments),
                ));
                """],
                input=json.dumps(payload), text=True, capture_output=True, check=True,
            )
            return json.loads(result.stdout)

        runner.driver = mock.Mock()
        runner.driver.find_elements.return_value = [element]
        runner.driver.execute_script.side_effect = execute
        return runner, element

    def attempt(self, runner, **kwargs):
        with mock.patch(
            "tooling.acceptance.gates.agent.native_agent_runner.wait_until",
            side_effect=lambda predicate, _: predicate(),
        ):
            return runner.click_visible("button", "activity", **kwargs)

    def test_standard_click_admits_rendered_offscreen_element_for_driver_scroll(self):
        runner, element = self.runner()
        self.assertEqual(self.attempt(runner, text="activity"), {
            "selector": "button", "text": "activity",
        })
        element.click.assert_called_once_with()
        self.assertIsNone(runner._visible_web_element("button"))

    def test_hidden_or_wrong_text_element_never_reaches_click(self):
        for kwargs in ({"visibility": "hidden"}, {"text": "another activity"}):
            with self.subTest(kwargs=kwargs):
                runner, element = self.runner(top=100, **kwargs)
                self.assertIsNone(self.attempt(runner, text="activity"))
                element.click.assert_not_called()

    def test_pointer_sequence_keeps_viewport_admission_without_synthetic_scroll(self):
        runner, element = self.runner()
        self.assertIsNone(self.attempt(runner, pointer_sequence=True))
        element.click.assert_not_called()
        self.assertEqual(runner.driver.execute_script.call_count, 1)

    def test_failed_driver_click_cannot_be_reported_as_success(self):
        runner, element = self.runner(top=100)
        element.click.side_effect = RuntimeError("element click intercepted")
        with self.assertRaisesRegex(RuntimeError, "element click intercepted"):
            self.attempt(runner)
        element.click.assert_called_once_with()


class NativeAgentThinkingSetupTests(unittest.TestCase):
    def runner(self, journey):
        from tooling.acceptance.gates.agent.native_agent_runner import AgentNativeJourney

        runner = AgentNativeJourney.__new__(AgentNativeJourney)
        runner.journey = journey
        runner.actor_ptid = "ptid:original"
        runner.provider_configuration_required = False
        runner.provider_key = ""
        runner.configure_provider = mock.Mock()
        runner.click_primary_navigation = mock.Mock()
        runner.wait_visible_element = mock.Mock()
        if journey == "computer-use":
            runner.tauri_driver = SimpleNamespace(
                launcher=SimpleNamespace(
                    metadata=SimpleNamespace(application_identity=None),
                ),
            )
            runner.runtime_binding = SimpleNamespace(
                native_adapter=SimpleNamespace(platform="linux"),
            )
            runner.journey_evidence = {}

        def harness(method, arguments=None, **kwargs):
            if method == "waitForIdleSessionRuntimes":
                return {"state": "ready", "actorId": runner.actor_ptid}
            if method == "setAgentThinkingMode":
                return dict(arguments)
            self.fail(f"Unexpected fixture action: {method}")

        runner.harness = mock.Mock(side_effect=harness)
        return runner

    def test_chat_suites_prepare_provider_neutral_original_agent(self):
        for area in (
            "profile", "models", "topics", "conversation", "layout",
            "workspace", "commands", "attribution",
        ):
            with self.subTest(area=area):
                runner = self.runner(f"chat-{area}")
                runner.navigate_and_configure()
                runner.harness.assert_called_with(
                    "setAgentThinkingMode", {"thinkingMode": "auto"},
                )

    def test_legacy_ownership_journey_retains_explicit_disabled_mode(self):
        runner = self.runner("attachment")
        runner.navigate_and_configure()
        runner.harness.assert_called_with(
            "setAgentThinkingMode", {"thinkingMode": "disabled"},
        )

    def test_direct_journey_keeps_its_original_thinking_owner(self):
        runner = self.runner("mcp-binding-revocation")
        runner.navigate_and_configure()
        self.assertEqual(runner.harness.call_args_list, [
            mock.call("waitForIdleSessionRuntimes", timeout=120),
        ])

    def test_live_workspace_journeys_prepare_supplied_provider_after_reset(self):
        for journey in ("workspace-read", "workspace-diff", "workspace-command", "computer-use"):
            with self.subTest(journey=journey):
                runner = self.runner(journey)
                runner.provider_key = "fixture-live-credential"
                runner.navigate_and_configure()
                runner.configure_provider.assert_called_once_with()
                self.assertEqual(runner.harness.call_args_list, [
                    mock.call("waitForIdleSessionRuntimes", timeout=120),
                ])

    def test_computer_use_reuses_navigation_provider_before_native_worker_check(self):
        from tooling.acceptance.gates.agent.computer_use_journey import run_computer_use
        from tooling.acceptance.gates.agent.native_agent_runner import JourneyError

        runner = self.runner("computer-use")
        runner.provider_key = "fixture-live-credential"
        runner.login = mock.Mock()
        runner.step = lambda name, operation: operation()
        original_harness = runner.harness

        def harness(method, arguments=None, **kwargs):
            if method == "getFoundationCapabilitySessions":
                return {"selectedStationSession": {
                    "ptid": runner.actor_ptid, "device_id": "device", "session_id": "session",
                }}
            return original_harness(method, arguments, **kwargs)

        runner.harness = mock.Mock(side_effect=harness)
        runner.invoke_readback_command = mock.Mock(return_value={"available": False})
        with self.assertRaisesRegex(JourneyError, "native worker or OS session is unavailable"):
            run_computer_use(runner)
        runner.configure_provider.assert_called_once_with()
        runner.invoke_readback_command.assert_called_once_with("agent_computer_use_status", {})

    def test_optional_key_preserves_existing_model_and_other_fixture_owners(self):
        for journey, key in (
            ("workspace-read", ""), ("workspace-diff", ""), ("workspace-command", ""),
            ("workspace-artifact", "fixture-live-credential"),
            ("mcp-binding-revocation", "fixture-live-credential"),
            ("chat-models", "fixture-live-credential"),
        ):
            with self.subTest(journey=journey, supplied=bool(key)):
                runner = self.runner(journey)
                runner.provider_key = key
                runner.navigate_and_configure()
                runner.configure_provider.assert_not_called()

    def test_chat_setup_rejects_unaccepted_thinking_mode(self):
        from tooling.acceptance.gates.agent.native_agent_runner import JourneyError

        runner = self.runner("chat-layout")
        runner.harness.side_effect = [
            {"state": "ready", "actorId": runner.actor_ptid},
            {"thinkingMode": "disabled"},
        ]
        with self.assertRaisesRegex(JourneyError, "thinking mode setup failed"):
            runner.navigate_and_configure()


class NativeAgentCanonicalStationTests(unittest.TestCase):
    def construct(self, journey, root, stack):
        from tooling.acceptance.gates.agent import native_agent_runner as owner

        profile = owner.approved_profile_for_journey(journey)
        station_url = "http://192.0.2.10:18280"
        manifest = {
            "profile": {"resolvedName": profile},
            "clients": [{
                "id": "alice", "gateway_port": 18001,
                "renderer_port": 18002, "webdriver_port": 18003,
                "storage_root": str(Path(root) / "storage"),
            }],
            "actorManifest": {},
            "source": {"commit": "a" * 40},
        }
        actor = {
            "actors": [{
                "accountRef": "station-account:alice@example.test",
                "ptid": "ptid:fixture",
            }],
            "credentialRefs": ["profile:CHAT_NATIVE_DEMO_PASSWORD"],
            "reset": {"authorized": True, "targetVerified": True},
        }
        profile_env = {
            "PT_DEV_PROFILE": profile, "CHAT_NATIVE_DEMO_PASSWORD": "fixture-password",
            "PT_AGENT_PROVIDER_ID": "fixture", "PT_AGENT_PROVIDER_API_KEY": "fixture-key",
            "PT_AGENT_DEFAULT_MODEL_ID": "fixture-model",
            "PT_AGENT_PROVIDER_BASE_URL": "http://192.0.2.11:18000",
        }
        stack.enter_context(mock.patch.dict(owner.os.environ, {
            "PT_ACCEPTANCE_RUNTIME_MANIFEST": str(Path(root) / "manifest.json"),
            "PT_ACCEPTANCE_RUNTIME_CELL": "desktop-linux-native",
        }))
        for name, result in (
            ("load_runtime_manifest", manifest),
            ("current_artifact_ref", mock.Mock()),
            ("require_runtime_service", {"endpoint": station_url}),
            ("load_json_artifact", actor),
            ("resolve_machine_profile_environment", (profile, None, None, profile_env)),
            ("report_c08_latency_debug", None),
        ):
            stack.enter_context(mock.patch.object(owner, name, return_value=result))
        stack.enter_context(mock.patch.object(owner.ArtifactRef, "from_dict"))
        stack.enter_context(mock.patch.object(owner.EvidenceStore, "from_environment"))
        return owner.AgentNativeJourney(journey), station_url

    def test_native_chat_launch_keeps_signed_origin_for_later_renewal(self):
        from tooling.acceptance.gates.agent import native_agent_runner as owner

        for area in (
            "profile", "models", "topics", "conversation", "layout",
            "workspace", "commands", "attribution",
        ):
            with self.subTest(area=area), tempfile.TemporaryDirectory() as root, ExitStack() as stack:
                proxy = stack.enter_context(mock.patch.object(owner.TcpFaultProxy, "from_url"))
                origin = stack.enter_context(mock.patch.object(owner, "ChatStationOrigin"))
                binding = stack.enter_context(mock.patch.object(owner, "resolve_native_desktop_runtime"))
                runner, station_url = self.construct(f"chat-{area}", root, stack)
                runner.start()
                self.assertEqual(runner.station_transport_url, station_url)
                self.assertEqual(runner.client_station_transport_url, station_url)
                self.assertIsNone(runner.proxy)
                proxy.assert_not_called()
                origin.assert_not_called()
                binding.return_value.create_bound_session.assert_called_once()

    def test_stream_fault_journey_retains_its_original_proxy(self):
        from tooling.acceptance.gates.agent import native_agent_runner as owner

        with tempfile.TemporaryDirectory() as root, ExitStack() as stack:
            proxy = stack.enter_context(mock.patch.object(owner.TcpFaultProxy, "from_url"))
            runner, station_url = self.construct("stream-resilience", root, stack)
            proxy.assert_called_once_with(station_url)
            self.assertIs(runner.proxy, proxy.return_value)


class NativeLiveProviderSetupTests(unittest.TestCase):
    def test_computer_use_receives_the_original_native_runtime_binding(self):
        from tooling.acceptance.provisioners.home_station import agent_native_requires_runtime_binding
        from tooling.acceptance.gates.agent.native_agent_runner import (
            GATE_BY_JOURNEY, DIRECT_DEVELOPMENT_JOURNEYS, RETAINED_DEVICE_JOURNEYS,
        )
        self.assertTrue(agent_native_requires_runtime_binding(GATE_BY_JOURNEY["computer-use"]))
        self.assertIn("computer-use", DIRECT_DEVELOPMENT_JOURNEYS)
        self.assertIn("computer-use", RETAINED_DEVICE_JOURNEYS)

    def runner(self, journey="workspace-diff"):
        from tooling.acceptance.gates.agent.native_agent_runner import AgentNativeJourney

        runner = AgentNativeJourney.__new__(AgentNativeJourney)
        runner.journey = journey
        runner.provider_configuration_required = False
        runner.provider_id = "ark"
        runner.provider_key = "fixture-live-credential"
        runner.provider_base_url = "https://vendor.example/api/v3"
        runner.model_id = "original-model"
        model = {"providerId": runner.provider_id, "modelId": runner.model_id, "enabled": True}
        runner.harness = mock.Mock(return_value={"authorityModels": [model], "storeModels": [model]})
        return runner

    def test_live_workspace_setup_uses_restoring_dashboard_owner(self):
        for journey in (
            "first-turn", "workspace-read", "workspace-diff", "workspace-command",
            "workspace-artifact", "workspace-order", "computer-use",
        ):
            with self.subTest(journey=journey):
                runner = self.runner(journey)
                with mock.patch(
                    "tooling.acceptance.gates.agent.chat_dashboard_session.ChatDashboardSession",
                ) as owner:
                    dashboard = owner.return_value
                    runner.configure_provider()
                    owner.assert_called_once_with(runner)
                    dashboard.start.assert_called_once_with()
                    self.assertIs(runner.dashboard, dashboard)
                    dashboard.prepare_existing_live_provider.assert_called_once_with(
                        "ark", "fixture-live-credential", runner.provider_base_url,
                    )
                    dashboard.api.assert_not_called()
                    dashboard.grant_existing_model.assert_called_once_with("ark", "original-model")
                    runner.harness.assert_called_once_with("reconcileChatSuiteModelProjection")

    def test_existing_dashboard_is_retained_and_unavailable_projection_fails(self):
        from tooling.acceptance.gates.agent.native_agent_runner import JourneyError

        runner = self.runner("workspace-artifact")
        runner.dashboard = mock.Mock()
        runner.harness.return_value = {"authorityModels": [], "storeModels": []}
        with self.assertRaisesRegex(JourneyError, "live model is not selectable"):
            runner.configure_provider()
        runner.dashboard.start.assert_not_called()
        runner.dashboard.prepare_existing_live_provider.assert_called_once_with(
            "ark", "fixture-live-credential", runner.provider_base_url,
        )
        runner.dashboard.api.assert_not_called()

    def test_first_turn_without_a_supplied_key_only_grants_the_existing_model(self):
        runner = self.runner("first-turn")
        runner.provider_key = ""
        runner.dashboard = mock.Mock()
        runner.configure_provider()
        runner.dashboard.prepare_existing_live_provider.assert_not_called()
        runner.dashboard.grant_existing_model.assert_called_once_with("ark", "original-model")
        runner.harness.assert_called_once_with("reconcileChatSuiteModelProjection")

    def test_required_provider_journey_retains_its_original_setup(self):
        runner = self.runner("attachment")
        runner.provider_configuration_required = True
        runner.harness.return_value = {"configured": True}
        runner.configure_provider()
        runner.harness.assert_called_once_with("ensureProvider", {
            "providerId": "ark", "apiKey": "fixture-live-credential",
            "modelId": "original-model", "baseUrl": runner.provider_base_url,
        }, timeout=60)


class ClarificationFixtureCleanupTests(unittest.TestCase):
    def _assert_cancellation_before_deletion(self, journey, *, settled=False) -> None:
        from tooling.acceptance.gates.agent.native_agent_runner import AgentNativeJourney

        runner = AgentNativeJourney.__new__(AgentNativeJourney)
        runner.journey = journey
        runner.driver = mock.Mock()
        runner.lifecycle_fixture_ids = ["owned-agent"]
        runner.chat_skill_fixture_ids = []
        runner.chat_mcp_fixture_names = []
        runner.chat_provider_fixture_ids = []
        runner.chat_provider_restore = {}
        runner.cli_provider_fixture = None
        runner.owned_workspace_object_refs = set()
        runner.journey_evidence = {"workspaceTurnSettled": settled}
        runner.station_readback = {}
        runner.visible_element_state = mock.Mock(return_value=None)
        cancelled = False
        deleted = False

        def harness(method, arguments, **kwargs):
            nonlocal cancelled
            if method == "cancelWorkspaceReadFixtureTurn":
                self.assertEqual(arguments, {"agentId": "owned-agent"})
                cancelled = True
                return {"turn_id": "owned-turn", "status": "cancelled"}
            return {}

        def command(name, arguments):
            nonlocal deleted
            if name == "agents_delete_preview":
                return {"scopeHash": "owned-scope"}
            if name == "agents_delete":
                if not cancelled:
                    raise RuntimeError("[ACTIVE_DEPENDENCY] conversation has active turns")
                self.assertEqual(arguments["expected_scope_hash"], "owned-scope")
                deleted = True
            return {}

        runner.harness = mock.Mock(side_effect=harness)
        runner.invoke_readback_command = mock.Mock(side_effect=command)
        runner.station_agent_absent = mock.Mock(
            side_effect=lambda agent_id: True if deleted else None,
        )
        failures = runner.cleanup_lifecycle_fixtures()
        self.assertEqual(failures, [])
        self.assertTrue(cancelled)
        self.assertTrue(deleted)
        self.assertEqual(runner.lifecycle_fixture_ids, [])

    def test_pending_clarification_is_cancelled_before_agent_deletion(self) -> None:
        self._assert_cancellation_before_deletion("clarification-restore")

    def test_conversation_suite_cancels_pending_question_before_agent_deletion(self) -> None:
        self._assert_cancellation_before_deletion("chat-conversation")

    def test_child_cleanup_runs_even_after_workspace_parent_is_settled(self) -> None:
        self._assert_cancellation_before_deletion("workspace-read", settled=True)


class AgentCoreLifecycleRunnerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.source = RUNNER.read_text(encoding="utf-8")
        cls.harness_source = HARNESS.read_text(encoding="utf-8")
        cls.tree = ast.parse(cls.source)
        cls.gate = json.loads(GATES.read_text(encoding="utf-8"))["gates"][
            "agent-core-lifecycle-native-e2e"
        ]
        cls.matrix_bytes = MATRIX.read_bytes()
        cls.matrix = json.loads(cls.matrix_bytes)

    def test_argparse_dispatches_core_lifecycle_to_the_registered_gate(self) -> None:
        self.assertIn(
            '"core-lifecycle": "agent-core-lifecycle-native-e2e"',
            self.source,
        )
        self.assertIn("runner.run_core_lifecycle()", self.source)
        self.assertIn('CORE_LIFECYCLE_PROFILE = "two"', self.source)
        self.assertIn(
            "self.approved_profile = approved_profile_for_journey(journey)",
            self.source,
        )
        self.assertEqual(
            self.gate["requiredRuntimeCells"],
            ["desktop-linux-native"],
        )

    def test_core_lifecycle_uses_the_explicit_native_runtime_cell(self) -> None:
        start = self.source.split("    def start(", 1)[1]
        start = start.split("    def seed_minimum_usable_actor_identity", 1)[0]
        self.assertIn(
            'cell_id = os.environ.get("PT_ACCEPTANCE_RUNTIME_CELL", "").strip()',
            start,
        )
        self.assertIn("if cell_id:", start)
        self.assertIn(
            "self.client_station_transport_url = canonical_origin",
            start,
        )
        self.assertIn(
            "self.chat_station_origin.activate(canonical_origin)",
            start,
        )
        self.assertIn(
            'if self.journey.startswith("chat-") and require_initial_route',
            start,
        )

    def test_http_chat_transport_retains_the_canonical_station_origin(self) -> None:
        initializer = self.source.split(
            "class AgentNativeJourney:",
            1,
        )[1].split("    def _load_runtime_manifest", 1)[0]

        self.assertIn(
            'if self.station_url.startswith("http://")',
            initializer,
        )
        self.assertIn(
            'and not journey.startswith("chat-")',
            initializer,
        )

    def test_core_lifecycle_binds_the_committed_direct_route_opaquely(
        self,
    ) -> None:
        resolver = self.source.split(
            "def active_direct_station_multiaddr(",
            1,
        )[1].split("MODEL_RUNTIME_CAPABILITY_IDS", 1)[0]
        self.assertIn('"active_station_peer_id"', resolver)
        self.assertIn('"active_route_id"', resolver)
        self.assertIn(
            'active_routes[0].get("route_type") == "direct"',
            resolver,
        )
        self.assertIn('"/p2p-circuit/" not in address', resolver)
        self.assertIn("len(direct_addresses) == 1", resolver)

        binding = self.source.split(
            "    def bind_direct_station_fault_route(self)",
            1,
        )[1].split("    def release_direct_station_fault_route", 1)[0]
        self.assertIn(
            'self.tauri_driver.invoke_app_result("station_list")',
            binding,
        )
        self.assertIn("TcpFaultProxy.from_multiaddr(direct_multiaddr)", binding)
        self.assertIn(
            "self.runtime_binding.create_transport_override(",
            binding,
        )
        self.assertIn(
            "self.runtime_binding.apply_verified_direct_route_override(",
            binding,
        )
        self.assertIn("self.direct_fault_proxy = proxy", binding)
        self.assertIn(
            "self.direct_station_transport_override = handle",
            binding,
        )
        self.assertNotIn("transport_override_endpoint(", binding)

    def test_topic_fault_waits_for_the_existing_load_owner_to_finish(self) -> None:
        fault = self.harness_source.split(
            "async prepareAgentTopicLoadFailure",
            1,
        )[1].split(
            "async getAgentTopicLoadState",
            1,
        )[0]
        idle_wait = fault.index(
            "!useAgentTopicStore.getState().loadingAgentIds[agentId]",
        )
        load = fault.index("await topicStore.loadTopicsForAgent(", idle_wait)
        self.assertLess(idle_wait, load)

    def test_core_lifecycle_does_not_require_provider_configuration(self) -> None:
        self.assertIn(
            '"minimum-usable-chat",',
            self.source,
        )
        self.assertIn(
            "if self.provider_configuration_required:",
            self.source,
        )
        lifecycle = self.source.split("    def run_core_lifecycle(self)", 1)[1]
        lifecycle = lifecycle.split("    def run_attachment(self)", 1)[0]
        self.assertNotIn('"configure_created_agent"', lifecycle)
        self.assertIn('"getCoreLifecycleAgentState"', lifecycle)
        self.assertNotIn('"getFoundationAgentState"', lifecycle)

    def test_retired_duplicate_and_default_entries_are_absent(self) -> None:
        for relative in (
            "apps/desktop/src/pages/SettingsPage.tsx",
            "apps/desktop/src/services/agent-service.ts",
            "apps/desktop/src/services/desktop_api.ts",
            "apps/desktop/src/store/agent.ts",
            "apps/desktop/src/store/settings.ts",
        ):
            source = (ROOT / relative).read_text(encoding="utf-8")
            with self.subTest(path=relative):
                self.assertNotIn("duplicateAgent", source)
                self.assertNotIn("setDefaultAgent", source)
                self.assertNotIn("agents_duplicate", source)
                self.assertNotIn("agents_set_default", source)

    def test_lifecycle_selectors_are_isolated_as_an_integration_contract(
        self,
    ) -> None:
        assignments = {
            node.targets[0].id: ast.literal_eval(node.value)
            for node in self.tree.body
            if isinstance(node, ast.Assign)
            and len(node.targets) == 1
            and isinstance(node.targets[0], ast.Name)
            and node.targets[0].id == "CORE_LIFECYCLE_SELECTORS"
        }
        selectors = assignments["CORE_LIFECYCLE_SELECTORS"]
        self.assertEqual(
            set(selectors),
            {
                "create",
                "row",
                "menu",
                "menu_action",
                "profile",
                "profile_any",
                "profile_back",
                "profile_title",
                "profile_saved",
                "session_start",
                "topic_error",
                "topic_retry",
                "composer",
                "confirm_delete",
            },
        )
        self.assertTrue(
            all(value.startswith("[data-pt-") for value in selectors.values())
        )
        self.assertEqual(
            selectors["confirm_delete"],
            '[data-pt-agent-delete-confirm="{agent_id}"]',
        )

    def test_agent_chat_primary_navigation_uses_native_button(self) -> None:
        helper = self.source.split(
            "    def click_primary_navigation(",
            1,
        )[1].split("    def set_input_value(", 1)[0]
        self.assertIn(
            """f'[data-pt-primary-nav="{page_id}"] button'""",
            helper,
        )
        self.assertIn('data-pt-primary-nav="peer"', helper)
        scenario_sources = "\n".join(
            (
                (
                    ROOT
                    / "tooling/acceptance/gates/agent/chat_model_scenarios.py"
                ).read_text(encoding="utf-8"),
                (
                    ROOT
                    / "tooling/acceptance/gates/agent/chat_native_suite.py"
                ).read_text(encoding="utf-8"),
            )
        )
        self.assertNotIn('[data-pt-primary-nav="settings"] button', scenario_sources)
        self.assertNotIn('[data-pt-primary-nav="agent"] button', scenario_sources)
        self.assertIn(
            'click_primary_navigation("settings", "global Settings")',
            scenario_sources,
        )

    def test_input_helper_captures_value_before_blur_projection(self) -> None:
        helper = self.source.split(
            "    def set_input_value(",
            1,
        )[1].split("    def press_native_key(", 1)[0]

        accepted = helper.index("const acceptedValue = input.value;")
        blur = helper.index("input.blur();")
        self.assertLess(accepted, blur)
        self.assertIn("return { selector, value: acceptedValue };", helper)
        self.assertIn("return wait_until(", helper)
        self.assertIn("edit_visible_input,", helper)
        self.assertIn(".find(isRendered)", helper)
        self.assertIn(
            "input.scrollIntoView({ block: 'center', inline: 'nearest' });",
            helper,
        )

    def keyboard_runner(self, *, owned=True, focusable=True):
        from types import SimpleNamespace
        from tooling.acceptance.gates.agent.native_agent_runner import AgentNativeJourney

        runner = AgentNativeJourney.__new__(AgentNativeJourney)
        button = object()
        state = {"expanded": True, "focused": False, "activations": 0}

        def execute(script, target):
            self.assertIs(target, button)
            if "getBoundingClientRect" in script:
                return {
                    "x": 100, "y": 50,
                    "viewportWidth": 800, "viewportHeight": 600, "devicePixelRatio": 1,
                }
            self.assertIn("candidate.focus(", script)
            state["focused"] = focusable
            return focusable

        def activate(*args, **kwargs):
            self.assertTrue(state["focused"])
            state["expanded"] = not state["expanded"]
            state["activations"] += 1

        def pointer_activate(*args, **kwargs):
            state["focused"] = True
            activate()

        adapter = mock.Mock()
        adapter.content_origin.return_value = (0, 0)
        adapter.window_stack_at_point.return_value = SimpleNamespace(
            error="", point_owned_by=lambda pid: owned and pid == 321,
        )
        adapter.post_mouse.side_effect = pointer_activate
        adapter.post_key.side_effect = activate
        runner.driver = mock.Mock(execute_script=mock.Mock(side_effect=execute))
        runner.driver.find_elements.return_value = [button]
        runner.tauri_driver = SimpleNamespace(process_id=321)
        runner.runtime_binding = SimpleNamespace(native_adapter=adapter)
        return runner, adapter, state

    def test_native_keyboard_activates_disclosure_once_without_pointer_click(self):
        from tooling.acceptance.drivers.native import NativeKey

        runner, adapter, state = self.keyboard_runner()
        runner.press_native_key(NativeKey.ENTER, selector="[data-pt-agent-activity-toggle]")
        self.assertFalse(state["expanded"])
        self.assertEqual(state["activations"], 1)
        adapter.post_mouse.assert_not_called()
        adapter.post_key.assert_called_once_with(
            NativeKey.ENTER, modifiers=(), private_source=True,
        )
        adapter.activate_process.assert_not_called()

    def test_native_keyboard_keeps_the_registered_element_reference(self):
        from tooling.acceptance.drivers.native import NativeKey

        runner, _, _ = self.keyboard_runner()
        runner.press_native_key(NativeKey.ENTER, selector="[data-pt-agent-activity-toggle]")
        runner.driver.find_elements.assert_called_once_with(
            "css selector", "[data-pt-agent-activity-toggle]",
        )
        geometry, focus = runner.driver.execute_script.call_args_list
        self.assertIs(geometry.args[1], focus.args[1])
        self.assertNotIn("element: candidate", geometry.args[0])

    def test_native_keyboard_retina_fallback_uses_logical_window_rect(self):
        from tooling.acceptance.drivers.native import NativeKey

        runner, adapter, _ = self.keyboard_runner()
        original = runner.driver.execute_script.side_effect

        def retina(script, target):
            result = original(script, target)
            if isinstance(result, dict):
                result["devicePixelRatio"] = 2
            return result

        runner.driver.execute_script.side_effect = retina
        runner.driver.get_window_rect.return_value = {
            "x": 100, "y": 200, "width": 800, "height": 640,
        }
        adapter.content_origin.return_value = None
        runner.press_native_key(NativeKey.ENTER, selector="[data-pt-agent-activity-toggle]")
        adapter.window_stack_at_point.assert_called_once_with((200, 290))
        adapter.post_mouse.assert_not_called()

    def test_native_keyboard_rejects_another_actors_window_before_focusing(self):
        from tooling.acceptance.drivers.native import NativeKey
        from tooling.acceptance.gates.agent.native_agent_runner import JourneyError

        runner, adapter, state = self.keyboard_runner(owned=False)
        with self.assertRaisesRegex(JourneyError, "not owned by the Desktop actor"):
            runner.press_native_key(NativeKey.ENTER, selector="[data-pt-agent-activity-toggle]")
        self.assertFalse(state["focused"])
        adapter.post_key.assert_not_called()

    def test_native_keyboard_rejects_unfocusable_control_without_posting_key(self):
        from tooling.acceptance.drivers.native import NativeKey
        from tooling.acceptance.gates.agent.native_agent_runner import JourneyError

        runner, adapter, _ = self.keyboard_runner(focusable=False)
        with self.assertRaisesRegex(JourneyError, "did not receive focus"):
            runner.press_native_key(NativeKey.ENTER, selector="[data-pt-agent-activity-toggle]")
        adapter.post_key.assert_not_called()

    def test_agent_selection_filters_long_rails_through_product_search(self) -> None:
        helper = self.source.split(
            "    def filter_agent_rail(",
            1,
        )[1].split("    def select_agent_chat(", 1)[0]
        selection = self.source.split(
            "    def select_agent_chat(",
            1,
        )[1].split("    def lifecycle_station_state(", 1)[0]
        actions = self.source.split(
            "    def click_agent_action(",
            1,
        )[1].split("    def filter_agent_rail(", 1)[0]

        self.assertIn("agent.sidebar.searchAgents", helper)
        self.assertIn('data-pt-agent-rail="collapsed"', helper)
        self.assertIn('data-pt-panel-toggle-dock="left"', helper)
        self.assertIn('data-pt-agent-rail="expanded"', helper)
        self.assertIn("def ensure_expanded()", helper)
        self.assertIn(
            "self._visible_web_element(",
            helper,
        )
        self.assertIn(
            'wait_until(ensure_expanded, "expanded Agent rail")',
            helper,
        )
        self.assertNotIn('"expand Agent rail"', helper)
        self.assertIn("self.station_agent(agent_id)", helper)
        self.assertIn("self.set_input_value(", helper)
        self.assertIn("self.filter_agent_rail(agent_id)", selection)
        self.assertIn("self.filter_agent_rail(agent_id)", actions)
        self.assertNotIn("scrollIntoView", helper)

    def test_lifecycle_journey_covers_required_actions_and_negative_states(
        self,
    ) -> None:
        lifecycle = self.source.split("    def run_core_lifecycle(self)", 1)[1]
        lifecycle = lifecycle.split("    def run_attachment(self)", 1)[0]
        for step in (
            "create_agent_native_ui",
            "created_agent_listed",
            "select_baseline_agent",
            "edit_agent_name_native_ui",
            "create_second_agent_native_ui",
            "legacy_duplicate_default_cut_absent",
            "start_session_native_ui",
            "topic_load_fault_route_bound",
            "topic_load_fault_acknowledged",
            "topic_load_failure_visible",
            "retry_topic_load_native_ui",
            "topic_load_recovered",
            "topic_load_fault_route_released",
            "create_third_agent_native_ui",
            "delete_second_created_agent_native_ui",
            "deleted-selection.unavailable",
        ):
            with self.subTest(step=step):
                self.assertIn(step, lifecycle)
        self.assertIn("lifecycle_station_state(", lifecycle)
        self.assertIn("isinstance(conversations, list)", self.source)
        self.assertIn("isinstance(baseline_conversations, list)", lifecycle)
        click_support = self.source.split(
            "    def _visible_web_element(",
            1,
        )[1].split("    def set_input_value(", 1)[0]
        click_visible = click_support.split(
            "    def click_visible(",
            1,
        )[1].split("    def click_primary_navigation(", 1)[0]
        self.assertIn("def click_once()", click_visible)
        self.assertIn("return wait_until(click_once, description)", click_visible)
        self.assertNotIn("self.wait_visible_element(", click_visible)
        self.assertIn(
            'self.driver.find_elements("css selector", selector)',
            click_support,
        )
        self.assertIn("isinstance(state, dict)", click_support)
        self.assertIn('state.get("visible") is True', click_support)
        self.assertIn(
            'and (text is None or state.get("text") == text)',
            click_support,
        )
        self.assertIn("element.click()", click_visible)
        self.assertIn("if pointer_sequence:", click_visible)
        self.assertIn("new PointerEvent('pointerdown'", click_visible)
        self.assertIn("new MouseEvent('mousedown'", click_visible)
        self.assertIn("new MouseEvent('click'", click_visible)
        self.assertNotIn("element.click();", click_visible)
        self.assertIn("input.focus();", self.source)
        self.assertIn("self.station_agent_absent(agent_id)", self.source)
        self.assertIn("delete confirmation closure", self.source)
        self.assertIn("native roster removal", self.source)
        self.assertNotIn('click_agent_action(created_id, "clone")', lifecycle)
        self.assertNotIn('"set_default_agent_native_ui"', lifecycle)
        self.assertIn("empty session start persisted a phantom", lifecycle)
        self.assertIn("finally:\n            proxy.restore()", lifecycle)
        self.assertLess(
            lifecycle.index('"topic_load_fault_route_bound"'),
            lifecycle.index("proxy.cut()"),
        )
        self.assertLess(
            lifecycle.index("proxy.cut()"),
            lifecycle.index('"topic_load_fault_acknowledged"'),
        )
        self.assertLess(
            lifecycle.index('"topic_load_fault_acknowledged"'),
            lifecycle.index('"topic_load_failure_visible"'),
        )
        self.assertIn(
            '"Station transport rejection after topic fault",\n'
            "                    timeout=30,",
            lifecycle,
        )
        self.assertGreater(
            lifecycle.rindex(
                "self.runtime_binding.apply_verified_direct_route_override("
            ),
            lifecycle.index("proxy.restore()"),
        )
        self.assertNotIn(
            "self.runtime_binding.apply_transport_override(",
            lifecycle,
        )
        self.assertNotIn("foundationDirectProbe", lifecycle)
        for command in (
            "agents_list",
            "agents_get",
            "agents_get_selected",
        ):
            with self.subTest(command=command):
                self.assertIn(f'"{command}"', self.source)

    def test_gate_argv_and_reviewed_matrix_are_identical(self) -> None:
        self.assertEqual(self.gate["argv"], self.matrix["command_argv"])
        self.assertEqual(self.gate["environment"], self.matrix["environment"])
        self.assertEqual(self.matrix["runtime"]["profile"], "two")
        self.assertEqual(
            self.gate["runtime_matrix"],
            {
                "id": self.matrix["id"],
                "version": self.matrix["version"],
                "sha256": hashlib.sha256(self.matrix_bytes).hexdigest(),
                "expected_tuple_count": self.matrix["expected_tuple_count"],
                "expected_assertion_count": self.matrix[
                    "expected_assertion_count"
                ],
            },
        )

    def test_gate_requires_receiver_station_and_cleanup_evidence(self) -> None:
        self.assertEqual(
            self.gate["required_artifact_roles"],
            ["receiver-dom", "station-readback", "cleanup"],
        )
        self.assertIn('"evidence/receiver-dom.json"', self.source)
        self.assertIn('"evidence/station-readback.json"', self.source)
        self.assertIn('"evidence/cleanup.json"', self.source)

    def test_chat_suite_enters_agent_through_primary_navigation(self) -> None:
        navigation = self.source.split(
            "    def navigate_and_configure(",
            1,
        )[1].split(
            "    def runtime_snapshot(",
            1,
        )[0]
        self.assertIn(
            'self.click_primary_navigation("agent", "Agent workspace")',
            navigation,
        )
        self.assertIn(
            '"[data-pt-agent-composer]"',
            navigation,
        )
        self.assertIn(
            '"waitForIdleSessionRuntimes"',
            navigation,
        )
        self.assertIn(
            'idle_runtime.get("state") == "ready"',
            navigation,
        )
        self.assertNotIn('self.harness("navigateToAgent"', navigation)

    def test_cleanup_failure_cannot_hide_the_first_gate_failure(self) -> None:
        lifecycle_cleanup = self.source.split(
            "    def cleanup_lifecycle_fixtures(self)",
            1,
        )[1].split(
            "    def cleanup_minimum_usable_resources(self)",
            1,
        )[0]
        self.assertIn(
            'failures.append(f"Agent profile inspection: {error}")',
            lifecycle_cleanup,
        )
        self.assertIn(
            '"agents_delete"',
            lifecycle_cleanup,
        )
        self.assertNotIn(
            "self.delete_lifecycle_agent(agent_id)",
            lifecycle_cleanup,
        )

        suite = CHAT_SUITE.read_text(encoding="utf-8")
        cleanup = suite.split("        finally:", 1)[1].split(
            "        lifecycle =",
            1,
        )[0]
        self.assertIn("except Exception as cleanup_error:", cleanup)
        self.assertIn("if not failure:", cleanup)
        self.assertIn('failure = f"cleanup failed: {cleanup_failure}"', cleanup)
        self.assertIn('"status": "failed"', cleanup)


class AgentMinimumUsableChatRunnerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.source = RUNNER.read_text(encoding="utf-8")
        cls.harness_source = HARNESS.read_text(encoding="utf-8")
        cls.gate = json.loads(GATES.read_text(encoding="utf-8"))["gates"][
            "agent-minimum-usable-chat-native-e2e"
        ]

    def test_dedicated_native_journey_is_registered_without_matrix(self) -> None:
        self.assertIn(
            '"minimum-usable-chat": "agent-minimum-usable-chat-native-e2e"',
            self.source,
        )
        self.assertIn("runner.run_minimum_usable_chat()", self.source)
        self.assertIn("runner.seed_minimum_usable_actor_identity", self.source)
        self.assertEqual(
            self.gate["argv"],
            [
                "python3",
                "tooling/acceptance/gates/agent/native_agent_runner.py",
                "--journey",
                "minimum-usable-chat",
            ],
        )
        self.assertEqual(self.gate["environment"], "home-station")
        self.assertNotIn("runtime_matrix", self.gate)
        self.assertEqual(
            self.gate["required_artifact_roles"],
            ["receiver-dom", "station-readback", "cleanup"],
        )

    def test_journey_uses_one_real_direct_model_mcp_turn_and_restart(self) -> None:
        journey = self.source.split(
            "    def run_minimum_usable_chat(self)",
            1,
        )[1].split("    def conversation_readback", 1)[0]
        for step in (
            "start_direct_model_provider_fixture",
            "bridge_direct_model_provider_to_station",
            "native_capability_session_ready",
            "configure_select_bind_send_and_complete",
            "restart_native_client",
            "recover_agent_conversation_and_capability",
            "verify_mcp_process_cleanup",
        ):
            with self.subTest(step=step):
                self.assertIn(step, journey)
        self.assertIn('"runMcpLifecycleDevelopment"', journey)
        self.assertIn('"expectedAssistantResponse"', journey)
        self.assertIn("OpenAIProviderFixture(", journey)
        self.assertIn("RemoteProviderBridge(", journey)
        self.assertIn("expected_prepared_assertions", journey)
        self.assertIn("expected_recovered_assertions", journey)
        self.assertIn('prepared_tool_call.get("visible") is True', journey)
        self.assertIn(
            'restored_conversation.get("visible") is True',
            journey,
        )
        self.assertNotIn("agent_v2_gate.py", journey)

    def test_harness_requires_final_response_and_restart_readback(self) -> None:
        journey = self.harness_source.split(
            "async function prepareMcpLifecycleDevelopmentJourney(",
            1,
        )[1].split(
            "async function runMcpLifecycleDevelopmentJourney(",
            1,
        )[0]
        for assertion in (
            "directModelAgentSelected",
            "governedMcpInvocationSucceeded",
            "finalAssistantVisibleAndPersisted",
            "agentAndDirectModelSurvivedRestart",
            "conversationAndFinalReplySurvivedRestart",
        ):
            with self.subTest(assertion=assertion):
                self.assertIn(assertion, journey)
        self.assertIn("state.assistantMessageId", journey)
        self.assertIn("state.assistantContentHash", journey)
        self.assertIn("state.expectedAssistantResponse", journey)
        self.assertIn("'acceptance-minimum-usable-restart'", journey)
        self.assertIn("const toolCallVisible = () => Boolean(", journey)


class CliNativeCommandApprovalTests(unittest.TestCase):
    def setUp(self):
        from tooling.acceptance.gates.agent import native_agent_runner as owner

        self.owner = owner
        self.runner = owner.AgentNativeJourney.__new__(owner.AgentNativeJourney)
        self.pending = {
            "$typeName": "peers_touch.model.agent.v1.TurnDiagnosticToolFact",
            "toolCallId": "native-original",
            "attemptId": "attempt-original", "toolName": "native_command",
            "executionOwner": 3, "status": 2, "approvalId": "approval-original",
            "decisionRevision": "0", "approved": False,
        }
        self.approved = {
            **self.pending, "status": 7, "decisionRevision": "1",
            "approved": True, "decisionId": "decision-original",
        }
        self.runner.harness = mock.Mock()
        self.runner.click_visible = mock.Mock()
        self.runner.press_native_key = mock.Mock()
        self.runner.wait_visible_element = mock.Mock()
        self.runner.visible_element_state = mock.Mock(return_value={"visible": True})
        self.runner._visible_web_element = mock.Mock(
            return_value=(mock.Mock(), {"visible": True}),
        )
        self.runner.driver = mock.Mock()
        self.runner.screenshots = {}
        self.runner.station_readback = {}

    def evidence(self, calls, **replay_changes):
        return {"diagnostics": {"replay": {
            "conversationId": "conversation-original", "turnId": "turn-original",
            "toolCalls": calls, **replay_changes,
        }}}

    def approve(self):
        return self.runner.approve_cli_native_command(
            "conversation-original", "turn-original", "attempt-original",
        )

    def test_original_visible_decision_and_station_identity_are_preserved(self):
        self.runner.harness.side_effect = [
            self.evidence([self.pending]), self.evidence([self.approved]),
        ]
        result = self.approve()
        self.assertEqual(result, {"pending": self.pending, "approved": self.approved})
        self.runner.click_visible.assert_called_once_with(
            '[data-pt-agent-tool-call="native-original"]'
            '[data-pt-agent-tool-turn="turn-original"]'
            ' [data-pt-agent-tool-decision="approve"]',
            "approve the original CLI native command",
        )
        self.assertEqual(self.runner.harness.call_args_list, [
            mock.call("getFoundationTurnEvidence", {
                "conversationId": "conversation-original", "turnId": "turn-original",
            }),
        ] * 2)

    def test_offscreen_pending_card_is_located_before_original_decision(self):
        self.runner.harness.side_effect = [
            self.evidence([self.pending]), self.evidence([self.approved]),
        ]
        card = ('[data-pt-agent-tool-call="native-original"]'
                '[data-pt-agent-tool-turn="turn-original"]')

        def rendered_after_navigation(selector, *, allow_scroll):
            self.runner.harness.assert_called_once()
            self.assertIn(selector, (card, f'{card} [data-pt-agent-tool-decision="approve"]'))
            self.assertTrue(allow_scroll)
            self.assertEqual(self.runner.press_native_key.call_args_list, [
                mock.call(self.owner.NativeKey.END, selector=".pt-conversation-index-rail"),
                mock.call(self.owner.NativeKey.ENTER, selector=".pt-conversation-index-rail"),
            ])
            self.runner.click_visible.assert_not_called()
            return mock.Mock(), {"visible": True}

        self.runner._visible_web_element.side_effect = rendered_after_navigation
        self.assertEqual(self.approve()["approved"], self.approved)
        self.assertEqual(self.runner._visible_web_element.call_args_list, [
            mock.call(card, allow_scroll=True),
            mock.call(f'{card} [data-pt-agent-tool-decision="approve"]', allow_scroll=True),
        ])
        self.runner.click_visible.assert_called_once_with(
            f'{card} [data-pt-agent-tool-decision="approve"]',
            "approve the original CLI native command",
        )

    def test_rendered_offscreen_open_decision_reaches_one_native_click_without_toggle(self):
        self.runner.harness.side_effect = [
            self.evidence([self.pending]), self.evidence([self.approved]),
        ]
        self.runner.visible_element_state.return_value = None
        self.runner.wait_visible_element.side_effect = AssertionError(
            "Viewport-only admission prevents native Element Click from scrolling",
        )
        self.assertEqual(self.approve(), {"pending": self.pending, "approved": self.approved})
        self.runner.wait_visible_element.assert_not_called()
        self.runner.visible_element_state.assert_not_called()
        self.runner.click_visible.assert_called_once_with(
            '[data-pt-agent-tool-call="native-original"]'
            '[data-pt-agent-tool-turn="turn-original"]'
            ' [data-pt-agent-tool-decision="approve"]',
            "approve the original CLI native command",
        )

    def test_failed_navigation_never_clicks_or_consumes_the_decision(self):
        self.runner.harness.return_value = self.evidence([self.pending])
        original = self.owner.JourneyError("original request navigation unavailable")
        self.runner.press_native_key.side_effect = original
        with self.assertRaises(self.owner.JourneyError) as caught:
            self.approve()
        self.assertIs(caught.exception, original)
        self.runner.harness.assert_called_once()
        self.runner.wait_visible_element.assert_not_called()
        self.runner._visible_web_element.assert_not_called()
        self.runner.click_visible.assert_not_called()

    def test_settled_original_call_is_refused_before_navigation(self):
        self.runner.harness.return_value = self.evidence([self.approved])
        with self.assertRaisesRegex(self.owner.JourneyError, "no longer pending"):
            self.runner.approve_cli_native_command(
                "conversation-original", "turn-original", "attempt-original",
                tool_call_id="native-original",
            )
        self.runner.harness.assert_called_once()
        self.runner.press_native_key.assert_not_called()
        self.runner.wait_visible_element.assert_not_called()
        self.runner._visible_web_element.assert_not_called()
        self.runner.click_visible.assert_not_called()

    def test_foreign_turn_attempt_and_owner_are_refused_before_click(self):
        cases = [
            self.evidence([self.pending], conversationId="foreign-conversation"),
            self.evidence([self.pending], turnId="foreign-turn"),
            *[self.evidence([{**self.pending, **change}]) for change in (
                {"attemptId": "foreign-attempt"},
                {"executionOwner": 1}, {"approvalId": ""}, {"toolCallId": ""},
                {"decisionRevision": None},
            )],
            self.evidence([self.pending, self.pending]),
        ]
        for evidence in cases:
            with self.subTest(evidence=evidence):
                self.runner.harness.return_value = evidence
                with self.assertRaises(self.owner.JourneyError):
                    self.approve()
                self.runner.press_native_key.assert_not_called()
                self.runner.wait_visible_element.assert_not_called()
                self.runner._visible_web_element.assert_not_called()
                self.runner.click_visible.assert_not_called()

    def test_changed_decision_cannot_be_reported_as_original_approval(self):
        for change in (
            {"approvalId": "foreign-approval"}, {"decisionRevision": "2"},
            {"approved": False}, {"decisionId": ""},
            {"toolName": "native_file_change"},
        ):
            with self.subTest(change=change):
                self.runner.harness.side_effect = [
                    self.evidence([self.pending]),
                    self.evidence([{**self.approved, **change}]),
                ]
                with self.assertRaises(self.owner.JourneyError):
                    self.approve()

    def test_collapsed_original_card_is_opened_before_decision(self):
        self.runner.visible_element_state.return_value = None
        self.runner._visible_web_element.side_effect = [
            (mock.Mock(), {"visible": True}), None,
        ]
        self.runner.harness.side_effect = [
            self.evidence([self.pending]), self.evidence([self.approved]),
        ]
        self.approve()
        self.assertEqual(self.runner.click_visible.call_args_list[0], mock.call(
            '[data-pt-agent-tool-call="native-original"]'
            '[data-pt-agent-tool-turn="turn-original"]'
            ' [data-pt-agent-tool-call-toggle]',
            "open original native command approval",
        ))
        self.assertEqual(self.runner.click_visible.call_count, 2)


class CliNativeTaskApprovalTests(CliNativeCommandApprovalTests):
    def snapshot(self, turn="turn-original", state="streaming"):
        return {"operation": {
            "conversationId": "conversation-original", "turnId": turn, "runState": state,
        }, "assistant": {"turnId": turn}}

    def task_evidence(self, calls, **changes):
        result = self.evidence(calls, attempts=[{
            "attemptId": "attempt-original", "turnId": "turn-original", "index": 1,
        }])
        result["diagnostics"]["replay"].update(changes)
        return result

    def finish(self):
        return self.runner.wait_cli_native_task(
            "conversation-original", "previous-turn",
        )

    def test_file_task_consumes_original_file_approval_before_terminal_read(self):
        pending = {**self.pending, "toolName": "native_file_change"}
        approved = {**self.approved, "toolName": "native_file_change"}
        self.runner.runtime_snapshot = mock.Mock(side_effect=[
            self.snapshot(), self.snapshot(state="completed"),
        ])
        self.runner.harness.side_effect = [
            self.task_evidence([pending]),
            self.evidence([pending]), self.evidence([approved]),
        ]
        self.runner.journey_evidence = {}
        terminal = self.finish()
        self.assertEqual(terminal["operation"]["runState"], "completed")
        self.runner.click_visible.assert_called_once_with(
            '[data-pt-agent-tool-call="native-original"]'
            '[data-pt-agent-tool-turn="turn-original"]'
            ' [data-pt-agent-tool-decision="approve"]',
            "approve the original CLI native file change",
        )
        self.assertEqual(self.runner.journey_evidence["cliNativeTaskApprovals"][0]["approved"],
                         approved)

    def test_previous_completed_turn_does_not_complete_new_task(self):
        self.runner.runtime_snapshot = mock.Mock(side_effect=[
            self.snapshot("previous-turn", "completed"), self.snapshot(state="completed"),
        ])
        self.assertEqual(self.finish()["operation"]["turnId"], "turn-original")
        self.runner.click_visible.assert_not_called()
        self.runner.harness.assert_not_called()

    def test_ended_attempt_waits_for_original_receiver_terminal_without_approval(self):
        boundary = self.task_evidence([self.pending], attempts=[{
            "attemptId": "attempt-original", "turnId": "turn-original", "index": 1,
            "endedAt": "2026-12-05T14:36:06Z",
        }])
        self.runner.runtime_snapshot = mock.Mock(side_effect=[
            self.snapshot(), self.snapshot(state="completed"),
        ])
        self.runner.harness.return_value = boundary
        self.assertEqual(self.finish()["operation"]["turnId"], "turn-original")
        self.runner.click_visible.assert_not_called()
        self.runner.harness.assert_called_once()
        captured = self.runner.station_readback["cliNativeTaskTerminalBoundary"]
        self.assertEqual(captured["runtime"]["operation"]["runState"], "streaming")
        self.assertEqual(captured["evidence"], boundary)

    def test_ended_attempt_does_not_hide_receiver_failure(self):
        self.runner.runtime_snapshot = mock.Mock(side_effect=[
            self.snapshot(), self.snapshot(state="failed"),
        ])
        self.runner.harness.return_value = self.task_evidence([], attempts=[{
            "attemptId": "attempt-original", "turnId": "turn-original", "index": 1,
            "endedAt": "2026-12-05T14:36:06Z",
        }])
        with self.assertRaisesRegex(self.owner.JourneyError, "failed before completion"):
            self.finish()
        self.runner.click_visible.assert_not_called()

    def test_ended_attempt_cannot_be_replaced_before_receiver_terminal(self):
        self.runner.runtime_snapshot = mock.Mock(return_value=self.snapshot())
        self.runner.harness.side_effect = [
            self.task_evidence([], attempts=[{
                "attemptId": attempt, "turnId": "turn-original", "index": index,
                "endedAt": "2026-12-05T14:36:06Z",
            }])
            for index, attempt in ((1, "attempt-original"), (2, "attempt-replacement"))
        ]
        with self.assertRaisesRegex(self.owner.JourneyError, "replaced its original attempt"):
            self.finish()
        self.runner.click_visible.assert_not_called()

    def test_duplicate_ended_attempts_remain_ambiguous(self):
        self.runner.runtime_snapshot = mock.Mock(return_value=self.snapshot())
        self.runner.harness.return_value = self.task_evidence([], attempts=[
            {"attemptId": attempt, "turnId": "turn-original", "index": 1,
             "endedAt": "2026-12-05T14:36:06Z"}
            for attempt in ("attempt-original", "attempt-duplicate")
        ])
        with self.assertRaisesRegex(self.owner.JourneyError, "no unique"):
            self.finish()
        self.runner.click_visible.assert_not_called()

    def test_settled_original_file_call_is_not_clicked_again(self):
        pending = {**self.pending, "toolName": "native_file_change"}
        approved = {**self.approved, "toolName": "native_file_change"}
        self.runner.runtime_snapshot = mock.Mock(return_value=self.snapshot())
        self.runner.harness.side_effect = [
            self.task_evidence([pending]), self.evidence([approved]),
        ]
        with self.assertRaises(self.owner.JourneyError):
            self.finish()
        self.runner.click_visible.assert_not_called()

    def test_foreign_current_turn_and_failed_task_are_refused(self):
        for changed in (
            {"operation": {**self.snapshot()["operation"], "conversationId": "foreign"}},
            self.snapshot(state="failed"),
            {**self.snapshot(state="completed"), "assistant": {"turnId": "foreign"}},
        ):
            with self.subTest(changed=changed):
                self.runner.runtime_snapshot = mock.Mock(return_value=changed)
                with self.assertRaises(self.owner.JourneyError):
                    self.finish()
                self.runner.click_visible.assert_not_called()

    def test_foreign_attempt_owner_and_duplicate_pending_calls_are_refused(self):
        cases = [
            self.task_evidence([self.pending], conversationId="foreign"),
            self.task_evidence([self.pending], attempts=[{
                "attemptId": "foreign", "turnId": "foreign", "index": 1,
            }]),
            self.task_evidence([self.pending, self.pending]),
            self.task_evidence([{**self.pending, "executionOwner": 1}]),
        ]
        for evidence in cases:
            with self.subTest(evidence=evidence):
                self.runner.runtime_snapshot = mock.Mock(return_value=self.snapshot())
                self.runner.harness.return_value = evidence
                with self.assertRaises(self.owner.JourneyError):
                    self.finish()
                self.runner.click_visible.assert_not_called()


class CliNativeModelClickObservationTests(unittest.TestCase):
    def runner(self):
        from tooling.acceptance.gates.agent import native_agent_runner as owner

        runner = owner.AgentNativeJourney.__new__(owner.AgentNativeJourney)
        runner.driver = mock.Mock()
        runner.click_visible = mock.Mock()
        runner.wait_visible_element = mock.Mock()
        runner._visible_web_element = mock.Mock(return_value=(mock.Mock(), {"visible": True}))
        runner.dom_evidence = {}
        runner.driver.execute_script.side_effect = [
            {"providerId": "A", "events": []},
            {"providerId": "B", "events": [{"type": "click", "trusted": True}]},
            {"providerId": "B", "events": [{"type": "click", "trusted": True}]},
        ]
        return runner

    def test_original_click_precedes_send_and_keeps_observation(self):
        runner = self.runner()
        selector = '[data-pt-agent-model-provider="B"][data-pt-agent-model-id="model"]'

        def send():
            self.assertEqual(runner.click_visible.call_args_list, [
                mock.call("[data-pt-agent-model-picker]", "model picker"),
                mock.call(selector, "native CLI configuration B"),
            ])
            self.assertEqual(runner.driver.execute_script.call_count, 2)
            return {"originalTurn": "completed"}

        self.assertEqual(runner.with_cli_model_selection_native("B", "model", "B", send),
                         {"originalTurn": "completed"})
        observation = runner.dom_evidence["cliModelClicks"][0]
        self.assertEqual(observation["before"]["providerId"], "A")
        self.assertEqual(observation["afterClick"]["providerId"], "B")
        self.assertEqual(observation["afterSend"]["providerId"], "B")

    def test_rendered_offscreen_model_stays_with_original_click_scroll_owner(self):
        runner = self.runner()
        runner.with_cli_model_selection_native("B", "model", "B", lambda: {})
        runner.wait_visible_element.assert_not_called()
        runner._visible_web_element.assert_called_once_with(
            '[data-pt-agent-model-provider="B"][data-pt-agent-model-id="model"]',
            allow_scroll=True,
        )

    def test_unknown_click_is_not_replayed_and_never_sends(self):
        runner = self.runner()
        original = RuntimeError("unknown native click outcome")
        runner.click_visible.side_effect = [None, original]
        runner.driver.execute_script.side_effect = [{"events": []}, {"events": []}]
        send = mock.Mock()
        with self.assertRaises(RuntimeError) as caught:
            runner.with_cli_model_selection_native("B", "model", "B", send)
        self.assertIs(caught.exception, original)
        self.assertEqual(runner.click_visible.call_count, 2)
        self.assertEqual(runner.driver.execute_script.call_count, 2)
        send.assert_not_called()

    def test_failed_turn_keeps_observation_without_replacing_primary_error(self):
        runner = self.runner()
        original = RuntimeError("original binding mismatch")
        runner.driver.execute_script.side_effect = [
            {"events": []}, {"events": []}, OSError("diagnostics unavailable"),
        ]
        with self.assertRaises(RuntimeError) as caught:
            runner.with_cli_model_selection_native("B", "model", "B",
                                                  mock.Mock(side_effect=original))
        self.assertIs(caught.exception, original)
        self.assertEqual(runner.dom_evidence["cliModelClicks"][0]["diagnosticError"],
                         "diagnostics unavailable")

    def test_actual_observer_retains_trusted_miss_and_disposes_listeners(self):
        runner = self.runner()
        runner.with_cli_model_selection_native("B", "model", "B", lambda: {})
        script = runner.driver.execute_script.call_args_list[0].args[0]
        harness = r"""
        const fs = require('fs');
        const script = JSON.parse(fs.readFileSync(0, 'utf8')).script;
        global.window = {};
        const listeners = new Map();
        const rect = {x: 20, y: 30, width: 100, height: 20};
        const parent = {
          tagName: 'UL', parentElement: null,
          getAnimations: () => [{playState: 'running', currentTime: 12,
            effect: {getComputedTiming: () => ({duration: 150})}}],
        };
        const target = {parentElement: parent, getBoundingClientRect: () => rect,
          getAnimations: () => [], closest: () => ({className: 'menu-enter-active'})};
        const picker = {dataset: {ptAgentSelectedProvider: 'A', ptAgentSelectedModel: 'model'},
          getBoundingClientRect: () => rect};
        global.document = {
          querySelector: selector => selector === 'target' ? target : picker,
          addEventListener: (type, listen) => listeners.set(type, listen),
          removeEventListener: type => listeners.delete(type),
        };
        const before = new Function(script)('target');
        const foreign = {tagName: 'BUTTON', getAttribute: () => null, closest: () => null};
        listeners.get('click')({type: 'click', isTrusted: true, clientX: 15, clientY: 25,
          target: foreign, composedPath: () => [foreign]});
        const missed = window.__ptCliModelClick.read();
        listeners.get('click')({type: 'click', isTrusted: true, clientX: 30, clientY: 40,
          target: foreign, composedPath: () => [foreign, target]});
        picker.dataset.ptAgentSelectedProvider = 'B';
        const selected = window.__ptCliModelClick.read();
        window.__ptCliModelClick.dispose();
        process.stdout.write(JSON.stringify({before, missed, selected,
          remaining: listeners.size, retained: Boolean(window.__ptCliModelClick)}));
        """
        result = subprocess.run(
            ["node", "-e", harness], input=json.dumps({"script": script}),
            text=True, capture_output=True, check=True, timeout=3,
        )
        observed = json.loads(result.stdout)
        self.assertEqual(observed["before"]["animations"][0]["state"], "running")
        self.assertEqual(observed["missed"]["providerId"], "A")
        self.assertTrue(observed["missed"]["events"][0]["trusted"])
        self.assertFalse(observed["missed"]["events"][0]["matched"])
        self.assertEqual(observed["selected"]["providerId"], "B")
        self.assertTrue(observed["selected"]["events"][1]["matched"])
        self.assertEqual(observed["remaining"], 0)
        self.assertFalse(observed["retained"])


class AgentCliProviderPrimaryRunnerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.source = RUNNER.read_text(encoding="utf-8")
        cls.harness_source = HARNESS.read_text(encoding="utf-8")
        cls.gate = json.loads(GATES.read_text(encoding="utf-8"))["gates"][
            "agent-cli-provider-primary-native-e2e"
        ]
        cls.matrix_bytes = CLI_MATRIX.read_bytes()
        cls.matrix = json.loads(cls.matrix_bytes)

    def run_restart_readback(self, failure_stage=None):
        from tooling.acceptance.gates.agent import native_agent_runner as owner

        step = next(
            node for node in ast.walk(ast.parse(self.source))
            if isinstance(node, ast.Assign)
            and isinstance(node.value, ast.Call)
            and isinstance(node.value.func, ast.Attribute)
            and node.value.func.attr == "step"
            and node.value.args
            and isinstance(node.value.args[0], ast.Constant)
            and node.value.args[0].value == "restore_station_conversation_after_restart"
        )
        function = ast.parse(
            "def restore(self, agent_id, agent_name, conversation_id, turn_id, "
            "assistant_message_id, assistant_content_hash, provider_id, model_id):\n"
            "    pass\n"
        )
        function.body[0].body = [step, ast.Return(value=ast.Name(id="restored", ctx=ast.Load()))]
        namespace = {}
        exec(compile(ast.fix_missing_locations(function), str(RUNNER), "exec"), namespace)
        identity = {
            "agentId": "original-agent", "agentName": "original-agent-name",
            "conversationId": "original-conversation", "turnId": "latest-turn",
            "assistantMessageId": "latest-assistant", "assistantContentHash": "latest-hash",
            "providerId": "original-provider", "modelId": "original-model",
        }
        state = {"opened": False, "destination": "first", "mounted": "first"}
        failure = owner.JourneyError("original restore failure")
        receiver = {"station": identity, "receiver": {"visible": True}}
        actions = []

        def harness(method, payload, **options):
            if method == "openCliProviderConversation":
                actions.append("open")
                if failure_stage == "open":
                    raise failure
                self.assertEqual(payload, {
                    key: identity[key] for key in ("agentId", "agentName", "conversationId")
                })
                state["opened"] = True
                return {"visible": True}
            self.assertEqual(method, "restoreCliProviderPrimary")
            actions.append("readback")
            if failure_stage == "readback":
                raise failure
            self.assertEqual(payload, identity)
            self.assertEqual(options, {"timeout": 120})
            if not state["opened"] or state["mounted"] != "latest":
                raise owner.JourneyError("latest restored row is outside the virtualized viewport")
            return receiver

        def key(value, *, selector):
            self.assertTrue(state["opened"])
            self.assertEqual(selector, ".pt-conversation-index-rail")
            stage = "end" if value == owner.NativeKey.END else "enter"
            actions.append(stage)
            if failure_stage == stage:
                raise failure
            if value == owner.NativeKey.END:
                state["destination"] = "latest"
            else:
                self.assertEqual(value, owner.NativeKey.ENTER)
                state["mounted"] = state["destination"]

        runner = owner.AgentNativeJourney.__new__(owner.AgentNativeJourney)
        runner.harness = mock.Mock(side_effect=harness)
        runner.press_native_key = mock.Mock(side_effect=key)
        runner.step = lambda label, action: action()
        if failure_stage:
            with self.assertRaises(owner.JourneyError) as caught:
                namespace["restore"](runner, *identity.values())
            self.assertIs(caught.exception, failure)
            self.assertEqual(actions, ["open", "end", "enter", "readback"][
                :["open", "end", "enter", "readback"].index(failure_stage) + 1
            ])
        else:
            self.assertIs(namespace["restore"](runner, *identity.values()), receiver)

    def test_restart_reveals_latest_original_reply_before_unchanged_readback(self):
        self.run_restart_readback()

    def test_restart_navigation_and_readback_failures_preserve_original_error(self):
        for stage in ("open", "end", "enter", "readback"):
            with self.subTest(stage=stage):
                self.run_restart_readback(stage)

    def test_session_end_waits_for_original_deleted_state(self) -> None:
        from tooling.acceptance.gates.agent import native_agent_runner as owner

        runner = owner.AgentNativeJourney.__new__(owner.AgentNativeJourney)
        runner.station_readback = {}
        active = {
            "committed": True, "settled": False,
            "conversation": {"conversation_id": "original", "status": "active"},
        }
        deleted = {
            **active, "conversation": {"conversation_id": "original", "status": "deleted"},
        }
        runner.harness = mock.Mock(side_effect=[active, deleted])

        def wait(predicate, description, **options):
            self.assertEqual(options, {"timeout": 20})
            self.assertIsNone(predicate())
            return predicate()

        with mock.patch.object(owner, "wait_until", side_effect=wait):
            self.assertIs(runner.wait_cli_session_commit("operation-original", "delete"), deleted)
        observed = runner.station_readback["cliTurnlessSessionEndCommitReadback"]
        self.assertIs(observed["initial"], active)
        self.assertIs(observed["latest"], deleted)
        self.assertEqual(observed["readCount"], 2)
        self.assertEqual(runner.harness.call_args_list, [
            mock.call("readCliProviderSessionOperation", {"operationId": "operation-original"}),
        ] * 2)

    def test_missing_session_end_commit_retains_rejected_original_state(self) -> None:
        from tooling.acceptance.gates.agent import native_agent_runner as owner

        runner = owner.AgentNativeJourney.__new__(owner.AgentNativeJourney)
        runner.station_readback = {}
        active = {
            "committed": True, "settled": True,
            "conversation": {"conversation_id": "original", "status": "active"},
        }
        runner.harness = mock.Mock(return_value=active)
        failure = owner.JourneyError("original commit timeout")

        def wait(predicate, description, **options):
            self.assertEqual(options, {"timeout": 20})
            self.assertIsNone(predicate())
            raise failure

        with mock.patch.object(owner, "wait_until", side_effect=wait):
            with self.assertRaises(owner.JourneyError) as caught:
                runner.wait_cli_session_commit("operation-original", "delete")
        self.assertIs(caught.exception, failure)
        observed = runner.station_readback["cliTurnlessSessionEndCommitReadback"]
        self.assertIs(observed["initial"], active)
        self.assertIs(observed["latest"], active)
        self.assertTrue(observed["latest"]["settled"])
        runner.harness.assert_called_once_with(
            "readCliProviderSessionOperation", {"operationId": "operation-original"},
        )

    def test_cli_provider_dispatches_without_http_provider_configuration(
        self,
    ) -> None:
        self.assertIn(
            '"cli-provider": "agent-cli-provider-primary-native-e2e"',
            self.source,
        )
        self.assertIn('CLI_PROVIDER_PROFILE = os.environ.get("PT_ACCEPTANCE_APPROVED_PROFILE", "one")', self.source)
        self.assertIn('"minimum-usable-chat",', self.source)
        self.assertIn("runner.run_cli_provider()", self.source)

    def test_cli_provider_journey_covers_primary_flow_and_restart(self) -> None:
        journey = self.source.split("    def run_cli_provider(self)", 1)[1]
        journey = journey.split("    def conversation_readback", 1)[0]
        for step in (
            "discover_create_and_open_empty_topic",
            "send_stream_and_persist",
            "restart_native_client",
            "restore_station_conversation_after_restart",
            "create_native_cli_configuration",
            "type_cli_input_native",
            "send_cli_input_native",
            "switch_cli_a_to_b_native",
            "switch_cli_b_back_to_a_native",
            "reject_revoked_selection_without_fabricated_completion",
            "cleanup_cli_provider_fixture",
        ):
            with self.subTest(step=step):
                self.assertIn(step, journey)
        for method in (
            "prepareCliProviderPrimary",
            "executeCliProviderPrimary",
            "restoreCliProviderPrimary",
            "executeCliProviderFailure",
            "cleanupCliProviderPrimary",
        ):
            with self.subTest(method=method):
                self.assertIn(method, journey)
        self.assertIn("cleanupCliProviderPrimaryResidue", self.source)
        self.assertIn('"agent.cli-provider.stream.delta-observed"', journey)
        self.assertIn('"agent.cli-provider.restart.restored"', journey)
        self.assertIn('"agent.cli-provider.revocation.catalog-excluded"', journey)
        self.assertIn(
            '"agent.cli-provider.failure.no-fabricated-completion"',
            journey,
        )
        self.assertIn('prepared_receiver.get("messageCount", -1)', journey)
        self.assertIn('prepared_station.get("messageCount", -1)', journey)
        self.assertNotIn('get("messageCount") or -1', journey)
        self.assertNotIn("PT_AGENT_PROVIDER_API_KEY", journey)
        preparation = self.harness_source.split(
            "async function prepareCliProviderPrimaryJourney", 1,
        )[1].split("type CliObservedEvent", 1)[0]
        self.assertIn("api.listAvailableModels()", preparation)
        self.assertIn("execution_selection: selection", preparation)
        self.assertNotIn("api.getProvider(", preparation)
        execution = self.harness_source.split(
            "async function executeCliProviderPrimaryTurn", 1,
        )[1].split("async function executeCliProviderFailureJourney", 1)[0]
        self.assertNotIn("sendMessage(", execution)
        self.assertIn("external_runtime_delta", execution)

    def test_state_preserving_restart_does_not_require_the_initial_route(
        self,
    ) -> None:
        start = self.source.split("    def start(", 1)[1]
        start = start.split("    def restart_native_runtime", 1)[0]
        restart = self.source.split("    def restart_native_runtime", 1)[1]
        restart = restart.split("    def login", 1)[0]
        self.assertIn("require_initial_route: bool = True", start)
        self.assertIn("if require_initial_route and self.journey not in DIRECT_DEVELOPMENT_JOURNEYS:", start)
        self.assertIn("self.tauri_driver.wait_for_ready()", start)
        self.assertIn("self.tauri_driver.wait_for_acceptance_harness()", start)
        self.assertIn("self.start(require_initial_route=False)", restart)
        self.assertNotIn("self.start()", restart)

    def test_cli_provider_fixture_uses_automatic_thinking_negotiation(self) -> None:
        preparation = self.harness_source.split(
            "async function prepareCliProviderPrimaryJourney",
            1,
        )[1].split(
            "async function executeCliProviderPrimaryTurn",
            1,
        )[0]
        self.assertIn("thinkingMode: 'auto'", preparation)
        self.assertNotIn("thinkingMode: 'disabled'", preparation)

    def test_turnless_hook_approval_uses_hook_wire_owner_and_original_identity(self) -> None:
        from tooling.acceptance.gates.agent import native_agent_runner as owner

        source = ast.parse(self.source)
        assertion = next(
            node for node in ast.walk(source)
            if isinstance(node, ast.Call)
            and isinstance(node.func, ast.Name) and node.func.id == "require"
            and len(node.args) == 2 and isinstance(node.args[1], ast.Constant)
            and node.args[1].value == (
                "Session approval invented a Turn or changed the original execution owner"
            )
        )
        expression = compile(ast.Expression(assertion.args[0]), str(RUNNER), "eval")
        pending = {
            "turnId": "", "attemptId": "", "sessionId": "original-conversation",
            "toolCall": {"executionOwner": "station", "approvalId": "original-approval"},
        }

        def check(value):
            owner.require(eval(expression, {
                "pending": value, "target_conversation": "original-conversation",
            }), assertion.args[1].value)

        check(pending)
        for change in (
            {"turnId": "invented-turn"},
            {"attemptId": "invented-attempt"},
            {"sessionId": "another-conversation"},
            {"toolCall": {"executionOwner": 1, "approvalId": "original-approval"}},
            {"toolCall": {"executionOwner": "native_agent", "approvalId": "original-approval"}},
            {"toolCall": {"executionOwner": "station", "approvalId": ""}},
        ):
            with self.subTest(change=change), self.assertRaises(owner.JourneyError):
                check({**pending, **change})

    def test_cli_provider_revocation_and_cleanup_preserve_unowned_state(
        self,
    ) -> None:
        failure = self.harness_source.split(
            "async function executeCliProviderFailureJourney",
            1,
        )[1].split(
            "async function restoreCliProviderPrimaryJourney",
            1,
        )[0]
        self.assertIn("catalog.models.some", failure)
        self.assertIn("api.updateAgentConversation(", failure)
        self.assertIn("JSON.stringify(after.messages) !== JSON.stringify(before.messages)", failure)
        self.assertNotIn("api.updateProvider(", failure)
        self.assertNotIn("api.addModel(", failure)

        cleanup = self.harness_source.split(
            "async function cleanupCliProviderPrimaryResidue",
            1,
        )[1].split(
            "export function installAcceptanceHarness",
            1,
        )[0]
        self.assertIn("const prefix = `cli-primary-${sampleId}-`", cleanup)
        self.assertIn("candidate.name !== preservedAgentName", cleanup)
        self.assertNotIn("api.deleteProvider(", cleanup)
        self.assertNotIn("api.deleteModel(", cleanup)
        self.assertLess(cleanup.index("clearCliProviderFixtureHookSelection(agent.id)"),
                        cleanup.index("api.listAgentConversations(agent.id"))
        hook_cleanup = self.harness_source.split(
            "async function clearCliProviderFixtureHookSelection", 1,
        )[1].split("async function cleanupCliProviderPrimaryJourney", 1)[0]
        self.assertIn("agent.name.startsWith('cli-primary-cli-')", hook_cleanup)
        self.assertIn("agentHooksApi.select", hook_cleanup)
        self.assertIn("BigInt(agent.hookAgentVersion)", hook_cleanup)
        self.assertIn("inheritGlobal: false, hookIds: []", hook_cleanup)

    def test_cli_provider_gate_and_reviewed_matrix_are_identical(self) -> None:
        self.assertEqual(self.gate["argv"], self.matrix["command_argv"])
        self.assertEqual(self.gate["environment"], self.matrix["environment"])
        self.assertEqual(self.matrix["runtime"]["profile"], "selected-reviewed-profile")
        self.assertEqual(
            self.gate["runtime_matrix"],
            {
                "id": self.matrix["id"],
                "version": self.matrix["version"],
                "sha256": hashlib.sha256(self.matrix_bytes).hexdigest(),
                "expected_tuple_count": self.matrix["expected_tuple_count"],
                "expected_assertion_count": self.matrix[
                    "expected_assertion_count"
                ],
            },
        )
        self.assertEqual(
            self.gate["required_artifact_roles"],
            ["receiver-dom", "station-readback", "cleanup"],
        )


class NativeCLIReviewPersistenceTests(unittest.TestCase):
    def read_proof(self, *, record_id="original-record", auxiliary=1, source_review="review-1",
                   target_id="default", tamper_snapshot=False, skill_action="create",
                   fixture_name="minimal-cli", mutate_snapshot=None, duration_seconds=1,
                   actions_taken=None, error_reason=None, evidence=None):
        import sqlite3
        from contextlib import closing
        from google.protobuf import descriptor_pb2, descriptor_pool, message_factory
        from google.protobuf.json_format import ParseDict
        from tooling.acceptance.gates.agent.native_agent_runner import AgentNativeJourney
        from tooling.acceptance.gates.agent.runtime_snapshot_integrity import runtime_snapshot_hash

        with tempfile.TemporaryDirectory() as temporary:
            run_root = Path(temporary)
            descriptor_path = run_root / "schema.pb"
            compiler = shutil.which("protoc")
            self.assertIsNotNone(compiler, "The original schema requires the official protoc compiler")
            subprocess.run([
                compiler, f"--proto_path={ROOT / 'model'}",
                f"--proto_path={Path(compiler).resolve().parent.parent / 'include'}",
                "--include_imports", f"--descriptor_set_out={descriptor_path}", "domain/agent/agent.proto",
            ], cwd=ROOT, check=True, capture_output=True, timeout=30)
            pool = descriptor_pool.DescriptorPool()
            for descriptor in descriptor_pb2.FileDescriptorSet.FromString(descriptor_path.read_bytes()).file:
                pool.Add(descriptor)
            snapshot_type = message_factory.GetMessageClass(
                pool.FindMessageTypeByName("peers_touch.model.agent.v1.RuntimeSnapshot"),
            )
            fixtures = json.loads((ROOT / "apps/station/app/subserver/agent/service/testdata/runtime-snapshot-hash.json").read_text())
            fixture = next(item for item in fixtures if item["name"] == fixture_name)
            snapshot = ParseDict(fixture["snapshot"], snapshot_type())
            self.assertEqual(runtime_snapshot_hash(snapshot), fixture["hash"])
            snapshot.provider_record_id = record_id
            snapshot.provider_config_version = "7"
            snapshot.execution_selection.kind = 2
            snapshot.execution_selection.record_id = record_id
            snapshot.execution_selection.target_id = target_id
            expected_hash = runtime_snapshot_hash(snapshot)
            if mutate_snapshot is not None:
                mutate_snapshot(snapshot)
            stored = snapshot.SerializeToString(deterministic=True) + (b"\0" if tamper_snapshot else b"")
            database_path = run_root / "station.db"
            with closing(sqlite3.connect(database_path)) as database:
                database.executescript("""
                    CREATE TABLE agent_conversations(id, agent_id, actor_ptid);
                    CREATE TABLE agent_turns(id, conversation_id, agent_id, provider_attempt_count,
                        provider_continuation_count, provider_retry_count, provider_auxiliary_count);
                    CREATE TABLE agent_turn_attempts(id, turn_id, attempt_index, runtime_snapshot, runtime_snapshot_hash);
                    CREATE TABLE agent_reviews(id, turn_id, conversation_id, agent_id, credential_id,
                        actions_taken, error_reason, triggered_at, completed_at);
                    CREATE TABLE agent_memories(id, agent_id, source, source_turn_id, source_review_id);
                """)
                database.execute("INSERT INTO agent_conversations VALUES(?,?,?)", ("topic", "agent", "actor"))
                database.execute("INSERT INTO agent_turns VALUES(?,?,?,?,?,?,?)",
                                 ("turn", "topic", "agent", 1 + auxiliary, 1, 0, auxiliary))
                database.execute("INSERT INTO agent_turn_attempts VALUES(?,?,?,?,?)",
                                 ("attempt", "turn", 1, stored, expected_hash))
                database.execute("INSERT INTO agent_reviews VALUES(?,?,?,?,?,?,?,?,?)", (
                    "review-1", "turn", "topic", "agent", record_id,
                    actions_taken if actions_taken is not None else json.dumps([
                        "m1: memory({\"action\":\"add\"})",
                        "s1: skill_manage(" + json.dumps({"action": skill_action}) + ")",
                    ]), error_reason,
                    "2026-12-05T04:00:00+00:00",
                    f"2026-12-05T04:{duration_seconds // 60:02d}:{duration_seconds % 60:02d}+00:00",
                ))
                database.execute("INSERT INTO agent_memories VALUES(?,?,?,?,?)",
                                 ("memory", "agent", "review", "turn", source_review))
                database.commit()
            runner = AgentNativeJourney.__new__(AgentNativeJourney)
            runner.journey_evidence = evidence if evidence is not None else {}
            runner.run_root, runner.station_url, runner.approved_profile = run_root, "owned-station", "owned-profile"
            runner.actor_ptid = "actor"
            runner.runtime_manifest = {"source": {"workspaceDigest": "sha256:fixture"}}
            with mock.patch(
                "tooling.acceptance.fixtures.chat_native_reset.acceptance_station_environment",
                return_value={"PT_ACCEPTANCE_LOCAL_DATABASE": str(database_path)},
            ), mock.patch(
                "tooling.acceptance.fixtures.chat_native_reset.verify_disposable_station_runtime",
                return_value={"runtimeKind": "local-source", "workspaceDigest": "sha256:fixture",
                              "environment": "owned-profile", "commit": "original"},
            ):
                try:
                    proof = runner.read_cli_review_persistence(
                        "agent", "topic", {"recordId": "original-record", "configVersion": "7", "targetId": "default"},
                    )
                finally:
                    with closing(sqlite3.connect(database_path)) as database:
                        self.assertEqual(database.execute("SELECT runtime_snapshot FROM agent_turn_attempts").fetchone()[0],
                                         stored)
            return proof

    def test_original_schema_snapshot_and_review_memory_sources_are_read_without_mutation(self):
        proof = self.read_proof()
        self.assertEqual(proof["reviews"][0]["recordId"], "original-record")
        self.assertEqual(proof["reviews"][0]["configVersion"], "7")
        self.assertEqual(proof["reviews"][0]["providerAuxiliaryCount"], 1)
        self.assertEqual(proof["memories"][0]["source_review_id"], proof["reviews"][0]["reviewId"])

    def test_another_cli_configuration_cannot_prove_the_selected_review(self):
        with self.assertRaisesRegex(RuntimeError, "substituted its source executor"):
            self.read_proof(record_id="other-record")
        with self.assertRaisesRegex(RuntimeError, "substituted its source executor"):
            self.read_proof(target_id="another-target")

    def test_auxiliary_debit_and_source_review_must_match_the_original_record(self):
        with self.assertRaisesRegex(RuntimeError, "shared auxiliary budget once"):
            self.read_proof(auxiliary=2)
        with self.assertRaisesRegex(RuntimeError, "original Memory sources are absent"):
            self.read_proof(source_review="unrelated-review")

    def test_snapshot_tampering_cannot_be_read_as_current_review_proof(self):
        with self.assertRaisesRegex(RuntimeError, "snapshot integrity mismatch"):
            self.read_proof(tamper_snapshot=True)
        for field, value in (
            ("provider_adapter_version", "changed"), ("provider_runtime_kind", "http"),
            ("thinking_mode", "disabled"), ("external_session_epoch", 2),
        ):
            with self.subTest(field=field), self.assertRaisesRegex(RuntimeError, "snapshot integrity mismatch"):
                self.read_proof(mutate_snapshot=lambda snapshot: setattr(snapshot, field, value))

    def test_complete_production_snapshot_retains_its_original_integrity(self):
        self.assertTrue(self.read_proof(fixture_name="complete-cli")["reviews"])
        for field in ("capabilities", "budget", "tool_approval_recovery", "hook_snapshot"):
            with self.subTest(field=field), self.assertRaisesRegex(RuntimeError, "snapshot integrity mismatch"):
                self.read_proof(fixture_name="complete-cli",
                                mutate_snapshot=lambda snapshot: snapshot.ClearField(field))

    def test_present_default_messages_match_the_production_hash(self):
        self.assertTrue(self.read_proof(fixture_name="present-default-messages")["reviews"])

    def test_review_deadline_remains_bounded(self):
        with self.assertRaisesRegex(RuntimeError, "120-second execution"):
            self.read_proof(duration_seconds=126)

    def test_skill_list_cannot_prove_a_native_review_mutation(self):
        with self.assertRaisesRegex(RuntimeError, "did not create or update a Skill"):
            self.read_proof(skill_action="list")
        self.assertTrue(self.read_proof(skill_action="patch")["reviews"])

    def test_failed_tool_metadata_survives_assertion_without_private_arguments(self):
        evidence = {}
        actions = json.dumps([
            'm1: memory({"action":"add","content":"private-memory"})',
            's1: skill_manage({"action":"create","content":"private-skill"}) [error]',
            'private-call-id: private-tool({"secret":"private-argument"})',
        ])
        with self.assertRaisesRegex(RuntimeError, "persisted a failed tool result"):
            self.read_proof(actions_taken=actions, evidence=evidence)
        diagnostic = evidence["cliReview"]["persistenceDiagnostic"]
        self.assertEqual(diagnostic["reviews"][0]["tools"], [
            {"name": "memory", "isError": False},
            {"name": "skill_manage", "isError": True},
            {"name": "unknown", "isError": False},
        ])
        self.assertEqual(diagnostic["reviews"][0]["providerAuxiliaryCount"], 1)
        self.assertEqual(diagnostic["memories"][0]["source_review_id"], "review-1")
        self.assertNotIn("private-", json.dumps(evidence))

    def test_error_reason_and_malformed_actions_are_not_exported(self):
        for actions, reason, error_type in (
            ("private-malformed-json", None, json.JSONDecodeError),
            (None, "private-provider-error", RuntimeError),
        ):
            with self.subTest(actions=actions, reason=reason):
                evidence = {}
                with self.assertRaises(error_type):
                    self.read_proof(actions_taken=actions, error_reason=reason, evidence=evidence)
                row = evidence["cliReview"]["persistenceDiagnostic"]["reviews"][0]
                self.assertEqual(row["errorReasonPresent"], bool(reason))
                self.assertEqual(row["actionsValid"], actions is None)
                self.assertNotIn("private-", json.dumps(evidence))

    def test_successful_proof_exports_tools_without_original_argument_values(self):
        evidence = {}
        proof = self.read_proof(actions_taken=json.dumps([
            'm1: memory({"action":"add","content":"private-memory"})',
            's1: skill_manage({"action":"create","content":"private-skill"})',
        ]), evidence=evidence)
        self.assertEqual(proof["reviews"][0]["tools"], [
            {"name": "memory", "isError": False}, {"name": "skill_manage", "isError": False},
        ])
        self.assertNotIn("private-", json.dumps({"proof": proof, "evidence": evidence}))


class NativeCLIReviewGrowthObservationTests(unittest.TestCase):
    def test_failed_wait_retains_last_actual_growth_without_changing_failure(self):
        from tooling.acceptance.gates.agent import native_agent_runner as owner

        before = {"snapshot": {"totalReviews": 0}, "skills": [], "memories": []}
        no_actions = {"snapshot": {"totalReviews": 1}, "skills": [], "memories": []}
        runner = owner.AgentNativeJourney.__new__(owner.AgentNativeJourney)
        runner.journey_evidence = {}
        runner.harness = mock.Mock(return_value=no_actions)
        diagnostic_error = OSError("private-diagnostic-error")
        runner.read_cli_review_persistence = mock.Mock(side_effect=diagnostic_error)
        original = RuntimeError("original Review timeout")

        def wait(predicate, description, timeout):
            self.assertEqual(timeout, 150)
            self.assertIsNone(predicate())
            raise original

        with mock.patch.object(owner, "wait_until", side_effect=wait):
            with self.assertRaises(RuntimeError) as caught:
                runner.wait_cli_review_growth("agent", "topic", before, [], {"recordId": "original"})
        self.assertIs(caught.exception, original)
        evidence = runner.journey_evidence["cliReview"]
        self.assertIs(evidence["before"], before)
        self.assertIs(evidence["after"], no_actions)
        self.assertEqual(evidence["state"], "failed")
        runner.read_cli_review_persistence.assert_called_once_with(
            "agent", "topic", {"recordId": "original"},
        )
        self.assertEqual(evidence["persistenceFailure"], {"type": "OSError"})
        self.assertNotIn("private-", json.dumps(evidence))

    def test_failed_growth_keeps_original_error_when_persistence_read_succeeds(self):
        from tooling.acceptance.gates.agent import native_agent_runner as owner

        runner = owner.AgentNativeJourney.__new__(owner.AgentNativeJourney)
        runner.journey_evidence = {}
        proof = {"reviews": [{"reviewId": "original-review"}]}
        runner.read_cli_review_persistence = mock.Mock(return_value=proof)
        original = owner.JourneyError("original growth failure")
        with mock.patch.object(owner, "wait_until", side_effect=original):
            with self.assertRaises(owner.JourneyError) as caught:
                runner.wait_cli_review_growth("agent", "topic", {}, [], {})
        self.assertIs(caught.exception, original)
        self.assertIs(runner.journey_evidence["cliReview"]["persistence"], proof)
        self.assertEqual(runner.journey_evidence["cliReview"]["state"], "failed")

    def test_review_and_memory_without_skill_remain_pending_until_all_original_oracles_pass(self):
        from tooling.acceptance.gates.agent import native_agent_runner as owner

        before = {"snapshot": {"totalReviews": 0}, "skills": [], "memories": []}
        memory_only = {"snapshot": {"totalReviews": 1}, "skills": [],
                       "memories": [{"source": "review", "sourceTurnId": "original-turn"}]}
        after = {**memory_only, "skills": [{"id": "original-skill"}]}
        runner = owner.AgentNativeJourney.__new__(owner.AgentNativeJourney)
        runner.journey_evidence = {}
        runner.harness = mock.Mock(side_effect=[memory_only, after])

        def wait(predicate, description, timeout):
            self.assertIsNone(predicate())
            return predicate()

        with mock.patch.object(owner, "wait_until", side_effect=wait):
            self.assertIs(runner.wait_cli_review_growth("agent", "topic", before, [], {}), after)
        self.assertEqual(runner.journey_evidence["cliReview"]["state"], "passed")


if __name__ == "__main__":
    unittest.main()
