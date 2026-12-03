"""Load an explicitly selected formal Plan Version."""

from __future__ import annotations

import hashlib
import json
import re
import subprocess
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any


PLAN_INPUT_REQUIRED = "EXECUTION_PLAN_INPUT_REQUIRED"
PLAN_INVALID = "EXECUTION_PLAN_INVALID"
PLAN_BLOCKED = "EXECUTION_PLAN_BLOCKED"
PLAN_DRIFT = "ACCEPTANCE_PLAN_DRIFT"

_METADATA = re.compile(r"^>\s+\*\*(?P<key>[^*]+)\*\*:\s*(?P<value>.+?)\s*$")
_ACCEPTANCE_SECTION = re.compile(
    r"^##\s+(?:\d+(?:\.\d+)*\.?\s+)?Acceptance Execution\s*$",
    re.MULTILINE,
)
_JSON_BLOCK = re.compile(r"```json\s*(?P<body>\{.*?\})\s*```", re.DOTALL)


class ExecutionPlanError(RuntimeError):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


@dataclass(frozen=True)
class FormalExecutionPlan:
    path: Path
    plan_id: str | None
    plan_format: str
    status: str
    branch: str
    workspace_id: str
    initial_head: str | None
    current_task_id: str | None
    current_task_path: str | None
    current_task_write_set: tuple[str, ...] | None
    current_closure: str | None
    closure_statuses: dict[str, str]
    acceptance: dict[str, Any]
    source_claims: tuple[str, ...] | None = None

    def gate_ids(self, mode: str) -> list[str]:
        if mode == "closure":
            if self.current_closure is None:
                if self.status == "blocked":
                    raise ExecutionPlanError(
                        PLAN_BLOCKED,
                        "execution plan is blocked and has no current task",
                    )
                raise ExecutionPlanError(
                    PLAN_INPUT_REQUIRED,
                    "select a declared closure with --closure",
                )
            values = self.acceptance["closures"][self.current_closure]
        else:
            values = self.acceptance[mode]
        return list(values)

    def all_declared_gate_ids(self) -> set[str]:
        gates = set(self.acceptance["completion"]) | set(self.acceptance["full"])
        for values in self.acceptance["closures"].values():
            gates.update(values)
        return gates


def _git(root: Path, *args: str) -> str:
    result = subprocess.run(
        ["git", "-C", str(root), *args],
        check=False,
        capture_output=True,
        text=True,
    )
    if result.returncode != 0:
        raise ExecutionPlanError(
            PLAN_INVALID,
            f"git {' '.join(args)} failed: {result.stderr.strip()}",
        )
    return result.stdout.strip()


def workspace_id(root: Path) -> str:
    canonical = str(root.resolve(strict=True))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:16]


def _metadata(text: str) -> dict[str, str]:
    values: dict[str, str] = {}
    for line in text.splitlines():
        match = _METADATA.match(line)
        if not match:
            continue
        values[match.group("key").strip()] = match.group("value").strip().strip("`")
    return values


def _acceptance_contract(text: str, path: Path) -> dict[str, Any]:
    section = _ACCEPTANCE_SECTION.search(text)
    if not section:
        raise ExecutionPlanError(
            PLAN_INVALID,
            f"active plan has no Acceptance Execution section: {path}",
        )
    block = _JSON_BLOCK.search(text, section.end())
    if not block:
        raise ExecutionPlanError(
            PLAN_INVALID,
            f"active plan has no JSON Acceptance Execution contract: {path}",
        )
    try:
        value = json.loads(block.group("body"))
    except json.JSONDecodeError as error:
        raise ExecutionPlanError(
            PLAN_INVALID,
            f"invalid Acceptance Execution JSON in {path}: {error}",
        ) from error
    if "schemaVersion" in value or "workflowVersion" in value:
        raise ExecutionPlanError(
            PLAN_INVALID,
            "Acceptance Execution must not declare a workflow version",
        )
    closures = value.get("closures")
    if not isinstance(closures, dict) or not closures:
        raise ExecutionPlanError(PLAN_INVALID, "Acceptance closures must be non-empty")
    for label, gates in [*closures.items(), ("completion", value.get("completion")), ("full", value.get("full"))]:
        if (
            not isinstance(gates, list)
            or any(not isinstance(gate, str) or not gate for gate in gates)
            or len(gates) != len(set(gates))
        ):
            raise ExecutionPlanError(
                PLAN_INVALID,
                f"Acceptance gate list {label!r} must contain unique non-empty IDs",
            )
    return value


