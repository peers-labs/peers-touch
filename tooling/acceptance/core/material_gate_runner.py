"""Production adapter from the material executor to the legacy Gate owner.

This module is Acceptance Infra wiring.  It connects the generic, deterministic
:func:`tooling.acceptance.core.material_executor.execute_plan` orchestrator to the
existing Gate owner ``tooling/scripts/acceptance-run.py`` without changing either
side's business behavior:

* :class:`SubprocessGateRunner` implements the executor ``runner(gate_id,
  context) -> GateOutcome dict`` contract by shelling out to the legacy owner in
  ``development`` policy, locating the run artifact directory and normalizing
  its real ``development/result.json`` / ``reports/execution-failure.json`` /
  ``manifest.json`` schemas into the executor outcome keys.
* :func:`make_readiness_runner` binds
  :func:`tooling.acceptance.core.readiness.evaluate_readiness` to the real
  read-only machine-dev registry reader and the direct Station version probe.

The adapter is domain-neutral: it contains no product selectors, no Gate
implementation knowledge and no hardcoded hosts.  Every side effect
(``subprocess_runner``, clock-independent filesystem access, registry reader,
Station probe) is injectable so tests stay synthetic.  Importing this module
performs no process, network or registry action.

Classification note
--------------------
The material executor tallies every non-pass/non-skip outcome as a failed
coverage row (see ``_normalize_status``); the adapter therefore preserves the
legacy triage vocabulary in the outcome itself (``status`` may be
``"blocked"``) and carries a typed ``errorCode`` so the row remains
distinguishable as an environment/provisioning block rather than a product
assertion failure.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shlex
import shutil
import subprocess
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Mapping, Sequence

from .readiness import DEFAULT_PROBE_TIMEOUT_SECONDS, evaluate_readiness

# ---------------------------------------------------------------------------
# Stable outcome / configuration codes
# ---------------------------------------------------------------------------

STATUS_PASSED = "passed"
STATUS_FAILED = "failed"
STATUS_BLOCKED = "blocked"

#: Executor normalization accepts these success spellings.
PASS_STATUSES = frozenset(
    {"passed", "pass", "ok", "success", "succeeded", "functional_pass"}
)

CODE_RUN_TIMEOUT = "GATE_RUN_TIMEOUT"
CODE_RUN_ERROR = "GATE_RUN_ERROR"
CODE_ARTIFACT_MISSING = "GATE_ARTIFACT_MISSING"
CODE_BLOCKED = "GATE_BLOCKED"
CODE_ENVIRONMENT_BLOCKED = "GATE_ENVIRONMENT_BLOCKED"
CODE_ASSERTION_FAILED = "GATE_ASSERTION_FAILED"
CODE_GATE_FAILED = "GATE_FAILED"
CODE_CONFIG_INVALID = "MATERIAL_GATE_RUNNER_CONFIG_INVALID"

DEFAULT_PYTHON_INTERPRETER = "/opt/homebrew/bin/python3.13"
#: Canonical isolated Gate environment (tooling/acceptance/README.md).
GATE_VENV_PYTHON_REL = Path(".local/acceptance/python-venv/bin/python3")
DEFAULT_TIMEOUT_SECONDS = 1800


def gate_venv_python(root: str | Path | None) -> str | None:
    """Return the project's isolated Gate venv interpreter when present."""
    if root is None:
        return None
    candidate = Path(root) / GATE_VENV_PYTHON_REL
    try:
        if candidate.is_file() and os.access(candidate, os.X_OK):
            return str(candidate)
    except OSError:
        return None
    return None

#: Legacy run ids look like ``20261211T015421150481Z-<32 hex>``.
RUN_ID_PATTERN = re.compile(r"^\d{8}T\d{12}Z-[0-9a-f]{32}$")
_RUN_ID_RE = re.compile(r'"runId"\s*:\s*"([^"]+)"')

# Stages the material executor whitelists (mirrored here only for alias
# mapping; the executor filters again).
STAGE_CANDIDATE_RESOLVED = "candidate-resolved"
STAGE_PREFLIGHT_READY = "preflight-ready"
STAGE_BUILD_START = "build-start"
STAGE_BUILD_END = "build-end"
STAGE_DEPLOY_START = "deploy-start"
STAGE_DEPLOY_END = "deploy-end"
STAGE_LOGIN_START = "login-start"
STAGE_LOGIN_END = "login-end"
STAGE_FIRST_PRODUCT_ACTION = "first-product-action"
STAGE_FIRST_RECEIVER_ASSERTION = "first-receiver-assertion"
STAGE_GATE_FINISHED = "gate-finished"
STAGE_CLEANUP_FINISHED = "cleanup-finished"

