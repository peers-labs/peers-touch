#!/usr/bin/env python3

from __future__ import annotations

import errno
import importlib.util
import json
import os
import shutil
import stat
import subprocess
import tempfile
import time
import unittest
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator
from unittest.mock import patch


SCRIPT = Path(__file__).with_name("quality-evidence.py")
ROUTE_SCRIPT = SCRIPT.parent / "review" / "route-change.sh"
KNOWLEDGE_SCRIPT = SCRIPT.parent / "review" / "knowledge-match.sh"
HARD_RULES_SCRIPT = SCRIPT.parent / "review" / "hard-rules.sh"
REVIEW_RUN_SCRIPT = SCRIPT.parent / "review" / "run.sh"
REVIEW_WORKFLOW = SCRIPT.parents[2] / ".github" / "workflows" / "review.yml"
SPEC = importlib.util.spec_from_file_location("quality_evidence", SCRIPT)
if SPEC is None or SPEC.loader is None:
    raise RuntimeError(f"failed to load {SCRIPT}")
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


def script_command(path: Path, *args: str) -> list[str]:
    prefix: list[str] = []
    if os.name == "nt":
        bash = shutil.which("bash") or "C:/Program Files/Git/bin/bash.exe"
        prefix.append(bash)
    return [*prefix, str(path), *args]


def prepare_vendor_classifier(root: Path) -> None:
    relative = Path("tooling/skills/quality/pt-code-structure-review/scripts/structure-signals.mjs")
    target = root / relative
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(SCRIPT.parents[2] / relative, target)


@contextmanager
def temporary_git_directory() -> Iterator[Path]:
    root = Path(tempfile.mkdtemp())
    try:
        source = SCRIPT.parent.parent / "skills" / "pt-code-structure-review" / "scripts" / "structure-signals.mjs"
        destination = root / "tooling" / "skills" / "pt-code-structure-review" / "scripts" / "structure-signals.mjs"
        destination.parent.mkdir(parents=True)
        shutil.copyfile(source, destination)
        yield root
    finally:
        def remove_readonly(function, path, _error):
            os.chmod(path, stat.S_IWRITE)
            function(path)

        for attempt in range(20):
            try:
                try:
                    shutil.rmtree(root, onexc=remove_readonly)
                except TypeError:
                    shutil.rmtree(root, onerror=remove_readonly)
                break
            except OSError as error:
                if error.errno != errno.ENOTEMPTY or attempt == 19:
                    raise
                time.sleep(0.05)


