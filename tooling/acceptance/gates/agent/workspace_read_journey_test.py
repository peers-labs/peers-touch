"""Source checks for the original native read-card oracle."""
import json
from pathlib import Path
import subprocess
import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from tooling.acceptance.gates.agent import workspace_read_journey as journey
from tooling.acceptance.gates.agent.workspace_read_journey import _delegated_child, _has_file_bytes


class NativeCompletedResponseOracleTests(unittest.TestCase):
    def read_response(self, source, displayed):
        prompt = "report the actual result"
        runner = SimpleNamespace(
            runtime_snapshot=MagicMock(return_value={
                "operation": {"turnId": "completed-turn", "conversationId": "topic",
                              "runState": "completed"},
                "assistant": {"turnId": "completed-turn", "id": "answer"},
            }),
            set_input_value=MagicMock(), click_visible=MagicMock(), driver=MagicMock(),
            visible_element_state=MagicMock(return_value=None),
            journey_evidence={}, station_readback={}, dom_evidence={}, screenshots={},
            harness=MagicMock(return_value={"diagnostics": {"replay": {"toolCalls": []}}}),
            invoke_readback_command=MagicMock(return_value={
                "entry": {"turn": {"final_response": source}},
            }),
            conversation_readback=MagicMock(return_value={"messages": [
                {"turnId": "completed-turn", "role": "user", "content": prompt},
                {"turnId": "completed-turn", "role": "assistant", "content": source},
            ]}),
        )
        runner.runtime_snapshot.side_effect = [
            {"operation": {"turnId": "previous"}},
            runner.runtime_snapshot.return_value,
        ]

        def require(condition, reason):
            if not condition:
                raise AssertionError(reason)

        def wait(operation, description, **kwargs):
            value = operation()
            require(value is not None, description)
            return value

        with patch.object(journey, "reveal_native_message", return_value={"text": displayed}):
            return journey._send_and_read(runner, prompt, "coding", wait, require)

    def test_completed_result_matches_actual_setext_heading_rendering(self):
        source = "stdout ; exit 0\n----------------------------------------------------------------------\nRan 3 tests in 0.001s\n\nOK"
        result = self.read_response(source, "stdout ; exit 0Ran 3 tests in 0.001sOK")
        self.assertEqual(result["finalResponse"], source)
        self.assertEqual(result["nativeResponse"], "stdout ; exit 0Ran 3 tests in 0.001sOK")

    def test_markdown_formatting_cannot_hide_changed_result_text(self):
        source = "**Ran 3 tests**\n\n`OK`"
        self.assertEqual(self.read_response(source, "Ran 3 testsOK")["finalResponse"], source)
        for displayed in ["Ran 2 testsOK", "Ran 3 testsFAILED", "Ran 3 tests", ""]:
            with self.subTest(displayed=displayed), self.assertRaises(AssertionError):
                self.read_response(source, displayed)