_STAGE_ALIASES: dict[str, frozenset[str]] = {
    STAGE_CANDIDATE_RESOLVED: frozenset(
        {"candidate-resolved", "candidate_resolved", "candidateResolvedAt"}
    ),
    STAGE_PREFLIGHT_READY: frozenset(
        {"preflight-ready", "preflight_ready", "preflightReadyAt"}
    ),
    STAGE_BUILD_START: frozenset(
        {"build-start", "build_start", "buildStartedAt", "buildStartAt",
         "build_started_at", "buildStarted", "buildStart"}
    ),
    STAGE_BUILD_END: frozenset(
        {"build-end", "build_end", "buildFinishedAt", "buildFinishAt",
         "build_finished_at", "buildEndedAt", "buildEnd"}
    ),
    STAGE_DEPLOY_START: frozenset(
        {"deploy-start", "deploy_start", "deployStartedAt", "deploy_started_at"}
    ),
    STAGE_DEPLOY_END: frozenset(
        {"deploy-end", "deploy_end", "deployFinishedAt", "deploy_finished_at"}
    ),
    STAGE_LOGIN_START: frozenset(
        {"login-start", "login_start", "loginStartedAt", "login_started_at"}
    ),
    STAGE_LOGIN_END: frozenset(
        {"login-end", "login_end", "loginFinishedAt", "login_finished_at"}
    ),
    STAGE_FIRST_PRODUCT_ACTION: frozenset(
        {"first-product-action", "firstProductActionAt", "first_product_action_at"}
    ),
    STAGE_FIRST_RECEIVER_ASSERTION: frozenset(
        {"first-receiver-assertion", "firstReceiverAssertionAt",
         "first_receiver_assertion_at"}
    ),
    STAGE_GATE_FINISHED: frozenset(
        {"gate-finished", "gate_finished", "finishedAt", "completedAt",
         "finished_at", "endTime", "end_time", "endedAt"}
    ),
    STAGE_CLEANUP_FINISHED: frozenset(
        {"cleanup-finished", "cleanup_finished", "cleanupFinishedAt",
         "cleanup_finished_at"}
    ),
}
_ALIAS_TO_STAGE = {
    alias: stage for stage, aliases in _STAGE_ALIASES.items() for alias in aliases
}

# Error types that prove the Gate could not run because the host/runtime was
# missing a dependency or the owner declared an explicit block.
_ENVIRONMENT_ERROR_TYPES = frozenset({"ModuleNotFoundError", "ImportError"})
_BLOCKED_ERROR_TYPE_SUFFIXES = ("BlockedError", "EphemeralLaunchError")
_ASSERTION_ERROR_TYPES = frozenset(
    {"AssertionError", "AssertionFailedError", "JUnitAssertionError"}
)
_ENV_REASON_PATTERNS = (
    re.compile(r"no module named", re.IGNORECASE),
    re.compile(r"cannot import name", re.IGNORECASE),
    re.compile(r"module .* has no attribute", re.IGNORECASE),
    re.compile(r"command not found", re.IGNORECASE),
    re.compile(r"no such file or directory", re.IGNORECASE),
    re.compile(r"executable not found", re.IGNORECASE),
)
_ASSERTION_REASON_PATTERNS = (
    re.compile(r"assert(?:ion)?\s*(?:failed|error)?", re.IGNORECASE),
    re.compile(r"expected .{0,120} but (?:was|got)", re.IGNORECASE),
)
_PROVISION_PHASE_PATTERN = re.compile(
    r"provision|runtime cell|ephemeral gate launch|equipment", re.IGNORECASE
)


class MaterialGateRunnerConfigError(RuntimeError):
    """The adapter itself is misconfigured (not a Gate failure)."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


# ---------------------------------------------------------------------------
# Interpreter / PATH shim
# ---------------------------------------------------------------------------


def detect_python_executable(
    *,
    env: Mapping[str, str] | None = None,
    preferred: str | Path | None = None,
    root: str | Path | None = None,
    homebrew_python: str = DEFAULT_PYTHON_INTERPRETER,
) -> str:
    """Resolve the interpreter used for the Gate owner and its children.

    Precedence: explicit ``preferred`` (CLI ``--python``),
    ``PT_ACCEPTANCE_PYTHON``, the project isolated Gate venv under ``root``,
    the known PyYAML/selenium-enabled Homebrew Python 3.13 when present, then
    ``python3`` on PATH.

    The isolated Gate venv is preferred because context-enabled Gates run via
    ``_gate_bootstrap.py`` which requires a real ``pyvenv.cfg``; a /tmp shim or
    bare Homebrew interpreter loses that identity and fails with
    "isolated Gate virtual environment is required".
    """
    environment = dict(os.environ if env is None else env)
    if preferred:
        return str(preferred)
    configured = environment.get("PT_ACCEPTANCE_PYTHON", "").strip()
    if configured:
        return configured
    venv_python = gate_venv_python(root)
    if venv_python:
        return venv_python
    if Path(homebrew_python).is_file():
        return homebrew_python
    return "python3"


def venv_bin_dir(python_executable: str) -> Path | None:
    """Return the interpreter's venv ``bin`` dir when it is a venv python."""
    executable = Path(python_executable)
    if executable.name not in {"python", "python3"}:
        return None
    bin_dir = executable.parent
    try:
        if (bin_dir.parent / "pyvenv.cfg").is_file():
            return bin_dir
    except OSError:
        return None
    return None


def _resolve_symlink_target(python_executable: str) -> str:
    if os.path.isabs(python_executable):
        return python_executable
    resolved = shutil.which(python_executable)
    return resolved or python_executable


def ensure_python_shim(shim_dir: str | Path, python_executable: str) -> Path:
    """Create ``shim_dir/python3 -> python_executable``.

    The shim lives outside the repository (temp/cache dir).  A symlink is the
    primary mechanism; a tiny POSIX wrapper is the fallback when symlinks are
    unavailable.  The returned directory is intended to be prepended to PATH so
    the Gate owner's internal ``python3 -m ...`` children resolve to the same
    dependency-bearing interpreter.
    """
    shim_path = Path(shim_dir)
    shim_path.mkdir(parents=True, exist_ok=True)
    link = shim_path / "python3"
    if link.is_symlink() or link.exists():
        try:
            link.unlink()
        except FileNotFoundError:
            pass
    target = _resolve_symlink_target(python_executable)
    try:
        os.symlink(target, link)
    except OSError:
        link.write_text(
            "#!/bin/sh\n"
            f"exec {shlex.quote(target)} \"$@\"\n",
            encoding="utf-8",
        )
        link.chmod(0o755)
    return shim_path