def _closure_statuses(
    text: str,
    closures: dict[str, Any],
    path: Path,
) -> tuple[str | None, dict[str, str]]:
    current: list[str] = []
    statuses: dict[str, str] = {}
    for line in text.splitlines():
        if not line.lstrip().startswith("|"):
            continue
        columns = [value.strip() for value in line.strip().strip("|").split("|")]
        closure_tokens = columns[0].split(maxsplit=1) if columns else []
        closure_id = closure_tokens[0] if closure_tokens else ""
        if len(columns) < 2 or closure_id not in closures:
            continue
        status = columns[1].lower()
        statuses[closure_id] = status
        if "in progress" in status or "进行中" in status:
            current.append(closure_id)
    missing = sorted(set(closures) - set(statuses))
    if missing:
        raise ExecutionPlanError(
            PLAN_INVALID,
            f"Acceptance closures are missing from Implementation Status: {missing}",
        )
    if len(current) > 1:
        raise ExecutionPlanError(
            PLAN_INVALID,
            f"active plan has multiple in-progress closures: {current}: {path}",
        )
    if not current and not all(
        status.startswith("completed") for status in statuses.values()
    ):
        raise ExecutionPlanError(
            PLAN_INVALID,
            f"active plan has no in-progress closure and is not complete: {path}",
        )
    return (current[0] if current else None), statuses


def _is_plan_version(text: str) -> bool:
    return bool(
        re.search(
            r'"kind"\s*:\s*"peers-touch-plan-version"',
            text,
        )
    )


def _explicit_plan_inspection(path: Path) -> dict[str, Any]:
    try:
        repository_root = Path(_git(path.parent, "rev-parse", "--show-toplevel"))
    except ExecutionPlanError as error:
        raise ExecutionPlanError(
            PLAN_INVALID,
            f"cannot resolve repository for Plan Version {path}: {error}",
        ) from error
    planctl = repository_root / "tooling" / "scripts" / "plan" / "planctl.mjs"
    if not planctl.is_file():
        raise ExecutionPlanError(
            PLAN_INVALID,
            f"Plan Version parser is missing: {planctl}",
        )
    completed = subprocess.run(
        [
            "node",
            str(planctl),
            "inspect",
            "--plan",
            str(path),
            "--repo-root",
            str(repository_root),
        ],
        cwd=repository_root,
        check=False,
        capture_output=True,
        text=True,
    )
    if completed.returncode != 0:
        payload: dict[str, Any] = {}
        try:
            payload = json.loads(completed.stderr)
        except json.JSONDecodeError:
            pass
        error = payload.get("error", payload)
        code = error.get("code", PLAN_INVALID)
        message = error.get("message") or completed.stderr.strip() or completed.stdout.strip()
        raise ExecutionPlanError(code, message or f"Plan Version validation failed: {path}")
    try:
        payload = json.loads(completed.stdout)
    except json.JSONDecodeError as error:
        raise ExecutionPlanError(
            PLAN_INVALID,
            f"Plan Version parser returned invalid JSON for {path}: {error}",
        ) from error
    if not isinstance(payload, dict) or payload.get("ok") is not True:
        raise ExecutionPlanError(
            PLAN_INVALID,
            f"Plan Version parser returned an invalid result for {path}",
        )
    return payload


def _load_plan_version(path: Path, closure: str | None) -> FormalExecutionPlan:
    payload = _explicit_plan_inspection(path)
    acceptance = payload.get("acceptance")
    if not isinstance(acceptance, dict):
        acceptance = {
            "closures": payload.get("closures"),
            "completion": payload.get("completion"),
            "full": payload.get("full"),
        }
    closures = acceptance.get("closures")
    if not isinstance(closures, dict):
        raise ExecutionPlanError(
            PLAN_INVALID,
            f"Plan Version inspection omitted Acceptance closures: {path}",
        )
    repository_root = Path(_git(path.parent, "rev-parse", "--show-toplevel"))
    required_text = {
        "planId": payload.get("planId"),
        "branch": _git(repository_root, "branch", "--show-current"),
        "workspaceId": workspace_id(repository_root),
    }
    missing = [field for field, value in required_text.items() if not value]
    if missing:
        raise ExecutionPlanError(
            PLAN_INVALID,
            f"Plan Version status omitted fields: {', '.join(missing)}",
        )
    source_claims = payload.get("sourceClaims")
    if (
        not isinstance(source_claims, list)
        or not source_claims
        or any(
            not isinstance(claim, dict)
            or not isinstance(claim.get("pathPrefix"), str)
            or not claim["pathPrefix"]
            for claim in source_claims
        )
    ):
        raise ExecutionPlanError(
            PLAN_INVALID,
            f"Plan Version status omitted valid source claims: {path}",
        )
    selected_tasks = [
        task for task in payload.get("tasks", [])
        if isinstance(task, dict)
        and isinstance(task.get("slice"), dict)
        and task["slice"].get("closureId") == closure
    ] if closure else []
    write_set = tuple(sorted({
        prefix
        for task in selected_tasks
        for prefix in task["slice"].get("writeSet", [])
    })) or None
    return FormalExecutionPlan(
        path=path,
        plan_id=required_text["planId"],
        plan_format="version",
        status="explicit",
        branch=required_text["branch"],
        workspace_id=required_text["workspaceId"],
        initial_head=None,
        current_task_id=selected_tasks[0]["id"] if len(selected_tasks) == 1 else None,
        current_task_path=selected_tasks[0]["path"] if len(selected_tasks) == 1 else None,
        current_task_write_set=write_set,
        current_closure=closure,
        closure_statuses={closure: "unselected" for closure in closures},
        acceptance=acceptance,
        source_claims=tuple(claim["pathPrefix"] for claim in source_claims),
    )


