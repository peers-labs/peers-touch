"""Synthetic self-tests for the domain-neutral pre-execution readiness layer.

No test touches a real registry or Station host: the registry reader and
station probe are injected fakes.  The runner wiring test loads the real
acceptance-run module but only exercises pure context extraction plus the
in-memory evaluator.
"""

from __future__ import annotations

import contextlib
import importlib.util
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

from tooling.acceptance.core.readiness import (
    CAPABILITY_RESET,
    ReadinessInputUnavailable,
    coarse_station_capability,
    evaluate_readiness,
    evaluate_readiness_many,
    normalize_requested_capabilities,
)

REPO_ROOT = Path(__file__).resolve().parents[3]
SOURCE_COMMIT = "550424fff21562830aa09f32d641077904cb7c94"
OLD_COMMIT = "12a738a27"


def registry_reader(
    allowed=("station.connect", "station.deploy"),
    *,
    profile_name: str = "chat-native-disposable",
    reset_policy: str = "agent-resettable",
    station_url: str = "http://10.0.0.1:18132",
    station_mode: str = "remote",
    deploy_env: str | None = "chat-deploy",
):
    def read() -> dict:
        profile = {
            "profile": profile_name,
            "resetPolicy": reset_policy,
            "stationUrl": station_url,
            "stationMode": station_mode,
        }
        if deploy_env:
            profile["stationDeployEnvironment"] = deploy_env
        return {
            "authority": "machine-control-plane",
            "binding": {
                "workspaceId": "229a428205d85205",
                "profile": profile_name,
                "allowedCapabilities": list(allowed),
            },
            "profile": profile,
        }

    return read


def station_probe(*, reachable: bool = True, commit: str | None = "550424f"):
    def probe(url: str, timeout: float) -> dict:
        if not reachable:
            return {
                "reachable": False,
                "errorType": "ConnectionRefusedError",
                "message": "connection refused",
            }
        return {
            "reachable": True,
            "statusCode": 200,
            "buildCommit": commit,
        }

    return probe


def check_map(report: dict) -> dict[str, dict]:
    return {check["id"]: check for check in report["checks"]}


class CapabilityNormalizationTests(unittest.TestCase):
    def test_scoped_reset_maps_to_coarse_token(self) -> None:
        self.assertEqual(
            coarse_station_capability("station.reset:chat-current-profile-actors"),
            CAPABILITY_RESET,
        )
        self.assertEqual(coarse_station_capability("station.reset"), CAPABILITY_RESET)
        self.assertIsNone(coarse_station_capability("chat.runtime-account-login"))
        self.assertEqual(
            normalize_requested_capabilities([
                "station.reset:chat-current-profile-actors",
                "station.reset:other-scope",
                "station.connect",
                "chat.runtime-account-login",
            ]),
            ["station.connect", "station.reset"],
        )