def build_child_env(
    python_executable: str,
    *,
    shim_dir: str | Path,
    extra_env: Mapping[str, str] | None = None,
    base_env: Mapping[str, str] | None = None,
) -> dict[str, str]:
    """Build the Gate subprocess environment.

    For an isolated Gate venv interpreter, prepend the venv ``bin`` directory
    directly so ``shutil.which("python3")`` inside ``_isolated_python_argv``
    resolves to the venv interpreter (preserving ``pyvenv.cfg`` identity).  A
    /tmp symlink shim would hide that identity and fail the Gate bootstrap.
    Non-venv interpreters keep the dependency-bearing /tmp shim.
    """
    environment = dict(os.environ if base_env is None else base_env)
    if extra_env:
        environment.update({key: str(value) for key, value in extra_env.items()})
    venv_bin = venv_bin_dir(python_executable)
    if venv_bin is not None:
        environment["PATH"] = str(venv_bin) + os.pathsep + environment.get("PATH", "")
    else:
        shim_path = ensure_python_shim(shim_dir, python_executable)
        environment["PATH"] = str(shim_path) + os.pathsep + environment.get("PATH", "")
    # The legacy owner and its toolchain children honor these selectors.
    environment["PT_ACCEPTANCE_PYTHON"] = python_executable
    environment["PT_ARCHITECTURE_PYTHON"] = python_executable
    environment["PYTHONDONTWRITEBYTECODE"] = "1"
    return environment


# ---------------------------------------------------------------------------
# Artifact root / run resolution
# ---------------------------------------------------------------------------


def default_workspace_id(root: str | Path) -> str:
    """Canonical 16-char workspace id for a worktree.

    Reuses the evidence store identity so the adapter lands in exactly the same
    ``~/.peers-touch/dev/workspaces/<id>/...`` tree as the legacy owner.
    """
    from .evidence_store import workspace_id

    return workspace_id(Path(root))


def default_artifact_root(
    root: str | Path, work_item: str, *, workspace_id_value: str | None = None
) -> Path:
    """Mirror ``acceptance-run.development_artifact_root`` for development policy."""
    machine_root_override = os.environ.get("PT_MACHINE_DEV_ROOT", "").strip()
    if machine_root_override:
        if not Path(machine_root_override).is_absolute():
            raise MaterialGateRunnerConfigError(
                CODE_CONFIG_INVALID, "PT_MACHINE_DEV_ROOT must be an absolute path"
            )
        machine_root = Path(machine_root_override)
    else:
        machine_root = Path(os.environ.get("HOME") or Path.home()) / ".peers-touch" / "dev"
    workspace = (
        workspace_id_value
        or os.environ.get("PT_ACCEPTANCE_WORKSPACE_ID", "").strip()
        or default_workspace_id(root)
    )
    return machine_root / "workspaces" / workspace / "workflow" / work_item / "artifacts"


def parse_run_id_from_stdout(stdout: str) -> str | None:
    """Extract the gate run id from ``run: {...}`` / ``{"runId": ...}`` lines.

    All valid ids are considered; callers resolve the one whose artifact
    directory exists.  Returns the last syntactically valid id, which is the
    final per-Gate ``run:`` ref in a single-gate invocation.
    """
    candidates: list[str] = []
    for line in (stdout or "").splitlines():
        stripped = line.strip()
        payload_text = stripped[4:].strip() if stripped.startswith("run:") else stripped
        if payload_text.startswith("{"):
            try:
                payload = json.loads(payload_text)
            except json.JSONDecodeError:
                payload = None
            if isinstance(payload, Mapping):
                run_id = payload.get("runId") or payload.get("run_id")
                if isinstance(run_id, str) and RUN_ID_PATTERN.fullmatch(run_id):
                    candidates.append(run_id)
                continue
        for match in _RUN_ID_RE.findall(line):
            if RUN_ID_PATTERN.fullmatch(match):
                candidates.append(match)
    return candidates[-1] if candidates else None


def _gate_dir_candidates(
    artifact_root: Path, workspace_id_value: str, gate_id: str
) -> list[Path]:
    return [
        artifact_root / workspace_id_value / gate_id,
        artifact_root / gate_id,
    ]


def resolve_run_dir(
    gate_id: str,
    artifact_root: str | Path,
    *,
    workspace_id_value: str,
    run_id: str | None = None,
    started_at: float | None = None,
    clock: Callable[[], float] | None = None,
) -> Path | None:
    """Locate the run artifact directory for one gate invocation."""
    root = Path(artifact_root)
    gate_dirs = [path for path in _gate_dir_candidates(root, workspace_id_value, gate_id)
                 if path.is_dir()]
    if not gate_dirs:
        return None

    if run_id:
        for gate_dir in gate_dirs:
            candidate = gate_dir / run_id
            if candidate.is_dir():
                return candidate

    run_dirs: list[Path] = []
    for gate_dir in gate_dirs:
        for child in gate_dir.iterdir():
            if child.is_dir() and (RUN_ID_PATTERN.fullmatch(child.name) or
                                   (child / "manifest.json").is_file()):
                run_dirs.append(child)
    if not run_dirs:
        return None
    run_dirs = sorted(set(run_dirs), key=lambda path: path.stat().st_mtime)

    if started_at is not None:
        # Prefer a run directory created/modified at or after invocation start
        # (small grace for filesystem timestamp granularity).
        fresh = [path for path in run_dirs if path.stat().st_mtime >= started_at - 2.0]
        if fresh:
            return fresh[-1]
    return run_dirs[-1]


# ---------------------------------------------------------------------------
# Artifact normalization
# ---------------------------------------------------------------------------


