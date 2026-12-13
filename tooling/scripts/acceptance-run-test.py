#!/usr/bin/env python3
"""Regression tests for acceptance-run evidence summaries."""

from __future__ import annotations

import contextlib
import importlib.util
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from typing import Any
from unittest import mock

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT))

from tooling.acceptance.core import (
    ArtifactRef,
    CredentialRef,
    EnvironmentContract,
    EvidenceConflict,
    EvidenceManifestInvalid,
    EvidenceStore,
    EphemeralCapabilityBlocked,
    EphemeralCapabilityHandler,
    EphemeralCleanupResult,
    EphemeralGateLaunchContext,
    EphemeralHandlerCleanup,
    EphemeralLaunchCleanupFailed,
    EphemeralLaunchContextInvalid,
    EphemeralLaunchError,
    RuntimeCellLifecycle,
    new_report,
    workspace_id,
)
from tooling.acceptance.core.redaction import redact_artifact_bytes
from tooling.acceptance.provisioners import HomeStationProvisioner


def load_module() -> Any:
    script = Path(__file__).with_name("acceptance-run.py")
    spec = importlib.util.spec_from_file_location("acceptance_run", script)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"failed to load {script}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class AcceptanceRunTest(unittest.TestCase):
    # Runner-level tests exercise orchestration/evidence semantics, not the
    # host readiness probe. The blocking readiness preflight resolves the active
    # machine Profile (machine-dev) and probes its Station, so without this
    # isolation a developer worktree bound to a live Profile makes these
    # hermetic synthetic runs fail before EvidenceStore exists. Real readiness
    # behaviour is covered by tooling/acceptance/tests/test_readiness.py.
    READY_READINESS_REPORT = {
        "artifactKind": "acceptance-readiness",
        "mode": "acceptance",
        "ready": True,
        "blockers": [],
        "checks": [],
        "summary": "synthetic runner tests isolate host readiness",
    }

    def setUp(self) -> None:
        readiness_patcher = mock.patch(
            "tooling.acceptance.core.readiness.evaluate_readiness_many",
            side_effect=lambda *_args, **_kwargs: dict(self.READY_READINESS_REPORT),
        )
        readiness_patcher.start()
        self.addCleanup(readiness_patcher.stop)

    def test_not_ready_readiness_blocks_before_gate_execution(self) -> None:
        # Wiring regression for the blocking readiness preflight: when
        # evaluate_readiness_many reports a blocker, main must exit 2 before
        # EvidenceStore/Gate launch so a host Profile/Station mismatch can never
        # silently run a synthetic or real Gate.
        module = load_module()
        source = {
            "commit": "a" * 40,
            "workspaceDigest": "clean",
            "canonicalWorktreeHash": workspace_id(REPO_ROOT),
        }
        not_ready = {
            "artifactKind": "acceptance-readiness",
            "mode": "acceptance",
            "ready": False,
            "blockers": [{
                "id": "station_commit_match",
                "code": "STATION_COMMIT_MISMATCH",
                "message": "live Station differs",
                "action": "redeploy",
                "evidence": {},
                "severity": "blocker",
            }],
            "checks": [],
            "summary": "readiness not ready: 1 blocker(s)",
        }
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            gate_script = root / "gate.py"
            marker = root / "gate-ran"
            gate_script.write_text(
                "from pathlib import Path\n"
                f"Path({str(marker)!r}).write_text('ran')\n"
            )
            catalog = root / "catalog.json"
            catalog.write_text(json.dumps({"gates": {
                "synthetic-gate": {
                    "argv": [sys.executable, str(gate_script)],
                    "environment": "local", "tier": "ci-cheap",
                    "timeout_seconds": 30,
                }
            }}))
            with (
                mock.patch.dict(os.environ, {
                    "PT_ACCEPTANCE_ARTIFACT_ROOT": str(root / "artifacts"),
                }),
                mock.patch.object(sys, "argv", [
                    "acceptance-run.py", "--gates", str(catalog),
                    "--gate", "synthetic-gate",
                ]),
                mock.patch(
                    "tooling.acceptance.core.source_identity",
                    return_value=source,
                ),
                mock.patch(
                    "tooling.acceptance.core.readiness.evaluate_readiness_many",
                    return_value=not_ready,
                ),
                contextlib.redirect_stdout(io.StringIO()),
                contextlib.redirect_stderr(io.StringIO()),
            ):
                self.assertEqual(module.main(), 2)
            self.assertFalse(marker.exists())

    def test_unbudgeted_stop_on_failure_does_not_execute_downstream(self) -> None:
        module = load_module()
        source = {
            "commit": "a" * 40,
            "workspaceDigest": "clean",
            "canonicalWorktreeHash": workspace_id(REPO_ROOT),
        }
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            first = root / "first.py"
            downstream = root / "downstream.py"
            marker = root / "executed"
            first.write_text("raise SystemExit(1)\n")
            downstream.write_text(
                "from pathlib import Path\n"
                f"Path({str(marker)!r}).write_text('executed')\n"
            )
            catalog = root / "catalog.json"
            catalog.write_text(json.dumps({"gates": {
                gate_id: {
                    "argv": [sys.executable, str(script)],
                    "environment": "local", "tier": "ci-cheap",
                    "timeout_seconds": 30,
                }
                for gate_id, script in (
                    ("synthetic-first", first),
                    ("synthetic-downstream", downstream),
                )
            }}))
            with (
                mock.patch.dict(os.environ, {
                    "PT_ACCEPTANCE_ARTIFACT_ROOT": str(root / "artifacts"),
                }),
                mock.patch.object(sys, "argv", [
                    "acceptance-run.py", "--gates", str(catalog),
                    "--gate", "synthetic-first", "--gate", "synthetic-downstream",
                    "--stop-on-failure",
                ]),
                mock.patch("tooling.acceptance.core.source_identity", return_value=source),
                contextlib.redirect_stdout(io.StringIO()),
            ):
                self.assertEqual(module.main(), 2)
            self.assertFalse(marker.exists())
            store = EvidenceStore(root / "artifacts", worktree=REPO_ROOT)
            aggregate = store.latest("acceptance-run")
            report = store.read_json(ArtifactRef.from_dict(aggregate["artifacts"]["run"]))
            self.assertEqual([item["id"] for item in report["results"]], [
                "synthetic-first", "synthetic-downstream",
            ])
            self.assertEqual(report["results"][0]["status"], "failed")
            self.assertEqual(report["results"][1]["status"], "blocked")
            self.assertNotIn("runManifest", report["results"][1])
            # A default ExecutionBudgetPolicy is always published (PR #54); the
            # stop-on-failure path dispatched only the first Gate.
            self.assertEqual(report["executionBudget"]["dispatchedGateCount"], 1)

    def test_runtime_capability_selection_is_frozen_and_cannot_omit_file_proof(self) -> None:
        module = load_module()
        definition = {
            "argv": ["python3", "synthetic.py"],
            "requiredRuntimeCells": ["desktop-macos-native"],
            "runtimeCellCapabilities": [],
        }
        gate = module.gate_from_definition("synthetic", definition)
        self.assertEqual(gate["runtimeCellCapabilities"], [])
        with self.assertRaisesRegex(SystemExit, "stale or conflicting"):
            module.plan_gate_from_entry(
                {"id": "synthetic", "runtimeCellCapabilities": ["file-chooser"]},
                {"synthetic": definition},
            )
        for value in (None, "file-chooser", ["unknown"], ["file-chooser"] * 2):
            with self.subTest(value=value), self.assertRaises(SystemExit):
                module.gate_from_definition(
                    "synthetic", {**definition, "runtimeCellCapabilities": value},
                )
        with self.assertRaisesRegex(SystemExit, "requires requiredRuntimeCells"):
            module.gate_from_definition(
                "synthetic", {**definition, "requiredRuntimeCells": []},
            )
        lifecycle = mock.Mock()
        lifecycle.ready.return_value.to_dict.return_value = {"nativeAdapter": {}}
        with mock.patch(
            "tooling.acceptance.provisioners.get_runtime_cell_lifecycle",
            return_value=lifecycle,
        ), self.assertRaisesRegex(Exception, "[Ff]ile chooser"):
            module.provision_runtime_cell(
                cell_id="desktop-macos-native", gate_id="synthetic",
                gate_run=mock.Mock(), required_capabilities=("file-chooser",),
            )
        lifecycle.ready.assert_called_once_with(
            "synthetic", artifact_kind="acceptance-binary",
            required_capabilities=("file-chooser",),
        )
        lifecycle.stop.assert_called_once()

    def test_allocates_a_preflight_run_id_without_creating_evidence(self) -> None:
        module = load_module()
        output = io.StringIO()
        with mock.patch.object(
            sys,
            "argv",
            ["acceptance-run.py", "--allocate-run-id"],
        ), contextlib.redirect_stdout(output):
            self.assertEqual(module.main(), 0)

        run_id = json.loads(output.getvalue())["runId"]
        self.assertRegex(
            run_id,
            r"^\d{8}T\d{12}Z-[0-9a-f]{32}$",
        )

    def test_formal_single_gate_uses_the_preallocated_run_id(self) -> None:
        module = load_module()
        run_id = "20260916T120000000000Z-" + ("a" * 32)
        source = {
            "commit": "a" * 40,
            "workspaceDigest": "sha256:source",
            "canonicalWorktreeHash": "workspace-a",
        }
        completed = mock.Mock(returncode=0, stdout="", stderr="")
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            artifact_root = root / "acceptance"
            gates_path = root / "gates.json"
            gates_path.write_text(
                json.dumps(
                    {
                        "gates": {
                            "synthetic-gate": {
                                "command": "synthetic-command",
                                "environment": "local",
                                "tier": "ci-cheap",
                            }
                        }
                    }
                ),
                encoding="utf-8",
            )
            with mock.patch.dict(
                os.environ,
                {"PT_ACCEPTANCE_ARTIFACT_ROOT": str(artifact_root)},
                clear=False,
            ), mock.patch.object(
                sys,
                "argv",
                [
                    "acceptance-run.py",
                    "--gates",
                    str(gates_path),
                    "--gate",
                    "synthetic-gate",
                    "--run-id",
                    run_id,
                ],
            ), mock.patch(
                "tooling.acceptance.core.source_identity",
                return_value=source,
            ), mock.patch("tooling.acceptance.core.GateProcessLauncher") as run:
                run.return_value.run.return_value = completed
                self.assertEqual(module.main(), 0)

            store = EvidenceStore(artifact_root, worktree=REPO_ROOT)
            latest = store.latest("synthetic-gate")

        self.assertEqual(latest["runId"], run_id)
        self.assertEqual(
            run.call_args.kwargs["environment"]["PT_ACCEPTANCE_RUN_ID"],
            run_id,
        )

    def test_preallocated_run_id_rejects_invalid_or_multi_gate_use(self) -> None:
        module = load_module()
        for argv in (
            [
                "acceptance-run.py",
                "--gate",
                "synthetic-gate",
                "--run-id",
                "invalid",
            ],
            [
                "acceptance-run.py",
                "--gate",
                "gate-a",
                "--gate",
                "gate-b",
                "--run-id",
                "20260916T120000000000Z-" + ("b" * 32),
            ],
        ):
            with self.subTest(argv=argv), mock.patch.object(sys, "argv", argv):
                with self.assertRaises(SystemExit):
                    module.main()

    def test_preallocated_run_id_collision_does_not_fall_back(self) -> None:
        module = load_module()
        run_id = "20260916T120000000000Z-" + ("c" * 32)
        source = {
            "commit": "a" * 40,
            "workspaceDigest": "sha256:source",
            "canonicalWorktreeHash": "workspace-a",
        }
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            artifact_root = root / "acceptance"
            store = EvidenceStore(artifact_root, worktree=REPO_ROOT)
            existing = store.begin_run(
                "synthetic-gate",
                source=source,
                run_id=run_id,
            )
            existing.close()
            gates_path = root / "gates.json"
            gates_path.write_text(
                json.dumps(
                    {
                        "gates": {
                            "synthetic-gate": {
                                "command": "synthetic-command",
                                "environment": "local",
                                "tier": "ci-cheap",
                            }
                        }
                    }
                ),
                encoding="utf-8",
            )
            with mock.patch.dict(
                os.environ,
                {"PT_ACCEPTANCE_ARTIFACT_ROOT": str(artifact_root)},
                clear=False,
            ), mock.patch.object(
                sys,
                "argv",
                [
                    "acceptance-run.py",
                    "--gates",
                    str(gates_path),
                    "--gate",
                    "synthetic-gate",
                    "--run-id",
                    run_id,
                ],
            ), mock.patch(
                "tooling.acceptance.core.source_identity",
                return_value=source,
            ), mock.patch.object(
                module.subprocess,
                "run",
            ) as run:
                self.assertEqual(module.main(), 1)

            gate_dir = store.workspace_dir / "synthetic-gate"
            run_directories = [
                child.name for child in gate_dir.iterdir() if child.is_dir()
            ]

        run.assert_not_called()
        self.assertEqual(run_directories, [run_id])

    def test_development_policy_writes_manifests_without_latest(self) -> None:
        module = load_module()
        source = {
            "commit": "a" * 40,
            "workspaceDigest": "sha256:source",
            "canonicalWorktreeHash": "workspace-a",
        }
        completed = mock.Mock(returncode=0, stdout="journey passed\n", stderr="")
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            gates_path = root / "gates.json"
            gates_path.write_text(
                json.dumps(
                    {
                        "gates": {
                            "synthetic-gate": {
                                "command": "synthetic-command",
                                "environment": "local",
                                "tier": "ci-cheap",
                            }
                        }
                    }
                ),
                encoding="utf-8",
            )
            with mock.patch.dict(
                os.environ,
                {
                    "HOME": str(root / "home"),
                    "PT_ACCEPTANCE_ARTIFACT_ROOT": str(root / "formal"),
                },
                clear=False,
            ), mock.patch.object(
                sys,
                "argv",
                [
                    "acceptance-run.py",
                    "--gates",
                    str(gates_path),
                    "--gate",
                    "synthetic-gate",
                    "--execution-policy",
                    "development",
                    "--work-item",
                    "dwf-test",
                ],
            ), mock.patch(
                "tooling.acceptance.core.source_identity",
                return_value=source,
            ), mock.patch("tooling.acceptance.core.GateProcessLauncher") as launcher:
                launcher.return_value.run.return_value = completed
                self.assertEqual(module.main(), 0)

            development_root = (
                root
                / "home"
                / ".peers-touch"
                / "dev"
                / "workspaces"
                / workspace_id(REPO_ROOT)
                / "workflow"
                / "dwf-test"
                / "artifacts"
            )
            result_paths = list(
                development_root.rglob("development/result.json")
            )
            reports = list(development_root.rglob("reports/run.json"))
            manifests = list(development_root.rglob("manifest.json"))
            latest = list(development_root.rglob("latest*.json"))
            self.assertEqual(len(result_paths), 1)
            self.assertEqual(len(reports), 1)
            self.assertEqual(len(manifests), 2)
            self.assertEqual(latest, [])
            result = json.loads(result_paths[0].read_text(encoding="utf-8"))

        self.assertEqual(result["verificationClass"], "SOURCE_CHECK")
        self.assertEqual(result["artifactKind"], "development-source-result")
        self.assertEqual(result["proofStatus"], "NOT_APPLICABLE")

    def test_station_profiles_are_explicit_runtime_bindings(self) -> None:
        module = load_module()

        self.assertEqual(
            module.parse_station_profile_bindings(
                [
                    "station-primary=sixwin-primary",
                    "station-secondary=sixwin-secondary",
                ]
            ),
            {
                "station-primary": "sixwin-primary",
                "station-secondary": "sixwin-secondary",
            },
        )

    def test_station_profile_binding_rejects_missing_or_duplicate_values(
        self,
    ) -> None:
        module = load_module()

        for values in (
            ["sixwin"],
            ["station-primary="],
            ["=sixwin"],
            ["station-primary=sixwin", "station-primary=other"],
        ):
            with self.subTest(values=values), self.assertRaises(SystemExit):
                module.parse_station_profile_bindings(values)

    def test_service_profiles_are_explicit_runtime_bindings(self) -> None:
        module = load_module()

        self.assertEqual(
            module.parse_service_profile_bindings(["relay=one"]),
            {"relay": "one"},
        )
        for values in (
            ["relay"],
            ["relay="],
            ["=one"],
            ["relay=one", "relay=two"],
        ):
            with self.subTest(values=values), self.assertRaises(SystemExit):
                module.parse_service_profile_bindings(values)

    def test_runtime_cells_are_bound_per_gate(self) -> None:
        module = load_module()

        self.assertEqual(
            module.parse_runtime_cell_bindings(
                [
                    "chat-native-two-client-e2e=desktop-macos-native",
                    "NCP-G03=desktop-windows-native",
                ]
            ),
            {
                "chat-native-two-client-e2e": "desktop-macos-native",
                "NCP-G03": "desktop-windows-native",
            },
        )
        for values in (
            ["desktop-macos-native"],
            ["chat-native-two-client-e2e="],
            ["=desktop-macos-native"],
            [
                "chat-native-two-client-e2e=desktop-macos-native",
                "chat-native-two-client-e2e=desktop-linux-native",
            ],
        ):
            with self.subTest(values=values), self.assertRaises(SystemExit):
                module.parse_runtime_cell_bindings(values)

    def test_current_result_projection_is_bounded_to_proof_fields(self) -> None:
        module = load_module()
        envelope = module.current_result_proof_envelope(
            {"commit": "abc", "workspaceDigest": "clean"},
            [
                {
                    "id": "gate-a",
                    "artifactKind": "development-functional-result",
                    "status": "passed",
                    "completionStatus": "DONE",
                    "proofStatus": "NOT_APPLICABLE",
                    "cleanupStatus": "passed",
                    "verificationClass": "FUNCTIONAL_CHECK",
                    "developmentRunId": "run-a",
                    "runManifest": {"path": "manifest.json"},
                    "developmentManifest": {"path": "development-manifest.json"},
                    "developmentArtifact": {"path": "development-result.json"},
                    "secretScan": {"status": "passed"},
                    "largeProductReport": "x" * 2_000_000,
                }
            ],
        )

        self.assertEqual(
            envelope,
            {
                "source": {
                    "commit": "abc",
                    "workspaceDigest": "clean",
                },
                "results": [
                    {
                        "id": "gate-a",
                        "artifactKind": "development-functional-result",
                        "status": "passed",
                        "completionStatus": "DONE",
                        "proofStatus": "NOT_APPLICABLE",
                        "cleanupStatus": "passed",
                        "verificationClass": "FUNCTIONAL_CHECK",
                        "developmentRunId": "run-a",
                        "runManifest": {"path": "manifest.json"},
                        "developmentManifest": {"path": "development-manifest.json"},
                        "developmentArtifact": {"path": "development-result.json"},
                        "secretScan": {"status": "passed"},
                    }
                ],
            },
        )
        self.assertLess(len(json.dumps(envelope)), 1000)

    def test_environment_provisioner_receives_only_its_profile_bindings(
        self,
    ) -> None:
        module = load_module()
        resolved = object()

        with mock.patch(
            "tooling.acceptance.provisioners.get_provisioner",
            return_value=resolved,
        ) as get_provisioner:
            self.assertIs(
                module.environment_provisioner(
                    "home-station",
                    station_profiles={
                        "station-four": "four",
                        "station-five": "fiveArm",
                    },
                    service_profiles={"relay": "one"},
                ),
                resolved,
            )

        contract = get_provisioner.call_args.args[0]
        self.assertEqual(contract.id, "home-station")
        self.assertEqual(
            get_provisioner.call_args.kwargs,
            {
                "station_profiles": {},
                "service_profiles": {"relay": "one"},
            },
        )

    def test_environment_provisioner_keeps_matching_profile_bindings(
        self,
    ) -> None:
        module = load_module()
        resolved = object()

        with mock.patch(
            "tooling.acceptance.provisioners.get_provisioner",
            return_value=resolved,
        ) as get_provisioner:
            self.assertIs(
                module.environment_provisioner(
                    "native-tauri-embedded-webdriver",
                    station_profiles={
                        "station-four": "chat-native-four",
                        "station-five": "chat-native-disposable",
                        "unrelated-station": "ignored",
                    },
                    service_profiles={"relay": "ignored"},
                ),
                resolved,
            )

        contract = get_provisioner.call_args.args[0]
        self.assertEqual(contract.id, "native-tauri-embedded-webdriver")
        self.assertEqual(
            get_provisioner.call_args.kwargs,
            {
                "station_profiles": {
                    "station-four": "chat-native-four",
                    "station-five": "chat-native-disposable",
                },
                "service_profiles": {},
            },
        )

    def test_load_plan_uses_the_current_python_interpreter(self) -> None:
        module = load_module()
        store = mock.Mock()
        store.root = Path("synthetic-artifacts")

        def project_plan(command: list[str], **_: Any) -> subprocess.CompletedProcess[str]:
            output = Path(command[command.index("--output") + 1])
            output.write_text(
                json.dumps(
                    {
                        "execution": {
                            "formalPlan": "plans/active/plan.md",
                        },
                        "gates": [],
                    }
                ),
                encoding="utf-8",
            )
            return subprocess.CompletedProcess(command, 0, "", "")

        with mock.patch.object(
            module.subprocess,
            "run",
            side_effect=project_plan,
        ) as run:
            plan, source = module.load_plan(
                None, store, execution_plan_path=Path("plans/active/plan.md"),
            )

        self.assertEqual(run.call_args.args[0][0], sys.executable)
        self.assertNotIn("--active-plan", run.call_args.args[0])
        self.assertIn("--execution-plan", run.call_args.args[0])
        self.assertEqual(plan["gates"], [])
        self.assertEqual(source, "plans/active/plan.md")

    def test_default_plan_projection_uses_the_real_current_cli(self) -> None:
        module = load_module()
        store = mock.Mock(root=Path(tempfile.gettempdir()))
        original_run = subprocess.run

        def project_plan(command: list[str], **kwargs: Any) -> subprocess.CompletedProcess[str]:
            return original_run(
                [*command, "--changed-file", "docs/unmapped-runner-test.md"],
                **kwargs,
            )

        with mock.patch.object(module.subprocess, "run", side_effect=project_plan):
            plan, source = module.load_plan(None, store)

        self.assertEqual(plan["selected_gates"], [])
        self.assertEqual(source, {"artifactKind": "acceptance-diff-selection", "range": "HEAD"})

    def test_broad_plan_modes_require_explicit_execution_plan(self) -> None:
        module = load_module()
        for mode in ("completion", "full"):
            with self.subTest(mode=mode), mock.patch.object(module.subprocess, "run") as run:
                with self.assertRaisesRegex(SystemExit, "explicit --execution-plan"):
                    module.load_plan(None, mock.Mock(), execution_mode=mode)
                run.assert_not_called()

    def test_source_identity_drift_preserves_aggregate_baseline(self) -> None:
        module = load_module()
        expected = {
            "commit": "a" * 40,
            "workspaceDigest": "clean",
            "canonicalWorktreeHash": "workspace-a",
        }

        self.assertIsNone(module.source_identity_drift(expected, dict(expected)))
        observed = {
            **expected,
            "workspaceDigest": "sha256:dirty",
        }
        self.assertEqual(
            module.source_identity_drift(expected, observed),
            {
                "expected": expected,
                "observed": observed,
            },
        )

    def test_main_skips_gate_when_source_drift_exists_at_gate_start(self) -> None:
        module = load_module()
        expected = {
            "commit": "a" * 40,
            "workspaceDigest": "clean",
            "canonicalWorktreeHash": "workspace-a",
        }
        observed = {
            **expected,
            "workspaceDigest": "sha256:dirty",
        }
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            artifact_root = root / "artifacts"
            gates_path = root / "gates.json"
            gates_path.write_text(
                json.dumps(
                    {
                        "gates": {
                            "synthetic-gate": {
                                "command": "synthetic-command",
                                "environment": "local",
                                "tier": "ci-cheap",
                            }
                        }
                    }
                ),
                encoding="utf-8",
            )
            plan_path = root / "plan.json"
            plan_path.write_text(
                json.dumps({"selected_gates": ["synthetic-gate"]}),
                encoding="utf-8",
            )
            run_gate = mock.Mock()
            with mock.patch.dict(
                os.environ,
                {"PT_ACCEPTANCE_ARTIFACT_ROOT": str(artifact_root)},
                clear=False,
            ), mock.patch.object(
                sys,
                "argv",
                [
                    "acceptance-run.py",
                    "--plan",
                    str(plan_path),
                    "--gates",
                    str(gates_path),
                    "--gate",
                    "synthetic-gate",
                ],
            ), mock.patch(
                "tooling.acceptance.core.source_identity",
                side_effect=(expected, observed, expected),
            ), mock.patch.object(
                module.subprocess,
                "run",
                run_gate,
            ):
                exit_code = module.main()

            store = EvidenceStore(artifact_root, worktree=REPO_ROOT)
            latest = store.latest("synthetic-gate")
            aggregate = store.latest("acceptance-run")
            aggregate_report = store.read_json(
                ArtifactRef.from_dict(aggregate["artifacts"]["run"])
            )

        self.assertEqual(exit_code, 1)
        run_gate.assert_not_called()
        self.assertEqual(latest["result"]["status"], "failed")
        self.assertEqual(latest["result"]["sourceDrift"]["expected"], expected)
        self.assertEqual(latest["result"]["sourceDrift"]["observed"], observed)
        self.assertEqual(aggregate_report["source"], expected)

    def test_main_fails_gate_when_source_drifts_during_execution(self) -> None:
        module = load_module()
        expected = {
            "commit": "a" * 40,
            "workspaceDigest": "clean",
            "canonicalWorktreeHash": "workspace-a",
        }
        observed = {
            **expected,
            "workspaceDigest": "sha256:dirty",
        }
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            artifact_root = root / "artifacts"
            gates_path = root / "gates.json"
            gates_path.write_text(
                json.dumps(
                    {
                        "gates": {
                            "synthetic-gate": {
                                "command": "synthetic-command",
                                "environment": "local",
                                "tier": "ci-cheap",
                            }
                        }
                    }
                ),
                encoding="utf-8",
            )
            plan_path = root / "plan.json"
            plan_path.write_text(
                json.dumps({"selected_gates": ["synthetic-gate"]}),
                encoding="utf-8",
            )
            completed = mock.Mock(
                returncode=0,
                stdout="gate passed\n",
                stderr="",
            )
            with mock.patch.dict(
                os.environ,
                {"PT_ACCEPTANCE_ARTIFACT_ROOT": str(artifact_root)},
                clear=False,
            ), mock.patch.object(
                sys,
                "argv",
                [
                    "acceptance-run.py",
                    "--plan",
                    str(plan_path),
                    "--gates",
                    str(gates_path),
                    "--gate",
                    "synthetic-gate",
                ],
            ), mock.patch(
                "tooling.acceptance.core.source_identity",
                side_effect=(expected, expected, observed),
            ), mock.patch("tooling.acceptance.core.GateProcessLauncher") as run:
                run.return_value.run.return_value = completed
                exit_code = module.main()

            store = EvidenceStore(artifact_root, worktree=REPO_ROOT)
            latest = store.latest("synthetic-gate")
            log = store.resolve(
                ArtifactRef.from_dict(latest["result"]["log"])
            ).read_text(encoding="utf-8")

        self.assertEqual(exit_code, 1)
        self.assertEqual(latest["result"]["status"], "failed")
        self.assertEqual(latest["result"]["sourceDrift"]["expected"], expected)
        self.assertEqual(latest["result"]["sourceDrift"]["observed"], observed)
        self.assertIn("source drifted during aggregate execution", log)
        gate_call = run.return_value.run.call_args
        self.assertEqual(gate_call.args[0].argv, ("sh", "-c", "synthetic-command"))
        self.assertTrue(callable(gate_call.kwargs["work_scope"]))
        self.assertTrue(callable(gate_call.kwargs["cleanup_scope"]))

    def test_budget_source_drift_stops_before_downstream_mutation(self) -> None:
        expected = {
            "commit": "a" * 40,
            "workspaceDigest": "clean",
            "canonicalWorktreeHash": "workspace-a",
        }
        observed = {**expected, "workspaceDigest": "sha256:changed"}
        for drift_before_gate in (True, False):
            with self.subTest(drift_before_gate=drift_before_gate):
                module = load_module()
                with tempfile.TemporaryDirectory() as temporary:
                    root = Path(temporary)
                    first_marker = root / "first-command"
                    downstream_marker = root / "downstream-command"
                    catalog = root / "catalog.json"
                    policy = root / "budget.json"
                    catalog.write_text(json.dumps({"gates": {
                        gate_id: {
                            "argv": [
                                sys.executable, "-c",
                                f"from pathlib import Path;Path({str(marker)!r}).touch()",
                            ],
                            "environment": "local",
                            "tier": "ci-cheap",
                            "timeout_seconds": 10,
                        }
                        for gate_id, marker in (
                            ("synthetic-first", first_marker),
                            ("synthetic-downstream", downstream_marker),
                        )
                    }}))
                    policy.write_text(json.dumps({
                        "requestSeconds": 30, "planningSeconds": 5,
                        "lifecycle": {
                            "cleanupSeconds": 2,
                            "publishSeconds": 5,
                        },
                        "gates": {},
                    }))
                    source_reads = 0

                    def current_source(_: Path) -> dict[str, str]:
                        nonlocal source_reads
                        source_reads += 1
                        if source_reads <= 2:
                            return expected
                        if drift_before_gate or first_marker.exists():
                            return observed
                        return expected

                    artifact_root = root / "evidence"
                    with mock.patch.dict(os.environ, {
                        "PT_ACCEPTANCE_ARTIFACT_ROOT": str(artifact_root),
                    }), mock.patch.object(sys, "argv", [
                        "acceptance-run.py", "--gates", str(catalog),
                        "--gate", "synthetic-first",
                        "--gate", "synthetic-downstream",
                        "--execution-budget", str(policy),
                    ]), mock.patch(
                        "tooling.acceptance.core.source_identity",
                        side_effect=current_source,
                    ), contextlib.redirect_stdout(io.StringIO()):
                        exit_code = module.main()

                    store = EvidenceStore(artifact_root, worktree=REPO_ROOT)
                    aggregate = store.latest("acceptance-run")
                    report = store.read_json(
                        ArtifactRef.from_dict(aggregate["artifacts"]["run"])
                    )
                    self.assertEqual(exit_code, 2)
                    self.assertEqual(first_marker.exists(), not drift_before_gate)
                    self.assertFalse(downstream_marker.exists())
                    self.assertEqual(report["source"], expected)
                    stop = report["executionBudget"]["stop"]
                    self.assertEqual(stop["reason"], "SOURCE_IDENTITY_STOP")
                    self.assertEqual(stop["sourceDrift"]["observed"], observed)
                    self.assertEqual(report["executionBudget"]["dispatchedGateCount"], 1)
                    self.assertEqual(
                        report["results"][0]["cleanupStatus"],
                        "not-required" if drift_before_gate else "passed",
                    )
                    self.assertEqual(report["results"][1]["duration_seconds"], 0)
                    self.assertEqual(report["results"][1]["proofStatus"], "UNPROVEN")

    def test_core_exports_generic_runner_contracts(self) -> None:
        self.assertTrue(
            issubclass(EphemeralLaunchCleanupFailed, EphemeralLaunchError)
        )
        self.assertTrue(hasattr(RuntimeCellLifecycle, "stop"))

    def test_run_environment_projects_and_restores_runtime_cell(self) -> None:
        module = load_module()
        keys = {
            "PT_ACCEPTANCE_ARTIFACT_ROOT": "/tmp/artifacts",
            "PT_ACCEPTANCE_WORKSPACE_ID": "workspace",
            "PT_ACCEPTANCE_GATE_ID": "synthetic-gate",
            "PT_ACCEPTANCE_RUN_ID": "synthetic-run",
            "PT_ACCEPTANCE_RUNTIME_CELL": "desktop-linux-native",
        }
        with mock.patch.dict(os.environ, {}, clear=True):
            with module.run_environment(keys):
                self.assertEqual(
                    os.environ["PT_ACCEPTANCE_RUNTIME_CELL"],
                    "desktop-linux-native",
                )
            self.assertNotIn("PT_ACCEPTANCE_RUNTIME_CELL", os.environ)

    def test_context_gate_environment_excludes_parent_secrets(self) -> None:
        module = load_module()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            worktree = root / "repo"
            worktree.mkdir()
            store = EvidenceStore(root / "artifacts", worktree=worktree)
            run = store.begin_run("synthetic-context-gate", source={})
            try:
                run.configure_redaction(("resolved-secret",))
                environment = module.context_gate_subprocess_environment(
                    run,
                    {
                        "PATH": "/usr/bin",
                        "LANG": "en_US.UTF-8",
                        "HOME": "/private/parent-home",
                        "SYNTHETIC_SECRET": "resolved-secret",
                        "PT_MOBILE_RESOURCE_LEASE_AUTH_KEY": "ab" * 32,
                        "PT_ACCEPTANCE_REDACTION_VALUES": json.dumps(
                            ["resolved-secret"]
                        ),
                    },
                )
            finally:
                run.close()

        self.assertEqual(environment["PATH"], "/usr/bin")
        self.assertEqual(environment["LANG"], "en_US.UTF-8")
        self.assertEqual(
            environment["PT_ACCEPTANCE_GATE_ID"],
            "synthetic-context-gate",
        )
        self.assertNotIn("HOME", environment)
        self.assertNotIn("SYNTHETIC_SECRET", environment)
        self.assertNotIn("PT_MOBILE_RESOURCE_LEASE_AUTH_KEY", environment)
        self.assertNotIn("PT_ACCEPTANCE_REDACTION_VALUES", environment)
        self.assertNotIn("resolved-secret", json.dumps(environment))

    def test_provision_runtime_cell_persists_current_run_manifest(
        self,
    ) -> None:
        module = load_module()
        lifecycle = mock.Mock()
        manifest = mock.Mock()
        manifest.to_dict.return_value = {
            "artifactKind": "acceptance-runtime-cell-manifest",
            "cellId": "desktop-linux-native",
            "gateId": "synthetic-gate",
            "nativeAdapter": {
                "inputMode": "exclusive-native-input",
                "inputIsolated": True, "executionPolicy": "acceptance",
                "operatorAuthorizationRef": "",
            },
            "state": "LEASED",
        }
        lifecycle.ready.return_value = manifest
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            worktree = root / "repo"
            worktree.mkdir()
            store = EvidenceStore(root / "artifacts", worktree=worktree)
            run = store.begin_run("synthetic-gate", source={})
            with mock.patch(
                "tooling.acceptance.provisioners."
                "get_runtime_cell_lifecycle",
                return_value=lifecycle,
            ):
                resolved, payload, path = module.provision_runtime_cell(
                    cell_id="desktop-linux-native",
                    gate_id="synthetic-gate",
                    gate_run=run,
                    artifact_kind="installed-appimage",
                )
            stored_manifest = json.loads(path.read_text(encoding="utf-8"))
            run.close()

        self.assertIs(resolved, lifecycle)
        lifecycle.ready.assert_called_once_with(
            "synthetic-gate",
            artifact_kind="installed-appimage",
        )
        lifecycle.stop.assert_not_called()
        self.assertEqual(payload["cellId"], "desktop-linux-native")
        self.assertEqual(
            payload["_manifest_ref"]["path"],
            "runtime/runtime-cell-manifest.json",
        )
        self.assertEqual(
            stored_manifest["state"],
            "LEASED",
        )

    def test_provision_runtime_cell_cleans_up_after_manifest_write_failure(
        self,
    ) -> None:
        module = load_module()
        lifecycle = mock.Mock()
        manifest = mock.Mock()
        manifest.to_dict.return_value = {"state": "LEASED"}
        lifecycle.ready.return_value = manifest
        gate_run = mock.Mock()
        gate_run.write_json.side_effect = RuntimeError("artifact write failed")
        with mock.patch(
            "tooling.acceptance.provisioners.get_runtime_cell_lifecycle",
            return_value=lifecycle,
        ), self.assertRaisesRegex(RuntimeError, "artifact write failed"):
            module.provision_runtime_cell(
                cell_id="desktop-linux-native",
                gate_id="synthetic-gate",
                gate_run=gate_run,
            )

        lifecycle.stop.assert_called_once_with()

    def test_runtime_cell_projects_its_input_mode_to_gate_process(self) -> None:
        module = load_module()

        self.assertEqual(
            module.runtime_cell_subprocess_environment(
                {
                    "nativeAdapter": {
                        "inputMode": "exclusive-native-input",
                        "inputIsolated": True, "executionPolicy": "acceptance",
                        "operatorAuthorizationRef": "",
                    }
                }
            ),
            {
                "PT_ACCEPTANCE_DESKTOP_INPUT_MODE": (
                    "exclusive-native-input"
                ),
                "PT_ACCEPTANCE_DESKTOP_INPUT_ISOLATION": (
                    "isolated-gui-session"
                ),
                "PT_ACCEPTANCE_EXECUTION_POLICY": "acceptance",
                "PT_ACCEPTANCE_DESKTOP_OPERATOR_AUTHORIZATION": "",
                "PT_ACCEPTANCE_DESKTOP_CONSOLE_LEASE_REF": "null",
            },
        )
        self.assertEqual(
            module.runtime_cell_subprocess_environment(
                {
                    "nativeAdapter": {
                        "inputMode": "semantic-nonintrusive",
                        "inputIsolated": False, "executionPolicy": "acceptance",
                        "operatorAuthorizationRef": "",
                    }
                }
            ),
            {
                "PT_ACCEPTANCE_DESKTOP_INPUT_MODE": (
                    "semantic-nonintrusive"
                ),
                "PT_ACCEPTANCE_DESKTOP_INPUT_ISOLATION": (
                    "shared-user-session"
                ),
                "PT_ACCEPTANCE_EXECUTION_POLICY": "acceptance",
                "PT_ACCEPTANCE_DESKTOP_OPERATOR_AUTHORIZATION": "",
                "PT_ACCEPTANCE_DESKTOP_CONSOLE_LEASE_REF": "null",
            },
        )
        with self.assertRaisesRegex(RuntimeError, "incomplete native input identity"):
            module.runtime_cell_subprocess_environment(
                {"nativeAdapter": {"inputMode": "unknown"}}
            )

    def test_shared_input_identity_retains_authorization_and_current_console(self) -> None:
        from tooling.acceptance.core.lease import NativeConsoleLease
        import time
        module = load_module()
        with NativeConsoleLease("runner-input-test", time.time() + 30) as lease:
            manifest = {"nativeAdapter": {
                "inputMode": "exclusive-native-input", "inputIsolated": False,
                "executionPolicy": "development", "operatorAuthorizationRef": "user:console-test",
                "consoleLeaseRef": lease.reference,
            }}
            projected = module.runtime_cell_subprocess_environment(manifest, execution_policy="development")
            self.assertEqual(projected["PT_ACCEPTANCE_DESKTOP_INPUT_ISOLATION"], "shared-user-session")
            self.assertEqual(projected["PT_ACCEPTANCE_DESKTOP_OPERATOR_AUTHORIZATION"], "user:console-test")
            with self.assertRaisesRegex(RuntimeError, "differs from the original Runner"):
                module.runtime_cell_subprocess_environment(manifest, execution_policy="acceptance")
        with self.assertRaisesRegex(RuntimeError, "no longer held"):
            module.runtime_cell_subprocess_environment(manifest, execution_policy="development")

    def test_main_orders_environment_cell_gate_and_reverse_cleanup(
        self,
    ) -> None:
        module = load_module()
        events: list[str] = []

        class EnvironmentProvisioner:
            resolved_credential_values = ("resolved-secret",)
            remote_source_environment: dict[str, str] = {}
            remote_source_context = staticmethod(contextlib.nullcontext)

            def bind_evidence_run(self, run: object) -> None:
                self.evidence_run = run
                events.append("evidence-run-bound")

            def prepare_fixture_authority(self, **_kwargs) -> dict[str, str]:
                return {}

            def prepare_credentials(
                self,
            ) -> tuple[tuple[str, ...], dict[str, str]]:
                events.append("credentials-ready")
                return (
                    ("env:SYNTHETIC_SECRET",),
                    {"synthetic": "resolved-secret"},
                )

            def cleanup(self) -> tuple[str, ...]:
                events.append("environment-cleanup")
                return ("environment",)

        class CellLifecycle:
            def stop(self) -> dict[str, str]:
                events.append("cell-stop")
                return {"state": "CLEANED"}

        environment_provisioner = EnvironmentProvisioner()
        cell_lifecycle = CellLifecycle()

        def provision_environment(*_args, **_kwargs):
            redaction_values = json.loads(
                os.environ["PT_ACCEPTANCE_REDACTION_VALUES"]
            )
            self.assertEqual(redaction_values, ["resolved-secret"])
            events.append("environment-ready")
            return (
                environment_provisioner,
                {"state": "FIXTURE_READY", "runId": "environment-run"},
                None,
            )

        def provision_runtime_cell(**_kwargs):
            events.append("cell-ready")
            return (
                cell_lifecycle,
                {
                    "artifactKind": "acceptance-runtime-cell-manifest",
                    "cellId": "desktop-linux-native",
                    "gateId": "synthetic-native-gate",
                    "nativeAdapter": {
                        "inputMode": "exclusive-native-input",
                        "inputIsolated": True, "executionPolicy": "acceptance",
                        "operatorAuthorizationRef": "",
                    },
                    "state": "LEASED",
                },
                None,
            )

        def run_gate(launcher, *_args, **_kwargs):
            environment = launcher._environment
            self.assertEqual(
                json.loads(
                    environment[module.AGGREGATE_SOURCE_ENV]
                ),
                {"commit": "abc123", "workspaceDigest": "clean"},
            )
            self.assertEqual(
                environment["PT_ACCEPTANCE_DESKTOP_INPUT_MODE"],
                "exclusive-native-input",
            )
            self.assertEqual(
                environment["PT_ACCEPTANCE_DESKTOP_INPUT_ISOLATION"],
                "isolated-gui-session",
            )
            events.append("gate")
            return mock.Mock(stdout="", stderr="", returncode=1)

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            gates_path = root / "gates.json"
            gates_path.write_text(
                json.dumps(
                    {
                        "gates": {
                            "synthetic-native-gate": {
                                "command": "synthetic-command",
                                "environment": "synthetic-environment",
                                "provisioner": "synthetic-environment",
                                "requiredRuntimeCells": [
                                    "desktop-linux-native"
                                ],
                                "tier": "env-evidence",
                            }
                        }
                    }
                ),
                encoding="utf-8",
            )
            plan_path = root / "plan.json"
            plan_path.write_text(
                json.dumps({"selected_gates": ["synthetic-native-gate"]}),
                encoding="utf-8",
            )
            with mock.patch.dict(
                os.environ,
                {"PT_ACCEPTANCE_ARTIFACT_ROOT": str(root / "artifacts")},
                clear=False,
            ), mock.patch.object(
                sys,
                "argv",
                [
                    "acceptance-run.py",
                    "--plan",
                    str(plan_path),
                    "--gates",
                    str(gates_path),
                    "--gate",
                    "synthetic-native-gate",
                    "--runtime-cell",
                    "desktop-linux-native",
                ],
            ), mock.patch(
                "tooling.acceptance.core.source_identity",
                return_value={"commit": "abc123", "workspaceDigest": "clean"},
            ), mock.patch.object(
                module,
                "environment_provisioner",
                return_value=environment_provisioner,
            ), mock.patch.object(
                module,
                "provision_environment",
                side_effect=provision_environment,
            ), mock.patch.object(
                module,
                "provision_runtime_cell",
                side_effect=provision_runtime_cell,
            ), mock.patch("tooling.acceptance.core.GateProcessLauncher.run",
                          autospec=True, side_effect=run_gate):
                exit_code = module.main()

        self.assertEqual(exit_code, 1)
        self.assertEqual(
            events,
            [
                "evidence-run-bound",
                "credentials-ready",
                "environment-ready",
                "cell-ready",
                "gate",
                "cell-stop",
                "environment-cleanup",
            ],
        )

    def test_main_quiesces_context_before_resources_and_closes_after(
        self,
    ) -> None:
        module = load_module()
        events: list[str] = []

        class SyntheticHandler(EphemeralCapabilityHandler):
            @property
            def allowed_operations(self) -> tuple[str, ...]:
                return ("echo",)

            @property
            def sensitive_values(self) -> tuple[str, ...]:
                return ()

            def invoke(
                self,
                operation: str,
                payload: dict[str, object],
                *,
                deadline_monotonic: float,
                cancellation: threading.Event,
            ) -> dict[str, object]:
                return {"ok": True}

            def project_response(
                self,
                operation: str,
                response: dict[str, object],
            ) -> dict[str, object]:
                return dict(response)

            def quarantine(
                self,
                reason: str,
                *,
                deadline_monotonic: float,
            ) -> bool:
                events.append("handler-quarantine")
                return True

            def close(self) -> EphemeralHandlerCleanup:
                events.append("handler-close")
                return EphemeralHandlerCleanup(
                    closed=True,
                    secrets_zeroized=True,
                )

        class RecordingContext(EphemeralGateLaunchContext):
            def quiesce(self) -> None:
                events.append("context-quiesce")
                super().quiesce()

            def close(self):
                events.append("context-close")
                return super().close()

        class EnvironmentProvisioner:
            environment_id = "synthetic-environment"
            resolved_credential_values: tuple[str, ...] = ()
            remote_source_environment: dict[str, str] = {}
            remote_source_context = staticmethod(contextlib.nullcontext)

            def bind_evidence_run(self, run: object) -> None:
                self.evidence_run = run
                events.append("evidence-run-bound")

            def prepare_fixture_authority(self, **_kwargs) -> dict[str, str]:
                return {}

            def prepare_credentials(
                self,
            ) -> tuple[tuple[str, ...], dict[str, str]]:
                events.append("credentials-ready")
                return (), {}

            def create_gate_launch_context(self, **_kwargs):
                events.append("context-create")
                context = RecordingContext(
                    required_capabilities=("synthetic.echo",),
                )
                context.register_capability(
                    "synthetic.echo",
                    SyntheticHandler(),
                )
                return context

            def cleanup(self) -> tuple[str, ...]:
                events.append("environment-cleanup")
                return ("environment",)

        class CellLifecycle:
            def stop(self) -> dict[str, str]:
                events.append("cell-stop")
                return {"state": "CLEANED"}

        environment_provisioner = EnvironmentProvisioner()

        def provision_environment(*_args, **_kwargs):
            events.append("environment-ready")
            return (
                environment_provisioner,
                {
                    "state": "FIXTURE_READY",
                    "runId": "provisioning-run",
                },
                None,
            )

        def provision_runtime_cell(**_kwargs):
            events.append("cell-ready")
            return (
                CellLifecycle(),
                {
                    "artifactKind": "acceptance-runtime-cell-manifest",
                    "cellId": "desktop-linux-native",
                    "gateId": "synthetic-context-gate",
                    "nativeAdapter": {
                        "inputMode": "exclusive-native-input",
                        "inputIsolated": True, "executionPolicy": "acceptance",
                        "operatorAuthorizationRef": "",
                    },
                    "state": "LEASED",
                },
                None,
            )

        def run_gate(spec, binding, *, capture_output=None, **_scopes):
            events.append("gate")
            binding.close_parent_copy()
            if capture_output is not None:
                capture_output("", "")
            return subprocess.CompletedProcess(
                args=spec.argv,
                returncode=0,
                stdout="",
                stderr="",
            )

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            gates_path = root / "gates.json"
            gates_path.write_text(
                json.dumps(
                    {
                        "gates": {
                            "synthetic-context-gate": {
                                "argv": ["python3", "-c", "pass"],
                                "ephemeralCapabilities": ["synthetic.echo"],
                                "environment": "synthetic-environment",
                                "provisioner": "synthetic-environment",
                                "requiredRuntimeCells": [
                                    "desktop-linux-native"
                                ],
                                "tier": "env-evidence",
                            }
                        }
                    }
                ),
                encoding="utf-8",
            )
            plan_path = root / "plan.json"
            plan_path.write_text(
                json.dumps({"selected_gates": ["synthetic-context-gate"]}),
                encoding="utf-8",
            )
            with mock.patch.dict(
                os.environ,
                {"PT_ACCEPTANCE_ARTIFACT_ROOT": str(root / "artifacts")},
                clear=False,
            ), mock.patch.object(
                sys,
                "argv",
                [
                    "acceptance-run.py",
                    "--plan",
                    str(plan_path),
                    "--gates",
                    str(gates_path),
                    "--gate",
                    "synthetic-context-gate",
                    "--runtime-cell",
                    "desktop-linux-native",
                ],
            ), mock.patch(
                "tooling.acceptance.core.source_identity",
                return_value={"commit": "abc123", "workspaceDigest": "clean"},
            ), mock.patch.object(
                module,
                "environment_provisioner",
                return_value=environment_provisioner,
            ), mock.patch.object(
                module,
                "provision_environment",
                side_effect=provision_environment,
            ), mock.patch.object(
                module,
                "provision_runtime_cell",
                side_effect=provision_runtime_cell,
            ), mock.patch(
                "tooling.acceptance.core.GateProcessLauncher",
            ) as launcher:
                launcher.return_value.run.side_effect = run_gate
                module.main()

        child_environment = launcher.call_args.kwargs["environment"]
        self.assertNotIn(
            "PT_ACCEPTANCE_REDACTION_VALUES",
            child_environment,
        )
        self.assertNotIn("SYNTHETIC_SECRET", child_environment)
        self.assertNotIn("resolved-secret", json.dumps(child_environment))
        self.assertEqual(
            json.loads(child_environment["PT_ACCEPTANCE_PREREQUISITE_PROOFS"]),
            [],
        )
        self.assertEqual(
            json.loads(child_environment["PT_ACCEPTANCE_CURRENT_RESULTS"]),
            {
                "source": {
                    "commit": "abc123",
                    "workspaceDigest": "clean",
                },
                "results": [],
            },
        )
        self.assertEqual(
            events,
            [
                "evidence-run-bound",
                "credentials-ready",
                "environment-ready",
                "cell-ready",
                "context-create",
                "gate",
                "context-quiesce",
                "cell-stop",
                "environment-cleanup",
                "context-close",
                "handler-close",
            ],
        )

    def test_context_gate_reprojects_reset_lease_only_for_parent_cleanup(
        self,
    ) -> None:
        module = load_module()
        lease_environment = {
            "PT_MACHINE_LEASE_FD": "7",
            "PT_MACHINE_LEASE_ID": "synthetic-lease",
            "PT_MACHINE_LEASE_KIND": "station.reset",
            "PT_MACHINE_LEASE_RESOURCE_ID": "synthetic-fixture",
            "PT_MACHINE_LEASE_RESET_SCOPE": "synthetic-fixture",
            "PT_MACHINE_LEASE_WORKSPACE_ID": "synthetic-workspace",
            "PT_MACHINE_LEASE_SOURCE_BRANCH": "synthetic-branch",
            "PT_MACHINE_LEASE_SOURCE_HEAD": "a" * 40,
        }
        cleanup_authority: dict[str, str] = {}

        class SyntheticHandler(EphemeralCapabilityHandler):
            @property
            def allowed_operations(self) -> tuple[str, ...]:
                return ("echo",)

            @property
            def sensitive_values(self) -> tuple[str, ...]:
                return ()

            def invoke(self, operation, payload, *, deadline_monotonic, cancellation):
                return {"status": "OK", "result": {"operation": operation}}

            def project_response(self, operation, response):
                return response

            def quarantine(self, reason, *, deadline_monotonic) -> bool:
                return True

            def close(self) -> EphemeralHandlerCleanup:
                return EphemeralHandlerCleanup(
                    closed=True,
                    secrets_zeroized=True,
                )

        class RecordingContext(EphemeralGateLaunchContext):
            def close(self):
                return super().close()

        class EnvironmentProvisioner:
            environment_id = "synthetic-environment"
            resolved_credential_values: tuple[str, ...] = ()
            remote_source_environment: dict[str, str] = {}
            remote_source_context = staticmethod(contextlib.nullcontext)

            def bind_evidence_run(self, run: object) -> None:
                self.evidence_run = run

            def prepare_fixture_authority(self, **_kwargs) -> dict[str, str]:
                return dict(lease_environment)

            def prepare_credentials(
                self,
            ) -> tuple[tuple[str, ...], dict[str, str]]:
                return (), {}

            def create_gate_launch_context(self, **_kwargs):
                context = RecordingContext(
                    required_capabilities=("synthetic.echo",),
                )
                context.register_capability(
                    "synthetic.echo",
                    SyntheticHandler(),
                )
                return context

            def cleanup(self) -> tuple[str, ...]:
                cleanup_authority.update(
                    {
                        key: os.environ.get(key, "")
                        for key in module.MACHINE_LEASE_ENV_KEYS
                    }
                )
                return ("environment",)

        environment_provisioner = EnvironmentProvisioner()

        def run_gate(spec, binding, *, capture_output=None, **_scopes):
            binding.close_parent_copy()
            if capture_output is not None:
                capture_output("", "")
            return subprocess.CompletedProcess(
                args=spec.argv,
                returncode=0,
                stdout="",
                stderr="",
            )

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            gates_path = root / "gates.json"
            gates_path.write_text(
                json.dumps(
                    {
                        "gates": {
                            "synthetic-context-gate": {
                                "argv": ["python3", "-c", "pass"],
                                "ephemeralCapabilities": ["synthetic.echo"],
                                "environment": "synthetic-environment",
                                "provisioner": "synthetic-environment",
                                "tier": "env-evidence",
                            }
                        }
                    }
                ),
                encoding="utf-8",
            )
            plan_path = root / "plan.json"
            plan_path.write_text(
                json.dumps({"selected_gates": ["synthetic-context-gate"]}),
                encoding="utf-8",
            )
            ambient_lease_keys = {
                key: os.environ.pop(key)
                for key in module.MACHINE_LEASE_ENV_KEYS
                if key in os.environ
            }
            try:
                with mock.patch.dict(
                    os.environ,
                    {"PT_ACCEPTANCE_ARTIFACT_ROOT": str(root / "artifacts")},
                    clear=False,
                ), mock.patch.object(
                    sys,
                    "argv",
                    [
                        "acceptance-run.py",
                        "--plan",
                        str(plan_path),
                        "--gates",
                        str(gates_path),
                        "--gate",
                        "synthetic-context-gate",
                    ],
                ), mock.patch(
                    "tooling.acceptance.core.source_identity",
                    return_value={
                        "commit": "abc123",
                        "workspaceDigest": "clean",
                    },
                ), mock.patch.object(
                    module,
                    "environment_provisioner",
                    return_value=environment_provisioner,
                ), mock.patch.object(
                    module,
                    "provision_environment",
                    return_value=(
                        environment_provisioner,
                        {
                            "state": "FIXTURE_READY",
                            "runId": "provisioning-run",
                        },
                        None,
                    ),
                ), mock.patch(
                    "tooling.acceptance.core.GateProcessLauncher"
                ) as launcher:
                    launcher.return_value.run.side_effect = run_gate
                    module.main()
            finally:
                os.environ.update(ambient_lease_keys)

        child_environment = launcher.call_args.kwargs["environment"]
        for key in module.MACHINE_LEASE_ENV_KEYS:
            self.assertNotIn(key, child_environment)
        self.assertEqual(cleanup_authority, lease_environment)
        for key in module.MACHINE_LEASE_ENV_KEYS:
            self.assertNotIn(key, os.environ)

    def test_main_preserves_parent_blocked_context_result(self) -> None:
        module = load_module()
        provisioner = mock.Mock(
            remote_source_environment={},
            remote_source_context=mock.Mock(return_value=contextlib.nullcontext()),
        )
        provisioner.environment_id = "synthetic-environment"
        provisioner.resolved_credential_values = ()
        provisioner.prepare_fixture_authority.return_value = {}
        provisioner.prepare_credentials.return_value = ((), {})
        provisioner.cleanup.return_value = ("environment",)
        launch_context = mock.Mock()
        launch_context.channel_error = None
        launch_context.blocked_error = EphemeralCapabilityBlocked(
            "synthetic capability is busy",
            resource="synthetic-resource",
        )
        launch_binding = mock.Mock()
        launch_context.bind_child.return_value = launch_binding

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            gates_path = root / "gates.json"
            gates_path.write_text(
                json.dumps(
                    {
                        "gates": {
                            "synthetic-context-gate": {
                                "argv": ["python3", "-c", "pass"],
                                "ephemeralCapabilities": ["synthetic.echo"],
                                "environment": "synthetic-environment",
                                "provisioner": "synthetic-environment",
                                "tier": "env-evidence",
                            }
                        }
                    }
                ),
                encoding="utf-8",
            )
            plan_path = root / "plan.json"
            plan_path.write_text(
                json.dumps({"selected_gates": ["synthetic-context-gate"]}),
                encoding="utf-8",
            )
            with mock.patch.dict(
                os.environ,
                {"PT_ACCEPTANCE_ARTIFACT_ROOT": str(root / "artifacts")},
                clear=False,
            ), mock.patch.object(
                sys,
                "argv",
                [
                    "acceptance-run.py",
                    "--plan",
                    str(plan_path),
                    "--gates",
                    str(gates_path),
                    "--gate",
                    "synthetic-context-gate",
                ],
            ), mock.patch(
                "tooling.acceptance.core.source_identity",
                return_value={"commit": "abc123", "workspaceDigest": "clean"},
            ), mock.patch.object(
                module,
                "environment_provisioner",
                return_value=provisioner,
            ), mock.patch.object(
                module,
                "provision_environment",
                return_value=(
                    provisioner,
                    {
                        "state": "FIXTURE_READY",
                        "runId": "provisioning-run",
                    },
                    None,
                ),
            ), mock.patch.object(
                module,
                "prepare_gate_launch_context",
                return_value=(launch_context, "provisioning-run"),
            ), mock.patch(
                "tooling.acceptance.core.GateProcessLauncher.run",
                return_value=subprocess.CompletedProcess(
                    args=("python3", "-c", "pass"),
                    returncode=1,
                    stdout="",
                    stderr="",
                ),
            ):
                exit_code = module.main()

        self.assertEqual(exit_code, 2)
        launch_context.quiesce.assert_called_once_with()
        launch_context.close.assert_called_once_with()

    def test_launch_cleanup_failure_is_failed_not_blocked(self) -> None:
        module = load_module()
        cleanup = EphemeralCleanupResult(
            descriptors_closed=True,
            broker_stopped=False,
            handlers_closed=False,
            secrets_zeroized=False,
            quarantined_capabilities=("synthetic.echo",),
            errors=("broker did not stop",),
        )
        result = module.ephemeral_launch_failure_result(
            gate_id="synthetic-context-gate",
            command='["synthetic-gate"]',
            environment="synthetic-environment",
            tier="env-evidence",
            error=EphemeralLaunchCleanupFailed(
                "context cleanup failed",
                operation="quiesce",
                result=cleanup,
            ),
            duration_seconds=0.1,
        )

        self.assertEqual(result["status"], "failed")
        self.assertEqual(result["completionStatus"], "PARTIAL")
        self.assertEqual(result["proofStatus"], "UNPROVEN")
        self.assertEqual(
            result["launchContextCleanup"]["quarantinedCapabilities"],
            ["synthetic.echo"],
        )

    def test_prepare_failure_keeps_context_until_owner_cleanup_finishes(
        self,
    ) -> None:
        module = load_module()
        events: list[str] = []
        provisioner = mock.Mock(
            remote_source_environment={},
            remote_source_context=mock.Mock(return_value=contextlib.nullcontext()),
        )
        provisioner.environment_id = "synthetic-environment"
        provisioner.resolved_credential_values = ()
        provisioner.prepare_fixture_authority.return_value = {}
        provisioner.prepare_credentials.return_value = ((), {})

        def cleanup_environment() -> tuple[str, ...]:
            events.append("environment-cleanup")
            return ("environment",)

        provisioner.cleanup.side_effect = cleanup_environment
        launch_context = mock.Mock()
        launch_context.channel_error = None
        launch_context.blocked_error = None

        def fail_context_seal(**_kwargs) -> None:
            events.append("context-seal")
            raise EphemeralLaunchContextInvalid(
                "synthetic bind failure",
                operation="seal",
            )

        launch_context.seal.side_effect = fail_context_seal
        launch_context.quiesce.side_effect = lambda: events.append(
            "context-quiesce"
        )
        launch_context.close.side_effect = lambda: events.append(
            "context-close"
        )
        cell_lifecycle = mock.Mock()
        cell_lifecycle.stop.side_effect = lambda: (
            events.append("cell-stop") or {"state": "CLEANED"}
        )

        def provision_runtime_cell(**_kwargs):
            events.append("cell-ready")
            return (
                cell_lifecycle,
                {
                    "artifactKind": "acceptance-runtime-cell-manifest",
                    "cellId": "desktop-linux-native",
                    "gateId": "synthetic-context-gate",
                    "nativeAdapter": {
                        "inputMode": "exclusive-native-input",
                        "inputIsolated": True, "executionPolicy": "acceptance",
                        "operatorAuthorizationRef": "",
                    },
                    "state": "LEASED",
                },
                None,
            )

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            gates_path = root / "gates.json"
            gates_path.write_text(
                json.dumps(
                    {
                        "gates": {
                            "synthetic-context-gate": {
                                "argv": ["python3", "-c", "pass"],
                                "ephemeralCapabilities": ["synthetic.echo"],
                                "environment": "synthetic-environment",
                                "provisioner": "synthetic-environment",
                                "requiredRuntimeCells": [
                                    "desktop-linux-native"
                                ],
                                "tier": "env-evidence",
                            }
                        }
                    }
                ),
                encoding="utf-8",
            )
            plan_path = root / "plan.json"
            plan_path.write_text(
                json.dumps({"selected_gates": ["synthetic-context-gate"]}),
                encoding="utf-8",
            )
            with mock.patch.dict(
                os.environ,
                {"PT_ACCEPTANCE_ARTIFACT_ROOT": str(root / "artifacts")},
                clear=False,
            ), mock.patch.object(
                sys,
                "argv",
                [
                    "acceptance-run.py",
                    "--plan",
                    str(plan_path),
                    "--gates",
                    str(gates_path),
                    "--gate",
                    "synthetic-context-gate",
                    "--runtime-cell",
                    "desktop-linux-native",
                ],
            ), mock.patch(
                "tooling.acceptance.core.source_identity",
                return_value={"commit": "abc123", "workspaceDigest": "clean"},
            ), mock.patch.object(
                module,
                "environment_provisioner",
                return_value=provisioner,
            ), mock.patch.object(
                module,
                "provision_environment",
                return_value=(
                    provisioner,
                    {
                        "state": "FIXTURE_READY",
                        "runId": "provisioning-run",
                    },
                    None,
                ),
            ), mock.patch.object(
                module,
                "provision_runtime_cell",
                side_effect=provision_runtime_cell,
            ), mock.patch.object(
                module,
                "prepare_gate_launch_context",
                return_value=(launch_context, "provisioning-run"),
            ), mock.patch(
                "tooling.acceptance.core.GateProcessLauncher.run",
            ) as launch:
                exit_code = module.main()

        self.assertEqual(exit_code, 2)
        launch.assert_not_called()
        self.assertEqual(
            events,
            [
                "cell-ready",
                "context-seal",
                "context-quiesce",
                "cell-stop",
                "environment-cleanup",
                "context-close",
            ],
        )

    def test_gate_process_cleanup_failure_remains_failed(self) -> None:
        module = load_module()
        captured_cleanup: dict[str, object] = {}

        def persist_cleanup(**kwargs):
            captured_cleanup.update(kwargs)
            return {}

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            gates_path = root / "gates.json"
            gates_path.write_text(
                json.dumps(
                    {
                        "gates": {
                            "synthetic-argv-gate": {
                                "argv": ["python3", "-c", "pass"],
                                "environment": "local",
                                "tier": "ci-cheap",
                            }
                        }
                    }
                ),
                encoding="utf-8",
            )
            plan_path = root / "plan.json"
            plan_path.write_text(
                json.dumps({"selected_gates": ["synthetic-argv-gate"]}),
                encoding="utf-8",
            )
            with mock.patch.dict(
                os.environ,
                {"PT_ACCEPTANCE_ARTIFACT_ROOT": str(root / "artifacts")},
                clear=False,
            ), mock.patch.object(
                sys,
                "argv",
                [
                    "acceptance-run.py",
                    "--plan",
                    str(plan_path),
                    "--gates",
                    str(gates_path),
                    "--gate",
                    "synthetic-argv-gate",
                ],
            ), mock.patch(
                "tooling.acceptance.core.source_identity",
                return_value={"commit": "abc123", "workspaceDigest": "clean"},
            ), mock.patch(
                "tooling.acceptance.core.GateProcessLauncher.run",
                side_effect=EphemeralLaunchCleanupFailed(
                    "Gate process did not stop after termination",
                    operation="gate_process",
                ),
            ), mock.patch.object(
                module,
                "persist_provisioner_cleanup_result",
                side_effect=persist_cleanup,
            ):
                exit_code = module.main()

        self.assertEqual(exit_code, 1)
        self.assertEqual(captured_cleanup["cleanup_status"], "failed")
        self.assertEqual(
            captured_cleanup["gate_process_cleanup_status"],
            "failed",
        )
        self.assertIn(
            "did not stop",
            str(captured_cleanup["gate_process_cleanup_error"]),
        )

    def test_runner_shared_console_keeps_actual_gate_group_cleanup_owner(self) -> None:
        import time
        from tooling.acceptance.core.lease import NativeConsoleLease, ProfileLeaseUnavailable
        from tooling.acceptance.provisioners.native_desktop_macos import NativeDesktopMacOSProvisioner

        module = load_module()
        captured_cleanup = {}
        failure = EphemeralLaunchCleanupFailed(
            "Gate process-group extinction could not be verified", operation="gate_process",
        )
        with tempfile.TemporaryDirectory() as tmp, mock.patch(
            "tooling.acceptance.core.lease.native_console_lease_path",
            return_value=Path(tmp) / "console.lock",
        ):
            root = Path(tmp)
            lifecycle = NativeDesktopMacOSProvisioner(state_root=root / "cell")
            lifecycle._write_state({"state": "LEASED"})
            lease = NativeConsoleLease("synthetic-runner", time.time() + 30)
            lease.acquire()
            lifecycle._console_lease = lease
            gates_path = root / "gates.json"
            gates_path.write_text(json.dumps({"gates": {"synthetic-argv-gate": {
                "argv": [sys.executable, "-c", "pass"],
                "environment": "local", "tier": "ci-cheap",
                "requiredRuntimeCells": ["desktop-macos-native"],
            }}}))
            manifest = {"nativeAdapter": {
                "inputMode": "exclusive-native-input", "inputIsolated": False,
                "executionPolicy": "development",
                "operatorAuthorizationRef": "synthetic:operator",
                "consoleLeaseRef": lease.reference,
            }}
            with (
                mock.patch.dict(os.environ, {
                    "PT_ACCEPTANCE_ARTIFACT_ROOT": str(root / "artifacts"),
                }),
                mock.patch.object(sys, "argv", [
                    "acceptance-run.py", "--gates", str(gates_path),
                    "--gate", "synthetic-argv-gate",
                    "--runtime-cell", "desktop-macos-native",
                    "--execution-policy", "development",
                    "--work-item", "synthetic-console-cleanup",
                ]),
                mock.patch("tooling.acceptance.core.source_identity", return_value={
                    "commit": "abc123", "workspaceDigest": "clean",
                }),
                mock.patch.object(module, "provision_runtime_cell", return_value=(
                    lifecycle, manifest, None,
                )),
                mock.patch(
                    "tooling.acceptance.core.GateProcessLauncher._kill_remaining_process_group",
                    side_effect=failure,
                ),
                mock.patch.object(module, "persist_provisioner_cleanup_result",
                                  side_effect=lambda **kw: captured_cleanup.update(kw) or {}),
                contextlib.redirect_stdout(io.StringIO()),
            ):
                exit_code = module.main()
            self.assertNotEqual(exit_code, 0)
            self.assertEqual(captured_cleanup["gate_process_cleanup_status"], "failed")
            self.assertEqual(captured_cleanup["runtime_cell_cleanup_status"], "failed")
            self.assertEqual(lifecycle.status()["state"], "CLEANUP_FAILED")
            self.assertEqual(len(lease._actors), 1)
            with self.assertRaises(ProfileLeaseUnavailable):
                NativeConsoleLease("second-run", time.time() + 30).acquire()
            lifecycle.stop()
            self.assertEqual(lease._actors, {})
            with NativeConsoleLease("second-run", time.time() + 30):
                pass

    def test_provisioning_process_cleanup_failure_stops_after_releasing_owned_resources(self) -> None:
        module = load_module()
        events = []
        output = io.StringIO()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            artifacts = root / "artifacts"
            downstream = root / "downstream"
            provisioner = HomeStationProvisioner(EnvironmentContract.from_yaml(
                REPO_ROOT / "tooling/acceptance/environments/home-station.yaml",
            ))

            def prepare(*args, **kwargs):
                for name in ("profile", "source"):
                    resource = root / name
                    resource.write_text("owned")

                    def release(path=resource, resource_name=name):
                        path.unlink()
                        events.append(resource_name)

                    provisioner.register_cleanup(name, release)
                raise EphemeralLaunchCleanupFailed(
                    "provisioning child did not stop", operation="gate_process",
                )

            catalog = root / "gates.json"
            catalog.write_text(json.dumps({"gates": {
                "equipment": {
                    "argv": [sys.executable, "-c", "pass"], "environment": "home-station",
                    "provisioner": "home-station", "tier": "env-evidence",
                },
                "later": {
                    "argv": [sys.executable, "-c", f"from pathlib import Path; Path({str(downstream)!r}).touch()"],
                    "environment": "local", "tier": "ci-cheap",
                },
            }}))
            policy = root / "policy.json"
            policy.write_text(json.dumps({
                "requestSeconds": 30, "planningSeconds": 5,
                "lifecycle": {"cleanupSeconds": 5, "publishSeconds": 5}, "gates": {},
            }))
            with (
                mock.patch.dict(os.environ, {"PT_ACCEPTANCE_ARTIFACT_ROOT": str(artifacts)}),
                mock.patch.object(sys, "argv", [
                    "acceptance-run.py", "--gates", str(catalog), "--gate", "equipment",
                    "--gate", "later", "--execution-budget", str(policy),
                ]),
                mock.patch("tooling.acceptance.core.source_identity", return_value={
                    "commit": "a" * 40, "workspaceDigest": "clean",
                    "canonicalWorktreeHash": workspace_id(REPO_ROOT),
                }),
                mock.patch.object(module, "environment_provisioner", return_value=provisioner),
                mock.patch.object(provisioner, "prepare_fixture_authority", return_value={}),
                mock.patch.object(provisioner, "prepare_credentials", return_value=((), {})),
                mock.patch.object(module, "provision_environment", side_effect=prepare),
                contextlib.redirect_stdout(output),
            ):
                exit_code = module.main()
            store = EvidenceStore(artifacts, worktree=REPO_ROOT)
            run_ref = next(line.removeprefix("run: ") for line in output.getvalue().splitlines()
                           if line.startswith("run: "))
            report = store.read_json(ArtifactRef.from_dict(json.loads(run_ref)))
            result = next(item for item in report["results"] if item["id"] == "equipment")
            cleanup = store.read_json(ArtifactRef.from_dict(result["cleanupArtifact"]))
            self.assertEqual(exit_code, 2)
            self.assertEqual(result["status"], "failed")
            self.assertEqual(result["cleanupStatus"], "failed")
            self.assertEqual(cleanup["environmentCleanupStatus"], "passed")
            self.assertEqual(cleanup["provisioningProcessCleanup"]["status"], "failed")
            self.assertEqual(cleanup["provisioningProcessCleanup"]["operation"], "gate_process")
            self.assertEqual(report["executionBudget"]["dispatchedGateCount"], 1)
            session_ref = next(line.removeprefix("execution-session: ")
                               for line in output.getvalue().splitlines()
                               if line.startswith("execution-session: "))
            session = store.read_json(ArtifactRef.from_dict(json.loads(session_ref)))
            self.assertEqual(session["state"], "PAUSED_REPAIR_REQUIRED")
            self.assertEqual(events, ["source", "profile"])
            self.assertFalse(downstream.exists())
            self.assertFalse((root / "source").exists())
            self.assertFalse((root / "profile").exists())

    def test_cleanup_failure_retains_original_cell_refusal_diagnostic(self) -> None:
        from tooling.acceptance.core import BlockedError, ProvisioningError
        from tooling.acceptance.core.resource_diagnostic import ResourceDiagnostic

        module = load_module()
        output = io.StringIO()
        diagnostic = ResourceDiagnostic.observed(
            owner="macos-native-driver", resource="runtime-cell-operator-focus",
            expected={"operation": "operator"},
            observed={"axAttribute": "AXFocusedUIElement", "axStatus": -25204},
            recovery_action="Repair the original observer under the same deadline.",
        )
        refusal = BlockedError(
            "macOS scoped native observation failed",
            resource="runtime-cell-operator-focus", diagnostic=diagnostic,
        )
        provisioner = HomeStationProvisioner(EnvironmentContract.from_yaml(
            REPO_ROOT / "tooling/acceptance/environments/home-station.yaml",
        ))
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            artifacts = root / "artifacts"
            catalog = root / "gates.json"
            catalog.write_text(json.dumps({"gates": {"cell-refusal": {
                "argv": [sys.executable, "-c", "pass"],
                "environment": "home-station", "provisioner": "home-station",
                "requiredRuntimeCells": ["desktop-linux-native"],
                "tier": "env-evidence",
            }}}))
            with (
                mock.patch.dict(os.environ, {"PT_ACCEPTANCE_ARTIFACT_ROOT": str(artifacts)}),
                mock.patch.object(sys, "argv", [
                    "acceptance-run.py", "--gates", str(catalog),
                    "--gate", "cell-refusal", "--runtime-cell", "desktop-linux-native",
                ]),
                mock.patch("tooling.acceptance.core.source_identity", return_value={
                    "commit": "a" * 40, "workspaceDigest": "clean",
                    "canonicalWorktreeHash": workspace_id(REPO_ROOT),
                }),
                mock.patch.object(module, "environment_provisioner", return_value=provisioner),
                mock.patch.object(provisioner, "prepare_fixture_authority", return_value={}),
                mock.patch.object(provisioner, "prepare_credentials", return_value=((), {})),
                mock.patch.object(module, "provision_environment", return_value=(
                    provisioner, {"state": "FIXTURE_READY", "runId": "prepared"}, None,
                )),
                mock.patch.object(module, "provision_runtime_cell", side_effect=refusal),
                mock.patch.object(provisioner, "cleanup", side_effect=ProvisioningError(
                    "ordinary Station restoration failed",
                )),
                mock.patch("tooling.acceptance.core.GateProcessLauncher.run") as launch,
                contextlib.redirect_stdout(output),
            ):
                exit_code = module.main()
            store = EvidenceStore(artifacts, worktree=REPO_ROOT)
            reference = next(line.removeprefix("run: ")
                             for line in output.getvalue().splitlines()
                             if line.startswith("run: "))
            report = store.read_json(ArtifactRef.from_dict(json.loads(reference)))
            result = next(item for item in report["results"] if item["id"] == "cell-refusal")
            self.assertEqual(exit_code, 1)
            launch.assert_not_called()
            self.assertEqual(result["status"], "failed")
            self.assertEqual(result["cleanupStatus"], "failed")
            self.assertEqual(result["proofStatus"], "UNPROVEN")
            self.assertEqual(result["reason"], "ordinary Station restoration failed")
            primary = result["primaryFailure"]
            self.assertEqual(primary["status"], "blocked")
            self.assertEqual(primary["completionStatus"], "BLOCKED")
            self.assertEqual(primary["blockedResource"], "runtime-cell-operator-focus")
            self.assertEqual(primary["diagnostic"], diagnostic.to_dict())

    def test_failed_quarantine_defers_resource_release(self) -> None:
        cleanup = EphemeralCleanupResult(
            descriptors_closed=True,
            broker_stopped=False,
            handlers_closed=False,
            secrets_zeroized=False,
            quarantined_capabilities=(),
            errors=("active capability handler quarantine failed",),
        )
        (
            exit_code,
            launch_context,
            provisioner,
            cell_lifecycle,
            captured_cleanup,
        ) = self._run_quiesce_failure(cleanup)

        self.assertEqual(exit_code, 1)
        cell_lifecycle.stop.assert_not_called()
        provisioner.cleanup.assert_not_called()
        launch_context.close.assert_not_called()
        self.assertEqual(
            captured_cleanup["runtime_cell_cleanup_status"],
            "deferred-unfenced-authority",
        )
        self.assertEqual(
            captured_cleanup["environment_cleanup_status"],
            "deferred-unfenced-authority",
        )

    def test_fenced_quiesce_failure_closes_remaining_handlers(self) -> None:
        quiesce_cleanup = EphemeralCleanupResult(
            descriptors_closed=True,
            broker_stopped=False,
            handlers_closed=False,
            secrets_zeroized=False,
            quarantined_capabilities=("synthetic.echo",),
            errors=("broker exceeded quiesce deadline",),
        )
        close_cleanup = EphemeralCleanupResult(
            descriptors_closed=True,
            broker_stopped=True,
            handlers_closed=True,
            secrets_zeroized=True,
            quarantined_capabilities=("synthetic.echo",),
            errors=("broker exceeded quiesce deadline",),
        )
        close_error = EphemeralLaunchCleanupFailed(
            "launch context cleanup retained quiesce failure",
            operation="close",
            result=close_cleanup,
        )
        (
            exit_code,
            launch_context,
            provisioner,
            cell_lifecycle,
            captured_cleanup,
        ) = self._run_quiesce_failure(
            quiesce_cleanup,
            close_error=close_error,
        )

        self.assertEqual(exit_code, 1)
        cell_lifecycle.stop.assert_called_once_with()
        provisioner.cleanup.assert_called_once_with()
        launch_context.close.assert_called_once_with()
        self.assertEqual(
            captured_cleanup["runtime_cell_cleanup_status"],
            "passed",
        )
        self.assertEqual(
            captured_cleanup["environment_cleanup_status"],
            "passed",
        )
        self.assertEqual(
            captured_cleanup["launch_context_close_status"],
            "failed",
        )
        self.assertTrue(
            captured_cleanup["launch_context_cleanup"]["handlersClosed"]
        )
        self.assertTrue(
            captured_cleanup["launch_context_cleanup"]["secretsZeroized"]
        )

    def _run_quiesce_failure(
        self,
        cleanup: EphemeralCleanupResult,
        *,
        close_error: EphemeralLaunchCleanupFailed | None = None,
    ) -> tuple[int, mock.Mock, mock.Mock, mock.Mock, dict[str, object]]:
        module = load_module()
        launch_context = mock.Mock()
        launch_context.quiesce.side_effect = EphemeralLaunchCleanupFailed(
            "launch context failed to quiesce",
            operation="quiesce",
            result=cleanup,
        )
        launch_context.channel_error = None
        launch_context.blocked_error = None
        if close_error is not None:
            launch_context.close.side_effect = close_error
        launch_context.bind_child.return_value = mock.Mock()
        provisioner = mock.Mock(
            remote_source_environment={},
            remote_source_context=mock.Mock(return_value=contextlib.nullcontext()),
        )
        provisioner.environment_id = "synthetic-environment"
        provisioner.resolved_credential_values = ()
        provisioner.prepare_fixture_authority.return_value = {}
        provisioner.prepare_credentials.return_value = ((), {})
        provisioner.cleanup.return_value = ("environment",)
        cell_lifecycle = mock.Mock()
        cell_lifecycle.stop.return_value = {"state": "CLEANED"}
        captured_cleanup: dict[str, object] = {}

        def persist_cleanup(**kwargs):
            captured_cleanup.update(kwargs)
            return {}

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            gates_path = root / "gates.json"
            gates_path.write_text(
                json.dumps(
                    {
                        "gates": {
                            "synthetic-context-gate": {
                                "argv": ["python3", "-c", "pass"],
                                "ephemeralCapabilities": ["synthetic.echo"],
                                "environment": "synthetic-environment",
                                "provisioner": "synthetic-environment",
                                "requiredRuntimeCells": [
                                    "desktop-linux-native"
                                ],
                                "tier": "env-evidence",
                            }
                        }
                    }
                ),
                encoding="utf-8",
            )
            plan_path = root / "plan.json"
            plan_path.write_text(
                json.dumps({"selected_gates": ["synthetic-context-gate"]}),
                encoding="utf-8",
            )
            with mock.patch.dict(
                os.environ,
                {"PT_ACCEPTANCE_ARTIFACT_ROOT": str(root / "artifacts")},
                clear=False,
            ), mock.patch.object(
                sys,
                "argv",
                [
                    "acceptance-run.py",
                    "--plan",
                    str(plan_path),
                    "--gates",
                    str(gates_path),
                    "--gate",
                    "synthetic-context-gate",
                    "--runtime-cell",
                    "desktop-linux-native",
                ],
            ), mock.patch(
                "tooling.acceptance.core.source_identity",
                return_value={"commit": "abc123", "workspaceDigest": "clean"},
            ), mock.patch.object(
                module,
                "environment_provisioner",
                return_value=provisioner,
            ), mock.patch.object(
                module,
                "provision_environment",
                return_value=(
                    provisioner,
                    {
                        "state": "FIXTURE_READY",
                        "runId": "provisioning-run",
                    },
                    None,
                ),
            ), mock.patch.object(
                module,
                "provision_runtime_cell",
                return_value=(
                    cell_lifecycle,
                    {
                        "artifactKind": "acceptance-runtime-cell-manifest",
                        "cellId": "desktop-linux-native",
                        "gateId": "synthetic-context-gate",
                        "nativeAdapter": {
                            "inputMode": "exclusive-native-input",
                            "inputIsolated": True, "executionPolicy": "acceptance",
                            "operatorAuthorizationRef": "",
                        },
                        "state": "LEASED",
                    },
                    None,
                ),
            ), mock.patch.object(
                module,
                "prepare_gate_launch_context",
                return_value=(launch_context, "provisioning-run"),
            ), mock.patch(
                "tooling.acceptance.core.GateProcessLauncher.run",
                return_value=subprocess.CompletedProcess(
                    args=("python3", "-c", "pass"),
                    returncode=0,
                    stdout="",
                    stderr="",
                ),
            ), mock.patch.object(
                module,
                "persist_provisioner_cleanup_result",
                side_effect=persist_cleanup,
            ):
                exit_code = module.main()

        return (
            exit_code,
            launch_context,
            provisioner,
            cell_lifecycle,
            captured_cleanup,
        )

    def test_runtime_secret_scan_uses_provisioner_resolved_instance(self) -> None:
        module = load_module()
        provisioner = HomeStationProvisioner(
            EnvironmentContract(
                id="home-station",
                credentials=(
                    CredentialRef(
                        id="canary",
                        source_ref="auto:canary",
                    ),
                ),
            )
        )
        with mock.patch.object(
            provisioner,
            "_resolve_active_profile",
            return_value=("synthetic", Path("/unused"), 0, {}),
        ):
            _, resolved = provisioner._resolve_credentials()

        with mock.patch.object(
            CredentialRef,
            "resolve",
            side_effect=AssertionError("runner must not resolve credentials again"),
        ):
            values = module.credential_values(provisioner)

        self.assertIs(values[0], resolved["canary"])

    def test_finalize_gate_result_publishes_standardized_proof_status(self) -> None:
        module = load_module()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            worktree = root / "repo"
            worktree.mkdir()
            store = EvidenceStore(root / "artifacts", worktree=worktree)
            run = store.begin_run("synthetic-gate", source={"commit": "abc123"})
            log = run.write_bytes(
                "logs/synthetic-gate.log",
                b"passed\n",
                media_type="text/plain",
                role="log",
            )

            result = module.finalize_gate_result(
                {
                    "id": "synthetic-gate",
                    "status": "passed",
                    "log": log.to_dict(),
                },
                run,
                "/tmp/acceptance-plan.json",
            )
            latest = store.latest("synthetic-gate")
            run.close()

        self.assertEqual(result["completionStatus"], "DONE")
        self.assertEqual(result["proofStatus"], "PROVEN")
        self.assertEqual(latest["result"]["completionStatus"], "DONE")
        self.assertEqual(latest["result"]["proofStatus"], "PROVEN")

    def test_finalize_gate_result_publishes_blocked_runtime_cell_result(
        self,
    ) -> None:
        module = load_module()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            worktree = root / "repo"
            worktree.mkdir()
            store = EvidenceStore(root / "artifacts", worktree=worktree)
            run = store.begin_run("synthetic-gate", source={"commit": "abc123"})

            result = module.finalize_gate_result(
                {
                    "id": "synthetic-gate",
                    "status": "blocked",
                    "completionStatus": "BLOCKED",
                    "proofStatus": "UNPROVEN",
                    "blockedReason": "runtime unavailable",
                },
                run,
                "/tmp/acceptance-plan.json",
                runtime_cell="desktop-linux-native",
            )
            latest = store.latest(
                "synthetic-gate",
                runtime_cell="desktop-linux-native",
            )
            run.close()

        self.assertEqual(result["runtimeCell"], "desktop-linux-native")
        self.assertEqual(latest["result"]["completionStatus"], "BLOCKED")
        self.assertEqual(latest["result"]["proofStatus"], "UNPROVEN")
        self.assertEqual(
            latest["result"]["runtimeCell"],
            "desktop-linux-native",
        )

    def test_provisioner_cleanup_is_immutable_and_traceable(self) -> None:
        module = load_module()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            worktree = root / "repo"
            worktree.mkdir()
            store = EvidenceStore(root / "artifacts", worktree=worktree)
            run = store.begin_run("synthetic-gate", source={})

            cleanup_ref = module.persist_provisioner_cleanup_result(
                gate_run=run,
                gate_id="synthetic-gate",
                environment="synthetic-environment",
                provisioner_id="synthetic-environment",
                cleanup_status="passed",
                completed_resources=("runtime", "source-lease"),
                cleanup_error="",
                secret_values=(),
            )
            result = module.standardize_result(
                {
                    "id": "synthetic-gate",
                    "status": "passed",
                    "cleanupStatus": "passed",
                    "cleanupArtifact": cleanup_ref,
                    "sourceArtifact": {"path": "reports/gate.json"},
                    "sourceArtifactKind": "acceptance-gate-evidence-report",
                    "sourcePhase": "Runtime Provisioning",
                    "sourceBom": ["WS2"],
                    "sourceSpec": ["D-07"],
                    "sourceGate": "cleanup must be durable",
                },
                "/tmp/acceptance-plan.json",
            )
            cleanup = store.read_json(ArtifactRef.from_dict(cleanup_ref))
            with self.assertRaises(EvidenceConflict):
                module.persist_provisioner_cleanup_result(
                    gate_run=run,
                    gate_id="synthetic-gate",
                    environment="synthetic-environment",
                    provisioner_id="synthetic-environment",
                    cleanup_status="failed",
                    completed_resources=(),
                    cleanup_error="runtime remained allocated",
                    secret_values=(),
                )
            run.close()

        self.assertEqual(
            cleanup["artifactKind"],
            "acceptance-provisioner-cleanup-result",
        )
        self.assertEqual(cleanup["status"], "passed")
        self.assertEqual(
            cleanup["completedResources"],
            ["runtime", "source-lease"],
        )
        self.assertEqual(result["traceability"]["status"], "complete")
        self.assertEqual(
            result["traceability"]["cleanupArtifact"],
            cleanup_ref,
        )

    def test_cleanup_failure_requires_cleanup_artifact_traceability(
        self,
    ) -> None:
        module = load_module()
        result = module.standardize_result(
            {
                "id": "synthetic-gate",
                "status": "failed",
                "cleanupStatus": "failed",
                "cleanupError": "runtime remained allocated",
                "sourceArtifact": {"path": "reports/gate.json"},
                "sourceArtifactKind": "acceptance-gate-evidence-report",
                "sourcePhase": "Runtime Provisioning",
                "sourceBom": ["WS2"],
                "sourceSpec": ["D-07"],
                "sourceGate": "cleanup must be durable",
            },
            "/tmp/acceptance-plan.json",
        )

        self.assertEqual(result["completionStatus"], "PARTIAL")
        self.assertEqual(result["proofStatus"], "UNPROVEN")
        self.assertEqual(result["traceability"]["status"], "missing")
        self.assertIn(
            "cleanupArtifact",
            result["traceability"]["missingFields"],
        )

    def test_failed_cleanup_artifact_does_not_weaken_failure_semantics(
        self,
    ) -> None:
        module = load_module()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            worktree = root / "repo"
            worktree.mkdir()
            store = EvidenceStore(root / "artifacts", worktree=worktree)
            run = store.begin_run("synthetic-gate", source={})
            cleanup_ref = module.persist_provisioner_cleanup_result(
                gate_run=run,
                gate_id="synthetic-gate",
                environment="synthetic-environment",
                provisioner_id="synthetic-environment",
                cleanup_status="failed",
                completed_resources=("runtime",),
                cleanup_error="source lease remained allocated",
                secret_values=(),
            )
            cleanup = store.read_json(ArtifactRef.from_dict(cleanup_ref))
            run.close()

        result = module.standardize_result(
            {
                "id": "synthetic-gate",
                "status": "failed",
                "cleanupStatus": "failed",
                "cleanupError": cleanup["error"],
                "cleanupArtifact": cleanup_ref,
                "sourceArtifact": {"path": "reports/gate.json"},
                "sourceArtifactKind": "acceptance-gate-evidence-report",
                "sourcePhase": "Runtime Provisioning",
                "sourceBom": ["WS2"],
                "sourceSpec": ["D-07"],
                "sourceGate": "cleanup must be durable",
            },
            "/tmp/acceptance-plan.json",
        )

        self.assertEqual(cleanup["status"], "failed")
        self.assertEqual(cleanup["completionStatus"], "PARTIAL")
        self.assertEqual(cleanup["proofStatus"], "UNPROVEN")
        self.assertEqual(result["status"], "failed")
        self.assertEqual(result["completionStatus"], "PARTIAL")
        self.assertEqual(result["proofStatus"], "UNPROVEN")
        self.assertEqual(result["traceability"]["status"], "complete")
        self.assertEqual(
            result["traceability"]["cleanupArtifact"],
            cleanup_ref,
        )

    def test_finalize_gate_result_redacts_and_rejects_secret_metadata(
        self,
    ) -> None:
        module = load_module()
        secret = "resolved-secret-value"
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            worktree = root / "repo"
            worktree.mkdir()
            store = EvidenceStore(root / "artifacts", worktree=worktree)
            run = store.begin_run("synthetic-gate", source={"commit": "abc123"})
            run.write_bytes(
                "logs/synthetic-gate.log",
                b"passed\n",
                media_type="text/plain",
                role="log",
            )

            result = module.finalize_gate_result(
                {
                    "id": "synthetic-gate",
                    "status": "passed",
                    "reason": f"cleanup failed for {secret}",
                },
                run,
                "/tmp/acceptance-plan.json",
                runtime={"detail": f"provisioned with {secret}"},
                secret_values=(secret,),
            )
            latest = store.latest("synthetic-gate")
            manifest_text = store.resolve(run.manifest_ref).read_text(
                encoding="utf-8"
            )
            run.close()

        self.assertEqual(result["status"], "failed")
        self.assertEqual(result["completionStatus"], "PARTIAL")
        self.assertEqual(result["proofStatus"], "UNPROVEN")
        self.assertEqual(result["secretScan"]["status"], "failed")
        self.assertNotIn(secret, manifest_text)
        self.assertNotIn(secret, json.dumps(latest))

    def test_finalize_gate_result_preserves_failed_secret_scan(self) -> None:
        module = load_module()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            worktree = root / "repo"
            worktree.mkdir()
            store = EvidenceStore(root / "artifacts", worktree=worktree)
            run = store.begin_run("synthetic-gate", source={})
            result = module.finalize_gate_result(
                {
                    "id": "synthetic-gate",
                    "status": "passed",
                    "secretScan": {
                        "status": "failed",
                        "scannedHighEntropyValues": 2,
                        "scannedCredentialValues": 3,
                        "redactedArtifacts": ["evidence/leaked.bin"],
                    },
                },
                run,
                "/tmp/acceptance-plan.json",
            )
            run.close()

        self.assertEqual(result["status"], "failed")
        self.assertEqual(result["proofStatus"], "UNPROVEN")
        self.assertEqual(result["secretScan"]["status"], "failed")
        self.assertEqual(result["secretScan"]["scannedHighEntropyValues"], 2)
        self.assertEqual(result["secretScan"]["scannedCredentialValues"], 3)
        self.assertEqual(
            result["secretScan"]["redactedArtifacts"],
            ["evidence/leaked.bin"],
        )

    def test_finalize_gate_result_rejects_malformed_secret_scan(self) -> None:
        module = load_module()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            worktree = root / "repo"
            worktree.mkdir()
            store = EvidenceStore(root / "artifacts", worktree=worktree)
            run = store.begin_run("synthetic-gate", source={})

            with self.assertRaises(EvidenceManifestInvalid):
                module.finalize_gate_result(
                    {
                        "id": "synthetic-gate",
                        "status": "passed",
                        "secretScan": {
                            "status": "passed",
                            "scannedHighEntropyValues": "invalid",
                            "scannedCredentialValues": 0,
                            "redactedArtifacts": [],
                        },
                    },
                    run,
                    "/tmp/acceptance-plan.json",
                )
            run.close()

    def test_runtime_artifact_audit_rejects_binary_secret_without_rewrite(self) -> None:
        module = load_module()
        secret = "resolved-binary-secret"
        with tempfile.TemporaryDirectory() as tmp:
            run_dir = Path(tmp)
            artifact = run_dir / "evidence.bin"
            artifact.write_bytes(b"\x00prefix-" + secret.encode() + b"-suffix")

            leaked = module.audit_runtime_artifacts(
                run_dir,
                (secret,),
            )
            preserved_bytes = artifact.read_bytes()

        self.assertEqual(leaked, ["evidence.bin"])
        self.assertEqual(
            preserved_bytes,
            b"\x00prefix-" + secret.encode() + b"-suffix",
        )

    def test_runtime_artifact_audit_accepts_idempotently_redacted_log(self) -> None:
        module = load_module()
        secret = "resolved-provider-secret"
        raw_log = (
            "fn openai_headers(api_key: &str) -> HeaderMap {\n"
            f"authorization=Bearer {secret}\n"
        ).encode()
        redacted_log, changed = redact_artifact_bytes(raw_log, (secret,))

        with tempfile.TemporaryDirectory() as tmp:
            run_dir = Path(tmp)
            (run_dir / "desktop.log").write_bytes(redacted_log)
            leaked = module.audit_runtime_artifacts(run_dir, (secret,))

        self.assertTrue(changed)
        self.assertEqual(leaked, [])
        self.assertNotIn(secret.encode(), redacted_log)

    def test_runtime_artifact_audit_rejects_secret_path_without_removal(self) -> None:
        module = load_module()
        secret = "resolved-path-secret"
        with tempfile.TemporaryDirectory() as tmp:
            run_dir = Path(tmp)
            secret_parent = run_dir / f"evidence-{secret}"
            secret_parent.mkdir()
            artifact = secret_parent / "result.txt"
            artifact.write_text("safe content", encoding="utf-8")

            leaked = module.audit_runtime_artifacts(
                run_dir,
                (secret,),
            )

            self.assertTrue(artifact.exists())
            self.assertTrue(secret_parent.exists())

        expected_path = f"evidence-{secret}/result.txt"
        self.assertEqual(leaked, [expected_path])

    def test_runtime_artifact_audit_checks_hidden_artifacts_without_rewrite(self) -> None:
        module = load_module()
        secret = "resolved-hidden-secret"
        with tempfile.TemporaryDirectory() as tmp:
            run_dir = Path(tmp)
            artifact = run_dir / ".env"
            artifact.write_text(
                f"ACCEPTANCE_TOKEN={secret}\n",
                encoding="utf-8",
            )

            leaked = module.audit_runtime_artifacts(
                run_dir,
                (secret,),
            )

            content = artifact.read_text(encoding="utf-8")

        self.assertEqual(leaked, [".env"])
        self.assertIn(secret, content)

    def test_runtime_artifact_audit_checks_role_metadata(self) -> None:
        module = load_module()
        secret = "resolved-role-secret"
        with tempfile.TemporaryDirectory() as tmp:
            run_dir = Path(tmp)
            role_dir = run_dir / ".artifact-roles"
            role_dir.mkdir()
            artifact = role_dir / "report.json"
            artifact.write_text(
                json.dumps({"extra": secret}),
                encoding="utf-8",
            )

            leaked = module.audit_runtime_artifacts(
                run_dir,
                (secret,),
            )

        self.assertEqual(leaked, [".artifact-roles/report.json"])

    def test_runtime_artifact_audit_uses_canonical_json_redaction(self) -> None:
        module = load_module()
        with tempfile.TemporaryDirectory() as tmp:
            run_dir = Path(tmp)
            artifact = run_dir / "report.json"
            artifact.write_text(
                '{"outer":{"password":"1"}}',
                encoding="utf-8",
            )

            leaked = module.audit_runtime_artifacts(run_dir, ())

        self.assertEqual(leaked, ["report.json"])

    def test_runtime_artifact_audit_preserves_validated_compiler_graph(self) -> None:
        from tooling.acceptance.core.execution_graph import compile_graph

        module = load_module()
        graph = compile_graph({
            "auth-key-check": {"argv": ["true"]},
            "token-consumer": {"dependsOn": ["auth-key-check"], "argv": ["true"]},
        }, ["token-consumer"])
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            worktree = root / "repo"
            worktree.mkdir()
            store = EvidenceStore(root / "evidence", worktree=worktree)
            with store.begin_run("compiler-report", source={}) as run:
                ref = run.write_json("reports/plan.json", {"execution_graph": graph})
                original = store.resolve(ref).read_bytes()
                self.assertEqual(module.audit_runtime_artifacts(run.run_dir, ()), [])
                module.finalize_runtime_log(run, "compiler-report", "completed", ())
                run.finalize(result={"status": "passed"})
                self.assertEqual(store.resolve(ref).read_bytes(), original)
                self.assertEqual(store.read_json(ref)["execution_graph"], graph)
                self.assertEqual(module.audit_runtime_artifacts(
                    run.run_dir, ("auth-key-check",)), ["reports/plan.json"])
                self.assertEqual(store.resolve(ref).read_bytes(), original)

    def test_runtime_artifact_scan_rejects_symlink_without_following_it(
        self,
    ) -> None:
        module = load_module()
        secret = "resolved-symlink-secret"
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            run_dir = base / "run"
            run_dir.mkdir()
            external = base / "external.bin"
            original = b"\x00" + secret.encode()
            external.write_bytes(original)
            link = run_dir / "linked.bin"
            link.symlink_to(external)

            leaked = module.audit_runtime_artifacts(
                run_dir,
                (secret,),
            )

            self.assertEqual(external.read_bytes(), original)

        self.assertEqual(leaked, ["linked.bin"])

    def test_environment_gate_without_typed_runtime_evidence_is_unproven(
        self,
    ) -> None:
        module = load_module()

        result = module.standardize_result(
            {
                "id": "environment-gate",
                "status": "passed",
                "tier": "env-evidence",
                "completionStatus": "DONE",
                "proofStatus": "PROVEN",
            },
            "/tmp/acceptance-plan.json",
        )

        self.assertEqual(result["completionStatus"], "PARTIAL")
        self.assertEqual(result["proofStatus"], "UNPROVEN")

    def test_environment_gate_with_typed_runtime_evidence_is_proven(
        self,
    ) -> None:
        module = load_module()

        result = module.standardize_result(
            {
                "id": "environment-gate",
                "status": "passed",
                "tier": "env-evidence",
                "evidenceStatus": "PASS",
                "sourceArtifact": {"path": "reports/environment-gate.json"},
                "sourceArtifactKind": "acceptance-gate-evidence-report",
                "evidenceGateId": "environment-gate",
                "sourcePhase": "environment-proof",
                "sourceBom": ["ENV-01"],
                "sourceSpec": ["environment-runtime"],
                "sourceGate": "environment-gate",
                "manifest": {
                    "state": "FIXTURE_READY",
                    "runId": "runtime-run",
                },
            },
            "/tmp/acceptance-plan.json",
        )

        self.assertEqual(result["completionStatus"], "DONE")
        self.assertEqual(result["proofStatus"], "PROVEN")

    def test_environment_gate_rejects_noncanonical_evidence_kind(self) -> None:
        module = load_module()

        result = module.standardize_result(
            {
                "id": "environment-gate",
                "status": "passed",
                "tier": "env-evidence",
                "evidenceStatus": "PASS",
                "sourceArtifact": {"path": "reports/environment-gate.json"},
                "sourceArtifactKind": "forged-kind",
                "evidenceGateId": "environment-gate",
                "manifest": {
                    "state": "FIXTURE_READY",
                    "runId": "runtime-run",
                },
            },
            "/tmp/acceptance-plan.json",
        )

        self.assertEqual(result["completionStatus"], "PARTIAL")
        self.assertEqual(result["proofStatus"], "UNPROVEN")

    def test_development_result_preserves_declared_partial_state(self) -> None:
        module = load_module()
        result = module.standardize_result(
            {
                "id": "development-gate",
                "status": "passed",
                "completionStatus": "PARTIAL",
                "proofStatus": "UNPROVEN",
                "tier": "env-evidence",
                "sourceArtifact": {"path": "reports/development-gate.json"},
                "sourceArtifactKind": "acceptance-gate-evidence-report",
                "evidenceGateId": "development-gate",
                "evidenceStatus": "PASS",
                "manifest": {
                    "state": "FIXTURE_READY",
                    "runId": "runtime-run",
                },
                "traceability": {"status": "complete"},
            },
            "/tmp/acceptance-plan.json",
            execution_policy="development",
        )

        self.assertEqual(result["completionStatus"], "PARTIAL")
        self.assertEqual(result["proofStatus"], "UNPROVEN")

    def test_development_static_result_keeps_not_required_traceability(
        self,
    ) -> None:
        module = load_module()
        result = module.standardize_result(
            {
                "id": "development-static",
                "status": "passed",
                "cleanupStatus": "not-required",
            },
            "/tmp/acceptance-plan.json",
            execution_policy="development",
        )

        self.assertEqual(result["completionStatus"], "DONE")
        self.assertEqual(result["proofStatus"], "NOT_APPLICABLE")
        self.assertEqual(result["traceability"]["status"], "not-required")
        self.assertEqual(result["verificationClass"], "SOURCE_CHECK")
        self.assertEqual(result["artifactKind"], "development-source-result")

    def test_development_result_preserves_check_strength(self) -> None:
        module = load_module()
        for metadata, expected_class, expected_kind, expected_proof in (
            ({"tier": "ci-structure"}, "STRUCTURAL_CHECK", "development-structural-result",
             "NOT_APPLICABLE"),
            ({"environment": "native-runtime", "tier": "env-evidence"},
             "FUNCTIONAL_CHECK", "development-functional-result", "UNPROVEN"),
            ({"verificationClass": "UX_REVIEW"}, "UX_REVIEW", "development-ux-result",
             "NOT_APPLICABLE"),
        ):
            with self.subTest(metadata=metadata):
                result = module.standardize_result(
                    {"id": "check", "status": "passed", **metadata},
                    {"kind": "manual"}, execution_policy="development",
                )
                self.assertEqual(result["verificationClass"], expected_class)
                self.assertEqual(result["artifactKind"], expected_kind)
                self.assertEqual(result["proofStatus"], expected_proof)
                self.assertEqual(
                    module.standardize_result(
                        result, {"kind": "manual"}, execution_policy="development",
                    ),
                    result,
                )

    def test_development_source_prerequisite_keeps_original_class(self) -> None:
        module = load_module()
        source = {"commit": "a" * 40, "workspaceDigest": "clean"}
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            store = EvidenceStore(root / "artifacts", worktree=root / "repo")
            run = store.begin_run("source-producer", source=source)
            try:
                result = module.record_development_result(
                    {"id": "source-producer", "status": "passed", "environment": "local",
                     "cleanupStatus": "not-required"},
                    run, {"kind": "manual"}, "WORK-01",
                )
                refs, unproven = module.prerequisite_results(
                    {"id": "consumer", "dependsOn": ["source-producer"]}, [result],
                    source, store, execution_policy="development",
                )
                self.assertEqual(unproven, [])
                self.assertEqual(refs[0]["developmentManifest"], result["developmentManifest"])
                self.assertEqual(result["verificationClass"], "SOURCE_CHECK")
                with self.assertRaisesRegex(ValueError, "prerequisite source or proof mismatch"):
                    module.prerequisite_results(
                        {"id": "consumer", "dependsOn": ["source-producer"]},
                        [{**result, "verificationClass": "FUNCTIONAL_CHECK",
                          "artifactKind": "development-functional-result"}],
                        source, store, execution_policy="development",
                    )
            finally:
                run.close()

    def test_development_result_emits_a_durable_runner_manifest(self) -> None:
        module = load_module()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            worktree = root / "repo"
            worktree.mkdir()
            store = EvidenceStore(root / "artifacts", worktree=worktree)
            run = store.begin_run("development-gate", source={})
            result = module.record_development_result(
                {
                    "id": "development-gate",
                    "status": "passed",
                    "verificationClass": "FUNCTIONAL_CHECK",
                },
                run,
                {"kind": "manual"},
                "WORK-01",
            )
            manifest_ref = ArtifactRef.from_dict(result["developmentManifest"])
            manifest = json.loads(
                (run.run_dir / manifest_ref.path).read_text(encoding="utf-8")
            )
            run.close()

        self.assertEqual(manifest["artifactKind"], "acceptance-run-manifest")
        self.assertEqual(manifest["state"], "DURABLE")
        self.assertEqual(manifest["result"]["workItemId"], "WORK-01")
        self.assertEqual(
            manifest["result"]["developmentArtifact"]["path"],
            "development/result.json",
        )
        self.assertEqual(
            manifest["result"]["developmentArtifact"]["sha256"],
            result["developmentArtifact"]["sha256"],
        )

    def test_development_artifacts_follow_machine_root_override(self) -> None:
        module = load_module()
        with tempfile.TemporaryDirectory() as tmp, mock.patch.dict(
            os.environ,
            {"PT_MACHINE_DEV_ROOT": tmp},
            clear=False,
        ):
            self.assertEqual(
                module.development_artifact_root("WORK-01", "workspace"),
                Path(tmp) / "workspaces/workspace/workflow/WORK-01/artifacts",
            )

    def test_development_run_finalizes_complete_closure_context(self) -> None:
        module = load_module()
        from tooling.acceptance.core import source_identity

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            store = EvidenceStore(root / "artifacts", worktree=module.REPO_ROOT)
            source = source_identity(module.REPO_ROOT)
            gate_run = store.begin_run("development-gate", source=source)
            gate_run.finalize(
                result={"status": "passed"},
                runtime={},
            )
            gate_manifest = gate_run.manifest_ref
            gate_run.close()
            aggregate = store.begin_run("development-run", source=source)
            report = {
                "artifactKind": "development-functional-run",
                "executionPolicy": "development",
                "source": source,
                "completionStatus": "DONE",
                "proofStatus": "NOT_APPLICABLE",
                "results": [
                    {
                        "id": "development-gate",
                        "developmentManifest": gate_manifest.to_dict(),
                    }
                ],
            }
            report_ref = aggregate.write_json(
                "reports/run.json",
                report,
                role="run",
            )
            manifest_ref = module.finalize_development_run(
                report,
                aggregate,
                report_ref,
                {
                    "execution": {
                        "formalPlan": "docs/plan.md",
                        "planId": "PLAN-01",
                        "currentTaskId": "TASK-01",
                        "closure": "closure-01",
                    }
                },
                "docs/plan.md",
                "WORK-01",
                "JOURNEY-01",
            )
            manifest = json.loads(
                (aggregate.run_dir / manifest_ref.path).read_text(encoding="utf-8")
            )
            context_ref = ArtifactRef.from_dict(
                manifest["artifacts"]["development-run-manifest"]
            )
            context = json.loads(
                (aggregate.run_dir / context_ref.path).read_text(encoding="utf-8")
            )
            aggregate.close()

        self.assertEqual(manifest["artifactKind"], "acceptance-run-manifest")
        self.assertEqual(context["schemaVersion"], 2)
        self.assertEqual(context["planId"], "PLAN-01")
        self.assertEqual(context["taskId"], "TASK-01")
        self.assertEqual(context["closureId"], "closure-01")
        self.assertEqual(context["journeyId"], "JOURNEY-01")
        self.assertEqual(context["gateIds"], ["development-gate"])

    def test_environment_report_without_phase_bom_spec_is_unproven(self) -> None:
        module = load_module()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            worktree = root / "repo"
            worktree.mkdir()
            store = EvidenceStore(root / "artifacts", worktree=worktree)
            run = store.begin_run("environment-gate", source={})
            report = new_report("environment-gate")
            report.status = "PASS"
            report.write(run.run_dir / "reports" / "environment-gate.json")

            result = module.enrich_result_with_run_artifacts(
                {
                    "id": "environment-gate",
                    "status": "passed",
                    "tier": "env-evidence",
                    "manifest": {
                        "state": "FIXTURE_READY",
                        "runId": "runtime-run",
                    },
                },
                run,
            )
            result = module.standardize_result(
                result,
                "/tmp/acceptance-plan.json",
            )
            run.close()

        self.assertEqual(
            result["sourceArtifactKind"],
            "acceptance-gate-evidence-report",
        )
        self.assertEqual(result["evidenceStatus"], "PASS")
        self.assertEqual(result["evidenceGateId"], "environment-gate")
        self.assertEqual(result["completionStatus"], "PARTIAL")
        self.assertEqual(result["proofStatus"], "UNPROVEN")
        self.assertEqual(result["traceability"]["status"], "missing")
        self.assertEqual(
            result["traceability"]["missingFields"],
            ["sourcePhase", "sourceBom", "sourceSpec"],
        )

    def test_canonical_blocked_gate_report_preserves_blocked_result(self) -> None:
        module = load_module()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            worktree = root / "repo"
            worktree.mkdir()
            store = EvidenceStore(root / "artifacts", worktree=worktree)
            run = store.begin_run("blocked-gate", source={})
            report = new_report(
                "blocked-gate",
                phase="runtime preflight",
                bom=("ENV-01",),
                spec=("environment-runtime",),
            )
            report.status = "BLOCKED"
            report.error = "required runtime is unavailable"
            report.error_type = "BlockedError"
            report.blocked_reason = "required runtime is unavailable"
            report.blocked_resource = "runtime-cell:synthetic"
            report.write(run.run_dir / "reports" / "blocked-gate.json")

            result = module.enrich_result_with_run_artifacts(
                {
                    "id": "blocked-gate",
                    "status": "failed",
                    "exit_code": 2,
                    "tier": "ci-cheap",
                    "cleanupStatus": "not-required",
                    "timedOut": False,
                },
                run,
            )
            result = module.standardize_result(
                result,
                "/tmp/acceptance-plan.json",
            )
            run.close()

        self.assertEqual(result["status"], "blocked")
        self.assertEqual(result["completionStatus"], "BLOCKED")
        self.assertEqual(result["proofStatus"], "UNPROVEN")
        self.assertFalse(result["sampleEmissionAllowed"])
        self.assertEqual(
            result["blockedReason"],
            "required runtime is unavailable",
        )
        self.assertEqual(
            result["blockedResource"],
            "runtime-cell:synthetic",
        )

    def test_validation_artifact_does_not_replace_environment_report(
        self,
    ) -> None:
        module = load_module()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            worktree = root / "repo"
            worktree.mkdir()
            store = EvidenceStore(root / "artifacts", worktree=worktree)
            run = store.begin_run("environment-gate", source={})
            run.write_json(
                "reports/environment-validation.json",
                {
                    "artifactKind": "environment-validation",
                    "status": "pass",
                    "completionStatus": "DONE",
                    "proofStatus": "PROVEN",
                    "sampleEmissionAllowed": False,
                    "phase": "environment-proof",
                    "bom": ["ENV-01"],
                    "spec": ["environment-runtime"],
                    "gate": "environment-gate",
                },
                role="validation",
            )
            report = new_report("environment-gate")
            report.add_assertion("fixture-observation", True)
            report.status = "PASS"
            report.write(run.run_dir / "reports" / "environment-gate.json")

            result = module.enrich_result_with_run_artifacts(
                {
                    "id": "environment-gate",
                    "status": "passed",
                    "tier": "env-evidence",
                    "manifest": {
                        "state": "FIXTURE_READY",
                        "runId": "runtime-run",
                    },
                },
                run,
            )
            result = module.standardize_result(
                result,
                "/tmp/acceptance-plan.json",
            )
            run.close()

        self.assertEqual(
            result["sourceArtifactKind"],
            "acceptance-gate-evidence-report",
        )
        self.assertEqual(
            result["sourceArtifact"]["path"],
            "reports/environment-gate.json",
        )
        self.assertEqual(result["sourcePhase"], "environment-proof")
        self.assertEqual(result["sourceBom"], ["ENV-01"])
        self.assertEqual(result["sourceSpec"], ["environment-runtime"])
        self.assertEqual(result["sourceGate"], "environment-gate")
        self.assertEqual(result["completionStatus"], "DONE")
        self.assertEqual(result["proofStatus"], "PROVEN")
        self.assertTrue(result["sampleEmissionAllowed"])

    def test_environment_report_propagates_typed_runtime_manifest(
        self,
    ) -> None:
        module = load_module()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            worktree = root / "repo"
            worktree.mkdir()
            store = EvidenceStore(root / "artifacts", worktree=worktree)
            run = store.begin_run("environment-gate", source={})
            report = new_report(
                "environment-gate",
                phase="environment-proof",
                bom=("ENV-01",),
                spec=("environment-runtime",),
            )
            report.manifest = {
                "state": "FIXTURE_READY",
                "runId": "runtime-run",
            }
            report.add_assertion("fixture-observation", True)
            report.status = "PASS"
            report.write(
                run.run_dir / "reports" / "environment-gate.json"
            )

            result = module.enrich_result_with_run_artifacts(
                {
                    "id": "environment-gate",
                    "status": "passed",
                    "tier": "env-evidence",
                },
                run,
            )
            result = module.standardize_result(
                result,
                "/tmp/acceptance-plan.json",
            )
            run.close()

        self.assertEqual(
            {
                "state": "FIXTURE_READY",
                "runId": "runtime-run",
            },
            result["manifest"],
        )
        self.assertEqual("DONE", result["completionStatus"])
        self.assertEqual("PROVEN", result["proofStatus"])
        self.assertTrue(result["sampleEmissionAllowed"])

    def test_environment_cleanup_report_is_not_primary_gate_evidence(
        self,
    ) -> None:
        module = load_module()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            worktree = root / "repo"
            worktree.mkdir()
            store = EvidenceStore(root / "artifacts", worktree=worktree)
            run = store.begin_run("environment-gate", source={})
            run.write_json(
                "reports/provisioner-cleanup.json",
                {
                    "artifactKind": "acceptance-provisioner-cleanup-result",
                    "gateId": "environment-gate",
                    "status": "passed",
                    "completionStatus": "DONE",
                    "proofStatus": "PROVEN",
                },
                role="provisioner-cleanup",
            )
            result = module.enrich_result_with_run_artifacts(
                {
                    "id": "environment-gate",
                    "status": "failed",
                    "tier": "env-evidence",
                },
                run,
            )
            run.close()

        self.assertNotIn("sourceArtifact", result)
        self.assertNotIn("evidenceStatus", result)
        self.assertNotIn("evidenceGateId", result)
        self.assertEqual(
            result["reason"],
            "Gate exited without a canonical acceptance evidence report",
        )
        self.assertEqual(
            result["evidenceArtifacts"][0]["artifactKind"],
            "acceptance-provisioner-cleanup-result",
        )

    def test_passed_static_gate_keeps_auxiliary_artifact_non_authoritative(
        self,
    ) -> None:
        module = load_module()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            worktree = root / "repo"
            worktree.mkdir()
            store = EvidenceStore(root / "artifacts", worktree=worktree)
            run = store.begin_run("acceptance-plan-self", source={})
            run.write_json(
                "reports/acceptance-plan-self.json",
                {
                    "changed_paths": [],
                    "impacted_features": [],
                    "selected_gates": [],
                    "range": "HEAD",
                },
                role="plan",
            )
            result = module.enrich_result_with_run_artifacts(
                {
                    "id": "acceptance-plan-self",
                    "status": "passed",
                    "tier": "ci-structure",
                },
                run,
            )
            result = module.standardize_result(
                result,
                "/tmp/acceptance-plan.json",
                execution_policy="development",
            )
            run.close()

        self.assertNotIn("sourceArtifact", result)
        self.assertNotIn("sourceArtifactKind", result)
        self.assertNotIn("evidenceGateId", result)
        self.assertNotIn("evidenceStatus", result)
        self.assertEqual(len(result["evidenceArtifacts"]), 1)
        self.assertEqual(result["traceability"]["status"], "not-required")
        self.assertEqual(result["completionStatus"], "DONE")
        self.assertEqual(result["proofStatus"], "NOT_APPLICABLE")

    def test_failed_gate_cannot_retain_proven_status(self) -> None:
        module = load_module()

        result = module.standardize_result(
            {
                "id": "failed-gate",
                "status": "failed",
                "completionStatus": "DONE",
                "proofStatus": "PROVEN",
            },
            "/tmp/acceptance-plan.json",
        )

        self.assertEqual(result["completionStatus"], "PARTIAL")
        self.assertEqual(result["proofStatus"], "UNPROVEN")

    def test_provisioning_failure_retains_resolved_secret_context(self) -> None:
        module = load_module()

        class FailingProvisioner:
            resolved_credential_values = ("resolved-secret",)

            def provision(self, _gate_id: str) -> None:
                raise RuntimeError("provisioning failed after credential resolution")

        provisioner = FailingProvisioner()
        with self.assertRaisesRegex(RuntimeError, "after credential resolution"):
            module.provision_environment(
                "home-station",
                "environment-gate",
                provisioner,
            )

        self.assertEqual(
            module.credential_values(provisioner),
            ("resolved-secret",),
        )

    def test_selected_gates_from_plan_expands_gate_ids_from_definitions(self) -> None:
        module = load_module()

        gates = module.selected_gates_from_plan(
            {
                "selected_gates": [
                    "desktop-performance-cohort-gate",
                    {
                        "id": "desktop-performance-sampler-gate",
                        "timeout_seconds": 42,
                    },
                ]
            },
            {
                "desktop-performance-cohort-gate": {
                    "command": "python3 tooling/scripts/desktop-performance-cohort-gate.py",
                    "timeout_seconds": 600,
                    "tier": "env-evidence",
                },
                "desktop-performance-sampler-gate": {
                    "command": "python3 tooling/scripts/desktop-performance-sampler-gate.py",
                    "timeout_seconds": 600,
                    "tier": "local-evidence",
                },
            },
        )

        self.assertEqual([gate["id"] for gate in gates], ["desktop-performance-cohort-gate", "desktop-performance-sampler-gate"])
        self.assertEqual(gates[0]["command"], "python3 tooling/scripts/desktop-performance-cohort-gate.py")
        self.assertEqual(gates[1]["command"], "python3 tooling/scripts/desktop-performance-sampler-gate.py")
        self.assertEqual(gates[1]["timeout_seconds"], 42)

    def test_explicit_gate_cannot_bypass_stale_plan_entry(self) -> None:
        module = load_module()

        with self.assertRaisesRegex(SystemExit, "stale or conflicting command"):
            module.resolve_requested_gates(
                {"selected_gates": [{
                    "id": "chat-native-visible-static",
                    "command": "python3 -m unittest stale_suite",
                }]},
                {"chat-native-visible-static": {
                    "command": (
                        "python3 -m unittest "
                        "tooling.acceptance.gates.chat."
                        "native_runtime_cell_runner_test"
                    ),
                    "tier": "ci-cheap",
                }},
                ["chat-native-visible-static"],
            )

    def test_plan_gate_preserves_required_runtime_cells_from_catalog(self) -> None:
        module = load_module()

        gate = module.plan_gate_from_entry(
            {
                "id": "native-gate",
                "command": "python3 default.py",
                "timeout_seconds": 42,
            },
            {
                "native-gate": {
                    "command": "python3 default.py",
                    "requiredRuntimeCells": [
                        "desktop-macos-native",
                        "desktop-linux-native",
                    ],
                },
            },
        )

        self.assertEqual(gate["command"], "python3 default.py")
        self.assertEqual(gate["timeout_seconds"], 42)
        self.assertEqual(
            gate["requiredRuntimeCells"],
            ["desktop-macos-native", "desktop-linux-native"],
        )

    def test_gate_preserves_installed_runtime_cell_artifact(self) -> None:
        module = load_module()

        gate = module.gate_from_definition(
            "installed-native-gate",
            {
                "argv": ["python3", "installed_gate.py"],
                "requiredRuntimeCells": ["desktop-linux-native"],
                "runtimeCellArtifact": "installed-appimage",
            },
        )

        self.assertEqual(gate["runtimeCellArtifact"], "installed-appimage")

    def test_runtime_cell_artifact_requires_declared_cell(self) -> None:
        module = load_module()

        with self.assertRaisesRegex(
            SystemExit,
            "runtimeCellArtifact requires requiredRuntimeCells",
        ):
            module.gate_from_definition(
                "invalid-installed-gate",
                {
                    "argv": ["python3", "installed_gate.py"],
                    "runtimeCellArtifact": "installed-appimage",
                },
            )

    def test_plan_gate_rejects_stale_launch_form(self) -> None:
        module = load_module()

        with self.assertRaisesRegex(
            SystemExit,
            "stale or conflicting command",
        ):
            module.plan_gate_from_entry(
                {
                    "id": "native-gate",
                    "command": "python3 stale.py",
                },
                {
                    "native-gate": {
                        "command": "python3 current.py",
                    },
                },
            )

    def test_runtime_cell_selection_is_explicit_and_declared(self) -> None:
        module = load_module()
        gate = {
            "id": "native-gate",
            "requiredRuntimeCells": [
                "desktop-macos-native",
                "desktop-linux-native",
            ],
        }

        self.assertEqual(
            module.select_runtime_cell(gate, "desktop-linux-native"),
            "desktop-linux-native",
        )
        with self.assertRaisesRegex(SystemExit, "requires explicit"):
            module.select_runtime_cell(gate, "")
        with self.assertRaisesRegex(SystemExit, "does not declare"):
            module.select_runtime_cell(gate, "desktop-windows-native")
        self.assertEqual(
            module.select_runtime_cell(
                {"id": "local-gate"},
                "desktop-macos-native",
            ),
            "",
        )

    def test_enrich_result_with_evidence_from_log_artifact(self) -> None:
        module = load_module()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            worktree = root / "repo"
            worktree.mkdir()
            store = EvidenceStore(root / "artifacts", worktree=worktree)
            run = store.begin_run("desktop-performance-sampler-gate", source={})
            list_artifact_path = run.run_dir / "evidence/restart-snapshots.json"
            list_artifact_path.parent.mkdir(parents=True)
            list_artifact_path.write_text(
                json.dumps([{"phase": "after-restart"}]),
                encoding="utf-8",
            )
            artifact_path = run.run_dir / "reports/desktop-performance-sampler-gate-latest.json"
            artifact_path.parent.mkdir(parents=True)
            artifact_path.write_text(
                json.dumps(
                    {
                        "artifactKind": "desktop-performance-sampler-gate",
                        "status": "diagnostic incomplete",
                        "completionStatus": "PARTIAL",
                        "proofStatus": "UNPROVEN",
                        "phase": "P0c",
                        "bom": ["BOM-GATE-02"],
                        "spec": ["SPEC-GATE-02"],
                        "gate": "Final report must fail closed until runtime evidence is proven",
                        "reason": "runtime evidence missing",
                        "details": [
                            {
                                "step": "desktop-gateway",
                                "status": "fail",
                                "reason": "connection refused",
                                "url": "http://127.0.0.1:3030",
                            }
                        ],
                        "issue_breakdown": [
                            {
                                "category": "matrix",
                                "failedStep": "matrix",
                                "summary": "matrix evidence missing",
                                "proofImpact": "P0c remains PARTIAL/UNPROVEN.",
                            }
                        ],
                        "recommended_review_commands": [
                            {
                                "purpose": "Re-run final report.",
                                "command": "python3 tooling/scripts/desktop-performance-sampler-gate.py",
                            }
                        ],
                    }
                ),
                encoding="utf-8",
            )
            result = module.enrich_result_with_run_artifacts(
                {
                    "id": "desktop-performance-sampler-gate",
                    "command": "python3 tooling/scripts/desktop-performance-sampler-gate.py",
                    "status": "failed",
                },
                run,
            )
            run.close()

        self.assertEqual(result["sourceArtifactKind"], "desktop-performance-sampler-gate")
        self.assertEqual(
            result["sourceArtifact"]["path"],
            "reports/desktop-performance-sampler-gate-latest.json",
        )
        self.assertEqual(result["completionStatus"], "PARTIAL")
        self.assertEqual(result["proofStatus"], "UNPROVEN")
        self.assertEqual(result["phase"], "P0c")
        self.assertEqual(result["sourcePhase"], "P0c")
        self.assertEqual(result["bom"], ["BOM-GATE-02"])
        self.assertEqual(result["sourceBom"], ["BOM-GATE-02"])
        self.assertEqual(result["spec"], ["SPEC-GATE-02"])
        self.assertEqual(result["sourceSpec"], ["SPEC-GATE-02"])
        self.assertEqual(result["sourceGate"], "Final report must fail closed until runtime evidence is proven")
        self.assertEqual(result["details"][0]["step"], "desktop-gateway")
        self.assertEqual(result["evidenceDetails"][0]["reason"], "connection refused")
        self.assertEqual(result["evidenceArtifacts"][0]["jsonValueType"], "array")
        self.assertEqual(result["evidenceArtifacts"][0]["itemCount"], 1)
        self.assertEqual(result["evidenceArtifacts"][1]["details"][0]["url"], "http://127.0.0.1:3030")
        self.assertEqual(result["issue_breakdown"][0]["category"], "matrix")
        self.assertEqual(
            result["recommended_review_commands"][0]["command"],
            "python3 tooling/scripts/desktop-performance-sampler-gate.py",
        )

    def test_build_run_report_marks_failed_run_unproven(self) -> None:
        module = load_module()
        report = module.build_run_report(
            "tooling/acceptance/reports/latest-plan.json",
            [
                {
                    "id": "static-gate",
                    "status": "passed",
                },
                {
                    "id": "desktop-performance-sampler-gate",
                    "status": "failed",
                    "reason": "runtime evidence missing",
                    "sourceArtifact": "tooling/acceptance/reports/desktop-performance-sampler-gate-latest.json",
                    "sourceArtifactKind": "desktop-performance-sampler-gate",
                    "sourcePhase": "P0c",
                    "sourceBom": ["BOM-GATE-02"],
                    "sourceSpec": ["SPEC-GATE-02"],
                    "sourceGate": "Final report must fail closed until runtime evidence is proven",
                    "details": [
                        {
                            "step": "desktop-gateway",
                            "status": "fail",
                            "reason": "connection refused",
                        }
                    ],
                    "issue_breakdown": [
                        {
                            "category": "matrix",
                            "failedStep": "matrix",
                            "summary": "matrix evidence missing",
                            "proofImpact": "P0c remains PARTIAL/UNPROVEN.",
                        }
                    ],
                    "recommended_review_commands": [
                        {
                            "purpose": "Re-run final report.",
                            "command": "python3 tooling/scripts/desktop-performance-sampler-gate.py",
                        }
                    ],
                },
            ],
        )

        self.assertEqual(report["artifactKind"], "acceptance-run")
        self.assertEqual(report["sourceArtifact"], "tooling/acceptance/reports/latest-plan.json")
        self.assertEqual(report["summary"]["total"], 2)
        self.assertEqual(report["summary"]["passed"], 1)
        self.assertEqual(report["summary"]["failed"], 1)
        self.assertEqual(report["summary"]["missingResultTraceability"], 0)
        self.assertFalse(report["summary"]["sampleEmissionAllowed"])
        self.assertFalse(report["sampleEmissionAllowed"])
        self.assertEqual(report["resultTraceabilityState"]["status"], "pass")
        self.assertEqual(report["resultTraceabilityState"]["completionStatus"], "DONE")
        self.assertEqual(report["resultTraceabilityState"]["proofStatus"], "PROVEN")
        self.assertFalse(report["resultTraceabilityState"]["sampleEmissionAllowed"])
        self.assertEqual(report["resultTraceabilityState"]["missingTraceabilityCount"], 0)
        self.assertEqual(report["results"][0]["artifactKind"], "acceptance-gate-result")
        self.assertEqual(
            report["results"][0]["artifactPath"],
            {
                "plan": "tooling/acceptance/reports/latest-plan.json",
                "resultGateId": "static-gate",
            },
        )
        self.assertEqual(report["results"][0]["traceability"]["status"], "not-required")
        self.assertEqual(report["results"][1]["artifactKind"], "acceptance-gate-result")
        self.assertEqual(
            report["results"][1]["artifactPath"],
            "tooling/acceptance/reports/desktop-performance-sampler-gate-latest.json",
        )
        self.assertEqual(report["results"][1]["traceability"]["status"], "complete")
        self.assertEqual(report["results"][1]["traceability"]["sourcePhase"], "P0c")
        self.assertEqual(report["completionStatus"], "PARTIAL")
        self.assertEqual(report["proofStatus"], "UNPROVEN")
        self.assertEqual(report["sourcePhases"], ["P0c"])
        self.assertEqual(report["sourceBom"], ["BOM-GATE-02"])
        self.assertEqual(report["sourceSpec"], ["SPEC-GATE-02"])
        self.assertEqual(report["sourceGates"], ["Final report must fail closed until runtime evidence is proven"])
        self.assertEqual(report["issue_breakdown"][0]["category"], "matrix")
        self.assertEqual(report["issue_breakdown"][0]["acceptanceGateId"], "desktop-performance-sampler-gate")
        self.assertEqual(
            report["issue_breakdown"][0]["sourceArtifact"],
            "tooling/acceptance/reports/desktop-performance-sampler-gate-latest.json",
        )
        self.assertEqual(report["issue_breakdown"][0]["sourceArtifactKind"], "desktop-performance-sampler-gate")
        self.assertEqual(report["issue_breakdown"][0]["sourcePhase"], "P0c")
        self.assertEqual(report["issue_breakdown"][0]["sourceBom"], ["BOM-GATE-02"])
        self.assertEqual(report["issue_breakdown"][0]["sourceSpec"], ["SPEC-GATE-02"])
        self.assertEqual(
            report["issue_breakdown"][0]["sourceGate"],
            "Final report must fail closed until runtime evidence is proven",
        )
        self.assertEqual(report["issue_breakdown"][0]["details"][0]["step"], "desktop-gateway")
        self.assertEqual(report["issue_breakdown"][0]["evidenceDetails"][0]["reason"], "connection refused")
        self.assertEqual(
            report["recommended_review_commands"][0]["command"],
            "python3 tooling/scripts/desktop-performance-sampler-gate.py",
        )

    def test_build_run_report_keeps_empty_and_dry_run_unproven(self) -> None:
        module = load_module()
        empty = module.build_run_report(
            "tooling/acceptance/reports/latest-plan.json",
            [],
        )
        dry_run = module.build_run_report(
            "tooling/acceptance/reports/latest-plan.json",
            [
                {
                    "id": "synthetic-gate",
                    "status": "dry-run",
                }
            ],
        )

        for report in (empty, dry_run):
            self.assertEqual(report["completionStatus"], "PARTIAL")
            self.assertEqual(report["proofStatus"], "UNPROVEN")
            self.assertFalse(report["sampleEmissionAllowed"])

    def test_build_run_report_binds_aggregate_source_identity(self) -> None:
        module = load_module()
        source = {
            "commit": "a" * 40,
            "workspaceDigest": "clean",
            "canonicalWorktreeHash": "workspace",
        }

        report = module.build_run_report(
            "tooling/acceptance/reports/latest-plan.json",
            [{"id": "synthetic-gate", "status": "passed"}],
            source=source,
        )

        self.assertEqual(report["source"], source)

    def test_enrich_result_derives_reason_from_source_issue_when_artifact_reason_missing(self) -> None:
        module = load_module()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            worktree = root / "repo"
            worktree.mkdir()
            store = EvidenceStore(root / "artifacts", worktree=worktree)
            run = store.begin_run("desktop-anchor-inventory-gate", source={})
            artifact_path = run.run_dir / "reports/desktop-anchor-inventory.json"
            artifact_path.parent.mkdir(parents=True)
            artifact_path.write_text(
                json.dumps(
                    {
                        "artifactKind": "desktop-anchor-inventory",
                        "status": "diagnostic incomplete",
                        "completionStatus": "PARTIAL",
                        "proofStatus": "UNPROVEN",
                        "phase": "P0b-1",
                        "bom": ["BOM-SMP-01"],
                        "spec": ["SPEC-ANCHOR-01"],
                        "gate": "Anchor inventory must preserve DOM evidence diagnostics",
                        "issue_breakdown": [
                            {
                                "category": "dom-automation-evidence",
                                "failedStep": "desktop-anchor-inventory",
                                "summary": "DOM evidence loaded but remains UNPROVEN",
                                "proofImpact": "P0b-1 remains PARTIAL/UNPROVEN.",
                            }
                        ],
                    }
                ),
                encoding="utf-8",
            )
            result = module.enrich_result_with_run_artifacts(
                {
                    "id": "desktop-anchor-inventory-gate",
                    "command": "python3 tooling/scripts/desktop-anchor-inventory.py",
                    "status": "failed",
                },
                run,
            )
            run.close()

        self.assertEqual(result["sourceArtifactKind"], "desktop-anchor-inventory")
        self.assertEqual(result["reason"], "DOM evidence loaded but remains UNPROVEN")
        self.assertEqual(result["issue_breakdown"][0]["category"], "dom-automation-evidence")

    def test_build_run_report_counts_passed_but_unproven_evidence(self) -> None:
        module = load_module()
        report = module.build_run_report(
            "tooling/acceptance/reports/latest-plan.json",
            [
                {
                    "id": "static-gate",
                    "status": "passed",
                    "completionStatus": "DONE",
                    "proofStatus": "PROVEN",
                },
                {
                    "id": "desktop-telemetry-mirror-template-gate",
                    "status": "passed",
                    "evidenceStatus": "diagnostic incomplete",
                    "completionStatus": "PARTIAL",
                    "proofStatus": "UNPROVEN",
                    "sourceArtifact": "tooling/acceptance/reports/desktop-performance-latest.json",
                    "sourceArtifactKind": "desktop-performance-station-mirror",
                    "sourcePhase": "P0a-6/P0c-5",
                    "sourceBom": ["BOM-CAP-05", "BOM-RUN-05"],
                    "sourceSpec": ["SPEC-STA-03", "SPEC-MIRROR-01"],
                    "sourceGate": "Station mirror must be queried from the product sink before report proof is allowed",
                    "reason": "Station mirror has not been queried; raw event evidence remains unproven",
                    "issue_breakdown": [
                        {
                            "category": "station-mirror-source",
                            "failedStep": "station-query-template",
                            "summary": "Station mirror has not been queried; raw event evidence remains unproven",
                            "proofImpact": "P0a-6/P0c-5 remains PARTIAL/UNPROVEN until Station raw events and rollups are queried from the product sink.",
                        }
                    ],
                    "recommended_review_commands": [
                        {
                            "purpose": "Query Station telemetry into an explicit Dev/CI mirror.",
                            "command": (
                                "python3 tooling/scripts/desktop-telemetry-mirror.py "
                                "--output-prefix tooling/acceptance/reports/desktop-performance-station-mirror"
                            ),
                        }
                    ],
                },
            ],
        )

        self.assertEqual(report["summary"]["total"], 2)
        self.assertEqual(report["summary"]["passed"], 2)
        self.assertEqual(report["summary"]["failed"], 0)
        self.assertEqual(report["summary"]["partial"], 1)
        self.assertEqual(report["summary"]["unproven"], 1)
        self.assertEqual(report["summary"]["incomplete"], 1)
        self.assertEqual(report["summary"]["passedButUnproven"], 1)
        self.assertEqual(report["summary"]["missingResultTraceability"], 0)
        self.assertFalse(report["summary"]["sampleEmissionAllowed"])
        self.assertFalse(report["sampleEmissionAllowed"])
        self.assertEqual(report["results"][0]["traceability"]["status"], "not-required")
        self.assertEqual(report["results"][1]["traceability"]["status"], "complete")
        self.assertEqual(report["completionStatus"], "PARTIAL")
        self.assertEqual(report["proofStatus"], "UNPROVEN")
        self.assertEqual(report["sourcePhases"], ["P0a-6/P0c-5"])
        self.assertEqual(report["sourceBom"], ["BOM-CAP-05", "BOM-RUN-05"])
        self.assertEqual(report["sourceSpec"], ["SPEC-STA-03", "SPEC-MIRROR-01"])
        self.assertEqual(
            report["sourceGates"],
            ["Station mirror must be queried from the product sink before report proof is allowed"],
        )
        self.assertEqual(report["issue_breakdown"][0]["category"], "station-mirror-source")
        self.assertEqual(report["issue_breakdown"][0]["acceptanceGateId"], "desktop-telemetry-mirror-template-gate")
        self.assertEqual(
            report["issue_breakdown"][0]["sourceArtifact"],
            "tooling/acceptance/reports/desktop-performance-latest.json",
        )
        self.assertEqual(
            report["issue_breakdown"][0]["sourceArtifactKind"],
            "desktop-performance-station-mirror",
        )
        self.assertEqual(report["issue_breakdown"][0]["sourcePhase"], "P0a-6/P0c-5")
        self.assertEqual(report["issue_breakdown"][0]["sourceBom"], ["BOM-CAP-05", "BOM-RUN-05"])
        self.assertEqual(report["issue_breakdown"][0]["sourceSpec"], ["SPEC-STA-03", "SPEC-MIRROR-01"])
        self.assertEqual(report["issueBreakdown"], report["issue_breakdown"])
        self.assertEqual(
            report["recommended_review_commands"][0]["command"],
            (
                "python3 tooling/scripts/desktop-telemetry-mirror.py "
                "--output-prefix tooling/acceptance/reports/desktop-performance-station-mirror"
            ),
        )
        self.assertEqual(report["recommendedReviewCommands"], report["recommended_review_commands"])

    def test_build_run_report_marks_unproven_without_partial_incomplete(self) -> None:
        module = load_module()
        report = module.build_run_report(
            "tooling/acceptance/reports/latest-plan.json",
            [
                {
                    "id": "unproven-gate",
                    "status": "passed",
                    "completionStatus": "DONE",
                    "proofStatus": "UNPROVEN",
                    "reason": "evidence proof status is unproven",
                    "details": [
                        {
                            "step": "proof-state",
                            "status": "fail",
                            "reason": "proof status is UNPROVEN",
                        }
                    ],
                },
            ],
        )

        self.assertEqual(report["summary"]["partial"], 0)
        self.assertEqual(report["summary"]["unproven"], 1)
        self.assertEqual(report["summary"]["incomplete"], 1)
        self.assertEqual(report["summary"]["passedButUnproven"], 1)
        self.assertEqual(report["summary"]["missingResultTraceability"], 1)
        self.assertFalse(report["summary"]["sampleEmissionAllowed"])
        self.assertFalse(report["sampleEmissionAllowed"])
        self.assertEqual(report["resultTraceabilityState"]["status"], "diagnostic incomplete")
        self.assertEqual(report["resultTraceabilityState"]["completionStatus"], "PARTIAL")
        self.assertEqual(report["resultTraceabilityState"]["proofStatus"], "UNPROVEN")
        self.assertEqual(report["resultTraceabilityState"]["missingTraceabilityCount"], 1)
        self.assertEqual(report["resultTraceabilityState"]["missingTraceability"][0]["acceptanceGateId"], "unproven-gate")
        self.assertEqual(report["results"][0]["traceability"]["status"], "missing")
        self.assertIn("sourceArtifact", report["results"][0]["traceability"]["missingFields"])
        self.assertEqual(report["completionStatus"], "PARTIAL")
        self.assertEqual(report["proofStatus"], "UNPROVEN")
        self.assertEqual(report["issue_breakdown"][0]["category"], "acceptance-gate:unproven-gate")
        self.assertEqual(report["issue_breakdown"][0]["failedStep"], "unproven-gate")
        self.assertEqual(report["issue_breakdown"][0]["acceptanceGateId"], "unproven-gate")
        self.assertEqual(report["issue_breakdown"][0]["details"][0]["step"], "proof-state")
        self.assertEqual(report["issue_breakdown"][0]["evidenceDetails"][0]["status"], "fail")

    def test_build_run_report_never_allows_sample_emission_for_dry_run(self) -> None:
        module = load_module()
        report = module.build_run_report(
            "tooling/acceptance/plans/desktop-performance-phase0.json",
            [
                {
                    "id": "desktop-performance-matrix-gate",
                    "status": "dry-run",
                }
            ],
        )

        self.assertEqual(report["summary"]["dryRun"], 1)
        self.assertFalse(report["summary"]["sampleEmissionAllowed"])
        self.assertFalse(report["sampleEmissionAllowed"])
        self.assertEqual(module.acceptance_exit_code(report), 1)

    def test_render_markdown_exposes_sample_emission(self) -> None:
        module = load_module()
        report = module.build_run_report(
            "tooling/acceptance/reports/latest-plan.json",
            [
                {
                    "id": "desktop-performance-matrix-gate",
                    "status": "failed",
                    "completionStatus": "PARTIAL",
                    "proofStatus": "UNPROVEN",
                    "sourceArtifact": "tooling/acceptance/reports/desktop-performance-matrix-latest.json",
                    "sourceArtifactKind": "desktop-performance-matrix-gate",
                    "sourcePhase": "P0c-5",
                    "sourceBom": ["BOM-GATE-02"],
                    "sourceSpec": ["SPEC-GATE-02"],
                    "sourceGate": "Runtime matrix must fail closed until runtime samples are proven",
                }
            ],
        )

        markdown = module.render_markdown(report)

        self.assertIn("- Sample emission allowed: `False`", markdown)
        self.assertIn("desktop-performance-matrix-gate", markdown)

    def test_acceptance_exit_code_preserves_legacy_proven_semantics(self) -> None:
        module = load_module()
        proven_report = module.build_run_report(
            "tooling/acceptance/reports/latest-plan.json",
            [
                {
                    "id": "proven-gate",
                    "status": "passed",
                    "completionStatus": "DONE",
                    "proofStatus": "PROVEN",
                    "sampleEmissionAllowed": True,
                }
            ],
        )
        unproven_report = module.build_run_report(
            "tooling/acceptance/reports/latest-plan.json",
            [
                {
                    "id": "passed-but-unproven-gate",
                    "status": "passed",
                    "completionStatus": "PARTIAL",
                    "proofStatus": "UNPROVEN",
                    "sampleEmissionAllowed": False,
                    "sourceArtifact": "tooling/acceptance/reports/unproven.json",
                    "sourceArtifactKind": "unproven-evidence",
                    "sourcePhase": "P0x",
                    "sourceBom": ["BOM-X"],
                    "sourceSpec": ["SPEC-X"],
                    "sourceGate": "Unproven evidence must not let acceptance exit successfully",
                }
            ],
        )

        self.assertEqual(proven_report["proofStatus"], "PROVEN")
        self.assertEqual(proven_report["results"][0]["proofStatus"], "PROVEN")
        self.assertEqual(
            proven_report["resultTraceabilityState"]["proofStatus"],
            "PROVEN",
        )
        self.assertEqual(module.acceptance_exit_code(proven_report), 0)
        self.assertEqual(module.acceptance_exit_code(unproven_report), 1)

    def test_acceptance_exit_code_accepts_candidate_in_explicit_mode(self) -> None:
        module = load_module()
        report = module.build_run_report(
            "tooling/acceptance/reports/latest-plan.json",
            [
                {
                    "id": "agent-v2-kernel-foundation-e2e",
                    "status": "passed",
                    "completionStatus": "DONE",
                    "proofStatus": "CANDIDATE",
                    "sampleEmissionAllowed": True,
                }
            ],
            candidate_mode=True,
        )
        self.assertEqual(report["proofStatus"], "CANDIDATE")
        self.assertEqual(report["results"][0]["proofStatus"], "CANDIDATE")
        self.assertEqual(
            report["resultTraceabilityState"]["proofStatus"],
            "CANDIDATE",
        )
        self.assertEqual(
            module.acceptance_exit_code(report, candidate_mode=True),
            0,
        )
        self.assertEqual(module.acceptance_exit_code(report), 1)

    def test_blocked_result_is_distinct_from_failed_and_exits_two(self) -> None:
        module = load_module()
        report = module.build_run_report(
            "tooling/acceptance/reports/latest-plan.json",
            [
                {
                    "id": "environment-gate",
                    "status": "blocked",
                    "blockedReason": "credential missing",
                    "blockedResource": "credential-ref:env:TEST_PASSWORD",
                }
            ],
        )

        self.assertEqual(report["summary"]["blocked"], 1)
        self.assertEqual(report["summary"]["failed"], 0)
        self.assertEqual(report["completionStatus"], "BLOCKED")
        self.assertEqual(report["proofStatus"], "UNPROVEN")
        self.assertEqual(module.acceptance_exit_code(report), 2)

    def test_candidate_artifacts_are_required_only_after_gate_success(self) -> None:
        module = load_module()

        self.assertTrue(
            module.candidate_artifacts_required(
                {"status": "passed"},
                candidate_mode=True,
            )
        )
        for status in ("blocked", "failed", "dry-run"):
            with self.subTest(status=status):
                self.assertFalse(
                    module.candidate_artifacts_required(
                        {"status": status},
                        candidate_mode=True,
                    )
                )
        self.assertFalse(
            module.candidate_artifacts_required(
                {"status": "passed"},
                candidate_mode=False,
            )
        )

    def test_unexpected_provisioning_error_is_structured_failed_result(self) -> None:
        module = load_module()
        result = module.provisioning_failure_result(
            gate_id="environment-gate",
            command="run-gate",
            environment="home-station",
            tier="env-evidence",
            error=RuntimeError("provisioner exploded"),
            duration_seconds=0.1,
        )
        report = module.build_run_report(
            "tooling/acceptance/reports/latest-plan.json",
            [result],
        )
        self.assertEqual(result["status"], "failed")
        self.assertEqual(result["proofStatus"], "UNPROVEN")
        self.assertEqual(result["errorType"], "RuntimeError")
        self.assertEqual(report["completionStatus"], "PARTIAL")
        self.assertEqual(module.acceptance_exit_code(report), 1)

    def test_missing_environment_contract_produces_blocked_manifest(self) -> None:
        module = load_module()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            worktree = root / "repo"
            worktree.mkdir()
            environments = worktree / "environments"
            environments.mkdir()
            store = EvidenceStore(root / "artifacts", worktree=worktree)
            run = store.begin_run("test-gate", source={})
            with mock.patch.dict(
                os.environ,
                run.subprocess_environment(os.environ),
            ), mock.patch.object(module, "REPO_ROOT", worktree), mock.patch(
                "tooling.acceptance.core.ENVIRONMENTS_DIR",
                environments,
            ):
                provisioner, manifest, path = module.provision_environment(
                    "missing-environment",
                    "test-gate",
                )
            run.close()

        self.assertIsNone(provisioner)
        self.assertEqual(manifest["state"], "BLOCKED")
        self.assertEqual(
            manifest["blockedResource"],
            "environment-contract:missing-environment",
        )
        self.assertIsNotNone(path)

    def test_runtime_log_redaction_removes_resolved_secret_values(self) -> None:
        module = load_module()
        secret = "acceptance-secret-value"
        redacted = module.redact_runtime_text(
            f"raw output contained {secret}",
            (secret,),
        )
        self.assertNotIn(secret, redacted)
        self.assertIn("[REDACTED]", redacted)

    def test_short_secret_uses_key_aware_redaction_without_corrupting_numbers(self) -> None:
        module = load_module()
        redacted = module.redact_runtime_text(
            "count=1 password=1",
            ("1",),
        )
        self.assertIn("count=1", redacted)
        self.assertIn("password=[REDACTED]", redacted)

    def test_runtime_artifact_audit_detects_resolved_secret_values(self) -> None:
        module = load_module()
        secret = "artifact-secret-value"
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            artifact = root / "reports" / "gate.json"
            artifact.parent.mkdir(parents=True)
            artifact.write_text(
                json.dumps(
                    {
                        "message": f"leaked {secret}",
                        "password": "1",
                        "count": 1,
                    }
                ),
                encoding="utf-8",
            )
            leaked_paths = module.audit_runtime_artifacts(
                root,
                (secret,),
            )
            serialized = artifact.read_text(encoding="utf-8")

        self.assertEqual(leaked_paths, ["reports/gate.json"])
        self.assertIn(secret, serialized)
        self.assertIn('"count": 1', serialized)
        self.assertIn('"password": "1"', serialized)

    def test_runtime_secret_scan_redacts_high_entropy_canary_only(self) -> None:
        module = load_module()
        canary = "acceptance-canary-value-0123456789"
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            artifact = root / "reports" / "gate.json"
            artifact.parent.mkdir(parents=True)
            artifact.write_text(
                json.dumps(
                    {
                        "message": f"leaked {canary}",
                        "count": 1,
                    }
                ),
                encoding="utf-8",
            )
            leaked_paths = module.audit_runtime_artifacts(
                root,
                (canary, "1"),
            )
            serialized = artifact.read_text(encoding="utf-8")

        self.assertEqual(
            leaked_paths,
            ["reports/gate.json"],
        )
        self.assertIn(canary, serialized)
        self.assertIn('"count": 1', serialized)

    def test_registered_artifact_is_scanned_but_never_rewritten(self) -> None:
        module = load_module()
        secret = "registered-secret-value"
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            artifact = root / "roles" / "receiver-dom.json"
            artifact.parent.mkdir(parents=True)
            original = json.dumps({"message": secret}) + "\n"
            artifact.write_text(original, encoding="utf-8")
            role_dir = root / ".artifact-roles"
            role_dir.mkdir()
            (role_dir / "receiver-dom.json").write_text(
                json.dumps(
                    {
                        "role": "receiver-dom",
                        "artifact": {
                            "path": "roles/receiver-dom.json",
                        },
                    }
                ),
                encoding="utf-8",
            )
            leaked_paths = module.audit_runtime_artifacts(
                root,
                (secret,),
            )
            serialized = artifact.read_text(encoding="utf-8")

        self.assertEqual(leaked_paths, ["roles/receiver-dom.json"])
        self.assertEqual(serialized, original)

    def test_finalize_runtime_log_discards_unregistered_secret_artifact(
        self,
    ) -> None:
        module = load_module()
        secret = "runtime-secret-value"
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            worktree = root / "repo"
            worktree.mkdir()
            store = EvidenceStore(root / "artifacts", worktree=worktree)
            run = store.begin_run("runtime-gate", source={})
            artifact = run.run_dir / "reports" / "runtime.json"
            artifact.parent.mkdir(parents=True)
            artifact.write_text(
                json.dumps({"password": secret}),
                encoding="utf-8",
            )
            run_dir = run.run_dir

            with self.assertRaisesRegex(
                EvidenceConflict,
                "bypassed the immutable artifact writer",
            ):
                module.finalize_runtime_log(
                    run,
                    "runtime-gate",
                    f"password={secret}",
                    (secret,),
                )

            self.assertFalse(run_dir.exists())

    def test_unregistered_secret_artifact_discards_active_run(self) -> None:
        module = load_module()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            worktree = root / "repo"
            worktree.mkdir()
            store = EvidenceStore(root / "artifacts", worktree=worktree)
            run = store.begin_run("runtime-gate", source={})
            run_dir = run.run_dir

            with self.assertRaisesRegex(
                EvidenceConflict,
                "bypassed the immutable artifact writer",
            ):
                module.reject_unresolved_secret_artifacts(
                    run,
                    ["reports/unregistered.json"],
                )

            self.assertFalse(run_dir.exists())

    def test_build_run_report_deduplicates_review_commands_by_command_text(self) -> None:
        module = load_module()
        report = module.build_run_report(
            "tooling/acceptance/reports/latest-plan.json",
            [
                {
                    "id": "gate-a",
                    "status": "failed",
                    "completionStatus": "PARTIAL",
                    "proofStatus": "UNPROVEN",
                    "sourceArtifact": "tooling/acceptance/reports/gate-a.json",
                    "sourceArtifactKind": "gate-a",
                    "sourcePhase": "P0x",
                    "sourceBom": ["BOM-X"],
                    "sourceSpec": ["SPEC-X"],
                    "sourceGate": "Gate A",
                    "recommended_review_commands": [
                        {"purpose": "Start Desktop.", "command": "make desktop"},
                        {"purpose": "Re-run acceptance.", "command": "make acceptance PLAN=tooling/acceptance/plans/desktop-performance-phase0.json"},
                    ],
                },
                {
                    "id": "gate-b",
                    "status": "failed",
                    "completionStatus": "PARTIAL",
                    "proofStatus": "UNPROVEN",
                    "sourceArtifact": "tooling/acceptance/reports/gate-b.json",
                    "sourceArtifactKind": "gate-b",
                    "sourcePhase": "P0x",
                    "sourceBom": ["BOM-X"],
                    "sourceSpec": ["SPEC-X"],
                    "sourceGate": "Gate B",
                    "recommended_review_commands": [
                        {"purpose": "Start Desktop again.", "command": "make desktop"},
                        {
                            "purpose": "Re-run acceptance again.",
                            "command": "make acceptance PLAN=tooling/acceptance/plans/desktop-performance-phase0.json",
                        },
                    ],
                },
            ],
        )

        command_texts = [item["command"] for item in report["recommended_review_commands"]]
        self.assertEqual(command_texts.count("make desktop"), 1)
        self.assertEqual(command_texts.count("make acceptance PLAN=tooling/acceptance/plans/desktop-performance-phase0.json"), 1)

    def test_selected_gates_from_plan_resolves_gate_ids_from_definitions(self) -> None:
        module = load_module()
        gates = module.selected_gates_from_plan(
            {
                "selected_gates": [
                    "static-gate",
                    {
                        "id": "runtime-gate",
                        "timeout_seconds": 30,
                    },
                ],
            },
            {
                "static-gate": {
                    "command": "python3 tooling/scripts/static_gate.py",
                    "tier": "ci-cheap",
                },
                "runtime-gate": {
                    "command": "python3 tooling/scripts/runtime_gate.py",
                    "tier": "env-evidence",
                    "timeout_seconds": 600,
                },
            },
        )

        self.assertEqual([gate["id"] for gate in gates], ["static-gate", "runtime-gate"])
        self.assertEqual(gates[0]["command"], "python3 tooling/scripts/static_gate.py")
        self.assertEqual(gates[0]["tier"], "ci-cheap")
        self.assertEqual(gates[1]["command"], "python3 tooling/scripts/runtime_gate.py")
        self.assertEqual(gates[1]["timeout_seconds"], 30)