class QualitySummaryTests(unittest.TestCase):
    def setUp(self) -> None:
        from unittest.mock import Mock

        self.source = {
            "commit": "a" * 40, "workspaceDigest": "clean",
            "canonicalWorktreeHash": "workspace-a",
        }
        self.evidence = {
            "range": "base...head", "head_commit": self.source["commit"],
            "ready_for_github_review": False,
            "changed_paths": ["path"] * 10000,
            "route": {"profiles": ["profile"] * 10000},
            "knowledge": {"matches": [{"detail": "x" * 1000}] * 10000},
            "code_structure": {"status": "MISSING"},
            "acceptance": {
                "impacted_features": ["feature"] * 10000,
                "selected_gates": ["gate"] * 10000,
                "proven_scope": [],
                "blocking_unproven_scope": ["unproven"] * 10000,
                "informational_unproven_scope": [],
            },
            "evidence_gaps": {
                "blocking": [{"impact": "x" * 1000}] * 10000,
                "review": [], "deferred": [],
            },
        }
        reference = {
            "artifactKind": "acceptance-artifact-ref",
            "workspaceId": "a" * 16, "gateId": "quality-evidence",
            "runId": "20261129T120000000000Z-" + "b" * 32,
            "path": "reports/quality-evidence.json",
            "sha256": "c" * 64, "mediaType": "application/json",
        }
        self.manifest = {
            "source": self.source,
            "artifacts": {
                "quality-json": reference,
                "quality-markdown": {
                    **reference, "path": "reports/quality-evidence.md",
                    "mediaType": "text/markdown",
                },
            },
        }
        self.store = Mock()
        self.store.latest.return_value = self.manifest
        self.store.read_json.return_value = self.evidence

    def read_summary(self):
        with patch(
            "tooling.acceptance.core.evidence_store.source_identity",
            return_value=self.source,
        ):
            return MODULE.read_quality_summary(
                Path("/repo"), self.store, "base...head", "quality-evidence",
            )

    def test_projection_is_bounded_and_keeps_unproven_state(self) -> None:
        summary, ready = self.read_summary()
        self.assertFalse(ready)
        self.assertLess(len(summary.encode("utf-8")), 16 * 1024)
        self.assertIn("Blocking gaps: 10000", summary)
        self.assertIn("Code structure status: `MISSING`", summary)
        self.assertIn("Ready for review: false", summary)
        self.assertIn("not execution proof", summary)
        self.assertIn(self.manifest["artifacts"]["quality-json"]["runId"], summary)
        self.assertNotIn("x" * 1000, summary)
        self.store.latest.assert_called_once_with("quality-evidence")
        self.store.verify_run_inventory.assert_called_once_with(self.manifest)

    def test_stale_source_range_or_readiness_cannot_be_projected(self) -> None:
        for field, value in (
            ("range", "another-range"), ("head_commit", "d" * 40),
            ("ready_for_github_review", "true"),
        ):
            with self.subTest(field=field):
                prior = self.evidence[field]
                self.evidence[field] = value
                with self.assertRaises(MODULE.EvidenceManifestInvalid):
                    self.read_summary()
                self.evidence[field] = prior

    def test_incomplete_original_inventory_stays_failed(self) -> None:
        self.store.verify_run_inventory.side_effect = MODULE.EvidenceManifestInvalid("missing")
        with self.assertRaises(MODULE.EvidenceManifestInvalid):
            self.read_summary()
        self.store.read_json.assert_not_called()

    def test_summary_does_not_collect_or_create_an_artifact_session(self) -> None:
        with (
            patch.object(MODULE.sys, "argv", ["quality-evidence.py", "--range", "base...head", "--summary"]),
            patch("tooling.acceptance.core.EvidenceStore.from_environment", return_value=self.store),
            patch("tooling.acceptance.core.evidence_store.source_identity", return_value=self.source),
            patch("tooling.acceptance.core.ArtifactSession", side_effect=AssertionError("must not write")),
            patch.object(MODULE, "collect_changed_paths", side_effect=AssertionError("must not collect")),
            patch("builtins.print"),
        ):
            self.assertEqual(MODULE.main(), 1)


class ChangedPathsTests(unittest.TestCase):
    def test_head_includes_untracked_files(self) -> None:
        responses = [
            subprocess.CompletedProcess(
                args=["git", "diff"],
                returncode=0,
                stdout="tracked.py\n",
                stderr="",
            ),
            subprocess.CompletedProcess(
                args=["git", "ls-files"],
                returncode=0,
                stdout="new.py\n",
                stderr="",
            ),
        ]
        with patch.object(MODULE.subprocess, "run", side_effect=responses):
            self.assertEqual(
                MODULE.collect_changed_paths(Path("/repo"), "HEAD"),
                ["new.py", "tracked.py"],
            )

    def test_explicit_range_excludes_untracked_files(self) -> None:
        response = subprocess.CompletedProcess(
            args=["git", "diff"],
            returncode=0,
            stdout="committed.py\n",
            stderr="",
        )
        with patch.object(
            MODULE.subprocess,
            "run",
            return_value=response,
        ) as run:
            self.assertEqual(
                MODULE.collect_changed_paths(
                    Path("/repo"),
                    "main...HEAD",
                ),
                ["committed.py"],
            )
            run.assert_called_once()