class NativeCodeSourceOracleTests(unittest.TestCase):
    def source(self, text, *, numbered=True, visible=True):
        runner = SimpleNamespace(
            driver=MagicMock(), wait_visible_element=MagicMock(return_value={"text": "decorated"}),
        )
        runner.driver.execute_script.return_value = "capture script"
        journey._native_code_readback(runner, "pre code", "original source")
        script = runner.driver.execute_script.call_args.args[0]
        # Exercise the observed CodeBlock DOM with real text nodes, highlighting
        # spans and aria-hidden line numbers; never rewrite the original node.
        harness = r"""
        const fs = require('fs');
        const {JSDOM} = require(require.resolve('jsdom', {
          paths: [require.resolve('vitest/package.json')],
        }));
        const input = JSON.parse(fs.readFileSync(0, 'utf8'));
        const dom = new JSDOM('<pre><code></code></pre>');
        global.document = dom.window.document;
        const code = document.querySelector('code');
        input.text.split('\n').forEach((text, index, lines) => {
          const line = document.createElement('span');
          line.className = 'pt-code-line';
          if (input.numbered) {
            const number = document.createElement('span');
            number.className = 'pt-line-number';
            number.setAttribute('aria-hidden', 'true');
            number.textContent = String(index + 1);
            line.append(number);
          }
          const token = document.createElement('span');
          token.textContent = text;
          line.append(token);
          if (index < lines.length - 1) line.append('\n');
          code.append(line);
        });
        code.getClientRects = () => input.visible ? [{}] : [];
        const before = code.outerHTML;
        const text = new Function(input.script)('pre code');
        process.stdout.write(JSON.stringify({text, unchanged: before === code.outerHTML}));
        """
        completed = subprocess.run(
            ["node", "-e", harness],
            input=json.dumps({"script": script, "text": text, "numbered": numbered, "visible": visible}),
            cwd=Path(__file__).resolve().parents[4] / "apps/desktop",
            text=True, capture_output=True, check=True, timeout=5,
        )
        return json.loads(completed.stdout)

    def test_numbered_json_retains_its_actual_numbers_and_layout(self):
        original = '{\n  "count": 2,\n  "label": "line 1"\n}\n'
        observed = self.source(original)
        self.assertEqual(observed, {"text": original, "unchanged": True})
        self.assertEqual(json.loads(observed["text"]), json.loads(original))

    def test_source_keeps_blank_lines_spaces_unicode_and_trailing_newline(self):
        original = '\ufeff  first  \r\n\n第二行 2 <tag>&\n'
        self.assertEqual(self.source(original), {"text": original, "unchanged": True})
        self.assertEqual(self.source(original, numbered=False), {"text": original, "unchanged": True})

    def test_hidden_or_disappeared_source_is_not_read_from_old_visible_state(self):
        self.assertEqual(self.source("private", visible=False), {"text": None, "unchanged": True})
        runner = SimpleNamespace(
            driver=MagicMock(), wait_visible_element=MagicMock(return_value={"text": "stale"}),
        )
        runner.driver.execute_script.return_value = None
        with self.assertRaisesRegex(ValueError, "no longer visible"):
            journey._native_code_readback(runner, "pre code", "original source")