class IncrementalEntryTests(unittest.TestCase):
    """Invoke the real Planner and Runner in a disposable independent Git repo."""

    def setUp(self) -> None:
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name) / "repo"
        scripts = self.root / "tooling/scripts"
        scripts.mkdir(parents=True)
        for name in ("acceptance-run.py", "acceptance-plan.py", "_acceptance_artifacts.py"):
            shutil.copy2(REPO_ROOT / "tooling/scripts" / name, scripts / name)
        make_dir = self.root / "tooling/make"
        make_dir.mkdir()
        shutil.copy2(REPO_ROOT / "tooling/make/acceptance.mk", make_dir / "acceptance.mk")
        (self.root / "Makefile").write_text("include tooling/make/acceptance.mk\n")
        # Copy executable framework source only, not product data, tests or artifacts.
        for source in (REPO_ROOT / "tooling/acceptance").rglob("*.py"):
            relative = source.relative_to(REPO_ROOT)
            if "tests" in relative.parts or "__pycache__" in relative.parts:
                continue
            target = self.root / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, target)
        self.catalog = self.root / "tooling/acceptance/gates.yaml"
        # Mirror the canonical worktree ignores: runner-owned session locks live
        # under .local/ and must not be counted as workspace source changes.
        (self.root / ".gitignore").write_text("*.executed\n.local/\n")
        self.definitions = {}
        for name in ("a", "b"):
            (self.root / f"{name}.txt").write_text("original\n")
            self.definitions[name] = {
                "argv": [sys.executable, "-c",
                    "from pathlib import Path; "
                    "from tooling.acceptance.core import new_report; "
                    f"Path('{name}.executed').write_text('executed'); "
                    f"r = new_report('{name}', phase='synthetic', bom=('entry',)); "
                    "r.add_assertion('command actually executed', True); "
                    "r.status = 'PASS'; r.write()"],
                "tier": "ci-cheap", "environment": "local",
            }
        self.write_catalog()
        (self.catalog.parent / "registry.yaml").write_text(json.dumps({"rules": [
            {"id": name, "when": {"paths": [f"{name}.txt"]}, "require": [name]}
            for name in ("a", "b")
        ]}))
        self.env = {
            **os.environ, "PYTHONDONTWRITEBYTECODE": "1",
            "PT_ACCEPTANCE_ARTIFACT_ROOT": str(Path(self.temporary.name) / "evidence"),
            "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull,
            "PATH": str(Path(sys.executable).parent) + os.pathsep + os.environ.get("PATH", ""),
            "PT_ACCEPTANCE_PYTHON": sys.executable,
        }
        self.git("init")
        self.git("-c", "core.hooksPath=/dev/null", "add", ".")
        self.git("-c", "core.hooksPath=/dev/null", "-c", "user.name=Synthetic",
                 "-c", "user.email=synthetic@example.invalid",
                 "-c", "commit.gpgsign=false", "commit", "-m", "fixture")

    def git(self, *args: str) -> str:
        completed = subprocess.run(
            ["git", *args], cwd=self.root, env=self.env,
            capture_output=True, text=True, timeout=15, check=True,
        )
        return completed.stdout.strip()

    def write_catalog(self) -> None:
        self.catalog.write_text(json.dumps({"gates": self.definitions}))

    def runner(self, *args: str) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            [sys.executable, "tooling/scripts/acceptance-run.py", *args],
            cwd=self.root, env=self.env, capture_output=True, text=True, timeout=30,
        )

    def assert_success(self, completed: subprocess.CompletedProcess[str]) -> None:
        detail = completed.stdout + completed.stderr
        if completed.returncode:
            evidence = Path(self.env["PT_ACCEPTANCE_ARTIFACT_ROOT"])
            for path in evidence.rglob("*"):
                if path.is_file() and (path.suffix == ".log" or path.name == "run.json"):
                    detail += f"\n{path.name}:\n{path.read_text()}"
        self.assertEqual(completed.returncode, 0, detail)

    def test_default_diff_runs_only_changed_gate(self) -> None:
        (self.root / "a.txt").write_text("changed\n")
        self.assert_success(self.runner())
        self.assertTrue((self.root / "a.executed").exists())
        self.assertFalse((self.root / "b.executed").exists())

    def test_committed_range_and_changed_file_reach_planner(self) -> None:
        (self.root / "a.txt").write_text("changed\n")
        self.git("add", "a.txt")
        self.git("-c", "core.hooksPath=/dev/null", "-c", "user.name=Synthetic",
                 "-c", "user.email=synthetic@example.invalid",
                 "-c", "commit.gpgsign=false", "commit", "-m", "change")
        self.assert_success(self.runner("--range", "HEAD~1..HEAD"))
        self.assertTrue((self.root / "a.executed").exists())
        self.assertFalse((self.root / "b.executed").exists())
        self.assert_success(self.runner("--changed-file", "b.txt"))
        self.assertTrue((self.root / "b.executed").exists())

    def test_declared_dependency_runs_unchanged_producer(self) -> None:
        self.definitions["a"]["dependsOn"] = ["b"]
        self.write_catalog()
        self.assert_success(self.runner("--changed-file", "a.txt"))
        self.assertTrue((self.root / "a.executed").exists())
        self.assertTrue((self.root / "b.executed").exists())

    def test_empty_diff_allocates_no_evidence_or_gate(self) -> None:
        completed = self.runner()
        self.assert_success(completed)
        self.assertIn('"status": "skipped"', completed.stdout)
        self.assertNotIn("run: ", completed.stdout)
        self.assertFalse(Path(self.env["PT_ACCEPTANCE_ARTIFACT_ROOT"]).exists())
        self.assertFalse((self.root / "a.executed").exists())
        self.assertFalse((self.root / "b.executed").exists())

    def test_unmapped_docs_change_is_benign_skip(self) -> None:
        (self.root / "docs").mkdir(exist_ok=True)
        (self.root / "docs" / "note.md").write_text("documentation only\n")
        completed = self.runner("--changed-file", "docs/note.md")
        self.assert_success(completed)
        self.assertIn('"status": "skipped"', completed.stdout)
        self.assertIn("no affected Gates", completed.stdout)
        self.assertNotIn("run: ", completed.stdout)
        self.assertFalse((self.root / "a.executed").exists())
        self.assertFalse((self.root / "b.executed").exists())

    def test_dry_run_projects_single_required_cell_without_explicit_flag(self) -> None:
        (self.root / "c.txt").write_text("changed\n")
        self.definitions["c"] = {
            "argv": [sys.executable, "-c", "pass"],
            "tier": "ci-cheap", "environment": "local",
            "requiredRuntimeCells": ["desktop-linux-native"],
        }
        self.write_catalog()
        registry_path = self.catalog.parent / "registry.yaml"
        registry = json.loads(registry_path.read_text())
        registry["rules"].append({
            "id": "c", "when": {"paths": ["c.txt"]}, "require": ["c"],
        })
        registry_path.write_text(json.dumps(registry))
        completed = self.runner("--changed-file", "c.txt", "--dry-run")
        preview_line = next(
            (line for line in completed.stdout.splitlines() if line.startswith("preview: ")),
            "",
        )
        self.assertTrue(preview_line, completed.stdout + completed.stderr)
        self.assertNotIn("requires explicit --runtime-cell", completed.stderr)
        preview = json.loads(preview_line.removeprefix("preview: "))
        gate_c = next(gate for gate in preview["gates"] if gate["id"] == "c")
        self.assertEqual(gate_c["runtimeCell"], "desktop-linux-native")

    def test_gate_cannot_expand_diff_or_explicit_plan(self) -> None:
        completed = self.runner("--changed-file", "a.txt", "--gate", "b")
        self.assertNotEqual(completed.returncode, 0)
        self.assertIn("outside the selected acceptance plan", completed.stderr)
        plan = Path(self.temporary.name) / "plan.json"
        plan.write_text(json.dumps({"selected_gates": ["a"]}))
        completed = self.runner("--plan", str(plan), "--gate", "b")
        self.assertNotEqual(completed.returncode, 0)
        self.assertIn("outside the selected acceptance plan", completed.stderr)
        self.assertFalse((self.root / "a.executed").exists())
        self.assertFalse((self.root / "b.executed").exists())

    def test_plan_filter_retains_dependencies_and_declared_timeout(self) -> None:
        self.definitions["a"]["dependsOn"] = ["b"]
        self.write_catalog()
        plan = Path(self.temporary.name) / "plan.json"
        plan.write_text(json.dumps({"selected_gates": [
            {"id": "a", "timeout_seconds": 17}, "b",
        ]}))
        completed = self.runner("--plan", str(plan), "--gate", "a", "--dry-run")
        self.assert_success(completed)
        preview = json.loads(completed.stdout.removeprefix("preview: "))
        self.assertEqual([gate["id"] for gate in preview["gates"]], ["b", "a"])
        self.assertEqual(preview["gates"][1]["timeout_seconds"], 17)
        plan.write_text(json.dumps({"selected_gates": ["a"]}))
        completed = self.runner("--plan", str(plan), "--gate", "a")
        self.assertNotEqual(completed.returncode, 0)
        self.assertIn("omits required dependencies", completed.stderr)
        self.assertFalse((self.root / "a.executed").exists())

    def test_explicit_manual_and_all_catalog_entries_remain_available(self) -> None:
        self.assert_success(self.runner("--gate", "b"))
        self.assertFalse((self.root / "a.executed").exists())
        self.assertTrue((self.root / "b.executed").exists())
        completed = self.runner("--all-gates", "--dry-run")
        self.assert_success(completed)
        preview = json.loads(completed.stdout.removeprefix("preview: "))
        self.assertEqual({gate["id"] for gate in preview["gates"]}, {"a", "b"})

    def test_diff_cannot_change_fixed_session_or_full_scope(self) -> None:
        for selector in (
            ["--all-gates"], ["--full"], ["--completion"],
            ["--resume-session", "{}"], ["--prior-session-manifest", "{}"],
        ):
            with self.subTest(selector=selector):
                completed = self.runner("--range", "HEAD", *selector)
                self.assertNotEqual(completed.returncode, 0)
                self.assertIn("diff selectors cannot be combined", completed.stderr)
        self.assertFalse(Path(self.env["PT_ACCEPTANCE_ARTIFACT_ROOT"]).exists())

    def test_make_ci_uses_incremental_range_and_empty_acceptance_skips_report(self) -> None:
        completed = subprocess.run(
            ["make", "acceptance"], cwd=self.root, env=self.env,
            capture_output=True, text=True, timeout=30,
        )
        self.assert_success(completed)
        self.assertIn('"status": "skipped"', completed.stdout)
        (self.root / "a.txt").write_text("changed\n")
        self.git("add", "a.txt")
        self.git("-c", "core.hooksPath=/dev/null", "-c", "user.name=Synthetic",
                 "-c", "user.email=synthetic@example.invalid",
                 "-c", "commit.gpgsign=false", "commit", "-m", "change")
        completed = subprocess.run(
            ["make", "acceptance-run-ci", "ACCEPTANCE_RANGE=HEAD~1..HEAD"],
            cwd=self.root, env=self.env, capture_output=True, text=True, timeout=30,
        )
        self.assert_success(completed)
        self.assertTrue((self.root / "a.executed").exists())
        self.assertFalse((self.root / "b.executed").exists())