def _load_json(path: Path) -> dict[str, Any] | None:
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError, UnicodeDecodeError):
        return None
    return payload if isinstance(payload, Mapping) else None


def _first_mapping(*values: Any) -> dict[str, Any]:
    for value in values:
        if isinstance(value, Mapping):
            return dict(value)
    return {}


def _is_assertion(error_type: str, reason: str) -> bool:
    if error_type in _ASSERTION_ERROR_TYPES:
        return True
    return any(pattern.search(reason) for pattern in _ASSERTION_REASON_PATTERNS)


def _is_environment_block(error_type: str, reason: str, phase: str) -> bool:
    if error_type in _ENVIRONMENT_ERROR_TYPES:
        return True
    if any(pattern.search(reason or "") for pattern in _ENV_REASON_PATTERNS):
        return True
    # A pre-product provisioning/equipment failure means the Gate never reached
    # the product under test; classify it as a block unless it is an assertion.
    if phase and _PROVISION_PHASE_PATTERN.search(phase):
        return True
    return False


def classify_artifact(
    result: Mapping[str, Any],
    failure: Mapping[str, Any] | None = None,
) -> tuple[str, str, str]:
    """Return ``(status, error_code, reason)`` from legacy artifact mappings."""
    failure = failure or {}
    error_type = str(
        result.get("errorType") or failure.get("errorType") or ""
    ).strip()
    reason = str(
        result.get("reason")
        or result.get("blockedReason")
        or failure.get("reason")
        or failure.get("blockedReason")
        or ""
    ).strip()
    phase = str(result.get("phase") or failure.get("phase") or "").strip()
    raw_status = str(
        result.get("status") or result.get("evidenceStatus")
        or failure.get("status") or ""
    ).strip().lower()
    completion = str(
        result.get("completionStatus") or failure.get("completionStatus") or ""
    ).strip().upper()

    if raw_status in PASS_STATUSES and completion != "BLOCKED":
        return STATUS_PASSED, "", reason

    if _is_assertion(error_type, reason):
        return STATUS_FAILED, CODE_ASSERTION_FAILED, reason

    if (
        raw_status == STATUS_BLOCKED
        or completion == "BLOCKED"
        or any(error_type.endswith(suffix) for suffix in _BLOCKED_ERROR_TYPE_SUFFIXES)
    ):
        return STATUS_BLOCKED, CODE_BLOCKED, reason

    if _is_environment_block(error_type, reason, phase):
        return STATUS_BLOCKED, CODE_ENVIRONMENT_BLOCKED, reason

    if raw_status in {"failed", "error"} or completion in {"PARTIAL", "FAILED"}:
        return STATUS_FAILED, CODE_GATE_FAILED, reason

    # No usable terminal status: fail closed as a generic Gate failure.
    return STATUS_FAILED, CODE_GATE_FAILED, reason or "gate artifact did not record a terminal status"


# Sentinel error type for a terminal failure whose type is absent from every
# readable artifact. It keeps the classification visible/queryable instead of
# collapsing to null; it is a classifier label, not a product exception.
UNCLASSIFIED_FAILURE_TYPE = "UnclassifiedGateFailure"

# Selenium-style messages are often just "Message: " with the real type carried
# by error_type/diagnostic. Treat the empty shell as no usable reason.
_EMPTY_MESSAGE_REASON_RE = re.compile(r"^\s*message\s*:?\s*$", re.IGNORECASE)


def _meaningful_reason(value: Any) -> str:
    if not isinstance(value, str):
        return ""
    text = value.strip()
    if not text or _EMPTY_MESSAGE_REASON_RE.match(text):
        return ""
    return text


def _diagnostic_observations(document: Mapping[str, Any]):
    diagnostic = document.get("diagnostic")
    if not isinstance(diagnostic, Mapping):
        return
    checks = diagnostic.get("resourceChecks")
    if not isinstance(checks, list):
        return
    for check in checks:
        if not isinstance(check, Mapping):
            continue
        observed = check.get("observed")
        if isinstance(observed, Mapping):
            yield observed


def _load_gate_evidence_report(
    run_dir: Path, gate_id: str, result: Mapping[str, Any]
) -> tuple[dict[str, Any], str | None]:
    """Load the canonical ``reports/<gate>.json`` evidence report.

    The path is taken from ``result.sourceArtifact.path`` when present and
    otherwise the conventional ``reports/<gateId>.json`` location.
    """
    candidates: list[str] = []
    source_artifact = result.get("sourceArtifact")
    if isinstance(source_artifact, Mapping) and isinstance(
        source_artifact.get("path"), str
    ):
        candidates.append(source_artifact["path"])
    candidates.append(f"reports/{gate_id}.json")
    for relative in candidates:
        document = _load_json(run_dir / relative)
        if isinstance(document, dict):
            return document, relative
    return {}, None