class ReadinessEvaluatorTests(unittest.TestCase):
    def test_missing_capability_blocks_with_exact_update_remediation(self) -> None:
        context = {
            "mode": "acceptance",
            "requested_capabilities": [
                "station.connect",
                "station.reset:chat-current-profile-actors",
            ],
            "source_commit": SOURCE_COMMIT,
            "station_url": "http://10.0.0.1:18132",
        }
        report = evaluate_readiness(
            context,
            registry_reader=registry_reader(
                allowed=["station.connect", "station.deploy"]
            ),
            station_probe=station_probe(),
        )
        self.assertFalse(report["ready"])
        blocked = [c for c in report["blockers"] if c["code"] == "WORKSPACE_CAPABILITY_MISSING"]
        self.assertEqual(len(blocked), 1)
        check = blocked[0]
        self.assertEqual(check["id"], "workspace_capabilities")
        self.assertEqual(check["evidence"]["missingCapabilities"], ["station.reset"])
        command = check["evidence"]["remediationCommand"]
        self.assertIn("machine-dev.mjs update", command)
        # update replaces the capability set, so the command must retain existing grants.
        self.assertIn("station.connect", command)
        self.assertIn("station.deploy", command)
        self.assertIn("station.reset", command)
        self.assertIn("--capabilities station.connect,station.deploy,station.reset", command)

    def test_stable_profile_reset_allowed_when_capability_bound(self) -> None:
        context = {
            "mode": "acceptance",
            "requested_capabilities": ["station.reset"],
            "source_commit": SOURCE_COMMIT,
            "profile": {
                "profile": "corpstable",
                "resetPolicy": "agent-resettable",
                "stationUrl": "http://10.0.0.2:18132",
            },
        }
        report = evaluate_readiness(
            context,
            registry_reader=registry_reader(
                allowed=["station.connect", "station.deploy", "station.reset"],
                profile_name="corpstable",
                reset_policy="agent-resettable",
                station_url="http://10.0.0.2:18132",
            ),
            station_probe=station_probe(commit=SOURCE_COMMIT[:12]),
        )
        codes = {blocker["code"] for blocker in report["blockers"]}
        self.assertNotIn("PROFILE_RESET_PROTECTED", codes)
        policy_check = check_map(report)["profile_reset_policy"]
        self.assertEqual(policy_check["status"], "pass")
        self.assertEqual(
            policy_check["evidence"]["resetPolicy"], "agent-resettable"
        )

    def test_commit_mismatch_blocks_with_deploy_action(self) -> None:
        context = {
            "mode": "acceptance",
            "requested_capabilities": ["station.connect"],
            "source_commit": SOURCE_COMMIT,
            "station_url": "http://10.0.0.1:18132",
        }
        report = evaluate_readiness(
            context,
            registry_reader=registry_reader(),
            station_probe=station_probe(commit=OLD_COMMIT),
        )
        mismatch = check_map(report)["station_commit_match"]
        self.assertEqual(mismatch["status"], "fail")
        self.assertEqual(mismatch["code"], "STATION_COMMIT_MISMATCH")
        self.assertFalse(report["ready"])
        self.assertIn("make station", mismatch["action"])
        self.assertEqual(mismatch["evidence"]["liveCommit"], OLD_COMMIT)

    def test_prefix_commit_match_passes(self) -> None:
        context = {
            "mode": "acceptance",
            "requested_capabilities": ["station.connect"],
            "source_commit": SOURCE_COMMIT,
            "station_url": "http://10.0.0.1:18132",
        }
        report = evaluate_readiness(
            context,
            registry_reader=registry_reader(),
            station_probe=station_probe(commit="550424f"),
        )
        self.assertEqual(check_map(report)["station_commit_match"]["status"], "pass")

    def test_all_pass_synthetic_ready(self) -> None:
        context = {
            "mode": "acceptance",
            "requested_capabilities": [
                "station.connect",
                "station.deploy",
                "station.reset:chat-current-profile-actors",
            ],
            "source_commit": SOURCE_COMMIT,
            "station_url": "http://10.0.0.1:18132",
            "equipment_timeout_seconds": 600,
        }
        report = evaluate_readiness(
            context,
            registry_reader=registry_reader(
                allowed=["station.connect", "station.deploy", "station.reset"]
            ),
            station_probe=station_probe(commit=SOURCE_COMMIT[:12]),
        )
        self.assertTrue(report["ready"], report["summary"])
        self.assertEqual(report["blockers"], [])
        for check in report["checks"]:
            self.assertNotEqual(check["status"], "fail", check)
        self.assertEqual(check_map(report)["workspace_capabilities"]["status"], "pass")
        self.assertEqual(check_map(report)["profile_reset_policy"]["status"], "pass")
        self.assertEqual(check_map(report)["station_reachable"]["status"], "pass")
        self.assertEqual(check_map(report)["station_commit_match"]["status"], "pass")
        self.assertEqual(check_map(report)["deployment_budget"]["status"], "pass")

    def test_unreachable_station_is_typed_blocker(self) -> None:
        context = {
            "mode": "acceptance",
            "requested_capabilities": ["station.connect"],
            "source_commit": SOURCE_COMMIT,
            "station_url": "http://10.0.0.1:18132",
        }
        report = evaluate_readiness(
            context,
            registry_reader=registry_reader(),
            station_probe=station_probe(reachable=False),
        )
        reachable = check_map(report)["station_reachable"]
        self.assertEqual(reachable["status"], "fail")
        self.assertEqual(reachable["code"], "STATION_UNREACHABLE")
        # Commit comparison cannot run against an unreachable station.
        self.assertEqual(check_map(report)["station_commit_match"]["status"], "skip")
        self.assertFalse(report["ready"])

    def test_missing_url_skips_network_checks_without_io(self) -> None:
        # No registry reader, no repo root, no URL: every external check skips.
        report = evaluate_readiness({
            "mode": "development",
            "requested_capabilities": ["station.connect"],
            "source_commit": SOURCE_COMMIT,
        })
        checks = check_map(report)
        self.assertEqual(checks["workspace_capabilities"]["status"], "skip")
        self.assertEqual(checks["station_reachable"]["status"], "skip")
        self.assertEqual(checks["station_commit_match"]["status"], "skip")
        self.assertTrue(report["ready"])
        self.assertEqual(report["mode"], "development")

    def test_probe_exception_skips_instead_of_crashing(self) -> None:
        def broken_probe(url: str, timeout: float) -> dict:
            raise RuntimeError("proxy explosion")

        report = evaluate_readiness({
            "requested_capabilities": ["station.connect"],
            "source_commit": SOURCE_COMMIT,
            "station_url": "http://10.0.0.1:18132",
        }, registry_reader=registry_reader(), station_probe=broken_probe)
        self.assertEqual(check_map(report)["station_reachable"]["status"], "skip")
        self.assertTrue(report["ready"])

    def test_reader_exception_skips_capability_check_but_others_continue(self) -> None:
        def broken_reader() -> dict:
            raise ReadinessInputUnavailable("registry locked", code="REGISTRY_LOCKED")

        report = evaluate_readiness({
            "requested_capabilities": ["station.reset"],
            "source_commit": SOURCE_COMMIT,
            "profile": {
                "profile": "chat-native-disposable",
                "resetPolicy": "agent-resettable",
                "stationUrl": "http://10.0.0.1:18132",
            },
        }, registry_reader=broken_reader, station_probe=station_probe())
        checks = check_map(report)
        self.assertEqual(checks["workspace_capabilities"]["status"], "skip")
        self.assertEqual(checks["workspace_capabilities"]["code"], "REGISTRY_LOCKED")
        # Profile policy still evaluates from the injected context.
        self.assertEqual(checks["profile_reset_policy"]["status"], "pass")

    def test_concrete_binding_contradiction_fails_closed(self) -> None:
        def mismatched_reader() -> dict:
            raise ReadinessInputUnavailable(
                "registered workspace identity does not match current worktree state",
                code="WORKTREE_IDENTITY_MISMATCH",
                detail={"registered": {"branch": "old"}, "actual": {"branch": "new"}},
            )

        report = evaluate_readiness({
            "requested_capabilities": ["station.reset"],
            "source_commit": SOURCE_COMMIT,
        }, registry_reader=mismatched_reader)
        workspace = check_map(report)["workspace_capabilities"]
        self.assertEqual(workspace["status"], "fail")
        self.assertEqual(workspace["code"], "WORKTREE_IDENTITY_MISMATCH")
        self.assertFalse(report["ready"])

    def test_cold_remote_budget_warns_but_does_not_block(self) -> None:
        report = evaluate_readiness({
            "requested_capabilities": [],
            "source_commit": SOURCE_COMMIT,
            "profile": {
                "profile": "chat-native-disposable",
                "resetPolicy": "agent-resettable",
                "stationMode": "remote",
                "stationDeployEnvironment": "chat-deploy",
            },
            "equipment_timeout_seconds": 150,
        })
        budget = check_map(report)["deployment_budget"]
        self.assertEqual(budget["status"], "warn")
        self.assertEqual(budget["code"], "EQUIPMENT_BUDGET_COLD_DEPLOY_RISK")
        self.assertTrue(budget["evidence"]["likelyExceedsBudget"])
        self.assertTrue(report["ready"])
        self.assertEqual(report["blockers"], [])
        self.assertIn("child stdout/stderr", budget["evidence"]["childLogCaptureRequirement"])

    def test_warn_level_commit_mismatch_does_not_block_when_not_required(self) -> None:
        report = evaluate_readiness({
            "requested_capabilities": ["station.connect"],
            "source_commit": SOURCE_COMMIT,
            "station_url": "http://10.0.0.1:18132",
            "commit_match_required": False,
        }, registry_reader=registry_reader(), station_probe=station_probe(commit=OLD_COMMIT))
        commit_check = check_map(report)["station_commit_match"]
        self.assertEqual(commit_check["status"], "warn")
        self.assertTrue(report["ready"])