class PreviewRuntimeCellTests(unittest.TestCase):
    """Dry-run cell projection must never weaken real dispatch fail-closed checks."""

    @classmethod
    def setUpClass(cls) -> None:
        cls.module = load_module()

    def test_single_required_cell_is_projected(self) -> None:
        gate = {"id": "g", "requiredRuntimeCells": ["desktop-linux-native"]}
        self.assertEqual(
            self.module.preview_runtime_cell(gate, ""),
            ("desktop-linux-native", ("desktop-linux-native",)),
        )

    def test_multiple_cells_stay_options(self) -> None:
        gate = {"id": "g", "requiredRuntimeCells": [
            "desktop-macos-native", "desktop-linux-native",
        ]}
        cell, cells = self.module.preview_runtime_cell(gate, "")
        self.assertIsNone(cell)
        self.assertEqual(cells, ("desktop-macos-native", "desktop-linux-native"))
        fields = self.module.preview_cell_fields(gate, "")
        self.assertIsNone(fields["runtimeCell"])
        self.assertEqual(
            fields["runtimeCellOptions"],
            ["desktop-macos-native", "desktop-linux-native"],
        )

    def test_scoped_and_requested_cells_take_precedence(self) -> None:
        scoped = {
            "id": "g", "requiredRuntimeCells": ["desktop-macos-native"],
            "requirementUnit": {"runtimeCell": "desktop-macos-native"},
        }
        self.assertEqual(
            self.module.preview_runtime_cell(scoped, ""),
            ("desktop-macos-native", ("desktop-macos-native",)),
        )
        requested = {"id": "g", "requiredRuntimeCells": [
            "desktop-macos-native", "desktop-linux-native",
        ]}
        self.assertEqual(
            self.module.preview_runtime_cell(requested, "desktop-linux-native")[0],
            "desktop-linux-native",
        )

    def test_real_dispatch_still_requires_explicit_cell(self) -> None:
        gate = {"id": "g", "requiredRuntimeCells": ["desktop-linux-native"]}
        with self.assertRaises(SystemExit):
            self.module.select_runtime_cell(gate, "")


if __name__ == "__main__":
    unittest.main()