def recover_failure_view(
    gate_id: str,
    run_dir: Path,
    result: Mapping[str, Any],
    failure: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """Recover a typed failure hidden in nested diagnostic/evidence artifacts.

    Historical native Gate runs sometimes omit the top-level ``errorType`` and
    carry only an empty ``"Message: "`` reason, while the canonical Gate report
    (``error_type``) and ``diagnostic.resourceChecks[].observed`` retain the real
    type and failed step. This projects those observed fields without inventing
    a root cause. The top-level terminal fields always win.
    """
    failure = failure or {}
    report, report_rel = _load_gate_evidence_report(run_dir, gate_id, result)

    error_type = ""
    for value in (
        result.get("errorType"),
        failure.get("errorType"),
        report.get("error_type"),
        report.get("errorType"),
    ):
        if isinstance(value, str) and value.strip():
            error_type = value.strip()
            break

    failed_step = ""
    observed_error = ""
    for document in (result, report):
        for observed in _diagnostic_observations(document):
            if not error_type and isinstance(observed.get("errorType"), str):
                nested_type = observed["errorType"].strip()
                if nested_type:
                    error_type = nested_type
            if not failed_step:
                steps = observed.get("failedSteps")
                if isinstance(steps, list):
                    for step in steps:
                        if isinstance(step, Mapping) and isinstance(step.get("step"), str):
                            name = step["step"].strip()
                            if name:
                                failed_step = name
                                break
            if not observed_error:
                observed_error = _meaningful_reason(observed.get("error"))

    reason = ""
    for value in (
        result.get("reason"),
        result.get("blockedReason"),
        failure.get("reason"),
        failure.get("blockedReason"),
        report.get("reason"),
        report.get("error"),
    ):
        reason = _meaningful_reason(value)
        if reason:
            break
    if not reason:
        parts = [part for part in (error_type, f"at {failed_step}" if failed_step else "") if part]
        if observed_error and observed_error not in parts:
            parts.append(observed_error)
        reason = " ".join(parts)

    phase = str(result.get("phase") or failure.get("phase") or "").strip()
    if not phase and failed_step:
        phase = failed_step

    evidence_sources = ["development/result.json"]
    if report_rel:
        evidence_sources.append(report_rel)
    if (run_dir / "reports" / "execution-failure.json").is_file():
        evidence_sources.append("reports/execution-failure.json")
    evidence_sources = list(dict.fromkeys(evidence_sources))

    return {
        "errorType": error_type or None,
        "reason": reason or None,
        "phase": phase or None,
        "failedStep": failed_step or None,
        "evidenceSources": evidence_sources,
    }


def _canonical_stage_key(key: Any) -> str | None:
    if not isinstance(key, str):
        return None
    if key in _ALIAS_TO_STAGE:
        return _ALIAS_TO_STAGE[key]
    return None


def extract_timings(*documents: Mapping[str, Any]) -> dict[str, Any]:
    """Project real stage timestamps onto the executor's whitelisted stages.

    Only timestamps actually present in the artifact are returned; nothing is
    synthesized.  ISO strings and numeric seconds are accepted as-is.
    """
    timings: dict[str, Any] = {}

    def consider(mapping: Mapping[str, Any]) -> None:
        for container_key in ("timings", "stageTimestamps", "stageTimings", "stages"):
            container = mapping.get(container_key)
            if not isinstance(container, Mapping):
                continue
            for raw_stage, value in container.items():
                stage = _canonical_stage_key(raw_stage)
                if stage is None or isinstance(value, bool) or not isinstance(value, (str, int, float)):
                    continue
                timings.setdefault(stage, value)
        for key, value in mapping.items():
            stage = _canonical_stage_key(key)
            if stage is None or isinstance(value, bool) or not isinstance(value, (str, int, float)):
                continue
            timings.setdefault(stage, value)

    for document in documents:
        consider(document)
    return timings


def extract_actual_technique(*documents: Mapping[str, Any]) -> dict[str, str] | None:
    """Best-effort actual technique from legacy artifacts; None when absent."""
    for document in documents:
        candidates: list[Any] = []
        for key in (
            "actualTechnique", "actual_technique", "usedTechnique",
            "techniqueUsed", "runtimeTechnique",
        ):
            if key in document and document[key] is not None:
                candidates.append(document[key])
        technique = document.get("technique")
        if isinstance(technique, Mapping):
            for key in ("actual", "actualTechnique", "used"):
                if technique.get(key) is not None:
                    candidates.append(technique[key])
            candidates.append(technique)
        for candidate in candidates:
            if isinstance(candidate, str) and candidate.strip():
                # Strings are normalized by the executor's technique comparator.
                return candidate.strip()
            if isinstance(candidate, Mapping):
                action = candidate.get("action") if isinstance(candidate.get("action"), Mapping) else candidate
                driver = action.get("driver") or action.get("actionDriver")
                method = action.get("method") or action.get("actionMethod")
                result: dict[str, str] = {}
                if isinstance(driver, str) and driver.strip():
                    result["driver"] = driver.strip()
                if isinstance(method, str) and method.strip():
                    result["method"] = method.strip()
                if not result and isinstance(action.get("id"), str) and action["id"].strip():
                    result["id"] = action["id"].strip()
                if result:
                    return result
    return None


def _ref_entries(value: Any) -> list[dict[str, Any]]:
    entries: list[dict[str, Any]] = []
    if not value:
        return entries
    if isinstance(value, Mapping):
        if value.get("path") or value.get("ref") or value.get("uri") or value.get("id"):
            entries.append(dict(value))
        for nested in value.values():
            if isinstance(nested, (Mapping, list)):
                entries.extend(_ref_entries(nested))
    elif isinstance(value, (list, tuple)):
        for item in value:
            entries.extend(_ref_entries(item))
    return entries


def extract_evidence_refs(run_dir: Path, *documents: Mapping[str, Any]) -> list[dict[str, Any]]:
    """Collect canonical artifact refs, resolving relative paths to absolute."""
    refs: list[dict[str, Any]] = []
    seen: set[str] = set()

    def add(ref: Mapping[str, Any]) -> None:
        path_value = ref.get("path") or ref.get("ref") or ref.get("uri")
        enriched = dict(ref)
        if isinstance(path_value, str) and path_value and not Path(path_value).is_absolute():
            absolute = (run_dir / path_value).resolve()
            if absolute.exists():
                enriched["absolutePath"] = str(absolute)
        key = json.dumps(enriched, sort_keys=True, ensure_ascii=False, default=str)
        if key not in seen:
            seen.add(key)
            refs.append(enriched)

    for document in documents:
        for key in ("artifacts", "evidenceArtifacts", "evidenceRefs", "evidence_refs"):
            for ref in _ref_entries(document.get(key)):
                add(ref)
        for key in ("artifactPath", "log", "sourceArtifact", "cleanupArtifact",
                    "developmentArtifact"):
            value = document.get(key)
            if isinstance(value, Mapping) and (value.get("path") or value.get("ref")):
                add(value)
    return refs


def _first_commit(*documents: Mapping[str, Any]) -> str | None:
    for document in documents:
        source = document.get("source")
        if isinstance(source, Mapping):
            commit = source.get("commit")
            if isinstance(commit, str) and commit.strip():
                return commit.strip()
        for key in ("sourceCommit", "commit"):
            commit = document.get(key)
            if isinstance(commit, str) and commit.strip():
                return commit.strip()
        diagnostic = document.get("diagnostic")
        if isinstance(diagnostic, Mapping):
            identity = diagnostic.get("identity")
            if isinstance(identity, Mapping) and isinstance(identity.get("commit"), str):
                return identity["commit"].strip()
    return None


def normalize_run_artifact(
    gate_id: str,
    run_dir: Path | None,
    *,
    returncode: int | None,
    stdout: str,
    stderr: str,
    timed_out: bool = False,
) -> dict[str, Any]:
    """Build the executor GateOutcome dict from a resolved run directory."""
    if timed_out:
        return {
            "gateId": gate_id,
            "status": STATUS_BLOCKED,
            "errorCode": CODE_RUN_TIMEOUT,
            "errorType": "TimeoutExpired",
            "error": f"gate {gate_id} exceeded its subprocess timeout",
            "stdoutTail": _tail(stdout),
            "stderrTail": _tail(stderr),
        }

    if run_dir is None or not run_dir.is_dir():
        if returncode == 0:
            return {
                "gateId": gate_id,
                "status": STATUS_FAILED,
                "errorCode": CODE_ARTIFACT_MISSING,
                "error": (
                    f"gate {gate_id} exited 0 but no run artifact directory could be resolved"
                ),
                "stdoutTail": _tail(stdout),
                "stderrTail": _tail(stderr),
            }
        reason = _tail(stderr) or _tail(stdout) or f"gate {gate_id} exited {returncode}"
        return {
            "gateId": gate_id,
            "status": STATUS_FAILED,
            "errorCode": CODE_RUN_ERROR,
            "errorType": "SubprocessError",
            "error": reason[:500],
            "returnCode": returncode,
            "stdoutTail": _tail(stdout),
            "stderrTail": _tail(stderr),
        }

    manifest = _load_json(run_dir / "manifest.json") or {}
    result = _load_json(run_dir / "development" / "result.json")
    failure = _load_json(run_dir / "reports" / "execution-failure.json") or {}
    # The Desktop build owner mirrors canonical build-start/end timestamps here
    # when it runs inside a real acceptance run. Optional for other cells.
    build_timings_document = _load_json(run_dir / "desktop-build-timings.json") or {}
    if result is None:
        embedded = manifest.get("result")
        result = embedded if isinstance(embedded, Mapping) else {}

    recovery = recover_failure_view(gate_id, run_dir, result, failure)

    # Feed recovered nested fields to classification only when the top-level
    # terminal fields are absent or empty shells, preserving precedence.
    classification_result = dict(result)
    top_level_error_type = str(
        result.get("errorType") or failure.get("errorType") or ""
    ).strip()
    if not top_level_error_type and recovery["errorType"]:
        classification_result["errorType"] = recovery["errorType"]
    top_level_reason = _meaningful_reason(
        result.get("reason")
        or result.get("blockedReason")
        or failure.get("reason")
        or failure.get("blockedReason")
    )
    if not top_level_reason and recovery["reason"]:
        classification_result["reason"] = recovery["reason"]

    status, error_code, reason = classify_artifact(classification_result, failure)
    documents = (result, failure, manifest, build_timings_document)

    effective_error_type = top_level_error_type or recovery["errorType"]
    if status != STATUS_PASSED and not effective_error_type:
        # Explicit classifier sentinel so a terminal failure is never silently
        # typed null; failureEvidence names the artifacts that were inspected.
        effective_error_type = UNCLASSIFIED_FAILURE_TYPE

    outcome: dict[str, Any] = {
        "gateId": gate_id,
        "runId": run_dir.name,
        "artifactDir": str(run_dir),
        "status": status,
        "errorCode": error_code or None,
        "errorType": effective_error_type,
        "phase": str(result.get("phase") or failure.get("phase") or "").strip()
        or recovery["phase"],
        "reason": reason or recovery["reason"] or None,
        "failureEvidence": recovery["evidenceSources"] if status != STATUS_PASSED else [],
        "completionStatus": result.get("completionStatus")
        or failure.get("completionStatus")
        or manifest.get("state"),
        "proofStatus": result.get("proofStatus") or failure.get("proofStatus"),
        "durationSeconds": result.get("duration_seconds"),
        "sourceCommit": _first_commit(*documents),
        "timings": extract_timings(*documents),
        "actualTechnique": extract_actual_technique(*documents),
        "evidenceRefs": extract_evidence_refs(run_dir, *documents),
        "returnCode": returncode,
        "stdoutTail": _tail(stdout),
        "stderrTail": _tail(stderr),
    }
    # Remove empty optional fields so "absent" stays explicit for consumers.
    for key in (
        "errorCode", "errorType", "phase", "reason", "completionStatus",
        "proofStatus", "durationSeconds", "sourceCommit", "actualTechnique",
    ):
        if outcome.get(key) in (None, "", {}):
            outcome[key] = None
    return outcome


def _tail(text: str, limit: int = 2000) -> str:
    if not text:
        return ""
    return text[-limit:]


# ---------------------------------------------------------------------------
# Subprocess runner
# ---------------------------------------------------------------------------

SubprocessRunner = Callable[..., subprocess.CompletedProcess[str]]


def _default_subprocess_runner(
    argv: Sequence[str], *, cwd: str, env: Mapping[str, str], timeout: float
) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        list(argv),
        cwd=cwd,
        env=dict(env),
        capture_output=True,
        text=True,
        check=False,
        timeout=timeout,
    )


