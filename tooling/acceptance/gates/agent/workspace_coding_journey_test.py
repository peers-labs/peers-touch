"""Independent oracle checks; these do not establish Native product proof."""

import base64
import copy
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


class ProcessStopOracleTests(unittest.TestCase):
    def execute(self, call_change=None, row_change=None, original_change=None,
                forbidden_notification=False, remains_running=False, output_change=None,
                readback_delay=None):
        device = "original-device"
        identity = {
            "session_id": "original-session", "execution_id": "original-execution",
            "conversation_id": "conversation", "turn_id": "start",
            "attempt_id": "original-attempt", "tool_call_id": "call-start",
            "request_id": "original-request", "device_id": device,
            "capability_session_id": "original-lease", "capability_lease_revision": "2",
            "fencing_token": "3", "dispatch_sequence": "4",
            "worker_generation": "original-generation", "resource_ref": "original-resource",
        }
        script = "import time; print('process-ready', flush=True); time.sleep(120)"
        arguments = [
            {"command": "python3", "args": ["-u", "-c", script], "timeout_ms": 60000},
            {"session_id": identity["session_id"], "cursor": 0, "max_bytes": 8192},
            {"session_id": identity["session_id"], "cursor": 0, "max_bytes": 8192,
             "timeout_ms": 50},
            {"session_id": identity["session_id"]},
        ]
        turns, calls = [], []
        for index, operation in enumerate(("start", "read", "wait", "stop")):
            output = {"process_identity": identity, "status": "running"}
            if index:
                output.update({"exit_code": None, "chunk_b64": base64.b64encode(b"process-ready").decode()})
            if output_change and index == output_change[0]:
                output.update(output_change[1])
            call = {
                "toolCallId": f"call-{operation}", "toolName": f"local_process_{operation}",
                "redactedArguments": json.dumps(arguments[index]), "executionOwner": coding.DESKTOP_OWNER,
                "targetDeviceId": device, "status": coding.SUCCEEDED,
                "sideEffectReceiptId": f"receipt-{operation}", "dispatchCommittedAt": {"seconds": "1"},
                "result": json.dumps({"output": output}),
            }
            if call_change and index == call_change[0]:
                call.update(call_change[1])
            calls.append(call)
            turns.append({
                "state": "completed", "turnId": operation, "conversationId": "conversation",
                "readback": {
                    "diagnostics": {"replay": {"toolCalls": [call]}},
                    "traces": {"entries": [{"turn": {"turn_id": operation}}]},
                },
            })
        projected_identity = {
            parts[0] + "".join(part.title() for part in parts[1:]): value
            for key, value in identity.items() for parts in [key.split("_")]
        }
        row = {
            "sessionId": identity["session_id"], "conversationId": "conversation",
            "turnId": "start", "deviceId": device, "command": "python3", "args": arguments[0]["args"],
            "status": 3, "endedAt": {"seconds": "2"}, "notificationDisposition": "suppressed",
            "notificationTurnId": "", "processIdentity": projected_identity,
            "processObservation": {
                "identity": projected_identity, "status": 3, "sequence": "3",
                "notificationSuppressed": True, "observedAt": {"seconds": "2"},
            },
        }
        if row_change:
            for key, value in row_change.items():
                if key == "processObservation":
                    row[key].update(value)
                else:
                    row[key] = value
        original = {**calls[0], **(original_change or {})}
        entries = [{"turn": {"turn_id": turn["turnId"]}} for turn in turns]
        if forbidden_notification:
            entries.append({"turn": {"turn_id": "forbidden-notification"}})
        evidence = {
            "terminalSessions": [row], "traces": {"entries": entries},
            "messages": {"messages": [{"turnId": turn["turnId"], "role": "assistant"} for turn in turns]},
            "diagnostics": {"replay": {"toolCalls": [original]}},
        }
        pending = copy.deepcopy(evidence)
        pending_row = pending["terminalSessions"][0]
        pending_row.update({"status": 1, "endedAt": None})
        pending_row["processObservation"].update({"status": 1, "notificationSuppressed": False})
        runner = SimpleNamespace(journey_evidence={}, station_readback={}, assertions=[])

        def require(value, message):
            if not value:
                raise AssertionError(message)

        def wait_until(predicate, label, *, timeout):
            self.assertEqual(label, "original process termination and notification suppression")
            self.assertEqual(timeout, 30)
            for _ in range(3):
                result = predicate()
                if result is not None:
                    return result
            raise TimeoutError("original process remained running")

        from tooling.acceptance.gates.agent import native_agent_runner as native
        clock = [0.0]
        readbacks = iter([pending, pending if remains_running else evidence,
                          pending if remains_running else evidence])

        def readback(_runner, _turn, *, timeout):
            self.assertGreater(timeout, 0)
            self.assertEqual(timeout, 30 - clock[0])
            value = next(readbacks)
            if readback_delay is not None:
                clock[0] += readback_delay
            return value

        with patch.object(coding, "_send_and_read", side_effect=turns), \
                patch.object(coding, "_turn_evidence", side_effect=readback), \
                patch.object(coding.time, "monotonic", side_effect=lambda: clock[0]), \
                patch.object(native.WAIT_TICK, "wait"):
            coding._stop_process(
                runner, device,
                native.wait_until if readback_delay is not None else wait_until, require,
            )
        return runner

    def test_async_stop_waits_for_original_worker_termination_and_suppression(self):
        runner = self.execute()
        self.assertEqual(runner.journey_evidence["processLifecycle"]["observedStatus"], 3)
        self.assertIsNone(runner.journey_evidence["processLifecycle"]["observedExitCode"])
        self.assertTrue(runner.journey_evidence["processLifecycle"]["notificationSuppressed"])
        self.assertIn("processStop", runner.station_readback)

    def test_each_operation_requires_the_original_tool_and_arguments(self):
        for index in range(4):
            for change in (
                {"toolName": "local_shell_exec"},
                {"redactedArguments": json.dumps({"session_id": "foreign-session"})},
                {"targetDeviceId": "foreign-device"}, {"sideEffectReceiptId": ""},
            ):
                with self.subTest(index=index, change=change), self.assertRaises(AssertionError):
                    self.execute(call_change=(index, change))

    def test_running_resource_cannot_pass_as_stop_success(self):
        with self.assertRaises(TimeoutError):
            self.execute(remains_running=True)

    def test_stop_cannot_fabricate_exit_zero_for_a_signalled_process(self):
        with self.assertRaisesRegex(AssertionError, "fabricated an exit code"):
            self.execute(output_change=(3, {"status": "killed", "exit_code": 0}))
        self.execute(output_change=(3, {"status": "killed", "exit_code": None}))

    def test_exact_arguments_do_not_treat_boolean_or_float_as_integer(self):
        for change in (
            {"session_id": "original-session", "cursor": False, "max_bytes": 8192},
            {"session_id": "original-session", "cursor": 0, "max_bytes": 8192.0},
        ):
            with self.subTest(change=change), self.assertRaises(AssertionError):
                self.execute(call_change=(1, {"redactedArguments": json.dumps(change)}))

    def test_terminal_fact_and_suppression_are_independent_requirements(self):
        for change in (
            {"notificationDisposition": "pending"}, {"notificationTurnId": "forbidden"},
            {"processObservation": {"notificationSuppressed": False}},
            {"status": 4, "processObservation": {"status": 4}},
            {"processObservation": {"status": 1}}, {"endedAt": None},
            {"processObservation": {"sequence": "0"}}, {"deviceId": "foreign-device"},
            {"args": ["-c", "different-command"]}, {"processIdentity": {"sessionId": "foreign"}},
            {"processObservation": {"identity": {"sessionId": "foreign"}}},
        ):
            with self.subTest(change=change), self.assertRaises(AssertionError):
                self.execute(row_change=change)

    def test_notification_and_original_receipt_mutation_remain_refused(self):
        for options in (
            {"forbidden_notification": True}, {"original_change": {"result": "changed"}},
            {"original_change": {"sideEffectReceiptId": "changed"}},
            {"call_change": (3, {"sideEffectReceiptId": "receipt-start"})},
        ):
            with self.subTest(options=options), self.assertRaises(AssertionError):
                self.execute(**options)

    def test_final_readback_retains_all_original_dispatch_facts(self):
        for change in (
            {"targetDeviceId": "foreign-device"}, {"executionOwner": 0},
            {"status": 0}, {"dispatchCommittedAt": None},
            {"dispatchCommittedAt": {"seconds": "99"}},
        ):
            with self.subTest(change=change), self.assertRaises(AssertionError):
                self.execute(original_change=change)

    def test_slow_readback_cannot_cross_or_extend_original_deadline(self):
        from tooling.acceptance.gates.agent import native_agent_runner as native

        for delay in (30, 119):
            with self.subTest(delay=delay), self.assertRaisesRegex(
                native.JourneyError, "timed out.*exceeded its deadline",
            ):
                self.execute(readback_delay=delay)
        self.execute(readback_delay=10)

    def test_remaining_budget_reaches_existing_native_harness(self):
        runner = SimpleNamespace(harness=Mock(return_value={"observed": True}))
        result = command._turn_evidence(
            runner, {"turnId": "start", "conversationId": "conversation"}, timeout=7.5,
        )
        self.assertEqual(result, {"observed": True})
        runner.harness.assert_called_once_with(
            "getFoundationTurnEvidence",
            {"turnId": "start", "conversationId": "conversation"}, timeout=7.5,
        )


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
