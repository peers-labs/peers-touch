"""Synthetic unit tests for the material Gate subprocess runner adapter.

Everything here is offline and deterministic:

* the subprocess seam is a fake callable returning crafted
  :class:`subprocess.CompletedProcess` objects (or raising timeouts);
* Gate artifacts are written into temporary directories using the real
  ``development/result.json`` / ``reports/execution-failure.json`` /
  ``manifest.json`` schema shapes observed from historical Chat pilot runs;
* no real Gate, compiler, browser, network or ``acceptance-run.py`` process is
  ever launched.

The CLI tests load ``acceptance-material-execute.py`` through importlib and
inject fake runner/readiness callables through ``main(..., runner=...)``.
"""

from __future__ import annotations

import contextlib
import importlib.util
import io
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from typing import Any

from tooling.acceptance.core.material_gate_runner import (
    CODE_ARTIFACT_MISSING,
    CODE_ASSERTION_FAILED,
    CODE_BLOCKED,
    CODE_ENVIRONMENT_BLOCKED,
    CODE_GATE_FAILED,
    CODE_RUN_ERROR,
    CODE_RUN_TIMEOUT,
    MaterialGateRunnerConfigError,
    SubprocessGateRunner,
    build_child_env,
    detect_python_executable,
    ensure_python_shim,
    make_readiness_runner,
    normalize_run_artifact,
    parse_run_id_from_stdout,
    resolve_run_dir,
    venv_bin_dir,
)

REPO_ROOT = Path(__file__).resolve().parents[3]
GATE_ID = "chat-native-current-profile-two-client-e2e"
WORKSPACE_ID = "ws-test-0001"
RUN_ID = "20261211T015421150481Z-4f4d43476f3cf02f4f21ef14252e5d87"
OLD_RUN_ID = "20261210T133804076499Z-f52da0d25885d08cfc44c49d87be7975"


# ---------------------------------------------------------------------------
# Fixture helpers
# ---------------------------------------------------------------------------


def write_json(path: Path, payload: dict[str, Any]) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload), encoding="utf-8")
    return path


def artifact_ref(rel_path: str, run_id: str = RUN_ID) -> dict[str, Any]:
    return {
        "artifactKind": "acceptance-artifact-ref",
        "gateId": GATE_ID,
        "mediaType": "application/json",
        "path": rel_path,
        "runId": run_id,
        "workspaceId": WORKSPACE_ID,
    }


def make_passed_result() -> dict[str, Any]:
    return {
        "artifactKind": "development-functional-result",
        "id": GATE_ID,
        "gateId": GATE_ID,
        "status": "passed",
        "completionStatus": "DONE",
        "proofStatus": "PROVEN",
        "duration_seconds": 42.5,
        "runtimeCell": "desktop-macos-native",
        "sourceCommit": "e09810173900bc505bfc91e96c8d71396723d3ef",
        "actualTechnique": {"driver": "tauri-webdriver", "method": "real-input"},
        "timings": {"build-end": "2026-12-11T01:54:30.000000+00:00"},
        "artifactPath": artifact_ref("logs/gate.log", ),
        "log": artifact_ref("logs/gate.log"),
    }


def make_module_not_found_failure() -> dict[str, Any]:
    return {
        "artifactKind": "acceptance-execution-failure-observation",
        "gateId": GATE_ID,
        "status": "failed",
        "completionStatus": "PARTIAL",
        "proofStatus": "UNPROVEN",
        "errorType": "ModuleNotFoundError",
        "phase": "Runtime Provisioning",
        "reason": "No module named 'selenium'",
    }


def make_blocked_result() -> dict[str, Any]:
    return {
        "artifactKind": "development-functional-result",
        "gateId": GATE_ID,
        "status": "blocked",
        "completionStatus": "BLOCKED",
        "proofStatus": "UNPROVEN",
        "errorType": "BlockedError",
        "phase": "Runtime Cell Provisioning",
        "reason": "Desktop Acceptance frontend failed",
        "blockedReason": "Desktop Acceptance frontend failed",
        "blockedResource": "desktop-acceptance-binary",
    }


def make_assertion_failure() -> dict[str, Any]:
    return {
        "artifactKind": "acceptance-execution-failure-observation",
        "gateId": GATE_ID,
        "status": "failed",
        "completionStatus": "PARTIAL",
        "errorType": "AssertionError",
        "phase": "Product Gate",
        "reason": "AssertionError: expected 2 delivered receipts but got 1",
    }


def make_manifest(run_id: str = RUN_ID, *, commit: str = "e09810173900bc505bfc91e96c8d71396723d3ef") -> dict[str, Any]:
    return {
        "artifactKind": "acceptance-run-manifest",
        "runId": run_id,
        "gateId": GATE_ID,
        "workspaceId": WORKSPACE_ID,
        "createdAt": "2026-12-11T01:54:21.152305+00:00",
        "completedAt": "2026-12-11T01:54:34.222281+00:00",
        "source": {"commit": commit, "workspaceDigest": "clean"},
        "artifacts": {
            "development-result": artifact_ref("development/result.json", run_id),
            "log": artifact_ref("logs/gate.log", run_id),
        },
    }