class SubprocessGateRunner:
    """Executor-compatible runner that invokes the legacy acceptance-run owner."""

    def __init__(
        self,
        root: str | Path,
        *,
        python_executable: str | None = None,
        work_item: str = "material-atlas",
        runtime_cell: str = "desktop-macos-native",
        execution_policy: str = "development",
        timeout_seconds: float | int = DEFAULT_TIMEOUT_SECONDS,
        env: Mapping[str, str] | None = None,
        subprocess_runner: SubprocessRunner | None = None,
        artifact_root: str | Path | None = None,
        workspace_id_value: str | None = None,
        shim_dir: str | Path | None = None,
        log_dir: str | Path | None = None,
        gate_catalog: Mapping[str, Mapping[str, Any]] | None = None,
        clock: Callable[[], float] | None = None,
    ) -> None:
        self.root = Path(root)
        self.work_item = work_item
        self.runtime_cell = runtime_cell
        self.execution_policy = execution_policy
        self.timeout_seconds = float(
            timeout_seconds if timeout_seconds is not None else DEFAULT_TIMEOUT_SECONDS
        )
        self.gate_catalog = gate_catalog or {}
        self.clock = clock or (lambda: datetime.now(timezone.utc).timestamp())

        self.python_executable = detect_python_executable(
            preferred=python_executable, root=self.root
        )
        self.workspace_id = workspace_id_value or default_workspace_id(self.root)
        self.artifact_root = (
            Path(artifact_root)
            if artifact_root is not None
            else default_artifact_root(self.root, work_item, workspace_id_value=self.workspace_id)
        )
        self.log_dir = Path(log_dir) if log_dir is not None else None
        self._subprocess_runner = subprocess_runner or _default_subprocess_runner

        if shim_dir is None:
            digest = hashlib.sha1(self.python_executable.encode("utf-8")).hexdigest()[:12]
            shim_dir = Path(tempfile.gettempdir()) / "pt-material-gate-python-shim" / digest
        self.shim_dir = Path(shim_dir)
        self.child_env = build_child_env(
            self.python_executable,
            shim_dir=self.shim_dir,
            extra_env=env,
        )

        # Observation surfaces for the CLI/report layer (tests included).
        self.artifact_dirs: dict[str, str] = {}
        self.outcomes: dict[str, dict[str, Any]] = {}
        self.invocations: list[dict[str, Any]] = []

    # -- construction helpers ----------------------------------------------

    def acceptance_run_script(self) -> Path:
        return self.root / "tooling" / "scripts" / "acceptance-run.py"

    def build_argv(self, gate_id: str) -> list[str]:
        argv = [
            self.python_executable,
            str(self.acceptance_run_script()),
            "--gate", gate_id,
            "--runtime-cell", self.runtime_cell,
            "--execution-policy", self.execution_policy,
            "--work-item", self.work_item,
        ]
        return argv

    def timeout_for(self, gate_id: str) -> float:
        definition = self.gate_catalog.get(gate_id) if isinstance(self.gate_catalog, Mapping) else None
        if isinstance(definition, Mapping):
            budget = definition.get("timeout_seconds")
            try:
                if budget is not None and float(budget) > 0:
                    return float(budget)
            except (TypeError, ValueError):
                pass
        return self.timeout_seconds

    # -- executor contract --------------------------------------------------

    def __call__(self, gate_id: str, context: Mapping[str, Any] | None = None) -> dict[str, Any]:
        started_at = self.clock()
        argv = self.build_argv(gate_id)
        timeout = self.timeout_for(gate_id)
        self.invocations.append(
            {"gateId": gate_id, "argv": list(argv), "timeoutSeconds": timeout,
             "cwd": str(self.root)}
        )

        timed_out = False
        returncode: int | None = None
        stdout = ""
        stderr = ""
        try:
            completed = self._subprocess_runner(
                argv, cwd=str(self.root), env=self.child_env, timeout=timeout
            )
        except subprocess.TimeoutExpired as error:
            timed_out = True
            returncode = None
            stdout = error.stdout or ""
            stderr = error.stderr or ""
            if isinstance(stdout, bytes):
                stdout = stdout.decode("utf-8", "replace")
            if isinstance(stderr, bytes):
                stderr = stderr.decode("utf-8", "replace")
            completed = None
        except FileNotFoundError as error:
            # The selected interpreter cannot start: configuration error.
            raise MaterialGateRunnerConfigError(
                CODE_CONFIG_INVALID,
                f"python executable is not runnable: {self.python_executable}: {error}",
            ) from error
        except OSError as error:
            raise MaterialGateRunnerConfigError(
                CODE_CONFIG_INVALID,
                f"could not start gate owner for {gate_id}: {type(error).__name__}: {error}",
            ) from error

        if completed is not None:
            returncode = getattr(completed, "returncode", None)
            stdout = getattr(completed, "stdout", "") or ""
            stderr = getattr(completed, "stderr", "") or ""
            if isinstance(stdout, bytes):
                stdout = stdout.decode("utf-8", "replace")
            if isinstance(stderr, bytes):
                stderr = stderr.decode("utf-8", "replace")

        run_id = parse_run_id_from_stdout(stdout)
        run_dir = resolve_run_dir(
            gate_id,
            self.artifact_root,
            workspace_id_value=self.workspace_id,
            run_id=run_id,
            started_at=started_at,
        )
        # The stdout id may not map to a directory; resolution already falls
        # back to the newest run.  Record the parsed id for diagnostics.
        outcome = normalize_run_artifact(
            gate_id,
            run_dir,
            returncode=returncode,
            stdout=stdout,
            stderr=stderr,
            timed_out=timed_out,
        )
        outcome["parsedRunId"] = run_id

        if run_dir is not None:
            self.artifact_dirs[gate_id] = str(run_dir)
        self.outcomes[gate_id] = outcome
        self._write_capture_log(gate_id, outcome, argv, timeout, stdout, stderr)
        return outcome

    # -- diagnostics --------------------------------------------------------

    def _write_capture_log(
        self,
        gate_id: str,
        outcome: Mapping[str, Any],
        argv: Sequence[str],
        timeout: float,
        stdout: str,
        stderr: str,
    ) -> None:
        if self.log_dir is None:
            return
        try:
            self.log_dir.mkdir(parents=True, exist_ok=True)
            run_id = outcome.get("runId") or datetime.now(timezone.utc).strftime(
                "%Y%m%dT%H%M%S%fZ"
            )
            log_path = self.log_dir / f"{gate_id}.{run_id}.log"
            header = (
                f"# material-gate-runner capture\n"
                f"# gate: {gate_id}\n"
                f"# argv: {json.dumps(list(argv), ensure_ascii=False)}\n"
                f"# cwd: {self.root}\n"
                f"# timeout_seconds: {timeout}\n"
                f"# returncode: {outcome.get('returnCode')}\n"
                f"# status: {outcome.get('status')} code: {outcome.get('errorCode')}\n"
                f"# runDir: {outcome.get('artifactDir') or ''}\n"
                f"# --- stdout ---\n"
            )
            log_path.write_text(
                header + stdout + "\n# --- stderr ---\n" + stderr + "\n",
                encoding="utf-8",
            )
        except OSError:
            # Log capture is diagnostic only; the structured outcome remains.
            pass


