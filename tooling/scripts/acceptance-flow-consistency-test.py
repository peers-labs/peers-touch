#!/usr/bin/env python3
"""Exercise Acceptance entry contracts through real CLIs in isolated Git repos."""

from __future__ import annotations

import importlib.metadata
import importlib.util
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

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
        for name in ("acceptance-gap-detect.py", "acceptance-report.py", "execution-plan.py"):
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

    def test_make_default_cannot_hide_committed_formal_drift(self) -> None:
        plan = self.legacy_plan(full=["a"])
        (self.root / "b.txt").write_text("committed drift\n")
        self.commit("undeclared product change")
        for mode in ("completion", "full"):
            result = self.call("make", f"acceptance-run-{mode}", f"EXECUTION_PLAN={plan}")
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("ACCEPTANCE_PLAN_DRIFT", result.stderr)
        self.assertFalse((self.root / "a.executed").exists())

    def test_development_make_forwards_work_item(self) -> None:
        (self.root / "a.txt").write_text("development change\n")
        result = self.call(
            "make", "acceptance-run", "ACCEPTANCE_POLICY=development",
            "ACCEPTANCE_WORK_ITEM=fixture-development",
        )
        self.assert_ok(result)
        self.assertIn('--work-item "fixture-development"', result.stdout)
        self.assertTrue((self.root / "a.executed").exists())

    def test_projection_json_cannot_ignore_full_mode(self) -> None:
        self.output.write_text(json.dumps({"selected_gates": ["a"]}))
        result = self.fixture.runner("--plan", str(self.output), "--full")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("requires an explicit --execution-plan", result.stderr)

    def test_submit_forwards_explicit_plan_without_progress_completion_gate(self) -> None:
        self.prepare_submit_policy_fixture()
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

    def prepare_submit_policy_fixture(self) -> Path:
        review = self.root / "tooling/scripts/review"
        review.mkdir()
        for name in ("submit-pipeline.sh", "merge_scope.py", "integration_gate.py",
                     "integration_evidence.py"):
            shutil.copy2(ROOT / "tooling/scripts/review" / name, review / name)
        policy = Path("docs/architecture/engineering/quality/integration-review.md")
        (self.root / policy).parent.mkdir(parents=True)
        shutil.copy2(ROOT / policy, self.root / policy)
        # Commit the complete archive inputs with the routing fixture. Admission
        # itself is tested with real topology by integration_review_test.py.
        (review / "integration_review.py").write_text("raise SystemExit(0)\n")
        return review

    def prepare_submit_fixture(self) -> None:
        review = self.prepare_submit_policy_fixture()
        (review / "run.sh").write_text("#!/bin/sh\nexit 0\n")
        (review / "run.sh").chmod(0o755)
        shutil.copy2(ROOT / "tooling/make/review.mk", self.root / "tooling/make/review.mk")
        # Exercise real submit routing, Planner, Runner, Reporter, and Gap. Unrelated
        # quality/structure owners and integration topology have their own suites.
        with (self.root / "Makefile").open("a") as handle:
            handle.write(
                "\ninclude tooling/make/review.mk\n"
                "quality-evidence acceptance-validate acceptance-infra-validate "
                "acceptance-coverage-report:\n\t@true\n"
            )
        self.fixture.definitions["b"]["tier"] = "local-evidence"
        self.fixture.write_catalog()
        self.commit("nested submit fixture")
        self.baseline = self.fixture.git("rev-parse", "HEAD")

    def test_nested_make_submit_consumes_original_complete_run(self) -> None:
        self.prepare_submit_fixture()
        plan = self.legacy_plan()
        self.rewrite_block(
            Path(plan), "## Acceptance Execution",
            lambda value: value.update(completion=["a", "b"]),
        )
        self.assert_ok(self.fixture.runner("--execution-plan", plan, "--full"))
        original = Path(self.fixture.temporary.name) / "original-run.json"
        capture = self.call(
            sys.executable, "-c",
            "import json; from pathlib import Path; "
            "from tooling.acceptance.core import EvidenceStore; "
            "s=EvidenceStore.from_environment(repo_root=Path.cwd()); "
            "print(json.dumps(s.read_json(s.latest_artifact_ref('acceptance-run','run'))))",
        )
        self.assert_ok(capture)
        original.write_text(capture.stdout)
        result = self.call(
            "make", "review-submit", f"EXECUTION_PLAN={plan}",
            "REVIEW_BASE=HEAD", "REVIEW_RANGE=HEAD",
            "INTEGRATION_PLAN=fixture", "INTEGRATION_RESULTS=fixture",
            "INTEGRATION_REVIEW=fixture", f"ACCEPTANCE_RUN={original}",
        )
        self.assert_ok(result)
        self.assertIn("submit-pipeline: pass", result.stdout)
        self.assertNotIn("cannot be combined", result.stderr)
        self.assertIn('"proofState": "PROVEN"', result.stdout)
        self.assertIn("diagnostic status: COMPLETE", result.stdout)

    def test_submit_without_original_run_reports_exact_generated_plan(self) -> None:
        self.prepare_submit_fixture()
        # Publish a real unrelated run after the selected CI Runner emits its
        # reference. Both Reporter and Gap must retain the selected run.
        with (self.root / "Makefile").open("a") as handle:
            handle.write(
                "\nacceptance-run-ci:\n"
                f"\t{shlex.quote(sys.executable)} tooling/scripts/acceptance-run.py "
                '--plan "$(PLAN)" --tier ci-structure --tier ci-cheap\n'
                f"\t@{shlex.quote(sys.executable)} tooling/scripts/acceptance-run.py "
                "--gate b >/dev/null\n"
            )
        self.commit("unrelated latest run fixture")
        (self.root / "a.txt").write_text("current change\n")
        result = self.call(
            "make", "review-submit", "REVIEW_BASE=HEAD", "REVIEW_RANGE=HEAD",
            "INTEGRATION_PLAN=fixture", "INTEGRATION_RESULTS=fixture",
            "INTEGRATION_REVIEW=fixture",
        )
        self.assert_ok(result)
        self.assertIn("submit-pipeline: pass", result.stdout)
        self.assertIn("diagnostic status: COMPLETE", result.stdout)
        self.assertTrue((self.root / "a.executed").exists())
        self.assertTrue((self.root / "b.executed").exists())
        self.assertEqual(len(re.findall(r"^run: ", result.stdout, re.MULTILINE)), 1)
        report = self.call(
            sys.executable, "-c",
            "from pathlib import Path; from tooling.acceptance.core import EvidenceStore; "
            "s=EvidenceStore.from_environment(repo_root=Path.cwd()); "
            "print(s.resolve(s.latest_artifact_ref('acceptance-report','report')).read_text())",
        )
        self.assert_ok(report)
        self.assertIn("- `a`: `passed`", report.stdout)
        self.assertNotIn("- `b`: `passed`", report.stdout)

    def test_submit_empty_diff_has_no_run_or_report(self) -> None:
        self.prepare_submit_fixture()
        result = self.call(
            "make", "review-submit", "REVIEW_BASE=HEAD", "REVIEW_RANGE=HEAD",
            "INTEGRATION_PLAN=fixture", "INTEGRATION_RESULTS=fixture",
            "INTEGRATION_REVIEW=fixture",
        )
        self.assert_ok(result)
        self.assertIn('"proofState": "NOT_APPLICABLE"', result.stdout)
        self.assertNotIn("diagnostic status:", result.stdout)
        self.assertNotIn("run: ", result.stdout)
        self.assertFalse((self.root / "a.executed").exists())
        self.assertFalse((self.root / "b.executed").exists())

    def test_submit_rejects_missing_or_incomplete_original_run(self) -> None:
        self.prepare_submit_fixture()
        plan = self.legacy_plan()
        self.rewrite_block(
            Path(plan), "## Acceptance Execution",
            lambda value: value.update(completion=["a", "b"]),
        )
        original = Path(self.fixture.temporary.name) / "original-run.json"
        arguments = (
            "make", "review-submit", f"EXECUTION_PLAN={plan}",
            "REVIEW_BASE=HEAD", "REVIEW_RANGE=HEAD",
            "INTEGRATION_PLAN=fixture", "INTEGRATION_RESULTS=fixture",
            "INTEGRATION_REVIEW=fixture", f"ACCEPTANCE_RUN={original}",
        )
        for content in (None, {"results": []}):
            if content is not None:
                original.write_text(json.dumps(content))
            result = self.call(*arguments)
            self.assertNotEqual(result.returncode, 0)
            self.assertNotIn("submit-pipeline: pass", result.stdout)
            self.assertIn("diagnostic status: COMPLETE", result.stdout, result.stderr)
            self.assertFalse((self.root / "b.executed").exists())

    def skill_commands(self, skill: str, replacements: dict[str, str]) -> list[list[str]]:
        sources = tuple((ROOT / "tooling/skills").glob(f"*/{skill}/SKILL.md"))
        self.assertEqual(len(sources), 1, sources)
        text = sources[0].read_text()
        block = re.search(r"```bash\n([\s\S]*?)\n```", text)[1]
        commands = []
        for line in block.replace("\\\n", "").splitlines():
            if not line.startswith("python3 tooling/scripts/"):
                continue
            for placeholder, value in replacements.items():
                line = line.replace(placeholder, shlex.quote(value))
            argv = shlex.split(line)
            argv[0] = sys.executable
            commands.append(argv)
        return commands

    def test_pr_skill_preflight_executes_without_progress_completion(self) -> None:
        commands = self.skill_commands("pt-github-pr", {})
        self.assertEqual(len(commands), 1)
        self.assert_ok(self.call(*commands[0]))

    def test_release_skill_full_scope_reads_current_proof(self) -> None:
        plan = self.legacy_plan()
        commands = self.skill_commands("pt-github-release", {
            "<completed-execution-plan>": plan,
            "<release-base>...HEAD": f"{self.baseline}...HEAD",
            "<external-full-projection.json>": str(self.output),
        })
        self.assertEqual(len(commands), 4)
        for command in commands:
            result = self.call(*command)
            self.assert_ok(result)
        self.assertEqual(json.loads(result.stdout)["proofState"], "PROVEN")
        self.assertTrue((self.root / "a.executed").exists())
        self.assertTrue((self.root / "b.executed").exists())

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
            "id": "fixture-product", "domain": "fixture", "owners": ["product/**"],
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

    def test_standalone_catalog_change_selects_only_changed_definitions(self) -> None:
        registry = self.root / "tooling/acceptance/registry.yaml"
        rules = json.loads(registry.read_text())
        rules["rules"].append({
            "id": "catalog", "when": {"paths": ["tooling/acceptance/gates.yaml"]},
            "require": ["a", "b"],
        })
        registry.write_text(json.dumps(rules))
        self.commit("catalog impact mapping")
        baseline = self.fixture.git("rev-parse", "HEAD")
        self.fixture.definitions["a"]["description"] = "changed source proof"
        self.fixture.write_catalog()
        self.assert_ok(self.planner())
        self.assertEqual(
            [gate["id"] for gate in json.loads(self.output.read_text())["selected_gates"]],
            ["a"],
        )
        self.commit("changed catalog definition")
        self.assert_ok(self.planner("--range", f"{baseline}...HEAD"))
        self.assertEqual(
            [gate["id"] for gate in json.loads(self.output.read_text())["selected_gates"]],
            ["a"],
        )
        self.assert_ok(self.fixture.runner("--range", f"{baseline}...HEAD"))
        result = self.call(
            sys.executable, "tooling/scripts/acceptance-gap-detect.py",
            "--range", f"{baseline}...HEAD", "--plan", str(self.output),
        )
        self.assert_ok(result)
        self.assertEqual(json.loads(result.stdout)["proofState"], "PROVEN")

    def test_formal_gap_rejects_conflicting_explicit_source_range(self) -> None:
        plan = self.legacy_plan()
        (self.root / "b.txt").write_text("committed product change\n")
        self.commit("declared future Gate change")
        for mode in ("completion", "full"):
            self.assert_ok(self.fixture.runner(
                "--execution-plan", plan, f"--{mode}", "--range", "HEAD",
            ))
            self.assert_ok(self.planner(
                "--execution-plan", plan, f"--{mode}", "--range", "HEAD",
            ))
            result = self.call(
                sys.executable, "tooling/scripts/acceptance-gap-detect.py",
                "--range", f"{self.baseline}..HEAD", "--plan", str(self.output),
            )
            self.assertEqual(result.returncode, 2, result.stdout + result.stderr)
            self.assertIn("explicit source range", result.stderr)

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

    def test_gap_rechecks_current_formal_selection_after_projection(self) -> None:
        for mode, field in (("completion", "completion"), ("full", "full"), ("closure", "closures")):
            with self.subTest(mode=mode):
                plan = self.legacy_plan(full=["a"])
                arguments = [] if mode == "closure" else [f"--{mode}"]
                self.assert_ok(self.planner("--execution-plan", plan, "--range", "HEAD", *arguments))
                self.assert_ok(self.fixture.runner("--plan", str(self.output)))
                self.rewrite_block(
                    Path(plan), "## Acceptance Execution",
                    lambda value: value.update({
                        field: {"closure-a": ["a", "b"]} if mode == "closure" else ["a", "b"],
                    }),
                )
                result = self.call(
                    sys.executable, "tooling/scripts/acceptance-gap-detect.py",
                    "--range", "HEAD", "--plan", str(self.output),
                )
                self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
                report = json.loads(result.stdout)
                self.assertEqual(report["proofState"], "UNPROVEN")
                self.assertEqual(report["requiredGates"], ["a", "b"])
                self.assertFalse((self.root / "b.executed").exists())
                self.assertTrue(any(
                    entry["gapType"] == "ACCEPTANCE_GAP_DETECTOR_INPUT_INVALID"
                    for entry in report["gaps"]
                ))

    def test_flow_material_input_replacement_cannot_reuse_qualified_identity(self) -> None:
        sys.path.insert(0, str(ROOT))
        from tooling.acceptance.input_owners.node_toolchain import node_source_observation
        from tooling.acceptance.input_owners.installed_inputs import python_package_inputs

        gates = json.loads((ROOT / "tooling/acceptance/gates.yaml").read_text())["gates"]
        tool_dir = Path(self.fixture.temporary.name) / "replaced-input"
        tool_dir.mkdir()
        for gate_id, consumed in (
            ("acceptance-planner-framework-self", ("bash", "mktemp", "rm", "cat")),
            ("acceptance-boundary-framework-self", ("cat", "tr")),
        ):
            argv = gates[gate_id]["executionInputs"]["identityProbe"]["argv"]
            tools = [argv[index + 1] for index, value in enumerate(argv) if value == "--tool"]
            packages = [argv[index + 1] for index, value in enumerate(argv) if value == "--python-package"]
            for name in consumed:
                with self.subTest(gate=gate_id, tool=name):
                    self.assertIn(name, tools)
                    replacement = tool_dir / name
                    replacement.write_text("#!/bin/sh\nexit 77\n")
                    replacement.chmod(0o755)
                    with patch.dict(os.environ, {"PATH": str(tool_dir) + os.pathsep + os.environ["PATH"]}):
                        with self.assertRaisesRegex(ValueError, "script or shim"):
                            node_source_observation(
                                gate_id, {"gate": {"id": gate_id}, "source": {"commit": "fixture"},
                                          "contextDigest": "current-source"},
                                root=ROOT, tools=tools, imports=[], python_packages=packages,
                            )
                    replacement.unlink()
        original_distribution = importlib.metadata.distribution
        def missing_yaml(name):
            if name == "pyyaml":
                raise importlib.metadata.PackageNotFoundError(name)
            return original_distribution(name)
        with patch("importlib.metadata.distribution", side_effect=missing_yaml):
            with self.assertRaises(importlib.metadata.PackageNotFoundError):
                python_package_inputs(["yaml", *packages])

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
        for target in ("acceptance-run", "acceptance-run-completion", "acceptance-run-full"):
            arguments = ["make", target, f"EXECUTION_PLAN={plan}"]
            if target == "acceptance-run":
                arguments.append("ACCEPTANCE_CLOSURE=primary-closure")
            result = self.call(*arguments)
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
