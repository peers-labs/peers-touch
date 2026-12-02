"""Independent oracle checks; these do not establish Native product proof."""

import base64
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from tooling.acceptance.gates.agent.workspace_coding_journey import BUILD, INITIAL, ORACLE
from tooling.acceptance.gates.agent import workspace_coding_journey as coding
from tooling.acceptance.gates.agent import workspace_command_journey as command
from tooling.acceptance.gates.agent.workspace_command_journey import _shell_schema
from tooling.acceptance.gates.agent.workspace_read_journey import _workspace_ref


class CodingResultOracleTests(unittest.TestCase):
    def execute(self, changes=None, native_oracle=ORACLE):
        workspace, actor, device = Path("/owned-workspace"), "actor", "owned-device"
        reference = _workspace_ref(workspace, actor, device)
        original_hash = coding._sha256(INITIAL.encode())
        outputs = [
            {},
            {},
            {"path": f"{reference}/coding/totals.py", "sha256": original_hash,
             "content": INITIAL, "exists": True, "truncated": False},
            {"path": f"{reference}/coding/test_totals.py", "sha256": coding._sha256(ORACLE.encode()),
             "content": ORACLE, "exists": True, "truncated": False},
            {"files": [{"path": "coding/totals.py", "before_hash": original_hash,
                        "status": "applied"}]},
            {"command": "make", "args": ["--no-print-directory", "-f", "coding.mk", "build"],
             "exit_code": 0, "timed_out": False, "stderr": "Ran 3 tests\n\nOK\n"},
        ]
        for index, update in changes or ():
            outputs[index].update(update)
        names = ["local_file_glob", "local_file_search", "local_file_read",
                 "local_file_read", "local_file_patch", "local_shell_exec"]
        calls = []
        for index, (name, output) in enumerate(zip(names, outputs)):
            arguments = {"path": "[REDACTED]"}
            if name == "local_file_patch":
                arguments = {"files": [{"path": "[REDACTED]", "before_sha256": original_hash}]}
            elif name == "local_shell_exec":
                arguments = {"command": "make", "args": output["args"]}
            calls.append({
                "toolName": name, "executionOwner": coding.DESKTOP_OWNER,
                "targetDeviceId": device, "status": coding.SUCCEEDED,
                "sideEffectReceiptId": f"receipt-{index}", "dispatchCommittedAt": {"seconds": "1"},
                "redactedArguments": json.dumps(arguments), "result": json.dumps({"output": output}),
            })
        turn = {
            "state": "completed", "turnId": "coding-turn",
            "readback": {"diagnostics": {"replay": {
                "toolCalls": calls,
                "attempts": [{"runtimeSnapshot": {"providerId": "provider", "modelId": "model"}}],
            }}},
        }
        runner = SimpleNamespace(
            actor_ptid=actor, provider_id="provider", model_id="model",
            journey_evidence={}, assertions=[],
        )

        def require(value, reason):
            if not value:
                raise AssertionError(reason)

        def native_bytes(_runner, path):
            return (native_oracle if path.name == "test_totals.py" else
                    BUILD if path.name == "coding.mk" else
                    "from decimal import Decimal\ndef total(rows):\n"
                    "    return sum((q * Decimal(p) for q,p in rows), Decimal('0'))\n").encode()

        with patch.object(coding, "_send_and_read", return_value=turn), \
                patch.object(coding, "_native_file_bytes", side_effect=native_bytes):
            coding._coding(runner, workspace, device, Mock(), require)
        return runner.journey_evidence["realCoding"]

    def test_redacted_request_paths_retain_exact_original_result_proof(self):
        result = self.execute()
        self.assertEqual(result["testCount"], 3)
        self.assertEqual(result["buildReceiptId"], "receipt-5")

    def test_wrong_original_locator_or_hash_remains_refused(self):
        for update in (
            {"path": "wks-foreign/coding/totals.py"},
            {"sha256": "wrong-original-hash"},
            {"content": "different original source"},
        ):
            with self.subTest(update=update), self.assertRaises(AssertionError):
                self.execute([(2, update)])

    def test_redaction_cannot_hide_changed_patch_target_or_base(self):
        for member in (
            {"path": "coding/test_totals.py", "before_hash": coding._sha256(INITIAL.encode()),
             "status": "applied"},
            {"path": "coding/totals.py", "before_hash": "wrong-original-hash", "status": "applied"},
            {"path": "coding/totals.py", "before_hash": coding._sha256(INITIAL.encode()),
             "status": "not-applied"},
        ):
            with self.subTest(member=member), self.assertRaises(AssertionError):
                self.execute([(4, {"files": [member]})])

    def test_independent_native_oracle_bytes_remain_required(self):
        with self.assertRaises(AssertionError):
            self.execute(native_oracle="modified independent tests")


