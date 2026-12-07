"""Gate action boundaries; synthetic source checks, never Native proof."""
from copy import deepcopy
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from selenium.webdriver.common.keys import Keys

from tooling.acceptance.core import GateError
from tooling.acceptance.gates.chat.device_search_runner import DeviceSearchGate


class DeviceSearchActionTests(unittest.TestCase):
    def gate(self):
        events = []
        gate = object.__new__(DeviceSearchGate)
        client = Mock()
        gate.clients = {"alice": client}
        gate.replay = SimpleNamespace(
            begin_action=Mock(side_effect=lambda name, intent: (
                events.append(("before", name, intent)), {"name": name},
            )[1]),
            finish_action=Mock(side_effect=lambda pending: events.append(("after", pending["name"]))),
        )
        gate.wait_js = Mock()
        gate.settled = Mock(side_effect=lambda: events.append(("settled",)))
        gate.press = Mock(side_effect=lambda key: events.append(("key", key)))
        gate.field = Mock(return_value=client.find_element.return_value)
        return gate, client, events

    def test_query_wraps_one_real_input_sequence_and_terminal_observation(self):
        gate, client, events = self.gate()
        field = client.find_element.return_value
        field.clear.side_effect = lambda: events.append(("clear",))
        field.send_keys.side_effect = lambda value: events.append(("input", value))
        gate.fill("线程", replay_name="query")
        self.assertEqual(events, [
            ("before", "query", {"kind": "query", "value": "线程", "admitted": True}),
            ("clear",), ("input", "线程"), ("settled",), ("after", "query"),
        ])
        self.assertEqual(field.send_keys.call_count, 1)
        self.assertEqual(gate.replay.finish_action.call_count, 1)

    def test_already_selected_filter_is_not_fabricated_as_a_new_action(self):
        gate, client, events = self.gate()
        button = client.find_element.return_value
        button.get_attribute.return_value = "true"
        gate.select_filter("messages", replay_name="filter")
        self.assertEqual(events, [])
        button.click.assert_not_called()
        gate.replay.begin_action.assert_not_called()
        button.get_attribute.return_value = "false"
        button.click.side_effect = lambda: events.append(("click",))
        gate.select_filter("functions", replay_name="filter")
        self.assertEqual(events, [
            ("before", "filter", {"kind": "filter", "filterId": "functions"}),
            ("click",), ("settled",), ("after", "filter"),
        ])

    def test_submit_consumes_retained_selection_before_recording_the_actual_enter(self):
        gate, client, events = self.gate()
        client.execute_script.return_value = 2
        field = gate.field()
        client.semantic_key_sequence.side_effect = lambda element, *keys: events.append(
            ("keys", element, keys))
        gate.wait_js.side_effect = lambda *_: events.append(("input-ready",))
        gate.submit_input(replay_name="submit")
        self.assertEqual(events, [
            ("keys", field, (Keys.ARROW_UP, Keys.ARROW_UP)), ("input-ready",),
            ("before", "submit", {"kind": "submit"}),
            ("key", Keys.ENTER), ("settled",), ("after", "submit"),
        ])

    def test_submit_without_selection_still_requires_the_current_input_focus(self):
        gate, client, events = self.gate()
        client.execute_script.return_value = 0
        gate.wait_js.side_effect = lambda *_: events.append(("input-ready",))
        gate.submit_input(replay_name="submit")
        client.semantic_key_sequence.assert_not_called()
        self.assertEqual(events, [
            ("input-ready",), ("before", "submit", {"kind": "submit"}),
            ("key", Keys.ENTER), ("settled",), ("after", "submit"),
        ])

    def test_unsettled_selection_does_not_record_or_dispatch_enter(self):
        gate, client, _ = self.gate()
        client.execute_script.return_value = 3
        gate.wait_js.side_effect = GateError("Search selection did not return to input")
        with self.assertRaisesRegex(GateError, "selection did not return"):
            gate.submit_input(replay_name="submit")
        client.semantic_key_sequence.assert_called_once_with(
            gate.field(), Keys.ARROW_UP, Keys.ARROW_UP, Keys.ARROW_UP)
        gate.press.assert_not_called()
        gate.replay.begin_action.assert_not_called()
        gate.replay.finish_action.assert_not_called()

    def test_failed_before_observation_does_not_dispatch_or_retry_the_action(self):
        gate, client, _ = self.gate()
        gate.replay.begin_action.side_effect = GateError("original frame changed")
        with self.assertRaises(GateError):
            gate.fill("线程", replay_name="query")
        client.find_element.assert_not_called()
        gate.replay.finish_action.assert_not_called()

    def test_backspace_records_real_keys_without_replacing_the_input(self):
        gate, client, events = self.gate()
        field = client.find_element.return_value
        gate.input_action("线程", lambda: gate.press(Keys.BACKSPACE),
                          replay_name="backspace_cache")
        self.assertEqual(events, [
            ("before", "backspace_cache",
             {"kind": "query", "value": "线程", "admitted": True}),
            ("key", Keys.BACKSPACE), ("settled",), ("after", "backspace_cache"),
        ])
        field.clear.assert_not_called()
        field.send_keys.assert_not_called()

    def test_failed_key_acknowledgement_keeps_the_action_incomplete(self):
        gate, client, _ = self.gate()
        gate.wait_js.side_effect = GateError("key input was not acknowledged")
        with self.assertRaises(GateError):
            gate.input_action("线程z", lambda: gate.field().send_keys("z"),
                              replay_name="continuity_suffix")
        client.find_element.return_value.send_keys.assert_called_once_with("z")
        gate.replay.finish_action.assert_not_called()

    def test_failed_before_observation_does_not_dispatch_the_original_key_action(self):
        gate, _, _ = self.gate()
        action = Mock()
        gate.replay.begin_action.side_effect = GateError("original frame changed")
        with self.assertRaises(GateError):
            gate.input_action("线程", action, replay_name="backspace_cache")
        action.assert_not_called()
        gate.replay.finish_action.assert_not_called()


