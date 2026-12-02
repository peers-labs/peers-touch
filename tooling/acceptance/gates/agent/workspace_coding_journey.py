"""Attach-only coding and background-process proof in the original U05 Journey."""

from __future__ import annotations

import base64
import json
import time

from tooling.acceptance.gates.agent.workspace_artifact_journey import _native_file_bytes, _sha256
from tooling.acceptance.gates.agent.workspace_command_journey import (
    _arguments, _calls, _matches_shell_command, _turn_evidence,
)
from tooling.acceptance.gates.agent.workspace_read_journey import (
    DESKTOP_OWNER, SUCCEEDED, _send_and_read, _workspace_ref, reveal_native_message,
)


INITIAL = (
    "from decimal import Decimal\n\n"
    "def total(rows):\n"
    "    # BUG: quantities and exact decimal prices are ignored.\n"
    "    return Decimal('0')\n"
)
ORACLE = (
    "import unittest\n"
    "from decimal import Decimal\n"
    "from totals import total\n\n"
    "class TotalsTest(unittest.TestCase):\n"
    "    def test_purchase(self):\n"
    "        self.assertEqual(total([(2, '12.50'), (3, '4.00'), (1, '8.00')]), Decimal('45.00'))\n"
    "    def test_empty(self):\n"
    "        self.assertEqual(total([]), Decimal('0'))\n"
    "    def test_decimal(self):\n"
    "        self.assertEqual(total([(3, '0.10'), (7, '0.03')]), Decimal('0.51'))\n"
    "\nif __name__ == '__main__':\n"
    "    unittest.main()\n"
)
BUILD = ".PHONY: build\nbuild:\n\t@cd coding && python3 test_totals.py\n"
CODING_TOOLS = {"local_file_glob", "local_file_search", "local_file_read", "local_file_patch", "local_shell_exec"}


def prepare_workspace_coding(workspace):
    """Include original coding inputs in the existing workspace staging."""
    (workspace / "coding").mkdir()
    fixtures = {"coding/totals.py": INITIAL, "coding/test_totals.py": ORACLE, "coding.mk": BUILD}
    for name, content in fixtures.items():
        (workspace / name).write_bytes(content.encode())


def _device_calls(turn, device_id, require):
    calls = _calls(turn)
    require(calls and all(
        call["executionOwner"] == DESKTOP_OWNER and call["targetDeviceId"] == device_id
        and call["status"] == SUCCEEDED and call["sideEffectReceiptId"]
        and call["dispatchCommittedAt"] for call in calls
    ), "Every coding/process call must retain an actual device dispatch and successful receipt")
    require(len({call["sideEffectReceiptId"] for call in calls}) == len(calls),
            "Independent calls reused a side effect receipt")
    return calls


def _output(call):
    return json.loads(call["result"])["output"]


def _process_call(runner, prompt, phase, device_id, wait_until, require):
    turn = _send_and_read(runner, prompt, phase, wait_until, require, terminal_timeout=180)
    calls = _device_calls(turn, device_id, require)
    require(turn["state"] == "completed" and len(calls) == 1, "Expected one actual process operation")
    return turn, calls[0], _output(calls[0])