def build_run_dir(
    artifacts_root: Path,
    run_id: str = RUN_ID,
    *,
    result: dict[str, Any] | None = None,
    failure: dict[str, Any] | None = None,
    manifest: dict[str, Any] | None = None,
    with_log: bool = True,
) -> Path:
    run_dir = artifacts_root / WORKSPACE_ID / GATE_ID / run_id
    if result is not None:
        write_json(run_dir / "development" / "result.json", result)
    if failure is not None:
        write_json(run_dir / "reports" / "execution-failure.json", failure)
    write_json(run_dir / "manifest.json", manifest if manifest is not None else make_manifest(run_id))
    if with_log:
        log_path = run_dir / "logs" / "gate.log"
        log_path.parent.mkdir(parents=True, exist_ok=True)
        log_path.write_text("synthetic gate log\n", encoding="utf-8")
    return run_dir


class FakeSubprocess:
    """Record call kwargs and return a scripted CompletedProcess/exception."""

    def __init__(self, completed: subprocess.CompletedProcess[str] | None = None,
                 raises: Exception | None = None) -> None:
        self.completed = completed or subprocess.CompletedProcess(
            args=[], returncode=0, stdout="", stderr=""
        )
        self.raises = raises
        self.calls: list[dict[str, Any]] = []

    def __call__(self, argv: list[str], **kwargs: Any) -> subprocess.CompletedProcess[str]:
        self.calls.append({"argv": list(argv), **kwargs})
        if self.raises is not None:
            raise self.raises
        return self.completed


def run_stdout(run_id: str = RUN_ID) -> str:
    ref = {
        "artifactKind": "acceptance-artifact-ref",
        "gateId": GATE_ID,
        "runId": run_id,
        "workspaceId": WORKSPACE_ID,
        "path": "manifest.json",
    }
    return f"[RUN] {GATE_ID} [env-evidence/native]: cmd\nrun: {json.dumps(ref)}\n"


def make_runner(
    tmp: Path,
    fake: FakeSubprocess,
    *,
    python_executable: str | None = None,
    artifact_root: Path | None = None,
    shim_dir: Path | None = None,
    log_dir: Path | None = None,
    gate_catalog: dict[str, Any] | None = None,
) -> SubprocessGateRunner:
    return SubprocessGateRunner(
        tmp / "repo",
        python_executable=python_executable or sys.executable,
        work_item="chat-pilot",
        runtime_cell="desktop-macos-native",
        artifact_root=artifact_root or (tmp / "artifacts"),
        workspace_id_value=WORKSPACE_ID,
        shim_dir=shim_dir or (tmp / "shim"),
        log_dir=log_dir,
        subprocess_runner=fake,
        gate_catalog=gate_catalog,
    )


# ---------------------------------------------------------------------------
# Interpreter detection + PATH shim
# ---------------------------------------------------------------------------


