"""Synthetic unit tests for the generic material plan executor.

All tests use in-memory plans plus fake runner/readiness/clock callables.  No
Gate, build, host or network action is ever invoked.
"""

from __future__ import annotations

import contextlib
import importlib.util
import io
import json
import tempfile
import unittest
from pathlib import Path

from tooling.acceptance.core.material_executor import (
    CODE_RUNNER_NOT_CONFIGURED,
    MODE_DRY_RUN,
    MODE_EXECUTE,
    STAGE_BUILD_START,
    STAGE_CANDIDATE_RESOLVED,
    STAGE_FIRST_PRODUCT_ACTION,
    STAGE_FIRST_RECEIVER_ASSERTION,
    STAGE_GATE_FINISHED,
    STAGE_PREFLIGHT_READY,
    ExecutorRunnerNotConfigured,
    execute_plan,
    plan_digest,
    report_to_json,
)
from tooling.acceptance.core.technique_cards import CLASS_DESKTOP_MESSAGE_SEND, build_technique_card


class FakeClock:
    def __init__(self) -> None:
        self.calls = 0

    def __call__(self):
        self.calls += 1
        return f"2026-12-11T00:00:{self.calls:02d}.000000+00:00"


def ready_readiness(context):
    return {"ready": True, "blockers": [], "summary": "readiness ready"}


def blocked_readiness(context):
    return {
        "ready": False,
        "blockers": [
            {"code": "WORKSPACE_CAPABILITY_MISSING", "message": "binding lacks station.reset"}
        ],
        "summary": "readiness not ready",
    }


def make_item(
    requirement_id: str,
    gate_ids: list[str],
    *,
    planned: bool = True,
    card: dict | None = None,
    capabilities: list[str] | None = None,
) -> dict:
    return {
        "requirementId": requirement_id,
        "domain": "chat",
        "priority": "P1",
        "platforms": ["desktop"],
        "status": "mapped",
        "featureIds": ["f1"],
        "gateIds": gate_ids,
        "techniqueClass": CLASS_DESKTOP_MESSAGE_SEND,
        "techniqueCard": card if card is not None else build_technique_card(CLASS_DESKTOP_MESSAGE_SEND),
        "readiness": {"requestedCapabilities": capabilities or ["station.connect", "station.reset"]},
        "gaps": [],
        "plannedExecution": planned,
    }


def make_plan(items: list[dict]) -> dict:
    return {"schemaVersion": "material-plan/1", "totals": {"planned": len(items)}, "items": items, "gapBacklog": []}


class RecordingRunner:
    def __init__(self, outcome=None, outcomes=None) -> None:
        self.calls: list[tuple[str, dict]] = []
        self.outcome = outcome or {}
        self.outcomes = outcomes or {}

    def __call__(self, gate_id: str, context: dict):
        self.calls.append((gate_id, context))
        if gate_id in self.outcomes:
            return self.outcomes[gate_id]
        return self.outcome


def passed_outcome(*, actual=None, timings=None, refs=None, status="passed") -> dict:
    outcome = {
        "status": status,
        "actualTechnique": actual if actual is not None else {
            "driver": "tauri-webdriver",
            "method": "real-input",
        },
    }
    if timings is not None:
        outcome["timings"] = timings
    if refs is not None:
        outcome["evidenceRefs"] = refs
    return outcome