def load_formal_plan(path: Path, *, closure: str | None = None) -> FormalExecutionPlan:
    resolved = path.resolve(strict=True)
    text = resolved.read_text(encoding="utf-8")
    if _is_plan_version(text):
        plan = _load_plan_version(resolved, closure)
        if closure is not None and closure not in plan.acceptance["closures"]:
            raise ExecutionPlanError(PLAN_INVALID, f"unknown closure: {closure}")
        return plan
    metadata = _metadata(text)
    required = ["Status", "Branch", "Workspace ID", "Initial HEAD"]
    missing = [key for key in required if not metadata.get(key)]
    if missing:
        raise ExecutionPlanError(
            PLAN_INVALID,
            f"execution plan metadata is missing: {', '.join(missing)}",
        )
    if not re.fullmatch(r"[0-9a-f]{16}", metadata["Workspace ID"]):
        raise ExecutionPlanError(
            PLAN_INVALID,
            "execution plan Workspace ID must be 16 lowercase hex characters",
        )
    if not re.fullmatch(r"[0-9a-f]{40}", metadata["Initial HEAD"]):
        raise ExecutionPlanError(
            PLAN_INVALID,
            "execution plan Initial HEAD must be a full lowercase commit",
        )
    acceptance = _acceptance_contract(text, resolved)
    current, statuses = _closure_statuses(
        text,
        acceptance["closures"],
        resolved,
    )
    plan = FormalExecutionPlan(
        path=resolved,
        plan_id=None,
        plan_format="legacy",
        status=metadata["Status"],
        branch=metadata["Branch"],
        workspace_id=metadata["Workspace ID"],
        initial_head=metadata["Initial HEAD"],
        current_task_id=None,
        current_task_path=None,
        current_task_write_set=None,
        current_closure=current,
        closure_statuses=statuses,
        acceptance=acceptance,
    )
    if closure is not None:
        if closure not in acceptance["closures"]:
            raise ExecutionPlanError(PLAN_INVALID, f"unknown closure: {closure}")
        plan = replace(plan, current_closure=closure)
    return plan


def discover_active_plan(
    root: Path,
    *,
    branch: str | None = None,
    validate_workspace: bool = True,
) -> FormalExecutionPlan:
    del root, branch, validate_workspace
    raise ExecutionPlanError(
        PLAN_INPUT_REQUIRED,
        "select a Plan explicitly; active Plan discovery is not supported",
    )


def changed_paths_for_plan(
    root: Path,
    plan: FormalExecutionPlan,
    execution_mode: str = "closure",
    *,
    diff_range: str | None = None,
) -> list[str]:
    if diff_range is None and plan.initial_head is None:
        raise ExecutionPlanError(
            PLAN_INPUT_REQUIRED,
            "Plan Version requires an explicit --range for current source changes",
        )
    paths = set(
        line
        for line in _git(
            root, "diff", "--name-only",
            diff_range or f"{plan.initial_head}..HEAD",
        ).splitlines()
        if line
    )
    for args in (
        ("diff", "--name-only"),
        ("diff", "--cached", "--name-only"),
        ("ls-files", "--others", "--exclude-standard"),
    ):
        paths.update(line for line in _git(root, *args).splitlines() if line)
    scope = (
        plan.current_task_write_set
        if execution_mode == "closure" and plan.current_task_write_set is not None
        else plan.source_claims
    )
    if scope is not None:
        prefixes = tuple(prefix.rstrip("/") for prefix in scope)
        paths = {
            changed
            for changed in paths
            if any(
                changed == prefix or changed.startswith(f"{prefix}/")
                for prefix in prefixes
            )
        }
    return sorted(paths)


def catalog_baseline(root: Path, diff_range: str) -> str:
    """Use the same comparison base as Git's range diff."""
    if "..." in diff_range:
        before, after = diff_range.split("...", 1)
        return _git(root, "merge-base", before or "HEAD", after or "HEAD")
    return diff_range.split("..", 1)[0] or "HEAD"