class NativeReadCardOracleTests(unittest.TestCase):
    def readback_fixture(self, *, failed=False, group_open=True, item_open=True, single=False):
        receipt = {"toolCallId": "read", "toolName": "local_file_read",
                   "status": journey.FAILED if failed else journey.SUCCEEDED}
        result = {"turnId": "turn", "readback": {"diagnostics": {
            "replay": {"toolCalls": [receipt]},
        }}}
        group, item = MagicMock(), MagicMock()
        group.get_attribute.return_value = "true" if group_open else "false"
        item.get_attribute.return_value = "true" if item_open else "false"
        driver = MagicMock()
        driver.find_elements.side_effect = [[] if single else [group], [item], [MagicMock()]]
        driver.execute_script.return_value = {"name": journey.READ_TOOL, "errorText": "Permission denied"}
        runner = SimpleNamespace(driver=driver, click_visible=MagicMock(), dom_evidence={},
                                 visible_element_state=MagicMock(return_value={"text": "Permission denied"}))
        return runner, result

    def require(self, condition, reason):
        if not condition:
            raise ValueError(reason)

    def test_single_read_card_is_inspected_without_a_group_toggle(self):
        runner, result = self.readback_fixture(single=True)
        facts = journey._native_tool_readback(runner, result, "single", self.require)
        self.assertIn("read", facts)

    def test_folded_success_is_read_by_native_disclosure_and_restores_fold(self):
        runner, result = self.readback_fixture(single=True)
        runner.driver.execute_script.side_effect = [True, None, {"name": journey.READ_TOOL}]
        facts = journey._native_tool_readback(runner, result, "folded", self.require)
        self.assertIn("read", facts)
        actions = [call.args[1] for call in runner.click_visible.call_args_list]
        self.assertEqual(actions, [
            "expand folded process record", "restore folded folded process record",
        ])

    def test_folded_failure_remains_a_failure_without_automatic_disclosure(self):
        runner, result = self.readback_fixture(failed=True)
        runner.driver.execute_script.return_value = True
        with self.assertRaisesRegex(ValueError, "record hid its reason"):
            journey._native_tool_readback(runner, result, "failure", self.require)
        runner.click_visible.assert_not_called()

    def test_failed_inner_read_restores_only_the_success_record_it_opened(self):
        runner, result = self.readback_fixture(single=True)
        runner.driver.execute_script.side_effect = [True, None, {"name": "wrong-tool"}]
        with self.assertRaisesRegex(ValueError, "matching read tool"):
            journey._native_tool_readback(runner, result, "readback", self.require)
        self.assertEqual(runner.click_visible.call_args_list[-1].args[1],
                         "restore readback folded process record")

    def test_closed_failure_cannot_be_proven_by_automatically_opening_it(self):
        for kwargs in [{"group_open": False}, {"item_open": False}, {"single": True, "item_open": False}]:
            runner, result = self.readback_fixture(failed=True, **kwargs)
            with self.assertRaisesRegex(ValueError, "hid its reason"):
                journey._native_tool_readback(runner, result, "failure", self.require)
            runner.click_visible.assert_not_called()

    def test_expanded_failure_without_visible_reason_is_rejected(self):
        runner, result = self.readback_fixture(failed=True)
        runner.visible_element_state.return_value = None
        with self.assertRaisesRegex(ValueError, "not visible"):
            journey._native_tool_readback(runner, result, "failure", self.require)
        runner.click_visible.assert_not_called()

    def evidence(self):
        source = "\ufefforiginal\r\n第二行\r\n"
        output = {"path": "wks-original/a.txt", "bytesRead": len(source.encode()),
                  "truncated": False, "content": source}
        return source, output, {
            "readback": {"diagnostics": {"replay": {"toolCalls": [{
                "toolCallId": "read", "toolName": "local_file_read",
                "result": json.dumps({"output": output}),
            }]}}},
            "nativeTools": {"read": {"read": {**output, "missing": False}}},
        }

    def test_matches_original_typed_dom_bytes_and_receipt(self):
        source, output, evidence = self.evidence()
        self.assertTrue(_has_file_bytes(evidence, output["path"], source))

    def test_rejects_mismatched_typed_dom_even_with_an_old_json_block(self):
        for key, value in [("path", "foreign/a.txt"), ("bytesRead", 0),
                           ("truncated", True), ("missing", True), ("content", "changed")]:
            source, output, evidence = self.evidence()
            evidence["nativeTools"]["read"]["read"][key] = value
            evidence["nativeTools"]["read"]["blocks"] = [json.dumps(output)]
            self.assertFalse(_has_file_bytes(evidence, output["path"], source), key)