class MaterialExecutorTests(unittest.TestCase):
    def test_readiness_block_prevents_runner(self) -> None:
        plan = make_plan([make_item("req.a", ["g1"])])
        runner = RecordingRunner()
        report = execute_plan(
            plan,
            execute=True,
            runner=runner,
            readiness_runner=blocked_readiness,
            clock=FakeClock(),
        )
        self.assertEqual(runner.calls, [])
        self.assertEqual(report["mode"], MODE_EXECUTE)
        row = report["results"][0]
        self.assertEqual(row["status"], "skipped")
        self.assertEqual(row["skipCode"], "readiness-blocked")
        self.assertFalse(row["readiness"]["ready"])
        self.assertIn("WORKSPACE_CAPABILITY_MISSING", row["readiness"]["blockerCodes"])
        self.assertEqual(report["totals"]["readinessBlocked"], 1)
        self.assertEqual(report["totals"]["executed"], 0)
        self.assertEqual(report["totals"]["skipped"], 1)
        self.assertTrue(any(f["code"] == "READINESS_BLOCKED" for f in report["findings"]))

    def test_happy_path_records_timings_and_technique_match(self) -> None:
        plan = make_plan([make_item("req.a", ["g1"])])
        clock = FakeClock()
        runner = RecordingRunner(
            passed_outcome(
                timings={
                    STAGE_BUILD_START: "build-start-ts",
                    "deploy-start": "deploy-start-ts",
                    STAGE_FIRST_PRODUCT_ACTION: "action-ts",
                    STAGE_FIRST_RECEIVER_ASSERTION: "assert-ts",
                },
                refs=["artifact://g1/result.json"],
            )
        )
        report = execute_plan(
            plan, execute=True, runner=runner, readiness_runner=ready_readiness, clock=clock
        )
        row = report["results"][0]
        self.assertEqual(row["status"], "passed")
        self.assertTrue(row["technique"]["match"])
        self.assertEqual(row["technique"]["declared"]["driver"], "tauri-webdriver")
        self.assertEqual(row["technique"]["actual"]["method"], "real-input")
        timings = row["timings"]
        self.assertIn(STAGE_CANDIDATE_RESOLVED, timings)
        self.assertIn(STAGE_PREFLIGHT_READY, timings)
        self.assertEqual(timings[STAGE_BUILD_START], "build-start-ts")
        self.assertEqual(timings[STAGE_FIRST_PRODUCT_ACTION], "action-ts")
        self.assertEqual(timings[STAGE_FIRST_RECEIVER_ASSERTION], "assert-ts")
        self.assertIn(STAGE_GATE_FINISHED, timings)
        self.assertEqual(row["evidenceRefs"], ["artifact://g1/result.json"])
        self.assertEqual(report["totals"]["passed"], 1)
        self.assertEqual(report["totals"]["executed"], 1)
        self.assertEqual(report["totals"]["planned"], 1)
        self.assertEqual(report["totals"]["failed"], 0)

    def test_technique_mismatch_finding_and_downgrade(self) -> None:
        plan = make_plan([make_item("req.a", ["g1"])])
        runner = RecordingRunner(
            passed_outcome(actual={"driver": "cdp-webdriver", "method": "real-click"})
        )
        report = execute_plan(
            plan, execute=True, runner=runner, readiness_runner=ready_readiness, clock=FakeClock()
        )
        row = report["results"][0]
        self.assertEqual(row["status"], "failed")
        self.assertEqual(row["errorCode"], "TECHNIQUE_MISMATCH")
        self.assertFalse(row["technique"]["match"])
        mismatch = [f for f in report["findings"] if f["code"] == "TECHNIQUE_MISMATCH"]
        self.assertEqual(len(mismatch), 1)
        self.assertEqual(mismatch[0]["severity"], "hard")
        self.assertEqual(report["totals"]["failed"], 1)
        self.assertEqual(report["totals"]["passed"], 0)

    def test_dedupe_gates_across_requirements_keeps_coverage(self) -> None:
        plan = make_plan(
            [
                make_item("req.a", ["g1"]),
                make_item("req.b", ["g1"]),
                make_item("req.c", ["g1", "g2"]),
            ]
        )
        runner = RecordingRunner(
            outcomes={
                "g1": passed_outcome(),
                "g2": passed_outcome(actual={"driver": "tauri-webdriver", "method": "real-input"}),
            }
        )
        report = execute_plan(
            plan, execute=True, runner=runner, readiness_runner=ready_readiness, clock=FakeClock()
        )
        self.assertEqual([gate_id for gate_id, _ in runner.calls], ["g1", "g2"])
        self.assertEqual(len(report["results"]), 4)
        coverage = [(row["requirementId"], row["gateId"]) for row in report["results"]]
        self.assertEqual(
            coverage,
            [("req.a", "g1"), ("req.b", "g1"), ("req.c", "g1"), ("req.c", "g2")],
        )
        self.assertEqual(report["totals"]["executed"], 2)
        self.assertEqual(report["totals"]["passed"], 4)

    def test_dry_run_does_not_call_runner(self) -> None:
        plan = make_plan([make_item("req.a", ["g1"])])
        runner = RecordingRunner()
        report = execute_plan(plan, runner=runner, readiness_runner=ready_readiness, clock=FakeClock())
        self.assertEqual(report["mode"], MODE_DRY_RUN)
        self.assertEqual(runner.calls, [])
        row = report["results"][0]
        self.assertEqual(row["status"], "skipped")
        self.assertEqual(row["skipCode"], "dry-run")
        self.assertIsNone(row["technique"]["match"])
        self.assertNotIn(STAGE_GATE_FINISHED, row["timings"])
        self.assertIn(STAGE_CANDIDATE_RESOLVED, row["timings"])
        self.assertEqual(report["totals"]["executed"], 0)
        self.assertEqual(report["totals"]["skipped"], 1)

    def test_deterministic_report_with_injected_clock_and_runner(self) -> None:
        plan = make_plan([make_item("req.a", ["g1"]), make_item("req.b", ["g1", "g2"])])

        def run_once():
            clock = FakeClock()
            runner = RecordingRunner(passed_outcome(timings={"build-start": "b"}))
            return execute_plan(
                plan, execute=True, runner=runner, readiness_runner=ready_readiness, clock=clock
            )

        first = run_once()
        second = run_once()
        self.assertEqual(json.dumps(first, sort_keys=True), json.dumps(second, sort_keys=True))
        self.assertEqual(plan_digest(plan), plan_digest(dict(plan)))

    def test_default_runner_reports_not_configured(self) -> None:
        plan = make_plan([make_item("req.a", ["g1"])])
        with self.assertRaises(ExecutorRunnerNotConfigured) as ctx:
            from tooling.acceptance.core.material_executor import default_runner

            default_runner("g1", {})
        self.assertEqual(ctx.exception.code, CODE_RUNNER_NOT_CONFIGURED)

        report = execute_plan(plan, execute=True, readiness_runner=ready_readiness, clock=FakeClock())
        row = report["results"][0]
        self.assertEqual(row["status"], "failed")
        self.assertEqual(row["errorCode"], CODE_RUNNER_NOT_CONFIGURED)
        self.assertTrue(any(f["code"] == CODE_RUNNER_NOT_CONFIGURED for f in report["findings"]))

    def test_runner_exception_is_recorded_per_gate(self) -> None:
        plan = make_plan([make_item("req.a", ["g1"])])

        def boom(gate_id, context):
            raise RuntimeError("gate exploded")

        report = execute_plan(
            plan, execute=True, runner=boom, readiness_runner=ready_readiness, clock=FakeClock()
        )
        row = report["results"][0]
        self.assertEqual(row["status"], "failed")
        self.assertEqual(row["errorCode"], "GATE_RUNNER_ERROR")
        self.assertIn("gate exploded", row["gaps"][0]["message"])

    def test_unknown_timestamps_are_omitted(self) -> None:
        plan = make_plan([make_item("req.a", ["g1"])])
        runner = RecordingRunner(
            passed_outcome(
                timings={
                    "build-start": "b",
                    "install-start": "i",
                    "teleport-stage": "x",
                    "login-end": "l",
                }
            )
        )
        report = execute_plan(
            plan, execute=True, runner=runner, readiness_runner=ready_readiness, clock=FakeClock()
        )
        timings = report["results"][0]["timings"]
        self.assertEqual(timings["build-start"], "b")
        self.assertEqual(timings["login-end"], "l")
        self.assertNotIn("install-start", timings)
        self.assertNotIn("teleport-stage", timings)

    def test_artifact_sink_feeds_evidence_refs(self) -> None:
        plan = make_plan([make_item("req.a", ["g1"])])
        sink_calls = []

        def sink(gate_id, context, outcome):
            sink_calls.append((gate_id, context["requirementId"]))
            return ["sink-ref"]

        report = execute_plan(
            plan,
            execute=True,
            runner=RecordingRunner(passed_outcome(refs=["out-ref"])),
            readiness_runner=ready_readiness,
            clock=FakeClock(),
            artifact_sink=sink,
        )
        self.assertEqual(sink_calls, [("g1", "req.a")])
        self.assertEqual(report["results"][0]["evidenceRefs"], ["out-ref", "sink-ref"])

    def test_gate_catalog_filters_dangling_gates(self) -> None:
        plan = make_plan([make_item("req.a", ["g1", "ghost-gate"])])
        runner = RecordingRunner(passed_outcome())
        report = execute_plan(
            plan,
            execute=True,
            runner=runner,
            readiness_runner=ready_readiness,
            clock=FakeClock(),
            gate_catalog={"g1": {"environment": "local"}},
        )
        self.assertEqual([g for g, _ in runner.calls], ["g1"])
        statuses = {row["gateId"]: row["status"] for row in report["results"]}
        self.assertEqual(statuses, {"g1": "passed", "ghost-gate": "skipped"})
        ghost = next(row for row in report["results"] if row["gateId"] == "ghost-gate")
        self.assertEqual(ghost["skipCode"], "gate-unresolved")

    def test_default_readiness_runs_synthetic_without_host(self) -> None:
        plan = make_plan([make_item("req.a", ["g1"])])
        # No readiness_runner injected: default evaluate_readiness must not
        # raise or spawn the machine-dev CLI in this environment.
        report = execute_plan(plan, clock=FakeClock())
        row = report["results"][0]
        self.assertEqual(row["status"], "skipped")
        self.assertEqual(row["skipCode"], "dry-run")
        self.assertTrue(row["readiness"]["ready"])

    def test_non_planned_items_are_not_executed(self) -> None:
        plan = make_plan(
            [
                make_item("req.planned", ["g1"]),
                make_item("req.backlog", ["g2"], planned=False),
            ]
        )
        runner = RecordingRunner()
        report = execute_plan(
            plan, execute=True, runner=runner, readiness_runner=ready_readiness, clock=FakeClock()
        )
        self.assertEqual([g for g, _ in runner.calls], ["g1"])
        self.assertEqual([row["requirementId"] for row in report["results"]], ["req.planned"])

    def test_report_json_is_valid(self) -> None:
        plan = make_plan([make_item("req.a", ["g1"])])
        report = execute_plan(plan, readiness_runner=ready_readiness, clock=FakeClock())
        decoded = json.loads(report_to_json(report))
        self.assertEqual(decoded["mode"], MODE_DRY_RUN)
        self.assertEqual(decoded["planDigest"], plan_digest(plan))