def _coding(runner, workspace, device_id, wait_until, require):
    turn = _send_and_read(
        runner,
        "Fix the decimal purchase calculator in the authorized workspace. "
        "First use local_file_glob to find coding/*.py, then local_file_search for BUG, "
        "then local_file_read to inspect totals.py and test_totals.py. "
        "Implement total(rows) as the exact Decimal sum of quantity times price, including empty inputs. "
        "Use local_file_patch with the original SHA-256 returned by the read tool. "
        "Modify only coding/totals.py; preserve the tests and coding.mk. "
        'Finally run local_shell_exec with command make and args ["--no-print-directory","-f","coding.mk","build"]. '
        "Report only the actual test result. Do not use other tools.",
        "real-coding-outcome", wait_until, require, terminal_timeout=360,
    )
    calls = _device_calls(turn, device_id, require)
    names = [call["toolName"] for call in calls]
    require(turn["state"] == "completed" and set(names) == CODING_TOOLS,
            "Real coding did not use glob, regex search, original reads, checked patch and build")
    require(names.index("local_file_glob") < names.index("local_file_search")
            < names.index("local_file_read") < names.index("local_file_patch") < names.index("local_shell_exec"),
            "Coding actions did not respect their actual dependencies")
    reference = _workspace_ref(workspace, runner.actor_ptid, device_id)
    original_hash = _sha256(INITIAL.encode())
    reads = [_output(call) for call in calls if call["toolName"] == "local_file_read"]
    for name, original in (("totals.py", INITIAL), ("test_totals.py", ORACLE)):
        require(any(
            read.get("path") == f"{reference}/coding/{name}"
            and read.get("sha256") == _sha256(original.encode())
            and read.get("content") == original and read.get("exists") is True
            and read.get("truncated") is False for read in reads
        ), "Coding did not inspect the exact original source and independent tests")
    patches = [call for call in calls if call["toolName"] == "local_file_patch"]
    require(all(len(_arguments(call)["files"]) == 1
                and _arguments(call)["files"][0]["before_sha256"] == original_hash
                and len(_output(call)["files"]) == 1
                and _output(call)["files"][0]["path"] == "coding/totals.py"
                and _output(call)["files"][0]["before_hash"] == original_hash
                and _output(call)["files"][0]["status"] == "applied" for call in patches),
            "Coding patch changed its original base, target or applied result")
    build, = [call for call in calls if call["toolName"] == "local_shell_exec"]
    actual_build = _output(build)
    require(_matches_shell_command(build, "make", ["--no-print-directory", "-f", "coding.mk", "build"])
            and actual_build["exit_code"] == 0 and not actual_build["timed_out"]
            and "Ran 3 tests" in actual_build["stderr"] and "OK" in actual_build["stderr"],
            "Independent actual build did not pass all three decimal tests")
    require(_native_file_bytes(runner, workspace / "coding/test_totals.py") == ORACLE.encode()
            and _native_file_bytes(runner, workspace / "coding.mk") == BUILD.encode(),
            "The independent oracle changed")
    actual = _native_file_bytes(runner, workspace / "coding/totals.py")
    require(actual != INITIAL.encode() and b"def total" in actual, "No real source correction was retained")
    attempts = turn["readback"]["diagnostics"]["replay"]["attempts"]
    require(attempts and all(
        attempt["runtimeSnapshot"]["providerId"] == runner.provider_id
        and attempt["runtimeSnapshot"]["modelId"] == runner.model_id for attempt in attempts
    ), "Coding did not retain the actual requested Ark Provider/model")
    runner.journey_evidence["realCoding"] = {
        "turnId": turn["turnId"], "sourceSha256": _sha256(actual),
        "oracleSha256": _sha256(ORACLE.encode()), "toolNames": names,
        "buildReceiptId": build["sideEffectReceiptId"], "testCount": 3,
    }
    runner.assertions.append({"id": "UT-real-coding-independent-oracle", "status": "pass"})


def _stop_process(runner, device_id, wait_until, require):
    script = "import time; print('process-ready', flush=True); time.sleep(120)"
    turn, call, started = _process_call(
        runner,
        "Use local_process_start exactly once with command python3, args "
        f"{json.dumps(['-u', '-c', script])} and timeout_ms 60000. "
        "Do not use other tools. Reply with the actual running session identity.",
        "process-start", device_id, wait_until, require,
    )
    identity = started["process_identity"]
    session = identity["session_id"]
    require(started["status"] == "running" and "exit_code" not in started,
            "Start fabricated a completed exit")
    _, read_call, read = _process_call(
        runner, f"Use local_process_read exactly once for session_id {session}. "
        "Do not call other tools. Report the actual status and output.",
        "process-read", device_id, wait_until, require,
    )
    require(read["process_identity"] == identity and read["status"] == "running"
            and read["exit_code"] is None and b"process-ready" in base64.b64decode(read["chunk_b64"]),
            "Read lost original process output or fabricated an exit")
    _, wait_call, waited = _process_call(
        runner, f"Use local_process_wait exactly once for session_id {session} with timeout_ms 50. "
        "Do not call other tools. Report actual status; waiting is not process completion.",
        "process-wait-timeout", device_id, wait_until, require,
    )
    require(waited["process_identity"] == identity and waited["status"] == "running"
            and waited["exit_code"] is None, "Wait timeout fabricated success")
    _, stop_call, stopped = _process_call(
        runner, f"Use local_process_stop exactly once for session_id {session}. "
        "Do not call other tools. Report the actual observed lifecycle.",
        "process-stop", device_id, wait_until, require,
    )
    require(stopped["process_identity"] == identity, "Stop replaced the original resource identity")
    runner.journey_evidence["processLifecycle"] = {
        "identity": identity, "originTurnId": turn["turnId"], "startReceiptId": call["sideEffectReceiptId"],
        "readReceiptId": read_call["sideEffectReceiptId"], "waitReceiptId": wait_call["sideEffectReceiptId"],
        "stopReceiptId": stop_call["sideEffectReceiptId"], "waitStatus": waited["status"],
    }
    runner.assertions.append({"id": "UT-native-process-start-read-wait-stop", "status": "pass"})