class DeviceSearchClipboardTests(unittest.TestCase):
    def gate(self):
        gate = object.__new__(DeviceSearchGate)
        gate.clients = {"alice": Mock()}
        gate.runtime_binding = SimpleNamespace(native_adapter=Mock())
        gate.report = Mock()
        gate.report.runtime = {"search": {}}
        gate.evidence_dir = None
        gate.surface = Mock(return_value={"painted": True})
        gate.assert_condition = Mock()
        capture = {
            "geometry": {"viewport": {"width": 900, "height": 700}},
            "presentation": {},
            "model": {"groups": [{"key": "messages", "rows": [{
                "rowKey": "original-row", "copyable": True,
                "resource": {"id": "original-message", "sourceId": "original-source"},
            }]}]},
        }
        gate.presentation_frame = Mock(side_effect=lambda: deepcopy(capture))
        gate.receiver.execute_async_script.return_value = True
        gate.receiver.get_page_source.return_value = "<html></html>"
        item = {
            "sourceId": "original-source", "resource": {"id": "original-message"},
            "title": "Original title", "snippet": "原始内容\n",
        }
        return gate, item, "Original title\n原始内容\n"

    def capture(self, gate, item, host_text):
        def observe(predicate, description, *, timeout):
            result = predicate()
            if not result:
                raise GateError(description)
            return result

        with (
            patch("tooling.acceptance.gates.chat.device_search_runner.async_harness",
                  return_value={"page": {"items": [item]}}),
            patch("tooling.acceptance.gates.chat.device_search_runner.wait_until",
                  side_effect=observe),
            patch("tooling.acceptance.gates.chat.device_search_runner.subprocess.check_output",
                  return_value=host_text) as host_read,
        ):
            try:
                gate.capture_presentation_body("copy", [], {}, {}, {})
            finally:
                host_read.assert_not_called()

    def test_reads_exact_bound_receiver_bytes_after_one_copy_action(self):
        gate, item, expected = self.gate()
        gate.runtime_binding.native_adapter.read_clipboard.return_value = expected.encode("utf-8")
        self.capture(gate, item, "unrelated host clipboard")
        gate.runtime_binding.native_adapter.read_clipboard.assert_called_once_with()
        gate.receiver.find_element.return_value.click.assert_called_once_with()
        gate.assert_condition.assert_called_once_with("copy_action", True, "original-row")
        self.assertEqual(gate.report.runtime["search"]["copyAction"]["text"], expected)
        self.assertTrue(gate.report.runtime["search"]["copyAction"]["clipboardMatched"])

    def test_matching_host_cannot_hide_wrong_receiver_clipboard(self):
        for wrong in (b"", b"unrelated receiver", "Original title\n原始内容".encode("utf-8")):
            with self.subTest(wrong=wrong):
                gate, item, expected = self.gate()
                gate.runtime_binding.native_adapter.read_clipboard.return_value = wrong
                with self.assertRaisesRegex(GateError, "real Search clipboard effect"):
                    self.capture(gate, item, expected)
                gate.assert_condition.assert_not_called()
                self.assertNotIn("copyAction", gate.report.runtime["search"])
                self.assertNotIn("presentationCaptures", gate.report.runtime["search"])

    def test_receiver_failure_propagates_without_publishing_success(self):
        gate, item, expected = self.gate()
        failure = GateError("bound receiver clipboard unavailable")
        gate.runtime_binding.native_adapter.read_clipboard.side_effect = failure
        with self.assertRaises(GateError) as caught:
            self.capture(gate, item, expected)
        self.assertIs(caught.exception, failure)
        gate.receiver.find_element.return_value.click.assert_called_once_with()
        gate.assert_condition.assert_not_called()
        self.assertNotIn("copyAction", gate.report.runtime["search"])


if __name__ == "__main__":
    unittest.main()