class CliTests(unittest.TestCase):
    REPO_ROOT = Path(__file__).resolve().parents[3]

    def _load_cli(self):
        script = self.REPO_ROOT / "tooling/scripts/acceptance-material-execute.py"
        spec = importlib.util.spec_from_file_location("acceptance_material_execute_cli_test", script)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module

    @staticmethod
    def _write_minimal_ledger(root: Path) -> None:
        req_dir = root / "tooling/acceptance/requirements"
        req_dir.mkdir(parents=True, exist_ok=True)
        requirement = {
            "id": "requirement.chat.synthetic-one",
            "domain": "chat",
            "title": "Synthetic chat send",
            "type": "functional",
            "priority": "P0",
            "mappingStatus": "mapped",
            "platforms": ["desktop"],
            "assertions": [],
            "links": {"gateIds": ["synthetic-gate"]},
        }
        (req_dir / "chat.json").write_text(
            json.dumps({"schemaVersion": 1, "domain": "chat", "requirements": [requirement]}),
            encoding="utf-8",
        )
        for domain in ("agent", "mobile", "channel"):
            (req_dir / f"{domain}.json").write_text(
                json.dumps({"schemaVersion": 1, "domain": domain, "requirements": []}),
                encoding="utf-8",
            )
        gates_path = root / "tooling/acceptance/gates.yaml"
        gates_path.parent.mkdir(parents=True, exist_ok=True)
        gates_path.write_text(
            "version: 1\ngates:\n  synthetic-gate:\n    environment: local\n    tier: ci-cheap\n",
            encoding="utf-8",
        )

    @unittest.skipUnless(
        importlib.util.find_spec("yaml"), "PyYAML is required to load the synthetic gates catalog"
    )
    def test_cli_dry_run_summary_exit_zero_on_tmp_workspace(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            self._write_minimal_ledger(root)
            cli = self._load_cli()
            stdout = io.StringIO()
            with contextlib.redirect_stdout(stdout):
                code = cli.main(["--root", str(root), "--summary"])
            self.assertEqual(code, 0)
            output = stdout.getvalue()
            self.assertIn("Material Execution Report", output)
            self.assertIn("mode: DRY_RUN", output)
            self.assertIn("planned=1", output)

    def test_cli_review_evidence_mode_reports_findings_and_exits_zero(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            evidence = root / "result.json"
            evidence.write_text(
                json.dumps({"evidence": [{"kind": "window-screenshot", "path": "shot.png"}]}),
                encoding="utf-8",
            )
            cli = self._load_cli()
            stdout = io.StringIO()
            with contextlib.redirect_stdout(stdout):
                code = cli.main(
                    [
                        "--review-evidence", str(evidence),
                        "--technique-class", CLASS_DESKTOP_MESSAGE_SEND,
                    ]
                )
            self.assertEqual(code, 0)
            report = json.loads(stdout.getvalue())
            self.assertEqual(report["mode"], "EVIDENCE_REVIEW")
            self.assertIn("SCREENSHOT_ONLY_PROOF", report["summary"]["byCode"])

    def test_cli_missing_evidence_exits_two(self) -> None:
        cli = self._load_cli()
        stderr = io.StringIO()
        with contextlib.redirect_stderr(stderr):
            code = cli.main(["--review-evidence", "/nonexistent/evidence-bundle"])
        self.assertEqual(code, 2)


if __name__ == "__main__":
    unittest.main()