class OriginalDelegatedChildOracleTests(unittest.TestCase):
    def evidence(self):
        child = {
            "TaskID": "read-child", "ParentTurnID": "parent-turn",
            "ChildConversationID": "child-topic", "ChildTurnID": "child-turn",
            "Status": "completed", "ChildToolset": ["local_file_read"],
        }
        call = {"toolName": "delegate_task", "toolCallId": "original-call",
                "status": 7, "result": json.dumps([child])}
        return child, call, {
            "turnId": "parent-turn", "conversationId": "parent-topic",
            "readback": {"diagnostics": {"replay": {"toolCalls": [call]}}},
        }

    def test_resolves_only_original_parent_receipt(self):
        child, call, evidence = self.evidence()
        self.assertEqual(_delegated_child(evidence), (call, child))

    def test_running_receipt_retains_original_identity_without_fabricating_output(self):
        child, call, evidence = self.evidence()
        child.update(Status="running", ResultSummary="", EndedAt=None)
        call["result"] = json.dumps([child])
        self.assertEqual(_delegated_child(evidence), (call, child))

    def test_rejects_foreign_reused_missing_and_failed_children(self):
        for key, value in [
            ("ParentTurnID", "foreign-parent"), ("ChildConversationID", "parent-topic"),
            ("ChildTurnID", "parent-turn"), ("ChildTurnID", ""), ("TaskID", ""),
            ("Status", "failed"), ("ChildToolset", ["delegate_task"]),
        ]:
            child, call, evidence = self.evidence()
            child[key] = value
            call["result"] = json.dumps([child])
            with self.assertRaises(ValueError, msg=key):
                _delegated_child(evidence)

    def test_rejects_failed_or_ambiguous_parent_receipts(self):
        for status, count in [(8, 1), (7, 0), (7, 2)]:
            _, call, evidence = self.evidence()
            call["status"] = status
            evidence["readback"]["diagnostics"]["replay"]["toolCalls"] = [call] * count
            with self.assertRaises(ValueError):
                _delegated_child(evidence)

    def test_pending_receipt_is_proven_only_by_its_actual_completed_child(self):
        child, _, _ = self.evidence()
        child.update(Status="running", ResultSummary="", EndedAt=None)
        original = dict(child)
        output = {"turnId": "child-turn", "role": "assistant",
                  "status": "completed", "content": "original batch"}
        history = {"messages": [output]}
        evidence = {"diagnostics": {"replay": {"turnId": "child-turn", "status": 7}}}
        self.assertIsNone(journey._completed_child_output(child, history, evidence))
        evidence["diagnostics"]["replay"]["status"] = 11
        self.assertEqual(journey._completed_child_output(child, history, evidence), output)
        self.assertEqual(child, original)

    def test_rejects_foreign_failed_changed_or_missing_actual_child_output(self):
        child, _, _ = self.evidence()
        child["ResultSummary"] = "original batch"
        output = {"turnId": "child-turn", "role": "assistant",
                  "status": "completed", "content": "original batch"}
        for status, turn, messages in [
            (12, "child-turn", [output]), (11, "foreign-turn", [output]),
            (11, "child-turn", []), (11, "child-turn", [output, output]),
            (11, "child-turn", [{**output, "content": "changed"}]),
            (11, "child-turn", [{**output, "turnId": "foreign-turn"}]),
            (11, "child-turn", [{**output, "status": "streaming"}]),
        ]:
            with self.assertRaises(ValueError):
                journey._completed_child_output(child, {"messages": messages}, {
                    "diagnostics": {"replay": {"turnId": turn, "status": status}},
                })

    def test_native_child_open_reveals_the_exact_control_after_disclosure(self):
        class PortalReached(Exception):
            pass

        for expanded, present in [(False, True), (True, True), (False, False)]:
            with self.subTest(expanded=expanded, present=present):
                child, call, parent = self.evidence()
                child.update(TaskDescription="read original bytes", ResultSummary="batch")
                call["result"] = json.dumps([child])
                inputs = {"messageId": "child-input", "turnId": "child-turn",
                          "role": "user", "content": child["TaskDescription"]}
                output = {"messageId": "child-output", "turnId": "child-turn",
                          "role": "assistant", "status": "completed", "content": "batch"}
                action = ('[data-pt-agent-tool-call-group="parent-turn"] '
                          '[data-pt-agent-tool-call="original-call"] '
                          '[data-pt-agent-delegation-open="read-child"]')
                revealed = False
                clicked = []

                def scroll(script, selector):
                    nonlocal revealed
                    self.assertIn("scrollIntoView", script)
                    self.assertEqual(selector, action)
                    revealed = present

                def visible(selector):
                    if selector == action:
                        return {"selector": selector, "text": "Open task"} if revealed else None
                    return {"text": "parent receipt"}

                def click(selector, description):
                    if selector == action and not revealed:
                        raise ValueError("native control is clipped")
                    clicked.append(selector)

                def wait_visible(selector, description, **kwargs):
                    if selector == '[data-pt-agent-delegated-execution="child-topic"]':
                        raise PortalReached()
                    return {"attributes": {"aria-expanded": "true" if expanded else "false"}}

                def wait(operation, description, **kwargs):
                    value = operation()
                    if value is None:
                        raise ValueError("original control remains invisible")
                    return value

                def require(condition, reason):
                    if not condition:
                        raise ValueError(reason)

                runner = SimpleNamespace(
                    driver=MagicMock(), dom_evidence={}, station_readback={},
                    invoke_readback_command=MagicMock(return_value={"conversation": {
                        "conversation_id": "child-topic", "parent_id": "parent-topic", "status": "active",
                    }}),
                    conversation_readback=MagicMock(return_value={"messages": [inputs, output]}),
                    harness=MagicMock(return_value={"diagnostics": {"replay": {
                        "turnId": "child-turn", "status": 11, "toolCalls": [{
                            "toolName": journey.READ_TOOL, "result": json.dumps({
                                "path": "wks/brief.md", "content": "original bytes",
                                "bytesRead": 14, "truncated": False,
                            }),
                        }],
                    }}}),
                    set_input_value=MagicMock(), visible_element_state=visible,
                    click_visible=click, wait_visible_element=wait_visible,
                )
                runner.driver.execute_script.side_effect = scroll
                runner.driver.execute_async_script.return_value = present
                expected = PortalReached if present else ValueError
                with patch.object(journey, "_device_receipts", return_value=True), self.assertRaises(expected):
                    journey._inspect_delegated_child(
                        runner, parent, "original-device", "wks/brief.md",
                        "original bytes", "batch", wait, require,
                    )
                self.assertEqual(action in clicked, present)
                self.assertEqual("delegatedChildOpening" in runner.dom_evidence, present)