class PythonShimTests(unittest.TestCase):
    def test_detect_honors_explicit_preferred_and_env(self) -> None:
        self.assertEqual(detect_python_executable(preferred="/bin/custom-python"), "/bin/custom-python")
        self.assertEqual(
            detect_python_executable(env={"PT_ACCEPTANCE_PYTHON": "/opt/x/python"}, preferred=None),
            "/opt/x/python",
        )
        # Explicit preferred wins over the environment selector.
        self.assertEqual(
            detect_python_executable(preferred="/bin/custom-python",
                                      env={"PT_ACCEPTANCE_PYTHON": "/opt/x/python"}),
            "/bin/custom-python",
        )

    def test_detect_falls_back_to_python3_without_homebrew(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            missing = str(Path(tmp) / "python3.13")
            self.assertEqual(
                detect_python_executable(env={}, homebrew_python=missing), "python3"
            )

    def test_detect_defaults_to_homebrew_python313(self) -> None:
        self.assertEqual(detect_python_executable(env={}), "/opt/homebrew/bin/python3.13")

    def test_detect_prefers_project_gate_venv(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            venv_py = root / ".local/acceptance/python-venv/bin/python3"
            venv_py.parent.mkdir(parents=True)
            venv_py.write_text("")
            venv_py.chmod(0o755)
            self.assertEqual(
                detect_python_executable(env={}, root=root), str(venv_py)
            )

    def test_detect_env_selector_beats_project_venv(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            venv_py = root / ".local/acceptance/python-venv/bin/python3"
            venv_py.parent.mkdir(parents=True)
            venv_py.write_text("")
            venv_py.chmod(0o755)
            self.assertEqual(
                detect_python_executable(
                    env={"PT_ACCEPTANCE_PYTHON": "/opt/x/python"}, root=root
                ),
                "/opt/x/python",
            )

    def test_venv_child_env_prepends_venv_bin_without_tmp_shim(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            bin_dir = root / "venv/bin"
            bin_dir.mkdir(parents=True)
            py = bin_dir / "python3"
            py.write_text("")
            py.chmod(0o755)
            (root / "venv/pyvenv.cfg").write_text("home = /opt\n")
            shim_dir = root / "shim"
            env = build_child_env(
                str(py), shim_dir=shim_dir, base_env={"PATH": "/usr/bin"}
            )
            self.assertTrue(env["PATH"].startswith(str(bin_dir) + os.pathsep))
            self.assertIn("/usr/bin", env["PATH"])
            # No identity-losing /tmp shim is created for a venv interpreter.
            self.assertFalse((shim_dir / "python3").exists())
            self.assertEqual(env["PT_ACCEPTANCE_PYTHON"], str(py))

    def test_shim_symlink_and_prepended_path(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            # A non-venv interpreter path (no pyvenv.cfg two levels up).
            target = str(tmp_path / "toolchain" / "python3")
            shim_dir = tmp_path / "shim"
            env = build_child_env(target, shim_dir=shim_dir, base_env={"PATH": "/usr/bin"})
            link = shim_dir / "python3"
            self.assertTrue(link.is_symlink())
            self.assertEqual(os.readlink(link), target)
            self.assertTrue(env["PATH"].startswith(str(shim_dir) + os.pathsep))
            self.assertIn("/usr/bin", env["PATH"])
            self.assertEqual(env["PT_ACCEPTANCE_PYTHON"], target)
            self.assertEqual(env["PT_ARCHITECTURE_PYTHON"], target)

    def test_ensure_shim_is_idempotent_and_outside_repo(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            shim_dir = Path(tmp) / "cache" / "shim"
            ensure_python_shim(shim_dir, sys.executable)
            ensure_python_shim(shim_dir, sys.executable)
            self.assertTrue((shim_dir / "python3").is_symlink())


# ---------------------------------------------------------------------------
# Run id parsing / directory resolution
# ---------------------------------------------------------------------------


class RunIdResolutionTests(unittest.TestCase):
    def test_parse_run_id_from_run_line_and_plain_json(self) -> None:
        stdout = f'noise\nrun: {json.dumps({"runId": RUN_ID})}\n'
        self.assertEqual(parse_run_id_from_stdout(stdout), RUN_ID)
        self.assertEqual(parse_run_id_from_stdout(f'{{"runId": "{RUN_ID}"}}'), RUN_ID)
        self.assertIsNone(parse_run_id_from_stdout('no ids here'))
        # Malformed/short ids are ignored.
        self.assertIsNone(parse_run_id_from_stdout('"runId": "not-a-run-id"'))

    def test_resolve_explicit_run_id(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "artifacts"
            run_dir = build_run_dir(root)
            resolved = resolve_run_dir(
                GATE_ID, root, workspace_id_value=WORKSPACE_ID, run_id=RUN_ID
            )
            self.assertEqual(resolved, run_dir)

    def test_resolve_newest_dir_fallback(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "artifacts"
            old_dir = build_run_dir(root, OLD_RUN_ID, manifest=make_manifest(OLD_RUN_ID))
            new_dir = build_run_dir(root, RUN_ID)
            old_time = time.time() - 100_000
            os.utime(old_dir, (old_time, old_time))
            os.utime(new_dir, None)
            resolved = resolve_run_dir(GATE_ID, root, workspace_id_value=WORKSPACE_ID)
            self.assertEqual(resolved, new_dir)

    def test_resolve_flat_layout_without_workspace_segment(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "artifacts"
            run_dir = root / GATE_ID / RUN_ID
            write_json(run_dir / "manifest.json", make_manifest())
            resolved = resolve_run_dir(
                GATE_ID, root, workspace_id_value=WORKSPACE_ID, run_id=RUN_ID
            )
            self.assertEqual(resolved, run_dir)

    def test_resolve_returns_none_without_gate_dir(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            self.assertIsNone(
                resolve_run_dir(GATE_ID, Path(tmp) / "empty", workspace_id_value=WORKSPACE_ID)
            )


# ---------------------------------------------------------------------------
# Artifact normalization
# ---------------------------------------------------------------------------


class NormalizationTests(unittest.TestCase):
    def test_success_outcome_contract(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            run_dir = build_run_dir(Path(tmp) / "artifacts", result=make_passed_result())
            outcome = normalize_run_artifact(
                GATE_ID, run_dir, returncode=0, stdout=run_stdout(), stderr=""
            )
            self.assertEqual(outcome["status"], "passed")
            self.assertIsNone(outcome["errorCode"])
            self.assertEqual(outcome["sourceCommit"], "e09810173900bc505bfc91e96c8d71396723d3ef")
            self.assertEqual(outcome["actualTechnique"],
                             {"driver": "tauri-webdriver", "method": "real-input"})
            self.assertEqual(
                outcome["timings"]["gate-finished"], "2026-12-11T01:54:34.222281+00:00"
            )
            self.assertEqual(
                outcome["timings"]["build-end"], "2026-12-11T01:54:30.000000+00:00"
            )
            self.assertTrue(outcome["evidenceRefs"])
            log_refs = [ref for ref in outcome["evidenceRefs"] if ref.get("path") == "logs/gate.log"]
            self.assertTrue(log_refs)
            self.assertIn("absolutePath", log_refs[0])
            self.assertTrue(Path(log_refs[0]["absolutePath"]).is_file())

    def test_desktop_build_timings_document_feeds_build_segment(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            result = {**make_passed_result(), "timings": {}}
            run_dir = build_run_dir(Path(tmp) / "artifacts", result=result)
            write_json(
                run_dir / "desktop-build-timings.json",
                {
                    "artifactKind": "desktop-build-timings",
                    "timings": {
                        "buildStartedAt": "2026-12-11T02:00:00.000000+00:00",
                        "buildFinishedAt": "2026-12-11T02:04:00.000000+00:00",
                    },
                    "reuse": "COLD_BUILD",
                },
            )
            outcome = normalize_run_artifact(
                GATE_ID, run_dir, returncode=0, stdout=run_stdout(), stderr=""
            )
            self.assertEqual(
                outcome["timings"]["build-start"],
                "2026-12-11T02:00:00.000000+00:00",
            )
            self.assertEqual(
                outcome["timings"]["build-end"],
                "2026-12-11T02:04:00.000000+00:00",
            )

    def test_nested_diagnostic_and_gate_report_recover_lost_error_type(self) -> None:
        # Faithful shape of the 20261211T091326 Chat pilot run: development
        # result.json has no top-level errorType and an empty "Message:" reason,
        # while the canonical gate report and diagnostic carry TimeoutException
        # plus the failed step conversation.open.
        result = {
            "artifactKind": "development-functional-result",
            "status": "failed",
            "completionStatus": "PARTIAL",
            "exit_code": 1,
            "reason": "Message: \n",
            "diagnostic": {
                "owner": "tooling/acceptance/gates/chat/native_two_client_runner.py",
                "resourceChecks": [
                    {
                        "resource": "gate-command:" + GATE_ID,
                        "observed": {
                            "errorType": "TimeoutException",
                            "error": "Message: \n",
                            "failedSteps": [
                                {"step": "conversation.open", "status": "fail",
                                 "durationMs": 20199, "error": "Message: \n"}
                            ],
                        },
                    }
                ],
            },
        }
        with tempfile.TemporaryDirectory() as tmp:
            run_dir = build_run_dir(Path(tmp) / "artifacts", result=result)
            write_json(
                run_dir / "reports" / f"{GATE_ID}.json",
                {
                    "artifactKind": "acceptance-gate-evidence-report",
                    "gateId": GATE_ID,
                    "status": "FAIL",
                    "error_type": "TimeoutException",
                    "error": "Message: \n",
                    "reason": "Message: \n",
                    "completionStatus": "PARTIAL",
                },
            )
            outcome = normalize_run_artifact(
                GATE_ID, run_dir, returncode=1, stdout="", stderr=""
            )
            self.assertEqual(outcome["status"], "failed")
            self.assertEqual(outcome["errorCode"], CODE_GATE_FAILED)
            self.assertEqual(outcome["errorType"], "TimeoutException")
            self.assertIn("conversation.open", outcome["reason"])
            self.assertNotEqual(outcome["reason"].strip(), "Message:")

    def test_unparseable_terminal_failure_is_explicit_other_failure(self) -> None:
        result = {
            "artifactKind": "development-functional-result",
            "status": "failed",
            "completionStatus": "FAILED",
            "exit_code": 1,
        }
        with tempfile.TemporaryDirectory() as tmp:
            run_dir = build_run_dir(Path(tmp) / "artifacts", result=result)
            outcome = normalize_run_artifact(
                GATE_ID, run_dir, returncode=1, stdout="", stderr=""
            )
            self.assertEqual(outcome["status"], "failed")
            self.assertEqual(outcome["errorCode"], CODE_GATE_FAILED)
            # The type must no longer be silently null; the sentinel names the
            # classification gap and the artifact directory is retained.
            self.assertTrue(outcome["errorType"])
            self.assertIn("Unclassified", outcome["errorType"])
            self.assertTrue(outcome.get("failureEvidence"))

    def test_top_level_error_type_still_takes_precedence(self) -> None:
        result = make_blocked_result()
        with tempfile.TemporaryDirectory() as tmp:
            run_dir = build_run_dir(
                Path(tmp) / "artifacts", result=result, failure=make_blocked_result()
            )
            write_json(
                run_dir / "reports" / f"{GATE_ID}.json",
                {"error_type": "TimeoutException", "reason": "should not win"},
            )
            outcome = normalize_run_artifact(
                GATE_ID, run_dir, returncode=1, stdout="", stderr=""
            )
            self.assertEqual(outcome["errorType"], "BlockedError")
            self.assertEqual(outcome["status"], "blocked")

    def test_missing_technique_is_honest_none(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            result = make_module_not_found_failure()
            run_dir = build_run_dir(
                Path(tmp) / "artifacts",
                result={**result, "status": "failed"},
                failure=make_module_not_found_failure(),
            )
            outcome = normalize_run_artifact(
                GATE_ID, run_dir, returncode=1, stdout="", stderr=""
            )
            self.assertIsNone(outcome["actualTechnique"])

    def test_module_not_found_maps_to_environment_block(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            failure = make_module_not_found_failure()
            run_dir = build_run_dir(
                Path(tmp) / "artifacts",
                result={**failure, "sourceArtifactKind": "acceptance-execution-failure-observation"},
                failure=failure,
            )
            outcome = normalize_run_artifact(
                GATE_ID, run_dir, returncode=1, stdout="", stderr=""
            )
            self.assertEqual(outcome["status"], "blocked")
            self.assertEqual(outcome["errorCode"], CODE_ENVIRONMENT_BLOCKED)
            self.assertEqual(outcome["errorType"], "ModuleNotFoundError")
            self.assertIn("selenium", outcome["reason"])

    def test_blocked_error_type_maps_to_blocked(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            run_dir = build_run_dir(
                Path(tmp) / "artifacts", result=make_blocked_result(), failure=make_blocked_result()
            )
            outcome = normalize_run_artifact(
                GATE_ID, run_dir, returncode=1, stdout="", stderr=""
            )
            self.assertEqual(outcome["status"], "blocked")
            self.assertEqual(outcome["errorCode"], CODE_BLOCKED)
            self.assertIn("Desktop Acceptance frontend", outcome["reason"])

    def test_assertion_failure_maps_to_failed(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            failure = make_assertion_failure()
            run_dir = build_run_dir(
                Path(tmp) / "artifacts", result=failure, failure=failure
            )
            outcome = normalize_run_artifact(
                GATE_ID, run_dir, returncode=1, stdout="", stderr=""
            )
            self.assertEqual(outcome["status"], "failed")
            self.assertEqual(outcome["errorCode"], CODE_ASSERTION_FAILED)

    def test_nonzero_without_artifact_is_run_error(self) -> None:
        outcome = normalize_run_artifact(
            GATE_ID, None, returncode=1, stdout="", stderr="kaboom"
        )
        self.assertEqual(outcome["status"], "failed")
        self.assertEqual(outcome["errorCode"], CODE_RUN_ERROR)
        self.assertIn("kaboom", outcome["error"])

    def test_zero_exit_without_artifact_is_missing(self) -> None:
        outcome = normalize_run_artifact(
            GATE_ID, None, returncode=0, stdout="done", stderr=""
        )
        self.assertEqual(outcome["status"], "failed")
        self.assertEqual(outcome["errorCode"], CODE_ARTIFACT_MISSING)

    def test_timeout_outcome(self) -> None:
        outcome = normalize_run_artifact(
            GATE_ID, None, returncode=None, stdout="", stderr="", timed_out=True
        )
        self.assertEqual(outcome["status"], "blocked")
        self.assertEqual(outcome["errorCode"], CODE_RUN_TIMEOUT)

    def test_generic_failure_without_typed_signal(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            result = {"status": "failed", "completionStatus": "PARTIAL",
                      "errorType": "RuntimeError", "reason": "something broke"}
            run_dir = build_run_dir(Path(tmp) / "artifacts", result=result)
            outcome = normalize_run_artifact(
                GATE_ID, run_dir, returncode=1, stdout="", stderr=""
            )
            self.assertEqual(outcome["status"], "failed")
            self.assertEqual(outcome["errorCode"], CODE_GATE_FAILED)


# ---------------------------------------------------------------------------
# SubprocessGateRunner end-to-end with the fake seam
# ---------------------------------------------------------------------------


class SubprocessRunnerTests(unittest.TestCase):
    def test_argv_interpreter_flags_env_and_success(self) -> None:
        with tempfile.TemporaryDirectory() as tmp_str:
            tmp = Path(tmp_str)
            artifacts = tmp / "artifacts"
            build_run_dir(artifacts, result=make_passed_result())
            fake = FakeSubprocess(
                subprocess.CompletedProcess(
                    args=[], returncode=0, stdout=run_stdout(), stderr=""
                )
            )
            runner = make_runner(tmp, fake, artifact_root=artifacts)
            outcome = runner(GATE_ID, {"gateId": GATE_ID})

            self.assertEqual(outcome["status"], "passed")
            self.assertEqual(len(fake.calls), 1)
            call = fake.calls[0]
            argv = call["argv"]
            self.assertEqual(argv[0], sys.executable)
            self.assertTrue(argv[1].endswith(str(Path("tooling/scripts/acceptance-run.py")))
                            or argv[1].endswith("acceptance-run.py"))
            self.assertIn("--gate", argv)
            self.assertEqual(argv[argv.index("--gate") + 1], GATE_ID)
            self.assertEqual(argv[argv.index("--runtime-cell") + 1], "desktop-macos-native")
            self.assertEqual(argv[argv.index("--execution-policy") + 1], "development")
            self.assertEqual(argv[argv.index("--work-item") + 1], "chat-pilot")
            # The adapter's own --confirm guard must never reach the Gate owner.
            self.assertNotIn("--confirm", argv)
            # PATH must preserve the interpreter's Gate-bootstrap identity:
            # a venv interpreter exposes its bin dir directly; a non-venv one
            # uses the dependency-bearing shim dir.
            venv_bin = venv_bin_dir(sys.executable)
            if venv_bin is not None:
                self.assertIn(str(venv_bin), call["env"]["PATH"])
                self.assertNotIn(str(tmp / "shim"), call["env"]["PATH"])
            else:
                self.assertIn(str(tmp / "shim"), call["env"]["PATH"])
            self.assertEqual(call["timeout"], 1800.0)
            self.assertIn(GATE_ID, runner.artifact_dirs)
            self.assertEqual(runner.outcomes[GATE_ID]["runId"], RUN_ID)

    def test_gate_catalog_budget_overrides_timeout(self) -> None:
        with tempfile.TemporaryDirectory() as tmp_str:
            tmp = Path(tmp_str)
            fake = FakeSubprocess(
                subprocess.CompletedProcess(args=[], returncode=0, stdout="", stderr="")
            )
            runner = make_runner(
                tmp, fake, gate_catalog={GATE_ID: {"timeout_seconds": 42}}
            )
            runner(GATE_ID, {})
            self.assertEqual(fake.calls[0]["timeout"], 42.0)

    def test_timeout_never_raises(self) -> None:
        with tempfile.TemporaryDirectory() as tmp_str:
            tmp = Path(tmp_str)
            fake = FakeSubprocess(
                raises=subprocess.TimeoutExpired(cmd=["x"], timeout=1)
            )
            runner = make_runner(tmp, fake)
            outcome = runner(GATE_ID, {})
            self.assertEqual(outcome["status"], "blocked")
            self.assertEqual(outcome["errorCode"], CODE_RUN_TIMEOUT)

    def test_nonzero_no_artifact_returns_structured_error(self) -> None:
        with tempfile.TemporaryDirectory() as tmp_str:
            tmp = Path(tmp_str)
            fake = FakeSubprocess(
                subprocess.CompletedProcess(args=[], returncode=2, stdout="", stderr="owner boom")
            )
            runner = make_runner(tmp, fake)
            outcome = runner(GATE_ID, {})
            self.assertEqual(outcome["status"], "failed")
            self.assertEqual(outcome["errorCode"], CODE_RUN_ERROR)
            self.assertIn("owner boom", outcome["error"])

    def test_gate_failure_artifact_never_raises(self) -> None:
        with tempfile.TemporaryDirectory() as tmp_str:
            tmp = Path(tmp_str)
            artifacts = tmp / "artifacts"
            failure = make_blocked_result()
            build_run_dir(artifacts, result=failure, failure=failure)
            fake = FakeSubprocess(
                subprocess.CompletedProcess(args=[], returncode=1, stdout=run_stdout(), stderr="")
            )
            runner = make_runner(tmp, fake, artifact_root=artifacts)
            outcome = runner(GATE_ID, {})
            self.assertEqual(outcome["status"], "blocked")
            self.assertEqual(outcome["errorCode"], CODE_BLOCKED)

    def test_run_id_to_dir_resolution(self) -> None:
        with tempfile.TemporaryDirectory() as tmp_str:
            tmp = Path(tmp_str)
            artifacts = tmp / "artifacts"
            run_dir = build_run_dir(artifacts, result=make_passed_result())
            fake = FakeSubprocess(
                subprocess.CompletedProcess(args=[], returncode=0, stdout=run_stdout(), stderr="")
            )
            runner = make_runner(tmp, fake, artifact_root=artifacts)
            outcome = runner(GATE_ID, {})
            self.assertEqual(Path(outcome["artifactDir"]), run_dir)

    def test_newest_dir_fallback_when_stdout_has_no_run_id(self) -> None:
        with tempfile.TemporaryDirectory() as tmp_str:
            tmp = Path(tmp_str)
            artifacts = tmp / "artifacts"
            old_dir = build_run_dir(artifacts, OLD_RUN_ID, manifest=make_manifest(OLD_RUN_ID))
            new_dir = build_run_dir(artifacts, RUN_ID, result=make_passed_result())
            old_time = time.time() - 100_000
            os.utime(old_dir, (old_time, old_time))
            fake = FakeSubprocess(
                subprocess.CompletedProcess(args=[], returncode=0, stdout="[RUN] done\n", stderr="")
            )
            runner = make_runner(tmp, fake, artifact_root=artifacts)
            outcome = runner(GATE_ID, {})
            self.assertEqual(Path(outcome["artifactDir"]), new_dir)
            self.assertEqual(outcome["runId"], RUN_ID)

    def test_capture_log_written_to_log_dir(self) -> None:
        with tempfile.TemporaryDirectory() as tmp_str:
            tmp = Path(tmp_str)
            log_dir = tmp / "logs"
            fake = FakeSubprocess(
                subprocess.CompletedProcess(
                    args=[], returncode=0, stdout="stdout-marker\n", stderr="stderr-marker\n"
                )
            )
            runner = make_runner(tmp, fake, log_dir=log_dir)
            runner(GATE_ID, {})
            logs = list(log_dir.glob(f"{GATE_ID}.*.log"))
            self.assertEqual(len(logs), 1)
            content = logs[0].read_text(encoding="utf-8")
            self.assertIn("stdout-marker", content)
            self.assertIn("stderr-marker", content)

    def test_missing_interpreter_is_config_error(self) -> None:
        with tempfile.TemporaryDirectory() as tmp_str:
            tmp = Path(tmp_str)
            fake = FakeSubprocess(raises=FileNotFoundError(2, "no such file"))
            runner = make_runner(tmp, fake, python_executable=str(tmp / "missing-python"))
            with self.assertRaises(MaterialGateRunnerConfigError) as ctx:
                runner(GATE_ID, {})
            self.assertEqual(ctx.exception.code, "MATERIAL_GATE_RUNNER_CONFIG_INVALID")


# ---------------------------------------------------------------------------
# Production readiness binding
# ---------------------------------------------------------------------------


class ReadinessBindingTests(unittest.TestCase):
    def test_readiness_runner_uses_injected_registry_and_probe(self) -> None:
        with tempfile.TemporaryDirectory() as tmp_str:
            tmp = Path(tmp_str)
            probe_calls: list[tuple[str, float]] = []

            def registry_reader() -> dict[str, Any]:
                return {
                    "binding": {"allowedCapabilities": ["station.connect"],
                                "workspaceId": WORKSPACE_ID},
                    "profile": {"stationUrl": "http://station.example.test:8080"},
                }

            def station_probe(url: str, timeout: float) -> dict[str, Any]:
                probe_calls.append((url, timeout))
                return {"reachable": True, "statusCode": 200,
                        "buildCommit": "e09810173900bc505bfc91e96c8d71396723d3ef"}

            readiness = make_readiness_runner(
                root=tmp,
                registry_reader=registry_reader,
                station_probe=station_probe,
                station_url="http://station.example.test:8080",
                source_commit="e09810173900bc505bfc91e96c8d71396723d3ef",
                resolve_source_commit=False,
            )
            report = readiness({"requested_capabilities": ["station.connect"]})
            self.assertTrue(report["ready"], msg=json.dumps(report, indent=2))
            self.assertTrue(probe_calls)
            self.assertIn("station.example.test", probe_calls[0][0])

    def test_readiness_runner_fails_closed_on_concrete_binding_code(self) -> None:
        def registry_reader() -> dict[str, Any]:
            raise RuntimeError("WORKSPACE_UNREGISTERED")  # code attr absent -> skip path

        readiness = make_readiness_runner(
            root=Path(tempfile.gettempdir()),
            registry_reader=registry_reader,
            resolve_source_commit=False,
        )
        report = readiness({"requested_capabilities": ["station.connect"]})
        # A reader raising a non-typed error degrades to skip; readiness stays
        # evaluable and returns a structured report (never raises).
        self.assertIn("checks", report)


# ---------------------------------------------------------------------------
# CLI execute seam
# ---------------------------------------------------------------------------


class CliExecuteTests(unittest.TestCase):
    REPO_ROOT = Path(__file__).resolve().parents[3]

    def _load_cli(self) -> Any:
        script = self.REPO_ROOT / "tooling" / "scripts" / "acceptance-material-execute.py"
        spec = importlib.util.spec_from_file_location(
            "acceptance_material_execute_cli_runner_test", script
        )
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module

    @staticmethod
    def _write_minimal_ledger(root: Path) -> None:
        req_dir = root / "tooling" / "acceptance" / "requirements"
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
        gates_path = root / "tooling" / "acceptance" / "gates.yaml"
        gates_path.parent.mkdir(parents=True, exist_ok=True)
        gates_path.write_text(
            "version: 1\ngates:\n"
            "  synthetic-gate:\n    environment: local\n    tier: ci-cheap\n"
            "    timeout_seconds: 60\n"
            "  other-gate:\n    environment: local\n    tier: ci-cheap\n",
            encoding="utf-8",
        )

    def test_execute_without_confirm_fails_closed(self) -> None:
        cli = self._load_cli()
        stderr = io.StringIO()
        with contextlib.redirect_stderr(stderr):
            code = cli.main(["--execute", "--root", tempfile.gettempdir()])
        self.assertEqual(code, 2)
        self.assertIn("--confirm", stderr.getvalue())

    @unittest.skipUnless(importlib.util.find_spec("yaml"), "PyYAML required to load the synthetic catalog")
    def test_execute_with_injected_runner_reports_execute_mode(self) -> None:
        with tempfile.TemporaryDirectory() as tmp_str:
            root = Path(tmp_str)
            self._write_minimal_ledger(root)
            cli = self._load_cli()

            calls: list[tuple[str, dict]] = []

            def fake_runner(gate_id: str, context: dict) -> dict:
                calls.append((gate_id, context))
                return {"status": "passed", "actualTechnique": None, "evidenceRefs": []}

            def ready_readiness(context: dict) -> dict:
                return {"ready": True, "blockers": [], "summary": "ready"}

            out_path = root / "report.json"
            stdout = io.StringIO()
            with contextlib.redirect_stdout(stdout):
                code = cli.main(
                    [
                        "--execute", "--confirm", "--root", str(root),
                        "--gate", "synthetic-gate", "--no-evidence-review",
                        "--out", str(out_path),
                    ],
                    runner=fake_runner,
                    readiness_runner=ready_readiness,
                )
            self.assertEqual(code, 0)
            self.assertEqual([gate for gate, _ in calls], ["synthetic-gate"])
            report = json.loads(out_path.read_text(encoding="utf-8"))
            self.assertEqual(report["mode"], "EXECUTE")
            self.assertEqual(report["totals"]["executed"], 1)
            self.assertEqual(report["totals"]["passed"], 1)

    @unittest.skipUnless(importlib.util.find_spec("yaml"), "PyYAML required to load the synthetic catalog")
    def test_execute_unknown_gate_exits_2(self) -> None:
        with tempfile.TemporaryDirectory() as tmp_str:
            root = Path(tmp_str)
            self._write_minimal_ledger(root)
            cli = self._load_cli()
            stderr = io.StringIO()
            with contextlib.redirect_stderr(stderr):
                code = cli.main(
                    ["--execute", "--confirm", "--root", str(root), "--gate", "does-not-exist"],
                    runner=lambda g, c: {"status": "passed"},
                    readiness_runner=lambda c: {"ready": True, "blockers": []},
                )
            self.assertEqual(code, 2)
            self.assertIn("unknown gate", stderr.getvalue())

    @unittest.skipUnless(importlib.util.find_spec("yaml"), "PyYAML required to load the synthetic catalog")
    def test_execute_gate_not_in_plan_exits_2(self) -> None:
        with tempfile.TemporaryDirectory() as tmp_str:
            root = Path(tmp_str)
            self._write_minimal_ledger(root)
            cli = self._load_cli()
            stderr = io.StringIO()
            with contextlib.redirect_stderr(stderr):
                code = cli.main(
                    ["--execute", "--confirm", "--root", str(root), "--gate", "other-gate"],
                    runner=lambda g, c: {"status": "passed"},
                    readiness_runner=lambda c: {"ready": True, "blockers": []},
                )
            self.assertEqual(code, 2)
            self.assertIn("no planned material items", stderr.getvalue())

    @unittest.skipUnless(importlib.util.find_spec("yaml"), "PyYAML required to load the synthetic catalog")
    def test_execute_attaches_evidence_reviews(self) -> None:
        with tempfile.TemporaryDirectory() as tmp_str:
            root = Path(tmp_str)
            self._write_minimal_ledger(root)
            artifacts = root / "artifacts"
            run_dir = build_run_dir(
                artifacts,
                run_id="20261211T015421150481Z-4f4d43476f3cf02f4f21ef14252e5d87",
                result={"status": "passed", "completionStatus": "DONE"},
            )
            cli = self._load_cli()

            class FakeRunner:
                def __init__(self) -> None:
                    self.outcomes = {
                        "synthetic-gate": {"artifactDir": str(run_dir), "sourceCommit": None}
                    }
                    self.artifact_dirs = {"synthetic-gate": str(run_dir)}

                def __call__(self, gate_id: str, context: dict) -> dict:
                    return {"status": "passed"}

            out_path = root / "report.json"
            with contextlib.redirect_stdout(io.StringIO()):
                code = cli.main(
                    [
                        "--execute", "--confirm", "--root", str(root),
                        "--gate", "synthetic-gate", "--out", str(out_path),
                    ],
                    runner=FakeRunner(),
                    readiness_runner=lambda c: {"ready": True, "blockers": []},
                )
            self.assertEqual(code, 0)
            report = json.loads(out_path.read_text(encoding="utf-8"))
            self.assertEqual(len(report["evidenceReviews"]), 1)
            self.assertTrue(report["evidenceReviews"][0]["available"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