def make_subprocess_gate_runner(
    root: str | Path,
    *,
    python_executable: str | None = None,
    work_item: str = "material-atlas",
    runtime_cell: str = "desktop-macos-native",
    execution_policy: str = "development",
    timeout_seconds: float | int = DEFAULT_TIMEOUT_SECONDS,
    env: Mapping[str, str] | None = None,
    subprocess_runner: SubprocessRunner | None = None,
    artifact_root: str | Path | None = None,
    **kwargs: Any,
) -> SubprocessGateRunner:
    """Factory mirroring :class:`SubprocessGateRunner` construction."""
    return SubprocessGateRunner(
        root,
        python_executable=python_executable,
        work_item=work_item,
        runtime_cell=runtime_cell,
        execution_policy=execution_policy,
        timeout_seconds=timeout_seconds,
        env=env,
        subprocess_runner=subprocess_runner,
        artifact_root=artifact_root,
        **kwargs,
    )


# ---------------------------------------------------------------------------
# Production readiness binding
# ---------------------------------------------------------------------------


def _git_source_commit(root: Path) -> str | None:
    try:
        completed = subprocess.run(
            ["git", "rev-parse", "HEAD"],
            cwd=str(root),
            capture_output=True,
            text=True,
            check=False,
            timeout=8.0,
        )
    except (OSError, subprocess.TimeoutExpired):
        return None
    if completed.returncode != 0:
        return None
    commit = completed.stdout.strip()
    return commit or None


