from __future__ import annotations

import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import Mock, call, patch

from tooling.acceptance.drivers.native import NativeKey
from tooling.acceptance.gates.agent import native_agent_runner
from tooling.acceptance.gates.agent.chat_composer_scenarios import (
    _committed_attachment,
    _native_attachment_inputs,
    _persisted_conversation_id,
    request_history,
    slash,
)
from tooling.acceptance.gates.agent.native_agent_runner import JourneyError


class ChatComposerScenariosTest(unittest.TestCase):
    def test_native_paste_failure_retains_observation_and_releases_clipboard(self) -> None:
        observed = {"events": [{"kind": "paste", "types": [], "files": []}]}
        for capture_fails in (False, True):
            with self.subTest(capture_fails=capture_fails), TemporaryDirectory() as temporary:
                root = Path(temporary)
                adapter = Mock()
                adapter.capture_screenshot.side_effect = lambda path: path.write_bytes(b"original-png")
                driver = Mock()
                driver.execute_script.side_effect = [
                    None, RuntimeError("observer unavailable") if capture_fails else observed,
                ]
                runner = SimpleNamespace(
                    runtime_binding=SimpleNamespace(native_adapter=adapter),
                    tauri_driver=SimpleNamespace(process_id=31), driver=driver,
                    press_native_key=Mock(), dom_evidence={},
                )
                with patch(
                    "tooling.acceptance.gates.agent.chat_composer_scenarios._composer_resources",
                    return_value=[],
                ), patch(
                    "tooling.acceptance.gates.agent.chat_composer_scenarios._new_uploaded_resource",
                    side_effect=JourneyError("original PNG paste failure"),
                ), self.assertRaisesRegex(JourneyError, "original PNG paste failure"):
                    _native_attachment_inputs(runner, root)
                runner.press_native_key.assert_called_once()
                adapter.write_clipboard_content.assert_called_once_with(
                    b"original-png", mime_type="image/png",
                )
                adapter.write_clipboard.assert_called_once_with(b"")
                self.assertEqual(
                    runner.dom_evidence["native-paste-input"],
                    {"captureError": "RuntimeError"} if capture_fails else observed,
                )
                self.assertIn(
                    "window.__ptNativePasteObservation?.()",
                    driver.execute_script.call_args.args[0],
                )

    def test_native_drop_identity_reads_actual_station_attachment_schema(self) -> None:
        original = {"attachment_id": "original", "object_ref": "oss-original",
                    "checksum": "sha256:original", "size_bytes": 17}
        self.assertIs(
            _committed_attachment({"messages": [{"attachments": [original]}]}, "original"),
            original,
        )

    def test_native_drop_identity_rejects_missing_or_duplicate_attachments(self) -> None:
        original = {"attachment_id": "original"}
        for readback in (
            {}, {"messages": []},
            {"messages": [{"attachments": [original, original]}]},
        ):
            with self.subTest(readback=readback), self.assertRaises(JourneyError):
                _committed_attachment(readback, "original")

    def test_persisted_conversation_waits_for_draft_promotion(self) -> None:
        runner = SimpleNamespace(
            runtime_snapshot=Mock(
                side_effect=(
                    {"currentSessionKey": "draft:agent:conversation-1"},
                    {"currentSessionKey": "conversation-1"},
                )
            )
        )

        with patch.object(native_agent_runner.WAIT_TICK, "wait"):
            conversation_id = _persisted_conversation_id(runner)

        self.assertEqual(conversation_id, "conversation-1")
        self.assertEqual(runner.runtime_snapshot.call_count, 2)

    def test_persisted_conversation_fails_on_terminal_turn_error(self) -> None:
        runner = SimpleNamespace(
            runtime_snapshot=Mock(
                return_value={
                    "currentSessionKey": "draft:agent:conversation-1",
                    "operation": {"runState": "failed"},
                    "assistant": {
                        "error": "attachment rejected",
                        "typedError": {
                            "error_type": "CONTEXT_ATTACHMENT_REJECTED",
                            "details": {
                                "reason_code": "attachment_object_is_unavailable",
                            },
                        },
                    },
                }
            )
        )

        with self.assertRaisesRegex(
            JourneyError,
            "attachment Turn failed before Topic promotion",
        ):
            _persisted_conversation_id(runner)

        self.assertEqual(runner.runtime_snapshot.call_count, 1)

    def test_slash_preserves_draft_and_uses_original_help_palette(self) -> None:
        element = Mock()
        element.get_attribute.return_value = "Preserve "
        driver = Mock()
        driver.find_element.return_value = element
        runner = SimpleNamespace(
            driver=driver,
            set_input_value=Mock(),
            click_visible=Mock(),
            wait_visible_element=Mock(return_value={
                "selector": "[data-pt-agent-command-palette]",
                "text": "Commands and Skills", "attributes": {},
            }),
            press_native_key=Mock(),
            visible_element_state=Mock(side_effect=[
                {"attributes": {"data-command-palette-view": "commands"}},
                {"attributes": {"data-command-palette-view": "help"}},
                None,
            ]),
        )

        with patch.object(native_agent_runner.WAIT_TICK, "wait"), patch(
            "tooling.acceptance.gates.agent.chat_composer_scenarios.wait_until",
            side_effect=lambda operation, description: native_agent_runner.wait_until(
                operation, description, timeout=.02,
            ),
        ):
            result = slash(runner)

        self.assertEqual(result["value"], "Preserve ")
        self.assertEqual(runner.visible_element_state.call_count, 3)
        runner.click_visible.assert_any_call('[data-command-id="help"]', "open local command help")
        runner.press_native_key.assert_called_once()
        runner.set_input_value.assert_has_calls(
            [
                call(
                    "[data-pt-agent-composer-input]",
                    "Preserve ",
                    "slash draft",
                ),
                call(
                    "[data-pt-agent-composer-input]",
                    "",
                    "clear slash draft",
                ),
            ]
        )

    def test_slash_rejects_visible_palette_without_current_help_view(self) -> None:
        runner = SimpleNamespace(
            driver=Mock(), set_input_value=Mock(), click_visible=Mock(),
            wait_visible_element=Mock(return_value={
                "text": "Old help snapshot",
                "attributes": {"data-command-palette-view": "help"},
            }),
            visible_element_state=Mock(return_value={
                "text": "Commands and Skills",
                "attributes": {"data-command-palette-view": "commands"},
            }),
            press_native_key=Mock(),
        )
        runner.driver.find_element.return_value.get_attribute.return_value = "Preserve "
        with patch.object(native_agent_runner.WAIT_TICK, "wait"), patch(
            "tooling.acceptance.gates.agent.chat_composer_scenarios.wait_until",
            side_effect=lambda operation, description: native_agent_runner.wait_until(
                operation, description, timeout=.01,
            ),
        ), self.assertRaisesRegex(JourneyError, "local help projection"):
            slash(runner)
        runner.press_native_key.assert_not_called()
        runner.set_input_value.assert_called_once()

    def test_history_restores_resource_identities_and_the_unsent_draft(self) -> None:
        original = {"id": "original", "objectRef": "oss-original", "source": "brief.md", "status": "ready"}
        unsent = {"id": "unsent", "objectRef": "oss-unsent", "source": "items.csv", "status": "ready"}
        element = Mock()
        element.get_attribute.side_effect = ["original request", "Unsent request run"]
        driver = Mock()
        driver.find_element.return_value = element
        runner = SimpleNamespace(
            runtime_snapshot=Mock(return_value={"currentSessionKey": "topic"}),
            runtime_manifest={"runId": "run"}, set_input_value=Mock(),
            driver=driver, screenshots={}, press_native_key=Mock(),
        )
        with patch(
            "tooling.acceptance.gates.agent.chat_composer_scenarios._composer_resources",
            side_effect=[[unsent], [original], [unsent]],
        ):
            result = request_history(runner, "original request", [original])
        self.assertEqual(result["recovered"]["resources"], [original])
        self.assertEqual(result["restored"]["resources"], [unsent])
        self.assertEqual(result["restored"]["text"], "Unsent request run")
        runner.press_native_key.assert_has_calls([
            call(NativeKey.HOME, selector="[data-pt-agent-composer-input]"),
            call(NativeKey.ARROW_UP),
            call(NativeKey.END, selector="[data-pt-agent-composer-input]"),
            call(NativeKey.ARROW_DOWN),
        ])
        element.send_keys.assert_not_called()

    def test_history_rejects_matching_bytes_in_another_topic(self) -> None:
        driver = Mock()
        driver.find_element.return_value.get_attribute.return_value = "original request"
        runner = SimpleNamespace(
            runtime_snapshot=Mock(side_effect=[
                {"currentSessionKey": "topic"}, {"currentSessionKey": "foreign"},
            ]),
            runtime_manifest={"runId": "run"}, set_input_value=Mock(),
            driver=driver, screenshots={}, press_native_key=Mock(),
        )
        with patch(
            "tooling.acceptance.gates.agent.chat_composer_scenarios._composer_resources",
            return_value=[],
        ), self.assertRaisesRegex(JourneyError, "original Topic"):
            request_history(runner, "original request", [])


if __name__ == "__main__":
    unittest.main()
