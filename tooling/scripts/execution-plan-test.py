#!/usr/bin/env python3

from __future__ import annotations

import importlib.util
import io
import json
import sys
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch


SCRIPT = Path(__file__).with_name("execution-plan.py")
SPEC = importlib.util.spec_from_file_location("execution_plan_cli", SCRIPT)
if SPEC is None or SPEC.loader is None:
    raise RuntimeError(f"failed to load {SCRIPT}")
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


def tracked_plan(status: str) -> SimpleNamespace:
    return SimpleNamespace(
        path=MODULE.REPO_ROOT / "plans/fixture/plan.md",
        plan_id="FIXTURE-PLAN",
        plan_format="stable",
        branch="fixture-branch",
        workspace_id="0000000000000000",
        current_task_id=None,
        current_task_path=None,
        current_closure=None,
        closure_statuses={"fixture-closure": status},
    )


class ExecutionPlanCliTests(unittest.TestCase):
    def run_cli(
        self,
        arguments: list[str],
        *,
        plan: SimpleNamespace | None = None,
        error: Exception | None = None,
    ) -> tuple[int, str, str]:
        stdout = io.StringIO()
        stderr = io.StringIO()
        if error is not None:
            resolver = patch.object(
                MODULE,
                "load_formal_plan" if "--plan" in arguments else "discover_active_plan",
                side_effect=error,
            )
        else:
            resolver = patch.object(
                MODULE,
                "load_formal_plan" if "--plan" in arguments else "discover_active_plan",
                return_value=plan,
            )
        with (
            resolver,
            patch.object(sys, "argv", [str(SCRIPT), *arguments]),
            redirect_stdout(stdout),
            redirect_stderr(stderr),
        ):
            result = MODULE.main()
        return result, stdout.getvalue(), stderr.getvalue()

    def test_allows_standalone_inspection_without_a_plan(self) -> None:
        result, stdout, stderr = self.run_cli(
            ["--allow-untracked"],
            error=MODULE.ExecutionPlanError(
                MODULE.PLAN_INPUT_REQUIRED,
                "select a Plan explicitly",
            ),
        )

        self.assertEqual(result, 0, stderr)
        self.assertEqual(
            json.loads(stdout),
            {
                "ok": True,
                "plan": None,
                "tracked": False,
            },
        )

    def test_absent_plan_fails_without_explicit_opt_in(self) -> None:
        result, _stdout, stderr = self.run_cli(
            [],
            error=MODULE.ExecutionPlanError(
                MODULE.PLAN_INPUT_REQUIRED,
                "select a Plan explicitly",
            ),
        )

        self.assertEqual(result, 2)
        self.assertEqual(
            json.loads(stderr)["error"]["code"],
            MODULE.PLAN_INPUT_REQUIRED,
        )

    def test_ci_cannot_use_standalone_mode_without_explicit_plan(self) -> None:
        result, _stdout, stderr = self.run_cli(
            ["--ci", "--allow-untracked"],
        )

        self.assertEqual(result, 2)
        self.assertEqual(
            json.loads(stderr)["error"]["code"],
            MODULE.PLAN_INPUT_REQUIRED,
        )

    def test_invalid_explicit_plan_cannot_select_standalone_mode(self) -> None:
        result, _stdout, stderr = self.run_cli(
            ["--plan", "plans/fixture/plan.md", "--allow-untracked"],
            error=MODULE.ExecutionPlanError(
                MODULE.PLAN_INVALID,
                "explicit Plan is invalid",
            ),
        )

        self.assertEqual(result, 2)
        self.assertEqual(
            json.loads(stderr)["error"]["code"],
            MODULE.PLAN_INVALID,
        )

    def test_inspection_does_not_infer_completion_from_progress(self) -> None:
        result, stdout, stderr = self.run_cli(
            ["--plan", "plans/fixture/plan.md"],
            plan=tracked_plan("in_progress"),
        )

        self.assertEqual(result, 0, stderr)
        self.assertIs(json.loads(stdout)["tracked"], True)

    def test_reports_explicit_plan_inspection(self) -> None:
        result, stdout, stderr = self.run_cli(
            ["--plan", "plans/fixture/plan.md"],
            plan=tracked_plan("done"),
        )

        self.assertEqual(result, 0, stderr)
        self.assertIs(json.loads(stdout)["tracked"], True)


if __name__ == "__main__":
    unittest.main()