class ProcessNotificationOracleTests(unittest.TestCase):
    def execute(self, duplicate=False, user_input="", output_change=None,
                receipt_change=False):
        identity = {"session_id": "original-session", "execution_id": "original-execution"}
        marker = "original-exit-original-run"
        start_call = {"toolCallId": "original-call", "result": "original-start",
                      "sideEffectReceiptId": "original-receipt"}
        origin_entry = {"turn": {"turn_id": "origin", "final_response": "Waiting",
                                 "user_input": "Start the process"}}
        origin = {
            "turnId": "origin", "conversationId": "conversation",
            "readback": {"traces": {"entries": [origin_entry]}},
        }
        follow_up = {"turn": {"turn_id": "follow-up", "final_response": marker,
                              "user_input": user_input}}
        pending = {"turn": {"turn_id": "follow-up", "final_response": "",
                            "user_input": user_input}}
        entries = [origin_entry, follow_up]
        if duplicate:
            entries.append({"turn": {"turn_id": "duplicate", "final_response": marker}})
        output = {
            "process_identity": identity, "status": "exited", "exit_code": 0,
            "chunk_b64": base64.b64encode(marker.encode()).decode(),
            **(output_change or {}),
        }
        read_call = {
            "toolName": "local_process_read", "status": coding.SUCCEEDED,
            "sideEffectReceiptId": "read-receipt", "targetDeviceId": "device",
            "result": json.dumps({"output": output}),
        }
        evidence = {
            "messages": {"messages": [{"turnId": "origin", "role": "user"},
                                      {"turnId": "follow-up", "role": "assistant"}]},
            "diagnostics": {"replay": {"toolCalls": [read_call]}},
        }
        original_readback = {
            "diagnostics": {"replay": {"toolCalls": [{
                **start_call,
                "sideEffectReceiptId": "changed" if receipt_change else "original-receipt",
            }]}},
        }
        runner = SimpleNamespace(
            runtime_manifest={"runId": "original-run"}, harness=Mock(return_value=evidence),
            driver=Mock(), station_readback={}, dom_evidence={}, screenshots={},
            journey_evidence={}, assertions=[],
        )
        runner.driver.get_screenshot_as_png.return_value = b"synthetic-unit-image"

        def require(value, reason):
            if not value:
                raise AssertionError(reason)

        def wait_until(predicate, label, **_kwargs):
            if label == "fresh original process notification Turn":
                self.assertIsNone(predicate())
            result = predicate()
            require(result is not None, "The original wait never observed a result")
            return result

        with patch.object(coding, "_process_call",
                          return_value=(origin, start_call, {"process_identity": identity})), \
                patch.object(coding, "_turn_evidence", side_effect=[
                    {"traces": {"entries": [origin_entry, pending]}},
                    {"traces": {"entries": entries}}, original_readback,
                ]), \
                patch.object(coding, "reveal_native_message",
                             return_value={"text": marker}):
            coding._exit_notification(runner, "device", wait_until, require)
        return runner

    def test_original_snake_case_trace_reaches_fresh_native_output(self):
        runner = self.execute()
        self.assertTrue(runner.journey_evidence["processNotification"]["noUserMessage"])
        self.assertEqual(runner.journey_evidence["processNotification"]["notificationTurnId"],
                         "follow-up")
        runner.harness.assert_called_once_with("getFoundationTurnEvidence", {
            "conversationId": "conversation", "turnId": "follow-up",
        })

    def test_duplicate_notification_and_snake_case_user_input_are_refused(self):
        for options in ({"duplicate": True}, {"user_input": "forged user message"}):
            with self.subTest(options=options), self.assertRaises(AssertionError):
                self.execute(**options)

    def test_original_resource_output_exit_and_receipt_remain_required(self):
        for options in (
            {"output_change": {"process_identity": {"session_id": "foreign"}}},
            {"output_change": {"status": "running"}},
            {"output_change": {"exit_code": 7}},
            {"output_change": {"chunk_b64": base64.b64encode(b"foreign output").decode()}},
            {"receipt_change": True},
        ):
            with self.subTest(options=options), self.assertRaises(AssertionError):
                self.execute(**options)