def _exit_notification(runner, device_id, wait_until, require):
    marker = "original-exit-" + runner.runtime_manifest["runId"]
    script = f"import time; time.sleep(8); print({marker!r}, flush=True)"
    origin, call, started = _process_call(
        runner,
        "Use local_process_start exactly once with command python3, args "
        f"{json.dumps(['-u', '-c', script])} and timeout_ms 60000. "
        "Reply 'Waiting for original process exit' now. Do not wait or read in this Turn. "
        "When its verified exit notification arrives, read its original output with local_process_read "
        "and report that output once. Do not start another process.",
        "process-notification-origin", device_id, wait_until, require,
    )
    identity = started["process_identity"]
    origin_id = origin["turnId"]
    previous_ids = {entry["turn"]["turn_id"] for entry in origin["readback"]["traces"]["entries"]}

    def notification():
        entries = _turn_evidence(runner, origin)["traces"]["entries"]
        added = [entry for entry in entries if entry["turn"]["turn_id"] not in previous_ids]
        require(len(added) <= 1, "One process exit admitted duplicate follow-up Turns")
        if not added or not added[0]["turn"].get("final_response"):
            return None
        return added[0]

    entry = wait_until(notification, "fresh original process notification Turn", timeout=90)
    turn_id = entry["turn"]["turn_id"]
    evidence = runner.harness("getFoundationTurnEvidence", {
        "conversationId": origin["conversationId"], "turnId": turn_id,
    })
    messages = evidence["messages"]["messages"]
    require(turn_id != origin_id and not entry["turn"].get("user_input")
            and not any(row.get("turnId") == turn_id and row.get("role") == "user" for row in messages),
            "Process notification forged a user message or reopened its producing Turn")
    calls = evidence["diagnostics"]["replay"]["toolCalls"]
    require(len(calls) == 1 and calls[0]["toolName"] == "local_process_read"
            and calls[0]["status"] == SUCCEEDED and calls[0]["sideEffectReceiptId"]
            and calls[0]["targetDeviceId"] == device_id,
            "Notification did not read the original resource through canonical dispatch")
    output = _output(calls[0])
    require(output["process_identity"] == identity and output["status"] == "exited"
            and output["exit_code"] == 0 and marker.encode() in base64.b64decode(output["chunk_b64"]),
            "Notification lost the original execution/exit/output")
    selector = (
        f'[data-pt-agent-message="assistant"][data-pt-agent-turn-id="{turn_id}"]'
        '[data-pt-turn-tail="true"] [data-pt-agent-ordered-reading-kind="text"]:last-child .selectable'
    )
    visible = wait_until(lambda: reveal_native_message(runner, selector),
                         "native fresh process follow-up answer", timeout=30)
    require(marker in visible["text"], "Native receiver did not show the original process output")
    original = _turn_evidence(runner, origin)["diagnostics"]["replay"]["toolCalls"]
    require(len(original) == 1 and original[0]["toolCallId"] == call["toolCallId"]
            and original[0]["result"] == call["result"]
            and original[0]["sideEffectReceiptId"] == call["sideEffectReceiptId"],
            "Exit notification changed the original start result or receipt")
    runner.station_readback["processNotification"] = evidence
    runner.dom_evidence["processNotification"] = visible
    runner.screenshots["process-notification-answer"] = runner.driver.get_screenshot_as_png()
    runner.journey_evidence["processNotification"] = {
        "identity": identity, "originTurnId": origin_id, "notificationTurnId": turn_id,
        "originReceiptId": call["sideEffectReceiptId"], "readReceiptId": calls[0]["sideEffectReceiptId"],
        "outputSha256": _sha256(base64.b64decode(output["chunk_b64"])), "noUserMessage": True,
    }
    runner.assertions.append({"id": "UT-native-fresh-exit-notification", "status": "pass"})


def run_workspace_coding(runner, workspace, device_id, wait_until, require):
    # Independent live-model scenarios share an endpoint quota. Leave its
    # minute window between scenarios, never inside the active process TTL.
    runner.step("endpoint_quota_window_before_coding", lambda: time.sleep(60))
    _coding(runner, workspace, device_id, wait_until, require)
    runner.step("endpoint_quota_window_before_process", lambda: time.sleep(60))
    _stop_process(runner, device_id, wait_until, require)
    runner.step("endpoint_quota_window_before_notification", lambda: time.sleep(60))
    _exit_notification(runner, device_id, wait_until, require)