class OriginalReadLocationOracleTests(unittest.TestCase):
    def evidence(self):
        old_bytes = "original v1"
        current_bytes = "current v2\n第二行"
        calls = [{
            "toolCallId": "original-read", "toolName": "local_file_read",
            "result": json.dumps({"output": {"path": "wks-original/a.txt", "content": old_bytes}}),
        }]
        evidence = {
            "conversationId": "original-topic", "turnId": "original-turn",
            "readback": {"diagnostics": {"replay": {"toolCalls": calls}}},
        }
        runner = SimpleNamespace(
            driver=MagicMock(), runtime_snapshot=MagicMock(return_value={"currentSessionKey": "original-topic"}),
            click_visible=MagicMock(), screenshots={}, visible_element_state=MagicMock(return_value={}),
            harness=MagicMock(side_effect=[None, evidence["readback"]]),
            wait_visible_element=MagicMock(side_effect=[{}, {"text": current_bytes}]),
        )
        runner.driver.find_element.return_value.get_attribute.return_value = "unsent draft"
        runner.driver.execute_script.return_value = current_bytes
        return runner, evidence, current_bytes

    def open(self, runner, evidence, current_bytes):
        def require(condition, reason):
            if not condition:
                raise ValueError(reason)
        with patch.object(journey, "_native_tool_readback"):
            return journey._open_original_read_location(
                runner, evidence, "wks-original/a.txt", current_bytes, None, require, phase="restarted",
            )

    def test_old_receipt_opens_current_file_without_rewriting_receipt(self):
        runner, evidence, current_bytes = self.evidence()
        observed = self.open(runner, evidence, current_bytes)
        self.assertEqual(observed["source"]["text"], current_bytes)
        self.assertEqual(observed["callId"], "original-read")
        self.assertIn("original v1", evidence["readback"]["diagnostics"]["replay"]["toolCalls"][0]["result"])
        runner.click_visible.assert_any_call(
            '[data-pt-agent-tool-call="original-read"] [data-pt-tool-open-location="wks-original/a.txt"]',
            "open the file from its original read receipt",
        )

    def test_historical_or_foreign_view_bytes_cannot_prove_current_location(self):
        for displayed in ["original v1", "foreign v2"]:
            runner, evidence, current_bytes = self.evidence()
            runner.wait_visible_element.side_effect = [{}, {"text": displayed}]
            runner.driver.execute_script.return_value = displayed
            with self.assertRaises(ValueError):
                self.open(runner, evidence, current_bytes)

    def test_changed_receipts_or_topic_cannot_prove_read_only_inspection(self):
        runner, evidence, current_bytes = self.evidence()
        runner.harness.side_effect = [None, {"diagnostics": {"replay": {"toolCalls": []}}}]
        with self.assertRaises(ValueError):
            self.open(runner, evidence, current_bytes)
        runner, evidence, current_bytes = self.evidence()
        runner.runtime_snapshot.side_effect = [
            {"currentSessionKey": "original-topic"}, {"currentSessionKey": "foreign-topic"},
        ]
        with self.assertRaises(ValueError):
            self.open(runner, evidence, current_bytes)
