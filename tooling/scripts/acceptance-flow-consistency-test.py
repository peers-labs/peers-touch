#!/usr/bin/env python3
"""Exercise Acceptance entry contracts through real CLIs in isolated Git repos."""

from __future__ import annotations

import importlib.util
import json
import re
import shutil
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location(
    "acceptance_entry_fixture", ROOT / "tooling/scripts/acceptance-run-test.py",
)
FIXTURE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(FIXTURE)


class AcceptanceFlowConsistencyTests(unittest.TestCase):
    def setUp(self) -> None:
        self.fixture = FIXTURE.IncrementalEntryTests()
        self.fixture.setUp()
        self.addCleanup(self.fixture.doCleanups)
        self.root = self.fixture.root
        self.env = self.fixture.env
        self.env.pop("PT_EXECUTION_PLAN", None)
        for name in ("acceptance-gap-detect.py", "execution-plan.py"):
            shutil.copy2(ROOT / "tooling/scripts" / name, self.root / "tooling/scripts" / name)
        (self.root / ".gitignore").write_text("*.executed\n.local/\n**/node_modules\n")
        self.commit("entry fixture")
        self.baseline = self.fixture.git("rev-parse", "HEAD")
        self.output = Path(self.fixture.temporary.name) / "projection.json"

    def commit(self, message: str) -> None:
        self.fixture.git("add", ".")
        self.fixture.git(
            "-c", "core.hooksPath=/dev/null", "-c", "user.name=Synthetic",
            "-c", "user.email=synthetic@example.invalid", "-c", "commit.gpgsign=false",
            "commit", "-m", message,
        )

    def call(self, *args: str) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            list(args), cwd=self.root, env=self.env,
            capture_output=True, text=True, timeout=40,
        )

    def planner(self, *args: str) -> subprocess.CompletedProcess[str]:
        return self.call(
            sys.executable, "tooling/scripts/acceptance-plan.py",
            *args, "--output", str(self.output),
        )

    def legacy_plan(self, *, full: list[str] | None = None) -> str:
        path = self.root / ".local/plan.md"
        path.parent.mkdir(exist_ok=True)
        acceptance = {
            "closures": {"closure-a": ["a"]}, "completion": ["a"],
            "full": full if full is not None else ["a", "b"],
        }
        path.write_text(
            "# Fixture\n\n> **Status**: active\n"
            f"> **Branch**: {self.fixture.git('branch', '--show-current')}\n"
            f"> **Workspace ID**: {FIXTURE.workspace_id(self.root)}\n"
            f"> **Initial HEAD**: {self.baseline}\n\n"
            "| closure-a | in progress |\n\n## Acceptance Execution\n\n"
            "```json\n" + json.dumps(acceptance) + "\n```\n"
        )
        return str(path)

    def assert_ok(self, result: subprocess.CompletedProcess[str]) -> None:
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_staged_drift_cannot_disappear(self) -> None:
        plan = self.legacy_plan(full=["a"])
        (self.root / "b.txt").write_text("changed\n")
        self.fixture.git("add", "b.txt")
        result = self.planner("--execution-plan", plan)
        self.assertEqual(result.returncode, 2)
        self.assertIn("ACCEPTANCE_PLAN_DRIFT", result.stderr)

    def test_formal_explicit_paths_cannot_hide_real_changes(self) -> None:
        plan = self.legacy_plan()
        (self.root / "b.txt").write_text("changed\n")
        result = self.planner("--execution-plan", plan, "--changed-file", "a.txt")
        self.assertEqual(result.returncode, 2)
        self.assertIn("must exactly match", result.stderr)
        self.assert_ok(self.planner("--execution-plan", plan, "--changed-file", "b.txt"))

    def test_make_completion_and_full_forward_formal_plan_and_range(self) -> None:
        plan = self.legacy_plan()
        for mode in ("completion", "full"):
            result = self.call(
                "make", f"acceptance-run-{mode}", f"EXECUTION_PLAN={plan}",
                "ACCEPTANCE_RANGE=HEAD",
            )
            self.assert_ok(result)
            self.assertTrue((self.root / "a.executed").exists())
            self.assertEqual((self.root / "b.executed").exists(), mode == "full")
            missing = self.call("make", f"acceptance-run-{mode}")
            self.assertNotEqual(missing.returncode, 0)
            self.assertIn("EXECUTION_PLAN is required", missing.stderr)

    def test_projection_json_cannot_ignore_full_mode(self) -> None:
        self.output.write_text(json.dumps({"selected_gates": ["a"]}))
        result = self.fixture.runner("--plan", str(self.output), "--full")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("requires an explicit --execution-plan", result.stderr)

    def test_submit_forwards_explicit_plan_without_progress_completion_gate(self) -> None:
        review = self.root / "tooling/scripts/review"
        review.mkdir()
        shutil.copy2(ROOT / "tooling/scripts/review/submit-pipeline.sh", review)
        # Isolate submit routing only. Integration admission is separately tested
        # with real topology by integration_review_test.py.
        (review / "integration_review.py").write_text("raise SystemExit(0)\n")
        with (self.root / "Makefile").open("a") as handle:
            handle.write("\nquality-evidence:\n\t@echo routing-reached-quality\n\t@exit 73\n")
        self.commit("submit routing fixture")
        self.baseline = self.fixture.git("rev-parse", "HEAD")
        plan = self.legacy_plan()
        result = self.call(
            "bash", "tooling/scripts/review/submit-pipeline.sh",
            "--base", "HEAD", "--range", "HEAD", "--execution-plan", plan,
            "--integration-plan", "fixture", "--integration-results", "fixture",
            "--integration-review", "fixture",
        )
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("mode: tracked", result.stdout)
        self.assertIn("routing-reached-quality", result.stdout)
        self.assertNotIn("--active-plan", result.stderr)
        self.assertFalse((self.root / "a.executed").exists())

    def test_empty_obligations_are_skipped_without_pass(self) -> None:
        (self.root / "readme.md").write_text("documentation\n")
        self.assert_ok(self.planner())
        result = self.call(
            sys.executable, "tooling/scripts/acceptance-gap-detect.py",
            "--plan", str(self.output),
        )
        self.assert_ok(result)
        report = json.loads(result.stdout)
        self.assertEqual(report["proofState"], "NOT_APPLICABLE")
        self.assertEqual(report["requiredGates"], [])
        manifests = list(Path(self.env["PT_ACCEPTANCE_ARTIFACT_ROOT"]).rglob("manifest.json"))
        self.assertTrue(manifests)
        self.assertFalse(any(
            json.loads(path.read_text()).get("result", {}).get("status") == "passed"
            for path in manifests
        ))

    def test_unmapped_declared_product_path_fails_closed(self) -> None:
        features = self.root / "tooling/acceptance/features"
        features.mkdir()
        (features / "fixture.yaml").write_text(json.dumps({
            "id": "fixture-product", "product_area": "fixture", "owners": ["product/**"],
        }))
        self.commit("declared product ownership")
        (self.root / "product").mkdir()
        (self.root / "product/view.txt").write_text("product change\n")
        self.assert_ok(self.planner())
        result = self.call(
            sys.executable, "tooling/scripts/acceptance-gap-detect.py",
            "--plan", str(self.output),
        )
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        report = json.loads(result.stdout)
        self.assertEqual(report["proofState"], "UNPROVEN")
        self.assertEqual(report["gaps"][0]["gapType"], "BUSINESS_INJECTION_REQUIRED")
        runner = self.fixture.runner()
        self.assertNotEqual(runner.returncode, 0)
        self.assertIn("BUSINESS_INJECTION_REQUIRED", runner.stderr)
        self.assertFalse((self.root / "a.executed").exists())

    def test_formal_catalog_diff_and_completion_read_same_raw_proof(self) -> None:
        registry = self.root / "tooling/acceptance/registry.yaml"
        rules = json.loads(registry.read_text())
        rules["rules"].append({
            "id": "catalog", "when": {"paths": ["tooling/acceptance/gates.yaml"]},
            "require": ["a", "b"],
        })
        registry.write_text(json.dumps(rules))
        self.commit("catalog impact mapping")
        self.baseline = self.fixture.git("rev-parse", "HEAD")
        plan = self.legacy_plan()
        self.fixture.definitions["a"]["description"] = "updated proof description"
        self.fixture.write_catalog()
        self.assert_ok(self.fixture.runner("--execution-plan", plan, "--completion"))
        self.assert_ok(self.planner("--execution-plan", plan, "--completion"))
        self.assertEqual(json.loads(self.output.read_text())["candidate_gates"], ["a"])
        result = self.call(
            sys.executable, "tooling/scripts/acceptance-gap-detect.py",
            "--plan", str(self.output),
        )
        self.assert_ok(result)
        self.assertEqual(json.loads(result.stdout)["proofState"], "PROVEN")

    def test_three_dot_catalog_comparison_uses_git_merge_base(self) -> None:
        self.fixture.git("checkout", "-b", "feature")
        self.fixture.definitions["a"]["description"] = "feature change"
        self.fixture.write_catalog()
        self.commit("feature catalog")
        self.fixture.git("checkout", "-b", "peer", self.baseline)
        self.fixture.definitions["a"].pop("description")
        self.fixture.definitions["b"]["description"] = "peer change"
        self.fixture.write_catalog()
        self.commit("peer catalog")
        self.fixture.git("checkout", "feature")
        plan = self.legacy_plan(full=["a"])
        self.assert_ok(self.planner("--execution-plan", plan, "--range", "peer...HEAD"))
        self.assertEqual(json.loads(self.output.read_text())["candidate_gates"], ["a"])

    def rewrite_block(self, path: Path, heading: str, transform) -> None:
        text = path.read_text()
        start = text.index(heading)
        match = re.search(r"```json\n([\s\S]*?)\n```", text[start:])
        value = json.loads(match[1])
        transform(value)
        path.write_text(text[:start + match.start(1)] + json.dumps(value, indent=2)
                        + text[start + match.end(1):])

    def version_plan(self) -> str:
        for directory in ("plan", "architecture", "review"):
            shutil.copytree(
                ROOT / "tooling/scripts" / directory,
                self.root / "tooling/scripts" / directory,
            )
        (self.root / "node_modules").symlink_to(ROOT / "node_modules", target_is_directory=True)
        desktop = self.root / "apps/desktop"
        desktop.mkdir(parents=True)
        (desktop / "node_modules").symlink_to(ROOT / "apps/desktop/node_modules", target_is_directory=True)
        create = (
            "import fs from 'node:fs'; import path from 'node:path';"
            "import {createPlanRepository} from './tooling/scripts/plan/plan-test-fixture.mjs';"
            "const cleanups=[];const f=createPlanRepository({after:f=>cleanups.push(f)});"
            "for(const dir of ['plans','docs'])fs.cpSync(path.join(f.repoRoot,dir),path.resolve(dir),{recursive:true});"
            "cleanups.forEach(f=>f());"
        )
        self.assert_ok(self.call("node", "--input-type=module", "-e", create))
        plan = self.root / "plans/primary/plan.md"
        self.rewrite_block(plan, "## Plan Version", lambda v: v["scope"].update(
            sourceClaims=[{"pathPrefix": path, "mode": "exclusive-write"}
                          for path in ("a.txt", "b.txt")],
        ))
        self.rewrite_block(plan, "## Acceptance Execution", lambda v: v.update(
            closures={"primary-closure": ["a"]}, completion=["a"], full=["a"],
        ))
        self.rewrite_block(
            self.root / "plans/primary/tasks/FIXTURE-TASK.md", "## Task Slice",
            lambda v: v.update(
                writeSet=["a.txt", "b.txt"], completionClass="acceptance-aggregate",
                checks=[v["checks"][0], {
                    "id": "fixture-proof", "command": "python3 tooling/scripts/acceptance-run.py --gate a",
                    "verificationClass": "ACCEPTANCE_PROOF",
                }],
            ),
        )
        self.rewrite_block(
            self.root / "plans/primary/outcome-comparison.md", "## Outcome Comparison Contract",
            lambda v: v["criteria"][0].update(gateIds=["a"]),
        )
        self.commit("frozen plan")
        self.baseline = self.fixture.git("rev-parse", "HEAD")
        return str(plan)

    def test_plan_version_explicit_closure_and_source_range_execute(self) -> None:
        plan = self.version_plan()
        self.assert_ok(self.call("node", "tooling/scripts/plan/planctl.mjs", "inspect", "--plan", plan))
        result = self.planner("--execution-plan", plan, "--range", self.baseline)
        self.assertEqual(result.returncode, 2)
        self.assertIn("EXECUTION_PLAN_INPUT_REQUIRED", result.stderr)
        result = self.fixture.runner("--execution-plan", plan, "--closure", "primary-closure")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("explicit --range", result.stderr)
        self.assert_ok(self.fixture.runner(
            "--execution-plan", plan, "--closure", "primary-closure", "--range", self.baseline,
        ))
        self.assertTrue((self.root / "a.executed").exists())
        self.assertFalse((self.root / "b.executed").exists())

    def test_plan_version_post_freeze_commit_cannot_reset_baseline(self) -> None:
        plan = self.version_plan()
        (self.root / "b.txt").write_text("committed drift\n")
        self.commit("product change")
        result = self.planner(
            "--execution-plan", plan, "--completion", "--range", f"{self.baseline}..HEAD",
        )
        self.assertEqual(result.returncode, 2)
        self.assertIn("ACCEPTANCE_PLAN_DRIFT", result.stderr)


if __name__ == "__main__":
    unittest.main()
