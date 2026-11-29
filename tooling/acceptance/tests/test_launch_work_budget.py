from __future__ import annotations

import ast
import importlib.util
import json
import threading
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import tooling.acceptance.core.launch_context as launch_context_module
from tooling.acceptance.core import (
    EphemeralGateLaunchContext,
    EphemeralLaunchContextInvalid,
    EphemeralLaunchTimeout,
)
from tooling.acceptance.core.execution_budget import (
    GateExecution,
    GateTimeLimits,
    execute_stage,
)
from tooling.acceptance.tests.test_launch_context import (
    BlockingHandler,
    DeadlineRecordingHandler,
    IDENTITY,
    close_context,
    connect_client,
)


REPO_ROOT = Path(__file__).resolve().parents[3]


def context_for(handler, *, work_end=None, request_limit=30):
    context = EphemeralGateLaunchContext(
        required_capabilities=("synthetic.echo",),
        request_timeout_seconds=request_limit,
        quiesce_timeout_seconds=1,
    )
    context.register_capability("synthetic.echo", handler)
    if work_end is not None:
        context.bind_work_deadline(work_end)
    context.seal(**IDENTITY)
    return context


def dispatch(context, *, request_id="synthetic", timeout=1000, deadline=2000):
    request = {
        "requestId": request_id,
        **context._identity,
        "capability": "synthetic.echo",
        "operation": "echo",
        "payload": {},
        "timeoutSeconds": timeout,
        "deadlineMonotonic": deadline,
    }
    request["requestDigest"] = launch_context_module._digest(request)
    return json.loads(context._dispatch_request(request))


class LaunchWorkDeadlineTests(unittest.TestCase):
    def test_binding_rejects_invalid_deadlines(self):
        context = EphemeralGateLaunchContext(required_capabilities=("synthetic.echo",))
        for invalid in (None, True, "100", 0, -1, float("nan"), float("inf")):
            with self.subTest(deadline=invalid), self.assertRaises(
                EphemeralLaunchContextInvalid
            ):
                context.bind_work_deadline(invalid)
        context.bind_work_deadline(100)
        self.assertTrue(close_context(context).succeeded)

    def test_binding_cannot_be_replaced_or_applied_after_seal(self):
        handler = DeadlineRecordingHandler()
        context = context_for(handler, work_end=200)
        with self.assertRaises(EphemeralLaunchContextInvalid):
            context.bind_work_deadline(300)
        self.assertTrue(close_context(context).succeeded)

        context = EphemeralGateLaunchContext(required_capabilities=("synthetic.echo",))
        context.bind_work_deadline(200)
        for replacement in (200, 100, 300):
            with self.subTest(replacement=replacement), self.assertRaises(
                EphemeralLaunchContextInvalid
            ):
                context.bind_work_deadline(replacement)
        self.assertTrue(close_context(context).succeeded)

    def test_expired_binding_never_invokes_handler(self):
        handler = DeadlineRecordingHandler()
        with patch.object(launch_context_module.time, "monotonic", return_value=100):
            context = context_for(handler, work_end=99)
            response = dispatch(context)
        self.assertEqual(response["error"]["code"], EphemeralLaunchTimeout.code)
        self.assertEqual(handler.calls, [])
        self.assertTrue(close_context(context).succeeded)

    def test_original_end_replaces_context_cap_without_renewal(self):
        handler = DeadlineRecordingHandler()
        with patch.object(launch_context_module.time, "monotonic", return_value=100):
            context = context_for(handler, work_end=200, request_limit=1)
            self.assertEqual(dispatch(context)["status"], "OK")
        with patch.object(launch_context_module.time, "monotonic", return_value=150):
            self.assertEqual(dispatch(context, request_id="later")["status"], "OK")
        with patch.object(launch_context_module.time, "monotonic", return_value=201):
            response = dispatch(context, request_id="expired")
        self.assertEqual(handler.deadlines, [200, 200])
        self.assertEqual(response["error"]["code"], EphemeralLaunchTimeout.code)
        self.assertTrue(close_context(context).succeeded)

    def test_child_and_operation_limits_can_only_shorten_original_end(self):
        handler = DeadlineRecordingHandler()
        with patch.object(launch_context_module.time, "monotonic", return_value=100):
            context = context_for(handler, work_end=200, request_limit=1)
            dispatch(context, request_id="operation", timeout=10)
            context._child_monotonic_offset = 50
            dispatch(context, request_id="child-clock", deadline=55)
        self.assertEqual(handler.deadlines, [110, 105])
        self.assertTrue(close_context(context).succeeded)

    def test_unbound_context_retains_request_limit(self):
        handler = DeadlineRecordingHandler()
        with patch.object(launch_context_module.time, "monotonic", return_value=100):
            context = context_for(handler, request_limit=30)
            self.assertEqual(dispatch(context)["status"], "OK")
        self.assertEqual(handler.deadlines, [130])
        self.assertTrue(close_context(context).succeeded)

    def test_original_work_expiry_cancels_worker_and_preserves_cleanup(self):
        handler = BlockingHandler()
        context = context_for(handler, work_end=time.monotonic() + 0.3)
        client, _binding = connect_client(context)
        try:
            with self.assertRaises(EphemeralLaunchTimeout):
                client.invoke("synthetic.echo", "block", {}, timeout_seconds=10)
            self.assertTrue(handler.started.is_set())
            self.assertTrue(handler.cancelled.wait(1))
        finally:
            self.assertTrue(close_context(context, client).succeeded)
        self.assertTrue(handler.closed)

    def test_quiesce_cancels_bound_request_before_work_end(self):
        handler = BlockingHandler()
        context = context_for(handler, work_end=time.monotonic() + 10)
        client, _binding = connect_client(context)
        errors = []

        def invoke():
            try:
                client.invoke("synthetic.echo", "block", {}, timeout_seconds=2)
            except Exception as error:
                errors.append(error)

        caller = threading.Thread(target=invoke)
        caller.start()
        try:
            self.assertTrue(handler.started.wait(1))
            context.quiesce()
            self.assertTrue(handler.cancelled.wait(1))
            caller.join(1)
            self.assertFalse(caller.is_alive())
            self.assertEqual(len(errors), 1)
        finally:
            handler.release.set()
            caller.join(3)
            self.assertTrue(close_context(context, client).succeeded)


class RunnerLaunchWorkDeadlineTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        spec = importlib.util.spec_from_file_location(
            "launch_budget_runner", REPO_ROOT / "tooling/scripts/acceptance-run.py"
        )
        cls.runner = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.runner)

    def prepare(self, execution):
        context = EphemeralGateLaunchContext(required_capabilities=("synthetic.echo",))
        context.register_capability("synthetic.echo", DeadlineRecordingHandler())
        calls = []

        def create_context(**kwargs):
            calls.append(kwargs)
            return context

        prepared, run_id = execute_stage(
            execution,
            "launch-context",
            self.runner.prepare_gate_launch_context,
            gate={"id": "synthetic-gate", "ephemeralCapabilities": ["synthetic.echo"]},
            gate_run=SimpleNamespace(run_id="evidence-run-a"),
            provisioner=SimpleNamespace(create_gate_launch_context=create_context),
            manifest={"runId": "provisioning-run-b"},
            gate_execution=execution,
        )
        self.assertIs(prepared, context)
        self.assertEqual(run_id, "provisioning-run-b")
        self.assertEqual(calls, [{
            "gate_id": "synthetic-gate",
            "evidence_run_id": "evidence-run-a",
            "provisioning_run_id": "provisioning-run-b",
            "required_capabilities": ("synthetic.echo",),
        }])
        if execution is not None:
            execute_stage(
                execution, "launch-work-bind", prepared.bind_work_deadline,
                execution.ends["work"],
            )
        context.seal(**IDENTITY)
        return context

    def test_preparation_uses_original_end_and_does_not_consume_tails(self):
        for work_seconds in (20, 40):
            with self.subTest(work_seconds=work_seconds):
                request_end = time.monotonic() + 30
                execution = GateExecution(
                    "synthetic-gate",
                    GateTimeLimits(
                        work_seconds=work_seconds, cleanup_seconds=5, publish_seconds=7
                    ),
                    request_end,
                )
                original_ends = dict(execution.ends)
                context = self.prepare(execution)
                try:
                    self.assertEqual(execution.ends, original_ends)
                    response = dispatch(context, deadline=time.monotonic() + 100)
                    self.assertEqual(response["status"], "OK")
                    handler = context._handlers["synthetic.echo"]
                    self.assertEqual(handler.deadlines, [original_ends["work"]])
                    self.assertEqual(
                        original_ends["work"],
                        min(execution.started + work_seconds, request_end),
                    )
                    self.assertEqual(original_ends["cleanup"], original_ends["work"] + 5)
                    self.assertEqual(original_ends["publish"], original_ends["work"] + 12)
                finally:
                    self.assertTrue(close_context(context).succeeded)

    def test_preparation_without_execution_retains_existing_limit(self):
        context = self.prepare(None)
        try:
            with patch.object(launch_context_module.time, "monotonic", return_value=100):
                self.assertEqual(dispatch(context)["status"], "OK")
            self.assertEqual(context._handlers["synthetic.echo"].deadlines, [130])
        finally:
            self.assertTrue(close_context(context).succeeded)

    def test_foreign_gate_budget_is_rejected_before_context_creation(self):
        create_context = unittest.mock.Mock()
        with self.assertRaises(EphemeralLaunchContextInvalid):
            self.runner.prepare_gate_launch_context(
                gate={"id": "synthetic-gate", "ephemeralCapabilities": ["synthetic.echo"]},
                gate_run=SimpleNamespace(run_id="evidence-run-a"),
                provisioner=SimpleNamespace(create_gate_launch_context=create_context),
                manifest={"runId": "provisioning-run-b"},
                gate_execution=GateExecution(
                    "other-gate", GateTimeLimits(cleanup_seconds=5, publish_seconds=7),
                    time.monotonic() + 30,
                ),
            )
        create_context.assert_not_called()

    def test_original_runner_entry_passes_existing_execution(self):
        tree = ast.parse((REPO_ROOT / "tooling/scripts/acceptance-run.py").read_text())
        calls = [
            node for node in ast.walk(tree)
            if isinstance(node, ast.Call)
            and isinstance(node.func, ast.Name) and node.func.id == "execute_stage"
            and len(node.args) >= 3
            and isinstance(node.args[2], ast.Name)
            and node.args[2].id == "prepare_gate_launch_context"
        ]
        self.assertEqual(len(calls), 1)
        self.assertEqual(
            ast.dump(calls[0].args[0]),
            ast.dump(ast.Name(id="execution", ctx=ast.Load())),
        )
        keywords = {keyword.arg: keyword.value for keyword in calls[0].keywords}
        self.assertIn("gate_execution", keywords)
        self.assertEqual(ast.dump(keywords["gate_execution"]), ast.dump(calls[0].args[0]))

    def test_rejected_binding_preserves_runner_context_cleanup_ownership(self):
        context = EphemeralGateLaunchContext(required_capabilities=("synthetic.echo",))
        handler = DeadlineRecordingHandler()
        context.register_capability("synthetic.echo", handler)
        context.bind_work_deadline(time.monotonic() + 20)
        prepared = None
        execution = GateExecution(
            "synthetic-gate", GateTimeLimits(cleanup_seconds=5, publish_seconds=7),
            time.monotonic() + 10,
        )
        try:
            prepared, _ = execute_stage(
                execution, "launch-context", self.runner.prepare_gate_launch_context,
                gate={"id": "synthetic-gate", "ephemeralCapabilities": ["synthetic.echo"]},
                gate_run=SimpleNamespace(run_id="evidence-run-a"),
                provisioner=SimpleNamespace(create_gate_launch_context=lambda **_: context),
                manifest={"runId": "provisioning-run-b"},
                gate_execution=execution,
            )
            with self.assertRaises(EphemeralLaunchContextInvalid):
                execute_stage(
                    execution, "launch-work-bind", prepared.bind_work_deadline,
                    execution.ends["work"],
                )
        finally:
            self.assertIs(prepared, context)
            self.assertTrue(close_context(prepared).succeeded)
        self.assertIsNotNone(context.cleanup_result)

    def test_work_alarm_during_binding_preserves_runner_context_cleanup_ownership(self):
        from tooling.acceptance.core.execution_budget import ExecutionDeadline
        context = EphemeralGateLaunchContext(required_capabilities=("synthetic.echo",))
        context.register_capability("synthetic.echo", DeadlineRecordingHandler())
        locked, release = threading.Event(), threading.Event()
        def hold_lock():
            with context._lock:
                locked.set()
                release.wait(2)
        holder = threading.Thread(target=hold_lock)
        holder.start()
        self.assertTrue(locked.wait(1))
        prepared = None
        execution = GateExecution(
            "synthetic-gate",
            GateTimeLimits(work_seconds=0.15, cleanup_seconds=1, publish_seconds=1),
            time.monotonic() + 3,
        )
        try:
            prepared, _ = execute_stage(
                execution, "launch-context", self.runner.prepare_gate_launch_context,
                gate={"id": "synthetic-gate", "ephemeralCapabilities": ["synthetic.echo"]},
                gate_run=SimpleNamespace(run_id="evidence-run-a"),
                provisioner=SimpleNamespace(create_gate_launch_context=lambda **_: context),
                manifest={"runId": "provisioning-run-b"},
                gate_execution=execution,
            )
            with self.assertRaises(ExecutionDeadline) as failure:
                execute_stage(
                    execution, "launch-work-bind", prepared.bind_work_deadline,
                    execution.ends["work"],
                )
            self.assertEqual(failure.exception.stage, "launch-work-bind")
        finally:
            release.set()
            holder.join(2)
            self.assertIs(prepared, context)
            self.assertTrue(close_context(prepared).succeeded)

    def test_original_runner_binds_after_ownership_assignment_before_seal(self):
        tree = ast.parse((REPO_ROOT / "tooling/scripts/acceptance-run.py").read_text())
        stages = {}
        for node in ast.walk(tree):
            if (
                isinstance(node, ast.Call) and isinstance(node.func, ast.Name)
                and node.func.id == "execute_stage" and len(node.args) > 2
                and isinstance(node.args[1], ast.Constant)
                and node.args[1].value in {"launch-context", "launch-work-bind", "launch-seal"}
            ):
                stages[node.args[1].value] = node
        self.assertLess(stages["launch-context"].lineno, stages["launch-work-bind"].lineno)
        self.assertLess(stages["launch-work-bind"].lineno, stages["launch-seal"].lineno)
        self.assertEqual(
            ast.unparse(stages["launch-work-bind"].args[2]),
            "launch_context.bind_work_deadline",
        )
        self.assertEqual(
            ast.unparse(stages["launch-work-bind"].args[3]), "execution.ends['work']",
        )


if __name__ == "__main__":
    unittest.main()