class ReadinessTests(unittest.TestCase):
    def test_classifies_structural_judgment_without_fabricating_a_command(self) -> None:
        gate = {
            "id": "consumer", "judgment": "all-prerequisites",
            "dependsOn": ["producer"], "tier": "ci-structure",
        }
        summary = MODULE.classify_gates([gate])["ci_gates"][0]
        self.assertEqual(summary["command"], "prerequisite judgment: producer")
        for invalid in [
            {**gate, "command": "true"},
            {**gate, "environment": "remote"},
            {**gate, "dependsOn": []},
        ]:
            with self.assertRaises(ValueError):
                MODULE.classify_gates([invalid])

    def test_classifies_argv_gate_with_readable_invocation(self) -> None:
        buckets = MODULE.classify_gates(
            [
                {
                    "id": "argv-gate",
                    "tier": "env-evidence",
                    "environment": "native",
                    "argv": [
                        "python3",
                        "-m",
                        "example.gate",
                        "--label",
                        "two words",
                    ],
                }
            ]
        )

        self.assertEqual(
            buckets["environment_evidence_gates"][0]["command"],
            "python3 -m example.gate --label 'two words'",
        )

    def test_classification_rejects_ambiguous_invocation(self) -> None:
        with self.assertRaisesRegex(
            ValueError,
            "must contain exactly one valid command or argv",
        ):
            MODULE.classify_gates(
                [
                    {
                        "id": "ambiguous-gate",
                        "command": "python3 -m example.gate",
                        "argv": ["python3", "-m", "example.gate"],
                    }
                ]
            )

    def test_reverse_validation_scope_is_informational(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            capabilities = root / "capabilities"
            capabilities.mkdir()
            (capabilities / "test.yaml").write_text(
                json.dumps(
                    {
                        "capabilities": [
                            {
                                "id": "core",
                                "direction": "acceptance_core_self_validation",
                                "features": ["acceptance-framework"],
                                "evidence": {"unproven_scope": []},
                            },
                            {
                                "id": "reverse",
                                "direction": "product_domain_validates_acceptance",
                                "features": ["acceptance-framework"],
                                "evidence": {
                                    "unproven_scope": [
                                        "business domain injection is incomplete"
                                    ]
                                },
                            },
                        ]
                    }
                ),
                encoding="utf-8",
            )

            evidence = MODULE.selected_capability_evidence(
                root,
                ["acceptance-framework"],
            )

        self.assertEqual(evidence["blocking_unproven_scope"], [])
        self.assertEqual(
            evidence["informational_unproven_scope"],
            ["business domain injection is incomplete"],
        )
        self.assertEqual(
            {item["id"]: item["direction"] for item in evidence["selected_capabilities"]},
            {
                "core": "acceptance_core_self_validation",
                "reverse": "product_domain_validates_acceptance",
            },
        )

    def test_unproven_scope_is_handed_to_review(self) -> None:
        evidence = {
            "route": {"ok": True},
            "knowledge": {"ok": True},
            "acceptance": {
                "plan_ok": True,
                "blocking_unproven_scope": ["framework self-proof missing"],
                "informational_unproven_scope": [
                    "business domain injection is incomplete"
                ],
                "latest_run": {"results": []},
                "gate_buckets": {
                    "environment_evidence_gates": [],
                    "nightly_or_release_gates": [],
                },
            },
            "head_commit": "current",
        }

        gaps = MODULE.evidence_gaps(evidence)

        self.assertEqual(gaps["blocking"], [])
        self.assertEqual(len(gaps["review"]), 1)
        self.assertEqual(gaps["review"][0]["impact"], "framework self-proof missing")
        self.assertEqual(gaps["deferred"], [])

    def test_missing_structure_decision_blocks_local_readiness(self) -> None:
        evidence = {
            "route": {"ok": True},
            "knowledge": {"ok": True},
            "code_structure": {
                "required": True,
                "status": "MISSING",
            },
            "acceptance": {
                "plan_ok": True,
                "blocking_unproven_scope": [],
                "latest_run": {"results": []},
                "gate_buckets": {
                    "environment_evidence_gates": [],
                    "nightly_or_release_gates": [],
                },
            },
            "head_commit": "current",
        }

        gaps = MODULE.evidence_gaps(evidence, ci_mode=False)

        self.assertEqual(
            [gap["kind"] for gap in gaps["blocking"]],
            ["code-structure-decision"],
        )

    def test_missing_structure_decision_is_review_work_in_ci(self) -> None:
        evidence = {
            "route": {"ok": True},
            "knowledge": {"ok": True},
            "code_structure": {
                "required": True,
                "status": "MISSING",
            },
            "acceptance": {
                "plan_ok": True,
                "blocking_unproven_scope": [],
                "latest_run": {"results": []},
                "gate_buckets": {
                    "environment_evidence_gates": [],
                    "nightly_or_release_gates": [],
                },
            },
            "head_commit": "current",
        }

        gaps = MODULE.evidence_gaps(evidence, ci_mode=True)

        self.assertEqual(gaps["blocking"], [])
        self.assertEqual(
            [gap["kind"] for gap in gaps["review"]],
            ["code-structure-decision"],
        )

    def test_stale_structure_decision_blocks_in_ci(self) -> None:
        evidence = {
            "route": {"ok": True},
            "knowledge": {"ok": True},
            "code_structure": {
                "required": True,
                "status": "STALE",
            },
            "acceptance": {
                "plan_ok": True,
                "blocking_unproven_scope": [],
                "latest_run": {"results": []},
                "gate_buckets": {
                    "environment_evidence_gates": [],
                    "nightly_or_release_gates": [],
                },
            },
            "head_commit": "current",
        }

        gaps = MODULE.evidence_gaps(evidence, ci_mode=True)

        self.assertEqual(
            [gap["kind"] for gap in gaps["blocking"]],
            ["code-structure-decision"],
        )

    def test_refactor_required_structure_decision_blocks_readiness(self) -> None:
        evidence = {
            "route": {"ok": True},
            "knowledge": {"ok": True},
            "code_structure": {
                "required": True,
                "status": "REFACTOR_REQUIRED",
            },
            "acceptance": {
                "plan_ok": True,
                "blocking_unproven_scope": [],
                "latest_run": {"results": []},
                "gate_buckets": {
                    "environment_evidence_gates": [],
                    "nightly_or_release_gates": [],
                },
            },
            "head_commit": "current",
        }

        gaps = MODULE.evidence_gaps(evidence, ci_mode=True)

        self.assertEqual(
            [gap["kind"] for gap in gaps["blocking"]],
            ["code-structure-refactor"],
        )

    def test_ci_mode_defers_environment_gates_and_unproven_scope(self) -> None:
        evidence = {
            "route": {"ok": True},
            "knowledge": {"ok": True},
            "acceptance": {
                "plan_ok": True,
                "blocking_unproven_scope": ["native scope unproven"],
                "informational_unproven_scope": [],
                "latest_run": {"results": []},
                "gate_buckets": {
                    "environment_evidence_gates": [
                        {
                            "id": "chat-native-e2e",
                            "tier": "env-evidence",
                            "environment": "home-station",
                            "provisioner": "home-station",
                            "command": "python3 runner.py",
                        }
                    ],
                    "nightly_or_release_gates": [],
                },
            },
            "head_commit": "current",
        }

        gaps = MODULE.evidence_gaps(evidence, ci_mode=True)

        self.assertEqual(gaps["blocking"], [])
        self.assertEqual(len(gaps["review"]), 1)
        self.assertEqual(len(gaps["deferred"]), 1)
        review_kinds = {g["kind"] for g in gaps["review"]}
        deferred_kinds = {g["kind"] for g in gaps["deferred"]}
        self.assertIn("unproven-product-scope:1", review_kinds)
        self.assertIn("environment-gate:chat-native-e2e", deferred_kinds)

    def test_local_mode_hands_environment_gates_to_review(self) -> None:
        evidence = {
            "route": {"ok": True},
            "knowledge": {"ok": True},
            "acceptance": {
                "plan_ok": True,
                "blocking_unproven_scope": [],
                "informational_unproven_scope": [],
                "latest_run": {"results": []},
                "gate_buckets": {
                    "environment_evidence_gates": [
                        {
                            "id": "chat-native-e2e",
                            "tier": "env-evidence",
                            "environment": "home-station",
                            "provisioner": "home-station",
                            "command": "python3 runner.py",
                        }
                    ],
                    "nightly_or_release_gates": [],
                },
            },
            "head_commit": "current",
        }

        gaps = MODULE.evidence_gaps(evidence, ci_mode=False)

        self.assertEqual(gaps["blocking"], [])
        self.assertEqual(len(gaps["review"]), 1)
        self.assertEqual(gaps["review"][0]["kind"], "environment-gate:chat-native-e2e")
        self.assertIn(
            "acceptance-run.py --gate chat-native-e2e",
            gaps["review"][0]["next_evidence"],
        )

    def test_only_pipeline_failures_block_review_readiness(self) -> None:
        healthy = {"ok": True}
        self.assertFalse(
            MODULE.is_ready_for_github_review(
                healthy,
                healthy,
                healthy,
                [{"kind": "environment-gate"}],
            )
        )
        self.assertTrue(
            MODULE.is_ready_for_github_review(
                healthy,
                healthy,
                healthy,
                [],
            )
        )

    def test_current_provisioned_gate_result_closes_environment_gap(self) -> None:
        gate = {
            "id": "native",
            "tier": "env-evidence",
            "provisioner": "home-station",
        }
        result = {
            "id": "native",
            "status": "passed",
            "completionStatus": "DONE",
            "proofStatus": "PROVEN",
            "timedOut": False,
            "traceability": {"status": "complete"},
            "sourceArtifact": {"path": "reports/native.json"},
            "sourceArtifactKind": "acceptance-gate-evidence-report",
            "evidenceGateId": "native",
            "manifest": {
                "state": "FIXTURE_READY",
                "source": {
                    "commit": "current-head",
                    "workspaceDigest": "clean",
                },
            },
        }
        self.assertTrue(
            MODULE.gate_result_is_proven(
                gate,
                result,
                "current-head",
            )
        )

    def test_stale_or_failed_environment_result_remains_unproven(self) -> None:
        gate = {
            "id": "native",
            "tier": "env-evidence",
            "provisioner": "home-station",
        }
        result = {
            "id": "native",
            "status": "passed",
            "completionStatus": "DONE",
            "proofStatus": "PROVEN",
            "timedOut": False,
            "traceability": {"status": "complete"},
            "sourceArtifact": {"path": "reports/native.json"},
            "sourceArtifactKind": "acceptance-gate-evidence-report",
            "evidenceGateId": "native",
            "manifest": {
                "state": "FIXTURE_READY",
                "source": {
                    "commit": "old-head",
                    "workspaceDigest": "clean",
                },
            },
        }
        self.assertFalse(
            MODULE.gate_result_is_proven(
                gate,
                result,
                "current-head",
            )
        )

    def test_noncanonical_environment_evidence_kind_is_unproven(self) -> None:
        gate = {"id": "native", "tier": "env-evidence"}
        result = {
            "id": "native",
            "status": "passed",
            "completionStatus": "DONE",
            "proofStatus": "PROVEN",
            "timedOut": False,
            "traceability": {"status": "complete"},
            "sourceArtifact": {"path": "reports/native.json"},
            "sourceArtifactKind": "forged-kind",
            "evidenceGateId": "native",
            "manifest": {
                "state": "FIXTURE_READY",
                "source": {
                    "commit": "current-head",
                    "workspaceDigest": "clean",
                },
            },
        }

        self.assertFalse(
            MODULE.gate_result_is_proven(
                gate,
                result,
                "current-head",
            )
        )

    def test_environment_evidence_with_not_required_traceability_is_unproven(
        self,
    ) -> None:
        gate = {
            "id": "native",
            "tier": "env-evidence",
            "provisioner": "home-station",
        }
        result = {
            "id": "native",
            "status": "passed",
            "completionStatus": "DONE",
            "proofStatus": "PROVEN",
            "timedOut": False,
            "traceability": {"status": "not-required"},
            "sourceArtifact": {"path": "reports/native.json"},
            "sourceArtifactKind": "acceptance-gate-evidence-report",
            "evidenceGateId": "native",
            "manifest": {
                "state": "FIXTURE_READY",
                "source": {
                    "commit": "current-head",
                    "workspaceDigest": "clean",
                },
            },
        }

        self.assertFalse(
            MODULE.gate_result_is_proven(
                gate,
                result,
                "current-head",
            )
        )
        result["status"] = "failed"
        result["manifest"]["source"]["commit"] = "current-head"
        self.assertFalse(
            MODULE.gate_result_is_proven(
                gate,
                result,
                "current-head",
            )
        )


class RouteRangeTests(unittest.TestCase):
    def test_review_workflow_checks_out_the_exact_pull_request_head(self) -> None:
        source = REVIEW_WORKFLOW.read_text(encoding="utf-8")
        self.assertIn(
            "ref: ${{ github.event.pull_request.head.sha }}",
            source,
        )

    def test_explicit_range_excludes_untracked_cross_scope_paths(self) -> None:
        with temporary_git_directory() as root:
            prepare_vendor_classifier(root)
            subprocess.run(
                ["git", "init"],
                cwd=root,
                check=True,
                capture_output=True,
            )
            subprocess.run(
                ["git", "config", "user.email", "acceptance@test.invalid"],
                cwd=root,
                check=True,
            )
            subprocess.run(
                ["git", "config", "user.name", "Acceptance Test"],
                cwd=root,
                check=True,
            )
            (root / "README.md").write_text("base\n", encoding="utf-8")
            knowledge = (
                root
                / "docs"
                / "knowledge"
                / "invariants"
                / "station.md"
            )
            knowledge.parent.mkdir(parents=True)
            knowledge.write_text(
                "\n".join(
                    (
                        "---",
                        "kind: invariant",
                        "title: Station",
                        "status: active",
                        "owns:",
                        "  - apps/station/",
                        "detected: 2026-08-17",
                        "---",
                        "",
                        "## How to verify",
                        "",
                        "Review Station paths.",
                    )
                )
                + "\n",
                encoding="utf-8",
            )
            subprocess.run(["git", "add", "."], cwd=root, check=True)
            subprocess.run(
                ["git", "commit", "-m", "base"],
                cwd=root,
                check=True,
                capture_output=True,
            )
            base = subprocess.run(
                ["git", "rev-parse", "HEAD"],
                cwd=root,
                check=True,
                text=True,
                capture_output=True,
            ).stdout.strip()
            docs = root / "docs"
            (docs / "change.md").write_text("change\n", encoding="utf-8")
            subprocess.run(["git", "add", "docs/change.md"], cwd=root, check=True)
            subprocess.run(
                ["git", "commit", "-m", "docs"],
                cwd=root,
                check=True,
                capture_output=True,
            )
            untracked = root / "apps" / "station"
            untracked.mkdir(parents=True)
            (untracked / "ecosystem.pb.go").write_text(
                "package station\n\nfunc debug() { fmt.Println(\"untracked\") }\n",
                encoding="utf-8",
            )

            completed = subprocess.run(
                script_command(
                    ROUTE_SCRIPT,
                    "--range",
                    f"{base}...HEAD",
                ),
                cwd=root,
                check=True,
                text=True,
                capture_output=True,
            )
            knowledge_completed = subprocess.run(
                script_command(
                    KNOWLEDGE_SCRIPT,
                    "--range",
                    f"{base}...HEAD",
                ),
                cwd=root,
                check=False,
                text=True,
                capture_output=True,
            )
            hard_rules_completed = subprocess.run(
                script_command(
                    HARD_RULES_SCRIPT,
                    "--range",
                    f"{base}...HEAD",
                ),
                cwd=root,
                check=True,
                text=True,
                capture_output=True,
            )

        self.assertIn("[docs]", completed.stdout)
        self.assertNotIn("[station]", completed.stdout)
        self.assertIn(knowledge_completed.returncode, (0, 1))
        self.assertNotIn("ecosystem.pb.go", knowledge_completed.stdout)
        self.assertIn("hard-rules: pass", hard_rules_completed.stdout)

    def test_hard_rules_reject_force_tracked_ignored_output(self) -> None:
        with temporary_git_directory() as root:
            prepare_vendor_classifier(root)
            for git_args in (
                ["init"],
                ["config", "user.email", "acceptance@test.invalid"],
                ["config", "user.name", "Acceptance Test"],
            ):
                subprocess.run(
                    ["git", *git_args],
                    cwd=root,
                    check=True,
                    capture_output=True,
                )
            (root / "README.md").write_text("base\n", encoding="utf-8")
            (root / ".gitignore").write_text("generated/\n", encoding="utf-8")
            subprocess.run(["git", "add", "."], cwd=root, check=True)
            subprocess.run(
                ["git", "commit", "-m", "base"],
                cwd=root,
                check=True,
                capture_output=True,
            )
            generated = root / "generated"
            generated.mkdir()
            (generated / "reader.html").write_text(
                "<html>generated</html>\n",
                encoding="utf-8",
            )
            subprocess.run(["git", "add", "-f", "generated/reader.html"], cwd=root, check=True)

            blocked = subprocess.run(
                script_command(HARD_RULES_SCRIPT),
                cwd=root,
                check=False,
                text=True,
                capture_output=True,
            )
            self.assertEqual(blocked.returncode, 1)
            self.assertIn("ignored-output-tracked", blocked.stdout)
            self.assertIn("generated/reader.html", blocked.stdout)

            subprocess.run(
                ["git", "rm", "--cached", "generated/reader.html"],
                cwd=root,
                check=True,
                capture_output=True,
            )
            cleared = subprocess.run(
                script_command(HARD_RULES_SCRIPT),
                cwd=root,
                check=False,
                text=True,
                capture_output=True,
            )
            self.assertEqual(cleared.returncode, 0)
            self.assertIn("hard-rules: pass", cleared.stdout)

    def test_mock_api_rule_distinguishes_unit_tests_from_product_modules(self) -> None:
        with temporary_git_directory() as root:
            services = root / "apps/mobile/src/services"
            services.mkdir(parents=True)
            source = "commandMock.mockResolvedValueOnce({ data: 'oss://station-b/post/42' });\n"
            test = services / "gateway.test.ts"
            test.write_text(source)

            def scan():
                return subprocess.run(
                    script_command(HARD_RULES_SCRIPT, "--fixture-dir", str(root)),
                    cwd=HARD_RULES_SCRIPT.parents[3], text=True,
                    capture_output=True, timeout=10,
                )

            allowed = scan()
            self.assertEqual(allowed.returncode, 0, allowed.stdout + allowed.stderr)
            product = services / "gateway.ts"
            product.write_text(source)
            rejected = scan()
            self.assertEqual(rejected.returncode, 1, rejected.stdout + rejected.stderr)
            self.assertIn("mock-api", rejected.stdout)
            self.assertIn("gateway.ts", rejected.stdout)
            self.assertNotIn("gateway.test.ts", rejected.stdout)
            product.unlink()
            test.write_text(source + "console.log('test debug output');\n")
            debug = scan()
            self.assertEqual(debug.returncode, 1, debug.stdout + debug.stderr)
            self.assertIn("debug-statement", debug.stdout)

    def test_review_run_only_merges_untracked_for_head(self) -> None:
        source = REVIEW_RUN_SCRIPT.read_text(encoding="utf-8")
        self.assertIn('if [[ "$diff_range" == "HEAD" ]]', source)

    def test_review_scripts_only_fallback_to_worktree_for_head(self) -> None:
        for script in (
            ROUTE_SCRIPT,
            HARD_RULES_SCRIPT,
        ):
            with self.subTest(script=script.name):
                source = script.read_text(encoding="utf-8")
                self.assertIn(
                    '&& "$diff_range" == "HEAD"',
                    source,
                )

    def test_knowledge_cli_preserves_unicode_paths_and_exact_ranges(self) -> None:
        with temporary_git_directory() as root:
            def git(*arguments):
                return subprocess.run(
                    ["git", *arguments], cwd=root, check=True,
                    capture_output=True, text=True, timeout=5,
                ).stdout.strip()

            git("init")
            git("config", "user.email", "acceptance@test.invalid")
            git("config", "user.name", "Acceptance Test")
            entry = root / "docs/knowledge/invariants/unicode.md"
            entry.parent.mkdir(parents=True)
            entry.write_text(
                '---\nkind: invariant\ntitle: "Before --- after"\n'
                'status: active\nowns:\n  - docs/源文件.md\n  - apps/模块/\n'
                'detected: 2026-10-22\n---\n## How to verify\nCheck paths.\n',
                encoding="utf-8",
            )
            tracked = root / "docs/源文件.md"
            tracked.write_text("base\n", encoding="utf-8")
            (root / "apps/模块").mkdir(parents=True)
            git("add", ".")
            git("commit", "-m", "base")
            base = git("rev-parse", "HEAD")
            tracked.write_text("dirty\n", encoding="utf-8")
            (root / "apps/模块/新.py").write_text("pass\n", encoding="utf-8")

            def matches(diff_range):
                completed = subprocess.run(
                    script_command(KNOWLEDGE_SCRIPT, "--range", diff_range),
                    cwd=root, text=True, capture_output=True, timeout=10,
                )
                # This fixture exercises matching. It intentionally has no
                # architecture registry; that separate owner may reject it.
                return completed, [
                    line for line in completed.stdout.splitlines()
                    if line.startswith("- docs/knowledge/")
                ]

            head, head_matches = matches("HEAD")
            self.assertEqual(len(head_matches), 2, head.stdout + head.stderr)
            self.assertTrue(any("matches docs/源文件.md" in line for line in head_matches))
            self.assertTrue(any("matches apps/模块/新.py" in line for line in head_matches))
            explicit, explicit_matches = matches(f"{base}...HEAD")
            self.assertEqual(explicit_matches, [], explicit.stdout + explicit.stderr)
            invalid, invalid_matches = matches("missing-base...HEAD")
            self.assertNotEqual(invalid.returncode, 0)
            self.assertEqual(invalid_matches, [])

    def test_knowledge_cli_requires_actual_freshness_procedures(self) -> None:
        with temporary_git_directory() as root:
            subprocess.run(["git", "init"], cwd=root, check=True,
                           capture_output=True, timeout=5)
            (root / "owned").mkdir()
            cases = [
                ("pitfall", "# Recurrence\n\nThe monitor detects timeouts.\n", False),
                ("pitfall", "## How to detect a recurrence\nRun the check.\n", True),
                ("playbook", "Write `- [ ]` when documenting tasks.\n", False),
                ("playbook", "## 2. Verify\nRun the check.\n", True),
            ]
            for kind, body, valid in cases:
                with self.subTest(kind=kind, body=body):
                    entry = root / f"docs/knowledge/{kind}s/procedure.md"
                    entry.parent.mkdir(parents=True, exist_ok=True)
                    entry.write_text(
                        f'---\nkind: {kind}\ntitle: "Before --- after"\n'
                        'status: active\nowns:\n  - owned/\n'
                        f'detected: 2026-10-22\n---\n{body}',
                        encoding="utf-8",
                    )
                    completed = subprocess.run(
                        script_command(KNOWLEDGE_SCRIPT, "--strict", "--changed-file", "owned/file"),
                        cwd=root, text=True, capture_output=True, timeout=10,
                    )
                    self.assertEqual(
                        "[knowledge-freshness]" not in completed.stderr, valid,
                        completed.stdout + completed.stderr,
                    )
                    self.assertNotIn("[knowledge-schema]", completed.stderr)
                    entry.unlink()


if __name__ == "__main__":
    unittest.main(verbosity=2)