def make_readiness_runner(
    *,
    root: str | Path | None = None,
    registry_reader: Callable[[], Mapping[str, Any]] | None = None,
    station_probe: Callable[[str, float], Mapping[str, Any]] | None = None,
    target_profile: str | None = None,
    env_repo: str | Path | None = None,
    station_url: str | None = None,
    source_commit: str | None = None,
    probe_timeout_seconds: float = DEFAULT_PROBE_TIMEOUT_SECONDS,
    resolve_source_commit: bool = True,
) -> Callable[[Mapping[str, Any]], dict[str, Any]]:
    """Bind :func:`evaluate_readiness` to the real machine-dev/Station readers.

    When ``registry_reader``/``station_probe`` are omitted, readiness.py wires
    its canonical read-only ``machine-dev.mjs check`` reader and direct
    ``/app-meta/version`` probe using ``repo_root``.  Supplying either callable
    overrides that binding for tests or alternate hosts.  No network or process
    action occurs while constructing the runner.
    """
    root_path = Path(root) if root is not None else None
    commit_cache: dict[str, str | None] = {"value": source_commit}

    def readiness_runner(context: Mapping[str, Any]) -> dict[str, Any]:
        ctx = dict(context or {})
        if root_path is not None:
            ctx.setdefault("repo_root", str(root_path))
        if env_repo is not None:
            ctx.setdefault("env_repo", str(env_repo))
        if target_profile is not None:
            ctx.setdefault("target_profile", target_profile)
        if station_url is not None:
            ctx.setdefault("station_url", station_url)
        if commit_cache["value"] is None and resolve_source_commit and root_path is not None:
            commit_cache["value"] = _git_source_commit(root_path)
        if commit_cache["value"]:
            ctx.setdefault("source_commit", commit_cache["value"])
        return evaluate_readiness(
            ctx,
            registry_reader=registry_reader,
            station_probe=station_probe,
            probe_timeout_seconds=probe_timeout_seconds,
        )

    return readiness_runner