class RunnerWiringTests(unittest.TestCase):
    def load_runner(self):
        spec = importlib.util.spec_from_file_location(
            "readiness_test_runner", REPO_ROOT / "tooling/scripts/acceptance-run.py"
        )
        module = importlib.util.module_from_spec(spec)
        with mock.patch.object(
            sys, "path", [str(REPO_ROOT / "tooling/scripts"), *sys.path]
        ):
            spec.loader.exec_module(module)
        return module

    def test_chat_gate_context_derives_scoped_reset_requirement(self) -> None:
        runner = self.load_runner()
        contexts = runner.build_readiness_contexts(
            [{"id": "chat-native-current-profile-two-client-e2e",
              "environment": "native-tauri-current-profile"}],
            {"commit": SOURCE_COMMIT}, REPO_ROOT, execution_policy="acceptance",
        )
        self.assertEqual(len(contexts), 1)
        tokens = contexts[0]["requested_capabilities"]
        self.assertIn("station.connect", tokens)
        self.assertIn("station.reset:chat-current-profile-actors", tokens)

    def test_chat_gate_missing_reset_binding_blocks_through_runner_context(self) -> None:
        runner = self.load_runner()
        contexts = runner.build_readiness_contexts(
            [{"id": "chat-native-current-profile-two-client-e2e",
              "environment": "native-tauri-current-profile"}],
            {"commit": SOURCE_COMMIT}, REPO_ROOT, execution_policy="acceptance",
        )
        report = evaluate_readiness_many(
            contexts,
            registry_reader=registry_reader(
                allowed=["station.connect", "station.deploy"]
            ),
            station_probe=station_probe(commit=SOURCE_COMMIT[:12]),
        )
        self.assertFalse(report["ready"])
        self.assertEqual(
            [b["code"] for b in report["blockers"]],
            ["WORKSPACE_CAPABILITY_MISSING"],
        )

    def test_dry_run_preview_carries_additive_readiness(self) -> None:
        runner = self.load_runner()
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "actions.py").write_text("def journey():\n    return 1\n")
            catalog = root / "gates.json"
            catalog.write_text(json.dumps({"gates": {"selected": {
                "command": "true", "tier": "ci-cheap", "environment": "local",
                "e2e": {
                    "journeys": [{"id": "j", "uses": ["actions.py#journey"]}],
                    "implementations": [{
                        "ref": "actions.py#journey", "purpose": "p",
                        "lifetime": "scenario", "dependsOn": [],
                        "invalidatedBy": ["source", "action-plan"],
                    }],
                },
            }}}))
            args = ["acceptance-run.py", "--gates", str(catalog),
                    "--gate", "selected", "--dry-run"]
            output = io.StringIO()
            with (
                mock.patch.object(runner, "REPO_ROOT", root),
                mock.patch.object(sys, "argv", args),
                mock.patch("tooling.acceptance.core.source_identity",
                           return_value={"commit": "head"}),
                mock.patch.object(runner.subprocess, "run",
                                  side_effect=AssertionError("Gate launched")),
                contextlib.redirect_stdout(output),
            ):
                self.assertEqual(runner.main(), 0)
        preview = json.loads(next(
            line.removeprefix("preview: ")
            for line in output.getvalue().splitlines()
            if line.startswith("preview: ")
        ))
        self.assertIn("readiness", preview)
        self.assertIn("checks", preview["readiness"])
        self.assertTrue(preview["readiness"]["ready"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