class CodingOracleTests(unittest.TestCase):
    def test_original_workspace_stages_nested_coding_inputs_before_native_actions(self):
        def inspect_staged_inputs(_runner, workspace):
            self.assertEqual((workspace / "coding/totals.py").read_text(), INITIAL)
            self.assertEqual((workspace / "coding/test_totals.py").read_text(), ORACLE)
            self.assertEqual((workspace / "coding.mk").read_text(), BUILD)
            self.assertEqual((workspace / "items.csv").read_text(), command.INPUTS)
            self.assertFalse((workspace / "verify.mk").exists())
            raise RuntimeError("native staging inspected")

        with tempfile.TemporaryDirectory() as root, \
                patch.object(command, "_stage_workspace", side_effect=inspect_staged_inputs):
            runner = SimpleNamespace(run_root=Path(root))
            with self.assertRaisesRegex(RuntimeError, "native staging inspected"):
                command.run_workspace_command(runner, Mock(), Mock())

    def run_oracle(self, implementation):
        with tempfile.TemporaryDirectory() as root:
            path = Path(root)
            (path / "totals.py").write_text(implementation)
            (path / "test_totals.py").write_text(ORACLE)
            return subprocess.run(
                ["python3", "test_totals.py"], cwd=path,
                capture_output=True, text=True, timeout=10,
            )

    def test_oracle_rejects_original_bug_and_quantity_loss(self):
        self.assertNotEqual(self.run_oracle(INITIAL).returncode, 0)
        faulty = "from decimal import Decimal\ndef total(rows):\n    return sum((Decimal(p) for q,p in rows), Decimal('0'))\n"
        self.assertNotEqual(self.run_oracle(faulty).returncode, 0)

    def test_oracle_rejects_binary_float_prices(self):
        faulty = "from decimal import Decimal\ndef total(rows):\n    return Decimal(sum(q * float(p) for q,p in rows))\n"
        self.assertNotEqual(self.run_oracle(faulty).returncode, 0)

    def test_oracle_accepts_exact_arithmetic_and_empty_input(self):
        valid = "from decimal import Decimal\ndef total(rows):\n    return sum((q * Decimal(p) for q,p in rows), Decimal('0'))\n"
        result = self.run_oracle(valid)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("Ran 3 tests", result.stderr)

    def test_model_schema_comes_from_the_canonical_catalog(self):
        schema, reference = _shell_schema()
        self.assertEqual(schema["properties"]["command"]["type"], "string")
        self.assertEqual(schema["properties"]["args"]["items"]["type"], "string")
        self.assertTrue(reference.startswith("inline-sha256:"))


class CommandOracleTests(unittest.TestCase):
    def execute(self, extra=None, output=None, **overrides):
        workspace = Path("/owned-workspace")
        device = "owned-device"
        args = {"command": "make", "args": command.COMMAND, **(extra or {})}
        call = {
            "toolName": command.SHELL_TOOL, "status": command.SUCCEEDED,
            "executionOwner": command.DESKTOP_OWNER, "targetDeviceId": device,
            "dispatchCommittedAt": {"seconds": "1"}, "sideEffectReceiptId": "original-receipt",
            "redactedArguments": json.dumps(args), "toolCallId": "original-call",
            "manifestId": command.SHELL_CAPABILITY, "manifestVersion": "2", "bindingRevision": "2",
            "result": json.dumps({
                "audit": {"shellAccess": "full"},
                "output": {
                    "command": "make", "args": command.COMMAND,
                    "cwd": command._workspace_ref(workspace, "actor", device, command.SHELL_CAPABILITY),
                    "exit_code": 0, "stdout": "45.00\n", "stderr": "", "timed_out": False,
                    **(output or {}),
                },
            }),
            **overrides,
        }
        turn = {
            "state": "completed", "turnId": "original-turn",
            "readback": {"diagnostics": {"replay": {"toolCalls": [call]}}},
        }
        runner = SimpleNamespace(
            actor_ptid="actor", driver=Mock(), dom_evidence={}, screenshots={},
        )
        runner.driver.execute_script.return_value = {"stdout": "45.00\n", "exitCode": "0"}
        runner.driver.get_screenshot_as_png.return_value = b"synthetic-unit-image"

        def require(value, message):
            if not value:
                raise AssertionError(message)

        def original_bytes(_runner, path):
            return (command.RECIPE if path.name == "verify.mk" else command.INPUTS).encode()

        with patch.object(command, "_send_and_read", return_value=turn), \
                patch.object(command, "_native_file_bytes", side_effect=original_bytes), \
                patch.object(command, "_verify_tool_card_motion"):
            return command._execute_proven_recipe(
                runner, workspace, device, lambda predicate, *_args, **_kwargs: predicate(), require,
            )

    def test_original_recipe_accepts_omitted_or_schema_bounded_timeout(self):
        for extra in (None, {"timeout_ms": 1}, {"timeout_ms": 600000}):
            with self.subTest(extra=extra):
                _, facts = self.execute(extra)
                self.assertEqual(facts["receiptId"], "original-receipt")
                self.assertEqual(facts["args"], command.COMMAND)

    def test_recipe_rejects_out_of_schema_parameters(self):
        for extra in ({"timeout_ms": 0}, {"timeout_ms": 600001}, {"timeout_ms": True},
                      {"timeout_ms": "600000"}, {"cwd": "/unapproved"},
                      {"command": "cat"}, {"args": ["different.mk"]}):
            with self.subTest(extra=extra), self.assertRaises(AssertionError):
                self.execute(extra)

    def test_optional_timeout_does_not_replace_device_or_receipt_proof(self):
        for overrides in ({"sideEffectReceiptId": ""}, {"dispatchCommittedAt": None},
                          {"targetDeviceId": "foreign-device"}, {"status": command.DENIED}):
            with self.subTest(overrides=overrides), self.assertRaises(AssertionError):
                self.execute({"timeout_ms": 600000}, **overrides)

    def test_optional_timeout_does_not_replace_the_actual_output_or_exit(self):
        for output in ({"exit_code": 7}, {"timed_out": True}, {"stdout": "wrong\n"},
                       {"stderr": "failure"}):
            with self.subTest(output=output), self.assertRaises(AssertionError):
                self.execute({"timeout_ms": 600000}, output=output)


if __name__ == "__main__":
    unittest.main()
